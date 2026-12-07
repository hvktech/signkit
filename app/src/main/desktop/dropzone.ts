// Desktop drop shortcut: a glass radial menu that appears while dragging files.
//  - Shift-drag: start dragging any file anywhere, press Shift, and the radial pops up under the cursor
//    (global mouse/keyboard hook via uiohook-napi).
//  - Floating bubble: a small always-on-top drop target at the screen edge that opens the radial.
// The radial and result toasts are renderer views (#overlay, #toasts, #bubble) of the main UI bundle.
import { BrowserWindow, ClipboardItem, clipboard, ipcMain, nativeImage, screen, shell } from 'electron'
import { join, dirname, extname, basename } from 'path'
import { promises as fs } from 'fs'
import { readJson, writeJson } from '../vault'

export interface DesktopSettings {
  shiftDrag: boolean
  bubble: boolean
  /** Slices shown in the radial, in order (empty = defaults). */
  slices: string[]
  /** Last action used, repeated by dropping on the centre. */
  last: { action: string; option?: string } | null
  /** Dial look: theme id, size (0.8–1.25), glass opacity, hints, label case. */
  look: { theme: string; scale: number; opacity: number; hints: boolean; labels: 'upper' | 'title' }
  /** Where the user left the floating bubble. */
  bubblePos?: { x: number; y: number }
  /** Bubble look: style, colours ('dial' = same as the dial theme), size and animation. */
  bubbleLook: { style: 'orb' | 'glass' | 'ring' | 'minimal'; theme: string; size: number; animate: boolean }
  /** Settings version (2: Shift-drag off by default, it makes Explorer select files). */
  v?: number
}
export interface HistoryItem { title: string; sub: string; paths: string[]; at: number }
const FILE = 'desktop-settings.json'
const HISTORY = 'desktop-history.json'
const RADIAL = 600
const BUBBLE = 120
const TOASTS = { w: 380, h: 420 }

let overlay: BrowserWindow | null = null
let toasts: BrowserWindow | null = null
let bubble: BrowserWindow | null = null
let hookStarted = false
let hookEnabled = false
let settings: DesktopSettings = {
  shiftDrag: true, bubble: true, slices: [], last: null,
  look: { theme: 'sunset', scale: 1, opacity: 0.96, hints: true, labels: 'upper' },
  bubbleLook: { style: 'orb', theme: 'dial', size: 1, animate: true },
  v: 2
}
let overlayReady = false
let pendingOpen: (() => void) | null = null
const radialSize = (): number => Math.round(RADIAL * (settings.look?.scale ?? 1))
let history: HistoryItem[] = []
let onHistory: () => void = () => {}
/** Recent quick actions (newest first) for the tray menu. */
export const recentActions = (): HistoryItem[] => history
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
    thickFrame: false, roundedCorners: false, // no Windows border/frame around the transparent window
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
  overlayReady = false
  overlay.loadURL(viewUrl('overlay'))
  overlay.on('closed', () => { overlay = null; overlayReady = false })
  return overlay
}
function ensureToasts(): BrowserWindow {
  if (toasts && !toasts.isDestroyed()) return toasts
  toasts = glassWindow(TOASTS.w, TOASTS.h)
  toastsReady = false
  toasts.loadURL(viewUrl('toasts'))
  toasts.on('closed', () => { toasts = null; toastsReady = false })
  return toasts
}

/** Show the radial centred on a screen point. */
export function showRadialAt(x: number, y: number): void {
  const win = ensureOverlay()
  const size = radialSize()
  const d = screen.getDisplayNearestPoint({ x, y }).workArea
  const left = Math.min(Math.max(x - size / 2, d.x), d.x + d.width - size)
  const top = Math.min(Math.max(y - size / 2, d.y), d.y + d.height - size)
  win.setBounds({ x: Math.round(left), y: Math.round(top), width: size, height: size })
  // The dial page may still be loading the first time: open it once it says it is ready,
  // otherwise the window shows up empty (the bug in 1.3.x).
  const open = (): void => { if (win.isDestroyed()) return; win.webContents.send('overlay:open'); win.showInactive() }
  if (overlayReady) open(); else pendingOpen = open
}
function hideRadial(): void {
  if (overlay && !overlay.isDestroyed() && overlay.isVisible()) { overlay.setFocusable(false); overlay.hide() }
}

