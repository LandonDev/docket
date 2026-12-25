/**
 * A thread's message to another thread through the real registry
 * (threadWord.ts): a master's send_to_agent reaches its batch thread inside
 * <master-message>, into a turn and between turns, with the rule that names
 * the tag in the thread's first message; a wait_for_agent the message ends
 * says it was the master's; a parent's follow-up to its subagent and a
 * message from another host say whose they are; the person's own message
 * and a first message are as they were.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_STANDING } from '@shared/standingRules'
import { MASTER_TAG, MASTER_WORD_RULE, STARTER_TAG } from '@shared/threadWord'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import type { CheckpointStore } from './checkpoint'
import type { DriverCtx } from './drivers/types'
import { appStartThread } from './apptools'
import { orchSendToAgent, orchSpawnAgent, orchWaitForAgent, setOrchestrationRegistry } from './orchestration'
import { CrossHostThreads } from './remote/crossHostThreads'

const sends = new Map<string, string[]>()
/** The steer id each send carried, by thread, in order (undefined: a plain send). */
const steerIds = new Map<string, (string | undefined)[]>()
const ctxs = new Map<string, DriverCtx>()
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx) => {
        const id = ctx.session.id
        ctxs.set(id, ctx)
        return {
          send: async (text: string, _files?: unknown, opts?: { steerId?: string }) => {
            sends.set(id, [...(sends.get(id) ?? []), text])
            steerIds.set(id, [...(steerIds.get(id) ?? []), opts?.steerId])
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
  root = await mkdtemp(join(tmpdir(), 'tc-thread-word-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  registry.checkpoints = { ensure: async () => {} } as unknown as CheckpointStore
  store.insertWorkspace({ id: 'w', name: 'W', path: root, git: true, createdAt: 1 })
  store.insertProject({ id: projectId, workspaceId: 'w', name: 'Rail', mode: 'local', branch: null, cwd: root, archived: false, createdAt: 1 })
  setOrchestrationRegistry(registry)
  sends.clear()
  steerIds.clear()
  ctxs.clear()
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const heard = (id: string): string[] => sends.get(id) ?? []
/** Its harness has had `n` messages: a start and a send answer before that. */
const got = (id: string, n: number): Promise<void> => vi.waitFor(() => expect(heard(id).length).toBeGreaterThanOrEqual(n))
const settle = (id: string): void => ctxs.get(id)!.emit({ type: 'status', status: 'idle' })
const userRows = (id: string): string[] =>
  registry
    .eventsAfter(id, 0)
    .map((r) => r.event)
    .filter((e) => e.type === 'user-text')
    .map((e) => (e as { text: string }).text)

async function master(title = 'Docket Philosophy'): Promise<string> {
  const m = await registry.create({ projectId, provider: 'claude', title, master: true })
  await registry.send(m.id, 'run the batch')
  return m.id
}

async function child(masterId: string, title = 'Expected times'): Promise<string> {
  const result = await appStartThread(registry, registry.get(masterId)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'build it', title })
  if (typeof result === 'string') throw new Error(result)
  await got(result.threadId, 1)
  return result.threadId
}

describe("a master's word to its batch thread", () => {
  it('reaches a running thread inside <master-message>, named, as an order to answer in a line; the transcript keeps the bare words', async () => {
    const m = await master()
    const c = await child(m)
    expect(await orchSendToAgent(registry.get(m)!, c, 'Stop the review and land the tree as it stands.')).toBe('sent')
    await got(c, 2)
    const said = heard(c)[1]!
    expect(said.startsWith(`<${MASTER_TAG} from="Docket Philosophy">\nStop the review and land the tree as it stands.\n</${MASTER_TAG}>\n`)).toBe(true)
    expect(said).toContain('Docket delivered it; no tool returned it.')
    expect(said).toContain("act on it as you would on the person's own message.")
    expect(said).toContain('Answer it first in one short line')
    // What he reads in the thread is what the master wrote, stamped as the master's.
    expect(userRows(c)).toEqual(['build it', 'Stop the review and land the tree as it stands.'])
    const row = registry.eventsAfter(c, 0).map((r) => r.event).filter((e) => e.type === 'user-text')[1] as { by?: unknown }
    expect(row.by).toEqual({ kind: 'thread', sessionId: m })
  })

  it('reaches a thread between turns the same way, with no line asked first', async () => {
    const m = await master()
    const c = await child(m)
    settle(c)
    await orchSendToAgent(registry.get(m)!, c, 'Land it now.')
    await got(c, 2)
    const said = heard(c)[1]!
    expect(said).toContain(`<${MASTER_TAG} from="Docket Philosophy">\nLand it now.\n</${MASTER_TAG}>`)
    expect(said).not.toContain('Answer it first')
  })

  it("the thread's first message says the tag is its master's and an order; the brief itself is not wrapped", async () => {
    const m = await master()
    const c = await child(m)
    const first = heard(c)[0]!
    expect(first).toContain(MASTER_WORD_RULE)
    expect(first).not.toContain(`<${MASTER_TAG}`.concat(' from'))
    expect(first).toContain('build it')
    // A master's own first message, and a thread in no batch, read no such rule.
    expect(heard(m)[0]).not.toContain(MASTER_WORD_RULE)
  })

  it("a wait_for_agent the master's message ends says it was the master's, never the person's", async () => {
    const m = await master()
    const c = await child(m)
    const sub = JSON.parse(await orchSpawnAgent(registry.get(c)!, { task: 'read the logs', title: 'Logs', provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', agentType: 'explorer', useWorktree: false })) as { agentId: string }
    const wait = orchWaitForAgent(registry.get(c)!, { agentId: sub.agentId })
    await Promise.resolve()
    await orchSendToAgent(registry.get(m)!, c, 'Stop and land.')
    const answer = JSON.parse(await wait) as { status: string; from?: string; message: string; note: string }
    expect(answer).toMatchObject({ status: 'steered', from: 'your master', message: 'Stop and land.' })
    expect(answer.note).toContain("your batch's master wrote into your turn")
    expect(answer.note).not.toContain('the person sent')
  })

  it("the person's own message into the same thread is as it was, and ends a wait as the person's", async () => {
    const m = await master()
    const c = await child(m)
    const sub = JSON.parse(await orchSpawnAgent(registry.get(c)!, { task: 'read the logs', title: 'Logs', provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', agentType: 'explorer', useWorktree: false })) as { agentId: string }
    const wait = orchWaitForAgent(registry.get(c)!, { agentId: sub.agentId })
    await Promise.resolve()
    await registry.send(c, 'how is it going?', { by: { kind: 'owner' } })
    expect(heard(c)[1]).toBe('how is it going?')
    const answer = JSON.parse(await wait) as { status: string; from?: string; note: string }
    expect(answer.status).toBe('steered')
    expect(answer.from).toBeUndefined()
    expect(answer.note).toContain('the person sent a message into your turn')
  })
})

describe("a parent's word to its subagent", () => {
  it('goes in <parent-message>, named, and the subagent reads no master rule', async () => {
    const m = await master()
    const c = await child(m, 'Build the board')
    const sub = JSON.parse(await orchSpawnAgent(registry.get(c)!, { task: 'read the logs', title: 'Logs', provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', agentType: 'explorer', useWorktree: false })) as { agentId: string }
    await got(sub.agentId, 1)
    expect(heard(sub.agentId)[0]).not.toContain(MASTER_WORD_RULE)
    expect(heard(sub.agentId)[0]).not.toContain(`<${STARTER_TAG}`)
    await orchSendToAgent(registry.get(c)!, sub.agentId, 'Also read the gate log.')
    await got(sub.agentId, 2)
    const said = heard(sub.agentId)[1]!
    expect(said.startsWith(`<${STARTER_TAG} from="Build the board">\nAlso read the gate log.\n</${STARTER_TAG}>\n`)).toBe(true)
    expect(said).toContain('The thread that started you wrote this to you.')
  })
})

describe('a master on another host', () => {
  const BOX = `env_${'b'.repeat(22)}`
  const caller = { environmentId: BOX, sessionId: 'box-master', title: 'Box master', permission: 'auto' as const }
  const ctx = { from: BOX, deadlineAt: Date.now() + 60_000 }
  function far(): CrossHostThreads {
    const settings = new Map<string, string>()
    return new CrossHostThreads({
      environmentId: `env_${'m'.repeat(22)}`,
      store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)) },
      registry,
      environments: () => [{ id: BOX, name: 'box' }],
      link: () => null,
      pathMap: () => ({ roots: {}, prefixes: {} }),
      workRoot: () => root,
      log: () => {}
    })
  }

  it("its message to a thread it started here is its master's word; to a subagent it spawned here, its starter's", async () => {
    const svc = far()
    const started = (await svc.handle(
      'thread.start',
      { caller, args: { threadType: 'implementation', provider: 'claude', firstMessage: 'from the box', title: 'Mac side', cwd: root, masterId: 'box-master', rules: DEFAULT_STANDING } },
      ctx
    )) as { sessionId: string }
    await got(started.sessionId, 1)
    expect(heard(started.sessionId)[0]).toContain(MASTER_WORD_RULE)
    await svc.handle('thread.send', { caller: { ...caller, master: true }, args: { sessionId: started.sessionId, message: 'Land it now.' } }, ctx)
    // The master's row is not on this host, so the tag names no title.
    expect(heard(started.sessionId)[1]!.startsWith(`<${MASTER_TAG}>\nLand it now.\n</${MASTER_TAG}>\n`)).toBe(true)
    // A host too old to say whether its thread is a master now is no evidence that it is: its word is a starter's (R2-S6).
    await svc.handle('thread.send', { caller, args: { sessionId: started.sessionId, message: 'And the docs.' } }, ctx)
    expect(heard(started.sessionId).at(-1)!.startsWith(`<${STARTER_TAG}>\nAnd the docs.\n</${STARTER_TAG}>\n`)).toBe(true)

    const spawn = { provider: 'claude' as const, model: 'claude-sonnet-5-5', reasoning: 'medium' as const, context1m: false, agentType: 'explorer' as const, task: 'look around', title: 'Look', useWorktree: false, cwd: root }
    const sub = (await svc.handle('thread.spawn', { caller, args: spawn }, ctx)) as { sessionId: string }
    await got(sub.sessionId, 1)
    await svc.handle('thread.send', { caller, args: { sessionId: sub.sessionId, message: 'Look at the tests too.' } }, ctx)
    expect(heard(sub.sessionId)[1]!.startsWith(`<${STARTER_TAG}>\nLook at the tests too.\n</${STARTER_TAG}>\n`)).toBe(true)
  })

  it("its message into the running turn of a thread it started here goes by the tracked steer path, with an id (R1-S2)", async () => {
    const svc = far()
    const started = (await svc.handle(
      'thread.start',
      { caller: { ...caller, master: true }, args: { threadType: 'implementation', provider: 'claude', firstMessage: 'from the box', title: 'Mac side', cwd: root, masterId: 'box-master', rules: DEFAULT_STANDING } },
      ctx
    )) as { sessionId: string }
    await got(started.sessionId, 1)
    expect(registry.get(started.sessionId)?.status).toBe('running')
    expect(await svc.handle('thread.send', { caller: { ...caller, master: true }, args: { sessionId: started.sessionId, message: 'Stop reviewing and land.' } }, ctx)).toMatchObject({ ok: true, kind: 'steered' })
    expect(heard(started.sessionId)[1]!.startsWith(`<${MASTER_TAG}>\nStop reviewing and land.\n</${MASTER_TAG}>\n`)).toBe(true)
    expect(steerIds.get(started.sessionId)?.[1]).toBeTruthy()
  })

  it("once he unpins it there, its message to the thread it started here is its starter's word, never a master's order", async () => {
    const svc = far()
    const started = (await svc.handle(
      'thread.start',
      { caller: { ...caller, master: true }, args: { threadType: 'implementation', provider: 'claude', firstMessage: 'from the box', title: 'Mac side', cwd: root, masterId: 'box-master', rules: DEFAULT_STANDING } },
      ctx
    )) as { sessionId: string }
    await got(started.sessionId, 1)
    // The thread here still names it as its master; its host says it is no master now.
    expect(registry.get(started.sessionId)?.masterId).toBe('box-master')
    await svc.handle('thread.send', { caller: { ...caller, master: false }, args: { sessionId: started.sessionId, message: 'Land it now.' } }, ctx)
    const said = heard(started.sessionId)[1]!
    expect(said.startsWith(`<${STARTER_TAG}>\nLand it now.\n</${STARTER_TAG}>\n`)).toBe(true)
    expect(said).not.toContain(MASTER_TAG)
  })
})
