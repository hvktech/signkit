// SignKit signing relay. Stores only end-to-end encrypted blobs; the AES key lives in the
// email link's #fragment and never reaches this server. Auth is by per-session secrets
// (sender secret and signer secret), of which only SHA-256 hashes are stored.
// Deployed to Supabase project "signkit" as function "relay" with verify_jwt = false.
import { createClient } from 'npm:@supabase/supabase-js@2'

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
const MAX = 30 * 1024 * 1024
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, x-sk-key, authorization, apikey, x-client-info',
  'Access-Control-Max-Age': '86400'
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } })
const err = (status: number, error: string) => json({ error }, status)

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, '0')).join('')
}
function safeEq(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}
const ID = /^[A-Za-z0-9_-]{16,64}$/
const HASH = /^[0-9a-f]{64}$/

async function load(id: string) {
  if (!ID.test(id)) return null
  const { data } = await db.from('sk_sessions').select('*').eq('id', id).maybeSingle()
  return data
}
async function readBody(req: Request): Promise<Uint8Array | null> {
  const len = Number(req.headers.get('content-length') || 0)
  if (len > MAX) return null
  const buf = new Uint8Array(await req.arrayBuffer())
  return buf.byteLength > MAX || buf.byteLength === 0 ? null : buf
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors })
  const parts = new URL(req.url).pathname.split('/').filter(Boolean)
  const i = parts.indexOf('relay')
  const [res, id, sub] = parts.slice(i + 1)
  if (res === 'health') return json({ ok: true })
  if (res !== 's') return err(404, 'Not found')
  const key = req.headers.get('x-sk-key') || ''

  try {
    // Create a session (sender). Body: { id, senderHash, signerHash, expiresAt }
    if (!id && req.method === 'POST') {
      const b = await req.json().catch(() => null)
      if (!b || !ID.test(b.id) || !HASH.test(b.senderHash) || !HASH.test(b.signerHash)) return err(400, 'Bad request')
      const max = Date.now() + 120 * 864e5
      const exp = Math.min(Date.parse(b.expiresAt) || Date.now() + 30 * 864e5, max)
      const { error } = await db.from('sk_sessions').insert({ id: b.id, sender_hash: b.senderHash, signer_hash: b.signerHash, expires_at: new Date(exp).toISOString() })
      if (error) return err(409, 'Session exists')
      return json({ id: b.id })
    }

    const s = await load(id)
    if (!s) return err(404, 'This signing link is not valid or was removed.')
    const h = await sha256(key)
    const isSender = safeEq(h, s.sender_hash)
    const isSigner = safeEq(h, s.signer_hash)
    const expired = Date.parse(s.expires_at) < Date.now()

    if (!sub && req.method === 'GET') {
      if (!isSender && !isSigner) return err(403, 'Forbidden')
      return json({ status: expired && s.status === 'open' ? 'expired' : s.status, expiresAt: s.expires_at, openedAt: s.opened_at, submittedAt: s.submitted_at })
    }
    if (!sub && req.method === 'DELETE') {
      if (!isSender) return err(403, 'Forbidden')
      await db.storage.from('sk').remove([`${id}/request.bin`, `${id}/reply.bin`])
      await db.from('sk_sessions').update({ status: 'revoked' }).eq('id', id)
      return json({ ok: true })
    }
    if (sub === 'request' && req.method === 'PUT') {
      if (!isSender) return err(403, 'Forbidden')
      const body = await readBody(req)
      if (!body) return err(413, 'Document too large (max 30 MB)')
      const { error } = await db.storage.from('sk').upload(`${id}/request.bin`, body, { upsert: true, contentType: 'application/octet-stream' })
      if (error) return err(500, error.message)
      return json({ ok: true })
    }
    if (sub === 'request' && req.method === 'GET') {
      if (!isSigner && !isSender) return err(403, 'Forbidden')
      if (s.status === 'revoked') return err(410, 'The sender cancelled this signing request.')
      if (s.status === 'submitted' && isSigner) return err(409, 'You have already completed this document. The sender will email you the final copy.')
      if (expired) return err(410, 'This signing link has expired. Ask the sender to resend it.')
      const { data, error } = await db.storage.from('sk').download(`${id}/request.bin`)
      if (error || !data) return err(404, 'Document not found')
      if (isSigner && !s.opened_at) await db.from('sk_sessions').update({ opened_at: new Date().toISOString() }).eq('id', id)
      return new Response(data, { headers: { ...cors, 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } })
    }
    if (sub === 'reply' && req.method === 'PUT') {
      if (!isSigner) return err(403, 'Forbidden')
      if (s.status !== 'open') return err(409, s.status === 'revoked' ? 'The sender cancelled this signing request.' : 'Already submitted.')
      if (expired) return err(410, 'This signing link has expired.')
      const body = await readBody(req)
      if (!body) return err(413, 'Reply too large (max 30 MB)')
      const { error } = await db.storage.from('sk').upload(`${id}/reply.bin`, body, { upsert: false, contentType: 'application/octet-stream' })
      if (error) return err(409, 'Already submitted.')
      await db.from('sk_sessions').update({ status: 'submitted', submitted_at: new Date().toISOString() }).eq('id', id)
      return json({ ok: true })
    }
    if (sub === 'reply' && req.method === 'GET') {
      if (!isSender) return err(403, 'Forbidden')
      if (s.status !== 'submitted') return new Response(null, { status: 204, headers: cors })
      const { data, error } = await db.storage.from('sk').download(`${id}/reply.bin`)
      if (error || !data) return err(404, 'Reply not found')
      return new Response(data, { headers: { ...cors, 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } })
    }
    return err(405, 'Method not allowed')
  } catch (e) {
    return err(500, (e as Error).message)
  }
})
