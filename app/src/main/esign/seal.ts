// Stamping field values, Certificate of Completion, and PAdES signing.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib'
import { P12Signer } from '@signpdf/signer-p12'
import signpdf from '@signpdf/signpdf'
import type { AuditEvent, Envelope, Field } from '@shared/types'
import { attachmentName, effectiveValues, isVisible, roleLabel } from '@shared/esign-logic'
import { sha256 } from '../vault'
import { commonName, getSigner } from './cert'

/** Helvetica only supports WinAnsi; replace anything else. */
export function safe(s: string): string {
  return s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?')
}

function dataUrlBytes(u: string): Uint8Array | null {
  const m = /^data:image\/(png|jpe?g);base64,(.+)$/.exec(u)
  return m ? Uint8Array.from(Buffer.from(m[2], 'base64')) : null
}

function fitText(font: PDFFont, text: string, maxW: number, maxSize: number): number {
  let size = maxSize
  while (size > 5 && font.widthOfTextAtSize(text, size) > maxW) size -= 0.5
  return size
}

/** Draw field values onto the document (only visible fields that have a value). Attachments are embedded as PDF file attachments. */
export async function stampFields(pdf: PDFDocument, fields: Field[]): Promise<void> {
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const pages = pdf.getPages()
  const eff = effectiveValues(fields, {})
  const c = rgb(0.1, 0.1, 0.15)
  for (const f of fields) {
    const page = pages[f.page]
    const value = eff[f.id]
    if (!page || value == null || value === '') continue
    if (!isVisible(f, fields, eff)) continue
    if (f.type === 'signature' || f.type === 'initials') {
      const bytes = dataUrlBytes(value)
      if (!bytes) continue
      const img = value.startsWith('data:image/png') ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes)
      const s = Math.min(f.width / img.width, f.height / img.height)
      const w = img.width * s
      const h = img.height * s
      page.drawImage(img, { x: f.x + (f.width - w) / 2, y: f.y + (f.height - h) / 2, width: w, height: h })
    } else if (f.type === 'checkbox') {
      if (value !== 'true') continue
      const t = Math.max(1, Math.min(f.width, f.height) / 9)
      page.drawLine({ start: { x: f.x + f.width * 0.18, y: f.y + f.height * 0.5 }, end: { x: f.x + f.width * 0.42, y: f.y + f.height * 0.22 }, thickness: t, color: c })
      page.drawLine({ start: { x: f.x + f.width * 0.42, y: f.y + f.height * 0.22 }, end: { x: f.x + f.width * 0.84, y: f.y + f.height * 0.82 }, thickness: t, color: c })
    } else if (f.type === 'radio') {
      const opts = f.options ?? []
      const rowH = f.height / Math.max(1, opts.length)
      const size = Math.min(10, rowH * 0.7)
      opts.forEach((o, i) => {
        const cy = f.y + f.height - rowH * (i + 0.5)
        const r = size / 2
        page.drawCircle({ x: f.x + r + 2, y: cy, size: r, borderColor: c, borderWidth: 0.8 })
        if (o === value) page.drawCircle({ x: f.x + r + 2, y: cy, size: r * 0.55, color: c })
        page.drawText(safe(o), { x: f.x + size + 6, y: cy - size * 0.35, size: size, font, color: c })
      })
    } else if (f.type === 'attachment') {
      const m = /^data:([^;,]+)?[^,]*;base64,(.+)$/.exec(value)
      if (!m) continue
      const name = attachmentName(value)
      await pdf.attach(Buffer.from(m[2], 'base64'), name, { mimeType: m[1] || 'application/octet-stream', description: `Uploaded by signer for "${f.label || 'Attachment'}"` })
      const text = safe(`Attached: ${name}`)
      const size = fitText(font, text, f.width - 4, Math.min(10, f.height * 0.7))
      page.drawText(text, { x: f.x + 2, y: f.y + (f.height - size) / 2 + size * 0.22, size, font, color: rgb(0.2, 0.25, 0.7) })
    } else {
      const text = safe(value)
      const size = fitText(font, text, f.width - 4, Math.min(12, f.height * 0.7))
      page.drawText(text, { x: f.x + 2, y: f.y + (f.height - size) / 2 + size * 0.22, size, font, color: rgb(0.08, 0.08, 0.12) })
    }
  }
}

