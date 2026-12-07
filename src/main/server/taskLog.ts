import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import type { TaskLog } from '@shared/contract'
import type { BackgroundTask, EndedTask } from '@shared/events'
import { readTailOf } from './portLog'

/**
 * One running item's output (session.taskLog), for the Activity section's
 * console. An item is read from one of its sources, in the order the wire
 * names them (`BackgroundTask.sources`): first the logs its command sends
 * its output to and the file a waiter watches (runWatch.ts `sourcesOf`),
 * last its own output. Its own output is the file the harness writes:
 * Claude's CLI writes every shell command's stdout and stderr, foreground
 * or background, and a monitor's events, to `…/tasks/<taskId>.output` from
 * the first line. A harness that streams output and writes no file (codex,
 * muse) is read from the host's keep of the running call (runOutput.ts).
 * A file is tailed from an offset the caller keeps (portLog.ts `readTail`).
 * Without any of these (an agent, a file the CLI already deleted) the
 * starting call's output in the transcript is the log; without that,
 * nothing yet.
 */
export interface TaskLogDeps {
  /** The item, live or ended a short while ago, when the thread still lists it. */
  task: (sessionId: string, taskId: string) => BackgroundTask | EndedTask | null
  /** A task that ended long ago, as the thread's own log last said it (its command names its log). Asked only by a
   *  read that names a source, the press on a transcript's record: it reads back through the thread's log. */
  pastTask?: (sessionId: string, taskId: string) => EndedTask | null
  /** The files besides its own the item's output is read from, in the wire's `sources` order. */
  logs: (sessionId: string, task: BackgroundTask | EndedTask) => string[]
  /** The check one of those files must pass to be read as THIS run's output, made on the file as opened (runWiring.ts
   *  `owns`); null when it is not one of the item's, or not there. Absent, every one is read. */
  verify?: (sessionId: string, task: BackgroundTask | EndedTask, path: string) => ((st: FileLook) => boolean) | null
  /** The index of the source a reader opens first (the wire's `opens`): the first log that is this run's, else its
   *  own output (the count of logs). Absent, the first. */
  opens?: (sessionId: string, task: BackgroundTask | EndedTask) => number
  /** The file the harness writes the item's own output to, when the host can tell. */
  ownFile: (sessionId: string, task: BackgroundTask | EndedTask) => string | null
  /** The host's keep of what a running call of THIS thread streams, null when it has none. */
  keep: (sessionId: string, callId: string, from: number | undefined) => { data: string; next: number; lastAt: number } | null
  /** Whether a file, at its real path, may be read for this thread: under its folder, a temp folder or the
   *  harness's own folder for the thread's tasks (runWatch.ts `readableFor`). Asked of every file read here, a
   *  named log and the item's own output alike. */
  readable: (sessionId: string, realPath: string) => boolean | Promise<boolean>
  /** The output file a call of THIS thread named in its transcript. */
  fileOfCall: (sessionId: string, callId: string) => string | null
  /** The output file of a task the thread no longer lists (one that ended a while ago), when it is still on disk. */
  fileOfTask: (sessionId: string, taskId: string) => string | null
  /** The call's tool-result output, null when it has none yet. */
  callOutput: (sessionId: string, callId: string) => string | null
}

/** What a file is at one moment: itself, how long, last written when. */
export interface FileLook {
  ino: number
  size: number
  mtimeMs: number
}

/** A file's text from `from` on, read where it really is and only if a log may be read there for this thread: a
 *  link under an allowed folder that points outside it is not read. `check` judges the file as opened, and the
 *  bytes come from that same open file: what is read is what was checked, whatever the path holds a moment later.
 *  Null for a file that is gone, not allowed, fails the check or cannot be opened or read. The open never waits: a
 *  path that holds a pipe by now opens at once and is refused as no regular file. */
async function readFile(deps: TaskLogDeps, sessionId: string, path: string, from: number | undefined, check?: (st: FileLook) => boolean): Promise<TaskLog | null> {
  const real = await realpath(path).catch(() => null)
  if (!real || !(await deps.readable(sessionId, real))) return null
  const fh = await open(real, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)).catch(() => null)
  if (!fh) return null
  try {
    const st = await fh.stat()
    if (!st.isFile()) return null
    if (check && !check({ ino: st.ino, size: st.size, mtimeMs: st.mtimeMs })) return null
    // `file` names the file itself (its inode and birth): a path that now holds another file reads as a new source.
    return { source: 'file', ...(await readTailOf(fh, st.size, from)), lastAt: Math.round(st.mtimeMs), file: `${st.ino}:${Math.round(st.birthtimeMs)}` }
  } catch {
    return null
  } finally {
    await fh.close().catch(() => undefined)
  }
}

const NONE: TaskLog = { source: 'none', data: '', next: 0 }

export async function readTaskLog(
  deps: TaskLogDeps,
  sessionId: string,
  taskId: string,
  from: number | undefined,
  asked?: number | 'first'
): Promise<TaskLog> {
  const task = deps.task(sessionId, taskId) ?? (asked !== undefined ? (deps.pastTask?.(sessionId, taskId) ?? null) : null)
  const logs = task ? deps.logs(sessionId, task) : []
  // 'first': the source the host itself would open first (a transcript's record has no list to choose from).
  const source = asked === 'first' ? (task ? (deps.opens?.(sessionId, task) ?? 0) : 0) : asked
  // The index after the logs is the item's own output (the wire's last source); one past that names nothing.
  if (source !== undefined && source > logs.length) return NONE
  let fell = false
  if (task && source !== undefined && source < logs.length) {
    // A reader's own pick is that log or nothing of the logs; 'first' goes on to the next log that is this run's.
    for (const log of asked === 'first' ? logs.slice(source) : [logs[source]]) {
      const check = deps.verify ? deps.verify(sessionId, task, log) : undefined
      const named = check === null ? null : await readFile(deps, sessionId, log, from, check)
      if (named) return named
    }
    // No such log is there, can be read, or is still this run's: the item's own output, from its start, said as such.
    fell = true
    from = undefined
  }
  const own = await readOwn(deps, sessionId, taskId, task, logs, from)
  return fell && own.source !== 'none' ? { ...own, own: true } : own
}

/** An item's own output: the harness's file for it, else the keep of what it streams, else its call's result. */
async function readOwn(
  deps: TaskLogDeps,
  sessionId: string,
  taskId: string,
  task: BackgroundTask | EndedTask | null,
  logs: string[],
  from: number | undefined
): Promise<TaskLog> {
  const callId = task?.callId
  // Its own output: the harness's file for it, else one the thread's own transcript named, else the keep of what it streams.
  const own = (task ? deps.ownFile(sessionId, task) : null) ?? deps.fileOfTask(sessionId, taskId) ?? (callId && !logs.length ? deps.fileOfCall(sessionId, callId) : null)
  const file = own ? await readFile(deps, sessionId, own, from) : null
  if (file) return file
  const kept = callId ? deps.keep(sessionId, callId, from) : null
  if (kept) return { source: 'live', data: kept.data, next: kept.next, lastAt: kept.lastAt }
  const output = callId ? deps.callOutput(sessionId, callId) : null
  if (output === null) return NONE
  const at = from === undefined || from > output.length ? 0 : from
  return { source: 'transcript', data: output.slice(at), next: output.length }
}
