import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  PenLine, Send, Combine, Scissors, LayoutGrid, Minimize2, ShieldCheck, Inbox, Search, Bell, Plus, ArrowUpRight,
  Wifi, WifiOff, CheckCircle2, Clock, FileText, Lock, ScanText
} from 'lucide-react'
import type { Envelope, Profile } from '@shared/types'
import { StatTile, Sparkline, cx, dailyCounts } from '@/components/ui'
import { useNav, type Route } from '@/lib/nav'
import { useTunnel } from '../esign/tunnel'
import { STATUS_LABEL, fmtDate, invoke } from '../esign/lib'

const TOOLS: { title: string; icon: ReactNode; tool: string; tint: string }[] = [
  { title: 'Merge', icon: <Combine />, tool: 'merge', tint: 'bg-grad-peach' },
  { title: 'Split', icon: <Scissors />, tool: 'split', tint: 'bg-grad-sky' },
  { title: 'Organize', icon: <LayoutGrid />, tool: 'organize', tint: 'bg-grad-lime' },
  { title: 'Compress', icon: <Minimize2 />, tool: 'compress', tint: 'bg-grad-lavender' },
  { title: 'OCR', icon: <ScanText />, tool: 'ocr', tint: 'bg-grad-mint' },
  { title: 'Protect', icon: <Lock />, tool: 'protect', tint: 'bg-grad-peach' },
]
const QUICK: { title: string; icon: ReactNode; route: Route }[] = [
  { title: 'Sign it myself', icon: <PenLine />, route: { name: 'self-sign' } },
  { title: 'Send for signature', icon: <Send />, route: { name: 'envelope-new' } },
  { title: 'Open a signing request', icon: <Inbox />, route: { name: 'sign-package' } },
  { title: 'Verify a signed PDF', icon: <ShieldCheck />, route: { name: 'verify' } }
]

const initialsOf = (n: string): string =>
  n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join('') || 'SK'

/* ---- Decorative SVG illustrations (pure SVG, no images) ---- */
function Blobs() {
  return (
    <svg className="pointer-events-none absolute -right-4 -top-4 h-[190px] w-[250px]" viewBox="0 0 250 190" aria-hidden="true">
      <circle cx="180" cy="62" r="50" fill="#ffffff" opacity=".4" />
      <path d="M58 132c0-22 18-40 40-40 6-20 26-34 48-32 24 2 42 22 42 46 18 0 30 12 30 26H58z" fill="#ffffff" opacity=".7" />
      <g transform="translate(168 104) rotate(-14)">
        <rect x="-28" y="-36" width="56" height="70" rx="9" fill="#ffffff" />
        <path d="M-15 -18h30M-15 -7h22M-15 4h26" stroke="#c9c3f2" strokeWidth="4" strokeLinecap="round" />
        <path d="M-17 21c6-9 10 4 16-4s10 2 18-2" stroke="#f7822f" strokeWidth="3" fill="none" strokeLinecap="round" />
      </g>
    </svg>
  )
}
function Clouds() {
  return (
    <svg className="pointer-events-none absolute -right-2 -top-2 h-[180px] w-[260px]" viewBox="0 0 260 180" aria-hidden="true">
      <path d="M40 128c0-16 13-29 29-29 4-16 19-27 36-27 20 0 36 15 38 34 13 1 23 11 23 22H40z" fill="#ffffff" opacity=".85" />
      <path d="M152 58c0-10 8-18 18-18 3-10 12-16 22-16 13 0 23 10 23 22 8 0 14 6 14 12h-77z" fill="#ffffff" opacity=".6" />
      <g transform="translate(186 108) rotate(-14)">
        <path d="M-34 0L34 -26L10 26L2 8z" fill="#ffffff" />
        <path d="M2 8L34 -26L-6 4z" fill="#d9ecff" />
      </g>
      <path d="M96 150c20 6 40 4 70-16" stroke="#ffffff" strokeWidth="2.5" strokeDasharray="4 7" fill="none" strokeLinecap="round" opacity=".9" />
    </svg>
  )
}

