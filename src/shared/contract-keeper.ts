import { z } from 'zod'

// The keeper (src/main/keeper.ts): Docket opens at login and comes back after a crash, per computer.

export interface KeeperState {
  /** Whether this computer can keep Docket running: the installed app on a Mac. Elsewhere the row is not drawn. */
  offered: boolean
  /** "Open at login and keep running". */
  on: boolean
}

export const KeeperRequestSchemas = [
  /** → KeeperState */
  z.object({ id: z.string(), method: z.literal('keeper.get'), params: z.object({}).optional() }),
  /** → KeeperState: the login agent written or taken away; a computer that cannot keep Docket running refuses. */
  z.object({ id: z.string(), method: z.literal('keeper.set'), params: z.object({ on: z.boolean() }) })
] as const
