/**
 * The gate queue: one line per repo (CLAUDE.md "Master threads"). A batch child's typecheck in merge_branch, a
 * thread outside a batch's commit tier, and the batch's own gate and release all run through `run`, in the line of
 * the repo they land on, and a caller waiting its turn hears where it stands in that line alone. The one reason a run
 * waits on another is inside a repo: the commit judged must be the commit that lands, and the app keeps one checkout
 * tree per repo with this as its only lock (docs/agents/review-before-merge.md). Two repos' runs go side by side;
 * there is no wait across repos to spare the box's cores (he ended that on Nov 26 and again on Dec 8). A line is
 * named by the repo's git dir (`lineOf`), so two worktrees or checkouts of one repo share it. FIFO in a line; a run
 * that throws answers its caller and never holds the next one back. One exception to the order: a batch's gate keeps
 * its turn for the release that follows it (`Kept`), in its own repo's line, so no landing goes in between and the
 * commit judged is the commit tagged. And one way a waiter stops waiting before its turn: the run that holds the
 * line may take the landings right behind it into its own turn (`take`), so several branches share one check
 * (mergeReview.ts "A stack"). A run taken is a `Rider`: it is ended by the run that took it, with the answer its own
 * turn would have given, or put back in the place it had.
 */
import { existsSync, lstatSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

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

/** How many landings share one check at most (mergeReview.ts `landStack`): the one whose turn it is and those it
 *  takes with it. A stack that fails costs its one check more than landing each alone, and the odds of that grow with
 *  its size. Here, beside the line, so the expected times (eta/host.ts) count a stack as one check without the landing. */
export const STACK_MAX = 8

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
  /** when it joined, or when it first joined before a restart (`seq` order is the line's order) */
  seq: number
  /** the name its place is kept under across a restart (its key, else its owner); none: not kept */
  id?: string
  /** ends the run without its turn (`take`): the caller's promise settles with this */
  settle: { resolve(value: unknown): void; reject(err: unknown): void }
  /** the signal that takes it out of the line while it waits, and the listener on it */
  signal?: AbortSignal
  leave?: () => void
  /** when the run that holds the line took it into its turn */
  rodeAt?: number
}

/**
 * A waiting run the line's holder took into its own turn (`GateQueue.take`). It waits no more and runs nothing of
 * its own: the holder does its work with its own and ends it with `done`, or gives up on that and puts it `back`.
 * Its place across a restart stays kept until it is done, so a host that stops mid-way finds it in line again.
 */
export interface Rider {
  owner: string
  label: string
  /** still taken: neither ended nor put back */
  readonly riding: boolean
  /** Ends the run with the answer its own turn would have given. */
  done(value: unknown): void
  /** Back into the line in the place it had (by when it joined): its own turn decides. A run whose signal aborted
   *  meanwhile leaves instead, as a waiter does (`LeftQueue`). */
  back(): void
}

/** Where the places in line are kept across a restart (the app's settings), by run: `gate:waiting:<id>`. */
export interface PlaceStore {
  getSetting(key: string): string | null
  setSetting(key: string, value: string | null): void
  settingsWithPrefix?(prefix: string): Map<string, string>
}

const PLACE_PREFIX = 'gate:waiting:'
/** How long after boot a place nobody came back for is kept, then forgotten, whatever the boot does. */
export const PLACE_KEPT_MS = 10 * 60_000
/** After the boot has brought back what it brings back (`settle`), how long a place still waits for its run. */
export const SETTLE_GRACE_MS = 60_000

/** What a line asks of the queue about kept places. */
interface Keeper {
  /** the place this run had before the restart in this line, taken once; undefined: a newcomer */
  claim(line: string, id: string): number | undefined
  keep(line: string, id: string, seq: number): void
  drop(id: string): void
  /** a join time later than every one before it */
  next(): number
  /** an older place in this line that has not come back yet, while the boot still waits for it: a run joined
   *  later does not start ahead of it */
  holding(line: string, seq: number): boolean
}

