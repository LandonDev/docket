import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostKind } from '@shared/computerKind'
import type { AgentEvent } from '@shared/events'
import { WORK_SETTING_KEY } from '@shared/work'
import { materialLineOf } from '@shared/forward'
import { encodeAgentId } from '@shared/contract-crosshost'
import { appListThreadsRead, appReadThread, appStartThread, setAppCrossHost, setAppFleet, setAppToolsRegistry } from '../../apptools'
import type { CrossHostAgents } from '../../crossHostAgents'
import { openDb, Store } from '../../db'
import type { DriverCtx, DriverHandle } from '../../drivers/types'
import { EveryThread, setEveryThread } from '../../fleet/everyThread'
import { cancelMirrors } from '../../mirror'
import { orchSpawnAgent, setOrchestrationRegistry } from '../../orchestration'
import { SessionRegistry } from '../../sessions'
import { MEET_UNATTENDED_WITHHELD } from '../meet/withhold'
import { batchMayHold, EVERY_THREAD_UNATTENDED_WITHHELD, everyThreadGrant, OUTSIDE_READ, reach, reachConfirmed, scopeFactsOf, setLinkSource, withinFence } from '../scope'
import { allLinks, ensureLinksRows } from './store'

/**
 * Read every Work thread on one computer, attacked (docs/agents/workspace-links.md "Read every Work thread"): a code
 * workspace he turned it on for reads every Work thread under the material line, and nothing else changes: no write,
 * start, hold or automatic input, no reader inside the fence, and no Purdue words for a routine's thread.
 */

