import { useCallback, useEffect, useState, type MouseEvent } from 'react'
import { PDFDocument, degrees } from 'pdf-lib'
import { DndContext, PointerSensor, KeyboardSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { RotateCcw, RotateCw, Trash2, Copy, FilePlus2, Undo2, Redo2 } from 'lucide-react'
import { Button, cx } from '@/components/ui'
import { stripExt, type PdfDoc } from '@/lib/pdf'
import { FileBar, OptionsPanel, PageThumb, PdfDrop, ResultCard, Workspace, useRunner, useSelection, useSinglePdf } from '../components'
import { loadLib, savePdf, PAGE_SIZES, type OutFile } from '../lib'

interface PageItem { id: string; src: number | null; rot: number }

const uid = (): string => crypto.randomUUID()

function useHistory<T>(initial: T) {
  const [state, setState] = useState({ past: [] as T[], present: initial, future: [] as T[] })
  const set = useCallback((fn: (v: T) => T) => setState((s) => ({ past: [...s.past.slice(-99), s.present], present: fn(s.present), future: [] })), [])
  const undo = useCallback(() => setState((s) => (s.past.length ? { past: s.past.slice(0, -1), present: s.past[s.past.length - 1], future: [s.present, ...s.future] } : s)), [])
  const redo = useCallback(() => setState((s) => (s.future.length ? { past: [...s.past, s.present], present: s.future[0], future: s.future.slice(1) } : s)), [])
  const reset = useCallback((v: T) => setState({ past: [], present: v, future: [] }), [])
  return { value: state.present, set, undo, redo, reset, canUndo: state.past.length > 0, canRedo: state.future.length > 0 }
}

export default function OrganizeTool() {
  const { pdf, loading, load, clear } = useSinglePdf()
  const h = useHistory<PageItem[]>([])
  const items = h.value
  const s = useSelection(items.map((i) => i.id), false)
  const r = useRunner<OutFile[]>()

  useEffect(() => {
    h.reset(pdf ? Array.from({ length: pdf.pages }, (_, i) => ({ id: uid(), src: i, rot: 0 })) : [])
    s.none()
    r.setResult(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf])

  const selected = (it: PageItem): boolean => s.sel.has(it.id)
  const targets = (): Set<string> => (s.sel.size ? s.sel : new Set(items.map((i) => i.id)))
  const rotate = (d: number): void => {
    const t = targets()
    h.set((v) => v.map((i) => (t.has(i.id) ? { ...i, rot: (i.rot + d + 360) % 360 } : i)))
  }
  const remove = (): void => {
    if (!s.sel.size) return
    h.set((v) => v.filter((i) => !s.sel.has(i.id)))
    s.none()
  }
  const duplicate = (): void => {
    if (!s.sel.size) return
    h.set((v) => v.flatMap((i) => (s.sel.has(i.id) ? [i, { ...i, id: uid() }] : [i])))
  }
  const insertBlank = (): void => {
    const lastSel = [...items].reverse().find(selected)
    h.set((v) => {
      const at = lastSel ? v.findIndex((i) => i.id === lastSel.id) + 1 : v.length
      return [...v.slice(0, at), { id: uid(), src: null, rot: 0 }, ...v.slice(at)]
    })
  }

  useEffect(() => {
    const k = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); h.undo() }
      else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); h.redo() }
      else if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); s.all() }
      else if (e.key === 'Delete' || e.key === 'Backspace') { if (s.sel.size) { e.preventDefault(); remove() } }
      else if (e.key === 'Escape') s.none()
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const onDragEnd = (e: DragEndEvent): void => {
    if (!e.over || e.active.id === e.over.id) return
    h.set((v) => arrayMove(v, v.findIndex((i) => i.id === e.active.id), v.findIndex((i) => i.id === e.over!.id)))
  }

  if (!pdf) return <PdfDrop onFiles={load} loading={loading} />

  const save = (): Promise<void> =>
    r.run(async () => {
      if (!items.length) throw new Error('The document has no pages left')
      const src = await loadLib(pdf.bytes, pdf.name)
      const out = await PDFDocument.create()
      let lastSize: [number, number] = PAGE_SIZES.a4
      for (const it of items) {
        if (it.src == null) {
          const p = out.addPage(lastSize)
          if (it.rot) p.setRotation(degrees(it.rot))
          continue
        }
        const [p] = await out.copyPages(src, [it.src])
        const { width, height } = p.getSize()
        lastSize = [width, height]
        p.setRotation(degrees((p.getRotation().angle + it.rot) % 360))
        out.addPage(p)
      }
      return [{ name: `${stripExt(pdf.name)}_organized.pdf`, data: await savePdf(out) }]
    })

  const n = s.sel.size
  const tb = 'size-4'
  return (
    <Workspace
      main={
        <>
          <FileBar name={pdf.name} size={pdf.bytes.length} pages={items.length} onClear={clear} />
          <div className="sticky top-0 z-20 mb-3 flex flex-wrap items-center gap-1 rounded-xl border border-line bg-panel/95 p-1.5 backdrop-blur">
            <Button size="sm" variant="ghost" onClick={h.undo} disabled={!h.canUndo} icon={<Undo2 className={tb} />} title="Undo (Ctrl+Z)" aria-label="Undo" />
            <Button size="sm" variant="ghost" onClick={h.redo} disabled={!h.canRedo} icon={<Redo2 className={tb} />} title="Redo (Ctrl+Y)" aria-label="Redo" />
            <div className="mx-1 h-5 w-px bg-line" />
            <Button size="sm" variant="ghost" onClick={() => rotate(-90)} icon={<RotateCcw className={tb} />}>Left</Button>
            <Button size="sm" variant="ghost" onClick={() => rotate(90)} icon={<RotateCw className={tb} />}>Right</Button>
            <Button size="sm" variant="ghost" onClick={duplicate} disabled={!n} icon={<Copy className={tb} />}>Duplicate</Button>
            <Button size="sm" variant="ghost" onClick={insertBlank} icon={<FilePlus2 className={tb} />}>Blank page</Button>
            <Button size="sm" variant="ghost" onClick={remove} disabled={!n} icon={<Trash2 className={tb} />} className="hover:text-danger">Delete</Button>
            <span className="ml-auto px-2 text-xs text-muted">{n ? `${n} selected` : 'Rotate applies to all pages when none selected'}</span>
          </div>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={items.map((i) => i.id)} strategy={rectSortingStrategy}>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3" onClick={(e) => { if (e.target === e.currentTarget) s.none() }}>
                {items.map((it, i) => (
                  <SortablePage key={it.id} item={it} index={i} doc={pdf.view} selected={selected(it)} onClick={(e) => s.click(it.id, e)} />
                ))}
              </div>
            </SortableContext>
          </DndContext>
          <p className="mt-4 text-xs text-faint">Drag to reorder · Ctrl/Shift-click to multi-select · Ctrl+Z / Ctrl+Y to undo/redo · Delete removes selected</p>
        </>
      }
      side={
        <>
          {r.result && <ResultCard files={r.result} onReset={() => r.setResult(null)} />}
          <OptionsPanel runLabel="Save changes" onRun={save} running={r.running} disabled={!items.length}>
            <p className="text-[13px] text-muted">{items.length} pages in the new document.</p>
          </OptionsPanel>
        </>
      }
    />
  )
}

