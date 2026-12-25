import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { execFileBudgeted } from './spawnBudget'

/**
 * The git side of merge_branch (mergeReview.ts runs the review around it):
 * what a branch brings to the project branch, and the fast-forward that
 * lands it. Every call names the repo checkout it runs in; nothing here
 * reads the registry.
 */

const git = async (cwd: string, args: string[]): Promise<string> => {
  const { stdout } = await execFileBudgeted('git', ['-C', cwd, ...args], { maxBuffer: 64 * 1024 * 1024 })
  return stdout
}
/** git in one of the app's own checkouts, with no hook run: a checkout, a clean or a rebase there is the landing's
 *  own step, and a hook of the repo's (post-checkout, post-rewrite) would run inside it and could change its result. */
const gitNoHooks = async (cwd: string, args: string[]): Promise<string> => {
  const { stdout } = await execFileBudgeted('git', ['-c', 'core.hooksPath=/dev/null', '-C', cwd, ...args], { maxBuffer: 64 * 1024 * 1024 })
  return stdout
}
const stderrOf = (err: unknown): string => (err instanceof Error && 'stderr' in err && String((err as { stderr: unknown }).stderr).trim() ? String((err as { stderr: unknown }).stderr) : err instanceof Error ? err.message : String(err)).trim()
/** Does `ref` hold `commit`? Git's own answer: exit 1 is no. Any other failure (a spawn refused, a timeout) throws: not known is not no. */
async function holds(cwd: string, commit: string, ref: string): Promise<boolean> {
  try {
    await git(cwd, ['merge-base', '--is-ancestor', commit, ref])
    return true
  } catch (err) {
    if ((err as { code?: unknown }).code === 1) return false
    throw err
  }
}
const gitOk = async (cwd: string, args: string[]): Promise<boolean> => {
  try {
    await git(cwd, args)
    return true
  } catch {
    return false
  }
}

