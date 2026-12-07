import type { Store } from './db'

/**
 * His timezone, as the host knows it (docs/agents/etas.md "His timezone"):
 * the one his desktop last reported with `session.focus` (an IANA name,
 * kept as one setting), since this host's own clock may run elsewhere (the
 * box is on Eastern, he lives on Central). Text the host writes for an
 * agent or a notice says a time in this zone; a window formats its own.
 */
export const ZONE_KEY = 'owner.zone'

const known = new Set<string>()

export function knownZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !zone || zone.length > 64) return false
  if (known.has(zone)) return true
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    known.add(zone)
    return true
  } catch {
    return false
  }
}

const hostZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

/** The zone his desktop last reported; this host's own until one has. */
export function hisZone(store: Pick<Store, 'getSetting'>): string {
  const kept = store.getSetting(ZONE_KEY)
  return knownZone(kept) ? kept : hostZone()
}

/** His desktop says its zone; true when it changed what is kept. A name the runtime does not know is ignored. */
export function sayZone(store: Pick<Store, 'getSetting' | 'setSetting'>, zone: unknown): boolean {
  if (!knownZone(zone) || store.getSetting(ZONE_KEY) === zone) return false
  store.setSetting(ZONE_KEY, zone)
  return true
}
