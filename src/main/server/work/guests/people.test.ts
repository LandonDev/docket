import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { GuestGate } from '@shared/work/guestAccess'
import type { ProvenVisitor } from '@shared/work/guestProof'
import { memoryAddressKey } from './addressKey'
import { admit, askerOf, GUEST_PASS_MS, PURDUE_PASS_MS } from './people'
import { ensureGuestTables, guestNameOf, GuestStore, hashSecret } from './store'

/*
 * A person under a gated link (docs/agents/work-guests.md "A person under a link"): the rows main keeps, and the one
 * door every proof ends at.
 */

const DAY = 86_400_000
const source = { at: 'lifeos', table: 'docs', id: 'kdoc1' } as const
const purdue: GuestGate = { kind: 'domain', domains: ['purdue.edu'] }
const fresh = (): { db: DatabaseSync; store: GuestStore } => {
  const db = new DatabaseSync(':memory:')
  ensureGuestTables(db)
  return { db, store: new GuestStore(db, memoryAddressKey()) }
}
const make = (store: GuestStore, access: GuestGate | null = purdue, expiresAt = Date.now() + 90 * DAY) => store.create({ name: 'The class', source, title: 'Notes', role: 'edit', expiresAt, bySession: null, access }).link
const by = (email: string, name?: string): ProvenVisitor => ({ email, name, via: 'code', issuer: { iss: 'docket:code', sub: email } })
const owner = 'Landon Hale'

describe('the rule on a link', () => {
  it('is kept with the row, and a link made before has none', () => {
    const { db, store } = fresh()
    expect(make(store).access).toEqual(purdue)
    expect(make(store, null).access).toBeNull()
    // A database from before the rule gains the columns and reads its old rows as "anyone".
    const old = new DatabaseSync(':memory:')
    old.exec(`CREATE TABLE work_guest_links (id TEXT PRIMARY KEY, secret_hash TEXT NOT NULL, name TEXT NOT NULL, source TEXT NOT NULL, title TEXT NOT NULL, role TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER, by_session TEXT)`)
    old.prepare('INSERT INTO work_guest_links VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)').run('old1', 'h', 'Ken', JSON.stringify(source), 'Notes', 'view', 1, Date.now() + DAY)
    ensureGuestTables(old)
    ensureGuestTables(old)
    expect(new GuestStore(old).get('old1')).toMatchObject({ access: null, coveredAt: null })
    expect(db.prepare('SELECT COUNT(*) AS n FROM work_guest_people').get()).toEqual({ n: 0 })
  })

  it('changes on a live link only', () => {
    const { store } = fresh()
    const link = make(store)
    expect(store.setAccess(link.id, { kind: 'emails', emails: ['ken@acme.com'] })).toBe(true)
    expect(store.get(link.id)!.access).toEqual({ kind: 'emails', emails: ['ken@acme.com'] })
    expect(store.setAccess(link.id, null)).toBe(true)
    expect(store.get(link.id)!.access).toBeNull()
    store.revoke(link.id)
    expect(store.setAccess(link.id, purdue)).toBe(false)
  })

  it('keeps the first press that covers its code mails', () => {
    const { store } = fresh()
    const link = make(store)
    expect(link.coveredAt).toBeNull()
    store.cover(link.id, 1000)
    store.cover(link.id, 2000)
    expect(store.get(link.id)!.coveredAt).toBe(1000)
  })
})