/** Semicircle progress arc with a dotted orange track and a sun-like dot. */
function Arc({ done, total }: { done: number; total: number }) {
  const f = total ? done / total : 0
  const r = 92, c = 110, base = 106
  const a = Math.PI * (1 - f)
  const x = c + r * Math.cos(a), y = base - r * Math.sin(a)
  return (
    <svg viewBox="0 0 220 122" className="w-full" role="img" aria-label={`${done} of ${total} documents completed`}>
      <path d={`M${c - r},${base} A${r},${r} 0 0 1 ${c + r},${base}`} fill="none" stroke="var(--faint)" strokeOpacity=".5" strokeWidth="3" strokeDasharray="1 8" strokeLinecap="round" />
      {f > 0 && <path d={`M${c - r},${base} A${r},${r} 0 0 1 ${x},${y}`} fill="none" stroke="var(--c-orange)" strokeWidth="4" strokeDasharray="1 8" strokeLinecap="round" />}
      <circle cx={x} cy={y} r="14" fill="var(--c-orange)" opacity=".2" />
      <circle cx={x} cy={y} r="8" fill="var(--c-orange)" />
      <text x={c} y={base - 20} textAnchor="middle" fontSize="32" fontWeight="800" fill="var(--ink)">{Math.round(f * 100)}%</text>
      <text x={c} y={base} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--muted)">completed</text>
    </svg>
  )
}

function HeroCard({ title, text, bg, illo, onClick, children }: { title: string; text: string; bg: string; illo: ReactNode; onClick: () => void; children: ReactNode }) {
  return (
    <div className={cx('relative isolate flex min-h-[270px] flex-col overflow-hidden rounded-[26px] p-6 text-[#1b2440] shadow-card', bg)}>
      {illo}
      <button onClick={onClick} className="group relative z-10 flex w-fit items-center gap-2.5 text-left">
        <span className="text-[24px] font-extrabold leading-tight tracking-tight">{title}</span>
        <span className="grid size-8 place-items-center rounded-full bg-white/85 transition-transform group-hover:rotate-45" aria-hidden="true"><ArrowUpRight className="size-4" /></span>
      </button>
      <p className="relative z-10 mt-1.5 max-w-[58%] text-[13px] font-medium text-[#1b2440]/80">{text}</p>
      <div className="relative z-10 mt-auto grid grid-cols-3 gap-2.5 pt-6">{children}</div>
    </div>
  )
}

