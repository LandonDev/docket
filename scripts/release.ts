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
 * passes it. `--green-from <dir>` (a batch's release step, with `--expect`) names the checkout that gate ran in: while
 * its record stands for that commit (scripts/lib/gateRecord.ts) only the rows it lacks run, there, and that `out/` is
 * the one packed. No record, another commit, a changed bun.lock or `out/`, or `--full`: the whole gate, here.
 * `--expect <branch>@<sha>` (a batch's release step) binds the run to the commit its gate judged:
 * a checkout elsewhere before or after the gate, or after the origin read, releases nothing. The bump is made as a
 * commit on that commit alone (a scratch index; the branch moves to it only while it still names that commit), and
 * the tag and the push name it. With --push, origin's branch is read right before the bump: one that has moved past HEAD
 * (another host landed meanwhile) stops the release, and the branch and tag go up in one atomic push. Off macOS the gate skips its Mac-only publish steps (hub, ios,
 * ios-client) with a note; the Mac's publish gate runs them before anything
 * ships. With nothing new since the newest `release-N` (HEAD is that
 * commit, or only release bookkeeping follows it) it prints "nothing to
 * release since release-N" and exits 0 untouched (scripts/releaseCheck.ts).
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { commitsSince, nothingLine, nothingToRelease, parseReleaseArgs, releaseMessage } from './releaseCheck'
import { gateDir, readStoredHash, STEPS, storeHash, storeRowsGreen, typecheckHash } from './gate'
import { lockHash, readRecord, recordRefusal } from './lib/gateRecord'
import { boxLine, hostChangedSince, reachLine, reachOf } from './lib/releaseReach'
import { BASE_FILE, parseBase } from '../src/main/codeChoice'

// The post-commit hook exports GIT_AUTHOR_*, GIT_INDEX_FILE and friends.
// Leaked into the gate they make every git command in a test act as the
// hook's own commit (gitops.test.ts saw the wrong author), so children
// get a plain environment.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))
)
const run = (cmd: string, args: string[]): string =>
  execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['inherit', 'pipe', 'inherit'], env })

const { notes, full, push, expect, greenFrom, boxVersion } = parseReleaseArgs(process.argv.slice(2), (path) => readFileSync(path, 'utf8'))
if (!notes) {
  console.error('usage: bun scripts/release.ts "one-line release notes" | --notes-file <path> [--full] [--push] [--expect <branch>@<sha>] [--box-version 1.0.N]')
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
    const name = expect?.branch ?? branch
    const sha = expect?.sha ?? run('git', ['rev-parse', 'HEAD']).trim()
    try {
      // Bound: the commit that was checked, to its branch, never what the checkout's branch has become.
      execFileSync('git', ['push', '--atomic', 'origin', ...(expect ? [`${expect.sha}:refs/heads/${expect.branch}`, `refs/tags/${tag}`] : [branch, tag])], { stdio: 'inherit', env })
    } catch {
      // Refused, or its answer lost (git's words are above): origin says which. Both refs there as this push asked
      // means it went; origin unreadable means nobody knows; else it moved past this commit (another host pushed), or
      // it did not and git refused the push itself. The last line says which, for the master that reads it.
      let theirs: string
      try {
        theirs = run('git', ['ls-remote', 'origin', `refs/heads/${name}`, `refs/tags/${tag}`])
      } catch {
        console.error(`the push of ${name} and ${tag} failed and origin could not be read after it, so whether it went is not known; read origin before releasing again`)
        process.exit(1)
      }
      const there = (ref: string): string => new RegExp(`^([0-9a-f]{40})\\s+${ref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm').exec(theirs)?.[1] ?? ''
      const branchThere = there(`refs/heads/${name}`)
      const tagThere = there(`refs/tags/${tag}`)
      const tagWent = !!tagThere && tagThere === run('git', ['rev-parse', `refs/tags/${tag}`]).trim()
      if (branchThere === sha && tagWent) {
        console.log(`the push's answer was lost, but origin holds ${name} at ${sha.slice(0, 10)} and ${tag}: it went`)
      } else if (tagWent && branchThere && branchThere !== sha) {
        // The tag there proves nothing about this call: an earlier run may have pushed it, and git may have refused the
        // branch now (a checkout behind origin). Both refs as seen, and the call's effect said to be unknown.
        console.error(`the push of ${name} and ${tag} failed; origin holds ${tag} as here and ${name} at ${branchThere.slice(0, 10)}, not ${sha.slice(0, 10)}, so whether this call pushed anything cannot be told; nothing more was pushed`)
        process.exit(1)
      } else {
        let behind = false
        try {
          behind = !!branchThere && branchThere !== sha && (execFileSync('git', ['merge-base', '--is-ancestor', branchThere, sha], { env, stdio: 'ignore' }), true)
        } catch {
          behind = false
        }
        const why = branchThere && branchThere !== sha && !behind ? `origin's ${name} has moved past ${sha.slice(0, 10)}: another host pushed` : 'git refused the push itself, as it says above'
        console.error(`origin refused ${name} and ${tag} (${why}); nothing was pushed`)
        process.exit(1)
      }
    }
    // The commit that went, by name: a batch's deploy takes it and no other (batch.ts `releasedCommit`).
    console.log(`pushed ${name} at ${sha} and ${tag} to origin`)
  }
  console.log(nothingLine(tag))
  process.exit(0)
}

