// Signing links served from this computer.
// A local HTTP server (127.0.0.1 only, see signcore.ts) serves the signing page and the end-to-end encrypted documents;
// a bundled Cloudflare tunnel (see tunnelcore.ts) gives it a public https address. The AES key and the signer secret
// travel only in the link fragment (#id.signerSecret.key), which browsers never send to any server.
import { BrowserWindow, app } from 'electron'
import { join } from 'path'
import { randomBytes } from 'crypto'
import type { Envelope, Recipient } from '@shared/types'
import { readJson, writeJson, writeBlob, readBlob, hasBlob } from '../vault'
import { bundledCloudflared } from '../vendor'
import { b64url, decryptBlob, encryptBlob, HttpError, MAX_BODY, sha256hex, startSignServer, type SignServer } from './signcore'
import { TunnelManager, type TunnelStatus } from './tunnelcore'

export { b64url, sha256hex, encryptBlob, decryptBlob }
const MAX_DAYS = 120
const DAY = 86_400_000

// ---- Settings ----
export interface SigningSettings {
  attachPdf: boolean
  autoStart: boolean
  keepInTray: boolean
  openAtLogin: boolean
  namedHostname: string
  hasToken: boolean
  port: number
}
interface StoredSettings extends Omit<SigningSettings, 'hasToken'> { lastHost?: string }
const SETTINGS = 'signing-settings.json'
const TOKEN = 'tunnel-token.json'

async function rawSettings(): Promise<StoredSettings> {
  const s = await readJson<Partial<StoredSettings>>(SETTINGS, {})
  return {
    attachPdf: !!s.attachPdf,
    autoStart: s.autoStart !== false,
    keepInTray: s.keepInTray !== false,
    openAtLogin: s.openAtLogin !== false,
    namedHostname: s.namedHostname ?? '',
    port: typeof s.port === 'number' ? s.port : 0,
    lastHost: s.lastHost
  }
}
async function readToken(): Promise<string> {
  return (await readJson<{ token?: string }>(TOKEN, {})).token ?? ''
}
export async function getSigningSettings(): Promise<SigningSettings> {
  const { lastHost: _l, ...s } = await rawSettings()
  return { ...s, hasToken: !!(await readToken()) }
}
export async function setSigningSettings(patch: Partial<SigningSettings> & { token?: string }): Promise<SigningSettings> {
  const cur = await rawSettings()
  const next: StoredSettings = { ...cur }
  for (const k of ['attachPdf', 'autoStart', 'keepInTray', 'openAtLogin'] as const) if (patch[k] !== undefined) next[k] = !!patch[k]
  let tunnelChanged = false
  if (patch.namedHostname !== undefined) {
    const h = patch.namedHostname.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase()
    if (h && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)) throw new Error('Enter a hostname such as sign.example.com')
    tunnelChanged ||= h !== cur.namedHostname
    next.namedHostname = h
  }
  if (patch.token !== undefined) {
    const t = patch.token.trim()
    if (t && !/^[A-Za-z0-9+/=_-]{40,}$/.test(t)) throw new Error('That does not look like a Cloudflare tunnel token')
    await writeJson(TOKEN, { token: t })
    tunnelChanged = true
  }
  await writeJson(SETTINGS, next)
  if (patch.openAtLogin !== undefined && app.isPackaged) app.setLoginItemSettings({ openAtLogin: next.openAtLogin, args: ['--hidden'] })
  if (tunnelChanged && tunnel) { const was = tunnel.running; tunnel.stop(); tunnel = null; if (was) await startTunnel() }
  return getSigningSettings()
}

// ---- Payloads (mirrored in resources/signing-web/app.js) ----
export interface RequestPayload {
  v: 1
  envelope: Envelope
  recipientId: string
  pdfB64: string
  senderName: string
  senderEmail: string
  message: string
  accessCodeHash?: string
  expiresAt: string
}
export type ReplyAction = 'signed' | 'declined' | 'approved' | 'viewed'
export interface ReplyPayload {
  v: 1
  envelopeId: string
  recipientId: string
  action: ReplyAction
  values: Record<string, string>
  declineReason?: string
  verification: { methods: string[]; typedName?: string }
  signedAt: string
  userAgent: string
  timezone: string
  pdfSha256: string
}

