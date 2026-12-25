import type { Server, ServerAccess, ServerAct, ServerActor, ServerGroup, ServerPass, ServerPatch, ServersMethod, ServersParams, ServersState, TransferPlace } from '../contract-servers'
import { SERVERS_HIS_PRESS } from '../contract-servers'
import { ServersError } from './words'

/**
 * Who may do what (docs/agents/servers.md "Access"), pure, so the service, the host and every screen judge alike. The
 * service judges each call again: the host's word is `ServerActor`, and the rows it judges by are the service's own.
 */

/** A server's own word, else its group's, else Ask. A group that is gone counts for nothing. */
export function accessOf(server: Pick<Server, 'access' | 'groupId'>, groups: readonly Pick<ServerGroup, 'id' | 'access'>[]): ServerAccess {
  return server.access ?? groups.find((g) => g.id === server.groupId)?.access ?? 'ask'
}

/** The jobs whose threads may see a server: its own word, else its group's; null is every thread. */
export function jobsOf(server: Pick<Server, 'jobs' | 'groupId'>, groups: readonly Pick<ServerGroup, 'id' | 'jobs'>[]): readonly string[] | null {
  return server.jobs ?? groups.find((g) => g.id === server.groupId)?.jobs ?? null
}

/** What this caller may do there: a thread of none of the jobs a server is kept to finds it Off, as if it were not there. */
export function accessFor(by: ServerActor, server: Pick<Server, 'access' | 'jobs' | 'groupId'>, groups: readonly ServerGroup[]): ServerAccess {
  const jobs = by.who === 'agent' ? jobsOf(server, groups) : null
  return jobs && !(by.who === 'agent' && by.jobs?.some((id) => jobs.includes(id))) ? 'off' : accessOf(server, groups)
}

/** Whether he allowed this thread on a server until he says otherwise (`ServerPass`). */
export const passFor = (by: ServerActor, serverId: string, passes: readonly ServerPass[]): boolean => by.who === 'agent' && passes.some((p) => p.sessionId === by.sessionId && p.serverId === serverId)

const RANK: Record<ServerAccess, number> = { off: 0, ask: 1, free: 2 }
/** Whether `to` lets agents do more than `from`: his press alone. */
export const raises = (from: ServerAccess, to: ServerAccess): boolean => RANK[to] > RANK[from]

export type Verdict = 'run' | 'wait' | 'refuse'

/**
 * One act on one server. He runs what he likes. An agent on Ask may look (names, sizes, a screen already open) and
 * waits for the rest: reading a file's words waits too, since they may be a secret. Away changes nothing here.
 */
export function verdictOf(by: ServerActor, act: ServerAct, access: ServerAccess): Verdict {
  if (by.who !== 'agent') return 'run'
  if (access === 'off') return 'refuse'
  if (access === 'free' || act === 'look') return 'run'
  return 'wait'
}

/** An act on several servers takes the strictest answer: a transfer from a free one to one on Ask waits. */
export function verdictOver(by: ServerActor, act: ServerAct, accesses: readonly ServerAccess[]): Verdict {
  const all = accesses.map((a) => verdictOf(by, act, a))
  return all.includes('refuse') ? 'refuse' : all.includes('wait') ? 'wait' : 'run'
}

/**
 * What each method does on the servers it names, as access judges it. `setup`: a change to Docket's own list, free to
 * an agent within `setupRefusal`; `own`: judged where it stands (his press, a read of the list, the act's own end).
 */
