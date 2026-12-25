import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, globalShortcut, ipcMain, Menu, shell, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { EDITOR_KEY_IDS, EMPTY_MENU_STATE, MENU_TREE, resolveMenu, runsInMain, sameMenuState, WORK_ONLY_IDS, type MenuNode, type MenuState } from '../shared/menuTree'
import { createWindow } from './windows'
import { reloadWindow } from './windowRescue'
import { windowsGate } from './windowGate'
import { hostProfileRunning, profileHost } from './server/doctorProfile'
import { beginAim } from './aim'
import { pageOf } from './serverWindow'

/** Only set while a dev-only synthetic click runs: a menu can be clicked
 *  from CDP while the app is not frontmost, when nothing is focused. */
let debugTarget: BrowserWindow | null = null

/** Custom items go to whichever window the user is looking at; New Window
 *  too, so it runs through the renderer's command map like the key does.
 *  Only with no window to ask (all closed, app still in the dock) does
 *  main open one itself. */
function dispatch(id: string): void {
  if (id === 'profile_host') {
    if (hostProfileRunning()) return
    void profileHost({ seconds: 10 }).then(({ path }) => shell.showItemInFolder(path)).catch((error) => {
      console.error(`[doctor] ${String(error).replace(/[\r\n]+/g, ' ')}`)
    })
    return
  }
  if (id === 'show_logs') {
    // The directory the server writes its logs and profiles to.
    const dir = join(app.getPath('userData'), 'logs')
    mkdirSync(dir, { recursive: true })
    void shell.openPath(dir)
    return
  }
  if (id === 'quit') {
    app.quit()
    return
  }
  if (id === 'capture') {
    // Capture's aim, as the double ⌘ starts it: no window is asked and none comes forward.
    beginAim()
    return
  }
  if (id === 'reload_window' || id === 'force_reload') {
    // In main, so a page that stopped answering still reloads, and what lay over the window goes (windowRescue.ts);
    // Force Reload skips the cache. Pressed over a window the page draws (a server's terminal), it is that page's.
    const win = pageOf(BrowserWindow.getFocusedWindow()) ?? debugTarget
    if (win && !win.isDestroyed()) reloadWindow(win, { by: 'menu', ignoreCache: id === 'force_reload' })
    return
  }
  const win = pageOf(BrowserWindow.getFocusedWindow()) ?? debugTarget
  if (!win || win.isDestroyed()) {
    if (id === 'new_window') windowsGate.run(() => void createWindow())
    return
  }
  win.webContents.send('native:menu', id)
}

function toItem(node: MenuNode): MenuItemConstructorOptions {
  if (node.kind === 'separator') return { type: 'separator' }
  if (node.kind === 'submenu') return { label: node.label, submenu: node.items.map(toItem) }
  if (node.kind === 'role') {
    return {
      role: node.role as MenuItemConstructorOptions['role'],
      ...(node.label ? { label: node.label } : {}),
      ...(node.accelerator ? { accelerator: node.accelerator } : {})
    }
  }
  return {
    id: node.id,
    label: node.label,
    ...(node.accelerator ? { accelerator: process.platform !== 'darwin' && node.offMac ? node.offMac : node.accelerator } : {}),
    // The page owns the key (a focused terminal keeps ⌃` for the shell, a Work editor ⌘P for Print); the
    // item only shows it. registerAccelerator is Windows and Linux only, so on macOS the key's own click is
    // dropped (its Ctrl or ⌘; Return on the item from menu navigation is also "by accelerator" and still runs).
    ...(node.pageKey ? { registerAccelerator: false } : {}),
    ...(node.enabled === false ? { enabled: false } : {}),
    ...(node.macOnly && process.platform !== 'darwin' ? { visible: false } : {}),
    ...(node.checkbox ? { type: 'checkbox' as const, checked: node.checked === true } : {}),
    click: (_item, _window, event) => {
      if (node.pageKey && event?.triggeredByAccelerator && (event.ctrlKey || event.metaKey)) return
      dispatch(node.id)
    }
  }
}

export function buildMenu(state: MenuState = EMPTY_MENU_STATE): Menu {
  const template: MenuItemConstructorOptions[] = resolveMenu(MENU_TREE, state).map((section) => ({
    label: section.label,
    ...(section.role ? { role: section.role } : {}),
    submenu: section.items.map(toItem)
  }))
  return Menu.buildFromTemplate(template)
}

