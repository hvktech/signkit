// E-signature IPC: envelopes, packages, sealing, verification, templates, certificate.
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { promises as fs } from 'fs'
import type { AuditEvent, Envelope, Field, Profile, Recipient, SignPackageManifest } from '@shared/types'
import { readJson, sha256, uid } from '../vault'
import { sendMail, fetchSignKitMail, getDefaultAccount, type OutgoingMail } from './mail'
import * as store from '../esign/store'
import { buildPackage, parsePackage } from '../esign/package'
import { sealEnvelope, selfSign, stampOnly } from '../esign/seal'
import { verifyPdf } from '../esign/verify'
import { certInfo, exportPublicPem, generateCert, importCert } from '../esign/cert'

type Manifest = SignPackageManifest & { audit?: AuditEvent[] }

const profile = (): Promise<Profile> => readJson<Profile>('profile.json', { name: '', email: '', initials: '', theme: 'system' })
const who = (r: { name: string; email: string }): string => `${r.name} <${r.email}>`
const subjectOf = (env: Envelope): string => `[SignKit:${env.id}] ${env.title}`
const fileSafe = (s: string): string => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'document'
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const isActor = (r: Recipient): boolean => r.role !== 'cc'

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

/** Strip secrets and hash access codes before a package leaves this computer. */
function packageEnvelope(env: Envelope, forId: string): Envelope {
  return {
    ...env,
    mailAccountId: undefined,
    recipients: env.recipients.map((r) => ({
      ...r,
      accessCode: r.id === forId && r.accessCode ? 'sha256:' + sha256(Buffer.from(r.accessCode.trim())) : undefined
    }))
  }
}

async function sendRequest(env: Envelope, r: Recipient, pdf: Buffer, reminder = false): Promise<void> {
  const manifest: Manifest = { format: 'signkit-envelope', version: 1, envelope: packageEnvelope(env, r.id), forRecipientId: r.id, replyTo: env.senderEmail }
  const pkg = await buildPackage(manifest, pdf)
  const preview = Buffer.from(await stampOnly(pdf, env.fields))
  const verb = r.role === 'approver' ? 'approve' : 'sign'
  const heading = `${reminder ? 'Reminder: ' : ''}${env.senderName} asked you to ${verb} "${env.title}"`
  const lines = [
    `Hi ${esc(r.name)},`,
    `${esc(env.senderName)} (${esc(env.senderEmail)}) sent you <b>${esc(env.title)}</b> to ${verb}.`,
    ...(env.message ? [`<i>"${esc(env.message).replace(/\n/g, '<br>')}"</i>`] : []),
    ...(env.expiresAt ? [`Please complete it by <b>${new Date(env.expiresAt).toDateString()}</b>.`] : [])
  ]
  const note = `<b>How to ${verb}:</b> open the attached <b>${esc(fileSafe(env.title))}.signkit</b> file in SignKit (free, works offline) to review and ${verb}. A plain PDF copy is attached for reading.${r.accessCode ? '<br>The sender will give you an access code separately.' : ''}`
  const mail: OutgoingMail = {
    to: [r.email],
    subject: subjectOf(env),
    text: `${env.senderName} asked you to ${verb} "${env.title}".\n\n${env.message ? env.message + '\n\n' : ''}Open the attached .signkit file in SignKit to review and ${verb}. A PDF copy is attached for reading.`,
    html: mailHtml(heading, lines, note),
    attachments: [
      { filename: `${fileSafe(env.title)}.signkit`, content: pkg, contentType: 'application/zip' },
      { filename: `${fileSafe(env.title)}.pdf`, content: preview, contentType: 'application/pdf' }
    ],
    replyTo: env.senderEmail
  }
  await sendMail(env.mailAccountId, mail)
}

/** Send to the next signing group, or seal and distribute when everyone has finished. */
async function advanceOrComplete(env: Envelope): Promise<Envelope> {
  if (env.status !== 'sent') return env
  const pdf = await store.getDocument(env.id)
  if (env.recipients.some((r) => r.status === 'declined')) {
    env.status = 'declined'
    const d = env.recipients.find((r) => r.status === 'declined')!
    await store.appendAudit(env.id, 'declined', who(d), d.declineReason ? `Envelope declined: ${d.declineReason}` : 'Envelope declined')
    return store.saveEnvelope(env)
  }
  const open = env.recipients.filter((r) => isActor(r) && r.status !== 'signed')
  if (open.length === 0) {
    const audit = await store.getAudit(env.id)
    const completedEv = await store.appendAudit(env.id, 'completed', 'system', 'All parties completed', env.originalHash)
    const finalPdf = await sealEnvelope(env, pdf, [...audit, completedEv])
    const finalHash = sha256(finalPdf)
    await store.saveFinal(env.id, finalPdf)
    env.currentHash = finalHash
    env.status = 'completed'
    await store.appendAudit(env.id, 'sealed', 'system', 'Certificate of Completion added and PAdES signature applied', finalHash)
    await store.saveEnvelope(env)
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
    await sendRequest(env, r, pdf)
    r.status = 'sent'
    await store.appendAudit(env.id, 'sent', who({ name: env.senderName, email: env.senderEmail }), `Sent to ${who(r)} (order ${group})`, env.originalHash)
  }
  // CC recipients get a copy at the start
  for (const cc of env.recipients.filter((r) => r.role === 'cc' && r.status === 'pending')) {
    cc.status = 'sent'
  }
  return store.saveEnvelope(env)
}

