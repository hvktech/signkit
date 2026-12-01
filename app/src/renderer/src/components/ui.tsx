// Shared UI primitives. Every feature uses these so the app looks consistent.
import { forwardRef, useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'
import { create } from 'zustand'
import { X, CheckCircle2, AlertTriangle, Info, Loader2, Upload } from 'lucide-react'

export function cx(...c: (string | false | null | undefined)[]): string {
  return c.filter(Boolean).join(' ')
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; loading?: boolean; icon?: ReactNode }
>(function Button({ variant = 'secondary', size = 'md', loading, icon, className, children, disabled, ...rest }, ref) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-all select-none',
        'disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap',
        size === 'sm' && 'h-8 px-3.5 text-[13px]',
        size === 'md' && 'h-10 px-4.5 text-sm',
        size === 'lg' && 'h-12 px-6 text-[15px]',
        variant === 'primary' && 'bg-accent text-accent-ink shadow-glow hover:brightness-110 hover:-translate-y-px active:translate-y-0',
        variant === 'secondary' && 'bg-panel border border-line text-ink hover:border-orange/60 hover:bg-sunken',
        variant === 'ghost' && 'text-muted hover:text-ink hover:bg-sunken',
        variant === 'danger' && 'bg-danger text-white hover:brightness-110 shadow-[0_8px_20px_-8px_var(--danger)]',
        className
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  )
})

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest },
  ref
) {
  return (
    <input
      ref={ref}
      className={cx(
        'h-10 w-full rounded-full border border-transparent bg-sunken px-4 text-sm text-ink placeholder:text-faint',
        'focus:outline-none focus:border-orange focus:bg-panel focus:ring-4 focus:ring-orange/15',
        className
      )}
      {...rest}
    />
  )
})

export function Select({
  value, onChange, options, className
}: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; className?: string }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cx('h-10 rounded-full border border-transparent bg-sunken px-3.5 text-sm text-ink focus:outline-none focus:border-orange focus:ring-4 focus:ring-orange/15', className)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[13px] font-medium text-ink">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  )
}

export function Card({ className, children, onClick }: { className?: string; children: ReactNode; onClick?: () => void }) {
  return (
    <div
      onClick={onClick}
      className={cx('rounded-[var(--radius-card)] border border-line/70 bg-panel shadow-card', onClick && 'cursor-pointer hover:border-orange/60 hover:-translate-y-0.5 transition-all', className)}
    >
      {children}
    </div>
  )
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'accent' | 'ok' | 'warn' | 'danger'; children: ReactNode }) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold',
        tone === 'neutral' && 'bg-sunken text-muted ring-1 ring-line',
        tone === 'accent' && 'bg-sky/30 text-ink dark:bg-sky/25',
        tone === 'ok' && 'bg-lime text-lime-ink',
        tone === 'warn' && 'bg-peach text-[#1b2440]',
        tone === 'danger' && 'bg-danger/15 text-danger'
      )}
    >
      {children}
    </span>
  )
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 pb-7">
      <div>
        <h1 className="text-[28px] font-bold tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Modal({
  open, onClose, title, children, footer, width = 520
}: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; width?: number }) {
  useEffect(() => {
    const k = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose() }
    if (open) window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b1220]/45 backdrop-blur-sm p-6" onMouseDown={onClose}>
      <div
        className="max-h-full overflow-auto rounded-[28px] border border-line bg-panel shadow-2xl"
        style={{ width }}
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={title}
      >
        <div className="flex items-center justify-between px-6 pb-2 pt-5">
          <h2 className="text-[17px] font-bold tracking-tight">{title}</h2>
          <button onClick={onClose} className="grid size-9 place-items-center rounded-full border border-line text-muted hover:border-orange hover:text-ink" aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
        <div className="px-6 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 bg-sunken/60 px-6 py-4">{footer}</div>}
      </div>
    </div>
  )
}

export function Empty({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[var(--radius-card)] border-2 border-dashed border-line bg-panel/60 px-6 py-16 text-center">
      <div className="mb-4 grid size-16 place-items-center rounded-[20px] bg-grad-peach text-[#1b2440] shadow-card">{icon}</div>
      <div className="text-[15px] font-bold">{title}</div>
      <p className="mt-1 max-w-sm text-sm text-muted">{text}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

// ---- Toasts ----
type Toast = { id: number; tone: 'ok' | 'error' | 'info'; text: string }
const useToasts = create<{ items: Toast[]; push: (t: Omit<Toast, 'id'>) => void; drop: (id: number) => void }>((set) => ({
  items: [],
  push: (t) => {
    const id = Date.now() + Math.random()
    set((s) => ({ items: [...s.items, { ...t, id }] }))
    setTimeout(() => set((s) => ({ items: s.items.filter((i) => i.id !== id) })), 4500)
  },
  drop: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) }))
}))

