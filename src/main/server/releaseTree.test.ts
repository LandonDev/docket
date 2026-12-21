import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { ReleaseTrees, TREE_MIN_FREE_BYTES, TREE_YIELD_MS, freeBytesAt } from './releaseTree'

const SHA = 'c0ffee0000000000000000000000000000000000'
const GB = 1024 ** 3

/** Trees over a git that only records: what was asked of it, in order. */
function rig(opts: { free?: number | null; left?: string[]; head?: string; status?: string; addFails?: string } = {}) {
  const gits: string[] = []
  const removed: string[] = []
  const trees = new ReleaseTrees({
    root: '/data/publish',
    git: async (args, cwd) => {
      gits.push(`${args.join(' ')} @${cwd}`)
      if (args[0] === 'worktree' && args[1] === 'add' && opts.addFails) throw new Error(`Command failed: git worktree add\n${opts.addFails}`)
      if (args[0] === 'rev-parse') return `${opts.head ?? SHA}\n`
      if (args[0] === 'status') return opts.status ?? ''
      return ''
    },
    remove: async (dir) => void removed.push(dir),
    list: async () => opts.left ?? [],
    freeBytes: async () => (opts.free === undefined ? 100 * GB : opts.free)
  })
  return { trees, gits, removed }
}

describe("a release's clean tree", () => {
  it('is a detached worktree at the commit, in the app\'s own folder, read back clean, and removed by its drop', async () => {
    const r = rig()
    const tree = await r.trees.make({ repo: '/repo', sha: SHA, name: 'publish-1.0.544' })
    expect(tree.dir).toBe('/data/publish/publish-1.0.544')
    expect(r.gits).toContain(`worktree add --detach --force /data/publish/publish-1.0.544 ${SHA} @/repo`)
    // Read back in the tree itself: at the commit, nothing changed, nothing untracked.
    expect(r.gits).toContain('rev-parse HEAD @/data/publish/publish-1.0.544')
    expect(r.gits).toContain('status --porcelain --untracked-files=all @/data/publish/publish-1.0.544')
    const before = r.gits.length
    await tree.drop()
    expect(r.gits.slice(before)).toEqual(['worktree remove --force /data/publish/publish-1.0.544 @/repo', 'worktree prune @/repo'])
    expect(r.removed.at(-1)).toBe('/data/publish/publish-1.0.544')
  })

  it('removes what earlier runs left before it asks the disk, and nothing else in the folder', async () => {
    const r = rig({ left: ['publish-1.0.540', 'windows-1.0.541', 'notes', 'publish-x'] })
    await r.trees.make({ repo: '/repo', sha: SHA, name: 'publish-1.0.544' })
    expect(r.removed.slice(0, 2)).toEqual(['/data/publish/publish-1.0.540', '/data/publish/windows-1.0.541'])
    expect(r.removed).not.toContain('/data/publish/notes')
    expect(r.removed).not.toContain('/data/publish/publish-x')
    const add = r.gits.findIndex((g) => g.startsWith('worktree add'))
    expect(r.gits.findIndex((g) => g.startsWith('worktree remove --force /data/publish/publish-1.0.540'))).toBeLessThan(add)
  })

  it('refuses a disk with too little free, in plain words, and makes nothing', async () => {
    const r = rig({ free: 3.1 * GB })
    await expect(r.trees.make({ repo: '/repo', sha: SHA, name: 'publish-1.0.544' })).rejects.toThrow(
      'no clean tree at c0ffee0000: only 3.1 GB free on the disk that holds /data/publish, and a release tree needs 15.0 GB: free some space, then run it again'
    )
    expect(r.gits.some((g) => g.startsWith('worktree add'))).toBe(false)
    expect(TREE_MIN_FREE_BYTES).toBe(15 * GB)
    // A lower need of the asker's own is honoured; a disk that cannot be read does not stop the run.
    await expect(rig({ free: 3.1 * GB }).trees.make({ repo: '/repo', sha: SHA, name: 'windows-1.0.544', minFreeBytes: 2 * GB })).resolves.toMatchObject({ dir: '/data/publish/windows-1.0.544' })
    await expect(rig({ free: null }).trees.make({ repo: '/repo', sha: SHA, name: 'publish-1.0.544' })).resolves.toBeTruthy()
  })

  it('one at a time: a second tree is refused while the first is held, and made once it is dropped', async () => {
    const r = rig()
    const first = await r.trees.make({ repo: '/repo', sha: SHA, name: 'publish-1.0.544' })
    await expect(r.trees.make({ repo: '/repo', sha: SHA, name: 'windows-1.0.544' })).rejects.toThrow('another release tree is in use here (/data/publish/publish-1.0.544): one at a time')
    // A sweep beside it leaves the tree in use alone.
    const swept = rig({ left: ['publish-1.0.544', 'publish-1.0.1'] })
    await swept.trees.make({ repo: '/repo', sha: SHA, name: 'publish-1.0.544' })
    swept.removed.length = 0
    await swept.trees.sweep('/repo')
    expect(swept.removed).toEqual(['/data/publish/publish-1.0.1'])
    await first.drop()
    await expect(r.trees.make({ repo: '/repo', sha: SHA, name: 'windows-1.0.544' })).resolves.toBeTruthy()
  })

  it("the night's tree gives way: a publish that needs the slot tells it to stop, and takes the slot once it is gone", async () => {
    const r = rig()
    let asked = 0
    let night!: { dir: string; drop: () => Promise<void> }
    night = await r.trees.make({
      repo: '/repo',
      sha: SHA,
      name: 'night-1.0.543',
      yields: () => {
        asked++
        // Its run stops, and its tree goes a moment later.
        setTimeout(() => void night.drop(), 5)
      }
    })
    const publish = await r.trees.make({ repo: '/repo', sha: SHA, name: 'publish-1.0.544' })
    expect(asked).toBe(1)
    expect(publish.dir).toBe('/data/publish/publish-1.0.544')
    expect(r.removed).toContain('/data/publish/night-1.0.543')
    await publish.drop()
    // Its run has ten seconds to end and gigabytes to remove: the wait is minutes, so a publish is not refused for it.
    expect(TREE_YIELD_MS).toBeGreaterThanOrEqual(5 * 60_000)
    // One that does not go in time is not removed from under its run: the asker is refused.
    const slow = new ReleaseTrees({ root: '/data/publish', git: async (args) => (args[0] === 'rev-parse' ? `${SHA}\n` : ''), remove: async () => {}, list: async () => [], freeBytes: async () => 100 * GB, yieldMs: 10 })
    await slow.make({ repo: '/repo', sha: SHA, name: 'night-1.0.543', yields: () => {} })
    await expect(slow.make({ repo: '/repo', sha: SHA, name: 'publish-1.0.544' })).rejects.toThrow('another release tree is in use here (/data/publish/night-1.0.543): one at a time')
  })

  it('a tree that is not at the commit, or not clean, or not made, is removed and refused with why', async () => {
    const wrong = rig({ head: 'beef'.repeat(10) })
    await expect(wrong.trees.make({ repo: '/repo', sha: SHA, name: 'publish-1.0.544' })).rejects.toThrow('no clean tree at c0ffee0000: the tree is at beefbeefbe, not c0ffee0000')
    expect(wrong.removed.at(-1)).toBe('/data/publish/publish-1.0.544')
    const dirty = rig({ status: '?? PROJECT.md\n' })
    await expect(dirty.trees.make({ repo: '/repo', sha: SHA, name: 'publish-1.0.544' })).rejects.toThrow('no clean tree at c0ffee0000: the tree is not clean: ?? PROJECT.md')
    const failed = rig({ addFails: "fatal: invalid reference: c0ffee" })
    await expect(failed.trees.make({ repo: '/repo', sha: SHA, name: 'publish-1.0.544' })).rejects.toThrow('no clean tree at c0ffee0000: fatal: invalid reference: c0ffee')
    // Each failure frees the slot for the next run.
    await expect(failed.trees.make({ repo: '/repo', sha: SHA, name: 'publish-1.0.544' })).rejects.toThrow('fatal: invalid reference')
    // Only a release tree's name and a whole commit id are taken: nothing else becomes a path or a ref.
    await expect(rig().trees.make({ repo: '/repo', sha: SHA, name: '../elsewhere' })).rejects.toThrow('is not a release tree\'s name')
    await expect(rig().trees.make({ repo: '/repo', sha: 'master', name: 'publish-1.0.544' })).rejects.toThrow('whole commit id')
  })
})

