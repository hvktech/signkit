// E-signature IPC: envelopes, packages, sealing, verification, templates, certificate.
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { promises as fs } from 'fs'
import { randomBytes } from 'crypto'
import type { AuditEvent, Envelope, Field, HistoryRecord, Profile, Recipient, RecipientVerification, SignPackageManifest } from '@shared/types'
import { isActorRole, needsFields, normName, validateRecipient } from '@shared/esign-logic'
import { readJson, sha256, uid } from '../vault'
import { sendMail, fetchSignKitMail, getDefaultAccount, type OutgoingMail } from './mail'
import * as store from '../esign/store'
import { buildPackage, parsePackage } from '../esign/package'
import { certificatePdf, sealEnvelope, selfSign, stampOnly } from '../esign/seal'
import { verifyPdf } from '../esign/verify'
import { certInfo, exportPublicPem, generateCert, importCert } from '../esign/cert'

type Manifest = SignPackageManifest & { audit?: AuditEvent[] }

const profile = (): Promise<Profile> => readJson<Profile>('profile.json', { name: '', email: '', initials: '', theme: 'system' })
const who = (r: { name: string; email: string }): string => `${r.name} <${r.email}>`
const subjectOf = (env: Envelope): string => `[SignKit:${env.id}] ${env.title}`
const fileSafe = (s: string): string => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'document'
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const isActor = (r: Recipient): boolean => isActorRole(r.role)
const senderWho = (env: Envelope): string => who({ name: env.senderName, email: env.senderEmail })
const DAY = 86_400_000

function win(): BrowserWindow | undefined {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
}

