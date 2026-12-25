import { existsSync } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import type { BackgroundTask, EndedTask, SessionMeta } from '@shared/events'
import { claudeTaskPaths, keepPath, keptCall } from './runFiles'
import { RunOutputs } from './runOutput'
import { RunWatch, UNSEEN, defaultTempRoots, readableFor, type RunSource } from './runWatch'
import type { SessionRegistry } from './sessions'
import { handles, lookChecked, openChecked, readTailChecked, readTaskLog, type FileLook, type TaskLogDeps } from './taskLog'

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
  > & { runOutput: SessionRegistry['runOutput']; runsMoved: SessionRegistry['runsMoved']; runLifeOf: SessionRegistry['runLifeOf']; taskTail: SessionRegistry['taskTail'] }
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

  /** The logs an item's command names, the wire's `sources` before "Output", and the one a reader opens first: the
   *  first that is there and may be read, shown as itself (its name, its contents as they stand, when it was last
   *  written), else its own output. Nothing ties a log's bytes to one run: a log two runs write shows both, under its
   *  name. */
  const logsOf = (sessionId: string, task: BackgroundTask | EndedTask): { logs: RunSource[]; opens: number } => {
    const logs = runWatch.sourcesOf({ ...task, sessionId })
    // Where no file's bytes can be read (Windows), a log is never the source opened first: Output, whose result comes.
    if (!handles.binds()) return { logs, opens: logs.length }
    const ended = 'endedAt' in task
    const first = logs.findIndex((src) => !!(ended ? freshLook(sessionId, src.path) : lookAt(sessionId, src.path)))
    return { logs, opens: first < 0 ? logs.length : first }
  }

  const runWatch = new RunWatch({
    items: () => registry.liveRuns(),
    ownFile: (item) => ownRunFile(item.sessionId, item),
    cwdOf: (sessionId) => deps.row(sessionId)?.cwd ?? null,
    dirOf: (item) => dirOfCall(item.sessionId, item.callId),
    started: (item) => (item.callId && registry.namesCallTasks(item.sessionId) ? registry.taskOfCall(item.sessionId, item.callId) !== null : undefined),
    // Progress and output go through the one guarded open: a log the console would not show (behind a link out of
    // the allowed folders) says nothing of the item's life or its count. The item's own output only where it really
    // is its task's file; a named log under the thread's folders.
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
      return { size: st.size, mtimeMs: st.mtimeMs }
    },
    // The count comes from the console's own one read: the file's tail as it stands.
    tail: async (path, item, bytes, src) => {
      const kept = keptCall(path)
      if (kept) return runOutputs.tail(kept.sessionId, kept.callId, bytes)
      const allowed = (real: string): boolean => (src ? readable(item.sessionId, real) : ownAt(item.sessionId, item, real))
      return readTailChecked(path, allowed, bytes)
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
  // The directory each call's command ran in, as its harness reported it (Codex's `cwd`), by thread and call: kept
  // past the call's result, since a task it started is read long after. The only place a relative named file
  // resolves from, besides an absolute cd the line itself opens with.
  const callDirs = new Map<string, string>()
  const dirOfCall = (sessionId: string, callId: string | undefined): string | null => (callId ? (callDirs.get(`${sessionId}\n${callId}`) ?? null) : null)
  registry.onEvent((row) => {
    const event = row.event
    if (event.type === 'tool-result') runOutputs.drop(row.sessionId, event.callId)
    if (event.type === 'tool-call' && !event.partial && !event.parentCallId) {
      const dir = (event.input as { cwd?: unknown } | null)?.cwd
      if (typeof dir === 'string' && isAbsolute(dir)) {
        callDirs.set(`${row.sessionId}\n${event.callId}`, dir)
        while (callDirs.size > 1024) callDirs.delete(callDirs.keys().next().value as string)
      }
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
  // The end of a task's output for the result of a wait it ended (waitEnd.ts): read as its console opens it, with the
  // command the caller knows (mid-turn the list has none).
  registry.taskTail = async (sessionId, task) => {
    const log = await readTaskLog({ ...taskLogDeps, task: () => task }, sessionId, task.id, undefined, 'first')
    // With no file to read, the transcript has only the receipt the call returned when the task began.
    return log.source === 'transcript' ? '' : log.data
  }
  return { runWatch, runOutputs, taskLogDeps }
}
