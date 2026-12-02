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
  // Tell the main process where the cards are, so only they catch clicks
  useEffect(() => {
    if (!list.length) return
    const report = (): void => api.send('toasts:rects', [...document.querySelectorAll('.desk-toast')].map((el) => {
      const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }
    }))
    const id = requestAnimationFrame(report), late = setTimeout(report, 400)
    return () => { cancelAnimationFrame(id); clearTimeout(late) }
  }, [list])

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
  const start = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const [look, setLook] = useState<BubbleLook>(DEFAULT_BUBBLE)
  const [dial, setDial] = useState('sunset')
  const [hot, setHot] = useState(false)
  useEffect(() => {
    type S = { bubbleLook?: Partial<BubbleLook>; look?: { theme?: string } }
    const use = (st: S): void => { setLook({ ...DEFAULT_BUBBLE, ...(st.bubbleLook ?? {}) }); setDial(st.look?.theme ?? 'sunset') }
    void api.invoke<S>('desktop:getSettings').then(use).catch(() => {})
    return api.on('desktop:changed', (st) => use(st as S))
  }, [])
  const down = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    start.current = { x: e.screenX, y: e.screenY, moved: false }
    api.send('bubble:dragstart')
  }
  const move = (e: React.PointerEvent): void => {
    const s = start.current
    if (!s) return
    const dx = e.screenX - s.x, dy = e.screenY - s.y
    if (!s.moved && Math.hypot(dx, dy) < 4) return
    s.moved = true
    api.send('bubble:move', { dx, dy })
  }
  const up = (): void => {
    const s = start.current
    start.current = null
    if (!s) return
    api.send('bubble:dragend')
    if (!s.moved) api.send('bubble:click')
  }
  return (
    <div className="grid h-screen w-screen place-items-center">
      <div title="Drag files here for the SignKit menu · drag to move · click to open"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        onDragEnter={(e) => { e.preventDefault(); setHot(true); api.send('bubble:dragenter') }}
        onDragOver={(e) => { e.preventDefault(); api.send('bubble:dragenter') }}
        onDragLeave={() => setHot(false)} onDrop={(e) => { e.preventDefault(); setHot(false) }}>
        <BubbleVisual look={look} dialTheme={dial} hot={hot} />
      </div>
    </div>
  )
}
