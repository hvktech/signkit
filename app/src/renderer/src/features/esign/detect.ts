// Propose fields by scanning page text for cues like "Signature", "Date", "Name", "Initials".
import type { Field, FieldType } from '@shared/types'
import type { PdfDoc } from '@/lib/pdf'
import { FIELD_META, rid } from './lib'

const CUES: { re: RegExp; type: FieldType }[] = [
  { re: /\b(sign\s*here|signature|signed\s*by)\b/i, type: 'signature' },
  { re: /\binitials?\b/i, type: 'initials' },
  { re: /\bdate\b/i, type: 'date' },
  { re: /\b(full\s*name|printed?\s*name|name)\b/i, type: 'name' },
  { re: /\be-?mail\b/i, type: 'email' }
]

interface TextItem { str: string; transform: number[]; width: number; height: number }

export async function detectFields(doc: PdfDoc, recipientId: string, existing: Field[]): Promise<Field[]> {
  const out: Field[] = []
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p)
    const view = page.view
    const tc = await page.getTextContent()
    for (const raw of tc.items as unknown[]) {
      const it = raw as TextItem
      if (!it.str || it.str.length > 60) continue
      const cue = CUES.find((c) => c.re.test(it.str))
      if (!cue) continue
      const m = FIELD_META[cue.type]
      const [, , , , ex, ey] = it.transform
      const fontH = Math.abs(it.transform[3]) || it.height || 10
      const right = ex + it.width + 6
      let x: number, y: number
      if (right + m.w <= view[2] - 12) {
        x = right
        y = ey - (m.h - fontH) / 2 - 2
      } else {
        x = ex
        y = ey + fontH + 4
      }
      y = Math.max(view[1] + 4, Math.min(view[3] - m.h - 4, y))
      x = Math.max(view[0] + 4, Math.min(view[2] - m.w - 4, x))
      const field: Field = { id: rid(), type: cue.type, recipientId, page: p - 1, x, y, width: m.w, height: m.h, required: true, label: undefined }
      const overlaps = [...existing, ...out].some((f) => f.page === field.page &&
        f.x < field.x + field.width && field.x < f.x + f.width && f.y < field.y + field.height && field.y < f.y + f.height)
      if (!overlaps) out.push(field)
    }
  }
  return out
}
