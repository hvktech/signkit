// Image-aware PDF compression that keeps text, vectors, links and forms intact.
// 1. Re-encode/downsample embedded raster images (JPEG + 8-bit Flate RGB/Gray) with Electron's nativeImage.
// 2. Strip metadata, thumbnails, PieceInfo (and optionally attachments), drop unreachable objects.
// 3. Re-save with object streams, then run the bundled qpdf for maximal Flate recompression.
// The smallest candidate (including the untouched original) wins.
import { nativeImage } from 'electron'
import { deflateSync, inflateSync } from 'zlib'
import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFObject, PDFRawStream, PDFRef, PDFStream,
  decodePDFRawStream, type PDFPage
} from 'pdf-lib'
import { qpdfTransform } from './qpdf'

export type CompressPreset = 'light' | 'recommended' | 'strong' | 'extreme'

export interface CompressOptions {
  preset: CompressPreset
  grayscale?: boolean
  removeAttachments?: boolean
  linearize?: boolean
}

export interface CompressResult { data: Uint8Array; before: number; after: number; imagesProcessed: number }

export type Progress = (pct: number, label: string) => void

const PRESETS: Record<CompressPreset, { dpi: number; quality: number }> = {
  light: { dpi: 220, quality: 85 },
  recommended: { dpi: 150, quality: 72 },
  strong: { dpi: 100, quality: 55 },
  extreme: { dpi: 72, quality: 40 }
}

const N = (s: string): PDFName => PDFName.of(s)
const yieldLoop = (): Promise<void> => new Promise((r) => setImmediate(r))

// ---------------------------------------------------------------- drawn-size analysis

type Matrix = [number, number, number, number, number, number]
const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]
]

function streamBytes(s: PDFObject | undefined): Uint8Array | null {
  try {
    if (s instanceof PDFRawStream) return decodePDFRawStream(s).decode()
  } catch { /* unsupported filter */ }
  return null
}

function contentBytes(doc: PDFDocument, contents: PDFObject | undefined): Uint8Array | null {
  const obj = contents instanceof PDFRef ? doc.context.lookup(contents) : contents
  if (obj instanceof PDFArray) {
    const parts: Uint8Array[] = []
    for (const r of obj.asArray()) {
      const b = streamBytes(doc.context.lookup(r))
      if (!b) return null
      parts.push(b, new Uint8Array([10]))
    }
    return Buffer.concat(parts)
  }
  return streamBytes(obj)
}

/**
 * Records, per image object, the largest size (in points) at which it is drawn.
 * Lightweight content-stream scan: tracks q/Q/cm and Do; recurses into Form XObjects.
 */
