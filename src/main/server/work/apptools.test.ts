import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { WORK_SETTING_KEY } from '@shared/work'
import { configureAddonScope, visibleAddons, WORK_UNSCOPED, workspaceIdOf } from '../addons/scope'
import { appToolsMcp, bridgeMcpConfig, workBridgeRefusal, setAppAddons, setAppBridge, setAppSkillTools, setAppToolsRegistry, WORK_ADDON_REFUSAL, WORK_SKILL_REFUSAL, workAddonArgs, workSkillRefusal } from '../apptools'
import { skillRemove, skillWrite } from '../skills/tools'
import { openDb, Store } from '../db'
import { cancelMirrors } from '../mirror'
import { setCrossHostAgents, setOrchestrationRegistry } from '../orchestration'
import { SessionRegistry } from '../sessions'
import { loadClaudeSdk } from '../claudeSdk'

// The in-process servers build from the SDK a Claude start loads (claudeSdk.ts).
beforeAll(() => loadClaudeSdk())

vi.mock('electron', () => ({ nativeImage: {} }))
vi.mock('../drivers', () => ({ BUILT_IN_DRIVERS: {} }))

/**
 * The app's own tools as a Work thread gets them (Claude's in-process
 * server): which are listed, and what the ones that reach past a thread do
 * for a Work caller. A code thread's are what they were.
 */

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let work: SessionMeta
let chat: SessionMeta
let code: SessionMeta
let purdueId: string
const addonCalls: { what: string; caller: string; args: unknown }[] = []
const skillCalls: { what: string; scope: unknown }[] = []

type Handler = (args: Record<string, unknown>, extra: unknown) => Promise<{ content: { text: string }[] }>
const toolsOf = (session: SessionMeta): Record<string, { handler: Handler }> =>
  (appToolsMcp(session) as unknown as { instance: { _registeredTools: Record<string, { handler: Handler }> } }).instance._registeredTools
const call = async (session: SessionMeta, name: string, args: Record<string, unknown> = {}): Promise<string> => (await toolsOf(session)[name].handler(args, {})).content[0].text

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'tc-work-apptools-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('workspace.root', root)
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
  registry = new SessionRegistry(store)
  setOrchestrationRegistry(registry)
  setAppToolsRegistry(registry)
  mkdirSync(join(root, 'Work', 'purdue'), { recursive: true })
  mkdirSync(join(root, 'repo'))
  purdueId = (await registry.createWorkspace(join(root, 'Work', 'purdue'), 'purdue', { kind: 'work', sector: 'purdue' })).id
  const repo = await registry.createWorkspace(join(root, 'repo'))
  work = await registry.create({ threadType: 'chat', workspaceId: purdueId })
  chat = await registry.create({ scope: 'work', threadType: 'chat', workspaceId: null })
  code = await registry.create({ threadType: 'chat', workspaceId: repo.id })
  addonCalls.length = 0
  skillCalls.length = 0
  setAppAddons({
    exposure: { attach: () => () => {} },
    list: () => '[]',
    add: async (caller, args) => (addonCalls.push({ what: 'add', caller: caller.id, args }), 'added'),
    remove: async (caller, args) => (addonCalls.push({ what: 'remove', caller: caller.id, args }), 'removed'),
    signIn: async (caller, args) => (addonCalls.push({ what: 'signIn', caller: caller.id, args }), 'signed in'),
    key: async (caller, args) => (addonCalls.push({ what: 'key', caller: caller.id, args }), 'set'),
    edit: async (caller, args) => (addonCalls.push({ what: 'edit', caller: caller.id, args }), 'changed'),
    hasAddons: () => false
  })
  setAppSkillTools({
    environmentId: 'env_box',
    rootOf: (s: SessionMeta) => s,
    workspaceOf: (s: SessionMeta) => (s.workspaceId ? { id: s.workspaceId, name: 'ws' } : null),
    requestApproval: async () => true,
    skills: { list: () => [], byName: (workspaceId: string | null) => (skillCalls.push({ what: 'lookup', scope: workspaceId }), null), files: () => [] },
    write: async () => 'refused: not in this test',
    remove: async () => ({ removed: true }),
    settle: async () => true,
    scopeRefusal: workSkillRefusal
  } as never)
})
afterEach(async () => {
  setAppAddons(null)
  setAppSkillTools(null)
  setAppBridge(null)
  setCrossHostAgents(null)
  configureAddonScope(null)
  cancelMirrors()
  await registry.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
})

