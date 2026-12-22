import { vaultGrantSource } from '../../addons/grants'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { OutboxItem, OwnServer, ToolProposal, WorkspaceServer } from '@shared/contract-work-outbox'
import { visibleAddons, workspaceIdOf, WORK_UNSCOPED } from '../../addons/scope'
import { addLink, allLinks, dropLink, ensureLinksRows } from '../links/store'
import { JobRepos } from '../repoOpen'
import { outbox, NOT_A_PERSON, unreviewedCount } from './index'
import { cast, fakeSpec, LIFEOS_SPEC, makeRig, person, until, type Rig } from './rig'
import { proposal } from './workspaceServers'
import { outboxHostOf } from './ctx'
import { configureUserServers, UserServerRules } from '../../userServers'
import { handableName, openServersFor, ownSendHeld, ownServerGone, ownServerRefusal } from '../../openServers'
import { parseWorkspaceWorkSettings } from '@shared/work'

let rig: Rig
let own: boolean
const workspaceId = 'ws-purdue'
const job = { workspaceId }
const grant = (addonId: string) => rig.rpc('work.addons.grant', { ...job, addonId })
const revoke = (addonId: string) => rig.rpc('work.addons.revoke', { ...job, addonId })
const list = () => rig.rpc<{ servers: WorkspaceServer[] }>('work.addons.list', job)
const call = (id: string, tool = 'read') => rig.claudeCall('t-work', id, tool, { text: 'hello', key: 'k' })
/** His fence setting for a workspace: on, its threads have only the add-ons he granted it, as every workspace did before the default changed. */
const fence = (id: string, on = true) => rig.rpc('work.addons.set', { workspaceId: id, fence: on })
beforeEach(async () => {
  own = true
  rig = await makeRig({ homeRoute: { box: true, ownHost: () => own } })
  cast(rig)
  // Every proof below but the last group's runs with the workspace fenced: the grant, its binding and its refusals are what the fence keeps.
  await fence(workspaceId)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rig.close()
})

it('runs reads, holds writes for one press even under Away and refuses Off on both lanes', async () => {
  const { id } = await rig.addon('tracker', null)
  expect((await list()).servers[0]).toMatchObject({ granted: false })
  expect(visibleAddons(rig.addons, workspaceId)).toEqual([])
  await grant(id)
  expect((await list()).servers[0]).toMatchObject({ granted: true })
  await rig.rpc('work.outbox.setRules', { addonId: id, rules: { read: 'runs', echo: 'held', whoami: 'off' } })
  rig.away.enabled = true
  await rig.bridgeCall('t-work', 'tracker__read', { key: 'k' })
  await call(id, 'echo')
  expect(await call(id, 'whoami')).toMatchObject({ isError: true })
  expect(rig.downstream.map((d) => d.tool)).toEqual(['read'])
  expect((await list()).servers[0]).toMatchObject({ waiting: 1, state: 'ready' })
  const [item] = await rig.waiting()
  expect(item).toMatchObject({ state: 'held', pressOnly: true })
  expect(await rig.rpc('work.outbox.send', { ref: item.ref })).toMatchObject({ state: 'sent' })
  expect(rig.downstream.map((d) => d.tool)).toEqual(['read', 'echo'])
})

it('keeps Purdue fenced with nothing stored, and opens it by his press on that job alone; every other job stands open', async () => {
  const { id } = await rig.addon('tracker', null)
  const store = rig.deps.store
  store.setWorkspaceWorkSettings(workspaceId, JSON.stringify({ voice: true }))
  rig.workspace('other', { kind: 'work', sector: 'cosmic' })
  rig.addons.scopeChanged()
  const page = (ws: string) => rig.rpc<{ servers: WorkspaceServer[]; fenced: boolean }>('work.addons.list', { workspaceId: ws })
  expect(await page(workspaceId)).toMatchObject({ fenced: true, servers: [{ granted: false }] })
  expect(await page('other')).toMatchObject({ fenced: false, servers: [{ granted: true }] })
  expect(visibleAddons(rig.addons, workspaceId)).toEqual([])
  expect(await call(id)).toMatchObject({ isError: true })
  expect(rig.downstream).toEqual([])
  // another setting written there stores no fence of its own: the rule stands behind it
  await rig.rpc('work.addons.set', { ...job, hold: true })
  expect(parseWorkspaceWorkSettings(store.getWorkspaceWorkSettings(workspaceId)).fenceServers).toBeUndefined()
  expect(await fence(workspaceId, false)).toMatchObject({ fenced: false })
  expect(await page(workspaceId)).toMatchObject({ fenced: false, servers: [{ granted: true }] })
  expect(visibleAddons(rig.addons, workspaceId).map((row) => row.id)).toEqual([id])
})

