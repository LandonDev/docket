/**
 * spawn_agent, app_start_thread and send_to_agent answer once the caller has what it needs (docs/agents/master-threads.md
 * "What a start and a send wait for"): the id, the folder, and any refusal. The harness boots and takes the words behind
 * the answer. These hold the three promises that go with it: words arrive in the order they were sent, a failure after
 * the answer reaches the caller, and every refusal is still the answer itself.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_RULES } from '@shared/rules'
import type { SessionMeta } from '@shared/events'
import { appStartThread } from './apptools'
import { openDb, Store } from './db'
import type { DriverCtx, DriverHandle } from './drivers/types'
import { cancelMirrors } from './mirror'
import { orchSendToAgent, orchSpawnAgent, setOrchestrationRegistry } from './orchestration'
import { SessionRegistry } from './sessions'
import { markWorktree, worktreeFilling } from './worktreeFill'

const boot = { gate: null as Promise<void> | null, fail: null as string | null, refuseSend: null as string | null }
const heard = new Map<string, string[]>()
const ctxs = new Map<string, DriverCtx>()
/** What each harness found in its folder as it started. */
const files = new Map<string, number>()
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: DriverCtx): Promise<DriverHandle> => {
        const id = ctx.session.id
        ctxs.set(id, ctx)
        files.set(id, readdirSync(ctx.session.cwd).filter((f) => f.startsWith('f')).length)
        if (boot.gate) await boot.gate
        if (boot.fail) throw new Error(boot.fail)
        return {
          send: async (text: string) => {
            if (boot.refuseSend) throw new Error(boot.refuseSend)
            heard.set(id, [...(heard.get(id) ?? []), text])
            ctx.emit({ type: 'status', status: 'running' })
          },
          interrupt: () => {},
          alive: () => true,
          dispose: async () => {}
        }
      }
    }
  }
}))

let root: string
let repo: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let parent: SessionMeta
let release: () => void
const home = process.env.HOME
const git = (...args: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' })
const me = (): SessionMeta => registry.get(parent.id)!
const until = (is: () => boolean): Promise<void> => vi.waitFor(() => { if (!is()) throw new Error('not yet') }, { timeout: 8000, interval: 5 })
const hold = (): void => void (boot.gate = new Promise((resolve) => (release = resolve)))
const said = (id: string, word: string): number => (heard.get(id) ?? []).findIndex((t) => t.includes(word))
/** What the parent was told of its agents, in the reports its next turn reads. */
const told = (): string => [...(heard.get(parent.id) ?? []), ...((registry as unknown as { pendingReports: Map<string, { text: string }[]> }).pendingReports.get(parent.id) ?? []).map((r) => r.text)].join('\n')
const spawn = async (args: Partial<Parameters<typeof orchSpawnAgent>[1]> = {}): Promise<{ agentId: string; cwd: string }> => JSON.parse(await orchSpawnAgent(me(), { task: 'the brief', useWorktree: false, ...args }))

/** A parent in no project: its agents run in the worktree the answer names (one in a project runs its agents in the
 *  project's folder). */
const looseParent = async (): Promise<void> => {
  parent = await registry.create({ cwd: repo, workspaceId: null, provider: 'claude', title: 'Loose' })
  await registry.send(parent.id, 'go')
  await until(() => heard.has(parent.id))
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'tc-early-')))
  process.env.HOME = join(root, 'home')
  repo = join(root, 'repo')
  mkdirSync(process.env.HOME)
  mkdirSync(repo)
  for (let i = 0; i < 40; i++) writeFileSync(join(repo, `f${i}`), `${i}\n`)
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'seed')
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  registry.setPlaybook(null, { lines: [], floor: 'off' })
  setOrchestrationRegistry(registry)
  store.insertWorkspace({ id: 'w', name: 'W', path: repo, git: true, createdAt: 1 })
  store.insertProject({ id: 'p', workspaceId: 'w', name: 'P', mode: 'local', branch: null, cwd: repo, archived: false, createdAt: 1 })
  registry.setOrchestrationRules(null, { ...DEFAULT_RULES, conduct: { ...DEFAULT_RULES.conduct, maxAgents: 0, maxParallel: 0 } })
  store.setSetting('admission.maxRunning', '64')
  boot.gate = boot.fail = boot.refuseSend = null
  release = () => {}
  heard.clear()
  ctxs.clear()
  files.clear()
  parent = await registry.create({ projectId: 'p', provider: 'claude', threadType: 'implementation', title: 'Parent' })
  await registry.send(parent.id, 'go')
  await until(() => heard.has(parent.id))
})
afterEach(async () => {
  release()
  cancelMirrors()
  await registry.close()
  db.close()
  process.env.HOME = home
  await rm(root, { recursive: true, force: true })
})

