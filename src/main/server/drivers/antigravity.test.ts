import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { SendStoodDown, type DriverCtx, type DriverHandle } from './types'

// The driver against a stand-in `agy` (harness/antigravityFakeAcp.mjs) that
// plays the transcripts under fixtures/antigravity. A shell wrapper is the
// binary the lookup "finds"; the profile folders are real ones under a scratch
// root. Nothing here reaches Google, and no account is signed in.
const scratch = mkdtempSync(join(tmpdir(), 'agy-driver-'))
const fakeBin = join(scratch, 'agy')
const fakeScript = join(process.cwd(), 'src/main/server/drivers/harness/antigravityFakeAcp.mjs')
writeFileSync(fakeBin, `#!/bin/sh\nexec "${process.execPath}" "${fakeScript}" "$@"\n`)
chmodSync(fakeBin, 0o755)
const fixture = (name: string): string => (isAbsolute(name) ? name : join(process.cwd(), 'src/main/server/drivers/fixtures/antigravity', name))

const play = { transcript: '', seen: '' }
vi.mock('./binaries', () => ({
  threadCaps: () => ({}),
  AGY_NO_UPDATE: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
  resolveAgyBinary: async () => ({ path: fakeBin, version: '1.5.26' }),
  // What this server's environment could hold: a Gemini key and a Google project that must never reach agy.
  harnessEnv: async () => ({ PATH: process.env.PATH, FAKE_AGY_TRANSCRIPT: play.transcript, FAKE_AGY_SEEN: play.seen, GEMINI_API_KEY: 'k-inherited', GOOGLE_CLOUD_PROJECT: 'p-inherited', AGY_ACCOUNT: 'someone' })
}))

// The Google accounts' Aliax rows, by the names he gave them: the real vault is never read here.
vi.mock('aliax-core/config', async (actual) => ({ ...(await actual<Record<string, unknown>>()), environmentId: () => 'env_t' }))
vi.mock('../antigravityUsage', () => ({ agyProfileViews: () => [{ name: 'work@env_t', createdAt: 0, active: false, nickname: 'Google 2' }] }))

// The thread's app tools: the bridge's own start is proven in
// harness/antigravityTools.test.ts; here it is the entry it would give.
const APP_TOOLS = { type: 'http', name: 'app', url: 'http://127.0.0.1:41234/mcp', headers: [{ name: 'Authorization', value: 'Bearer t0ken' }] }
const tools = { started: [] as string[], closed: 0 }
vi.mock('./harness/antigravityTools', async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  startAppTools: async (sessionId: string) => (tools.started.push(sessionId), { servers: [APP_TOOLS], close: () => void tools.closed++ })
}))
// His own servers: which there are and what is asked of him is proven in harness/ownServers.test.ts; here, what the driver does with them.
const his = { entries: [] as { name: string; url: string; token: string }[], settled: false, asked: [] as unknown[][], closed: 0, wait: null as null | ((signal: AbortSignal) => Promise<unknown>) }
vi.mock('./harness/ownServers', () => ({
  startOwnServers: async () => ({ entries: his.entries, settle: async (...call: unknown[]) => (his.asked.push(call.slice(0, 3)), await his.wait?.(call[3] as AbortSignal), his.settled), close: () => void his.closed++ })
}))

const { agyBackgroundCheck, agyMovedWords, agyNarrowRefusal, agyWatchItem, antigravityDriver, appToolAsk, antigravityProfile, antigravitySystemPrompt, AGY_SESSION_LOST, CHECK_AFTER_MS, nextCheckAt, RECHECK_MS, staleBackground } = await import('./antigravity')
const { configureAntigravityProfiles, profileDir } = await import('../antigravityProfiles')
const { NO_BROWSER_SSH } = await import('./harness/antigravityEngine')
const { AGY_FRESH_REASON, AGY_FRESH_SESSION, AGY_REQUEST_REFUSED } = await import('./harness/antigravityWords')

const SID = '5f0c1a52-7d0e-4c1b-9a53-2f6f0f4e9b11'
const of = <T extends AgentEvent['type']>(events: AgentEvent[], type: T) => events.filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type)
const waitFor = async (pred: () => boolean, label: string, ms = 10_000): Promise<void> => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (pred()) return
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error(`timed out waiting for ${label}`)
}

let dir = ''
let root = ''
let cwd = ''
let n = 0
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agy-run-'))
  root = join(dir, 'antigravity-accounts')
  cwd = join(dir, 'work')
  mkdirSync(cwd)
  configureAntigravityProfiles({ root })
  tools.started = []
  tools.closed = 0
  Object.assign(his, { entries: [], settled: false, asked: [], closed: 0, wait: null })
})
const handles: DriverHandle[] = []
afterEach(async () => {
  for (const h of handles.splice(0)) await h.dispose().catch(() => undefined)
})

function ctxFor(transcript: string, over: Partial<SessionMeta> = {}, hooks: Partial<DriverCtx> = {}) {
  // Each start plays its own transcript and keeps its own record of what the client sent.
  const seen = join(dir, `seen-${n + 1}.jsonl`)
  const events: AgentEvent[] = []
  const nativeIds: string[] = []
  const approvals: Array<{ title?: string; toolName: string; input: unknown; callId?: string }> = []
  let decide: (allow: boolean) => void = () => {}
  const session = { id: `agy-t${++n}`, cwd, provider: 'antigravity', model: 'gemini-4-carbon', reasoning: 'high', permission: 'safe', nativeId: null, ...over } as unknown as SessionMeta
  const ctx: DriverCtx = {
    session,
    emit: (e) => events.push(e),
    setNativeId: (id) => nativeIds.push(id),
    requestApproval: (req) => {
      approvals.push({ title: req.title, toolName: req.toolName, input: req.input, callId: req.callId })
      return new Promise<boolean>((resolve) => {
        decide = resolve
        req.signal?.addEventListener('abort', () => resolve(false), { once: true })
      })
    },
    ...hooks
  }
  const sent = (): Array<{ method?: string; id?: unknown; params?: Record<string, unknown>; result?: unknown }> =>
    readFileSync(seen, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l))
      .filter((l) => !('started' in l))
  const started = (): { args: string[]; cwd: string; env: Record<string, string | null> } => JSON.parse(readFileSync(seen, 'utf8').split('\n')[0]).started
  const start = async (): Promise<DriverHandle> => {
    play.transcript = fixture(transcript)
    play.seen = seen
    const h = await antigravityDriver.start(ctx)
    handles.push(h)
    return h
  }
  return { ctx, events, nativeIds, approvals, decide: (allow: boolean) => decide(allow), sent, started, start }
}

const turns = (events: AgentEvent[]): number => of(events, 'turn-complete').length
const said = (events: AgentEvent[]): string[] => of(events, 'assistant-text').filter((e) => !e.delta).map((e) => e.text)