function collectDrawnSizes(doc: PDFDocument, pages: PDFPage[]): Map<string, number> {
  const out = new Map<string, number>()
  const visitedForms = new Set<string>()

  const scan = (bytes: Uint8Array, resources: PDFDict | undefined, base: Matrix, depth: number): void => {
    const xobjs = resources?.lookupMaybe(N('XObject'), PDFDict)
    const text = Buffer.from(bytes).toString('latin1')
    // Drop strings, comments and inline images so they can't confuse the tokenizer.
    const clean = text
      .replace(/\bBI\b[\s\S]*?\bID\b[\s\S]*?\bEI\b/g, ' ')
      .replace(/\((?:\\.|[^\\)])*\)/g, ' ')
      .replace(/%[^\r\n]*/g, ' ')
    const tokens = clean.match(/\/[^\s/<>[\]()]+|[-+]?(?:\d+\.?\d*|\.\d+)|[A-Za-z'"*]+/g) ?? []
    let ctm = base
    const stack: Matrix[] = []
    const nums: number[] = []
    let lastName: string | null = null
    for (const t of tokens) {
      const c = t.charCodeAt(0)
      if ((c >= 48 && c <= 57) || c === 45 || c === 43 || c === 46) { nums.push(parseFloat(t)); continue }
      if (c === 47) { lastName = t.slice(1); nums.length = 0; continue }
      if (t === 'q') stack.push(ctm)
      else if (t === 'Q') ctm = stack.pop() ?? base
      else if (t === 'cm' && nums.length >= 6) ctm = mul(nums.slice(-6) as Matrix, ctm)
      else if (t === 'Do' && lastName && xobjs) {
        const ref = xobjs.get(N(lastName))
        const obj = ref instanceof PDFRef ? doc.context.lookup(ref) : undefined
        if (ref instanceof PDFRef && obj instanceof PDFStream) {
          const sub = obj.dict.get(N('Subtype'))
          if (sub === N('Image')) {
            const w = Math.hypot(ctm[0], ctm[1])
            const h = Math.hypot(ctm[2], ctm[3])
            const key = ref.toString()
            out.set(key, Math.max(out.get(key) ?? 0, w, h))
          } else if (sub === N('Form') && depth < 8) {
            const key = ref.toString()
            if (!visitedForms.has(key) || depth === 0) {
              visitedForms.add(key)
              const fm = obj.dict.lookupMaybe(N('Matrix'), PDFArray)
              const m = fm?.asArray().map((x) => (x instanceof PDFNumber ? x.asNumber() : 0))
              const formCtm = m && m.length === 6 ? mul(m as Matrix, ctm) : ctm
              const fb = obj instanceof PDFRawStream ? streamBytes(obj) : null
              const fres = obj.dict.lookupMaybe(N('Resources'), PDFDict) ?? resources
              if (fb) scan(fb, fres, formCtm, depth + 1)
            }
          }
        }
      }
      nums.length = 0
      lastName = null
    }
  }

  for (const p of pages) {
    try {
      const b = contentBytes(doc, p.node.get(N('Contents')))
      if (b) scan(b, p.node.Resources(), [1, 0, 0, 1, 0, 0], 0)
    } catch { /* ignore malformed page */ }
  }
  return out
}

// ---------------------------------------------------------------- image decoding

interface Decoded { img: Electron.NativeImage; gray: boolean }

function num(d: PDFDict, k: string): number | undefined {
  const v = d.lookup(N(k))
  return v instanceof PDFNumber ? v.asNumber() : undefined
}

function filterOf(d: PDFDict): string[] | null {
  const f = d.lookup(N('Filter'))
  if (!f) return []
  if (f instanceof PDFName) return [f.decodeText()]
  if (f instanceof PDFArray) {
    const list = f.asArray().map((x) => (x instanceof PDFName ? x.decodeText() : '?'))
    return list
  }
  return null
}

/** Number of color components, or null if the color space is not safe to convert. */
function components(doc: PDFDocument, d: PDFDict): number | null {
  const cs = d.lookup(N('ColorSpace'))
  if (cs instanceof PDFName) {
    const n = cs.decodeText()
    if (n === 'DeviceRGB' || n === 'CalRGB') return 3
    if (n === 'DeviceGray' || n === 'CalGray') return 1
    return null
  }
  if (cs instanceof PDFArray) {
    const kind = cs.lookup(0)
    const name = kind instanceof PDFName ? kind.decodeText() : ''
    if (name === 'CalRGB') return 3
    if (name === 'CalGray') return 1
    if (name === 'ICCBased') {
      const s = cs.lookup(1)
      if (s instanceof PDFStream) {
        const n = s.dict.lookup(N('N'))
        const v = n instanceof PDFNumber ? n.asNumber() : 0
        return v === 3 || v === 1 ? v : null
      }
    }
  }
  void doc
  return null
}

function unpredict(data: Uint8Array, colors: number, columns: number): Uint8Array | null {
  const bpp = colors
  const rowLen = columns * colors
  const rows = Math.floor(data.length / (rowLen + 1))
  const out = new Uint8Array(rows * rowLen)
  for (let y = 0; y < rows; y++) {
    const type = data[y * (rowLen + 1)]
    const src = y * (rowLen + 1) + 1
    const dst = y * rowLen
    const prev = dst - rowLen
    for (let x = 0; x < rowLen; x++) {
      const raw = data[src + x]
      const a = x >= bpp ? out[dst + x - bpp] : 0
      const b = y > 0 ? out[prev + x] : 0
      const c = x >= bpp && y > 0 ? out[prev + x - bpp] : 0
      let v: number
      switch (type) {
        case 0: v = raw; break
        case 1: v = raw + a; break
        case 2: v = raw + b; break
        case 3: v = raw + ((a + b) >> 1); break
        case 4: {
          const p = a + b - c
          const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
          v = raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
          break
        }
        default: return null
      }
      out[dst + x] = v & 255
    }
  }
  return out
}

function rawToBgra(raw: Uint8Array, w: number, h: number, colors: number): Buffer | null {
  if (raw.length < w * h * colors) return null
  const bgra = Buffer.alloc(w * h * 4)
  for (let i = 0, j = 0; i < w * h; i++, j += colors) {
    const o = i * 4
    if (colors === 3) { bgra[o] = raw[j + 2]; bgra[o + 1] = raw[j + 1]; bgra[o + 2] = raw[j] }
    else { bgra[o] = bgra[o + 1] = bgra[o + 2] = raw[j] }
    bgra[o + 3] = 255
  }
  return bgra
}

function decodeImage(doc: PDFDocument, s: PDFRawStream): Decoded | null {
  const d = s.dict
  if (d.has(N('Decode'))) return null
  const filters = filterOf(d)
  if (!filters || filters.length !== 1) return null
  const bpc = num(d, 'BitsPerComponent')
  const w = num(d, 'Width') ?? 0
  const h = num(d, 'Height') ?? 0
  const colors = components(doc, d)
  if (!colors || bpc !== 8 || w < 1 || h < 1 || w * h > 60_000_000) return null

  if (filters[0] === 'DCTDecode') {
    const img = nativeImage.createFromBuffer(Buffer.from(s.contents))
    if (img.isEmpty()) return null
    const sz = img.getSize()
    if (sz.width !== w || sz.height !== h) return null
    return { img, gray: colors === 1 }
  }
  if (filters[0] === 'FlateDecode') {
    let raw: Uint8Array
    try { raw = inflateSync(s.contents) } catch { return null }
    const parms = d.lookup(N('DecodeParms'))
    const p = parms instanceof PDFDict ? parms : parms instanceof PDFArray ? parms.lookup(0) : undefined
    if (p instanceof PDFDict) {
      const pred = num(p, 'Predictor') ?? 1
      if (pred >= 10) {
        const c = num(p, 'Colors') ?? 1
        const cols = num(p, 'Columns') ?? 1
        const b = num(p, 'BitsPerComponent') ?? 8
        if (c !== colors || cols !== w || b !== 8) return null
        const un = unpredict(raw, colors, w)
        if (!un) return null
        raw = un
      } else if (pred !== 1) return null
    }
    const bgra = rawToBgra(raw, w, h, colors)
    if (!bgra) return null
    const img = nativeImage.createFromBitmap(bgra, { width: w, height: h })
    return img.isEmpty() ? null : { img, gray: colors === 1 }
  }
  return null
}

/** Decode a soft mask to 8-bit gray samples. */
function decodeMask(doc: PDFDocument, s: PDFRawStream): { w: number; h: number; gray: Uint8Array } | null {
  const d = s.dict
  if (d.has(N('Matte')) || d.has(N('Decode'))) return null
  const w = num(d, 'Width') ?? 0
  const h = num(d, 'Height') ?? 0
  if (num(d, 'BitsPerComponent') !== 8) return null
  const filters = filterOf(d)
  if (!filters || filters.length > 1) return null
  let raw: Uint8Array
  try { raw = decodePDFRawStream(s).decode() } catch { return null }
  if (filters[0] === 'DCTDecode') {
    const dec = decodeImage(doc, s)
    if (!dec) return null
    const bm = dec.img.toBitmap()
    raw = new Uint8Array(w * h)
    for (let i = 0; i < w * h; i++) raw[i] = bm[i * 4 + 2]
  } else {
    const parms = d.lookup(N('DecodeParms'))
    const p = parms instanceof PDFDict ? parms : undefined
    if (p && (num(p, 'Predictor') ?? 1) >= 10) {
      const un = unpredict(raw, 1, w)
      if (!un) return null
      raw = un
    }
  }
  return raw.length >= w * h ? { w, h, gray: raw.subarray(0, w * h) } : null
}

function resizeGray(src: { w: number; h: number; gray: Uint8Array }, w: number, h: number): Uint8Array {
  const bgra = rawToBgra(src.gray, src.w, src.h, 1)!
  const img = nativeImage.createFromBitmap(bgra, { width: src.w, height: src.h }).resize({ width: w, height: h, quality: 'best' })
  const bm = img.toBitmap()
  const out = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) out[i] = bm[i * 4 + 2]
  return out
}

