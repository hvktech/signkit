// Images → PDF and PDF → images.
import { useEffect, useMemo, useRef, useState } from 'react'
import { PDFDocument } from 'pdf-lib'
import { DndContext, PointerSensor, KeyboardSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Plus, X } from 'lucide-react'
import { DropZone, Field, Input, toast } from '@/components/ui'
import { formatBytes, pageToImage, stripExt } from '@/lib/pdf'
import { FileBar, OptionsPanel, PageThumbGrid, PdfDrop, ResultCard, Segmented, SelectionBar, Workspace, useRunner, useSelection, useSinglePdf } from '../components'
import { MM, PAGE_SIZES, isJpg, isPng, savePdf, tick, toPngBytes, type OutFile } from '../lib'

// ---------- Images → PDF ----------
interface Img { id: string; name: string; data: Uint8Array; url: string }
type Size = 'fit' | 'a4' | 'letter'
type Orient = 'auto' | 'portrait' | 'landscape'

export function ImagesToPdfTool() {
  const [imgs, setImgs] = useState<Img[]>([])
  const [size, setSize] = useState<Size>('a4')
  const [orient, setOrient] = useState<Orient>('auto')
  const [margin, setMargin] = useState(10)
  const r = useRunner<OutFile[]>()
  const ref = useRef(imgs)
  ref.current = imgs
  useEffect(() => () => ref.current.forEach((i) => URL.revokeObjectURL(i.url)), [])

  const add = (files: { name: string; data: Uint8Array }[]): void => {
    const ok = files.filter((f) => /\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name))
    if (ok.length < files.length) toast.error('Some files were skipped — only JPG, PNG, WebP, GIF and BMP images are supported.')
    setImgs((s) => [...s, ...ok.map((f) => ({ id: crypto.randomUUID(), name: f.name, data: f.data, url: URL.createObjectURL(new Blob([f.data.slice()])) }))])
    r.setResult(null)
  }
  const remove = (id: string): void => setImgs((s) => s.filter((i) => { if (i.id === id) URL.revokeObjectURL(i.url); return i.id !== id }))
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const onDragEnd = (e: DragEndEvent): void => {
    if (!e.over || e.active.id === e.over.id) return
    setImgs((s) => arrayMove(s, s.findIndex((i) => i.id === e.active.id), s.findIndex((i) => i.id === e.over!.id)))
  }

  const run = (): Promise<void> =>
    r.run(async () => {
      const doc = await PDFDocument.create()
      for (const [n, im] of imgs.entries()) {
        r.setProgress(`Adding image ${n + 1} of ${imgs.length}…`)
        let embedded
        try {
          embedded = isJpg(im.data) ? await doc.embedJpg(im.data) : await doc.embedPng(isPng(im.data) ? im.data : await toPngBytes(im.data))
        } catch {
          throw new Error(`"${im.name}" could not be read as an image`)
        }
        const m = margin * MM
        const landscapeImg = embedded.width > embedded.height
        let pw: number, ph: number
        if (size === 'fit') { pw = embedded.width * 0.75 + 2 * m; ph = embedded.height * 0.75 + 2 * m } else {
          const [a, b] = PAGE_SIZES[size]
          const land = orient === 'landscape' || (orient === 'auto' && landscapeImg)
          ;[pw, ph] = land ? [b, a] : [a, b]
        }
        const page = doc.addPage([pw, ph])
        const s = Math.min((pw - 2 * m) / embedded.width, (ph - 2 * m) / embedded.height)
        const w = embedded.width * s, h = embedded.height * s
        page.drawImage(embedded, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h })
        await tick()
      }
      return [{ name: imgs.length === 1 ? `${stripExt(imgs[0].name)}.pdf` : 'images.pdf', data: await savePdf(doc) }]
    })

  if (!imgs.length) return <DropZone multiple accept="image/*,.jpg,.jpeg,.png,.webp" onFiles={add} label="Drop images here or click to choose" hint="JPG, PNG, WebP. Processed on this computer." />

  return (
    <Workspace
      main={<>
        <div className="mb-3 flex items-center justify-between text-[13px] text-muted">
          <span>{imgs.length} image{imgs.length > 1 ? 's' : ''} · drag to reorder</span>
          <label className="cursor-pointer">
            <input type="file" multiple accept="image/*" className="hidden" onChange={async (e) => {
              const fl = Array.from(e.target.files ?? [])
              e.target.value = ''
              add(await Promise.all(fl.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }))))
            }} />
            <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-panel px-3 font-medium text-ink hover:bg-sunken"><Plus className="size-4" /> Add images</span>
          </label>
        </div>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={imgs.map((i) => i.id)} strategy={rectSortingStrategy}>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
              {imgs.map((im, n) => <ImgCard key={im.id} img={im} index={n} onRemove={() => remove(im.id)} />)}
            </div>
          </SortableContext>
        </DndContext>
      </>}
      side={<>
        {r.result && <ResultCard files={r.result} onReset={() => r.setResult(null)} />}
        <OptionsPanel runLabel="Create PDF" onRun={run} running={r.running} progress={r.progress}>
          <Segmented<Size> label="Page size" value={size} onChange={setSize} options={[{ value: 'fit', label: 'Fit image' }, { value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' }]} />
          {size !== 'fit' && <Segmented<Orient> label="Orientation" value={orient} onChange={setOrient} options={[{ value: 'auto', label: 'Auto' }, { value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }]} />}
          <Field label="Margin (mm)"><Input type="number" min={0} max={50} value={margin} onChange={(e) => setMargin(Math.max(0, Number(e.target.value) || 0))} /></Field>
        </OptionsPanel>
      </>}
    />
  )
}

function ImgCard({ img, index, onRemove }: { img: Img; index: number; onRemove: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: img.id })
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} style={{ transform: CSS.Transform.toString(transform), transition, zIndex: isDragging ? 10 : undefined }}
      className="group relative flex cursor-grab flex-col gap-1.5 rounded-xl border border-line bg-panel p-2 active:cursor-grabbing">
      <div className="flex h-36 items-center justify-center rounded-lg bg-sunken">
        <img src={img.url} alt={img.name} draggable={false} className="max-h-full max-w-full object-contain" />
      </div>
      <div className="flex items-center gap-1.5 text-xs">
        <span className="font-semibold text-muted">{index + 1}</span>
        <span className="min-w-0 flex-1 truncate" title={img.name}>{img.name}</span>
        <span className="text-faint">{formatBytes(img.data.length)}</span>
      </div>
      <button onPointerDown={(e) => e.stopPropagation()} onClick={onRemove} aria-label={`Remove ${img.name}`}
        className="absolute right-3 top-3 rounded-md bg-panel/90 p-1 text-muted opacity-0 shadow-sm hover:text-danger group-hover:opacity-100 focus:opacity-100">
        <X className="size-4" />
      </button>
    </div>
  )
}

