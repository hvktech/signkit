// True redaction: pages with boxes are rasterised with the boxes burned in, so the text underneath is gone.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { ChevronLeft, ChevronRight, Eraser, X } from 'lucide-react'
import { PDFDocument } from 'pdf-lib'
import { Button, cx } from '@/components/ui'
import { renderPage, stripExt, type PdfDoc } from '@/lib/pdf'
import { FileBar, Notice, OptionsPanel, PageThumb, PdfDrop, ResultCard, Segmented, useRunner, useSinglePdf } from '../components'
import { loadLib, savePdf, tick, type OutFile } from '../lib'

interface Rect { x: number; y: number; w: number; h: number } // normalised 0..1, top-left origin, as displayed
type Boxes = Record<number, Rect[]>

export default function RedactTool() {
  const { pdf, loading, load, clear } = useSinglePdf()
  const [page, setPage] = useState(1)
  const [boxes, setBoxes] = useState<Boxes>({})
  const [dpi, setDpi] = useState<'150' | '220'>('150')
  const r = useRunner<OutFile[]>()
  useEffect(() => { setPage(1); setBoxes({}); r.setResult(null) }, [pdf]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!pdf) return <PdfDrop onFiles={load} loading={loading} />

  const count = Object.values(boxes).reduce((n, b) => n + b.length, 0)
  const affected = Object.keys(boxes).filter((k) => boxes[+k].length).map(Number).sort((a, b) => a - b)
  const setPageBoxes = (p: number, fn: (b: Rect[]) => Rect[]): void => {
    setBoxes((s) => ({ ...s, [p]: fn(s[p] ?? []) }))
    r.setResult(null)
  }

  const run = (): Promise<void> =>
    r.run(async () => {
      if (!affected.length) throw new Error('Draw at least one box to redact')
      // Rebuild into a fresh document: copyPages only carries reachable objects, so the original
      // content of redacted pages is not left behind as orphaned objects in the file.
      const src = await loadLib(pdf.bytes, pdf.name)
      const doc = await PDFDocument.create()
      const set = new Set(affected)
      let n = 0
      for (let p = 1; p <= pdf.pages; p++) {
        if (!set.has(p)) {
          const [cp] = await doc.copyPages(src, [p - 1])
          doc.addPage(cp)
          continue
        }
        r.setProgress(`Redacting page ${++n} of ${affected.length}…`)
        const { bytes, width, height } = await burnPage(pdf.view, p, Number(dpi), boxes[p])
        const img = await doc.embedJpg(bytes)
        doc.addPage([width, height]).drawImage(img, { x: 0, y: 0, width, height })
        await tick()
      }
      return [{ name: `${stripExt(pdf.name)}_redacted.pdf`, data: await savePdf(doc) }]
    })

  return (
    <div className="grid grid-cols-[140px_minmax(0,1fr)_300px] items-start gap-5">
      <div className="sticky top-4 flex max-h-[calc(100vh-180px)] flex-col gap-2 overflow-auto pr-1">
        {Array.from({ length: pdf.pages }, (_, i) => i + 1).map((p) => (
          <button key={p} onClick={() => setPage(p)} aria-label={`Page ${p}`}
            className={cx('relative flex flex-col items-center rounded-lg border-2 p-1.5', p === page ? 'border-accent' : 'border-transparent hover:bg-sunken')}>
            <PageThumb doc={pdf.view} page={p} width={100} />
            <span className="text-xs text-muted">{p}</span>
            {!!boxes[p]?.length && <span className="absolute right-1.5 top-1.5 rounded-full bg-ink px-1.5 text-[10px] font-semibold text-bg">{boxes[p].length}</span>}
          </button>
        ))}
      </div>
      <div className="min-w-0">
        <FileBar name={pdf.name} size={pdf.bytes.length} pages={pdf.pages} onClear={clear} />
        <div className="mb-3 flex items-center gap-2">
          <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)} icon={<ChevronLeft className="size-4" />} aria-label="Previous page" />
          <span className="text-[13px] text-muted">Page {page} of {pdf.pages}</span>
          <Button size="sm" variant="ghost" disabled={page >= pdf.pages} onClick={() => setPage(page + 1)} icon={<ChevronRight className="size-4" />} aria-label="Next page" />
          <span className="ml-auto text-xs text-faint">Drag on the page to draw a box</span>
          <Button size="sm" variant="ghost" disabled={!boxes[page]?.length} onClick={() => setPageBoxes(page, () => [])} icon={<Eraser className="size-4" />}>Clear page</Button>
        </div>
        <PageCanvas doc={pdf.view} page={page} rects={boxes[page] ?? []} onChange={(fn) => setPageBoxes(page, fn)} />
      </div>
      <div className="sticky top-4 flex flex-col gap-4">
        {r.result && <ResultCard files={r.result} onReset={() => r.setResult(null)} />}
        <OptionsPanel runLabel="Apply redactions" onRun={run} running={r.running} progress={r.progress} disabled={!count}
          note={<p className="text-xs text-muted">{count ? `${count} box${count > 1 ? 'es' : ''} on ${affected.length} page${affected.length > 1 ? 's' : ''}` : 'No boxes drawn yet'}</p>}>
          <Notice tone="warn">
            Pages with redactions are converted to images with the black boxes burned in. All text on those pages — not only under the boxes — stops being selectable or searchable, so hidden text can't be recovered. Other pages are unchanged.
          </Notice>
          <Segmented label="Quality of redacted pages" value={dpi} onChange={setDpi} options={[{ value: '150', label: 'Standard' }, { value: '220', label: 'High' }]} />
        </OptionsPanel>
      </div>
    </div>
  )
}

