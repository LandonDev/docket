import { BROWSER_WORDS } from './words'

export interface BrowserViewsOptions {
  headless: boolean
  /** the DevTools port this instance opened, if any */
  debugPort: string | null
}

/** Why pages cannot open in this instance, or null. */
export function browserRefusal(o: BrowserViewsOptions, env: NodeJS.ProcessEnv = process.env): string | null {
  if (o.headless) return BROWSER_WORDS.noWindow
  // Every page of an instance with a DevTools port is reachable on it, so a thread could drive or read it there. A
  // proof instance may say it knows (TEMP_CODE_BROWSER_ON_DEBUG_PORT=1); the installed app never opens such a port.
  if (o.debugPort && env['TEMP_CODE_BROWSER_ON_DEBUG_PORT'] !== '1') return BROWSER_WORDS.debugPort
  return null
}
