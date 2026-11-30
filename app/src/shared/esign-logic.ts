// Smart-field logic shared by main (enforcement + sealing) and renderer (live UI):
// conditional visibility, formulas, validation, role helpers.
import type { Field, Recipient, RecipientRole } from './types'

export type Values = Record<string, string | undefined>

/** Roles that must act (and therefore are part of the signing order). */
export const isActorRole = (r: RecipientRole): boolean => r !== 'cc'
/** Roles that must have at least one field. */
export const needsFields = (r: RecipientRole): boolean => r === 'signer' || r === 'in-person'
export const roleLabel = (r: RecipientRole): string =>
  ({ signer: 'Signer', approver: 'Approver', viewer: 'Needs to view', cc: 'Gets a copy', 'in-person': 'In person' })[r] ?? r
export const doneLabel = (r: Recipient): string =>
  r.role === 'approver' ? 'Approved' : r.role === 'viewer' ? 'Viewed' : 'Signed'

/** Current value of a field: explicit override first, then the stored value. */
function valueOf(f: Field, values: Values): string | undefined {
  return f.id in values ? values[f.id] : f.value
}

export function isVisible(f: Field, fields: Field[], values: Values, depth = 0): boolean {
  if (!f.showIf || depth > 8) return true
  const src = fields.find((x) => x.id === f.showIf!.fieldId)
  if (!src) return true
  if (!isVisible(src, fields, values, depth + 1)) return false
  const v = valueOf(src, values) ?? (src.type === 'checkbox' ? 'false' : '')
  return v === f.showIf.equals
}

// ---- Formula: + - * / ( ) numbers and {Label} references. No eval. ----
function parseExpr(src: string): number {
  let i = 0
  const ws = (): void => { while (src[i] === ' ') i++ }
  const num = (): number => {
    ws()
    if (src[i] === '(') { i++; const v = add(); ws(); if (src[i++] !== ')') throw new Error('bad'); return v }
    if (src[i] === '-') { i++; return -num() }
    const m = /^\d+(\.\d+)?|^\.\d+/.exec(src.slice(i))
    if (!m) throw new Error('bad')
    i += m[0].length
    return Number(m[0])
  }
  const mul = (): number => {
    let v = num()
    for (;;) { ws(); const c = src[i]; if (c === '*' || c === '/') { i++; const r = num(); v = c === '*' ? v * r : v / r } else return v }
  }
  const add = (): number => {
    let v = mul()
    for (;;) { ws(); const c = src[i]; if (c === '+' || c === '-') { i++; const r = mul(); v = c === '+' ? v + r : v - r } else return v }
  }
  const v = add(); ws()
  if (i < src.length) throw new Error('bad')
  return v
}

export function computeFormula(f: Field, fields: Field[], values: Values): string {
  if (!f.formula) return ''
  try {
    const expr = f.formula.replace(/\{([^}]+)\}/g, (_m, label: string) => {
      const ref = fields.find((x) => x.id !== f.id && (x.label ?? '').trim().toLowerCase() === label.trim().toLowerCase())
      if (!ref) return '0'
      const raw = ref.type === 'formula' ? computeFormula(ref, fields.filter((x) => x.id !== f.id), values) : valueOf(ref, values)
      const n = Number(String(raw ?? '').replace(/[, ]/g, ''))
      return Number.isFinite(n) ? `(${n})` : '0'
    })
    const v = parseExpr(expr)
    if (!Number.isFinite(v)) return ''
    return String(Math.round(v * 100) / 100)
  } catch {
    return ''
  }
}

/** Effective values: own values + computed formulas, for all fields. */
export function effectiveValues(fields: Field[], values: Values): Values {
  const out: Values = {}
  for (const f of fields) out[f.id] = valueOf(f, values)
  for (const f of fields) if (f.type === 'formula') out[f.id] = computeFormula(f, fields, out)
  return out
}

export function isFilled(f: Field, v: string | undefined): boolean {
  if (f.type === 'checkbox') return v === 'true'
  return !!v && v.trim() !== ''
}

export function attachmentName(v?: string): string {
  const m = /;name=([^;]+)/.exec(v ?? '')
  return m ? decodeURIComponent(m[1]) : 'attachment'
}

/** Returns an error message, or null when the value is acceptable. */
export function validateField(f: Field, v: string | undefined, fields: Field[], values: Values): string | null {
  if (!isVisible(f, fields, values)) return null
  if (f.type === 'formula') return null
  const name = f.label || f.type
  if (!isFilled(f, v)) return f.required ? `Please fill "${name}"` : null
  const val = String(v)
  const rule = f.validation
  const fail = (m: string): string => rule?.message || m
  if (f.type === 'number' || rule?.kind === 'number') {
    const n = Number(val.replace(/,/g, ''))
    if (!Number.isFinite(n)) return fail(`"${name}" must be a number`)
    if (rule?.min != null && n < rule.min) return fail(`"${name}" must be at least ${rule.min}`)
    if (rule?.max != null && n > rule.max) return fail(`"${name}" must be at most ${rule.max}`)
  }
  if ((f.type === 'email' || rule?.kind === 'email') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim())) return fail(`"${name}" must be an email address`)
  if (rule?.kind === 'date' && Number.isNaN(Date.parse(val))) return fail(`"${name}" must be a date`)
  if (rule?.kind === 'regex' && rule.pattern) {
    try { if (!new RegExp(`^(?:${rule.pattern})$`).test(val)) return fail(`"${name}" is not in the expected format`) } catch { /* bad pattern: ignore */ }
  }
  if (f.type !== 'signature' && f.type !== 'initials' && f.type !== 'attachment') {
    if (rule?.minLength != null && val.length < rule.minLength) return fail(`"${name}" needs at least ${rule.minLength} characters`)
    if (rule?.maxLength != null && val.length > rule.maxLength) return fail(`"${name}" allows at most ${rule.maxLength} characters`)
  }
  if (f.type === 'attachment' && val.length > 14_000_000) return `"${name}" is too large (max 10 MB)`
  return null
}

/** Validate all of one recipient's fields. Returns the first error per field id. */
export function validateRecipient(fields: Field[], recipientId: string, values: Values): Record<string, string> {
  const eff = effectiveValues(fields, values)
  const errs: Record<string, string> = {}
  for (const f of fields) {
    if (f.recipientId !== recipientId) continue
    const e = validateField(f, eff[f.id], fields, eff)
    if (e) errs[f.id] = e
  }
  return errs
}

export const normName = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase()