function toGray(img: Electron.NativeImage): Electron.NativeImage {
  const { width, height } = img.getSize()
  const bm = Buffer.from(img.toBitmap())
  for (let i = 0; i < bm.length; i += 4) {
    const g = Math.round(0.114 * bm[i] + 0.587 * bm[i + 1] + 0.299 * bm[i + 2])
    bm[i] = bm[i + 1] = bm[i + 2] = g
  }
  return nativeImage.createFromBitmap(bm, { width, height })
}

// ---------------------------------------------------------------- cleanup

function stripExtras(doc: PDFDocument, removeAttachments: boolean): void {
  const cat = doc.catalog
  doc.context.trailerInfo.Info = undefined
  cat.delete(N('Metadata'))
  cat.delete(N('PieceInfo'))
  if (removeAttachments) {
    cat.delete(N('AF'))
    const names = cat.lookupMaybe(N('Names'), PDFDict)
    names?.delete(N('EmbeddedFiles'))
  }
  for (const p of doc.getPages()) {
    p.node.delete(N('Thumb'))
    p.node.delete(N('PieceInfo'))
    if (removeAttachments) {
      const annots = p.node.Annots()
      if (annots) {
        for (let i = annots.size() - 1; i >= 0; i--) {
          const a = annots.lookup(i)
          if (a instanceof PDFDict && a.get(N('Subtype')) === N('FileAttachment')) annots.remove(i)
        }
      }
    }
  }
}

