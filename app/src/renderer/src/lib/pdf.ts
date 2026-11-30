// PDF.js helpers (rendering + thumbnails). Runs entirely in the renderer.
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export type PdfDoc = pdfjs.PDFDocumentProxy

export async function loadPdf(data: Uint8Array, password?: string): Promise<PdfDoc> {
  // PDF.js transfers the buffer, so always hand it a copy.
  return pdfjs.getDocument({ data: data.slice(), password }).promise
}

/** Render one page (1-based) to a canvas at a given CSS width. */
export async function renderPage(doc: PdfDoc, pageNo: number, canvas: HTMLCanvasElement, cssWidth: number, rotation = 0): Promise<{ scale: number; width: number; height: number }> {
  const page = await doc.getPage(pageNo)
  const base = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 })
  const scale = cssWidth / base.width
  const dpr = window.devicePixelRatio || 1
  const vp = page.getViewport({ scale: scale * dpr, rotation: (page.rotate + rotation) % 360 })
  canvas.width = vp.width
  canvas.height = vp.height
  canvas.style.width = `${cssWidth}px`
  canvas.style.height = `${vp.height / dpr}px`
  await page.render({ canvas, viewport: vp }).promise
  return { scale, width: base.width, height: base.height }
}

/** Render a page to a data URL thumbnail. */
export async function thumbnail(doc: PdfDoc, pageNo: number, width = 160, rotation = 0): Promise<string> {
  const c = document.createElement('canvas')
  await renderPage(doc, pageNo, c, width, rotation)
  return c.toDataURL('image/jpeg', 0.8)
}

/** Render a page to JPEG bytes at given DPI (used by raster compression and PDF→image). */
export async function pageToImage(doc: PdfDoc, pageNo: number, dpi: number, type: 'image/jpeg' | 'image/png', quality = 0.8): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const page = await doc.getPage(pageNo)
  const vp = page.getViewport({ scale: dpi / 72 })
  const c = document.createElement('canvas')
  c.width = Math.ceil(vp.width)
  c.height = Math.ceil(vp.height)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  await page.render({ canvas: c, viewport: vp }).promise
  const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), type, quality))
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: page.view[2] - page.view[0], height: page.view[3] - page.view[1] }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}

export function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, '')
}
