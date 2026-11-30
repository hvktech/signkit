// Shared helpers for the e-sign feature (renderer side).
import { isFilled } from '@shared/esign-logic'
import type { Envelope, EnvelopeStatus, Field, FieldType, Recipient, RecipientStatus } from '@shared/types'

export const invoke = <T = unknown>(ch: string, ...args: unknown[]): Promise<T> => window.api.invoke<T>(`esign:${ch}`, ...args)

export const RECIPIENT_COLORS = ['#4F55E6', '#E5484D', '#12A594', '#F76B15', '#8E4EC6', '#0090FF', '#D6409F', '#978365']
export const ME_COLOR = '#4F55E6'

export function nextColor(used: string[]): string {
  return RECIPIENT_COLORS.find((c) => !used.includes(c)) ?? RECIPIENT_COLORS[used.length % RECIPIENT_COLORS.length]
}

export function rid(): string {
  return Math.random().toString(36).slice(2, 11)
}

export const FIELD_META: Record<FieldType, { label: string; w: number; h: number }> = {
  signature: { label: 'Signature', w: 170, h: 46 },
  initials: { label: 'Initials', w: 64, h: 40 },
  name: { label: 'Full name', w: 160, h: 22 },
  email: { label: 'Email', w: 180, h: 22 },
  date: { label: 'Date signed', w: 100, h: 22 },
  text: { label: 'Text', w: 160, h: 22 },
  checkbox: { label: 'Checkbox', w: 18, h: 18 },
  dropdown: { label: 'Dropdown', w: 140, h: 22 },
  radio: { label: 'Radio group', w: 120, h: 48 },
  number: { label: 'Number', w: 90, h: 22 },
  formula: { label: 'Formula', w: 100, h: 22 },
  attachment: { label: 'Attachment', w: 170, h: 26 }
}

export function newField(type: FieldType, recipientId: string, page: number, x: number, y: number): Field {
  const m = FIELD_META[type]
  return {
    id: rid(), type, recipientId, page,
    x: x - m.w / 2, y: y - m.h / 2, width: m.w, height: m.h,
    required: type !== 'checkbox' && type !== 'formula',
    options: type === 'dropdown' || type === 'radio' ? ['Option 1', 'Option 2'] : undefined,
    formula: type === 'formula' ? '' : undefined
  }
}

export function today(): string {
  return new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
}

export function blankEnvelope(): Envelope {
  const now = new Date().toISOString()
  return {
    id: '', title: '', message: '', status: 'draft', createdAt: now, updatedAt: now,
    senderName: '', senderEmail: '', recipients: [], fields: [], originalHash: '', currentHash: '', pageCount: 0
  }
}

export function statusTone(s: EnvelopeStatus | RecipientStatus): 'neutral' | 'accent' | 'ok' | 'warn' | 'danger' {
  switch (s) {
    case 'completed':
    case 'signed':
      return 'ok'
    case 'sent':
    case 'viewed':
      return 'accent'
    case 'declined':
    case 'voided':
      return 'danger'
    case 'expired':
      return 'warn'
    default:
      return 'neutral'
  }
}

export const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft', sent: 'Waiting', completed: 'Completed', declined: 'Declined', voided: 'Voided', expired: 'Expired',
  pending: 'Not sent yet', viewed: 'Viewed', signed: 'Signed'
}

export function fmtDate(iso?: string): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export function progress(env: Envelope): { done: number; total: number } {
  const actors = env.recipients.filter((r: Recipient) => r.role !== 'cc')
  return { done: actors.filter((r) => r.status === 'signed').length, total: actors.length }
}

export function toU8(d: unknown): Uint8Array {
  return d instanceof Uint8Array ? d : new Uint8Array(d as ArrayBuffer)
}

export function fieldFilled(f: Field, v: string | undefined): boolean {
  return isFilled(f, v)
}
