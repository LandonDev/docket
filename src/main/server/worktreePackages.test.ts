import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { sharePackages } from './worktreePackages'

let root: string, repo: string, tree: string
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args], { encoding: 'utf8' }).trim()
const put = (path: string, text = '') => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-packages-')))
  vi.stubEnv('HOME', root)
  repo = join(root, 'repo')
  tree = join(root, 'tree')
  put(join(repo, '.gitignore'), 'node_modules\n')
  put(join(repo, 'package.json'), '{}')
  put(join(repo, 'packages/a/package.json'), '{}')
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'first')
  put(join(repo, 'node_modules/left/index.js'), 'left')
  put(join(repo, 'node_modules/native/binding.gyp'), '{}')
  put(join(repo, 'node_modules/.vite/deps.json'), repo)
  put(join(repo, 'packages/a/node_modules/right/index.js'), 'right')
  // One of a package the worktree's commit has not got.
  put(join(repo, 'packages/gone/node_modules/x/index.js'), 'x')
  git(repo, 'worktree', 'add', '-q', '--detach', tree)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})
const cheap = process.platform === 'darwin' || process.platform === 'linux'

it.runIf(cheap)('gives a new worktree the packages of the checkout it was cut from, and leaves that one alone (row 47)', async () => {
  await sharePackages(repo, tree)
  expect(readFileSync(join(tree, 'node_modules/left/index.js'), 'utf8')).toBe('left')
  expect(readFileSync(join(tree, 'packages/a/node_modules/right/index.js'), 'utf8')).toBe('right')
  expect(existsSync(join(tree, 'node_modules/.vite'))).toBe(false)
  expect(existsSync(join(tree, 'packages/gone'))).toBe(false)
  expect(git(tree, 'status', '--porcelain')).toBe('')
  expect(readdirSync(join(root, '.temp-code/packages'))).toEqual([])
  // What a rebuild writes in place is the worktree's own on both systems.
  expect(statSync(join(tree, 'node_modules/native/binding.gyp')).ino).not.toBe(statSync(join(repo, 'node_modules/native/binding.gyp')).ino)
  rmSync(join(tree, 'node_modules'), { recursive: true })
  expect(readFileSync(join(repo, 'node_modules/left/index.js'), 'utf8')).toBe('left')
  expect(existsSync(join(repo, 'node_modules/.vite'))).toBe(true)
})

it.runIf(process.platform === 'linux')('copies what a rebuild of a native package writes, and links its prebuilds', async () => {
  const at = (top: string, file: string) => join(top, 'node_modules/native', file)
  put(at(repo, 'build/Release/pty.node'), 'built')
  put(at(repo, 'src/.hidden/pty.cc'), 'source')
  put(at(repo, '.npmignore'), 'x')
  put(at(repo, 'prebuilds/win32-x64/pty.node'), 'windows')
  await sharePackages(repo, tree)
  const shared = (file: string) => statSync(at(tree, file)).ino === statSync(at(repo, file)).ino
  expect(shared('prebuilds/win32-x64/pty.node')).toBe(true)
  for (const file of ['binding.gyp', 'build/Release/pty.node', 'src/.hidden/pty.cc', '.npmignore']) expect([file, shared(file)]).toEqual([file, false])
  expect(readdirSync(at(tree, '.')).sort()).toEqual(readdirSync(at(repo, '.')).sort())
  // A build from source removes the prebuilds: its own names for them, not the files.
  writeFileSync(at(tree, 'build/Release/pty.node'), 'rebuilt')
  rmSync(at(tree, 'prebuilds'), { recursive: true })
  expect(readFileSync(at(repo, 'build/Release/pty.node'), 'utf8')).toBe('built')
  expect(readFileSync(at(repo, 'prebuilds/win32-x64/pty.node'), 'utf8')).toBe('windows')
})

it.runIf(cheap)('shares the whole repo for a project in a folder of it, and clears what a stopped host left', async () => {
  vi.resetModules()
  const fresh = await import('./worktreePackages')
  put(join(root, '.temp-code/packages/999999-tree/half.js'))
  await fresh.sharePackages(join(repo, 'packages/a'), tree)
  expect(existsSync(join(tree, 'node_modules/left/index.js'))).toBe(true)
  expect(existsSync(join(tree, 'packages/a/node_modules/right/index.js'))).toBe(true)
  expect(existsSync(join(tree, 'node_modules/right'))).toBe(false)
  expect(readdirSync(join(root, '.temp-code/packages'))).toEqual([])
})

it.runIf(cheap)("keeps a thread's own packages, and shares none git would pick up", async () => {
  put(join(tree, 'node_modules/mine/index.js'), 'mine')
  await sharePackages(repo, tree)
  expect(readdirSync(join(tree, 'node_modules'))).toEqual(['mine'])
  rmSync(join(tree, 'node_modules'), { recursive: true })
  rmSync(join(tree, '.gitignore'))
  await sharePackages(repo, tree)
  expect(existsSync(join(tree, 'node_modules'))).toBe(false)
})

it('does nothing on Windows, and never throws for a folder that is gone', async () => {
  await sharePackages(repo, tree, 'win32')
  expect(existsSync(join(tree, 'node_modules'))).toBe(false)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  await expect(sharePackages(join(root, 'nowhere'), tree, 'darwin')).resolves.toBeUndefined()
  expect(warn).toHaveBeenCalledOnce()
  warn.mockRestore()
})
