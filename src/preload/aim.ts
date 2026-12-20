import { contextBridge, ipcRenderer } from 'electron'

/**
 * The marks sheet's bridge (src/main/aim/index.ts): nothing of the main
 * window's preload, only what the one small page needs. Sandboxed. Main
 * answers each channel only to the sheet's own page.
 */
const aim = {
  platform: process.platform as string,
  /** the local host's port, for its socket */
  port: (): Promise<number | null> => ipcRenderer.invoke('aim:port'),
  state: (): Promise<unknown> => ipcRenderer.invoke('aim:state'),
  targets: (): Promise<unknown> => ipcRenderer.invoke('aim:targets'),
  /** his Send: the aim closes and the draft comes back to upload */
  send: (req: { notes: Record<number, string>; note?: string; target?: unknown }): Promise<unknown> => ipcRenderer.invoke('aim:send', req),
  /** the thread's host took it: this computer's pictures go */
  sent: (id: string, place: { environmentId: string; sessionId: string; seq?: number }, target: unknown): void => ipcRenderer.send('aim:sent', id, place, target),
  /** a send that failed after the sheet hid: it comes back, without the keyboard */
  failed: (id: string, why: string): void => ipcRenderer.send('aim:failed', id, why),
  cancel: (): void => ipcRenderer.send('aim:cancel'),
  size: (height: number): void => ipcRenderer.send('aim:size', height),
  /** open the System Settings pane a refusal names */
  pane: (why: string): void => ipcRenderer.send('aim:pane', why),
  onState: (fn: (state: unknown) => void): (() => void) => {
    const listener = (_e: unknown, state: unknown): void => fn(state)
    ipcRenderer.on('aim:state', listener)
    return () => ipcRenderer.removeListener('aim:state', listener)
  },
  onShown: (fn: () => void): (() => void) => {
    const listener = (): void => fn()
    ipcRenderer.on('aim:shown', listener)
    return () => ipcRenderer.removeListener('aim:shown', listener)
  },
  onHidden: (fn: () => void): (() => void) => {
    const listener = (): void => fn()
    ipcRenderer.on('aim:hidden', listener)
    return () => ipcRenderer.removeListener('aim:hidden', listener)
  },
  onRoom: (fn: (px: number) => void): (() => void) => {
    const listener = (_e: unknown, px: number): void => fn(px)
    ipcRenderer.on('aim:room', listener)
    return () => ipcRenderer.removeListener('aim:room', listener)
  },
  onScheme: (fn: (scheme: 'dark' | 'light') => void): (() => void) => {
    const listener = (_e: unknown, scheme: 'dark' | 'light'): void => fn(scheme)
    ipcRenderer.on('aim:scheme', listener)
    return () => ipcRenderer.removeListener('aim:scheme', listener)
  }
}

export type AimBridge = typeof aim

contextBridge.exposeInMainWorld('aim', aim)
