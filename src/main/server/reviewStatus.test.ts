import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { appUpdateNotes } from './apptools'
import { Batches } from './batch'
import { hostBatchTimeline } from './batchTimeline'
import { hostBoardDigests } from './boardDigest'
import { openDb, Store } from './db'
import { GateQueue } from './gateQueue'
import { cancelMirrors } from './mirror'
import { SessionRegistry } from './sessions'

/**
 * The in-process proof of lane M6: a batch thread under review writes its
 * round and scores as its notes' State line (the /council and /sol-loop
 * skills say how), and with no code of its own the line reaches the
 * master's board digest (`state`) and the thread's status history (its
 * `status-update` rows), one row per round line, in order.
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
  root = await mkdtemp(join(tmpdir(), 'tc-review-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  const ws = join(root, 'repo')
  await mkdir(ws)
  store.insertWorkspace({ id: 'ws1', name: 'repo', path: ws, git: false, createdAt: 1 })
  store.insertProject({ id: 'p1', workspaceId: 'ws1', name: 'app', mode: 'local', branch: 'master', cwd: ws, archived: false, createdAt: 1 })
})
afterEach(async () => {
  await registry.close()
  cancelMirrors()
  db.close()
  await rm(root, { recursive: true, force: true })
})

it("a thread's review rounds and scores land on the master's board and in its status history", async () => {
  const master = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'chat' })
  registry.setMaster(master.id, true)
  const batches = new Batches({ registry, store, timeline: hostBatchTimeline(registry, store), queue: new GateQueue(), branchOf: async () => 'master' })
  const digests = hostBoardDigests(registry, store, () => true)
  const detach = digests.attach()
  const child = await registry.create({ projectId: 'p1', provider: 'claude', threadType: 'implementation', masterId: master.id })
  const board = async () => (await digests.board(master.id, () => batches.get(master.id))).digests[child.id]

  // What the skills write, through the tool they name, keeping the rest of State.
  const lines = [
    'Review round 1 of 2: Opus and Sol reading',
    "Review round 1 of 2: Opus 8, Sol 7; fixing Sol's three notes",
    'Review round 2 of 2: Opus and Sol reading',
    "Review round 2 of 2: Opus 9, Sol 7.5; fixing Sol's two notes",
    'Review stopped at round 2: Sol 7.5, two notes left'
  ]
  for (const line of lines) {
    expect(appUpdateNotes(registry, registry.get(child.id)!, { section: 'State', content: `${line}\n- Branch pushed; landing after the review.` })).toMatch(/^notes updated/)
    expect((await board()).state).toBe(line)
  }
  // An edit below the line is no new status.
  appUpdateNotes(registry, registry.get(child.id)!, { section: 'State', content: `${lines.at(-1)}\n- Left: the empty-list case, the docs line.` })

  const history = registry.eventsAfter(child.id, 0).flatMap((r) => (r.event.type === 'status-update' ? [r.event.line] : []))
  expect(history).toEqual(lines)
  detach()
})