const gateArgs = ['scripts/gate.ts', '--tier', 'commit', '--since', since ? tag : 'HEAD~1']
/** The checkout whose gate passed the commit, and whose out/ is packed: this one, or the batch gate's own. */
let judgedIn = process.cwd()
/**
 * The batch's gate passed this commit in the app's own checkout of it: gate.ts runs there again with `--reuse`, which
 * selects the rows a release needs as ever and runs those its record lacks (none, when the gate had the same
 * `--since`). A file lying about in this shared checkout is no part of either. False when the record does not stand,
 * before that run or after it; a red row ends the release, as it does below.
 */
const takeRecord = (from: string, sha: string): boolean => {
  const refusal = (): string | null => {
    try {
      return lockHash(from) !== lockHash(process.cwd()) ? "bun.lock here is not the gate's" : recordRefusal(from, gateDir(from), sha)
    } catch {
      return 'its checkout could not be read'
    }
  }
  const why = refusal()
  if (!why) execFileSync('bun', [...gateArgs, '--reuse'], { cwd: from, stdio: 'inherit', env })
  const after = why ?? refusal()
  // A publish from this checkout counts its proofs from each row's last pass (gate.ts `rowSkips`): these are such passes.
  if (!after) storeRowsGreen(gateDir(process.cwd()), sha, readRecord(gateDir(from))!.rows.map((name) => ({ name, outcome: 'passed', ms: 0 })), STEPS)
  console.log(after ? `the whole gate runs: ${from}: ${after}` : `the gate's result on ${sha.slice(0, 10)} was taken from ${from}`)
  return !after
}
if (greenFrom && expect && !full && takeRecord(greenFrom, expect.sha)) judgedIn = greenFrom
else {
  // The whole gate here (scripts/gate.ts): the commit tier always, the publish tier when the commits since the last
  // release (tag release-N, else the parent) touch what it guards. The gate prints its own per-step times. A typecheck
  // that passed in the gate's checkout still counts where this checkout's typecheck inputs hash the same.
  if (greenFrom) {
    try {
      const theirs = readStoredHash(gateDir(greenFrom))
      const mine = typecheckHash(process.cwd())
      if (theirs && theirs === mine) {
        storeHash(gateDir(process.cwd()), mine)
        console.log(`typecheck: green on this commit in the gate's own checkout (${greenFrom}); not run again`)
      }
    } catch {
      // Not readable: the gate runs it.
    }
  }
  execFileSync('bun', [...gateArgs, ...(full ? ['--full'] : [])], { stdio: 'inherit', env })
}

