/**
 * A master's standing rules through the real registry (masterRules.ts): the
 * block on every start path after the project's rules, the recipe obeyed by
 * app_start_thread and a plan's build, a sub-master inheriting, an edit
 * reaching a running child without starting a turn, and a thread on
 * another host. The proof the brief asks for is the first two `it`s of
 * "the proof".
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { AgentEvent } from '@shared/events'
import { PREAMBLE_HEADING, STANDING_HEADING, TASK_HEADING } from '@shared/preamble'
import { DEFAULT_STANDING } from '@shared/standingRules'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import type { CheckpointStore } from './checkpoint'
import type { DriverCtx } from './drivers/types'
import { appStartThread } from './apptools'
import { HEARD_PREFIX } from './masterRules'
import { orchSpawnAgent, setBatchOwnerLookup, setCrossHostAgents, setOrchestrationRegistry } from './orchestration'
import { Batches, setBatches, type RemoteBatchLike } from './batch'
import type { CrossHostAgents } from './crossHostAgents'
import { CrossHostThreads } from './remote/crossHostThreads'

const sends = new Map<string, string[]>()
const whispers = new Map<string, string[]>()
const ctxs = new Map<string, DriverCtx>()
const starts = new Map<string, number>()
/** Whether the fake harness takes a whisper into its live turn (claude does at the next tool call); `unread`: it takes
 *  a line sent until read and never hands it to the model (the turn ends with no further tool call); `failSend`: every
 *  send fails. */
const takes = { whispers: true, unread: false, failSend: false }
const unread: Array<(heard: boolean) => void> = []
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx) => {
        const id = ctx.session.id
        ctxs.set(id, ctx)
        starts.set(id, (starts.get(id) ?? 0) + 1)
        return {
          send: async (text: string) => {
            if (takes.failSend) throw new Error('refused')
            sends.set(id, [...(sends.get(id) ?? []), text])
            ctx.emit({ type: 'status', status: 'running' })
          },
          whisper: async (text: string, opts?: { untilRead?: boolean }) => {
            if (!takes.whispers) return false
            whispers.set(id, [...(whispers.get(id) ?? []), text])
            if (opts?.untilRead && takes.unread) return new Promise<boolean>((resolve) => unread.push(resolve))
            return true
          },
          interrupt: () => {},
          dispose: async () => {}
        }
      }
    }
  }
}))

const OPUS = { model: 'claude-opus-5-5', reasoning: 'high', context1m: true } as const
const FABLE = { model: 'claude-fable-5-2', reasoning: 'high', context1m: true } as const

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
const projectId = 'proj1'

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-master-rules-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  registry.checkpoints = { ensure: async () => {} } as unknown as CheckpointStore
  store.insertWorkspace({ id: 'w', name: 'W', path: root, git: true, createdAt: 1 })
  store.setWorkspacePreamble('w', '- Never touch prod.', true)
  store.insertProject({ id: projectId, workspaceId: 'w', name: 'Rail', mode: 'local', branch: null, cwd: root, archived: false, createdAt: 1 })
  setOrchestrationRegistry(registry)
  sends.clear()
  whispers.clear()
  ctxs.clear()
  starts.clear()
  takes.whispers = true
  takes.unread = false
  takes.failSend = false
  unread.length = 0
})
afterEach(async () => {
  await registry.close()
  db.close()
  await rm(root, { recursive: true, force: true })
})

const firstUser = (id: string): (AgentEvent & { type: 'user-text' }) | undefined =>
  registry.eventsAfter(id, 0).map((r) => r.event).find((e): e is AgentEvent & { type: 'user-text' } => e.type === 'user-text')
const harnessText = (id: string, n = 0): string => sends.get(id)?.[n] ?? ''
/** Its harness has its brief: a start answers before that. A codex one is not mocked here, one held in line has none. */
const briefed = (id: string): Promise<void> => vi.waitFor(() => {
  const meta = registry.get(id)
  if (meta?.status === 'starting' && meta.provider === 'claude' && !sends.has(id)) throw new Error('not briefed yet')
})
const settle = (id: string): void => ctxs.get(id)!.emit({ type: 'status', status: 'idle' })

/** A master with its first turn behind it. */
async function master(title = 'Master'): Promise<string> {
  const m = await registry.create({ projectId, provider: 'claude', title, master: true })
  await registry.send(m.id, 'run the batch')
  settle(m.id)
  return m.id
}

async function start(callerId: string, args: Partial<Parameters<typeof appStartThread>[2]> = {}): Promise<{ threadId: string; recipe?: string }> {
  const result = await appStartThread(registry, registry.get(callerId)!, { threadType: 'implementation', provider: 'claude', firstMessage: 'build it', title: 'Child', ...args })
  if (typeof result === 'string') throw new Error(result)
  await briefed(result.threadId)
  return result
}