describe('admit', () => {
  it('makes a person and a pass for a proven address that fits', () => {
    const { db, store } = fresh()
    const link = make(store)
    const got = admit(store, link, by('Pete@Purdue.edu'), { typedName: ' Purdue  Pete ', owner })
    if (!got.ok) throw new Error(got.why)
    expect(got.person).toMatchObject({ linkId: link.id, email: 'pete@purdue.edu', key: 'pete@purdue.edu', name: 'Purdue Pete', via: 'code', removedAt: null })
    expect(got.person.id).toMatch(/^[A-Za-z0-9_-]{12}$/)
    // The pass is kept as its hash alone.
    const row = db.prepare('SELECT * FROM work_guest_sessions').get() as Record<string, unknown>
    expect(row.key_hash).toBe(hashSecret(got.pass))
    expect(JSON.stringify(row)).not.toContain(got.pass)
    expect(store.session(link.id, got.pass)).toMatchObject({ linkId: link.id, personId: got.person.id })
    expect(guestNameOf(db, `guest:${link.id}.${got.person.id}`)).toBe('Purdue Pete')
    expect(guestNameOf(db, `guest:${link.id}`)).toBe('The class')
    expect(guestNameOf(db, `guest:${link.id}.nobody`)).toBeNull()
  })

  it('refuses an address the rule does not fit, and any proof on a link with no rule', () => {
    const { store } = fresh()
    const link = make(store)
    for (const email of ['pete@mail.purdue.edu', 'pete@purdue.edu.evil.com', 'pete@purduе.edu', 'not an address']) expect(admit(store, link, by(email, 'Pete'), { owner })).toEqual({ ok: false, why: 'rule' })
    expect(admit(store, make(store, null), by('pete@purdue.edu', 'Pete'), { owner })).toEqual({ ok: false, why: 'gone' })
    const ended = make(store)
    store.revoke(ended.id)
    expect(admit(store, store.get(ended.id)!, by('pete@purdue.edu', 'Pete'), { owner })).toEqual({ ok: false, why: 'gone' })
    expect(store.people(link.id)).toEqual([])
  })

  it('one mailbox is one person: a plus-address, a second device and a later proof find the same row and name', () => {
    const { db, store } = fresh()
    const link = make(store)
    const first = admit(store, link, by('pete@purdue.edu'), { typedName: 'Pete', owner })
    const second = admit(store, link, { ...by('pete+phone@purdue.edu'), via: 'google', issuer: { iss: 'https://accounts.google.com', sub: 'g1' } }, { typedName: 'Someone Else', owner })
    if (!first.ok || !second.ok) throw new Error('refused')
    expect(second.person.id).toBe(first.person.id)
    expect(second.person).toMatchObject({ name: 'Pete', via: 'google', email: 'pete+phone@purdue.edu', key: 'pete@purdue.edu' })
    expect(second.pass).not.toBe(first.pass)
    expect(store.seats(link.id)).toBe(1)
    expect(db.prepare('SELECT COUNT(*) AS n FROM work_guest_sessions WHERE ended_at IS NULL').get()).toEqual({ n: 2 })
  })

  it('the 51st person is refused', () => {
    const { store } = fresh()
    const link = make(store)
    for (let i = 0; i < 50; i++) expect(admit(store, link, by(`p${i}@purdue.edu`, `Person ${i}`), { owner }).ok).toBe(true)
    expect(admit(store, link, by('late@purdue.edu', 'Late'), { owner })).toEqual({ ok: false, why: 'full' })
    // Plus-addresses of a mailbox already in take no seat and are let in.
    expect(admit(store, link, by('p3+again@purdue.edu'), { owner }).ok).toBe(true)
    expect(store.seats(link.id)).toBe(50)
    // A seat he frees can be taken.
    store.removePerson(link.id, store.personByKey(link.id, 'p0@purdue.edu')!.id, 'him', Date.now())
    expect(admit(store, link, by('late@purdue.edu', 'Late'), { owner }).ok).toBe(true)
  })

  it('a typed name cannot be the owner’s or another person’s here, and a first proof needs one', () => {
    const { store } = fresh()
    const link = make(store)
    expect(admit(store, link, by('pete@purdue.edu'), { typedName: '  landon   HALE ', owner })).toEqual({ ok: false, why: 'name' })
    expect(admit(store, link, by('pete@purdue.edu'), { typedName: '   ', owner })).toEqual({ ok: false, why: 'noname' })
    expect(admit(store, link, by('pete@purdue.edu'), { typedName: 'Pete', owner }).ok).toBe(true)
    expect(admit(store, link, by('ana@purdue.edu'), { typedName: 'PETE', owner })).toEqual({ ok: false, why: 'name' })
    // The same name on another link is another matter.
    expect(admit(store, make(store), by('ana@purdue.edu'), { typedName: 'Pete', owner }).ok).toBe(true)
    expect(store.seats(link.id)).toBe(1)
  })

  it('a pass ends with the link, 30 days from the proof at most, and does not slide', () => {
    const { store } = fresh()
    const now = Date.now()
    const long = admit(store, make(store), by('pete@purdue.edu', 'Pete'), { owner, now })
    const short = make(store, purdue, now + 3 * DAY)
    const brief = admit(store, short, by('pete@purdue.edu', 'Pete'), { owner, now })
    if (!long.ok || !brief.ok) throw new Error('refused')
    expect(store.session(long.person.linkId, long.pass, now + GUEST_PASS_MS - 1000)).not.toBeNull()
    store.touch(store.session(long.person.linkId, long.pass, now + 29 * DAY)!, now + 29 * DAY)
    expect(store.session(long.person.linkId, long.pass, now + GUEST_PASS_MS + 1000)).toBeNull()
    expect(store.session(short.id, brief.pass, now + 3 * DAY - 1000)).not.toBeNull()
    expect(store.session(short.id, brief.pass, now + 3 * DAY + 1000)).toBeNull()
  })

  it("a Purdue job's link holds a proof a week, never past the link's end", () => {
    const { store } = fresh()
    const now = Date.now()
    const week = admit(store, make(store), by('pete@purdue.edu', 'Pete'), { owner, now, passMs: PURDUE_PASS_MS })
    const short = make(store, purdue, now + 3 * DAY)
    const brief = admit(store, short, by('pete@purdue.edu', 'Pete'), { owner, now, passMs: PURDUE_PASS_MS })
    if (!week.ok || !brief.ok) throw new Error('refused')
    expect(PURDUE_PASS_MS).toBe(7 * DAY)
    expect(store.session(week.person.linkId, week.pass, now + 7 * DAY - 1000)).not.toBeNull()
    expect(store.session(week.person.linkId, week.pass, now + 7 * DAY + 1000)).toBeNull()
    expect(store.session(short.id, brief.pass, now + 3 * DAY + 1000)).toBeNull()
  })
})

