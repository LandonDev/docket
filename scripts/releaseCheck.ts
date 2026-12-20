/**
 * Is there anything to release since the newest `release-N` tag? The
 * post-commit train and a batch's `release` step both run release.ts; with
 * nothing new since the tag (HEAD is the tagged commit, or every commit
 * since is release bookkeeping) it answers "nothing to release since
 * release-N" and exits 0 without a bump, a commit or a tag. A batch whose
 * end ran again with nothing landed once cut eight empty releases in a row.
 */
import { execFileSync } from 'node:child_process'

export interface CommitSummary {
  subject: string
  files: string[]
}

/** The files a release commit touches, and nothing else. */
const BOOKKEEPING_FILES = new Set(['release.json', 'package.json'])

/** release.ts's own commit: "release: vN — …", touching release.json and package.json only. */
export function isBookkeeping(c: CommitSummary): boolean {
  return /^release: v\d+\b/.test(c.subject) && c.files.length > 0 && c.files.every((f) => BOOKKEEPING_FILES.has(f))
}

/** The most of a release's notes its commit's subject carries, in characters. */
export const RELEASE_SUBJECT_NOTES_MAX = 100

/**
 * The release commit's message: "release: vN — " and the start of the notes as the subject, the notes whole as the
 * body. A batch's notes name every change it landed (16 KB for v537), and written as one line they were the commit's
 * subject: Claude Code puts the last five subjects into every new thread's first request as its git status, so one
 * release cost each thread started in the next five commits 6.7k tokens (67 of 298 threads on the box, 2026-12-19;
 * docs/agents/prompt-overhead.md). Nothing reads the notes from the subject: What's New reads release.json, and
 * `isBookkeeping` and hostJobs.ts match "release: vN" alone.
 */
export function releaseMessage(n: number, notes: string): string {
  const flat = notes.replace(/\s+/g, ' ').trim()
  const head = `release: v${n}`
  if (!flat) return head
  const chars = Array.from(flat)
  if (chars.length <= RELEASE_SUBJECT_NOTES_MAX) return `${head} — ${flat}`
  // Cut at the last word that fits, so the subject never ends inside one.
  const cut = chars.slice(0, RELEASE_SUBJECT_NOTES_MAX).join('')
  const at = cut.lastIndexOf(' ')
  return `${head} — ${(at > RELEASE_SUBJECT_NOTES_MAX / 2 ? cut.slice(0, at) : cut).replace(/[;,:]$/, '')}…\n\n${notes.trim()}\n`
}

/** True when the commits since the tag carry nothing to release (none, or bookkeeping only). */
export function nothingToRelease(commits: readonly CommitSummary[]): boolean {
  return commits.every(isBookkeeping)
}

/** The line release.ts prints for a no-op; batch.ts reads the tag back from it (`releaseOutcome`). */
export function nothingLine(tag: string): string {
  const n = tag.slice('release-'.length)
  return `nothing to release since ${tag} (package.json 1.0.${n})`
}

/** The commits in `tag..HEAD` with the files each touched, oldest first; null when the tag does not exist. */
export function commitsSince(tag: string, cwd: string, env: NodeJS.ProcessEnv = process.env): CommitSummary[] | null {
  const git = (args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env, stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    git(['rev-parse', '-q', '--verify', `${tag}^{commit}`])
  } catch {
    return null
  }
  const out = git(['log', '--reverse', '--no-merges', '--format=%x00%s', '--name-only', `${tag}..HEAD`])
  // Merge commits carry no files of their own; any merge since the tag brought something in.
  const merges = git(['rev-list', '--merges', '--count', `${tag}..HEAD`]).trim()
  const commits = out
    .split('\0')
    .slice(1)
    .map((chunk) => {
      const [subject, ...rest] = chunk.split('\n')
      return { subject, files: rest.map((l) => l.trim()).filter(Boolean) }
    })
  if (Number(merges) > 0) commits.push({ subject: 'merge', files: [] })
  return commits
}

export interface ReleaseArgs {
  notes: string | null
  full: boolean
  push: boolean
  /** `--expect <branch>@<sha>` (a batch's release step): the checkout must be on that branch at that commit, the one
   *  its gate judged, and the tag and the push name the release commit made on it; a hand run passes none */
  expect?: { branch: string; sha: string }
  /** `--green-from <dir>` (a batch's release step): the app's own checkout its gate just ran in, at the same commit;
   *  its typecheck's green record is carried over where this checkout's typecheck inputs are the same */
  greenFrom?: string
  /** `--box-version 1.0.N` (a batch's release step, from the box's deploy status read live): the version the box
   *  runs, for the line that says whether its host half waits on his Update (scripts/lib/releaseReach.ts); null for
   *  `--box-version none`, the box asked and silent, so no line */
  boxVersion?: string | null
}

/** release.ts's arguments: the notes positionally (the post-commit train, a
 *  hand run) or as `--notes-file <path>` (a batch's release step and the
 *  Publish button: Linux refuses one argv or environment string over
 *  128 KiB, and a batch's notes once passed it with `spawn E2BIG`). */
export function parseReleaseArgs(args: readonly string[], readFile: (path: string) => string): ReleaseArgs {
  const at = args.indexOf('--notes-file')
  const file = at >= 0 ? args[at + 1] : undefined
  const ex = args.indexOf('--expect')
  const named = ex >= 0 ? (args[ex + 1] ?? '') : null
  const gf = args.indexOf('--green-from')
  const bx = args.indexOf('--box-version')
  const valued = (i: number): boolean => [at, ex, gf, bx].some((o) => o >= 0 && (i === o || i === o + 1))
  const rest = args.filter((_, i) => !valued(i))
  const raw = file ? readFile(file) : rest.find((a) => !a.startsWith('--'))
  const out: ReleaseArgs = { notes: raw?.trim() || null, full: rest.includes('--full'), push: rest.includes('--push'), ...(gf >= 0 && args[gf + 1] ? { greenFrom: args[gf + 1] } : {}) }
  const box = bx >= 0 ? args[bx + 1] : undefined
  if (box && /^1\.0\.\d+$/.test(box)) out.boxVersion = box
  else if (box === 'none') out.boxVersion = null
  if (named === null) return out
  const cut = named.lastIndexOf('@')
  // A malformed --expect binds to nothing a checkout can be: the release refuses rather than run unbound.
  out.expect = cut > 0 ? { branch: named.slice(0, cut), sha: named.slice(cut + 1) } : { branch: '', sha: '' }
  return out
}
