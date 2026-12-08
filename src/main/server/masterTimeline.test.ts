import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { appUpdateNotes } from './apptools'
import { Batches } from './batch'
import { hostBatchTimeline } from './batchTimeline'
import { openDb, Store } from './db'
import { GateQueue } from './gateQueue'
import { runGateStep } from './gateRun'
import { cancelMirrors } from './mirror'
import { SessionRegistry } from './sessions'

/**
 * The in-process proof of a master's timeline: the real registry, store,
 * notes, batch engine and timeline; only the harness and the gate's run are
 * stand-ins. A status the master writes, a landing and a failed gate step
 * come back from `batch.timeline` newest first, each at its own time.
 */

vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: { emit: (e: AgentEvent) => void }) => ({ send: async () => {}, interrupt: () => {}, dispose: async () => {}, emit: ctx.emit })
    }
  }
}))

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-06T18:00:00Z'))
  root = await mkdtemp(join(tmpdir(), 'tc-timeline-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  const ws = join(root, 'repo')
  await mkdir(ws)
  store.insertWorkspace({ id: 'ws1', name: 'repo', path: ws, git: false, createdAt: 1 })
  store.insertProject({ id: 'p1', workspaceId: 'ws1', name: 'app', mode: 'local', branch: 'master', cwd: ws, archived: false, createdAt: 1 })
})
afterEach(async () => {
  vi.useRealTimers()
  await registry.close()
  cancelMirrors()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const at = (hhmm: string): number => new Date(`2026-12-06T${hhmm}:00Z`).getTime()

it("a master's status, a landing and a failed step come back from the timeline in order", async () => {
  const master = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'chat' })
  registry.setMaster(master.id, true)
  const timeline = hostBatchTimeline(registry, store)
  timeline.attach()
  const batches = new Batches({
    registry,
    store,
    timeline,
    queue: new GateQueue(),
    branchOf: async () => 'master',
    // The gate judges the head it reads, or nothing (batch.ts): the stub project names one.
    revParse: async () => 'a'.repeat(40),
    runGate: (opts) => runGateStep({ ...opts, stub: JSON.stringify([{ step: 'gate', ok: false, log: '✓ typecheck 1s passed\n✗ vitest 12s failed' }]) })
  })
  batches.attach()

  vi.setSystemTime(at('18:01'))
  const child = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'implementation', masterId: master.id })

  vi.setSystemTime(at('18:05'))
  registry.notes.update(master.id, { section: 'State', content: 'Building the board; the gate is next.' })
  // An edit that leaves the State line alone is no status update.
  vi.setSystemTime(at('18:06'))
  registry.notes.update(master.id, { section: 'Pointers', content: 'src/main/server/boardDigest.ts' })

  vi.setSystemTime(at('18:10'))
  batches.landed({ session: registry.get(child.id)!, branch: 'child', target: 'master', sha: 'abc', subjects: ['The board'] })

  vi.setSystemTime(at('18:20'))
  // batch_gate answers at once and runs the gate behind it: wait for the step to end.
  await batches.gate(registry.get(master.id)!, { release: false })
  for (let i = 0; i < 200 && batches.get(master.id).steps.find((s) => s.id === 'gate')?.status !== 'failed'; i++) await new Promise((r) => setImmediate(r))
  expect(batches.get(master.id).steps.find((s) => s.id === 'gate')?.status).toBe('failed')

  vi.setSystemTime(at('18:30'))
  const page = await timeline.page(master.id)
  const hm = (ms: number): string => new Date(ms).toISOString().slice(11, 16)
  const title = registry.get(child.id)!.title
  expect(page.entries.map((e) => [hm(e.at), e.kind, e.stepStatus ?? '', e.title ?? '', e.text ?? ''])).toEqual([
    ['18:20', 'step', 'failed', 'Gate', 'vitest failed'],
    ['18:20', 'step', 'running', 'Gate', 'queued'],
    ['18:10', 'landed', '', title, ''],
    ['18:05', 'status', '', '', 'Building the board; the gate is next.'],
    ['18:01', 'started', '', title, '']
  ])
  expect(page.before).toBeNull()
  // The status row is on the master's own log, once.
  expect(registry.eventsAfter(master.id, 0).filter((r) => r.event.type === 'status-update')).toHaveLength(1)
  // The tool refuses a master's status over the cap; a longer line from another edit is kept cut at a word.
  const long = `Landing the board and the timeline while the gate waits on the queue behind two other batches ${'and more words '.repeat(5)}`
  expect(appUpdateNotes(registry, registry.get(master.id)!, { section: 'State', content: long })).toMatch(/^refused: your status, the first line of State, is \d+ characters; make it one sentence of at most 100/)
  registry.notes.write(master.id, `## State\n\n${long}\n`)
  const kept = registry.eventsAfter(master.id, 0).flatMap((r) => (r.event.type === 'status-update' ? [r.event.line] : [])).at(-1)!
  expect(kept.length).toBeLessThanOrEqual(100)
  expect(kept.endsWith('…')).toBe(true)
  expect(appUpdateNotes(registry, registry.get(master.id)!, { section: 'State', content: 'Gate failed on vitest; a fix is building.' })).toMatch(/^notes updated/)
})
