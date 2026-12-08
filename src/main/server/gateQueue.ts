/**
 * The gate queue: one per host, every gate run on it in turn (CLAUDE.md
 * "Master threads"). A batch child's typecheck in merge_branch, a thread
 * outside a batch's commit tier, and the batch's own gate and release all
 * run through `run`, so two of them never share the box's cores, and a
 * caller waiting its turn hears where it stands. FIFO; a run that throws
 * answers its caller and never holds the next one back.
 */

export interface GateWait {
  /** 1 = next after the running one */
  position: number
  /** the running label first, then those queued ahead */
  ahead: string[]
}

interface Entry {
  label: string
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
  private tail: Promise<void> = Promise.resolve()
  private readonly listeners = new Set<(owners: string[]) => void>()
  private readonly runListeners = new Set<(run: { label: string; key?: string; owner?: string; ms: number }) => void>()

  /** Labels on the queue: the running one first, then the waiters in order. */
  get labels(): string[] {
    return [...(this.running ? [this.running.label] : []), ...this.waiting.map((e) => e.label)]
  }

  get busy(): boolean {
    return this.running !== null || this.waiting.length > 0
  }

  /** How many runs are ahead of the owner's waiting run (1 = next); null when it waits for none. */
  aheadOf(owner: string): number | null {
    const i = this.waiting.findIndex((e) => e.owner === owner)
    return i < 0 ? null : i + (this.running ? 1 : 0)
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
   *  run for `stateOf`. */
  run<T>(label: string, fn: () => Promise<T>, onWait?: (w: GateWait) => void, owner?: string, signal?: AbortSignal, key?: string): Promise<T> {
    const entry: Entry = { label, onWait, ...(owner ? { owner } : {}), ...(key ? { key } : {}) }
    this.waiting.push(entry)
    this.report(entry)
    this.changed(entry)
    let leave: (() => void) | null = null
    const turn = this.tail.then(async () => {
      const i = this.waiting.indexOf(entry)
      // It left the line while it waited: nothing to run.
      if (i < 0) return undefined as T
      if (leave) signal?.removeEventListener('abort', leave)
      this.waiting.splice(i, 1)
      this.running = entry
      // Its start is in place before anyone is told: whoever asks how long it has run asks of this run.
      const began = Date.now()
      this.runningSince = began
      this.changed(entry)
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
        for (const w of this.waiting) this.report(w)
        this.changed(entry)
      }
    })
    this.tail = turn.then(
      () => undefined,
      () => undefined
    )
    if (!signal) return turn
    return new Promise<T>((resolve, reject) => {
      leave = () => {
        const i = this.waiting.indexOf(entry)
        if (i < 0) return
        this.waiting.splice(i, 1)
        for (const w of this.waiting) this.report(w)
        this.changed(entry)
        reject(new LeftQueue(label))
      }
      if (signal.aborted) leave()
      else signal.addEventListener('abort', leave, { once: true })
      turn.then(resolve, reject)
    })
  }

  private changed(moved: Entry): void {
    if (!this.listeners.size) return
    // Told of every move, a batch's own step among them (it has no owner): the expected times rest on the line.
    const owners = [moved, ...(this.running ? [this.running] : []), ...this.waiting].flatMap((e) => (e.owner ? [e.owner] : []))
    const unique = [...new Set(owners)]
    for (const l of this.listeners) l(unique)
  }

  private report(entry: Entry): void {
    if (!entry.onWait) return
    const entries = [...(this.running ? [this.running] : []), ...this.waiting]
    const position = entries.indexOf(entry)
    if (position <= 0) return
    entry.onWait({ position, ahead: entries.slice(0, position).map((e) => e.label) })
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
