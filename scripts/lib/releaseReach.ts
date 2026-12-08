/**
 * What a release takes to reach him (docs/agents/code-only-updates.md "What a release takes to reach him"), said by
 * release.ts in one line before its last, which a batch's release step carries onto the board and into the master's
 * report (batch.ts `releaseReach`):
 *
 *   release-477: a quick update for the Mac on 1.0.476 (Restart to update)
 *   release-477: needs a full release (Publish): scripts/app-mcp-bridge.mjs changed
 *
 * The Mac takes a code-only update only on its own bundle's base (src/main/codeChoice.ts), and the bundle it runs is
 * the newest published release once he has installed it, so the pack's base stamp is held to that release's: its
 * version as the feed serves it (what Check for updates reads), its tree as git keeps the `v1.0.N` tag
 * release-publish.sh pushes. With the feed out of reach it cannot tell, and says so. And when the box runs an older
 * version than the tag and the host's code changed since, a second line says his Update brings the host half.
 */
import { execFileSync } from 'node:child_process'
import { BASE_PARTS, type BasePart, type CodeBase } from '../../src/main/codeChoice'
import { BOOT_SOURCES, BUNDLE_SHAPE, codeBaseAt, isBesideScript, stablePackage } from './codeBase'

export const FEED = 'https://github.com/LandonDev/docket/releases/latest/download/latest-mac.yml'

/** What the Mac does with the release: takes it at his Restart, needs a full release, or cannot be told. */
export type Reach =
  /** the Mac on that published version takes it at his Restart; an older bundle he has not installed yet may not */
  | { kind: 'quick'; on: string }
  /** the pack was not offered: the host here did not take it, or none runs here (code-pack.ts's own words) */
  | { kind: 'unoffered'; why: string }
  | { kind: 'full'; parts: BasePart[]; files: string[]; electron?: { from: string; to: string } }
  | { kind: 'unknown'; why: string }

/** The one line: the tag, then what it takes. */
export function reachLine(tag: string, reach: Reach): string {
  switch (reach.kind) {
    case 'quick':
      return `${tag}: a quick update for the Mac on ${reach.on} (Restart to update)`
    case 'unoffered':
      return `${tag}: not offered to the Mac as a quick update (${reach.why}): Publish brings it`
    case 'unknown':
      return `${tag}: cannot tell whether the Mac takes it as a quick update (${reach.why})`
    case 'full': {
      // Electron first: a new one changes bun.lock too, and is the bigger news.
      const [first, ...more] = reach.files
      const what = reach.electron
        ? `Electron changed (${reach.electron.from} to ${reach.electron.to})`
        : first
          ? `${first}${more.length ? ` and ${more.length} more` : ''} changed`
          : `${reach.parts.join(', ')} changed`
      return `${tag}: needs a full release (Publish): ${what}`
    }
  }
}

/** "the box runs 1.0.473: Update it for the host half", when the box runs a version before the release and the
 *  host's code changed since (`hostChanged`); else null. */
export function boxLine(boxVersion: string | undefined, release: number, hostChanged: (since: number) => boolean): string | null {
  const running = Number(/^1\.0\.(\d+)$/.exec(boxVersion ?? '')?.[1])
  if (!Number.isFinite(running) || running >= release) return null
  return hostChanged(running) ? `the box runs ${boxVersion}: Update it for the host half` : null
}

/** The parts of two stamps that differ, in BASE_PARTS order. */
export function partsDiffering(a: CodeBase, b: CodeBase): BasePart[] {
  return BASE_PARTS.filter((part) => a[part] !== b[part])
}

/** Which part a changed file belongs to, if any (codeBase.ts names what each part holds). */
export function partOf(path: string): BasePart | null {
  if (path === 'bun.lock') return 'lock'
  if (path.startsWith('resources/') || isBesideScript(path) || (BUNDLE_SHAPE as readonly string[]).includes(path) || path === 'package.json') return 'beside'
  if (path.startsWith('native/tc-computer/') || path === 'scripts/lib/tcComputerBuild.ts') return 'native'
  if ((BOOT_SOURCES as readonly string[]).includes(path)) return 'boot'
  return null
}

