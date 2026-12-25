// A seed of tsc's build info (scripts/lib/tscSeed.ts): it warms another checkout's check, and never passes what that
// checkout's own files fail. The checks here run the real compiler on a small project in two folders.
import { spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { NATIVE, TSC_SEED_ENV, commonDirOf, compilerOf, findSeed, keepCheckoutSeed, leavesSeed, moveBuildInfo, placeOf, plantSeed, pruneSeeds, saveSeed, seedsDirOf, treesBehind, typescriptOf, warmCheckout, type Place } from './tscSeed'

const repo = resolve(__dirname, '../..')
// Real paths throughout. On macOS the temp folder is /var/folders/…, a link to /private/var/…: a tsc started there
// reads the real path as its folder, and a reading made through the link would find every file new. A worktree's
// node_modules is often a link to the main checkout's.
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'tsc-seed-')))
const compiler = compilerOf(join(repo, 'node_modules'))!
const version = compiler.version
const tscBin = realpathSync(join(repo, 'node_modules', compiler.name, 'bin/tsc'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const TREE_A = 'a'.repeat(40)
const TREE_B = 'b'.repeat(40)

/** A small project: `use.ts` reads a type from `shape.ts`, and a package from its own node_modules. */
function project(name: string): { root: string; place: Place } {
  const root = join(scratch, name)
  mkdirSync(join(root, 'src'), { recursive: true })
  mkdirSync(join(root, 'node_modules', 'dep'), { recursive: true })
  // The seed is read only by the TypeScript that wrote it: each project names the repo's own.
  mkdirSync(join(root, 'node_modules', compiler.name), { recursive: true })
  writeFileSync(join(root, 'node_modules', compiler.name, 'package.json'), JSON.stringify({ name: 'typescript', version }))
  writeFileSync(join(root, 'node_modules', 'dep', 'package.json'), JSON.stringify({ name: 'dep', version: '1.0.0', types: 'index.d.ts' }))
  writeFileSync(join(root, 'node_modules', 'dep', 'index.d.ts'), 'export declare const size: number\n')
  writeFileSync(join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, module: 'esnext', moduleResolution: 'bundler', target: 'es2022', skipLibCheck: true, paths: { '@/*': ['./src/*'] } }, include: ['src/**/*'] }))
  writeFileSync(join(root, 'src', 'shape.ts'), 'export interface Shape {\n  sides: number\n}\n')
  writeFileSync(join(root, 'src', 'use.ts'), "import { size } from 'dep'\nimport type { Shape } from './shape'\nexport const square: Shape = { sides: 4 + size }\n")
  writeFileSync(join(root, 'src', 'alone.ts'), 'export const alone = 1\n')
  return { root, place: placeOf(root, join(root, '.git', 'temp-code-tsc')) }
}

/** `tsc --noEmit --incremental` as scripts/typecheck.ts runs it, for the two projects' one tsconfig. */
function check(p: { root: string; place: Place }): { code: number; out: string } {
  mkdirSync(p.place.infoDir, { recursive: true })
  let code = 0
  let out = ''
  for (const name of ['node', 'web']) {
    const run = spawnSync(process.execPath, [tscBin, '--noEmit', '-p', 'tsconfig.json', '--incremental', '--tsBuildInfoFile', join(p.place.infoDir, `${name}.tsbuildinfo`)], { cwd: p.root, encoding: 'utf8' })
    code ||= run.status ?? 1
    out += run.stdout + run.stderr
  }
  return { code, out }
}

/**
 * The files tsc checks again, given the build info the checkout holds, as its own trace names them: none when the
 * build info covers the tree. It runs on a copy beside the build info (the paths in it count from its folder), so the
 * checkout's own is left as it was.
 */
function checkedAgain(p: { root: string; place: Place }): string[] {
  const probe = `${p.place.infoDir}-probe`
  const trace = join(scratch, 'trace')
  for (const dir of [probe, trace]) rmSync(dir, { recursive: true, force: true })
  mkdirSync(probe, { recursive: true })
  const info = join(p.place.infoDir, 'web.tsbuildinfo')
  if (existsSync(info)) cpSync(info, join(probe, 'web.tsbuildinfo'))
  spawnSync(process.execPath, [tscBin, '--noEmit', '-p', 'tsconfig.json', '--incremental', '--tsBuildInfoFile', join(probe, 'web.tsbuildinfo'), '--generateTrace', trace], { cwd: p.root, encoding: 'utf8' })
  const events = JSON.parse(readFileSync(join(trace, 'trace.json'), 'utf8')) as { name: string; args?: { path?: string } }[]
  // By path from the real root: lib files or a link's other name show up whole, never cut to a wrong name.
  const names = events.flatMap((e) => (e.name === 'checkSourceFile' && e.args?.path ? [relative(realpathSync(p.root), e.args.path).split('\\').join('/')] : []))
  return [...new Set(names)].sort()
}

