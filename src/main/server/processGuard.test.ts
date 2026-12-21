import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AgentEvent, EventRow } from '@shared/events'
import {
  CALL_MARK,
  CAP_LINE_PREFIX,
  classifyPsEBatchResult,
  DEFAULT_CALL_CAP_BYTES,
  GUARD_IDLE_TICK_MS,
  GUARD_TICK_MS,
  INSTANCE_MARK,
  KILL_GRACE_MS,
  ORPHAN_GRACE_MS,
  ProcessGuard,
  INSTANCE_NONCE_SETTING,
  BOX_PROD_DATA_DIR,
  environFromPsE,
  guardInstanceOf,
  isProdData,
  markersOf,
  type GuardInstance,
  parseGuardPs,
  parsePsEBatch,
  unwrapBashCommand,
  wrapBashCommand,
  type GuardProc
} from './processGuard'
import { NICE_PRELUDE } from '@shared/bashMarks'

/**
 * The process guard over fake process trees: the orphan sweep, a call's
 * processes ending with the call, the memory cap, and the marks.
 */

/** The exact shape of the 2026-10-27 incident: a tinypool worker of a killed vitest, reparented to init, 2.8 GB each. */
const TINYPOOL = 'node --conditions node --conditions development /srv/agents/work/temp-code/.claude/worktrees/a5-slice3-build/node_modules/tinypool/dist/entry/process.js'
const GiB = 1024 * 1024 * 1024

const env = (pairs: Record<string, string>): string => `${Object.entries(pairs).map(([k, v]) => `${k}=${v}`).join('\0')}\0`
const MARKED = env({ PATH: '/usr/bin', TEMP_CODE_THREAD: 't1', TEMP_CODE_CALL: 'c1' })
const marked = (threadId: string, callId: string): string => env({ PATH: '/usr/bin', TEMP_CODE_THREAD: threadId, TEMP_CODE_CALL: callId })
const proc = (pid: number, ppid: number, pgid: number, args = 'bun test', rssKb = 50_000): GuardProc => ({ pid, ppid, pgid, rssKb, args })
const row = (sessionId: string, event: AgentEvent): EventRow => ({ sessionId, seq: 1, ts: 0, event })
const bashCall = (sessionId: string, callId: string, input: Record<string, unknown>): EventRow => row(sessionId, { type: 'tool-call', callId, name: 'Bash', input })

interface World {
  rows: GuardProc[]
  environs: Map<number, string>
  kills: string[]
  log: string[]
  clock: { now: number }
  ledger: Set<number>
  harness: Set<number>
  background: Map<string, Set<string>>
  cap: number
  /** What the guard told the book it ended. */
  ended: string[]
  /** Pids whose kill fails though they are listed (gone between the scan and the signal). */
  refuse: Set<number>
  guard: ProcessGuard
}

function world(rows: GuardProc[], environs: Record<number, string>, over: { ledger?: number[]; harness?: number[]; cap?: number; instance?: GuardInstance } = {}): World {
  const w = {
    rows,
    environs: new Map(Object.entries(environs).map(([k, v]) => [Number(k), v])),
    kills: [] as string[],
    log: [] as string[],
    clock: { now: 1_000_000 },
    ledger: new Set(over.ledger ?? []),
    harness: new Set(over.harness ?? []),
    background: new Map<string, Set<string>>(),
    cap: over.cap ?? DEFAULT_CALL_CAP_BYTES,
    ended: [] as string[],
    refuse: new Set<number>()
  } as World
  w.guard = new ProcessGuard({
    scan: async () => w.rows.map((r) => ({ ...r })),
    environ: async (pid) => w.environs.get(pid) ?? null,
    kill: (pid, signal) => {
      const there = !w.refuse.has(pid) && (pid < 0 ? w.rows.some((r) => r.pgid === -pid) : w.rows.some((r) => r.pid === pid))
      if (there) w.kills.push(`${signal} ${pid}`)
      return there
    },
    ledgerPids: () => w.ledger,
    backgroundCalls: (id) => w.background.get(id) ?? new Set(),
    harnessPids: () => w.harness,
    threadOfHarness: (pid) => (pid === 77 ? 'tOf77' : null),
    capBytes: () => w.cap,
    ended: (end) => w.ended.push(`${end.why} ${end.pid} ${end.threadId}`),
    ...(over.instance ? { instance: over.instance } : {}),
    now: () => w.clock.now,
    log: (l) => w.log.push(l),
    ownPid: 42
  })
  return w
}

/** Past the scan-sharing window, so the next read sees the rows as they are now. */
const later = (w: World, ms: number): void => {
  w.clock.now += ms
}

