import { BrowserWindow, screen, type BrowserWindowConstructorOptions } from 'electron'
import { SHEET_WIDTH, sheetPlacement, type AimRect } from '@shared/aim'
import { CAPTURE_BACKING } from '../capture'
import { aimWindowRef } from '../captureWindow'
import type { SheetState } from './session'

/**
 * The marks sheet's window (docs/agents/capture.md "The sheet"). It is made
 * once, hidden, a few seconds after launch, so a mark shows a page that is
 * already painted: nothing is built on the key press. On macOS it is a
 * panel: it takes the keyboard for his note without bringing Docket forward,
 * so the app he is in stays in front, a full-screen app and a game too. It
 * sits one level above the engine's own panels (the screen saver level),
 * shows on every Space, and opens and closes with no motion.
 *
 * The engine's tap takes every click outside the sheet while he aims, so the
 * sheet's frame is told to the engine at each show, move and resize, and
 * cleared when it hides.
 */

/** index.css's `--popover` per theme, the fill quick add's window wears (capture.test.ts holds it to the token). */
export const AIM_BACKING = CAPTURE_BACKING
/** One mark row (64px) over the 48px foot, before the page says how tall it is. */
export const SHEET_MIN_HEIGHT = 112
export const SHEET_MAX_HEIGHT = 520
/** The window is made this long after launch, clear of the launch's own windows painting. */
export const PREWARM_MS = 6_000

export const clampSheetHeight = (h: number): number => Math.max(SHEET_MIN_HEIGHT, Math.min(SHEET_MAX_HEIGHT, Math.round(Number.isFinite(h) ? h : SHEET_MIN_HEIGHT)))

export function aimWindowOptions(dark: boolean, preload: string, platform: NodeJS.Platform = process.platform): BrowserWindowConstructorOptions {
  return {
    width: SHEET_WIDTH,
    height: SHEET_MIN_HEIGHT,
    show: false,
    frame: false,
    // a panel on macOS: key without activating the app, over a full-screen app, in no Dock or app switcher
    type: platform === 'darwin' ? 'panel' : undefined,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: true,
    backgroundColor: dark ? AIM_BACKING.dark : AIM_BACKING.light,
    webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true }
  }
}

