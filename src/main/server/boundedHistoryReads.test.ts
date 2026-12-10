import { beforeEach, describe, expect, it } from 'vitest'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import type { SessionRegistry } from './sessions'
import { PENDING_TAIL_MAX_ROWS, TURN_TAIL_MAX_ROWS } from './historyReadGate'
import { INLINE_DIGEST_MAX_CHARS, renderMirror, threadDigest } from './mirror'
import { MergeReviews } from './mergeReview'
import {
  latestTurnRows,
  notifyParentOfSettle,
  orchAnswerAgent,
  orchCheckAgent,
  orchWaitForAgent,
  pendingOf,
  pendingRows,
  setOrchestrationRegistry,
  turnTail,
  turnText
} from './orchestration'

/** The most rows a read of a 50,000-row log may take: its newest turn (1,000 rows) and the pages that find its start. */
const TURN_READ_CEILING = 1_500
/** A digest reads whole turns until they cover INLINE_DIGEST_MAX_CHARS. */
const DIGEST_READ_CEILING = 3_000
/** A reviewer's brief reads the log's head alone. */
const BRIEF_READ_CEILING = 500

const ID = 'child-1'

/** A thread's log: ordinary 50-row turns up to `total` rows, then a last turn of `last` rows that ends idle or waiting on a question. */
function threadLog(total: number, last: number, end: 'idle' | 'question'): EventRow[] {
  const events: AgentEvent[] = []
  const turn = (rows: number, n: number, final: boolean): void => {
    events.push({ type: 'user-text', text: `task ${n}` } as AgentEvent)
    events.push({ type: 'status', status: 'running' } as AgentEvent)
    const pairs = Math.max(0, Math.floor((rows - 6) / 2))
    for (let i = 0; i < pairs; i++) {
      events.push({ type: 'tool-call', callId: `c${n}-${i}`, name: 'Bash', input: { command: `step ${n}.${i}` } } as AgentEvent)
      events.push({ type: 'tool-result', callId: `c${n}-${i}`, output: 'ok', isError: i === 3 } as AgentEvent)
    }
    events.push({ type: 'assistant-text', text: `reply ${n} `.repeat(20), delta: false } as AgentEvent)
    if (final && end === 'question') {
      events.push({ type: 'question-request', requestId: 'q1', questions: [{ question: 'Ship it?', options: [{ label: 'Yes' }] }] } as AgentEvent)
      events.push({ type: 'status', status: 'waiting' } as AgentEvent)
    } else {
      events.push({ type: 'turn-complete', inputTokens: 1000 + n, outputTokens: n } as AgentEvent)
      events.push({ type: 'status', status: 'idle' } as AgentEvent)
    }
  }
  let n = 0
  while (events.length + 50 <= total - last) turn(50, n++, false)
  turn(last, n, true)
  return events.map((event, i) => ({ sessionId: ID, seq: i + 1, ts: i, event }))
}

/** A registry over one log that counts the rows each read returns, and the whole-log reads. */
function countingRegistry(rows: EventRow[], meta: SessionMeta) {
  const read = { rows: 0, whole: 0 }
  const give = (out: EventRow[]): EventRow[] => ((read.rows += out.length), out)
  const reg = {
    get: (id: string) => (id === meta.id ? meta : id === parent.id ? parent : null),
    lastEvents: (_id: string, limit: number) => give(rows.slice(-limit)),
    eventsRange: (_id: string, after: number, limit: number) => give(rows.slice(after, limit < 0 ? undefined : after + limit)),
    eventsAfter: (_id: string, after: number) => {
      if (after === 0) read.whole++
      return give(rows.slice(after))
    },
    events: () => {
      read.whole++
      return give(rows)
    },
    getProject: () => null,
    notes: { textFor: () => null },
    childrenOf: () => [meta],
    list: () => [meta],
    batchChildren: () => [],
    getOrchestrationRules: () => null,
    lastActivityAt: () => Date.now(),
    hostName: () => 'box',
    deliverAgentReport: (_to: string, r: { text: string }) => reports.push(r.text),
    queuedLine: () => null,
    queuedDetail: () => null,
    toolHoldOf: () => null,
    researchRootOf: () => null,
    reportsRootFor: () => '/tmp/ws',
    setAwaiting: () => {},
    subscribe: () => () => {},
    nextSteer: () => ({ promise: new Promise<string>(() => {}), cancel: () => {} }),
    answer: async () => true
  }
  return { reg, read }
}