describe('an answer that does not wait for the harness', () => {
  it('spawn_agent answers with the id and the folder while the harness boots; the brief follows', async () => {
    hold()
    const { agentId, cwd } = await spawn()
    expect(cwd).toBe(repo)
    expect(registry.get(agentId)?.status).toBe('starting')
    expect(store.hasUserText(agentId)).toBe(true)
    expect(heard.get(agentId)).toBeUndefined()
    release()
    await until(() => said(agentId, 'the brief') === 0)
  })

  it('a batch starts side by side: every agent boots at once and the answer keeps the order asked', async () => {
    hold()
    const { agents } = JSON.parse(await orchSpawnAgent(me(), { task: '', useWorktree: false, agents: ['a', 'b', 'c', 'd'].map((task) => ({ task })) })) as { agents: { agentId: string; title: string }[] }
    expect(agents.map((a) => a.title)).toEqual(['a', 'b', 'c', 'd'])
    await until(() => agents.every((a) => ctxs.has(a.agentId)))
    expect(agents.some((a) => heard.has(a.agentId))).toBe(false)
  })

  it('app_start_thread answers with the id while the harness boots', async () => {
    hold()
    const started = await appStartThread(registry, me(), { threadType: 'implementation', provider: 'claude', title: 'T', firstMessage: 'build it' })
    if (typeof started === 'string') throw new Error(started)
    expect(registry.get(started.threadId)?.status).toBe('starting')
    release()
    await until(() => said(started.threadId, 'build it') === 0)
  })

  it('an agent with a worktree is answered for once git made it; its harness starts only when every file is there', async () => {
    await looseParent()
    const { agentId, cwd } = await spawn({ useWorktree: true })
    expect(cwd).toContain(join('.temp-code', 'worktrees', parent.id))
    await until(() => heard.has(agentId))
    expect(files.get(agentId)).toBe(40)
    expect(existsSync(`${cwd}.filling`)).toBe(false)
    expect(execFileSync('git', ['-C', cwd, 'status', '--porcelain'], { encoding: 'utf8' })).toBe('')
  })
})

describe('order', () => {
  it('words sent while the thread boots wait for it and arrive after the brief, in the order sent', async () => {
    hold()
    const { agentId } = await spawn()
    expect(await orchSendToAgent(me(), agentId, 'word one')).toBe('sent')
    expect(await orchSendToAgent(me(), agentId, 'word two')).toBe('sent')
    expect(await orchSendToAgent(me(), agentId, 'word three')).toBe('sent')
    release()
    await until(() => said(agentId, 'word three') >= 0)
    expect(['the brief', 'word one', 'word two', 'word three'].map((w) => said(agentId, w))).toEqual([0, 1, 2, 3])
  })

  it('sends made at once land in the order made, on a busy thread and on one at rest', async () => {
    const { agentId } = await spawn()
    await until(() => heard.has(agentId))
    for (const at of ['busy', 'rest']) {
      if (at === 'rest') ctxs.get(agentId)!.emit({ type: 'status', status: 'idle' })
      const words = [1, 2, 3, 4].map((n) => `${at} ${n}.`)
      expect(await Promise.all(words.map((w) => orchSendToAgent(me(), agentId, w)))).toEqual(['sent', 'sent', 'sent', 'sent'])
      await until(() => said(agentId, words[3]!) >= 0)
      const places = words.map((w) => said(agentId, w))
      expect(places).toEqual([...places].sort((a, b) => a - b))
    }
  })

  it('a word never passes a brief that takes longer to prepare', async () => {
    // A first message reads its project and batch before it goes; the word behind it has nothing to read.
    const slow = registry as unknown as { firstNoticeOf(id: string): Promise<string | null> }
    vi.spyOn(slow, 'firstNoticeOf').mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80))
      return null
    })
    const { agentId } = await spawn()
    await until(() => (registry as unknown as { handles: Map<string, unknown> }).handles.has(agentId))
    await orchSendToAgent(me(), agentId, 'the word')
    await until(() => said(agentId, 'the word') >= 0)
    expect([said(agentId, 'the brief'), said(agentId, 'the word')]).toEqual([0, 1])
  })
})

