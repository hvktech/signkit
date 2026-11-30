import { useEffect, useRef, useState } from 'react'
import { PDFDocument } from 'pdf-lib'
import { DndContext, PointerSensor, KeyboardSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, Plus, X } from 'lucide-react'
import { Card, DropZone, Input, toast } from '@/components/ui'
import { formatBytes, type PdfDoc } from '@/lib/pdf'
import { OptionsPanel, PageThumb, ResultCard, Workspace, useRunner, Check } from '../components'
import { closeView, loadLib, loadView, rangesToFlat, savePdf, type OutFile } from '../lib'

interface Item { id: string; name: string; bytes: Uint8Array; view: PdfDoc; pages: number; range: string }

export default function MergeTool() {
  const [items, setItems] = useState<Item[]>([])
  const [adding, setAdding] = useState(false)
  const [bookmarks, setBookmarks] = useState(false)
  const r = useRunner<OutFile[]>()
  const itemsRef = useRef(items)
  itemsRef.current = items
  useEffect(() => () => itemsRef.current.forEach((i) => closeView(i.view)), [])

  const add = async (files: { name: string; data: Uint8Array }[]): Promise<void> => {
    setAdding(true)
    const next: Item[] = []
    for (const f of files) {
      try {
        const view = await loadView(f.data, f.name)
        next.push({ id: crypto.randomUUID(), name: f.name, bytes: f.data, view, pages: view.numPages, range: '' })
      } catch (e) {
        toast.error(e)
      }
    }
    setItems((s) => [...s, ...next])
    r.setResult(null)
    setAdding(false)
  }
  const remove = (id: string): void => {
    setItems((s) => {
      closeView(s.find((i) => i.id === id)?.view)
      return s.filter((i) => i.id !== id)
    })
    r.setResult(null)
  }
  const setRange = (id: string, range: string): void => setItems((s) => s.map((i) => (i.id === id ? { ...i, range } : i)))

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const onDragEnd = (e: DragEndEvent): void => {
    if (!e.over || e.active.id === e.over.id) return
    setItems((s) => arrayMove(s, s.findIndex((i) => i.id === e.active.id), s.findIndex((i) => i.id === e.over!.id)))
    r.setResult(null)
  }

  const merge = (): Promise<void> =>
    r.run(async () => {
      const out = await PDFDocument.create()
      for (const [n, it] of items.entries()) {
        r.setProgress(`Merging ${n + 1} of ${items.length}…`)
        const src = await loadLib(it.bytes, it.name)
        const idx = it.range.trim() ? rangesToFlat(it.range, src.getPageCount()) : src.getPageIndices()
        const pages = await out.copyPages(src, idx)
        pages.forEach((p) => out.addPage(p))
      }
      if (bookmarks) out.setTitle(items.map((i) => i.name).join(' + '))
      return [{ name: 'merged.pdf', data: await savePdf(out) }]
    })

  if (!items.length) return <DropZone multiple onFiles={add} label="Drop PDFs to merge, or click to choose" />

  const totalPages = items.reduce((n, i) => n + i.pages, 0)
  return (
    <Workspace
      main={
        <div>
          <div className="mb-3 flex items-center justify-between text-[13px] text-muted">
            <span>{items.length} files · {totalPages} pages · drag to reorder</span>
            <label className="cursor-pointer">
              <input type="file" multiple accept=".pdf" className="hidden" onChange={async (e) => {
                const fl = Array.from(e.target.files ?? [])
                e.target.value = ''
                await add(await Promise.all(fl.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }))))
              }} />
              <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-panel px-3 font-medium text-ink hover:bg-sunken">
                <Plus className="size-4" /> Add files
              </span>
            </label>
          </div>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={items.map((i) => i.id)} strategy={rectSortingStrategy}>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
                {items.map((it, n) => (
                  <MergeCard key={it.id} item={it} index={n} onRemove={() => remove(it.id)} onRange={(v) => setRange(it.id, v)} />
                ))}
              </div>
            </SortableContext>
          </DndContext>
          {adding && <div className="mt-3 text-[13px] text-muted">Reading files…</div>}
        </div>
      }
      side={
        <>
          {r.result && <ResultCard files={r.result} onReset={() => r.setResult(null)} />}
          <OptionsPanel runLabel={`Merge ${items.length} PDFs`} onRun={merge} running={r.running} progress={r.progress} disabled={items.length < 2}
            note={items.length < 2 ? <p className="text-xs text-muted">Add at least two files.</p> : undefined}>
            <p className="text-[13px] text-muted">Files are combined in the order shown. Leave a page range empty to include every page.</p>
            <Check checked={bookmarks} onChange={setBookmarks} label="Set document title from file names" />
          </OptionsPanel>
        </>
      }
    />
  )
}

function MergeCard({ item, index, onRemove, onRange }: { item: Item; index: number; onRemove: () => void; onRange: (v: string) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id })
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition, zIndex: isDragging ? 10 : undefined }}>
      <Card className={isDragging ? 'shadow-xl ring-2 ring-accent/40' : ''}>
        <div className="flex items-center gap-1 border-b border-line px-2 py-1.5">
          <button {...attributes} {...listeners} className="cursor-grab rounded p-1 text-faint hover:text-ink active:cursor-grabbing" aria-label={`Drag ${item.name}`}>
            <GripVertical className="size-4" />
          </button>
          <span className="flex size-5 items-center justify-center rounded-full bg-sunken text-[11px] font-semibold text-muted">{index + 1}</span>
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium" title={item.name}>{item.name}</span>
          <button onClick={onRemove} className="rounded p-1 text-faint hover:bg-sunken hover:text-danger" aria-label={`Remove ${item.name}`}>
            <X className="size-4" />
          </button>
        </div>
        <div className="flex justify-center bg-sunken/50 py-3" {...listeners}>
          <PageThumb doc={item.view} page={1} width={120} />
        </div>
        <div className="flex flex-col gap-1.5 border-t border-line p-2.5">
          <div className="text-xs text-muted">{item.pages} pages · {formatBytes(item.bytes.length)}</div>
          <Input className="h-8 text-[13px]" placeholder={`Pages (all 1-${item.pages})`} value={item.range} onChange={(e) => onRange(e.target.value)} aria-label={`Page range for ${item.name}`} />
        </div>
      </Card>
    </div>
  )
}

