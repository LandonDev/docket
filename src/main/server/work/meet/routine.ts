import type { Trigger } from '@shared/work/triggers'
import type { WorkCtx } from '../modules'
import { MEET_UNATTENDED_WITHHELD } from './withhold'

/**
 * Meet's say on saving a routine (docs/agents/work-meet.md "Routines"), msforms' rule: a routine started by a
 * booking or a complete poll in a withheld sector (Purdue) takes only a job that starts no thread. Null when it may
 * be saved.
 */

/** LifeOS's meet events a routine can start on (LIFEOS_TRIGGER_KINDS). */
export const MEET_TRIGGER_KINDS: readonly string[] = ['meet.booking.made', 'meet.poll.complete']

export const MEET_WITHHELD_ROUTINE =
  "A routine on Purdue's bookings or polls cannot start a thread: what people answered goes to no AI tool without the owner's press. Give it a job that starts no thread, or make it in another job."

export function meetRoutineRefusal(ctx: Pick<WorkCtx, 'db'>, ask: { workspaceId: string; trigger: Trigger; job: string | null }): string | null {
  // A job runs with no thread and no model.
  if (ask.trigger.on !== 'lifeos' || ask.job) return null
  if (!ask.trigger.kinds.some((k) => MEET_TRIGGER_KINDS.includes(k))) return null
  const row = ctx.db.prepare("SELECT sector FROM workspaces WHERE id = ? AND kind = 'work'").get(ask.workspaceId) as { sector?: string | null } | undefined
  return row?.sector && MEET_UNATTENDED_WITHHELD.includes(row.sector) ? MEET_WITHHELD_ROUTINE : null
}
