import type { DesktopBrowser } from './desktop/engine'

/**
 * How the server's tools reach this computer's browser engine: set by main (src/main/browserViews.ts) on a computer
 * with Docket's window. Linux sets the box hook separately. `wake` is the server's: how a thread hears he handed a page back.
 */
export interface BrowserHost {
  /** why pages cannot open here, or null */
  refusal(): string | null
  engine(): Promise<DesktopBrowser>
}

export const browserHooks: {
  box: {
    offered(thread: string): boolean
    viaWork(thread: string): boolean
    tokenFor(thread: string): string
    check(thread: string, token: string): boolean
    list(thread: string): { name: string; description: string; inputSchema: Record<string, unknown> }[]
    call(thread: string, name: string, args: unknown, signal?: AbortSignal): Promise<string>
  } | null
  current: BrowserHost | null
  wake: ((threadId: string, text: string) => void) | null
  /** Set once the engine exists: an archived thread's pages close. Null while no page was ever opened here. */
  closeThread: ((threadId: string) => void) | null
} = { box: null, current: null, wake: null, closeThread: null }
