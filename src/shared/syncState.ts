/**
 * A sync record's states and which says more, apart from syncStatus.ts's schemas so the window's first paint
 * (hostState.ts) reads them without zod.
 */
export const SYNC_STATES = ['in-step', 'behind', 'syncing', 'conflict', 'failed', 'off', 'offline', 'not-allowed'] as const
export type SyncState = (typeof SYNC_STATES)[number]

/** Worst first: off, then a refusal or a failure, down to in step. */
const WORST_FIRST: readonly SyncState[] = ['off', 'not-allowed', 'failed', 'conflict', 'offline', 'behind', 'syncing', 'in-step']
export const syncRank = (s: SyncState): number => WORST_FIRST.indexOf(s)

const isState = (s: unknown): s is SyncState => typeof s === 'string' && (SYNC_STATES as readonly string[]).includes(s)

/**
 * A computer's sync in one state, from the `sync` part of its own facts: the worst of the records it keeps of itself
 * that are on, else `off` when every one is off; undefined with none. A computer's facts may also carry records of
 * others (the giver's of a given computer's accounts); those are the box's to fold (`syncAnswer`).
 */
export function ownSyncState(envId: string, part: unknown): SyncState | undefined {
  const records = (part as { records?: unknown } | undefined)?.records
  if (!Array.isArray(records)) return undefined
  const states = records.flatMap((r: { host?: unknown; state?: unknown }) => (r?.host === envId && isState(r.state) ? [r.state] : []))
  if (states.length === 0) return undefined
  const on = states.filter((s) => s !== 'off')
  if (on.length === 0) return 'off'
  return on.reduce((a, b) => (syncRank(b) < syncRank(a) ? b : a))
}
