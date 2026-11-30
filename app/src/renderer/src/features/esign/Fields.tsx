// Field placement (FieldBox, FieldPalette) and field filling (FieldFill, FieldValueView).
import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { PenLine, Type, CalendarDays, CheckSquare, ChevronDown, AtSign, User, Signature, Check, Trash2, CircleDot, Hash, Sigma, Paperclip } from 'lucide-react'
import { attachmentName } from '@shared/esign-logic'
import type { Field, FieldType, Recipient } from '@shared/types'
import { cx, toast } from '@/components/ui'
import { FIELD_META } from './lib'
import { toScreen, type PageGeom } from './PdfPagesView'

export const FIELD_ICON: Record<FieldType, ReactNode> = {
  signature: <Signature className="size-4" />,
  initials: <PenLine className="size-4" />,
  name: <User className="size-4" />,
  email: <AtSign className="size-4" />,
  date: <CalendarDays className="size-4" />,
  text: <Type className="size-4" />,
  checkbox: <CheckSquare className="size-4" />,
  dropdown: <ChevronDown className="size-4" />,
  radio: <CircleDot className="size-4" />,
  number: <Hash className="size-4" />,
  formula: <Sigma className="size-4" />,
  attachment: <Paperclip className="size-4" />
}

export const FIELD_MIME = 'application/x-signkit-field'

export function FieldPalette({ types, color, armed, onArm }: {
  types: FieldType[]
  color: string
  armed?: FieldType | null
  onArm?: (t: FieldType | null) => void
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {types.map((t) => (
        <button
          key={t}
          draggable
          onDragStart={(e) => { e.dataTransfer.setData(FIELD_MIME, t); e.dataTransfer.effectAllowed = 'copy' }}
          onClick={() => onArm?.(armed === t ? null : t)}
          className={cx(
            'group flex h-10 items-center gap-2.5 rounded-lg border bg-panel px-3 text-left text-[13px] font-medium transition-colors cursor-grab active:cursor-grabbing',
            armed === t ? 'border-accent ring-2 ring-accent/20' : 'border-line hover:border-ink/20'
          )}
          aria-pressed={armed === t}
          title="Drag onto the page, or click then click on the page"
        >
          <span className="grid size-6 place-items-center rounded-md text-white" style={{ background: color }}>{FIELD_ICON[t]}</span>
          {FIELD_META[t].label}
        </button>
      ))}
    </div>
  )
}

function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}

/** Movable / resizable field rectangle on a page. All geometry callbacks are in PDF units. */
export function FieldBox({ field, geom, color, selected, onSelect, onChange, onDelete, children, label }: {
  field: Field
  geom: PageGeom
  color: string
  selected?: boolean
  onSelect?: () => void
  onChange: (patch: Partial<Field>) => void
  onDelete?: () => void
  children?: ReactNode
  label?: string
}) {
  const s = toScreen(geom, field)
  const drag = useRef<{ mode: 'move' | 'resize'; sx: number; sy: number; f: Field } | null>(null)
  const pw = geom.view[2] - geom.view[0]
  const ph = geom.view[3] - geom.view[1]

  const down = (mode: 'move' | 'resize') => (e: PointerEvent) => {
    const t = e.target as HTMLElement
    if (mode === 'move' && t.closest('input,select,textarea,button,[data-nodrag]')) return
    e.stopPropagation()
    e.preventDefault()
    onSelect?.()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { mode, sx: e.clientX, sy: e.clientY, f: { ...field } }
  }
  const move = (e: PointerEvent): void => {
    const d = drag.current
    if (!d) return
    const dx = (e.clientX - d.sx) / geom.scale
    const dy = (e.clientY - d.sy) / geom.scale
    if (d.mode === 'move') {
      const x = Math.max(geom.view[0], Math.min(geom.view[0] + pw - d.f.width, d.f.x + dx))
      const y = Math.max(geom.view[1], Math.min(geom.view[1] + ph - d.f.height, d.f.y - dy))
      onChange({ x, y })
    } else {
      const width = Math.max(12, d.f.width + dx)
      const height = Math.max(10, d.f.height + dy)
      onChange({ width, height, y: d.f.y + d.f.height - height })
    }
  }
  const up = (): void => { drag.current = null }
  const key = (e: KeyboardEvent): void => {
    if ((e.target as HTMLElement).closest('input,select,textarea')) return
    const step = e.shiftKey ? 10 : 1
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); onDelete?.() }
    else if (e.key === 'ArrowLeft') onChange({ x: field.x - step })
    else if (e.key === 'ArrowRight') onChange({ x: field.x + step })
    else if (e.key === 'ArrowUp') onChange({ y: field.y + step })
    else if (e.key === 'ArrowDown') onChange({ y: field.y - step })
    else return
    e.preventDefault()
  }

  const style: CSSProperties = {
    left: s.left, top: s.top, width: s.width, height: s.height,
    borderColor: color, background: hexA(color, selected ? 0.16 : 0.1)
  }
  return (
    <div
      tabIndex={0}
      role="button"
      aria-label={`${FIELD_META[field.type].label} field`}
      onPointerDown={down('move')}
      onPointerMove={move}
      onPointerUp={up}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={key}
      className={cx('absolute flex items-center rounded-[4px] border-[1.5px] text-[11px] font-medium outline-none cursor-move select-none', selected && 'shadow-lg')}
      style={{ ...style, color, boxShadow: selected ? `0 0 0 3px ${hexA(color, 0.25)}` : undefined }}
    >
      {children ?? (
        <span className="flex min-w-0 items-center gap-1 px-1.5">
          {field.type !== 'checkbox' && FIELD_ICON[field.type]}
          {field.type !== 'checkbox' && s.width > 60 && <span className="truncate">{label ?? field.label ?? FIELD_META[field.type].label}{field.required ? ' *' : ''}</span>}
        </span>
      )}
      {selected && onDelete && (
        <button
          data-nodrag
          onClick={(e) => { e.stopPropagation(); onDelete() }}
          className="absolute -top-3 -right-3 grid size-6 place-items-center rounded-full border border-line bg-panel text-muted shadow hover:text-danger"
          aria-label="Delete field"
        >
          <Trash2 className="size-3.5" />
        </button>
      )}
      <div
        onPointerDown={down('resize')}
        onPointerMove={move}
        onPointerUp={up}
        className="absolute -right-1 -bottom-1 size-2.5 cursor-nwse-resize rounded-sm border border-white"
        style={{ background: color }}
        aria-hidden
      />
    </div>
  )
}