function mailHtml(heading: string, lines: string[], note?: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f5f5f7;font-family:-apple-system,Segoe UI,Inter,Arial,sans-serif;color:#1a1b22">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table width="560" cellpadding="0" cellspacing="0" style="background:#fff;border:1px solid #e4e4e8;border-radius:14px;overflow:hidden">
<tr><td style="height:5px;background:#4f55e6"></td></tr>
<tr><td style="padding:28px 32px">
<div style="font-size:13px;color:#6b6f7a;margin-bottom:8px">SignKit</div>
<h1 style="margin:0 0 16px;font-size:20px;font-weight:600">${esc(heading)}</h1>
${lines.map((l) => `<p style="margin:0 0 12px;font-size:14px;line-height:1.55">${l}</p>`).join('')}
${note ? `<div style="margin-top:20px;padding:14px 16px;background:#f3f3fe;border-radius:10px;font-size:13px;line-height:1.5;color:#3a3d8f">${note}</div>` : ''}
</td></tr>
<tr><td style="padding:16px 32px;border-top:1px solid #eee;font-size:12px;color:#8a8f98">Sent with SignKit - documents are processed on your own computer.</td></tr>
</table></td></tr></table></body></html>`
}


// ---- Access codes: only a salted hash ever leaves this computer ----
export function hashAccessCode(code: string, salt = randomBytes(12).toString('hex')): string {
  return `sha256:${salt}:${sha256(Buffer.from(salt + ':' + code.trim()))}`
}
function accessCodeMatches(stored: string, code: string): boolean {
  const parts = stored.split(':')
  if (parts.length === 3) return parts[2] === sha256(Buffer.from(parts[1] + ':' + code.trim()))
  return stored === 'sha256:' + sha256(Buffer.from(code.trim())) // legacy unsalted packages
}

/** Strip secrets and hash access codes before a package leaves this computer. */
function packageEnvelope(env: Envelope, forId: string): Envelope {
  return {
    ...env,
    mailAccountId: undefined,
    recipients: env.recipients.map((r) => ({
      ...r,
      accessCode: r.id === forId && r.accessCode ? hashAccessCode(r.accessCode) : undefined
    }))
  }
}

const verbOf = (r: Recipient): string => (r.role === 'approver' ? 'approve' : r.role === 'viewer' ? 'review' : 'sign')

async function sendRequest(env: Envelope, r: Recipient, pdf: Buffer, kind: 'request' | 'reminder' | 'resend' | 'corrected' = 'request'): Promise<void> {
  const manifest: Manifest = { format: 'signkit-envelope', version: 1, envelope: packageEnvelope(env, r.id), forRecipientId: r.id, replyTo: env.senderEmail }
  const pkg = await buildPackage(manifest, pdf)
  const preview = Buffer.from(await stampOnly(pdf, env.fields))
  const verb = verbOf(r)
  const prefix = kind === 'reminder' ? 'Reminder: ' : kind === 'corrected' ? 'Updated: ' : ''
  const heading = `${prefix}${env.senderName} asked you to ${verb} "${env.title}"`
  const lines = [
    `Hi ${esc(r.name)},`,
    `${esc(env.senderName)} (${esc(env.senderEmail)}) sent you <b>${esc(env.title)}</b> to ${verb}.`,
    ...(kind === 'corrected' ? ['The sender corrected some details. Please use this new file and ignore earlier ones.'] : []),
    ...(env.message ? [`<i>"${esc(env.message).replace(/\n/g, '<br>')}"</i>`] : []),
    ...(env.expiresAt ? [`Please complete it by <b>${new Date(env.expiresAt).toDateString()}</b>.`] : [])
  ]
  const note = `<b>How to ${verb}:</b> open the attached <b>${esc(fileSafe(env.title))}.signkit</b> file in SignKit (free, works offline) to review and ${verb}. A plain PDF copy is attached for reading.${r.accessCode ? '<br>The sender will give you an access code separately.' : ''}`
  const mail: OutgoingMail = {
    to: [r.email],
    subject: subjectOf(env),
    text: `${prefix}${env.senderName} asked you to ${verb} "${env.title}".\n\n${env.message ? env.message + '\n\n' : ''}Open the attached .signkit file in SignKit to review and ${verb}. A PDF copy is attached for reading.`,
    html: mailHtml(heading, lines, note),
    attachments: [
      { filename: `${fileSafe(env.title)}.signkit`, content: pkg, contentType: 'application/zip' },
      { filename: `${fileSafe(env.title)}.pdf`, content: preview, contentType: 'application/pdf' }
    ],
    replyTo: env.senderEmail
  }
  await sendMail(env.mailAccountId, mail)
}

/** Recipients of the current signing-order group who still have to act. */
function currentGroup(env: Envelope): Recipient[] {
  const open = env.recipients.filter((r) => isActor(r) && r.status !== 'signed' && r.status !== 'declined')
  if (!open.length) return []
  const group = Math.min(...open.map((r) => r.order))
  return open.filter((r) => r.order === group)
}

/** Store a standalone certificate / audit PDF for history. Best effort. */
async function keepCertificate(env: Envelope, finalHash: string): Promise<void> {
  try {
    await store.saveCertificate(env.id, await certificatePdf(env, await store.getAudit(env.id), finalHash))
  } catch { /* regenerated on demand */ }
}

/** Send to the next signing group, or seal and distribute when everyone has finished. */
async function advanceOrComplete(env: Envelope): Promise<Envelope> {
  if (env.status !== 'sent') return env
  const pdf = await store.getDocument(env.id)
  if (env.recipients.some((r) => r.status === 'declined')) {
    env.status = 'declined'
    env.completedAt = new Date().toISOString()
    const d = env.recipients.find((r) => r.status === 'declined')!
    await store.appendAudit(env.id, 'declined', who(d), d.declineReason ? `Envelope declined: ${d.declineReason}` : 'Envelope declined')
    await store.saveEnvelope(env)
    await keepCertificate(env, '')
    return env
  }
  const open = env.recipients.filter((r) => isActor(r) && r.status !== 'signed')
  if (open.length === 0) {
    env.completedAt = new Date().toISOString()
    const audit = await store.getAudit(env.id)
    const completedEv = await store.appendAudit(env.id, 'completed', 'system', 'All parties completed', env.originalHash)
    const finalPdf = await sealEnvelope(env, pdf, [...audit, completedEv])
    const finalHash = sha256(finalPdf)
    await store.saveFinal(env.id, finalPdf)
    env.currentHash = finalHash
    env.status = 'completed'
    await store.appendAudit(env.id, 'sealed', 'system', 'Certificate of Completion added and PAdES signature applied', finalHash)
    await store.saveEnvelope(env)
    await keepCertificate(env, finalHash)
    const to = Array.from(new Set([...env.recipients.map((r) => r.email), env.senderEmail].filter(Boolean)))
    try {
      await sendMail(env.mailAccountId, {
        to,
        subject: subjectOf(env),
        text: `"${env.title}" is complete. The signed PDF with its Certificate of Completion is attached.`,
        html: mailHtml(`"${env.title}" is complete`, [
          'Everyone has finished. The final, digitally signed PDF is attached.',
          'It includes a Certificate of Completion with the full audit trail. Keep it for your records.'
        ]),
        attachments: [{ filename: `${fileSafe(env.title)} (signed).pdf`, content: finalPdf, contentType: 'application/pdf' }]
      })
      await store.appendAudit(env.id, 'sent', 'system', `Final document emailed to ${to.join(', ')}`, finalHash)
    } catch (e) {
      await store.appendAudit(env.id, 'sent', 'system', `Final document could not be emailed: ${(e as Error).message}`)
    }
    return env
  }
  const group = Math.min(...open.map((r) => r.order))
  const targets = open.filter((r) => r.order === group && r.status === 'pending')
  for (const r of targets) {
    if (r.role === 'in-person') {
      r.status = 'sent'
      await store.appendAudit(env.id, 'sent', senderWho(env), `Ready for in-person signing by ${who(r)} on the sender's computer (order ${group})`, env.originalHash)
      continue
    }
    await sendRequest(env, r, pdf)
    r.status = 'sent'
    await store.appendAudit(env.id, 'sent', senderWho(env), `Sent to ${who(r)} (order ${group})`, env.originalHash)
  }
  // CC recipients get the final copy; mark them as informed
  for (const cc of env.recipients.filter((r) => r.role === 'cc' && r.status === 'pending')) cc.status = 'sent'
  return store.saveEnvelope(env)
}