describe('the proof', () => {
  it('a child started with no model named runs on the recipe row for its role, and its first message carries the rules after the project\'s', async () => {
    const m = await master()
    registry.patchStanding(m, { recipe: { planner: FABLE, implementer: OPUS }, lines: ['Skip Muse in council.'] })
    const child = await start(m)
    const meta = registry.get(child.threadId)!
    expect(meta).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', context1m: true, masterId: m })
    expect(child.recipe).toBe('implementer: claude-opus-5-5 high 1M')
    // The stamp the transcript folds and the text the harness read agree: project rules, then the master's, then the task.
    const stamp = firstUser(child.threadId)!.preamble!
    expect(stamp.text.startsWith('- Never touch prod.\n\n## The master\'s rules\n\n')).toBe(true)
    const seen = harnessText(child.threadId)
    expect(seen).toContain(`${PREAMBLE_HEADING}\n\n${stamp.text}\n\n${TASK_HEADING}\n\nbuild it`)
    expect(seen).toContain("- Models for a thread or subagent you start, where your tools offer the row's model: planner claude-fable-5-2 high 1M; implementer claude-opus-5-5 high 1M.")
    expect(seen).toContain('- Reviews (/council, /sol-loop), when your brief asks for one: pass when each reviewer it has reaches its score, Opus 9 and Sol 8; stop after 2 rounds')
    expect(seen).toContain('- Skip Muse in council.')
    // A planner takes its own row.
    const plan = await start(m, { threadType: 'planning', title: 'Plan' })
    expect(registry.get(plan.threadId)).toMatchObject({ model: 'claude-fable-5-2', reasoning: 'high', context1m: true })
  })

  it('a rule changed mid-batch reaches a running child in its turn and an idle one ahead of its next message, and starts no turn', async () => {
    const m = await master()
    const running = (await start(m, { title: 'Running' })).threadId
    const idle = (await start(m, { title: 'Idle' })).threadId
    settle(idle)
    const before = { running: sends.get(running)!.length, idle: sends.get(idle)!.length, boots: starts.get(idle) }
    registry.patchStanding(m, { review: { rounds: 3 }, tests: 'suite' })
    await Promise.resolve()
    // The running child hears it inside its turn.
    expect(whispers.get(running)).toHaveLength(1)
    expect(whispers.get(running)![0]).toContain("The master's standing rules changed. From here on:")
    expect(whispers.get(running)![0]).toContain('stop after 3 rounds')
    expect(whispers.get(running)![0]).toContain('- Tests: run the whole suite before you land.')
    // Nothing was sent to either harness: no turn started for it.
    expect(sends.get(running)!.length).toBe(before.running)
    expect(sends.get(idle)!.length).toBe(before.idle)
    expect(starts.get(idle)).toBe(before.boots)
    expect(registry.get(idle)!.status).toBe('idle')
    expect(whispers.get(idle)).toBeUndefined()
    // The idle child hears it once, ahead of its next message.
    await registry.send(idle, 'carry on')
    const next = harnessText(idle, before.idle)
    expect(next.startsWith("<master-rules>\nThe master's standing rules changed.")).toBe(true)
    expect(next.endsWith('carry on')).toBe(true)
    settle(idle)
    await registry.send(idle, 'and again')
    expect(harnessText(idle, before.idle + 1)).toBe('and again')
  })
})