/** A path as the filesystem holds it (git records real paths); itself when it does not exist. */
const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** The branch a checkout is on, null when detached or not a repo. */
export async function branchOf(cwd: string): Promise<string | null> {
  try {
    const out = (await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
    return out && out !== 'HEAD' ? out : null
  } catch {
    return null
  }
}

/** Read local refs only. A shared project checkout is not a child's branch.
 * A worktree may be gone while its branch still has commits to land. */
export async function landingState(repo: string, target: string, tree: string, names: string[]): Promise<'ahead' | 'landed' | 'missing'> {
  const own = tree !== repo ? await branchOf(tree) : null
  const branches = [...new Set([own, ...names].filter((b): b is string => !!b && b !== target))]
  const refs = await git(repo, ['for-each-ref', '--format=%(refname:strip=2)', '--', ...branches.map(b => 'refs/heads/' + b)])
  const found = new Set(refs.split('\n'))
  const branch = branches.find(b => found.has(b))
  if (!branch) return 'missing'
  return await holds(repo, 'refs/heads/' + branch, 'refs/heads/' + target) ? 'landed' : 'ahead'
}

/** The repo's default branch: origin/HEAD's target, else master or main,
 *  whichever exists locally. */
export async function defaultBranchOf(cwd: string): Promise<string | null> {
  try {
    const ref = (await git(cwd, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).trim()
    const name = ref.replace(/^origin\//, '')
    if (name) return name
  } catch {
    /* no origin/HEAD */
  }
  for (const name of ['master', 'main']) {
    if (await gitOk(cwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`])) return name
  }
  return null
}

/** The worktree where `branch` is checked out, if any (the main checkout counts). */
export async function worktreeOf(cwd: string, branch: string): Promise<string | null> {
  try {
    const out = await git(cwd, ['worktree', 'list', '--porcelain'])
    let path: string | null = null
    for (const line of out.split('\n')) {
      if (line.startsWith('worktree ')) path = line.slice('worktree '.length).trim()
      else if (line === `branch refs/heads/${branch}` && path) return path
    }
  } catch {
    /* not a repo */
  }
  return null
}

export const DIFF_CAP_BYTES = 400_000
export const LOG_CAP_BYTES = 20_000

/** What the reviewer reads: the branch's diff against its merge-base with
 *  the target, the commits it adds, and the counts a card can show. */
export interface MergeBundle {
  cwd: string
  branch: string
  target: string
  /** the ref the diff is taken against: merge-base(target, branch), or
   *  origin/<target> when the branch IS the target (unpushed work) */
  base: string
  head: string
  diff: string
  diffTruncated: boolean
  commits: string
  files: string[]
  /** nothing to merge: the branch is already in the target */
  empty: boolean
}

export class MergeRefusal extends Error {
  /** The commit is in the target here, and only the push to origin failed: no "nothing was merged". */
  merged?: true
  /** Git failed and the target could not be read after it: whether the commit is in the target is not known. */
  unknown?: true
  /** A rebase stopped on these files: the branch and the target changed the same lines. */
  conflicts?: string[]
  /** A rebase applied cleanly and is not the change a merge would make (a merge commit on the branch was flattened). */
  flattened?: true
}

/** A refusal because this host is closing: nothing was tried, and the caller is closing too (the batch's end leaves
 *  its land step running for the next boot to run again, never a failed merge). */
export class ShuttingDown extends MergeRefusal {}

/**
 * The bundle for a branch, refusing what cannot be reviewed or merged:
 * a missing branch, a target that is not a branch, a branch that is the
 * target with nothing unpushed.
 */
export async function buildMergeBundle(cwd: string, branch: string, target: string): Promise<MergeBundle> {
  if (!(await gitOk(cwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]))) {
    throw new MergeRefusal(`branch "${branch}" does not exist in ${cwd}`)
  }
  // The head is read once and every command below names that commit, never the branch: a branch that moves while
  // the bundle is built (its thread is free to commit) cannot hand the reviewer a diff of another head.
  const head = (await git(cwd, ['rev-parse', `refs/heads/${branch}`])).trim()
  let base: string
  if (branch === target) {
    // Nothing to merge; the review covers what the push would carry.
    const upstream = `refs/remotes/origin/${target}`
    if (!(await gitOk(cwd, ['rev-parse', '--verify', '--quiet', upstream]))) {
      throw new MergeRefusal(`"${branch}" is the target branch and has no origin/${target} to compare against — nothing to review`)
    }
    base = (await git(cwd, ['merge-base', upstream, head])).trim()
  } else {
    if (!(await gitOk(cwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${target}`]))) {
      throw new MergeRefusal(`target branch "${target}" does not exist in ${cwd}`)
    }
    base = (await git(cwd, ['merge-base', target, head])).trim()
  }
  const empty = base === head
  const rawDiff = empty ? '' : await git(cwd, ['diff', '--no-color', '--no-ext-diff', `${base}..${head}`])
  const diffTruncated = Buffer.byteLength(rawDiff) > DIFF_CAP_BYTES
  const diff = diffTruncated ? rawDiff.slice(0, DIFF_CAP_BYTES) + '\n[diff truncated]\n' : rawDiff
  const commits = empty
    ? ''
    : (await git(cwd, ['log', '--no-color', '--format=%h %s%n%b', `${base}..${head}`])).slice(0, LOG_CAP_BYTES)
  const files = empty
    ? []
    : (await git(cwd, ['diff', '--name-only', `${base}..${head}`]))
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
  return { cwd, branch, target, base, head, diff, diffTruncated, commits, files, empty }
}

/** A ref's commit in the checkout. */
export async function revParse(cwd: string, ref: string): Promise<string> {
  return (await git(cwd, ['rev-parse', ref])).trim()
}

/** The tag of the last release as a commit's own release.json names it (`release-N`), or null: no such file, or no such tag here. */
export async function releaseTagAt(cwd: string, sha: string): Promise<string | null> {
  try {
    const { n } = JSON.parse(await git(cwd, ['show', `${sha}:release.json`])) as { n?: unknown }
    if (!Number.isInteger(n)) return null
    await git(cwd, ['rev-parse', '-q', '--verify', `refs/tags/release-${n}^{commit}`])
    return `release-${n}`
  } catch {
    return null
  }
}

/**
 * The paths a commit changes against its merge-base with `target`, each as git holds it: NUL-delimited, so no
 * quoting hides a name (git quotes a path with a non-ASCII byte), and with renames off, so both ends of one show.
 * What a marked thread's landing is checked by (mergeReview.ts, work/links/rule.ts `harnessConfigFiles`).
 */
export async function changedPaths(cwd: string, target: string, ref: string): Promise<string[]> {
  const base = (await git(cwd, ['merge-base', target, ref])).trim()
  return (await git(cwd, ['diff', '--name-only', '-z', '--no-renames', `${base}..${ref}`])).split('\0').filter(Boolean)
}

/**
 * How many commits `target` holds that origin's copy of it, as this checkout last saw it, does not. 0 with no origin;
 * with an origin that has no such branch, every commit of it.
 */
export async function unpushedOn(cwd: string, target: string): Promise<number> {
  if (!(await hasOrigin(cwd))) return 0
  const known = await gitOk(cwd, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${target}`])
  return Number((await git(cwd, ['rev-list', '--count', known ? `origin/${target}..${target}` : target])).trim()) || 0
}

/** Does the checkout have an `origin` remote (so a merge pushes)? */
export async function hasOrigin(cwd: string): Promise<boolean> {
  return gitOk(cwd, ['remote', 'get-url', 'origin'])
}

import type { MergeResult } from '@shared/review'
export type { MergeResult }

/**
 * Fast-forward `target` to `branch` in the checkout at cwd, then push when
 * asked. The checkout must be on the target with no changes to tracked
 * files (the thread's own commits are on the branch; a dirty target is a
 * sibling's work in progress, never ours to fold in). A branch that IS
 * the target only pushes.
 *
 * One commit lands, and it is read before anything moves: the one named
 * (`at`), else the branch's head as it stands. The target's own ref moves,
 * never the checkout's HEAD (`moveTarget`): a checkout switched to another
 * branch after the checks above moves no other branch. After the move the
 * target is read back and must hold that commit, and the push names the
 * commit, not the branch, so a commit made on the target since is not
 * carried to origin unchecked. `sha` is that commit; `merged` and `pushed`
 * say what this call moved (a target, or an origin, that already held the
 * commit was not moved by it).
 */
/** A merge's one check of its batch's master, at its first write: the target's move, or the push when the target
 *  already holds the commit. A `beforeMove` for `fastForwardMerge`: the shutdown check (`closed`) every time, `live`
 *  the first time only, so a merge that started moves, pushes and reports together. */
export function atFirstWrite(live?: () => void, closed?: () => Promise<void>): () => Promise<void> {
  let first = true
  return async () => {
    await closed?.()
    if (first) {
      first = false
      live?.()
    }
  }
}

export async function fastForwardMerge(
  cwd: string,
  branch: string,
  target: string,
  push: boolean,
  /** the commit to land when the branch may have moved since it was checked (mergeReview.ts): the branch's head otherwise */
  at?: string,
  /** what runs in the instant before the target moves, and again before the push to origin: a caller's last close
   *  check (it throws to stop the move or the push), a test's interleaving */
  beforeMove?: () => Promise<void>
): Promise<MergeResult> {
  const current = await branchOf(cwd)
  if (current !== target) {
    throw new MergeRefusal(`the checkout at ${cwd} is on ${current ?? 'a detached HEAD'}, not ${target}; check out ${target} there first`)
  }
  if (!(await gitOk(cwd, ['diff', '--quiet'])) || !(await gitOk(cwd, ['diff', '--cached', '--quiet']))) {
    throw new MergeRefusal(`the checkout at ${cwd} has uncommitted changes to tracked files; commit or discard them before merging`)
  }
  let commit: string
  try {
    commit = (await git(cwd, ['rev-parse', '--verify', '--quiet', `${at ?? branch}^{commit}`])).trim()
  } catch {
    throw new MergeRefusal(`${at ?? branch} names no commit in ${cwd}; nothing was merged`)
  }
  let merged = false
  if (branch !== target) {
    // A commit the target already holds (another landing of it merged first) is not merged again: `merged` stays false.
    let already: boolean
    try {
      already = await holds(cwd, commit, `refs/heads/${target}`)
    } catch (err) {
      throw new MergeRefusal(`could not read ${target} in ${cwd} (${stderrOf(err)}); nothing was merged`)
    }
    if (!already) {
      await beforeMove?.()
      try {
        await moveTarget(cwd, commit, target)
      } catch (err) {
        // A move that fails may have moved the target first (the process cut short after the ref was written): the
        // target says which, and a target that cannot be read is neither.
        const moved = await holds(cwd, commit, `refs/heads/${target}`).catch(() => null)
        const why = rejectedWhy(err)
        if (moved === false) throw new MergeRefusal(`the fast-forward of ${target} to ${branch} failed: ${why}.${/non-fast-forward/.test(why) ? ` Rebase ${branch} onto ${target} and merge again.` : ''}`)
        if (moved === null) {
          const refusal = new MergeRefusal(`the fast-forward of ${target} to ${branch} failed (${why}) and ${target} could not be read after it, so it is not known whether ${target} holds ${commit.slice(0, 10)}. Nothing was pushed. Read ${target} in ${cwd} (git log) before saying anything landed.`)
          refusal.unknown = true
          throw refusal
        }
      }
      merged = true
      await postMerge(cwd, target)
    }
  }
  let held: boolean
  try {
    held = await holds(cwd, commit, `refs/heads/${target}`)
  } catch (err) {
    if (!merged) throw new MergeRefusal(`could not read ${target} in ${cwd} (${stderrOf(err)}); nothing was pushed`)
    // The move answered, and the read after it failed: git said moved, and nothing here has seen it.
    const refusal = new MergeRefusal(`the move of ${target} to ${commit.slice(0, 10)} answered, but ${target} could not be read back (${stderrOf(err)}), so it is not known to hold it and nothing was pushed. Read ${target} in ${cwd} (git log) before saying anything landed.`)
    refusal.unknown = true
    throw refusal
  }
  if (!held) {
    throw new MergeRefusal(
      merged
        ? `${target} was moved to ${commit.slice(0, 10)}, but no longer holds it when read back: something else reset ${target} in ${cwd} right after. Nothing was pushed. Read ${target} there (git log) before merging again.`
        : `${target} no longer holds ${commit.slice(0, 10)}, the commit that was checked; nothing was pushed`
    )
  }
  let pushed = false
  if (push) {
    // The caller's last check again, right before origin hears of it: a target that already held the commit moved
    // nothing above, so this is the one check a close gets. A move made above stays (it is in the target here), and the
    // refusal says so: the next pass finds it there and pushes it.
    try {
      await beforeMove?.()
    } catch (err) {
      if (merged && err instanceof MergeRefusal) err.merged = true
      throw err
    }
    try {
      // --porcelain: git says whether origin's branch moved, a line per ref and push URL. One that already held the
      // commit ("=") was not pushed by this call, whatever git's exit code says; a line that records an update of
      // the target's ref was. Nothing else rides along (no tag a `push.followTags` would add).
      const out = await git(cwd, ['push', '--porcelain', '--no-follow-tags', 'origin', `${commit}:refs/heads/${target}`])
      pushed = out.split('\n').some((l) => /^[ +*]\t/.test(l) && l.split('\t')[1]?.endsWith(`:refs/heads/${target}`))
    } catch (err) {
      const text = err instanceof Error && 'stderr' in err ? String((err as { stderr: unknown }).stderr) : String(err)
      const refusal = new MergeRefusal(`${merged ? `merged ${branch} into ${target}, but ` : ''}git push origin ${target} failed: ${text.trim()}`)
      // The target holds the commit (read above), whether this call merged it or it was there: only origin lacks it.
      refusal.merged = true
      throw refusal
    }
  }
  return { sha: commit, merged, pushed }
}

/**
 * Fast-forward `refs/heads/<target>` to `commit`, bound to that ref. `git merge` would move whatever branch the
 * checkout is on at that instant, and another thread can switch the project checkout at any moment. A push of the
 * repo into itself is a fast-forward of the named ref alone (a non-fast-forward is refused), and with
 * `updateInstead` the worktree where the target is checked out is brought along (refused when it has changes); one
 * that has left the target keeps its branch and its files. No hook of the repo's runs on either side of the push
 * (no pre-push, no receive hook); the repo's post-merge hook runs after it, as `git merge` ran it (`postMerge`).
 */
async function moveTarget(cwd: string, commit: string, target: string): Promise<void> {
  await git(cwd, [
    '-c',
    'core.hooksPath=/dev/null',
    'push',
    '--porcelain',
    '--no-follow-tags',
    // The receiving side runs as a process of its own, and a `-c` here does not reach it.
    '--receive-pack=git -c receive.denyCurrentBranch=updateInstead -c core.hooksPath=/dev/null receive-pack',
    '.',
    `${commit}:refs/heads/${target}`
  ])
}

/** How long a repo's post-merge hook may run after a landing's move (an install of dependencies is the usual one). */
const POST_MERGE_MS = 5 * 60_000

/**
 * The repo's own post-merge hook, run as `git merge` ran it, once the target has moved: a repo whose hook installs
 * dependencies after a pull keeps that at a landing. Only when the target is the branch the checkout is on, so its
 * files were brought along; a checkout that has left the target got no merge. The hook is found where git finds it
 * (the repo's own hooksPath), and runs with a time limit. It cannot change the outcome: the target has moved
 * already, so a hook that fails or runs out of time is logged and the landing goes on.
 */
async function postMerge(cwd: string, target: string): Promise<void> {
  if ((await branchOf(cwd)) !== target) return
  try {
    await execFileBudgeted('git', ['-C', cwd, 'hook', 'run', '--ignore-missing', 'post-merge', '--', '0'], { maxBuffer: 16 * 1024 * 1024, timeout: POST_MERGE_MS })
  } catch (err) {
    console.error(`[landing] ${cwd}: the post-merge hook failed after ${target} moved (the landing goes on): ${stderrOf(err).slice(0, 500)}`)
  }
}

/** Why a push was refused: its porcelain line's reason ("[rejected] (non-fast-forward)"), else git's own words. */
function rejectedWhy(err: unknown): string {
  const out = String((err as { stdout?: unknown }).stdout ?? '')
  const line = out.split('\n').find((l) => l.startsWith('!\t'))
  return line?.split('\t')[2]?.trim() || stderrOf(err) || 'not a fast-forward'
}

/** Has `target` moved since `branch` forked from it? Then no fast-forward
 *  lands the branch until it is rebased (rebaseOnto). */
export async function targetMoved(cwd: string, branch: string, target: string): Promise<boolean> {
  const base = (await git(cwd, ['merge-base', target, branch])).trim()
  const head = (await git(cwd, ['rev-parse', target])).trim()
  return base !== head
}

/**
 * Does origin's `target` hold `commit` now? Origin is asked where the branch is, then git's own answer on that commit. What a held landing asks
 * when the target here already holds its commit (an earlier pass merged and pushed it): a push of that commit to an
 * origin that has moved on past it would be refused as no fast-forward, with nothing in fact left to push. False
 * when origin cannot be asked or has no such branch: the push is then tried, and says why it fails.
 */
export async function originHolds(cwd: string, target: string, commit: string): Promise<boolean> {
  try {
    // Origin's own word for where the branch is, as a commit: nothing another fetch in this checkout can change under the read.
    const at = (await git(cwd, ['ls-remote', 'origin', `refs/heads/${target}`])).split(/\s/)[0]
    if (!/^[0-9a-f]{40,64}$/.test(at)) return false
    // The commit is fetched when this checkout does not have it yet; the ancestry is read against that commit, by name.
    if (!(await gitOk(cwd, ['cat-file', '-e', `${at}^{commit}`]))) await git(cwd, ['fetch', '--quiet', 'origin', target])
    return await holds(cwd, commit, at)
  } catch {
    return false
  }
}

/**
 * Rebase `branch` onto `target`, so the fast-forward that follows lands
 * instead of refusing (mergeReview.ts runs it under the host's landing
 * lock, where the target cannot move again). `rebased` false when the
 * target had not moved.
 *
 * The rebase itself runs in the app's own checkout (`own.tree`), detached
 * at the head that was checked (`own.from`; the branch's head now when
 * none is given), with no hook: its result is a commit only this call has
 * read, never the branch read back by name after the fact, where a commit
 * made in that instant would ride in. A checked head's rebase must give
 * the tree a plain merge of that head into the target gives, or it is
 * refused. The worktree that has the branch checked out is then brought
 * along the way a checkout would (`git read-tree -m -u`): work its thread
 * has not committed stays, and where that work is in the way of the
 * target's new commits the landing is refused. Last, the branch is moved
 * by compare-and-swap (`git update-ref <new> <old>`): a branch that is no
 * longer at the checked head is refused and left alone, its files put
 * back. A conflict names the files and touches neither the branch nor its
 * worktree.
 */
export async function rebaseOnto(
  worktree: string,
  branch: string,
  target: string,
  own: { tree: string; from?: string; /** tests: called between the steps, where a free thread may act */ at?: (step: 'rebased' | 'files') => Promise<void> }
): Promise<{ head: string; base: string; rebased: boolean; from?: string }> {
  const current = await branchOf(worktree)
  if (current !== branch) {
    throw new MergeRefusal(`${worktree} is on ${current ?? 'a detached HEAD'}, not ${branch}; the rebase onto ${target} needs its tree`)
  }
  const targetHead = (await git(worktree, ['rev-parse', `refs/heads/${target}`])).trim()
  const from = own.from ?? (await git(worktree, ['rev-parse', `refs/heads/${branch}`])).trim()
  const base = (await git(worktree, ['merge-base', targetHead, from])).trim()
  if (base === targetHead) return { head: (await git(worktree, ['rev-parse', `refs/heads/${branch}`])).trim(), base, rebased: false }
  const head = await rebaseIn(worktree, own.tree, { branch, target }, from, targetHead, !!own.from)
  await bringAlong(worktree, branch, target, from, head, own.at)
  return { head, base: targetHead, rebased: true, from }
}

/**
 * The rebase alone: `from` onto `onto` in the app's own checkout `tree`, with no hook, touching no branch and no
 * worktree of a thread's. Its commit is the answer. A conflict is refused with the files named
 * (`MergeRefusal.conflicts`). `checked`: `from` was reviewed as a change to merge, so the rebased commit's tree must
 * be the tree a plain merge of it gives, or it is refused (`MergeRefusal.flattened`).
 */
async function rebaseIn(cwd: string, tree: string, names: { branch: string; target: string }, from: string, onto: string, checked: boolean): Promise<string> {
  const { branch, target } = names
  await treeAt(cwd, tree, from)
  try {
    await gitNoHooks(tree, ['rebase', onto])
  } catch {
    let conflicts: string[] = []
    try {
      conflicts = (await git(tree, ['diff', '--name-only', '--diff-filter=U']))
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
    } catch {
      /* the rebase may have failed before any conflict */
    }
    await gitOk(tree, ['rebase', '--abort'])
    const refusal = new MergeRefusal(
      `rebasing ${branch} onto ${target} (${onto.slice(0, 10)}) hit conflicts${conflicts.length ? ` in ${conflicts.join(', ')}` : ''}; the branch is as it was. Rebase it by hand, resolve them, and merge again.`
    )
    if (conflicts.length) refusal.conflicts = conflicts
    throw refusal
  }
  const head = (await git(tree, ['rev-parse', 'HEAD'])).trim()
  // The checked head was reviewed as a change to merge into the target. A rebase that applies cleanly can still
  // make another: a merge commit is flattened and what it resolved by hand is gone. The rebased commit lands on that
  // review only when its tree is the one a plain merge of the checked head into the target gives, read as trees so
  // no diff setting (submodules, a text conversion) can hide a difference.
  if (checked) {
    const merged = (await git(tree, ['merge-tree', '--write-tree', onto, from]).catch(() => '')).split('\n')[0].trim()
    const rebased = (await git(tree, ['rev-parse', `${head}^{tree}`])).trim()
    if (merged !== rebased) {
      const refusal = new MergeRefusal(`rebasing ${branch} onto ${target} (${onto.slice(0, 10)}) did not give what merging it would (a merge commit on the branch was flattened, or the two disagree on a file), so the result is not the change that was checked. Nothing was merged; the branch is as it was. Rebase it by hand and merge again: that head is checked afresh.`)
      refusal.flattened = true
      throw refusal
    }
  }
  return head
}

/**
 * The rebase a landing would make, tried and nothing else: `from` (a commit of `branch`) onto `onto`, the target's
 * head now when none is named, in the app's own checkout `tree`. No branch moves and no thread's worktree is
 * touched, so it can run at the moment of the call, before any wait (mergeReview.ts `conflictsNow`), and build a
 * stack of waiting landings, each on the one before (`onto`). `rebased` false when `onto` already leads to `from`.
 * Throws the refusal the landing's own rebase would: a conflict with its files, or a rebase that is not the merge.
 */
export async function tryRebase(cwd: string, tree: string, branch: string, target: string, from: string, onto?: string): Promise<{ head: string; base: string; rebased: boolean }> {
  const at = onto ?? (await git(cwd, ['rev-parse', `refs/heads/${target}`])).trim()
  const base = (await git(cwd, ['merge-base', at, from])).trim()
  if (base === at) return { head: from, base, rebased: false }
  return { head: await rebaseIn(cwd, tree, { branch, target }, from, at, true), base: at, rebased: true }
}

/**
 * A branch and the worktree it is checked out in, brought from `from` to `head`, the commit a rebase of `from` made:
 * the files the way a checkout would bring them (`git read-tree -m -u`), then the branch by compare-and-swap. Work
 * its thread has not committed stays; where it is in the way, or the thread left the branch or committed meanwhile,
 * it is refused and the branch is as its thread left it.
 */
export async function bringAlong(worktree: string, branch: string, target: string, from: string, head: string, at?: (step: 'rebased' | 'files') => Promise<void>): Promise<void> {
  const ref = `refs/heads/${branch}`
  const movedWords = `${branch} moved while it was landing (it was at ${from.slice(0, 10)} when the landing read it, and was no longer when its rebase onto ${target} was done), so the newer commits were not reviewed or gated. Nothing was merged, and ${branch} is as its thread left it. Land the new head with another call.`
  await at?.('rebased')
  // The rebase took a while, and the thread is free: its worktree is read again before anything of it is touched,
  // the branch it is on and the commit that branch is at.
  const still = await branchOf(worktree)
  if (still !== branch) {
    throw new MergeRefusal(`${worktree} left ${branch} for ${still ?? 'a detached HEAD'} while ${branch} was landing. Nothing was merged; the branch is as it was. Check ${branch} out there and merge again.`)
  }
  if ((await git(worktree, ['rev-parse', 'HEAD'])).trim() !== from) throw new MergeRefusal(movedWords)
  // The files first, the branch second. In the instant between the two the worktree holds the target's new commits
  // as changes on the old head: a commit its thread makes right then carries them and loses nothing (the other
  // order would have that commit take the target's new work back out).
  try {
    await git(worktree, ['read-tree', '-m', '-u', from, head])
  } catch (err) {
    const why = stderrOf(err).split('\n')[0].replace(/^error:\s*/, '')
    throw new MergeRefusal(`${worktree} holds work that is not committed and is in the way of ${target}'s new commits (${why}). Commit it or move it aside, and merge again. Nothing was merged; ${branch} is as it was.`)
  }
  const here = async (): Promise<string[]> => (await git(worktree, ['rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD']).catch(() => '')).split('\n').map((l) => l.trim())
  await at?.('files')
  // Still on the branch, at the checked head? One read of both.
  let now = await here()
  // It left for another branch. Its files are that branch's now and are not touched again: putting "ours" back
  // there could take out what that branch itself tracks. What the switch carried along is said, not guessed at.
  const leftWords = `${worktree} left ${branch} while ${branch} was landing. Nothing was merged; the branch is as it was. ${target}'s new commits may be left staged in that worktree on the branch it is on now (git status there says). Check ${branch} out there and merge again.`
  if (now[1] !== ref) throw new MergeRefusal(leftWords)
  // Its thread committed in that instant: the commit holds the target's new commits as its own change, and the files are that commit's.
  if (now[0] !== from) throw new MergeRefusal(movedWords)
  try {
    await git(worktree, ['update-ref', '-m', `merge_branch: rebased onto ${target}`, ref, head, from])
  } catch {
    // Not at the checked head any more. Files still on the branch at that head are put back; after a commit they
    // are that commit's, and after a switch the other branch's.
    now = await here()
    if (now[1] !== ref) throw new MergeRefusal(leftWords)
    if (now[0] === from) await gitOk(worktree, ['read-tree', '-m', '-u', head, from])
    throw new MergeRefusal(movedWords)
  }
}

// ── the app's own checkouts of a commit ────────────────────────────────

/**
 * The root of one app instance's own checkouts: under the home folder
 * beside the builds (no space in the path, which a userData folder has on
 * a Mac and a script may not survive), and keyed by the instance's data
 * folder, so a dev instance beside the installed app never points, runs in
 * or sweeps the other's.
 */
export function treesRootOf(dataDir: string): string {
  // By the real path: ~/.temp-code is a link to ~/.docket since the move to Docket's names, and a checkout whose own
  // path runs through a link reads as two folders to a tool that resolves one side of it (vite's file allow list).
  return join(real(join(homedir(), '.temp-code')), 'gates', createHash('sha256').update(real(dataDir)).digest('hex').slice(0, 8))
}

/**
 * Where the app keeps its own checkouts of this repo under `root`
 * (mergeReview.ts: the gate's tree and each review's): a folder named
 * after the repo and keyed by its real path, so two repos of one name
 * never share one.
 */
export async function treesDirOf(root: string, cwd: string): Promise<string> {
  // Only the line's end comes off: a git dir's name may end in a space.
  // The disk's own spelling (`.native`): on the Mac's volume, which ignores case, `Repo` and `repo` are one repo.
  const native = (path: string): string => {
    try {
      return realpathSync.native(path)
    } catch {
      return real(path)
    }
  }
  const common = native(resolve(cwd, (await git(cwd, ['rev-parse', '--git-common-dir'])).replace(/\r?\n$/, '')))
  const repo = native(resolve(common, '..'))
  const name = basename(repo).replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 40) || 'repo'
  mkdirSync(root, { recursive: true })
  // Keyed by the repo's own `.git` folder (the `.git` of an ordinary repo stays keyed by its repo, as before): two
  // repos kept as bare git dirs in one folder (/git/a.git, /git/b.git) are two repos, and since each repo has a
  // line of its own in the gate queue (gateQueue.ts `lineOf`), two landings may run here at once.
  const key = basename(common) === '.git' ? repo : common
  return join(real(root), `${name}-${createHash('sha256').update(key).digest('hex').slice(0, 10)}`)
}