describe('a build info moved to another checkout', () => {
  const main: Place = { root: '/repo', modules: '/repo/node_modules', infoDir: '/repo/.git/temp-code-tsc' }
  const tree: Place = { root: '/repo/.claude/worktrees/x', modules: '/repo/node_modules', infoDir: '/repo/.git/worktrees/x/temp-code-tsc' }
  const own: Place = { root: '/elsewhere/gate', modules: '/elsewhere/gate/node_modules', infoDir: '/repo/.git/worktrees/gate/temp-code-tsc' }
  const info = (fileNames: string[]): string => JSON.stringify({ fileNames, version: '5.9.3', fileInfos: [] })
  const names = (text: string | null): string[] => (JSON.parse(text!) as { fileNames: string[] }).fileNames

  it('names each source in the new checkout and each package in the node_modules that checkout reads', () => {
    const moved = moveBuildInfo(info(['../../node_modules/typescript/lib/lib.es5.d.ts', '../../src/shared/events.ts']), main, tree)
    expect(names(moved)).toEqual(['../../../../node_modules/typescript/lib/lib.es5.d.ts', '../../../../.claude/worktrees/x/src/shared/events.ts'])
  })

  it('comes back to the same names when moved there and back', () => {
    const start = ['../../node_modules/a/index.d.ts', '../../src/main/index.ts', '../../electron.vite.config.ts']
    expect(names(moveBuildInfo(moveBuildInfo(info(start), main, own)!, own, main))).toEqual(start)
  })

  it('moves a linked checkout to one with its own node_modules', () => {
    const moved = moveBuildInfo(info(['../../../../node_modules/a/index.d.ts', '../../../../.claude/worktrees/x/src/a.ts']), tree, own)
    expect(names(moved)).toEqual(['../../../../../elsewhere/gate/node_modules/a/index.d.ts', '../../../../../elsewhere/gate/src/a.ts'])
  })

  it('leaves a file outside both the checkout and its node_modules where it is', () => {
    expect(names(moveBuildInfo(info(['../../../outside/lib.d.ts']), main, tree))).toEqual(['../../../../../outside/lib.d.ts'])
  })

  it('keeps everything but the names', () => {
    const moved = JSON.parse(moveBuildInfo(JSON.stringify({ fileNames: ['../../src/a.ts'], fileInfos: [{ version: 'h' }], options: { strict: true }, version: '5.9.3' }), main, tree)!)
    expect(moved.fileInfos).toEqual([{ version: 'h' }])
    expect(moved.options).toEqual({ strict: true })
    expect(moved.version).toBe('5.9.3')
  })

  it("moves every path the native compiler writes and leaves its own lib files' bare names", () => {
    const from = {
      version: '7.1.2',
      fileNames: ['lib.es5.d.ts', '../../src/a.ts'],
      packageJsons: ['../../node_modules/a/package.json'],
      missingPackageJsons: ['../../src/package.json', '../../node_modules/a/lib/package.json'],
      options: { paths: { '@shared/*': ['./src/shared/*'] }, pathsBasePath: '../..' }
    }
    expect(JSON.parse(moveBuildInfo(JSON.stringify(from), main, tree)!)).toEqual({
      version: '7.1.2',
      fileNames: ['lib.es5.d.ts', '../../../../.claude/worktrees/x/src/a.ts'],
      packageJsons: ['../../../../node_modules/a/package.json'],
      missingPackageJsons: ['../../../../.claude/worktrees/x/src/package.json', '../../../../node_modules/a/lib/package.json'],
      options: { paths: { '@shared/*': ['./src/shared/*'] }, pathsBasePath: '../../../../.claude/worktrees/x' }
    })
  })

  it('answers null for text that is no build info', () => {
    expect(moveBuildInfo('{"fileNames": [', main, tree)).toBeNull()
    expect(moveBuildInfo('{"version":"5.9.3"}', main, tree)).toBeNull()
    expect(moveBuildInfo('null', main, tree)).toBeNull()
  })
})

