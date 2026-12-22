import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_PRINCIPAL } from '@shared/capabilities'
import type { ClientRequest } from '@shared/contract'
import { WORK_SETTING_KEY, fencedSession } from '@shared/work'
import { cancelMirrors } from '../mirror'
import { openDb, Store } from '../db'
import type { DriverCtx, DriverHandle } from '../drivers/types'
import { withPlainJobRule } from '../drivers/claude'
import { hisDeveloperInstructions } from '../drivers/codex'
import { markTrial, unmarkTrial } from '../modelTests/fence'
import { setSeatCheck } from '../reviews/seats'
import { SessionRegistry } from '../sessions'
import { startWork, type Work } from './ctx'
import { addLink, allLinks, dropLink, ensureLinksRows } from './links/store'
import { oneKindOf, PLAIN_AFTER_LINK_MS, plainJobNameOf } from './oneKind'
import { plainJobStandingRule } from './preamble'
import { carriedJob, jobOf, plainJobOf, scopeFactsOf, type ScopeFacts } from './scope'

/**
 * A plain thread carries its job (docs/agents/workspace-links.md): his own unfenced thread in a repo he linked to a
 * job is recorded with that job, on a real registry and database. The record changes nothing of the thread.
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
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex'), cursor: fake('cursor') } }
})

const HOST = 'env_test'
let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let work: Work
const mount = (): Work => startWork({ db, store, registry, environmentId: HOST, dataDir: root, log: () => {} }, [])

beforeEach(() => {
  harness.started.length = 0
  harness.disposed.length = 0
  harness.emit.clear()
  root = mkdtempSync(join(tmpdir(), 'tc-plain-job-'))
  vi.stubEnv('HOME', root)
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('workspace.root', root)
  registry = new SessionRegistry(store)
  work = mount()
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
  ensureLinksRows(db)
})
afterEach(async () => {
  work.close()
  cancelMirrors()
  await registry.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const job = async (sector: string): Promise<string> => {
  const path = join(root, 'Work', sector)
  mkdirSync(path, { recursive: true })
  return (await registry.createWorkspace(path, sector, { kind: 'work', sector })).id
}
/** A repo with one project. */
const repo = async (name: string): Promise<{ id: string; projectId: string }> => {
  const path = join(root, name)
  mkdirSync(path, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-C', path, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })
  git('init', '-q', '-b', 'master')
  git('commit', '-qm', 'first', '--allow-empty')
  const code = await registry.createWorkspace(path, name)
  return { id: code.id, projectId: (await registry.createProject(code.id, 'main', 'local')).id }
}
const link = (jobId: string, sector: string, codeId: string, workHost = HOST) =>
  addLink(db, { workHost, workWorkspaceId: jobId, workName: sector, workSector: sector, codeHost: HOST, codeWorkspaceId: codeId, codeLinkId: null, codeName: 'repo' })
const facts = (): ScopeFacts => (registry as unknown as { scopeFacts(): ScopeFacts }).scopeFacts()
const carried = (id: string): string | null => carriedJob(facts(), registry.get(id)!)?.id ?? null
/** Every row a thread holds: the record writes none. */
const rows = (id: string): number => store.lastEvents(id, 20).length

describe('a plain thread carries its job', () => {
  it('however it is started: his own create, a thread\'s start, a subagent, by project or by workspace', async () => {
    const cosmic = await job('cosmic')
    const site = await repo('site')
    link(cosmic, 'cosmic', site.id)
    // what One Docket, Classic and the phone all send: a create that names the repo
    const mine = await registry.create({ threadType: 'chat', projectId: site.projectId })
    const byWorkspace = await registry.create({ threadType: 'chat', workspaceId: site.id })
    const started = await registry.create({ threadType: 'implementation', projectId: site.projectId, startedBy: mine.id })
    const helper = await registry.create({ parentId: mine.id, cwd: mine.cwd })
    const onCursor = await registry.create({ threadType: 'chat', projectId: site.projectId, provider: 'cursor', model: 'composer-2.5' })
    for (const s of [mine, byWorkspace, started, helper, onCursor]) {
      // (a harness Work offers no tools is recorded like any thread, and carries nothing while it is on that harness)
      expect([store.jobOfSession(s.id), carried(s.id)], s.id).toEqual([cosmic, s === onCursor ? null : cosmic])
      // and nothing of the thread changed: its scope, its mark, its fence, its kind
      const row = registry.get(s.id)!
      expect([row.scope ?? 'code', row.linkFrom ?? null, fencedSession(row), oneKindOf(s.id), store.isOneKind(s.id)], s.id).toEqual(['code', null, false, false, false])
      expect(JSON.stringify(row)).not.toMatch(/session_job|carried/)
    }
    expect(registry.get(onCursor.id)?.provider).toBe('cursor')
    // the question as every other part of the host builds it (`scopeFactsOf`), not only the registry's own facts
    expect(carriedJob(scopeFactsOf(registry), registry.get(mine.id)!)?.id).toBe(cosmic)
  })

  it('none where the repo has no job here, and none for a thread that carries its job another way or reads text that is not his', async () => {
    const cosmic = await job('cosmic')
    const site = await repo('site')
    const loose = await repo('loose')
    link(cosmic, 'cosmic', site.id)
    const unlinked = await registry.create({ threadType: 'chat', projectId: loose.projectId })
    const workThread = await registry.create({ threadType: 'chat', workspaceId: cosmic })
    const project = await registry.create({ threadType: 'chat', projectId: site.projectId, scope: 'work', fromJob: { host: HOST, workspaceId: cosmic } })
    const mine = await registry.create({ threadType: 'chat', projectId: site.projectId })
    const reviewer = await registry.create({ parentId: mine.id, cwd: mine.cwd, agentType: 'reviewer' })
    const under = await registry.create({ parentId: reviewer.id, cwd: mine.cwd })
    expect([unlinked, workThread, project, reviewer, under].map((s) => store.jobOfSession(s.id))).toEqual([null, null, null, null, null])
    // the Work thread and the project thread carry their job as before: by scope, and by their mark
    expect([store.isOneKind(workThread.id), store.isOneKind(project.id)]).toEqual([true, true])
    // and a recorded thread that is later marked by a job's thread (an opened repo) is plain no more: its record answers none
    expect(carried(mine.id)).toBe(cosmic)
    const markedNow = { ...registry.get(mine.id)!, linkFrom: { host: HOST, workspaceId: cosmic, by: 'thread' as const } }
    expect(carriedJob(facts(), markedNow)).toBeNull()
  })

  it('his own thread from a job names its job, also where the repo has two', async () => {
    const cosmic = await job('cosmic')
    const unify = await job('unify')
    const site = await repo('site')
    link(cosmic, 'cosmic', site.id)
    link(unify, 'unify', site.id)
    const own = await registry.create({ threadType: 'chat', projectId: site.projectId, fromJob: { host: HOST, workspaceId: unify } })
    expect(registry.get(own.id)?.linkFrom).toMatchObject({ by: 'owner', workspaceId: unify })
    expect([store.jobOfSession(own.id), carried(own.id)]).toEqual([unify, unify])
    // and once he removes that link it carries none: never the repo's other job in its place
    dropLink(db, allLinks(db).find((l) => l.workWorkspaceId === unify)!)
    expect(carried(own.id)).toBeNull()
    expect(plainJobOf(facts(), registry.get(own.id)!)).toBeNull()
    db.exec('DELETE FROM session_job')
    expect(registry.backfillPlainJobs()).toBe(0)
  })

  it('two jobs on one repo: never both, and no guess. The thread carries neither, nothing is written in it, and the host logs the repo once', async () => {
    const cosmic = await job('cosmic')
    const unify = await job('unify')
    const purdue = await job('purdue')
    const shared = await repo('shared')
    const mixed = await repo('mixed')
    link(cosmic, 'cosmic', shared.id)
    link(unify, 'unify', shared.id)
    // a withheld job counts as a job of the repo: the thread is not handed the other one
    link(cosmic, 'cosmic', mixed.id)
    link(purdue, 'purdue', mixed.id)
    // a sector left on the repo's row from before its links decides nothing (the app reads a linked repo's job from its links)
    registry.setWorkspaceSector(shared.id, 'unify')
    const said = vi.spyOn(console, 'log').mockImplementation(() => {})
    const b = await registry.create({ threadType: 'chat', projectId: shared.projectId })
    const c = await registry.create({ threadType: 'chat', projectId: shared.projectId })
    const started = await registry.create({ threadType: 'implementation', projectId: shared.projectId, startedBy: b.id })
    const d = await registry.create({ threadType: 'chat', projectId: mixed.projectId })
    expect([b, c, started, d].map((s) => [store.jobOfSession(s.id), carried(s.id)])).toEqual([[null, null], [null, null], [null, null], [null, null]])
    expect(plainJobOf(facts(), registry.get(b.id)!)).toBe('two')
    expect(plainJobOf(facts(), registry.get(d.id)!)).toBe('two')
    expect([b, c, started, d].map((s) => rows(s.id))).toEqual([0, 0, 0, 0])
    // the backfill and a later birth say it no second time
    expect(registry.backfillPlainJobs()).toBe(0)
    await registry.create({ threadType: 'chat', projectId: shared.projectId })
    const lines = said.mock.calls.map((c) => String(c[0])).filter((l) => /linked to more than one job/.test(l))
    said.mockRestore()
    expect(lines).toHaveLength(2)
    expect(lines.some((l) => l.includes(shared.id)) && lines.some((l) => l.includes(mixed.id))).toBe(true)
  })

  it('the job a thread was born in stays its job when he links the repo to a second one; a thread born after carries neither', async () => {
    const cosmic = await job('cosmic')
    const unify = await job('unify')
    const site = await repo('site')
    link(cosmic, 'cosmic', site.id)
    const first = await registry.create({ threadType: 'chat', projectId: site.projectId })
    link(unify, 'unify', site.id)
    const later = await registry.create({ threadType: 'chat', projectId: site.projectId })
    expect(registry.backfillPlainJobs()).toBe(0)
    expect([carried(first.id), carried(later.id), store.jobOfSession(later.id)]).toEqual([cosmic, null, null])
  })

  it('a job of another computer counts as a job of the repo: with one here it is two, alone it is not recorded here', async () => {
    const cosmic = await job('cosmic')
    const both = await repo('both')
    const far = await repo('far')
    link(cosmic, 'cosmic', both.id)
    // this computer's copy of a row another computer's job made to the repo here (links/store.ts `replaceCopies`)
    link('job-on-the-mac', 'unify', both.id, 'env_mac')
    link('job-on-the-mac', 'unify', far.id, 'env_mac')
    const a = await registry.create({ threadType: 'chat', projectId: both.projectId })
    const b = await registry.create({ threadType: 'chat', projectId: far.projectId })
    expect([plainJobOf(facts(), registry.get(a.id)!), plainJobOf(facts(), registry.get(b.id)!)]).toEqual(['two', null])
    expect(registry.backfillPlainJobs()).toBe(0)
    expect([a, b].map((s) => store.jobOfSession(s.id))).toEqual([null, null])
  })

  it('a job with a sector he made, while LifeOS cannot say whose it is: counted from its link row, never read as no link', async () => {
    // No LifeOS here, as at every boot before it connects: `linkedJob` answers none for a sector he made.
    const cosmic = await job('cosmic')
    const studio = await job('studio-he-made')
    const shared = await repo('shared')
    const own = await repo('own')
    const grown = await repo('grown')
    const custom = (codeId: string) =>
      addLink(db, { workHost: HOST, workWorkspaceId: studio, workName: 'Studio', workSector: 'studio-he-made', codeHost: HOST, codeWorkspaceId: codeId, codeLinkId: null, codeName: 'repo', sectorOwner: 'account-1' })
    // two jobs, one of them his own sector: two at birth and at every boot, never "one job" because the other cannot be asked
    link(cosmic, 'cosmic', shared.id)
    custom(shared.id)
    const a = await registry.create({ threadType: 'chat', projectId: shared.projectId })
    expect(plainJobOf(facts(), registry.get(a.id)!)).toBe('two')
    // only that job: recorded from the row, and handed out only once the live link can be asked
    custom(own.id)
    const b = await registry.create({ threadType: 'chat', projectId: own.projectId })
    expect([store.jobOfSession(b.id), carried(b.id)]).toEqual([studio, null])
    // born in that job, a second job linked later: the next boot keeps its record
    custom(grown.id)
    const c = await registry.create({ threadType: 'chat', projectId: grown.projectId })
    link(cosmic, 'cosmic', grown.id)
    work.close()
    work = mount()
    expect(registry.backfillPlainJobs()).toBe(0)
    expect([a, b, c].map((s) => store.jobOfSession(s.id))).toEqual([null, studio, studio])
  })

  it('a helper carries the job of the thread that made it, never another: in a repo with two jobs, after a second link, and once his link is gone', async () => {
    const cosmic = await job('cosmic')
    const unify = await job('unify')
    const shared = await repo('shared')
    const grown = await repo('grown')
    link(cosmic, 'cosmic', shared.id)
    link(unify, 'unify', shared.id)
    // 1. his own thread from Unify in a repo with two jobs carries Unify, and so do its helper and that helper's helper
    const own = await registry.create({ threadType: 'chat', projectId: shared.projectId, fromJob: { host: HOST, workspaceId: unify } })
    const helper = await registry.create({ parentId: own.id, cwd: own.cwd })
    const deeper = await registry.create({ parentId: helper.id, cwd: own.cwd })
    // and a thread it starts in the repo (a planner's build, a master's lane), with the helper that thread spawns
    const lane = await registry.create({ threadType: 'implementation', projectId: shared.projectId, startedBy: own.id })
    const laneHelper = await registry.create({ parentId: lane.id, cwd: lane.cwd })
    expect([own, helper, deeper, lane, laneHelper].map((s) => carried(s.id))).toEqual([unify, unify, unify, unify, unify])
    expect(registry.get(lane.id)?.linkFrom ?? null).toBeNull()
    // a thread of his in the same repo with no job named still carries neither, and neither does its helper
    const plain = await registry.create({ threadType: 'chat', projectId: shared.projectId })
    const plainHelper = await registry.create({ parentId: plain.id, cwd: plain.cwd })
    expect([plain, plainHelper].map((s) => store.jobOfSession(s.id))).toEqual([null, null])
    // 2. born in Cosmic, a second job linked later: the thread keeps Cosmic, and a helper it starts afterwards carries Cosmic too
    link(cosmic, 'cosmic', grown.id)
    const first = await registry.create({ threadType: 'chat', projectId: grown.projectId })
    link(unify, 'unify', grown.id)
    const late = await registry.create({ parentId: first.id, cwd: first.cwd })
    expect([carried(first.id), carried(late.id)]).toEqual([cosmic, cosmic])
    // 3. he removes Unify's link from the first repo: his thread carries none, and a helper it starts is not handed Cosmic in its place
    dropLink(db, allLinks(db).find((l) => l.workWorkspaceId === unify && l.codeWorkspaceId === shared.id)!)
    const after = await registry.create({ parentId: own.id, cwd: own.cwd })
    const laneAfter = await registry.create({ threadType: 'implementation', projectId: shared.projectId, startedBy: own.id })
    expect([carried(own.id), carried(helper.id), carried(lane.id), store.jobOfSession(after.id), store.jobOfSession(laneAfter.id)]).toEqual([null, null, null, null, null])
    // the backfill agrees with the births, from nothing: the same records again, and none for the threads that had none
    db.exec('DELETE FROM session_job')
    registry.backfillPlainJobs()
    expect([own, helper, deeper, after, lane, laneHelper, laneAfter].map((s) => store.jobOfSession(s.id))).toEqual([null, null, null, null, null, null, null])
    expect([first, late].map((s) => store.jobOfSession(s.id))).toEqual([null, null])
    // (the repo with two jobs now names none for a thread with no record: `first` was born when it had one, and that birth is gone with the record)
    expect([plain, plainHelper].map((s) => store.jobOfSession(s.id))).toEqual([cosmic, cosmic])
  })

  it('the backfill reads in full only a thread that can take a job now', async () => {
    const cosmic = await job('cosmic')
    const unify = await job('unify')
    const purdue = await job('purdue')
    const shared = await repo('shared')
    const withheld = await repo('withheld')
    const farOnly = await repo('far-only')
    const one = await repo('one')
    link(cosmic, 'cosmic', shared.id)
    link(unify, 'unify', shared.id)
    link(purdue, 'purdue', withheld.id)
    link('job-on-the-mac', 'unify', farOnly.id, 'env_mac')
    link(cosmic, 'cosmic', one.id)
    const hopeless: { id: string; cwd: string }[] = []
    for (const r of [shared, withheld, farOnly]) hopeless.push(await registry.create({ threadType: 'chat', projectId: r.projectId }))
    const child = await registry.create({ parentId: hopeless[0]!.id, cwd: hopeless[0]!.cwd })
    const own = await registry.create({ threadType: 'chat', projectId: shared.projectId, fromJob: { host: HOST, workspaceId: unify } })
    const recorded = await registry.create({ threadType: 'chat', projectId: one.projectId })
    db.exec('DELETE FROM session_job')
    const read = vi.spyOn(store, 'getSession')
    expect(registry.backfillPlainJobs()).toBe(2)
    const asked = new Set(read.mock.calls.map((c) => c[0]))
    read.mockClear()
    // read: his own thread from a job (two jobs, his mark) and the thread of the repo with one job. Never the others.
    expect([own.id, recorded.id].every((id) => asked.has(id))).toBe(true)
    expect([...hopeless.map((s) => s.id), child.id].some((id) => asked.has(id))).toBe(false)
    // and a second run reads none at all
    expect(registry.backfillPlainJobs()).toBe(0)
    expect(read).not.toHaveBeenCalled()
    read.mockRestore()
  })

  it('a master\'s sister is no thread of his in the repo: no record at her birth, by the backfill or on arrival', async () => {
    const cosmic = await job('cosmic')
    const site = await repo('site')
    link(cosmic, 'cosmic', site.id)
    const master = await registry.create({ threadType: 'chat', projectId: site.projectId })
    const sister = await registry.create({ threadType: 'chat', projectId: site.projectId }, { sisterOf: master.id })
    expect(store.sisterOf(sister.id)).toBe(master.id)
    expect([store.jobOfSession(master.id), store.jobOfSession(sister.id)]).toEqual([cosmic, null])
    expect(registry.backfillPlainJobs()).toBe(0)
    registry.arrived([sister.id])
    expect(store.jobOfSession(sister.id)).toBeNull()
  })

  it('never in Purdue: its repo\'s plain threads carry no job, at birth or by the backfill', async () => {
    const purdue = await job('purdue')
    const site = await repo('site')
    link(purdue, 'purdue', site.id)
    const s = await registry.create({ threadType: 'chat', projectId: site.projectId })
    expect([store.jobOfSession(s.id), carried(s.id), plainJobOf(facts(), registry.get(s.id)!)]).toEqual([null, null, null])
    expect(registry.backfillPlainJobs()).toBe(0)
    registry.arrived([s.id])
    expect(store.jobOfSession(s.id)).toBeNull()
  })
})

describe('the threads from before, and the ones that arrive', () => {
  it('the backfill records every plain thread of a linked repo once; Work mounting runs it', async () => {
    const cosmic = await job('cosmic')
    const site = await repo('site')
    const loose = await repo('loose')
    const a = await registry.create({ threadType: 'chat', projectId: site.projectId })
    const child = await registry.create({ parentId: a.id, cwd: a.cwd })
    const other = await registry.create({ threadType: 'chat', projectId: loose.projectId })
    // born before he linked the repo: nothing recorded
    expect([a, child, other].map((s) => store.jobOfSession(s.id))).toEqual([null, null, null])
    link(cosmic, 'cosmic', site.id)
    expect(registry.backfillPlainJobs()).toBe(2)
    expect([a, child, other].map((s) => store.jobOfSession(s.id))).toEqual([cosmic, cosmic, null])
    const before = db.prepare('SELECT session_id, workspace_id, created_at FROM session_job ORDER BY session_id').all()
    expect(registry.backfillPlainJobs()).toBe(0)
    expect(db.prepare('SELECT session_id, workspace_id, created_at FROM session_job ORDER BY session_id').all()).toEqual(before)
    // the next boot
    db.exec('DELETE FROM session_job')
    work.close()
    work = mount()
    expect([a, child].map((s) => store.jobOfSession(s.id))).toEqual([cosmic, cosmic])
  })

  it('a thread that moved here is recorded on arrival', async () => {
    const cosmic = await job('cosmic')
    const site = await repo('site')
    link(cosmic, 'cosmic', site.id)
    const s = await registry.create({ threadType: 'chat', projectId: site.projectId })
    db.exec('DELETE FROM session_job')
    registry.arrived([s.id])
    expect(store.jobOfSession(s.id)).toBe(cosmic)
  })

  it('a job he keeps apart is carried by no plain thread while he does: the record stays for the day he lifts it', async () => {
    const cosmic = await job('cosmic')
    const site = await repo('site')
    link(cosmic, 'cosmic', site.id)
    const s = await registry.create({ threadType: 'chat', projectId: site.projectId })
    await work.handle({ id: '1', method: 'work.workspace.set', params: { workspaceId: cosmic, patch: { oneKind: false } } } as ClientRequest, LOCAL_PRINCIPAL)
    expect([store.jobOfSession(s.id), carried(s.id), carriedJob(scopeFactsOf(registry), registry.get(s.id)!)]).toEqual([cosmic, null, null])
    // and a thread born while he keeps them apart is recorded all the same
    const later = await registry.create({ threadType: 'chat', projectId: site.projectId })
    expect([store.jobOfSession(later.id), carried(later.id)]).toEqual([cosmic, null])
    await work.handle({ id: '2', method: 'work.workspace.set', params: { workspaceId: cosmic, patch: { oneKind: true } } } as ClientRequest, LOCAL_PRINCIPAL)
    expect([carried(s.id), carried(later.id)]).toEqual([cosmic, cosmic])
  })

  it('a link he removed is no job at the next ask; the repo\'s next job takes its threads, old and new alike', async () => {
    const cosmic = await job('cosmic')
    const unify = await job('unify')
    const site = await repo('site')
    link(cosmic, 'cosmic', site.id)
    const s = await registry.create({ threadType: 'chat', projectId: site.projectId })
    expect(carried(s.id)).toBe(cosmic)
    for (const row of allLinks(db)) dropLink(db, row)
    expect([store.jobOfSession(s.id), carried(s.id)]).toEqual([cosmic, null])
    expect(registry.backfillPlainJobs()).toBe(0)
    link(unify, 'unify', site.id)
    expect(carried(s.id)).toBeNull()
    expect(registry.backfillPlainJobs()).toBe(1)
    const born = await registry.create({ threadType: 'chat', projectId: site.projectId })
    expect([carried(s.id), carried(born.id)]).toEqual([unify, unify])
    expect(registry.backfillPlainJobs()).toBe(0)
  })

  it('a repo he links reaches the threads it already holds a moment later, with no restart', async () => {
    const cosmic = await job('cosmic')
    const site = await repo('site')
    const s = await registry.create({ threadType: 'chat', projectId: site.projectId })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      link(cosmic, 'cosmic', site.id)
      expect(store.jobOfSession(s.id)).toBeNull()
      vi.advanceTimersByTime(PLAIN_AFTER_LINK_MS + 1)
      expect([store.jobOfSession(s.id), carried(s.id)]).toEqual([cosmic, cosmic])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("a plain thread has its job's things", () => {
  const preamble = (id: string): string | null => (registry as unknown as { workPreambleOf(meta: unknown): string | null }).workPreambleOf(registry.get(id))
  const rule = (id: string): string | undefined => (withPlainJobRule({}, registry.get(id)!).systemPrompt as { append?: string } | undefined)?.append

  it('it carries the job for every part of the host that asks, is told so in its first message, and holds the rule in its prompt', async () => {
    const cosmic = await job('cosmic')
    const site = await repo('site')
    link(cosmic, 'cosmic', site.id)
    const s = await registry.create({ threadType: 'chat', projectId: site.projectId })
    const helper = await registry.create({ parentId: s.id, cwd: s.cwd })
    for (const t of [s, helper]) {
      const row = registry.get(t.id)!
      expect((jobOf(scopeFactsOf(registry), row) as { id?: string } | null)?.id).toBe(cosmic)
      expect(work.ctx.scopeOf(t.id)).toMatchObject({ sessionId: t.id, workspaceId: cosmic, sector: 'cosmic' })
      expect(plainJobNameOf(t.id)).toBe('cosmic')
      // the rule says whose word counts and where the job's sends go, and nothing of the thread's own shell or pushes
      expect(rule(t.id)).toBe(plainJobStandingRule('cosmic'))
      expect(rule(t.id)).toMatch(/has the tools of cosmic/)
      expect(rule(t.id)).not.toMatch(/Work thread|project thread|code thread|push/)
      // no fence came with it
      expect([row.scope ?? 'code', row.linkFrom ?? null, fencedSession(row)]).toEqual(['code', null, false])
    }
    expect(preamble(s.id)).toMatch(/^This thread has the tools of cosmic beside everything a thread in this repo has/)
    expect(preamble(s.id)).toMatch(/Held acts wait in the Outbox/)
    // an options object that already appends keeps what it had
    expect((withPlainJobRule({ systemPrompt: { type: 'preset', preset: 'claude_code', append: 'Mine.' } }, registry.get(s.id)!).systemPrompt as { append: string }).append).toBe(`Mine.\n\n${plainJobStandingRule('cosmic')}`)
  })

  it('none of it where the rule says none: two jobs, Purdue, an unlinked repo, his limit, a removed link', async () => {
    const cosmic = await job('cosmic')
    const unify = await job('unify')
    const purdue = await job('purdue')
    const site = await repo('site')
    const shared = await repo('shared')
    const school = await repo('school')
    const loose = await repo('loose')
    link(cosmic, 'cosmic', site.id)
    link(cosmic, 'cosmic', shared.id)
    link(purdue, 'purdue', school.id)
    const has = await registry.create({ threadType: 'chat', projectId: site.projectId })
    const born = await registry.create({ threadType: 'chat', projectId: shared.projectId })
    link(unify, 'unify', shared.id)
    const none = [born, await registry.create({ threadType: 'chat', projectId: shared.projectId }), await registry.create({ threadType: 'chat', projectId: school.projectId }), await registry.create({ threadType: 'chat', projectId: loose.projectId })]
    const nothing = (id: string): void => {
      expect([plainJobNameOf(id), work.ctx.scopeOf(id), preamble(id), rule(id), jobOf(scopeFactsOf(registry), registry.get(id)!)], id).toEqual([null, null, null, undefined, null])
    }
    // (the thread born in Cosmic still carries it by its record, and has nothing new while the repo has two jobs)
    expect(carried(born.id)).toBe(cosmic)
    for (const t of none) nothing(t.id)
    expect(plainJobNameOf(has.id)).toBe('cosmic')
    // his limit for the job
    await work.handle({ id: '1', method: 'work.workspace.set', params: { workspaceId: cosmic, patch: { oneKind: false } } } as ClientRequest, LOCAL_PRINCIPAL)
    nothing(has.id)
    await work.handle({ id: '2', method: 'work.workspace.set', params: { workspaceId: cosmic, patch: { oneKind: true } } } as ClientRequest, LOCAL_PRINCIPAL)
    expect(plainJobNameOf(has.id)).toBe('cosmic')
    // a removed link: at the next ask
    dropLink(db, allLinks(db).find((l) => l.workWorkspaceId === cosmic && l.codeWorkspaceId === site.id)!)
    nothing(has.id)
  })

  it('a thread with no job tools is never told it has them: a harness Work does not offer, and every thread while Work is off', async () => {
    const cosmic = await job('cosmic')
    const site = await repo('site')
    link(cosmic, 'cosmic', site.id)
    const onCursor = await registry.create({ threadType: 'chat', projectId: site.projectId, provider: 'cursor', model: 'composer-2.5' })
    const onCodex = await registry.create({ threadType: 'chat', projectId: site.projectId, provider: 'codex', model: 'gpt-6.3-astra' })
    const nothing = (id: string): void => {
      expect([registry.carriedJobId(id), plainJobNameOf(id), work.ctx.scopeOf(id), preamble(id), rule(id), jobOf(scopeFactsOf(registry), registry.get(id)!)], id).toEqual([null, null, null, null, undefined, null])
    }
    nothing(onCursor.id)
    expect(plainJobNameOf(onCodex.id)).toBe('cosmic')
    store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: false }))
    nothing(onCodex.id)
    store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
    expect([plainJobNameOf(onCodex.id), rule(onCodex.id)]).toEqual(['cosmic', plainJobStandingRule('cosmic')])
  })

  it('his limit moving reaches a thread at work at its next turn, each way: its harness took the tool list and the rule at its spawn', async () => {
    const cosmic = await job('cosmic')
    const site = await repo('site')
    link(cosmic, 'cosmic', site.id)
    const s = await registry.create({ threadType: 'chat', projectId: site.projectId })
    const flip = (oneKind: boolean) => work.handle({ id: '1', method: 'work.workspace.set', params: { workspaceId: cosmic, patch: { oneKind } } } as ClientRequest, LOCAL_PRINCIPAL)
    const owed = (): boolean => (registry as unknown as { kindReboot: Set<string> }).kindReboot.has(s.id)
    await registry.send(s.id, 'first')
    await vi.waitFor(() => expect(harness.started).toEqual([s.id]))
    expect(owed()).toBe(false)
    await flip(false)
    expect([plainJobNameOf(s.id), owed(), harness.disposed]).toEqual([null, true, []])
    harness.emit.get(s.id)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(harness.disposed).toEqual([s.id]))
    await registry.send(s.id, 'second')
    await vi.waitFor(() => expect(harness.started).toEqual([s.id, s.id]))
    expect(owed()).toBe(false)
    await flip(true)
    expect([plainJobNameOf(s.id), owed()]).toEqual(['cosmic', true])
  })

  it('a link made for one repo leaves the threads of every other repo alone: only a thread whose job moved starts afresh', async () => {
    const cosmic = await job('cosmic')
    const site = await repo('site')
    const other = await repo('other')
    const loose = await repo('loose')
    link(cosmic, 'cosmic', site.id)
    const has = await registry.create({ threadType: 'chat', projectId: site.projectId })
    const none = await registry.create({ threadType: 'chat', projectId: loose.projectId })
    const gains = await registry.create({ threadType: 'chat', projectId: other.projectId })
    for (const t of [has, none, gains]) await registry.send(t.id, 'first')
    await vi.waitFor(() => expect([...harness.started].sort()).toEqual([has.id, none.id, gains.id].sort()))
    // (what each harness was given is kept at its spawn, whichever driver built it: no driver has to ask)
    expect([has, none, gains].map((t) => plainJobNameOf(t.id))).toEqual(['cosmic', null, null])
    const owed = (): string[] => [has, none, gains].filter((t) => (registry as unknown as { kindReboot: Set<string> }).kindReboot.has(t.id)).map((t) => t.id)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      link(cosmic, 'cosmic', other.id)
      vi.advanceTimersByTime(PLAIN_AFTER_LINK_MS + 1)
    } finally {
      vi.useRealTimers()
    }
    expect(owed()).toEqual([gains.id])
    // and a link he removes owes it to that repo's thread alone
    harness.emit.get(gains.id)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(harness.disposed).toEqual([gains.id]))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      dropLink(db, allLinks(db).find((l) => l.codeWorkspaceId === site.id)!)
      vi.advanceTimersByTime(PLAIN_AFTER_LINK_MS + 1)
    } finally {
      vi.useRealTimers()
    }
    expect(owed()).toEqual([has.id])
  })

  it('Work turned off and on reaches a thread at work at its next turn, and leaves a thread with no job alone', async () => {
    const cosmic = await job('cosmic')
    const site = await repo('site')
    const loose = await repo('loose')
    link(cosmic, 'cosmic', site.id)
    const has = await registry.create({ threadType: 'chat', projectId: site.projectId })
    const none = await registry.create({ threadType: 'chat', projectId: loose.projectId })
    for (const t of [has, none]) await registry.send(t.id, 'first')
    await vi.waitFor(() => expect([...harness.started].sort()).toEqual([has.id, none.id].sort()))
    const reboot = (registry as unknown as { kindReboot: Set<string> }).kindReboot
    const owed = (): string[] => [has, none].filter((t) => reboot.has(t.id)).map((t) => t.id)
    work.settings.set({ enabled: false })
    expect([plainJobNameOf(has.id), owed(), harness.disposed]).toEqual([null, [has.id], []])
    reboot.clear()
    work.settings.set({ enabled: true })
    expect([plainJobNameOf(has.id), owed()]).toEqual(['cosmic', [has.id]])
  })

  it('Codex keeps his own developer instructions: the rule is not sent where his config sets them', () => {
    const home = join(root, 'codex-home')
    mkdirSync(home, { recursive: true })
    expect(hisDeveloperInstructions(home)).toBe(false)
    writeFileSync(join(home, 'config.toml'), 'model = "gpt-6.3-astra"\n\n[mcp_servers.mine]\ncommand = "x"\ndeveloper_instructions = "a table key of that name is not his"\n')
    expect(hisDeveloperInstructions(home)).toBe(false)
    writeFileSync(join(home, 'config.toml'), 'model = "gpt-6.3-astra"\ndeveloper_instructions = """\nAnswer in short lines.\n"""\n\n[mcp_servers.mine]\ncommand = "x"\n')
    expect(hisDeveloperInstructions(home)).toBe(true)
  })

  it('never a review seat, a model-test attempt or a sister, whatever a backfill recorded for it', async () => {
    const cosmic = await job('cosmic')
    const site = await repo('site')
    link(cosmic, 'cosmic', site.id)
    const seat = await registry.create({ threadType: 'chat', projectId: site.projectId })
    const attempt = await registry.create({ threadType: 'chat', projectId: site.projectId })
    expect([plainJobNameOf(seat.id), plainJobNameOf(attempt.id)]).toEqual(['cosmic', 'cosmic'])
    setSeatCheck((id) => id === seat.id)
    markTrial(attempt.id, 'a1')
    try {
      for (const id of [seat.id, attempt.id]) {
        expect([store.jobOfSession(id), registry.carriedJobId(id), plainJobNameOf(id), work.ctx.scopeOf(id)], id).toEqual([cosmic, null, null, null])
      }
    } finally {
      setSeatCheck(null)
      unmarkTrial(attempt.id)
    }
  })

  it('a thread at work when he links its repo gets the tools at its next turn: the turn in flight is not cut', async () => {
    const cosmic = await job('cosmic')
    const site = await repo('site')
    const s = await registry.create({ threadType: 'chat', projectId: site.projectId })
    await registry.send(s.id, 'first')
    await vi.waitFor(() => expect(harness.started).toEqual([s.id]))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      link(cosmic, 'cosmic', site.id)
      vi.advanceTimersByTime(PLAIN_AFTER_LINK_MS + 1)
    } finally {
      vi.useRealTimers()
    }
    expect(plainJobNameOf(s.id)).toBe('cosmic')
    // the harness that took the old tool list is not put down under the turn
    expect(harness.disposed).toEqual([])
    harness.emit.get(s.id)!({ type: 'status', status: 'idle' })
    await vi.waitFor(() => expect(harness.disposed).toEqual([s.id]))
    await registry.send(s.id, 'second')
    await vi.waitFor(() => expect(harness.started).toEqual([s.id, s.id]))
  })
})
