import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { OutboxItem, OutboxRequest } from '@shared/contract-work-outbox'
import type { SessionMeta } from '@shared/events'
import type { ActKindDef, WorkModule } from '../modules'
import { outbox as outboxModule, NOT_A_PERSON } from './index'
import { outboxHostOf } from './ctx'
import { approveKey, cast, makeRig, readKey, type Rig } from './rig'
import { answerNote, ASK_CLOSED, ASK_NO_TIME, ASK_UNKNOWN, BAD_RECEIPT, requestTools } from './requests'
import { ActNotSent, ActStale } from './kinds'

/**
 * A thread asks for his press (docs/agents/work-outbox.md "A thread asks for his press"): only on his own words in
 * that thread, only for the items they name, and only his press on the card releases any of them, each as he saw it.
 */

let rig: Rig
let sent: { chat: string; text: string }[]
/** what a post to a chat throws, by the chat's name */
let fails: Record<string, Error>
let pillar: WorkModule
const signal = new AbortController().signal

beforeEach(async () => {
  sent = []
  fails = {}
  const kind: ActKindDef<{ chat: string; text: string }, never> = {
    kind: 'teams.post',
    store: 'host',
    payload: z.object({ chat: z.string(), text: z.string() }),
    words: (p) => ({ summary: `Post in ${p.chat}`, verb: 'Post' }),
    execute: async (p) => {
      if (fails[p.chat]) throw fails[p.chat]
      sent.push(p)
      return { summary: `Posted in ${p.chat}` }
    }
  }
  // A stand-in for the files pillar's held change, so an item's deletes are read from a real payload through the real hold.
  const files: ActKindDef<Record<string, unknown>, never> = {
    kind: 'file.act',
    store: 'host',
    payload: z.record(z.string(), z.unknown()),
    words: (p) => ({ summary: `${String(p.verb)} ${(p.things as unknown[]).length}`, verb: 'Delete' }),
    execute: async () => ({ summary: 'done' })
  }
  pillar = { id: 'browser', ensure() {}, acts: [kind as unknown as ActKindDef, files as unknown as ActKindDef] }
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

const post = (chat: string, sessionId = 't-work'): OutboxItem => rig.work.ctx.held.create({ kind: 'teams.post', sessionId, payload: { chat, text: `to ${chat}` } }) as OutboxItem
const thread = (): SessionMeta => rig.sessions.get('t-work')!
const call = (tool: string, args: unknown, session = thread()) => rig.work.tools.call(session, tool, args, signal)
const text = (r: { content: unknown[] }): string => (r.content as { text?: string }[]).map((c) => c.text ?? '').join('\n')
const asked = (r: { content: unknown[]; structuredContent?: unknown }): string => (r.structuredContent as { outboxRequest: { id: string } }).outboxRequest.id
const card = (id: string, by?: Parameters<Rig['rpc']>[2]) => rig.rpc<OutboxRequest>('work.outbox.request.get', { id }, by)
const press = (id: string, receipts: string[], by?: Parameters<Rig['rpc']>[2]) => rig.rpc<{ request: OutboxRequest }>('work.outbox.decide', { request: id, receipts }, by)

const threeAsked = async (): Promise<{ id: string; items: OutboxItem[] }> => {
  const items = ['Staff', 'Coaches', 'Captains'].map((c) => post(c))
  rig.say('t-work', 'send all three posts')
  const r = await call('outbox_request', { items: items.map((i) => ({ ref: `#${i.n}`, do: 'send' })), quote: 'send all three posts' })
  expect(r.isError, text(r)).toBeUndefined()
  return { id: asked(r), items }
}

describe('a thread asks', () => {
  it('lists what it may ask about, and asks: one card, nothing sent, one notice', async () => {
    const { id } = await threeAsked()
    expect(text(await call('outbox_list', {})).split('\n')[0]).toBe('#1 · Post in Staff · held · this thread · can be sent later')
    expect(sent).toEqual([])
    const r = await card(id)
    expect(r).toMatchObject({ state: 'open', n: 1, head: 'Post 3 messages', quote: '' })
    expect(r.rows.every((row) => !!row.receipt && !row.changed)).toBe(true)
    expect(rig.tells.filter((t) => t.kind === 'outbox.request')).toEqual([expect.objectContaining({ title: 'Asked: Post 3 messages', open: { thread: 't-work' } })])
  })

  it('needs no words of his: a quote an older thread still sends is ignored, never judged', async () => {
    const a = post('Staff')
    // words that tell nobody to do anything, from no message of his: still a card
    const r = await call('outbox_request', { items: [{ ref: `#${a.n}`, do: 'send' }], quote: "don't send this, it is a question?" })
    expect(r.isError, text(r)).toBeUndefined()
    expect((await card(asked(r))).quote).toBe('')
    expect(sent).toEqual([])
  })

  // His order of 2026-12-03, and the study's finding: 8 of 11 cards were refused because his words named no item.
  it.each(['yes, do them all', 'go ahead', 'ok'])('takes his plain words (%s): every item comes to one card, and nothing goes on words alone', async (said) => {
    const items = ['Staff', 'Coaches'].map((c) => post(c))
    rig.say('t-work', said)
    const r = await call('outbox_request', { items: items.map((i) => ({ ref: `#${i.n}`, do: 'send' })) })
    expect(r.isError, text(r)).toBeUndefined()
    const shown = await card(asked(r))
    expect(shown.rows.map((row) => row.ref)).toEqual(items.map((i) => i.ref))
    // The card is the check: each row is bound to what it shows.
    expect(shown.rows.every((row) => !!row.receipt)).toBe(true)
    expect(sent).toEqual([])
  })

  it('never reaches another job\'s item', async () => {
    rig.workspace('ws-cosmic', { sector: 'cosmic' } as never)
    rig.thread('t-cosmic', { scope: 'work', workspaceId: 'ws-cosmic' } as Partial<SessionMeta>)
    const theirs = post('Devs', 't-cosmic')
    rig.say('t-work', `send #${theirs.n} now please`)
    const r = await call('outbox_request', { items: [{ ref: `#${theirs.n}`, do: 'send' }], quote: `send #${theirs.n} now please` })
    // the same words as for a ref that does not exist: nothing of another job is told
    expect(text(r)).toBe(ASK_UNKNOWN(`#${theirs.n}`))
  })

  it('a new ask joins the open card; after his Not now the next ask waits for a word of his or two minutes', async () => {
    const { id } = await threeAsked()
    const again = await call('outbox_request', { items: [1, 2, 3].map((n) => ({ ref: `#${n}`, do: 'send' })) })
    expect(asked(again)).toBe(id)
    // a tick between his messages and the Not now, as between two presses of a person
    await new Promise((r) => setTimeout(r, 2))
    await rig.rpc('work.outbox.decline', { request: id })
    expect(rig.whispers.at(-1)!.text).toBe('The owner chose Not now on request 1. The items still wait in his Outbox. Ask again once he writes in this thread, or in two minutes.')
    const soon = await call('outbox_request', { items: [{ ref: '#1', do: 'send' }] })
    expect(text(soon)).toBe(ASK_CLOSED)
    expect(soon.structuredContent).toBeUndefined()
    // he writes anything in the thread: the card may come back
    rig.say('t-work', 'what was in the third one?')
    const back = await call('outbox_request', { items: [{ ref: '#1', do: 'send' }] })
    expect(back.isError, text(back)).toBeUndefined()
    expect(asked(back)).not.toBe(id)
  })

  it('after his Not now, two minutes bring the card back with no word of his', async () => {
    const { id } = await threeAsked()
    await rig.rpc('work.outbox.decline', { request: id })
    const later = Date.now() + 2 * 60_000 + 1
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later)
    try {
      const back = await call('outbox_request', { items: [{ ref: '#2', do: 'send' }] })
      expect(back.isError, text(back)).toBeUndefined()
    } finally {
      clock.mockRestore()
    }
  })

})

describe('his press on the card', () => {
  it('sends exactly the ticked rows, each through the normal path, and the thread hears once', async () => {
    const { id, items } = await threeAsked()
    const r = await card(id)
    const ticked = r.rows.slice(0, 2).map((row) => row.receipt!)
    const woken = vi.spyOn(rig.work.ctx.threads, 'resume').mockResolvedValue(undefined as never)
    const { request } = await press(id, ticked)
    // The row he left still waits, and the card stays open for it.
    expect(request.state).toBe('open')
    expect(request.rows.map((row) => [row.open, !!row.receipt])).toEqual([[false, false], [false, false], [true, true]])
    expect(sent.map((s) => s.chat)).toEqual(['Staff', 'Coaches'])
    expect(outboxHostOf(rig.work.ctx)!.store.byRef(items[2]!.ref)!.state).toBe('held')
    expect(outboxHostOf(rig.work.ctx)!.store.byRef(items[0]!.ref)).toMatchObject({ via: `request:${id}`, decidedBy: 'owner' })
    // one note for the press, none per item, ahead of its next turn: each item by its ref
    expect(rig.whispers.map((w) => w.text)).toEqual(['The owner approved request 1: sent 2, 1 still waits on the card for his press. Do not send any of them another way.\n#1: sent\n#2: sent'])
    expect(woken).not.toHaveBeenCalled()
    // a second press of the same rows, another device: nothing runs again
    await press(id, ticked, approveKey)
    expect(sent).toHaveLength(2)
    // the last row, by itself: the request is answered, and the thread is woken once with how each ended
    const last = (await press(id, [r.rows[2]!.receipt!])).request
    expect(last.state).toBe('answered')
    expect(sent.map((s) => s.chat)).toEqual(['Staff', 'Coaches', 'Captains'])
    expect(woken.mock.calls).toEqual([['t-work', 'The owner approved request 1: sent 3. Do not send any of them another way.\n#1: sent\n#2: sent\n#3: sent']])
  })

  it('a read while the press runs says running and calls no item not started; the end says neither', async () => {
    const { id } = await threeAsked()
    const r = await card(id)
    const ticked = r.rows.slice(0, 2).map((row) => row.receipt!)
    // The first post goes; the second is held at its carrier while the phone reads the request back.
    let release!: () => void
    const parked = new Promise<void>((resolve) => (release = resolve))
    const kind = pillar.acts![0]!
    const execute = kind.execute
    kind.execute = (async (p: { chat: string; text: string }, ...rest: unknown[]) => {
      if (p.chat === 'Coaches') await parked
      return (execute as (...a: unknown[]) => Promise<unknown>)(p, ...rest)
    }) as never
    const pressing = press(id, ticked)
    for (let i = 0; i < 50 && sent.length < 1; i++) await new Promise((r) => setTimeout(r, 5))
    const mid = await card(id)
    expect(mid).toMatchObject({ state: 'open', running: true })
    expect(mid.rows[1]!.result).toBeUndefined()
    release()
    const { request } = await pressing
    expect(request.running).toBeUndefined()
    expect(request.rows.slice(0, 2).map((row) => row.result?.ok)).toEqual([true, true])
    kind.execute = execute
  })

  it('refuses a receipt it did not issue, a ref or action swapped in, and widening', async () => {
    const { id } = await threeAsked()
    await card(id)
    await expect(press(id, ['rc_forged'])).rejects.toThrow(BAD_RECEIPT)
    await expect(rig.rpc('work.outbox.decide', { request: id, receipts: ['x'], items: [{ ref: { at: 'host', id: 'ha_x' }, do: 'send' }] })).rejects.toThrow(/names its receipts/)
    expect(sent).toEqual([])
  })

  it('a row that changed since the ask starts with no receipt; opening it gives a fresh one at what he sees', async () => {
    const { id, items } = await threeAsked()
    const store = outboxHostOf(rig.work.ctx)!.store
    store.edit((items[0]!.ref as { id: string }).id, { payload: { chat: 'Staff', text: 'rewritten' }, summary: 'Post in Staff', verb: 'Post' })
    const r = await card(id)
    expect(r.rows[0]).toMatchObject({ changed: true })
    expect(r.rows[0]!.receipt).toBeUndefined()
    const fresh = await rig.rpc<{ receipt: string }>('work.outbox.request.view', { id, ref: items[0]!.ref })
    await press(id, [fresh.receipt])
    expect(sent).toEqual([{ chat: 'Staff', text: 'rewritten' }])
  })

  it('a receipt drawn before a change is refused at the claim: what goes is what he saw', async () => {
    const { id, items } = await threeAsked()
    const r = await card(id)
    outboxHostOf(rig.work.ctx)!.store.edit((items[0]!.ref as { id: string }).id, { payload: { chat: 'Staff', text: 'moved' }, summary: 'Post in Staff', verb: 'Post' })
    const { request } = await press(id, [r.rows[0]!.receipt!])
    expect(request.rows[0]!.result).toMatchObject({ ok: false })
    expect(sent).toEqual([])
  })

  it('only a person with approve answers: a thread, a read key and an MCP key cannot', async () => {
    const { id } = await threeAsked()
    const r = await card(id)
    const req = { id: '1', method: 'work.outbox.decide', params: { request: id, receipts: [r.rows[0]!.receipt!] } } as never
    for (const by of [{ kind: 'model', caps: ['approve'], sessionId: 't-work' }, { kind: 'remote', caps: ['read', 'approve'], audience: 'mcp' }])
      await expect(outboxModule.handle!(req, rig.work.ctx, by as never)).rejects.toThrow(NOT_A_PERSON)
    await expect(card(id, readKey)).rejects.toThrow()
    expect(sent).toEqual([])
    await press(id, [r.rows[0]!.receipt!], approveKey)
    expect(outboxHostOf(rig.work.ctx)!.store.byRef(r.rows[0]!.ref)).toMatchObject({ decidedBy: 'owner:remote' })
  })

  it('tells its listeners each move: asked, then declined (the thread records say the root again)', async () => {
    const heard: string[] = []
    const off = outboxHostOf(rig.work.ctx)!.requests.onChange((r) => void heard.push(`${r.sessionId}:${r.state}`))
    const { id } = await threeAsked()
    await rig.rpc('work.outbox.decline', { request: id })
    off()
    expect(heard).toEqual(['t-work:open', 't-work:declined'])
  })

  it('a declined, void or expired request sends nothing', async () => {
    const { id } = await threeAsked()
    const r = await card(id)
    await rig.rpc('work.outbox.decline', { request: id })
    expect((await press(id, [r.rows[0]!.receipt!])).request.state).toBe('declined')
    expect(sent).toEqual([])
  })

  it('a new ask joins the open request, never a second card, and a removed thread ends its requests', async () => {
    const { id } = await threeAsked()
    const fourth = post('Parents')
    const again = await call('outbox_request', { items: [{ ref: `#${fourth.n}`, do: 'send' }] })
    expect(asked(again)).toBe(id)
    expect((await card(id)).rows.map((row) => row.item?.summary)).toEqual(['Post in Staff', 'Post in Coaches', 'Post in Captains', 'Post in Parents'])
    const open = await rig.rpc<{ requests: OutboxRequest[] }>('work.outbox.requests', {})
    expect(open.requests).toHaveLength(1)
    outboxModule.sessionsRemoved!(['t-work'], rig.work.ctx)
    expect((await rig.rpc<{ requests: OutboxRequest[] }>('work.outbox.requests', {})).requests).toEqual([])
  })

  it.each([
    ['Work', (k: string) => k === 'work'],
    ['Code', (k: string) => k === 'code'],
    ['both', () => true]
  ])('stays open while Away is on for %s, and across the flips: no part of Away answers it', async (_name, on) => {
    rig.away.on = on as never
    rig.away.enabled = true
    const { id } = await threeAsked()
    await new Promise((r) => setTimeout(r, 30))
    rig.away.enabled = false
    rig.away.on = () => false
    rig.away.enabled = true
    await new Promise((r) => setTimeout(r, 30))
    expect((await card(id)).state).toBe('open')
    expect(rig.cards).toEqual([])
    expect(sent).toEqual([])
  })
})

describe('the review\'s cases', () => {
  it('the notice carries counts and verbs, never his quote', async () => {
    await threeAsked()
    const told = rig.tells.find((t) => t.kind === 'outbox.request')!
    expect(told.title).toBe('Asked: Post 3 messages')
    expect(told.detail).toBeUndefined()
  })

  it('an archived thread\'s request ends, and its receipts send nothing', async () => {
    const { id } = await threeAsked()
    const r = await card(id)
    rig.thread('t-work', { scope: 'work', workspaceId: 'ws-purdue', archived: true } as Partial<SessionMeta>)
    const { request } = await press(id, [r.rows[0]!.receipt!])
    expect(request.state).toBe('void')
    expect(sent).toEqual([])
  })

  it('the thread hears fixed words for what failed, never a provider\'s own', () => {
    const note = answerNote(4, [{ ref: { at: 'host', id: 'a' }, ok: false, error: 'Plan.docx for Dana is locked by dana@x.edu' }, { ref: { at: 'host', id: 'b' }, ok: false, error: 'This item changed since you opened it.' }], 0)
    expect(note).toBe('The owner approved request 4: 2 not sent (not sent; changed since he saw it). Do not send any of them another way.')
  })

  it('an item the host could not confirm is "may have gone" in the note and in the kept result, never "not sent"', async () => {
    const unsure = { ref: { at: 'host' as const, id: 'u' }, ok: false, error: 'timed out', item: { ...post('Staff'), state: 'failed' as const, outcomeUnknown: true } }
    const note = answerNote(5, [unsure, { ref: { at: 'host', id: 'b' }, ok: false, error: 'This item changed since you opened it.' }], 0)
    expect(note).toBe('The owner approved request 5: 1 may have gone (its send did not say how it ended; it is not to be sent again until he has checked), 1 not sent (changed since he saw it). Do not send any of them another way.')
  })

  it('outbox_list shows only what waits on him: not a send under way or a scheduled one', async () => {
    const a = post('Staff')
    post('Coaches')
    await rig.rpc('work.outbox.decide', { items: [{ ref: a.ref, do: 'later', at: Date.now() + 3_600_000 }] })
    expect(text(await call('outbox_list', {}))).toBe('#2 · Post in Coaches · held · this thread · can be sent later')
  })
})

describe('a thread asks for its own work with no words of his', () => {
  it('lists its own tree\'s items with no quote: one card, nothing sent, in the order it listed', async () => {
    rig.thread('t-sub', { scope: 'work', workspaceId: 'ws-purdue', parentId: 't-work' } as Partial<SessionMeta>)
    const items = [post('Staff'), post('Coaches', 't-sub'), post('Captains')]
    const r = await call('outbox_request', { items: [items[2]!, items[0]!, items[1]!].map((i) => ({ ref: `#${i.n}`, do: 'send' })) })
    expect(r.isError, text(r)).toBeUndefined()
    const drawn = await card(asked(r))
    expect(drawn).toMatchObject({ state: 'open', quote: '' })
    expect(sent).toEqual([])
    // his press runs them in the order the thread listed, whatever order he ticked
    vi.spyOn(rig.work.ctx.threads, 'resume').mockResolvedValue(undefined as never)
    await press(drawn.id, [...drawn.rows].reverse().map((row) => row.receipt!))
    expect(sent.map((s) => s.chat)).toEqual(['Captains', 'Staff', 'Coaches'])
  })

  it('lists another thread\'s item on the card with no words; a later send at the time the thread proposes, or now on his press', async () => {
    rig.thread('t-peer', { scope: 'work', workspaceId: 'ws-purdue' } as Partial<SessionMeta>)
    const theirs = post('Staff', 't-peer')
    const mine = post('Coaches')
    expect(text(await call('outbox_request', { items: [{ ref: `#${mine.n}`, do: 'later' }] }))).toBe(ASK_NO_TIME(`#${mine.n}`))
    const at = Date.now() + 3_600_000
    const r = await call('outbox_request', { items: [{ ref: `#${mine.n}`, do: 'later', at }, { ref: `#${theirs.n}`, do: 'send' }] })
    expect(r.isError, text(r)).toBeUndefined()
    const drawn = await card(asked(r))
    expect(drawn.rows.map((row) => [row.do, row.at ?? null])).toEqual([['later', at], ['send', null]])
    // Send now takes only the later row, never turns a send into anything else
    await expect(rig.rpc('work.outbox.decide', { request: drawn.id, receipts: [drawn.rows[1]!.receipt!], now: [drawn.rows[1]!.receipt!] })).rejects.toThrow(BAD_RECEIPT)
    vi.spyOn(rig.work.ctx.threads, 'resume').mockResolvedValue(undefined as never)
    await rig.rpc('work.outbox.decide', { request: drawn.id, receipts: [drawn.rows[0]!.receipt!], now: [drawn.rows[0]!.receipt!] })
    expect(sent.map((s) => s.chat)).toEqual(['Coaches'])
    expect(outboxHostOf(rig.work.ctx)!.store.byRef(mine.ref)!.state).toBe('sent')
  })

  it('only his press releases it: a thread, an MCP key and a read key cannot press, and Away answers nothing', async () => {
    rig.away.on = (() => true) as never
    rig.away.enabled = true
    const a = post('Staff')
    const id = asked(await call('outbox_request', { items: [{ ref: `#${a.n}`, do: 'send' }] }))
    await new Promise((r) => setTimeout(r, 30))
    const drawn = await card(id)
    expect(drawn.state).toBe('open')
    const req = { id: '1', method: 'work.outbox.decide', params: { request: id, receipts: [drawn.rows[0]!.receipt!] } } as never
    for (const by of [{ kind: 'model', caps: ['approve'], sessionId: 't-work' }, { kind: 'remote', caps: ['read', 'approve'], audience: 'mcp' }])
      await expect(outboxModule.handle!(req, rig.work.ctx, by as never)).rejects.toThrow(NOT_A_PERSON)
    await expect(press(id, [drawn.rows[0]!.receipt!], readKey)).rejects.toThrow()
    // no tool of the thread names a press
    expect(requestTools().map((t) => t.name)).toEqual(['outbox_list', 'outbox_request'])
    expect(sent).toEqual([])
  })

  it('he discards a row on the card in place of its send; each row\'s end is pushed as it lands', async () => {
    const items = [post('Staff'), post('Coaches')]
    const id = asked(await call('outbox_request', { items: items.map((i) => ({ ref: `#${i.n}`, do: 'send' })) }))
    const drawn = await card(id)
    // a discard names a receipt of the press, never one outside it
    await expect(rig.rpc('work.outbox.decide', { request: id, receipts: [drawn.rows[0]!.receipt!], discard: [drawn.rows[1]!.receipt!] })).rejects.toThrow(BAD_RECEIPT)
    vi.spyOn(rig.work.ctx.threads, 'resume').mockResolvedValue(undefined as never)
    const before = rig.pushes.filter((p) => (p as { push: string }).push === 'work.outbox.request').length
    const { request } = await rig.rpc<{ request: OutboxRequest }>('work.outbox.decide', { request: id, receipts: drawn.rows.map((row) => row.receipt!), discard: [drawn.rows[1]!.receipt!] })
    expect(sent.map((s) => s.chat)).toEqual(['Staff'])
    expect(outboxHostOf(rig.work.ctx)!.store.byRef(items[1]!.ref)!.state).toBe('discarded')
    expect(request.state).toBe('answered')
    expect(rig.pushes.filter((p) => (p as { push: string }).push === 'work.outbox.request').length - before).toBeGreaterThanOrEqual(2)
  })
})

describe('every kind goes from the card', () => {
  it('runs live acts one at a time in the thread\'s order; one whose screen moved goes out of date alone, the rest go on', async () => {
    // Held as a live screen's act is: by the Outbox's own hold, with the state the computer service gives it.
    const live = (chat: string) => outboxHostOf(rig.work.ctx)!.outbox.wire(outboxHostOf(rig.work.ctx)!.outbox.hold({ kind: 'teams.post', sessionId: 't-work', payload: { chat, text: `to ${chat}` }, state: 'live' }).row)
    const items = [live('Staff'), live('Coaches'), live('Captains')]
    fails = { Coaches: new ActStale('the window no longer holds what was shown when this was held') }
    const r = await call('outbox_request', { items: items.map((i) => ({ ref: `#${i.n}`, do: 'send' })) })
    const drawn = await card(asked(r))
    expect(drawn.rows.map((row) => row.item?.state)).toEqual(['live', 'live', 'live'])
    // every row may be pressed: a live act has its receipt like any other
    expect(drawn.rows.map((row) => !!row.receipt)).toEqual([true, true, true])
    let running = 0
    let most = 0
    const kind = pillar.acts![0]!
    const execute = kind.execute
    kind.execute = (async (...a: unknown[]) => {
      most = Math.max(most, ++running)
      await new Promise((r) => setTimeout(r, 5))
      try {
        return await (execute as (...a: unknown[]) => Promise<unknown>)(...a)
      } finally {
        running--
      }
    }) as never
    vi.spyOn(rig.work.ctx.threads, 'resume').mockResolvedValue(undefined as never)
    const { request } = await press(drawn.id, drawn.rows.map((row) => row.receipt!))
    kind.execute = execute
    expect(most).toBe(1)
    expect(sent.map((s) => s.chat)).toEqual(['Staff', 'Captains'])
    expect(request.rows.map((row) => row.item?.state)).toEqual(['sent', 'stale', 'sent'])
  })
})

describe('what a held act deletes', () => {
  it('rides on the item, in the list and on the card, read from the payload: a trash and a move off a drive with no bin', async () => {
    const hold = (payload: Record<string, unknown>) => rig.work.ctx.held.create({ kind: 'file.act', sessionId: 't-work', payload }) as OutboxItem
    const trash = hold({ verb: 'trash', things: [{ name: 'a' }, { name: 'b' }] })
    const off = hold({ verb: 'move', noBin: 'R:', things: [{ name: 'c', folder: true }], request: { refs: [{ at: 'file', host: 'env_pc', path: '/c' }], to: { at: 'file', host: 'env_pc', path: '/d' } } })
    const rename = hold({ verb: 'rename', things: [{ name: 'e' }] })
    const listed = (await rig.rpc<{ items: OutboxItem[] }>('work.outbox.list', { show: 'waiting' })).items
    const of = (i: OutboxItem) => listed.find((l) => l.ref.id === i.ref.id)!.deletes
    expect(of(trash)).toEqual({ count: 2, forGood: 0, how: 'delete', noun: 'file' })
    expect(of(off)).toEqual({ count: 1, forGood: 1, how: 'move', noun: 'folder', off: 'R:' })
    expect(of(rename)).toBeUndefined()
    const r = await call('outbox_request', { items: [trash, off, rename].map((i) => ({ ref: `#${i.n}`, do: 'send' })) })
    expect((await card(asked(r))).rows.map((row) => row.item?.deletes?.how ?? null)).toEqual(['delete', 'move', null])
  })
})

describe('a thread reads why its own item did not go', () => {
  it('outbox_list gives its own failed item his Outbox\'s reason, and "may or may not have gone"; another thread\'s keeps its reason to him', async () => {
    rig.thread('t-peer', { scope: 'work', workspaceId: 'ws-purdue' } as Partial<SessionMeta>)
    const items = [post('Staff'), post('Coaches'), post('Captains', 't-peer')]
    fails = { Staff: new ActNotSent('Teams refused the post: the chat is archived.'), Coaches: new Error('Teams did not say whether it posted.'), Captains: new ActNotSent('Teams refused the post to Secret plans.') }
    await rig.rpc('work.outbox.decide', { items: items.map((i) => ({ ref: i.ref, do: 'send', rev: i.updatedAt })) })
    expect(text(await call('outbox_list', {}))).toBe(
      '#1 · Post in Staff · failed · this thread · Not sent. Teams refused the post: the chat is archived.\n' +
        '#2 · Post in Coaches · may or may not have gone · this thread · It may or may not have gone; he checks before it is sent again. Teams did not say whether it posted.'
    )
    const job = text(await call('outbox_list', { scope: 'workspace' }))
    expect(job).toContain('#3 · Post in Captains · failed · another thread')
    expect(job).not.toContain('Secret plans')
  })
})

describe('the second review\'s cases', () => {
  it('an item whose thread moved to another job is never sent from the request', async () => {
    rig.workspace('ws-cosmic', { sector: 'cosmic' } as never)
    rig.thread('t-sub', { scope: 'work', workspaceId: 'ws-purdue', parentId: 't-work' } as Partial<SessionMeta>)
    const items = ['Staff', 'Coaches'].map((c) => post(c, 't-sub'))
    rig.say('t-work', 'send both posts')
    const r = await call('outbox_request', { items: items.map((i) => ({ ref: `#${i.n}`, do: 'send' })), quote: 'send both posts' })
    expect(r.isError, text(r)).toBeUndefined()
    const id = asked(r)
    const drawn = await card(id)
    rig.thread('t-sub', { scope: 'work', workspaceId: 'ws-cosmic', parentId: 't-work' } as Partial<SessionMeta>)
    const { request } = await press(id, drawn.rows.map((row) => row.receipt!))
    expect(sent).toEqual([])
    // checked before the claim, and again inside each item's lock: here the whole request ends at once
    expect(request.state).toBe('void')
  })

  it('a discard from an older view is refused', async () => {
    const a = post('Staff')
    outboxHostOf(rig.work.ctx)!.store.edit((a.ref as { id: string }).id, { payload: { chat: 'Staff', text: 'moved' }, summary: 'Post in Staff', verb: 'Post' })
    await expect(rig.rpc('work.outbox.discard', { ref: a.ref, rev: a.updatedAt })).rejects.toThrow(/changed since/)
  })

  it('every open request is told again at start without his quote', async () => {
    await threeAsked()
    rig.tells.length = 0
    outboxHostOf(rig.work.ctx)!.requests.retell()
    expect(rig.tells).toEqual([expect.objectContaining({ kind: 'outbox.request', title: 'Asked: Post 3 messages' })])
    expect(rig.tells[0]!.detail).toBeUndefined()
  })
})

describe('a grant he earns on the card', () => {
  // A Discord Remove held on the VM, as computerGrant.test.ts draws it: each asked for on a card of its own.
  const remove = (element: number) =>
    outboxHostOf(rig.work.ctx)!.outbox.hold({
      kind: 'computer.act',
      sessionId: 't-work',
      state: 'live',
      payload: { tool: 'computer_act', args: { app: 'Discord', action: 'left_click', element }, app: { name: 'Discord', bundleId: 'discord.exe' }, window: 'Roles | Purdue Esports - Discord', why: 'screen', label: 'Remove', title: 'Remove in Discord', read: { step: 0, why: 'control', label: 'Remove', on: 'button "Remove"' }, picture: null, mark: 'm', targets: [], via: 'vm', thread: 't-work' }
    }).row
  const askFor = async (rows: { n: number }[]) => asked(await call('outbox_request', { items: rows.map((r) => ({ ref: `#${r.n}`, do: 'send' })) }))
  beforeEach(async () => {
    const { configureHeldComputer } = await import('../../computer/run')
    configureHeldComputer('vm', { unavailable: () => null, run: async () => ({ steps: ['clicked Remove'], shots: [], body: null, isError: false }) })
  })
  afterEach(async () => {
    const { configureHeldComputer } = await import('../../computer/run')
    configureHeldComputer('vm', null)
  })

  it('one row pressed alone counts as his press: the third offers the grant on the card he pressed, and on the next card that asks the same', async () => {
    let last: OutboxRequest | null = null
    for (let i = 0; i < 3; i++) {
      const id = await askFor([remove(100 + i)])
      const shown = await card(id)
      last = (await press(id, [shown.rows[0]!.receipt!])).request
      if (i < 2) expect(last.offer, `press ${i + 1}`).toBeUndefined()
    }
    expect((await card(last!.id)).offer).toMatchObject({ kind: 'computer.act', count: 3, label: 'Remove in Discord, window "Roles | Purdue Esports - Discord", in this thread' })
    // the next Remove's card carries the same offer, before he presses it
    const next = await card(await askFor([remove(200)]))
    expect(next.offer?.id).toBe((await card(last!.id)).offer!.id)
  })

  it('rows pressed together are one gesture and earn nothing', async () => {
    const id = await askFor([remove(1), remove(2), remove(3)])
    const shown = await card(id)
    const done = (await press(id, shown.rows.map((r) => r.receipt!))).request
    expect(done.offer).toBeUndefined()
    expect((await rig.rpc<{ offers: unknown[] }>('work.outbox.offers', {})).offers).toEqual([])
  })
})
