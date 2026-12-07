import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { ensureTold, MEET_TELLS, tellAttention, watchAttention, type Attention } from './tells'

/* LifeOS's rows of what he should know of, mirrored into the digest: told once, told again when changed, taken back when gone. */

function rig() {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE workspaces (id TEXT PRIMARY KEY, kind TEXT, sector TEXT, created_at INTEGER)')
  db.prepare('INSERT INTO workspaces (id, kind, sector, created_at) VALUES (?, ?, ?, ?)').run('ws_unify', 'work', 'unify', 1)
  ensureTold(db)
  const told: unknown[] = []
  const only: [string, readonly string[]][] = []
  const tell = Object.assign((t: unknown) => void told.push(t), { done: () => {}, only: (prefix: string, keys: readonly string[]) => void only.push([prefix, keys]), quiet: () => {} })
  const subs: { fn: string; on: (v: unknown) => void }[] = []
  const ctx = { db, tell, log: () => {}, lifeos: { subscribe: (fn: string, _args: unknown, on: (v: unknown) => void) => (subs.push({ fn, on }), () => {}) } } as never
  return { ctx, told, only, subs }
}
const row = (over: Partial<Attention> = {}): Attention => ({ key: 'b1:asked', kind: 'booking.asked', sector: 'unify', title: 'Intro call, Tue, Dec 8, 2:00 PM', at: 1, by: 5000, ref: { table: 'meetBookings', id: 'b1' }, ...over })

describe('telling him', () => {
  it('every kind is in the meetings group and named once', () => {
    expect(MEET_TELLS.every((t) => t.group === 'meetings' && t.kind.startsWith('meet.'))).toBe(true)
    expect(new Set(MEET_TELLS.map((t) => t.kind)).size).toBe(MEET_TELLS.length)
  })

  it('tells a row once with its verb, its deadline and the way to its row, and again only when it changes', () => {
    const r = rig()
    tellAttention(r.ctx, [row()])
    expect(r.told).toEqual([{ kind: 'meet.booking.asked', workspaceId: 'ws_unify', title: 'A request waits for you: Intro call, Tue, Dec 8, 2:00 PM', key: 'meet:b1:asked', open: { view: 'scheduling', workspaceId: 'ws_unify', at: 'booking:b1' }, by: 5000 }])
    tellAttention(r.ctx, [row()])
    expect(r.told).toHaveLength(1)
    tellAttention(r.ctx, [row({ title: 'Intro call, Wed, Dec 9, 2:00 PM' })])
    expect(r.told).toHaveLength(2)
    expect(r.only.at(-1)).toEqual(['meet:', ['meet:b1:asked']])
  })

  it('takes back a row that is gone, and tells it afresh if it comes back', () => {
    const r = rig()
    tellAttention(r.ctx, [row(), row({ key: 'p1:complete', kind: 'poll.complete', title: 'Kickoff', ref: { table: 'meetPolls', id: 'p1' }, by: undefined })])
    expect(r.told).toHaveLength(2)
    expect((r.told[1] as { open: unknown; by?: number }).open).toEqual({ view: 'scheduling', workspaceId: 'ws_unify', at: 'poll:p1' })
    expect('by' in (r.told[1] as object)).toBe(false)
    tellAttention(r.ctx, [row()])
    expect(r.only.at(-1)).toEqual(['meet:', ['meet:b1:asked']])
    tellAttention(r.ctx, [row(), row({ key: 'p1:complete', kind: 'poll.complete', title: 'Kickoff', ref: { table: 'meetPolls', id: 'p1' } })])
    expect(r.told).toHaveLength(3)
  })

  it('a job with no workspace here, and a kind this build does not know, tell nothing', () => {
    const r = rig()
    tellAttention(r.ctx, [row({ sector: 'cosmic' }), row({ key: 'x', kind: 'something.new' })])
    expect(r.told).toEqual([])
    expect(r.only.at(-1)).toEqual(['meet:', []])
  })

  it('watches meet:attention as the owner; an answer that is no list changes nothing', () => {
    const r = rig()
    watchAttention(r.ctx)
    expect(r.subs.map((s) => s.fn)).toEqual(['meet:attention'])
    r.subs[0]!.on([row()])
    expect(r.told).toHaveLength(1)
    for (const bad of [null, undefined, {}, 'error']) r.subs[0]!.on(bad)
    expect(r.only).toHaveLength(1)
  })
})