// ---- Per-envelope session store (encrypted vault) ----
export interface WebSession {
  recipientId: string
  sessionId: string
  signerHash: string // the server verifies against this hash only
  signerSecret: string // kept (encrypted vault) only to rebuild the link for reminders / address changes
  key: string // base64url AES-256 key
  createdAt: string
  expiresAt: string
  email: string
  name: string
  openedAt?: string | null
  submittedAt?: string | null
  viewedRecorded?: boolean
  revoked?: boolean
  done?: boolean
  host?: string // address last emailed to this recipient
  hostResentAt?: string
}
const sessFile = (envId: string): string => `envelopes/${envId}/web-sessions.json`
const reqFile = (envId: string, sid: string): string => `envelopes/${envId}/web/${sid}.req`
const INDEX = 'web-sessions-index.json'

const locks = new Map<string, Promise<unknown>>()
function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  locks.set(key, next.catch(() => undefined))
  return next
}

export const listSessions = (envId: string): Promise<WebSession[]> => readJson<WebSession[]>(sessFile(envId), [])
const saveSessions = (envId: string, list: WebSession[]): Promise<void> => writeJson(sessFile(envId), list)
export function updateSession(envId: string, sessionId: string, patch: Partial<WebSession>): Promise<void> {
  return withLock(envId, async () => {
    const list = await listSessions(envId)
    const s = list.find((x) => x.sessionId === sessionId)
    if (!s) return
    Object.assign(s, patch)
    await saveSessions(envId, list)
  })
}
async function envOfSession(sessionId: string): Promise<string | null> {
  const idx = await readJson<Record<string, string>>(INDEX, {})
  return idx[sessionId] ?? null
}
async function findSession(sessionId: string): Promise<{ envId: string; s: WebSession } | null> {
  const envId = await envOfSession(sessionId)
  if (!envId) return null
  const s = (await listSessions(envId)).find((x) => x.sessionId === sessionId)
  return s ? { envId, s } : null
}

export function linkOf(s: WebSession, baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/#${s.sessionId}.${s.signerSecret}.${s.key}`
}

/** Build the per-signer request payload (no secrets; other recipients' emails and codes stripped). */
export function buildRequestPayload(env: Envelope, r: Recipient, pdf: Buffer, accessCodeHash: string | undefined, expiresAt: string): RequestPayload {
  const envelope: Envelope = {
    ...env,
    mailAccountId: undefined,
    voidReason: undefined,
    recipients: env.recipients.map((x) => ({ ...x, accessCode: undefined, email: x.id === r.id ? x.email : '', verification: undefined })),
    fields: env.fields
  }
  return {
    v: 1, envelope, recipientId: r.id, pdfB64: pdf.toString('base64'),
    senderName: env.senderName, senderEmail: env.senderEmail, message: env.message ?? '',
    accessCodeHash, expiresAt
  }
}

