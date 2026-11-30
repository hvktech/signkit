// Vault-backed storage for envelopes, templates and hash-chained audit trails.
import type { AuditAction, AuditEvent, Envelope } from '@shared/types'
import { hasBlob, listDir, readBlob, readJson, removeBlob, sha256, uid, writeBlob, writeJson } from '../vault'

const envDir = (id: string): string => `envelopes/${id}`
const tplDir = (id: string): string => `templates/${id}`

export async function listEnvelopes(): Promise<Envelope[]> {
  const ids = await listDir('envelopes').catch(() => [] as string[])
  const out: Envelope[] = []
  for (const id of ids) {
    if (!(await hasBlob(`${envDir(id)}/envelope.json`))) continue
    try {
      out.push(await readJson<Envelope>(`${envDir(id)}/envelope.json`, null as unknown as Envelope))
    } catch {
      /* skip unreadable */
    }
  }
  return out.filter(Boolean).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export async function getEnvelope(id: string): Promise<Envelope | null> {
  if (!(await hasBlob(`${envDir(id)}/envelope.json`))) return null
  return readJson<Envelope>(`${envDir(id)}/envelope.json`, null as unknown as Envelope)
}

export async function saveEnvelope(env: Envelope): Promise<Envelope> {
  env.updatedAt = new Date().toISOString()
  await writeJson(`${envDir(env.id)}/envelope.json`, env)
  return env
}

export async function getDocument(id: string): Promise<Buffer> {
  return readBlob(`${envDir(id)}/document.pdf`)
}
export async function saveDocument(id: string, pdf: Uint8Array): Promise<void> {
  await writeBlob(`${envDir(id)}/document.pdf`, pdf)
}
export async function getFinal(id: string): Promise<Buffer | null> {
  if (!(await hasBlob(`${envDir(id)}/final.pdf`))) return null
  return readBlob(`${envDir(id)}/final.pdf`)
}
export async function saveFinal(id: string, pdf: Uint8Array): Promise<void> {
  await writeBlob(`${envDir(id)}/final.pdf`, pdf)
}
export async function deleteEnvelope(id: string): Promise<void> {
  await removeBlob(envDir(id))
}

// ---- Audit ----
export async function getAudit(id: string): Promise<AuditEvent[]> {
  return readJson<AuditEvent[]>(`${envDir(id)}/audit.json`, [])
}

export function hashEvent(e: Omit<AuditEvent, 'hash'>): string {
  const { id, envelopeId, at, action, actor, detail, docHash, prevHash } = e
  return sha256(Buffer.from(prevHash + JSON.stringify({ id, envelopeId, at, action, actor, detail, docHash, prevHash })))
}

export function makeEvent(
  prev: AuditEvent[] | string,
  envelopeId: string,
  action: AuditAction,
  actor: string,
  detail?: string,
  docHash?: string
): AuditEvent {
  const prevHash = typeof prev === 'string' ? prev : prev.length ? prev[prev.length - 1].hash : '0'.repeat(64)
  const base = { id: uid(), envelopeId, at: new Date().toISOString(), action, actor, detail, docHash, prevHash }
  return { ...base, hash: hashEvent(base) }
}

export async function appendAudit(
  envelopeId: string,
  action: AuditAction,
  actor: string,
  detail?: string,
  docHash?: string
): Promise<AuditEvent> {
  const list = await getAudit(envelopeId)
  const ev = makeEvent(list, envelopeId, action, actor, detail, docHash)
  list.push(ev)
  await writeJson(`${envDir(envelopeId)}/audit.json`, list)
  return ev
}

/** Append events produced elsewhere (e.g. by a signer) re-chaining them onto our trail. */
export async function mergeAudit(envelopeId: string, foreign: AuditEvent[]): Promise<void> {
  const list = await getAudit(envelopeId)
  const known = new Set(list.map((e) => e.id))
  for (const f of foreign) {
    if (known.has(f.id)) continue
    const prevHash = list.length ? list[list.length - 1].hash : '0'.repeat(64)
    const base = { id: f.id, envelopeId, at: f.at, action: f.action, actor: f.actor, detail: f.detail, docHash: f.docHash, prevHash }
    list.push({ ...base, hash: hashEvent(base) })
  }
  await writeJson(`${envDir(envelopeId)}/audit.json`, list)
}

export function verifyChain(list: AuditEvent[]): boolean {
  let prev = '0'.repeat(64)
  for (const e of list) {
    if (e.prevHash !== prev) return false
    if (hashEvent(e) !== e.hash) return false
    prev = e.hash
  }
  return true
}

// ---- Templates ----
export async function listTemplates(): Promise<Envelope[]> {
  const ids = await listDir('templates').catch(() => [] as string[])
  const out: Envelope[] = []
  for (const id of ids) {
    if (await hasBlob(`${tplDir(id)}/envelope.json`)) out.push(await readJson<Envelope>(`${tplDir(id)}/envelope.json`, null as unknown as Envelope))
  }
  return out.filter(Boolean).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}
export async function getTemplate(id: string): Promise<{ envelope: Envelope; pdf: Buffer } | null> {
  if (!(await hasBlob(`${tplDir(id)}/envelope.json`))) return null
  return {
    envelope: await readJson<Envelope>(`${tplDir(id)}/envelope.json`, null as unknown as Envelope),
    pdf: await readBlob(`${tplDir(id)}/document.pdf`)
  }
}
export async function saveTemplate(env: Envelope, pdf: Uint8Array): Promise<Envelope> {
  await writeJson(`${tplDir(env.id)}/envelope.json`, env)
  await writeBlob(`${tplDir(env.id)}/document.pdf`, pdf)
  return env
}
export async function deleteTemplate(id: string): Promise<void> {
  await removeBlob(tplDir(id))
}
