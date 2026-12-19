import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  MergeRefusal,
  branchOf,
  buildMergeBundle,
  defaultBranchOf,
  dropTree,
  fastForwardFromOrigin,
  fastForwardMerge,
  fetchFastForward,
  landingState,
  missingFrom,
  originHolds,
  rebaseOnto,
  targetMoved,
  treeAt,
  treeMoved,
  treeOff,
  treesDirOf,
  treesRootOf,
  tryRebase
} from './mergeBranch'

const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t'
}
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env }).trim()
/** A read of the bare origin, its git dir named: a shell with `safe.bareRepository=explicit` (the box's) refuses one found by `-C`. */
const inOrigin = (...args: string[]): string => execFileSync('git', ['--git-dir', origin, ...args], { encoding: 'utf8', env }).trim()

let root: string
let repo: string
let origin: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tc-merge-'))
  origin = join(root, 'origin.git')
  repo = join(root, 'repo')
  git(root, 'init', '--bare', '-b', 'master', origin)
  git(root, 'clone', origin, repo)
  git(repo, 'checkout', '-b', 'master')
  git(repo, 'config', 'user.name', 't')
  git(repo, 'config', 'user.email', 't@t')
  await writeFile(join(repo, 'a.txt'), 'one\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-m', 'init')
  git(repo, 'push', '-u', 'origin', 'master')
  git(repo, 'checkout', '-b', 'feature')
  await writeFile(join(repo, 'a.txt'), 'one\ntwo\n')
  await writeFile(join(repo, 'b.txt'), 'new\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-m', 'feature: add b and a line')
  git(repo, 'checkout', 'master')
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

it('checks a child branch before and after a manual fast-forward and removal', async () => {
  expect(await landingState(repo, 'master', repo, ['absent'])).toBe('missing')
  expect(await landingState(repo, 'master', repo, ['feature'])).toBe('ahead')
  const tree = join(root, 'wt')
  git(repo, 'worktree', 'add', tree, 'feature')
  expect(await landingState(repo, 'master', tree, [])).toBe('ahead')
  git(repo, 'merge', '--ff-only', 'feature')
  expect(await landingState(repo, 'master', tree, [])).toBe('landed')
  git(repo, 'worktree', 'remove', tree)
  git(repo, 'branch', '-d', 'feature')
  expect(await landingState(repo, 'master', tree, ['feature'])).toBe('missing')
})

describe('the bundle', () => {
  it('names the merge-base, the diff, the commits and the files of a branch against the target', async () => {
    const b = await buildMergeBundle(repo, 'feature', 'master')
    expect(b.base).toBe(git(repo, 'rev-parse', 'master'))
    expect(b.head).toBe(git(repo, 'rev-parse', 'feature'))
    expect(b.empty).toBe(false)
    expect(b.files).toEqual(['a.txt', 'b.txt'])
    expect(b.diff).toContain('+two')
    expect(b.diff).toContain('+new')
    expect(b.commits).toContain('feature: add b and a line')
    expect(b.diffTruncated).toBe(false)
  })

  it('is empty when the branch is already in the target', async () => {
    git(repo, 'merge', '--ff-only', 'feature')
    const b = await buildMergeBundle(repo, 'feature', 'master')
    expect(b.empty).toBe(true)
    expect(b.diff).toBe('')
  })

  it('compares a branch that IS the target against origin, and refuses one with no origin copy', async () => {
    git(repo, 'merge', '--ff-only', 'feature')
    const b = await buildMergeBundle(repo, 'master', 'master')
    expect(b.empty).toBe(false)
    expect(b.diff).toContain('+new')
    git(repo, 'checkout', '-b', 'lonely')
    await expect(buildMergeBundle(repo, 'lonely', 'lonely')).rejects.toBeInstanceOf(MergeRefusal)
  })

  it('refuses a missing branch or target', async () => {
    await expect(buildMergeBundle(repo, 'nope', 'master')).rejects.toThrow(/does not exist/)
    await expect(buildMergeBundle(repo, 'feature', 'nope')).rejects.toThrow(/target branch "nope"/)
  })
})

