import { useEffect, useState } from 'react'
import { ArrowLeft, Bell, Ban, Download, ShieldCheck, Send, Pencil, Trash2, CheckCircle2, Clock, XCircle, Circle, Link2, Link2Off, Eye, RotateCw, UserCog, MonitorSmartphone, UserCheck } from 'lucide-react'
import { doneLabel, effectiveValues, isVisible, roleLabel } from '@shared/esign-logic'
import type { AuditEvent, Envelope, Recipient, SignatureVerification } from '@shared/types'
import { Badge, Button, Card, Field as FormField, Input, Modal, PageHeader, Select, cx, toast } from '@/components/ui'
import { useNav } from '@/lib/nav'
import PdfPagesView from './PdfPagesView'
import { FieldValueView, RecipientDot } from './Fields'
import { VerifyResult } from './VerifyPage'
import { editDraft } from './EnvelopeNewPage'
import { STATUS_LABEL, fmtDate, invoke, statusTone, toU8 } from './lib'
import { useTunnel } from './tunnel'

interface Detail { envelope: Envelope; audit: AuditEvent[]; chainValid: boolean; hasFinal: boolean }

function StatusIcon({ r }: { r: Recipient }) {
  if (r.status === 'signed') return <CheckCircle2 className="size-5 text-ok" />
  if (r.status === 'declined') return <XCircle className="size-5 text-danger" />
  if (r.status === 'sent' || r.status === 'viewed') return <Clock className="size-5 text-accent" />
  return <Circle className="size-5 text-faint" />
}

