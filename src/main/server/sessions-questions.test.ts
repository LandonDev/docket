import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta, UserTextBy } from '@shared/events'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { MESSAGE_QUESTION_REPLY, UNASKED_QUESTION_REPLY } from './awayPrompts'
import { setCrossHostAgents, setOrchestrationRegistry } from './orchestration'
import type { CrossHostAgents } from './crossHostAgents'
import { OWNER_PREFIX } from './remote/crossHostThreads'
import { AWAY_SETTING, AWAY_SYNCED_SETTING, AwayService } from './away'
import { awayStateOf } from '@shared/away'
import { ORDER_WAITS_ON_QUESTION } from '@shared/batchWords'
import { cancelMirrors } from './mirror'
import { Looks } from './looks'
import { storeWorkspaceKeys } from './workspaceKeys'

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
  r.awayKeyOf = storeWorkspaceKeys(store, 'env_box', () => [])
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

  it("on a host whose Away another host sets, a restart's sweep waits for a fresh state: an on turned off elsewhere answers nothing, one still on answers", async () => {
    const id = await startThread()
    ask(id)
    // Saved here before the restart: Away on, stamped 1000, and another host has set it before.
    store.setSetting(AWAY_SETTING, JSON.stringify(awayStateOf({ code: true, work: true }, 1000, 'env_mac')))
    store.setSetting(AWAY_SYNCED_SETTING, '1')
    await restart()
    const bootedAll: AwayService[] = []
    const boot = (): AwayService => {
      const svc = new AwayService({ getSetting: (k) => store.getSetting(k), setSetting: (k, v) => store.setSetting(k, v), environmentId: 'env_box' })
      bootedAll.push(svc)
      registry.away = svc
      // As server/index.ts: a flip, a confirmation included, reaches the registry.
      svc.onChange((_s, change) => {
        if (change.any) registry.awayChanged(change)
      })
      return svc
    }
    let svc = boot()
    expect(svc.confirmed()).toBe(false)
    registry.answerAwayWaiting()
    await flush()
    expect(resolved(id)).toEqual([])
    // A new question from a turn running before the state is confirmed is no more decided from the stale "on".
    const running = await startThread()
    ask(running, 'q-new')
    await flush()
    expect(answers).toEqual([])
    expect(status(running)).toBe('waiting')
    // The other host says it turned Away off meanwhile: the card stays his.
    svc.apply(awayStateOf({ code: false, work: false }, 2000, 'env_mac'))
    await flush()
    expect(resolved(id)).toEqual([])
    expect(status(id)).toBe('waiting')
    // Another restart, with Away on there still: the card is answered once the state is confirmed.
    store.setSetting(AWAY_SETTING, JSON.stringify(awayStateOf({ code: true, work: true }, 3000, 'env_mac')))
    await restart()
    svc = boot()
    registry.answerAwayWaiting()
    await flush()
    expect(resolved(id)).toEqual([])
    svc.apply(awayStateOf({ code: true, work: true }, 3000, 'env_mac'))
    await flush()
    expect(resolved(id)).toEqual([{ type: 'question-resolved', requestId: 'q1', answers: [['Spaces (Recommended)'], ['3000']] }])
    // Their tally timers stop with the test, before its store closes.
    for (const booted of [...bootedAll]) booted.dispose()
  })

  it('a thread that may not run keeps its card through the Away sweep: nothing is settled, and no row says it was', async () => {
    const id = await startThread()
    ask(id)
    await restart()
    registry.turnRefusalOf = () => 'Mail did not load'
    away.enabled = true
    registry.awayChanged({ any: true, moved: true, has: () => true })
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
    registry.awayChanged({ any: true, moved: true, has: () => true })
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

  it('a board order (Run again, End review and land) is never an answer: refused while the card is open, which stays', async () => {
    const id = await startThread()
    ask(id)
    for (const steer of [false, true]) {
      expect(() => registry.queueAdd(id, "Run the batch's Gate step again.", { steer, order: true, by: HIM })).toThrow(ORDER_WAITS_ON_QUESTION)
    }
    expect(answers).toEqual([])
    expect(resolved(id)).toEqual([])
    expect(registry.queueList(id)).toEqual([])
    expect(userTexts(id)).toEqual(['build it'])
    expect(status(id)).toBe('waiting')
    // His own words still answer it.
    registry.queueAdd(id, 'Tabs', { by: HIM })
    expect(resolved(id)[0]?.via).toBe('message')
  })

  it('an order that reaches the queue before a card opens is not taken as its answer when it comes off the queue', async () => {
    const id = await startThread()
    ask(id)
    await registry.send(id, "Run the batch's Gate step again.", { by: HIM, order: true })
    expect(answers).toEqual([])
    expect(resolved(id)).toEqual([])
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

  it('a wait from before the open cards were kept, buried under the tail, is read back to its turn once at boot and stays his card', async () => {
    const id = await startThread()
    ask(id)
    for (let i = 0; i < 12; i++) ctx(id).emit({ type: 'assistant-text', text: `a background line ${i}` } as AgentEvent)
    // As an older build left it: no record.
    store.setSetting(`openCards:${id}`, null)
    const tail = 5
    registry.cardTailRows = tail
    await restart()
    expect(status(id)).toBe('waiting')
    expect(JSON.parse(store.getSetting(`openCards:${id}`)!).map((r: { requestId: string }) => r.requestId)).toEqual(['q1'])
    registry.cardTailRows = tail
    await registry.send(id, 'Spaces', { by: HIM })
    expect(resolved(id).at(-1)).toMatchObject({ requestId: 'q1', via: 'message' })
  })

  it('boot rebuilds the open-card record from the committed log even when one exists: a card shown answered is dropped, a second open one is kept (R3-S4)', async () => {
    // A crash after the answer's row but before its record cleared: the record still names the answered card.
    const answered = await startThread()
    ask(answered)
    const stale = store.getSetting(`openCards:${answered}`)
    await registry.answer(answered, 'q1', [['Tabs'], ['3000']])
    await flush()
    store.setSetting(`openCards:${answered}`, stale)
    // A crash after a second request's row but before its record moved: the record names the first alone.
    const two = await startThread()
    ask(two, 'q1')
    const first = store.getSetting(`openCards:${two}`)
    ask(two, 'q2')
    store.setSetting(`openCards:${two}`, first)
    await restart()
    expect(store.getSetting(`openCards:${answered}`)).toBeNull()
    expect(status(answered)).not.toBe('waiting')
    expect(JSON.parse(store.getSetting(`openCards:${two}`)!).map((r: { requestId: string }) => r.requestId)).toEqual(['q1', 'q2'])
  })

  it('a question his turn ended without an answer (a Stop) takes no answer later: nothing is resolved and no turn starts (C R6-S1)', async () => {
    const id = await startThread()
    ask(id)
    await flush()
    // The turn ends with the card open and no resolved row, as his Stop of a Codex question leaves it.
    ctx(id).emit({ type: 'status', status: 'idle' })
    await flush()
    await restart()
    const before = userTexts(id).length
    expect(await registry.answer(id, 'q1', [['Tabs'], ['3000']])).toBe(false)
    await flush()
    expect(resolved(id)).toEqual([])
    expect(userTexts(id)).toHaveLength(before)
  })

  it('a question his Stop ended is refused even with the driver still alive: no answer reaches the harness (C R7-S1)', async () => {
    const id = await startThread()
    ask(id)
    await flush()
    ctx(id).emit({ type: 'status', status: 'idle' })
    await flush()
    const before = answers.length
    expect(await registry.answer(id, 'q1', [['Tabs'], ['3000']])).toBe(false)
    expect(answers.length).toBe(before)
    expect(resolved(id)).toEqual([])
  })

  it('a draft whose first message rides its steps is owed it: a host exit during the steps removes it at boot; a step failure that keeps the draft keeps it (C R8-S3)', async () => {
    let made = ''
    void registry.createSession({ projectId: 'p1', threadType: 'implementation', provider: 'claude', send: { text: 'build it' } } as never, undefined, { before: async (created) => { made = created.id; await new Promise(() => {}) } }).catch(() => {})
    await flush()
    expect(store.getSession(made)).toBeTruthy()
    let kept = ''
    await registry.createSession({ projectId: 'p1', threadType: 'implementation', provider: 'claude', send: { text: 'build that' } } as never, undefined, { before: async (created) => { kept = created.id; throw new Error('The chat did not start') } }).catch(() => {})
    expect(store.getSession(kept)).toBeTruthy()
    await restart()
    await flush()
    expect(store.getSession(made)).toBeNull()
    expect(store.getSession(kept)).toBeTruthy()
  })

  it('a thread made with its brief whose host exits before the brief is stored is removed at the next boot; one whose brief is stored stays (C R6-O1)', async () => {
    const kept = await registry.startWith({ projectId: 'p1', threadType: 'implementation', provider: 'claude' }, 'build it')
    let made = ''
    // The host exits while the create's steps run, before the brief's row: the start never comes back.
    void registry.startWith({ projectId: 'p1', threadType: 'implementation', provider: 'claude' }, 'build that', { before: async (created) => { made = created.id; await new Promise(() => {}) } }).catch(() => {})
    await flush()
    expect(made).not.toBe('')
    expect(store.getSession(made)).toBeTruthy()
    // The host exits inside the create itself, after its row (a far join still out): owed from the row's write (C R6-S2).
    const cut = await registry.create({ projectId: 'p1', threadType: 'implementation', provider: 'claude' }, { owesBrief: true })
    await restart()
    await flush()
    expect(store.getSession(made)).toBeNull()
    expect(store.getSession(cut.id)).toBeNull()
    expect(store.getSession(kept.id)).toBeTruthy()
  })

  it('R18-S4: a folded step that fails before the brief keeps its thread for him to retry, and a restart keeps it too', async () => {
    let made = ''
    await expect(
      registry.startWith({ projectId: 'p1', threadType: 'implementation', provider: 'claude' }, 'build it', {
        before: async (created) => {
          made = created.id
          throw new Error('The chat did not start')
        }
      })
    ).rejects.toThrow('The chat did not start')
    expect(store.getSession(made)).toBeTruthy()
    await restart()
    await flush()
    expect(store.getSession(made)).toBeTruthy()
  })

  it('R18-S4: a boot cut while it deletes an interrupted add leaves it owed, so the next boot deletes it', async () => {
    let made = ''
    void registry.startWith({ projectId: 'p1', threadType: 'implementation', provider: 'claude' }, 'build that', { before: async (created) => { made = created.id; await new Promise(() => {}) } }).catch(() => {})
    await flush()
    expect(made).not.toBe('')
    // The next boot begins its delete, and the host is cut again before the delete is done (it stops the thread's tree).
    await registry.close()
    ctxs.clear()
    sends.clear()
    registry = newRegistry()
    ;(registry as unknown as { delete: (id: string) => Promise<void> }).delete = () => new Promise(() => {})
    registry.resetStaleStatuses()
    await flush()
    expect(store.getSession(made)).toBeTruthy()
    // The boot after it deletes it.
    await restart()
    await flush()
    expect(store.getSession(made)).toBeNull()
  })

  it("R19 lead: a prototype's build owed its brief, which its pending build sends at boot, is left to that brief: the owed-brief delete does not remove it", async () => {
    let made = ''
    void registry.startWith({ projectId: 'p1', threadType: 'implementation', provider: 'claude' }, 'build that', { before: async (created) => { made = created.id; await new Promise(() => {}) } }).catch(() => {})
    await flush()
    // Looks keeps the build's brief to send at boot (looks.ts `PENDING_BUILD`, `finishBuilds`), as a pick's build does.
    store.setSetting(`lookBuild:${made}`, JSON.stringify({ protoId: 'p', lookId: 'l', text: 'build that', attachments: [], by: { kind: 'owner' } }))
    await restart()
    await flush()
    expect(store.getSession(made)).toBeTruthy()
    // Its brief, as the pending build sends it, reaches it.
    await registry.send(made, 'build that')
    expect(store.hasUserText(made)).toBe(true)
  })

  it('a death between a question and its Waiting status: boot puts the running row back to waiting, with or without the record, and resumes no turn under the card (R4-S7)', async () => {
    const noRecord = await startThread()
    ctx(noRecord).emit(question('q1'))
    await flush()
    store.setSetting(`openCards:${noRecord}`, null)
    const withRecord = await startThread()
    ctx(withRecord).emit(question('q1'))
    // A running thread that asked nothing is left to the boot resume as before.
    const plain = await startThread()
    await flush()
    expect([noRecord, withRecord, plain].map(status)).toEqual(['running', 'running', 'running'])
    await restart()
    expect([noRecord, withRecord, plain].map(status)).toEqual(['waiting', 'waiting', 'running'])
    expect(store.listResumeAfterBoot().map((r) => r.sessionId)).toEqual([plain])
    for (const id of [noRecord, withRecord]) expect(JSON.parse(store.getSetting(`openCards:${id}`)!).map((r: { requestId: string }) => r.requestId)).toEqual(['q1'])
    await registry.send(noRecord, 'Spaces', { by: HIM })
    expect(resolved(noRecord).at(-1)).toMatchObject({ requestId: 'q1', via: 'message' })
  })

  it('the open-card record moves only once its row is on disk: a crash between them never splits the card from the record', async () => {
    const id = await startThread()
    const order: string[] = []
    const shadow = store as unknown as { flushEvents: () => void; setSetting: (k: string, v: string | null) => void }
    const flushEvents = store.flushEvents.bind(store)
    const setSetting = store.setSetting.bind(store)
    shadow.flushEvents = () => {
      order.push('flush')
      flushEvents()
    }
    shadow.setSetting = (k, v) => {
      if (k === `openCards:${id}`) order.push('record')
      setSetting(k, v)
    }
    try {
      ask(id)
      expect(order.indexOf('record')).toBeGreaterThan(0)
      expect(order[order.indexOf('record') - 1]).toBe('flush')
    } finally {
      delete (shadow as Partial<typeof shadow>).flushEvents
      delete (shadow as Partial<typeof shadow>).setSetting
    }
  })

  it('a question buried under more rows than the tail read takes (background work while it waits) is still the open card, here and after a restart', async () => {
    const id = await startThread()
    registry.cardTailRows = 5
    ask(id)
    for (let i = 0; i < 12; i++) ctx(id).emit({ type: 'assistant-text', text: `a background line ${i}` } as AgentEvent)
    await registry.send(id, 'Spaces', { by: HIM })
    expect(answers).toEqual([{ sessionId: id, requestId: 'q1', answers: [['Spaces'], ['Spaces']] }])
    // Asked again and buried, the host goes down: the card is still found and his message answers it.
    answers.length = 0
    ctx(id).emit({ type: 'question-resolved', requestId: 'q1', answers: [['Spaces'], ['Spaces']] })
    ask(id, 'q2')
    for (let i = 0; i < 12; i++) ctx(id).emit({ type: 'assistant-text', text: `more ${i}` } as AgentEvent)
    await restart()
    registry.cardTailRows = 5
    expect(status(id)).toBe('waiting')
    await registry.send(id, 'Tabs', { by: HIM })
    expect(resolved(id).at(-1)).toMatchObject({ requestId: 'q2', via: 'message' })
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

  it('Send now on a message queued before the card opened answers it, and its row keeps when he submitted it (I R4-S4)', async () => {
    const id = await startThread()
    // Queued while the thread works; the card opens later (a prototype pins a look in between, and dates his words by this row).
    const queued = registry.queueAdd(id, 'Tabs', { by: HIM })
    if (queued.kind !== 'queued') throw new Error('expected the words to queue behind the running turn')
    await flush()
    ask(id)
    expect(await registry.queueSteer(id, queued.item.id)).toBe('sent')
    await flush()
    expect(resolved(id).map((e) => e.via)).toEqual(['message'])
    const row = rows(id).filter((e) => e.type === 'user-text').at(-1)
    expect(row).toMatchObject({ text: 'Tabs', submittedAt: queued.item.ts })
  })

  it("Send now on a queued forward that answers a card keeps it a forward: its row says so, and a prototype's build_look takes no word from it (I R5-S2)", async () => {
    const s = await registry.create({ projectId: 'p1', threadType: 'prototype', provider: 'claude', title: 'Menu looks' })
    const looks = new Looks({ registry, store, attachmentDir: (session) => join(root, 'attachments', session.id) })
    const off = looks.attach()
    try {
      await registry.send(s.id, 'Prototype the menu')
      await flush()
      ctx(s.id).emit({ type: 'status', status: 'running' })
      await looks.pin(registry.get(s.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/a' })
      // He forwards a finding to the busy prototype: it queues behind the turn. Then the card, and his Send now.
      const queued = registry.queueAdd(s.id, 'From the review: the header wraps', { by: HIM, forward: true })
      if (queued.kind !== 'queued') throw new Error('expected the forward to queue behind the running turn')
      ask(s.id)
      expect(await registry.queueSteer(s.id, queued.item.id)).toBe('sent')
      await flush()
      expect(rows(s.id).filter((e) => e.type === 'user-text').at(-1)).toMatchObject({ text: 'From the review: the header wraps', forward: true })
      // A forward is no word of his on a look: the prototype's own build_look is still refused.
      expect(await looks.build(registry.get(s.id)!, { look: 'A' }, { kind: 'thread', sessionId: s.id })).toMatch(/^refused: he has written nothing/)
    } finally {
      off()
    }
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

  // R8-S1: an order never settles a card, on any path. A board order (Ask for a status, Run again, End review and land)
  // taken while no card is open goes into the running turn; a question the master opens before the model has read it
  // waits for him, as an Ask's does.
  it('a board order steered into a running turn settles no question asked after it was handed over, while unread', async () => {
    knobs.confirms = true
    const id = await startThread()
    expect(registry.queueAdd(id, 'Update your status now.', { steer: true, order: true, by: HIM }).kind).toBe('steered')
    await flush()
    ask(id)
    await flush()
    expect(answers).toEqual([])
    expect(resolved(id)).toEqual([])
    expect(status(id)).toBe('waiting')
  })

  it('a board order still on its way when a question arrives settles no question when it lands', async () => {
    knobs.confirms = true
    const id = await startThread()
    registry.queueAdd(id, 'Update your status now.', { steer: true, order: true, by: HIM })
    ask(id)
    await flush()
    expect(answers).toEqual([])
    expect(resolved(id)).toEqual([])
    expect(status(id)).toBe('waiting')
  })

  // R8-S2: the press's own id rides its user row, steered or queued, so the master's account names the order it is.
  it("a board order's id is on its user row, steered into the turn or queued", async () => {
    const id = await startThread()
    registry.queueAdd(id, 'Update your status now.', { steer: true, order: true, orderId: 'o-steer', by: HIM })
    const queued = await startThread()
    registry.queueAdd(queued, "Run the batch's Gate step again.", { order: true, orderId: 'o-queued', by: HIM })
    const item = registry.queueList(queued)[0]
    await registry.queueSteer(queued, item.id)
    await flush()
    const ids = (sid: string) => rows(sid).flatMap((e) => (e.type === 'user-text' && e.orderId ? [e.orderId] : []))
    expect(ids(id)).toEqual(['o-steer'])
    expect(ids(queued)).toEqual(['o-queued'])
  })

  // R9-S1: the open-card check is at admission only. Once taken, an order keeps its id through every internal handoff
  // until it reaches the harness or waits in the queue: a card that opens on the way holds it, never drops it.
  it('an order the harness refuses mid-turn, a card opening during its handover, waits in the queue with its id and runs once after the answer', async () => {
    knobs.refusesMidTurn = true
    const id = await startThread()
    expect(registry.queueAdd(id, "Run the batch's Gate step again.", { steer: true, order: true, orderId: 'o-1', by: HIM }).kind).toBe('steered')
    // The question opens before the harness's refusal comes back to the fallback.
    ask(id)
    await flush()
    expect(answers).toEqual([])
    expect(status(id)).toBe('waiting')
    expect(registry.queueList(id).map((m) => [m.text, m.order, m.orderId])).toEqual([["Run the batch's Gate step again.", true, 'o-1']])
    // One row for the order, however it went back.
    expect(userTexts(id).filter((t) => t.includes('Gate step'))).toHaveLength(1)
    await registry.answer(id, 'q1', [['Tabs'], ['3000']])
    knobs.refusesMidTurn = false
    ctx(id).emit({ type: 'status', status: 'idle' })
    await flush()
    expect(sent(id).filter((t) => t.includes('Gate step'))).toHaveLength(1)
    expect(registry.queueList(id)).toEqual([])
  })

  it('Send now on a queued order while a card is open leaves the order queued, with its id, the card open', async () => {
    knobs.refusesMidTurn = true
    const id = await startThread()
    const queued = registry.queueAdd(id, "Run the batch's Gate step again.", { order: true, orderId: 'o-2', by: HIM })
    expect(queued.kind).toBe('queued')
    if (queued.kind !== 'queued') return
    ask(id)
    await flush()
    expect(await registry.queueSteer(id, queued.item.id)).toBe('queued')
    await flush()
    expect(answers).toEqual([])
    expect(status(id)).toBe('waiting')
    expect(registry.queueList(id).map((m) => [m.id, m.order, m.orderId])).toEqual([[queued.item.id, true, 'o-2']])
  })

  it('a board order released from the queue into the running turn (Send now) settles no question asked after it', async () => {
    knobs.confirms = true
    const id = await startThread()
    const queued = registry.queueAdd(id, "Run the batch's Gate step again.", { order: true, by: HIM })
    expect(queued.kind).toBe('queued')
    if (queued.kind !== 'queued') return
    await registry.queueSteer(id, queued.item.id)
    await flush()
    ask(id)
    await flush()
    expect(answers).toEqual([])
    expect(status(id)).toBe('waiting')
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

  it("a master on another host is asked at the question, from its own host: never answers the card; a pin gone, a host out of reach or a copy here never does", async () => {
    const BOX = 'env_box'
    // What the master's host says now, asked at each question (thread.askRule): null is "ask him" or "not reached".
    let says: 'never' | 'interview' | null = 'never'
    const asked: { owner: string; via: string; args: unknown }[] = []
    setCrossHostAgents({ hostsOnline: () => [], askRule: async (owner: string, via: string, args: unknown) => (asked.push({ owner, via, args }), { ask: says }) } as unknown as CrossHostAgents)
    try {
      const child = await startThread()
      registry.setBatchMembership(child, 'far-master')
      store.setSetting(`${OWNER_PREFIX}${child}`, BOX)
      // Copies here say never: neither decides.
      registry.masterRules.seedMirror('far-master', { ...registry.masterRules.effectiveOf('far-master'), ask: 'never' })
      registry.masterRules.setMirror('far-master', { ...registry.masterRules.effectiveOf('far-master'), ask: 'never' })
      says = null
      ask(child)
      await flush()
      expect(asked).toEqual([{ owner: BOX, via: child, args: { masterId: 'far-master' } }])
      expect(answers).toEqual([])
      expect(status(child)).toBe('waiting')
      await registry.answer(child, 'q1', [['Tabs'], ['3000']])
      answers.length = 0
      // Its host says never now: the card is answered with the recommended options.
      says = 'never'
      ask(child, 'q2')
      await flush()
      expect(answers.map((a) => a.requestId)).toEqual(['q2'])
    } finally {
      setCrossHostAgents(null)
    }
  })

  it("a far master's host whose read failed with the link still up is asked again while the question is open; its answer that leaves the card his stands", async () => {
    let reply: { ask: 'never' | 'interview' | null } | null = null
    let calls = 0
    setCrossHostAgents({ hostsOnline: () => [], askRule: async () => (calls++, reply) } as unknown as CrossHostAgents)
    const child = await startThread()
    registry.setBatchMembership(child, 'far-master')
    store.setSetting(`${OWNER_PREFIX}${child}`, 'env_box')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      // The call times out (no reply at all): the card stays his for now.
      ask(child)
      await vi.advanceTimersByTimeAsync(50)
      expect([calls, answers.length]).toEqual([1, 0])
      // That host answers again: its never answers the card.
      reply = { ask: 'never' }
      await vi.advanceTimersByTimeAsync(30_000)
      expect(calls).toBe(2)
      expect(answers.map((a) => a.requestId)).toEqual(['q1'])
      // An explicit answer that leaves the card his is not asked again.
      answers.length = 0
      reply = { ask: null }
      ask(child, 'q2')
      await vi.advanceTimersByTimeAsync(50)
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(calls).toBe(3)
      expect(answers).toEqual([])
    } finally {
      vi.useRealTimers()
      setCrossHostAgents(null)
    }
  })

  it("a third host that holds the master and does not answer is asked again as the first is: its silence is never taken as 'ask him' (R4-S4)", async () => {
    // The root's host (the Mac) points at the master's host (the box), which stalls once and then says never.
    let box: { ask: 'never' | 'interview' | null } | null = null
    const asked: string[] = []
    setCrossHostAgents({
      hostsOnline: () => [],
      askRule: async (owner: string) => (asked.push(owner), owner === 'env_mac' ? { ask: null, further: { masterId: 'master-on-the-box', host: 'env_box' } } : box)
    } as unknown as CrossHostAgents)
    const sub = await registry.create({ projectId: 'p1', provider: 'claude', parentId: 'root-on-the-mac', title: 'Third host' })
    await registry.send(sub.id, 'look')
    await flush()
    ctx(sub.id).emit({ type: 'status', status: 'running' })
    store.setSetting(`${OWNER_PREFIX}${sub.id}`, 'env_mac')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      ask(sub.id)
      await vi.advanceTimersByTimeAsync(50)
      expect(asked).toEqual(['env_mac', 'env_box'])
      expect(answers).toEqual([])
      box = { ask: 'never' }
      await vi.advanceTimersByTimeAsync(30_000)
      expect(asked).toEqual(['env_mac', 'env_box', 'env_mac', 'env_box'])
      expect(answers.map((a) => a.requestId)).toEqual(['q1'])
    } finally {
      vi.useRealTimers()
      setCrossHostAgents(null)
    }
  })

  it("a far host's late never for a question he already answered answers no later question (R4-S5)", async () => {
    const held: ((reply: { ask: 'never' | 'interview' | null }) => void)[] = []
    let now: 'never' | 'interview' | null | 'hold' = 'hold'
    setCrossHostAgents({
      hostsOnline: () => [],
      askRule: () => (now === 'hold' ? new Promise((resolve) => held.push(resolve)) : Promise.resolve({ ask: now }))
    } as unknown as CrossHostAgents)
    try {
      const child = await startThread()
      registry.setBatchMembership(child, 'far-master')
      store.setSetting(`${OWNER_PREFIX}${child}`, 'env_box')
      // The first question's read is held on the wire; he answers the card himself.
      ask(child)
      await flush()
      expect(held).toHaveLength(1)
      await registry.answer(child, 'q1', [['Tabs'], ['3000']])
      await flush()
      answers.length = 0
      // He sets the master to Interview and the thread asks again: that read leaves the card his.
      now = 'interview'
      ctx(child).emit({ type: 'status', status: 'running' })
      ask(child, 'q2')
      await flush()
      expect(answers).toEqual([])
      // The old never arrives with the second card open: it answers nothing.
      held[0]({ ask: 'never' })
      await flush()
      expect(answers).toEqual([])
      expect(status(child)).toBe('waiting')
    } finally {
      setCrossHostAgents(null)
    }
  })

  it("a far host's late never answers no later question that a new harness gave the same id (C R5-S1)", async () => {
    const held: ((reply: { ask: 'never' | 'interview' | null }) => void)[] = []
    setCrossHostAgents({ hostsOnline: () => [], askRule: () => new Promise((resolve) => held.push(resolve)) } as unknown as CrossHostAgents)
    try {
      const child = await startThread()
      registry.setBatchMembership(child, 'far-master')
      store.setSetting(`${OWNER_PREFIX}${child}`, 'env_box')
      // The first question's read is held on the wire; he answers the card himself.
      ask(child)
      await flush()
      expect(held).toHaveLength(1)
      await registry.answer(child, 'q1', [['Tabs'], ['3000']])
      await flush()
      answers.length = 0
      // He sets the master to Interview; a new harness asks again under the same id, and that read is on the wire too.
      ctx(child).emit({ type: 'status', status: 'running' })
      ask(child, 'q1')
      await flush()
      expect(held).toHaveLength(2)
      // The old never arrives first, the second card open and its own read still out: it answers nothing.
      held[0]({ ask: 'never' })
      await flush()
      expect(answers).toEqual([])
      expect(status(child)).toBe('waiting')
      held[1]({ ask: 'interview' })
      await flush()
      expect(answers).toEqual([])
    } finally {
      setCrossHostAgents(null)
    }
  })

  it("a far master's host out of reach at the question is asked again when a link comes up, and once after a boot", async () => {
    let says: 'never' | 'interview' | null = null
    setCrossHostAgents({ hostsOnline: () => [], askRule: async () => ({ ask: says }) } as unknown as CrossHostAgents)
    try {
      const child = await startThread()
      registry.setBatchMembership(child, 'far-master')
      store.setSetting(`${OWNER_PREFIX}${child}`, 'env_box')
      // The box restarts as the thread asks: the card stays his.
      ask(child)
      await flush()
      expect(answers).toEqual([])
      // The link comes back (index.ts linkOpened, peerCalls.onRegister): its never answers the card.
      says = 'never'
      registry.recheckWaiting()
      await flush()
      expect(answers.map((a) => a.requestId)).toEqual(['q1'])
      // Asked again with the host away, then this host restarts: the boot's sweep asks once more.
      answers.length = 0
      says = null
      ask(child, 'q2')
      await flush()
      await restart()
      says = 'never'
      registry.answerAwayWaiting()
      await flush()
      expect(resolved(child).at(-1)).toMatchObject({ requestId: 'q2', answers: [['Spaces (Recommended)'], ['3000']] })
    } finally {
      setCrossHostAgents(null)
    }
  })

  it("a subagent a far root sent back to its master's host is ruled by the master's row here, read live, as the parent's host points (R3-S5)", async () => {
    const asked: { owner: string; args: unknown }[] = []
    let further: { masterId: string; host?: string } | undefined
    setCrossHostAgents({ hostsOnline: () => [], askRule: async (owner: string, _via: string, args: unknown) => (asked.push({ owner, args }), { ask: null, ...(further ? { further } : {}) }) } as unknown as CrossHostAgents)
    try {
      // The master is here (never, the default); its root runs on the Mac and spawned this subagent back here.
      const master = await startThread()
      registry.setMaster(master, true)
      const sub = await registry.create({ projectId: 'p1', provider: 'claude', parentId: 'root-on-the-mac', title: 'Back home' })
      await registry.send(sub.id, 'look')
      await flush()
      ctx(sub.id).emit({ type: 'status', status: 'running' })
      store.setSetting(`${OWNER_PREFIX}${sub.id}`, 'env_mac')
      further = { masterId: master, host: 'env_box' }
      ask(sub.id)
      await flush()
      expect(asked).toEqual([{ owner: 'env_mac', args: { parentId: 'root-on-the-mac' } }])
      expect(answers.map((a) => a.sessionId)).toEqual([sub.id])
      // He unpins the master here: the same pointer answers nothing for him.
      answers.length = 0
      registry.setMaster(master, false)
      ask(sub.id, 'q2')
      await flush()
      expect(answers).toEqual([])
    } finally {
      setCrossHostAgents(null)
    }
  })

  it('a subagent another host spawned here asks by its parent\'s host now, not the ask its brief carried', async () => {
    let says: 'never' | 'interview' | null = 'interview'
    const asked: unknown[] = []
    setCrossHostAgents({ hostsOnline: () => [], askRule: async (_owner: string, _via: string, args: unknown) => (asked.push(args), { ask: says }) } as unknown as CrossHostAgents)
    try {
      const sub = await registry.create({ projectId: 'p1', provider: 'claude', parentId: 'thread-on-the-box', title: 'Far sub' })
      await registry.send(sub.id, 'look', { standing: { ...registry.masterRules.effectiveOf('x'), ask: 'never' } })
      await flush()
      ctx(sub.id).emit({ type: 'status', status: 'running' })
      store.setSetting(`${OWNER_PREFIX}${sub.id}`, 'env_box')
      ask(sub.id)
      await flush()
      expect(asked).toEqual([{ parentId: 'thread-on-the-box' }])
      expect(answers).toEqual([])
      expect(status(sub.id)).toBe('waiting')
    } finally {
      setCrossHostAgents(null)
    }
  })

  it('a rule he changes to never answers a question already waiting under interview', async () => {
    const master = await startThread()
    registry.setMaster(master, true)
    registry.patchStanding(master, { ask: 'interview' })
    const child = await startThread({ masterId: master })
    ask(child)
    await flush()
    expect(status(child)).toBe('waiting')
    expect(answers).toEqual([])
    registry.patchStanding(master, { ask: 'never' })
    await flush()
    expect(answers).toEqual([{ sessionId: child, requestId: 'q1', answers: [['Spaces (Recommended)'], ['3000']] }])
  })

  it('a master he unpinned answers nothing for him: its thread asks him', async () => {
    const master = await startThread()
    registry.setMaster(master, true)
    const child = await startThread({ masterId: master })
    registry.setMaster(master, false)
    ask(child)
    await flush()
    expect(answers).toEqual([])
    expect(status(child)).toBe('waiting')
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

describe('/compact sent straight while a card is open (R1-S5)', () => {
  it('answers no card and reaches no harness as words: it waits in the queue for the turn to end', async () => {
    const id = await startThread()
    ask(id)
    const before = sends.get(id)!.length
    // A window whose snapshot took the thread for idle sends the command straight.
    await registry.send(id, '/compact', { by: HIM })
    await flush()
    expect(resolved(id)).toEqual([])
    expect(answers).toEqual([])
    expect(status(id)).toBe('waiting')
    expect(sends.get(id)!.length).toBe(before)
    expect(registry.queueList(id).map((m) => m.text)).toEqual(['/compact'])
  })
})
