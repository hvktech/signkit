// The glass radial menu shown while dragging files (Shift-drag or the floating bubble).
// Inner ring: the chosen actions. Hovering a slice with choices opens a second ring (quality, DPI, size…).
// The centre repeats the last action used.
import { useEffect, useRef, useState } from 'react'
import { DEFAULT_LOOK, caseLabel, themeById, type DialLook } from './dialTheme'
import { DEFAULT_SLICES, actionById, enabled, kindOf, runAction, asPdf, optionsOf, hintOf, type ActionDef, type ActionId, type DroppedFile, type Kind } from './actions'

export const RADIAL_SIZE = 600
const SIZE = RADIAL_SIZE, C = SIZE / 2, R_IN = 78, R_OUT = 196, GAP = 0.022
const S_IN = R_OUT + 10, S_OUT = R_OUT + 82 // second ring
const api = window.api
let toastSeq = 0

const pt = (r: number, a: number): string => `${(C + r * Math.cos(a)).toFixed(2)} ${(C + r * Math.sin(a)).toFixed(2)}`
function sector(ri: number, ro: number, a0: number, a1: number): string {
  const big = a1 - a0 > Math.PI ? 1 : 0
  return `M ${pt(ri, a0)} L ${pt(ro, a0)} A ${ro} ${ro} 0 ${big} 1 ${pt(ro, a1)} L ${pt(ri, a1)} A ${ri} ${ri} 0 ${big} 0 ${pt(ri, a0)} Z`
}
/** Start/end angle of slice i of n (slice 0 at the top). */
const span = (i: number, n: number): [number, number] => {
  const w = (2 * Math.PI) / n, mid = i * w - Math.PI / 2
  return [mid - w / 2, mid + w / 2]
}
/** Second-ring angles for k options centred on slice i. */
function subSpan(i: number, n: number, j: number, k: number): [number, number] {
  const w = Math.min(0.42, Math.max((2 * Math.PI) / n / k + 0.06, 0.3))
  const mid = i * ((2 * Math.PI) / n) - Math.PI / 2
  const start = mid - (w * k) / 2
  return [start + j * w, start + (j + 1) * w]
}
const norm = (a: number): number => { let x = a % (2 * Math.PI); if (x < -Math.PI) x += 2 * Math.PI; if (x > Math.PI) x -= 2 * Math.PI; return x }
const within = (a: number, [a0, a1]: [number, number]): boolean => {
  const mid = (a0 + a1) / 2, half = (a1 - a0) / 2
  return Math.abs(norm(a - mid)) <= half
}
const titleCase = (s: string): string => s.charAt(0) + s.slice(1).toLowerCase()

type Toast = { id: string; state: 'working' | 'done' | 'error'; title: string; sub: string; paths?: string[]; badge?: string }
const toast = (t: Toast): void => api.send('quick:toast', t)
interface Last { action: ActionId; option?: string }
interface Hit { slice: number; option: number } // option -1 = the slice itself; slice -2 = centre (repeat last)

