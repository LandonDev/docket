import { statSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { BackgroundTask, EndedTask, SessionMeta } from '@shared/events'
import { readTail } from './portLog'
import { claudeTaskFile, keepPath, keptCall } from './runFiles'
import { RunOutputs } from './runOutput'
import { RunWatch, defaultTempRoots, readableFor, type RunSource } from './runWatch'
import type { SessionRegistry } from './sessions'
import type { FileLook, TaskLogDeps } from './taskLog'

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
  /** The output file a call or a task of this thread named in its transcript (portSweep.ts). */
  fileOfCall: (sessionId: string, callId: string) => string | null
  fileOfTask: (sessionId: string, taskId: string) => string | null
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
/** Clock slack between an item's start as the harness said it and a file's own time. */
const START_SLACK_MS = 1_000


export function wireRuns(deps: RunWiringDeps): { runWatch: RunWatch; runOutputs: RunOutputs; taskLogDeps: TaskLogDeps } {
  const { registry } = deps
  const now = deps.now ?? ((): number => Date.now())
  const runOutputs = new RunOutputs()
  registry.runOutput = (sessionId, callId, text) => runOutputs.append(sessionId, callId, text, now())

  /** The harness's own output for an item: the keep of what its call streams, else the file Claude's CLI writes its task to. */
  const ownRunFile = (sessionId: string, task: Item): string | null => {
    if (task.callId && runOutputs.has(sessionId, task.callId)) return keepPath(sessionId, task.callId)
    const taskId = task.foreground ? (task.callId ? registry.taskOfCall(sessionId, task.callId) : null) : task.id
    if (!taskId || taskId.startsWith('cron:') || task.kind === 'agent' || task.kind === 'workflow') return null
    return deps.fileOfTask(sessionId, taskId) ?? claudeTaskFile(deps.row(sessionId), taskId)
  }
  const tempRoots = defaultTempRoots()

  // What each named log looked like when last looked at (the watch's own stats keep it current; anything else is
  // looked at once and held five seconds): null for a file that is not there. A running item's logs are judged by
  // this; an ended item's, whose answer must not lag a rewrite, by a fresh look each time.
  const looks = new Map<string, { at: number; st: FileLook | null }>()
  const noteLook = (path: string, st: FileLook | null): void => {
    looks.delete(path)
    looks.set(path, { at: now(), st })
    if (looks.size > 512) looks.delete(looks.keys().next().value as string)
  }
  const freshLook = (path: string): FileLook | null => {
    let st: FileLook | null = null
    try {
      const real = statSync(path)
      st = real.isFile() ? { ino: real.ino, size: real.size, mtimeMs: real.mtimeMs } : null
    } catch {
      /* not there */
    }
    noteLook(path, st)
    return st
  }
  const lookAt = (path: string): FileLook | null => {
    const hit = looks.get(path)
    return hit && now() - hit.at < LOOK_HOLD_MS ? hit.st : freshLook(path)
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
    const stamp = new Map(paths.map((path) => [path, freshLook(path)] as const))
    settled.set(key, stamp)
    if (settled.size > 256) settled.delete(settled.keys().next().value as string)
    return stamp
  }
  /** Whether a log its command names, as it is in `st`, holds THIS run's output. Running: written since the item
   *  began (a file left by an earlier run is not its output yet). Ended: a file last written inside the run's own
   *  time, not a moment past its end, and, where the host stamped the moment it ended, the same file as then. A path a later run wrote again holds that run's output, and this one's own output is what is
   *  left to read. The file a wait watches is another command's by its nature: it is read as it stands. */
  const owns = (sessionId: string, task: BackgroundTask | EndedTask, src: RunSource, st: FileLook, paths: string[]): boolean => {
    if (src.watched) return true
    if (st.mtimeMs < task.startedAt - START_SLACK_MS) return false
    if (!('endedAt' in task)) return true
    // Written past its end, it is a later run's, stamped or not: a stamp taken a moment late can hold a retry's file.
    // The end is a whole millisecond and a file's time is finer: a last write inside that millisecond is the run's.
    if (Math.floor(st.mtimeMs) > task.endedAt) return false
    const stamp = settledOf(sessionId, task, paths)
    if (!stamp) return true
    const then = stamp.get(src.path)
    return !!then && then.ino === st.ino && then.size === st.size && then.mtimeMs === st.mtimeMs
  }
  /** The logs an item's command names, the wire's `sources` before "Output", and the one a reader opens first. */
  const logsOf = (sessionId: string, task: BackgroundTask | EndedTask): { logs: RunSource[]; opens: number } => {
    const logs = runWatch.sourcesOf({ ...task, sessionId })
    const paths = logs.map((src) => src.path)
    const ended = 'endedAt' in task
    const first = logs.findIndex((src) => {
      const st = ended ? freshLook(src.path) : lookAt(src.path)
      return !!st && owns(sessionId, task, src, st, paths)
    })
    return { logs, opens: first < 0 ? logs.length : first }
  }

  const runWatch = new RunWatch({
    items: () => registry.liveRuns(),
    ownFile: (item) => ownRunFile(item.sessionId, item),
    cwdOf: (sessionId) => deps.row(sessionId)?.cwd ?? null,
    started: (item) => (item.callId && registry.namesCallTasks(item.sessionId) ? registry.taskOfCall(item.sessionId, item.callId) !== null : undefined),
    stat: async (path) => {
      const kept = keptCall(path)
      if (kept) return runOutputs.stat(kept.sessionId, kept.callId)
      const st = await stat(path).catch(() => null)
      noteLook(path, st?.isFile() ? { ino: st.ino, size: st.size, mtimeMs: st.mtimeMs } : null)
      return st?.isFile() ? { size: st.size, mtimeMs: st.mtimeMs } : null
    },
    tail: async (path, bytes) => {
      const kept = keptCall(path)
      if (kept) return runOutputs.tail(kept.sessionId, kept.callId, bytes)
      const size = (await stat(path).catch(() => null))?.size ?? 0
      return (await readTail(path, Math.max(0, size - bytes))).data
    },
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
  registry.onEvent((row) => {
    if (row.event.type === 'tool-result') runOutputs.drop(row.sessionId, row.event.callId)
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
    readable: (sessionId, realPath) => readableFor(realPath, deps.row(sessionId), tempRoots),
    // A file a call named may be any redirect target: like every file, it is read only where `readable` allows.
    fileOfCall: (sessionId, callId) => deps.fileOfCall(sessionId, callId),
    fileOfTask: (sessionId, taskId) => deps.fileOfTask(sessionId, taskId) ?? claudeTaskFile(deps.row(sessionId), taskId),
    callOutput: (sessionId, callId) => {
      let output: string | null = null
      for (const r of registry.lastEvents(sessionId, 5_000)) if (r.event.type === 'tool-result' && r.event.callId === callId) output = r.event.output
      return output
    }
  }
  return { runWatch, runOutputs, taskLogDeps }
}
