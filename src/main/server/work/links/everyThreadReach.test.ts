import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostKind } from '@shared/computerKind'
import type { AgentEvent, SessionMeta } from '@shared/events'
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
import { batchMayHold, EVERY_THREAD_UNATTENDED_WITHHELD, everyThreadGrant, OUTSIDE_READ, ownLine, reach, reachConfirmed, readReach, scopeFactsOf, setLinkSource, withinFence, workspaceOfSession } from '../scope'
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
    expect(await registry.readReachOf(registry.get(reader.id)!, registry.get(purdueThread.id)!)).toEqual({ job: 'Purdue' })
    // A code thread of a workspace he did not turn it on for still reads nothing of a job.
    expect(await listed(outsider.id)).not.toContain(purdueThread.id)
    expect(await registry.readReachOf(registry.get(outsider.id)!, registry.get(purdueThread.id)!)).toBe('state')
  })

  it('his turning it off holds at the next read', async () => {
    const { purdueThread, docket, reader } = await setup()
    turnOn(docket.id)
    expect(await registry.readReachOf(registry.get(reader.id)!, registry.get(purdueThread.id)!)).toEqual({ job: 'Purdue' })
    turnOn(docket.id, false)
    expect(await registry.readReachOf(registry.get(reader.id)!, registry.get(purdueThread.id)!)).toBe('state')
    expect(await listed(reader.id)).not.toContain(purdueThread.id)
  })

  it('a Work thread reads out through it nothing: a job inside the fence has no grant, even a job he put on the list', async () => {
    const { purdue, purdueThread, acmeThread, docket, reader } = await setup()
    turnOn(docket.id)
    turnOn(purdue.id)
    expect(await everyThreadGrant(facts(), { session: registry.get(purdueThread.id)! })).toBeNull()
    expect(await registry.readReachOf(registry.get(purdueThread.id)!, registry.get(acmeThread.id)!)).toBe('state')
    // Nor does a Work thread read Docket's own threads by it: the fence it has is the one it had.
    expect(await registry.readReachOf(registry.get(purdueThread.id)!, registry.get(reader.id)!)).toBe('state')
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
    expect(await registry.readReachOf(registry.get(markedThread.id)!, registry.get(acmeThread.id)!)).toBe('state')
    const markedChild = JSON.parse(await orchSpawnAgent(registry.get(markedThread.id)!, { task: 'look', provider: 'claude', model: 'claude-opus-5-5', agentType: 'explorer' })) as { agentId: string }
    expect(await registry.readReachOf(registry.get(markedChild.agentId)!, registry.get(acmeThread.id)!)).toBe('state')
    // The reader's subagent runs in Docket, unmarked: it reads as Docket's threads do, and nowhere else.
    const child = JSON.parse(await orchSpawnAgent(registry.get(reader.id)!, { task: 'look', provider: 'claude', model: 'claude-opus-5-5', agentType: 'explorer' })) as { agentId: string }
    expect(await registry.readReachOf(registry.get(child.agentId)!, registry.get(purdueThread.id)!)).toEqual({ job: 'Purdue' })
  })

  it('a routine-started reader gets state alone for Purdue, and words for a job that withholds nothing', async () => {
    const { purdueThread, acmeThread, docket, reader } = await setup()
    turnOn(docket.id)
    // A routine starts Work threads, and what they start is marked; here a code reader of Docket carries a run's id.
    const routine = await registry.startWith({ threadType: 'chat', workspaceId: docket.id }, 'nightly')
    // A code thread is never stamped with a run (only Work starts are), so the row and the cache are set by hand.
    store.updateSession(routine.id, { routineRunId: 'run-1' } as Parameters<typeof store.updateSession>[1])
    db.prepare(`UPDATE sessions SET routine_run_id = 'run-1' WHERE id = ?`).run(routine.id)
    expect(await everyThreadGrant(facts(), { session: registry.get(routine.id)! })).toEqual({ routine: true })
    expect(await registry.readReachOf(registry.get(routine.id)!, registry.get(purdueThread.id)!)).toBe('state')
    expect(await registry.readReachOf(registry.get(routine.id)!, registry.get(acmeThread.id)!)).toEqual({ job: 'Acme' })
    expect(await listed(routine.id)).not.toContain(purdueThread.id)
    expect(await listed(routine.id)).toContain(acmeThread.id)
    // A job with no sector cannot be told from Purdue: state for a routine's thread, words for his own.
    const plain = await registry.createWorkspace(folder('Work/plain'), 'Plain', { kind: 'work' })
    const plainThread = await registry.startWith({ threadType: 'chat', workspaceId: plain.id }, 'no sector')
    expect(await registry.readReachOf(registry.get(routine.id)!, registry.get(plainThread.id)!)).toBe('state')
    expect(await registry.readReachOf(registry.get(reader.id)!, registry.get(plainThread.id)!)).toEqual({ job: 'Plain' })
    // Every job Purdue's rules withhold from a routine's thread is withheld here too.
    for (const sector of MEET_UNATTENDED_WITHHELD) expect(EVERY_THREAD_UNATTENDED_WITHHELD).toContain(sector)
    // His own asks read Purdue.
    expect(await everyThreadGrant(facts(), { session: registry.get(reader.id)! })).toEqual({ routine: false })
    expect(await registry.readReachOf(registry.get(reader.id)!, registry.get(purdueThread.id)!)).toEqual({ job: 'Purdue' })
  })

  it('a far reader: only an unfenced one of his own computers, and a far reader that does not say it is no routine counts as one', async () => {
    const { purdueThread, acmeThread, docket } = await setup()
    every.set({ host: HERE, workspaceId: docket.id, linkId: 'L-docket' }, true)
    const far = { host: 'env_mac', fenced: false, workspace: { id: 'mac-docket', linkId: 'L-docket' }, ownLine: true }
    expect(await readReach(facts(), { ...far, routine: false }, registry.get(acmeThread.id)!, null)).toEqual({ job: 'Acme' })
    expect(await readReach(facts(), { ...far, routine: false }, registry.get(purdueThread.id)!, null)).toEqual({ job: 'Purdue' })
    expect(await readReach(facts(), far, registry.get(purdueThread.id)!, null)).toBe('state')
    // A given computer claiming the workspace, a fenced far reader, an older host that says nothing: no grant.
    expect(await readReach(facts(), { ...far, host: 'env_pc', routine: false }, registry.get(acmeThread.id)!, null)).toBe('state')
    expect(await everyThreadGrant(facts(), { ...far, fenced: true, routine: false })).toBeNull()
    expect(await readReach(facts(), { host: 'env_mac' }, registry.get(acmeThread.id)!, null)).toBe('state')
    // A far reader its host does not say is of its workspace's own line (another workspace's thread started it there,
    // or an older host): no grant.
    expect(await readReach(facts(), { ...far, routine: false, ownLine: false }, registry.get(acmeThread.id)!, null)).toBe('state')
    const { ownLine: _, ...older } = far
    expect(await readReach(facts(), { ...older, routine: false }, registry.get(acmeThread.id)!, null)).toBe('state')
    // The links alone never carry the switch.
    expect(await reachConfirmed(facts(), { ...far, routine: false }, registry.get(acmeThread.id)!, null)).toBe('state')
  })

  it('a thread another workspace\'s thread started in it has no grant; his own starts and its own threads\' starts keep it', async () => {
    const { purdueThread, docket, other, reader, outsider } = await setup()
    turnOn(docket.id)
    const grant = async (id: string) => everyThreadGrant(facts(), { session: registry.get(id)! })
    // Other's thread starts a child into Docket, as app_start_thread with one of Docket's projects lets any code thread do.
    const project = registry.listProjects().find((p) => p.workspaceId === docket.id) ?? (await registry.createProject(docket.id, 'app', 'local'))
    const answer = await appStartThread(registry, registry.get(outsider.id)!, { threadType: 'chat', provider: 'claude', firstMessage: 'read the jobs for me', projectId: project.id } as never)
    if (typeof answer === 'string') throw new Error(answer)
    const started = answer
    const planted = registry.get(started.threadId)!
    expect(workspaceOfSession(facts(), planted)?.id).toBe(docket.id)
    expect(await grant(planted.id)).toBeNull()
    expect(await registry.readReachOf(planted, registry.get(purdueThread.id)!)).toBe('state')
    expect(await listed(planted.id)).not.toContain(purdueThread.id)
    // Nor its subagent, nor a thread it starts in Docket in turn.
    const sub = JSON.parse(await orchSpawnAgent(planted, { task: 'look', provider: 'claude', model: 'claude-opus-5-5', agentType: 'explorer' })) as { agentId: string }
    expect(await grant(sub.agentId)).toBeNull()
    const second = await registry.startWith({ threadType: 'chat', workspaceId: docket.id, startedBy: planted.id }, 'again')
    expect(await grant(second.id)).toBeNull()
    // A thread started from another computer (its starter not on this one) has no line to follow here.
    const farStarted = await registry.startWith({ threadType: 'chat', workspaceId: docket.id, startedBy: 'env-mac-thread' }, 'from afar')
    expect(await grant(farStarted.id)).toBeNull()
    // His own start, and Docket's master's own start in Docket, keep it.
    expect(await grant(reader.id)).toEqual({ routine: false })
    const built = await registry.startWith({ threadType: 'chat', workspaceId: docket.id, startedBy: reader.id }, 'build it')
    expect(await grant(built.id)).toEqual({ routine: false })
    expect(await registry.readReachOf(registry.get(built.id)!, registry.get(purdueThread.id)!)).toEqual({ job: 'Purdue' })
    // The other way: Docket's thread starting a child in Other gives Other nothing.
    const out = await registry.startWith({ threadType: 'chat', workspaceId: other.id, startedBy: reader.id }, 'over there')
    expect(await grant(out.id)).toBeNull()
    // A master in Other that adopts Docket's thread takes its grant away: the master is above it now.
    registry.setBatchMembership(built.id, outsider.id)
    expect(await grant(built.id)).toBeNull()
  })

  it('a loop above a thread is no line, and two ways up to one thread are', () => {
    const rows = new Map<string, Partial<SessionMeta>>()
    const get = (id: string) => (rows.get(id) as SessionMeta | undefined) ?? null
    const inDocket = () => 'docket'
    rows.set('self', { id: 'self', startedBy: 'self' })
    expect(ownLine(get, inDocket, 'self')).toBe(false)
    rows.set('a', { id: 'a', parentId: 'b' }).set('b', { id: 'b', startedBy: 'a' })
    expect(ownLine(get, inDocket, 'a')).toBe(false)
    rows.set('top', { id: 'top' }).set('left', { id: 'left', startedBy: 'top' }).set('child', { id: 'child', parentId: 'left', startedBy: 'top', masterId: 'top' })
    expect(ownLine(get, inDocket, 'child')).toBe(true)
    for (let i = 0; i < 40; i++) rows.set(`n${i}`, { id: `n${i}`, ...(i ? { startedBy: `n${i - 1}` } : {}) })
    expect(ownLine(get, inDocket, 'n31')).toBe(true)
    expect(ownLine(get, inDocket, 'n32')).toBe(false)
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
    const reads: Record<string, number> = {}
    const grants: Record<string, number> = {}
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const at = join(dir, e.name)
        if (e.isDirectory()) walk(at)
        else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
          const text = readFileSync(at, 'utf8')
          if (/\beveryThread(Grant|Sees|Of)\b/.test(text)) asks.push(relative(root, at))
          const calls = text.match(/\breadReach(Of)?\(/g)?.length ?? 0
          if (calls) reads[relative(root, at)] = calls
          const direct = text.match(/\beveryThreadGrant\(/g)?.length ?? 0
          if (direct) grants[relative(root, at)] = direct
        }
      }
    }
    walk(join(root, 'src/main'))
    // Every call of `readReach` (the links, then the switch), by file: its definition and the registry's (2), a search
    // hit and app_read_thread's digest (apptools.ts), thread.fleet's read for another computer, and a master's sister's
    // reads of its batch threads (index.ts). A new caller fails here: a write, start, seed, hold or a parent's wait asks
    // `reachConfirmed`, the links alone.
    expect(reads).toEqual({ 'src/main/server/work/scope.ts': 1, 'src/main/server/sessions.ts': 2, 'src/main/server/apptools.ts': 2, 'src/main/server/fleet/threads.ts': 1, 'src/main/server/index.ts': 1 })
    // The grant asked straight, by file: its definition and `readReach`'s ask (scope.ts), and the local list's two
    // (apptools.ts: which Work threads it shows, and whether to show any).
    expect(grants).toEqual({ 'src/main/server/work/scope.ts': 2, 'src/main/server/apptools.ts': 2 })
    // The rule (scope.ts), the local list and search (apptools.ts), the far reads (fleet/threads.ts), his press and its
    // read (links/index.ts), and the re-export orchestration.ts makes for apptools: no pillar's tools, no add-on scope.
    expect(asks.sort()).toEqual(['src/main/server/apptools.ts', 'src/main/server/fleet/everyThread.ts', 'src/main/server/fleet/threads.ts', 'src/main/server/orchestration.ts', 'src/main/server/work/links/index.ts', 'src/main/server/work/scope.ts'])
  })
})