describe('a failure after the answer reaches the caller', () => {
  it('a harness that does not start: the agent reads error and its parent is told why', async () => {
    hold()
    const { agentId } = await spawn()
    boot.fail = 'claude: not logged in'
    release()
    await until(() => told().includes(agentId))
    expect(registry.get(agentId)?.status).toBe('error')
    expect(told()).toContain('not logged in')
    // Nothing is lost: the brief waits at the front of its queue.
    expect(registry.queueList(agentId).map((q) => q.text)).toEqual(['the brief'])
  })

  it('a harness that refuses the brief: the same', async () => {
    boot.refuseSend = 'the model is not served here'
    const { agentId } = await spawn()
    await until(() => told().includes(agentId))
    expect(registry.get(agentId)?.status).toBe('error')
    expect(told()).toContain('the model is not served here')
  })

  it('a message whose thread cannot boot: its sender is told, and the message waits in the queue', async () => {
    const { agentId } = await spawn()
    await until(() => heard.has(agentId))
    ctxs.get(agentId)!.emit({ type: 'status', status: 'idle' })
    await (registry as unknown as { dropHandle(id: string): Promise<void> }).dropHandle(agentId)
    hold()
    expect(await orchSendToAgent(me(), agentId, 'and land it')).toBe('sent')
    boot.fail = 'claude: not logged in'
    release()
    await until(() => told().includes('its harness did not start'))
    expect(registry.queueList(agentId).map((q) => q.text)).toEqual(['and land it'])
  })

  it('a message whose thread was stopped while it booted: its sender is told, with the words it began with', async () => {
    const { agentId } = await spawn()
    await until(() => heard.has(agentId))
    ctxs.get(agentId)!.emit({ type: 'status', status: 'idle' })
    await (registry as unknown as { dropHandle(id: string): Promise<void> }).dropHandle(agentId)
    hold()
    expect(await orchSendToAgent(me(), agentId, 'and land it')).toBe('sent')
    await registry.interrupt(agentId)
    release()
    await until(() => told().includes('may not have been delivered'))
    expect(told()).toContain('the thread was stopped before its harness took it')
    expect(told()).toContain('It began: "and land it"')
    await until(() => store.settingsWithPrefix('sent-word:').size === 0)
  })

  it('a host that stops in between tells the sender at its next boot', async () => {
    const { agentId } = await spawn()
    await until(() => heard.has(agentId))
    ctxs.get(agentId)!.emit({ type: 'status', status: 'idle' })
    await (registry as unknown as { dropHandle(id: string): Promise<void> }).dropHandle(agentId)
    hold()
    expect(await orchSendToAgent(me(), agentId, 'and land it')).toBe('sent')
    expect(store.settingsWithPrefix('sent-word:').size).toBe(1)
    await registry.close()
    release()
    expect(store.settingsWithPrefix('sent-word:').size).toBe(1)
    registry = new SessionRegistry(store)
    setOrchestrationRegistry(registry)
    const reports: string[] = []
    vi.spyOn(registry, 'deliverAgentReport').mockImplementation((to, r) => (reports.push(`${to} ${r.text}`), true))
    registry.sentWordsAtBoot(() => null)
    await until(() => reports.length === 1)
    expect(reports[0]).toContain(`${parent.id} `)
    expect(reports[0]).toContain('Docket restarted before its harness was known to take it')
    expect(store.settingsWithPrefix('sent-word:').size).toBe(0)
  })
})