const overlaps = (a: AimRect, b: AimRect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

export interface PanelDeps {
  url(scheme: 'dark' | 'light'): string
  preload: string
  dark(): boolean
  /** The sheet's frame for the engine's tap; none clears it. */
  frame(frame?: AimRect): void
}

export class AimPanel {
  private win: BrowserWindow | null = null
  private loaded: Promise<void> = Promise.resolve()
  private marks: readonly AimRect[] = []
  private placed = false
  private last: SheetState | null = null
  private prewarm: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly deps: PanelDeps) {}

  /** Whether a message came from the sheet's own page. */
  owns(sender: Electron.WebContents): boolean {
    return !!this.win && !this.win.isDestroyed() && sender === this.win.webContents
  }

  /** Make the window, hidden, once the launch has settled. */
  warm(delayMs = PREWARM_MS): void {
    if (this.win || this.prewarm) return
    this.prewarm = setTimeout(() => {
      this.prewarm = null
      this.make()
    }, delayMs)
    this.prewarm.unref?.()
  }

  private make(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) return this.win
    const dark = this.deps.dark()
    const win = new BrowserWindow(aimWindowOptions(dark, this.deps.preload))
    // above the engine's panels, which hold the frozen screen at the screen saver level
    win.setAlwaysOnTop(true, 'screen-saver', 1)
    // Without skipTransformProcessType, Electron hides the Dock icon and changes Docket's process type to do this,
    // which takes about a second and can bring Docket forward mid-aim.
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    // The sheet's page opens nothing and goes nowhere: only loadURL moves its frame (as htmlPreview.ts does).
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event) => event.preventDefault())
    win.on('closed', () => {
      if (this.win === win) {
        this.win = null
        aimWindowRef.current = null
      }
    })
    win.on('hide', () => {
      if (!win.isDestroyed()) win.webContents.send('aim:hidden')
    })
    this.loaded = new Promise((done) => {
      win.webContents.once('did-finish-load', () => done())
      win.webContents.once('did-fail-load', () => done())
    })
    // The page asks for its state when it mounts; a state pushed before that is the one it gets.
    void win.loadURL(this.deps.url(dark ? 'dark' : 'light'))
    this.win = win
    aimWindowRef.current = win
    return win
  }

  /** The theme the system wears changed: the page and the backing follow. */
  scheme(dark: boolean): void {
    const win = this.win
    if (!win || win.isDestroyed()) return
    win.setBackgroundColor(dark ? AIM_BACKING.dark : AIM_BACKING.light)
    win.webContents.send('aim:scheme', dark ? 'dark' : 'light')
  }

  push(state: SheetState): void {
    this.last = state
    const win = this.win
    if (win && !win.isDestroyed()) win.webContents.send('aim:state', state)
  }

  state(): SheetState | null {
    return this.last
  }

  private frameNow(): void {
    const win = this.win
    if (!win || win.isDestroyed() || !win.isVisible()) return this.deps.frame(undefined)
    const b = win.getBounds()
    this.deps.frame({ x: b.x, y: b.y, w: b.width, h: b.height })
    // the room under the sheet's top, so the page holds its list to it and the sheet never rises from under the pointer
    const a = screen.getDisplayMatching(b).workArea
    win.webContents.send('aim:room', a.y + a.height - b.y)
  }

  private place(win: BrowserWindow, height: number): void {
    const first = this.marks[0]
    const display = first ? screen.getDisplayMatching({ x: Math.round(first.x), y: Math.round(first.y), width: Math.max(1, Math.round(first.w)), height: Math.max(1, Math.round(first.h)) }) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const a = display.workArea
    const at = sheetPlacement({ x: a.x, y: a.y, w: a.width, h: a.height }, this.marks, { w: SHEET_WIDTH, h: height })
    win.setBounds({ x: at.x, y: at.y, width: SHEET_WIDTH, height })
    this.placed = true
  }

  /** Show beside the marks and take the keyboard. It moves only when it is first shown or a mark now lies under it. */
  show(marks: readonly AimRect[]): void {
    this.marks = marks
    const win = this.make()
    void this.loaded.then(() => {
      if (win.isDestroyed()) return
      const b = win.getBounds()
      const under = marks.some((m) => overlaps(m, { x: b.x, y: b.y, w: b.width, h: b.height }))
      if (!this.placed || !win.isVisible() || under) this.place(win, b.height)
      if (!win.isVisible()) {
        win.webContents.send('aim:shown')
        // Electron's show() activates the app even for a panel, which would pull him out of the app he marks and bring
        // a Docket window forward. A panel shown inactive and then focused becomes key without activating the app.
        win.showInactive()
        win.focus()
      }
      this.frameNow()
    })
  }

  showInactive(): void {
    const win = this.make()
    void this.loaded.then(() => {
      if (win.isDestroyed()) return
      if (!win.isVisible()) win.showInactive()
      this.frameNow()
    })
  }

  hide(): void {
    this.placed = false
    this.marks = []
    const win = this.win
    if (win && !win.isDestroyed() && win.isVisible()) win.hide()
    this.deps.frame(undefined)
  }

  /**
   * The page's own height: the window follows with no motion. A shown sheet grows down from where it is, so a row
   * or the list never moves it from under the pointer; it rises only as far as its display's bottom needs, and is
   * placed again only if it would now cover a mark.
   */
  size(height: number): void {
    const win = this.win
    if (!win || win.isDestroyed()) return
    const b = win.getBounds()
    const next = clampSheetHeight(height)
    if (next === b.height) return
    if (!win.isVisible()) {
      win.setBounds({ ...b, height: next })
      return this.frameNow()
    }
    const a = screen.getDisplayMatching(b).workArea
    const y = b.y + next > a.y + a.height ? Math.max(a.y, a.y + a.height - next) : b.y
    const grown = { x: b.x, y, width: b.width, height: next }
    if (this.marks.some((m) => overlaps(m, { x: grown.x, y: grown.y, w: grown.width, h: grown.height }))) this.place(win, next)
    else win.setBounds(grown)
    this.frameNow()
  }

  destroy(): void {
    if (this.prewarm) clearTimeout(this.prewarm)
    this.prewarm = null
    this.win?.destroy()
    this.win = null
    aimWindowRef.current = null
  }
}
