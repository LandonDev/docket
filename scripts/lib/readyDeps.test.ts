// A worktree's packages (scripts/lib/readyDeps.ts, scripts/ready.ts): when the main checkout's node_modules is linked,
// when the folder gets its own, and what its own is made of.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { copyArgs, mainCheckoutOf } from '../ready'
import type { Drift } from './buildParts'
import { electronWhole, installEnv, linkTree, modulesState, planDeps, unshare } from './readyDeps'

const scratch = mkdtempSync(join(tmpdir(), 'ready-deps-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))
const put = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

const main = '/repo'
const root = '/repo/.claude/worktrees/x'
const behind: Drift[] = [{ place: 'work-kit', words: 'work-kit: aaa installed, bbb in bun.lock' }]
/** A plan where each node_modules named in `drifts` is behind the lock and every other is in step. */
const plan = (state: Parameters<typeof planDeps>[0]['state'], drifts: Record<string, Drift[]> = {}, own = false, at = root) =>
  planDeps({ root: at, main, state, own, driftOf: (modules) => drifts[modules] ?? [] })

describe("what to do about a folder's packages", () => {
  it('links the main checkout when that holds what the lock names', () => {
    // existsSync(main/node_modules) is false for this made-up path: the plan then installs, which is the right answer for a main checkout with none.
    const real = join(scratch, 'plan-main')
    mkdirSync(join(real, 'node_modules'), { recursive: true })
    const got = planDeps({ root: join(real, 'wt'), main: real, state: { kind: 'none' }, own: false, driftOf: () => [] })
    expect(got).toMatchObject({ do: 'link', target: join(real, 'node_modules') })
  })

  it('gives the folder its own when the main checkout is behind this lock, leaving out what differs', () => {
    const real = join(scratch, 'plan-behind')
    mkdirSync(join(real, 'node_modules'), { recursive: true })
    const got = planDeps({ root: join(real, 'wt'), main: real, state: { kind: 'none' }, own: false, driftOf: () => behind })
    expect(got).toMatchObject({ do: 'own', from: join(real, 'node_modules'), drift: behind })
    expect(got.words).toContain('work-kit: aaa installed, bbb in bun.lock')
  })

  it('gives the folder its own when asked, though the main one would do', () => {
    const real = join(scratch, 'plan-own')
    mkdirSync(join(real, 'node_modules'), { recursive: true })
    const got = planDeps({ root: join(real, 'wt'), main: real, state: { kind: 'link', target: join(real, 'node_modules') }, own: true, driftOf: () => [] })
    expect(got).toMatchObject({ do: 'own', drift: [] })
  })

  it('keeps a link that is in step, to the main checkout or to another worktree', () => {
    expect(plan({ kind: 'link', target: '/repo/node_modules' })).toMatchObject({ do: 'keep' })
    expect(plan({ kind: 'link', target: '/repo/.claude/worktrees/y/node_modules' })).toMatchObject({ do: 'keep' })
  })

  it('replaces a link whose target is behind this lock or gone', () => {
    const real = join(scratch, 'plan-stale-link')
    mkdirSync(join(real, 'node_modules'), { recursive: true })
    const other = '/other/node_modules'
    const got = planDeps({ root: join(real, 'wt'), main: real, state: { kind: 'link', target: other }, own: false, driftOf: (m) => (m === other ? behind : []) })
    expect(got).toMatchObject({ do: 'link', target: join(real, 'node_modules') })
    expect(planDeps({ root: join(real, 'wt'), main: real, state: { kind: 'link', target: null }, own: false, driftOf: () => [] })).toMatchObject({ do: 'link' })
  })

  it('keeps its own node_modules while in step and installs into it when behind', () => {
    expect(plan({ kind: 'dir' })).toMatchObject({ do: 'keep' })
    expect(plan({ kind: 'dir' }, { [join(root, 'node_modules')]: behind })).toMatchObject({ do: 'install', drift: behind })
  })

  it('installs from nothing when the main checkout has no node_modules', () => {
    expect(plan({ kind: 'none' })).toMatchObject({ do: 'install', drift: [] })
  })

  it('changes nothing in the main checkout, which every worktree reads: it says what is behind', () => {
    expect(plan({ kind: 'dir' }, {}, false, main)).toMatchObject({ do: 'keep' })
    const got = plan({ kind: 'dir' }, { '/repo/node_modules': behind }, false, main)
    expect(got.do).toBe('say')
    expect(got.words).toContain('bun install --frozen-lockfile')
    // Not even when asked for its own.
    expect(plan({ kind: 'dir' }, { '/repo/node_modules': behind }, true, main).do).toBe('say')
  })

  it('names three of many and counts the rest', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ place: `p${i}`, words: `p${i}: old` }))
    expect(plan({ kind: 'dir' }, { [join(root, 'node_modules')]: many }).words).toBe('its own node_modules is behind bun.lock (p0: old; p1: old; p2: old; and 2 more)')
  })
})

