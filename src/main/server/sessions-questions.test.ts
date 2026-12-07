import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta, UserTextBy } from '@shared/events'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { MESSAGE_QUESTION_REPLY, UNASKED_QUESTION_REPLY } from './awayPrompts'
import { setOrchestrationRegistry } from './orchestration'
import { cancelMirrors } from './mirror'

/**
 * Question cards, the registry's side (docs/agents/away-from-computer.md
 * "Questions"): a question he has not answered stays open across a restart,
 * his message into a thread that waits on one answers it, and a thread whose
 * master said to ask nothing never raises one.
 */

interface Captured {
  emit: (e: AgentEvent) => void
  session: SessionMeta
}
const sends = new Map<string, string[]>()
/** What each harness was handed beside the text: the files, the steer. */
const extras = new Map<string, { attachments?: unknown[]; steerId?: string }[]>()
const ctxs = new Map<string, Captured>()
const answers: { sessionId: string; requestId: string; answers: string[][] | null }[] = []
/** resolves false: the driver has no resolver for the request. confirms: it says when the model read a steer (claude).
 *  refusesMidTurn: it takes no input while its turn runs (grok, cursor), after the first message.
 *  runsOnSteer: it says `running` as it takes a steer, before its send returns (codex).
 *  missesTurn: its steer could not enter the running turn and goes as a turn of its own (codex's refused turn/steer).
 *  diesOnce: its process is gone at the next send after the first, once (the registry boots a fresh one and sends again).
 *  sendGate: a send after the first returns only once this resolves (a slow hand-over). */
const knobs = { resolves: true, confirms: false, refusesMidTurn: false, runsOnSteer: false, missesTurn: false, diesOnce: false, sendGate: null as Promise<void> | null }

