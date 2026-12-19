import type { DesktopBrowser } from './desktop/engine'

/**
 * How the server's tools reach this computer's browser engine: set by main (src/main/browserViews.ts) on a computer
 * with Docket's window, null on the box and in tests. `wake` is the server's: how a thread hears he handed a page back.
 */
export interface BrowserHost {
  /** why pages cannot open here, or null */
  refusal(): string | null
  engine(): Promise<DesktopBrowser>
}

export const browserHooks: { current: BrowserHost | null; wake: ((threadId: string, text: string) => void) | null } = { current: null, wake: null }
