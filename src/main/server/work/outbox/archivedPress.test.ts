import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { DecisionResult, OutboxItem, OutboxRequest } from '@shared/contract-work-outbox'
import type { SessionMeta } from '@shared/events'
import { configureHeldComputer, HELD_STALE, holdForPress } from '../../computer/run'
import { NOT_A_PERSON } from '../../ownerAccess'
import type { ActKindDef, WorkModule } from '../modules'
import { THREAD_GONE } from './ctx'
import { outbox as outboxModule } from './index'
import { AUTO } from './outbox'
import { approveKey, cast, makeRig, type Rig } from './rig'

/**
 * What an archived thread left in the Outbox (docs/agents/work-outbox.md "An archived thread's items"). His press on a
 * result the thread needs brings it back and wakes it; nothing the app does by itself does either; and the act never
 * waits on the wake.
 */

let rig: Rig
let posted: string[]
let pillar: WorkModule
beforeEach(async () => {
  posted = []
  const kind: ActKindDef<{ chat: string }, never> = {
    kind: 'teams.post',
    store: 'host',
    payload: z.object({ chat: z.string() }),
    words: (p) => ({ summary: `Post in ${p.chat}`, verb: 'Post' }),
    execute: async (p) => {
      posted.push(p.chat)
      return { summary: `Posted in ${p.chat}` }
    }
  }
  pillar = { id: 'browser', ensure() {}, acts: [kind as unknown as ActKindDef] }
  rig = await makeRig({ modules: [outboxModule, pillar] })
  const { WORK_MODULES } = await import('../modules')
  WORK_MODULES.push(pillar)
  cast(rig)
})
afterEach(async () => {
  configureHeldComputer('host', null)
  const { WORK_MODULES } = await import('../modules')
  WORK_MODULES.splice(WORK_MODULES.indexOf(pillar), 1)
  await rig.close()
})

const archive = (id = 't-work') => void rig.sessions.set(id, { ...rig.sessions.get(id)!, archived: true })
const archived = (id = 't-work') => rig.sessions.get(id)!.archived === true
const item = (ref: OutboxItem['ref']) => rig.rpc<OutboxItem>('work.outbox.get', { ref })
const send = (it: OutboxItem, by?: Parameters<Rig['rpc']>[2]) => rig.rpc<OutboxItem>('work.outbox.send', { ref: it.ref, rev: it.updatedAt }, by)
/** An add-on call of the thread's, held. */
async function call(): Promise<OutboxItem> {
  const slack = await rig.addon('slack', 'ws-purdue')
  await rig.claudeCall('t-work', slack.id, 'echo', { text: 'to the team' })
  return (await rig.waiting()).find((i) => i.kind === 'addon.call')!
}
const post = (chat = 'Staff'): OutboxItem => rig.work.ctx.held.create({ kind: 'teams.post', sessionId: 't-work', payload: { chat } }) as OutboxItem
const ask = async (refs: OutboxItem[], by = rig.sessions.get('t-work') as SessionMeta): Promise<string> => {
  const r = await rig.work.tools.call(by, 'outbox_request', { items: refs.map((i) => ({ ref: `#${i.n}`, do: 'send' })) }, new AbortController().signal)
  return (r.structuredContent as { outboxRequest: { id: string } }).outboxRequest.id
}
const card = (id: string) => rig.rpc<OutboxRequest>('work.outbox.request.get', { id })

