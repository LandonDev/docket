import { app, ipcMain, Menu, nativeImage, Tray, type BrowserWindow, type MenuItemConstructorOptions, type NativeImage, type WebContents } from 'electron'
import { trayMenu, type MasterRow, type TrayItem } from '@shared/mastersMenu'
import { aimAvailable, beginAim } from './aim'
import { watchedLine } from '@shared/video/watchWords'
import { APP_NAME } from '../shared/appName'
import { glyphBitmap } from './trayGlyph'
import { isAppWindow, openSavedWindows, targetWindow } from './windows'
import { windowsGate } from './windowGate'

/**
 * The menu bar item (docs/agents/menu-bar-masters.md): his live masters on
 * every linked host, with Docket's window closed. The rows and their words
 * are src/shared/mastersMenu.ts; the masters come from the server's
 * MastersWatch, which only folds pushes. Here: the Tray, its glyph (changed
 * only when something needs him), the menu built as he opens it (so an age
 * is true with no timer), and the press that opens a master in a window.
 * A Mac's alone: Windows has no template image and is left without one.
 */

/** The setting's key in the host's own store: '0' is off, anything else on. */
export const TRAY_SETTING = 'tray.masters'

const TRAY_HOLD = 'tray'

export const traySupported = (platform: NodeJS.Platform = process.platform): boolean => platform === 'darwin'

/** What the tray reads of the running server. */
export interface TrayServer {
  masters: {
    /** the watch runs while anyone holds it (the windows' Masters page holds it too, mastersIpc.ts) */
    hold(who: string): void
    drop(who: string): void
    /** he pressed the master's row: a failure it holds is seen */
    ack(hostId: string, id: string): void
    snapshot(now?: number): { rows: MasterRow[]; away: string[] }
    onChange(listener: () => void): () => void
  }
  store: { getSetting(key: string): string | null | undefined; setSetting(key: string, value: string): void }
  /** what `ui.open` hands to the windows (server/uiOpen.ts) */
  uiOpen?: { set(opener: { thread(sessionId: string, hostId: string): void; file(path: string): void } | null): void }
  /** who watches this Mac's windows from elsewhere (video/watchers.ts): the mark shows while anyone does, whatever the masters' setting */
  watchers?: { watchers(): { name: string }[]; onWatchers(fn: () => void): () => void; stop(id?: string): void }
}

/** The menu's data as Electron's template; a master's row and the door call back, words alone are greyed. */
export function trayTemplate(items: readonly TrayItem[], act: { master(id: string, hostId: string): void; open(): void; stopWatching?(): void; capture?(): void }): MenuItemConstructorOptions[] {
  return items.map((item): MenuItemConstructorOptions => {
    switch (item.kind) {
      case 'separator':
        return { type: 'separator' }
      case 'note':
        return { label: item.label, enabled: false }
      case 'open':
        return { label: item.label, click: () => act.open() }
      case 'master':
        return { label: item.label, sublabel: item.sublabel, click: () => act.master(item.id, item.hostId) }
      case 'stopWatching':
        return { label: item.label, click: () => act.stopWatching?.() }
      case 'capture':
        return { label: item.label, click: () => act.capture?.() }
    }
  })
}

/** One wait after a change before the glyph is looked at again: a fleet's pushes come in bursts. */
const GLYPH_SETTLE_MS = 250

function glyph(needs: boolean): NativeImage {
  const image = nativeImage.createEmpty()
  for (const scaleFactor of [1, 2]) {
    const { size, buffer } = glyphBitmap(needs, scaleFactor)
    image.addRepresentation({ scaleFactor, width: size, height: size, buffer })
  }
  image.setTemplateImage(true)
  return image
}