const parent = { id: 'parent-1', provider: 'claude', model: 'm', projectId: null, cwd: '/tmp/x', permission: 'ask' } as unknown as SessionMeta
const kid = (status: SessionMeta['status']): SessionMeta =>
  ({ id: ID, parentId: parent.id, title: 'Kid', status, archived: false, provider: 'claude', model: 'm', cwd: '/tmp/x', createdAt: 0, updatedAt: 0, threadType: 'chat' }) as unknown as SessionMeta
let reports: string[] = []
beforeEach(() => {
  reports = []
})

describe('the agent tools read a 50,000-row thread from its end', () => {
  const idle = threadLog(50_000, 1_000, 'idle')
  const waiting = threadLog(50_000, 1_000, 'question')

  it('the settle notice', () => {
    const { reg, read } = countingRegistry(idle, kid('idle'))
    setOrchestrationRegistry(reg as unknown as SessionRegistry)
    notifyParentOfSettle(reg as unknown as SessionRegistry, kid('idle'))
    expect(reports[0]).toContain(`Latest reply:\n${turnText(latestTurnRows(idle)).slice(-600)}\n`)
    expect(read.rows).toBeLessThan(TURN_READ_CEILING)
    expect(read.whole).toBe(0)
  })

  it("wait_for_agent's report", async () => {
    const { reg, read } = countingRegistry(idle, kid('idle'))
    setOrchestrationRegistry(reg as unknown as SessionRegistry)
    const report = JSON.parse(await orchWaitForAgent(parent, { agentId: ID }))
    expect(report.reply).toBe(turnText(latestTurnRows(idle)).slice(-8000))
    expect(read.rows).toBeLessThan(TURN_READ_CEILING)
    expect(read.whole).toBe(0)
  })

  it('check_agent, its token counts the newest turn-complete', async () => {
    const { reg, read } = countingRegistry(idle, kid('idle'))
    setOrchestrationRegistry(reg as unknown as SessionRegistry)
    const check = JSON.parse(await orchCheckAgent(parent, ID))
    const last = idle.findLast((r) => r.event.type === 'turn-complete')!.event as { inputTokens: number; outputTokens: number }
    expect(check.tokens).toMatchObject({ input: last.inputTokens, output: last.outputTokens })
    expect(check.currentTurn.toolCalls).toHaveLength(10)
    expect(read.rows).toBeLessThan(TURN_READ_CEILING)
    expect(read.whole).toBe(0)
  })

  it('answering a child', async () => {
    const { reg, read } = countingRegistry(waiting, kid('waiting'))
    setOrchestrationRegistry(reg as unknown as SessionRegistry)
    expect(await orchAnswerAgent(parent, { agentId: ID, requestId: 'q1', answers: [['Yes']] })).toMatch(/^answered/)
    expect(read.rows).toBeLessThan(TURN_READ_CEILING)
    expect(read.whole).toBe(0)
  })

  it('threadDigest', () => {
    const { reg, read } = countingRegistry(idle, kid('idle'))
    const digest = threadDigest(reg as never, kid('idle'))
    // What every caller keeps of it, its end, is the whole log's.
    expect(digest.slice(-INLINE_DIGEST_MAX_CHARS)).toBe(renderMirror(kid('idle'), idle).slice(-INLINE_DIGEST_MAX_CHARS))
    expect(read.rows).toBeLessThan(DIGEST_READ_CEILING)
    expect(read.whole).toBe(0)
  })

  it("a reviewer's brief", () => {
    const { reg, read } = countingRegistry(idle, kid('idle'))
    const bundle = { cwd: '/x', branch: 'b', target: 'master', base: 'a'.repeat(40), head: 'b'.repeat(40), diff: '', diffTruncated: false, commits: '', files: [], empty: false }
    const brief = MergeReviews.prototype.brief.call({ deps: { registry: reg }, stubBrief: () => '' } as never, kid('idle'), bundle)
    expect(brief).toContain('## The implementation thread\'s brief\ntask 0\n')
    expect(read.rows).toBeLessThanOrEqual(BRIEF_READ_CEILING)
    expect(read.whole).toBe(0)
  })

  it('a single turn of 45,000 rows reads its newest rows alone', () => {
    const huge = threadLog(50_000, 45_000, 'question')
    const { reg, read } = countingRegistry(huge, kid('waiting'))
    const rows = turnTail(reg as never, ID)
    expect(rows).toHaveLength(TURN_TAIL_MAX_ROWS)
    expect(turnText(latestTurnRows(rows))).toBe(turnText(latestTurnRows(huge)))
    expect(pendingOf(latestTurnRows(rows))).toEqual(pendingOf(latestTurnRows(huge)))
    expect(read.rows).toBe(TURN_TAIL_MAX_ROWS)
    read.rows = 0
    expect(pendingOf(pendingRows(reg as never, ID))).toEqual(pendingOf(huge))
    expect(read.rows).toBe(PENDING_TAIL_MAX_ROWS)
  })
})

