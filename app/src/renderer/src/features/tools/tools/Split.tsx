import { useMemo, useState } from 'react'
import { Field, Input } from '@/components/ui'
import { stripExt } from '@/lib/pdf'
import { FileBar, OptionsPanel, PageThumbGrid, PdfDrop, ResultCard, Segmented, SelectionBar, Workspace, useRunner, useSelection, useSinglePdf, Check } from '../components'
import { extractPages, loadLib, parseRanges, type OutFile } from '../lib'

type Mode = 'ranges' | 'every' | 'select'

export default function SplitTool() {
  const { pdf, loading, load, clear } = useSinglePdf()
  const [mode, setMode] = useState<Mode>('ranges')
  const [ranges, setRanges] = useState('')
  const [every, setEvery] = useState(1)
  const [separate, setSeparate] = useState(false)
  const pages = useMemo(() => (pdf ? Array.from({ length: pdf.pages }, (_, i) => i + 1) : []), [pdf])
  const s = useSelection(pages)
  const r = useRunner<OutFile[]>()

  if (!pdf) return <PdfDrop onFiles={(f) => { r.setResult(null); s.none(); load(f) }} loading={loading} />

  const base = stripExt(pdf.name)
  const groups = (): number[][] => {
    if (mode === 'ranges') return parseRanges(ranges, pdf.pages)
    if (mode === 'every') {
      const n = Math.max(1, Math.floor(every))
      const g: number[][] = []
      for (let i = 0; i < pdf.pages; i += n) g.push(Array.from({ length: Math.min(n, pdf.pages - i) }, (_, k) => i + k))
      return g
    }
    const sel = pages.filter((p) => s.has(p)).map((p) => p - 1)
    if (!sel.length) throw new Error('Select at least one page')
    return separate ? sel.map((p) => [p]) : [sel]
  }
  const label = (g: number[]): string => {
    const a = g[0] + 1
    const b = g[g.length - 1] + 1
    const contiguous = g.every((v, i) => i === 0 || v === g[i - 1] + 1)
    return a === b ? `p${a}` : contiguous ? `p${a}-${b}` : `pages`
  }

  const run = (): Promise<void> =>
    r.run(async () => {
      const src = await loadLib(pdf.bytes, pdf.name)
      const gs = groups()
      const out: OutFile[] = []
      for (const [i, g] of gs.entries()) {
        r.setProgress(`Creating file ${i + 1} of ${gs.length}…`)
        out.push({ name: `${base}_${String(i + 1).padStart(2, '0')}_${label(g)}.pdf`, data: await extractPages(src, g) })
      }
      return out
    })

  let preview = ''
  try {
    const n = mode === 'select' ? (separate ? s.sel.size : s.sel.size ? 1 : 0) : groups().length
    preview = `${n} file${n === 1 ? '' : 's'} will be created`
  } catch (e) {
    preview = mode === 'ranges' && !ranges.trim() ? '' : (e as Error).message
  }

  return (
    <Workspace
      main={
        <>
          <FileBar name={pdf.name} size={pdf.bytes.length} pages={pdf.pages} onClear={() => { clear(); r.setResult(null); s.none() }} />
          {mode === 'select' && <SelectionBar count={s.sel.size} total={pdf.pages} onAll={s.all} onNone={s.none} />}
          <PageThumbGrid doc={pdf.view} pages={pages} selected={mode === 'select' ? s.sel : undefined} onClick={mode === 'select' ? (p, e) => s.click(p, e) : undefined} width={120} />
        </>
      }
      side={
        <>
          {r.result && <ResultCard files={r.result} zipName={`${base}_split.zip`} onReset={() => r.setResult(null)} />}
          <OptionsPanel runLabel="Split PDF" onRun={run} running={r.running} progress={r.progress}
            note={preview ? <p className="text-xs text-muted">{preview}</p> : undefined}>
            <Segmented<Mode> label="Split by" value={mode} onChange={setMode} options={[
              { value: 'ranges', label: 'Ranges' }, { value: 'every', label: 'Every N' }, { value: 'select', label: 'Select' }
            ]} />
            {mode === 'ranges' && (
              <Field label="Page ranges" hint="Each comma-separated range becomes its own file, e.g. 1-3, 4-6, 7-">
                <Input value={ranges} onChange={(e) => setRanges(e.target.value)} placeholder="1-3, 5, 8-" autoFocus />
              </Field>
            )}
            {mode === 'every' && (
              <Field label="Pages per file">
                <Input type="number" min={1} max={pdf.pages} value={every} onChange={(e) => setEvery(Number(e.target.value) || 1)} />
              </Field>
            )}
            {mode === 'select' && (
              <Check checked={separate} onChange={setSeparate} label="One file per selected page" hint="Otherwise selected pages are extracted into a single PDF." />
            )}
          </OptionsPanel>
        </>
      }
    />
  )
}
