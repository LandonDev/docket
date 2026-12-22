import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { OutboxItem, OutboxRequest } from '@shared/contract-work-outbox'
import type { SessionMeta } from '@shared/events'
import type { ActKindDef, WorkModule } from '../modules'
import { outbox as outboxModule, NOT_A_PERSON } from './index'
import { outboxHostOf } from './ctx'
import { AUTO_MOVED, AUTO_UNSEEN } from './outbox'
import { approveKey, cast, makeRig, readKey, type Rig } from './rig'
import { ASK_AUTO, AUTO_WHY, requestTools } from './requests'
import { ActNotSent } from './kinds'
import { heldReceipt } from './words'

/**
 * His "Approve everything automatically", per job (docs/agents/work-outbox.md "Approve everything automatically"):
 * only his press turns it on or off; on, each held act of that job goes as it is held, through the same claim and run
 * his press makes, and what waited goes when it comes on; off, nothing is different from before.
 */

let rig: Rig
let sent: { chat: string; text: string }[]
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
  pillar = { id: 'browser', ensure() {}, acts: [kind as unknown as ActKindDef] }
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
const row = (item: OutboxItem) => outboxHostOf(rig.work.ctx)!.store.byRef(item.ref)!
// Turning on names how many waiting items the question showed, as his window does (read from the host at the press).
const setAuto = (on: boolean, by?: Parameters<Rig['rpc']>[2], workspaceId = 'ws-purdue') => rig.rpc<{ on: boolean; released: number }>('work.outbox.setAuto', { workspaceId, on, ...(on ? { shown: outboxHostOf(rig.work.ctx)!.outbox.autoWaiting(workspaceId).map((i) => ({ ref: i.ref, rev: i.updatedAt })) } : {}) }, by)
const settle = async () => {
  for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 5))
}