describe('the tools a Work thread is listed', () => {
  it('no merge until a repo is open; a chat of his that may pin itself, and a master he started, have a batch\'s tools but the start again; a code thread lists what it did', async () => {
    expect(Object.keys(toolsOf(code))).toContain('merge_branch')
    expect(Object.keys(toolsOf(work))).not.toContain('merge_branch')
    expect(Object.keys(toolsOf(chat))).not.toContain('merge_branch')
    const names = (s: SessionMeta): string[] => Object.keys(toolsOf(s)).sort()
    // links_propose is a code thread's alone (linkProposal.ts); nothing else differs for a Work thread that cannot pin itself: one of
    // another type, one inside a batch.
    const fenced = names(code).filter((n) => n !== 'merge_branch' && n !== 'links_propose')
    const build = await registry.create({ threadType: 'implementation', workspaceId: purdueId })
    expect(names(build)).toEqual(fenced)
    expect(names({ ...work, masterId: build.id })).toEqual(fenced)
    // A Work chat at the root may pin itself (orchestration.ts chatPinsItself), in a job or in Work Chats: it is listed what a Work
    // master is of a batch, each one refused until the pin (batch.ts refusal). This code chat has no project, so it lists none.
    const mayPin = ['adopt_thread', 'archive_threads', 'batch_gate', 'batch_rules', 'deploy_watch', 'move_thread', 'needs_you', 'plan_threads', 'playbook']
    expect(names(work)).toEqual([...fenced, ...mayPin].sort())
    expect(names(chat)).toEqual(names(work))
    expect(names(work)).not.toContain('restart_elsewhere')
    registry.setMaster(work.id, true)
    registry.setMaster(code.id, true)
    const batch = ['batch_gate', 'batch_rules', 'adopt_thread', 'archive_threads']
    expect(batch.filter((n) => names(registry.get(code.id)!).includes(n))).toEqual(batch)
    // A job's master he started has the same; one a thread started has no early gate.
    expect(batch.filter((n) => names(registry.get(work.id)!).includes(n))).toEqual(batch)
    expect(workBridgeRefusal('app.batchGate', { sessionId: work.id }, (id) => registry.get(id))).toBeNull()
    const under = await registry.create({ threadType: 'chat', workspaceId: purdueId, startedBy: build.id })
    registry.setMaster(under.id, true)
    expect(batch.filter((n) => names(registry.get(under.id)!).includes(n))).toEqual(['batch_rules', 'adopt_thread', 'archive_threads'])
    expect(workBridgeRefusal('app.batchGate', { sessionId: under.id }, (id) => registry.get(id))).toMatch(/for a master he started/)
  })

  it("the app refuses a Work thread's code-tool calls whichever harness asks, and a code thread's pass on", () => {
    const get = (id: string): SessionMeta | null => registry.get(id)
    for (const method of ['app.mergeBranch', 'app.reportFindings', 'app.batchGate', 'app.batchRules']) {
      expect(workBridgeRefusal(method, { sessionId: work.id }, get)).toBe(`refused: ${method} is not a tool of a job's thread`)
      expect(workBridgeRefusal(method, { sessionId: chat.id }, get)).toBe(`refused: ${method} is not a tool of a job's thread`)
      expect(workBridgeRefusal(method, { sessionId: code.id }, get)).toBeNull()
    }
    // the rest of a Work thread's tools, plan_complete among them (a Work plan starts its build), and an unknown caller (refused later by its handler), pass on
    expect(workBridgeRefusal('app.adoptThread', { sessionId: work.id }, get)).toBeNull()
    expect(workBridgeRefusal('app.planComplete', { sessionId: work.id }, get)).toBeNull()
    expect(workBridgeRefusal('app.mergeBranch', { sessionId: 'nobody' }, get)).toBeNull()
  })

  it('a Work thread tells its bridge so; a code thread\'s bridge env is what it was, with its own app token', () => {
    setAppBridge({ port: 1, scriptPath: '/b.mjs', command: 'node', env: {} })
    const env = (id: string): Record<string, string> => (bridgeMcpConfig(id) as { env: Record<string, string> }).env
    expect(env(work.id).TEMP_CODE_SCOPE).toBe('work')
    // TEMP_CODE_PROVIDERS: the providers its tools may name, which every bridge carries since Antigravity G1 (e5defc897).
    // TEMP_CODE_LINKS_PROPOSE: links_propose, a code thread's alone since eae286773.
    expect(env(code.id)).toEqual({ TEMP_CODE_PORT: '1', TEMP_CODE_SESSION: code.id, TEMP_CODE_APP_TOKEN: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), TEMP_CODE_PROVIDERS: expect.any(String), TEMP_CODE_LINKS_PROPOSE: '1' })
    expect(env(work.id)).not.toHaveProperty('TEMP_CODE_LINKS_PROPOSE')
    // A Work chat at the root may pin itself, and its bridge hears it; the code chat here has no project and does not.
    expect(env(work.id).TEMP_CODE_MAY_PIN).toBe('1')
  })
})