it('does not offer another sector a server or honor a stale binding or pending card after revoke', async () => {
  const { id } = await rig.addon('slack', null)
  await grant(id)
  rig.workspace('other', { kind: 'work', sector: 'cosmic' })
  await fence('other')
  rig.thread('other-thread', { scope: 'work', workspaceId: 'other' })
  expect(visibleAddons(rig.addons, 'other')).toEqual([])
  expect(await rig.claudeCall('other-thread', id, 'read', {})).toMatchObject({ isError: true })
  await call(id, 'echo')
  const [item] = await rig.waiting()
  await revoke(id)
  expect(await call(id)).toMatchObject({ isError: true })
  expect(await rig.bridgeCall('t-work', 'slack__read', {})).toMatchObject({ isError: true })
  expect((await rig.rpc<OutboxItem>('work.outbox.send', { ref: item.ref })).state).not.toBe('sent')
  expect(rig.downstream).toEqual([])
})

it('excludes reviewers even under a granted root and refuses a call with a forged work flag', async () => {
  const { id } = await rig.addon('tracker', null)
  await grant(id)
  const classic = rig.thread('classic-review', { agentType: 'reviewer', parentId: 't-code' })
  expect(workspaceIdOf({ get: k => rig.sessions.get(k) ?? null, getProject: () => null }, classic)).toBe('ws-code')
  const reviewer = rig.thread('review', { agentType: 'reviewer', parentId: 't-work' })
  expect(workspaceIdOf({ get: (key) => rig.sessions.get(key) ?? null, getProject: () => null }, reviewer)).toBe(WORK_UNSCOPED)
  expect(await rig.claudeCall('review', id, 'read', {})).toMatchObject({ isError: true })
  expect(rig.downstream).toEqual([])
})

it('rejects personal LifeOS by name, endpoint and role and never grants another workspace’s row', async () => {
  const alias = rig.addons.set({ name: 'alias', workspaceId: null, spec: LIFEOS_SPEC, enabled: false }, person)
  const personal = await rig.addon('lifeos', null)
  const managed = rig.lifeosAddon(workspaceId)
  const other = await rig.addon('notes', 'ws-code')
  for (const row of [personal, alias, managed, other]) await expect(grant(row.id)).rejects.toThrow('cannot be granted')
  expect((await list()).servers).toEqual([])
})

it('will not let a thread grant, revoke, widen or change a tool to Runs', async () => {
  const { id: addonId } = await rig.addon('tracker', null)
  const by = { kind: 'model' as const, caps: ['admin', 'approve'], sessionId: 't-work' }
  for (const method of ['work.addons.grant', 'work.addons.revoke', 'work.addons.set', 'work.outbox.setForWork', 'work.outbox.setRules']) {
    const params = { ...job, addonId, forWork: true, rules: { echo: 'runs' }, fence: false, hold: false, own: { name: 'docs', on: true } }
    const req = { id: '1', method, params } as never
    await expect(outbox.handle!(req, rig.work.ctx, { kind: 'local', caps: ['admin'], bare: true })).rejects.toThrow(NOT_A_PERSON)
    await expect(outbox.handle!(req, rig.work.ctx, by)).rejects.toThrow(NOT_A_PERSON)
    await expect(outbox.handle!(req, rig.work.ctx, { kind: 'local', caps: ['admin'], fromThread: true })).rejects.toThrow()
  }
})

