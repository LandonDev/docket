import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AGY_PROTOCOL_UNKNOWN, AGY_SIGNED_OUT, type AgyBlock, type AgyPermission } from './antigravityProtocol'
import { AgySessionLost, agyQuietWatchCount, registerAgyQuietWatch, startAgyEngine, type AgyEngine, type AgyEngineInput } from './antigravityEngine'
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

  it('refuses a protocol no fixture covers, in plain words, before any session call', async () => {
    const r = rig('1.1.1/handshake.jsonl')
    await expect(r.start()).rejects.toThrow(AGY_PROTOCOL_UNKNOWN)
    await expect(rig('1.1.1/handshake.jsonl').start()).rejects.toThrow(/answered protocol 2, and Docket knows 1/)
    expect(r.sent().map((f) => f.method)).toEqual(['initialize'])
  })
})

describe('signed out', () => {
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

})

describe('after a restart', () => {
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
