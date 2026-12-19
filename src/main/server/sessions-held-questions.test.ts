import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta, UserTextBy } from '@shared/events'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { storeWorkspaceKeys } from './workspaceKeys'
import { orchAnswerAgent, orchCheckAgent, setOrchestrationRegistry } from './orchestration'
import { cancelMirrors } from './mirror'

/**
 * The registry's door for a harness with no question tool of its own (sessions.ts askQuestions, the app bridge's
 * ask_user_question for agy): the card is the same question-request a driver raises, so Away, his message and a
 * master's answer_agent settle it, and the call gets the answers back. The driver here has no `answer`, as agy's
 * questions through the bridge are none of its own.
 */

interface Captured {
  emit: (e: AgentEvent) => void
  session: SessionMeta
}
const ctxs = new Map<string, Captured>()

vi.mock('./drivers', () => {
  const driver = (id: string) => ({
    id,
    start: async (ctx: Captured) => {
      ctxs.set(ctx.session.id, ctx)
      return { send: async () => {}, interrupt: () => {}, dispose: async () => {} }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: driver('claude'), codex: driver('codex') } }
})

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
const HIM: UserTextBy = { kind: 'owner' }
const away = { enabled: false, on: (): boolean => away.enabled, count: vi.fn() }

beforeEach(async () => {
  ctxs.clear()
  away.enabled = false
  root = await mkdtemp(join(tmpdir(), 'tc-held-questions-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  registry.away = away
  registry.awayKeyOf = storeWorkspaceKeys(store, 'env_test', () => [])
  setOrchestrationRegistry(registry)
  const ws = join(root, 'repo')
  await mkdir(ws)
  store.insertWorkspace({ id: 'ws1', name: 'repo', path: ws, git: false, createdAt: 1 })
  store.insertProject({ id: 'p1', workspaceId: 'ws1', name: 'app', mode: 'local', branch: null, cwd: ws, archived: false, createdAt: 1 })
})
afterEach(async () => {
  await registry.close()
  cancelMirrors()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 20))
const rows = (id: string): AgentEvent[] => store.eventsAfter(id, 0).map((r) => r.event)
const status = (id: string): string => store.getSession(id)!.status
const cards = (id: string): Extract<AgentEvent, { type: 'question-request' }>[] =>
  rows(id).filter((e): e is Extract<AgentEvent, { type: 'question-request' }> => e.type === 'question-request')
const resolved = (id: string): Extract<AgentEvent, { type: 'question-resolved' }>[] =>
  rows(id).filter((e): e is Extract<AgentEvent, { type: 'question-resolved' }> => e.type === 'question-resolved')
const decided = (id: string): string[] => rows(id).flatMap((e) => (e.type === 'notice' && e.away?.kind === 'question' ? [e.message] : []))

async function startThread(parentId?: string): Promise<string> {
  const s = await registry.create({ projectId: 'p1', threadType: 'implementation', provider: 'codex', ...(parentId ? { parentId } : {}) })
  await registry.send(s.id, 'build it', { by: HIM })
  await flush()
  ctxs.get(s.id)!.emit({ type: 'status', status: 'running' })
  return s.id
}

const QUESTIONS = [
  { question: 'Tabs or spaces?', header: 'Indent', multiSelect: false, allowFreeform: true, options: [{ label: 'Spaces (Recommended)' }, { label: 'Tabs' }] },
  { question: 'Which port?', header: 'Port', multiSelect: false, allowFreeform: true, options: [{ label: '3000' }, { label: '8080' }] }
]

describe('a question asked through the door', () => {
  it('opens a card he answers, and the call gets his answers; the thread waits, then runs on', async () => {
    const id = await startThread()
    const call = registry.askQuestions(id, QUESTIONS)
    await flush()
    const [card] = cards(id)
    expect(card).toMatchObject({ type: 'question-request', questions: QUESTIONS })
    expect(status(id)).toBe('waiting')
    expect(await registry.answer(id, card!.requestId, [['Tabs'], ['8080']])).toBe(true)
    expect(await call).toEqual([['Tabs'], ['8080']])
    expect(resolved(id)).toEqual([{ type: 'question-resolved', requestId: card!.requestId, answers: [['Tabs'], ['8080']] }])
    expect(status(id)).toBe('running')
  })

  it('while he is away, it is answered at once with the recommended options, one row each, and no card', async () => {
    away.enabled = true
    const id = await startThread()
    expect(await registry.askQuestions(id, QUESTIONS)).toEqual([['Spaces (Recommended)'], ['3000']])
    await flush()
    expect(cards(id)).toEqual([])
    expect(resolved(id)).toEqual([])
    expect(decided(id)).toEqual(['Decided without asking: Indent: Spaces', 'Decided without asking: Port: 3000'])
    expect(status(id)).toBe('running')
  })

  it('Away turned on while it waits answers the waiting call', async () => {
    const id = await startThread()
    const call = registry.askQuestions(id, QUESTIONS)
    await flush()
    away.enabled = true
    registry.awayChanged({ any: true, moved: true, has: () => true })
    expect(await call).toEqual([['Spaces (Recommended)'], ['3000']])
  })

  it("a master's answer_agent reads it as the subagent's pending question and answers the call", async () => {
    const parent = await startThread()
    const child = await startThread(parent)
    const call = registry.askQuestions(child, QUESTIONS)
    await flush()
    const checked = JSON.parse(await orchCheckAgent(registry.get(parent)!, child)) as { pending?: { kind: string; requestId: string } }
    expect(checked.pending).toMatchObject({ kind: 'question' })
    const word = await orchAnswerAgent(registry.get(parent)!, { agentId: child, requestId: checked.pending!.requestId, answers: [['Tabs'], ['3000']] })
    expect(word).toContain('answered')
    expect(await call).toEqual([['Tabs'], ['3000']])
  })

  it('a second card raised under a need he cleared shows as a need again, though the status never moved', async () => {
    const id = await startThread()
    void registry.askQuestions(id, QUESTIONS)
    await flush()
    registry.clearNeed([{ sessionId: id, own: 'waiting', sends: ['item-1'] }])
    expect(store.getSession(id)?.clearedNeed).toMatchObject({ own: 'waiting', sends: ['item-1'] })
    const heard: (string | undefined)[] = []
    const off = registry.onMeta((meta, producer) => {
      if (meta.id === id && producer === 'read') heard.push(meta.clearedNeed?.own)
    })
    // A second question through the door: the first is still open, so the thread only stays waiting.
    void registry.askQuestions(id, QUESTIONS.slice(1))
    await flush()
    expect(cards(id)).toHaveLength(2)
    expect(status(id)).toBe('waiting')
    expect(store.getSession(id)?.clearedNeed).toEqual({ at: expect.any(Number), sends: ['item-1'] })
    expect(heard).toEqual([undefined])
    // The same for an approval the driver raises.
    registry.clearNeed([{ sessionId: id, own: 'waiting' }])
    expect(store.getSession(id)?.clearedNeed?.own).toBe('waiting')
    ctxs.get(id)!.emit({ type: 'approval-request', requestId: 'ap-2', toolName: 'Bash', input: { command: 'ls' } })
    await flush()
    expect(status(id)).toBe('waiting')
    expect(store.getSession(id)?.clearedNeed?.own).toBeUndefined()
    // A row that is no card leaves his clear alone.
    registry.clearNeed([{ sessionId: id, own: 'waiting' }])
    ctxs.get(id)!.emit({ type: 'assistant-text', text: 'still here', delta: false, msgId: 'm9', blockIndex: 0 })
    await flush()
    expect(store.getSession(id)?.clearedNeed?.own).toBe('waiting')
    off()
  })

  it('his message into the thread answers the card with his words', async () => {
    const id = await startThread()
    const call = registry.askQuestions(id, QUESTIONS)
    await flush()
    expect(registry.queueAdd(id, 'Tabs, on 3000', { steer: true, by: HIM }).kind).toBe('steered')
    const words = [['Tabs, on 3000'], ['Tabs, on 3000']]
    expect(await call).toEqual(words)
    expect(resolved(id)).toEqual([{ type: 'question-resolved', requestId: cards(id)[0]!.requestId, answers: words, via: 'message' }])
  })

  it("a call whose hold runs out says 'waiting' and leaves the card; the same questions asked again pick it up, with no new card", async () => {
    const id = await startThread()
    expect(await registry.askQuestions(id, QUESTIONS, { holdMs: 10 })).toBe('waiting')
    expect(cards(id)).toHaveLength(1)
    expect(status(id)).toBe('waiting')
    const again = registry.askQuestions(id, QUESTIONS, { holdMs: 5_000 })
    await flush()
    expect(cards(id)).toHaveLength(1)
    await registry.answer(id, cards(id)[0]!.requestId, [['Tabs'], ['3000']])
    expect(await again).toEqual([['Tabs'], ['3000']])
  })

  it('answers that come between two calls are kept for the call that asks again', async () => {
    const id = await startThread()
    expect(await registry.askQuestions(id, QUESTIONS, { holdMs: 10 })).toBe('waiting')
    expect(await registry.answer(id, cards(id)[0]!.requestId, [['Tabs'], ['3000']])).toBe(true)
    expect(resolved(id)).toHaveLength(1)
    expect(status(id)).toBe('running')
    expect(await registry.askQuestions(id, QUESTIONS, { holdMs: 10 })).toEqual([['Tabs'], ['3000']])
    expect(cards(id)).toHaveLength(1)
  })

  it('a cancelled call lets go and the card stays; the turn ending under it ends the call with no answer', async () => {
    const id = await startThread()
    const control = new AbortController()
    const call = registry.askQuestions(id, QUESTIONS, { signal: control.signal })
    await flush()
    control.abort()
    expect(await call).toBeNull()
    expect(resolved(id)).toEqual([])
    const next = registry.askQuestions(id, QUESTIONS)
    await flush()
    ctxs.get(id)!.emit({ type: 'status', status: 'idle' })
    expect(await next).toBeNull()
    expect(resolved(id)).toEqual([])
  })
})