export function registerTray(serverUp: Promise<TrayServer>): void {
  const supported = traySupported()
  let server: TrayServer | null = null
  let tray: Tray | null = null
  let lit = false
  let settle: ReturnType<typeof setTimeout> | null = null
  let offChange: (() => void) | null = null
  /** The master a press asked for, and its host, or a file `ui.open` asked for (lane N6), until a window that listens takes it. */
  let pending: { sessionId: string; hostId: string } | { path: string } | null = null
  const listening = new Map<number, WebContents>()

  const watchedFrom = (): string[] => server?.watchers?.watchers().map((w) => w.name) ?? []
  /** The masters' setting, his alone: Settings shows and sets this. */
  const isOn = (): boolean => supported && server?.store.getSetting(TRAY_SETTING) !== '0'
  /** The item is there for the masters, or as the sign while this Mac is watched, whatever the setting says. */
  const shown = (): boolean => isOn() || (supported && watchedFrom().length > 0)
  /** Whether the masters' watch is held for the item: only while the setting is on. */
  let holding = false

  const flush = (prefer?: BrowserWindow | null): void => {
    if (!pending) return
    const hears = (win: BrowserWindow): boolean => listening.has(win.webContents.id)
    const front = prefer && !prefer.isDestroyed() && hears(prefer) ? prefer : targetWindow(hears)
    if (!front) return
    if ('path' in pending) front.webContents.send('tray:open-file', pending.path)
    else front.webContents.send('tray:open', pending.sessionId, pending.hostId)
    pending = null
  }

  /**
   * One of the app's own windows in front: the one he had in front last, hidden or minimized or not, else the saved
   * windows opened. Never a helper's window (the full editor, a pop-out, the capture window): `targetWindow` with a
   * test takes only the app's own, which a Dock click's `activateWindows` does not.
   */
  const openWindow = (ask: { sessionId: string; hostId: string } | { path: string } | null): void => {
    pending = ask
    windowsGate.run(() => {
      const win = targetWindow(() => true)
      if (win) {
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
      } else void openSavedWindows()
      app.focus({ steal: true })
      flush(win)
    })
  }

  const pressed = (sessionId: string, hostId: string): void => {
    server?.masters.ack(hostId, sessionId)
    openWindow({ sessionId, hostId })
  }

  const paint = (): void => {
    if (!tray || !server) return
    const watched = watchedLine(watchedFrom())
    const needs = watched !== null || (holding && server.masters.snapshot().rows.some((row) => row.needsHim))
    tray.setToolTip(watched ? `${APP_NAME}: ${watched}` : needs ? `${APP_NAME}: a master needs you` : APP_NAME)
    if (needs === lit) return
    lit = needs
    tray.setImage(glyph(needs))
  }

  const popUp = (): void => {
    if (!tray || !server) return
    const { rows, away } = server.masters.snapshot()
    const items = trayMenu(rows, { app: APP_NAME, away, watchedFrom: watchedFrom(), masters: holding, capture: aimAvailable() })
    tray.popUpContextMenu(Menu.buildFromTemplate(trayTemplate(items, { master: (sessionId, hostId) => pressed(sessionId, hostId), open: () => openWindow(null), stopWatching: () => server?.watchers?.stop(), capture: () => void beginAim() })))
  }

  /** The masters' watch is held while the item is there and the setting is on, and only then. */
  const hold = (): void => {
    if (!server) return
    const want = !!tray && isOn()
    if (want === holding) return
    holding = want
    if (want) server.masters.hold(TRAY_HOLD)
    else server.masters.drop(TRAY_HOLD)
  }

  const apply = (): void => {
    if (!server) return
    if (shown() === !!tray) {
      hold()
      paint()
      return
    }
    if (tray) {
      offChange?.()
      offChange = null
      if (settle) clearTimeout(settle)
      settle = null
      tray.destroy()
      tray = null
      hold()
      return
    }
    lit = false
    tray = new Tray(glyph(false))
    tray.setToolTip(APP_NAME)
    tray.on('click', popUp)
    tray.on('right-click', popUp)
    offChange = server.masters.onChange(() => {
      if (settle) return
      settle = setTimeout(() => {
        settle = null
        paint()
      }, GLYPH_SETTLE_MS)
      settle.unref?.()
    })
    hold()
    // The watch may already run for a window, with a master that needs him held: nothing would change to say so.
    paint()
  }

  ipcMain.handle('tray:get', async () => {
    // No item where the platform has none, or where the server never came up to keep the setting.
    if (!supported || !(await serverUp.then(() => true, () => false))) return { supported: false, on: false }
    return { supported: true, on: isOn() }
  })
  ipcMain.handle('tray:set', async (e, on: unknown) => {
    if (!isAppWindow(e.sender.id)) throw new Error('forbidden')
    if (typeof on !== 'boolean') throw new Error('bad request: on must be true or false')
    if (!supported) return { supported: false, on: false }
    const running = await serverUp
    running.store.setSetting(TRAY_SETTING, on ? '1' : '0')
    apply()
    return { supported, on: isOn() }
  })
  // A window says it hears `tray:open` once its app shell is mounted: a press made with no window open waits for it.
  ipcMain.on('tray:ready', (e) => {
    const sender = e.sender
    if (!isAppWindow(sender.id)) return
    if (!listening.has(sender.id)) {
      listening.set(sender.id, sender)
      sender.once('destroyed', () => listening.delete(sender.id))
    }
    flush()
  })
  // Dev builds: a proof reads the menu as data and presses a row without the pointer.
  if (!app.isPackaged) {
    ipcMain.handle('debug:tray', () => {
      if (!server || !tray) return null
      const { rows, away } = server.masters.snapshot()
      return { lit, bounds: tray.getBounds(), items: trayMenu(rows, { app: APP_NAME, away, watchedFrom: watchedFrom(), masters: holding, capture: aimAvailable() }) }
    })
    ipcMain.handle('debug:tray-open', (_e, sessionId: unknown, hostId: unknown) => {
      if (typeof sessionId !== 'string') return openWindow(null)
      // A proof may name the master alone: its host is the row's.
      const row = server?.masters.snapshot().rows.find((r) => r.id === sessionId)
      pressed(sessionId, typeof hostId === 'string' ? hostId : (row?.hostId ?? ''))
    })
  }

  void serverUp.then(
    (running) => {
      server = running
      // Another of his computers asked this one to open a thread or a copied file (`ui.open`, lane N6): a window comes forward with it.
      running.uiOpen?.set({ thread: (sessionId, hostId) => openWindow({ sessionId, hostId }), file: (path) => openWindow({ path }) })
      // the sign: the mark comes and goes with who watches, and says it at once
      running.watchers?.onWatchers(() => {
        apply()
        paint()
      })
      apply()
    },
    () => undefined
  )
}
