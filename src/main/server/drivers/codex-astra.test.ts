import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { CATALOG, setInstalledCodexVersion } from '@shared/catalog'
import { clockWords } from '@shared/etaWords'
import { setCodexOwnAccount } from './codexTiers'
import type { DriverCtx } from './types'

/**
 * The Codex driver against what 0.177.1 sends (GPT-6.3 Astra, slice B of the audit in
 * .temp-code/reports/ktIzHyZId5Sc.md): turns Codex starts by itself, the model's sleep, effort and speed per turn,
 * sound and picture inputs, typed stops, the usage buckets, every item shape, and the one real 6.3 turn on file
 * (fixtures/codex/turn-astra-low-0177.jsonl, refused at the weekly limit), replayed through a fake app-server.
 */

type Frame = { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown }
type Script = (proc: FakeProc, frame: Frame) => void

class FakeProc extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  stdin: Writable
  pid = 4242
  constructor(script: Script) {
    super()
    this.stdin = new Writable({
      write: (chunk, _enc, cb) => {
        for (const line of String(chunk).split('\n')) if (line) script(this, JSON.parse(line))
        cb()
      }
    })
  }
  reply(id: number, result: unknown): void {
    this.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n')
  }
  kill(): void {}
}

const scripts: Script[] = []
const spawned: FakeProc[] = []

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawn: () => {
    const script = scripts.shift()
    if (!script) throw new Error('no script for this spawn')
    const proc = new FakeProc(script)
    spawned.push(proc)
    return proc
  }
}))
vi.mock('./binaries', () => ({ resolveBinary: async () => '/fake/codex', harnessEnv: async () => ({}) }))
vi.mock('../endpoint', () => ({ routedEndpointFor: async () => ({ url: null, account: 'acct-spawn' }) }))
vi.mock('../apptools', () => ({ bridgeMcpConfig: vi.fn(() => null) }))
const observed = vi.fn<(snapshot: unknown, account: string | null) => void>()
vi.mock('../gatewayObserve', () => ({ observeCodexSnapshot: (s: unknown, a: string | null) => observed(s, a) }))
vi.mock('../batch', () => ({ masterEditRefusal: () => null }))
const driverNotes = vi.fn<(body: string) => void>()
vi.mock('../stalls', async (importOriginal) => ({ ...(await importOriginal<typeof import('../stalls')>()), recordDriverNote: (body: string) => driverNotes(body) }))

const { codexDriver, codexWarm, bootOptions, codexEffort, codexInputs, codexErrorOf, codexBuckets, ownReadIsOf, modelInputsOf, listedContextWindow, webSearchInput, CODEX_MAPPED_ITEMS } = await import('./codex')

const base = {
  id: 'sess-1',
  cwd: '/repo',
  model: 'gpt-6-astra',
  provider: 'codex',
  permission: 'auto',
  reasoning: 'medium',
  fast: false,
  ultrafast: false,
  nativeId: null,
  goal: null
} as unknown as SessionMeta

let events: AgentEvent[]
let requests: Frame[]

/** A healthy app-server that records every request; `answer` may answer a method itself (true when it did). */
const app = (answer?: (proc: FakeProc, frame: Frame) => boolean): Script => (proc, frame) => {
  requests.push(frame)
  if (frame.id === undefined) return
  if (answer?.(proc, frame)) return
  if (frame.method === 'thread/start') proc.reply(frame.id, { thread: { id: 't1' } })
  else if (frame.method === 'model/list') proc.reply(frame.id, { data: [{ model: base.model, inputModalities: ['text', 'image'] }] })
  else proc.reply(frame.id, {})
}

async function boot(script: Script, over: Partial<DriverCtx> = {}, session: SessionMeta = base) {
  vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
  scripts.push(script)
  const handle = await codexDriver.start({ session, emit: (e) => events.push(e), setNativeId: () => {}, requestApproval: async () => true, ...over })
  const notify = (method: string, params: Record<string, unknown>): void => {
    spawned.at(-1)!.stdout.write(JSON.stringify({ jsonrpc: '2.0', method, params: { threadId: 't1', ...params } }) + '\n')
  }
  // Release the first-turn MCP gate: no server is starting.
  notify('mcpServer/startupStatus/updated', { name: 'x', status: 'ready' })
  await settle(550)
  return { handle, notify }
}
const settle = (ms = 0) => new Promise((r) => setTimeout(r, ms))
const of = <T extends AgentEvent['type']>(type: T) => events.filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type)
const turnStarts = () => requests.filter((r) => r.method === 'turn/start')

beforeEach(() => {
  events = []
  requests = []
  spawned.length = 0
  scripts.length = 0
  bootOptions.backoffMs = [0, 0]
  driverNotes.mockReset()
  observed.mockReset()
})

afterEach(() => {
  codexWarm.retire()
  for (const proc of spawned) proc.emit('exit', 0)
  vi.unstubAllEnvs()
  bootOptions.backoffMs = [1500, 4000]
})

