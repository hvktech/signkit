// Local signing server core (no Electron imports, so it can be tested with plain Node).
// Serves the signing page and an end-to-end encrypted mailbox API on 127.0.0.1 only. The public internet reaches it
// through a Cloudflare tunnel. Documents are AES-256-GCM encrypted with a key that exists only in the link #fragment,
// so neither the tunnel nor any log can read them.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import { createCipheriv, createDecipheriv, createHash, timingSafeEqual } from 'crypto'
import { randomBytes } from 'crypto'
import { promises as fs } from 'fs'
import { join, normalize, sep } from 'path'

export const MAX_BODY = 30 * 1024 * 1024

// ---- Crypto helpers ----
export const b64url = (b: Buffer): string => b.toString('base64url')
export const sha256hex = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex')
export const newSecret = (bytes = 32): string => b64url(randomBytes(bytes))

/** blob = 12-byte IV || ciphertext || 16-byte tag (WebCrypto AES-GCM layout). */
export function encryptBlob(key: Buffer, plain: Buffer): Buffer {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  return Buffer.concat([iv, c.update(plain), c.final(), c.getAuthTag()])
}
export function decryptBlob(key: Buffer, blob: Buffer): Buffer {
  if (blob.length < 12 + 16) throw new Error('Encrypted reply is too short')
  const iv = blob.subarray(0, 12)
  const tag = blob.subarray(blob.length - 16)
  const d = createDecipheriv('aes-256-gcm', key, iv)
  d.setAuthTag(tag)
  return Buffer.concat([d.update(blob.subarray(12, blob.length - 16)), d.final()])
}
/** Constant-time compare of a presented secret against a stored sha256 hex hash. */
export function secretMatches(storedHashHex: string, presented: string): boolean {
  const a = Buffer.from(sha256hex(presented), 'hex')
  const b = Buffer.from(storedHashHex, 'hex')
  return a.length === b.length && b.length === 32 && timingSafeEqual(a, b)
}

// ---- Store contract (implemented by the vault in the app, by memory in tests) ----
export interface ServedSession {
  signerHash: string
  expiresAt: string
  revoked?: boolean
  submittedAt?: string | null
  openedAt?: string | null
}
export class HttpError extends Error {
  status: number
  constructor(status: number, msg: string) { super(msg); this.status = status }
}
export interface SignServerDeps {
  webRoot: string
  lookup(id: string): Promise<ServedSession | null>
  getRequest(id: string): Promise<Buffer | null>
  /** First successful request fetch. */
  onOpened(id: string): Promise<void>
  /** Called once with the encrypted reply. Throw HttpError to reject (the session stays open). */
  onReply(id: string, blob: Buffer): Promise<void>
  log?(msg: string): void
}

const STATIC: Record<string, string> = {
  '/': 'index.html', '/index.html': 'index.html', '/app.js': 'app.js', '/logic.js': 'logic.js', '/styles.css': 'styles.css'
}
const MIME: Record<string, string> = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  woff2: 'font/woff2', woff: 'font/woff', svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon'
}
export const CSP = "default-src 'none'; script-src 'self' https://cdnjs.cloudflare.com; worker-src blob: https://cdnjs.cloudflare.com; " +
  "connect-src 'self' https://cdnjs.cloudflare.com; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; " +
  "img-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'"
const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': CSP,
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow'
}
const ID_RE = /^[A-Za-z0-9_-]{16,64}$/

// ---- Rate limiting of bad keys ----
const BAD_PER_SESSION = 20
const BAD_PER_IP = 30
const IP_WINDOW = 15 * 60_000

export interface SignServer { server: Server; port: number; close(): Promise<void> }

