import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, resolve, sep } from 'node:path'
import type { BackgroundTask, RunLife } from '@shared/events'
import { claudeTaskDirs, claudeTempRoots, realOf } from './runFiles'
import { NOT_STARTED_MS, commandShape, countOf, fileName, isServer, quietSince, type RunSeen } from '@shared/runWords'

/**
 * Whether what a thread runs is alive (docs/agents/background-work-and-watching.md
 * "Alive or stuck"). For each live item the host knows the files whose growth
 * says so: the item's own output (the file Claude's CLI writes every shell
 * command to, foreground or background), the logs its command sends its
 * output to, and for a wait loop or a follower the file it watches. One slow
 * tick stats them (a stat of 50 files is a quarter of a millisecond) and
 * keeps, per item, when its files last grew and its longest gap so far; the
 * rule that calls an item quiet is shared/runWords.ts `quietSince`. A
 * server and a monitor are silent by nature and never quiet.
 *
 * What goes on the wire moves only when a fact changes: a first output, a
 * quiet that starts or ends, a count the tool printed, an item that never
 * started, and at most once a minute the time of the last output. A command
 * that prints every second costs its thread one push a minute, never one a
 * line.
 */

/** How often the files are looked at. */
export const WATCH_TICK_MS = 5_000
/** The last-output time on the wire is refreshed no more often than this while output keeps coming. */
export const LAST_OUTPUT_REFRESH_MS = 60_000
/** A count on the wire is refreshed no more often than this. */
export const COUNT_REFRESH_MS = 15_000
/** The end of a file read for a count. */
const COUNT_TAIL_BYTES = 2_048

export interface WatchedItem extends BackgroundTask {
  sessionId: string
}

/** One readable place an item's output is: a name for the tab, and the file. */
export interface RunSource {
  name: string
  path: string
  /** The file a waiter watches: another command's output, never the item's own. */
  watched?: boolean
}

export interface RunWatchDeps {
  /** Every live item right now, of every thread. */
  items: () => WatchedItem[]
  /** The file the harness writes the item's own output to, when the host can tell. */
  ownFile: (item: WatchedItem) => string | null
  /** The folder the item's command ran in: relative paths resolve against it. */
  cwdOf: (sessionId: string) => string | null
  /** The directory a call's command ran in, as its harness reported it (Codex's `cwd`): the only place a relative
   *  named file resolves from. Null where the harness says none (a shell whose directory moves between calls). */
  dirOf?: (item: Pick<WatchedItem, 'sessionId' | 'callId'>) => string | null
  /** Whether the harness started a process for an open turn's command: undefined when this harness cannot say. */
  started: (item: WatchedItem) => boolean | undefined
  /** The item serves (a dev server the thread opened): silent by nature, never quiet. Asked only when it would turn quiet. */
  serves?: (item: WatchedItem) => boolean
  /** A look at one of the item's files: null where it is not there, UNSEEN where it is there and the host may not look
   *  (behind a link out of the allowed folders). An unseen file is no sign either way: what the host
   *  cannot see is never silence. */
  stat: (path: string, item: WatchedItem, src?: RunSource) => Promise<{ size: number; mtimeMs: number } | null | typeof UNSEEN>
  /** The last `bytes` of a file as text, through the same guarded open. */
  tail: (path: string, item: WatchedItem, bytes: number, src?: RunSource) => Promise<string>
  /** The source a reader opens first (the wire's `opens`): said with the item's life, so a log that becomes readable,
   *  or stops being there, moves the wire with nothing else changed. */
  opensOf?: (item: WatchedItem) => number
  /** These threads' rows changed: say their metas again. */
  onChange: (sessionIds: string[]) => void
  /** Called each tick, for whatever else rides the same clock (rows crossing their floor, ended rows expiring): the threads
   *  whose rows changed, and whether it still needs the clock. */
  onTick?: (now: number) => { changed: string[]; more: boolean }
  now?: () => number
  /** Folders a log may be read from besides the thread's own: the temp folders. */
  tempRoots?: string[]
  /** A folder's real path (a checkout reached through a link); itself when it cannot be read. */
  realOf?: (path: string) => string
}

interface FileSeen {
  size: number
  mtimeMs: number
}

/** What a look says of a file that is there and that the host may not read. */
export const UNSEEN = 'unseen'

