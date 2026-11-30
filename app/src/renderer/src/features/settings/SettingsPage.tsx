import { useEffect, useState } from 'react'
import type { Profile } from '@shared/types'
import { Button, Card, Field, Input, PageHeader, Select, cx, toast } from '@/components/ui'
import { useNav } from '@/lib/nav'
import MailAccountsPanel from '../mail/MailAccountsPanel'
import CertificatePanel from '../esign/CertificatePanel'

type Tab = 'profile' | 'mail' | 'certificate' | 'about' | 'signing'
const TABS: { key: Tab; label: string }[] = [
  { key: 'profile', label: 'Profile' },
  { key: 'mail', label: 'Email accounts' },
  { key: 'signing', label: 'Signing link' },
  { key: 'certificate', label: 'Signing certificate' },
  { key: 'about', label: 'Privacy & data' }
]

export default function SettingsPage({ tab = 'profile' }: { tab?: Tab }) {
  const go = useNav((s) => s.go)
  return (
    <div>
      <PageHeader title="Settings" subtitle="Everything here is stored only on this computer, encrypted." />
      <div className="mb-6 flex gap-1 border-b border-line">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => go({ name: 'settings', tab: t.key })}
            className={cx(
              '-mb-px border-b-2 px-3 pb-2.5 text-sm font-medium',
              tab === t.key ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink'
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'profile' && <ProfilePanel />}
      {tab === 'mail' && <MailAccountsPanel />}
      {tab === 'signing' && <SigningLinkPanel />}
      {tab === 'certificate' && <CertificatePanel />}
      {tab === 'about' && <AboutPanel />}
    </div>
  )
}

function ProfilePanel() {
  const [p, setP] = useState<Profile | null>(null)
  useEffect(() => { window.api.invoke<Profile>('profile:get').then(setP) }, [])
  if (!p) return null
  const save = async (): Promise<void> => {
    await window.api.invoke('profile:set', p)
    toast.ok('Profile saved')
  }
  return (
    <Card className="max-w-xl p-6">
      <div className="grid gap-4">
        <Field label="Full name"><Input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
        <Field label="Email" hint="Used as the sender on envelopes and in the audit trail.">
          <Input type="email" value={p.email} onChange={(e) => setP({ ...p, email: e.target.value })} />
        </Field>
        <Field label="Initials"><Input value={p.initials} maxLength={4} onChange={(e) => setP({ ...p, initials: e.target.value })} /></Field>
        <Field label="Theme">
          <Select value={p.theme} onChange={(v) => setP({ ...p, theme: v as Profile['theme'] })}
            options={[{ value: 'system', label: 'Match system' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
        </Field>
        <div><Button variant="primary" onClick={save}>Save profile</Button></div>
      </div>
    </Card>
  )
}

interface SigningSettings { pageUrl: string; relayUrl: string; attachPdf: boolean }

function SigningLinkPanel() {
  const [s, setS] = useState<SigningSettings | null>(null)
  const [busy, setBusy] = useState<'' | 'save' | 'test'>('')
  const [test, setTest] = useState<{ ok: boolean; ms: number; error?: string } | null>(null)
  useEffect(() => { window.api.invoke<SigningSettings>('esign:getSigningSettings').then(setS).catch((e) => toast.error(e)) }, [])
  if (!s) return null
  const save = async (): Promise<void> => {
    setBusy('save')
    try { setS(await window.api.invoke<SigningSettings>('esign:setSigningSettings', s)); toast.ok('Signing link settings saved') }
    catch (e) { toast.error(e) } finally { setBusy('') }
  }
  const runTest = async (): Promise<void> => {
    setBusy('test'); setTest(null)
    try { setTest(await window.api.invoke<{ ok: boolean; ms: number; error?: string }>('esign:testRelay', s.relayUrl)) }
    catch (e) { toast.error(e) } finally { setBusy('') }
  }
  return (
    <Card className="max-w-2xl p-6">
      <h3 className="text-[15px] font-semibold">Signing link</h3>
      <p className="mb-5 mt-1 text-sm text-muted">
        Recipients sign in any browser from a link in the email. Documents are encrypted on this computer; the relay only stores
        unreadable data, and the key travels only inside the link.
      </p>
      <div className="grid gap-4">
        <Field label="Signing page URL" hint="Where you deployed the signing-web folder (for example on Cloudflare Pages).">
          <Input value={s.pageUrl} onChange={(e) => setS({ ...s, pageUrl: e.target.value })} placeholder="https://signkit-sign.pages.dev" />
        </Field>
        <Field label="Relay URL" hint="Encrypted mailbox that passes documents and replies.">
          <Input value={s.relayUrl} onChange={(e) => setS({ ...s, relayUrl: e.target.value })} />
        </Field>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-accent)]" checked={s.attachPdf} onChange={(e) => setS({ ...s, attachPdf: e.target.checked })} />
          <span>Attach PDF copy to signing emails<span className="block text-xs text-muted">Off by default. The link already shows the document.</span></span>
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" loading={busy === 'save'} onClick={save}>Save</Button>
          <Button loading={busy === 'test'} onClick={runTest}>Test relay</Button>
          {test && (
            <span className={cx('text-sm', test.ok ? 'text-ok' : 'text-danger')} role="status">
              {test.ok ? `Relay is reachable (${test.ms} ms)` : `Relay not reachable: ${test.error ?? 'unknown error'}`}
            </span>
          )}
        </div>
      </div>
    </Card>
  )
}

function AboutPanel() {
  const [info, setInfo] = useState<{ version: string; dataDir: string } | null>(null)
  useEffect(() => { window.api.invoke<{ version: string; dataDir: string }>('app:info').then(setInfo) }, [])
  return (
    <Card className="max-w-2xl p-6 text-sm leading-relaxed">
      <h3 className="mb-2 font-semibold">How SignKit protects your documents</h3>
      <ul className="list-disc space-y-1.5 pl-5 text-muted">
        <li>All PDF tools run on this computer. Files are never uploaded anywhere.</li>
        <li>Envelopes, signatures, audit trails and email passwords are stored in an AES-256-GCM encrypted vault. The key is protected by your operating system's keychain.</li>
        <li>Network traffic is limited to your own mail account and, for signing links, end-to-end encrypted data passed through the relay.</li>
        <li>Completed documents are sealed with a PAdES digital signature so any later change is detectable.</li>
      </ul>
      {info && (
        <div className="mt-5 rounded-lg bg-sunken p-3 font-mono text-xs text-muted">
          Version {info.version}<br />Data folder: {info.dataDir}
        </div>
      )}
    </Card>
  )
}
