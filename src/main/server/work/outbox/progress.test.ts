import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { OutboxItem } from '@shared/contract-work-outbox'
import type { ActCtx, ActKindDef, WorkModule } from '../modules'
import { outbox as outboxModule } from './index'
import { PROGRESS_MS } from './outbox'
import { cast, makeRig, type Rig } from './rig'

/**
 * How far a running press has got (docs/agents/work-outbox.md "How far a press has got"): said in a push of its own a
 * few times a second, laid on the row when it is listed meanwhile, gone when it ends; never a row's change or a store
 * write, so a press of many pieces rebuilds nothing (F-outbox-loop-block.md).
 */

let rig: Rig
let pillar: WorkModule
/** the running press's own hand: each call says one more piece, then it waits for the test to let it end */
let step: ((done: number) => void) | null
let finish: (() => void) | null

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  step = null
  finish = null
  const kind: ActKindDef<{ file: string }, never> = {
    kind: 'teams.post',
    store: 'host',
    payload: z.object({ file: z.string() }),
    words: (p) => ({ summary: `Copy ${p.file}`, verb: 'Copy' }),
    execute: (p, act: ActCtx) =>
      new Promise((resolve) => {
        step = (done) => act.progress?.({ done, total: 9 * 1024 * 1024, unit: 'bytes' })
        finish = () => resolve({ summary: `Copied: ${p.file}.` })
      })
  }
  pillar = { id: 'browser', ensure() {}, acts: [kind as unknown as ActKindDef] }
  rig = await makeRig({ modules: [outboxModule, pillar] })
  const { WORK_MODULES } = await import('../modules')
  WORK_MODULES.push(pillar)
  cast(rig)
})
afterEach(async () => {
  vi.useRealTimers()
  const { WORK_MODULES } = await import('../modules')
  WORK_MODULES.splice(WORK_MODULES.indexOf(pillar), 1)
  await rig.close()
})

const progressPushes = () => rig.pushes.filter((p) => (p as { push: string }).push === 'work.outbox.progress') as unknown as { ref: { id: string }; progress: { done: number } }[]

describe('how far a running press has got', () => {
  it('is said a few times a second in its own push, laid on the row while it runs, and gone at its end, with no row change between', async () => {
    const item = rig.work.ctx.held.create({ kind: 'teams.post', sessionId: 't-work', payload: { file: 'Roster.xlsx' } }) as OutboxItem
    const going = rig.rpc<OutboxItem>('work.outbox.send', { ref: item.ref })
    await vi.waitFor(() => expect(step).not.toBeNull())
    const rowPushes = (): number => rig.pushes.filter((p) => (p as { push: string }).push === 'work.outbox').length
    const before = rowPushes()
    // 400 pieces within one moment: one push says the first, none of the rest until PROGRESS_MS has gone by.
    for (let i = 1; i <= 400; i++) step!(i * 16 * 1024)
    expect(progressPushes().map((p) => p.progress.done)).toEqual([16 * 1024])
    vi.setSystemTime(Date.now() + PROGRESS_MS)
    step!(5 * 1024 * 1024)
    expect(progressPushes().map((p) => p.progress.done)).toEqual([16 * 1024, 5 * 1024 * 1024])
    // Its end is always said.
    step!(9 * 1024 * 1024)
    expect(progressPushes()).toHaveLength(3)
    // No row changed for any of it: the lists and the root's meta were not touched.
    expect(rowPushes()).toBe(before)
    // A window that lists it meanwhile reads it on the row.
    const listed = (await rig.rpc<{ items: OutboxItem[] }>('work.outbox.list', {})).items.find((i) => i.ref.id === item.ref.id)!
    expect(listed).toMatchObject({ state: 'sending', progress: { done: 9 * 1024 * 1024, total: 9 * 1024 * 1024, unit: 'bytes' } })
    finish!()
    expect(await going).toMatchObject({ state: 'sent' })
    const after = (await rig.rpc<{ items: OutboxItem[] }>('work.outbox.list', { show: 'all' })).items.find((i) => i.ref.id === item.ref.id)!
    expect(after.progress).toBeUndefined()
  })
})
