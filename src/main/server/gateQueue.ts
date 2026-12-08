/**
 * The gate queue: one per host, every gate run on it in turn (CLAUDE.md
 * "Master threads"). A batch child's typecheck in merge_branch, a thread
 * outside a batch's commit tier, and the batch's own gate and release all
 * run through `run`, so two of them never share the box's cores, and a
 * caller waiting its turn hears where it stands. FIFO; a run that throws
 * answers its caller and never holds the next one back. One exception to
 * the order: a batch's gate keeps its turn for the release that follows it
 * (`Kept`), so no landing goes in between and the commit judged is the
 * commit tagged.
 */

export interface GateWait {
  /** 1 = next after the running one */
  position: number
  /** the running label first, then those queued ahead */
  ahead: string[]
}

/** What a run is, for whoever waits behind it ("Waiting to merge behind a release"). */
export type RunKind = 'gate' | 'release' | 'land'

/**
 * A turn kept for a follower: the run given it as `keep` holds the line when it ends, and only the run given it as
 * `follow` starts next, ahead of every waiter. `release` lets the line go when no follower comes (the gate failed,
 * the batch names no release); a kept turn nobody follows or releases lets go by itself after `KEEP_MS`, so a
 * caller that broke cannot stop the host's landings.
 */
export class Kept {
  /** set by the queue while this turn holds the line */
  drop: (() => void) | null = null
  released = false
  release(): void {
    this.released = true
    this.drop?.()
  }
}

/** How long a kept turn waits for its follower before the line moves on without it. */
export const KEEP_MS = 60_000

interface Entry {
  label: string
  what?: RunKind
  keep?: Kept
  follow?: Kept
  /** starts the run; set when it is queued */
  go: () => void
  onWait?: (w: GateWait) => void
  /** the thread the run is for (a batch child's merge_branch): the board says where it waits */
  owner?: string
  /** what names this run and no other (a batch's step: its master and the step's id): two batches may each queue a
   *  run under one label, and whoever asks where a run stands must be answered for its own (`stateOf`) */
  key?: string
}

/** A run that left the line before its turn: its signal aborted while it waited, and it ran nothing. */
export class LeftQueue extends Error {}

export class GateQueue {
  private running: Entry | null = null
  private runningSince: number | null = null
  private readonly waiting: Entry[] = []
  /** the turn a finished run kept for its follower, and the timer that lets it go */
  private kept: Kept | null = null
  private keptTimer: ReturnType<typeof setTimeout> | null = null
  private readonly listeners = new Set<(owners: string[]) => void>()
  private readonly runListeners = new Set<(run: { label: string; key?: string; owner?: string; ms: number }) => void>()

  /** Labels on the queue: the running one first, then the waiters in order. */
  get labels(): string[] {
    return [...(this.running ? [this.running.label] : []), ...this.waiting.map((e) => e.label)]
  }

  get busy(): boolean {
    return this.running !== null || this.waiting.length > 0 || this.kept !== null
  }

  /** How many runs are ahead of the owner's waiting run (1 = next); null when it waits for none. */
  aheadOf(owner: string): number | null {
    const i = this.waiting.findIndex((e) => e.owner === owner)
    // A turn kept for a release that is not queued yet is a run ahead all the same.
    return i < 0 ? null : i + (this.running || this.kept ? 1 : 0)
  }

  /**
   * The runs ahead of the owner's waiting run, in the order they will go: each as it was queued (its label, the
   * thread it is for, the key that names a batch's step), and for the one that runs now how long it has run. Null
   * when it waits for none. A run is priced by what it is (a landing's check, a batch's gate, a release), which
   * its key or its owner says (eta/host.ts `gateKindOf`).
   */
  aheadRuns(owner: string): { label: string; owner?: string; key?: string; running?: number }[] | null {
    const i = this.waiting.findIndex((e) => e.owner === owner)
    if (i < 0) return null
    const said = (e: Entry): { label: string; owner?: string; key?: string } => ({ label: e.label, ...(e.owner ? { owner: e.owner } : {}), ...(e.key ? { key: e.key } : {}) })
    return [...(this.running ? [{ ...said(this.running), ...(this.runningSince !== null ? { running: Date.now() - this.runningSince } : {}) }] : []), ...this.waiting.slice(0, i).map(said)]
  }

