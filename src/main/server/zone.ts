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

/**
 * The zone his desktop last reported; this host's own until one has. Kept in the database, so a restart forgets
 * nothing. `other` is another place the host has heard his desktop's zone (Work's digest keeps one, `workDeskZone`):
 * read when `session.focus` has not said it yet, as on a host deployed while he was away, or a desktop whose
 * build is from before it sent one.
 */
export function hisZone(store: Pick<Store, 'getSetting'>, other?: () => string | null): string {
  const kept = store.getSetting(ZONE_KEY)
  if (knownZone(kept)) return kept
  const heard = other?.() ?? null
  return knownZone(heard) ? heard : hostZone()
}

/** The zone his desktop told Work's digest (`work.digest.here`, kept in `work_digest_settings`); null where Work never heard one. */
export function workDeskZone(db: { prepare(sql: string): { get(...args: unknown[]): unknown } }): string | null {
  try {
    const row = db.prepare(`SELECT value FROM work_digest_settings WHERE key = 'zone'`).get() as { value?: unknown } | undefined
    return typeof row?.value === 'string' ? row.value : null
  } catch {
    // The table is Work's: a host that never opened Work has none.
    return null
  }
}

/** His desktop says its zone; true when it changed what is kept. A name the runtime does not know is ignored. */
export function sayZone(store: Pick<Store, 'getSetting' | 'setSetting'>, zone: unknown): boolean {
  if (!knownZone(zone) || store.getSetting(ZONE_KEY) === zone) return false
  store.setSetting(ZONE_KEY, zone)
  return true
}
