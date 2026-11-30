// Tools that draw on top of pages: page numbers and watermark.
import { useState } from 'react'
import { StandardFonts, degrees, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'
import { ImageIcon, X } from 'lucide-react'
import { Field, Input, Select } from '@/components/ui'
import { stripExt } from '@/lib/pdf'
import { Check, FileBar, OptionsPanel, PageThumbGrid, PdfDrop, ResultCard, Segmented, Workspace, useRunner, useSinglePdf } from '../components'
import { hexToRgb01, isJpg, isPng, loadLib, rangesToFlat, savePdf, toPngBytes, type OutFile } from '../lib'

const encodableCheck = (font: PDFFont, text: string): void => {
  try { font.widthOfTextAtSize(text, 10) } catch {
    throw new Error('The text contains characters the built-in font cannot show. Use Latin letters, digits and common symbols.')
  }
}

function preview(pages: number) {
  return Array.from({ length: Math.min(pages, 8) }, (_, i) => i + 1)
}

// ---------- Page numbers ----------
type VPos = 'top' | 'bottom'
type HPos = 'left' | 'center' | 'right'

export function PageNumbersTool() {
  const { pdf, loading, load, clear } = useSinglePdf()
  const [v, setV] = useState<VPos>('bottom')
  const [hz, setHz] = useState<HPos>('center')
  const [format, setFormat] = useState('Page {n} of {total}')
  const [start, setStart] = useState(1)
  const [size, setSize] = useState(10)
  const [margin, setMargin] = useState(28)
  const [range, setRange] = useState('')
  const r = useRunner<OutFile[]>()
  if (!pdf) return <PdfDrop onFiles={(f) => { r.setResult(null); load(f) }} loading={loading} />

  const run = (): Promise<void> =>
    r.run(async () => {
      const doc = await loadLib(pdf.bytes, pdf.name)
      const font = await doc.embedFont(StandardFonts.Helvetica)
      const pages = doc.getPages()
      const which = range.trim() ? new Set(rangesToFlat(range, pages.length)) : null
      const count = which ? which.size : pages.length
      let n = start
      pages.forEach((p, i) => {
        if (which && !which.has(i)) return
        const text = format.replace(/\{n\}/g, String(n)).replace(/\{total\}/g, String(count + start - 1))
        n++
        encodableCheck(font, text)
        const box = p.getCropBox()
        const w = font.widthOfTextAtSize(text, size)
        const x = hz === 'left' ? box.x + margin : hz === 'right' ? box.x + box.width - margin - w : box.x + (box.width - w) / 2
        const y = v === 'bottom' ? box.y + margin : box.y + box.height - margin - size
        p.drawText(text, { x, y, size, font, color: rgb(0.2, 0.2, 0.22) })
      })
      return [{ name: `${stripExt(pdf.name)}_numbered.pdf`, data: await savePdf(doc) }]
    })

  const sample = format.replace(/\{n\}/g, String(start)).replace(/\{total\}/g, String(pdf.pages + start - 1))
  return (
    <Workspace
      main={<>
        <FileBar name={pdf.name} size={pdf.bytes.length} pages={pdf.pages} onClear={() => { clear(); r.setResult(null) }} />
        <PageThumbGrid doc={pdf.view} pages={preview(pdf.pages)} width={120}
          overlay={(p) => p === 1 ? (
            <span className="pointer-events-none absolute rounded bg-accent px-1 text-[9px] font-medium text-accent-ink"
              style={{ [v]: v === 'bottom' ? 40 : 16, ...(hz === 'center' ? { left: '50%', transform: 'translateX(-50%)' } : { [hz]: 22 }) }}>{sample}</span>
          ) : null} />
      </>}
      side={<>
        {r.result && <ResultCard files={r.result} onReset={() => r.setResult(null)} />}
        <OptionsPanel runLabel="Add page numbers" onRun={run} running={r.running}>
          <Segmented label="Position" value={v} onChange={setV} options={[{ value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' }]} />
          <Segmented value={hz} onChange={setHz} options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }]} />
          <Field label="Format" hint="{n} = page number, {total} = page count">
            <Select value={['{n}', 'Page {n}', 'Page {n} of {total}', '{n} / {total}', '- {n} -'].includes(format) ? format : 'custom'}
              onChange={(x) => x !== 'custom' && setFormat(x)}
              options={[...['{n}', 'Page {n}', 'Page {n} of {total}', '{n} / {total}', '- {n} -'].map((x) => ({ value: x, label: x })), { value: 'custom', label: 'Custom…' }]} />
          </Field>
          <Input value={format} onChange={(e) => setFormat(e.target.value)} aria-label="Custom format" />
          <div className="grid grid-cols-3 gap-3">
            <Field label="Start at"><Input type="number" value={start} onChange={(e) => setStart(Number(e.target.value) || 1)} /></Field>
            <Field label="Size"><Input type="number" min={6} max={48} value={size} onChange={(e) => setSize(Math.max(6, Number(e.target.value) || 10))} /></Field>
            <Field label="Margin"><Input type="number" min={0} value={margin} onChange={(e) => setMargin(Math.max(0, Number(e.target.value) || 0))} /></Field>
          </div>
          <Field label="Pages" hint="Leave empty for all pages, e.g. 2-"><Input value={range} placeholder="All pages" onChange={(e) => setRange(e.target.value)} /></Field>
        </OptionsPanel>
      </>}
    />
  )
}

// ---------- Watermark ----------
type Kind = 'text' | 'image'
type Place = 'center' | 'tiled' | 'top' | 'bottom'

export function WatermarkTool() {
  const { pdf, loading, load, clear } = useSinglePdf()
  const [kind, setKind] = useState<Kind>('text')
  const [text, setText] = useState('CONFIDENTIAL')
  const [size, setSize] = useState(56)
  const [color, setColor] = useState('#d03030')
  const [opacity, setOpacity] = useState(25)
  const [rotation, setRotation] = useState(45)
  const [place, setPlace] = useState<Place>('center')
  const [scale, setScale] = useState(40)
  const [bold, setBold] = useState(true)
  const [img, setImg] = useState<{ name: string; data: Uint8Array; url: string } | null>(null)
  const r = useRunner<OutFile[]>()
  if (!pdf) return <PdfDrop onFiles={(f) => { r.setResult(null); load(f) }} loading={loading} />

  const pickImage = async (f: File | undefined): Promise<void> => {
    if (!f) return
    const data = new Uint8Array(await f.arrayBuffer())
    setImg({ name: f.name, data, url: URL.createObjectURL(f) })
  }

  const run = (): Promise<void> =>
    r.run(async () => {
      const doc = await loadLib(pdf.bytes, pdf.name)
      const op = opacity / 100
      const rot = degrees(rotation)
      let font: PDFFont | null = null
      let image: PDFImage | null = null
      if (kind === 'text') {
        if (!text.trim()) throw new Error('Enter watermark text')
        font = await doc.embedFont(bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica)
        encodableCheck(font, text)
      } else {
        if (!img) throw new Error('Choose an image')
        const bytes = isPng(img.data) || isJpg(img.data) ? img.data : await toPngBytes(img.data)
        image = isJpg(bytes) ? await doc.embedJpg(bytes) : await doc.embedPng(bytes)
      }
      const [cr, cg, cb] = hexToRgb01(color)
      const draw = (p: PDFPage, cx: number, cy: number, maxW: number): void => {
        // Draw centered at (cx, cy), rotating around that centre.
        const rad = (rotation * Math.PI) / 180
        let w: number, h: number
        if (font) { w = font.widthOfTextAtSize(text, size); h = size * 0.7 } else {
          const s = (maxW * scale) / 100 / image!.width
          w = image!.width * s; h = image!.height * s
        }
        const x = cx - (w / 2) * Math.cos(rad) + (h / 2) * Math.sin(rad)
        const y = cy - (w / 2) * Math.sin(rad) - (h / 2) * Math.cos(rad)
        if (font) p.drawText(text, { x, y, size, font, color: rgb(cr, cg, cb), opacity: op, rotate: rot })
        else p.drawImage(image!, { x, y, width: w, height: h, opacity: op, rotate: rot })
      }
      for (const p of doc.getPages()) {
        const b = p.getCropBox()
        if (place === 'tiled') {
          const stepX = font ? Math.max(font.widthOfTextAtSize(text, size) * 0.9, 160) : (b.width * scale) / 100 * 1.3
          const stepY = font ? Math.max(size * 3.5, 120) : stepX
          for (let y = b.y + stepY / 2; y < b.y + b.height + stepY / 2; y += stepY)
            for (let x = b.x + stepX / 2 + ((Math.round((y - b.y) / stepY) % 2) * stepX) / 2; x < b.x + b.width + stepX / 2; x += stepX)
              draw(p, x, y, b.width)
        } else {
          const cy = place === 'top' ? b.y + b.height - size - 24 : place === 'bottom' ? b.y + size + 24 : b.y + b.height / 2
          draw(p, b.x + b.width / 2, cy, b.width)
        }
      }
      return [{ name: `${stripExt(pdf.name)}_watermarked.pdf`, data: await savePdf(doc) }]
    })

  return (
    <Workspace
      main={<>
        <FileBar name={pdf.name} size={pdf.bytes.length} pages={pdf.pages} onClear={() => { clear(); r.setResult(null) }} />
        <PageThumbGrid doc={pdf.view} pages={preview(pdf.pages)} width={120}
          overlay={() => (
            <div className="pointer-events-none absolute inset-x-[22px] top-[10px] bottom-[34px] flex items-center justify-center overflow-hidden">
              {kind === 'text'
                ? <span className="whitespace-nowrap font-bold" style={{ color, opacity: opacity / 100, fontSize: Math.max(6, size / 5), transform: `rotate(${-rotation}deg)` }}>{text}</span>
                : img && <img src={img.url} alt="" style={{ width: `${scale}%`, opacity: opacity / 100, transform: `rotate(${-rotation}deg)` }} />}
            </div>
          )} />
      </>}
      side={<>
        {r.result && <ResultCard files={r.result} onReset={() => r.setResult(null)} />}
        <OptionsPanel runLabel="Add watermark" onRun={run} running={r.running}>
          <Segmented<Kind> label="Type" value={kind} onChange={setKind} options={[{ value: 'text', label: 'Text' }, { value: 'image', label: 'Image' }]} />
          {kind === 'text' ? (<>
            <Field label="Text"><Input value={text} onChange={(e) => setText(e.target.value)} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Font size"><Input type="number" min={8} max={200} value={size} onChange={(e) => setSize(Math.max(8, Number(e.target.value) || 48))} /></Field>
              <Field label="Color"><input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-9 w-full cursor-pointer rounded-lg border border-line bg-panel p-1" /></Field>
            </div>
            <Check checked={bold} onChange={setBold} label="Bold" />
          </>) : (<>
            {img ? (
              <div className="flex items-center gap-2 rounded-lg border border-line p-2">
                <img src={img.url} alt="" className="size-10 rounded object-contain" />
                <span className="min-w-0 flex-1 truncate text-[13px]">{img.name}</span>
                <button onClick={() => setImg(null)} className="text-faint hover:text-ink" aria-label="Remove image"><X className="size-4" /></button>
              </div>
            ) : (
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-line py-5 text-[13px] text-muted hover:border-accent">
                <ImageIcon className="size-4" /> Choose PNG or JPG
                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => pickImage(e.target.files?.[0])} />
              </label>
            )}
            <Field label={`Width — ${scale}% of page`}><input type="range" min={5} max={100} value={scale} onChange={(e) => setScale(Number(e.target.value))} className="accent-[var(--color-accent)]" /></Field>
          </>)}
          <Field label={`Opacity — ${opacity}%`}><input type="range" min={5} max={100} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} className="accent-[var(--color-accent)]" /></Field>
          <Field label={`Rotation — ${rotation}°`}><input type="range" min={-90} max={90} step={5} value={rotation} onChange={(e) => setRotation(Number(e.target.value))} className="accent-[var(--color-accent)]" /></Field>
          <Field label="Position">
            <Select value={place} onChange={(x) => setPlace(x as Place)} options={[
              { value: 'center', label: 'Center' }, { value: 'tiled', label: 'Tiled (repeat)' }, { value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' }
            ]} />
          </Field>
        </OptionsPanel>
      </>}
    />
  )
}
