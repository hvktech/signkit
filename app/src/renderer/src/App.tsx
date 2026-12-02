import { useEffect, useState, type ReactNode } from 'react'
import {
  Home, Wrench, PenLine, Send, LayoutTemplate, ShieldCheck, Settings, Lock, Sun, Moon, History
} from 'lucide-react'
import { useNav, type Route } from './lib/nav'
import { cx, Toaster } from './components/ui'
import HomePage from './features/home/HomePage'
import { ToolsPage, ToolPage } from './features/tools/ToolsPage'
import {
  SelfSignPage, EnvelopesPage, EnvelopeNewPage, EnvelopeDetailPage, SignPackagePage, TemplatesPage, VerifyPage,
  HistoryPage, BulkSendPage, setPendingFile, setPendingSelfSign
} from './features/esign'
import SettingsPage from './features/settings/SettingsPage'

const NAV: { key: Route['name']; label: string; icon: ReactNode; route: Route }[] = [
  { key: 'home', label: 'Home', icon: <Home className="size-4" />, route: { name: 'home' } },
  { key: 'tools', label: 'PDF Tools', icon: <Wrench className="size-4" />, route: { name: 'tools' } },
  { key: 'self-sign', label: 'Sign myself', icon: <PenLine className="size-4" />, route: { name: 'self-sign' } },
  { key: 'envelopes', label: 'Documents', icon: <Send className="size-4" />, route: { name: 'envelopes' } },
  { key: 'history', label: 'History', icon: <History className="size-4" />, route: { name: 'history' } },
  { key: 'templates', label: 'Templates', icon: <LayoutTemplate className="size-4" />, route: { name: 'templates' } },
  { key: 'verify', label: 'Verify', icon: <ShieldCheck className="size-4" />, route: { name: 'verify' } }
]

function activeKey(r: Route): Route['name'] {
  if (r.name === 'tool') return 'tools'
  if (r.name === 'envelope' || r.name === 'envelope-new' || r.name === 'sign-package' || r.name === 'host-sign') return 'envelopes'
  if (r.name === 'bulk-send') return 'templates'
  return r.name
}

function useDarkClass(): [boolean, () => void] {
  const mq = window.matchMedia('(prefers-color-scheme: dark)')
  const [dark, setDark] = useState(mq.matches)
  useEffect(() => {
    const h = (e: MediaQueryListEvent): void => setDark(e.matches)
    mq.addEventListener('change', h)
    return () => mq.removeEventListener('change', h)
  }, [])
  useEffect(() => { document.documentElement.classList.toggle('dark', dark) }, [dark])
  const toggle = async (): Promise<void> => {
    const p = await window.api.invoke<Record<string, unknown>>('profile:get')
    await window.api.invoke('profile:set', { ...p, theme: dark ? 'light' : 'dark' })
    setDark(!dark)
  }
  return [dark, toggle]
}

export default function App() {
  const { route, go } = useNav()
  const [dark, toggleDark] = useDarkClass()

  // Opening a .signkit package (double-click / file association) jumps to the signing screen.
  useEffect(() => window.api.on('app:openFile', (path) => {
    if (String(path).endsWith('.signkit')) go({ name: 'sign-package', path: String(path) })
  }), [go])

  // Desktop radial: "E-sign" opens a new document with the dropped file
  useEffect(() => window.api.on('app:route', (r) => {
    const route = r as Route & { file?: { name: string; data: Uint8Array } }
    if ((route.name === 'envelope-new' || route.name === 'self-sign') && route.file) {
      if (route.name === 'envelope-new') setPendingFile(route.file); else setPendingSelfSign(route.file)
      const target = route.name
      go({ name: 'home' })
      setTimeout(() => go({ name: target }), 0)
    } else go(route)
  }), [go])

  const active = activeKey(route)
  const railBtn = (on: boolean): string => cx(
    'relative grid size-11 place-items-center transition-all [&>svg]:size-[19px]',
    on ? 'rounded-[14px] bg-accent text-accent-ink shadow-glow' : 'rounded-full text-faint hover:bg-sunken hover:text-ink'
  )
  const tip = (label: string): ReactNode => (
    <span className="pointer-events-none absolute left-[54px] top-1/2 z-50 -translate-y-1/2 whitespace-nowrap rounded-full bg-navy px-3 py-1 text-xs font-semibold text-navy-ink opacity-0 shadow-card transition-opacity group-hover/rail:opacity-100 group-focus-visible/rail:opacity-100" aria-hidden="true">{label}</span>
  )
  return (
    <div className="flex h-full">
      <aside className="flex w-[76px] shrink-0 flex-col items-center pb-4">
        <div className="drag flex h-10 w-full shrink-0" />
        <div className="mb-6 flex flex-col items-center gap-1">
          <div className="grid size-10 place-items-center rounded-[13px] bg-navy text-orange shadow-card dark:bg-orange dark:text-[#1b2440]">
            <PenLine className="size-5" strokeWidth={2.5} />
          </div>
          <span className="text-[11px] font-bold tracking-tight text-ink">SignKit</span>
        </div>
        <nav className="flex flex-1 flex-col items-center gap-2.5" aria-label="Main">
          {NAV.map((n) => (
            <button key={n.key} onClick={() => go(n.route)} aria-label={n.label} aria-current={active === n.key ? 'page' : undefined}
              className={cx('group/rail', railBtn(active === n.key))}>
              {n.icon}
              {tip(n.label)}
            </button>
          ))}
        </nav>
        <div className="flex flex-col items-center gap-2.5">
          <button onClick={() => go({ name: 'settings' })} aria-label="Settings" aria-current={active === 'settings' ? 'page' : undefined}
            className={cx('group/rail', railBtn(active === 'settings'))}>
            <Settings />{tip('Settings')}
          </button>
          <button onClick={toggleDark} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} className={cx('group/rail', railBtn(false), 'border border-line')}>
            {dark ? <Sun /> : <Moon />}{tip(dark ? 'Light mode' : 'Dark mode')}
          </button>
          <div className="group/rail relative mt-1 grid size-8 place-items-center rounded-full bg-lime text-lime-ink" tabIndex={0} aria-label="Offline · encrypted vault">
            <Lock className="size-3.5" />{tip('Offline · encrypted vault')}
          </div>
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="drag h-10 shrink-0" />
        <div className="min-h-0 flex-1 overflow-auto pb-4 pr-4">
          <div className="canvas min-h-full px-9 py-8">
          <div className="mx-auto max-w-[1280px]">
            {route.name === 'home' && <HomePage />}
            {route.name === 'tools' && <ToolsPage />}
            {route.name === 'tool' && <ToolPage tool={route.tool} />}
            {route.name === 'self-sign' && <SelfSignPage />}
            {route.name === 'envelopes' && <EnvelopesPage />}
            {route.name === 'envelope-new' && <EnvelopeNewPage templateId={route.templateId} />}
            {route.name === 'envelope' && <EnvelopeDetailPage id={route.id} />}
            {route.name === 'sign-package' && <SignPackagePage path={route.path} />}
            {route.name === 'templates' && <TemplatesPage />}
            {route.name === 'verify' && <VerifyPage />}
            {route.name === 'history' && <HistoryPage />}
            {route.name === 'bulk-send' && <BulkSendPage templateId={route.templateId} />}
            {route.name === 'host-sign' && <SignPackagePage key={route.recipientId} host={{ envelopeId: route.id, recipientId: route.recipientId }} />}
            {route.name === 'settings' && <SettingsPage tab={route.tab} />}
          </div>
          </div>
        </div>
      </main>
      <Toaster />
    </div>
  )
}