describe('the recipe is obeyed, never enforced', () => {
  it('a call that names another model starts as called and the answer says so', async () => {
    const m = await master()
    registry.patchStanding(m, { recipe: { implementer: OPUS } })
    const child = await start(m, { model: 'claude-fable-5-2', reasoning: 'max' })
    expect(registry.get(child.threadId)).toMatchObject({ model: 'claude-fable-5-2', reasoning: 'max' })
    expect(child.recipe).toBe("started as called on claude-fable-5-2; the master's recipe for implementer is claude-opus-5-5 high 1M")
  })

  it("a call that names the row's model takes the effort and the window it left out", async () => {
    const m = await master()
    registry.patchStanding(m, { recipe: { implementer: OPUS } })
    const child = await start(m, { model: 'claude-opus-5-5' })
    expect(registry.get(child.threadId)).toMatchObject({ model: 'claude-opus-5-5', reasoning: 'high', context1m: true })
  })

  it('a role named on the call reads that row; a chat has none', async () => {
    const m = await master()
    registry.patchStanding(m, { recipe: { implementer: OPUS, prototype: FABLE } })
    const proto = await start(m, { threadType: 'chat', role: 'prototype' })
    expect(registry.get(proto.threadId)).toMatchObject({ model: 'claude-fable-5-2' })
    const chat = await start(m, { threadType: 'chat' })
    expect(chat.recipe).toBeUndefined()
  })

  it('a row for another provider routes there', async () => {
    const m = await master()
    registry.patchStanding(m, { recipe: { research: { model: 'gpt-6.2-sol', reasoning: 'high' } } })
    const fill = await appStartThread(registry, registry.get(m)!, { threadType: 'research', provider: 'claude', firstMessage: 'look', title: 'Look' }).catch((e: unknown) => String(e))
    // The codex harness is not mocked here: what matters is where the start was routed.
    const made = registry.list().find((s) => s.title === 'Look')
    expect(made ?? fill).toMatchObject({ provider: 'codex', model: 'gpt-6.2-sol', reasoning: 'high' })
  })

  it('a row this host does not serve fills nothing and the answer says so', async () => {
    const m = await master()
    store.updateSession(m, { threadRules: { standing: { recipe: { implementer: { model: 'no-such-model', reasoning: 'high' } } } } })
    const child = await start(m)
    expect(child.recipe).toBe("the master's recipe for implementer is no-such-model high, which this host does not serve; started as called")
    expect(registry.get(child.threadId)!.model).not.toBe('no-such-model')
  })

  it('the recipe never turns a start into a refusal: a row that cannot take what the call names is passed over', async () => {
    const m = await master()
    registry.patchStanding(m, { recipe: { implementer: { model: 'gpt-6.2-sol', reasoning: 'high' } } })
    // The 1M window is Claude's alone; without the recipe this call starts on Claude's default.
    const child = await start(m, { context1m: true })
    expect(registry.get(child.threadId)).toMatchObject({ provider: 'claude', context1m: true })
    expect(child.recipe).toBe("the master's recipe for implementer is gpt-6.2-sol high, which does not take the 1M window this call names; started as called")
  })

  it('a thread outside every batch is started as before', async () => {
    const plain = await registry.create({ projectId, provider: 'claude', title: 'Plain' })
    const child = await start(plain.id)
    expect(child.recipe).toBeUndefined()
    expect(firstUser(child.threadId)!.preamble!.text).toBe('- Never touch prod.')
    expect(harnessText(child.threadId)).not.toContain(STANDING_HEADING)
  })

  it("a batch plan's build runs on the implementer row", async () => {
    const m = await master()
    registry.patchStanding(m, { recipe: { planner: FABLE, implementer: OPUS } })
    const plan = (await start(m, { threadType: 'planning', title: 'Plan the rail' })).threadId
    expect(registry.get(plan)!.model).toBe('claude-fable-5-2')
    await mkdir(dirname(registry.get(plan)!.planPath!), { recursive: true })
    await writeFile(registry.get(plan)!.planPath!, '# Plan: the rail\n\nDo it.\n')
    settle(plan)
    const build = await registry.implementPlan(plan)
    expect(build).toMatchObject({ threadType: 'implementation', model: 'claude-opus-5-5', reasoning: 'high', context1m: true, masterId: m })
    expect(harnessText(build.id)).toContain(STANDING_HEADING)
  })
})

describe('every start path carries the rules', () => {
  it('with nothing set a batch thread still reads the defaults', async () => {
    const m = await master()
    const child = await start(m)
    const seen = harnessText(child.threadId)
    expect(seen).toContain(STANDING_HEADING)
    expect(seen).toContain('- Tests: run the ones you wrote or touched, not the whole suite.')
    expect(seen).toContain('- Questions: ask the person no questions; make the choice you would have asked about and record it with note_decision.')
    expect(seen).not.toContain('Models for a thread')
  })

  it('the board\'s add (session.create with the master\'s id, then a send) and a thread a batch thread starts', async () => {
    const m = await master()
    registry.patchStanding(m, { lines: ['Use Kobra.'] })
    const added = await registry.create({ projectId, provider: 'claude', title: 'Added', masterId: m })
    await registry.send(added.id, 'from the board')
    expect(harnessText(added.id)).toContain('- Use Kobra.')
    const grand = await start(added.id, { title: 'Grandchild' })
    expect(registry.get(grand.threadId)!.masterId).toBe(m)
    expect(harnessText(grand.threadId)).toContain('- Use Kobra.')
  })

  it('a subagent of a batch thread and of the master itself; the spawner\'s opt-out of the project rules keeps them', async () => {
    const m = await master()
    registry.patchStanding(m, { lines: ['Use Kobra.'] })
    const child = (await start(m)).threadId
    store.updateSession(child, { permission: 'auto' })
    const sub = JSON.parse(await orchSpawnAgent(registry.get(child)!, { task: 'Look around', useWorktree: false, model: 'claude-sonnet-5-5' })) as { agentId: string }
    await briefed(sub.agentId)
    expect(harnessText(sub.agentId)).toContain('- Use Kobra.')
    // The spawner's opt-out is of the project's rules: the master's still ride, under their own heading.
    const bare = JSON.parse(await orchSpawnAgent(registry.get(child)!, { task: 'Bare errand', useWorktree: false, model: 'claude-sonnet-5-5', preamble: false })) as { agentId: string }
    await briefed(bare.agentId)
    expect(harnessText(bare.agentId)).not.toContain('Never touch prod.')
    expect(harnessText(bare.agentId)).toContain('- Use Kobra.')
    // A child of that bare subagent follows it: no project rules for a parent that opened without them.
    store.updateSession(bare.agentId, { permission: 'auto' })
    const under = JSON.parse(await orchSpawnAgent(registry.get(bare.agentId)!, { task: 'Under the bare one', useWorktree: false, model: 'claude-sonnet-5-5' })) as { agentId: string }
    await briefed(under.agentId)
    expect(harnessText(under.agentId)).not.toContain('Never touch prod.')
    expect(harnessText(under.agentId)).toContain('- Use Kobra.')
    store.updateSession(m, { permission: 'auto' })
    const own = JSON.parse(await orchSpawnAgent(registry.get(m)!, { task: 'Check a thing', useWorktree: false, model: 'claude-sonnet-5-5' })) as { agentId: string }
    await briefed(own.agentId)
    expect(harnessText(own.agentId)).toContain('- Use Kobra.')
  })

  it('a project with no rules of its own: the master\'s stand alone under their own heading', async () => {
    store.setWorkspacePreamble('w', null, false)
    const m = await master()
    const child = await start(m)
    const seen = harnessText(child.threadId)
    expect(seen).not.toContain(PREAMBLE_HEADING)
    expect(seen).toContain(`${STANDING_HEADING}\n\nYour batch's master thread holds these`)
    expect(seen.endsWith(`${TASK_HEADING}\n\nbuild it`)).toBe(true)
    expect(firstUser(child.threadId)!.preamble!.text.startsWith(STANDING_HEADING)).toBe(true)
  })

  it('the master itself reads no block: the rules are its own to keep', async () => {
    const m = await master()
    expect(harnessText(m)).not.toContain(STANDING_HEADING)
  })
})

