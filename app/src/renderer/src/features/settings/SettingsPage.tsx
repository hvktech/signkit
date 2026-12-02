import { useEffect, useState } from 'react'
import type { Profile } from '@shared/types'
import { Button, Card, Field, Input, PageHeader, Select, cx, toast } from '@/components/ui'
import { useNav } from '@/lib/nav'
import MailAccountsPanel from '../mail/MailAccountsPanel'
import CertificatePanel from '../esign/CertificatePanel'
import { tunnelLabel, useTunnel } from '../esign/tunnel'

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
      <div className="mb-6 flex w-fit flex-wrap gap-1 rounded-full bg-sunken p-1">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => go({ name: 'settings', tab: t.key })}
            className={cx(
              'h-9 rounded-full px-4 text-sm font-semibold transition-colors',
              tab === t.key ? 'bg-accent text-accent-ink shadow-glow' : 'text-muted hover:text-ink'
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'profile' && <ProfilePanel />}
      {tab === 'mail' && <MailAccountsPanel />}
      {tab === 'signing' && <div className="flex flex-col gap-5"><SigningLinkPanel /><DesktopShortcutPanel /></div>}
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
        <Field label="Email" hint="Used as the sender on documents and in the audit trail.">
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

interface SigningSettings {
  attachPdf: boolean; autoStart: boolean; keepInTray: boolean; openAtLogin: boolean
  namedHostname: string; hasToken: boolean; port: number
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
    </label>
  )
}

