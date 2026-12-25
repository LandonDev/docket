import { requestRefusal, type FenceFacts } from './server/browser/fence'

/**
 * The rules an HTML file's live page is held to (htmlPage.ts), apart from Electron so each is tested alone. An address
 * is `docket-page://<id>/<path under the page's root>`: the id is random, names one view, and answers only while that
 * view is open.
 */

export const PAGE_SCHEME = 'docket-page'
const ID = /^[a-f0-9]{32}$/

export const pageOrigin = (id: string): string => `${PAGE_SCHEME}://${id}`
export const pageAddress = (id: string, path: string): string => `${pageOrigin(id)}/${path.split('/').map(encodeURIComponent).join('/')}`

/** The view and the file an address names; null when it is no page's address. */
export function pageAt(url: string): { id: string; path: string } | null {
  try {
    const u = new URL(url)
    if (u.protocol !== `${PAGE_SCHEME}:` || !ID.test(u.hostname) || u.port || u.username || u.password) return null
    return { id: u.hostname, path: decodeURIComponent(u.pathname.slice(1)) }
  } catch {
    return null
  }
}

/** The web address a page's `//cdn.site/x.js` means: the scheme it took from the page is not the site's. */
export function protocolRelative(url: string): string | null {
  const rest = /^docket-page:\/\/([^/?#]+\.[^/?#]+.*)$/i.exec(url)?.[1]
  return rest ? `https://${rest}` : null
}

/** What a page may reach over the network: the public web, or nothing. */
export type WebFacts = Omit<FenceFacts, 'server'>

/**
 * Whether a page may ask for an address. Its own files and its own data pass; the web does where the page has it, but
 * for this computer, his networks and Docket's own pages (server/browser/fence.ts); every other scheme is refused, the
 * app's own (`tempcode-app:`, `tempcode-asset:`) and `file:` among them.
 */
export function pageRequestAllowed(url: string, web: boolean, facts: WebFacts): boolean {
  if (/^(?:data|blob|about):/i.test(url)) return true
  if (pageAt(url)) return true
  const to = protocolRelative(url) ?? url
  return web && requestRefusal(to, { ...facts, server: () => null }) === null
}

/** Where the page's own frame may go: another page of the same view. */
export const pageNavigationAllowed = (url: string, id: string): boolean => pageAt(url)?.id === id

/** An address that opens outside the app, in his browser or his mail app; null for one that opens nowhere. */
export function outsideAddress(url: string, facts: WebFacts): string | null {
  const to = protocolRelative(url) ?? url
  if (/^mailto:/i.test(to)) return to
  return /^https?:/i.test(to) && requestRefusal(to, { ...facts, server: () => null }) === null ? to : null
}

/** How long a press of his lets the page act for it: Chromium's own span for a press. */
export const PRESS_MS = 5_000

/** His presses in a page. One opens at most one address; without one the page opens nothing and says nothing. */
export class Presses {
  private at = -Infinity
  private spent = true
  constructor(private readonly now: () => number = Date.now) {}
  pressed(): void {
    this.at = this.now()
    this.spent = false
  }
  /** He pressed just now. */
  recent(): boolean {
    return this.now() - this.at < PRESS_MS
  }
  /** The one thing a press may open, taken. */
  take(): boolean {
    if (this.spent || !this.recent()) return false
    this.spent = true
    return true
  }
}

/** The one permission a page may have, just after a press of his: to put text on the clipboard. */
export const pagePermission = (permission: string, pressed: boolean): boolean => pressed && permission === 'clipboard-sanitized-write'

/** A second wall for a page with no web: Chromium itself refuses what is not the page's own. */
export const walledPolicy = (id: string): string => {
  const own = `${pageOrigin(id)} data: blob:`
  return `default-src ${own} 'unsafe-inline' 'unsafe-eval'; frame-src ${own}; form-action ${own}; webrtc 'block'`
}