// ---- Certificate of Completion ----
const W = 612
const H = 792
const M = 48
const INK = rgb(0.1, 0.11, 0.14)
const MUTED = rgb(0.45, 0.47, 0.52)
const LINE = rgb(0.86, 0.87, 0.9)
const ACCENT = rgb(0.3, 0.33, 0.9)

function fmt(iso?: string): string {
  if (!iso) return '-'
  return new Date(iso).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC')
}

export async function appendCertificate(
  pdf: PDFDocument,
  env: Envelope,
  audit: AuditEvent[],
  hashes: { original: string; final: string }
): Promise<void> {
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const mono = await pdf.embedFont(StandardFonts.Courier)
  let page: PDFPage = pdf.addPage([W, H])
  let y = H - M
  const newPage = (): void => {
    page = pdf.addPage([W, H])
    y = H - M
  }
  const ensure = (h: number): void => {
    if (y - h < M + 20) newPage()
  }
  const text = (s: string, x: number, size: number, f: PDFFont = font, color = INK, maxW?: number): void => {
    let t = safe(s)
    if (maxW && f.widthOfTextAtSize(t, size) > maxW) {
      while (t.length > 1 && f.widthOfTextAtSize(t + '...', size) > maxW) t = t.slice(0, -1)
      t += '...'
    }
    page.drawText(t, { x, y, size, font: f, color })
  }
  const rule = (): void => {
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: LINE })
  }

  page.drawRectangle({ x: 0, y: H - 6, width: W, height: 6, color: ACCENT })
  text('Certificate of Completion', M, 22, bold)
  y -= 20
  text('This page was added by SignKit after all parties completed the envelope.', M, 9.5, font, MUTED)
  y -= 28

  const kv = (k: string, v: string, f: PDFFont = font): void => {
    ensure(16)
    text(k, M, 9, font, MUTED)
    text(v, M + 120, 9, f, INK, W - 2 * M - 120)
    y -= 15
  }
  kv('Document', env.title)
  kv('Envelope ID', env.id, mono)
  kv('Sender', `${env.senderName} <${env.senderEmail}>`)
  kv('Created', fmt(env.createdAt))
  kv(env.status === 'completed' || env.status === 'sent' ? 'Completed' : 'Status', env.status === 'completed' || env.status === 'sent' ? fmt(env.completedAt ?? new Date().toISOString()) : env.status)
  kv('Pages', String(env.pageCount))
  kv('Original SHA-256', hashes.original, mono)
  kv('Signed SHA-256', hashes.final, mono)
  y -= 14

  // Recipients table
  ensure(40)
  text('Recipients', M, 13, bold)
  y -= 20
  const cols = [M, M + 150, M + 230, M + 310, M + 380]
  const head = ['Name / Email', 'Role', 'Status', 'Signed at (UTC)', '']
  head.forEach((h, i) => text(h, cols[i], 8.5, bold, MUTED))
  y -= 6
  rule()
  y -= 14
  for (const r of env.recipients) {
    ensure(46)
    text(r.name, cols[0], 9.5, bold, INK, 145)
    text(roleLabel(r.role), cols[1], 9.5, font, INK, 78)
    text(r.status, cols[2], 9.5, font, r.status === 'signed' ? rgb(0.1, 0.55, 0.3) : r.status === 'declined' ? rgb(0.8, 0.2, 0.2) : INK)
    text(r.signedAt ? fmt(r.signedAt) : '-', cols[3], 9)
    y -= 12
    text(r.email, cols[0], 8.5, font, MUTED, 220)
    if (r.declineReason) text(`Reason: ${r.declineReason}`, cols[2], 8.5, font, MUTED, W - M - cols[2])
    y -= 11
    const ver = r.verification
      ? `Verified by: ${r.verification.methods.join(', ')}${r.verification.typedName ? ` - typed name "${r.verification.typedName}"` : ''}`
      : r.role === 'cc' ? 'Receives a copy' : 'Verified by: Email delivery'
    text(ver, cols[0], 8, font, MUTED, W - 2 * M)
    y -= 8
    rule()
    y -= 14
  }
  y -= 10

  // Audit
  ensure(40)
  text('Audit trail', M, 13, bold)
  y -= 20
  for (const e of audit) {
    ensure(30)
    text(fmt(e.at), M, 8.5, mono, MUTED)
    text(e.action, M + 135, 9, bold)
    text(e.actor, M + 210, 9, font, INK, W - M - (M + 210))
    y -= 11
    const sub = [e.detail, e.docHash ? `doc ${e.docHash.slice(0, 24)}...` : ''].filter(Boolean).join('  -  ')
    if (sub) {
      text(sub, M + 210, 8, font, MUTED, W - M - (M + 210))
      y -= 11
    }
    y -= 4
  }
  y -= 10
  ensure(30)
  text('This document is digitally signed (PAdES, adbe.pkcs7.detached). Any change after signing', M, 8.5, font, MUTED)
  y -= 11
  text('invalidates the signature. Verify it in SignKit or any PDF reader.', M, 8.5, font, MUTED)

  // page numbers
  pdf.getPages().slice(env.pageCount).forEach((p, i, arr) => {
    p.drawText(`SignKit - Certificate of Completion - ${i + 1} / ${arr.length}`, { x: M, y: 24, size: 7.5, font, color: MUTED })
  })
}