describe('a sub-master', () => {
  it('inherits its master\'s rules for its own threads, and what it sets wins', async () => {
    const m = await master()
    registry.patchStanding(m, { recipe: { implementer: OPUS }, tests: 'suite', lines: ['Use Kobra.'] })
    const sub = (await start(m, { threadType: 'chat', master: true, title: 'Sub-master' })).threadId
    expect(registry.get(sub)).toMatchObject({ isMaster: true, masterId: m })
    // As a thread of the top batch it read the top master's rules.
    expect(harnessText(sub)).toContain('- Tests: run the whole suite before you land.')
    const a = await start(sub, { title: 'Under the sub' })
    expect(registry.get(a.threadId)).toMatchObject({ model: 'claude-opus-5-5', masterId: sub })
    expect(harnessText(a.threadId)).toContain('- Use Kobra.')
    registry.patchStanding(sub, { recipe: { implementer: FABLE }, tests: 'touched' })
    const b = await start(sub, { title: 'After the override' })
    expect(registry.get(b.threadId)!.model).toBe('claude-fable-5-2')
    expect(harnessText(b.threadId)).toContain('- Tests: run the ones you wrote or touched')
    expect(harnessText(b.threadId)).toContain('- Use Kobra.')
  })

  it('an edit on the top master reaches the sub-master\'s threads', async () => {
    const m = await master()
    const sub = (await start(m, { threadType: 'chat', master: true, title: 'Sub-master' })).threadId
    const leaf = (await start(sub, { title: 'Leaf' })).threadId
    settle(leaf)
    registry.patchStanding(m, { ask: 'interview' })
    await registry.send(leaf, 'next')
    expect(harnessText(leaf, 1)).toContain('- Questions: ask the person when a choice is theirs to make.')
  })
})

