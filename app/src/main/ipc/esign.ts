// E-signature IPC: envelopes, packages, sealing, verification, templates, certificate.
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { promises as fs } from 'fs'
import { randomBytes } from 'crypto'
import type { AuditEvent, Envelope, Field, HistoryRecord, Profile, Recipient, RecipientVerification, SignPackageManifest } from '@shared/types'
import { isActorRole, needsFields, validateRecipient } from '@shared/esign-logic'
import { readJson, sha256, uid } from '../vault'
import { sendMail, fetchSignKitMail, getDefaultAccount, type OutgoingMail } from './mail'
import * as store from '../esign/store'
import { buildPackage, parsePackage } from '../esign/package'
import { certificatePdf, sealEnvelope, selfSign, stampOnly } from '../esign/seal'
import { verifyPdf } from '../esign/verify'
import { certInfo, exportPublicPem, generateCert, importCert } from '../esign/cert'
import * as relay from '../esign/links'
import type { MailAccount } from '@shared/types'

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

const PLACEHOLDER_NAME = 'SignKit user'

async function mailAccount(id?: string): Promise<MailAccount | null> {
  if (!id) return getDefaultAccount()
  const list = await readJson<MailAccount[]>('mail/accounts.json', [])
  return list.find((a) => a.id === id) ?? (await getDefaultAccount())
}

/** Fill in a real sender name/email: envelope → profile → mail account. Fixes "SignKit user ()". */
async function resolveSender(env: Envelope): Promise<void> {
  const needName = !env.senderName || env.senderName === PLACEHOLDER_NAME
  if (!needName && env.senderEmail) return
  const p = await profile()
  const acct = await mailAccount(env.mailAccountId).catch(() => null)
  if (!env.senderEmail) env.senderEmail = p.email || acct?.email || ''
  if (needName) env.senderName = p.name || acct?.fromName || acct?.email?.split('@')[0] || env.senderEmail || PLACEHOLDER_NAME
}

function requestMailHtml(o: { heading: string; title: string; hi: string; intro: string; message?: string; extra?: string; button: string; link: string; expiry?: string; code: boolean; senderEmail: string }): string {
  const p = (t: string, st = ''): string => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#30323d;${st}">${t}</p>`
  return `<!doctype html><html><head><meta name="color-scheme" content="light"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f4f7;font-family:-apple-system,'Segoe UI',Inter,Roboto,Arial,sans-serif;color:#1a1b22">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f7"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:#ffffff;border:1px solid #e4e4ea;border-radius:16px;overflow:hidden">
<tr><td style="background:#4F46E5;padding:28px 32px;color:#ffffff">
<div style="font-size:13px;letter-spacing:.04em;opacity:.85;margin-bottom:10px">SignKit</div>
<div style="font-size:21px;line-height:1.35;font-weight:600">${esc(o.heading)}</div>
</td></tr>
<tr><td style="padding:28px 32px 8px">
<div style="font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:#8a8d98;margin-bottom:4px">Document</div>
<div style="font-size:17px;font-weight:600;margin-bottom:20px;color:#1a1b22">${esc(o.title)}</div>
${p(esc(o.hi))}
${p(o.intro)}
${o.extra ? p(o.extra) : ''}
${o.message ? `<div style="margin:4px 0 20px;padding:14px 16px;border-left:3px solid #4F46E5;background:#f5f5ff;border-radius:6px;font-size:14px;line-height:1.6;color:#30323d;white-space:pre-wrap">${esc(o.message).replace(/\n/g, '<br>')}</div>` : ''}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 22px"><tr><td align="center" bgcolor="#4F46E5" style="border-radius:10px">
<a href="${esc(o.link)}" target="_blank" rel="noopener" style="display:inline-block;padding:15px 34px;font-size:16px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px">${esc(o.button)}</a>
</td></tr></table>
${o.expiry ? p(o.expiry, 'font-size:13px;color:#6b6f7a') : ''}
${o.code ? p('You will need the access code that the sender shares with you separately.', 'font-size:13px;color:#6b6f7a') : ''}
<p style="margin:0 0 20px;font-size:12px;line-height:1.6;color:#8a8d98">Button not working? Copy this link into your browser:<br><a href="${esc(o.link)}" style="color:#4F46E5;word-break:break-all">${esc(o.link)}</a></p>
<p style="margin:0 0 24px;font-size:12px;line-height:1.6;color:#8a8d98">This link is personal to you. Please do not forward this email. Questions? Reply to ${esc(o.senderEmail)}.</p>
</td></tr>
<tr><td style="padding:16px 32px;border-top:1px solid #eeeef2;background:#fafafc;font-size:12px;color:#8a8d98">&#128274; Secured with end-to-end encryption by SignKit. No account or app needed.</td></tr>
</table></td></tr></table></body></html>`
}