const git = (root: string, args: string[], timeout = 20_000): string =>
  execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024 })

/** The files behind the parts that differ between two commits, in BASE_PARTS order. package.json counts only when a
 *  field the stamp holds changed (its version changes with every release). */
export function filesDiffering(root: string, from: string, to: string, parts: readonly BasePart[]): string[] {
  const changed = git(root, ['diff', '--name-only', '-z', from, to]).split('\0').filter(Boolean)
  const pkg = (ref: string): string => stablePackage(git(root, ['show', `${ref}:package.json`]))
  return parts.flatMap((part) =>
    changed.filter((path) => partOf(path) === part && (path !== 'package.json' || pkg(from) !== pkg(to))).sort()
  )
}

/** Whether the host's code (src/main, src/shared) changed from release-`since` to `to`; true when it cannot be read. */
export function hostChangedSince(root: string, since: number, to: string): boolean {
  try {
    return git(root, ['diff', '--name-only', `release-${since}`, to, '--', 'src/main', 'src/shared']).trim() !== ''
  } catch {
    return true
  }
}

/** The version the feed serves (latest-mac.yml's `version:`), or null when it cannot be read in time. */
export async function feedVersion(fetcher: typeof fetch = fetch, timeoutMs = 8000): Promise<string | null> {
  try {
    const res = await fetcher(FEED, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' })
    if (!res.ok) return null
    return /^version: (1\.0\.\d+)\s*$/m.exec(await res.text())?.[1] ?? null
  } catch {
    return null
  }
}

/** The published release's tag as origin has it now: fetched each time, forced, since a publish that is tried again
 *  moves its tag (release-publish.sh pushes `v1.0.N` with -f). The copy here stands only when origin is out of reach;
 *  an origin that answers without the tag has no published tree to hold the release to. */
function publishedTag(root: string, version: string): { tag: string } | { why: string } {
  const tag = `v${version}`
  let remote: string | null
  try {
    remote = git(root, ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`], 30_000).trim()
  } catch {
    remote = null
  }
  if (remote === '') return { why: `the tag ${tag} is not on origin` }
  if (remote !== null) {
    try {
      git(root, ['fetch', '-q', '--no-tags', 'origin', `+refs/tags/${tag}:refs/tags/${tag}`], 30_000)
    } catch {
      return { why: `the tag ${tag} could not be fetched from origin` }
    }
  }
  try {
    git(root, ['rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`])
    return { tag }
  } catch {
    return { why: `origin is out of reach and the tag ${tag} is not here` }
  }
}

/** What the release at `built` (its pack's base `base`) takes to reach him, and what it was held to. */
export async function reachOf(opts: {
  root: string
  built: string
  base: CodeBase | null
  feed?: () => Promise<string | null>
}): Promise<{ reach: Reach; against: string }> {
  if (!opts.base) return { reach: { kind: 'unknown', why: 'the build wrote no base stamp' }, against: 'nothing' }
  // Only the feed says what is published: a v1.0.N tag is pushed before its publish builds, so one whose publish
  // failed would be a bundle that never shipped.
  const served = await (opts.feed ?? feedVersion)()
  if (!served) return { reach: { kind: 'unknown', why: 'the feed was out of reach' }, against: 'nothing' }
  const found = publishedTag(opts.root, served)
  const against = `v${served}, the version the feed serves`
  if ('why' in found) return { reach: { kind: 'unknown', why: found.why }, against }
  const { tag } = found
  const published = codeBaseAt(opts.root, tag)
  if (!published) return { reach: { kind: 'unknown', why: `${tag}'s base could not be read` }, against }
  const parts = partsDiffering(published, opts.base)
  if (!parts.length) return { reach: { kind: 'quick', on: served }, against }
  let files: string[] = []
  try {
    files = filesDiffering(opts.root, tag, opts.built, parts)
  } catch {
    // the parts still say it
  }
  return {
    reach: { kind: 'full', parts, files, ...(parts.includes('electron') ? { electron: { from: published.electron, to: opts.base.electron } } : {}) },
    against
  }
}
