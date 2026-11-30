import { useState } from 'react'
import { ShieldCheck, ShieldAlert, ShieldX, FileText, RotateCcw } from 'lucide-react'
import type { SignatureVerification } from '@shared/types'
import { Badge, Button, Card, DropZone, PageHeader, toast } from '@/components/ui'
import { fmtDate, invoke } from './lib'

export function VerifyResult({ result }: { result: SignatureVerification }) {
  if (!result.signed) {
    return (
      <Card className="flex items-center gap-4 p-5">
        <div className="grid size-11 place-items-center rounded-xl bg-sunken text-muted"><ShieldAlert className="size-5" /></div>
        <div>
          <div className="font-medium">No digital signatures</div>
          <div className="text-sm text-muted">This PDF has no embedded digital signature. It may still contain drawn signatures.</div>
        </div>
      </Card>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      {result.signatures.map((s, i) => {
        const ok = s.intact
        const last = i === result.signatures.length - 1
        return (
          <Card key={i} className="p-5">
            <div className="flex items-start gap-4">
              <div className={`grid size-11 shrink-0 place-items-center rounded-xl ${ok ? 'bg-ok/12 text-ok' : 'bg-danger/12 text-danger'}`}>
                {ok ? <ShieldCheck className="size-5" /> : <ShieldX className="size-5" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{ok ? 'Valid signature' : 'Invalid signature'}</span>
                  <span className="text-sm text-muted">by {s.signer}</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Badge tone={ok ? 'ok' : 'danger'}>{ok ? 'Not modified since signing' : 'Integrity check failed'}</Badge>
                  {s.coversWholeDocument ? <Badge tone="ok">Covers whole document</Badge> : <Badge tone={last ? 'warn' : 'neutral'}>{last ? 'Content added after signing' : 'Earlier revision'}</Badge>}
                  {s.certificate?.selfSigned && <Badge tone="warn">Self-signed certificate</Badge>}
                </div>
                {s.error && <p className="mt-2 text-sm text-danger">{s.error}</p>}
                <dl className="mt-4 grid grid-cols-[140px_1fr] gap-x-4 gap-y-1.5 text-[13px]">
                  <dt className="text-muted">Signed at</dt><dd>{fmtDate(s.signedAt)}</dd>
                  {s.certificate && <>
                    <dt className="text-muted">Subject</dt><dd className="break-all">{s.certificate.subject}</dd>
                    <dt className="text-muted">Issuer</dt><dd className="break-all">{s.certificate.issuer}</dd>
                    <dt className="text-muted">Valid</dt><dd>{fmtDate(s.certificate.validFrom)} – {fmtDate(s.certificate.validTo)}</dd>
                    <dt className="text-muted">SHA-256 fingerprint</dt><dd className="break-all font-mono text-xs">{s.certificate.fingerprint}</dd>
                  </>}
                </dl>
                {s.certificate?.selfSigned && (
                  <p className="mt-3 text-xs leading-relaxed text-muted">
                    Self-signed means the signer created the certificate themselves. The document’s integrity is proven, but identity is
                    only as trustworthy as the way you received the certificate. Compare the fingerprint with the signer if needed.
                  </p>
                )}
              </div>
            </div>
          </Card>
        )
      })}
    </div>
  )
}

export default function VerifyPage() {
  const [file, setFile] = useState<{ name: string } | null>(null)
  const [result, setResult] = useState<SignatureVerification | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (f: { name: string; data: Uint8Array }): Promise<void> => {
    setBusy(true); setFile(f); setResult(null)
    try { setResult(await invoke<SignatureVerification>('verify', f.data)) } catch (e) { toast.error(e) } finally { setBusy(false) }
  }
  return (
    <div className="mx-auto max-w-[880px]">
      <PageHeader title="Verify a signed PDF" subtitle="Check digital signatures and whether the document changed after signing."
        actions={file && <Button icon={<RotateCcw className="size-4" />} onClick={() => { setFile(null); setResult(null) }}>Check another</Button>} />
      {!file ? <DropZone onFiles={([f]) => run(f)} label="Drop a signed PDF here or click to choose" /> : (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3 text-sm">
            <FileText className="size-4 text-muted" /><span className="font-medium">{file.name}</span>
            {busy && <span className="text-muted">Checking…</span>}
          </div>
          {result && <VerifyResult result={result} />}
        </div>
      )}
    </div>
  )
}
