// Offline OCR with tesseract.js (Node worker, local core + bundled traineddata) and
// searchable-PDF building (invisible text layer drawn over the original pages).
import { existsSync, readdirSync } from 'fs'
import { createWorker, OEM, type Worker } from 'tesseract.js'
import {
  PDFDocument, StandardFonts, TextRenderingMode, beginText, endText, popGraphicsState, pushGraphicsState,
  setCharacterSqueeze, setFontAndSize, setTextMatrix, setTextRenderingMode, showText, type PDFFont
} from 'pdf-lib'
import { tessdataDir } from '../vendor'

export interface OcrWord { text: string; x0: number; y0: number; x1: number; y1: number }
export interface OcrPageResult { text: string; words: OcrWord[]; imgWidth: number; imgHeight: number; confidence: number }
export interface OcrPageInput { index: number; imgWidth: number; imgHeight: number; words: OcrWord[] }

export function ocrLangs(): string[] {
  const dir = tessdataDir()
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((f) => f.endsWith('.traineddata')).map((f) => f.replace(/\.traineddata$/, '')).sort()
}

let worker: Worker | null = null
let workerLang = ''
let onLog: ((m: { status: string; progress: number }) => void) | null = null

export async function ocrStart(lang = 'eng', log?: (m: { status: string; progress: number }) => void): Promise<void> {
  onLog = log ?? null
  if (worker && workerLang === lang) return
  await ocrEnd()
  const langs = lang.split('+')
  const have = ocrLangs()
  const missing = langs.filter((l) => !have.includes(l))
  if (missing.length) throw new Error(`OCR language data not found: ${missing.join(', ')}`)
  worker = await createWorker(langs, OEM.LSTM_ONLY, {
    langPath: tessdataDir(), // local folder → read from disk, never fetched
    cacheMethod: 'none',
    gzip: false,
    logger: (m) => onLog?.({ status: m.status, progress: m.progress })
  })
  workerLang = lang
}

export async function ocrEnd(): Promise<void> {
  const w = worker
  worker = null
  workerLang = ''
  if (w) await w.terminate().catch(() => {})
}

/** Recognize one page image (PNG/JPG bytes). Coordinates are image pixels. */
export async function ocrImage(img: Uint8Array): Promise<OcrPageResult> {
  if (!worker) await ocrStart()
  const { data } = await worker!.recognize(Buffer.from(img), {}, { text: true, blocks: true })
  const words: OcrWord[] = []
  for (const b of data.blocks ?? [])
    for (const p of b.paragraphs)
      for (const l of p.lines)
        for (const w of l.words) {
          const t = w.text.trim()
          if (t) words.push({ text: t, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 })
        }
  const { width, height } = pngSize(img)
  return { text: data.text, words, imgWidth: width, imgHeight: height, confidence: data.confidence }
}

function pngSize(b: Uint8Array): { width: number; height: number } {
  if (b[0] === 0x89 && b[1] === 0x50) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
    return { width: v.getUint32(16), height: v.getUint32(20) }
  }
  throw new Error('OCR expects PNG page images')
}

function encodable(font: PDFFont, s: string): string {
  let out = ''
  for (const ch of s) {
    try { font.encodeText(ch); out += ch } catch { out += '?' }
  }
  return out
}

/** Copy the original PDF and lay an invisible, selectable text layer over each OCR'd page. */
export async function buildSearchablePdf(pdf: Uint8Array, pages: OcrPageInput[]): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf, { ignoreEncryption: true })
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const all = doc.getPages()
  for (const pg of pages) {
    const page = all[pg.index]
    if (!page || !pg.words.length) continue
    const box = page.getCropBox()
    const rot = ((page.getRotation().angle % 360) + 360) % 360
    // Rendered image is of the rotated (displayed) page.
    const dispW = rot % 180 ? box.height : box.width
    const dispH = rot % 180 ? box.width : box.height
    const sx = dispW / pg.imgWidth
    const sy = dispH / pg.imgHeight
    const fontKey = page.node.newFontDictionary(font.name, font.ref)
    const ops = [pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible)]
    for (const w of pg.words) {
      const text = encodable(font, w.text)
      const h = (w.y1 - w.y0) * sy
      const wd = (w.x1 - w.x0) * sx
      if (h <= 0 || wd <= 0) continue
      const size = Math.max(1, h)
      const natural = font.widthOfTextAtSize(text, size)
      // Display coords (origin top-left) → baseline point in display space (origin bottom-left)
      const dx = w.x0 * sx
      const dy = dispH - w.y1 * sy + h * 0.2
      // Map display space → unrotated page user space
      let x: number, y: number, a: number, b: number, c: number, d: number
      if (rot === 270) { x = box.x + dy; y = box.y + box.height - dx; a = 0; b = -1; c = 1; d = 0 }
      else if (rot === 180) { x = box.x + box.width - dx; y = box.y + box.height - dy; a = -1; b = 0; c = 0; d = -1 }
      else if (rot === 90) { x = box.x + box.width - dy; y = box.y + dx; a = 0; b = 1; c = -1; d = 0 }
      else { x = box.x + dx; y = box.y + dy; a = 1; b = 0; c = 0; d = 1 }
      ops.push(
        setFontAndSize(fontKey, size),
        setCharacterSqueeze(natural > 0 ? (wd / natural) * 100 : 100),
        setTextMatrix(a, b, c, d, x, y),
        showText(font.encodeText(text + ' '))
      )
    }
    ops.push(endText(), popGraphicsState())
    page.pushOperators(...ops)
  }
  return doc.save({ useObjectStreams: true })
}