/** Is `dir` a worktree this repo knows (git records real paths)? */
async function isWorktree(cwd: string, dir: string): Promise<boolean> {
  try {
    const want = real(dir)
    return (await git(cwd, ['worktree', 'list', '--porcelain'])).split('\n').some((l) => l.startsWith('worktree ') && real(l.slice('worktree '.length).trim()) === want)
  } catch {
    return false
  }
}

const isModules = (path: string): boolean => /(^|\/)node_modules\/?$/.test(path)
const isLink = (path: string): boolean => {
  try {
    return lstatSync(path).isSymbolicLink()
  } catch {
    return false
  }
}

/** The top folder of the checkout a folder is in. */
export const topOf = async (dir: string): Promise<string> => (await git(dir, ['rev-parse', '--show-toplevel'])).replace(/\r?\n$/, '')

/**
 * The dependency folders a checkout holds that git does not track: every
 * `node_modules`, the root's and a package's own, as paths from its root.
 * Git names an untracked folder once and does not walk into it, so this
 * costs one listing however much the folders hold.
 */
export async function modulesIn(dir: string): Promise<string[]> {
  const out = await git(dir, ['ls-files', '--others', '--directory', '-z'])
  return out
    .split('\0')
    .filter(isModules)
    .map((p) => p.replace(/\/$/, ''))
}