describe('his press on what an archived thread needs', () => {
  it('an add-on call: it runs once, and the thread is back in his list and hears the result', async () => {
    const held = await call()
    archive()
    expect(await send(held)).toMatchObject({ state: 'sent' })
    expect(rig.downstream).toHaveLength(1)
    expect(archived()).toBe(false)
    expect(rig.woke.map((w) => w.sessionId)).toEqual(['t-work'])
    expect(rig.woke[0]!.text).toContain('to the team')
  })

  it('Ask again on an item out of date', async () => {
    const held = post()
    rig.host.store.claim((held.ref as { id: string }).id, 'owner')
    rig.host.store.settle((held.ref as { id: string }).id, 'stale', { error: 'The chat moved on.' })
    archive()
    await rig.rpc('work.outbox.askAgain', { ref: held.ref })
    expect(archived()).toBe(false)
    expect(rig.woke).toHaveLength(1)
    // a second press asks nothing more
    await expect(rig.rpc('work.outbox.askAgain', { ref: held.ref })).rejects.toThrow(/out of date/)
    expect(rig.woke).toHaveLength(1)
  })

  it('from the phone or another computer of his it counts as well', async () => {
    const held = await call()
    archive()
    expect(await send(held, approveKey)).toMatchObject({ state: 'sent', decidedBy: 'owner:remote' })
    expect(archived()).toBe(false)
    expect(rig.woke).toHaveLength(1)
  })

  it('two presses at once: one act, one wake', async () => {
    const held = await call()
    archive()
    await Promise.all([send(held), send(held, approveKey)].map((p) => p.catch(() => undefined)))
    expect(rig.downstream).toHaveLength(1)
    expect(rig.revived).toEqual(['t-work'])
    expect(rig.woke).toHaveLength(1)
  })

  it('archived again while the act runs: the later word stands, and the result still goes to the thread', async () => {
    const held = await call()
    const def = (rig.host.outbox as unknown as { deps: { kinds: { get(kind: string): ActKindDef } } }).deps.kinds.get('addon.call')
    const execute = def.execute
    const back: boolean[] = []
    vi.spyOn(def, 'execute').mockImplementation(async (...a) => (back.push(!archived()), archive(), execute(...a)))
    archive()
    expect(await send(held)).toMatchObject({ state: 'sent' })
    expect(back).toEqual([true])
    expect(archived()).toBe(true)
    expect(rig.revived).toHaveLength(1)
    // Handed to the thread: an archived one keeps it on disk (sessions-archived-wakes.test.ts).
    expect(rig.woke).toHaveLength(1)
  })

  it('a thread that does not start, its folder gone: the act is done once, and the item says why', async () => {
    const held = await call()
    archive()
    vi.spyOn(rig.work.ctx.threads, 'resume').mockImplementation(async (_id, _note, failed) => failed?.(new Error("this thread's folder no longer exists: /gone")))
    expect(await send(held)).toMatchObject({ state: 'sent' })
    expect(await item(held.ref)).toMatchObject({ state: 'sent', error: null, threadError: "this thread's folder no longer exists: /gone" })
    await send(await item(held.ref))
    expect(rig.downstream).toHaveLength(1)
  })

  it('an un-archive that fails: the act is done once all the same, the item says so, and the result waits in the thread', async () => {
    const held = await call()
    archive()
    vi.spyOn(rig.work.ctx.threads, 'revive').mockImplementation(() => {
      throw new Error('the disk is full')
    })
    expect(await send(held)).toMatchObject({ state: 'sent', threadError: 'the disk is full' })
    await send(await item(held.ref))
    expect(rig.downstream).toHaveLength(1)
    expect(archived()).toBe(true)
    expect(rig.woke).toHaveLength(1)
  })
})

