// PDF helpers that run in the main process: compression engine (pdf-lib + nativeImage) and the bundled qpdf.
import { ipcMain } from 'electron'
import { bundledQpdf } from '../vendor'
import { compressPdf, QPDF_OPTIMIZE, type CompressPreset } from '../pdf/compress'
import { qpdfTransform } from '../pdf/qpdf'
import { preparePdfA } from '../pdf/pdfa'

function asBytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array && v.length > 4) {
    if (!Buffer.from(v.subarray(0, 1024)).toString('latin1').includes('%PDF-')) throw new Error('Not a PDF file')
    return v
  }
  throw new Error('Invalid PDF data')
}

/** Like asBytes but tolerant of a damaged/missing header (for repair). */
function asAnyBytes(v: unknown): Uint8Array {
  if (v instanceof Uint8Array && v.length > 4) return v
  throw new Error('Invalid file data')
}

function asPassword(v: unknown, allowEmpty = false): string {
  if (typeof v !== 'string') throw new Error('Invalid password')
  if (!allowEmpty && !v) throw new Error('Password is required')
  if (v.length > 127) throw new Error('Password is too long')
  if (/[\0\r\n]/.test(v)) throw new Error('Password contains invalid characters')
  return v
}

const PRESETS: CompressPreset[] = ['light', 'recommended', 'strong', 'extreme']

export function registerPdfIpc(): void {
  ipcMain.handle('pdf:engine', () => ({ qpdf: !!bundledQpdf() }))

  ipcMain.handle('pdf:compress', async (e, args: { data: Uint8Array; preset: CompressPreset; grayscale?: boolean; removeAttachments?: boolean; linearize?: boolean }) => {
    const data = asBytes(args?.data)
    const preset = PRESETS.includes(args?.preset) ? args.preset : 'recommended'
    let last = -1
    return compressPdf(data, { preset, grayscale: !!args?.grayscale, removeAttachments: !!args?.removeAttachments, linearize: !!args?.linearize },
      (pct, label) => {
        if (pct === last || e.sender.isDestroyed()) return
        last = pct
        e.sender.send('pdf:progress', { pct, label })
      })
  })

  ipcMain.handle('pdf:encrypt', async (_e, args: {
    data: Uint8Array; userPassword: string; ownerPassword?: string
    allowPrint?: boolean; allowCopy?: boolean; allowEdit?: boolean
  }) => {
    const data = asBytes(args?.data)
    const user = asPassword(args?.userPassword)
    const owner = args?.ownerPassword ? asPassword(args.ownerPassword) : user
    const yn = (v: boolean | undefined): string => (v === false ? 'n' : 'y')
    const r = await qpdfTransform(data, (inp, out) => [
      '--encrypt', `--user-password=${user}`, `--owner-password=${owner}`, '--bits=256',
      `--print=${args?.allowPrint === false ? 'none' : 'full'}`,
      `--extract=${yn(args?.allowCopy)}`, `--accessibility=y`,
      `--modify=${args?.allowEdit === false ? 'none' : 'all'}`,
      `--annotate=${yn(args?.allowEdit)}`, `--form=${yn(args?.allowEdit)}`, `--assemble=${yn(args?.allowEdit)}`,
      '--', inp, out
    ])
    return r.data
  })

  ipcMain.handle('pdf:decrypt', async (_e, args: { data: Uint8Array; password: string }) => {
    const data = asBytes(args?.data)
    const pw = asPassword(args?.password, true)
    const r = await qpdfTransform(data, (inp, out) => [`--password=${pw}`, '--decrypt', '--', inp, out])
    return r.data
  })

  ipcMain.handle('pdf:repair', async (_e, args: { data: Uint8Array }) => {
    const data = asAnyBytes(args?.data)
    const r = await qpdfTransform(data, (inp, out) => ['--object-streams=preserve', '--', inp, out], { acceptErrors: true })
    return { data: r.data, warnings: r.warnings.slice(0, 50) }
  })

  ipcMain.handle('pdf:linearize', async (_e, args: { data: Uint8Array; optimize?: boolean }) => {
    const data = asBytes(args?.data)
    const r = await qpdfTransform(data, (inp, out) => [...(args?.optimize ? QPDF_OPTIMIZE : []), '--linearize', '--', inp, out])
    return r.data
  })

  ipcMain.handle('pdf:pdfa', async (_e, args: { data: Uint8Array }) => preparePdfA(asBytes(args?.data)))
}
