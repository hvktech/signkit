// Edit envelope recipients: name, email, role, signing order, colour and optional access code.
import { useState } from 'react'
import { Plus, Trash2, KeyRound, GripVertical, UserPlus } from 'lucide-react'
import type { Profile, Recipient, RecipientRole } from '@shared/types'
import { Button, Input, Select, cx } from '@/components/ui'
import { nextColor, rid } from './lib'

export default function RecipientEditor({ recipients, onChange, sequential, onSequential }: {
  recipients: Recipient[]
  onChange: (r: Recipient[]) => void
  sequential: boolean
  onSequential: (v: boolean) => void
}) {
  const [codeOpen, setCodeOpen] = useState<Record<string, boolean>>({})
  const add = (preset?: Partial<Recipient>): void => {
    const order = sequential ? Math.max(0, ...recipients.map((r) => r.order)) + 1 : 1
    onChange([...recipients, { id: rid(), name: '', email: '', role: 'signer', order, status: 'pending', color: nextColor(recipients.map((r) => r.color)), ...preset }])
  }
  const addMe = async (): Promise<void> => {
    const p = await window.api.invoke<Profile>('profile:get')
    add({ name: p.name, email: p.email })
  }
  const set = (id: string, patch: Partial<Recipient>): void => onChange(recipients.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  const remove = (id: string): void => onChange(recipients.filter((r) => r.id !== id))

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <label className="flex items-center gap-2 text-[13px] text-muted">
          <input type="checkbox" checked={sequential} className="accent-[var(--color-accent)]" onChange={(e) => {
            onSequential(e.target.checked)
            onChange(recipients.map((r, i) => ({ ...r, order: e.target.checked ? i + 1 : 1 })))
          }} />
          Set signing order
        </label>
        <Button size="sm" variant="ghost" icon={<UserPlus className="size-4" />} onClick={addMe}>Add me</Button>
      </div>
      {recipients.map((r, i) => (
        <div key={r.id} className="rounded-xl border border-line bg-panel p-3" style={{ boxShadow: `inset 3px 0 0 ${r.color}` }}>
          <div className="flex items-center gap-2">
            {sequential ? (
              <Input type="number" min={1} value={r.order} onChange={(e) => set(r.id, { order: Math.max(1, Number(e.target.value) || 1) })} className="w-14 text-center" aria-label="Signing order" />
            ) : (
              <GripVertical className="size-4 text-faint" />
            )}
            <Input placeholder="Full name" value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} aria-label={`Recipient ${i + 1} name`} />
            <Input placeholder={r.role === 'in-person' ? 'Email (optional)' : 'email@example.com'} type="email" value={r.email} onChange={(e) => set(r.id, { email: e.target.value })} aria-label={`Recipient ${i + 1} email`} />
            <Select value={r.role} onChange={(v) => set(r.id, { role: v as RecipientRole })} className="w-36"
              options={[{ value: 'signer', label: 'Needs to sign' }, { value: 'in-person', label: 'Signs in person' }, { value: 'approver', label: 'Approver' }, { value: 'viewer', label: 'Needs to view' }, { value: 'cc', label: 'Gets a copy' }]} />
            <button onClick={() => setCodeOpen({ ...codeOpen, [r.id]: !codeOpen[r.id] })}
              className={cx('grid size-9 shrink-0 place-items-center rounded-lg hover:bg-sunken', r.accessCode ? 'text-accent' : 'text-muted')}
              aria-label="Access code" title="Access code">
              <KeyRound className="size-4" />
            </button>
            <button onClick={() => remove(r.id)} className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-sunken hover:text-danger" aria-label="Remove recipient">
              <Trash2 className="size-4" />
            </button>
          </div>
          {r.role === 'in-person' && <div className="mt-2 pl-16 text-xs text-muted">Signs on this computer when it’s their turn. No email is sent to them.</div>}
          {(r.role === 'approver' || r.role === 'viewer') && <div className="mt-2 pl-16 text-xs text-muted">{r.role === 'approver' ? 'Approves the document. Fields are optional.' : 'Must open and confirm they reviewed it. No fields needed.'}</div>}
          {(codeOpen[r.id] || r.accessCode) && r.role !== 'in-person' && (
            <div className="mt-2 flex items-center gap-2 pl-16">
              <Input placeholder="Optional access code (share it separately)" value={r.accessCode ?? ''} onChange={(e) => set(r.id, { accessCode: e.target.value || undefined })} className="max-w-xs" />
              <span className="text-xs text-muted">They must enter it to open the document.</span>
            </div>
          )}
        </div>
      ))}
      <Button variant="secondary" icon={<Plus className="size-4" />} onClick={() => add()} className="self-start">Add recipient</Button>
    </div>
  )
}