  /** Every run on the queue now, in the order they will go, as `aheadRuns` says each: what a landing that joined now would stand behind. */
  line(): { label: string; owner?: string; key?: string; running?: number }[] {
    const said = (e: Entry): { label: string; owner?: string; key?: string } => ({ label: e.label, ...(e.owner ? { owner: e.owner } : {}), ...(e.key ? { key: e.key } : {}) })
    return [...(this.running ? [{ ...said(this.running), ...(this.runningSince !== null ? { running: Date.now() - this.runningSince } : {}) }] : []), ...this.waiting.map(said)]
  }

  /** What the owner's waiting run is behind: the run that goes first (the running one, else the head of the line). */
  behind(owner: string): RunKind | null {
    const i = this.waiting.findIndex((e) => e.owner === owner)
    if (i < 0) return null
    if (!this.running && this.kept) return 'release'
    return (this.running ?? this.waiting[0])?.what ?? null
  }

  /** How long the owner's run has been running, in ms; null when it is not the one running. */
  runningFor(owner: string): number | null {
    return this.running?.owner === owner && this.runningSince !== null ? Date.now() - this.runningSince : null
  }

  /**
   * Where a run stands: running, for how long; waiting, behind how many; null when it is not on the queue. The
   * run is named by its key (a run given none, by its label): a label is what the line shows, and two runs may
   * share one.
   */
  stateOf(key: string): { running: number } | { ahead: number } | null {
    const named = (e: Entry): boolean => (e.key ?? e.label) === key
    if (this.running && named(this.running) && this.runningSince !== null) return { running: Date.now() - this.runningSince }
    const i = this.waiting.findIndex(named)
    return i < 0 ? null : { ahead: i + (this.running ? 1 : 0) }
  }

  /** Hears the owners of the runs on the queue each time it moves (a run queued, started or ended). */
  onChange(listener: (owners: string[]) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Hears each run as it ends, with how long it ran (not how long it waited): what a check has been taking here
   *  (eta/host.ts). `key` is the run's own name where it was given one (a batch step's, batch.ts `stepRunKey`). */
  onRun(listener: (run: { label: string; key?: string; owner?: string; ms: number }) => void): () => void {
    this.runListeners.add(listener)
    return () => this.runListeners.delete(listener)
  }