describe('a seed warms another checkout and passes nothing that checkout fails', () => {
  const common = join(scratch, 'common')
  const first = project('first')

  it('is saved from a green check', () => {
    expect(check(first).code).toBe(0)
    expect(saveSeed({ commonDir: common, tree: TREE_A, place: first.place })).toBe(true)
    expect(readdirSync(join(seedsDirOf(common), TREE_A)).sort()).toEqual(['node.tsbuildinfo', 'seed.json', 'web.tsbuildinfo'])
  })

  it('covers a second checkout of the same files: nothing is checked again', () => {
    const second = project('second')
    const seed = findSeed(common, [TREE_A], typescriptOf(second.place.modules))!
    expect(plantSeed(seed, second.place)).toEqual(['node', 'web'])
    expect(checkedAgain(second)).toEqual([])
    expect(check(second).code).toBe(0)
  })

  it('without a seed every file is checked', () => {
    const cold = project('cold')
    expect(checkedAgain(cold).filter((f) => f.startsWith('src/'))).toEqual(['src/alone.ts', 'src/shape.ts', 'src/use.ts'])
  })

  it('fails the warm check when a type changed in an imported file', () => {
    const changed = project('changed')
    writeFileSync(join(changed.root, 'src', 'shape.ts'), 'export interface Shape {\n  sides: string\n}\n')
    plantSeed(findSeed(common, [TREE_A], version)!, changed.place)
    // use.ts is as it was when the seed passed it; the file it reads is not.
    expect(checkedAgain(changed)).toEqual(['src/shape.ts', 'src/use.ts'])
    const run = check(changed)
    expect(run.code).not.toBe(0)
    expect(run.out).toMatch(/src\/use\.ts\(3,\d+\): error TS2322/)
  })

  it('fails the warm check when a package in node_modules changed its types', () => {
    const changed = project('changed-dep')
    writeFileSync(join(changed.root, 'node_modules', 'dep', 'index.d.ts'), 'export declare const size: string\n')
    plantSeed(findSeed(common, [TREE_A], version)!, changed.place)
    const run = check(changed)
    expect(run.code).not.toBe(0)
    expect(run.out).toMatch(/src\/use\.ts\(3,\d+\): error TS2322/)
  })

  it('fails the warm check when a file the seed never saw has an error', () => {
    const added = project('added')
    writeFileSync(join(added.root, 'src', 'new.ts'), "export const wrong: number = 'text'\n")
    plantSeed(findSeed(common, [TREE_A], version)!, added.place)
    expect(checkedAgain(added)).toEqual(['src/new.ts'])
    expect(check(added).code).not.toBe(0)
  })

  it('keeps failing on the next run: the failure is not forgotten once written', () => {
    const changed = project('changed-twice')
    writeFileSync(join(changed.root, 'src', 'shape.ts'), 'export interface Shape {\n  sides: string\n}\n')
    plantSeed(findSeed(common, [TREE_A], version)!, changed.place)
    expect(check(changed).code).not.toBe(0)
    expect(check(changed).code).not.toBe(0)
  })

  it('leaves a checkout that has its own build info alone', () => {
    const own = project('own')
    expect(check(own).code).toBe(0)
    const before = readFileSync(join(own.place.infoDir, 'web.tsbuildinfo'), 'utf8')
    expect(plantSeed(findSeed(common, [TREE_A], version)!, own.place)).toEqual([])
    expect(readFileSync(join(own.place.infoDir, 'web.tsbuildinfo'), 'utf8')).toBe(before)
  })

  it('runs cold on a seed cut short, and still judges the files', () => {
    const broken = join(scratch, 'broken-common')
    cpSync(seedsDirOf(common), seedsDirOf(broken), { recursive: true })
    const dir = join(seedsDirOf(broken), TREE_A)
    writeFileSync(join(dir, 'web.tsbuildinfo'), readFileSync(join(dir, 'web.tsbuildinfo'), 'utf8').slice(0, 200))
    const target = project('cut')
    writeFileSync(join(target.root, 'src', 'shape.ts'), 'export interface Shape {\n  sides: string\n}\n')
    expect(plantSeed(findSeed(broken, [TREE_A], version)!, target.place)).toEqual(['node'])
    expect(existsSync(join(target.place.infoDir, 'web.tsbuildinfo'))).toBe(false)
    expect(check(target).code).not.toBe(0)
  })
})

