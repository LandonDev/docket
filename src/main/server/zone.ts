import { zoneName } from '@shared/work/clock'
import type { Store } from './db'

/**
 * His timezone, as the host knows it (docs/agents/etas.md "His timezone"):
 * the one his desktop last reported with `session.focus` (an IANA name,
 * kept as one setting), since this host's own clock may run elsewhere, as
 * where the host is a rented server. Text the host writes for an agent or a
 * notice says a time in this zone; a window formats its own.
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
 * The zone his desktop last reported; null until one has. Kept in the database, so a restart forgets
 * nothing. `other` is another place the host has heard his desktop's zone (Work's digest keeps one, `workDeskZone`):
 * read when `session.focus` has not said it yet, as on a host deployed while he was away, or a desktop whose
 * build is from before it sent one.
 */
export function saidZone(store: Pick<Store, 'getSetting'>, other?: () => string | null): string | null {
  const kept = store.getSetting(ZONE_KEY)
  if (knownZone(kept)) return kept
  const heard = other?.() ?? null
  return knownZone(heard) ? heard : null
}

/** The same, with this host's own zone where none was said: for a time that must be written in some zone. */
export const hisZone = (store: Pick<Store, 'getSetting'>, other?: () => string | null): string => saidZone(store, other) ?? hostZone()

/**
 * The line a thread that talks to him reads on whose hour to say (orchestration.ts `zoneLineFor`): a thread that ran
 * `date` told him this computer's hour. '' where no zone was said: this host's own would be a guess told as a fact.
 * Two zones of one name ("Eastern") are one clock.
 */
export function zoneLine(zone: string | null, host = hostZone(), now = Date.now()): string {
  if (!zone) return ''
  const named = (z: string): string => `${zoneName(z, now)} (${z})`
  const here = zoneName(zone, now) === zoneName(host, now) ? '' : `; this computer's is ${named(host)}, not theirs`
  return `The person's clock is ${named(zone)}${here}. Tell them every time on their own clock, as 8:30 PM.`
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