describe('add-ons from a Work thread', () => {
  it('are added and removed in its own workspace\'s scope only', async () => {
    expect(await call(work, 'addon_add', { name: 'weather', transport: 'http', url: 'https://x', scope: 'global' })).toBe(WORK_ADDON_REFUSAL)
    expect(await call(work, 'addon_remove', { name: 'lifeos', scope: 'global' })).toBe(WORK_ADDON_REFUSAL)
    expect(addonCalls).toEqual([])
    // with no scope named, a remove would fall back to a global row of that name: it is held to the workspace
    expect(await call(work, 'addon_remove', { name: 'lifeos' })).toBe('removed')
    expect(await call(work, 'addon_add', { name: 'weather', transport: 'http', url: 'https://x' })).toBe('added')
    expect(addonCalls).toEqual([
      { what: 'remove', caller: work.id, args: { name: 'lifeos', scope: 'workspace' } },
      { what: 'add', caller: work.id, args: { name: 'weather', transport: 'http', url: 'https://x', scope: 'workspace' } }
    ])
  })

  it('a code thread adds and removes as before, its arguments untouched', async () => {
    await call(code, 'addon_remove', { name: 'lifeos', scope: 'global' })
    await call(code, 'addon_remove', { name: 'lifeos' })
    await call(code, 'addon_add', { name: 'weather', transport: 'http', url: 'https://x', scope: 'global' })
    expect(addonCalls.map((c) => c.args)).toEqual([{ name: 'lifeos', scope: 'global' }, { name: 'lifeos' }, { name: 'weather', transport: 'http', url: 'https://x', scope: 'global' }])
  })

  it('a Work row reads no add-on at all on a host where Work\'s rule is not there to scope it', () => {
    // Work's mount did not come up (work/load.ts gives an inert Work): nothing configured the scope
    configureAddonScope(null)
    const rows = [
      { id: 'g', name: 'lifeos-own', workspaceId: null },
      { id: 'w', name: 'lifeos', workspaceId: purdueId }
    ]
    const seen = (s: SessionMeta): string[] => visibleAddons({ list: () => rows as never, status: () => ({}), tools: () => null }, workspaceIdOf(registry, s)).map((r) => r.id)
    expect(workspaceIdOf(registry, work)).toBe(WORK_UNSCOPED)
    expect(seen(work)).toEqual([])
    expect(seen(chat)).toEqual([])
    // a code thread reads by the code rule, configured or not
    expect(seen(code)).toEqual(['g'])
  })
})

describe('skills from a Work thread', () => {
  it('skill_remove is refused for every workspace, and for a Work Chat; in its own workspace it goes on to the store', async () => {
    expect(await call(work, 'skill_remove', { name: 'x', scope: 'global' })).toBe(WORK_SKILL_REFUSAL)
    expect(await call(chat, 'skill_remove', { name: 'x' })).toBe(WORK_SKILL_REFUSAL)
    expect(skillCalls).toEqual([])
    expect(await call(work, 'skill_remove', { name: 'x' })).toMatch(/^refused: no skill x in ws/)
    expect(skillCalls).toEqual([{ what: 'lookup', scope: purdueId }, { what: 'lookup', scope: null }])
    // a code thread removes from every workspace as before
    skillCalls.length = 0
    expect(await call(code, 'skill_remove', { name: 'x', scope: 'global' })).toMatch(/^refused: no skill x in every workspace/)
    expect(skillCalls[0]).toEqual({ what: 'lookup', scope: null })
  })
})

describe("add-ons through the bridge (index.ts's app.addonAdd and app.addonRemove hold them as Claude's tools do)", () => {
  it("a Work thread's add or remove is its own workspace's, never every workspace's; a code thread's passes as it was", () => {
    type Args = { name: string; scope?: 'workspace' | 'global' }
    expect(workAddonArgs(work, { name: 'x', scope: 'global' as const })).toBe(WORK_ADDON_REFUSAL)
    expect(workAddonArgs(chat, { name: 'x', scope: 'global' as const })).toBe(WORK_ADDON_REFUSAL)
    expect(workAddonArgs<Args>(work, { name: 'x' })).toEqual({ name: 'x', scope: 'workspace' })
    expect(workAddonArgs(code, { name: 'x', scope: 'global' as const })).toEqual({ name: 'x', scope: 'global' })
    expect(workAddonArgs<Args>(code, { name: 'x' })).toEqual({ name: 'x' })
    // addon_edit's move is held to the same rule: a Work thread never moves a row to every workspace.
    expect(workAddonArgs(work, { name: 'x', moveTo: 'global' as const })).toBe(WORK_ADDON_REFUSAL)
    expect(workAddonArgs(code, { name: 'x', moveTo: 'global' as const })).toEqual({ name: 'x', moveTo: 'global' })
  })
})

