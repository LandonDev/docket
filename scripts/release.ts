/**
 * Cut a local release: `bun scripts/release.ts "one-line notes" [--full] [--push]`,
 * or `--notes-file <path>` in the notes' place (a batch's release step and
 * the Publish button pass their notes that way: Linux refuses one argv
 * string over 128 KiB).
 *
 * Gates on a clean tree and the gate's `commit` tier (scripts/gate.ts:
 * typecheck and a real build, run at once; vitest only with --full, the
 * whole suite being the building thread's job before it lands), plus the `publish` tier
 * when a commit since the last release touched a path it guards (ios/**,
 * the Swift contract generator, wireSchemas.ts, the remote server, the hub:
 * TIER_PATHS in gate.ts). Then bumps release.json to N and package.json to
 * 1.0.N, commits both, and tags `release-N`. Then the gate's `out/` is packed
 * as a code-only update and offered to the linked Macs by the host on this
 * machine (scripts/code-pack.ts): the one thing here that reaches the owner's
 * own app, staged there until he restarts. Nothing else reaches users. The installed app updates from GitHub
 * releases only, which `bun run release:publish` (scripts/release-publish.sh)
 * cuts from a tagged commit after the `publish` tier — never install or swap
 * /Applications/Docket.app (TempCode.app before the rename) from here. `--push` (a batch's release step on
 * the box, batch.ts) pushes the branch and the new tag to origin after
 * tagging, so the Mac can publish the commit; the post-commit train never
 * passes it. `--expect <branch>@<sha>` (a batch's release step) binds the run to the commit its gate judged:
 * a checkout elsewhere before or after the gate releases nothing, and the tag and the push name the release commit
 * made on that one. Off macOS the gate skips its Mac-only publish steps (hub, ios,
 * ios-client) with a note; the Mac's publish gate runs them before anything
 * ships. With nothing new since the newest `release-N` (HEAD is that
 * commit, or only release bookkeeping follows it) it prints "nothing to
 * release since release-N" and exits 0 untouched (scripts/releaseCheck.ts).
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { commitsSince, nothingLine, nothingToRelease, parseReleaseArgs } from './releaseCheck'

// The post-commit hook exports GIT_AUTHOR_*, GIT_INDEX_FILE and friends.
// Leaked into the gate they make every git command in a test act as the
// hook's own commit (gitops.test.ts saw the wrong author), so children
// get a plain environment.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))
)
const run = (cmd: string, args: string[]): string =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'], env })

const { notes, full, push, expect } = parseReleaseArgs(process.argv.slice(2), (path) => readFileSync(path, 'utf8'))
if (!notes) {
  console.error('usage: bun scripts/release.ts "one-line release notes" | --notes-file <path> [--full] [--push] [--expect <branch>@<sha>]')
  process.exit(1)
}

/** The branch the checkout is on and its commit. */
const here = (): { branch: string; sha: string } => ({ branch: run('git', ['rev-parse', '--abbrev-ref', 'HEAD']).trim(), sha: run('git', ['rev-parse', 'HEAD']).trim() })
// A batch's release names the branch and the commit its gate judged (--expect): the project checkout is shared, and
// another thread may have switched it while the step waited its turn or while the gate below ran. Read before the
// gate and again after it; a checkout anywhere else releases nothing.
const onExpected = (when: string): void => {
  if (!expect) return
  const now = here()
  if (now.branch === expect.branch && now.sha === expect.sha) return
  console.error(`${when} the checkout is on ${now.branch} at ${now.sha.slice(0, 10)}, not ${expect.branch || '?'} at ${expect.sha.slice(0, 10) || '?'}, the commit the gate judged; nothing was released`)
  process.exit(1)
}
onExpected('before the release,')

const dirty = run('git', ['status', '--porcelain'])
  .split('\n')
  .filter((l) => l && !l.startsWith('??'))
if (dirty.length > 0) {
  console.error('tree has uncommitted changes — commit your work first:\n' + dirty.join('\n'))
  process.exit(1)
}