export default function EnvelopeDetailPage({ id }: { id: string }) {
  const { go } = useNav()
  const [d, setD] = useState<Detail | null>(null)
  const [pdf, setPdf] = useState<Uint8Array | null>(null)
  const [busy, setBusy] = useState('')
  const [voidOpen, setVoidOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [verify, setVerify] = useState<SignatureVerification | null>(null)
  const [tab, setTab] = useState<'doc' | 'audit'>('doc')
  const [correct, setCorrect] = useState<{ recipients: { id: string; name: string; email: string; locked: boolean; role: Recipient['role'] }[]; expires: string; reminderDays: number } | null>(null)

  const load = async (): Promise<void> => {
    try {
      const det = await invoke<Detail>('getEnvelope', id)
      setD(det)
      setPdf(toU8(await invoke('getDocument', id, det.hasFinal ? 'final' : 'original')))
    } catch (e) { toast.error(e) }
  }
  useEffect(() => { load() }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  // replies and "opened" events arrive live from the local signing server
  useEffect(() => window.api.on('esign:changed', (envId) => { if (envId === id) void load() }), [id]) // eslint-disable-line react-hooks/exhaustive-deps
  const tunnel = useTunnel()

  const act = async (key: string, fn: () => Promise<unknown>, ok?: string): Promise<void> => {
    setBusy(key)
    try { await fn(); if (ok) toast.ok(ok); await load() } catch (e) { toast.error(e) } finally { setBusy('') }
  }

  if (!d) return <div className="p-10 text-center text-sm text-muted">Loading…</div>
  const env = d.envelope
  const recips = [...env.recipients].sort((a, b) => a.order - b.order)
  const open = env.recipients.filter((r) => r.role !== 'cc' && r.status !== 'signed' && r.status !== 'declined')
  const group = open.length ? Math.min(...open.map((r) => r.order)) : -1
  const isTurn = (r: Recipient): boolean => env.status === 'sent' && r.order === group && r.status !== 'signed' && r.status !== 'declined' && r.role !== 'cc'
  const eff = effectiveValues(env.fields, {})
  const openCorrect = (): void => setCorrect({
    recipients: recips.map((r) => ({ id: r.id, name: r.name, email: r.email, role: r.role, locked: r.status === 'signed' || r.status === 'declined' })),
    expires: env.expiresAt?.slice(0, 10) ?? '',
    reminderDays: env.reminderDays ?? 0
  })

  return (
    <div className="mx-auto max-w-[1180px]">
      <PageHeader
        title={env.title || 'Untitled'}
        subtitle={`Created ${fmtDate(env.createdAt)} · ${env.pageCount} pages`}
        actions={<>
          <Button variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={() => go({ name: 'envelopes' })}>Back</Button>
          {env.status === 'draft' && <>
            <Button variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => act('del', async () => { await invoke('deleteEnvelope', id); go({ name: 'envelopes' }) }, 'Draft deleted')}>Delete</Button>
            <Button variant="primary" icon={<Pencil className="size-4" />} onClick={() => { editDraft(id); go({ name: 'envelope-new' }) }}>Continue editing</Button>
          </>}
          {env.status === 'sent' && <>
            <Button icon={<Ban className="size-4" />} onClick={() => setVoidOpen(true)}>Void</Button>
            <Button icon={<UserCog className="size-4" />} onClick={openCorrect}>Correct</Button>
            <Button icon={<RotateCw className="size-4" />} loading={busy === 'resend'} onClick={() => act('resend', async () => { const n = await invoke<number>('resend', id); toast.ok(`Resent to ${n} recipient${n === 1 ? '' : 's'}`) })}>Resend</Button>
            <Button icon={<Bell className="size-4" />} loading={busy === 'remind'} onClick={() => act('remind', async () => { const n = await invoke<number>('remind', id); if (n) toast.ok(`Reminder sent to ${n}`); else toast.info('Nobody to remind by email right now') })}>Remind now</Button>
          </>}
          {d.hasFinal && <>
            <Button icon={<ShieldCheck className="size-4" />} loading={busy === 'verify'} onClick={() => act('verify', async () => setVerify(await invoke<SignatureVerification>('verify', pdf)))}>Verify</Button>
            <Button variant="primary" icon={<Download className="size-4" />} loading={busy === 'dl'} onClick={() => act('dl', async () => { const p = await invoke<string | null>('downloadFinal', id); if (p) toast.ok('Saved') })}>Download signed PDF</Button>
          </>}
        </>}
      />

      {env.status === 'sent' && tunnel && tunnel.state !== 'online' && tunnel.state !== 'starting' && env.recipients.some((r) => isTurn(r) && r.role !== 'in-person' && (r.status === 'sent' || r.status === 'viewed')) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warn/40 bg-warn/10 px-4 py-3 text-[13px]" role="status">
          <span>The signing server is offline, so recipients can't open their links right now. They can sign as soon as it's back online.</span>
          <Button size="sm" loading={busy === 'tunnel'} onClick={() => act('tunnel', () => invoke('tunnelStart'))}>Go online</Button>
        </div>
      )}

      <div className="grid grid-cols-[340px_1fr] gap-6">
        <div className="flex flex-col gap-4">
          <Card className="p-5">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Status</h3>
              <Badge tone={statusTone(env.status)}>{STATUS_LABEL[env.status]}</Badge>
            </div>
            <ol className="relative flex flex-col gap-5">
              <div className="absolute bottom-3 left-[9.5px] top-3 w-px bg-line" />
              {recips.map((r) => (
                <li key={r.id} className="relative flex gap-3">
                  <div className="z-10 rounded-full bg-panel"><StatusIcon r={r} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[13px] font-medium">
                      <RecipientDot r={r} size={8} /><span className="truncate">{r.name}</span>
                    </div>
                    <div className="truncate text-xs text-muted">{r.email}</div>
                    <div className="mt-1 text-xs">
                      <span className={cx(r.status === 'signed' ? 'text-ok' : r.status === 'declined' ? 'text-danger' : 'text-muted')}>
                        {r.role === 'cc' ? 'Receives a copy' : r.status === 'signed' ? doneLabel(r) : r.role === 'in-person' && r.status === 'sent' ? 'Ready to sign here' : STATUS_LABEL[r.status]}
                      </span>
                      {r.role !== 'cc' && r.role !== 'signer' && <span className="text-faint"> · {roleLabel(r.role)}</span>}
                      {r.signedAt && <span className="text-faint"> · {fmtDate(r.signedAt)}</span>}
                    </div>
                    {r.verification && (
                      <div className="mt-1 flex items-start gap-1 text-[11px] leading-4 text-muted" title={r.verification.typedName ? `Typed name: ${r.verification.typedName}` : undefined}>
                        <UserCheck className="mt-px size-3 shrink-0 text-ok" />{r.verification.methods.join(' · ')}
                      </div>
                    )}
                    {isTurn(r) && r.role === 'in-person' && (
                      <Button size="sm" variant="primary" className="mt-2" icon={<MonitorSmartphone className="size-4" />} onClick={() => go({ name: 'host-sign', id, recipientId: r.id })}>Start in-person signing</Button>
                    )}
                    {isTurn(r) && r.role !== 'in-person' && (r.status === 'sent' || r.status === 'viewed') && (
                      <button className="mt-1 text-xs text-accent hover:underline disabled:opacity-50" disabled={!!busy}
                        onClick={() => act('resend', async () => { await invoke('resend', id, r.id) }, `Resent to ${r.name}`)}>Resend to {r.name.split(/\s+/)[0]}</button>
                    )}
                    {r.declineReason && <div className="mt-1 rounded-md bg-danger/8 px-2 py-1 text-xs text-danger">“{r.declineReason}”</div>}
                  </div>
                </li>
              ))}
            </ol>
          </Card>
          {env.message && (
            <Card className="p-5">
              <h3 className="mb-2 text-sm font-semibold">Message</h3>
              <p className="whitespace-pre-wrap text-[13px] text-muted">{env.message}</p>
            </Card>
          )}
          <Card className="p-5 text-[13px]">
            <h3 className="mb-2 text-sm font-semibold">Details</h3>
            <dl className="grid grid-cols-[90px_1fr] gap-y-1.5">
              <dt className="text-muted">Envelope</dt><dd className="truncate font-mono text-xs leading-5">{env.id}</dd>
              <dt className="text-muted">From</dt><dd className="truncate">{env.senderName} · {env.senderEmail}</dd>
              {env.expiresAt && <><dt className="text-muted">Expires</dt><dd>{fmtDate(env.expiresAt)}</dd></>}
              {env.reminderDays ? <><dt className="text-muted">Reminders</dt><dd>Every {env.reminderDays} day{env.reminderDays > 1 ? 's' : ''}{env.lastReminderAt ? ` · last ${fmtDate(env.lastReminderAt)}` : ''}</dd></> : null}
              {env.voidReason && <><dt className="text-muted">Void reason</dt><dd>{env.voidReason}</dd></>}
              <dt className="text-muted">SHA-256</dt><dd className="break-all font-mono text-[11px] leading-4 text-muted">{env.currentHash || env.originalHash}</dd>
            </dl>
          </Card>
        </div>

        <div>
          <div className="mb-3 flex gap-1 self-start rounded-lg bg-sunken p-1" role="tablist" style={{ width: 'fit-content' }}>
            {(['doc', 'audit'] as const).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
                className={cx('flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium', tab === t ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink')}>
                {t === 'doc' ? <><Eye className="size-4" />{d.hasFinal ? 'Signed document' : 'Document'}</> : <><Send className="size-4" />Audit trail</>}
              </button>
            ))}
          </div>
          {tab === 'doc' && pdf && (
            <div className="rounded-[var(--radius-card)] bg-sunken">
              <PdfPagesView data={pdf} maxWidth={760}
                overlay={d.hasFinal ? undefined : (g) => env.fields.filter((f) => f.page === g.index && eff[f.id] && isVisible(f, env.fields, eff)).map((f) => <FieldValueView key={f.id} field={{ ...f, value: eff[f.id] }} geom={g} />)} />
            </div>
          )}
          {tab === 'audit' && (
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-line px-5 py-3">
                <span className="text-sm font-semibold">{d.audit.length} events</span>
                {d.chainValid
                  ? <Badge tone="ok"><Link2 className="size-3.5" /> Hash chain intact</Badge>
                  : <Badge tone="danger"><Link2Off className="size-3.5" /> Hash chain broken</Badge>}
              </div>
              <table className="w-full text-[13px]">
                <thead className="bg-sunken/60 text-left text-xs text-muted">
                  <tr><th className="px-5 py-2 font-medium">When</th><th className="px-3 py-2 font-medium">Event</th><th className="px-3 py-2 font-medium">By</th><th className="px-5 py-2 font-medium">Hash</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {d.audit.map((e) => (
                    <tr key={e.id} className="align-top">
                      <td className="whitespace-nowrap px-5 py-2.5 text-muted">{fmtDate(e.at)}</td>
                      <td className="px-3 py-2.5"><div className="font-medium capitalize">{e.action.replace('-', ' ')}</div>{e.detail && <div className="text-xs text-muted">{e.detail}</div>}</td>
                      <td className="px-3 py-2.5 text-muted">{e.actor}</td>
                      <td className="px-5 py-2.5 font-mono text-[11px] text-faint" title={e.hash}>{e.hash.slice(0, 10)}…</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      </div>

      <Modal open={voidOpen} onClose={() => setVoidOpen(false)} title="Void envelope"
        footer={<><Button variant="ghost" onClick={() => setVoidOpen(false)}>Cancel</Button>
          <Button variant="danger" loading={busy === 'void'} onClick={() => act('void', async () => { await invoke('void', id, reason); setVoidOpen(false) }, 'Envelope voided')}>Void envelope</Button></>}>
        <p className="mb-3 text-sm text-muted">Recipients who already received it are emailed that no action is needed, with your reason. This can’t be undone.</p>
        <FormField label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></FormField>
      </Modal>
      <Modal open={!!correct} onClose={() => setCorrect(null)} title="Correct envelope" width={600}
        footer={<><Button variant="ghost" onClick={() => setCorrect(null)}>Cancel</Button>
          <Button variant="primary" loading={busy === 'correct'} onClick={() => correct && act('correct', async () => {
            await invoke('correct', id, {
              recipients: correct.recipients.filter((r) => !r.locked).map(({ id: rid, name, email }) => ({ id: rid, name, email })),
              expiresAt: correct.expires === (env.expiresAt?.slice(0, 10) ?? '') ? undefined : correct.expires ? new Date(correct.expires + 'T23:59:59').toISOString() : null,
              reminderDays: correct.reminderDays || null
            })
            setCorrect(null)
          }, 'Envelope corrected')}>Save and resend</Button></>}>
        {correct && (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted">Fix a name or email, or change the expiry. People who are waiting get a fresh copy; anyone who already finished is not affected.</p>
            <div className="flex flex-col gap-2">
              {correct.recipients.map((r, i) => (
                <div key={r.id} className="flex items-center gap-2">
                  <Input value={r.name} disabled={r.locked} aria-label="Name" onChange={(e) => { const rs = [...correct.recipients]; rs[i] = { ...r, name: e.target.value }; setCorrect({ ...correct, recipients: rs }) }} />
                  <Input value={r.email} disabled={r.locked} type="email" aria-label="Email" placeholder={r.role === 'in-person' ? 'Email (optional)' : 'email@example.com'} onChange={(e) => { const rs = [...correct.recipients]; rs[i] = { ...r, email: e.target.value }; setCorrect({ ...correct, recipients: rs }) }} />
                  <span className="w-24 shrink-0 text-xs text-muted">{r.locked ? 'Finished' : roleLabel(r.role)}</span>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <FormField label="Expires on" hint="Leave empty for no expiry">
                <Input type="date" value={correct.expires} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setCorrect({ ...correct, expires: e.target.value })} />
              </FormField>
              <FormField label="Remind every">
                <Select value={String(correct.reminderDays)} onChange={(v) => setCorrect({ ...correct, reminderDays: Number(v) })}
                  options={[{ value: '0', label: 'Never' }, { value: '1', label: 'Every day' }, { value: '2', label: 'Every 2 days' }, { value: '3', label: 'Every 3 days' }, { value: '7', label: 'Every week' }]} />
              </FormField>
            </div>
          </div>
        )}
      </Modal>
      <Modal open={!!verify} onClose={() => setVerify(null)} title="Signature check" width={680}>
        {verify && <VerifyResult result={verify} />}
      </Modal>
    </div>
  )
}
