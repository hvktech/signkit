// Music, video and frame tools (bundled FFmpeg) plus on-device background removal (u2netp via ONNX Runtime).
// Inputs are file paths; outputs go next to the source with a free name. Originals are never changed.
import { ipcMain } from 'electron'
import { spawn } from 'child_process'
import { promises as fs } from 'fs'
import { basename, dirname, extname, join } from 'path'
import { bundledFfmpeg, modelPath } from '../vendor'

type Progress = (pct: number) => void
interface Probe { duration: number; width: number; height: number; hasAudio: boolean; hasVideo: boolean }

function ffmpegPath(): string {
  const p = bundledFfmpeg()
  if (!p) throw new Error('FFmpeg is missing from this installation. Reinstall SignKit.')
  return p
}
const secs = (t: string): number => { const [h, m, s] = t.split(':').map(Number); return h * 3600 + m * 60 + s }

/** Run FFmpeg; reports progress from "time=" against the input duration. */
function run(args: string[], duration = 0, progress: Progress = () => {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), ['-hide_banner', '-y', ...args], { windowsHide: true })
    let err = ''
    p.stderr.on('data', (d: Buffer) => {
      const s = d.toString()
      err = (err + s).slice(-8000)
      const m = /time=(\d+:\d+:\d+(?:\.\d+)?)/.exec(s)
      if (m && duration > 0) progress(Math.min(99, Math.round((secs(m[1]) / duration) * 100)))
    })
    p.on('error', reject)
    p.on('close', (code) => {
      if (code === 0) resolve(err)
      else {
        const line = err.split(/\r?\n/).filter((l) => /error|invalid|not|unable|failed/i.test(l)).pop()
        reject(new Error(line?.trim() || `FFmpeg failed (code ${code})`))
      }
    })
  })
}
async function probe(src: string): Promise<Probe> {
  const out = await new Promise<string>((resolve) => {
    const p = spawn(ffmpegPath(), ['-hide_banner', '-i', src], { windowsHide: true })
    let s = ''
    p.stderr.on('data', (d: Buffer) => { s += d.toString() })
    p.on('close', () => resolve(s))
    p.on('error', () => resolve(s))
  })
  const d = /Duration: (\d+:\d+:\d+(?:\.\d+)?)/.exec(out)
  const v = /Stream #[^\n]*Video:[^\n]*?(\d{2,5})x(\d{2,5})/.exec(out)
  return { duration: d ? secs(d[1]) : 0, width: v ? Number(v[1]) : 0, height: v ? Number(v[2]) : 0, hasAudio: /Stream #[^\n]*Audio:/.test(out), hasVideo: !!v }
}

async function freePath(dir: string, name: string): Promise<string> {
  const ext = extname(name), stem = basename(name, ext)
  for (let i = 1; i < 1000; i++) {
    const p = join(dir, i === 1 ? name : `${stem} (${i})${ext}`)
    try { await fs.access(p) } catch { return p }
  }
  throw new Error('Could not find a free file name')
}
const stemOf = (p: string): string => basename(p, extname(p))
const size = async (p: string): Promise<number> => (await fs.stat(p)).size
const fmt = (n: number): string => (n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
const dur = (s: number): string => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

/** H.264 (OpenH264) bitrate that looks good for a given output height. */
const h264Rate = (h: number): string => (h >= 2000 ? '14M' : h >= 1400 ? '9M' : h >= 1000 ? '6M' : h >= 700 ? '3500k' : h >= 470 ? '1800k' : '1000k')
const h264 = (h: number): string[] => ['-c:v', 'libopenh264', '-b:v', h264Rate(h), '-pix_fmt', 'yuv420p', '-allow_skip_frames', '1']
const AUDIO: Record<string, string[]> = {
  mp3: ['-c:a', 'libmp3lame', '-q:a', '2'],
  m4a: ['-c:a', 'aac', '-b:a', '192k'],
  wav: ['-c:a', 'pcm_s16le'],
  ogg: ['-c:a', 'libvorbis', '-q:a', '6'],
  flac: ['-c:a', 'flac']
}
const AUDIO_EXT = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|wma)$/i

export interface MediaResult { paths: string[]; title: string; sub: string; badge?: string }

export async function mediaOp(op: string, option: string | undefined, sources: string[], progress: Progress): Promise<MediaResult> {
  const src = sources[0]
  const dir = dirname(src)
  switch (op) {
    case 'audio': { // convert / extract audio
      const ext = option && AUDIO[option] ? option : 'mp3'
      const paths: string[] = []
      for (const s of sources) {
        const p = await probe(s)
        if (!p.hasAudio) throw new Error(`${basename(s)} has no sound`)
        const out = await freePath(dir, `${stemOf(s)}.${ext}`)
        await run(['-i', s, '-vn', ...AUDIO[ext], out], p.duration, progress)
        paths.push(out)
      }
      return { paths, title: `Saved as ${ext.toUpperCase()}`, sub: `${paths.length} file${paths.length > 1 ? 's' : ''} · ${fmt(await size(paths[0]))}` }
    }
    case 'tune': {
      const af = option === 'trim'
        ? 'silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse'
        : option === 'fast' ? 'atempo=1.25' : option === 'slow' ? 'atempo=0.8' : 'loudnorm=I=-16:TP=-1.5:LRA=11'
      const label = option === 'trim' ? 'silence-trimmed' : option === 'fast' ? '1.25x' : option === 'slow' ? '0.8x' : 'normalized'
      const paths: string[] = []
      for (const s of sources) {
        const p = await probe(s)
        const isAudio = AUDIO_EXT.test(s)
        const ext = isAudio ? extname(s).slice(1).toLowerCase() : 'mp4'
        const out = await freePath(dir, `${stemOf(s)}_${label}.${ext}`)
        const speedV = option === 'fast' ? ['-filter:v', 'setpts=PTS/1.25'] : option === 'slow' ? ['-filter:v', 'setpts=PTS/0.8'] : []
        const v = p.hasVideo ? (speedV.length ? [...speedV, ...h264(p.height)] : ['-c:v', 'copy']) : ['-vn']
        const a = isAudio && AUDIO[ext] ? AUDIO[ext] : isAudio ? [] : ['-c:a', 'aac', '-b:a', '192k']
        await run(['-i', s, ...v, '-af', af, ...a, out], p.duration, progress)
        paths.push(out)
      }
      const names: Record<string, string> = { normalize: 'Volume normalized', trim: 'Silence trimmed', fast: 'Sped up 1.25×', slow: 'Slowed to 0.8×' }
      return { paths, title: names[option ?? 'normalize'] ?? 'Done', sub: paths.map((x) => basename(x)).join(', ') }
    }
    case 'video': { // convert to mp4 / webm
      const ext = option === 'webm' ? 'webm' : 'mp4'
      const paths: string[] = []
      for (const s of sources) {
        const p = await probe(s)
        const out = await freePath(dir, `${stemOf(s)}.${ext}`)
        const v = ext === 'webm'
          ? ['-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', '-c:a', 'libopus', '-b:a', '128k']
          : [...h264(p.height), '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart']
        await run(['-i', s, ...v, out], p.duration, progress)
        paths.push(out)
      }
      return { paths, title: `Converted to ${ext.toUpperCase()}`, sub: `${fmt(await size(paths[0]))}${sources.length > 1 ? ` · ${sources.length} files` : ''}` }
    }
    case 'shrink': { // compress video
      const target = option === '480' ? 480 : option === '1080' ? 1080 : 720
      const paths: string[] = []
      let before = 0, after = 0
      for (const s of sources) {
        const p = await probe(s)
        const h = Math.min(target, p.height || target)
        const out = await freePath(dir, `${stemOf(s)}_${h}p.mp4`)
        const rate = option === 'small' ? '600k' : h >= 1000 ? '3500k' : h >= 700 ? '1800k' : '900k'
        await run(['-i', s, '-vf', `scale=-2:${option === 'small' ? Math.min(480, p.height || 480) : h}`, '-c:v', 'libopenh264', '-b:v', rate, '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out], p.duration, progress)
        before += await size(s); after += await size(out)
        paths.push(out)
      }
      const pct = before ? Math.round((1 - after / before) * 100) : 0
      return { paths, title: 'Video compressed', sub: `${fmt(before)} → ${fmt(after)}`, badge: pct > 0 ? `${pct}% smaller` : 'No smaller' }
    }
    case 'gif': {
      const [w, fps] = option === 'small' ? [320, 10] : option === 'hd' ? [720, 15] : [480, 12]
      const p = await probe(src)
      const out = await freePath(dir, `${stemOf(src)}.gif`)
      await run(['-i', src, '-vf', `fps=${fps},scale=${w}:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5`, '-loop', '0', out], p.duration, progress)
      return { paths: [out], title: 'GIF created', sub: `${w}px · ${fps} fps · ${dur(p.duration)} · ${fmt(await size(out))}` }
    }
    case 'mute': {
      const paths: string[] = []
      for (const s of sources) {
        const out = await freePath(dir, `${stemOf(s)}_muted${extname(s)}`)
        await run(['-i', s, '-an', '-c:v', 'copy', out])
        paths.push(out)
      }
      return { paths, title: 'Sound removed', sub: paths.map((x) => basename(x)).join(', ') }
    }
    case 'vrotate': {
      const vf = option === '270' ? 'transpose=2' : option === '180' ? 'transpose=1,transpose=1' : 'transpose=1'
      const paths: string[] = []
      for (const s of sources) {
        const p = await probe(s)
        const out = await freePath(dir, `${stemOf(s)}_rotated.mp4`)
        await run(['-i', s, '-vf', vf, ...h264(Math.max(p.width, p.height)), '-c:a', 'copy', '-movflags', '+faststart', out], p.duration, progress)
        paths.push(out)
      }
      return { paths, title: 'Video rotated', sub: paths.map((x) => basename(x)).join(', ') }
    }
    case 'frames': {
      const p = await probe(src)
      if (option === 'thumb') {
        const out = await freePath(dir, `${stemOf(src)}_thumbnail.png`)
        await run(['-ss', String(Math.max(0, p.duration * 0.1)), '-i', src, '-frames:v', '1', out])
        return { paths: [out], title: 'Thumbnail saved', sub: `${p.width}×${p.height} PNG` }
      }
      const every = Number(option) || 1
      const folder = await freePath(dir, `${stemOf(src)}_frames`)
      await fs.mkdir(folder)
      await run(['-i', src, '-vf', `fps=1/${every}`, '-q:v', '2', join(folder, 'frame_%04d.jpg')], p.duration, progress)
      const count = (await fs.readdir(folder)).length
      return { paths: [folder], title: 'Frames saved', sub: `${count} images, one every ${every}s` }
    }
    case 'slideshow': {
      const per = Number(option) || 3
      const out = await freePath(dir, `${stemOf(src)}_slideshow.mp4`)
      // each image is a looped input held for `per` seconds, fitted onto a 1920×1080 black frame, then joined
      const inputs = sources.flatMap((s) => ['-loop', '1', '-t', String(per), '-i', s])
      const fit = sources.map((_, i) =>
        `[${i}:v]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=30,format=yuv420p[v${i}]`).join(';')
      const join = sources.map((_, i) => `[v${i}]`).join('') + `concat=n=${sources.length}:v=1:a=0[out]`
      await run([...inputs, '-filter_complex', `${fit};${join}`, '-map', '[out]', ...h264(1080), '-movflags', '+faststart', out], per * sources.length, progress)
      return { paths: [out], title: 'Slideshow created', sub: `${sources.length} images · ${per}s each · ${dur(per * sources.length)}` }
    }
  }
  throw new Error(`Unknown media tool: ${op}`)
}

// ---- Background removal (u2netp, 320×320) ----
let session: Promise<import('onnxruntime-node').InferenceSession> | null = null
async function cutout(input: Float32Array): Promise<Float32Array> {
  const ort = await import('onnxruntime-node')
  session ??= ort.InferenceSession.create(modelPath('u2netp.onnx'))
  const s = await session
  const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, 320, 320]) })
  return out[s.outputNames[0]].data as Float32Array
}

export function registerMediaIpc(): void {
  ipcMain.handle('media:run', (e, a: { op: string; option?: string; sources: string[] }) =>
    mediaOp(a.op, a.option, a.sources, (pct) => { if (!e.sender.isDestroyed()) e.sender.send('media:progress', pct) }))
  ipcMain.handle('media:cutout', (_e, input: Float32Array) => cutout(new Float32Array(input)))
}
