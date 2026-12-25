import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DrainFact, DrainHold } from '@shared/updateDrain'
import { DrainDoor, LogDrain, OpenCalls, UpdateDrain, outcomeWords, waitedFor, type DrainJob, type DrainOutcome, type DrainThread } from './updateDrain'

const WINDOW = 300_000
const CEILING = 1_200_000

/** A host of fake threads: what the registry would say, and what the drain did to it. */
function host(over: { windowMs?: number; ceilingMs?: number; releaseMs?: number } = {}) {
  const threads = new Map<string, DrainThread>()
  const holds: DrainHold[] = []
  const parked: string[] = []
  const resumed: string[] = []
  const facts: (DrainFact | null)[] = []
  const lines: (string | null)[] = []
  const log: string[] = []
  let closed = false
  const drain = new UpdateDrain({
    threads: () => [...threads.values()],
    park: async (id) => {
      parked.push(id)
      threads.delete(id)
    },
    resume: async (id) => {
      resumed.push(id)
    },
    holds: () => holds,
    closeAdmission: (c) => {
      closed = c
    },
    times: () => ({ windowMs: over.windowMs ?? WINDOW, ceilingMs: over.ceilingMs ?? CEILING }),
    onFact: (fact, line) => {
      facts.push(fact)
      lines.push(line)
    },
    log: (line) => log.push(line),
    releaseMs: over.releaseMs ?? 120_000,
    tickMs: 1000
  })
  const thread = (id: string, t: Partial<DrainThread> = {}): DrainThread => {
    const row: DrainThread = { id, status: 'running', calls: 0, waits: 0, jobs: [], ...t }
    threads.set(id, row)
    return row
  }
  return { drain, threads, holds, parked, resumed, facts, lines, log, thread, closed: () => closed }
}

const job = (label: string, ageMs = 10_000, kind = 'shell'): DrainJob => ({ label, startedAt: Date.now() - ageMs, kind })

