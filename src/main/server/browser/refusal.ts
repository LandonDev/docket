import { BROWSER_WORDS } from './words'

export interface BrowserViewsOptions {
  headless: boolean
  /** the DevTools port this instance opened from its environment, if any */
  debugPort: string | null
  /** a One Docket window bound the pane this launch (`browser-view:bind`): the old layout never does */
  bound: boolean
  /** whether the app's own command line carries a switch (a DevTools port or pipe can come from argv too) */
  hasSwitch?: (name: string) => boolean
}

/** Why pages cannot open in this instance, or null. */
export function browserRefusal(o: BrowserViewsOptions, env: NodeJS.ProcessEnv = process.env): string | null {
  if (o.headless) return BROWSER_WORDS.noWindow
  // Every page of an instance with a DevTools port or pipe is reachable there (B0: nothing hides a view from it), so a
  // thread could drive or read it. A proof instance may say it knows (TEMP_CODE_BROWSER_ON_DEBUG_PORT=1); the installed
  // app never opens one.
  const debug = o.debugPort !== null || !!o.hasSwitch?.('remote-debugging-port') || !!o.hasSwitch?.('remote-debugging-pipe')
  if (debug && env['TEMP_CODE_BROWSER_ON_DEBUG_PORT'] !== '1') return BROWSER_WORDS.debugPort
  // With One Docket off the old app is untouched: no tools, no pages, nothing hidden running behind a layout with no pane.
  if (!o.bound) return BROWSER_WORDS.noPane
  return null
}
