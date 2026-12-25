import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { failureKindOf } from '../failureKind'
import { bridgeMcpConfig } from '../apptools'
import { COMPUTER_PICTURES_TEXT, MAX_IMAGE_PARTS, formatShotLine } from '@shared/computer/tools'
import { SendStoodDown, SteerUncertain, type DriverCtx } from './types'

/**
 * Driver boot over a fake `codex app-server` process: each spawn hands the
 * test a script that answers (or kills the process on) every JSON-RPC
 * request the driver writes. Covers the stderr tail in the handshake error
 * and the boot retry.
 */

type Frame = { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown }
type Script = (proc: FakeProc, frame: Frame) => void

class FakeProc extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  stdin: Writable
  killed = false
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
  fail(id: number, message: string): void {
    this.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32600, message } }) + '\n')
  }
  die(code: number, stderr: string[] = []): void {
    for (const line of stderr) this.stderr.write(line + '\n')
    // stderr lines reach the reader on the next tick; the exit must follow them.
    setImmediate(() => this.emit('exit', code))
  }
  kill(): void {
    this.killed = true
  }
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
vi.mock('../endpoint', () => ({ routedEndpointFor: async () => ({ url: null, account: 'acct-1' }) }))
vi.mock('../apptools', () => ({ bridgeMcpConfig: vi.fn(() => null) }))
vi.mock('../gatewayObserve', () => ({ observeCodexSnapshot: () => undefined }))
/** The master edit rule's answer (batch.ts masterEditRefusal), set by a test. */
const editRule: { why: string | null } = { why: null }
vi.mock('../batch', () => ({ masterEditRefusal: () => editRule.why }))
const driverNotes = vi.fn<(body: string) => void>()
vi.mock('../stalls', async (importOriginal) => ({ ...(await importOriginal<typeof import('../stalls')>()), recordDriverNote: (body: string) => driverNotes(body) }))

const { codexDriver, codexWarm, bootOptions, setCodexBootFailureLog, withoutImageBytes, codexComputerImages, mcpSettledOf, MCP_REST_MS } = await import('./codex')
const { setPlainFolders } = await import('../plainFolder')

/** Answers the handshake and every later request; starts thread `t1`. */
const healthy: Script = (proc, frame) => {
  if (frame.id === undefined) return
  if (frame.method === 'thread/start') proc.reply(frame.id, { thread: { id: 't1' } })
  else proc.reply(frame.id, {})
}

/** Dies at initialize with the codex log-database complaint on stderr. */
const dying: Script = (proc, frame) => {
  if (frame.method === 'initialize') {
    proc.die(1, [
      '2026-09-26T20:30:01Z DEBUG rmcp::transport::worker: sending message',
      'ERROR codex_core::logging: unable to open database file: ~/.codex/logs_2.sqlite',
      'Error: database is locked'
    ])
  }
}

const session = {
  id: 'sess-1',
  cwd: '/repo',
  model: 'gpt-6-astra',
  permission: 'auto',
  reasoning: 'medium',
  fast: false,
  ultrafast: false,
  nativeId: null,
  goal: null
} as unknown as SessionMeta

let events: AgentEvent[]
let nativeIds: string[]
let logDir: string

function ctx(): DriverCtx {
  return {
    session,
    emit: (e) => events.push(e),
    setNativeId: (id) => nativeIds.push(id),
    requestApproval: async () => true
  }
}

beforeEach(() => {
  events = []
  nativeIds = []
  spawned.length = 0
  scripts.length = 0
  bootOptions.backoffMs = [0, 0]
  logDir = mkdtempSync(join(tmpdir(), 'codex-boot-'))
  setCodexBootFailureLog(logDir)
})

afterEach(() => {
  codexWarm.retire()
  for (const proc of spawned) proc.emit('exit', 0)
  vi.useRealTimers()
  vi.unstubAllEnvs()
  setCodexBootFailureLog(null)
  bootOptions.backoffMs = [1500, 4000]
})

