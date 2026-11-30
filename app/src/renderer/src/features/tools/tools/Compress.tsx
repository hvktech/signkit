import { useEffect, useState } from 'react'
import { FileText, X } from 'lucide-react'
import { PDFDocument } from 'pdf-lib'
import { Card, cx } from '@/components/ui'
import { formatBytes, pageToImage, stripExt } from '@/lib/pdf'
import { Check, Notice, OptionsPanel, PdfDrop, ResultCard, Segmented, Workspace, useRunner } from '../components'
import { closeView, loadView, savePdf, tick, type OutFile } from '../lib'
import { ipcError } from '../useNativeTools'

type Preset = 'light' | 'recommended' | 'strong' | 'extreme'

const PRESETS: { value: Preset; title: string; detail: string; estimate: string }[] = [
  { value: 'light', title: 'Light', detail: 'Up to 220 DPI · high quality', estimate: 'Typically 10–30% smaller' },
  { value: 'recommended', title: 'Recommended', detail: '150 DPI · good quality', estimate: 'Typically 30–60% smaller' },
  { value: 'strong', title: 'Strong', detail: '100 DPI · fine on screen', estimate: 'Typically 50–75% smaller' },
  { value: 'extreme', title: 'Extreme', detail: '72 DPI · lowest quality', estimate: 'Typically 65–90% smaller' }
]

interface InFile { name: string; data: Uint8Array }
interface Result { files: OutFile[]; before: number; images: number; unchanged: number }

