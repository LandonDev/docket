/**
 * The batch block through the real registry (batchContext.ts, sessions.ts): a batch thread's first message carries
 * the project block, then the batch block, then its instructions; the project block's list holds no thread of the
 * batch; a thread with no master and a subagent get no batch block; a sub-master reads the batch above; a master on
 * another computer is named by host and id.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { DEFAULT_STANDING } from '@shared/standingRules'
import { WORK_SETTING_KEY } from '@shared/work'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import type { CheckpointStore } from './checkpoint'
import type { DriverCtx } from './drivers/types'
import { appStartThread } from './apptools'
import { orchSpawnAgent, setBatchOwnerLookup, setOrchestrationRegistry } from './orchestration'
import { CrossHostThreads } from './remote/crossHostThreads'

const sends = new Map<string, string[]>()
const ctxs = new Map<string, DriverCtx>()
/** Threads whose next send the harness refuses, once. */
const failing = new Set<string>()
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx) => {
        const id = ctx.session.id
        ctxs.set(id, ctx)
        return {
          send: async (text: string) => {
            if (failing.delete(id)) throw new Error('the harness refused it')
            sends.set(id, [...(sends.get(id) ?? []), text])
            ctx.emit({ type: 'status', status: 'running' })
          },
          whisper: async () => true,
          interrupt: () => {},
          dispose: async () => {}
        }
      }
    }
  }
}))

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
const projectId = 'proj1'

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-batch-context-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  // His lowest effort would raise these starts and tell each in its first message; this file tests other things.
  registry.setPlaybook(null, { lines: [], floor: 'off' })
  registry.checkpoints = { ensure: async () => {} } as unknown as CheckpointStore
  store.insertWorkspace({ id: 'w', name: 'W', path: root, git: true, createdAt: 1 })
  store.insertProject({ id: projectId, workspaceId: 'w', name: 'Rail', mode: 'local', branch: null, cwd: root, archived: false, createdAt: 1 })
  setOrchestrationRegistry(registry)
  sends.clear()
  ctxs.clear()
  failing.clear()
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const first = (id: string): string => sends.get(id)?.[0] ?? ''
/** Its harness has its brief: a start answers before that (one held in line has none yet). */
const briefed = (id: string): Promise<void> => vi.waitFor(() => {
  if (registry.get(id)?.status === 'starting' && !sends.has(id)) throw new Error('not briefed yet')
})
const settle = (id: string): void => ctxs.get(id)!.emit({ type: 'status', status: 'idle' })
/** One block of a first message, tags and all; '' when the message holds none. */
const block = (text: string, tag: string): string => text.match(new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`))?.[0] ?? ''
const batchOf = (id: string): string => block(first(id), 'batch-context')
const projectOf = (id: string): string => block(first(id), 'project-context')

async function master(title = 'Ship the rail'): Promise<string> {
  const m = await registry.create({ projectId, provider: 'claude', title, master: true })
  await registry.send(m.id, 'run the batch')
  settle(m.id)
  return m.id
}
async function start(callerId: string, args: Partial<Parameters<typeof appStartThread>[2]> = {}): Promise<string> {
  const result = await appStartThread(registry, registry.get(callerId)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'build it', title: 'Child', ...args })
  if (typeof result === 'string') throw new Error(result)
  await briefed(result.threadId)
  return result.threadId
}

describe('a batch thread’s first message', () => {
  it('carries the project block, then the batch block, then its instructions; the first thread of a batch hears there is no other yet', async () => {
    const m = await master()
    const a = await start(m, { title: 'Lay the track' })
    const seen = first(a)
    expect(seen.indexOf('<project-context>')).toBe(0)
    expect(seen.indexOf('<batch-context>')).toBeGreaterThan(seen.indexOf('</project-context>'))
    expect(seen.indexOf('<thread-instructions>')).toBeGreaterThan(seen.indexOf('</batch-context>'))
    expect(batchOf(a)).toBe(
      [
        '<batch-context>',
        `You are one thread of the batch of master "Ship the rail" (${m}).`,
        `Its notes hold its goal, decisions and pointers: app_read_thread ${m} shows them.`,
        'No other threads of this batch on this computer yet.',
        '</batch-context>'
      ].join('\n')
    )
  })

  it('names its batch-mates in the batch block alone: the project block’s list holds none of them, nor the master, and keeps every other thread', async () => {
    const outsider = await registry.create({ projectId, provider: 'claude', title: 'Outside the batch' })
    await registry.send(outsider.id, 'hello')
    const m = await master()
    const a = await start(m, { title: 'Lay the track' })
    const b = await start(m, { title: 'Paint the signals' })
    expect(batchOf(b)).toContain(`"Lay the track" (running, updated 1s ago) — app_read_thread ${a}`)
    expect(batchOf(b)).not.toContain('Outside the batch')
    expect(batchOf(b)).not.toContain('Paint the signals')
    const project = projectOf(b)
    expect(project).toContain('"Outside the batch"')
    expect(project).not.toContain('Lay the track')
    expect(project).not.toContain('Ship the rail')
    // No thread of the batch is said twice in the whole message, and none by a path.
    expect(first(b).split('Lay the track')).toHaveLength(2)
    expect(batchOf(b).replace('</batch-context>', '')).not.toMatch(/\.md|\//)
  })

  it('gives none to a thread with no master, whose project block still lists the batch, and none to a subagent', async () => {
    const m = await master()
    const a = await start(m, { title: 'Lay the track' })
    const loose = await registry.create({ projectId, provider: 'claude', title: 'Loose' })
    await registry.send(loose.id, 'hello')
    expect(first(loose.id)).not.toContain('<batch-context>')
    expect(projectOf(loose.id)).toContain('"Lay the track"')
    expect(projectOf(loose.id)).toContain('"Ship the rail"')
    const sub = JSON.parse(await orchSpawnAgent(registry.get(a)!, { task: 'look around', useWorktree: false, model: 'claude-sonnet-5-5' })) as { agentId: string }
    await briefed(sub.agentId)
    expect(sends.get(sub.agentId)?.[0]).toBeTruthy()
    expect(first(sub.agentId)).not.toContain('<batch-context>')
  })

  it('has a sub-master read the batch above it, and its own threads read its batch', async () => {
    const top = await master('Top master')
    const side = await start(top, { title: 'Beside the sub' })
    const sub = await start(top, { threadType: 'chat', master: true, title: 'Sub-master' })
    expect(batchOf(sub)).toContain(`master "Top master" (${top})`)
    expect(batchOf(sub)).toContain(`app_read_thread ${side}`)
    const under = await start(sub, { title: 'Under the sub' })
    expect(batchOf(under)).toContain(`master "Sub-master" (${sub})`)
    expect(batchOf(under)).toContain('No other threads of this batch on this computer yet.')
    expect(batchOf(under)).not.toContain(side)
    // The sub-master is a thread of the top batch to the next thread started there.
    const later = await start(top, { title: 'Later' })
    expect(batchOf(later)).toContain(`    · master: "Sub-master" (`)
    expect(batchOf(later)).not.toContain('Under the sub')
  })

  it('counts an archived batch-mate it drops from the project list', async () => {
    const m = await master()
    const a = await start(m, { title: 'Lay the track' })
    settle(a)
    await registry.setArchived(a, true)
    const b = await start(m, { title: 'Paint the signals' })
    expect(batchOf(b)).toContain(`app_read_thread ${a}`)
    expect(projectOf(b)).not.toContain('Lay the track')
  })
})

describe('a job master’s batch', () => {
  it('gives a Work thread with no project the batch block alone, and tells a plain code thread found in that batch no name of it', async () => {
    store.setSetting('workspace.root', root)
    store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
    const folder = join(root, 'Work', 'flyers')
    await mkdir(folder, { recursive: true })
    const job = await registry.createWorkspace(folder, 'Flyers', { kind: 'work', sector: 'cosmic' })
    const jm = await registry.create({ provider: 'claude', workspaceId: job.id, threadType: 'chat', title: 'Run the flyers', master: true })
    await registry.send(jm.id, 'run the job', { by: { kind: 'owner' } })
    settle(jm.id)
    const a = await start(jm.id, { title: 'Draft the flyer' })
    const b = await start(jm.id, { title: 'Check the dates' })
    expect(registry.get(b)).toMatchObject({ scope: 'work', projectId: null, masterId: jm.id })
    expect(first(b)).not.toContain('<project-context>')
    expect(first(b).indexOf('<batch-context>')).toBe(0)
    expect(batchOf(b)).toContain(`master "Run the flyers" (${jm.id})`)
    expect(batchOf(b)).toContain(`"Draft the flyer" (running, updated 1s ago) — app_read_thread ${a}`)
    // No door puts a plain code thread in a job's batch (`assertBatchScope`); a row that held one all the same hears
    // a count, and no title, id or master's name.
    const plain = await registry.create({ projectId, provider: 'claude', title: 'Plain' })
    expect(() => registry.setBatchMembership(plain.id, jm.id)).toThrow()
    const stamped = store.updateSession(plain.id, { masterId: jm.id })!
    ;(registry as unknown as { notifyMeta: (m: SessionMeta) => void }).notifyMeta(stamped)
    await registry.send(plain.id, 'hello')
    expect(batchOf(plain.id)).toBe(
      ['<batch-context>', "You are one thread of a master's batch.", 'This batch has 2 other threads on this computer.', '</batch-context>'].join('\n')
    )
    expect(first(plain.id)).not.toMatch(/Run the flyers|Draft the flyer|Check the dates/)
  })
})

describe('a thread adopted into a batch after its first message', () => {
  const sent = (id: string, n: number): string => sends.get(id)?.[n] ?? ''

  it('reads the batch block once, after the master’s rules in the next message its harness takes, and no project block again', async () => {
    const m = await master()
    const a = await start(m, { title: 'Lay the track' })
    const loose = await registry.create({ projectId, provider: 'claude', title: 'Loose' })
    await registry.send(loose.id, 'hello')
    settle(loose.id)
    expect(first(loose.id)).not.toContain('<batch-context>')
    registry.setBatchMembership(loose.id, m)
    await registry.send(loose.id, 'carry on')
    // The master's rules, heard for the first time too, then the batch, then his words.
    expect(sent(loose.id, 1)).toMatch(/^<master-rules>[\s\S]*<\/master-rules>\n\n<batch-context>[\s\S]*<\/batch-context>\n\ncarry on$/)
    expect(block(sent(loose.id, 1), 'batch-context')).toBe(
      [
        '<batch-context>',
        `You are one thread of the batch of master "Ship the rail" (${m}).`,
        `Its notes hold its goal, decisions and pointers: app_read_thread ${m} shows them.`,
        'Other threads of this batch on this computer, newest first:',
        `    · implementation: "Lay the track" (running, updated 1s ago) — app_read_thread ${a}`,
        '</batch-context>'
      ].join('\n')
    )
    expect(sent(loose.id, 1)).not.toContain('<project-context>')
    settle(loose.id)
    await registry.send(loose.id, 'and again')
    expect(sent(loose.id, 2)).toContain('and again')
    expect(sent(loose.id, 2)).not.toContain('<batch-context>')
  })

  it('reads it in its first message alone when it joined before it ran', async () => {
    const m = await master()
    const fresh = await registry.create({ projectId, provider: 'claude', title: 'Fresh' })
    registry.setBatchMembership(fresh.id, m)
    await registry.send(fresh.id, 'hello')
    expect(batchOf(fresh.id)).toContain(`master "Ship the rail" (${m})`)
    settle(fresh.id)
    await registry.send(fresh.id, 'go on')
    expect(sent(fresh.id, 1)).not.toContain('<batch-context>')
  })

  it('is owed the block still when the send that carried it failed, and gets none once it has left the batch', async () => {
    const m = await master()
    const loose = await registry.create({ projectId, provider: 'claude', title: 'Loose' })
    await registry.send(loose.id, 'hello')
    settle(loose.id)
    registry.setBatchMembership(loose.id, m)
    failing.add(loose.id)
    await registry.send(loose.id, 'carry on').catch(() => {})
    expect(sent(loose.id, 1)).toBe('')
    settle(loose.id)
    await registry.send(loose.id, 'carry on, again')
    expect(sent(loose.id, 1)).toContain(`<batch-context>\nYou are one thread of the batch of master "Ship the rail" (${m}).`)
    const gone = await registry.create({ projectId, provider: 'claude', title: 'Gone' })
    await registry.send(gone.id, 'hello')
    settle(gone.id)
    registry.setBatchMembership(gone.id, m)
    registry.leaveBatch(gone.id, m)
    await registry.send(gone.id, 'carry on')
    expect(sent(gone.id, 1)).not.toContain('<batch-context>')
  })

  it('is told no more than a thread that opened there: a plain thread whose row names a job’s master reads no title and counts its threads', async () => {
    store.setSetting('workspace.root', root)
    store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
    const folder = join(root, 'Work', 'flyers')
    await mkdir(folder, { recursive: true })
    const job = await registry.createWorkspace(folder, 'Flyers', { kind: 'work', sector: 'cosmic' })
    const jm = await registry.create({ provider: 'claude', workspaceId: job.id, threadType: 'chat', title: 'Run the flyers', master: true })
    await registry.send(jm.id, 'run the job', { by: { kind: 'owner' } })
    settle(jm.id)
    const j1 = await start(jm.id, { title: 'Draft the flyer' })
    const plain = await registry.create({ projectId, provider: 'claude', title: 'Plain' })
    await registry.send(plain.id, 'hello')
    settle(plain.id)
    expect(() => registry.setBatchMembership(plain.id, jm.id)).toThrow()
    // A row that names the job's master all the same, owed the block as an adopted thread is.
    const stamped = store.updateSession(plain.id, { masterId: jm.id })!
    ;(registry as unknown as { notifyMeta: (m: SessionMeta) => void }).notifyMeta(stamped)
    store.setSetting(`batchContextOwed:${plain.id}`, '1')
    await registry.send(plain.id, 'carry on')
    expect(block(sent(plain.id, 1), 'batch-context')).toBe(['<batch-context>', "You are one thread of a master's batch.", 'This batch has 1 other thread on this computer.', '</batch-context>'].join('\n'))
    expect(sent(plain.id, 1)).not.toMatch(new RegExp(`Run the flyers|Draft the flyer|${jm.id}|${j1}`))
  })
})

describe('a master on another computer', () => {
  const BOX = `env_${'b'.repeat(22)}`
  const caller = { environmentId: BOX, sessionId: 'box-master', title: 'Box master', permission: 'auto' as const }

  it('is named by host and id, never by title, to the thread it starts here and to the thread that one starts', async () => {
    const settings = new Map<string, string>()
    const svc = new CrossHostThreads({
      environmentId: `env_${'m'.repeat(22)}`,
      store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)) },
      registry,
      environments: () => [{ id: BOX, name: 'box' }],
      link: () => null,
      pathMap: () => ({ roots: {}, prefixes: {} }),
      workRoot: () => root,
      log: () => {}
    })
    setBatchOwnerLookup((id) => svc.ownerOf(id))
    onTestFinished(() => setBatchOwnerLookup(null))
    const started = (await svc.handle(
      'thread.start',
      { caller, args: { threadType: 'implementation', provider: 'claude', firstMessage: 'from the box', title: 'Mac side', cwd: root, masterId: 'box-master', rules: DEFAULT_STANDING } },
      { from: BOX, deadlineAt: Date.now() + 60_000 }
    )) as { sessionId: string }
    await briefed(started.sessionId)
    const far = `${BOX}:box-master`
    expect(batchOf(started.sessionId)).toBe(
      [
        '<batch-context>',
        `You are one thread of the batch of a master on another computer (${far}).`,
        `Its notes hold its goal, decisions and pointers: app_read_thread ${far} asks that computer for them.`,
        'No other threads of this batch on this computer yet.',
        '</batch-context>'
      ].join('\n')
    )
    expect(first(started.sessionId)).not.toContain('Box master')
    const grand = await start(started.sessionId, { title: 'Its build' })
    expect(registry.get(grand)!.masterId).toBe('box-master')
    expect(batchOf(grand)).toContain(`a master on another computer (${far}).`)
    expect(batchOf(grand)).toContain(`"Mac side" (running, updated 1s ago) — app_read_thread ${started.sessionId}`)
  })

  it('is named by the computer that asked when the box carried the start, never by the box', async () => {
    const MINI = `env_${'n'.repeat(22)}`
    const settings = new Map<string, string>()
    const svc = new CrossHostThreads({
      environmentId: `env_${'m'.repeat(22)}`,
      store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)) },
      registry,
      environments: () => [{ id: BOX, name: 'box' }],
      link: () => null,
      pathMap: () => ({ roots: {}, prefixes: {} }),
      workRoot: () => root,
      log: () => {},
      forwarded: { carrier: (from) => from === BOX, terms: (_asker, permission) => ({ ok: true, permission }) }
    })
    setBatchOwnerLookup((id) => svc.ownerOf(id))
    onTestFinished(() => setBatchOwnerLookup(null))
    const started = (await svc.handle(
      'thread.start',
      {
        caller: { environmentId: MINI, sessionId: 'mini-master', title: 'Mini master', permission: 'auto' as const },
        args: { threadType: 'implementation', provider: 'claude', firstMessage: 'from the mini', title: 'Mac side', cwd: root, masterId: 'mini-master', rules: DEFAULT_STANDING },
        forwarded: { environmentId: MINI, kind: 'own' }
      },
      { from: BOX, deadlineAt: Date.now() + 60_000 }
    )) as { sessionId: string }
    await briefed(started.sessionId)
    expect(batchOf(started.sessionId)).toContain(`a master on another computer (${MINI}:mini-master).`)
    expect(batchOf(started.sessionId)).toContain(`app_read_thread ${MINI}:mini-master asks that computer for them.`)
    expect(first(started.sessionId)).not.toContain(BOX)
  })
})
