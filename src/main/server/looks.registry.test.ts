import { deliverOnRecord } from './forward'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PROTOTYPE_NO_MERGE } from '@shared/review'
import { WORK_SETTING_KEY } from '@shared/work'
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
import { loadClaudeSdk } from './claudeSdk'

// The in-process servers build from the SDK a Claude start loads (claudeSdk.ts).
beforeAll(() => loadClaudeSdk())

/** His press names the picture on his screen: the look's present revision, as a window sends it. */
const saw = (looks: { get(id: string): { looks: { id: string; title: string; rev?: string }[] }; find(doc: never, named: string): { rev?: string } | null }, proto: { id: string }, args: { look: string; notes?: string; rev?: string }) =>
  ({ ...args, rev: args.rev ?? looks.find(looks.get(proto.id) as never, args.look)?.rev })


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
    await vi.waitFor(() => expect(sends.has(proto.id)).toBe(true))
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
    const built = await looks.build(registry.get(id)!, saw(looks, registry.get(id)!, { look: feed.id }), { kind: 'owner' })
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

    const built = (await looks.build(registry.get(proto.id)!, saw(looks, registry.get(proto.id)!, { look: 'A' }), { kind: 'owner' })) as { threadId: string }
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

describe('a prototype in a job with no repo', () => {
  it('is a Work thread with the look tools and no merge, pins a picture from its own folder, and Build this starts a Work build in the job', async () => {
    store.setSetting('workspace.root', root)
    store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
    const folder = join(root, 'Work', 'flyers')
    await mkdir(folder, { recursive: true })
    const job = await registry.createWorkspace(folder, 'Flyers', { kind: 'work', sector: 'cosmic' })
    const proto = await registry.create({ provider: 'claude', workspaceId: job.id, threadType: 'prototype', title: 'Flyer looks' })
    expect(proto).toMatchObject({ scope: 'work', threadType: 'prototype', workspaceId: job.id, projectId: null, cwd: job.path })
    await registry.send(proto.id, 'Three looks of the flyer', { by: { kind: 'owner' } })
    await settle()
    const first = sends.get(proto.id)![0]
    expect(first).toContain('You are running a PROTOTYPE thread for a job')
    expect(first).not.toContain('git worktree')
    const names = await toolNames(registry.get(proto.id)!)
    expect(names).toEqual(expect.arrayContaining(['pin_look', 'build_look']))
    expect(names).not.toContain('merge_branch')

    // A picture in the job's folder is the thread's own file; one outside it is not.
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)])
    await writeFile(join(folder, 'bold.png'), png)
    await writeFile(join(root, 'elsewhere.png'), png)
    expect(await looks.pin(registry.get(proto.id)!, { title: 'Bold', note: 'Big type', picture: join(folder, 'bold.png') })).toMatch(/^Pinned look A: "Bold"/)
    expect(await looks.pin(registry.get(proto.id)!, { title: 'Stray', note: 'n', picture: join(root, 'elsewhere.png') })).toMatch(/is not one of this thread's files/)
    finish(proto.id)
    await settle(80)

    const built = (await looks.build(registry.get(proto.id)!, saw(looks, registry.get(proto.id)!, { look: 'A' }), { kind: 'owner' })) as { threadId: string }
    expect(typeof built).toBe('object')
    const build = registry.get(built.threadId)!
    // The build is the job's own: a Work build in the job's folder, which lands nothing.
    expect(build).toMatchObject({ scope: 'work', threadType: 'implementation', workspaceId: job.id, projectId: null, cwd: job.path, startedBy: proto.id, title: 'Build Bold' })
    await settle()
    const brief = sends.get(build.id)![0]
    expect(brief).toContain('Build the look he picked from the prototype thread "Flyer looks"')
    expect(brief).toContain('The look was shown as a picture alone: there is no code to start from.')
    expect(brief).not.toContain('scratch branch')
    expect(await toolNames(build)).not.toContain('merge_branch')
  })

  it('from a Work Chat, Build this starts a build that stays a Work Chat', async () => {
    store.setSetting('workspace.root', root)
    store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
    const proto = await registry.create({ provider: 'claude', scope: 'work', threadType: 'prototype', title: 'Card looks' })
    expect(proto).toMatchObject({ scope: 'work', workspaceId: null, projectId: null })
    await registry.send(proto.id, 'Two looks of the card', { by: { kind: 'owner' } })
    await settle()
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)])
    await mkdir(proto.cwd, { recursive: true })
    await writeFile(join(proto.cwd, 'card.png'), png)
    expect(await looks.pin(registry.get(proto.id)!, { title: 'Card', note: 'Plain', picture: join(proto.cwd, 'card.png') })).toMatch(/^Pinned look A/)
    finish(proto.id)
    await settle(80)
    const built = (await looks.build(registry.get(proto.id)!, saw(looks, registry.get(proto.id)!, { look: 'A' }), { kind: 'owner' })) as { threadId: string }
    expect(registry.get(built.threadId)).toMatchObject({ scope: 'work', threadType: 'implementation', workspaceId: null, projectId: null, cwd: proto.cwd, startedBy: proto.id })
  })
})