export function Overlay(): React.ReactElement {
  const [allSlices, setSlices] = useState<ActionDef[]>(DEFAULT_SLICES.map((id) => actionById(id)!))
  const [last, setLast] = useState<Last | null>(null)
  const [look, setLook] = useState<DialLook>(DEFAULT_LOOK)
  const [hit, setHit] = useState<Hit>({ slice: -1, option: -1 })
  const [expanded, setExpanded] = useState(-1)
  const [kinds, setKinds] = useState<Kind[]>([])
  const [open, setOpen] = useState(false)
  const [ask, setAsk] = useState<DroppedFile[] | null>(null) // waiting for a password (Protect)
  const [pw, setPw] = useState('')
  const dropped = useRef(false)
  const leaveTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const dwell = useRef<{ slice: number; since: number }>({ slice: -1, since: 0 })

  const hide = (): void => { setOpen(false); setHit({ slice: -1, option: -1 }); setExpanded(-1); setAsk(null); setPw(''); api.send('overlay:hide') }

  useEffect(() => {
    const load = (): void => {
      api.invoke<{ slices?: ActionId[]; last?: Last | null; look?: Partial<DialLook> }>('desktop:getSettings').then((s) => {
        setLook({ ...DEFAULT_LOOK, ...(s.look ?? {}) })
        const list = (s.slices?.length ? s.slices : DEFAULT_SLICES).map((id) => actionById(id)).filter(Boolean) as ActionDef[]
        setSlices(list)
        setLast(s.last ?? null)
      }).catch(() => {})
    }
    load()
    const offs = [
      api.on('overlay:open', () => {
        load(); dropped.current = false; setOpen(true); setHit({ slice: -1, option: -1 }); setExpanded(-1); setKinds([]); setAsk(null)
        // Close by itself if no drag comes over it (e.g. the file was let go elsewhere)
        clearTimeout(leaveTimer.current); leaveTimer.current = setTimeout(() => { if (!dropped.current) hide() }, 4500)
      }),
      // Shift-drag: the mouse was released; if it wasn't over us, close
      api.on('overlay:mouseup', () => setTimeout(() => { if (!dropped.current) hide() }, 350))
    ]
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') hide() }
    window.addEventListener('keydown', esc)
    return () => { offs.forEach((o) => o()); window.removeEventListener('keydown', esc) }
  }, [])

  // Once we know what is being dragged, show only the slices that work for it
  const fitting = kinds.length ? allSlices.filter((a) => enabled(a, kinds)) : allSlices
  const slices = fitting.length ? fitting : allSlices
  const opts = (a: ActionDef): ReturnType<typeof optionsOf> => optionsOf(a, kinds)
  const n = slices.length
  const hitTest = (x: number, y: number, exp: number): Hit => {
    const dx = x - C, dy = y - C, d = Math.hypot(dx, dy), a = Math.atan2(dy, dx)
    if (d < R_IN) return { slice: last ? -2 : -1, option: -1 }
    if (exp >= 0 && d >= S_IN - 6 && d <= S_OUT + 20) {
      const os = opts(slices[exp]) ?? []
      for (let j = 0; j < os.length; j++) if (within(a, subSpan(exp, n, j, os.length))) return { slice: exp, option: j }
    }
    if (d > R_OUT + 24) return { slice: -1, option: -1 }
    for (let i = 0; i < n; i++) if (within(a, span(i, n))) return { slice: i, option: -1 }
    return { slice: -1, option: -1 }
  }

  const point = (e: React.DragEvent): { x: number; y: number } => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    return { x: (e.clientX - r.left) / look.scale, y: (e.clientY - r.top) / look.scale }
  }
  const onOver = (e: React.DragEvent): void => {
    e.preventDefault()
    clearTimeout(leaveTimer.current)
    if (!kinds.length && e.dataTransfer.items.length) {
      const ks = [...e.dataTransfer.items].filter((it) => it.kind === 'file' && it.type).map((it) => kindOf('', it.type))
      if (ks.length === e.dataTransfer.items.length) setKinds(ks)
    }
    const { x, y } = point(e)
    let h = hitTest(x, y, expanded)
    if (h.slice >= 0 && !enabled(slices[h.slice], kinds)) h = { slice: -1, option: -1 }
    // open the second ring after a short dwell on a slice that has choices
    const now = performance.now()
    if (h.slice >= 0 && h.option < 0) {
      if (dwell.current.slice !== h.slice) dwell.current = { slice: h.slice, since: now }
      else if (now - dwell.current.since > 280 && opts(slices[h.slice]) && expanded !== h.slice) setExpanded(h.slice)
    }
    if (h.slice !== hit.slice || h.option !== hit.option) setHit(h)
    e.dataTransfer.dropEffect = h.slice === -1 ? 'none' : 'copy'
  }
  const onLeave = (): void => {
    clearTimeout(leaveTimer.current)
    leaveTimer.current = setTimeout(() => { if (!dropped.current && !ask) hide() }, 700)
  }

  const run = async (a: ActionDef, files: DroppedFile[], option?: string, password?: string): Promise<void> => {
    const id = `t${++toastSeq}`
    const fk = files.map((f) => f.kind), os = optionsOf(a, fk)
    const optLabel = os?.find((o) => o.id === option)
    const verb = a.id === 'esign' ? 'Preparing for e-sign' : a.id === 'sign' ? 'Opening to sign' : `${hintOf(a, fk)}${optLabel && option !== os?.[0]?.id ? ` · ${optLabel.hint}` : ''}`
    toast({ id, state: 'working', title: `${verb}…`, sub: files.map((f) => f.name).join(', ') })
    try {
      if (a.id === 'esign' || a.id === 'sign') {
        const f = files[0]
        const data = await asPdf(f)
        api.send('quick:handoff', { route: a.id === 'esign' ? 'envelope-new' : 'self-sign', name: f.name.replace(/\.[^.]+$/, '') + '.pdf', data })
        toast({ id, state: 'done', title: 'Opened in SignKit', sub: a.id === 'esign' ? `${f.name} is ready to add signers` : `${f.name} is ready to sign` })
        return
      }
      const r = await runAction(a.id, files, (sub) => toast({ id, state: 'working', title: `${verb}…`, sub }), password, option)
      toast({ id, state: 'done', ...r })
      api.send('quick:history', { title: r.title, sub: r.sub, paths: r.paths })
    } catch (err) {
      toast({ id, state: 'error', title: `${titleCase(a.label)} failed`, sub: err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err) })
    }
  }

  const onDrop = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault()
    dropped.current = true
    const { x, y } = point(e)
    const h = hitTest(x, y, expanded)
    const list = [...e.dataTransfer.files]
    if (h.slice === -1 || !list.length) { hide(); return }
    const files: DroppedFile[] = []
    for (const f of list) {
      const path = api.pathForFile(f)
      if (!path) continue
      files.push({ path, name: f.name, kind: kindOf(f.name, f.type), data: new Uint8Array(await f.arrayBuffer()) })
    }
    if (!files.length) { hide(); return }
    const a = h.slice === -2 ? actionById(last!.action)! : slices[h.slice]
    const fk = files.map((f) => f.kind), real = optionsOf(a, fk)
    const shownId = h.option >= 0 ? opts(a)?.[h.option]?.id : undefined
    const option = h.slice === -2 ? last!.option
      : shownId && real?.some((o) => o.id === shownId) ? shownId
      : h.option >= 0 ? (real?.[h.option] ?? real?.[0])?.id : real?.[0]?.id
    if (!enabled(a, files.map((f) => f.kind))) {
      toast({ id: `t${++toastSeq}`, state: 'error', title: `Can’t ${hintOf(a, kinds).toLowerCase()}`, sub: a.min && files.length < a.min ? `Drop at least ${a.min} PDFs together.` : `This works with ${a.accepts.join(', ')} files.` })
      hide(); return
    }
    api.send('quick:last', { action: a.id, option })
    if (a.id === 'protect') { setAsk(files); api.send('overlay:focus'); return }
    hide()
    void run(a, files, option)
  }

  const submitPw = (): void => {
    if (!ask || pw.length < 1) return
    const files = ask, p = pw
    hide()
    void run(actionById('protect')!, files, undefined, p)
  }

  const T = themeById(look.theme)
  const cur = hit.slice >= 0 ? slices[hit.slice] : null
  const curOpt = cur && hit.option >= 0 ? opts(cur)?.[hit.option] ?? null : null
  const lastDef = last ? actionById(last.action) : null
  const lastOpt = lastDef ? [...(lastDef.options ?? []), ...Object.values(lastDef.optionsFor ?? {}).flat()].find((o) => o?.id === last?.option) : undefined
  const exp = expanded >= 0 ? slices[expanded] : null
  // Tell the main process the dial is listening (registered after the effects above)
  useEffect(() => { api.send('overlay:ready') }, [])
  return (
    <div className="desk-radial" onDragOver={onOver} onDragEnter={onOver} onDragLeave={onLeave} onDrop={(e) => void onDrop(e)}
      style={{ width: SIZE * look.scale, height: SIZE * look.scale, opacity: open ? 1 : 0, transform: open ? 'scale(1)' : 'scale(.85)' }}>
      <div style={{ width: SIZE, height: SIZE, position: 'relative', transform: `scale(${look.scale})`, transformOrigin: '0 0' }}>
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <defs>
          <linearGradient id="glass" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={T.glass[0]} stopOpacity={look.opacity} />
            <stop offset="1" stopColor={T.glass[1]} stopOpacity={look.opacity - 0.06} />
          </linearGradient>
          <linearGradient id="hot" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={T.hot[0]} />
            <stop offset="1" stopColor={T.hot[1]} />
          </linearGradient>
          <linearGradient id="sub" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={T.sub[0]} stopOpacity={Math.min(1, look.opacity + 0.01)} />
            <stop offset="1" stopColor={T.sub[1]} stopOpacity={look.opacity} />
          </linearGradient>
          <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="0" dy="6" stdDeviation="8" floodColor="#1b2440" floodOpacity=".22" />
          </filter>
        </defs>
        {slices.map((a, i) => {
          const on = i === hit.slice && hit.option < 0, ok = enabled(a, kinds)
          const [a0, a1] = span(i, n)
          const mid = (a0 + a1) / 2, r = (R_IN + R_OUT) / 2 + 4
          return (
            <g key={a.id} filter="url(#soft)" style={{ opacity: ok ? 1 : 0.4, transition: 'opacity .15s' }}>
              <path d={sector(R_IN + 6, R_OUT + (on ? 12 : 0), a0 + GAP, a1 - GAP)} fill={on || i === expanded ? 'url(#hot)' : 'url(#glass)'} stroke={T.stroke} strokeOpacity=".9" strokeWidth="1.5" />
              <text x={C + r * Math.cos(mid)} y={C + r * Math.sin(mid) + 4} textAnchor="middle" fontSize={a.label.length > 6 ? 11 : 13} fontWeight={800} letterSpacing=".04em"
                fill={on || i === expanded ? T.hotText : T.text} fontFamily="Inter Variable, Inter, system-ui">{caseLabel(a.label, look)}</text>
              {opts(a) && <circle cx={C + (R_OUT - 12) * Math.cos(mid)} cy={C + (R_OUT - 12) * Math.sin(mid)} r="2.5" fill={on || i === expanded ? T.hotText : T.brand} />}
            </g>
          )
        })}
        {(exp ? opts(exp) : undefined)?.map((o, j, all) => {
          const [a0, a1] = subSpan(expanded, n, j, all.length)
          const on = hit.slice === expanded && hit.option === j
          const mid = (a0 + a1) / 2, r = (S_IN + S_OUT) / 2
          return (
            <g key={o.id} filter="url(#soft)" className="desk-sub">
              <path d={sector(S_IN, S_OUT + (on ? 8 : 0), a0 + 0.012, a1 - 0.012)} fill={on ? 'url(#hot)' : 'url(#sub)'} stroke={T.stroke} strokeWidth="1.5" />
              <text x={C + r * Math.cos(mid)} y={C + r * Math.sin(mid) + 4} textAnchor="middle" fontSize={o.label.length > 6 ? 10 : 12} fontWeight={800}
                fill={on ? T.hotText : T.subText} fontFamily="Inter Variable, Inter, system-ui">{caseLabel(o.label, look)}</text>
            </g>
          )
        })}
        <circle cx={C} cy={C} r={R_IN - 2} fill={hit.slice === -2 ? 'url(#hot)' : 'url(#glass)'} filter="url(#soft)" stroke={T.stroke} strokeWidth="2" />
      </svg>
      <div className="desk-center" style={{ width: (R_IN - 6) * 2, height: (R_IN - 6) * 2, ['--dt' as string]: T.text, ['--dm' as string]: T.muted, ['--db' as string]: T.brand, ['--dh' as string]: T.hotText }}>
        {ask ? (
          <form onSubmit={(e) => { e.preventDefault(); submitPw() }} className="flex flex-col items-center gap-1.5">
            <span className="text-[11px] font-bold text-[var(--dt)]">Password</span>
            <input autoFocus type="password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="Password for the PDF"
              className="w-[110px] rounded-full border border-[#1b2440]/15 bg-white px-2.5 py-1 text-center text-[12px] text-[var(--dt)] outline-none focus:border-[#f2557a]" />
            <button className="rounded-full bg-[#1b2440] px-3 py-0.5 text-[11px] font-bold text-white">Lock</button>
          </form>
        ) : curOpt ? (
          <><span className="text-[15px] font-extrabold text-[var(--dt)]">{curOpt.label}</span>
            {look.hints && <span className="px-2 text-center text-[10.5px] leading-tight text-[var(--dm)]">{curOpt.hint}</span>}</>
        ) : cur ? (
          <><span className="text-[16px] font-extrabold text-[var(--dt)]">{titleCase(cur.label)}</span>
            <span className="px-2 text-center text-[10.5px] leading-tight text-[var(--dm)]">{look.hints ? (opts(cur) ? `${opts(cur)![0].hint} · hold for more` : hintOf(cur, kinds)) : ''}</span></>
        ) : hit.slice === -2 && lastDef ? (
          <><span className="text-[11px] font-bold text-[var(--dh)]">Repeat</span>
            <span className="text-[15px] font-extrabold text-[var(--dh)]">{titleCase(lastDef.label)}</span>
            {lastOpt && <span className="text-[10.5px] text-[var(--dh)]">{lastOpt.label}</span>}</>
        ) : (
          <><span className="text-[15px] font-extrabold text-[var(--db)]">SignKit</span>
            <span className="px-3 text-center text-[10.5px] leading-tight text-[var(--dm)]">{lastDef ? `Centre: repeat ${titleCase(lastDef.label)}` : 'Drop on a slice'}</span></>
        )}
      </div>
      </div>
    </div>
  )
}
