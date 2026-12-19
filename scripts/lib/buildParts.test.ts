// The build in parts (scripts/lib/buildParts.ts, scripts/build-changed.ts): what moves a part's key, when a part under
// out/ is kept, and what the store hands another worktree.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { planParts, whyBuilt } from '../build-changed'
import {
  BUILD_PARTS,
  PART_BLIND,
  PARTS_ENV,
  buildSurroundings,
  bundleMapText,
  changedFor,
  installedKey,
  isBlind,
  lockDrift,
  lockedPackages,
  onlyParts,
  partIsCurrent,
  partKey,
  partManifest,
  partsAsked,
  pruneStore,
  readRecord,
  readSources,
  restampBundleMap,
  sameManifest,
  storePart,
  strayReads,
  takePart,
  treeFiles,
  writeRecord,
  type BuildPart
} from './buildParts'

const scratch = mkdtempSync(join(tmpdir(), 'build-parts-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const put = (root: string, path: string, text: string): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), text)
}
const git = (root: string, ...args: string[]): string => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })

/** A small tree shaped like this repo, committed. */
function tree(name: string): string {
  const root = join(scratch, name)
  mkdirSync(root, { recursive: true })
  git(root, 'init', '-q')
  put(root, '.gitignore', 'node_modules\nout\n.env\n')
  put(root, 'package.json', '{"name":"x"}')
  put(root, 'bun.lock', '{}')
  put(root, 'README.md', 'read me')
  put(root, 'electron.vite.config.ts', 'export default {}')
  put(root, 'docs/agents/a.md', 'a doc')
  put(root, 'src/main/index.ts', 'main')
  put(root, 'src/main/index.test.ts', 'main test')
  put(root, 'src/preload/index.ts', 'preload')
  put(root, 'src/shared/events.ts', 'shared')
  put(root, 'src/renderer/src/App.tsx', 'app')
  put(root, 'src/renderer/src/App.test.tsx', 'app test')
  put(root, 'src/hosted/index.html', 'hosted')
  put(root, 'scripts/app-mcp-bridge.mjs', 'bridge')
  put(root, 'release.json', '{}')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'first')
  return root
}

const keysOf = (root: string, surroundings = 's'): Record<BuildPart, string> => {
  const files = treeFiles(root)
  return Object.fromEntries(BUILD_PARTS.map((p) => [p, partKey(p, files, surroundings)])) as Record<BuildPart, string>
}
/** The parts whose key an edit moves. */
function moved(name: string, edit: (root: string) => void): BuildPart[] {
  const root = tree(name)
  const before = keysOf(root)
  edit(root)
  const after = keysOf(root)
  return BUILD_PARTS.filter((p) => before[p] !== after[p])
}