export default function HomePage() {
  const go = useNav((s) => s.go)
  const tunnel = useTunnel()
  const [profile, setProfile] = useState<Profile | null>(null)
  const [list, setList] = useState<Envelope[]>([])
  const [q, setQ] = useState('')
  const [bell, setBell] = useState(false)
  const bellRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    window.api.invoke<Profile>('profile:get').then(setProfile).catch(() => undefined)
    const load = (): void => { window.api.invoke<Envelope[]>('esign:listEnvelopes').then((l) => setList(l ?? [])).catch(() => undefined) }
    load()
    return window.api.on('esign:changed', () => load())
  }, [])
  useEffect(() => {
    if (!bell) return
    const onDown = (e: MouseEvent): void => { if (!bellRef.current?.contains(e.target as Node)) setBell(false) }
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') setBell(false) }
    window.addEventListener('mousedown', onDown); window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey) }
  }, [bell])

  const stats = useMemo(() => {
    const month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0)
    const today = new Date(); today.setHours(0, 0, 0, 0)
    return {
      waiting: list.filter((e) => e.status === 'sent').length,
      completed: list.filter((e) => e.status === 'completed').length,
      drafts: list.filter((e) => e.status === 'draft').length,
      sent: list.filter((e) => e.status !== 'draft').length,
      thisMonth: list.filter((e) => Date.parse(e.createdAt) >= month.getTime()).length,
      today: list.filter((e) => Date.parse(e.updatedAt) >= today.getTime()).length,
      week: dailyCounts(list.map((e) => e.updatedAt))
    }
  }, [list])
  const recent = useMemo(() => [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4), [list])

  const s = q.trim().toLowerCase()
  const hits: { k: string; label: string; icon: ReactNode; run: () => void }[] = !s ? [] : [
    ...QUICK.filter((t) => t.title.toLowerCase().includes(s)).map((t) => ({ k: t.title, label: t.title, icon: t.icon, run: () => go(t.route) })),
    ...TOOLS.filter((t) => t.title.toLowerCase().includes(s)).map((t) => ({ k: t.tool, label: `${t.title} PDF`, icon: t.icon, run: () => go({ name: 'tool', tool: t.tool }) })),
    ...list.filter((e) => e.title.toLowerCase().includes(s)).slice(0, 5).map((e) => ({ k: e.id, label: e.title || 'Untitled', icon: <FileText />, run: () => go({ name: 'envelope', id: e.id }) }))
  ]
  const online = tunnel?.state === 'online'
  const starting = tunnel?.state === 'starting'
  const [switching, setSwitching] = useState(false)
  const toggleLink = async (): Promise<void> => {
    if (switching) return
    setSwitching(true)
    const on = !(online || starting)
    try {
      // remember the choice so the link stays on (or off) across restarts
      await invoke('setSigningSettings', { autoStart: on }).catch(() => undefined)
      await invoke(on ? 'tunnelStart' : 'tunnelStop')
    } catch { /* status card shows the result */ } finally { setSwitching(false) }
  }
  const name = profile?.name?.trim() || 'there'
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const weekLabels = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - 6 + i); return dayNames[d.getDay()] })

  return (
    <div className="grid gap-7 xl:grid-cols-[minmax(0,1fr)_330px]">
      <div className="min-w-0">
        {/* Header */}
        <header className="flex flex-wrap items-center gap-4 pb-7">
          <div className="grid size-14 shrink-0 place-items-center rounded-full bg-[linear-gradient(135deg,#ffd8b0,#c9c3f2_60%,#7ec8f2)] text-lg font-extrabold text-[#1b2440] shadow-card" aria-hidden="true">
            {profile?.initials || initialsOf(profile?.name ?? '')}
          </div>
          <h1 className="mr-auto leading-tight">
            <span className="block text-[18px] font-medium text-muted">Hello,</span>
            <span className="block text-[28px] font-extrabold tracking-tight">{name}</span>
          </h1>
          <div className="relative w-[300px] max-w-full">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search anything…" aria-label="Search tools and documents"
              className="h-12 w-full rounded-full border border-line bg-panel pl-5 pr-12 text-sm text-ink shadow-card placeholder:text-faint focus:border-orange focus:outline-none focus:ring-4 focus:ring-orange/15" />
            <Search className="pointer-events-none absolute right-4 top-1/2 size-5 -translate-y-1/2 text-orange" />
            {s && (
              <div className="absolute right-0 top-14 z-40 w-full overflow-hidden rounded-[20px] border border-line bg-panel p-2 shadow-card" aria-label="Search results">
                {hits.map((h) => (
                  <button key={h.k} onClick={h.run} className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium hover:bg-sunken focus:bg-sunken focus:outline-none">
                    <span className="text-orange [&>svg]:size-4">{h.icon}</span>{h.label}
                  </button>
                ))}
                {!hits.length && <div className="px-3 py-2 text-sm text-muted">No matches</div>}
              </div>
            )}
          </div>
          <div className="relative" ref={bellRef}>
            <button onClick={() => setBell(!bell)} aria-label="Recent activity" aria-expanded={bell}
              className="relative grid size-12 place-items-center rounded-full border border-line bg-panel text-ink shadow-card hover:border-orange">
              <Bell className="size-5" />
              {stats.waiting > 0 && <span className="absolute right-3 top-3 size-2.5 rounded-full bg-orange ring-2 ring-panel" />}
            </button>
            {bell && (
              <div className="absolute right-0 top-14 z-40 w-80 rounded-[20px] border border-line bg-panel p-3 shadow-card">
                <div className="px-2 pb-2 text-sm font-bold">Recent activity</div>
                {recent.length ? recent.map((e) => (
                  <button key={e.id} onClick={() => go({ name: 'envelope', id: e.id })} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-sunken">
                    <span className={cx('grid size-8 place-items-center rounded-full', e.status === 'completed' ? 'bg-lime text-lime-ink' : 'bg-peach text-[#1b2440]')}>
                      {e.status === 'completed' ? <CheckCircle2 className="size-4" /> : <Clock className="size-4" />}
                    </span>
                    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{e.title || 'Untitled'}</span><span className="text-xs text-muted">{STATUS_LABEL[e.status]} · {fmtDate(e.updatedAt)}</span></span>
                  </button>
                )) : <p className="px-2 pb-2 text-sm text-muted">Nothing yet.</p>}
              </div>
            )}
          </div>
        </header>

        {/* Hero cards */}
        <div className="grid gap-5 lg:grid-cols-2">
          <HeroCard title="Sign a document" text="Fill and sign a PDF yourself, then save a sealed copy." bg="bg-grad-peach" illo={<Blobs />} onClick={() => go({ name: 'self-sign' })}>
            <StatTile tone="navy" label="Waiting" value={stats.waiting} />
            <StatTile tone="lime" label="Completed" value={stats.completed} />
            <StatTile tone="white" label="Drafts" value={stats.drafts} />
          </HeroCard>
          <HeroCard title="Send for signature" text="Add signers and email it from your own account." bg="bg-grad-sky" illo={<Clouds />} onClick={() => go({ name: 'envelope-new' })}>
            <StatTile tone="white" label="This month" value={stats.thisMonth} />
            <StatTile tone="navy" label="Sent total" value={stats.sent} />
            <StatTile tone="lime" label="Today" value={stats.today} />
          </HeroCard>
        </div>

        {/* Weekly activity */}
        <section className="mt-6 rounded-[26px] border border-line/70 bg-panel p-6 shadow-card">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-[17px] font-extrabold tracking-tight">This week</h2>
              <p className="text-[13px] text-muted">Document activity over the last 7 days</p>
            </div>
            <button className="rounded-full border border-line px-4 py-1.5 text-[13px] font-semibold hover:border-orange" onClick={() => go({ name: 'envelopes' })}>Documents</button>
          </div>
          <Sparkline values={stats.week} height={84} className="mt-3" label="Document activity this week" />
          <div className="mt-1 flex justify-between px-1 text-[11px] font-semibold text-faint">{weekLabels.map((d, i) => <span key={i}>{d}</span>)}</div>
        </section>

        <div className="mb-3 mt-7 flex items-center justify-between">
          <h2 className="text-[17px] font-extrabold tracking-tight">PDF tools</h2>
          <button className="text-sm font-semibold text-accent hover:underline" onClick={() => go({ name: 'tools' })}>All tools →</button>
        </div>
        <div className="flex flex-wrap gap-3">
          {TOOLS.map((t) => (
            <button key={t.tool} onClick={() => go({ name: 'tool', tool: t.tool })}
              className="flex items-center gap-2.5 rounded-full border border-line bg-panel py-1.5 pl-1.5 pr-4 text-sm font-semibold shadow-card transition-all hover:-translate-y-0.5 hover:border-orange">
              <span className={cx('grid size-9 place-items-center rounded-full text-[#1b2440] [&>svg]:size-4', t.tint)}>{t.icon}</span>{t.title}
            </button>
          ))}
        </div>

        {/* Signing link status */}
        <section className="relative mt-7 overflow-hidden rounded-[26px] bg-grad-lime p-6 text-[#1b2440] shadow-card">
          <div className="relative flex flex-wrap items-center gap-5">
            <div className="grid size-14 place-items-center rounded-2xl bg-[#1b2440] text-[#c6e377]">{online ? <Wifi className="size-6" /> : <WifiOff className="size-6" />}</div>
            <div className="mr-auto">
              <div className="text-[13px] font-semibold text-[#1b2440]/75">Signing link</div>
              <div className="text-[28px] font-extrabold leading-tight tracking-tight">{online ? 'Online' : tunnel?.state === 'starting' ? 'Starting…' : 'Offline'}</div>
              <div className="text-[13px] font-medium text-[#1b2440]/80">{online ? 'Recipients can open their signing links.' : 'Signers can open links while SignKit is online.'}</div>
            </div>
            <StatTile tone="navy" label="Waiting signers" value={stats.waiting} />
            <StatTile tone="white" label="Address" value={tunnel?.mode === 'named' ? 'Fixed' : 'Quick'} />
            <button role="switch" aria-checked={online || starting} aria-label="Signing link on or off" onClick={() => void toggleLink()} disabled={switching}
              className="flex items-center gap-3 rounded-full bg-white/70 py-2 pl-4 pr-2 text-sm font-bold disabled:opacity-60">
              {switching ? 'Please wait…' : online ? 'On' : starting ? 'Starting…' : 'Turn on'}
              <span className={cx('relative h-7 w-12 rounded-full transition-colors', online || starting ? 'bg-[#1b2440]' : 'bg-[#1b2440]/25')}>
                <span className={cx('absolute top-1 size-5 rounded-full bg-white shadow transition-all', online || starting ? 'left-6 bg-[#c6e377]' : 'left-1')} />
              </span>
            </button>
            <button onClick={() => go({ name: 'settings', tab: 'signing' })} className="rounded-full bg-[#1b2440] px-5 py-2.5 text-sm font-bold text-white hover:brightness-125">Manage</button>
          </div>
        </section>
      </div>

      {/* Right panel */}
      <aside className="flex flex-col gap-5 rounded-[26px] bg-side p-5" aria-label="Today summary">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[17px] font-extrabold tracking-tight">Today</h2>
          <span className="text-[13px] font-medium text-muted">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })}</span>
        </div>
        <div className="rounded-[22px] bg-panel p-4 shadow-card">
          <Arc done={stats.completed} total={stats.completed + stats.waiting} />
          <div className="mt-1 flex justify-between px-2 text-xs font-semibold text-muted">
            <span><b className="text-ink">{stats.completed}</b> completed</span><span><b className="text-ink">{stats.waiting}</b> waiting</span>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-full bg-navy py-2 pl-2 pr-3 text-white">
          <span className="grid size-10 place-items-center rounded-full bg-orange text-[#1b2440]"><Send className="size-4" /></span>
          <span className="min-w-0 flex-1 leading-tight"><span className="block text-sm font-bold">{stats.waiting} waiting</span><span className="text-xs text-white/75">Signing link {online ? 'Online' : 'Offline'}</span></span>
          <span className={cx('rounded-full px-2.5 py-1 text-[11px] font-bold', online ? 'bg-lime text-lime-ink' : 'bg-peach text-[#1b2440]')}>{online ? 'Live' : 'Paused'}</span>
        </div>
        <div>
          <h3 className="mb-2.5 text-sm font-bold">Recent activity</h3>
          <div className="flex flex-col gap-2">
            {recent.length ? recent.map((e, i) => (
              <button key={e.id} onClick={() => go({ name: 'envelope', id: e.id })} className="flex items-center gap-3 rounded-2xl bg-panel p-2.5 text-left shadow-card hover:ring-2 hover:ring-orange/50">
                <span className={cx('grid size-10 shrink-0 place-items-center rounded-xl text-[#1b2440]', ['bg-grad-peach', 'bg-grad-sky', 'bg-grad-lime', 'bg-grad-lavender'][i % 4])}><FileText className="size-4" /></span>
                <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-bold">{e.title || 'Untitled'}</span><span className="text-xs text-muted">{fmtDate(e.updatedAt)}</span></span>
                <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-bold', e.status === 'completed' ? 'bg-lime text-lime-ink' : e.status === 'sent' ? 'bg-peach text-[#1b2440]' : 'bg-sunken text-muted')}>{STATUS_LABEL[e.status]}</span>
              </button>
            )) : <p className="rounded-2xl bg-panel p-4 text-sm text-muted">No documents yet. Your recent activity shows up here.</p>}
          </div>
        </div>
        <button onClick={() => go({ name: 'envelope-new' })} className="mt-auto flex h-12 items-center justify-center gap-2 rounded-full bg-accent font-bold text-accent-ink shadow-glow transition-transform hover:-translate-y-0.5">
          <Plus className="size-5" /> New document
        </button>
      </aside>
    </div>
  )
}