describe('codex app-server boot', () => {
  it('a boot that keeps dying fails with the exit code and the stderr tail, noise dropped, and is logged', async () => {
    scripts.push(dying, dying, dying)
    const err = await codexDriver.start(ctx()).catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    const message = (err as Error).message
    expect(message).toContain('codex app-server handshake failed: codex app-server exited (1)')
    expect(message).toContain('unable to open database file')
    expect(message).toContain('database is locked')
    expect(message).not.toContain('rmcp')
    expect(spawned).toHaveLength(3)
    expect(spawned.every((p) => p.killed)).toBe(true)
    // No crash report on top of the thrown error.
    expect(events.filter((e) => e.type === 'error')).toEqual([])
    await new Promise((r) => setTimeout(r, 20))
    const log = readFileSync(join(logDir, 'codex-boot-failures.log'), 'utf8')
    expect(log).toContain('session=sess-1 attempt=1 exit=1 cwd=/repo account=-')
    expect(log).toContain('attempt=3 exit=1')
    expect(log).toContain('  ERROR codex_core::logging: unable to open database file')
    expect(log).not.toContain('rmcp')
  })

  it('a boot that dies once is retried and the thread starts on the second process', async () => {
    scripts.push(dying, healthy)
    const handle = await codexDriver.start(ctx())
    expect(handle).toBeTruthy()
    expect(spawned).toHaveLength(2)
    expect(spawned[0].killed).toBe(true)
    expect(spawned[1].killed).toBe(false)
    expect(nativeIds).toEqual(['t1'])
    expect(events.filter((e) => e.type === 'error')).toEqual([])
  })

  it('a living app-server that misses its handshake deadline is killed and booted again', async () => {
    vi.useFakeTimers()
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    scripts.push(() => {}, healthy)
    const started = codexDriver.start(ctx())
    await vi.advanceTimersByTimeAsync(30_001)
    const handle = await started
    expect(spawned).toHaveLength(2)
    expect(spawned[0].killed).toBe(true)
    expect(nativeIds).toEqual(['t1'])
    expect(events.filter((e) => e.type === 'error')).toEqual([])
    await handle.dispose()
  })

  it('a turn/start deadline emits a network error, idles the thread and kills the stalled process', async () => {
    vi.useFakeTimers()
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    scripts.push((proc, frame) => {
      if (frame.method !== 'turn/start') healthy(proc, frame)
    })
    const handle = await codexDriver.start(ctx())
    await vi.advanceTimersByTimeAsync(20_000) // the existing first-turn MCP startup gate
    await handle.send('hello')
    await vi.advanceTimersByTimeAsync(60_000)
    const errors = events.filter((e) => e.type === 'error')
    expect(errors).toEqual([{ type: 'error', message: 'codex app-server turn/start timed out after 60000 ms' }])
    const error = errors[0] as { message: string }
    expect(failureKindOf({ message: error.message, provider: 'codex', model: null, account: null, accountKnown: null, modelVisible: true })).toBe('network')
    expect(events.filter((e) => e.type === 'status').at(-1)).toMatchObject({ status: 'idle' })
    expect(spawned[0].killed).toBe(true)
    spawned[0].emit('exit', 0)
    expect(events.filter((e) => e.type === 'error')).toHaveLength(1)
    // The next message is never written into the dead process: the handle
    // says the harness is gone, and the registry boots a fresh one on that.
    expect(handle.alive?.()).toBe(false)
    await expect(handle.send('again')).rejects.toThrow('harness gone')
    await handle.dispose()
  })

  it("codex's own retries are a log line, not rows; the error that ends the turn is a row", async () => {
    scripts.push(healthy)
    await codexDriver.start(ctx())
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const notify = (method: string, params: Record<string, unknown>): void => {
      spawned[0].stdout.write(JSON.stringify({ jsonrpc: '2.0', method, params: { threadId: 't1', ...params } }) + '\n')
    }
    const retry = (n: number) => ({ error: { message: `Reconnecting... ${n}/5`, additionalDetails: 'workspace routing discovery unauthorized (401)' }, willRetry: true })
    notify('error', retry(2))
    notify('error', retry(3))
    notify('error', { error: { message: 'workspace routing discovery unauthorized (401)' }, willRetry: false })
    notify('turn/completed', { turn: { id: 'turn-1', status: 'failed' } })
    await vi.waitFor(() => expect(events.some((e) => e.type === 'turn-complete')).toBe(true))
    expect(events.filter((e) => e.type === 'error').map((e) => (e as { message: string }).message)).toEqual(['workspace routing discovery unauthorized (401)'])
    const retries = log.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('Reconnecting'))
    expect(retries).toEqual(['[codex] sess-1: Reconnecting... 2/5 (workspace routing discovery unauthorized (401)); retrying'])
    // The strip hears each retry as a phase, cleared by the next item.
    expect(events.filter((e) => e.type === 'phase')).toEqual([
      { type: 'phase', phase: 'retrying', detail: 'Reconnecting... 2/5', retry: { attempt: 2, delayMs: 0, reason: 'of 5' } },
      { type: 'phase', phase: 'retrying', detail: 'Reconnecting... 3/5', retry: { attempt: 3, delayMs: 0, reason: 'of 5' } },
      { type: 'phase', phase: null }
    ])
    // The next turn logs again.
    notify('error', retry(1))
    expect(log.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('Reconnecting'))).toHaveLength(2)
    expect(events.filter((e) => e.type === 'error')).toHaveLength(1)
    log.mockRestore()
  })

  it('the first send says Initializing while the MCP gate holds, and notes the gate on delivered; the handle is cold', async () => {
    vi.useFakeTimers()
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    scripts.push(healthy)
    const marks: { phase: string; note?: string }[] = []
    const mcpTiming = vi.fn()
    const handle = await codexDriver.start({ ...ctx(), mark: (phase, note) => marks.push({ phase, note }), mcpTiming })
    expect(marks).toEqual([{ phase: 'handle', note: 'cold' }])
    const notify = (method: string, params: Record<string, unknown>): void => {
      spawned[0].stdout.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
    }
    notify('mcpServer/startupStatus/updated', { name: 'linear', status: 'starting' })
    await vi.advanceTimersByTimeAsync(0)
    const sent = handle.send('hello')
    await vi.advanceTimersByTimeAsync(0)
    expect(events.filter((e) => e.type === 'phase')).toEqual([{ type: 'phase', phase: 'initializing' }])
    await vi.advanceTimersByTimeAsync(1_400)
    notify('mcpServer/startupStatus/updated', { name: 'linear', status: 'ready' })
    await vi.advanceTimersByTimeAsync(500)
    await sent
    expect(events.filter((e) => e.type === 'phase')).toEqual([
      { type: 'phase', phase: 'initializing' },
      { type: 'phase', phase: null }
    ])
    const delivered = marks.find((m) => m.phase === 'delivered')
    expect(delivered?.note).toMatch(/^mcp=\d+$/)
    expect(mcpTiming.mock.calls).toEqual([[{
      source: 'codex-gate', ms: expect.any(Number), servers: new Map([['linear', expect.any(Number)]])
    }]])
    // The gate is the first send's alone.
    await handle.send('again')
    expect(marks.filter((m) => m.phase === 'delivered')).toHaveLength(1)
    expect(mcpTiming).toHaveBeenCalledTimes(1)
    await handle.dispose()
  })

  it('the first send waits 1 s for the other servers once the app\'s own is up, however long one stays silent', async () => {
    vi.useFakeTimers()
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    const turns: Frame[] = []
    scripts.push((proc, frame) => {
      if (frame.method === 'turn/start') turns.push(frame)
      healthy(proc, frame)
    })
    const handle = await codexDriver.start(ctx())
    const status = (name: string, state: string): void => {
      spawned[0].stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'mcpServer/startupStatus/updated', params: { name, status: state } }) + '\n')
    }
    status('app', 'starting')
    status('silent', 'starting')
    const sent = handle.send('hello')
    await vi.advanceTimersByTimeAsync(5_000)
    // The app's own tools are waited for.
    expect(turns).toHaveLength(0)
    status('app', 'ready')
    await vi.advanceTimersByTimeAsync(MCP_REST_MS - 1)
    expect(turns).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    await sent
    expect(turns).toHaveLength(1)
    await handle.dispose()
  })

  it('a host send stands down at the hand-off when his Stop lands while the first turn waits on its servers (R3-S1)', async () => {
    vi.useFakeTimers()
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    const requests: Frame[] = []
    let statusAsk: number | undefined
    scripts.push((proc, frame) => {
      requests.push(frame)
      if (frame.method === 'mcpServerStatus/list' && frame.id !== undefined) statusAsk = frame.id
      else healthy(proc, frame)
    })
    const handle = await codexDriver.start(ctx())
    const notify = (params: Record<string, unknown>): void => {
      spawned[0].stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'mcpServer/startupStatus/updated', params }) + '\n')
    }
    notify({ name: 'linear', status: 'starting' })
    let stopped = false
    const sent = handle.send('<continue-run>go on</continue-run>', [], { still: () => !stopped })
    const outcome = sent.then(() => 'sent', (err: unknown) => (err instanceof SendStoodDown ? 'stood down' : String(err)))
    await vi.advanceTimersByTimeAsync(1_000)
    // His Stop while the gate holds.
    stopped = true
    handle.interrupt()
    notify({ name: 'linear', status: 'ready' })
    spawned[0].reply(statusAsk!, { data: [{ name: 'linear', runtimeStatus: 'connected' }], nextCursor: null })
    await vi.advanceTimersByTimeAsync(0)
    expect(await outcome).toBe('stood down')
    expect(requests.some((r) => r.method === 'turn/start')).toBe(false)
    await handle.dispose()
  })

  it('a host send says running only once it hands its turn off: nothing while the first turn waits on its servers, nothing when it stands down (R18-O7)', async () => {
    vi.useFakeTimers()
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    let statusAsk: number | undefined
    scripts.push((proc, frame) => {
      if (frame.method === 'mcpServerStatus/list' && frame.id !== undefined) statusAsk = frame.id
      else healthy(proc, frame)
    })
    const handle = await codexDriver.start(ctx())
    const notify = (params: Record<string, unknown>): void => {
      spawned[0].stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'mcpServer/startupStatus/updated', params }) + '\n')
    }
    const running = (): number => events.filter((e) => e.type === 'status' && e.status === 'running').length
    notify({ name: 'linear', status: 'starting' })
    let stopped = false
    const sent = handle.send('<continue-run>go on</continue-run>', [], { still: () => !stopped })
    const outcome = sent.then(() => 'sent', (err: unknown) => (err instanceof SendStoodDown ? 'stood down' : String(err)))
    await vi.advanceTimersByTimeAsync(1_000)
    // The gate holds: the row has heard nothing.
    expect(running()).toBe(0)
    stopped = true
    notify({ name: 'linear', status: 'ready' })
    spawned[0].reply(statusAsk!, { data: [{ name: 'linear', runtimeStatus: 'connected' }], nextCursor: null })
    await vi.advanceTimersByTimeAsync(0)
    expect(await outcome).toBe('stood down')
    // It stood down: still no running said, so there is nothing to put back.
    expect(running()).toBe(0)
    await handle.dispose()
  })

  it('a host send waits for the app-server to take the turn, and a refused start is no delivery (R4-S4)', async () => {
    vi.useFakeTimers()
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    const requests: Frame[] = []
    let statusAsk: number | undefined
    scripts.push((proc, frame) => {
      requests.push(frame)
      if (frame.method === 'mcpServerStatus/list' && frame.id !== undefined) statusAsk = frame.id
      else if (frame.method === 'turn/start' && frame.id !== undefined) proc.fail(frame.id, 'the turn could not start')
      else healthy(proc, frame)
    })
    const handle = await codexDriver.start(ctx())
    const outcome = handle.send('<continue-run>go on</continue-run>', [], { still: () => true }).then(
      () => 'sent',
      (err: unknown) => String(err)
    )
    spawned[0].reply(statusAsk!, { data: [], nextCursor: null })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await outcome).toContain('the turn could not start')
    // It reached the app-server, which refused it.
    expect(requests.some((r) => r.method === 'turn/start')).toBe(true)
    await handle.dispose()
  })

  it('his Pause after a host send hands its turn off and before turn/started names it: that turn is interrupted when its id arrives, and a newer turn is not (R25-S4)', async () => {
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    const requests: Frame[] = []
    let startAsk: number | undefined
    scripts.push((proc, frame) => {
      requests.push(frame)
      if (frame.method === 'turn/start' && frame.id !== undefined) startAsk = frame.id
      else healthy(proc, frame)
    })
    const handle = await codexDriver.start(ctx())
    const notify = (method: string, params: Record<string, unknown>): void => {
      spawned[0].stdout.write(JSON.stringify({ jsonrpc: '2.0', method, params: { threadId: 't1', ...params } }) + '\n')
    }
    notify('mcpServer/startupStatus/updated', { name: 'x', status: 'ready' })
    await new Promise((r) => setTimeout(r, 550))
    const sent = handle.send('<continue-run>go on</continue-run>', [], { still: () => true })
    await vi.waitFor(() => expect(startAsk).toBeDefined())
    // His Pause: the turn is taken, its id not yet known.
    handle.interrupt()
    notify('turn/started', { turn: { id: 'turn-2' } })
    spawned[0].reply(startAsk!, { turn: { id: 'turn-2' } })
    await sent
    const interrupts = (): unknown[] => requests.filter((r) => r.method === 'turn/interrupt').map((r) => (r.params as { turnId?: string }).turnId)
    await vi.waitFor(() => expect(interrupts()).toEqual(['turn-2']))
    // The turn ends; a newer one is no part of that Pause.
    notify('turn/completed', { turn: { id: 'turn-2', status: 'interrupted' } })
    startAsk = undefined
    void handle.send('next', [])
    await vi.waitFor(() => expect(startAsk).toBeDefined())
    notify('turn/started', { turn: { id: 'turn-3' } })
    spawned[0].reply(startAsk!, { turn: { id: 'turn-3' } })
    await new Promise((r) => setTimeout(r, 50))
    expect(interrupts()).toEqual(['turn-2'])
    await handle.dispose()
  })

  it('a queued /compact carries the last check to thread/compact/start: after his Pause nothing is requested and nothing says running (R27-S2)', async () => {
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    const requests: Frame[] = []
    scripts.push((proc, frame) => {
      requests.push(frame)
      healthy(proc, frame)
    })
    const handle = await codexDriver.start(ctx())
    const compact = handle.compact as (opts?: { still?: () => boolean }) => Promise<void>
    const outcome = await compact({ still: () => false }).then(
      () => 'sent',
      (err: unknown) => (err instanceof SendStoodDown ? 'stood down' : String(err))
    )
    expect(outcome).toBe('stood down')
    expect(requests.some((r) => r.method === 'thread/compact/start')).toBe(false)
    expect(events.some((e) => e.type === 'status' && e.status === 'running')).toBe(false)
    await handle.dispose()
  })

  it('a send that carries what counts as told once taken waits for the turn to start, and a start refused after it went out is no delivery (R2-S2)', async () => {
    vi.useFakeTimers()
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    let statusAsk: number | undefined
    let startAsk: number | undefined
    scripts.push((proc, frame) => {
      if (frame.method === 'mcpServerStatus/list' && frame.id !== undefined) statusAsk = frame.id
      else if (frame.method === 'turn/start' && frame.id !== undefined) startAsk = frame.id
      else healthy(proc, frame)
    })
    const handle = await codexDriver.start(ctx())
    let outcome = ''
    const sent = handle.send('<batch-news>…</batch-news>\n\nhello', [], { receipt: true }).then(
      () => (outcome = 'sent'),
      (err: unknown) => (outcome = String(err))
    )
    spawned[0].reply(statusAsk!, { data: [], nextCursor: null })
    await vi.advanceTimersByTimeAsync(1_000)
    // The turn/start is out and not yet answered: the send has not returned.
    expect(startAsk).toBeDefined()
    expect(outcome).toBe('')
    spawned[0].fail(startAsk!, 'the turn could not start')
    await sent
    expect(outcome).toContain('the turn could not start')
    await handle.dispose()
  })

  it("the app-server's own word that every first server settled ends the gate, with no grace", async () => {
    vi.useFakeTimers()
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    const requests: Frame[] = []
    let statusAsk: number | undefined
    scripts.push((proc, frame) => {
      requests.push(frame)
      if (frame.method === 'mcpServerStatus/list' && frame.id !== undefined) statusAsk = frame.id
      else healthy(proc, frame)
    })
    const handle = await codexDriver.start(ctx())
    // Asked once, on the thread, right after its start.
    expect(requests.filter((r) => r.method === 'mcpServerStatus/list').map((r) => r.params)).toEqual([{ threadId: 't1', detail: 'toolsAndAuthOnly' }])
    const notify = (params: Record<string, unknown>): void => {
      spawned[0].stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'mcpServer/startupStatus/updated', params }) + '\n')
    }
    notify({ name: 'linear', status: 'starting' })
    const sent = handle.send('hello')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(requests.some((r) => r.method === 'turn/start')).toBe(false)
    notify({ name: 'linear', status: 'ready' })
    spawned[0].reply(statusAsk!, { data: [{ name: 'linear', runtimeStatus: 'connected' }], nextCursor: null })
    await vi.advanceTimersByTimeAsync(0)
    await sent
    // No 500 ms beat: the turn started on the answer.
    expect(requests.some((r) => r.method === 'turn/start')).toBe(true)
    await handle.dispose()
  })

  it('an adopted warm app-server marks the handle warm', async () => {
    scripts.push(healthy, healthy)
    const spec = { command: '/fake/codex', args: ['app-server'], cwd: '/repo', env: { TEMP_CODE_THREAD: 'other' } }
    codexWarm.noteStart(spec)
    await codexWarm.settled()
    expect(codexWarm.status().warm).toHaveLength(1)
    const marks: { phase: string; note?: string }[] = []
    const handle = await codexDriver.start({ ...ctx(), mark: (phase, note) => marks.push({ phase, note }) })
    expect(marks).toEqual([{ phase: 'handle', note: 'warm' }])
    expect(spawned).toHaveLength(1)
    await handle.dispose()
  })

  it('an exit after the thread is up is a crash, not a retry', async () => {
    scripts.push(healthy)
    await codexDriver.start(ctx())
    spawned[0].emit('exit', 1)
    expect(spawned).toHaveLength(1)
    expect(events.filter((e) => e.type === 'error').map((e) => (e as { message: string }).message)).toEqual([
      'codex app-server exited unexpectedly (1)'
    ])
  })
})

