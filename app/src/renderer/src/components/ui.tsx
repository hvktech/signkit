// Shared UI primitives. Every feature uses these so the app looks consistent.
import { forwardRef, useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'
import { create } from 'zustand'
import { X, CheckCircle2, AlertTriangle, Info, Loader2 } from 'lucide-react'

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
        'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors select-none',
        'disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap',
        size === 'sm' && 'h-8 px-3 text-[13px]',
        size === 'md' && 'h-9 px-3.5 text-sm',
        size === 'lg' && 'h-11 px-5 text-[15px]',
        variant === 'primary' && 'bg-accent text-accent-ink hover:brightness-110 shadow-sm',
        variant === 'secondary' && 'bg-panel border border-line text-ink hover:bg-sunken',
        variant === 'ghost' && 'text-muted hover:text-ink hover:bg-sunken',
        variant === 'danger' && 'bg-danger text-white hover:brightness-110',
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
        'h-9 w-full rounded-lg border border-line bg-panel px-3 text-sm text-ink placeholder:text-faint',
        'focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/20',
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
      className={cx('h-9 rounded-lg border border-line bg-panel px-2.5 text-sm text-ink focus:outline-none focus:border-accent', className)}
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
      className={cx('rounded-[var(--radius-card)] border border-line bg-panel', onClick && 'cursor-pointer hover:border-accent/50 transition-colors', className)}
    >
      {children}
    </div>
  )
}

export function Badge({ tone = 'neutral', children }: { tone?: 'neutral' | 'accent' | 'ok' | 'warn' | 'danger'; children: ReactNode }) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
        tone === 'neutral' && 'bg-sunken text-muted',
        tone === 'accent' && 'bg-accent-soft text-accent',
        tone === 'ok' && 'bg-ok/12 text-ok',
        tone === 'warn' && 'bg-warn/12 text-warn',
        tone === 'danger' && 'bg-danger/12 text-danger'
      )}
    >
      {children}
    </span>
  )
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-4 pb-6">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight text-ink">{title}</h1>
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px] p-6" onMouseDown={onClose}>
      <div
        className="max-h-full overflow-auto rounded-2xl border border-line bg-panel shadow-2xl"
        style={{ width }}
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={title}
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-muted hover:bg-sunken hover:text-ink" aria-label="Close">
            <X className="size-4" />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  )
}

export function Empty({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[var(--radius-card)] border border-dashed border-line px-6 py-16 text-center">
      <div className="mb-3 text-faint">{icon}</div>
      <div className="font-medium">{title}</div>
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
        <div key={t.id} className="flex max-w-sm items-start gap-2.5 rounded-xl border border-line bg-panel px-4 py-3 text-sm shadow-lg">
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
      className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border-2 border-dashed border-line bg-panel px-6 py-14 text-center transition-colors hover:border-accent hover:bg-accent-soft/40"
    >
      <input type="file" className="hidden" accept={accept} multiple={multiple} onChange={(e) => read(e.target.files)} />
      <div className="text-[15px] font-medium">{label ?? (multiple ? 'Drop PDFs here or click to choose' : 'Drop a PDF here or click to choose')}</div>
      <div className="text-xs text-muted">{hint ?? 'Processed on this computer. Nothing is uploaded.'}</div>
    </label>
  )
}
