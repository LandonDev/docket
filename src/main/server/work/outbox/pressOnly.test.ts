import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { OutboxItem, OutboxRequest } from '@shared/contract-work-outbox'
import type { ActKindDef, WorkModule } from '../modules'
import { outbox as outboxModule } from './index'
import { outboxHostOf } from './ctx'
import { cast, makeRig, type Rig } from './rig'
import { ASK_AUTO } from './requests'
import { DONE_TABLE, ensureOutboxTables, HELD_TABLE, HeldStore } from './store'

/**
 * An item only his own press on it lets go (`pressOnly`: what a change with no card could not do in place,
 * docs/agents/work-outbox.md "Approve everything automatically"): the mark is kept on the row, so a switch turned on
 * later passes it by, and with the switch on a thread may still bring it, or a failed press, to him on a card.
 */

let rig: Rig
let ran: { what: string }[]
let pillar: WorkModule
const signal = new AbortController().signal

const plain: ActKindDef<{ what: string }, never> = {
  kind: 'teams.post',
  store: 'host',
  payload: z.object({ what: z.string() }),
  words: (p) => ({ summary: `Post ${p.what}`, verb: 'Post' }),
  execute: async (p) => {
    if (p.what === 'fails') throw new Error('Teams said no.')
    ran.push(p)
    return { summary: `Posted ${p.what}` }
  }
}

beforeEach(async () => {
  ran = []
  pillar = { id: 'browser', ensure() {}, acts: [plain] as unknown as ActKindDef[] }
  rig = await makeRig({ modules: [outboxModule, pillar] })
  const { WORK_MODULES } = await import('../modules')
  WORK_MODULES.push(pillar)
  cast(rig)
})
afterEach(async () => {
  const { WORK_MODULES } = await import('../modules')
  WORK_MODULES.splice(WORK_MODULES.indexOf(pillar), 1)
  await rig.close()
})

const hold = (what: string, waits = false): OutboxItem => rig.work.ctx.held.create({ kind: 'teams.post', sessionId: 't-work', payload: { what }, ...(waits ? { waits: true } : {}) }) as OutboxItem
const host = () => outboxHostOf(rig.work.ctx)!
const row = (item: OutboxItem) => host().store.byRef(item.ref)!
const setAuto = (on: boolean) => rig.rpc<{ on: boolean; released: number }>('work.outbox.setAuto', { workspaceId: 'ws-purdue', on, ...(on ? { shown: host().outbox.autoWaiting('ws-purdue').map((i) => ({ ref: i.ref, rev: i.updatedAt })) } : {}) })
const settle = async () => {
  for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 5))
}
const call = (tool: string, args: unknown) => rig.work.tools.call(rig.sessions.get('t-work')!, tool, args, signal)
const cardOf = async (asked: { structuredContent?: unknown }) => rig.rpc<OutboxRequest>('work.outbox.request.get', { id: (asked.structuredContent as { outboxRequest: { id: string } }).outboxRequest.id })

describe('an item only his press lets go', () => {
  it('keeps its mark on the row and on the wire; the switch coming on later passes it by, and counts it out', async () => {
    const a = hold('a')
    const b = hold('b', true)
    expect(row(b).pressOnly).toBe(true)
    expect(host().outbox.wire(row(b))).toMatchObject({ pressOnly: true })
    expect(host().outbox.autoWaiting('ws-purdue').map((i) => i.ref)).toEqual([a.ref])
    expect(await setAuto(true)).toEqual({ on: true, released: 1 })
    await settle()
    expect(row(a).state).toBe('sent')
    expect(row(b)).toMatchObject({ state: 'held', decidedBy: null })
    expect(ran).toEqual([{ what: 'a' }])
    // his own press lets it go
    await rig.rpc('work.outbox.send', { ref: b.ref, rev: row(b).updatedAt })
    await settle()
    expect(row(b).state).toBe('sent')
  })

  it('with the switch on, a thread brings it to him on a card, and a failed press too; never what the switch lets go', async () => {
    const failed = hold('fails')
    await rig.rpc('work.outbox.send', { ref: failed.ref, rev: failed.updatedAt }).catch(() => {})
    await settle()
    expect(row(failed).state).toBe('failed')
    await setAuto(true)
    const b = hold('b', true)
    const card = await cardOf(await call('outbox_request', { items: [{ ref: `#${b.n}`, do: 'send' }, { ref: `#${failed.n}`, do: 'send' }] }))
    expect(card.state).toBe('open')
    expect(card.rows.map((r) => r.ref)).toEqual([b.ref, failed.ref])
    const goes = hold('c')
    await settle()
    const none = await call('outbox_request', { items: [{ ref: `#${goes.n}`, do: 'send' }] })
    expect((none.content as { text: string }[])[0]!.text).toMatch(/^Not asked|is not waiting/)
  })

  it('the switch coming on keeps it on an open card, and cuts the rest', async () => {
    vi.spyOn(rig.work.ctx.threads, 'resume').mockResolvedValue(undefined as never)
    const a = hold('a')
    const b = hold('b', true)
    const id = (await cardOf(await call('outbox_request', { items: [{ ref: `#${a.n}`, do: 'send' }, { ref: `#${b.n}`, do: 'send' }] }))).id
    await setAuto(true)
    await settle()
    const card = await rig.rpc<OutboxRequest>('work.outbox.request.get', { id })
    expect(card.state).toBe('open')
    expect(card.rows.map((i) => i.ref)).toEqual([b.ref])
    expect(row(b).state).toBe('held')
  })

  it('with the switch on, an ask that names no item it would hold draws no card, in its words (an item it lets go never stays held to be named)', async () => {
    await setAuto(true)
    const none = await call('outbox_request', { items: [{ ref: '#9999', do: 'send' }] })
    expect((none.content as { text: string }[])[0]!.text).toBe(ASK_AUTO)
  })
})

