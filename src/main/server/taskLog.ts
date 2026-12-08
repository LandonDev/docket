import { execFile } from 'node:child_process'
import { closeSync, constants, fstatSync, openSync, readlinkSync, realpathSync, statSync, type Stats } from 'node:fs'
import { open, readlink, realpath, type FileHandle } from 'node:fs/promises'
import type { TaskLog } from '@shared/contract'
import type { BackgroundTask, EndedTask } from '@shared/events'
import { createHash } from 'node:crypto'
import { FIRST_BYTES, readRangeOf } from './portLog'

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
   *  `owns`): the first byte that is the run's, or null when the file is not its output. Null in place of the check
   *  when the path is not one of the item's. Absent, every one is read whole. */
  verify?: (sessionId: string, task: BackgroundTask | EndedTask, path: string) => ((st: FileLook) => number | null) | null
  /** The index of the source a reader opens first (the wire's `opens`): the first log that is this run's, else its
   *  own output (the count of logs). Absent, the first. */
  opens?: (sessionId: string, task: BackgroundTask | EndedTask) => number
  /** The file the harness writes the item's own output to, when the host can tell. */
  ownFile: (sessionId: string, task: BackgroundTask | EndedTask) => string | null
  /** The host's keep of what a running call of THIS thread streams, null when it has none. */
  keep: (sessionId: string, callId: string, from: number | undefined) => { data: string; next: number; lastAt: number } | null
  /** Whether a file, at its real path, may be read for this thread: under its folder, a temp folder or the
   *  harness's own folder for the thread's tasks (runWatch.ts `readableFor`). Asked of every named log. */
  readable: (sessionId: string, realPath: string) => boolean | Promise<boolean>
  /** Whether a real path is exactly the file the harness writes this task of THIS thread to (its own task folder
   *  under the canonical temp root, by the id the harness gave it). Asked of the item's own output; absent, `readable`. */
  ownAt?: (sessionId: string, task: BackgroundTask | EndedTask, realPath: string) => boolean
  /** The file the harness writes a task of THIS thread to, in the thread's own output folder, by the task's id, when it
   *  is still on disk: never a path any shell text named. Asked only of a task the thread lists or its log recorded. */
  fileOfTask: (sessionId: string, taskId: string) => string | null
  /** The call's tool-result output, null when it has none yet. */
  callOutput: (sessionId: string, callId: string) => string | null
}

/** What a file is at one moment: itself, how long, last written when. */
export interface FileLook {
  ino: number
  size: number
  mtimeMs: number
  /** The device it is on: with the inode, one file however it is reached. */
  dev?: number
}

/** How a file is opened for a reader: read only; never waiting on a pipe a path holds by now (it opens at once and is
 *  refused as no regular file); never following a link at its last part, which a path checked a moment ago may have
 *  become. */
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0)

/** A descriptor's link to a file removed since it was opened ends so. */
const deletedMark = / \(deleted\)$/

/** The path of an open descriptor, as the system says it of the descriptor itself: Linux's /proc/self/fd; on macOS
 *  lsof, which asks the kernel for the descriptor's own path (F_GETPATH). Null where the system cannot say (Windows
 *  from Node). A field so a test can stand for a platform that cannot. */
export const handles = {
  pathOf: (fd: number): Promise<string | null> =>
    process.platform === 'linux'
      ? readlink(`/proc/self/fd/${fd}`).then((p) => p.replace(deletedMark, ''), () => null)
      : process.platform === 'darwin'
        ? lsofPath(fd)
        : Promise.resolve(null),
  /** Whether this platform can say where an open descriptor is at all: where it cannot, no file's bytes are read, and
   *  no named log is ever the source a reader opens first. */
  binds: (): boolean => process.platform === 'linux' || process.platform === 'darwin'
}

/** The path lsof gives for one descriptor of this process, from its field output (`n<path>`). */
function lsofPath(fd: number): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('lsof', ['-a', '-p', String(process.pid), '-d', String(fd), '-Fn'], { timeout: 3_000 }, (_err, stdout) => resolve(lsofName(String(stdout ?? ''))))
  })
}

/** The file name in lsof's field output, null when it names none. */
export function lsofName(out: string): string | null {
  const line = out.split('\n').find((l) => l.startsWith('n'))
  return line ? line.slice(1) : null
}

