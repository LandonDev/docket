import { vaultGrantSource } from '../../addons/grants'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { OutboxItem, ToolProposal, WorkspaceServer } from '@shared/contract-work-outbox'
import { visibleAddons, workspaceIdOf, WORK_UNSCOPED } from '../../addons/scope'
import { addLink, allLinks, dropLink, ensureLinksRows } from '../links/store'
import { JobRepos } from '../repoOpen'
import { outbox, NOT_A_PERSON } from './index'
import { cast, fakeSpec, LIFEOS_SPEC, makeRig, person, until, type Rig } from './rig'
import { proposal } from './workspaceServers'

let rig: Rig
let own: boolean
const workspaceId = 'ws-purdue'
const job = { workspaceId }
const grant = (addonId: string) => rig.rpc('work.addons.grant', { ...job, addonId })
const revoke = (addonId: string) => rig.rpc('work.addons.revoke', { ...job, addonId })
const list = () => rig.rpc<{ servers: WorkspaceServer[] }>('work.addons.list', job)
const call = (id: string, tool = 'read') => rig.claudeCall('t-work', id, tool, { text: 'hello', key: 'k' })
beforeEach(async () => {
  own = true
  rig = await makeRig({ homeRoute: { box: true, ownHost: () => own } })
  cast(rig)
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

it('does not offer another sector a server or honor a stale binding or pending card after revoke', async () => {
  const { id } = await rig.addon('slack', null)
  await grant(id)
  rig.workspace('other', { kind: 'work', sector: 'cosmic' })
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
  for (const method of ['work.addons.grant', 'work.addons.revoke', 'work.outbox.setForWork', 'work.outbox.setRules']) {
    const params = { ...job, addonId, forWork: true, rules: { echo: 'runs' } }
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
