import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Principal } from '@shared/capabilities'
import type { StandInRequest } from '@shared/contract-work-home'
import { fencedSession, WORK_SETTING_KEY } from '@shared/work'
import { AddonStore } from '../../addonStore'
import { visibleAddons } from '../../addons/scope'
import { ensureCanvasTables } from '../canvas/store'
import { openDb, Store } from '../../db'
import type { DriverCtx, DriverHandle } from '../../drivers/types'
import { SessionRegistry } from '../../sessions'
import { startWork, type WorkDeps } from '../ctx'
import { links, pullLinks, serveLinkAsk, setLink } from '../links'
import { jobLaterWords } from '../links/rule'
import { addLink, allLinks, dropLink } from '../links/store'
import { WORK_MODULES } from '../modules'
import { office, setCarrier } from '../office'
import { FakeOffice } from '../office/fake'
import { outbox } from '../outbox'
import { outboxHostOf } from '../outbox/ctx'
import { hostReadOf, setHostRead } from '../peer'
import { EVERY_JOB, jobOf, plainJobNow, plainJobsOf, scopeFactsOf } from '../scope'
import { mountStandInCalls } from './calls'
import type { HomeRoute } from './index'
import { PLAIN_RETRY_MS } from './plainHere'

/**
 * His own plain thread on a computer that does not keep its repo's job (docs/agents/workspace-links.md "On a second
 * computer"): two real registries and Work mounts, the box that keeps the job and a Mac of his with its own copy of the
 * repo, joined by the box's own answers.
 */
const sent = vi.fn()
const started = vi.fn()
vi.mock('../../drivers', () => {
  const driver = (id: string) => ({
    id,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => {
      started(ctx.session.id)
      return {
        confirmsSteers: true,
        async send(text) {
          sent(text)
          ctx.emit({ type: 'status', status: 'running' })
          ctx.emit({ type: 'status', status: 'idle' })
        },
        interrupt: () => {},
        alive: () => true,
        dispose: async () => {}
      }
    }
  })
  return { BUILT_IN_DRIVERS: { claude: driver('claude'), codex: driver('codex'), cursor: driver('cursor') } }
})

const by: Principal = { kind: 'remote', audience: 'client', name: 'Peer', caps: ['admin'], keyId: 'owned' }
const him = { kind: 'local' as const, caps: ['admin' as const] }
const signal = new AbortController().signal
let root: string
let up: boolean
/** The Mac's link to the box; a box that takes a question and never answers it; one kind of question it fails. */
let wire: boolean
let hang: boolean
let fails: string | null
function host(environmentId: string, route: HomeRoute) {
  const db = openDb(':memory:')
  const store = new Store(db)
  store.setSetting(WORK_SETTING_KEY, '{"enabled":true}')
  store.setSetting('workspace.root', join(root, environmentId))
  const registry = new SessionRegistry(store)
  const addons = new AddonStore(db)
  const deps: WorkDeps = { db, store, addons, registry, environmentId, dataDir: root, homeRoute: route, log: () => {} }
  ensureCanvasTables(db)
  const work = mountStandInCalls(startWork(deps, [links, outbox, office, {
    id: 'files', ensure() {}, tools: () => ['files_list', 'files_make'].map((name) => ({
      name, description: 'A tool of the job', input: z.object({}), readOnly: name === 'files_list',
      run: async (_: unknown, ctx: { scope: { workspaceId: string | null; sector: string | null } }) => ({ content: [{ type: 'text' as const, text: `${name} in ${ctx.scope.sector} as ${ctx.scope.workspaceId}` }] })
    })) as never
  }]), deps)
  work.ctx.lifeos.connected = () => true
  return { db, store, addons, work, registry, route, deps }
}
let box: ReturnType<typeof host>
let mac: typeof box
let cosmic: string
let outlook: FakeOffice
const ask = vi.fn(async (method: string, request: StandInRequest, opts?: { timeoutMs?: number }) => {
  if (hang) return new Promise((_, no) => setTimeout(() => no(new Error('timed out')), opts?.timeoutMs ?? 60_000).unref())
  if (fails && request.read === fails) throw new Error('no answer')
  if (!up) throw new Error('Cannot reach this job on The box. Check that Work is on there and try again.')
  const homes = await box.work.handle({ id: 'h', method: 'work.home.list', params: {} }, { kind: 'local' })
  if (method === 'work.home.list') return (homes as { result: unknown }).result
  if (method !== 'work.standIn.ensure') throw new Error(`unknown method ${method}`)
  const service = (await import('./standIn')).standIns(box.work.ctx)
  return service.receive(request, by, 'mac')
})

