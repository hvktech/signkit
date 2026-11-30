import { useEffect, useState } from 'react'

export type TunnelState = 'stopped' | 'starting' | 'online' | 'offline' | 'error'
export interface TunnelStatus { state: TunnelState; url: string | null; error?: string; mode: 'quick' | 'named'; since: string }

/** Live status of the signing server's public address (Cloudflare tunnel). */
export function useTunnel(): TunnelStatus | null {
  const [s, setS] = useState<TunnelStatus | null>(null)
  useEffect(() => {
    window.api.invoke<TunnelStatus>('esign:tunnelStatus').then(setS).catch(() => undefined)
    return window.api.on('esign:tunnel', (st) => setS(st as TunnelStatus))
  }, [])
  return s
}

export const tunnelLabel = (s: TunnelStatus | null): string =>
  !s ? '…' : s.state === 'online' ? `Online · ${s.url}` : s.state === 'starting' ? 'Starting…' : s.state === 'stopped' ? 'Stopped' : s.state === 'error' ? 'Error' : 'Offline'