function SortablePage({ item, index, doc, selected, onClick }: { item: PageItem; index: number; doc: PdfDoc; selected: boolean; onClick: (e: MouseEvent) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id })
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, zIndex: isDragging ? 10 : undefined }}
      {...attributes}
      {...listeners}
      onClick={onClick}
      aria-pressed={selected}
      aria-label={`Page ${index + 1}`}
      className={cx(
        'flex cursor-grab select-none flex-col items-center gap-1.5 rounded-xl border-2 p-2 active:cursor-grabbing',
        selected ? 'border-accent bg-accent-soft' : 'border-transparent hover:bg-sunken',
        isDragging && 'opacity-80 shadow-xl'
      )}
    >
      {item.src == null ? (
        <div className="flex items-center justify-center" style={{ width: 120, height: 156 }}>
          <div className="flex h-[150px] w-[106px] items-center justify-center rounded-sm border border-line bg-white text-[11px] text-neutral-400" style={{ transform: `rotate(${item.rot}deg)` }}>Blank</div>
        </div>
      ) : (
        <PageThumb doc={doc} page={item.src + 1} width={120} rotation={item.rot} />
      )}
      <span className={cx('text-xs', selected ? 'font-medium text-accent' : 'text-muted')}>{index + 1}</span>
    </div>
  )
}