async function importReplyData(data: Uint8Array, via: 'file' | 'mail'): Promise<Envelope> {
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
  mine.status = theirs.status
  mine.signedAt = theirs.signedAt
  mine.declineReason = theirs.declineReason
  if (via === 'mail') await store.appendAudit(env.id, 'mail-received', 'system', `Reply from ${who(mine)} received by email`)
  await store.mergeAudit(env.id, (manifest.audit ?? []).filter((e) => e.envelopeId === env.id))
  await store.appendAudit(env.id, 'imported', 'system', `Reply from ${who(mine)} imported (${theirs.status})`, env.originalHash)
  await store.saveEnvelope(env)
  return advanceOrComplete(env)
}

function ensureSender(env: Envelope, p: Profile, acctEmail?: string, acctName?: string): void {
  env.senderName = env.senderName || p.name || acctName || 'SignKit user'
  env.senderEmail = env.senderEmail || acctEmail || p.email
}

export function registerEsignIpc(): void {
  const h = (ch: string, fn: (...a: any[]) => unknown): void => { // eslint-disable-line @typescript-eslint/no-explicit-any
    ipcMain.handle(`esign:${ch}`, (_e, ...args) => fn(...args))
  }

  h('listEnvelopes', async () => {
    const list = await store.listEnvelopes()
    const now = Date.now()
    for (const e of list) {
      if (e.status === 'sent' && e.expiresAt && Date.parse(e.expiresAt) < now) {
        e.status = 'expired'
        await store.saveEnvelope(e)
      }
    }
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
    if (!existing) await store.appendAudit(env.id, 'created', who({ name: env.senderName, email: env.senderEmail }), `Envelope "${env.title}" created`, env.originalHash)
    return env
  })

  h('deleteEnvelope', (id: string) => store.deleteEnvelope(id))

  h('send', async (id: string) => {
    const env = await store.getEnvelope(id)
    if (!env) throw new Error('Envelope not found')
    if (env.status !== 'draft') throw new Error('Envelope was already sent')
    if (!env.recipients.some(isActor)) throw new Error('Add at least one signer')
    for (const r of env.recipients.filter(isActor))
      if (!env.fields.some((f) => f.recipientId === r.id)) throw new Error(`${r.name} has no fields to fill`)
    const acct = env.mailAccountId ? null : await getDefaultAccount()
    if (!env.mailAccountId && !acct) throw new Error('No email account configured')
    if (acct && !env.senderEmail) ensureSender(env, await profile(), acct.email, acct.fromName)
    env.status = 'sent'
    env.recipients.forEach((r) => { r.status = 'pending'; r.signedAt = undefined; r.declineReason = undefined })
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
    const pdf = await store.getDocument(id)
    const targets = env.recipients.filter((r) => isActor(r) && (r.status === 'sent' || r.status === 'viewed'))
    for (const r of targets) {
      await sendRequest(env, r, pdf, true)
      await store.appendAudit(id, 'reminded', who({ name: env.senderName, email: env.senderEmail }), `Reminder sent to ${who(r)}`)
    }
    return targets.length
  })

  h('void', async (id: string, reason?: string) => {
    const env = await store.getEnvelope(id)
    if (!env) throw new Error('Envelope not found')
    if (env.status === 'completed') throw new Error('Completed envelopes cannot be voided')
    const notify = env.recipients.filter((r) => r.status !== 'pending').map((r) => r.email)
    env.status = 'voided'
    await store.saveEnvelope(env)
    await store.appendAudit(id, 'voided', who({ name: env.senderName, email: env.senderEmail }), reason || 'Voided by sender')
    if (notify.length) {
      try {
        await sendMail(env.mailAccountId, {
          to: notify,
          subject: subjectOf(env),
          text: `${env.senderName} voided "${env.title}". No action is needed.${reason ? `\nReason: ${reason}` : ''}`,
          html: mailHtml(`"${env.title}" was voided`, [`${esc(env.senderName)} cancelled this envelope. No further action is needed.`, ...(reason ? [`Reason: ${esc(reason)}`] : [])])
        })
      } catch {
        /* best effort */
      }
    }
    return env
  })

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
    return r.accessCode === 'sha256:' + sha256(Buffer.from(code.trim()))
  })

  h('submitSignature', async (args: { manifest: Manifest; values: Record<string, string>; action: 'sign' | 'decline'; reason?: string; send: boolean; pdf: Uint8Array }) => {
    const { manifest, values, action, reason } = args
    const env: Envelope = structuredClone(manifest.envelope)
    const me = env.recipients.find((r) => r.id === manifest.forRecipientId)
    if (!me) throw new Error('This package is not addressed to a recipient')
    if (sha256(args.pdf) !== env.originalHash) throw new Error('Document hash mismatch')
    const actor = who(me)
    const now = new Date().toISOString()
    const events: AuditEvent[] = []
    const add = (action: AuditEvent['action'], detail?: string, docHash?: string): void => {
      events.push(store.makeEvent(events, env.id, action, actor, detail, docHash))
    }
    add('viewed', 'Opened the package in SignKit', env.originalHash)
    if (action === 'sign') {
      for (const f of env.fields) {
        if (f.recipientId !== me.id) continue
        const v = values[f.id]
        if (f.required && (!v || (f.type === 'checkbox' && v !== 'true')))
          throw new Error(`Please fill "${f.label || f.type}"`)
        f.value = v
      }
      me.status = 'signed'
      me.signedAt = now
      add('signed', 'Agreed to do business electronically (ESIGN/UETA) and signed', env.originalHash)
    } else {
      me.status = 'declined'
      me.declineReason = reason || 'No reason given'
      me.signedAt = now
      add('declined', `Declined: ${me.declineReason}`, env.originalHash)
    }
    const reply: Manifest = { ...manifest, envelope: env, audit: events }
    const pkg = await buildPackage(reply, args.pdf)
    const name = `${fileSafe(env.title)} - ${me.status === 'signed' ? 'signed' : 'declined'} by ${fileSafe(me.name)}.signkit`
    if (args.send) {
      await sendMail(undefined, {
        to: [manifest.replyTo],
        subject: subjectOf(env),
        text: `${me.name} ${me.status} "${env.title}". Open the attached file in SignKit, or use "Check for replies".`,
        html: mailHtml(`${me.name} ${me.status === 'signed' ? 'signed' : 'declined'} "${env.title}"`, [
          me.status === 'signed' ? 'Their signature is in the attached reply file.' : `Reason: ${esc(me.declineReason ?? '')}`,
          'SignKit will pick this up when you click <b>Check for replies</b>, or you can import the attached file.'
        ]),
        attachments: [{ filename: name, content: pkg, contentType: 'application/zip' }]
      })
      return { sent: true, path: null }
    }
    const r = await dialog.showSaveDialog(win()!, { defaultPath: name, filters: [{ name: 'SignKit reply', extensions: ['signkit'] }] })
    if (r.canceled || !r.filePath) return { sent: false, path: null }
    await fs.writeFile(r.filePath, pkg)
    return { sent: false, path: r.filePath }
  })

  h('selfSign', async (pdf: Uint8Array, fields: Field[]) => selfSign(pdf, fields))
  h('verify', (pdf: Uint8Array) => verifyPdf(pdf))

  h('downloadFinal', async (id: string) => {
    const env = await store.getEnvelope(id)
    const data = await store.getFinal(id)
    if (!env || !data) throw new Error('No final document yet')
    const r = await dialog.showSaveDialog(win()!, { defaultPath: `${fileSafe(env.title)} (signed).pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    if (r.canceled || !r.filePath) return null
    await fs.writeFile(r.filePath, data)
    await store.appendAudit(id, 'downloaded', 'system', 'Final document saved to disk')
    return r.filePath
  })

  // ---- Templates ----
  h('listTemplates', () => store.listTemplates())
  h('getTemplate', (id: string) => store.getTemplate(id))
  h('deleteTemplate', (id: string) => store.deleteTemplate(id))
  h('saveTemplate', async (env: Envelope, pdf: Uint8Array | undefined, name?: string) => {
    const doc = pdf ?? (await store.getDocument(env.id))
    const now = new Date().toISOString()
    const tpl: Envelope = {
      ...structuredClone(env),
      id: uid(),
      title: name || env.title,
      status: 'draft',
      isTemplate: true,
      createdAt: now,
      updatedAt: now,
      recipients: env.recipients.map((r, i) => ({ ...r, name: r.name || `Role ${i + 1}`, status: 'pending', signedAt: undefined, declineReason: undefined, accessCode: undefined })),
      fields: env.fields.map((f) => ({ ...f, value: f.type === 'text' || f.type === 'dropdown' ? f.value : undefined }))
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
    const r = await dialog.showSaveDialog(win()!, { defaultPath: `${fileSafe(cn)}.cer`, filters: [{ name: 'Certificate', extensions: ['cer', 'pem'] }] })
    if (r.canceled || !r.filePath) return null
    await fs.writeFile(r.filePath, pem)
    return r.filePath
  })
}
