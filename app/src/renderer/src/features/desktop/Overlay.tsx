// The glass radial menu shown while dragging files (Shift-drag or the floating bubble).
import { useEffect, useRef, useState } from 'react'
import { ACTIONS, enabled, kindOf, runAction, asPdf, type ActionDef, type DroppedFile, type Kind } from './actions'

const SIZE = 460, C = SIZE / 2, R_IN = 78, R_OUT = 196, GAP = 0.025
const api = window.api
let toastSeq = 0

function arc(i: number, n: number, pop = 0): string {
  const a0 = (i / n) * 2 * Math.PI - Math.PI / 2 - Math.PI / n + GAP
  const a1 = ((i + 1) / n) * 2 * Math.PI - Math.PI / 2 - Math.PI / n - GAP
  const ro = R_OUT + pop, ri = R_IN + 6
  const p = (r: number, a: number): string => `${(C + r * Math.cos(a)).toFixed(2)} ${(C + r * Math.sin(a)).toFixed(2)}`
  return `M ${p(ri, a0)} L ${p(ro, a0)} A ${ro} ${ro} 0 0 1 ${p(ro, a1)} L ${p(ri, a1)} A ${ri} ${ri} 0 0 0 ${p(ri, a0)} Z`
}
function labelPos(i: number, n: number): { x: number; y: number } {
  const a = (i / n) * 2 * Math.PI - Math.PI / 2
  const r = (R_IN + R_OUT) / 2 + 4
  return { x: C + r * Math.cos(a), y: C + r * Math.sin(a) }
}
function sliceAt(x: number, y: number, n: number): number {
  const dx = x - C, dy = y - C, d = Math.hypot(dx, dy)
  if (d < R_IN || d > R_OUT + 30) return -1
  let a = Math.atan2(dy, dx) + Math.PI / 2 + Math.PI / n
  if (a < 0) a += 2 * Math.PI
  return Math.floor((a / (2 * Math.PI)) * n) % n
}

type Toast = { id: string; state: 'working' | 'done' | 'error'; title: string; sub: string; paths?: string[]; badge?: string }
const toast = (t: Toast): void => api.send('quick:toast', t)

