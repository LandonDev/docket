import { spawnSync } from 'node:child_process'
import { boxNative, checkNative } from './native.mjs'
import { describe, expect, it, vi } from 'vitest'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

describe('native preflight', () => {
  function fixture(run: (tree: string) => void) {
    const tree = realpathSync(mkdtempSync(join(tmpdir(), 'proof-electron-')))
    try {
      for (const name of ['electron', 'node-pty'])
        mkdirSync(join(tree, 'node_modules', name), { recursive: true })
      run(tree)
    } finally {
      rmSync(tree, { recursive: true })
    }
  }
  it.each(['/srv/agents/work/temp-code', '/srv/agents/docket-builds/abcdef', '/tmp/other'])(
    'rejects %s before attempting a rebuild',
    (tree) => {
      expect(() => boxNative(tree)).toThrow('private proof worktree')
    }
  )
  it('guards both the canonical tree and private dependencies in the shell before launch', () =>
    fixture((tree) => {
      const worktrees = join(tree, '.claude/worktrees')
      const build = join(tree, 'docket-builds/abcdef')
      const checkout = join(worktrees, 'proof')
      mkdirSync(build, { recursive: true })
      mkdirSync(checkout, { recursive: true })
      symlinkSync(tree, join(worktrees, 'main'))
      symlinkSync(join(tree, 'node_modules'), join(checkout, 'node_modules'))
      const script = readFileSync(join(import.meta.dirname, 'proof'), 'utf8')
        .replace('/srv/agents/home/.one-docket-proof', join(tree, 'scratch'))
        .replace('/srv/agents/work/temp-code/.claude/worktrees', worktrees)
      const check = (dir: string) =>
        spawnSync('bash', ['-c', script, 'proof', 'copy', dir, '18643'], { encoding: 'utf8' })
          .stderr
      for (const dir of [tree, build, join(worktrees, 'main')])
        expect(check(dir)).toContain('private proof worktree')
      expect(check(checkout)).toContain('private node_modules')
    }))
  it('rebuilds before the Linux check and blocks on failure', () =>
    fixture((tree) => {
      const run = vi.fn()
      checkNative(tree, run)
      expect(run.mock.calls[0].slice(0, 2)).toEqual([
        join(tree, 'node_modules/.bin/electron-builder'),
        ['install-app-deps']
      ])
      expect(run.mock.calls[1]).toMatchObject([
        join(tree, 'node_modules/electron/dist/electron'),
        ['-e', expect.stringContaining("require('node-pty')")],
        { env: { ELECTRON_RUN_AS_NODE: '1' } }
      ])
      const fail = vi.fn(() => {
        throw Error('rebuild failed')
      })
      expect(() => checkNative(tree, fail)).toThrow('rebuild failed')
      expect(fail).toHaveBeenCalledOnce()
    }))
  it('refuses to rebuild through shared node_modules', () =>
    fixture((tree) => {
      renameSync(join(tree, 'node_modules'), join(tree, 'shared'))
      symlinkSync('shared', join(tree, 'node_modules'))
      const run = vi.fn()
      expect(() => checkNative(tree, run)).toThrow('private node_modules')
      expect(run).not.toHaveBeenCalled()
    }))
  it.each(['extra', '@scope/extra', 'binding-file'])(
    'refuses external native code in %s before rebuild',
    (name) =>
      fixture((tree) => {
        const outside = tree + '-other'
        mkdirSync(outside)
        try {
          const pkg = join(tree, 'node_modules', name)
          writeFileSync(join(outside, 'binding.gyp'), '{}')
          if (name === 'binding-file') {
            mkdirSync(pkg)
            symlinkSync(join(outside, 'binding.gyp'), join(pkg, 'binding.gyp'))
          } else {
            if (name.startsWith('@')) mkdirSync(join(tree, 'node_modules', '@scope'))
            symlinkSync(outside, pkg)
          }
          const run = vi.fn()
          expect(() => checkNative(tree, run)).toThrow('outside the proof tree')
          expect(run).not.toHaveBeenCalled()
        } finally {
          rmSync(outside, { recursive: true })
        }
      })
  )
})