describe("a part's key", () => {
  it('moves only for the renderer when a renderer file is edited', () => {
    expect(moved('k-renderer', (r) => put(r, 'src/renderer/src/App.tsx', 'app 2'))).toEqual(['renderer'])
  })

  it('moves only for the renderer when a hosted page is edited: its pages are built with it', () => {
    expect(moved('k-hosted', (r) => put(r, 'src/hosted/index.html', 'hosted 2'))).toEqual(['renderer'])
  })

  it('moves only for main when a main file is edited', () => {
    expect(moved('k-main', (r) => put(r, 'src/main/index.ts', 'main 2'))).toEqual(['main'])
  })

  it('moves only for preload when a preload file is edited', () => {
    // Main names the preload by path at run time and reads no source of it; a value it did import would be a stray read.
    expect(moved('k-preload', (r) => put(r, 'src/preload/index.ts', 'preload 2'))).toEqual(['preload'])
  })

  it('moves for every part when a shared file is edited', () => {
    expect(moved('k-shared', (r) => put(r, 'src/shared/events.ts', 'shared 2'))).toEqual(['main', 'preload', 'renderer'])
  })

  it('moves for every part when the config, the lockfile or package.json changes', () => {
    expect(moved('k-config', (r) => put(r, 'electron.vite.config.ts', 'export default 1'))).toEqual(['main', 'preload', 'renderer'])
    expect(moved('k-lock', (r) => put(r, 'bun.lock', '{"a":1}'))).toEqual(['main', 'preload', 'renderer'])
    expect(moved('k-package', (r) => put(r, 'package.json', '{"name":"y"}'))).toEqual(['main', 'preload', 'renderer'])
  })

  it('moves for every part when a file is edited that no rule names: a folder is in every key until it is left out', () => {
    expect(moved('k-other', (r) => put(r, 'scripts/app-mcp-bridge.mjs', 'bridge 2'))).toEqual(['main', 'preload', 'renderer'])
    expect(moved('k-new-folder', (r) => put(r, 'addins/office/a.ts', 'new'))).toEqual(['main', 'preload', 'renderer'])
    expect(moved('k-release', (r) => put(r, 'release.json', '{"v":2}'))).toEqual(['main', 'preload', 'renderer'])
  })

  it('moves for no part when docs or a top-level markdown file change', () => {
    expect(moved('k-docs', (r) => put(r, 'docs/agents/a.md', 'a doc, edited'))).toEqual([])
    expect(moved('k-readme', (r) => put(r, 'README.md', 'read me again'))).toEqual([])
  })

  it('holds a renderer test, which Tailwind reads for class names, and leaves a main test out', () => {
    expect(moved('k-renderer-test', (r) => put(r, 'src/renderer/src/App.test.tsx', 'app test 2'))).toEqual(['renderer'])
    expect(moved('k-main-test', (r) => put(r, 'src/main/index.test.ts', 'main test 2'))).toEqual([])
  })

  it('moves for an untracked new file, a deleted file and a renamed one', () => {
    expect(moved('k-new', (r) => put(r, 'src/renderer/src/New.tsx', 'new'))).toEqual(['renderer'])
    expect(moved('k-deleted', (r) => rmSync(join(r, 'src/main/index.ts')))).toEqual(['main'])
    expect(moved('k-renamed', (r) => git(r, 'mv', 'src/renderer/src/App.tsx', 'src/renderer/src/App2.tsx'))).toEqual(['renderer'])
  })

  it('comes back when the edit is undone, and is the same in another checkout of the same files', () => {
    const root = tree('k-back')
    const before = keysOf(root)
    put(root, 'src/shared/events.ts', 'shared 2')
    expect(keysOf(root)).not.toEqual(before)
    put(root, 'src/shared/events.ts', 'shared')
    expect(keysOf(root)).toEqual(before)
    expect(keysOf(tree('k-twin'))).toEqual(before)
  })

  it('is the same once an edit is committed: the bytes decide, not git', () => {
    const root = tree('k-commit')
    put(root, 'src/renderer/src/App.tsx', 'app 2')
    const dirty = keysOf(root)
    git(root, 'commit', '-q', '-am', 'second')
    expect(keysOf(root)).toEqual(dirty)
  })

  it('moves for every part when the surroundings change, and differs part to part', () => {
    const files = treeFiles(tree('k-around'))
    for (const part of BUILD_PARTS) expect(partKey(part, files, 'a')).not.toBe(partKey(part, files, 'b'))
    expect(new Set(BUILD_PARTS.map((p) => partKey(p, files, 'a'))).size).toBe(3)
  })

  it('never reads an ignored file', () => {
    expect(moved('k-ignored', (r) => put(r, 'out/main/index.js', 'built'))).toEqual([])
  })

  it('names the files that changed between two readings, for the parts that read them', () => {
    const root = tree('k-changed')
    const before = treeFiles(root)
    put(root, 'src/renderer/src/App.tsx', 'app 2')
    put(root, 'docs/agents/a.md', 'edited')
    const after = treeFiles(root)
    expect(changedFor('renderer', before, after)).toEqual(['src/renderer/src/App.tsx'])
    expect(changedFor('main', before, after)).toEqual([])
  })
})