describe('a steer into a codex turn', () => {
  /** A healthy app-server that records every request and answers turn/steer by `steer`. */
  const steering = (steer: (proc: FakeProc, frame: Frame) => void, requests: Frame[]): Script => (proc, frame) => {
    requests.push(frame)
    if (frame.method === 'turn/steer' && frame.id !== undefined) steer(proc, frame)
    else healthy(proc, frame)
  }
  const boot = async (script: Script) => {
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    scripts.push(script)
    const handle = await codexDriver.start(ctx())
    const notify = (method: string, params: Record<string, unknown>): void => {
      spawned[0].stdout.write(JSON.stringify({ jsonrpc: '2.0', method, params: { threadId: 't1', ...params } }) + '\n')
    }
    // Release the first-turn MCP gate: no server is starting.
    notify('mcpServer/startupStatus/updated', { name: 'x', status: 'ready' })
    await new Promise((r) => setTimeout(r, 550))
    notify('turn/started', { turn: { id: 'turn-1' } })
    return { handle, notify }
  }
  const echo = (clientId: string) => ({ item: { type: 'userMessage', id: 'u1', clientId, content: [] } })
  const steerRows = () => events.filter((e) => e.type === 'steer')

  it('goes in with turn/steer on the running turn and is received at its echo, once', async () => {
    const requests: Frame[] = []
    const { handle, notify } = await boot(steering((proc, frame) => proc.reply(frame.id!, { turnId: 'turn-1' }), requests))
    // The send returns once the app-server has taken the steer into the turn.
    const notInTurn = vi.fn()
    await handle.send('use the other table', [], { steerId: 's1', notInTurn })
    expect(requests.some((r) => r.method === 'turn/steer')).toBe(true)
    expect(notInTurn).not.toHaveBeenCalled()
    expect(requests.find((r) => r.method === 'turn/steer')?.params).toMatchObject({ threadId: 't1', expectedTurnId: 'turn-1', clientUserMessageId: 's1' })
    expect(requests.some((r) => r.method === 'turn/start')).toBe(false)
    notify('item/started', echo('s1'))
    notify('item/completed', echo('s1'))
    await vi.waitFor(() => expect(steerRows()).toHaveLength(1))
    expect(steerRows()).toEqual([{ type: 'steer', steerId: 's1', state: 'received', how: 'in-turn' }])
    await handle.dispose()
  })

  it('a turn that ended first, or a binary without turn/steer, starts the next turn with the id', async () => {
    for (const refusal of ['no active turn to steer', 'Invalid request: unknown variant `turn/steer`']) {
      events = []
      spawned.length = 0
      const requests: Frame[] = []
      const { handle, notify } = await boot(steering((proc, frame) => proc.fail(frame.id!, refusal), requests))
      // The send returns knowing the steer missed its turn, and says so: the registry points no question card at it.
      const notInTurn = vi.fn()
      await handle.send('use the other table', [], { steerId: 's2', notInTurn })
      expect(notInTurn).toHaveBeenCalledTimes(1)
      await vi.waitFor(() => expect(requests.some((r) => r.method === 'turn/start')).toBe(true))
      expect(requests.find((r) => r.method === 'turn/start')?.params).toMatchObject({ clientUserMessageId: 's2' })
      notify('item/started', echo('s2'))
      await vi.waitFor(() => expect(steerRows()).toEqual([{ type: 'steer', steerId: 's2', state: 'received', how: 'next-turn' }]))
      await handle.dispose()
      spawned[0].emit('exit', 0)
    }
  })

  it('an app-server that dies under the steer took nothing: the send fails as a gone harness, so the registry sends again', async () => {
    const requests: Frame[] = []
    const { handle } = await boot(steering((proc) => proc.emit('exit', 1), requests))
    await expect(handle.send('use the other table', [], { steerId: 's3' })).rejects.toThrow('harness gone')
    expect(requests.some((r) => r.method === 'turn/start' && (r.params as { clientUserMessageId?: string }).clientUserMessageId === 's3')).toBe(false)
  })

  it('a board order whose steer reply is lost: no turn of its own, and the send says the harness may have it (R19-S2)', async () => {
    const requests: Frame[] = []
    // The app-server takes turn/steer and never answers it.
    const { handle, notify } = await boot(steering(() => {}, requests))
    vi.useFakeTimers()
    try {
      const sent = handle.send("Run the batch's Gate step again.", [], { steerId: 's9', order: true })
      const outcome = sent.then(() => 'resolved', (e: unknown) => e)
      await vi.advanceTimersByTimeAsync(31_000)
      expect(await outcome).toBeInstanceOf(SteerUncertain)
    } finally {
      vi.useRealTimers()
    }
    await new Promise((r) => setTimeout(r, 20))
    expect(requests.filter((r) => r.method === 'turn/steer')).toHaveLength(1)
    expect(requests.some((r) => r.method === 'turn/start')).toBe(false)
    // Its echo, if it comes, still says it was received.
    notify('item/started', echo('s9'))
    await vi.waitFor(() => expect(steerRows()).toEqual([{ type: 'steer', steerId: 's9', state: 'received', how: 'in-turn' }]))
    await handle.dispose()
  })

  it('a board order whose app-server exits after taking the steer: the send says the harness may have it, and no turn starts (R20-S2)', async () => {
    const requests: Frame[] = []
    const { handle } = await boot(
      steering((proc) => {
        proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'item/started', params: { threadId: 't1', ...echo('s8') } }) + '\n')
        setTimeout(() => proc.emit('exit', 1), 10)
      }, requests)
    )
    await expect(handle.send("Run the batch's Gate step again.", [], { steerId: 's8', order: true })).rejects.toBeInstanceOf(SteerUncertain)
    await new Promise((r) => setTimeout(r, 20))
    expect(requests.some((r) => r.method === 'turn/start')).toBe(false)
    expect(steerRows()).toEqual([{ type: 'steer', steerId: 's8', state: 'received', how: 'in-turn' }])
  })

  it('a board order whose steer is refused and whose turn/start reply is lost: the send says the harness may have it (R21-S2)', async () => {
    const requests: Frame[] = []
    const script: Script = (proc, frame) => {
      requests.push(frame)
      if (frame.method === 'turn/steer' && frame.id !== undefined) proc.fail(frame.id, 'no active turn to steer')
      else if (frame.method === 'turn/start' && frame.id !== undefined) setTimeout(() => proc.emit('exit', 1), 10)
      else healthy(proc, frame)
    }
    const { handle } = await boot(script)
    await expect(handle.send("Run the batch's Gate step again.", [], { steerId: 's7', order: true, receipt: true })).rejects.toBeInstanceOf(SteerUncertain)
    expect(requests.filter((r) => r.method === 'turn/start')).toHaveLength(1)
  })

  it('a board order whose steer is refused after the old turn completed: its turn of its own says running while its reply is out, and a Stop interrupts it (R27-S1)', async () => {
    const requests: Frame[] = []
    let refuseSteer = (): void => {}
    const script: Script = (proc, frame) => {
      requests.push(frame)
      if (frame.method === 'turn/steer' && frame.id !== undefined) refuseSteer = () => proc.fail(frame.id!, 'no active turn to steer')
      else if (frame.method === 'turn/start' && frame.id !== undefined) return
      else healthy(proc, frame)
    }
    const { handle, notify } = await boot(script)
    void handle.send("End the review and land.", [], { steerId: 's4', order: true, receipt: true, still: () => true }).catch(() => undefined)
    await vi.waitFor(() => expect(requests.some((r) => r.method === 'turn/steer')).toBe(true))
    notify('turn/completed', { turn: { id: 'turn-1', status: 'completed' } })
    await vi.waitFor(() => expect(events.some((e) => e.type === 'status' && e.status === 'idle')).toBe(true))
    refuseSteer()
    await vi.waitFor(() => expect(requests.some((r) => r.method === 'turn/start')).toBe(true))
    expect(events.filter((e) => e.type === 'status').at(-1)).toMatchObject({ status: 'running' })
    handle.interrupt()
    notify('turn/started', { turn: { id: 'turn-2' } })
    await vi.waitFor(() => expect(requests.some((r) => r.method === 'turn/interrupt')).toBe(true))
    await handle.dispose()
  })

  it('a board order whose steer is refused after his Stop: the release asks again before the turn of its own, and no turn starts (R23-S1)', async () => {
    const requests: Frame[] = []
    let refuseSteer = (): void => {}
    const { handle } = await boot(steering((proc, frame) => (refuseSteer = () => proc.fail(frame.id!, 'no active turn to steer')), requests))
    let stopped = false
    const outcome = handle
      .send("Run the batch's Gate step again.", [], { steerId: 's6', order: true, receipt: true, still: () => !stopped })
      .then(() => 'resolved', (e: unknown) => e)
    await vi.waitFor(() => expect(requests.some((r) => r.method === 'turn/steer')).toBe(true))
    stopped = true
    refuseSteer()
    expect(await outcome).toBeInstanceOf(SendStoodDown)
    await new Promise((r) => setTimeout(r, 20))
    expect(requests.filter((r) => r.method === 'turn/start')).toHaveLength(0)
    await handle.dispose()
  })

  it('a board order released with no notices, its turn/start reply lost to an exit: the send waits for the start and says the harness may have it (R22-S2)', async () => {
    const requests: Frame[] = []
    const script: Script = (proc, frame) => {
      requests.push(frame)
      if (frame.method === 'turn/start' && frame.id !== undefined) setTimeout(() => proc.emit('exit', 1), 10)
      else healthy(proc, frame)
    }
    const { handle, notify } = await boot(script)
    notify('turn/completed', { turn: { id: 'turn-1', status: 'completed' } })
    await vi.waitFor(() => expect(events.some((e) => e.type === 'turn-complete')).toBe(true))
    await expect(handle.send("Run the batch's Gate step again.", [], { order: true })).rejects.toBeInstanceOf(SteerUncertain)
    expect(requests.filter((r) => r.method === 'turn/start')).toHaveLength(1)
  })

  it('a host whisper goes into the running turn by turn/steer with no client id', async () => {
    const requests: Frame[] = []
    const { handle } = await boot(steering((proc, frame) => proc.reply(frame.id!, { turnId: 'turn-1' }), requests))
    expect(await handle.whisper!('<notes-reminder reason="context">x</notes-reminder>')).toBe(true)
    const steer = requests.find((r) => r.method === 'turn/steer')
    expect(steer?.params).toMatchObject({ threadId: 't1', expectedTurnId: 'turn-1', input: [{ type: 'text', text: '<notes-reminder reason="context">x</notes-reminder>' }] })
    expect(steer?.params).not.toHaveProperty('clientUserMessageId')
    expect(steerRows()).toEqual([])
    await handle.dispose()
  })

  it('a whisper the turn refused, or one after turn/completed, answers false and never starts a turn', async () => {
    const requests: Frame[] = []
    const { handle, notify } = await boot(steering((proc, frame) => proc.fail(frame.id!, 'no active turn to steer'), requests))
    expect(await handle.whisper!('late line')).toBe(false)
    expect(requests.filter((r) => r.method === 'turn/steer')).toHaveLength(1)
    notify('turn/completed', { turn: { id: 'turn-1', status: 'completed' } })
    await vi.waitFor(() => expect(events.some((e) => e.type === 'turn-complete')).toBe(true))
    expect(await handle.whisper!('later line')).toBe(false)
    expect(requests.filter((r) => r.method === 'turn/steer')).toHaveLength(1)
    await new Promise((r) => setTimeout(r, 20))
    expect(requests.some((r) => r.method === 'turn/start')).toBe(false)
    await handle.dispose()
  })

  it('a plain send and an unknown clientId never stamp', async () => {
    const requests: Frame[] = []
    const { handle, notify } = await boot(steering((proc, frame) => proc.reply(frame.id!, {}), requests))
    await handle.send('hello')
    await vi.waitFor(() => expect(requests.some((r) => r.method === 'turn/start')).toBe(true))
    expect(requests.find((r) => r.method === 'turn/start')?.params).not.toHaveProperty('clientUserMessageId')
    notify('item/started', echo('stranger'))
    notify('item/started', { item: { type: 'userMessage', id: 'u2', content: [] } })
    await new Promise((r) => setTimeout(r, 20))
    expect(steerRows()).toEqual([])
    await handle.dispose()
  })
})

