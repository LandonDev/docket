import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { byPerson, preview } from './host'
import { MEET_WITHHELD_WORDS } from './withhold'

/* His Preview's address and a person's meetings: each for one workspace of this host, and its sector alone. */

function rig(answers: Record<string, unknown | ((a: Record<string, unknown>) => unknown)>, o: { routine?: boolean } = {}) {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE workspaces (id TEXT PRIMARY KEY, kind TEXT, sector TEXT, created_at INTEGER); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)')
  const add = db.prepare('INSERT INTO workspaces (id, kind, sector, created_at) VALUES (?, ?, ?, ?)')
  add.run('ws_unify', 'work', 'unify', 1)
  add.run('ws_purdue', 'work', 'purdue', 2)
  add.run('ws_free', 'work', null, 3)
  add.run('ws_code', 'code', null, 4)
  const calls: { fn: string; args: Record<string, unknown> }[] = []
  const one = async (fn: string, args: Record<string, unknown> = {}) => {
    calls.push({ fn, args })
    const a = answers[fn]
    return typeof a === 'function' ? (a as (x: Record<string, unknown>) => unknown)(args) : a
  }
  const ctx = { db, lifeos: { owner: () => ({ query: one, mutation: one }) }, scopeOf: () => ({ routineRunId: o.routine ? 'run1' : null }) } as never
  return { ctx, calls }
}

describe('work.meet.preview', () => {
  it("answers the page's address with a ticket in its fragment, and gives a draft poll the address it will keep", async () => {
    const r = rig({ 'meet:poll': { _id: 'p1', sector: 'unify' }, 'meet:preview': (a: { publicId?: string }) => ({ path: `/p/${a.publicId}`, expiresAt: 99 }) })
    const out = await preview(r.ctx, { workspaceId: 'ws_unify', kind: 'poll', id: 'p1' })
    const sent = r.calls.find((c) => c.fn === 'meet:preview')!.args
    expect(sent).toMatchObject({ kind: 'poll', id: 'p1' })
    expect(sent.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(sent.publicId).toMatch(/^[A-Za-z0-9_-]{16}$/)
    expect(out).toEqual({ url: `https://meet.landonhale.com/p/${sent.publicId}#t=${sent.token}`, expiresAt: 99 })
    // A published poll keeps its address: none is made.
    const live = rig({ 'meet:poll': { _id: 'p1', sector: 'unify', publicId: 'AbCdEfGh01234567' }, 'meet:preview': { path: '/p/AbCdEfGh01234567', expiresAt: 1 } })
    await preview(live.ctx, { workspaceId: 'ws_unify', kind: 'poll', id: 'p1' })
    expect('publicId' in live.calls.find((c) => c.fn === 'meet:preview')!.args).toBe(false)
    const page = rig({ 'meet:page': { _id: 'g1', sector: 'unify', slug: 'intro' }, 'meet:preview': { path: '/b/intro', expiresAt: 1 } })
    expect((await preview(page.ctx, { workspaceId: 'ws_unify', kind: 'page', id: 'g1' })).url).toMatch(/^https:\/\/meet\.landonhale\.com\/b\/intro#t=[A-Za-z0-9_-]{43}$/)
  })

  it("refuses another job's poll, a workspace that is not this host's Work workspace, and one linked to no sector", async () => {
    const r = rig({ 'meet:poll': { _id: 'p1', sector: 'purdue' }, 'meet:preview': { path: '/p/x', expiresAt: 1 } })
    await expect(preview(r.ctx, { workspaceId: 'ws_unify', kind: 'poll', id: 'p1' })).rejects.toThrow('No poll p1 in this job')
    await expect(preview(r.ctx, { workspaceId: 'ws_code', kind: 'poll', id: 'p1' })).rejects.toThrow('not a Work workspace')
    await expect(preview(r.ctx, { workspaceId: 'nope', kind: 'poll', id: 'p1' })).rejects.toThrow('not a Work workspace')
    await expect(preview(r.ctx, { workspaceId: 'ws_free', kind: 'poll', id: 'p1' })).rejects.toThrow('linked to no LifeOS sector')
    expect(r.calls.some((c) => c.fn === 'meet:preview')).toBe(false)
  })
})

describe('work.meet.byPerson', () => {
  const rows = { bookings: [{ _id: 'b1', pageId: 'g1', title: 'Intro call', start: 5, end: 6, state: 'booked' }], polls: [{ _id: 'a1', pollId: 'p1', title: 'Kickoff', at: 4, state: 'open' }] }

  it("asks LifeOS for the workspace's own sector, lower-cased addresses once each, and answers titles, times and states", async () => {
    const r = rig({ 'meetPeople:byPerson': rows })
    const out = await byPerson(r.ctx, { kind: 'local', caps: [] } as never, { workspaceId: 'ws_unify', emails: ['Dana@Example.com', 'dana@example.com ', 'd2@example.com'] })
    expect(r.calls).toEqual([{ fn: 'meetPeople:byPerson', args: { sector: 'unify', emails: ['dana@example.com', 'd2@example.com'] } }])
    expect(out).toEqual({ bookings: [{ id: 'b1', pageId: 'g1', title: 'Intro call', start: 5, end: 6, state: 'booked' }], polls: [{ id: 'p1', title: 'Kickoff', at: 4, state: 'open' }] })
  })

  it("a routine's thread is refused Purdue's; his own window and another job's thread are not", async () => {
    const routine = rig({ 'meetPeople:byPerson': rows }, { routine: true })
    await expect(byPerson(routine.ctx, { kind: 'model', caps: [], sessionId: 't1' } as never, { workspaceId: 'ws_purdue', emails: ['a@example.com'] })).rejects.toThrow(MEET_WITHHELD_WORDS)
    expect(routine.calls).toEqual([])
    expect((await byPerson(routine.ctx, { kind: 'local', caps: [] } as never, { workspaceId: 'ws_purdue', emails: ['a@example.com'] })).bookings).toHaveLength(1)
    expect((await byPerson(routine.ctx, { kind: 'model', caps: [], sessionId: 't1' } as never, { workspaceId: 'ws_unify', emails: ['a@example.com'] })).polls).toHaveLength(1)
  })
})