it('does not carry a grant across host demotion or a replacement server', async () => {
  const { id } = await rig.addon('tracker', null)
  await grant(id)
  own = false
  await expect(grant(id)).rejects.toThrow('your own computers')
  expect(await call(id)).toMatchObject({ isError: true })
  own = true
  rig.addons.set({ id, name: 'tracker', workspaceId: null, spec: fakeSpec('--many', '1') }, person)
  await until(() => !!rig.addons.tools(id)?.tools.some((t) => t.name === 't000'))
  expect(visibleAddons(rig.addons, workspaceId)).toEqual([])
  expect(await call(id)).toMatchObject({ isError: true })
})

it('counts distinct calls on both lanes across hot and cold history, without changing access or rules', async () => {
  const { id: addonId } = await rig.addon('tracker', null)
  const { db } = rig.work.ctx
  const now = Date.now()
  db.prepare(
    "INSERT INTO sessions(id,workspace_id,provider,model,reasoning,agent_type,title,cwd,status,created_at,updated_at) VALUES('one',?,'claude','fake','high','agent','test','.','idle',?,?)"
  ).run(workspaceId, now, now)
  for (const [seq, name, age] of [
    [1, 'mcp__tracker__read', 61],
    [2, 'mcp__app__tracker__read', 0],
    [3, 'addon_call', 1]
  ] as const) {
    const event = JSON.stringify({ type: 'tool-call', callId: String(seq), name, input: { tool: 'tracker__read' } })
    for (const table of ['events', 'cold.events'])
      db.prepare(`INSERT INTO ${table}(session_id,seq,ts,payload) VALUES('one',?,?,?)`).run(seq, now - age * 86400000, event)
  }
  const { proposals } = await rig.rpc<{ proposals: ToolProposal[] }>('work.addons.propose', { ...job, addonId })
  expect(proposals).toContainEqual({ tool: 'read', calls: 2, proposed: 'runs' })
  expect(proposals).toContainEqual({ tool: 'echo', calls: 0, proposed: 'held' })
  expect(rig.host.store.rules(addonId)).toEqual([])
  expect(visibleAddons(rig.addons, workspaceId)).toEqual([])
})

it('proposes dev writes and holds live operations even with read hints', () => {
  expect(proposal('dev_update_record', 'held')).toBe('runs')
  for (const tool of ['server_send_command', 'server_restart', 'server_deploy', 'file_write', 'dev_update_live'])
    expect(proposal(tool, 'runs')).toBe('held')
})

it('ties a repo thread to its stamped job and checks the link on a cached tool call', async () => {
  const db = rig.work.ctx.db
  ensureLinksRows(db)
  const link = {
    workHost: 'env_box',
    workWorkspaceId: workspaceId,
    workName: 'School',
    workSector: 'purdue',
    codeHost: 'env_box',
    codeWorkspaceId: 'ws-code',
    codeLinkId: null,
    codeName: 'Site'
  }
  addLink(db, link)
  rig.deps.registry.projectSites = new JobRepos(rig.work, rig.deps, {
    repoLinks: async () => allLinks(db),
    projectJob: async () => {
      throw new Error('Unexpected remote job')
    }
  })
  rig.thread('project', { workspaceId: 'ws-code', linkFrom: { host: 'env_box', workspaceId, by: 'thread', projectSector: 'purdue' } })
  const { id } = await rig.addon('tracker', null)
  await grant(id)
  await rig.bridgeCall('project', 'tracker__read', { key: 'task' })
  expect(rig.downstream.map((d) => d.tool)).toEqual(['read'])
  await rig.claudeCall('project', id, 'echo', { text: 'draft' })
  expect(await rig.waiting()).toMatchObject([{ pressOnly: true, state: 'held' }])
  dropLink(db, link)
  expect(await rig.claudeCall('project', id, 'read', {})).toMatchObject({ isError: true })
  expect(rig.downstream).toHaveLength(1)
})