// ---------- PDF → images ----------
type Fmt = 'png' | 'jpg'
export function PdfToImagesTool() {
  const { pdf, loading, load, clear } = useSinglePdf()
  const pages = useMemo(() => Array.from({ length: pdf?.pages ?? 0 }, (_, i) => i + 1), [pdf])
  const s = useSelection(pages)
  const [fmt, setFmt] = useState<Fmt>('png')
  const [dpi, setDpi] = useState('150')
  const [quality, setQuality] = useState(85)
  const r = useRunner<OutFile[]>()
  if (!pdf) return <PdfDrop onFiles={(f) => { r.setResult(null); s.none(); load(f) }} loading={loading} />
  const base = stripExt(pdf.name)
  const run = (): Promise<void> =>
    r.run(async () => {
      const list = s.sel.size ? pages.filter((p) => s.has(p)) : pages
      const out: OutFile[] = []
      const pad = String(pdf.pages).length
      for (const [n, p] of list.entries()) {
        r.setProgress(`Rendering page ${n + 1} of ${list.length}…`)
        const img = await pageToImage(pdf.view, p, Number(dpi), fmt === 'png' ? 'image/png' : 'image/jpeg', quality / 100)
        out.push({ name: `${base}_page${String(p).padStart(pad, '0')}.${fmt}`, data: img.bytes })
        await tick()
      }
      return out
    })
  return (
    <Workspace
      main={<>
        <FileBar name={pdf.name} size={pdf.bytes.length} pages={pdf.pages} onClear={() => { clear(); r.setResult(null) }} />
        <SelectionBar count={s.sel.size} total={pdf.pages} onAll={s.all} onNone={s.none} />
        <PageThumbGrid doc={pdf.view} pages={pages} selected={s.sel} onClick={(p, e) => s.click(p, e)} width={120} />
      </>}
      side={<>
        {r.result && <ResultCard files={r.result} zipName={`${base}_images.zip`} onReset={() => r.setResult(null)} />}
        <OptionsPanel runLabel={`Convert ${s.sel.size || pdf.pages} page${(s.sel.size || pdf.pages) > 1 ? 's' : ''}`} onRun={run} running={r.running} progress={r.progress}>
          <Segmented<Fmt> label="Format" value={fmt} onChange={setFmt} options={[{ value: 'png', label: 'PNG' }, { value: 'jpg', label: 'JPG' }]} />
          <Segmented label="Resolution" value={dpi} onChange={setDpi} options={[{ value: '72', label: '72' }, { value: '150', label: '150' }, { value: '300', label: '300' }, { value: '600', label: '600' }]} />
          {fmt === 'jpg' && <Field label={`Quality — ${quality}%`}><input type="range" min={40} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} className="accent-[var(--color-accent)]" /></Field>}
          <p className="text-[13px] text-muted">DPI is dots per inch. 150 is good for screens, 300 for print.</p>
        </OptionsPanel>
      </>}
    />
  )
}

