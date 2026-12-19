/**
 * The drain before an update's restart, end to end in one process (docs/agents/linux-agent-host.md "The drain
 * before a restart"). An isolated host of its own: a scratch database and data folder, a scratch deploy-trigger
 * folder, no window, no Electron, no hub, no account, nothing of the box's service. Ten scripted threads (a driver
 * that runs tool calls whose lengths are drawn from the box's own record, scaled down) are mid-turn when an update
 * comes; the real `drain_before_restart` of scripts/box/box-update-lib.sh runs in bash as the updater, and its
 * return is the restart's moment. The restart's stand-in is the one the service's stop and boot make: the shutdown
 * records the ledger, the process's harnesses die, a fresh registry opens the same database and the BootResumer
 * brings the threads back.
 *
 * Two runs on the same seed: before (no drain: the restart comes when the update asks) and after (the drain). Counted
 * in each: the turns the restart cut inside a tool call, and the line each thread reads when it goes on.
 *
 * Run: env -u ELECTRON_RUN_AS_NODE NODE_ENV=production bun --preload scripts/lib/electron-stub.ts scripts/prove-update-drain.ts
 * Scale: TC_DRAIN_SCALE (default 20: one real second is 50 ms; the five-minute window is 15 s).
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { openDb, Store } from '../src/main/server/db'
import { BUILT_IN_DRIVERS } from '../src/main/server/drivers'
import type { DriverCtx, DriverHandle, HarnessDriver } from '../src/main/server/drivers/types'
import { BootResumer } from '../src/main/server/resumeAfterBoot'
import { SessionRegistry } from '../src/main/server/sessions'
import { DrainDoor, UpdateDrain } from '../src/main/server/updateDrain'
import { DRAIN_CEILING_DEFAULT_MIN, DRAIN_WINDOW_DEFAULT_S } from '../src/shared/updateDrain'

const SCALE = Number(process.env.TC_DRAIN_SCALE || 20)
const THREADS = 10
const LIB = resolve(__dirname, 'box/box-update-lib.sh')
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** A tool call's length in real seconds, by its quantile on the box's record (10 days to 2026-12-19, 151,667 calls). */
const QUANTILES: [number, number][] = [[0, 0.05], [0.5, 0.3], [0.9, 10.4], [0.95, 17.2], [0.99, 129], [0.999, 471], [1, 900]]
function callSeconds(u: number): number {
  for (let i = 1; i < QUANTILES.length; i++) {
    const [q1, v1] = QUANTILES[i]!
    const [q0, v0] = QUANTILES[i - 1]!
    if (u <= q1) return v0 + ((u - q0) / (q1 - q0)) * (v1 - v0)
  }
  return 900
}
/** A seeded generator, so both runs see the same work. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

type Run = { open: Map<string, string>; sent: Map<string, string[]>; booted: Set<string> }

/** The scripted harness: each send runs a turn of 12 to 30 tool calls, each its drawn length, a short model pause
 *  between two, then ends. A disposed harness stops where it stands, as a killed process does. */
function scripted(run: Run, seed: number): HarnessDriver {
  return {
    id: 'claude',
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
      const id = ctx.session.id
      run.booted.add(id)
      let alive = true
      const random = rng(seed + [...id].reduce((a, c) => a + c.charCodeAt(0), 0))
      const turn = async (): Promise<void> => {
        ctx.emit({ type: 'status', status: 'running' })
        const calls = 12 + Math.floor(random() * 18)
        for (let i = 0; i < calls && alive; i++) {
          await sleep((200 + random() * 1800) / SCALE)
          if (!alive) return
          const callId = `${id}-${Date.now()}-${i}`
          ctx.emit({ type: 'tool-call', callId, name: 'Bash', input: { command: 'work' } })
          run.open.set(id, callId)
          await sleep((callSeconds(random()) * 1000) / SCALE)
          if (!alive) return
          run.open.delete(id)
          ctx.emit({ type: 'tool-result', callId, output: 'ok', isError: false })
        }
        if (!alive) return
        ctx.emit({ type: 'turn-complete', costUsd: 0, inputTokens: 0, outputTokens: 0 } as never)
        ctx.emit({ type: 'status', status: 'idle' })
      }
      return {
        send: async (text: string) => {
          run.sent.set(id, [...(run.sent.get(id) ?? []), text])
          void turn()
        },
        interrupt: () => {},
        alive: () => alive,
        dispose: async () => {
          alive = false
        }
      }
    }
  } as HarnessDriver
}

/** box-update's ask, as bash runs it: resolves when it returns (the restart's moment). */
function updater(deployDir: string, dataDir: string): Promise<string> {
  return new Promise((done) => {
    const child = spawn('bash', ['-c', `set -Eeuo pipefail; source '${LIB}'; drain_before_restart v1.0.999 '${dataDir}'`], {
      env: { ...process.env, TEMP_CODE_DEPLOY_DIR: deployDir, BOX_DRAIN_ACK_SECONDS: '5', BOX_DRAIN_MAX_SECONDS: String(Math.ceil((DRAIN_CEILING_DEFAULT_MIN * 60 + 300) / SCALE)) }
    })
    let out = ''
    child.stdout.on('data', (c) => (out += String(c)))
    child.stderr.on('data', (c) => (out += String(c)))
    child.on('close', () => done(out))
  })
}

