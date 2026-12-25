import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LifeosStateName } from '@shared/contract-work-lifeos'
import type { AgentEvent } from '@shared/events'
import { WORK_SETTING_KEY } from '@shared/work'
import { openDb, Store } from '../../db'
import type { DriverCtx, DriverHandle } from '../../drivers/types'
import { classifyFailure, UNKNOWN_CAUSE } from '../../failureKind'
import { BootResumer } from '../../resumeAfterBoot'
import { SessionRegistry } from '../../sessions'
import { startWork, type WorkDeps } from '../ctx'
import { links } from '../links'
import { addLink, dropLink } from '../links/store'
import { mountStandInCalls } from './calls'
import { JOB_SIGN_IN, JobNotReady, lifeosWait } from './jobWait'
import { JOB_WAIT_MS, standIns } from './standIn'

/**
 * A thread in a repo that carries a job, on the job's own home, across a restart while LifeOS is still connecting
 * (2026-12-22, 08:41 UTC: his "Update 42 Master" ended in an error because LifeOS connected three seconds after it).
 */
const sends = new Map<string, string[]>()
vi.mock('../../drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx): Promise<DriverHandle> => ({
        send: async (text: string) => {
          sends.set(ctx.session.id, [...(sends.get(ctx.session.id) ?? []), text])
          ctx.emit({ type: 'status', status: 'running' })
        },
        interrupt: () => {},
        alive: () => true,
        dispose: async () => {}
      })
    }
  }
}))

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let host: ReturnType<typeof boot>
let lifeos: LifeosStateName
let jobId: string
let repoId: string
let link: ReturnType<typeof addLink>

/** The host as a boot makes it, over the same database. */
function boot() {
  const registry = new SessionRegistry(store)
  const deps = { db, store, registry, environmentId: 'box', dataDir: root, log: () => {}, homeRoute: { box: true, ownHost: () => true } } as unknown as WorkDeps
  const work = mountStandInCalls(startWork(deps, [links]), deps)
  work.ctx.lifeos.connected = () => lifeos === 'connected'
  work.ctx.lifeos.state = () => lifeos
  return { registry, work }
}
async function restart(): Promise<SessionRegistry> {
  host.work.close()
  await host.registry.close()
  host = boot()
  host.registry.resetStaleStatuses()
  sends.clear()
  return host.registry
}
const resume = () => new BootResumer({ store, registry: host.registry, gapMs: 0, log: () => {} }).run()
const thread = (over: object = {}) =>
  host.registry.create({ workspaceId: repoId, threadType: 'chat', provider: 'claude', ...over }, { eager: false, linkFrom: { host: 'box', workspaceId: jobId, by: 'thread', projectSector: 'purdue' } })