describe('a build whose host exits before its first message', () => {
  for (const boundary of ['after its row, before its pick', 'after its pick, before its first message'] as const) {
    it(`gets the original brief once, at the next boot, on a fresh registry: the host exited ${boundary}`, async () => {
      const proto = await registry.create({ cwd: root, provider: 'claude', threadType: 'prototype', title: 'Menu looks' })
      await looks.pin(registry.get(proto.id)!, { title: 'Head', note: 'Status leads', url: 'http://localhost:5199/a' })
      // The host goes down at the boundary: the build's row is written, and the next write never happens.
      const real = registry.startWith.bind(registry)
      const spy = vi.spyOn(registry, 'startWith').mockImplementation((input, text, opts) =>
        real(input, text, {
          ...opts,
          before: async (created) => {
            if (boundary === 'after its pick, before its first message') await opts?.before?.(created)
            throw new Error('the host exited')
          }
        })
      )
      expect(await looks.build(registry.get(proto.id)!, saw(looks, registry.get(proto.id)!, { look: 'A' }), { kind: 'owner' })).toMatch(/^refused/)
      spy.mockRestore()
      const build = registry.list().find((s) => s.startedBy === proto.id)!
      expect(build).toMatchObject({ threadType: 'implementation', title: 'Build Head' })
      expect(store.hasUserText(build.id)).toBe(false)

      // The host comes back: a fresh registry and looks on the same database.
      looks.attach()()
      await registry.close()
      const again = new SessionRegistry(store)
      const fresh = new Looks({ registry: again, store, attachmentDir: (session) => join(root, 'attachments', session.id) })
      fresh.attach()
      await settle(80)
      const firsts = again.eventsAfter(build.id, 0).filter((r) => r.event.type === 'user-text')
      expect(firsts).toHaveLength(1)
      expect((firsts[0].event as { text: string }).text).toContain('Build the look he picked from the prototype thread "Menu looks"')
      // The pick names it, and a press opens it: nothing more is sent, and no second build starts.
      expect(fresh.get(proto.id).picks).toMatchObject([{ threadId: build.id }])
      expect(await fresh.build(again.get(proto.id)!, saw(fresh, proto, { look: 'A' }), { kind: 'owner' })).toEqual({ threadId: build.id, title: 'Build Head' })
      expect(again.eventsAfter(build.id, 0).filter((r) => r.event.type === 'user-text')).toHaveLength(1)
      expect(again.list().filter((s) => s.startedBy === proto.id)).toHaveLength(1)
      await again.close()
      registry = new SessionRegistry(store)
    })
  }

  for (const boundary of ['after its row, before its pick', 'after its pick, before its first message'] as const) {
    it(`a rebuild after an archived first build, its host exiting ${boundary}, is the look's one build and gets its owner, at the next press and at boot alike`, async () => {
      const proto = await registry.create({ cwd: root, provider: 'claude', threadType: 'prototype', title: 'Menu looks' })
      await looks.pin(registry.get(proto.id)!, { title: 'Head', note: 'Status leads', url: 'http://localhost:5199/a' })
      // His first build of A, archived since: its pick still names it.
      const first = (await looks.build(registry.get(proto.id)!, saw(looks, registry.get(proto.id)!, { look: 'A' }), { kind: 'owner' })) as { threadId: string }
      await registry.setArchived(first.threadId, true)
      const owned: string[] = []
      ;(looks as unknown as { deps: { onBuilt?: (p: unknown, b: { id: string }) => void } }).deps.onBuilt = (_p, b) => void owned.push(b.id)
      const real = registry.startWith.bind(registry)
      const spy = vi.spyOn(registry, 'startWith').mockImplementation((input, text, opts) =>
        real(input, text, {
          ...opts,
          before: async (created) => {
            if (boundary === 'after its pick, before its first message') await opts?.before?.(created)
            throw new Error('the host exited')
          }
        })
      )
      expect(await looks.build(registry.get(proto.id)!, saw(looks, registry.get(proto.id)!, { look: 'A' }), { kind: 'owner' })).toMatch(/^refused/)
      spy.mockRestore()
      const second = registry.list().find((s) => s.startedBy === proto.id && s.id !== first.threadId)!
      // The next press finds that build, keeps its pick over the archived one's, hands it its owner and sends its
      // brief once: no third build.
      expect(await looks.build(registry.get(proto.id)!, saw(looks, registry.get(proto.id)!, { look: 'A' }), { kind: 'owner' })).toEqual({ threadId: second.id, title: 'Build Head' })
      expect(looks.get(proto.id).picks.filter((pick) => pick.lookId === looks.get(proto.id).looks[0].id).map((pick) => pick.threadId)).toEqual([second.id])
      expect(owned).toContain(second.id)
      expect(registry.eventsAfter(second.id, 0).filter((r) => r.event.type === 'user-text')).toHaveLength(1)
      expect(registry.list().filter((s) => s.startedBy === proto.id && !s.archived)).toHaveLength(1)
    })
  }

  it('a build recovered at boot gets its owner as a fresh start does', async () => {
    const proto = await registry.create({ cwd: root, provider: 'claude', threadType: 'prototype', title: 'Menu looks' })
    await looks.pin(registry.get(proto.id)!, { title: 'Head', note: 'Status leads', url: 'http://localhost:5199/a' })
    const real = registry.startWith.bind(registry)
    const spy = vi.spyOn(registry, 'startWith').mockImplementation((input, text, opts) =>
      real(input, text, {
        ...opts,
        before: async () => {
          throw new Error('the host exited')
        }
      })
    )
    await looks.build(registry.get(proto.id)!, saw(looks, registry.get(proto.id)!, { look: 'A' }), { kind: 'owner' })
    spy.mockRestore()
    const build = registry.list().find((s) => s.startedBy === proto.id)!
    looks.attach()()
    await registry.close()
    const again = new SessionRegistry(store)
    const owned: string[] = []
    const fresh = new Looks({ registry: again, store, attachmentDir: (session) => join(root, 'attachments', session.id), onBuilt: (_p, b) => void owned.push(b.id) })
    fresh.attach()
    await settle(80)
    expect(owned).toEqual([build.id])
    expect(fresh.get(proto.id).picks).toMatchObject([{ threadId: build.id }])
    await again.close()
    registry = new SessionRegistry(store)
  })
})