let installed: Menu | null = null
/** With no window to say otherwise (none focused, none reported yet): every row at rest, and Work's own rows left out, since no window is there to open them in. */
const NO_WINDOW: MenuState = { ...EMPTY_MENU_STATE, hidden: [...WORK_ONLY_IDS] }

let applied: MenuState = NO_WINDOW

/** Each window's last word over `menu:state`, by webContents id. */
const states = new Map<number, MenuState>()

/** Electron cannot relabel a built item: a new state is a new menu, built only when it differs. */
function apply(state: MenuState): void {
  if (installed && sameMenuState(state, applied)) return
  applied = state
  installed = buildMenu(state)
  Menu.setApplicationMenu(installed)
}

/** The focused window's state, or every row enabled and every toggle Show with none. */
export function applyFocusedMenu(): void {
  const win = pageOf(BrowserWindow.getFocusedWindow())
  apply((win && !win.isDestroyed() && states.get(win.webContents.id)) || NO_WINDOW)
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []

const ticks = (value: unknown): Record<string, boolean> =>
  value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).filter((e): e is [string, boolean] => typeof e[1] === 'boolean'))
    : {}

/** A window said what it shows; it reaches the menu now if that window is the focused one,
 *  else when it is next focused. */
export function receiveMenuState(contents: WebContents, raw: unknown): void {
  const value = (raw ?? {}) as Partial<MenuState>
  if (!states.has(contents.id)) {
    const id = contents.id
    contents.once('destroyed', () => {
      states.delete(id)
      applyFocusedMenu()
    })
  }
  const editing = strings(value.editing).filter((id) => (EDITOR_KEY_IDS as readonly string[]).includes(id))
  // A window may hide Work's own rows and nothing else.
  const hidden = strings(value.hidden).filter((id) => (WORK_ONLY_IDS as readonly string[]).includes(id))
  states.set(contents.id, {
    open: strings(value.open),
    disabled: strings(value.disabled),
    checked: ticks(value.checked),
    ...(editing.length ? { editing } : {}),
    ...(hidden.length ? { hidden } : {}),
    ...(value.live === true ? { live: true } : {})
  })
  if (pageOf(BrowserWindow.getFocusedWindow())?.webContents === contents) applyFocusedMenu()
}

export function registerMenu(): void {
  apply(NO_WINDOW)
  ipcMain.on('menu:state', (event, state: unknown) => receiveMenuState(event.sender, state))
  // A Windows window has no native bar to click: its in-app bar asks for main's own rows by id.
  ipcMain.on('menu:run', (_event, id: unknown) => {
    if (typeof id === 'string' && runsInMain(id)) dispatch(id)
  })
  app.on('browser-window-focus', applyFocusedMenu)
  // A window that lost the focus to no other window of ours (minimized, the last one hidden): the menu goes back to the
  // rows that need no window. Asked a turn later, since a blur comes before the next window's focus.
  app.on('browser-window-blur', () => setTimeout(applyFocusedMenu, 0))
  if (process.platform === 'darwin') registerZoomKeys()
}

/** On macOS 26 AppKit swallows ⌘− (and can ⌘0) before the menu, Chromium or
 *  the page sees it, while ⌘= gets through. A shortcut held only while one of
 *  our windows is focused sits above that layer; it runs the same command
 *  the menu item does, and the renderer's debounce absorbs a second route. */
const ZOOM_KEYS: Record<string, string> = { 'CmdOrCtrl+-': 'zoom_out', 'CmdOrCtrl+0': 'zoom_reset' }

function registerZoomKeys(): void {
  const hold = (): void => {
    for (const [key, id] of Object.entries(ZOOM_KEYS)) {
      if (!globalShortcut.isRegistered(key)) globalShortcut.register(key, () => dispatch(id))
    }
  }
  const release = (): void => {
    for (const key of Object.keys(ZOOM_KEYS)) globalShortcut.unregister(key)
  }
  app.on('browser-window-focus', hold)
  // Moving between our own windows blurs one before focusing the next.
  app.on('browser-window-blur', () => setImmediate(() => {
    if (!BrowserWindow.getFocusedWindow()) release()
  }))
  app.on('will-quit', release)
  if (BrowserWindow.getFocusedWindow()) hold()
}

/** Dev-only: lets the exit test exercise menu wiring without a keyboard. */
export function clickMenuItem(id: string, target?: BrowserWindow | null): boolean {
  const item = (installed ?? Menu.getApplicationMenu())?.getMenuItemById(id)
  if (!item) return false
  debugTarget = target ?? null
  try {
    item.click()
  } finally {
    debugTarget = null
  }
  return true
}