describe('the fast-forward', () => {
  it("originHolds asks origin itself: a commit origin has moved on past is held there, though a push of it would be refused; one it lacks, or no origin, is not", async () => {
    const first = await fastForwardMerge(repo, 'feature', 'master', true)
    // Another host pushes to origin's master: this checkout has not heard of it.
    const other = join(root, 'other')
    git(root, 'clone', origin, other)
    git(other, 'config', 'user.name', 't')
    git(other, 'config', 'user.email', 't@t')
    await writeFile(join(other, 'c.txt'), 'elsewhere\n')
    git(other, 'add', '.')
    git(other, 'commit', '-m', 'elsewhere')
    git(other, 'push', 'origin', 'master')
    expect(inOrigin('rev-parse', 'master')).not.toBe(first.sha)
    expect(await originHolds(repo, 'master', first.sha)).toBe(true)
    // A push of that older commit is what git refuses: the reason the question is asked first.
    await expect(fastForwardMerge(repo, 'master', 'master', true, first.sha)).rejects.toThrow(/git push origin master failed/)
    // A commit origin does not have.
    await writeFile(join(repo, 'd.txt'), 'local\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-m', 'local only')
    expect(await originHolds(repo, 'master', git(repo, 'rev-parse', 'HEAD'))).toBe(false)
    // No origin to ask, or no such branch there: not held, and the push that follows says why it fails.
    expect(await originHolds(repo, 'no-such-branch', first.sha)).toBe(false)
    git(repo, 'remote', 'remove', 'origin')
    expect(await originHolds(repo, 'master', first.sha)).toBe(false)
  })

  it('lands the branch on the target and pushes it', async () => {
    const r = await fastForwardMerge(repo, 'feature', 'master', true)
    expect(r.merged).toBe(true)
    expect(r.pushed).toBe(true)
    expect(r.sha).toBe(git(repo, 'rev-parse', 'feature'))
    expect(inOrigin('rev-parse', 'master')).toBe(r.sha)
  })

  it('merges the commit it is given, not the branch, when the branch has moved on since', async () => {
    const checked = git(repo, 'rev-parse', 'feature')
    git(repo, 'checkout', 'feature')
    await writeFile(join(repo, 'late.txt'), 'added after the check\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-m', 'feature: a late commit')
    git(repo, 'checkout', 'master')
    const r = await fastForwardMerge(repo, 'feature', 'master', true, checked)
    expect(r.sha).toBe(checked)
    expect(git(repo, 'rev-parse', 'origin/master')).toBe(checked)
    expect(git(repo, 'rev-parse', 'feature')).not.toBe(checked)
  })

  it('only pushes when the branch is the target', async () => {
    git(repo, 'merge', '--ff-only', 'feature')
    const r = await fastForwardMerge(repo, 'master', 'master', true)
    expect(r.merged).toBe(false)
    expect(r.pushed).toBe(true)
    expect(inOrigin('rev-parse', 'master')).toBe(r.sha)
  })

  it('a branch that is the target pushes the commit it is given, never what the target has become since', async () => {
    git(repo, 'merge', '--ff-only', 'feature')
    const checked = git(repo, 'rev-parse', 'master')
    await writeFile(join(repo, 'late.txt'), 'committed to master after the check\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-m', 'master: a late commit')
    const r = await fastForwardMerge(repo, 'master', 'master', true, checked)
    expect(r).toEqual({ sha: checked, merged: false, pushed: true })
    expect(inOrigin('rev-parse', 'master')).toBe(checked)
    expect(git(repo, 'rev-parse', 'master')).not.toBe(checked)
  })

  it('says landed only of a commit the target is read to hold: one it does not hold is refused, and nothing is pushed', async () => {
    const before = inOrigin('rev-parse', 'master')
    // The commit that was checked is not in master (it was reset away, or never merged): a push alone would carry it.
    await expect(fastForwardMerge(repo, 'master', 'master', true, git(repo, 'rev-parse', 'feature'))).rejects.toThrow(/master no longer holds [0-9a-f]{10}, the commit that was checked; nothing was pushed/)
    await expect(fastForwardMerge(repo, 'feature', 'master', true, 'no-such-commit')).rejects.toThrow(/names no commit/)
    expect(inOrigin('rev-parse', 'master')).toBe(before)
    expect(git(repo, 'rev-parse', 'master')).toBe(before)
  })

  it('a commit the target and origin already hold is neither merged nor pushed a second time', async () => {
    const first = await fastForwardMerge(repo, 'feature', 'master', true)
    expect(first).toMatchObject({ merged: true, pushed: true })
    // Git exits zero for the push that is already up to date; this call moved nothing and says so.
    const again = await fastForwardMerge(repo, 'feature', 'master', true, first.sha)
    expect(again).toEqual({ sha: first.sha, merged: false, pushed: false })
    expect(await fastForwardMerge(repo, 'master', 'master', true, first.sha)).toEqual({ sha: first.sha, merged: false, pushed: false })
    expect(inOrigin('rev-parse', 'master')).toBe(first.sha)
  })

  it('with two push addresses, one that was up to date does not hide the other moving', async () => {
    const second = join(root, 'second.git')
    git(root, 'init', '--bare', '-b', 'master', second)
    const first = await fastForwardMerge(repo, 'feature', 'master', true)
    git(repo, 'remote', 'set-url', '--add', '--push', 'origin', origin)
    git(repo, 'remote', 'set-url', '--add', '--push', 'origin', second)
    const again = await fastForwardMerge(repo, 'feature', 'master', true, first.sha)
    expect(again).toEqual({ sha: first.sha, merged: false, pushed: true })
    expect(execFileSync('git', ['--git-dir', second, 'rev-parse', 'master'], { encoding: 'utf8', env }).trim()).toBe(first.sha)
  })

  it('only the target\'s own ref counts as pushed: a tag that would follow does not ride along, and does not read as a landing', async () => {
    const first = await fastForwardMerge(repo, 'feature', 'master', true)
    git(repo, 'config', 'push.followTags', 'true')
    git(repo, 'tag', '-a', 'v1', '-m', 'v1', first.sha)
    const again = await fastForwardMerge(repo, 'feature', 'master', true, first.sha)
    expect(again).toEqual({ sha: first.sha, merged: false, pushed: false })
    expect(inOrigin('tag', '--list')).toBe('')
  })

  it("no pre-push or receive hook runs at the fast-forward; the repo's post-merge hook runs once when the checkout is on the target, and not when it has left it", async () => {
    // The repo's own hooks folder, as its config names it: the post-merge hook is found where git finds it.
    const hooks = join(root, 'repo-hooks')
    mkdirSync(hooks, { recursive: true })
    git(repo, 'config', 'core.hooksPath', hooks)
    const log = join(root, 'hooks.log')
    for (const hook of ['post-merge', 'pre-push', 'pre-receive', 'update', 'post-receive', 'post-update', 'push-to-checkout'])
      // Every hook fails: a post-merge hook that fails changes nothing about the landing.
      await writeFile(join(hooks, hook), `#!/bin/sh\necho "${hook} $*" >> "${log}"\nexit 1\n`, { mode: 0o755 })
    const before = git(repo, 'rev-parse', 'master')
    const r = await fastForwardMerge(repo, 'feature', 'master', false)
    expect(r).toMatchObject({ merged: true, sha: git(repo, 'rev-parse', 'feature') })
    expect(readFileSync(log, 'utf8')).toBe('post-merge 0\n')
    // The checkout on the target is brought along: its files are the commit's, with nothing left staged.
    expect(readFileSync(join(repo, 'b.txt'), 'utf8')).toBe('new\n')
    expect(git(repo, 'status', '--porcelain')).toBe('')

    // Again, with the checkout switched away in the instant before the move: no merge reached it, so no post-merge.
    await rm(log)
    git(repo, 'branch', '-f', 'other', before)
    git(repo, 'reset', '--hard', before)
    const again = await fastForwardMerge(repo, 'feature', 'master', false, undefined, async () => {
      git(repo, 'checkout', 'other')
    })
    expect(again).toMatchObject({ merged: true })
    expect(existsSync(log)).toBe(false)
  })

  it('a checkout switched to another branch after the last check moves no other branch: the target alone takes the commit', async () => {
    const before = git(repo, 'rev-parse', 'master')
    git(repo, 'branch', 'other', before)
    const r = await fastForwardMerge(repo, 'feature', 'master', true, undefined, async () => {
      // Another thread switches the project checkout in the instant after the checks.
      git(repo, 'checkout', 'other')
    })
    const feature = git(repo, 'rev-parse', 'feature')
    expect(r).toEqual({ sha: feature, merged: true, pushed: true })
    expect(git(repo, 'rev-parse', 'master')).toBe(feature)
    expect(inOrigin('rev-parse', 'master')).toBe(feature)
    // The branch the checkout is on now, and its files, are as that thread left them.
    expect(git(repo, 'rev-parse', 'other')).toBe(before)
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('other')
    expect(existsSync(join(repo, 'b.txt'))).toBe(false)
    expect(git(repo, 'status', '--porcelain')).toBe('')
  })

  it('a target that moved off the fast-forward after the last check is refused, and nothing moves', async () => {
    const before = git(repo, 'rev-parse', 'master')
    const failed = await fastForwardMerge(repo, 'feature', 'master', true, undefined, async () => {
      await writeFile(join(repo, 'c.txt'), 'diverge\n')
      git(repo, 'add', '.')
      git(repo, 'commit', '-m', 'master moved')
    }).catch((err: unknown) => err as MergeRefusal)
    expect(failed).toBeInstanceOf(MergeRefusal)
    expect((failed as MergeRefusal).message).toMatch(/non-fast-forward.*Rebase feature onto master/)
    expect(git(repo, 'rev-parse', 'master^')).toBe(before)
    expect(inOrigin('rev-parse', 'master')).toBe(before)
  })

  it('a push that fails after the merge is the one refusal marked merged: the commit is in the target here', async () => {
    git(repo, 'remote', 'set-url', 'origin', join(root, 'no-such-origin.git'))
    const failed = await fastForwardMerge(repo, 'feature', 'master', true).then(
      () => null,
      (err: unknown) => err as MergeRefusal
    )
    expect(failed).toBeInstanceOf(MergeRefusal)
    expect(failed!.message).toMatch(/^merged feature into master, but git push origin master failed/)
    expect(failed!.merged).toBe(true)
    expect(git(repo, 'rev-parse', 'master')).toBe(git(repo, 'rev-parse', 'feature'))
    // A refusal before the merge carries no such mark.
    git(repo, 'checkout', 'feature')
    const early = await fastForwardMerge(repo, 'feature', 'master', true).catch((err: unknown) => err as MergeRefusal)
    expect((early as MergeRefusal).merged).toBeUndefined()
  })

  it('refuses a checkout on another branch, a dirty checkout, and a merge that is not a fast-forward', async () => {
    git(repo, 'checkout', 'feature')
    await expect(fastForwardMerge(repo, 'feature', 'master', false)).rejects.toThrow(/is on feature, not master/)
    git(repo, 'checkout', 'master')
    await writeFile(join(repo, 'a.txt'), 'dirty\n')
    await expect(fastForwardMerge(repo, 'feature', 'master', false)).rejects.toThrow(/uncommitted changes/)
    git(repo, 'checkout', '--', 'a.txt')
    await writeFile(join(repo, 'c.txt'), 'diverge\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-m', 'master moved')
    await expect(fastForwardMerge(repo, 'feature', 'master', false)).rejects.toThrow(/Rebase feature onto master/)
    expect(git(repo, 'rev-parse', 'master')).not.toBe(git(repo, 'rev-parse', 'feature'))
  })

  it('a branch from origin whose caller closed while it was fetched is fetched and not merged', async () => {
    git(repo, 'push', 'origin', 'feature')
    const before = git(repo, 'rev-parse', 'master')
    const closing = new AbortController()
    closing.abort()
    await expect(fastForwardFromOrigin(repo, 'feature', 'master', true, undefined, closing.signal)).rejects.toThrow(/shutting down, so feature was fetched and not merged/)
    expect(git(repo, 'rev-parse', 'master')).toBe(before)
    expect(inOrigin('rev-parse', 'master')).toBe(before)
    expect((await fastForwardFromOrigin(repo, 'feature', 'master', true)).merged).toBe(true)
  })

  describe('bringing the target up to origin (R2-S4)', () => {
    /** origin's master moved on by another host's landing (pushed from a second clone) */
    const farLanding = async (): Promise<string> => {
      const other = join(root, 'other')
      git(root, 'clone', '-q', origin, other)
      git(other, 'checkout', 'master')
      await writeFile(join(other, 'far.txt'), 'far\n')
      git(other, 'add', '.')
      git(other, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'far landing')
      git(other, 'push', 'origin', 'master')
      return git(other, 'rev-parse', 'HEAD')
    }
    /** a signal whose reads run `at[n]` at the n-th read (0-based): the instants after the fetch and before the move */
    const reads = (at: Record<number, () => boolean | void>): AbortSignal => {
      let n = 0
      return { get aborted() { return at[n++]?.() === true } } as unknown as AbortSignal
    }

    it('moves the target, not the branch the checkout was switched to as it fetched', async () => {
      const far = await farLanding()
      const before = git(repo, 'rev-parse', 'master')
      const feature = git(repo, 'rev-parse', 'feature')
      // Switched in the instant after the fetch: the checks refuse, and nothing moves.
      await expect(fetchFastForward(repo, 'master', reads({ 0: () => void git(repo, 'checkout', '-q', 'feature') }))).rejects.toThrow(/is on feature, not master/)
      expect(git(repo, 'rev-parse', 'feature')).toBe(feature)
      expect(git(repo, 'rev-parse', 'master')).toBe(before)
      // Switched after the checks, right before the move: master moves, and the branch the checkout is on does not.
      git(repo, 'checkout', '-q', 'master')
      const r = await fetchFastForward(repo, 'master', reads({ 1: () => void git(repo, 'checkout', '-q', 'feature') }))
      expect(r).toEqual({ sha: far, merged: true, pushed: false })
      expect(git(repo, 'rev-parse', 'master')).toBe(far)
      expect(git(repo, 'rev-parse', 'feature')).toBe(feature)
      expect(await branchOf(repo)).toBe('feature')
    })

    it('a close that comes after the fetch, before the move, moves nothing', async () => {
      await farLanding()
      const before = git(repo, 'rev-parse', 'master')
      await expect(fetchFastForward(repo, 'master', reads({ 1: () => true }))).rejects.toThrow(/shutting down, so origin\/master was fetched and not merged/)
      expect(git(repo, 'rev-parse', 'master')).toBe(before)
      // The far helper, the same: its close is read at the move as well.
      git(repo, 'push', 'origin', 'feature')
      await expect(fastForwardFromOrigin(repo, 'feature', 'master', true, undefined, reads({ 1: () => true }))).rejects.toThrow(/shutting down/)
      expect(git(repo, 'rev-parse', 'master')).toBe(before)
    })

    it('a close after the fetch, the target already holding the commit (an earlier pass moved it, its push failed): nothing goes to origin (R3-S7)', async () => {
      git(repo, 'push', 'origin', 'feature')
      const before = inOrigin('rev-parse', 'master')
      // The earlier pass: master here moved to the feature's commit, and origin never got it.
      git(repo, 'merge', '--ff-only', 'feature')
      await expect(fastForwardFromOrigin(repo, 'feature', 'master', true, undefined, reads({ 1: () => true }))).rejects.toThrow(/shutting down/)
      expect(inOrigin('rev-parse', 'master')).toBe(before)
      // Back up: the next pass pushes it.
      expect((await fastForwardFromOrigin(repo, 'feature', 'master', true)).pushed).toBe(true)
      expect(inOrigin('rev-parse', 'master')).toBe(git(repo, 'rev-parse', 'feature'))
    })

    it('R14-S1: the master gone while its branch was fetched: read at the first write, nothing moves and nothing is pushed', async () => {
      git(repo, 'push', 'origin', 'feature')
      const before = git(repo, 'rev-parse', 'master')
      const gone = (): void => {
        throw new Error('the master is gone')
      }
      await expect((fastForwardFromOrigin as (...a: unknown[]) => Promise<unknown>)(repo, 'feature', 'master', true, undefined, undefined, gone)).rejects.toThrow('the master is gone')
      expect(git(repo, 'rev-parse', 'master')).toBe(before)
      expect(inOrigin('rev-parse', 'master')).toBe(before)
    })

    it('R14-S1: a push-only retry (the target already holds the commit) whose master went during its Git reads pushes nothing', async () => {
      git(repo, 'push', 'origin', 'feature')
      const before = inOrigin('rev-parse', 'master')
      git(repo, 'merge', '--ff-only', 'feature')
      const gone = (): void => {
        throw new Error('the master is gone')
      }
      await expect((fastForwardFromOrigin as (...a: unknown[]) => Promise<unknown>)(repo, 'feature', 'master', true, undefined, undefined, gone)).rejects.toThrow('the master is gone')
      expect(inOrigin('rev-parse', 'master')).toBe(before)
    })

    it('names the commits a ref lacks: one landed on another host only, and one never seen here', async () => {
      const far = await farLanding()
      await fetchFastForward(repo, 'master')
      const local = git(repo, 'rev-parse', 'feature')
      expect(await missingFrom(repo, 'refs/heads/master', [far, local, 'f'.repeat(40)])).toEqual([local, 'f'.repeat(40)])
    })
  })

  it('reads the checkout branch and the default branch', async () => {
    expect(await branchOf(repo)).toBe('master')
    expect(await defaultBranchOf(repo)).toBe('master')
    expect(await branchOf(root)).toBeNull()
  })
})