describe('what a part is blind to', () => {
  it('is never a folder the part was seen to read', () => {
    // What the build of 2026-12-19 read, by its source maps and bundle map.
    const read: Record<BuildPart, string[]> = {
      main: ['src/main/index.ts', 'src/shared/events.ts', 'scripts/app-mcp-bridge.mjs', 'scripts/work-tools/a.mjs', 'resources/icon.png', 'addins/office/a.ts'],
      preload: ['src/preload/index.ts', 'src/shared/events.ts'],
      renderer: ['src/renderer/src/App.tsx', 'src/shared/events.ts', 'release.json', 'src/hosted/index.html']
    }
    for (const part of BUILD_PARTS) for (const path of read[part]) expect(isBlind(part, path), `${part} reads ${path}`).toBe(false)
  })

  it('leaves the other side of the app out of each part', () => {
    expect(isBlind('main', 'src/renderer/src/App.tsx')).toBe(true)
    expect(isBlind('renderer', 'src/main/index.ts')).toBe(true)
    expect(isBlind('preload', 'src/main/index.ts')).toBe(true)
    for (const part of BUILD_PARTS) for (const prefix of PART_BLIND[part]) expect(prefix.endsWith('/'), `${prefix} is a folder`).toBe(true)
  })

  it('holds markdown below the top level, which a part may import', () => {
    expect(isBlind('renderer', 'src/renderer/src/notes.md')).toBe(false)
    expect(isBlind('renderer', 'CLAUDE.md')).toBe(true)
  })
})

describe('the parts a build is asked for', () => {
  it('is all of them when the variable is unset or empty', () => {
    expect(partsAsked({})).toBeNull()
    expect(partsAsked({ [PARTS_ENV]: ' ' })).toBeNull()
  })

  it('is the named ones, in build order', () => {
    expect(partsAsked({ [PARTS_ENV]: 'renderer, main' })).toEqual(['main', 'renderer'])
  })

  it('refuses a name that is no part', () => {
    expect(() => partsAsked({ [PARTS_ENV]: 'renderer,hosted' })).toThrow(/hosted/)
  })

  it('leaves only the asked parts in a config, and the whole config when none is asked', () => {
    const config = { main: 1, preload: 2, renderer: 3 }
    expect(onlyParts(config, null)).toBe(config)
    expect(onlyParts(config, ['renderer'])).toEqual({ renderer: 3 })
    expect(config).toEqual({ main: 1, preload: 2, renderer: 3 })
  })
})

