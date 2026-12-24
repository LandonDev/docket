/**
 * How long a batch's end takes, by the clock, with stand-ins for the work: the real engine (batch.ts), the real
 * drain and its door (updateDrain.ts) and box-update's own ask in bash (scripts/box/box-update-lib.sh), over scratch
 * folders. Gate, release, deploy and publish only sleep for their real medians, at `SCALE` real milliseconds a
 * minute. The deploy closes the engine and opens a new one over the same rows, as its restart of the box does.
 * Nothing is built, published or deployed. The runs share the clock, so all of them take as long as one.
 *
 *   node_modules/.bin/vite-node --config vitest.config.ts scripts/bench-batch-end.ts
 *   SCALE=6000 RUNS=3 PUBLISH=7.8 DEPLOY=6.1 (minutes) set another case
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { loadavg, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { DeployStatus, HostLogPush } from '../src/shared/contract-host'
import type { SessionMeta } from '../src/shared/events'
import { Batches, SIDE_BY_SIDE_SETTING, type BatchesDeps } from '../src/main/server/batch'
import { GateQueue } from '../src/main/server/gateQueue'
import { DrainDoor, UpdateDrain } from '../src/main/server/updateDrain'

const num = (name: string, fallback: number): number => Number(process.env[name] ?? fallback)
const SCALE = num('SCALE', 6000)
const MINUTES = { gate: num('GATE', 4), release: num('RELEASE', 8.2), deploy: num('DEPLOY', 6.1), publish: num('PUBLISH', 7.8) }
/** The part of a deploy that is over when it restarts the box: 6m49s of 6m57s in the box's last one. */
const BEFORE_RESTART = 0.98
const LIB = resolve(__dirname, 'box/box-update-lib.sh')
const HEAD = 'c0ffee0000000000000000000000000000000000'
const sleep = (minutes: number): Promise<void> => new Promise((r) => setTimeout(r, minutes * SCALE))

