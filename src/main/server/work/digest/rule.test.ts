import { describe, expect, it } from 'vitest'
import { decide, groupsByKind, groupsListed, KEEP_MS, retold } from './rule'

/** The whole rule as a table: a level, a clock, and whether he hears now or in the digest. */

const NEXT = Date.parse('2026-11-24T08:00:00-05:00')
const HOUR = 3_600_000

describe('decide', () => {
  it.each([
    // level, by (relative to the next digest), verdict
    ['clock', undefined, 'wait'],
    ['clock', -12 * HOUR, 'now'],
    ['clock', -1, 'now'],
    ['clock', 0, 'now'],
    ['clock', KEEP_MS - 1, 'now'],
    ['clock', KEEP_MS, 'wait'],
    ['clock', 3 * 24 * HOUR, 'wait'],
    ['now', undefined, 'now'],
    ['now', 3 * 24 * HOUR, 'now'],
    ['digest', undefined, 'wait'],
    ['digest', -12 * HOUR, 'wait']
  ] as const)('at level %s with a clock %s from the next digest: %s', (level, off, verdict) => {
    expect(decide({ by: off === undefined ? undefined : NEXT + off }, level, NEXT)).toBe(verdict)
  })
})

describe('a replaced key', () => {
  it('is told again only when its clock moved earlier', () => {
    expect(retold({ by: 2000 }, { by: 1000 })).toBe(true)
    expect(retold({ by: 1000 }, { by: 1000 })).toBe(false)
    expect(retold({ by: 1000 }, { by: 2000 })).toBe(false)
    expect(retold({ by: 1000 }, {})).toBe(false)
    expect(retold({}, { by: 1000 })).toBe(true)
    expect(retold({}, {})).toBe(false)
  })
})

describe('the kinds', () => {
  it('reads a kind from whichever module lists it, the first one winning, and lists the groups in order', () => {
    const modules = [{ tells: [{ kind: 'clashes.new', group: 'clashes' as const, name: 'A clash' }] }, { tells: [{ kind: 'clashes.new', group: 'system' as const, name: 'again' }, { kind: 'outbox.held', group: 'held' as const, name: 'Held' }] }, {}]
    expect(groupsByKind(modules).get('clashes.new')).toBe('clashes')
    expect(groupsByKind(modules).get('nobody.listed')).toBeUndefined()
    expect(groupsListed(modules)).toEqual(['held', 'clashes'])
  })
})