interface Watched {
  item: WatchedItem
  /** Files whose growth is the item's life. */
  life: string[]
  /** The file a waiter watches, when its own output is not its life. */
  watches: string | null
  /** The harness's own output file for the item, once known. */
  own: string | null
  sources: RunSource[]
  /** Where its standard output goes, of the places the host can name: when one of these cannot be seen, its own
   *  output stays empty however hard it works. */
  stdout: Set<string>
  /** Its standard output goes where the host cannot name or read (a variable, a home, a device, outside the thread's
   *  folders): a stream of the run is unseen for its whole life, whatever the files it can see say. */
  hidden: boolean
  /** The files whose last look found them there and not the host's to read. */
  unseen: Set<string>
  /** At its last look the host had a file that can say it is alive, or a wait's file it may look for; without one it
   *  says nothing of it. */
  sees: boolean
  waiterAlone: boolean
  seenFiles: Map<string, FileSeen>
  lastGrowthAt?: number
  longestGapMs: number
  /** The file that grew last, for the count. */
  lastGrown: string | null
  /** The source `lastGrowthAt` is of, by its name in the wire's `sources` (Output for the item's own). */
  lastFrom?: string
  count: RunLife['count']
  /** When the wire's count last moved. */
  countAt: number
  /** What the wire last heard. */
  told: RunLife | undefined
  toldKey: string
}

/** One item across the harness's seams: a command of the open turn and the task it becomes when it moves to the background share their call. */
const key = (item: Pick<WatchedItem, 'sessionId' | 'id' | 'callId'>): string => `${item.sessionId}\n${item.callId ? `call:${item.callId}` : item.id}`

