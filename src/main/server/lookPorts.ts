/**
 * The loopback endpoints on this computer that are a thread's dev server,
 * each bound to the listener it stands for. A prototype look runs live in a
 * frame only at one of these (src/main/lookLive.ts), and only while that
 * same listener answers there:
 *
 *  - a live `port` row of this host (threadPorts.ts) whose own process is
 *    the one listening on the port now, at the loopback address it listens
 *    on. The row alone vouches for nothing: the host's listeners are read
 *    (`ss`, `lsof`), and a port where any other process answers on that
 *    address is no endpoint at all;
 *  - a port this Mac forwards from another host (remote/macPorts.ts): the
 *    app's own socket on 127.0.0.1, so it is the forward for as long as it
 *    is bound.
 *
 * `key` names the row or forward and its listener, so a server that later
 * takes the number is another grant with a session of its own. `host` is
 * the literal address the frame goes to: never a name, which could resolve
 * to another listener on the same number. `sessionId` is the thread the
 * server is filed under: a look runs at its own thread's server and no
 * other thread's. The app's own listeners are never one.
 *
 * Set by server/index.ts at boot; empty until then, and on a host with no
 * window.
 */
export type LookHost = '127.0.0.1' | '[::1]'

export interface LookPort {
  port: number
  /** The loopback address its listener answers on, as a URL's host. */
  host: LookHost
  /** The row or forward and its listener: it changes when another server takes the number. */
  key: string
  /** The thread the server is filed under; null where it is no thread's (a dev run's forward). */
  sessionId: string | null
  /**
   * A server's web app (servers/web.ts): the name its page has here and what it speaks. A stranger's page, so no look
   * runs at it, and the browser keeps it to that name (browser/session.ts `siteRefusal`).
   */
  web?: { site: string; scheme: 'http' | 'https' | null }
}

/** What the fence reads: the endpoints as last read, and a fresh read of them. */
export interface LookPortsSource {
  read(): readonly LookPort[]
  /** Reads the rows, the forwards and (with `listeners`) the host's listeners anew. */
  refresh(opts?: { listeners?: boolean }): Promise<void>
}

let source: LookPortsSource | null = null

export function setLookPorts(next: LookPortsSource | null): void {
  source = next
}

export function lookPorts(): readonly LookPort[] {
  try {
    return source?.read() ?? []
  } catch {
    return []
  }
}

/** A fresh read before a grant is given or looked at again; a failed read leaves no endpoint standing. */
export async function refreshLookPorts(opts?: { listeners?: boolean }): Promise<void> {
  await source?.refresh(opts)
}

/** A forward's key, from the Mac's id for it (`MacPortForwards.held`) and the Mac's number. */
export const forwardKey = (id: string, macPort: number): string => `fwd-${id}-${macPort}`

let withdraw: ((key: string) => Promise<boolean>) | null = null

/** Set by src/main/lookLive.ts: how a look's way to an endpoint is taken from it; false while that is not confirmed. */
export function setLookWithdraw(fn: ((key: string) => Promise<boolean>) | null): void {
  withdraw = fn
}

/**
 * Before the Mac lets go of a forward's listener (remote/macPorts.ts): every look running at it loses its way to
 * the number first, so nothing else on this computer that takes the number next is ever in a look's reach. True
 * once every look session at it is confirmed cut off (or none ran there, or this process has no window); false
 * while one is not, and the caller keeps the number.
 */
export async function withdrawLookEndpoint(key: string): Promise<boolean> {
  return withdraw ? withdraw(key) : true
}

const valid = (port: unknown): port is number => typeof port === 'number' && Number.isInteger(port) && port > 0 && port < 65_536

/** A listener as the host's scan prints it (threadPortsParse.ts `Listener`). */
export interface LookListener {
  port: number
  pid: number
  /** 127.0.0.1, 0.0.0.0, *, [::1], [::], or an address of another interface. */
  address: string
}