describe("a release's clean tree, on a real repository", () => {
  const dir = mkdtempSync(join(tmpdir(), 'tc-release-tree-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('holds the committed files alone: the checkout\'s untracked files, changed files and later commits stay out, and the checkout is not touched', async () => {
    const repo = join(dir, 'repo')
    mkdirSync(repo)
    const git = (...args: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })
    git('init', '-q', '-b', 'master')
    writeFileSync(join(repo, 'package.json'), '{ "version": "1.0.9" }\n')
    writeFileSync(join(repo, 'app.txt'), 'released\n')
    git('add', '.')
    git('commit', '-q', '--no-verify', '-m', 'release: v9')
    const sha = git('rev-parse', 'HEAD').trim()
    // His checkout as it is on every computer: untracked files that stay, a changed file, and a later commit.
    writeFileSync(join(repo, 'later.txt'), 'later\n')
    git('add', 'later.txt')
    git('commit', '-q', '--no-verify', '-m', 'later work')
    writeFileSync(join(repo, 'PROJECT.md'), 'the project log\n')
    writeFileSync(join(repo, '.c2crop.ts'), '// scratch\n')
    writeFileSync(join(repo, 'app.txt'), 'edited, not committed\n')
    const before = git('status', '--porcelain')

    const root = join(dir, 'trees', 'publish')
    const trees = new ReleaseTrees({ root })
    // What an earlier run left is removed first.
    mkdirSync(join(root, 'publish-1.0.1'), { recursive: true })
    const tree = await trees.make({ repo, sha, name: 'publish-1.0.9', minFreeBytes: 1 })
    expect(readdirSync(tree.dir).sort()).toEqual(['.git', 'app.txt', 'package.json'])
    expect(execFileSync('git', ['-C', tree.dir, 'status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' })).toBe('')
    expect(execFileSync('git', ['-C', tree.dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()).toBe(sha)
    expect(existsSync(join(root, 'publish-1.0.1'))).toBe(false)
    // The checkout itself: the same files, the same branch, the same changes.
    expect(git('status', '--porcelain')).toBe(before)
    expect(git('rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('master')
    await tree.drop()
    expect(existsSync(tree.dir)).toBe(false)
    expect(git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1)
    expect(await freeBytesAt(join(root, 'not', 'made', 'yet'))).toBeGreaterThan(0)
  })
})