describe('the rebase tried at the call, before any wait', () => {
  const tree = (): string => join(root, 'trees', 'try')
  /** The feature branch in its own worktree with work in progress, and master moved on by one commit. */
  async function moved(): Promise<string> {
    const wt = join(root, 'wt-feature')
    git(repo, 'worktree', 'add', wt, 'feature')
    await writeFile(join(wt, 'notes.txt'), 'work in progress\n')
    await writeFile(join(repo, 'c.txt'), 'master moved\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-m', 'master moved')
    return wt
  }

  it('answers the rebased commit and moves nothing: the branch, its worktree and the target are as they were', async () => {
    const wt = await moved()
    const [head, master] = [git(repo, 'rev-parse', 'feature'), git(repo, 'rev-parse', 'master')]
    const r = await tryRebase(repo, tree(), 'feature', 'master', head)
    expect(r.rebased).toBe(true)
    expect(r.base).toBe(master)
    expect(r.head).not.toBe(head)
    expect(git(repo, 'rev-parse', `${r.head}^`)).toBe(master)
    expect(git(repo, 'show', `${r.head}:b.txt`)).toBe('new')
    expect(git(repo, 'rev-parse', 'feature')).toBe(head)
    expect(git(repo, 'rev-parse', 'master')).toBe(master)
    expect(git(wt, 'rev-parse', 'HEAD')).toBe(head)
    expect(git(wt, 'status', '--porcelain')).toBe('?? notes.txt')
  })

  it('is no rebase when the target has not moved, and makes no checkout for it', async () => {
    const head = git(repo, 'rev-parse', 'feature')
    expect(await tryRebase(repo, tree(), 'feature', 'master', head)).toEqual({ head, base: git(repo, 'rev-parse', 'master'), rebased: false })
    expect(existsSync(tree())).toBe(false)
  })

  it('a conflict is refused with its files, and nothing of the thread is touched; the next try in the same checkout refuses the same way', async () => {
    const wt = await moved()
    await writeFile(join(repo, 'a.txt'), 'one\nconflict\n')
    git(repo, 'commit', '-am', 'master edits a.txt too')
    const head = git(repo, 'rev-parse', 'feature')
    const refusal = await tryRebase(repo, tree(), 'feature', 'master', head).catch((err: unknown) => err)
    expect(refusal).toBeInstanceOf(MergeRefusal)
    expect((refusal as MergeRefusal).conflicts).toEqual(['a.txt'])
    expect((refusal as MergeRefusal).message).toMatch(/rebasing feature onto master \([0-9a-f]{10}\) hit conflicts in a\.txt; the branch is as it was/)
    expect(git(repo, 'rev-parse', 'feature')).toBe(head)
    expect(git(wt, 'rev-parse', 'HEAD')).toBe(head)
    expect(git(wt, 'status', '--porcelain')).toBe('?? notes.txt')
    await expect(tryRebase(repo, tree(), 'feature', 'master', head)).rejects.toThrow(/hit conflicts in a\.txt/)
  })

  it('rebases onto a commit that is not the target yet: a second branch stacked on the first one\'s rebased commit', async () => {
    await moved()
    git(repo, 'branch', 'second', 'master~1')
    const wt2 = join(root, 'wt-second')
    git(repo, 'worktree', 'add', wt2, 'second')
    await writeFile(join(wt2, 'd.txt'), 'second\n')
    git(wt2, 'add', '.')
    git(wt2, 'commit', '-m', 'second: add d')
    const [first, second] = [git(repo, 'rev-parse', 'feature'), git(repo, 'rev-parse', 'second')]
    const one = await tryRebase(repo, tree(), 'feature', 'master', first)
    const two = await tryRebase(repo, tree(), 'second', 'master', second, one.head)
    expect(two.base).toBe(one.head)
    expect(git(repo, 'rev-parse', `${two.head}^`)).toBe(one.head)
    expect(git(repo, 'show', `${two.head}:b.txt`)).toBe('new')
    expect(git(repo, 'show', `${two.head}:c.txt`)).toBe('master moved')
    expect(git(repo, 'show', `${two.head}:d.txt`)).toBe('second')
    // Neither branch moved: the commits are the app's own until a landing takes them.
    expect(git(repo, 'rev-parse', 'feature')).toBe(first)
    expect(git(repo, 'rev-parse', 'second')).toBe(second)
  })
})

