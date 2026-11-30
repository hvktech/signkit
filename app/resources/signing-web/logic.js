// Port of app/src/shared/esign-logic.ts (keep behaviour identical).
// Conditional visibility, formulas, validation.

const valueOf = (f, values) => (f.id in values ? values[f.id] : f.value)

export function isVisible(f, fields, values, depth = 0) {
  if (!f.showIf || depth > 8) return true
  const src = fields.find((x) => x.id === f.showIf.fieldId)
  if (!src) return true
  if (!isVisible(src, fields, values, depth + 1)) return false
  const v = valueOf(src, values) ?? (src.type === 'checkbox' ? 'false' : '')
  return v === f.showIf.equals
}

function parseExpr(src) {
  let i = 0
  const ws = () => { while (src[i] === ' ') i++ }
  const num = () => {
    ws()
    if (src[i] === '(') { i++; const v = add(); ws(); if (src[i++] !== ')') throw new Error('bad'); return v }
    if (src[i] === '-') { i++; return -num() }
    const m = /^\d+(\.\d+)?|^\.\d+/.exec(src.slice(i))
    if (!m) throw new Error('bad')
    i += m[0].length
    return Number(m[0])
  }
  const mul = () => {
    let v = num()
    for (;;) { ws(); const c = src[i]; if (c === '*' || c === '/') { i++; const r = num(); v = c === '*' ? v * r : v / r } else return v }
  }
  const add = () => {
    let v = mul()
    for (;;) { ws(); const c = src[i]; if (c === '+' || c === '-') { i++; const r = mul(); v = c === '+' ? v + r : v - r } else return v }
  }
  const v = add(); ws()
  if (i < src.length) throw new Error('bad')
  return v
}

export function computeFormula(f, fields, values) {
  if (!f.formula) return ''
  try {
    const expr = f.formula.replace(/\{([^}]+)\}/g, (_m, label) => {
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

export function effectiveValues(fields, values) {
  const out = {}
  for (const f of fields) out[f.id] = valueOf(f, values)
  for (const f of fields) if (f.type === 'formula') out[f.id] = computeFormula(f, fields, out)
  return out
}

export function isFilled(f, v) {
  if (f.type === 'checkbox') return v === 'true'
  return !!v && v.trim() !== ''
}

export function attachmentName(v) {
  const m = /;name=([^;]+)/.exec(v ?? '')
  return m ? decodeURIComponent(m[1]) : 'attachment'
}

export function validateField(f, v, fields, values) {
  if (!isVisible(f, fields, values)) return null
  if (f.type === 'formula') return null
  const name = f.label || f.type
  if (!isFilled(f, v)) return f.required ? `Please fill "${name}"` : null
  const val = String(v)
  const rule = f.validation
  const fail = (m) => rule?.message || m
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

export function validateRecipient(fields, recipientId, values) {
  const eff = effectiveValues(fields, values)
  const errs = {}
  for (const f of fields) {
    if (f.recipientId !== recipientId) continue
    const e = validateField(f, eff[f.id], fields, eff)
    if (e) errs[f.id] = e
  }
  return errs
}

export const normName = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase()
