import { stat } from 'node:fs/promises'
import type { BackgroundTask, EndedTask, SessionMeta } from '@shared/events'
import { readTail } from './portLog'
import { claudeTaskFile, keepPath, keptCall } from './runFiles'
import { RunOutputs } from './runOutput'
import { RunWatch, defaultTempRoots, readableFor, readableLog } from './runWatch'
import type { SessionRegistry } from './sessions'
import type { TaskLogDeps } from './taskLog'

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
  /** The call opened a dev server the thread's ledger lists: silent by nature. */
  serves: (sessionId: string, callId: string) => boolean
  now?: () => number
}

type Item = Pick<BackgroundTask, 'id' | 'callId' | 'kind'> & { foreground?: boolean }

export function wireRuns(deps: RunWiringDeps): { runWatch: RunWatch; runOutputs: RunOutputs; taskLogDeps: TaskLogDeps } {
  const { registry } = deps
  const now = deps.now ?? Date.now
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

  const runWatch = new RunWatch({
    items: () => registry.liveRuns(),
    ownFile: (item) => ownRunFile(item.sessionId, item),
    cwdOf: (sessionId) => deps.row(sessionId)?.cwd ?? null,
    started: (item) => (item.callId && registry.namesCallTasks(item.sessionId) ? registry.taskOfCall(item.sessionId, item.callId) !== null : undefined),
    stat: async (path) => {
      const kept = keptCall(path)
      if (kept) return runOutputs.stat(kept.sessionId, kept.callId)
      const st = await stat(path).catch(() => null)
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
    return { life: runWatch.lifeOf(item), sources: [...runWatch.sourcesOf(item).map((src) => src.name), 'Output'] }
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
    logs: (sessionId, task) => runWatch.sourcesOf({ ...task, sessionId }).map((src) => src.path),
    ownFile: (sessionId, task) => {
      const own = ownRunFile(sessionId, task)
      return own && !keptCall(own) ? own : null
    },
    keep: (sessionId, callId, from) => {
      const read = runOutputs.read(sessionId, callId, from)
      return read ? { ...read, lastAt: runOutputs.stat(sessionId, callId)?.mtimeMs ?? now() } : null
    },
    readable: (sessionId, realPath) => readableFor(realPath, deps.row(sessionId), tempRoots),
    // A file a call named may be any redirect target: read only where a log may be.
    fileOfCall: (sessionId, callId) => {
      const named = deps.fileOfCall(sessionId, callId)
      return named && readableLog(named, deps.row(sessionId)?.cwd ?? null, tempRoots) ? named : null
    },
    fileOfTask: (sessionId, taskId) => deps.fileOfTask(sessionId, taskId) ?? claudeTaskFile(deps.row(sessionId), taskId),
    callOutput: (sessionId, callId) => {
      let output: string | null = null
      for (const r of registry.lastEvents(sessionId, 5_000)) if (r.event.type === 'tool-result' && r.event.callId === callId) output = r.event.output
      return output
    }
  }
  return { runWatch, runOutputs, taskLogDeps }
}