describe("skills through the bridge (index.ts's app.skill* calls skills/tools.ts with the same rule)", () => {
  it('skillWrite and skillRemove themselves refuse a Work thread outside its own workspace, before any lookup or card', async () => {
    const asked: string[] = []
    const deps = {
      environmentId: 'env_box',
      rootOf: (s: SessionMeta) => s,
      workspaceOf: (s: SessionMeta) => (s.workspaceId ? { id: s.workspaceId, name: 'ws' } : null),
      requestApproval: async () => (asked.push('card'), true),
      skills: { list: () => [], byName: (workspaceId: string | null) => (asked.push(`lookup ${workspaceId}`), null), files: () => [] },
      write: async () => (asked.push('write'), { skill: { name: 'x' } }),
      remove: async () => (asked.push('remove'), { removed: true }),
      settle: async () => true,
      scopeRefusal: workSkillRefusal
    } as never
    const files = [{ path: 'SKILL.md', text: '---\nname: x\ndescription: d\n---\nbody' }]
    expect(await skillRemove(deps, work, { name: 'x', scope: 'global' })).toBe(WORK_SKILL_REFUSAL)
    expect(await skillRemove(deps, chat, { name: 'x' })).toBe(WORK_SKILL_REFUSAL)
    expect(await skillWrite(deps, work, { name: 'x', scope: 'global', files })).toBe(WORK_SKILL_REFUSAL)
    expect(await skillWrite(deps, chat, { name: 'x', files })).toBe(WORK_SKILL_REFUSAL)
    expect(asked).toEqual([])
    // its own workspace goes on to the store; a code thread's every workspace as before
    expect(await skillRemove(deps, work, { name: 'x' })).toMatch(/^refused: no skill x in ws/)
    expect(await skillRemove(deps, code, { name: 'x', scope: 'global' })).toMatch(/^refused: no skill x in every workspace/)
    expect(asked[0]).toBe(`lookup ${purdueId}`)
    // and a repo joined to its job
    expect(workSkillRefusal(work, 'repo')).toBe(WORK_SKILL_REFUSAL)
    expect(workSkillRefusal(work, 'repo', [purdueId, 'repo'])).toBeNull()
    expect(workSkillRefusal(chat, 'repo')).toBe(WORK_SKILL_REFUSAL)
  })
})


it('refreshes the bridge after repo_open, keeps it on resume and gives only the reviewer report_findings', async () => {
  const { bridgeFor } = await import(join(import.meta.dirname, '../../../../scripts/app-mcp-bridge.mjs'))
  const env = { TEMP_CODE_SCOPE: 'work', TEMP_CODE_WORK_TOKEN: 'token', TEMP_CODE_SESSION: work.id }
  const notify = vi.fn()
  let approved = false
  const send = vi.fn(async (method: string) => {
    if (method === 'app.workTools') return { tools: [{ name: 'repo_open', inputSchema: { type: 'object' } }] }
    if (method === 'app.workCall') return approved ? { content: [], structuredContent: { cwd: '/private' } } : { content: [], isError: true }
    if (method === 'app.mergeBranch') return 'HELD'
    throw Error(method)
  })
  const bridge = bridgeFor(env, send, notify)
  const list = async (b = bridge) => (await b.reply({ id: 1, method: 'tools/list' })).result.tools.map((t: { name: string }) => t.name)
  const call = async (name: string) => (await bridge.reply({ id: 2, method: 'tools/call', params: { name, arguments: {} } })).result
  expect(await list()).not.toContain('merge_branch')
  expect(await call('merge_branch')).toMatchObject({ isError: true })
  await call('repo_open')
  expect(await list()).not.toContain('merge_branch')
  approved = true
  await call('repo_open')
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ method: 'notifications/tools/list_changed' }))
  expect(await list()).toContain('merge_branch')
  expect(await call('merge_branch')).toMatchObject({ content: [{ text: 'HELD' }] })
  expect(await list(bridgeFor({ ...env, TEMP_CODE_REPO_OPEN: '1' }, send))).toContain('merge_branch')
  expect(await list()).not.toContain('batch_gate')
  const reviewer = await list(bridgeFor({ ...env, TEMP_CODE_WORK_TOKEN: '', TEMP_CODE_REVIEWER: '1' }, send))
  expect(reviewer).toContain('report_findings')
  expect(reviewer).not.toContain('merge_branch')
  expect(reviewer).not.toContain('repo_open')
})
