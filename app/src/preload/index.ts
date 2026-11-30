import { contextBridge, ipcRenderer } from 'electron'

const api = {
  invoke: <T = unknown>(channel: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(channel, ...args),
  on: (channel: string, cb: (...args: unknown[]) => void): (() => void) => {
    const h = (_e: unknown, ...a: unknown[]): void => cb(...a)
    ipcRenderer.on(channel, h)
    return () => ipcRenderer.removeListener(channel, h)
  },
  platform: process.platform
}

contextBridge.exposeInMainWorld('api', api)
export type Api = typeof api