describe('every refusal is still the answer', () => {
  it.each([
    ['an empty task', { task: ' ' }, 'task is empty'],
    ['a model nobody serves', { task: 'x', model: 'no-such-model' }, 'refused:'],
    ['an effort the model lacks', { task: 'x', model: 'claude-opus-5-5', reasoning: 'persistent' }, 'refused:'],
    ['too many in one call', { task: 'x', agents: Array.from({ length: 17 }, () => ({ task: 'x' })) }, 'starts at most 16'],
    ['a host it cannot reach', { task: 'x', environmentId: 'env_nowhere' }, 'refused:']
  ] as const)('spawn_agent: %s', async (_what, args, words) => {
    expect(await orchSpawnAgent(me(), args as unknown as Parameters<typeof orchSpawnAgent>[1])).toContain(words)
    expect(registry.childrenOf(parent.id)).toEqual([])
  })

  it('spawn_agent: his caps, judged for the whole batch before any of it starts', async () => {
    const cap = (conduct: Partial<typeof DEFAULT_RULES.conduct>): void => registry.setOrchestrationRules(null, { ...DEFAULT_RULES, conduct: { ...DEFAULT_RULES.conduct, ...conduct } })
    cap({ maxAgents: 0, maxParallel: 2 })
    expect(await orchSpawnAgent(me(), { task: '', agents: [{ task: 'a' }, { task: 'b' }, { task: 'c' }] })).toContain('capped parallelism at 2')
    cap({ maxAgents: 1, maxParallel: 0 })
    expect(await orchSpawnAgent(me(), { task: '', agents: [{ task: 'a' }, { task: 'b' }] })).toContain('capped this thread at 1 subagents')
    expect(registry.childrenOf(parent.id)).toEqual([])
  })

  it('a start its thread refuses before the brief is stored is the answer, and leaves no thread', async () => {
    registry.turnRefusalOf = (id) => (id === parent.id ? null : 'its mail did not load')
    await expect(orchSpawnAgent(me(), { task: 'x', useWorktree: false })).rejects.toThrow('its mail did not load')
    await expect(appStartThread(registry, me(), { threadType: 'implementation', provider: 'claude', firstMessage: 'x' })).rejects.toThrow('its mail did not load')
    expect(registry.list().map((s) => s.id)).toEqual([parent.id])
  })

  it('a batch refused in part names the entry and why, beside the agents that started', async () => {
    const real = registry.startWith.bind(registry)
    vi.spyOn(registry, 'startWith').mockImplementation((raw, text, opts) => (text.includes('second') ? Promise.reject(new Error('no room for it')) : real(raw, text, opts)))
    const answer = JSON.parse(await orchSpawnAgent(me(), { task: '', useWorktree: false, agents: [{ task: 'first' }, { task: 'second' }, { task: 'third' }] })) as { agents: { title: string }[]; refused: unknown }
    expect(answer.agents.map((a) => a.title)).toEqual(['first', 'third'])
    expect(answer.refused).toEqual([{ index: 1, title: 'second', why: 'no room for it' }])
  })

  it('send_to_agent: a thread it may not write to, and one that takes no message', async () => {
    const { agentId } = await spawn()
    await until(() => heard.has(agentId))
    expect(await orchSendToAgent(me(), 'no-such-thread', 'x')).toContain('refused')
    ctxs.get(agentId)!.emit({ type: 'status', status: 'idle' })
    registry.turnRefusalOf = () => 'its mail did not load'
    await expect(orchSendToAgent(me(), agentId, 'x')).rejects.toThrow('its mail did not load')
    expect(store.settingsWithPrefix('sent-word:').size).toBe(0)
  })

  it('send_to_agent: a paused thread says the message is queued', async () => {
    const { agentId } = await spawn()
    await until(() => heard.has(agentId))
    store.updateSession(agentId, { status: 'paused' })
    expect(await orchSendToAgent(me(), agentId, 'later')).toContain('queued: the thread is paused')
  })
})

describe('a worktree written behind the answer', () => {
  const at = (name: string): string => {
    const dir = join(process.env.HOME!, '.temp-code', 'worktrees', name)
    mkdirSync(join(dir, '..'), { recursive: true })
    return dir
  }

  it('one cut by a restart is written again before a harness starts in it, git\'s left lock and all', async () => {
    const dir = at('cut')
    markWorktree(repo, dir)
    git('worktree', 'add', '-q', '--no-checkout', dir, '-b', 'tc/cut')
    writeFileSync(join(repo, '.git', 'worktrees', 'cut', 'index.lock'), '')
    await worktreeFilling(dir)
    expect(readdirSync(dir).filter((f) => f.startsWith('f'))).toHaveLength(40)
    expect(worktreeFilling(dir)).toBeNull()
  })

  it('one git cannot write fails its thread with git\'s reason, and its parent is told', async () => {
    const real = git('rev-parse', 'HEAD^{tree}').trim()
    // The commit names a tree this clone lost: git makes the folder and cannot fill it.
    await rm(join(repo, '.git', 'objects', real.slice(0, 2), real.slice(2)), { force: true })
    await looseParent()
    const { agentId } = await spawn({ useWorktree: true })
    await until(() => told().includes(agentId))
    expect(told()).toContain('git could not write this thread\'s worktree')
    expect(heard.has(agentId)).toBe(false)
  })

  it('a host that closes stops the write and keeps the mark, so the folder is written at its next start', async () => {
    await looseParent()
    // The hook holds git at the end of the checkout, as a large tree would.
    writeFileSync(join(repo, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\nexec sleep 20\n', { mode: 0o755 })
    const { cwd } = await spawn({ useWorktree: true })
    const began = Date.now()
    await registry.close()
    expect(Date.now() - began).toBeLessThan(5000)
    expect(existsSync(`${cwd}.filling`)).toBe(true)
    await rm(join(repo, '.git', 'hooks', 'post-checkout'))
    await worktreeFilling(cwd)
    expect(readdirSync(cwd).filter((f) => f.startsWith('f'))).toHaveLength(40)
    expect(existsSync(`${cwd}.filling`)).toBe(false)
  })

  it('any other folder is whole: nothing is asked of its disk', () => {
    expect(worktreeFilling(repo)).toBeNull()
  })
})
