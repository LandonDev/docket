import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { OutboxItem, WorkResult } from '@shared/contract-work-outbox'
import type { SessionMeta } from '@shared/events'
import type { ActKindDef, WorkModule } from '../modules'
import { outbox as outboxModule } from './index'
import { outboxHostOf } from './ctx'
import { ActNotSent, ActStale } from './kinds'
import { cast, makeRig, type Rig } from './rig'

/**
 * Only what leaves him needs his press (docs/agents/work-outbox.md "Only what leaves him"): an act its kind says
 * stays with him (`ActKindDef.stays`) goes as it is held, with no card, in a thread he asked for the job, through the
 * claim and run a press makes. Every other act, and every act of a thread he did not ask, waits as it always did.
 */

let rig: Rig
let ran: { what: string }[]
let pillar: WorkModule

type P = { what: string; stays?: boolean; fail?: 'stale' | 'not' | 'unknown' }

/** A stand-in kind: its payload says whether it stays with him, and how its run ends. */
const tidy: ActKindDef<P, never> = {
  kind: 'teams.post',
  store: 'host',
  payload: z.object({ what: z.string(), stays: z.boolean().optional(), fail: z.enum(['stale', 'not', 'unknown']).optional() }),
  words: (p) => ({ summary: `Tidy ${p.what}`, verb: 'Tidy' }),
  stays: (p) => p.stays === true,
  together: (acts) => ({ summary: `Tidied ${acts.length}`, undo: null }),
  async execute(p) {
    if (p.fail === 'stale') throw new ActStale('It moved since.')
    if (p.fail === 'not') throw new ActNotSent('That computer is not reachable. Nothing changed.')
    if (p.fail === 'unknown') throw new Error('the link dropped')
    ran.push(p)
    return { summary: `Tidied ${p.what}` }
  }
}

beforeEach(async () => {
  ran = []
  pillar = { id: 'browser', ensure() {}, acts: [tidy] as unknown as ActKindDef[] }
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

const hold = (payload: P, sessionId = 't-work', opts: { inline?: boolean; pressed?: boolean; waits?: boolean } = {}): OutboxItem => rig.work.ctx.held.create({ kind: 'teams.post', sessionId, payload, ...opts }) as OutboxItem
const ended = (item: OutboxItem): Promise<OutboxItem> => (rig.work.ctx.held.ended(item.ref.id) as Promise<OutboxItem> | null) ?? Promise.resolve(rig.work.ctx.held.get(item.ref.id) as OutboxItem)
const store = () => outboxHostOf(rig.work.ctx)!.store
const results = async (): Promise<WorkResult[]> => (await rig.rpc<{ results: WorkResult[] }>('work.outbox.results', { sessionId: 't-work' })).results

describe('an act that stays with him', () => {
  it('goes with no card in a thread he wrote in, decided by asked', async () => {
    rig.say('t-work', 'Tidy the shared drive for me')
    const item = hold({ what: 'a', stays: true })
    expect(item).toMatchObject({ state: 'sending', decidedBy: 'asked', via: 'asked' })
    expect(await ended(item)).toMatchObject({ state: 'sent', decidedBy: 'asked' })
    expect(ran).toEqual([{ what: 'a', stays: true }])
    // No card, no notice, and neither list of the Outbox shows it.
    expect(await rig.waiting()).toEqual([])
    expect((await rig.rpc<{ items: OutboxItem[] }>('work.outbox.list', { show: 'done' })).items).toEqual([])
    expect(rig.tells.filter((t) => t.kind.startsWith('outbox.held'))).toEqual([])
  })

  it('waits as ever in a thread he never wrote in', async () => {
    const item = hold({ what: 'a', stays: true })
    expect(item).toMatchObject({ state: 'held', decidedBy: null })
    expect(ran).toEqual([])
    expect(await rig.waiting()).toHaveLength(1)
  })

  it('goes in a subagent of a thread he wrote in, and waits in a routine’s run whoever wrote in it', async () => {
    rig.say('t-work', 'Tidy the shared drive for me')
    rig.thread('t-sub', { scope: 'work', workspaceId: 'ws-purdue', parentId: 't-work' } as Partial<SessionMeta>)
    expect(hold({ what: 'sub', stays: true }, 't-sub')).toMatchObject({ decidedBy: 'asked' })
    rig.thread('t-run', { scope: 'work', workspaceId: 'ws-purdue', routineRunId: 'run-1' } as Partial<SessionMeta>)
    rig.say('t-run', 'Go on')
    expect(hold({ what: 'run', stays: true }, 't-run')).toMatchObject({ state: 'held', decidedBy: null })
  })

  it('never frees an act its kind does not say stays, asked or not', async () => {
    rig.say('t-work', 'Send it')
    expect(hold({ what: 'post' })).toMatchObject({ state: 'held', decidedBy: null })
    expect(ran).toEqual([])
  })

  it('completes no linked task: tidying is not the task done', async () => {
    rig.say('t-work', 'Tidy')
    expect(await ended(hold({ what: 'a', stays: true }))).toMatchObject({ state: 'sent' })
    await new Promise((r) => setTimeout(r, 20))
    expect(rig.lifeos.completed).toEqual([])
    // A press still does.
    const pressed = hold({ what: 'post' })
    await rig.rpc('work.outbox.send', { ref: pressed.ref })
    await new Promise((r) => setTimeout(r, 20))
    expect(rig.lifeos.completed).toHaveLength(1)
  })

  it('joins the acts before it in one Result', async () => {
    rig.say('t-work', 'Tidy')
    for (const what of ['a', 'b', 'c']) await ended(hold({ what, stays: true }))
    const list = await results()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ kind: 'teams.post', summary: 'Tidied 3' })
    expect((list[0]!.ref as { batch: string[] }).batch).toHaveLength(3)
  })
})