/** A repo of this host's, with one project; `linkId` joins its copies. */
async function repo(at: typeof box, name: string, linkId: string | null = `wl_${name}`) {
  const path = join(root, `${at.deps.environmentId}-${name}`)
  mkdirSync(path, { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-C', path, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args])
  git('init', '-q', '-b', 'master')
  git('commit', '-qm', 'first', '--allow-empty')
  const { id } = await at.registry.createWorkspace(path, name)
  if (linkId) at.store.setWorkspaceLink(id, linkId)
  return { id, projectId: (await at.registry.createProject(id, 'main', 'local')).id }
}
const makeJob = async (sector: string) => (await box.work.createWorkspace({ sector, name: sector }, him)).id
const link = (job: string, sector: string, code: string, name: string) =>
  addLink(box.db, { workHost: 'box', workWorkspaceId: job, workName: sector, workSector: sector, codeHost: 'box', codeWorkspaceId: code, codeLinkId: `wl_${name}`, codeName: name })
const row = (id: string) => mac.registry.get(id)!
const carried = (id: string) => plainJobNow(scopeFactsOf(mac.registry), row(id))
const tools = (id: string) => (mac.work.tools.of(row(id))?.tools ?? []).map((t) => t.name)
const call = (id: string, name: string) => mac.work.tools.call(row(id), name, {}, signal)
const farStart = (projectId: string, more: object = {}) =>
  mac.registry.startWith({ threadType: 'chat', projectId, startedBy: 'on-the-box', ...more }, 'go', { plainFar: { jobHome: 'box' } })

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'plain-here-'))
  vi.stubEnv('HOME', root)
  ;[up, wire, hang, fails] = [true, true, false, null]
  outlook = new FakeOffice()
  setCarrier(() => outlook)
  WORK_MODULES.push(office)
  box = host('box', { box: true, kind: (key, id) => (key === 'owned' && id === 'mac' ? 'own' : null), ownHost: () => true })
  const line = { id: 'box', get connected() { return wire }, env: { name: 'The box' }, request: ask as never }
  mac = host('mac', { box: false, link: () => line, ownHost: () => true, name: () => 'The box' })
  setHostRead(mac.work.ctx, {
    ...hostReadOf(mac.work.ctx)!,
    hosts: () => (up ? ['box'] : []),
    link: (async (_: string, op: { op: 'rows' }) => serveLinkAsk(box.work.ctx, 'mac', op, signal)) as never
  })
  setHostRead(box.work.ctx, {
    ...hostReadOf(box.work.ctx)!,
    hosts: () => ['mac'],
    link: (async (_: string, op: { op: 'changed' }) => serveLinkAsk(mac.work.ctx, 'box', op, signal)) as never
  })
  cosmic = await makeJob('cosmic')
  sent.mockClear()
  started.mockClear()
  ask.mockClear()
})
afterEach(async () => {
  vi.useRealTimers()
  WORK_MODULES.splice(WORK_MODULES.lastIndexOf(office), 1)
  setCarrier(() => null)
  for (const h of [mac, box]) {
    h.work.close()
    await h.registry.close()
    h.db.close()
  }
  rmSync(root, { recursive: true, force: true })
})

