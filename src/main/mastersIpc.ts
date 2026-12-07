import { ipcMain } from 'electron'
import type { MastersState } from '@shared/mastersRules'
import { MastersFeed, type FeedWatch } from './server/mastersFeed'
import { isAppWindow } from './windows'

/**
 * The windows' door to the masters the main process holds (server/mastersFeed.ts,
 * docs/agents/master-threads.md "The Masters page"). A window says it listens
 * (`masters:watch`: the answer is the state whole) and hears `masters:state`
 * when it changed, until it closes: a window never lets go while it lives, so
 * the watch keeps a host's masters as last heard for it. `masters:ack` is his
 * press on a master's row, which also tells the menu bar item he has seen that
 * master's failures (with `step`, his Run again: the failed step alone). Only
 * the app's own windows may ask.
 */
export interface MastersIpcServer {
  masters: FeedWatch & { ack(hostId: string, id: string, only?: 'step'): void }
}

export function registerMastersIpc(serverUp: Promise<MastersIpcServer>): void {
  let feed: MastersFeed | null = null

  ipcMain.handle('masters:watch', async (e): Promise<MastersState> => {
    const sender = e.sender
    if (!isAppWindow(sender.id)) throw new Error('forbidden')
    const server = await serverUp
    // The window may have closed while the server came up: it is never joined, so nothing holds the watch for it.
    if (sender.isDestroyed()) throw new Error('the window closed')
    feed ??= new MastersFeed(server.masters)
    const id = sender.id
    const joined = feed.has(id)
    const state = feed.join(id, (next) => {
      if (!sender.isDestroyed()) sender.send('masters:state', next)
    })
    // One leave a window, however often its page asks again (a reload).
    if (!joined) sender.once('destroyed', () => feed?.leave(id))
    return state
  })
  ipcMain.on('masters:ack', (e, hostId: unknown, id: unknown, only: unknown) => {
    if (!isAppWindow(e.sender.id) || typeof hostId !== 'string' || typeof id !== 'string') return
    // `step`: his Run again on a failed step, which sees that step's failure alone.
    void serverUp.then((server) => server.masters.ack(hostId, id, only === 'step' ? 'step' : undefined), () => undefined)
  })
}
