import type { Server, ServerAccess, ServerAct, ServerActor, ServerGroup, ServerPass, ServerPatch, ServersMethod, ServersParams, ServersState, TransferPlace } from '../contract-servers'
import { SERVERS_ASKED, SERVERS_AT_ONCE, SERVERS_HIS_PRESS } from '../contract-servers'
import { textOf } from './text'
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
  'servers.signIn.answer': 'own',
  'servers.secret.set': 'own',
  'servers.secret.ask': 'secret',
  'servers.keys.make': 'setup',
  'servers.keys.import': 'own',
  'servers.keys.rename': 'setup',
  'servers.keys.install': 'key',
  'servers.keys.replace': 'key',
  'servers.keys.uninstall': 'key',
  'servers.keys.remove': 'own',
  'servers.pairs.add': 'link',
  'servers.pairs.test': 'look',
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
  'servers.run.each': 'run',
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
  'servers.web.save': 'own',
  'servers.web.close': 'look',
  'servers.web.remove': 'look',
  'servers.web.ports': 'look',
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

/** Another `Host` of the computer's own ssh config may be another way, so another machine at its end. */
const configHostOf = (auth: Server['auth'] | undefined): string | null => (auth?.by === 'openssh' ? auth.configHost : null)
const leadsElsewhere = (before: Server, patch: ServerPatch): boolean => movesServer(before, patch) || (patch.auth !== undefined && configHostOf(patch.auth) !== null && configHostOf(patch.auth) !== configHostOf(before.auth))
/** Whether an ask he reads no longer says what would happen there: the folder a command starts in, or the way to the server. */
export const outdatesAsks = (before: Server, after: Server): boolean => before.startIn !== after.startIn || leadsElsewhere(before, after)

/** An address as one spelling: a name in small letters with no last dot, an IPv4 in four numbers however it was written. */
function hostKeyOf(host: string): string {
  const said = host.toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '')
  if (said === 'localhost' || said === '::1') return '127.0.0.1'
  try {
    const name = new URL(`http://${said.includes(':') ? `[${said}]` : said}/`).hostname.replace(/^\[(.*)\]$/, '$1')
    const four = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(name)
    if (!four) return name
    const [a, b] = [parseInt(four[1], 16), parseInt(four[2], 16)]
    return [a >> 8, a & 255, b >> 8, b & 255].join('.')
  } catch {
    return said
  }
}
export const sameHost = (a: string, b: string): boolean => hostKeyOf(a) === hostKeyOf(b)

/**
 * The server that is Off to this thread and is the same machine: at the same address, or known by the same host key. A
 * row an agent made is no way round it. One he made himself is his word, as is Run freely: two logins of one machine
 * may be open to agents in different ways.
 */
export function shutTwin(by: ServerActor, row: Pick<Server, 'id' | 'host' | 'port'>, state: Pick<ServersState, 'servers' | 'groups' | 'hostKeys'>, fingerprint = state.hostKeys.find((k) => k.serverId === row.id)?.trusted.fingerprint): Server | undefined {
  if (by.who !== 'agent') return undefined
  const known = (s: Server): boolean => !!fingerprint && state.hostKeys.some((k) => k.serverId === s.id && k.trusted.fingerprint === fingerprint)
  return state.servers.find((s) => s.id !== row.id && accessFor(by, s, state.groups) === 'off' && ((s.port === row.port && sameHost(s.host, row.host)) || known(s)))
}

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

/** Calls about one web app by its id. */
const WEB_ROW: ReadonlySet<ServersMethod> = new Set(['servers.web.save', 'servers.web.close', 'servers.web.remove'] satisfies ServersMethod[])

