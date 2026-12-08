import { existsSync, lstatSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { BackgroundTask, EndedTask, SessionMeta } from '@shared/events'
import { claudeTaskPaths, keepPath, keptCall, realOf } from './runFiles'
import { RunOutputs } from './runOutput'
import { SHELL_TOOL, shellInput } from './runItems'
import { RunWatch, UNSEEN, defaultTempRoots, readableFor, type RunSource } from './runWatch'
import type { SessionRegistry } from './sessions'
import { handles, lookChecked, openChecked, readTailChecked, type FileLook, type TaskLogDeps } from './taskLog'

/**
 * What a thread runs, joined to the host (docs/agents/background-work-and-watching.md
 * "What a thread is running"): the watch of each item's files (runWatch.ts),
 * the keep of what a harness streams (runOutput.ts), and the reads
 * `session.taskLog` makes (taskLog.ts), hung on the registry's hooks.
 *
 * Everything the watch asks of a thread here reads its STORED row (`row`),
 * never the registry's decorated meta: the registry asks the watch for an
 * item's life while it decorates, so a read of the decorated meta from here
 * would ask again without end.
 */
export interface RunWiringDeps {
  registry: Pick<
    SessionRegistry,
    'liveRuns' | 'runTick' | 'runsChanged' | 'taskOfCall' | 'namesCallTasks' | 'get' | 'lastEvents' | 'onEvent' | 'onRemoved'
  > & { runOutput: SessionRegistry['runOutput']; runsMoved: SessionRegistry['runsMoved']; runLifeOf: SessionRegistry['runLifeOf'] }
  /** A thread's stored row: its folder and its harness's session id. */
  row: (sessionId: string) => Pick<SessionMeta, 'cwd' | 'nativeId'> | null
  /** The file the harness writes a task's own output to, in the thread's own output folder (runFiles.ts
   *  `claudeTaskFile`, by the thread's native session and the task's id): never a path any shell text named. */
  taskPaths?: (row: Pick<SessionMeta, 'cwd' | 'nativeId'> | null, taskId: string) => string[]
  /** A task's newest listing in the thread's own log, by its id (db.ts `backgroundTaskItem`): a long-ended task's
   *  command, which names the log its output went to. */
  pastTask: (sessionId: string, taskId: string) => EndedTask | null
  /** The call opened a dev server the thread's ledger lists: silent by nature. */
  serves: (sessionId: string, callId: string) => boolean
  now?: () => number
}

type Item = Pick<BackgroundTask, 'id' | 'callId' | 'kind'> & { foreground?: boolean }

/** How long a look at a named log is held. */
const LOOK_HOLD_MS = 5_000
/** An item first seen ended within this long is stamped: its logs as they stand are its output. */
const SETTLE_STAMP_MS = 2_000
/** Whether nothing is at a path, as the system says outright: any other answer (a file there, a folder on the way
 *  that is a file, a folder that cannot be entered) is not "absent". Never throws. */
function surelyAbsent(path: string): boolean {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) === undefined
  } catch {
    return false
  }
}

/** Clock slack between an item's start as the harness said it and a file's own time. */
const START_SLACK_MS = 1_000
/** How many run starts are remembered. */
const BEGUN_KEEP = 2_048

/** Where a named log stood as its run began: the first byte that is the run's (`floor`), in that file (`ino`; absent
 *  where any file there is the run's from its start), and the file as the host saw it before the command ran
 *  (`then`: untouched since, it holds none of the run's bytes yet). Null where the host cannot tell the run's bytes
 *  from an earlier run's (one it adds to, first seen already written since the run began). */
type Begun = { floor: number; ino?: number; then?: FileLook } | null

/** One run across the harness's seams: a command of the open turn and the task it becomes share their call. */
const runKey = (sessionId: string, task: Pick<BackgroundTask, 'id' | 'callId'>): string => `${sessionId}\n${task.callId ? `call:${task.callId}` : task.id}`