describe('an edit', () => {
  it('the dialog\'s save keeps the master\'s harness up and tells the master how the rules read', async () => {
    const m = await master()
    const boots = starts.get(m)
    await registry.setThreadRules(m, { standing: { tests: 'suite', lines: ['Skip Muse.'] } })
    expect(registry.get(m)!.threadRules).toEqual({ standing: { tests: 'suite', lines: ['Skip Muse.'] } })
    await registry.send(m, 'status?')
    expect(starts.get(m)).toBe(boots)
    const next = harnessText(m, 1)
    expect(next).toContain("The person changed your batch's standing rules.")
    expect(next).toContain('the whole suite')
    expect(next).toContain('"Skip Muse."')
  })

  it('a save of the tune alone keeps the standing rules; an empty standing clears them', async () => {
    const m = await master()
    await registry.setThreadRules(m, { standing: { tests: 'suite' } })
    // The options dialog, or a client from before the standing rules, writes the tune alone.
    await registry.setThreadRules(m, { instructions: 'Be terse.' })
    expect(registry.get(m)!.threadRules).toEqual({ instructions: 'Be terse.', standing: { tests: 'suite' } })
    await registry.setThreadRules(m, null)
    expect(registry.get(m)!.threadRules).toEqual({ standing: { tests: 'suite' } })
    await registry.setThreadRules(m, { standing: {} })
    expect(registry.get(m)!.threadRules).toBeNull()
  })

  it('a change to an orchestration thread\'s instructions still boots its harness again', async () => {
    const o = await registry.create({ projectId, provider: 'claude', title: 'Orch', threadType: 'orchestration' })
    await registry.send(o.id, 'go')
    settle(o.id)
    await registry.setThreadRules(o.id, { instructions: 'Be terse.' })
    await registry.send(o.id, 'more')
    expect(starts.get(o.id)).toBe(2)
  })

  it('a whisper the harness did not take stays owed on disk and rides ahead of the next message, once', async () => {
    const m = await master()
    const child = (await start(m)).threadId
    takes.whispers = false
    registry.patchStanding(m, { tests: 'suite' })
    registry.patchStanding(m, { ask: 'interview' })
    await new Promise((r) => setTimeout(r, 0))
    // Nothing held in memory: the row is what survives a restart, and two edits are one block.
    expect(registry.heldNotices(child)).toHaveLength(0)
    expect(store.getSetting(`${HEARD_PREFIX}${child}`)).not.toBeNull()
    settle(child)
    await registry.send(child, 'next')
    const next = harnessText(child, 1)
    expect(next.match(/<master-rules>/g)).toHaveLength(1)
    expect(next).toContain('- Tests: run the whole suite before you land.')
    expect(next).toContain('- Questions: ask the person when a choice is theirs to make.')
    expect(store.getSetting(`${HEARD_PREFIX}${child}`)).toBeNull()
  })

  it('a whisper the harness took but the model never read stays owed across a restart, and the next message carries it', async () => {
    const m = await master()
    const child = (await start(m)).threadId
    takes.unread = true
    registry.patchStanding(m, { tests: 'suite' })
    await new Promise((r) => setTimeout(r, 0))
    expect(whispers.get(child)).toHaveLength(1)
    // The turn ends with no further tool call: the line comes back unread, and nothing of it is held in memory.
    for (const read of unread.splice(0)) read(false)
    settle(child)
    await new Promise((r) => setTimeout(r, 0))
    expect(registry.heldNotices(child)).toHaveLength(0)
    expect(store.getSetting(`${HEARD_PREFIX}${child}`)).not.toBeNull()
    // The host restarts: a new registry on the same store.
    await registry.close()
    registry = new SessionRegistry(store)
    registry.checkpoints = { ensure: async () => {} } as unknown as CheckpointStore
    setOrchestrationRegistry(registry)
    await registry.send(child, 'next')
    const next = sends.get(child)!.at(-1)!
    expect(next.match(/<master-rules>/g)).toHaveLength(1)
    expect(next).toContain('- Tests: run the whole suite before you land.')
    expect(store.getSetting(`${HEARD_PREFIX}${child}`)).toBeNull()
  })

  it('a send that fails keeps the change owed, and the next one carries it', async () => {
    const m = await master()
    const child = (await start(m)).threadId
    settle(child)
    registry.patchStanding(m, { tests: 'suite' })
    takes.failSend = true
    const sent = sends.get(child)!.length
    await registry.send(child, 'next').catch(() => {})
    await new Promise((r) => setTimeout(r, 0))
    expect(sends.get(child)).toHaveLength(sent)
    expect(store.getSetting(`${HEARD_PREFIX}${child}`)).not.toBeNull()
    takes.failSend = false
    await registry.send(child, 'again')
    expect(sends.get(child)!.at(-1)).toContain('- Tests: run the whole suite before you land.')
    expect(store.getSetting(`${HEARD_PREFIX}${child}`)).toBeNull()
  })

  it("a kickoff that waited in the queue reads the change after the block it was stamped with, never ahead of it", async () => {
    const m = await master()
    registry.patchStanding(m, { tests: 'suite' })
    const first = (await start(m, { title: 'First' })).threadId
    const second = await start(m, { title: 'Second', after: first })
    expect(registry.get(second.threadId)!.status).toBe('queued')
    registry.patchStanding(m, { tests: 'touched' })
    settle(first)
    for (let i = 0; i < 40 && !sends.get(second.threadId); i++) await new Promise((r) => setTimeout(r, 25))
    const seen = harnessText(second.threadId)
    const stamped = seen.indexOf('- Tests: run the whole suite before you land.')
    const changed = seen.indexOf("<master-rules>\nThe master's standing rules changed.")
    expect(stamped).toBeGreaterThan(-1)
    expect(changed).toBeGreaterThan(stamped)
    expect(seen.indexOf(TASK_HEADING)).toBeGreaterThan(changed)
    expect(seen.slice(changed)).toContain('- Tests: run the ones you wrote or touched, not the whole suite.')
    expect(seen.match(/<master-rules>/g)).toHaveLength(1)
  })

  it('edits that cancel out before the thread runs again tell it nothing, and leave no row', async () => {
    const m = await master()
    const child = (await start(m)).threadId
    settle(child)
    registry.patchStanding(m, { tests: 'suite' })
    expect(store.getSetting(`${HEARD_PREFIX}${child}`)).not.toBeNull()
    registry.patchStanding(m, { tests: null })
    await registry.send(child, 'next')
    expect(harnessText(child, 1)).toBe('next')
    expect(store.getSetting(`${HEARD_PREFIX}${child}`)).toBeNull()
  })

  it('a thread adopted into the batch hears the rules whole at its next turn', async () => {
    const m = await master()
    registry.patchStanding(m, { lines: ['Use Kobra.'] })
    const loose = await registry.create({ projectId, provider: 'claude', title: 'Loose' })
    await registry.send(loose.id, 'started alone')
    settle(loose.id)
    registry.setBatchMembership(loose.id, m)
    await registry.send(loose.id, 'next')
    const next = harnessText(loose.id, 1)
    expect(next).toContain("You are in a master thread's batch.")
    expect(next).toContain('- Use Kobra.')
  })
})

