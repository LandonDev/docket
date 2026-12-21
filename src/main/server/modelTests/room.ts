import { isAccountProvider, type AccountProvider, type AccountsSnapshot } from '@shared/accounts'
import type { Seat, SeatRoom } from '@shared/modelTests'
import { modelMeter } from '@shared/usageMeter'

/**
 * A seat's room now, from the accounts the host reads (usageMeter.ts `modelMeter`): the most any account has left in
 * the tightest window that applies to the model, limited only when every account that reports is out. `opensAt` is
 * the host's word on when it comes back (accounts.ts `opensAt`). Nothing reported, or a provider the host keeps no
 * accounts for: room not known, never limited.
 */
export function seatRoomOf(snapshot: AccountsSnapshot, seat: Seat, opensAt: (provider: AccountProvider, model: string) => number | null, now = Date.now()): SeatRoom {
  const provider = seat.provider
  if (!isAccountProvider(provider)) return { left: null, limited: false, opensAt: null }
  const accounts = snapshot.providers[provider]
  const meters = (accounts?.profiles ?? []).map((p) => modelMeter(provider, accounts, p.name, seat.model, now)).filter((m) => m !== null)
  if (!meters.length) return { left: null, limited: false, opensAt: null }
  const left = Math.max(...meters.map((m) => m.share))
  const limited = meters.every((m) => m.limited)
  return { left, limited, opensAt: limited ? opensAt(provider, seat.model) : null }
}
