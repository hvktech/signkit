import { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme, protocol, Tray, Menu, nativeImage, Notification } from 'electron'
import { join, normalize } from 'path'
import { promises as fs } from 'fs'
import { readJson, writeJson } from './vault'
import { registerPdfIpc } from './ipc/pdf'
import { registerConvertIpc } from './ipc/convert'
import { registerEsignIpc, hasWaitingLinks, waitingLinkCount } from './ipc/esign'
import { getSigningSettings, shutdownLinks } from './esign/links'
import { registerMailIpc } from './ipc/mail'
import { registerMediaIpc } from './media/media'
import { startDropzone, stopDropzone, dropzoneActive, recentActions } from './desktop/dropzone'
import type { Profile } from '@shared/types'

let win: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
// Kept fresh in the background: Windows asks about shutdown synchronously.
let waitingCount = 0
async function refreshWaiting(): Promise<void> {
  try { waitingCount = await waitingLinkCount() } catch { /* keep last value */ }
}
const startHidden = process.argv.includes('--hidden')

function showWindow(): void {
  if (!win || win.isDestroyed()) { createWindow(); return }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

/** Tray icon: SignKit keeps serving signing links while the window is closed. */
function ensureTray(): void {
  if (tray) { refreshTrayMenu(); return }
  tray = new Tray(nativeImage.createFromPath(join(__dirname, '../../resources/icon.png')).resize({ width: 16, height: 16 }))
  tray.setToolTip('SignKit - signing links stay available while SignKit runs')
  refreshTrayMenu()
  tray.on('click', showWindow)
}
/** Tray menu with the recent desktop quick actions (click to show the result in its folder). */
function refreshTrayMenu(): void {
  if (!tray) return
  const recent = recentActions().slice(0, 8).filter((h) => h.paths.length)
  const fileName = (p: string): string => p.split(/[\\/]/).pop() ?? p
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open SignKit', click: showWindow },
    {
      label: 'Recent actions', enabled: recent.length > 0,
      submenu: recent.length ? recent.map((h) => ({
        label: `${h.title}: ${fileName(h.paths[0])}${h.paths.length > 1 ? ` +${h.paths.length - 1}` : ''}`,
        click: () => shell.showItemInFolder(h.paths[0])
      })) : [{ label: 'Nothing yet', enabled: false }]
    },
    { type: 'separator' },
    { label: 'Quit SignKit', click: () => { quitting = true; app.quit() } }
  ]))
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: 'SignKit',
    icon: join(__dirname, '../../resources/icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0E0F13' : '#F7F7F8',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#8A8F98', height: 40 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  win.on('ready-to-show', () => { if (!startHidden) win?.show() })
  // Closing the window hides to the tray while signers are waiting, so links keep working.
  let canClose = false
  win.on('close', (e) => {
    if (quitting || canClose) return
    e.preventDefault()
    void (async () => {
      let keep = false
      try { keep = (await getSigningSettings()).keepInTray && (dropzoneActive() || (await hasWaitingLinks())) } catch { /* close normally */ }
      if (keep) { ensureTray(); win?.hide() }
      else { canClose = true; win?.close() }
    })()
  })
  // Never open external pages inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  // Windows shutdown / sign-out: hold it and warn when signers are still waiting.
  win.on('query-session-end', (e) => {
    if (waitingCount === 0) return
    e.preventDefault()
    const docs = `${waitingCount} document${waitingCount === 1 ? ' is' : 's are'} waiting for signatures`
    const body = `${docs}. If this PC shuts down, signing links stop working until SignKit runs again.`
    if (Notification.isSupported()) new Notification({ title: 'SignKit: signers are waiting', body }).show()
    showWindow()
    void dialog.showMessageBox(win!, {
      type: 'warning', title: 'Signers are waiting', message: docs,
      detail: body + '\n\nTo shut down anyway, choose "Shut down anyway" on the Windows screen, or quit SignKit first.',
      buttons: ['Keep PC on', 'Quit SignKit'], defaultId: 0, cancelId: 0
    }).then((r) => { if (r.response === 1) { quitting = true; app.quit() } })
  })

  if (process.env['ELECTRON_RENDERER_URL']) win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else win.loadURL('app://signkit/index.html')
}

