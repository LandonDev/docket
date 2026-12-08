import { deliverOnRecord } from './forward'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PROTOTYPE_NO_MERGE } from '@shared/review'
import { showingCount, showingWords } from '@shared/looks'
import type { AgentEvent, SessionMeta } from '../../shared/events'
import { appStartThread, appToolsMcp, setAppToolsRegistry } from './apptools'
import { Batches, setBatches } from './batch'
import { hostBoardDigests } from './boardDigest'
import { openDb, Store } from './db'
import type { DriverCtx, DriverHandle } from './drivers/types'
import { hisNotesOf, hisRowsOf, Looks, setLooks } from './looks'
import { MergeReviews } from './mergeReview'
import { cancelMirrors } from './mirror'
import { batchMembershipOf, setOrchestrationRegistry } from './orchestration'
import { SessionRegistry } from './sessions'

/**
 * A prototype thread end to end on a real registry, store and batch, with a
 * fake claude driver (docs/agents/prototype-threads.md): a master starts it
 * as a type of its own, it alone is listed the look tools, it pins looks,
 * its board row shows them and the batch ends without it, merge_branch
 * refuses it, and his pick starts an implementation thread in the master's
 * batch and tells the master which look won.
 */
const emits = new Map<string, (e: AgentEvent) => void>()
const sends = new Map<string, string[]>()

vi.mock('./drivers', () => {
  const fake = (driverId: string) => ({
    id: driverId,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
      const id = ctx.session.id
      emits.set(id, ctx.emit)
      return {
        confirmsSteers: true,
        whisper: async () => true,
        send: async (text: string) => {
          sends.set(id, [...(sends.get(id) ?? []), text])
          ctx.emit({ type: 'status', status: 'running' })
        },
        interrupt: () => {},
        alive: () => true,
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex') } }
})

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let batches: Batches
let looks: Looks
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-looks-registry-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  setOrchestrationRegistry(registry)
  setAppToolsRegistry(registry)
  looks = new Looks({
    registry,
    store,
    attachmentDir: (session) => join(root, 'attachments', session.id),
    hisNotes: (sessionId) => hisNotesOf((opts) => store.readRows(sessionId, opts), (by) => by.kind === 'owner'),
    deliver: (thread, text, by) => deliverOnRecord(registry, thread, text, by),
    // The receipt read from the real log, as the server reads it.
    hisRows: (sessionId) => hisRowsOf((opts) => store.readRows(sessionId, opts), (by) => by.kind === 'owner'),
    membership: (starter) => batchMembershipOf(starter)
  })
  looks.attach()
  setLooks(looks)
  batches = new Batches({
    registry,
    store,
    runGate: async () => ({ ok: true, log: 'stub', ms: 1, exitCode: 0 }),
    branchOf: async () => 'master',
    looks: (sessionId) => looks.get(sessionId)
  })
  batches.attach()
  setBatches(batches)
  emits.clear()
  sends.clear()
})
afterEach(async () => {
  cancelMirrors()
  setBatches(null)
  setLooks(null)
  batches.dispose()
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const settle = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms))
const emit = (id: string, e: AgentEvent): void => emits.get(id)!(e)
/** A turn ends the way the real driver ends it: turn-complete, then idle. */
const finish = (id: string): void => {
  emit(id, { type: 'turn-complete' } as AgentEvent)
  emit(id, { type: 'status', status: 'idle' })
}

/** The master ends each turn a report started, until none is left waiting for its settle. */
async function drain(master: string): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await settle(80)
    if (registry.get(master)?.status !== 'running') return
    finish(master)
  }
}

async function pinnedMaster(): Promise<string> {
  const ws = await registry.createWorkspace(root, 'ws')
  const project = await registry.createProject(ws.id, 'P', 'local')
  const master = await registry.create({ cwd: root, provider: 'claude', projectId: project.id, threadType: 'chat', title: 'Menu batch' })
  registry.setMaster(master.id, true)
  await registry.send(master.id, 'open the batch')
  await settle()
  // Its first turn is over: a report reaches it at once, not at its next settle.
  finish(master.id)
  await settle()
  return master.id
}

async function toolNames(session: SessionMeta): Promise<string[]> {
  const server = appToolsMcp(session).instance
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'looks', version: '0' })
  await Promise.all([server.connect(a), client.connect(b)])
  const names = (await client.listTools()).tools.map((tool) => tool.name)
  await client.close()
  return names
}

