import { expect, it } from 'vitest'
import { noteShort, SHORT_KEY_LIFE_MS, SHORT_KEYS_SETTING, sweepShort, type ShortKeysAuth } from './shortKeys'

const book = () => {
  const rows = new Map<string, string | null>()
  return { getSetting: (k: string) => rows.get(k) ?? null, setSetting: (k: string, v: string | null) => void rows.set(k, v), rows }
}
const authOf = (consumed: Record<string, string>, open: string[]) => {
  const revoked: string[] = []
  const auth: ShortKeysAuth = { consumedBy: (id) => consumed[id] ?? null, pairingOpen: (id) => open.includes(id), revokeKey: (id) => (revoked.push(id), true) }
  return { auth, revoked }
}

it('ends a key a bare socket made after a day, and not before', () => {
  const store = book()
  noteShort(store, { key: 'k1' }, 0)
  const { auth, revoked } = authOf({}, [])
  expect(sweepShort(store, auth, SHORT_KEY_LIFE_MS - 1)).toEqual([])
  expect(sweepShort(store, auth, SHORT_KEY_LIFE_MS)).toEqual(['k1'])
  expect(revoked).toEqual(['k1'])
  expect(store.rows.get(SHORT_KEYS_SETTING)).toBeNull()
})

it('follows a pairing to the key it became, and drops one that ended unredeemed', () => {
  const store = book()
  noteShort(store, { pairing: 'p1' }, 0)
  noteShort(store, { pairing: 'p2' }, 0)
  noteShort(store, { pairing: 'p3' }, 0)
  // p1 redeemed as k9; p2 still open; p3 gone unredeemed.
  const first = authOf({ p1: 'k9' }, ['p2'])
  expect(sweepShort(store, first.auth, 1000)).toEqual([])
  expect(JSON.parse(store.rows.get(SHORT_KEYS_SETTING)!)).toEqual([{ key: 'k9', until: SHORT_KEY_LIFE_MS }, { pairing: 'p2', until: SHORT_KEY_LIFE_MS }])
  const later = authOf({}, [])
  expect(sweepShort(store, later.auth, SHORT_KEY_LIFE_MS)).toEqual(['k9'])
  expect(store.rows.get(SHORT_KEYS_SETTING)).toBeNull()
})

it('waits for a claim in flight', () => {
  const store = book()
  noteShort(store, { pairing: 'p1' }, 0)
  expect(sweepShort(store, authOf({ p1: 'claim:ab' }, []).auth, SHORT_KEY_LIFE_MS)).toEqual([])
  expect(JSON.parse(store.rows.get(SHORT_KEYS_SETTING)!)).toEqual([{ pairing: 'p1', until: SHORT_KEY_LIFE_MS }])
})