describe('withoutImageBytes', () => {
  it("replaces an MCP result's image parts with [image] and leaves everything else", () => {
    const result = {
      content: [
        { type: 'text', text: '{"contentHeight":248}' },
        { type: 'image', data: 'iVBORw0KGgo'.repeat(100), mimeType: 'image/png' }
      ],
      structuredContent: { ok: true }
    }
    expect(withoutImageBytes(result)).toEqual({
      content: [
        { type: 'text', text: '{"contentHeight":248}' },
        { type: 'text', text: '[image]' }
      ],
      structuredContent: { ok: true }
    })
    expect(withoutImageBytes('plain')).toBe('plain')
    expect(withoutImageBytes(null)).toBeNull()
    expect(withoutImageBytes({ htmlRender: {} })).toEqual({ htmlRender: {} })
  })
})


describe('codex approval and question replies', () => {
  async function boot() {
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    const responses: Frame[] = []
    scripts.push((proc, frame) => {
      if (frame.method) healthy(proc, frame)
      else responses.push(frame)
    })
    const handle = await codexDriver.start({ ...ctx(), session: { ...session, permission: 'safe' } })
    const request = (method: string, params: Record<string, unknown>) => {
      spawned[0].stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 900, method, params: { threadId: 't1', ...params } }) + '\n')
    }
    return { handle, responses, request }
  }

  it.each([
    ['item/commandExecution/requestApproval', { decision: 'decline' }],
    ['item/fileChange/requestApproval', { decision: 'decline' }],
    ['execCommandApproval', { decision: 'denied' }],
    ['applyPatchApproval', { decision: 'denied' }],
    ['mcpServer/elicitation/request', { action: 'decline' }]
  ])('denies %s without adding text to its wire', async (method, result) => {
    const { handle, responses, request } = await boot()
    try {
      request(method, { itemId: 'call-1', serverName: 'external' })
      await vi.waitFor(() => expect(events.some((event) => event.type === 'approval-request')).toBe(true))
      const approval = events.find((event) => event.type === 'approval-request')!
      expect(handle.approve!(approval.requestId, false, 'The person is away. Decide yourself.')).toBe(true)
      await vi.waitFor(() => expect(responses).toEqual([{ jsonrpc: '2.0', id: 900, result }]))
      expect(handle.approve!(approval.requestId, false)).toBe(false)
    } finally {
      await handle.dispose()
    }
  })

  it.each([
    ['item/commandExecution/requestApproval', { decision: 'accept' }],
    ['item/fileChange/requestApproval', { decision: 'accept' }],
    ['execCommandApproval', { decision: 'approved' }],
    ['applyPatchApproval', { decision: 'approved' }],
    ['mcpServer/elicitation/request', { action: 'accept' }]
  ])('an allow from the host (Away) accepts %s on its wire', async (method, result) => {
    const { handle, responses, request } = await boot()
    try {
      request(method, { itemId: 'call-1', serverName: 'external' })
      await vi.waitFor(() => expect(events.some((event) => event.type === 'approval-request')).toBe(true))
      const approval = events.find((event) => event.type === 'approval-request')!
      expect(handle.approve!(approval.requestId, true)).toBe(true)
      await vi.waitFor(() => expect(responses).toEqual([{ jsonrpc: '2.0', id: 900, result }]))
    } finally {
      await handle.dispose()
    }
  })

  it.each([
    ['item/fileChange/requestApproval', { decision: 'decline' }],
    ['applyPatchApproval', { decision: 'denied' }]
  ])("a master's native edit while a batch thread is live (%s) is declined with no card, as Claude's edit tools refuse it", async (method, result) => {
    editRule.why = 'refused: batch thread "Build" is live'
    const { handle, responses, request } = await boot()
    try {
      request(method, { itemId: 'call-1' })
      await vi.waitFor(() => expect(responses).toEqual([{ jsonrpc: '2.0', id: 900, result }]))
      expect(events.some((event) => event.type === 'approval-request')).toBe(false)
      expect(events.some((event) => event.type === 'notice' && event.message === editRule.why)).toBe(true)
    } finally {
      editRule.why = null
      await handle.dispose()
    }
  })

  it('in a folder with no branch between, asks at full access, answers every ask itself, and refuses an edit of his instruction files with the reason', async () => {
    setPlainFolders((id) => (id === session.id ? '/client' : null))
    const responses: Frame[] = []
    const started: Frame[] = []
    const steers: Frame[] = []
    scripts.push((proc, frame) => {
      if (frame.method === 'thread/start') started.push(frame)
      if (frame.method === 'turn/steer') steers.push(frame)
      if (frame.method) healthy(proc, frame)
      else responses.push(frame)
    })
    const handle = await codexDriver.start({ ...ctx(), session: { ...session, permission: 'auto' } })
    const write = (frame: object) => spawned[0].stdout.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n')
    try {
      expect(started[0]!.params).toMatchObject({ approvalPolicy: 'untrusted', sandbox: 'danger-full-access' })
      write({ method: 'turn/started', params: { threadId: 't1', turn: { id: 'turn-1' } } })
      write({ id: 1, method: 'item/commandExecution/requestApproval', params: { threadId: 't1', itemId: 'c1' } })
      write({ method: 'item/started', params: { threadId: 't1', item: { type: 'fileChange', id: 'p1', changes: [{ path: '/client/src/a.ts', kind: { type: 'add' }, diff: '' }] } } })
      write({ id: 2, method: 'item/fileChange/requestApproval', params: { threadId: 't1', itemId: 'p1' } })
      write({ method: 'item/started', params: { threadId: 't1', item: { type: 'fileChange', id: 'p2', changes: [{ path: '/client/a.md', kind: { type: 'update', move_path: '/client/CLAUDE.md' }, diff: '' }] } } })
      write({ id: 3, method: 'item/fileChange/requestApproval', params: { threadId: 't1', itemId: 'p2' } })
      await vi.waitFor(() => expect(responses.map((r) => r.result)).toEqual([{ decision: 'accept' }, { decision: 'accept' }, { decision: 'decline' }]))
      await vi.waitFor(() => expect(JSON.stringify(steers[0]?.params)).toContain('he makes the change in /client/CLAUDE.md'))
      expect(events.some((event) => event.type === 'approval-request')).toBe(false)
    } finally {
      setPlainFolders(null)
      await handle.dispose()
    }
  })

  it('sends free text in the question answers wire', async () => {
    const { handle, responses, request } = await boot()
    try {
      request('item/tool/requestUserInput', {
        itemId: 'call-q', questions: [{ id: 'q1', question: 'Which one?', isOther: true, options: [{ label: 'A' }, { label: 'B' }] }]
      })
      await vi.waitFor(() => expect(events.some((event) => event.type === 'question-request')).toBe(true))
      const question = events.find((event) => event.type === 'question-request')!
      const text = 'The person is away. Decide yourself.'
      expect(handle.answer!(question.requestId, [[text]])).toBe(true)
      await vi.waitFor(() => expect(responses).toEqual([{
        jsonrpc: '2.0', id: 900, result: { answers: { q1: { answers: [text] } } }
      }]))
      expect(handle.answer!(question.requestId, [[text]])).toBe(false)
    } finally {
      await handle.dispose()
    }
  })
})