/**
 * The app's checkout takes its installed dependencies, and nothing else,
 * from the tree the branch is checked out in: a link to that tree's root
 * `node_modules` (a link's target followed to the real folder), and to a
 * package's own where the commit has that package (a `package.json`
 * beside it). No other folder of that name is taken: one a thread made
 * deep in its sources would otherwise be resolved ahead of the root's.
 * `treeAt` cleans the checkout first, so what a step resolves is these
 * links and what the commit tracks.
 */
async function linkModules(dir: string, from: string | null | undefined): Promise<void> {
  const want = new Map<string, string>()
  if (from) {
    for (const rel of await modulesIn(from).catch(() => [])) {
      if (rel === 'node_modules' || existsSync(join(dir, dirname(rel), 'package.json'))) want.set(rel, real(join(from, rel)))
    }
  }
  for (const rel of await modulesIn(dir)) {
    const path = join(dir, rel)
    if (!isLink(path)) rmSync(path, { recursive: true, force: true })
    else if (want.get(rel) === real(path)) want.delete(rel)
    else rmSync(path, { force: true })
  }
  for (const [rel, target] of want) {
    const link = join(dir, rel)
    if (existsSync(link) || isLink(link) || !existsSync(dirname(link))) continue
    // A junction on Windows, where a link to a folder needs no rights of its own (skills/links.ts).
    symlinkSync(target, link, 'junction')
  }
}

