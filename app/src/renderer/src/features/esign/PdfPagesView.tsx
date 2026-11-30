// Renders every page of a PDF at fit width with an overlay layer per page.
// Overlay coordinates: screen px (top-left origin) <-> PDF user space (bottom-left origin).
import { useEffect, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { loadPdf, renderPage, type PdfDoc } from '@/lib/pdf'

export interface PageGeom {
  index: number
  scale: number
  view: number[] // [x0, y0, x1, y1] in PDF units
  widthPx: number
  heightPx: number
}

export function toScreen(g: PageGeom, r: { x: number; y: number; width: number; height: number }): { left: number; top: number; width: number; height: number } {
  return {
    left: (r.x - g.view[0]) * g.scale,
    top: (g.view[3] - r.y - r.height) * g.scale,
    width: r.width * g.scale,
    height: r.height * g.scale
  }
}

export function toPdf(g: PageGeom, px: number, py: number): { x: number; y: number } {
  return { x: g.view[0] + px / g.scale, y: g.view[3] - py / g.scale }
}

function Page({ doc, index, width, overlay, onClick, onDrop }: {
  doc: PdfDoc
  index: number
  width: number
  overlay?: (g: PageGeom) => ReactNode
  onClick?: (g: PageGeom, pt: { x: number; y: number }, e: MouseEvent) => void
  onDrop?: (g: PageGeom, pt: { x: number; y: number }, e: DragEvent) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [geom, setGeom] = useState<PageGeom | null>(null)
  const [visible, setVisible] = useState(index < 2)
  const wrap = useRef<HTMLDivElement>(null)
  const [placeholderH, setPlaceholderH] = useState(width * 1.294)

  useEffect(() => {
    let off = false
    doc.getPage(index + 1).then((p) => {
      if (off) return
      const v = p.view
      setPlaceholderH(((v[3] - v[1]) / (v[2] - v[0])) * width)
    })
    return () => { off = true }
  }, [doc, index, width])

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setVisible(true), { rootMargin: '800px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    if (!visible || !canvas.current || width <= 0) return
    let off = false
    ;(async () => {
      const p = await doc.getPage(index + 1)
      await renderPage(doc, index + 1, canvas.current!, width)
      if (off) return
      const view = p.view
      const scale = width / (view[2] - view[0])
      setGeom({ index, scale, view, widthPx: width, heightPx: (view[3] - view[1]) * scale })
    })().catch(() => {})
    return () => { off = true }
  }, [doc, index, width, visible])

  const pt = (e: { clientX: number; clientY: number }): { x: number; y: number } | null => {
    if (!geom || !wrap.current) return null
    const r = wrap.current.getBoundingClientRect()
    return toPdf(geom, e.clientX - r.left, e.clientY - r.top)
  }

  return (
    <div
      ref={wrap}
      data-page={index}
      className="relative mx-auto bg-white shadow-[0_1px_3px_rgba(0,0,0,.12),0_8px_24px_-12px_rgba(0,0,0,.2)] ring-1 ring-black/5"
      style={{ width, height: geom?.heightPx ?? placeholderH }}
      onClick={(e) => { const p = pt(e); if (p && geom && onClick) onClick(geom, p, e) }}
      onDragOver={(e) => { if (onDrop) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } }}
      onDrop={(e) => { e.preventDefault(); const p = pt(e); if (p && geom && onDrop) onDrop(geom, p, e) }}
    >
      <canvas ref={canvas} className="block" />
      {!geom && <div className="absolute inset-0 grid place-items-center text-faint"><Loader2 className="size-5 animate-spin" /></div>}
      {geom && overlay && <div className="absolute inset-0">{overlay(geom)}</div>}
      <div className="pointer-events-none absolute -bottom-6 left-0 right-0 text-center text-[11px] text-faint">Page {index + 1}</div>
    </div>
  )
}

export default function PdfPagesView({ data, overlay, onPageClick, onPageDrop, maxWidth = 820, onLoaded, className }: {
  data: Uint8Array
  overlay?: (g: PageGeom) => ReactNode
  onPageClick?: (g: PageGeom, pt: { x: number; y: number }, e: MouseEvent) => void
  onPageDrop?: (g: PageGeom, pt: { x: number; y: number }, e: DragEvent) => void
  maxWidth?: number
  onLoaded?: (doc: PdfDoc) => void
  className?: string
}) {
  const [doc, setDoc] = useState<PdfDoc | null>(null)
  const [err, setErr] = useState('')
  const [width, setWidth] = useState(0)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let off = false
    setDoc(null)
    loadPdf(data).then((d) => { if (!off) { setDoc(d); onLoaded?.(d) } }).catch((e) => setErr(String(e?.message ?? e)))
    return () => { off = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data])

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(Math.min(maxWidth, Math.floor(el.clientWidth - 32))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [maxWidth])

  return (
    <div ref={box} className={className ?? 'w-full'}>
      {err && <div className="p-6 text-sm text-danger">Could not open PDF: {err}</div>}
      {!doc && !err && <div className="grid h-60 place-items-center text-faint"><Loader2 className="size-5 animate-spin" /></div>}
      {doc && width > 0 && (
        <div className="flex flex-col items-center gap-10 px-4 py-6">
          {Array.from({ length: doc.numPages }, (_, i) => (
            <Page key={i} doc={doc} index={i} width={width} overlay={overlay} onClick={onPageClick} onDrop={onPageDrop} />
          ))}
        </div>
      )}
    </div>
  )
}