// The toast window is sized to the toasts it shows (anchored bottom-right), so it never has to let
// clicks through. Click-through switching is unreliable on Windows: the click still went to the desktop.
let toastsReady = false
const toastQueue: unknown[] = []
let toastHeight = TOASTS.h
function placeToasts(height = toastHeight): void {
  const win = ensureToasts()
  toastHeight = Math.max(40, Math.min(TOASTS.h, Math.round(height)))
  const d = screen.getPrimaryDisplay().workArea
  win.setBounds({ x: d.x + d.width - TOASTS.w - 12, y: d.y + d.height - toastHeight - 12, width: TOASTS.w, height: toastHeight })
  if (!win.isVisible()) win.showInactive()
}
function pushToast(t: unknown): void {
  const win = ensureToasts()
  if (!toastsReady) { toastQueue.push(t); return }
  placeToasts(TOASTS.h) // room for the new toast; shrinks again once it is measured
  win.webContents.send('toasts:push', t)
}

// ---- Floating bubble ----
function showBubble(): void {
  if (bubble && !bubble.isDestroyed()) { bubble.showInactive(); return }
  bubble = glassWindow(BUBBLE, BUBBLE)
  const d = screen.getPrimaryDisplay().workArea
  const saved = settings.bubblePos
  const onScreen = saved && screen.getAllDisplays().some((s) => {
    const a = s.workArea
    return saved.x >= a.x && saved.y >= a.y && saved.x + BUBBLE <= a.x + a.width && saved.y + BUBBLE <= a.y + a.height
  })
  const pos = onScreen ? saved! : { x: d.x + d.width - BUBBLE - 8, y: Math.round(d.y + d.height * 0.42) }
  bubble.setBounds({ ...pos, width: BUBBLE, height: BUBBLE })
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

export async function startDropzone(opts: { openMain: (route: unknown) => void; onHistory?: () => void }): Promise<void> {
  openMain = opts.openMain
  onHistory = opts.onHistory ?? onHistory
  const saved = await readJson<Partial<DesktopSettings>>(FILE, {})
  settings = { ...settings, ...saved, look: { ...settings.look, ...(saved.look ?? {}) }, bubbleLook: { ...settings.bubbleLook, ...(saved.bubbleLook ?? {}) } }
  if ((saved.v ?? 1) < 2) { settings.shiftDrag = false; settings.v = 2; await writeJson(FILE, settings) }
  ipcMain.on('overlay:ready', () => { overlayReady = true; const o = pendingOpen; pendingOpen = null; o?.() })
  // Load the dial in the background now, so it opens instantly on the first drop
  setTimeout(() => ensureOverlay(), 1500)
  history = (await readJson<HistoryItem[]>(HISTORY, [])).slice(0, 20)

  ipcMain.handle('desktop:getSettings', () => settings)
  ipcMain.handle('desktop:setSettings', async (_e, patch: Partial<DesktopSettings>) => {
    if (typeof patch?.shiftDrag === 'boolean') settings.shiftDrag = patch.shiftDrag
    if (typeof patch?.bubble === 'boolean') settings.bubble = patch.bubble
    if (patch?.look && typeof patch.look === 'object') {
      const l = patch.look
      settings.look = {
        theme: typeof l.theme === 'string' ? l.theme : settings.look.theme,
        scale: typeof l.scale === 'number' ? Math.min(1.25, Math.max(0.8, l.scale)) : settings.look.scale,
        opacity: typeof l.opacity === 'number' ? Math.min(1, Math.max(0.6, l.opacity)) : settings.look.opacity,
        hints: typeof l.hints === 'boolean' ? l.hints : settings.look.hints,
        labels: l.labels === 'title' ? 'title' : l.labels === 'upper' ? 'upper' : settings.look.labels
      }
    }
    if (patch?.bubbleLook && typeof patch.bubbleLook === 'object') {
      const b = patch.bubbleLook
      settings.bubbleLook = {
        style: ['orb', 'glass', 'ring', 'minimal'].includes(b.style as string) ? b.style : settings.bubbleLook.style,
        theme: typeof b.theme === 'string' ? b.theme : settings.bubbleLook.theme,
        size: typeof b.size === 'number' ? Math.min(1.3, Math.max(0.75, b.size)) : settings.bubbleLook.size,
        animate: typeof b.animate === 'boolean' ? b.animate : settings.bubbleLook.animate
      }
    }
    if (Array.isArray(patch?.slices)) settings.slices = patch.slices.filter((x) => typeof x === 'string').slice(0, 16)
    await writeJson(FILE, settings)
    await apply()
    for (const w of [bubble, overlay]) if (w && !w.isDestroyed()) w.webContents.send('desktop:changed', settings)
    return settings
  })
  // bubble → radial when something is dragged onto it
  ipcMain.on('bubble:dragenter', () => {
    if (!bubble || bubble.isDestroyed()) return
    if (overlay && !overlay.isDestroyed() && overlay.isVisible()) return
    const b = bubble.getBounds()
    showRadialAt(b.x + b.width / 2, b.y + b.height / 2)
  })
  ipcMain.on('bubble:click', () => openMain({ name: 'home' }))
  // Drag the bubble anywhere; it stays on screen and remembers the spot
  // Moving the bubble: while it is held, follow the cursor from here (does not depend on the
  // page getting pointer-move events). A press without moving counts as a click.
  let hold: { bx: number; by: number; cx: number; cy: number; moved: boolean; timer: ReturnType<typeof setInterval> } | null = null
  const endHold = (): void => {
    if (!hold) return
    clearInterval(hold.timer)
    const moved = hold.moved
    hold = null
    if (!bubble || bubble.isDestroyed()) return
    if (!moved) { openMain({ name: 'home' }); return }
    const b = bubble.getBounds()
    settings.bubblePos = { x: b.x, y: b.y }
    void writeJson(FILE, settings)
  }
  ipcMain.on('bubble:dragstart', () => {
    if (!bubble || bubble.isDestroyed()) return
    if (hold) clearInterval(hold.timer)
    const b = bubble.getBounds(), c = screen.getCursorScreenPoint()
    const h = { bx: b.x, by: b.y, cx: c.x, cy: c.y, moved: false, timer: setInterval(() => {
      if (!bubble || bubble.isDestroyed()) { endHold(); return }
      const p = screen.getCursorScreenPoint(), dx = p.x - h.cx, dy = p.y - h.cy
      if (!h.moved && Math.hypot(dx, dy) < 5) return
      h.moved = true
      const target = { x: h.bx + dx, y: h.by + dy }
      const a = screen.getDisplayNearestPoint({ x: target.x + BUBBLE / 2, y: target.y + BUBBLE / 2 }).workArea
      target.x = Math.min(Math.max(target.x, a.x - BUBBLE / 4), a.x + a.width - BUBBLE * 3 / 4)
      target.y = Math.min(Math.max(target.y, a.y - BUBBLE / 4), a.y + a.height - BUBBLE * 3 / 4)
      bubble.setBounds({ ...target, width: BUBBLE, height: BUBBLE })
    }, 16) }
    hold = h
  })
  ipcMain.on('bubble:dragend', () => endHold())
  // Move the bubble from Settings (works even when another app's window covers it)
  ipcMain.handle('desktop:placeBubble', async (_e, spot: string) => {
    const a = screen.getPrimaryDisplay().workArea, m = 8
    const L = a.x - BUBBLE / 4 + m, Rx = a.x + a.width - BUBBLE * 3 / 4 - m
    const T = a.y - BUBBLE / 4 + m, B = a.y + a.height - BUBBLE * 3 / 4 - m
    const Mx = a.x + Math.round((a.width - BUBBLE) / 2), My = a.y + Math.round((a.height - BUBBLE) / 2)
    const spots: Record<string, { x: number; y: number }> = {
      'top-left': { x: L, y: T }, 'top': { x: Mx, y: T }, 'top-right': { x: Rx, y: T },
      'left': { x: L, y: My }, 'right': { x: Rx, y: My },
      'bottom-left': { x: L, y: B }, 'bottom': { x: Mx, y: B }, 'bottom-right': { x: Rx, y: B }
    }
    const p = spots[spot] ?? spots.right
    settings.bubblePos = { x: Math.round(p.x), y: Math.round(p.y) }
    await writeJson(FILE, settings)
    if (bubble && !bubble.isDestroyed()) bubble.setBounds({ ...settings.bubblePos, width: BUBBLE, height: BUBBLE })
    else if (settings.bubble) showBubble()
    return true
  })
  ipcMain.on('overlay:hide', () => hideRadial())
  // "Show on screen" from Settings: open the dial in the middle of the screen for a few seconds
  let previewTimer: ReturnType<typeof setTimeout> | undefined
  ipcMain.on('desktop:preview', () => {
    const d = screen.getPrimaryDisplay().workArea
    showRadialAt(d.x + d.width / 2, d.y + d.height / 2)
    clearTimeout(previewTimer)
    previewTimer = setTimeout(() => hideRadial(), 3500)
  })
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
  ipcMain.on('quick:toast', (_e, t: unknown) => pushToast(t))
  ipcMain.on('toasts:ready', () => { toastsReady = true; for (const t of toastQueue.splice(0)) pushToast(t) })
  // The toasts page reports how tall the stack is; the window shrinks to fit it
  ipcMain.on('toasts:size', (_e, h: number) => { if (typeof h === 'number' && h > 0 && toasts && !toasts.isDestroyed() && toasts.isVisible()) placeToasts(h) })
  ipcMain.on('toasts:empty', () => { if (toasts && !toasts.isDestroyed()) toasts.hide() })
  ipcMain.on('quick:handoff', (_e, f: { route: 'envelope-new' | 'self-sign'; name: string; data: Uint8Array }) =>
    openMain({ name: f.route === 'self-sign' ? 'self-sign' : 'envelope-new', file: { name: f.name, data: f.data } }))
  ipcMain.on('quick:last', (_e, l: { action: string; option?: string }) => {
    settings.last = { action: String(l?.action), option: l?.option ? String(l.option) : undefined }
    void writeJson(FILE, settings)
  })
  ipcMain.on('quick:history', (_e, h: Omit<HistoryItem, 'at'>) => {
    history = [{ title: String(h.title), sub: String(h.sub), paths: (h.paths ?? []).map(String), at: Date.now() }, ...history].slice(0, 20)
    void writeJson(HISTORY, history)
    onHistory()
  })
  // Copy results: images go on the clipboard as pictures; other files as files (paste in Explorer, email, chat)
  ipcMain.handle('quick:copy', async (_e, paths: string[]) => {
    const one = paths[0]
    if (!one) return 'none'
    if (paths.length === 1 && /\.(png|jpe?g|webp)$/i.test(one)) {
      const png = nativeImage.createFromPath(one).toPNG()
      if (png.length) { await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]); return 'image' }
    }
    if (process.platform === 'win32') {
      // Windows FileNameW format: one UTF-16 path, NUL-terminated (paste in Explorer, Outlook, Teams…)
      const bytes = Buffer.from(one + String.fromCharCode(0), 'ucs2')
      await clipboard.write([new ClipboardItem({ 'electron application/osclipboard;format="FileNameW"': new Blob([new Uint8Array(bytes)]) })])
      return 'file'
    }
    await clipboard.writeText(paths.join(String.fromCharCode(10)))
    return 'text'
  })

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