/** The app's links out of a checkout, taken away by our own hand: no recursive removal (git's or ours) is ever asked to cross one, a junction on Windows least of all. */
async function unlinkModules(dir: string): Promise<void> {
  for (const rel of await modulesIn(dir).catch(() => [])) {
    if (isLink(join(dir, rel))) rmSync(join(dir, rel), { force: true })
  }
}

/** Where a linked worktree's own git state lives (its `.git` is a file that names it); null when it cannot be read. */
function gitDirOf(dir: string): string | null {
  try {
    const named = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(dir, '.git'), 'utf8'))?.[1]?.trim()
    return named ? resolve(dir, named) : null
  } catch {
    return null
  }
}

/** The index flags that hide a file from git's own reading of the tree: an entry marked skip-worktree or
 *  assume-unchanged keeps whatever its file holds through a checkout, a clean and a status. */
async function hiddenEntries(dir: string): Promise<string[]> {
  return (await git(dir, ['ls-files', '-v', '-z']))
    .split('\0')
    .filter((l) => l && !l.startsWith('H '))
    .map((l) => l.slice(2))
}

/**
 * Why the checkout at `dir` is not exactly the commit: its HEAD is
 * another, it holds a change or a file the commit does not (the
 * `node_modules` links aside), or its index hides a file from that
 * reading. Null when it is the commit.
 */
