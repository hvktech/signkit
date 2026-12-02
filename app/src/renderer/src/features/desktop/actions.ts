// Quick actions run from the desktop radial. Outputs are written next to the source file;
// originals are never changed, so "Undo" just moves the new file to the Recycle Bin.
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib'
import { loadView, closeView, toPngBytes, isJpg, isPng, tick } from '../tools/lib'
import { pageToImage, stripExt } from '@/lib/pdf'

export type ActionId =
  | 'esign' | 'sign' | 'topdf' | 'png' | 'jpg' | 'webp' | 'resize' | 'crop'
  | 'compress' | 'merge' | 'split' | 'ocr' | 'rotate' | 'protect' | 'stamp'
  | 'cutout' | 'edit' | 'icon' | 'audio' | 'tune' | 'video' | 'gif' | 'mute' | 'frames' | 'slideshow'
export type Kind = 'pdf' | 'image' | 'office' | 'audio' | 'video' | 'other'
export interface DroppedFile { path: string; name: string; data: Uint8Array; kind: Kind }
/** A second-ring choice for a slice. The first option is the default when dropping on the slice itself. */
export interface ActionOption { id: string; label: string; hint: string }
export interface ActionDef {
  id: ActionId; label: string; hint: string; accepts: Kind[]; min?: number; options?: ActionOption[]
  /** Different choices depending on what was dropped (e.g. Compress for PDFs vs videos). */
  optionsFor?: Partial<Record<Kind, ActionOption[]>>
  /** Hint per file kind. */
  hintFor?: Partial<Record<Kind, string>>
}

const IMG_QUALITY: ActionOption[] = [
  { id: 'best', label: 'BEST', hint: 'Highest quality (95%)' },
  { id: 'balanced', label: 'BALANCED', hint: 'Good quality, smaller (85%)' },
  { id: 'small', label: 'SMALL', hint: 'Smallest file (70%)' }
]
const PDF_DPI: ActionOption[] = [
  { id: 'auto', label: 'AUTO', hint: 'Sharp: 300 DPI or the photos’ own resolution' },
  { id: '150', label: '150 DPI', hint: 'Screen / email' },
  { id: '300', label: '300 DPI', hint: 'Print quality' },
  { id: '600', label: '600 DPI', hint: 'Archive / fine detail' }
]

