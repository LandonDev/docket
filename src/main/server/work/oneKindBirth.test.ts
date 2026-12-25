import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_PRINCIPAL, type Principal } from '@shared/capabilities'
import type { ClientRequest } from '@shared/contract'
import { WORK_SETTING_KEY } from '@shared/work'
import { cancelMirrors } from '../mirror'
import { NOT_A_PERSON } from '../ownerAccess'
import { localRefusal, type LocalAt } from '../localCaller'
import { openDb, Store } from '../db'
import type { DriverCtx, DriverHandle } from '../drivers/types'
import { SessionRegistry } from '../sessions'
import { configEditRefusal, landsNoBranchHere } from '../plainFolder'
import { threadPreamble } from '../threads'
import { startWork, type Work } from './ctx'
import { mountLateJobs } from './home/lateJob'
import { withSettings } from './home/settings'
import { addLink, ensureLinksRows } from './links/store'
import { oneKindInstructionsOf, oneKindOf } from './oneKind'
import type { ScopeFacts } from './scope'

/**
 * One kind of thread on a real registry and database (docs/agents/workspace-links.md): his switch through the Work
 * mount, the stamp a thread takes at birth, by the backfill and on arrival, and the kind read from his switch each
 * time. Fake harnesses; made-up workspaces.
 */

