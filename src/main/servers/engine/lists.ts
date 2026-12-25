import type { Server, ServerActor, ServerGroup, ServerHostKey, ServerPatch, ServersState, ServerTest } from '@shared/contract-servers'
import { accessOf, afterMove, behind, hopsOf, jobsOf, movesServer, neededBy, outdatesAsks, passesAfter } from '@shared/servers/rules'
import { hides, pieces } from '@shared/servers/oddText'
import { webClosed } from '@shared/servers/web'
import { asServersError, ServersError } from '@shared/servers/words'
import type { PartHandlers, ServiceCtx } from '../parts'
import { insideOf } from './inside'

/** The list and what he does to it: servers, groups, access, tests, host keys, the record (docs/agents/servers.md "1. Service engine"). */

const serverOf = (svc: ServiceCtx, id: string): Server => {
  const server = svc.state().servers.find((s) => s.id === id)
  if (!server) throw new ServersError('not-found', { what: 'such server' })
  return server
}
const groupOf = (svc: ServiceCtx, id: string): ServerGroup => {
  const group = svc.state().groups.find((g) => g.id === id)
  if (!group) throw new ServersError('not-found', { what: 'such group' })
  return group
}
/** A list sent from home is changed at home: here it would last until home's next word. */
const ownList = (svc: ServiceCtx): void => {
  if (insideOf(svc).mirrored()) throw new ServersError('failed', { what: 'That change', detail: 'this list is kept on another computer' })
}

/** What a patch may name: rows that are there, and no way round in a ring. */
function checkPatch(svc: ServiceCtx, id: string | null, patch: ServerPatch): void {
  if (patch.groupId) groupOf(svc, patch.groupId)
  // a key of a server that another computer reaches is held there, and that service knows it
  const reachFrom = patch.reachFrom === undefined ? (id ? serverOf(svc, id).reachFrom : null) : patch.reachFrom
  if (patch.auth?.by === 'key' && reachFrom === null) {
    const { keyId } = patch.auth
    if (!svc.state().keys.some((k) => k.id === keyId)) throw new ServersError('not-found', { what: 'such key' })
  }
  if (!patch.via) return
  const via = serverOf(svc, patch.via)
  if (id && (patch.via === id || hopsOf(via, svc.state().servers).includes(id))) throw new ServersError('bad-request', { detail: 'a server cannot be reached through itself' })
}

/**
 * A name an agent gives. He decides by it on a card, so it is no other row's, and nothing in it is hidden or stands for
 * another letter.
 */
function checkName(by: ServerActor, name: string | undefined, id: string | undefined, rows: readonly { id: string; name: string }[], what: string): void {
  if (by.who !== 'agent' || name === undefined) return
  if (hides(pieces(name)) || /\n/.test(name)) throw new ServersError('bad-request', { detail: `a ${what}'s name has only letters that show` })
  if (rows.some((r) => r.id !== id && r.name.trim().toLowerCase() === name.trim().toLowerCase())) throw new ServersError('exists', { what: `A ${what} named ${name}` })
}

/** What was kept for the machine a server pointed to is not for the one it points to now. */
export function forgetMachine(svc: ServiceCtx, server: Server, why: ServersError, after: 'idle' | 'gone'): void {
  const inside = insideOf(svc)
  // an act he was shown for one machine never runs on another
  inside.dropWaits([server.id], why)
  inside.connections.close(server.id, after)
  // a server reached through it was reached over that machine: it connects again by the way there is now, and is known by the host key it had
  for (const id of behind(server.id, svc.state().servers)) inside.connections.close(id)
  inside.connections.forgetWay(server.id)
  svc.secrets.delete(`server:${server.id}`)
  svc.change({ web: webClosed(svc.state().web, (w) => w.serverId === server.id), hostKeys: svc.state().hostKeys.filter((k) => k.serverId !== server.id), passes: svc.state().passes.filter((p) => p.serverId !== server.id), pairs: svc.state().pairs.filter((p) => p.fromId !== server.id && p.toId !== server.id) })
}

/** Every list without what was only this server's. Its connection has ended already, so its terminals and commands have too. */
export function withoutServer(state: ServersState, id: string): Partial<ServersState> {
  return {
    servers: state.servers.filter((s) => s.id !== id),
    // the table keeps the line's place until its key goes; keys/rows.ts reads only those of servers that are there
    keys: state.keys.map((k) => (k.installs.some((i) => i.serverId === id) ? { ...k, installs: k.installs.filter((i) => i.serverId !== id) } : k)),
    pairs: state.pairs.filter((p) => p.fromId !== id && p.toId !== id),
    terminals: state.terminals.filter((t) => t.serverId !== id),
    runs: state.runs.filter((r) => r.serverId !== id),
    web: state.web.filter((w) => w.serverId !== id),
    live: state.live.filter((l) => l.serverId !== id)
  }
}

