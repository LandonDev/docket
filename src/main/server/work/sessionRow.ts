import type { SessionMeta } from '@shared/events'
import type { SessionRegistry } from '../sessions'

/**
 * A thread's row undecorated, for a read of its parent, scope or workspace (sessions.ts `rowOf`): a Work root's
 * decoration reads the Outbox, so a lookup made inside an Outbox read never goes through `get`. A test's registry
 * that has only `get` is read through it.
 */
export function rowOf(registry: Pick<SessionRegistry, 'get'> & Partial<Pick<SessionRegistry, 'rowOf'>>, sessionId: string): SessionMeta | null {
  return registry.rowOf ? registry.rowOf(sessionId) : registry.get(sessionId)
}