export const METHOD_ACT: Record<ServersMethod, ServerAct | 'setup' | 'own'> = {
  'servers.state': 'own',
  'servers.service.restart': 'own',
  'servers.save': 'setup',
  'servers.remove': 'own',
  'servers.group.save': 'setup',
  'servers.group.remove': 'own',
  'servers.test': 'look',
  'servers.disconnect': 'look',
  'servers.access.set': 'setup',
  'servers.jobs.set': 'own',
  'servers.hostKey.accept': 'own',
  'servers.secret.set': 'own',
  'servers.keys.make': 'setup',
  'servers.keys.import': 'own',
  'servers.keys.rename': 'setup',
  'servers.keys.install': 'key',
  'servers.keys.replace': 'key',
  'servers.keys.remove': 'own',
  'servers.pairs.add': 'link',
  'servers.pairs.remove': 'link',
  // opening a shell runs nothing: what is typed into it waits
  'servers.terminal.open': 'look',
  'servers.terminal.attach': 'look',
  'servers.terminal.drive': 'own',
  'servers.terminal.rename': 'look',
  'servers.terminal.text': 'look',
  'servers.terminal.type': 'type',
  'servers.terminal.close': 'look',
  'servers.run': 'run',
  'servers.run.output': 'look',
  'servers.run.stop': 'look',
  'servers.waits.decide': 'own',
  'servers.pass.end': 'own',
  'servers.files.list': 'look',
  'servers.files.stat': 'look',
  'servers.files.find': 'look',
  'servers.files.space': 'look',
  'servers.files.read': 'read',
  'servers.files.write': 'write',
  'servers.files.change': 'write',
  'servers.transfers.start': 'transfer',
  'servers.transfers.act': 'look',
  'servers.web.open': 'web',
  'servers.web.close': 'look',
  'servers.import.read': 'own',
  'servers.import.take': 'own',
  'servers.record': 'own'
}

/** What a `servers.access.set` does to each server it reaches, and to the group itself: the access before and after. */
export function accessChanges(params: ServersParams<'servers.access.set'>, servers: readonly Server[], groups: readonly ServerGroup[]): { was: ServerAccess; to: ServerAccess }[] {
  const { of, access } = params
  if (of.at === 'server') {
    const server = servers.find((s) => s.id === of.id)
    return server ? [{ was: accessOf(server, groups), to: accessOf({ ...server, access }, groups) }] : []
  }
  const group = groups.find((g) => g.id === of.id)
  // a server with a word of its own keeps it; every other one in the group moves with it, as one put there later will
  return group ? [{ was: group.access ?? 'ask', to: access ?? 'ask' }] : []
}

/** Whether this call needs his proved press: one of his own methods, or access that goes up. */
export function needsHisPress(method: ServersMethod, params: unknown, state: { servers: readonly Server[]; groups: readonly ServerGroup[] }): boolean {
  if (SERVERS_HIS_PRESS.has(method)) return true
  return method === 'servers.access.set' && accessChanges(params as ServersParams<'servers.access.set'>, state.servers, state.groups).some((c) => raises(c.was, c.to))
}

/** Where a server points: a change of any of these makes it another machine to everything kept for it. */
const POINTS = ['host', 'port', 'user', 'reachFrom', 'via'] as const
export const movesServer = (before: Server, patch: ServerPatch): boolean => POINTS.some((k) => patch[k] !== undefined && patch[k] !== before[k])

/** Why an agent may not make this change to the list, or null. A group with more access is a raise by another door. */
export function setupRefusal(by: ServerActor, before: Server | null, patch: ServerPatch, groups: readonly ServerGroup[]): string | null {
  if (by.who !== 'agent' || patch.groupId === undefined) return null
  const kept = before ? jobsOf(before, groups) : null
  const open = jobsOf({ jobs: before?.jobs, groupId: patch.groupId }, groups)
  if (kept && (!open || open.some((id) => !kept.includes(id)))) return 'that group is open to more jobs, so moving a server into it is his'
  const access = before?.access ?? null
  const was = before ? accessOf(before, groups) : 'ask'
  const next = accessOf({ access, groupId: patch.groupId }, groups)
  return raises(was, next) ? 'that group gives agents more access, so moving a server into it is his' : null
}

/** What a saved row keeps when it is pointed elsewhere: no password, no host key, and Run freely goes back to Ask. */
export function afterMove(server: Server, groups: readonly ServerGroup[]): Pick<Server, 'access' | 'hasPassword' | 'facts'> {
  return { access: accessOf(server, groups) === 'free' ? 'ask' : server.access, hasPassword: false, facts: null }
}