export const toast = {
  ok: (text: string) => useToasts.getState().push({ tone: 'ok', text }),
  error: (text: string | unknown) =>
    useToasts.getState().push({ tone: 'error', text: typeof text === 'string' ? text : (text as Error)?.message ?? String(text) }),
  info: (text: string) => useToasts.getState().push({ tone: 'info', text })
}

export function Toaster() {
  const { items, drop } = useToasts()
  return (
    <div className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2">
      {items.map((t) => (
        <div key={t.id} className="flex max-w-sm items-start gap-2.5 rounded-2xl border border-line bg-panel px-4 py-3 text-sm shadow-card">
          {t.tone === 'ok' && <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" />}
          {t.tone === 'error' && <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />}
          {t.tone === 'info' && <Info className="mt-0.5 size-4 shrink-0 text-accent" />}
          <span className="flex-1">{t.text}</span>
          <button onClick={() => drop(t.id)} className="text-faint hover:text-ink"><X className="size-3.5" /></button>
        </div>
      ))}
    </div>
  )
}

/** Drag-and-drop / click file zone. Returns files as {name, data}. */
export function DropZone({
  onFiles, multiple, accept = '.pdf', label, hint
}: { onFiles: (f: { name: string; data: Uint8Array }[]) => void; multiple?: boolean; accept?: string; label?: string; hint?: string }) {
  const read = async (list: FileList | null): Promise<void> => {
    if (!list?.length) return
    const files = await Promise.all(Array.from(list).map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })))
    onFiles(multiple ? files : files.slice(0, 1))
  }
  return (
    <label
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); read(e.dataTransfer.files) }}
      className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border-2 border-dashed border-orange/40 bg-panel px-6 py-14 text-center transition-colors hover:border-orange hover:bg-accent-soft/50 focus-within:border-orange"
    >
      <input type="file" className="hidden" accept={accept} multiple={multiple} onChange={(e) => read(e.target.files)} />
      <div className="mb-1 grid size-14 place-items-center rounded-full bg-accent text-accent-ink shadow-glow"><Upload className="size-6" /></div>
      <div className="text-[15px] font-bold">{label ?? (multiple ? 'Drop PDFs here or click to choose' : 'Drop a PDF here or click to choose')}</div>
      <div className="text-xs text-muted">{hint ?? 'Processed on this computer. Nothing is uploaded.'}</div>
    </label>
  )
}

/** Counts per day for the last `days` days (oldest first) from a list of ISO dates. */
export function dailyCounts(dates: string[], days = 7): number[] {
  const out = new Array(days).fill(0) as number[]
  const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - (days - 1))
  for (const d of dates) {
    const i = Math.floor((Date.parse(d) - start.getTime()) / 86400000)
    if (i >= 0 && i < days) out[i]++
  }
  return out
}

/** Small decorative smooth area chart (inline SVG, no library). */
export function Sparkline({ values, height = 56, className, label }: { values: number[]; height?: number; className?: string; label?: string }) {
  const w = 300, h = height, pad = 6
  const max = Math.max(1, ...values)
  const pts = values.map((v, i) => [pad + (i * (w - pad * 2)) / Math.max(1, values.length - 1), h - pad - (v / max) * (h - pad * 2 - 6)] as const)
  let d = `M${pts[0][0]},${pts[0][1]}`
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], mx = (x0 + x1) / 2
    d += ` C${mx},${y0} ${mx},${y1} ${x1},${y1}`
  }
  const last = pts[pts.length - 1]
  const id = `spk${values.join('')}${height}`
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={cx('w-full', className)} style={{ height: h }} role="img" aria-label={label ?? 'Activity chart'}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--c-orange)" stopOpacity=".35" />
          <stop offset="100%" stopColor="var(--c-orange)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${d} L${last[0]},${h} L${pts[0][0]},${h} Z`} fill={`url(#${id})`} />
      <path d={d} fill="none" stroke="var(--c-orange)" strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Stat tile in the three reference styles. */
export function StatTile({ tone, label, value, className }: { tone: 'navy' | 'lime' | 'white'; label: string; value: ReactNode; className?: string }) {
  return (
    <div className={cx('rounded-2xl px-3.5 py-3',
      tone === 'navy' && 'bg-navy text-navy-ink',
      tone === 'lime' && 'bg-lime text-lime-ink',
      tone === 'white' && 'bg-white text-[#1b2440]', className)}>
      <div className="text-[22px] font-extrabold leading-none tracking-tight">{value}</div>
      <div className={cx('mt-1.5 text-[11.5px] font-semibold', tone === 'navy' ? 'text-white/75' : 'text-[#1b2440]/70')}>{label}</div>
    </div>
  )
}