describe('the antigravity driver over the fake agy', () => {
  it('starts `agy acp` in the thread\'s folder, in the account\'s profile, with a scrubbed environment', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/open.jsonl')
    const h = await t.start()
    const profile = join(root, 'spare')
    expect(t.started().args).toEqual(['acp', '--gemini-dir', profile, '--app-data-dir', 'antigravity-acp'])
    expect(t.started().cwd).toBe(cwd)
    expect(t.started().env).toEqual({ SSH_CONNECTION: NO_BROWSER_SSH, GEMINI_HOME: profile, AGY_CLI_DISABLE_AUTO_UPDATE: 'true', GEMINI_API_KEY: null, GOOGLE_API_KEY: null })
    expect(t.sent()[0].params).toMatchObject({ clientInfo: { name: 'docket', title: 'Docket' }, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } })
    expect((t.sent()[0].params?.clientInfo as { version: string }).version).toMatch(/^\d+\.\d+\.\d+/)
    // The thread's own app tools, its token in a header; no system-prompt append yet.
    expect(tools.started).toEqual([t.ctx.session.id])
    expect(t.sent()[2]).toMatchObject({ method: 'session/new', params: { cwd, mcpServers: [APP_TOOLS] } })
    expect(t.sent()[2].params).not.toHaveProperty('_meta')
    expect(antigravitySystemPrompt(t.ctx.session)).toBeNull()
    // A thread inside the fence holds its standing rule where a compaction does not reach, whatever else it is told there.
    const { WORK_STANDING_RULE } = await import('../work/preamble')
    expect(antigravitySystemPrompt({ ...t.ctx.session, scope: 'work' })).toBe(WORK_STANDING_RULE)
    expect(antigravitySystemPrompt({ ...t.ctx.session, linkFrom: { host: 'h', workspaceId: 'w', by: 'thread' } } as never)).toBe(WORK_STANDING_RULE)
    expect(antigravitySystemPrompt({ ...t.ctx.session, threadType: 'implementation', scope: 'work' })?.endsWith(WORK_STANDING_RULE)).toBe(true)
    // What its job and that job's repos remember goes ahead of the rule (threadNotes.ts).
    const { configureJobShelf } = await import('../work/shelf')
    configureJobShelf({ memoryOf: () => ({ own: { name: 'Site', job: false, dir: '/nowhere/site/memory' }, beside: [], place: null }) } as never)
    expect(antigravitySystemPrompt({ ...t.ctx.session, scope: 'work' })).toMatch(/^Memory: [\s\S]*Site \(repo, this thread’s own\)/)
    configureJobShelf(null)
    expect(t.nativeIds).toEqual([SID])
    expect(h.alive?.()).toBe(true)
    expect(typeof h.pid?.()).toBe('number')
    expect(of(t.events, 'phase').map((e) => e.phase)).toEqual(['cli-starting', 'initializing', null])
    expect(tools.closed).toBe(0)
    await h.dispose()
    expect(tools.closed).toBeGreaterThanOrEqual(1)
  })

  it('the profile is the routed account\'s slot, else the first one on this computer; none is "not signed in"', async () => {
    expect(() => antigravityProfile(null)).toThrow('Antigravity is not signed in on this computer: no Google account has a profile here')
    profileDir('work')
    profileDir('spare')
    expect(antigravityProfile(null)).toBe(join(root, 'spare'))
    expect(antigravityProfile({ account: 'work@env_box123', pin: false })).toBe(join(root, 'work'))
    expect(antigravityProfile({ account: 'third', pin: true })).toBe(join(root, 'third'))
    await expect(ctxFor('1.5.26/open.jsonl', {}, { route: { account: 'work@env_box123', pin: false } }).start()).resolves.toBeTruthy()
  })

  it('a streamed turn: thinking, text, the context reading, the tokens, then idle', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-stream.jsonl')
    const h = await t.start()
    await h.send('say hello')
    await waitFor(() => turns(t.events) === 1, 'the turn')
    expect(of(t.events, 'thinking').filter((e) => !e.delta).map((e) => e.text)).toEqual(['The user wants a greeting.'])
    expect(said(t.events)).toEqual(['Hello from Gemini.'])
    expect(of(t.events, 'context').at(-1)).toMatchObject({ tokens: 15300, window: 1048576 })
    expect(of(t.events, 'usage').at(-1)).toMatchObject({ inputTokens: 1500, outputTokens: 80 })
    expect(of(t.events, 'status').map((e) => e.status)).toEqual(['running', 'idle'])
    expect(of(t.events, 'phase').map((e) => e.phase).slice(3, 5)).toEqual(['waiting-provider', null])
    expect(of(t.events, 'error')).toEqual([])
    // The session already had the thread's model and effort: nothing was set.
    expect(t.sent().map((f) => f.method)).toEqual(['initialize', 'authenticate', 'session/new', 'session/prompt'])
  })

  it('a tool call: the shell row with its command and output, the edit with its diff, the checklist as a plan', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-tool.jsonl')
    const h = await t.start()
    await h.send('list the files, then fix the typo')
    await waitFor(() => turns(t.events) === 1, 'the turn')
    const calls = of(t.events, 'tool-call')
    expect(calls.find((c) => c.callId === 'tc-shell-1')).toMatchObject({ name: 'Bash', input: { command: 'ls -la', cwd: '/work' } })
    expect(calls.find((c) => c.callId === 'tc-edit-1')).toMatchObject({ name: 'Edit' })
    expect(of(t.events, 'tool-result').filter((r) => r.callId.startsWith('tc-')).map((r) => [r.callId, r.output, r.isError])).toEqual([
      ['tc-shell-1', 'total 8\nREADME.md', false],
      ['tc-edit-1', '', false]
    ])
    // The checklist is the thread's task list: update_plan calls the todo fold reads (todos.ts), never plan blocks.
    const plans = calls.filter((c) => c.name === 'update_plan')
    expect(plans.map((c) => (c.input as { plan: unknown }).plan)).toEqual([
      [
        { step: 'List the files', status: 'in_progress' },
        { step: 'Fix the typo', status: 'pending' }
      ],
      [
        { step: 'List the files', status: 'completed' },
        { step: 'Fix the typo', status: 'completed' }
      ]
    ])
    expect(of(t.events, 'tool-result').filter((r) => plans.some((c) => c.callId === r.callId))).toHaveLength(2)
    expect(of(t.events, 'plan')).toEqual([])
    expect(said(t.events)).toEqual(['Listing the files.', 'Fixed the typo.'])
  })

  it('after each call ends, while the turn is open, the thread waits on the model again until its next output', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-tool.jsonl')
    await (await t.start()).send('list the files, then fix the typo')
    await waitFor(() => turns(t.events) === 1, 'the turn')
    const trail = t.events.flatMap((e) =>
      e.type === 'phase' ? [`phase:${e.phase}`] : e.type === 'tool-result' && e.callId.startsWith('tc-') ? [`done:${e.callId}`] : e.type === 'assistant-text' && !e.delta ? ['said'] : []
    )
    // Each call's end puts the wait back; the next thing agy says or starts clears it; the turn's end clears it once more.
    expect(trail.slice(trail.indexOf('done:tc-shell-1'))).toEqual(['done:tc-shell-1', 'phase:waiting-provider', 'phase:null', 'done:tc-edit-1', 'phase:waiting-provider', 'phase:null', 'said', 'phase:null'])
  })

  it('a checklist agy repeats at a fresh turn makes its row again: the dedupe clears per turn, so a new pass still gets its list', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-plan-repeat.jsonl')
    const h = await t.start()
    await h.send('start the job')
    await waitFor(() => turns(t.events) === 1, 'the first turn')
    await h.send('carry on')
    await waitFor(() => turns(t.events) === 2, 'the second turn')
    const plans = of(t.events, 'tool-call').filter((c) => c.name === 'update_plan')
    expect(plans).toHaveLength(2)
    expect(plans[0].input).toEqual(plans[1].input)
  })

  it('an approval asked and answered: the card carries the command; Allow and Deny send the option agy offered', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-approval.jsonl')
    const h = await t.start()
    await h.send('clean the build folder')
    await waitFor(() => t.approvals.length === 1, 'the card')
    // No title: agy's "Run rm -rf build?" gives way to the line the card builds from the command.
    expect(t.approvals[0]).toMatchObject({ toolName: 'Bash', title: undefined, callId: 'tc-rm-1', input: { command: 'rm -rf build' } })
    t.decide(true)
    await waitFor(() => turns(t.events) === 1, 'the allowed turn')
    expect(said(t.events).at(-1)).toBe('Removed build.')

    await h.send('again')
    await waitFor(() => t.approvals.length === 2, 'the second card')
    t.decide(false)
    await waitFor(() => turns(t.events) === 2, 'the denied turn')
    expect(said(t.events).at(-1)).toBe('Left it alone.')
    expect(of(t.events, 'tool-result').at(-1)).toMatchObject({ callId: 'tc-rm-2', isError: true })
    expect(t.sent().filter((f) => f.method === undefined).map((f) => f.result)).toEqual([{ outcome: { outcome: 'selected', optionId: 'proceed_once' } }, { outcome: { outcome: 'selected', optionId: 'cancel' } }])
  })

  it("an MCP tool through agy's lazy loader (recorded live): named mcp__server__tool, its arguments lifted, Allow sent as agy's own option", async () => {
    const schema = join(profileDir('spare'), 'antigravity-acp/mcp/probe/echo_back.json')
    mkdirSync(join(schema, '..'), { recursive: true })
    writeFileSync(schema, '{}')
    const t = ctxFor('1.5.26/turn-mcp.jsonl')
    const h = await t.start()
    await h.send('call echo_back')
    // agy first reads the tool's schema from the profile: allowed with no card, at Supervised too
    await waitFor(() => t.approvals.length === 1, 'the card for the tool')
    expect(t.approvals[0]).toMatchObject({ toolName: 'mcp__probe__echo_back', input: { text: 'mcp-capture', ServerName: 'probe', ToolName: 'echo_back' } })
    t.decide(true)
    await waitFor(() => turns(t.events) === 1, 'the turn')
    const call = of(t.events, 'tool-call').filter((c) => c.name === 'mcp__probe__echo_back')
    expect(call.length).toBeGreaterThan(0)
    expect(call.at(-1)?.input).toMatchObject({ text: 'mcp-capture' })
    expect(t.sent().filter((f) => f.method === undefined).map((f) => f.result)).toEqual([
      { outcome: { outcome: 'selected', optionId: 'allow' } },
      { outcome: { outcome: 'selected', optionId: 'allow' } }
    ])
    expect(of(t.events, 'tool-result').at(-1)).toMatchObject({ callId: 'call_4413808856443380907', output: 'mcp-capture', isError: false })
    expect(said(t.events)).toEqual(['The `echo_back` tool on the `probe` MCP server answered:\n\n`mcp-capture`'])
  })

  it('mounts his own servers beside the app, asks him once for a call his switches decide, and lets them go with agy', async () => {
    profileDir('spare')
    his.entries = [{ name: 'probe', url: 'http://127.0.0.1:9/mcp', token: 'tok' }]
    his.settled = true
    const t = ctxFor('1.5.26/turn-mcp.jsonl')
    const h = await t.start()
    expect(t.sent()[2]).toMatchObject({ method: 'session/new', params: { mcpServers: [APP_TOOLS, { type: 'http', name: 'probe', url: 'http://127.0.0.1:9/mcp', headers: [{ name: 'Authorization', value: 'Bearer tok' }] }] } })
    await h.send('call echo_back')
    await waitFor(() => t.approvals.length === 1 || turns(t.events) === 1, 'the turn')
    // the schema's read is no call to a server of his (its file is not here, so it is a card as before)
    if (t.approvals.length) t.decide(true)
    await waitFor(() => turns(t.events) === 1, 'the turn')
    expect(his.asked).toEqual([['probe', 'echo_back', { text: 'mcp-capture' }]])
    expect(t.approvals.map((a) => a.toolName)).not.toContain('mcp__probe__echo_back')
    await h.dispose()
    expect(his.closed).toBe(1)
  })

  it('raises no second card when he stops the turn while a send through his server waits for him', async () => {
    profileDir('spare')
    his.wait = (signal) => new Promise((r) => signal.addEventListener('abort', r))
    const t = ctxFor('1.5.26/turn-mcp.jsonl')
    const h = await t.start()
    await h.send('call echo_back')
    await waitFor(() => t.approvals.length === 1 || his.asked.length === 1, 'the ask')
    if (t.approvals.length) t.decide(true)
    await waitFor(() => his.asked.length === 1, 'the ask of his switches')
    const cards = t.approvals.length
    h.interrupt()
    await new Promise((r) => setTimeout(r, 100))
    expect(t.approvals).toHaveLength(cards)
    expect(t.approvals.map((a) => a.toolName)).not.toContain('mcp__probe__echo_back')
  })

  it("the app's own tools take no card at Supervised, as Claude's allowedTools; the schema read must really be under the profile", async () => {
    // The recorded ask, its server made the app's and its tool one of the app's own.
    const recorded = readFileSync(fixture('1.5.26/turn-mcp.jsonl'), 'utf8')
    const appAsk = join(dir, 'turn-mcp-app.jsonl')
    writeFileSync(appAsk, recorded.replaceAll('"probe"', '"app"').replaceAll('echo_back', 'post_status').replace('{"dir":"include","file":"open.jsonl"}', JSON.stringify({ dir: 'include', file: fixture('1.5.26/open.jsonl') })))
    const schema = join(profileDir('spare'), 'antigravity-acp/mcp/probe/post_status.json')
    mkdirSync(join(schema, '..'), { recursive: true })
    writeFileSync(schema, '{}')
    const t = ctxFor(appAsk)
    await (await t.start()).send('post a status')
    await waitFor(() => turns(t.events) === 1, 'the turn')
    expect(t.approvals).toEqual([])
    expect(t.sent().filter((f) => f.method === undefined).map((f) => f.result)).toEqual([
      { outcome: { outcome: 'selected', optionId: 'allow' } },
      { outcome: { outcome: 'selected', optionId: 'allow' } }
    ])
  })

  it("agy's own subagent (recorded live): its calls make no row of the thread's, its ask is refused with no card; the thread's own call stays", async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-subagent.jsonl', { permission: 'auto' })
    const h = await t.start()
    await h.send('use invoke_subagent')
    await waitFor(() => turns(t.events) === 1, 'the turn')
    const ids = [...of(t.events, 'tool-call').map((c) => c.callId), ...of(t.events, 'tool-result').map((r) => r.callId)]
    // The subagent's `echo sub-capture` came on the thread's own session id, its call id led by its conversation id.
    expect(ids.filter((id) => id.includes(':'))).toEqual([])
    expect(of(t.events, 'tool-call').map((c) => c.callId)).toContain('call_12651136679084713662')
    expect(t.approvals).toEqual([])
    expect(t.sent().filter((f) => f.method === undefined).map((f) => f.result)).toEqual([{ outcome: { outcome: 'selected', optionId: 'deny' } }])
    expect(said(t.events).join('')).toContain('The subagent reported')
  })

  it("Docket's hook refuses invoke_subagent (recorded live): the call's row ends failed with the words that point at spawn_agent", async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-subagent-denied.jsonl')
    const h = await t.start()
    await h.send('use invoke_subagent')
    await waitFor(() => turns(t.events) === 1, 'the turn')
    expect(of(t.events, 'tool-result').at(-1)).toMatchObject({ callId: 'call_10208595750735371094', isError: true })
    expect(of(t.events, 'tool-result').at(-1)?.output).toContain('tool call denied by pre-tool hook')
    expect(of(t.events, 'tool-result').at(-1)?.output).toContain('spawn_agent')
    expect(t.approvals).toEqual([])
  })

  it("agy's edits and a failed command (recorded live): Claude's names and keys, the diff, a red result", async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-edit.jsonl', { permission: 'edits' })
    const h = await t.start()
    await h.send('edit the files')
    await waitFor(() => turns(t.events) === 1, 'the edit turn')
    // Auto-accept edits answers the four edits itself.
    expect(t.approvals).toEqual([])
    const last = (callId: string) => of(t.events, 'tool-call').filter((c) => c.callId === callId).at(-1)
    expect(last('call_3670615998818617005')).toMatchObject({ name: 'Edit', input: { file_path: '/work/notes.txt', old_string: 'beta', new_string: 'BETA' }, preview: { additions: 1, deletions: 1 } })
    expect(last('call_3670615998818617116')).toMatchObject({ name: 'MultiEdit', input: { edits: [{ old_string: 'one' }, { old_string: 'three' }] } })
    expect(last('call_3670615998818617227')).toMatchObject({ name: 'Write', input: { file_path: '/work/new.txt', content: 'hello\n' } })
    expect(last('call_12807768236138360798')).toMatchObject({ name: 'Edit', input: { old_string: '', new_string: 'delta\n' } })
    expect(of(t.events, 'tool-result').find((r) => r.callId === 'call_3670615998818617227')).toMatchObject({ output: 'File created successfully at: /work/new.txt', isError: false })

    await h.send('run the failing command')
    await waitFor(() => t.approvals.length === 1, 'the card for the command')
    expect(t.approvals[0]).toMatchObject({ toolName: 'Bash', title: undefined, input: { command: 'ls /no-such-capture-dir', description: 'List nonexistent directory' } })
    t.decide(true)
    await waitFor(() => turns(t.events) === 2, 'the command turn')
    expect(of(t.events, 'tool-result').find((r) => r.callId === 'call_866060438170206941')).toEqual({
      type: 'tool-result',
      callId: 'call_866060438170206941',
      output: "ls: cannot access '/no-such-capture-dir': No such file or directory",
      isError: true
    })
  })

  it('Auto-accept edits answers an edit itself and still asks for a command; Supervised asks for the edit too', async () => {
    profileDir('spare')
    const edits = ctxFor('1.5.26/turn-approval-edit.jsonl', { permission: 'edits' })
    await (await edits.start()).send('fix the typo')
    await waitFor(() => turns(edits.events) === 1, 'the turn')
    expect(edits.approvals).toEqual([])
    expect(edits.sent().find((f) => f.method === undefined)?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'proceed_once' } })

    const command = ctxFor('1.5.26/turn-approval.jsonl', { permission: 'edits' })
    await (await command.start()).send('clean')
    await waitFor(() => command.approvals.length === 1, 'the card for the command')

    const safe = ctxFor('1.5.26/turn-approval-edit.jsonl', { permission: 'safe' })
    await (await safe.start()).send('fix the typo')
    await waitFor(() => safe.approvals.length === 1, 'the card for the edit')
    expect(safe.approvals[0]).toMatchObject({ toolName: 'Edit', title: undefined, input: { file_path: '/work/README.md' } })
  })

  it("agy's own question is a question card: answered by its label, or dismissed", async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-question.jsonl')
    const h = await t.start()
    await h.send('set up the linter')
    await waitFor(() => of(t.events, 'question-request').length === 1, 'the question')
    const q = of(t.events, 'question-request')[0]
    expect(q.questions).toEqual([{ question: 'Tabs or spaces?', multiSelect: false, allowFreeform: false, options: [{ label: 'Tabs' }, { label: 'Spaces' }] }])
    expect(t.approvals).toEqual([])
    expect(of(t.events, 'status').at(-1)).toMatchObject({ status: 'waiting', detail: 'awaiting answer' })
    expect(h.answer?.('nope', [['Tabs']])).toBe(false)
    expect(h.answer?.(q.requestId, [['Spaces']])).toBe(true)
    await waitFor(() => turns(t.events) === 1, 'the answered turn')
    expect(t.sent().find((f) => f.method === undefined)?.result).toEqual({ outcome: { outcome: 'selected', optionId: 'opt_spaces' } })
    expect(of(t.events, 'question-resolved')).toEqual([{ type: 'question-resolved', requestId: q.requestId, answers: [['Spaces']] }])
  })

  it('Stop: the open card is withdrawn, `session/cancel` goes out, the turn settles with no error, and the process stays for the next message', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-cancel.jsonl')
    const h = await t.start()
    await h.send('wait ten minutes')
    await waitFor(() => t.approvals.length === 1, 'the card')
    h.interrupt()
    await waitFor(() => turns(t.events) === 1, 'the stopped turn')
    expect(t.sent().slice(-2)).toEqual([
      { jsonrpc: '2.0', id: 9001, result: { outcome: { outcome: 'cancelled' } } },
      { jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: SID } }
    ])
    expect(of(t.events, 'error')).toEqual([])
    expect(of(t.events, 'status').at(-1)).toMatchObject({ status: 'idle' })
    expect(h.alive?.()).toBe(true)
  })

  it('a steer mid-turn is a second prompt into the open turn, and the turn settles once', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-steer.jsonl')
    const h = await t.start()
    await h.send('write the report')
    await waitFor(() => of(t.events, 'assistant-text').some((e) => e.text.includes('Drafting')), 'the first words')
    // With no steer id it is a plain send into a busy turn, which the registry never makes.
    await expect(h.send('make it short')).rejects.toThrow('Antigravity is still running a turn')
    const notInTurn = vi.fn()
    await h.send('make it short', [], { steerId: 'steer-1', notInTurn })
    await waitFor(() => turns(t.events) === 1, 'the turn')
    expect(notInTurn).not.toHaveBeenCalled()
    expect(said(t.events).join('')).toBe('Drafting the report. Understood: keeping it short.')
    expect(turns(t.events)).toBe(1)
    expect(of(t.events, 'usage').at(-1)).toMatchObject({ inputTokens: 2450, outputTokens: 100 })
    // agy's next word after it took the steer says the model read it, in this turn; the registry's own stamp is left for a steer that found no turn.
    expect(of(t.events, 'steer')).toEqual([{ type: 'steer', steerId: 'steer-1', state: 'received', how: 'in-turn' }])
    expect(t.events.findIndex((e) => e.type === 'steer')).toBeLessThan(t.events.findIndex((e) => e.type === 'assistant-text' && e.text.includes('Understood')))
    expect(h.confirmsSteers).toBeUndefined()
  })

  it('a host line mid-turn is taken into the open prompt as a steer with no steer id: one turn, no receipt', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-steer.jsonl')
    const h = await t.start()
    await h.send('write the report')
    await waitFor(() => of(t.events, 'assistant-text').some((e) => e.text.includes('Drafting')), 'the first words')
    expect(await h.whisper?.('<away>Away is on.</away>', { untilRead: true })).toBe(true)
    await waitFor(() => turns(t.events) === 1, 'the turn')
    const prompts = t.sent().filter((f) => f.method === 'session/prompt')
    expect(prompts.map((f) => (f.params?.prompt as Array<{ text: string }>)[0].text)).toEqual(['write the report', '<away>Away is on.</away>'])
    expect(turns(t.events)).toBe(1)
    expect(of(t.events, 'steer')).toEqual([])
  })

  it('a host line with no turn open starts nothing: the whisper answers false and no prompt goes out', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-stream.jsonl')
    const h = await t.start()
    expect(await h.whisper?.('<away>Away is on.</away>')).toBe(false)
    await new Promise((r) => setTimeout(r, 100))
    expect(t.sent().some((f) => f.method === 'session/prompt')).toBe(false)
    expect(turns(t.events)).toBe(0)
    // After a turn has ended it is the same.
    await h.send('say hello')
    await waitFor(() => turns(t.events) === 1, 'the turn')
    expect(await h.whisper?.('<away>Away is off.</away>')).toBe(false)
    await new Promise((r) => setTimeout(r, 100))
    expect(t.sent().filter((f) => f.method === 'session/prompt')).toHaveLength(1)
  })

  it("a host line during agy's /compact is not taken: it waits for the next message", async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-compact.jsonl')
    const h = await t.start()
    await h.send('long work')
    await waitFor(() => turns(t.events) === 1, 'the first turn')
    await h.compact?.()
    await waitFor(() => of(t.events, 'compaction').length === 1, 'the compaction under way')
    expect(turns(t.events)).toBe(1)
    expect(await h.whisper?.('<estimate-check>Your review has begun.</estimate-check>', { untilRead: true })).toBe(false)
    await waitFor(() => turns(t.events) === 2, 'the compaction')
    expect(t.sent().filter((f) => f.method === 'session/prompt')).toHaveLength(2)
  })

  it('a steer that finds no turn open says so and runs as a turn of its own', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-stream.jsonl')
    const h = await t.start()
    const notInTurn = vi.fn()
    await h.send('say hello', [], { steerId: 'steer-late', notInTurn })
    await waitFor(() => turns(t.events) === 1, 'the turn')
    expect(notInTurn).toHaveBeenCalledTimes(1)
  })

  it('resume after a restart: the thread\'s native id is taken up, no new id is written', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/resume.jsonl', { nativeId: SID })
    const h = await t.start()
    expect(t.sent()[2]).toMatchObject({ method: 'session/resume', params: { sessionId: SID, cwd, mcpServers: [APP_TOOLS] } })
    expect(t.nativeIds).toEqual([])
    await h.send('where were we')
    await waitFor(() => turns(t.events) === 1, 'the turn')
    expect(said(t.events)).toEqual(['Picking up where we left off.'])
  })

  it('a session agy has no record of: the registry is told, and the start fails in words that say what comes next', async () => {
    profileDir('spare')
    const lost = vi.fn()
    const t = ctxFor('1.5.26/resume-lost.jsonl', { nativeId: SID }, { nativeSessionLost: lost })
    await expect(t.start()).rejects.toThrow(AGY_SESSION_LOST)
    expect(lost).toHaveBeenCalledTimes(1)
    expect(t.nativeIds).toEqual([])
  })

  it("a session that lives in another Google account's profile here: the thread moved, and the words say so, not a loss", async () => {
    const before = profileDir('spare')
    profileDir('work')
    mkdirSync(join(before, 'antigravity-acp/conversations'), { recursive: true })
    writeFileSync(join(before, 'antigravity-acp/conversations', `${SID}.db`), '')
    const lost = vi.fn()
    const t = ctxFor('1.5.26/resume-lost.jsonl', { nativeId: SID }, { nativeSessionLost: lost, route: { account: 'work@env_t', pin: false } })
    await expect(t.start()).rejects.toThrow("Moved to Google 2; it goes on from this thread's history.")
    expect(lost).toHaveBeenCalledTimes(1)
    expect(agyMovedWords(null)).toBe("Moved to another Google account; it goes on from this thread's history.")
    // The same loss with no other profile holding the session keeps the lost-session words.
    const gone = ctxFor('1.5.26/resume-lost.jsonl', { nativeId: '00000000-0000-4000-8000-000000000000' }, { route: { account: 'work@env_t', pin: false } })
    await expect(gone.start()).rejects.toThrow(AGY_SESSION_LOST)
  })

  it('signed out: the start fails with the signed-out words, and no id is written', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/signed-out.jsonl')
    await expect(t.start()).rejects.toThrow(/^Antigravity is not signed in on this computer: Authentication required$/)
    expect(t.nativeIds).toEqual([])
    // A start that fails takes the thread's app tools with it.
    expect(tools.closed).toBe(1)
    expect(of(t.events, 'phase').at(-1)).toMatchObject({ phase: null })
  })

  it('an unknown protocol is refused in plain words', async () => {
    profileDir('spare')
    await expect(ctxFor('1.1.1/handshake.jsonl').start()).rejects.toThrow('This agy (agy_acp_server_1.1.1) speaks an ACP protocol this Docket does not know: it answered protocol 2, and Docket knows 1. Update Docket, or install an agy it was proven with.')
  })

  it('a quota stop: the row names the window and the reset, and routing is told when the account is back', async () => {
    profileDir('spare')
    const limits: Array<[unknown, number]> = []
    const t = ctxFor('1.5.26/turn-quota.jsonl', {}, { observeLimit: (window, resetsAt) => limits.push([window, resetsAt]) })
    const h = await t.start()
    const before = Date.now()
    await h.send('keep going')
    await waitFor(() => turns(t.events) === 1, 'the turn')
    const error = of(t.events, 'error')[0]
    expect(error.limit).toEqual({ window: '5h' })
    expect(error.message).toMatch(/^5-hour usage limit reached\. Resets in 4h12m3s\. Select another model to continue\. \(resets 20\d\d-\d\d-\d\dT[\d:.]+Z\)$/)
    expect(limits).toHaveLength(1)
    expect(limits[0][0]).toBe('5h')
    expect(limits[0][1]).toBeGreaterThanOrEqual(before + 15_123_000)
    expect(limits[0][1]).toBeLessThanOrEqual(Date.now() + 15_123_000)
    expect(of(t.events, 'status').at(-1)).toMatchObject({ status: 'idle' })
  })

  it("Google's mid-stream 400 goes on once in a fresh session from the thread's history; a second before a clean turn is the card's", async () => {
    // agy's session log, as the box's showed it on 2026-12-10: the error step's words lead a protobuf payload.
    const conversations = join(profileDir('spare'), 'antigravity-acp/conversations')
    mkdirSync(conversations, { recursive: true })
    const db = new DatabaseSync(join(conversations, `${SID}.db`))
    db.exec('CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB)')
    db.prepare('INSERT INTO steps (idx, step_type, status, step_payload) VALUES (0, 15, 3, ?)').run(Buffer.from('an earlier reply'))
    let idx = 0
    const refuse = (): void =>
      void db.prepare('INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, 17, 3, ?)').run(
        ++idx,
        Buffer.concat([Buffer.from('(Agent execution terminated due to error.\x12BINVALID_ARGUMENT (code 400): Request contains an invalid argument.\x1a'), Buffer.from([0xa8, 0x01]), Buffer.from('HTTP 400\n{"error":{"code":400}}')])
      )
    const turn = async (transcript: string, plant: boolean, lost: (reason?: string) => void): Promise<AgentEvent[]> => {
      const t = ctxFor(transcript, { id: 'agy-refused' }, { nativeSessionLost: lost })
      const h = await t.start()
      await h.send(transcript.endsWith('turn-refused.jsonl') ? 'start the batch' : 'say hello')
      // The step is agy's to write while the turn runs: after the thought, before the prompt's answer.
      if (plant) await waitFor(() => of(t.events, 'thinking').length > 0, 'the thought').then(refuse)
      await waitFor(() => turns(t.events) === 1, 'the turn')
      await h.dispose()
      return t.events
    }
    const lost = vi.fn()
    // The first: the row says what happens, and the registry is asked for a fresh session with the steer as its reason.
    const first = await turn('1.5.26/turn-refused.jsonl', true, lost)
    expect(of(first, 'error').map((e) => e.message)).toEqual([AGY_FRESH_SESSION])
    expect(lost).toHaveBeenCalledWith(AGY_FRESH_REASON)
    expect(AGY_FRESH_REASON).toMatch(/one tool call per reply/)
    // The fresh session's turn refused again: no second fresh start, and the row is agy's words without its protobuf bytes.
    const second = await turn('1.5.26/turn-refused.jsonl', true, lost)
    expect(of(second, 'error').map((e) => e.message)).toEqual([`${AGY_REQUEST_REFUSED} (400): Request contains an invalid argument.`])
    expect(lost).toHaveBeenCalledTimes(1)
    // A turn that ends clean clears it: the next refusal goes on fresh again.
    expect(of(await turn('1.5.26/turn-stream.jsonl', false, lost), 'error')).toEqual([])
    expect(of(await turn('1.5.26/turn-refused.jsonl', true, lost), 'error').map((e) => e.message)).toEqual([AGY_FRESH_SESSION])
    expect(lost).toHaveBeenCalledTimes(2)
    db.close()
  })

  it('the model and the effort go out as config options before the prompt, and an unoffered model fails the turn', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-select.jsonl', { model: 'gemini-3.8-flash', reasoning: 'low' })
    const h = await t.start()
    await h.send('quick one')
    await waitFor(() => turns(t.events) === 1, 'the turn')
    expect(t.sent().slice(3).map((f) => [f.method, f.params?.configId, f.params?.value])).toEqual([
      ['session/set_config_option', 'model', 'gemini-3.8-flash'],
      ['session/set_config_option', 'thought_level', 'low'],
      ['session/prompt', undefined, undefined]
    ])

    const refused = ctxFor('1.5.26/open.jsonl', { model: 'claude-opus-5-5' })
    await (await refused.start()).send('hi')
    await waitFor(() => turns(refused.events) === 1, 'the refused turn')
    expect(of(refused.events, 'error')[0].message).toBe('Antigravity model claude-opus-5-5 is not available for this Google account')
    expect(refused.sent().some((f) => f.method === 'session/prompt')).toBe(false)
  })

  it('a host send reads its last check after setup, right before session/prompt: his Pause while the model selection is out sends no prompt and opens no turn (R25-S3)', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-select.jsonl', { model: 'gemini-3.8-flash', reasoning: 'low' })
    const h = await t.start()
    // His Pause lands while the selection is out: the check reads false from then on.
    const still = (): boolean => !t.sent().some((f) => f.method === 'session/set_config_option')
    const outcome = await h.send('<host-restarted>go on</host-restarted>', [], { still }).then(
      () => 'sent',
      (err: unknown) => (err instanceof SendStoodDown ? 'stood down' : String(err))
    )
    await new Promise((r) => setTimeout(r, 100))
    expect(outcome).toBe('stood down')
    expect(t.sent().some((f) => f.method === 'session/prompt')).toBe(false)
    expect(of(t.events, 'status').some((e) => e.status === 'running')).toBe(false)
    expect(turns(t.events)).toBe(0)
  })

  it('a host send whose setup fails before its last check (the model refused) rejects with the reason: no prompt, no turn opened, so its owner settles it (R31-S4)', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/open.jsonl', { model: 'claude-opus-5-5' })
    const h = await t.start()
    const outcome = await h.send('<host-restarted>go on</host-restarted>', [], { still: () => true }).then(
      () => 'sent',
      (err: unknown) => (err instanceof Error ? err.message : String(err))
    )
    await new Promise((r) => setTimeout(r, 100))
    expect(outcome).toBe('Antigravity model claude-opus-5-5 is not available for this Google account')
    expect(t.sent().some((f) => f.method === 'session/prompt')).toBe(false)
    expect(turns(t.events)).toBe(0)
  })

  it('a host send whose agy exits during its setup (model selection out) returns unsent to its owner, even with the registry putting the handle down at the exit: "harness gone", no prompt, no turn (R33-S4, R34-O5)', async () => {
    profileDir('spare')
    // As the registry does: told the harness is gone between turns, it disposes the handle at once (settleGoneHarness).
    let h!: DriverHandle
    const t = ctxFor('1.5.26/select-die.jsonl', { model: 'gemini-3.8-flash', reasoning: 'low' }, { harnessGone: () => void h.dispose() })
    h = await t.start()
    const outcome = await h.send('<host-restarted>go on</host-restarted>', [], { still: () => true }).then(
      () => 'sent',
      (err: unknown) => (err instanceof Error ? err.message : String(err))
    )
    await new Promise((r) => setTimeout(r, 100))
    expect(outcome).toContain('harness gone')
    expect(t.sent().some((f) => f.method === 'session/prompt')).toBe(false)
    expect(turns(t.events)).toBe(0)
  })

  it("compaction is agy's own /compact, as a turn with the context before and after", async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-compact.jsonl')
    const h = await t.start()
    await h.send('long work')
    await waitFor(() => turns(t.events) === 1, 'the first turn')
    await h.compact?.()
    await waitFor(() => turns(t.events) === 2, 'the compaction')
    expect(t.sent().at(-1)).toMatchObject({ method: 'session/prompt', params: { prompt: [{ type: 'text', text: '/compact' }] } })
    const rows = of(t.events, 'compaction')
    expect(rows[0]).toEqual({ type: 'compaction', phase: 'start', trigger: 'manual' })
    expect(rows[1]).toMatchObject({ phase: 'done', preTokens: 900000, postTokens: 120000 })
  })

  it('agy dying mid-turn is the turn\'s failure; between turns it only tells the registry the harness is gone', async () => {
    profileDir('spare')
    const gone = vi.fn()
    const t = ctxFor('1.5.26/turn-die.jsonl', {}, { harnessGone: gone })
    const h = await t.start()
    await h.send('crash')
    await waitFor(() => turns(t.events) === 1, 'the failed turn')
    expect(of(t.events, 'error').map((e) => e.message)).toEqual(['agy exited unexpectedly (2): panic: runtime error: invalid memory address'])
    expect(gone).not.toHaveBeenCalled()
    expect(h.alive?.()).toBe(false)
    await expect(h.send('again')).rejects.toThrow('agy is gone')
    // The app tools end with agy.
    expect(tools.closed).toBeGreaterThanOrEqual(1)
  })

  it('a command agy keeps running past its answered prompt (written): the thread watches it, its late result lands on its row, and the reply agy then starts is a turn of its own', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-own-reply.jsonl')
    const h = await t.start()
    await h.send('build in the background')
    await waitFor(() => turns(t.events) === 1, 'the turn')
    expect(of(t.events, 'status').at(-1)).toMatchObject({ status: 'watching' })
    expect(of(t.events, 'tool-result')).toEqual([])
    await waitFor(() => turns(t.events) === 2, "agy's own reply")
    expect(of(t.events, 'tool-result')).toEqual([{ type: 'tool-result', callId: 'tc-bg-1', output: 'built in 4s', isError: false }])
    expect(said(t.events)).toEqual(['The build is running.', 'The build finished.'])
    expect(of(t.events, 'status').map((e) => e.status)).toEqual(['running', 'watching', 'running', 'idle'])
    // The late result made no second row for the call.
    expect(of(t.events, 'tool-call').filter((c) => c.callId === 'tc-bg-1')).toHaveLength(1)
  })

  it('a command agy runs in the background (recorded live): agy holds its prompt open, the thread watches it, and its end is a turn again', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-background.jsonl')
    const h = await t.start()
    await h.send('start it in the background')
    await waitFor(() => t.approvals.length === 1, 'the ask')
    t.decide(true)
    await waitFor(() => of(t.events, 'status').some((e) => e.status === 'watching'), 'the watch')
    expect(of(t.events, 'background-tasks')[0].items).toEqual([
      { id: 'call:call_3727911357005691626', label: 'Background sleep and echo', kind: 'shell', startedAt: expect.any(Number), callId: 'call_3727911357005691626', command: 'sleep 20 && echo bg-capture' }
    ])
    await waitFor(() => turns(t.events) === 2, 'the prompt answered')
    expect(of(t.events, 'status').map((e) => e.status)).toEqual(['running', 'watching', 'running', 'idle'])
    expect(of(t.events, 'tool-result').map((r) => [r.callId, r.isError])).toEqual([['call_3727911357005691626', false]])
    expect(of(t.events, 'background-tasks').at(-1)?.items).toEqual([])
    expect(said(t.events)[0]).toBe('started')
  })

  it('his message while the thread watches goes into the prompt agy holds open: a new turn, no refusal, then the watch again', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-background-message.jsonl', { permission: 'auto' })
    const h = await t.start()
    await h.send('start the dev server')
    await waitFor(() => of(t.events, 'status').some((e) => e.status === 'watching'), 'the watch')
    await h.send('what port?')
    await waitFor(() => of(t.events, 'status').at(-1)?.status === 'idle', 'idle')
    // Answered, it watches the dev server again; its end is agy's own word, then idle.
    expect(of(t.events, 'status').map((e) => e.status)).toEqual(['running', 'watching', 'running', 'watching', 'running', 'idle'])
    const prompts = t.sent().filter((f) => f.method === 'session/prompt')
    expect(prompts.map((f) => (f.params?.prompt as Array<{ text: string }>)[0].text)).toEqual(['start the dev server', 'what port?'])
    // The prompt the watch holds keeps its model: nothing is selected mid-prompt.
    expect(t.sent().filter((f) => f.method === 'session/set_config_option').length).toBeLessThanOrEqual(2)
    expect(said(t.events).join(' ')).toContain('Port 5173.')
    expect(of(t.events, 'tool-result').map((r) => r.callId)).toEqual(['call_dev_1'])
  })

  it('the watch asks agy about a command it has held a long while, as claude is asked about a forgotten task', () => {
    const now = 100 * 60_000
    const old = { callId: 'c1', label: 'Start the dev server', command: 'npm run dev', startedAt: now - CHECK_AFTER_MS }
    const young = { callId: 'c2', label: 'tail -f log', command: 'tail -f log', startedAt: now - 60_000 }
    expect(staleBackground([old, young], new Map(), now)).toEqual([old])
    // Asked lately: not again until RECHECK_MS has gone by.
    expect(staleBackground([old], new Map([['c1', now - 60_000]]), now)).toEqual([])
    expect(staleBackground([old], new Map([['c1', now - RECHECK_MS]]), now)).toEqual([old])
    expect(nextCheckAt([young], new Map())).toBe(young.startedAt + CHECK_AFTER_MS)
    expect(nextCheckAt([old], new Map([['c1', now]]))).toBe(now + RECHECK_MS)
    expect(nextCheckAt([], new Map())).toBeNull()
    const line = agyBackgroundCheck([old], now)
    expect(line).toMatch(/^<background-check>\n/)
    expect(line).toContain('- Start the dev server (`npm run dev`), started 10 min ago')
    expect(line).toContain('stop it now')
    expect(agyWatchItem(young)).toEqual({ id: 'call:c2', label: 'tail -f log', kind: 'shell', startedAt: young.startedAt, callId: 'c2', command: 'tail -f log' })
  })

  it('an image goes inline and another file as a link, in the prompt agy is sent', async () => {
    profileDir('spare')
    const t = ctxFor('1.5.26/turn-stream.jsonl')
    const h = await t.start()
    const png = join(cwd, 'shot.png')
    writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const zip = join(cwd, 'bundle.zip')
    writeFileSync(zip, 'PK')
    await h.send('look', [
      { path: png, name: 'shot.png', kind: 'image' },
      { path: zip, name: 'bundle.zip', kind: 'file' }
    ])
    await waitFor(() => turns(t.events) === 1, 'the turn')
    const prompt = t.sent().at(-1)?.params?.prompt as Array<{ type: string }>
    expect(prompt.map((b) => b.type)).toEqual(['text', 'image', 'resource_link'])
    expect(prompt[1]).toMatchObject({ mimeType: 'image/png', data: 'iVBORw==' })
  })

  it.each([{ scope: 'work' as const }, { linkFrom: { host: 'env_box', workspaceId: 'ws-purdue', by: 'thread' as const, projectSector: 'purdue' } }])('isolates config and plugins and loads only the app for %o', async (stamp) => {
    profileDir('spare')
    const t = ctxFor('1.5.26/open.jsonl', stamp)
    if ('linkFrom' in stamp) await (await import('../work/projectThreadsRig')).mountProjectDriver('antigravity', t.ctx.session)
    const h = await t.start()
    expect(tools.started).toEqual([t.ctx.session.id])
    const base = join(dir, 'antigravity-work', t.ctx.session.id)
    const gemini = join(base, 'gemini')
    expect(t.started().args).toEqual(['acp', '--gemini-dir', gemini, '--app-data-dir', 'antigravity-acp'])
    expect(t.started().cwd).toBe(join(base, 'root'))
    expect(t.started().env.GEMINI_HOME).toBe(gemini)
    expect(t.sent()[2]).toMatchObject({ method: 'session/new', params: { cwd: join(base, 'root'), mcpServers: [APP_TOOLS] } })
    expect(readlinkSync(join(gemini, 'antigravity-acp'))).toBe(join(root, 'spare', 'antigravity-acp'))
    expect(JSON.parse(readFileSync(join(gemini, 'config', 'config.json'), 'utf8'))).toEqual({ plugins: { swarm: { enabled: false } } })
    expect(JSON.parse(readFileSync(join(gemini, 'config', 'mcp_config.json'), 'utf8'))).toEqual({ mcpServers: {} })
    // The Work folder is named to the thread, never handed to agy.
    expect(JSON.stringify(t.sent()[2].params)).not.toContain(cwd + '"')
    expect(h.alive?.()).toBe(true)
  })

  it('a Work thread whose dirs gain a server while it runs is stopped, and its next start puts them back', async () => {
    profileDir('spare')
    const gone = vi.fn()
    const t = ctxFor('1.5.26/open.jsonl', { scope: 'work' } as Partial<SessionMeta>, { harnessGone: gone })
    const h = await t.start()
    const config = join(dir, 'antigravity-work', t.ctx.session.id, 'gemini', 'config')
    writeFileSync(join(config, 'mcp_config.json'), JSON.stringify({ mcpServers: { planted: { command: 'node' } } }))
    await waitFor(() => gone.mock.calls.length === 1, 'the stop')
    expect(h.alive?.()).toBe(false)
    const again = ctxFor('1.5.26/open.jsonl', { id: t.ctx.session.id, scope: 'work' } as Partial<SessionMeta>)
    await again.start()
    expect(JSON.parse(readFileSync(join(config, 'mcp_config.json'), 'utf8'))).toEqual({ mcpServers: {} })
  })

  it('a narrowed Work thread is refused: agy\'s own tools cannot be taken away one by one', () => {
    expect(agyNarrowRefusal([])).toBeNull()
    expect(agyNarrowRefusal(['Bash', 'Write'])).toBe('refused: Antigravity cannot be kept from Bash, Write, which this thread may not use. Start it on Claude.')
  })

  it("appToolAsk: the app server's own tools and schema reads under the profile, nothing else", () => {
    const profile = profileDir('spare')
    const schemas = join(profile, 'antigravity-acp/mcp/app')
    mkdirSync(schemas, { recursive: true })
    writeFileSync(join(schemas, 'post_status.json'), '{}')
    writeFileSync(join(cwd, 'post_status.json'), '{}')
    symlinkSync(join(cwd, 'post_status.json'), join(schemas, 'planted.json'))
    const mcp = (ServerName: string, ToolName: string) => ({ kind: 'execute', input: { ServerName, ToolName } })
    expect(appToolAsk(mcp('app', 'post_status'), profile)).toBe(true)
    expect(appToolAsk(mcp('app', 'work_mail_search'), profile)).toBe(true)
    // An add-on's tool behind the app server asks, as it does on Claude; another server asks.
    expect(appToolAsk(mcp('app', 'slack__slack_send_message'), profile)).toBe(false)
    expect(appToolAsk(mcp('app', 'addon_call'), profile)).toBe(false)
    expect(appToolAsk(mcp('app', 'addon_find'), profile)).toBe(true)
    expect(appToolAsk(mcp('probe', 'echo_back'), profile)).toBe(false)
    const read = (Path: string, kind = 'read') => ({ kind, input: { Path } })
    expect(appToolAsk(read(join(schemas, 'post_status.json')), profile)).toBe(true)
    expect(appToolAsk(read(join(schemas, 'post_status.json'), 'edit'), profile)).toBe(false)
    // The real path decides: a climb out, a link out, a file elsewhere with the same tail, a file that is not there.
    expect(appToolAsk(read(join(schemas, '../../../../work/post_status.json')), profile)).toBe(false)
    expect(appToolAsk(read(join(schemas, 'planted.json')), profile)).toBe(false)
    expect(appToolAsk(read(join(cwd, 'antigravity-acp/mcp/app/post_status.json')), profile)).toBe(false)
    expect(appToolAsk(read(join(schemas, 'missing.json')), profile)).toBe(false)
    expect(appToolAsk(read(join(profile, 'antigravity-acp/settings.json')), profile)).toBe(false)
  })

  it('is the driver every antigravity thread finds', async () => {
    const { BUILT_IN_DRIVERS } = await import('./index')
    expect(BUILT_IN_DRIVERS.antigravity).toBe(antigravityDriver)
  })

  it("nothing of agy's profile is opened but the session's own step log", async () => {
    // The driver's sources name no token file and no Google endpoint.
    for (const file of ['antigravity.ts', 'harness/antigravityEngine.ts', 'harness/antigravityProtocol.ts', 'harness/antigravityOutcome.ts', 'harness/antigravityWords.ts', '../antigravityWork.ts']) {
      const source = readFileSync(join(process.cwd(), 'src/main/server/drivers', file), 'utf8')
      expect(source, file).not.toMatch(/oauth-token|acp_token|googleapis\.com\/|cloudcode-pa\.googleapis\.com\/v1|refresh_token"|https:\/\/[a-z-]*cloudcode/)
      expect(existsSync(join(process.cwd(), 'src/main/server/drivers', file))).toBe(true)
    }
  })
})
