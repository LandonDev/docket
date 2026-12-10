import { ipcRenderer } from 'electron'
import { BOOT_CHANNELS, BOOT_HANDLERS } from '../shared/bootChannels'

/**
 * The preload's IPC (src/shared/bootChannels.ts): a channel the boot shell answers goes at once; any other waits for
 * `boot:handlers`, asked once as the preload loads and answered by main once the server's half has registered its
 * handlers. Sends that wait keep their order. After the answer every call goes straight through.
 */
let open = false
const handlers: Promise<void> = ipcRenderer.invoke(BOOT_HANDLERS).then(
  () => void (open = true),
  // A main that never answers ends the app; one that refuses leaves the calls to fail as they would have.
  () => void (open = true)
)

const now = (channel: string): boolean => open || BOOT_CHANNELS.has(channel)

export const ipc = {
  invoke(channel: string, ...args: unknown[]): Promise<any> {
    return now(channel) ? ipcRenderer.invoke(channel, ...args) : handlers.then(() => ipcRenderer.invoke(channel, ...args))
  },
  send(channel: string, ...args: unknown[]): void {
    if (now(channel)) ipcRenderer.send(channel, ...args)
    else void handlers.then(() => ipcRenderer.send(channel, ...args))
  },
  on: ipcRenderer.on.bind(ipcRenderer),
  removeListener: ipcRenderer.removeListener.bind(ipcRenderer)
}
