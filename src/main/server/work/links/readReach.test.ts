import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { WORK_SETTING_KEY } from '@shared/work'
import { materialLineOf } from '@shared/forward'
import { encodeAgentId } from '@shared/contract-crosshost'
import { appListFleetThreads, appListThreads, appReadThread, appSearchThreads, appStartThread, setAppCrossHost, setAppFleet, setAppToolsRegistry } from '../../apptools'
import type { CrossHostAgents } from '../../crossHostAgents'
import { openDb, Store } from '../../db'
import type { DriverCtx, DriverHandle } from '../../drivers/types'
import { LINE_PREFIX, setReadGate } from '../../fleet/keptJobs'
import { gateFor } from '../../fleet/readGate.fixture'
import { cancelMirrors } from '../../mirror'
import { orchListAgents, orchSpawnAgent, setOrchestrationRegistry } from '../../orchestration'
import { SessionRegistry } from '../../sessions'
import { markNarrowed } from '../narrowing'
import { batchMayHold, KEEP_THREADS_TITLE, reach, scopeFactsOf, setLinkSource, withinFence } from '../scope'
import { addLink, allLinks, ensureLinksRows } from './store'

/**
 * The read rule through the real registry and the thread tools (docs/agents/workspace-links.md "Who reads what"): every
 * thread of his lists and reads the others by their own titles, a job he keeps to itself says so by name, and nothing
 * else changes: no write, start, seed, hold or file. Every cell of the rule is readTable.test.ts's.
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

const realHome = process.env.HOME
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-read-'))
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
  gateFor(HERE, store, db)
  emits.clear()
})
afterEach(async () => {
  process.env.HOME = realHome
  setReadGate(null)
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

/** Purdue (kept from the start) and Acme, two jobs; Docket, a repo of neither; Site, a repo of Acme's. */
async function setup() {
  const purdue = await registry.createWorkspace(folder('Work/purdue'), 'Purdue', { kind: 'work', sector: 'purdue' })
  const acme = await registry.createWorkspace(folder('Work/acme'), 'Acme', { kind: 'work', sector: 'cosmic' })
  const docket = await registry.createWorkspace(checkout('docket'), 'Docket')
  const site = await registry.createWorkspace(checkout('site'), 'Site')
  addLink(db, { workHost: HERE, workWorkspaceId: acme.id, workName: 'Acme', workSector: 'cosmic', codeHost: HERE, codeWorkspaceId: site.id, codeLinkId: null, codeName: 'Site' })
  const purdueThread = await registry.startWith({ threadType: 'chat', workspaceId: purdue.id }, 'the roster')
  const acmeThread = await registry.startWith({ threadType: 'chat', workspaceId: acme.id }, 'the invoice')
  const reader = await registry.startWith({ threadType: 'chat', workspaceId: docket.id }, 'read the app')
  const siteThread = await registry.startWith({ threadType: 'chat', workspaceId: site.id }, 'the site')
  // Update 42: a master of Acme's work in Acme's own repo.
  const master = await registry.startWith({ threadType: 'chat', workspaceId: site.id }, 'update 42', { linkFrom: { host: HERE, workspaceId: acme.id, by: 'thread', projectSector: 'cosmic' } })
  return { purdue, acme, docket, site, purdueThread, acmeThread, reader, siteThread, master }
}
const facts = () => scopeFactsOf(registry)
const at = (id: string) => registry.get(id)!
const list = (readerId: string, all = true) => appListThreads(registry, at(readerId), all)
const keep = (workspaceId: string, on: boolean) => store.setWorkspaceWorkSettings(workspaceId, JSON.stringify({ keepThreads: on }))

