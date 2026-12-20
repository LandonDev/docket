import { isIP } from 'node:net'
import { networkInterfaces } from 'node:os'
import { embeddedV4, v4, v6 } from './addresses'

/**
 * What a page of the in-app browser may ask the network for (docs/agents/browser.md "The open web"). A page is code
 * from anywhere, steered by anyone, so the rule is an allow-list: the public internet over http(s) and WebSocket, and
 * the one thing on this computer a thread may see, its own dev server. Everything else is refused: this computer's
 * loopback (Docket's local server, its gateway, its app tools, the dev renderer, another thread's server), his LAN, his
 * tailnet, link-local and the cloud metadata address, Docket's own pages by their public names, and every scheme but
 * the web's (`file:`, `tempcode-app:`, `tempcode-asset:`, `chrome:`, `devtools:`).
 *
 * Two layers ask it. The session's request hook asks by address as the page wrote it (`requestRefusal`). The session's
 * proxy asks again with what the name resolved to (`routeOf`), and connects to those very addresses and no others, so a
 * name that answers a public address once and a private one later reaches nothing (session.ts, socks.ts).
 */

export type AddressClass = 'public' | 'loopback' | 'private'
export type LoopbackHost = '127.0.0.1' | '[::1]'

export interface FenceFacts {
  /** The loopback literal a dev server of the asker answers on at this port, or null: the one way to this computer. */
  server(port: number): LoopbackHost | null
  /** Whether the address is a page of Docket's own, here or on a linked computer (remote/tempcodeOrigins.ts). */
  own(url: string): boolean
  /** Whether an address literal is one of this computer's own (its public IPv6 included); default `isOwnAddress`. */
  self?(address: string): boolean
  /** Whether an address literal lies in one of this computer's own networks (its prefixes); default `inOwnNetwork`. */
  near?(address: string): boolean
}

function classOfV4(b: readonly number[]): AddressClass {
  const [a, c] = [b[0]!, b[1]!]
  if (a === 127) return 'loopback'
  if (
    a === 0 || // "this network": 0.0.0.0 reaches this computer's own listeners
    a === 10 ||
    (a === 100 && c >= 64 && c <= 127) || // carrier-grade NAT: his tailnet
    (a === 169 && c === 254) || // link-local, the cloud metadata address among them
    (a === 172 && c >= 16 && c <= 31) ||
    (a === 192 && c === 168) ||
    (a === 192 && c === 0) || // protocol assignments and TEST-NET-1
    (a === 198 && (c === 18 || c === 19)) || // benchmarking
    (a === 198 && c === 51 && b[2] === 100) ||
    (a === 203 && c === 0 && b[2] === 113) ||
    a >= 224 // multicast, reserved and broadcast
  )
    return 'private'
  return 'public'
}

function classOfV6(b: readonly number[]): AddressClass {
  const zeros = (from: number, to: number): boolean => b.slice(from, to).every((x) => x === 0)
  if (zeros(0, 15) && b[15] === 1) return 'loopback'
  if (zeros(0, 16)) return 'private'
  // an IPv4 address inside an IPv6 one is that IPv4 address
  const four = embeddedV4(b)
  if (four) return classOfV4(four)
  if (
    zeros(0, 12) || // IPv4-compatible, long retired
    (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) || // local NAT64
    (b[0] === 0x01 && b[1] === 0 && zeros(2, 8)) || // discard
    (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0) || // Teredo
    (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) || // documentation
    (b[0] === 0x20 && b[1] === 0x02) || // 6to4
    (b[0]! & 0xfe) === 0xfc || // unique local
    (b[0] === 0xfe && (b[1]! & 0x80) === 0x80) || // link-local and the old site-local
    b[0] === 0xff // multicast
  )
    return 'private'
  return 'public'
}

/** What an address literal is: the public internet, this computer, or a network of his. Null when it is a name. */
export function classOfAddress(host: string): AddressClass | null {
  const four = v4(host)
  if (four) return classOfV4(four)
  const six = v6(host)
  return six ? classOfV6(six) : null
}

/** An address literal in one spelling: IPv4 as written, IPv6 as its sixteen bytes. */
const addressKey = (host: string): string | null => {
  const four = v4(host)
  if (four) return four.join('.')
  const six = v6(host)
  if (!six) return null
  return embeddedV4(six)?.join('.') ?? six.join('.')
}

let own: { at: number; keys: Set<string>; nets: Prefix[] } = { at: 0, keys: new Set(), nets: [] }

/** A network as a byte prefix: an address's bytes and how many leading bits name the network. */
interface Prefix {
  bytes: number[]
  bits: number
}

const bytesOf = (address: string): number[] | null => {
  const six = v4(address) ? null : v6(address)
  return v4(address) ?? (six ? (embeddedV4(six) ?? six) : null)
}

/** The prefixes of an interface list's non-loopback rows (`cidr`, as `os.networkInterfaces` gives it). */
export function networksOf(rows: readonly { cidr?: string | null; internal?: boolean }[]): Prefix[] {
  const out: Prefix[] = []
  for (const row of rows) {
    if (row.internal || !row.cidr) continue
    const [address, size] = row.cidr.split('/') as [string, string | undefined]
    const bytes = bytesOf(address.split('%')[0]!)
    const bits = Number(size)
    // a host route (/32, /128) is the computer itself, which `isOwnAddress` holds; a whole-world prefix is no network
    if (!bytes || !Number.isInteger(bits) || bits <= 0 || bits >= bytes.length * 8) continue
    out.push({ bytes, bits })
  }
  return out
}