describe('a master on another host', () => {
  afterEach(() => setCrossHostAgents(null))
  /** The master's host takes in a thread the board adds here (thread.join). */
  const joining = (): void => setCrossHostAgents({ joinMaster: async () => ({ joined: true }) } as unknown as CrossHostAgents)
  const BOX = `env_${'b'.repeat(22)}`
  const caller = { environmentId: BOX, sessionId: 'box-master', title: 'Box master', permission: 'auto' as const }
  const ctx = { from: BOX, deadlineAt: Date.now() + 60_000 }
  /** `shared`: the registry's own store, as in the app (who owns a thread here is read by both). */
  function far(opts: { shared?: boolean } = {}): CrossHostThreads {
    const settings = new Map<string, string>()
    return new CrossHostThreads({
      environmentId: `env_${'m'.repeat(22)}`,
      store: opts.shared ? store : { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => (v === null ? settings.delete(k) : settings.set(k, v)) },
      registry,
      environments: () => [{ id: BOX, name: 'box' }],
      link: () => null,
      pathMap: () => ({ roots: {}, prefixes: {} }),
      workRoot: () => root,
      log: () => {}
    })
  }

  it('thread.start carries the rules into the first message here, and thread.rules carries an edit', async () => {
    const svc = far()
    // As index.ts wires it: who owns a thread here for its batch is the far host that started it.
    setBatchOwnerLookup((id) => svc.ownerOf(id))
    onTestFinished(() => setBatchOwnerLookup(null))
    const rules = { ...DEFAULT_STANDING, recipe: { implementer: OPUS }, lines: ['Use Kobra.'] }
    const started = (await svc.handle(
      'thread.start',
      { caller, args: { threadType: 'implementation', provider: 'claude', firstMessage: 'from the box', title: 'Mac side', cwd: root, masterId: 'box-master', rules } },
      ctx
    )) as { sessionId: string }
    await briefed(started.sessionId)
    const seen = harnessText(started.sessionId)
    expect(seen).toContain(STANDING_HEADING)
    expect(seen).toContain('- Use Kobra.')
    // What that thread starts here stays in the batch and reads the same rules, and the recipe fills.
    const grand = await start(started.sessionId, { title: 'Its build' })
    expect(registry.get(grand.threadId)).toMatchObject({ model: 'claude-opus-5-5', masterId: 'box-master' })
    settle(started.sessionId)
    const answer = await svc.handle('thread.rules', { caller, args: { masterId: 'box-master', rules: { ...rules, tests: 'suite' } } }, ctx)
    expect(answer).toEqual({ ok: true, threads: 1 })
    await registry.send(started.sessionId, 'next')
    expect(harnessText(started.sessionId, 1)).toContain('- Tests: run the whole suite before you land.')
  })

  it('a subagent spawned here by a thread on that host reads the rules sent with it', async () => {
    const svc = far()
    const rules = { ...DEFAULT_STANDING, lines: ['Use Kobra.'] }
    const spawn = { provider: 'claude' as const, model: 'claude-sonnet-5-5', reasoning: 'medium' as const, context1m: false, agentType: 'explorer' as const, task: 'look around', title: 'Look', useWorktree: false, cwd: root }
    const child = (await svc.handle('thread.spawn', { caller, args: { ...spawn, rules } }, ctx)) as { sessionId: string }
    await briefed(child.sessionId)
    expect(harnessText(child.sessionId)).toContain(STANDING_HEADING)
    expect(harnessText(child.sessionId)).toContain('- Use Kobra.')
    const plain = (await svc.handle('thread.spawn', { caller, args: spawn }, ctx)) as { sessionId: string }
    await briefed(plain.sessionId)
    expect(harnessText(plain.sessionId)).not.toContain(STANDING_HEADING)
  })

  it("the board's add on a host that does not hold the master asks the master's host to take it in before its first message; a thread that host started is not asked again", async () => {
    const asked: { id: string; masterId: string }[] = []
    setCrossHostAgents({ joinMaster: async (session: { id: string }, masterId: string) => (asked.push({ id: session.id, masterId }), { joined: true }) } as unknown as CrossHostAgents)
    try {
      const added = await registry.create({ projectId, provider: 'claude', title: 'Added from the board', masterId: 'box-master', masterRules: DEFAULT_STANDING })
      expect(asked).toEqual([{ id: added.id, masterId: 'box-master' }])
      // The master's host adopts it back (thread.adopt): it is that host's now, and that host's edit reaches it.
      const svc = far()
      await svc.handle('thread.adopt', { caller, args: { sessionId: added.id, masterId: 'box-master', rules: DEFAULT_STANDING } }, ctx)
      await registry.send(added.id, 'from the board')
      settle(added.id)
      expect(await svc.handle('thread.rules', { caller, args: { masterId: 'box-master', rules: { ...DEFAULT_STANDING, tests: 'suite' } } }, ctx)).toEqual({ ok: true, threads: 1 })
      await registry.send(added.id, 'next')
      expect(harnessText(added.id, 1)).toContain('- Tests: run the whole suite before you land.')
      // A thread that host started here carries no window's rules: it is that host's already, and nothing is asked.
      await svc.handle('thread.start', { caller, args: { threadType: 'chat', provider: 'claude', firstMessage: 'go', title: 'Started', cwd: root, masterId: 'box-master' } }, ctx)
      expect(asked).toHaveLength(1)
    } finally {
      setCrossHostAgents(null)
    }
  })

  it("a far add the master's host does not take in (refused, older, out of reach) is refused and leaves nothing; added again once it can, it starts", async () => {
    let takes = false
    setCrossHostAgents({ joinMaster: async () => ({ joined: takes }) } as unknown as CrossHostAgents)
    try {
      const before = registry.list().length
      await expect(registry.create({ projectId, provider: 'claude', title: 'Added from the board', masterId: 'box-master', masterRules: DEFAULT_STANDING })).rejects.toThrow(
        "the master's host did not take this thread into its batch"
      )
      expect(registry.list()).toHaveLength(before)
      expect(starts.size).toBe(0)
      takes = true
      const again = await registry.create({ projectId, provider: 'claude', title: 'Added from the board', masterId: 'box-master', masterRules: DEFAULT_STANDING })
      await registry.send(again.id, 'from the board')
      expect(harnessText(again.id)).toContain('from the board')
    } finally {
      setCrossHostAgents(null)
    }
  })

  it("thread.rules turning the ask to never answers a card already waiting here, by the master's host's word at that moment", async () => {
    let says: 'never' | 'interview' | null = 'interview'
    const asked: unknown[] = []
    setCrossHostAgents({ hostsOnline: () => [], askRule: async (_owner: string, _via: string, args: unknown) => (asked.push(args), { ask: says }) } as unknown as CrossHostAgents)
    const svc = far({ shared: true })
    const rules = { ...DEFAULT_STANDING, ask: 'interview' as const }
    const started = (await svc.handle('thread.start', { caller, args: { threadType: 'implementation', provider: 'claude', firstMessage: 'build', title: 'Mac side', cwd: root, masterId: 'box-master', rules } }, ctx)) as { sessionId: string }
    await briefed(started.sessionId)
    const id = started.sessionId
    // It asks under interview: the master's host says so, and the card is his.
    ctxs.get(id)!.emit({ type: 'question-request', requestId: 'q1', questions: [{ question: 'Tabs or spaces?', options: [{ label: 'Tabs' }, { label: 'Spaces (Recommended)' }] }] } as AgentEvent)
    ctxs.get(id)!.emit({ type: 'status', status: 'waiting' })
    await new Promise((r) => setTimeout(r, 0))
    expect(asked).toEqual([{ masterId: 'box-master' }])
    const resolvedRows = () => registry.eventsAfter(id, 0).map((r) => r.event).filter((e) => e.type === 'question-resolved')
    expect(resolvedRows()).toEqual([])
    // He sets never on the box: thread.rules lands here, and the box's word now answers the waiting card.
    says = 'never'
    await svc.handle('thread.rules', { caller, args: { masterId: 'box-master', rules: { ...rules, ask: 'never' } } }, ctx)
    await vi.waitFor(() => expect(resolvedRows()).toEqual([expect.objectContaining({ requestId: 'q1', answers: [['Spaces (Recommended)']] })]))
    expect(asked).toHaveLength(2)
  })

  it('thread.askRule: the master\'s host answers from its rows as they stand, so an unpin or a rule he changed is read at the question', async () => {
    const svc = far()
    const m = await master()
    const inBatch = (await start(m)).threadId
    const rule = (args: { masterId?: string; parentId?: string }) => svc.handle('thread.askRule', { caller, args }, ctx)
    expect(await rule({ masterId: m })).toEqual({ ask: 'never' })
    // A subagent that thread spawned on the caller's host obeys the same master.
    expect(await rule({ parentId: inBatch })).toEqual({ ask: 'never' })
    registry.patchStanding(m, { ask: 'interview' })
    expect(await rule({ masterId: m })).toEqual({ ask: 'interview' })
    registry.patchStanding(m, { ask: 'never' })
    registry.setMaster(m, false)
    expect(await rule({ masterId: m })).toEqual({ ask: null })
    expect(await rule({ masterId: 'not-here' })).toEqual({ ask: null })
    // A thread here whose master is on another host: the reply names that master and the host that owns the thread.
    const back = (await svc.handle('thread.start', { caller, args: { threadType: 'chat', provider: 'claude', firstMessage: 'go', title: 'Far root', cwd: root, masterId: 'box-master' } }, ctx)) as { sessionId: string }
    expect(await rule({ parentId: back.sessionId })).toEqual({ ask: null, further: { masterId: 'box-master', host: BOX } })
  })

  it("a far add the master's host refuses for a reason of its own says that reason, never 'out of reach'", async () => {
    setCrossHostAgents({ joinMaster: async () => ({ joined: false, why: 'a Work master takes no thread from another host into its batch' }) } as unknown as CrossHostAgents)
    try {
      await expect(registry.create({ projectId, provider: 'claude', title: 'Added', masterId: 'box-master', masterRules: DEFAULT_STANDING })).rejects.toThrow(
        "the master's host did not take this thread into its batch (a Work master takes no thread from another host into its batch); nothing was started"
      )
    } finally {
      setCrossHostAgents(null)
    }
  })

  it('thread.join: the host that holds the master takes the caller\'s thread in as batch.adopt does; any other host says no', async () => {
    const m = await master()
    const adopted: string[][] = []
    const remote = {
      children: () => [],
      refresh: async () => ({ children: [], unreachable: [] }),
      act: async () => ({ succeeded: [], failed: [] }),
      adopt: async (_master: unknown, ids: readonly string[]) => (adopted.push([...ids]), { adopted: [...ids], refused: [] })
    } as unknown as RemoteBatchLike
    const engine = new Batches({ registry, store, remote })
    setBatches(engine)
    try {
      const svc = far()
      const asker = { ...caller, sessionId: 'box-thread' }
      expect(await svc.handle('thread.join', { caller: asker, args: { sessionId: 'box-thread', masterId: m } }, ctx)).toEqual({ joined: true })
      expect(adopted).toEqual([[`${BOX}:box-thread`]])
      expect(await svc.handle('thread.join', { caller: asker, args: { sessionId: 'box-thread', masterId: 'not-here' } }, ctx)).toEqual({ joined: false })
      // A host asks only for its own thread.
      await expect(svc.handle('thread.join', { caller: asker, args: { sessionId: 'someone-else', masterId: m } }, ctx)).rejects.toThrow()
    } finally {
      setBatches(null)
      engine.dispose()
    }
  })

  it("the board's add on a host that does not hold the master: the rules the window sends with the create ride the first message", async () => {
    joining()
    const rules = { ...DEFAULT_STANDING, recipe: { implementer: OPUS }, lines: ['Use Kobra.'] }
    const added = await registry.create({ projectId, provider: 'claude', title: 'Added from the board', masterId: 'master-on-the-box', masterRules: rules })
    await registry.send(added.id, 'from the board')
    expect(harnessText(added.id)).toContain('- Use Kobra.')
    // Never for a master this host holds: its own row is the truth.
    const m = await master()
    const local = await registry.create({ projectId, provider: 'claude', title: 'Local', masterId: m, masterRules: rules })
    await registry.send(local.id, 'go')
    expect(harnessText(local.id)).not.toContain('- Use Kobra.')
  })

  it("a window's word never replaces what the master's own host sent, and a create that is refused leaves nothing", async () => {
    joining()
    const svc = far()
    const hosts = { ...DEFAULT_STANDING, lines: ['From the box.'] }
    const started = (await svc.handle('thread.start', { caller, args: { threadType: 'chat', provider: 'claude', firstMessage: 'go', title: 'Mac side', cwd: root, masterId: 'box-master', rules: hosts } }, ctx)) as { sessionId: string }
    await briefed(started.sessionId)
    settle(started.sessionId)
    const windows = { ...DEFAULT_STANDING, lines: ['From a window.'] }
    const added = await registry.create({ projectId, provider: 'claude', title: 'Added', masterId: 'box-master', masterRules: windows })
    await registry.send(added.id, 'go')
    expect(harnessText(added.id)).toContain('- From the box.')
    expect(harnessText(added.id)).not.toContain('From a window.')
    // The thread already there heard nothing of it.
    await registry.send(started.sessionId, 'next')
    expect(harnessText(started.sessionId, 1)).toBe('next')
    await expect(registry.create({ projectId, provider: 'claude', master: true, parentId: added.id, masterId: 'another-master', masterRules: windows })).rejects.toThrow()
    expect(store.getSetting('masterRules:another-master')).toBeNull()
    expect(store.getSetting('masterRules.window:another-master')).toBeNull()
  })

  it("a later add carries the master's rules as they stand then: a window's newer word replaces its older one", async () => {
    joining()
    const first = await registry.create({ projectId, provider: 'claude', title: 'First add', masterId: 'far-master', masterRules: { ...DEFAULT_STANDING, lines: ['Use Kobra.'] } })
    await registry.send(first.id, 'go')
    settle(first.id)
    // The master's rules moved on its own host; the next add reads them there.
    const second = await registry.create({ projectId, provider: 'claude', title: 'Second add', masterId: 'far-master', masterRules: { ...DEFAULT_STANDING, lines: ['Use HeroUI.'] } })
    await registry.send(second.id, 'go')
    expect(harnessText(second.id)).toContain('- Use HeroUI.')
    expect(harnessText(second.id)).not.toContain('Use Kobra.')
    // And the first add hears the change at its next turn.
    await registry.send(first.id, 'next')
    expect(harnessText(first.id, 1)).toContain('- No longer a rule: "Use Kobra."')
  })

  it('thread.rules from a host that owns no thread of that batch here changes nothing', async () => {
    const svc = far()
    const m = await master()
    const child = (await start(m)).threadId
    settle(child)
    const answer = await svc.handle('thread.rules', { caller, args: { masterId: m, rules: { ...DEFAULT_STANDING, tests: 'suite' } } }, ctx)
    expect(answer).toEqual({ ok: true, threads: 0 })
    expect(registry.masterRules.effectiveOf(m).tests).toBe('touched')
  })
})

