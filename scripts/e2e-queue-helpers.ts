/**
 * Helpers before new threads, timed (scheduler.ts, sessions.ts `holdWait`). An isolated registry with its own
 * database in a temp folder, the real scheduler, the real admission cap (pinned in that database alone) and the
 * real wait_for_agent; the harness is scripted, so no model runs and no account is read. Each root does a little
 * work, starts its helpers, waits for all of them, then ends; each helper works and ends. The run prints how long
 * the batch took, how long threads stood in line, and for how long the host sat full with nothing at work.
 *
 * It reads only what both the old queue and the new one have, so the same file times a checkout from before the
 * change: copy it there and run it.
 *
 * Run: bun --preload scripts/lib/electron-stub.ts scripts/e2e-queue-helpers.ts --cap 6 --parents 12 --helpers 4
 *      [--parent-ms 500] [--helper-ms 3000] [--limit-s 120] [--json]
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb, Store } from '../src/main/server/db'
import { SessionRegistry } from '../src/main/server/sessions'
import { Admission } from '../src/main/server/admission'
import { BUILT_IN_DRIVERS } from '../src/main/server/drivers'
import { orchWaitForAgent, setOrchestrationRegistry } from '../src/main/server/orchestration'
import type { DriverCtx, DriverHandle, HarnessDriver } from '../src/main/server/drivers/types'

const arg = (name: string, fallback: number): number => {
  const at = process.argv.indexOf(`--${name}`)
  const n = at >= 0 ? Number(process.argv[at + 1]) : NaN
  return Number.isFinite(n) ? n : fallback
}
const CAP = arg('cap', 6)
const PARENTS = arg('parents', 12)
const HELPERS = arg('helpers', 4)
const PARENT_MS = arg('parent-ms', 500)
const HELPER_MS = arg('helper-ms', 3000)
const LIMIT_MS = arg('limit-s', 120) * 1000
const JSON_OUT = process.argv.includes('--json')

const dataDir = mkdtempSync(join(tmpdir(), 'tc-queue-helpers-'))
const db = openDb(join(dataDir, 'app.db'))
const store = new Store(db)
const registry = new SessionRegistry(store)
setOrchestrationRegistry(registry)
registry.hostName = () => 'queue-proof'

/** What each thread is doing, as the scripted harness knows it. */
type Doing = 'work' | 'wait' | 'idle'
const doing = new Map<string, Doing>()
const firstSend = new Map<string, number>()
const ended = new Map<string, number>()
const created = new Map<string, number>()
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const scripted: HarnessDriver = {
  ...BUILT_IN_DRIVERS.claude,
  start: async (ctx: DriverCtx): Promise<DriverHandle> => {
    const id = ctx.session.id
    let turns = 0
    const turn = async (): Promise<void> => {
      ctx.emit({ type: 'status', status: 'running' })
      // A wake after its work is done (a late report): a turn of one line.
      if (turns++ > 0) {
        ctx.emit({ type: 'status', status: 'idle' })
        return
      }
      firstSend.set(id, Date.now())
      doing.set(id, 'work')
      const meta = registry.get(id)!
      if (meta.parentId) {
        await sleep(HELPER_MS)
      } else {
        await sleep(PARENT_MS)
        const ids: string[] = []
        for (let i = 0; i < HELPERS; i++) {
          // What spawn_agent does once its model and rule checks have passed: a child under the parent.
          const child = await registry.startWith(
            { cwd: meta.cwd, provider: 'claude', agentType: 'explorer', permission: meta.permission, title: `${meta.title} helper ${i + 1}`, parentId: id },
            'do your part',
            { by: { kind: 'thread', sessionId: id } }
          )
          created.set(child.id, Date.now())
          ids.push(child.id)
        }
        doing.set(id, 'wait')
        // The real wait: one call for all of them, as a parent with a fan-out makes.
        if (ids.length) await orchWaitForAgent(registry.get(id)!, { agentIds: ids, mode: 'all' })
        doing.set(id, 'work')
        await sleep(200)
      }
      doing.set(id, 'idle')
      ended.set(id, Date.now())
      ctx.emit({ type: 'status', status: 'idle' })
    }
    return {
      send: async () => {
        void turn().catch((error) => console.error(`[harness ${id}]`, error))
      },
      interrupt: () => {},
      alive: () => true,
      dispose: async () => {}
    }
  }
}
;(BUILT_IN_DRIVERS as Record<string, HarnessDriver>).claude = scripted

