import { useEffect, useState } from 'react'
import type { Profile } from '@shared/types'
import { Button, Card, Field, Input, PageHeader, Select, cx, toast } from '@/components/ui'
import { useNav } from '@/lib/nav'
import MailAccountsPanel from '../mail/MailAccountsPanel'
import CertificatePanel from '../esign/CertificatePanel'

type Tab = 'profile' | 'mail' | 'certificate' | 'about'
const TABS: { key: Tab; label: string }[] = [
  { key: 'profile', label: 'Profile' },
  { key: 'mail', label: 'Email accounts' },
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

function AboutPanel() {
  const [info, setInfo] = useState<{ version: string; dataDir: string } | null>(null)
  useEffect(() => { window.api.invoke<{ version: string; dataDir: string }>('app:info').then(setInfo) }, [])
  return (
    <Card className="max-w-2xl p-6 text-sm leading-relaxed">
      <h3 className="mb-2 font-semibold">How SignKit protects your documents</h3>
      <ul className="list-disc space-y-1.5 pl-5 text-muted">
        <li>All PDF tools run on this computer. Files are never uploaded anywhere.</li>
        <li>Envelopes, signatures, audit trails and email passwords are stored in an AES-256-GCM encrypted vault. The key is protected by your operating system's keychain.</li>
        <li>The only network traffic is email you choose to send or receive through your own mail account.</li>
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