describe('a node_modules made of hard links', () => {
  const from = join(scratch, 'from')
  put(join(from, 'react/package.json'), '{"version":"19.3.1"}')
  put(join(from, 'react/index.js'), 'react')
  put(join(from, '@scope/pkg/index.js'), 'scoped')
  put(join(from, 'work-kit/index.js'), 'old pin')
  put(join(from, 'a/node_modules/b/index.js'), 'nested')
  put(join(from, 'node-pty/binding.gyp'), '{}')
  put(join(from, 'node-pty/build/Release/pty.node'), 'native')
  put(join(from, '.vite/deps/x.js'), 'cache')
  put(join(from, '.bin/placeholder'), '')
  rmSync(join(from, '.bin/placeholder'))
  symlinkSync('../react/index.js', join(from, '.bin/react'))
  symlinkSync(from, join(from, 'node_modules'))
  const to = join(scratch, 'to')
  const count = linkTree(from, to, new Set(['work-kit', 'a/node_modules/b']))
  const inode = (path: string): number => statSync(path).ino

  it('shares every file with the source and copies no bytes', () => {
    expect(inode(join(to, 'react/index.js'))).toBe(inode(join(from, 'react/index.js')))
    expect(inode(join(to, '@scope/pkg/index.js'))).toBe(inode(join(from, '@scope/pkg/index.js')))
    expect(count).toEqual({ linked: 3, copied: 1, skipped: 4 })
  })

  it('leaves out the packages that differ, nested ones too, for the install to fetch', () => {
    expect(readdirSync(to).sort()).toEqual(['.bin', '@scope', 'a', 'node-pty', 'react'])
    expect(readdirSync(join(to, 'a/node_modules'))).toEqual([])
  })

  it('copies a package that builds native code, so a rebuild here writes nothing there', () => {
    expect(inode(join(to, 'node-pty/build/Release/pty.node'))).not.toBe(inode(join(from, 'node-pty/build/Release/pty.node')))
    writeFileSync(join(to, 'node-pty/build/Release/pty.node'), 'rebuilt')
    expect(readFileSync(join(from, 'node-pty/build/Release/pty.node'), 'utf8')).toBe('native')
  })

  it('leaves the build caches and a stray link to itself behind, and makes a link again as it is', () => {
    expect(readlinkSync(join(to, '.bin/react'))).toBe('../react/index.js')
    expect(readFileSync(join(to, '.bin/react'), 'utf8')).toBe('react')
  })

  it('removing a file here leaves the source whole', () => {
    rmSync(join(to, 'react'), { recursive: true })
    expect(readFileSync(join(from, 'react/index.js'), 'utf8')).toBe('react')
  })
})

