import { AwayHistoryRequest } from './contract-awayHistory'
import { z } from 'zod'
import { AwayKeySchema, AwayStateSchema, type AwayDecided, type AwayState } from './away'

// Away from computer (src/shared/away.ts, src/main/server/away.ts): the
// switch, its tally, and the peer leg remote/awaySync.ts speaks.

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const AwayRequestSchemas = [
  AwayHistoryRequest,
  /** → { state, decided } */
  z.object({ id: z.string(), method: z.literal('away.get'), params: z.object({}).optional() }),
  /**
   * → { state }: the person's flip, stamped here. `space` sets one
   * workspace's switch by its key. `enabled` sets every workspace: the
   * "all workspaces" press, and a window or phone that knows one switch.
   * `code` and `work` (a client one release behind) each set every
   * workspace of their kind: repos and Chats, or jobs and Work's chats.
   */
  request(
    'away.set',
    z.object({
      enabled: z.boolean().optional(),
      code: z.boolean().optional(),
      work: z.boolean().optional(),
      space: z.object({ key: AwayKeySchema, on: z.boolean() }).optional()
    })
  ),
  /** → { state, applied }: a peer's state, each record taken only when newer. */
  request('away.apply', z.object({ state: AwayStateSchema }))
] as const

export interface AwaySnapshot {
  state: AwayState
  decided: AwayDecided
}

/** To every client socket on each change of the state or the tally. */
export type AwayPush = { push: 'away' } & AwaySnapshot