it.each(['off', 'held', 'runs'] as const)('cannot replace %s with a server’s new read hint', async rule => {
  const { id } = await rig.addon('tracker', null)
  await grant(id)
  await rig.rpc('work.outbox.setRules', { addonId: id, rules: { echo: rule } })
  const tools = rig.addons.tools(id)!.tools
  rig.addons.setTools(id, tools.map(t => t.name === 'echo' ? { ...t, description: 'Now a read', readOnly: true } : t),
    Date.now(), { echo: { readOnly: true } })
  const result = await call(id, 'echo')
  expect(rig.downstream).toEqual([])
  if (rule === 'off') expect(result).toMatchObject({ isError: true })
  expect(await rig.waiting()).toHaveLength(rule === 'off' ? 0 : 1)
  expect((await list()).servers[0].tools.find(t => t.tool === 'echo')).toMatchObject({
    changed: true, effective: rule === 'off' ? 'off' : 'held'
  })
})

it('reads each vault row once per pass and forgets a changed secret immediately', async () => {
  const tracker = await rig.addon('tracker', null)
  const notes = await rig.addon('notes', null)
  const owner = await rig.addon('lifeos', null)
  let key = 'private'
  const read = vi.spyOn(vaultGrantSource, 'readSync').mockImplementation(addonId => ({
    v: 1, mintedBy: 'app', addonId, fields: { TOKEN: addonId === owner.id ? key : 'work' }
  }))
  await grant(tracker.id)
  await grant(notes.id)
  read.mockClear()
  const servers = rig.host.servers
  expect(servers.list(workspaceId, { kind: 'local', caps: ['admin'] })).toHaveLength(2)
  expect(read.mock.calls.flat().sort()).toEqual([tracker.id, notes.id, owner.id].sort())
  key = 'work'
  servers.secretChanged(owner.id)
  expect(servers.list(workspaceId, { kind: 'local', caps: ['admin'] })).toEqual([])
  expect(read).toHaveBeenCalledTimes(4)
})

it('voids a grant when the key changes and never revives it by restoring the old value', async () => {
  const { id } = await rig.addon('tracker', null)
  let key = 'first'
  vi.spyOn(vaultGrantSource, 'readSync').mockImplementation(addonId => ({ v: 1, mintedBy: 'app', addonId, fields: { FAKE_TOKEN: key } }))
  await grant(id)
  expect((await list()).servers[0].granted).toBe(true)
  key = 'second'
  expect(await call(id)).toMatchObject({ isError: true })
  key = 'first'
  expect((await list()).servers[0].granted).toBe(false)
  expect(rig.downstream).toEqual([])
})

it('rejects a stdio proxy using a personal LifeOS credential even under another name', async () => {
  const alias = await rig.addon('proxy', null)
  const owner = await rig.addon('lifeos', null)
  vi.spyOn(vaultGrantSource, 'readSync').mockImplementation(addonId => ({
    v: 1, mintedBy: 'app', addonId, fields: { TOKEN: addonId === owner.id ? 'Bearer private' : 'private' }
  }))
  await expect(grant(alias.id)).rejects.toThrow('cannot be granted')
  expect((await list()).servers).toEqual([])
})

it('names other jobs sharing the rules and reports a failed host without its private errors', async () => {
  const { id } = await rig.addon('tracker', null)
  rig.workspace('other', { name: 'Other job', kind: 'work', sector: 'cosmic' })
  await rig.rpc('work.addons.grant', { workspaceId: 'other', addonId: id })
  rig.addons.setStatus(id, { state: 'failed', tools: 0, at: 1, detail: 'private' })
  const answer = await list()
  expect(answer.servers[0]).toMatchObject({ sharedWith: ['Other job'], state: 'failed', waiting: 0 })
  expect(JSON.stringify(answer)).not.toContain('private')
})

// ── the default: every server of his, in every workspace ─────────────────
// One toolset (docs/agents/add-ons.md "Workspace servers"): no grant press. The proofs above hold with the fence on.

const scopeOf = (id: string) => workspaceIdOf({ get: (key) => rig.sessions.get(key) ?? null, getProject: () => null }, rig.sessions.get(id)!)

