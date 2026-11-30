import { useMemo, useState } from 'react'
import { Search, Wrench } from 'lucide-react'
import { Button, Card, Empty, Input, PageHeader } from '@/components/ui'
import { useNav } from '@/lib/nav'
import { GROUPS, TOOLS } from './registry'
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
        title="PDF Tools"
        subtitle="Everything runs on this computer. Your files never leave it."
        actions={
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tools" className="pl-8" aria-label="Search tools" />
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
              <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-faint">{g}</h2>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
                {items.map((t) => (
                  <Card key={t.key} onClick={() => go({ name: 'tool', tool: t.key })} className="group flex items-start gap-3 p-4">
                    <div
                      role="link"
                      tabIndex={0}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go({ name: 'tool', tool: t.key }) } }}
                      aria-label={t.title}
                      className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent"
                    >
                      {t.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold group-hover:text-accent">{t.title}</div>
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
