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
  HistoryPage, BulkSendPage
} from './features/esign'
import SettingsPage from './features/settings/SettingsPage'

const NAV: { key: Route['name']; label: string; icon: ReactNode; route: Route }[] = [
  { key: 'home', label: 'Home', icon: <Home className="size-4" />, route: { name: 'home' } },
  { key: 'tools', label: 'PDF Tools', icon: <Wrench className="size-4" />, route: { name: 'tools' } },
  { key: 'self-sign', label: 'Sign myself', icon: <PenLine className="size-4" />, route: { name: 'self-sign' } },
  { key: 'envelopes', label: 'Envelopes', icon: <Send className="size-4" />, route: { name: 'envelopes' } },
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

  const active = activeKey(route)
  return (
    <div className="flex h-full">
      <aside className="flex w-[232px] shrink-0 flex-col border-r border-line bg-panel">
        <div className="drag flex h-14 items-center gap-2.5 px-5">
          <div className="grid size-7 place-items-center rounded-lg bg-accent text-accent-ink">
            <PenLine className="size-4" strokeWidth={2.5} />
          </div>
          <span className="text-[15px] font-semibold tracking-tight">SignKit</span>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5 px-3 pt-2">
          {NAV.map((n) => (
            <button
              key={n.key}
              onClick={() => go(n.route)}
              className={cx(
                'flex h-9 items-center gap-3 rounded-lg px-3 text-left text-[13.5px] font-medium transition-colors',
                active === n.key ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-sunken hover:text-ink'
              )}
            >
              {n.icon}
              {n.label}
            </button>
          ))}
        </nav>
        <div className="flex flex-col gap-0.5 px-3 pb-3">
          <button
            onClick={() => go({ name: 'settings' })}
            className={cx(
              'flex h-9 items-center gap-3 rounded-lg px-3 text-[13.5px] font-medium',
              active === 'settings' ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-sunken hover:text-ink'
            )}
          >
            <Settings className="size-4" /> Settings
          </button>
          <button onClick={toggleDark} className="flex h-9 items-center gap-3 rounded-lg px-3 text-[13.5px] font-medium text-muted hover:bg-sunken hover:text-ink">
            {dark ? <Sun className="size-4" /> : <Moon className="size-4" />} {dark ? 'Light mode' : 'Dark mode'}
          </button>
          <div className="mt-2 flex items-center gap-2 rounded-lg bg-sunken px-3 py-2 text-xs text-muted">
            <Lock className="size-3.5 text-ok" /> Offline · encrypted vault
          </div>
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="drag h-10 shrink-0" />
        <div className="min-h-0 flex-1 overflow-auto px-10 pb-10">
          <div className="mx-auto max-w-[1180px]">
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
      </main>
      <Toaster />
    </div>
  )
}
