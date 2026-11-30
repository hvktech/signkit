import { useEffect, useMemo, useState } from 'react'
import { Plus, Search, MailCheck, FileInput, Send, ChevronRight } from 'lucide-react'
import type { Envelope } from '@shared/types'
import { Badge, Button, Card, Empty, Input, PageHeader, cx, toast } from '@/components/ui'
import { useNav } from '@/lib/nav'
import { RecipientDot } from './Fields'
import { STATUS_LABEL, fmtDate, invoke, progress, statusTone } from './lib'

const TABS = [
  { key: 'all', label: 'All', match: () => true },
  { key: 'draft', label: 'Drafts', match: (e: Envelope) => e.status === 'draft' },
  { key: 'sent', label: 'Waiting', match: (e: Envelope) => e.status === 'sent' },
  { key: 'completed', label: 'Completed', match: (e: Envelope) => e.status === 'completed' },
  { key: 'closed', label: 'Declined / Voided', match: (e: Envelope) => ['declined', 'voided', 'expired'].includes(e.status) }
]

export default function EnvelopesPage() {
  const { go } = useNav()
  const [list, setList] = useState<Envelope[] | null>(null)
  const [tab, setTab] = useState('all')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState<'' | 'check' | 'import'>('')

  const load = (): void => { invoke<Envelope[]>('listEnvelopes').then(setList).catch((e) => { toast.error(e); setList([]) }) }
  useEffect(load, [])
  useEffect(() => window.api.on('esign:changed', () => load()), []) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const t = TABS.find((x) => x.key === tab)!
    const s = q.trim().toLowerCase()
    return (list ?? []).filter(t.match).filter((e) => !s || e.title.toLowerCase().includes(s) ||
      e.recipients.some((r) => r.name.toLowerCase().includes(s) || r.email.toLowerCase().includes(s)))
  }, [list, tab, q])

  const check = async (): Promise<void> => {
    setBusy('check')
    try {
      const r = await invoke<{ checked: number; imported: number; viewed?: number; errors: string[] }>('checkReplies')
      if (r.imported) toast.ok(`Imported ${r.imported} repl${r.imported > 1 ? 'ies' : 'y'}`)
      else if (r.viewed) toast.info(`${r.viewed} recipient${r.viewed > 1 ? 's' : ''} opened the signing link`)
      else toast.info('No new replies')
      r.errors.slice(0, 2).forEach((e) => toast.error(e))
      load()
    } catch (e) { toast.error(e) } finally { setBusy('') }
  }

  const importFile = async (): Promise<void> => {
    const files = await window.api.invoke<{ path: string }[]>('fs:openPdfs', { extensions: ['signkit'] })
    if (!files.length) return
    setBusy('import')
    try {
      const env = await invoke<Envelope>('importReply', files[0].path)
      toast.ok(env.status === 'completed' ? 'Reply imported. Everyone has signed — final PDF sent.' : 'Reply imported')
      load()
    } catch (e) { toast.error(e) } finally { setBusy('') }
  }

  const count = (k: string): number => (list ?? []).filter(TABS.find((t) => t.key === k)!.match).length

  return (
    <div className="mx-auto max-w-[1180px]">
      <PageHeader
        title="Envelopes"
        subtitle="Documents you sent for signature."
        actions={<>
          <Button icon={<MailCheck className="size-4" />} loading={busy === 'check'} onClick={check}>Check for replies</Button>
          <Button icon={<FileInput className="size-4" />} loading={busy === 'import'} onClick={importFile}>Import reply</Button>
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => go({ name: 'envelope-new' })}>New envelope</Button>
        </>}
      />
      <div className="mb-4 flex items-center gap-4">
        <div className="flex gap-1 rounded-lg bg-sunken p-1" role="tablist">
          {TABS.map((t) => (
            <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
              className={cx('flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium', tab === t.key ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink')}>
              {t.label}
              {list && <span className="text-xs text-faint">{count(t.key)}</span>}
            </button>
          ))}
        </div>
        <div className="relative ml-auto w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title or recipient" className="pl-9" aria-label="Search envelopes" />
        </div>
      </div>

      {list && !shown.length ? (
        <Empty icon={<Send className="size-8" />} title={list.length ? 'Nothing here' : 'No envelopes yet'}
          text={list.length ? 'Try another tab or search.' : 'Send a document for signature by email. Signers use the free SignKit app.'}
          action={!list.length && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => go({ name: 'envelope-new' })}>New envelope</Button>} />
      ) : (
        <Card className="divide-y divide-line overflow-hidden">
          {(list ? shown : []).map((e) => {
            const p = progress(e)
            return (
              <button key={e.id} onClick={() => go({ name: 'envelope', id: e.id })}
                className="flex w-full items-center gap-4 px-5 py-3.5 text-left transition-colors hover:bg-sunken/60">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{e.title || 'Untitled'}</div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                    {e.recipients.slice(0, 4).map((r) => <RecipientDot key={r.id} r={r} size={8} />)}
                    <span className="truncate">{e.recipients.map((r) => r.name).join(', ') || 'No recipients'}</span>
                  </div>
                </div>
                {e.status === 'sent' && p.total > 0 && (
                  <div className="flex w-32 items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sunken">
                      <div className="h-full rounded-full bg-accent" style={{ width: `${(p.done / p.total) * 100}%` }} />
                    </div>
                    <span className="text-xs text-muted">{p.done}/{p.total}</span>
                  </div>
                )}
                <Badge tone={statusTone(e.status)}>{STATUS_LABEL[e.status]}</Badge>
                <span className="w-36 text-right text-xs text-faint">{fmtDate(e.updatedAt)}</span>
                <ChevronRight className="size-4 text-faint" />
              </button>
            )
          })}
          {!list && <div className="px-5 py-10 text-center text-sm text-muted">Loading…</div>}
        </Card>
      )}
    </div>
  )
}
