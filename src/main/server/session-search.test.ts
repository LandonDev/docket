import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openDb, Store } from './db'
import type { SessionMeta } from '@shared/events'

let root: string
let db: ReturnType<typeof openDb>
let store: Store
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-search-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
})
afterEach(async () => {
  db.close()
  await rm(root, { recursive: true, force: true })
})

function meta(id: string, workspaceId: string): SessionMeta {
  const now = Date.now()
  return {
    id,
    parentId: null,
    projectId: null,
    workspaceId,
    threadType: 'chat',
    planPath: null,
    provider: 'claude',
    model: 'm',
    reasoning: 'medium',
    agentType: 'orchestrator',
    title: 'Untitled',
    cwd: root,
    status: 'idle',
    archived: false,
    pinned: false,
    permission: 'default',
    fast: false,
    ultrafast: false,
    context1m: false,
    busySince: null,
    pausedAt: null,
    frozenActiveElapsed: 0,
    threadRules: null,
    nativeId: null,
    createdAt: now,
    updatedAt: now
  } as unknown as SessionMeta
}

it('finds user and assistant text rows, skipping deltas and nested output', async () => {
  store.insertSession(meta('a', 'w1'))
  store.insertSession(meta('b', 'w2'))
  store.appendEvent('a', { type: 'user-text', text: 'Please rename the Zebra widget' })
  store.appendEvent('a', { type: 'assistant-text', text: 'Zeb', delta: true })
  store.appendEvent('a', { type: 'assistant-text', text: 'ra widget', delta: true })
  store.appendEvent('a', { type: 'assistant-text', text: 'Renamed the zebra widget.', delta: false })
  store.appendEvent('a', {
    type: 'assistant-text',
    text: 'subagent saw zebra too',
    delta: false,
    parentCallId: 'call-1'
  })
  store.appendEvent('b', { type: 'user-text', text: 'nothing here' })
  store.appendEvent('b', { type: 'assistant-text', text: 'ZEBRA in another workspace', delta: false })

  const all = await store.searchEvents({ query: 'zebra' })
  expect(all.truncated).toBe(false)
  expect(all.hits.map((h) => `${h.sessionId}:${h.seq}:${h.role}`).sort()).toEqual([
    'a:1:user',
    'a:4:assistant',
    'b:2:assistant'
  ])
  expect(all.hits.find((h) => h.seq === 1 && h.sessionId === 'a')?.snippet).toBe(
    'Please rename the Zebra widget'
  )

  const scoped = await store.searchEvents({ query: 'zebra', workspaceId: 'w2' })
  expect(scoped.hits).toHaveLength(1)
  expect(scoped.hits[0].sessionId).toBe('b')

  expect((await store.searchEvents({ query: '   ' })).hits).toEqual([])
})

it('caps results and reports truncation', async () => {
  store.insertSession(meta('a', 'w1'))
  for (let i = 0; i < 5; i++) store.appendEvent('a', { type: 'user-text', text: `needle ${i}` })
  const capped = await store.searchEvents({ query: 'needle', limit: 3 })
  expect(capped.hits).toHaveLength(3)
  expect(capped.truncated).toBe(true)
  expect((await store.searchEvents({ query: 'needle' })).truncated).toBe(false)
})

it("a thread's notes search beside its rows, ahead of them, scoped like them", async () => {
  store.insertSession(meta('a', 'w1'))
  store.insertSession(meta('b', 'w2'))
  store.appendEvent('a', { type: 'assistant-text', text: 'the gateway port is 8787', delta: false })
  store.setSessionNotes('a', '## Pointers\n\n- gateway.ts listens on the loopback port\n', 5)
  store.setSessionNotes('b', '## State\n\n- gateway refactor half done\n', 9)
  const all = await store.searchEvents({ query: 'gateway' })
  expect(all.hits.map((h) => `${h.sessionId}:${h.seq}:${h.source ?? h.role}`)).toEqual(['b:0:notes', 'a:0:notes', 'a:1:assistant'])
  expect(all.hits[1].snippet).toBe('## Pointers - gateway.ts listens on the loopback port')
  expect(all.hits[0].ts).toBe(9)
  const scoped = await store.searchEvents({ query: 'gateway', workspaceId: 'w2' })
  expect(scoped.hits.map((h) => h.sessionId)).toEqual(['b'])
  // Deleting the thread drops its notes row with it.
  store.deleteSessionTree('b')
  expect((await store.searchEvents({ query: 'gateway' })).hits.map((h) => h.sessionId)).toEqual(['a', 'a'])
  expect(store.getSessionNotes('b')).toBeNull()
})

it('a plain search gives notes and rows a full limit each, notes first; one held to threads or over the archive shares it', async () => {
  const ids = Array.from({ length: 300 }, (_, i) => `n${i}`)
  for (const [i, id] of ids.entries()) {
    store.insertSession(meta(id, 'w1'))
    store.setSessionNotes(id, `gateway note ${i}`, i)
  }
  store.appendEvent('n0', { type: 'user-text', text: 'the gateway again' })
  store.appendEvent('n1', { type: 'user-text', text: 'a gateway too' })
  const kinds = (hits: { source?: string }[]): string => hits.map((h) => (h.source === 'notes' ? 'n' : 'r')).join('')

  const plain = await store.searchEvents({ query: 'gateway' })
  expect(kinds(plain.hits)).toBe(`${'n'.repeat(200)}rr`)
  expect(plain.truncated).toBe(true)
  // Either list cut says so.
  expect(await store.searchEvents({ query: 'gateway again', limit: 1 })).toMatchObject({ hits: [{ sessionId: 'n0', seq: 1 }], truncated: false })
  store.appendEvent('n2', { type: 'user-text', text: 'me too' })
  expect(await store.searchEvents({ query: 'too', limit: 1 })).toMatchObject({ hits: [{ seq: 1 }], truncated: true })

  for (const held of [{ sessionIds: ids }, { archived: true }]) {
    const one = await store.searchEvents({ query: 'gateway', limit: 60, ...held })
    expect(kinds(one.hits)).toBe('n'.repeat(60))
    expect(one.truncated).toBe(true)
  }
  const few = await store.searchEvents({ query: 'gateway', limit: 3, sessionIds: ['n0', 'n1'] })
  expect(kinds(few.hits)).toBe('nnr')
  expect(few.truncated).toBe(true)
  expect(await store.searchEvents({ query: 'gateway', limit: 2, sessionIds: ['n5', 'n6'] })).toMatchObject({ hits: [{ sessionId: 'n6' }, { sessionId: 'n5' }], truncated: false })
})

it("an archived thread's note is found by a plain search at the phone's limit", async () => {
  store.insertSession({ ...meta('old', 'w1'), archived: true })
  store.setSessionNotes('old', 'the zebra decision', 5)
  store.moveToCold('old')
  expect((await store.searchEvents({ query: 'zebra', limit: 60 })).hits).toMatchObject([{ sessionId: 'old', seq: 0, source: 'notes' }])
})
