// Protect / unlock — encryption needs qpdf or Ghostscript (pdf-lib cannot encrypt).
import { useState } from 'react'
import { ExternalLink, Eye, EyeOff, Lock, RefreshCw } from 'lucide-react'
import { Button, Card, DropZone, Field, Input, toast } from '@/components/ui'
import { loadPdf, stripExt } from '@/lib/pdf'
import { FileBar, Notice, OptionsPanel, PdfDrop, ResultCard, Workspace, useRunner, useSinglePdf } from '../components'
import { closeView, pdfErrorMessage, type OutFile } from '../lib'
import { useNativeTools, type NativeTools } from '../useNativeTools'

const open = (url: string): void => { window.api.invoke('shell:openExternal', url) }

function MissingTools({ onRecheck }: { onRecheck: () => void }) {
  return (
    <Card className="p-5">
      <div className="flex items-start gap-3">
        <Lock className="mt-0.5 size-5 text-warn" />
        <div className="flex-1">
          <div className="font-medium">A free helper tool is needed</div>
          <p className="mt-1 text-sm text-muted">
            Password encryption isn't built into SignKit's PDF engine. Install either free, open-source tool below, then click Check again.
            qpdf is recommended (small, AES-256).
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => open('https://qpdf.sourceforge.io')} icon={<ExternalLink className="size-4" />}>Get qpdf</Button>
            <Button onClick={() => open('https://ghostscript.com')} icon={<ExternalLink className="size-4" />}>Get Ghostscript</Button>
            <Button variant="ghost" onClick={onRecheck} icon={<RefreshCw className="size-4" />}>Check again</Button>
          </div>
          <p className="mt-3 text-xs text-faint">Make sure the install folder is on your PATH (qpdf) or in C:\Program Files\gs (Ghostscript).</p>
        </div>
      </div>
    </Card>
  )
}

function engineLabel(t: NativeTools): string {
  return t.qpdf ? 'qpdf · AES-256' : 'Ghostscript · RC4-128'
}

function PasswordInput({ value, onChange, placeholder, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean }) {
  const [show, setShow] = useState(false)
  return (
    <div className="relative">
      <Input type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoFocus={autoFocus} className="pr-9" />
      <button type="button" onClick={() => setShow(!show)} className="absolute right-2 top-1/2 -translate-y-1/2 text-faint hover:text-ink" aria-label={show ? 'Hide password' : 'Show password'}>
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  )
}

const ipcError = (e: unknown): Error => {
  const msg = (e as Error)?.message ?? String(e)
  return new Error(msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
}

// ---------- Protect ----------
export function ProtectTool() {
  const [recheck, setRecheck] = useState(0)
  const tools = useNativeTools(recheck)
  const { pdf, loading, load, clear } = useSinglePdf()
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [owner, setOwner] = useState('')
  const r = useRunner<OutFile[]>()
  if (!tools) return null
  const available = !!(tools.qpdf || tools.ghostscript)
  if (!available) return <MissingTools onRecheck={() => setRecheck((n) => n + 1)} />
  if (!pdf) return <PdfDrop onFiles={(f) => { r.setResult(null); load(f) }} loading={loading} />

  const mismatch = pw2.length > 0 && pw !== pw2
  const run = (): Promise<void> =>
    r.run(async () => {
      if (pw.length < 4) throw new Error('Use a password with at least 4 characters')
      if (pw !== pw2) throw new Error('Passwords do not match')
      const data = await window.api.invoke<Uint8Array>('pdf:encrypt', { data: pdf.bytes, userPassword: pw, ownerPassword: owner || undefined }).catch((e) => { throw ipcError(e) })
      return [{ name: `${stripExt(pdf.name)}_protected.pdf`, data }]
    })
  return (
    <Workspace
      main={<>
        <FileBar name={pdf.name} size={pdf.bytes.length} pages={pdf.pages} onClear={() => { clear(); r.setResult(null) }} />
        <Notice>The PDF will ask for this password whenever it is opened. SignKit can't recover a forgotten password, so keep it somewhere safe.</Notice>
      </>}
      side={<>
        {r.result && <ResultCard files={r.result} onReset={() => r.setResult(null)} />}
        <OptionsPanel runLabel="Protect PDF" onRun={run} running={r.running} disabled={!pw || mismatch}
          note={<p className="text-xs text-faint">Engine: {engineLabel(tools)}</p>}>
          <Field label="Password"><PasswordInput value={pw} onChange={setPw} autoFocus /></Field>
          <Field label="Confirm password" hint={mismatch ? 'Passwords do not match' : undefined}><PasswordInput value={pw2} onChange={setPw2} /></Field>
          <Field label="Owner password (optional)" hint="Controls permissions. Defaults to the password above."><PasswordInput value={owner} onChange={setOwner} /></Field>
        </OptionsPanel>
      </>}
    />
  )
}

// ---------- Unlock ----------
export function UnlockTool() {
  const [recheck, setRecheck] = useState(0)
  const tools = useNativeTools(recheck)
  const [file, setFile] = useState<{ name: string; data: Uint8Array; needsPassword: boolean } | null>(null)
  const [pw, setPw] = useState('')
  const r = useRunner<OutFile[]>()
  if (!tools) return null
  if (!tools.qpdf && !tools.ghostscript) return <MissingTools onRecheck={() => setRecheck((n) => n + 1)} />

  const pick = async (files: { name: string; data: Uint8Array }[]): Promise<void> => {
    const f = files[0]
    if (!f) return
    r.setResult(null)
    setPw('')
    try {
      const d = await loadPdf(f.data)
      closeView(d)
      setFile({ ...f, needsPassword: false })
    } catch (e) {
      if ((e as { name?: string }).name === 'PasswordException') setFile({ ...f, needsPassword: true })
      else toast.error(pdfErrorMessage(e, f.name))
    }
  }

  if (!file) return <DropZone onFiles={pick} label="Drop a password-protected PDF here" />

  const run = (): Promise<void> =>
    r.run(async () => {
      if (file.needsPassword) {
        try { closeView(await loadPdf(file.data, pw)) } catch (e) {
          if ((e as { name?: string }).name === 'PasswordException') throw new Error('Incorrect password')
          throw e
        }
      }
      const data = await window.api.invoke<Uint8Array>('pdf:decrypt', { data: file.data, password: pw }).catch((e) => { throw ipcError(e) })
      return [{ name: `${stripExt(file.name)}_unlocked.pdf`, data }]
    })
  return (
    <Workspace
      main={<>
        <FileBar name={file.name} size={file.data.length} onClear={() => { setFile(null); r.setResult(null) }} />
        <Notice>
          {file.needsPassword
            ? 'This PDF needs a password to open. Enter it to save an unprotected copy.'
            : 'This PDF opens without a password but may have permission restrictions (printing, copying). Unlocking removes them — only do this for files you are allowed to modify.'}
        </Notice>
      </>}
      side={<>
        {r.result && <ResultCard files={r.result} onReset={() => r.setResult(null)} />}
        <OptionsPanel runLabel="Unlock PDF" onRun={run} running={r.running} disabled={file.needsPassword && !pw}
          note={<p className="text-xs text-faint">Engine: {tools.qpdf ? 'qpdf' : 'Ghostscript'}</p>}>
          {file.needsPassword && <Field label="Password"><PasswordInput value={pw} onChange={setPw} autoFocus /></Field>}
          {!file.needsPassword && <p className="text-[13px] text-muted">No password required.</p>}
        </OptionsPanel>
      </>}
    />
  )
}
