import type { Server, ServerActor, ServersMethod, ServersParams, ServersState, TransferPlace } from '@shared/contract-servers'
import { accessFor, accessOf, jobsOf, touched } from '@shared/servers/rules'
import type { MirrorRows } from '@shared/servers/service'
import { ServersError } from '@shared/servers/words'

/**
 * Home's own state with those of the computers its servers are reached from (docs/agents/servers.md "Home, and servers
 * another computer reaches"), pure: the lists as a window draws them, the rows each computer is sent, and which service
 * a call goes to. Home is `null` everywhere here.
 */
export interface FarView {
  /** what its service last said; null before the first answer */
  state: ServersState | null
  /** why it cannot be asked now; null while it can */
  error: { code: string; words: string } | null
  since: number
}
export type Lists = Omit<ServersState, 'rev' | 'service'>
export type ListName = keyof Lists
export const LISTS: readonly ListName[] = ['groups', 'servers', 'live', 'keys', 'hostKeys', 'pairs', 'terminals', 'runs', 'waits', 'passes', 'transfers', 'web']
/** Lists that are one service's after another's. */
type Plain = 'pairs' | 'hostKeys' | 'terminals' | 'runs' | 'waits' | 'passes' | 'transfers' | 'web'

/** One list, joined. */
export function joinList<K extends ListName>(name: K, home: ServersState, far: ReadonlyMap<string, FarView>): Lists[K] {
  const views = [...far].filter(([, v]) => v.state) as [string, FarView & { state: ServersState }][]
  if (name === 'groups') return home.groups as Lists[K]
  if (name === 'keys') return [...home.keys, ...views.flatMap(([env, v]) => v.state.keys.map((k) => ({ ...k, heldAt: k.heldAt ?? env })))] as Lists[K]
  if (name === 'servers')
    return home.servers.map((s) => {
      const there = s.reachFrom ? far.get(s.reachFrom)?.state?.servers.find((f) => f.id === s.id) : undefined
      return there ? { ...s, facts: there.facts, hasPassword: there.hasPassword } : s
    }) as Lists[K]
  if (name === 'live')
    return home.servers.flatMap((s): Lists['live'] => {
      if (!s.reachFrom) return home.live.filter((l) => l.serverId === s.id)
      const view = far.get(s.reachFrom)
      if (view?.error) return [{ serverId: s.id, state: 'failed', error: view.error, latencyMs: null, since: view.since }]
      return view?.state?.live.filter((l) => l.serverId === s.id) ?? []
    }) as Lists[K]
  const plain = name as Plain
  return [...home[plain], ...views.flatMap(([, v]) => v.state[plain] as never[])] as Lists[K]
}
export const joinLists = (home: ServersState, far: ReadonlyMap<string, FarView>): Lists => Object.fromEntries(LISTS.map((name) => [name, joinList(name, home, far)])) as unknown as Lists

/** The rows a computer is sent: the servers reached from it, each with the access it has at home. */
export const rowsFor = (env: string, home: ServersState): MirrorRows => ({
  servers: home.servers.filter((s) => s.reachFrom === env).map((s) => ({ ...s, access: accessOf(s, home.groups), jobs: jobsOf(s, home.groups) as Server['jobs'], groupId: null })),
  groups: []
})

const envOf = (s: Pick<Server, 'reachFrom'>): string | null => s.reachFrom

/**
 * Which service a call goes to, by the rows it names in the joined state: null is home's. The list itself, its groups
 * and access are home's; what is kept or runs somewhere is asked there.
 */
export function whereOf(method: ServersMethod, params: unknown, state: ServersState, far: ReadonlyMap<string, FarView>): string | null {
  const p = params as Record<string, string | undefined>
  const server = (id: string | undefined): string | null => {
    const s = state.servers.find((x) => x.id === id)
    return s ? envOf(s) : null
  }
  const key = (id: string | undefined): string | null => state.keys.find((k) => k.id === id)?.heldAt ?? null
  switch (method) {
    case 'servers.save': {
      const { id, patch } = params as ServersParams<'servers.save'>
      const before = state.servers.find((s) => s.id === id)
      const via = patch.via === undefined ? before?.via : patch.via
      const from = patch.reachFrom === undefined ? (before?.reachFrom ?? null) : patch.reachFrom
      if (via && server(via) !== from) throw new ServersError('bad-request', { detail: 'a server and the one it is reached through are reached from the same computer' })
      return null
    }
    case 'servers.remove':
    case 'servers.group.save':
    case 'servers.group.remove':
    case 'servers.access.set':
    case 'servers.jobs.set':
      return null
    case 'servers.waits.decide':
      return [...far].find(([, v]) => v.state?.waits.some((w) => w.id === p.waitId))?.[0] ?? null
    case 'servers.pass.end':
      return [...far].find(([, v]) => v.state?.passes.some((x) => x.id === p.id))?.[0] ?? null
    case 'servers.record':
      if (p.env !== undefined) return p.env
      break
    case 'servers.secret.ask':
    case 'servers.secret.set': {
      const { of } = params as ServersParams<'servers.secret.ask'>
      return of.at === 'server' ? server(of.id) : key(of.id)
    }
    case 'servers.keys.make':
    case 'servers.keys.import':
      return p.heldAt ?? null
    case 'servers.keys.rename':
    case 'servers.keys.remove':
    case 'servers.keys.replace':
      return key(p.id)
    case 'servers.keys.install': {
      const row = state.keys.find((k) => k.id === p.id)
      const to = state.servers.find((s) => s.id === p.serverId)
      if (row && to && (row.heldAt ?? null) !== envOf(to)) throw new ServersError('key-elsewhere', { what: row.name, on: to.name })
      return to ? envOf(to) : null
    }
  }
  const envs = new Set(touched(method, params, state).map(server))
  if (envs.size > 1) throw new ServersError('bad-request', { detail: 'these servers are reached from different computers' })
  return [...envs][0] ?? null
}

/** This computer's own files a new copy names: each is judged here before the service hears of it. */
export const placesHere = (params: ServersParams<'servers.transfers.start'>, env: string): { file: string; write: boolean }[] => {
  const at = (x: TransferPlace, write: boolean): { file: string; write: boolean }[] => (x.at === 'computer' && x.env === env ? [{ file: x.file, write }] : [])
  return [...params.from.flatMap((x) => at(x, false)), ...at(params.to, true)]
}

/** What an agent is shown of the state: no server that is Off to it, and of what runs and waits its own thread's alone. */
export function agentView(state: ServersState, by: Extract<ServerActor, { who: 'agent' }>): ServersState {
  const { sessionId } = by
  const servers = state.servers.filter((s) => accessFor(by, s, state.groups) !== 'off')
  const seen = new Set(servers.map((s) => s.id))
  const mine = <T extends { sessionId: string | null }>(rows: readonly T[]): T[] => rows.filter((r) => r.sessionId === sessionId)
  const on = <T extends { serverId: string }>(rows: readonly T[]): T[] => rows.filter((r) => seen.has(r.serverId))
  return {
    ...state,
    servers,
    live: on(state.live),
    hostKeys: on(state.hostKeys),
    pairs: state.pairs.filter((p) => seen.has(p.fromId) && seen.has(p.toId)),
    keys: state.keys.map((k) => ({ ...k, installs: on(k.installs) })),
    terminals: mine(state.terminals),
    runs: mine(state.runs),
    waits: mine(state.waits),
    passes: mine(state.passes),
    web: mine(state.web),
    transfers: state.transfers.filter((t) => t.by.who === 'agent' && t.by.sessionId === sessionId)
  }
}
