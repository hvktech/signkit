import { PenLine, Send, Combine, Scissors, LayoutGrid, Minimize2, ShieldCheck, Inbox } from 'lucide-react'
import type { ReactNode } from 'react'
import { Card, PageHeader } from '@/components/ui'
import { useNav, type Route } from '@/lib/nav'

const ACTIONS: { title: string; text: string; icon: ReactNode; route: Route; primary?: boolean }[] = [
  { title: 'Send for signature', text: 'Prepare a document, add signers and email it from your own account.', icon: <Send />, route: { name: 'envelope-new' }, primary: true },
  { title: 'Sign it myself', text: 'Fill and sign a PDF, then save a sealed copy.', icon: <PenLine />, route: { name: 'self-sign' } },
  { title: 'Open a signing request', text: 'Received a .signkit file? Open it here to sign.', icon: <Inbox />, route: { name: 'sign-package' } },
  { title: 'Verify a signed PDF', text: 'Check signatures and whether a PDF was changed.', icon: <ShieldCheck />, route: { name: 'verify' } }
]
const TOOLS: { title: string; icon: ReactNode; tool: string }[] = [
  { title: 'Merge', icon: <Combine />, tool: 'merge' },
  { title: 'Split', icon: <Scissors />, tool: 'split' },
  { title: 'Organize', icon: <LayoutGrid />, tool: 'organize' },
  { title: 'Compress', icon: <Minimize2 />, tool: 'compress' }
]

export default function HomePage() {
  const go = useNav((s) => s.go)
  return (
    <div>
      <PageHeader title="Welcome to SignKit" subtitle="Private e-signatures and PDF tools. Everything stays on this computer." />
      <div className="grid grid-cols-2 gap-4">
        {ACTIONS.map((a) => (
          <Card key={a.title} onClick={() => go(a.route)} className="flex gap-4 p-5">
            <div className={`grid size-11 shrink-0 place-items-center rounded-xl [&>svg]:size-5 ${a.primary ? 'bg-accent text-accent-ink' : 'bg-accent-soft text-accent'}`}>{a.icon}</div>
            <div>
              <div className="font-semibold">{a.title}</div>
              <div className="mt-0.5 text-sm text-muted">{a.text}</div>
            </div>
          </Card>
        ))}
      </div>
      <div className="mb-3 mt-9 flex items-center justify-between">
        <h2 className="text-[15px] font-semibold">Popular PDF tools</h2>
        <button className="text-sm font-medium text-accent hover:underline" onClick={() => go({ name: 'tools' })}>All tools →</button>
      </div>
      <div className="grid grid-cols-4 gap-4">
        {TOOLS.map((t) => (
          <Card key={t.tool} onClick={() => go({ name: 'tool', tool: t.tool })} className="flex items-center gap-3 p-4">
            <div className="text-accent [&>svg]:size-5">{t.icon}</div>
            <span className="font-medium">{t.title}</span>
          </Card>
        ))}
      </div>
    </div>
  )
}