/** A run that left the line before its turn: its signal aborted while it waited, and it ran nothing. */
export class LeftQueue extends Error {}

class Line {
  private running: Entry | null = null
  private runningSince: number | null = null
  private readonly waiting: Entry[] = []
  /** the runs the running one took into its turn (`take`): they neither wait nor run, and end with it at the latest */
  private readonly riding: Entry[] = []
  /** the turn a finished run kept for its follower, and the timer that lets it go */
  private kept: Kept | null = null
  private keptTimer: ReturnType<typeof setTimeout> | null = null
  constructor(
    private readonly listeners: ReadonlySet<(owners: string[]) => void>,
    private readonly runListeners: ReadonlySet<(run: RunEnd) => void>,
    private readonly name: string = '',
    private readonly keeper: Keeper | null = null
  ) {}

  /** Labels on the queue: the running one first, then the waiters in order. */
  get labels(): string[] {
    return [...(this.running ? [this.running.label] : []), ...this.riding.map((e) => e.label), ...this.waiting.map((e) => e.label)]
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

  /** Every run here, the running one first, as `aheadRuns` says each. */
  runs(): { label: string; owner?: string; key?: string; running?: number }[] {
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
    if (this.running?.owner === owner && this.runningSince !== null) return Date.now() - this.runningSince
    // Taken into the running turn: its check runs from the moment it was taken.
    const rider = this.riding.find((e) => e.owner === owner)
    return rider?.rodeAt !== undefined ? Date.now() - rider.rodeAt : null
  }

  /**
   * Where a run stands: running, for how long; waiting, behind how many; null when it is not on the queue. The
   * run is named by its key (a run given none, by its label): a label is what the line shows, and two runs may
   * share one.
   */
  stateOf(key: string): { running: number } | { ahead: number } | null {
    const named = (e: Entry): boolean => (e.key ?? e.label) === key
    if (this.running && named(this.running) && this.runningSince !== null) return { running: Date.now() - this.runningSince }
    const rider = this.riding.find(named)
    if (rider?.rodeAt !== undefined) return { running: Date.now() - rider.rodeAt }
    const i = this.waiting.findIndex(named)
    return i < 0 ? null : { ahead: i + (this.running ? 1 : 0) }
  }

  /** Whether the owner has a run waiting here. */
  holds(owner: string): boolean {
    return this.waiting.some((e) => e.owner === owner)
  }

  /** Whether a run of this key (a run given none, by its label) is running or waiting here. */
  has(key: string): boolean {
    const named = (e: Entry): boolean => (e.key ?? e.label) === key
    return (this.running !== null && named(this.running)) || this.riding.some(named) || this.waiting.some(named)
  }

  /**
   * The run that holds the line (`by`, its owner) takes waiting runs into its own turn, named by their owners, in
   * the order given. Each leaves the waiting line at once (those behind move up, and hear it) and becomes a
   * `Rider`. Only a plain waiter is taken: never a kept turn's follower or a run that keeps the line for one. An
   * owner with no such run is passed over. Nothing is taken unless `by` is the run running now.
   */
  take(by: string, owners: readonly string[]): Rider[] {
    if (this.running?.owner !== by) return []
    const riders: Rider[] = []
    for (const owner of owners) {
      const i = this.waiting.findIndex((e) => e.owner === owner && !e.keep && !e.follow)
      if (i < 0) continue
      const [entry] = this.waiting.splice(i, 1)
      entry.rodeAt = Date.now()
      this.riding.push(entry)
      const line = this.riding
      riders.push({
        owner,
        label: entry.label,
        get riding() {
          return line.includes(entry)
        },
        done: (value) => this.rode(entry, value),
        back: () => this.back(entry)
      })
    }
    if (riders.length) {
      for (const w of this.waiting) this.report(w)
      this.changed(this.running)
    }
    return riders
  }

  /** A rider's run is over, with the answer the run that took it gives. Once: a rider already ended or put back is not touched. */
  private rode(entry: Entry, value: unknown): void {
    const i = this.riding.indexOf(entry)
    if (i < 0) return
    this.riding.splice(i, 1)
    if (entry.leave) entry.signal?.removeEventListener('abort', entry.leave)
    if (entry.id) this.keeper?.drop(entry.id)
    for (const l of this.runListeners) {
      try {
        l({ label: entry.label, ...(entry.key ? { key: entry.key } : {}), ...(entry.owner ? { owner: entry.owner } : {}), ms: Date.now() - (entry.rodeAt ?? Date.now()) })
      } catch {
        // The run ended either way.
      }
    }
    entry.settle.resolve(value)
    this.changed(entry)
  }

  /** A rider goes back to waiting, in the place its join time gives it; one whose signal aborted while it rode leaves. */
  private back(entry: Entry): void {
    const i = this.riding.indexOf(entry)
    if (i < 0) return
    this.riding.splice(i, 1)
    delete entry.rodeAt
    if (entry.signal?.aborted) {
      if (entry.leave) entry.signal.removeEventListener('abort', entry.leave)
      if (entry.id) this.keeper?.drop(entry.id)
      entry.settle.reject(new LeftQueue(entry.label))
      this.changed(entry)
      return
    }
    const later = this.waiting.findIndex((e) => e.seq > entry.seq)
    if (later >= 0) this.waiting.splice(later, 0, entry)
    else this.waiting.push(entry)
    for (const w of this.waiting) this.report(w)
    this.changed(entry)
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
      const id = key ?? owner
      // A run that waited here before a restart takes its place again; a newcomer joins after everyone before it.
      const kept = id ? this.keeper?.claim(this.name, id) : undefined
      const entry: Entry = {
        label,
        onWait,
        seq: kept ?? this.keeper?.next() ?? Date.now(),
        settle: { resolve: resolve as (value: unknown) => void, reject },
        ...(signal ? { signal } : {}),
        ...(id ? { id } : {}),
        ...(owner ? { owner } : {}),
        ...(key ? { key } : {}),
        ...(opts.what ? { what: opts.what } : {}),
        ...(opts.keep ? { keep: opts.keep } : {}),
        ...(opts.follow ? { follow: opts.follow } : {}),
        go: () => {
          if (leave) signal?.removeEventListener('abort', leave)
          if (entry.id) this.keeper?.drop(entry.id)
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
              // A run it took and never ended goes back to waiting: no run is lost with the turn that took it.
              for (const rider of [...this.riding]) this.back(rider)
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
      // A place kept across a restart: ahead of everyone who joined after it.
      const later = this.waiting.findIndex((e) => e.seq > entry.seq)
      if (entry.follow && (this.kept === entry.follow || this.running?.keep === entry.follow)) this.waiting.unshift(entry)
      else if (leader >= 0) this.waiting.splice(leader + 1, 0, entry)
      else if (later >= 0) this.waiting.splice(later, 0, entry)
      else this.waiting.push(entry)
      // Kept only while it waits behind another, or behind a place still coming back: a run that starts at once is
      // never written.
      if (entry.id && (this.running || this.kept || this.waiting.length > 1 || this.keeper?.holding(this.name, entry.seq))) this.keeper?.keep(this.name, entry.id, entry.seq)
      // A follower that took a place ahead of others moved them back one: each hears where it stands now.
      if (this.waiting.at(-1) === entry) this.report(entry)
      else for (const w of this.waiting) this.report(w)
      this.changed(entry)
      if (signal) {
        leave = () => {
          const i = this.waiting.indexOf(entry)
          // Not waiting: running, or taken into the running turn, whose holder reads the signal itself.
          if (i < 0) return
          this.waiting.splice(i, 1)
          if (entry.id) this.keeper?.drop(entry.id)
          for (const w of this.waiting) this.report(w)
          this.changed(entry)
          reject(new LeftQueue(label))
        }
        entry.leave = leave
        if (signal.aborted) return leave()
        // Not once: a rider put back in line must still be able to leave it.
        signal.addEventListener('abort', leave)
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
    // A kept turn's follower goes at once; anyone else waits while an older place from before the restart may still
    // come back (the queue pokes the line when it stops waiting: `settle`).
    if (!entry.follow && this.keeper?.holding(this.name, entry.seq)) return
    this.waiting.splice(i, 1)
    this.running = entry
    entry.go()
  }

  /** Starts the next run if one may start now. */
  poke(): void {
    this.pump()
  }

  private changed(moved: Entry): void {
    if (!this.listeners.size) return
    // Told of every move, a batch's own step among them (it has no owner): the expected times rest on the line.
    const owners = [moved, ...(this.running ? [this.running] : []), ...this.riding, ...this.waiting].flatMap((e) => (e.owner ? [e.owner] : []))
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

/** A run as it ended: how long it ran (not how long it waited), and its name where it was given one. */
export interface RunEnd {
  label: string
  key?: string
  owner?: string
  ms: number
}

/**
 * The host's queue: a line per repo, made when its first run comes (`opts.line`, from `lineOf`; a run that names no
 * line waits in the host's own). Whoever asks where an owner's or a key's run stands is answered from the line that
 * holds it: what is ahead of it there, never another repo's runs.
 */
export class GateQueue {
  private readonly lines = new Map<string, Line>()
  private readonly listeners = new Set<(owners: string[]) => void>()
  private readonly runListeners = new Set<(run: RunEnd) => void>()

  /** the app's settings once `keepIn` names them: where places are kept across a restart */
  private store: PlaceStore | null = null
  /** the places read at boot, by run: each claimed once, by the run that comes back under its name */
  private readonly before = new Map<string, { line: string; seq: number }>()
  private frozen = false
  private last = 0
  private readonly keeper: Keeper = {
    claim: (line, id) => {
      const place = this.before.get(id)
      if (!place || place.line !== line) return undefined
      this.before.delete(id)
      return place.seq
    },
    keep: (line, id, seq) => {
      if (!this.store || this.frozen) return
      try {
        this.store.setSetting(`${PLACE_PREFIX}${id}`, JSON.stringify({ line, seq }))
      } catch (err) {
        console.warn('[gate-queue] a place in line could not be kept:', err)
      }
    },
    drop: (id) => {
      if (!this.store || this.frozen) return
      try {
        this.store.setSetting(`${PLACE_PREFIX}${id}`, null)
      } catch (err) {
        console.warn('[gate-queue] a kept place could not be dropped:', err)
      }
    },
    next: () => (this.last = Math.max(Date.now(), this.last + 1)),
    holding: (line, seq) => {
      if (this.released) return false
      for (const place of this.before.values()) if (place.line === line && place.seq < seq) return true
      return false
    }
  }
  /** the boot has stopped waiting for the places nobody came back for (`settle`, or `keepIn`'s limit) */
  private released = false

  /**
   * Keeps each waiting run's place in the app's settings, and reads back the places of the runs that waited when the
   * host last stopped: one that comes back under its name (a landing's thread, a batch step's key) in the same line
   * goes ahead of everyone who joined after it. A place nobody comes back for within `forgetMs` is forgotten.
   */
  keepIn(store: PlaceStore, forgetMs = PLACE_KEPT_MS): void {
    this.store = store
    for (const [key, raw] of store.settingsWithPrefix?.(PLACE_PREFIX) ?? new Map<string, string>()) {
      try {
        const place = JSON.parse(raw) as { line?: unknown; seq?: unknown }
        if (typeof place.line === 'string' && typeof place.seq === 'number') {
          this.before.set(key.slice(PLACE_PREFIX.length), { line: place.line, seq: place.seq })
          // Every newcomer joins after every kept place, whatever the clocks say.
          this.last = Math.max(this.last, place.seq)
        }
        else store.setSetting(key, null)
      } catch {
        store.setSetting(key, null)
      }
    }
    if (!this.before.size) return
    const timer = setTimeout(() => this.forget(), forgetMs)
    timer.unref?.()
  }

  /**
   * The boot has brought back what it brings back (index.ts: the landings `rearm` ran again, the batches' ends):
   * after `graceMs` more, for their setup to reach the line, the places nobody claimed are forgotten, and the runs
   * held behind them go. Until then a line with an older unclaimed place starts nothing that joined after it.
   */
  settle(graceMs = SETTLE_GRACE_MS): void {
    if (!this.before.size) return
    const timer = setTimeout(() => this.forget(), graceMs)
    timer.unref?.()
  }

  private forget(): void {
    if (this.released) return
    this.released = true
    for (const id of this.before.keys()) this.keeper.drop(id)
    this.before.clear()
    for (const line of this.lines.values()) line.poke()
  }

  /** A run that waited before the restart and will not come back (boot failed it, as a batch's lost step): its place
   *  is forgotten now, so the runs behind it in its line do not wait for `settle`. */
  forgetPlace(id: string): void {
    if (!this.before.delete(id)) return
    this.keeper.drop(id)
    for (const line of this.lines.values()) line.poke()
  }

  /** The host is closing: the places written stay as they are for the next boot, whatever leaves the line now. */
  freeze(): void {
    this.frozen = true
  }

  private lineFor(name: string): Line {
    let line = this.lines.get(name)
    if (!line) {
      line = new Line(this.listeners, this.runListeners, name, this.keeper)
      this.lines.set(name, line)
    }
    return line
  }

  /** The line an owner's run waits in (a thread waits for one landing at a time). */
  private waitingIn(owner: string): Line | undefined {
    for (const line of this.lines.values()) if (line.holds(owner)) return line
    return undefined
  }

  /** Labels on every line: each line's running one first, then its waiters in order. */
  get labels(): string[] {
    return [...this.lines.values()].flatMap((line) => line.labels)
  }

  get busy(): boolean {
    return [...this.lines.values()].some((line) => line.busy)
  }

  /** How many runs are ahead of the owner's waiting run in its repo's line (1 = next); null when it waits for none. */
  aheadOf(owner: string): number | null {
    return this.waitingIn(owner)?.aheadOf(owner) ?? null
  }

  /** The runs ahead of the owner's waiting run in its repo's line, in the order they will go (Line `aheadRuns`). */
  aheadRuns(owner: string): { label: string; owner?: string; key?: string; running?: number }[] | null {
    return this.waitingIn(owner)?.aheadRuns(owner) ?? null
  }

  /** Every run in one repo's line now (`lineOf`), in the order they will go, as `aheadRuns` says each: what a
   *  landing on that repo that joined now would stand behind. Another repo's runs are never in it. */
  line(name: string): { label: string; owner?: string; key?: string; running?: number }[] {
    return this.lines.get(name)?.runs() ?? []
  }

  /** What the owner's waiting run is behind in its repo's line: the run that goes first there. */
  behind(owner: string): RunKind | null {
    return this.waitingIn(owner)?.behind(owner) ?? null
  }

  /** How long the owner's run has been running, in ms; null when none of its runs is running. */
  runningFor(owner: string): number | null {
    for (const line of this.lines.values()) {
      const ms = line.runningFor(owner)
      if (ms !== null) return ms
    }
    return null
  }

  /** Where a run stands in its repo's line, named by its key (Line `stateOf`); null when it is on no line. */
  stateOf(key: string): { running: number } | { ahead: number } | null {
    for (const line of this.lines.values()) if (line.has(key)) return line.stateOf(key)
    return null
  }

  /** The run that holds `line` (the run of owner `by`) takes the waiting runs of `owners` into its own turn (Line `take`). */
  take(line: string, by: string, owners: readonly string[]): Rider[] {
    return this.lines.get(line)?.take(by, owners) ?? []
  }

  /** Hears the owners of the runs on a line each time it moves (a run queued, started or ended). */
  onChange(listener: (owners: string[]) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Hears each run as it ends, with how long it ran (not how long it waited): what a check has been taking here
   *  (eta/host.ts). `key` is the run's own name where it was given one (a batch step's, batch.ts `stepRunKey`). */
  onRun(listener: (run: RunEnd) => void): () => void {
    this.runListeners.add(listener)
    return () => this.runListeners.delete(listener)
  }

  /** Runs `fn` in its repo's line (`opts.line`) when every earlier run there has finished (Line `run`). */
  run<T>(
    label: string,
    fn: () => Promise<T>,
    onWait?: (w: GateWait) => void,
    owner?: string,
    signal?: AbortSignal,
    key?: string,
    opts: { what?: RunKind; keep?: Kept; follow?: Kept; line?: string } = {}
  ): Promise<T> {
    const { line, ...rest } = opts
    return this.lineFor(line ?? '').run(label, fn, onWait, owner, signal, key, rest)
  }
}

/**
 * The line a run in `cwd` waits in: the repo's git dir, its real path, the dir `git rev-parse --git-common-dir`
 * names, so every worktree and checkout of one repo names the same line, however git reached it. Read from the
 * files git reads, by git's own rules (`commonDir`), not by running git: a git that timed out once must not put one
 * repo in two lines, and a lookup costs no process. A folder in no repo names its own line.
 */
export async function lineOf(cwd: string): Promise<string> {
  return lineName(cwd)
}

/** `lineOf`, answered at once (it reads a few small files): for a reader that cannot wait, the expected times. */
export function lineName(cwd: string): string {
  return commonDir(cwd) ?? real(cwd)
}

/**
 * git's discovery, as setup.c does it: up from `cwd`, the first `.git` that is a git dir (a folder holding `HEAD`;
 * an empty `.git` folder is passed over) or a `.git` file (`gitdir: <path>`, the whole rest of the file but its line
 * end, so a path may end in a space or hold a newline); then that git dir's `commondir`, the repo a linked worktree
 * shares, whichever way the checkout reached it (a file, a link, a folder).
 */
function commonDir(cwd: string): string | null {
  try {
    for (let dir = real(cwd); ; dir = dirname(dir)) {
      const own = gitDirAt(dir)
      if (own) {
        const common = join(own, 'commondir')
        return existsSync(common) ? real(resolve(own, readFileSync(common, 'utf8').replace(/\r?\n$/, ''))) : own
      }
      if (dirname(dir) === dir) return null
    }
  } catch {
    return null
  }
}

/** The git dir `dir/.git` names, or null when `dir` holds none git would take. */
function gitDirAt(dir: string): string | null {
  const dotgit = join(dir, '.git')
  const st = statSync(dotgit, { throwIfNoEntry: false })
  // Its real path first: a `.git` that links to a worktree's git dir reads `commondir` from where it lives.
  if (st?.isDirectory()) return isGitDir(real(dotgit)) ? real(dotgit) : null
  if (!st?.isFile()) return null
  const text = readFileSync(dotgit, 'utf8')
  if (!text.startsWith('gitdir: ')) return null
  const own = real(resolve(dir, text.slice('gitdir: '.length).replace(/\r?\n$/, '')))
  return isGitDir(own) ? own : null
}

/** setup.c `is_git_directory`: `objects` and `refs` in the dir, or in the repo its `commondir` names, and a `HEAD`
 *  that is a ref ("ref: refs/…", or a link into refs/) or a commit's id. */
function isGitDir(dir: string): boolean {
  const named = join(dir, 'commondir')
  const base = existsSync(named) ? resolve(dir, readFileSync(named, 'utf8').replace(/\r?\n$/, '')) : dir
  if (!existsSync(join(base, 'objects')) || !existsSync(join(base, 'refs'))) return false
  const head = join(dir, 'HEAD')
  const st = lstatSync(head, { throwIfNoEntry: false })
  if (!st) return false
  if (st.isSymbolicLink()) return readlinkSync(head).startsWith('refs/')
  const text = readFileSync(head, 'utf8')
  return /^ref:\s*refs\//.test(text) || /^[0-9a-f]{40}(?:[0-9a-f]{24})?\s*$/.test(text)
}

/** The path as the disk has it: `.native` answers with the folder's own spelling on a volume that ignores case (the
 *  Mac's), where the JavaScript realpath keeps whatever case it was asked in, and `Repo` and `repo` would be two lines. */
function real(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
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