describe('the bounded reads answer as the whole log did', () => {
  const logs = {
    short: threadLog(40, 20, 'idle'),
    'long last turn': threadLog(5_000, 3_000, 'idle'),
    'question near the end': threadLog(5_000, 300, 'question')
  }
  for (const [name, rows] of Object.entries(logs)) {
    it(name, () => {
      const { reg } = countingRegistry(rows, kid('idle'))
      expect(latestTurnRows(turnTail(reg as never, ID))).toEqual(latestTurnRows(rows))
      expect(pendingOf(pendingRows(reg as never, ID))).toEqual(pendingOf(rows))
      const whole = renderMirror(kid('idle'), rows)
      const digest = threadDigest(reg as never, kid('idle'))
      if (rows.length < 400) expect(digest).toBe(whole)
      else expect(digest.slice(-INLINE_DIGEST_MAX_CHARS)).toBe(whole.slice(-INLINE_DIGEST_MAX_CHARS))
    })
  }
  it("check_agent's tasks are the registry's, never an older pass's list found in the rows read", async () => {
    // A first pass of 300 rows that finished its list, then a new message with no list yet: the rows read hold the
    // old list but not the message that opened its pass, so a fold of them alone brings the list back.
    const done = { type: 'tool-call', callId: 't1', name: 'TodoWrite', input: { todos: [{ status: 'completed', content: 'one' }] } }
    const events = [
      ...threadLog(600, 300, 'idle').map((r) => r.event),
      done,
      { type: 'turn-complete', inputTokens: 1, outputTokens: 1 },
      { type: 'status', status: 'idle' },
      { type: 'user-text', text: 'next' },
      { type: 'status', status: 'running' }
    ] as AgentEvent[]
    const rows = events.map((event, i) => ({ sessionId: ID, seq: i + 1, ts: i, event }))
    const tasksOf = async (meta: SessionMeta): Promise<unknown> => {
      setOrchestrationRegistry(countingRegistry(rows, meta).reg as unknown as SessionRegistry)
      return JSON.parse(await orchCheckAgent(parent, ID)).tasks
    }
    expect(await tasksOf({ ...kid('running'), tasks: null })).toBeNull()
    expect(await tasksOf({ ...kid('running'), tasks: { done: 1, total: 3 } })).toEqual({ done: 1, total: 3 })
    // A meta that carries no answer is folded from the rows read, old list and all.
    expect(await tasksOf(kid('running'))).toMatchObject({ done: 1, total: 1 })
  })

  it('a question waiting is found', () => {
    const { reg } = countingRegistry(logs['question near the end'], kid('waiting'))
    expect(pendingOf(pendingRows(reg as never, ID))).toMatchObject({ kind: 'question', requestId: 'q1' })
  })
})