function SigningLinkPanel() {
  const [s, setS] = useState<SigningSettings | null>(null)
  const [token, setToken] = useState('')
  const [host, setHost] = useState('')
  const [busy, setBusy] = useState('')
  const [adv, setAdv] = useState(false)
  const t = useTunnel()
  useEffect(() => {
    window.api.invoke<SigningSettings>('esign:getSigningSettings').then((v) => { setS(v); setHost(v.namedHostname); setAdv(!!v.namedHostname) }).catch((e) => toast.error(e))
  }, [])
  if (!s) return null
  const patch = async (p: Partial<SigningSettings> & { token?: string }, msg?: string): Promise<void> => {
    try { const v = await window.api.invoke<SigningSettings>('esign:setSigningSettings', p); setS(v); if (msg) toast.ok(msg) }
    catch (e) { toast.error(e) }
  }
  const act = async (ch: string, label: string): Promise<void> => {
    setBusy(label)
    try { await window.api.invoke(`esign:${ch}`) } catch (e) { toast.error(e) } finally { setBusy('') }
  }
  const copyTest = async (): Promise<void> => {
    setBusy('test')
    try {
      const url = await window.api.invoke<string>('esign:testLink')
      await navigator.clipboard.writeText(url)
      toast.ok('Test link copied. Open it on your phone to check that signers can reach you.')
    } catch (e) { toast.error(e) } finally { setBusy('') }
  }
  const saveAdvanced = async (): Promise<void> => {
    setBusy('adv')
    await patch({ namedHostname: host, ...(token ? { token } : {}) }, host ? 'Permanent address saved' : 'Using a temporary address')
    setToken('')
    setBusy('')
  }
  const tone = t?.state === 'online' ? 'bg-ok' : t?.state === 'starting' ? 'bg-warn' : 'bg-danger'
  const running = t && (t.state === 'online' || t.state === 'starting' || t.state === 'offline')
  return (
    <Card className="max-w-2xl p-6">
      <h3 className="text-[15px] font-semibold">Signing link</h3>
      <p className="mb-5 mt-1 text-sm text-muted">
        Recipients sign in any browser from a link in the email. The signing page and the encrypted document are served
        straight from this computer through a secure Cloudflare tunnel. No account or server needed. Signers can open their
        link while this computer is on and SignKit is running (it can wait in the tray).
      </p>
      <div className="grid gap-5">
        <div className="rounded-lg border border-line p-4">
          <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
            <span className={cx('inline-block size-2.5 rounded-full', t?.state === 'stopped' ? 'bg-muted' : tone)} aria-hidden="true" />
            <span className="font-medium break-all">{tunnelLabel(t)}</span>
          </div>
          {t?.error && t.state !== 'online' && <p className="mt-1 text-xs text-muted">{t.error}</p>}
          {t?.mode === 'quick' && t.state === 'online' && <p className="mt-1 text-xs text-muted">Temporary address. If it changes after a restart, waiting signers automatically get an email with the updated link.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {!running && <Button variant="primary" loading={busy === 'start'} onClick={() => act('tunnelStart', 'start')}>Start</Button>}
            {running && <Button loading={busy === 'stop'} onClick={() => act('tunnelStop', 'stop')}>Stop</Button>}
            <Button loading={busy === 'restart'} onClick={() => act('tunnelRestart', 'restart')}>Restart</Button>
            <Button loading={busy === 'test'} onClick={copyTest}>Copy test link</Button>
          </div>
        </div>
        <Toggle checked={s.autoStart} onChange={(v) => patch({ autoStart: v })} label="Keep the signing link always on"
          hint="Goes online whenever SignKit runs, so signers can open links at any time." />
        <Toggle checked={s.keepInTray} onChange={(v) => patch({ keepInTray: v })} label="Keep SignKit running in the tray when the window is closed"
          hint="While anyone is waiting to sign, closing the window keeps SignKit in the tray so links keep working. Quit from the tray menu." />
        <Toggle checked={s.openAtLogin} onChange={(v) => patch({ openAtLogin: v })} label="Start SignKit when Windows starts"
          hint="Opens quietly in the tray so links work after a restart." />
        <Toggle checked={s.attachPdf} onChange={(v) => patch({ attachPdf: v })} label="Attach PDF copy to signing emails"
          hint="Off by default. The link already shows the document." />
        <div>
          <button type="button" className="text-sm font-medium text-accent" onClick={() => setAdv(!adv)} aria-expanded={adv}>
            {adv ? 'Hide advanced' : 'Advanced: permanent address'}
          </button>
          {adv && (
            <div className="mt-3 grid gap-4 rounded-lg border border-line p-4">
              <p className="text-xs text-muted">
                Optional. With a free Cloudflare account you can create a named tunnel so your link address never changes.
                In the Cloudflare dashboard, point the tunnel's public hostname to <span className="font-mono">http://127.0.0.1:{s.port || '…'}</span>, then paste its token here.
                The token is stored encrypted on this computer.
              </p>
              <Field label="Hostname"><Input value={host} onChange={(e) => setHost(e.target.value)} placeholder="sign.example.com" /></Field>
              <Field label="Tunnel token" hint={s.hasToken ? 'A token is saved. Paste a new one to replace it.' : undefined}>
                <Input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={s.hasToken ? '••••••••' : 'eyJh…'} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" loading={busy === 'adv'} onClick={saveAdvanced}>Save</Button>
                {(s.hasToken || s.namedHostname) && <Button onClick={() => { setHost(''); void patch({ namedHostname: '', token: '' }, 'Using a temporary address') }}>Remove</Button>}
              </div>
            </div>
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
        <li>Documents, signatures, audit trails and email passwords are stored in an AES-256-GCM encrypted vault. The key is protected by your operating system's keychain.</li>
        <li>Network traffic is limited to your own mail account and, for signing links, end-to-end encrypted data served from this computer through a Cloudflare tunnel.</li>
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

function DesktopShortcutPanel() {
  const [d, setD] = useState<{ shiftDrag: boolean; bubble: boolean } | null>(null)
  useEffect(() => { window.api.invoke<{ shiftDrag: boolean; bubble: boolean }>('desktop:getSettings').then(setD).catch(() => {}) }, [])
  if (!d) return null
  const patch = async (p: Partial<typeof d>): Promise<void> => {
    try { setD(await window.api.invoke('desktop:setSettings', p)) } catch (e) { toast.error(e) }
  }
  return (
    <Card className="max-w-2xl p-6">
      <h3 className="text-base font-bold">Desktop drop shortcut</h3>
      <p className="mb-4 mt-1 text-sm text-muted">Convert files, run PDF tools or send for e-sign straight from File Explorer or the desktop. Results are saved next to the original file.</p>
      <div className="flex flex-col gap-4">
        <Toggle checked={d.shiftDrag} onChange={(v) => void patch({ shiftDrag: v })} label="Shift-drag radial menu"
          hint="Start dragging any file, press Shift, and drop it on a slice of the menu that appears under the cursor." />
        <Toggle checked={d.bubble} onChange={(v) => void patch({ bubble: v })} label="Floating drop bubble"
          hint="A small SignKit bubble at the right edge of the screen. Drag files onto it to open the menu. Click it to open SignKit." />
      </div>
    </Card>
  )
}
