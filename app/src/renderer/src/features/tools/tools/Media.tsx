// Image, music and video tools: the same engine as the desktop dial, run from the app.
import { useState } from 'react'
import { CheckCircle2, ExternalLink, FolderOpen, Upload, X } from 'lucide-react'
import { Badge, Button, Card, toast } from '@/components/ui'
import { formatBytes } from '@/lib/pdf'
import { Notice, OptionsPanel, Workspace } from '../components'
import { actionById, kindOf, optionsOf, runAction, type ActionId, type DroppedFile, type Kind, type Result } from '../../desktop/actions'

const api = window.api
const EXT: Record<string, string> = {
  image: '.png,.jpg,.jpeg,.webp,.gif,.bmp,.tif,.tiff',
  audio: '.mp3,.m4a,.wav,.ogg,.flac,.aac,.wma,.opus',
  video: '.mp4,.mov,.mkv,.webm,.avi,.wmv,.m4v'
}

export interface MediaSpec { action: ActionId; kinds: Kind[]; multiple?: boolean; what: string }
type Picked = DroppedFile & { size: number }

export function makeMediaTool(spec: MediaSpec) {
  return function MediaTool() {
    const def = actionById(spec.action)!
    const [files, setFiles] = useState<Picked[]>([])
    const opts = optionsOf(def, files.length ? files.map((f) => f.kind) : [spec.kinds[0]])
    const [option, setOption] = useState<string | undefined>(undefined)
    const chosen = opts?.some((o) => o.id === option) ? option : opts?.[0]?.id
    const [running, setRunning] = useState(false)
    const [progress, setProgress] = useState('')
    const [result, setResult] = useState<Result | null>(null)
    const accept = spec.kinds.map((k) => EXT[k] ?? '').join(',')

    const add = async (list: FileList | null): Promise<void> => {
      if (!list?.length) return
      const next: Picked[] = []
      let skipped = 0
      for (const f of Array.from(list)) {
        const kind = kindOf(f.name, f.type)
        const path = api.pathForFile(f)
        if (!path || !spec.kinds.includes(kind)) { skipped++; continue }
        // Big music/video files are read by FFmpeg straight from disk
        const data = kind === 'audio' || kind === 'video' ? new Uint8Array() : new Uint8Array(await f.arrayBuffer())
        next.push({ path, name: f.name, kind, data, size: f.size })
      }
      if (skipped) toast.error(`${skipped} file(s) skipped. This tool works with ${spec.what}.`)
      setFiles((s) => (spec.multiple ? [...s, ...next] : next.slice(0, 1)))
      setResult(null)
    }

    const run = async (): Promise<void> => {
      setRunning(true); setResult(null); setProgress('Working…')
      try {
        setResult(await runAction(spec.action, files, (s) => setProgress(s), undefined, chosen))
      } catch (e) {
        toast.error(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e))
      } finally { setRunning(false) }
    }

    const picker = (
      <input type="file" className="hidden" accept={accept} multiple={spec.multiple}
        onChange={(e) => { void add(e.target.files).then(() => { e.target.value = '' }) }} />
    )
    if (!files.length)
      return (
        <label onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void add(e.dataTransfer.files) }}
          className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border-2 border-dashed border-orange/40 bg-panel px-6 py-14 text-center transition-colors hover:border-orange hover:bg-accent-soft/50">
          {picker}
          <div className="mb-1 grid size-14 place-items-center rounded-full bg-accent text-accent-ink shadow-glow"><Upload className="size-6" /></div>
          <div className="text-[15px] font-bold">Drop {spec.what} here or click to choose</div>
          <div className="text-xs text-muted">Processed on this computer. The result is saved next to the original.</div>
        </label>
      )

    const min = def.min ?? 1
    return (
      <Workspace
        main={
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between text-[13px] text-muted">
              <span>{files.length} file{files.length > 1 ? 's' : ''}</span>
              <label className="cursor-pointer font-semibold text-accent">{picker}{spec.multiple ? '+ Add files' : 'Choose another'}</label>
            </div>
            {files.map((f) => (
              <Card key={f.path} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-semibold">{f.name}</div>
                  <div className="text-xs text-muted">{formatBytes(f.size)}</div>
                </div>
                <button aria-label="Remove" className="text-muted hover:text-ink" onClick={() => { setFiles((s) => s.filter((x) => x.path !== f.path)); setResult(null) }}>
                  <X className="size-4" />
                </button>
              </Card>
            ))}
            {result && (
              <Card className="flex flex-col gap-3 p-4">
                <div className="flex items-center gap-2 text-[15px] font-bold"><CheckCircle2 className="size-5 text-ok" />{result.title}{result.badge && <Badge>{result.badge}</Badge>}</div>
                <div className="text-[13px] text-muted">{result.sub}</div>
                {result.paths.length > 0 && (
                  <div className="flex gap-2">
                    <Button size="sm" icon={<ExternalLink className="size-4" />} onClick={() => void api.invoke('quick:open', result.paths[0])}>Open</Button>
                    <Button size="sm" icon={<FolderOpen className="size-4" />} onClick={() => void api.invoke('shell:reveal', result.paths[0])}>Show in folder</Button>
                  </div>
                )}
              </Card>
            )}
          </div>
        }
        side={
          <OptionsPanel runLabel={def.hint} onRun={() => void run()} running={running} progress={progress}
            disabled={files.length < min} note={files.length < min ? <Notice>Add at least {min} files.</Notice> : undefined}>
            {opts && (
              <div className="flex flex-col gap-1.5">
                {opts.map((o) => (
                  <button key={o.id} onClick={() => setOption(o.id)}
                    className={`rounded-lg border px-3 py-2 text-left text-[13px] ${o.id === chosen ? 'border-orange bg-accent-soft font-semibold' : 'border-line hover:bg-sunken'}`}>
                    {o.hint}
                  </button>
                ))}
              </div>
            )}
          </OptionsPanel>
        }
      />
    )
  }
}