describe('a turn Codex starts by itself (G1)', () => {
  it('says running, so the sweep never takes it for idle, and settles idle at its end', async () => {
    const { handle, notify } = await boot(app())
    notify('turn/started', { turn: { id: 'self-1' } })
    notify('turn/completed', { turn: { id: 'self-1', status: 'completed', error: null } })
    await settle(10)
    expect(of('status').map((e) => e.status)).toEqual(['running', 'idle'])
    expect(handle.quiet?.()).toBe(true)
    await handle.dispose()
  })

  it('a turn the app started is not said twice', async () => {
    const { handle, notify } = await boot(app())
    await handle.send('hello')
    notify('turn/started', { turn: { id: 'mine' } })
    await settle(10)
    expect(of('status').map((e) => e.status)).toEqual(['running'])
    await handle.dispose()
  })

  it('after his Stop, a turn that starts by itself is interrupted at once and its end is no turn of the thread', async () => {
    const { handle, notify } = await boot(app())
    handle.interrupt()
    events.length = 0
    notify('turn/started', { turn: { id: 'stray' } })
    await settle(10)
    expect(requests.filter((r) => r.method === 'turn/interrupt').map((r) => r.params?.turnId)).toEqual(['stray'])
    notify('turn/completed', { turn: { id: 'stray', status: 'interrupted', error: null } })
    await settle(10)
    expect(events).toEqual([])
    // His next word lets Codex go on by itself again.
    await handle.send('go on')
    notify('turn/started', { turn: { id: 'mine' } })
    notify('turn/completed', { turn: { id: 'mine', status: 'completed', error: null } })
    notify('turn/started', { turn: { id: 'self-2' } })
    await settle(10)
    expect(of('status').map((e) => e.status)).toEqual(['running', 'idle', 'running'])
    await handle.dispose()
  })

  it("a compaction's turn is the app's own", async () => {
    const { handle, notify } = await boot(app())
    await handle.compact?.()
    notify('turn/started', { turn: { id: 'compact' } })
    await settle(10)
    expect(of('status').map((e) => e.status)).toEqual(['running'])
    await handle.dispose()
  })
})

describe("the model's own sleep (G6)", () => {
  it('is the sleeping phase with its length, cleared when it ends; no row', async () => {
    const { handle, notify } = await boot(app())
    notify('item/started', { item: { type: 'sleep', id: 's1', durationMs: 1_800_000 } })
    notify('item/completed', { item: { type: 'sleep', id: 's1', durationMs: 1_800_000 } })
    await settle(10)
    expect(of('phase')).toEqual([
      { type: 'phase', phase: 'sleeping', sleepMs: 1_800_000 },
      { type: 'phase', phase: null }
    ])
    expect(driverNotes).not.toHaveBeenCalled()
    await handle.dispose()
  })
})

describe('effort and speed ride each turn (G13)', () => {
  it('reads the row at each turn/start: a new effort goes, the tier only when it moved', async () => {
    const row = { ...base }
    const astra = CATALOG.codex.models.find((m) => m.id === 'gpt-6-astra')!
    const tiers = astra.speedTiers
    astra.speedTiers = ['priority']
    try {
      const { handle, notify } = await boot(app(), { meta: () => row })
      const end = (id: string) => {
        notify('turn/started', { turn: { id } })
        notify('turn/completed', { turn: { id, status: 'completed', error: null } })
      }
      await handle.send('one')
      end('a')
      Object.assign(row, { reasoning: 'high', fast: true })
      await handle.send('two')
      end('b')
      await handle.send('three')
      end('c')
      Object.assign(row, { fast: false })
      await handle.send('four')
      await settle(10)
      const sent = turnStarts().map((r) => ({ effort: r.params?.effort, ...('serviceTier' in (r.params ?? {}) ? { serviceTier: r.params?.serviceTier } : {}) }))
      expect(sent).toEqual([{ effort: 'medium' }, { effort: 'high', serviceTier: 'priority' }, { effort: 'high' }, { effort: 'high', serviceTier: null }])
      // One process throughout.
      expect(spawned).toHaveLength(1)
      expect(handle.pid?.()).toBe(4242)
      await handle.dispose()
    } finally {
      astra.speedTiers = tiers
    }
  })

  it('persistent goes only to a model that lists it; on any other the turn goes at that model\'s default', async () => {
    // The pure rule: the one model with the rung, every other, and a model the catalog does not know.
    expect(codexEffort({ provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'persistent' })).toBe('persistent')
    expect(codexEffort({ provider: 'codex', model: 'gpt-6.2-sol', reasoning: 'persistent' })).toBe('medium')
    expect(codexEffort({ provider: 'codex', model: 'gpt-5.5', reasoning: 'persistent' })).toBe(CATALOG.codex.models.find((m) => m.id === 'gpt-5.5')!.defaultReasoning)
    expect(codexEffort({ provider: 'codex', model: 'gpt-next', reasoning: 'persistent' })).toBe('medium')
    for (const m of CATALOG.codex.models.filter((m) => m.id !== 'gpt-6.3-astra')) expect(codexEffort({ provider: 'codex', model: m.id, reasoning: 'persistent' })).not.toBe('persistent')
    // A step is sent as it is said, as before.
    expect(codexEffort({ provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'ultra' })).toBe('ultra')
    expect(codexEffort({ provider: 'codex', model: 'gpt-6-astra', reasoning: 'minimal' })).toBe('minimal')

    // On the wire: a 6.3 thread's turn/start carries it, picked mid-thread with no new process, and dropped again.
    const row = { ...base, model: 'gpt-6.3-astra' } as SessionMeta
    const { handle, notify } = await boot(app(), { meta: () => row }, row)
    const end = (id: string) => {
      notify('turn/started', { turn: { id } })
      notify('turn/completed', { turn: { id, status: 'completed', error: null } })
    }
    await handle.send('one')
    end('a')
    Object.assign(row, { reasoning: 'persistent' })
    await handle.send('watch the deploy until it is green')
    end('b')
    Object.assign(row, { reasoning: 'high' })
    await handle.send('three')
    await settle(10)
    expect(turnStarts().map((r) => r.params?.effort)).toEqual(['medium', 'persistent', 'high'])
    expect(spawned).toHaveLength(1)
    await handle.dispose()
  })

  it('a thread on a model without the rung never sends it, whatever its row says', async () => {
    const row = { ...base, model: 'gpt-6.2-sol', reasoning: 'persistent' } as SessionMeta
    const { handle } = await boot(app(), { meta: () => row }, row)
    await handle.send('one')
    await settle(10)
    expect(turnStarts().map((r) => r.params?.effort)).toEqual(['medium'])
    await handle.dispose()
  })

  it('the driver says so to the registry', () => {
    expect(codexDriver.liveTune).toBe(true)
  })
})