/** The outcome once the drain says go, or null while it still waits. */
async function settled(p: Promise<DrainOutcome>): Promise<DrainOutcome | null> {
  let out: DrainOutcome | null = null
  void p.then((o) => (out = o))
  await vi.advanceTimersByTimeAsync(0)
  return out
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-19T12:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('the drain before an update', () => {
  it('a publish alone holds the restart and turns still start; once it ends the door shuts and the threads get their window', async () => {
    const h = host()
    h.holds.push({ kind: 'publish' })
    h.thread('a', { calls: 1 })
    const p = h.drain.begin('master')
    await vi.advanceTimersByTimeAsync(400_000)
    expect(await settled(p)).toBeNull()
    expect([h.closed(), h.parked]).toEqual([false, []])
    expect(h.lines.at(-1)).toBe('Updating after 1 thread reaches a stopping point and a publish ends, within 14 minutes')
    h.holds.length = 0
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.closed()).toBe(true)
    expect(await settled(p)).toBeNull()
    h.threads.get('a')!.calls = 0
    h.drain.callEnded('a')
    expect(await settled(p)).toMatchObject({ why: 'clear', parked: ['a'], heldPast: [] })
  })

  it('a publish that outlasts the ceiling: the door shuts a window before it, and the update says what it cuts', async () => {
    const h = host()
    h.holds.push({ kind: 'publish', of: 'Batch' })
    const p = h.drain.begin('master')
    await vi.advanceTimersByTimeAsync(CEILING - WINDOW - 1000)
    expect(h.closed()).toBe(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(h.closed()).toBe(true)
    await vi.advanceTimersByTimeAsync(WINDOW)
    expect(await settled(p)).toMatchObject({ why: 'ceiling', heldPast: [{ kind: 'publish', of: 'Batch' }] })
  })

  it('a gate beside the publish shuts the door, and it stays shut when the gate ends first; a drain called off opens it', async () => {
    const h = host()
    h.holds.push({ kind: 'gate' }, { kind: 'publish' })
    void h.drain.begin('master')
    expect(h.closed()).toBe(true)
    h.holds.shift()
    await vi.advanceTimersByTimeAsync(2000)
    expect(h.closed()).toBe(true)
    await h.drain.release('called off')
    expect(h.closed()).toBe(false)
  })

  it('says go at once with nothing running, and has closed the door to new turns', async () => {
    const h = host()
    const out = await settled(h.drain.begin('v1.0.541'))
    expect(out).toMatchObject({ why: 'clear', parked: [], cut: [], heldPast: [], target: 'v1.0.541' })
    expect(h.closed()).toBe(true)
    expect(h.facts.at(-1)).toMatchObject({ phase: 'ready' })
  })

  it('parks a thread at the end of the call in flight, and one inside a wait at once', async () => {
    const h = host()
    h.thread('worker', { calls: 1 })
    h.thread('waiter', { waits: 1 })
    const p = h.drain.begin()
    await vi.advanceTimersByTimeAsync(0)
    // The thread that only waits on an agent stands at a stopping point already.
    expect(h.parked).toEqual(['waiter'])
    expect(await settled(p)).toBeNull()
    // The worker's command ends 30 s in: parked there, before the model runs another.
    await vi.advanceTimersByTimeAsync(30_000)
    h.threads.get('worker')!.calls = 0
    h.drain.callEnded('worker')
    const out = await settled(p)
    expect(h.parked).toEqual(['waiter', 'worker'])
    expect(out).toMatchObject({ why: 'clear', parked: ['waiter', 'worker'], cut: [] })
  })

  it('leaves a thread whose model is writing alone until it ends its turn or the window does', async () => {
    const h = host()
    h.thread('thinker')
    const p = h.drain.begin()
    await vi.advanceTimersByTimeAsync(WINDOW - 1000)
    expect(h.parked).toEqual([])
    await vi.advanceTimersByTimeAsync(2000)
    const out = await settled(p)
    // No call was open: it is parked between two steps, and nothing of it is cut.
    expect(out).toMatchObject({ why: 'window', parked: ['thinker'], cut: [] })
  })

  it('goes at the window with a thread still inside a command, and says it will be cut', async () => {
    const h = host()
    h.thread('quick', { calls: 1 })
    h.thread('long', { calls: 1 })
    const p = h.drain.begin('master')
    await vi.advanceTimersByTimeAsync(10_000)
    h.threads.get('quick')!.calls = 0
    h.drain.callEnded('quick')
    expect(await settled(p)).toBeNull()
    await vi.advanceTimersByTimeAsync(WINDOW)
    const out = await settled(p)
    expect(out).toMatchObject({ why: 'window', parked: ['quick'], cut: ['long'] })
    expect(outcomeWords(out!)).toBe('1 thread parked at a stopping point; 1 thread is still inside a command after the window and will be cut')
  })

  it('parks no thread while a step holds the restart far from the ceiling; parks them once it ends, with a window from then', async () => {
    const h = host()
    h.holds.push({ kind: 'gate' })
    h.thread('master', { waits: 1 })
    h.thread('builder', { calls: 1 })
    const p = h.drain.begin()
    await vi.advanceTimersByTimeAsync(WINDOW + 60_000)
    // Six minutes into a gate: nothing parked, both still at work, the line counts them with the gate.
    expect(h.parked).toEqual([])
    expect(h.lines.at(-1)).toBe('Updating after 2 threads reach a stopping point and a gate ends, within 14 minutes')
    h.holds.length = 0
    h.drain.nudge()
    await vi.advanceTimersByTimeAsync(0)
    // The gate ended: the waiting master is parked at once; the builder gets a whole window from now.
    expect(h.parked).toEqual(['master'])
    await vi.advanceTimersByTimeAsync(WINDOW - 1000)
    expect(await settled(p)).toBeNull()
    h.threads.get('builder')!.calls = 0
    h.drain.callEnded('builder')
    expect(await settled(p)).toMatchObject({ why: 'clear', parked: ['master', 'builder'], cut: [] })
  })

  it('a call\'s end seen during a hold does not park the thread when the hold lifts: only a later one does', async () => {
    const h = host()
    h.holds.push({ kind: 'gate' })
    h.thread('writer', { calls: 1 })
    const p = h.drain.begin()
    await vi.advanceTimersByTimeAsync(60_000)
    // Its command ends during the gate; it then goes on writing its reply (no call open).
    h.threads.get('writer')!.calls = 0
    h.drain.callEnded('writer')
    await vi.advanceTimersByTimeAsync(60_000)
    h.holds.length = 0
    h.drain.nudge()
    await vi.advanceTimersByTimeAsync(0)
    // Mid-reply when the gate ends: not parked on the old mark.
    expect(h.parked).toEqual([])
    // Its next call's end is the stopping point.
    h.threads.get('writer')!.calls = 1
    h.drain.nudge()
    h.threads.get('writer')!.calls = 0
    h.drain.callEnded('writer')
    expect(await settled(p)).toMatchObject({ why: 'clear', parked: ['writer'] })
  })

  it('parks as usual once the ceiling is within a window, though a step still holds the restart', async () => {
    const h = host({ ceilingMs: WINDOW })
    h.holds.push({ kind: 'release' })
    h.thread('master', { waits: 1 })
    void h.drain.begin()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.parked).toEqual(['master'])
  })

  it('goes at the ceiling with a step still running, and names it', async () => {
    const h = host()
    h.holds.push({ kind: 'release', of: 'Work & Code' })
    const p = h.drain.begin()
    await vi.advanceTimersByTimeAsync(CEILING - 1000)
    expect(await settled(p)).toBeNull()
    await vi.advanceTimersByTimeAsync(2000)
    const out = await settled(p)
    expect(out).toMatchObject({ why: 'ceiling', heldPast: [{ kind: 'release', of: 'Work & Code' }] })
    expect(outcomeWords(out!)).toContain('1 step still running at the ceiling will be cut (release of Work & Code)')
  })

  it('gives a second ask mid-drain the same drain and the same go', async () => {
    const h = host()
    h.thread('a', { calls: 1 })
    const first = h.drain.begin('v1.0.541')
    await vi.advanceTimersByTimeAsync(20_000)
    const second = h.drain.begin('v1.0.541')
    h.threads.delete('a')
    h.drain.nudge()
    const [a, b] = [await settled(first), await settled(second)]
    expect(a).not.toBeNull()
    expect(b).toBe(a)
    // One window, begun at the first ask.
    expect(a!.tookMs).toBe(20_000)
    // And an ask after go is told go, with nothing begun again.
    expect(await settled(h.drain.begin())).toBe(a)
  })

  it('opens again and resumes what it parked when no restart comes', async () => {
    const h = host({ releaseMs: 120_000 })
    h.thread('waiter', { waits: 1 })
    const out = await settled(h.drain.begin())
    expect(out).toMatchObject({ parked: ['waiter'] })
    expect(h.closed()).toBe(true)
    await vi.advanceTimersByTimeAsync(119_000)
    expect(h.closed()).toBe(true)
    await vi.advanceTimersByTimeAsync(2000)
    expect(h.closed()).toBe(false)
    expect(h.resumed).toEqual(['waiter'])
    expect(h.drain.active).toBe(false)
    expect(h.facts.at(-1)).toBeNull()
    // A new ask begins a new drain.
    expect(await settled(h.drain.begin())).toMatchObject({ why: 'clear', parked: [] })
  })

  it('a release mid-drain settles every asker and leaves no turn refused', async () => {
    const h = host()
    h.thread('a', { calls: 1 })
    const p = h.drain.begin()
    await vi.advanceTimersByTimeAsync(5000)
    await h.drain.release('the updater took its request back')
    expect(await settled(p)).not.toBeNull()
    expect(h.closed()).toBe(false)
    expect(h.drain.active).toBe(false)
  })

  it('a ceiling past the asker\'s limit is cut to it: the held step goes when the updater would, said as the ceiling', async () => {
    const h = host()
    h.holds.push({ kind: 'gate' })
    const p = h.drain.begin('master', { limitS: 400 })
    await vi.advanceTimersByTimeAsync(0)
    // 400 s less the 60 s margin: within 6 minutes, never the 20 the settings say.
    expect(h.lines.at(-1)).toBe('Updating after a gate ends, within 6 minutes')
    await vi.advanceTimersByTimeAsync(340_000)
    expect(await settled(p)).toMatchObject({ why: 'ceiling', heldPast: [{ kind: 'gate' }] })
  })

  it('his Restart now says go at once: a thread between calls is parked, one inside a command and a held step are cut', async () => {
    const h = host()
    h.thread('between')
    h.thread('inside', { calls: 1 })
    h.holds.push({ kind: 'publish' })
    const p = h.drain.begin()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await settled(p)).toBeNull()
    expect(h.drain.goNow('his Restart now')).toBe(true)
    const out = await settled(p)
    expect(out).toMatchObject({ why: 'now', parked: ['between'], cut: ['inside'], heldPast: [{ kind: 'publish' }] })
    expect(outcomeWords(out!)).toBe('restart now, as he asked; 1 thread parked at a stopping point; 1 thread is still inside a command and will be cut; 1 step still running will be cut (publish)')
    // Nothing drains: the press does nothing.
    expect(host().drain.goNow('again')).toBe(false)
  })

  it('a window of 0 is no drain: go at once, nothing closed', async () => {
    const h = host({ windowMs: 0 })
    h.thread('a', { calls: 1 })
    const out = await settled(h.drain.begin())
    expect(out).toMatchObject({ why: 'off', parked: [], cut: [] })
    expect(h.closed()).toBe(false)
    expect(outcomeWords(out!)).toBe('no drain asked for (the window is 0)')
  })

  it('waits for a background command within the window, then lets it end with the harness', async () => {
    const h = host()
    h.thread('builder', { status: 'watching', jobs: [job('Run the build')] })
    const p = h.drain.begin()
    await vi.advanceTimersByTimeAsync(0)
    expect(h.lines.at(-1)).toBe('Updating after 1 background command ends, within 5 minutes')
    await vi.advanceTimersByTimeAsync(WINDOW + 1000)
    const out = await settled(p)
    expect(out).toMatchObject({ why: 'window', jobs: 1, parked: [] })
    expect(outcomeWords(out!)).toContain('1 background command still running will end')
  })

  it('a running thread with a background command is parked once the command ends or the window does, with the command named', async () => {
    const h = host()
    h.thread('t', { waits: 1, jobs: [job('Wait for the site build')] })
    const p = h.drain.begin()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(h.parked).toEqual([])
    await vi.advanceTimersByTimeAsync(WINDOW)
    const out = await settled(p)
    expect(out).toMatchObject({ parked: ['t'], cut: [] })
  })

  it('waits for no monitor, no cron and no command that has run past the ceiling', () => {
    const now = Date.now()
    const jobs = [job('dev server', CEILING + 1), job('a monitor', 1000, 'monitor'), job('a cron', 1000, 'cron'), job('the tests', 90_000)]
    expect(waitedFor(jobs, now, CEILING).map((j) => j.label)).toEqual(['the tests'])
  })

  it('a thread that failed to park is not counted parked', async () => {
    const h = host()
    const drain = new UpdateDrain({
      threads: () => [...h.threads.values()],
      park: async () => {
        throw new Error('the harness would not stop')
      },
      resume: async () => {},
      holds: () => [],
      closeAdmission: () => {},
      times: () => ({ windowMs: 1000, ceilingMs: 1000 }),
      tickMs: 100
    })
    h.thread('a', { waits: 1 })
    const p = drain.begin()
    await vi.advanceTimersByTimeAsync(1200)
    expect((await settled(p))!.parked).toEqual([])
  })
})

