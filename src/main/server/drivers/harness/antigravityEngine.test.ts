import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AGY_NO_CAPACITY, AGY_PROTOCOL_UNKNOWN, AGY_SIGNED_OUT, type AgyBlock, type AgyPermission } from './antigravityProtocol'
import { AgySessionLost, NO_BROWSER_SSH, agyQuietWatchCount, registerAgyQuietWatch, startAgyEngine, type AgyEngine, type AgyEngineInput } from './antigravityEngine'
import type { HarnessEvent } from './types'

// The wire against a stand-in `agy acp` (antigravityFakeAcp.mjs) that plays the
// transcripts under fixtures/antigravity: the signed-out one is a recording of
// agy 1.5.26, the rest are written to the shapes T3 Code's adapter reads.
const fake = join(process.cwd(), 'src/main/server/drivers/harness/antigravityFakeAcp.mjs')
const fixture = (name: string): string => join(process.cwd(), 'src/main/server/drivers/fixtures/antigravity', name)
const SID = '5f0c1a52-7d0e-4c1b-9a53-2f6f0f4e9b11'

const waitFor = async (pred: () => boolean, label: string, ms = 10_000): Promise<void> => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (pred()) return
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error(`timed out waiting for ${label}`)
}

let n = 0
const engines: AgyEngine[] = []
afterEach(async () => {
  for (const e of engines.splice(0)) await e.close()
})

interface Rig {
  start: () => Promise<AgyEngine>
  events: HarnessEvent[]
  asks: AgyPermission[]
  exits: Array<{ words: string; inTurn: boolean }>
  /** What the client really sent, in order (the fake's record). */
  sent: () => Array<{ method?: string; id?: unknown; params?: Record<string, unknown>; result?: unknown }>
  started: () => { args: string[]; cwd: string; env: Record<string, string | null> }
  dir: string
}

function rig(transcript: string, over: Partial<AgyEngineInput> = {}, answer: (ask: AgyPermission) => Promise<string | null> = async () => null): Rig {
  const dir = mkdtempSync(join(tmpdir(), 'agy-engine-'))
  const seen = join(dir, 'seen.jsonl')
  const events: HarnessEvent[] = []
  const asks: AgyPermission[] = []
  const exits: Rig['exits'] = []
  const lines = (): Array<Record<string, unknown>> =>
    readFileSync(seen, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>)
  return {
    dir,
    events,
    asks,
    exits,
    sent: () => lines().filter((l) => !('started' in l)) as ReturnType<Rig['sent']>,
    started: () => lines()[0].started as ReturnType<Rig['started']>,
    start: async () => {
      const engine = await startAgyEngine({
        threadId: `agy-${++n}`,
        cwd: dir,
        binary: process.execPath,
        args: [fake, 'acp'],
        env: { PATH: process.env.PATH, FAKE_AGY_TRANSCRIPT: fixture(transcript), FAKE_AGY_SEEN: seen },
        appVersion: '1.0.477',
        nativeId: null,
        session: { mcpServers: [] },
        onUpdate: (evs) => void events.push(...evs),
        onPermission: (ask) => {
          asks.push(ask)
          return answer(ask)
        },
        onExit: (words, inTurn) => void exits.push({ words, inTurn }),
        ...over
      })
      engines.push(engine)
      return engine
    }
  }
}

const text = (t: string): AgyBlock[] => [{ type: 'text', text: t }]
const said = (events: HarnessEvent[]): string => events.flatMap((e) => (e.type === 'message.delta' ? [e.text] : [])).join('')