describe('the store of seeds', () => {
  const common = join(scratch, 'store-common')
  const from = project('store-from')

  it('finds the nearest commit behind HEAD that has a seed, and says how far back', () => {
    check(from)
    saveSeed({ commonDir: common, tree: TREE_B, place: from.place, now: 1_000_000 })
    expect(findSeed(common, ['c'.repeat(40), 'd'.repeat(40), TREE_B], version)?.back).toBe(2)
    expect(findSeed(common, [TREE_B], version)?.back).toBe(0)
    expect(findSeed(common, ['c'.repeat(40)], version)).toBeNull()
  })

  it("passes over another TypeScript's seed", () => {
    expect(findSeed(common, [TREE_B], '0.0.1')).toBeNull()
    expect(findSeed(common, [TREE_B], null)).toBeNull()
  })

  it("never reads another compiler's seed, whose stamp names its own version", () => {
    const old = join(scratch, 'old-common')
    cpSync(seedsDirOf(common), seedsDirOf(old), { recursive: true })
    const stamp = join(seedsDirOf(old), TREE_B, 'seed.json')
    writeFileSync(stamp, JSON.stringify({ ...JSON.parse(readFileSync(stamp, 'utf8')), typescript: '5.8.0' }))
    expect(findSeed(old, [TREE_B], typescriptOf(from.place.modules))).toBeNull()
  })

  it('checks with the native compiler where it is installed, with 5.x where it is not yet, and with nothing else', () => {
    const modules = join(scratch, 'which')
    const install = (name: string, version: string): void => {
      mkdirSync(join(modules, name), { recursive: true })
      writeFileSync(join(modules, name, 'package.json'), JSON.stringify({ name: 'typescript', version }))
    }
    expect(compilerOf(modules)).toBeNull()
    expect(typescriptOf(modules)).toBeNull()
    install('typescript', '5.9.3')
    expect(compilerOf(modules)).toEqual({ name: 'typescript', version: '5.9.3' })
    install(NATIVE, '7.1.2')
    expect(compilerOf(modules)).toEqual({ name: NATIVE, version: '7.1.2' })
    expect(typescriptOf(modules)).toBe('7.1.2')
  })

  it("reads nothing from a checkout's own build info that another compiler wrote", () => {
    const p = project('own-old')
    expect(check(p).code).toBe(0)
    const file = join(p.place.infoDir, 'web.tsbuildinfo')
    expect(checkedAgain(p)).toEqual([])
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), version: '5.8.0' }))
    expect(checkedAgain(p).filter((f) => f.startsWith('src/'))).toEqual(['src/alone.ts', 'src/shape.ts', 'src/use.ts'])
  })

  it('refuses a name that is no tree, and a checkout with no build info', () => {
    expect(saveSeed({ commonDir: common, tree: '../../etc', place: from.place })).toBe(false)
    const none = project('store-none')
    expect(saveSeed({ commonDir: common, tree: 'e'.repeat(40), place: none.place })).toBe(false)
    expect(readdirSync(seedsDirOf(common))).toEqual([TREE_B])
  })

  it('keeps the newest seeds and drops the rest', () => {
    const store = seedsDirOf(join(scratch, 'prune-common'))
    for (let i = 0; i < 5; i++) {
      const dir = join(store, String(i).repeat(40))
      mkdirSync(dir, { recursive: true })
      utimesSync(dir, 1000 + i, 1000 + i)
    }
    const dead = join(store, '.tmp-1-1')
    mkdirSync(dead)
    utimesSync(dead, 1, 1)
    pruneSeeds(store, 2)
    expect(readdirSync(store).sort()).toEqual(['3'.repeat(40), '4'.repeat(40)])
  })

  it('marks a seed saved again as fresh instead of writing it twice', () => {
    const dir = join(seedsDirOf(common), TREE_B)
    const before = readFileSync(join(dir, 'seed.json'), 'utf8')
    expect(saveSeed({ commonDir: common, tree: TREE_B, place: from.place, now: 2_000_000 })).toBe(true)
    expect(readFileSync(join(dir, 'seed.json'), 'utf8')).toBe(before)
  })
})