describe('a pass', () => {
  it('opens only its own link', () => {
    const { store } = fresh()
    const [a, b] = [make(store), make(store)]
    const got = admit(store, a, by('pete@purdue.edu', 'Pete'), { owner })
    if (!got.ok) throw new Error(got.why)
    expect(store.session(a.id, got.pass)).not.toBeNull()
    expect(store.session(b.id, got.pass)).toBeNull()
    expect(store.session(a.id, 'x'.repeat(43))).toBeNull()
    expect(store.session(a.id, '')).toBeNull()
  })
})

describe('removing a person', () => {
  it('ends their proofs, blocks the mailbox until Allow again, and leaves the others be', () => {
    const { store } = fresh()
    const link = make(store)
    const pete = admit(store, link, by('pete@purdue.edu', 'Pete'), { owner })
    const ana = admit(store, link, by('ana@purdue.edu', 'Ana'), { owner })
    if (!pete.ok || !ana.ok) throw new Error('refused')
    const cut = Date.now() + 1000
    expect(store.removePerson(link.id, pete.person.id, 'him', cut)).toBe(true)
    expect(store.removePerson(link.id, pete.person.id, 'him', cut)).toBe(false)
    expect(store.session(link.id, pete.pass)).toBeNull()
    expect(store.session(link.id, ana.pass)).not.toBeNull()
    expect(store.person(link.id, pete.person.id)).toMatchObject({ removedWhy: 'him', cutAt: cut })
    expect(store.cuts(link.id, Date.now() - 1000)).toEqual({ [pete.person.id]: cut })
    expect(store.cuts(link.id, cut)).toEqual({})
    expect(admit(store, link, by('pete+other@purdue.edu', 'Pete'), { owner })).toEqual({ ok: false, why: 'removed' })
    // Allow again: they may prove again, as the same person; the old pass stays ended and the cut stays.
    expect(store.allowPerson(link.id, pete.person.id)).toBe(true)
    expect(store.session(link.id, pete.pass)).toBeNull()
    const back = admit(store, link, by('pete@purdue.edu', 'Peter'), { owner })
    if (!back.ok) throw new Error(back.why)
    expect(back.person).toMatchObject({ id: pete.person.id, name: 'Pete', removedAt: null, cutAt: cut })
    // A person of another link is not this link's to remove.
    expect(store.removePerson(make(store).id, ana.person.id, 'him', cut)).toBe(false)
    expect(store.session(link.id, ana.pass)).not.toBeNull()
  })

  it('a person a tightened rule left out comes back when the rule fits them again', () => {
    const { store } = fresh()
    const link = make(store)
    const pete = admit(store, link, by('pete@purdue.edu', 'Pete'), { owner })
    if (!pete.ok) throw new Error(pete.why)
    store.removePerson(link.id, pete.person.id, 'rule', Date.now())
    const back = admit(store, link, by('pete@purdue.edu'), { owner })
    if (!back.ok) throw new Error(back.why)
    expect(back.person).toMatchObject({ id: pete.person.id, removedAt: null, removedWhy: null })
  })

  it('ends every proof of a link at once, and people go with their link’s row', () => {
    const { db, store } = fresh()
    const link = make(store)
    const other = make(store)
    const pete = admit(store, link, by('pete@purdue.edu', 'Pete'), { owner })
    const ana = admit(store, other, by('ana@purdue.edu', 'Ana'), { owner })
    if (!pete.ok || !ana.ok) throw new Error('refused')
    store.endSessions({ linkId: link.id }, 'rekey')
    expect(store.session(link.id, pete.pass)).toBeNull()
    expect(store.session(other.id, ana.pass)).not.toBeNull()
    expect(store.people(link.id)).toHaveLength(1)
    store.forget(link.id)
    expect(store.people(link.id)).toEqual([])
    expect(db.prepare('SELECT COUNT(*) AS n FROM work_guest_sessions WHERE link_id = ?').get(link.id)).toEqual({ n: 0 })
    expect(store.people(other.id)).toHaveLength(1)
  })
})

