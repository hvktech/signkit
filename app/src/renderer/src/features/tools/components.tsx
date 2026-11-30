// Reusable building blocks for the PDF tool pages.
import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { ArrowLeft, CheckCircle2, Download, FileText, FolderOpen, Archive, RotateCcw, Loader2 } from 'lucide-react'
import { Button, Card, DropZone, PageHeader, cx, toast } from '@/components/ui'
import { formatBytes, thumbnail, type PdfDoc } from '@/lib/pdf'
import { useNav } from '@/lib/nav'
import { closeView, loadView, zipFiles, type OutFile } from './lib'

// ---------- Layout ----------

export function ToolLayout({ title, subtitle, actions, children }: { title: string; subtitle: string; actions?: ReactNode; children: ReactNode }) {
  const go = useNav((s) => s.go)
  return (
    <div className="mx-auto w-full max-w-[1180px]">
      <button
        onClick={() => go({ name: 'tools' })}
        className="mb-3 inline-flex items-center gap-1.5 rounded-md text-[13px] text-muted hover:text-ink"
      >
        <ArrowLeft className="size-4" /> All tools
      </button>
      <PageHeader title={title} subtitle={subtitle} actions={actions} />
      {children}
    </div>
  )
}

/** Two-column workspace: main area + sticky options sidebar. */
export function Workspace({ main, side }: { main: ReactNode; side: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_320px] items-start gap-6">
      <div className="min-w-0">{main}</div>
      <div className="sticky top-4 flex flex-col gap-4">{side}</div>
    </div>
  )
}

export function OptionsPanel({
  children, runLabel, onRun, running, disabled, progress, note
}: {
  children?: ReactNode; runLabel: string; onRun: () => void; running: boolean; disabled?: boolean; progress?: string; note?: ReactNode
}) {
  return (
    <Card className="flex flex-col">
      <div className="border-b border-line px-4 py-3 text-[13px] font-semibold">Options</div>
      {children && <div className="flex flex-col gap-4 px-4 py-4">{children}</div>}
      <div className="flex flex-col gap-2 border-t border-line px-4 py-3">
        {note}
        <Button variant="primary" size="lg" onClick={onRun} loading={running} disabled={disabled}>
          {running ? progress ?? 'Working…' : runLabel}
        </Button>
      </div>
    </Card>
  )
}

