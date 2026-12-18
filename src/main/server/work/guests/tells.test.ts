import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { Tell } from '@shared/work/tell'
import type { WorkCtx } from '../modules'
import type { LinkSeen } from '../service/routes/seen'
import { guests } from '.'
import { wireRow } from '../digest/ctx'
import type { LedgerRow } from '../digest/store'
import { GuestRuntime } from './links'
import { ensureGuestTables, GuestStore, type StoredLink } from './store'
import { CODES_TELL, codesKey, codesTitle, dayOf, EDITED_TELL, editedKey, moreKey, OPENED_TELL, openedKey, openOf, seenTells, workspaceOfLink } from './tells'

const ZONE = 'America/Chicago'
/** 9:00 PM Central on Nov 24, 2026, and the same evening an hour and a day later. */
const T = Date.UTC(2026, 10, 25, 3, 0)
const HOUR = 3_600_000

function rig() {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)')
  db.exec('CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT, path TEXT, kind TEXT, sector TEXT)')
  db.prepare("INSERT INTO workspaces VALUES ('ws-purdue', 'Purdue', '/work/purdue', 'work', 'purdue'), ('ws-code', 'Code', '/code', 'code', NULL)").run()
  ensureGuestTables(db)
  const store = new GuestStore(db)
  const seen: Record<string, LinkSeen> = {}
  const told: Tell[] = []
  const tell = Object.assign((t: Tell) => void told.push(t), { done: () => {} })
  const ctx = {
    db,
    host: 'env_box',
    log: () => {},
    push: () => {},
    tell,
    clock: { lifeos: () => ZONE, desktop: () => null, host: ZONE, onChange: () => () => {} },
    service: { url: (r: string) => `http://127.0.0.1:1${r}`, token: async () => 'ok', internal: async (route: string) => (route === '/internal/guests/seen' ? { seen } : {}) },
    lifeos: { owner: () => ({ query: async () => ({ sector: 'purdue', title: 'Run of show' }), mutation: async () => null }) }
  } as unknown as WorkCtx
  const rt = new GuestRuntime(ctx, () => undefined)
  const doc = store.create({ name: 'Dana Lee', source: { at: 'lifeos', table: 'docs', id: 'kdoc1' }, title: 'Spring LAN run of show', role: 'edit', expiresAt: T + 30 * 24 * HOUR, bySession: null }, T - HOUR).link
  const file = store.create({ name: 'Sam Ito', source: { at: 'file', table: 'sheets', id: 'f'.repeat(40), host: 'env_box', path: '/work/purdue/Budget.tcsheet' }, title: 'Budget', role: 'edit', expiresAt: T + 30 * 24 * HOUR, bySession: null }, T - HOUR).link
  return { db, store, seen, told, rt, ctx, doc, file }
}

