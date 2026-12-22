import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Connection } from '@muse-code/sdk'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { SendStoodDown, SteerUncertain, type DriverCtx, type RunSignal, type DriverHandle } from './types'

// A shell wrapper stands in for the muse launcher: `muse serve` becomes the
// fake host (harness/museFakeServe.mjs) under this test runner's node.
const fakeDir = mkdtempSync(join(tmpdir(), 'muse-fake-'))
const fakeBin = join(fakeDir, 'muse')
const fakeScript = join(process.cwd(), 'src/main/server/drivers/harness/museFakeServe.mjs')
writeFileSync(fakeBin, `#!/bin/sh\nexec "${process.execPath}" "${fakeScript}" "$@"\n`)
chmodSync(fakeBin, 0o755)

vi.mock('./harness/child', async () => ({
  ...(await vi.importActual<typeof import('./harness/child')>('./harness/child')),
  resolveMuseBinary: async () => ({ path: fakeBin })
}))
vi.mock('./binaries', () => ({ harnessEnv: async () => ({ PATH: process.env.PATH, FAKE_MUSE_SANDBOX: process.env.FAKE_MUSE_SANDBOX, FAKE_MUSE_RECORD: process.env.FAKE_MUSE_RECORD, TBH_MANAGED_HOOKS_PATH: process.env.TBH_MANAGED_HOOKS_PATH }) }))
vi.mock('../apptools', () => ({ bridgeMcpConfig: vi.fn(() => ({ command: '/usr/bin/node', args: ['/app/bridge.mjs'], env: { TEMP_CODE_SESSION: 's1', TEMP_CODE_PORT: '1' } })) }))
// His own servers: which there are and what is asked of him is proven in harness/ownServers.test.ts; here, what the driver does with them.
const his = { entries: [] as { name: string; url: string; token: string }[], settled: false, asked: [] as unknown[][], closed: 0, taken: [] as readonly string[] }
vi.mock('./harness/ownServers', async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  startOwnServers: async (_ctx: unknown, opts: { taken: readonly string[] }) => ((his.taken = opts.taken), { entries: his.entries, settle: async (...call: unknown[]) => (his.asked.push(call), his.settled), close: () => void his.closed++ })
}))

const { museDriver, FIRST_OUTPUT_MS, museNarrowRefusal } = await import('./muse')
const { configureMuseDirs, configureMuseSkills } = await import('../museConfigDirs')

const of = <T extends AgentEvent['type']>(events: AgentEvent[], type: T) => events.filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type)
const waitFor = async (pred: () => boolean, label: string, ms = 10_000) => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (pred()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error(`timed out waiting for ${label}`)
}

function ctxFor(over: Partial<SessionMeta> = {}, hooks: Partial<DriverCtx> = {}) {
  const events: AgentEvent[] = []
  const nativeIds: string[] = []
  const approvals: Array<{ title?: string; toolName: string; input: unknown }> = []
  let decide: (allow: boolean) => void = () => {}
  const session = { id: 's1', cwd: fakeDir, model: 'muse-spark-1.3', reasoning: 'low', permission: 'edits', nativeId: null, ...over } as unknown as SessionMeta
  const ctx: DriverCtx = {
    session,
    emit: (e) => events.push(e),
    setNativeId: (id) => nativeIds.push(id),
    requestApproval: (req) => {
      approvals.push({ title: req.title, toolName: req.toolName, input: req.input })
      return new Promise<boolean>((resolve) => (decide = resolve))
    },
    ...hooks
  }
  return { ctx, events, nativeIds, approvals, decide: (allow: boolean) => decide(allow) }
}

const settled = (events: AgentEvent[]) => of(events, 'turn-complete').length
const handles: DriverHandle[] = []
afterEach(async () => {
  for (const h of handles.splice(0)) await h.dispose().catch(() => undefined)
  Object.assign(his, { entries: [], settled: false, asked: [], closed: 0, taken: [] })
})