export function wireRuns(deps: RunWiringDeps): { runWatch: RunWatch; runOutputs: RunOutputs; taskLogDeps: TaskLogDeps } {
  const { registry } = deps
  const now = deps.now ?? ((): number => Date.now())
  const runOutputs = new RunOutputs()
  registry.runOutput = (sessionId, callId, text) => runOutputs.append(sessionId, callId, text, now())

  const taskPaths = deps.taskPaths ?? ((row, taskId) => claudeTaskPaths(row, taskId))
  const taskFile = (sessionId: string, taskId: string): string | null => taskPaths(deps.row(sessionId), taskId).find((path) => existsSync(path)) ?? null
  /** The id the harness gave an item's task: its own for a task it listed, the one it named for a call's command. */
  const boundId = (sessionId: string, task: Item): string | null =>
    task.foreground || task.id.startsWith('call:') ? (task.callId ? registry.taskOfCall(sessionId, task.callId) : null) : task.id
  /** Whether a real path is exactly the harness's file for this item's task, in the thread's own task folder. */
  const ownAt = (sessionId: string, task: Item, realPath: string): boolean => {
    const id = boundId(sessionId, task)
    return !!id && taskPaths(deps.row(sessionId), id).includes(realPath)
  }
  /** The harness's own output for an item: the keep of what its call streams, else the file Claude's CLI writes its task to. */
  const ownRunFile = (sessionId: string, task: Item): string | null => {
    if (task.callId && runOutputs.has(sessionId, task.callId)) return keepPath(sessionId, task.callId)
    const taskId = boundId(sessionId, task)
    if (!taskId || taskId.startsWith('cron:') || task.kind === 'agent' || task.kind === 'workflow') return null
    return taskFile(sessionId, taskId)
  }
  const tempRoots = defaultTempRoots()
  /** Whether a file, at its real path, may be read for this thread at all. */
  const readable = (sessionId: string, realPath: string): boolean => readableFor(realPath, deps.row(sessionId), tempRoots)

  // What each named log looked like when last looked at, through the same guarded open every read makes (the watch's
  // own looks keep it current; anything else is looked at once and held five seconds): null for a file that is not
  // there or cannot be read. A running item's logs are judged by this; an ended item's, whose answer must not lag a
  // rewrite, by a fresh look each time.
  const looks = new Map<string, { at: number; st: FileLook | null }>()
  const noteLook = (sessionId: string, path: string, st: FileLook | null): void => {
    const k = `${sessionId}\n${path}`
    looks.delete(k)
    looks.set(k, { at: now(), st })
    if (looks.size > 512) looks.delete(looks.keys().next().value as string)
  }
  const freshLook = (sessionId: string, path: string): FileLook | null => {
    const st = lookChecked(path, (real) => readable(sessionId, real))
    noteLook(sessionId, path, st)
    return st
  }
  const lookAt = (sessionId: string, path: string): FileLook | null => {
    const hit = looks.get(`${sessionId}\n${path}`)
    return hit && now() - hit.at < LOOK_HOLD_MS ? hit.st : freshLook(sessionId, path)
  }

  // Where each named log stood as its run began, by run and path: taken when the host first sees the call (before the
  // command has run), else at its first look at the item. A run the host never saw begin (one first seen ended, or
  // any after a host restart) has none, and its log's bytes are not tied to it.
  const begun = new Map<string, Begun>()
  const stampBegun = (sessionId: string, task: Pick<BackgroundTask, 'id' | 'callId' | 'startedAt'>, src: RunSource, before: boolean): void => {
    const k = `${runKey(sessionId, task)}\n${src.path}`
    if (src.watched || begun.has(k)) return
    const st = freshLook(sessionId, src.path)
    const then = before && st ? { then: st } : {}
    let at: Begun
    // A file there that the host may not look at is not an absent one: where it stood is unknown.
    if (!st && !surelyAbsent(src.path)) at = null
    // A log it writes over (`>`) is all its own once written since it began, from its first byte, however long the
    // file it replaced was. Not there yet: whatever is written there is the run's.
    else if (!src.appends || !st) at = { floor: 0, ...then }
    // A log it adds to: its bytes come after where the file stood, known from a look before the command ran, or from
    // a file last written before the run began. Seen only later and written since, they cannot be told apart.
    else if (before || st.mtimeMs < task.startedAt - START_SLACK_MS) at = { floor: st.size, ino: st.ino, ...then }
    else at = null
    begun.set(k, at)
    if (begun.size > BEGUN_KEEP) begun.delete(begun.keys().next().value as string)
  }
  // Logs two runs were seen to share while both ran, found by the file itself (device and inode: any path to it), and
  // kept by each run and the path it named. The bytes in such a file cannot be told apart, after the other run leaves
  // too, and nothing about the file says which run wrote what since: that path is neither run's output again.
  const shared = new Set<string>()
  const idOf = (st: FileLook): string => `${st.dev ?? 0}:${st.ino}`
  /** Whether this run's log at `path` is, or was, also another run's. */
  const sharedWith = (sessionId: string, task: Pick<BackgroundTask, 'id' | 'callId'>, path: string, st: FileLook): boolean => {
    const me = runKey(sessionId, task)
    for (const run of registry.liveRuns()) {
      const them = runKey(run.sessionId, run)
      if (them === me) continue
      for (const src of runWatch.sourcesOf(run)) {
        const look = src.watched ? null : lookAt(run.sessionId, src.path)
        if (!look || idOf(look) !== idOf(st)) continue
        for (const k of [`${me}\n${path}`, `${them}\n${src.path}`]) shared.add(k)
        while (shared.size > 512) shared.delete(shared.values().next().value as string)
      }
    }
    return shared.has(`${me}\n${path}`)
  }
  // What each log of an item looked like at the moment the item ended: its output is that file as it stood then.
  const settled = new Map<string, Map<string, FileLook | null>>()
  const settledOf = (sessionId: string, task: EndedTask, paths: string[]): Map<string, FileLook | null> | null => {
    const key = `${sessionId}\n${task.id}\n${task.endedAt}`
    const kept = settled.get(key)
    if (kept) return kept
    // First seen as it ends (the push that says so): stamp it, from the files as they are this instant. Seen only
    // later (a long-ended task read from its transcript row), there is no stamp, and the file's own time decides.
    if (now() - task.endedAt > SETTLE_STAMP_MS) return null
    const stamp = new Map(paths.map((path) => [path, freshLook(sessionId, path)] as const))
    settled.set(key, stamp)
    if (settled.size > 256) settled.delete(settled.keys().next().value as string)
    return stamp
  }
  /** Whether a log its command names, as it is in `st`, holds THIS run's output, and from which byte: null when it
   *  does not. The bytes must be tied to the run: the host saw where the file stood when the run began (the run's
   *  output is what came after, or the whole of a file made or written over since), and no other live run of any
   *  thread names the same file. Running: written since the item began (a file left by an earlier run is not its
   *  output yet). Ended: a file last written inside the run's own time, not a moment past its end, and, where the
   *  host stamped the moment it ended, the same file as then. A path a later run wrote again holds that run's output,
   *  and this one's own output is what is left to read. The file a wait watches is another command's by its nature:
   *  it is read as it stands. */
  const owns = (sessionId: string, task: BackgroundTask | EndedTask, src: RunSource, st: FileLook, paths: string[]): number | null => {
    if (src.watched) return 0
    if (st.mtimeMs < task.startedAt - START_SLACK_MS) return null
    const at = begun.get(`${runKey(sessionId, task)}\n${src.path}`)
    if (!at) return null
    // The very file the host saw before the command ran, untouched since: none of it is the run's yet.
    if (at.then && at.then.ino === st.ino && at.then.size === st.size && at.then.mtimeMs === st.mtimeMs) return null
    if (sharedWith(sessionId, task, src.path, st)) return null
    // Added to the same file: from where it stood. Made anew, or written over below that: all of it.
    const floor = at.ino === st.ino && st.size >= at.floor ? at.floor : 0
    if (!('endedAt' in task)) return floor
    // Written past its end, it is a later run's, stamped or not: a stamp taken a moment late can hold a retry's file.
    // The end is a whole millisecond and a file's time is finer: a last write inside that millisecond is the run's.
    if (Math.floor(st.mtimeMs) > task.endedAt) return null
    const stamp = settledOf(sessionId, task, paths)
    if (!stamp) return floor
    const then = stamp.get(src.path)
    return !!then && then.ino === st.ino && then.size === st.size && then.mtimeMs === st.mtimeMs ? floor : null
  }
  /** The logs an item's command names, the wire's `sources` before "Output", and the one a reader opens first. */
  const logsOf = (sessionId: string, task: BackgroundTask | EndedTask): { logs: RunSource[]; opens: number } => {
    const logs = runWatch.sourcesOf({ ...task, sessionId })
    const paths = logs.map((src) => src.path)
    const ended = 'endedAt' in task
    // A run first seen running is stamped now, if its call was not seen begin.
    if (!ended) for (const src of logs) stampBegun(sessionId, task, src, false)
    // Where no file's bytes can be read (Windows), a log is never the source opened first: Output, whose result comes.
    if (!handles.binds()) return { logs, opens: logs.length }
    const first = logs.findIndex((src) => {
      const st = ended ? freshLook(sessionId, src.path) : lookAt(sessionId, src.path)
      return !!st && owns(sessionId, task, src, st, paths) !== null
    })
    return { logs, opens: first < 0 ? logs.length : first }
  }
  /** The byte a source of a running item is its from, for the watch: 0 for its own output, null for a log that is not its. */
  const floorOf = (item: BackgroundTask & { sessionId: string }, src: RunSource | undefined, st: FileLook): number | null =>
    src ? owns(item.sessionId, item, src, st, []) : 0

  const runWatch = new RunWatch({
    items: () => registry.liveRuns(),
    ownFile: (item) => ownRunFile(item.sessionId, item),
    cwdOf: (sessionId) => deps.row(sessionId)?.cwd ?? null,
    started: (item) => (item.callId && registry.namesCallTasks(item.sessionId) ? registry.taskOfCall(item.sessionId, item.callId) !== null : undefined),
    // Progress and output go through the one guarded open and the one ownership rule: a log the console would not
    // show (behind a link out of the allowed folders, another run's) says nothing of the item's life or its count.
    // The item's own output only where it really is its task's file; a named log under the thread's folders.
    stat: async (path, item, src) => {
      const kept = keptCall(path)
      if (kept) return runOutputs.stat(kept.sessionId, kept.callId)
      const opened = await openChecked(path, (real) => (src ? readable(item.sessionId, real) : ownAt(item.sessionId, item, real)))
      if (!opened) {
        noteLook(item.sessionId, path, null)
        // Not there, or there and not the host's to open: the second is no sign either way.
        return (await lstat(path).catch(() => null)) ? UNSEEN : null
      }
      const { fh, st } = opened
      await fh.close().catch(() => undefined)
      const look = { ino: st.ino, size: st.size, mtimeMs: st.mtimeMs, dev: st.dev }
      noteLook(item.sessionId, path, look)
      return floorOf(item, src, look) === null ? UNSEEN : { size: st.size, mtimeMs: st.mtimeMs }
    },
    // The count comes from the console's own one read and its checks: bytes that were the run's throughout, or none.
    tail: async (path, item, bytes, src) => {
      const kept = keptCall(path)
      if (kept) return runOutputs.tail(kept.sessionId, kept.callId, bytes)
      const allowed = (real: string): boolean => (src ? readable(item.sessionId, real) : ownAt(item.sessionId, item, real))
      return readTailChecked(path, allowed, (st) => floorOf(item, src, st), bytes)
    },
    opensOf: (item) => logsOf(item.sessionId, item).opens,
    serves: (item) => !!item.callId && deps.serves(item.sessionId, item.callId),
    onChange: (ids) => registry.runsChanged(ids),
    onTick: (at) => registry.runTick(at),
    ...(deps.now ? { now: deps.now } : {})
  })
  registry.runsMoved = () => runWatch.poke()
  registry.runLifeOf = (sessionId, task) => {
    if (task.kind !== 'shell' && task.kind !== 'monitor' && task.kind !== 'other') return null
    const item = { ...task, sessionId }
    const { logs, opens } = logsOf(sessionId, task)
    return { life: 'endedAt' in task ? undefined : runWatch.lifeOf(item), sources: [...logs.map((src) => src.name), 'Output'], ...(opens > 0 ? { opens } : {}) }
  }
  // The shell calls of each thread whose command has not run yet, by call: a call held for his approval starts only
  // when the turn runs again, and a look taken before the hold is no look at its start.
  const waiting = new Map<string, Map<string, { command: string; held: boolean }>>()
  // Runs in the registry's event listener, under the harness's stream: it never throws. Anything it cannot tell is
  // an unknown start (the run's own Output), and the call goes on to report its own result.
  const stampCall = (sessionId: string, callId: string, command: string, at: number): void => {
    const call = { id: `call:${callId}`, callId, startedAt: at }
    try {
      for (const src of runWatch.sourcesOfCommand(sessionId, command)) stampBegun(sessionId, call, src, true)
    } catch {
      dropStamps(sessionId, callId)
    }
  }
  // Every call's claim on each log it names, by the log's place (its folder's real path): kept while the run lives.
  // A call that names a log another living run has claimed makes that log neither run's, at the call itself, with
  // no look or read needed: a sibling that writes the log and ends between two looks is caught all the same.
  const claims = new Map<string, Map<string, { sessionId: string; callId: string; path: string }>>()
  const placeOf = (path: string): string => join(realOf(dirname(path)), basename(path))
  const claimCall = (sessionId: string, callId: string, command: string): void => {
    const me = runKey(sessionId, { id: `call:${callId}`, callId })
    const live = new Set(registry.liveRuns().map((run) => runKey(run.sessionId, run)))
    const alive = (k: string, h: { sessionId: string; callId: string }): boolean => live.has(k) || !!waiting.get(h.sessionId)?.has(h.callId)
    for (const src of runWatch.sourcesOfCommand(sessionId, command)) {
      if (src.watched) continue
      const place = placeOf(src.path)
      const holders = claims.get(place) ?? new Map<string, { sessionId: string; callId: string; path: string }>()
      for (const [k, h] of holders) {
        if (k === me) continue
        if (!alive(k, h)) {
          holders.delete(k)
          continue
        }
        for (const key of [`${me}\n${src.path}`, `${k}\n${h.path}`]) shared.add(key)
      }
      holders.set(me, { sessionId, callId, path: src.path })
      claims.delete(place)
      claims.set(place, holders)
      while (claims.size > 512) claims.delete(claims.keys().next().value as string)
    }
    while (shared.size > 512) shared.delete(shared.values().next().value as string)
  }
  const dropStamps = (sessionId: string, callId: string): void => {
    const prefix = `${runKey(sessionId, { id: `call:${callId}`, callId })}\n`
    for (const k of [...begun.keys()]) if (k.startsWith(prefix)) begun.delete(k)
  }
  /** Threads whose turn waits on him, and each open card's held calls. */
  const heldThreads = new Set<string>()
  const cards = new Map<string, string[]>()
  registry.onEvent((row) => {
    const event = row.event
    const calls = waiting.get(row.sessionId)
    if (event.type === 'tool-result') {
      runOutputs.drop(row.sessionId, event.callId)
      calls?.delete(event.callId)
    }
    // A shell call, seen before its command runs: where each log it names stands now is where its run began. One that
    // comes while the turn waits on him has not started either, and is stamped only at its own release.
    if (event.type === 'tool-call' && !event.partial && !event.parentCallId) {
      const shell = shellInput(event.input)
      if (!shell) return
      const held = heldThreads.has(row.sessionId)
      if (!held) stampCall(row.sessionId, event.callId, shell.command, row.ts || now())
      const map = calls ?? new Map<string, { command: string; held: boolean }>()
      map.set(event.callId, { command: shell.command, held })
      while (map.size > 64) map.delete(map.keys().next().value as string)
      waiting.set(row.sessionId, map)
      try {
        claimCall(row.sessionId, event.callId, shell.command)
      } catch {
        // A claim it cannot record is a doubt: the run's own Output.
        dropStamps(row.sessionId, event.callId)
      }
    }
    if (event.type === 'status') {
      if (event.status === 'waiting') heldThreads.add(row.sessionId)
      else heldThreads.delete(row.sessionId)
    }
    // Held for his approval: its stamp is dropped (anything may be written to the log while it waits) ...
    if (event.type === 'approval-request' && calls) {
      const held = event.callId ? [event.callId] : SHELL_TOOL.test(event.toolName) ? [...calls.keys()] : []
      for (const callId of held) {
        const call = calls.get(callId)
        if (!call) continue
        call.held = true
        dropStamps(row.sessionId, callId)
      }
      cards.set(`${row.sessionId}\n${event.requestId}`, held)
      while (cards.size > 256) cards.delete(cards.keys().next().value as string)
    }
    // ... and taken again only at its own card's release, the moment before its command runs: another card's answer,
    // or the turn running again, says nothing of it. A held call with no card of its own is never stamped: Output.
    if (event.type === 'approval-resolved') {
      const key = `${row.sessionId}\n${event.requestId}`
      const released = cards.get(key) ?? []
      cards.delete(key)
      for (const callId of event.allow ? released : []) {
        const call = calls?.get(callId)
        if (!call?.held) continue
        call.held = false
        stampCall(row.sessionId, callId, call.command, row.ts || now())
      }
    }
    if (event.type === 'status' && event.status !== 'running' && event.status !== 'waiting' && event.status !== 'starting') {
      waiting.delete(row.sessionId)
      heldThreads.delete(row.sessionId)
    }
  })
  registry.onRemoved((ids) => {
    for (const id of ids) runOutputs.forget(id)
  })

  // A running item's output for the Activity section (taskLog.ts).
  const taskLogDeps: TaskLogDeps = {
    task: (sessionId, taskId): BackgroundTask | EndedTask | null => {
      const bg = registry.get(sessionId)?.background
      const listed = bg?.tasks.find((t) => t.id === taskId) ?? bg?.ended?.find((t) => t.id === taskId)
      if (listed) return listed
      // A command of the open turn goes by its call (`call:<callId>`) before it is a row and after it ends: its
      // output is the keep or the file while it runs, and the call's result in the transcript after.
      const callId = /^call:(.+)$/.exec(taskId)?.[1]
      return callId ? { id: taskId, label: '', kind: 'shell', startedAt: 0, callId, foreground: true } : null
    },
    // A task that ended a while ago, opened from its row in the transcript: what the thread's own log last said of
    // it names its command, and so the log its output went to. The host looks it up by the task's id; a reader
    // never hands it a path.
    pastTask: (sessionId, taskId) => deps.pastTask(sessionId, taskId),
    logs: (sessionId, task) => logsOf(sessionId, task).logs.map((src) => src.path),
    // The check is made on the file as the reader opened it: what is read is what was judged.
    verify: (sessionId, task, path) => {
      const { logs } = logsOf(sessionId, task)
      const src = logs.find((l) => l.path === path)
      if (!src) return null
      const paths = logs.map((l) => l.path)
      return (st) => owns(sessionId, task, src, st, paths)
    },
    opens: (sessionId, task) => logsOf(sessionId, task).opens,
    ownFile: (sessionId, task) => {
      const own = ownRunFile(sessionId, task)
      return own && !keptCall(own) ? own : null
    },
    keep: (sessionId, callId, from) => {
      const read = runOutputs.read(sessionId, callId, from)
      return read ? { ...read, lastAt: runOutputs.stat(sessionId, callId)?.mtimeMs ?? now() } : null
    },
    readable,
    ownAt,
    fileOfTask: (sessionId, taskId) => taskFile(sessionId, taskId),
    callOutput: (sessionId, callId) => {
      let output: string | null = null
      for (const r of registry.lastEvents(sessionId, 5_000)) if (r.event.type === 'tool-result' && r.event.callId === callId) output = r.event.output
      return output
    }
  }
  return { runWatch, runOutputs, taskLogDeps }
}