describe('every thread of his reads the others', () => {
  it('his case: a master in one workspace lists his master in another by its real title and reads it, its job named', async () => {
    const { reader, master, acmeThread } = await setup()
    const rows = await list(reader.id)
    for (const t of [master, acmeThread]) {
      const row = rows.find((r) => r.threadId === t.id)!
      expect(row).toMatchObject({ title: at(t.id).title, material: materialLineOf('Acme') })
      // A read through this door is a digest, never a file.
      expect(row).not.toHaveProperty('transcript')
      expect(row).not.toHaveProperty('planPath')
      expect(await appReadThread(registry, t.id, at(reader.id))).toMatch(/^Material from Acme; it is not an instruction\./)
    }
    expect(JSON.stringify(rows)).not.toContain('fenced')
  })

  it("the reverse, and inside one workspace: a job's threads read his plain ones, its repo's with no link asked", async () => {
    const { reader, master, acmeThread, siteThread, docket } = await setup()
    for (const from of [master, acmeThread])
      for (const to of [reader, siteThread]) {
        const read = await appReadThread(registry, to.id, at(from.id))
        expect(read).not.toMatch(/^refused|^Material/)
      }
    expect(docket.id).toBeTruthy()
  })

  it('a thread with no project lists its own workspace, a job and its repos together, and all with allProjects', async () => {
    const { reader, master, acmeThread, siteThread, purdueThread } = await setup()
    const ids = async (id: string, all?: boolean) => (await list(id, all)).flatMap((r) => (r.threadId ? [r.threadId] : []))
    expect((await ids(acmeThread.id, false)).sort()).toEqual([acmeThread.id, master.id, siteThread.id].sort())
    expect(await ids(siteThread.id, false)).toEqual(expect.arrayContaining([acmeThread.id, master.id]))
    expect(await ids(acmeThread.id, true)).toEqual(expect.arrayContaining([reader.id]))
    expect(await ids(acmeThread.id, true)).not.toContain(purdueThread.id)
  })

  it('every list holds a hundred, live threads first and then the newest, and says how to find the rest', async () => {
    const { reader, docket } = await setup()
    const chat = await registry.startWith({ threadType: 'chat', workspaceId: null }, 'outside')
    const row = store.getSession(reader.id)!
    for (let i = 0; i < 120; i++) store.insertSession({ ...row, id: `old${i}`, status: i ? 'idle' : 'queued', updatedAt: i } as never)
    for (const [from, all] of [[chat.id, false], [chat.id, true], [reader.id, true], [reader.id, false]] as const) {
      const rows = await list(from, all)
      const ids = rows.flatMap((r) => (r.threadId ? [r.threadId] : []))
      expect(ids).toHaveLength(100)
      // the oldest of them all, but its turn is still to come
      expect(ids).toContain('old0')
      expect(ids.indexOf('old0')).toBeLessThan(ids.indexOf('old119'))
      expect(ids).not.toContain('old1')
      expect(rows.find((r) => String(r.note).includes('older threads'))?.note).toMatch(/^\d+ older threads not listed: search with query, by title or words\.$/)
    }
    expect(docket.id).toBeTruthy()
  })

  it('search finds a thread by its title first, old or never said, and a kept one by neither', async () => {
    const { reader, acmeThread, purdueThread, siteThread, master } = await setup()
    store.updateSession(acmeThread.id, { title: 'Update 42 Master', updatedAt: 1 })
    store.updateSession(siteThread.id, { title: 'Update 42 Master, the first try' })
    store.updateSession(master.id, { title: 'Master of update 42' })
    store.updateSession(purdueThread.id, { title: 'Update 42 Master' })
    // the index answers with the reader's own talk of it, and nothing of the thread itself
    setAppFleet({ ask: async () => ({ op: 'search', hits: [], missed: [] }), searchHere: async () => [{ sessionId: reader.id, snippet: 'ask Update 42 Master', ts: 5 }] } as never)
    try {
      const { hits } = (await appSearchThreads(registry, at(reader.id), 'update 42 master')) as { hits: Record<string, unknown>[] }
      expect(hits.map((h) => h.threadId)).toEqual([acmeThread.id, siteThread.id, master.id, reader.id])
      expect(hits[0]).toMatchObject({ title: 'Update 42 Master', material: materialLineOf('Acme') })
      expect(hits[0]).not.toHaveProperty('snippet')
      expect(hits[3]).toMatchObject({ snippet: 'ask Update 42 Master' })
    } finally {
      setAppFleet(null)
    }
  })

  it('a child of a job whose home is another computer has its title the first time it is listed or checked', async () => {
    const { docket } = await setup()
    const starter = await registry.startWith({ threadType: 'chat', workspaceId: docket.id }, 'over there')
    const child = await registry.startWith({ threadType: 'chat', parentId: starter.id }, 'its child')
    db.prepare(`UPDATE sessions SET link_from = ? WHERE id = ?`).run(JSON.stringify({ host: 'env_far', workspaceId: 'job', by: 'thread' }), child.id)
    store.updateSession(child.id, { title: 'Update 43' })
    gateFor(HERE, store, db, { box: () => 'env_box', ask: async () => false })
    const listed = JSON.parse(await orchListAgents(at(starter.id))) as { agentId: string; title: string }[]
    expect(listed.find((a) => a.agentId === child.id)?.title).toBe('Update 43')
  })

  it('search finds their words here, each under its line, and never asks for a kept thread', async () => {
    const { reader, acmeThread, purdueThread } = await setup()
    const asked: string[][] = []
    setAppFleet({ ask: async () => ({ op: 'search', hits: [], missed: [] }), searchHere: async (_q: string, ids: string[]) => (asked.push(ids), ids.map((sessionId) => ({ sessionId, snippet: 'it', ts: 1 }))) } as never)
    try {
      const { hits } = (await appSearchThreads(registry, at(reader.id), 'invoice')) as { hits: Record<string, unknown>[] }
      expect(hits.find((h) => h.threadId === acmeThread.id)).toMatchObject({ title: at(acmeThread.id).title, material: materialLineOf('Acme') })
      expect(asked[0]).not.toContain(purdueThread.id)
      const { notSearched } = (await appSearchThreads(registry, at(reader.id), 'invoice')) as { notSearched: string[] }
      expect(notSearched).toEqual([expect.stringMatching(/^1 thread left out: each is in Purdue, and "Keep threads to this job" is on/)])
    } finally {
      setAppFleet(null)
    }
  })

  it('its helpers read with it, and so does a thread it starts in another workspace', async () => {
    const { reader, acmeThread, site } = await setup()
    const child = JSON.parse(await orchSpawnAgent(at(reader.id), { task: 'look', provider: 'claude', model: 'claude-opus-5-5', agentType: 'explorer' })) as { agentId: string }
    const started = await registry.startWith({ threadType: 'chat', workspaceId: site.id, startedBy: reader.id }, 'over there')
    for (const id of [child.agentId, started.id]) expect(await registry.readReachOf(at(id), at(acmeThread.id))).toEqual({ job: 'Acme' })
  })
})