describe('seeds across the worktrees of one repo', () => {
  const git = (cwd: string, ...args: string[]): string =>
    spawnSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).stdout.trim()
  const infoOf = (root: string): string => join(git(root, 'rev-parse', '--absolute-git-dir'), 'temp-code-tsc')
  const at = (root: string): { root: string; place: Place } => ({ root, place: placeOf(root, infoOf(root)) })
  /** A worktree of `repo` with the main checkout's node_modules linked in, as a thread's folder has. */
  const worktree = (repo: string, name: string, flags: string[], commit?: string): string => {
    const dir = join(scratch, name)
    git(repo, 'worktree', 'add', '-q', ...flags, dir, ...(commit ? [commit] : []))
    symlinkSync(join(repo, 'node_modules'), join(dir, 'node_modules'))
    return dir
  }
  const repo = project('repo').root
  writeFileSync(join(repo, '.gitignore'), 'node_modules\n')
  git(repo, 'init', '-q', '-b', 'master')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'first')

  it('leaves no seed from a tree with an edit or an untracked file in it', () => {
    expect(leavesSeed(repo, {})).toBe(true)
    writeFileSync(join(repo, 'src', 'extra.ts'), 'export const extra = 1\n')
    expect(leavesSeed(repo, {})).toBe(false)
    rmSync(join(repo, 'src', 'extra.ts'))
    writeFileSync(join(repo, 'src', 'alone.ts'), 'export const alone = 2\n')
    expect(leavesSeed(repo, {})).toBe(false)
    git(repo, 'checkout', '--', 'src/alone.ts')
    expect(leavesSeed(repo, {})).toBe(true)
  })

  it('keeps the seed of a green check on the project branch under the common git dir, by HEAD\'s tree', () => {
    expect(check(at(repo)).code).toBe(0)
    expect(keepCheckoutSeed(repo, infoOf(repo))).toBe(true)
    expect(readdirSync(seedsDirOf(commonDirOf(repo)!))).toEqual([git(repo, 'rev-parse', 'HEAD^{tree}')])
  })

  it('warms a new worktree of the same commit, whose check then reads nothing again', () => {
    const fresh = worktree(repo, 'wt-fresh', ['-b', 'thread-one'])
    expect(warmCheckout(fresh, infoOf(fresh))).toEqual({ planted: ['node', 'web'], back: 0, tree: git(repo, 'rev-parse', 'HEAD^{tree}') })
    expect(checkedAgain(at(fresh))).toEqual([])
    // Its own build info now: a second warm is none.
    expect(warmCheckout(fresh, infoOf(fresh))).toBeNull()
  })

  it("leaves no seed from a thread's branch once it has a commit of its own, nor from a thread's detached tree of it; the landing's checkout leaves one", () => {
    const quiet = {}
    const thread = worktree(repo, 'wt-thread', ['-b', 'thread-two'])
    // A new worktree with no commit yet is still on the project branch's commit.
    expect(leavesSeed(thread, quiet)).toBe(true)
    writeFileSync(join(thread, 'src', 'alone.ts'), 'export const alone = 3\n')
    git(thread, 'commit', '-q', '-am', 'second')
    expect(leavesSeed(thread, quiet)).toBe(false)
    expect(keepCheckoutSeed(thread, infoOf(thread), quiet)).toBe(false)
    const detached = worktree(repo, 'wt-landing', ['--detach'], 'thread-two')
    // A thread's own detached tree of a commit not on the project branch.
    expect(leavesSeed(detached, quiet)).toBe(false)
    // The app's own checkout of the commit a landing is about to merge: its step says so (gateRun.ts gateEnv).
    expect(leavesSeed(detached, { [TSC_SEED_ENV]: '1' })).toBe(true)
    // The word holds only for a detached checkout: a thread's branch is not made a seed by it.
    expect(leavesSeed(thread, { [TSC_SEED_ENV]: '1' })).toBe(false)
    // A detached tree of a commit already on the project branch leaves one with no word.
    const onMaster = worktree(repo, 'wt-on-master', ['--detach'], 'master')
    expect(leavesSeed(onMaster, quiet)).toBe(true)
  })

  it('warms a worktree from the nearest commit behind it, and its check reads what changed since', () => {
    const ahead = worktree(repo, 'wt-ahead', ['--detach'], 'thread-two')
    expect(treesBehind(ahead)).toEqual([git(ahead, 'rev-parse', 'HEAD^{tree}'), git(repo, 'rev-parse', 'HEAD^{tree}')])
    expect(warmCheckout(ahead, infoOf(ahead))).toMatchObject({ back: 1 })
    expect(checkedAgain(at(ahead))).toEqual(['src/alone.ts'])
  })

  it('fails in a seeded worktree whose commit broke a type an untouched file reads', () => {
    const broken = worktree(repo, 'wt-broken', ['-b', 'thread-three'])
    writeFileSync(join(broken, 'src', 'shape.ts'), 'export interface Shape {\n  sides: string\n}\n')
    git(broken, 'commit', '-q', '-am', 'break the shape')
    expect(warmCheckout(broken, infoOf(broken))).toMatchObject({ back: 1 })
    const run = check(at(broken))
    expect(run.code).not.toBe(0)
    expect(run.out).toMatch(/src\/use\.ts\(3,\d+\): error TS2322/)
  })

  it('has nothing for a repo with no seed, and answers no trees outside git', () => {
    expect(treesBehind(scratch)).toEqual([])
    expect(warmCheckout(join(scratch, 'cold'), join(scratch, 'cold', '.info'))).toBeNull()
  })
})