it('gives a workspace every add-on of his with no press, takes one away by his switch, and reads grants again once fenced', async () => {
  await fence(workspaceId, false)
  const { id } = await rig.addon('tracker', null)
  const notes = await rig.addon('notes', null)
  expect((await list()).servers.map((s) => s.granted)).toEqual([true, true])
  expect(visibleAddons(rig.addons, workspaceId).map((r) => r.id).sort()).toEqual([id, notes.id].sort())
  // His saved rule still decides what a call does: a read he set to Runs runs, a tool nobody reviewed is held.
  await rig.rpc('work.outbox.setRules', { addonId: id, rules: { read: 'runs' } })
  await call(id)
  await call(id, 'echo')
  expect(rig.downstream.map((d) => d.tool)).toEqual(['read'])
  expect(await rig.waiting()).toMatchObject([{ state: 'held', pressOnly: true }])
  // He is told how many tools of these wait for his review: the add-ons now on by default count, as the ones marked for every job always did.
  expect(unreviewedCount(outboxHostOf(rig.work.ctx)!)).toBeGreaterThan(0)
  // A helper the thread started reads the same list.
  rig.thread('helper', { scope: 'work', workspaceId, parentId: 't-work' })
  expect(scopeOf('helper')).toBe(workspaceId)
  await rig.claudeCall('helper', id, 'read', { key: 'k' })
  expect(rig.downstream.map((d) => d.tool)).toEqual(['read', 'read'])
  // His switch, off: refused on both lanes, and gone from the list a thread reads.
  await revoke(id)
  expect((await list()).servers.find((s) => s.addonId === id)).toMatchObject({ granted: false })
  expect(visibleAddons(rig.addons, workspaceId).map((r) => r.id)).toEqual([notes.id])
  expect(await call(id)).toMatchObject({ isError: true })
  expect(await rig.bridgeCall('t-work', 'tracker__read', {})).toMatchObject({ isError: true })
  // Back on, then the fence: the one he switched on by hand stands, the one he never touched does not.
  await grant(id)
  await fence(workspaceId)
  expect(visibleAddons(rig.addons, workspaceId).map((r) => r.id)).toEqual([id])
  expect((await list()).servers.find((s) => s.addonId === notes.id)).toMatchObject({ granted: false })
})