async function once(label: string, drain: boolean, seed: number): Promise<{ cut: number; parked: number; resumed: number; lines: Record<string, number>; tookS: number }> {
  const root = mkdtempSync(join(tmpdir(), `tc-drain-proof-${label}-`))
  const dataDir = join(root, 'data')
  const deployDir = join(root, 'deploy')
  for (const d of [dataDir, deployDir, join(root, 'work')]) await Bun.write(join(d, '.keep'), '')
  const run: Run = { open: new Map(), sent: new Map(), booted: new Set() }
  ;(BUILT_IN_DRIVERS as Record<string, HarnessDriver>).claude = scripted(run, seed)
  const store = new Store(openDb(join(dataDir, 'app.db')))
  let registry = new SessionRegistry(store)
  const ids: string[] = []
  for (let i = 0; i < THREADS; i++) {
    const s = await registry.create({ cwd: join(root, 'work'), provider: 'claude', title: `Scripted ${i + 1}`, permission: 'auto' } as never)
    await registry.send(s.id, `Scripted task ${i + 1}`)
    ids.push(s.id)
  }
  // The update comes while every thread is mid-turn.
  await sleep(6000 / SCALE)
  const midTurn = ids.filter((id) => ['running', 'starting'].includes(store.getSession(id)?.status ?? '')).length
  let startedAt = 0
  let door: DrainDoor | null = null
  let updaterSaid = ''
  const t0 = Date.now()
  if (drain) {
    const updateDrain = new UpdateDrain({
      threads: () => registry.drainThreads(),
      park: (id, jobs) => registry.parkForUpdate(id, jobs, startedAt),
      resume: (id) => registry.resumeParked(id),
      holds: () => [],
      closeAdmission: (closed) => {
        if (closed) startedAt = Date.now()
        registry.closeTurns(closed)
      },
      times: () => ({ windowMs: (DRAIN_WINDOW_DEFAULT_S * 1000) / SCALE, ceilingMs: (DRAIN_CEILING_DEFAULT_MIN * 60_000) / SCALE }),
      onFact: (_fact, line) => door?.state(line),
      tickMs: 50
    })
    registry.onCallEnded = (id) => updateDrain.callEnded(id)
    door = new DrainDoor(deployDir, dataDir, updateDrain, { pollMs: 100 })
    door.start()
    updaterSaid = await updater(deployDir, dataDir)
    updateDrain.dispose()
    door.dispose()
  }
  const tookS = ((Date.now() - t0) / 1000) * SCALE
  // The restart: the shutdown's record, then every harness dies with the process.
  const cutIds = [...run.open.keys()]
  registry.recordForResume()
  await registry.close()
  run.open.clear()
  registry = new SessionRegistry(store)
  run.sent.clear()
  const result = await new BootResumer({ store, registry, gapMs: 0 }).run()
  const lines: Record<string, number> = {}
  for (const id of ids) {
    const nudge = run.sent.get(id)?.at(-1) ?? ''
    const kind = nudge.includes('Your turn was parked for it between two steps')
      ? 'parked line'
      : nudge.includes('The host restarted during your turn')
        ? 'cut line'
        : nudge
          ? 'other line'
          : 'not resumed (its turn had ended)'
    lines[kind] = (lines[kind] ?? 0) + 1
  }
  console.log(`\n== ${label}: ${midTurn} of ${THREADS} threads mid-turn when the update came`)
  if (updaterSaid) console.log(updaterSaid.trim().split('\n').map((l) => `   updater: ${l}`).join('\n'))
  console.log(`   restart after ${Math.round(tookS)} s (real time): ${cutIds.length} turns cut inside a tool call; ${result.resumed.length} resumed`)
  console.log(`   lines read on resuming: ${JSON.stringify(lines)}`)
  await registry.close()
  rmSync(root, { recursive: true, force: true })
  return { cut: cutIds.length, parked: lines['parked line'] ?? 0, resumed: result.resumed.length, lines, tookS }
}

const seeds = (process.env.TC_DRAIN_SEEDS || '1,2,3').split(',').map(Number)
const before: number[] = []
const after: number[] = []
for (const seed of seeds) {
  before.push((await once(`before, seed ${seed}`, false, seed)).cut)
  after.push((await once(`after, seed ${seed}`, true, seed)).cut)
}
const sum = (a: number[]): number => a.reduce((x, y) => x + y, 0)
console.log(`\n== turns cut inside a tool call over ${seeds.length} updates of ${THREADS} threads: before ${sum(before)} (${before.join(', ')}), after ${sum(after)} (${after.join(', ')})`)
process.exit(0)
