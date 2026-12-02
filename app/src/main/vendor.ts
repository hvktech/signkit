// Locates tools bundled with SignKit (qpdf, LibreOffice, OCR data).
// Dev: <app>/vendor/...   Packaged: <resources>/vendor/... (electron-builder extraResources)
import { app } from 'electron'
import { join } from 'path'
import { existsSync } from 'fs'

export function vendorPath(...parts: string[]): string {
  const base = app.isPackaged ? join(process.resourcesPath, 'vendor') : join(app.getAppPath(), 'vendor')
  return join(base, ...parts)
}

export function bundledQpdf(): string | null {
  const p = vendorPath('qpdf', 'bin', process.platform === 'win32' ? 'qpdf.exe' : 'qpdf')
  return existsSync(p) ? p : null
}

export function bundledSoffice(): string | null {
  const p = vendorPath('libreoffice', 'program', process.platform === 'win32' ? 'soffice.exe' : 'soffice')
  return existsSync(p) ? p : null
}

export function bundledCloudflared(): string | null {
  const p = vendorPath('cloudflared', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared')
  return existsSync(p) ? p : null
}

export function tessdataDir(): string {
  return vendorPath('tessdata')
}

export function bundledFfmpeg(): string | null {
  const p = vendorPath('ffmpeg', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
  return existsSync(p) ? p : null
}

export function modelPath(name: string): string {
  return vendorPath('models', name)
}