describe('a prototype thread on a real registry', () => {
  it('starts as its own type in the master\'s batch, alone lists the look tools, and is refused at merge_branch', async () => {
    const master = await pinnedMaster()
    const started = await appStartThread(registry, registry.get(master)!, { threadType: 'prototype', provider: 'claude', model: 'claude-haiku-5-5', firstMessage: 'Prototype four looks of the menu', title: 'Menu looks' })
    expect(typeof started).toBe('object')
    const proto = registry.get((started as { threadId: string }).threadId)!
    expect(proto).toMatchObject({ threadType: 'prototype', masterId: master, startedBy: master, title: 'Menu looks' })
    // Its first message carries the type's rules.
    expect(sends.get(proto.id)![0]).toContain('You are running a PROTOTYPE thread')
    expect(sends.get(proto.id)![0]).toContain('pin_look')

    const mine = await toolNames(proto)
    expect(mine).toEqual(expect.arrayContaining(['pin_look', 'build_look', 'merge_branch']))
    const impl = await registry.create({ cwd: root, provider: 'claude', threadType: 'implementation', title: 'Impl' })
    const theirs = await toolNames(impl)
    expect(theirs).not.toContain('pin_look')
    expect(theirs).not.toContain('build_look')

    const reviews = new MergeReviews({ registry, store })
    expect(await reviews.mergeBranch(registry.get(proto.id)!, {})).toBe(PROTOTYPE_NO_MERGE)
  })

  it('pins looks, shows them on its board row once it stops, and the batch ends without it', async () => {
    const master = await pinnedMaster()
    const started = (await appStartThread(registry, registry.get(master)!, { threadType: 'prototype', provider: 'claude', model: 'claude-haiku-5-5', firstMessage: 'Prototype the menu', title: 'Menu looks' })) as { threadId: string }
    const id = started.threadId
    await settle()
    for (const title of ['Head', 'Feed', 'Two modes']) {
      const shot = join(root, `${title}.png`)
      await writeFile(shot, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 1, 2, 3]))
      expect(await looks.pin(registry.get(id)!, { title, note: `${title} note`, picture: shot, branch: 'proto/menu' })).toMatch(/^Pinned look/)
    }
    const digests = hostBoardDigests(registry, store, () => true, undefined, undefined, looks)
    // Still working: the pictures are there, the state is not yet "showing", and the batch is open.
    expect(digests.digest(registry.get(id)!).looks).toMatchObject({ count: 3, showing: false })
    expect(batches.open(master)).toBe(true)

    finish(id)
    await settle(80)
    const digest = digests.digest(registry.get(id)!)
    expect(digest.looks).toMatchObject({ count: 3, round: 1, showing: true })
    expect(digest.looks!.thumbs.map((t) => t.title)).toEqual(['Head', 'Feed', 'Two modes'])
    expect(showingWords(digest.looks!.count)).toBe('Showing you 3 looks')
    // The batch does not wait on his pick: it has ended, with nothing landed and no thread blocking it.
    const state = batches.get(master)
    expect(state.blocked).toBeNull()
    expect(batches.open(master)).toBe(false)
    expect(state.steps.find((s) => s.kind === 'land')).toMatchObject({ status: 'passed', detail: 'nothing landed' })
    // Archive done leaves it while it shows looks he has not picked from.
    expect(state.done).toEqual([])
    // The master is told the batch is done and that the thread is showing looks, with their pictures: whichever
    // report its harness took first, the other at its next settle.
    await drain(master)
    expect(sends.get(master)!.some((text) => text.includes('The batch is done: nothing landed'))).toBe(true)
    const report = sends.get(master)!.find((text) => text.includes('It is showing him 3 looks'))
    expect(report).toContain('A "Head": Head note Picture: ')
  })

  it('a prototype that leaves its dev server running ends its turn watching it: it shows its looks, the batch ends, its master gets the looks, and it does not move', async () => {
    const master = await pinnedMaster()
    const started = (await appStartThread(registry, registry.get(master)!, { threadType: 'prototype', provider: 'claude', model: 'claude-haiku-5-5', firstMessage: 'Prototype the menu', title: 'Menu looks' })) as { threadId: string }
    const id = started.threadId
    await settle()
    for (const title of ['Head', 'Feed']) await looks.pin(registry.get(id)!, { title, note: `${title} note`, url: `http://localhost:5199/${title}`, branch: 'proto/menu' })
    // Its turn ends with the dev server still up, as its first message told it: the harness watches the task.
    emit(id, { type: 'background-tasks', tasks: ['bun run dev'], items: [{ id: 't1', label: 'bun run dev', kind: 'shell', startedAt: 1 }] })
    emit(id, { type: 'turn-complete' } as AgentEvent)
    emit(id, { type: 'status', status: 'watching' })
    await settle(80)
    const proto = registry.get(id)!
    expect(proto.status).toBe('watching')
    expect(proto.background?.agents ?? []).toEqual([])
    const digests = hostBoardDigests(registry, store, () => true, undefined, undefined, looks)
    expect(digests.digest(proto).looks).toMatchObject({ count: 2, showing: true })
    // The batch does not wait on a server that runs for good.
    expect(batches.open(master)).toBe(false)
    expect(batches.get(master).done).toEqual([])
    await drain(master)
    const report = sends.get(master)!.find((text) => text.includes('it is watching'))
    expect(report).toContain('It is showing him 2 looks; he picks one in the thread')
    expect(report).toContain('B "Feed": Feed note Live: http://localhost:5199/Feed')
    // A subagent of it still out: the next watching turn shows nothing yet, and its master is not told to pick.
    const sub = await registry.create({ cwd: root, provider: 'claude', parentId: id, title: 'Look C' })
    await registry.send(sub.id, 'build look C')
    await registry.send(id, 'one more look', { by: { kind: 'owner' } })
    await settle()
    const before = sends.get(master)!.length
    emit(id, { type: 'turn-complete' } as AgentEvent)
    emit(id, { type: 'status', status: 'watching' })
    await settle(80)
    expect(registry.get(id)!.background?.agents).toEqual([sub.id])
    expect(digests.digest(registry.get(id)!).looks).toMatchObject({ showing: false })
    await drain(master)
    expect(sends.get(master)!.slice(before).some((text) => text.includes('It is showing him'))).toBe(false)
    finish(sub.id)
    await settle(80)
    // Its looks are a row and pictures of this host: no move carries them, so it stays.
    emit(id, { type: 'background-tasks', tasks: [], items: [] })
    emit(id, { type: 'status', status: 'idle' })
    await settle(80)
    expect(registry.moveBlocker(id)).toBe('the thread has pinned looks, and looks stay on the computer that pinned them')
  })

  it('Build this starts an implementation thread in the master\'s batch, seeded with the look and his words, and the master hears which look won', async () => {
    const master = await pinnedMaster()
    const started = (await appStartThread(registry, registry.get(master)!, { threadType: 'prototype', provider: 'claude', model: 'claude-haiku-5-5', firstMessage: 'Prototype the menu', title: 'Menu looks' })) as { threadId: string }
    const id = started.threadId
    await settle()
    for (const title of ['Head', 'Feed']) await looks.pin(registry.get(id)!, { title, note: `${title} note`, url: `http://localhost:5199/${title}`, branch: 'proto/menu' })
    finish(id)
    await settle(80)
    // He writes a design note in the prototype thread, then presses Build this on Feed.
    await registry.send(id, 'Tighter rows on Feed, and drop the avatars', { by: { kind: 'owner' } })
    await settle()
    finish(id)
    await settle(80)
    const feed = looks.get(id).looks[1]
    const built = await looks.build(registry.get(id)!, { look: feed.id }, { kind: 'owner' })
    expect(typeof built).toBe('object')
    const build = registry.get((built as { threadId: string }).threadId)!
    expect(build).toMatchObject({ threadType: 'implementation', masterId: master, startedBy: id, title: 'Build Feed', projectId: registry.get(id)!.projectId })
    await settle()
    const brief = sends.get(build.id)![0]
    expect(brief).toContain('Build the look he picked from the prototype thread "Menu looks"')
    expect(brief).toContain('look B, "Feed"')
    expect(brief).toContain('Its code is on the scratch branch proto/menu')
    expect(brief).toContain('> Tighter rows on Feed, and drop the avatars')
    // The pick is kept across a fresh read of the row, and the prototype no longer shows looks.
    const fresh = new Looks({ registry, store, attachmentDir: () => root })
    expect(fresh.get(id).picks).toMatchObject([{ lookId: feed.id, threadId: build.id }])
    expect(showingCount({ status: 'idle' }, fresh.get(id))).toBe(0)
    // The master hears which look won.
    await drain(master)
    const told = sends.get(master)!.find((text) => text.includes('he picked a look from prototype thread'))
    expect(told).toContain('look B, "Feed" (Feed note)')
    expect(told).toContain(`Implementation thread "Build Feed" (${build.id}) is building it in your batch`)
    // The build is the batch's work now: the batch is open again until it is done.
    expect(batches.open(master)).toBe(true)
  })

  it("reads the workspace's design system into its first message and a build's, sends his notes as his own message, and lists in its project", async () => {
    const ws = await registry.createWorkspace(root, 'ws')
    const project = await registry.createProject(ws.id, 'P', 'local')
    registry.setWorkspaceDesignSystem(ws.id, { name: 'Kobra on Base UI', docs: ['docs/DESIGN.md'], preview: 'bun run ui:preview', sizes: [], themes: [] })
    const proto = await registry.create({ cwd: root, provider: 'claude', projectId: project.id, threadType: 'prototype', title: 'Menu looks' })
    await registry.send(proto.id, 'Prototype the menu', { by: { kind: 'owner' } })
    await settle()
    expect(sends.get(proto.id)![0]).toContain('Design system first: this workspace builds with Kobra on Base UI: its components and rules are written in docs/DESIGN.md.')
    await looks.pin(registry.get(proto.id)!, { title: 'Head', note: 'Status leads', url: 'http://localhost:5199/a', branch: 'proto/menu' })
    finish(proto.id)
    await settle(80)
    expect(looks.list(project.id).map((doc) => doc.sessionId)).toEqual([proto.id])

    const [head] = looks.get(proto.id).looks
    expect(typeof looks.note(proto.id, { lookId: head.id, text: 'Bigger title' }, { kind: 'owner' })).toBe('object')
    const sent = await looks.sendNotes(proto.id, { kind: 'owner' })
    expect(typeof sent).toBe('object')
    await settle()
    expect(sends.get(proto.id)!.at(-1)).toContain('Note on look A, "Head": Bigger title')
    // His own row, as his Send writes it.
    const rows = await store.readRows(proto.id, { afterSeq: 0, limit: 50, whereSql: `json_extract(payload, '$.type') = 'user-text'` })
    expect(rows.at(-1)!.event).toMatchObject({ type: 'user-text', text: 'Note on look A, "Head": Bigger title', by: { kind: 'owner' } })
    finish(proto.id)
    await settle(80)

    const built = (await looks.build(registry.get(proto.id)!, { look: 'A' }, { kind: 'owner' })) as { threadId: string }
    await settle()
    const brief = sends.get(built.threadId)![0]
    expect(brief).toContain('His notes on this look:\n> Bigger title')
    // The build reads the design system's one line.
    expect(brief).toContain("Design system: this workspace's UI is built with Kobra on Base UI (docs/DESIGN.md), previewed with `bun run ui:preview`.")
  })

  it("a paused thread's notes stay unsent, and nothing waits in its queue", async () => {
    const ws = await registry.createWorkspace(root, 'ws')
    const project = await registry.createProject(ws.id, 'P', 'local')
    const proto = await registry.create({ cwd: root, provider: 'claude', projectId: project.id, threadType: 'prototype', title: 'Menu looks' })
    await registry.send(proto.id, 'Prototype the menu', { by: { kind: 'owner' } })
    await settle()
    await looks.pin(registry.get(proto.id)!, { title: 'Head', note: 'Status leads', url: 'http://localhost:5199/a' })
    expect(registry.get(proto.id)!.status).toBe('running')
    await registry.pauseRun(proto.id)
    expect(registry.get(proto.id)!.status).toBe('paused')
    const [head] = looks.get(proto.id).looks
    looks.note(proto.id, { lookId: head.id, text: 'Bigger title' }, { kind: 'owner' })
    const before = sends.get(proto.id)!.length
    expect(await looks.sendNotes(proto.id, { kind: 'owner' })).toBe('refused: "Menu looks" is paused. Resume it, then send the notes.')
    await settle()
    expect(looks.get(proto.id).notes!.every((note) => note.sentAt === undefined)).toBe(true)
    expect(registry.queueList(proto.id).some((item) => item.text.includes('Bigger title'))).toBe(false)
    expect(sends.get(proto.id)!.length).toBe(before)
  })
})
