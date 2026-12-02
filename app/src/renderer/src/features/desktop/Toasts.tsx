// Result toasts in the bottom-right corner (outside the main window).
import { useEffect, useRef, useState } from 'react'
import { FileCheck2, TriangleAlert, X, PenLine } from 'lucide-react'

interface Toast { id: string; state: 'working' | 'done' | 'error'; title: string; sub: string; paths?: string[]; badge?: string }
const api = window.api

export function Toasts(): React.ReactElement {
  const [list, setList] = useState<Toast[]>([])
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const remove = (id: string): void => setList((l) => l.filter((t) => t.id !== id))
  const schedule = (t: Toast): void => {
    clearTimeout(timers.current.get(t.id))
    if (t.state !== 'working') timers.current.set(t.id, setTimeout(() => remove(t.id), t.state === 'error' ? 9000 : 12000))
  }

  useEffect(() => api.on('toasts:push', (raw) => {
    const t = raw as Toast
    setList((l) => {
      const i = l.findIndex((x) => x.id === t.id)
      if (i < 0) return [...l, t].slice(-4)
      const next = l.slice(); next[i] = t; return next
    })
    schedule(t)
  }), [])
  useEffect(() => { if (!list.length) { api.send('toasts:interactive', false); api.send('toasts:empty') } }, [list.length])

  const act = (t: Toast, kind: 'open' | 'folder' | 'undo'): void => {
    const p = t.paths ?? []
    if (!p.length) return
    if (kind === 'open') void api.invoke('quick:open', p[0])
    if (kind === 'folder') void api.invoke('shell:reveal', p[0])
    if (kind === 'undo') { void api.invoke('quick:undo', p); remove(t.id) }
  }

  return (
    <div className="desk-toasts">
      {list.map((t) => (
        <div key={t.id} className="desk-toast" onMouseEnter={() => api.send('toasts:interactive', true)} onMouseLeave={() => api.send('toasts:interactive', false)}>
          <div className={'desk-toast-icon ' + (t.state === 'error' ? 'err' : '')}>
            {t.state === 'working' ? <span className="desk-spin" /> : t.state === 'error' ? <TriangleAlert className="size-6" /> : t.title.startsWith('Opened') ? <PenLine className="size-6" /> : <FileCheck2 className="size-6" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-[15px] font-bold">{t.title}</span>
              {t.badge && <span className="shrink-0 rounded-full bg-[#c6e377] px-2 py-0.5 text-[11px] font-bold text-[#1b2440]">{t.badge}</span>}
            </div>
            <div className="truncate text-[12px] opacity-75" title={t.sub}>{t.sub}</div>
            {t.state === 'done' && !!t.paths?.length && (
              <div className="mt-2 flex gap-1.5">
                <button className="desk-chip" onClick={() => act(t, 'open')}>Open</button>
                <button className="desk-chip" onClick={() => act(t, 'folder')}>Show in folder</button>
                <button className="desk-chip" onClick={() => act(t, 'undo')}>Undo</button>
              </div>
            )}
          </div>
          <button className="self-start opacity-60 hover:opacity-100" aria-label="Dismiss" onClick={() => remove(t.id)}><X className="size-4" /></button>
        </div>
      ))}
    </div>
  )
}

export function Bubble(): React.ReactElement {
  return (
    <div className="desk-bubble" title="Drop files on SignKit"
      onDragEnter={(e) => { e.preventDefault(); api.send('bubble:dragenter') }}
      onDragOver={(e) => e.preventDefault()}
      onClick={() => api.send('bubble:click')}>
      <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
      </svg>
    </div>
  )
}