vi.mock('./drivers', () => {
  const driver = (id: string) => ({
    id,
    start: async (ctx: Captured) => {
      const sid = ctx.session.id
      ctxs.set(sid, ctx)
      return {
        confirmsSteers: knobs.confirms,
        send: async (text: string, attachments?: unknown[], steer?: { steerId?: string; notInTurn?: () => void }) => {
          if (knobs.diesOnce && sends.get(sid)?.length) {
            knobs.diesOnce = false
            throw new Error('harness gone: the process exited')
          }
          if (knobs.refusesMidTurn && sends.get(sid)?.length) throw new Error('turn still running')
          if (knobs.runsOnSteer && sends.get(sid)?.length) ctx.emit({ type: 'status', status: 'running' })
          if (knobs.sendGate && sends.get(sid)?.length) await knobs.sendGate
          if (knobs.missesTurn && sends.get(sid)?.length) steer?.notInTurn?.()
          sends.set(sid, [...(sends.get(sid) ?? []), text])
          extras.set(sid, [...(extras.get(sid) ?? []), { attachments, steerId: steer?.steerId }])
        },
        // As the real drivers do: the resolved row and the turn going on, from the driver.
        answer: (requestId: string, a: string[][] | null) => {
          if (!knobs.resolves) return false
          answers.push({ sessionId: sid, requestId, answers: a })
          ctx.emit({ type: 'question-resolved', requestId, answers: a })
          ctx.emit({ type: 'status', status: 'running' })
          return true
        },
        interrupt: () => {},
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: driver('claude'), codex: driver('codex') } }
})

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
const away = { enabled: false, on: (): boolean => away.enabled, count: vi.fn() }
const HIM: UserTextBy = { kind: 'owner' }

const newRegistry = (): SessionRegistry => {
  const r = new SessionRegistry(store)
  r.away = away
  setOrchestrationRegistry(r)
  return r
}

beforeEach(async () => {
  sends.clear()
  ctxs.clear()
  answers.length = 0
  extras.clear()
  knobs.resolves = true
  knobs.confirms = false
  knobs.refusesMidTurn = false
  knobs.runsOnSteer = false
  knobs.missesTurn = false
  knobs.diesOnce = false
  knobs.sendGate = null
  away.enabled = false
  away.count.mockClear()
  root = await mkdtemp(join(tmpdir(), 'tc-questions-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = newRegistry()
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
const sent = (id: string): string[] => sends.get(id) ?? []
const ctx = (id: string): Captured => ctxs.get(id)!
const rows = (id: string): AgentEvent[] => store.eventsAfter(id, 0).map((r) => r.event)
const status = (id: string): string => store.getSession(id)!.status

async function startThread(opts: { masterId?: string; provider?: 'claude' | 'codex' } = {}): Promise<string> {
  const s = await registry.create({ projectId: 'p1', threadType: 'implementation', provider: opts.provider ?? 'claude' })
  await registry.send(s.id, 'build it')
  await flush()
  ctx(s.id).emit({ type: 'status', status: 'running' })
  if (opts.masterId) registry.setBatchMembership(s.id, opts.masterId)
  return s.id
}
const question = (requestId: string): AgentEvent => ({
  type: 'question-request',
  requestId,
  questions: [
    { question: 'Tabs or spaces?', options: [{ label: 'Tabs' }, { label: 'Spaces (Recommended)' }] },
    { question: 'Which port?', options: [{ label: '3000' }] }
  ]
})
const ask = (id: string, requestId = 'q1'): void => {
  ctx(id).emit(question(requestId))
  ctx(id).emit({ type: 'status', status: 'waiting', detail: 'awaiting answer' })
}
const resolved = (id: string): Extract<AgentEvent, { type: 'question-resolved' }>[] =>
  rows(id).filter((e): e is Extract<AgentEvent, { type: 'question-resolved' }> => e.type === 'question-resolved')
const userTexts = (id: string): string[] => rows(id).flatMap((e) => (e.type === 'user-text' ? [e.text] : []))

/** The host comes back: a new registry over the same rows, no harness behind any of them. */
async function restart(): Promise<void> {
  await registry.close()
  ctxs.clear()
  sends.clear()
  registry = newRegistry()
  registry.resetStaleStatuses()
}

describe('a question he has not answered stays open', () => {
  it('the thread waits for as long as nobody answers', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const id = await startThread()
      ask(id)
      vi.setSystemTime(Date.now() + 3 * 60 * 60 * 1000)
      registry.sweepLiveness()
      registry.sweepLiveness()
      expect(status(id)).toBe('waiting')
      expect(resolved(id)).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('across a restart the thread still waits; one that waited on an approval resets, its call gone', async () => {
    const q = await startThread()
    const a = await startThread()
    ask(q)
    ctx(a).emit({ type: 'approval-request', requestId: 'a1', toolName: 'Bash', input: { command: 'ls' } })
    ctx(a).emit({ type: 'status', status: 'waiting', detail: 'awaiting approval' })
    await restart()
    expect(status(q)).toBe('waiting')
    expect(status(a)).toBe('idle')
  })

  it('answered after a restart, the card settles and the answers start a turn', async () => {
    const id = await startThread()
    ask(id)
    await restart()
    await registry.answer(id, 'q1', [['Tabs'], ['3000']])
    await flush()
    expect(resolved(id)).toEqual([{ type: 'question-resolved', requestId: 'q1', answers: [['Tabs'], ['3000']] }])
    expect(sent(id)).toHaveLength(1)
    expect(sent(id)[0]).toContain('Answers to your earlier questions:\n- Tabs or spaces? → Tabs\n- Which port? → 3000')
    expect(status(id)).toBe('starting')
  })

  it('skipped after a restart, the card is dismissed and the thread idles', async () => {
    const id = await startThread()
    ask(id)
    await restart()
    await registry.answer(id, 'q1', null)
    expect(resolved(id)).toEqual([{ type: 'question-resolved', requestId: 'q1', answers: null }])
    expect(status(id)).toBe('idle')
    expect(sent(id)).toEqual([])
  })

  it('an approval the dead process left open holds nothing: the answer still ends the wait', async () => {
    const id = await startThread()
    ctx(id).emit({ type: 'approval-request', requestId: 'a1', toolName: 'Bash', input: { command: 'ls' } })
    ask(id)
    await restart()
    expect(status(id)).toBe('waiting')
    await registry.answer(id, 'q1', null)
    expect(status(id)).toBe('idle')
  })

  it('Stop after a restart dismisses the question and idles the thread', async () => {
    const id = await startThread()
    ask(id)
    await restart()
    await registry.interrupt(id)
    expect(resolved(id)).toEqual([{ type: 'question-resolved', requestId: 'q1', answers: null }])
    expect(status(id)).toBe('idle')
  })

  it('a restart with Away already on answers the question it kept, with no new flip', async () => {
    const id = await startThread()
    ask(id)
    away.enabled = true
    await restart()
    expect(status(id)).toBe('waiting')
    registry.answerAwayWaiting()
    await flush()
    expect(resolved(id)).toEqual([{ type: 'question-resolved', requestId: 'q1', answers: [['Spaces (Recommended)'], ['3000']] }])
    expect(status(id)).toBe('starting')
  })

  it('a thread that may not run keeps its card through the Away sweep: nothing is settled, and no row says it was', async () => {
    const id = await startThread()
    ask(id)
    await restart()
    registry.turnRefusalOf = () => 'Mail did not load'
    away.enabled = true
    registry.awayChanged(['code', 'work'])
    await flush()
    expect(resolved(id)).toEqual([])
    expect(rows(id).filter((e) => e.type === 'notice')).toEqual([])
    expect(status(id)).toBe('waiting')
  })

  it('Away turned on after a restart answers it with the recommended options and the thread goes on', async () => {
    const id = await startThread()
    ask(id)
    await restart()
    away.enabled = true
    registry.awayChanged(['code', 'work'])
    await flush()
    expect(resolved(id)).toEqual([{ type: 'question-resolved', requestId: 'q1', answers: [['Spaces (Recommended)'], ['3000']] }])
    expect(rows(id).filter((e) => e.type === 'notice').map((e) => (e as { message: string }).message)).toEqual([
      'Decided without asking: Tabs or spaces? Spaces',
      'Decided without asking: Which port? 3000'
    ])
    expect(sent(id)[0]).toContain('- Tabs or spaces? → Spaces (Recommended)')
    expect(status(id)).toBe('starting')
  })
})

describe('his message into a thread that waits on a question', () => {
  it('answers the card with his words, queued or steered, and is never held behind it', async () => {
    for (const steer of [false, true]) {
      answers.length = 0
      const id = await startThread()
      ask(id)
      const result = registry.queueAdd(id, 'Neither, use an .editorconfig', { steer, by: HIM })
      expect(result.kind).toBe('steered')
      expect(registry.queueList(id)).toEqual([])
      const words = [['Neither, use an .editorconfig'], ['Neither, use an .editorconfig']]
      expect(answers).toEqual([{ sessionId: id, requestId: 'q1', answers: words }])
      expect(resolved(id)).toEqual([{ type: 'question-resolved', requestId: 'q1', answers: words, via: 'message' }])
      expect(userTexts(id)).toEqual(['build it', 'Neither, use an .editorconfig'])
      expect(status(id)).toBe('running')
      // The harness got the words as the question's answer, never as a second message.
      expect(sent(id)).toHaveLength(1)
    }
  })

  it('carries a steer id stamped received at once: the harness has it as the question\'s result', async () => {
    const id = await startThread()
    ask(id)
    registry.queueAdd(id, 'Tabs', { by: HIM })
    const row = rows(id).find((e) => e.type === 'user-text' && e.text === 'Tabs') as Extract<AgentEvent, { type: 'user-text' }>
    expect(row.steerId).toBeTruthy()
    expect(row.by).toEqual(HIM)
    expect(rows(id).flatMap((e) => (e.type === 'steer' && e.steerId === row.steerId ? [{ state: e.state, how: e.how }] : []))).toEqual([{ state: 'received', how: 'in-turn' }])
  })

  it('through send, the phone\'s path, does the same', async () => {
    const id = await startThread()
    ask(id)
    await registry.send(id, 'Spaces', { by: HIM })
    expect(answers).toEqual([{ sessionId: id, requestId: 'q1', answers: [['Spaces'], ['Spaces']] }])
    expect(resolved(id)[0]?.via).toBe('message')
    expect(sent(id)).toHaveLength(1)
  })

  it('a Skip that races his message settles nothing twice: the card is the message\'s until the driver says so', async () => {
    const id = await startThread()
    // A driver that resolves a tick later, as Claude's hook does.
    const handle = (registry as unknown as { handles: Map<string, { answer: (requestId: string, a: string[][] | null) => boolean }> }).handles.get(id)!
    const taken = new Set<string>()
    handle.answer = (requestId, a) => {
      if (taken.has(requestId)) return false
      taken.add(requestId)
      queueMicrotask(() => {
        ctx(id).emit({ type: 'question-resolved', requestId, answers: a })
        ctx(id).emit({ type: 'status', status: 'running' })
      })
      return true
    }
    ask(id)
    registry.queueAdd(id, 'Tabs', { by: HIM })
    await registry.answer(id, 'q1', null)
    await flush()
    expect(resolved(id)).toEqual([{ type: 'question-resolved', requestId: 'q1', answers: [['Tabs'], ['Tabs']], via: 'message' }])
  })

  it('a later answer from the card is not marked as a message', async () => {
    const id = await startThread()
    ask(id)
    registry.queueAdd(id, 'Tabs', { by: HIM })
    ask(id, 'q2')
    await registry.answer(id, 'q2', [['Tabs'], ['3000']])
    expect(resolved(id).map((e) => e.via)).toEqual(['message', undefined])
  })

  it('a message nobody typed never answers a card: an agent\'s, the app\'s', async () => {
    const id = await startThread()
    ask(id)
    registry.queueAdd(id, 'A report from a child', { by: { kind: 'thread', sessionId: 'other' } })
    registry.queueAdd(id, 'The app wrote this')
    expect(answers).toEqual([])
    expect(resolved(id)).toEqual([])
    expect(registry.queueList(id).map((m) => m.text)).toEqual(['A report from a child', 'The app wrote this'])
    expect(status(id)).toBe('waiting')
  })

  it('with a file, into a harness that takes nothing mid-turn: the card stays his to answer and the message queues, never a pointer at nothing', async () => {
    const id = await startThread()
    ask(id)
    knobs.refusesMidTurn = true
    registry.queueAdd(id, 'See this', { by: HIM, attachments: [{ kind: 'file', path: '/tmp/a.png', name: 'a.png' }] })
    await flush()
    expect(answers).toEqual([])
    expect(resolved(id)).toEqual([])
    expect(status(id)).toBe('waiting')
    expect(registry.queueList(id).map((m) => m.text)).toEqual(['See this'])
    // One row for the message, however it is retried.
    expect(userTexts(id)).toEqual(['build it', 'See this'])
  })

  it('with a file, the message goes into the turn as a steer and the card is answered with a line saying it follows, once the harness has it', async () => {
    for (const path of ['queue', 'send'] as const) {
      answers.length = 0
      const id = await startThread()
      ask(id)
      const attachments = [{ kind: 'file' as const, path: '/tmp/a.png', name: 'a.png' }]
      if (path === 'queue') expect(registry.queueAdd(id, 'See this', { by: HIM, attachments }).kind).toBe('steered')
      else await registry.send(id, 'See this', { by: HIM, attachments })
      await flush()
      const pointer = [[MESSAGE_QUESTION_REPLY], [MESSAGE_QUESTION_REPLY]]
      expect(answers).toEqual([{ sessionId: id, requestId: 'q1', answers: pointer }])
      expect(resolved(id)).toEqual([{ type: 'question-resolved', requestId: 'q1', answers: pointer, via: 'message' }])
      expect(registry.queueList(id)).toEqual([])
      // The message itself reached the harness once, as a steer, with its file.
      expect(sent(id)).toHaveLength(2)
      expect(sent(id)[1]).toContain('See this')
      expect(extras.get(id)![1].attachments).toHaveLength(1)
      expect(extras.get(id)![1].steerId).toBeTruthy()
      expect(userTexts(id)).toEqual(['build it', 'See this'])
    }
  })

  it('with a file, a harness that says running as it takes the steer still has its card answered: by the card, never the row\'s status', async () => {
    const id = await startThread()
    ask(id)
    knobs.runsOnSteer = true
    registry.queueAdd(id, 'See this', { by: HIM, attachments: [{ kind: 'file', path: '/tmp/a.png', name: 'a.png' }] })
    await flush()
    expect(answers).toEqual([{ sessionId: id, requestId: 'q1', answers: [[MESSAGE_QUESTION_REPLY], [MESSAGE_QUESTION_REPLY]] }])
    expect(resolved(id)[0]?.via).toBe('message')
  })

  it('with a file, while an approval also asks him: the question is answered and the thread still waits on the approval', async () => {
    const id = await startThread()
    ctx(id).emit({ type: 'approval-request', requestId: 'a1', toolName: 'Bash', input: { command: 'ls' } })
    ask(id)
    registry.queueAdd(id, 'See this', { by: HIM, attachments: [{ kind: 'file', path: '/tmp/a.png', name: 'a.png' }] })
    await flush()
    expect(resolved(id).map((e) => e.requestId)).toEqual(['q1'])
    expect(status(id)).toBe('waiting')
  })

  it('two cards open at once both read as answered in his message, with a driver that resolves at once', async () => {
    const id = await startThread()
    ask(id, 'q1')
    ask(id, 'q2')
    registry.queueAdd(id, 'Tabs for both', { by: HIM })
    expect(resolved(id).map((e) => [e.requestId, e.via])).toEqual([['q1', 'message'], ['q2', 'message']])
    expect(userTexts(id)).toEqual(['build it', 'Tabs for both'])
  })

  it('a codex /goal, or a message that switches model, is never an answer', async () => {
    const codex = await startThread({ provider: 'codex' })
    ask(codex)
    // The mock harness has no goal RPC: the send reaches the goal route and fails there, never the card.
    await expect(registry.send(codex, '/goal clear', { by: HIM })).rejects.toThrow('goal')
    expect(answers).toEqual([])
    const claude = await startThread()
    ask(claude)
    registry.queueAdd(claude, 'Tabs', { by: HIM, provider: 'codex', model: 'gpt-5.5' })
    expect(answers).toEqual([])
    expect(resolved(claude)).toEqual([])
    expect(registry.queueList(claude).map((m) => m.text)).toEqual(['Tabs'])
  })

  it('an old card a dead process left open is not his message\'s to answer: only the question the thread waits on now', async () => {
    const id = await startThread()
    ask(id, 'old')
    await restart()
    // As every restart before this change left it: the row idled, the card never resolved.
    await registry.interrupt(id)
    store.appendEvent(id, { type: 'question-request', requestId: 'older', questions: [{ question: 'Left open?', options: [{ label: 'Yes' }] }] })
    store.appendEvent(id, { type: 'status', status: 'idle' })
    await registry.send(id, 'carry on', { by: HIM })
    await flush()
    ctx(id).emit({ type: 'status', status: 'running' })
    ctx(id).emit({ type: 'approval-request', requestId: 'a1', toolName: 'Bash', input: { command: 'ls' } })
    ctx(id).emit({ type: 'status', status: 'waiting', detail: 'awaiting approval' })
    expect(registry.queueAdd(id, 'hurry', { steer: true, by: HIM }).kind).toBe('queued')
    expect(resolved(id).some((e) => e.requestId === 'older')).toBe(false)
    // And at the next boot the thread, which waited on an approval, resets: the old card holds nothing.
    await restart()
    expect(status(id)).toBe('idle')
  })

  it('a request id a later harness uses again is the open one, whatever an older row resolved', async () => {
    const id = await startThread()
    ask(id, 'muse-1')
    await registry.answer(id, 'muse-1', [['Tabs'], ['3000']])
    ask(id, 'muse-1')
    registry.queueAdd(id, 'Spaces this time', { by: HIM })
    expect(answers.at(-1)).toEqual({ sessionId: id, requestId: 'muse-1', answers: [['Spaces this time'], ['Spaces this time']] })
    expect(resolved(id).map((e) => e.via)).toEqual([undefined, 'message'])
    // And with no harness behind it, Skip still settles it.
    ask(id, 'muse-1')
    await restart()
    await registry.answer(id, 'muse-1', null)
    expect(resolved(id).at(-1)).toEqual({ type: 'question-resolved', requestId: 'muse-1', answers: null })
    expect(status(id)).toBe('idle')
  })

  it('into a thread that waits on an approval, it queues as before', async () => {
    const id = await startThread()
    ctx(id).emit({ type: 'approval-request', requestId: 'a1', toolName: 'Bash', input: { command: 'ls' } })
    ctx(id).emit({ type: 'status', status: 'waiting', detail: 'awaiting approval' })
    expect(registry.queueAdd(id, 'hurry', { steer: true, by: HIM }).kind).toBe('queued')
    expect(answers).toEqual([])
  })

  it('after a restart, his reply through the queue is the next turn, ahead of a message queued before it', async () => {
    const id = await startThread()
    ask(id)
    await restart()
    registry.queueAdd(id, 'A report from a child', { by: { kind: 'thread', sessionId: 'other' } })
    expect(registry.queueList(id)).toHaveLength(1)
    registry.queueAdd(id, 'Tabs', { by: HIM })
    await flush()
    expect(resolved(id).at(-1)).toMatchObject({ requestId: 'q1', via: 'message' })
    expect(sent(id)[0]).toContain('Tabs')
    expect(registry.queueList(id).map((m) => m.text)).toEqual(['A report from a child'])
  })

  it('after a restart, settles the card as answered in his message and sends the message as a turn', async () => {
    const id = await startThread()
    ask(id)
    await restart()
    await registry.send(id, 'Tabs, and port 4000', { by: HIM })
    await flush()
    expect(resolved(id)).toEqual([{ type: 'question-resolved', requestId: 'q1', answers: [['Tabs, and port 4000'], ['Tabs, and port 4000']], via: 'message' }])
    expect(userTexts(id)).toEqual(['build it', 'Tabs, and port 4000'])
    expect(sent(id)).toHaveLength(1)
    expect(sent(id)[0]).toContain('Tabs, and port 4000')
    expect(answers).toEqual([])
  })
})

describe('a question asked while his message is still unread', () => {
  it('is answered with a line saying the message follows, never held as a card: the thread does not wait', async () => {
    knobs.confirms = true
    const id = await startThread()
    expect(registry.queueAdd(id, 'Stop, use tabs everywhere', { steer: true, by: HIM }).kind).toBe('steered')
    await flush()
    const seen: string[] = []
    registry.onMeta((m) => {
      if (m.id === id) seen.push(m.status)
    })
    ask(id)
    await flush()
    const pointer = [[MESSAGE_QUESTION_REPLY], [MESSAGE_QUESTION_REPLY]]
    expect(answers).toEqual([{ sessionId: id, requestId: 'q1', answers: pointer }])
    expect(seen).not.toContain('waiting')
    expect(status(id)).toBe('running')
    // The set is written as one a message answered, its request and its answer together.
    expect(rows(id).filter((e) => e.type === 'question-request')).toHaveLength(1)
    expect(resolved(id)).toEqual([{ type: 'question-resolved', requestId: 'q1', answers: pointer, via: 'message' }])
    // A second question of the same batch is settled too: a card there would hold the message as the first would have.
    ask(id, 'q2')
    await flush()
    expect(answers.map((a) => a.requestId)).toEqual(['q1', 'q2'])
    // The driver says the model read the message: the next question asks him.
    const steerId = (rows(id).find((e) => e.type === 'user-text' && e.steerId) as Extract<AgentEvent, { type: 'user-text' }>).steerId!
    ctx(id).emit({ type: 'steer', steerId, state: 'received', how: 'in-turn' })
    ask(id, 'q3')
    await flush()
    expect(answers).toHaveLength(2)
    expect(status(id)).toBe('waiting')
  })

  it('a message the driver never says was read settles three questions at most, then the card asks', async () => {
    knobs.confirms = true
    const id = await startThread()
    registry.queueAdd(id, 'Stop, use tabs everywhere', { steer: true, by: HIM })
    await flush()
    for (const q of ['q1', 'q2', 'q3', 'q4']) {
      ask(id, q)
      await flush()
    }
    expect(answers.map((a) => a.requestId)).toEqual(['q1', 'q2', 'q3'])
    expect(status(id)).toBe('waiting')
  })

  it('a message that lands after its turn ended settles no question of a later turn', async () => {
    knobs.confirms = true
    const id = await startThread()
    let open!: () => void
    knobs.sendGate = new Promise<void>((r) => (open = r))
    registry.queueAdd(id, 'Stop, use tabs everywhere', { steer: true, by: HIM })
    // The turn it went into ends, and the next one asks him something.
    ctx(id).emit({ type: 'turn-complete' })
    ctx(id).emit({ type: 'status', status: 'idle' })
    ctx(id).emit({ type: 'status', status: 'running' })
    ask(id)
    open()
    await flush()
    expect(answers).toEqual([])
    expect(resolved(id)).toEqual([])
    expect(status(id)).toBe('waiting')
    // Nor one asked after it landed: it is the later turn's own message now, read at that turn's next output.
    await registry.answer(id, 'q1', [['Tabs'], ['3000']])
    answers.length = 0
    ask(id, 'q2')
    await flush()
    expect(answers).toEqual([])
    expect(status(id)).toBe('waiting')
  })

  it('a steer the harness could not put into the running turn settles no question: it is a turn of its own', async () => {
    knobs.confirms = true
    knobs.missesTurn = true
    const id = await startThread()
    registry.queueAdd(id, 'Stop, use tabs everywhere', { steer: true, by: HIM })
    ask(id)
    await flush()
    ask(id, 'q2')
    await flush()
    expect(answers).toEqual([])
    expect(status(id)).toBe('waiting')
    // And with a file: the card he would have answered stays his.
    const other = await startThread()
    ask(other)
    registry.queueAdd(other, 'See this', { by: HIM, attachments: [{ kind: 'file', path: '/tmp/a.png', name: 'a.png' }] })
    await flush()
    expect(answers).toEqual([])
    expect(resolved(other)).toEqual([])
    expect(status(other)).toBe('waiting')
  })

  it('a thread he paused while his message was on its way keeps its card', async () => {
    knobs.confirms = true
    const id = await startThread()
    let open!: () => void
    knobs.sendGate = new Promise<void>((r) => (open = r))
    registry.queueAdd(id, 'Stop, use tabs everywhere', { steer: true, by: HIM })
    ask(id)
    await registry.pauseRun(id)
    open()
    await flush()
    expect(answers).toEqual([])
    expect(resolved(id)).toEqual([])
  })

  it('a message still on its way through a Pause and a Resume settles no question after them', async () => {
    knobs.confirms = true
    const id = await startThread()
    let open!: () => void
    knobs.sendGate = new Promise<void>((r) => (open = r))
    registry.queueAdd(id, 'Stop, use tabs everywhere', { steer: true, by: HIM })
    await registry.pauseRun(id)
    knobs.sendGate = null
    await registry.resumePausedRun(id)
    await flush()
    ctx(id).emit({ type: 'status', status: 'running' })
    ask(id)
    open()
    await flush()
    expect(answers).toEqual([])
    expect(resolved(id)).toEqual([])
    // Nor a question asked after it landed.
    await registry.answer(id, 'q1', [['Tabs'], ['3000']])
    answers.length = 0
    ask(id, 'q2')
    await flush()
    expect(answers).toEqual([])
  })

  it('a message sent again to a fresh harness, the first having died under it, settles no question', async () => {
    knobs.confirms = true
    const id = await startThread()
    knobs.diesOnce = true
    registry.queueAdd(id, 'Stop, use tabs everywhere', { steer: true, by: HIM })
    await flush()
    await flush()
    // The fresh harness has the message as its own.
    expect(sent(id).some((t) => t.includes('Stop, use tabs everywhere'))).toBe(true)
    ask(id)
    await flush()
    expect(answers).toEqual([])
    expect(status(id)).toBe('waiting')
  })

  it('an Ask is a question of his own, never an answer: it waits behind the card, and unread it settles no question', async () => {
    knobs.confirms = true
    const id = await startThread()
    ask(id)
    expect(registry.queueAdd(id, 'What is the difference?', { steer: true, ask: true, by: HIM }).kind).toBe('queued')
    await registry.send(id, 'And why?', { ask: true, by: HIM }).catch(() => {})
    await flush()
    expect(answers).toEqual([])
    expect(resolved(id)).toEqual([])
    expect(status(id)).toBe('waiting')
    // An Ask steered into a running turn and still unread when a question comes: the card asks him.
    const other = await startThread()
    expect(registry.queueAdd(other, 'What does this flag do?', { steer: true, ask: true, by: HIM }).kind).toBe('steered')
    await flush()
    ask(other)
    await flush()
    expect(answers).toEqual([])
    expect(status(other)).toBe('waiting')
  })

  it('a message the turn had not read when he paused settles no question after the pause', async () => {
    knobs.confirms = true
    const id = await startThread()
    registry.queueAdd(id, 'Stop, use tabs everywhere', { steer: true, by: HIM })
    await flush()
    await registry.pauseRun(id)
    await registry.resumePausedRun(id)
    await flush()
    ctx(id).emit({ type: 'status', status: 'running' })
    ask(id)
    await flush()
    expect(answers).toEqual([])
    expect(status(id)).toBe('waiting')
  })

  it('a message that opened its own turn settles no question in it: the model read it to start', async () => {
    knobs.confirms = true
    const id = await startThread()
    ctx(id).emit({ type: 'turn-complete' })
    ctx(id).emit({ type: 'status', status: 'idle' })
    await registry.send(id, 'Now the footer', { by: HIM, steerId: 'steer-1' })
    await flush()
    ctx(id).emit({ type: 'status', status: 'running' })
    ask(id)
    await flush()
    expect(answers).toEqual([])
    expect(status(id)).toBe('waiting')
  })

  it('cards answered when the message lands count toward the same three: a fourth open with them, and the next one, ask him', async () => {
    knobs.confirms = true
    const id = await startThread()
    let open!: () => void
    knobs.sendGate = new Promise<void>((r) => (open = r))
    registry.queueAdd(id, 'Stop, use tabs everywhere', { steer: true, by: HIM })
    for (const q of ['q1', 'q2', 'q3', 'q4']) ask(id, q)
    open()
    await flush()
    expect(answers.map((a) => a.requestId)).toEqual(['q1', 'q2', 'q3'])
    expect(status(id)).toBe('waiting')
    ask(id, 'q5')
    await flush()
    expect(answers).toHaveLength(3)
  })

  it('a question that arrives while his message is still on its way is answered when the message lands', async () => {
    knobs.confirms = true
    const id = await startThread()
    // The steer's send is in flight: the row is written, the stamp is not.
    registry.queueAdd(id, 'Stop, use tabs everywhere', { steer: true, by: HIM })
    ask(id)
    expect(answers).toEqual([])
    await flush()
    expect(answers).toEqual([{ sessionId: id, requestId: 'q1', answers: [[MESSAGE_QUESTION_REPLY], [MESSAGE_QUESTION_REPLY]] }])
    expect(resolved(id)).toEqual([{ type: 'question-resolved', requestId: 'q1', answers: [[MESSAGE_QUESTION_REPLY], [MESSAGE_QUESTION_REPLY]], via: 'message' }])
    expect(status(id)).toBe('running')
  })

  it('an agent\'s unread message settles no question of his: the card asks as usual', async () => {
    knobs.confirms = true
    const id = await startThread()
    registry.setMaster(id, true)
    expect(registry.queueAdd(id, 'A word from another thread', { by: { kind: 'thread', sessionId: 'other' } }).kind).toBe('steered')
    await flush()
    ask(id)
    await flush()
    expect(answers).toEqual([])
    expect(status(id)).toBe('waiting')
  })

  it('a steer the model has read holds no question back', async () => {
    knobs.confirms = true
    const id = await startThread()
    registry.queueAdd(id, 'Stop, use tabs everywhere', { steer: true, by: HIM })
    await flush()
    const steerId = (rows(id).find((e) => e.type === 'user-text' && e.steerId) as Extract<AgentEvent, { type: 'user-text' }>).steerId!
    ctx(id).emit({ type: 'steer', steerId, state: 'received', how: 'in-turn' })
    ask(id)
    await flush()
    expect(answers).toEqual([])
    expect(status(id)).toBe('waiting')
  })
})

describe("a master's own standing rules decide whether its threads ask him (masterRules.askOf)", () => {
  /** A subagent of `parent`, mid-turn. */
  async function startSub(parent: string): Promise<string> {
    const s = await registry.create({ projectId: 'p1', threadType: 'implementation', provider: 'claude', parentId: parent })
    await registry.send(s.id, 'look into it')
    await flush()
    ctx(s.id).emit({ type: 'status', status: 'running' })
    return s.id
  }
  const decided = (id: string): string[] => rows(id).flatMap((e) => (e.type === 'notice' && e.away?.kind === 'question' ? [e.message] : []))
  const cards = (id: string): number => rows(id).filter((e) => e.type === 'question-request').length

  it('never, the rules\' default: a batch thread raises no card, decides by the recommended options and notes each', async () => {
    const master = await startThread()
    registry.setMaster(master, true)
    const child = await startThread({ masterId: master })
    expect(registry.masterRules.askOf(store.getSession(child)!)).toBe('never')
    ask(child)
    await flush()
    expect(answers).toEqual([{ sessionId: child, requestId: 'q1', answers: [['Spaces (Recommended)'], ['3000']] }])
    expect(cards(child)).toBe(0)
    expect(decided(child)).toEqual(['Decided without asking: Tabs or spaces? Spaces', 'Decided without asking: Which port? 3000'])
    expect(status(child)).toBe('running')
  })

  it('interview: the batch thread\'s card asks him, and never again once the master sets it back', async () => {
    const master = await startThread()
    registry.setMaster(master, true)
    const child = await startThread({ masterId: master })
    registry.patchStanding(master, { ask: 'interview' })
    expect(registry.masterRules.askOf(store.getSession(child)!)).toBe('interview')
    ask(child)
    await flush()
    expect(answers).toEqual([])
    expect(cards(child)).toBe(1)
    expect(decided(child)).toEqual([])
    expect(status(child)).toBe('waiting')
    await registry.answer(child, 'q1', [['Tabs'], ['3000']])
    answers.length = 0
    registry.patchStanding(master, { ask: 'never' })
    ask(child, 'q2')
    await flush()
    expect(answers.map((a) => a.requestId)).toEqual(['q2'])
    expect(cards(child)).toBe(1)
  })

  it('a subagent obeys the master above it: under a batch thread, and under the master itself', async () => {
    const master = await startThread()
    registry.setMaster(master, true)
    const child = await startThread({ masterId: master })
    const underChild = await startSub(child)
    const underMaster = await startSub(master)
    ask(underChild)
    ask(underMaster)
    await flush()
    expect(answers.map((a) => a.sessionId).sort()).toEqual([underChild, underMaster].sort())
    answers.length = 0
    registry.patchStanding(master, { ask: 'interview' })
    ask(underChild, 'q2')
    ask(underMaster, 'q2')
    await flush()
    expect(answers).toEqual([])
    expect(cards(underChild)).toBe(1)
    expect(cards(underMaster)).toBe(1)
  })

  it('a thread outside every batch asks him, and so does the master itself, whatever its rules say', async () => {
    const alone = await startThread()
    const sub = await startSub(alone)
    const master = await startThread()
    registry.setMaster(master, true)
    ask(alone)
    ask(sub)
    ask(master)
    await flush()
    expect(answers).toEqual([])
    expect([alone, sub, master].map(status)).toEqual(['waiting', 'waiting', 'waiting'])
  })

  it('a master kept on another host decides nothing here: its mirror may be behind, so the thread asks him', async () => {
    const child = await startThread()
    // The master's row is on another host; this host has that host's word for its rules, saying never.
    registry.masterRules.setMirror('far-master', { ...registry.masterRules.effectiveOf('far-master'), ask: 'never' })
    registry.setBatchMembership(child, 'far-master')
    expect(registry.masterRules.askOf(store.getSession(child)!)).toBe('never')
    expect(registry.masterRules.askHeldHere(store.getSession(child)!)).toBeNull()
    ask(child)
    await flush()
    expect(answers).toEqual([])
    expect(status(child)).toBe('waiting')
    // A sub-master held here that sets nothing of its own follows the far master: its threads ask too.
    const mid = await startThread()
    registry.setMaster(mid, true)
    registry.setBatchMembership(mid, 'far-master')
    const leaf = await startThread({ masterId: mid })
    ask(leaf)
    await flush()
    expect(answers).toEqual([])
    expect(status(leaf)).toBe('waiting')
    // Once that sub-master says it itself, its word is held here and decides.
    await registry.answer(leaf, 'q1', [['Tabs'], ['3000']])
    answers.length = 0
    registry.patchStanding(mid, { ask: 'never' })
    ask(leaf, 'q2')
    await flush()
    expect(answers.map((a) => a.requestId)).toEqual(['q2'])
  })

  it('a sub-master obeys the master above it, and its own threads obey its own setting', async () => {
    const top = await startThread()
    registry.setMaster(top, true)
    const mid = await startThread({ masterId: top })
    registry.setMaster(mid, true)
    const leaf = await startThread({ masterId: mid })
    registry.patchStanding(mid, { ask: 'interview' })
    // The sub-master is a thread of the top master's batch: never. Its own thread reads its interview.
    ask(mid)
    ask(leaf)
    await flush()
    expect(answers.map((a) => a.sessionId)).toEqual([mid])
    expect(cards(leaf)).toBe(1)
  })
})

describe("a master's ask setting (the seam lane E1 fills)", () => {
  it('never: a thread under the master raises no card; the host takes the recommended options and rows each choice', async () => {
    const master = await startThread()
    const child = await startThread({ masterId: master })
    const asked: string[] = []
    registry.askSettingOf = (session) => {
      asked.push(session.id)
      return 'never'
    }
    ask(child)
    await flush()
    expect(asked).toEqual([child])
    expect(answers).toEqual([{ sessionId: child, requestId: 'q1', answers: [['Spaces (Recommended)'], ['3000']] }])
    expect(rows(child).some((e) => e.type === 'question-request' || e.type === 'question-resolved')).toBe(false)
    expect(rows(child).filter((e) => e.type === 'notice').map((e) => (e as { message: string }).message)).toEqual([
      'Decided without asking: Tabs or spaces? Spaces',
      'Decided without asking: Which port? 3000'
    ])
    expect(status(child)).toBe('running')
  })

  it('never: a question with no option is answered with the rule\'s own words, not Away\'s', async () => {
    const master = await startThread()
    const child = await startThread({ masterId: master })
    registry.askSettingOf = () => 'never'
    ctx(child).emit({ type: 'question-request', requestId: 'q1', questions: [{ question: 'What name?', options: [] }] })
    await flush()
    expect(answers).toEqual([{ sessionId: child, requestId: 'q1', answers: [[UNASKED_QUESTION_REPLY]] }])
    expect(UNASKED_QUESTION_REPLY).not.toContain('away')
  })

  it('never reaches no thread of his own: the master itself still asks him', async () => {
    const master = await startThread()
    registry.askSettingOf = () => 'never'
    ask(master)
    await flush()
    expect(answers).toEqual([])
    expect(status(master)).toBe('waiting')
  })

  it('interview, or no rule: the card asks him', async () => {
    const master = await startThread()
    const child = await startThread({ masterId: master })
    for (const setting of ['interview', null] as const) {
      registry.askSettingOf = () => setting
      ask(child, `q-${setting}`)
      await flush()
    }
    expect(answers).toEqual([])
    expect(rows(child).filter((e) => e.type === 'question-request')).toHaveLength(2)
  })

  it('a question the host answers while an approval still asks him leaves the thread waiting on that approval', async () => {
    const master = await startThread()
    const child = await startThread({ masterId: master })
    registry.askSettingOf = () => 'never'
    ctx(child).emit({ type: 'approval-request', requestId: 'a1', toolName: 'Bash', input: { command: 'ls' } })
    ctx(child).emit({ type: 'status', status: 'waiting', detail: 'awaiting approval' })
    ask(child)
    await flush()
    expect(answers.map((a) => a.requestId)).toEqual(['q1'])
    expect(status(child)).toBe('waiting')
    // The approval's own answer is what moves the thread on.
    ctx(child).emit({ type: 'approval-resolved', requestId: 'a1', allow: true })
    ctx(child).emit({ type: 'status', status: 'running' })
    expect(status(child)).toBe('running')
  })

  it('says what it decided only once the driver has the answers: a card that opens after all carries no such row', async () => {
    const master = await startThread()
    const child = await startThread({ masterId: master })
    registry.askSettingOf = () => 'never'
    knobs.resolves = false
    ask(child)
    await flush()
    expect(rows(child).filter((e) => e.type === 'notice')).toEqual([])
    expect(rows(child).filter((e) => e.type === 'question-request')).toHaveLength(1)
    expect(status(child)).toBe('waiting')
  })

  it('never leaves approvals alone: only questions are his rule\'s', async () => {
    const master = await startThread()
    const child = await startThread({ masterId: master })
    registry.askSettingOf = () => 'never'
    ctx(child).emit({ type: 'approval-request', requestId: 'a1', toolName: 'Bash', input: { command: 'ls' } })
    await flush()
    expect(rows(child).some((e) => e.type === 'approval-request')).toBe(true)
  })
})
