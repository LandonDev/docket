/**
 * The in-app browser's pane, as the window and main share it (docs/agents/browser.md). It travels over the window's
 * own IPC (src/main/browserViews.ts), never the server's wire, so the phone's contract is untouched (B9 adds it).
 */

export type BrowserPageState = 'loading' | 'live' | 'failed' | 'asleep'
export type BrowserPageDriver = 'agent' | 'owner'

export interface BrowserPage {
  id: string
  threadId: string
  url: string
  title: string
  /** the thread's dev server it is on; null on the web */
  port: number | null
  state: BrowserPageState
  /** why it did not load, in his words */
  failure?: string
  /** what kind of failure, for the pane's words */
  failureKind?: 'server' | 'refused' | 'certificate' | 'name' | 'unreachable' | 'crashed'
  /** what the thread said the page needs of him */
  needs?: string
  /** the newest files it saved */
  downloads?: { name: string; path: string; state: 'saving' | 'saved' | 'failed' }[]
  driver: BrowserPageDriver
  /** the page has somewhere to go back to (its history); Back is lit only then */
  canGoBack?: boolean
}

export interface BrowserBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface BrowserPointer {
  pageId: string
  x: number
  y: number
  label: string
}

/** What the window asks of main: one channel each, every one answered only to the window's own top frame. */
export const BROWSER_VIEW = {
  /** a One Docket window says its pane is bound: until one does, this launch has no browser (the old layout never does) */
  bind: 'browser-view:bind',
  /** whether pages open here, and the thread's pages and servers */
  state: 'browser-view:state',
  /** open a page on one of the thread's servers (his press) */
  open: 'browser-view:open',
  /** his address from the bar: the page in view goes there, or a new page opens */
  go: 'browser-view:go',
  /** show a saved file in its folder (his press; the app never opens one) */
  reveal: 'browser-view:reveal',
  /** open the page's address in his own browser (his press, on a page that does not open here) */
  external: 'browser-view:external',
  show: 'browser-view:show',
  hide: 'browser-view:hide',
  freeze: 'browser-view:freeze',
  navigate: 'browser-view:navigate',
  close: 'browser-view:close',
  take: 'browser-view:take',
  handBack: 'browser-view:hand-back',
  scheme: 'browser-view:scheme',
  /** pushes */
  pages: 'browser-view:pages',
  focus: 'browser-view:focus',
  key: 'browser-view:key',
  /** what a page did that he would see in a browser, while he holds it: a dialog, a download */
  notice: 'browser-view:notice',
  opened: 'browser-view:opened'
} as const

export interface BrowserViewState {
  /** null when pages open here; else why not, in his words */
  refusal: string | null
  pages: BrowserPage[]
  /** the thread's dev servers here, by port */
  servers: number[]
}

/** What a page did while he held it, said to him once (a toast): a dialog and how it was answered, a download. */
export type BrowserNotice =
  | { kind: 'dialog'; message: string; answer: string }
  | { kind: 'download'; name: string; state: 'saved' | 'refused'; path?: string; why?: string }