describe("his word to a prototype's build_look, as the log takes it", () => {
  it('counts a message of his only once it is on the log, as of when he submitted it: a queued one before the pin, one he took back, and the notes the host sends grant nothing', async () => {
    const proto = await registry.create({ cwd: root, provider: 'claude', threadType: 'prototype', title: 'Menu looks' })
    const owner = { kind: 'owner' } as const
    const asThread = { kind: 'thread', sessionId: proto.id } as const
    await registry.send(proto.id, 'Prototype the menu', { by: owner })
    await settle()
    // While it works he queues "show me three", before any look is pinned.
    registry.queueAdd(proto.id, 'show me three', { by: owner })
    await settle(5)
    await looks.pin(registry.get(proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/a' })
    finish(proto.id)
    await settle(80)
    // The queued words went after the pin, but were submitted before it: no word on the look.
    expect(registry.eventsAfter(proto.id, 0).filter((r) => r.event.type === 'user-text')).toHaveLength(2)
    expect(await looks.build(registry.get(proto.id)!, { look: 'A' }, asThread)).toMatch(/^refused: he has written nothing/)
    // Now, with the look on screen, he queues "build A" and takes it back: never sent, nothing granted.
    const queued = registry.queueAdd(proto.id, 'build A', { by: owner })
    if (queued.kind === 'queued') registry.queueRemove(proto.id, queued.item.id)
    expect(await looks.build(registry.get(proto.id)!, { look: 'A' }, asThread)).toMatch(/^refused: he has written nothing/)
    // His notes on the look reach the thread as a message of his, written by the host: no word to build either.
    finish(proto.id)
    await settle(80)
    looks.note(proto.id, { lookId: looks.get(proto.id).looks[0].id, text: 'Bigger title' }, owner)
    expect(typeof (await looks.sendNotes(proto.id, owner))).toBe('object')
    expect(await looks.build(registry.get(proto.id)!, { look: 'A' }, asThread)).toMatch(/^refused: he has written nothing/)
    // He writes "build A" and it goes: the thread may act on it.
    finish(proto.id)
    await settle(80)
    await registry.send(proto.id, 'build A', { by: owner })
    expect(await looks.build(registry.get(proto.id)!, { look: 'A' }, asThread)).toMatchObject({ title: 'Build Head' })
  })
})

describe('a gallery pick after he deleted its master', () => {
  it('starts a build in no batch, which lands on its own: a deleted master is gone (I R5-S1)', async () => {
    const master = await pinnedMaster()
    const batches2 = batches
    batches2.setRules(master, { land: 'all-at-once' } as never)
    const proto = await registry.create({ cwd: root, provider: 'claude', threadType: 'prototype', title: 'Menu looks', masterId: master } as never)
    await looks.pin(registry.get(proto.id)!, { title: 'Head', note: 'n', url: 'http://localhost:5199/a' })
    // Cleaning up, he deletes the master: deletion follows parentId, so the prototype survives naming it.
    await registry.delete(master)
    expect(registry.get(master)).toBeNull()
    expect(registry.get(proto.id)!.masterId).toBe(master)
    // Later, from the Prototypes page, Build this.
    const built = (await looks.build(registry.get(proto.id)!, saw(looks, registry.get(proto.id)!, { look: 'A' }), { kind: 'owner' })) as { threadId: string }
    expect(registry.get(built.threadId)!.masterId ?? null).toBeNull()
    // Its landing is held by nothing; and a thread still naming the deleted master is held by nothing either.
    expect(batches.hold(registry.get(built.threadId)!, { cwd: root, branch: 'build-head', target: 'master', push: false, subjects: ['Head'], head: 'a'.repeat(40) })).toBeNull()
    expect(batches.hold(registry.get(proto.id)!, { cwd: root, branch: 'x', target: 'master', push: false, subjects: ['x'], head: 'b'.repeat(40) })).toBeNull()
  })
})
