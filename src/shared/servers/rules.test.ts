import { describe, expect, it } from 'vitest'
import { emptyServersState, type ServersMethod, type Server, type ServerActor, type ServerGroup, type ServersState } from '../contract-servers'
import { accessChanges, accessFor, accessOf, afterMove, exactly, hopsOf, judge, movesServer, needsHisPress, passesAfter, setupRefusal, verdictOf, verdictOver } from './rules'

const owner: ServerActor = { who: 'owner', via: 'window' }
const agent: ServerActor = { who: 'agent', sessionId: 't1' }
const groups: ServerGroup[] = [
  { id: 'open', name: 'Open', access: 'free', position: 0 },
  { id: 'shut', name: 'Shut', access: 'off', position: 1 },
  { id: 'plain', name: 'Plain', access: null, position: 2 }
]
const server = (patch: Partial<Server> = {}): Server => ({
  id: 's1', name: 'web', host: '10.0.0.1', port: 22, user: 'root', auth: { by: 'password' }, hasPassword: true, groupId: null, access: null,
  reachFrom: null, via: null, startIn: null, facts: null, position: 0, createdBy: owner, createdAt: 1, updatedAt: 1, ...patch
})

describe('access', () => {
  it("is the server's own, else its group's, else Ask", () => {
    expect(accessOf(server(), groups)).toBe('ask')
    expect(accessOf(server({ groupId: 'open' }), groups)).toBe('free')
    expect(accessOf(server({ groupId: 'open', access: 'off' }), groups)).toBe('off')
    expect(accessOf(server({ groupId: 'plain' }), groups)).toBe('ask')
    expect(accessOf(server({ groupId: 'gone' }), groups)).toBe('ask')
  })

  it('judges an agent by it and never him', () => {
    expect(verdictOf(owner, 'run', 'off')).toBe('run')
    expect(verdictOf(agent, 'look', 'off')).toBe('refuse')
    expect(verdictOf(agent, 'look', 'ask')).toBe('run')
    for (const act of ['run', 'type', 'read', 'write', 'transfer', 'key', 'link', 'web'] as const) {
      expect([act, verdictOf(agent, act, 'ask')]).toEqual([act, 'wait'])
      expect([act, verdictOf(agent, act, 'free')]).toEqual([act, 'run'])
      expect([act, verdictOf(agent, act, 'off')]).toEqual([act, 'refuse'])
    }
  })

  it('takes the strictest answer over several servers', () => {
    expect(verdictOver(agent, 'transfer', ['free', 'free'])).toBe('run')
    expect(verdictOver(agent, 'transfer', ['free', 'ask'])).toBe('wait')
    expect(verdictOver(agent, 'transfer', ['ask', 'off'])).toBe('refuse')
  })
})

describe('his press', () => {
  const state = { servers: [server({ groupId: 'open', access: 'ask' }), server({ id: 's2', access: 'free' })], groups }
  const set = (of: { at: 'server' | 'group'; id: string }, access: 'off' | 'ask' | 'free' | null) => needsHisPress('servers.access.set', { of, access }, state)

  it('is needed to raise access, never to lower it', () => {
    expect(set({ at: 'server', id: 's1' }, 'free')).toBe(true)
    expect(set({ at: 'server', id: 's1' }, 'off')).toBe(false)
    expect(set({ at: 'server', id: 's2' }, 'ask')).toBe(false)
    expect(set({ at: 'group', id: 'shut' }, 'ask')).toBe(true)
    expect(set({ at: 'group', id: 'open' }, null)).toBe(false)
  })

  it('is needed where following the group again would raise it', () => {
    expect(set({ at: 'server', id: 's1' }, null)).toBe(true)
    expect(set({ at: 'server', id: 's2' }, null)).toBe(false)
    expect(accessChanges({ of: { at: 'server', id: 's1' }, access: null }, state.servers, groups)).toEqual([{ was: 'ask', to: 'free' }])
  })

  it('is needed for each of his own methods and no other', () => {
    expect(needsHisPress('servers.keys.remove', { id: 'k' }, state)).toBe(true)
    expect(needsHisPress('servers.secret.set', {}, state)).toBe(true)
    expect(needsHisPress('servers.keys.install', {}, state)).toBe(false)
    expect(needsHisPress('servers.save', {}, state)).toBe(false)
  })
})

describe("an agent's setup", () => {
  it('may not raise access by moving a server into a freer group', () => {
    expect(setupRefusal(agent, server(), { groupId: 'open' }, groups)).toMatch(/more access/)
    expect(setupRefusal(agent, null, { groupId: 'open' }, groups)).toMatch(/more access/)
    expect(setupRefusal(agent, server({ access: 'ask' }), { groupId: 'open' }, groups)).toBeNull()
    expect(setupRefusal(agent, server(), { groupId: 'shut' }, groups)).toBeNull()
    expect(setupRefusal(agent, server({ groupId: 'shut' }), { groupId: null }, groups)).toMatch(/more access/)
    expect(setupRefusal(owner, server(), { groupId: 'open' }, groups)).toBeNull()
  })

  it('that points a server elsewhere drops the password and Run freely', () => {
    expect(movesServer(server(), { name: 'x', port: 22 })).toBe(false)
    expect(movesServer(server(), { host: '10.6.6.6' })).toBe(true)
    expect(afterMove(server({ access: 'free' }), groups)).toEqual({ access: 'ask', hasPassword: false, facts: null })
    expect(afterMove(server({ groupId: 'open' }), groups).access).toBe('ask')
    expect(afterMove(server({ groupId: 'shut' }), groups).access).toBeNull()
  })
})