describe('whom an ask of the service speaks for', () => {
  it('is one of a gated link’s standing people, or a plain link’s one guest, and nobody else', () => {
    const { store } = fresh()
    const link = make(store)
    const plain = make(store, null)
    const pete = admit(store, link, by('pete@purdue.edu', 'Pete'), { owner })
    if (!pete.ok) throw new Error(pete.why)
    expect(askerOf(store, link, pete.person.id)).toEqual({ principal: `guest:${link.id}.${pete.person.id}`, name: 'Pete' })
    expect(askerOf(store, plain, undefined)).toEqual({ principal: `guest:${plain.id}`, name: 'The class' })
    // No person speaks under a plain link; nobody speaks under a gated one without being its person.
    expect(() => askerOf(store, plain, pete.person.id)).toThrow('gone')
    expect(() => askerOf(store, link, undefined)).toThrow('gone')
    expect(() => askerOf(store, link, 'nobody')).toThrow('gone')
    const other = make(store)
    expect(() => askerOf(store, other, pete.person.id)).toThrow('gone')
    store.removePerson(link.id, pete.person.id, 'him', Date.now())
    expect(() => askerOf(store, link, pete.person.id)).toThrow('gone')
  })

  it('a kept rule that cannot be read opens for nobody, never for anyone', () => {
    const { db, store } = fresh()
    const link = make(store)
    for (const kept of ['', '{not json', '{"kind":"emails","emails":[]}', '{"kind":"domain","domains":["gmail.com"]}', '"anyone"', '[]']) {
      db.prepare('UPDATE work_guest_links SET access = ? WHERE id = ?').run(kept, link.id)
      const read = store.get(link.id)!
      expect(read.access, kept).toEqual({ kind: 'emails', emails: [] })
      expect(admit(store, read, by('pete@purdue.edu', 'Pete'), { owner }), kept).toEqual({ ok: false, why: 'rule' })
    }
  })
})