export async function treeOff(dir: string, sha: string): Promise<string | null> {
  const head = (await git(dir, ['rev-parse', 'HEAD'])).trim()
  if (head !== sha) return `it is at ${head.slice(0, 10)}, not ${sha.slice(0, 10)}`
  const hidden = await hiddenEntries(dir)
  if (hidden.length) return `its index hides ${hidden.slice(0, 3).join(', ')}${hidden.length > 3 ? ', …' : ''} from git (skip-worktree or assume-unchanged)`
  const changed = (await git(dir, ['status', '--porcelain', '-z', '--untracked-files=all']))
    .split('\0')
    .filter((l) => l && !(l.startsWith('?? ') && isModules(l.slice(3))))
  if (!changed.length) return null
  return `it holds what ${sha.slice(0, 10)} does not (${changed.slice(0, 3).map((l) => l.slice(3)).join(', ')}${changed.length > 3 ? ', …' : ''})`
}

/**
 * Why a step that ran in the checkout at `dir` did not judge the commit:
 * the checkout is at another commit now, a file the commit tracks was
 * changed, or the index was told to hide one. Null when the tracked files
 * are still the commit's. What the step itself wrote beside them (build
 * output, a cache) is not held against it; the next `treeAt` clears it.
 */
export async function treeMoved(dir: string, sha: string): Promise<string | null> {
  try {
    const head = (await git(dir, ['rev-parse', 'HEAD'])).trim()
    if (head !== sha) return `it is at ${head.slice(0, 10)} now, and was at ${sha.slice(0, 10)} when the step began`
    const hidden = await hiddenEntries(dir)
    if (hidden.length) return `its index was told to hide ${hidden.slice(0, 3).join(', ')}${hidden.length > 3 ? ', …' : ''}`
    const changed = (await git(dir, ['status', '--porcelain', '-z', '--untracked-files=no'])).split('\0').filter(Boolean)
    return changed.length ? `${changed.slice(0, 3).map((l) => l.slice(3)).join(', ')}${changed.length > 3 ? ', …' : ''} changed in it` : null
  } catch (err) {
    return `it could not be read (${stderrOf(err).split('\n')[0]})`
  }
}