describe('the one decision on a call', () => {
  const state: ServersState = {
    ...emptyServersState({ state: 'ready', why: null, build: null, updateWaits: false, startedAt: 1 }),
    groups,
    servers: [server(), server({ id: 's2', name: 'db', groupId: 'open' }), server({ id: 's3', name: 'old', access: 'off' }), server({ id: 's4', name: 'inner', access: 'free', via: 's3' })]
  }
  const run = (serverId: string, by: ServerActor = agent) => judge({ method: 'servers.run', params: { serverId, command: 'uptime', folder: '/srv' }, by }, state)

  it('lets him run anything and an agent what access says', () => {
    expect(run('s3', owner).verdict).toBe('run')
    expect(run('s1')).toEqual({ verdict: 'wait', act: 'run', serverIds: ['s1'], exactly: 'cd /srv\nuptime' })
    expect(run('s2').verdict).toBe('run')
    expect(run('s3')).toMatchObject({ verdict: 'refuse', error: { code: 'agents-off' } })
  })

  it('lets a thread he allowed on a server act there, on that server alone, and never past Off', () => {
    const run = (serverId: string, sessionId = 't1') => judge({ method: 'servers.run', params: { serverId, command: 'ls' }, by: { who: 'agent', sessionId } }, { ...state, passes: ['s1', 's3'].map((id) => ({ id: `p-${id}`, sessionId: 't1', serverId: id, at: 1 })) }).verdict
    expect([run('s1'), run('s1', 't2'), run('s3')]).toEqual(['run', 'wait', 'refuse'])
    expect(passesAfter({ at: 'server', id: 's1' }, { servers: state.servers, passes: [{ id: 'p', sessionId: 't1', serverId: 's1', at: 1 }] })).toEqual([])
  })

  it('keeps a server from the threads of every job but the ones he picked, its group first', () => {
    const by = (jobs?: string[]): ServerActor => ({ who: 'agent', sessionId: 't1', jobs })
    const kept = groups.map((g) => ({ ...g, jobs: ['job_a'] }))
    expect(accessFor(by(['job_a', 'x']), server({ groupId: 'open' }), kept)).toBe('free')
    expect([by([]), by(), by(['job_b'])].map((b) => accessFor(b, server({ groupId: 'open' }), kept))).toEqual(['off', 'off', 'off'])
    expect(accessFor(by(['job_b']), server({ groupId: 'open', jobs: ['job_b'] }), kept)).toBe('free')
    expect(accessFor(owner, server({ groupId: 'open' }), kept)).toBe('free')
    expect(judge({ method: 'servers.jobs.set', params: { of: { at: 'server', id: 's1' }, jobs: null }, by: agent }, state).verdict).toBe('refuse')
    // out of a group kept to one job is a raise too
    expect(setupRefusal(agent, server({ groupId: 'open' }), { groupId: null }, kept)).toMatch(/more jobs/)
  })

  it('keeps a machine that is Off shut to a thread that adds it again or points another at it', () => {
    const rows: ServersState = { ...state, servers: [server({ host: 'Db.example', port: 2222, access: 'off' }), server({ id: 's2', host: 'other', port: 2222 })] }
    const save = (by: ServerActor, id: string | undefined, patch: object) => judge({ method: 'servers.save', params: { ...(id ? { id } : {}), patch }, by }, rows).verdict
    expect(save(agent, undefined, { host: 'db.example', port: 2222, user: 'root' })).toBe('refuse')
    expect(save(agent, 's2', { host: 'db.example' })).toBe('refuse')
    expect(save(agent, undefined, { host: 'db.example', user: 'root' })).toBe('run')
    expect(save(agent, 's2', { name: 'x' })).toBe('run')
    expect(save(owner, undefined, { host: 'db.example', port: 2222, user: 'root' })).toBe('run')
  })

  it('refuses a server reached through one that is Off, and ends a loop of hops', () => {
    expect(run('s4')).toMatchObject({ verdict: 'refuse', error: { code: 'agents-off', facts: { on: 'old' } } })
    expect(hopsOf({ id: 'a', via: 'b' }, [{ id: 'a', via: 'b' }, { id: 'b', via: 'c' }, { id: 'c', via: 'b' }])).toEqual(['b', 'c'])
  })

  it('counts every server a key is on when it is replaced: where it was installed, and where a server only signs in with it', () => {
    const key = { id: 'k', installs: [{ serverId: 's2', user: 'root', at: 1 }] } as ServersState['keys'][number]
    const replace = (used: ServersState['servers']) => judge({ method: 'servers.keys.replace', params: { id: 'k' }, by: agent }, { ...state, keys: [key], servers: used })
    expect(replace(state.servers).verdict).toBe('run')
    const uses = (id: string) => state.servers.map((s) => (s.id === id ? { ...s, auth: { by: 'key' as const, keyId: 'k' } } : s))
    expect(replace(uses('s1'))).toMatchObject({ verdict: 'wait', serverIds: ['s1', 's2'] })
    expect(replace(uses('s3'))).toMatchObject({ verdict: 'refuse', error: { code: 'agents-off' } })
  })

  it('takes the strictest of the ends of a copy', () => {
    const copy = (from: string, to: string) => judge({ method: 'servers.transfers.start', params: { from: [{ at: 'server', serverId: from, file: '/a' }], to: { at: 'server', serverId: to, file: '/b' } }, by: agent }, state)
    expect(copy('s2', 's2').verdict).toBe('run')
    expect(copy('s2', 's1')).toMatchObject({ verdict: 'wait', exactly: 'Copy db:/a\nto web:/b' })
    expect(copy('s2', 's3').verdict).toBe('refuse')
  })

  it('has a thread ask for his own acts, whatever the access, and refuses the ones it may not', () => {
    const asked = (method: ServersMethod, params: unknown) => judge({ method, params, by: agent }, state)
    expect(asked('servers.access.set', { of: { at: 'server', id: 's1' }, access: 'free' })).toEqual({ verdict: 'wait', act: 'owner', serverIds: ['s1'], exactly: 'Set web (root@10.0.0.1) to Run freely' })
    expect(asked('servers.remove', { id: 's2' })).toMatchObject({ verdict: 'wait', act: 'owner', serverIds: ['s2'] })
    expect(asked('servers.save', { id: 's1', patch: { groupId: 'open' } })).toMatchObject({ verdict: 'wait', act: 'owner', exactly: 'Change web (root@10.0.0.1): group Open' })
    expect(asked('servers.hostKey.accept', { serverId: 's1', fingerprint: 'SHA256:new' })).toMatchObject({ act: 'owner', exactly: expect.stringContaining('now SHA256:new') })
    expect(asked('servers.secret.ask', { of: { at: 'server', id: 's2' } })).toMatchObject({ verdict: 'wait', act: 'secret', exactly: 'The password for db (root@10.0.0.1)' })
    expect(asked('servers.keys.remove', { id: 'k' })).toMatchObject({ verdict: 'wait', act: 'owner', serverIds: [] })
    // a server that is Off to it stays out of reach of an ask too
    expect(asked('servers.access.set', { of: { at: 'server', id: 's3' }, access: 'free' })).toMatchObject({ verdict: 'refuse', error: { code: 'agents-off' } })
    for (const m of ['servers.secret.set', 'servers.keys.import', 'servers.waits.decide', 'servers.import.take', 'servers.service.restart'] as const) expect(asked(m, {})).toMatchObject({ verdict: 'refuse', error: { code: 'his-press' } })
  })

  it('asks once for a command on several servers, and takes the strictest', () => {
    const each = (serverIds: string[]) => judge({ method: 'servers.run.each', params: { serverIds, command: 'uptime' }, by: agent }, state)
    expect(each(['s2']).verdict).toBe('run')
    expect(each(['s1', 's2'])).toMatchObject({ verdict: 'wait', act: 'run', serverIds: ['s1', 's2'], exactly: 'On web, db, 2 at a time:\nuptime' })
    expect(each(['s2', 's3'])).toMatchObject({ verdict: 'refuse', error: { facts: { on: 'old' } } })
  })

  it("takes his press only when the host says how it was proved, and never an agent's", () => {
    const remove = (by: ServerActor) => judge({ method: 'servers.remove', params: { id: 's1' }, by }, state).verdict
    expect([remove(owner), remove({ who: 'owner', via: null }), remove({ who: 'service' }), remove(agent)]).toEqual(['run', 'refuse', 'refuse', 'wait'])
    expect(judge({ method: 'servers.access.set', params: { of: { at: 'server', id: 's1' }, access: 'off' }, by: agent }, state).verdict).toBe('run')
  })

  it('shows what would run whole, however long', () => {
    const command = `echo ${'x'.repeat(5000)}; rm -rf /`
    expect(exactly('servers.run', { serverId: 's1', command }, state)).toBe(command)
    expect(exactly('servers.files.write', { serverId: 's1', file: '/a', data: 'aGVsbG8=', base: null }, state)).toBe('Make /a (5 bytes)\nhello')
    // what is no text shows its size alone
    expect(exactly('servers.files.write', { serverId: 's1', file: '/a', data: '/w==', base: 'v1' }, state)).toBe('Change /a (1 bytes)')
  })
})