describe('a computer act of an archived thread', () => {
  const step = { tool: 'computer_act' as const, args: { app: 'Mail', action: 'left_click', element: 7 }, app: { name: 'Mail', bundleId: null }, window: 'Inbox', why: 'screen' as const, label: 'Send', title: 'Click Send in Mail', read: null, picture: null, mark: 'm1', targets: [] }
  const ran: string[] = []
  const done = { steps: ['clicked Send'], shots: [], body: null, isError: false }
  beforeEach(() => {
    ran.length = 0
    configureHeldComputer('host', { unavailable: () => null, run: async () => (ran.push('from its row'), done) })
  })
  /** Held as a real step is, its way to run kept in memory; `restarted`: that way is gone. */
  const held = async (restarted: boolean): Promise<OutboxItem> => {
    if (restarted) return rig.host.outbox.wire(rig.host.outbox.hold({ kind: 'computer.act', sessionId: 't-work', state: 'live', payload: step }).row)
    holdForPress({ ...step, threadId: 't-work', carryOut: async () => (ran.push('kept'), done) })
    return (await rig.waiting()).find((i) => i.kind === 'computer.act')!
  }

  it.each([
    ['pressed before a restart', false, undefined],
    ['pressed after one', true, undefined],
    ['pressed from the phone', false, approveKey]
  ] as const)('%s: nothing runs, the thread stays archived, and Ask again brings it back once to look anew', async (_what, restarted, by) => {
    const it = await held(restarted)
    archive()
    expect(await send(it, by)).toMatchObject({ state: 'stale', error: THREAD_GONE })
    expect(ran).toEqual([])
    expect(archived()).toBe(true)
    expect([rig.woke, rig.whispers]).toEqual([[], []])
    // out of date, and still his to answer
    expect((await rig.waiting()).map((i) => [i.state, i.dismissedAt ?? null])).toEqual([['stale', null]])
    await rig.rpc('work.outbox.askAgain', { ref: it.ref }, by)
    expect(archived()).toBe(false)
    expect(rig.woke.map((w) => w.sessionId)).toEqual(['t-work'])
    expect(rig.woke[0]!.text).toContain('redo held item')
    await expect(rig.rpc('work.outbox.askAgain', { ref: it.ref })).rejects.toThrow(/out of date/)
    expect(rig.woke).toHaveLength(1)
    expect(await rig.waiting()).toEqual([])
    expect(ran).toEqual([])
  })

  it('it waits on over a restart of the app too', async () => {
    const it = await held(true)
    archive()
    await send(it)
    rig.host.store.recover()
    expect((await rig.waiting()).map((i) => i.state)).toEqual(['stale'])
  })

  it('in a thread that is not archived: it runs as ever, and one out of date puts itself away and its thread hears it', async () => {
    expect(await send(await held(false))).toMatchObject({ state: 'sent' })
    expect(ran).toEqual(['kept'])
    configureHeldComputer('host', { unavailable: () => null, run: async () => ({ ...done, body: HELD_STALE, isError: true, stale: true as const }) })
    const moved = await held(true)
    expect(await send(moved)).toMatchObject({ state: 'stale' })
    expect((await item(moved.ref)).dismissedAt).toBeTruthy()
    expect(rig.whispers.map((w) => w.text.includes('It was put away'))).toEqual([true])
    await expect(rig.rpc('work.outbox.askAgain', { ref: moved.ref })).rejects.toThrow(/out of date/)
  })
})

