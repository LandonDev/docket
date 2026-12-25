import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WORK_SETTING_KEY } from '@shared/work'
import type { LinkFrom, SessionMeta } from '@shared/events'
import { setAppToolsRegistry, startPlanned } from '../apptools'
import { openDb, Store } from '../db'
import type { DriverCtx, DriverHandle } from '../drivers/types'
import { cancelMirrors } from '../mirror'
import { resetPlanFlowForTests } from '../planFlow'
import { RunPlans, RunPlanStore } from '../runPlan'
import { SessionRegistry } from '../sessions'
import { startWork, type Work } from './ctx'
import { mountStandInCalls } from './home/calls'
import { links } from './links'
import { projects } from './projects'
import { addLink, dropLink, ensureLinksRows } from './links/store'
import { here } from './projectThreadsRig'

/**
 * A plan of a job's thread builds by itself, exactly as any plan does (docs/agents/plans-auto-start.md), wherever in
 * the job its planner and its starter work: on a real registry, database, repos and Work mount. Fake harnesses.
 */

vi.mock('../drivers/title', () => ({ generateTitle: async () => null }))
vi.mock('../drivers', () => {
  const fake = (id: string) => ({
    id,
    start: async (_ctx: DriverCtx): Promise<DriverHandle> => ({ confirmsSteers: true, send: async () => {}, interrupt: () => {}, alive: () => true, dispose: async () => {} })
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex'), muse: fake('muse'), cursor: fake('cursor') } }
})

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let work: Work
let job: string
let repos: { ws: string; project: string }[]
const link = (code: string, name: string) => ({
  workHost: here, workWorkspaceId: job, workName: 'Cosmic', workSector: 'cosmic', codeHost: here, codeWorkspaceId: code, codeLinkId: null, codeName: name
})
const repo = async (name: string) => {
  const path = join(root, name)
  mkdirSync(path, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-C', path, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args])
  git('init', '-q', '-b', 'master')
  git('commit', '-qm', 'first', '--allow-empty')
  const ws = await registry.createWorkspace(path, name)
  return { ws: ws.id, project: (await registry.createProject(ws.id, name, 'local')).id }
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'tc-job-plans-'))
  vi.stubEnv('HOME', root)
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('workspace.root', root)
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
  registry = new SessionRegistry(store)
  ensureLinksRows(db)
  // The mount a real host makes: its stand-in calls confirm each start with the job's home (work/load.ts).
  const deps = { db, store, registry, homeRoute: { box: true, ownHost: () => true, link: () => null, ownedPeer: () => true }, environmentId: here, dataDir: root, log: () => {} } as never
  work = mountStandInCalls(startWork(deps, [links, projects]), deps)
  work.ctx.lifeos.connected = () => true
  setAppToolsRegistry(registry)
  expect(registry.projectSites).toBeDefined()
  job = (await work.createWorkspace({ sector: 'cosmic', name: 'Cosmic' }, { kind: 'local', caps: ['admin'] })).id
  repos = [await repo('game'), await repo('site')]
  addLink(db, link(repos[0].ws, 'game'))
  addLink(db, link(repos[1].ws, 'site'))
  await work.handle({ id: '1', method: 'work.workspace.set', params: { workspaceId: job, patch: { oneKind: true } } } as never, { kind: 'local' } as never)
})
afterEach(async () => {
  resetPlanFlowForTests()
  work.close()
  cancelMirrors()
  await registry.close()
  db.close()
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

/** A master he starts in a repo of the job, or in the job. */
const master = (at: number | 'job') =>
  at === 'job'
    ? registry.create({ threadType: 'chat', master: true, workspaceId: job })
    : registry.create({ threadType: 'chat', master: true, projectId: repos[at].project, scope: 'work', fromJob: { host: here, workspaceId: job } })
/** What `plan_complete` does once the planner's turn is over. */
const complete = async (planner: SessionMeta): Promise<SessionMeta> => {
  mkdirSync(dirname(planner.planPath!), { recursive: true })
  writeFileSync(planner.planPath!, '# Fix the shop\n\n- [ ] do it\n')
  const answer = await registry.completePlan(planner.id)
  if (typeof answer === 'string') throw new Error(answer)
  const said = store.eventsRange(planner.id, 0, 1000).map((r) => r.event).find((e) => e.type === 'notice' && e.kind === 'plan-build')
  expect(said).toBeUndefined()
  expect(answer.implementationId).toBeTruthy()
  return store.getSession(answer.implementationId!)!
}
const mark = (): LinkFrom => ({ host: here, workspaceId: job, by: 'thread', projectSector: 'cosmic' })

describe('a plan of a thread that carries a job', () => {
  it('he starts it in a repo of the job: it builds there, carrying the job', async () => {
    const planner = await registry.create({ threadType: 'planning', projectId: repos[0].project, scope: 'work', fromJob: { host: here, workspaceId: job } })
    const build = await complete(planner)
    expect(build).toMatchObject({ threadType: 'implementation', projectId: repos[0].project, linkFrom: mark(), planThreadId: planner.id })
    expect(store.isOneKind(build.id)).toBe(true)
  })

  it.each([
    ['its master in the same repo', 0, 0],
    ['its master in another repo of the job', 0, 1],
    ['its master in the job, not in a repo', 'job', 1]
  ] as const)('%s: it builds in its own repo and joins the batch', async (_name, at, into) => {
    const m = await master(at)
    const planner = await registry.create({ threadType: 'planning', projectId: repos[into].project, startedBy: m.id, masterId: m.id })
    const build = await complete(planner)
    expect(build).toMatchObject({ projectId: repos[into].project, linkFrom: mark(), masterId: m.id, startedBy: m.id, planThreadId: planner.id })
    expect(store.isOneKind(build.id)).toBe(true)
  })

  it('a plan in the job itself builds in the job, whoever started it', async () => {
    for (const at of ['job', 0] as const) {
      const m = await master(at)
      const planner = await registry.create({ threadType: 'planning', workspaceId: job, startedBy: m.id, masterId: m.id })
      expect(planner.scope).toBe('work')
      const build = await complete(planner)
      expect(build).toMatchObject({ scope: 'work', masterId: m.id, planThreadId: planner.id })
      expect(store.isOneKind(build.id)).toBe(true)
    }
  })

  it('a repo he has unlinked starts no build, and the plan says so', async () => {
    const planner = await registry.create({ threadType: 'planning', projectId: repos[0].project, scope: 'work', fromJob: { host: here, workspaceId: job } })
    dropLink(db, link(repos[0].ws, 'game'))
    mkdirSync(dirname(planner.planPath!), { recursive: true })
    writeFileSync(planner.planPath!, '# Fix the shop\n')
    const answer = await registry.completePlan(planner.id)
    expect(answer).toMatchObject({ implementationId: null })
    expect(store.eventsRange(planner.id, 0, 1000).some((r) => r.event.type === 'notice' && r.event.kind === 'plan-build')).toBe(true)
  })
})

describe('a run plan of a job\'s master', () => {
  const thread = (over: object = {}) => ({ id: 't', title: 'Build it', threadType: 'implementation', round: 'r1', runs: [], ...over }) as never
  it.each([
    ['its own repo', 0, () => ({})],
    ['the job', 0, () => ({ workspaceId: job, threadType: 'research' })],
    ['a repo of the job', 'job', () => ({ workspaceId: repos[1].ws, projectId: repos[1].project })]
  ] as const)('starts a thread in %s, in its batch', async (_name, at, over) => {
    const m = await master(at)
    const out = await startPlanned(registry, m.id, thread(over()), null, 'Do the work.', 'planned-0001')
    expect(out.refused).toBeUndefined()
    const made = store.getSession(out.sessionId!)!
    expect(made).toMatchObject({ masterId: m.id, startedBy: m.id })
    expect(store.isOneKind(made.id)).toBe(true)
  })

  // One rule for every master (docs/agents/run-plan.md): nothing before his press, then rounds, waits and the cap alone.
  it.each([
    ['a master outside every job', 'plain'],
    ['a master in the job', 'job'],
    ['a master in a repo of the job', 0]
  ] as const)('%s: starts nothing before his press, then its threads in order by themselves', async (_name, at) => {
    const m = at === 'plain' ? await registry.create({ threadType: 'chat', master: true, projectId: repos[0].project }) : await master(at)
    const pick = { provider: 'claude' as const, model: 'claude-opus-5-6', reasoning: 'high' as const }
    const plans = new RunPlans(new RunPlanStore(db), {
      now: () => Date.now(),
      pickOf: (_id, t) => t.pick ?? pick,
      runFacts: () => (run) => {
        const s = store.getSession(run.sessionId)
        return s ? { at: s.status === 'done' ? 'rest' : 'running', lands: false, landed: false } : { at: 'gone' }
      },
      ended: () => false,
      masterHere: (id) => !!store.getSession(id)?.isMaster,
      names: (t) => !t.workspaceId && !t.linkedTask,
      startedAs: (_id, sessionId) => (store.getSession(sessionId) ? { host: 'here' } : null),
      start: (id, t, brief, sessionId) => startPlanned(registry, id, t, pick, brief, sessionId),
      barOf: () => null,
      tell: () => {},
      wake: () => {},
      need: () => {},
      check: () => null,
      readFile: () => null
    })
    plans.runner.open()
    const where = at === 'job' ? { workspaceId: repos[1].ws, projectId: repos[1].project } : {}
    const said = plans.propose({ id: m.id, isMaster: true, cwd: m.cwd }, {
      rounds: [{ id: 'one' }, { id: 'two', begins: 'rest' }],
      atOnce: 1,
      threads: [
        { id: 'a', title: 'First', round: 'one', brief: 'Do a.', ...where },
        { id: 'b', title: 'Second', round: 'one', brief: 'Do b.', ...where },
        { id: 'c', title: 'Third', round: 'two', brief: 'Do c.', after: ['b'], ...where }
      ]
    } as never)
    expect(said).toContain('It waits for his word')
    const made = (): string[] => store.listSessions().filter((s) => s.masterId === m.id).sort((x, y) => x.createdAt - y.createdAt).map((s) => s.title)
    await plans.runner.tick(m.id)
    expect(made()).toEqual([])
    plans.start(m.id, plans.store.get(m.id)!.rev, 'all', 'window')
    for (const upTo of [['First'], ['First', 'Second'], ['First', 'Second', 'Third']]) {
      await plans.runner.tick(m.id)
      expect(made()).toEqual(upTo)
      const now = store.listSessions().find((s) => s.masterId === m.id && s.title === upTo.at(-1))!
      if (at !== 'plain') expect(store.isOneKind(now.id)).toBe(true)
      store.updateSession(now.id, { status: 'done' })
    }
  })
})
