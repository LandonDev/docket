/**
 * Every stroke saves (the plan's "The paint"): a beat after the last stroke the
 * answer goes, one save at a time, the newest cells winning. A save that gets
 * no answer says so and goes again, sooner first, then every 15 s. Until a
 * save of exactly those cells lands they are kept in the tab
 * (`keep`), so nothing painted is lost to a reload or a dropped line. A
 * refusal the visitor can act on (the poll closed, the session lapsed) stops
 * the saves and is handed up.
 */
import type { Refused, Result } from './api'
import type { Saved } from './wire'

/** The beat after a stroke before it is sent. */
export const SAVE_BEAT_MS = 600
const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000]

export type SaveState = { at: 'idle' } | { at: 'saving' } | { at: 'saved'; savedAt: number } | { at: 'failed'; tries: number } | { at: 'refused'; refused: Refused }

/** A failure worth sending again: no answer, the service's own failure, or its rate window. */
export const retriable = (r: Refused) => r.code === 'network' || r.code === 'server' || r.code === 'rate' || r.status === 0 || r.status >= 500

type Timers = { set: (fn: () => void, ms: number) => unknown; clear: (t: unknown) => void }
const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) }

export class Saver {
  private pending: string | null = null
  private flight: Promise<void> | null = null
  private timer: unknown = null
  private tries = 0
  private stopped = false

  constructor(
    private readonly o: {
      post: (cells: string) => Promise<Result<Saved>>
      onState: (s: SaveState) => void
      /** the return key, from the first save */
      onKey?: (key: string) => void
      /** what the tab keeps until it is saved; null once it is */
      keep?: (cells: string | null) => void
      beat?: number
      timers?: Timers
    }
  ) {}

  /** The visitor's newest cells: kept at once, sent a beat later. */
  change(cells: string): void {
    if (this.stopped) return
    this.pending = cells
    this.o.keep?.(cells)
    this.schedule(this.o.beat ?? SAVE_BEAT_MS)
  }

  /** Sends what waits now; true once every cell painted is saved. A failure keeps its own retry going. */
  async flush(): Promise<boolean> {
    if (this.stopped) return false
    if (this.flight) await this.flight
    if (this.pending !== null && !this.stopped) {
      this.clear()
      await this.send()
    }
    return this.pending === null && !this.stopped
  }

  /** Whether cells are still waiting to be saved. */
  get dirty(): boolean {
    return this.pending !== null
  }

  stop(): void {
    this.stopped = true
    this.clear()
  }

  private clear(): void {
    if (this.timer !== null) (this.o.timers ?? realTimers).clear(this.timer)
    this.timer = null
  }

  private schedule(ms: number): void {
    this.clear()
    this.timer = (this.o.timers ?? realTimers).set(() => {
      this.timer = null
      void this.send()
    }, ms)
  }

  private send(): Promise<void> {
    if (this.flight) return this.flight
    if (this.pending === null || this.stopped) return Promise.resolve()
    const cells = this.pending
    this.o.onState({ at: 'saving' })
    this.flight = this.o.post(cells).then((r) => {
      this.flight = null
      if (this.stopped) return
      if (r.ok) {
        this.tries = 0
        if (this.pending === cells) {
          this.pending = null
          this.o.keep?.(null)
        }
        if (r.value.key) this.o.onKey?.(r.value.key)
        if (this.pending !== null) return this.send()
        this.o.onState({ at: 'saved', savedAt: r.value.savedAt })
        return
      }
      if (retriable(r)) {
        this.tries++
        this.o.onState({ at: 'failed', tries: this.tries })
        this.schedule(BACKOFF_MS[Math.min(this.tries, BACKOFF_MS.length) - 1]!)
        return
      }
      this.stopped = true
      this.o.onState({ at: 'refused', refused: r })
    })
    return this.flight
  }
}