/** Whether an address lies inside one of these networks. */
export function withinNetworks(address: string, nets: readonly Prefix[]): boolean {
  const bytes = bytesOf(address.replace(/^\[|\]$/g, '').split('%')[0]!)
  if (!bytes) return false
  return nets.some((net) => {
    if (net.bytes.length !== bytes.length) return false
    for (let bit = 0; bit < net.bits; bit++) {
      const byte = bit >> 3
      const mask = 0x80 >> (bit & 7)
      if ((net.bytes[byte]! & mask) !== (bytes[byte]! & mask)) return false
    }
    return true
  })
}

function readOwn(): void {
  const now = Date.now()
  if (now - own.at <= 5_000) return
  const keys = new Set<string>()
  const rows = Object.values(networkInterfaces()).flatMap((r) => r ?? [])
  for (const row of rows) {
    const key = addressKey(row.address)
    if (key) keys.add(key)
  }
  own = { at: now, keys, nets: networksOf(rows) }
}

/** Whether an address lies on one of this computer's own networks: his home network over IPv6 is public by class. */
export function inOwnNetwork(address: string): boolean {
  readOwn()
  return withinNetworks(address, own.nets)
}
/**
 * Whether an address is one of this computer's own: a public address of its own interfaces reaches every listener bound
 * to all of them (a dev server on `::`, file sharing, a remote login), as loopback does. Read again every five seconds.
 */
export function isOwnAddress(address: string): boolean {
  readOwn()
  const key = addressKey(address)
  return key !== null && own.keys.has(key)
}

/** A name that means this computer whatever a resolver says. */
export const isLocalName = (host: string): boolean => {
  const h = host.replace(/\.$/, '').toLowerCase()
  return h === 'localhost' || h.endsWith('.localhost')
}

/** An address as a loopback grant names it. */
const literal = (host: string): LoopbackHost | null => {
  const six = v6(host)
  if (six) return classOfV6(six) === 'loopback' && six.slice(0, 10).every((x) => x === 0) && six[10] !== 255 ? '[::1]' : null
  return host === '127.0.0.1' ? '127.0.0.1' : null
}

const WEB = new Set(['http:', 'https:', 'ws:', 'wss:'])
const portOf = (u: URL): number => Number(u.port || (u.protocol === 'https:' || u.protocol === 'wss:' ? 443 : 80))

export const FENCE_WORDS = {
  address: 'not an address a page may open',
  scheme: 'only web addresses (http and https) open here',
  docket: "Docket's own pages are off limits to the browser",
  local: 'this computer is off limits to a page, but for the dev servers of its own thread',
  network: 'his own networks are off limits to a page'
} as const

/**
 * Why a page may not ask for this address, or null. A name is let through here and judged at the proxy, where it is
 * resolved; an address literal and `localhost` are judged at once.
 */
export function requestRefusal(url: string, facts: FenceFacts): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return FENCE_WORDS.address
  }
  // a page's own data; a blob: names its origin's bytes and reaches nothing new
  if (u.protocol === 'data:' || u.protocol === 'blob:' || u.protocol === 'about:') return null
  if (!WEB.has(u.protocol)) return FENCE_WORDS.scheme
  if (facts.own(url)) return FENCE_WORDS.docket
  const host = u.hostname
  if (isLocalName(host)) return facts.server(portOf(u)) ? null : FENCE_WORDS.local
  const kind = classOfAddress(host)
  if (kind === null) return null
  if (kind === 'public') {
    const bare = host.replace(/^\[|\]$/g, '')
    if ((facts.self ?? isOwnAddress)(bare)) return FENCE_WORDS.local
    return (facts.near ?? inOwnNetwork)(bare) ? FENCE_WORDS.network : null
  }
  if (kind === 'private') return FENCE_WORDS.network
  return literal(host) !== null && facts.server(portOf(u)) === literal(host) ? null : FENCE_WORDS.local
}

/** Why a page's own frame may not go to this address, or null: a web page, never a data: or blob: document in its place. */
export function navigationRefusal(url: string, facts: FenceFacts): string | null {
  if (url === 'about:blank') return null
  return /^https?:/i.test(url) ? requestRefusal(url, facts) : FENCE_WORDS.scheme
}

/**
 * The addresses a connection to `host:port` may use, or null when it is refused: asked by the proxy with what the name
 * resolved to. Every address must be public; a name that resolves to even one address of his networks is refused whole.
 * This computer is reached only at a dev server of the asker, at the literal its listener answers on.
 */
export function routeOf(host: string, port: number, resolved: readonly string[], facts: FenceFacts): string[] | null {
  const authority = isIP(host) === 6 ? `[${host}]` : host
  if (facts.own(`http://${authority}:${port}`)) return null
  const granted = facts.server(port)
  if (isLocalName(host)) return granted ? [granted.replace(/^\[|\]$/g, '')] : null
  if (!resolved.length) return null
  const self = facts.self ?? isOwnAddress
  const kinds = resolved.map((a) => classOfAddress(a))
  const near = facts.near ?? inOwnNetwork
  if (kinds.every((k) => k === 'public') && !resolved.some((a) => self(a) || near(a))) return [...resolved]
  // one loopback literal, and the asker's own server is listening there
  if (resolved.length === 1 && granted !== null && literal(resolved[0]!) === granted && isIP(host)) return [granted.replace(/^\[|\]$/g, '')]
  return null
}
