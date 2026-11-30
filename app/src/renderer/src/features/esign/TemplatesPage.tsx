import { useEffect, useState } from 'react'
import { LayoutTemplate, Plus, Trash2, ArrowRight, Users } from 'lucide-react'
import type { Envelope } from '@shared/types'
import { Button, Card, Empty, Modal, PageHeader, toast } from '@/components/ui'
import { useNav } from '@/lib/nav'
import { RecipientDot } from './Fields'
import { fmtDate, invoke } from './lib'

export default function TemplatesPage() {
  const { go } = useNav()
  const [list, setList] = useState<Envelope[] | null>(null)
  const [del, setDel] = useState<Envelope | null>(null)
  const load = (): void => { invoke<Envelope[]>('listTemplates').then(setList).catch((e) => { toast.error(e); setList([]) }) }
  useEffect(load, [])

  return (
    <div className="mx-auto max-w-[1180px]">
      <PageHeader title="Templates" subtitle="Reuse documents you send often, with fields already placed."
        actions={<>
          <Button icon={<Users className="size-4" />} onClick={() => go({ name: 'bulk-send' })}>Bulk send</Button>
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => go({ name: 'envelope-new' })}>New envelope</Button>
        </>} />
      {list && !list.length ? (
        <Empty icon={<LayoutTemplate className="size-8" />} title="No templates yet"
          text="While preparing an envelope, choose “Save as template” on the last step." />
      ) : (
        <div className="grid grid-cols-3 gap-4">
          {(list ?? []).map((t) => (
            <Card key={t.id} className="flex flex-col p-5">
              <div className="mb-3 grid size-10 place-items-center rounded-lg bg-accent-soft text-accent"><LayoutTemplate className="size-5" /></div>
              <div className="truncate font-medium">{t.title}</div>
              <div className="mt-0.5 text-xs text-muted">{t.pageCount} pages · {t.fields.length} fields · {fmtDate(t.updatedAt)}</div>
              <div className="mt-3 flex flex-col gap-1">
                {t.recipients.map((r) => (
                  <div key={r.id} className="flex items-center gap-2 text-[13px] text-muted"><RecipientDot r={r} size={8} />{r.name}</div>
                ))}
              </div>
              <div className="mt-4 flex gap-2 pt-1">
                <Button variant="primary" size="sm" className="flex-1" onClick={() => go({ name: 'envelope-new', templateId: t.id })}>Use <ArrowRight className="size-4" /></Button>
                <Button size="sm" icon={<Users className="size-4" />} onClick={() => go({ name: 'bulk-send', templateId: t.id })}>Bulk send</Button>
                <Button variant="ghost" size="sm" onClick={() => setDel(t)} aria-label="Delete template"><Trash2 className="size-4" /></Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      <Modal open={!!del} onClose={() => setDel(null)} title="Delete template"
        footer={<><Button variant="ghost" onClick={() => setDel(null)}>Cancel</Button>
          <Button variant="danger" onClick={async () => { try { await invoke('deleteTemplate', del!.id); setDel(null); load() } catch (e) { toast.error(e) } }}>Delete</Button></>}>
        <p className="text-sm text-muted">Delete “{del?.title}”? Envelopes already sent are not affected.</p>
      </Modal>
    </div>
  )
}