/** Read-only display of a filled value positioned on the page. */
export function FieldValueView({ field, geom }: { field: Field; geom: PageGeom }) {
  const s = toScreen(geom, field)
  if (!field.value) return null
  return (
    <div className="pointer-events-none absolute flex items-center" style={{ ...s }}>
      <ValueContent field={field} value={field.value} geom={geom} />
    </div>
  )
}

export function ValueContent({ field, value, geom }: { field: Field; value: string; geom: PageGeom }) {
  if (field.type === 'signature' || field.type === 'initials')
    return <img src={value} alt="" className="h-full w-full object-contain" draggable={false} />
  if (field.type === 'checkbox') return value === 'true' ? <Check className="h-full w-full text-[#1a1b24]" strokeWidth={3} /> : null
  if (field.type === 'radio') return <RadioList field={field} value={value} geom={geom} />
  if (field.type === 'attachment') {
    return <span className="flex items-center gap-1 truncate px-[2px] text-[#3340b0]" style={{ fontSize: Math.min(10, field.height * 0.7) * geom.scale }}><Paperclip className="size-3 shrink-0" />{attachmentName(value)}</span>
  }
  return (
    <span className="truncate px-[2px] text-[#14141e]" style={{ fontSize: Math.min(12, field.height * 0.7) * geom.scale, fontFamily: 'Helvetica, Arial, sans-serif' }}>
      {value}
    </span>
  )
}

