import { useMemo, useState } from 'react'
import { Search, Wrench } from 'lucide-react'
import { Button, Card, Empty, Input, PageHeader } from '@/components/ui'
import { useNav } from '@/lib/nav'
import { GROUPS, TOOLS, type Group } from './registry'

const TINT: Record<Group, { icon: string; card: string; dot: string }> = {
  Organize: { icon: 'bg-grad-peach', card: 'bg-[linear-gradient(160deg,rgba(255,216,176,.38),transparent_55%)]', dot: 'bg-peach' },
  Optimize: { icon: 'bg-grad-lime', card: 'bg-[linear-gradient(160deg,rgba(198,227,119,.32),transparent_55%)]', dot: 'bg-lime' },
  Convert: { icon: 'bg-grad-sky', card: 'bg-[linear-gradient(160deg,rgba(126,200,242,.32),transparent_55%)]', dot: 'bg-sky' },
  Security: { icon: 'bg-grad-lavender', card: 'bg-[linear-gradient(160deg,rgba(201,195,242,.38),transparent_55%)]', dot: 'bg-lavender' },
  Edit: { icon: 'bg-grad-mint', card: 'bg-[linear-gradient(160deg,rgba(124,203,209,.32),transparent_55%)]', dot: 'bg-mint' },
  Image: { icon: 'bg-grad-peach', card: 'bg-[linear-gradient(160deg,rgba(255,190,200,.34),transparent_55%)]', dot: 'bg-peach' },
  Music: { icon: 'bg-grad-lavender', card: 'bg-[linear-gradient(160deg,rgba(201,195,242,.38),transparent_55%)]', dot: 'bg-lavender' },
  Video: { icon: 'bg-grad-sky', card: 'bg-[linear-gradient(160deg,rgba(126,200,242,.32),transparent_55%)]', dot: 'bg-sky' }
}
import { ToolLayout } from './components'

export function ToolsPage() {
  const go = useNav((s) => s.go)
  const [q, setQ] = useState('')
  const list = useMemo(() => {
    const s = q.trim().toLowerCase()
    return s ? TOOLS.filter((t) => `${t.title} ${t.desc} ${t.group}`.toLowerCase().includes(s)) : TOOLS
  }, [q])
  return (
    <div className="mx-auto w-full max-w-[1180px]">
      <PageHeader
        title="Tools"
        subtitle="PDF, image, music and video tools. Everything runs on this computer. Your files never leave it."
        actions={
          <div className="relative w-72">
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tools…" className="h-12 border-line bg-panel pr-11 shadow-card" aria-label="Search tools" />
            <Search className="pointer-events-none absolute right-4 top-1/2 size-5 -translate-y-1/2 text-orange" />
          </div>
        }
      />
      {!list.length && <Empty icon={<Search className="size-6" />} title="No tools found" text={`Nothing matches "${q}".`} />}
      <div className="flex flex-col gap-8">
        {GROUPS.map((g) => {
          const items = list.filter((t) => t.group === g)
          if (!items.length) return null
          return (
            <section key={g}>
              <h2 className="mb-3 flex items-center gap-2 text-[15px] font-extrabold tracking-tight"><span className={`size-2.5 rounded-full ${TINT[g].dot}`} />{g}<span className="text-xs font-semibold text-faint">{items.length}</span></h2>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
                {items.map((t) => (
                  <Card key={t.key} onClick={() => go({ name: 'tool', tool: t.key })} className={`group flex items-start gap-3.5 p-5 ${TINT[g].card}`}>
                    <div
                      role="link"
                      tabIndex={0}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go({ name: 'tool', tool: t.key }) } }}
                      aria-label={t.title}
                      className={`flex size-12 shrink-0 items-center justify-center rounded-[16px] text-[#1b2440] shadow-card ${TINT[g].icon}`}
                    >
                      {t.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[15px] font-bold group-hover:text-accent">{t.title}</div>
                      <p className="mt-0.5 text-[13px] leading-snug text-muted">{t.desc}</p>
                    </div>
                  </Card>
                ))}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}

export function ToolPage({ tool }: { tool: string }) {
  const go = useNav((s) => s.go)
  const def = TOOLS.find((t) => t.key === tool)
  if (!def)
    return (
      <div className="mx-auto w-full max-w-[1180px]">
        <Empty icon={<Wrench className="size-6" />} title="Tool not found" text={`There is no tool called "${tool}".`}
          action={<Button onClick={() => go({ name: 'tools' })}>All tools</Button>} />
      </div>
    )
  const C = def.Component
  return (
    <ToolLayout title={def.title} subtitle={def.desc}>
      {/* key resets all tool state when switching tools */}
      <C key={def.key} />
    </ToolLayout>
  )
}