const last = JSON.parse(readFileSync('release.json', 'utf8')) as { n: number }
const tag = `release-${last.n}`
const since = commitsSince(tag, process.cwd(), env)

// Nothing new since the newest tag (HEAD is that commit, or every commit
// since is release bookkeeping): no bump, no commit, no tag. With --push the
// branch and the existing tag still go to origin, so a publish after this
// can take the commit the tag names.
if (since && nothingToRelease(since)) {
  if (push) {
    const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']).trim()
    // Bound: the commit that was checked, to its branch, never what the checkout's branch has become.
    execFileSync('git', ['push', 'origin', ...(expect ? [`${expect.sha}:refs/heads/${expect.branch}`, `refs/tags/${tag}`] : [branch, tag])], { stdio: 'inherit', env })
  }
  console.log(nothingLine(tag))
  process.exit(0)
}

// The gate (scripts/gate.ts): the commit tier always, the publish tier when
// the commits since the last release (tag release-N, else the parent) touch
// what it guards. The gate prints its own per-step times.
execFileSync('bun', ['scripts/gate.ts', '--tier', 'commit', '--since', since ? tag : 'HEAD~1', ...(full ? ['--full'] : [])], {
  stdio: 'inherit',
  env
})

onExpected('after the gate,')
// The commit the gate just built out/ from: the code-only update below packs that build.
const built = run('git', ['rev-parse', 'HEAD']).trim()
const n = last.n + 1
writeFileSync('release.json', JSON.stringify({ n, notes, ts: Date.now() }, null, 2) + '\n')
// package.json carries the same number as a semver electron-updater can
// order: 1.0.N. The regex edit keeps the file's formatting byte for byte.
const pkg = readFileSync('package.json', 'utf8')
if (!/^  "version": "1\.0\.\d+",$/m.test(pkg)) {
  console.error('package.json version is not of the form 1.0.N — refusing to bump')
  process.exit(1)
}
writeFileSync('package.json', pkg.replace(/^  "version": "1\.0\.\d+",$/m, `  "version": "1.0.${n}",`))
run('git', ['add', 'release.json', 'package.json'])
// The message goes in on stdin: notes from a file may be longer than one argv string may be.
execFileSync('git', ['commit', '-F', '-'], { input: `release: v${n} — ${notes}`, stdio: ['pipe', 'pipe', 'inherit'], env })
// The release commit, by name: the tag and the push take it, not whatever HEAD is by then.
const cut = here()
if (expect && (cut.branch !== expect.branch || run('git', ['rev-parse', `${cut.sha}^`]).trim() !== expect.sha)) {
  console.error(`the release commit ${cut.sha.slice(0, 10)} is not on ${expect.branch} right after ${expect.sha.slice(0, 10)} (the checkout moved as it was made); nothing was tagged or pushed`)
  process.exit(1)
}
run('git', ['tag', `release-${n}`, cut.sha])
if (push) {
  const branch = expect?.branch ?? cut.branch
  execFileSync('git', ['push', 'origin', ...(expect ? [`${cut.sha}:refs/heads/${branch}`, `refs/tags/release-${n}`] : [branch, `release-${n}`])], { stdio: 'inherit', env })
  console.log(`pushed ${branch} and release-${n} to origin`)
}
// The gate's out/ of that commit goes to the linked Macs as a code-only update
// (scripts/code-pack.ts, docs/agents/code-only-updates.md): packed, never built
// again, and offered by the host that runs on this machine, if one does. After
// the push, so a Mac never runs a release that did not reach origin. It never
// fails the release, and its lines come before the last one, which batch.ts
// reads.
try {
  execFileSync('bun', ['scripts/code-pack.ts', '--commit', built, '--release', String(n), '--announce'], { stdio: 'inherit', env })
} catch {
  // the script said why in its own line
}
console.log(`released v${n} (tag release-${n}, package.json 1.0.${n}) — publish it with: bun run release:publish`)
