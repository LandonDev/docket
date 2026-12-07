import type { SessionMeta } from '@shared/events'
import type { SessionRegistry } from './sessions'

/**
 * Whether a thread's settle ended a completed turn: done, or idle after a
 * completed turn with no failure on the row, no person's Stop behind it and
 * no subagent still working under it, from a turn the app did not wake
 * (quietWakes.ts: a child talking to itself after a report or a wake-up is no
 * work done). A host that runs a batch thread for another says so on its
 * settle report (`completedTurn`, remote/crossHostThreads.ts).
 *
 * Until 2026-12-07 a batch child's completed turn marked its master unread
 * (`watchMasterNews`). It no longer does: the master is his one account of
 * its batch, so what reads as news is the master's own update (sessions.ts,
 * the notes listener) and a thing only he can do, never a thread's routine
 * turn (docs/agents/read-and-unread.md "A master's batch").
 */

type Registry = Pick<SessionRegistry, 'hasCompletedTurn' | 'lastTurnStopped' | 'turnStartedBy'>

export function completedTurn(registry: Registry, s: SessionMeta): boolean {
  // A turn the app woke (a report, a wake-up) is the child talking to itself, not work done.
  if (registry.turnStartedBy(s.id) === 'app') return false
  if (s.status === 'done') return true
  if (s.status !== 'idle' || s.failure) return false
  if ((s.background?.agents.length ?? 0) > 0) return false
  return registry.hasCompletedTurn(s.id) && !registry.lastTurnStopped(s.id)
}