describe('sounds and pictures as input (G4, G5)', () => {
  const att = (path: string, kind: 'image' | 'file' | 'audio', mime?: string) => ({ path, name: path.split('/').pop()!, kind, ...(mime ? { mime } : {}) })

  it('a picture the model reads goes as localImage; svg, heic and the rest as paths', () => {
    const { native, paths } = codexInputs([att('/a.png', 'image', 'image/png'), att('/b.svg', 'image', 'image/svg+xml'), att('/c.heic', 'image', 'image/heic'), att('/d.webp', 'image')], ['text', 'image'])
    expect(native).toEqual([{ type: 'localImage', path: '/a.png' }, { type: 'localImage', path: '/d.webp' }])
    expect(paths).toEqual(['/b.svg', '/c.heic'])
  })

  it('a sound goes as localAudio only to a model that lists audio, and only in a format Codex takes', () => {
    const sounds = [att('/v.m4a', 'audio', 'audio/mp4'), att('/w.wav', 'file', 'audio/wav'), att('/x.aac', 'audio', 'audio/aac')]
    expect(codexInputs(sounds, ['text', 'image', 'audio'])).toEqual({ native: [{ type: 'localAudio', path: '/v.m4a' }, { type: 'localAudio', path: '/w.wav' }], paths: ['/x.aac'] })
    expect(codexInputs(sounds, ['text', 'image'])).toEqual({ native: [], paths: ['/v.m4a', '/w.wav', '/x.aac'] })
    expect(codexInputs(sounds, null).native).toEqual([])
  })

  it("model/list's row names what the model takes (the 0.177.1 answer)", () => {
    const listed = { data: [{ model: 'gpt-6.3-astra', inputModalities: ['text', 'image', 'audio'] }, { model: 'gpt-6.2-sol', inputModalities: ['text', 'image'] }] }
    expect(modelInputsOf(listed, 'gpt-6.3-astra')).toEqual(['text', 'image', 'audio'])
    expect(modelInputsOf(listed, 'gpt-6.2-sol')).toEqual(['text', 'image'])
    expect(modelInputsOf(listed, 'gpt-9')).toBeNull()
  })

  it('a send to a model that lists audio carries the sound; one that does not, its path line', async () => {
    const audio = (model: string, inputs: string[]) =>
      app((proc, frame) => {
        if (frame.method !== 'model/list') return false
        proc.reply(frame.id!, { data: [{ model, inputModalities: inputs }] })
        return true
      })
    const sound = [{ path: '/tmp/memo.m4a', name: 'memo.m4a', kind: 'audio' as const, mime: 'audio/mp4' }]
    const astra = { ...base, model: 'gpt-6.3-astra' } as SessionMeta
    const first = await boot(audio('gpt-6.3-astra', ['text', 'image', 'audio']), {}, astra)
    await first.handle.send('what is said here?', sound)
    expect(turnStarts()[0].params?.input).toEqual([{ type: 'text', text: 'what is said here?' }, { type: 'localAudio', path: '/tmp/memo.m4a' }])
    await first.handle.dispose()
    requests.length = 0
    const sol = { ...base, model: 'gpt-6.2-sol' } as SessionMeta
    const second = await boot(audio('gpt-6.2-sol', ['text', 'image']), {}, sol)
    await second.handle.send('what is said here?', sound)
    expect(turnStarts()[0].params?.input).toEqual([{ type: 'text', text: 'what is said here?\n\nAttached file: /tmp/memo.m4a' }])
    await second.handle.dispose()
  })
})

