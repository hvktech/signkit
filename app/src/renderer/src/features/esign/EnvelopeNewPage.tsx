// 3-step envelope wizard: document & recipients → place fields → review & send.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, FileText, Wand2, Send, Save, LayoutTemplate, Check, Mail, RefreshCw, Info } from 'lucide-react'
import type { Envelope, Field, FieldType, FieldValidation, MailAccount, ValidationKind } from '@shared/types'
import { needsFields, roleLabel } from '@shared/esign-logic'
import { Badge, Button, Card, DropZone, Field as FormField, Input, Modal, PageHeader, Select, cx, toast } from '@/components/ui'
import { useNav } from '@/lib/nav'
import { stripExt, formatBytes, type PdfDoc } from '@/lib/pdf'
import PdfPagesView from './PdfPagesView'
import { FieldBox, FieldPalette, RecipientDot, FIELD_MIME } from './Fields'
import RecipientEditor from './RecipientEditor'
import { detectFields } from './detect'
import { FIELD_META, blankEnvelope, invoke, newField, toU8 } from './lib'

const TYPES: FieldType[] = ['signature', 'initials', 'name', 'email', 'date', 'text', 'number', 'checkbox', 'radio', 'dropdown', 'formula', 'attachment']
const STEPS = ['Document & recipients', 'Place fields', 'Review & send']

/** Set by EnvelopeDetailPage before navigating here to continue editing a draft. */
let pendingDraftId: string | null = null
let pendingFile: { name: string; data: Uint8Array } | null = null
/** A file handed over from the desktop radial; picked up when the page opens. */
export function setPendingFile(f: { name: string; data: Uint8Array }): void { pendingFile = f }
export function editDraft(id: string): void {
  pendingDraftId = id
}

const emailOk = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim())

