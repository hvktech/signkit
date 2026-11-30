// Repair, web-optimize (linearize) and PDF/A-2b preparation — all via the bundled PDF engine.
import { useState } from 'react'
import { DropZone } from '@/components/ui'
import { stripExt } from '@/lib/pdf'
import { Check, FileBar, Notice, OptionsPanel, PdfDrop, ResultCard, Workspace, useRunner, useSinglePdf } from '../components'
import type { OutFile } from '../lib'
import { ipcError, useEngine } from '../useNativeTools'
import { EngineMissing } from './Security'

type WithNotes = { files: OutFile[]; notes: string[] }

function Notes({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-ink">{title}</div>
      <ul className="max-h-40 list-disc overflow-auto pl-4 text-xs text-muted">
        {items.map((w, i) => <li key={i} className="break-words">{w}</li>)}
      </ul>
    </div>
  )
}

// ---------- Repair ----------
export function RepairTool() {
  const engine = useEngine()
  const [file, setFile] = useState<{ name: string; data: Uint8Array } | null>(null)
  const r = useRunner<WithNotes>()
  if (engine === null) return null
  if (!engine) return <EngineMissing />
  if (!file) return <DropZone onFiles={(f) => { r.setResult(null); if (f[0]) setFile(f[0]) }} label="Drop a damaged PDF here" />

  const run = (): Promise<void> =>
    r.run(async () => {
      const res = await window.api.invoke<{ data: Uint8Array; warnings: string[] }>('pdf:repair', { data: file.data }).catch((e) => { throw ipcError(e) })
      return { files: [{ name: `${stripExt(file.name)}_repaired.pdf`, data: res.data }], notes: res.warnings }
    })
  return (
    <Workspace
      main={<>
        <FileBar name={file.name} size={file.data.length} onClear={() => { setFile(null); r.setResult(null) }} />
        <Notice>Rebuilds the file structure (cross-reference table, broken streams and object numbers) and saves a fixed copy. Content that is truly lost can't be recovered.</Notice>
      </>}
      side={<>
        {r.result && (
          <ResultCard files={r.result.files} onReset={() => r.setResult(null)}
            extra={r.result.notes.length
              ? <Notes title={`Fixed ${r.result.notes.length} problem${r.result.notes.length === 1 ? '' : 's'}`} items={r.result.notes} />
              : <p className="text-xs text-muted">No problems found. The copy is a clean rewrite.</p>} />
        )}
        <OptionsPanel runLabel="Repair PDF" onRun={run} running={r.running} progress="Repairing…" />
      </>}
    />
  )
}

// ---------- Optimize for web ----------
export function LinearizeTool() {
  const engine = useEngine()
  const { pdf, loading, load, clear } = useSinglePdf()
  const [optimize, setOptimize] = useState(true)
  const r = useRunner<OutFile[]>()
  if (engine === null) return null
  if (!engine) return <EngineMissing />
  if (!pdf) return <PdfDrop onFiles={(f) => { r.setResult(null); load(f) }} loading={loading} />

  const run = (): Promise<void> =>
    r.run(async () => {
      const data = await window.api.invoke<Uint8Array>('pdf:linearize', { data: pdf.bytes, optimize }).catch((e) => { throw ipcError(e) })
      return [{ name: `${stripExt(pdf.name)}_web.pdf`, data }]
    })
  return (
    <Workspace
      main={<>
        <FileBar name={pdf.name} size={pdf.bytes.length} pages={pdf.pages} onClear={() => { clear(); r.setResult(null) }} />
        <Notice>Reorders the file so the first page shows while the rest is still downloading (“Fast Web View”). Content is unchanged.</Notice>
      </>}
      side={<>
        {r.result && <ResultCard files={r.result} before={pdf.bytes.length} onReset={() => r.setResult(null)} />}
        <OptionsPanel runLabel="Optimize for web" onRun={run} running={r.running} progress="Optimizing…">
          <Check checked={optimize} onChange={setOptimize} label="Also recompress streams" hint="Lossless. Usually makes the file a little smaller." />
        </OptionsPanel>
      </>}
    />
  )
}

// ---------- PDF/A-2b preparation ----------
export function PdfaTool() {
  const engine = useEngine()
  const { pdf, loading, load, clear } = useSinglePdf()
  const r = useRunner<WithNotes>()
  if (engine === null) return null
  if (!engine) return <EngineMissing />
  if (!pdf) return <PdfDrop onFiles={(f) => { r.setResult(null); load(f) }} loading={loading} />

  const run = (): Promise<void> =>
    r.run(async () => {
      const res = await window.api.invoke<{ data: Uint8Array; notes: string[] }>('pdf:pdfa', { data: pdf.bytes }).catch((e) => { throw ipcError(e) })
      return { files: [{ name: `${stripExt(pdf.name)}_pdfa.pdf`, data: res.data }], notes: res.notes }
    })
  return (
    <Workspace
      main={<>
        <FileBar name={pdf.name} size={pdf.bytes.length} pages={pdf.pages} onClear={() => { clear(); r.setResult(null) }} />
        <Notice tone="warn">
          PDF/A-2b preparation, not certified validation. SignKit adds PDF/A-2b identification, an sRGB colour profile and
          document metadata, and removes JavaScript, encryption and attachments. It does not embed missing fonts or convert
          colours, so some files may still fail a strict PDF/A checker.
        </Notice>
      </>}
      side={<>
        {r.result && <ResultCard files={r.result.files} onReset={() => r.setResult(null)} extra={<Notes title="Changes" items={r.result.notes} />} />}
        <OptionsPanel runLabel="Prepare for archiving" onRun={run} running={r.running} progress="Preparing…" />
      </>}
    />
  )
}