/** Create a session and store its encrypted request locally. */
export async function createSession(env: Envelope, r: Recipient, pdf: Buffer, accessCodeHash?: string): Promise<WebSession> {
  const sessionId = b64url(randomBytes(18))
  const signerSecret = b64url(randomBytes(32))
  const key = randomBytes(32)
  const cap = Date.now() + MAX_DAYS * DAY - 60_000
  const want = env.expiresAt ? Math.min(Date.parse(env.expiresAt) + DAY, cap) : cap
  const expiresAt = new Date(Math.max(want, Date.now() + DAY)).toISOString()
  const payload = buildRequestPayload(env, r, pdf, accessCodeHash, expiresAt)
  const blob = encryptBlob(key, Buffer.from(JSON.stringify(payload), 'utf8'))
  if (blob.length > MAX_BODY) throw new Error('This document is too large for a signing link (max about 22 MB)')
  await writeBlob(reqFile(env.id, sessionId), blob)
  const sess: WebSession = {
    recipientId: r.id, sessionId, signerHash: sha256hex(signerSecret), signerSecret, key: b64url(key),
    createdAt: new Date().toISOString(), expiresAt, email: r.email, name: r.name
  }
  await withLock(env.id, async () => {
    const list = await listSessions(env.id)
    list.push(sess)
    await saveSessions(env.id, list)
  })
  await withLock(INDEX, async () => {
    const idx = await readJson<Record<string, string>>(INDEX, {})
    idx[sessionId] = env.id
    await writeJson(INDEX, idx)
  })
  return sess
}

/** Revoke sessions of an envelope (all, or one recipient's). Never throws. */
export async function revokeAll(envId: string, recipientId?: string): Promise<number> {
  return withLock(envId, async () => {
    const list = await listSessions(envId)
    let n = 0
    for (const s of list) {
      if (s.revoked || s.done || (recipientId && s.recipientId !== recipientId)) continue
      s.revoked = true
      n++
    }
    if (n) await saveSessions(envId, list)
    return n
  }).catch(() => 0)
}

/** The newest usable session for a recipient (not revoked/done/expiring, same name and email). */
export async function activeSession(envId: string, r: Recipient): Promise<WebSession | null> {
  const list = await listSessions(envId)
  const s = list.filter((x) => x.recipientId === r.id && !x.revoked && !x.done).pop()
  if (!s || s.email !== r.email || s.name !== r.name || s.submittedAt || Date.parse(s.expiresAt) < Date.now() + 3_600_000) return null
  if (!(await hasBlob(reqFile(envId, s.sessionId)))) return null
  return s
}

// ---- Hooks set by the e-sign IPC module ----
type ReplyHandler = (envId: string, s: WebSession, reply: ReplyPayload) => Promise<void>
type OpenedHandler = (envId: string, s: WebSession) => Promise<void>
type HostHandler = (url: string) => void
let onReplyHook: ReplyHandler | null = null
let onOpenedHook: OpenedHandler | null = null
let onHostHook: HostHandler | null = null
export function setHandlers(h: { reply: ReplyHandler; opened: OpenedHandler; host: HostHandler }): void {
  onReplyHook = h.reply; onOpenedHook = h.opened; onHostHook = h.host
}

export function broadcast(channel: string, ...args: unknown[]): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, ...args)
}

// ---- Local server ----
export function signingWebRoot(): string {
  // resources/** is packaged (asar + asarUnpack); in dev it's <app>/resources
  return join(app.getAppPath(), 'resources', 'signing-web')
}