const working = async (over: object = {}) => {
  const t = await thread(over)
  await host.registry.send(t.id, 'Go.')
  await vi.waitFor(() => expect(store.getSession(t.id)?.status).toBe('running'))
  return t.id
}
const events = (id: string) => host.registry.eventsAfter(id, 0).map((r) => r.event)
const errors = (id: string) => events(id).filter((e) => e.type === 'error')
const status = (id: string) => store.getSession(id)?.status

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'job-resume-'))
  // A thread's own worktree is made under the home folder.
  vi.stubEnv('HOME', root)
  sends.clear()
  lifeos = 'connected'
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting(WORK_SETTING_KEY, '{"enabled":true}')
  store.setSetting('workspace.root', join(root, 'home'))
  host = boot()
  const job = await host.work.createWorkspace({ sector: 'purdue', name: 'Purdue' }, { kind: 'local', caps: ['admin'] })
  const tree = join(root, 'site')
  mkdirSync(tree)
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: tree })
  git('init', '-q', '-b', 'master')
  git('commit', '--allow-empty', '-qm', 'first')
  jobId = job.id
  repoId = (await host.registry.createWorkspace(tree, 'Site')).id
  link = addLink(db, { workHost: 'box', workWorkspaceId: jobId, workSector: 'purdue', workName: 'Purdue', codeHost: 'box', codeWorkspaceId: repoId, codeName: 'Site', codeLinkId: null })
})
afterEach(async () => {
  vi.restoreAllMocks()
  host.work.close()
  await host.registry.close()
  db.close()
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

it('a boot ahead of LifeOS holds the thread in line and resumes it once LifeOS connects, with no error', async () => {
  const id = await working()
  await restart()
  lifeos = 'connecting'
  const result = await resume()
  expect(result).toMatchObject({ resumed: [], queued: [id], failed: [] })
  expect(status(id)).toBe('queued')
  await vi.waitFor(() => expect(host.registry.queuedDetail(id)).toBe('Waiting for LifeOS'))
  // Another restart meanwhile still owes it.
  expect(store.listResumeAfterBoot().map((r) => r.sessionId)).toEqual([id])
  await restart()
  await resume()
  expect(status(id)).toBe('queued')
  await expect(host.registry.startQueued(id)).rejects.toThrow('not connected on this computer yet')
  expect(status(id)).toBe('queued')
  lifeos = 'connected'
  await vi.waitFor(() => expect(status(id)).toBe('running'), 6_000)
  expect(sends.get(id)).toHaveLength(1)
  expect(sends.get(id)![0]).toContain('The host restarted during your turn')
  expect(errors(id)).toEqual([])
}, 15_000)

it('a real sign-out shows his words on the waiting thread, runs nothing, and a sign-in resumes it', async () => {
  const id = await working()
  await restart()
  lifeos = 'signed-out'
  await resume()
  await vi.waitFor(() => expect(host.registry.queuedDetail(id)).toBe(JOB_SIGN_IN))
  await new Promise((r) => setTimeout(r, 2_500))
  expect(sends.get(id)).toBeUndefined()
  expect(errors(id)).toEqual([])
  lifeos = 'connected'
  await vi.waitFor(() => expect(status(id)).toBe('running'), 6_000)
}, 15_000)

it('LifeOS dropping as the harness boots puts the thread back in line, and a removed link still refuses it', async () => {
  const id = await working()
  await restart()
  const ask = vi.spyOn(standIns(host.work.ctx), 'repoLinks').mockImplementation(async () => {
    throw lifeosWait({ connected: () => false, state: () => 'unreachable' })!
  })
  expect(await resume()).toMatchObject({ queued: [id], failed: [] })
  expect(status(id)).toBe('queued')
  expect(host.registry.jobWait(id)?.line).toBe('Waiting for LifeOS')
  expect(store.owedStart(id)).toMatchObject({ kind: 'boot', state: 'waiting' })
  expect(errors(id)).toEqual([])
  ask.mockRestore()
  await restart()
  dropLink(db, link)
  await resume()
  // Owed from before: the scheduler starts it and the job's home says its link is gone.
  await vi.waitFor(() => expect(status(id)).toBe('error'), 3_000)
  expect(errors(id)).toMatchObject([{ message: expect.stringContaining('its repo link') }])
  expect(sends.get(id)).toBeUndefined()
}, 15_000)

it('a message sent while LifeOS connects waits and goes by itself; a start into the repo waits for it', async () => {
  const t = await thread()
  lifeos = 'connecting'
  expect(await host.registry.send(t.id, 'Go.')).toBe('queued')
  const born = working()
  await new Promise((r) => setTimeout(r, 400))
  lifeos = 'connected'
  const child = await born
  await vi.waitFor(() => expect(status(t.id)).toBe('running'), 6_000)
  expect(sends.get(t.id)).toHaveLength(1)
  expect([...errors(t.id), ...errors(child)]).toEqual([])
  // Signed out is no boot: a start is refused at once, in his words.
  lifeos = 'signed-out'
  await expect(thread()).rejects.toThrow(JOB_SIGN_IN)
}, 15_000)

it('a look at an idle thread writes nothing on it, and his Continue waits in line, while LifeOS is away', async () => {
  const t = await thread()
  lifeos = 'connecting'
  expect(host.registry.focusBoot(store.getSession(t.id)!)).toBe(false)
  host.registry.append(t.id, { type: 'error', message: 'LifeOS is not connected on this computer yet.' })
  host.registry.append(t.id, { type: 'status', status: 'error' })
  await host.registry.continueRun(t.id)
  expect(status(t.id)).toBe('queued')
  lifeos = 'connected'
  await vi.waitFor(() => expect(status(t.id)).toBe('running'), 6_000)
  expect(errors(t.id)).toHaveLength(1)
}, 15_000)

it('a look at an idle thread whose home is asleep leaves it as it was', async () => {
  const t = await thread()
  const before = events(t.id).length
  const ask = vi.spyOn(standIns(host.work.ctx), 'repoLinks').mockImplementation(async () => {
    throw new JobNotReady('Cannot reach this job on Mini. Check that Work is on there and try again.', 'Waiting for Mini')
  })
  expect(host.registry.focusBoot(store.getSession(t.id)!)).toBe(true)
  await vi.waitFor(() => expect(ask).toHaveBeenCalled())
  await new Promise((r) => setTimeout(r, 50))
  expect(events(t.id)).toHaveLength(before)
  expect(status(t.id)).toBe('idle')
})

it('a report for an idle thread waits out a sign-out and wakes it at the sign-in', async () => {
  const id = await working()
  host.registry.append(id, { type: 'status', status: 'idle' })
  await restart()
  lifeos = 'signed-out'
  host.registry.deliverAgentReport(id, { text: 'Its report.', agentId: 'far', title: 'Far', status: 'idle' })
  await new Promise((r) => setTimeout(r, 2_300))
  expect(status(id)).toBe('idle')
  expect(errors(id)).toEqual([])
  lifeos = 'connected'
  await vi.waitFor(() => expect(sends.get(id)?.join()).toContain('Its report.'), 6_000)
}, 15_000)

it('an outage is waited out once, never by every ask', async () => {
  const service = standIns(host.work.ctx)
  const row = store.listWorkspaces().find((w) => w.id === jobId)!
  lifeos = 'unreachable'
  service.waits()
  const now = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(now + JOB_WAIT_MS + 1_000)
  await expect(service.repoLinks(row)).rejects.toThrow('not connected on this computer yet')
  // A Mac with the box offline: a check that leaves the box out never starts the wait over.
  lifeos = 'connected'
  service.waits()
  Object.defineProperty(service, 'route', { value: { box: false, ownHost: () => true } })
  service.waits()
  expect(service.waits(false)).toBeNull()
  vi.spyOn(Date, 'now').mockReturnValue(now + 2 * JOB_WAIT_MS + 2_000)
  await (service as unknown as { up(): Promise<void> }).up()
})

it('names the failure for what it is, and one LifeOS ends by itself is a kind the host resumes', () => {
  const failure = (message: string) => classifyFailure({ message, provider: 'claude', modelVisible: true } as Parameters<typeof classifyFailure>[0])
  expect(failure('LifeOS is not connected on this computer yet.').kind).toBe('network')
  expect(failure('Cannot reach this job on Mini. Check that Work is on there and try again.').kind).toBe('network')
  expect(failure(JOB_SIGN_IN)).toMatchObject({ kind: 'unknown', summary: 'Not signed in to LifeOS', cause: JOB_SIGN_IN })
})

it('revives the threads an earlier boot failed this way, tells their master, and touches nothing else', async () => {
  /** The rows of 2026-12-22, as they stand on both threads. */
  const failed = (cause = UNKNOWN_CAUSE, message = JOB_SIGN_IN): AgentEvent[] => [
    { type: 'status', status: 'starting' },
    { type: 'error', message, failure: { kind: 'unknown', account: null, summary: 'The turn failed', cause } },
    { type: 'status', status: 'error' }
  ]
  const ended = async (rows: AgentEvent[], over: object = {}) => {
    const id = await working(over)
    host.registry.append(id, { type: 'status', status: 'idle' })
    // As the old build stored them: the append path of this one words the failure anew.
    let seq = host.registry.eventsAfter(id, 0).at(-1)!.seq
    store.flushEvents()
    for (const event of rows) db.prepare('INSERT INTO events (session_id, seq, ts, payload) VALUES (?, ?, ?, ?)').run(id, ++seq, 5_000 + seq, JSON.stringify(event))
    store.updateSession(id, { status: 'error', busySince: null })
    return id
  }
  const user: AgentEvent = { type: 'user-text', text: 'Again.' } as AgentEvent
  const master = await ended([...failed(), { type: 'status', status: 'error' }], { master: true, title: 'The master' })
  const child = await ended(failed(), { masterId: master, title: 'The child' })
  const others = [
    await ended([user, ...failed()]),
    await ended(failed('Another cause.')),
    await ended(failed(UNKNOWN_CAUSE, 'Something else.')),
    await ended([...failed(), user]),
    await ended([...failed().slice(0, 2), { type: 'error', message: 'turn ended: interrupted', stopped: true }, { type: 'status', status: 'error' }])
  ]
  let registry = await restart()
  expect(registry.reviveBootFailures().sort()).toEqual([master, child].sort())
  // A second restart before LifeOS is up still owes each its line.
  lifeos = 'connecting'
  expect((await resume()).queued.sort()).toEqual([master, child].sort())
  await restart()
  expect(host.registry.reviveBootFailures()).toEqual([])
  await resume()
  lifeos = 'connected'
  await vi.waitFor(() => expect([status(master), status(child)]).toEqual(['running', 'running']), 6_000)
  for (const id of [master, child]) {
    expect(status(id)).toBe('running')
    expect(events(id)).toContainEqual({ type: 'notice', kind: 'harness', message: 'Docket restarted while this thread worked; it carries on now' })
  }
  for (const id of others) {
    expect(status(id)).toBe('error')
    expect(sends.get(id)).toBeUndefined()
  }
  registry = host.registry
  // The master hears of its thread once, in its own resume or at its next message.
  registry.append(master, { type: 'status', status: 'idle' })
  await registry.send(master, 'How is it?')
  expect(sends.get(master)!.join('\n').split(`"The child" (${child}) failed when Docket restarted; it carries on now.`)).toHaveLength(2)
  // Once: nothing is left to revive.
  registry.append(child, { type: 'status', status: 'idle' })
  expect(registry.reviveBootFailures()).toEqual([])
}, 15_000)
