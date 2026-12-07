import type { MastersState } from '@shared/mastersRules'

/**
 * The windows' share of the masters the main process holds (mastersWatch.ts):
 * the Masters page and the rail's mark read them from here, so a window asks
 * no host and opens no board for them (docs/agents/master-threads.md "The
 * Masters page"). A window joins and gets the state whole; after that it is
 * sent the state again only when it differs from what that window was last
 * told, once a burst. The watch is held from the first window to the last,
 * whatever the menu bar's setting says.
 */
export interface FeedWatch {
  hold(who: string): void
  drop(who: string): void
  state(): MastersState
  onChange(listener: () => void): () => void
}

/** One wait after a change before the windows are told: a fleet's pushes come in bursts, and a running step's log moves a batch four times a second. */
export const FEED_SETTLE_MS = 250

const FEED_HOLD = 'windows'

/** A window, and the state it was last told, as text: a push that moves nothing a window reads is not sent. */
type Listener = { send: (state: MastersState) => void; told: string }

export class MastersFeed {
  private readonly windows = new Map<number, Listener>()
  private offChange: (() => void) | null = null
  private settle: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly watch: FeedWatch,
    private readonly settleMs: number = FEED_SETTLE_MS
  ) {}

  /** A window listens from now: the state as it stands is the answer, and `send` gets each later one that differs. */
  join(id: number, send: (state: MastersState) => void): MastersState {
    if (!this.offChange) {
      this.watch.hold(FEED_HOLD)
      this.offChange = this.watch.onChange(() => this.changed())
    }
    const state = this.watch.state()
    this.windows.set(id, { send, told: JSON.stringify(state) })
    return state
  }

  has(id: number): boolean {
    return this.windows.has(id)
  }

  leave(id: number): void {
    if (!this.windows.delete(id) || this.windows.size > 0) return
    this.offChange?.()
    this.offChange = null
    if (this.settle) clearTimeout(this.settle)
    this.settle = null
    this.watch.drop(FEED_HOLD)
  }

  private changed(): void {
    if (this.settle) return
    this.settle = setTimeout(() => {
      this.settle = null
      const state = this.watch.state()
      const text = JSON.stringify(state)
      // Each window by what it was itself told: one that joined mid-burst holds a state the others never saw.
      for (const window of [...this.windows.values()]) {
        if (window.told === text) continue
        window.told = text
        window.send(state)
      }
    }, this.settleMs)
    this.settle.unref?.()
  }
}