export default function CompressTool() {
  const [files, setFiles] = useState<InFile[]>([])
  const [preset, setPreset] = useState<Preset>('recommended')
  const [grayscale, setGrayscale] = useState(false)
  const [removeAttachments, setRemoveAttachments] = useState(false)
  const [linearize, setLinearize] = useState(false)
  const [raster, setRaster] = useState(false)
  const [rasterDpi, setRasterDpi] = useState<'150' | '110'>('150')
  const [pct, setPct] = useState(0)
  const [label, setLabel] = useState('')
  const r = useRunner<Result>()

  useEffect(() => window.api.on('pdf:progress', (p) => {
    const { pct: v, label: l } = p as { pct: number; label: string }
    setPct(v)
    setLabel(l)
  }), [])

  const add = (f: InFile[]): void => { r.setResult(null); setFiles((cur) => [...cur, ...f.filter((x) => /\.pdf$/i.test(x.name) || x.data[0] === 0x25)]) }
  if (!files.length) return <PdfDrop onFiles={add} multiple label="Drop one or more PDFs here" />

  const before = files.reduce((n, f) => n + f.data.length, 0)
  const single = files.length === 1

  const rasterize = async (f: InFile, onPage: (i: number, n: number) => void): Promise<Uint8Array> => {
    const view = await loadView(f.data, f.name)
    try {
      const out = await PDFDocument.create()
      const d = Number(rasterDpi)
      for (let i = 1; i <= view.numPages; i++) {
        onPage(i, view.numPages)
        const img = await pageToImage(view, i, d, 'image/jpeg', d >= 150 ? 0.72 : 0.6)
        const jpg = await out.embedJpg(img.bytes)
        const page = out.addPage([img.width * 72 / d, img.height * 72 / d])
        page.drawImage(jpg, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() })
        await tick()
      }
      return savePdf(out)
    } finally {
      closeView(view)
    }
  }

  const run = (): Promise<void> =>
    r.run(async () => {
      const out: OutFile[] = []
      let images = 0
      let unchanged = 0
      for (let k = 0; k < files.length; k++) {
        const f = files[k]
        const prefix = single ? '' : `File ${k + 1} of ${files.length} · `
        setPct(0)
        let data: Uint8Array
        if (raster) {
          data = await rasterize(f, (i, n) => { setPct(Math.round((i / n) * 100)); setLabel(`${prefix}Page ${i} of ${n}`) })
        } else {
          setLabel(prefix + 'Reading PDF')
          const res = await window.api.invoke<{ data: Uint8Array; imagesProcessed: number }>('pdf:compress', {
            data: f.data, preset, grayscale: preset === 'extreme' && grayscale, removeAttachments, linearize
          }).catch((e) => { throw new Error(`${f.name}: ${ipcError(e).message}`) })
          data = res.data
          images += res.imagesProcessed
        }
        if (data.length >= f.data.length) { data = f.data; unchanged++ }
        out.push({ name: `${stripExt(f.name)}_compressed.pdf`, data })
      }
      return { files: out, before, images, unchanged }
    })

  return (
    <Workspace
      main={
        <div className="flex flex-col gap-4">
          <Card className="divide-y divide-line">
            {files.map((f, i) => {
              const res = r.result?.files[i]
              const saved = res ? Math.round((1 - res.data.length / f.data.length) * 100) : null
              return (
                <div key={i} className="flex items-center gap-3 px-4 py-3">
                  <FileText className="size-5 text-accent" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{f.name}</div>
                    <div className="text-xs text-muted">
                      {formatBytes(f.data.length)}
                      {res && <> → {formatBytes(res.data.length)} <span className={cx(saved && saved > 0 ? 'text-ok' : 'text-faint')}>({saved && saved > 0 ? `−${saved}%` : 'already optimized'})</span></>}
                    </div>
                  </div>
                  <button className="text-faint hover:text-ink disabled:opacity-40" disabled={r.running}
                    onClick={() => { r.setResult(null); setFiles(files.filter((_, j) => j !== i)) }} aria-label={`Remove ${f.name}`}>
                    <X className="size-4" />
                  </button>
                </div>
              )
            })}
          </Card>
          {!r.running && <PdfDrop onFiles={add} multiple label="Add more PDFs" />}
          {r.running && (
            <Card className="px-4 py-3">
              <div className="mb-2 flex justify-between text-[13px]"><span className="text-muted">{label || 'Working…'}</span><span className="font-medium">{pct}%</span></div>
              <div className="h-2 overflow-hidden rounded-full bg-sunken" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
              </div>
            </Card>
          )}
        </div>
      }
      side={
        <>
          {r.result && (
            <ResultCard files={r.result.files} before={r.result.before} zipName="compressed.zip" onReset={() => r.setResult(null)}
              extra={
                <p className="text-xs text-muted">
                  {raster ? 'Pages were converted to images.' : `${r.result.images} image${r.result.images === 1 ? '' : 's'} optimized. Text stays selectable.`}
                  {r.result.unchanged > 0 && ` ${r.result.unchanged === r.result.files.length && single ? 'This file is' : `${r.result.unchanged} file${r.result.unchanged === 1 ? ' is' : 's are'}`} already well optimized — try a stronger level.`}
                </p>
              } />
          )}
          <OptionsPanel runLabel={single ? 'Compress PDF' : `Compress ${files.length} PDFs`} onRun={run} running={r.running} progress={`${pct}%`}>
            {!raster && (
              <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Compression level">
                <span className="text-[13px] font-medium text-ink">Compression level</span>
                {PRESETS.map((p) => (
                  <button key={p.value} role="radio" aria-checked={preset === p.value} onClick={() => setPreset(p.value)}
                    className={cx('rounded-lg border px-3 py-2 text-left transition-colors',
                      preset === p.value ? 'border-accent bg-accent-soft' : 'border-line hover:bg-sunken')}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className={cx('text-sm font-medium', preset === p.value ? 'text-accent' : 'text-ink')}>{p.title}</span>
                      <span className="text-[11px] text-faint">{p.detail}</span>
                    </div>
                    <div className="text-xs text-muted">{p.estimate} · ≈ {formatBytes(Math.round(before * (p.value === 'light' ? 0.8 : p.value === 'recommended' ? 0.55 : p.value === 'strong' ? 0.38 : 0.25)))}</div>
                  </button>
                ))}
                <p className="text-[11px] text-faint">Estimates assume image-heavy files. Text-only PDFs shrink less.</p>
              </div>
            )}
            {!raster && preset === 'extreme' && <Check checked={grayscale} onChange={setGrayscale} label="Convert images to grayscale" />}
            {!raster && <Check checked={removeAttachments} onChange={setRemoveAttachments} label="Remove file attachments" />}
            {!raster && <Check checked={linearize} onChange={setLinearize} label="Optimize for web" hint="Fast first-page display when opened online." />}
            <details className="text-[13px]">
              <summary className="cursor-pointer text-muted hover:text-ink">Advanced</summary>
              <div className="mt-3 flex flex-col gap-3">
                <Check checked={raster} onChange={setRaster} label="Flatten to images (max shrink, text not selectable)" />
                {raster && (
                  <>
                    <Segmented label="Resolution" value={rasterDpi} onChange={setRasterDpi} options={[{ value: '150', label: '150 DPI' }, { value: '110', label: '110 DPI' }]} />
                    <Notice tone="warn">Every page becomes an image. Text is no longer selectable or searchable, and links and form fields are removed.</Notice>
                  </>
                )}
              </div>
            </details>
          </OptionsPanel>
        </>
      }
    />
  )
}