describe('approve everything automatically, for one job', () => {
  it('off by default: a held act waits, as before', async () => {
    const a = post('Staff')
    await settle()
    expect(row(a).state).toBe('held')
    expect((await rig.rpc<{ workspaces: unknown[] }>('work.outbox.auto', {})).workspaces).toEqual([])
  })

  it("on, a draft a thread of the job made on another computer still waits for his press on it (lifeos/far.ts), and goes on that press", async () => {
    await setAuto(true)
    const id = rig.lifeos.draft({ to: ['dana@purdue.edu'], subject: 'From the other computer', threadId: 'env_mac:t-far', workspaceId: 'ws-purdue' })
    rig.lifeos.fire()
    await settle()
    const item = outboxHostOf(rig.work.ctx)!.outbox.list({ show: 'waiting' }).items.find((i) => i.ref.id === id)!
    expect(item).toMatchObject({ state: 'held', pressOnly: true, workspaceId: 'ws-purdue', sessionId: null })
    expect(rig.lifeos.calls.filter((c) => c.fn === 'compose:send')).toEqual([])
    await rig.rpc('work.outbox.send', { ref: item.ref, rev: item.updatedAt })
    expect(rig.lifeos.calls.filter((c) => c.fn === 'compose:send')).toHaveLength(1)
  })

  it('on, what waited goes at once, oldest first; a new hold goes as it is held, by auto, and the thread is told so', async () => {
    const a = post('Staff')
    const b = post('Coaches')
    expect(await setAuto(true)).toEqual({ on: true, released: 2 })
    await settle()
    expect(sent.map((s) => s.chat)).toEqual(['Staff', 'Coaches'])
    expect(row(a)).toMatchObject({ state: 'sent', decidedBy: 'auto', via: 'auto' })
    expect(row(b)).toMatchObject({ state: 'sent', decidedBy: 'auto' })
    const c = post('Captains')
    expect(heldReceipt(c)).toMatch(/^Approved automatically by the owner's setting: item \d+ \(Post in Captains\) is being carried out now\./)
    await settle()
    expect(row(c)).toMatchObject({ state: 'sent', decidedBy: 'auto', via: 'auto' })
    expect(rig.pushes.filter((p) => (p as { push: string }).push === 'work.outbox.auto')).toEqual([{ push: 'work.outbox.auto', workspaceId: 'ws-purdue', on: true }])
  })

  it('off stops at once: the next hold waits on his press', async () => {
    await setAuto(true)
    await setAuto(false)
    const a = post('Staff')
    await settle()
    expect(row(a).state).toBe('held')
    expect(sent).toEqual([])
  })

  it('a failure still fails and waits on him; another job is not touched', async () => {
    rig.workspace('ws-cosmic', { kind: 'work', sector: 'cosmic' } as never)
    rig.thread('t-cosmic', { scope: 'work', workspaceId: 'ws-cosmic' } as Partial<SessionMeta>)
    await setAuto(true)
    fails = { Staff: new ActNotSent('Teams refused the post: the chat is archived.') }
    const a = post('Staff')
    const other = post('Devs', 't-cosmic')
    await settle()
    expect(row(a)).toMatchObject({ state: 'failed', error: 'Teams refused the post: the chat is archived.' })
    expect(row(other).state).toBe('held')
  })

  it('turns on only for what his question showed: none named, one more, or another in one\'s place turns nothing on', async () => {
    const a = post('Staff')
    const seen = (items: OutboxItem[]) => items.map((i) => ({ ref: i.ref, rev: row(i).updatedAt }))
    const turnOn = (shown?: { ref: OutboxItem['ref']; rev: number }[]) => rig.rpc<{ on: boolean; released: number }>('work.outbox.setAuto', { workspaceId: 'ws-purdue', on: true, ...(shown ? { shown } : {}) })
    await expect(turnOn()).rejects.toThrow(AUTO_UNSEEN)
    // The question showed one item; a second was held while it stood open.
    const b = post('Coaches')
    await expect(turnOn(seen([a]))).rejects.toThrow(AUTO_MOVED)
    // The same count, but another item in one's place: the first was discarded and a third held.
    await rig.rpc('work.outbox.discard', { ref: a.ref })
    const c = post('Captains')
    await expect(turnOn(seen([a, b]))).rejects.toThrow(AUTO_MOVED)
    expect((await rig.rpc<{ workspaces: unknown[] }>('work.outbox.auto', {})).workspaces).toEqual([])
    expect(row(b).state).toBe('held')
    expect(await turnOn(seen([b, c]))).toMatchObject({ on: true, released: 2 })
  })

  it('only his press turns it on: a thread, an MCP key, a read key and another host cannot; no tool names it', async () => {
    const req = { id: '1', method: 'work.outbox.setAuto', params: { workspaceId: 'ws-purdue', on: true } } as never
    for (const by of [{ kind: 'model', caps: ['approve'], sessionId: 't-work' }, { kind: 'remote', caps: ['read', 'approve'], audience: 'mcp' }, { kind: 'peer', caps: ['read', 'approve', 'admin'] }])
      await expect(outboxModule.handle!(req, rig.work.ctx, by as never)).rejects.toThrow()
    await expect(setAuto(true, readKey)).rejects.toThrow()
    expect((await rig.rpc<{ workspaces: unknown[] }>('work.outbox.auto', {})).workspaces).toEqual([])
    expect(requestTools().map((t) => t.name)).toEqual(['outbox_list', 'outbox_request'])
    // his phone with an approve key may
    expect(await setAuto(true, approveKey)).toMatchObject({ on: true })
    expect(NOT_A_PERSON).toBeTruthy()
  })

  it('on, an open card folds to "Approving automatically" and a new ask draws none', async () => {
    const a = post('Staff')
    const call = (tool: string, args: unknown) => rig.work.tools.call(rig.sessions.get('t-work')!, tool, args, signal)
    const r = await call('outbox_request', { items: [{ ref: `#${a.n}`, do: 'send' }] })
    const id = (r.structuredContent as { outboxRequest: { id: string } }).outboxRequest.id
    vi.spyOn(rig.work.ctx.threads, 'resume').mockResolvedValue(undefined as never)
    await setAuto(true)
    await settle()
    const card = await rig.rpc<OutboxRequest>('work.outbox.request.get', { id })
    expect(card).toMatchObject({ state: 'void', why: AUTO_WHY })
    expect(row(a).state).toBe('sent')
    const again = await call('outbox_request', { items: [{ ref: `#${post('Coaches').n}`, do: 'send' }] })
    expect((again.content as { text: string }[])[0]!.text).toBe(ASK_AUTO)
  })
})