/** Where a key is on a server: where Docket installed it, and where a server signs in with it (one imported, say, was there before). */
export const placesOfKey = (keyId: string, state: Pick<ServersState, 'servers' | 'keys'>): string[] =>
  state.servers.filter((s) => (s.auth.by === 'key' && s.auth.keyId === keyId) || state.keys.some((k) => k.id === keyId && k.installs.some((i) => i.serverId === s.id))).map((s) => s.id)

/** The passes left when access or the jobs are set anew on a server, or on a group for every server in it. */
export const passesAfter = (of: { at: 'server' | 'group'; id: string }, state: Pick<ServersState, 'servers' | 'passes'>): ServerPass[] =>
  state.passes.filter((p) => (of.at === 'server' ? p.serverId !== of.id : state.servers.find((s) => s.id === p.serverId)?.groupId !== of.id))

/** The servers a call touches, by the rows it names. Empty when the row is gone: the handler then says so. */
export function touched(method: ServersMethod, params: unknown, state: ServersState): string[] {
  const p = params as Record<string, unknown>
  const of = <T extends { id: string }>(rows: readonly T[], id: unknown, ids: (row: T) => string[]): string[] => {
    const row = rows.find((r) => r.id === id)
    return row ? ids(row) : []
  }
  const places = (list: readonly TransferPlace[]): string[] => list.flatMap((x) => (x.at === 'server' ? [x.serverId] : []))
  let ids: string[]
  if (method === 'servers.keys.replace') ids = placesOfKey(p.id as string, state)
  else if (method === 'servers.pairs.add') ids = [p.fromId as string, p.toId as string]
  else if (method === 'servers.pairs.remove') ids = of(state.pairs, p.id, (r) => [r.fromId, r.toId])
  else if (method === 'servers.transfers.start') ids = places([...(p.from as TransferPlace[]), p.to as TransferPlace])
  else if (method === 'servers.transfers.act') ids = of(state.transfers, p.id, (t) => places([...t.from, t.to]))
  else if (method === 'servers.web.close') ids = of(state.web, p.id, (w) => [w.serverId])
  else if (method === 'servers.test' || method === 'servers.disconnect' || method === 'servers.save') ids = typeof p.id === 'string' ? [p.id] : []
  else if (typeof p.terminalId === 'string') ids = of(state.terminals, p.terminalId, (t) => [t.serverId])
  else if (typeof p.runId === 'string') ids = of(state.runs, p.runId, (r) => [r.serverId])
  else ids = typeof p.serverId === 'string' ? [p.serverId] : []
  return [...new Set(ids)].filter((id) => state.servers.some((s) => s.id === id))
}

/** The servers one is reached through, nearest first; a loop ends it. */
export function hopsOf(server: Pick<Server, 'id' | 'via'>, servers: readonly Pick<Server, 'id' | 'via'>[]): string[] {
  const out: string[] = []
  for (let via = server.via; via && via !== server.id && !out.includes(via); via = servers.find((s) => s.id === via)?.via ?? null) out.push(via)
  return out
}

