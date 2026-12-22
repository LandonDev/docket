/**
 * A busy box still answers its window: an isolated server (its own temp data
 * dir and database, ephemeral ports, no shim, no harness; never the live
 * service) seeded as the box was on the night of 2026-12-21 (two masters'
 * batches, about fifty threads at work, each with a subagent, thousands of
 * idle rows), fed the rows those threads wrote, while a window's socket pings
 * and asks what a window asks.
 *
 *   /tmp/r7-heavy.sh bun --preload ./scripts/lib/electron-stub.ts scripts/proof-box-reach.ts --out /tmp/box-reach-<label>.json
 *     [--idle 3000] [--batch 105] [--running 25] [--said 12] [--sockets 8] [--rate 1] [--measure-s 30]
 *     [--burn 0..4] [--profile <dir>]
 *
 * The rows, per thread at work per second at --rate 1 (counted from the
 * host's own table for ten minutes of that night: 57 thinking, 7 text, 5 tool
 * calls and 2 results a second over 49 threads): 1.2 thinking, 0.15 text,
 * 0.1 tool calls with their results, and 0.5 context readings (never stored).
 * A subagent writes at half its parent's rate. Each batch thread has --said status lines behind it, so a master's
 * run record (written at the batch's first move, then once a minute: measure 70 s to hold one) reads a real timeline.
 *
 * The window: one socket focused on a thread at work, `away.get` every
 * 250 ms (the request a window's heartbeat sends, lib/connection/supervisor.ts),
 * `reviews.list`, `session.focus` and `batch.board` every 5 s (the whole list once, on connect); the other
 * --sockets only listen, as a phone or a peer's link does. Every socket counts
 * the frames it is sent.
 *
 * Reports: the server loop's worst and mean stall (a 10 ms timer's lateness,
 * read in the server's process), the ping's 50th and 99th percentile and
 * worst, push frames a second on the window's socket and on a listener's, and
 * how many metas the registry made a second (what the stall log's `pushes=`
 * counts per socket). --profile writes a CPU profile of the server there.
 *
 * --burn N (4 at most, 60 s at most): N busy loops beside the server, all on
 * the box's last two cores. Never while /tmp/r7-landing.hold exists.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, loadavg, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import type { AgentEvent } from '../src/shared/events'

const HERE = dirname(fileURLToPath(import.meta.url))
const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const num = (name: string, fallback: number): number => Number(arg(name) ?? fallback)
const BURN_MAX = 4
const BURN_MAX_MS = 60_000
const HOLD = '/tmp/r7-landing.hold'

const percentile = (sorted: number[], p: number): number => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((sorted.length * p) / 100))] : 0)
const round1 = (n: number): number => Math.round(n * 10) / 10

if (process.argv.includes('--serve')) await serve()
else await main()

interface Seed {
  focused: string
  masters: string[]
  working: string[]
  sessions: number
  seedMs: number
}

/** The isolated server and its threads' rows: one READY line, a LAG line a second, until stdin closes. */
async function serve(): Promise<void> {
  for (const key of Object.keys(process.env)) if (key.startsWith('TEMP_CODE_HUB_') || key.startsWith('TEMP_CODE_APNS_')) delete process.env[key]
  const { configure } = await import('aliax-core')
  const { startServer } = await import('../src/main/server/index')
  const { stubHarness } = await import('./lib/connectProbe')
  const { batchRowMidRun } = await import('./lib/ios-seeds')
  const root = mkdtempSync(join(tmpdir(), 'tc-box-reach-'))
  process.env.TEMP_CODE_WARM_HARNESS = '0'
  configure({
    dataDir: join(root, 'aliax'),
    fetch: async (url) => {
      throw new Error(`unexpected fetch ${url}`)
    },
    secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
    appName: 'temp-code-box-reach'
  })
  const server = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root })
  stubHarness(server)
  const registry = server.registry
  const started = performance.now()
  const repo = join(root, 'repo')
  mkdirSync(repo, { recursive: true })
  writeFileSync(join(repo, 'README.md'), '# reach\n')
  execFileSync('git', ['-C', repo, 'init', '-q'], { stdio: 'ignore' })
  const workspace = await registry.createWorkspace(repo, 'reach')
  const project = await registry.createProject(workspace.id, 'reach', 'local')
  const base = { provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', agentType: 'implementer', permission: 'auto', projectId: project.id } as const
  // A row the store refused (under bun its one writer can find the file locked by a boot sweep's own connection) is
  // counted and left out, never the end of the run.
  let refused = 0
  const append = (id: string, event: AgentEvent): void => {
    try {
      registry.append(id, event)
    } catch {
      refused++
    }
  }

  // The idle rows, over six projects as his are (the largest threads folder on the box holds 4,958 mirrors): a
  // mirror's write reads its whole folder, so one folder of every row would cost what no real one does.
  const idle = num('--idle', 3000)
  const others: string[] = []
  for (let p = 1; p < 6; p++) {
    const dir = join(root, `repo-${p}`)
    mkdirSync(dir, { recursive: true })
    execFileSync('git', ['-C', dir, 'init', '-q'], { stdio: 'ignore' })
    others.push((await registry.createProject((await registry.createWorkspace(dir, `reach-${p}`)).id, `reach-${p}`, 'local')).id)
  }
  for (let i = 0; i < idle; i++) await registry.create({ ...base, projectId: i % 6 ? others[(i % 6) - 1] : project.id, id: `idle-${i}`, threadType: 'chat', title: `Old thread ${i}` })
  const perBatch = num('--batch', 105)
  const said = num('--said', 12)
  const runningPer = num('--running', 25)
  const masters: string[] = []
  const working: { id: string; rate: number }[] = []
  for (let m = 0; m < 2; m++) {
    const masterId = `master-${m}`
    masters.push(masterId)
    await registry.create({ ...base, id: masterId, threadType: 'chat', title: `Batch ${m}` })
    registry.setMaster(masterId, true)
    append(masterId, { type: 'user-text', text: 'Run the batch.' })
    const children: string[] = []
    for (let c = 0; c < perBatch; c++) {
      const id = `m${m}-child-${c}`
      children.push(id)
      await registry.create({ ...base, id, threadType: 'implementation', title: `Part ${c} of batch ${m}`, masterId, startedBy: masterId })
      append(id, { type: 'user-text', text: 'Do the part.', newPass: true })
      // What it posted so far: the lines of the master's timeline, which its run record reads whole each minute.
      for (let n = 0; n < said; n++) append(id, { type: 'status-update', line: `Part ${c}: step ${n + 1} of ${said} is in.` })
      if (c < runningPer) {
        append(id, { type: 'status', status: 'running' })
        working.push({ id, rate: 1 })
        const sub = `${id}-sub`
        await registry.create({ ...base, id: sub, parentId: id, agentType: 'explorer', threadType: 'chat', title: `Read for part ${c}` })
        append(sub, { type: 'user-text', text: 'Read it.' })
        append(sub, { type: 'status', status: 'running' })
        working.push({ id: sub, rate: 0.5 })
      } else {
        append(id, { type: 'turn-complete' })
        append(id, { type: 'status', status: 'idle' })
      }
    }
    server.batches.seedRow(batchRowMidRun(masterId, { landed: children.slice(runningPer, runningPer + 20), pending: children.slice(0, runningPer) }, Date.now()))
    append(masterId, { type: 'status', status: 'watching' })
  }
  const seed: Seed = { focused: working[0].id, masters, working: working.map((w) => w.id), sessions: registry.listRaw({ archived: undefined }).length, seedMs: Math.round(performance.now() - started) }

  // What the registry makes for its listeners: each meta is one frame's worth to every socket's coalescer.
  let metas = 0
  let rows = 0
  registry.onMeta(() => void metas++)
  registry.onEvent(() => void rows++)

  // The threads' rows, on a 50 ms tick; a fixed sequence, so two runs feed the same rows.
  let state = 0x9e3779b9
  const random = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
  const rate = num('--rate', 1)
  const TICK_MS = 50
  const openCalls = new Map<string, { callId: string; due: number }[]>()
  let serial = 0
  let feeding = false
  const feed = setInterval(() => {
    if (!feeding) return
    const now = Date.now()
    for (const { id, rate: own } of working) {
      const p = (perSecond: number): boolean => random() < (perSecond * rate * own * TICK_MS) / 1000
      if (p(1.2)) append(id, { type: 'thinking', text: 'The lane holds the read while the loop lags, so the next step is to find who asks. ', delta: true, msgId: `m${serial >> 6}`, blockIndex: 0 })
      if (p(0.15)) append(id, { type: 'assistant-text', text: 'It waits behind the walk. '.repeat(4), delta: true, msgId: `t${serial >> 6}`, blockIndex: 1 })
      if (p(0.5)) append(id, { type: 'context', tokens: 40_000 + (serial % 5000), window: 200_000 })
      if (p(0.1)) {
        const callId = `c${serial}`
        append(id, { type: 'tool-call', callId, name: serial % 3 ? 'Read' : 'Bash', input: serial % 3 ? { file_path: `src/file${serial % 40}.ts` } : { command: 'bun x vitest run src/lane.test.ts', description: 'Run the lane tests' } })
        const list = openCalls.get(id) ?? []
        list.push({ callId, due: now + 500 + Math.floor(random() * 2500) })
        openCalls.set(id, list)
      }
      const calls = openCalls.get(id)
      if (calls?.length && calls[0].due <= now) append(id, { type: 'tool-result', callId: calls.shift()!.callId, output: 'export const lane = true\n'.repeat(40), isError: false })
      serial++
    }
  }, TICK_MS)

  // The loop's own stall: a 10 ms timer's lateness, by second.
  let last = performance.now()
  let worst = 0
  let sum = 0
  let ticks = 0
  const lag = setInterval(() => {
    const now = performance.now()
    const late = Math.max(0, now - last - 10)
    last = now
    worst = Math.max(worst, late)
    sum += late
    ticks++
  }, 10)
  const report = setInterval(() => {
    process.stdout.write(`REACH-LAG ${JSON.stringify({ maxMs: Math.round(worst * 10) / 10, meanMs: ticks ? Math.round((sum / ticks) * 100) / 100 : 0, metas, rows, refused })}\n`)
    worst = 0
    sum = 0
    ticks = 0
    metas = 0
    rows = 0
  }, 1000)

  let closing = false
  const close = async (): Promise<void> => {
    if (closing) return
    closing = true
    for (const t of [feed, lag, report]) clearInterval(t)
    await Promise.race([server.close().catch(() => {}), new Promise((r) => setTimeout(r, 5_000))])
    rmSync(root, { recursive: true, force: true })
    process.exit(0)
  }
  process.on('SIGTERM', close)
  process.on('SIGINT', close)
  process.stdin.on('end', close)
  createInterface({ input: process.stdin }).on('line', (line) => {
    if (line === 'feed') feeding = true
    if (line === 'quiet') feeding = false
  })
  process.stdout.write(`REACH-READY ${JSON.stringify({ port: server.port, seed })}\n`)
}

