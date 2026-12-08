import { existsSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Where a running item's own output is, for the run watch and the log
 * reader (runWatch.ts, taskLog.ts).
 *
 * Claude's CLI writes every shell command's output, foreground or
 * background, and a monitor's events, to
 * `<tmp>/claude-<uid>/<cwd slug>/<session id>/tasks/<task id>.output` from
 * its first line; the slug is the folder with every character that is not a
 * letter or a digit turned into a dash. A background task's result names
 * the file (portSweep.ts notes it); a foreground call's names nothing, so
 * the host builds the path from the session and the task id the harness
 * gave the call (DriverCtx.observeRun). The file of a foreground call is
 * deleted when the call ends, and its whole output is in the tool result
 * then.
 *
 * A harness that streams a call's output and writes no file (codex, muse)
 * is kept in memory (runOutput.ts) and goes by a path of its own form here,
 * so the watch stats it like a file.
 */

/** The temp folders Claude's CLI may keep its task files under, likeliest first. */
export function claudeTempRoots(): string[] {
  return [...new Set([process.env.CLAUDE_CODE_TMPDIR, '/tmp', tmpdir(), '/private/tmp'].filter((r): r is string => !!r))]
}

/** The folders Claude's CLI may keep a session's task files in, likeliest first, under `roots`. */
export function claudeTaskDirs(
  cwd: string,
  sessionId: string | null,
  uid: number | null = process.getuid?.() ?? null,
  roots: readonly string[] = claudeTempRoots()
): string[] {
  if (!sessionId || uid === null) return []
  // The CLI names the folder by the directory it runs in, which is the real one when the thread's is a link.
  const slugs = [...new Set([cwd, realOf(cwd)])].map((dir) => dir.replace(/[^a-zA-Z0-9]/g, '-'))
  return roots.flatMap((root) => slugs.map((slug) => join(root, `claude-${uid}`, slug, sessionId, 'tasks')))
}

/** A folder's real path, itself when it cannot be read. */
export function realOf(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** A task id as the CLI makes one: letters and digits. Anything else (a path, a `cron:` id) names no file. */
const TASK_ID = /^[A-Za-z0-9_-]{1,64}$/

/** The file the CLI writes a task's output to, when it is on disk: null for an id that is no task's, a thread with
 *  no native session, or a file that is gone. */
export function claudeTaskFile(meta: { cwd: string; nativeId: string | null } | null | undefined, taskId: string, exists: (path: string) => boolean = existsSync): string | null {
  return claudeTaskPaths(meta, taskId).find((path) => exists(path)) ?? null
}

/** Every place the CLI may write a task's output to, each under a temp root's REAL path (macOS's /tmp is
 *  /private/tmp): the exact paths a file read as that task's own output must really be at. */
export function claudeTaskPaths(meta: { cwd: string; nativeId: string | null } | null | undefined, taskId: string, roots: readonly string[] = claudeTempRoots()): string[] {
  if (!meta || !TASK_ID.test(taskId)) return []
  const real = [...new Set(roots.map(realOf))]
  return claudeTaskDirs(meta.cwd, meta.nativeId, undefined, real).map((dir) => join(dir, `${taskId}.output`))
}

const KEEP = 'keep:'

/** The path a kept call's output goes by in the watch: its thread and its call. */
export function keepPath(sessionId: string, callId: string): string {
  return `${KEEP}${sessionId}\n${callId}`
}

/** The thread and call a keep path names, null for a real file's path. */
export function keptCall(path: string): { sessionId: string; callId: string } | null {
  if (!path.startsWith(KEEP)) return null
  const at = path.indexOf('\n')
  return at < 0 ? null : { sessionId: path.slice(KEEP.length, at), callId: path.slice(at + 1) }
}
