// Office documents → PDF (LibreOffice or Microsoft Office, run locally by the main process).
import { useEffect, useState } from 'react'
import { PDFDocument } from 'pdf-lib'
import { CheckCircle2, Circle, Loader2, Plus, X, XCircle } from 'lucide-react'
import { Badge, Card, DropZone, toast } from '@/components/ui'
import { formatBytes, stripExt } from '@/lib/pdf'
import { Check, Notice, OptionsPanel, ResultCard, Workspace, useRunner } from '../components'
import { savePdf, type OutFile } from '../lib'

const EXTS = ['doc', 'docx', 'odt', 'rtf', 'txt', 'xls', 'xlsx', 'ods', 'csv', 'ppt', 'pptx', 'odp']
const ACCEPT = EXTS.map((e) => '.' + e).join(',')
interface Engines { bundled: string | null; libreoffice: string | null; msoffice: { word: boolean; excel: boolean; powerpoint: boolean } }
type Status = 'pending' | 'working' | 'done' | 'error'
interface Item { id: string; name: string; data: Uint8Array; status: Status; error?: string; pdf?: Uint8Array }

export default function OfficeToPdfTool() {
  const [items, setItems] = useState<Item[]>([])
  const [engines, setEngines] = useState<Engines | null>(null)
  const [combine, setCombine] = useState(false)
  const r = useRunner<OutFile[]>()

  useEffect(() => { window.api.invoke<Engines>('convert:officeEngines').then(setEngines).catch(() => {}) }, [])

  const add = (files: { name: string; data: Uint8Array }[]): void => {
    const ok = files.filter((f) => EXTS.includes(f.name.split('.').pop()?.toLowerCase() ?? ''))
    if (ok.length < files.length) toast.error('Some files were skipped — only Word, Excel, PowerPoint, OpenDocument, RTF, TXT and CSV files are supported.')
    setItems((s) => [...s, ...ok.map((f) => ({ id: crypto.randomUUID(), name: f.name, data: f.data, status: 'pending' as Status }))])
    r.setResult(null)
  }
  const patch = (id: string, p: Partial<Item>): void => setItems((s) => s.map((i) => (i.id === id ? { ...i, ...p } : i)))

  const anyEngine = !engines || !!(engines.bundled || engines.libreoffice || engines.msoffice.word || engines.msoffice.excel || engines.msoffice.powerpoint)
  const engineName = !engines ? null : engines.bundled || engines.libreoffice ? 'LibreOffice' : anyEngine ? 'Microsoft Office' : null

  const run = (): Promise<void> =>
    r.run(async () => {
      const done: { name: string; data: Uint8Array }[] = []
      for (const [n, it] of items.entries()) {
        r.setProgress(`Converting ${n + 1} of ${items.length}…`)
        if (it.status === 'done' && it.pdf) { done.push({ name: it.name, data: it.pdf }); continue }
        patch(it.id, { status: 'working', error: undefined })
        try {
          const res = await window.api.invoke<{ data: Uint8Array; engine: string }>('convert:officeToPdf', { name: it.name, data: it.data })
          patch(it.id, { status: 'done', pdf: res.data })
          done.push({ name: it.name, data: res.data })
        } catch (e) {
          patch(it.id, { status: 'error', error: e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e) })
        }
      }
      if (!done.length) throw new Error('No files could be converted.')
      if (done.length < items.length) toast.error(`${items.length - done.length} file(s) could not be converted.`)
      if (combine && done.length > 1) {
        r.setProgress('Combining…')
        const out = await PDFDocument.create()
        for (const d of done) {
          const src = await PDFDocument.load(d.data, { ignoreEncryption: true })
          for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p)
        }
        return [{ name: 'combined.pdf', data: await savePdf(out) }]
      }
      return done.map((d) => ({ name: `${stripExt(d.name)}.pdf`, data: d.data }))
    })

  if (!items.length)
    return (
      <div className="flex flex-col gap-3">
        {engines && !anyEngine && <Notice tone="warn">No converter found. Install LibreOffice (free) or Microsoft Office to convert documents.</Notice>}
        <DropZone multiple accept={ACCEPT} onFiles={add} label="Drop documents here or click to choose" hint="Word, Excel, PowerPoint, OpenDocument, RTF, TXT, CSV. Converted on this computer." />
      </div>
    )

  return (
    <Workspace
      main={<>
        <div className="mb-3 flex items-center justify-between text-[13px] text-muted">
          <span>{items.length} file{items.length > 1 ? 's' : ''}</span>
          <label className="cursor-pointer">
            <input type="file" multiple accept={ACCEPT} className="hidden" onChange={async (e) => {
              const fl = Array.from(e.target.files ?? [])
              e.target.value = ''
              add(await Promise.all(fl.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }))))
            }} />
            <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-panel px-3 font-medium text-ink hover:bg-sunken"><Plus className="size-4" /> Add files</span>
          </label>
        </div>
        <Card className="divide-y divide-line">
          {items.map((it) => (
            <div key={it.id} className="flex items-center gap-3 px-4 py-3">
              <StatusIcon s={it.status} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium" title={it.name}>{it.name}</div>
                <div className={it.status === 'error' ? 'text-xs text-danger' : 'text-xs text-muted'}>
                  {it.status === 'error' ? it.error : `${formatBytes(it.data.length)}${it.pdf ? ` → ${formatBytes(it.pdf.length)} PDF` : ''}`}
                </div>
              </div>
              <Badge>{it.name.split('.').pop()?.toUpperCase()}</Badge>
              <button disabled={r.running} onClick={() => { setItems((s) => s.filter((i) => i.id !== it.id)); r.setResult(null) }} aria-label={`Remove ${it.name}`}
                className="rounded-md p-1 text-muted hover:text-danger disabled:opacity-40">
                <X className="size-4" />
              </button>
            </div>
          ))}
        </Card>
      </>}
      side={<>
        {r.result && <ResultCard files={r.result} zipName="converted_pdfs.zip" onReset={() => r.setResult(null)} />}
        <OptionsPanel runLabel={`Convert ${items.length} file${items.length > 1 ? 's' : ''}`} onRun={run} running={r.running} progress={r.progress} disabled={!anyEngine}
          note={<p className="text-xs text-muted">{engineName ? `Uses ${engineName} on this computer.` : engines ? 'No converter installed.' : 'Checking converters…'}</p>}>
          <Check checked={combine} onChange={setCombine} label="Combine into one PDF" hint="In the order shown." />
          {engines && !anyEngine && <Notice tone="warn">Install LibreOffice or Microsoft Office to convert documents.</Notice>}
        </OptionsPanel>
      </>}
    />
  )
}

function StatusIcon({ s }: { s: Status }) {
  if (s === 'working') return <Loader2 className="size-5 animate-spin text-accent" aria-label="Converting" />
  if (s === 'done') return <CheckCircle2 className="size-5 text-ok" aria-label="Converted" />
  if (s === 'error') return <XCircle className="size-5 text-danger" aria-label="Failed" />
  return <Circle className="size-5 text-faint" aria-label="Waiting" />
}