/** The bound addresses a connection to each loopback literal can land on. `*` and `[::]` may take either family's. */
const REACHES: Record<LookHost, ReadonlySet<string>> = {
  '127.0.0.1': new Set(['127.0.0.1', '0.0.0.0', '*', '[::]']),
  '[::1]': new Set(['[::1]', '[::]', '*'])
}
/** The bound addresses that are certain to answer each literal: a dual-stack `[::]` is not certain for 127.0.0.1. */
const ANSWERS: Record<LookHost, ReadonlySet<string>> = {
  '127.0.0.1': new Set(['127.0.0.1', '0.0.0.0', '*']),
  '[::1]': new Set(['[::1]', '[::]', '*'])
}

/** Whether `pid` is `root` or a process under it (a server's own workers share its socket). */
function under(pid: number, root: number, parents: ReadonlyMap<number, number>): boolean {
  for (let at: number | undefined = pid, hops = 0; at !== undefined && hops < 32; at = parents.get(at), hops++) if (at === root) return true
  return false
}

/**
 * The loopback literal a row's own process answers on, with no other
 * process's listener in reach of it on that port; null when its process
 * does not listen there now, or shares the number with a stranger.
 */
export function rowHost(port: number, pid: number, listeners: readonly LookListener[], parents: ReadonlyMap<number, number> = new Map()): LookHost | null {
  const on = listeners.filter((each) => each.port === port)
  for (const host of ['127.0.0.1', '[::1]'] as const) {
    const reach = on.filter((each) => REACHES[host].has(each.address))
    if (reach.some((each) => ANSWERS[host].has(each.address)) && reach.every((each) => under(each.pid, pid, parents))) return host
  }
  return null
}

/**
 * The endpoints that stand now: each live row of this host whose own
 * process is the port's listener, and each bound forward, less the app's
 * own ports (`own`: its local server, its gateway, its remote listener; a
 * row that named one would be a mistake of the ledger's).
 */
export function lookPortsOf(
  rows: readonly { id: string; identifier: string; sessionId: string; pid?: number | null; removedAt?: number | null }[],
  listeners: readonly LookListener[],
  forwards: readonly { id: string; macPort: number | null; sessionId: string | null; web?: LookPort['web'] }[],
  own: readonly (number | null | undefined)[] = [],
  parents: ReadonlyMap<number, number> = new Map()
): LookPort[] {
  const mine = new Set(own.filter(valid))
  const out: LookPort[] = []
  for (const row of rows) {
    const port = Number(row.identifier)
    if (row.removedAt || !valid(port) || mine.has(port) || !row.pid) continue
    const host = rowHost(port, row.pid, listeners, parents)
    if (host) out.push({ port, host, key: `row-${row.id}-${row.pid}`, sessionId: row.sessionId })
  }
  for (const forward of forwards) {
    if (valid(forward.macPort) && !mine.has(forward.macPort)) out.push({ port: forward.macPort, host: '127.0.0.1', key: forwardKey(forward.id, forward.macPort), sessionId: forward.sessionId, ...(forward.web ? { web: forward.web } : {}) })
  }
  return out
}

/** What a source reads the endpoints from. */
export interface LookPortsDeps {
  rows(): Parameters<typeof lookPortsOf>[0]
  forwards(): Parameters<typeof lookPortsOf>[2]
  own(): readonly (number | null | undefined)[]
  /** The host's listeners and process tree; a failed scan answers none. */
  scan(): Promise<{ listeners: readonly LookListener[]; parents: ReadonlyMap<number, number> }>
}

/**
 * The source server/index.ts sets: the endpoints as of the last refresh. A
 * refresh reads the listeners only when asked to and when this host has a
 * row to check; otherwise the rows keep what the last scan said of them.
 */
export function lookPortsSource(deps: LookPortsDeps): LookPortsSource {
  let held: readonly LookPort[] = []
  let scanned: Awaited<ReturnType<LookPortsDeps['scan']>> = { listeners: [], parents: new Map() }
  return {
    read: () => held,
    async refresh(opts) {
      const rows = deps.rows()
      if (opts?.listeners !== false && rows.length) scanned = await deps.scan().catch(() => ({ listeners: [], parents: new Map() }))
      held = lookPortsOf(rows, scanned.listeners, deps.forwards(), deps.own(), scanned.parents)
    }
  }
}
