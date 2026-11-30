// Simple single-file tools: rotate, crop, flatten, metadata.
import { useEffect, useMemo, useState } from 'react'
import { degrees } from 'pdf-lib'
import { Field, Input } from '@/components/ui'
import { stripExt } from '@/lib/pdf'
import { Check, FileBar, Notice, OptionsPanel, PageThumbGrid, PdfDrop, ResultCard, Segmented, SelectionBar, Workspace, useRunner, useSelection, useSinglePdf } from '../components'
import { loadLib, MM, savePdf, stripMetadata, type OutFile } from '../lib'

function usePages(n: number | undefined): number[] {
  return useMemo(() => Array.from({ length: n ?? 0 }, (_, i) => i + 1), [n])
}

// ---------- Rotate ----------
export function RotateTool() {
  const { pdf, loading, load, clear } = useSinglePdf()
  const pages = usePages(pdf?.pages)
  const s = useSelection(pages)
  const [angle, setAngle] = useState<'90' | '180' | '270'>('90')
  const r = useRunner<OutFile[]>()
  if (!pdf) return <PdfDrop onFiles={(f) => { r.setResult(null); s.none(); load(f) }} loading={loading} />
  const targets = s.sel.size ? s.sel : new Set(pages)
  const rotations = Object.fromEntries([...targets].map((p) => [p, Number(angle)]))
  const run = (): Promise<void> =>
    r.run(async () => {
      const doc = await loadLib(pdf.bytes, pdf.name)
      doc.getPages().forEach((p, i) => {
        if (targets.has(i + 1)) p.setRotation(degrees((p.getRotation().angle + Number(angle)) % 360))
      })
      return [{ name: `${stripExt(pdf.name)}_rotated.pdf`, data: await savePdf(doc) }]
    })
  return (
    <Workspace
      main={<>
        <FileBar name={pdf.name} size={pdf.bytes.length} pages={pdf.pages} onClear={() => { clear(); r.setResult(null) }} />
        <SelectionBar count={s.sel.size} total={pdf.pages} onAll={s.all} onNone={s.none} />
        <PageThumbGrid doc={pdf.view} pages={pages} selected={s.sel} onClick={(p, e) => s.click(p, e)} rotations={rotations} width={120} />
      </>}
      side={<>
        {r.result && <ResultCard files={r.result} onReset={() => r.setResult(null)} />}
        <OptionsPanel runLabel={`Rotate ${s.sel.size ? `${s.sel.size} page${s.sel.size > 1 ? 's' : ''}` : 'all pages'}`} onRun={run} running={r.running}>
          <Segmented label="Rotation" value={angle} onChange={setAngle} options={[{ value: '270', label: '↺ 90°' }, { value: '90', label: '↻ 90°' }, { value: '180', label: '180°' }]} />
          <p className="text-[13px] text-muted">Select pages to rotate only those; otherwise every page is rotated.</p>
        </OptionsPanel>
      </>}
    />
  )
}

// ---------- Crop ----------
export function CropTool() {
  const { pdf, loading, load, clear } = useSinglePdf()
  const pages = usePages(pdf?.pages)
  const s = useSelection(pages)
  const [m, setM] = useState({ top: 10, right: 10, bottom: 10, left: 10 })
  const r = useRunner<OutFile[]>()
  if (!pdf) return <PdfDrop onFiles={(f) => { r.setResult(null); s.none(); load(f) }} loading={loading} />
  const set = (k: keyof typeof m, v: string): void => setM((o) => ({ ...o, [k]: Math.max(0, Number(v) || 0) }))
  const run = (): Promise<void> =>
    r.run(async () => {
      const doc = await loadLib(pdf.bytes, pdf.name)
      doc.getPages().forEach((p, i) => {
        if (s.sel.size && !s.sel.has(i + 1)) return
        const box = p.getCropBox()
        const l = m.left * MM, rr = m.right * MM, t = m.top * MM, b = m.bottom * MM
        const w = box.width - l - rr
        const h = box.height - t - b
        if (w < 36 || h < 36) throw new Error(`Margins are too large for page ${i + 1}`)
        p.setCropBox(box.x + l, box.y + b, w, h)
        p.setTrimBox(box.x + l, box.y + b, w, h)
      })
      return [{ name: `${stripExt(pdf.name)}_cropped.pdf`, data: await savePdf(doc) }]
    })
  const overlay = (p: number) => {
    if (s.sel.size && !s.sel.has(p)) return null
    // Approximate margin preview assuming A4-ish width (~210 mm).
    const pct = (v: number): string => `${Math.min(45, (v / 210) * 100)}%`
    return <div className="pointer-events-none absolute inset-x-[22px] top-[10px] bottom-[34px] flex items-center justify-center">
      <div className="absolute border-2 border-dashed border-accent/80" style={{ top: pct(m.top), right: pct(m.right), bottom: pct(m.bottom), left: pct(m.left) }} />
    </div>
  }
  return (
    <Workspace
      main={<>
        <FileBar name={pdf.name} size={pdf.bytes.length} pages={pdf.pages} onClear={() => { clear(); r.setResult(null) }} />
        <SelectionBar count={s.sel.size} total={pdf.pages} onAll={s.all} onNone={s.none} />
        <PageThumbGrid doc={pdf.view} pages={pages} selected={s.sel} onClick={(p, e) => s.click(p, e)} overlay={overlay} width={120} />
      </>}
      side={<>
        {r.result && <ResultCard files={r.result} onReset={() => r.setResult(null)} />}
        <OptionsPanel runLabel="Crop PDF" onRun={run} running={r.running}>
          <div className="grid grid-cols-2 gap-3">
            {(['top', 'bottom', 'left', 'right'] as const).map((k) => (
              <Field key={k} label={`${k[0].toUpperCase()}${k.slice(1)} (mm)`}>
                <Input type="number" min={0} step={1} value={m[k]} onChange={(e) => set(k, e.target.value)} />
              </Field>
            ))}
          </div>
          <p className="text-[13px] text-muted">Applied to {s.sel.size ? `${s.sel.size} selected page(s)` : 'all pages'}. Content outside the crop is hidden, not deleted.</p>
        </OptionsPanel>
      </>}
    />
  )
}