/** The servers a call touches, by the rows it names. Empty when the row is gone: the handler then says so. */
export function touched(method: ServersMethod, params: unknown, state: ServersState): string[] {
  const p = params as Record<string, unknown>
  const of = <T extends { id: string }>(rows: readonly T[], id: unknown, ids: (row: T) => string[]): string[] => {
    const row = rows.find((r) => r.id === id)
    return row ? ids(row) : []
  }
  const places = (list: readonly TransferPlace[]): string[] => list.flatMap((x) => (x.at === 'server' ? [x.serverId] : []))
  let ids: string[]
  const at = p.of as { at: string; id: string } | undefined
  if (method === 'servers.keys.replace' || method === 'servers.keys.remove' || method === 'servers.keys.rename') ids = placesOfKey(p.id as string, state)
  else if (method === 'servers.group.remove' || (method === 'servers.group.save' && p.id)) ids = state.servers.filter((s) => s.groupId === p.id).map((s) => s.id)
  // a server with a word of its own does not move with its group
  else if (method === 'servers.access.set') ids = at!.at === 'server' ? [at!.id] : state.servers.filter((s) => s.groupId === at!.id && s.access === null).map((s) => s.id)
  else if (method === 'servers.secret.ask') ids = at!.at === 'server' ? [at!.id] : []
  else if (method === 'servers.run.each') ids = p.serverIds as string[]
  else if (method === 'servers.pairs.add') ids = [p.fromId as string, p.toId as string]
  else if (method === 'servers.pairs.remove' || method === 'servers.pairs.test') ids = of(state.pairs, p.id, (r) => [r.fromId, r.toId])
  else if (method === 'servers.transfers.start') ids = places([...(p.from as TransferPlace[]), p.to as TransferPlace])
  else if (method === 'servers.transfers.act') ids = of(state.transfers, p.id, (t) => places([...t.from, t.to]))
  else if (WEB_ROW.has(method)) ids = of(state.web, p.id, (w) => [w.serverId])
  else if (method === 'servers.test' || method === 'servers.disconnect' || method === 'servers.save' || method === 'servers.remove') ids = typeof p.id === 'string' ? [p.id] : []
  else if (typeof p.terminalId === 'string') ids = of(state.terminals, p.terminalId, (t) => [t.serverId, ...(t.lends ?? [])])
  else if (typeof p.runId === 'string') ids = of(state.runs, p.runId, (r) => [r.serverId, ...(r.lends ?? [])])
  else ids = typeof p.serverId === 'string' ? [p.serverId, ...((p.lend as string[] | undefined) ?? [])] : []
  return [...new Set(ids)].filter((id) => state.servers.some((s) => s.id === id))
}

/** The servers one is reached through, nearest first; a loop ends it. */
export function hopsOf(server: Pick<Server, 'id' | 'via'>, servers: readonly Pick<Server, 'id' | 'via'>[]): string[] {
  const out: string[] = []
  for (let via = server.via; via && via !== server.id && !out.includes(via); via = servers.find((s) => s.id === via)?.via ?? null) out.push(via)
  return out
}

/** Whether a server's way ends in a ring, which no connection can walk. */
export function ringed(server: Pick<Server, 'id' | 'via'>, servers: readonly Pick<Server, 'id' | 'via'>[]): boolean {
  const seen = new Set([server.id])
  for (let via = server.via; via; via = servers.find((s) => s.id === via)?.via ?? null) {
    if (seen.has(via)) return true
    seen.add(via)
  }
  return false
}
/** The servers reached through one, at any distance. */
export const behind = (id: string, servers: readonly Pick<Server, 'id' | 'via'>[]): string[] => servers.filter((s) => s.id !== id && hopsOf(s, servers).includes(id)).map((s) => s.id)

/** Why a server cannot go yet: others are reached through it, and without it nothing says how. */
export function neededBy(server: Pick<Server, 'id' | 'name'>, servers: readonly Pick<Server, 'id' | 'name' | 'via'>[]): ServersError | null {
  const names = servers.filter((s) => s.via === server.id).map((s) => s.name)
  return names.length ? new ServersError('failed', {}, `${names.length > 2 ? `${names.length} servers are` : `${names.join(' and ')} ${names.length > 1 ? 'are' : 'is'}`} reached through ${server.name}. Change that first.`) : null
}

