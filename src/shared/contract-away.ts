import { AwayHistoryRequest } from './contract-awayHistory'
import { z } from 'zod'
import { AwayKeySchema, AwayStateSchema, type AwayDecided, type AwayState } from './away'

// Away from computer (src/shared/away.ts, src/main/server/away.ts): the
// switch, its tally, and the peer leg remote/awaySync.ts speaks.

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const AwayRequestSchemas = [
  AwayHistoryRequest,
  /**
   * → { state, decided }. With `places`, `places` as well: each workspace of this host the caller may name, with
   * the key its threads read now (a repo linked to a job answers the job's) and the name of the workspace that
   * key names. A window that cannot read the links itself asks this before it sets `space`, and says that name.
   */
  z.object({ id: z.string(), method: z.literal('away.get'), params: z.object({ places: z.literal(true).optional() }).optional() }),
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
  /** True while this host refuses a press on one workspace (a host it sends to runs the older build): a window offers none. */
  spacesHeld?: boolean
}

/** One workspace of a host as Away names it: the key its threads read now, and the name of the workspace that key names. */
export interface AwayPlaceRow {
  workspaceId: string
  key: string
  name: string
}

/** The answer to an `away.get` that asked for `places`: the snapshot and this host's workspaces. A host one release behind answers none. */
export interface AwayPlaceAnswer extends AwaySnapshot {
  places?: AwayPlaceRow[]
}

/** To every client socket on each change of the state or the tally. */
export type AwayPush = { push: 'away' } & AwaySnapshot
