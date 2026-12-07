import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { OutboxItem, OutboxRequest } from '@shared/contract-work-outbox'
import type { ActKindDef, WorkModule } from '../modules'
import { outbox as outboxModule } from './index'
import { outboxHostOf } from './ctx'
import { cast, makeRig, type Rig } from './rig'
import { ASK_AUTO } from './requests'

/**
 * A kind that is only ever his own press (`ActKindDef.neverAuto`, docs/agents/work-outbox.md "Kinds no switch
 * releases"): a job's "Approve everything automatically" passes it by on each of its three paths (a new host row, a
 * LifeOS row seen for the first time, the rows waiting when the switch comes on), and a thread may still bring it to
 * him on a card.
 */

let rig: Rig
let ran: { what: string }[]
let pillar: WorkModule
const signal = new AbortController().signal

/** Two stand-in kinds on one pillar: one any switch may release, one only his press may. */
const plain: ActKindDef<{ what: string }, never> = {
  kind: 'teams.post',
  store: 'host',
  payload: z.object({ what: z.string() }),
  words: (p) => ({ summary: `Post ${p.what}`, verb: 'Post' }),
  execute: async (p) => (ran.push(p), { summary: `Posted ${p.what}` })
}
const his: ActKindDef<{ what: string }, never> = {
  kind: 'portal.submit',
  store: 'host',
  payload: z.object({ what: z.string() }),
  words: (p) => ({ summary: `Publish ${p.what}`, verb: 'Publish' }),
  execute: async (p) => (ran.push(p), { summary: `Published ${p.what}` }),
  neverAuto: true
}
/** A LifeOS-held kind of the same rule, for the watcher's path. */
const hisInLifeos: ActKindDef<{ what: string }, never> = { ...his, kind: 'frameio.post', store: 'lifeos' }

beforeEach(async () => {
  ran = []
  pillar = { id: 'browser', ensure() {}, acts: [plain, his, hisInLifeos] as unknown as ActKindDef[] }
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

const hold = (kind: 'teams.post' | 'portal.submit', what: string): OutboxItem => rig.work.ctx.held.create({ kind, sessionId: 't-work', payload: { what } }) as OutboxItem
const row = (item: OutboxItem) => outboxHostOf(rig.work.ctx)!.store.byRef(item.ref)!
const setAuto = (on: boolean) => rig.rpc<{ on: boolean; released: number }>('work.outbox.setAuto', { workspaceId: 'ws-purdue', on, ...(on ? { shown: outboxHostOf(rig.work.ctx)!.outbox.autoWaiting('ws-purdue').map((i) => ({ ref: i.ref, rev: i.updatedAt })) } : {}) })
const settle = async () => {
  for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 5))
}
const call = (tool: string, args: unknown) => rig.work.tools.call(rig.sessions.get('t-work')!, tool, args, signal)

describe('a kind that is only ever his press', () => {
  it('a row waiting when the switch comes on stays; the others go, and the count says so', async () => {
    const a = hold('teams.post', 'a')
    const b = hold('portal.submit', 'b')
    expect(await setAuto(true)).toEqual({ on: true, released: 1 })
    await settle()
    expect(row(a).state).toBe('sent')
    expect(row(b).state).toBe('held')
    expect(ran).toEqual([{ what: 'a' }])
  })

  it('a new row held while the switch is on waits, where any other kind goes as it is held', async () => {
    await setAuto(true)
    const b = hold('portal.submit', 'b')
    const a = hold('teams.post', 'a')
    await settle()
    expect(row(b)).toMatchObject({ state: 'held', decidedBy: null })
    expect(row(a)).toMatchObject({ state: 'sent', decidedBy: 'auto' })
    expect(ran).toEqual([{ what: 'a' }])
  })

  it('a LifeOS row the watcher sees for the first time is told as held, never sent, with the switch on', async () => {
    await setAuto(true)
    const host = outboxHostOf(rig.work.ctx)!
    const item = { ref: { at: 'lifeos', table: 'outbox', id: 'lo1' }, kind: 'frameio.post', state: 'held', workspaceId: 'ws-purdue', sector: 'purdue', sessionId: 't-work', routineRunId: null, payload: { what: 'c' }, createdAt: Date.now(), updatedAt: Date.now(), summary: 'Publish c', verb: 'Publish' } as unknown as OutboxItem
    await host.outbox.offer(item)
    await settle()
    expect(ran).toEqual([])
    expect(host.store.byRef(item.ref)).toBeNull()
  })

  it('his own press releases it, switch on or off', async () => {
    await setAuto(true)
    const b = hold('portal.submit', 'b')
    await rig.rpc('work.outbox.send', { ref: b.ref, rev: b.updatedAt })
    await settle()
    expect(row(b).state).toBe('sent')
    expect(ran).toEqual([{ what: 'b' }])
  })

  it('with the switch on a thread may still ask for it on a card, and for nothing else', async () => {
    await setAuto(true)
    const b = hold('portal.submit', 'b')
    const asked = await call('outbox_request', { items: [{ ref: `#${b.n}`, do: 'send' }] })
    const id = (asked.structuredContent as { outboxRequest: { id: string } }).outboxRequest.id
    expect((await rig.rpc<OutboxRequest>('work.outbox.request.get', { id })).state).toBe('open')
    // A ref that names nothing waiting draws no card, in the switch's words.
    const none = await call('outbox_request', { items: [{ ref: '#9999', do: 'send' }] })
    expect((none.content as { text: string }[])[0]!.text).toBe(ASK_AUTO)
  })

  it('the switch coming on leaves its card open, and cuts a mixed card down to it', async () => {
    vi.spyOn(rig.work.ctx.threads, 'resume').mockResolvedValue(undefined as never)
    const a = hold('teams.post', 'a')
    const b = hold('portal.submit', 'b')
    const asked = await call('outbox_request', { items: [{ ref: `#${a.n}`, do: 'send' }, { ref: `#${b.n}`, do: 'send' }] })
    const id = (asked.structuredContent as { outboxRequest: { id: string } }).outboxRequest.id
    await setAuto(true)
    await settle()
    const card = await rig.rpc<OutboxRequest>('work.outbox.request.get', { id })
    expect(card.state).toBe('open')
    expect(card.rows.map((i) => i.ref)).toEqual([b.ref])
    expect(row(a).state).toBe('sent')
    expect(row(b).state).toBe('held')
  })
})
