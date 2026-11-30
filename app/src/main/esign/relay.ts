// End-to-end encrypted signing-link relay.
// The relay only ever sees opaque AES-256-GCM blobs. The key and the signer secret travel only in the
// link fragment (#id.signerSecret.key), which browsers never send to any server.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'
import type { Envelope, Recipient } from '@shared/types'
import { readJson, writeJson } from '../vault'

export const DEFAULT_PAGE_URL = 'https://signkit-sign.pages.dev'
export const DEFAULT_RELAY_URL = 'https://raimofhynvwhqvbzumqq.supabase.co/functions/v1/relay'
const MAX_DAYS = 120
const DAY = 86_400_000

// ---- Settings ----
export interface SigningSettings { pageUrl: string; relayUrl: string; attachPdf: boolean }
const SETTINGS = 'signing-settings.json'
export async function getSigningSettings(): Promise<SigningSettings> {
  const s = await readJson<Partial<SigningSettings>>(SETTINGS, {})
  return { pageUrl: s.pageUrl || DEFAULT_PAGE_URL, relayUrl: s.relayUrl || DEFAULT_RELAY_URL, attachPdf: !!s.attachPdf }
}
export async function setSigningSettings(patch: Partial<SigningSettings>): Promise<SigningSettings> {
  const cur = await getSigningSettings()
  const clean = (u: string | undefined, d: string): string => {
    const v = (u ?? '').trim().replace(/\/+$/, '')
    if (!v) return d
    if (!/^https:\/\/[^\s/]+/i.test(v) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(v)) throw new Error('URLs must start with https://')
    return v
  }
  const next: SigningSettings = {
    pageUrl: patch.pageUrl !== undefined ? clean(patch.pageUrl, DEFAULT_PAGE_URL) : cur.pageUrl,
    relayUrl: patch.relayUrl !== undefined ? clean(patch.relayUrl, DEFAULT_RELAY_URL) : cur.relayUrl,
    attachPdf: patch.attachPdf !== undefined ? !!patch.attachPdf : cur.attachPdf
  }
  await writeJson(SETTINGS, next)
  return next
}

// ---- Payloads (mirrored in signing-web/app.js) ----
export interface RequestPayload {
  v: 1
  envelope: Envelope // only what this signer needs: no secrets, other access codes stripped
  recipientId: string
  pdfB64: string
  senderName: string
  senderEmail: string
  message: string
  accessCodeHash?: string // 'sha256:<salt>:<hex sha256(salt + ":" + code.trim())>'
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

// ---- Crypto ----
export const b64url = (b: Buffer): string => b.toString('base64url')
export const sha256hex = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex')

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

// ---- Per-envelope session store (encrypted vault) ----
export interface RelaySession {
  recipientId: string
  sessionId: string
  senderSecret: string
  signerSecret: string
  key: string // base64url AES-256 key
  link: string
  createdAt: string
  expiresAt: string
  email: string
  name: string
  viewedRecorded?: boolean
  revoked?: boolean
  done?: boolean
}
const sessFile = (envId: string): string => `envelopes/${envId}/relay.json`
export const listSessions = (envId: string): Promise<RelaySession[]> => readJson<RelaySession[]>(sessFile(envId), [])
export const saveSessions = (envId: string, list: RelaySession[]): Promise<void> => writeJson(sessFile(envId), list)
export async function updateSession(envId: string, sessionId: string, patch: Partial<RelaySession>): Promise<void> {
  const list = await listSessions(envId)
  const s = list.find((x) => x.sessionId === sessionId)
  if (!s) return
  Object.assign(s, patch)
  await saveSessions(envId, list)
}

// ---- HTTP ----
async function call(base: string, method: string, path: string, opts: { key?: string; json?: unknown; body?: Buffer } = {}): Promise<Response> {
  const headers: Record<string, string> = {}
  if (opts.key) headers['x-sk-key'] = opts.key
  let body: BodyInit | undefined
  if (opts.json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(opts.json) }
  else if (opts.body) { headers['content-type'] = 'application/octet-stream'; body = new Uint8Array(opts.body) }
  let res: Response
  try {
    res = await fetch(`${base}${path}`, { method, headers, body, signal: AbortSignal.timeout(60_000) })
  } catch (e) {
    throw new Error(`Could not reach the signing relay (${(e as Error).message})`)
  }
  return res
}
async function failMsg(res: Response): Promise<string> {
  try { const j = (await res.json()) as { error?: string }; if (j?.error) return j.error } catch { /* not json */ }
  return `Relay error ${res.status}`
}

export async function testRelay(relayUrl?: string): Promise<{ ok: boolean; ms: number; error?: string }> {
  const base = relayUrl || (await getSigningSettings()).relayUrl
  const t = Date.now()
  try {
    const res = await call(base, 'GET', '/health')
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean }
    return { ok: res.ok && !!j.ok, ms: Date.now() - t, error: res.ok ? undefined : `HTTP ${res.status}` }
  } catch (e) {
    return { ok: false, ms: Date.now() - t, error: (e as Error).message }
  }
}