describe('the handshake', () => {
  it('says who we are, takes no shell and no file writes, and reads what agy 1.5.26 offers', async () => {
    const r = rig('1.5.26/open.jsonl')
    const e = await r.start()
    const [init, auth, session] = r.sent()
    expect(init.method).toBe('initialize')
    expect(init.params).toEqual({
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'docket', title: 'Docket', version: '1.0.477' }
    })
    expect(session.method).toBe('session/new')
    expect(session.params).toEqual({ cwd: r.dir, mcpServers: [] })
    // The profile's Google sign-in is named before any session call, as T3 Code does.
    expect(auth).toMatchObject({ method: 'authenticate', params: { methodId: 'oauth-personal' } })
    expect(r.sent().map((f) => f.method)).toEqual(['initialize', 'authenticate', 'session/new'])
    expect(e.handshake).toEqual({ protocol: 1, agentVersion: '1.5.26', resume: true, load: true, image: true, embeddedContext: true, httpMcp: true, systemPromptAppend: true, authMethods: ['oauth-personal', 'oauth-business', 'gemini-api-key', 'agent-platform'] })
    expect(e.nativeId).toBe(SID)
    expect(e.opened).toBe('new')
    expect(e.alive()).toBe(true)
    expect(typeof e.pid()).toBe('number')
    await waitFor(() => e.state.commands.has('compact'), 'the advertised commands')
    expect(e.state.options.map((o) => [o.id, o.current, o.choices.map((c) => c.value)])).toEqual([
      ['model', 'gemini-4-carbon', ['gemini-4-carbon', 'gemini-4-argon', 'gemini-3.8-flash']],
      ['thought_level', 'high', ['low', 'medium', 'high']]
    ])
  })

  it('every child runs "over SSH", so `authenticate` can open no browser', async () => {
    const r = rig('1.5.26/open.jsonl')
    await r.start()
    expect(r.started().env.SSH_CONNECTION).toBe(NO_BROWSER_SSH)
    expect(r.started().args).toEqual(['acp'])
    expect(r.started().cwd).toBe(r.dir)
  })

  it('the MCP servers and the system-prompt append ride the session call, each only where agy said it takes them', async () => {
    const server = { type: 'http' as const, name: 'docket', url: 'http://127.0.0.1:4100/mcp', headers: [{ name: 'Authorization', value: 'Bearer thread-token' }] }
    const r = rig('1.5.26/open.jsonl', { session: { mcpServers: [server], systemPromptAppend: 'House rules.' } })
    await r.start()
    expect(r.sent()[2].params).toEqual({ cwd: r.dir, mcpServers: [server], _meta: { antigravity: { systemPrompt: { append: 'House rules.' } } } })
  })

  it('refuses a protocol no fixture covers, in plain words, before any session call', async () => {
    const r = rig('1.1.1/handshake.jsonl')
    await expect(r.start()).rejects.toThrow(AGY_PROTOCOL_UNKNOWN)
    await expect(rig('1.1.1/handshake.jsonl').start()).rejects.toThrow(/answered protocol 2, and Docket knows 1/)
    expect(r.sent().map((f) => f.method)).toEqual(['initialize'])
  })
})

describe('signed out', () => {
  it('the recorded 1.5.26 refusal: `authenticate` can open no browser, and -32000 on the session call is the verdict', async () => {
    const r = rig('1.5.26/signed-out.jsonl')
    const err = await r.start().then(
      () => null,
      (e: Error) => e
    )
    expect(err?.message).toBe(`${AGY_SIGNED_OUT}: Authentication required`)
    expect(r.sent().map((f) => f.method)).toEqual(['initialize', 'authenticate', 'session/new'])
  })

  it('a sign-in link on stdout is never followed: the start fails signed out and the child is put down', async () => {
    const r = rig('1.5.26/sign-in-link.jsonl')
    const err = await r.start().then(
      () => null,
      (e: Error) => e
    )
    expect(err?.message).toBe(`${AGY_SIGNED_OUT}: agy asked for a Google sign-in`)
    expect(err?.message).not.toMatch(/accounts\.google/)
  })
})

