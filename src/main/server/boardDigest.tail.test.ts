import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BatchState } from '@shared/contract-batch'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { BOARD_TAIL_ROWS, hostBoardDigests, type BoardPush } from './boardDigest'
import { openDb, Store, type EventRow } from './db'

const piece = (text: string): AgentEvent => ({ type: 'assistant-text', text, delta: true })
const words = (text: string): AgentEvent => ({ type: 'assistant-text', text, delta: false })
const status = (s: 'running' | 'waiting'): AgentEvent => ({ type: 'status', status: s })
const question = (requestId: string, text: string): AgentEvent => ({ type: 'question-request', requestId, questions: [{ question: text, options: [] }] }) as never

const settle = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve()
}

/** A master's first open over a child with these rows: the digest it ends on, and the rows its tail read brought. */
async function firstOpen(events: AgentEvent[], during?: (say: (event: AgentEvent) => void) => void) {
  const store = new Store(openDb(':memory:'))
  for (const event of events) store.appendEvent('c', event)
  store.flushEvents()
  const read = store.readRows.bind(store)
  const reads: EventRow[] = []
  let listener: (row: EventRow) => void = () => {}
  vi.spyOn(store, 'readRows').mockImplementation(async (...args) => {
    const rows = await read(...args)
    reads.push(...rows)
    during?.((event) => listener(store.appendEvent('c', event)))
    return rows
  })
  const base = { parentId: null, archived: false, createdAt: 1, title: 'T', threadType: 'implementation' }
  const sessions = [
    { ...base, id: 'm', isMaster: true, status: 'watching' },
    { ...base, id: 'c', masterId: 'm', status: 'waiting' }
  ] as unknown as SessionMeta[]
  const digests = hostBoardDigests(
    {
      batchChildren: (id: string) => sessions.filter((s) => s.masterId === id),
      get: (id: string) => sessions.find((s) => s.id === id) ?? null,
      masterOf: (id: string) => sessions.find((s) => s.id === id)?.masterId ?? null,
      todoListOf: () => null,
      onEvent: (fn: (row: EventRow) => void) => ((listener = fn), () => {}),
      onMeta: () => () => {},
      notes: { onChange: () => () => {} },
      scheduler: { afterState: () => ({ met: true }) }
    } as never,
    store,
    () => true
  )
  const detach = digests.attach()
  const pushes: BoardPush[] = []
  digests.onPush((p) => pushes.push(p))
  const state = () => ({}) as BatchState
  await digests.board('m', state)
  await settle()
  digests.flush()
  const digest = (await digests.board('m', state)).digests.c
  detach()
  return { digest, pushed: pushes.at(-1)?.digest, reads }
}

/** `rows` with `count` streamed pieces before each. */
const withPieces = (rows: AgentEvent[], count: number): AgentEvent[] =>
  rows.flatMap((row) => [...Array.from({ length: count }, (_, i) => piece(`piece ${i}`)), row])

describe("a master board's first read of a child's tail", () => {
  afterEach(() => vi.useRealTimers())
  const fixTime = (): void => void vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 })

  it('answers the same digest with streamed pieces as without, and reads none of them', async () => {
    fixTime()
    const rows = [status('running'), words('Read the parser.'), question('q1', 'Which one?'), words('Built it.\nMore.'), status('waiting')]
    const plain = await firstOpen(rows)
    const streamed = await firstOpen(withPieces(rows, 20))
    expect(streamed.digest).toEqual(plain.digest)
    expect(streamed.pushed).toEqual(plain.pushed)
    expect(plain.digest).toMatchObject({ last: 'Built it.', question: 'Which one?' })
    expect(streamed.reads.map((r) => r.event)).toEqual(rows)
  })

  it('a tail of only pieces reads nothing, and looks no further back than its window', async () => {
    const { digest, reads } = await firstOpen([words('Long ago.'), ...Array.from({ length: BOARD_TAIL_ROWS }, () => piece('x'))])
    expect(reads).toEqual([])
    expect(digest?.last).toBeUndefined()
  })

  it('a row with no `delta` counts', async () => {
    const { digest } = await firstOpen([piece('St'), { type: 'assistant-text', text: 'Step 1.' } as never, piece('x')])
    expect(digest?.last).toBe('Step 1.')
  })

  it('a status and a question between pieces are kept', async () => {
    const { digest, reads } = await firstOpen([piece('a'), status('waiting'), piece('b'), question('q1', 'Which one?'), piece('c')])
    expect(reads.map((r) => r.event.type)).toEqual(['status', 'question-request'])
    expect(digest).toMatchObject({ question: 'Which one?', since: reads[0]!.ts })
  })

  it('rows that land while the tail is read are folded once it is in', async () => {
    const { digest } = await firstOpen([words('Before.'), question('q1', 'Which one?'), piece('a')], (say) => {
      say(piece('Af'))
      say({ type: 'question-resolved', requestId: 'q1' } as never)
      say(words('After.'))
      say(question('q2', 'Which other?'))
      say(piece('Mo'))
    })
    expect(digest).toMatchObject({ last: 'After.', question: 'Which other?' })
  })
})
