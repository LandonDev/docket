/**
 * What an address typed into the browser pane, or passed to `browser_open`, means (docs/agents/browser.md): one of the
 * thread's own dev servers on this computer, or a web address. The window reads it to say what Return will do; main
 * reads it again and decides (a port is opened only if it is the thread's own; a web address only past the fence).
 */

export type BrowserTarget = { kind: 'server'; port: number; path: string } | { kind: 'web'; url: string }

export const ADDRESS_MAX = 2_000
const LOOPBACK = /^(?:localhost|127\.0\.0\.1|\[::1\])$/i
const validPort = (n: number): boolean => Number.isInteger(n) && n > 0 && n < 65_536

/** A path as a page's address takes it: always under the server's own origin. */
const pathOf = (path: string | undefined): string => (!path ? '/' : path.startsWith('/') ? path : `/${path}`)

/**
 * An address as text. `/checkout` is a path on the thread's only server; `5173`, `:5173/x` and `localhost:5173/x` are a
 * server by its port; `example.com/x` and `https://example.com` are the web (https unless it says http). Null for
 * anything else. With `search`, his own words that are no address become a search (the agent's never do).
 */
export function parseTarget(text: string, servers: readonly number[], o: { search?: boolean } = {}): BrowserTarget | null {
  const t = text.trim()
  if (!t || t.length > ADDRESS_MAX) return null
  if (t.startsWith('/')) return servers.length === 1 ? { kind: 'server', port: servers[0]!, path: t } : null
  const bare = /^:?(\d{2,5})(\/.*)?$/.exec(t)
  if (bare) return validPort(Number(bare[1])) ? { kind: 'server', port: Number(bare[1]), path: pathOf(bare[2]) } : null
  const spaced = /\s/.test(t)
  if (!spaced) {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(t) ? null : `${/^(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(t) ? 'http' : 'https'}://${t}`
    if (withScheme) {
      let u: URL | null = null
      try {
        u = new URL(withScheme)
      } catch {
        u = null
      }
      if (u && (u.protocol === 'http:' || u.protocol === 'https:')) {
        if (LOOPBACK.test(u.hostname)) {
          const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80))
          return validPort(port) ? { kind: 'server', port, path: `${u.pathname}${u.search}${u.hash}` } : null
        }
        // a name with a dot, or an address literal: `docs` alone is a word, not a site
        if (u.hostname.includes('.') || u.hostname.includes(':')) return { kind: 'web', url: u.href }
      }
    }
  }
  return o.search ? { kind: 'web', url: `https://duckduckgo.com/?q=${encodeURIComponent(t)}` } : null
}
