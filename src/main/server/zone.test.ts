import { describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { hisZone, knownZone, saidZone, sayZone, workDeskZone, zoneLine, ZONE_KEY } from './zone'

function store(): { getSetting(key: string): string | null; setSetting(key: string, value: string | null): void; map: Map<string, string> } {
  const map = new Map<string, string>()
  return { map, getSetting: (key) => map.get(key) ?? null, setSetting: (key, value) => void (value === null ? map.delete(key) : map.set(key, value)) }
}

describe('his timezone', () => {
  it('is this host own until his desktop has said one', () => {
    expect(hisZone(store())).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
  })

  it('is the one his desktop last said', () => {
    const s = store()
    expect(sayZone(s, 'America/Chicago')).toBe(true)
    expect(hisZone(s)).toBe('America/Chicago')
    expect(sayZone(s, 'America/Chicago')).toBe(false)
    expect(sayZone(s, 'Europe/London')).toBe(true)
    expect(hisZone(s)).toBe('Europe/London')
    expect(s.map.get(ZONE_KEY)).toBe('Europe/London')
  })

  it('ignores a name the runtime does not know', () => {
    const s = store()
    sayZone(s, 'America/Chicago')
    for (const bad of ['Mars/Olympus', '', 42, null, 'x'.repeat(80)]) expect(sayZone(s, bad)).toBe(false)
    expect(hisZone(s)).toBe('America/Chicago')
    expect(knownZone('America/Chicago')).toBe(true)
    expect(knownZone('Central')).toBe(false)
  })

  it('reads the zone his desktop told Work when session.focus has not said one yet, and prefers the one it has', () => {
    const db = new DatabaseSync(':memory:')
    // A host that never opened Work has no such table.
    expect(workDeskZone(db)).toBeNull()
    db.exec(`CREATE TABLE work_digest_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO work_digest_settings VALUES ('zone', 'America/Chicago')`)
    expect(workDeskZone(db)).toBe('America/Chicago')
    const s = store()
    // Deployed while he was away: nothing heard on session.focus, so Work's is his.
    expect(hisZone(s, () => workDeskZone(db))).toBe('America/Chicago')
    sayZone(s, 'Europe/London')
    expect(hisZone(s, () => workDeskZone(db))).toBe('Europe/London')
    // A name the runtime does not know is no zone.
    expect(hisZone(store(), () => 'Mars/Olympus')).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
  })

  it('is null, not this host own, to who asks what was said: nothing kept or heard, then heard, then kept', () => {
    const s = store()
    expect(saidZone(s)).toBeNull()
    expect(saidZone(s, () => null)).toBeNull()
    expect(saidZone(s, () => 'Mars/Olympus')).toBeNull()
    expect(saidZone(s, () => 'Asia/Tokyo')).toBe('Asia/Tokyo')
    sayZone(s, 'Europe/Lisbon')
    expect(saidZone(s, () => 'Asia/Tokyo')).toBe('Europe/Lisbon')
  })

  it('is told to a thread with this computer own beside it where the two differ, and not at all where none was said', () => {
    const now = Date.parse('2026-12-25T12:00:00Z')
    expect(zoneLine('Europe/Lisbon', 'Asia/Tokyo', now)).toBe(
      "The person's clock is Western European (Europe/Lisbon); this computer's is Japan Standard Time (Asia/Tokyo), not theirs. Tell them every time on their own clock, as 8:30 PM."
    )
    const same = "The person's clock is Japan Standard Time (Asia/Tokyo). Tell them every time on their own clock, as 8:30 PM."
    expect(zoneLine('Asia/Tokyo', 'Asia/Tokyo', now)).toBe(same)
    // Two places on one clock are one clock.
    expect(zoneLine('Europe/Paris', 'Europe/Berlin', now)).not.toContain('this computer')
    expect(zoneLine(null, 'Asia/Tokyo', now)).toBe('')
  })
})