/** Delete every indirect object not reachable from the trailer. */
function sweepUnreachable(doc: PDFDocument): void {
  const ctx = doc.context
  const seen = new Set<string>()
  const stack: PDFObject[] = []
  const t = ctx.trailerInfo
  for (const r of [t.Root, t.Info, t.Encrypt, t.ID]) if (r) stack.push(r)
  while (stack.length) {
    const o = stack.pop()!
    if (o instanceof PDFRef) {
      const k = o.toString()
      if (seen.has(k)) continue
      seen.add(k)
      const v = ctx.lookup(o)
      if (v) stack.push(v)
    } else if (o instanceof PDFDict) {
      for (const [, v] of o.entries()) stack.push(v)
    } else if (o instanceof PDFArray) {
      for (const v of o.asArray()) stack.push(v)
    } else if (o instanceof PDFStream) {
      stack.push(o.dict)
    }
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref.toString())) ctx.delete(ref)
}

// ---------------------------------------------------------------- main

export async function recompressImages(
  doc: PDFDocument,
  opts: CompressOptions,
  progress: Progress = () => {}
): Promise<number> {
  const { dpi, quality } = PRESETS[opts.preset] ?? PRESETS.recommended
  const gray = !!opts.grayscale
  const ctx = doc.context
  const pages = doc.getPages()
  const drawn = collectDrawnSizes(doc, pages)
  const maxPagePt = Math.max(792, ...pages.map((p) => Math.max(...Object.values(p.getSize()))))

  // Objects that must not be touched directly: soft masks, stencil masks, alternates.
  const maskRefs = new Set<string>()
  const images: [PDFRef, PDFRawStream][] = []
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.get(N('Subtype')) !== N('Image')) continue
    for (const k of ['SMask', 'Mask']) {
      const m = obj.dict.get(N(k))
      if (m instanceof PDFRef) maskRefs.add(m.toString())
    }
    images.push([ref, obj])
  }

  let processed = 0
  for (let i = 0; i < images.length; i++) {
    const [ref, s] = images[i]
    progress(5 + Math.round((i / Math.max(1, images.length)) * 75), `Optimizing image ${i + 1} of ${images.length}`)
    await yieldLoop()
    const key = ref.toString()
    const d = s.dict
    if (maskRefs.has(key)) continue
    if (d.lookup(N('ImageMask')) !== undefined && String(d.lookup(N('ImageMask'))) === 'true') continue
    if (d.lookup(N('Mask')) instanceof PDFArray) continue // color-key masking would break with JPEG
    if (s.contents.length < 8 * 1024) continue

    let dec: Decoded | null = null
    try { dec = decodeImage(doc, s) } catch { dec = null }
    if (!dec) continue
    const w = num(d, 'Width')!
    const h = num(d, 'Height')!

    // Effective resolution: pixels per inch at the largest drawn size (fallback: page size).
    const drawnPt = drawn.get(key) || maxPagePt
    const maxPx = Math.max(w, h)
    const targetPx = Math.ceil((Math.min(drawnPt, maxPagePt * 1.5) / 72) * dpi)
    let scale = maxPx > targetPx * 1.1 ? targetPx / maxPx : 1

    // Keep soft mask dimensions in sync.
    const smaskRef = d.get(N('SMask'))
    const smask = smaskRef instanceof PDFRef ? ctx.lookup(smaskRef) : undefined
    let maskData: ReturnType<typeof decodeMask> = null
    if (scale < 1 && smask instanceof PDFRawStream) {
      maskData = decodeMask(doc, smask)
      if (!maskData) scale = 1
    }
    const nw = Math.max(1, Math.round(w * scale))
    const nh = Math.max(1, Math.round(h * scale))

    let img = dec.img
    if (scale < 1) img = img.resize({ width: nw, height: nh, quality: 'best' })
    if (gray && !dec.gray) img = toGray(img)
    const jpeg = img.toJPEG(quality)
    const wasJpeg = filterOf(d)?.[0] === 'DCTDecode'
    // Only replace when meaningfully smaller (or downsampled).
    if (jpeg.length >= s.contents.length * (scale < 1 ? 1 : wasJpeg ? 0.9 : 0.95)) continue

    const nd = d.clone(ctx)
    nd.set(N('Filter'), N('DCTDecode'))
    nd.delete(N('DecodeParms'))
    nd.set(N('Width'), PDFNumber.of(nw))
    nd.set(N('Height'), PDFNumber.of(nh))
    nd.set(N('BitsPerComponent'), PDFNumber.of(8))
    nd.set(N('ColorSpace'), N('DeviceRGB'))
    nd.set(N('Length'), PDFNumber.of(jpeg.length))
    nd.delete(N('Intent'))
    ctx.assign(ref, PDFRawStream.of(nd, new Uint8Array(jpeg)))

    if (maskData && smaskRef instanceof PDFRef && smask instanceof PDFRawStream) {
      const g = resizeGray(maskData, nw, nh)
      const z = deflateSync(g, { level: 9 })
      const md = smask.dict.clone(ctx)
      md.set(N('Filter'), N('FlateDecode'))
      md.delete(N('DecodeParms'))
      md.set(N('Width'), PDFNumber.of(nw))
      md.set(N('Height'), PDFNumber.of(nh))
      md.set(N('BitsPerComponent'), PDFNumber.of(8))
      md.set(N('ColorSpace'), N('DeviceGray'))
      md.set(N('Length'), PDFNumber.of(z.length))
      ctx.assign(smaskRef, PDFRawStream.of(md, new Uint8Array(z)))
    }
    processed++
  }
  return processed
}

