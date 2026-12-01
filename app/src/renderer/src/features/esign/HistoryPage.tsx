// History: every finished envelope and self-signed document kept in the encrypted vault.
import { useEffect, useMemo, useState } from 'react'
import { History, Search, Eye, Download, FileJson, FileText, ShieldCheck, Trash2, HardDrive, MoreHorizontal, Award, ArrowUpRight, Link2, Link2Off } from 'lucide-react'
import type { AuditEvent, HistoryRecord, SignatureVerification } from '@shared/types'
import { Badge, Button, Card, Empty, Input, Modal, PageHeader, Select, Sparkline, StatTile, cx, dailyCounts, toast } from '@/components/ui'
import { useNav } from '@/lib/nav'
import { formatBytes } from '@/lib/pdf'
import PdfPagesView from './PdfPagesView'
import { VerifyResult } from './VerifyPage'
import { STATUS_LABEL, fmtDate, invoke, statusTone, toU8 } from './lib'

type Sort = 'newest' | 'oldest' | 'title' | 'size'

export default function HistoryPage() {
  const { go } = useNav()
  const [data, setData] = useState<{ items: HistoryRecord[]; totalBytes: number } | null>(null)
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('all')
  const [kind, setKind] = useState('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sort, setSort] = useState<Sort>('newest')
  const [busy, setBusy] = useState('')
  const [menu, setMenu] = useState<string | null>(null)
  const [preview, setPreview] = useState<{ rec: HistoryRecord; which: 'final' | 'certificate'; pdf: Uint8Array } | null>(null)
  const [audit, setAudit] = useState<{ rec: HistoryRecord; audit: AuditEvent[]; chainValid: boolean } | null>(null)
  const [verify, setVerify] = useState<SignatureVerification | null>(null)
  const [del, setDel] = useState<HistoryRecord | null>(null)

  const load = (): void => {
    invoke<{ items: HistoryRecord[]; totalBytes: number }>('listHistory').then(setData).catch((e) => { toast.error(e); setData({ items: [], totalBytes: 0 }) })
  }
  useEffect(load, [])
  useEffect(() => {
    if (!menu) return
    const close = (): void => setMenu(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [menu])

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const fromT = from ? Date.parse(from + 'T00:00:00') : -Infinity
    const toT = to ? Date.parse(to + 'T23:59:59') : Infinity
    const list = (data?.items ?? []).filter((r) => {
      if (status !== 'all' && r.status !== status) return false
      if (kind !== 'all' && r.kind !== kind) return false
      const t = Date.parse(r.finishedAt)
      if (t < fromT || t > toT) return false
      return !needle || r.title.toLowerCase().includes(needle) || r.parties.some((p) => p.toLowerCase().includes(needle)) || r.id.toLowerCase().includes(needle)
    })
    const cmp: Record<Sort, (a: HistoryRecord, b: HistoryRecord) => number> = {
      newest: (a, b) => b.finishedAt.localeCompare(a.finishedAt),
      oldest: (a, b) => a.finishedAt.localeCompare(b.finishedAt),
      title: (a, b) => a.title.localeCompare(b.title),
      size: (a, b) => b.sizeBytes - a.sizeBytes
    }
    return [...list].sort(cmp[sort])
  }, [data, q, status, kind, from, to, sort])

  const act = async (key: string, fn: () => Promise<unknown>): Promise<void> => {
    setBusy(key)
    try { await fn() } catch (e) { toast.error(e) } finally { setBusy('') }
  }
  const open = (rec: HistoryRecord, which: 'final' | 'certificate' = 'final'): Promise<void> => act(`open:${rec.id}`, async () => {
    setPreview({ rec, which, pdf: toU8(await invoke('historyDocument', rec.kind, rec.id, which)) })
  })
  const save = (rec: HistoryRecord, which: 'final' | 'certificate'): Promise<void> => act(`save:${rec.id}`, async () => {
    if (await invoke<string | null>('historySave', rec.kind, rec.id, which)) toast.ok('Copy saved')
  })
  const exportAudit = (rec: HistoryRecord, format: 'pdf' | 'json'): Promise<void> => act(`audit:${rec.id}`, async () => {
    if (await invoke<string | null>('exportAudit', rec.kind, rec.id, format)) toast.ok(`Audit trail exported as ${format.toUpperCase()}`)
  })
  const showAudit = (rec: HistoryRecord): Promise<void> => act(`trail:${rec.id}`, async () => {
    const r = await invoke<{ audit: AuditEvent[]; chainValid: boolean }>('historyAudit', rec.kind, rec.id)
    setAudit({ rec, ...r })
  })
  const verifyRec = (rec: HistoryRecord): Promise<void> => act(`verify:${rec.id}`, async () => {
    const pdf = toU8(await invoke('historyDocument', rec.kind, rec.id, 'final'))
    const r = await invoke<SignatureVerification>('verify', pdf)
    if (!r.signed) toast.info('This document has no digital signature (it was not completed).')
    else setVerify(r)
  })
  const remove = (): Promise<void> => act('delete', async () => {
    if (!del) return
    await invoke('deleteHistory', del.kind, del.id)
    toast.ok('Deleted from this computer')
    setDel(null)
    load()
  })

  const statuses = ['all', 'completed', 'declined', 'voided', 'expired']
  return (
    <div className="mx-auto max-w-[1180px]">
      <PageHeader title="History" subtitle="Finished signing requests and documents you signed yourself, kept encrypted on this computer."
        actions={data && (
          <div className="flex items-center gap-2 rounded-full border border-line bg-panel px-4 py-2 text-[13px] font-medium text-muted shadow-card" title="Space used in the encrypted vault by these records">
            <HardDrive className="size-4" /> {formatBytes(data.totalBytes)} used · {data.items.length} item{data.items.length === 1 ? '' : 's'}
          </div>
        )} />

      {data && data.items.length > 0 && (
        <div className="mb-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <div className="rounded-[24px] bg-grad-lavender p-5 text-[#1b2440] shadow-card dark:text-white">
            <div className="text-[13px] font-semibold opacity-80">Vault</div>
            <div className="text-[34px] font-extrabold leading-tight tracking-tight">{data.items.length} <span className="text-base font-bold">records</span></div>
            <div className="mt-3 grid grid-cols-3 gap-2.5">
              <StatTile tone="navy" label="Completed" value={data.items.filter((r) => r.status === 'completed').length} />
              <StatTile tone="lime" label="Signed myself" value={data.items.filter((r) => r.kind === 'self-sign').length} />
              <StatTile tone="white" label="Stored" value={formatBytes(data.totalBytes)} />
            </div>
          </div>
          <div className="rounded-[24px] border border-line/70 bg-panel p-5 shadow-card">
            <div className="text-[15px] font-extrabold tracking-tight">Finished this week</div>
            <div className="text-[13px] text-muted">Documents completed per day</div>
            <Sparkline values={dailyCounts(data.items.map((r) => r.finishedAt))} height={86} className="mt-2" label="Documents finished this week" />
          </div>
        </div>
      )}
      <Card className="mb-4 flex flex-wrap items-center gap-2 p-3">
        <div className="relative min-w-[220px] flex-1">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, name, email or ID" className="pr-11" aria-label="Search history" />
          <Search className="pointer-events-none absolute right-4 top-1/2 size-4 -translate-y-1/2 text-orange" />
        </div>
        <Select value={status} onChange={setStatus} className="w-36" options={statuses.map((s) => ({ value: s, label: s === 'all' ? 'All statuses' : STATUS_LABEL[s] }))} />
        <Select value={kind} onChange={setKind} className="w-36" options={[{ value: 'all', label: 'All types' }, { value: 'envelope', label: 'Documents' }, { value: 'self-sign', label: 'Signed myself' }]} />
        <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="!w-[160px]" aria-label="From date" title="From" />
        <span className="text-xs text-faint">to</span>
        <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="!w-[160px]" aria-label="To date" title="To" />
        <Select value={sort} onChange={(v) => setSort(v as Sort)} className="w-32" options={[{ value: 'newest', label: 'Newest' }, { value: 'oldest', label: 'Oldest' }, { value: 'title', label: 'Title A–Z' }, { value: 'size', label: 'Largest' }]} />
      </Card>

      {!data ? (
        <div className="p-10 text-center text-sm text-muted">Loading…</div>
      ) : !data.items.length ? (
        <Empty icon={<History className="size-8" />} title="Nothing here yet"
          text="Completed, declined, voided and expired documents appear here, along with documents you sign yourself." />
      ) : !rows.length ? (
        <Empty icon={<Search className="size-8" />} title="No matches" text="Try a different search or clear the filters."
          action={<Button onClick={() => { setQ(''); setStatus('all'); setKind('all'); setFrom(''); setTo('') }}>Clear filters</Button>} />
      ) : (
        <div className="overflow-visible">
          <table className="w-full border-separate border-spacing-y-2 text-[13px] [&_tbody_td]:bg-panel [&_tbody_td]:border-y [&_tbody_td]:border-line/70 [&_tbody_td:first-child]:rounded-l-[18px] [&_tbody_td:first-child]:border-l [&_tbody_td:last-child]:rounded-r-[18px] [&_tbody_td:last-child]:border-r">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="w-[34%] px-5 py-2.5 font-medium">Document</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 font-medium">Finished</th>
                <th className="px-3 py-2.5 font-medium">Size</th>
                <th className="px-5 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.kind + r.id} className="align-middle shadow-card [&:hover_td]:border-orange/50">
                  <td className="max-w-0 px-5 py-3">
                    <div className="flex items-center gap-3">
                      <div className={cx('grid size-10 shrink-0 place-items-center rounded-[13px]', r.kind === 'self-sign' ? 'bg-grad-lime text-[#1b2440]' : 'bg-grad-sky text-[#1b2440]')}>
                        <FileText className="size-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate font-medium">{r.title || 'Untitled'}</div>
                        <div className="truncate text-xs text-muted">{r.kind === 'self-sign' ? 'Signed myself' : r.parties.map((p) => p.replace(/ <.*$/, '')).join(', ')}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3"><Badge tone={statusTone(r.status)}>{STATUS_LABEL[r.status]}</Badge></td>
                  <td className="whitespace-nowrap px-3 py-3 text-muted">{fmtDate(r.finishedAt)}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-muted">{formatBytes(r.sizeBytes)}</td>
                  <td className="px-5 py-3">
                    <div className="relative flex items-center justify-end gap-1">
                      <Button size="sm" variant="ghost" icon={<Eye className="size-4" />} loading={busy === `open:${r.id}`} onClick={() => open(r)}>Open</Button>
                      <Button size="sm" variant="ghost" icon={<Download className="size-4" />} loading={busy === `save:${r.id}`} onClick={() => save(r, 'final')} aria-label="Save a copy">Save</Button>
                      <button onClick={(e) => { e.stopPropagation(); setMenu(menu === r.id ? null : r.id) }}
                        className="grid size-8 place-items-center rounded-lg text-muted hover:bg-sunken hover:text-ink" aria-label="More actions" aria-expanded={menu === r.id}>
                        <MoreHorizontal className="size-4" />
                      </button>
                      {menu === r.id && (
                        <div className="absolute right-0 top-9 z-30 w-56 rounded-xl border border-line bg-panel p-1 shadow-xl" role="menu" onClick={(e) => e.stopPropagation()}>
                          {[
                            ...(r.kind === 'envelope' ? [{ icon: <Award className="size-4" />, label: 'View certificate', fn: () => open(r, 'certificate') }] : []),
                            ...(r.kind === 'envelope' ? [{ icon: <Download className="size-4" />, label: 'Save certificate', fn: () => save(r, 'certificate') }] : []),
                            { icon: <Link2 className="size-4" />, label: 'View audit trail', fn: () => showAudit(r) },
                            { icon: <FileText className="size-4" />, label: 'Export audit (PDF)', fn: () => exportAudit(r, 'pdf') },
                            { icon: <FileJson className="size-4" />, label: 'Export audit (JSON)', fn: () => exportAudit(r, 'json') },
                            { icon: <ShieldCheck className="size-4" />, label: 'Verify signature', fn: () => verifyRec(r) },
                            ...(r.kind === 'envelope' ? [{ icon: <ArrowUpRight className="size-4" />, label: 'Document details', fn: () => go({ name: 'envelope', id: r.id }) }] : [])
                          ].map((m) => (
                            <button key={m.label} role="menuitem" onClick={() => { setMenu(null); void m.fn() }}
                              className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] text-ink hover:bg-sunken">
                              <span className="text-muted">{m.icon}</span>{m.label}
                            </button>
                          ))}
                          <div className="my-1 h-px bg-line" />
                          <button role="menuitem" onClick={() => { setMenu(null); setDel(r) }}
                            className="flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] text-danger hover:bg-danger/8">
                            <Trash2 className="size-4" />Delete…
                          </button>
                        </div>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={!!preview} onClose={() => setPreview(null)} title={preview ? `${preview.rec.title}${preview.which === 'certificate' ? ' – certificate' : ''}` : ''} width={860}
        footer={preview && <>
          <Button onClick={() => save(preview.rec, preview.which)} icon={<Download className="size-4" />}>Save copy</Button>
          <Button variant="primary" onClick={() => setPreview(null)}>Close</Button>
        </>}>
        {preview && <div className="max-h-[70vh] overflow-auto rounded-lg bg-sunken"><PdfPagesView data={preview.pdf} maxWidth={780} /></div>}
      </Modal>

      <Modal open={!!audit} onClose={() => setAudit(null)} title="Audit trail" width={780}
        footer={audit && <>
          <Button icon={<FileJson className="size-4" />} onClick={() => exportAudit(audit.rec, 'json')}>Export JSON</Button>
          <Button variant="primary" icon={<FileText className="size-4" />} onClick={() => exportAudit(audit.rec, 'pdf')}>Export PDF</Button>
        </>}>
        {audit && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{audit.audit.length} events</span>
              {audit.chainValid ? <Badge tone="ok"><Link2 className="size-3.5" /> Hash chain intact</Badge> : <Badge tone="danger"><Link2Off className="size-3.5" /> Hash chain broken</Badge>}
            </div>
            <div className="max-h-[55vh] overflow-auto rounded-lg border border-line">
              <table className="w-full text-[13px]">
                <tbody>
                  {audit.audit.map((e) => (
                    <tr key={e.id} className="align-top">
                      <td className="whitespace-nowrap px-3 py-2 text-muted">{fmtDate(e.at)}</td>
                      <td className="px-3 py-2"><div className="font-medium capitalize">{e.action.replace('-', ' ')}</div>{e.detail && <div className="text-xs text-muted">{e.detail}</div>}</td>
                      <td className="px-3 py-2 text-muted">{e.actor}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!verify} onClose={() => setVerify(null)} title="Signature check" width={680}>
        {verify && <VerifyResult result={verify} />}
      </Modal>

      <Modal open={!!del} onClose={() => setDel(null)} title="Delete from history"
        footer={<><Button variant="ghost" onClick={() => setDel(null)}>Cancel</Button><Button variant="danger" loading={busy === 'delete'} onClick={remove}>Delete permanently</Button></>}>
        <p className="text-sm text-muted">
          “{del?.title}” will be removed from this computer, including the {del?.kind === 'envelope' ? 'signed PDF, certificate of completion and audit trail' : 'signed PDF and its audit record'}. Save a copy first if you need it. This can’t be undone.
        </p>
      </Modal>
    </div>
  )
}
