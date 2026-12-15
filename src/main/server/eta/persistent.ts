import type { ThreadEta } from '@shared/contract-eta'

/** A renewable allowance sets no finish, even as an upper bound. Keep partial
 * task minutes (ratio), a plan, a held finish or a real wait. Otherwise the
 * board has no estimate yet and neither the parent nor the batch gets one. */
export function persistentEta(eta: ThreadEta, plannedOrWaiting: boolean): ThreadEta | null {
  if (!plannedOrWaiting && eta.basis.from === 'history' && eta.basis.ratio === undefined && !eta.basis.waits?.length && !eta.basis.agents) return null
  return { ...eta, basis: { ...eta.basis, persistent: true } }
}
