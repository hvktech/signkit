// OAuth2 (loopback + PKCE) for Google and Microsoft mail via XOAUTH2.
import { shell } from 'electron'
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'http'
import { randomBytes, createHash } from 'crypto'
import type { AddressInfo } from 'net'

export type OAuthProvider = 'google' | 'microsoft'

export interface OAuthSecret {
  kind: 'oauth'
  provider: OAuthProvider
  clientId: string
  clientSecret?: string
  refreshToken: string
}

/** Thrown when the stored refresh token no longer works and the user must sign in again. */
export class ReconnectRequiredError extends Error {
  readonly reconnect = true
}

const CFG = {
  google: {
    auth: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: 'https://mail.google.com/ openid email',
    name: 'Google'
  },
  microsoft: {
    auth: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'offline_access openid email https://outlook.office.com/SMTP.Send https://outlook.office.com/IMAP.AccessAsUser.All',
    name: 'Microsoft'
  }
}

const TIMEOUT_MS = 5 * 60_000
const b64url = (b: Buffer): string => b.toString('base64url')

function emailFromIdToken(idToken?: string): string {
  if (!idToken) return ''
  try {
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'))
    return payload.email || payload.preferred_username || payload.upn || ''
  } catch {
    return ''
  }
}

/** Turns provider error codes into actionable messages. */
export function friendlyOAuthError(provider: OAuthProvider, code: string, desc = ''): string {
  const p = CFG[provider].name
  const d = desc.toLowerCase()
  const tail = desc ? ` (${code}: ${desc})` : ` (${code})`
  if (code === 'access_denied') {
    if (/cancel|declin|denied the request/.test(d) || !desc)
      return `Sign-in was cancelled or permission was not granted. Try again and allow access to mail.${provider === 'google' ? ' If Google said the app is not verified or blocked access, add your address as a test user on the OAuth consent screen.' : ''}${tail}`
    return provider === 'google'
      ? `Google blocked access. On the OAuth consent screen, add your address under "Test users" (or publish the app), then try again.${tail}`
      : `Access was denied. Your organization may require an admin to approve the app.${tail}`
  }
  if (/redirect_uri|aadsts50011|aadsts500113/.test(d) || code === 'redirect_uri_mismatch')
    return provider === 'google'
      ? `Redirect mismatch. Make sure the OAuth client type is "Desktop app" (not "Web application").${tail}`
      : `Redirect mismatch. Add platform "Mobile and desktop applications" with redirect URI http://localhost in your app registration.${tail}`
  if (code === 'invalid_client' || /aadsts7000215|aadsts700016|client secret/.test(d))
    return provider === 'google'
      ? `Google did not accept the Client ID / secret. Copy both again from the "Desktop app" OAuth client.${tail}`
      : `Microsoft did not accept the Application (client) ID. Check it, and that "Allow public client flows" is enabled if asked.${tail}`
  if (/aadsts50020|aadsts50194|aadsts700016|unauthorized_client/.test(d) || code === 'unauthorized_client')
    return `This account type is not allowed by the app registration. Set supported accounts to "Personal Microsoft accounts and work/school".${tail}`
  if (/aadsts65001|consent/.test(d)) return `Permission has not been granted. Try again and accept the requested permissions, or ask your admin.${tail}`
  if (code === 'invalid_scope') return `${p} rejected the requested mail permissions. Check the API permissions / Gmail API are enabled.${tail}`
  if (code === 'invalid_grant') return `${p} sign-in expired or was revoked. Reconnect the account.${tail}`
  return `${p} sign-in failed${tail}`
}

async function tokenRequest(provider: OAuthProvider, body: Record<string, string>): Promise<Record<string, string>> {
  let res: Response
  try {
    res = await fetch(CFG[provider].token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body).toString(),
      signal: AbortSignal.timeout(30_000)
    })
  } catch (e) {
    throw new Error(`Could not reach ${CFG[provider].name}. Check your internet connection. (${(e as Error).message})`)
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, string>
  if (!res.ok) {
    const code = json.error || String(res.status)
    const msg = friendlyOAuthError(provider, code, json.error_description || '')
    if (body.grant_type === 'refresh_token' && (code === 'invalid_grant' || code === 'interaction_required' || code === 'invalid_client'))
      throw new ReconnectRequiredError(msg)
    throw new Error(msg)
  }
  return json
}