describe('a database from before the mark', () => {
  it('marks a refused change with no card, and the held rest of a move that went in part; nothing else', () => {
    const db = new DatabaseSync(':memory:')
    ensureOutboxTables(db)
    // as a build before the mark left it
    db.exec(`ALTER TABLE ${HELD_TABLE} DROP COLUMN press_only`)
    db.exec(`DROP TABLE ${DONE_TABLE}`)
    const put = (id: string, o: { state: string; via?: string | null; error?: string | null; payload: unknown; at: number; session?: string; kind?: string }) =>
      db
        .prepare(`INSERT INTO ${HELD_TABLE} (id, workspace_id, session_id, sector, kind, origin, why, summary, verb, payload, state, run_key, via, error, created_at, updated_at) VALUES (?, 'ws', ?, 'purdue', ?, 'app', 'pillar', 's', 'Move', ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, o.session ?? 't1', o.kind ?? 'file.act', JSON.stringify(o.payload), o.state, `host:${id}`, o.via ?? null, o.error ?? null, o.at, o.at)
    const to = { at: 'file', path: '/lib/Budgets' }
    const ref = (n: string) => ({ at: 'file', path: `/lib/${n}` })
    put('went', { state: 'sent', via: 'asked', payload: { verb: 'move', oneAudience: true, request: { refs: [ref('A'), ref('B')], to } }, at: 1000 })
    put('rest', { state: 'held', payload: { verb: 'move', oneAudience: false, request: { refs: [ref('B')], to } }, at: 1500 })
    put('refused', { state: 'failed', via: 'asked', error: 'It needs his press: Here this move …', payload: { verb: 'rename' }, at: 2000 })
    // not the rest of anything: another folder, another thread, a move with nothing went before it, a plain failure
    put('elsewhere', { state: 'held', payload: { verb: 'move', oneAudience: false, request: { refs: [ref('B')], to: { at: 'file', path: '/lib/Other' } } }, at: 1600 })
    put('other-thread', { state: 'held', session: 't2', payload: { verb: 'move', oneAudience: false, request: { refs: [ref('B')], to } }, at: 1600 })
    put('alone', { state: 'held', payload: { verb: 'move', oneAudience: false, request: { refs: [ref('C')], to } }, at: 1700 })
    put('failed', { state: 'failed', via: 'outbox', error: 'Teams said no.', payload: { verb: 'move' }, at: 1800 })
    ensureOutboxTables(db)
    const store = new HeldStore(db)
    const marked = ['went', 'rest', 'refused', 'elsewhere', 'other-thread', 'alone', 'failed'].filter((id) => store.get(id)!.pressOnly)
    expect(marked).toEqual(['rest', 'refused'])
    db.close()
  })

  it('cut between the column and its marking by an older build, it marks them at its next open, and only once (Sol R2-S2)', () => {
    const db = new DatabaseSync(':memory:')
    ensureOutboxTables(db)
    db.exec(`ALTER TABLE ${HELD_TABLE} DROP COLUMN press_only`)
    db.exec(`DELETE FROM ${DONE_TABLE}`)
    const put = (id: string, state: string, via: string | null, error: string | null, payload: unknown, at: number) =>
      db
        .prepare(`INSERT INTO ${HELD_TABLE} (id, workspace_id, session_id, sector, kind, origin, why, summary, verb, payload, state, run_key, via, error, created_at, updated_at) VALUES (?, 'ws-purdue', 't1', 'purdue', 'file.act', 'app', 'pillar', 's', 'Move', ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, JSON.stringify(payload), state, `host:${id}`, via, error, at, at)
    const to = { at: 'file', path: '/lib/Budgets' }
    const ref = (n: string) => ({ at: 'file', path: `/lib/${n}` })
    put('went', 'sent', 'asked', null, { verb: 'move', oneAudience: true, request: { refs: [ref('A'), ref('B')], to } }, 1000)
    put('rest', 'held', null, null, { verb: 'move', oneAudience: false, request: { refs: [ref('B')], to } }, 1500)
    // the older build's step: the column committed alone, and the host stopped before it marked a row
    db.exec(`ALTER TABLE ${HELD_TABLE} ADD COLUMN press_only INTEGER NOT NULL DEFAULT 0`)
    expect(new HeldStore(db).get('rest')!.pressOnly).toBe(false)
    ensureOutboxTables(db)
    expect(new HeldStore(db).get('rest')!.pressOnly).toBe(true)
    expect(db.prepare(`SELECT name FROM ${DONE_TABLE} ORDER BY name`).all()).toEqual([{ name: 'press_only' }, { name: 'stale_away' }])
    // done once: a later open leaves the rows as they are
    db.prepare(`UPDATE ${HELD_TABLE} SET press_only = 0 WHERE id = 'rest'`).run()
    ensureOutboxTables(db)
    expect(new HeldStore(db).get('rest')!.pressOnly).toBe(false)
    db.close()
  })

  it('a migration that fails part way leaves neither the column nor a marked row: the next open does it whole', () => {
    const db = new DatabaseSync(':memory:')
    ensureOutboxTables(db)
    db.exec(`ALTER TABLE ${HELD_TABLE} DROP COLUMN press_only`)
    db.exec(`DELETE FROM ${DONE_TABLE}`)
    db.prepare(`INSERT INTO ${HELD_TABLE} (id, workspace_id, session_id, sector, kind, origin, why, summary, verb, payload, state, run_key, via, error, created_at, updated_at) VALUES ('refused', 'ws', 't1', 'purdue', 'file.act', 'app', 'pillar', 's', 'Move', '{}', 'failed', 'host:r', 'asked', 'It needs his press: x', 1, 1)`).run()
    // the step that says it done fails: nothing of it stays
    db.exec(`CREATE TRIGGER cut BEFORE INSERT ON ${DONE_TABLE} BEGIN SELECT RAISE(ABORT, 'cut'); END`)
    expect(() => ensureOutboxTables(db)).toThrow('cut')
    const columns = (db.prepare(`SELECT name FROM pragma_table_info('${HELD_TABLE}')`).all() as { name: string }[]).map((c) => c.name)
    expect(columns).not.toContain('press_only')
    db.exec('DROP TRIGGER cut')
    ensureOutboxTables(db)
    expect(new HeldStore(db).get('refused')!.pressOnly).toBe(true)
    db.close()
  })
})

it('a stand-in holds even with an old auto flag and refuses local grants and offers', async () => {
  const { Store } = await import('../../db')
  const { jobNames } = await import('../../jobAuthority')
  const { EarnedStore } = await import('./earned')
  await setAuto(true)
  const db = rig.work.ctx.db
  jobNames(db, () => 'Study Mac')
  const workspaceId = 'ws-purdue'
  new Store(db).insertWorkspace({ ...rig.workspaces.get(workspaceId)!, home: 'env_mac' })
  await expect(setAuto(true)).rejects.toThrow('Change this on Study Mac')
  await expect(setAuto(false)).rejects.toThrow('Study Mac')
  const item = hold('wait here')
  expect(row(item)).toMatchObject({ state: 'held', pressOnly: true })
  expect(ran).toEqual([])
  await expect(host().outbox.grant(item.ref, {})).rejects.toThrow('Study Mac')
  expect(() => new EarnedStore(db).add({ workspaceId, kind: 'teams.post', key: 'grant', matcher: {}, label: 'Test',
    routineId: null, from: item.ref, run: [] })).toThrow('Study Mac')
  await host().outbox.send(item.ref)
  expect(ran).toEqual([{ what: 'wait here' }])
})
