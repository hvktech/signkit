// OCR → searchable PDF. Pages are rendered here, recognized offline in the main process.
import { useEffect, useMemo, useState } from 'react'
import { Field, Select } from '@/components/ui'
import { pageToImage, stripExt, type PdfDoc } from '@/lib/pdf'
import { Check, FileBar, Notice, OptionsPanel, PageThumbGrid, PdfDrop, ResultCard, Workspace, useRunner, useSinglePdf } from '../components'
import { tick, type OutFile } from '../lib'

interface OcrWord { text: string; x0: number; y0: number; x1: number; y1: number }
interface OcrPageResult { text: string; words: OcrWord[]; imgWidth: number; imgHeight: number; confidence: number }

const LANG_NAMES: Record<string, string> = {
  eng: 'English', deu: 'German', fra: 'French', spa: 'Spanish', ita: 'Italian', por: 'Portuguese', nld: 'Dutch',
  pol: 'Polish', rus: 'Russian', jpn: 'Japanese', chi_sim: 'Chinese (Simplified)', chi_tra: 'Chinese (Traditional)', kor: 'Korean', ara: 'Arabic', hin: 'Hindi', tur: 'Turkish', swe: 'Swedish'
}

async function hasText(doc: PdfDoc, p: number): Promise<boolean> {
  const page = await doc.getPage(p)
  const tc = await page.getTextContent()
  return tc.items.some((i) => 'str' in i && i.str.trim().length > 0)
}

export default function OcrTool() {
  const { pdf, loading, load, clear } = useSinglePdf()
  const pages = useMemo(() => Array.from({ length: pdf?.pages ?? 0 }, (_, i) => i + 1), [pdf])
  const [langs, setLangs] = useState<string[]>(['eng'])
  const [dir, setDir] = useState('')
  const [lang, setLang] = useState('eng')
  const [skip, setSkip] = useState(true)
  const [stats, setStats] = useState<{ done: number; skipped: number; words: number } | null>(null)
  const r = useRunner<OutFile[]>()

  useEffect(() => {
    window.api.invoke<{ langs: string[]; dir: string }>('convert:ocrLangs').then((x) => {
      if (x.langs.length) setLangs(x.langs)
      setDir(x.dir)
    }).catch(() => {})
  }, [])

  if (!pdf) return <PdfDrop onFiles={(f) => { r.setResult(null); setStats(null); load(f) }} loading={loading} />

  const run = (): Promise<void> =>
    r.run(async () => {
      setStats(null)
      let label = 'Starting OCR engine…'
      r.setProgress(label)
      const off = window.api.on('convert:progress', (m) => {
        const { status, progress } = m as { status: string; progress: number }
        if (status === 'recognizing text') r.setProgress(`${label} ${Math.round(progress * 100)}%`)
      })
      try {
        await window.api.invoke('convert:ocrStart', { lang })
        const out: { index: number; imgWidth: number; imgHeight: number; words: OcrWord[] }[] = []
        let skipped = 0, words = 0
        for (const p of pages) {
          label = `Page ${p} of ${pdf.pages}…`
          r.setProgress(label)
          if (skip && (await hasText(pdf.view, p))) { skipped++; continue }
          const img = await pageToImage(pdf.view, p, 300, 'image/png')
          const res = await window.api.invoke<OcrPageResult>('convert:ocrPage', { png: img.bytes })
          words += res.words.length
          out.push({ index: p - 1, imgWidth: res.imgWidth, imgHeight: res.imgHeight, words: res.words })
          await tick()
        }
        if (!out.length) throw new Error('Every page already has text — nothing to OCR.')
        r.setProgress('Building searchable PDF…')
        const data = await window.api.invoke<Uint8Array>('convert:ocrBuild', { pdf: pdf.bytes, pages: out })
        setStats({ done: out.length, skipped, words })
        return [{ name: `${stripExt(pdf.name)}_ocr.pdf`, data }]
      } finally {
        off()
        window.api.invoke('convert:ocrEnd').catch(() => {})
      }
    })

  return (
    <Workspace
      main={<>
        <FileBar name={pdf.name} size={pdf.bytes.length} pages={pdf.pages} onClear={() => { clear(); r.setResult(null); setStats(null) }} />
        <PageThumbGrid doc={pdf.view} pages={pages} width={120} />
      </>}
      side={<>
        {r.result && (
          <ResultCard
            files={r.result}
            onReset={() => r.setResult(null)}
            extra={stats && <p className="text-[13px] text-muted">{stats.done} page{stats.done === 1 ? '' : 's'} recognized · {stats.words} words{stats.skipped ? ` · ${stats.skipped} skipped` : ''}</p>}
          />
        )}
        <OptionsPanel runLabel="Make searchable" onRun={run} running={r.running} progress={r.progress}
          note={<p className="text-xs text-muted">Runs on this computer. Nothing is uploaded.</p>}>
          <Field label="Document language">
            <Select value={lang} onChange={setLang} options={langs.map((l) => ({ value: l, label: (LANG_NAMES[l] ?? l) + (l === 'eng' ? ' (built in)' : '') }))} />
          </Field>
          <Check checked={skip} onChange={setSkip} label="Skip pages that already have text" hint="Faster, and keeps existing text as is." />
          <Notice>
            To add a language, put its <span className="font-mono text-xs">.traineddata</span> file in{' '}
            <span className="break-all font-mono text-xs">{dir || 'the tessdata folder'}</span> and reopen this tool.
          </Notice>
        </OptionsPanel>
      </>}
    />
  )
}
