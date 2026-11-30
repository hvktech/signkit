// Adopt a signature or initials: draw, type, or upload. Returns a transparent PNG data URL.
import { useEffect, useRef, useState } from 'react'
import { Eraser, Upload } from 'lucide-react'
import type { Profile } from '@shared/types'
import { Button, Input, Modal, cx, toast } from '@/components/ui'

type Tab = 'draw' | 'type' | 'upload'
const FONTS = [
  { key: 'caveat', css: 'var(--font-sig-caveat)' },
  { key: 'vibes', css: 'var(--font-sig-vibes)' },
  { key: 'dancing', css: 'var(--font-sig-dancing)' }
]
const INKS = ['#111827', '#1d3fbf', '#0b6b3a']

function resolveFont(cssVar: string): string {
  const name = cssVar.match(/var\((--[^)]+)\)/)?.[1]
  return (name && getComputedStyle(document.documentElement).getPropertyValue(name).trim()) || 'cursive'
}

/** Crop transparent margins and export PNG. */
function trimCanvas(c: HTMLCanvasElement): string | null {
  const ctx = c.getContext('2d')!
  const { width, height } = c
  const d = ctx.getImageData(0, 0, width, height).data
  let x0 = width, y0 = height, x1 = -1, y1 = -1
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (d[(y * width + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
  if (x1 < 0) return null
  const pad = 6
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad)
  x1 = Math.min(width - 1, x1 + pad); y1 = Math.min(height - 1, y1 + pad)
  const out = document.createElement('canvas')
  out.width = x1 - x0 + 1
  out.height = y1 - y0 + 1
  out.getContext('2d')!.drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height)
  return out.toDataURL('image/png')
}

function DrawPad({ ink, padRef, onDirty }: { ink: string; padRef: React.RefObject<HTMLCanvasElement | null>; onDirty: (d: boolean) => void }) {
  const pts = useRef<{ x: number; y: number }[]>([])
  const drawing = useRef(false)
  useEffect(() => {
    const c = padRef.current!
    const dpr = window.devicePixelRatio || 1
    c.width = c.clientWidth * dpr
    c.height = c.clientHeight * dpr
    const ctx = c.getContext('2d')!
    ctx.scale(dpr, dpr)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
  }, [padRef])
  const pos = (e: React.PointerEvent): { x: number; y: number } => {
    const r = padRef.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const down = (e: React.PointerEvent): void => {
    padRef.current!.setPointerCapture(e.pointerId)
    drawing.current = true
    pts.current = [pos(e)]
    onDirty(true)
  }
  const move = (e: React.PointerEvent): void => {
    if (!drawing.current) return
    const ctx = padRef.current!.getContext('2d')!
    const p = pos(e)
    const arr = pts.current
    arr.push(p)
    ctx.strokeStyle = ink
    ctx.lineWidth = 2.6 * (e.pressure && e.pointerType === 'pen' ? 0.6 + e.pressure : 1)
    if (arr.length < 3) {
      ctx.beginPath(); ctx.moveTo(arr[0].x, arr[0].y); ctx.lineTo(p.x, p.y); ctx.stroke()
      return
    }
    const [a, b, c] = arr.slice(-3)
    const m1 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const m2 = { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 }
    ctx.beginPath()
    ctx.moveTo(m1.x, m1.y)
    ctx.quadraticCurveTo(b.x, b.y, m2.x, m2.y)
    ctx.stroke()
  }
  const up = (): void => { drawing.current = false }
  return (
    <canvas
      ref={padRef}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerLeave={up}
      className="h-44 w-full touch-none rounded-xl border border-dashed border-line bg-white cursor-crosshair"
      aria-label="Draw your signature"
    />
  )
}

export default function SignatureDialog({ open, kind, onClose, onDone, defaultText }: {
  open: boolean
  kind: 'signature' | 'initials'
  onClose: () => void
  onDone: (dataUrl: string) => void
  defaultText?: string
}) {
  const [tab, setTab] = useState<Tab>('type')
  const [ink, setInk] = useState(INKS[0])
  const [text, setText] = useState('')
  const [font, setFont] = useState(FONTS[0].key)
  const [upload, setUpload] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [save, setSave] = useState(true)
  const [profile, setProfile] = useState<Profile | null>(null)
  const pad = useRef<HTMLCanvasElement>(null)
  const saved = kind === 'signature' ? profile?.savedSignature : profile?.savedInitials

  useEffect(() => {
    if (!open) return
    setDirty(false); setUpload(null)
    window.api.invoke<Profile>('profile:get').then((p) => {
      setProfile(p)
      setText(defaultText ?? (kind === 'signature' ? p.name : p.initials || p.name.split(/\s+/).map((w) => w[0]).join('').toUpperCase()))
    })
  }, [open, kind, defaultText])

  const renderTyped = async (): Promise<string | null> => {
    if (!text.trim()) return null
    const f = FONTS.find((x) => x.key === font)!
    const family = resolveFont(f.css)
    await document.fonts.load(`96px ${family}`).catch(() => {})
    const c = document.createElement('canvas')
    const ctx = c.getContext('2d')!
    ctx.font = `96px ${family}`
    const w = Math.ceil(ctx.measureText(text).width) + 60
    c.width = w
    c.height = 180
    ctx.font = `96px ${family}`
    ctx.fillStyle = ink
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 30, 95)
    return trimCanvas(c)
  }

  const recolor = async (src: string): Promise<string> => {
    const img = new Image()
    img.src = src
    await img.decode()
    const c = document.createElement('canvas')
    const s = Math.min(1, 900 / img.width)
    c.width = img.width * s
    c.height = img.height * s
    const ctx = c.getContext('2d')!
    ctx.drawImage(img, 0, 0, c.width, c.height)
    // make near-white pixels transparent
    const d = ctx.getImageData(0, 0, c.width, c.height)
    for (let i = 0; i < d.data.length; i += 4) {
      const lum = (d.data[i] + d.data[i + 1] + d.data[i + 2]) / 3
      if (lum > 225) d.data[i + 3] = 0
    }
    ctx.putImageData(d, 0, 0)
    return trimCanvas(c) ?? c.toDataURL('image/png')
  }

  const adopt = async (): Promise<void> => {
    let url: string | null = null
    if (tab === 'draw') url = pad.current ? trimCanvas(pad.current) : null
    else if (tab === 'type') url = await renderTyped()
    else url = upload ? await recolor(upload) : null
    if (!url) return toast.error(tab === 'draw' ? 'Draw first' : tab === 'type' ? 'Type your name' : 'Choose an image')
    if (save && profile) {
      const next = { ...profile, ...(kind === 'signature' ? { savedSignature: url } : { savedInitials: url }) }
      await window.api.invoke('profile:set', next).catch(() => {})
    }
    onDone(url)
  }

  const clear = (): void => {
    const c = pad.current
    if (!c) return
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height)
    setDirty(false)
  }

  const title = kind === 'signature' ? 'Add your signature' : 'Add your initials'
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      width={600}
      footer={
        <>
          <label className="mr-auto flex items-center gap-2 text-[13px] text-muted">
            <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} className="accent-[var(--color-accent)]" />
            Save to my profile
          </label>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={adopt}>Adopt and sign</Button>
        </>
      }
    >
      {saved && (
        <button onClick={() => onDone(saved)} className="mb-4 flex w-full items-center gap-4 rounded-xl border border-line bg-sunken/50 p-3 text-left hover:border-accent">
          <img src={saved} alt="Saved" className="h-12 max-w-[200px] rounded bg-white object-contain p-1" />
          <div>
            <div className="text-sm font-medium">Use saved {kind}</div>
            <div className="text-xs text-muted">From your profile</div>
          </div>
        </button>
      )}
      <div className="mb-4 flex gap-1 rounded-lg bg-sunken p-1" role="tablist">
        {(['type', 'draw', 'upload'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={cx('h-8 flex-1 rounded-md text-[13px] font-medium capitalize', tab === t ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink')}>
            {t}
          </button>
        ))}
      </div>
      {tab !== 'upload' && (
        <div className="mb-3 flex items-center gap-2">
          <span className="text-xs text-muted">Ink</span>
          {INKS.map((c) => (
            <button key={c} onClick={() => setInk(c)} aria-label={`Ink ${c}`}
              className={cx('size-5 rounded-full ring-offset-2 ring-offset-panel', ink === c && 'ring-2 ring-accent')} style={{ background: c }} />
          ))}
        </div>
      )}
      {tab === 'draw' && (
        <div>
          <DrawPad ink={ink} padRef={pad} onDirty={setDirty} />
          <div className="mt-2 flex items-center justify-between text-xs text-muted">
            <span>Draw with your mouse, trackpad or pen.</span>
            <Button size="sm" variant="ghost" icon={<Eraser className="size-4" />} onClick={clear} disabled={!dirty}>Clear</Button>
          </div>
        </div>
      )}
      {tab === 'type' && (
        <div className="flex flex-col gap-3">
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={kind === 'signature' ? 'Your full name' : 'Your initials'} autoFocus />
          <div className="grid gap-2">
            {FONTS.map((f) => (
              <button key={f.key} onClick={() => setFont(f.key)}
                className={cx('flex h-16 items-center rounded-xl border bg-white px-5 text-left text-[32px] leading-none', font === f.key ? 'border-accent ring-2 ring-accent/20' : 'border-line hover:border-ink/20')}
                style={{ fontFamily: f.css, color: ink }}>
                {text || 'Your name'}
              </button>
            ))}
          </div>
        </div>
      )}
      {tab === 'upload' && (
        <label className="flex h-44 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line bg-white text-center hover:border-accent">
          <input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => {
            const f = e.target.files?.[0]
            if (!f) return
            const r = new FileReader()
            r.onload = () => setUpload(String(r.result))
            r.readAsDataURL(f)
          }} />
          {upload ? <img src={upload} alt="" className="max-h-36 max-w-full object-contain" /> : (
            <>
              <Upload className="size-5 text-faint" />
              <span className="text-sm font-medium text-[#14141e]">Choose an image of your {kind}</span>
              <span className="text-xs text-[#6b6f7a]">PNG or JPG. White background is removed.</span>
            </>
          )}
        </label>
      )}
      <p className="mt-4 text-xs leading-relaxed text-muted">
        By selecting Adopt and sign, you agree this mark is your electronic {kind} and has the same legal effect as a handwritten one.
      </p>
    </Modal>
  )
}