export const ACTIONS: ActionDef[] = [
  { id: 'esign', label: 'E-SIGN', hint: 'Send for signature', accepts: ['pdf', 'image', 'office'] },
  { id: 'sign', label: 'SIGN', hint: 'Sign it myself', accepts: ['pdf', 'image', 'office'] },
  { id: 'topdf', label: 'PDF', hint: 'Convert to PDF', accepts: ['image', 'office'] },
  { id: 'png', label: 'PNG', hint: 'Lossless, transparency', accepts: ['image', 'pdf'], options: PDF_DPI },
  { id: 'jpg', label: 'JPG', hint: 'Small photos', accepts: ['image', 'pdf'], options: IMG_QUALITY },
  { id: 'webp', label: 'WEBP', hint: 'Modern web image', accepts: ['image', 'pdf'], options: IMG_QUALITY },
  {
    id: 'resize', label: 'RESIZE', hint: 'Make the image smaller', accepts: ['image'], options: [
      { id: '50', label: '50%', hint: 'Half the width and height' },
      { id: '25', label: '25%', hint: 'Quarter size' },
      { id: '1080', label: '1080p', hint: 'Longest side 1920 px' },
      { id: '4k', label: '4K', hint: 'Longest side 3840 px' }
    ]
  },
  {
    id: 'crop', label: 'CROP', hint: 'Crop to a shape', accepts: ['image'], options: [
      { id: '1:1', label: '1:1', hint: 'Square, centred' },
      { id: '4:3', label: '4:3', hint: 'Classic photo' },
      { id: '16:9', label: '16:9', hint: 'Widescreen' },
      { id: '9:16', label: '9:16', hint: 'Phone / story' }
    ]
  },
  {
    id: 'compress', label: 'COMPRESS', hint: 'Make the file smaller', accepts: ['pdf', 'image', 'video'],
    hintFor: { pdf: 'Make the PDF smaller', image: 'Shrink to a file size', video: 'Make the video smaller' },
    optionsFor: {
      image: [
        { id: '500kb', label: '< 500 KB', hint: 'Under 500 KB' }, { id: '200kb', label: '< 200 KB', hint: 'Under 200 KB' },
        { id: '1mb', label: '< 1 MB', hint: 'Under 1 MB' }, { id: '2mb', label: '< 2 MB', hint: 'Under 2 MB' }
      ],
      video: [
        { id: '720', label: '720p', hint: 'HD, good for sharing' }, { id: '1080', label: '1080p', hint: 'Full HD, smaller file' },
        { id: '480', label: '480p', hint: 'Small, for chat apps' }, { id: 'small', label: 'TINY', hint: 'Smallest possible' }
      ]
    },
    options: [
      { id: 'recommended', label: 'BALANCED', hint: 'Smaller, still sharp' },
      { id: 'light', label: 'LIGHT', hint: 'Best quality, gentle' },
      { id: 'strong', label: 'STRONG', hint: 'Much smaller, softer photos' },
      { id: '1mb', label: '< 1 MB', hint: 'Shrink until under 1 MB' }
    ]
  },
  { id: 'merge', label: 'MERGE', hint: 'Combine PDFs into one', accepts: ['pdf'], min: 2 },
  {
    id: 'split', label: 'SPLIT', hint: 'One PDF per page', accepts: ['pdf'], options: [
      { id: 'each', label: 'EACH PAGE', hint: 'One file per page' },
      { id: '2', label: 'EVERY 2', hint: 'One file per 2 pages' },
      { id: 'first', label: 'PAGE 1', hint: 'Extract the first page' }
    ]
  },
  { id: 'ocr', label: 'OCR', hint: 'Make text searchable', accepts: ['pdf'] },
  {
    id: 'rotate', label: 'ROTATE', hint: 'Turn 90° right', accepts: ['pdf', 'image', 'video'], options: [
      { id: '90', label: '↻ 90°', hint: 'Turn right' },
      { id: '270', label: '↺ 90°', hint: 'Turn left' },
      { id: '180', label: '180°', hint: 'Upside down' }
    ]
  },
  { id: 'protect', label: 'PROTECT', hint: 'Lock with a password', accepts: ['pdf'] },
  {
    id: 'stamp', label: 'STAMP', hint: 'Add page numbers', accepts: ['pdf'], options: [
      { id: 'numbers', label: '1 2 3', hint: 'Page numbers at the bottom' },
      { id: 'confidential', label: 'CONFID.', hint: 'CONFIDENTIAL watermark' },
      { id: 'draft', label: 'DRAFT', hint: 'DRAFT watermark' },
      { id: 'date', label: 'DATE', hint: 'Today’s date, top right' }
    ]
  }
]
ACTIONS.push(
  { id: 'cutout', label: 'CUTOUT', hint: 'Remove the background (on this PC)', accepts: ['image'] },
  {
    id: 'edit', label: 'EDIT', hint: 'Black & white', accepts: ['image'], options: [
      { id: 'gray', label: 'B & W', hint: 'Black & white' },
      { id: 'fliph', label: 'FLIP ↔', hint: 'Mirror left–right' },
      { id: 'flipv', label: 'FLIP ↕', hint: 'Mirror top–bottom' },
      { id: 'clean', label: 'CLEAN', hint: 'Remove location & camera data' }
    ]
  },
  { id: 'icon', label: 'ICON', hint: 'Windows icon (.ico, 16–256 px)', accepts: ['image'] },
  {
    id: 'audio', label: 'AUDIO', hint: 'Save as MP3', accepts: ['audio', 'video'], hintFor: { video: 'Extract the sound as MP3' }, options: [
      { id: 'mp3', label: 'MP3', hint: 'Plays everywhere' }, { id: 'm4a', label: 'M4A', hint: 'Apple / AAC' },
      { id: 'wav', label: 'WAV', hint: 'Uncompressed' }, { id: 'ogg', label: 'OGG', hint: 'Open format' }, { id: 'flac', label: 'FLAC', hint: 'Lossless' }
    ]
  },
  {
    id: 'tune', label: 'TUNE', hint: 'Even out the volume', accepts: ['audio', 'video'], options: [
      { id: 'normalize', label: 'LOUDNESS', hint: 'Even out the volume' }, { id: 'trim', label: 'TRIM', hint: 'Cut silence at start and end' },
      { id: 'fast', label: '1.25×', hint: 'Speed up' }, { id: 'slow', label: '0.8×', hint: 'Slow down' }
    ]
  },
  {
    id: 'video', label: 'VIDEO', hint: 'Convert to MP4', accepts: ['video'], options: [
      { id: 'mp4', label: 'MP4', hint: 'Plays everywhere (H.264)' }, { id: 'webm', label: 'WEBM', hint: 'Web video (VP9)' }
    ]
  },
  {
    id: 'gif', label: 'GIF', hint: 'Animated GIF, 480 px', accepts: ['video'], options: [
      { id: 'std', label: '480 px', hint: '12 fps, balanced' }, { id: 'small', label: '320 px', hint: '10 fps, small file' }, { id: 'hd', label: '720 px', hint: '15 fps, sharp' }
    ]
  },
  { id: 'mute', label: 'MUTE', hint: 'Remove the sound', accepts: ['video'] },
  {
    id: 'frames', label: 'FRAMES', hint: 'Save a thumbnail', accepts: ['video'], options: [
      { id: 'thumb', label: 'THUMB', hint: 'One thumbnail image' }, { id: '1', label: 'EVERY 1s', hint: 'A picture every second' },
      { id: '5', label: 'EVERY 5s', hint: 'A picture every 5 seconds' }, { id: '10', label: 'EVERY 10s', hint: 'A picture every 10 seconds' }
    ]
  },
  {
    id: 'slideshow', label: 'SLIDES', hint: 'Make a video from images', accepts: ['image'], min: 2, options: [
      { id: '3', label: '3 s', hint: '3 seconds per image' }, { id: '2', label: '2 s', hint: '2 seconds per image' }, { id: '5', label: '5 s', hint: '5 seconds per image' }
    ]
  }
)
export const DEFAULT_SLICES: ActionId[] = ['esign', 'sign', 'topdf', 'png', 'jpg', 'resize', 'compress', 'merge', 'split', 'ocr', 'rotate', 'protect', 'cutout', 'audio', 'video', 'gif']