  /** Runs `fn` when every earlier run has finished. `onWait` hears the
   *  position at enqueue when the queue is busy and again each time a run
   *  ahead finishes; `owner` names the thread it runs for (`aheadOf`).
   *  `signal` aborting while the run still waits takes it out of the line
   *  at once: it rejects with LeftQueue, those behind move up, and its turn
   *  runs nothing. A run that has started is not touched. `key` names the
   *  run for `stateOf`. `opts.keep` holds the line when this run ends for
   *  the run queued with the same `Kept` as `opts.follow`, which goes next
   *  whoever waits (a batch's release after its gate). */
  run<T>(
    label: string,
    fn: () => Promise<T>,
    onWait?: (w: GateWait) => void,
    owner?: string,
    signal?: AbortSignal,
    key?: string,
    opts: { what?: RunKind; keep?: Kept; follow?: Kept } = {}
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let leave: (() => void) | null = null
      const entry: Entry = {
        label,
        onWait,
        ...(owner ? { owner } : {}),
        ...(key ? { key } : {}),
        ...(opts.what ? { what: opts.what } : {}),
        ...(opts.keep ? { keep: opts.keep } : {}),
        ...(opts.follow ? { follow: opts.follow } : {}),
        go: () => {
          if (leave) signal?.removeEventListener('abort', leave)
          // Its start is in place before anyone is told: whoever asks how long it has run asks of this run.
          const began = Date.now()
          this.runningSince = began
          this.changed(entry)
          // The line has moved on before the caller hears its answer; a run that throws ended all the same.
          void (async () => {
            try {
              return await fn()
            } finally {
              this.runningSince = null
              // A listener that throws must not take the run's answer with it.
              for (const l of this.runListeners) {
                try {
                  l({ label, ...(key ? { key } : {}), ...(owner ? { owner } : {}), ms: Date.now() - began })
                } catch {
                  // The run ended either way.
                }
              }
              this.running = null
              if (entry.keep && !entry.keep.released) this.hold(entry.keep)
              for (const w of this.waiting) this.report(w)
              this.changed(entry)
              this.pump()
            }
          })().then(resolve, reject)
        }
      }
      // The follower of the turn that holds the line, or of the run still going, stands first; of a run still
      // waiting, right behind it; anyone else joins the end.
      const leader = entry.follow ? this.waiting.findIndex((e) => e.keep === entry.follow) : -1
      if (entry.follow && (this.kept === entry.follow || this.running?.keep === entry.follow)) this.waiting.unshift(entry)
      else if (leader >= 0) this.waiting.splice(leader + 1, 0, entry)
      else this.waiting.push(entry)
      // A follower that took a place ahead of others moved them back one: each hears where it stands now.
      if (this.waiting.at(-1) === entry) this.report(entry)
      else for (const w of this.waiting) this.report(w)
      this.changed(entry)
      if (signal) {
        leave = () => {
          const i = this.waiting.indexOf(entry)
          if (i < 0) return
          this.waiting.splice(i, 1)
          for (const w of this.waiting) this.report(w)
          this.changed(entry)
          reject(new LeftQueue(label))
        }
        if (signal.aborted) return leave()
        signal.addEventListener('abort', leave, { once: true })
      }
      // Started on a later tick, as a run always was: its caller has its promise before anything of it runs.
      queueMicrotask(() => this.pump())
    })
  }

  /** The line stands still for `kept`'s follower until it comes, `kept` lets go, or `KEEP_MS` passes. */
  private hold(kept: Kept): void {
    this.kept = kept
    const drop = (): void => {
      if (this.kept !== kept) return
      this.kept = null
      kept.drop = null
      if (this.keptTimer) clearTimeout(this.keptTimer)
      this.keptTimer = null
      this.pump()
    }
    kept.drop = drop
    this.keptTimer = setTimeout(() => {
      console.warn('[gate-queue] a kept turn had no follower: the line moves on')
      drop()
    }, KEEP_MS)
    this.keptTimer.unref?.()
  }

  /** Starts the next run when none is going: the kept turn's follower, else the head of the line. */
  private pump(): void {
    if (this.running) return
    let i = 0
    if (this.kept) {
      i = this.waiting.findIndex((e) => e.follow === this.kept)
      if (i < 0) return
      // The turn passes to its follower: the line is its own again.
      const kept = this.kept
      this.kept = null
      kept.drop = null
      if (this.keptTimer) clearTimeout(this.keptTimer)
      this.keptTimer = null
    }
    const entry = this.waiting[i]
    if (!entry) return
    this.waiting.splice(i, 1)
    this.running = entry
    entry.go()
  }

  private changed(moved: Entry): void {
    if (!this.listeners.size) return
    // Told of every move, a batch's own step among them (it has no owner): the expected times rest on the line.
    const owners = [moved, ...(this.running ? [this.running] : []), ...this.waiting].flatMap((e) => (e.owner ? [e.owner] : []))
    const unique = [...new Set(owners)]
    for (const l of this.listeners) {
      // A listener that throws must not stop the line: a run that never starts stops every landing on the host.
      try {
        l(unique)
      } catch (err) {
        console.warn('[gate-queue] a change listener threw:', err)
      }
    }
  }

  private report(entry: Entry): void {
    if (!entry.onWait) return
    const entries = [...(this.running ? [this.running] : []), ...this.waiting]
    const position = entries.indexOf(entry)
    if (position <= 0) return
    try {
      entry.onWait({ position, ahead: entries.slice(0, position).map((e) => e.label) })
    } catch (err) {
      console.warn('[gate-queue] a wait listener threw:', err)
    }
  }
}

/** This host's queue (one process is one host). */
let current = new GateQueue()
export function gateQueue(): GateQueue {
  return current
}
/** Tests only. */
export function setGateQueue(q: GateQueue): void {
  current = q
}
