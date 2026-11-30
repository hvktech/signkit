// Mail module: accounts (vault), SMTP send via nodemailer, IMAP fetch via imapflow.
import { ipcMain } from 'electron'
import nodemailer, { type Transporter } from 'nodemailer'
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import { readJson, writeJson, removeBlob, uid } from '../vault'
import { PRESETS, getPreset } from '../mail/presets'
import { runOAuth, getAccessToken, clearTokenCache, ReconnectRequiredError, type OAuthProvider, type OAuthSecret } from '../mail/oauth'
import type { MailAccount } from '@shared/types'

// ---------- Contract types (MAIL → ESIGN) ----------
export interface OutgoingMail {
  to: string[]
  cc?: string[]
  subject: string
  text: string
  html?: string
  attachments?: { filename: string; content: Buffer; contentType?: string }[]
  replyTo?: string
}

export interface IncomingSignKitMail {
  uid: string
  from: string
  subject: string
  date: string
  attachments: { filename: string; content: Buffer }[]
}

// ---------- Storage ----------
interface PasswordSecret { kind: 'password'; password: string }
type MailSecret = PasswordSecret | OAuthSecret

const ACCOUNTS = 'mail/accounts.json'
const secretPath = (id: string): string => `mail/secrets/${id}.json`

async function loadAccounts(): Promise<MailAccount[]> {
  return readJson<MailAccount[]>(ACCOUNTS, [])
}
async function saveAccounts(list: MailAccount[]): Promise<void> {
  if (list.length && !list.some((a) => a.isDefault)) list[0].isDefault = true
  await writeJson(ACCOUNTS, list)
}
async function loadSecret(id: string): Promise<MailSecret | null> {
  return readJson<MailSecret | null>(secretPath(id), null)
}

// Saved OAuth client registrations (reused for the next account). Secrets never leave main.
const OAUTH_CLIENTS = 'mail/oauth-clients.json'
type OAuthClients = Partial<Record<OAuthProvider, { clientId: string; clientSecret?: string }>>
const loadClients = (): Promise<OAuthClients> => readJson<OAuthClients>(OAUTH_CLIENTS, {})

// Accounts whose refresh token stopped working and need "Reconnect".
const RECONNECT = 'mail/oauth-reconnect.json'
async function setNeedsReconnect(id: string, on: boolean): Promise<void> {
  const ids = await readJson<string[]>(RECONNECT, [])
  const has = ids.includes(id)
  if (on === has) return
  await writeJson(RECONNECT, on ? [...ids, id] : ids.filter((x) => x !== id))
}

async function resolveAccount(accountId?: string): Promise<MailAccount> {
  const list = await loadAccounts()
  const acc = accountId ? list.find((a) => a.id === accountId) : list.find((a) => a.isDefault) ?? list[0]
  if (!acc) throw new Error(accountId ? 'Email account not found' : 'No email account configured')
  return acc
}

export async function getDefaultAccount(): Promise<MailAccount | null> {
  const list = await loadAccounts()
  return list.find((a) => a.isDefault) ?? list[0] ?? null
}

// ---------- Connections ----------
async function authFor(acc: MailAccount): Promise<
  { kind: 'password'; user: string; pass: string } | { kind: 'oauth'; user: string; accessToken: string }
> {
  const s = await loadSecret(acc.id)
  if (!s) throw new Error(`No password saved for ${acc.email}. Edit the account and enter it again.`)
  if (s.kind === 'oauth') {
    try {
      const accessToken = await getAccessToken(acc.id, s, (refreshToken) => writeJson<MailSecret>(secretPath(acc.id), { ...s, refreshToken }))
      await setNeedsReconnect(acc.id, false)
      return { kind: 'oauth', user: acc.username || acc.email, accessToken }
    } catch (e) {
      if (e instanceof ReconnectRequiredError) {
        await setNeedsReconnect(acc.id, true)
        throw new Error(`${acc.email}: sign-in expired or was revoked. Click "Reconnect" in Settings → Email. (${e.message})`)
      }
      throw e
    }
  }
  return { kind: 'password', user: acc.username || acc.email, pass: s.password }
}

