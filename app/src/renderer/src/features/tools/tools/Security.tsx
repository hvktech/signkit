// Protect / unlock — uses the PDF engine (qpdf) bundled with SignKit.
import { useState } from 'react'
import { AlertTriangle, Eye, EyeOff } from 'lucide-react'
import { Card, DropZone, Field, Input, toast } from '@/components/ui'
import { loadPdf, stripExt } from '@/lib/pdf'
import { Check, FileBar, Notice, OptionsPanel, PdfDrop, ResultCard, Workspace, useRunner, useSinglePdf } from '../components'
import { closeView, pdfErrorMessage, type OutFile } from '../lib'
import { ENGINE_MISSING, ipcError, useEngine } from '../useNativeTools'

export function EngineMissing() {
  return (
    <Card className="flex items-start gap-3 p-5">
      <AlertTriangle className="mt-0.5 size-5 text-danger" />
      <p className="text-sm text-muted">{ENGINE_MISSING}</p>
    </Card>
  )
}

export function PasswordInput({ value, onChange, placeholder, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean }) {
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

// ---------- Protect ----------
export function ProtectTool() {
  const engine = useEngine()
  const { pdf, loading, load, clear } = useSinglePdf()
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [owner, setOwner] = useState('')
  const [allowPrint, setAllowPrint] = useState(true)
  const [allowCopy, setAllowCopy] = useState(true)
  const [allowEdit, setAllowEdit] = useState(false)
  const r = useRunner<OutFile[]>()
  if (engine === null) return null
  if (!engine) return <EngineMissing />
  if (!pdf) return <PdfDrop onFiles={(f) => { r.setResult(null); load(f) }} loading={loading} />

  const restricted = !allowPrint || !allowCopy || !allowEdit
  const mismatch = pw2.length > 0 && pw !== pw2
  const run = (): Promise<void> =>
    r.run(async () => {
      if (pw.length < 4) throw new Error('Use a password with at least 4 characters')
      if (pw !== pw2) throw new Error('Passwords do not match')
      if (restricted && owner && owner === pw) throw new Error('The owner password must differ from the open password, or permissions can be bypassed')
      // With restrictions and no owner password, generate a random one so the open password can't lift them.
      const ownerPassword = owner || (restricted ? crypto.randomUUID() : undefined)
      const data = await window.api.invoke<Uint8Array>('pdf:encrypt', {
        data: pdf.bytes, userPassword: pw, ownerPassword, allowPrint, allowCopy, allowEdit
      }).catch((e) => { throw ipcError(e) })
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
          note={<p className="text-xs text-faint">AES-256 encryption</p>}>
          <Field label="Password"><PasswordInput value={pw} onChange={setPw} autoFocus /></Field>
          <Field label="Confirm password" hint={mismatch ? 'Passwords do not match' : undefined}><PasswordInput value={pw2} onChange={setPw2} /></Field>
          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-medium text-ink">Allow people to</span>
            <Check checked={allowPrint} onChange={setAllowPrint} label="Print" />
            <Check checked={allowCopy} onChange={setAllowCopy} label="Copy text and images" />
            <Check checked={allowEdit} onChange={setAllowEdit} label="Edit, comment and fill forms" />
          </div>
          <Field label="Owner password (optional)" hint={restricted ? 'Needed to change permissions later. Leave empty to lock them permanently.' : 'Controls permissions. Defaults to the password above.'}>
            <PasswordInput value={owner} onChange={setOwner} />
          </Field>
        </OptionsPanel>
      </>}
    />
  )
}

// ---------- Unlock ----------
export function UnlockTool() {
  const engine = useEngine()
  const [file, setFile] = useState<{ name: string; data: Uint8Array; needsPassword: boolean } | null>(null)
  const [pw, setPw] = useState('')
  const r = useRunner<OutFile[]>()
  if (engine === null) return null
  if (!engine) return <EngineMissing />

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
        <OptionsPanel runLabel="Unlock PDF" onRun={run} running={r.running} disabled={file.needsPassword && !pw}>
          {file.needsPassword && <Field label="Password"><PasswordInput value={pw} onChange={setPw} autoFocus /></Field>}
          {!file.needsPassword && <p className="text-[13px] text-muted">No password required.</p>}
        </OptionsPanel>
      </>}
    />
  )
}