describe('one store, many checkouts at once', () => {
  it('loses nothing and hands out no half-written seed when four checkouts check, plant and save together', async () => {
    const common = join(scratch, 'together-common')
    const first = project('together-first')
    expect(check(first).code).toBe(0)
    expect(saveSeed({ commonDir: common, tree: TREE_A, place: first.place })).toBe(true)
    const lib = resolve(__dirname, 'tscSeed.ts')
    const tsc = tscBin
    // Each child plants the seed, runs both checks, and saves its build info as two seeds: one shared by all, one its own.
    const child = (name: string, tree: string): Promise<{ code: number | null; out: string }> => {
      const p = project(name)
      const script = `
        import { findSeed, plantSeed, saveSeed, placeOf } from ${JSON.stringify(lib)}
        import { spawnSync } from 'node:child_process'
        import { join } from 'node:path'
        const place = placeOf(${JSON.stringify(p.root)}, ${JSON.stringify(p.place.infoDir)})
        for (let round = 0; round < 3; round++) {
          const seed = findSeed(${JSON.stringify(common)}, [${JSON.stringify(TREE_A)}], ${JSON.stringify(version)})
          if (!seed) throw new Error('no seed')
          plantSeed(seed, place)
          for (const name of ['node', 'web']) {
            const run = spawnSync(process.execPath, [${JSON.stringify(tsc)}, '--noEmit', '-p', 'tsconfig.json', '--incremental', '--tsBuildInfoFile', join(place.infoDir, name + '.tsbuildinfo')], { cwd: ${JSON.stringify(p.root)}, encoding: 'utf8' })
            if (run.status !== 0) throw new Error(run.stdout + run.stderr)
          }
          if (!saveSeed({ commonDir: ${JSON.stringify(common)}, tree: ${JSON.stringify(TREE_A)}, place })) throw new Error('shared save refused')
          saveSeed({ commonDir: ${JSON.stringify(common)}, tree: ${JSON.stringify(tree)}, place, now: Date.now() + round })
        }
      `
      return new Promise((done) => {
        const run = spawn(process.execPath, ['--no-warnings', '--experimental-strip-types', '--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] })
        let out = ''
        run.stdout.on('data', (d) => (out += d))
        run.stderr.on('data', (d) => (out += d))
        run.on('close', (code) => done({ code, out }))
      })
    }
    const runs = await Promise.all(['c', 'd', 'e', 'f'].map((letter) => child(`together-${letter}`, letter.repeat(40))))
    for (const run of runs) expect(run.out.trim()).toBe('')
    for (const run of runs) expect(run.code).toBe(0)
    // Every seed in the store is whole: a stamp, and two build infos tsc can read.
    const store = seedsDirOf(common)
    const seeds = readdirSync(store)
    expect(seeds.filter((name) => name.startsWith('.tmp-'))).toEqual([])
    expect(seeds.sort()).toEqual([TREE_A, ...['c', 'd', 'e', 'f'].map((l) => l.repeat(40))].sort())
    for (const seed of seeds) {
      for (const file of ['node.tsbuildinfo', 'web.tsbuildinfo', 'seed.json']) expect(() => JSON.parse(readFileSync(join(store, seed, file), 'utf8'))).not.toThrow()
    }
    // And a new checkout warmed from it still fails what is wrong.
    const after = project('together-after')
    writeFileSync(join(after.root, 'src', 'shape.ts'), 'export interface Shape {\n  sides: string\n}\n')
    plantSeed(findSeed(common, [TREE_A], version)!, after.place)
    expect(check(after).code).not.toBe(0)
  }, 120_000)
})