export function Segmented<T extends string>({
  value, onChange, options, label
}: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      {label && <span className="text-[13px] font-medium text-ink">{label}</span>}
      <div role="radiogroup" aria-label={label} className="flex rounded-lg border border-line bg-sunken p-0.5">
        {options.map((o) => (
          <button
            key={o.value}
            role="radio"
            aria-checked={value === o.value}
            onClick={() => onChange(o.value)}
            className={cx(
              'flex-1 rounded-md px-2 py-1.5 text-[13px] font-medium transition-colors',
              value === o.value ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink'
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

export function Check({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 accent-[var(--color-accent)]" />
      <span>
        <span className="text-ink">{label}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
    </label>
  )
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn'; children: ReactNode }) {
  return (
    <div
      className={cx(
        'rounded-lg border px-3 py-2.5 text-[13px] leading-relaxed',
        tone === 'warn' ? 'border-warn/30 bg-warn/8 text-ink' : 'border-line bg-sunken text-muted'
      )}
    >
      {children}
    </div>
  )
}

export function FileBar({ name, size, pages, onClear }: { name: string; size: number; pages?: number; onClear: () => void }) {
  return (
    <Card className="mb-4 flex items-center gap-3 px-4 py-3">
      <FileText className="size-5 text-accent" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{name}</div>
        <div className="text-xs text-muted">
          {formatBytes(size)}
          {pages != null && ` · ${pages} page${pages === 1 ? '' : 's'}`}
        </div>
      </div>
      <Button size="sm" variant="ghost" onClick={onClear} icon={<RotateCcw className="size-4" />}>Change file</Button>
    </Card>
  )
}

// ---------- Result ----------

export function ResultCard({
  files, before, zipName, onReset, extra
}: { files: OutFile[]; before?: number; zipName?: string; onReset?: () => void; extra?: ReactNode }) {
  const [busy, setBusy] = useState<string | null>(null)
  const total = files.reduce((n, f) => n + f.data.length, 0)
  const saved = before ? Math.round((1 - total / before) * 100) : null

  const act = async (kind: string, fn: () => Promise<string | null>): Promise<void> => {
    setBusy(kind)
    try {
      const p = await fn()
      if (p) toast.ok('Saved to ' + p)
    } catch (e) {
      toast.error(e)
    } finally {
      setBusy(null)
    }
  }
  const saveOne = (f: OutFile): Promise<void> => act('one', () => window.api.invoke<string | null>('fs:save', { name: f.name, data: f.data }))
  const saveMany = (): Promise<void> => act('many', () => window.api.invoke<string | null>('fs:saveMany', files))
  const saveZip = (): Promise<void> =>
    act('zip', async () => window.api.invoke<string | null>('fs:save', { name: zipName ?? 'files.zip', data: await zipFiles(files), extensions: ['zip'] }))

  return (
    <Card className="overflow-hidden border-ok/40">
      <div className="flex items-center gap-2 border-b border-line bg-ok/8 px-4 py-3">
        <CheckCircle2 className="size-5 text-ok" />
        <div className="text-[13px] font-semibold">Done</div>
        <div className="ml-auto text-xs text-muted">{files.length} file{files.length === 1 ? '' : 's'} · {formatBytes(total)}</div>
      </div>
      {before != null && (
        <div className="grid grid-cols-3 gap-2 border-b border-line px-4 py-3 text-center">
          <Stat label="Before" value={formatBytes(before)} />
          <Stat label="After" value={formatBytes(total)} />
          <Stat label="Saved" value={saved != null && saved > 0 ? `${saved}%` : '0%'} tone={saved != null && saved > 0 ? 'ok' : undefined} />
        </div>
      )}
      {extra && <div className="border-b border-line px-4 py-3">{extra}</div>}
      {files.length > 1 && (
        <ul className="max-h-48 overflow-auto border-b border-line px-4 py-2 text-[13px]">
          {files.map((f, i) => (
            <li key={i} className="flex items-center gap-2 py-1">
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="text-xs text-muted">{formatBytes(f.data.length)}</span>
              <button className="text-muted hover:text-accent" onClick={() => saveOne(f)} aria-label={`Save ${f.name}`}>
                <Download className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-2 px-4 py-3">
        {files.length === 1 ? (
          <Button variant="primary" onClick={() => saveOne(files[0])} loading={busy === 'one'} icon={<Download className="size-4" />}>
            Save {files[0].name.split('.').pop()?.toUpperCase()}
          </Button>
        ) : (
          <>
            <Button variant="primary" onClick={saveZip} loading={busy === 'zip'} icon={<Archive className="size-4" />}>Save as ZIP</Button>
            <Button onClick={saveMany} loading={busy === 'many'} icon={<FolderOpen className="size-4" />}>Save to folder</Button>
          </>
        )}
        {onReset && <Button variant="ghost" size="sm" onClick={onReset}>Start over</Button>}
      </div>
    </Card>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'ok' }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wide text-faint">{label}</div>
      <div className={cx('text-sm font-semibold', tone === 'ok' && 'text-ok')}>{value}</div>
    </div>
  )
}

// ---------- Loading a single PDF ----------

export interface LoadedPdf { name: string; bytes: Uint8Array; view: PdfDoc; pages: number }

/** Loads one PDF with pdf.js (for previews), reporting problems via toast. */
export function useSinglePdf(): { pdf: LoadedPdf | null; loading: boolean; load: (f: { name: string; data: Uint8Array }[]) => Promise<void>; clear: () => void } {
  const [pdf, setPdf] = useState<LoadedPdf | null>(null)
  const [loading, setLoading] = useState(false)
  const ref = useRef<LoadedPdf | null>(null)
  useEffect(() => () => { closeView(ref.current?.view) }, [])
  const set = (p: LoadedPdf | null): void => {
    closeView(ref.current?.view)
    ref.current = p
    setPdf(p)
  }
  const load = useCallback(async (files: { name: string; data: Uint8Array }[]) => {
    const f = files[0]
    if (!f) return
    setLoading(true)
    try {
      const view = await loadView(f.data, f.name)
      set({ name: f.name, bytes: f.data, view, pages: view.numPages })
    } catch (e) {
      toast.error(e)
    } finally {
      setLoading(false)
    }
  }, [])
  return { pdf, loading, load, clear: () => set(null) }
}

export function PdfDrop({ onFiles, loading, multiple, label }: { onFiles: (f: { name: string; data: Uint8Array }[]) => void; loading?: boolean; multiple?: boolean; label?: string }) {
  if (loading)
    return (
      <div className="flex items-center justify-center gap-2 rounded-[var(--radius-card)] border border-line bg-panel py-16 text-sm text-muted">
        <Loader2 className="size-4 animate-spin" /> Reading file…
      </div>
    )
  return <DropZone onFiles={onFiles} multiple={multiple} label={label} />
}

// ---------- Thumbnails ----------

const thumbCache = new WeakMap<PdfDoc, Map<string, string>>()

async function cachedThumb(doc: PdfDoc, page: number, width: number): Promise<string> {
  let m = thumbCache.get(doc)
  if (!m) thumbCache.set(doc, (m = new Map()))
  const key = `${page}:${width}`
  const hit = m.get(key)
  if (hit) return hit
  const url = await thumbnail(doc, page, width)
  m.set(key, url)
  return url
}

/** Lazily rendered page thumbnail. `rotation` is applied with CSS so it is instant. */
export function PageThumb({ doc, page, width = 150, rotation = 0, className }: { doc: PdfDoc; page: number; width?: number; rotation?: number; className?: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let alive = true
    const el = box.current
    if (!el) return
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect()
        cachedThumb(doc, page, width).then((u) => alive && setUrl(u)).catch(() => {})
      }
    }, { rootMargin: '300px' })
    io.observe(el)
    return () => { alive = false; io.disconnect() }
  }, [doc, page, width])
  const sideways = rotation % 180 !== 0
  return (
    <div ref={box} className={cx('flex items-center justify-center', className)} style={{ width, height: width * 1.3 }}>
      {url ? (
        <img
          src={url}
          alt={`Page ${page}`}
          draggable={false}
          className="max-h-full max-w-full rounded-sm border border-line bg-white shadow-sm transition-transform"
          style={{ transform: `rotate(${rotation}deg)`, maxWidth: sideways ? width / 1.3 : undefined }}
        />
      ) : (
        <div className="h-full w-full animate-pulse rounded-sm bg-sunken" />
      )}
    </div>
  )
}

// ---------- Selection ----------

/** Multi-select with click / ctrl+click / shift+click semantics over an ordered list of ids. */
export function useSelection<T>(order: T[], toggleOnClick = true) {
  const [sel, setSel] = useState<Set<T>>(new Set())
  const anchor = useRef<T | null>(null)
  const click = (id: T, e?: MouseEvent | { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): void => {
    setSel((prev) => {
      const next = new Set(prev)
      if (e?.shiftKey && anchor.current != null) {
        const a = order.indexOf(anchor.current)
        const b = order.indexOf(id)
        if (a >= 0 && b >= 0) {
          for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(order[i])
          return next
        }
      }
      anchor.current = id
      if (e?.ctrlKey || e?.metaKey || toggleOnClick) {
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      }
      return new Set([id])
    })
  }
  return {
    sel,
    setSel,
    click,
    all: () => setSel(new Set(order)),
    none: () => setSel(new Set()),
    has: (id: T) => sel.has(id)
  }
}

/** Simple selectable thumbnail grid (no reordering). */
export function PageThumbGrid({
  doc, pages, selected, onClick, rotations, overlay, width = 140
}: {
  doc: PdfDoc
  pages: number[]
  selected?: Set<number>
  onClick?: (page: number, e: MouseEvent) => void
  rotations?: Record<number, number>
  overlay?: (page: number) => ReactNode
  width?: number
}) {
  return (
    <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${width + 24}px, 1fr))` }}>
      {pages.map((p) => {
        const on = selected?.has(p)
        return (
          <button
            key={p}
            type="button"
            onClick={(e) => onClick?.(p, e)}
            aria-pressed={on}
            aria-label={`Page ${p}`}
            className={cx(
              'group relative flex flex-col items-center gap-1.5 rounded-xl border p-2.5 transition-colors',
              on ? 'border-accent bg-accent-soft' : 'border-transparent hover:border-line hover:bg-sunken',
              !onClick && 'cursor-default'
            )}
          >
            <PageThumb doc={doc} page={p} width={width} rotation={rotations?.[p] ?? 0} />
            <span className={cx('text-xs', on ? 'font-medium text-accent' : 'text-muted')}>{p}</span>
            {on && <CheckCircle2 className="absolute right-2 top-2 size-5 fill-panel text-accent" />}
            {overlay?.(p)}
          </button>
        )
      })}
    </div>
  )
}

export function SelectionBar({ count, total, onAll, onNone, children }: { count: number; total: number; onAll: () => void; onNone: () => void; children?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center gap-2 text-[13px] text-muted">
      <span>{count ? `${count} of ${total} selected` : 'Click pages to select · Shift-click for a range'}</span>
      <div className="ml-auto flex items-center gap-1">
        {children}
        <Button size="sm" variant="ghost" onClick={onAll}>Select all</Button>
        <Button size="sm" variant="ghost" onClick={onNone} disabled={!count}>Clear</Button>
      </div>
    </div>
  )
}

/** Wrap an async run with loading state + toast on error. */
export function useRunner<T>(): { running: boolean; progress: string | undefined; setProgress: (s?: string) => void; result: T | null; setResult: (r: T | null) => void; run: (fn: () => Promise<T>) => Promise<void> } {
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<string | undefined>()
  const [result, setResult] = useState<T | null>(null)
  const run = async (fn: () => Promise<T>): Promise<void> => {
    setRunning(true)
    setResult(null)
    try {
      setResult(await fn())
    } catch (e) {
      toast.error(e)
    } finally {
      setRunning(false)
      setProgress(undefined)
    }
  }
  return { running, progress, setProgress, result, setResult, run }
}