async function importReplyData(data: Uint8Array, via: 'file' | 'mail' | 'host'): Promise<Envelope> {
  const { manifest, pdf } = await parsePackage(data)
  const incoming = manifest.envelope
  const env = await store.getEnvelope(incoming.id)
  if (!env) throw new Error('This reply belongs to an envelope that is not on this computer')
  if (sha256(pdf) !== env.originalHash) throw new Error('The document in this reply does not match the original')
  if (env.status !== 'sent') throw new Error(`This envelope is already ${env.status}`)
  const rid = manifest.forRecipientId
  const mine = env.recipients.find((r) => r.id === rid)
  const theirs = incoming.recipients.find((r) => r.id === rid)
  if (!mine || !theirs) throw new Error('Unknown recipient in reply')
  if (mine.status === 'signed' || mine.status === 'declined') throw new Error(`${mine.name} already responded`)
  if (theirs.status !== 'signed' && theirs.status !== 'declined') throw new Error('This file has not been signed yet')
  for (const f of env.fields) {
    if (f.recipientId !== rid) continue
    const nf = incoming.fields.find((x) => x.id === f.id)
    if (nf) f.value = nf.value
  }
  if (theirs.status === 'signed') {
    const errs = Object.values(validateRecipient(env.fields, rid, {}))
    if (errs.length) throw new Error(`Reply from ${mine.name} is incomplete: ${errs[0]}`)
  }
  mine.status = theirs.status
  mine.signedAt = theirs.signedAt
  mine.declineReason = theirs.declineReason
  mine.verification = theirs.verification
  if (via === 'mail') await store.appendAudit(env.id, 'mail-received', 'system', `Reply from ${who(mine)} received by email`)
  await store.mergeAudit(env.id, (manifest.audit ?? []).filter((e) => e.envelopeId === env.id))
  await store.appendAudit(env.id, 'imported', 'system', `${via === 'host' ? 'In-person response' : 'Reply'} from ${who(mine)} recorded (${theirs.status})`, env.originalHash)
  await store.saveEnvelope(env)
  return advanceOrComplete(env)
}

function ensureSender(env: Envelope, p: Profile, acctEmail?: string, acctName?: string): void {
  env.senderName = env.senderName || p.name || acctName || 'SignKit user'
  env.senderEmail = env.senderEmail || acctEmail || p.email
}

/** Mark as expired when past expiresAt. Returns true if it changed. */
async function expireIfDue(env: Envelope, now = Date.now()): Promise<boolean> {
  if (env.status !== 'sent' || !env.expiresAt || Date.parse(env.expiresAt) >= now) return false
  env.status = 'expired'
  env.completedAt = new Date().toISOString()
  await store.saveEnvelope(env)
  await store.appendAudit(env.id, 'expired', 'system', `Expired on ${env.expiresAt}`)
  await keepCertificate(env, '')
  return true
}

/** Email reminders to the current group (in-person signers are skipped). */
async function remindNow(env: Envelope, auto: boolean): Promise<number> {
  const pdf = await store.getDocument(env.id)
  const targets = currentGroup(env).filter((r) => r.role !== 'in-person' && (r.status === 'sent' || r.status === 'viewed'))
  for (const r of targets) {
    await sendRequest(env, r, pdf, 'reminder')
    await store.appendAudit(env.id, 'reminded', auto ? 'system' : senderWho(env), `${auto ? 'Automatic reminder' : 'Reminder'} sent to ${who(r)}`)
  }
  env.lastReminderAt = new Date().toISOString()
  await store.saveEnvelope(env)
  return targets.length
}

// ---- Scheduler: on app start and hourly: expire and auto-remind ----
let schedulerRunning = false
export async function runEsignScheduler(): Promise<{ expired: number; reminded: number }> {
  if (schedulerRunning) return { expired: 0, reminded: 0 }
  schedulerRunning = true
  let expired = 0
  let reminded = 0
  try {
    const now = Date.now()
    for (const env of await store.listEnvelopes()) {
      if (env.status !== 'sent' || env.isTemplate) continue
      try {
        if (await expireIfDue(env, now)) { expired++; continue }
        if (!env.reminderDays) continue
        const last = Date.parse(env.lastReminderAt ?? env.sentAt ?? env.updatedAt)
        if (now - last < env.reminderDays * DAY) continue
        reminded += await remindNow(env, true)
      } catch (e) {
        console.warn('[esign scheduler]', env.id, (e as Error).message)
      }
    }
  } finally {
    schedulerRunning = false
  }
  return { expired, reminded }
}
let schedulerTimer: NodeJS.Timeout | null = null
function startScheduler(): void {
  if (schedulerTimer) return
  setTimeout(() => void runEsignScheduler(), 20_000)
  schedulerTimer = setInterval(() => void runEsignScheduler(), 60 * 60 * 1000)
}