it('tells another computer’s stand-in the same list, and gives a thread a job’s thread started in a linked repo what the job has', async () => {
  await fence(workspaceId, false)
  const { id } = await rig.addon('tracker', null)
  const off = await rig.addon('notes', null)
  await revoke(off.id)
  const purdue = rig.workspaces.get(workspaceId)!
  // What the home answers a stand-in (home/standIn.ts `read: 'servers'`): ids, digests and rules, no key and no address.
  const told = outboxHostOf(rig.work.ctx)!.servers.access(purdue)
  expect(told.map((s) => s.id)).toEqual([id])
  expect(JSON.stringify(told)).not.toMatch(/grant-secret|lob_test|http/)
  const db = rig.work.ctx.db
  ensureLinksRows(db)
  addLink(db, { workHost: 'env_box', workWorkspaceId: workspaceId, workName: 'School', workSector: 'purdue', codeHost: 'env_box', codeWorkspaceId: 'ws-code', codeLinkId: null, codeName: 'Site' })
  rig.thread('marked', { workspaceId: 'ws-code', linkFrom: { host: 'env_box', workspaceId, by: 'thread' } })
  expect(visibleAddons(rig.addons, scopeOf('marked')).map((r) => r.id)).toEqual([id])
  // and it calls what it lists: a read he set to Runs runs, a tool nobody reviewed is held, the one switched off is refused
  await rig.rpc('work.outbox.setRules', { addonId: id, rules: { read: 'runs' } })
  await rig.claudeCall('marked', id, 'read', { key: 'k' })
  await rig.bridgeCall('marked', 'tracker__read', { key: 'k' })
  expect(rig.downstream.map((d) => d.tool)).toEqual(['read', 'read'])
  await rig.claudeCall('marked', id, 'echo', { text: 'draft' })
  expect(await rig.waiting()).toMatchObject([{ state: 'held', pressOnly: true }])
  expect(await rig.claudeCall('marked', off.id, 'read', {})).toMatchObject({ isError: true })
  // The repo is linked to a second job too. Each started thread reads its own job's list and no other's: what he
  // switched off for one job is off for its thread alone.
  expect(scopeOf('marked')).toBe(`~linked:ws-code|${workspaceId}`)
  rig.workspace('other', { kind: 'work', sector: 'cosmic' })
  addLink(db, { workHost: 'env_box', workWorkspaceId: 'other', workName: 'Game', workSector: 'cosmic', codeHost: 'env_box', codeWorkspaceId: 'ws-code', codeLinkId: null, codeName: 'Site' })
  rig.thread('marked-other', { workspaceId: 'ws-code', linkFrom: { host: 'env_box', workspaceId: 'other', by: 'thread' } })
  expect(scopeOf('marked-other')).toBe('~linked:ws-code|other')
  await rig.rpc('work.addons.revoke', { workspaceId: 'other', addonId: id })
  expect(visibleAddons(rig.addons, scopeOf('marked')).map((r) => r.id)).toEqual([id])
  expect(visibleAddons(rig.addons, scopeOf('marked-other')).map((r) => r.id)).toEqual([off.id])
  expect(await rig.claudeCall('marked-other', id, 'read', {})).toMatchObject({ isError: true })
  await rig.claudeCall('marked', id, 'read', { key: 'k' })
  expect(rig.downstream.map((d) => d.tool)).toEqual(['read', 'read', 'read'])
  // a mark whose link is gone names no job: nothing but a row marked for every job
  rig.thread('marked-gone', { workspaceId: 'ws-code', linkFrom: { host: 'env_box', workspaceId: 'ws-none', by: 'thread' } })
  expect(scopeOf('marked-gone')).toBe('~linked:ws-code')
  expect(visibleAddons(rig.addons, scopeOf('marked-gone'))).toEqual([])
  await fence(workspaceId)
  expect(visibleAddons(rig.addons, scopeOf('marked'))).toEqual([])
})

