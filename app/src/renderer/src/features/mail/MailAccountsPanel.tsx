// Email accounts: list, add (provider picker → sign-in or app-password form), test, default, delete, reconnect.
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Mail, Plus, Trash2, Star, PlugZap, Send, ShieldCheck, ExternalLink, Eye, EyeOff, ChevronDown, ChevronLeft,
  CheckCircle2, XCircle, MinusCircle, KeyRound, RefreshCw
} from 'lucide-react'
import type { MailAccount } from '@shared/types'
import { Button, Input, Field, Card, Badge, Modal, Empty, Select, toast, cx } from '../../components/ui'
import { OAuthSetup, providerName, Step } from './OAuthSetup'
import { PASSWORD_GUIDES } from './passwordSteps'

type Account = MailAccount & { needsReconnect?: boolean }

type Server = { host: string; port: number; secure: boolean }
interface Preset {
  key: string
  name: string
  category: 'personal' | 'work' | 'free-relay' | 'custom'
  smtp: Server
  imap?: Server
  help: string
  helpUrl?: string
  supportsOAuth?: 'google' | 'microsoft'
  username?: string
  api?: 'resend'
  passwordLabel?: string
  color: string
}
interface ProtoResult { ok: boolean; skipped?: boolean; error?: string }
interface TestResult { smtp: ProtoResult; imap: ProtoResult }

const CATS: { key: Preset['category']; title: string; sub?: string }[] = [
  { key: 'personal', title: 'Personal mail' },
  { key: 'work', title: 'Work' },
  { key: 'free-relay', title: 'Free sending services', sub: 'No mailbox that allows SMTP? These send for free. Send-only: import replies manually.' },
  { key: 'custom', title: 'Custom server' }
]

const api = window.api
const initials = (name: string): string =>
  name.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('')

function Logo({ preset, size = 36 }: { preset?: Preset; size?: number }) {
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-lg text-[13px] font-semibold text-white"
      style={{ width: size, height: size, background: preset?.color ?? '#6B7280' }}
      aria-hidden
    >
      {preset ? initials(preset.name) : <Mail className="size-4" />}
    </div>
  )
}

function ResultLine({ label, r }: { label: string; r: ProtoResult }) {
  return (
    <div className="flex items-start gap-2 text-sm">
      {r.skipped ? <MinusCircle className="mt-0.5 size-4 shrink-0 text-faint" />
        : r.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" />
        : <XCircle className="mt-0.5 size-4 shrink-0 text-danger" />}
      <div>
        <span className="font-medium">{label}: </span>
        <span className="text-muted">{r.skipped ? 'Not configured (send-only)' : r.ok ? 'Connected' : r.error}</span>
      </div>
    </div>
  )
}