// ---- Building a recipient's response (received packages and in-person signing) ----
interface SubmitArgs {
  manifest: Manifest
  values: Record<string, string>
  action: 'sign' | 'decline'
  reason?: string
  pdf: Uint8Array
  typedName?: string
  code?: string
}
async function buildReply(args: SubmitArgs, opts: { codeVerified: boolean; host?: string }): Promise<{ pkg: Buffer; env: Envelope; me: Recipient }> {
  const { manifest, values, action, reason } = args
  const env: Envelope = structuredClone(manifest.envelope)
  const me = env.recipients.find((r) => r.id === manifest.forRecipientId)
  if (!me) throw new Error('This package is not addressed to a recipient')
  if (sha256(args.pdf) !== env.originalHash) throw new Error('Document hash mismatch')
  if (me.accessCode && !opts.codeVerified) throw new Error('Access code was not verified')
  const actor = who(me)
  const now = new Date().toISOString()
  const events: AuditEvent[] = []
  const add = (a: AuditEvent['action'], detail?: string, docHash?: string): void => {
    events.push(store.makeEvent(events, env.id, a, actor, detail, docHash))
  }
  add('viewed', opts.host ? `Opened for in-person signing, hosted by ${opts.host}` : 'Opened the package in SignKit', env.originalHash)
  if (action === 'sign') {
    if (!args.typedName || normName(args.typedName) !== normName(me.name)) throw new Error('Type your full name exactly as shown to confirm your identity')
    const methods = [opts.host ? `In person (hosted by ${opts.host})` : 'Email delivery']
    if (me.accessCode) methods.push('Access code')
    methods.push('Typed full name')
    const verification: RecipientVerification = { methods, typedName: args.typedName.trim(), at: now }
    me.verification = verification
    add('verified', `Identity confirmed: ${methods.join(', ')}; typed name "${verification.typedName}"`)
    for (const f of env.fields) if (f.recipientId === me.id && f.type !== 'formula') f.value = values[f.id] || undefined
    const errs = Object.values(validateRecipient(env.fields, me.id, {}))
    if (errs.length) throw new Error(errs[0])
    me.status = 'signed'
    me.signedAt = now
    if (me.role === 'approver') add('approved', 'Agreed to do business electronically (ESIGN/UETA) and approved', env.originalHash)
    else if (me.role === 'viewer') add('viewed', 'Reviewed the document and confirmed', env.originalHash)
    else add('signed', 'Agreed to do business electronically (ESIGN/UETA) and signed', env.originalHash)
  } else {
    me.status = 'declined'
    me.declineReason = reason || 'No reason given'
    me.signedAt = now
    add('declined', `Declined: ${me.declineReason}`, env.originalHash)
  }
  if (me.accessCode) me.accessCode = undefined
  const reply: Manifest = { ...manifest, envelope: env, audit: events }
  return { pkg: await buildPackage(reply, args.pdf), env, me }
}

// ---- History ----
const FINISHED = new Set(['completed', 'declined', 'voided', 'expired'])
type HKind = 'envelope' | 'self-sign'

async function listHistory(): Promise<{ items: HistoryRecord[]; totalBytes: number }> {
  const items: HistoryRecord[] = []
  for (const e of await store.listEnvelopes()) {
    if (e.isTemplate || !FINISHED.has(e.status)) continue
    items.push({
      id: e.id, kind: 'envelope', title: e.title, status: e.status, createdAt: e.createdAt,
      finishedAt: e.completedAt ?? e.updatedAt,
      parties: e.recipients.map(who),
      hasFinal: !!(await store.getFinal(e.id)),
      sizeBytes: await store.sizeOf('envelope', e.id)
    })
  }
  for (const r of await store.listSelfSign()) {
    items.push({
      id: r.id, kind: 'self-sign', title: r.title, status: 'completed', createdAt: r.createdAt, finishedAt: r.createdAt,
      parties: [r.signer], hasFinal: true, sizeBytes: await store.sizeOf('self-sign', r.id)
    })
  }
  items.sort((a, b) => b.finishedAt.localeCompare(a.finishedAt))
  return { items, totalBytes: items.reduce((n, i) => n + i.sizeBytes, 0) }
}

async function historyAudit(kind: HKind, id: string): Promise<{ title: string; audit: AuditEvent[]; env?: Envelope; finalHash: string }> {
  if (kind === 'self-sign') {
    const r = await store.getSelfSign(id)
    if (!r) throw new Error('Record not found')
    return { title: r.rec.title, audit: r.audit, finalHash: r.rec.finalHash }
  }
  const env = await store.getEnvelope(id)
  if (!env) throw new Error('Envelope not found')
  return { title: env.title, audit: await store.getAudit(id), env, finalHash: env.status === 'completed' ? env.currentHash : '' }
}

