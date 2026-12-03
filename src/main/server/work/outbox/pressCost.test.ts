import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { OutboxItem } from '@shared/contract-work-outbox'
import type { ClientRequest } from '@shared/contract'
import { LOCAL_PRINCIPAL } from '@shared/capabilities'
import { WORK_SETTING_KEY } from '@shared/work'
import { openDb, Store } from '../../db'
import { SessionRegistry } from '../../sessions'
import { startWork, type Work } from '../ctx'
import { WORK_MODULES, type ActKindDef, type WorkModule } from '../modules'
import { Outbox } from './outbox'
import { outbox as outboxModule } from './index'

/**
 * What a press costs the host's loop (docs/agents/work-outbox.md "What a press costs the host"), on the real registry
 * and Work's own mount, seeded to the box's shape: thousands of threads, Work roots with subagents, 60 held items.
 * On Dec 2 one discard held the box's loop 2 s and a press of 25 held it 114 s on a copy of its database: every row
 * change rebuilt the thread records' held map, and the build re-entered itself through each root's decoration.
 */

vi.mock('../../drivers', () => ({ BUILT_IN_DRIVERS: {} }))

/** The box's budgets: one discard, and the longest the loop is held at a stretch while a press of 25 runs. */
const DISCARD_MS = 50
const BLOCK_MS = 100
const ROOTS = 1_500
const CHILDREN = 3
const HELD = 60

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let work: Work
const pillar: WorkModule = {
  id: 'browser',
  ensure() {},
  acts: [
    {
      kind: 'teams.post',
      store: 'host',
      payload: z.object({ chat: z.string() }),
      words: (p: { chat: string }) => ({ summary: `Post in ${p.chat}`, verb: 'Post' }),
      // As a file.act whose host is out of reach: a round trip, then a failure.
      execute: async () => {
        await new Promise((r) => setTimeout(r, 2))
        throw new Error('That computer did not answer')
      }
    } as unknown as ActKindDef
  ]
}

const rpc = async <T,>(method: string, params: unknown): Promise<T> => {
  const answer = await work.handle({ id: '1', method, params } as ClientRequest, LOCAL_PRINCIPAL)
  if (!answer.handled) throw new Error(`${method} not handled`)
  return answer.result as T
}

/** The longest stretch the loop went without a turn while `run` ran, read from a 1 ms timer's gaps. */
async function longestBlock<T>(run: () => Promise<T>): Promise<{ result: T; ms: number; block: number }> {
  let last = performance.now()
  let block = 0
  const tick = setInterval(() => {
    const now = performance.now()
    block = Math.max(block, now - last)
    last = now
  }, 1)
  const started = performance.now()
  try {
    const result = await run()
    const ms = performance.now() - started
    block = Math.max(block, performance.now() - last)
    return { result, ms, block }
  } finally {
    clearInterval(tick)
  }
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'tc-work-press-cost-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('workspace.root', root)
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
  registry = new SessionRegistry(store)
  const path = join(root, 'Work', 'purdue')
  mkdirSync(path, { recursive: true })
  const job = await registry.createWorkspace(path, 'Purdue', { kind: 'work', sector: 'purdue' })
  const template = await registry.create({ scope: 'work', threadType: 'chat', workspaceId: null, provider: 'claude' })
  const row = store.getSession(template.id)!
  db.exec('BEGIN')
  for (let r = 0; r < ROOTS; r++) {
    store.insertSession({ ...row, id: `root-${r}`, workspaceId: job.id, parentId: null })
    for (let c = 0; c < CHILDREN; c++) store.insertSession({ ...row, id: `child-${r}-${c}`, workspaceId: job.id, parentId: `root-${r}` })
  }
  db.exec('COMMIT')
  WORK_MODULES.splice(0, WORK_MODULES.length, outboxModule, pillar)
  work = startWork({ db, store, registry, environmentId: 'env_box', dataDir: root, log: () => {} }, [...WORK_MODULES])
  for (let i = 0; i < HELD; i++) work.ctx.held.create({ kind: 'teams.post' as never, sessionId: `child-${i * 7}-1`, payload: { chat: `chat ${i}` } })
  // The tells' sync after the holds, as on a box that has run a while.
  await new Promise((r) => setTimeout(r, 1_200))
})
afterEach(async () => {
  WORK_MODULES.splice(0, WORK_MODULES.length)
  work.close()
  await registry.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
})

describe('a press on a box of thousands of threads', () => {
  it('discards one item inside its budget, reading the Outbox a handful of times', async () => {
    const [item] = (await rpc<{ items: OutboxItem[] }>('work.outbox.list', { show: 'waiting' })).items
    // A window's session list, so a root's meta is decorated as it is for his.
    registry.onMeta(() => {})
    const reads = vi.spyOn(Outbox.prototype, 'list')
    const { result, ms } = await longestBlock(() => rpc<OutboxItem>('work.outbox.discard', { ref: item!.ref, rev: item!.updatedAt }))
    expect(result.state).toBe('discarded')
    expect(reads.mock.calls.length).toBeLessThanOrEqual(4)
    expect(ms).toBeLessThan(DISCARD_MS)
  })

  it('presses 25 with the loop never held past its budget, each row ending as the press left it', async () => {
    const items = (await rpc<{ items: OutboxItem[] }>('work.outbox.list', { show: 'waiting' })).items.slice(0, 25)
    registry.onMeta(() => {})
    const reads = vi.spyOn(Outbox.prototype, 'list')
    const { result, block } = await longestBlock(() => rpc<{ results: { ok: boolean; item?: OutboxItem }[] }>('work.outbox.decide', { items: items.map((i) => ({ ref: i.ref, do: 'send', rev: i.updatedAt })) }))
    expect(result.results).toHaveLength(25)
    expect(result.results.every((r) => !r.ok && r.item?.state === 'failed')).toBe(true)
    // Each item's claim and end say its root again once each: no read of the whole list per item beyond that.
    expect(reads.mock.calls.length).toBeLessThanOrEqual(25 * 2 + 4)
    expect(block).toBeLessThan(BLOCK_MS)
  })
})