async function transporter(acc: MailAccount): Promise<Transporter> {
  const a = await authFor(acc)
  return nodemailer.createTransport({
    host: acc.smtp.host,
    port: acc.smtp.port,
    secure: acc.smtp.secure,
    requireTLS: !acc.smtp.secure && !isLocal(acc.smtp.host),
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    tls: isLocal(acc.smtp.host) ? { rejectUnauthorized: false } : undefined,
    auth: a.kind === 'oauth' ? { type: 'OAuth2', user: a.user, accessToken: a.accessToken } : { user: a.user, pass: a.pass }
  })
}

const isLocal = (h: string): boolean => h === '127.0.0.1' || h === 'localhost'

async function imapClient(acc: MailAccount): Promise<ImapFlow> {
  if (!acc.imap?.host) throw new Error(`${acc.email} is send-only (no IMAP). Import reply files manually instead.`)
  const a = await authFor(acc)
  return new ImapFlow({
    host: acc.imap.host,
    port: acc.imap.port,
    secure: acc.imap.secure,
    logger: false,
    tls: isLocal(acc.imap.host) ? { rejectUnauthorized: false } : undefined,
    auth: a.kind === 'oauth' ? { user: a.user, accessToken: a.accessToken } : { user: a.user, pass: a.pass }
  })
}

function friendlyError(e: unknown, acc?: MailAccount): string {
  const err = e as { message?: string; code?: string; responseCode?: number; authenticationFailed?: boolean; response?: string }
  const msg = [err?.message, err?.response].filter(Boolean).join(' — ') || String(e)
  const m = msg.toLowerCase()
  if (err?.code === 'EAUTH' || err?.authenticationFailed || err?.responseCode === 535 || /auth|credential|login|password|534|535/.test(m))
    return acc && acc.auth !== 'password'
      ? `The mail server rejected the sign-in token. Make sure IMAP is enabled for the mailbox${acc.auth === 'oauth-microsoft' ? ' and that your admin allows SMTP AUTH / IMAP for it' : ''}, or click "Reconnect". (${msg})`
      : `Sign-in was rejected. Use an app password (not your normal password), check the username, and make sure SMTP/IMAP access is enabled. (${msg})`
  if (err?.code === 'ENOTFOUND' || /enotfound|getaddrinfo/.test(m)) return `Server not found. Check the host name. (${msg})`
  if (err?.code === 'ECONNREFUSED' || /econnrefused/.test(m)) return `Connection refused. Check the port, or that the bridge/server is running. (${msg})`
  if (err?.code === 'ETIMEDOUT' || /timeout|timed out/.test(m)) return `Connection timed out. Check port and security, or a firewall/antivirus. (${msg})`
  if (/wrong version number|ssl|tls|certificate/.test(m)) return `Security setting mismatch. Try SSL/TLS for port 465/993, STARTTLS for 587. (${msg})`
  return msg
}

// ---------- Contract functions ----------
// ---------- Resend HTTPS API (no SMTP) ----------
const isResendApi = (acc: MailAccount): boolean => getPreset(acc.provider)?.api === 'resend'

async function resendKey(acc: MailAccount): Promise<string> {
  const s = await loadSecret(acc.id)
  if (!s || s.kind !== 'password' || !s.password) throw new Error(`No API key saved for ${acc.email}. Edit the account and paste it again.`)
  return s.password.trim()
}