/**
 * A checkout of exactly `sha` at `dir`, the app's own and nobody's work in
 * progress: a detached worktree of the repo at `cwd`, made on first use
 * and pointed at the commit again on each later one (typecheck is
 * incremental per checkout, its build info in the checkout's git dir).
 * Every file the commit does not track is removed, ignored ones too (what
 * an earlier landing's run left must not be read by this one's), each
 * `node_modules` is a link (`linkModules`), no hook runs, and the tree is
 * read back (`treeOff`) before this answers. A kept checkout that will not
 * come round is made again from nothing, once. Throws MergeRefusal when no
 * such checkout can be made: the caller then has nothing to run on.
 */
export async function treeAt(cwd: string, dir: string, sha: string, modulesFrom?: string | null): Promise<void> {
  const point = async (): Promise<void> => {
    if (existsSync(join(dir, '.git')) && (await isWorktree(cwd, dir))) {
      // A rebase a landing left half done (the app died in it) would refuse the next one.
      const own = gitDirOf(dir)
      if (own && (existsSync(join(own, 'rebase-merge')) || existsSync(join(own, 'rebase-apply')))) await gitOk(dir, ['rebase', '--abort'])
      await gitNoHooks(dir, ['checkout', '--quiet', '--detach', '--force', sha])
    } else {
      rmSync(dir, { recursive: true, force: true })
      await gitOk(cwd, ['worktree', 'prune'])
      mkdirSync(dirname(dir), { recursive: true })
      await gitNoHooks(cwd, ['worktree', 'add', '--quiet', '--detach', dir, sha])
    }
    // Everything the commit does not track goes, ignored files too; the app's links are taken out by hand first
    // (git is never asked to remove one) and made again after.
    await unlinkModules(dir)
    await gitNoHooks(dir, ['clean', '-ffdxq'])
    await linkModules(dir, modulesFrom)
    const off = await treeOff(dir, sha)
    if (off) throw new Error(off)
  }
  try {
    await point()
  } catch {
    try {
      await dropTree(cwd, dir)
      await point()
    } catch (err) {
      throw new MergeRefusal(`no clean checkout of ${sha.slice(0, 10)} could be made at ${dir}: ${stderrOf(err)}`)
    }
  }
}

