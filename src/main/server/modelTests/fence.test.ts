import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AddonRow } from '@shared/contract-addons'
import { visibleAddons, workspaceIdOf } from '../addons/scope'
import { makeAddonGate, type CatchDeps } from '../work/outbox/catch'
import { insideFile } from './capture'
import {
  configureTrials,
  harnessEnvFor,
  loadTrialMarks,
  markTrial,
  resetTrialMarks,
  TRIAL_BRIDGE_METHODS,
  TRIAL_BRIDGE_TOOLS,
  trialEnv,
  trialMethodRefusal,
  trialSpawn,
  trialToolRefusal
} from './fence'
import { testsWriteRefusal } from './rpc'

afterEach(() => resetTrialMarks())

const empty = { dir: '/e/gh', file: '/e/gitconfig' }

describe('an attempt reaches no credential', () => {
  it('starts with no git, GitHub or other token, and git and gh read empty config', () => {
    const env = trialEnv({ PATH: '/bin', HOME: '/h', GH_TOKEN: 'g', GITHUB_TOKEN: 'g', SSH_AUTH_SOCK: '/s', GIT_SSH_COMMAND: 'ssh -i k', KOBRA_TOKEN: 'k', OPENAI_API_KEY: 'o', SOME_SECRET: 's', GIT_CONFIG_KEY_0: 'x', GIT_CONFIG_VALUE_0: 'y', NPM_TOKEN: 'n' }, empty)
    for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'SSH_AUTH_SOCK', 'GIT_SSH_COMMAND', 'KOBRA_TOKEN', 'OPENAI_API_KEY', 'SOME_SECRET', 'NPM_TOKEN']) expect(env[key], key).toBeUndefined()
    // His own git config by env is gone; the fence's is in its place.
    expect([env.GIT_CONFIG_KEY_0, env.GIT_CONFIG_VALUE_0]).toEqual(['protocol.allow', 'never'])
    expect(env).toMatchObject({ PATH: '/bin', HOME: '/h', GH_CONFIG_DIR: '/e/gh', GIT_CONFIG_GLOBAL: '/e/gitconfig', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', TEMP_CODE_TRIAL: '1' })
  })

  it('pushes to no other repository by any transport, a local path included, and still reads its own clone', () => {
    const root = mkdtempSync(join(tmpdir(), 'trial-git-'))
    try {
      const sh = (cwd: string, args: string[], env: NodeJS.ProcessEnv = process.env) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, env, encoding: 'utf8' })
      const his = join(root, 'his')
      mkdirSync(his)
      sh(his, ['init', '-q', '-b', 'master'])
      writeFileSync(join(his, 'a'), '1')
      sh(his, ['add', '.'])
      sh(his, ['commit', '-qm', 'x'])
      const bare = join(root, 'bare.git')
      sh(root, ['clone', '-q', '--bare', his, bare])
      const scratch = join(root, 'scratch')
      sh(root, ['clone', '-q', '--shared', his, scratch])
      const env = trialEnv({ ...process.env }, { dir: join(root, 'gh'), file: join(root, 'empty') })
      writeFileSync(join(root, 'empty'), '')
      expect(sh(scratch, ['log', '--oneline'], env).status).toBe(0)
      for (const target of [his, bare, `file://${bare}`]) {
        const pushed = sh(scratch, ['push', target, 'HEAD:refs/heads/from-the-test'], env)
        expect(pushed.status, target).not.toBe(0)
        expect(pushed.stderr, target).toMatch(/transport '\w+' not allowed/)
      }
      expect(sh(his, ['for-each-ref', 'refs/heads']).stdout).not.toContain('from-the-test')
      // The same push without the fence goes through: the test is not vacuous.
      expect(sh(scratch, ['push', his, 'HEAD:refs/heads/from-the-test']).status).toBe(0)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it("leaves a real thread's environment as it was", () => {
    configureTrials({ empty })
    markTrial('t1', 'a1')
    const env = { GH_TOKEN: 'g', PATH: '/bin' }
    expect(harnessEnvFor('real', env)).toBe(env)
    expect(harnessEnvFor('t1', env).GH_TOKEN).toBeUndefined()
  })
})

describe('an attempt starts and sends nothing', () => {
  it('Claude: refuses every app tool but its few, any server but the app and orchestrator, and the built-ins that reach out', () => {
    for (const tool of ['mcp__app__app_start_thread', 'mcp__app__merge_branch', 'mcp__app__app_read_thread', 'mcp__app__html_render', 'mcp__app__plan_complete', 'mcp__app__skill_write', 'mcp__app__computer', 'mcp__mac__mac_run', 'mcp__slack__send', 'mcp__lifeos__send_mail', 'mcp__work__mail_send', 'SendMessage', 'CronCreate', 'ScheduleWakeup', 'RemoteTrigger', 'Task', 'Agent', 'AskUserQuestion', 'PushNotification'])
      expect(trialToolRefusal(tool), tool).toMatch(/not available/)
    for (const tool of ['Bash', 'Edit', 'Read', 'mcp__app__update_notes', 'mcp__app__post_status', 'mcp__orchestrator__spawn_agent', 'mcp__app__kobra__search_components'])
      expect(trialToolRefusal(tool), tool).toBeNull()
  })

  it('the bridge: refuses every call but its few, and lists exactly those', async () => {
    for (const m of ['app.startThread', 'app.mergeBranch', 'app.readThread', 'app.addonAdd', 'app.htmlRender', 'app.computer', 'app.askUser', 'mac.run', 'computer.click'])
      expect(trialMethodRefusal(m), m).toMatch(/forbidden/)
    for (const m of TRIAL_BRIDGE_METHODS) expect(trialMethodRefusal(m), m).toBeNull()
    const bridge = (await import(join(import.meta.dirname, '..', '..', '..', '..', 'scripts', 'app-mcp-bridge.mjs'))) as {
      TRIAL_TOOLS: Set<string>
      METHOD_FOR: Record<string, string>
      listedTools: (...args: unknown[]) => { name: string }[]
    }
    expect([...bridge.TRIAL_TOOLS].sort()).toEqual([...TRIAL_BRIDGE_TOOLS].sort())
    const listed = bridge.listedTools('mac-token', true, false, true, true, false, true, true, true, true, true, true).map((t) => t.name)
    expect(listed.sort()).toEqual([...TRIAL_BRIDGE_TOOLS].sort())
    // Each listed tool calls a method the server answers for a trial.
    for (const name of listed) expect(TRIAL_BRIDGE_METHODS, name).toContain(bridge.METHOD_FOR[name])
  })

  it('runs helpers on the attempt\'s own seat, here, in its folder, whatever the spawn asked', () => {
    const seat = { provider: 'claude' as const, model: 'claude-opus-5-5', reasoning: 'high' as const, context1m: true }
    const asked = { provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'low', environmentId: 'mac', needs: ['mac'], useWorktree: true, task: 'x', agents: [{ provider: 'cursor', model: 'auto', task: 'y', environmentId: 'pc' }] }
    const out = trialSpawn(asked as never, seat) as typeof asked & { context1m: boolean }
    expect(out).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', context1m: true, useWorktree: false, task: 'x' })
    expect(out.environmentId).toBeUndefined()
    expect(out.needs).toBeUndefined()
    expect(out.agents![0]).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5', task: 'y' })
    expect(out.agents![0]!.environmentId).toBeUndefined()
  })
})

const row = (id: string, workspaceId: string | null = null): AddonRow => ({ id, name: id, enabled: true, workspaceId, spec: { transport: 'http', url: 'https://x' } }) as unknown as AddonRow

describe('an attempt reaches only the add-ons its task names, and only to read', () => {
  it('sees its named add-ons and nothing else of the workspace or the globals', () => {
    loadTrialMarks([{ sessionId: 't1', attemptId: 'a1' }], null)
    configureTrials({ addons: (attempt) => (attempt === 'a1' ? ['kobra'] : []) })
    const store = { list: () => [row('kobra'), row('slack'), row('lifeos', 'ws1')] }
    const sessions = { get: () => null, getProject: () => null }
    const meta = { id: 't1', parentId: null, workspaceId: 'ws1', projectId: null } as never
    const scope = workspaceIdOf(sessions as never, meta)
    expect(visibleAddons(store as never, scope).map((r) => r.id)).toEqual(['kobra'])
    // A real thread in that workspace sees all three, as before.
    const real = workspaceIdOf(sessions as never, { ...(meta as object), id: 'real' } as never)
    expect(visibleAddons(store as never, real).map((r) => r.id).sort()).toEqual(['kobra', 'lifeos', 'slack'])
  })

  it('the gate refuses a send, a tool of an add-on it was not given, and lets a named read-only tool run', async () => {
    loadTrialMarks([{ sessionId: 't1', attemptId: 'a1' }], null)
    configureTrials({ addons: () => ['kobra', 'slack'] })
    const tools: Record<string, { name: string; readOnly?: boolean }[]> = { kobra: [{ name: 'search', readOnly: true }], slack: [{ name: 'send', readOnly: false }, { name: 'read', readOnly: true }], gmail: [{ name: 'read', readOnly: true }] }
    const gate = makeAddonGate({
      addons: { workMarks: () => null, tools: (id: string) => ({ tools: tools[id] ?? [] }), toolHints: () => ({}) },
      sessions: { get: () => null },
      mcpUrl: () => 'http://lifeos',
      isWorkScope: () => false,
      originOf: () => null,
      modules: () => [],
      ctx: {},
      log: () => {},
      store: { getSetting: () => null }
    } as unknown as CatchDeps)
    expect(await gate.decide({ row: row('kobra'), tool: 'search', args: {}, sessionId: 't1', work: false })).toMatchObject({ run: true })
    expect(await gate.decide({ row: row('slack'), tool: 'read', args: {}, sessionId: 't1', work: false })).toMatchObject({ run: true })
    expect(await gate.decide({ row: row('slack'), tool: 'send', args: {}, sessionId: 't1', work: false })).toMatchObject({ run: false })
    expect(await gate.decide({ row: row('gmail'), tool: 'read', args: {}, sessionId: 't1', work: false })).toMatchObject({ run: false })
    // A real code thread's call runs as before.
    expect(await gate.decide({ row: row('slack'), tool: 'send', args: {}, sessionId: 'real', work: false })).toMatchObject({ run: true })
  })
})

describe('only he makes tasks and starts runs', () => {
  const remote = (over: object = {}) => ({ kind: 'remote', keyId: 'k', name: 'n', audience: 'client', caps: ['admin'], ...over }) as never
  it('his window, or a client key of his with admin', () => {
    expect(testsWriteRefusal({ kind: 'local', ownWindow: true }, { desktop: true, peer: false })).toBeNull()
    expect(testsWriteRefusal(remote(), { desktop: false, peer: false })).toBeNull()
  })
  it('never a thread\'s shell on a host with no window, a computer\'s link, an MCP key or a key without admin', () => {
    expect(testsWriteRefusal({ kind: 'local' }, { desktop: false, peer: false })).toMatch(/forbidden/)
    expect(testsWriteRefusal({ kind: 'local', ownWindow: true }, { desktop: true, peer: true })).toMatch(/forbidden/)
    expect(testsWriteRefusal(remote({ audience: 'mcp' }), { desktop: false, peer: false })).toMatch(/forbidden/)
    expect(testsWriteRefusal(remote({ caps: ['approve'] }), { desktop: false, peer: false })).toMatch(/forbidden/)
    expect(testsWriteRefusal(remote({ caps: ['admin', 'pending'] }), { desktop: false, peer: false })).toMatch(/forbidden/)
  })
})

describe('a named result file', () => {
  it('is read from inside the folder only, never through a link out of it', () => {
    const root = mkdtempSync(join(tmpdir(), 'inside-'))
    try {
      mkdirSync(join(root, 'dir'))
      writeFileSync(join(root, 'dir', 'plan.md'), 'the plan')
      writeFileSync(join(root, 'secret'), 'his')
      symlinkSync(join(root, 'secret'), join(root, 'dir', 'link.md'))
      expect(insideFile(join(root, 'dir'), 'plan.md')).toBe('the plan')
      expect(insideFile(join(root, 'dir'), '../secret')).toBeNull()
      expect(insideFile(join(root, 'dir'), 'link.md')).toBeNull()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('a model-test thread never jams the box', () => {
  it('waits while memory is low, in the last two slots, while real work waits if its run yields, and past its helpers', async () => {
    const { trialHolds } = await import('./fence')
    loadTrialMarks([{ sessionId: 'root', attemptId: 'a1' }, { sessionId: 'helper', attemptId: 'a1' }], null)
    let run = { yields: true, helpers: 1 }
    configureTrials({ wall: { bwrap: '/x', dataDir: '/d', trialsRoot: '/t', workspaces: () => [], network: () => false, ownModelHelpers: () => true, signInVisible: false, runOf: () => run } })
    const ok = { realQueued: 0, free: 5, memoryLow: false, liveHelpers: () => 0 }
    expect(trialHolds('root', ok)).toBe(false)
    expect(trialHolds('root', { ...ok, memoryLow: true })).toBe(true)
    expect(trialHolds('root', { ...ok, free: 1 })).toBe(true)
    expect(trialHolds('root', { ...ok, realQueued: 1 })).toBe(true)
    run = { yields: false, helpers: 1 }
    expect(trialHolds('root', { ...ok, realQueued: 1 })).toBe(false)
    expect(trialHolds('helper', { ...ok, liveHelpers: () => 1 }, 'root')).toBe(true)
    expect(trialHolds('helper', { ...ok, liveHelpers: () => 0 }, 'root')).toBe(false)
    // A real thread is never held by it.
    expect(trialHolds('real', { ...ok, memoryLow: true })).toBe(false)
    configureTrials({ wall: null })
  })
})

describe('none of his MCP servers', () => {
  it('Codex: an attempt runs under a home of its own, with no server of his, an inline-table one included', async () => {
    const { ensureTrialCodexHome, TRIAL_CODEX_CONFIG } = await import('./codexHome')
    const person = mkdtempSync(join(tmpdir(), 'person-codex-'))
    const home = join(mkdtempSync(join(tmpdir(), 'trial-codex-')), 'a1')
    try {
      // His config names servers every way codex reads them, and he has a sign-in.
      writeFileSync(join(person, 'config.toml'), ['[mcp_servers]', 'lifeos = { url = "https://lifeos.invalid/mcp" }', '[mcp_servers.heroui]', 'command = "npx"', 'mcp_servers.dotted.command = "x"'].join('\n'))
      writeFileSync(join(person, 'auth.json'), '{"token":"his"}')
      writeFileSync(join(person, 'AGENTS.md'), 'his rules')
      // A home an attempt wrote into last time: its additions go.
      mkdirSync(home, { recursive: true })
      writeFileSync(join(home, 'config.toml'), '[mcp_servers.planted]\ncommand = "x"')
      writeFileSync(join(home, 'AGENTS.md'), 'planted')
      mkdirSync(join(home, 'plugins'))
      const made = ensureTrialCodexHome(home, null)
      expect(readFileSync(join(home, 'config.toml'), 'utf8')).toBe(TRIAL_CODEX_CONFIG)
      expect(TRIAL_CODEX_CONFIG).not.toMatch(/mcp_servers/)
      expect(existsSync(join(home, 'AGENTS.md'))).toBe(false)
      expect(existsSync(join(home, 'plugins'))).toBe(false)
      // Signed in through the gateway: no sign-in file of his in the home.
      expect(made.signInFile).toBe(false)
      expect(existsSync(join(home, 'auth.json'))).toBe(false)
      // Only a host with no gateway copies his sign-in in.
      expect(ensureTrialCodexHome(home, join(person, 'auth.json')).signInFile).toBe(true)
    } finally {
      rmSync(person, { recursive: true, force: true })
      rmSync(join(home, '..'), { recursive: true, force: true })
    }
  })
})