/** A look, which reads no byte, at where an open file is: where the descriptor cannot say, the path resolved again
 *  must still hold the same file. A read of bytes never takes this (`openChecked` binds to the descriptor or reads
 *  nothing). */
function openedAtSync(fd: number, real: string, st: Stats): string | null {
  try {
    if (process.platform === 'linux') return readlinkSync(`/proc/self/fd/${fd}`).replace(deletedMark, '')
    const again = realpathSync(real)
    const now = statSync(again)
    return now.ino === st.ino && now.dev === st.dev ? again : null
  } catch {
    return null
  }
}

/**
 * A file opened for a reader, only where a log may be read for this thread (`allowed`, asked of a real path):
 * resolved, checked, opened without following a last link, and the file as opened checked again where it really is
 * before any byte is read. A folder on the path swapped for a link between the check and the open is caught by the
 * second check. Null for a file that is gone, not allowed, not a regular file or cannot be opened. The caller closes it.
 */
export async function openChecked(
  path: string,
  allowed: (realPath: string) => boolean | Promise<boolean>
): Promise<{ fh: FileHandle; st: Stats } | null> {
  const real = await realpath(path).catch(() => null)
  if (!real || !(await allowed(real))) return null
  const fh = await open(real, OPEN_FLAGS).catch(() => null)
  if (!fh) return null
  try {
    const st = await fh.stat()
    // Where the system cannot say where the descriptor is (Windows, from Node), nothing is read: a log, or the
    // harness's own file, gives way to the call's own stream or its result.
    const at = st.isFile() ? await handles.pathOf(fh.fd) : null
    if (at && (at === real || (await allowed(at)))) return { fh, st }
  } catch {
    /* refused below */
  }
  await fh.close().catch(() => undefined)
  return null
}

/** The same check and open, at once, for a look at a file's identity, size and time (the host's `opens`, the watch). */
export function lookChecked(path: string, allowed: (realPath: string) => boolean): FileLook | null {
  let fd = -1
  try {
    const real = realpathSync(path)
    if (!allowed(real)) return null
    fd = openSync(real, OPEN_FLAGS)
    const st = fstatSync(fd)
    const at = st.isFile() ? openedAtSync(fd, real, st) : null
    return at && (at === real || allowed(at)) ? { ino: st.ino, size: st.size, mtimeMs: st.mtimeMs, dev: st.dev } : null
  } catch {
    return null
  } finally {
    if (fd >= 0) closeSync(fd)
  }
}

/** A file's text from `from` on (or its last `tail` bytes), through `openChecked`, in ONE read that also takes the
 *  bytes either side of the reader's place for the marks. `check` judges the file as opened (the run's ownership,
 *  runWiring.ts `owns`: the first byte that is the run's), and after the last byte is read the file is judged again:
 *  another file, one shorter than what was read, one the check no longer passes or gives another first byte for, or
 *  other bytes now where they were read (written over in place meanwhile), and the answer is given up. Null for a
 *  file that cannot be opened, fails the check, moved under the read or cannot be read. */
async function readFile(
  path: string,
  from: number | undefined,
  allowed: (realPath: string) => boolean | Promise<boolean>,
  check?: (st: FileLook) => number | null,
  tail?: number
): Promise<TaskLog | null> {
  const opened = await openChecked(path, allowed)
  if (!opened) return null
  const { fh, st } = opened
  try {
    const look = (s: Stats): FileLook => ({ ino: s.ino, size: s.size, mtimeMs: s.mtimeMs, dev: s.dev })
    const floor = check ? check(look(st)) : 0
    if (floor === null) return null
    const asked = tail !== undefined ? Math.max(0, st.size - tail) : from
    const start = Math.max(floor, asked === undefined || asked > st.size ? st.size - FIRST_BYTES : asked)
    // The bytes just before the place come in the same read, never below the run's first byte: the seam, and the
    // mark of the end where what was read is short.
    const lead = Math.min(MARK_BYTES, start - floor)
    const { bytes } = await readRangeOf(fh, st.size, start - lead, floor)
    const after = await fh.stat()
    const next = start - lead + bytes.length
    if (after.ino !== st.ino || after.size < next || (check && check(look(after)) !== floor)) return null
    if (!(await same(fh, bytes, start - lead))) return null
    const data = bytes.subarray(lead)
    const seam = from !== undefined && from === start && lead > 0 ? markOf(bytes.subarray(0, lead)) : undefined
    const mark = bytes.length > 0 ? markOf(bytes.subarray(Math.max(0, bytes.length - MARK_BYTES))) : undefined
    // `file` names the file itself (its inode and birth): a path that now holds another file reads as a new source.
    return {
      source: 'file',
      data: data.toString('utf8'),
      next,
      lastAt: Math.round(st.mtimeMs),
      file: `${st.ino}:${Math.round(st.birthtimeMs)}`,
      ...(mark ? { mark } : {}),
      ...(seam ? { seam } : {})
    }
  } catch {
    return null
  } finally {
    await fh.close().catch(() => undefined)
  }
}

