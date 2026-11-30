// Non-UI helpers shared by the PDF tools.
import { PDFDocument, PDFName } from 'pdf-lib'
import JSZip from 'jszip'
import { loadPdf, stripExt, type PdfDoc } from '@/lib/pdf'

export interface OutFile { name: string; data: Uint8Array }

/** Human-friendly error text for PDF loading failures. */
export function pdfErrorMessage(e: unknown, name?: string): string {
  const err = e as { name?: string; message?: string }
  const who = name ? `"${name}"` : 'This file'
  const msg = err?.message ?? String(e)
  if (err?.name === 'PasswordException' || /encrypt|password/i.test(msg))
    return `${who} is password-protected. Unlock it first with the Unlock PDF tool.`
  if (err?.name === 'InvalidPDFException' || /invalid pdf|failed to parse|No PDF header/i.test(msg))
    return `${who} is not a valid PDF or is damaged.`
  return `${who} could not be processed: ${msg}`
}

/** Load with pdf-lib, rejecting encrypted files with a clear message. */
export async function loadLib(bytes: Uint8Array, name?: string): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false })
  } catch (e) {
    throw new Error(pdfErrorMessage(e, name))
  }
}

export async function loadView(bytes: Uint8Array, name?: string): Promise<PdfDoc> {
  try {
    return await loadPdf(bytes)
  } catch (e) {
    throw new Error(pdfErrorMessage(e, name))
  }
}

/**
 * Parse "1-3, 5, 8-" style ranges (1-based, inclusive) into groups of 0-based indices.
 * Throws a readable error on bad input.
 */
export function parseRanges(input: string, pageCount: number): number[][] {
  const parts = input.split(',').map((s) => s.trim()).filter(Boolean)
  if (!parts.length) throw new Error('Enter at least one page range, e.g. 1-3, 5')
  return parts.map((p) => {
    const m = /^(\d*)\s*(?:-\s*(\d*))?$/.exec(p)
    if (!m || (!m[1] && !m[2])) throw new Error(`"${p}" is not a valid range`)
    const isRange = p.includes('-')
    const a = m[1] ? parseInt(m[1], 10) : 1
    const b = isRange ? (m[2] ? parseInt(m[2], 10) : pageCount) : a
    if (a < 1 || b < 1 || a > pageCount || b > pageCount) throw new Error(`"${p}" is outside 1–${pageCount}`)
    const out: number[] = []
    if (a <= b) for (let i = a; i <= b; i++) out.push(i - 1)
    else for (let i = a; i >= b; i--) out.push(i - 1)
    return out
  })
}

export function rangesToFlat(input: string, pageCount: number): number[] {
  return parseRanges(input, pageCount).flat()
}

export async function savePdf(doc: PDFDocument): Promise<Uint8Array> {
  return doc.save({ useObjectStreams: true })
}

/** Copy a subset of pages from src into a fresh document. */
export async function extractPages(src: PDFDocument, indices: number[]): Promise<Uint8Array> {
  const out = await PDFDocument.create()
  const pages = await out.copyPages(src, indices)
  pages.forEach((p) => out.addPage(p))
  return savePdf(out)
}

export async function zipFiles(files: OutFile[]): Promise<Uint8Array> {
  const zip = new JSZip()
  const used = new Set<string>()
  for (const f of files) {
    let n = f.name
    let i = 2
    while (used.has(n)) n = `${stripExt(f.name)} (${i++})${f.name.slice(stripExt(f.name).length)}`
    used.add(n)
    zip.file(n, f.data)
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

export function suffixName(name: string, suffix: string, ext = 'pdf'): string {
  return `${stripExt(name)}${suffix}.${ext}`
}

export function hexToRgb01(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

export const MM = 72 / 25.4

export const PAGE_SIZES: Record<string, [number, number]> = {
  a4: [595.28, 841.89],
  letter: [612, 792]
}

export function isPng(b: Uint8Array): boolean {
  return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
}
export function isJpg(b: Uint8Array): boolean {
  return b[0] === 0xff && b[1] === 0xd8
}

/** Convert any browser-decodable image (webp, gif, bmp) to PNG bytes. */
export async function toPngBytes(data: Uint8Array): Promise<Uint8Array> {
  const bmp = await createImageBitmap(new Blob([data.slice()]))
  const c = document.createElement('canvas')
  c.width = bmp.width
  c.height = bmp.height
  c.getContext('2d')!.drawImage(bmp, 0, 0)
  const blob: Blob = await new Promise((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error('Image conversion failed'))), 'image/png'))
  return new Uint8Array(await blob.arrayBuffer())
}

/** Yield to the event loop so long loops keep the UI responsive. */
export const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

/** Remove the Info dictionary and XMP metadata stream. */
export function stripMetadata(doc: PDFDocument): void {
  doc.context.trailerInfo.Info = undefined
  doc.catalog.delete(PDFName.of('Metadata'))
}

/** Release a pdf.js document and its worker resources. */
export function closeView(doc: PdfDoc | null | undefined): void {
  doc?.loadingTask.destroy().catch(() => {})
}