describe('computer pictures', () => {
  it('gates overrides to tests and proof runs', () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('TEMP_CODE_E2E_STATUS', '')
    vi.stubEnv('TEMP_CODE_CODEX_COMPUTER_IMAGES', 'steer')
    expect(codexComputerImages()).toBe('parts')
    vi.stubEnv('TEMP_CODE_E2E_STATUS', '1')
    expect(codexComputerImages()).toBe('steer')
    vi.stubEnv('TEMP_CODE_E2E_STATUS', '')
    vi.stubEnv('NODE_ENV', 'test')
    for (const mode of ['parts', 'steer', 'view'] as const) {
      vi.stubEnv('TEMP_CODE_CODEX_COMPUTER_IMAGES', mode)
      expect(codexComputerImages()).toBe(mode)
    }
    vi.stubEnv('TEMP_CODE_CODEX_COMPUTER_IMAGES', 'invalid')
    expect(codexComputerImages()).toBe('parts')
  })

  it('passes parts to the bridge', async () => {
    vi.stubEnv('TEMP_CODE_CODEX_COMPUTER_IMAGES', 'parts')
    scripts.push(healthy)
    const handle = await codexDriver.start(ctx())
    expect(bridgeMcpConfig).toHaveBeenLastCalledWith('sess-1', { computerImages: 'parts' })
    await handle.dispose()
  })

  it.each([false, true])('steers pictures once, hides its echo and drops refusal=%s', async (refused) => {
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    vi.stubEnv('TEMP_CODE_CODEX_COMPUTER_IMAGES', 'steer')
    const requests: Frame[] = []
    scripts.push((proc, frame) => {
      requests.push(frame)
      if (frame.method === 'turn/steer' && refused) proc.fail(frame.id!, 'no active turn to steer')
      else healthy(proc, frame)
    })
    const handle = await codexDriver.start(ctx())
    const notify = (method: string, params: Record<string, unknown>) => spawned[0].stdout.write(JSON.stringify({ method, params }) + '\n')
    notify('turn/started', { turn: { id: 'turn-1' } })
    const paths = Array.from({ length: MAX_IMAGE_PARTS + 1 }, (_, i) => `/tmp/shot ${i}.png`)
    const result = { content: [{ type: 'text', text: paths.map((path, i) => formatShotLine(i + 1, i + 1, { path, width: 1280, height: 800 }, true)).join('\n') }] }
    const item = { type: 'mcpToolCall', id: 'c1', server: 'app', tool: 'computer_batch', status: 'completed', result }
    notify('item/started', { item })
    notify('item/completed', { item: { ...item, id: 'other', tool: 'html_preview' } })
    notify('item/completed', { item: { ...item, id: 'external', server: 'external' } })
    expect(requests.filter((r) => r.method === 'turn/steer')).toHaveLength(0)
    notify('item/completed', { item })
    notify('item/completed', { item })
    await vi.waitFor(() => expect(requests.filter((r) => r.method === 'turn/steer')).toHaveLength(1))
    expect(requests.find((r) => r.method === 'turn/steer')?.params).toEqual({
      threadId: 't1', expectedTurnId: 'turn-1', clientUserMessageId: 'tcimg_1',
      input: [{ type: 'text', text: COMPUTER_PICTURES_TEXT }, ...paths.slice(0, MAX_IMAGE_PARTS).map((path) => ({ type: 'localImage', path }))]
    })
    const before = events.length
    for (const method of ['item/started', 'item/completed']) notify(method, { item: { type: 'userMessage', clientId: 'tcimg_1', content: [] } })
    await new Promise((r) => setTimeout(r, 10))
    expect(events).toHaveLength(before)
    expect(requests.filter((r) => r.method === 'turn/start')).toHaveLength(0)
    expect(bridgeMcpConfig).toHaveBeenLastCalledWith('sess-1', { computerImages: 'none' })
    await handle.dispose()
  })

  it('records native image reads for the proof to audit', async () => {
    scripts.push(healthy)
    const handle = await codexDriver.start(ctx())
    for (const method of ['item/started', 'item/completed']) spawned[0].stdout.write(JSON.stringify({ method, params: { item: { type: 'imageView', id: 'v1', path: '/tmp/shot.png' } } }) + '\n')
    await vi.waitFor(() => expect(events.some((e) => e.type === 'tool-result' && e.callId === 'v1')).toBe(true))
    expect(events.filter((e) => e.type === 'tool-call')).toContainEqual({ type: 'tool-call', callId: 'v1', name: 'view_image', input: { path: '/tmp/shot.png' } })
    await handle.dispose()
  })
})

