/**
 * `reviews.list` answered from what the host holds (docs/agents/reviews.md "What a read costs").
 *
 * Every window watches `reviews.list {scope: 'all'}` and read it again on each `reviews-changed` push; the host sent
 * that push on any thread's status change, up to once a second for each socket, and each read joined the kept reviews
 * with a week of recorded rounds and decorated every thread in them. With 50 threads at work a window asked every
 * second and the answer was the same nearly every time.
 *
 * Here one answer is held for each set of params until something that can move it happens (`moved`: a round written,
 * a master's read, a note, a thread's status, a thread gone, a kept review's write), so every window that asks
 * between two changes shares one read.
 *
 * Who is told after a burst (`tell`). The push has two readers in a window: its reviews store, which reads
 * `reviews.list` (held here), and the Reviews page, which reads `reviews.history` (not held here: archived threads,
 * 90 days, every round). So:
 *  - a burst with a wide change in it (list.ts `watchReviews`) tells every watcher, as before this cache;
 *  - a burst of only the status noise of unarchived threads tells a watcher when the list it holds differs from the
 *    one it last got (read once for all of them and compared as text), or when its socket read `reviews.history`
 *    and has not been told since, and for `REVIEWS_WIDE_MS` after that push (so a page whose next read failed is
 *    told again, and a page since closed costs five minutes of pushes).
 */
import type { ReviewSummary, ReviewsListParams } from '@shared/contract-reviews'
import type { ReviewStore } from './store'

/**
 * The longest an answer is held with nothing said to have moved it. A list of many threads reads the last seven
 * days, so a review leaves it as the clock passes and no write says so.
 */
export const REVIEWS_HOLD_MS = 60_000
/** How long a socket that read `reviews.history` is told of every burst after the first push that followed the read. */
export const REVIEWS_WIDE_MS = 5 * 60_000

type Held = { reviews: ReviewSummary[]; json: string; at: number }
/**
 * A socket that asked `watch`: what it asked and the answer it was last given, as text. `wideUntil`: told of every
 * burst until then; forever while a `reviews.history` it read has had no push after it.
 */
export type ReviewsWatcher = { send: (p: ReviewsMoved) => void; params: ReviewsListParams | null; sent: string | null; wideUntil: number }
export type ReviewsMoved = { ids: string[]; sessionId?: string; masterId?: string }

const keyOf = (p: ReviewsListParams): string => `${p.scope}\0${p.id ?? ''}\0${p.open ? 1 : 0}\0${p.limit ?? ''}`

export class ReviewsLists {
  private readonly held = new Map<string, Held>()
  private readonly watchers = new Set<ReviewsWatcher>()
  private off: (() => void) | null = null
  /** A wide change came since the last tell. */
  private wide = false

  constructor(
    private readonly deps: {
      /** The whole read: the kept reviews joined with the recorded rounds. */
      read: (params: ReviewsListParams) => ReviewSummary[]
      /**
       * Hear what can move an answer: `moved` at once on each (and whether it is wide: list.ts `watchReviews`),
       * `tell` at most once a second after one. Started at the first ask, so a host no window reads listens to nothing.
       */
      listen: (moved: (wide: boolean) => void, tell: () => void) => () => void
      now?: () => number
      holdMs?: number
    }
  ) {}

  /** The answer for these params: the held one, else one read. A read that throws holds nothing. */
  list(params: ReviewsListParams, watcher?: ReviewsWatcher): ReviewSummary[] {
    const found = this.answer(params)
    if (watcher && params.watch) {
      watcher.params = params
      watcher.sent = found.json
    }
    return found.reviews
  }

  private answer(params: ReviewsListParams): Held {
    this.listen()
    const now = this.now()
    const key = keyOf(params)
    const held = this.held.get(key)
    if (held && now - held.at < (this.deps.holdMs ?? REVIEWS_HOLD_MS)) return held
    const reviews = this.deps.read(params)
    const fresh = { reviews, json: JSON.stringify(reviews), at: now }
    this.held.set(key, fresh)
    return fresh
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private listen(): void {
    this.off ??= this.deps.listen(
      (wide) => {
        this.held.clear()
        if (wide) this.wide = true
      },
      () => this.tell()
    )
  }

  /** A socket watches from now on: `list` with it records what it was given. */
  watch(send: (p: ReviewsMoved) => void): ReviewsWatcher {
    const watcher: ReviewsWatcher = { send, params: null, sent: null, wideUntil: 0 }
    this.watchers.add(watcher)
    return watcher
  }

  /**
   * This socket read something of reviews the host does not hold (`reviews.history`): it is told of the next burst
   * whatever its list says, since only it knows what that read showed.
   */
  readWide(watcher: ReviewsWatcher | undefined): void {
    if (watcher) watcher.wideUntil = Infinity
  }

  unwatch(watcher: ReviewsWatcher): void {
    this.watchers.delete(watcher)
  }

  /** A kept review was written (the store): nothing held stands. The engine says which review when it is done. */
  wrote(): void {
    this.held.clear()
  }

  /** A kept review changed (the engine): nothing held stands, and every watcher hears which review at once. */
  changed(p: ReviewsMoved): void {
    this.held.clear()
    for (const w of this.watchers) w.send(p)
  }

  /**
   * After a burst of changes: every watcher when the burst held a wide change; else each watcher whose list differs
   * from the one it last got, and each whose socket holds a read the host does not (`readWide`). What a socket
   * "got" moves only when it asks (`list`), so a window whose read failed is told again at the next burst.
   */
  private tell(): void {
    const wide = this.wide
    this.wide = false
    const now = this.now()
    for (const w of this.watchers) {
      if (wide || now < w.wideUntil) {
        // The first push after its read starts the clock: a page still open reads again and holds it forever anew.
        if (w.wideUntil === Infinity) w.wideUntil = now + REVIEWS_WIDE_MS
        w.send({ ids: [] })
        continue
      }
      let json: string | null = null
      try {
        if (w.params) json = this.answer(w.params).json
      } catch {
        // The read failed: the window asks and hears why.
      }
      if (json === null || json !== w.sent) w.send({ ids: [] })
    }
  }

  close(): void {
    this.off?.()
    this.off = null
    this.held.clear()
    this.watchers.clear()
  }
}

/** Every method of the store that writes: a new one is added here, and the test holds the list to the interface. */
export const REVIEW_WRITES = ['create', 'setReview', 'addRound', 'setRound', 'putSeat', 'addFindings', 'replaceFinding', 'trim'] as const satisfies readonly (keyof ReviewStore)[]

/** The store with `wrote` called after each of its writes, so no held answer outlives one. */
export function tellingWrites(store: ReviewStore, wrote: () => void): ReviewStore {
  const out: ReviewStore = { ...store }
  for (const name of REVIEW_WRITES) {
    const write = store[name] as (...args: never[]) => unknown
    ;(out as unknown as Record<string, unknown>)[name] = (...args: never[]) => {
      try {
        return write(...args)
      } finally {
        wrote()
      }
    }
  }
  return out
}
