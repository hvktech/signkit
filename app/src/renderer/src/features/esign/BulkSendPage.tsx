// Bulk send: one envelope per CSV row, from a template.
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Send, Users, CheckCircle2, XCircle, Loader2, FileSpreadsheet, Download } from 'lucide-react'
import type { Envelope } from '@shared/types'
import { Badge, Button, Card, DropZone, Empty, Field as FormField, PageHeader, Select, toast } from '@/components/ui'
import { useNav } from '@/lib/nav'
import { invoke, toU8 } from './lib'

/** Minimal RFC 4180 CSV parser (quotes, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let q = false
  const t = text.replace(/^﻿/, '')
  for (let i = 0; i < t.length; i++) {
    const c = t[i]
    if (q) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') q = false
      else cell += c
    } else if (c === '"') q = true
    else if (c === ',' || c === ';' && !t.slice(0, 200).includes(',')) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++
      row.push(cell); cell = ''
      if (row.some((x) => x.trim() !== '')) rows.push(row)
      row = []
    } else cell += c
  }
  row.push(cell)
  if (row.some((x) => x.trim() !== '')) rows.push(row)
  return rows
}

const emailOk = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim())
type Result = { row: number; name: string; email: string; state: 'waiting' | 'sending' | 'sent' | 'failed'; error?: string; id?: string }

export default function BulkSendPage({ templateId }: { templateId?: string }) {
  const { go } = useNav()
  const [templates, setTemplates] = useState<Envelope[] | null>(null)
  const [tplId, setTplId] = useState(templateId ?? '')
  const [csv, setCsv] = useState<{ name: string; header: string[]; rows: string[][] } | null>(null)
  const [results, setResults] = useState<Result[]>([])
  const [running, setRunning] = useState(false)

  useEffect(() => {
    invoke<Envelope[]>('listTemplates').then((t) => { setTemplates(t); if (!tplId && t[0]) setTplId(t[0].id) }).catch((e) => { toast.error(e); setTemplates([]) })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const tpl = templates?.find((t) => t.id === tplId)
  const firstSigner = tpl?.recipients.filter((r) => r.role !== 'cc').sort((a, b) => a.order - b.order)[0]
  const col = (h: string): number => csv?.header.findIndex((x) => x.trim().toLowerCase() === h) ?? -1
  const nameCol = col('name')
  const emailCol = col('email')
  const prefill = useMemo(() => {
    if (!csv || !tpl) return [] as { col: number; label: string; count: number }[]
    return csv.header.map((h, i) => ({ col: i, label: h.trim(), count: tpl.fields.filter((f) => (f.label ?? '').trim().toLowerCase() === h.trim().toLowerCase()).length }))
      .filter((x) => x.count > 0 && x.col !== nameCol && x.col !== emailCol)
  }, [csv, tpl, nameCol, emailCol])

  const problems = useMemo(() => {
    if (!csv) return []
    const out: string[] = []
    if (nameCol < 0 || emailCol < 0) out.push('The CSV needs "name" and "email" columns.')
    else csv.rows.forEach((r, i) => { if (!r[nameCol]?.trim() || !emailOk(r[emailCol] ?? '')) out.push(`Row ${i + 2}: missing name or invalid email`) })
    return out
  }, [csv, nameCol, emailCol])

  const loadCsv = ({ name, data }: { name: string; data: Uint8Array }): void => {
    const all = parseCsv(new TextDecoder().decode(data))
    if (all.length < 2) return toast.error('The CSV has no data rows')
    if (all.length > 501) return toast.error('Up to 500 rows per bulk send')
    setCsv({ name, header: all[0], rows: all.slice(1) })
    setResults([])
  }

  const run = async (): Promise<void> => {
    if (!csv || !tpl || !firstSigner) return
    setRunning(true)
    const list: Result[] = csv.rows.map((r, i) => ({ row: i + 2, name: r[nameCol]?.trim() ?? '', email: r[emailCol]?.trim() ?? '', state: 'waiting' }))
    setResults(list)
    const patch = (i: number, p: Partial<Result>): void => { list[i] = { ...list[i], ...p }; setResults([...list]) }
    for (let i = 0; i < csv.rows.length; i++) {
      const row = csv.rows[i]
      patch(i, { state: 'sending' })
      try {
        const { envelope, pdf } = await invoke<{ envelope: Envelope; pdf: Uint8Array }>('createFromTemplate', tpl.id)
        const env: Envelope = {
          ...envelope,
          title: `${tpl.title} – ${list[i].name}`,
          recipients: envelope.recipients.map((r) => (r.id === firstSigner.id ? { ...r, name: list[i].name, email: list[i].email } : r)),
          fields: envelope.fields.map((f) => {
            const p = prefill.find((x) => x.label.toLowerCase() === (f.label ?? '').trim().toLowerCase())
            if (!p) return f
            const v = row[p.col]?.trim() ?? ''
            if (f.type === 'checkbox') return { ...f, value: /^(1|true|yes|x)$/i.test(v) ? 'true' : 'false' }
            return { ...f, value: v || f.value }
          })
        }
        const bad = env.recipients.find((r) => r.role !== 'in-person' && !emailOk(r.email))
        if (bad) throw new Error(`Template recipient "${bad.name}" has no valid email`)
        const saved = await invoke<Envelope>('saveDraft', env, toU8(pdf))
        await invoke('send', saved.id)
        patch(i, { state: 'sent', id: saved.id })
      } catch (e) {
        patch(i, { state: 'failed', error: (e as Error).message ?? String(e) })
      }
    }
    setRunning(false)
    const sent = list.filter((r) => r.state === 'sent').length
    if (sent === list.length) toast.ok(`Sent ${sent} envelope${sent === 1 ? '' : 's'}`)
    else toast.error(`${list.length - sent} of ${list.length} failed. See the results below.`)
  }

  const sample = async (): Promise<void> => {
    const labels = Array.from(new Set((tpl?.fields ?? []).map((f) => f.label?.trim()).filter((l): l is string => !!l)))
    const header = ['name', 'email', ...labels]
    const text = header.join(',') + '\n' + ['Jane Doe', 'jane@example.com', ...labels.map(() => '')].join(',') + '\n'
    await window.api.invoke('fs:save', { name: 'bulk-send.csv', data: new TextEncoder().encode(text), extensions: ['csv'] })
  }

  const done = results.filter((r) => r.state === 'sent' || r.state === 'failed').length
  return (
    <div className="mx-auto max-w-[1180px]">
      <PageHeader title="Bulk send" subtitle="Send a template to many people at once. Each row in the CSV gets its own envelope."
        actions={<Button variant="ghost" icon={<ArrowLeft className="size-4" />} onClick={() => go({ name: 'templates' })}>Templates</Button>} />
      {templates && !templates.length ? (
        <Empty icon={<Users className="size-8" />} title="You need a template first" text="Prepare an envelope and choose “Save as template” on the last step."
          action={<Button variant="primary" onClick={() => go({ name: 'envelope-new' })}>New envelope</Button>} />
      ) : (
        <div className="grid grid-cols-[1fr_1.4fr] gap-6">
          <div className="flex flex-col gap-4">
            <Card className="flex flex-col gap-4 p-5">
              <FormField label="Template">
                <Select value={tplId} onChange={setTplId} options={(templates ?? []).map((t) => ({ value: t.id, label: t.title }))} />
              </FormField>
              {tpl && (
                <div className="text-[13px] text-muted">
                  Each row fills <b className="text-ink">{firstSigner?.name ?? 'the first signer'}</b>. Other recipients stay as saved in the template.
                  {tpl.fields.some((f) => f.label) && <> Extra columns named like a field label (e.g. <span className="font-mono text-xs">{tpl.fields.find((f) => f.label)?.label}</span>) prefill that field.</>}
                </div>
              )}
              <Button size="sm" variant="ghost" className="self-start" icon={<Download className="size-4" />} onClick={sample} disabled={!tpl}>Download sample CSV</Button>
            </Card>
            <Card className="p-5">
              <h3 className="mb-3 text-sm font-semibold">Recipients CSV</h3>
              {csv ? (
                <div className="flex items-center gap-3 rounded-xl border border-line bg-sunken/50 p-3">
                  <div className="grid size-10 place-items-center rounded-lg bg-accent-soft text-accent"><FileSpreadsheet className="size-5" /></div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{csv.name}</div>
                    <div className="text-xs text-muted">{csv.rows.length} rows · {prefill.length} prefill column{prefill.length === 1 ? '' : 's'}</div>
                  </div>
                  <Button size="sm" variant="ghost" disabled={running} onClick={() => { setCsv(null); setResults([]) }}>Replace</Button>
                </div>
              ) : (
                <DropZone accept=".csv,text/csv" onFiles={([f]) => loadCsv(f)} label="Drop a CSV here or click to choose" hint="Columns: name, email, plus optional field labels." />
              )}
              {problems.length > 0 && (
                <div className="mt-3 rounded-lg border border-danger/30 bg-danger/8 p-3 text-xs text-danger">
                  {problems.slice(0, 5).map((p) => <div key={p}>{p}</div>)}
                  {problems.length > 5 && <div>…and {problems.length - 5} more</div>}
                </div>
              )}
            </Card>
            <Button variant="primary" size="lg" icon={<Send className="size-5" />} loading={running} disabled={!csv || !tpl || problems.length > 0 || running}
              onClick={run}>{csv ? `Send ${csv.rows.length} envelope${csv.rows.length === 1 ? '' : 's'}` : 'Send'}</Button>
          </div>

          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-5 py-3">
              <span className="text-sm font-semibold">{results.length ? 'Results' : 'Preview'}</span>
              {results.length > 0 && <span className="text-xs text-muted">{done} / {results.length}</span>}
            </div>
            {results.length > 0 && (
              <div className="h-1 bg-sunken"><div className="h-full bg-accent transition-all" style={{ width: `${(done / results.length) * 100}%` }} /></div>
            )}
            {!csv ? (
              <div className="p-10 text-center text-sm text-muted">Add a CSV to see who will receive an envelope.</div>
            ) : (
              <div className="max-h-[60vh] overflow-auto">
                <table className="w-full text-[13px]">
                  <thead className="sticky top-0 bg-panel text-left text-xs text-muted">
                    <tr><th className="px-5 py-2 font-medium">#</th><th className="px-3 py-2 font-medium">Name</th><th className="px-3 py-2 font-medium">Email</th>
                      {prefill.map((p) => <th key={p.col} className="px-3 py-2 font-medium">{p.label}</th>)}
                      <th className="px-5 py-2 font-medium">Status</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {csv.rows.map((r, i) => {
                      const res = results[i]
                      return (
                        <tr key={i}>
                          <td className="px-5 py-2 text-faint">{i + 2}</td>
                          <td className="px-3 py-2">{r[nameCol]}</td>
                          <td className="px-3 py-2 text-muted">{r[emailCol]}</td>
                          {prefill.map((p) => <td key={p.col} className="px-3 py-2 text-muted">{r[p.col]}</td>)}
                          <td className="px-5 py-2">
                            {!res ? <Badge>Ready</Badge>
                              : res.state === 'waiting' ? <Badge>Queued</Badge>
                                : res.state === 'sending' ? <span className="flex items-center gap-1.5 text-xs text-accent"><Loader2 className="size-3.5 animate-spin" />Sending</span>
                                  : res.state === 'sent' ? <button className="flex items-center gap-1.5 text-xs text-ok hover:underline" onClick={() => go({ name: 'envelope', id: res.id! })}><CheckCircle2 className="size-3.5" />Sent</button>
                                    : <span className="flex items-center gap-1.5 text-xs text-danger" title={res.error}><XCircle className="size-3.5" /><span className="max-w-[220px] truncate">{res.error}</span></span>}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  )
}
