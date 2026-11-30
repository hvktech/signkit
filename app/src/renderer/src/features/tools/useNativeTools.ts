import { useEffect, useState } from 'react'

let cache: Promise<boolean> | null = null

/** true when the bundled PDF engine (qpdf) is present; null while checking. Only false on broken installs. */
export function useEngine(): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null)
  useEffect(() => {
    cache ??= window.api.invoke<{ qpdf: boolean }>('pdf:engine').then((r) => r.qpdf).catch(() => false)
    let alive = true
    cache.then((v) => alive && setOk(v))
    return () => { alive = false }
  }, [])
  return ok
}

export const ENGINE_MISSING = 'The PDF engine is missing from this installation. Please reinstall SignKit.'

/** Strip Electron's "Error invoking remote method" prefix. */
export function ipcError(e: unknown): Error {
  const msg = (e as Error)?.message ?? String(e)
  return new Error(msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
}