export function startSignServer(deps: SignServerDeps, port = 0): Promise<SignServer> {
  const badBySession = new Map<string, number>()
  const badByIp = new Map<string, { n: number; t: number }>()
  const log = deps.log ?? (() => undefined)

  const send = (res: ServerResponse, status: number, body: string | Buffer, type = 'application/json; charset=utf-8'): void => {
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) })
    res.end(body)
  }
  const json = (res: ServerResponse, status: number, obj: unknown): void => send(res, status, JSON.stringify(obj))
  const err = (res: ServerResponse, status: number, msg: string): void => json(res, status, { error: msg })

  const clientIp = (req: IncomingMessage): string => {
    // cloudflared sets these; the socket itself is always 127.0.0.1.
    const h = req.headers['cf-connecting-ip'] ?? req.headers['x-forwarded-for']
    const v = Array.isArray(h) ? h[0] : h
    return (v ?? req.socket.remoteAddress ?? '?').split(',')[0].trim().slice(0, 64)
  }
  const ipBlocked = (ip: string): boolean => {
    const e = badByIp.get(ip)
    if (!e) return false
    if (Date.now() - e.t > IP_WINDOW) { badByIp.delete(ip); return false }
    return e.n >= BAD_PER_IP
  }
  const noteBad = (ip: string, id: string): void => {
    const e = badByIp.get(ip)
    if (!e || Date.now() - e.t > IP_WINDOW) badByIp.set(ip, { n: 1, t: Date.now() })
    else e.n++
    badBySession.set(id, (badBySession.get(id) ?? 0) + 1)
  }

  const readBody = (req: IncomingMessage): Promise<Buffer> => new Promise((resolve, reject) => {
    const len = Number(req.headers['content-length'] ?? 0)
    if (len > MAX_BODY) { reject(new HttpError(413, 'Your response is too large.')); return }
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) { reject(new HttpError(413, 'Your response is too large.')); req.destroy() } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })

  async function serveStatic(res: ServerResponse, rel: string): Promise<void> {
    const root = normalize(deps.webRoot)
    const file = normalize(join(root, rel))
    if (!file.startsWith(root + sep)) return err(res, 404, 'Not found')
    try {
      const body = await fs.readFile(file)
      send(res, 200, body, MIME[file.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream')
    } catch {
      err(res, 404, 'Not found')
    }
  }

  /** Validates id + key; returns the session or writes an error response. */
  async function authorize(req: IncomingMessage, res: ServerResponse, id: string): Promise<ServedSession | null> {
    const ip = clientIp(req)
    if (ipBlocked(ip)) { err(res, 429, 'Too many attempts. Please try again later.'); return null }
    if ((badBySession.get(id) ?? 0) >= BAD_PER_SESSION) { err(res, 423, 'This signing link was locked after too many failed attempts. Ask the sender to resend it.'); return null }
    const s = await deps.lookup(id)
    const key = req.headers['x-sk-key']
    const presented = typeof key === 'string' ? key : ''
    if (!s || !presented || presented.length > 200 || !secretMatches(s.signerHash, presented)) {
      noteBad(ip, id)
      err(res, s ? 403 : 404, 'This signing link is not valid.')
      return null
    }
    if (s.revoked) { err(res, 410, 'This signing link was cancelled by the sender.'); return null }
    if (Date.parse(s.expiresAt) < Date.now()) { err(res, 410, 'This signing link has expired.'); return null }
    return s
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let path: string
    try { path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname) } catch { return err(res, 400, 'Bad request') }
    const method = req.method ?? 'GET'

    if (method === 'GET' || method === 'HEAD') {
      const f = STATIC[path]
      if (f) return serveStatic(res, f)
      if (/^\/fonts\/[A-Za-z0-9_.-]+\.(woff2?|ttf)$/.test(path) && !path.includes('..')) return serveStatic(res, path.slice(1))
      if (path === '/api/ping') return json(res, 200, { ok: true })
    }
    const m = /^\/api\/s\/([^/]+)(\/request|\/reply)?$/.exec(path)
    if (!m || !ID_RE.test(m[1])) return err(res, 404, 'Not found')
    const id = m[1]
    const sub = m[2] ?? ''

    if (method === 'GET' && sub === '') {
      const s = await authorize(req, res, id)
      if (!s) return
      return json(res, 200, { status: s.submittedAt ? 'submitted' : 'open', expiresAt: s.expiresAt, openedAt: s.openedAt ?? null, submittedAt: s.submittedAt ?? null })
    }
    if (method === 'GET' && sub === '/request') {
      const s = await authorize(req, res, id)
      if (!s) return
      if (s.submittedAt) return err(res, 409, 'A response has already been submitted with this link.')
      const blob = await deps.getRequest(id)
      if (!blob) return err(res, 410, 'This document is no longer available.')
      if (!s.openedAt) deps.onOpened(id).catch((e: Error) => log(`onOpened failed: ${e.message}`))
      return send(res, 200, blob, 'application/octet-stream')
    }
    if (method === 'PUT' && sub === '/reply') {
      const s = await authorize(req, res, id)
      if (!s) return
      if (s.submittedAt) return err(res, 409, 'A response has already been submitted with this link.')
      const body = await readBody(req)
      if (body.length < 28) return err(res, 400, 'Empty response.')
      await deps.onReply(id, body)
      return json(res, 200, { ok: true })
    }
    return err(res, 404, 'Not found')
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : 500
      if (status === 500) log(`server error: ${(e as Error).message}`)
      if (!res.headersSent) err(res, status, status === 500 ? 'The sender’s computer could not process this request. Please try again.' : (e as Error).message)
      else res.destroy()
    })
  })
  server.requestTimeout = 120_000
  server.headersTimeout = 30_000

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject)
      const addr = server.address()
      const p = typeof addr === 'object' && addr ? addr.port : port
      resolve({ server, port: p, close: () => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()) }) })
    })
  })
}
