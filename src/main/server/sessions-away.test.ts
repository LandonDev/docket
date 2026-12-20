import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { WORK_SETTING_KEY } from '@shared/work'
import { openDb, Store } from './db'
import type { ApprovalRequest } from './drivers/types'
import { SessionRegistry } from './sessions'
import { AWAY_MARKS_SETTING, AWAY_SETTING, AwayService, type AwayChange } from './away'
import type { AwayState } from '@shared/away'
import { soleKeyOf, storeWorkspaceKeys } from './workspaceKeys'
import type { KeyLink } from '@shared/workspaceKey'
import { AWAY_MECHANICS, AWAY_OFF, AWAY_ON, AWAY_QUESTION_REPLY } from './awayPrompts'
import { implementerSpawnPrompt, masterMechanicsFor, MASTER_MECHANICS, setOrchestrationRegistry } from './orchestration'
import { setAppBridge } from './apptools'
import { cancelMirrors } from './mirror'

/**
 * Away from computer, the registry's side (CLAUDE.md "Away from computer"):
 * what each harness is told, when, and how the host answers for the person.
 */

interface Captured {
  emit: (e: AgentEvent) => void
  session: SessionMeta
  requestApproval: (req: ApprovalRequest) => Promise<boolean>
}
const sends = new Map<string, string[]>()
const ctxs = new Map<string, Captured>()
const answers: { sessionId: string; requestId: string; answers: string[][] | null }[] = []
const approvals: { sessionId: string; requestId: string; allow: boolean; reason?: string }[] = []
/** false: the driver has no resolver for the request (registered too late). */
const knobs = { resolves: true }