async function historyDoc(kind: HKind, id: string, which: 'final' | 'certificate'): Promise<Buffer> {
  if (kind === 'self-sign') {
    const r = await store.getSelfSign(id)
    if (!r) throw new Error('Record not found')
    return r.pdf
  }
  const env = await store.getEnvelope(id)
  if (!env) throw new Error('Envelope not found')
  if (which === 'certificate') {
    const c = await store.getCertificate(id)
    if (c) return c
    const out = await certificatePdf(env, await store.getAudit(id), env.status === 'completed' ? env.currentHash : '')
    await store.saveCertificate(id, out)
    return out
  }
  return (await store.getFinal(id)) ?? store.getDocument(id)
}

async function saveDialog(name: string, data: Buffer | string, ext: string, label: string): Promise<string | null> {
  const r = await dialog.showSaveDialog(win()!, { defaultPath: name, filters: [{ name: label, extensions: [ext] }] })
  if (r.canceled || !r.filePath) return null
  await fs.writeFile(r.filePath, data)
  return r.filePath
}

export function registerEsignIpc(): void {
  const h = (ch: string, fn: (...a: any[]) => unknown): void => { // eslint-disable-line @typescript-eslint/no-explicit-any
    ipcMain.handle(`esign:${ch}`, (_e, ...args) => fn(...args))
  }
  startScheduler()

  h('listEnvelopes', async () => {
    const list = await store.listEnvelopes()
    const now = Date.now()
    for (const e of list) await expireIfDue(e, now)
    return list
  })

  h('getEnvelope', async (id: string) => {
    const envelope = await store.getEnvelope(id)
    if (!envelope) throw new Error('Envelope not found')
    const audit = await store.getAudit(id)
    return { envelope, audit, chainValid: store.verifyChain(audit), hasFinal: !!(await store.getFinal(id)) }
  })

  h('getDocument', async (id: string, which: 'original' | 'final' = 'original') =>
    which === 'final' ? store.getFinal(id) : store.getDocument(id))

  h('saveDraft', async (env: Envelope, pdf?: Uint8Array) => {
    const p = await profile()
    const existing = await store.getEnvelope(env.id)
    if (existing && existing.status !== 'draft') throw new Error('Only drafts can be edited')
    const now = new Date().toISOString()
    if (!env.id) env.id = uid()
    env.createdAt = env.createdAt || now
    env.status = 'draft'
    ensureSender(env, p)
    if (pdf) {
      await store.saveDocument(env.id, pdf)
      env.originalHash = sha256(pdf)
      env.currentHash = env.originalHash
    }
    await store.saveEnvelope(env)
    if (!existing) await store.appendAudit(env.id, 'created', senderWho(env), `Envelope "${env.title}" created`, env.originalHash)
    return env
  })

  h('deleteEnvelope', (id: string) => store.deleteEnvelope(id))

  h('send', async (id: string) => {
    const env = await store.getEnvelope(id)
    if (!env) throw new Error('Envelope not found')
    if (env.status !== 'draft') throw new Error('Envelope was already sent')
    if (!env.recipients.some(isActor)) throw new Error('Add at least one signer')
    for (const r of env.recipients.filter((x) => needsFields(x.role)))
      if (!env.fields.some((f) => f.recipientId === r.id)) throw new Error(`${r.name} has no fields to fill`)
    const usesMail = env.recipients.some((r) => r.role !== 'in-person')
    const acct = env.mailAccountId ? null : await getDefaultAccount()
    if (usesMail && !env.mailAccountId && !acct) throw new Error('No email account configured')
    if (acct && !env.senderEmail) ensureSender(env, await profile(), acct.email, acct.fromName)
    env.status = 'sent'
    env.sentAt = new Date().toISOString()
    env.lastReminderAt = undefined
    env.recipients.forEach((r) => { r.status = 'pending'; r.signedAt = undefined; r.declineReason = undefined; r.verification = undefined })
    await store.saveEnvelope(env)
    try {
      return await advanceOrComplete(env)
    } catch (e) {
      // roll back to draft if the first send failed entirely
      const cur = (await store.getEnvelope(id))!
      if (!cur.recipients.some((r) => r.status === 'sent')) {
        cur.status = 'draft'
        await store.saveEnvelope(cur)
      }
      throw e
    }
  })

  h('remind', async (id: string) => {
    const env = await store.getEnvelope(id)
    if (!env || env.status !== 'sent') throw new Error('Only sent envelopes can be reminded')
    return remindNow(env, false)
  })

  h('resend', async (id: string, recipientId?: string) => {
    const env = await store.getEnvelope(id)
    if (!env || env.status !== 'sent') throw new Error('Only sent envelopes can be resent')
    const pdf = await store.getDocument(id)
    const targets = currentGroup(env).filter((r) => r.role !== 'in-person' && (!recipientId || r.id === recipientId))
    if (!targets.length) throw new Error('Nobody is waiting for an email right now')
    for (const r of targets) {
      await sendRequest(env, r, pdf, 'resend')
      await store.appendAudit(id, 'resent', senderWho(env), `Request resent to ${who(r)}`, env.originalHash)
    }
    return targets.length
  })

  h('correct', async (id: string, patch: { recipients: { id: string; name: string; email: string }[]; expiresAt?: string | null; reminderDays?: number | null }) => {
    const env = await store.getEnvelope(id)
    if (!env || env.status !== 'sent') throw new Error('Only envelopes that are out for signature can be corrected')
    const changes: string[] = []
    const changed = new Set<string>()
    for (const p of patch.recipients) {
      const r = env.recipients.find((x) => x.id === p.id)
      if (!r || r.status === 'signed' || r.status === 'declined') continue
      const name = p.name.trim()
      const email = p.email.trim()
      if (!name) throw new Error('Every recipient needs a name')
      if (r.role !== 'in-person' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error(`Check the email for ${name}`)
      if (name !== r.name || email !== r.email) {
        changes.push(`${who(r)} -> ${name} <${email}>`)
        r.name = name
        r.email = email
        changed.add(r.id)
      }
    }
    let expiryChanged = false
    if (patch.expiresAt !== undefined && (patch.expiresAt ?? undefined) !== env.expiresAt) {
      if (patch.expiresAt && Date.parse(patch.expiresAt) < Date.now()) throw new Error('The new expiry date is in the past')
      env.expiresAt = patch.expiresAt ?? undefined
      expiryChanged = true
      changes.push(`expiry ${env.expiresAt ? 'set to ' + env.expiresAt.slice(0, 10) : 'removed'}`)
    }
    if (patch.reminderDays !== undefined && (patch.reminderDays || undefined) !== env.reminderDays) {
      env.reminderDays = patch.reminderDays || undefined
      changes.push(`reminders ${env.reminderDays ? `every ${env.reminderDays} days` : 'off'}`)
    }
    if (!changes.length) return env
    await store.saveEnvelope(env)
    await store.appendAudit(id, 'corrected', senderWho(env), `Corrected: ${changes.join('; ')}`)
    // waiting recipients whose details (or the expiry) changed get the updated package
    const pdf = await store.getDocument(id)
    const targets = currentGroup(env).filter((r) => r.role !== 'in-person' && (r.status === 'sent' || r.status === 'viewed') && (expiryChanged || changed.has(r.id)))
    for (const r of targets) {
      await sendRequest(env, r, pdf, 'corrected')
      await store.appendAudit(id, 'resent', senderWho(env), `Corrected request sent to ${who(r)}`, env.originalHash)
    }
    return env
  })

  h('void', async (id: string, reason?: string) => {
    const env = await store.getEnvelope(id)
    if (!env) throw new Error('Envelope not found')
    if (env.status !== 'sent') throw new Error(`This envelope is ${env.status} and cannot be voided`)
    const notify = env.recipients.filter((r) => r.status !== 'pending' && r.role !== 'in-person' && r.email).map((r) => r.email)
    env.status = 'voided'
    env.voidReason = reason || undefined
    env.completedAt = new Date().toISOString()
    await store.saveEnvelope(env)
    await store.appendAudit(id, 'voided', senderWho(env), reason ? `Voided: ${reason}` : 'Voided by sender')
    if (notify.length) {
      try {
        await sendMail(env.mailAccountId, {
          to: notify,
          subject: subjectOf(env),
          text: `${env.senderName} voided "${env.title}". No action is needed.${reason ? `\nReason: ${reason}` : ''}`,
          html: mailHtml(`"${env.title}" was voided`, [`${esc(env.senderName)} cancelled this envelope. No further action is needed.`, ...(reason ? [`Reason: ${esc(reason)}`] : [])])
        })
        await store.appendAudit(id, 'sent', 'system', `Void notice emailed to ${notify.join(', ')}`)
      } catch (e) {
        await store.appendAudit(id, 'sent', 'system', `Void notice could not be emailed: ${(e as Error).message}`)
      }
    }
    await keepCertificate(env, '')
    return env
  })

  h('runScheduler', () => runEsignScheduler())

  h('checkReplies', async () => {
    const mails = await fetchSignKitMail(undefined, 30)
    let imported = 0
    const errors: string[] = []
    for (const m of mails) {
      for (const a of m.attachments.filter((x) => x.filename.toLowerCase().endsWith('.signkit'))) {
        try {
          const { manifest } = await parsePackage(a.content)
          const st = manifest.envelope.recipients.find((r) => r.id === manifest.forRecipientId)?.status
          if (st !== 'signed' && st !== 'declined') continue // a request to us, not a reply
          if (!(await store.getEnvelope(manifest.envelope.id))) continue
          await importReplyData(a.content, 'mail')
          imported++
        } catch (e) {
          const msg = (e as Error).message
          if (!/already/.test(msg)) errors.push(`${m.subject}: ${msg}`)
        }
      }
    }
    return { checked: mails.length, imported, errors }
  })

  h('importReply', async (src: string | Uint8Array) => {
    const data = typeof src === 'string' ? await fs.readFile(src) : src
    return importReplyData(data, 'file')
  })

  h('openPackage', async (src: string | Uint8Array) => {
    const data = typeof src === 'string' ? await fs.readFile(src) : src
    const { manifest, pdf } = await parsePackage(data)
    if (sha256(pdf) !== manifest.envelope.originalHash) throw new Error('The document inside this package was modified')
    return { manifest, pdf }
  })

  h('checkAccessCode', (manifest: Manifest, code: string) => {
    const r = manifest.envelope.recipients.find((x) => x.id === manifest.forRecipientId)
    if (!r?.accessCode) return true
    return accessCodeMatches(r.accessCode, code)
  })

  h('submitSignature', async (args: SubmitArgs & { send: boolean }) => {
    const r0 = args.manifest.envelope.recipients.find((x) => x.id === args.manifest.forRecipientId)
    // re-check the typed code here rather than trusting the renderer
    const codeVerified = !r0?.accessCode || (!!args.code && accessCodeMatches(r0.accessCode, args.code))
    const { pkg, env, me } = await buildReply(args, { codeVerified })
    const name = `${fileSafe(env.title)} - ${me.status === 'signed' ? 'signed' : 'declined'} by ${fileSafe(me.name)}.signkit`
    if (args.send) {
      await sendMail(undefined, {
        to: [args.manifest.replyTo],
        subject: subjectOf(env),
        text: `${me.name} ${me.status === 'signed' ? 'completed' : 'declined'} "${env.title}". Open the attached file in SignKit, or use "Check for replies".`,
        html: mailHtml(`${me.name} ${me.status === 'signed' ? 'completed' : 'declined'} "${env.title}"`, [
          me.status === 'signed' ? 'Their response is in the attached reply file.' : `Reason: ${esc(me.declineReason ?? '')}`,
          'SignKit will pick this up when you click <b>Check for replies</b>, or you can import the attached file.'
        ]),
        attachments: [{ filename: name, content: pkg, contentType: 'application/zip' }]
      })
      return { sent: true, path: null }
    }
    const path = await saveDialog(name, pkg, 'signkit', 'SignKit reply')
    return { sent: false, path }
  })

  // ---- In-person (host) signing on the sender's computer ----
  h('hostPackage', async (id: string, recipientId: string) => {
    const env = await store.getEnvelope(id)
    if (!env || env.status !== 'sent') throw new Error('This envelope is not out for signature')
    const r = env.recipients.find((x) => x.id === recipientId)
    if (!r || r.role !== 'in-person') throw new Error('Not an in-person signer')
    if (!currentGroup(env).some((x) => x.id === r.id)) throw new Error(`It is not ${r.name}'s turn yet`)
    const pdf = await store.getDocument(id)
    const manifest: Manifest = {
      format: 'signkit-envelope', version: 1, forRecipientId: r.id, replyTo: env.senderEmail,
      envelope: { ...env, mailAccountId: undefined, recipients: env.recipients.map((x) => ({ ...x, accessCode: undefined })) }
    }
    return { manifest, pdf }
  })
  h('hostSubmit', async (args: SubmitArgs) => {
    const env = await store.getEnvelope(args.manifest.envelope.id)
    if (!env) throw new Error('Envelope not found')
    const { pkg } = await buildReply(args, { codeVerified: true, host: senderWho(env) })
    return importReplyData(pkg, 'host')
  })

  h('selfSign', async (pdf: Uint8Array, fields: Field[], name?: string) => {
    const out = await selfSign(pdf, fields)
    try {
      const p = await profile()
      const id = uid()
      const signer = who({ name: p.name || 'Me', email: p.email || '' })
      const originalHash = sha256(pdf)
      const finalHash = sha256(out)
      const title = (name || 'Document').replace(/\.pdf$/i, '')
      const a1 = store.makeEvent([], id, 'created', signer, `Self-signed "${title}"`, originalHash)
      const a2 = store.makeEvent([a1], id, 'signed', signer, `${fields.length} field(s) filled and signed`, originalHash)
      const a3 = store.makeEvent([a1, a2], id, 'sealed', 'system', 'PAdES signature applied', finalHash)
      await store.saveSelfSign({ id, title, createdAt: new Date().toISOString(), signer, fieldCount: fields.length, originalHash, finalHash }, out, [a1, a2, a3])
    } catch (e) {
      console.warn('[esign] could not record self-sign history', (e as Error).message)
    }
    return out
  })
  h('verify', (pdf: Uint8Array) => verifyPdf(pdf))

  h('downloadFinal', async (id: string) => {
    const env = await store.getEnvelope(id)
    const data = await store.getFinal(id)
    if (!env || !data) throw new Error('No final document yet')
    const p = await saveDialog(`${fileSafe(env.title)} (signed).pdf`, data, 'pdf', 'PDF')
    if (p) await store.appendAudit(id, 'downloaded', 'system', 'Final document saved to disk')
    return p
  })

  // ---- History ----
  h('listHistory', () => listHistory())
  h('historyDocument', (kind: HKind, id: string, which: 'final' | 'certificate' = 'final') => historyDoc(kind, id, which))
  h('historyAudit', async (kind: HKind, id: string) => {
    const a = await historyAudit(kind, id)
    return { title: a.title, audit: a.audit, chainValid: store.verifyChain(a.audit), envelope: a.env ?? null }
  })
  h('historySave', async (kind: HKind, id: string, which: 'final' | 'certificate' = 'final') => {
    const { title } = await historyAudit(kind, id)
    const data = await historyDoc(kind, id, which)
    const p = await saveDialog(`${fileSafe(title)} (${which === 'certificate' ? 'certificate' : 'signed'}).pdf`, data, 'pdf', 'PDF')
    if (p && kind === 'envelope') await store.appendAudit(id, 'downloaded', 'system', `${which === 'certificate' ? 'Certificate' : 'Document'} copy saved to disk`)
    return p
  })
  h('exportAudit', async (kind: HKind, id: string, format: 'pdf' | 'json') => {
    const a = await historyAudit(kind, id)
    let data: Buffer | string
    if (format === 'json') {
      data = JSON.stringify({
        format: 'signkit-audit', version: 1, exportedAt: new Date().toISOString(), kind, id, title: a.title,
        chainValid: store.verifyChain(a.audit),
        envelope: a.env
          ? {
            ...a.env,
            recipients: a.env.recipients.map((r) => ({ ...r, accessCode: r.accessCode ? '(set)' : undefined })),
            fields: a.env.fields.map((f) => ({ ...f, value: f.value?.startsWith('data:') ? '(binary)' : f.value }))
          }
          : undefined,
        events: a.audit
      }, null, 2)
    } else {
      const first = a.audit[0]
      const env: Envelope = a.env ?? {
        id, title: a.title, message: '', status: 'completed', createdAt: first?.at ?? '', updatedAt: '',
        senderName: first?.actor.replace(/ <.*$/, '') ?? '', senderEmail: /<(.*)>/.exec(first?.actor ?? '')?.[1] ?? '',
        recipients: [], fields: [], originalHash: first?.docHash ?? '', currentHash: a.finalHash, pageCount: 0,
        completedAt: a.audit[a.audit.length - 1]?.at
      }
      data = await certificatePdf(env, a.audit, a.finalHash)
    }
    const p = await saveDialog(`${fileSafe(a.title)} - audit trail.${format}`, data, format, format === 'json' ? 'JSON' : 'PDF')
    if (p && kind === 'envelope') await store.appendAudit(id, 'exported', 'system', `Audit trail exported as ${format.toUpperCase()}`)
    return p
  })
  h('deleteHistory', async (kind: HKind, id: string) => {
    if (kind === 'self-sign') return store.deleteSelfSign(id)
    const env = await store.getEnvelope(id)
    if (env && !FINISHED.has(env.status)) throw new Error('Only finished envelopes can be deleted from history')
    return store.deleteEnvelope(id)
  })

  // ---- Templates ----
  h('listTemplates', () => store.listTemplates())
  h('getTemplate', (id: string) => store.getTemplate(id))
  h('deleteTemplate', (id: string) => store.deleteTemplate(id))
  h('saveTemplate', async (env: Envelope, pdf: Uint8Array | undefined, name?: string) => {
    const doc = pdf ?? (await store.getDocument(env.id))
    const now = new Date().toISOString()
    const keepValue = new Set(['text', 'dropdown', 'number', 'radio'])
    const tpl: Envelope = {
      ...structuredClone(env),
      id: uid(),
      title: name || env.title,
      status: 'draft',
      isTemplate: true,
      createdAt: now,
      updatedAt: now,
      recipients: env.recipients.map((r, i) => ({ ...r, name: r.name || `Role ${i + 1}`, status: 'pending', signedAt: undefined, declineReason: undefined, accessCode: undefined, verification: undefined })),
      fields: env.fields.map((f) => ({ ...f, value: keepValue.has(f.type) ? f.value : undefined }))
    }
    return store.saveTemplate(tpl, doc)
  })
  h('createFromTemplate', async (id: string) => {
    const t = await store.getTemplate(id)
    if (!t) throw new Error('Template not found')
    const now = new Date().toISOString()
    const env: Envelope = { ...t.envelope, id: uid(), isTemplate: false, status: 'draft', createdAt: now, updatedAt: now, senderName: '', senderEmail: '' }
    return { envelope: env, pdf: t.pdf }
  })

  // ---- Certificate ----
  h('certInfo', () => certInfo())
  h('certRegenerate', async () => {
    await generateCert()
    return certInfo()
  })
  h('certImport', (data: Uint8Array, password: string) => importCert(data, password))
  h('certExportPublic', async () => {
    const pem = await exportPublicPem()
    const info = await certInfo()
    const cn = /CN=([^,]+)/.exec(info.subject)?.[1] ?? 'signkit'
    return saveDialog(`${fileSafe(cn)}.cer`, pem, 'cer', 'Certificate')
  })
}