describe('what is installed against the lockfile', () => {
  const lock = [
    '{',
    '  "workspaces": { "": { "dependencies": { "react": "19.3.1" } } },',
    '  "packages": {',
    '    "@scope/pkg": ["@scope/pkg@2.0.0", "", {}, "sha512-a"],',
    '    "aliax-core": ["aliax-core@github:Owner/aliax-core#51a2dc5", {}, "Owner-aliax-core-51a2dc5", "sha512-b"],',
    '    "react": ["react@19.3.1", "", {}, "sha512-c"],',
    '    "react/nested": ["nested@1.0.0", "", {}, "sha512-d"],',
    '    "win-only": ["win-only@1.0.0", "", { "os": "win32" }, "sha512-e"],',
    '    "win-only/inner": ["inner@1.0.0", "", {}, "sha512-f"],',
    '    "work-kit": ["work-kit@git+https://www.github.com/Owner/work-kit.git#e8d7b08fac1b2977f103f059e09b3770c26e7975", {}],',
    '  }',
    '}'
  ].join('\n')
  const install = (name: string, pkgs: Record<string, { version: string; tag?: string }>): string => {
    const modules = join(scratch, name, 'node_modules')
    for (const [pkg, { version, tag }] of Object.entries(pkgs)) {
      put(modules, `${pkg}/package.json`, JSON.stringify({ name: pkg, version }))
      if (tag) put(modules, `${pkg}/.bun-tag`, tag)
    }
    return modules
  }
  const inStep = { 'react/node_modules/nested': { version: '1.0.0' }, '@scope/pkg': { version: '2.0.0' }, 'aliax-core': { version: '0.1.0', tag: 'Owner-aliax-core-51a2dc5' }, react: { version: '19.3.1' }, 'work-kit': { version: '0.0.0', tag: 'e8d7b08fac1b2977f103f059e09b3770c26e7975' } }

  it('reads every package by its folder and what each resolves to', () => {
    expect([...lockedPackages(lock)].map(([place, l]) => [place, l.resolved])).toEqual([
      ['@scope/pkg', '2.0.0'],
      ['aliax-core', 'github:Owner/aliax-core#51a2dc5'],
      ['react', '19.3.1'],
      ['react/node_modules/nested', '1.0.0'],
      ['win-only', '1.0.0'],
      ['win-only/node_modules/inner', '1.0.0'],
      ['work-kit', 'git+https://www.github.com/Owner/work-kit.git#e8d7b08fac1b2977f103f059e09b3770c26e7975']
    ])
    expect([...lockedPackages(lock)].filter(([, l]) => l.platform).map(([place]) => place)).toEqual(['win-only'])
  })

  it('finds nothing out of step when each package is what the lock names; one never installed for this platform is no drift', () => {
    expect(lockDrift(lock, install('in-step', inStep))).toEqual([])
  })

  it('reads a scoped package nested under a scoped one, and an alias by the version it installs', () => {
    const nested = '{\n  "packages": {\n    "@a/b/@c/d": ["@c/d@3.0.0", "", {}, "x"],\n    "alias": ["alias@npm:real@1.2.3", "", {}, "y"],\n  }\n}'
    expect([...lockedPackages(nested)].map(([place, l]) => [place, l.resolved])).toEqual([
      ['@a/b/node_modules/@c/d', '3.0.0'],
      ['alias', '1.2.3']
    ])
  })

  it('names a nested package behind the lock', () => {
    const modules = install('old-nested', { ...inStep, 'react/node_modules/nested': { version: '0.9.0' } })
    expect(lockDrift(lock, modules).map((d) => d.words)).toEqual(['react/node_modules/nested: 0.9.0 installed, 1.0.0 in bun.lock'])
  })

  it('names a package the lock added that was never installed', () => {
    const { react: _gone, 'react/node_modules/nested': _under, ...rest } = inStep
    expect(lockDrift(lock, install('no-react', rest)).map((d) => d.words)).toEqual(['react: not installed, 19.3.1 in bun.lock'])
  })

  it('names a version behind the lock', () => {
    expect(lockDrift(lock, install('old-react', { ...inStep, react: { version: '19.3.0' } }))).toEqual([{ place: 'react', words: 'react: 19.3.0 installed, 19.3.1 in bun.lock' }])
  })

  it('names a git pin installed at another commit, though its version reads the same', () => {
    const drift = lockDrift(lock, install('old-pin', { ...inStep, 'work-kit': { version: '0.0.0', tag: '1111111111111111111111111111111111111111' }, 'aliax-core': { version: '0.1.0', tag: 'Owner-aliax-core-0000000' } }))
    expect(drift.map((d) => d.words)).toEqual(['aliax-core: Owner-aliax-core-0000000 installed, 51a2dc5 in bun.lock', 'work-kit: 1111111111111111111111111111111111111111 installed, e8d7b08fac1b2977f103f059e09b3770c26e7975 in bun.lock'])
  })

  it('gives one key for what is installed, which a moved pin changes', () => {
    const a = installedKey(lock, install('key-a', inStep))
    expect(installedKey(lock, install('key-b', inStep))).toBe(a)
    expect(installedKey(lock, install('key-c', { ...inStep, 'work-kit': { version: '0.0.0', tag: '2222222222222222222222222222222222222222' } }))).not.toBe(a)
  })

  it('puts the installed packages, the mode and the ignored env files in the surroundings', () => {
    const root = join(scratch, 'around')
    put(root, 'bun.lock', lock)
    install('around', inStep)
    const plain = buildSurroundings(root, {})
    expect(buildSurroundings(root, {})).toBe(plain)
    expect(buildSurroundings(root, { TEMP_CODE_PROFILE: '1' })).not.toBe(plain)
    expect(buildSurroundings(root, { NODE_ENV: 'development' })).not.toBe(plain)
    put(root, '.env.local', 'VITE_X=1')
    expect(buildSurroundings(root, {})).not.toBe(plain)
  })
})

