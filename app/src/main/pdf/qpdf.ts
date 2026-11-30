// Thin wrapper around the bundled qpdf binary. All work happens on temp files that are always removed.
import { execFile } from 'child_process'
import { promises as fs, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { randomBytes } from 'crypto'
import { bundledQpdf } from '../vendor'

export interface QpdfResult { code: number; stderr: string }

export function qpdfPath(): string {
  const p = bundledQpdf()
  if (!p) throw new Error('The PDF engine (qpdf) is missing from this installation. Please reinstall SignKit.')
  return p
}

export function runQpdf(args: string[]): Promise<QpdfResult> {
  const exe = qpdfPath()
  return new Promise((resolve) => {
    execFile(exe, args, { windowsHide: true, timeout: 5 * 60_000, maxBuffer: 16 * 1024 * 1024 }, (err, _out, stderr) => {
      let code = 0
      if (err) {
        const c = (err as { code?: unknown }).code
        code = typeof c === 'number' ? c : 1
      }
      resolve({ code, stderr: String(stderr ?? '') })
    })
  })
}

/** Write input to a temp file, run qpdf with args built from (in, out), return output bytes + warnings. */
export async function qpdfTransform(
  data: Uint8Array,
  build: (inp: string, out: string) => string[],
  opts: { acceptErrors?: boolean } = {}
): Promise<{ data: Uint8Array; warnings: string[] }> {
  const id = randomBytes(8).toString('hex')
  const inp = join(tmpdir(), `signkit-${id}-in.pdf`)
  const out = join(tmpdir(), `signkit-${id}-out.pdf`)
  try {
    await fs.writeFile(inp, data)
    const r = await runQpdf(build(inp, out))
    // 0 = ok, 3 = ok with warnings, 2 = error
    const produced = existsSync(out) && (await fs.stat(out)).size > 0
    if ((r.code !== 0 && r.code !== 3 && !(opts.acceptErrors && produced)) || !produced) {
      const msg = r.stderr.replaceAll(inp, 'input').trim()
      if (/invalid password|password/i.test(msg)) throw new Error('Incorrect password')
      throw new Error('PDF engine error: ' + (msg.slice(0, 300) || `exit code ${r.code}`))
    }
    const warnings = r.stderr
      .split(/\r?\n/)
      .map((l) => l.replaceAll(inp, 'input').replace(/^WARNING:\s*/i, '').trim())
      .filter((l) => l && !/operation succeeded with warnings/i.test(l))
    return { data: new Uint8Array(await fs.readFile(out)), warnings }
  } finally {
    await fs.rm(inp, { force: true })
    await fs.rm(out, { force: true })
  }
}