onExpected('after the gate,')
/** The branch and the commit the release goes on: the named ones, else the checkout's as the gate left it. */
const at = expect ?? here()
if (at.branch === 'HEAD') {
  console.error('the checkout is on no branch (a detached HEAD); nothing was released')
  process.exit(1)
}
// With --push the release goes to origin's branch, which another host may have moved while the gate ran (a thread
// there landed and pushed): the push would be refused after the tag was made here, and the checkout would hold a
// release commit origin lacks. Origin is read right before the bump, and a branch there the commit lacks stops it.
/** origin's commit for the branch as fetched right before the bump; null when origin has no such branch yet */
let originAt: string | null = null
if (push) {
  try {
    // Whether origin has the branch (its first push is this one when not), then the commit itself, fetched: the
    // check below reads what the fetch brought, never the first read, which another host's push may have passed
    // since. No tags ride along: another host's release-N tag here would take this run's number.
    if (run('git', ['ls-remote', 'origin', `refs/heads/${at.branch}`]).trim()) {
      run('git', ['fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${at.branch}:refs/remotes/origin/${at.branch}`])
      originAt = run('git', ['rev-parse', `refs/remotes/origin/${at.branch}`]).trim()
    }
  } catch {
    console.error(`could not read origin's ${at.branch} before the release; nothing was released`)
    process.exit(1)
  }
  try {
    if (originAt) run('git', ['merge-base', '--is-ancestor', originAt, at.sha])
  } catch {
    console.error(`origin's ${at.branch} has commits this checkout lacks (a branch landed elsewhere while the gate ran); nothing was released`)
    process.exit(1)
  }
}
// The origin read waits on the network, and the shared checkout may have been switched meanwhile: read again before
// anything is written.
onExpected('after reading origin,')
// The commit the gate built out/ from: the code-only update below packs that build.
const built = at.sha
// The bump is a commit made on that commit alone: release.json and package.json as that commit has them, changed in a
// scratch index (no file of the checkout is written first), and the branch moves to it only while it still names that
// commit. So a checkout switched at this moment cannot take the bump, and a branch moved meanwhile refuses it.
const show = (path: string): string => run('git', ['show', `${at.sha}:${path}`])
const n = (JSON.parse(show('release.json')) as { n: number }).n + 1
// package.json carries the same number as a semver electron-updater can
// order: 1.0.N. The regex edit keeps the file's formatting byte for byte.
const pkg = show('package.json')
if (!/^  "version": "1\.0\.\d+",$/m.test(pkg)) {
  console.error('package.json version is not of the form 1.0.N — refusing to bump')
  process.exit(1)
}
const scratch = mkdtempSync(join(tmpdir(), 'tc-release-index-'))
const indexed = { ...env, GIT_INDEX_FILE: join(scratch, 'index') }
const git = (args: string[], input?: string, withIndex = false): string =>
  execFileSync('git', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'], env: withIndex ? indexed : env }).trim()
let cutSha: string
try {
  git(['read-tree', at.sha], undefined, true)
  const put = (path: string, text: string): void => void git(['update-index', '--add', '--cacheinfo', `100644,${git(['hash-object', '-w', '--stdin'], text)},${path}`], undefined, true)
  put('release.json', JSON.stringify({ n, notes, ts: Date.now() }, null, 2) + '\n')
  put('package.json', pkg.replace(/^  "version": "1\.0\.\d+",$/m, `  "version": "1.0.${n}",`))
  // The message goes in on stdin: notes from a file may be longer than one argv string may be.
  // A short subject, the notes whole in the body (releaseCheck.ts releaseMessage).
  cutSha = git(['commit-tree', git(['write-tree'], undefined, true), '-p', at.sha, '-F', '-'], releaseMessage(n, notes))
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
// The branch and the tag move in one ref transaction: the branch only while it still names the commit, the tag only
// while no release-N is here yet (one another host made, fetched in). Either refused, neither moves.
try {
  git(['update-ref', '--stdin', '-m', `release: v${n}`], `start\nupdate refs/heads/${at.branch} ${cutSha} ${at.sha}\ncreate refs/tags/release-${n} ${cutSha}\ncommit\n`)
} catch {
  let tagHere = false
  try {
    run('git', ['rev-parse', '--verify', '--quiet', `refs/tags/release-${n}`])
    tagHere = true
  } catch {
    tagHere = false
  }
  console.error(
    tagHere
      ? `release-${n} already exists here (another release of that number, made elsewhere and fetched); ${at.branch} stays at ${at.sha.slice(0, 10)}, and nothing was tagged or pushed`
      : `${at.branch} moved from ${at.sha.slice(0, 10)} as the release was made; nothing was tagged or pushed`
  )
  process.exit(1)
}
/**
 * The two files the bump changes, moved in the shared checkout from one commit's versions to another's: each only while
 * the checkout is on the branch and its file and index entry still hold `from`'s version, so an edit a sibling made
 * meanwhile (staged or not) is never written over. Answers the files kept as they were.
 */
const carry = (from: string, to: string, branch: string): string[] => {
  if (here().branch !== branch) return []
  const kept: string[] = []
  for (const path of ['release.json', 'package.json']) {
    const want = run('git', ['rev-parse', `${from}:${path}`]).trim()
    const staged = run('git', ['ls-files', '-s', '--', path]).split(/\s+/)[1] ?? ''
    let onDisk = ''
    try {
      onDisk = run('git', ['hash-object', '--', path]).trim()
    } catch {
      onDisk = ''
    }
    if (staged === want && onDisk === want) run('git', ['checkout', to, '--', path])
    else kept.push(path)
  }
  return kept
}
// A checkout still on the branch takes the two files the bump changed (its HEAD names the bump already); one switched
// away keeps its own, and so does a file someone changed since.
carry(at.sha, cutSha, at.branch)
const cut = { branch: at.branch, sha: cutSha }
if (push) {
  const branch = cut.branch
  // --atomic: a branch origin refuses takes the tag with it, so origin never holds a release its branch lacks.
  try {
    execFileSync('git', ['push', '--atomic', 'origin', `${cut.sha}:refs/heads/${branch}`, `refs/tags/release-${n}`], { stdio: 'inherit', env })
  } catch {
    // Refused, or its answer lost: origin says which. One that did not take the push (another host pushed after the
    // read above) leaves this run's own bump and tag to be taken back, each only while it still names what this run
    // made, so the checkout is no release ahead of origin that the next sync cannot fast-forward over.
    let theirs: string | null = null
    try {
      theirs = run('git', ['ls-remote', 'origin', `refs/heads/${branch}`, `refs/tags/release-${n}`])
    } catch {
      console.error(`the push of ${branch} and release-${n} failed and origin could not be read after it, so whether it went is not known; release-${n} stays here. Read origin before releasing again.`)
      process.exit(1)
    }
    if (!theirs.includes(cut.sha)) {
      run('git', ['update-ref', '-d', `refs/tags/release-${n}`, cut.sha])
      run('git', ['update-ref', '-m', `release: v${n} taken back`, `refs/heads/${branch}`, at.sha, cut.sha])
      // The files go back only while they are the bump's own: one a sibling edited while the push was out is kept.
      const kept = carry(cut.sha, at.sha, branch)
      // Why, by what origin holds: its branch moved since the read right before the bump (another host pushed), or it
      // did not, and the push itself was refused (git's words are above: its rights, a hook). Compared with that read,
      // never with this checkout, which may be ahead of origin (a landing here not pushed yet); no branch then is a fact too.
      const theirsHead = /^([0-9a-f]{40})\s+refs\/heads\//m.exec(theirs)?.[1] ?? null
      const why = theirsHead !== originAt ? 'it moved since it was read: another host pushed' : 'git refused the push itself, as it says above; the release did not reach origin'
      console.error(
        `origin refused ${branch} and release-${n} (${why}); the bump and the tag were taken back${kept.length ? `, the refs alone: ${kept.join(' and ')} changed in the checkout meanwhile and ${kept.length === 1 ? 'was' : 'were'} kept as it is now` : ''}, and nothing was released`
      )
      process.exit(1)
    }
  }
  console.log(`pushed ${branch} at ${cut.sha} and release-${n} to origin`)
}
// The gate's out/ of that commit goes to the linked Macs as a code-only update
// (scripts/code-pack.ts, docs/agents/code-only-updates.md): packed, never built
// again, and offered by the host that runs on this machine, if one does. After
// the push, so a Mac never runs a release that did not reach origin. It never
// fails the release, and its lines come before the last one, which batch.ts
// reads.
let packed = ''
try {
  packed = execFileSync('bun', ['scripts/code-pack.ts', '--commit', built, '--release', String(n), '--from', judgedIn, '--announce'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], env })
} catch (err) {
  // the script said why in its own line
  packed = String((err as { stdout?: unknown }).stdout ?? '')
}
process.stdout.write(packed)
// What it takes to reach him (scripts/lib/releaseReach.ts): one line a batch carries onto its board and into the
// master's report, and one more when the box runs an older host. Words only: Publish and the box's Update stay his.
const base = (() => {
  try {
    return parseBase(JSON.parse(readFileSync(join(judgedIn, 'out', BASE_FILE), 'utf8')))
  } catch {
    return null
  }
})()
try {
  const { reach, against } = await reachOf({ root: process.cwd(), built, base })
  const offered = /offered to the linked Macs/.test(packed)
  const lastPack = packed.split('\n').filter((l) => l.trim()).at(-1)?.replace(/^code-only update: /, '') ?? 'the pack said nothing'
  console.log(`compared with ${against}`)
  console.log(reachLine(`release-${n}`, reach.kind === 'quick' && !offered ? { kind: 'unoffered', why: lastPack } : reach))
} catch (err) {
  console.log(`release-${n}: cannot tell whether the Mac takes it as a quick update (${err instanceof Error ? err.message : String(err)})`)
}
try {
  // null: the batch asked the box and it gave no answer, so no line (not this machine's own version).
  const box = boxVersion === null ? null : boxLine(boxVersion ?? hostVersionHere(), n, (since) => hostChangedSince(process.cwd(), since, cut.sha))
  if (box) console.log(box)
} catch {
  // the box's line is advice; with no answer there is none
}
console.log(`released v${n} (tag release-${n}, package.json 1.0.${n}) — publish it with: bun run release:publish`)

/** The version the host on this machine runs, asked as deploy_watch asks it (`host.deployStatus`), for a release
 *  made with no `--box-version` (the post-commit train on the box). Undefined with no host here or no answer. */
function hostVersionHere(): string | undefined {
  try {
    const out = execFileSync(process.execPath, ['scripts/box/tc-local.mjs', 'host.deployStatus'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...env, TC_LOCAL_TIMEOUT_MS: '5000' },
      timeout: 10_000
    })
    const version = (JSON.parse(out) as { version?: unknown }).version
    return typeof version === 'string' ? version : undefined
  } catch {
    return undefined
  }
}