/** One kind when everything dropped is the same kind. */
const single = (kinds: Kind[]): Kind | undefined => (kinds.length && kinds.every((k) => k === kinds[0]) ? kinds[0] : undefined)
/** The second-ring choices for this action and what is being dragged. */
export function optionsOf(a: ActionDef, kinds: Kind[]): ActionOption[] | undefined {
  const k = single(kinds)
  return (k && a.optionsFor?.[k]) || a.options
}
export function hintOf(a: ActionDef, kinds: Kind[]): string {
  const k = single(kinds)
  return (k && a.hintFor?.[k]) || a.hint
}
export const actionById = (id: string): ActionDef | undefined => ACTIONS.find((a) => a.id === id)

const OFFICE = /\.(docx?|xlsx?|pptx?|odt|ods|odp|rtf|txt|csv)$/i
const IMAGE = /\.(png|jpe?g|webp|gif|bmp|avif|ico|tiff?|heic)$/i
const AUDIO = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|wma)$/i
const VIDEO = /\.(mp4|m4v|mov|mkv|webm|avi|wmv|flv|3gp|mpe?g|ts)$/i
export function kindOf(name: string, mime = ''): Kind {
  if (/\.pdf$/i.test(name) || mime === 'application/pdf') return 'pdf'
  if (IMAGE.test(name) || mime.startsWith('image/')) return 'image'
  if (AUDIO.test(name) || mime.startsWith('audio/')) return 'audio'
  if (VIDEO.test(name) || mime.startsWith('video/')) return 'video'
  if (OFFICE.test(name) || /officedocument|msword|ms-excel|ms-powerpoint|opendocument|text\/(plain|csv)|rtf/.test(mime)) return 'office'
  return 'other'
}
/** Which actions apply to these files (unknown kinds = allow, so the menu works while dragging). */
export function enabled(a: ActionDef, kinds: Kind[]): boolean {
  if (!kinds.length) return true
  if ((a.min ?? 1) > kinds.length) return false
  return kinds.every((k) => a.accepts.includes(k))
}

// ---- helpers ----
const api = window.api
const u8 = (v: unknown): Uint8Array => (v instanceof Uint8Array ? v : new Uint8Array(v as ArrayBuffer))
async function write(source: string, name: string, data: Uint8Array): Promise<string> {
  return api.invoke<string>('quick:write', { source, name, data })
}
const QUALITY: Record<string, number> = { best: 0.95, balanced: 0.85, small: 0.7 }
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }
const extOf = (name: string): string => (name.split('.').pop() ?? '').toLowerCase()
/** Keep the source format when it can be written back (else PNG). */
const sameType = (name: string): { ext: string; type: string } => {
  const e = extOf(name)
  return MIME[e] ? { ext: e === 'jpeg' ? 'jpg' : e, type: MIME[e] } : { ext: 'png', type: 'image/png' }
}