export function Overlay(): React.ReactElement {
  const [hover, setHover] = useState(-1)
  const [kinds, setKinds] = useState<Kind[]>([])
  const [open, setOpen] = useState(false)
  const [ask, setAsk] = useState<DroppedFile[] | null>(null) // waiting for a password (Protect)
  const [pw, setPw] = useState('')
  const dropped = useRef(false)
  const leaveTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const hide = (): void => { setOpen(false); setHover(-1); setAsk(null); setPw(''); api.send('overlay:hide') }

  useEffect(() => {
    const offs = [
      api.on('overlay:open', () => { dropped.current = false; setOpen(true); setHover(-1); setKinds([]); setAsk(null) }),
      // Shift-drag: the mouse was released; if it wasn't over us, close
      api.on('overlay:mouseup', () => setTimeout(() => { if (!dropped.current) hide() }, 350))
    ]
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') hide() }
    window.addEventListener('keydown', esc)
    return () => { offs.forEach((o) => o()); window.removeEventListener('keydown', esc) }
  }, [])

  const point = (e: React.DragEvent): { x: number; y: number } => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const onOver = (e: React.DragEvent): void => {
    e.preventDefault()
    clearTimeout(leaveTimer.current)
    if (!kinds.length && e.dataTransfer.items.length) {
      const ks = [...e.dataTransfer.items].filter((it) => it.kind === 'file' && it.type).map((it) => kindOf('', it.type))
      if (ks.length === e.dataTransfer.items.length) setKinds(ks)
    }
    const { x, y } = point(e)
    const i = sliceAt(x, y, ACTIONS.length)
    setHover(i >= 0 && enabled(ACTIONS[i], kinds) ? i : -1)
    e.dataTransfer.dropEffect = i >= 0 ? 'copy' : 'none'
  }
  const onLeave = (): void => {
    clearTimeout(leaveTimer.current)
    leaveTimer.current = setTimeout(() => { if (!dropped.current && !ask) hide() }, 700)
  }

  const run = async (a: ActionDef, files: DroppedFile[], password?: string): Promise<void> => {
    const id = `t${++toastSeq}`
    const verb = a.id === 'esign' ? 'Preparing for e-sign' : `${a.hint}`
    toast({ id, state: 'working', title: `${verb}…`, sub: files.map((f) => f.name).join(', ') })
    try {
      if (a.id === 'esign') {
        const f = files[0]
        const data = await asPdf(f)
        api.send('quick:esign', { name: f.name.replace(/\.[^.]+$/, '') + '.pdf', data })
        toast({ id, state: 'done', title: 'Opened in SignKit', sub: `${f.name} is ready to add signers` })
        return
      }
      const r = await runAction(a.id, files, (sub) => toast({ id, state: 'working', title: `${verb}…`, sub }), password)
      toast({ id, state: 'done', ...r })
    } catch (err) {
      toast({ id, state: 'error', title: `${a.label.charAt(0) + a.label.slice(1).toLowerCase()} failed`, sub: err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err) })
    }
  }

  const onDrop = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault()
    dropped.current = true
    const { x, y } = point(e)
    const i = sliceAt(x, y, ACTIONS.length)
    const list = [...e.dataTransfer.files]
    if (i < 0 || !list.length) { hide(); return }
    const files: DroppedFile[] = []
    for (const f of list) {
      const path = api.pathForFile(f)
      if (!path) continue
      files.push({ path, name: f.name, kind: kindOf(f.name, f.type), data: new Uint8Array(await f.arrayBuffer()) })
    }
    const a = ACTIONS[i]
    if (!files.length) { hide(); return }
    if (!enabled(a, files.map((f) => f.kind))) {
      toast({ id: `t${++toastSeq}`, state: 'error', title: `Can’t ${a.hint.toLowerCase()}`, sub: a.min && files.length < a.min ? `Drop at least ${a.min} PDFs together.` : `This works with ${a.accepts.join(', ')} files.` })
      hide(); return
    }
    if (a.id === 'protect') { setAsk(files); api.send('overlay:focus'); return }
    hide()
    void run(a, files)
  }

  const submitPw = (): void => {
    if (!ask || pw.length < 1) return
    const files = ask, p = pw
    hide()
    void run(ACTIONS.find((a) => a.id === 'protect')!, files, p)
  }

  const n = ACTIONS.length
  const cur = hover >= 0 ? ACTIONS[hover] : null
  return (
    <div className="desk-radial" onDragOver={onOver} onDragEnter={onOver} onDragLeave={onLeave} onDrop={(e) => void onDrop(e)}
      style={{ width: SIZE, height: SIZE, opacity: open ? 1 : 0, transform: open ? 'scale(1)' : 'scale(.85)' }}>
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <defs>
          <linearGradient id="glass" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity=".96" />
            <stop offset="1" stopColor="#eef0f6" stopOpacity=".9" />
          </linearGradient>
          <linearGradient id="hot" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ff8a5c" />
            <stop offset="1" stopColor="#f2557a" />
          </linearGradient>
          <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="6" stdDeviation="8" floodColor="#1b2440" floodOpacity=".22" />
          </filter>
        </defs>
        {ACTIONS.map((a, i) => {
          const on = i === hover, ok = enabled(a, kinds), lp = labelPos(i, n)
          return (
            <g key={a.id} filter="url(#soft)" style={{ opacity: ok ? 1 : 0.4, transition: 'opacity .15s' }}>
              <path d={arc(i, n, on ? 14 : 0)} fill={on ? 'url(#hot)' : 'url(#glass)'} stroke="#ffffff" strokeOpacity=".9" strokeWidth="1.5"
                style={{ transition: 'd .15s ease-out' }} />
              <text x={lp.x} y={lp.y + 4} textAnchor="middle" fontSize={a.label.length > 6 ? 11 : 13} fontWeight={800} letterSpacing=".04em"
                fill={on ? '#ffffff' : '#1b2440'} fontFamily="Inter Variable, Inter, system-ui">{a.label}</text>
            </g>
          )
        })}
        <circle cx={C} cy={C} r={R_IN - 2} fill="url(#glass)" filter="url(#soft)" stroke="#ffffff" strokeWidth="2" />
      </svg>
      <div className="desk-center" style={{ width: (R_IN - 6) * 2, height: (R_IN - 6) * 2 }}>
        {ask ? (
          <form onSubmit={(e) => { e.preventDefault(); submitPw() }} className="flex flex-col items-center gap-1.5">
            <span className="text-[11px] font-bold text-[#1b2440]">Password</span>
            <input autoFocus type="password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password for the PDF"
              className="w-[110px] rounded-full border border-[#1b2440]/15 bg-white px-2.5 py-1 text-center text-[12px] text-[#1b2440] outline-none focus:border-[#f2557a]" />
            <button className="rounded-full bg-[#1b2440] px-3 py-0.5 text-[11px] font-bold text-white">Lock</button>
          </form>
        ) : cur ? (
          <><span className="text-[17px] font-extrabold text-[#1b2440]">{cur.label.charAt(0) + cur.label.slice(1).toLowerCase()}</span>
            <span className="px-2 text-center text-[11px] leading-tight text-[#1b2440]/60">{cur.hint}</span></>
        ) : (
          <><span className="text-[15px] font-extrabold text-[#f2557a]">SignKit</span>
            <span className="px-3 text-center text-[11px] leading-tight text-[#1b2440]/60">Drop on a slice</span></>
        )}
      </div>
    </div>
  )
}