/** What would run, whole, for the card he reads: never shortened, so nothing hides past its end. */
export function exactly(method: ServersMethod, params: unknown, state: ServersState): string {
  const p = params as Record<string, never>
  const place = (x: TransferPlace): string => (x.at === 'server' ? `${state.servers.find((s) => s.id === x.serverId)?.name ?? x.serverId}:${x.file}` : x.file)
  const nameOf = (rows: readonly { id: string; name: string }[], id: string): string => rows.find((r) => r.id === id)?.name ?? id
  switch (method) {
    case 'servers.run':
      return p.folder ? `cd ${p.folder}\n${p.command}` : p.command
    case 'servers.terminal.type':
      return p.text
    case 'servers.files.read':
      return `Read ${p.file}`
    case 'servers.files.write':
      return `${p.base === null ? 'Make' : 'Change'} ${p.file} (${Math.floor((String(p.data).replace(/=+$/, '').length * 3) / 4)} bytes)`
    case 'servers.files.change': {
      const c = p.change as ServersParams<'servers.files.change'>['change']
      if (c.op === 'folder') return `Make the folder ${c.at}`
      if (c.op === 'move') return `Move ${c.from} to ${c.to}`
      if (c.op === 'link') return `Make ${c.at} a link to ${c.to}`
      if (c.op === 'owner') return `Give ${c.at} to ${c.owner ?? ''}${c.group ? `:${c.group}` : ''}${c.all ? ', with all in it' : ''}`
      if (c.op === 'mode') return `Set ${c.at} to ${c.mode.toString(8)}${c.all ? ', with all in it' : ''}`
      return `Delete ${c.at.join('\n')}${c.all ? '\nwith all in it' : ''}`
    }
    case 'servers.transfers.start':
      return `Copy ${(p.from as TransferPlace[]).map(place).join('\n')}\nto ${place(p.to)}${p.clash === 'replace' ? '\nreplacing what is there' : ''}`
    case 'servers.keys.install':
      return `Install the key ${nameOf(state.keys, p.id)}`
    case 'servers.keys.replace':
      return `Replace the key ${nameOf(state.keys, p.id)} everywhere it is installed${p.with ? `, with ${nameOf(state.keys, p.with)}` : ''}`
    case 'servers.pairs.add':
      return `Let ${nameOf(state.servers, p.fromId)} sign in to ${nameOf(state.servers, p.toId)}${p.mode === 'lend' ? ' while a session is open' : ' with a key of its own'}`
    case 'servers.pairs.remove': {
      const pair = state.pairs.find((r) => r.id === p.id)
      return pair ? `Stop ${nameOf(state.servers, pair.fromId)} signing in to ${nameOf(state.servers, pair.toId)}` : 'Remove a link between servers'
    }
    case 'servers.web.open':
      return `Open ${p.host ?? '127.0.0.1'}:${p.port} in Docket's browser`
    default:
      return method
  }
}

export type Judged = { verdict: 'run' } | { verdict: 'refuse'; error: ServersError } | { verdict: 'wait'; act: ServerAct; serverIds: string[]; exactly: string }

/**
 * The one decision on a call, asked by the service of every call before anything runs, and again when a wait is
 * allowed (the server may have been set to Off since). `by` is the host's word; `service` is a host's read for itself
 * and presses nothing.
 */
export function judge(call: { method: ServersMethod; params: unknown; by: ServerActor }, state: ServersState): Judged {
  const { method, params, by } = call
  const refuse = (code: 'his-press' | 'agents-off' | 'not-found', facts: { on?: string; what?: string } = {}): Judged => ({ verdict: 'refuse', error: new ServersError(code, facts) })
  if (!(by.who === 'owner' && by.via !== null) && needsHisPress(method, params, state)) return refuse('his-press')
  if (by.who !== 'agent') return { verdict: 'run' }
  // A terminal or a command is its thread's: an agent neither reads nor types in another's, his own page's among them.
  const p = params as { id?: string; terminalId?: string; runId?: string; patch?: ServerPatch }
  const row = p.terminalId ? state.terminals.find((t) => t.id === p.terminalId) : p.runId ? state.runs.find((r) => r.id === p.runId) : null
  if ((p.terminalId || p.runId) && row?.sessionId !== by.sessionId) return refuse('not-found', { what: p.terminalId ? 'such terminal' : 'such command' })
  const serverIds = touched(method, params, state)
  const rows = serverIds.map((id) => state.servers.find((s) => s.id === id)!)
  if (method === 'servers.save') {
    const why = setupRefusal(by, rows[0] ?? null, p.patch ?? {}, state.groups)
    if (why) return refuse('his-press', { what: why })
  }
  const hops = rows.flatMap((s) => hopsOf(s, state.servers)).map((id) => state.servers.find((s) => s.id === id)).filter((s) => !!s)
  const shut = [...rows, ...hops].find((s) => accessFor(by, s, state.groups) === 'off')
  if (shut) return refuse('agents-off', { on: shut.name })
  const act = METHOD_ACT[method]
  if (act === 'own' || act === 'setup') return { verdict: 'run' }
  if (verdictOver(by, act, rows.map((s) => (accessOf(s, state.groups) === 'ask' && passFor(by, s.id, state.passes) ? 'free' : accessOf(s, state.groups)))) === 'wait') return { verdict: 'wait', act, serverIds, exactly: exactly(method, params, state) }
  return { verdict: 'run' }
}