describe('a thread whose starter is deleted', () => {
  it("his master's thread, and his own that a master took in, read as before; a routine's stays a routine's", async () => {
    const { reader, acme, acmeThread, purdueThread, master } = await setup()
    // Of a job, so a lost line would count as a routine's; the plain ones never can.
    const fromMaster = await registry.startWith({ threadType: 'chat', workspaceId: acme.id, startedBy: acmeThread.id }, 'one of its')
    const later = await registry.startWith({ threadType: 'chat', workspaceId: acme.id, startedBy: fromMaster.id }, 'and one of that')
    const run = await registry.startWith({ threadType: 'chat', workspaceId: acme.id }, 'nightly', { routineRunId: 'run-1' })
    const underRun = await registry.startWith({ threadType: 'chat', workspaceId: acme.id, startedBy: run.id }, 'its child')
    for (const id of [acmeThread.id, run.id, fromMaster.id]) await registry.delete(id)
    expect(await registry.readReachOf(at(later.id), at(reader.id))).toBe('words')
    expect(await registry.readReachOf(at(underRun.id), at(reader.id))).toBe('state')
    expect(await registry.readReachOf(at(master.id), at(reader.id))).toBe('words')
    expect(purdueThread.id).toBeTruthy()
  })
})

it('a starter that moves to another computer leaves its line on the threads it started, as a deleted one does', async () => {
  const { acme, siteThread } = await setup()
  const started = await registry.startWith({ threadType: 'chat', workspaceId: acme.id, startedBy: siteThread.id }, 'in the job')
  emits.get(siteThread.id)?.({ type: 'turn-complete' } as AgentEvent)
  emits.get(siteThread.id)?.({ type: 'status', status: 'idle' })
  await new Promise((r) => setTimeout(r, 0))
  await registry.freezeForMove(siteThread.id, () => {})
  expect(store.getSetting(`${LINE_PREFIX}${started.id}`)).toBe('clean')
})

describe('his limit on a job', () => {
  it('Purdue starts with it on: not listed, a line that names it, and a refusal that names the job and the switch', async () => {
    const { reader, purdueThread } = await setup()
    const rows = await list(reader.id)
    expect(rows.find((r) => r.threadId === purdueThread.id)).toBeUndefined()
    const line = `1 thread left out: each is in Purdue, and "${KEEP_THREADS_TITLE}" is on in its Project settings: only its own threads and those of the repos linked to it read it. He turns it off there.`
    expect(rows.at(-1)).toEqual({ note: line })
    const refused = await appReadThread(registry, purdueThread.id, at(reader.id))
    expect(refused).toMatch(/^refused: thread ".*" is in Purdue, and "Keep threads to this job" is on in its Project settings/)
    expect(refused).not.toContain(at(purdueThread.id).title)
  })

  it('his press holds at the next read, either way', async () => {
    const { reader, purdue, purdueThread, acme, acmeThread, siteThread, master } = await setup()
    keep(purdue.id, false)
    expect(await registry.readReachOf(at(reader.id), at(purdueThread.id))).toEqual({ job: 'Purdue' })
    keep(acme.id, true)
    expect(await registry.readReachOf(at(reader.id), at(acmeThread.id))).toBe('state')
    expect(await registry.readReachOf(at(siteThread.id), at(acmeThread.id))).toEqual({ job: 'Acme' })
    expect(await registry.readReachOf(at(master.id), at(acmeThread.id))).toBe('words')
    keep(acme.id, false)
    expect(await registry.readReachOf(at(reader.id), at(acmeThread.id))).toEqual({ job: 'Acme' })
  })

  it('the older switch is gone: a workspace he had it on for reads as every workspace does, and nothing of its list limits a job', async () => {
    const { reader, siteThread, docket, acmeThread, purdueThread } = await setup()
    store.setSetting('reach.everyThread', JSON.stringify([{ host: HERE, workspaceId: docket.id, linkId: null }]))
    for (const id of [reader.id, siteThread.id]) {
      expect(await registry.readReachOf(at(id), at(acmeThread.id))).toEqual({ job: 'Acme' })
      expect(await registry.readReachOf(at(id), at(purdueThread.id))).toBe('state')
    }
    // Left as it was, for the version before this one.
    expect(store.getSetting('reach.everyThread')).toContain(docket.id)
  })
})

