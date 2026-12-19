import { z } from 'zod'
import { DRAIN_MAX_CEILING_MIN, DRAIN_MAX_WINDOW_S } from './updateDrain'

/**
 * The drain before an update's restart, as his settings and his press (docs/agents/linux-agent-host.md "The drain
 * before a restart"). Asked of the computer that drains (the box), on its page in the Computers place.
 */
export const DrainSettingsSchema = z.object({
  /** How long running turns get to reach a stopping point; 0: no drain, the update restarts at once. */
  windowMinutes: z.number().int(),
  /** How long a gate, a release, a landing or a publish may hold the restart. */
  ceilingMinutes: z.number().int(),
  /** This computer drains before its updates (the box): elsewhere the rows are not drawn. */
  applies: z.boolean()
})
export type DrainSettings = z.infer<typeof DrainSettingsSchema>

/** The most each may be: under box-update's own wait, so the line never promises past the restart. */
export const DRAIN_WINDOW_MAX_MIN = DRAIN_MAX_WINDOW_S / 60
export const DRAIN_CEILING_MAX_MIN = DRAIN_MAX_CEILING_MIN

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const DrainRequestSchemas = [
  /** → DrainSettings */
  request('drain.settings', z.object({}).optional()),
  /** → DrainSettings */
  request(
    'drain.settings.set',
    z.object({
      windowMinutes: z.number().int().min(0).max(DRAIN_WINDOW_MAX_MIN).optional(),
      ceilingMinutes: z.number().int().min(1).max(DRAIN_CEILING_MAX_MIN).optional()
    })
  ),
  /** → { ok: boolean }: his Restart now on a draining computer's line. The host says go at once: what has not
   *  reached a stopping point is cut, as every restart did before. ok false: no drain runs. */
  request('host.drainNow', z.object({}).optional())
] as const
