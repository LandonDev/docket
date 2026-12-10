import { z } from 'zod'

// Ready for work (src/shared/readiness.ts): what a computer has and lacks to run threads with nobody at it.

export const ReadinessRequestSchemas = [
  /** → Readiness: the computer's rows, read now (a read younger than a few seconds answers again). */
  z.object({ id: z.string(), method: z.literal('host.readiness'), params: z.object({}).optional() })
] as const