describe('a turn', () => {
  it('streams thought and text, reads the context from usage_update and the tokens from the answer', async () => {
    const r = rig('1.5.26/turn-stream.jsonl')
    const e = await r.start()
    const end = await e.prompt(text('say hello'))
    expect(end).toEqual({ stopReason: 'end_turn', cancelled: false, failure: null, usage: { inputTokens: 1500, outputTokens: 80 } })
    expect(r.events).toEqual([
      { type: 'reasoning.delta', text: 'The user wants ' },
      { type: 'reasoning.delta', text: 'a greeting.' },
      { type: 'message.delta', text: 'Hello' },
      { type: 'message.delta', text: ' from Gemini.' },
      { type: 'context', used: 15300, window: 1048576 }
    ])
    expect(r.sent().at(-1)).toMatchObject({ method: 'session/prompt', params: { sessionId: SID, prompt: [{ type: 'text', text: 'say hello' }] } })
    expect(e.turnOpen()).toBe(false)
  })

  it('tool calls: a shell command with its output, an edit with its diff, and the checklist as a plan', async () => {
    const r = rig('1.5.26/turn-tool.jsonl')
    const e = await r.start()
    await e.prompt(text('go'))
    const plans = r.events.flatMap((ev) => (ev.type === 'plan' ? [ev.text] : []))
    expect(plans).toEqual(['[…] List the files\n[ ] Fix the typo', '[x] List the files\n[x] Fix the typo'])
    const tools = r.events.filter((ev) => ev.type === 'tool.started' || ev.type === 'tool.updated')
    expect(tools[0]).toMatchObject({ type: 'tool.started', callId: 'tc-shell-1', title: 'ls -la', kind: 'execute', status: 'in_progress', input: { command: 'ls -la', cwd: '/work', CommandLine: 'ls -la' } })
    expect(tools[1]).toMatchObject({ type: 'tool.updated', callId: 'tc-shell-1', status: 'completed', detail: 'total 8\nREADME.md' })
    expect(tools[2]).toMatchObject({ type: 'tool.started', callId: 'tc-edit-1', title: 'Edit README.md', kind: 'edit' })
    expect(tools[3]).toMatchObject({ type: 'tool.updated', callId: 'tc-edit-1', status: 'completed', preview: { kind: 'write', path: '/work/README.md', additions: 1, deletions: 1 } })
    // The checklist's own calls are plan rows, never tool rows.
    expect(tools.map((t) => (t as { callId: string }).callId)).toEqual(['tc-shell-1', 'tc-shell-1', 'tc-edit-1', 'tc-edit-1'])
    expect(e.state.openTools.size).toBe(0)
  })

  it('an ask is handed over with its command and its options, and the chosen option goes back', async () => {
    const answers = ['proceed_once', 'cancel']
    const r = rig('1.5.26/turn-approval.jsonl', {}, async () => answers.shift() ?? null)
    const e = await r.start()
    await e.prompt(text('clean'))
    // A command's ask carries no title: the card builds its own line from the command.
    expect(r.asks[0]).toEqual({
      callId: 'tc-rm-1',
      kind: 'execute',
      input: { CommandLine: 'rm -rf build', Cwd: '/work', command: 'rm -rf build', cwd: '/work' },
      options: [
        { optionId: 'proceed_once', name: 'Allow', kind: 'allow_once' },
        { optionId: 'proceed_always', name: 'Allow for this session', kind: 'allow_always' },
        { optionId: 'cancel', name: 'Reject', kind: 'reject_once' }
      ],
      question: false,
      subagent: false
    })
    await e.prompt(text('again'))
    const replies = r.sent().filter((f) => f.method === undefined)
    expect(replies).toEqual([
      { jsonrpc: '2.0', id: 9001, result: { outcome: { outcome: 'selected', optionId: 'proceed_once' } } },
      { jsonrpc: '2.0', id: 9002, result: { outcome: { outcome: 'selected', optionId: 'cancel' } } }
    ])
    expect(said(r.events)).toBe('Removed build.Left it alone.')
  })

  it('Stop: the open ask is answered `cancelled`, then `session/cancel`, and the turn ends cancelled', async () => {
    let release: (v: string | null) => void = () => {}
    const r = rig('1.5.26/turn-cancel.jsonl', {}, () => new Promise((resolve) => (release = resolve)))
    const e = await r.start()
    const turn = e.prompt(text('wait'))
    await waitFor(() => r.asks.length === 1, 'the ask')
    await e.cancel()
    const end = await turn
    expect(end).toMatchObject({ stopReason: 'cancelled', cancelled: true, failure: null })
    const tail = r.sent().slice(-2)
    expect(tail[0]).toEqual({ jsonrpc: '2.0', id: 9001, result: { outcome: { outcome: 'cancelled' } } })
    expect(tail[1]).toEqual({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: SID } })
    // His late answer to the card goes nowhere: the ask was answered already.
    release('proceed_once')
    await new Promise((res) => setTimeout(res, 30))
    expect(r.sent().filter((f) => f.method === undefined)).toHaveLength(1)
    expect(e.alive()).toBe(true)
  })

  it('a prompt sent mid-turn steers: the first answer does not end the turn, the last one does', async () => {
    const r = rig('1.5.26/turn-steer.jsonl')
    const e = await r.start()
    let ended = false
    const turn = e.prompt(text('write the report')).then((end) => {
      ended = true
      return end
    })
    await waitFor(() => said(r.events) === 'Drafting the report.', 'the first words')
    expect(e.steer(text('make it short'))).toBe(true)
    await waitFor(() => said(r.events).endsWith('keeping it short.'), 'the steered words')
    const end = await turn
    expect(ended).toBe(true)
    // Both prompts' tokens count: the turn was one.
    expect(end).toEqual({ stopReason: 'end_turn', cancelled: false, failure: null, usage: { inputTokens: 1200 + 1250, outputTokens: 100 } })
    expect(r.sent().filter((f) => f.method === 'session/prompt').map((f) => (f.params?.prompt as AgyBlock[])[0])).toEqual([
      { type: 'text', text: 'write the report' },
      { type: 'text', text: 'make it short' }
    ])
    expect(e.steer(text('too late'))).toBe(false)
  })

  it('a spent quota: the typed refusal, the window by its name and the reset from agy\'s words', async () => {
    const r = rig('1.5.26/turn-quota.jsonl')
    const e = await r.start()
    const before = Date.now()
    const end = await e.prompt(text('keep going'))
    expect(end.stopReason).toBe('refusal')
    expect(end.failure).toMatchObject({ kind: 'limit', window: '5h' })
    const resetsAt = (end.failure as { resetsAt: number }).resetsAt
    const wait = 4 * 3_600_000 + 12 * 60_000 + 3_000
    expect(resetsAt).toBeGreaterThanOrEqual(before + wait)
    expect(resetsAt).toBeLessThanOrEqual(Date.now() + wait)
  })

  it('an upstream error agy reports only as chat and `end_turn` is read from the session\'s own step log', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agy-appdata-'))
    mkdirSync(join(dir, 'conversations'))
    const log = join(dir, 'conversations', `${SID}.db`)
    const db = new DatabaseSync(log)
    db.exec('CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB)')
    db.prepare('INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)').run(0, 15, 3, Buffer.from('an earlier reply'))
    let planted = false
    const r = rig('1.5.26/turn-stream.jsonl', {
      appDataDir: dir,
      onUpdate: () => {
        if (planted) return
        planted = true
        // agy writes the turn's error step while the turn runs.
        db.prepare('INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)').run(1, 17, 3, Buffer.from('UNAVAILABLE (code 503): No capacity available for model gemini-4-carbon on the server\ngoroutine 1 [running]:'))
      }
    })
    const e = await r.start()
    const end = await e.prompt(text('say hello'))
    db.close()
    expect(end.stopReason).toBe('end_turn')
    expect(end.failure).toEqual({ kind: 'capacity', message: `${AGY_NO_CAPACITY} (503): No capacity available for model gemini-4-carbon on the server` })
  })

  it('an error step from an earlier turn is not this turn\'s', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agy-appdata-'))
    mkdirSync(join(dir, 'conversations'))
    const db = new DatabaseSync(join(dir, 'conversations', `${SID}.db`))
    db.exec('CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB)')
    db.prepare('INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)').run(0, 17, 3, Buffer.from('UNAVAILABLE (code 503): old'))
    db.close()
    const e = await rig('1.5.26/turn-stream.jsonl', { appDataDir: dir }).start()
    expect((await e.prompt(text('say hello'))).failure).toBeNull()
  })

  it('agy dying mid-turn ends the turn with its exit and the end of its stderr', async () => {
    const r = rig('1.5.26/turn-die.jsonl')
    const e = await r.start()
    const end = await e.prompt(text('crash'))
    expect(end.failure).toEqual({ kind: 'error', message: 'agy exited unexpectedly (2): panic: runtime error: invalid memory address' })
    expect(end.cancelled).toBe(false)
    expect(r.exits).toEqual([{ words: 'agy exited unexpectedly (2): panic: runtime error: invalid memory address', inTurn: true }])
    expect(e.alive()).toBe(false)
    expect(e.pid()).toBeNull()
  })
})

