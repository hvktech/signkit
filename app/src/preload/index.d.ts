declare global {
  interface Window {
    api: {
      invoke: <T = unknown>(channel: string, ...args: unknown[]) => Promise<T>
      on: (channel: string, cb: (...args: unknown[]) => void) => () => void
      send: (channel: string, ...args: unknown[]) => void
      pathForFile: (f: File) => string
      platform: string
    }
  }
}
export {}