/** Takes one of the app's own checkouts away: the worktree, its folder, and git's record of it. Never throws. */
export async function dropTree(cwd: string, dir: string): Promise<void> {
  await unlinkModules(dir)
  await gitOk(cwd, ['worktree', 'remove', '--force', dir])
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {
    /* a file still held open (Windows): the next treeAt clears it */
  }
  await gitOk(cwd, ['worktree', 'prune'])
}

// ── across hosts (docs/box.md "Threads across hosts") ─────────────────

/**
 * Push a branch to origin so another host can merge it from there (a held branch of a batch that lands all at once).
 * With `head`, that commit is what origin's branch takes, whatever the local branch has become since it was checked.
 */
export async function pushBranch(cwd: string, branch: string, head?: string): Promise<void> {
  try {
    await git(cwd, head ? ['push', 'origin', `${head}:refs/heads/${branch}`] : ['push', '-u', 'origin', branch])
  } catch (err) {
    const text = err instanceof Error && 'stderr' in err ? String((err as { stderr: unknown }).stderr) : String(err)
    throw new MergeRefusal(`git push origin ${branch} failed: ${text.trim()}`)
  }
}

/**
 * Bring a checkout up to the project branch's origin head: `git fetch
 * origin`, then a fast-forward of `target` to `origin/<target>`. What a
 * master's host runs after a child on another host landed through that
 * host's merge_branch (which pushed), before the gate and release steps.
 * The checkout must be on the target with no changes to tracked files; a
 * target already at the origin head is a no-op.
 */
export async function fetchFastForward(cwd: string, target: string, signal?: AbortSignal): Promise<MergeResult> {
  if (!(await hasOrigin(cwd))) return { sha: await revParse(cwd, target), merged: false, pushed: false }
  try {
    await git(cwd, ['fetch', 'origin', target])
  } catch (err) {
    const text = err instanceof Error && 'stderr' in err ? String((err as { stderr: unknown }).stderr) : String(err)
    throw new MergeRefusal(`git fetch origin ${target} failed: ${text.trim()}`)
  }
  const closed = async (): Promise<void> => {
    if (signal?.aborted) throw new ShuttingDown(`this host is shutting down, so origin/${target} was fetched and not merged`)
  }
  await closed()
  const theirs = await revParse(cwd, `refs/remotes/origin/${target}`)
  // The same move as a landing's, bound to the target's own ref (`moveTarget`): `git merge` here would move whatever
  // branch the checkout had been switched to. A target already holding origin's head (it is ahead, or there) is not moved.
  const r = await fastForwardMerge(cwd, `origin/${target}`, target, false, theirs, closed)
  return { sha: r.merged ? r.sha : await revParse(cwd, `refs/heads/${target}`), merged: r.merged, pushed: false }
}

/** Which of `commits` the ref does not hold (absent from this repo, or not its ancestor), in their order. */
export async function missingFrom(cwd: string, ref: string, commits: readonly string[]): Promise<string[]> {
  const out: string[] = []
  // Not known is not held: a read that fails counts the commit as missing.
  for (const c of commits) if (!(await holds(cwd, c, ref).catch(() => false))) out.push(c)
  return out
}

/**
 * Merge a branch another host pushed to origin: `git fetch origin <branch>`
 * then the same fast-forward as a local branch, from `origin/<branch>`.
 * The end of a batch that lands all at once merges its held remote
 * branches this way. `signal` is read after the fetch, before anything moves.
 * `live` (the batch's master still there) is read once, at the first write (`atFirstWrite`).
 */
export async function fastForwardFromOrigin(cwd: string, branch: string, target: string, push: boolean, expect?: string, signal?: AbortSignal, live?: () => void): Promise<MergeResult> {
  try {
    await git(cwd, ['fetch', 'origin', branch])
  } catch (err) {
    const text = err instanceof Error && 'stderr' in err ? String((err as { stderr: unknown }).stderr) : String(err)
    throw new MergeRefusal(`git fetch origin ${branch} failed: ${text.trim()}`)
  }
  // The caller closing (the batch engine as the app shuts down) while the fetch ran: no merge or push begins after
  // it. Read again in the instant before the target moves: the reads between take time too.
  const closed = async (): Promise<void> => {
    if (signal?.aborted) throw new ShuttingDown(`this host is shutting down, so ${branch} was fetched and not merged`)
  }
  await closed()
  // A held landing that was checked as one commit merges that commit, or nothing: origin's branch may have moved since.
  if (expect) {
    const now = await revParse(cwd, `origin/${branch}`)
    if (now !== expect) throw new MergeRefusal(`origin/${branch} is at ${now.slice(0, 10)}, not the ${expect.slice(0, 10)} that was checked; its thread lands it again`)
    return fastForwardMerge(cwd, `origin/${branch}`, target, push, expect, atFirstWrite(live, closed))
  }
  return fastForwardMerge(cwd, `origin/${branch}`, target, push, undefined, atFirstWrite(live, closed))
}