/** Get (or create) this recipient's signing link. Reminders and resends reuse an active link. */
async function linkFor(env: Envelope, r: Recipient, pdf: Buffer, fresh: boolean): Promise<relay.WebSession> {
  if (!fresh) {
    const s = await relay.activeSession(env.id, r)
    if (s) return s
  }
  await relay.revokeAll(env.id, r.id)
  return relay.createSession(env, r, pdf, r.accessCode ? hashAccessCode(r.accessCode) : undefined)
}

const onlineNote = (sender: string): string => `This link works while ${sender} is online with SignKit open. If it doesn't open, please try again a little later.`

async function sendRequest(env: Envelope, r: Recipient, pdf: Buffer, kind: 'request' | 'reminder' | 'resend' | 'corrected' = 'request'): Promise<void> {
  await resolveSender(env)
  const base = await relay.publicUrl()
  const sess = await linkFor(env, r, pdf, kind === 'request' || kind === 'corrected')
  const link = relay.linkOf(sess, base)
  const cfg = await relay.getSigningSettings()
  const verb = verbOf(r)
  const prefix = kind === 'reminder' ? 'Reminder: ' : kind === 'corrected' ? 'Updated: ' : ''
  const sender = env.senderName
  const heading = `${prefix}${sender} sent you a document to ${verb === 'sign' ? 'review and sign' : verb}`
  const button = verb === 'sign' ? 'Review & sign' : verb === 'approve' ? 'Review & approve' : 'Review document'
  const due = env.expiresAt ? new Date(env.expiresAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : ''
  const linkUntil = new Date(sess.expiresAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
  const expiry = (due ? `Please complete this by ${due}.` : `This link works until ${linkUntil}.`) + ' ' + onlineNote(sender)
  const intro = `${esc(sender)}${env.senderEmail ? ` (<a href="mailto:${esc(env.senderEmail)}" style="color:#4F46E5">${esc(env.senderEmail)}</a>)` : ''} asked you to ${verb} <b>${esc(env.title)}</b>. It opens in your web browser on any computer or phone. Nothing to install.`
  const extra = kind === 'corrected' ? 'The sender updated some details. Please use this new link; earlier links no longer work.' : kind === 'reminder' ? 'This is a friendly reminder that this document is still waiting for you.' : undefined
  const attachments: OutgoingMail['attachments'] = []
  if (cfg.attachPdf) attachments.push({ filename: `${fileSafe(env.title)}.pdf`, content: Buffer.from(await stampOnly(pdf, env.fields)), contentType: 'application/pdf' })
  const mail: OutgoingMail = {
    to: [r.email],
    subject: env.subject?.trim() ? `${prefix}${env.subject.trim()}` : `${prefix}${sender} sent you "${env.title}" to ${verb}`,
    text: [
      heading, '', `Document: ${env.title}`, '',
      `Hi ${r.name},`, `${sender}${env.senderEmail ? ` (${env.senderEmail})` : ''} asked you to ${verb} this document. Open the link below in any browser - nothing to install.`,
      ...(extra ? ['', extra] : []),
      ...(env.message ? ['', `Message from ${sender}:`, env.message] : []),
      '', `${button}: ${link}`, '', expiry,
      ...(r.accessCode ? ['You will need the access code that the sender shares with you separately.'] : []),
      '', 'This link is personal to you. Please do not forward this email.', '', 'Secured with end-to-end encryption by SignKit.'
    ].join('\n'),
    html: requestMailHtml({ heading, title: env.title, hi: `Hi ${r.name},`, intro, message: env.message, extra, button, link, expiry, code: !!r.accessCode, senderEmail: env.senderEmail }),
    attachments: attachments.length ? attachments : undefined,
    replyTo: env.senderEmail || undefined
  }
  await sendMail(env.mailAccountId, mail)
  await relay.updateSession(env.id, sess.sessionId, { host: base })
}

/** The public address changed (quick tunnels get a new one after a restart): email the new link to everyone waiting. */
const HOUR = 3_600_000
let hostResending = false
async function resendForHostChange(base: string): Promise<number> {
  if (hostResending) return 0
  hostResending = true
  let n = 0
  try {
    for (const e of await store.listEnvelopes()) {
      if (e.status !== 'sent' || e.isTemplate) continue
      for (const s of await relay.listSessions(e.id)) {
        if (s.revoked || s.done || s.submittedAt || !s.host || s.host === base) continue
        if (Date.parse(s.expiresAt) < Date.now()) continue
        if (s.hostResentAt && Date.now() - Date.parse(s.hostResentAt) < HOUR) continue
        const env = await store.getEnvelope(e.id)
        const r = env?.recipients.find((x) => x.id === s.recipientId)
        if (!env || !r || r.status === 'signed' || r.status === 'declined') continue
        try {
          await resolveSender(env)
          const link = relay.linkOf(s, base)
          const sender = env.senderName
          await sendMail(env.mailAccountId, {
            to: [r.email],
            subject: `Updated signing link: "${env.title}" [SignKit:${env.id}]`,
            text: [`Hi ${r.name},`, '', `The address of your signing link for "${env.title}" from ${sender} has changed. Please use this link instead:`, '', link, '', onlineNote(sender), '', 'This link is personal to you. Please do not forward this email.'].join('\n'),
            html: requestMailHtml({ heading: 'Updated signing link', title: env.title, hi: `Hi ${r.name},`, intro: `The address of your signing link from ${esc(sender)} has changed. Your document is still waiting for you; please use the button below. Earlier links to this document may no longer open.`, button: verbOf(r) === 'sign' ? 'Review & sign' : 'Open document', link, expiry: onlineNote(sender), code: !!r.accessCode, senderEmail: env.senderEmail }),
            replyTo: env.senderEmail || undefined
          })
          await relay.updateSession(env.id, s.sessionId, { host: base, hostResentAt: new Date().toISOString() })
          await store.appendAudit(env.id, 'resent', 'system', `Updated signing link emailed to ${who(r)}: link address changed`)
          n++
        } catch (err) {
          console.warn('[esign] host-change resend failed', (err as Error).message)
        }
      }
    }
  } finally {
    hostResending = false
  }
  return n
}

// ---- Web-link replies ----
const methodLabel = (m: string): string => ({ 'email-link': 'Email link', 'access-code': 'Access code', 'typed-name': 'Typed full name', declaration: 'Identity declaration' } as Record<string, string>)[m] ?? m

/** Validate a decrypted web reply and merge it like a .signkit reply. Returns the updated envelope. */
async function importWebReply(env: Envelope, sess: relay.WebSession, reply: relay.ReplyPayload): Promise<Envelope> {
  if (reply.envelopeId !== env.id) throw new Error('Reply belongs to a different document')
  if (reply.recipientId !== sess.recipientId) throw new Error('Reply recipient does not match the link')
  if (env.status !== 'sent') throw new Error(`This document is already ${env.status}`)
  const mine = env.recipients.find((r) => r.id === reply.recipientId)
  if (!mine) throw new Error('Unknown recipient in reply')
  if (mine.status === 'signed' || mine.status === 'declined') throw new Error(`${mine.name} already responded`)
  if (reply.pdfSha256 !== env.originalHash) throw new Error('The document the signer viewed does not match the original')
  const allowed: Record<string, relay.ReplyAction[]> = { signer: ['signed', 'declined'], 'in-person': ['signed', 'declined'], approver: ['approved', 'declined'], viewer: ['viewed', 'declined'], cc: [] }
  if (!allowed[mine.role]?.includes(reply.action)) throw new Error(`Unexpected action "${reply.action}" for ${mine.role}`)
  const vals = reply.values && typeof reply.values === 'object' ? reply.values : {}
  for (const id of Object.keys(vals)) {
    const f = env.fields.find((x) => x.id === id)
    if (!f || f.recipientId !== mine.id) throw new Error('Reply contains values for fields that belong to someone else')
    if (typeof vals[id] !== 'string') throw new Error('Reply contains an invalid value')
  }
  const at = Number.isNaN(Date.parse(reply.signedAt)) ? new Date().toISOString() : new Date(reply.signedAt).toISOString()
  const ua = String(reply.userAgent ?? '').slice(0, 300)
  const tz = String(reply.timezone ?? '').slice(0, 64)
  const ctx = ` via web link (${tz || 'unknown timezone'}; ${ua || 'unknown browser'})`
  const actor = who(mine)
  if (reply.action === 'declined') {
    mine.status = 'declined'
    mine.declineReason = String(reply.declineReason || 'No reason given').slice(0, 2000)
    mine.signedAt = at
    await store.appendAudit(env.id, 'declined', actor, `Declined${ctx}: ${mine.declineReason}`, env.originalHash)
  } else {
    const typed = String(reply.verification?.typedName ?? '').trim() || mine.name
    const declared = reply.verification?.methods?.includes('declaration') || reply.verification?.methods?.includes('typed-name')
    if (!declared) throw new Error(`Reply from ${mine.name} is missing the identity declaration`)
    const methods = ['email-link', ...(mine.accessCode ? ['access-code'] : []), 'declaration']
    if (mine.accessCode && !reply.verification?.methods?.includes('access-code')) throw new Error(`Reply from ${mine.name} did not pass the access code`)
    const backup = env.fields.map((f) => f.value)
    for (const f of env.fields) if (f.recipientId === mine.id && f.type !== 'formula') f.value = vals[f.id] || undefined
    const errs = Object.values(validateRecipient(env.fields, mine.id, {}))
    if (errs.length) { env.fields.forEach((f, i) => { f.value = backup[i] }); throw new Error(`Reply from ${mine.name} is incomplete: ${errs[0]}`) }
    const labels = methods.map(methodLabel)
    mine.verification = { methods: labels, typedName: typed, at }
    mine.status = 'signed'
    mine.signedAt = at
    await store.appendAudit(env.id, 'verified', actor, `Identity confirmed${ctx}: ${labels.join(', ')}; declared to be ${mine.name}${typed !== mine.name ? ` (signed as "${typed}")` : ''}`)
    if (reply.action === 'approved') await store.appendAudit(env.id, 'approved', actor, `Agreed to do business electronically (ESIGN/UETA) and approved${ctx}`, env.originalHash)
    else if (reply.action === 'viewed') await store.appendAudit(env.id, 'viewed', actor, `Reviewed the document and confirmed${ctx}`, env.originalHash)
    else await store.appendAudit(env.id, 'signed', actor, `Agreed to do business electronically (ESIGN/UETA) and signed${ctx}`, env.originalHash)
  }
  await store.appendAudit(env.id, 'imported', 'system', `Response from ${actor} received through the encrypted signing link (${reply.action})`, env.originalHash)
  await relay.updateSession(env.id, sess.sessionId, { done: true })
  await store.saveEnvelope(env)
  return env
}

/** A signer opened their link: record "viewed" once. */
async function recordOpened(envId: string, s: relay.WebSession): Promise<void> {
  if (s.viewedRecorded) return
  const env = await store.getEnvelope(envId)
  if (!env || env.status !== 'sent') return
  const r = env.recipients.find((x) => x.id === s.recipientId)
  if (!r) return
  await store.appendAudit(env.id, 'viewed', who(r), `Opened the signing link in a web browser (${s.openedAt ?? new Date().toISOString()})`, env.originalHash)
  await relay.updateSession(env.id, s.sessionId, { viewedRecorded: true })
  if (r.status === 'sent' || r.status === 'pending') { r.status = 'viewed'; await store.saveEnvelope(env) }
}

/** A signer submitted a reply through the local signing server. */
async function receiveWebReply(envId: string, s: relay.WebSession, reply: relay.ReplyPayload): Promise<void> {
  const env = await store.getEnvelope(envId)
  if (!env) throw new Error('This document no longer exists')
  const updated = await importWebReply(env, s, reply)
  // Seal, email the next group or distribute the final copy in the background, so the
  // signer's browser gets its confirmation right away instead of waiting on SMTP.
  setImmediate(() => {
    advanceOrComplete(updated)
      .catch((e) => store.appendAudit(updated.id, 'imported', 'system', `Could not continue after this response: ${(e as Error).message}`).catch(() => {}))
      .finally(() => relay.broadcast('esign:changed', updated.id))
  })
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
    await store.appendAudit(env.id, 'declined', who(d), d.declineReason ? `Document declined: ${d.declineReason}` : 'Document declined')
    await store.saveEnvelope(env)
    await keepCertificate(env, '')
    await relay.revokeAll(env.id)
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
    await relay.revokeAll(env.id)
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
    await store.appendAudit(env.id, 'sent', senderWho(env), `Signing link emailed to ${who(r)} (order ${group})`, env.originalHash)
  }
  // CC recipients get the final copy; mark them as informed
  for (const cc of env.recipients.filter((r) => r.role === 'cc' && r.status === 'pending')) cc.status = 'sent'
  return store.saveEnvelope(env)
}

async function importReplyData(data: Uint8Array, via: 'file' | 'mail' | 'host'): Promise<Envelope> {
  const { manifest, pdf } = await parsePackage(data)
  const incoming = manifest.envelope
  const env = await store.getEnvelope(incoming.id)
  if (!env) throw new Error('This reply belongs to a document that is not on this computer')
  if (sha256(pdf) !== env.originalHash) throw new Error('The document in this reply does not match the original')
  if (env.status !== 'sent') throw new Error(`This document is already ${env.status}`)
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
  if (!env.senderName || env.senderName === PLACEHOLDER_NAME) env.senderName = p.name || acctName || ''
  env.senderEmail = env.senderEmail || p.email || acctEmail || ''
}

/** Mark as expired when past expiresAt. Returns true if it changed. */
async function expireIfDue(env: Envelope, now = Date.now()): Promise<boolean> {
  if (env.status !== 'sent' || !env.expiresAt || Date.parse(env.expiresAt) >= now) return false
  env.status = 'expired'
  env.completedAt = new Date().toISOString()
  await store.saveEnvelope(env)
  await store.appendAudit(env.id, 'expired', 'system', `Expired on ${env.expiresAt}`)
  await keepCertificate(env, '')
  await relay.revokeAll(env.id)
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
    const url = relay.currentUrl()
    if (url) { try { await resendForHostChange(url) } catch (e) { console.warn('[esign scheduler] links', (e as Error).message) } }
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

/** Start the local signing server; start the public tunnel now if anyone is waiting and auto-start is on. */
export async function startSigningService(): Promise<void> {
  relay.setHandlers({ reply: receiveWebReply, opened: recordOpened, host: (url) => void resendForHostChange(url) })
  await relay.ensureServer()
  const cfg = await relay.getSigningSettings()
  if (cfg.autoStart && (await hasWaitingLinks())) await relay.startTunnel()
}

/** Whether any envelope is waiting on a web signer (used by the tray and the auto-start). */
export async function hasWaitingLinks(): Promise<boolean> {
  return (await waitingLinkCount()) > 0
}
/** Number of sent documents that still have signers waiting on an email link. */
export async function waitingLinkCount(): Promise<number> {
  let n = 0
  for (const e of (await store.listEnvelopes()).filter((e) => e.status === 'sent' && !e.isTemplate))
    if (await relay.anyWaiting([e.id])) n++
  return n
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
    if (!args.typedName) throw new Error('Confirm you are the named signer to continue')
    const methods = [opts.host ? `In person (hosted by ${opts.host})` : 'Email delivery']
    if (me.accessCode) methods.push('Access code')
    methods.push('Identity declaration')
    const verification: RecipientVerification = { methods, typedName: args.typedName.trim(), at: now }
    me.verification = verification
    add('verified', `Identity confirmed: ${methods.join(', ')}; declared to be ${me.name}`)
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
  if (!env) throw new Error('Document not found')
  return { title: env.title, audit: await store.getAudit(id), env, finalHash: env.status === 'completed' ? env.currentHash : '' }
}

async function historyDoc(kind: HKind, id: string, which: 'final' | 'certificate'): Promise<Buffer> {
  if (kind === 'self-sign') {
    const r = await store.getSelfSign(id)
    if (!r) throw new Error('Record not found')
    return r.pdf
  }
  const env = await store.getEnvelope(id)
  if (!env) throw new Error('Document not found')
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
  void startSigningService().catch((e: Error) => console.warn('[signing service]', e.message))

  h('listEnvelopes', async () => {
    const list = await store.listEnvelopes()
    const now = Date.now()
    for (const e of list) await expireIfDue(e, now)
    return list
  })

  h('getEnvelope', async (id: string) => {
    const envelope = await store.getEnvelope(id)
    if (!envelope) throw new Error('Document not found')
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
    if (!existing) await store.appendAudit(env.id, 'created', senderWho(env), `Document "${env.title}" created`, env.originalHash)
    return env
  })

  h('deleteEnvelope', (id: string) => store.deleteEnvelope(id))

  h('send', async (id: string) => {
    const env = await store.getEnvelope(id)
    if (!env) throw new Error('Document not found')
    if (env.status !== 'draft') throw new Error('Document was already sent')
    if (!env.recipients.some(isActor)) throw new Error('Add at least one signer')
    for (const r of env.recipients.filter((x) => needsFields(x.role)))
      if (!env.fields.some((f) => f.recipientId === r.id)) throw new Error(`${r.name} has no fields to fill`)
    const usesMail = env.recipients.some((r) => r.role !== 'in-person')
    const acct = env.mailAccountId ? null : await getDefaultAccount()
    if (usesMail && !env.mailAccountId && !acct) throw new Error('No email account configured')
    if (acct) ensureSender(env, await profile(), acct.email, acct.fromName)
    await resolveSender(env)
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
    if (!env || env.status !== 'sent') throw new Error('Only sent documents can be reminded')
    return remindNow(env, false)
  })

  h('resend', async (id: string, recipientId?: string) => {
    const env = await store.getEnvelope(id)
    if (!env || env.status !== 'sent') throw new Error('Only sent documents can be resent')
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
    if (!env || env.status !== 'sent') throw new Error('Only documents that are out for signature can be corrected')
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
    if (!env) throw new Error('Document not found')
    if (env.status !== 'sent') throw new Error(`This document is ${env.status} and cannot be voided`)
    const notify = env.recipients.filter((r) => r.status !== 'pending' && r.role !== 'in-person' && r.email).map((r) => r.email)
    env.status = 'voided'
    env.voidReason = reason || undefined
    env.completedAt = new Date().toISOString()
    await store.saveEnvelope(env)
    await store.appendAudit(id, 'voided', senderWho(env), reason ? `Voided: ${reason}` : 'Voided by sender')
    const revoked = await relay.revokeAll(id)
    if (revoked) await store.appendAudit(id, 'voided', 'system', `${revoked} signing link(s) revoked`)
    if (notify.length) {
      try {
        await sendMail(env.mailAccountId, {
          to: notify,
          subject: subjectOf(env),
          text: `${env.senderName} voided "${env.title}". No action is needed.${reason ? `\nReason: ${reason}` : ''}`,
          html: mailHtml(`"${env.title}" was voided`, [`${esc(env.senderName)} cancelled this document. No further action is needed.`, ...(reason ? [`Reason: ${esc(reason)}`] : [])])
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

  // ---- Signing link settings ----
  h('getSigningSettings', () => relay.getSigningSettings())
  h('setSigningSettings', (patch: Partial<relay.SigningSettings>) => relay.setSigningSettings(patch))
  h('tunnelStatus', () => relay.tunnelStatus())
  h('tunnelStart', () => relay.startTunnel())
  h('tunnelStop', () => relay.stopTunnel())
  h('tunnelRestart', () => relay.restartTunnel())
  h('testLink', async () => `${await relay.publicUrl()}/#test`)
  h('hasWaitingLinks', () => hasWaitingLinks())
  h('signingLinks', async (id: string) => {
    const url = relay.currentUrl()
    return (await relay.listSessions(id)).filter((s) => !s.revoked && !s.done && !s.submittedAt)
      .map((s) => ({ recipientId: s.recipientId, link: url ? relay.linkOf(s, url) : null, expiresAt: s.expiresAt }))
  })

  h('checkReplies', async () => {
    let imported = 0
    const errors: string[] = []
    let mails: Awaited<ReturnType<typeof fetchSignKitMail>> = []
    try { mails = await fetchSignKitMail(undefined, 30) } catch (e) {
      if (!/No email account/.test((e as Error).message)) errors.push(`Email: ${(e as Error).message}`)
    }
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
    return { checked: mails.length, imported, viewed: 0, errors }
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
    if (!env || env.status !== 'sent') throw new Error('This document is not out for signature')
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
    if (!env) throw new Error('Document not found')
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
    if (env && !FINISHED.has(env.status)) throw new Error('Only finished documents can be deleted from history')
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
