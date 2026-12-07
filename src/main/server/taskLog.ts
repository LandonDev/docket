import { stat } from 'node:fs/promises'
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
  /** The host's keep of a running call's streamed output, null when it has none. */
  keep: (callId: string, from: number | undefined) => { data: string; next: number; lastAt: number } | null
  fileOfCall: (callId: string) => string | null
  fileOfTask: (taskId: string) => string | null
  /** The call's tool-result output, null when it has none yet. */
  callOutput: (sessionId: string, callId: string) => string | null
}

async function readFile(path: string, from: number | undefined): Promise<TaskLog | null> {
  const st = await stat(path).catch(() => null)
  if (!st?.isFile()) return null
  return { source: 'file', ...(await readTail(path, from)), lastAt: Math.round(st.mtimeMs) }
}

export async function readTaskLog(
  deps: TaskLogDeps,
  sessionId: string,
  taskId: string,
  from: number | undefined,
  source?: number
): Promise<TaskLog> {
  const task = deps.task(sessionId, taskId)
  const logs = task ? deps.logs(sessionId, task) : []
  if (source !== undefined && source < logs.length) return (await readFile(logs[source], from)) ?? { source: 'none', data: '', next: 0 }
  const callId = task?.callId
  // Its own output: the harness's file for it, else a file its call named (an older row), else the keep of what it streams.
  const own = (task ? deps.ownFile(sessionId, task) : null) ?? deps.fileOfTask(taskId) ?? (callId && !logs.length ? deps.fileOfCall(callId) : null)
  const file = own ? await readFile(own, from) : null
  if (file) return file
  const kept = callId ? deps.keep(callId, from) : null
  if (kept) return { source: 'live', data: kept.data, next: kept.next, lastAt: kept.lastAt }
  const output = callId ? deps.callOutput(sessionId, callId) : null
  if (output === null) return { source: 'none', data: '', next: 0 }
  const at = from === undefined || from > output.length ? 0 : from
  return { source: 'transcript', data: output.slice(at), next: output.length }
}