describe('the files a part read against its key', () => {
  const root = tree('stray')
  const files = treeFiles(root)
  const at = (path: string): string => join(root, path)

  it('passes modules of the tree, packages, virtual modules and externals', () => {
    const ids = [at('src/main/index.ts'), at('src/shared/events.ts'), `${at('scripts/app-mcp-bridge.mjs')}?raw`, '\0commonjsHelpers.js', 'electron', 'node:fs', '/somewhere/node_modules/react/index.js', at('node_modules/a/b.js')]
    expect(strayReads('main', ids, root, files)).toEqual([])
  })

  it('names a file the key is blind to', () => {
    expect(strayReads('main', [at('src/renderer/src/App.tsx')], root, files)).toEqual(['src/renderer/src/App.tsx'])
    expect(strayReads('renderer', [`${at('src/main/index.ts')}?worker`], root, files)).toEqual(['src/main/index.ts'])
  })

  it('names a file outside the tree, and one git ignores', () => {
    put(root, 'out/generated.js', 'made')
    expect(strayReads('main', ['/etc/hosts', at('out/generated.js')], root, files)).toEqual(['/etc/hosts', 'out/generated.js'])
  })

  it('passes a folder a plugin watches', () => {
    expect(strayReads('renderer', [at('src/renderer')], root, files)).toEqual([])
  })

  it('reads every list a part wrote, its workers and its hosted pages too', () => {
    const dir = join(scratch, 'sources')
    put(dir, 'renderer.10.0.json', JSON.stringify(['/a', '/b']))
    put(dir, 'renderer.11.0.json', JSON.stringify(['/b', '/c']))
    put(dir, 'main.10.1.json', JSON.stringify(['/m']))
    expect(readSources(dir, 'renderer').sort()).toEqual(['/a', '/b', '/c'])
    expect(readSources(join(scratch, 'no-sources'), 'main')).toEqual([])
  })
})

describe("a part's files under out/", () => {
  const built = (name: string): string => {
    const out = join(scratch, name, 'out')
    put(out, 'main/index.js', 'main bundle')
    put(out, 'main/chunks/a.js', 'chunk')
    put(out, 'preload/index.js', 'preload bundle')
    put(out, 'renderer/index.html', '<html>')
    put(out, 'hosted/index.html', '<hosted>')
    put(out, 'bundle-map.json', bundleMapText({ 'index.js': { type: 'chunk' } }, { sha: 'one', clean: true }))
    put(out, 'code-base.json', '{}')
    return out
  }

  it('lists each part by its own folders', () => {
    const out = built('manifest')
    expect(Object.keys(partManifest(out, 'main'))).toEqual(['main/chunks/a.js', 'main/index.js'])
    expect(Object.keys(partManifest(out, 'preload'))).toEqual(['preload/index.js'])
    expect(Object.keys(partManifest(out, 'renderer'))).toEqual(['renderer/index.html', 'hosted/index.html', 'bundle-map.json'])
  })

  it('is current only while the key holds and every file has its hash', () => {
    const out = built('current')
    const record = { main: { key: 'k1', files: partManifest(out, 'main'), at: 1 } }
    expect(partIsCurrent(out, 'main', 'k1', record)).toBe(true)
    expect(partIsCurrent(out, 'main', 'k2', record)).toBe(false)
    expect(partIsCurrent(out, 'preload', 'k1', record)).toBe(false)
    // Another build wrote out/ since: the record no longer describes it.
    put(out, 'main/index.js', 'another bundle')
    expect(partIsCurrent(out, 'main', 'k1', record)).toBe(false)
    put(out, 'main/index.js', 'main bundle')
    put(out, 'main/extra.js', 'left over')
    expect(partIsCurrent(out, 'main', 'k1', record)).toBe(false)
    rmSync(join(out, 'main'), { recursive: true })
    expect(partIsCurrent(out, 'main', 'k1', record)).toBe(false)
  })

  it('never calls an empty part current', () => {
    expect(sameManifest({}, {})).toBe(false)
  })

  it('reads the bundle map without the commit it names, and names HEAD in a kept one as a build would', () => {
    const root = tree('restamp')
    const out = join(root, 'out')
    put(out, 'bundle-map.json', bundleMapText({ 'index.js': { type: 'chunk', bytes: 1 } }, { sha: 'old', clean: false }))
    const before = partManifest(out, 'renderer')
    restampBundleMap(root)
    const head = git(root, 'rev-parse', 'HEAD').trim()
    expect(readFileSync(join(out, 'bundle-map.json'), 'utf8')).toBe(bundleMapText({ 'index.js': { type: 'chunk', bytes: 1 } }, { sha: head, clean: true }))
    expect(partManifest(out, 'renderer')).toEqual(before)
  })

  it('keeps its record in the git dir, and reads a broken one as none', () => {
    const file = join(scratch, 'record', 'temp-code-build', 'parts.json')
    writeRecord(file, { main: { key: 'k', files: { 'main/index.js': 'h' }, at: 5 } })
    expect(readRecord(file)).toEqual({ main: { key: 'k', files: { 'main/index.js': 'h' }, at: 5 } })
    writeFileSync(file, '{"main":')
    expect(readRecord(file)).toEqual({})
    expect(readRecord(join(scratch, 'no-record.json'))).toEqual({})
  })

  describe('the store', () => {
    const store = join(scratch, 'store')
    const from = built('store-from')

    it('hands another checkout the same files', () => {
      const files = partManifest(from, 'renderer')
      expect(storePart(store, 'renderer', 'key1', from, files)).toBe(true)
      const to = join(scratch, 'store-to', 'out')
      put(to, 'renderer/stale.js', 'from an older build')
      expect(takePart(store, 'renderer', 'key1', to)).toEqual(files)
      expect(partManifest(to, 'renderer')).toEqual(files)
    })

    it('has nothing for a key nobody built', () => {
      expect(takePart(store, 'renderer', 'key-none', join(scratch, 'store-none', 'out'))).toBeNull()
      expect(takePart(store, 'main', 'key1', join(scratch, 'store-none', 'out'))).toBeNull()
    })

    it('answers null when a stored file is not what was stored: the caller builds', () => {
      const files = partManifest(from, 'main')
      storePart(store, 'main', 'key2', from, files)
      writeFileSync(join(store, 'main', 'key2', 'out', 'main', 'index.js'), 'spoiled')
      expect(takePart(store, 'main', 'key2', join(scratch, 'store-spoiled', 'out'))).toBeNull()
    })

    it('stores nothing when out/ is not what the caller built', () => {
      const files = { ...partManifest(from, 'preload'), 'preload/index.js': 'another hash' }
      expect(storePart(store, 'preload', 'key3', from, files)).toBe(false)
      expect(readdirSync(join(store, 'preload'))).toEqual([])
    })

    it('keeps the newest copies of a part and drops the rest', () => {
      const partDir = join(scratch, 'prune', 'main')
      for (let i = 0; i < 5; i++) {
        mkdirSync(join(partDir, `key${i}`), { recursive: true })
        utimesSync(join(partDir, `key${i}`), 1000 + i, 1000 + i)
      }
      pruneStore(partDir, 3)
      expect(readdirSync(partDir).sort()).toEqual(['key2', 'key3', 'key4'])
    })
  })
})