describe('the orphan sweep', () => {
  it('the tinypool workers of a killed vitest are killed after the grace, one line each, SIGKILL after the kill grace', async () => {
    const workers = [1000, 1001].map((pid) => proc(pid, 1, 900, TINYPOOL, 2_800_000))
    const w = world(workers, { 1000: MARKED, 1001: MARKED })
    await w.guard.tick()
    expect(w.kills).toEqual([])
    later(w, ORPHAN_GRACE_MS - 1_000)
    await w.guard.tick()
    expect(w.kills).toEqual([])
    later(w, 1_000)
    await w.guard.tick()
    expect(w.kills).toEqual(['SIGTERM 1000', 'SIGTERM 1001'])
    expect(w.log).toEqual([`[guard] orphan thread=t1 pid=1000 rss=2734MB node process.js`, `[guard] orphan thread=t1 pid=1001 rss=2734MB node process.js`])
    // Still there past the kill grace: SIGKILL, and no second SIGTERM in the same sweep.
    later(w, KILL_GRACE_MS)
    await w.guard.tick()
    expect(w.kills).toEqual(['SIGTERM 1000', 'SIGTERM 1001', 'SIGKILL 1000', 'SIGKILL 1001'])
    expect(w.log).toHaveLength(2)
    // Gone: nothing more.
    w.rows = []
    later(w, 10_000)
    await w.guard.tick()
    expect(w.kills).toHaveLength(4)
  })

  it('a ledger pid, a harness, this process, an unmarked process and a backgrounded call are left alone', async () => {
    const w = world(
      [
        proc(2000, 1, 2000, 'bun run dev'),
        proc(100, 1, 100, 'claude'),
        proc(42, 1, 42, 'electron'),
        proc(3000, 1, 3000, 'sleep 1000'),
        proc(4000, 1, 4000, 'tail -f out.log'),
        proc(4100, 1, 4100, 'bun run dev --port 5174')
      ],
      { 2000: MARKED, 100: MARKED, 42: MARKED, 3000: env({ PATH: '/usr/bin' }), 4000: marked('t1', 'cListed'), 4100: marked('t1', 'cBackground') },
      { ledger: [2000], harness: [100] }
    )
    w.background.set('t1', new Set(['cListed']))
    w.guard.observeEvent(bashCall('t1', 'cBackground', { command: 'bun run dev --port 5174', run_in_background: true }))
    await w.guard.tick()
    later(w, ORPHAN_GRACE_MS + 10_000)
    await w.guard.tick()
    later(w, 10_000)
    await w.guard.tick()
    expect(w.kills).toEqual([])
    expect(w.log).toEqual([])
  })

  it("an add-on's stdio server the add-on host lost is swept like a thread's: this instance's goes, another instance's stays", async () => {
    const own: GuardInstance = { id: 'inst-own', sweepsUnmarked: false }
    const server = (instance: string): string => env({ PATH: '/usr/bin', TEMP_CODE_ADDON: 'ad_fake', TEMP_CODE_INSTANCE: instance })
    const w = world([proc(6000, 1, 6000, 'node fakeMcpServer.ts --stdio'), proc(6001, 1, 6001, 'node other-server.js')], { 6000: server('inst-own'), 6001: server('inst-other') }, { instance: own })
    expect(markersOf(server('inst-own'))).toMatchObject({ threadId: null, instanceId: 'inst-own', addonId: 'ad_fake' })
    await w.guard.tick()
    later(w, ORPHAN_GRACE_MS - 1_000)
    await w.guard.tick()
    expect(w.kills).toEqual([])
    later(w, 1_000)
    await w.guard.tick()
    expect(w.kills).toEqual(['SIGTERM 6000'])
    expect(w.log).toEqual(['[guard] orphan thread=addon:ad_fake pid=6000 rss=49MB node fakeMcpServer.ts'])
    // macOS reads the mark off `ps -E` too.
    expect(markersOf(environFromPsE('node s.js PATH=/usr/bin TEMP_CODE_ADDON=ad_x\n', 'node s.js')).addonId).toBe('ad_x')
  })

  it("the sweep is this instance's alone: its own marked orphan goes, another instance's stays, and one marked by no instance goes only on the prod data dir", async () => {
    const dev: GuardInstance = { id: 'inst-dev', sweepsUnmarked: false }
    const prod: GuardInstance = { id: 'inst-prod', sweepsUnmarked: true }
    const byInstance = (id: string): string => env({ PATH: '/usr/bin', TEMP_CODE_THREAD: 't1', TEMP_CODE_CALL: 'c1', TEMP_CODE_INSTANCE: id })
    // The 2026-11-04 shape: an emulator a prod thread started (no instance mark, an older build), beside the dev instance's own orphan and prod's.
    const rows = () => [proc(5000, 1, 5000, 'qemu-system-aarch64 -avd Pixel', 1_000_000), proc(5001, 1, 5001, TINYPOOL), proc(5002, 1, 5002, 'vite')]
    const environs = { 5000: MARKED, 5001: byInstance('inst-dev'), 5002: byInstance('inst-prod') }
    const sweep = async (w: World) => {
      await w.guard.tick()
      later(w, ORPHAN_GRACE_MS + 10_000)
      await w.guard.tick()
    }
    const onDev = world(rows(), environs, { instance: dev })
    await sweep(onDev)
    expect(onDev.kills).toEqual(['SIGTERM 5001'])
    expect(onDev.log).toEqual([`[guard] orphan thread=t1 pid=5001 rss=49MB node process.js`])
    const onProd = world(rows(), environs, { instance: prod })
    await sweep(onProd)
    expect(onProd.kills).toEqual(['SIGTERM 5000', 'SIGTERM 5002'])
    // No instance at all (the in-process proofs): every marked orphan, as before.
    const unscoped = world(rows(), environs)
    await sweep(unscoped)
    expect(unscoped.kills).toEqual(['SIGTERM 5000', 'SIGTERM 5001', 'SIGTERM 5002'])
  })

  it("the book's owner mark moves no sweep: a Cursor orphan, another instance's, a warm Claude's MCP server all stay", async () => {
    // The prod instance, which also sweeps a marked orphan with no instance mark: the widest the sweep goes.
    const prod: GuardInstance = { id: 'inst-prod', sweepsUnmarked: true }
    const rows = () => [
      proc(7000, 1, 7000, 'node cursor-watcher.js'),
      proc(7001, 1, 7001, 'node cursor-dev-server.js'),
      proc(7002, 1, 7002, 'npx -y @modelcontextprotocol/server-filesystem /srv'),
      // The control: a Codex job with the thread mark, swept as before.
      proc(7003, 1, 7003, 'vite')
    ]
    const environs = {
      // Cursor carries this instance's mark and the book's owner mark, no thread mark (drivers/cursor.ts).
      7000: env({ PATH: '/usr/bin', TEMP_CODE_OWNER: 'cursor-thread', TEMP_CODE_INSTANCE: 'inst-prod' }),
      // A Cursor thread of another instance on the same machine (a dev copy, a proof).
      7001: env({ PATH: '/usr/bin', TEMP_CODE_OWNER: 'cursor-dev-thread', TEMP_CODE_INSTANCE: 'inst-dev' }),
      // A warm Claude's own MCP server: the gateway's warm path (`~w=`), not a thread's scope (`~t=`), and no CLAUDE_PID.
      7002: env({ PATH: '/usr/bin', TEMP_CODE_OWNER: 'warm:w0123', ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787/claude/~w=w0123', TEMP_CODE_INSTANCE: 'inst-prod' }),
      7003: env({ PATH: '/usr/bin', TEMP_CODE_THREAD: 'codex-thread', TEMP_CODE_INSTANCE: 'inst-prod' })
    }
    for (const pid of [7000, 7001, 7002]) expect(markersOf(environs[pid as 7000]).threadId, String(pid)).toBeNull()
    const w = world(rows(), environs, { instance: prod })
    await w.guard.tick()
    later(w, ORPHAN_GRACE_MS + 10_000)
    await w.guard.tick()
    expect(w.kills).toEqual(['SIGTERM 7003'])
  })

  it("the gateway's scope and CLAUDE_PID mark a process too, and a live harness pid names its thread", async () => {
    const w = world(
      [proc(5000, 1, 5000, 'node server.js'), proc(5001, 1, 5001, 'bash -c x'), proc(5002, 1, 5002, 'bash -c y')],
      {
        5000: env({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:34695/claude/~t=t9;a=me@x.com;m=claude-opus-5-5' }),
        5001: env({ CLAUDE_PID: '77' }),
        5002: env({ CLAUDE_PID: '78' })
      }
    )
    await w.guard.tick()
    later(w, ORPHAN_GRACE_MS)
    await w.guard.tick()
    expect(w.kills).toEqual(['SIGTERM 5000', 'SIGTERM 5001', 'SIGTERM 5002'])
    expect(w.log.map((l) => l.split(' ')[2])).toEqual(['thread=t9', 'thread=tOf77', 'thread=claude:78'])
  })
})

describe("a call's processes", () => {
  it('the call ending kills its group whole when the group is its own, never the harness', async () => {
    const w = world(
      [proc(100, 50, 100, 'claude'), proc(500, 100, 500, '/bin/bash -c eval bun test'), proc(501, 500, 500, 'node vitest'), proc(502, 501, 500, TINYPOOL), proc(600, 1, 600, 'other')],
      { 500: MARKED, 501: MARKED, 502: MARKED, 600: env({ PATH: '/usr/bin' }) },
      { harness: [100] }
    )
    w.guard.observeEvent(bashCall('t1', 'c1', { command: 'bun test' }))
    expect(w.guard.openCalls()).toEqual(['c1'])
    await w.guard.callEnded('t1', 'c1')
    expect(w.kills).toEqual(['SIGTERM -500'])
    expect(w.guard.openCalls()).toEqual([])
    expect(w.log).toEqual(['[guard] call ended: call=c1 3 processes killed'])
    // The group lingers past the kill grace: SIGKILL at the next sweep.
    later(w, KILL_GRACE_MS + 1)
    await w.guard.tick()
    expect(w.kills).toEqual(['SIGTERM -500', 'SIGKILL -500'])
    // Gone: the sweep forgets it.
    w.rows = w.rows.filter((r) => r.pgid !== 500)
    later(w, 10_000)
    await w.guard.tick()
    expect(w.kills).toHaveLength(2)
  })

  it('a group holding a ledger pid goes pid by pid with the ledger pid spared; a leaderless group of marked processes goes whole; a group with a stranger goes pid by pid', async () => {
    const w = world(
      [
        proc(700, 100, 700, 'bash'),
        proc(701, 700, 700, 'vite'),
        proc(801, 1, 800, 'node w1'),
        proc(802, 1, 800, 'node w2'),
        proc(901, 1, 900, 'node w3'),
        proc(902, 1, 900, 'stranger')
      ],
      { 700: MARKED, 701: MARKED, 801: MARKED, 802: MARKED, 901: MARKED, 902: env({ PATH: '/usr/bin' }) },
      { ledger: [701] }
    )
    await w.guard.callEnded('t1', 'c1')
    expect(w.kills).toEqual(['SIGTERM -800', 'SIGTERM 700', 'SIGTERM 901'])
  })

  it('a call the thread backgrounded keeps its processes: run_in_background, or a task the harness lists', async () => {
    const w = world([proc(500, 100, 500, 'bun run dev'), proc(510, 100, 510, 'tail -f x')], { 500: marked('t1', 'cbg'), 510: marked('t1', 'cl') })
    w.guard.observeEvent(bashCall('t1', 'cbg', { command: 'bun run dev', run_in_background: true }))
    w.guard.observeEvent(bashCall('t1', 'cl', { command: 'tail -f x' }))
    w.background.set('t1', new Set(['cl']))
    await w.guard.callEnded('t1', 'cbg')
    await w.guard.callEnded('t1', 'cl')
    expect(w.kills).toEqual([])
    expect(w.guard.openCalls()).toEqual([])
  })

  it('a call the host moves to the background for a steer keeps its processes, whichever comes first: its result or the harness list', async () => {
    // The result first: the harness lists the task only after the call ended.
    const w = world([proc(500, 100, 500, 'bun run gate')], { 500: marked('t1', 'cm') })
    w.guard.observeEvent(bashCall('t1', 'cm', { command: 'bun run gate' }))
    w.guard.spare('cm')
    // The call's row again (whole, after the early one): still spared.
    w.guard.observeEvent(bashCall('t1', 'cm', { command: 'bun run gate' }))
    await w.guard.callEnded('t1', 'cm')
    expect(w.kills).toEqual([])
    // The list first: the same.
    const v = world([proc(500, 100, 500, 'bun run gate')], { 500: marked('t1', 'cm') })
    v.guard.observeEvent(bashCall('t1', 'cm', { command: 'bun run gate' }))
    v.guard.spare('cm')
    v.background.set('t1', new Set(['cm']))
    await v.guard.callEnded('t1', 'cm')
    expect(v.kills).toEqual([])
  })

  it('a call the harness would not move ends as any other: still open, at its end; ended meanwhile, at once', async () => {
    const w = world([proc(500, 100, 500, 'bun test')], { 500: marked('t1', 'c1') })
    w.guard.observeEvent(bashCall('t1', 'c1', { command: 'bun test' }))
    w.guard.spare('c1')
    await w.guard.spareSettled('t1', 'c1', false)
    expect(w.kills).toEqual([])
    await w.guard.callEnded('t1', 'c1')
    expect(w.kills).toEqual(['SIGTERM -500'])
    // It ended by itself between the host's word and the harness's answer, leaving a child behind;
    // the turn settled too, and the orphan sweep ran past its grace: the answer still cleans up.
    const v = world([proc(600, 1, 600, 'vitest worker')], { 600: marked('t1', 'c2') })
    v.guard.observeEvent(bashCall('t1', 'c2', { command: 'bunx vitest' }))
    v.guard.spare('c2')
    await v.guard.callEnded('t1', 'c2')
    await v.guard.turnEnded('t1')
    await v.guard.tick()
    later(v, ORPHAN_GRACE_MS)
    await v.guard.tick()
    expect(v.kills).toEqual([])
    await v.guard.spareSettled('t1', 'c2', false)
    expect(v.kills).toEqual(['SIGTERM -600'])
    // Never twice, and never for a call nobody spared.
    await v.guard.spareSettled('t1', 'c2', false)
    await v.guard.spareSettled('t1', 'c9', false)
    expect(v.kills).toEqual(['SIGTERM -600'])
  })

  it('a moved call is the thread\'s background work once the harness said so: nothing is killed at the answer', async () => {
    const w = world([proc(500, 100, 500, 'bun run gate')], { 500: marked('t1', 'cm') })
    w.guard.observeEvent(bashCall('t1', 'cm', { command: 'bun run gate' }))
    w.guard.spare('cm')
    await w.guard.callEnded('t1', 'cm')
    await w.guard.spareSettled('t1', 'cm', true)
    expect(w.kills).toEqual([])
    // Muse keeps the moved call's row open and sends it again at every update: it stays moved to its end.
    const v = world([proc(500, 100, 500, 'bun run gate')], { 500: marked('t1', 'cm') })
    v.guard.observeEvent(bashCall('t1', 'cm', { command: 'bun run gate' }))
    v.guard.spare('cm')
    await v.guard.spareSettled('t1', 'cm', true)
    v.guard.observeEvent(bashCall('t1', 'cm', { command: 'bun run gate' }))
    await v.guard.callEnded('t1', 'cm')
    expect(v.kills).toEqual([])
  })

  it("the turn ending kills every open call of the thread, not another thread's", async () => {
    const w = world([proc(500, 100, 500, 'bun test'), proc(600, 101, 600, 'bun test')], { 500: MARKED, 600: marked('t2', 'c2') })
    w.guard.observeEvent(bashCall('t1', 'c1', { command: 'bun test' }))
    w.guard.observeEvent(bashCall('t2', 'c2', { command: 'bun test' }))
    w.guard.observeEvent(row('t1', { type: 'status', status: 'idle' }))
    await new Promise((r) => setTimeout(r, 0))
    expect(w.kills).toEqual(['SIGTERM -500'])
    expect(w.guard.openCalls()).toEqual(['c2'])
  })

  it('only a whole shell call opens: a partial, a subagent-nested call or another tool never does', () => {
    const w = world([], {})
    w.guard.observeEvent(row('t1', { type: 'tool-call', callId: 'p', name: 'Bash', input: { command: 'bun' }, partial: true }))
    w.guard.observeEvent(row('t1', { type: 'tool-call', callId: 'n', name: 'Bash', input: { command: 'bun' }, parentCallId: 'agent1' }))
    w.guard.observeEvent(row('t1', { type: 'tool-call', callId: 'r', name: 'Read', input: { file_path: '/x' } }))
    expect(w.guard.openCalls()).toEqual([])
  })
})

describe('the memory cap', () => {
  const tree = (rssKb: number): GuardProc[] => [
    proc(100, 50, 100, 'claude'),
    proc(500, 100, 500, '/bin/bash -c eval bunx vitest', 1_000),
    proc(501, 500, 500, 'node vitest', rssKb),
    proc(502, 501, 500, TINYPOOL, rssKb),
    proc(503, 501, 500, TINYPOOL, rssKb)
  ]
  const environs = { 500: MARKED, 501: MARKED, 502: MARKED, 503: MARKED }

  it("a call's processes over the cap are killed, the log and the call's result say so, the result once", async () => {
    const w = world(tree(3 * 1024 * 1024), environs, { harness: [100] })
    w.guard.observeEvent(bashCall('t1', 'c1', { command: 'bunx vitest' }))
    await w.guard.tick()
    expect(w.kills).toEqual(['SIGTERM -500'])
    expect(w.log).toEqual(['[guard] cap thread=t1 call=c1 rss=9217MB over 8192MB: 4 processes killed'])
    expect(w.guard.openCalls()).toEqual([])
    expect(w.guard.tail('c1')).toBe(`${CAP_LINE_PREFIX}: 9.0 GiB in use, over the 8.0 GiB cap per call (setting tools.memoryCapMb).`)
    expect(w.guard.tail('c1')).toBeNull()
    expect(w.guard.tail('other')).toBeNull()
  })

  it('tells the book what the cap ended, and nothing a signal did not reach', async () => {
    const w = world(tree(3 * 1024 * 1024), environs, { harness: [100] })
    w.guard.observeEvent(bashCall('t1', 'c1', { command: 'bunx vitest' }))
    await w.guard.tick()
    expect(w.ended).toEqual(['cap 500 t1', 'cap 501 t1', 'cap 502 t1', 'cap 503 t1'])
    const refused = world(tree(3 * 1024 * 1024), environs, { harness: [100] })
    refused.refuse.add(-500)
    for (const pid of [500, 501, 502, 503]) refused.refuse.add(pid)
    refused.guard.observeEvent(bashCall('t1', 'c1', { command: 'bunx vitest' }))
    await refused.guard.tick()
    expect(refused.kills).toEqual([])
    expect(refused.ended).toEqual([])
  })

  it('under the cap nothing happens; the setting lowers the cap', async () => {
    const w = world(tree(400 * 1024), environs, { harness: [100] })
    w.guard.observeEvent(bashCall('t1', 'c1', { command: 'bunx vitest' }))
    await w.guard.tick()
    expect(w.kills).toEqual([])
    w.cap = 1 * GiB
    later(w, 10_000)
    await w.guard.tick()
    expect(w.kills).toEqual(['SIGTERM -500'])
    expect(w.log[0]).toContain('rss=1201MB over 1024MB')
  })

  it('the cap weighs only the processes of an open call, never the harness', async () => {
    const w = world([proc(100, 50, 100, 'claude', 20 * 1024 * 1024), proc(500, 100, 500, 'bash', 100)], { 100: MARKED, 500: MARKED }, { harness: [100] })
    w.guard.observeEvent(bashCall('t1', 'c1', { command: 'bun test' }))
    await w.guard.tick()
    expect(w.kills).toEqual([])
  })
})

describe('the marks', () => {
  it('wrapBashCommand exports the thread and the call ahead of the command; unwrapBashCommand gives the command back', () => {
    const wrapped = wrapBashCommand('bun test', 'toolu_01', 't1')
    expect(wrapped).toBe(`export TEMP_CODE_THREAD='t1' TEMP_CODE_CALL='toolu_01'; ${NICE_PRELUDE}bun test`)
    expect(unwrapBashCommand(wrapped)).toBe('bun test')
    expect(unwrapBashCommand('bun test')).toBe('bun test')
    const quoted = wrapBashCommand("echo 'hi'; cd x", "a'b", 't1')
    expect(quoted).toBe(`export TEMP_CODE_THREAD='t1' TEMP_CODE_CALL='a'\\''b'; ${NICE_PRELUDE}echo 'hi'; cd x`)
    expect(unwrapBashCommand(quoted)).toBe("echo 'hi'; cd x")
    // With the instance: a third export, which unwrap strips too; the old two-mark form still unwraps.
    const scoped = wrapBashCommand('bun test', 'toolu_01', 't1', 'inst-1')
    expect(scoped).toBe(`export TEMP_CODE_THREAD='t1' TEMP_CODE_CALL='toolu_01' TEMP_CODE_INSTANCE='inst-1'; ${NICE_PRELUDE}bun test`)
    // A command wrapped by a build before the prelude still unwraps.
    expect(unwrapBashCommand("export TEMP_CODE_THREAD='t1' TEMP_CODE_CALL='toolu_01'; bun test")).toBe('bun test')
    expect(unwrapBashCommand(scoped)).toBe('bun test')
    expect(unwrapBashCommand(wrapBashCommand("echo 'hi'", "a'b", 't1', "i'x"))).toBe("echo 'hi'")
    expect(markersOf(env({ TEMP_CODE_THREAD: 't1', TEMP_CODE_CALL: 'c1', TEMP_CODE_INSTANCE: 'inst-1' }))).toEqual({ threadId: 't1', callId: 'c1', instanceId: 'inst-1', claudePid: null })
    const line = `/bin/bash -c eval 'x' PATH=/usr/bin TEMP_CODE_THREAD=t1 TEMP_CODE_CALL=c1 TEMP_CODE_INSTANCE=inst-1\n`
    expect(markersOf(environFromPsE(line, "/bin/bash -c eval 'x'")).instanceId).toBe('inst-1')
  })

  it('the instance id is one hash of the data dir and a nonce the settings keep: the same across boots, another for a copy of the database elsewhere', () => {
    const settings = new Map<string, string>()
    const store = { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: string | null) => void (v === null ? settings.delete(k) : settings.set(k, v)) }
    const first = guardInstanceOf('/Users/me/Library/Application Support/temp-code', store, true)
    expect(first.id).toMatch(/^[0-9a-f]{12}$/)
    expect(first.sweepsUnmarked).toBe(true)
    expect(settings.get(INSTANCE_NONCE_SETTING)).toMatch(/^[0-9a-f]{16}$/)
    expect(guardInstanceOf('/Users/me/Library/Application Support/temp-code', store, true)).toEqual(first)
    // The copy carries the nonce but sits in another dir: another id, and never the prod sweep.
    const copy = guardInstanceOf('/Users/me/Library/Application Support/temp-code-whitescreen', store, false)
    expect(copy.id).not.toBe(first.id)
    expect(copy.sweepsUnmarked).toBe(false)
    expect(isProdData('/Users/me/Library/Application Support/temp-code', '/Users/me/Library/Application Support/temp-code')).toBe(true)
    expect(isProdData('/Users/me/Library/Application Support/temp-code-dev', '/Users/me/Library/Application Support/temp-code')).toBe(false)
    expect(isProdData(BOX_PROD_DATA_DIR, '/root/.config/temp-code')).toBe(true)
    // The move to Docket's names keeps the id, so the last boot on the old name still owns its orphans.
    expect(guardInstanceOf('/Users/me/Library/Application Support/Docket', store, true).id).toBe(first.id)
  })

  it('isProdData knows the prod dir behind a link at its old name', () => {
    const root = mkdtempSync(join(tmpdir(), 'pg-prod-'))
    try {
      mkdirSync(join(root, 'Docket'))
      symlinkSync('Docket', join(root, 'temp-code'))
      expect(isProdData(join(root, 'temp-code'), join(root, 'Docket'))).toBe(true)
      expect(isProdData(join(root, 'Docket'), join(root, 'temp-code'))).toBe(true)
      mkdirSync(join(root, 'temp-code-dev'))
      expect(isProdData(join(root, 'temp-code-dev'), join(root, 'Docket'))).toBe(false)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('markersOf reads the marks, the gateway scope and CLAUDE_PID, the mark winning', () => {
    expect(markersOf(null)).toEqual({ threadId: null, callId: null, instanceId: null, claudePid: null })
    expect(markersOf(MARKED)).toEqual({ threadId: 't1', callId: 'c1', instanceId: null, claudePid: null })
    expect(markersOf(env({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:1/claude/~t=t9;a=x', TEMP_CODE_THREAD: 't1' }))).toMatchObject({ threadId: 't1', callId: null })
    expect(markersOf(env({ ANTHROPIC_BASE_URL: 'http://127.0.0.1:1/claude/~t=t9;a=x' }))).toMatchObject({ threadId: 't9', callId: null })
    expect(markersOf(env({ CLAUDE_PID: '77' }))).toEqual({ threadId: null, callId: null, instanceId: null, claudePid: 77 })
  })

  it("environFromPsE reads the marks off macOS's ps -E line, where the environment follows the command, never off the command's own text", () => {
    const line = `/bin/bash -c eval 'bun test' PATH=/usr/bin TEMP_CODE_THREAD=t1 TEMP_CODE_CALL=toolu_01 CLAUDE_PID=77 ANTHROPIC_BASE_URL=http://127.0.0.1:1/claude/~t=t1;a=x HOME=/Users/me\n`
    expect(markersOf(environFromPsE(line, "/bin/bash -c eval 'bun test'"))).toEqual({ threadId: 't1', callId: 'toolu_01', instanceId: null, claudePid: 77 })
    expect(environFromPsE('node server.js HOME=/Users/me\n', 'node server.js')).toBe('')
    expect(markersOf(environFromPsE('node server.js HOME=/Users/me\n', 'node server.js'))).toEqual({ threadId: null, callId: null, instanceId: null, claudePid: null })
    expect(environFromPsE('', 'x')).toBeNull()
    // The call's shell: the wrapped command's text carries the marks, its own environment does not (export ran inside it).
    const shellArgs = `/bin/bash -c ${wrapBashCommand('bun test', 'call-1', 't1')}`
    expect(markersOf(environFromPsE(`${shellArgs} PATH=/usr/bin HOME=/Users/me\n`, shellArgs))).toEqual({ threadId: null, callId: null, instanceId: null, claudePid: null })
    // Its child inherited them: the environment's pair wins, not the command text's quoted one.
    const child = `node vitest.mjs ${wrapBashCommand('x', 'ignored', 'tX')} PATH=/usr/bin TEMP_CODE_THREAD=t1 TEMP_CODE_CALL=call-1\n`
    expect(markersOf(environFromPsE(child, `node vitest.mjs ${wrapBashCommand('x', 'ignored', 'tX')}`))).toEqual({ threadId: 't1', callId: 'call-1', instanceId: null, claudePid: null })
    // Without the scan's command line to strip, the last pair wins: the environment follows the command.
    expect(markersOf(environFromPsE(child))).toEqual({ threadId: 't1', callId: 'call-1', instanceId: null, claudePid: null })
  })

  it('parseGuardPs reads the ps rows', () => {
    const rows = parseGuardPs(`   1000     1   900 2800000 ${TINYPOOL}\n\n  12     1    12     100 bash\n`)
    expect(rows).toEqual([
      { pid: 1000, ppid: 1, pgid: 900, rssKb: 2_800_000, args: TINYPOOL },
      { pid: 12, ppid: 1, pgid: 12, rssKb: 100, args: 'bash' }
    ])
  })

  it('parsePsEBatch accepts clean unmarked chunks and aborts on any mark, multiline continuation, drifted header, or duplicate pid', () => {
    const p1 = proc(500, 100, 500, '/bin/bash -c sleep 10')
    const p2 = proc(501, 500, 500, 'sleep 10')
    const byPid = new Map([[500, p1], [501, p2]])

    // Clean unmarked chunk: both pids validated and returned as '' (cached unmarked in one ps call).
    const clean = `  500 100 500 /bin/bash -c sleep 10 PATH=/usr/bin HOME=/Users/dev\n  501 500 500 sleep 10 PATH=/usr/bin HOME=/Users/dev\n`
    expect(parsePsEBatch(clean, byPid)).toEqual(new Map([[500, ''], [501, '']]))

    // Any guard marker anywhere in the chunk aborts to empty map so marked pids are read via isolated single-pid ps -E.
    const withMark = `  500 100 500 /bin/bash -c sleep 10 PATH=/usr/bin TEMP_CODE_THREAD=t1 TEMP_CODE_CALL=c1\n  501 500 500 sleep 10 PATH=/usr/bin HOME=/Users/dev\n`
    expect(parsePsEBatch(withMark, byPid).size).toBe(0)

    // Drifted ppid/pgid/args on sibling 501 aborts the whole chunk instead of grafting 501 onto 500.
    const drifted = `  500 100 500 /bin/bash -c sleep 10 PATH=/usr/bin\n  501 1 501 sleep 10 PATH=/usr/bin\n`
    expect(parsePsEBatch(drifted, byPid).size).toBe(0)
    const driftedArgs = `  500 100 500 /bin/bash -c sleep 10 PATH=/usr/bin\n  501 500 500 node changed-title PATH=/usr/bin\n`
    expect(parsePsEBatch(driftedArgs, byPid).size).toBe(0)

    // Multiline env continuation line aborts the whole chunk.
    const multiline = [
      '  500 100 500 /bin/bash -c sleep 10 BASH_FUNC_foo%%=() {',
      '  echo hi',
      '}',
      '  501 500 500 sleep 10 HOME=/Users/dev'
    ].join('\n')
    expect(parsePsEBatch(multiline, byPid).size).toBe(0)

    // Spoofed duplicate header aborts the whole chunk.
    const spoofed = [
      '  500 100 500 /bin/bash -c sleep 10 EVIL=start',
      '  501 500 500 sleep 10 HOME=/Users/a',
      '  501 500 500 sleep 10 HOME=/Users/b'
    ].join('\n')
    expect(parsePsEBatch(spoofed, byPid).size).toBe(0)

    // Exited-sibling spoof carrying a mark also aborts because ANY_MARK_KEY catches the mark anywhere in stdout.
    const exitedSpoof = [
      '  500 100 500 /bin/bash -c sleep 10 EVIL=start',
      '  501 500 500 sleep 10 TEMP_CODE_CALL=c1'
    ].join('\n')
    expect(parsePsEBatch(exitedSpoof, byPid).size).toBe(0)
  })

  it('classifyPsEBatchResult keeps exit 0 and exit 1 partial stdout and rejects timeouts, signals, maxBuffer, EBROKER, and empty stdout', () => {
    expect(classifyPsEBatchResult('  500 100 500 sleep 1\n')).toEqual({ stdout: '  500 100 500 sleep 1\n', failed: false })
    expect(classifyPsEBatchResult('   \n')).toEqual({ stdout: '   \n', failed: true })
    expect(classifyPsEBatchResult(undefined, { code: 1, stdout: '  500 100 500 sleep 1\n' })).toEqual({
      stdout: '  500 100 500 sleep 1\n',
      failed: false
    })
    expect(classifyPsEBatchResult(undefined, { code: 1, stdout: '' })).toEqual({ stdout: '', failed: true })
    expect(classifyPsEBatchResult(undefined, { code: 1, killed: true, signal: 'SIGTERM', stdout: 'partial' })).toEqual({ stdout: '', failed: true })
    expect(classifyPsEBatchResult(undefined, { code: null, signal: 'SIGKILL', stdout: 'partial' })).toEqual({ stdout: '', failed: true })
    expect(classifyPsEBatchResult(undefined, { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', stdout: 'partial' })).toEqual({ stdout: '', failed: true })
    expect(classifyPsEBatchResult(undefined, { code: 'EBROKER', stdout: 'partial' })).toEqual({ stdout: '', failed: true })
    expect(classifyPsEBatchResult(undefined, { code: 2, stdout: 'usage error' })).toEqual({ stdout: '', failed: true })
  })

  it('leaves pids omitted from a failed batch or null single read uncached so the next tick retries and kills them', async () => {
    const rows: GuardProc[] = [
      proc(10, 1, 10, 'Electron'),
      proc(100, 10, 100, 'claude'),
      proc(500, 100, 500, 'bash', 9 * 1024 * 1024)
    ]
    let failed = true
    let now = 1_000_000
    let batchCalls = 0
    const singleCalls: number[] = []
    const kills: string[] = []
    const guard = new ProcessGuard({
      scan: async () => rows,
      environ: async (pid) => {
        singleCalls.push(pid)
        return failed ? null : MARKED
      },
      environBatch: async () => {
        batchCalls++
        return failed ? new Map() : new Map([[500, MARKED]])
      },
      kill: (pid, sig) => {
        kills.push(`${sig} ${pid}`)
        return true
      },
      ledgerPids: () => new Set(),
      backgroundCalls: () => new Set(),
      harnessPids: () => new Set([100]),
      capBytes: () => 8 * 1024 * 1024 * 1024,
      ownPid: 10,
      now: () => now,
      log: () => {}
    })
    guard.observeEvent(bashCall('t1', 'c1', { command: 'vitest' }))
    // Tick 1: both batch (empty) and single fallback (null) fail — must NOT permanently cache pid 500 as unmarked.
    await guard.tick()
    expect(batchCalls).toBe(1)
    expect(singleCalls).toContain(500)
    expect(kills).toEqual([])
    // Tick 2: ps succeeds — pid 500 is retried, recognized, and killed.
    failed = false
    now += 10_000
    await guard.tick()
    expect(batchCalls).toBe(2)
    expect(kills).toEqual(['SIGTERM -500'])
  })

  it('without environBatch (Linux desktop), still catches call children reparented to a user subreaper', async () => {
    const rows: GuardProc[] = [
      proc(10, 1, 10, 'Electron'),
      proc(200, 1, 200, 'systemd --user'),
      proc(500, 200, 500, 'vitest', 9 * 1024 * 1024)
    ]
    const w = world(rows, { 500: MARKED }, { harness: [] })
    w.guard.observeEvent(bashCall('t1', 'c1', { command: 'vitest' }))
    await w.guard.tick()
    expect(w.kills).toEqual(['SIGTERM -500'])
    const v = world(rows, { 500: MARKED }, { harness: [] })
    v.guard.observeEvent(bashCall('t1', 'c1', { command: 'vitest' }))
    await v.guard.callEnded('t1', 'c1')
    expect(v.kills).toEqual(['SIGTERM -500'])
  })

  it('with environBatch (macOS), catches marked children under orphaned wrapBashCommand shells, warm instance roots, and ppid=1 ledger roots', async () => {
    const bashArgs = wrapBashCommand('vitest', 'c1', 't1')
    const rows: GuardProc[] = [
      proc(10, 1, 10, 'Electron'),
      // Orphaned wrapBashCommand shell whose own initial ps -E env is unmarked, with a marked runaway child
      proc(500, 1, 500, bashArgs, 100),
      proc(501, 500, 500, 'vitest', 9 * 1024 * 1024),
      // Orphaned ppid=1 root carrying only callId (no threadId) under a ledger pid
      proc(600, 1, 600, 'helper-daemon', 100),
      proc(601, 600, 600, 'worker', 9 * 1024 * 1024)
    ]
    const environs: Record<number, string> = {
      500: '', // wrapBashCommand exports inside bash after execve
      501: MARKED,
      600: `${INSTANCE_MARK}=inst-1\0`,
      601: `${CALL_MARK}=c2\0`
    }
    const kills: string[] = []
    const guard = new ProcessGuard({
      scan: async () => rows,
      environ: async (pid) => environs[pid] ?? '',
      environBatch: async (procs) => new Map(procs.map((p) => [p.pid, environs[p.pid] ?? ''])),
      kill: (pid, sig) => {
        kills.push(`${sig} ${pid}`)
        return true
      },
      ledgerPids: () => new Set([600]),
      backgroundCalls: () => new Set(),
      harnessPids: () => new Set(),
      capBytes: () => 8 * 1024 * 1024 * 1024,
      ownPid: 10,
      log: () => {}
    })
    guard.observeEvent(bashCall('t1', 'c1', { command: 'vitest' }))
    guard.observeEvent(bashCall('t2', 'c2', { command: 'worker' }))
    await guard.tick()
    expect(kills).toContain('SIGTERM 501')
    expect(kills).toContain('SIGTERM 601')
  })

  it('skips unrelated desktop subtrees and batches environ reads during open calls and killCall', async () => {
    const rows: GuardProc[] = [
      proc(10, 1, 10, 'Electron'),
      proc(100, 10, 100, 'claude'),
      proc(500, 100, 500, 'bash', 100),
      proc(501, 500, 500, 'vitest', 9 * 1024 * 1024),
      proc(2000, 1, 2000, 'Google Chrome'),
      proc(2001, 2000, 2000, 'Google Chrome Helper (Renderer)'),
      proc(2002, 2000, 2000, 'Google Chrome Helper (GPU)')
    ]
    const environs: Record<number, string> = { 500: MARKED, 501: MARKED }
    const batchCalls: number[][] = []
    const singleCalls: number[] = []
    const kills: string[] = []
    const guard = new ProcessGuard({
      scan: async () => rows,
      environ: async (pid) => {
        singleCalls.push(pid)
        return environs[pid] ?? ''
      },
      environBatch: async (procs) => {
        batchCalls.push(procs.map((p) => p.pid))
        return new Map(procs.map((p) => [p.pid, environs[p.pid] ?? '']))
      },
      kill: (pid, sig) => {
        kills.push(`${sig} ${pid}`)
        return true
      },
      ledgerPids: () => new Set(),
      backgroundCalls: () => new Set(),
      harnessPids: () => new Set([100]),
      capBytes: () => 8 * 1024 * 1024 * 1024,
      ownPid: 10,
      log: () => {}
    })
    guard.observeEvent(bashCall('t1', 'c1', { command: 'vitest' }))
    await guard.tick()
    expect(singleCalls).toEqual([])
    expect(batchCalls.flat()).not.toContain(10)
    expect(batchCalls.flat()).not.toContain(100)
    expect(batchCalls.flat()).not.toContain(2001)
    expect(batchCalls.flat()).not.toContain(2002)
    expect(batchCalls.flat()).toContain(501)
    expect(kills).toEqual(['SIGTERM -500'])
  })

  it('catches grandchildren of a marked orphan even after its harness exited', async () => {
    const rows: GuardProc[] = [
      proc(10, 1, 10, 'Electron'),
      proc(500, 1, 500, 'bash', 100),
      proc(501, 500, 500, 'vitest', 100)
    ]
    const w = world(rows, { 500: MARKED, 501: MARKED }, { harness: [] })
    w.guard.observeEvent(bashCall('t1', 'c1', { command: 'vitest' }))
    await w.guard.callEnded('t1', 'c1')
    expect(w.kills).toEqual(['SIGTERM -500'])
  })

  it('paces default start() ticks to GUARD_IDLE_TICK_MS when quiet and GUARD_TICK_MS when active', async () => {
    vi.useFakeTimers()
    try {
      let scans = 0
      const harnesses = new Set<number>()
      const guard = new ProcessGuard({
        scan: async () => {
          scans++
          return []
        },
        environ: async () => '',
        kill: () => true,
        ledgerPids: () => new Set(),
        backgroundCalls: () => new Set(),
        harnessPids: () => harnesses,
        capBytes: () => 8 * 1024 ** 3,
        ownPid: 10,
        log: () => {}
      })
      guard.start()
      await vi.advanceTimersByTimeAsync(GUARD_TICK_MS + 1000)
      expect(scans).toBe(0)
      await vi.advanceTimersByTimeAsync(GUARD_IDLE_TICK_MS)
      expect(scans).toBe(1)
      harnesses.add(100)
      await vi.advanceTimersByTimeAsync(GUARD_IDLE_TICK_MS)
      const afterActive = scans
      await vi.advanceTimersByTimeAsync(GUARD_TICK_MS + 100)
      expect(scans).toBe(afterActive + 1)
      guard.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shortens an armed idle timer immediately when a Bash call opens', async () => {
    vi.useFakeTimers()
    try {
      let scans = 0
      const guard = new ProcessGuard({
        scan: async () => {
          scans++
          return []
        },
        environ: async () => '',
        kill: () => true,
        ledgerPids: () => new Set(),
        backgroundCalls: () => new Set(),
        harnessPids: () => new Set(),
        capBytes: () => 8 * 1024 ** 3,
        ownPid: 10,
        log: () => {}
      })
      guard.start()
      // Armed for 30s idle; after 5s a Bash call opens -> must reschedule to GUARD_TICK_MS (10s), not wait 25s more.
      await vi.advanceTimersByTimeAsync(5_000)
      expect(scans).toBe(0)
      guard.observeEvent(bashCall('t1', 'c1', { command: 'sleep 30' }))
      await vi.advanceTimersByTimeAsync(GUARD_TICK_MS + 100)
      expect(scans).toBe(1)
      guard.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not delay an almost-due idle tick and also wakes on running status', async () => {
    vi.useFakeTimers()
    try {
      let scans = 0
      const guard = new ProcessGuard({
        scan: async () => {
          scans++
          return []
        },
        environ: async () => '',
        kill: () => true,
        ledgerPids: () => new Set(),
        backgroundCalls: () => new Set(),
        harnessPids: () => new Set(),
        capBytes: () => 8 * 1024 ** 3,
        ownPid: 10,
        log: () => {}
      })
      guard.start()
      // 25s into the 30s idle timer (only 5s left): waking must NOT push the tick out to +10s.
      await vi.advanceTimersByTimeAsync(25_000)
      expect(scans).toBe(0)
      guard.observeEvent(row('t1', { type: 'status', status: 'running' }))
      await vi.advanceTimersByTimeAsync(5_100)
      expect(scans).toBe(1)
      // On the next idle timer (30s armed), a running status after 2s DOES shorten it to 10s.
      await vi.advanceTimersByTimeAsync(2_000)
      guard.observeEvent(row('t1', { type: 'status', status: 'running' }))
      await vi.advanceTimersByTimeAsync(GUARD_TICK_MS + 100)
      expect(scans).toBe(2)
      guard.stop()
    } finally {
      vi.useRealTimers()
    }
  })
})
