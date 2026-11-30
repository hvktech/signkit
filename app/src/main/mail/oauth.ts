// OAuth2 (loopback + PKCE) for Google and Microsoft mail via XOAUTH2.
import { shell } from 'electron'
import { createServer } from 'http'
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

const CFG = {
  google: {
    auth: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: 'https://mail.google.com/ openid email'
  },
  microsoft: {
    auth: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'offline_access openid email https://outlook.office.com/SMTP.Send https://outlook.office.com/IMAP.AccessAsUser.All'
  }
}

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

async function tokenRequest(provider: OAuthProvider, body: Record<string, string>): Promise<Record<string, string>> {
  const res = await fetch(CFG[provider].token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString()
  })
  const json = (await res.json()) as Record<string, string>
  if (!res.ok) throw new Error(`Sign-in failed: ${json.error_description || json.error || res.status}`)
  return json
}

/** Runs the browser sign-in and returns email + refresh token. */
export async function runOAuth(
  provider: OAuthProvider, clientId: string, clientSecret?: string
): Promise<{ email: string; refreshToken: string; accessToken: string }> {
  if (!clientId) throw new Error('Client ID is required')
  const verifier = b64url(randomBytes(32))
  const challenge = b64url(createHash('sha256').update(verifier).digest())
  const state = b64url(randomBytes(16))

  const server = createServer()
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as AddressInfo).port
  const redirectUri = `http://127.0.0.1:${port}`

  const codePromise = new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Sign-in timed out')), 5 * 60_000)
    server.on('request', (req, res) => {
      const url = new URL(req.url || '/', redirectUri)
      const code = url.searchParams.get('code')
      const err = url.searchParams.get('error')
      if (!code && !err) { res.writeHead(404).end(); return }
      const ok = !!code && url.searchParams.get('state') === state
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(`<html><body style="font-family:system-ui;padding:40px"><h2>${ok ? 'Signed in' : 'Sign-in failed'}</h2><p>You can close this tab and return to SignKit.</p></body></html>`)
      clearTimeout(timer)
      if (ok) resolve(code!)
      else reject(new Error(err ? `Sign-in failed: ${err}` : 'Sign-in failed: state mismatch'))
    })
  })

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
  await shell.openExternal(`${CFG[provider].auth}?${params}`)

  try {
    const code = await codePromise
    const body: Record<string, string> = {
      client_id: clientId, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri
    }
    if (clientSecret) body.client_secret = clientSecret
    const tok = await tokenRequest(provider, body)
    if (!tok.refresh_token) throw new Error('No refresh token returned. Remove SignKit access in your account and try again.')
    return { email: emailFromIdToken(tok.id_token), refreshToken: tok.refresh_token, accessToken: tok.access_token }
  } finally {
    server.close()
  }
}

const cache = new Map<string, { token: string; exp: number }>()

export async function getAccessToken(accountId: string, s: OAuthSecret): Promise<string> {
  const c = cache.get(accountId)
  if (c && c.exp > Date.now() + 60_000) return c.token
  const body: Record<string, string> = { client_id: s.clientId, refresh_token: s.refreshToken, grant_type: 'refresh_token' }
  if (s.clientSecret) body.client_secret = s.clientSecret
  if (s.provider === 'microsoft') body.scope = CFG.microsoft.scope
  const tok = await tokenRequest(s.provider, body)
  cache.set(accountId, { token: tok.access_token, exp: Date.now() + Number(tok.expires_in || 3000) * 1000 })
  return tok.access_token
}

export function clearTokenCache(accountId: string): void {
  cache.delete(accountId)
}