function setAt(svc: ServiceCtx, of: { at: 'server' | 'group'; id: string }, patch: Pick<Partial<Server>, 'access' | 'jobs'>): null {
  ownList(svc)
  const passes = passesAfter(of, svc.state())
  if (of.at === 'server') {
    const next = { ...serverOf(svc, of.id), ...patch, updatedAt: svc.now() }
    svc.change({ servers: svc.state().servers.map((s) => (s.id === of.id ? next : s)), passes })
  } else {
    const next = { ...groupOf(svc, of.id), ...patch }
    svc.change({ groups: svc.state().groups.map((g) => (g.id === of.id ? next : g)), passes })
  }
  return null
}

export const listHandlers: PartHandlers = {
  'servers.state': (_p, { by }, svc) => {
    const state = svc.state()
    if (by.who !== 'agent') return state
    // a thread hears of what its own work opened, never of his or another's
    const mine = (row: { sessionId: string | null }): boolean => row.sessionId === by.sessionId
    return { ...state, terminals: state.terminals.filter(mine), runs: state.runs.filter(mine), waits: state.waits.filter(mine), web: state.web.filter(mine) }
  },

  'servers.save': async ({ id, patch }, { by }, svc) => {
    ownList(svc)
    checkPatch(svc, id ?? null, patch)
    checkName(by, patch.name, id, svc.state().servers, 'server')
    const at = svc.now()
    if (id) {
      const moved = movesServer(serverOf(svc, id), patch)
      if (moved) {
        await insideOf(svc).leaving(id)
        checkPatch(svc, id, patch)
      }
      const before = serverOf(svc, id)
      if (moved) forgetMachine(svc, before, new ServersError('failed', { what: 'That request', detail: `${before.name} was pointed at another machine before it was allowed` }), 'idle')
      const next: Server = { ...before, ...patch, ...(moved ? afterMove(before, svc.state().groups) : {}), updatedAt: at }
      if (!moved && outdatesAsks(before, next)) insideOf(svc).dropWaits([id], new ServersError('failed', { what: 'That request', detail: `${before.name} was set up anew before it was allowed` }))
      svc.change({ servers: svc.state().servers.map((s) => (s.id === id ? next : s)) })
      insideOf(svc).connections.forgive(id)
      return next
    }
    if (!patch.host || !patch.user) throw new ServersError('bad-request', { detail: 'a server needs an address and a login' })
    const servers = svc.state().servers
    const server: Server = {
      id: svc.id('server'),
      name: patch.name ?? patch.host.slice(0, 80),
      host: patch.host,
      port: patch.port ?? 22,
      user: patch.user,
      auth: patch.auth ?? { by: 'password' },
      hasPassword: false,
      groupId: patch.groupId ?? null,
      access: null,
      reachFrom: patch.reachFrom ?? null,
      via: patch.via ?? null,
      startIn: patch.startIn ?? null,
      facts: null,
      position: patch.position ?? Math.max(-1, ...servers.map((s) => s.position)) + 1,
      createdBy: by,
      createdAt: at,
      updatedAt: at
    }
    svc.change({ servers: [...servers, server] })
    return server
  },

  'servers.remove': async ({ id }, _call, svc) => {
    ownList(svc)
    const needed = (): void => {
      const why = neededBy(serverOf(svc, id), svc.state().servers)
      if (why) throw why
    }
    needed()
    await insideOf(svc).leaving(id)
    needed()
    const server = serverOf(svc, id)
    forgetMachine(svc, server, new ServersError('failed', { what: 'That request', detail: `${server.name} was removed before it was allowed` }), 'gone')
    insideOf(svc).store.dropOutput(svc.state().runs.filter((r) => r.serverId === id).map((r) => r.id))
    svc.change(withoutServer(svc.state(), id))
    return null
  },

  'servers.group.save': ({ id, name, position }, { by }, svc) => {
    ownList(svc)
    const groups = svc.state().groups
    checkName(by, name, id, groups, 'group')
    if (id) {
      const next = { ...groupOf(svc, id), ...(name ? { name } : {}), ...(position === undefined ? {} : { position }) }
      svc.change({ groups: groups.map((g) => (g.id === id ? next : g)) })
      return next
    }
    if (!name) throw new ServersError('bad-request', { detail: 'a group needs a name' })
    const group: ServerGroup = { id: svc.id('group'), name, access: null, position: position ?? Math.max(-1, ...groups.map((g) => g.position)) + 1 }
    svc.change({ groups: [...groups, group] })
    return group
  },

  'servers.group.remove': ({ id }, _call, svc) => {
    ownList(svc)
    groupOf(svc, id)
    const { groups, servers } = svc.state()
    svc.change({ groups: groups.filter((g) => g.id !== id), servers: servers.map((s) => (s.groupId === id ? { ...s, access: accessOf(s, groups), jobs: jobsOf(s, groups) as Server['jobs'], groupId: null } : s)) })
    return null
  },

  // what he sets counts from now, for every thread: one he allowed there before asks again
  'servers.access.set': ({ of, access }, _call, svc) => setAt(svc, of, { access }),
  'servers.jobs.set': ({ of, jobs }, _call, svc) => setAt(svc, of, { jobs }),

  'servers.test': async ({ id }, { by, signal }, svc): Promise<ServerTest> => {
    const { connections } = insideOf(svc)
    const hostKey = (): ServerHostKey | null => svc.state().hostKeys.find((k) => k.serverId === id) ?? null
    serverOf(svc, id)
    // his own test asks now, however often it failed; a thread's keeps to the rests
    if (by.who === 'owner') connections.forgive(id)
    try {
      const conn = await connections.whole(id, signal)
      const [latencyMs, far] = await Promise.all([conn.measure(), connections.facts(conn)])
      return { ok: true, error: null, latencyMs, hostKey: hostKey(), facts: far.facts }
    } catch (err) {
      signal.throwIfAborted()
      const e = asServersError(err)
      return { ok: false, error: { code: e.code, words: e.words.slice(0, 500) }, latencyMs: null, hostKey: hostKey(), facts: null }
    }
  },

  'servers.disconnect': ({ id }, _call, svc) => {
    serverOf(svc, id)
    svc.change({ web: webClosed(svc.state().web, (w) => w.serverId === id) })
    insideOf(svc).connections.close(id)
    return null
  },

  'servers.hostKey.accept': ({ serverId, fingerprint, type }, _call, svc) => {
    const server = serverOf(svc, serverId)
    const row = svc.state().hostKeys.find((k) => k.serverId === serverId)
    if (!row && type) {
      const known: ServerHostKey = { serverId, trusted: { type, fingerprint, at: svc.now(), by: 'owner' }, changed: null }
      svc.change({ hostKeys: [...svc.state().hostKeys, known] })
      return known
    }
    if (row?.changed?.fingerprint !== fingerprint) throw new ServersError('changed-since', { what: 'Its identity', on: server.name })
    const next: ServerHostKey = { serverId, trusted: { ...row.changed, by: 'owner' }, changed: null }
    svc.change({ hostKeys: svc.state().hostKeys.map((k) => (k.serverId === serverId ? next : k)) })
    insideOf(svc).connections.forgive(serverId)
    return next
  },

  'servers.signIn.answer': ({ serverId, ask, secret }, _call, svc) => {
    insideOf(svc).connections.answer(serverId, ask, secret)
    return null
  },

  // it runs for him alone, who has no need to ask; a thread's is answered when he types it (service.ts `typed`)
  'servers.secret.ask': () => null,

  'servers.record': ({ serverId, sessionId, find, before, limit }, { by }, svc) => insideOf(svc).store.record({ serverId, find, before, limit: limit ?? 100, sessionId: by.who === 'agent' ? by.sessionId : sessionId }),

  'servers.run': (params, call, svc) => insideOf(svc).runs.start(params, call),
  'servers.run.each': (params, call, svc) => insideOf(svc).runs.each(params, call),
  'servers.run.output': async (params, { by, signal }, svc) => {
    const { runs } = insideOf(svc)
    const read = await runs.output(params, signal)
    return params.tell && by.who === 'agent' ? { ...read, run: runs.tell(params.runId) } : read
  },
  'servers.run.stop': ({ runId }, _call, svc) => insideOf(svc).runs.stop(runId),
  'servers.waits.decide': ({ waitId, allow, thread }, { by }, svc) => {
    insideOf(svc).decide(waitId, allow, by, thread)
    return null
  },
  'servers.pass.end': ({ id }, _call, svc) => {
    svc.change({ passes: svc.state().passes.filter((p) => p.id !== id) })
    return null
  }
}