// ---------- Flatten ----------
export function FlattenTool() {
  const { pdf, loading, load, clear } = useSinglePdf()
  const [fields, setFields] = useState<number | null>(null)
  const r = useRunner<OutFile[]>()
  useEffect(() => {
    setFields(null)
    if (!pdf) return
    loadLib(pdf.bytes, pdf.name).then((d) => setFields(d.getForm().getFields().length)).catch(() => setFields(0))
  }, [pdf])
  if (!pdf) return <PdfDrop onFiles={(f) => { r.setResult(null); load(f) }} loading={loading} />
  const run = (): Promise<void> =>
    r.run(async () => {
      const doc = await loadLib(pdf.bytes, pdf.name)
      const form = doc.getForm()
      try { form.updateFieldAppearances() } catch { /* some fields lack fonts; flatten anyway */ }
      form.flatten({ updateFieldAppearances: false })
      return [{ name: `${stripExt(pdf.name)}_flattened.pdf`, data: await savePdf(doc) }]
    })
  return (
    <Workspace
      main={<>
        <FileBar name={pdf.name} size={pdf.bytes.length} pages={pdf.pages} onClear={() => { clear(); r.setResult(null) }} />
        <PageThumbGrid doc={pdf.view} pages={Array.from({ length: Math.min(pdf.pages, 12) }, (_, i) => i + 1)} width={120} />
      </>}
      side={<>
        {r.result && <ResultCard files={r.result} onReset={() => r.setResult(null)} />}
        <OptionsPanel runLabel="Flatten form" onRun={run} running={r.running} disabled={fields === 0}>
          {fields == null ? <p className="text-[13px] text-muted">Checking form fields…</p>
            : fields === 0 ? <Notice>This PDF has no fillable form fields.</Notice>
            : <p className="text-[13px] text-muted">{fields} form field{fields > 1 ? 's' : ''} will be merged into the page so values can no longer be edited.</p>}
        </OptionsPanel>
      </>}
    />
  )
}

// ---------- Metadata ----------
interface Meta { title: string; author: string; subject: string; keywords: string; creator: string; producer: string }
export function MetadataTool() {
  const { pdf, loading, load, clear } = useSinglePdf()
  const [meta, setMeta] = useState<Meta | null>(null)
  const [strip, setStrip] = useState(false)
  const r = useRunner<OutFile[]>()
  useEffect(() => {
    setMeta(null)
    if (!pdf) return
    loadLib(pdf.bytes, pdf.name).then((d) => setMeta({
      title: d.getTitle() ?? '', author: d.getAuthor() ?? '', subject: d.getSubject() ?? '',
      keywords: d.getKeywords() ?? '', creator: d.getCreator() ?? '', producer: d.getProducer() ?? ''
    })).catch((e) => { setMeta({ title: '', author: '', subject: '', keywords: '', creator: '', producer: '' }); r.setResult(null); void e })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf])
  if (!pdf) return <PdfDrop onFiles={(f) => { r.setResult(null); load(f) }} loading={loading} />
  const run = (): Promise<void> =>
    r.run(async () => {
      const doc = await loadLib(pdf.bytes, pdf.name)
      stripMetadata(doc)
      if (!strip && meta) {
        const opt = { showInWindowTitleBar: !!meta.title }
        if (meta.title) doc.setTitle(meta.title, opt)
        if (meta.author) doc.setAuthor(meta.author)
        if (meta.subject) doc.setSubject(meta.subject)
        if (meta.keywords) doc.setKeywords(meta.keywords.split(/[,;]\s*/).filter(Boolean))
        if (meta.creator) doc.setCreator(meta.creator)
        if (meta.producer) doc.setProducer(meta.producer)
        doc.setModificationDate(new Date())
      }
      return [{ name: `${stripExt(pdf.name)}${strip ? '_clean' : ''}.pdf`, data: await savePdf(doc) }]
    })
  const f = (k: keyof Meta, label: string) => (
    <Field label={label}>
      <Input value={meta?.[k] ?? ''} disabled={strip || !meta} onChange={(e) => setMeta((m) => m && { ...m, [k]: e.target.value })} />
    </Field>
  )
  return (
    <Workspace
      main={<>
        <FileBar name={pdf.name} size={pdf.bytes.length} pages={pdf.pages} onClear={() => { clear(); r.setResult(null) }} />
        <div className="grid grid-cols-2 gap-4 rounded-[var(--radius-card)] border border-line bg-panel p-5">
          {f('title', 'Title')}{f('author', 'Author')}{f('subject', 'Subject')}{f('keywords', 'Keywords (comma separated)')}{f('creator', 'Creator app')}{f('producer', 'Producer')}
        </div>
      </>}
      side={<>
        {r.result && <ResultCard files={r.result} onReset={() => r.setResult(null)} />}
        <OptionsPanel runLabel={strip ? 'Remove metadata' : 'Save metadata'} onRun={run} running={r.running}>
          <Check checked={strip} onChange={setStrip} label="Remove all metadata" hint="Clears document info and hidden XMP data." />
        </OptionsPanel>
      </>}
    />
  )
}