describe('an act with no card that did not go', () => {
  it('does not wait on him when it went out of date or nothing changed: its thread was told, and tries again', async () => {
    rig.say('t-work', 'Tidy')
    const stale = await ended(hold({ what: 'a', stays: true, fail: 'stale' }))
    expect(stale).toMatchObject({ state: 'stale', error: 'It moved since.' })
    const not = await ended(hold({ what: 'b', stays: true, fail: 'not' }))
    expect(not).toMatchObject({ state: 'discarded', error: 'That computer is not reachable. Nothing changed.' })
    expect(await rig.waiting()).toEqual([])
    expect(store().list({ show: 'waiting' })).toEqual([])
  })

  it('waits on him when nobody knows whether it went', async () => {
    rig.say('t-work', 'Tidy')
    const item = await ended(hold({ what: 'a', stays: true, fail: 'unknown' }))
    expect(item).toMatchObject({ state: 'failed', outcomeUnknown: true })
    expect(await rig.waiting()).toHaveLength(1)
  })
})

describe('his own press, already made', () => {
  it('lets an act go as it is held, decided by him, and makes no Result of its own', async () => {
    const item = hold({ what: 'back', stays: true }, 't-work', { pressed: true })
    expect(item).toMatchObject({ state: 'sending', decidedBy: 'owner', via: 'undo' })
    expect(await ended(item)).toMatchObject({ state: 'sent' })
    expect(await results()).toEqual([])
    expect((await rig.rpc<{ items: OutboxItem[] }>('work.outbox.list', { show: 'done' })).items).toEqual([])
  })

  it('lets nothing go that does not stay with him: a send under the mark waits as ever', async () => {
    const item = hold({ what: 'post' }, 't-work', { pressed: true })
    expect(item).toMatchObject({ state: 'held', decidedBy: null })
    expect(ran).toEqual([])
    expect(await rig.waiting()).toHaveLength(1)
  })

  it('is nothing a tool call can say: the held tools carry no such word', async () => {
    const tools = outboxModule.tools?.({ sessionId: 't-work', workspaceId: 'ws-purdue' } as never) ?? []
    for (const tool of tools) expect(JSON.stringify(z.toJSONSchema(tool.input))).not.toContain('pressed')
  })
})

describe('an act that must have his own press on the item (`waits`)', () => {
  it('waits whatever would let it go: an asked thread, his mark, and the job approving everything automatically', async () => {
    rig.say('t-work', 'Tidy')
    outboxHostOf(rig.work.ctx)!.store.setAuto('ws-purdue', true, 'owner')
    expect(hold({ what: 'a', stays: true }, 't-work', { waits: true })).toMatchObject({ state: 'held', decidedBy: null })
    expect(hold({ what: 'b', stays: true }, 't-work', { waits: true, pressed: true })).toMatchObject({ state: 'held', decidedBy: null })
    expect(hold({ what: 'post' }, 't-work', { waits: true })).toMatchObject({ state: 'held', decidedBy: null })
    await new Promise((r) => setTimeout(r, 20))
    expect(ran).toEqual([])
    expect(await rig.waiting()).toHaveLength(3)
  })
})

describe('Away', () => {
  it('releases nothing held: an act that waits still waits while he is away', async () => {
    rig.away.enabled = true
    const item = hold({ what: 'post' })
    expect(item).toMatchObject({ state: 'held' })
    expect(await rig.waiting()).toHaveLength(1)
    expect(ran).toEqual([])
  })
})