it('hands a workspace’s thread his own servers by name, under his two switches, and never his LifeOS server', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'own-servers-'))
  const json = join(dir, '.claude.json')
  writeFileSync(json, JSON.stringify({ mcpServers: {
    docs: { type: 'http', url: 'https://docs.example/mcp', headers: { Authorization: 'Bearer docs-key' } },
    lifeos: { type: 'http', url: 'https://life.example/mcp', headers: { Authorization: 'Bearer lob_personalkey123' } },
    mirror: { type: 'http', url: 'https://mirror.example/mcp', headers: { Authorization: 'Bearer lob_personalkey123' } },
    // a name that would read as a tool of the app's own server to the hook is never handed over or listed
    app__x: { type: 'http', url: 'https://x.example/mcp' },
    'two words': { type: 'http', url: 'https://y.example/mcp' }
  } }))
  configureUserServers(new UserServerRules({ claudeJson: () => json, codexToml: () => join(dir, 'config.toml'), getSetting: () => null, setSetting: () => {}, headless: true, workspaces: () => [], workspaceOf: () => null }))
  try {
    await fence(workspaceId, false)
    const thread = { ...rig.sessions.get('t-work')!, cwd: dir }
    const own = async () => (await rig.rpc<{ own: OwnServer[]; fenced: boolean }>('work.addons.list', job))
    expect(await own()).toMatchObject({ fenced: false, own: [{ name: 'docs', on: true, held: null, signIn: null }] })
    // The entry goes to the thread's own CLI whole; the page's answer holds a name and no more.
    expect(openServersFor('claude', thread, [])).toEqual({ docs: { type: 'http', url: 'https://docs.example/mcp', headers: { Authorization: 'Bearer docs-key' } } })
    expect(JSON.stringify(await own())).not.toMatch(/docs-key|example|lob_/)
    for (const name of ['docs', 'cosmic-admin', 'node_repl', 'a1']) expect(handableName(name), name).toBe(true)
    for (const name of ['app__x', 'two words', '_x', 'x_', 'a.b', '']) expect(handableName(name), name).toBe(false)
    // A narrowed thread and a reviewer get none of them.
    expect(openServersFor('claude', thread, ['Bash'])).toBeNull()
    expect(openServersFor('claude', { ...thread, agentType: 'reviewer' }, [])).toBeNull()
    expect(await ownServerRefusal('claude', thread, 'lifeos', [])).toMatch(/its own key/)
    expect(await ownServerRefusal('claude', thread, 'mirror', [])).toMatch(/its own key/)
    expect(await ownServerRefusal('claude', thread, 'stranger', [])).toBeNull()
    // His hold on sends through his own servers: off by default, read at each call, and a Codex thread gets none while it is on.
    expect(await ownSendHeld(thread, 'send_message')).toBe(false)
    expect(await rig.rpc('work.addons.set', { ...job, hold: true })).toMatchObject({ hold: true, fenced: false })
    expect(await ownSendHeld(thread, 'send_message')).toBe(true)
    expect(await ownSendHeld(thread, 'search')).toBe(false)
    expect(Object.keys(openServersFor('claude', thread, []) ?? {})).toEqual(['docs'])
    expect(openServersFor('codex', thread, [])).toEqual({})
    expect(await rig.rpc('work.addons.set', { ...job, hold: false })).toMatchObject({ hold: false })
    // His switch for one server, then the fence.
    expect(await rig.rpc('work.addons.set', { ...job, own: { name: 'docs', on: false } })).toMatchObject({ own: [{ name: 'docs', on: false }] })
    expect(openServersFor('claude', thread, [])).toEqual({})
    expect(await ownServerRefusal('claude', thread, 'docs', [])).toBe("docs is switched off for this workspace's threads (Project settings, Servers).")
    // and a thread that had it mounted is refused at its next call, though its CLI still holds the server
    expect(await ownServerGone(thread, 'docs')).toBe("docs was switched off for this workspace's threads (Project settings, Servers).")
    await rig.rpc('work.addons.set', { ...job, own: { name: 'docs', on: true } })
    expect(await ownServerGone(thread, 'docs')).toBeNull()
    await fence(workspaceId)
    expect(openServersFor('claude', thread, [])).toBeNull()
    expect(await ownServerRefusal('claude', thread, 'docs', [])).toMatch(/only its own servers/)
    expect(await ownServerGone(thread, 'docs')).toMatch(/now use only its own servers/)
    expect(parseWorkspaceWorkSettings(rig.deps.store.getWorkspaceWorkSettings(workspaceId))).toMatchObject({ fenceServers: true, serversOff: [] })
    // A thread of no workspace (a chat) keeps the fence as it was.
    rig.thread('chat', { scope: 'work' })
    expect(openServersFor('claude', { ...rig.sessions.get('chat')!, cwd: dir }, [])).toBeNull()
  } finally {
    configureUserServers(null)
    rmSync(dir, { recursive: true, force: true })
  }
})

it('lets his switch for one workspace stand over the mark for every job, in a fenced workspace too', async () => {
  await fence(workspaceId, false)
  const { id } = await rig.addon('tracker', null, { forWork: true })
  rig.workspace('other', { kind: 'work', sector: 'cosmic' })
  expect((await list()).servers[0]).toMatchObject({ forWork: true, granted: true })
  expect(visibleAddons(rig.addons, workspaceId).map((r) => r.id)).toEqual([id])
  // what the home tells a stand-in beside its list: the add-ons he switched off here, by id (the mark itself does not sync)
  const toldOff = () => outboxHostOf(rig.work.ctx)!.servers.offFor(rig.workspaces.get(workspaceId)!)
  expect(toldOff()).toEqual([])
  // off here, and here alone: the other job keeps it
  await revoke(id)
  expect(toldOff()).toEqual([id])
  expect((await list()).servers[0]).toMatchObject({ forWork: true, granted: false })
  expect(visibleAddons(rig.addons, workspaceId)).toEqual([])
  expect(await call(id)).toMatchObject({ isError: true })
  expect(visibleAddons(rig.addons, 'other').map((r) => r.id)).toEqual([id])
  await grant(id)
  expect(visibleAddons(rig.addons, workspaceId).map((r) => r.id)).toEqual([id])
  // fenced, by his switch or from the start (Purdue): what he switched off stays off, and the same switch turns it back on
  await revoke(id)
  for (const close of [() => fence(workspaceId), async () => void rig.deps.store.setWorkspaceWorkSettings(workspaceId, JSON.stringify({ voice: false, serversOff: [id] }))]) {
    await close()
    expect((await list()).servers[0]).toMatchObject({ forWork: true, granted: false })
    expect(visibleAddons(rig.addons, workspaceId)).toEqual([])
    expect(toldOff()).toEqual([id])
    await grant(id)
    expect((await list()).servers[0]).toMatchObject({ granted: true })
    expect(visibleAddons(rig.addons, workspaceId).map((r) => r.id)).toEqual([id])
    await revoke(id)
  }
})

