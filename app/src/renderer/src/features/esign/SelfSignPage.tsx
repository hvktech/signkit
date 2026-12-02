// Sign a PDF yourself: place fields, fill them, save a digitally sealed copy.
import { useEffect, useState } from 'react'
import { Download, RotateCcw, FileText, Check } from 'lucide-react'
import type { Field, FieldType, Profile } from '@shared/types'
import { Button, Card, DropZone, PageHeader, cx, toast } from '@/components/ui'
import { stripExt } from '@/lib/pdf'
import PdfPagesView from './PdfPagesView'
import { FieldBox, FieldPalette, FIELD_MIME } from './Fields'
import SignatureDialog from './SignatureDialog'
import { ME_COLOR, invoke, newField, toU8, today } from './lib'

const TYPES: FieldType[] = ['signature', 'initials', 'date', 'name', 'text', 'checkbox']

let pendingSelfSign: { name: string; data: Uint8Array } | null = null
/** A file handed over from the desktop radial ("Sign"); picked up when the page opens. */
export function setPendingSelfSign(f: { name: string; data: Uint8Array }): void { pendingSelfSign = f }

export default function SelfSignPage() {
  const [file, setFile] = useState<{ name: string; data: Uint8Array } | null>(() => {
    const f = pendingSelfSign; pendingSelfSign = null
    return f ? { name: f.name, data: new Uint8Array(f.data) } : null
  })
  const [fields, setFields] = useState<Field[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [armed, setArmed] = useState<FieldType | null>(null)
  const [sigFor, setSigFor] = useState<Field | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [busy, setBusy] = useState(false)
  const [savedPath, setSavedPath] = useState<string | null>(null)

  useEffect(() => { window.api.invoke<Profile>('profile:get').then(setProfile) }, [])

  const update = (id: string, p: Partial<Field>): void => setFields((fs) => fs.map((f) => (f.id === id ? { ...f, ...p } : f)))

  const place = (type: FieldType, page: number, x: number, y: number): void => {
    const f = newField(type, 'me', page, x, y)
    f.required = false
    if (type === 'date') f.value = today()
    if (type === 'name') f.value = profile?.name || ''
    if (type === 'checkbox') f.value = 'true'
    if (type === 'signature' && profile?.savedSignature) f.value = profile.savedSignature
    if (type === 'initials' && profile?.savedInitials) f.value = profile.savedInitials
    setFields((fs) => [...fs, f])
    setSelected(f.id)
    setArmed(null)
    if ((type === 'signature' || type === 'initials') && !f.value) setSigFor(f)
  }

  const save = async (): Promise<void> => {
    if (!file) return
    const filled = fields.filter((f) => f.value)
    if (!filled.length) return toast.error('Add at least one field first')
    setBusy(true)
    try {
      const out = toU8(await invoke('selfSign', file.data, filled, file.name))
      const p = await window.api.invoke<string | null>('fs:save', { name: `${stripExt(file.name)} (signed).pdf`, data: out })
      if (p) { setSavedPath(p); toast.ok('Signed PDF saved. A copy is kept in History.') }
    } catch (e) { toast.error(e) } finally { setBusy(false) }
  }

  const content = (f: Field): React.ReactNode => {
    if (f.type === 'signature' || f.type === 'initials') {
      return f.value
        ? <img src={f.value} alt="" className="pointer-events-none h-full w-full object-contain" draggable={false} />
        : <button data-nodrag onClick={() => setSigFor(f)} className="h-full w-full text-[11px] font-semibold" style={{ color: ME_COLOR }}>Click to sign</button>
    }
    if (f.type === 'checkbox') {
      return <button data-nodrag onClick={() => update(f.id, { value: f.value === 'true' ? 'false' : 'true' })} className="grid h-full w-full place-items-center bg-white" aria-label="Toggle checkbox">
        {f.value === 'true' && <Check className="h-full w-full text-[#1a1b24]" strokeWidth={3} />}
      </button>
    }
    return <input value={f.value ?? ''} onChange={(e) => update(f.id, { value: e.target.value })}
      placeholder={f.type === 'text' ? 'Type here' : ''} aria-label={f.type}
      className="h-full w-full bg-transparent px-[2px] text-[#14141e] placeholder:text-[#14141e]/40 focus:outline-none"
      style={{ fontFamily: 'Helvetica, Arial, sans-serif' }} />
  }

  return (
    <div className="mx-auto max-w-[1180px]">
      <PageHeader title="Sign myself" subtitle="Add your signature to a PDF and save a digitally sealed copy."
        actions={file && <>
          <Button variant="ghost" icon={<RotateCcw className="size-4" />} onClick={() => { setFile(null); setFields([]); setSavedPath(null) }}>Start over</Button>
          {savedPath && <Button onClick={() => window.api.invoke('shell:reveal', savedPath)}>Show file</Button>}
          <Button variant="primary" icon={<Download className="size-4" />} loading={busy} onClick={save}>Save signed PDF</Button>
        </>} />
      {!file ? (
        <DropZone onFiles={([f]) => setFile(f)} label="Drop the PDF you want to sign" />
      ) : (
        <div className="grid grid-cols-[220px_1fr] gap-4">
          <div className="sticky top-0 flex flex-col gap-4 self-start">
            <Card className="flex items-center gap-2.5 p-3">
              <FileText className="size-4 shrink-0 text-muted" /><span className="truncate text-[13px] font-medium">{file.name}</span>
            </Card>
            <FieldPalette types={TYPES} color={ME_COLOR} armed={armed} onArm={setArmed} />
            <p className="text-xs leading-relaxed text-muted">Drag a field onto the page, or click it and then click on the page. Your saved signature is used automatically.</p>
          </div>
          <div className={cx('min-h-[70vh] rounded-[var(--radius-card)] bg-sunken', armed && 'cursor-crosshair')}>
            <PdfPagesView data={file.data}
              onPageClick={(g, pt) => { if (armed) place(armed, g.index, pt.x, pt.y); else setSelected(null) }}
              onPageDrop={(g, pt, e) => { const t = e.dataTransfer.getData(FIELD_MIME) as FieldType; if (t) place(t, g.index, pt.x, pt.y) }}
              overlay={(g) => fields.filter((f) => f.page === g.index).map((f) => (
                <FieldBox key={f.id} field={f} geom={g} color={ME_COLOR} selected={selected === f.id}
                  onSelect={() => setSelected(f.id)} onChange={(p) => update(f.id, p)}
                  onDelete={() => { setFields((fs) => fs.filter((x) => x.id !== f.id)); setSelected(null) }}>
                  {content(f)}
                </FieldBox>
              ))} />
          </div>
        </div>
      )}
      <SignatureDialog open={!!sigFor} kind={(sigFor?.type as 'signature' | 'initials') ?? 'signature'} onClose={() => setSigFor(null)}
        onDone={(url) => {
          update(sigFor!.id, { value: url })
          setProfile((p) => p && ({ ...p, ...(sigFor!.type === 'signature' ? { savedSignature: url } : { savedInitials: url }) }))
          setSigFor(null)
        }} />
    </div>
  )
}
