import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { memoryAddressKey, seal, setAddressKey, unseal } from './addressKey'
import { ensureGuestTables, GuestStore, hashSecret } from './store'

/*
 * The host gives the owner a link's address again, every time (docs/agents/work-guests.md "A link"): the secret is
 * kept sealed with the host's address key, opened only for a live link, and never for a link whose blob was moved.
 */

const source = { at: 'lifeos', table: 'sheets', id: 'ksheet1' } as const
const make = (store: GuestStore) => store.create({ name: 'Ken Ito', source, title: 'Budget', role: 'edit', expiresAt: Date.now() + 86_400_000, bySession: null })
const fresh = (): DatabaseSync => {
  const db = new DatabaseSync(':memory:')
  ensureGuestTables(db)
  return db
}

afterEach(() => setAddressKey(null))

describe("a link's address kept for its owner", () => {
  it('opens again for a live link, and the row holds no secret in the clear', () => {
    const db = fresh()
    const store = new GuestStore(db, memoryAddressKey())
    const { link, secret } = make(store)
    expect(store.secret(link.id)).toBe(secret)
    expect(store.secret(link.id)).toBe(secret)
    const row = db.prepare('SELECT * FROM work_guest_links WHERE id = ?').get(link.id) as Record<string, unknown>
    expect(JSON.stringify(row)).not.toContain(secret)
    expect(row.secret_hash).toBe(hashSecret(secret))
  })

  it('is the new one after Replace address, and none once the link is revoked or ended', () => {
    const db = fresh()
    const store = new GuestStore(db, memoryAddressKey())
    const { link, secret } = make(store)
    const next = store.rekey(link.id)!
    expect(next).not.toBe(secret)
    expect(store.secret(link.id)).toBe(next)
    store.revoke(link.id)
    expect(store.secret(link.id)).toBeNull()
    const ended = make(store).link
    expect(store.secret(ended.id, Date.now() + 2 * 86_400_000)).toBeNull()
  })

  it('is none without the key: a database alone, another host key, or a host that kept no key', () => {
    const db = fresh()
    const { link } = make(new GuestStore(db, memoryAddressKey()))
    expect(new GuestStore(db, memoryAddressKey()).secret(link.id)).toBeNull()
    expect(new GuestStore(db, memoryAddressKey(null)).secret(link.id)).toBeNull()
    const none = make(new GuestStore(db, memoryAddressKey(null))).link
    expect((db.prepare('SELECT secret_sealed FROM work_guest_links WHERE id = ?').get(none.id) as { secret_sealed: unknown }).secret_sealed).toBeNull()
  })

  it("seals to the link's id: a blob copied to another row opens nothing", () => {
    const key = memoryAddressKey().get()!
    const blob = seal(key, 'link-a', 'secret')
    expect(unseal(key, 'link-a', blob)).toBe('secret')
    expect(unseal(key, 'link-b', blob)).toBeNull()
  })

  it("a store handed no key takes the host's, which a proof may set", () => {
    setAddressKey(memoryAddressKey())
    const store = new GuestStore(fresh())
    const { link, secret } = make(store)
    expect(store.secret(link.id)).toBe(secret)
  })
})