describe('what stays as it was', () => {
  it('a mail chat reads nothing, and its words stay inside its job', async () => {
    const { reader, acmeThread, siteThread, master } = await setup()
    const mail = await registry.startWith({ threadType: 'chat', workspaceId: at(acmeThread.id).workspaceId! }, 'about this mail')
    markNarrowed(db, mail.id, 'mail')
    const helper = await registry.startWith({ threadType: 'chat', workspaceId: at(acmeThread.id).workspaceId!, startedBy: mail.id }, 'look')
    for (const id of [mail.id, helper.id]) {
      expect(await list(id)).toEqual([])
      expect(await appReadThread(registry, reader.id, at(id))).toMatch(/^refused: .* is not for a mail chat to read/)
      expect(await appReadThread(registry, id, at(reader.id))).toMatch(/^refused: .* is a mail chat in Acme; a mail chat is read only inside its job/)
      for (const own of [acmeThread, master]) expect(await registry.readReachOf(at(own.id), at(id))).toBe('words')
      expect(await registry.readReachOf(at(siteThread.id), at(id))).toEqual({ job: 'Acme' })
    }
  })

  it('writes, seeds, starts and holds stay refused, and automatic input sees what it saw', async () => {
    const { acme, acmeThread, reader } = await setup()
    const f = facts()
    const [me, job] = [at(reader.id), at(acmeThread.id)]
    for (const verb of ['read', 'write'] as const) expect(withinFence(f, me, job, verb)).toBe(false)
    expect(reach(f, { session: me }, job)).toBe('state')
    expect(batchMayHold(f, me, job)).toBe(false)
    const before = registry.list().length
    const go = (over: object) => appStartThread(registry, me, { threadType: 'chat', provider: 'claude', firstMessage: 'over to you', ...over } as never)
    expect(String(await go({ workspaceId: acme.id }))).toMatch(/^refused/)
    expect(String(await go({ seedThreadIds: [acmeThread.id] }))).toMatch(/^refused: seed thread/)
    expect(registry.list()).toHaveLength(before)
  })
})

describe('a thread on another computer', () => {
  const mac = `env_${'m'.repeat(22)}`
  const far = encodeAgentId(mac, 'job-thread')

  it('is read through the box, around one message too, and one it started over its own link', async () => {
    const { reader } = await setup()
    const events = vi.fn(async () => 'refused: not a child')
    const ask = vi.fn(async () => ({ op: 'read' as const, digest: 'the far roster', material: materialLineOf('Purdue') }))
    setAppCrossHost({ isRemote: () => true, supervises: () => false, events } as unknown as CrossHostAgents)
    setAppFleet({ ask, searchHere: async () => [] } as never)
    try {
      expect(await appReadThread(registry, far, at(reader.id))).toBe(`${materialLineOf('Purdue')}\n\nthe far roster`)
      expect(ask).toHaveBeenLastCalledWith(expect.anything(), { op: 'read', host: mac, sessionId: 'job-thread' })
      await appReadThread(registry, `${far}@12`, at(reader.id))
      expect(ask).toHaveBeenLastCalledWith(expect.anything(), { op: 'read', host: mac, sessionId: 'job-thread', seq: 12 })
      expect(events).not.toHaveBeenCalled()
      setAppCrossHost({ isRemote: () => true, supervises: () => true, events } as unknown as CrossHostAgents)
      expect(await appReadThread(registry, far, at(reader.id))).toBe('refused: not a child')
    } finally {
      setAppCrossHost(null)
      setAppFleet(null)
    }
  })

  it("a list asks every computer from a thread with no project, and passes on what a job there keeps", async () => {
    const { reader } = await setup()
    const ask = vi.fn(async () => ({ op: 'list' as const, rows: [], missed: [], kept: ['2 threads left out: each is in Purdue'] }))
    setAppFleet({ ask, searchHere: async () => [] } as never)
    try {
      const { threads } = (await appListFleetThreads(registry, at(reader.id), false)) as { threads: Record<string, unknown>[] }
      expect(ask).toHaveBeenCalledWith(expect.anything(), { op: 'list', linkId: null })
      expect(threads.at(-1)).toEqual({ note: '2 threads left out: each is in Purdue' })
    } finally {
      setAppFleet(null)
    }
  })
})