async function main(): Promise<void> {
  const out = arg('--out')
  if (!out) {
    console.error('usage: proof-box-reach.ts --out <summary.json> [--idle 3000] [--batch 105] [--running 25] [--said 12] [--sockets 8] [--rate 1] [--measure-s 30] [--burn 0..4] [--profile <dir>]')
    process.exit(2)
  }
  const burn = Math.min(BURN_MAX, Math.max(0, num('--burn', 0)))
  const measureMs = Math.min(num('--measure-s', 30) * 1000, burn ? BURN_MAX_MS - 5_000 : 300_000)
  if (burn && existsSync(HOLD)) {
    console.error(`a landing holds the box (${HOLD}): no load now`)
    process.exit(2)
  }
  const { openClient } = await import('./lib/connectProbe')
  const total = availableParallelism()
  const coreList = `${Math.max(0, total - 2)}-${total - 1}`
  const profileDir = arg('--profile')
  const passed = ['--idle', '--batch', '--running', '--rate', '--said'].flatMap((name) => (arg(name) ? [name, arg(name)!] : []))
  const serveArgs = [...(profileDir ? ['--cpu-prof', '--cpu-prof-dir', profileDir] : []), '--preload', join(HERE, 'lib', 'electron-stub.ts'), fileURLToPath(import.meta.url), '--serve', ...passed]
  const [cmd, args] = burn ? ['taskset', ['-c', coreList, process.execPath, ...serveArgs]] : [process.execPath, serveArgs]
  const burners: ChildProcess[] = []
  let child: ChildProcess | null = null
  const stopBurners = (): void => {
    for (const b of burners.splice(0)) {
      try {
        process.kill(-b.pid!, 'SIGKILL')
      } catch {
        b.kill('SIGKILL')
      }
    }
  }
  const stopAll = (): void => {
    stopBurners()
    if (child?.pid && child.exitCode === null) child.kill('SIGKILL')
  }
  process.on('exit', stopAll)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
    process.on(signal, () => {
      stopAll()
      process.exit(130)
    })

  const log = createWriteStream(`${out}.server.log`)
  child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, TEMP_CODE_REMOTE_PORT: '0' } })
  child.stderr!.pipe(log)
  const lags: { maxMs: number; meanMs: number; metas: number; rows: number; refused: number }[] = []
  let measuring = false
  let quiet = 0
  let backfilled = false
  const ready = await new Promise<{ port: number; seed: Seed }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the server did not come up in 600 s')), 600_000)
    createInterface({ input: child!.stdout! }).on('line', (line) => {
      if (line.startsWith('REACH-READY ')) {
        clearTimeout(timer)
        resolve(JSON.parse(line.slice('REACH-READY '.length)))
      } else if (line.startsWith('REACH-LAG ')) {
        const lag = JSON.parse(line.slice('REACH-LAG '.length)) as (typeof lags)[number]
        quiet = lag.maxMs < 30 && lag.metas === 0 ? quiet + 1 : 0
        if (measuring) lags.push(lag)
      } else {
        if (line.includes('mirror-backfill done')) backfilled = true
        log.write(line + '\n')
      }
    })
    child!.on('exit', (code) => reject(new Error(`the server exited (${code}) before it was ready; see ${out}.server.log`)))
  })
  const url = `ws://127.0.0.1:${ready.port}`
  const { seed } = ready

  // The sockets: the window's, and the listeners (a phone, a peer's link).
  const frames = { window: new Map<string, number>(), listener: new Map<string, number>() }
  const count = (into: Map<string, number>) => (frame: { push?: string }) => {
    if (measuring && frame.push) into.set(frame.push, (into.get(frame.push) ?? 0) + 1)
  }
  const window = await openClient(url, 30_000, { onPush: count(frames.window) })
  const sockets = Math.max(1, num('--sockets', 8))
  const listeners = []
  for (let i = 1; i < sockets; i++) listeners.push(await openClient(url, 30_000, i === 1 ? { onPush: count(frames.listener) } : {}))
  await window.request('session.list', {}, 60_000)
  await window.request('session.focus', { sessionId: seed.focused, shown: seed.focused }, 10_000)
  await window.request('session.events', { sessionId: seed.focused, afterSeq: 0, tail: 300, subscribe: true }, 10_000)
  for (const masterId of seed.masters) await window.request('batch.board', { masterId }, 10_000)

  // The seed's own work ends first (boot's mirror sweep writes a file for each seeded row and reads its folder each
  // time: a minute of work a host that has run a while does not owe): the sweep's own last line, then three quiet
  // seconds in a row, ten minutes at most.
  const settled = Date.now()
  quiet = 0
  while ((!backfilled || quiet < 3) && Date.now() - settled < 600_000) await new Promise((r) => setTimeout(r, 500))
  const settleMs = Date.now() - settled
  child.stdin!.write('feed\n')
  if (burn) {
    for (let i = 0; i < burn; i++) {
      const b = spawn('taskset', ['-c', coreList, 'timeout', '-s', 'KILL', String(BURN_MAX_MS / 1000), 'sh', '-c', 'while :; do :; done'], { detached: true, stdio: 'ignore' })
      burners.push(b)
    }
    setTimeout(stopBurners, BURN_MAX_MS).unref()
  }
  // Five seconds for the rows to reach their rate, then the measure.
  await new Promise((r) => setTimeout(r, 5_000))
  measuring = true
  const pings: number[] = []
  const asks = new Map<string, number[]>()
  let lost = 0
  const end = Date.now() + measureMs
  const pinger = (async () => {
    while (Date.now() < end) {
      const t = await window.request('away.get', {}, 20_000)
      if (t.frame) pings.push(t.ms)
      else lost++
      await new Promise((r) => setTimeout(r, 250))
    }
  })()
  const asker = (async () => {
    // What a window asks while it is open on a master (the whole list is asked on connect alone, above).
    const each: [string, unknown][] = [
      ['reviews.list', { scope: 'master', id: seed.masters[0] }],
      ['session.focus', { sessionId: seed.focused, shown: seed.focused }],
      ['batch.board', { masterId: seed.masters[0] }]
    ]
    while (Date.now() < end) {
      for (const [method, params] of each) {
        const t = await window.request(method, params, 20_000)
        asks.set(method, [...(asks.get(method) ?? []), t.frame ? t.ms : 20_000])
      }
      await new Promise((r) => setTimeout(r, 5_000))
    }
  })()
  await Promise.all([pinger, asker])
  measuring = false
  stopBurners()
  const load = loadavg()[0]

  const seconds = measureMs / 1000
  pings.sort((a, b) => a - b)
  const perSecond = (map: Map<string, number>): Record<string, number> => Object.fromEntries([...map].map(([k, n]) => [k, round1(n / seconds)]))
  const sumOf = (map: Map<string, number>): number => round1([...map.values()].reduce((a, b) => a + b, 0) / seconds)
  const summary = {
    at: new Date().toISOString(),
    seed: { sessions: seed.sessions, working: seed.working.length, masters: seed.masters.length, seedMs: seed.seedMs, settleMs },
    sockets,
    rate: num('--rate', 1),
    burn,
    load: round1(load),
    seconds,
    loop: { maxMs: Math.max(0, ...lags.map((l) => l.maxMs)), meanMs: round1(lags.reduce((a, l) => a + l.meanMs, 0) / Math.max(1, lags.length)), secondsOver100: lags.filter((l) => l.maxMs >= 100).length },
    ping: { n: pings.length, lost, p50: round1(percentile(pings, 50)), p99: round1(percentile(pings, 99)), max: round1(pings.at(-1) ?? 0) },
    // Fewer lag lines than seconds means the server's loop was stopped for whole seconds (or it died: see the log).
    server: { lagLines: lags.length, rowsRefused: lags.at(-1)?.refused ?? 0, exited: child.exitCode },
    made: { metasPerSecond: round1(lags.reduce((a, l) => a + l.metas, 0) / Math.max(1, lags.length)), rowsPerSecond: round1(lags.reduce((a, l) => a + l.rows, 0) / Math.max(1, lags.length)) },
    wire: { windowFramesPerSecond: sumOf(frames.window), window: perSecond(frames.window), listenerFramesPerSecond: sumOf(frames.listener), listener: perSecond(frames.listener) },
    asks: Object.fromEntries([...asks].map(([k, v]) => [k, { n: v.length, maxMs: round1(Math.max(...v)), meanMs: round1(v.reduce((a, b) => a + b, 0) / v.length) }]))
  }
  writeFileSync(out, JSON.stringify(summary, null, 2) + '\n')
  console.log(JSON.stringify(summary, null, 2))
  window.close()
  for (const l of listeners) l.close()
  child.stdin!.end()
  await new Promise((r) => setTimeout(r, profileDir ? 4_000 : 1_500))
  stopAll()
  process.exit(0)
}
