import { useEffect, useState } from 'react'

export interface NativeTools { ghostscript: string | null; qpdf: string | null }

let cache: Promise<NativeTools> | null = null

/** Detects optional Ghostscript / qpdf installs (via main process). null while loading. */
export function useNativeTools(refreshKey = 0): NativeTools | null {
  const [tools, setTools] = useState<NativeTools | null>(null)
  useEffect(() => {
    if (refreshKey) cache = null
    cache ??= window.api.invoke<NativeTools>('pdf:tools').catch(() => ({ ghostscript: null, qpdf: null }))
    let alive = true
    cache.then((t) => alive && setTools(t))
    return () => { alive = false }
  }, [refreshKey])
  return tools
}
