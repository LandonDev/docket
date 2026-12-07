import { describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { hisZone, knownZone, sayZone, workDeskZone, ZONE_KEY } from './zone'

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

  it('keeps the zone across a restart: it is one row of the database', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { tmpdir } = await import('node:os')
    const { openDb, Store } = await import('./db')
    const dir = mkdtempSync(join(tmpdir(), 'tc-zone-'))
    try {
      const first = openDb(join(dir, 'a.db'))
      sayZone(new Store(first), 'America/Chicago')
      first.close()
      const again = openDb(join(dir, 'a.db'))
      expect(hisZone(new Store(again))).toBe('America/Chicago')
      again.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
