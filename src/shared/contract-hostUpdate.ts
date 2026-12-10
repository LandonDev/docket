import { z } from 'zod'

// Update without a click (plan one's D2, src/main/updateTrigger.ts): a computer's updater, on its own idle moment or on
// another of his computers' word. Each setter is a row of the manage table (manage.ts), judged on the box and again there.

export interface UpdatesIdleState {
  /** Whether this computer can update itself: the installed app. Elsewhere the row is not drawn. */
  offered: boolean
  /** "Update when idle": a waiting update installs once nothing has run for two minutes. */
  on: boolean
}

/**
 * `host.update`'s answer:
 * - `installing`: what waited is installing now; Docket restarts and its threads resume;
 * - `idle`: it installs at the next idle moment;
 * - `fetching`: the newest release downloads first, then installs as asked;
 * - `current`: nothing newer is out;
 * - `unavailable`: this build cannot update itself (a dev build, a headless host).
 */
export type HostUpdateOutcome = 'installing' | 'idle' | 'fetching' | 'current' | 'unavailable'

export const HostUpdateRequestSchemas = [
  /** → { outcome: HostUpdateOutcome }: install now, or at the next idle moment; a want (K3) is answered the same way. */
  z.object({ id: z.string(), method: z.literal('host.update'), params: z.object({ when: z.enum(['now', 'idle']) }) }),
  /** → { ok: true }: Docket starts again there; with an update waiting, that is its install. */
  z.object({ id: z.string(), method: z.literal('host.restart'), params: z.object({}).optional() }),
  /** → UpdatesIdleState */
  z.object({ id: z.string(), method: z.literal('updates.idle.get'), params: z.object({}).optional() }),
  /** → UpdatesIdleState; a computer that cannot update itself refuses. */
  z.object({ id: z.string(), method: z.literal('updates.idle.set'), params: z.object({ on: z.boolean() }) })
] as const