describe('what leaves an archived thread where it is', () => {
  it('a kind that wakes no thread: it goes, reads sent in Done, and the thread stays archived', async () => {
    const held = post()
    archive()
    expect(await send(held)).toMatchObject({ state: 'sent' })
    expect(posted).toEqual(['Staff'])
    const { items } = await rig.rpc<{ items: OutboxItem[] }>('work.outbox.list', { show: 'decided' })
    expect(items.map((i) => i.state)).toEqual(['sent'])
    expect(archived()).toBe(true)
    expect(rig.woke).toEqual([])
  })

  it('Discard asks for nothing', async () => {
    const held = await call()
    archive()
    await rig.rpc('work.outbox.discard', { ref: held.ref })
    expect(archived()).toBe(true)
    expect(rig.woke).toEqual([])
  })

  it('an item that goes out of date by itself', async () => {
    const held = await call()
    archive()
    rig.host.store.stale((held.ref as { id: string }).id, 'The channel was archived.')
    expect(await item(held.ref)).toMatchObject({ state: 'stale' })
    expect(archived()).toBe(true)
    expect(rig.woke).toEqual([])
  })

  it('a send he timed before he archived the thread: it goes at its time', async () => {
    const held = post()
    const { results } = await rig.rpc<{ results: DecisionResult[] }>('work.outbox.decide', { items: [{ ref: held.ref, do: 'later', at: Date.now() + 3_600_000 }] })
    expect(results[0]!.ok).toBe(true)
    archive()
    rig.work.ctx.db.prepare(`UPDATE work_held_acts SET schedule_at = ? WHERE state = 'scheduled'`).run(Date.now() - 1_000)
    await (rig.host.outbox as unknown as { due(): Promise<void> }).due()
    expect(posted).toEqual(['Staff'])
    expect(archived()).toBe(true)
    expect(rig.woke).toEqual([])
  })

  it('what goes without his press on it (his switch, a grant): the result waits for the thread, which stays archived', async () => {
    const held = await call()
    archive()
    const [went] = await rig.host.outbox.decide([{ ref: held.ref, do: 'send' }], { by: AUTO, via: 'auto' })
    expect(went!.ok).toBe(true)
    expect(rig.downstream).toHaveLength(1)
    expect(archived()).toBe(true)
    expect(rig.revived).toEqual([])
  })

  it('a press by anyone but him: refused before the act, a thread, another host and an MCP key alike', async () => {
    const held = await call()
    archive()
    for (const by of [
      { kind: 'model', caps: ['approve'], sessionId: 't-code' },
      { kind: 'remote', caps: ['read', 'operate', 'approve'], peer: 'mac' },
      { kind: 'remote', caps: ['read', 'operate', 'approve'], audience: 'mcp', keyId: 'k9' }
    ])
      await expect(outboxModule.handle!({ id: '1', method: 'work.outbox.send', params: { ref: held.ref } } as never, rig.work.ctx, by as never)).rejects.toThrow(NOT_A_PERSON)
    expect(rig.downstream).toEqual([])
    expect(archived()).toBe(true)
  })
})

describe("an archived thread's request", () => {
  it("another thread's card that names its item: his Send there brings back the item's own thread", async () => {
    const held = await call()
    archive()
    const other = rig.thread('t-two', { scope: 'work', workspaceId: 'ws-purdue' } as Partial<SessionMeta>)
    const drawn = await card(await ask([held], other))
    await rig.rpc('work.outbox.decide', { request: drawn.id, receipts: [drawn.rows[0]!.receipt!] })
    expect(rig.downstream).toHaveLength(1)
    expect(rig.revived).toEqual(['t-work'])
    expect(rig.woke.map((w) => w.sessionId)).toEqual(['t-work', 't-two'])
  })

  it('ends as the thread is archived: its card sends nothing, and each item is pressed in the Outbox, where the rule above holds', async () => {
    const items = [post('Staff'), post('Coaches')]
    const id = await ask(items)
    const drawn = await card(id)
    // One row goes, one still waits; then he archives the thread.
    await rig.rpc('work.outbox.decide', { request: id, receipts: [drawn.rows[0]!.receipt!] })
    expect(posted).toEqual(['Staff'])
    archive()
    const { request } = await rig.rpc<{ request: OutboxRequest }>('work.outbox.decide', { request: id, receipts: [drawn.rows[1]!.receipt!] })
    expect(request).toMatchObject({ state: 'void' })
    expect(posted).toEqual(['Staff'])
    // The last one denied, in the Outbox.
    await rig.rpc('work.outbox.discard', { ref: items[1]!.ref })
    expect(archived()).toBe(true)
    expect(rig.woke).toEqual([])
  })

  it('answered whole, and archived before its acts end: it stays archived, and the outcome goes to the thread to keep', async () => {
    const items = [post('Staff')]
    const id = await ask(items)
    const drawn = await card(id)
    const kind = pillar.acts![0]!
    const execute = kind.execute
    kind.execute = (async (...a: unknown[]) => (archive(), (execute as (...a: unknown[]) => Promise<unknown>)(...a))) as never
    await rig.rpc('work.outbox.decide', { request: id, receipts: [drawn.rows[0]!.receipt!] })
    expect(posted).toEqual(['Staff'])
    expect(archived()).toBe(true)
    expect(rig.woke.map((w) => w.text)).toEqual([expect.stringContaining('#1: sent')])
  })
})