describe('a plain thread on a second computer', () => {
  it('started by a thread of another computer has its job at once: the links are brought here and the home asked before its first message', async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    link(cosmic, 'cosmic', there.id, 'site')
    expect(allLinks(mac.db)).toEqual([])
    const t = await farStart(here.projectId)
    const job = carried(t.id)!
    expect(job).toMatchObject({ kind: 'work', sector: 'cosmic', home: 'box' })
    expect(mac.store.jobOfSession(t.id)).toBe(job.id)
    // the thread is the plain thread it was
    expect([row(t.id).scope ?? 'code', row(t.id).linkFrom ?? null, fencedSession(row(t.id))]).toEqual(['code', null, false])
    expect(tools(t.id)).toEqual(expect.arrayContaining(['files_list', 'files_make', 'outbox_request', 'repo_open']))
    expect((await call(t.id, 'files_make')).content).toEqual([{ type: 'text', text: `files_make in cosmic as ${job.id}` }])
    expect(mac.registry.plainBlockOf(t.id)).toBeNull()
    expect(sent.mock.calls[0]![0]).toContain('This thread has the tools of cosmic')
    // and a helper of it, as at home
    const helper = await mac.registry.create({ parentId: t.id, cwd: row(t.id).cwd })
    expect(carried(helper.id)?.id).toBe(job.id)
  })

  it('asks nothing for a harness Work offers no tools, nor for a reviewer', async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    link(cosmic, 'cosmic', there.id, 'site')
    const other = await farStart(here.projectId, { provider: 'cursor', model: 'composer-2.5' })
    const reviewer = await farStart(here.projectId, { agentType: 'reviewer' })
    expect([carried(other.id), carried(reviewer.id), ask.mock.calls.length]).toEqual([null, null, 0])
    expect(mac.registry.listWorkspaces().filter((w) => w.kind === 'work')).toEqual([])
  })

  it('holds what it sends for his press alone, in the job, with Away on', async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    link(cosmic, 'cosmic', there.id, 'site')
    const t = await farStart(here.projectId)
    mac.registry.awayFor = () => true
    const said = await mac.work.tools.call(row(t.id), 'office_mail_send', { to: ['no-recipient@example.invalid'], subject: 'Test', html: '<p>Hold this</p>' }, signal)
    expect(said.content[0]).toMatchObject({ text: expect.stringMatching(/^Held/) })
    expect(outboxHostOf(mac.work.ctx)!.outbox.list({ show: 'waiting', limit: 10 }).items)
      .toMatchObject([{ kind: 'office.mail.send', state: 'held', workspaceId: carried(t.id)!.id, sessionId: t.id, sector: 'cosmic', pressOnly: true }])
    expect(outlook.sent).toEqual([])
  })

  it('he starts there himself has it too, and the threads the repo already holds take it with that one', async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    const older = await mac.registry.create({ threadType: 'chat', projectId: here.projectId }, { eager: false })
    link(cosmic, 'cosmic', there.id, 'site')
    await pullLinks(mac.work.ctx, 'box')
    const mine = await mac.registry.create({ threadType: 'chat', projectId: here.projectId }, { eager: false })
    expect([mine.id, older.id].map((id) => carried(id)?.sector)).toEqual(['cosmic', 'cosmic'])
    expect(mac.registry.listWorkspaces().filter((w) => w.kind === 'work')).toHaveLength(1)
  })

  it('takes no job where the one is Purdue, or where it has none; and says nothing', async () => {
    const purdue = await makeJob('purdue')
    const names = ['fenced', 'none']
    const there = await Promise.all(names.map((n) => repo(box, n)))
    const here = await Promise.all(names.map((n) => repo(mac, n)))
    link(purdue, 'purdue', there[0]!.id, 'fenced')
    for (const at of here) {
      const t = await farStart(at.projectId)
      expect([carried(t.id), mac.store.jobOfSession(t.id), mac.registry.plainBlockOf(t.id)]).toEqual([null, null, null])
      expect(tools(t.id)).not.toContain('files_make')
    }
    expect(mac.registry.listWorkspaces().filter((w) => w.kind === 'work')).toEqual([])
  })

  it('a repo of two jobs has both there: each home-kept job is asked, each call goes to the job it names, and each send waits under it', async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    const unify = await makeJob('unify')
    link(cosmic, 'cosmic', there.id, 'site')
    link(unify, 'unify', there.id, 'site')
    const t = await farStart(here.projectId)
    const jobs = plainJobsOf(scopeFactsOf(mac.registry), row(t.id))
    expect(jobs.map((j) => [j.sector, j.home])).toEqual([['cosmic', 'box'], ['unify', 'box']])
    expect([mac.store.jobOfSession(t.id), mac.registry.plainBlockOf(t.id)]).toEqual([EVERY_JOB, null])
    expect(tools(t.id)).toEqual(expect.arrayContaining(['files_make', 'outbox_request', 'repo_open']))
    const make = (args: object) => mac.work.tools.call(row(t.id), 'files_make', args, signal)
    expect(await make({})).toMatchObject({ isError: true, content: [{ text: 'name the job: pass job as one of "cosmic", "unify"' }] })
    for (const [n, job] of jobs.entries()) expect((await make({ job: job.name })).content).toEqual([{ type: 'text', text: `files_make in ${job.sector} as ${jobs[n]!.id}` }])
    for (const job of jobs) await mac.work.tools.call(row(t.id), 'office_mail_send', { job: job.name, to: ['no-recipient@example.invalid'], subject: 'Test', html: '<p>x</p>' }, signal)
    expect(outboxHostOf(mac.work.ctx)!.outbox.list({ show: 'waiting', limit: 10 }).items.map((i) => [i.sector, i.workspaceId, i.pressOnly]).sort()).toEqual(jobs.map((j) => [j.sector, j.id, true]))
    // his "Keep work and code apart" for one, at its home, is heard at the call and takes that one alone
    await box.work.handle({ id: '1', method: 'work.workspace.set', params: { workspaceId: unify, patch: { oneKind: false } } } as never, { kind: 'local' })
    // (heard inside this very call, which then runs for no job: never for the one that is left)
    const first = await make({ job: 'unify' })
    expect([first.isError, JSON.stringify(first.content)]).toEqual([true, expect.not.stringContaining('files_make in')])
    expect((await make({ job: 'unify' })).content[0]).toMatchObject({ text: expect.stringMatching(/^refused: this thread only reads unify/) })
    expect((await make({ job: 'cosmic' })).isError).toBeUndefined()
  })

  it('a second job linked since comes beside the first, and goes at the next call once he unlinks it', async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    link(cosmic, 'cosmic', there.id, 'site')
    const t = await farStart(here.projectId)
    // his press at the box names the box's copy of the repo; this computer holds another, and hears it all the same
    const press = (job: string, linked: boolean) => setLink(box.work.ctx, { workWorkspaceId: job, code: { host: 'box', workspaceId: there.id }, linked }, him)
    const have = (): string[] => plainJobsOf(scopeFactsOf(mac.registry), row(t.id)).map((j) => j.sector!)
    const unify = await makeJob('unify')
    await press(unify, true)
    await vi.waitFor(() => expect(have()).toEqual(['cosmic', 'unify']), { timeout: 5_000 })
    await press(unify, false)
    await vi.waitFor(() => expect(have()).toEqual(['cosmic']))
    expect((await call(t.id, 'files_make')).isError).toBeUndefined()
  })

  it('his work in the repo never waits long for the job: a link that is down holds nothing, a home that hangs three seconds', async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    link(cosmic, 'cosmic', there.id, 'site')
    await farStart(here.projectId)
    const startedIn = async () => {
      sent.mockClear()
      const at = Date.now()
      await mac.registry.startWith({ threadType: 'chat', projectId: here.projectId }, 'fix the build')
      await vi.waitFor(() => expect(sent).toHaveBeenCalled(), { timeout: 20_000 })
      return Date.now() - at
    }
    wire = false
    expect(await startedIn()).toBeLessThan(1_500)
    // and its turn says nothing of the job's rules it could not read
    expect(sent.mock.calls[0]![0]).not.toMatch(/house rules/i)
    ;[wire, hang] = [true, true]
    expect(await startedIn()).toBeLessThan(8_000)
    expect(sent.mock.calls[0]![0]).not.toMatch(/Could not read the house rules/)
  }, 30_000)

  it("its LifeOS key for the job is asked of the job's home as well: an unlink ends it, his switch does not", async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    const l = link(cosmic, 'cosmic', there.id, 'site')
    const t = await farStart(here.projectId)
    const key = carried(t.id)!.id
    const confirm = () => mac.registry.projectSites!.confirmKey(row(t.id), key)
    box.work.settings.setOneKind(cosmic, false)
    await call(t.id, 'files_make').catch(() => {})
    await expect(confirm()).resolves.toBeUndefined()
    dropLink(box.db, l)
    await expect(confirm()).rejects.toThrow('The job, its repo link or the checkout changed')
  })

  it('a home that says the link and not his switch gives nothing: the call is refused, and a start says so', async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    link(cosmic, 'cosmic', there.id, 'site')
    fails = 'settings'
    const t = await farStart(here.projectId)
    expect(mac.registry.plainBlockOf(t.id)).toMatchObject({ job: 'cosmic' })
    await expect(call(t.id, 'files_make')).rejects.toThrow(/reach this job/)
    fails = null
    expect(await call(t.id, 'files_make')).toMatchObject({ content: [{ text: expect.stringContaining('files_make in cosmic') }] })
  })

  it('an unlink this computer has not heard of refuses the call: the home is asked each time', async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    const l = link(cosmic, 'cosmic', there.id, 'site')
    const t = await farStart(here.projectId)
    dropLink(box.db, l)
    expect(tools(t.id)).toContain('files_make')
    await expect(call(t.id, 'files_make')).rejects.toThrow('The job, its repo link or the checkout changed')
  })

  it('his "Keep work and code apart" at the home holds here: at the start, and at the call after he sets it', async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    link(cosmic, 'cosmic', there.id, 'site')
    const t = await farStart(here.projectId)
    expect(tools(t.id)).toContain('files_make')
    box.work.settings.setOneKind(cosmic, false)
    expect(await call(t.id, 'files_make')).toMatchObject({ isError: true })
    expect(tools(t.id)).not.toContain('files_make')
    const next = await farStart(here.projectId)
    expect([carried(next.id), mac.registry.plainBlockOf(next.id)]).toEqual([null, null])
    // and when he lets them together again, a read of the job that thread makes brings the tools back
    box.work.settings.setOneKind(cosmic, true)
    await call(t.id, 'files_list')
    await vi.waitFor(() => expect(tools(t.id)).toContain('files_make'))
  })

  it('a home that cannot be asked gives no job, says so to the thread and for its starter, and mends itself', async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    link(cosmic, 'cosmic', there.id, 'site')
    await pullLinks(mac.work.ctx, 'box')
    up = false
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const t = await farStart(here.projectId)
    const block = mac.registry.plainBlockOf(t.id)!
    expect(block).toMatchObject({ job: 'cosmic', why: expect.stringMatching(/box/i) })
    expect([carried(t.id), mac.store.jobOfSession(t.id)]).toEqual([null, null])
    expect(tools(t.id)).not.toContain('files_make')
    const heard = sent.mock.calls[0]![0] as string
    expect(heard).toContain(jobLaterWords('cosmic', 'this computer', block.why).slice(1))
    expect(heard).not.toContain('This thread has the tools of')
    up = true
    vi.advanceTimersByTime(PLAIN_RETRY_MS)
    await vi.waitFor(() => expect(carried(t.id)?.sector).toBe('cosmic'))
    // at its next turn the harness starts afresh with the job's tools, and the block is gone
    started.mockClear()
    await mac.registry.send(t.id, 'now?')
    await vi.waitFor(() => expect(started).toHaveBeenCalledWith(t.id))
    expect(mac.registry.plainBlockOf(t.id)).toBeNull()
    expect(tools(t.id)).toContain('files_make')
  })

  it('a home that goes away is said for a start where this computer stands in for the job already, and its tools refuse in words', async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    link(cosmic, 'cosmic', there.id, 'site')
    await farStart(here.projectId)
    up = false
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const t = await farStart(here.projectId)
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(2))
    expect(mac.registry.plainBlockOf(t.id)).toMatchObject({ job: 'cosmic' })
    // it reads one of the two, never both
    expect(sent.mock.calls[1]![0]).toContain('do not work in this thread yet')
    expect(sent.mock.calls[1]![0]).not.toContain('This thread has the tools of')
    await expect(call(t.id, 'files_make')).rejects.toThrow(/reach this job|could not confirm/i)
    up = true
    vi.advanceTimersByTime(PLAIN_RETRY_MS)
    await vi.waitFor(() => expect(mac.registry.plainBlockOf(t.id)).toBeNull())
    await mac.registry.send(t.id, 'now?')
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(3))
    expect(sent.mock.calls[2]![0]).toContain("The job's tools work in this thread now.\n\nThis thread has the tools of cosmic")
    expect(await call(t.id, 'files_make')).toMatchObject({ content: [{ text: expect.stringContaining('files_make in cosmic') }] })
  })

  it('a computer that is not his own asks nothing and is given no job', async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    link(cosmic, 'cosmic', there.id, 'site')
    await pullLinks(mac.work.ctx, 'box')
    mac.route.ownHost = () => false
    ask.mockClear()
    const far = await farStart(here.projectId)
    const mine = await mac.registry.create({ threadType: 'chat', projectId: here.projectId }, { eager: false })
    expect([mac.registry.plainBlockOf(far.id)?.why, mac.registry.plainBlockOf(mine.id), carried(mine.id), ask.mock.calls.length]).toEqual(['Only your own computers can run this job.', null, null, 0])
  })

  it('a job this computer has never heard of, whose home is away, is said too; a starter in no job hears nothing', async () => {
    const here = await repo(mac, 'site')
    up = false
    const t = await farStart(here.projectId)
    expect(mac.registry.plainBlockOf(t.id)).toEqual({ job: null, why: 'the computer that keeps the job did not answer' })
    const plain = await mac.registry.startWith({ threadType: 'chat', projectId: here.projectId, startedBy: 'on-the-box' }, 'go', { plainFar: { jobHome: null } })
    expect(mac.registry.plainBlockOf(plain.id)).toBeNull()
    // the name gives nothing: a home that answers and links no job here ends it
    up = true
    const linkless = await farStart(here.projectId)
    expect([mac.registry.plainBlockOf(linkless.id), carried(linkless.id)]).toEqual([null, null])
  })

  it('with Work off there it has no job, and only a starter elsewhere is told', async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    link(cosmic, 'cosmic', there.id, 'site')
    await pullLinks(mac.work.ctx, 'box')
    mac.work.settings.set({ enabled: false })
    const far = await farStart(here.projectId)
    const mine = await mac.registry.create({ threadType: 'chat', projectId: here.projectId }, { eager: false })
    expect([mac.registry.plainBlockOf(far.id)?.why, mac.registry.plainBlockOf(mine.id)]).toEqual(['Work is off on this host', null])
    expect([far.id, mine.id].map((id) => jobOf(scopeFactsOf(mac.registry), row(id)))).toEqual([null, null])
  })

  it("reads LifeOS by this computer's own key for the job, in place of the repo's row, whose key stays with its home", async () => {
    const [there, here] = [await repo(box, 'site'), await repo(mac, 'site')]
    const managed = (workspaceId: string) => {
      const made = mac.addons.installJobLifeos({ workspaceId, name: 'lifeos', spec })
      mac.addons.setWorkMarks(made.id, { role: 'lifeos' })
      return made.id
    }
    // the repo's row as the sync brings it: no mark, and no value on this computer
    let state = 'needs-grant'
    const spec = { transport: 'http' as const, url: 'https://lifeos.example/mcp', headers: ['Authorization'], auth: 'fields' as const }
    const seen = () => visibleAddons({ list: () => mac.addons.list(), status: () => ({ [repoRow]: { state, tools: 0, at: 0 } as never }), tools: () => null }, here.id).map((r) => r.id)
    const repoRow = mac.addons.set({ workspaceId: here.id, name: 'lifeos', spec }, { kind: 'person' }).id
    link(cosmic, 'cosmic', there.id, 'site')
    const t = await farStart(here.projectId)
    // no key of this computer's for the job yet: the repo's row, as before
    expect(seen()).toEqual([repoRow])
    const own = managed(carried(t.id)!.id)
    expect(seen()).toEqual([own])
    // a row that has its value here works as it did, as does one he pointed somewhere else
    state = 'ready'
    expect(seen()).toEqual([repoRow])
    state = 'needs-grant'
    mac.addons.set({ id: repoRow, workspaceId: here.id, name: 'lifeos', spec: { ...spec, url: 'https://other.example/mcp' } }, { kind: 'person' })
    expect(seen()).toEqual([repoRow])
  })
})