const emits = new Map<string, (e: AgentEvent) => void>()
vi.mock('../../drivers/title', () => ({ generateTitle: async () => null }))
vi.mock('../../drivers', () => {
  const fake = (id: string) => ({
    id,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
      emits.set(ctx.session.id, ctx.emit)
      return {
        confirmsSteers: true,
        send: async () => {
          ctx.emit({ type: 'status', status: 'running' })
        },
        interrupt: () => {},
        alive: () => true,
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex'), muse: fake('muse'), cursor: fake('cursor') } }
})

const HERE = 'env_here'
let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let every: EveryThread

const realHome = process.env.HOME
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-every-'))
  process.env.HOME = root
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('workspace.root', root)
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
  ensureLinksRows(db)
  setLinkSource({ host: HERE, rows: () => allLinks(db) })
  registry = new SessionRegistry(store)
  setOrchestrationRegistry(registry)
  setAppToolsRegistry(registry)
  const kinds: Record<string, HostKind> = { env_mac: 'giver', env_pc: 'given' }
  every = new EveryThread({ environmentId: HERE, settings: store, isBox: () => true, box: () => null, kindOf: (h) => kinds[h] ?? null, ask: async () => false })
  setEveryThread(every)
  emits.clear()
})
afterEach(async () => {
  process.env.HOME = realHome
  setEveryThread(null)
  setLinkSource({ host: '', rows: () => [] })
  cancelMirrors()
  await registry.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const folder = (name: string): string => {
  const path = join(root, name)
  mkdirSync(path, { recursive: true })
  return path
}
/** A git checkout with one commit: a marked thread there runs in a worktree of it. */
const checkout = (name: string): string => {
  const path = folder(name)
  const git = (...args: string[]) => execFileSync('git', ['-C', path, '-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { stdio: 'ignore' })
  git('init', '-q', '-b', 'master')
  writeFileSync(join(path, 'README'), 'docket\n')
  git('add', '.')
  git('commit', '-q', '-m', 'first')
  return path
}

/** Two jobs (Purdue, withheld from routines; Acme), and Docket, a code workspace linked to neither. */
async function setup() {
  const purdue = await registry.createWorkspace(folder('Work/purdue'), 'Purdue', { kind: 'work', sector: 'purdue' })
  const acme = await registry.createWorkspace(folder('Work/acme'), 'Acme', { kind: 'work', sector: 'acme' })
  const docket = await registry.createWorkspace(checkout('docket'), 'Docket')
  const other = await registry.createWorkspace(folder('other'), 'Other')
  const purdueThread = await registry.startWith({ threadType: 'chat', workspaceId: purdue.id }, 'the roster')
  const acmeThread = await registry.startWith({ threadType: 'chat', workspaceId: acme.id }, 'the invoice')
  const reader = await registry.startWith({ threadType: 'chat', workspaceId: docket.id }, 'read the app')
  const outsider = await registry.startWith({ threadType: 'chat', workspaceId: other.id }, 'elsewhere')
  return { purdue, acme, docket, other, purdueThread, acmeThread, reader, outsider }
}
const turnOn = (workspaceId: string, on = true) => every.set({ host: HERE, workspaceId, linkId: null }, on)
const facts = () => scopeFactsOf(registry)
const listed = async (readerId: string) => (await appListThreadsRead(registry, registry.get(readerId)!, true)).map((r) => r.threadId)

describe('Read every Work thread: the reach', () => {
  it('off, a code thread reads no Work thread, and the refusal names both ways in', async () => {
    const { purdueThread, reader } = await setup()
    expect(await listed(reader.id)).not.toContain(purdueThread.id)
    const refused = await appReadThread(registry, purdueThread.id, registry.get(reader.id)!)
    expect(refused).toContain(OUTSIDE_READ)
    expect(OUTSIDE_READ).toMatch(/he links them in the job's settings, or turns on Read every Work thread in this workspace's settings/)
  })

  it("on, a code thread of that workspace lists and reads every job's threads under the material line; another workspace does not", async () => {
    const { purdueThread, acmeThread, docket, reader, outsider } = await setup()
    turnOn(docket.id)
    const rows = await appListThreadsRead(registry, registry.get(reader.id)!, true)
    const purdueRow = rows.find((r) => r.threadId === purdueThread.id)
    expect(purdueRow).toMatchObject({ material: materialLineOf('Purdue') })
    expect(rows.find((r) => r.threadId === acmeThread.id)).toMatchObject({ material: materialLineOf('Acme') })
    // No path to a fenced thread's transcript or plan comes with the row.
    expect(purdueRow).not.toHaveProperty('transcript')
    const read = await appReadThread(registry, acmeThread.id, registry.get(reader.id)!)
    expect(read).toContain(materialLineOf('Acme'))
    expect(await registry.reachOf(registry.get(reader.id)!, registry.get(purdueThread.id)!)).toEqual({ job: 'Purdue' })
    // A code thread of a workspace he did not turn it on for still reads nothing of a job.
    expect(await listed(outsider.id)).not.toContain(purdueThread.id)
    expect(await registry.reachOf(registry.get(outsider.id)!, registry.get(purdueThread.id)!)).toBe('state')
  })

  it('his turning it off holds at the next read', async () => {
    const { purdueThread, docket, reader } = await setup()
    turnOn(docket.id)
    expect(await registry.reachOf(registry.get(reader.id)!, registry.get(purdueThread.id)!)).toEqual({ job: 'Purdue' })
    turnOn(docket.id, false)
    expect(await registry.reachOf(registry.get(reader.id)!, registry.get(purdueThread.id)!)).toBe('state')
    expect(await listed(reader.id)).not.toContain(purdueThread.id)
  })

  it('a Work thread reads out through it nothing: a job inside the fence has no grant, even a job he put on the list', async () => {
    const { purdue, purdueThread, acmeThread, docket, reader } = await setup()
    turnOn(docket.id)
    turnOn(purdue.id)
    expect(await everyThreadGrant(facts(), { session: registry.get(purdueThread.id)! })).toBeNull()
    expect(await registry.reachOf(registry.get(purdueThread.id)!, registry.get(acmeThread.id)!)).toBe('state')
    // Nor does a Work thread read Docket's own threads by it: the fence it has is the one it had.
    expect(await registry.reachOf(registry.get(purdueThread.id)!, registry.get(reader.id)!)).toBe('state')
    expect(await listed(purdueThread.id)).not.toContain(acmeThread.id)
  })

  it("a code thread a job started (marked) never inherits it, nor its subagents; the switch's reader's own subagent reads with it", async () => {
    const { purdue, purdueThread, acmeThread, docket, reader } = await setup()
    turnOn(docket.id)
    // A marked code thread in Docket, as a job's start leaves it.
    const markedThread = await registry.startWith({ threadType: 'chat', workspaceId: docket.id }, 'for the job', { linkFrom: { host: HERE, workspaceId: purdue.id, by: 'thread' } })
    expect(registry.get(markedThread.id)!.linkFrom).toMatchObject({ workspaceId: purdue.id })
    expect(await everyThreadGrant(facts(), { session: registry.get(markedThread.id)! })).toBeNull()
    // Docket's reader lists it (it is in its own workspace) opened, its job named, not as a fenced title.
    const rows = await appListThreadsRead(registry, registry.get(reader.id)!, true)
    expect(rows.find((r) => r.threadId === markedThread.id)).toMatchObject({ title: registry.get(markedThread.id)!.title, material: materialLineOf('Purdue') })
    expect(await registry.reachOf(registry.get(markedThread.id)!, registry.get(acmeThread.id)!)).toBe('state')
    const markedChild = JSON.parse(await orchSpawnAgent(registry.get(markedThread.id)!, { task: 'look', provider: 'claude', model: 'claude-opus-5-5', agentType: 'explorer' })) as { agentId: string }
    expect(await registry.reachOf(registry.get(markedChild.agentId)!, registry.get(acmeThread.id)!)).toBe('state')
    // The reader's subagent runs in Docket, unmarked: it reads as Docket's threads do, and nowhere else.
    const child = JSON.parse(await orchSpawnAgent(registry.get(reader.id)!, { task: 'look', provider: 'claude', model: 'claude-opus-5-5', agentType: 'explorer' })) as { agentId: string }
    expect(await registry.reachOf(registry.get(child.agentId)!, registry.get(purdueThread.id)!)).toEqual({ job: 'Purdue' })
  })

  it('a routine-started reader gets state alone for Purdue, and words for a job that withholds nothing', async () => {
    const { purdueThread, acmeThread, docket, reader } = await setup()
    turnOn(docket.id)
    // A routine starts Work threads, and what they start is marked; so here a code reader sits under a routine only
    // when its start cannot be traced, which Purdue's rules count as a routine's (work/scope.ts `routineRunUp`).
    const routine = await registry.startWith({ threadType: 'chat', workspaceId: docket.id }, 'nightly')
    store.updateSession(routine.id, { startedBy: 'a-thread-long-gone' })
    expect(await everyThreadGrant(facts(), { session: registry.get(routine.id)! })).toEqual({ routine: true })
    expect(await registry.reachOf(registry.get(routine.id)!, registry.get(purdueThread.id)!)).toBe('state')
    expect(await registry.reachOf(registry.get(routine.id)!, registry.get(acmeThread.id)!)).toEqual({ job: 'Acme' })
    expect(await listed(routine.id)).not.toContain(purdueThread.id)
    expect(await listed(routine.id)).toContain(acmeThread.id)
    // A job with no sector cannot be told from Purdue: state for a routine's thread, words for his own.
    const plain = await registry.createWorkspace(folder('Work/plain'), 'Plain', { kind: 'work' })
    const plainThread = await registry.startWith({ threadType: 'chat', workspaceId: plain.id }, 'no sector')
    expect(await registry.reachOf(registry.get(routine.id)!, registry.get(plainThread.id)!)).toBe('state')
    expect(await registry.reachOf(registry.get(reader.id)!, registry.get(plainThread.id)!)).toEqual({ job: 'Plain' })
    // Every job Purdue's rules withhold from a routine's thread is withheld here too.
    for (const sector of MEET_UNATTENDED_WITHHELD) expect(EVERY_THREAD_UNATTENDED_WITHHELD).toContain(sector)
    // His own asks read Purdue.
    expect(await everyThreadGrant(facts(), { session: registry.get(reader.id)! })).toEqual({ routine: false })
    expect(await registry.reachOf(registry.get(reader.id)!, registry.get(purdueThread.id)!)).toEqual({ job: 'Purdue' })
  })

  it('a far reader: only an unfenced one of his own computers, and a far reader that does not say it is no routine counts as one', async () => {
    const { purdueThread, acmeThread, docket } = await setup()
    every.set({ host: HERE, workspaceId: docket.id, linkId: 'L-docket' }, true)
    const far = { host: 'env_mac', fenced: false, workspace: { id: 'mac-docket', linkId: 'L-docket' } }
    expect(await reachConfirmed(facts(), { ...far, routine: false }, registry.get(acmeThread.id)!, null)).toEqual({ job: 'Acme' })
    expect(await reachConfirmed(facts(), { ...far, routine: false }, registry.get(purdueThread.id)!, null)).toEqual({ job: 'Purdue' })
    expect(await reachConfirmed(facts(), far, registry.get(purdueThread.id)!, null)).toBe('state')
    // A given computer claiming the workspace, a fenced far reader, an older host that says nothing: no grant.
    expect(await reachConfirmed(facts(), { ...far, host: 'env_pc', routine: false }, registry.get(acmeThread.id)!, null)).toBe('state')
    expect(await everyThreadGrant(facts(), { ...far, fenced: true, routine: false })).toBeNull()
    expect(await reachConfirmed(facts(), { host: 'env_mac' }, registry.get(acmeThread.id)!, null)).toBe('state')
  })
})

describe('Read every Work thread: what it does not carry', () => {
  it('a seed is not a read: a reader he turned it on for cannot seed a Work thread into a thread it starts', async () => {
    const { purdueThread, docket, reader } = await setup()
    turnOn(docket.id)
    const before = registry.list().length
    const refused = await appStartThread(registry, registry.get(reader.id)!, { threadType: 'chat', provider: 'claude', firstMessage: 'over to you', seedThreadIds: [purdueThread.id] } as never)
    expect(String(refused)).toMatch(/^refused: seed thread/)
    expect(registry.list()).toHaveLength(before)
  })

  it("a far thread it did not start is read through the box, where the switch is judged, not refused as another's child", async () => {
    const { reader } = await setup()
    const mac = `env_${'m'.repeat(22)}`
    const far = encodeAgentId(mac, 'job-thread')
    const events = vi.fn(async () => 'refused: not a child')
    const ask = vi.fn(async () => ({ op: 'read' as const, digest: 'the far roster', material: materialLineOf('Purdue') }))
    setAppCrossHost({ isRemote: () => true, supervises: () => false, events } as unknown as CrossHostAgents)
    setAppFleet({ ask, searchHere: async () => [] } as never)
    try {
      const read = await appReadThread(registry, far, registry.get(reader.id)!)
      expect(read).toBe(`${materialLineOf('Purdue')}\n\nthe far roster`)
      expect(events).not.toHaveBeenCalled()
      expect(ask).toHaveBeenCalledWith(expect.anything(), { op: 'read', host: mac, sessionId: 'job-thread' })
      // One it started is still read over its own link.
      setAppCrossHost({ isRemote: () => true, supervises: () => true, events } as unknown as CrossHostAgents)
      expect(await appReadThread(registry, far, registry.get(reader.id)!)).toBe('refused: not a child')
    } finally {
      setAppCrossHost(null)
      setAppFleet(null)
    }
  })
})

describe('Read every Work thread: reads only', () => {
  it('writes, starts and holds stay refused, and automatic input sees what it saw', async () => {
    const { purdue, purdueThread, docket, reader } = await setup()
    turnOn(docket.id)
    const f = facts()
    const me = registry.get(reader.id)!
    const job = registry.get(purdueThread.id)!
    for (const verb of ['read', 'write'] as const) expect(withinFence(f, me, job, verb)).toBe(false)
    expect(reach(f, { session: me }, job)).toBe('state')
    expect(batchMayHold(f, me, job)).toBe(false)
    const before = registry.list().length
    const started = await appStartThread(registry, me, { threadType: 'chat', provider: 'claude', firstMessage: 'over to you', workspaceId: purdue.id } as never)
    expect(String(started)).toMatch(/^refused/)
    expect(registry.list()).toHaveLength(before)
  })

  it("reaches no sector, add-on, mail or file: only the thread reads ask the grant", () => {
    const root = join(__dirname, '../../../../..')
    const asks: string[] = []
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const at = join(dir, e.name)
        if (e.isDirectory()) walk(at)
        else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && /\beveryThread(Grant|Sees|Of)\b/.test(readFileSync(at, 'utf8'))) asks.push(relative(root, at))
      }
    }
    walk(join(root, 'src/main'))
    // The rule (scope.ts), the local list and search (apptools.ts), the far reads (fleet/threads.ts), his press and its
    // read (links/index.ts), and the re-export orchestration.ts makes for apptools: no pillar's tools, no add-on scope.
    expect(asks.sort()).toEqual(['src/main/server/apptools.ts', 'src/main/server/fleet/everyThread.ts', 'src/main/server/fleet/threads.ts', 'src/main/server/orchestration.ts', 'src/main/server/work/links/index.ts', 'src/main/server/work/scope.ts'])
  })
})
