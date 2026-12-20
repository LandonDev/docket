/**
 * Every page of the in-app browser on this computer, by id: whose thread it is, where it points, who drives it, and
 * when it was last used or seen. Pure bookkeeping: the engine owns the live view behind each entry. A page lives here,
 * in main, not in the pane: a closed pane, a reloaded window or a renderer crash leaves it running.
 */

export type PageState = 'loading' | 'live' | 'failed' | 'asleep'
/** Why a page did not load: its own dev server gone, the fence, a certificate, no such name, anything else, or a crash. */
export type PageFailure = 'server' | 'refused' | 'certificate' | 'name' | 'unreachable' | 'crashed'

export interface PageDownload {
  name: string
  path: string
  bytes: number
  state: 'saving' | 'saved' | 'failed'
}

export interface PageEntry {
  id: string
  /** the thread the page belongs to (a subagent's root) */
  threadId: string
  url: string
  title: string
  /** the dev server it is on now; null on the web */
  port: number | null
  /** the session it runs in: its workspace's jar, or a fresh one of the thread's own (session.ts) */
  partition: string
  state: PageState
  /** why it failed, in his words */
  failure?: string
  failureKind?: PageFailure
  /** what the thread said the page needs of him (`browser_needs_you`), until he takes it or hands it back */
  needs?: string
  /** what the page saved, newest last */
  downloads: PageDownload[]
  /** when the thread last read or acted on it */
  lastUse: number
  /** the order of its last use among all pages: two uses in one millisecond still have an order */
  used: number
  /** while a window shows it */
  shown: boolean
  /** when it was last hidden */
  hiddenAt: number
  opened: number
}

/** His settings' defaults (`browser.maxPages`); a page he is looking at is never dropped. */
export const PAGE_LIMITS = {
  maxPages: 8,
  /** a thread's pages, awake or asleep: past this an open is refused until it closes one */
  maxPerThread: 16,
  /** every awake page's memory together (`browser.maxMemoryMb`): over it, hidden pages sleep, least recently used first */
  maxMemoryMb: 1_536,
  /** hidden and unused this long: dropped to its address, opened again on the next read or show */
  sleepMs: 10 * 60_000,
  /** unused and unseen this long: closed */
  closeMs: 60 * 60_000
}

export interface Sweep {
  sleep: string[]
  close: string[]
}

export class PageBook {
  private readonly pages = new Map<string, PageEntry>()
  private next = 1
  private uses = 0

  constructor(
    private readonly now: () => number = Date.now,
    private readonly limits = PAGE_LIMITS
  ) {}

  add(threadId: string, url: string, port: number | null, partition = ''): PageEntry {
    const at = this.now()
    const page: PageEntry = { id: `p${this.next++}`, threadId, url, title: '', port, partition, state: 'loading', downloads: [], lastUse: at, used: ++this.uses, shown: false, hiddenAt: at, opened: at }
    this.pages.set(page.id, page)
    return page
  }

  get(id: string): PageEntry | undefined {
    return this.pages.get(id)
  }

  remove(id: string): void {
    this.pages.delete(id)
  }

  /** An open that was refused: the page never was, and its number is the next page's. */
  retract(id: string): void {
    if (this.pages.delete(id) && id === `p${this.next - 1}`) this.next -= 1
  }

  /** A thread's pages, oldest first. */
  of(threadId: string): PageEntry[] {
    return [...this.pages.values()].filter((p) => p.threadId === threadId)
  }

  all(): PageEntry[] {
    return [...this.pages.values()]
  }

  touch(id: string): void {
    const p = this.pages.get(id)
    if (!p) return
    p.lastUse = this.now()
    p.used = ++this.uses
  }

  setShown(id: string, shown: boolean): void {
    const p = this.pages.get(id)
    if (!p || p.shown === shown) return
    p.shown = shown
    if (!shown) p.hiddenAt = this.now()
  }

  /** The thread's page a call means: the one named, else the one it used last. */
  pick(threadId: string, id?: string): PageEntry | undefined {
    if (id) {
      const p = this.pages.get(id)
      return p?.threadId === threadId ? p : undefined
    }
    return this.of(threadId).sort((a, b) => b.used - a.used)[0]
  }

  /** How many pages hold a live view now. */
  awake(): number {
    return [...this.pages.values()].filter((p) => p.state !== 'asleep').length
  }

  /** The page to put to sleep for room: the least recently used one that holds a view (`held`) and no window shows, never `except`. */
  spare(except: string, held: (id: string) => boolean): PageEntry | undefined {
    return [...this.pages.values()]
      .filter((p) => p.id !== except && !p.shown && held(p.id))
      .sort((a, b) => Math.max(a.lastUse, a.hiddenAt) - Math.max(b.lastUse, b.hiddenAt))[0]
  }

  get max(): { pages: number; perThread: number; memoryMb: number } {
    return { pages: this.limits.maxPages, perThread: this.limits.maxPerThread, memoryMb: this.limits.maxMemoryMb }
  }

  /**
   * What to put to sleep and what to close now: hidden and unused past `sleepMs` sleeps; unused and unseen past
   * `closeMs` closes; and over the ceiling, the least recently used hidden live pages sleep until it holds. A shown
   * page is never touched.
   */
  sweep(): Sweep {
    const now = this.now()
    const out: Sweep = { sleep: [], close: [] }
    const idle = (p: PageEntry): number => now - Math.max(p.lastUse, p.hiddenAt)
    for (const p of this.pages.values()) {
      if (p.shown) continue
      if (idle(p) >= this.limits.closeMs) out.close.push(p.id)
      else if (p.state !== 'asleep' && idle(p) >= this.limits.sleepMs) out.sleep.push(p.id)
    }
    const gone = new Set([...out.sleep, ...out.close])
    const awake = [...this.pages.values()].filter((p) => p.state !== 'asleep' && !gone.has(p.id))
    const over = awake.length - this.limits.maxPages
    if (over > 0)
      out.sleep.push(
        ...awake
          .filter((p) => !p.shown)
          .sort((a, b) => Math.max(a.lastUse, a.hiddenAt) - Math.max(b.lastUse, b.hiddenAt))
          .slice(0, over)
          .map((p) => p.id)
      )
    return out
  }
}
