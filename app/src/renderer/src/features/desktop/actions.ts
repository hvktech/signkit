// Quick actions run from the desktop radial. Outputs are written next to the source file;
// originals are never changed, so "Undo" just moves the new file to the Recycle Bin.
import { PDFDocument, degrees } from 'pdf-lib'
import { loadView, closeView, toPngBytes, isJpg, isPng, tick } from '../tools/lib'
import { pageToImage, stripExt } from '@/lib/pdf'

export type ActionId = 'esign' | 'topdf' | 'png' | 'jpg' | 'webp' | 'compress' | 'merge' | 'ocr' | 'rotate' | 'protect'
export type Kind = 'pdf' | 'image' | 'office' | 'other'
export interface DroppedFile { path: string; name: string; data: Uint8Array; kind: Kind }
export interface ActionDef { id: ActionId; label: string; hint: string; accepts: Kind[]; min?: number }

export const ACTIONS: ActionDef[] = [
  { id: 'esign', label: 'E-SIGN', hint: 'Send for signature', accepts: ['pdf', 'image', 'office'] },
  { id: 'topdf', label: 'PDF', hint: 'Convert to PDF', accepts: ['image', 'office'] },
  { id: 'png', label: 'PNG', hint: 'Lossless, transparency', accepts: ['image', 'pdf'] },
  { id: 'jpg', label: 'JPG', hint: 'Small photos', accepts: ['image', 'pdf'] },
  { id: 'webp', label: 'WEBP', hint: 'Modern web image', accepts: ['image', 'pdf'] },
  { id: 'compress', label: 'COMPRESS', hint: 'Make the PDF smaller', accepts: ['pdf'] },
  { id: 'merge', label: 'MERGE', hint: 'Combine PDFs into one', accepts: ['pdf'], min: 2 },
  { id: 'ocr', label: 'OCR', hint: 'Make text searchable', accepts: ['pdf'] },
  { id: 'rotate', label: 'ROTATE', hint: 'Turn pages 90° right', accepts: ['pdf'] },
  { id: 'protect', label: 'PROTECT', hint: 'Lock with a password', accepts: ['pdf'] }
]

const OFFICE = /\.(docx?|xlsx?|pptx?|odt|ods|odp|rtf|txt|csv)$/i
const IMAGE = /\.(png|jpe?g|webp|gif|bmp|avif|ico|tiff?)$/i
export function kindOf(name: string, mime = ''): Kind {
  if (/\.pdf$/i.test(name) || mime === 'application/pdf') return 'pdf'
  if (IMAGE.test(name) || mime.startsWith('image/')) return 'image'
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
async function encodeImage(data: Uint8Array, type: string, quality = 0.88): Promise<Uint8Array> {
  const bmp = await createImageBitmap(new Blob([data as BlobPart]))
  const c = document.createElement('canvas')
  c.width = bmp.width; c.height = bmp.height
  const ctx = c.getContext('2d')!
  if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height) }
  ctx.drawImage(bmp, 0, 0)
  bmp.close()
  const blob: Blob = await new Promise((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error('This image format can’t be converted'))), type, quality))
  return new Uint8Array(await blob.arrayBuffer())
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
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }

export async function runAction(id: ActionId, files: DroppedFile[], progress: Progress, password?: string): Promise<Result> {
  const first = files[0]
  const many = files.length > 1 ? ` · ${files.length} files` : ''
  switch (id) {
    case 'topdf': {
      const paths: string[] = []
      for (const f of files) { progress(f.name); paths.push(await write(f.path, `${stripExt(f.name)}.pdf`, await asPdf(f))) }
      return { title: 'Converted to PDF', sub: `${files.map((f) => f.name).join(', ')}`, paths }
    }
    case 'png': case 'jpg': case 'webp': {
      const type = MIME[id], paths: string[] = []
      for (const f of files) {
        if (f.kind === 'pdf') {
          const view = await loadView(f.data, f.name)
          try {
            for (let i = 1; i <= view.numPages; i++) {
              progress(`${f.name} · page ${i} of ${view.numPages}`)
              const img = await pageToImage(view, i, 150, id === 'jpg' ? 'image/jpeg' : 'image/png', 0.88)
              const bytes = id === 'webp' ? await encodeImage(img.bytes, type) : img.bytes
              const suffix = view.numPages > 1 ? `_p${i}` : ''
              paths.push(await write(f.path, `${stripExt(f.name)}${suffix}.${id}`, bytes))
              await tick()
            }
          } finally { closeView(view) }
        } else {
          progress(f.name)
          paths.push(await write(f.path, `${stripExt(f.name)}.${id}`, await encodeImage(f.data, type)))
        }
      }
      return { title: `Converted to ${id.toUpperCase()}`, sub: `${paths.length} file${paths.length === 1 ? '' : 's'} saved next to the original${many}`, paths }
    }
    case 'compress': {
      const paths: string[] = []
      let before = 0, after = 0
      for (const f of files) {
        progress(f.name)
        const r = await api.invoke<{ data: Uint8Array; before: number; after: number }>('pdf:compress', { data: f.data, preset: 'recommended' })
        before += r.before; after += r.after
        paths.push(await write(f.path, `${stripExt(f.name)}_compressed.pdf`, u8(r.data)))
      }
      const pct = before ? Math.max(0, Math.round((1 - after / before) * 100)) : 0
      return { title: 'Compressed', sub: `${fmt(before)} → ${fmt(after)}${many}`, paths, badge: pct ? `${pct}% smaller` : 'Already small' }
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
    case 'rotate': {
      const paths: string[] = []
      for (const f of files) {
        progress(f.name)
        const doc = await PDFDocument.load(f.data, { ignoreEncryption: true })
        for (const p of doc.getPages()) p.setRotation(degrees((p.getRotation().angle + 90) % 360))
        paths.push(await write(f.path, `${stripExt(f.name)}_rotated.pdf`, await doc.save()))
      }
      return { title: 'Rotated 90°', sub: files.map((f) => f.name).join(', '), paths }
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
      return { title: 'Text is now searchable', sub: files.map((f) => f.name).join(', '), paths }
    }
    case 'esign':
      throw new Error('handled by the overlay')
  }
}