const page = (ok: boolean, msg: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"><title>SignKit</title></head><body style="font-family:system-ui;padding:40px;max-width:560px">` +
  `<h2>${ok ? 'Signed in' : 'Sign-in failed'}</h2><p>${msg.replace(/[<>&]/g, '')}</p><p>You can close this tab and return to SignKit.</p></body></html>`

/** Listens on 127.0.0.1 and (best effort) ::1 on the same port, so "localhost" works whichever way the browser resolves it. */
async function listenLoopback(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ port: number; close: () => void }> {
  const v4: Server = createServer(handler)
  await new Promise<void>((resolve, reject) => { v4.once('error', reject); v4.listen(0, '127.0.0.1', () => resolve()) })
  const port = (v4.address() as AddressInfo).port
  const v6: Server = createServer(handler)
  let v6ok = false
  await new Promise<void>((resolve) => {
    v6.once('error', () => resolve())
    v6.listen(port, '::1', () => { v6ok = true; resolve() })
  })
  return { port, close: () => { v4.close(); if (v6ok) v6.close() } }
}

/** Runs the browser sign-in and returns email + refresh token. */
export async function runOAuth(
  provider: OAuthProvider, clientId: string, clientSecret?: string, loginHint?: string
): Promise<{ email: string; refreshToken: string; accessToken: string }> {
  if (!clientId) throw new Error('Client ID is required')
  if (provider === 'google' && !clientSecret) throw new Error('Client secret is required for Google')
  const verifier = b64url(randomBytes(32))
  const challenge = b64url(createHash('sha256').update(verifier).digest())
  const state = b64url(randomBytes(16))

  let onResult: (r: { code?: string; error?: string; desc?: string }) => void = () => {}
  const result = new Promise<{ code?: string; error?: string; desc?: string }>((r) => { onResult = r })
  let done = false

  const srv = await listenLoopback((req, res) => {
    const url = new URL(req.url || '/', 'http://localhost')
    const code = url.searchParams.get('code')
    const err = url.searchParams.get('error')
    if (done || (!code && !err)) { res.writeHead(404).end(); return }
    let r: { code?: string; error?: string; desc?: string }
    if (url.searchParams.get('state') !== state) r = { error: 'state_mismatch', desc: 'The sign-in response did not match this request.' }
    else if (code) r = { code }
    else r = { error: err!, desc: url.searchParams.get('error_description') || '' }
    done = true
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(page(!!r.code, r.code ? 'SignKit is finishing the setup.' : friendlyOAuthError(provider, r.error!, r.desc)))
    onResult(r)
  })
  // Google accepts 127.0.0.1 for Desktop clients; Microsoft matches the registered "http://localhost" on any port.
  const redirectUri = provider === 'google' ? `http://127.0.0.1:${srv.port}` : `http://localhost:${srv.port}`

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: CFG[provider].scope,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state
  })
  if (provider === 'google') { params.set('access_type', 'offline'); params.set('prompt', 'consent') }
  else params.set('prompt', 'select_account')
  if (loginHint) params.set('login_hint', loginHint)

  let timer: NodeJS.Timeout | undefined
  try {
    await shell.openExternal(`${CFG[provider].auth}?${params}`)
    const r = await Promise.race([
      result,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(
          `Sign-in timed out after 5 minutes. If you closed the browser window, just try again.${provider === 'google' ? ' If Google showed "Access blocked", add your address as a test user on the OAuth consent screen.' : ''}`
        )), TIMEOUT_MS)
      })
    ])
    if (!r.code) throw new Error(r.error === 'state_mismatch' ? 'Sign-in failed: the response did not match this request. Try again.' : friendlyOAuthError(provider, r.error!, r.desc))
    const body: Record<string, string> = {
      client_id: clientId, code: r.code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri
    }
    if (clientSecret) body.client_secret = clientSecret
    if (provider === 'microsoft') body.scope = CFG.microsoft.scope
    const tok = await tokenRequest(provider, body)
    if (!tok.refresh_token) {
      throw new Error(provider === 'google'
        ? 'Google did not return a refresh token. Remove SignKit\'s access at myaccount.google.com/permissions and sign in again.'
        : 'Microsoft did not return a refresh token. Make sure offline_access is among the API permissions.')
    }
    return { email: emailFromIdToken(tok.id_token), refreshToken: tok.refresh_token, accessToken: tok.access_token }
  } finally {
    if (timer) clearTimeout(timer)
    srv.close()
  }
}

const cache = new Map<string, { token: string; exp: number }>()

/**
 * Returns a valid access token, refreshing if needed. `onRotate` is called when the provider
 * issues a new refresh token (Microsoft rotates them) so the caller can persist it.
 */
export async function getAccessToken(
  accountId: string, s: OAuthSecret, onRotate?: (refreshToken: string) => Promise<void>
): Promise<string> {
  const c = cache.get(accountId)
  if (c && c.exp > Date.now() + 60_000) return c.token
  const body: Record<string, string> = { client_id: s.clientId, refresh_token: s.refreshToken, grant_type: 'refresh_token' }
  if (s.clientSecret) body.client_secret = s.clientSecret
  if (s.provider === 'microsoft') body.scope = CFG.microsoft.scope
  const tok = await tokenRequest(s.provider, body)
  if (tok.refresh_token && tok.refresh_token !== s.refreshToken && onRotate) await onRotate(tok.refresh_token).catch(() => {})
  cache.set(accountId, { token: tok.access_token, exp: Date.now() + Number(tok.expires_in || 3000) * 1000 })
  return tok.access_token
}

export function clearTokenCache(accountId: string): void {
  cache.delete(accountId)
}