/** The last `bytes` of a run's file as text, by the same one read and the same checks: the watch's count comes from
 *  bytes that were the run's for the whole of the read, or from none. */
export async function readTailChecked(
  path: string,
  allowed: (realPath: string) => boolean | Promise<boolean>,
  check: ((st: FileLook) => number | null) | undefined,
  bytes: number
): Promise<string> {
  return (await readFile(path, undefined, allowed, check, bytes))?.data ?? ''
}

/** Whether the bytes read still stand where they were read, at their start and their end: a file written over in
 *  place while they were read holds other bytes there. */
async function same(fh: FileHandle, bytes: Buffer, start: number): Promise<boolean> {
  const edge = Math.min(MARK_BYTES, bytes.length)
  for (const at of edge ? [0, bytes.length - edge] : []) {
    const now = Buffer.alloc(edge)
    const { bytesRead } = await fh.read(now, 0, edge, start + at)
    if (bytesRead !== edge || !now.equals(bytes.subarray(at, at + edge))) return false
  }
  return true
}

/** How many bytes before a place its mark covers. */
const MARK_BYTES = 64

/** A short mark of some bytes: two reads whose marks match read the same bytes there. */
function markOf(bytes: Buffer): string {
  return createHash('sha1').update(bytes).digest('base64url').slice(0, 12)
}

const NONE: TaskLog = { source: 'none', data: '', next: 0 }

export async function readTaskLog(
  deps: TaskLogDeps,
  sessionId: string,
  taskId: string,
  from: number | undefined,
  asked?: number | 'first'
): Promise<TaskLog> {
  // The item the thread lists, else one its log recorded: an id the thread never had names nothing.
  const task = deps.task(sessionId, taskId) ?? deps.pastTask?.(sessionId, taskId) ?? null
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
      const named = check === null ? null : await readFile(log, from, (real) => deps.readable(sessionId, real), check)
      if (named) return named
    }
    // No such log is there, can be read, or is still this run's: the item's own output, from its start, said as such.
    fell = true
    from = undefined
  }
  const own = await readOwn(deps, sessionId, task, from)
  return fell && own.source !== 'none' ? { ...own, own: true } : own
}

/** An item's own output: the harness's file for it, else the keep of what it streams, else its call's result. */
async function readOwn(
  deps: TaskLogDeps,
  sessionId: string,
  task: BackgroundTask | EndedTask | null,
  from: number | undefined
): Promise<TaskLog> {
  const callId = task?.callId
  // Only the harness's own file for a task this thread has, never a path a thread printed (that is a named log at
  // most), and only where it really is that task's file in the thread's own task folder.
  const own = task ? (deps.ownFile(sessionId, task) ?? deps.fileOfTask(sessionId, task.id)) : null
  const exact = (real: string): boolean | Promise<boolean> => (task && deps.ownAt ? deps.ownAt(sessionId, task, real) : deps.readable(sessionId, real))
  const file = own ? await readFile(own, from, exact) : null
  if (file) return file
  const kept = callId ? deps.keep(sessionId, callId, from) : null
  if (kept) return { source: 'live', data: kept.data, next: kept.next, lastAt: kept.lastAt }
  const output = callId ? deps.callOutput(sessionId, callId) : null
  if (output === null) return NONE
  const at = from === undefined || from > output.length ? 0 : from
  return { source: 'transcript', data: output.slice(at), next: output.length }
}