// The real admission, its cap pinned in this run's own database: the live box's setting is never read or written.
const admission = new Admission({
  getSetting: (key) => store.getSetting(key),
  setSetting: (key, value) => store.setSetting(key, value),
  pids: () => [],
  counts: () => registry.scheduler.counts(),
  onChange: () => registry.scheduler.schedule()
})
admission.set(CAP)
// Memory on a busy box is this run's neighbours', not its own: the cap alone decides here.
registry.admission = { cap: () => admission.cap(), memoryLow: () => false }

const pct = (values: number[], p: number): number => {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!
}

async function main(): Promise<void> {
  const t0 = Date.now()
  const roots: string[] = []
  for (let i = 0; i < PARENTS; i++) {
    const s = await registry.create({ cwd: dataDir, provider: 'claude', title: `Root ${i + 1}`, permission: 'auto' })
    created.set(s.id, Date.now())
    roots.push(s.id)
    await registry.send(s.id, 'go')
  }
  const total = PARENTS * (1 + HELPERS)
  let fullIdleMs = 0
  let peakWork = 0
  let peakUp = 0
  let last = Date.now()
  let locked = false
  for (;;) {
    await sleep(100)
    const now = Date.now()
    const up = registry.liveIds().size
    const work = [...doing.values()].filter((d) => d === 'work').length
    const queued = registry.scheduler.counts().queued
    peakWork = Math.max(peakWork, work)
    peakUp = Math.max(peakUp, up)
    // Full and idle: threads in line, none at work.
    if (queued > 0 && work === 0) fullIdleMs += now - last
    if (process.env.QUEUE_TRACE) console.log(`t=${now - t0} up=${up} work=${work} wait=${[...doing.values()].filter((d) => d === 'wait').length} queued=${queued} ended=${ended.size}`)
    last = now
    if (ended.size >= total) break
    if (now - t0 > LIMIT_MS) {
      locked = true
      break
    }
  }
  const took = Date.now() - t0
  const waits = [...created].filter(([id]) => firstSend.has(id)).map(([id, at]) => firstSend.get(id)! - at)
  const helperWaits = [...created].filter(([id]) => firstSend.has(id) && !roots.includes(id)).map(([id, at]) => firstSend.get(id)! - at)
  const counts = registry.scheduler.counts()
  const result = {
    cap: CAP,
    parents: PARENTS,
    helpersEach: HELPERS,
    threads: total,
    finished: ended.size,
    locked,
    tookS: +(took / 1000).toFixed(1),
    fullAndIdleS: +(fullIdleMs / 1000).toFixed(1),
    peakAtWork: peakWork,
    peakProcessesUp: peakUp,
    helperWaitMedianS: +(pct(helperWaits, 50) / 1000).toFixed(1),
    helperWaitMaxS: +(Math.max(0, ...helperWaits) / 1000).toFixed(1),
    anyWaitMaxS: +(Math.max(0, ...waits) / 1000).toFixed(1),
    atEnd: { running: counts.running, queued: counts.queued, waitingOnHelpers: [...doing.values()].filter((d) => d === 'wait').length }
  }
  if (JSON_OUT) console.log(JSON.stringify(result))
  else {
    console.log(`cap ${CAP}, ${PARENTS} roots each starting ${HELPERS} helpers (${total} threads)`)
    console.log(
      locked
        ? `LOCKED: ${result.finished} of ${total} finished in ${result.tookS} s; ${result.atEnd.waitingOnHelpers} roots wait on helpers, ${result.atEnd.queued} threads in line`
        : `finished all ${total} in ${result.tookS} s`
    )
    console.log(`full with nothing at work: ${result.fullAndIdleS} s; most at work ${peakWork}, most processes up ${peakUp}`)
    console.log(`a helper stood in line ${result.helperWaitMedianS} s at the median, ${result.helperWaitMaxS} s at most`)
  }
  await registry.close().catch(() => {})
  db.close()
  rmSync(dataDir, { recursive: true, force: true })
  process.exit(0)
}

void main().catch((error) => {
  console.error(error)
  process.exit(1)
})
