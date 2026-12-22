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

/** What the server knows that a page's fence and files need (server/index.ts sets it; null in a test and before boot). */
export interface BrowserServerFacts {
  /** the key of the thread's workspace: which sign-in jar its pages use */
  workspaceKey(threadId: string): string | undefined
  /** whether an address is one of Docket's own pages, here or on a linked computer */
  own(url: string): boolean
  /** the folders a thread may upload from */
  roots(threadId: string): string[]
  /** where a thread's downloads land */
  downloads(threadId: string): string
  /** where the picture of a step held for his press lands; '' for a thread with no folder here */
  pictures?(threadId: string): string
  /** the thread's title, as his sign-in card names it */
  title?(threadId: string): string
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
  facts: BrowserServerFacts | null
  wake: ((threadId: string, text: string) => void) | null
  /** Set once the engine exists: an archived thread's pages close. Null while no page was ever opened here. */
  closeThread: ((threadId: string) => void) | null
  /** Main calls it once pages begin to open here (a pane bound): the server offers them to the box again. */
  opened: (() => void) | null
} = { box: null, current: null, facts: null, wake: null, closeThread: null, opened: null }