// The fake harnesses say when one was started and put down, and let a test end a turn.
const harness = vi.hoisted(() => ({ started: [] as string[], disposed: [] as string[], emit: new Map<string, (event: unknown) => void>() }))
vi.mock('../drivers', () => {
  const fake = (id: string) => ({
    id,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
      harness.started.push(ctx.session.id)
      harness.emit.set(ctx.session.id, ctx.emit as (event: unknown) => void)
      return { confirmsSteers: true, send: async () => {}, interrupt: () => {}, alive: () => true, dispose: async () => void harness.disposed.push(ctx.session.id) }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex'), muse: fake('muse'), cursor: fake('cursor') } }
})

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let work: Work
const req = (method: string, params?: unknown): ClientRequest => ({ id: '1', method, params }) as ClientRequest
const call = async <T>(method: string, params: unknown, principal: Principal = LOCAL_PRINCIPAL): Promise<T> => {
  const answer = await work.handle(req(method, params), principal)
  if (!answer.handled) throw new Error(`not handled: ${method}`)
  return answer.result as T
}
const flip = (workspaceId: string, oneKind: boolean, principal?: Principal) => call('work.workspace.set', { workspaceId, patch: { oneKind } }, principal)

beforeEach(() => {
  harness.started.length = 0
  harness.disposed.length = 0
  harness.emit.clear()
  root = mkdtempSync(join(tmpdir(), 'tc-one-kind-birth-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('workspace.root', root)
  registry = new SessionRegistry(store)
  work = startWork({ db, store, registry, environmentId: 'env_test', dataDir: root, log: () => {} }, [])
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
})
afterEach(async () => {
  work.close()
  cancelMirrors()
  await registry.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const job = async (name: string, home?: string): Promise<string> => {
  const path = join(root, 'Work', name)
  mkdirSync(path, { recursive: true })
  return (await registry.createWorkspace(path, name, { kind: 'work', sector: name, ...(home ? { home } : {}) })).id
}
const HOST = 'env_test'
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
/** A repo with a remote that holds a CLAUDE.md, linked to the job: where a project thread of the job runs. */
const linkedRepo = async (jobId: string, sector: string): Promise<{ threadIn: { threadType: 'chat'; projectId: string; scope: 'work'; fromJob: { host: string; workspaceId: string } }; plain: { threadType: 'chat'; projectId: string } }> => {
  vi.stubEnv('HOME', root)
  const seed = join(root, 'seed')
  mkdirSync(seed, { recursive: true })
  git(seed, 'init', '-q', '-b', 'master')
  writeFileSync(join(seed, 'CLAUDE.md'), 'Run the tests.')
  git(seed, 'add', '-A')
  git(seed, 'commit', '-qm', 'first')
  execFileSync('git', ['clone', '-q', '--bare', seed, join(root, 'remote.git')])
  const path = join(root, 'site')
  execFileSync('git', ['clone', '-q', join(root, 'remote.git'), path])
  const code = await registry.createWorkspace(path, 'Site')
  const project = await registry.createProject(code.id, 'main', 'local')
  ensureLinksRows(db)
  addLink(db, { workHost: HOST, workWorkspaceId: jobId, workName: sector, workSector: sector, codeHost: HOST, codeWorkspaceId: code.id, codeLinkId: null, codeName: 'Site' })
  const plain = { threadType: 'chat' as const, projectId: project.id }
  return { plain, threadIn: { ...plain, scope: 'work', fromJob: { host: HOST, workspaceId: jobId } } }
}
/** A folder that is no git checkout, linked to the job, whose root row keeps the old default name. */
const linkedFolder = async (jobId: string, sector: string) => {
  const path = join(root, 'client')
  mkdirSync(path, { recursive: true })
  const code = await registry.createWorkspace(path, 'Client')
  const project = await registry.createProject(code.id, 'Alpha', 'local')
  ensureLinksRows(db)
  addLink(db, { workHost: HOST, workWorkspaceId: jobId, workName: sector, workSector: sector, codeHost: HOST, codeWorkspaceId: code.id, codeLinkId: null, codeName: 'Client' })
  return { path, code, project, pick: { threadType: 'chat' as const, projectId: project.id, scope: 'work' as const, fromJob: { host: HOST, workspaceId: jobId } } }
}
/** A thread as it was before the kind: its row, no stamp. */
const unstamp = (...ids: string[]): void => {
  for (const id of ids) db.prepare('DELETE FROM session_one_kind WHERE session_id = ?').run(id)
}
const live = (id: string): boolean => (registry as unknown as { scopeFacts(): ScopeFacts }).scopeFacts().oneKind!(id)

describe('a place that is no git checkout', () => {
  it("runs the thread in the folder itself, by his press and by a job's thread, and takes its messages", async () => {
    const cosmic = await job('cosmic')
    const { path, code, project, pick } = await linkedFolder(cosmic, 'cosmic')
    const master = await registry.create({ ...pick, master: true })
    expect(master).toMatchObject({ cwd: path, isMaster: true, linkFrom: { by: 'thread', projectSector: 'cosmic' } })
    await registry.send(master.id, 'go')
    expect(harness.started).toContain(master.id)
    const jobs = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    for (const startedBy of [master.id, jobs.id])
      for (const place of [{ projectId: project.id }, { workspaceId: code.id }]) {
        const made = await registry.create({ threadType: 'chat', ...place, startedBy })
        expect(made).toMatchObject({ cwd: path, linkFrom: { by: 'thread' } })
        await registry.send(made.id, 'go')
      }
    // A worktree he asked for by name is not quietly dropped.
    await expect(registry.create({ ...pick, worktree: { name: 'side' } })).rejects.toThrow('Client is not a git checkout')
  })

  it('says where the repos are at the start and to a tool that needs a branch, and a write to his files there on the thread, a helper\'s on its root', async () => {
    const cosmic = await job('cosmic')
    const { path, pick, project } = await linkedFolder(cosmic, 'cosmic')
    git(root, 'init', '-q', '-b', 'main', join(path, 'site'))
    const made = await registry.create({ ...pick, threadType: 'implementation' })
    const head = (registry as unknown as { workPreambleOf(meta: unknown): string }).workPreambleOf(made)
    expect(head).toContain('Client is a folder, not a repo')
    expect(head).toContain(`- site: at ${join(path, 'site')}`)
    expect(head).not.toContain('through merge_branch')
    expect(await registry.repoFolderAt(path)).toMatchObject({ name: 'Client', repos: [{ name: 'site', open: null }] })
    expect(landsNoBranchHere(made)).toBe(true)
    // What the build is told of git is true there, and the project goes by the name he gave the folder.
    const told = threadPreamble(made)
    expect(told).toContain('the directory this thread starts in is a folder, not a checkout')
    expect(told).toContain('open it with repo_open')
    expect(told).not.toContain("the project's own checkout")
    const context = (registry as unknown as { contextOf(meta: unknown, project: unknown, siblings: unknown[]): string }).contextOf(made, project, [])
    expect(context).toContain('project "Client"')
    expect(context).not.toContain('Alpha')
    expect(configEditRefusal(made.id, [join(path, 'site/CLAUDE.md')])).toMatch(/^refused: /)

    const said = (id: string) => registry.eventsRange(id, 0, 500).flatMap((r) => (r.event.type === 'notice' ? [r.event.message] : []))
    const turn = (id: string, write: () => void): void => {
      registry.append(id, { type: 'status', status: 'running' })
      write()
      registry.append(id, { type: 'status', status: 'idle' })
    }
    turn(made.id, () => writeFileSync(join(path, 'notes.md'), 'x'))
    expect(said(made.id)).toEqual([])
    turn(made.id, () => writeFileSync(join(path, 'CLAUDE.md'), 'x'))
    expect(said(made.id)).toEqual([`CLAUDE.md changed in ${path} while this thread worked. Every thread there reads it.`])
    const helper = await registry.create({ threadType: 'implementation', parentId: made.id, projectId: pick.projectId, provider: 'claude', model: made.model })
    expect(configEditRefusal(helper.id, [join(path, '.mcp.json')])).toMatch(/^refused: /)
    turn(helper.id, () => writeFileSync(join(path, 'site', '.mcp.json'), '{}'))
    expect(said(helper.id)).toEqual([])
    expect(said(made.id).at(-1)).toContain('site/.mcp.json changed in')
  })

  it('is refused in a job that keeps its own rules, and in a checkout with no branch, by the name he picked', async () => {
    const purdue = await linkedFolder(await job('purdue'), 'purdue')
    const said = await registry.create(purdue.pick).catch((err: Error) => err.message)
    expect(said).toContain('Client has no branch here')
    expect(said).not.toContain('Alpha')
    const cosmic = await job('cosmic')
    const path = join(root, 'empty')
    mkdirSync(path)
    git(path, 'init', '-q')
    const code = await registry.createWorkspace(path, 'Empty')
    addLink(db, { workHost: HOST, workWorkspaceId: cosmic, workName: 'cosmic', workSector: 'cosmic', codeHost: HOST, codeWorkspaceId: code.id, codeLinkId: null, codeName: 'Empty' })
    await expect(registry.create({ threadType: 'chat', workspaceId: code.id, scope: 'work', fromJob: { host: HOST, workspaceId: cosmic } })).rejects.toThrow('Empty has no branch here')
  })
})

describe('his switch, through the Work mount', () => {
  it('nothing stored reads on: a thread is the kind with no press anywhere; his window turns it off and on again', async () => {
    const id = await job('cosmic')
    expect((await call<{ oneKind?: boolean }>('work.workspace.get', { workspaceId: id })).oneKind).toBeUndefined()
    const s = await registry.create({ threadType: 'chat', workspaceId: id })
    expect([store.isOneKind(s.id), oneKindOf(s.id)]).toEqual([true, true])
    expect(await flip(id, false)).toMatchObject({ oneKind: false })
    expect(oneKindOf(s.id)).toBe(false)
    expect(await flip(id, true)).toMatchObject({ oneKind: true })
    expect(oneKindOf(s.id)).toBe(true)
  })

  it('a thread, a bare socket on this computer or another agent\'s key cannot set it, on or off', async () => {
    const id = await job('cosmic')
    const others: Principal[] = [
      { kind: 'local', thread: 'some-thread' },
      { kind: 'local', socket: true },
      { kind: 'remote', keyId: 'k', name: 'agent', audience: 'mcp', caps: ['read', 'operate', 'approve', 'admin'] } as Principal
    ]
    for (const principal of others)
      for (const on of [true, false]) await expect(flip(id, on, principal), JSON.stringify(principal)).rejects.toThrow(NOT_A_PERSON)
    expect((await call<{ oneKind?: boolean }>('work.workspace.get', { workspaceId: id })).oneKind).toBeUndefined()
  })

  it("A1's door refuses the whole method to a bare socket before the mount is asked", () => {
    const refused = localRefusal({ kind: 'local', socket: true }, { method: 'work.workspace.set', params: { workspaceId: 'w', patch: { oneKind: true } } }, { operator: false, copy: false, doorClosed: false, capsOf: () => undefined } as unknown as LocalAt)
    expect(refused).toMatch(/^forbidden: work\.workspace\.set is the owner's own press/)
  })
})

describe('his limit on who reads a job\'s threads, through the Work mount', () => {
  const keep = (workspaceId: string, on: boolean, principal?: Principal) => call('work.workspace.set', { workspaceId, patch: { keepThreads: on } }, principal)
  it('his window sets it and reads it back, for Purdue too; it is unset until he does', async () => {
    for (const name of ['cosmic', 'purdue']) {
      const id = await job(name)
      expect((await call<{ keepThreads?: boolean }>('work.workspace.get', { workspaceId: id })).keepThreads).toBeUndefined()
      expect(await keep(id, false)).toMatchObject({ keepThreads: false })
      expect(await keep(id, true)).toMatchObject({ keepThreads: true })
    }
  })

  it("a thread, a bare socket, a peer or another agent's key cannot set it, on or off, and no module's write carries it", async () => {
    const id = await job('purdue')
    const others: Principal[] = [
      { kind: 'local', thread: 'some-thread' },
      { kind: 'local', socket: true },
      { kind: 'remote', keyId: 'k', name: 'agent', audience: 'mcp', caps: ['read', 'operate', 'approve', 'admin'] } as Principal
    ]
    for (const principal of others)
      for (const on of [true, false]) await expect(keep(id, on, principal), JSON.stringify(principal)).rejects.toThrow(NOT_A_PERSON)
    await expect(work.handle(req('work.workspace.set', { workspaceId: id, patch: { keepThreads: false } }), LOCAL_PRINCIPAL, { peer: null })).rejects.toThrow(NOT_A_PERSON)
    work.settings.setWorkspace(id, { keepThreads: false, voice: true })
    expect(await call('work.workspace.get', { workspaceId: id })).not.toHaveProperty('keepThreads')
  })
})

describe('turning it off takes back what the kind adds', () => {
  it('a thread acts as the older kind once he turns it off, and as the kind again when he turns it on', async () => {
    const cosmic = await job('cosmic')
    const born = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    expect(live(born.id)).toBe(true)
    await flip(cosmic, false)
    // its starts into a repo are the older marked thread (scope.ts reads `oneKind`), and its master's batch the older rule
    expect(live(born.id)).toBe(false)
    // its new subagent is the older kind too, while it is off
    const child = await registry.create({ parentId: born.id, cwd: born.cwd })
    expect([live(child.id), oneKindOf(child.id)]).toEqual([false, false])
    await flip(cosmic, true)
    expect([live(born.id), live(child.id)]).toEqual([true, true])
  })

  it('no module sets the flip through the store: only the handler past his press does', async () => {
    const cosmic = await job('cosmic')
    work.settings.setWorkspace(cosmic, { oneKind: true, voice: true })
    expect(work.settings.workspace(cosmic)).toMatchObject({ voice: true })
    expect(work.settings.workspace(cosmic).oneKind).toBeUndefined()
  })
})

describe("Purdue's rules", () => {
  it('his switch on is refused there, and a value stored before is never read: its threads are born the older kind', async () => {
    const purdue = await job('purdue')
    await expect(flip(purdue, true)).rejects.toThrow(/keeps its own rules/)
    expect(await flip(purdue, false)).toMatchObject({ oneKind: false })
    store.setWorkspaceWorkSettings(purdue, JSON.stringify({ mayUseDesktop: [], voice: false, oneKind: true }))
    const s = await registry.create({ threadType: 'chat', workspaceId: purdue })
    expect(store.isOneKind(s.id)).toBe(false)
  })

  it('on by default stops at Purdue: with nothing stored its threads are the older kind, at birth and after the backfill', async () => {
    const purdue = await job('purdue')
    const s = await registry.create({ threadType: 'chat', workspaceId: purdue })
    const child = await registry.create({ parentId: s.id, cwd: s.cwd })
    expect([s, child].map((t) => [store.isOneKind(t.id), oneKindOf(t.id), live(t.id)])).toEqual([[false, false, false], [false, false, false]])
    expect(registry.backfillOneKind()).toBe(0)
    registry.arrived([s.id, child.id])
    expect([s, child].map((t) => store.isOneKind(t.id))).toEqual([false, false])
    const row = registry.listWorkspaces().find((w) => w.id === purdue)!
    expect([await registry.oneKindAt!(row), registry.oneKindNow!(purdue)]).toEqual([false, false])
  })
})

describe('the kind a thread is born with', () => {
  it('a Work thread of a job with nothing stored is the one kind; of a job he turned off, the older kind', async () => {
    const cosmic = await job('cosmic')
    const unify = await job('unify')
    await flip(unify, false)
    const a = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    const b = await registry.create({ threadType: 'chat', workspaceId: unify })
    expect([oneKindOf(a.id), oneKindOf(b.id)]).toEqual([true, false])
    expect([live(a.id), live(b.id)]).toEqual([true, false])
  })

  it('its start into a linked repo is a project thread of its job; where this computer cannot answer for the job it is the older marked thread, never a refusal', async () => {
    const cosmic = await job('cosmic')
    const { plain } = await linkedRepo(cosmic, 'cosmic')
    const w = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    const started = async () => registry.get((await registry.create({ ...plain, startedBy: w.id })).id)!
    const first = await started()
    expect(first.linkFrom).toMatchObject({ workspaceId: cosmic, by: 'thread', projectSector: 'cosmic' })
    expect(oneKindOf(first.id)).toBe(true)
    // LifeOS signed out on this computer, or the job's home out of reach: what a project thread's birth asks fails here
    const asked = vi.fn(async () => {
      throw new Error('Sign in to LifeOS on this computer to run this job.')
    })
    registry.projectSites = { confirm: asked } as never
    const older = await started()
    // asked what a project thread's birth asks (the first thread's own spawn may ask it too)
    expect(asked).toHaveBeenCalled()
    expect(older.linkFrom).toMatchObject({ workspaceId: cosmic, by: 'thread' })
    expect(older.linkFrom?.projectSector).toBeUndefined()
    expect(oneKindOf(older.id)).toBe(false)
    // the fall is said, once, to the starter's answer: what the new thread lacks, and why
    const note = registry.kindNoteOf(older.id)
    expect(note).toMatch(/has the repo's tools but not the job's/)
    expect(note).toContain('Sign in to LifeOS on this computer to run this job.')
    expect(registry.kindNoteOf(older.id)).toBe('')
    expect(registry.kindNoteOf(first.id)).toBe('')
    // the starter is still the kind, and the next start is a project thread again once the job answers
    expect(oneKindOf(w.id)).toBe(true)
    registry.projectSites = { confirm: async () => undefined } as never
    expect((await started()).linkFrom?.projectSector).toBe('cosmic')
    // a repo no link of the job names is refused as before, whatever the job answers
    const loose = join(root, 'loose')
    mkdirSync(loose, { recursive: true })
    const other = await registry.createWorkspace(loose, 'Loose')
    await expect(registry.create({ threadType: 'chat', workspaceId: other.id, startedBy: w.id })).rejects.toThrow(/not linked/i)
  })

  it('a start whose job could not be confirmed gets it once the job answers, with what it spawned meanwhile: told once, its harness fresh at its next turn', async () => {
    const cosmic = await job('cosmic')
    const { plain } = await linkedRepo(cosmic, 'cosmic')
    const w = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    const away = async () => {
      throw new Error('Sign in to LifeOS on this computer to run this job.')
    }
    registry.projectSites = { confirm: away } as never
    const older = await registry.startWith({ ...plain, startedBy: w.id }, 'fix the form')
    const helper = await registry.create({ parentId: older.id, projectId: plain.projectId, cwd: older.cwd })
    const reviewer = await registry.create({ parentId: older.id, projectId: plain.projectId, cwd: older.cwd, agentType: 'reviewer' })
    const inner = registry as unknown as { notices: Map<string, string[]>; kindReboot: Set<string>; handles: Map<string, unknown>; rebootIfStale(id: string): Promise<void> }
    expect(registry.lateJobIds().sort()).toEqual([older.id, helper.id].sort())
    expect(registry.lateJobOf(older.id)).toEqual({ sector: 'cosmic', why: 'Sign in to LifeOS on this computer to run this job.' })
    const waiting = (id: string) => (inner.notices.get(id) ?? []).filter((t) => t.includes('They come at a later turn, once it can.'))
    expect(waiting(helper.id)).toHaveLength(1)

    let birth: () => Promise<unknown> = away
    const off = mountLateJobs({ enabled: () => true } as never, { registry }, { birth: () => birth() } as never, async () => {})
    await registry.lateJobHere!(older.id)
    expect(registry.get(older.id)!.linkFrom?.projectSector).toBeUndefined()
    birth = async () => ({ from: { host: HOST, workspaceId: cosmic } })
    // He keeps the two apart: a start made now would have the repo's tools alone too.
    await flip(cosmic, false)
    await registry.lateJobHere!(older.id)
    expect(registry.get(older.id)!.linkFrom?.projectSector).toBeUndefined()
    await flip(cosmic, true)
    registry.projectSites = { confirm: async () => undefined } as never
    inner.handles.set(older.id, {})
    await registry.lateJobHere!(older.id)
    inner.handles.delete(older.id)
    expect(inner.kindReboot.has(older.id)).toBe(true)
    expect(registry.get(older.id)!.linkFrom).toMatchObject({ workspaceId: cosmic, by: 'thread', projectSector: 'cosmic' })
    expect([oneKindOf(older.id), live(older.id)]).toEqual([true, true])
    const told = () => (inner.notices.get(older.id) ?? []).filter((t) => t.startsWith("The job's tools work in this thread now."))
    expect(told()).toHaveLength(1)
    // Nothing is left to ask for it, and nothing is said twice.
    await registry.lateJobHere!(older.id)
    expect(told()).toHaveLength(1)
    // Its helper has no message yet: its first one says it, so the line that it had none is taken back. A turn's start asks too.
    await registry.lateJobHere!(helper.id)
    expect(waiting(helper.id)).toEqual([])
    expect((inner.notices.get(helper.id) ?? []).join()).not.toContain('work in this thread now')
    expect(registry.get(helper.id)!.linkFrom?.projectSector).toBe('cosmic')
    expect(registry.get(reviewer.id)!.linkFrom?.projectSector).toBeUndefined()
    expect(registry.lateJobIds()).toEqual([])
    off()
    expect(registry.lateJobHere).toBeUndefined()
  })

  it('a turn of such a thread asks for its job first, and one whose thread is gone leaves no record', async () => {
    const cosmic = await job('cosmic')
    const { plain } = await linkedRepo(cosmic, 'cosmic')
    const w = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    registry.projectSites = { confirm: async () => { throw new Error('away') } } as never
    const older = await registry.startWith({ ...plain, startedBy: w.id }, 'fix the form')
    const gone = await registry.create({ ...plain, startedBy: w.id })
    registry.projectSites = { confirm: async () => undefined } as never
    const off = mountLateJobs({ enabled: () => true } as never, { registry }, { birth: async () => ({ from: { host: HOST, workspaceId: cosmic } }) } as never, async () => {})
    await (registry as unknown as { rebootIfStale(id: string): Promise<void> }).rebootIfStale(older.id)
    expect(registry.get(older.id)!.linkFrom?.projectSector).toBe('cosmic')
    await registry.delete(gone.id)
    await registry.lateJobHere!(gone.id)
    expect(registry.lateJobIds()).toEqual([])
    off()
  })

  it('a subagent takes the kind from his switch as it is now, never from a stamp its parent lacked', async () => {
    const cosmic = await job('cosmic')
    const born = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    await flip(cosmic, false)
    const after = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    const child = await registry.create({ parentId: born.id, cwd: born.cwd })
    expect([born, after, child].map((s) => oneKindOf(s.id))).toEqual([false, false, false])
    await flip(cosmic, true)
    // every one of them, the thread born while it was off too
    expect([born, after, child].map((s) => oneKindOf(s.id))).toEqual([true, true, true])
    // a parent from before the kind (no stamp) no longer keeps its subagents the older kind
    unstamp(after.id)
    expect(oneKindOf(after.id)).toBe(false)
    expect(oneKindOf((await registry.create({ parentId: after.id, cwd: after.cwd })).id)).toBe(true)
  })

  it("a subagent reads its root's repo instructions, stored once, and only while the chain is of the kind", async () => {
    const cosmic = await job('cosmic')
    await flip(cosmic, true)
    const root = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    const child = await registry.create({ parentId: root.id, cwd: root.cwd })
    const grandchild = await registry.create({ parentId: child.id, cwd: child.cwd })
    db.prepare('UPDATE session_one_kind SET instructions = ? WHERE session_id = ?').run('Run the tests.', root.id)
    expect([root, child, grandchild].map((s) => oneKindInstructionsOf(s.id))).toEqual(['Run the tests.', 'Run the tests.', 'Run the tests.'])
    expect(db.prepare('SELECT count(*) AS n FROM session_one_kind WHERE instructions IS NOT NULL').get()).toEqual({ n: 1 })
    await flip(cosmic, false)
    const older = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    expect(oneKindInstructionsOf(older.id)).toBeNull()
    // off, the chain that held the text reads none either: the text follows his switch, not the stamp
    expect([root, child, grandchild].map((s) => oneKindInstructionsOf(s.id))).toEqual([null, null, null])
    await flip(cosmic, true)
    expect([root, child, grandchild].map((s) => oneKindInstructionsOf(s.id))).toEqual(['Run the tests.', 'Run the tests.', 'Run the tests.'])
  })

  it('never a Work Chat, a reviewer, a thread under a reviewer or a thread outside the fence', async () => {
    const cosmic = await job('cosmic')
    const chat = await registry.create({ scope: 'work', threadType: 'chat', workspaceId: null })
    const repo = join(root, 'repo')
    mkdirSync(repo, { recursive: true })
    const code = await registry.create({ threadType: 'chat', workspaceId: (await registry.createWorkspace(repo)).id })
    const parent = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    const reviewer = await registry.create({ parentId: parent.id, cwd: parent.cwd, agentType: 'reviewer' })
    const under = await registry.create({ parentId: reviewer.id, cwd: parent.cwd })
    expect([chat, code, reviewer, under].map((s) => store.isOneKind(s.id))).toEqual([false, false, false, false])
    expect([chat, code, reviewer, under].map((s) => oneKindOf(s.id))).toEqual([false, false, false, false])
  })

  it('a thread a pillar narrows (a mail chat) is not the kind, whatever its stamp', async () => {
    const cosmic = await job('cosmic')
    const s = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    expect(oneKindOf(s.id)).toBe(true)
    registry.narrowingOf = (id) => (id === s.id ? ['Bash'] : [])
    expect([oneKindOf(s.id), live(s.id)]).toEqual([false, false])
  })

  it('a stand-in whose home is silent for 3 s reads the default, on, and the start goes on', async () => {
    const cosmic = await job('cosmic', 'far-home')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const row = registry.listWorkspaces().find((w) => w.id === cosmic)!
      registry.withJobSettings = () => new Promise(() => {})
      const asked = registry.oneKindAt!(row)
      await vi.advanceTimersByTimeAsync(3_000)
      expect(await asked).toBe(true)
      expect(registry.oneKindNow!(cosmic)).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it("a stand-in keeps its home's last word: his off there holds while the home is silent, and its answer on brings the kind back", async () => {
    const cosmic = await job('cosmic', 'far-home')
    const row = registry.listWorkspaces().find((w) => w.id === cosmic)!
    const answers = (oneKind?: boolean) => ((_row: unknown, run: (missing?: Error) => unknown) =>
      withSettings(cosmic, { mayUseDesktop: [], voice: false, ...(oneKind === undefined ? {} : { oneKind }) }, () => run())) as typeof registry.withJobSettings
    const silent = ((_row: unknown, run: (missing?: Error) => unknown) => Promise.resolve(run(new Error('the home is away')))) as typeof registry.withJobSettings
    // never heard: the default
    registry.withJobSettings = silent
    expect(await registry.oneKindAt!(row)).toBe(true)
    registry.withJobSettings = answers(false)
    expect([await registry.oneKindAt!(row), registry.oneKindNow!(cosmic)]).toEqual([false, false])
    registry.withJobSettings = silent
    expect([await registry.oneKindAt!(row), registry.oneKindNow!(cosmic)]).toEqual([false, false])
    registry.withJobSettings = async () => {
      throw new Error('the link dropped')
    }
    expect(await registry.oneKindAt!(row)).toBe(false)
    registry.withJobSettings = answers()
    expect([await registry.oneKindAt!(row), registry.oneKindNow!(cosmic)]).toEqual([true, true])
  })

  it("a stand-in takes every answer of its home as its last word, a spawn's own settings read too, and keeps his off across a restart", async () => {
    const cosmic = await job('cosmic', 'far-home')
    const here = await job('unify')
    const purdue = await job('purdue', 'far-home')
    registry.checkStandIn = async () => {}
    registry.withJobSettings = ((_row: unknown, run: (missing?: Error) => unknown) => Promise.resolve(run(new Error('the home is away')))) as typeof registry.withJobSettings
    const s = await registry.create({ workspaceId: cosmic, threadType: 'chat', startedBy: 'on-another-computer' }, { farWork: true, farStarter: 'clean' })
    expect(oneKindOf(s.id)).toBe(true)
    // the home answers a settings read some spawn made (home/calls.ts): his off is heard there and then, with no start
    registry.oneKindHeard!(cosmic, false)
    expect([registry.oneKindNow!(cosmic), oneKindOf(s.id), live(s.id)]).toEqual([false, false, false])
    // a home row reads its own settings, and Purdue is never on: neither takes a heard word
    registry.oneKindHeard!(here, false)
    registry.oneKindHeard!(purdue, true)
    expect([registry.oneKindNow!(here), registry.oneKindNow!(purdue)]).toEqual([true, false])
    // this computer restarts with its home still silent: his off stands
    work.close()
    work = startWork({ db, store, registry, environmentId: HOST, dataDir: root, log: () => {} }, [])
    expect([registry.oneKindNow!(cosmic), oneKindOf(s.id)]).toEqual([false, false])
    const row = registry.listWorkspaces().find((w) => w.id === cosmic)!
    expect(await registry.oneKindAt!(row)).toBe(false)
    // the home answers on again: heard, and no longer kept as off
    registry.oneKindHeard!(cosmic, true)
    expect([registry.oneKindNow!(cosmic), oneKindOf(s.id)]).toEqual([true, true])
    expect(store.getSetting('work.oneKind.heardOff')).toBe('[]')
  })

  it('a home that cannot say leaves the thread on what this computer last knew: the fence is the same', async () => {
    const cosmic = await job('cosmic')
    registry.oneKindAt = async () => {
      throw new Error('the home is away')
    }
    const s = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    expect([store.isOneKind(s.id), oneKindOf(s.id)]).toEqual([true, true])
    expect(registry.get(s.id)?.scope).toBe('work')
    const unify = await job('unify')
    store.setWorkspaceWorkSettings(unify, JSON.stringify({ mayUseDesktop: [], voice: false, oneKind: false }))
    const off = await registry.create({ threadType: 'chat', workspaceId: unify })
    expect(oneKindOf(off.id)).toBe(false)
  })

  it('on the wire the thread is what a Work thread is today: no field names its kind', async () => {
    const cosmic = await job('cosmic')
    await flip(cosmic, true)
    const s = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    expect(JSON.stringify(registry.get(s.id))).not.toMatch(/oneKind|one_kind/)
  })
})

describe('every thread, not only new ones', () => {
  it('the backfill stamps the threads from before once: Work and project threads of a job and their subagents, no other', async () => {
    const cosmic = await job('cosmic')
    const { threadIn, plain } = await linkedRepo(cosmic, 'cosmic')
    const w = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    const sub = await registry.create({ parentId: w.id, cwd: w.cwd })
    const p = await registry.create(threadIn)
    const chat = await registry.create({ scope: 'work', threadType: 'chat', workspaceId: null })
    const reviewer = await registry.create({ parentId: w.id, cwd: w.cwd, agentType: 'reviewer' })
    const own = await registry.create({ ...plain, fromJob: threadIn.fromJob })
    const code = await registry.create(plain)
    expect(registry.get(own.id)?.linkFrom?.by).toBe('owner')
    const all = [w, sub, p, chat, reviewer, own, code]
    unstamp(...all.map((s) => s.id))
    expect(all.map((s) => oneKindOf(s.id))).toEqual(all.map(() => false))
    expect(registry.backfillOneKind()).toBe(3)
    expect(all.map((s) => store.isOneKind(s.id))).toEqual([true, true, true, false, false, false, false])
    expect([w, sub, p].map((s) => [oneKindOf(s.id), store.oneKindJobOf(s.id)])).toEqual([[true, cosmic], [true, cosmic], [true, cosmic]])
    // a second run, and the next boot's, stamp nothing and change nothing
    const before = db.prepare('SELECT session_id, workspace_id, created_at FROM session_one_kind ORDER BY session_id').all()
    expect(registry.backfillOneKind()).toBe(0)
    expect(db.prepare('SELECT session_id, workspace_id, created_at FROM session_one_kind ORDER BY session_id').all()).toEqual(before)
  })

  it('Work mounting runs the backfill: a thread from before is the kind after boot, with no press', async () => {
    const cosmic = await job('cosmic')
    const s = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    unstamp(s.id)
    work.close()
    work = startWork({ db, store, registry, environmentId: HOST, dataDir: root, log: () => {} }, [])
    expect([store.isOneKind(s.id), oneKindOf(s.id)]).toEqual([true, true])
  })

  it('a thread from before gains what the kind adds at its next turn: no turn in flight is cut, and its repo files are read once (F3)', async () => {
    const cosmic = await job('cosmic')
    const { threadIn } = await linkedRepo(cosmic, 'cosmic')
    const p = await registry.create(threadIn)
    // born the kind, it read its repo's files at birth
    expect(oneKindInstructionsOf(p.id)).toContain('Run the tests.')
    unstamp(p.id)
    expect([oneKindOf(p.id), oneKindInstructionsOf(p.id)]).toEqual([false, null])
    // a turn in flight, on a harness spawned as the older kind
    await registry.send(p.id, 'first')
    await vi.waitFor(() => expect(harness.started).toEqual([p.id]))
    expect(registry.backfillOneKind()).toBe(1)
    expect(oneKindOf(p.id)).toBe(true)
    // the stamp came without the text, and nothing is put down while the turn runs
    expect([store.oneKindTextDue(p.id), oneKindInstructionsOf(p.id)]).toEqual([true, null])
    expect(harness.disposed).toEqual([])
    expect((registry as unknown as { kindReboot: Set<string> }).kindReboot.has(p.id)).toBe(true)
    // the turn ends: only now the old harness goes
    harness.emit.get(p.id)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(harness.disposed).toEqual([p.id]))
    // its next turn spawns afresh, and that spawn reads the repo's files from the remote's commit and keeps them
    await registry.send(p.id, 'second')
    await vi.waitFor(() => expect(harness.started).toEqual([p.id, p.id]))
    expect(oneKindInstructionsOf(p.id)).toContain('Run the tests.')
    expect(store.oneKindTextDue(p.id)).toBe(false)
    // a later write never replaces them
    store.setOneKindInstructions(p.id, 'something else')
    expect(oneKindInstructionsOf(p.id)).toContain('Run the tests.')
    // a subagent reads its root's
    const child = await registry.create({ threadType: 'chat', projectId: threadIn.projectId, parentId: p.id })
    expect(oneKindInstructionsOf(child.id)).toContain('Run the tests.')
  })

  it('his switch moving marks only what took something at its spawn, a Claude repo thread of that job, for its next turn, and cuts none', async () => {
    const cosmic = await job('cosmic')
    const unify = await job('unify')
    const { threadIn } = await linkedRepo(cosmic, 'cosmic')
    const p = await registry.create(threadIn)
    const a = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    const b = await registry.create({ threadType: 'chat', workspaceId: unify })
    expect(registry.get(p.id)?.provider).toBe('claude')
    for (const s of [p, a, b]) await registry.send(s.id, 'go')
    await vi.waitFor(() => expect([...harness.started].sort()).toEqual([p.id, a.id, b.id].sort()))
    const owed = (registry as unknown as { kindReboot: Set<string> }).kindReboot
    await flip(cosmic, false)
    // the job's own thread took nothing of the kind at its spawn: its kind is read at each call, so it is left alone
    expect([owed.has(p.id), owed.has(a.id), owed.has(b.id)]).toEqual([true, false, false])
    expect(harness.disposed).toEqual([])
    // the same value again moves nothing
    owed.clear()
    await flip(cosmic, false)
    expect(owed.size).toBe(0)
  })

  it('only Claude waits on the remote: a Codex repo thread of the kind reads no files, at birth or at a spawn, and is not re-armed', async () => {
    const cosmic = await job('cosmic')
    const { threadIn } = await linkedRepo(cosmic, 'cosmic')
    const c = await registry.create({ ...threadIn, provider: 'codex', model: 'gpt-6.3-astra' })
    expect(registry.get(c.id)?.provider).toBe('codex')
    expect([oneKindOf(c.id), oneKindInstructionsOf(c.id), store.oneKindTextDue(c.id)]).toEqual([true, null, true])
    const inner = registry as unknown as { kindTextDue(meta: unknown): Promise<void>; kindReboot: Set<string> }
    await inner.kindTextDue(store.getSession(c.id))
    expect(store.oneKindTextDue(c.id)).toBe(true)
    await registry.send(c.id, 'go')
    await vi.waitFor(() => expect(harness.started).toEqual([c.id]))
    await flip(cosmic, false)
    expect(inner.kindReboot.has(c.id)).toBe(false)
  })

  it('a remote that gives no answer costs a repo thread its files only until a later spawn: nothing is kept, and it is asked again, not at once', async () => {
    const cosmic = await job('cosmic')
    const { threadIn } = await linkedRepo(cosmic, 'cosmic')
    const remote = join(root, 'remote.git')
    renameSync(remote, remote + '.away')
    const p = await registry.create(threadIn)
    // born the kind with its remote out of reach: stamped, no text kept, still owed
    expect([oneKindOf(p.id), oneKindInstructionsOf(p.id), store.oneKindTextDue(p.id)]).toEqual([true, null, true])
    const inner = registry as unknown as { kindTextDue(meta: unknown): Promise<void>; kindTextTried: Map<string, number> }
    renameSync(remote + '.away', remote)
    // its first spawn comes moments later: the remote is not asked a second time at once
    await inner.kindTextDue(store.getSession(p.id))
    expect(store.oneKindTextDue(p.id)).toBe(true)
    // a later spawn asks again and keeps what the remote's commit holds
    inner.kindTextTried.set(p.id, Date.now() - 11 * 60_000)
    await inner.kindTextDue(store.getSession(p.id))
    expect(oneKindInstructionsOf(p.id)).toContain('Run the tests.')
    expect(store.oneKindTextDue(p.id)).toBe(false)
  })
})

describe('every computer', () => {
  it('a thread that moved here takes this computer\'s stamp on arrival, and is the kind (F4)', async () => {
    const cosmic = await job('cosmic')
    const s = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    const child = await registry.create({ parentId: s.id, cwd: s.cwd })
    // a move writes the rows itself and brings no stamp (sessionMove.ts), then tells the registry they arrived
    unstamp(s.id, child.id)
    registry.arrived([s.id, child.id])
    expect([s, child].map((t) => [oneKindOf(t.id), store.oneKindJobOf(t.id)])).toEqual([[true, cosmic], [true, cosmic]])
  })

  it("a thread a relay starts on a stand-in is the kind there: its job's stand-in row, the home asked, a silent home read as on", async () => {
    const cosmic = await job('cosmic', 'far-home')
    registry.checkStandIn = async () => {}
    registry.withJobSettings = ((_row: unknown, run: (missing?: Error) => unknown) => Promise.resolve(run(new Error('the home is away')))) as typeof registry.withJobSettings
    const far = await registry.create({ workspaceId: cosmic, threadType: 'chat', startedBy: 'on-another-computer' }, { farWork: true, farStarter: 'clean' })
    expect([oneKindOf(far.id), store.oneKindJobOf(far.id)]).toEqual([true, cosmic])
    // where the home answers off, it is the older kind there too
    registry.withJobSettings = ((_row: unknown, run: (missing?: Error) => unknown) =>
      withSettings(cosmic, { mayUseDesktop: [], voice: false, oneKind: false }, () => run())) as typeof registry.withJobSettings
    const off = await registry.create({ workspaceId: cosmic, threadType: 'chat', startedBy: 'on-another-computer' }, { farWork: true, farStarter: 'clean' })
    expect([oneKindOf(off.id), oneKindOf(far.id)]).toEqual([false, false])
  })

  it("a spawn on a stand-in hears its home's answer before it reads the repo's files: his off there keeps them unread, and the spawn does not re-arm itself", async () => {
    const cosmic = await job('cosmic', 'far-home')
    const { threadIn } = await linkedRepo(cosmic, 'cosmic')
    const p = await registry.create(threadIn)
    // a thread from before, stamped by the backfill without its text
    unstamp(p.id)
    expect(registry.backfillOneKind()).toBe(1)
    expect(store.oneKindTextDue(p.id)).toBe(true)
    const row = registry.listWorkspaces().find((w) => w.id === cosmic)!
    registry.projectSites = { confirm: async () => row } as never
    // the home answers each spawn's settings read (home/calls.ts `answered`): he turned the kind off there
    let homeSays = false
    const asked = vi.fn()
    registry.withJobSettings = (async (job: { id: string }, run: (missing?: Error) => unknown) => {
      asked()
      registry.oneKindHeard!(job.id, homeSays)
      return run()
    }) as typeof registry.withJobSettings
    const { kindReboot: owed, pendingReboot: owedElse } = registry as unknown as { kindReboot: Set<string>; pendingReboot: Set<string> }
    await registry.send(p.id, 'first')
    await vi.waitFor(() => expect(harness.started).toEqual([p.id]))
    expect(asked).toHaveBeenCalled()
    expect([oneKindOf(p.id), store.oneKindTextDue(p.id), oneKindInstructionsOf(p.id)]).toEqual([false, true, null])
    // the word moved during this very spawn: it is the fresh one and owes itself no second
    expect(owed.has(p.id)).toBe(false)
    // the home answers on again at the next spawn: the files are read then
    harness.emit.get(p.id)!({ type: 'status', status: 'idle' })
    homeSays = true
    registry.oneKindHeard!(cosmic, true)
    expect(owed.has(p.id)).toBe(true)
    harness.emit.get(p.id)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(harness.disposed).toEqual([p.id]))
    // while this second boot waits on the home, he changes something else of the thread (a tune or his rules mark a
    // live thread so, `pendingReboot`): the spawn clears its own kind mark and never that one
    const answered = registry.withJobSettings!
    registry.withJobSettings = (async (job: { id: string }, run: (missing?: Error) => unknown) => {
      owedElse.add(p.id)
      return answered(job as never, run)
    }) as typeof registry.withJobSettings
    await registry.send(p.id, 'second')
    await vi.waitFor(() => expect(harness.started).toEqual([p.id, p.id]))
    expect([oneKindOf(p.id), store.oneKindTextDue(p.id)]).toEqual([true, false])
    expect(oneKindInstructionsOf(p.id)).toContain('Run the tests.')
    expect([owed.has(p.id), owedElse.has(p.id)]).toEqual([false, true])
    // so the turn's end puts this harness down for what he changed
    harness.emit.get(p.id)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(harness.disposed).toEqual([p.id, p.id]))
  })

  it("a project thread whose mark names its job's home is stamped under this computer's stand-in for that job, by sector", async () => {
    const cosmic = await job('cosmic', 'far-home')
    await job('unify', 'far-home')
    const kindJobOf = (meta: unknown): { id: string } | null =>
      (registry as unknown as { kindJobOf(meta: unknown, home: null): { id: string } | null }).kindJobOf(meta, null)
    const mark = (projectSector: string, host = 'far-home') => ({ id: 'x', parentId: null, scope: 'code', linkFrom: { host, workspaceId: 'its-id-at-home', by: 'thread', projectSector } })
    expect(kindJobOf(mark('cosmic'))?.id).toBe(cosmic)
    // another home's job, a sector this computer holds no job for, and Purdue: none
    expect(kindJobOf(mark('cosmic', 'another-home'))).toBeNull()
    expect(kindJobOf(mark('hypixel'))).toBeNull()
    await job('purdue', 'far-home')
    expect(kindJobOf(mark('purdue'))).toBeNull()
  })
})
