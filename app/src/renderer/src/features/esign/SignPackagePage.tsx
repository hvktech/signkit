// Recipient side: open a .signkit package, review, fill own fields, sign or decline, reply.
import { useEffect, useMemo, useState } from 'react'
import { FolderOpen, KeyRound, ArrowRight, CheckCircle2, Mail, Save, XCircle, PenLine, ShieldCheck, FileSignature, UserCheck, ArrowLeft } from 'lucide-react'
import { doneLabel, effectiveValues, isVisible, validateRecipient } from '@shared/esign-logic'
import type { Field, MailAccount, Recipient, SignPackageManifest } from '@shared/types'
import { Button, Card, Field as FormField, Input, Modal, PageHeader, cx, toast } from '@/components/ui'
import { useNav } from '@/lib/nav'
import PdfPagesView from './PdfPagesView'
import { FieldFill, FieldValueView } from './Fields'
import SignatureDialog from './SignatureDialog'
import { fieldFilled, invoke, toU8, today } from './lib'

type Stage = 'pick' | 'code' | 'identity' | 'sign' | 'done'

/** Recipient signing screen. With `host`, runs as in-person signing on the sender's computer. */
export default function SignPackagePage({ path, host }: { path?: string; host?: { envelopeId: string; recipientId: string } }) {
  const { go } = useNav()
  const [stage, setStage] = useState<Stage>('pick')
  const [manifest, setManifest] = useState<SignPackageManifest | null>(null)
  const [pdf, setPdf] = useState<Uint8Array | null>(null)
  const [loading, setLoading] = useState(!!host)
  const [code, setCode] = useState('')
  const [typedName, setTypedName] = useState('')
  const [consent, setConsent] = useState(false)
  const [values, setValues] = useState<Record<string, string>>({})
  const [activeId, setActiveId] = useState<string | null>(null)
  const [sigFor, setSigFor] = useState<Field | null>(null)
  const [adopted, setAdopted] = useState<{ signature?: string; initials?: string }>({})
  const [finishOpen, setFinishOpen] = useState(false)
  const [declineOpen, setDeclineOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState('')
  const [hasMail, setHasMail] = useState(false)
  const [doneInfo, setDoneInfo] = useState<{ action: 'sign' | 'decline'; sent: boolean; path: string | null } | null>(null)

  const me: Recipient | undefined = manifest?.envelope.recipients.find((r) => r.id === manifest.forRecipientId)
  const env = manifest?.envelope
  const allFields = env?.fields ?? []
  const eff = useMemo(() => effectiveValues(allFields, values), [allFields, values])
  const myFields = useMemo(() => (env && me ? env.fields.filter((f) => f.recipientId === me.id).sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x) : []), [env, me])
  const shown = myFields.filter((f) => isVisible(f, allFields, eff))
  const required = shown.filter((f) => f.required && f.type !== 'formula')
  const doneCount = required.filter((f) => fieldFilled(f, eff[f.id])).length
  const actionWord = me?.role === 'approver' ? 'Approve' : me?.role === 'viewer' ? 'Confirm' : 'Finish'

  const open = async (src: string | Uint8Array | null): Promise<void> => {
    setLoading(true)
    try {
      const r = host
        ? await invoke<{ manifest: SignPackageManifest; pdf: Uint8Array }>('hostPackage', host.envelopeId, host.recipientId)
        : await invoke<{ manifest: SignPackageManifest; pdf: Uint8Array }>('openPackage', src)
      const m = r.manifest
      const rec = m.envelope.recipients.find((x) => x.id === m.forRecipientId)
      if (!rec) throw new Error('This package is not addressed to anyone')
      if (rec.status === 'signed' || rec.status === 'declined') {
        toast.info('This is a reply file. Import it from Envelopes on the sender’s computer.')
        return
      }
      setManifest(m); setPdf(toU8(r.pdf)); setConsent(false); setCode(''); setTypedName('')
      const init: Record<string, string> = {}
      for (const f of m.envelope.fields.filter((x) => x.recipientId === rec.id)) {
        if (f.type === 'name') init[f.id] = rec.name
        else if (f.type === 'email') init[f.id] = rec.email
        else if (f.type === 'date') init[f.id] = today()
        else if (f.value && (f.type === 'text' || f.type === 'dropdown' || f.type === 'number' || f.type === 'radio')) init[f.id] = f.value
      }
      setValues(init)
      setStage(rec.accessCode && !host ? 'code' : 'identity')
    } catch (e) { toast.error(e) } finally { setLoading(false) }
  }

  useEffect(() => { if (host) open(null); else if (path) open(path) }, [path, host?.envelopeId, host?.recipientId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { window.api.invoke<MailAccount[]>('mail:list').then((a) => setHasMail(!!a?.length)).catch(() => {}) }, [])

  const pick = async (): Promise<void> => {
    const files = await window.api.invoke<{ path: string }[]>('fs:openPdfs', { extensions: ['signkit'] })
    if (files.length) open(files[0].path)
  }

  const checkCode = async (): Promise<void> => {
    if (await invoke<boolean>('checkAccessCode', manifest, code)) setStage('identity')
    else toast.error('That access code is not correct')
  }

  const focusField = (f: Field): void => {
    setActiveId(f.id)
    const el = document.querySelector<HTMLElement>(`[data-field-id="${f.id}"]`)
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => el.focus(), 250) }
    else document.querySelector(`[data-page="${f.page}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  const nextField = (): void => {
    const idx = myFields.findIndex((f) => f.id === activeId)
    const ordered = [...myFields.slice(idx + 1), ...myFields.slice(0, idx + 1)]
    const pending = ordered.filter((f) => f.type !== 'formula' && isVisible(f, allFields, eff))
    const target = pending.find((f) => f.required && !fieldFilled(f, eff[f.id])) ?? pending.find((f) => !fieldFilled(f, eff[f.id]))
    if (target) {
      focusField(target)
      if ((target.type === 'signature' || target.type === 'initials')) sign(target)
    } else finish()
  }

  const finish = (): void => {
    if (!me || !env) return
    const errs = validateRecipient(env.fields, me.id, values)
    const first = myFields.find((f) => errs[f.id])
    if (first) { toast.error(errs[first.id]); focusField(first); return }
    setFinishOpen(true)
  }

  const sign = (f: Field): void => {
    const k = f.type as 'signature' | 'initials'
    if (adopted[k] && !values[f.id]) setValues((v) => ({ ...v, [f.id]: adopted[k]! }))
    else setSigFor(f)
  }

  const submit = async (action: 'sign' | 'decline', send: boolean): Promise<void> => {
    setBusy(send ? 'send' : 'save')
    try {
      const clean = Object.fromEntries(Object.entries(values).filter(([id]) => { const f = allFields.find((x) => x.id === id); return f && isVisible(f, allFields, eff) }))
      if (host) {
        await invoke('hostSubmit', { manifest, values: clean, action, reason, pdf, typedName })
        toast.ok(action === 'sign' ? `${me?.name} completed in person` : `${me?.name} declined`)
        go({ name: 'envelope', id: host.envelopeId })
        return
      }
      const r = await invoke<{ sent: boolean; path: string | null }>('submitSignature', { manifest, values: clean, action, reason, send, pdf, typedName, code })
      if (!r.sent && !r.path) return
      setDoneInfo({ action, ...r })
      setFinishOpen(false); setDeclineOpen(false)
      setStage('done')
    } catch (e) { toast.error(e) } finally { setBusy('') }
  }

  // ---------- Render ----------
  if (stage === 'pick' && host) return <div className="p-10 text-center text-sm text-muted">{loading ? 'Preparing in-person signing…' : 'Could not open this signer.'}</div>
  if (stage === 'pick') {
    return (
      <div className="mx-auto max-w-[720px]">
        <PageHeader title="Sign a document" subtitle="Open a .signkit file you received by email." />
        <Card className="flex flex-col items-center gap-4 px-8 py-16 text-center">
          <div className="grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent"><FileSignature className="size-7" /></div>
          <div>
            <div className="text-[15px] font-medium">Open the .signkit attachment</div>
            <p className="mt-1 max-w-sm text-sm text-muted">Save the attachment from the email, then open it here. Everything stays on this computer.</p>
          </div>
          <Button variant="primary" size="lg" icon={<FolderOpen className="size-5" />} loading={loading} onClick={pick}>Choose file</Button>
        </Card>
      </div>
    )
  }

  if (stage === 'code' && env && me) {
    return (
      <div className="mx-auto max-w-[460px] pt-16">
        <Card className="p-6">
          <div className="mb-4 grid size-11 place-items-center rounded-xl bg-accent-soft text-accent"><KeyRound className="size-5" /></div>
          <h2 className="text-lg font-semibold">Enter access code</h2>
          <p className="mt-1 text-sm text-muted">{env.senderName} protected “{env.title}” with a code. They should have shared it with you separately.</p>
          <form className="mt-5 flex gap-2" onSubmit={(e) => { e.preventDefault(); checkCode() }}>
            <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Access code" autoFocus aria-label="Access code" />
            <Button variant="primary" type="submit">Continue</Button>
          </form>
        </Card>
      </div>
    )
  }

  if (stage === 'identity' && env && me) {
    const ok = !!typedName
    return (
      <div className="mx-auto max-w-[480px] pt-16">
        <Card className="p-6">
          <div className="mb-4 grid size-11 place-items-center rounded-xl bg-accent-soft text-accent"><UserCheck className="size-5" /></div>
          <h2 className="text-lg font-semibold">Confirm your identity</h2>
          <p className="mt-1 text-sm text-muted">
            {host ? `In-person signing hosted by ${env.senderName}. ` : ''}This document is for <b className="text-ink">{me.name}</b>{me.email ? ` (${me.email})` : ''}. Confirm below to continue. Your declaration is recorded in the audit trail.
          </p>
          <form className="mt-5 flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (ok) setStage('sign') }}>
            <label className="flex items-start gap-2.5 rounded-lg border border-line bg-sunken p-3 text-sm">
              <input type="checkbox" className="mt-0.5" autoFocus checked={ok} onChange={(e) => setTypedName(e.target.checked ? me.name : '')} />
              <span>I declare that I am <b>{me.name}</b>{me.email ? ` (${me.email})` : ''}, the person this document is addressed to, and that I am signing it myself.</span>
            </label>
            <div className="flex justify-between">
              {host ? <Button variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={() => go({ name: 'envelope', id: host.envelopeId })}>Back</Button> : <span />}
              <Button variant="primary" type="submit" disabled={!ok}>Continue</Button>
            </div>
          </form>
        </Card>
      </div>
    )
  }

  if (stage === 'done' && doneInfo && env) {
    const signed = doneInfo.action === 'sign'
    return (
      <div className="mx-auto max-w-[560px] pt-16">
        <Card className="flex flex-col items-center px-8 py-12 text-center">
          <div className={cx('mb-4 grid size-14 place-items-center rounded-2xl', signed ? 'bg-ok/12 text-ok' : 'bg-danger/12 text-danger')}>
            {signed ? <CheckCircle2 className="size-7" /> : <XCircle className="size-7" />}
          </div>
          <h2 className="text-lg font-semibold">{signed ? 'You’re done' : 'You declined to sign'}</h2>
          <p className="mt-2 text-sm text-muted">
            {doneInfo.sent
              ? `Your reply was emailed to ${env.senderName}. You’ll receive the final signed PDF when everyone has finished.`
              : `Reply saved. Attach it to an email to ${env.senderName} (${manifest?.replyTo}).`}
          </p>
          <div className="mt-6 flex gap-2">
            {doneInfo.path && <Button icon={<FolderOpen className="size-4" />} onClick={() => window.api.invoke('shell:reveal', doneInfo.path)}>Show file</Button>}
            <Button variant="primary" onClick={() => go({ name: 'home' })}>Done</Button>
          </div>
        </Card>
      </div>
    )
  }

  if (!env || !me || !pdf) return null
  const progressPct = required.length ? (doneCount / required.length) * 100 : 100

  return (
    <div className="mx-auto max-w-[1180px]">
      <PageHeader title={env.title} subtitle={host ? `In-person signing · ${me.name} · hosted by ${env.senderName}` : `From ${env.senderName} · ${env.senderEmail}`}
        actions={<Button variant="ghost" className="text-danger" icon={<XCircle className="size-4" />} onClick={() => setDeclineOpen(true)}>Decline</Button>} />

      {(env.message || !consent) && (
        <Card className="mb-4 p-5">
          {env.message && <p className="mb-4 whitespace-pre-wrap text-sm"><span className="text-muted">Message: </span>{env.message}</p>}
          {!consent ? (
            <div className="flex items-start justify-between gap-6">
              <label className="flex items-start gap-3 text-[13px] leading-relaxed">
                <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-accent)]" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                <span>
                  I agree to use electronic records and signatures for this document, as permitted by the U.S. ESIGN Act and UETA (and similar laws),
                  and that my electronic signature is as valid as my handwritten one. I can ask {env.senderName} for a paper copy.
                </span>
              </label>
              <Button variant="primary" disabled={!consent} onClick={() => setConsent(true)}>Continue</Button>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs text-ok"><ShieldCheck className="size-4" />You agreed to sign electronically.</div>
          )}
        </Card>
      )}

      <div className="sticky top-0 z-20 mb-3 flex items-center gap-4 rounded-xl border border-line bg-panel/95 px-4 py-2.5 shadow-sm backdrop-blur">
        <div className="flex items-center gap-2 text-[13px]">
          <span className="size-2.5 rounded-full" style={{ background: me.color }} />
          <span className="font-medium">{me.name}</span>
          <span className="text-muted">· {required.length ? `${doneCount} of ${required.length} required fields` : me.role === 'viewer' ? 'Review the document, then confirm' : 'No required fields'}</span>
        </div>
        <div className="h-1.5 w-40 overflow-hidden rounded-full bg-sunken"><div className="h-full rounded-full bg-accent transition-all" style={{ width: `${progressPct}%` }} /></div>
        <div className="flex-1" />
        {shown.length > 0 && <Button disabled={!consent} icon={<ArrowRight className="size-4" />} onClick={nextField}>{activeId ? 'Next field' : 'Start'}</Button>}
        <Button variant="primary" disabled={!consent || doneCount < required.length} icon={<PenLine className="size-4" />} onClick={finish}>{actionWord}</Button>
      </div>

      <div className={cx('rounded-[var(--radius-card)] bg-sunken', !consent && 'pointer-events-none opacity-60')}>
        <PdfPagesView data={pdf}
          overlay={(g) => <>
            {env.fields.filter((f) => f.page === g.index && f.recipientId !== me.id && eff[f.id] && isVisible(f, allFields, eff)).map((f) => <FieldValueView key={f.id} field={{ ...f, value: eff[f.id] }} geom={g} />)}
            {shown.filter((f) => f.page === g.index).map((f) => (
              <FieldFill key={f.id} field={f} geom={g} value={eff[f.id]} color={me.color} active={activeId === f.id}
                onFocus={() => setActiveId(f.id)}
                onChange={(v) => setValues((s) => ({ ...s, [f.id]: v }))}
                onSign={() => { setActiveId(f.id); if (values[f.id]) setSigFor(f); else sign(f) }} />
            ))}
          </>} />
      </div>

      <SignatureDialog open={!!sigFor} kind={(sigFor?.type as 'signature' | 'initials') ?? 'signature'} onClose={() => setSigFor(null)}
        defaultText={sigFor?.type === 'signature' ? me.name : me.name.split(/\s+/).map((w) => w[0]).join('').toUpperCase()}
        onDone={(url) => {
          const k = sigFor!.type as 'signature' | 'initials'
          setAdopted((a) => ({ ...a, [k]: url }))
          setValues((v) => ({ ...v, [sigFor!.id]: url }))
          setSigFor(null)
        }} />

      <Modal open={finishOpen && !!host} onClose={() => setFinishOpen(false)} title={`${actionWord} in person`} width={460}
        footer={<><Button variant="ghost" onClick={() => setFinishOpen(false)}>Cancel</Button><Button variant="primary" loading={!!busy} onClick={() => submit('sign', false)}>{actionWord} as {me.name}</Button></>}>
        <p className="text-sm text-muted">{me.name}’s response is recorded on this computer with the identity confirmation, then the envelope moves on.</p>
      </Modal>

      <Modal open={finishOpen && !host} onClose={() => setFinishOpen(false)} title={`${doneLabel(me) === 'Signed' ? 'Send your signature back' : 'Send your response back'}`} width={500}>
        <p className="mb-4 text-sm text-muted">Your response is packed into a small reply file for {env.senderName}.</p>
        <div className="flex flex-col gap-2">
          <button disabled={!hasMail || !!busy} onClick={() => submit('sign', true)}
            className="flex items-center gap-3 rounded-xl border border-line p-4 text-left hover:border-accent disabled:opacity-50 disabled:hover:border-line">
            <Mail className="size-5 text-accent" />
            <div className="flex-1">
              <div className="text-sm font-medium">Send back by email</div>
              <div className="text-xs text-muted">{hasMail ? `To ${manifest?.replyTo}, from your email account` : 'Add an email account in Settings first'}</div>
            </div>
            {busy === 'send' && <span className="text-xs text-muted">Sending…</span>}
          </button>
          <button disabled={!!busy} onClick={() => submit('sign', false)}
            className="flex items-center gap-3 rounded-xl border border-line p-4 text-left hover:border-accent disabled:opacity-50">
            <Save className="size-5 text-accent" />
            <div className="flex-1">
              <div className="text-sm font-medium">Save reply file</div>
              <div className="text-xs text-muted">Then attach it to an email yourself</div>
            </div>
          </button>
        </div>
      </Modal>

      <Modal open={declineOpen} onClose={() => setDeclineOpen(false)} title="Decline to sign"
        footer={<>
          <Button variant="ghost" onClick={() => setDeclineOpen(false)}>Cancel</Button>
          {host ? <Button variant="danger" loading={!!busy} onClick={() => submit('decline', false)}>Record decline</Button> : <>
            <Button onClick={() => submit('decline', false)} loading={busy === 'save'}>Save reply file</Button>
            <Button variant="danger" disabled={!hasMail} loading={busy === 'send'} onClick={() => submit('decline', true)}>Decline and email</Button>
          </>}
        </>}>
        <p className="mb-3 text-sm text-muted">{env.senderName} will be told you declined. The envelope will stop for everyone.</p>
        <FormField label="Reason">
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} autoFocus
            className="rounded-lg border border-line bg-panel p-2.5 text-sm focus:border-accent focus:outline-none" />
        </FormField>
      </Modal>
    </div>
  )
}
