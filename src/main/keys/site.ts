/**
 * Whether a page's site is one an item is saved for (plan r7-browser §5 step 3). The page's site comes from the
 * browser's own side (Electron's frame origin, the debugger's frame tree), never from the page's script; this only
 * compares. Both sides go through the WHATWG parser, so a Unicode host is compared as its punycode and a look-alike
 * (Cyrillic "а" for Latin "a") is another host. A trailing dot is dropped. A mismatch is a refusal, never a louder card.
 *
 * The rule, stricter than 1Password's own fill:
 * - the page is https, or plain http only on this computer's own loopback (a dev server);
 * - an item saved for https never fills a page on http;
 * - the page's host is the saved host or a name under it (`login.example.com` for `example.com`), never a parent, a
 *   neighbour that ends the same (`badexample.com`) or a name that only starts with it (`example.com.evil.io`);
 * - a saved address is an exact host when it is an IP address, and a saved host of one label fills nothing but
 *   `localhost` (an item saved as `com` would match every site);
 * - a saved port must be the page's port; with none saved, the page is on its scheme's own port;
 * - on this computer's loopback or his own networks (10/8, 172.16/12, 192.168/16, 169.254/16, `.local`, `.lan`,
 *   `.home.arpa`, IPv6 local and link-local) only the exact origin saved, its port written out, matches: any thread
 *   can start a server on a port there, and its script would read what is typed;
 * - a saved host that is a shared hosting or country suffix (`github.io`, `vercel.app`, `co.uk`: `SHARED_SUFFIXES`)
 *   fills nothing, since every tenant under it is someone else.
 */

export interface Site {
  scheme: 'http' | 'https'
  host: string
  /** '' for the scheme's own */
  port: string
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/

/**
 * Suffixes under which anyone may hold a name: shared hosting, and the two-part country registries. Pinned here, since
 * no public suffix list is in the tree; an item saved for one of them is refused whole.
 */
export const SHARED_SUFFIXES: ReadonlySet<string> = new Set([
  'github.io', 'gitlab.io', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'herokuapp.com', 'web.app', 'firebaseapp.com',
  'azurewebsites.net', 'cloudfront.net', 'appspot.com', 'glitch.me', 'onrender.com', 'fly.dev', 'ngrok.io', 'ngrok-free.app',
  'blogspot.com', 's3.amazonaws.com', 'repl.co', 'replit.app', 'surge.sh', 'neocities.org', 'wordpress.com', 'myshopify.com',
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'com.au', 'net.au', 'org.au', 'co.nz', 'co.jp', 'ne.jp', 'or.jp', 'com.br',
  'com.cn', 'com.mx', 'co.in', 'co.za', 'com.sg', 'com.tr', 'co.kr', 'com.ar', 'com.tw', 'com.hk'
])

/** This computer's loopback, or one of his own networks: a page any thread could be serving. */
function isLocal(host: string): boolean {
  if (LOOPBACK.has(host) || host.endsWith('.localhost')) return true
  if (/\.(local|lan|home\.arpa|internal)$/.test(host)) return true
  if (IPV4.test(host)) {
    const [a, b] = host.split('.').map(Number) as [number, number]
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a === 0
  }
  if (host.startsWith('[')) return /^\[(::1|f[cd][0-9a-f]{0,2}:|fe[89ab][0-9a-f]?:)/i.test(host)
  return false
}

/** A site as the browser would name it, or null for what is not an http or https address with a host. */
export function siteOf(address: string): Site | null {
  const raw = address.trim()
  if (!raw || raw.length > 2_000) return null
  let u: URL
  try {
    // a saved site with no scheme ("example.com") is read as https, as 1Password reads it
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`)
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (u.username || u.password) return null
  const host = u.hostname.toLowerCase().replace(/\.+$/, '')
  if (!host) return null
  return { scheme: u.protocol === 'https:' ? 'https' : 'http', host, port: u.port }
}

export const siteWords = (s: Site): string => `${s.scheme}://${s.host}${s.port ? `:${s.port}` : ''}`

const isIp = (host: string): boolean => IPV4.test(host) || host.startsWith('[')

/** Whether a page on `page` may take an item saved for `saved`. */
export function siteMatches(page: Site, saved: Site): boolean {
  const loopback = LOOPBACK.has(page.host)
  if (page.scheme === 'http' && !loopback) return false
  if (saved.scheme === 'https' && page.scheme !== 'https') return false
  // this computer or his networks: the exact origin, its port written out, or nothing
  if (isLocal(page.host) || isLocal(saved.host)) return !!saved.port && page.scheme === saved.scheme && page.host === saved.host && page.port === saved.port
  if (SHARED_SUFFIXES.has(saved.host)) return false
  if (saved.port ? page.port !== saved.port : page.port !== '') return false
  if (isIp(saved.host) || isIp(page.host)) return page.host === saved.host
  if (!saved.host.includes('.') && saved.host !== 'localhost') return false
  return page.host === saved.host || page.host.endsWith(`.${saved.host}`)
}

/** The saved site the page matches, or why none does, in words a thread may read. */
export function matchSite(pageOrigin: string, saved: readonly string[], title: string): { site: string } | { refusal: string } {
  const page = siteOf(pageOrigin)
  if (!page) return { refusal: 'the page\'s site could not be named, so nothing is typed' }
  if (page.scheme === 'http' && !LOOPBACK.has(page.host)) return { refusal: `${siteWords(page)} is not https, so nothing is typed` }
  const sites = saved.map(siteOf).filter((s): s is Site => !!s)
  if (!sites.length) return { refusal: `${JSON.stringify(title)} has no saved website, so it signs in nowhere` }
  if (sites.some((s) => siteMatches(page, s))) return { site: siteWords(page) }
  return { refusal: `${JSON.stringify(title)} is saved for ${sites.map((s) => s.host).slice(0, 3).join(', ')}, and this page is ${siteWords(page)}` }
}
