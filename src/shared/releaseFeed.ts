/**
 * What a release has live, read from where an installed app reads it (docs/agents/releases.md "The feed before
 * failed"). A publish step asks this before it says failed, and before it asks a Mac at all: a step's own process can
 * die, or its Mac drop off the link, after the release went out.
 *
 * A release has two halves, each with its feed file and the file that feed names:
 *
 *   the Mac's       latest-mac.yml and the zip          (scripts/release-publish.sh)
 *   the Windows     latest.yml and the installer        (scripts/release-publish-win.sh)
 *
 * A half is `live` when the release's own feed file names the version and the file it names is there at the size it
 * says. A draft's files answer 404 to the public, so a release still in draft reads `absent`. `feed` is the version
 * `releases/latest` serves: what Check for updates fetches.
 */

export const RELEASE_REPO = 'LandonDev/docket'
export const RELEASE_WEB = 'https://github.com'

/** A half of a release: there, not there, or out of reach (the network, a 5xx). */
export type Half = 'live' | 'absent' | 'unknown'

export interface ReleaseState {
  version: string
  /** the version `releases/latest/download/latest-mac.yml` serves; null when it could not be read */
  feed: string | null
  mac: Half
  windows: Half
}

export interface FeedDeps {
  fetch?: typeof fetch
  /** the site the release's files are read from; a proof's stand-in */
  web?: string
  repo?: string
  timeoutMs?: number
}

export const releaseNumber = (version: string | null | undefined): number | null => {
  const m = /^v?1\.0\.(\d+)$/.exec(version ?? '')
  return m ? Number(m[1]) : null
}

/** A feed file's version, the file it names, that file's size and sha512 (electron-builder's latest*.yml). */
export function parseFeedFile(text: string): { version: string | null; path: string | null; size: number | null; sha512: string | null } {
  const version = /^version:\s*(\S+)\s*$/m.exec(text)?.[1] ?? null
  const sizes = new Map<string, number>()
  const hashes = new Map<string, string>()
  const urls: string[] = []
  let url: string | null = null
  for (const line of text.split(/\r?\n/)) {
    const named = /^\s*-\s*url:\s*(\S+)\s*$/.exec(line)
    if (named) urls.push((url = named[1]))
    const size = /^\s+size:\s*(\d+)\s*$/.exec(line)
    if (size && url) sizes.set(url, Number(size[1]))
    const hash = /^\s+sha512:\s*['"]?([A-Za-z0-9+/=]+)['"]?\s*$/.exec(line)
    if (hash && url) hashes.set(url, hash[1])
  }
  const path = /^path:\s*(\S+)\s*$/m.exec(text)?.[1] ?? urls[0] ?? null
  // The top-level sha512 is the path's; a feed without it is read from that file's own `files:` entry.
  const sha512 = /^sha512:\s*['"]?([A-Za-z0-9+/=]+)['"]?\s*$/m.exec(text)?.[1] ?? (path ? (hashes.get(path) ?? null) : null)
  return { version, path, size: path ? (sizes.get(path) ?? null) : null, sha512 }
}

const base = (deps: FeedDeps): string => `${deps.web ?? RELEASE_WEB}/${deps.repo ?? RELEASE_REPO}/releases`

async function read(url: string, deps: FeedDeps, method: 'GET' | 'HEAD' = 'GET'): Promise<Response | Half> {
  try {
    const res = await (deps.fetch ?? fetch)(url, { method, redirect: 'follow', signal: AbortSignal.timeout(deps.timeoutMs ?? 10_000) })
    if (res.status === 404) return 'absent'
    return res.ok ? res : 'unknown'
  } catch {
    return 'unknown'
  }
}

/**
 * One half of release `version`: its own feed file names it, and the file that names is there at its size. With
 * `verify`, the file is read whole and its sha512 held to the feed's (what an install checks): a feed that names
 * another build's installer reads absent. Without it, live means the name and the size match, not the hash: the
 * engine's every-minute reads stay a HEAD, and the box's Windows build verifies before it uploads anything.
 */
export async function halfOf(version: string, feedFile: 'latest-mac.yml' | 'latest.yml', deps: FeedDeps & { verify?: boolean } = {}): Promise<Half> {
  const at = `${base(deps)}/download/v${version}`
  const res = await read(`${at}/${feedFile}`, deps)
  if (typeof res === 'string') return res
  const feed = parseFeedFile(await res.text().catch(() => ''))
  if (feed.version !== version || !feed.path) return 'absent'
  const url = `${at}/${encodeURIComponent(feed.path)}`
  if (deps.verify) {
    if (!feed.sha512) return 'absent'
    const whole = await sha512Of(url, deps)
    return whole === null ? 'unknown' : whole === 'absent' ? 'absent' : whole === feed.sha512 ? 'live' : 'absent'
  }
  const file = await read(url, deps, 'HEAD')
  if (typeof file === 'string') return file
  const length = Number(file.headers.get('content-length'))
  // A size the answer does not give is not held against it; one it gives must be the feed's.
  return feed.size !== null && Number.isFinite(length) && length > 0 && length !== feed.size ? 'absent' : 'live'
}

/** A public file read whole, its sha512 in base64 as electron-builder writes it; 'absent' on a 404, null when unread. */
async function sha512Of(url: string, deps: FeedDeps): Promise<string | 'absent' | null> {
  try {
    const res = await (deps.fetch ?? fetch)(url, { redirect: 'follow', signal: AbortSignal.timeout(20 * 60_000) })
    if (res.status === 404) return 'absent'
    if (!res.ok || !res.body) return null
    const { createHash } = await import('node:crypto')
    const hash = createHash('sha512')
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) hash.update(chunk)
    return hash.digest('base64')
  } catch {
    return null
  }
}

/** The version the feed serves now (latest-mac.yml of `releases/latest`), or null when it cannot be read. */
export async function servedVersion(deps: FeedDeps = {}): Promise<string | null> {
  const res = await read(`${base(deps)}/latest/download/latest-mac.yml`, deps)
  if (typeof res === 'string') return null
  const version = parseFeedFile(await res.text().catch(() => '')).version
  return releaseNumber(version) === null ? null : version
}

export async function releaseState(version: string, deps: FeedDeps = {}): Promise<ReleaseState> {
  const [feed, mac, windows] = await Promise.all([servedVersion(deps), halfOf(version, 'latest-mac.yml', deps), halfOf(version, 'latest.yml', deps)])
  return { version, feed, mac, windows }
}

/** The Mac half shipped: its files are public and the feed names this version, or a later one that took its place. */
export function shipped(state: ReleaseState): boolean {
  const n = releaseNumber(state.version)
  const feed = releaseNumber(state.feed)
  return state.mac === 'live' && n !== null && feed !== null && feed >= n
}

/** The feed serves a later release: publishing this one now would take Latest from it (2026-11-23). */
export function superseded(state: ReleaseState): string | null {
  const n = releaseNumber(state.version)
  const feed = releaseNumber(state.feed)
  return n !== null && feed !== null && feed > n ? state.feed : null
}

const HALF_WORDS: Record<Half, string> = { live: 'live', absent: 'not there', unknown: 'could not be read' }

/** What was found, each half apart: "Mac files live, Windows files not there; the feed serves v1.0.537". */
export function foundWords(state: ReleaseState): string {
  return `Mac files ${HALF_WORDS[state.mac]}, Windows files ${HALF_WORDS[state.windows]}; the feed ${state.feed ? `serves v${state.feed}` : 'could not be read'}`
}
