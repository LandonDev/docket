import type { ServerActor, ServersParams, ServerWeb, ServersState } from '../contract-servers'

/**
 * Web apps through a server (docs/agents/servers.md "12. Web apps through a server"), pure: how the list moves as one is
 * opened and closed, what a port is known for, and the address each app has here.
 */

/** The row an open makes, or the one already there for that port: his own, wherever he opens it, or that thread's. */
export function webOpened(rows: readonly ServerWeb[], p: ServersParams<'servers.web.open'>, by: ServerActor, o: { id(): string; now: number; scheme: ServerWeb['scheme'] }): ServerWeb {
  const host = p.host ?? '127.0.0.1'
  const its = (w: ServerWeb): boolean => (by.who === 'agent' ? w.openedBy.who === 'agent' && w.sessionId === by.sessionId : w.openedBy.who !== 'agent')
  const was = rows.find((w) => w.serverId === p.serverId && w.host === host && w.port === p.port && its(w))
  const on = [...new Set([...(was?.open ? was.on : []), ...(p.on ? [p.on] : [])])].slice(-20)
  return {
    id: was?.id ?? o.id(),
    serverId: p.serverId,
    host,
    port: p.port,
    name: was?.name ?? p.name ?? null,
    kept: was?.kept ?? by.who !== 'agent',
    scheme: o.scheme,
    open: true,
    on,
    at: [],
    error: null,
    // his: the thread he has it beside, whose pages alone may show it (browser/session.ts)
    sessionId: by.who === 'agent' ? by.sessionId : (p.sessionId ?? was?.sessionId ?? null),
    openedBy: by,
    openedAt: o.now
  }
}
export const webPut = (rows: readonly ServerWeb[], row: ServerWeb): ServerWeb[] => (rows.some((w) => w.id === row.id) ? rows.map((w) => (w.id === row.id ? row : w)) : [...rows, row])
/** The list with these closed: his stay in it, a thread's go. The same array when none was open. */
export function webClosed(rows: ServerWeb[], which: (w: ServerWeb) => boolean): ServerWeb[] {
  if (!rows.some((w) => w.open && which(w))) return rows
  return rows.flatMap((w) => (!which(w) ? [w] : w.kept ? [{ ...w, open: false, on: [], at: [], error: null }] : []))
}

/** Ports that are known for one thing. A database's is never asked for a page: a stranger's bytes there are an error in its log, and enough of them shut its door. */
const DATABASES: Record<number, string> = { 1433: 'SQL Server', 1521: 'Oracle', 3306: 'MySQL', 5432: 'PostgreSQL', 6379: 'Redis', 6432: 'PgBouncer', 9042: 'Cassandra', 11211: 'Memcached', 27017: 'MongoDB', 33060: 'MySQL' }
const OTHERS: Record<number, string> = { 21: 'FTP', 22: 'SSH', 25: 'Mail', 53: 'DNS', 110: 'Mail', 111: 'RPC', 143: 'Mail', 465: 'Mail', 587: 'Mail', 631: 'Printing', 993: 'Mail', 995: 'Mail' }
const PAGES: Record<number, string> = { 80: 'Web server', 443: 'Web server', 3000: 'Web app', 5601: 'Kibana', 8006: 'Proxmox', 8080: 'Web app', 8086: 'InfluxDB', 8096: 'Jellyfin', 8123: 'Home Assistant', 8443: 'Web app', 8888: 'Jupyter', 9000: 'Web app', 9090: 'Prometheus', 9200: 'Elasticsearch', 9443: 'Portainer', 15672: 'RabbitMQ', 19999: 'Netdata' }
export const DATABASE_PORTS: ReadonlySet<number> = new Set(Object.keys(DATABASES).map(Number))
export const knownPort = (port: number): string | null => DATABASES[port] ?? OTHERS[port] ?? PAGES[port] ?? null
export const isPagePort = (port: number): boolean => !DATABASES[port] && !OTHERS[port]

/** FNV-1a over UTF-16, twice with other seeds: a name's tail, not a secret. */
const tail = (text: string): string => {
  let [a, b] = [0x811c9dc5, 0x01000193]
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193)
    b = Math.imul(b ^ text.charCodeAt(i), 0x5bd1e995)
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`.slice(0, 10)
}
/**
 * The name an app's page has here: a name of its machine's own under `.localhost`, which every browser takes for this
 * computer. A cookie goes by name and never by port, so at `localhost` every server's app would read every other's. The
 * tail is made of what the server is and where it points: a server that takes another's name, or is pointed at another
 * machine, finds nothing the one before it left.
 */
export function webSite(web: Pick<ServerWeb, 'serverId' | 'host'>, servers: ServersState['servers']): string {
  const s = servers.find((x) => x.id === web.serverId)
  const slug = (s?.name ?? 'server').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30).replace(/-$/, '') || 'server'
  return `${slug}-${tail([web.serverId, s?.host, s?.port, s?.user, web.host].join('\n'))}.localhost`
}
export const webAddress = (web: Pick<ServerWeb, 'serverId' | 'host' | 'scheme'>, port: number, servers: ServersState['servers']): string => `${web.scheme ?? 'http'}://${webSite(web, servers)}:${port}/`
/** Where it answers on this computer; null while it does not. */
export const seatOf = (web: Pick<ServerWeb, 'at'>, env: string | null): ServerWeb['at'][number] | null => web.at.find((a) => a.env === env) ?? null
/** The number asked for here: a low one is the system's to give, so it moves up (443 to 8443). */
export const wantedPort = (port: number): number => (port < 1024 ? port + 8000 : port)