let server: SignServer | null = null
let serverStarting: Promise<SignServer> | null = null
export async function ensureServer(): Promise<number> {
  if (server) return server.port
  if (!serverStarting) {
    serverStarting = (async () => {
      const cfg = await rawSettings()
      const deps = {
        webRoot: signingWebRoot(),
        log: (m: string) => console.warn('[signserver]', m),
        lookup: async (id: string) => {
          return (await findSession(id))?.s ?? null
        },
        getRequest: async (id: string) => {
          const f = await findSession(id)
          if (!f) return null
          try { return await readBlob(reqFile(f.envId, id)) } catch { return null }
        },
        onOpened: async (id: string) => {
          const f = await findSession(id)
          if (!f || f.s.openedAt) return
          const at = new Date().toISOString()
          await updateSession(f.envId, id, { openedAt: at })
          await onOpenedHook?.(f.envId, { ...f.s, openedAt: at })
          broadcast('esign:changed', f.envId)
        },
        onReply: async (id: string, blob: Buffer) => {
          const f = await findSession(id)
          if (!f) throw new HttpError(404, 'This signing link is not valid.')
          let reply: ReplyPayload
          try { reply = JSON.parse(decryptBlob(Buffer.from(f.s.key, 'base64url'), blob).toString('utf8')) as ReplyPayload }
          catch { throw new HttpError(400, 'Your response could not be read. Please reload the page and try again.') }
          if (reply?.v !== 1) throw new HttpError(400, 'Unsupported response version.')
          // claim the session atomically so a second PUT gets 409
          const claimed = await withLock(f.envId, async () => {
            const list = await listSessions(f.envId)
            const s = list.find((x) => x.sessionId === id)
            if (!s || s.submittedAt) return false
            s.submittedAt = new Date().toISOString()
            await saveSessions(f.envId, list)
            return true
          })
          if (!claimed) throw new HttpError(409, 'A response has already been submitted with this link.')
          await writeBlob(`envelopes/${f.envId}/web/${id}.reply`, blob)
          try {
            await onReplyHook?.(f.envId, f.s, reply)
          } catch (e) {
            const msg = (e as Error).message
            if (!/already|Final document/i.test(msg)) {
              await updateSession(f.envId, id, { submittedAt: null })
              throw new HttpError(422, `Your response could not be recorded: ${msg}`)
            }
          } finally {
            broadcast('esign:changed', f.envId)
          }
        }
      }
      let s: SignServer
      try { s = await startSignServer(deps, cfg.port || 0) } catch { s = await startSignServer(deps, 0) }
      if (s.port !== cfg.port) await writeJson(SETTINGS, { ...cfg, port: s.port })
      server = s
      return s
    })().finally(() => { serverStarting = null })
  }
  return (await serverStarting).port
}

// ---- Tunnel ----
let tunnel: TunnelManager | null = null
let lastStatus: TunnelStatus = { state: 'stopped', url: null, mode: 'quick', since: new Date().toISOString() }
export const tunnelStatus = (): TunnelStatus => lastStatus

async function makeTunnel(): Promise<TunnelManager> {
  const bin = bundledCloudflared()
  if (!bin) throw new Error('The signing server component (cloudflared) is missing from this installation. Reinstall SignKit.')
  const port = await ensureServer()
  const cfg = await rawSettings()
  const token = await readToken()
  const named = token && cfg.namedHostname ? { token, hostname: cfg.namedHostname } : undefined
  return new TunnelManager({
    bin, port, named,
    onStatus: (s) => {
      lastStatus = s
      broadcast('esign:tunnel', s)
      if (s.state === 'online' && s.url) void noteHost(s.url)
    }
  })
}
async function noteHost(url: string): Promise<void> {
  const cfg = await rawSettings()
  if (cfg.lastHost !== url) await writeJson(SETTINGS, { ...cfg, lastHost: url })
  onHostHook?.(url)
}

export async function startTunnel(): Promise<TunnelStatus> {
  if (!tunnel) tunnel = await makeTunnel()
  tunnel.start()
  return tunnel.status
}
export function stopTunnel(): TunnelStatus {
  tunnel?.stop()
  return lastStatus
}
export async function restartTunnel(): Promise<TunnelStatus> {
  if (tunnel) { tunnel.stop(); tunnel = null }
  return startTunnel()
}
/** Public base URL, starting the tunnel if needed. */
export async function publicUrl(timeoutMs = 45_000): Promise<string> {
  await startTunnel()
  return tunnel!.waitOnline(timeoutMs)
}
/** Current URL without starting anything. */
export const currentUrl = (): string | null => (lastStatus.state === 'online' ? lastStatus.url : null)

export async function shutdownLinks(): Promise<void> {
  tunnel?.stop()
  tunnel = null
  if (server) { const s = server; server = null; await s.close().catch(() => undefined) }
}

/** True when any envelope has an open web session. */
export async function anyWaiting(envIds: string[]): Promise<boolean> {
  for (const id of envIds) if ((await listSessions(id)).some((s) => !s.revoked && !s.done && !s.submittedAt)) return true
  return false
}