async function canvasOut(c: HTMLCanvasElement, type: string, quality: number): Promise<Uint8Array> {
  const blob: Blob = await new Promise((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error('This image format can’t be converted'))), type, quality))
  return new Uint8Array(await blob.arrayBuffer())
}
/** Draw an image (or part of it) onto a canvas of the given size, with high-quality scaling. */
async function transform(data: Uint8Array, type: string, quality: number,
  box?: { sx: number; sy: number; sw: number; sh: number }, size?: (w: number, h: number) => [number, number]): Promise<{ bytes: Uint8Array; w: number; h: number; ow: number; oh: number }> {
  const bmp = await createImageBitmap(new Blob([data as BlobPart]))
  const src = box ?? { sx: 0, sy: 0, sw: bmp.width, sh: bmp.height }
  const [w, h] = size ? size(src.sw, src.sh) : [src.sw, src.sh]
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h))
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height) }
  ctx.drawImage(bmp, src.sx, src.sy, src.sw, src.sh, 0, 0, c.width, c.height)
  const ow = bmp.width, oh = bmp.height
  bmp.close()
  return { bytes: await canvasOut(c, type, quality), w: c.width, h: c.height, ow, oh }
}

/** Render DPI that keeps a page sharp: 300 minimum, higher (up to 600) when it holds
 *  high-resolution photos or scans, capped so one page stays under ~60 megapixels. */
async function pageDpi(view: Awaited<ReturnType<typeof loadView>>, pageNo: number, wanted?: number): Promise<number> {
  const page = await view.getPage(pageNo)
  const [x0, y0, x1, y1] = page.view
  const wIn = (x1 - x0) / 72, hIn = (y1 - y0) / 72
  let dpi = wanted ?? 300
  if (!wanted) {
    try {
      const { OPS } = await import('pdfjs-dist')
      const ops = await page.getOperatorList()
      ops.fnArray.forEach((fn, k) => {
        if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
          const a = ops.argsArray[k] as unknown[]
          const w = typeof a[1] === 'number' ? a[1] : (a[0] as { width?: number })?.width ?? 0
          if (w) dpi = Math.max(dpi, w / wIn)
        }
      })
    } catch { /* keep 300 */ }
    dpi = Math.min(dpi, 600)
  }
  const maxPx = 60e6
  if (wIn * hIn * dpi * dpi > maxPx) dpi = Math.sqrt(maxPx / (wIn * hIn))
  return Math.round(dpi)
}

async function imageToPdf(data: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const img = isJpg(data) ? await doc.embedJpg(data) : await doc.embedPng(isPng(data) ? data : await toPngBytes(data))
  const page = doc.addPage([img.width * 0.75, img.height * 0.75])
  page.drawImage(img, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() })
  return doc.save()
}
/** Any supported file as PDF bytes. */
export async function asPdf(f: DroppedFile): Promise<Uint8Array> {
  if (f.kind === 'pdf') return f.data
  if (f.kind === 'image') return imageToPdf(f.data)
  if (f.kind === 'office') return u8((await api.invoke<{ data: Uint8Array }>('convert:officeToPdf', { name: f.name, data: f.data })).data)
  throw new Error(`${f.name} can’t be turned into a PDF`)
}