describe('the fallback window note (gap 15)', () => {
  const tokens = (window: number) => ({ tokenUsage: { last: { totalTokens: 9_000 }, total: {}, modelContextWindow: window } })

  it('a listed 272k model that reports 258,400 is on its own metadata: no note', async () => {
    const home = mkdtempSync(join(tmpdir(), 'codex-home-'))
    writeFileSync(join(home, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-6-astra', context_window: 272_000, effective_context_window_percent: 95 }] }))
    vi.stubEnv('CODEX_HOME', home)
    expect(listedContextWindow(home, 'gpt-6-astra')).toBe(258_400)
    const { handle, notify } = await boot(app())
    await handle.send('hello')
    notify('thread/tokenUsage/updated', tokens(258_400))
    await settle(10)
    expect(driverNotes).not.toHaveBeenCalled()
    await handle.dispose()
  })

  it('a model whose listing says another window still gets the note', async () => {
    const home = mkdtempSync(join(tmpdir(), 'codex-home-'))
    writeFileSync(join(home, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-6-astra', context_window: 500_000 }] }))
    vi.stubEnv('CODEX_HOME', home)
    const { handle, notify } = await boot(app())
    await handle.send('hello')
    notify('thread/tokenUsage/updated', tokens(258_400))
    await settle(10)
    expect(driverNotes.mock.calls.map((c) => c[0])).toEqual(['[codex] sess-1: first turn on fallback model metadata (window 258400)'])
    await handle.dispose()
  })
})

describe('a stop by its typed reason (gap 16)', () => {
  const week = { limitId: 'codex', primary: { usedPercent: 100, windowDurationMins: 10_080, resetsAt: 1_797_307_464 } }
  const buckets = (...list: Record<string, unknown>[]) => new Map(list.map((b) => [String(b.limitId ?? 'codex'), b]))
  const text = "You've hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 14th, 2026 11:04 PM."

  it('usageLimitExceeded on a spent 10,080-minute window is the week, with its reset', () => {
    expect(codexErrorOf({ message: text, codexErrorInfo: 'usageLimitExceeded' }, buckets(week), 'gpt-6.3-astra')).toEqual({ message: text, limit: { window: 'weekly', resetsAt: 1_797_307_464_000 } })
  })

  it('a spent 300-minute window is the five hours', () => {
    const fiveH = { limitId: 'codex', primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1_797_000_000 }, secondary: { usedPercent: 40, windowDurationMins: 10_080 } }
    expect(codexErrorOf({ message: text, codexErrorInfo: 'usageLimitExceeded' }, buckets(fiveH), 'gpt-6.3-astra').limit).toEqual({ window: '5h', resetsAt: 1_797_000_000_000 })
  })

  it("the model's own spent bucket names the model", () => {
    const own = { limitId: 'gpt_6_3_astra', limitName: 'GPT-6.3 Astra', normalModelSlug: 'gpt-6.3-astra', primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1_797_000_000 } }
    expect(codexErrorOf({ message: text, codexErrorInfo: 'usageLimitExceeded' }, buckets(own, { limitId: 'codex', primary: { usedPercent: 3, windowDurationMins: 10_080 } }), 'gpt-6.3-astra').limit).toEqual({ window: { model: 'GPT-6.3 Astra' }, resetsAt: 1_797_000_000_000 })
  })

  it('with no spent window known, the text decides as before', () => {
    expect(codexErrorOf({ message: "You've hit your usage limit.", codexErrorInfo: 'usageLimitExceeded' }, buckets(), 'gpt-6.3-astra').limit?.window).toBeDefined()
    expect(codexErrorOf({ message: 'something broke' }, buckets(week), 'gpt-6.3-astra')).toEqual({ message: 'something broke' })
  })

  it('the new kinds read in plain words', () => {
    expect(codexErrorOf({ message: 'x', codexErrorInfo: 'apiKeySpendLimitExceeded' }, buckets(), 'm')).toEqual({ message: 'The API key reached its spend limit.', limit: { window: 'credits' } })
    expect(codexErrorOf({ message: 'x', codexErrorInfo: 'projectSpendLimitExceeded' }, buckets(), 'm').message).toBe('The OpenAI project reached its spend limit.')
    expect(codexErrorOf({ message: 'x', codexErrorInfo: 'organizationSpendLimitExceeded' }, buckets(), 'm').message).toBe('The OpenAI organization reached its spend limit.')
    expect(codexErrorOf({ message: 'x', codexErrorInfo: 'bioPolicy' }, buckets(), 'm')).toEqual({ message: 'OpenAI stopped this turn under its biology safety policy.' })
  })
})

describe('usage snapshots (gap 18, limitId)', () => {
  it("a read's buckets go one at a time with their limitId, the account's own last", () => {
    const read = { rateLimits: { limitId: 'codex' }, rateLimitsByLimitId: { codex: { limitId: 'codex', primary: null }, premium: { limitId: 'premium', primary: null }, other: { primary: null } } }
    expect(codexBuckets(read).map((b) => b.limitId)).toEqual(['premium', 'other', 'codex'])
    expect(codexBuckets({ rateLimits: { limitId: 'premium' } }).map((b) => b.limitId)).toEqual(['premium'])
    expect(codexBuckets({ rateLimits: { limitId: null } })).toHaveLength(1)
  })

  it("each is filed under the account that answered the thread's newest request", async () => {
    let routed = 'acct-spawn'
    const { handle, notify } = await boot(app(), { accountOf: () => routed })
    routed = 'acct-failover'
    notify('account/rateLimits/updated', { rateLimits: { limitId: 'codex', primary: { usedPercent: 50, windowDurationMins: 300 } } })
    await settle(10)
    expect(observed.mock.calls.at(-1)).toEqual([{ rateLimits: { limitId: 'codex', primary: { usedPercent: 50, windowDurationMins: 300 } } }, 'acct-failover'])
    await handle.dispose()
  })
})

describe('the transcript of 0.177.1 (G7-G11, G14)', () => {
  it('a generated picture is a tool row whose result is the saved file', async () => {
    const { handle, notify } = await boot(app())
    const item = { type: 'imageGeneration', id: 'g1', status: 'completed', revisedPrompt: 'a red square', failure: null, savedPath: '/out/a.png', generationId: null, result: '' }
    notify('item/started', { item: { ...item, status: 'inProgress', savedPath: undefined, revisedPrompt: null } })
    notify('item/completed', { item })
    await settle(10)
    expect(of('tool-call').at(-1)).toEqual({ type: 'tool-call', callId: 'g1', name: 'image_generation', input: { prompt: 'a red square', path: '/out/a.png' } })
    expect(of('tool-result')).toEqual([{ type: 'tool-result', callId: 'g1', output: '/out/a.png', isError: false }])
    await handle.dispose()
  })

  it('a reroute is a notice row naming the model', async () => {
    const { handle, notify } = await boot(app())
    notify('model/rerouted', { turnId: 'a', fromModel: 'gpt-6.3-astra', toModel: 'gpt-6.2-sol', reason: 'highRiskCyberActivity' })
    await settle(10)
    expect(of('notice')).toEqual([{ type: 'notice', kind: 'harness', message: 'Moved to gpt-6.2-sol' }])
    await handle.dispose()
  })

  it('warnings are driver notes, each text once, no row', async () => {
    const { handle, notify } = await boot(app())
    for (let i = 0; i < 2; i++) notify('warning', { message: 'Under-development features enabled' })
    notify('deprecationNotice', { summary: 'old flag', details: null })
    await settle(10)
    expect(driverNotes.mock.calls.map((c) => c[0])).toEqual(['[codex] sess-1: warning: Under-development features enabled', '[codex] sess-1: deprecationNotice: old flag'])
    expect(events).toEqual([])
    await handle.dispose()
  })

  it('reasoning streams its summary alone, a blank line between parts, and the final matches it', async () => {
    const { handle, notify } = await boot(app())
    notify('item/started', { item: { type: 'reasoning', id: 'r1', summary: [], content: [] } })
    notify('item/reasoning/textDelta', { itemId: 'r1', delta: 'raw' })
    notify('item/reasoning/summaryPartAdded', { itemId: 'r1', summaryIndex: 0 })
    notify('item/reasoning/summaryTextDelta', { itemId: 'r1', delta: 'Reading' })
    notify('item/reasoning/summaryPartAdded', { itemId: 'r1', summaryIndex: 1 })
    notify('item/reasoning/summaryTextDelta', { itemId: 'r1', delta: 'Planning' })
    notify('item/completed', { item: { type: 'reasoning', id: 'r1', summary: ['Reading', 'Planning'], content: ['raw'] } })
    await settle(10)
    const thinking = of('thinking')
    const streamed = thinking.filter((e) => e.delta).map((e) => e.text).join('')
    expect(streamed).toBe('Reading\n\nPlanning')
    expect(thinking.at(-1)).toMatchObject({ delta: false, text: streamed })
    await handle.dispose()
  })

  it("web steps say what they did: a search's query, an opened page, a find in it", () => {
    expect(webSearchInput({ query: 'q', action: { type: 'search', query: 'codex', queries: null } })).toEqual({ query: 'codex' })
    expect(webSearchInput({ query: '', action: { type: 'openPage', url: 'https://a.dev/x' } })).toEqual({ url: 'https://a.dev/x' })
    expect(webSearchInput({ query: '', action: { type: 'findInPage', url: 'https://a.dev/x', pattern: 'sleep' } })).toEqual({ url: 'https://a.dev/x', pattern: 'sleep' })
    expect(webSearchInput({ query: 'old', action: null })).toEqual({ query: 'old' })
  })

  it('a goal held short of done is said once as it gets there', async () => {
    const { handle, notify } = await boot(app())
    const goal = (status: string) => notify('thread/goal/updated', { goal: { objective: 'ship it', status } })
    goal('active')
    goal('blocked')
    goal('blocked')
    goal('active')
    goal('budgetLimited')
    await settle(10)
    expect(of('goal')).toEqual([
      { type: 'goal', phase: 'set', condition: 'ship it' },
      { type: 'goal', phase: 'updated', condition: 'ship it', held: 'blocked' },
      { type: 'goal', phase: 'updated', condition: 'ship it', held: 'budgetLimited' }
    ])
    await handle.dispose()
  })

  it('an item type the driver does not draw is a driver note, once per type', async () => {
    const { handle, notify } = await boot(app())
    for (let i = 0; i < 2; i++) notify('item/completed', { item: { type: 'dynamicToolCall', id: `d${i}`, tool: 'send_message_to_user_async' } })
    // A delivery the live turn did not show (`async` is drawn as a row: the persistent replay below).
    notify('item/completed', { item: { type: 'agentMessage', id: 'm1', text: 'Still on it', delivery: 'queued', questions: null } })
    await settle(10)
    expect(driverNotes.mock.calls.map((c) => c[0])).toEqual(['[codex] sess-1: unmapped item dynamicToolCall', '[codex] sess-1: unmapped agentMessage delivery=queued questions=0'])
    await handle.dispose()
  })
})

describe('background exec sessions (gap 24)', () => {
  it('a command left running holds the harness until a later call ends it; a dispose under it says so', async () => {
    const { handle, notify } = await boot(app())
    const cmd = (id: string, exitCode: number | null) => ({ type: 'commandExecution', id, command: 'npm run dev', cwd: '/repo', processId: 'p-7', source: 'agent', status: 'completed', aggregatedOutput: '', exitCode })
    notify('item/completed', { item: cmd('c1', null) })
    await settle(10)
    expect(handle.holdsHarness?.()).toBe(true)
    expect(handle.quiet?.()).toBe(false)
    notify('item/completed', { item: cmd('c2', 0) })
    await settle(10)
    expect(handle.holdsHarness?.()).toBe(false)
    notify('item/completed', { item: cmd('c3', null) })
    await settle(10)
    await handle.dispose()
    expect(of('notice')).toEqual([{ type: 'notice', kind: 'harness', message: 'Background command stopped' }])
  })
})

describe('every 0.177.1 item shape (G15)', () => {
  const shapes = JSON.parse(readFileSync(join(__dirname, 'fixtures/codex/items-0177.json'), 'utf8')) as { types: string[]; items: Record<string, unknown>[] }

  it('the fixture has one sample of each variant', () => {
    expect(shapes.items.map((i) => i.type)).toEqual(shapes.types)
  })

  it('maps each as it starts and completes; the ones it does not draw are written down', async () => {
    const { handle, notify } = await boot(app())
    const out: Record<string, AgentEvent[]> = {}
    for (const item of shapes.items) {
      events.length = 0
      notify('item/started', { item })
      notify('item/completed', { item })
      await settle(5)
      out[String(item.type)] = [...events]
    }
    expect(out).toMatchSnapshot()
    expect(driverNotes.mock.calls.map((c) => c[0].replace('[codex] sess-1: unmapped item ', '')).sort()).toEqual(shapes.types.filter((t) => !CODEX_MAPPED_ITEMS.has(t)).sort())
    await handle.dispose()
  })
})

describe('the one real 6.3 turn (fixtures/codex/turn-astra-low-0177.jsonl)', () => {
  it('replayed through the driver: a weekly stop that lifts Mon 10:04 PM Central, and no fallback note', async () => {
    const frames = readFileSync(join(__dirname, 'fixtures/codex/turn-astra-low-0177.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { dir: 'in' | 'out'; msg: Frame & { method?: string } })
    const answers = new Map<string, unknown>()
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i]
      if (f.dir !== 'out' || f.msg.id === undefined || !f.msg.method) continue
      const reply = frames.slice(i + 1).find((g) => g.dir === 'in' && g.msg.id === f.msg.id)
      if (reply && !answers.has(f.msg.method)) answers.set(f.msg.method, reply.msg.result)
    }
    const notices = frames.filter((f) => f.dir === 'in' && f.msg.method && f.msg.id === undefined).map((f) => f.msg)
    const astra = { ...base, model: 'gpt-6.3-astra', reasoning: 'low' } as SessionMeta
    // model/list as 0.177.1 answers it (fixtures/modellist-0177.jsonl's 6.3 row); everything else as recorded.
    const script = app((proc, frame) => {
      if (frame.method === 'model/list') proc.reply(frame.id!, { data: [{ model: 'gpt-6.3-astra', inputModalities: ['text', 'image', 'audio'] }] })
      else if (answers.has(frame.method!)) proc.reply(frame.id!, answers.get(frame.method!))
      else return false
      return true
    })
    // The recording's computer was signed in to Codex as the account the thread spent from: its boot read is that account's.
    setCodexOwnAccount('acct-spawn')
    const { handle } = await boot(script, {}, astra)
    await handle.send('Reply with the single word ok.')
    expect(turnStarts()[0].params).toMatchObject({ effort: 'low', input: [{ type: 'text', text: 'Reply with the single word ok.' }] })
    for (const msg of notices) spawned[0].stdout.write(JSON.stringify(msg) + '\n')
    await settle(20)
    const errors = of('error')
    expect(errors.length).toBeGreaterThan(0)
    for (const e of errors) expect(e.limit).toEqual({ window: 'weekly', resetsAt: 1_797_307_464_000 })
    const at = errors[0].limit!.resetsAt!
    // The refusal came at 2026-12-11 3:46 PM Central; the week lifts Monday.
    expect(clockWords(at, 1_797_020_788_000, 'America/Chicago')).toBe('Mon 10:04 PM')
    setCodexOwnAccount(null)
    expect(driverNotes.mock.calls.some((c) => c[0].includes('fallback'))).toBe(false)
    expect(of('turn-complete')).toHaveLength(1)
    expect(of('status').map((e) => e.status)).toEqual(['running', 'idle'])
    await handle.dispose()
  })
})

describe('the one real persistent turn (fixtures/codex/turn-astra-persistent-0177.jsonl)', () => {
  // Recorded 2026-12-11 on codex 0.177.1 behind the gateway (scripts/e2e-codex-cli-gateway.ts gpt-6.3-astra:persistent):
  // the model said what it would do, slept its 90 s, sent AWAKE while it worked, and ended with DONE. One turn.
  const frames = readFileSync(join(__dirname, 'fixtures/codex/turn-astra-persistent-0177.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { dir: 'in' | 'out'; msg: Frame & { method?: string } })

  it('the recording is one turn at effort persistent with one sleep, and names no account', () => {
    const start = frames.find((f) => f.dir === 'out' && f.msg.method === 'turn/start')!
    expect(start.msg.params).toMatchObject({ effort: 'persistent' })
    const notes = frames.filter((f) => f.dir === 'in').map((f) => f.msg)
    expect(notes.filter((m) => m.method === 'turn/started')).toHaveLength(1)
    expect(notes.filter((m) => m.method === 'turn/completed')).toHaveLength(1)
    const sleeps = notes.filter((m) => m.method === 'item/started' && (m.params?.item as { type?: string }).type === 'sleep')
    expect(sleeps.map((m) => (m.params?.item as { durationMs?: number }).durationMs)).toEqual([90_000])
    expect(JSON.stringify(frames)).not.toMatch(/account|email|installation|@/i)
  })

  it('replayed through the driver: the wait phase with its length, the message sent while it worked as a row, one turn end, no note', async () => {
    const astra = { ...base, model: 'gpt-6.3-astra', reasoning: 'persistent' } as SessionMeta
    const { handle } = await boot(app(), { meta: () => astra }, astra)
    await handle.send('This is a test of persistent mode.')
    expect(turnStarts()[0].params).toMatchObject({ effort: 'persistent' })
    events.length = 0
    for (const f of frames) if (f.dir === 'in') spawned[0].stdout.write(JSON.stringify(f.msg) + '\n')
    await settle(30)
    // The sleep is a phase of the turn, never a row: it starts with its length and ends when the item completes.
    expect(of('phase').filter((e) => e.phase === 'sleeping' || e.phase === null)).toEqual([
      { type: 'phase', phase: 'sleeping', sleepMs: 90_000 },
      { type: 'phase', phase: null }
    ])
    // Three things said, in order, each a finished assistant row: what it would do, the message sent while it
    // worked (delivery async, no deltas), the final word.
    const said = of('assistant-text').filter((e) => !e.delta)
    expect(said.map((e) => e.text)).toEqual(['I\u2019ll sleep for 90 seconds, send AWAKE, then check the time.', 'AWAKE', 'DONE'])
    expect(new Set(said.map((e) => e.msgId)).size).toBe(3)
    // AWAKE comes after the sleep ended and before the turn does.
    const order = events.map((e) => (e.type === 'phase' ? `phase:${e.phase}` : e.type === 'assistant-text' && !e.delta ? `said:${e.text.slice(0, 5)}` : e.type === 'turn-complete' ? 'end' : null)).filter(Boolean)
    expect(order.indexOf('phase:null')).toBeLessThan(order.indexOf('said:AWAKE'))
    expect(order.indexOf('said:AWAKE')).toBeLessThan(order.indexOf('said:DONE'))
    expect(order.at(-1)).toBe('end')
    expect(of('turn-complete')).toHaveLength(1)
    expect(of('status').map((e) => e.status)).toEqual(['idle'])
    expect(of('error')).toEqual([])
    // Nothing of it is unknown to the driver any more.
    expect(driverNotes.mock.calls.filter((c) => c[0].includes('unmapped'))).toEqual([])
    await handle.dispose()
  })

  it('a message with a delivery not yet seen is still written down', async () => {
    const { handle, notify } = await boot(app())
    notify('item/completed', { item: { type: 'agentMessage', id: 'm1', text: 'hi', phase: 'final_answer', delivery: 'push', questions: null } })
    notify('item/completed', { item: { type: 'agentMessage', id: 'm2', text: 'hi', phase: 'final_answer', delivery: 'async', questions: null } })
    await settle(10)
    expect(driverNotes.mock.calls.map((c) => c[0])).toEqual(['[codex] sess-1: unmapped agentMessage delivery=push questions=0'])
    await handle.dispose()
  })
})

describe('the large window (slice W)', () => {
  afterEach(() => setInstalledCodexVersion(null))
  const recordedStart = (): Frame =>
    readFileSync(join(__dirname, 'fixtures/codex/turn-astra-low-0177.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { dir: string; msg: Frame })
      .find((f) => f.dir === 'out' && f.msg.method === 'thread/start')!.msg
  const astra = (over: Partial<SessionMeta> = {}) => ({ ...base, model: 'gpt-6.3-astra', ...over }) as SessionMeta
  const startConfig = (method = 'thread/start') => requests.find((r) => r.method === method)!.params!.config as Record<string, unknown>

  it('a thread started with it on asks 0.177.1 for 872,000 in the thread config, beside what the recorded frame carries', async () => {
    setInstalledCodexVersion('0.177.1')
    const { handle } = await boot(app(), {}, astra({ context1m: true }))
    const config = startConfig()
    expect(config.model_context_window).toBe(872_000)
    // The recorded 0.177.1 start's config keys ride as they did: the window is one more key beside them.
    const recorded = recordedStart().params!.config as Record<string, unknown>
    expect(config.features).toMatchObject(recorded.features as Record<string, unknown>)
    await handle.dispose()
  })

  it('off by default, on a row with no large window, and on a CLI below the row: never asked', async () => {
    setInstalledCodexVersion('0.177.1')
    for (const session of [astra(), { ...base, model: 'gpt-6.2-sol', context1m: true } as SessionMeta]) {
      requests = []
      const { handle } = await boot(app(), {}, session)
      expect(startConfig()).not.toHaveProperty('model_context_window')
      await handle.dispose()
    }
    setInstalledCodexVersion('0.176.1')
    requests = []
    const { handle } = await boot(app(), {}, astra({ context1m: true }))
    expect(startConfig()).not.toHaveProperty('model_context_window')
    await handle.dispose()
  })

  it('a resume (restart, limit, account failover) carries it again: the thread keeps its window for life', async () => {
    setInstalledCodexVersion('0.177.1')
    const { handle } = await boot(app(), {}, astra({ context1m: true, nativeId: 't1' }))
    expect(requests.some((r) => r.method === 'thread/start')).toBe(false)
    expect(startConfig('thread/resume').model_context_window).toBe(872_000)
    await handle.dispose()
  })

  it('a window Codex did not widen is noted once; the meter reads what Codex reports', async () => {
    setInstalledCodexVersion('0.177.1')
    const { handle, notify } = await boot(app(), {}, astra({ context1m: true }))
    for (const total of [1000, 2000])
      notify('thread/tokenUsage/updated', { tokenUsage: { total: { inputTokens: total }, last: { totalTokens: total }, modelContextWindow: 258_400 } })
    await settle(10)
    expect(driverNotes.mock.calls.filter((c) => c[0].includes('asked for a 872000 window'))).toHaveLength(1)
    expect(of('context').at(-1)).toMatchObject({ tokens: 2000, window: 258_400 })
    driverNotes.mockReset()
    notify('thread/tokenUsage/updated', { tokenUsage: { last: { totalTokens: 3000 }, modelContextWindow: 828_400 } })
    await settle(10)
    expect(of('context').at(-1)).toMatchObject({ tokens: 3000, window: 828_400 })
    await handle.dispose()
  })
})

describe('Codex\'s own usage read is filed only under the account it describes (2026-12-18)', () => {
  it('a routed sign-in is the thread\'s account; the computer\'s own sign-in is filed only on that same account', () => {
    expect(ownReadIsOf('open@example.com', true, null)).toBe(true)
    expect(ownReadIsOf('open@example.com', false, 'full@example.com')).toBe(false)
    expect(ownReadIsOf('Full@Example.com', false, 'full@example.com')).toBe(true)
    // Not knowing whose sign-in it is files nothing: the gateway's poll reads each account by name.
    expect(ownReadIsOf('open@example.com', false, null)).toBe(false)
    // A thread with no route spends from the computer's own sign-in: its read is that thread's.
    expect(ownReadIsOf(null, false, 'full@example.com')).toBe(true)
  })
})