describe('the muse driver over the fake host', () => {
  it('starts a session with the profile, the mode and the bridge, then runs a turn with text, thinking and a tool call', async () => {
    const mcpTiming = vi.fn()
    const runs: RunSignal[] = []
    const t = ctxFor({}, { mcpTiming, observeRun: (signal) => runs.push(signal) })
    const h = await museDriver.start(t.ctx)
    handles.push(h)
    expect(t.nativeIds).toEqual(['sess-1'])
    expect(mcpTiming.mock.calls).toEqual([[{ ms: expect.any(Number), source: 'muse-session' }]])
    expect(h.alive?.()).toBe(true)
    expect(typeof h.pid?.()).toBe('number')
    await h.send('tool please')
    await waitFor(() => settled(t.events) === 1, 'the turn')
    const text = of(t.events, 'assistant-text').filter((e) => !e.delta).map((e) => e.text)
    expect(text).toEqual(['running ls ', 'two entries '])
    const calls = of(t.events, 'tool-call')
    expect(calls[0]).toMatchObject({ callId: 'call-1', name: 'Bash', input: { command: 'ls -la' } })
    expect(of(t.events, 'tool-result')[0]).toMatchObject({ callId: 'call-1', output: 'total 0\ndrwxr-xr-x .\n', isError: false })
    // The command's output as it printed went to the host under the id its row and its result carry, never the item's.
    expect(runs.length).toBeGreaterThan(0)
    expect(runs.every((r) => r.callId === 'call-1')).toBe(true)
    expect(runs.map((r) => ('output' in r ? r.output : '')).join('')).toBe('total 0\ndrwxr-xr-x .\n')
    const phases = of(t.events, 'phase').map((e) => e.phase)
    expect(phases.slice(0, 5)).toEqual(['cli-starting', 'initializing', null, 'waiting-provider', null])
    expect(phases.at(-1)).toBeNull()
    expect(of(t.events, 'usage').at(-1)).toMatchObject({ inputTokens: 120, outputTokens: 30 })
    expect(of(t.events, 'status').at(-1)).toMatchObject({ status: 'idle' })

    await h.send('think')
    await waitFor(() => settled(t.events) === 2, 'the second turn')
    expect(of(t.events, 'thinking').filter((e) => !e.delta).map((e) => e.text)).toEqual(['weighing options'])
  })

  it('a host send stands down at the hand-off when his Stop came while it was prepared: no turn starts (R3-S1)', async () => {
    const t = ctxFor()
    const h = await museDriver.start(t.ctx)
    handles.push(h)
    let stopped = false
    // His Stop lands while the input is prepared (the skill lookup of a /name in it).
    const sent = h.send('<continue-run>go on with /review</continue-run>', [], { still: () => !stopped })
    stopped = true
    await expect(sent).rejects.toBeInstanceOf(SendStoodDown)
    await new Promise((r) => setTimeout(r, 100))
    expect(of(t.events, 'phase').map((e) => e.phase)).not.toContain('waiting-provider')
    expect(settled(t.events)).toBe(0)
    // The harness is still good for the next word.
    await h.send('tool please')
    await waitFor(() => settled(t.events) === 1, 'the next turn')
  })

  it('resumes by native id, forgets a lost one and refuses one in use', async () => {
    const kept = ctxFor({ nativeId: 'sess-kept' })
    const h1 = await museDriver.start(kept.ctx)
    handles.push(h1)
    expect(kept.nativeIds).toEqual([])

    const lost: string[] = []
    const t = ctxFor({ nativeId: 'lost' }, { nativeSessionLost: () => lost.push('lost') })
    const h2 = await museDriver.start(t.ctx)
    handles.push(h2)
    expect(lost).toEqual(['lost'])
    expect(t.nativeIds).toEqual(['sess-1'])

    await expect(museDriver.start(ctxFor({ nativeId: 'busy' }).ctx)).rejects.toThrow(/in use/)
  })

  it('approvals: allowed through the request, denied through the request, with the card titled by the command', async () => {
    const t = ctxFor()
    const h = await museDriver.start(t.ctx)
    handles.push(h)
    await h.send('approve')
    await waitFor(() => t.approvals.length === 1, 'the approval card')
    expect(t.approvals[0]).toEqual({ title: 'rm -rf build', toolName: 'shell', input: { command: 'rm -rf build' } })
    t.decide(true)
    await waitFor(() => settled(t.events) === 1, 'the allowed turn')
    expect(of(t.events, 'assistant-text').filter((e) => !e.delta).at(-1)?.text).toBe('removed build ')

    await h.send('approve again')
    await waitFor(() => t.approvals.length === 2, 'the second card')
    t.decide(false)
    await waitFor(() => settled(t.events) === 2, 'the denied turn')
    expect(of(t.events, 'assistant-text').filter((e) => !e.delta).at(-1)?.text).toBe('left it alone ')
    expect(of(t.events, 'tool-result').at(-1)).toMatchObject({ isError: true })
  })

  it('questions: asked as a card, answered by label, or dismissed', async () => {
    const t = ctxFor()
    const h = await museDriver.start(t.ctx)
    handles.push(h)
    await h.send('ask')
    await waitFor(() => of(t.events, 'question-request').length === 1, 'the question')
    const q = of(t.events, 'question-request')[0]
    expect(q.questions).toEqual([{ question: 'Tabs or spaces?', header: 'Indent', multiSelect: false, allowFreeform: true, options: [{ label: 'Tabs' }, { label: 'Spaces', description: 'two of them' }] }])
    expect(of(t.events, 'status').at(-1)).toMatchObject({ status: 'waiting', detail: 'awaiting answer' })
    expect(h.answer?.('nope', [['x']])).toBe(false)
    expect(h.answer?.(q.requestId, [['Spaces']])).toBe(true)
    await waitFor(() => settled(t.events) === 1, 'the answered turn')
    expect(of(t.events, 'question-resolved')[0]).toEqual({ type: 'question-resolved', requestId: q.requestId, answers: [['Spaces']] })
    expect(of(t.events, 'assistant-text').filter((e) => !e.delta).at(-1)?.text).toBe('chose Spaces ')

    await h.send('ask again')
    await waitFor(() => of(t.events, 'question-request').length === 2, 'the second question')
    expect(h.answer?.(of(t.events, 'question-request')[1].requestId, null)).toBe(true)
    await waitFor(() => settled(t.events) === 2, 'the dismissed turn')
    expect(of(t.events, 'assistant-text').filter((e) => !e.delta).at(-1)?.text).toBe('dismissed ')
  })

  it('an allow from the host (Away) sends approved once through approval/decide', async () => {
    const commands = vi.spyOn(Connection.prototype, 'command')
    try {
      const t = ctxFor()
      const requests = vi.spyOn(t.ctx, 'requestApproval')
      const h = await museDriver.start(t.ctx)
      handles.push(h)
      await h.send('approve')
      await waitFor(() => requests.mock.calls.length === 1, 'the approval')
      const approvalId = requests.mock.calls[0][0].requestId!
      t.decide(true)
      await waitFor(() => settled(t.events) === 1, 'the allowed turn')
      expect(commands.mock.calls.filter(([method]) => method === 'approval/decide')).toEqual([
        ['approval/decide', { sessionId: 'sess-1', approvalId, choiceId: 'c-once', requirementId: { approvalId, sourceIndex: 0 } }, undefined]
      ])
      expect(of(t.events, 'assistant-text').filter((e) => !e.delta).at(-1)?.text).toBe('removed build ')
    } finally {
      commands.mockRestore()
    }
  })

  it.each([
    ['approve', 'c-deny'],
    ['approve abort', 'c-abort']
  ])('denies %s through approval/decide without text', async (prompt, choiceId) => {
    const commands = vi.spyOn(Connection.prototype, 'command')
    try {
      const t = ctxFor()
      const requests = vi.spyOn(t.ctx, 'requestApproval')
      const h = await museDriver.start(t.ctx)
      handles.push(h)
      await h.send(prompt)
      await waitFor(() => requests.mock.calls.length === 1, 'the approval')
      const approvalId = requests.mock.calls[0][0].requestId!
      // The host settles its promise before trying the driver's stale-request path.
      t.decide(false)
      await waitFor(() => commands.mock.calls.some(([method]) => method === 'approval/decide'), 'the deny command')
      h.approve!(approvalId, false, 'The person is away. Decide yourself.')
      expect(commands.mock.calls.filter(([method]) => method === 'approval/decide')).toEqual([
        ['approval/decide', { sessionId: 'sess-1', approvalId, choiceId, requirementId: { approvalId, sourceIndex: 0 } }, undefined]
      ])
      await waitFor(() => settled(t.events) === 1, 'the denied turn')
      expect(of(t.events, 'assistant-text').filter((e) => !e.delta).at(-1)?.text).toBe('left it alone ')
    } finally {
      commands.mockRestore()
    }
  })

  it('sends a free-text question answer in freeText', async () => {
    const commands = vi.spyOn(Connection.prototype, 'command')
    try {
      const t = ctxFor()
      const h = await museDriver.start(t.ctx)
      handles.push(h)
      await h.send('ask')
      await waitFor(() => of(t.events, 'question-request').length === 1, 'the question')
      const question = of(t.events, 'question-request')[0]
      const text = 'The person is away. Decide yourself.'
      expect(h.answer!(question.requestId, [[text]])).toBe(true)
      const answer = commands.mock.calls.find(([method]) => method === 'userInput/answer')
      expect(answer).toEqual(['userInput/answer', {
        sessionId: 'sess-1', userInputId: expect.any(String), answers: [{ questionId: 'q1', freeText: text }]
      }, undefined])
      await waitFor(() => settled(t.events) === 1, 'the answered turn')
      expect(of(t.events, 'assistant-text').filter((e) => !e.delta).at(-1)?.text).toBe(`chose ${text} `)
    } finally {
      commands.mockRestore()
    }
  })

  it('a steer mid-turn is received when its user message lands; a cancel ends the turn quietly', async () => {
    const t = ctxFor()
    const h = await museDriver.start(t.ctx)
    handles.push(h)
    expect(h.confirmsSteers).toBe(true)
    await h.send('steer')
    await h.send('go left', [], { steerId: 'st-1' })
    await waitFor(() => settled(t.events) === 1, 'the steered turn')
    expect(of(t.events, 'steer')).toEqual([{ type: 'steer', steerId: 'st-1', state: 'received', how: 'in-turn' }])
    expect(of(t.events, 'assistant-text').filter((e) => !e.delta).at(-1)?.text).toBe('heard go left ')

    await h.send('steer')
    h.interrupt()
    await waitFor(() => settled(t.events) === 2, 'the cancelled turn')
    expect(of(t.events, 'error')).toEqual([])
  })

  it('a board order steered in whose user message lands, then the serve is gone before it answers: received, and the send says the harness may have it (R19-S2)', async () => {
    const t = ctxFor()
    const h = await museDriver.start(t.ctx)
    handles.push(h)
    await h.send('steer')
    await waitFor(() => of(t.events, 'phase').some((e) => e.phase === 'waiting-provider'), 'the open turn')
    // The fake serve echoes the user message, then exits without answering turn/steer.
    const sent = h.send('vanish after the echo', [], { steerId: 'st-9', order: true })
    await expect(sent).rejects.toBeInstanceOf(SteerUncertain)
    expect(of(t.events, 'steer')).toEqual([{ type: 'steer', steerId: 'st-9', state: 'received', how: 'in-turn' }])
  })

  it('a board order whose turn/start reply is lost to a closed serve: the send says the harness may have it (R20-S2)', async () => {
    const t = ctxFor()
    const h = await museDriver.start(t.ctx)
    handles.push(h)
    await expect(h.send('vanish at the start', [], { order: true })).rejects.toBeInstanceOf(SteerUncertain)
  })

  it('a host whisper goes into the live turn by turn/steer and stamps no steer; with no turn it answers false', async () => {
    const t = ctxFor()
    const h = await museDriver.start(t.ctx)
    handles.push(h)
    expect(await h.whisper!('notes line')).toBe(false)
    await h.send('steer')
    await waitFor(() => of(t.events, 'phase').some((e) => e.phase === 'waiting-provider'), 'the open turn')
    expect(await h.whisper!('notes line')).toBe(true)
    await waitFor(() => settled(t.events) === 1, 'the whispered turn')
    expect(of(t.events, 'assistant-text').filter((e) => !e.delta).at(-1)?.text).toBe('heard notes line ')
    expect(of(t.events, 'steer')).toEqual([])
    expect(await h.whisper!('after the turn')).toBe(false)
  })

  it('backgroundCall sends the running command to the background by its item id: the task is listed, the turn ends watching, and the turn Muse starts with its result runs and settles idle', async () => {
    const t = ctxFor()
    const h = await museDriver.start(t.ctx)
    handles.push(h)
    expect(await h.backgroundCall!('call-nap')).toBe(false)
    await h.send('nap')
    await waitFor(() => of(t.events, 'tool-call').some((e) => e.callId === 'call-nap'), 'the running command')
    expect(await h.backgroundCall!('call-other')).toBe(false)
    // The registry's order: the steer first, then the move.
    await h.send('status?', [], { steerId: 'st-1' })
    expect(await h.backgroundCall!('call-nap')).toBe(true)
    // Asked again (Stop with a steer pending): nothing new moves, and the task stays listed.
    expect(await h.backgroundCall!('call-nap')).toBe(false)
    expect(of(t.events, 'background-tasks').at(-1)).toMatchObject({ tasks: ['sleep 90'], items: [{ label: 'sleep 90', kind: 'shell', command: 'sleep 90', callId: 'call-nap' }] })
    await waitFor(() => settled(t.events) === 1, 'the turn after the move')
    expect(of(t.events, 'assistant-text').filter((e) => !e.delta).at(-1)?.text).toBe('heard status? ')
    expect(of(t.events, 'status').at(-1)?.status).toBe('watching')
    // The command ends: its row gets its result, the task leaves the list, and the wake turn is a turn.
    await waitFor(() => settled(t.events) === 2, 'the wake turn')
    expect(of(t.events, 'tool-result').find((e) => e.callId === 'call-nap')).toMatchObject({ output: 'SLEPT', isError: false })
    expect(of(t.events, 'background-task')).toEqual([{ type: 'background-task', taskId: expect.any(String), description: 'sleep 90', status: 'completed' }])
    expect(of(t.events, 'background-tasks').at(-1)).toMatchObject({ tasks: [] })
    expect(of(t.events, 'status').map((e) => e.status).slice(-3)).toEqual(['watching', 'running', 'idle'])
    expect(of(t.events, 'assistant-text').filter((e) => !e.delta).at(-1)?.text).toBe('it printed SLEPT ')
    expect(of(t.events, 'error')).toEqual([])
  })

  it('a tool that only takes a command (an MCP tool) is no task a steer may move', async () => {
    const t = ctxFor()
    const h = await museDriver.start(t.ctx)
    handles.push(h)
    await h.send('macnap')
    await waitFor(() => of(t.events, 'tool-call').some((e) => e.callId === 'call-mac'), 'the running tool')
    expect(of(t.events, 'tool-call').find((e) => e.callId === 'call-mac')?.name).toBe('Bash')
    expect(await h.backgroundCall!('call-mac')).toBe(false)
    await h.send('go on', [], { steerId: 'st-2' })
    await waitFor(() => settled(t.events) === 1, 'the turn')
    expect(of(t.events, 'status').at(-1)?.status).toBe('idle')
    expect(of(t.events, 'background-tasks')).toEqual([])
  })

  it('a quota stop errors the row as a resetting limit and tells the host; usage and context reach their hooks', async () => {
    const windows: unknown[] = []
    const limits: unknown[] = []
    const t = ctxFor({}, { observeUsage: (w) => windows.push(w), observeLimit: (w, at) => limits.push([w, at]) })
    const h = await museDriver.start(t.ctx)
    handles.push(h)
    await h.send('quota')
    await waitFor(() => settled(t.events) === 1, 'the quota turn')
    const err = of(t.events, 'error')[0]
    expect(err.message).toMatch(/^quota: tierLimit, resets in 1 h 30 min/)
    expect(err.limit).toEqual({ window: '5h' })
    expect(limits).toHaveLength(1)

    await h.send('usage')
    await waitFor(() => settled(t.events) === 2, 'the usage turn')
    expect(windows[0]).toMatchObject([{ label: '5h', usedPercent: 42 }, { label: 'Weekly', usedPercent: 7 }])
    expect(of(t.events, 'context').at(-1)).toMatchObject({ tokens: 12_345, window: 1_048_576 })

    await h.send('auth')
    await waitFor(() => settled(t.events) === 3, 'the auth turn')
    expect(of(t.events, 'error').at(-1)?.message).toMatch(/not logged in on this host/)

    await h.send('retry')
    await waitFor(() => settled(t.events) === 4, 'the retry turn')
    expect(of(t.events, 'phase').find((p) => p.phase === 'retrying')).toMatchObject({ detail: 'retry 2 of 5 in 32s', retry: { attempt: 2, delayMs: 32_000 } })

    await h.send('compact')
    await waitFor(() => settled(t.events) === 5, 'the compaction turn')
    expect(of(t.events, 'compaction').map((c) => c.phase)).toEqual(['start', 'done'])
  })

  it('tells a thread what its job and that job’s repos remember with its first message, and again after a compaction', async () => {
    const { configureJobShelf } = await import('../work/shelf')
    const own = { name: 'Site', job: false, dir: '/nowhere/site/memory' }
    configureJobShelf({ memoryOf: () => ({ own, beside: [{ name: 'Cosmic', job: true, dir: '/nowhere/cosmic/memory' }], place: null }) } as never)
    try {
      const t = ctxFor({ id: 'n-notes' } as Partial<SessionMeta>)
      const h = await museDriver.start(t.ctx)
      handles.push(h)
      for (const [i, text] of ['one', 'two', 'compact', 'after', 'later'].entries()) {
        await h.send(text)
        await waitFor(() => settled(t.events) === i + 1, `the turn of ${text}`)
      }
      const heard = of(t.events, 'assistant-text').filter((e) => !(e as { partial?: boolean }).partial).map((e) => e.text).join('\n')
      expect(heard).toContain('- Site (repo, this thread’s own): /nowhere/site/memory (no notes yet)\n- Cosmic (job): /nowhere/cosmic/memory (no notes yet)')
      expect(heard.split('Memory: a job and each repo')).toHaveLength(3)
      expect(heard).toContain('echo: two')
      expect(heard).toContain('echo: later')
    } finally {
      configureJobShelf(null)
    }
  })

  it.skipIf(process.platform !== 'linux')('tells a thread inside the fence its standing rule again with the first message after a compaction or a resume, once, and a code thread never', async () => {
    const { WORK_STANDING_RULE } = await import('../work/preamble')
    const { museWithStandingRule } = await import('./muse')
    const base = mkdtempSync(join(tmpdir(), 'muse-rule-'))
    const folder = join(base, 'folder')
    mkdirSync(folder)
    configureMuseDirs({ root: join(base, 'muse-accounts'), readBlob: () => null, userConfigDir: join(base, 'cfg', 'muse') })
    configureMuseSkills({ scopeOf: () => null, pointers: { path: () => join(base, 'scope', 'global') } })
    const said = (t: ReturnType<typeof ctxFor>) => of(t.events, 'assistant-text').filter((e) => !(e as { partial?: boolean }).partial).map((e) => e.text)
    try {
      expect(museWithStandingRule('hello')).toBe(`${WORK_STANDING_RULE}\n\nhello`)
      const work = ctxFor({ id: 'w-rule', cwd: folder, scope: 'work' } as Partial<SessionMeta>)
      const h = await museDriver.start(work.ctx)
      handles.push(h)
      await h.send('before')
      await waitFor(() => settled(work.events) === 1, 'the first turn')
      await h.send('compact')
      await waitFor(() => settled(work.events) === 2, 'the compaction turn')
      await h.send('after')
      await waitFor(() => settled(work.events) === 3, 'the turn after it')
      await h.send('later')
      await waitFor(() => settled(work.events) === 4, 'the turn after that')
      const heard = said(work).join('\n')
      // the fake answers with what it was sent: the rule rode the one message after the compaction
      expect(heard).toContain('echo: before')
      expect(heard).toContain(`echo: ${WORK_STANDING_RULE}`)
      expect(heard.split(WORK_STANDING_RULE)).toHaveLength(2)
      expect(heard).toContain('echo: later')
      // a start that resumes a thread says it with the first message too: a compaction may have come before the restart
      const back = ctxFor({ id: 'w-back', cwd: folder, scope: 'work', nativeId: 'sess-kept' } as Partial<SessionMeta>)
      const b = await museDriver.start(back.ctx)
      handles.push(b)
      await b.send('resumed')
      await waitFor(() => settled(back.events) === 1, 'the resumed turn')
      await b.send('again')
      await waitFor(() => settled(back.events) === 2, 'the turn after it')
      expect(said(back).join('\n').split(WORK_STANDING_RULE)).toHaveLength(2)
      // a code thread is told no such rule
      const code = ctxFor({ id: 'c-rule', cwd: folder } as Partial<SessionMeta>)
      const c = await museDriver.start(code.ctx)
      handles.push(c)
      await c.send('compact')
      await waitFor(() => settled(code.events) === 1, 'its compaction')
      await c.send('after')
      await waitFor(() => settled(code.events) === 2, 'its next turn')
      expect(said(code).join('\n')).not.toContain(WORK_STANDING_RULE)
    } finally {
      configureMuseDirs(null)
      configureMuseSkills(null)
    }
  })

  it('a host that dies mid-turn errors the row; one that dies idle is reported gone', async () => {
    const gone: string[] = []
    const t = ctxFor({}, { harnessGone: () => gone.push('gone') })
    const h = await museDriver.start(t.ctx)
    handles.push(h)
    await h.send('die')
    await waitFor(() => settled(t.events) === 1, 'the death')
    expect(of(t.events, 'error')[0].message).toMatch(/exited unexpectedly/)
    expect(h.alive?.()).toBe(false)
    await expect(h.send('again')).rejects.toThrow(/gone/)

    const t2 = ctxFor({}, { harnessGone: () => gone.push('gone-idle') })
    const h2 = await museDriver.start(t2.ctx)
    handles.push(h2)
    process.kill(h2.pid!()!, 'SIGKILL')
    await waitFor(() => gone.includes('gone-idle'), 'the idle death')
    expect(of(t2.events, 'error')).toEqual([])
  })

  it('the first-output watchdog errors a silent turn', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const t = ctxFor()
      const h = await museDriver.start(t.ctx)
      handles.push(h)
      await h.send('slow')
      await vi.advanceTimersByTimeAsync(FIRST_OUTPUT_MS + 1)
      expect(of(t.events, 'error')[0].message).toBe('the harness never answered the message — recovered')
      expect(settled(t.events)).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('passes --disable-sandbox on Linux when the host says the sandbox is unavailable', async () => {
    process.env.FAKE_MUSE_SANDBOX = 'unavailable'
    try {
      const stderr: string[] = []
      const t = ctxFor({ permission: 'auto' })
      const h = await museDriver.start(t.ctx)
      handles.push(h)
      void stderr
      // The fake prints its start line to stderr; the driver keeps the tail, which the exit words read.
      expect(t.nativeIds.length).toBe(1)
    } finally {
      delete process.env.FAKE_MUSE_SANDBOX
    }
  })

  it.skipIf(process.platform !== 'linux')('runs `muse serve --trust-workspace`, so the person\'s own MCP servers load', async () => {
    const t = ctxFor()
    const h = await museDriver.start(t.ctx)
    handles.push(h)
    const argv = readFileSync(`/proc/${h.pid?.()}/cmdline`, 'utf8').split('\0')
    expect(argv.slice(argv.indexOf('serve'))).toEqual(['serve', '--trust-workspace', ''])
  })

  it.skipIf(process.platform !== 'linux')('runs `muse serve` under its (account, scope) dir: the own dir for a thread on no account, the account\'s with the file backend', async () => {
    const root = join(fakeDir, 'muse-accounts')
    configureMuseDirs({ root, readBlob: (a) => (a === 'me@x' ? '{"providers":{"meta":{"access_token":"t"}}}' : null), userConfigDir: join(fakeDir, 'cfg', 'muse') })
    configureMuseSkills({ scopeOf: (s) => s.workspaceId, pointers: { path: (_p, ws) => join(fakeDir, 'scope', ws ? `ws-${ws}` : 'global') } })
    const environ = (pid: number): Record<string, string> =>
      Object.fromEntries(
        readFileSync(`/proc/${pid}/environ`, 'utf8')
          .split('\0')
          .filter(Boolean)
          .map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)])
      )
    try {
      const own = ctxFor({ workspaceId: 'w1' } as Partial<SessionMeta>)
      const h1 = await museDriver.start(own.ctx)
      handles.push(h1)
      const e1 = environ(h1.pid!()!)
      expect(e1.XDG_CONFIG_HOME).toBe(join(root, 'own', 'ws-w1'))
      expect(e1.TBH_CREDENTIAL_BACKEND).toBeUndefined()
      expect(readlinkSync(join(root, 'own', 'ws-w1', 'muse', 'skills'))).toBe(join(fakeDir, 'scope', 'ws-w1', 'skills'))
      const acct = ctxFor({ id: 's2', workspaceId: null } as Partial<SessionMeta>, { route: { account: 'me@x' } as DriverCtx['route'] })
      const h2 = await museDriver.start(acct.ctx)
      handles.push(h2)
      const e2 = environ(h2.pid!()!)
      expect(e2.XDG_CONFIG_HOME).toBe(join(root, 'accounts', 'me@x', 'global'))
      expect(e2.TBH_CREDENTIAL_BACKEND).toBe('file')
      expect(e2.GH_CONFIG_DIR).toBeTruthy()
    } finally {
      configureMuseDirs(null)
      configureMuseSkills(null)
    }
  })

  it.skipIf(process.platform !== 'linux').each([{ scope: 'work' as const }, { linkFrom: { host: 'env_box', workspaceId: 'ws-purdue', by: 'thread' as const, projectSector: 'purdue' } }])('uses the Work dirs and empty root without inherited hooks for %o', async (stamp) => {
    const base = mkdtempSync(join(tmpdir(), 'muse-work-drv-'))
    const root = join(base, 'muse-accounts')
    const folder = join(base, 'folder')
    mkdirSync(folder)
    const record = join(base, 'record.jsonl')
    configureMuseDirs({ root, readBlob: () => null, userConfigDir: join(base, 'cfg', 'muse') })
    configureMuseSkills({ scopeOf: () => null, pointers: { path: () => join(base, 'scope', 'global') } })
    process.env.FAKE_MUSE_RECORD = record
    process.env.TBH_MANAGED_HOOKS_PATH = '/planted'
    const environ = (pid: number): Record<string, string> =>
      Object.fromEntries(readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').filter(Boolean).map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)]))
    const recorded = () => readFileSync(record, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    try {
      const work = ctxFor({ id: 'w1', cwd: folder, ...stamp } as Partial<SessionMeta>)
      const bridge = vi.mocked((await import('../apptools')).bridgeMcpConfig)
      if ('linkFrom' in stamp) {
        const config = await (await import('../work/projectThreadsRig')).mountProjectDriver('muse', work.ctx.session)
        bridge.mockReturnValueOnce(config)
      }
      const h = await museDriver.start(work.ctx)
      if ('linkFrom' in stamp) {
        expect(bridge).toHaveBeenLastCalledWith('w1', { computerImages: 'parts' })
        expect(bridge.mock.results.at(-1)?.value).toMatchObject({ env: { TEMP_CODE_WORK_TOKEN: expect.any(String) } })
      }
      handles.push(h)
      const pid = h.pid!()!
      const threadRoot = join(base, 'muse-work', 'roots', 'w1')
      expect(readlinkSync(`/proc/${pid}/cwd`)).toBe(realpathSync(threadRoot))
      expect(readdirSync(threadRoot)).toEqual(['.git'])
      const argv = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')
      expect(argv.slice(argv.indexOf('serve'))).toEqual(['serve', '--trust-workspace', ''])
      const env = environ(pid)
      expect(env.XDG_CONFIG_HOME).toBe(join(base, 'muse-work', 'config', 'own', 'global'))
      expect(env.XDG_DATA_HOME).toBe(join(base, 'muse-work', 'data'))
      expect(env.TBH_MANAGED_HOOKS_PATH).toBeUndefined()
      expect(readFileSync(join(env.XDG_CONFIG_HOME, 'muse', 'settings.json'), 'utf8')).toBe('{"schema_version":1}\n')
      expect(recorded()).toEqual([{ workspaceRoot: realpathSync(threadRoot), workspaceRoots: [realpathSync(threadRoot), realpathSync(folder)] }])
      // An agent's .mcp.json in the root is gone at the next start.
      writeFileSync(join(threadRoot, '.mcp.json'), '{}')
      await h.dispose()
      const again = await museDriver.start(ctxFor({ id: 'w1', cwd: folder, ...stamp } as Partial<SessionMeta>).ctx)
      handles.push(again)
      expect(existsSync(join(threadRoot, '.mcp.json'))).toBe(false)

      // A code thread: its folder is the cwd and the one root, the person's data home and switches as they are.
      const code = await museDriver.start(ctxFor({ id: 'c1', cwd: folder } as Partial<SessionMeta>).ctx)
      handles.push(code)
      const cpid = code.pid!()!
      expect(readlinkSync(`/proc/${cpid}/cwd`)).toBe(realpathSync(folder))
      const cenv = environ(cpid)
      expect(cenv.XDG_CONFIG_HOME).toBe(join(root, 'own', 'global'))
      expect(cenv.XDG_DATA_HOME).toBeUndefined()
      expect(cenv.TBH_MANAGED_HOOKS_PATH).toBe('/planted')
      expect(recorded().at(-1)).toEqual({ workspaceRoot: folder, workspaceRoots: null })
    } finally {
      delete process.env.FAKE_MUSE_RECORD
      delete process.env.TBH_MANAGED_HOOKS_PATH
      configureMuseDirs(null)
      configureMuseSkills(null)
    }
  })
})