export interface Result { title: string; sub: string; paths: string[]; badge?: string }
type Progress = (sub: string) => void
const fmt = (n: number): string => (n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(2)} MB`)
const names = (files: DroppedFile[]): string => files.map((f) => f.name).join(', ')

export async function runAction(id: ActionId, files: DroppedFile[], progress: Progress, password?: string, option?: string): Promise<Result> {
  const first = files[0]
  const many = files.length > 1 ? ` · ${files.length} files` : ''
  const kinds = files.map((f) => f.kind)
  const opt = option ?? optionsOf(actionById(id)!, kinds)?.[0]?.id
  const k = kinds[0]
  // Music / video (bundled FFmpeg in the main process)
  const media = (op: string): Promise<Result> => runMedia(op, opt, files, progress)
  if (id === 'audio' || id === 'tune' || id === 'video' || id === 'gif' || id === 'mute' || id === 'frames') return media(id)
  if (id === 'slideshow') return media('slideshow')
  if (id === 'compress' && k === 'video') return media('shrink')
  if (id === 'rotate' && k === 'video') return media('vrotate')
  // Image extras (on this PC, canvas + ONNX)
  if (id === 'compress' && k === 'image') return shrinkImages(files, opt ?? '500kb', progress)
  if (id === 'rotate' && k === 'image') return editImages(files, `rot${opt ?? '90'}`, progress)
  if (id === 'edit') return editImages(files, opt ?? 'gray', progress)
  if (id === 'icon') return makeIcons(files, progress)
  if (id === 'cutout') return cutoutImages(files, progress)
  switch (id) {
    case 'topdf': {
      const paths: string[] = []
      for (const f of files) { progress(f.name); paths.push(await write(f.path, `${stripExt(f.name)}.pdf`, await asPdf(f))) }
      return { title: 'Converted to PDF', sub: names(files), paths }
    }
    case 'png': case 'jpg': case 'webp': {
      const type = MIME[id], paths: string[] = []
      const q = id === 'png' ? 1 : QUALITY[opt ?? 'best'] ?? 0.95
      const fixedDpi = id === 'png' && opt && opt !== 'auto' ? Number(opt) : undefined
      let px = ''
      for (const f of files) {
        if (f.kind === 'pdf') {
          const view = await loadView(f.data, f.name)
          try {
            for (let i = 1; i <= view.numPages; i++) {
              progress(`${f.name} · page ${i} of ${view.numPages}`)
              const dpi = await pageDpi(view, i, fixedDpi)
              const img = await pageToImage(view, i, dpi, id === 'jpg' ? 'image/jpeg' : 'image/png', q)
              const bytes = id === 'webp' ? (await transform(img.bytes, type, q)).bytes : img.bytes
              px = `${dpi} DPI`
              paths.push(await write(f.path, `${stripExt(f.name)}${view.numPages > 1 ? `_p${i}` : ''}.${id}`, bytes))
              await tick()
            }
          } finally { closeView(view) }
        } else {
          progress(f.name)
          const r = await transform(f.data, type, q)
          px = `${r.w}×${r.h}`
          paths.push(await write(f.path, `${stripExt(f.name)}.${id}`, r.bytes))
        }
      }
      const qLabel = id === 'png' ? 'lossless' : `quality ${Math.round(q * 100)}`
      return { title: `Converted to ${id.toUpperCase()}`, sub: `${px} · ${qLabel}${many}`, paths }
    }
    case 'resize': {
      const paths: string[] = []
      let sub = ''
      for (const f of files) {
        progress(f.name)
        const { ext, type } = sameType(f.name)
        const r = await transform(f.data, type, 0.92, undefined, (w, h) => {
          if (opt === '25' || opt === '50') { const k = Number(opt) / 100; return [w * k, h * k] }
          const edge = opt === '4k' ? 3840 : 1920
          const k = Math.min(1, edge / Math.max(w, h))
          return [w * k, h * k]
        })
        sub = `${r.ow}×${r.oh} → ${r.w}×${r.h}`
        paths.push(await write(f.path, `${stripExt(f.name)} ${r.w}x${r.h}.${ext}`, r.bytes))
      }
      return { title: 'Resized', sub: sub + many, paths }
    }
    case 'crop': {
      const [aw, ah] = (opt ?? '1:1').split(':').map(Number)
      const paths: string[] = []
      let sub = ''
      for (const f of files) {
        progress(f.name)
        const { ext, type } = sameType(f.name)
        const bmp = await createImageBitmap(new Blob([f.data as BlobPart]))
        const W = bmp.width, H = bmp.height
        bmp.close()
        const target = aw / ah
        const box = W / H > target
          ? { sw: Math.round(H * target), sh: H, sx: Math.round((W - H * target) / 2), sy: 0 }
          : { sw: W, sh: Math.round(W / target), sx: 0, sy: Math.round((H - W / target) / 2) }
        const r = await transform(f.data, type, 0.95, box)
        sub = `${W}×${H} → ${r.w}×${r.h} (${opt})`
        paths.push(await write(f.path, `${stripExt(f.name)}_${(opt ?? '1:1').replace(':', 'x')}.${ext}`, r.bytes))
      }
      return { title: 'Cropped', sub: sub + many, paths }
    }
    case 'compress': {
      const paths: string[] = []
      let before = 0, after = 0
      for (const f of files) {
        const tries = opt === '1mb' ? ['recommended', 'strong', 'extreme'] : [opt ?? 'recommended']
        let best: { data: Uint8Array; before: number; after: number } | null = null
        for (const preset of tries) {
          progress(`${f.name} · ${preset}`)
          const r = await api.invoke<{ data: Uint8Array; before: number; after: number }>('pdf:compress', { data: f.data, preset })
          if (!best || r.after < best.after) best = r
          if (opt !== '1mb' || r.after < 1024 * 1024) break
        }
        before += best!.before; after += best!.after
        paths.push(await write(f.path, `${stripExt(f.name)}_compressed.pdf`, u8(best!.data)))
      }
      const pct = before ? Math.max(0, Math.round((1 - after / before) * 100)) : 0
      const miss = opt === '1mb' && after >= 1024 * 1024 * files.length ? ' · couldn’t reach 1 MB' : ''
      return { title: 'Compressed', sub: `${fmt(before)} → ${fmt(after)}${many}${miss}`, paths, badge: pct ? `${pct}% smaller` : 'Already small' }
    }
    case 'merge': {
      const out = await PDFDocument.create()
      for (const f of files) {
        progress(`Adding ${f.name}`)
        const src = await PDFDocument.load(f.data, { ignoreEncryption: true })
        for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p)
      }
      const path = await write(first.path, `${stripExt(first.name)}_merged.pdf`, await out.save())
      return { title: 'Merged', sub: `${files.length} PDFs · ${out.getPageCount()} pages`, paths: [path] }
    }
    case 'split': {
      const paths: string[] = []
      for (const f of files) {
        const src = await PDFDocument.load(f.data, { ignoreEncryption: true })
        const n = src.getPageCount()
        const groups: number[][] = opt === 'first' ? [[0]]
          : Array.from({ length: Math.ceil(n / (opt === '2' ? 2 : 1)) }, (_, g) => {
            const step = opt === '2' ? 2 : 1
            return Array.from({ length: Math.min(step, n - g * step) }, (_, k) => g * step + k)
          })
        for (const g of groups) {
          progress(`${f.name} · page ${g[0] + 1} of ${n}`)
          const out = await PDFDocument.create()
          for (const p of await out.copyPages(src, g)) out.addPage(p)
          const label = g.length === 1 ? `p${g[0] + 1}` : `p${g[0] + 1}-${g[g.length - 1] + 1}`
          paths.push(await write(f.path, `${stripExt(f.name)}_${label}.pdf`, await out.save()))
        }
      }
      return { title: 'Split', sub: `${paths.length} PDF${paths.length === 1 ? '' : 's'} created${many}`, paths }
    }
    case 'rotate': {
      const by = Number(opt ?? 90)
      const paths: string[] = []
      for (const f of files) {
        progress(f.name)
        const doc = await PDFDocument.load(f.data, { ignoreEncryption: true })
        for (const p of doc.getPages()) p.setRotation(degrees((p.getRotation().angle + by) % 360))
        paths.push(await write(f.path, `${stripExt(f.name)}_rotated.pdf`, await doc.save()))
      }
      return { title: `Rotated ${by === 270 ? '90° left' : by === 180 ? '180°' : '90° right'}`, sub: names(files), paths }
    }
    case 'stamp': {
      const paths: string[] = []
      for (const f of files) {
        progress(f.name)
        const doc = await PDFDocument.load(f.data, { ignoreEncryption: true })
        const font = await doc.embedFont(StandardFonts.HelveticaBold)
        const pages = doc.getPages()
        pages.forEach((p, i) => {
          const { width: w, height: h } = p.getSize()
          if (opt === 'numbers') {
            const t = `${i + 1} / ${pages.length}`
            p.drawText(t, { x: w / 2 - font.widthOfTextAtSize(t, 10) / 2, y: 22, size: 10, font, color: rgb(0.3, 0.3, 0.35) })
          } else if (opt === 'date') {
            const t = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
            p.drawText(t, { x: w - font.widthOfTextAtSize(t, 10) - 28, y: h - 28, size: 10, font, color: rgb(0.3, 0.3, 0.35) })
          } else {
            const t = opt === 'draft' ? 'DRAFT' : 'CONFIDENTIAL'
            const size = Math.min(w, h) / (t.length * 0.55)
            const tw = font.widthOfTextAtSize(t, size)
            const a = Math.atan2(h, w)
            p.drawText(t, {
              x: w / 2 - (tw / 2) * Math.cos(a) + (size / 3) * Math.sin(a), y: h / 2 - (tw / 2) * Math.sin(a) - (size / 3) * Math.cos(a),
              size, font, color: rgb(0.85, 0.2, 0.25), opacity: 0.18, rotate: degrees((a * 180) / Math.PI)
            })
          }
        })
        const suffix = opt === 'numbers' ? 'numbered' : opt === 'date' ? 'dated' : opt ?? 'stamped'
        paths.push(await write(f.path, `${stripExt(f.name)}_${suffix}.pdf`, await doc.save()))
      }
      const what = actionById('stamp')!.options!.find((o) => o.id === opt)?.hint ?? 'Stamped'
      return { title: 'Stamped', sub: `${what}${many}`, paths }
    }
    case 'protect': {
      if (!password) throw new Error('Enter a password')
      const paths: string[] = []
      for (const f of files) {
        progress(f.name)
        const data = await api.invoke<Uint8Array>('pdf:encrypt', { data: f.data, userPassword: password })
        paths.push(await write(f.path, `${stripExt(f.name)}_protected.pdf`, u8(data)))
      }
      return { title: 'Password protected', sub: 'AES-256 · opening needs the password', paths }
    }
    case 'ocr': {
      const paths: string[] = []
      await api.invoke('convert:ocrStart', {})
      try {
        for (const f of files) {
          const view = await loadView(f.data, f.name)
          const pages: { index: number; imgWidth: number; imgHeight: number; words: unknown[] }[] = []
          try {
            for (let i = 1; i <= view.numPages; i++) {
              progress(`${f.name} · reading page ${i} of ${view.numPages}`)
              const img = await pageToImage(view, i, 300, 'image/png')
              const r = await api.invoke<{ imgWidth: number; imgHeight: number; words: unknown[] }>('convert:ocrPage', { png: img.bytes })
              pages.push({ index: i - 1, ...r })
              await tick()
            }
          } finally { closeView(view) }
          const data = await api.invoke<Uint8Array>('convert:ocrBuild', { pdf: f.data, pages })
          paths.push(await write(f.path, `${stripExt(f.name)}_ocr.pdf`, u8(data)))
        }
      } finally { api.invoke('convert:ocrEnd').catch(() => {}) }
      return { title: 'Text is now searchable', sub: names(files), paths }
    }
    case 'esign': case 'sign':
      throw new Error('handled by the overlay')
  }
  throw new Error('This action isn’t available for these files')
}

// ---- Music & video (FFmpeg) ----
async function runMedia(op: string, option: string | undefined, files: DroppedFile[], progress: Progress): Promise<Result> {
  const label = files.length > 1 ? `${files.length} files` : files[0].name
  progress(label)
  const off = api.on('media:progress', (pct) => progress(`${label} · ${pct}%`))
  try {
    return await api.invoke<Result>('media:run', { op, option, sources: files.map((f) => f.path) })
  } finally { off() }
}

// ---- Image extras ----
async function bitmapOf(f: DroppedFile): Promise<ImageBitmap> {
  try { return await createImageBitmap(new Blob([f.data as BlobPart])) } catch { throw new Error(`${f.name} can’t be opened as an image`) }
}
function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'
  return [c, ctx]
}

async function editImages(files: DroppedFile[], op: string, progress: Progress): Promise<Result> {
  const paths: string[] = []
  const suffix: Record<string, string> = { gray: 'bw', fliph: 'flipped', flipv: 'flipped', clean: 'clean', rot90: 'rotated', rot270: 'rotated', rot180: 'rotated' }
  for (const f of files) {
    progress(f.name)
    const bmp = await bitmapOf(f)
    const turn = op === 'rot90' || op === 'rot270'
    const [c, ctx] = canvas(turn ? bmp.height : bmp.width, turn ? bmp.width : bmp.height)
    const { ext, type } = sameType(f.name)
    if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height) }
    ctx.translate(c.width / 2, c.height / 2)
    if (op === 'fliph') ctx.scale(-1, 1)
    if (op === 'flipv') ctx.scale(1, -1)
    if (op.startsWith('rot')) ctx.rotate((Number(op.slice(3)) * Math.PI) / 180)
    if (op === 'gray') ctx.filter = 'grayscale(1)'
    ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2)
    bmp.close()
    paths.push(await write(f.path, `${stripExt(f.name)}_${suffix[op] ?? 'edited'}.${ext}`, await canvasOut(c, type, 0.95)))
  }
  const titles: Record<string, string> = { gray: 'Black & white', fliph: 'Mirrored', flipv: 'Flipped', clean: 'Location & camera data removed', rot90: 'Rotated 90° right', rot270: 'Rotated 90° left', rot180: 'Rotated 180°' }
  return { title: titles[op] ?? 'Edited', sub: files.map((f) => f.name).join(', '), paths }
}

/** Re-encode until the image fits under a byte budget: lower JPEG/WebP quality first, then size. */
async function shrinkImages(files: DroppedFile[], opt: string, progress: Progress): Promise<Result> {
  const budget = ({ '200kb': 200, '500kb': 500, '1mb': 1024, '2mb': 2048 } as Record<string, number>)[opt] * 1024
  const paths: string[] = []
  let before = 0, after = 0
  for (const f of files) {
    progress(f.name)
    const bmp = await bitmapOf(f)
    const alpha = /\.(png|webp|gif)$/i.test(f.name)
    const type = alpha ? 'image/webp' : 'image/jpeg', ext = alpha ? 'webp' : 'jpg'
    let scale = 1, out: Uint8Array | null = null
    for (let round = 0; round < 12 && !out; round++) {
      const [c, ctx] = canvas(Math.max(1, Math.round(bmp.width * scale)), Math.max(1, Math.round(bmp.height * scale)))
      if (!alpha) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height) }
      ctx.drawImage(bmp, 0, 0, c.width, c.height)
      let lo = 0.45, hi = 0.95, best: Uint8Array | null = null
      for (let i = 0; i < 6; i++) {
        const q = (lo + hi) / 2, b = await canvasOut(c, type, q)
        if (b.length <= budget) { best = b; lo = q } else hi = q
      }
      if (best) out = best
      else scale *= 0.8
    }
    bmp.close()
    if (!out) throw new Error(`Couldn’t get ${f.name} that small`)
    before += f.data.length; after += out.length
    paths.push(await write(f.path, `${stripExt(f.name)}_small.${ext}`, out))
  }
  const pct = before ? Math.max(0, Math.round((1 - after / before) * 100)) : 0
  return { title: 'Image compressed', sub: `${fmt(before)} → ${fmt(after)}`, paths, badge: pct ? `${pct}% smaller` : undefined }
}

/** Windows .ico with PNG frames at 16, 24, 32, 48, 64, 128 and 256 px. */
async function makeIcons(files: DroppedFile[], progress: Progress): Promise<Result> {
  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const paths: string[] = []
  for (const f of files) {
    progress(f.name)
    const bmp = await bitmapOf(f)
    const side = Math.min(bmp.width, bmp.height)
    const frames: Uint8Array[] = []
    for (const s of sizes) {
      const [c, ctx] = canvas(s, s)
      ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, s, s)
      frames.push(await canvasOut(c, 'image/png', 1))
    }
    bmp.close()
    const head = 6 + 16 * frames.length
    const ico = new Uint8Array(head + frames.reduce((n, b) => n + b.length, 0))
    const v = new DataView(ico.buffer)
    v.setUint16(2, 1, true); v.setUint16(4, frames.length, true)
    let off = head
    frames.forEach((b, i) => {
      const e = 6 + 16 * i, s = sizes[i]
      ico[e] = s >= 256 ? 0 : s; ico[e + 1] = s >= 256 ? 0 : s
      v.setUint16(e + 4, 1, true); v.setUint16(e + 6, 32, true)
      v.setUint32(e + 8, b.length, true); v.setUint32(e + 12, off, true)
      ico.set(b, off); off += b.length
    })
    paths.push(await write(f.path, `${stripExt(f.name)}.ico`, ico))
  }
  return { title: 'Icon created', sub: `${sizes.length} sizes, 16–256 px`, paths }
}

/** Background removal with the bundled u2netp model (runs on this PC, nothing is uploaded). */
async function cutoutImages(files: DroppedFile[], progress: Progress): Promise<Result> {
  const paths: string[] = []
  const N = 320
  for (const f of files) {
    progress(`${f.name} · finding the subject`)
    const bmp = await bitmapOf(f)
    const [sc, sctx] = canvas(N, N)
    sctx.drawImage(bmp, 0, 0, N, N)
    const px = sctx.getImageData(0, 0, N, N).data
    const input = new Float32Array(3 * N * N)
    let max = 1
    for (let i = 0; i < N * N; i++) max = Math.max(max, px[i * 4], px[i * 4 + 1], px[i * 4 + 2])
    const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225]
    for (let i = 0; i < N * N; i++) for (let ch = 0; ch < 3; ch++) input[ch * N * N + i] = (px[i * 4 + ch] / max - mean[ch]) / std[ch]
    const mask = await api.invoke<Float32Array>('media:cutout', input)
    let lo = Infinity, hi = -Infinity
    for (const m of mask) { lo = Math.min(lo, m); hi = Math.max(hi, m) }
    const [mc, mctx] = canvas(N, N)
    const md = mctx.createImageData(N, N)
    for (let i = 0; i < N * N; i++) { const a = Math.round(((mask[i] - lo) / (hi - lo || 1)) * 255); md.data[i * 4 + 3] = a }
    mctx.putImageData(md, 0, 0)
    progress(`${f.name} · cutting out`)
    const [c, ctx] = canvas(bmp.width, bmp.height)
    ctx.drawImage(mc, 0, 0, bmp.width, bmp.height)       // soft mask, scaled up smoothly
    ctx.globalCompositeOperation = 'source-in'
    ctx.drawImage(bmp, 0, 0)
    bmp.close()
    paths.push(await write(f.path, `${stripExt(f.name)}_cutout.png`, await canvasOut(c, 'image/png', 1)))
  }
  return { title: 'Background removed', sub: `Transparent PNG · ${files.map((f) => f.name).join(', ')}`, paths }
}

// Exposed for the conversion quality checks (local only, no secrets).
;(window as unknown as { __skQuick?: unknown }).__skQuick = { runAction, kindOf }
