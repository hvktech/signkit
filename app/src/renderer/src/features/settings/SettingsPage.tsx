import { useEffect, useState } from 'react'
import type { Profile } from '@shared/types'
import { Button, Card, Field, Input, PageHeader, Select, cx, toast } from '@/components/ui'
import { useNav } from '@/lib/nav'
import MailAccountsPanel from '../mail/MailAccountsPanel'
import CertificatePanel from '../esign/CertificatePanel'
import { tunnelLabel, useTunnel } from '../esign/tunnel'
import { ACTIONS, DEFAULT_SLICES } from '../desktop/actions'
import { DIAL_THEMES, DEFAULT_LOOK, DialPreview, type DialLook, BubbleVisual, BUBBLE_STYLES, DEFAULT_BUBBLE, type BubbleLook } from '../desktop/dialTheme'

type Tab = 'profile' | 'mail' | 'certificate' | 'about' | 'signing' | 'desktop'
const TABS: { key: Tab; label: string }[] = [
  { key: 'profile', label: 'Profile' },
  { key: 'mail', label: 'Email accounts' },
  { key: 'signing', label: 'Signing link' },
  { key: 'desktop', label: 'Bubble & dial' },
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
      {tab === 'signing' && <SigningLinkPanel />}
      {tab === 'desktop' && <DesktopShortcutPanel />}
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
  type D = { shiftDrag: boolean; bubble: boolean; slices: string[]; look?: Partial<DialLook>; bubbleLook?: Partial<BubbleLook> }
  const [d, setD] = useState<D | null>(null)
  useEffect(() => { window.api.invoke<D>('desktop:getSettings').then(setD).catch(() => {}) }, [])
  if (!d) return null
  const patch = async (p: Partial<D>): Promise<void> => {
    try { setD(await window.api.invoke('desktop:setSettings', p)) } catch (e) { toast.error(e) }
  }
  const on = d.slices?.length ? d.slices : DEFAULT_SLICES
  const look: DialLook = { ...DEFAULT_LOOK, ...(d.look ?? {}) }
  const setLook = (p: Partial<DialLook>): void => { setD({ ...d, look: { ...look, ...p } }); void patch({ look: { ...look, ...p } }) }
  const bl: BubbleLook = { ...DEFAULT_BUBBLE, ...(d.bubbleLook ?? {}) }
  const setBl = (p: Partial<BubbleLook>): void => { setD({ ...d, bubbleLook: { ...bl, ...p } }); void patch({ bubbleLook: { ...bl, ...p } }) }
  const previewLabels = on.slice(0, 8).map((id) => ACTIONS.find((a) => a.id === id)?.label ?? '')
  const off = ACTIONS.filter((a) => !on.includes(a.id))
  const move = (i: number, by: number): void => {
    const next = [...on]; const j = i + by
    if (j < 0 || j >= next.length) return
    ;[next[i], next[j]] = [next[j], next[i]]
    void patch({ slices: next })
  }
  return (
    <Card className="max-w-2xl p-6">
      <h3 className="text-base font-bold">Desktop drop shortcut</h3>
      <p className="mb-4 mt-1 text-sm text-muted">Convert files, run PDF tools or send for e-sign straight from File Explorer or the desktop. Results are saved next to the original file.</p>
      <div className="flex flex-col gap-4">
        <Toggle checked={d.bubble} onChange={(v) => void patch({ bubble: v })} label="Floating drop bubble"
          hint="Drag files onto the bubble and the menu opens around it. Drag the bubble to move it, click it to open SignKit." />
        <Toggle checked={d.shiftDrag} onChange={(v) => void patch({ shiftDrag: v })} label="Shift-drag menu (advanced)"
          hint="Press Shift while dragging to open the menu under the cursor. In File Explorer, Shift also changes the selection, so the bubble is easier." />
      </div>
      <div className="mt-6">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-bold">Bubble look</h4>
          <button className="text-xs font-semibold text-accent hover:underline" onClick={() => setBl(DEFAULT_BUBBLE)}>Reset</button>
        </div>
        <div className="mt-3 flex flex-wrap items-start gap-5">
          <div className="grid size-[208px] shrink-0 place-items-center rounded-2xl" style={{ background: 'linear-gradient(135deg,#7a3a8c,#ba4a78 55%,#ffb86b)' }}>
            <BubbleVisual look={bl} dialTheme={look.theme} px={72} />
          </div>
          <div className="flex min-w-[240px] flex-1 flex-col gap-4">
            <div>
              <div className="mb-1.5 text-xs font-semibold text-muted">Style</div>
              <div className="flex flex-wrap gap-2">
                {BUBBLE_STYLES.map((s) => (
                  <button key={s.id} onClick={() => setBl({ style: s.id })} aria-pressed={bl.style === s.id}
                    className={cx('flex w-[76px] flex-col items-center gap-1.5 rounded-xl border p-2 text-[11px] font-semibold', bl.style === s.id ? 'border-accent text-accent' : 'border-line text-muted hover:border-accent/50')}>
                    <span className="grid size-12 place-items-center rounded-lg" style={{ background: 'linear-gradient(135deg,#7a3a8c,#ffb86b)' }}>
                      <BubbleVisual look={{ ...bl, style: s.id, size: 1, animate: false }} dialTheme={look.theme} px={30} />
                    </span>
                    {s.name}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-muted">Colours</div>
              <div className="flex flex-wrap gap-1.5">
                {[{ id: 'dial', name: 'Same as dial' }, ...DIAL_THEMES].map((t) => {
                  const th = DIAL_THEMES.find((x) => x.id === (t.id === 'dial' ? look.theme : t.id)) ?? DIAL_THEMES[0]
                  return (
                    <button key={t.id} onClick={() => setBl({ theme: t.id })} aria-pressed={bl.theme === t.id}
                      className={cx('flex items-center gap-1.5 rounded-full border px-2 py-1 text-[11px] font-semibold', bl.theme === t.id ? 'border-accent text-accent' : 'border-line text-muted hover:border-accent/50')}>
                      <span className="size-3.5 rounded-full" style={{ background: `linear-gradient(135deg,${th.hot[0]},${th.hot[1]})` }} />{t.name}
                    </button>
                  )
                })}
              </div>
            </div>
            <label className="text-xs font-semibold text-muted">Size · {Math.round(bl.size * 100)}%
              <input type="range" min={75} max={130} step={5} value={Math.round(bl.size * 100)} onChange={(e) => setBl({ size: Number(e.target.value) / 100 })} className="mt-1 block w-full accent-[var(--color-accent)]" />
            </label>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-muted">Position on screen</div>
              <div className="grid w-[132px] grid-cols-3 gap-1 rounded-xl border border-line bg-sunken p-1.5">
                {(['top-left', 'top', 'top-right', 'left', '', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const).map((s, k) =>
                  s ? (
                    <button key={s} title={`Move the bubble to the ${s.replace('-', ' ')}`} aria-label={`Move the bubble to the ${s.replace('-', ' ')}`}
                      onClick={() => void window.api.invoke('desktop:placeBubble', s).then(() => toast.ok('Bubble moved')).catch((e) => toast.error(e))}
                      className="grid h-8 place-items-center rounded-lg bg-panel hover:bg-accent hover:text-accent-ink">
                      <span className="size-2.5 rounded-full bg-current" />
                    </button>
                  ) : <span key={k} className="grid h-8 place-items-center text-[10px] text-faint">screen</span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-muted">Or drag the bubble itself. Use these if another app's window covers it.</p>
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold text-muted">
              <input type="checkbox" checked={bl.animate} onChange={(e) => setBl({ animate: e.target.checked })} /> Animate (glow, spin and sparkle)
            </label>
          </div>
        </div>
      </div>
      <div className="mt-6">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-bold">Dial look</h4>
          <div className="flex gap-3">
            <button className="text-xs font-semibold text-accent hover:underline" onClick={() => window.api.send('desktop:preview')}>Show on screen</button>
            <button className="text-xs font-semibold text-accent hover:underline" onClick={() => setLook(DEFAULT_LOOK)}>Reset</button>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-start gap-5">
          <div className="grid size-[208px] shrink-0 place-items-center rounded-2xl" style={{ background: 'linear-gradient(135deg,#7a3a8c,#ba4a78 55%,#ffb86b)' }}>
            <DialPreview look={look} size={188} labels={previewLabels} />
          </div>
          <div className="flex min-w-[240px] flex-1 flex-col gap-4">
            <div>
              <div className="mb-1.5 text-xs font-semibold text-muted">Theme</div>
              <div className="flex flex-wrap gap-2">
                {DIAL_THEMES.map((t) => (
                  <button key={t.id} onClick={() => setLook({ theme: t.id })} aria-pressed={look.theme === t.id}
                    className={cx('flex flex-col items-center gap-1 rounded-xl border p-1.5 text-[11px] font-semibold', look.theme === t.id ? 'border-accent text-accent' : 'border-line text-muted hover:border-accent/50')}>
                    <span className="grid size-11 place-items-center rounded-lg" style={{ background: 'linear-gradient(135deg,#7a3a8c,#ffb86b)' }}>
                      <DialPreview look={{ ...look, theme: t.id }} size={40} />
                    </span>
                    {t.name}
                  </button>
                ))}
              </div>
            </div>
            <label className="text-xs font-semibold text-muted">Size · {Math.round(look.scale * 100)}%
              <input type="range" min={80} max={125} step={5} value={Math.round(look.scale * 100)} onChange={(e) => setLook({ scale: Number(e.target.value) / 100 })} className="mt-1 block w-full accent-[var(--color-accent)]" />
            </label>
            <label className="text-xs font-semibold text-muted">Glass · {Math.round(look.opacity * 100)}% solid
              <input type="range" min={60} max={100} step={2} value={Math.round(look.opacity * 100)} onChange={(e) => setLook({ opacity: Number(e.target.value) / 100 })} className="mt-1 block w-full accent-[var(--color-accent)]" />
            </label>
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="flex items-center gap-2 font-semibold text-muted">
                <input type="checkbox" checked={look.hints} onChange={(e) => setLook({ hints: e.target.checked })} /> Show hints in the centre
              </label>
              <span className="flex items-center gap-1 font-semibold text-muted">Labels
                {(['upper', 'title'] as const).map((v) => (
                  <button key={v} onClick={() => setLook({ labels: v })} className={cx('rounded-full px-2 py-0.5', look.labels === v ? 'bg-accent text-accent-ink' : 'bg-sunken')}>{v === 'upper' ? 'ABC' : 'Abc'}</button>
                ))}
              </span>
            </div>
          </div>
        </div>
      </div>
      <div className="mt-6">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-bold">Menu slices</h4>
          <button className="text-xs font-semibold text-accent hover:underline" onClick={() => void patch({ slices: [] })}>Reset</button>
        </div>
        <p className="mb-3 mt-0.5 text-xs text-muted">Shown clockwise from the top. Hold over a slice with a dot to pick quality, size or style. Drop on the centre to repeat the last action.</p>
        <ol className="flex flex-col gap-1.5">
          {on.map((id, i) => {
            const a = ACTIONS.find((x) => x.id === id)
            if (!a) return null
            return (
              <li key={id} className="flex items-center gap-2 rounded-xl bg-sunken px-3 py-2 text-sm">
                <span className="w-5 text-xs text-faint">{i + 1}</span>
                <span className="w-24 font-bold">{a.label}</span>
                <span className="flex-1 text-xs text-muted">{a.hint}{a.options ? ` · ${a.options.map((o) => o.label).join(' / ')}` : ''}</span>
                <button className="rounded-md px-1.5 text-muted hover:bg-panel disabled:opacity-30" aria-label={`Move ${a.label} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                <button className="rounded-md px-1.5 text-muted hover:bg-panel disabled:opacity-30" aria-label={`Move ${a.label} down`} disabled={i === on.length - 1} onClick={() => move(i, 1)}>↓</button>
                <button className="rounded-md px-1.5 text-muted hover:bg-panel disabled:opacity-30" aria-label={`Remove ${a.label}`} disabled={on.length <= 4} onClick={() => void patch({ slices: on.filter((x) => x !== id) })}>✕</button>
              </li>
            )
          })}
        </ol>
        {off.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted">Add:</span>
            {off.map((a) => (
              <button key={a.id} disabled={on.length >= 16} onClick={() => void patch({ slices: [...on, a.id] })}
                className="rounded-full border border-line px-2.5 py-1 text-xs font-semibold hover:border-accent hover:text-accent disabled:opacity-40">+ {a.label}</button>
            ))}
          </div>
        )}
      </div>
    </Card>
  )
}
