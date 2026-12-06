import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { homesOf, watchNews } from './news'

/* LifeOS's one number a sector, turned into a push for the job whose number moved. */

function rig() {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE workspaces (id TEXT PRIMARY KEY, kind TEXT, sector TEXT, created_at INTEGER)')
  const add = db.prepare('INSERT INTO workspaces (id, kind, sector, created_at) VALUES (?, ?, ?, ?)')
  add.run('ws_unify', 'work', 'unify', 1)
  add.run('ws_unify_2', 'work', 'unify', 2)
  add.run('ws_purdue', 'work', 'purdue', 3)
  add.run('ws_code', 'code', null, 4)
  const pushes: unknown[] = []
  const subs: { fn: string; args: unknown; on: (v: unknown) => void; off: boolean }[] = []
  const ctx = {
    db,
    log: () => {},
    push: (p: unknown) => void pushes.push(p),
    lifeos: {
      subscribe: (fn: string, args: unknown, on: (v: unknown) => void) => {
        const sub = { fn, args, on, off: false }
        subs.push(sub)
        return () => void (sub.off = true)
      }
    }
  } as never
  return { ctx, pushes, subs }
}

describe('meet news', () => {
  it('watches meet:news as the owner and pushes for the job whose number moved, never on the first answer', () => {
    const r = rig()
    const off = watchNews(r.ctx)
    expect(r.subs.map((s) => [s.fn, s.args])).toEqual([['meet:news', {}]])
    const tell = r.subs[0]!.on
    tell({ rev: 3, sectors: { unify: 1, purdue: 2 } })
    expect(r.pushes).toEqual([])
    // The same answer again (a reconnect) is no news.
    tell({ rev: 3, sectors: { unify: 1, purdue: 2 } })
    expect(r.pushes).toEqual([])
    tell({ rev: 4, sectors: { unify: 2, purdue: 2 } })
    expect(r.pushes).toEqual([{ push: 'work.meet', workspaceId: 'ws_unify' }])
    // A sector that appears, one that goes, and one with no workspace here.
    tell({ rev: 5, sectors: { unify: 2, cosmic: 1 } })
    expect(r.pushes).toEqual([{ push: 'work.meet', workspaceId: 'ws_unify' }, { push: 'work.meet', workspaceId: 'ws_purdue' }])
    off()
    expect(r.subs[0]!.off).toBe(true)
  })

  it('an answer that is not one moves nothing and loses no baseline', () => {
    const r = rig()
    watchNews(r.ctx)
    const tell = r.subs[0]!.on
    tell({ sectors: { unify: 1 } })
    for (const bad of [null, undefined, {}, { sectors: null }, { sectors: 'x' }, 'error']) tell(bad)
    expect(r.pushes).toEqual([])
    tell({ sectors: { unify: 2 } })
    expect(r.pushes).toEqual([{ push: 'work.meet', workspaceId: 'ws_unify' }])
  })

  it("a sector's home is its first Work workspace on this host", () => {
    const r = rig()
    expect([...homesOf(r.ctx)]).toEqual([
      ['unify', 'ws_unify'],
      ['purdue', 'ws_purdue']
    ])
  })
})
