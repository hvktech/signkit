// Cloudflare tunnel process manager (no Electron imports, so it can be tested with plain Node).
// Quick tunnel: `cloudflared tunnel --url http://127.0.0.1:<port>` → random https://*.trycloudflare.com (no account).
// Named tunnel: `cloudflared tunnel run` with TUNNEL_TOKEN in the environment → the user's permanent hostname.
import { spawn, execFile, type ChildProcess } from 'child_process'

export type TunnelState = 'stopped' | 'starting' | 'online' | 'offline' | 'error'
export interface TunnelStatus { state: TunnelState; url: string | null; error?: string; mode: 'quick' | 'named'; since: string }

export interface TunnelOptions {
  bin: string
  port: number
  /** Named tunnel: token is passed via the environment, never on the command line. */
  named?: { token: string; hostname: string }
  onStatus?(s: TunnelStatus): void
  log?(line: string): void
}

const QUICK_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i
const CONNECTED = /Registered tunnel connection|Connection [0-9a-f-]+ registered/i

export class TunnelManager {
  private opts: TunnelOptions
  private proc: ChildProcess | null = null
  private wanted = false
  private attempts = 0
  private useHttp2 = false
  private timer: NodeJS.Timeout | null = null
  status: TunnelStatus

  constructor(opts: TunnelOptions) {
    this.opts = opts
    this.status = { state: 'stopped', url: null, mode: opts.named ? 'named' : 'quick', since: new Date().toISOString() }
  }

  private set(p: Partial<TunnelStatus>): void {
    const changed = p.state !== undefined && p.state !== this.status.state
    this.status = { ...this.status, ...p, since: changed ? new Date().toISOString() : this.status.since }
    this.opts.onStatus?.(this.status)
    for (const w of [...this.waiters]) w(this.status)
  }

  get running(): boolean { return this.wanted }

  start(): void {
    if (this.wanted && this.proc) return
    this.wanted = true
    this.attempts = 0
    this.spawnOnce()
  }

  /** Resolves with the public URL once online (or rejects after timeoutMs). */
  waitOnline(timeoutMs = 45_000): Promise<string> {
    if (this.status.state === 'online' && this.status.url) return Promise.resolve(this.status.url)
    return new Promise((resolve, reject) => {
      const l = (s: TunnelStatus): void => { if (s.state === 'online' && s.url) done(() => resolve(s.url!)) }
      const done = (fn: () => void): void => { clearTimeout(t); this.waiters.delete(l); fn() }
      const t = setTimeout(() => done(() => reject(new Error('The signing server could not get a public internet address. Check your internet connection and try again.' + (this.status.error ? ` (${this.status.error})` : '')))), timeoutMs)
      this.waiters.add(l)
    })
  }
  private waiters = new Set<(s: TunnelStatus) => void>()

  private spawnOnce(): void {
    if (!this.wanted) return
    this.pendingUrl = null
    const { bin, port, named } = this.opts
    const args = named
      ? ['tunnel', '--no-autoupdate', '--edge-ip-version', 'auto', ...(this.useHttp2 ? ['--protocol', 'http2'] : []), 'run']
      : ['tunnel', '--no-autoupdate', '--edge-ip-version', 'auto', ...(this.useHttp2 ? ['--protocol', 'http2'] : []), '--url', `http://127.0.0.1:${port}`]
    const env: NodeJS.ProcessEnv = { ...process.env }
    if (named) env.TUNNEL_TOKEN = named.token
    this.set({ state: 'starting', url: null, error: undefined })
    let gotOnline = false
    let p: ChildProcess
    try {
      p = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env })
    } catch (e) {
      this.set({ state: 'error', error: `Could not start cloudflared: ${(e as Error).message}` })
      return
    }
    this.proc = p
    let buf = ''
    const onData = (d: Buffer): void => {
      buf += d.toString('utf8')
      const lines = buf.split(/\r?\n/)
      buf = lines.pop() ?? ''
      for (const line of lines) {
        this.opts.log?.(line)
        if (!named) {
          const m = QUICK_URL.exec(line)
          if (m && !/api\.trycloudflare\.com/i.test(m[0])) this.pendingUrl = m[0].toLowerCase()
        }
        if (CONNECTED.test(line) && !gotOnline) {
          const url = named ? `https://${named.hostname}` : this.pendingUrl
          if (url) { gotOnline = true; this.attempts = 0; this.set({ state: 'online', url, error: undefined }) }
        }
        if (/failed to dial to edge with quic|quic.*(timeout|failed)/i.test(line) && !this.useHttp2) this.quicFailures++
      }
    }
    p.stdout?.on('data', onData)
    p.stderr?.on('data', onData)
    p.on('error', (e) => { this.set({ state: 'error', error: `cloudflared: ${e.message}` }) })
    p.on('exit', (code) => {
      if (this.proc === p) this.proc = null
      if (!this.wanted) { this.set({ state: 'stopped', url: null }); return }
      // QUIC is often blocked on office networks: fall back to HTTP/2 after a failed attempt.
      if (!gotOnline || this.quicFailures > 0) this.useHttp2 = true
      this.quicFailures = 0
      this.attempts++
      const delay = Math.min(60_000, 2000 * 2 ** Math.min(this.attempts - 1, 5))
      this.set({ state: 'offline', url: null, error: `Signing server stopped (code ${code ?? '?'}); retrying in ${Math.round(delay / 1000)} s` })
      this.timer = setTimeout(() => { this.timer = null; this.spawnOnce() }, delay)
    })
    // If QUIC can't connect within 25 s, restart on HTTP/2.
    setTimeout(() => {
      if (this.proc === p && !gotOnline && !this.useHttp2) { this.useHttp2 = true; killTree(p) }
    }, 25_000)
  }
  private pendingUrl: string | null = null
  private quicFailures = 0

  stop(): void {
    this.wanted = false
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    const p = this.proc
    this.proc = null
    if (p) killTree(p)
    this.pendingUrl = null
    this.set({ state: 'stopped', url: null, error: undefined })
  }

  restart(): void {
    this.stop()
    this.start()
  }
}

/** Kill a process and its children. Synchronous best effort on Windows so nothing is orphaned at quit. */
export function killTree(p: ChildProcess): void {
  if (p.exitCode !== null || p.pid === undefined) return
  if (process.platform === 'win32') {
    try { execFile('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true }, () => undefined) } catch { /* ignore */ }
    try { p.kill() } catch { /* ignore */ }
  } else {
    try { p.kill('SIGTERM') } catch { /* ignore */ }
  }
}