describe('the model and the thinking level', () => {
  it('go out as `session/set_config_option`, the model first, and nothing is sent for what the session already has', async () => {
    const r = rig('1.5.26/turn-select.jsonl')
    const e = await r.start()
    await e.select('gemini-3.8-flash', 'low')
    await e.select('gemini-3.8-flash', 'low')
    await e.select('', 'xhigh')
    await e.prompt(text('quick one'))
    expect(r.sent().slice(3).map((f) => [f.method, f.params?.configId, f.params?.value])).toEqual([
      ['session/set_config_option', 'model', 'gemini-3.8-flash'],
      ['session/set_config_option', 'thought_level', 'low'],
      ['session/prompt', undefined, undefined]
    ])
    expect(e.state.options.map((o) => o.current)).toEqual(['gemini-3.8-flash', 'low'])
  })

  it('a model the account is not offered is refused in words the failure card knows', async () => {
    const e = await rig('1.5.26/open.jsonl').start()
    await expect(e.select('claude-opus-5-5')).rejects.toThrow('Antigravity model claude-opus-5-5 is not available for this Google account')
  })
})

describe('after a restart', () => {
  it('`session/resume` takes the session up with no replay', async () => {
    const r = rig('1.5.26/resume.jsonl', { nativeId: SID })
    const e = await r.start()
    expect(r.sent()[2]).toMatchObject({ method: 'session/resume', params: { sessionId: SID, cwd: r.dir, mcpServers: [] } })
    expect([e.opened, e.nativeId]).toEqual(['resumed', SID])
    await e.prompt(text('where were we'))
    expect(said(r.events)).toBe('Picking up where we left off.')
  })

  it('a resume agy cannot do falls back to `session/load`, whose replay makes no rows', async () => {
    const r = rig('1.5.26/resume-load.jsonl', { nativeId: SID })
    const e = await r.start()
    expect(r.sent().map((f) => f.method)).toEqual(['initialize', 'authenticate', 'session/resume', 'session/load'])
    expect([e.opened, e.nativeId]).toEqual(['loaded', SID])
    expect(r.events).toEqual([])
    // What the session says of itself during the replay is still kept.
    expect(e.state.commands.has('compact')).toBe(true)
    await e.prompt(text('and now'))
    expect(said(r.events)).toBe('A new answer.')
  })

  it('a session agy has no record of is lost: no new one is made here, and the child is put down', async () => {
    const r = rig('1.5.26/resume-lost.jsonl', { nativeId: SID })
    const err = await r.start().then(
      () => null,
      (e: unknown) => e
    )
    expect(err).toBeInstanceOf(AgySessionLost)
    expect((err as AgySessionLost).nativeId).toBe(SID)
    // -32002 on the resume says it outright: no load is tried.
    expect(r.sent().map((f) => f.method)).toEqual(['initialize', 'authenticate', 'session/resume'])
  })

  it('an id agy refuses both ways, whatever its words, is lost too', async () => {
    const r = rig('1.5.26/resume-refused.jsonl', { nativeId: SID })
    await expect(r.start()).rejects.toBeInstanceOf(AgySessionLost)
    expect(r.sent().map((f) => f.method)).toEqual(['initialize', 'authenticate', 'session/resume', 'session/load'])
  })

  it('signed out at a resume is signed out, never a lost session: no load, no new session', async () => {
    const r = rig('1.5.26/resume-signed-out.jsonl', { nativeId: SID })
    await expect(r.start()).rejects.toThrow(AGY_SIGNED_OUT)
    expect(r.sent().map((f) => f.method)).toEqual(['initialize', 'authenticate', 'session/resume'])
  })

  it('registerAgyQuietWatch coalesces handles onto one timer, isolates throws, and skips mid-tick removals', async () => {
    vi.useFakeTimers()
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      let ranB = 0
      let ranC = 0
      let stopB: () => void = () => {}
      const stopA = registerAgyQuietWatch(() => {
        stopB()
        throw new Error('boom')
      }, 1_000)
      stopB = registerAgyQuietWatch(() => {
        ranB++
      }, 1_000)
      const stopC = registerAgyQuietWatch(() => {
        ranC++
      }, 1_000)
      expect(agyQuietWatchCount()).toBe(3)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(ranB).toBe(0)
      expect(ranC).toBe(1)
      expect(errSpy).toHaveBeenCalledTimes(1)
      stopA()
      stopC()
      expect(agyQuietWatchCount()).toBe(0)
    } finally {
      errSpy.mockRestore()
      vi.useRealTimers()
    }
  })
})