/** What `ssh …` on the first server will call the second: its name in small letters, and a number where that is taken there. */
export function aliasFor(name: string, taken: readonly string[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'server'
  for (let n = 1; ; n++) {
    const alias = n === 1 ? base : `${base}-${n}`
    if (!taken.includes(alias)) return alias
  }
}

/** What is open there, or beyond it, that is not this thread's: ending the connection would end it. */
const othersOn = (by: Extract<ServerActor, { who: 'agent' }>, id: string, state: ServersState): boolean => {
  const on = new Set([id, ...behind(id, state.servers)])
  const other = (row: { serverId: string; sessionId: string | null }): boolean => on.has(row.serverId) && row.sessionId !== by.sessionId
  return (
    state.terminals.some((t) => t.state === 'open' && other(t)) ||
    state.runs.some((r) => r.state === 'running' && other(r)) ||
    state.web.some((w) => w.open && other(w)) ||
    state.transfers.some((t) => (t.state === 'running' || t.state === 'queued') && !(t.by.who === 'agent' && t.by.sessionId === by.sessionId) && [...t.from, t.to].some((x) => x.at === 'server' && on.has(x.serverId)))
  )
}

const ACCESS_WORDS: Record<ServerAccess, string> = { off: 'Off', ask: 'Ask', free: 'Run freely' }
const AGENTS_THERE: Record<ServerAccess, string> = { off: 'may do nothing', ask: 'ask', free: 'run freely' }
const authWords = (auth: Server['auth'], key: (id: string) => string): string => (auth.by === 'key' ? `the key ${key(auth.keyId)}` : auth.by === 'password' ? 'by password' : `by the computer's own SSH setup${auth.configHost ? `, as ${auth.configHost}` : ''}`)
/** A copy names this many of the names it met (files/queue.ts). */
const CLASHES_SHOWN = 100
/** A written file's own words, for the card he decides on; null for what is no text, and past what a card holds. */
const WORDS_MOST = 90_000
function wordsOf(data: string): string | null {
  if (data.length > (WORDS_MOST * 4) / 3) return null
  try {
    return textOf(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)))?.text ?? null
  } catch {
    return null
  }
}