describe('what he is told of a guest link', () => {
  it('lists its three kinds under People, where the digest shows them', () => {
    expect(guests.tells).toEqual([OPENED_TELL, EDITED_TELL, CODES_TELL])
    expect([OPENED_TELL.group, EDITED_TELL.group, CODES_TELL.group]).toEqual(['people', 'people', 'people'])
  })

  it('a guest who asks for a code the job cannot mail: he is told why, by the job, under one key a day', async () => {
    const r = rig()
    const gate = (covered: boolean) =>
      r.store.create({ name: 'Ken Ito', source: { at: 'lifeos', table: 'docs', id: covered ? 'kdoc2' : 'kdoc3' }, title: 'Budget notes', role: 'view', expiresAt: Date.now() + 24 * HOUR, bySession: null, access: { kind: 'domain', domains: ['acme.com'] }, covered }).link
    const ask = (linkId: string, email: string) => r.rt.answerAsk({ what: 'who-code', linkId, email, name: 'Ken Ito', handle: 'h'.repeat(22) })
    r.rt.mailer.ready = async () => ({ ready: false, why: 'outlook' })
    const link = gate(true)
    expect(await ask(link.id, 'ken@acme.com')).toEqual({ state: 'unavailable' })
    await new Promise((done) => setTimeout(done, 20))
    const key = codesKey('ws-purdue', dayOf(Date.now(), ZONE))
    expect(r.told).toEqual([{ kind: 'guests.codes', workspaceId: 'ws-purdue', title: 'Guests cannot get codes for Purdue: its Outlook cannot send right now', key, open: { view: 'docs', workspaceId: 'ws-purdue', at: 'lifeos:docs:kdoc2' } }])
    // The next guest the same day tells under the same key, so the digest holds one row for the job.
    await ask(link.id, 'ana@acme.com')
    await new Promise((done) => setTimeout(done, 20))
    expect(r.told.map((t) => t.key)).toEqual([key, key])
    // An address the rule leaves out, and a link he never sent, tell nothing: nobody he asked is waiting.
    expect(await ask(link.id, 'eve@else.example')).toEqual({ state: 'domain' })
    expect(await ask(gate(false).id, 'ken@acme.com')).toEqual({ state: 'unavailable' })
    await new Promise((done) => setTimeout(done, 20))
    expect(r.told).toHaveLength(2)
    // The title is his job's name and fixed words: never an address or a name a guest typed.
    expect(codesTitle('Purdue', 'capped')).toBe('Guests cannot get codes for Purdue: too many were asked for')
    expect(codesTitle('Purdue', 'account')).toBe('Guests cannot get codes for Purdue: no mail account of the job can send one')
  })

  it('the first open of a link, once: by the name he gave it and the title it was made with', async () => {
    const r = rig()
    await r.rt.tellSeen()
    expect(r.told).toEqual([])
    r.seen[r.doc.id] = { at: T, open: 1 }
    await r.rt.tellSeen()
    expect(r.told).toEqual([{ kind: 'guests.opened', workspaceId: 'ws-purdue', title: 'Dana Lee opened Spring LAN run of show', key: openedKey(r.doc.id), open: { view: 'docs', workspaceId: 'ws-purdue', at: 'lifeos:docs:kdoc1' } }])
    expect(r.store.get(r.doc.id)!.firstOpenedAt).toBe(T)
    // Opened again, and after a restart of the service or of main: he is not told twice.
    r.seen[r.doc.id] = { at: T + HOUR, open: 0 }
    await r.rt.tellSeen()
    await new GuestRuntime(r.ctx, () => undefined).tellSeen()
    expect(r.told).toHaveLength(1)
  })

  it("a guest's edits, once a day a link: more the same evening tell nothing new, the next day's do", async () => {
    const r = rig()
    r.store.setSeen(r.file.id, { firstOpenedAt: T - HOUR })
    r.seen[r.file.id] = { at: T, open: 1, wrote: T }
    await r.rt.tellSeen()
    expect(r.told).toEqual([{ kind: 'guests.edited', workspaceId: 'ws-purdue', title: 'Sam Ito edited Budget', key: editedKey(r.file.id, '2026-11-24'), open: { view: 'files', workspaceId: 'ws-purdue' } }])
    r.seen[r.file.id] = { at: T, open: 1, wrote: T + HOUR }
    await r.rt.tellSeen()
    expect(r.told).toHaveLength(1)
    expect(r.store.get(r.file.id)!.lastWroteAt).toBe(T + HOUR)
    // Past midnight his time: a new day, a new row.
    r.seen[r.file.id] = { at: T, open: 1, wrote: T + 4 * HOUR }
    await r.rt.tellSeen()
    expect(r.told.map((t) => t.key)).toEqual([editedKey(r.file.id, '2026-11-24'), editedKey(r.file.id, '2026-11-25')])
    // The same moment read again tells nothing.
    await r.rt.tellSeen()
    expect(r.told).toHaveLength(2)
  })

  it('a title never holds what a guest typed: only the link name and the title he made it with', () => {
    const r = rig()
    const due = seenTells(r.store.live(), { [r.doc.id]: { at: T, open: 1, wrote: T } }, ZONE)
    expect(due.opened.map((o) => o.link.id)).toEqual([r.doc.id])
    expect(due.wrote).toEqual([{ link: expect.objectContaining({ id: r.doc.id }), at: T, day: '2026-11-24', tell: true }])
    expect(dayOf(T, 'UTC')).toBe('2026-11-25')
  })

  it('a gated link tells a person at a time, by the address they proved; past three people a day, one line counts the rest', async () => {
    const r = rig()
    const link = r.store.create({ name: 'Purdue staff', source: { at: 'lifeos', table: 'docs', id: 'kdoc4' }, title: 'Budget notes', role: 'edit', expiresAt: T + 30 * 24 * HOUR, bySession: null, access: { kind: 'domain', domains: ['purdue.edu'] }, covered: true }, T - HOUR).link
    const people = ['ana', 'ben', 'cy', 'dee', 'eli'].map((n) => r.store.addPerson(link.id, { email: `${n}@purdue.edu`, name: 'Typed Name', via: 'code', issuer: { iss: 'docket:code', sub: `${n}@purdue.edu` } }, `${n}@purdue.edu`, `${n} typed`, T - HOUR))
    const open = { view: 'docs', workspaceId: 'ws-purdue', at: 'lifeos:docs:kdoc4' }
    const by = (n: number, wrote?: number) => Object.fromEntries(people.slice(0, n).map((p, i) => [p.id, { at: T + i, ...(wrote ? { wrote: wrote + i } : {}) }]))
    r.seen[link.id] = { at: T, open: 2, by: by(2) }
    await r.rt.tellSeen()
    // The link's own first open tells nothing under a rule: the people's do, by address, never by the name they typed.
    expect(r.told).toEqual([
      { kind: 'guests.opened', workspaceId: 'ws-purdue', title: 'Someone at purdue.edu opened Budget notes', key: openedKey(link.id, people[0].id), open },
      { kind: 'guests.opened', workspaceId: 'ws-purdue', title: 'Someone at purdue.edu opened Budget notes', key: openedKey(link.id, people[1].id), open }
    ])
    expect(r.store.get(link.id)!.firstOpenedAt).toBe(T)
    expect(r.store.person(link.id, people[0].id)!.firstOpenedAt).toBe(T)
    // Three more the same evening: the third person's own line, then one line for the rest, kept under one key.
    r.seen[link.id] = { at: T, open: 5, by: by(5) }
    await r.rt.tellSeen()
    expect(r.told.slice(2).map((t) => [t.title, t.key])).toEqual([
      ['Someone at purdue.edu opened Budget notes', openedKey(link.id, people[2].id)],
      ['1 more person opened Budget notes', moreKey('opened', link.id, '2026-11-24')],
      ['2 more people opened Budget notes', moreKey('opened', link.id, '2026-11-24')]
    ])
    // Read again, and after main restarts: nothing new.
    await new GuestRuntime(r.ctx, () => undefined).tellSeen()
    expect(r.told).toHaveLength(5)
    // Edits: one line a person a day, under the same three.
    r.seen[link.id] = { at: T, open: 5, by: by(1, T + 60_000) }
    await r.rt.tellSeen()
    expect(r.told.slice(5).map((t) => [t.kind, t.title, t.key])).toEqual([['guests.edited', 'Someone at purdue.edu edited Budget notes', editedKey(link.id, '2026-11-24', people[0].id)]])
    r.seen[link.id] = { at: T, open: 5, by: by(1, T + 120_000) }
    await r.rt.tellSeen()
    expect(r.told).toHaveLength(6)
    expect(r.store.person(link.id, people[0].id)!.lastWroteAt).toBe(T + 120_000)
    expect(r.told.every((t) => !t.title.includes('typed') && !t.title.includes('Typed'))).toBe(true)
    // The digest reaches MCP keys: a person is told by their address's domain, never the address.
    expect(r.told.every((t) => !t.title.includes('@'))).toBe(true)
  })

  it('one who changes the item again before main asks keeps their place among the day’s first three', async () => {
    const r = rig()
    const link = r.store.create({ name: 'Purdue staff', source: { at: 'lifeos', table: 'docs', id: 'kdoc5' }, title: 'Budget notes', role: 'edit', expiresAt: T + 30 * 24 * HOUR, bySession: null, access: { kind: 'domain', domains: ['purdue.edu'] }, covered: true }, T - HOUR).link
    const [a, b, c, d] = ['ana', 'ben', 'cy', 'dee'].map((n) => r.store.addPerson(link.id, { email: `${n}@purdue.edu`, name: n, via: 'code', issuer: { iss: 'docket:code', sub: `${n}@purdue.edu` } }, `${n}@purdue.edu`, n, T - HOUR))
    for (const p of [a, b, c, d]) r.store.setPersonSeen(link.id, p!.id, { firstOpenedAt: T - HOUR })
    // Ana changed it first and again after the other three: her first change holds her place, her last is the mark kept.
    r.seen[link.id] = { at: T, open: 4, by: { [a!.id]: { at: T, wrote: T + 10, wroteFirst: T }, [b!.id]: { at: T, wrote: T + 1 }, [c!.id]: { at: T, wrote: T + 2 }, [d!.id]: { at: T, wrote: T + 3 } } }
    await r.rt.tellSeen()
    expect(r.told.map((t) => t.key)).toEqual([editedKey(link.id, '2026-11-24', a!.id), editedKey(link.id, '2026-11-24', b!.id), editedKey(link.id, '2026-11-24', c!.id), moreKey('edited', link.id, '2026-11-24')])
    expect(r.store.person(link.id, a!.id)!.lastWroteAt).toBe(T + 10)
  })

  it('under a rule of named addresses a person is Someone: a thread may read the list, and a domain on it could name them', async () => {
    const r = rig()
    const link = r.store.create({ name: 'Globex', source: { at: 'lifeos', table: 'docs', id: 'kdoc6' }, title: 'Budget notes', role: 'edit', expiresAt: T + 30 * 24 * HOUR, bySession: null, access: { kind: 'emails', emails: ['ana@purdue.edu', 'ken@globex.com'] }, covered: true }, T - HOUR).link
    const ken = r.store.addPerson(link.id, { email: 'ken@globex.com', name: 'Ken', via: 'code', issuer: { iss: 'docket:code', sub: 'ken@globex.com' } }, 'ken@globex.com', 'Ken', T - HOUR)
    r.seen[link.id] = { at: T, open: 1, by: { [ken.id]: { at: T } } }
    await r.rt.tellSeen()
    expect(r.told.map((t) => t.title)).toEqual(['Someone opened Budget notes'])
  })

  it('off the wire, a guest tell keeps no key: one that names a person would tie their tells together', () => {
    const row = (kind: string, key?: string) => ({ id: 'r1', host: 'env_box', kind, title: 't', day: '2026-11-24', at: T, due: true, ...(key ? { key } : {}) }) as unknown as LedgerRow
    for (const kind of ['guests.opened', 'guests.edited']) {
      const wire = wireRow(row(kind, 'guest-open:l1:p1'))
      expect(wire).not.toHaveProperty('key')
      expect(wire).not.toHaveProperty('due')
    }
    expect(wireRow(row('guests.codes', 'guest-codes:w1'))).toMatchObject({ key: 'guest-codes:w1' })
  })

  it('a plain link keeps its one line a link however many people the service saw', () => {
    const r = rig()
    const due = seenTells(r.store.live(), { [r.doc.id]: { at: T, open: 1, wrote: T, by: { someone: { at: T, wrote: T } } } }, ZONE, () => [])
    expect(due.opened).toEqual([{ link: expect.objectContaining({ id: r.doc.id }), at: T, tell: true }])
    expect(due.people).toEqual([])
  })

  it("names the job a link's item is in: a file's by its folder, a LifeOS row's by its sector; with no job, the press goes to the list of links", async () => {
    const r = rig()
    expect(await workspaceOfLink(r.ctx, r.file, async () => null)).toBe('ws-purdue')
    expect(await workspaceOfLink(r.ctx, r.doc, async () => 'purdue')).toBe('ws-purdue')
    expect(await workspaceOfLink(r.ctx, r.doc, async () => 'hypixel')).toBeNull()
    expect(await workspaceOfLink(r.ctx, r.doc, async () => Promise.reject(new Error('LifeOS is away')))).toBeNull()
    const outside = { ...r.file, source: { ...r.file.source, path: '/elsewhere/Budget.tcsheet' } } as StoredLink
    expect(await workspaceOfLink(r.ctx, outside, async () => null)).toBeNull()
    expect(openOf(r.doc, null)).toEqual({ settings: 'work' })
    expect(openOf({ ...r.doc, source: { at: 'lifeos', table: 'sheets', id: 'ks1' } } as StoredLink, 'ws-purdue')).toEqual({ view: 'docs', workspaceId: 'ws-purdue', at: 'lifeos:sheets:ks1' })
  })
})