async function end(sideBySide: boolean): Promise<{ minutes: number; held: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'batch-end-'))
  const data = mkdtempSync(join(tmpdir(), 'batch-end-data-'))
  const settings = new Map<string, string>()
  if (!sideBySide) settings.set(SIDE_BY_SIDE_SETTING, 'off')
  const thread = (id: string, patch: Partial<SessionMeta>): SessionMeta => ({ id, parentId: null, archived: false, createdAt: 1, status: 'idle', title: id, projectId: 'p', threadType: 'implementation', ...patch }) as SessionMeta
  const threads = new Map([thread('m', { isMaster: true }), thread('a', { masterId: 'm' })].map((s) => [s.id, s]))
  let status: DeployStatus = { job: 'deploy', phase: 'idle', target: null, startedAt: null, finishedAt: null, exit: null, stoppable: false, installed: true, installHint: '', version: '1.0.1' }
  const hears = new Map<number, (push: HostLogPush) => void>()
  let held = ''
  let host: { batches: Batches; close: () => void }

  const deps: BatchesDeps = {
    registry: {
      batchChildren: () => [threads.get('a')!],
      get: (id) => threads.get(id) ?? null,
      getProject: () => ({ id: 'p', workspaceId: 'w', name: 'p', mode: 'local', branch: 'master', cwd: dir, archived: false, createdAt: 1 }),
      append: () => {},
      hasCompletedTurn: () => true,
      onMeta: () => () => {},
      onRemoved: () => () => {}
    },
    store: {
      getSetting: (k) => settings.get(k) ?? null,
      setSetting: (k, v) => void (v === null ? settings.delete(k) : settings.set(k, v)),
      settingsWithPrefix: (p) => new Map([...settings].filter(([k]) => k.startsWith(p)))
    },
    runGate: async (o) => {
      const ms = MINUTES[o.step === 'gate' ? 'gate' : 'release']
      await sleep(ms)
      const log = o.step === 'gate' ? '✓ typecheck 1s passed' : `pushed master at ${HEAD} and release-2 to origin\nreleased v2 (tag release-2, package.json 1.0.2)`
      return { ok: true, log, ms: ms * 60_000, exitCode: 0 }
    },
    branchOf: async () => 'master',
    revParse: async () => HEAD,
    missingFrom: async () => [],
    publish: {
      resolveMac: () => 'mac',
      start: (_id, args) => ({ done: sleep(MINUTES.publish).then(() => ({ ok: true, exit: 0, version: args.version, text: '' })), stop: async () => {} })
    },
    deploy: {
      status: () => status,
      subscribe: (connection, send) => (hears.set(connection, send), () => void hears.delete(connection)),
      deploy: async (ref, id) => {
        status = { ...status, phase: 'running', target: ref, startedAt: 1, exit: null, id: id ?? null }
        void (async () => {
          await sleep(MINUTES.deploy * BEFORE_RESTART)
          held = await ask(dir, data)
          // The restart: the engine goes, and a new one reads the rows.
          host.close()
          host = open()
          await host.batches.resumeAfterBoot()
          await sleep(MINUTES.deploy * (1 - BEFORE_RESTART))
          status = { ...status, phase: 'done', finishedAt: 2, exit: 0 }
          for (const hear of [...hears.values()]) hear({ push: 'host-log', job: 'deploy', status })
        })()
        return status
      }
    }
  }
  const open = (): { batches: Batches; close: () => void } => {
    const batches = new Batches({ ...deps, queue: new GateQueue() })
    const drain = new UpdateDrain({ threads: () => [], park: async () => {}, resume: async () => {}, holds: () => batches.heldSteps(), closeAdmission: () => {}, times: () => ({ windowMs: 1000, ceilingMs: 20 * SCALE }), tickMs: 50 })
    const door = new DrainDoor(dir, data, drain, { pollMs: 50 })
    door.start()
    return { batches, close: () => (batches.dispose(), door.dispose(), drain.dispose()) }
  }
  host = open()
  const step = (kind: 'land' | 'gate' | 'release' | 'deploy' | 'publish') => ({ id: kind, name: kind, kind })
  host.batches.setRules('m', { steps: [step('land'), step('gate'), step('release'), step('deploy'), step('publish')] })
  host.batches.landed({ session: threads.get('a')!, branch: 'a', target: 'master', sha: HEAD, subjects: ['a'] })
  const began = performance.now()
  void host.batches.review('m')
  while (host.batches.get('m').finishedAt === null) {
    const red = host.batches.get('m').steps.find((s) => s.status === 'failed')
    if (red) throw new Error(`${red.name}: ${red.detail}`)
    await new Promise((r) => setTimeout(r, 20))
  }
  const minutes = (performance.now() - began) / SCALE
  host.close()
  for (const d of [dir, data]) rmSync(d, { recursive: true, force: true })
  return { minutes, held }
}

/** box-update's ask before its restart, run for real; its last line. */
function ask(dir: string, data: string): Promise<string> {
  return new Promise((done) => {
    const child = spawn('bash', ['-c', 'set -Eeuo pipefail; umask 077; source "$0"; drain_before_restart master "$1"', LIB, data], { env: { ...process.env, TEMP_CODE_DEPLOY_DIR: dir } })
    let out = ''
    child.stdout.on('data', (c) => (out += String(c)))
    child.on('close', () => done(out.trim().split('\n').at(-1) ?? ''))
  })
}

const runs = num('RUNS', 3)
console.log(`stand-ins (minutes): ${JSON.stringify(MINUTES)}, ${SCALE} ms a minute, ${runs} runs each, load ${loadavg()[0]!.toFixed(1)}`)
const all = await Promise.all([false, true].map((side) => Promise.all(Array.from({ length: runs }, () => end(side)))))
for (const [i, name] of ['one after the other', 'side by side'].entries()) console.log(`${name}: ${all[i]!.map((r) => r.minutes.toFixed(1)).join(', ')} min (${all[i]![0]!.held})`)
process.exit(0)