export default function MailAccountsPanel() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [presets, setPresets] = useState<Preset[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [results, setResults] = useState<Record<string, TestResult>>({})
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<MailAccount | null>(null)
  const [reconnect, setReconnect] = useState<MailAccount | null>(null)
  const [confirmDel, setConfirmDel] = useState<MailAccount | null>(null)

  const refresh = useCallback(async () => {
    try { setAccounts(await api.invoke<Account[]>('mail:list')) } catch (e) { toast.error(e) }
  }, [])

  useEffect(() => {
    Promise.all([api.invoke<Preset[]>('mail:presets').then(setPresets), refresh()])
      .catch(toast.error).finally(() => setLoading(false))
  }, [refresh])

  const presetOf = (k: string): Preset | undefined => presets.find((p) => p.key === k)

  const run = async (key: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(key)
    try { await fn() } catch (e) { toast.error(e) } finally { setBusy(null) }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3 rounded-[var(--radius-card)] border border-line bg-accent-soft/40 px-4 py-3">
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-accent" />
        <p className="text-sm text-muted">
          <span className="font-medium text-ink">Your credentials stay encrypted on this computer.</span>{' '}
          Mail goes directly from this PC to your email provider. SignKit has no server in between.
        </p>
      </div>

      <div className="flex items-center justify-between">
        <h3 className="text-[15px] font-semibold">Email accounts</h3>
        <Button variant="primary" size="sm" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>
          Add account
        </Button>
      </div>

      {loading ? (
        <div className="h-20 animate-pulse rounded-[var(--radius-card)] bg-sunken" />
      ) : accounts.length === 0 ? (
        <Empty
          icon={<Mail className="size-8" />}
          title="No email account yet"
          text="Add an account to send signing requests and receive replies automatically."
          action={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>Add account</Button>}
        />
      ) : (
        <Card className="divide-y divide-line">
          {accounts.map((a) => {
            const p = presetOf(a.provider)
            const r = results[a.id]
            return (
              <div key={a.id} className="px-4 py-3">
                <div className="flex items-center gap-3">
                  <Logo preset={p} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium">{a.email}</span>
                      {a.isDefault && <Badge tone="accent">Default</Badge>}
                      {a.auth === 'oauth-google' && <Badge tone="ok"><KeyRound className="size-3" />Google sign-in</Badge>}
                      {a.auth === 'oauth-microsoft' && <Badge tone="ok"><KeyRound className="size-3" />Microsoft sign-in</Badge>}
                      {a.auth === 'password' && !p?.api && <Badge>App password</Badge>}
                      {a.needsReconnect && <Badge tone="danger">Sign-in expired</Badge>}
                      {!a.imap && <Badge>Send-only</Badge>}
                    </div>
                    <div className="truncate text-xs text-muted">
                      {p?.name ?? a.provider} · {a.smtp.host}:{a.smtp.port}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {a.auth !== 'password' && (
                      <Button size="sm" variant={a.needsReconnect ? 'primary' : 'ghost'} icon={<RefreshCw className="size-4" />}
                        onClick={() => setReconnect(a)}>
                        Reconnect
                      </Button>
                    )}
                    {!a.isDefault && (
                      <Button size="sm" variant="ghost" icon={<Star className="size-4" />} loading={busy === 'def' + a.id}
                        onClick={() => run('def' + a.id, async () => { await api.invoke('mail:setDefault', a.id); await refresh() })}>
                        Make default
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" icon={<PlugZap className="size-4" />} loading={busy === 'test' + a.id}
                      onClick={() => run('test' + a.id, async () => {
                        const res = await api.invoke<TestResult>('mail:test', a.id)
                        setResults((s) => ({ ...s, [a.id]: res }))
                        if (a.auth !== 'password') await refresh()
                        if (res.smtp.ok && (res.imap.ok || res.imap.skipped)) toast.ok('Connection works')
                      })}>
                      Test
                    </Button>
                    <Button size="sm" variant="ghost" icon={<Send className="size-4" />} loading={busy === 'send' + a.id}
                      onClick={() => run('send' + a.id, async () => {
                        try { await api.invoke('mail:sendTest', a.id) } finally { if (a.auth !== 'password') void refresh() }
                        toast.ok(`Test email sent to ${a.email}`)
                      })}>
                      Send test
                    </Button>
                    {a.auth === 'password' && (
                      <Button size="sm" variant="ghost" onClick={() => setEditing(a)}>Edit</Button>
                    )}
                    <Button size="sm" variant="ghost" aria-label={`Delete ${a.email}`} icon={<Trash2 className="size-4" />}
                      onClick={() => setConfirmDel(a)} />
                  </div>
                </div>
                {r && (
                  <div className="ml-12 mt-2 flex flex-col gap-1 rounded-lg bg-sunken px-3 py-2">
                    <ResultLine label="Sending (SMTP)" r={r.smtp} />
                    <ResultLine label="Receiving (IMAP)" r={r.imap} />
                  </div>
                )}
              </div>
            )
          })}
        </Card>
      )}

      <AddAccountModal
        open={adding || !!editing || !!reconnect}
        presets={presets}
        editing={editing ?? reconnect}
        reconnect={!!reconnect}
        onClose={() => { setAdding(false); setEditing(null); setReconnect(null) }}
        onSaved={async () => { setAdding(false); setEditing(null); setReconnect(null); setResults({}); await refresh() }}
      />

      <Modal
        open={!!confirmDel}
        onClose={() => setConfirmDel(null)}
        title="Remove email account?"
        width={420}
        footer={<>
          <Button onClick={() => setConfirmDel(null)}>Cancel</Button>
          <Button variant="danger" loading={busy === 'del'} onClick={() => run('del', async () => {
            await api.invoke('mail:delete', confirmDel!.id)
            setConfirmDel(null)
            await refresh()
            toast.ok('Account removed')
          })}>Remove</Button>
        </>}
      >
        <p className="text-sm text-muted">
          {confirmDel?.email} and its saved password will be removed from this computer. Your mailbox is not affected.
        </p>
      </Modal>
    </div>
  )
}

// ---------------- Add / edit modal ----------------

interface Form {
  label: string
  fromName: string
  email: string
  username: string
  password: string
  smtp: Server
  imapOn: boolean
  imap: Server
}

function formFrom(p: Preset, acc?: MailAccount | null): Form {
  return {
    label: acc?.label ?? '',
    fromName: acc?.fromName ?? '',
    email: acc?.email ?? '',
    username: acc?.username ?? p.username ?? '',
    password: '',
    smtp: acc?.smtp ?? { ...p.smtp },
    imapOn: acc ? !!acc.imap : !!p.imap,
    imap: acc?.imap ?? p.imap ?? { host: '', port: 993, secure: true }
  }
}

function AddAccountModal({
  open, presets, editing, reconnect, onClose, onSaved
}: { open: boolean; presets: Preset[]; editing: MailAccount | null; reconnect?: boolean; onClose: () => void; onSaved: () => void }) {
  const [preset, setPreset] = useState<Preset | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [showPw, setShowPw] = useState(false)
  const [showServer, setShowServer] = useState(false)
  const [usernameTouched, setUsernameTouched] = useState(false)
  const [test, setTest] = useState<TestResult | null>(null)
  const [busy, setBusy] = useState<'test' | 'save' | 'oauth' | null>(null)
  const [mode, setMode] = useState<'oauth' | 'password'>('oauth')

  useEffect(() => {
    if (!open) return
    setTest(null); setShowPw(false)
    if (editing) {
      setMode(editing.auth === 'password' ? 'password' : 'oauth')
      const p = presets.find((x) => x.key === editing.provider) ?? presets.find((x) => x.key === 'custom')!
      setPreset(p); setForm(formFrom(p, editing)); setUsernameTouched(true); setShowServer(p.key === 'custom')
    } else {
      setPreset(null); setForm(null); setUsernameTouched(false); setShowServer(false)
    }
  }, [open, editing, presets])

  const pick = (p: Preset): void => {
    setPreset(p); setForm(formFrom(p)); setUsernameTouched(!!p.username); setShowServer(p.key === 'custom'); setTest(null)
    setMode(p.supportsOAuth ? 'oauth' : 'password')
  }

  const set = (patch: Partial<Form>): void => {
    setForm((f) => (f ? { ...f, ...patch } : f))
    setTest(null)
  }

  const payload = useMemo(() => {
    if (!form || !preset) return null
    return {
      account: {
        id: editing?.id,
        label: form.label || form.email,
        provider: preset.key,
        fromName: form.fromName,
        email: form.email.trim(),
        auth: 'password' as const,
        smtp: form.smtp,
        imap: form.imapOn && form.imap.host ? form.imap : undefined,
        username: (form.username || form.email).trim()
      },
      secret: form.password ? { password: form.password } : undefined
    }
  }, [form, preset, editing])

  const valid = !!form && /\S+@\S+\.\S+/.test(form.email) && !!form.smtp.host && !!form.smtp.port && (!!form.password || !!editing)

  const doTest = async (): Promise<void> => {
    if (!payload) return
    setBusy('test')
    try {
      const r = await window.api.invoke<TestResult>('mail:test', payload)
      setTest(r)
    } catch (e) { toast.error(e) } finally { setBusy(null) }
  }

  const doSave = async (): Promise<void> => {
    if (!payload) return
    setBusy('save')
    try {
      await window.api.invoke('mail:save', payload)
      toast.ok(editing ? 'Account updated' : 'Account added')
      onSaved()
    } catch (e) { toast.error(e) } finally { setBusy(null) }
  }

  const doOAuth = async (clientId: string, clientSecret?: string): Promise<void> => {
    if (!preset?.supportsOAuth) return
    setBusy('oauth')
    try {
      const r = await window.api.invoke<{ email: string }>('mail:oauthStart', {
        provider: preset.supportsOAuth, clientId, clientSecret,
        presetKey: preset.key, fromName: form?.fromName, accountId: editing?.id
      })
      toast.ok(reconnect ? `Reconnected ${r.email}` : `Signed in as ${r.email}`)
      onSaved()
    } catch (e) { toast.error(e) } finally { setBusy(null) }
  }

  const testOk = test && test.smtp.ok && (test.imap.ok || test.imap.skipped)
  const oauthMode = !!preset?.supportsOAuth && mode === 'oauth'
  const pName = preset?.supportsOAuth ? providerName(preset.supportsOAuth) : ''

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={reconnect && editing ? `Reconnect ${editing.email}` : editing ? 'Edit email account' : preset ? `Add ${preset.name}` : 'Add email account'}
      width={preset ? 600 : 720}
      footer={preset && form && oauthMode ? (!editing ? <>
        <Button variant="ghost" icon={<ChevronLeft className="size-4" />} onClick={() => { setPreset(null); setForm(null) }}>Back</Button>
        <div className="flex-1" />
      </> : undefined) : preset && form ? <>
        {!editing && <Button variant="ghost" icon={<ChevronLeft className="size-4" />} onClick={() => { setPreset(null); setForm(null) }}>Back</Button>}
        <div className="flex-1" />
        <Button icon={<PlugZap className="size-4" />} loading={busy === 'test'} disabled={!valid || !!busy} onClick={doTest}>
          Test connection
        </Button>
        <Button variant="primary" loading={busy === 'save'} disabled={!valid || !!busy} onClick={doSave}>
          {testOk ? 'Save' : 'Save anyway'}
        </Button>
      </> : undefined}
    >
      {!preset || !form ? (
        <div className="flex flex-col gap-5">
          {CATS.map((c) => {
            const items = presets.filter((p) => p.category === c.key)
            if (!items.length) return null
            return (
              <section key={c.key}>
                <h4 className="text-[13px] font-semibold text-ink">{c.title}</h4>
                {c.sub && <p className="mt-0.5 text-xs text-muted">{c.sub}</p>}
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {items.map((p) => (
                    <button
                      key={p.key}
                      onClick={() => pick(p)}
                      className="flex items-center gap-2.5 rounded-lg border border-line bg-panel px-3 py-2.5 text-left text-sm transition-colors hover:border-accent/60 hover:bg-sunken focus:outline-none focus:ring-2 focus:ring-accent/30"
                    >
                      <Logo preset={p} size={28} />
                      <span className="truncate font-medium">{p.name}</span>
                    </button>
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {preset.supportsOAuth && !editing && (
            <div role="tablist" aria-label="Sign-in method" className="grid grid-cols-2 gap-1 rounded-lg bg-sunken p-1">
              {(['oauth', 'password'] as const).map((m) => (
                <button
                  key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
                  className={cx(
                    'flex items-center justify-center gap-2 rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-accent/30',
                    mode === m ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink'
                  )}
                >
                  {m === 'oauth' ? <><KeyRound className="size-4" />Sign in with {pName}</> : <>{preset.passwordLabel ?? 'App password'}</>}
                </button>
              ))}
            </div>
          )}
          {oauthMode ? (
            <OAuthSetup
              provider={preset.supportsOAuth!}
              busy={busy === 'oauth'}
              reconnectEmail={reconnect ? editing?.email : undefined}
              onSignIn={(id, secret) => { void doOAuth(id, secret) }}
            />
          ) : <>
          {PASSWORD_GUIDES[preset.key] ? (
            <div className="rounded-xl border border-line bg-sunken/60 p-4">
              <div className="mb-3 flex items-center gap-2.5">
                <Logo preset={preset} size={24} />
                <div className="text-[13px] font-semibold text-ink">{PASSWORD_GUIDES[preset.key].title}</div>
              </div>
              <ol className="flex flex-col gap-2.5">
                {PASSWORD_GUIDES[preset.key].steps.map((st, i) => (
                  <Step key={i} n={i + 1} link={st.link}><RichText text={st.text} /></Step>
                ))}
              </ol>
            </div>
          ) : (
          <div className="flex items-start gap-3 rounded-lg bg-sunken px-3 py-2.5">
            <Logo preset={preset} size={28} />
            <div className="flex-1 text-[13px] text-muted">
              {preset.help}
              {preset.helpUrl && (
                <button
                  className="ml-1 inline-flex items-center gap-1 font-medium text-accent hover:underline"
                  onClick={() => window.api.invoke('shell:openExternal', preset.helpUrl)}
                >
                  Open help page <ExternalLink className="size-3" />
                </button>
              )}
            </div>
          </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field label="Your name" hint="Shown as the sender">
              <Input value={form.fromName} onChange={(e) => set({ fromName: e.target.value })} placeholder="Jane Doe" />
            </Field>
            <Field label="Email address">
              <Input
                type="email" value={form.email} placeholder="you@example.com" autoFocus
                onChange={(e) => set({ email: e.target.value, ...(usernameTouched ? {} : { username: e.target.value }) })}
              />
            </Field>
            {!preset.api && (
              <Field label="Username" hint={preset.username ? `Must be "${preset.username}"` : 'Usually your email address'}>
                <Input value={form.username} onChange={(e) => { setUsernameTouched(true); set({ username: e.target.value }) }} />
              </Field>
            )}
            <Field label={preset.passwordLabel ?? 'Password'} hint={editing ? 'Leave blank to keep the saved one' : preset.api ? 'Starts with re_' : undefined}>
              <div className="relative">
                <Input
                  type={showPw ? 'text' : 'password'} value={form.password} className="pr-9"
                  onChange={(e) => set({ password: e.target.value })} autoComplete="off"
                />
                <button
                  type="button" onClick={() => setShowPw((s) => !s)} aria-label={showPw ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted hover:text-ink"
                >
                  {showPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </Field>
          </div>

          {!preset.api && <div className="rounded-lg border border-line">
            <button
              type="button" onClick={() => setShowServer((s) => !s)}
              className="flex w-full items-center justify-between px-3 py-2 text-[13px] font-medium"
              aria-expanded={showServer}
            >
              Server settings
              <ChevronDown className={cx('size-4 text-muted transition-transform', showServer && 'rotate-180')} />
            </button>
            {showServer && (
              <div className="flex flex-col gap-3 border-t border-line px-3 py-3">
                <ServerRow label="Outgoing (SMTP)" value={form.smtp} onChange={(smtp) => set({ smtp })} />
                <label className="flex items-center gap-2 text-[13px]">
                  <input type="checkbox" checked={form.imapOn} onChange={(e) => set({ imapOn: e.target.checked })} />
                  Receive replies automatically (IMAP)
                </label>
                {form.imapOn && <ServerRow label="Incoming (IMAP)" value={form.imap} onChange={(imap) => set({ imap })} />}
              </div>
            )}
          </div>}

          {test && (
            <div className="flex flex-col gap-1 rounded-lg bg-sunken px-3 py-2">
              <ResultLine label="Sending (SMTP)" r={test.smtp} />
              <ResultLine label="Receiving (IMAP)" r={test.imap} />
            </div>
          )}

          </>}
        </div>
      )}
    </Modal>
  )
}

function ServerRow({ label, value, onChange }: { label: string; value: Server; onChange: (s: Server) => void }) {
  return (
    <div className="grid grid-cols-[1fr_90px_150px] items-end gap-2">
      <Field label={label}>
        <Input value={value.host} placeholder="smtp.example.com" onChange={(e) => onChange({ ...value, host: e.target.value })} />
      </Field>
      <Field label="Port">
        <Input type="number" value={value.port} onChange={(e) => onChange({ ...value, port: Number(e.target.value) })} />
      </Field>
      <Field label="Security">
        <Select
          value={value.secure ? 'ssl' : 'starttls'}
          onChange={(v) => onChange({ ...value, secure: v === 'ssl' })}
          options={[{ value: 'ssl', label: 'SSL/TLS' }, { value: 'starttls', label: 'STARTTLS / none' }]}
        />
      </Field>
    </div>
  )
}

/** Renders **bold** and `code` from guide text. */
function RichText({ text }: { text: string }): React.ReactElement {
  return <>{text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((p, i) =>
    p.startsWith('**') ? <b key={i} className="text-ink">{p.slice(2, -2)}</b>
      : p.startsWith('`') ? <code key={i} className="rounded bg-panel px-1 py-0.5 font-mono text-[12px] text-ink">{p.slice(1, -1)}</code>
      : p)}</>
}
