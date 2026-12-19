import { allows, bareLocal, type Principal } from '@shared/capabilities'
import type { UserTextBy } from '@shared/events'

/**
 * Who a socket's message is from (events.ts UserTextBySchema): the owner at a
 * window of this host, or a paired key, counted as the owner's only when it is
 * a client key (a device, a host's desktop) that could approve as it wrote. A
 * key of the MCP facade is another agent's, whatever it may do. A local socket
 * a thread's shell opened (tc-local names it, `Principal.thread`) is that
 * thread's: on the box the local socket is the threads' tool, not his window.
 * A local socket that named no thread and proved nothing (`bareLocal`: a
 * script, a shell, a thread that dropped its name) is nobody's: what it writes
 * is stamped the app's, as a message with no writer is, never his.
 */
export function userTextByOf(principal: Principal): UserTextBy {
  if (principal.kind === 'local') return principal.thread ? { kind: 'thread', sessionId: principal.thread } : bareLocal(principal) ? { kind: 'app' } : { kind: 'owner' }
  return { kind: 'key', keyId: principal.keyId, owner: principal.audience === 'client' && allows(principal.caps, 'approve') }
}

/** A warm harness keeps the mark it was spawned with (`warm:<id>`) after a
 *  thread adopts it (drivers/codex.ts): its shells name that mark, read here
 *  as the adopting thread. */
const warmAdopted = new Map<string, string>()
export function noteWarmAdopted(warmId: string, sessionId: string): void {
  warmAdopted.set(`warm:${warmId}`, sessionId)
}

/** The thread a local socket's URL names (`?thread=<id>`, tc-local from a
 *  thread's shell; a warm mark read as the thread that adopted it), when it
 *  is a thread of this host; null otherwise. */
export function localThreadOf(url: string, known: (sessionId: string) => boolean): string | null {
  const q = url.indexOf('?')
  if (q < 0) return null
  const named = new URLSearchParams(url.slice(q + 1)).get('thread')
  const id = named?.startsWith('warm:') ? warmAdopted.get(named) : named
  return id && known(id) ? id : null
}
