// The build in parts (scripts/lib/buildParts.ts, scripts/build-changed.ts): what moves a part's key, when a part under
// out/ is kept, and what the store hands another worktree.
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path, { dirname, join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { EMPTY_LOCK_MS, packagesTouchedSince, planParts, processStart, takeLock, whyBuilt } from '../build-changed'
import { plainEnv } from '../gate'
import {
  BUILD_PARTS,
  PART_BLIND,
  PARTS_ENV,
  PART_ENV_NAMES,
  SOURCES_ENV,
  installedPackage,
  packageReads,
  packagesMoved,
  readsOffLock,
  storeHas,
  storeKey,
  FOLDER_BOUND,
  moduleName,
  packageFileName,
  slashed,
  PACKAGE_PARTS,
  readsWhole,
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
/** A bundled package in `root`'s node_modules (aliax-core, as bun installs a git pin): its one source file's path. */
const bundled = (root: string, text: string): string => {
  put(root, 'node_modules/aliax-core/package.json', JSON.stringify({ name: 'aliax-core', version: '0.1.0' }))
  put(root, 'node_modules/aliax-core/.bun-tag', 'Owner-aliax-core-51a2dc5')
  put(root, 'node_modules/aliax-core/src/index.ts', `export const core = ${JSON.stringify(text)}\n`)
  return join(root, 'node_modules/aliax-core/src/index.ts')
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
  const running = mkdtempSync(join(tmpdir(), 'build-changed-'))
  afterAll(() => rmSync(running, { recursive: true, force: true }))
  const during = (parts: string): Record<string, string> => ({ [PARTS_ENV]: parts, [SOURCES_ENV]: running })

  it('is all of them when the variable is unset or empty', () => {
    expect(partsAsked({})).toBeNull()
    expect(partsAsked({ [PARTS_ENV]: ' ' })).toBeNull()
  })

  it('is the named ones, in build order, while build:changed runs', () => {
    expect(partsAsked(during('renderer, main'))).toEqual(['main', 'renderer'])
  })

  it('refuses a name that is no part', () => {
    expect(() => partsAsked(during('renderer,hosted'))).toThrow(/hosted/)
  })

  it('fails a build that has the list left in its shell with no build:changed running, instead of building part of the app', () => {
    expect(() => partsAsked({ [PARTS_ENV]: 'renderer' })).toThrow(/no build:changed is running/)
    expect(() => partsAsked({ [PARTS_ENV]: 'renderer', [SOURCES_ENV]: join(running, 'gone') })).toThrow(/unset TEMP_CODE_BUILD_PARTS/)
  })

  it("is cleared from every step the gate starts, and unset by the release, the Windows release and the box's deploy", () => {
    const env = plainEnv({ PATH: '/bin', [PARTS_ENV]: 'renderer', [SOURCES_ENV]: running, GIT_DIR: '/x' })
    expect(env).toEqual({ PATH: '/bin' })
    for (const name of PART_ENV_NAMES) expect(Object.keys(env)).not.toContain(name)
    const repo = resolve(__dirname, '../..')
    // Each before the build it runs: the scripts' own command, and in the deploy's script the line it writes before its steps.
    const before: Record<string, string> = {
      'scripts/release-publish.sh': 'bunx electron-vite build',
      'scripts/release-publish-win.sh': 'bunx electron-vite build',
      'scripts/box/box-update-lib.sh': `printf '%s\\n' "\${steps[@]}"`
    }
    for (const [file, build] of Object.entries(before)) {
      const text = readFileSync(join(repo, file), 'utf8')
      expect(text, file).toMatch(/unset TEMP_CODE_BUILD_PARTS TEMP_CODE_BUILD_SOURCES/)
      expect(text.indexOf(build), file).toBeGreaterThan(0)
      expect(text.indexOf('unset TEMP_CODE_BUILD_PARTS'), file).toBeLessThan(text.indexOf(build))
    }
  })

  it("makes the real config refuse to load with the list left over, and load whole without it", async () => {
    const repo = resolve(__dirname, '../..')
    const load = (env: Record<string, string>): { status: number | null; out: string } => {
      // bun loads the config as electron-vite does, imports and all; under bun it builds in place (buildHeap.ts).
      const run = spawnSync('bun', ['-e', "import('./electron.vite.config.ts').then(m => console.log(Object.keys(m.default).join(',')), e => { console.log('REFUSED ' + e.message); process.exit(3) })"], {
        cwd: repo,
        encoding: 'utf8',
        env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env }
      })
      return { status: run.status, out: run.stdout + run.stderr }
    }
    const left = load({ [PARTS_ENV]: 'renderer' })
    expect(left.status).toBe(3)
    expect(left.out).toMatch(/REFUSED .*no build:changed is running/)
    const whole = load({})
    expect(whole.out.trim().split('\n').pop()).toBe('main,preload,renderer')
    const part = load({ [PARTS_ENV]: 'renderer', [SOURCES_ENV]: running })
    expect(part.out.trim().split('\n').pop()).toBe('renderer')
  }, 60_000)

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
    const root = dirname(out)
    const reads = packageReads([bundled(root, 'core')], root)
    const record = { main: { key: 'k1', files: partManifest(out, 'main'), reads, at: 1 } }
    expect(partIsCurrent(out, 'main', 'k1', record, root)).toBe(true)
    expect(partIsCurrent(out, 'main', 'k2', record, root)).toBe(false)
    expect(partIsCurrent(out, 'preload', 'k1', record, root)).toBe(false)
    // A record from before the package reads were kept is never current.
    expect(partIsCurrent(out, 'main', 'k1', { main: { key: 'k1', files: record.main.files, at: 1 } }, root)).toBe(false)
    // Another build wrote out/ since: the record no longer describes it.
    put(out, 'main/index.js', 'another bundle')
    expect(partIsCurrent(out, 'main', 'k1', record, root)).toBe(false)
    put(out, 'main/index.js', 'main bundle')
    put(out, 'main/extra.js', 'left over')
    expect(partIsCurrent(out, 'main', 'k1', record, root)).toBe(false)
    rmSync(join(out, 'main'), { recursive: true })
    expect(partIsCurrent(out, 'main', 'k1', record, root)).toBe(false)
  })

  it('is not current once a bundled package it read changed in place, its version and tag the same: the part is built', () => {
    const out = built('in-place')
    const root = dirname(out)
    const file = bundled(root, 'core')
    const record = { main: { key: 'k1', files: partManifest(out, 'main'), reads: packageReads([file, `${file}?raw`, '\0virtual', 'electron', join(root, 'src/main/index.ts')], root), at: 1 } }
    // Only the package file: a file of the tree is the key's.
    expect(Object.keys(record.main.reads)).toEqual(['aliax-core/src/index.ts'])
    expect(partIsCurrent(out, 'main', 'k1', record, root)).toBe(true)
    // The core rsynced over node_modules/aliax-core/src: package.json and .bun-tag untouched.
    writeFileSync(file, 'export const core = 2\n')
    expect(installedPackage(join(root, 'node_modules'), 'aliax-core')).toEqual({ version: '0.1.0', tag: 'Owner-aliax-core-51a2dc5' })
    expect(packagesMoved(record.main.reads, root)).toEqual(['aliax-core/src/index.ts'])
    expect(partIsCurrent(out, 'main', 'k1', record, root)).toBe(false)
    expect(whyBuilt('main', {}, new Map(), packagesMoved(record.main.reads, root))).toBe('1 package file it read changed in place: aliax-core/src/index.ts')
    // And a package file that is gone.
    rmSync(file)
    expect(packagesMoved(record.main.reads, root)).toEqual(['aliax-core/src/index.ts'])
  })

  it('names a package file read through a Windows path, whose realpath has backslashes', () => {
    const modules = 'C:\\Users\\o\\docket\\node_modules'
    const file = 'C:\\Users\\o\\docket\\node_modules\\aliax-core\\src\\index.ts'
    expect(packageFileName(file, modules, path.win32)).toBe('aliax-core/src/index.ts')
    // A worktree linking the main checkout's: the file lies outside its own node_modules, named by its whole path.
    expect(packageFileName(file, 'C:\\Users\\o\\docket\\.claude\\worktrees\\a\\node_modules', path.win32)).toBe('C:/Users/o/docket/node_modules/aliax-core/src/index.ts')
    expect(packageFileName('C:\\Users\\o\\docket\\src\\main\\index.ts', modules, path.win32)).toBeNull()
    expect(packageFileName('/repo/node_modules/react/index.js', '/repo/node_modules')).toBe('react/index.js')
    expect(slashed('C:\\a\\node_modules\\b')).toBe('C:/a/node_modules/b')
  })

  it('never takes an empty record of package reads as current, stored or taken for a part that bundles packages', () => {
    const out = built('empty-reads')
    const root = dirname(out)
    bundled(root, 'core')
    const files = { main: partManifest(out, 'main'), preload: partManifest(out, 'preload') }
    expect(partIsCurrent(out, 'main', 'k1', { main: { key: 'k1', files: files.main, reads: {}, at: 1 } }, root)).toBe(false)
    // Preload keeps every package external and reads none: its empty record is a true one.
    expect(partIsCurrent(out, 'preload', 'k1', { preload: { key: 'k1', files: files.preload, reads: {}, at: 1 } }, root)).toBe(true)
    expect([...PACKAGE_PARTS].sort()).toEqual(['main', 'renderer'])
    expect(readsWhole('renderer', {})).toBe(false)
    expect(readsWhole('renderer', null)).toBe(false)
    const store = join(scratch, 'empty-store')
    expect(storePart(store, 'main', 'k1', out, files.main, {})).toBe(false)
    expect(existsSync(join(store, 'main', 'k1'))).toBe(false)
    // An entry already in a store with empty reads (written by an older build) is not taken.
    expect(storePart(store, 'preload', 'k1', out, files.preload, {})).toBe(true)
    mkdirSync(join(store, 'main'), { recursive: true })
    cpSync(join(store, 'preload', 'k1'), join(store, 'main', 'k1'), { recursive: true })
    writeFileSync(join(store, 'main', 'k1', 'files.json'), JSON.stringify(files.main))
    expect(storeHas(store, 'main', 'k1', root)).toBe(false)
    expect(takePart(store, 'main', 'k1', join(scratch, 'empty-to', 'out'), root)).toBeNull()
  })

  it('names the packages a part read that node_modules holds otherwise than bun.lock names', () => {
    const reads = { 'aliax-core/src/index.ts': 'h', 'react/index.js': 'h', '/elsewhere/node_modules/x/y.js': 'h' }
    expect(readsOffLock(reads, [{ place: 'aliax-core', words: '' }, { place: 'work-kit', words: '' }, { place: 'react-dom', words: '' }])).toEqual(['aliax-core'])
  })

  it('never calls an empty part current', () => {
    expect(sameManifest({}, {})).toBe(false)
  })

  it('writes the bundle map in name order, and reads two orders of one map as the same file', () => {
    const one = bundleMapText({ 'b.ttf': { bytes: 2 }, 'a.ttf': { bytes: 1 } }, { sha: 'x', clean: true })
    const two = bundleMapText({ 'a.ttf': { bytes: 1 }, 'b.ttf': { bytes: 2 } }, { sha: 'x', clean: true })
    expect(one).toBe(two)
    expect(Object.keys(JSON.parse(one).chunks)).toEqual(['a.ttf', 'b.ttf'])
    // A map an older build wrote in another order is still the same part.
    const out = join(scratch, 'order', 'out')
    put(out, 'bundle-map.json', JSON.stringify({ chunks: { 'b.ttf': { bytes: 2 }, 'a.ttf': { bytes: 1 } }, head: { sha: 'x', clean: true } }, null, 1))
    const before = partManifest(out, 'renderer')['bundle-map.json']
    put(out, 'bundle-map.json', JSON.stringify({ chunks: { 'a.ttf': { bytes: 1 }, 'b.ttf': { bytes: 2 } }, head: { sha: 'x', clean: true } }, null, 1))
    expect(partManifest(out, 'renderer')['bundle-map.json']).toBe(before)
  })

  it('names a module in the bundle map the same from every folder: from the root, a package from its node_modules/', () => {
    expect(moduleName('/w/a/src/renderer/src/App.tsx', '/w/a')).toBe('src/renderer/src/App.tsx')
    // Linked to the main checkout's node_modules, and its own: one name.
    expect(moduleName('/repo/node_modules/react/index.js', '/repo/.claude/worktrees/a')).toBe('node_modules/react/index.js')
    expect(moduleName('/repo/.claude/worktrees/b/node_modules/react/index.js', '/repo/.claude/worktrees/b')).toBe('node_modules/react/index.js')
    expect(moduleName('/repo/node_modules/a/node_modules/@s/b/x.js', '/elsewhere')).toBe('node_modules/a/node_modules/@s/b/x.js')
    expect(moduleName('\0commonjsHelpers.js', '/w/a')).toBe('\0commonjsHelpers.js')
    // Rollup's CommonJS wrappers of a package's file, through a linked node_modules and the folder's own.
    expect(moduleName('\0/repo/node_modules/use-sync-external-store/shim/with-selector.js?commonjs-module', '/repo/.claude/worktrees/a')).toBe('\0node_modules/use-sync-external-store/shim/with-selector.js?commonjs-module')
    expect(moduleName('\0/repo/.claude/worktrees/b/node_modules/use-sync-external-store/shim/with-selector.js?commonjs-module', '/repo/.claude/worktrees/b')).toBe('\0node_modules/use-sync-external-store/shim/with-selector.js?commonjs-module')
    expect(moduleName('\0/w/a/src/x.js?commonjs-exports', '/w/a')).toBe('\0src/x.js?commonjs-exports')
    expect(moduleName('/outside/file.js', '/w/a')).toBe('/outside/file.js')
  })

  it("stores main under its folder too, since its source map names the folder; preload and the renderer under their key alone", () => {
    expect(storeKey('renderer', 'k', '/a')).toBe('k')
    expect(storeKey('preload', 'k', '/a')).toBe('k')
    expect(storeKey('main', 'k', '/a')).not.toBe('k')
    expect(storeKey('main', 'k', '/a')).toBe(storeKey('main', 'k', '/a'))
    expect(storeKey('main', 'k', '/a')).not.toBe(storeKey('main', 'k', '/b'))
    expect([...FOLDER_BOUND]).toEqual(['main'])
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
    const fromRoot = dirname(from)
    const fromReads = packageReads([bundled(fromRoot, 'core')], fromRoot)
    /** Another worktree, its own node_modules holding `core` for aliax-core's file. */
    const other = (name: string, core = 'core'): { root: string; out: string } => {
      const root = join(scratch, name)
      bundled(root, core)
      return { root, out: join(root, 'out') }
    }

    it('hands another checkout the same files', () => {
      const files = partManifest(from, 'renderer')
      expect(storePart(store, 'renderer', 'key1', from, files, fromReads)).toBe(true)
      const to = other('store-to')
      put(to.out, 'renderer/stale.js', 'from an older build')
      expect(storeHas(store, 'renderer', 'key1', to.root)).toBe(true)
      expect(takePart(store, 'renderer', 'key1', to.out, to.root)).toEqual({ files, reads: fromReads })
      expect(partManifest(to.out, 'renderer')).toEqual(files)
    })

    it('has nothing for a key nobody built', () => {
      const to = other('store-none')
      expect(takePart(store, 'renderer', 'key-none', to.out, to.root)).toBeNull()
      expect(takePart(store, 'main', 'key1', to.out, to.root)).toBeNull()
    })

    it('hands no checkout a part built from a bundled package that checkout holds otherwise, though version and tag agree', () => {
      const files = partManifest(from, 'main')
      expect(storePart(store, 'main', 'key-core', from, files, fromReads)).toBe(true)
      const dev = other('store-dev-core', 'a core rsynced in for development')
      put(dev.out, 'main/index.js', 'its own main')
      expect(storeHas(store, 'main', 'key-core', dev.root)).toBe(false)
      expect(takePart(store, 'main', 'key-core', dev.out, dev.root)).toBeNull()
      // out/ untouched: the caller builds the part.
      expect(readFileSync(join(dev.out, 'main/index.js'), 'utf8')).toBe('its own main')
    })

    it("replaces a stored part built from other package files with the newest build's", () => {
      const files = partManifest(from, 'main')
      const dev = other('store-dev-build', 'a core rsynced in for development')
      const devReads = packageReads([join(dev.root, 'node_modules/aliax-core/src/index.ts')], dev.root)
      expect(storePart(store, 'main', 'key-core', from, files, devReads)).toBe(true)
      expect(storeHas(store, 'main', 'key-core', dev.root)).toBe(true)
      expect(storeHas(store, 'main', 'key-core', fromRoot)).toBe(false)
    })

    it("takes nothing when another folder replaced the entry while it was copied: the reads checked are no longer the entry's", () => {
      const files = partManifest(from, 'renderer')
      expect(storePart(store, 'renderer', 'key-race', from, files, fromReads)).toBe(true)
      const to = other('store-race')
      const replaced = (): void => writeFileSync(join(store, 'renderer', 'key-race', 'reads.json'), JSON.stringify({ 'aliax-core/src/index.ts': 'another folder' }))
      expect(takePart(store, 'renderer', 'key-race', to.out, to.root, replaced)).toBeNull()
      // Untouched, the same entry is taken.
      expect(storePart(store, 'renderer', 'key-race2', from, files, fromReads)).toBe(true)
      expect(takePart(store, 'renderer', 'key-race2', to.out, to.root)).toEqual({ files, reads: fromReads })
    })

    it('stores no part that read a package installed otherwise than bun.lock names', () => {
      expect(storePart(store, 'main', 'key-off', from, partManifest(from, 'main'), fromReads, ['aliax-core'])).toBe(false)
      expect(existsSync(join(store, 'main', 'key-off'))).toBe(false)
    })

    it('answers null when a stored file is not what was stored: the caller builds', () => {
      const files = partManifest(from, 'main')
      storePart(store, 'main', 'key2', from, files, fromReads)
      writeFileSync(join(store, 'main', 'key2', 'out', 'main', 'index.js'), 'spoiled')
      const to = other('store-spoiled')
      expect(takePart(store, 'main', 'key2', to.out, to.root)).toBeNull()
    })

    it('stores nothing when out/ is not what the caller built', () => {
      const files = { ...partManifest(from, 'preload'), 'preload/index.js': 'another hash' }
      expect(storePart(store, 'preload', 'key3', from, files, fromReads)).toBe(false)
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

describe("the folder's build lock", () => {
  const dir = mkdtempSync(join(tmpdir(), 'build-lock-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('goes to one of two runs, and is taken over from a holder that is dead', () => {
    const lock = join(dir, 'building')
    const start = (): string => 'started-at-1'
    expect(takeLock(lock, () => true, start)).toBeNull()
    expect(readFileSync(lock, 'utf8')).toBe(`${process.pid} started-at-1`)
    // A second run while the first lives: refused, naming the holder.
    expect(takeLock(lock, () => true, start)).toBe(process.pid)
    // The holder died without its unlock.
    expect(takeLock(lock, () => false, start)).toBeNull()
  })

  it('is taken over when its pid now names another process: a crash, a reboot, the pid used again', () => {
    const lock = join(dir, 'reused')
    writeFileSync(lock, '4242 started-before-the-reboot')
    expect(takeLock(lock, () => true, (pid) => (pid === 4242 ? 'started-after-the-reboot' : 'me'))).toBeNull()
    expect(readFileSync(lock, 'utf8')).toBe(`${process.pid} me`)
  })

  it('reads an empty lock as being written for a few seconds, then as left by a run killed before it wrote', () => {
    const lock = join(dir, 'empty')
    writeFileSync(lock, '')
    const made = statSync(lock).mtimeMs
    expect(takeLock(lock, () => true, () => 'me', () => made + 1_000)).toBe(-1)
    expect(takeLock(lock, () => true, () => 'me', () => made + EMPTY_LOCK_MS + 1)).toBeNull()
  })

  it("tells this process's start, the same twice", () => {
    const start = processStart(process.pid)
    expect(start).toBeTruthy()
    expect(processStart(process.pid)).toBe(start)
  })

  it('is made with O_EXCL: of many runs started at once, one takes it', async () => {
    const lock = join(dir, 'together')
    const script = `import { takeLock } from ${JSON.stringify(resolve(__dirname, '../build-changed.ts'))}; console.log(takeLock(${JSON.stringify(lock)}, () => true, () => 'same') === null ? 'took' : 'refused')`
    const { spawn } = await import('node:child_process')
    const runs = await Promise.all(
      Array.from({ length: 6 }, () => new Promise<string>((done) => {
        const child = spawn('bun', ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'] })
        let out = ''
        child.stdout.on('data', (d) => (out += d))
        child.on('close', () => done(out.trim()))
      }))
    )
    expect(runs.filter((r) => r === 'took')).toHaveLength(1)
    expect(runs.filter((r) => r === 'refused')).toHaveLength(5)
  }, 60_000)
})

describe('a package file written while the build read it', () => {
  it('is named, so the part is not kept', () => {
    const root = join(scratch, 'touched')
    const file = bundled(root, 'core')
    const ids = [file, '\0virtual', join(root, 'src/main/index.ts')]
    utimesSync(file, 1000, 1000)
    expect(packagesTouchedSince(ids, 2_000_000)).toEqual([])
    writeFileSync(file, 'edited while the build ran')
    expect(packagesTouchedSince(ids, Date.now() - 60_000)).toEqual([file])
  })
})
