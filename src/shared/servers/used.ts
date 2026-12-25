import { z } from 'zod'
import type { ServersMethod, TransferPlace } from '../contract-servers'

/**
 * Which servers a thread has used (`SessionMeta.servers`, docs/agents/servers.md "9. Terminals in threads"): the
 * record its own host keeps, so a window knows from the thread's row alone that a server belongs beside it, after a
 * restart and after the thread has ended too. The row carries ids, never a name, an address or a command: session rows
 * go to every key. A subagent's row says which terminals and commands are its own; its root's says the servers of both.
 */
export interface ServerUse {
  id: string
  /** terminals and commands this very session started there, newest last */
  made: string[]
}
/** Of what one session started on one server, this many are told from another's. */
export const MADE_MAX = 40
export const SERVERS_USED_MAX = 50
export const ServerUseSchema = z.object({ id: z.string().min(1).max(64), made: z.array(z.string().min(1).max(64)).max(MADE_MAX) })
export const ServersUsedSchema = z.array(ServerUseSchema).max(SERVERS_USED_MAX)

/** The record after one act. The same array when it says nothing new, so a caller writes and pushes by identity. */
export function usedAfter(prev: readonly ServerUse[], uses: readonly ServerUse[]): readonly ServerUse[] {
  let next = prev
  for (const { id, made } of uses) {
    const was = next.find((u) => u.id === id)
    const fresh = made.filter((m) => !was?.made.includes(m))
    if (was && !fresh.length) continue
    const now: ServerUse = { id, made: [...(was?.made ?? []), ...fresh].slice(-MADE_MAX) }
    next = was ? next.map((u) => (u.id === id ? now : u)) : [...next, now].slice(-SERVERS_USED_MAX)
  }
  return next
}

/** A stored record read back; one that does not read is none. */
export function parseUsed(json: string | null | undefined): ServerUse[] {
  if (!json) return []
  try {
    const read = ServersUsedSchema.safeParse(JSON.parse(json))
    return read.success ? read.data : []
  } catch {
    return []
  }
}

/** What an agent does on a server that he may want to watch. A look at the list, a test and the setup of one are not. */
const USES: ReadonlySet<string> = new Set([
  'servers.run',
  'servers.terminal.open',
  'servers.files.list',
  'servers.files.find',
  'servers.files.read',
  'servers.files.write',
  'servers.files.change',
  'servers.transfers.start',
  'servers.web.open'
] satisfies ServersMethod[])
const MAKES: ReadonlySet<string> = new Set(['servers.run', 'servers.terminal.open'] satisfies ServersMethod[])
/** one command on several servers, its answer a run for each */
const EACH = 'servers.run.each'

/** The servers a thread's call used, each with the terminal or commands it started there; none for a call that uses none. */
export function useOf(method: string, params: unknown, done: unknown): ServerUse[] {
  const p = params as { serverId?: string; serverIds?: string[]; from?: TransferPlace[]; to?: TransferPlace }
  if (method === EACH) {
    const runs = (done as { runs?: { id: string; serverId: string }[] } | null | undefined)?.runs ?? []
    return (p.serverIds ?? []).map((id) => ({ id, made: runs.filter((r) => r.serverId === id).map((r) => r.id) }))
  }
  if (!USES.has(method)) return []
  if (method === 'servers.transfers.start') {
    const ids = [...(p.from ?? []), ...(p.to ? [p.to] : [])].flatMap((x) => (x.at === 'server' ? [x.serverId] : []))
    return [...new Set(ids)].map((id) => ({ id, made: [] }))
  }
  const made = MAKES.has(method) ? (done as { id?: unknown } | null | undefined)?.id : null
  return p.serverId ? [{ id: p.serverId, made: typeof made === 'string' ? [made] : [] }] : []
}
