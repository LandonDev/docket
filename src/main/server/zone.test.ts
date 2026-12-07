import { describe, expect, it } from 'vitest'
import { hisZone, knownZone, sayZone, ZONE_KEY } from './zone'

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
})