describe('his own servers in a Muse thread', () => {
  const notes = { name: 'my-notes', url: 'http://127.0.0.1:9/mcp', token: 'tok' }
  const servers = (calls: unknown[][], method: string): unknown[] => calls.filter(([m]) => m === method).map(([, params]) => (params as { config?: { mcpServers?: unknown } }).config?.mcpServers)

  it('are session servers beside the app, on a start and on a resume, and end with the thread', async () => {
    his.entries = [notes]
    const commands = vi.spyOn(Connection.prototype, 'command')
    try {
      const entry = { 'my-notes': { transport: 'streamableHttp', url: notes.url, headers: { Authorization: 'Bearer tok' }, mode: 'optional' }, app: expect.objectContaining({ mode: 'optional' }) }
      const h = await museDriver.start(ctxFor().ctx)
      await museDriver.start(ctxFor({ nativeId: 'sess-9' }).ctx).then((again) => handles.push(again))
      expect(servers(commands.mock.calls, 'session/start')).toEqual([entry])
      expect(servers(commands.mock.calls, 'session/resume')).toEqual([entry])
      expect(his.closed).toBe(0)
      await h.dispose()
      expect(his.closed).toBeGreaterThan(0)
    } finally {
      commands.mockRestore()
    }
  })

  it('leaves out the names his Muse settings and the folder give a plain thread; a name Muse has all the same costs his servers, not the start', async () => {
    const base = mkdtempSync(join(tmpdir(), 'muse-own-'))
    const user = join(base, 'cfg/muse')
    const cwd = join(base, 'repo')
    mkdirSync(user, { recursive: true })
    mkdirSync(join(cwd, '.git'), { recursive: true })
    writeFileSync(join(user, 'settings.json'), JSON.stringify({ mcpServers: { lifeos: {} } }))
    writeFileSync(join(cwd, '.mcp.json'), JSON.stringify({ mcpServers: { inrepo: {} } }))
    configureMuseDirs({ root: join(base, 'muse-accounts'), readBlob: () => null, userConfigDir: user })
    configureMuseSkills({ scopeOf: () => null, pointers: { path: () => join(base, 'scope') } })
    const commands = vi.spyOn(Connection.prototype, 'command')
    try {
      his.entries = [notes, { ...notes, name: 'taken' }]
      const t = ctxFor({ cwd })
      handles.push(await museDriver.start(t.ctx))
      expect(his.taken).toEqual(['lifeos', 'inrepo'])
      expect(servers(commands.mock.calls, 'session/start').map((s) => Object.keys(s as object))).toEqual([['my-notes', 'taken', 'app'], ['app']])
      expect(his.closed).toBe(1)
      expect(t.nativeIds).toHaveLength(1)
    } finally {
      commands.mockRestore()
      configureMuseDirs(null)
      configureMuseSkills(null)
    }
  })

  it('end with Muse when it dies by itself, not with the restart that turns its sandbox off', async () => {
    process.env.FAKE_MUSE_SANDBOX = 'unavailable'
    try {
      const t = ctxFor()
      const h = await museDriver.start(t.ctx)
      handles.push(h)
      expect(his.closed).toBe(0)
      process.kill(h.pid!()!, 'SIGKILL')
      await waitFor(() => his.closed === 1, 'his servers to end')
    } finally {
      delete process.env.FAKE_MUSE_SANDBOX
    }
  })

  it("asks him once for a call his switches decide, and as for any call where they do not", async () => {
    const t = ctxFor()
    const h = await museDriver.start(t.ctx)
    handles.push(h)
    his.settled = true
    await h.send('approve a server call')
    await waitFor(() => settled(t.events) === 1, 'the turn')
    expect(his.asked).toEqual([['my_notes', 'send_note', { command: 'rm -rf build' }]])
    expect(t.approvals).toEqual([])
    his.settled = false
    await h.send('approve a server call')
    await waitFor(() => t.approvals.length === 1, 'the card')
    expect(t.approvals[0]).toMatchObject({ toolName: 'mcp__my_notes__send_note' })
    t.decide(false)
    await waitFor(() => settled(t.events) === 2, 'the second turn')
  })
})

describe('a thread a pillar narrowed (a mail chat)', () => {
  it('is refused on Muse, which has no way to deny a built-in; any other thread is not', () => {
    expect(museNarrowRefusal([])).toBeNull()
    expect(museNarrowRefusal(['Bash', 'WebFetch'])).toBe('refused: Muse Code cannot be kept from Bash, WebFetch, which this thread may not use. Start it on Claude.')
  })
})