describe("the first turn waits for the model's metadata", () => {
  /** A healthy app-server whose model/list names `gpt-6-astra` from its `listsFrom`-th answer on (never with Infinity). */
  const listing = (listsFrom: number, requests: Frame[]): Script => {
    let asked = 0
    return (proc, frame) => {
      requests.push(frame)
      if (frame.method === 'model/list' && frame.id !== undefined) {
        asked++
        proc.reply(frame.id, { data: [{ model: 'gpt-6.1-sol' }, ...(asked >= listsFrom ? [{ model: 'gpt-6-astra' }] : [])] })
      } else healthy(proc, frame)
    }
  }
  const boot = async (script: Script) => {
    vi.useFakeTimers()
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    driverNotes.mockReset()
    scripts.push(script)
    const handle = await codexDriver.start(ctx())
    const notify = (method: string, params: Record<string, unknown>): void => {
      spawned[0].stdout.write(JSON.stringify({ jsonrpc: '2.0', method, params: { threadId: 't1', ...params } }) + '\n')
    }
    notify('mcpServer/startupStatus/updated', { name: 'x', status: 'ready' })
    await vi.advanceTimersByTimeAsync(600)
    return { handle, notify }
  }
  const started = (requests: Frame[]) => requests.some((r) => r.method === 'turn/start')

  const lists = (requests: Frame[]) => requests.filter((r) => r.method === 'model/list').length
  /** The handle up, its gates started, nothing advanced: a send now is the first send of a fresh thread. */
  const bootBare = async (script: Script) => {
    vi.useFakeTimers()
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    driverNotes.mockReset()
    scripts.push(script)
    const handle = await codexDriver.start(ctx())
    spawned[0].stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'mcpServer/startupStatus/updated', params: { threadId: 't1', name: 'x', status: 'ready' } }) + '\n')
    return handle
  }

  it('early: the list is asked as soon as the thread is up, once, and every send of the connection reuses it', async () => {
    const requests: Frame[] = []
    const { handle } = await boot(listing(1, requests))
    // Asked at the thread's start, before any send.
    expect(lists(requests)).toBe(1)
    expect(requests.findIndex((r) => r.method === 'model/list')).toBeGreaterThan(requests.findIndex((r) => r.method === 'thread/start'))
    await handle.send('hello')
    await handle.send('again')
    expect(requests.filter((r) => r.method === 'turn/start')).toHaveLength(2)
    expect(lists(requests)).toBe(1)
    expect(driverNotes).not.toHaveBeenCalled()
    await handle.dispose()
  })

  it('late: a send that came first waits for the third answer, and the list is asked no more', async () => {
    const requests: Frame[] = []
    const handle = await bootBare(listing(3, requests))
    const sent = handle.send('hello')
    await vi.advanceTimersByTimeAsync(0)
    expect(started(requests)).toBe(false)
    await vi.advanceTimersByTimeAsync(250)
    expect(started(requests)).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    await sent
    expect(started(requests)).toBe(true)
    expect(lists(requests)).toBe(3)
    await handle.send('again')
    expect(lists(requests)).toBe(3)
    expect(driverNotes).not.toHaveBeenCalled()
    await handle.dispose()
  })

  it('never named: released 10 s after the thread started, with one fallback line', async () => {
    const requests: Frame[] = []
    const { handle } = await boot(listing(Infinity, requests))
    const sent = handle.send('hello')
    await vi.advanceTimersByTimeAsync(9_000)
    expect(started(requests)).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    await sent
    expect(started(requests)).toBe(true)
    expect(driverNotes.mock.calls.map((c) => c[0])).toEqual(['[codex] sess-1: gpt-6-astra not in model/list after 10s: first turn may run on fallback metadata'])
    await handle.send('again')
    expect(driverNotes).toHaveBeenCalledTimes(1)
    await handle.dispose()
  })

  it("never answered: the ask carries the time left, so the 10 s bound holds (not the ask's own 30 s) and the fallback line is written", async () => {
    const requests: Frame[] = []
    const silent: Script = (proc, frame) => {
      requests.push(frame)
      if (frame.method === 'model/list') return
      healthy(proc, frame)
    }
    const handle = await bootBare(silent)
    const sent = handle.send('hello')
    await vi.advanceTimersByTimeAsync(9_900)
    expect(started(requests)).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    await sent
    expect(started(requests)).toBe(true)
    expect(lists(requests)).toBe(1)
    expect(driverNotes.mock.calls.map((c) => c[0])).toEqual(['[codex] sess-1: gpt-6-astra not in model/list after 10s: first turn may run on fallback metadata'])
    await handle.dispose()
  })

  it('says once when a listed model still reports the fallback window', async () => {
    // A home whose catalog cache lists no window for the model (codex-astra.test.ts has the listed 272k case).
    vi.stubEnv('CODEX_HOME', mkdtempSync(join(tmpdir(), 'codex-home-')))
    const requests: Frame[] = []
    const { handle, notify } = await boot(listing(1, requests))
    await handle.send('hello')
    for (let i = 0; i < 2; i++) notify('thread/tokenUsage/updated', { tokenUsage: { last: { totalTokens: 309_125 + i }, total: {}, modelContextWindow: 258_400 } })
    await vi.advanceTimersByTimeAsync(0)
    expect(driverNotes.mock.calls.map((c) => c[0])).toEqual(['[codex] sess-1: first turn on fallback model metadata (window 258400)'])
    await handle.dispose()
  })

  it('maps a contextCompaction item to compaction start and done with the tokens before and after', async () => {
    const { handle, notify } = await boot(listing(1, []))
    await handle.send('hello')
    notify('thread/tokenUsage/updated', { tokenUsage: { last: { totalTokens: 250_000 }, total: {}, modelContextWindow: 475_000 } })
    notify('item/started', { item: { type: 'contextCompaction', id: 'c1' } })
    notify('item/completed', { item: { type: 'contextCompaction', id: 'c1' } })
    notify('thread/tokenUsage/updated', { tokenUsage: { last: { totalTokens: 31_000 }, total: {}, modelContextWindow: 475_000 } })
    await vi.advanceTimersByTimeAsync(0)
    expect(events.filter((e) => e.type === 'compaction')).toEqual([
      { type: 'compaction', phase: 'start', trigger: 'auto' },
      { type: 'compaction', phase: 'done', trigger: 'auto', preTokens: 250_000, postTokens: 31_000 }
    ])
    await handle.dispose()
  })
})

describe('mcpSettledOf', () => {
  it('settled only for one whole page with every server in a state that will not move before the turn', () => {
    expect(mcpSettledOf({ data: [] })).toEqual({ settled: true, names: [] })
    expect(mcpSettledOf({ data: [{ name: 'app', runtimeStatus: 'connected' }, { name: 'lazy', runtimeStatus: 'notStarted' }, { name: 'gone', runtimeStatus: 'failed' }] })).toEqual({ settled: true, names: ['app', 'lazy', 'gone'] })
    expect(mcpSettledOf({ data: [{ name: 'app', runtimeStatus: 'starting' }] }).settled).toBe(false)
    expect(mcpSettledOf({ data: [{ name: 'app', runtimeStatus: null }] }).settled).toBe(false)
    expect(mcpSettledOf({ data: [{ name: 'app', runtimeStatus: 'connected' }], nextCursor: 'p2' }).settled).toBe(false)
    expect(mcpSettledOf({})).toEqual({ settled: false, names: [] })
    expect(mcpSettledOf(null)).toEqual({ settled: false, names: [] })
  })
})