/** Interactive fill widget for a signer's own field. */
export function FieldFill({ field, geom, value, color, active, onChange, onSign, onFocus }: {
  field: Field
  geom: PageGeom
  value?: string
  color: string
  active?: boolean
  onChange: (v: string) => void
  onSign: () => void
  onFocus?: () => void
}) {
  const s = toScreen(geom, field)
  const filled = field.type === 'checkbox' ? value === 'true' : !!value
  const fontSize = Math.min(12, field.height * 0.7) * geom.scale
  const base = cx(
    'absolute flex items-center rounded-[4px] border-[1.5px] transition-shadow',
    active && 'ring-4'
  )
  const style: CSSProperties = {
    ...s,
    borderColor: filled ? 'transparent' : color,
    borderStyle: filled ? 'dashed' : 'solid',
    background: filled ? 'transparent' : hexA(color, 0.12),
    ['--tw-ring-color' as string]: hexA(color, 0.3)
  }
  const common = { 'data-field-id': field.id, onFocus } as const

  if (field.type === 'signature' || field.type === 'initials') {
    return (
      <button {...common} className={cx(base, 'justify-center hover:brightness-95')} style={{ ...style, borderColor: filled ? hexA(color, 0.35) : color }} onClick={onSign} aria-label={`${field.type}${field.required ? ' (required)' : ''}`}>
        {filled ? (
          <img src={value} alt="" className="h-full w-full object-contain" />
        ) : (
          <span className="flex items-center gap-1 text-[11px] font-semibold" style={{ color }}>{FIELD_ICON[field.type]}{s.width > 70 && (field.type === 'signature' ? 'Sign' : 'Initial')}</span>
        )}
      </button>
    )
  }
  if (field.type === 'radio') {
    return (
      <div {...common} role="radiogroup" aria-label={field.label || 'Choose one'} tabIndex={-1} className={cx(base, 'items-stretch bg-white/70')} style={{ ...style, background: 'rgba(255,255,255,.7)', borderColor: filled ? hexA(color, 0.35) : color }}>
        <RadioList field={field} value={value} geom={geom} onPick={onChange} />
      </div>
    )
  }
  if (field.type === 'formula') {
    return (
      <div {...common} className={cx(base, 'px-[2px] text-[#14141e]')} style={{ ...style, borderStyle: 'dotted', borderColor: color, background: hexA(color, 0.06), fontSize, fontFamily: 'Helvetica, Arial, sans-serif' }} title={`= ${field.formula ?? ''}`} aria-label={`${field.label || 'Calculated'}: ${value ?? ''}`}>
        {value || <span className="opacity-40">=</span>}
      </div>
    )
  }
  if (field.type === 'attachment') {
    return (
      <label {...common} tabIndex={0} className={cx(base, 'cursor-pointer gap-1 px-1.5 text-[11px] font-semibold')} style={{ ...style, color, borderColor: filled ? hexA(color, 0.35) : color, background: filled ? 'rgba(255,255,255,.7)' : style.background }}>
        <Paperclip className="size-3.5 shrink-0" />
        <span className="truncate">{filled ? attachmentName(value) : field.label || 'Attach file'}</span>
        <input type="file" className="hidden" onChange={async (e) => {
          const file = e.target.files?.[0]
          if (!file) return
          if (file.size > 10 * 1024 * 1024) { toast.error('Files up to 10 MB can be attached.'); return }
          const b64 = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] ?? ''); r.readAsDataURL(file) })
          onChange(`data:${file.type || 'application/octet-stream'};name=${encodeURIComponent(file.name)};base64,${b64}`)
        }} />
      </label>
    )
  }
  if (field.type === 'checkbox') {
    return (
      <button {...common} className={cx(base, 'justify-center bg-white')} style={{ ...style, background: '#fff', borderColor: color, borderStyle: 'solid' }} onClick={() => onChange(filled ? 'false' : 'true')} role="checkbox" aria-checked={filled} aria-label={field.label || 'Checkbox'}>
        {filled && <Check className="h-full w-full text-[#1a1b24]" strokeWidth={3} />}
      </button>
    )
  }
  if (field.type === 'dropdown') {
    return (
      <select {...common} value={value ?? ''} onChange={(e) => onChange(e.target.value)} className={cx(base, 'px-1 text-[#14141e]')} style={{ ...style, fontSize, background: filled ? 'rgba(255,255,255,.6)' : style.background }} aria-label={field.label || 'Choose'}>
        <option value="">{field.label || 'Choose…'}</option>
        {(field.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    )
  }
  return (
    <input
      {...common}
      value={value ?? ''}
      readOnly={field.type === 'date'}
      onClick={() => { if (field.type === 'date' && !value) onChange(new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })) }}
      onChange={(e) => onChange(e.target.value)}
      placeholder={field.label || FIELD_META[field.type].label}
      className={cx(base, 'px-[2px] text-[#14141e] placeholder:text-[#14141e]/40 focus:outline-none')}
      style={{ ...style, fontSize, fontFamily: 'Helvetica, Arial, sans-serif' }}
      aria-label={field.label || FIELD_META[field.type].label}
      type={field.type === 'email' ? 'email' : 'text'}
      inputMode={field.type === 'number' ? 'decimal' : undefined}
    />
  )
}

export function RecipientDot({ r, size = 10 }: { r: Pick<Recipient, 'color'>; size?: number }) {
  return <span className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: r.color }} />
}

/** Vertical list of radio options laid out inside the field box. */
export function RadioList({ field, value, geom, onPick }: { field: Field; value?: string; geom: PageGeom; onPick?: (v: string) => void }) {
  const opts = field.options ?? []
  const rowH = (field.height / Math.max(1, opts.length)) * geom.scale
  const size = Math.min(10 * geom.scale, rowH * 0.7)
  return (
    <div className="flex h-full w-full flex-col">
      {opts.map((o) => (
        <button key={o} type="button" disabled={!onPick} onClick={() => onPick?.(o)} role="radio" aria-checked={value === o}
          className="flex min-h-0 flex-1 items-center gap-1 px-[2px] text-left text-[#14141e] disabled:cursor-default"
          style={{ fontSize: size, fontFamily: 'Helvetica, Arial, sans-serif' }}>
          <span className="grid shrink-0 place-items-center rounded-full border border-[#1a1b24]" style={{ width: size, height: size }}>
            {value === o && <span className="rounded-full bg-[#1a1b24]" style={{ width: size * 0.55, height: size * 0.55 }} />}
          </span>
          <span className="truncate">{o}</span>
        </button>
      ))}
    </div>
  )
}