/** A path a command wrote, resolved: absolute as it is, relative against the folder; null when it cannot be known (a variable, a home, a glob). */
export function resolveLogPath(written: string, cwd: string | null): string | null {
  if (!written || /[$~*?`]/.test(written)) return null
  if (isAbsolute(written)) return resolve(written)
  return cwd ? resolve(cwd, written) : null
}

/** How long the places of an item the watch does not hold are kept (`sourcesOf`), and how many items' at most. */
export const PLACES_HOLD_MS = 5_000
const PLACES_KEPT = 256

/** Whether a log may be read for a reader: under the thread's folder or a temp folder, never anywhere else a command happened to name. */
export function readableLog(path: string, cwd: string | null, tempRoots: readonly string[]): boolean {
  const under = (root: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)
  return (!!cwd && under(resolve(cwd))) || tempRoots.some((root) => under(resolve(root)))
}

/**
 * Whether a file, at its REAL path, may be read for a thread's reader: under the thread's folder (by that folder's
 * own real path too, for a checkout reached through a link), under a temp folder, or in the folder Claude's CLI
 * keeps this session's task files in, wherever CLAUDE_CODE_TMPDIR puts it. That folder is derived under the temp
 * root's real path and never resolved itself: one a thread turned into a link opens nothing. Synchronous: the host
 * asks it of a log as it decorates a thread (`opens`), and of every file it reads (taskLog.ts `openChecked`).
 */
export function readableFor(
  realPath: string,
  row: { cwd: string; nativeId: string | null } | null,
  tempRoots: readonly string[],
  real: (path: string) => string | null = (path) => {
    try {
      return realpathSync(path)
    } catch {
      return null
    }
  }
): boolean {
  const cwd = row?.cwd ?? null
  if (readableLog(realPath, cwd, tempRoots)) return true
  if (!row) return false
  const realCwd = real(row.cwd)
  if (realCwd && readableLog(realPath, realCwd, [])) return true
  for (const root of claudeTempRoots()) {
    const at = real(root)
    if (at && claudeTaskDirs(row.cwd, row.nativeId, undefined, [at]).some((dir) => readableLog(realPath, dir, []))) return true
  }
  return false
}

/** The temp folders of this machine: the system's, and the two the harnesses use on Linux and macOS, each also by
 *  its real path (macOS's /tmp and /var are links into /private), since a file is checked where it really is. */
export function defaultTempRoots(): string[] {
  const roots = [tmpdir(), '/tmp', '/private/tmp', '/var/tmp']
  const real = roots.flatMap((root) => {
    try {
      return [realpathSync(root)]
    } catch {
      return []
    }
  })
  return [...new Set([...roots, ...real])]
}

export class RunWatch {
  private readonly watched = new Map<string, Watched>()
  private timer: ReturnType<typeof setInterval> | null = null
  private ticking = false
  private readonly now: () => number
  private readonly tempRoots: string[]

  constructor(private readonly deps: RunWatchDeps) {
    this.now = deps.now ?? Date.now
    this.tempRoots = deps.tempRoots ?? defaultTempRoots()
  }

  /** Something may have started: keep the clock running while there is anything to look at. */
  poke(): void {
    if (this.timer) return
    this.timer = setInterval(() => void this.tick(), WATCH_TICK_MS)
    this.timer.unref?.()
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.watched.clear()
    this.placed.clear()
  }

  /** What the wire carries of one item's life: undefined before the first look, and for an item with no file the
   *  host can see (nothing true can be said of its output) unless it never started. */
  lifeOf(item: Pick<WatchedItem, 'sessionId' | 'id' | 'callId'>): RunLife | undefined {
    const w = this.watched.get(key(item))
    return w && (w.sees || w.told?.notStarted) ? w.told : undefined
  }

  /** The files one item's output can be read from besides its own, the first the one to open: the logs its command names, then the file a waiter watches. */
  sourcesOf(item: WatchedItem): RunSource[] {
    const w = this.watched.get(key(item))
    if (w) return w.sources
    // An item the watch does not hold (a run that ended, one the next tick adopts): its places are worked out from
    // its command, its directory and the real path of its thread's folder, and kept a few seconds. A thread's
    // decoration asks this of each of its runs, and working them out each time read the disk on the host's loop.
    const dir = this.deps.dirOf?.(item) ?? null
    const k = `${item.sessionId}\n${dir ?? ''}\n${item.command ?? ''}`
    const now = this.now()
    const hit = this.placed.get(k)
    if (hit && now - hit.at < PLACES_HOLD_MS && now >= hit.at) return hit.sources
    const sources = this.placesOf(item.sessionId, item.command, dir).sources
    this.placed.delete(k)
    this.placed.set(k, { at: now, sources })
    if (this.placed.size > PLACES_KEPT) this.placed.delete(this.placed.keys().next().value as string)
    return sources
  }
  private readonly placed = new Map<string, { at: number; sources: RunSource[] }>()

  /** The places a command's output goes, for a call the host has only just seen (its logs as they stand at its start). */
  sourcesOfCommand(sessionId: string, command: string, dir: string | null): RunSource[] {
    return this.placesOf(sessionId, command, dir).sources
  }

  /** Where a command of a thread sends its output and what it watches, resolved and kept to readable places. A
   *  relative path resolves only from the call's own directory (`dir`); with none it names no file. The thread's
   *  folder is the read fence alone. */
  private placesOf(sessionId: string, command: string | undefined, dir: string | null) {
    const cwd = this.deps.cwdOf(sessionId)
    const shape = command ? commandShape(command) : null
    // A command may name its log through the folder as the thread knows it or by the folder's real path.
    const realCwd = cwd ? (this.deps.realOf ?? realOf)(cwd) : null
    const readable = (written: string): string | null => {
      const path = resolveLogPath(written, dir)
      return path && (readableLog(path, cwd, this.tempRoots) || readableLog(path, realCwd, [])) ? path : null
    }
    const writes = (shape?.writes ?? []).map(readable).filter((p): p is string => !!p)
    // A stream of the run the host cannot see: a line it does not read whole that still sends output somewhere
    // (`blind`), or a stdout or stderr sent to a place it cannot read (a device, outside the thread's folders). Its
    // own output may then stay empty however hard it works, and the run is never judged quiet.
    const hidden = !!shape?.blind || [...(shape?.stdout ?? []), ...(shape?.stderr ?? [])].some((written) => !readable(written))
    const stdout = new Set((shape?.stdout ?? []).map(readable).filter((p): p is string => !!p))
    // Only an accepted wait or follow names the file it reads.
    const watches = (shape?.watches ?? []).map(readable).filter((p): p is string => !!p)[0] ?? null
    const sources: RunSource[] = []
    for (const path of writes) if (!sources.some((s) => s.path === path)) sources.push({ name: fileName(path), path })
    if (watches && !sources.some((s) => s.path === watches)) sources.push({ name: fileName(watches), path: watches, watched: true })
    return { shape, writes, hidden, stdout, watches, sources }
  }

  private adopt(item: WatchedItem): Watched {
    const { shape, writes, hidden, stdout, watches, sources } = this.placesOf(item.sessionId, item.command, this.deps.dirOf?.(item) ?? null)
    const own = this.deps.ownFile(item)
    // A waiter's own output says nothing of the work it waits for: its life is the file it watches.
    const waiter = !!shape && (shape.waiter || shape.follower)
    const life = waiter ? (watches ? [watches] : []) : [...writes, ...(own && !hidden ? [own] : [])]
    const entry: Watched = {
      item,
      life,
      watches,
      own,
      sources,
      stdout,
      hidden,
      unseen: new Set(),
      sees: false,
      // A monitor's events come when they come: its silence is no sign.
      waiterAlone: (waiter && !watches) || item.kind === 'monitor',
      seenFiles: new Map(),
      longestGapMs: 0,
      lastGrown: null,
      count: undefined,
      countAt: -Infinity,
      told: undefined,
      toldKey: ''
    }
    return entry
  }

  /** One look at every live item's files. Public for tests; the timer calls it. */
  async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    try {
      const now = this.now()
      const live = this.deps.items()
      const rode = this.deps.onTick?.(now)
      const changed = new Set<string>(rode?.changed ?? [])
      const liveKeys = new Set<string>()
      for (const item of live) {
        const k = key(item)
        liveKeys.add(k)
        let w = this.watched.get(k)
        // The own file is known a few seconds into a call, and the command of a background task only at the turn's
        // end (the Stop hook): read the item again when either arrives. What was seen of a file still in use is kept;
        // a file no longer its life (a waiter's own output, once its command says what it watches) is dropped, and
        // with it the growth that was read from it.
        if (!w || (!w.own && this.deps.ownFile(item)) || w.item.command !== item.command) {
          const fresh = this.adopt(item)
          if (w) {
            // Every file that was its life still is (one more joined: the CLI's own, known late): nothing seen is lost.
            const kept = w.life.every((path) => fresh.life.includes(path))
            for (const path of fresh.life) {
              const seen = w.seenFiles.get(path)
              if (seen) fresh.seenFiles.set(path, seen)
            }
            Object.assign(fresh, { told: w.told, toldKey: w.toldKey, countAt: w.countAt })
            if (kept) Object.assign(fresh, { lastGrowthAt: w.lastGrowthAt, longestGapMs: w.longestGapMs, lastGrown: w.lastGrown, lastFrom: w.lastFrom, count: w.count })
          }
          this.watched.set(k, (w = fresh))
        }
        w.item = item
        if (await this.look(w, now)) changed.add(item.sessionId)
      }
      for (const k of [...this.watched.keys()]) if (!liveKeys.has(k)) this.watched.delete(k)
      if (!live.length && !rode?.more && this.timer) {
        clearInterval(this.timer)
        this.timer = null
      }
      if (changed.size) this.deps.onChange([...changed])
    } finally {
      this.ticking = false
    }
  }

  /** Stat one item's files, fold what moved, and say whether the wire's facts changed. */
  private async look(w: Watched, now: number): Promise<boolean> {
    let grewAt: number | undefined
    for (const path of w.life) {
      const st = await this.deps.stat(path, w.item, w.sources.find((src) => src.path === path))
      if (st === UNSEEN) {
        w.unseen.add(path)
        continue
      }
      w.unseen.delete(path)
      if (!st) continue
      const prev = w.seenFiles.get(path)
      w.seenFiles.set(path, { size: st.size, mtimeMs: st.mtimeMs })
      // Growth is a file that got longer or was written again since the last look; on the first look, one written since
      // the item began. The file a wait watches is shown as itself: its own last write from the first look, though
      // that was before the wait began or the file is empty.
      const watched = path === w.watches
      const grew = prev ? st.size !== prev.size || st.mtimeMs > prev.mtimeMs : watched || (st.size > 0 && st.mtimeMs >= w.item.startedAt)
      if (!grew) continue
      // A file's time has a fraction of a millisecond; the wire carries whole ones.
      const at = Math.round(Math.min(now, watched ? st.mtimeMs : Math.max(st.mtimeMs, w.item.startedAt)))
      if (grewAt === undefined || at > grewAt) {
        grewAt = at
        w.lastGrown = path
      }
    }
    if (grewAt !== undefined) {
      // The newest write names the source of the time; an older one found later (a file seen for the first time) does not.
      if (w.lastGrown && grewAt >= (w.lastGrowthAt ?? 0)) {
        const lastGrown = w.lastGrown
        w.lastFrom = w.sources.find((src) => src.path === lastGrown)?.name ?? 'Output'
      }
      if (w.lastGrowthAt !== undefined) w.longestGapMs = Math.max(w.longestGapMs, grewAt - w.lastGrowthAt)
      w.lastGrowthAt = Math.max(w.lastGrowthAt ?? 0, grewAt)
      if (w.lastGrown) {
        const lastGrown = w.lastGrown
        const text = await this.deps.tail(lastGrown, w.item, COUNT_TAIL_BYTES, w.sources.find((src) => src.path === lastGrown)).catch(() => '')
        // The count its tool printed last stays until it prints another: plain lines after it say nothing of it.
        w.count = countOf(text) ?? w.count
      }
    }
    // What can say the item is alive: its files the host may read, never one it may not (that is not silence), and
    // not its own output when its standard output goes to such a file. A file other than its own output counts once
    // the host has seen it there: a marker a wait watches, written at the end, is no sign yet, and the wait is old,
    // never quiet, until it appears.
    const blind = [...w.stdout].some((path) => w.unseen.has(path))
    const hasFile = w.life.some((path) => !w.unseen.has(path) && (path === w.own ? !blind : w.seenFiles.has(path)))
    // A wait says what it watches before that file is there.
    w.sees = hasFile || (!!w.watches && !w.unseen.has(w.watches))
    // Silence is judged only when every stream the run is known to write is one the host can see: with one hidden (its
    // stdout in a log linked out of the checkout, say), the files it can see may be quiet while the work prints on.
    // What it saw grow still shows; only the verdict of quiet is withheld.
    const judged = hasFile && !w.hidden && !w.life.some((path) => w.unseen.has(path))
    const seen: RunSeen = { startedAt: w.item.startedAt, hasFile: judged, waiterAlone: w.waiterAlone, lastGrowthAt: w.lastGrowthAt, longestGapMs: w.longestGapMs }
    const silent = quietSince(seen, now)
    const quiet = silent !== null && (isServer(w.item) || this.deps.serves?.(w.item)) ? null : silent
    const notStarted = !!w.item.foreground && this.deps.started(w.item) === false && now - w.item.startedAt >= NOT_STARTED_MS
    // The wire's last-output time holds while output keeps coming, refreshed once a minute; a quiet's start or end, a first output and a count move it at once.
    const toldAt = w.told?.lastOutputAt
    const lastOutputAt =
      w.lastGrowthAt === undefined
        ? undefined
        : toldAt === undefined || quiet !== null || (w.told?.quietSince !== undefined && quiet === null) || w.lastGrowthAt - toldAt >= LAST_OUTPUT_REFRESH_MS
          ? w.lastGrowthAt
          : toldAt
    // A count moves the wire at most every COUNT_REFRESH_MS; its last value goes out with the item's quiet or end.
    const sameCount = w.told?.count?.done === w.count?.done && w.told?.count?.total === w.count?.total
    const count = sameCount || now - w.countAt >= COUNT_REFRESH_MS || quiet !== null ? w.count : w.told?.count
    if (!sameCount && count === w.count) w.countAt = now
    // The source goes with the time it dates: a held time keeps the source it was told with.
    const lastFrom = lastOutputAt === undefined ? undefined : lastOutputAt === toldAt && lastOutputAt !== w.lastGrowthAt ? w.told?.lastFrom : w.lastFrom
    const life: RunLife = {
      ...(lastOutputAt !== undefined ? { lastOutputAt } : {}),
      ...(lastFrom !== undefined ? { lastFrom } : {}),
      ...(quiet !== null ? { quietSince: quiet } : {}),
      ...(notStarted ? { notStarted: true } : {}),
      ...(count ? { count } : {}),
      ...(w.watches ? { watches: fileName(w.watches) } : {})
    }
    // Where its output is read from is said with its life: a list that changed (a command known late) is a change.
    const lifeKey = JSON.stringify([life, w.sources.map((src) => src.name), this.deps.opensOf?.(w.item) ?? 0])
    const had = w.told !== undefined
    if (lifeKey === w.toldKey && had) return false
    w.told = life
    w.toldKey = lifeKey
    // The first look at an item whose output the host cannot see changes no row.
    return had || w.sources.length > 0 || w.life.length > 0 || Object.keys(life).length > 0
  }
}