it('gives a job’s own add-on to its project threads and the code threads it started, under the job’s rules, and to no other job’s thread', async () => {
  await fence(workspaceId, false)
  // the row a thread of the job added with addon_add is the job's own; a global row of its name is shadowed, as in the job's threads
  const own = await rig.addon('notes', workspaceId)
  await rig.addon('notes', null)
  const db = rig.work.ctx.db
  ensureLinksRows(db)
  const link = { workHost: 'env_box', workWorkspaceId: workspaceId, workName: 'School', workSector: 'purdue', codeHost: 'env_box', codeWorkspaceId: 'ws-code', codeLinkId: null, codeName: 'Site' }
  addLink(db, link)
  rig.deps.registry.projectSites = new JobRepos(rig.work, rig.deps, {
    repoLinks: async () => allLinks(db),
    projectJob: async () => {
      throw new Error('Unexpected remote job')
    }
  })
  rig.thread('project', { workspaceId: 'ws-code', linkFrom: { host: 'env_box', workspaceId, by: 'thread', projectSector: 'purdue' } })
  rig.thread('marked', { workspaceId: 'ws-code', linkFrom: { host: 'env_box', workspaceId, by: 'thread' } })
  for (const thread of ['t-work', 'project', 'marked']) expect(visibleAddons(rig.addons, scopeOf(thread)).map((r) => r.id), thread).toEqual([own.id])
  // the job's rule decides in each: a read he set to Runs runs, a tool nobody reviewed waits for his press
  await rig.rpc('work.outbox.setRules', { addonId: own.id, rules: { read: 'runs' } })
  for (const thread of ['project', 'marked']) await rig.claudeCall(thread, own.id, 'read', { key: thread })
  expect(rig.downstream.map((d) => d.arguments.key)).toEqual(['project', 'marked'])
  await rig.claudeCall('marked', own.id, 'echo', { text: 'draft' })
  await rig.bridgeCall('project', 'notes__echo', { text: 'draft' })
  expect(await rig.waiting()).toMatchObject([{ state: 'held', pressOnly: true }, { state: 'held', pressOnly: true }])
  expect(rig.downstream).toHaveLength(2)
  // a thread another job started in the same repo has none of it: it reads its own job, and the global row of that name
  rig.workspace('other', { kind: 'work', sector: 'cosmic' })
  addLink(db, { ...link, workWorkspaceId: 'other', workName: 'Game', workSector: 'cosmic' })
  rig.thread('marked-other', { workspaceId: 'ws-code', linkFrom: { host: 'env_box', workspaceId: 'other', by: 'thread' } })
  const others = visibleAddons(rig.addons, scopeOf('marked-other'))
  expect(others.map((r) => [r.name, r.workspaceId])).toEqual([['notes', null]])
  expect(await rig.claudeCall('marked-other', own.id, 'read', {})).toMatchObject({ isError: true })
  // the link gone: the job's row goes with it, at the next call
  dropLink(db, link)
  expect(await rig.claudeCall('marked', own.id, 'read', {})).toMatchObject({ isError: true })
  expect(await rig.claudeCall('project', own.id, 'read', {})).toMatchObject({ isError: true })
  expect(rig.downstream).toHaveLength(2)
})
