import { realpath, stat } from 'node:fs/promises'
import type { TaskLog } from '@shared/contract'
import type { BackgroundTask, EndedTask } from '@shared/events'
import { readTail } from './portLog'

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
  /** The files besides its own the item's output is read from, in the wire's `sources` order. */
  logs: (sessionId: string, task: BackgroundTask | EndedTask) => string[]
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

/** A file's text from `from` on, read where it really is and only if a log may be read there for this thread: a
 *  link under an allowed folder that points outside it is not read. Null for a file that is gone or not allowed. */
async function readFile(deps: TaskLogDeps, sessionId: string, path: string, from: number | undefined): Promise<TaskLog | null> {
  const real = await realpath(path).catch(() => null)
  if (!real || !(await deps.readable(sessionId, real))) return null
  const st = await stat(real).catch(() => null)
  if (!st?.isFile()) return null
  return { source: 'file', ...(await readTail(real, from)), lastAt: Math.round(st.mtimeMs) }
}

const NONE: TaskLog = { source: 'none', data: '', next: 0 }

export async function readTaskLog(
  deps: TaskLogDeps,
  sessionId: string,
  taskId: string,
  from: number | undefined,
  source?: number
): Promise<TaskLog> {
  const task = deps.task(sessionId, taskId)
  const logs = task ? deps.logs(sessionId, task) : []
  if (source !== undefined && source < logs.length) return (await readFile(deps, sessionId, logs[source], from)) ?? NONE
  // The index after the logs is the item's own output (the wire's last source); one past that names nothing.
  if (source !== undefined && source > logs.length) return NONE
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