describe('the plan for a run', () => {
  const keys = { main: 'a', preload: 'b', renderer: 'c' }

  it('keeps what is current, takes from the store what is there, and builds the rest', () => {
    expect(planParts({ keys, current: (p) => p === 'main', inStore: (p) => p === 'preload' })).toEqual({ main: 'kept', preload: 'store', renderer: 'build' })
  })

  it('builds everything when asked, and leaves the store alone when told', () => {
    expect(planParts({ keys, current: () => true, inStore: () => true, all: true })).toEqual({ main: 'build', preload: 'build', renderer: 'build' })
    expect(planParts({ keys, current: () => false, inStore: () => true, noStore: true })).toEqual({ main: 'build', preload: 'build', renderer: 'build' })
  })

  it('says why a part is built', () => {
    const files = new Map([['src/renderer/src/App.tsx', 'x2'], ['src/main/index.ts', 'm']])
    expect(whyBuilt('renderer', null, files)).toBe('no record of a build here')
    expect(whyBuilt('renderer', { 'src/renderer/src/App.tsx': 'x1' }, files)).toBe('1 file changed: src/renderer/src/App.tsx')
    expect(whyBuilt('renderer', { 'src/renderer/src/App.tsx': 'x2' }, files)).toMatch(/packages installed or the environment/)
  })
})

describe('the build config', () => {
  it('builds the named parts alone and writes down what each read', () => {
    const config = readFileSync(resolve(__dirname, '../../electron.vite.config.ts'), 'utf8')
    expect(config).toContain('onlyParts(')
    for (const part of BUILD_PARTS) expect(config).toContain(`partSources('${part}')`)
    // The hosted pages are the renderer's: built when it is, and their reads counted as its own.
    expect(config).toMatch(/hostedBuildConfig[\s\S]*partSources\('renderer'\)/)
  })
})