describe('the calls open in a turn', () => {
  it('a result that leaves no working call open is the stopping point; a wait is not a working call', () => {
    const calls = new OpenCalls()
    const call = (callId: string, name: string, partial = false) => calls.observe('s', { type: 'tool-call', callId, name, input: {}, ...(partial ? { partial } : {}) })
    const result = (callId: string) => calls.observe('s', { type: 'tool-result', callId, output: '', isError: false })
    call('1', 'Bash', true)
    expect(calls.counts('s')).toEqual({ calls: 0, waits: 0 })
    call('1', 'Bash')
    call('2', 'Read')
    call('3', 'mcp__orchestrator__wait_for_agent')
    expect(calls.counts('s')).toEqual({ calls: 2, waits: 1 })
    expect(result('1')).toBe(false)
    // The last working call ends while the wait is still open.
    expect(result('2')).toBe(true)
    expect(calls.counts('s')).toEqual({ calls: 0, waits: 1 })
    // A result for a call never seen changes nothing.
    expect(result('nope')).toBe(false)
    call('4', 'Bash')
    calls.observe('s', { type: 'status', status: 'idle' })
    expect(calls.counts('s')).toEqual({ calls: 0, waits: 0 })
  })
})

describe('the updater’s door', () => {
  let dir: string
  let data: string
  const ask = (target: string, of = data): void => writeFileSync(join(dir, 'drain'), `${target}\n${of}\n`)
  beforeEach(() => {
    vi.useRealTimers()
    dir = mkdtempSync(join(tmpdir(), 'drain-door-'))
    data = mkdtempSync(join(tmpdir(), 'drain-data-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
    rmSync(data, { recursive: true, force: true })
  })

  const fakeDrain = () => {
    let go: (o: DrainOutcome) => void = () => {}
    const released: string[] = []
    const begun: (string | null)[] = []
    return {
      begun,
      released,
      go: (o: Partial<DrainOutcome> = {}) => go({ target: null, tookMs: 1000, parked: ['a'], cut: [], jobs: 0, heldPast: [], why: 'clear', ...o }),
      drain: {
        active: false,
        begin: (target: string | null = null) => {
          begun.push(target)
          return new Promise<DrainOutcome>((resolve) => (go = resolve))
        },
        release: async (why: string) => {
          released.push(why)
        }
      }
    }
  }

  it('acks an ask at once, says where it stands, and writes done when the restart may come', async () => {
    const f = fakeDrain()
    const door = new DrainDoor(dir, data, f.drain)
    ask('v1.0.541')
    door.poll()
    expect(f.begun).toEqual(['v1.0.541'])
    expect(existsSync(join(dir, 'drain.ack'))).toBe(true)
    expect(existsSync(join(dir, 'drain.done'))).toBe(false)
    door.state('Updating after 3 threads reach a stopping point, within 5 minutes')
    expect(readFileSync(join(dir, 'drain.state'), 'utf8').trim()).toBe('Updating after 3 threads reach a stopping point, within 5 minutes')
    // The same ask read again begins nothing.
    door.poll()
    expect(f.begun).toHaveLength(1)
    f.go()
    await new Promise((r) => setImmediate(r))
    expect(readFileSync(join(dir, 'drain.done'), 'utf8').trim()).toBe('1 thread parked at a stopping point')
  })

  it('an ask found at boot is the one the restart answered: never served again', () => {
    ask('master')
    const f = fakeDrain()
    const door = new DrainDoor(dir, data, f.drain)
    door.poll()
    expect(f.begun).toEqual([])
    // A new ask (the file written again) is served.
    const later = new Date(Date.now() + 5000)
    ask('master')
    utimesSync(join(dir, 'drain'), later, later)
    door.poll()
    expect(f.begun).toEqual(['master'])
  })

  it('answers nothing to an ask for another Docket on the machine, and removes none of its files', () => {
    const f = fakeDrain()
    const door = new DrainDoor(dir, data, f.drain)
    // The box's own host is being updated; this is a proof's instance reading the same folder.
    writeFileSync(join(dir, 'drain.ack'), '4242\n')
    ask('v1.0.541', '/srv/agents/some-other-data')
    door.poll()
    expect(f.begun).toEqual([])
    expect(readFileSync(join(dir, 'drain.ack'), 'utf8').trim()).toBe('4242')
    expect(existsSync(join(dir, 'drain.done'))).toBe(false)
    // An ask that names no data folder is nobody's.
    const later = new Date(Date.now() + 5000)
    writeFileSync(join(dir, 'drain'), 'master\n')
    utimesSync(join(dir, 'drain'), later, later)
    door.poll()
    expect(f.begun).toEqual([])
  })

  it('an ask taken back releases the drain and writes no done', async () => {
    const f = fakeDrain()
    const door = new DrainDoor(dir, data, f.drain)
    ask('master')
    door.poll()
    rmSync(join(dir, 'drain'))
    door.poll()
    expect(f.released).toEqual(['the updater took its request back'])
    f.go()
    await new Promise((r) => setImmediate(r))
    expect(existsSync(join(dir, 'drain.done'))).toBe(false)
  })
})

describe('the drain under an updater that never asks', () => {
  const fake = (asks = false) => {
    const begun: { target: string | null; releaseMs?: number }[] = []
    const released: string[] = []
    const log = new LogDrain(
      {
        begin: async (target: string | null = null, opts: { releaseMs?: number } = {}) => {
          begun.push({ target, ...opts })
          return { target, tookMs: 0, parked: [], cut: [], jobs: 0, heldPast: [], why: 'clear' as const }
        },
        release: async (why: string) => {
          released.push(why)
        }
      },
      () => asks,
      () => 'v1.0.541'
    )
    return { log, begun, released }
  }

  it('begins at the trial boot, which is a minute or two before the restart', () => {
    const f = fake()
    f.log.heard(['BUILD: v1.0.541 abc (asset, modules reuse)'])
    expect(f.begun).toEqual([])
    f.log.heard(['TRIAL: abc-123 remote-port=41000 scratch=/srv/agents/.temp-code-trial-x'])
    expect(f.begun).toEqual([{ target: 'v1.0.541', releaseMs: 15 * 60_000 }])
    // Once a deploy: the lines after it begin nothing more.
    f.log.heard(['TRIAL PASS: 1.0.541 port=41000', 'COMMIT: current=abc previous=def'])
    expect(f.begun).toHaveLength(1)
  })

  it('begins nothing from the whole log a boot reads, the restart already behind it', () => {
    const f = fake()
    f.log.heard(['== box-update v1.0.541', 'TRIAL: abc', 'TRIAL PASS: 1.0.541', 'COMMIT: current=abc previous=def'])
    expect(f.begun).toEqual([])
  })

  it('opens again when the deploy ends with no restart', () => {
    const f = fake()
    f.log.heard(['TRIAL: abc'])
    f.log.ended()
    expect(f.released).toEqual(['the update ended without a restart'])
    // A deploy that began nothing releases nothing.
    f.log.ended()
    expect(f.released).toHaveLength(1)
  })

  it('leaves it to an updater that asks by itself', () => {
    const f = fake(true)
    f.log.heard(['TRIAL: abc'])
    expect(f.begun).toEqual([])
  })
})
