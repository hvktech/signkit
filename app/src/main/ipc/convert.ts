// Conversion IPC: offline OCR (tesseract.js) and Office → PDF.
import { ipcMain } from 'electron'
import { buildSearchablePdf, ocrEnd, ocrImage, ocrLangs, ocrStart, type OcrPageInput } from '../convert/ocr'
import { officeEngines, officeToPdf } from '../convert/office'
import { tessdataDir } from '../vendor'

export function registerConvertIpc(): void {
  ipcMain.handle('convert:ocrLangs', () => ({ langs: ocrLangs(), dir: tessdataDir() }))
  ipcMain.handle('convert:ocrStart', async (e, { lang }: { lang?: string }) => {
    const wc = e.sender
    await ocrStart(lang || 'eng', (m) => { if (!wc.isDestroyed()) wc.send('convert:progress', m) })
  })
  ipcMain.handle('convert:ocrPage', (_e, { png }: { png: Uint8Array; pageWidthPt?: number; pageHeightPt?: number }) => ocrImage(png))
  ipcMain.handle('convert:ocrBuild', (_e, { pdf, pages }: { pdf: Uint8Array; pages: OcrPageInput[] }) => buildSearchablePdf(pdf, pages))
  ipcMain.handle('convert:ocrEnd', () => ocrEnd())
  ipcMain.handle('convert:officeEngines', () => officeEngines())
  ipcMain.handle('convert:officeToPdf', (_e, { name, data }: { name: string; data: Uint8Array }) => officeToPdf(name, data))
}
