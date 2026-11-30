// Settings → Signing certificate.
import { useEffect, useState } from 'react'
import { BadgeCheck, RefreshCw, Upload, Download, AlertTriangle } from 'lucide-react'
import type { CertInfo } from '@shared/types'
import { Badge, Button, Card, Field, Input, Modal, toast } from '@/components/ui'
import { fmtDate, invoke } from './lib'

export default function CertificatePanel() {
  const [info, setInfo] = useState<CertInfo | null>(null)
  const [busy, setBusy] = useState('')
  const [regenOpen, setRegenOpen] = useState(false)
  const [imp, setImp] = useState<{ name: string; data: Uint8Array } | null>(null)
  const [pw, setPw] = useState('')

  const load = (): void => {
    setBusy('load')
    invoke<CertInfo>('certInfo').then(setInfo).catch(toast.error).finally(() => setBusy(''))
  }
  useEffect(load, [])

  const run = async (k: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(k)
    try { await fn() } catch (e) { toast.error(e) } finally { setBusy('') }
  }

  const pick = async (): Promise<void> => {
    const f = await window.api.invoke<{ name: string; data: Uint8Array }[]>('fs:openPdfs', { extensions: ['p12', 'pfx'] })
    if (f.length) { setImp(f[0]); setPw('') }
  }

  const cn = info?.subject.match(/CN=([^,]+)/)?.[1]
  return (
    <div className="flex flex-col gap-4">
      <Card className="p-5">
        <div className="flex items-start gap-4">
          <div className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent"><BadgeCheck className="size-5" /></div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="font-medium">{info ? cn : busy === 'load' ? 'Preparing certificate…' : 'No certificate'}</span>
              {info && (info.selfSigned ? <Badge tone="warn">Self-signed</Badge> : <Badge tone="ok">Issued by {info.issuer.match(/CN=([^,]+)/)?.[1] ?? 'CA'}</Badge>)}
            </div>
            <p className="mt-1 text-sm text-muted">Used to digitally seal completed documents so any change can be detected.</p>
            {info && (
              <dl className="mt-4 grid grid-cols-[130px_1fr] gap-x-4 gap-y-1.5 text-[13px]">
                <dt className="text-muted">Subject</dt><dd className="break-all">{info.subject}</dd>
                <dt className="text-muted">Issuer</dt><dd className="break-all">{info.issuer}</dd>
                <dt className="text-muted">Valid</dt><dd>{fmtDate(info.validFrom)} – {fmtDate(info.validTo)}</dd>
                <dt className="text-muted">Serial</dt><dd className="break-all font-mono text-xs leading-5">{info.serial}</dd>
                <dt className="text-muted">Fingerprint</dt><dd className="break-all font-mono text-xs leading-5">{info.fingerprint}</dd>
              </dl>
            )}
          </div>
        </div>
        <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
          <Button icon={<Upload className="size-4" />} onClick={pick}>Import .p12 / .pfx</Button>
          <Button icon={<Download className="size-4" />} loading={busy === 'export'} disabled={!info}
            onClick={() => run('export', async () => { const p = await invoke<string | null>('certExportPublic'); if (p) toast.ok('Public certificate saved') })}>Export public certificate</Button>
          <Button variant="ghost" icon={<RefreshCw className="size-4" />} onClick={() => setRegenOpen(true)}>Create new self-signed</Button>
        </div>
      </Card>
      {info?.selfSigned && (
        <p className="text-xs leading-relaxed text-muted">
          A self-signed certificate proves the document wasn’t changed, but readers like Acrobat will show the signer as “unknown” until they trust it.
          For legally recognised identity (e.g. a Class 3 DSC or an eIDAS qualified certificate), import the .p12/.pfx from your provider.
        </p>
      )}

      <Modal open={regenOpen} onClose={() => setRegenOpen(false)} title="Create a new certificate"
        footer={<><Button variant="ghost" onClick={() => setRegenOpen(false)}>Cancel</Button>
          <Button variant="primary" loading={busy === 'regen'} onClick={() => run('regen', async () => { setInfo(await invoke<CertInfo>('certRegenerate')); setRegenOpen(false); toast.ok('New certificate created') })}>Create</Button></>}>
        <div className="flex gap-3 text-sm text-muted">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" />
          <p>This replaces your current certificate using the name and email in your profile. Documents you already signed stay valid. Generating a 3072-bit key can take a few seconds.</p>
        </div>
      </Modal>
      <Modal open={!!imp} onClose={() => setImp(null)} title="Import certificate"
        footer={<><Button variant="ghost" onClick={() => setImp(null)}>Cancel</Button>
          <Button variant="primary" loading={busy === 'import'} onClick={() => run('import', async () => { setInfo(await invoke<CertInfo>('certImport', imp!.data, pw)); setImp(null); toast.ok('Certificate imported') })}>Import</Button></>}>
        <p className="mb-3 text-sm text-muted">{imp?.name}</p>
        <form onSubmit={(e) => { e.preventDefault() }}>
          <Field label="Password" hint="The password you set when exporting the certificate. It is stored encrypted on this computer.">
            <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
          </Field>
        </form>
      </Modal>
    </div>
  )
}