async function burnPage(doc: PdfDoc, p: number, dpi: number, rects: Rect[]): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const page = await doc.getPage(p)
  const vp = page.getViewport({ scale: dpi / 72 })
  const c = document.createElement('canvas')
  c.width = Math.ceil(vp.width)
  c.height = Math.ceil(vp.height)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  await page.render({ canvas: c, viewport: vp }).promise
  ctx.fillStyle = '#000'
  for (const r of rects) ctx.fillRect(Math.floor(r.x * c.width) - 1, Math.floor(r.y * c.height) - 1, Math.ceil(r.w * c.width) + 2, Math.ceil(r.h * c.height) + 2)
  const blob: Blob = await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Rendering failed'))), 'image/jpeg', 0.88))
  const base = page.getViewport({ scale: 1 }) // includes page rotation
  c.width = c.height = 0
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width: base.width, height: base.height }
}

function PageCanvas({ doc, page, rects, onChange }: { doc: PdfDoc; page: number; rects: Rect[]; onChange: (fn: (r: Rect[]) => Rect[]) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const [drawing, setDrawing] = useState<{ x0: number; y0: number; x: number; y: number } | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let alive = true
    const el = canvas.current
    const w = Math.min(760, (wrap.current?.parentElement?.clientWidth ?? 760) - 2)
    setReady(false)
    if (el) renderPage(doc, page, el, w).then(() => alive && setReady(true)).catch(() => {})
    return () => { alive = false }
  }, [doc, page])

  const pos = (e: RPointerEvent): { x: number; y: number } => {
    const b = wrap.current!.getBoundingClientRect()
    return { x: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), y: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)) }
  }
  const down = (e: RPointerEvent): void => {
    if (e.button !== 0) return
    const p = pos(e)
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    setDrawing({ x0: p.x, y0: p.y, x: p.x, y: p.y })
  }
  const move = (e: RPointerEvent): void => { if (drawing) setDrawing({ ...drawing, ...pos(e) }) }
  const up = (): void => {
    if (!drawing) return
    const r = norm(drawing)
    setDrawing(null)
    if (r.w > 0.005 && r.h > 0.005) onChange((list) => [...list, r])
  }
  const norm = (d: { x0: number; y0: number; x: number; y: number }): Rect => ({ x: Math.min(d.x0, d.x), y: Math.min(d.y0, d.y), w: Math.abs(d.x - d.x0), h: Math.abs(d.y - d.y0) })
  const pct = (r: Rect) => ({ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` })

  return (
    <div className="flex justify-center rounded-[var(--radius-card)] border border-line bg-sunken p-4">
      <div ref={wrap} className={cx('relative cursor-crosshair touch-none select-none bg-white shadow-md', !ready && 'opacity-60')}
        onPointerDown={down} onPointerMove={move} onPointerUp={up}>
        <canvas ref={canvas} className="block" />
        {rects.map((r, i) => (
          <div key={i} className="group absolute bg-black/85 ring-1 ring-black" style={pct(r)}>
            <button onPointerDown={(e) => e.stopPropagation()} onClick={() => onChange((l) => l.filter((_, k) => k !== i))} aria-label="Remove box"
              className="absolute -right-2.5 -top-2.5 hidden rounded-full bg-panel p-0.5 text-ink shadow group-hover:block">
              <X className="size-3.5" />
            </button>
          </div>
        ))}
        {drawing && <div className="absolute border-2 border-danger bg-black/50" style={pct(norm(drawing))} />}
      </div>
    </div>
  )
}