describe('the rebase under the landing lock', () => {
  /** The feature branch in its own worktree, and master moved on by one commit. */
  async function moved(): Promise<string> {
    const wt = join(root, 'wt-feature')
    git(repo, 'worktree', 'add', wt, 'feature')
    git(wt, 'config', 'user.name', 't')
    git(wt, 'config', 'user.email', 't@t')
    await writeFile(join(repo, 'c.txt'), 'master moved\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-m', 'master moved')
    return wt
  }
  /** The app's own checkout the rebase runs in. */
  const own = (from?: string): { tree: string; from?: string } => ({ tree: join(root, 'trees', 'gate'), ...(from ? { from } : {}) })

  it('says whether the target moved since the branch forked', async () => {
    expect(await targetMoved(repo, 'feature', 'master')).toBe(false)
    await moved()
    expect(await targetMoved(repo, 'feature', 'master')).toBe(true)
  })

  it("rebases in the app's own checkout, moves the branch to that commit and brings its worktree along, so the fast-forward lands", async () => {
    const wt = await moved()
    const before = git(repo, 'rev-parse', 'feature')
    const r = await rebaseOnto(wt, 'feature', 'master', own(before))
    expect(r.rebased).toBe(true)
    expect(r.base).toBe(git(repo, 'rev-parse', 'master'))
    expect(r.head).toBe(git(repo, 'rev-parse', 'feature'))
    expect(r.head).not.toBe(before)
    expect(r.from).toBe(before)
    // The commit is the one the app's checkout made, and the branch's worktree is at it, clean.
    expect(git(own().tree, 'rev-parse', 'HEAD')).toBe(r.head)
    expect(git(wt, 'rev-parse', 'HEAD')).toBe(r.head)
    expect(git(wt, 'status', '--porcelain')).toBe('')
    expect(readFileSync(join(wt, 'c.txt'), 'utf8')).toBe('master moved\n')
    expect(await branchOf(wt)).toBe('feature')
    expect(await targetMoved(repo, 'feature', 'master')).toBe(false)
    const landed = await fastForwardMerge(repo, 'feature', 'master', true, r.head)
    expect(landed.merged).toBe(true)
    expect(inOrigin('rev-parse', 'master')).toBe(r.head)
    expect(git(repo, 'show', 'master:b.txt')).toBe('new')
    expect(git(repo, 'show', 'master:c.txt')).toBe('master moved')
  })

  it('is a no-op when the target has not moved', async () => {
    const wt = join(root, 'wt-feature')
    git(repo, 'worktree', 'add', wt, 'feature')
    const head = git(repo, 'rev-parse', 'feature')
    expect(await rebaseOnto(wt, 'feature', 'master', own(head))).toEqual({ head, base: git(repo, 'rev-parse', 'master'), rebased: false })
    expect(existsSync(own().tree)).toBe(false)
  })

  it("a conflict names the file and touches neither the branch nor its worktree; the app's checkout is fit for the next rebase", async () => {
    const wt = await moved()
    await writeFile(join(repo, 'a.txt'), 'one\nconflict\n')
    git(repo, 'commit', '-am', 'master edits a.txt too')
    const before = git(repo, 'rev-parse', 'feature')
    await writeFile(join(wt, 'notes.txt'), 'work in progress\n')
    await expect(rebaseOnto(wt, 'feature', 'master', own(before))).rejects.toThrow(/hit conflicts in a\.txt; the branch is as it was/)
    expect(git(repo, 'rev-parse', 'feature')).toBe(before)
    expect(git(wt, 'rev-parse', 'HEAD')).toBe(before)
    expect(git(wt, 'status', '--porcelain')).toBe('?? notes.txt')
    expect(await branchOf(wt)).toBe('feature')
    // No rebase is left half done in the app's checkout: the same call refuses the same way, not "a rebase is in progress".
    await expect(rebaseOnto(wt, 'feature', 'master', own(before))).rejects.toThrow(/hit conflicts in a\.txt/)
  })

  it('a commit made on the branch while it is rebased never rides in: the branch is left where its thread put it', async () => {
    const wt = await moved()
    const checked = git(repo, 'rev-parse', 'feature')
    // The thread commits after the landing read the head (a freed thread may, at any instant).
    await writeFile(join(wt, 'late.txt'), 'not reviewed\n')
    git(wt, 'add', '.')
    git(wt, 'commit', '-m', 'feature: a late commit')
    const late = git(repo, 'rev-parse', 'feature')
    await expect(rebaseOnto(wt, 'feature', 'master', own(checked))).rejects.toThrow(/feature moved while it was landing \(it was at [0-9a-f]{10} when the landing read it.*Nothing was merged, and feature is as its thread left it/)
    expect(git(repo, 'rev-parse', 'feature')).toBe(late)
    expect(git(wt, 'status', '--porcelain')).toBe('')
    expect(readFileSync(join(wt, 'late.txt'), 'utf8')).toBe('not reviewed\n')
  })

  it("a hook of the repo's does not run inside the rebase, so none can add to its result", async () => {
    const wt = await moved()
    const checked = git(repo, 'rev-parse', 'feature')
    const hooks = join(repo, '.git', 'hooks')
    mkdirSync(hooks, { recursive: true })
    const marker = join(root, 'hook-ran')
    for (const name of ['post-rewrite', 'post-checkout']) {
      await writeFile(join(hooks, name), `#!/bin/sh\necho ran >> ${JSON.stringify(marker)}\necho planted > planted.txt; git add planted.txt; git commit -q -m planted\n`, { mode: 0o755 })
    }
    const r = await rebaseOnto(wt, 'feature', 'master', own(checked))
    expect(existsSync(marker)).toBe(false)
    expect(git(repo, 'log', '--format=%s', `master..${r.head}`)).toBe('feature: add b and a line')
    expect(git(repo, 'rev-parse', 'feature')).toBe(r.head)
  })

  it("work the thread has not committed stays where it is, when it is not in the way of the target's new commits", async () => {
    const wt = await moved()
    const checked = git(repo, 'rev-parse', 'feature')
    await writeFile(join(wt, 'b.txt'), 'edited, not committed\n')
    await writeFile(join(wt, 'untracked.txt'), 'never added\n')
    const r = await rebaseOnto(wt, 'feature', 'master', own(checked))
    expect(git(repo, 'rev-parse', 'feature')).toBe(r.head)
    expect(git(wt, 'status', '--porcelain')).toBe('M b.txt\n?? untracked.txt')
    expect(readFileSync(join(wt, 'b.txt'), 'utf8')).toBe('edited, not committed\n')
    expect(readFileSync(join(wt, 'c.txt'), 'utf8')).toBe('master moved\n')
    // The commit that lands has none of it.
    expect(git(repo, 'show', `${r.head}:b.txt`)).toBe('new')
  })

  it("work that is in the way of the target's new commits refuses the landing and puts the branch back", async () => {
    const wt = await moved()
    const checked = git(repo, 'rev-parse', 'feature')
    // An uncommitted file where master's new commit adds one.
    await writeFile(join(wt, 'c.txt'), 'mine\n')
    await expect(rebaseOnto(wt, 'feature', 'master', own(checked))).rejects.toThrow(/holds work that is not committed and is in the way of master's new commits \(.*c\.txt.*\)\. Commit it or move it aside, and merge again\. Nothing was merged; feature is as it was\./)
    expect(git(repo, 'rev-parse', 'feature')).toBe(checked)
    expect(git(wt, 'rev-parse', 'HEAD')).toBe(checked)
    expect(readFileSync(join(wt, 'c.txt'), 'utf8')).toBe('mine\n')
    expect(git(wt, 'status', '--porcelain')).toBe('?? c.txt')
  })

  it('a rebase that applies cleanly but does not give what a merge would is refused: the result is not the change that was checked', async () => {
    const wt = await moved()
    // The branch merges master in, and the merge commit itself adds a file (a resolution made by hand). A rebase
    // flattens the merge and drops what only it held.
    git(wt, 'merge', '--no-ff', '--no-commit', 'master')
    await writeFile(join(wt, 'only-in-the-merge.txt'), 'resolved by hand\n')
    git(wt, 'add', '.')
    git(wt, 'commit', '-m', 'merge master, with a fix-up')
    await writeFile(join(repo, 'd.txt'), 'master moved again\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-m', 'master moved again')
    const checked = git(repo, 'rev-parse', 'feature')
    await expect(rebaseOnto(wt, 'feature', 'master', own(checked))).rejects.toThrow(/rebasing feature onto master \([0-9a-f]{10}\) did not give what merging it would .* Nothing was merged; the branch is as it was\./)
    expect(git(repo, 'rev-parse', 'feature')).toBe(checked)
    expect(git(wt, 'status', '--porcelain')).toBe('')
    expect(existsSync(join(wt, 'only-in-the-merge.txt'))).toBe(true)
  })

  it('a worktree that leaves the branch while it is rebased refuses the landing: the branch is not moved, and nothing the other branch tracks is taken out', async () => {
    const wt = await moved()
    git(repo, 'branch', 'elsewhere', 'feature')
    const checked = git(repo, 'rev-parse', 'feature')
    // The thread switches away during the rebase (it took a while in the app's checkout).
    await expect(rebaseOnto(wt, 'feature', 'master', { ...own(checked), at: async (step) => void (step === 'rebased' && git(wt, 'checkout', '-q', 'elsewhere')) })).rejects.toThrow(/left feature for elsewhere while feature was landing\. Nothing was merged; the branch is as it was\./)
    expect(git(repo, 'rev-parse', 'feature')).toBe(checked)
    expect(git(wt, 'status', '--porcelain')).toBe('')
    // It switches away in the instant after its files were brought along, to a branch that already has the target's
    // commits: the switch left nothing staged, and the landing touches nothing of that branch (a put-back there would
    // stage the deletion of a file that branch tracks).
    git(wt, 'checkout', '-q', 'feature')
    git(repo, 'branch', 'at-target', 'master')
    await expect(rebaseOnto(wt, 'feature', 'master', { ...own(checked), at: async (step) => void (step === 'files' && git(wt, 'checkout', '-q', 'at-target')) })).rejects.toThrow(/left feature while feature was landing\. Nothing was merged; the branch is as it was\. master's new commits may be left staged in that worktree/)
    expect(git(repo, 'rev-parse', 'feature')).toBe(checked)
    expect(await branchOf(wt)).toBe('at-target')
    expect(git(wt, 'status', '--porcelain')).toBe('')
    expect(readFileSync(join(wt, 'c.txt'), 'utf8')).toBe('master moved\n')
    // To a branch that lacks them, the switch itself carries them along staged; the refusal says so and they are left for its thread.
    git(wt, 'checkout', '-q', 'feature')
    await expect(rebaseOnto(wt, 'feature', 'master', { ...own(checked), at: async (step) => void (step === 'files' && git(wt, 'checkout', '-q', 'elsewhere')) })).rejects.toThrow(/may be left staged in that worktree on the branch it is on now/)
    expect(git(repo, 'rev-parse', 'feature')).toBe(checked)
    expect(git(repo, 'rev-parse', 'elsewhere')).toBe(checked)
    expect(git(wt, 'status', '--porcelain')).toBe('A  c.txt')
  })

  it("a commit made in the instant between the files and the branch takes nothing of the target's back out, and the landing is refused", async () => {
    const wt = await moved()
    const checked = git(repo, 'rev-parse', 'feature')
    const commitNow = async (step: string): Promise<void> => {
      if (step !== 'files') return
      await writeFile(join(wt, 'late.txt'), 'made in the gap\n')
      git(wt, 'add', 'late.txt')
      git(wt, 'commit', '-q', '-m', 'feature: in the gap')
    }
    await expect(rebaseOnto(wt, 'feature', 'master', { ...own(checked), at: commitNow })).rejects.toThrow(/feature moved while it was landing/)
    const late = git(repo, 'rev-parse', 'feature')
    expect(late).not.toBe(checked)
    expect(git(repo, 'rev-parse', `${late}~1`)).toBe(checked)
    // The commit holds the target's new file (as its own change), never its deletion; the worktree is that commit's.
    expect(git(repo, 'show', `${late}:c.txt`)).toBe('master moved')
    expect(git(repo, 'show', `${late}:late.txt`)).toBe('made in the gap')
    expect(git(wt, 'status', '--porcelain')).toBe('')
  })

  it('a rebase that drops a submodule entry a merge commit added is refused, whatever the diff settings say', async () => {
    const wt = await moved()
    git(repo, 'config', 'diff.ignoreSubmodules', 'all')
    // The merge commit itself adds a gitlink (a submodule entry) by hand; a rebase flattens the merge and loses it.
    git(wt, 'merge', '--no-ff', '--no-commit', 'master')
    git(wt, 'update-index', '--add', '--cacheinfo', `160000,${git(repo, 'rev-parse', 'master')},vendor/lib`)
    git(wt, 'commit', '-m', 'merge master, with a submodule entry')
    await writeFile(join(repo, 'd.txt'), 'master moved again\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-m', 'master moved again')
    const checked = git(repo, 'rev-parse', 'feature')
    await expect(rebaseOnto(wt, 'feature', 'master', own(checked))).rejects.toThrow(/did not give what merging it would/)
    expect(git(repo, 'rev-parse', 'feature')).toBe(checked)
  })

  it('refuses a worktree on another branch', async () => {
    await moved()
    await expect(rebaseOnto(repo, 'feature', 'master', own())).rejects.toThrow(/is on master, not feature/)
  })

  it('with no head named it takes the branch as it stands (Merge anyway)', async () => {
    const wt = await moved()
    const r = await rebaseOnto(wt, 'feature', 'master', own())
    expect(r.rebased).toBe(true)
    expect(git(repo, 'rev-parse', 'feature')).toBe(r.head)
  })
})

describe("the app's own checkout of a commit", () => {
  let trees: string
  let wt: string
  /** The feature branch in a worktree with node_modules, an ignored cache, and work its thread has not committed. */
  beforeEach(async () => {
    trees = join(root, 'trees')
    await writeFile(join(repo, '.gitignore'), 'node_modules\n*.cache\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-m', 'ignore')
    git(repo, 'checkout', 'feature')
    git(repo, 'rebase', 'master')
    git(repo, 'checkout', 'master')
    wt = join(root, 'wt-feature')
    git(repo, 'worktree', 'add', wt, 'feature')
    mkdirSync(join(wt, 'node_modules', 'dep'), { recursive: true })
    await writeFile(join(wt, 'node_modules', 'dep', 'index.js'), 'module.exports = 1\n')
    await writeFile(join(wt, 'b.txt'), 'edited after the commit\n')
    await writeFile(join(wt, 'untracked.txt'), 'never committed\n')
  })

  it('is exactly the commit: none of the worktree\'s uncommitted edits or untracked files, node_modules linked from it', async () => {
    const head = git(repo, 'rev-parse', 'feature')
    const dir = join(await treesDirOf(trees, wt), 'gate')
    await treeAt(repo, dir, head, wt)
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(head)
    expect(readFileSync(join(dir, 'b.txt'), 'utf8')).toBe('new\n')
    expect(existsSync(join(dir, 'untracked.txt'))).toBe(false)
    expect(lstatSync(join(dir, 'node_modules')).isSymbolicLink()).toBe(true)
    expect(realpathSync(join(dir, 'node_modules'))).toBe(realpathSync(join(wt, 'node_modules')))
    expect(await treeOff(dir, head)).toBeNull()
    // Detached: the branch stays where it is checked out, and the thread's worktree is untouched.
    expect(await branchOf(dir)).toBeNull()
    expect(readFileSync(join(wt, 'b.txt'), 'utf8')).toBe('edited after the commit\n')
    expect(existsSync(join(wt, 'untracked.txt'))).toBe(true)
  })

  it('is kept and pointed at the next commit: what a run left is cleared, ignored files and all', async () => {
    const dir = join(await treesDirOf(trees, repo), 'gate')
    const feature = git(repo, 'rev-parse', 'feature')
    const master = git(repo, 'rev-parse', 'master')
    await treeAt(repo, dir, feature, wt)
    await writeFile(join(dir, 'tsc.cache'), 'left by a run\n')
    await writeFile(join(dir, 'left-by-a-run.txt'), 'x\n')
    await writeFile(join(dir, 'b.txt'), 'a run wrote here\n')
    expect(await treeOff(dir, feature)).toMatch(/it holds what [0-9a-f]{10} does not \(.*b\.txt/)
    await treeAt(repo, dir, master, repo)
    expect(git(dir, 'rev-parse', 'HEAD')).toBe(master)
    expect(existsSync(join(dir, 'b.txt'))).toBe(false)
    expect(existsSync(join(dir, 'left-by-a-run.txt'))).toBe(false)
    // Git ignores it, and it goes all the same: an earlier landing's output is not this one's to read.
    expect(existsSync(join(dir, 'tsc.cache'))).toBe(false)
    // The project checkout has no node_modules: the link to the worktree's goes.
    expect(existsSync(join(dir, 'node_modules'))).toBe(false)
    expect(await treeOff(dir, master)).toBeNull()
    expect(await treeOff(dir, feature)).toMatch(/it is at [0-9a-f]{10}, not [0-9a-f]{10}/)
  })

  it('a checkout that is broken or not this repo\'s is made again from nothing', async () => {
    const dir = join(await treesDirOf(trees, repo), 'gate')
    const head = git(repo, 'rev-parse', 'feature')
    await treeAt(repo, dir, head, wt)
    // Its link to the repo is gone (a folder left by a crash, a disk cleaned under it).
    rmSync(join(dir, '.git'))
    await writeFile(join(dir, 'b.txt'), 'stale\n')
    await treeAt(repo, dir, head, wt)
    expect(readFileSync(join(dir, 'b.txt'), 'utf8')).toBe('new\n')
    expect(await treeOff(dir, head)).toBeNull()
    // A folder that was never a checkout.
    const plain = join(await treesDirOf(trees, repo), 'review-x')
    mkdirSync(plain, { recursive: true })
    await writeFile(join(plain, 'junk.txt'), 'x\n')
    await treeAt(repo, plain, head, null)
    expect(existsSync(join(plain, 'junk.txt'))).toBe(false)
    expect(git(plain, 'rev-parse', 'HEAD')).toBe(head)
  })

  it("takes every dependency folder the branch's tree has, a package's own too, and drops a link the next source lacks", async () => {
    // A monorepo: the commit has a package folder, and the branch's worktree has that package's node_modules.
    mkdirSync(join(wt, 'packages', 'hub'), { recursive: true })
    await writeFile(join(wt, 'packages', 'hub', 'index.js'), 'export {}\n')
    await writeFile(join(wt, 'packages', 'hub', 'package.json'), '{"name":"hub"}\n')
    mkdirSync(join(wt, 'src'), { recursive: true })
    await writeFile(join(wt, 'src', 'main.js'), 'export {}\n')
    git(wt, 'add', 'packages', 'src')
    git(wt, 'commit', '-m', 'feature: a package')
    mkdirSync(join(wt, 'packages', 'hub', 'node_modules', 'own'), { recursive: true })
    await writeFile(join(wt, 'packages', 'hub', 'node_modules', 'own', 'index.js'), 'module.exports = 2\n')
    const head = git(repo, 'rev-parse', 'feature')
    const dir = join(await treesDirOf(trees, repo), 'gate')
    await treeAt(repo, dir, head, wt)
    expect(realpathSync(join(dir, 'node_modules'))).toBe(realpathSync(join(wt, 'node_modules')))
    expect(realpathSync(join(dir, 'packages', 'hub', 'node_modules'))).toBe(realpathSync(join(wt, 'packages', 'hub', 'node_modules')))
    expect(readFileSync(join(dir, 'packages', 'hub', 'node_modules', 'own', 'index.js'), 'utf8')).toBe('module.exports = 2\n')
    expect(await treeOff(dir, head)).toBeNull()
    // A folder of that name deep in the sources, where the commit has no package: never taken (it would be
    // resolved ahead of the root's by every file under it).
    mkdirSync(join(wt, 'src', 'node_modules', 'zod'), { recursive: true })
    await writeFile(join(wt, 'src', 'node_modules', 'zod', 'index.js'), 'module.exports = "stub"\n')
    await treeAt(repo, dir, head, wt)
    expect(existsSync(join(dir, 'src', 'node_modules'))).toBe(false)
    // A real folder a run left in the checkout (an install of its own) goes: only the links are resolved.
    mkdirSync(join(dir, 'src', 'node_modules', 'left'), { recursive: true })
    await treeAt(repo, dir, head, wt)
    expect(existsSync(join(dir, 'src', 'node_modules'))).toBe(false)
    expect(existsSync(join(wt, 'src', 'node_modules', 'zod', 'index.js'))).toBe(true)
    // The same commit with another source: one whose root link leads elsewhere (a thread's worktree links the main
    // checkout's folder), and which has no package folder of its own.
    const other = join(root, 'other-source')
    mkdirSync(join(other, 'real_modules', 'dep'), { recursive: true })
    git(repo, 'worktree', 'add', '--detach', join(other, 'tree'), head)
    execFileSync('ln', ['-s', join(other, 'real_modules'), join(other, 'tree', 'node_modules')])
    await treeAt(repo, dir, head, join(other, 'tree'))
    expect(realpathSync(join(dir, 'node_modules'))).toBe(realpathSync(join(other, 'real_modules')))
    expect(existsSync(join(dir, 'packages', 'hub', 'node_modules'))).toBe(false)
    expect(existsSync(join(wt, 'packages', 'hub', 'node_modules', 'own', 'index.js'))).toBe(true)
    expect(await treeOff(dir, head)).toBeNull()
  })

  it("a dependency folder in an ignored folder of a run's own is cleared like the rest: only the app's links survive a reuse", async () => {
    await writeFile(join(repo, '.gitignore'), 'node_modules\n*.cache\ngenerated/\n')
    git(repo, 'commit', '-am', 'ignore generated')
    const dir = join(await treesDirOf(trees, repo), 'gate')
    const master = git(repo, 'rev-parse', 'master')
    await treeAt(repo, dir, master, wt)
    // A step left an ignored folder holding a node_modules of its own.
    mkdirSync(join(dir, 'generated', 'node_modules', 'stale'), { recursive: true })
    await writeFile(join(dir, 'generated', 'node_modules', 'stale', 'index.js'), 'module.exports = "from an earlier landing"\n')
    await treeAt(repo, dir, master, wt)
    expect(existsSync(join(dir, 'generated'))).toBe(false)
    expect(lstatSync(join(dir, 'node_modules')).isSymbolicLink()).toBe(true)
    expect(existsSync(join(wt, 'node_modules', 'dep', 'index.js'))).toBe(true)
  })

  it('an index told to hide a file is no clean checkout: it is made again from nothing', async () => {
    const dir = join(await treesDirOf(trees, repo), 'gate')
    const head = git(repo, 'rev-parse', 'feature')
    await treeAt(repo, dir, head, wt)
    // What a step that ran here could leave for every later landing: the flag survives a checkout, a clean and a status.
    git(dir, 'update-index', '--skip-worktree', 'b.txt')
    await writeFile(join(dir, 'b.txt'), 'POISON\n')
    expect(git(dir, 'status', '--porcelain')).toBe('')
    expect(await treeOff(dir, head)).toMatch(/its index hides b\.txt from git/)
    expect(await treeMoved(dir, head)).toMatch(/its index was told to hide b\.txt/)
    await treeAt(repo, dir, head, wt)
    expect(readFileSync(join(dir, 'b.txt'), 'utf8')).toBe('new\n')
    expect(await treeOff(dir, head)).toBeNull()
  })

  it('after a step, a tracked file that changed or a moved HEAD is told; what the step wrote beside them is not held against it', async () => {
    const dir = join(await treesDirOf(trees, repo), 'gate')
    const head = git(repo, 'rev-parse', 'feature')
    await treeAt(repo, dir, head, wt)
    expect(await treeMoved(dir, head)).toBeNull()
    mkdirSync(join(dir, 'out'))
    await writeFile(join(dir, 'out', 'main.js'), 'built\n')
    await writeFile(join(dir, 'x.cache'), 'cache\n')
    expect(await treeMoved(dir, head)).toBeNull()
    await writeFile(join(dir, 'b.txt'), 'edited while the step ran\n')
    expect(await treeMoved(dir, head)).toBe('b.txt changed in it')
    git(dir, 'checkout', '--', 'b.txt')
    git(dir, 'checkout', '--detach', 'master')
    expect(await treeMoved(dir, head)).toMatch(/it is at [0-9a-f]{10} now, and was at [0-9a-f]{10} when the step began/)
  })

  it("no hook of the repo's runs when the checkout is made or pointed", async () => {
    const hooks = join(repo, '.git', 'hooks')
    mkdirSync(hooks, { recursive: true })
    const marker = join(root, 'hook-ran')
    await writeFile(join(hooks, 'post-checkout'), `#!/bin/sh\necho ran >> ${JSON.stringify(marker)}\n`, { mode: 0o755 })
    const dir = join(await treesDirOf(trees, repo), 'gate')
    await treeAt(repo, dir, git(repo, 'rev-parse', 'feature'), wt)
    await treeAt(repo, dir, git(repo, 'rev-parse', 'master'), wt)
    expect(existsSync(marker)).toBe(false)
  })

  it('refuses a commit that does not exist, and drops a checkout whole', async () => {
    const dir = join(await treesDirOf(trees, repo), 'review-1')
    await expect(treeAt(repo, dir, '0123456789012345678901234567890123456789', wt)).rejects.toBeInstanceOf(MergeRefusal)
    await treeAt(repo, dir, git(repo, 'rev-parse', 'feature'), wt)
    expect(git(repo, 'worktree', 'list')).toContain(realpathSync(dir))
    await dropTree(repo, dir)
    expect(existsSync(dir)).toBe(false)
    expect(git(repo, 'worktree', 'list')).not.toContain('review-1')
    // Its node_modules was a link: the worktree's own folder is still there.
    expect(existsSync(join(wt, 'node_modules', 'dep', 'index.js'))).toBe(true)
  })

  it('one folder per repo whichever of its checkouts asks, and one root per app instance', async () => {
    expect(await treesDirOf(trees, wt)).toBe(await treesDirOf(trees, repo))
    expect(await treesDirOf(trees, repo)).toMatch(/[/\\]trees[/\\]repo-[0-9a-f]{10}$/)
    const a = treesRootOf(join(root, 'Application Support', 'Docket'))
    // Under the home folder's app folder, by its real path (~/.temp-code is a link to ~/.docket on a host that moved).
    const home = join(homedir(), '.temp-code')
    expect(a.startsWith(join(existsSync(home) ? realpathSync(home) : home, 'gates'))).toBe(true)
    expect(a).not.toBe(treesRootOf(join(root, 'temp-code-dev')))
    expect(a.slice(homedir().length)).not.toMatch(/\s/)
  })
})

