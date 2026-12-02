// Desktop drop shortcut: a glass radial menu that appears while dragging files.
//  - Shift-drag: start dragging any file anywhere, press Shift, and the radial pops up under the cursor
//    (global mouse/keyboard hook via uiohook-napi).
//  - Floating bubble: a small always-on-top drop target at the screen edge that opens the radial.
// The radial and result toasts are renderer views (#overlay, #toasts, #bubble) of the main UI bundle.
import { BrowserWindow, ipcMain, screen, shell } from 'electron'
import { join, dirname, extname, basename } from 'path'
import { promises as fs } from 'fs'
import { readJson, writeJson } from '../vault'

export interface DesktopSettings { shiftDrag: boolean; bubble: boolean }
const FILE = 'desktop-settings.json'
const RADIAL = 460
const BUBBLE = 64
const TOASTS = { w: 380, h: 420 }

let overlay: BrowserWindow | null = null
let toasts: BrowserWindow | null = null
let bubble: BrowserWindow | null = null
let hookStarted = false
let hookEnabled = false
let settings: DesktopSettings = { shiftDrag: true, bubble: true }
let openMain: (route: unknown) => void = () => {}

const preload = (): string => join(__dirname, '../preload/index.js')
function viewUrl(view: string): string {
  const base = process.env['ELECTRON_RENDERER_URL'] ?? 'app://signkit/index.html'
  return `${base}#${view}`
}
function glassWindow(w: number, h: number, extra: Electron.BrowserWindowConstructorOptions = {}): BrowserWindow {
  const win = new BrowserWindow({
    width: w, height: h, show: false, frame: false, transparent: true, resizable: false, movable: false,
    skipTaskbar: true, alwaysOnTop: true, hasShadow: false, focusable: false, fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: { preload: preload(), sandbox: false, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    ...extra
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  return win
}

function ensureOverlay(): BrowserWindow {
  if (overlay && !overlay.isDestroyed()) return overlay
  overlay = glassWindow(RADIAL, RADIAL)
  overlay.loadURL(viewUrl('overlay'))
  return overlay
}
function ensureToasts(): BrowserWindow {
  if (toasts && !toasts.isDestroyed()) return toasts
  toasts = glassWindow(TOASTS.w, TOASTS.h)
  toasts.loadURL(viewUrl('toasts'))
  toasts.setIgnoreMouseEvents(true, { forward: true })
  return toasts
}

/** Show the radial centred on a screen point. */
export function showRadialAt(x: number, y: number): void {
  const win = ensureOverlay()
  const d = screen.getDisplayNearestPoint({ x, y }).workArea
  const left = Math.min(Math.max(x - RADIAL / 2, d.x), d.x + d.width - RADIAL)
  const top = Math.min(Math.max(y - RADIAL / 2, d.y), d.y + d.height - RADIAL)
  win.setBounds({ x: Math.round(left), y: Math.round(top), width: RADIAL, height: RADIAL })
  win.webContents.send('overlay:open')
  win.showInactive()
}
function hideRadial(): void {
  if (overlay && !overlay.isDestroyed() && overlay.isVisible()) { overlay.setFocusable(false); overlay.hide() }
}

function placeToasts(): void {
  const win = ensureToasts()
  const d = screen.getPrimaryDisplay().workArea
  win.setBounds({ x: d.x + d.width - TOASTS.w - 12, y: d.y + d.height - TOASTS.h - 12, width: TOASTS.w, height: TOASTS.h })
  if (!win.isVisible()) win.showInactive()
}

// ---- Floating bubble ----
function showBubble(): void {
  if (bubble && !bubble.isDestroyed()) { bubble.showInactive(); return }
  bubble = glassWindow(BUBBLE, BUBBLE)
  const d = screen.getPrimaryDisplay().workArea
  bubble.setBounds({ x: d.x + d.width - BUBBLE - 8, y: Math.round(d.y + d.height * 0.42), width: BUBBLE, height: BUBBLE })
  bubble.loadURL(viewUrl('bubble'))
  bubble.once('ready-to-show', () => bubble?.showInactive())
}
function hideBubble(): void {
  if (bubble && !bubble.isDestroyed()) bubble.destroy()
  bubble = null
}

// ---- Global Shift-drag hook ----
async function startHook(): Promise<void> {
  hookEnabled = true
  if (hookStarted) return
  try {
    const { uIOhook, UiohookKey } = await import('uiohook-napi')
    let down = false, dragging = false, sx = 0, sy = 0
    uIOhook.on('mousedown', (e) => { if (e.button === 1) { down = true; dragging = false; sx = e.x; sy = e.y } })
    uIOhook.on('mousemove', (e) => { if (down && !dragging && Math.hypot(e.x - sx, e.y - sy) > 12) dragging = true })
    uIOhook.on('mouseup', (e) => {
      if (e.button !== 1) return
      down = false; dragging = false
      if (overlay && !overlay.isDestroyed() && overlay.isVisible()) overlay.webContents.send('overlay:mouseup')
    })
    uIOhook.on('keydown', (e) => {
      if (!hookEnabled || !dragging) return
      if (e.keycode !== UiohookKey.Shift && e.keycode !== UiohookKey.ShiftRight) return
      if (overlay && !overlay.isDestroyed() && overlay.isVisible()) return
      const p = screen.getCursorScreenPoint()
      showRadialAt(p.x, p.y)
    })
    uIOhook.start()
    hookStarted = true
  } catch (err) {
    console.error('Shift-drag hook unavailable', err)
  }
}
function stopHook(): void { hookEnabled = false }

async function apply(): Promise<void> {
  if (settings.shiftDrag) await startHook(); else stopHook()
  if (settings.bubble) showBubble(); else hideBubble()
}

/** Pick a free output name next to the source file: "name_compressed.pdf", "name_compressed (2).pdf", ... */
async function freePath(dir: string, name: string): Promise<string> {
  const ext = extname(name), stem = basename(name, ext)
  for (let i = 1; i < 1000; i++) {
    const p = join(dir, i === 1 ? name : `${stem} (${i})${ext}`)
    try { await fs.access(p) } catch { return p }
  }
  throw new Error('Could not find a free file name')
}

export async function startDropzone(opts: { openMain: (route: unknown) => void }): Promise<void> {
  openMain = opts.openMain
  settings = { ...settings, ...(await readJson<Partial<DesktopSettings>>(FILE, {})) }

  ipcMain.handle('desktop:getSettings', () => settings)
  ipcMain.handle('desktop:setSettings', async (_e, patch: Partial<DesktopSettings>) => {
    if (typeof patch?.shiftDrag === 'boolean') settings.shiftDrag = patch.shiftDrag
    if (typeof patch?.bubble === 'boolean') settings.bubble = patch.bubble
    await writeJson(FILE, settings)
    await apply()
    return settings
  })
  // bubble → radial when something is dragged onto it
  ipcMain.on('bubble:dragenter', () => {
    if (!bubble || bubble.isDestroyed()) return
    const b = bubble.getBounds()
    showRadialAt(b.x + b.width / 2 - RADIAL / 2 + 40, b.y + b.height / 2)
  })
  ipcMain.on('bubble:click', () => openMain({ name: 'home' }))
  ipcMain.on('overlay:hide', () => hideRadial())
  // protect asks for a password, so the radial needs keyboard focus for a moment
  ipcMain.on('overlay:focus', () => { if (overlay && !overlay.isDestroyed()) { overlay.setFocusable(true); overlay.focus() } })

  ipcMain.handle('quick:write', async (_e, a: { source: string; name: string; data: Uint8Array }) => {
    const p = await freePath(dirname(a.source), a.name)
    await fs.writeFile(p, a.data)
    return p
  })
  ipcMain.handle('quick:size', async (_e, p: string) => (await fs.stat(p)).size)
  ipcMain.handle('quick:open', (_e, p: string) => shell.openPath(p))
  ipcMain.handle('quick:undo', (_e, paths: string[]) => Promise.all(paths.map((p) => shell.trashItem(p))))
  ipcMain.on('quick:toast', (_e, t: unknown) => { placeToasts(); toasts?.webContents.send('toasts:push', t) })
  ipcMain.on('toasts:interactive', (_e, on: boolean) => {
    if (!toasts || toasts.isDestroyed()) return
    toasts.setIgnoreMouseEvents(!on, { forward: true })
  })
  ipcMain.on('toasts:empty', () => { if (toasts && !toasts.isDestroyed()) toasts.hide() })
  ipcMain.on('quick:esign', (_e, f: { name: string; data: Uint8Array }) => openMain({ name: 'envelope-new', file: f }))

  await apply()
}

export function stopDropzone(): void {
  if (hookStarted) {
    void import('uiohook-napi').then(({ uIOhook }) => uIOhook.stop()).catch(() => {})
    hookStarted = false
  }
  for (const w of [overlay, toasts, bubble]) if (w && !w.isDestroyed()) w.destroy()
}
/** True while the bubble or Shift-drag shortcut is on (SignKit then stays in the tray when closed). */
export const dropzoneActive = (): boolean => settings.shiftDrag || settings.bubble