describe('the small readings', () => {
  it("tells a folder's node_modules: none, a link and where it leads, or its own", () => {
    const dir = join(scratch, 'state')
    mkdirSync(join(dir, 'none'), { recursive: true })
    expect(modulesState(join(dir, 'none'))).toEqual({ kind: 'none' })
    mkdirSync(join(dir, 'own/node_modules'), { recursive: true })
    expect(modulesState(join(dir, 'own'))).toEqual({ kind: 'dir' })
    mkdirSync(join(dir, 'linked'), { recursive: true })
    symlinkSync(join(dir, 'own/node_modules'), join(dir, 'linked/node_modules'))
    expect(modulesState(join(dir, 'linked'))).toMatchObject({ kind: 'link', target: expect.stringMatching(/own\/node_modules$/) })
    mkdirSync(join(dir, 'dangling'), { recursive: true })
    symlinkSync(join(dir, 'gone'), join(dir, 'dangling/node_modules'))
    expect(modulesState(join(dir, 'dangling'))).toEqual({ kind: 'link', target: null })
  })

  it("lets bun's git fetch read its bare clone for that one command, and leaves a setting already made", () => {
    expect(installEnv({ PATH: '/bin' })).toEqual({ PATH: '/bin', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.bareRepository', GIT_CONFIG_VALUE_0: 'all' })
    expect(installEnv({ GIT_CONFIG_COUNT: '2' })).toEqual({ GIT_CONFIG_COUNT: '2' })
  })

  it('knows an Electron with no binary', () => {
    const modules = join(scratch, 'electron-modules')
    expect(electronWhole(modules)).toBe(false)
    mkdirSync(join(modules, 'electron/dist'), { recursive: true })
    put(join(modules, 'electron/path.txt'), 'electron')
    expect(electronWhole(modules)).toBe(false)
    put(join(modules, 'electron/dist/electron'), 'binary')
    expect(electronWhole(modules)).toBe(true)
  })

  it("finds the main checkout from the repo's common git dir", () => {
    expect(mainCheckoutOf('/repo/.git')).toBe('/repo')
    expect(mainCheckoutOf('/srv/bare.git')).toBeNull()
  })
})

describe('a package a thread means to change', () => {
  const from = join(scratch, 'copy-from')
  put(join(from, 'aliax-core/package.json'), '{"version":"0.1.0"}')
  put(join(from, 'aliax-core/src/index.ts'), 'core')
  put(join(from, 'react/index.js'), 'react')
  const inode = (path: string): number => statSync(path).ino

  it('is real copies in a hard-linked tree when named, so editing it in place leaves the main checkout alone', () => {
    const to = join(scratch, 'copy-to')
    linkTree(from, to, new Set(), new Set(['aliax-core']))
    expect(inode(join(to, 'aliax-core/src/index.ts'))).not.toBe(inode(join(from, 'aliax-core/src/index.ts')))
    expect(inode(join(to, 'react/index.js'))).toBe(inode(join(from, 'react/index.js')))
    writeFileSync(join(to, 'aliax-core/src/index.ts'), 'a dev core')
    expect(readFileSync(join(from, 'aliax-core/src/index.ts'), 'utf8')).toBe('core')
  })

  it('without the name, writing a hard-linked file in place writes the main checkout too: why --copy exists', () => {
    const to = join(scratch, 'copy-not')
    linkTree(from, to)
    writeFileSync(join(to, 'react/index.js'), 'written in place')
    expect(readFileSync(join(from, 'react/index.js'), 'utf8')).toBe('written in place')
    writeFileSync(join(from, 'react/index.js'), 'react')
  })

  it('loses its hard links in a node_modules that already has its own', () => {
    const to = join(scratch, 'copy-later')
    linkTree(from, to)
    expect(unshare(to, 'aliax-core')).toBe(true)
    expect(inode(join(to, 'aliax-core/src/index.ts'))).not.toBe(inode(join(from, 'aliax-core/src/index.ts')))
    expect(readFileSync(join(to, 'aliax-core/src/index.ts'), 'utf8')).toBe('core')
    expect(unshare(to, 'not-there')).toBe(false)
  })

  it('is named on the command line once or many times', () => {
    expect(copyArgs(['--own', '--copy', 'aliax-core', '--copy=work-kit,@muse-code/sdk'])).toEqual({ copy: new Set(['aliax-core', 'work-kit', '@muse-code/sdk']), rest: ['--own'] })
    expect(() => copyArgs(['--copy'])).toThrow(/names a package/)
    expect(() => copyArgs(['--copy', '--own'])).toThrow(/names a package/)
  })
})
