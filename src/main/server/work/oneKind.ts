import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { join, sep } from 'node:path'
import { NOT_A_PERSON, mustBePerson } from '../ownerAccess'
import type { Caller } from './modules'

/**
 * One kind of thread (docs/agents/one-kind-of-thread.md, model plan A7).
 *
 * A workspace he flips (`work_settings.oneKind`) starts the walled kind, grown: a Work thread or a project thread of
 * that job with both tool sets behind the fence. The kind is stamped once, at birth, in `session_one_kind` (db.ts),
 * and read by the host alone: on the wire a thread of the one kind is what a Work thread or a project thread is today,
 * so Classic and the phone read it as before, and a move to another host leaves it the older walled kind there
 * (it keeps its fence).
 */

export { ONE_KIND_WITHHELD } from '@shared/work'

/** The words a refused flip for such a job says. */
export const ONE_KIND_WITHHELD_WORDS = 'refused: this workspace keeps its own rules; one kind of thread stays off here'

/**
 * The flip is his alone: his window, or a client key of his talking straight to this host. Never a thread's socket, a
 * bare socket, a peer (registered or not), a relayed lane, one of his computers' own keys, a device or a pending key.
 */
export function mustPressOneKind(by: Caller): void {
  mustBePerson(by, 'admin')
  if (by.fromThread || by.via !== undefined || by.peer !== undefined || by.caps.some((c) => c === 'own' || c === 'device' || c === 'pending'))
    throw new Error(NOT_A_PERSON)
}

/** How long a thread's birth waits on the job's home for the flip before it reads as off. */
export const ONE_KIND_ASK_MS = 3_000

let source: { kind(sessionId: string): boolean; instructions(sessionId: string): string | null } = { kind: () => false, instructions: () => null }

/** The registry's read of the birth stamp (sessions.ts). A host with no registry knows no thread of the one kind. */
export const setOneKindSource = (next: typeof source): void => void (source = next)

/** Whether the thread was born the one kind. */
export const oneKindOf = (sessionId: string | null | undefined): boolean => !!sessionId && source.kind(sessionId)

/** The repo instructions the thread was born with (`repoInstructions` at its birth), or null. */
export const oneKindInstructionsOf = (sessionId: string | null | undefined): string | null => (sessionId ? source.instructions(sessionId) : null)

/** The instruction files a code thread's Claude Code reads at the root of its checkout. */
export const REPO_INSTRUCTION_FILES: readonly string[] = ['CLAUDE.md', join('.claude', 'CLAUDE.md')]
/** Past this a file is cut: Claude Code itself warns at 40 KB. */
export const REPO_INSTRUCTION_MAX = 40_000

/**
 * The repo's own instruction files, for a one-kind Claude thread whose fence reads no project tier
 * (drivers/claude.ts `fenceWorkOptions`: no `.claude/settings.json`, no hooks, no `.mcp.json`, no plugins). Read once,
 * at the thread's birth, from its freshly cut worktree, and kept with its stamp (sessions.ts): nothing the thread
 * writes later reaches its own prompt. A regular file only, with one link, never a link at any part of the path, the
 * very file checked (device and inode), opened without following a link or blocking, at most `REPO_INSTRUCTION_MAX`
 * bytes. Empty when there is none.
 */
export function repoInstructions(cwd: string): string {
  const parts: string[] = []
  for (const name of REPO_INSTRUCTION_FILES) {
    const text = readPlain(cwd, name)
    if (text) parts.push(`Contents of ${name} (this repo's instructions):\n\n${text}`)
  }
  return parts.join('\n\n')
}

/** A file under `root` whose every part from `root` down is a real folder or a regular file, never a link. */
function readPlain(root: string, rel: string): string | null {
  const segments = rel.split(sep)
  let path = root
  let checked: { dev: number; ino: number } | null = null
  for (const [i, part] of segments.entries()) {
    path = join(path, part)
    try {
      const stat = lstatSync(path)
      if (stat.isSymbolicLink() || (i < segments.length - 1 ? !stat.isDirectory() : !stat.isFile())) return null
      checked = stat
    } catch {
      return null
    }
  }
  let fd: number | null = null
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    // A folder swapped for a link between the check and the open names another file: read only the one checked.
    const opened = fstatSync(fd)
    if (!checked || opened.dev !== checked.dev || opened.ino !== checked.ino || !opened.isFile() || opened.nlink !== 1) return null
    const buf = Buffer.alloc(REPO_INSTRUCTION_MAX)
    const n = readSync(fd, buf, 0, REPO_INSTRUCTION_MAX, 0)
    return buf.subarray(0, n).toString('utf8').trim() || null
  } catch {
    return null
  } finally {
    if (fd !== null) closeSync(fd)
  }
}