export default function EnvelopeNewPage({ templateId }: { templateId?: string }) {
  const { go } = useNav()
  const [env, setEnv] = useState<Envelope>(blankEnvelope)
  const [pdf, setPdf] = useState<Uint8Array | null>(null)
  const [fileName, setFileName] = useState('')
  const [step, setStep] = useState(0)
  const [sequential, setSequential] = useState(false)
  const [activeRid, setActiveRid] = useState<string>('')
  const [selected, setSelected] = useState<string | null>(null)
  const [armed, setArmed] = useState<FieldType | null>(null)
  const [doc, setDoc] = useState<PdfDoc | null>(null)
  const [busy, setBusy] = useState<'' | 'draft' | 'send' | 'tpl' | 'detect'>('')
  const [accounts, setAccounts] = useState<MailAccount[]>([])
  const [tplOpen, setTplOpen] = useState(false)
  const [tplName, setTplName] = useState('')

  // Load template or draft
  useEffect(() => {
    const draft = pendingDraftId
    pendingDraftId = null
    const handed = pendingFile
    pendingFile = null
    if (handed) {
      setPdf(new Uint8Array(handed.data)); setFileName(handed.name)
      setEnv((e) => ({ ...e, title: e.title || handed.name.replace(/\.pdf$/i, '') }))
    }
    ;(async () => {
      try {
        if (draft) {
          const { envelope } = await invoke<{ envelope: Envelope }>('getEnvelope', draft)
          const data = toU8(await invoke('getDocument', draft))
          setEnv(envelope); setPdf(data); setFileName(envelope.title + '.pdf')
          setSequential(new Set(envelope.recipients.map((r) => r.order)).size > 1)
        } else if (templateId) {
          const r = await invoke<{ envelope: Envelope; pdf: Uint8Array }>('createFromTemplate', templateId)
          setEnv(r.envelope); setPdf(toU8(r.pdf)); setFileName(r.envelope.title + '.pdf')
          setSequential(new Set(r.envelope.recipients.map((x) => x.order)).size > 1)
          toast.info('Template loaded. Fill in the recipients’ names and emails.')
        }
      } catch (e) { toast.error(e) }
    })()
    window.api.invoke<MailAccount[]>('mail:list').then((a) => setAccounts(a ?? [])).catch(() => {})
  }, [templateId])

  const set = (patch: Partial<Envelope>): void => setEnv((e) => ({ ...e, ...patch }))
  const setFields = useCallback((fn: (f: Field[]) => Field[]) => setEnv((e) => ({ ...e, fields: fn(e.fields) })), [])
  const actors = env.recipients.filter((r) => r.role !== 'cc')
  const color = (id: string): string => env.recipients.find((r) => r.id === id)?.color ?? '#888'
  const active = actors.find((r) => r.id === activeRid) ?? actors[0]
  const selField = env.fields.find((f) => f.id === selected)

  useEffect(() => {
    // remove fields of deleted / cc recipients
    const ids = new Set(actors.map((r) => r.id))
    if (env.fields.some((f) => !ids.has(f.recipientId))) setFields((fs) => fs.filter((f) => ids.has(f.recipientId)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env.recipients])

  const step1Error = useMemo(() => {
    if (!pdf) return 'Add a PDF document'
    if (!env.title.trim()) return 'Give the document a title'
    if (!actors.length) return 'Add at least one person who needs to sign'
    for (const r of env.recipients) {
      if (!r.name.trim()) return 'Every recipient needs a name'
      if (r.role === 'in-person' ? r.email.trim() !== '' && !emailOk(r.email) : !emailOk(r.email)) return `Check the email for ${r.name || 'a recipient'}`
    }
    return ''
  }, [pdf, env, actors.length])
  const step2Error = useMemo(() => {
    for (const r of actors) if (needsFields(r.role) && !env.fields.some((f) => f.recipientId === r.id)) return `Add at least one field for ${r.name}`
    for (const f of env.fields) if (f.type === 'formula' && !f.formula?.trim()) return `Enter a formula for "${f.label || 'Formula'}"`
    return ''
  }, [env.fields, actors])

  const place = (type: FieldType, page: number, x: number, y: number): void => {
    if (!active) return toast.error('Add a signer first')
    const f = newField(type, active.id, page, x, y)
    setFields((fs) => [...fs, f])
    setSelected(f.id)
    setArmed(null)
  }

  const autoDetect = async (): Promise<void> => {
    if (!doc || !active) return
    setBusy('detect')
    try {
      const found = await detectFields(doc, active.id, env.fields)
      if (!found.length) toast.info('No signature lines found. Drag fields onto the page instead.')
      else {
        setFields((fs) => [...fs, ...found])
        toast.ok(`Added ${found.length} field${found.length > 1 ? 's' : ''} for ${active.name}. Review their positions.`)
      }
    } catch (e) { toast.error(e) } finally { setBusy('') }
  }

  const saveDraft = async (quiet = false): Promise<Envelope | null> => {
    try {
      const saved = await invoke<Envelope>('saveDraft', env, pdf)
      setEnv(saved)
      if (!quiet) toast.ok('Draft saved')
      return saved
    } catch (e) { toast.error(e); return null }
  }

  const send = async (): Promise<void> => {
    setBusy('send')
    try {
      const saved = await saveDraft(true)
      if (!saved) return
      await invoke('send', saved.id)
      toast.ok('Sent. You’ll see replies under Documents.')
      go({ name: 'envelope', id: saved.id })
    } catch (e) { toast.error(e) } finally { setBusy('') }
  }

  const saveTemplate = async (): Promise<void> => {
    setBusy('tpl')
    try {
      await invoke('saveTemplate', env, pdf, tplName || env.title)
      toast.ok('Template saved')
      setTplOpen(false)
    } catch (e) { toast.error(e) } finally { setBusy('') }
  }

  const next = (): void => {
    const err = step === 0 ? step1Error : step === 1 ? step2Error : ''
    if (err) return toast.error(err)
    setStep(step + 1)
    if (step === 0 && !activeRid && actors[0]) setActiveRid(actors[0].id)
  }

  // ---- Step header ----
  const header = (
    <div className="mb-6 flex items-center gap-2">
      {STEPS.map((s, i) => (
        <div key={s} className="flex flex-1 items-center gap-2">
          <button
            onClick={() => { if (i < step || (i === step + 1 && !(step === 0 ? step1Error : step2Error))) setStep(i) }}
            className={cx('flex items-center gap-2 text-[13px] font-medium', i === step ? 'text-ink' : i < step ? 'text-accent' : 'text-faint')}
          >
            <span className={cx('grid size-6 place-items-center rounded-full text-xs',
              i < step ? 'bg-accent text-accent-ink' : i === step ? 'bg-ink text-bg' : 'bg-sunken text-faint')}>
              {i < step ? <Check className="size-3.5" /> : i + 1}
            </span>
            {s}
          </button>
          {i < STEPS.length - 1 && <div className={cx('h-px flex-1', i < step ? 'bg-accent' : 'bg-line')} />}
        </div>
      ))}
    </div>
  )

  return (
    <div className="mx-auto max-w-[1180px]">
      <PageHeader
        title={templateId ? 'New document from template' : 'New document'}
        subtitle="Prepare a document, choose who signs, and send it by email."
        actions={<Button variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={() => go({ name: 'envelopes' })}>Documents</Button>}
      />
      {header}

      {step === 0 && (
        <div className="grid grid-cols-[1fr_1.35fr] gap-6">
          <Card className="p-5">
            <h3 className="mb-3 text-sm font-semibold">Document</h3>
            {pdf ? (
              <div className="flex items-center gap-3 rounded-xl border border-line bg-sunken/50 p-3">
                <div className="grid size-10 place-items-center rounded-lg bg-accent-soft text-accent"><FileText className="size-5" /></div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{fileName}</div>
                  <div className="text-xs text-muted">{formatBytes(pdf.length)}{env.pageCount ? ` · ${env.pageCount} pages` : ''}</div>
                </div>
                <Button size="sm" variant="ghost" icon={<RefreshCw className="size-4" />} onClick={() => { setPdf(null); setFields(() => []) }}>Replace</Button>
              </div>
            ) : (
              <DropZone onFiles={([f]) => { setPdf(f.data); setFileName(f.name); if (!env.title) set({ title: stripExt(f.name) }) }} />
            )}
            <div className="mt-5 flex flex-col gap-4">
              <FormField label="Title">
                <Input value={env.title} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Service agreement" />
              </FormField>
            </div>
            {pdf && <div className="hidden"><PdfPagesView data={pdf} onLoaded={(d) => { setDoc(d); set({ pageCount: d.numPages }) }} /></div>}
          </Card>
          <Card className="p-5">
            <h3 className="mb-3 text-sm font-semibold">Recipients</h3>
            <RecipientEditor recipients={env.recipients} onChange={(r) => set({ recipients: r })} sequential={sequential} onSequential={setSequential} />
          </Card>
        </div>
      )}

      {step === 1 && pdf && (
        <div className="grid grid-cols-[220px_1fr_240px] gap-4">
          <div className="sticky top-0 flex max-h-[calc(100vh-120px)] flex-col gap-4 self-start overflow-auto">
            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-faint">Fields for</div>
              <div className="flex flex-col gap-1">
                {actors.map((r) => (
                  <button key={r.id} onClick={() => setActiveRid(r.id)}
                    className={cx('flex h-9 items-center gap-2 rounded-lg px-2.5 text-left text-[13px]', active?.id === r.id ? 'bg-panel font-medium shadow-sm ring-1 ring-line' : 'text-muted hover:bg-sunken')}>
                    <RecipientDot r={r} />
                    <span className="flex-1 truncate">{r.name}</span>
                    <span className="text-xs text-faint">{env.fields.filter((f) => f.recipientId === r.id).length}</span>
                  </button>
                ))}
              </div>
            </div>
            {active && <FieldPalette types={TYPES} color={active.color} armed={armed} onArm={setArmed} />}
            <Button variant="secondary" icon={<Wand2 className="size-4" />} loading={busy === 'detect'} onClick={autoDetect} disabled={!doc}>Auto-detect fields</Button>
            <p className="text-xs leading-relaxed text-muted">Drag a field onto the page, or click it and then click where it goes. Use arrow keys to nudge.</p>
          </div>

          <div className={cx('min-h-[70vh] rounded-[var(--radius-card)] bg-sunken', armed && 'cursor-crosshair')}>
            <PdfPagesView
              data={pdf}
              onLoaded={(d) => { setDoc(d); set({ pageCount: d.numPages }) }}
              onPageClick={(g, pt) => { if (armed) place(armed, g.index, pt.x, pt.y); else setSelected(null) }}
              onPageDrop={(g, pt, e) => { const t = e.dataTransfer.getData(FIELD_MIME) as FieldType; if (t) place(t, g.index, pt.x, pt.y) }}
              overlay={(g) => env.fields.filter((f) => f.page === g.index).map((f) => (
                <FieldBox key={f.id} field={f} geom={g} color={color(f.recipientId)} selected={selected === f.id}
                  onSelect={() => setSelected(f.id)}
                  onChange={(p) => setFields((fs) => fs.map((x) => (x.id === f.id ? { ...x, ...p } : x)))}
                  onDelete={() => { setFields((fs) => fs.filter((x) => x.id !== f.id)); setSelected(null) }} />
              ))}
            />
          </div>

          <div className="sticky top-0 self-start">
            <Card className="p-4">
              {selField ? (
                <div className="flex flex-col gap-3">
                  <div className="text-sm font-semibold">{FIELD_META[selField.type].label}</div>
                  <FormField label="Assigned to">
                    <Select value={selField.recipientId} onChange={(v) => setFields((fs) => fs.map((x) => (x.id === selField.id ? { ...x, recipientId: v } : x)))}
                      options={actors.map((r) => ({ value: r.id, label: r.name }))} />
                  </FormField>
                  <FormField label="Label" hint="Shown to the signer as a hint.">
                    <Input value={selField.label ?? ''} onChange={(e) => setFields((fs) => fs.map((x) => (x.id === selField.id ? { ...x, label: e.target.value || undefined } : x)))} placeholder={FIELD_META[selField.type].label} />
                  </FormField>
                  <FieldProps field={selField} fields={env.fields} onPatch={(p) => setFields((fs) => fs.map((x) => (x.id === selField.id ? { ...x, ...p } : x)))} />
                  <label className="flex items-center gap-2 text-[13px]">
                    <input type="checkbox" className="accent-[var(--color-accent)]" checked={selField.required}
                      onChange={(e) => setFields((fs) => fs.map((x) => (x.id === selField.id ? { ...x, required: e.target.checked } : x)))} />
                    Required
                  </label>
                  <div className="text-xs text-faint">Page {selField.page + 1} · {Math.round(selField.width)}×{Math.round(selField.height)} pt</div>
                  <Button variant="ghost" className="text-danger" onClick={() => { setFields((fs) => fs.filter((x) => x.id !== selField.id)); setSelected(null) }}>Delete field</Button>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="text-sm font-semibold">Fields</div>
                  {actors.map((r) => {
                    const n = env.fields.filter((f) => f.recipientId === r.id)
                    return (
                      <div key={r.id} className="flex items-center gap-2 text-[13px]">
                        <RecipientDot r={r} />
                        <span className="flex-1 truncate">{r.name}</span>
                        {n.length ? <Badge tone="ok">{n.length}</Badge> : <Badge tone="warn">none</Badge>}
                      </div>
                    )
                  })}
                  <p className="text-xs text-muted">Select a field to edit its properties.</p>
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="grid grid-cols-[1.3fr_1fr] gap-6">
          <Card className="flex flex-col gap-4 p-5">
            <FormField label="Email subject">
              <Input value={env.subject ?? ''} placeholder={`Please sign: ${env.title}`} onChange={(e) => set({ subject: e.target.value })} />
            </FormField>
            <FormField label="Message" hint="Included in the email to each recipient.">
              <textarea value={env.message} onChange={(e) => set({ message: e.target.value })} rows={5}
                placeholder="Hi, please review and sign. Thanks!"
                className="rounded-lg border border-line bg-panel p-3 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20" />
            </FormField>
            <div className="grid grid-cols-2 gap-4">
              <FormField label="Expires on" hint="Optional">
                <Input type="date" value={env.expiresAt?.slice(0, 10) ?? ''} min={new Date().toISOString().slice(0, 10)}
                  onChange={(e) => set({ expiresAt: e.target.value ? new Date(e.target.value + 'T23:59:59').toISOString() : undefined })} />
              </FormField>
              <FormField label="Remind every" hint="Emails pending signers automatically.">
                <Select value={String(env.reminderDays ?? 0)} onChange={(v) => set({ reminderDays: Number(v) || undefined })}
                  options={[{ value: '0', label: 'Never' }, { value: '1', label: 'Every day' }, { value: '2', label: 'Every 2 days' }, { value: '3', label: 'Every 3 days' }, { value: '7', label: 'Every week' }]} />
              </FormField>
            </div>
            <FormField label="Send from">
              {accounts.length ? (
                <Select value={env.mailAccountId ?? ''} onChange={(v) => set({ mailAccountId: v || undefined })}
                  options={[{ value: '', label: 'Default account' }, ...accounts.map((a) => ({ value: a.id, label: `${a.label} — ${a.email}` }))]} />
              ) : (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-[13px]">
                  <span className="flex items-center gap-2"><Mail className="size-4 text-warn" /> No email account yet.</span>
                  <Button size="sm" onClick={() => go({ name: 'settings', tab: 'mail' })}>Add account</Button>
                </div>
              )}
            </FormField>
          </Card>
          <Card className="p-5">
            <h3 className="mb-3 text-sm font-semibold">Summary</h3>
            <div className="mb-4 flex items-center gap-3">
              <div className="grid size-10 place-items-center rounded-lg bg-accent-soft text-accent"><FileText className="size-5" /></div>
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{env.title}</div>
                <div className="text-xs text-muted">{env.pageCount} pages · {env.fields.length} fields</div>
              </div>
            </div>
            <div className="flex flex-col divide-y divide-line">
              {[...env.recipients].sort((a, b) => a.order - b.order).map((r) => (
                <div key={r.id} className="flex items-center gap-3 py-2.5 text-[13px]">
                  {sequential && <span className="w-4 text-xs text-faint">{r.order}</span>}
                  <RecipientDot r={r} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{r.name}</div>
                    <div className="truncate text-xs text-muted">{r.email}</div>
                  </div>
                  <Badge>{roleLabel(r.role)}</Badge>
                </div>
              ))}
            </div>
            <div className="mt-4 flex gap-2 rounded-lg bg-sunken p-3 text-xs leading-relaxed text-muted">
              <Info className="mt-0.5 size-4 shrink-0" />
              Each signer gets an email with a secure link and signs in their web browser, with nothing to install. Links work while your PC is on and SignKit is running. When everyone has signed, SignKit seals the PDF with a certificate of completion and your digital signature, then emails it to all parties.
            </div>
          </Card>
        </div>
      )}

      <div className="sticky bottom-0 mt-6 flex items-center gap-2 border-t border-line bg-bg/90 py-4 backdrop-blur">
        {step > 0 && <Button variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={() => setStep(step - 1)}>Back</Button>}
        <div className="flex-1" />
        {pdf && <Button variant="ghost" icon={<Save className="size-4" />} loading={busy === 'draft'} onClick={async () => { setBusy('draft'); await saveDraft(); setBusy('') }}>Save draft</Button>}
        {step === 2 && <Button icon={<LayoutTemplate className="size-4" />} onClick={() => { setTplName(env.title); setTplOpen(true) }}>Save as template</Button>}
        {step < 2 ? (
          <Button variant="primary" onClick={next}>Next <ArrowRight className="size-4" /></Button>
        ) : (
          <Button variant="primary" icon={<Send className="size-4" />} loading={busy === 'send'} onClick={send}>Send</Button>
        )}
      </div>

      <Modal open={tplOpen} onClose={() => setTplOpen(false)} title="Save as template"
        footer={<><Button variant="ghost" onClick={() => setTplOpen(false)}>Cancel</Button><Button variant="primary" loading={busy === 'tpl'} onClick={saveTemplate}>Save template</Button></>}>
        <FormField label="Template name" hint="Recipients become roles. You fill in names and emails each time you use it.">
          <Input value={tplName} onChange={(e) => setTplName(e.target.value)} autoFocus />
        </FormField>
      </Modal>
    </div>
  )
}

const TA = 'min-h-20 rounded-lg border border-line bg-panel p-2 text-sm focus:border-accent focus:outline-none'
const numOrUndef = (v: string): number | undefined => (v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Number(v))

/** Type-specific properties: options, prefill, formula, validation and conditional visibility. */
function FieldProps({ field, fields, onPatch }: { field: Field; fields: Field[]; onPatch: (p: Partial<Field>) => void }) {
  const v: FieldValidation = field.validation ?? { kind: 'none' }
  const setV = (p: Partial<FieldValidation>): void => onPatch({ validation: { ...v, ...p } })
  const triggers = fields.filter((f) => f.id !== field.id && (f.type === 'checkbox' || f.type === 'dropdown' || f.type === 'radio'))
  const trig = triggers.find((f) => f.id === field.showIf?.fieldId)
  const textual = field.type === 'text' || field.type === 'name' || field.type === 'email' || field.type === 'number'
  return (
    <>
      {(field.type === 'dropdown' || field.type === 'radio') && (
        <FormField label="Options" hint="One per line">
          <textarea className={TA} value={(field.options ?? []).join('\n')} onChange={(e) => onPatch({ options: e.target.value.split('\n') })} />
        </FormField>
      )}
      {(field.type === 'text' || field.type === 'number') && (
        <FormField label="Prefilled value" hint="Optional. The signer can change it.">
          <Input value={field.value ?? ''} onChange={(e) => onPatch({ value: e.target.value || undefined })} />
        </FormField>
      )}
      {field.type === 'formula' && (
        <FormField label="Formula" hint="Use field labels in braces, e.g. {Qty} * {Price}. + - * / ( ) supported.">
          <Input value={field.formula ?? ''} onChange={(e) => onPatch({ formula: e.target.value })} placeholder="{Qty} * {Price}" className="font-mono text-[13px]" />
        </FormField>
      )}
      {textual && (
        <FormField label="Validation">
          <Select value={v.kind} onChange={(k) => setV({ kind: k as ValidationKind })}
            options={[{ value: 'none', label: 'None' }, { value: 'email', label: 'Email' }, { value: 'number', label: 'Number' }, { value: 'date', label: 'Date' }, { value: 'regex', label: 'Pattern (regex)' }]} />
        </FormField>
      )}
      {textual && v.kind === 'regex' && (
        <FormField label="Pattern"><Input value={v.pattern ?? ''} onChange={(e) => setV({ pattern: e.target.value })} placeholder="[A-Z]{2}\d{4}" className="font-mono text-[13px]" /></FormField>
      )}
      {(field.type === 'number' || (textual && v.kind === 'number')) && (
        <div className="grid grid-cols-2 gap-2">
          <FormField label="Min"><Input type="number" value={v.min ?? ''} onChange={(e) => setV({ min: numOrUndef(e.target.value) })} /></FormField>
          <FormField label="Max"><Input type="number" value={v.max ?? ''} onChange={(e) => setV({ max: numOrUndef(e.target.value) })} /></FormField>
        </div>
      )}
      {textual && field.type !== 'number' && (
        <div className="grid grid-cols-2 gap-2">
          <FormField label="Min length"><Input type="number" min={0} value={v.minLength ?? ''} onChange={(e) => setV({ minLength: numOrUndef(e.target.value) })} /></FormField>
          <FormField label="Max length"><Input type="number" min={0} value={v.maxLength ?? ''} onChange={(e) => setV({ maxLength: numOrUndef(e.target.value) })} /></FormField>
        </div>
      )}
      {textual && v.kind !== 'none' && (
        <FormField label="Error message" hint="Optional"><Input value={v.message ?? ''} onChange={(e) => setV({ message: e.target.value || undefined })} /></FormField>
      )}
      {triggers.length > 0 && (
        <FormField label="Show only when" hint="Hidden fields are skipped and not required.">
          <Select value={field.showIf?.fieldId ?? ''} onChange={(id) => {
            const t = triggers.find((f) => f.id === id)
            onPatch({ showIf: t ? { fieldId: t.id, equals: t.type === 'checkbox' ? 'true' : (t.options?.[0] ?? '') } : undefined })
          }} options={[{ value: '', label: 'Always shown' }, ...triggers.map((t) => ({ value: t.id, label: `${t.label || FIELD_META[t.type].label} (p${t.page + 1})` }))]} />
        </FormField>
      )}
      {trig && field.showIf && (
        <FormField label="Equals">
          {trig.type === 'checkbox'
            ? <Select value={field.showIf.equals} onChange={(e) => onPatch({ showIf: { ...field.showIf!, equals: e } })} options={[{ value: 'true', label: 'Checked' }, { value: 'false', label: 'Unchecked' }]} />
            : <Select value={field.showIf.equals} onChange={(e) => onPatch({ showIf: { ...field.showIf!, equals: e } })} options={(trig.options ?? []).filter(Boolean).map((o) => ({ value: o, label: o }))} />}
        </FormField>
      )}
    </>
  )
}