// Serve the packaged UI from a secure custom origin. file:// is an opaque origin in
// Chromium, which blocks module workers (PDF.js) and makes PDF operations hang.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }
])
const MIME: Record<string, string> = {
  html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', woff2: 'font/woff2',
  woff: 'font/woff', svg: 'image/svg+xml', png: 'image/png', json: 'application/json', wasm: 'application/wasm'
}
function registerAppProtocol(): void {
  const root = normalize(join(__dirname, '../renderer'))
  protocol.handle('app', async (req) => {
    const file = normalize(join(root, decodeURIComponent(new URL(req.url).pathname)))
    if (!file.startsWith(root)) return new Response('Forbidden', { status: 403 })
    try {
      const body = await fs.readFile(file)
      return new Response(body, { headers: { 'content-type': MIME[file.split('.').pop()!] ?? 'application/octet-stream' } })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

export function mainWindow(): BrowserWindow | null {
  return win
}

function registerCoreIpc(): void {
  ipcMain.handle('profile:get', () =>
    readJson<Profile>('profile.json', { name: '', email: '', initials: '', theme: 'system' })
  )
  ipcMain.handle('profile:set', async (_e, profile: Profile) => {
    await writeJson('profile.json', profile)
    nativeTheme.themeSource = profile.theme
    return profile
  })
  ipcMain.handle('fs:openPdfs', async (_e, opts: { multi?: boolean; extensions?: string[] } = {}) => {
    const r = await dialog.showOpenDialog(win!, {
      properties: opts.multi ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: [{ name: 'Documents', extensions: opts.extensions ?? ['pdf'] }]
    })
    if (r.canceled) return []
    return Promise.all(
      r.filePaths.map(async (path) => ({ path, name: path.split(/[\\/]/).pop()!, data: await fs.readFile(path) }))
    )
  })
  ipcMain.handle('fs:readFile', async (_e, path: string) => fs.readFile(path))
  ipcMain.handle('fs:save', async (_e, args: { name: string; data: Uint8Array; extensions?: string[] }) => {
    const r = await dialog.showSaveDialog(win!, {
      defaultPath: args.name,
      filters: [{ name: 'File', extensions: args.extensions ?? [args.name.split('.').pop() || 'pdf'] }]
    })
    if (r.canceled || !r.filePath) return null
    await fs.writeFile(r.filePath, args.data)
    return r.filePath
  })
  ipcMain.handle('fs:saveMany', async (_e, files: { name: string; data: Uint8Array }[]) => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled) return null
    const dir = r.filePaths[0]
    for (const f of files) await fs.writeFile(join(dir, f.name), f.data)
    return dir
  })
  ipcMain.handle('shell:reveal', (_e, path: string) => shell.showItemInFolder(path))
  ipcMain.handle('shell:openExternal', (_e, url: string) => {
    if (/^https:\/\//.test(url)) return shell.openExternal(url)
  })
  ipcMain.handle('app:info', () => ({ version: app.getVersion(), dataDir: app.getPath('userData') }))
}

// Single instance so double-clicking a .signkit file goes to the running app.
if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', (_e, argv) => {
  const file = argv.find((a) => a.endsWith('.signkit') || a.endsWith('.pdf'))
  if (win) {
    showWindow()
    if (file) win.webContents.send('app:openFile', file)
  }
})

app.whenReady().then(async () => {
  const profile = await readJson<Profile>('profile.json', { name: '', email: '', initials: '', theme: 'system' })
  nativeTheme.themeSource = profile.theme
  registerAppProtocol()
  registerCoreIpc()
  registerPdfIpc()
  registerConvertIpc()
  registerEsignIpc()
  registerMailIpc()
  registerMediaIpc()
  createWindow()
  if (startHidden) ensureTray()
  // Start with Windows (on by default) so links come back after a restart.
  if (app.isPackaged) void getSigningSettings().then((st) => app.setLoginItemSettings({ openAtLogin: st.openAtLogin, args: ['--hidden'] })).catch(() => {})
  void refreshWaiting()
  // Desktop drop shortcut (Shift-drag radial and floating bubble)
  void startDropzone({
    onHistory: refreshTrayMenu,
    openMain: (route) => {
      showWindow()
      const send = (): void => win?.webContents.send('app:route', route)
      if (win?.webContents.isLoading()) win.webContents.once('did-finish-load', send); else send()
    }
  }).then(() => { if (dropzoneActive()) ensureTray() }).catch((e) => console.error('dropzone', e))
  setInterval(() => void refreshWaiting(), 60_000)
  const file = process.argv.find((a) => a.endsWith('.signkit'))
  if (file) win?.webContents.once('did-finish-load', () => win?.webContents.send('app:openFile', file))
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow())
})

app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit())
let cleaned = false
app.on('before-quit', (e) => {
  quitting = true
  if (cleaned) return
  e.preventDefault()
  cleaned = true
  // stop cloudflared and the local server so nothing is left running
  stopDropzone()
  void shutdownLinks().finally(() => { tray?.destroy(); tray = null; app.quit() })
})
