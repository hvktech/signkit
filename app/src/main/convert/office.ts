// Office → PDF. Engines, in order: bundled LibreOffice → installed LibreOffice → Microsoft Office (COM via PowerShell).
import { execFile } from 'child_process'
import { existsSync, promises as fs } from 'fs'
import { tmpdir } from 'os'
import { basename, extname, join } from 'path'
import { randomBytes } from 'crypto'
import { pathToFileURL } from 'url'
import { bundledSoffice } from '../vendor'

export const OFFICE_EXTS = ['doc', 'docx', 'odt', 'rtf', 'txt', 'xls', 'xlsx', 'ods', 'csv', 'ppt', 'pptx', 'odp']
export type OfficeEngine = 'libreoffice-bundled' | 'libreoffice' | 'msoffice'
export interface OfficeEngines { bundled: string | null; libreoffice: string | null; msoffice: { word: boolean; excel: boolean; powerpoint: boolean } }

const TIMEOUT = 3 * 60 * 1000
const WORD = ['doc', 'docx', 'odt', 'rtf', 'txt']
const EXCEL = ['xls', 'xlsx', 'ods', 'csv']

function installedSoffice(): string | null {
  if (process.platform !== 'win32') return ['/usr/bin/soffice', '/Applications/LibreOffice.app/Contents/MacOS/soffice'].find((p) => existsSync(p)) ?? null
  const roots = [process.env['ProgramFiles'], process.env['ProgramFiles(x86)'], 'C:\\Program Files', 'C:\\Program Files (x86)']
  for (const r of roots) {
    if (!r) continue
    const p = join(r, 'LibreOffice', 'program', 'soffice.exe')
    if (existsSync(p)) return p
  }
  return null
}

function run(file: string, args: string[], timeout = TIMEOUT): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error((String(stderr) || String(stdout) || err.message).trim().slice(0, 500) || 'Conversion failed'))
      else resolve(String(stdout))
    })
  })
}

let msCache: OfficeEngines['msoffice'] | null = null
async function detectMsOffice(): Promise<OfficeEngines['msoffice']> {
  if (msCache) return msCache
  if (process.platform !== 'win32') return (msCache = { word: false, excel: false, powerpoint: false })
  const check = (prog: string): Promise<boolean> => run('reg', ['query', `HKCR\\${prog}\\CLSID`], 15000).then(() => true, () => false)
  const [word, excel, powerpoint] = await Promise.all([check('Word.Application'), check('Excel.Application'), check('PowerPoint.Application')])
  return (msCache = { word, excel, powerpoint })
}

export async function officeEngines(): Promise<OfficeEngines> {
  return { bundled: bundledSoffice(), libreoffice: installedSoffice(), msoffice: await detectMsOffice() }
}

async function viaSoffice(soffice: string, input: string, dir: string): Promise<Uint8Array> {
  const out = join(dir, 'out')
  await fs.mkdir(out, { recursive: true })
  await run(soffice, [
    '--headless', '--norestore', '--nolockcheck', '--nodefault', '--nofirststartwizard',
    `-env:UserInstallation=${pathToFileURL(join(dir, 'profile')).href}`,
    '--convert-to', 'pdf', '--outdir', out, input
  ])
  const pdf = join(out, basename(input, extname(input)) + '.pdf')
  if (!existsSync(pdf)) throw new Error('LibreOffice did not produce a PDF')
  return new Uint8Array(await fs.readFile(pdf))
}

const psQuote = (s: string): string => "'" + s.replace(/'/g, "''") + "'"

async function viaMsOffice(input: string, dir: string, ext: string): Promise<Uint8Array> {
  const out = join(dir, 'out.pdf')
  const i = psQuote(input)
  const o = psQuote(out)
  let body: string
  if (WORD.includes(ext))
    body = `$app = New-Object -ComObject Word.Application; $app.Visible = $false; $app.DisplayAlerts = 0
try { $d = $app.Documents.Open(${i}, $false, $true, $false); $d.ExportAsFixedFormat(${o}, 17); $d.Close(0) } finally { $app.Quit() }`
  else if (EXCEL.includes(ext))
    body = `$app = New-Object -ComObject Excel.Application; $app.Visible = $false; $app.DisplayAlerts = $false
try { $w = $app.Workbooks.Open(${i}, 0, $true); $w.ExportAsFixedFormat(0, ${o}); $w.Close($false) } finally { $app.Quit() }`
  else
    body = `$app = New-Object -ComObject PowerPoint.Application
try { $p = $app.Presentations.Open(${i}, -1, 0, 0); $p.SaveAs(${o}, 32); $p.Close() } finally { $app.Quit() }`
  const script = join(dir, 'convert.ps1')
  // BOM so Windows PowerShell 5.1 reads non-ASCII paths correctly.
  await fs.writeFile(script, '\ufeff$ErrorActionPreference = \'Stop\'\r\n' + body + '\r\n', 'utf8')
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script])
  if (!existsSync(out)) throw new Error('Microsoft Office did not produce a PDF')
  return new Uint8Array(await fs.readFile(out))
}

export async function officeToPdf(name: string, data: Uint8Array): Promise<{ data: Uint8Array; engine: OfficeEngine }> {
  const ext = extname(name).slice(1).toLowerCase()
  if (!OFFICE_EXTS.includes(ext)) throw new Error(`Unsupported file type: .${ext}`)
  const dir = join(tmpdir(), 'signkit-office-' + randomBytes(6).toString('hex'))
  await fs.mkdir(dir, { recursive: true })
  try {
    const safe = basename(name).replace(/[^\w.\- ]+/g, '_') || `document.${ext}`
    const input = join(dir, safe)
    await fs.writeFile(input, data)
    const bundled = bundledSoffice()
    if (bundled) return { data: await viaSoffice(bundled, input, dir), engine: 'libreoffice-bundled' }
    const lo = installedSoffice()
    if (lo) return { data: await viaSoffice(lo, input, dir), engine: 'libreoffice' }
    const ms = await detectMsOffice()
    const ok = WORD.includes(ext) ? ms.word : EXCEL.includes(ext) ? ms.excel : ms.powerpoint
    if (ok) return { data: await viaMsOffice(input, dir, ext), engine: 'msoffice' }
    throw new Error('No converter found. Install LibreOffice or Microsoft Office to convert this file.')
  } finally {
    fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 }).catch(() => {})
  }
}
