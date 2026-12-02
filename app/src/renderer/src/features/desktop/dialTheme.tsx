// Looks for the desktop radial ("dial"): colour themes plus size, glass and label options.
export interface DialTheme {
  id: string; name: string
  glass: [string, string]   // slice gradient top → bottom
  hot: [string, string]     // highlighted slice
  sub: [string, string]     // second ring
  text: string; subText: string; hotText: string; muted: string; brand: string; stroke: string
}
export const DIAL_THEMES: DialTheme[] = [
  { id: 'sunset', name: 'Sunset', glass: ['#ffffff', '#eef0f6'], hot: ['#ff8a5c', '#f2557a'], sub: ['#fff4ef', '#ffe3ea'], text: '#1b2440', subText: '#b23a5e', hotText: '#ffffff', muted: '#1b244099', brand: '#f2557a', stroke: '#ffffff' },
  { id: 'ocean', name: 'Ocean', glass: ['#ffffff', '#eaf4fb'], hot: ['#38bdf8', '#4f46e5'], sub: ['#eff8ff', '#e0e9ff'], text: '#0f2340', subText: '#3047b8', hotText: '#ffffff', muted: '#0f234099', brand: '#2f6fe4', stroke: '#ffffff' },
  { id: 'lime', name: 'Lime', glass: ['#ffffff', '#f1f6e6'], hot: ['#c6e377', '#4fb06d'], sub: ['#f6fbe9', '#e6f4d3'], text: '#1b2b1f', subText: '#2f7a45', hotText: '#16301d', muted: '#1b2b1f99', brand: '#3f9a5b', stroke: '#ffffff' },
  { id: 'lavender', name: 'Lavender', glass: ['#ffffff', '#f2effc'], hot: ['#c4a7ff', '#7c5cf2'], sub: ['#f6f2ff', '#ece5ff'], text: '#231a40', subText: '#6342d6', hotText: '#ffffff', muted: '#231a4099', brand: '#7c5cf2', stroke: '#ffffff' },
  { id: 'midnight', name: 'Midnight', glass: ['#1d2333', '#121722'], hot: ['#ff8a5c', '#f2557a'], sub: ['#262d40', '#1a2030'], text: '#e9ecf5', subText: '#ff9db6', hotText: '#ffffff', muted: '#e9ecf599', brand: '#ff8a5c', stroke: '#3a4258' },
  { id: 'mono', name: 'Mono', glass: ['#fafafa', '#ececec'], hot: ['#2b2b2b', '#111111'], sub: ['#f4f4f4', '#e6e6e6'], text: '#141414', subText: '#444444', hotText: '#ffffff', muted: '#14141499', brand: '#141414', stroke: '#ffffff' }
]
export interface DialLook { theme: string; scale: number; opacity: number; hints: boolean; labels: 'upper' | 'title' }
export const DEFAULT_LOOK: DialLook = { theme: 'sunset', scale: 1, opacity: 0.96, hints: true, labels: 'upper' }
export const themeById = (id?: string): DialTheme => DIAL_THEMES.find((t) => t.id === id) ?? DIAL_THEMES[0]
export const caseLabel = (s: string, look: DialLook): string =>
  look.labels === 'title' && !/^[A-Z0-9]{2,4}$/.test(s) ? s.charAt(0) + s.slice(1).toLowerCase() : s

