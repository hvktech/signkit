declare global {
  interface Window {
    api: {
      invoke: <T = unknown>(channel: string, ...args: unknown[]) => Promise<T>
      on: (channel: string, cb: (...args: unknown[]) => void) => () => void
      platform: string
    }
  }
}
export {}
