import type { BrowserWindowConstructorOptions, HandlerDetails, WindowOpenHandlerResponse } from 'electron'

/**
 * A terminal of the Servers page in a window of its own (docs/agents/servers.md "6. Servers page"). The page that has it
 * draws it: it opens an empty child window under a frame name that starts so, and fills it through a portal, as the
 * pop-out's is (popOut.ts). Unlike that one it is an ordinary window: it has the system's own buttons, a place in the
 * Dock's list, and nothing keeps it on top.
 */
export const SERVER_FRAME = 'tc-server-'
export const SERVER_WINDOW_MIN = { width: 360, height: 220 }
const SIZE = { width: 900, height: 560 }

/** The size the page asked for, as `window.open` was given it: the one he left the last such window at. */
export function askedSize(features: string): { width: number; height: number } {
  const said = (name: string): number | null => {
    const n = Number(new RegExp(`(?:^|,)\\s*${name}=(\\d{1,5})(?:,|$)`).exec(features)?.[1])
    return Number.isFinite(n) && n > 0 ? n : null
  }
  const [width, height] = [said('width'), said('height')]
  return width && height ? { width: Math.max(SERVER_WINDOW_MIN.width, width), height: Math.max(SERVER_WINDOW_MIN.height, height) } : SIZE
}

export function serverWindowOptions(features: string, backgroundColor: string, platform = process.platform): BrowserWindowConstructorOptions {
  return {
    ...askedSize(features),
    minWidth: SERVER_WINDOW_MIN.width,
    minHeight: SERVER_WINDOW_MIN.height,
    show: true,
    backgroundColor,
    autoHideMenuBar: true,
    // the bar over the terminal is the window's own on a Mac: 40px, the buttons on its middle
    ...(platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 12, y: 13 } } : {}),
    // none of the main window's preload or slot (popOut.ts); it draws on behind another window, as a terminal does
    webPreferences: { preload: undefined, additionalArguments: [], backgroundThrottling: false }
  }
}

/** The answer for a server's window; null for any other `window.open`. */
export function serverWindowAsked(details: Pick<HandlerDetails, 'url' | 'frameName' | 'features'>, backgroundColor: string): WindowOpenHandlerResponse | null {
  if (!details.frameName.startsWith(SERVER_FRAME) || details.url !== 'about:blank') return null
  return { action: 'allow', overrideBrowserWindowOptions: serverWindowOptions(details.features, backgroundColor) }
}

/** The page each such window is drawn by: the app menu's rows, pressed over one, are that page's to run. */
const pages = new WeakMap<object, object>()
export const drawnBy = <W extends object>(child: W, page: W): void => void pages.set(child, page)
export const pageOf = <W extends object>(win: W | null): W | null => (win ? ((pages.get(win) as W | undefined) ?? win) : null)