/** Small static dial for the Settings preview and theme swatches. */
export function DialPreview({ look, size = 180, labels }: { look: DialLook; size?: number; labels?: string[] }): React.ReactElement {
  const t = themeById(look.theme), n = 8, c = size / 2, ro = size * 0.47, ri = size * 0.2, gap = 0.04
  const names = labels ?? ['E-SIGN', 'SIGN', 'PDF', 'PNG', 'JPG', 'RESIZE', 'MERGE', 'OCR']
  const pt = (r: number, a: number): string => `${c + r * Math.cos(a)} ${c + r * Math.sin(a)}`
  const uid = `p${look.theme}${size}`
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ opacity: look.opacity + 0.04 }}>
      <defs>
        <linearGradient id={`${uid}g`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={t.glass[0]} /><stop offset="1" stopColor={t.glass[1]} /></linearGradient>
        <linearGradient id={`${uid}h`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={t.hot[0]} /><stop offset="1" stopColor={t.hot[1]} /></linearGradient>
      </defs>
      {names.map((nm, i) => {
        const w = (2 * Math.PI) / n, mid = i * w - Math.PI / 2, a0 = mid - w / 2 + gap, a1 = mid + w / 2 - gap
        const hot = i === 1, rr = ro + (hot ? size * 0.03 : 0), lr = (ri + ro) / 2
        return (
          <g key={nm}>
            <path d={`M ${pt(ri, a0)} L ${pt(rr, a0)} A ${rr} ${rr} 0 0 1 ${pt(rr, a1)} L ${pt(ri, a1)} A ${ri} ${ri} 0 0 0 ${pt(ri, a0)} Z`}
              fill={`url(#${uid}${hot ? 'h' : 'g'})`} stroke={t.stroke} strokeWidth="1" />
            {size >= 140 && <text x={c + lr * Math.cos(mid)} y={c + lr * Math.sin(mid) + 3} textAnchor="middle" fontSize={size * 0.045} fontWeight={800}
              fill={hot ? t.hotText : t.text} fontFamily="Inter Variable, Inter, system-ui">{caseLabel(nm, look)}</text>}
          </g>
        )
      })}
      <circle cx={c} cy={c} r={ri - 3} fill={`url(#${uid}g)`} stroke={t.stroke} strokeWidth="1.5" />
      {size >= 140 && <text x={c} y={c + 4} textAnchor="middle" fontSize={size * 0.07} fontWeight={800} fill={t.brand} fontFamily="Inter Variable, Inter, system-ui">SignKit</text>}
    </svg>
  )
}

// ---------------- Floating bubble ----------------
export interface BubbleLook { style: 'orb' | 'glass' | 'ring' | 'minimal'; theme: string; size: number; animate: boolean }
export const DEFAULT_BUBBLE: BubbleLook = { style: 'orb', theme: 'dial', size: 1, animate: true }
export const BUBBLE_STYLES: { id: BubbleLook['style']; name: string }[] = [
  { id: 'orb', name: 'Glow orb' }, { id: 'glass', name: 'Glass' }, { id: 'ring', name: 'Neon ring' }, { id: 'minimal', name: 'Minimal' }
]

/** The bubble itself: a drop-into-tray mark with a sparkle, in the chosen style and colours. */
export function BubbleVisual({ look, dialTheme, hot = false, px = 64 }: { look: BubbleLook; dialTheme?: string; hot?: boolean; px?: number }): React.ReactElement {
  const t = themeById(look.theme === 'dial' ? dialTheme : look.theme)
  const style = { '--a': t.hot[0], '--b': t.hot[1], '--s': `${Math.round(px * look.size)}px` } as React.CSSProperties
  return (
    <div className={`skb ${look.style}${look.animate ? ' anim' : ''}${hot ? ' hot' : ''}`} style={style}>
      <span className="skb-halo" /><span className="skb-ring" /><span className="skb-core" />
      <svg viewBox="0 0 24 24" className="skb-icon" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        {hot ? (<><circle cx="12" cy="12" r="8" /><path d="M12 8v8M8 12h8" /></>) : (<>
          <path d="M4 14v2.5A3.5 3.5 0 0 0 7.5 20h9a3.5 3.5 0 0 0 3.5-3.5V14" />
          <path d="M11 4v10" /><path d="M7 10.5 11 14.5l4-4" />
          <path className="skb-spark" d="M18.5 2.8l.7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7z" fill="currentColor" strokeWidth="1" />
        </>)}
      </svg>
    </div>
  )
}
