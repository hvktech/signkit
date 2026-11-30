// PDF helpers that need native tools (Ghostscript / qpdf). Everything runs locally on temp files.
import { ipcMain } from 'electron'
import { execFile } from 'child_process'
import { promises as fs, existsSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join, delimiter } from 'path'
import { randomBytes } from 'crypto'

interface ToolPaths { ghostscript: string | null; qpdf: string | null }
let cached: ToolPaths | null = null

function findOnPath(names: string[]): string | null {
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  const exts = process.platform === 'win32' ? ['.exe', ''] : ['']
  for (const d of dirs)
    for (const n of names)
      for (const e of exts) {
        const p = join(d, n + e)
        if (existsSync(p)) return p
      }
  return null
}

function findInProgramFiles(vendorDir: string, exeNames: string[], sub = 'bin'): string | null {
  if (process.platform !== 'win32') return null
  const roots = [process.env['ProgramFiles'], process.env['ProgramFiles(x86)'], 'C:\\Program Files', 'C:\\Program Files (x86)']
  for (const r of roots) {
    if (!r) continue
    const base = join(r, vendorDir)
    if (!existsSync(base)) continue
    let versions: string[] = []
    try { versions = readdirSync(base).sort().reverse() } catch { continue }
    for (const v of versions)
      for (const n of exeNames) {
        const p = join(base, v, sub, n)
        if (existsSync(p)) return p
      }
    for (const n of exeNames) {
      const p = join(base, sub, n)
      if (existsSync(p)) return p
    }
  }
  return null
}

function detectTools(): ToolPaths {
  if (cached) return cached
  const ghostscript =
    findOnPath(['gswin64c', 'gswin32c', 'gs']) ?? findInProgramFiles('gs', ['gswin64c.exe', 'gswin32c.exe'])
  const qpdf = findOnPath(['qpdf']) ?? findInProgramFiles('qpdf', ['qpdf.exe']) ?? findInProgramFiles('', ['qpdf.exe'])
  cached = { ghostscript, qpdf }
  return cached
}

function run(cmd: string, args: string[]): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: 5 * 60_000, maxBuffer: 16 * 1024 * 1024 }, (err, _out, stderr) => {
      const code = err ? (typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number' ? Number((err as { code?: number }).code) : 1) : 0
      resolve({ code, stderr: String(stderr ?? '') })
    })
  })
}

/** Write input to a temp file, run fn(in, out), read output, always clean up. */
async function withTemp(data: Uint8Array, fn: (inp: string, out: string) => Promise<void>): Promise<Uint8Array> {
  const id = randomBytes(8).toString('hex')
  const inp = join(tmpdir(), `signkit-${id}-in.pdf`)
  const out = join(tmpdir(), `signkit-${id}-out.pdf`)
  try {
    await fs.writeFile(inp, data)
    await fn(inp, out)
    return new Uint8Array(await fs.readFile(out))
  } finally {
    await fs.rm(inp, { force: true })
    await fs.rm(out, { force: true })
  }
}

function asBytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array && v.length > 4) {
    if (Buffer.from(v.subarray(0, 5)).toString('latin1') !== '%PDF-') {
      // Some PDFs have leading junk; accept if header appears within first 1KB.
      if (!Buffer.from(v.subarray(0, 1024)).toString('latin1').includes('%PDF-')) throw new Error('Not a PDF file')
    }
    return v
  }
  throw new Error('Invalid PDF data')
}

function asPassword(v: unknown, allowEmpty = false): string {
  if (typeof v !== 'string') throw new Error('Invalid password')
  if (!allowEmpty && !v) throw new Error('Password is required')
  if (v.length > 127) throw new Error('Password is too long')
  if (/[\0\r\n]/.test(v)) throw new Error('Password contains invalid characters')
  return v
}

export function registerPdfIpc(): void {
  ipcMain.handle('pdf:tools', () => {
    cached = null
    return detectTools()
  })

  ipcMain.handle('pdf:gsCompress', async (_e, args: { data: Uint8Array; level: string }) => {
    const data = asBytes(args?.data)
    const level = args?.level === 'screen' ? '/screen' : '/ebook'
    const gs = detectTools().ghostscript
    if (!gs) throw new Error('Ghostscript is not installed')
    return withTemp(data, async (inp, out) => {
      const r = await run(gs, [
        '-sDEVICE=pdfwrite', '-dCompatibilityLevel=1.5', `-dPDFSETTINGS=${level}`,
        '-dNOPAUSE', '-dQUIET', '-dBATCH', '-dSAFER', '-dDetectDuplicateImages=true',
        `-sOutputFile=${out}`, inp
      ])
      if (r.code !== 0 || !existsSync(out)) throw new Error('Ghostscript failed: ' + (r.stderr.trim().slice(0, 300) || 'unknown error'))
    })
  })

  ipcMain.handle('pdf:encrypt', async (_e, args: { data: Uint8Array; userPassword: string; ownerPassword?: string }) => {
    const data = asBytes(args?.data)
    const user = asPassword(args?.userPassword)
    const owner = args?.ownerPassword ? asPassword(args.ownerPassword) : user
    const { qpdf, ghostscript } = detectTools()
    if (qpdf)
      return withTemp(data, async (inp, out) => {
        const r = await run(qpdf, ['--encrypt', user, owner, '256', '--', inp, out])
        // qpdf exit code 3 = success with warnings
        if ((r.code !== 0 && r.code !== 3) || !existsSync(out)) throw new Error('qpdf failed: ' + r.stderr.trim().slice(0, 300))
      })
    if (ghostscript)
      return withTemp(data, async (inp, out) => {
        const r = await run(ghostscript, [
          '-sDEVICE=pdfwrite', '-dNOPAUSE', '-dQUIET', '-dBATCH', '-dSAFER',
          `-sOwnerPassword=${owner}`, `-sUserPassword=${user}`, '-dEncryptionR=3', '-dKeyLength=128', '-dPermissions=-4',
          `-sOutputFile=${out}`, inp
        ])
        if (r.code !== 0 || !existsSync(out)) throw new Error('Ghostscript failed: ' + r.stderr.trim().slice(0, 300))
      })
    throw new Error('NO_TOOL')
  })

  ipcMain.handle('pdf:decrypt', async (_e, args: { data: Uint8Array; password: string }) => {
    const data = asBytes(args?.data)
    const pw = asPassword(args?.password, true)
    const { qpdf, ghostscript } = detectTools()
    if (qpdf)
      return withTemp(data, async (inp, out) => {
        const r = await run(qpdf, [`--password=${pw}`, '--decrypt', '--', inp, out])
        if ((r.code !== 0 && r.code !== 3) || !existsSync(out)) {
          if (/password/i.test(r.stderr)) throw new Error('Incorrect password')
          throw new Error('qpdf failed: ' + r.stderr.trim().slice(0, 300))
        }
      })
    if (ghostscript)
      return withTemp(data, async (inp, out) => {
        const r = await run(ghostscript, [
          '-sDEVICE=pdfwrite', '-dNOPAUSE', '-dQUIET', '-dBATCH', '-dSAFER',
          `-sPDFPassword=${pw}`, `-sOutputFile=${out}`, inp
        ])
        if (r.code !== 0 || !existsSync(out)) throw new Error('Ghostscript failed: ' + r.stderr.trim().slice(0, 300))
      })
    throw new Error('NO_TOOL')
  })
}