/** What would run, whole, for the card he reads: never shortened, so nothing hides past its end. */
export function exactly(method: ServersMethod, params: unknown, state: ServersState): string {
  const p = params as Record<string, never>
  const place = (x: TransferPlace): string => (x.at === 'server' ? `${state.servers.find((s) => s.id === x.serverId)?.name ?? x.serverId}:${x.file}` : x.file)
  const nameOf = (rows: readonly { id: string; name: string }[], id: string): string => rows.find((r) => r.id === id)?.name ?? id
  const server = (id: string): string => {
    const s = state.servers.find((r) => r.id === id)
    return s ? `${s.name} (${s.user}@${s.host}${s.port === 22 ? '' : `:${s.port}`})` : id
  }
  const lent = (from: string, to: string[] | undefined, when: string): string => (to ? `\n${nameOf(state.servers, from)} may sign in to ${to.map((id) => server(id)).join(', ')} ${when}, with a key it never holds` : '')
  /** Where a command starts: its own word, else the server's. */
  const startOf = (id: string): string | null => state.servers.find((s) => s.id === id)?.startIn ?? null
  switch (method) {
    case 'servers.remove':
      return `Remove ${server(p.id)} from Docket, with its saved password, terminals and links`
    case 'servers.group.remove':
      return `Remove the group ${nameOf(state.groups, p.id)}; its servers stay`
    case 'servers.keys.remove': {
      const places = placesOfKey(p.id, state).map((id) => nameOf(state.servers, id))
      return `Delete the key ${nameOf(state.keys, p.id)}${places.length ? ` and take it off ${places.join(', ')}` : ''}`
    }
    case 'servers.hostKey.accept': {
      const kept = state.hostKeys.find((k) => k.serverId === p.serverId)
      return `Accept the new identity of ${server(p.serverId)}\nnow ${p.fingerprint}${kept ? `\nbefore ${kept.trusted.fingerprint}` : ''}`
    }
    case 'servers.access.set': {
      const { of, access } = params as ServersParams<'servers.access.set'>
      const to = access === null ? (of.at === 'server' ? 'what its group has' : ACCESS_WORDS.ask) : ACCESS_WORDS[access]
      return `Set ${of.at === 'server' ? server(of.id) : `the group ${nameOf(state.groups, of.id)}`} to ${to}`
    }
    case 'servers.save': {
      const { id, patch } = params as ServersParams<'servers.save'>
      const before = state.servers.find((s) => s.id === id)
      const said = (k: string, v: unknown): string => {
        // a group may bear any name: what counts is what agents may do in it
        if (k === 'groupId') return `${typeof v === 'string' ? `group ${nameOf(state.groups, v)}` : 'no group'}, where agents ${AGENTS_THERE[accessOf({ access: before?.access ?? null, groupId: v as string | null }, state.groups)]}`
        if (k === 'via') return v === null ? 'reached straight' : `through ${server(v as string)}`
        if (k === 'auth') return authWords(v as Server['auth'], (keyId) => nameOf(state.keys, keyId))
        if (k === 'reachFrom') return v === null ? "reached from Docket's own computer" : 'reached from another computer'
        return `${k === 'startIn' ? 'starts in' : k} ${v === null ? 'its home' : String(v)}`
      }
      const gone = before && movesServer(before, patch) ? '\nIts saved password, links and known identity are forgotten' : ''
      return `${id ? `Change ${server(id)}` : 'Add a server'}: ${Object.entries(patch).map(([k, v]) => said(k, v)).join(', ')}${gone}`
    }
    case 'servers.secret.ask': {
      const { of } = params as ServersParams<'servers.secret.ask'>
      return of.at === 'server' ? `The password for ${server(of.id)}` : `The passphrase of the key ${nameOf(state.keys, of.id)}`
    }
    case 'servers.run.each': {
      const { serverIds, atOnce, command, folder } = params as ServersParams<'servers.run.each'>
      const starts = folder ? `cd ${folder}\n` : serverIds.map((id) => (startOf(id) ? `cd ${startOf(id)} (on ${nameOf(state.servers, id)})\n` : '')).join('')
      return `On ${serverIds.map((id) => nameOf(state.servers, id)).join(', ')}, ${Math.min(atOnce ?? SERVERS_AT_ONCE, serverIds.length)} at a time:\n${starts}${command}`
    }
    case 'servers.run':
      return `${(p.folder ?? startOf(p.serverId)) ? `cd ${p.folder ?? startOf(p.serverId)}\n` : ''}${p.command}${lent(p.serverId, p.lend, 'while it runs')}`
    case 'servers.terminal.open':
      return p.lend ? `Open a terminal${lent(p.serverId, p.lend, 'while it is open')}` : method
    case 'servers.terminal.type':
      return p.text
    case 'servers.files.read':
      return `Read ${p.file}`
    case 'servers.files.write': {
      const what = `${p.base === null ? 'Make' : 'Change'} ${p.file} (${Math.floor((String(p.data).replace(/=+$/, '').length * 3) / 4)} bytes)`
      const words = wordsOf(String(p.data))
      return words === null ? what : `${what}\n${words}`
    }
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
    case 'servers.transfers.act': {
      const t = state.transfers.find((x) => x.id === p.id)
      return t && p.act === 'answer' ? `Go on with the copy to ${place(t.to)}${p.clash === 'replace' ? `, replacing what is there:\n${t.clashes.join('\n')}${t.clashes.length >= CLASHES_SHOWN ? '\nand others' : ''}` : ''}` : method
    }
    case 'servers.keys.install':
      return `Install the key ${nameOf(state.keys, p.id)}`
    case 'servers.keys.replace':
      return `Replace the key ${nameOf(state.keys, p.id)} everywhere it is installed${p.with ? `, with ${nameOf(state.keys, p.with)}` : ''}`
    case 'servers.keys.uninstall':
      return `Take the key ${nameOf(state.keys, p.id)} off ${nameOf(state.servers, p.serverId)}`
    case 'servers.pairs.add': {
      const { fromId, toId, alias, host, port, onlyFrom, command } = params as ServersParams<'servers.pairs.add'>
      const at = host || port ? `, found at ${host ?? 'its own address'}${port ? `:${port}` : ''}` : ''
      return `Let ${server(fromId)} sign in to ${server(toId)} for good, with a key of its own${alias ? `, as ssh ${alias}` : ''}${at}${onlyFrom ? '\nonly from its own address' : ''}${command ? `\nonly to run: ${command}` : ''}`
    }
    case 'servers.pairs.test':
    case 'servers.pairs.remove': {
      const pair = state.pairs.find((r) => r.id === p.id)
      const [from, to] = [nameOf(state.servers, pair?.fromId ?? ''), nameOf(state.servers, pair?.toId ?? '')]
      return !pair ? 'A link between servers' : method === 'servers.pairs.test' ? `Test the link from ${from} to ${to}` : `Stop ${from} signing in to ${to}`
    }
    case 'servers.web.open':
      return `Open ${p.host ?? '127.0.0.1'}:${p.port}, as ${nameOf(state.servers, p.serverId)} reaches it`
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
  const his = needsHisPress(method, params, state)
  if (his && !(by.who === 'owner' && by.via !== null) && !(by.who === 'agent' && SERVERS_ASKED.has(method))) return refuse('his-press')
  if (by.who !== 'agent') return { verdict: 'run' }
  // A terminal or a command is its thread's: an agent neither reads nor types in another's, his own page's among them.
  const p = params as { id?: string; terminalId?: string; runId?: string; patch?: ServerPatch }
  const row = p.terminalId ? state.terminals.find((t) => t.id === p.terminalId) : p.runId ? state.runs.find((r) => r.id === p.runId) : null
  if ((p.terminalId || p.runId) && row?.sessionId !== by.sessionId) return refuse('not-found', { what: p.terminalId ? 'such terminal' : 'such command' })
  // one he opened beside it is still his
  if (WEB_ROW.has(method) && !state.web.some((w) => w.id === p.id && w.openedBy.who === 'agent' && w.sessionId === by.sessionId)) return refuse('not-found', { what: 'such web app' })
  const own = (s: { by: ServerActor }): boolean => s.by.who === 'agent' && s.by.sessionId === by.sessionId
  if (method === 'servers.transfers.act' && !state.transfers.some((t) => t.id === p.id && own(t))) return refuse('not-found', { what: 'such transfer' })
  const serverIds = touched(method, params, state)
  const rows = serverIds.map((id) => state.servers.find((s) => s.id === id)!)
  const found = (id: string): Server | undefined => state.servers.find((s) => s.id === id)
  // a list's row is judged as it would stand once it is changed
  const patch = method === 'servers.save' ? (p.patch ?? {}) : null
  const next = patch && { id: '', via: null, host: '', port: 22, ...(rows[0] as Server | undefined), ...patch }
  const hops = (next ? [next] : rows).flatMap((s) => hopsOf(s, state.servers)).map(found).filter((s) => !!s)
  const shut = [...rows, ...hops].find((s) => accessFor(by, s, state.groups) === 'off')
  if (shut) return refuse('agents-off', { on: shut.name })
  if (method === 'servers.group.save') {
    const group = state.groups.find((g) => g.id === p.id)
    if (group && accessFor(by, { access: null, groupId: group.id }, state.groups) === 'off') return refuse('agents-off', { on: group.name })
  }
  // a machine that is shut to it does not open by being added again, or by another row pointed at it
  const again = next && (patch!.host !== undefined || patch!.port !== undefined) ? [next] : rows.filter((s) => s.createdBy.who === 'agent' && accessOf(s, state.groups) !== 'free')
  const twin = again.map((s) => shutTwin(by, s, state)).find((s) => !!s)
  if (twin) return refuse('agents-off', { on: twin.name })
  if (method === 'servers.disconnect' && p.id && othersOn(by, p.id, state)) return refuse('his-press', { what: 'others have work open there' })
  // one of his own acts, or a server moved into a freer group: a thread asks for it, and he decides. So is a server
  // pointed elsewhere, but for one an agent added that was never reached: with it go the password and the known identity
  const mended = rows[0]?.createdBy.who === 'agent' && rows[0].reachFrom === null && !state.hostKeys.some((k) => k.serverId === rows[0].id)
  const asks = his || (patch !== null && (setupRefusal(by, rows[0] ?? null, patch, state.groups) !== null || (!!rows[0] && !mended && leadsElsewhere(rows[0], patch))))
  if (asks) return { verdict: 'wait', act: 'owner', serverIds, exactly: exactly(method, params, state) }
  // a way through another server opens a connection there, to wherever the row points
  const via = next?.via && (next.via !== rows[0]?.via || next.host !== rows[0].host || next.port !== rows[0].port) ? found(next.via) : undefined
  // a session with a lent key is a link for as long as it lives; he allowed a copy that stops at a name that is taken
  const replaces = method === 'servers.transfers.act' && (params as ServersParams<'servers.transfers.act'>).act === 'answer' && (params as ServersParams<'servers.transfers.act'>).clash === 'replace'
  const act = via || (params as { lend?: string[] }).lend ? 'link' : replaces ? 'transfer' : METHOD_ACT[method]
  if (act === 'own' || act === 'setup') return { verdict: 'run' }
  const on = via ? [via] : rows
  const access = on.map((s) => (accessOf(s, state.groups) === 'ask' && passFor(by, s.id, state.passes) ? 'free' : accessOf(s, state.groups)))
  if (act !== 'secret' && verdictOver(by, act, access) !== 'wait') return { verdict: 'run' }
  return { verdict: 'wait', act, serverIds: [...new Set([...serverIds, ...on.map((s) => s.id)])], exactly: exactly(method, params, state) }
}