export const QPDF_OPTIMIZE = [
  '--object-streams=generate', '--compress-streams=y', '--recompress-flate',
  '--compression-level=9', '--remove-unreferenced-resources=yes'
]

export async function compressPdf(input: Uint8Array, opts: CompressOptions, progress: Progress = () => {}): Promise<CompressResult> {
  const before = input.length
  progress(2, 'Reading PDF')
  let doc: PDFDocument
  try {
    doc = await PDFDocument.load(input, { updateMetadata: false })
  } catch {
    throw new Error('This file is not a valid PDF or is damaged. Try the Repair PDF tool first.')
  }
  if (doc.isEncrypted) throw new Error('This PDF is password-protected. Unlock it first with the Unlock PDF tool.')

  const imagesProcessed = await recompressImages(doc, opts, progress)
  progress(82, 'Cleaning up')
  stripExtras(doc, !!opts.removeAttachments)
  sweepUnreachable(doc)
  const rebuilt = await doc.save({ useObjectStreams: true, updateFieldAppearances: false })
  await yieldLoop()

  const candidates: Uint8Array[] = [input, rebuilt]
  const extra = opts.linearize ? ['--linearize'] : []
  progress(88, 'Final optimization')
  try {
    candidates.push((await qpdfTransform(rebuilt, (i, o) => [...QPDF_OPTIMIZE, ...extra, '--', i, o])).data)
  } catch { /* qpdf missing or failed: keep pdf-lib result */ }
  if (!imagesProcessed) {
    // Image pass didn't help; qpdf on the untouched original sometimes beats the pdf-lib rewrite.
    try { candidates.push((await qpdfTransform(input, (i, o) => [...QPDF_OPTIMIZE, ...extra, '--', i, o])).data) } catch { /* ignore */ }
  }
  // When web optimization was requested, prefer the (linearized) qpdf outputs if we have any.
  const pool = opts.linearize && candidates.length > 2 ? candidates.slice(2) : candidates
  let best = pool[0]
  for (const c of pool) if (c.length < best.length) best = c
  progress(100, 'Done')
  return { data: best, before, after: best.length, imagesProcessed: best === input ? 0 : imagesProcessed }
}