async function resendCall(key: string, method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; json: { id?: string; name?: string; message?: string } }> {
  let res: Response
  try {
    res = await fetch(`https://api.resend.com${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': 'SignKit' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000)
    })
  } catch (e) {
    throw new Error(`Could not reach Resend. Check your internet connection. (${(e as Error).message})`)
  }
  const json = await res.json().catch(() => ({}))
  return { status: res.status, json }
}

function resendError(status: number, json: { name?: string; message?: string }): string {
  const msg = json.message || `HTTP ${status}`
  if (status === 401 || status === 403) {
    if (/domain/i.test(msg)) return `Resend rejected the sender: ${msg} Verify your domain at resend.com/domains, or use an address on it.`
    return `Resend rejected the API key. Copy it again from resend.com/api-keys. (${msg})`
  }
  return `Resend: ${msg}`
}

async function sendViaResend(acc: MailAccount, mail: OutgoingMail): Promise<{ messageId: string }> {
  const key = await resendKey(acc)
  const { status, json } = await resendCall(key, 'POST', '/emails', {
    from: acc.fromName ? `${acc.fromName.replace(/[<>"]/g, '')} <${acc.email}>` : acc.email,
    to: mail.to,
    cc: mail.cc?.length ? mail.cc : undefined,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    reply_to: mail.replyTo,
    attachments: mail.attachments?.map((a) => ({ filename: a.filename, content: a.content.toString('base64'), content_type: a.contentType }))
  })
  if (status >= 300 || !json.id) throw new Error(resendError(status, json))
  return { messageId: json.id }
}

async function testResend(acc: MailAccount): Promise<ProtoResult> {
  try {
    const key = await resendKey(acc)
    if (!/^re_/.test(key)) return { ok: false, error: 'That does not look like a Resend API key (it should start with "re_").' }
    const { status, json } = await resendCall(key, 'GET', '/domains')
    // Sending-only keys can't list domains but are valid for sending.
    if (status < 300 || json.name === 'restricted_api_key') return { ok: true }
    return { ok: false, error: resendError(status, json) }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

export async function sendMail(accountId: string | undefined, mail: OutgoingMail): Promise<{ messageId: string }> {
  const acc = await resolveAccount(accountId)
  if (isResendApi(acc)) return sendViaResend(acc, mail)
  const t = await transporter(acc)
  try {
    const info = await t.sendMail({
      from: acc.fromName ? { name: acc.fromName, address: acc.email } : acc.email,
      to: mail.to,
      cc: mail.cc,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      replyTo: mail.replyTo,
      attachments: mail.attachments?.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType }))
    })
    return { messageId: info.messageId }
  } catch (e) {
    throw new Error(friendlyError(e, acc))
  } finally {
    t.close()
  }
}

export async function fetchSignKitMail(accountId: string | undefined, sinceDays = 30): Promise<IncomingSignKitMail[]> {
  const acc = await resolveAccount(accountId)
  const client = await imapClient(acc)
  const out: IncomingSignKitMail[] = []
  try {
    await client.connect()
  } catch (e) {
    throw new Error(friendlyError(e, acc))
  }
  try {
    const lock = await client.getMailboxLock('INBOX')
    try {
      const since = new Date(Date.now() - sinceDays * 86_400_000)
      const found = await client.search({ since, subject: '[SignKit:' }, { uid: true })
      const uids = Array.isArray(found) ? found : []
      if (!uids.length) return []
      const seen: number[] = []
      for await (const msg of client.fetch(uids, { uid: true, source: true }, { uid: true })) {
        if (!msg.source) continue
        const parsed = await simpleParser(msg.source)
        if (!(parsed.subject || '').includes('[SignKit:')) continue
        const attachments = parsed.attachments
          .filter((a) => /\.(signkit|pdf)$/i.test(a.filename || ''))
          .map((a) => ({ filename: a.filename!, content: a.content }))
        if (!attachments.length) continue
        out.push({
          uid: String(msg.uid),
          from: parsed.from?.value?.[0]?.address || parsed.from?.text || '',
          subject: parsed.subject || '',
          date: (parsed.date ?? new Date()).toISOString(),
          attachments
        })
        seen.push(msg.uid)
      }
      if (seen.length) await client.messageFlagsAdd(seen, ['\\Seen'], { uid: true })
    } finally {
      lock.release()
    }
  } finally {
    await client.logout().catch(() => client.close())
  }
  return out
}

// ---------- Test ----------
interface ProtoResult { ok: boolean; skipped?: boolean; error?: string }

async function testAccount(acc: MailAccount): Promise<{ smtp: ProtoResult; imap: ProtoResult }> {
  const result: { smtp: ProtoResult; imap: ProtoResult } = { smtp: { ok: false }, imap: { ok: false, skipped: true } }
  if (isResendApi(acc)) return { ...result, smtp: await testResend(acc) }
  try {
    const t = await transporter(acc)
    try { await t.verify(); result.smtp = { ok: true } } finally { t.close() }
  } catch (e) {
    result.smtp = { ok: false, error: friendlyError(e, acc) }
  }
  if (acc.imap?.host) {
    try {
      const c = await imapClient(acc)
      await c.connect()
      await c.logout().catch(() => c.close())
      result.imap = { ok: true }
    } catch (e) {
      result.imap = { ok: false, error: friendlyError(e, acc) }
    }
  }
  return result
}

// ---------- IPC ----------
type AccountInput = Omit<MailAccount, 'id' | 'hasSecret'> & { id?: string }

function cleanAccount(input: AccountInput, id: string, hasSecret: boolean): MailAccount {
  return {
    id,
    label: input.label || input.email,
    provider: input.provider || 'custom',
    fromName: input.fromName || '',
    email: input.email.trim(),
    auth: input.auth || 'password',
    smtp: { host: input.smtp.host.trim(), port: Number(input.smtp.port), secure: !!input.smtp.secure },
    imap: input.imap?.host ? { host: input.imap.host.trim(), port: Number(input.imap.port), secure: !!input.imap.secure } : undefined,
    username: (input.username || input.email).trim(),
    hasSecret,
    isDefault: input.isDefault
  }
}

export function registerMailIpc(): void {
  ipcMain.handle('mail:presets', () => PRESETS)
  ipcMain.handle('mail:list', async () => {
    const [list, stale] = await Promise.all([loadAccounts(), readJson<string[]>(RECONNECT, [])])
    return list.map((a) => (a.auth !== 'password' && stale.includes(a.id) ? { ...a, needsReconnect: true } : a))
  })

  /** Saved OAuth client for a provider: the ID and whether a secret is stored (the secret itself stays in main). */
  ipcMain.handle('mail:oauthClient', async (_e, provider: OAuthProvider) => {
    const c = (await loadClients())[provider]
    return c?.clientId ? { clientId: c.clientId, hasSecret: !!c.clientSecret } : null
  })

  ipcMain.handle('mail:save', async (_e, args: { account: AccountInput; secret?: { password: string } }) => {
    const list = await loadAccounts()
    const id = args.account.id || uid()
    const existing = list.find((a) => a.id === id)
    if (args.secret?.password) {
      await writeJson<MailSecret>(secretPath(id), { kind: 'password', password: args.secret.password })
      clearTokenCache(id)
    }
    const hasSecret = !!args.secret?.password || !!existing?.hasSecret
    const acc = cleanAccount({ ...args.account, auth: args.secret?.password ? 'password' : args.account.auth }, id, hasSecret)
    if (!acc.email || !acc.smtp.host) throw new Error('Email address and SMTP server are required')
    if (!list.length) acc.isDefault = true
    else acc.isDefault = existing?.isDefault ?? false
    const next = existing ? list.map((a) => (a.id === id ? acc : a)) : [...list, acc]
    await saveAccounts(next)
    return acc
  })

  ipcMain.handle('mail:delete', async (_e, id: string) => {
    await removeBlob(secretPath(id))
    clearTokenCache(id)
    await setNeedsReconnect(id, false)
    await saveAccounts((await loadAccounts()).filter((a) => a.id !== id))
    return true
  })

  ipcMain.handle('mail:setDefault', async (_e, id: string) => {
    await saveAccounts((await loadAccounts()).map((a) => ({ ...a, isDefault: a.id === id })))
    return true
  })

  /** Test a saved account (id) or an unsaved draft (account + password). */
  ipcMain.handle('mail:test', async (_e, args: string | { account: AccountInput; secret?: { password: string } }) => {
    if (typeof args === 'string') return testAccount(await resolveAccount(args))
    const tmpId = args.account.id || `__test_${uid()}`
    const draft = cleanAccount(args.account, tmpId, true)
    // Use the provided password, or the stored one for an existing account.
    if (args.secret?.password) {
      const original = await loadSecret(tmpId)
      await writeJson<MailSecret>(secretPath(tmpId), { kind: 'password', password: args.secret.password })
      try { return await testAccount(draft) } finally {
        if (original) await writeJson(secretPath(tmpId), original)
        else await removeBlob(secretPath(tmpId))
      }
    }
    return testAccount(draft)
  })

  ipcMain.handle('mail:sendTest', async (_e, id?: string) => {
    const acc = await resolveAccount(id)
    return sendMail(acc.id, {
      to: [acc.email],
      subject: 'SignKit test email',
      text: 'This is a test from SignKit. Your email account is set up correctly.',
      html: '<p style="font-family:system-ui">This is a test from <b>SignKit</b>. Your email account is set up correctly.</p>'
    })
  })

  ipcMain.handle(
    'mail:oauthStart',
    async (_e, args: { provider: OAuthProvider; clientId: string; clientSecret?: string; presetKey?: string; fromName?: string; accountId?: string }) => {
      const list = await loadAccounts()
      const target = args.accountId ? list.find((a) => a.id === args.accountId) : undefined
      const clientId = (args.clientId || '').trim()
      let clientSecret = args.clientSecret?.trim() || undefined
      // Renderer omits a secret it never saw: merge the stored one (saved client, or the account being reconnected).
      if (!clientSecret) {
        const saved = (await loadClients())[args.provider]
        if (saved?.clientId === clientId) clientSecret = saved.clientSecret
        if (!clientSecret && target) {
          const s = await loadSecret(target.id)
          if (s?.kind === 'oauth' && s.clientId === clientId) clientSecret = s.clientSecret
        }
      }
      const r = await runOAuth(args.provider, clientId, clientSecret, target?.email)
      if (!r.email) throw new Error('Signed in, but the email address could not be read')
      if (target && target.email.toLowerCase() !== r.email.toLowerCase())
        throw new Error(`You signed in as ${r.email}, but this account is ${target.email}. Reconnect with the same account, or add ${r.email} as a new account.`)
      const existing = target ?? list.find((a) => a.email.toLowerCase() === r.email.toLowerCase())
      const id = existing?.id ?? uid()
      const secret: OAuthSecret = { kind: 'oauth', provider: args.provider, clientId, clientSecret, refreshToken: r.refreshToken }
      await writeJson<MailSecret>(secretPath(id), secret)
      clearTokenCache(id)
      await setNeedsReconnect(id, false)
      const clients = await loadClients()
      await writeJson<OAuthClients>(OAUTH_CLIENTS, { ...clients, [args.provider]: { clientId, clientSecret } })
      const preset = getPreset(args.presetKey || (args.provider === 'google' ? 'gmail' : 'outlook'))!
      const acc: MailAccount = {
        id,
        label: existing?.label || r.email,
        provider: preset.key,
        fromName: args.fromName || existing?.fromName || '',
        email: r.email,
        auth: args.provider === 'google' ? 'oauth-google' : 'oauth-microsoft',
        smtp: existing?.smtp ?? preset.smtp,
        imap: existing?.imap ?? preset.imap,
        username: r.email,
        hasSecret: true,
        isDefault: existing?.isDefault ?? list.length === 0
      }
      await saveAccounts(existing ? list.map((a) => (a.id === id ? acc : a)) : [...list, acc])
      return { email: r.email, account: acc }
    }
  )
}