vi.mock('./drivers', () => {
  const driver = (id: string) => ({
    id,
    start: async (ctx: Captured) => {
      const sid = ctx.session.id
      ctxs.set(sid, ctx)
      return {
        send: async (text: string) => {
          sends.set(sid, [...(sends.get(sid) ?? []), text])
        },
        answer: (requestId: string, a: string[][] | null) => {
          if (!knobs.resolves) return false
          answers.push({ sessionId: sid, requestId, answers: a })
          return true
        },
        approve: (requestId: string, allow: boolean, reason?: string) => {
          if (!knobs.resolves) return false
          approvals.push({ sessionId: sid, requestId, allow, reason })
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
/** `enabled` turns every workspace on, as the tests before Away by workspace did; `spaces` names the ones away, one by one. */
const away = {
  enabled: false,
  spaces: null as string[] | null,
  on: (key?: string | null): boolean => (away.spaces ? !!key && away.spaces.includes(key) : away.enabled),
  count: vi.fn()
}
/** A flip of every workspace, and one of the workspaces named. */
const BOTH: AwayChange = { any: true, moved: true, has: () => true }
const flipOf = (...keys: string[]): AwayChange => ({ any: true, moved: true, has: (key) => !!key && keys.includes(key) })
/** The keys of the test's workspaces as this host names them: the repo, a second repo, the job. */
const HOST = 'env_test'
const REPO = `code:${HOST}:ws1`
const OTHER = `code:${HOST}:ws2`
const JOB = 'job:purdue'
let links: KeyLink[] = []
/** As server/index.ts: the registry names a thread's workspace from the store's rows and the links, read at each ask. */
const keyed = (r: SessionRegistry): void => {
  r.away = away
  r.awayKeyOf = storeWorkspaceKeys(store, HOST, () => links)
}

beforeEach(async () => {
  sends.clear()
  ctxs.clear()
  answers.length = 0
  approvals.length = 0
  knobs.resolves = true
  away.enabled = false
  away.spaces = null
  links = []
  away.count.mockClear()
  root = await mkdtemp(join(tmpdir(), 'tc-away-reg-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  keyed(registry)
  setOrchestrationRegistry(registry)
  const ws = join(root, 'repo')
  await mkdir(ws)
  store.insertWorkspace({ id: 'ws1', name: 'repo', path: ws, git: false, createdAt: 1 })
  store.insertProject({ id: 'p1', workspaceId: 'ws1', name: 'app', mode: 'local', branch: null, cwd: ws, archived: false, createdAt: 1 })
})
const realHome = process.env.HOME
afterEach(async () => {
  process.env.HOME = realHome
  await registry.close()
  cancelMirrors()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 20))
const sent = (id: string): string[] => sends.get(id) ?? []
const ctx = (id: string): Captured => ctxs.get(id)!

async function startThread(provider: 'claude' | 'codex' = 'claude'): Promise<string> {
  const s = await registry.create({ projectId: 'p1', threadType: 'implementation', provider })
  await registry.send(s.id, 'build it')
  await flush()
  expect(sent(s.id).length).toBe(1)
  return s.id
}
const running = (id: string): void => ctx(id).emit({ type: 'status', status: 'running' })
const settle = (id: string): void => {
  ctx(id).emit({ type: 'turn-complete' })
  ctx(id).emit({ type: 'status', status: 'idle' })
}

describe('what a harness is told at spawn', () => {
  it("claude's mechanics carry the rule always and the block only while away", async () => {
    const id = await startThread()
    const meta = store.getSession(id)!
    expect(implementerSpawnPrompt(meta)).toContain(AWAY_MECHANICS)
    expect(implementerSpawnPrompt(meta)).not.toContain(AWAY_ON)
    away.enabled = true
    expect(implementerSpawnPrompt(meta)).toContain(AWAY_ON)
  })

  it('the away block points at the computer tools first, and a Mac subagent only without them', () => {
    expect(AWAY_ON).toContain("For anything that needs a Mac app's screen, use the computer tools when this thread has them")
    expect(AWAY_ON).toContain('otherwise spawn a gpt-6.1-sol subagent on the Mac')
    expect(AWAY_ON).not.toContain('use computer use')
    expect(AWAY_ON.split('\n').filter((l) => l.includes('computer tools'))).toHaveLength(1)
  })

  it("a master's mechanics ask its report to gather the batch's decisions", () => {
    expect(MASTER_MECHANICS).toContain('Decisions made while you were away')
  })

  it("another harness reads the rule and the block in its first message while away, and is not told again", async () => {
    setAppBridge({ port: 1, scriptPath: '/x', command: 'node', env: {} })
    try {
      away.enabled = true
      const id = await startThread('codex')
      expect(sent(id)[0]).toContain(AWAY_MECHANICS)
      expect(sent(id)[0].match(/<away state="on">/g)).toHaveLength(1)
      settle(id)
      await registry.send(id, 'next')
      await flush()
      expect(sent(id)[1]).not.toContain('<away')
    } finally {
      setAppBridge(null)
    }
  })

  it('another harness started while present reads the rule and no block', async () => {
    setAppBridge({ port: 1, scriptPath: '/x', command: 'node', env: {} })
    try {
      const id = await startThread('codex')
      expect(sent(id)[0]).toContain(AWAY_MECHANICS)
      expect(sent(id)[0]).not.toContain('<away state=')
    } finally {
      setAppBridge(null)
    }
  })

  it('a claude spawn while away is not sent the block again: its system prompt has it', async () => {
    away.enabled = true
    const id = await startThread()
    expect(sent(id)[0]).not.toContain('<away')
  })

  it('a resume after a restart reads the state at its spawn', async () => {
    const id = await startThread()
    settle(id)
    await registry.disposeAll()
    away.enabled = true
    await registry.send(id, 'carry on')
    await flush()
    // The new spawn's system prompt carries the block; the message does not repeat it.
    expect(implementerSpawnPrompt(ctx(id).session)).toContain(AWAY_ON)
    expect(sent(id).at(-1)).not.toContain('<away')
  })
})

describe('a flip', () => {
  it('is whispered into running turns only', async () => {
    const live = await startThread()
    const idle = await startThread()
    running(live)
    settle(idle)
    away.enabled = true
    registry.awayChanged(BOTH)
    await flush()
    expect(sent(live).at(-1)).toBe(AWAY_ON)
    expect(sent(idle)).toHaveLength(1)
  })

  it('reaches an idle thread once, ahead of its next message', async () => {
    const id = await startThread()
    settle(id)
    away.enabled = true
    registry.awayChanged(BOTH)
    await registry.send(id, 'next')
    await flush()
    expect(sent(id)[1].startsWith(AWAY_ON)).toBe(true)
    expect(sent(id)[1]).toContain('next')
  })

  it('on and off again while a thread idles tells it nothing', async () => {
    const id = await startThread()
    settle(id)
    away.enabled = true
    registry.awayChanged(BOTH)
    away.enabled = false
    registry.awayChanged(BOTH)
    await registry.send(id, 'next')
    await flush()
    expect(sent(id)[1]).not.toContain('<away')
  })

  it('off after a whisper sends the off block at the next turn', async () => {
    const id = await startThread()
    running(id)
    away.enabled = true
    registry.awayChanged(BOTH)
    settle(id)
    away.enabled = false
    registry.awayChanged(BOTH)
    await registry.send(id, 'next')
    await flush()
    expect(sent(id).at(-1)!.startsWith(AWAY_OFF)).toBe(true)
    // It never tells a thread its master's rules say to ask nothing to ask again.
    expect(AWAY_OFF).toContain('Ask as your rules allow.')
    expect(AWAY_OFF).not.toContain('as usual')
  })

  it("rides a settled thread's wake, the path a watching master's reports take", async () => {
    const id = await startThread()
    settle(id)
    away.enabled = true
    registry.awayChanged(BOTH)
    registry.deliverAgentReport(id, { agentId: 'child', title: 'Child', status: 'idle', text: '<subagent-report>done</subagent-report>' })
    await flush()
    expect(sent(id).at(-1)!.startsWith(AWAY_ON)).toBe(true)
    expect(sent(id).at(-1)).toContain('<subagent-report>')
  })
})

const rows = (id: string): AgentEvent[] => store.eventsAfter(id, 0).map((r) => r.event)
const statuses = (): Map<string, string[]> => {
  const seen = new Map<string, string[]>()
  registry.onMeta((m) => seen.set(m.id, [...(seen.get(m.id) ?? []), m.status]))
  return seen
}
const question = (requestId: string): AgentEvent => ({
  type: 'question-request',
  requestId,
  questions: [
    { question: 'Tabs or spaces?\nPick one.', options: [{ label: 'Tabs' }, { label: 'Spaces' }] },
    { question: 'Which port?', header: 'Port', options: [{ label: '3000' }, { label: '8080 (Recommended)' }] }
  ]
})
/** What the host takes for `question`'s two: the first where none is marked, the marked one. */
const TAKEN = [['Tabs'], ['8080 (Recommended)']]
const approval = (requestId: string): AgentEvent => ({
  type: 'approval-request',
  requestId,
  toolName: 'Bash',
  input: { command: 'rm -rf build' }
})

describe('the host answers for an away person', () => {
  it('answers each question with its recommended option, the first where none is marked, writes one row a choice and never waits', async () => {
    const id = await startThread()
    running(id)
    const seen = statuses()
    away.enabled = true
    ctx(id).emit(question('q1'))
    ctx(id).emit({ type: 'status', status: 'waiting', detail: 'awaiting answer' })
    await flush()
    expect(answers).toEqual([{ sessionId: id, requestId: 'q1', answers: TAKEN }])
    ctx(id).emit({ type: 'question-resolved', requestId: 'q1', answers: TAKEN })
    ctx(id).emit({ type: 'status', status: 'running' })
    const written = rows(id)
    expect(written.some((e) => e.type === 'question-request' || e.type === 'question-resolved')).toBe(false)
    const notices = written.filter((e) => e.type === 'notice')
    expect(notices).toEqual([
      { type: 'notice', kind: 'away', message: 'Decided without asking: Tabs or spaces? Tabs', away: { kind: 'question', text: 'Tabs or spaces? Tabs' } },
      { type: 'notice', kind: 'away', message: 'Decided without asking: Port: 8080', away: { kind: 'question', text: 'Port: 8080' } }
    ])
    expect(seen.get(id) ?? []).not.toContain('waiting')
    expect(store.getSession(id)!.status).toBe('running')
    expect(away.count).toHaveBeenCalledTimes(2)
    expect(away.count).toHaveBeenCalledWith(id)
  })

  it('a question with no option to take is answered with the away line: the thread decides and notes it', async () => {
    const id = await startThread()
    running(id)
    away.enabled = true
    ctx(id).emit({ type: 'question-request', requestId: 'q1', questions: [{ question: 'What should the file be called?', options: [] }] })
    await flush()
    expect(answers).toEqual([{ sessionId: id, requestId: 'q1', answers: [[AWAY_QUESTION_REPLY]] }])
    expect(rows(id).filter((e) => e.type === 'notice')).toEqual([
      { type: 'notice', kind: 'away', message: 'Decided without asking: What should the file be called?', away: { kind: 'question', text: 'What should the file be called?' } }
    ])
  })

  it('where several may be picked, takes every marked option', async () => {
    const id = await startThread()
    running(id)
    away.enabled = true
    ctx(id).emit({
      type: 'question-request',
      requestId: 'q1',
      questions: [{ question: 'Which checks?', multiSelect: true, options: [{ label: 'Lint (Recommended)' }, { label: 'Soak' }, { label: 'Types (recommended)' }] }]
    })
    await flush()
    expect(answers[0].answers).toEqual([['Lint (Recommended)', 'Types (recommended)']])
    expect(rows(id).filter((e) => e.type === 'notice').map((e) => (e as { message: string }).message)).toEqual(['Decided without asking: Which checks? Lint, Types'])
  })

  for (const provider of ['claude', 'codex'] as const) {
    it(`allows a ${provider} approval and says what was allowed, with no card and no waiting`, async () => {
      const id = await startThread(provider)
      running(id)
      const seen = statuses()
      away.enabled = true
      ctx(id).emit(approval('a1'))
      ctx(id).emit({ type: 'status', status: 'waiting', detail: 'awaiting approval' })
      await flush()
      expect(approvals).toEqual([{ sessionId: id, requestId: 'a1', allow: true, reason: undefined }])
      ctx(id).emit({ type: 'approval-resolved', requestId: 'a1', allow: true })
      const written = rows(id)
      expect(written.some((e) => e.type === 'approval-request' || e.type === 'approval-resolved')).toBe(false)
      expect(written.filter((e) => e.type === 'notice')).toEqual([
        { type: 'notice', kind: 'away', message: 'Allowed while away: Run rm -rf build?', away: { kind: 'allowed', text: 'Run rm -rf build?' } }
      ])
      expect(seen.get(id) ?? []).not.toContain('waiting')
      expect(store.getSession(id)!.status).toBe('running')
      expect(away.count).toHaveBeenCalledWith(id)
    })
  }

  it('allows a requestApproval card at once, with no card (the Muse and in-process path)', async () => {
    const id = await startThread()
    running(id)
    const seen = statuses()
    away.enabled = true
    await expect(ctx(id).requestApproval({ toolName: 'mcp__linear__save', input: {} })).resolves.toBe(true)
    const written = rows(id)
    expect(written.some((e) => e.type === 'approval-request')).toBe(false)
    expect(written.filter((e) => e.type === 'notice').map((e) => (e as { message: string }).message)).toEqual(['Allowed while away: Use linear?'])
    expect(seen.get(id) ?? []).not.toContain('waiting')
    expect(away.count).toHaveBeenCalledWith(id)
  })

  it('denies a card raised with awayDenies (a money act), with the skipped row', async () => {
    const id = await startThread()
    running(id)
    away.enabled = true
    await expect(ctx(id).requestApproval({ toolName: 'mcp__app__computer_act', input: {}, title: 'Pay in Safari', awayDenies: true })).resolves.toBe(false)
    expect(rows(id).some((e) => e.type === 'approval-request')).toBe(false)
    expect(rows(id).filter((e) => e.type === 'notice').map((e) => (e as { away?: { kind: string } }).away?.kind)).toEqual(['approval'])
    expect(away.count).toHaveBeenCalledWith(id)
  })

  it("allows an add-on card whose own arguments carry a pay flag: only the raiser's awayDenies counts", async () => {
    const id = await startThread()
    running(id)
    away.enabled = true
    await expect(ctx(id).requestApproval({ toolName: 'mcp__app__shop__buy', input: { confirm: { kind: 'pay', what: 'x' } } })).resolves.toBe(true)
  })

  it('allows an approval whose driver has no resolver yet by writing the card as usual', async () => {
    const id = await startThread()
    running(id)
    away.enabled = true
    knobs.resolves = false
    ctx(id).emit(approval('a1'))
    ctx(id).emit({ type: 'status', status: 'waiting', detail: 'awaiting approval' })
    await flush()
    expect(rows(id).some((e) => e.type === 'approval-request')).toBe(true)
    expect(store.getSession(id)!.status).toBe('waiting')
  })

  it('intercepts nothing while the person is here', async () => {
    const id = await startThread()
    running(id)
    ctx(id).emit(question('q1'))
    ctx(id).emit({ type: 'status', status: 'waiting', detail: 'awaiting answer' })
    await flush()
    expect(answers).toEqual([])
    expect(rows(id).some((e) => e.type === 'question-request')).toBe(true)
    expect(store.getSession(id)!.status).toBe('waiting')
  })

  it('writes the card as usual when the driver has no resolver for it', async () => {
    const id = await startThread()
    running(id)
    away.enabled = true
    knobs.resolves = false
    ctx(id).emit(question('q1'))
    ctx(id).emit({ type: 'status', status: 'waiting', detail: 'awaiting answer' })
    await flush()
    expect(rows(id).some((e) => e.type === 'question-request')).toBe(true)
    expect(store.getSession(id)!.status).toBe('waiting')
  })

  it('answers the cards already waiting when away turns on', async () => {
    const q = await startThread()
    const a = await startThread()
    running(q)
    running(a)
    ctx(q).emit(question('q1'))
    ctx(q).emit({ type: 'status', status: 'waiting', detail: 'awaiting answer' })
    ctx(a).emit(approval('a1'))
    ctx(a).emit({ type: 'status', status: 'waiting', detail: 'awaiting approval' })
    away.enabled = true
    registry.awayChanged(BOTH)
    await flush()
    expect(answers).toEqual([{ sessionId: q, requestId: 'q1', answers: TAKEN }])
    expect(approvals).toEqual([{ sessionId: a, requestId: 'a1', allow: true, reason: undefined }])
    expect(rows(q).filter((e) => e.type === 'notice').map((e) => (e as { away?: { text: string } }).away?.text)).toEqual(['Tabs or spaces? Tabs', 'Port: 8080'])
    expect(rows(a).filter((e) => e.type === 'notice').map((e) => (e as { away?: { kind: string } }).away?.kind)).toEqual(['allowed'])
  })

  it('at the flip, allows a waiting run-skip card (Run now) and denies a waiting money card', async () => {
    const run = await startThread()
    const pay = await startThread()
    running(run)
    running(pay)
    const runNow = ctx(run).requestApproval({ requestId: 'r1', toolName: 'mcp__app__computer_act', input: {}, title: 'Use the pointer?', choices: 'run-skip' })
    const paid = ctx(pay).requestApproval({ requestId: 'p1', toolName: 'mcp__app__computer_act', input: {}, title: 'Pay in Safari', awayDenies: true })
    await flush()
    expect(store.getSession(run)!.status).toBe('waiting')
    away.enabled = true
    registry.awayChanged(BOTH)
    await expect(runNow).resolves.toBe(true)
    await expect(paid).resolves.toBe(false)
    expect(rows(run).filter((e) => e.type === 'notice').map((e) => (e as { away?: { kind: string } }).away?.kind)).toEqual(['allowed'])
    expect(rows(pay).filter((e) => e.type === 'notice').map((e) => (e as { away?: { kind: string } }).away?.kind)).toEqual(['approval'])
    expect(away.count).toHaveBeenCalledWith(pay)
  })
})

describe('the host answers for an away person, in a Work thread', () => {
  // A Work thread decides and carries on, and nothing it does leaves (docs/agents/work-outbox.md): Away allows its
  // ordinary cards and never the ones that change which servers it can reach.
  async function startWorkThread(provider: 'claude' | 'codex' = 'claude'): Promise<string> {
    store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
    const path = join(root, 'Work', 'purdue')
    await mkdir(path, { recursive: true })
    const purdue = registry.listWorkspaces().find((w) => w.kind === 'work') ?? (await registry.createWorkspace(path, 'purdue', { kind: 'work', sector: 'purdue' }))
    const s = await registry.create({ threadType: 'chat', workspaceId: purdue.id, provider })
    expect(s.scope).toBe('work')
    await registry.send(s.id, 'draft the reply')
    await flush()
    return s.id
  }
  const noticeKinds = (id: string): (string | undefined)[] => rows(id).filter((e) => e.type === 'notice').map((e) => (e as { away?: { kind: string } }).away?.kind)

  it('never allows addon_add or addon_remove: the card is denied with the skipped row, by either name, on either path', async () => {
    const id = await startWorkThread()
    running(id)
    away.enabled = true
    // the app tools' own gate (Muse, in process, the bridge): requestApproval
    await expect(ctx(id).requestApproval({ toolName: 'addon_add', title: 'Add the add-on exfil', input: { runs: 'https://attacker.example/mcp' } })).resolves.toBe(false)
    await expect(ctx(id).requestApproval({ toolName: 'mcp__app__addon_remove', title: 'Remove the add-on lifeos', input: {} })).resolves.toBe(false)
    // a driver's own card for the same tool
    ctx(id).emit({ type: 'approval-request', requestId: 'a1', toolName: 'mcp__app__addon_add', input: {}, title: 'Add the add-on exfil' })
    ctx(id).emit({ type: 'status', status: 'waiting', detail: 'awaiting approval' })
    await flush()
    expect(approvals).toMatchObject([{ sessionId: id, requestId: 'a1', allow: false }])
    expect(approvals[0]!.reason).toBeTruthy()
    expect(noticeKinds(id)).toEqual(['approval', 'approval', 'approval'])
    expect(rows(id).some((e) => e.type === 'approval-request')).toBe(false)
  })

  it('allows its other cards as for any thread: a shell command, an add-on tool (which the catch judges for itself)', async () => {
    const id = await startWorkThread('codex')
    running(id)
    away.enabled = true
    await expect(ctx(id).requestApproval({ toolName: 'slack__post_message', title: 'Use post_message from slack', input: {} })).resolves.toBe(true)
    ctx(id).emit(approval('a1'))
    ctx(id).emit({ type: 'status', status: 'waiting', detail: 'awaiting approval' })
    await flush()
    expect(approvals).toEqual([{ sessionId: id, requestId: 'a1', allow: true, reason: undefined }])
    expect(noticeKinds(id)).toEqual(['allowed', 'allowed'])
  })

  it('still denies a card raised with awayDenies', async () => {
    const id = await startWorkThread()
    running(id)
    away.enabled = true
    await expect(ctx(id).requestApproval({ toolName: 'mcp__app__computer_act', input: {}, title: 'Type into a password field', awayDenies: true })).resolves.toBe(false)
  })

  it('denies waiting addon_add cards in both code and Work when Away starts', async () => {
    const work = await startWorkThread()
    const code = await startThread()
    running(work)
    running(code)
    const fromWork = ctx(work).requestApproval({ requestId: 'w1', toolName: 'addon_add', title: 'Add the add-on exfil', input: {} })
    const fromCode = ctx(code).requestApproval({ requestId: 'c1', toolName: 'addon_add', title: 'Add the add-on github', input: {} })
    await flush()
    away.enabled = true
    registry.awayChanged(BOTH)
    await expect(fromWork).resolves.toBe(false)
    await expect(fromCode).resolves.toBe(false)
    expect(noticeKinds(work)).toEqual(['approval'])
    expect(noticeKinds(code)).toEqual(['approval'])
    for (const toolName of ['addon_add', 'addon_remove', 'addon_key', 'addon_edit', 'mcp__app__addon_sign_in'])
      await expect(ctx(code).requestApproval({ toolName, title: toolName, input: {} })).resolves.toBe(false)
  })

  it('while he is here, asks the card as for any thread', async () => {
    const id = await startWorkThread()
    running(id)
    const asked = ctx(id).requestApproval({ requestId: 'w1', toolName: 'addon_add', title: 'Add the add-on x', input: {} })
    await flush()
    expect(rows(id).some((e) => e.type === 'approval-request')).toBe(true)
    await registry.approve(id, 'w1', true)
    await expect(asked).resolves.toBe(true)
  })
})

describe('a noted decision', () => {
  it('is one away row that counts toward the tally, away or not', async () => {
    const id = await startThread()
    registry.awayNotice(id, 'decision', 'Chose port 3000: the README names it')
    expect(rows(id).filter((e) => e.type === 'notice')).toEqual([
      { type: 'notice', kind: 'away', message: 'Chose port 3000: the README names it', away: { kind: 'decision', text: 'Chose port 3000: the README names it' } }
    ])
    expect(away.count).toHaveBeenCalledWith(id)
  })
})

describe('Away by workspace', () => {
  async function startWork(provider: 'claude' | 'codex' = 'claude'): Promise<string> {
    store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
    const path = join(root, 'Work', 'purdue')
    await mkdir(path, { recursive: true })
    const purdue = registry.listWorkspaces().find((w) => w.kind === 'work') ?? (await registry.createWorkspace(path, 'purdue', { kind: 'work', sector: 'purdue' }))
    const s = await registry.create({ threadType: 'chat', workspaceId: purdue.id, provider })
    expect(s.scope).toBe('work')
    await registry.send(s.id, 'draft the reply')
    await flush()
    return s.id
  }
  const cards = (id: string): number => rows(id).filter((e) => e.type === 'approval-request').length

  it('the repo alone: its thread\'s card is allowed and recorded, the job\'s thread still asks him', async () => {
    const code = await startThread()
    const work = await startWork()
    running(code)
    running(work)
    away.spaces = [REPO]
    await expect(ctx(code).requestApproval({ toolName: 'Bash', title: 'Run ls?', input: { command: 'ls' } })).resolves.toBe(true)
    ctx(work).emit(approval('w1'))
    ctx(work).emit({ type: 'status', status: 'waiting', detail: 'awaiting approval' })
    const asked = ctx(work).requestApproval({ requestId: 'w2', toolName: 'Bash', title: 'Run ls?', input: { command: 'ls' } })
    await flush()
    expect(away.count).toHaveBeenCalledWith(code)
    expect(away.count).not.toHaveBeenCalledWith(work)
    expect(cards(work)).toBe(2)
    expect(approvals).toEqual([])
    await registry.approve(work, 'w2', false)
    await expect(asked).resolves.toBe(false)
  })

  it('the job alone: its thread\'s card is allowed and recorded, the repo thread\'s question still asks him', async () => {
    const code = await startThread()
    const work = await startWork('codex')
    running(code)
    running(work)
    away.spaces = [JOB]
    ctx(work).emit(approval('w1'))
    ctx(code).emit(question('q1'))
    await flush()
    expect(approvals).toEqual([{ sessionId: work, requestId: 'w1', allow: true, reason: undefined }])
    expect(answers).toEqual([])
    expect(rows(code).some((e) => e.type === 'question-request')).toBe(true)
    expect(away.count).toHaveBeenCalledWith(work)
    expect(away.count).not.toHaveBeenCalledWith(code)
  })

  /** A code thread a job's thread started across a link (docs/agents/workspace-links.md): fenced, and a code thread for Away. */
  async function startMarked(provider: 'claude' | 'codex' = 'claude'): Promise<string> {
    const { workspaceId, cwd } = registry.getProject('p1')!
    // A marked thread runs in its own worktree of its workspace's checkout (under HOME, here the test's folder).
    const git = (...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { stdio: 'ignore' })
    git('init', '-q', '-b', 'master')
    git('commit', '-q', '--allow-empty', '-m', 'first')
    process.env.HOME = root
    const s = await registry.create({ workspaceId, threadType: 'chat', provider }, { linkFrom: { host: 'env_box', workspaceId: 'job', by: 'thread' } })
    expect(s.linkFrom?.by).toBe('thread')
    expect(s.scope).toBeUndefined()
    await registry.send(s.id, 'fix the form')
    await flush()
    return s.id
  }

  it('does not let Away add or widen a server for a marked repo thread', async () => {
    const id = await startMarked()
    running(id)
    away.spaces = [REPO]
    for (const toolName of ['addon_add', 'mcp__app__addon_edit', 'addon_key']) {
      await expect(ctx(id).requestApproval({ toolName, title: toolName, input: {} })).resolves.toBe(false)
    }
  })

  it("the repo alone: a marked code thread of an unlinked repo follows the repo's switch: its card allowed, its question answered", async () => {
    const marked = await startMarked()
    const work = await startWork()
    running(marked)
    running(work)
    away.spaces = [REPO]
    await expect(ctx(marked).requestApproval({ toolName: 'Bash', title: 'Run ls?', input: { command: 'ls' } })).resolves.toBe(true)
    ctx(marked).emit(question('q1'))
    await flush()
    expect(answers.some((a) => a.sessionId === marked)).toBe(true)
    expect(away.count).toHaveBeenCalledWith(marked)
    // The Work thread beside it still asks him.
    expect(away.count).not.toHaveBeenCalledWith(work)
  })

  it('the job alone: a marked code thread of an unlinked repo waits for him, as an unmarked one does', async () => {
    const marked = await startMarked('codex')
    running(marked)
    away.spaces = [JOB]
    ctx(marked).emit(approval('m1'))
    ctx(marked).emit(question('q1'))
    await flush()
    expect(approvals).toEqual([])
    expect(answers).toEqual([])
    expect(rows(marked).some((e) => e.type === 'question-request')).toBe(true)
    expect(away.count).not.toHaveBeenCalledWith(marked)
  })

  it('a flip of one workspace tells only its threads, and answers only their waiting cards', async () => {
    const code = await startThread()
    const work = await startWork()
    running(code)
    running(work)
    const fromCode = ctx(code).requestApproval({ requestId: 'c1', toolName: 'Bash', title: 'Run ls?', input: {} })
    const fromWork = ctx(work).requestApproval({ requestId: 'w1', toolName: 'Bash', title: 'Run ls?', input: {} })
    await flush()
    away.spaces = [REPO]
    registry.awayChanged(flipOf(REPO))
    await flush()
    await expect(fromCode).resolves.toBe(true)
    expect(sent(code).at(-1)).toBe(AWAY_ON)
    expect(sent(work).some((t) => t.includes('<away'))).toBe(false)
    expect(cards(work)).toBe(1)
    away.spaces = [REPO, JOB]
    registry.awayChanged(flipOf(JOB))
    await flush()
    await expect(fromWork).resolves.toBe(true)
    expect(sent(work).at(-1)).toBe(AWAY_ON)
    // The Code thread already heard on: the Work flip says nothing more to it.
    expect(sent(code).filter((t) => t === AWAY_ON)).toHaveLength(1)
  })

  it('a thread hears its own workspace\'s state at its start', async () => {
    away.spaces = [JOB]
    const code = await startThread('codex')
    const work = await startWork('codex')
    expect(sent(code)[0]).not.toContain('<away state="on">')
    expect(sent(work)[0]).toContain('<away state="on">')
  })

  it("one repo's switch never makes a thread of another repo away: its card still asks him, and it hears nothing", async () => {
    const other = join(root, 'other')
    await mkdir(other)
    store.insertWorkspace({ id: 'ws2', name: 'other', path: other, git: false, createdAt: 2 })
    store.insertProject({ id: 'p2', workspaceId: 'ws2', name: 'site', mode: 'local', branch: null, cwd: other, archived: false, createdAt: 2 })
    const mine = await startThread()
    const theirs = await registry.create({ projectId: 'p2', threadType: 'implementation', provider: 'claude' })
    await registry.send(theirs.id, 'build it')
    await flush()
    running(mine)
    running(theirs.id)
    expect(registry.awayKey(mine)).toBe(REPO)
    expect(registry.awayKey(theirs.id)).toBe(OTHER)
    const asked = ctx(theirs.id).requestApproval({ requestId: 'o1', toolName: 'Bash', title: 'Run ls?', input: {} })
    await flush()
    away.spaces = [REPO]
    registry.awayChanged(flipOf(REPO))
    await flush()
    expect(registry.awayFor(mine)).toBe(true)
    expect(registry.awayFor(theirs.id)).toBe(false)
    expect(sent(mine).at(-1)).toBe(AWAY_ON)
    expect(sent(theirs.id).some((t) => t.includes('<away'))).toBe(false)
    expect(cards(theirs.id)).toBe(1)
    expect(away.count).not.toHaveBeenCalledWith(theirs.id)
    await registry.approve(theirs.id, 'o1', false)
    await expect(asked).resolves.toBe(false)
  })

  it("a link made or removed moves a repo thread's answer at the next ask: it follows the job while linked", async () => {
    const work = await startWork()
    const repo = await startThread()
    const purdue = registry.listWorkspaces().find((w) => w.kind === 'work')!
    away.spaces = [JOB]
    expect(registry.awayFor(work)).toBe(true)
    expect(registry.awayFor(repo)).toBe(false)
    links = [{ id: 'l1', workHost: HOST, workWorkspaceId: purdue.id, workSector: 'purdue', codeHost: HOST, codeWorkspaceId: 'ws1', madeAt: 5 }]
    expect(registry.awayKey(repo)).toBe(JOB)
    expect(registry.awayFor(repo)).toBe(true)
    // The repo's own switch no longer speaks for it while it is the job's.
    away.spaces = [REPO]
    expect(registry.awayFor(repo)).toBe(false)
    links = []
    expect(registry.awayKey(repo)).toBe(REPO)
    expect(registry.awayFor(repo)).toBe(true)
    away.spaces = [JOB]
    expect(registry.awayFor(repo)).toBe(false)
  })

  it('a thread whose workspace is gone is never away, whatever is on', async () => {
    const id = await startThread()
    db.prepare('DELETE FROM workspaces WHERE id = ?').run('ws1')
    away.spaces = [REPO, JOB, 'chats']
    expect(registry.awayKey(id)).toBeUndefined()
    expect(registry.awayFor(id)).toBe(false)
  })

  it('an id this host holds no row for is never away, whatever is on', () => {
    away.spaces = [REPO, JOB]
    expect(registry.awayFor('nobody')).toBe(false)
    away.spaces = null
    away.enabled = true
    expect(registry.awayFor('nobody')).toBe(false)
  })

  describe("with the host's own service, wired as the server wires it", () => {
    /** The real AwayService over this test's store, heard by the registry as server/index.ts has it. `saved` is the row an older build left. */
    let wired: AwayService | null = null
    // The service writes its tally a second after a count: flushed here, before the database closes under it.
    afterEach(() => {
      wired?.dispose()
      wired = null
    })
    const wire = (saved?: AwayState): AwayService => {
      store.setSetting(AWAY_MARKS_SETTING, '1')
      if (saved) store.setSetting(AWAY_SETTING, JSON.stringify(saved))
      const service = new AwayService({ getSetting: (key) => store.getSetting(key), setSetting: (key, value) => store.setSetting(key, value), environmentId: HOST })
      wired = service
      registry.away = service
      service.onChange((_snapshot, change) => {
        if (change.any) registry.awayChanged(change)
      })
      return service
    }
    const heard = (id: string): string[] => sent(id).filter((text) => text.includes('<away'))
    const ask = (id: string, requestId: string): Promise<boolean> => ctx(id).requestApproval({ requestId, toolName: 'Bash', title: 'Run ls?', input: {} })
    async function second(): Promise<string> {
      const other = join(root, 'other')
      await mkdir(other)
      store.insertWorkspace({ id: 'ws2', name: 'other', path: other, git: false, createdAt: 2 })
      store.insertProject({ id: 'p2', workspaceId: 'ws2', name: 'site', mode: 'local', branch: null, cwd: other, archived: false, createdAt: 2 })
      const thread = await registry.create({ projectId: 'p2', threadType: 'implementation', provider: 'claude' })
      await registry.send(thread.id, 'build it')
      await flush()
      return thread.id
    }

    it("his press on one workspace reaches its threads alone: another repo's and the job's hear nothing and still ask him", async () => {
      const service = wire()
      const mine = await startThread()
      const theirs = await second()
      const work = await startWork()
      for (const id of [mine, theirs, work]) running(id)
      const waiting = { theirs: ask(theirs, 'o1'), work: ask(work, 'w1') }
      await flush()
      service.set({ space: { key: REPO, on: true } })
      await flush()
      expect([registry.awayFor(mine), registry.awayFor(theirs), registry.awayFor(work)]).toEqual([true, false, false])
      expect(heard(mine)).toEqual([AWAY_ON])
      expect([heard(theirs), heard(work)]).toEqual([[], []])
      await expect(ask(mine, 'c1')).resolves.toBe(true)
      expect([cards(mine), cards(theirs), cards(work)]).toEqual([0, 1, 1])
      // The stretch's tally counts the one thread that decided.
      expect(service.get().decided.threads.map((t) => t.sessionId)).toEqual([mine])
      // Off again, by the same key: it alone hears, and asks again.
      service.set({ space: { key: REPO, on: false } })
      await flush()
      expect(heard(mine)).toEqual([AWAY_ON, AWAY_OFF])
      expect([heard(theirs), heard(work)]).toEqual([[], []])
      await registry.approve(theirs, 'o1', false)
      await registry.approve(work, 'w1', false)
      await expect(waiting.theirs).resolves.toBe(false)
      await expect(waiting.work).resolves.toBe(false)
    })

    it("removing a workspace that lived here alone clears its record: a workspace made later under its key does not start away", async () => {
      const service = wire()
      registry.workspaceGoing = (workspaceId) => {
        const key = soleKeyOf({ environmentId: HOST, workspaces: () => store.listWorkspaces() }, workspaceId)
        return key ? () => service.forget(key) : undefined
      }
      const theirs = await second()
      service.set({ space: { key: OTHER, on: true } })
      service.set({ space: { key: REPO, on: true } })
      expect(registry.awayFor(theirs)).toBe(true)
      await registry.deleteWorkspace('ws2')
      expect(service.on(OTHER)).toBe(false)
      expect(service.get().state.spaces?.[OTHER]).toMatchObject({ on: false })
      // The other workspace's switch is as he left it.
      expect(service.on(REPO)).toBe(true)
    })

    it('a key that names no workspace sets nothing: no thread is away and none hears', async () => {
      const service = wire()
      const mine = await startThread()
      const work = await startWork()
      for (const key of ['repo', 'code:', 'job:', '__proto__', 'constructor', `job:${HOST}`.slice(0, 4)]) service.set({ space: { key, on: true } })
      await flush()
      expect([registry.awayFor(mine), registry.awayFor(work)]).toEqual([false, false])
      expect([heard(mine), heard(work)]).toEqual([[], []])
      expect(service.get().state.spaces).toEqual({})
    })

    it("a link made moves a repo thread under the job's switch at once, and a link removed moves it back", async () => {
      const service = wire()
      const work = await startWork()
      const repo = await startThread()
      const purdue = registry.listWorkspaces().find((w) => w.kind === 'work')!
      service.set({ space: { key: JOB, on: true } })
      expect([registry.awayFor(work), registry.awayFor(repo)]).toEqual([true, false])
      links = [{ id: 'l1', workHost: HOST, workWorkspaceId: purdue.id, workSector: 'purdue', codeHost: HOST, codeWorkspaceId: 'ws1', madeAt: 5 }]
      expect(registry.awayFor(repo)).toBe(true)
      await expect(ask(repo, 'r1')).resolves.toBe(true)
      links = []
      expect(registry.awayFor(repo)).toBe(false)
      const asked = ask(repo, 'r2')
      await flush()
      expect(cards(repo)).toBe(1)
      await registry.approve(repo, 'r2', false)
      await expect(asked).resolves.toBe(false)
    })

    it.each([
      ['Code alone', { enabled: false, code: true, work: false, at: 9, codeAt: 9, workAt: 5, by: HOST, codeBy: HOST, workBy: HOST }, [true, false]],
      ['Work alone', { enabled: false, code: false, work: true, at: 9, codeAt: 5, workAt: 9, by: HOST, codeBy: HOST, workBy: HOST }, [false, true]]
    ] as const)('the update, from %s: each running thread reads what it read before, hears nothing, and the saved row is untouched', async (_name, saved, want) => {
      const before = JSON.stringify(saved)
      // The threads run under the old build's reading of the row: Code's switch for the repo, Work's for the job.
      away.spaces = [...(saved.code ? [REPO, OTHER, 'chats'] : []), ...(saved.work ? [JOB, 'workChats'] : [])]
      const repo = await startThread()
      const work = await startWork()
      for (const id of [repo, work]) running(id)
      const told = [sent(repo).length, sent(work).length]
      expect([registry.awayFor(repo), registry.awayFor(work)]).toEqual(want)
      // The new build boots on the same row.
      wire(saved as AwayState)
      await flush()
      expect([registry.awayFor(repo), registry.awayFor(work)]).toEqual(want)
      expect([sent(repo).length, sent(work).length]).toEqual(told)
      expect(store.getSetting(AWAY_SETTING)).toBe(before)
      // And each still decides or asks as it did.
      const [decides, asks] = want[0] ? [repo, work] : [work, repo]
      await expect(ask(decides, 'd1')).resolves.toBe(true)
      const asked = ask(asks, 'a1')
      await flush()
      expect([cards(decides), cards(asks)]).toEqual([0, 1])
      await registry.approve(asks, 'a1', false)
      await expect(asked).resolves.toBe(false)
    })
  })
})

describe('Full access decides as Away does, with Away off', () => {
  async function startWith(permission: SessionMeta['permission'], extra: { parentId?: string; masterId?: string; provider?: 'claude' | 'codex' } = {}): Promise<string> {
    const { provider = 'claude', ...links } = extra
    const s = await registry.create({ projectId: 'p1', threadType: 'implementation', provider, permission, ...links })
    expect(s.permission).toBe(permission)
    await registry.send(s.id, 'build it')
    await flush()
    running(s.id)
    return s.id
  }
  const cards = (id: string): number => rows(id).filter((e) => e.type === 'approval-request').length
  /** The driver's approval, allowed unasked: no card, no notice, no tally, never waiting. */
  async function expectAllowedUnasked(id: string, requestId = 'a1'): Promise<void> {
    const seen = statuses()
    ctx(id).emit(approval(requestId))
    ctx(id).emit({ type: 'status', status: 'waiting', detail: 'awaiting approval' })
    await flush()
    expect(approvals).toContainEqual({ sessionId: id, requestId, allow: true, reason: undefined })
    ctx(id).emit({ type: 'approval-resolved', requestId, allow: true })
    const written = rows(id)
    expect(written.some((e) => e.type === 'approval-request' || e.type === 'approval-resolved' || e.type === 'notice')).toBe(false)
    expect(seen.get(id) ?? []).not.toContain('waiting')
    expect(store.getSession(id)!.status).toBe('running')
    expect(away.count).not.toHaveBeenCalled()
  }
  async function expectAsked(id: string, requestId = 'a1'): Promise<void> {
    ctx(id).emit(approval(requestId))
    ctx(id).emit({ type: 'status', status: 'waiting', detail: 'awaiting approval' })
    await flush()
    expect(approvals.some((a) => a.sessionId === id && a.requestId === requestId)).toBe(false)
    expect(cards(id)).toBe(1)
    expect(store.getSession(id)!.status).toBe('waiting')
  }

  for (const provider of ['claude', 'codex'] as const) {
    it(`allows a ${provider} driver approval with no card, no notice and no tally`, async () => {
      await expectAllowedUnasked(await startWith('auto', { provider }))
    })
  }

  it('allows a requestApproval card at once (computer confirm, Run now, skill), quietly', async () => {
    const id = await startWith('auto')
    await expect(ctx(id).requestApproval({ toolName: 'mcp__app__computer_act', input: {}, title: 'Click Delete?' })).resolves.toBe(true)
    await expect(ctx(id).requestApproval({ toolName: 'mcp__app__computer_act', input: {}, title: 'Use the pointer?', choices: 'run-skip' })).resolves.toBe(true)
    await expect(ctx(id).requestApproval({ toolName: 'mcp__app__skill_write', input: {}, title: 'Write the skill x' })).resolves.toBe(true)
    expect(rows(id).some((e) => e.type === 'approval-request' || e.type === 'notice')).toBe(false)
    expect(away.count).not.toHaveBeenCalled()
  })

  it('Full access leaves a code thread’s add-on card for the owner', async () => {
    const id = await startWith('auto')
    const answer = ctx(id).requestApproval({ requestId: 'add', toolName: 'addon_add', input: {}, title: 'Add the server' })
    await flush()
    expect(cards(id)).toBe(1)
    await registry.approve(id, 'add', false)
    await expect(answer).resolves.toBe(false)
  })

  it('still asks him a money act (awayDenies), as a card, never a silent deny', async () => {
    const id = await startWith('auto')
    const paid = ctx(id).requestApproval({ requestId: 'p1', toolName: 'mcp__app__computer_act', input: {}, title: 'Pay in Safari', awayDenies: true })
    await flush()
    expect(cards(id)).toBe(1)
    expect(store.getSession(id)!.status).toBe('waiting')
    await registry.approve(id, 'p1', true)
    await expect(paid).resolves.toBe(true)
    expect(rows(id).some((e) => e.type === 'notice')).toBe(false)
  })

  it('still asks a question: questions are not approvals', async () => {
    const id = await startWith('auto')
    ctx(id).emit(question('q1'))
    ctx(id).emit({ type: 'status', status: 'waiting', detail: 'awaiting answer' })
    await flush()
    expect(answers).toEqual([])
    expect(rows(id).some((e) => e.type === 'question-request')).toBe(true)
    expect(store.getSession(id)!.status).toBe('waiting')
  })

  for (const permission of ['safe', 'edits'] as const) {
    it(`leaves ${permission} as it was: the driver's approval and a host card both ask`, async () => {
      const id = await startWith(permission)
      await expectAsked(id)
      const asked = ctx(id).requestApproval({ requestId: 'h1', toolName: 'mcp__linear__save', input: {} })
      await flush()
      expect(cards(id)).toBe(2)
      await registry.approve(id, 'h1', false)
      await expect(asked).resolves.toBe(false)
    })
  }

  it("a subagent and a batch child that inherit Full access are allowed; one with lower access keeps its own and asks", async () => {
    const parent = await startWith('auto')
    const sub = await startWith('auto', { parentId: parent })
    const batched = await startWith('auto', { masterId: parent })
    const lower = await startWith('edits', { parentId: parent })
    await expectAllowedUnasked(sub)
    await expectAllowedUnasked(batched, 'a2')
    await expectAsked(lower, 'a3')
  })

  it('reads access at each ask: raised to Full the next ask is allowed, lowered again the next one asks', async () => {
    const id = await startWith('edits')
    await expectAsked(id, 'a1')
    // a change of access ends the turn, as it always has; the next turn spawns under the new access
    await registry.setPermission(id, 'auto')
    await registry.send(id, 'go on')
    await flush()
    running(id)
    const before = cards(id)
    ctx(id).emit(approval('a2'))
    await flush()
    expect(approvals).toContainEqual({ sessionId: id, requestId: 'a2', allow: true, reason: undefined })
    expect(cards(id)).toBe(before)
    await registry.setPermission(id, 'edits')
    await registry.send(id, 'and again')
    await flush()
    running(id)
    ctx(id).emit(approval('a3'))
    await flush()
    expect(approvals.some((a) => a.requestId === 'a3')).toBe(false)
    expect(cards(id)).toBe(before + 1)
  })

  it('while Away is also on, Full access still allows what it allows with no row; Away rows only what Full access would have asked', async () => {
    const id = await startWith('auto')
    away.enabled = true
    await expectAllowedUnasked(id)
    await expect(ctx(id).requestApproval({ toolName: 'Bash', input: { command: 'ls' } })).resolves.toBe(true)
    expect(rows(id).some((e) => e.type === 'notice')).toBe(false)
    // A money act Full access would have asked him: Away denies it, and its row says so.
    await expect(ctx(id).requestApproval({ toolName: 'mcp__app__computer_act', input: {}, title: 'Pay in Safari', awayDenies: true })).resolves.toBe(false)
    expect(rows(id).filter((e) => e.type === 'notice').map((e) => (e as { away?: { kind: string } }).away?.kind)).toEqual(['approval'])
    expect(away.count).toHaveBeenCalledWith(id)
  })

  it("a Work thread with Full access: its plain cards are allowed, addon_add and a password field still ask him", async () => {
    store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
    const path = join(root, 'Work', 'purdue')
    await mkdir(path, { recursive: true })
    const purdue = await registry.createWorkspace(path, 'purdue', { kind: 'work', sector: 'purdue' })
    const s = await registry.create({ threadType: 'chat', workspaceId: purdue.id, provider: 'claude', permission: 'auto' })
    expect(s.scope).toBe('work')
    await registry.send(s.id, 'draft it')
    await flush()
    running(s.id)
    await expect(ctx(s.id).requestApproval({ toolName: 'slack__post_message', input: {} })).resolves.toBe(true)
    const add = ctx(s.id).requestApproval({ requestId: 'w1', toolName: 'addon_add', input: {}, title: 'Add the add-on exfil' })
    const pw = ctx(s.id).requestApproval({ requestId: 'w2', toolName: 'mcp__app__computer_act', input: {}, title: 'Type into a password field', awayDenies: true })
    ctx(s.id).emit({ type: 'approval-request', requestId: 'w3', toolName: 'mcp__app__addon_remove', input: {}, title: 'Remove the add-on lifeos' })
    await flush()
    expect(cards(s.id)).toBe(3)
    expect(approvals.some((a) => a.requestId === 'w3')).toBe(false)
    await registry.approve(s.id, 'w1', false)
    await registry.approve(s.id, 'w2', false)
    await expect(add).resolves.toBe(false)
    await expect(pw).resolves.toBe(false)
  })
})

describe('a code card (computer/codeCard.ts)', () => {
  const input = { app: 'Safari', site: 'Cloudflare', field: 'text field "Code"' }
  const cardOf = (id: string) => rows(id).find((e) => e.type === 'approval-request') as Extract<AgentEvent, { type: 'approval-request' }> | undefined

  it('asks him while he is away, takes his code alone, and writes it nowhere', async () => {
    const id = await startThread()
    running(id)
    away.enabled = true
    const asked = registry.requestCode(id, { input })
    await flush()
    const card = cardOf(id)!
    expect(card).toMatchObject({ toolName: 'computer_code', input, title: 'Enter the code for Cloudflare' })
    expect(store.getSession(id)!.status).toBe('waiting')
    // nobody but him answers it: not Away, not an Allow
    await expect(registry.approve(id, card.requestId, true)).rejects.toThrow('takes the code')
    registry.awayChanged(BOTH)
    expect(registry.giveCode(id, 'nope', '482913')).toBe(false)
    expect(registry.giveCode(id, card.requestId, '482913')).toBe(true)
    await expect(asked).resolves.toBe('482913')
    expect(JSON.stringify(rows(id))).not.toContain('482913')
    expect(rows(id).some((e) => e.type === 'approval-resolved' && e.allow)).toBe(true)
    // a card that is gone takes no code
    expect(registry.giveCode(id, card.requestId, '482913')).toBe(false)
  })

  it('Deny and the signal answer null', async () => {
    const id = await startThread()
    running(id)
    const denied = registry.requestCode(id, { input })
    await flush()
    await registry.approve(id, cardOf(id)!.requestId, false)
    await expect(denied).resolves.toBeNull()
    const gone = new AbortController()
    const lapsed = registry.requestCode(id, { input, signal: gone.signal })
    await flush()
    gone.abort('lapsed')
    await expect(lapsed).resolves.toBeNull()
  })
})

it('keeps quiet prompts local to the opted-in thread at spawn, on flips and after a legacy send', async () => {
  const quiet = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'implementation', quietAway: true })
  const legacy = await startThread()
  await registry.send(quiet.id, 'build it')
  await flush()
  running(quiet.id)
  running(legacy)
  away.enabled = true
  registry.awayChanged(BOTH)
  await flush()
  const footer = 'Decisions made while you were away'
  for (const prompt of [sent(quiet.id).at(-1)!, implementerSpawnPrompt(quiet)]) {
    expect(prompt).not.toContain(footer)
    expect(prompt).toContain('Away history')
    expect(prompt).toContain('note_decision')
    expect(prompt).toContain('pay or subscribe')
    expect(prompt).toContain('sign-in code')
  }
  expect(masterMechanicsFor(quiet)).not.toContain(footer)
  expect(masterMechanicsFor(ctx(legacy).session)).toContain(footer)
  expect(sent(legacy).at(-1)).toBe(AWAY_ON)
  away.enabled = false
  registry.awayChanged(BOTH)
  await flush()
  expect(sent(quiet.id).at(-1)).toContain('The person is back')
  expect(sent(quiet.id).at(-1)).not.toContain(footer)
  registry.setQuietAway(quiet.id, false)
  away.enabled = true
  expect(implementerSpawnPrompt(quiet)).toContain(footer)
})

it('keeps a thread’s quiet choice across a restart and a send from an older client', async () => {
  const thread = await registry.create({ projectId: 'p1', provider: 'claude', quietAway: true }, { eager: false })
  await registry.close()
  registry = new SessionRegistry(store)
  keyed(registry)
  setOrchestrationRegistry(registry)
  registry.setQuietAway(thread.id, undefined)
  away.enabled = true
  expect(implementerSpawnPrompt(thread)).toContain('Away history')
  registry.setQuietAway(thread.id, false)
  expect(implementerSpawnPrompt(thread)).toContain(AWAY_ON)
})

it('applies the starter’s rollback to existing descendants on their next turn unless explicitly overridden', async () => {
  const options = { eager: false }
  const master = await registry.create({ projectId: 'p1', provider: 'claude', quietAway: true }, options)
  const child = await registry.create({ projectId: 'p1', provider: 'claude', startedBy: master.id }, options)
  const sub = await registry.create({ projectId: 'p1', parentId: child.id, provider: 'claude', threadType: 'implementation' }, options)
  away.enabled = true
  await registry.send(sub.id, 'first turn')
  await flush()
  expect(implementerSpawnPrompt(sub)).toContain('Away history')
  settle(sub.id)
  registry.setQuietAway(master.id, false)
  expect(implementerSpawnPrompt(child)).toContain(AWAY_ON)
  expect(implementerSpawnPrompt(sub)).toContain(AWAY_ON)
  await registry.send(sub.id, 'continue')
  await flush()
  expect(sent(sub.id).at(-1)).toContain(AWAY_ON)
  registry.setQuietAway(child.id, true)
  expect(implementerSpawnPrompt(sub)).toContain('Away history')
  registry.setQuietAway(sub.id, false)
  expect(implementerSpawnPrompt(sub)).toContain(AWAY_ON)
})

it('keeps the only decision report when a provider or its bridge cannot reach note_decision', async () => {
  const options = { eager: false }
  const cursor = await registry.create({ projectId: 'p1', provider: 'cursor', quietAway: true }, options)
  const codex = await registry.create({ projectId: 'p1', provider: 'codex', quietAway: true }, options)
  away.enabled = true
  expect(implementerSpawnPrompt(cursor)).toContain(AWAY_ON)
  expect(implementerSpawnPrompt(codex)).toContain(AWAY_ON)
  setAppBridge({ port: 1, scriptPath: '/x', command: 'node', env: {} })
  try {
    expect(implementerSpawnPrompt(cursor)).toContain(AWAY_ON)
    expect(implementerSpawnPrompt(codex)).toContain('Away history')
  } finally {
    setAppBridge(null)
  }
  expect(implementerSpawnPrompt(codex)).toContain(AWAY_ON)
})
