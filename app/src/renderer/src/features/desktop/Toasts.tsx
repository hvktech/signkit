// Result toasts in the bottom-right corner (outside the main window).
import { useEffect, useRef, useState } from 'react'
import { BubbleVisual, DEFAULT_BUBBLE, type BubbleLook } from './dialTheme'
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
  useEffect(() => { if (!list.length) api.send('toasts:empty') }, [list.length])
  // Tell the main process how tall the stack is, so the window is exactly that big
  useEffect(() => {
    if (!list.length) return
    const report = (): void => {
      const els = [...document.querySelectorAll('.desk-toast')]
      if (!els.length) return
      const top = Math.min(...els.map((el) => el.getBoundingClientRect().top))
      api.send('toasts:size', window.innerHeight - top + 8)
    }
    const id = requestAnimationFrame(report), late = setTimeout(report, 450)
    return () => { cancelAnimationFrame(id); clearTimeout(late) }
  }, [list])
  // Registered after the listener above: the main process can now send toasts
  useEffect(() => { api.send('toasts:ready') }, [])

  const act = (t: Toast, kind: 'open' | 'folder' | 'undo' | 'copy'): void => {
    const p = t.paths ?? []
    if (!p.length) return
    if (kind === 'open') void api.invoke('quick:open', p[0])
    if (kind === 'folder') void api.invoke('shell:reveal', p[0])
    if (kind === 'copy') void api.invoke('quick:copy', p).then(() => setList((l) => l.map((x) => (x.id === t.id ? { ...x, badge: 'Copied' } : x))))
    if (kind === 'undo') { void api.invoke('quick:undo', p); remove(t.id) }
  }

  return (
    <div className="desk-toasts">
      {list.map((t) => (
        <div key={t.id} className="desk-toast">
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
                <button className="desk-chip" onClick={() => act(t, 'copy')}>Copy</button>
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
  // Press and drag to move the bubble; a short press without moving opens SignKit.
  // Dragging a file onto it opens the dial (no Shift needed).
  const [look, setLook] = useState<BubbleLook>(DEFAULT_BUBBLE)
  const [dial, setDial] = useState('sunset')
  const [hot, setHot] = useState(false)
  useEffect(() => {
    type S = { bubbleLook?: Partial<BubbleLook>; look?: { theme?: string } }
    const use = (st: S): void => { setLook({ ...DEFAULT_BUBBLE, ...(st.bubbleLook ?? {}) }); setDial(st.look?.theme ?? 'sunset') }
    void api.invoke<S>('desktop:getSettings').then(use).catch(() => {})
    return api.on('desktop:changed', (st) => use(st as S))
  }, [])
  const holding = useRef(false)
  const down = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    holding.current = true
    api.send('bubble:dragstart')
  }
  const up = (): void => {
    if (!holding.current) return
    holding.current = false
    api.send('bubble:dragend')
  }
  const move = (): void => {}
  return (
    <div className="grid h-screen w-screen place-items-center">
      <div title="Drag files here for the SignKit menu · drag to move · click to open"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}
        onDragEnter={(e) => { e.preventDefault(); setHot(true); api.send('bubble:dragenter') }}
        onDragOver={(e) => { e.preventDefault(); api.send('bubble:dragenter') }}
        onDragLeave={() => setHot(false)} onDrop={(e) => { e.preventDefault(); setHot(false) }}>
        <BubbleVisual look={look} dialTheme={dial} hot={hot} />
      </div>
    </div>
  )
}