/** Build the per-signer request payload. */
export function buildRequestPayload(env: Envelope, r: Recipient, pdf: Buffer, accessCodeHash: string | undefined, expiresAt: string): RequestPayload {
  const envelope: Envelope = {
    ...env,
    mailAccountId: undefined,
    voidReason: undefined,
    recipients: env.recipients.map((x) => ({ ...x, accessCode: undefined, email: x.id === r.id ? x.email : '', verification: undefined })),
    // all fields, so conditions/formulas evaluate exactly as on the desktop; others' filled values are shown read-only
    fields: env.fields
  }
  return {
    v: 1, envelope, recipientId: r.id, pdfB64: pdf.toString('base64'),
    senderName: env.senderName, senderEmail: env.senderEmail, message: env.message ?? '',
    accessCodeHash, expiresAt
  }
}

/** Create a relay session, upload the encrypted request and return the stored session (incl. link). */
export async function createSession(env: Envelope, r: Recipient, pdf: Buffer, accessCodeHash?: string): Promise<RelaySession> {
  const cfg = await getSigningSettings()
  const sessionId = b64url(randomBytes(18)) // 24 chars
  const senderSecret = b64url(randomBytes(32))
  const signerSecret = b64url(randomBytes(32))
  const key = randomBytes(32)
  const cap = Date.now() + MAX_DAYS * DAY - 60_000
  const want = env.expiresAt ? Math.min(Date.parse(env.expiresAt) + DAY, cap) : cap
  const expiresAt = new Date(Math.max(want, Date.now() + DAY)).toISOString()
  let res = await call(cfg.relayUrl, 'POST', '/s', { json: { id: sessionId, senderHash: sha256hex(senderSecret), signerHash: sha256hex(signerSecret), expiresAt } })
  if (!res.ok) throw new Error(`Could not create signing link: ${await failMsg(res)}`)
  const payload = buildRequestPayload(env, r, pdf, accessCodeHash, expiresAt)
  const blob = encryptBlob(key, Buffer.from(JSON.stringify(payload), 'utf8'))
  if (blob.length > 30 * 1024 * 1024) throw new Error('This document is too large for a signing link (max about 22 MB)')
  res = await call(cfg.relayUrl, 'PUT', `/s/${sessionId}/request`, { key: senderSecret, body: blob })
  if (!res.ok) throw new Error(`Could not upload the document: ${await failMsg(res)}`)
  const sess: RelaySession = {
    recipientId: r.id, sessionId, senderSecret, signerSecret, key: b64url(key),
    link: `${cfg.pageUrl}/#${sessionId}.${signerSecret}.${b64url(key)}`,
    createdAt: new Date().toISOString(), expiresAt, email: r.email, name: r.name
  }
  const list = await listSessions(env.id)
  list.push(sess)
  await saveSessions(env.id, list)
  return sess
}

export interface SessionStatus { status: 'open' | 'submitted' | 'revoked' | 'expired' | 'gone'; expiresAt?: string; openedAt?: string | null; submittedAt?: string | null }
export async function sessionStatus(s: RelaySession): Promise<SessionStatus> {
  const cfg = await getSigningSettings()
  const res = await call(cfg.relayUrl, 'GET', `/s/${s.sessionId}`, { key: s.senderSecret })
  if (res.status === 404 || res.status === 410) return { status: res.status === 410 ? 'expired' : 'gone' }
  if (!res.ok) throw new Error(await failMsg(res))
  return (await res.json()) as SessionStatus
}

/** Fetch and decrypt a reply. Returns null when not submitted yet. */
export async function fetchReply(s: RelaySession): Promise<ReplyPayload | null> {
  const cfg = await getSigningSettings()
  const res = await call(cfg.relayUrl, 'GET', `/s/${s.sessionId}/reply`, { key: s.senderSecret })
  if (res.status === 204) return null
  if (!res.ok) throw new Error(await failMsg(res))
  const blob = Buffer.from(await res.arrayBuffer())
  let json: ReplyPayload
  try {
    json = JSON.parse(decryptBlob(Buffer.from(s.key, 'base64url'), blob).toString('utf8')) as ReplyPayload
  } catch {
    throw new Error('A reply could not be decrypted (it may have been tampered with)')
  }
  if (json?.v !== 1) throw new Error('Unsupported reply version')
  return json
}

export async function revokeSession(s: RelaySession): Promise<void> {
  const cfg = await getSigningSettings()
  const res = await call(cfg.relayUrl, 'DELETE', `/s/${s.sessionId}`, { key: s.senderSecret })
  if (!res.ok && res.status !== 404 && res.status !== 410) throw new Error(await failMsg(res))
}

/** Revoke sessions of an envelope (all, or only one recipient's). Best effort; never throws. */
export async function revokeAll(envId: string, recipientId?: string): Promise<number> {
  const list = await listSessions(envId)
  let n = 0
  for (const s of list) {
    if (s.revoked || (recipientId && s.recipientId !== recipientId)) continue
    try { await revokeSession(s); s.revoked = true; n++ } catch (e) { console.warn('[relay] revoke failed', s.sessionId, (e as Error).message) }
  }
  if (list.length) await saveSessions(envId, list)
  return n
}

/** The newest usable session for a recipient (not revoked, not expired, same email). */
export async function activeSession(envId: string, r: Recipient): Promise<RelaySession | null> {
  const list = await listSessions(envId)
  const s = list.filter((x) => x.recipientId === r.id && !x.revoked && !x.done).pop()
  if (!s || s.email !== r.email || s.name !== r.name || Date.parse(s.expiresAt) < Date.now() + 3_600_000) return null
  return s
}
