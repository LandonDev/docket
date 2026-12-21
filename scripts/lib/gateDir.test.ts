import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { GATE_DIR_ENV, gateStateDir } from './gateDir'

describe("the gate's state folder", () => {
  it("is the worktree's own git dir unless a lasting folder is named, and a name that is no absolute path is not taken", () => {
    expect(gateStateDir('/repo', {}, () => '.git')).toBe('/repo/.git/temp-code-gate')
    expect(gateStateDir('/trees/publish-1.0.544', {}, () => '/repo/.git/worktrees/publish-1.0.544')).toBe('/repo/.git/worktrees/publish-1.0.544/temp-code-gate')
    expect(gateStateDir('/trees/publish-1.0.544', { [GATE_DIR_ENV]: '/repo/.git/temp-code-gate' }, () => '/repo/.git/worktrees/publish-1.0.544')).toBe('/repo/.git/temp-code-gate')
    expect(gateStateDir('/repo', { [GATE_DIR_ENV]: 'elsewhere' }, () => '.git')).toBe('/repo/.git/temp-code-gate')
    expect(gateStateDir('/repo', { [GATE_DIR_ENV]: '' }, () => '.git')).toBe('/repo/.git/temp-code-gate')
  })

  describe('on a real repository', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tc-gate-dir-')))
    afterAll(() => rmSync(dir, { recursive: true, force: true }))

    it("what a run in a release tree leaves is still there when the tree is removed, where the next publish and the night's proofs read it", () => {
      const repo = join(dir, 'repo')
      mkdirSync(repo)
      const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
      git(repo, 'init', '-q', '-b', 'master')
      writeFileSync(join(repo, 'a.txt'), 'a')
      git(repo, 'add', '.')
      git(repo, 'commit', '-q', '--no-verify', '-m', 'one')
      const tree = join(dir, 'publish-1.0.544')
      git(repo, 'worktree', 'add', '-q', '--detach', tree, 'HEAD')
      // Left to itself, a tree's gate state is in its own git dir, which goes with the tree.
      const own = gateStateDir(tree, {})
      expect(own).toBe(join(repo, '.git', 'worktrees', 'publish-1.0.544', 'temp-code-gate'))
      // Told the checkout's folder (hostJobs.ts Publisher: `git rev-parse --absolute-git-dir` there), it writes there.
      const lasting = join(git(repo, 'rev-parse', '--absolute-git-dir'), 'temp-code-gate')
      const told = gateStateDir(tree, { [GATE_DIR_ENV]: lasting })
      expect(told).toBe(join(repo, '.git', 'temp-code-gate'))
      for (const at of [own, told]) {
        mkdirSync(at, { recursive: true })
        writeFileSync(join(at, 'rows-green.json'), '{}')
      }
      git(repo, 'worktree', 'remove', '--force', tree)
      expect(() => execFileSync('ls', [join(own, 'rows-green.json')], { stdio: 'ignore' })).toThrow()
      expect(execFileSync('cat', [join(told, 'rows-green.json')], { encoding: 'utf8' })).toBe('{}')
      // The same folder the checkout's own gate uses, and nightProofs.ts reads the due record from.
      expect(gateStateDir(repo, {})).toBe(told)
    })
  })
})