/** PAdES-sign a pdf-lib document. Saves without object streams first as required by signpdf. */
export async function padesSign(pdf: PDFDocument, reason: string): Promise<Buffer> {
  const { p12, password, cert } = await getSigner()
  const email = String(cert.subject.getField('E')?.value ?? cert.subject.getField({ name: 'emailAddress' })?.value ?? '')
  pdflibAddPlaceholder({
    pdfDoc: pdf,
    reason,
    contactInfo: email,
    name: commonName(cert),
    location: 'SignKit',
    signatureLength: 16384,
    subFilter: 'adbe.pkcs7.detached',
    appName: 'SignKit'
  })
  const bytes = await pdf.save({ useObjectStreams: false })
  const signer = new P12Signer(p12, { passphrase: password })
  return signpdf.sign(Buffer.from(bytes), signer)
}

/** Full envelope seal: stamp all values, append certificate, PAdES-sign. */
export async function sealEnvelope(env: Envelope, original: Uint8Array, audit: AuditEvent[]): Promise<Buffer> {
  const pdf = await PDFDocument.load(original, { ignoreEncryption: true })
  await stampFields(pdf, env.fields)
  const stampedHash = sha256(Buffer.from(await pdf.save({ useObjectStreams: false })))
  await appendCertificate(pdf, env, audit, { original: env.originalHash, final: stampedHash })
  pdf.setTitle(env.title)
  pdf.setProducer('SignKit')
  return padesSign(pdf, `Completed envelope ${env.id}`)
}

/** Self-sign: stamp and digitally sign, no certificate page. */
export async function selfSign(original: Uint8Array, fields: Field[]): Promise<Buffer> {
  const pdf = await PDFDocument.load(original, { ignoreEncryption: true })
  await stampFields(pdf, fields)
  pdf.setProducer('SignKit')
  return padesSign(pdf, 'Signed with SignKit')
}

/** Preview the stamped document (no signature) – used to show progress copies. */
export async function stampOnly(original: Uint8Array, fields: Field[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(original, { ignoreEncryption: true })
  await stampFields(pdf, fields)
  return pdf.save()
}

/** Standalone Certificate of Completion / audit trail PDF (kept in history, exportable). */
export async function certificatePdf(env: Envelope, audit: AuditEvent[], finalHash: string): Promise<Buffer> {
  const pdf = await PDFDocument.create()
  await appendCertificate(pdf, { ...env, pageCount: 0 }, audit, { original: env.originalHash, final: finalHash || '-' })
  pdf.setTitle(`${env.title} - Certificate of Completion`)
  pdf.setProducer('SignKit')
  return Buffer.from(await pdf.save())
}
