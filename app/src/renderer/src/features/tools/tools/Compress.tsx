import { useEffect, useState } from 'react'
import { PDFDocument } from 'pdf-lib'
import { pageToImage, stripExt } from '@/lib/pdf'
import { FileBar, Notice, OptionsPanel, PageThumb, PdfDrop, ResultCard, Segmented, Workspace, useRunner, useSinglePdf } from '../components'
import { loadLib, savePdf, stripMetadata, tick, type OutFile } from '../lib'
import { useNativeTools } from '../useNativeTools'

type Mode = 'lossless' | 'strong' | 'raster'

export default function CompressTool() {
  const { pdf, loading, load, clear } = useSinglePdf()
  const tools = useNativeTools()
  const gs = tools?.ghostscript ?? null
  const [mode, setMode] = useState<Mode>('lossless')
  const [level, setLevel] = useState<'ebook' | 'screen'>('ebook')
  const [dpi, setDpi] = useState<'150' | '110'>('150')
  const r = useRunner<OutFile[]>()
  useEffect(() => { if (!gs && mode === 'strong') setMode('raster') }, [gs, mode])

  if (!pdf) return <PdfDrop onFiles={(f) => { r.setResult(null); load(f) }} loading={loading} />
  const outName = `${stripExt(pdf.name)}_compressed.pdf`

  const lossless = async (): Promise<Uint8Array> => {
    const doc = await loadLib(pdf.bytes, pdf.name)
    stripMetadata(doc)
    return savePdf(doc)
  }

  const raster = async (): Promise<Uint8Array> => {
    const out = await PDFDocument.create()
    const d = Number(dpi)
    for (let i = 1; i <= pdf.pages; i++) {
      r.setProgress(`Page ${i} of ${pdf.pages}…`)
      const img = await pageToImage(pdf.view, i, d, 'image/jpeg', d >= 150 ? 0.72 : 0.6)
      const jpg = await out.embedJpg(img.bytes)
      const page = out.addPage([img.width, img.height])
      page.drawImage(jpg, { x: 0, y: 0, width: img.width, height: img.height })
      await tick()
    }
    return savePdf(out)
  }

  const run = (): Promise<void> =>
    r.run(async () => {
      let data: Uint8Array
      if (mode === 'lossless') data = await lossless()
      else if (mode === 'strong') {
        r.setProgress('Compressing with Ghostscript…')
        data = await window.api.invoke<Uint8Array>('pdf:gsCompress', { data: pdf.bytes, level })
      } else data = await raster()
      // Never hand back something bigger than the original.
      if (data.length >= pdf.bytes.length) data = pdf.bytes
      return [{ name: outName, data }]
    })

  return (
    <Workspace
      main={
        <>
          <FileBar name={pdf.name} size={pdf.bytes.length} pages={pdf.pages} onClear={() => { clear(); r.setResult(null) }} />
          <div className="flex flex-wrap gap-3">
            {Array.from({ length: Math.min(pdf.pages, 8) }, (_, i) => <PageThumb key={i} doc={pdf.view} page={i + 1} width={110} />)}
          </div>
        </>
      }
      side={
        <>
          {r.result && (
            <ResultCard files={r.result} before={pdf.bytes.length} onReset={() => r.setResult(null)}
              extra={r.result[0].data === pdf.bytes ? <p className="text-xs text-muted">This file is already well optimized — try a stronger mode.</p> : undefined} />
          )}
          <OptionsPanel runLabel="Compress PDF" onRun={run} running={r.running} progress={r.progress}>
            <Segmented<Mode> label="Compression" value={mode} onChange={setMode} options={[
              { value: 'lossless', label: 'Lossless' },
              gs ? { value: 'strong', label: 'Strong' } : { value: 'raster', label: 'Raster' },
              ...(gs ? [{ value: 'raster' as Mode, label: 'Raster' }] : [])
            ]} />
            {mode === 'lossless' && <p className="text-[13px] text-muted">Rewrites the file with compact object streams and removes metadata. Quality is unchanged.</p>}
            {mode === 'strong' && (
              <>
                <Segmented label="Image quality" value={level} onChange={setLevel} options={[{ value: 'ebook', label: 'Balanced (150 dpi)' }, { value: 'screen', label: 'Smallest (72 dpi)' }]} />
                <p className="text-[13px] text-muted">Uses Ghostscript found on this computer. Text stays selectable.</p>
              </>
            )}
            {mode === 'raster' && (
              <>
                <Segmented label="Resolution" value={dpi} onChange={setDpi} options={[{ value: '150', label: '150 DPI' }, { value: '110', label: '110 DPI' }]} />
                <Notice tone="warn">Every page is turned into an image. Text will no longer be selectable or searchable, and links and form fields are removed.</Notice>
                {tools && !gs && (
                  <p className="text-xs text-muted">
                    Install <button className="text-accent hover:underline" onClick={() => window.api.invoke('shell:openExternal', 'https://ghostscript.com/releases/gsdnld.html')}>Ghostscript</button> (free) for strong compression that keeps text.
                  </p>
                )}
              </>
            )}
          </OptionsPanel>
        </>
      }
    />
  )
}
