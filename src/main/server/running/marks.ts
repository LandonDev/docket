import { readFile } from 'node:fs/promises'
import { OWNER_MARK } from '@shared/bashMarks'
import { markersOf } from '../processGuard'

/**
 * The thread a process's mark names (docs/agents/what-is-running.md "Whose a
 * process is"). A harness started warm, before any thread had it, carries
 * `TEMP_CODE_THREAD=warm:<id>` for life (drivers/codex.ts, drivers/claude.ts);
 * the driver says here which thread adopted it, so its shells' processes read
 * as that thread's: for tc-local's sends (userTextBy.ts), the load list and
 * the book. Kept while the server runs, a few dozen entries a day.
 */
const warmAdopted = new Map<string, string>()

/** A thread adopted the warm harness `warmId`. */
export function noteWarmAdopted(warmId: string, sessionId: string): void {
  warmAdopted.set(`warm:${warmId}`, sessionId)
}

/** The thread a `TEMP_CODE_THREAD` value names: itself, or for a warm mark the thread that adopted it; null for none. */
export function threadOfMark(mark: string | null | undefined): string | null {
  if (!mark) return null
  return mark.startsWith('warm:') ? (warmAdopted.get(mark) ?? null) : mark
}

/**
 * A Linux process's marks, out of `/proc/<pid>/environ`: the one read of another process's environment the load
 * list and the book make. Only the marks leave this function (markersOf's keep-list); a read that fails is null,
 * never an error carrying what was read.
 */
export async function linuxMarks(pid: number): Promise<{ threadId: string | null; callId: string | null }> {
  return marksOfEnviron(await readFile(`/proc/${pid}/environ`, 'utf8').catch(() => null))
}

/** The book's marks of an environment: the guard's thread mark first, else the book's own owner mark (OWNER_MARK). */
export function marksOfEnviron(environ: string | null): { threadId: string | null; callId: string | null } {
  const { threadId, callId } = markersOf(environ)
  const owner = environ?.split('\0').find((entry) => entry.startsWith(`${OWNER_MARK}=`))?.slice(OWNER_MARK.length + 1) || null
  return { threadId: threadOfMark(threadId) ?? threadOfMark(owner), callId }
}
