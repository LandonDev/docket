// What the React Compiler said of each file, kept between runs (scripts/lib/compilerOutcomes.ts). The runs here are the
// real tally with the real compiler, on a small repo of its own.
import { execFile, execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { compilerStamp, openOutcomes, outcomesPathOf, type Outcome } from './compilerOutcomes'

const repo = resolve(__dirname, '../..')
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'compiler-outcomes-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const TALLY = 'scripts/react-compiler-tally.ts'
const FINE = 'export function Fine({ name }: { name: string }) {\n  return <p>{name}</p>\n}\n'
const REFUSED = 'export function Bad(props: { n: number }) {\n  props.n = 1\n  return <p>{props.n}</p>\n}\n'
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' }).trim()

/** A repo with the tally in it, two components the compiler takes, and a ratchet at none refused. */
function project(name: string): string {
  const root = join(scratch, name)
  mkdirSync(join(root, 'scripts/lib'), { recursive: true })
  mkdirSync(join(root, 'src/renderer/src'), { recursive: true })
  mkdirSync(join(root, 'node_modules'))
  for (const file of [TALLY, 'scripts/lib/compilerOutcomes.ts', 'scripts/lib/tscSeed.ts']) cpSync(join(repo, file), join(root, file))
  for (const dep of ['@babel', 'babel-plugin-react-compiler']) symlinkSync(realpathSync(join(repo, 'node_modules', dep)), join(root, 'node_modules', dep))
  writeFileSync(join(root, 'scripts/react-compiler-ratchet.json'), '{"work":0,"renderer":0}')
  writeFileSync(join(root, '.gitignore'), 'node_modules\nscripts/.out/\n')
  writeFileSync(join(root, 'src/renderer/src/a.tsx'), FINE)
  writeFileSync(join(root, 'src/renderer/src/b.tsx'), FINE)
  git(root, 'init', '-q')
  return root
}

/** The check as compilerRatchet.test.ts runs it: how it ended, how many files it compiled, and its report. */
async function check(root: string): Promise<{ code: number; compiled: number; out: string; report: string }> {
  const { code, out } = await new Promise<{ code: number; out: string }>((done) => {
    execFile('bun', [TALLY, '--only', 'renderer', '--check'], { cwd: root, encoding: 'utf8', timeout: 50_000, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' } }, (err, stdout, stderr) =>
      done({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: stdout + stderr })
    )
  })
  return { code, compiled: Number(/compiled now (\d+) of/.exec(out)?.[1] ?? NaN), out, report: readFileSync(join(root, 'scripts/.out/react-compiler/tally.md'), 'utf8') }
}

describe('the check on a store already filled', () => {
  it('compiles only the files that changed, reports the same, and fails a new refusal', async () => {
    const root = project('warm')
    const cold = await check(root)
    expect([cold.code, cold.compiled], cold.out).toEqual([0, 2])
    const warm = await check(root)
    expect([warm.code, warm.compiled], warm.out).toEqual([0, 0])
    expect(warm.report).toBe(cold.report)

    writeFileSync(join(root, 'src/renderer/src/b.tsx'), REFUSED)
    const refused = await check(root)
    expect([refused.code, refused.compiled], refused.out).toEqual([1, 1])
    // The refusal is kept too: a second run compiles nothing and still fails, and an empty store says the same.
    const again = await check(root)
    expect([again.code, again.compiled], again.out).toEqual([1, 0])
    unlinkSync(outcomesPathOf(join(root, '.git')))
    const emptied = await check(root)
    expect([emptied.code, emptied.compiled], emptied.out).toEqual([1, 2])
    expect(again.report).toBe(emptied.report)
  }, 60_000)

  it('serves every worktree, and none of its answers outlive the compiler or the tally that gave them', async () => {
    const root = project('shared')
    expect((await check(root)).compiled).toBe(2)
    git(root, 'add', '.')
    git(root, 'commit', '-qm', 'first')
    const tree = join(scratch, 'shared-tree')
    git(root, 'worktree', 'add', '-q', tree)
    symlinkSync(join(root, 'node_modules'), join(tree, 'node_modules'))
    expect((await check(tree)).compiled).toBe(0)

    const plugin = join(root, 'node_modules/babel-plugin-react-compiler')
    const real = realpathSync(plugin)
    unlinkSync(plugin)
    cpSync(real, plugin, { recursive: true })
    const pkg = join(plugin, 'package.json')
    unlinkSync(pkg)
    writeFileSync(pkg, JSON.stringify({ ...JSON.parse(readFileSync(join(real, 'package.json'), 'utf8')), version: '99.0.0' }))
    expect((await check(root)).compiled).toBe(2)
    expect((await check(root)).compiled).toBe(0)

    writeFileSync(join(root, TALLY), readFileSync(join(root, TALLY), 'utf8').replace("compilationMode: 'infer', panic", "compilationMode: 'all', panic"))
    expect((await check(root)).compiled).toBe(2)
  }, 60_000)

  it('compiles every file, and answers right, when the store is broken or cannot be written', async () => {
    const root = project('broken')
    writeFileSync(join(root, 'src/renderer/src/b.tsx'), REFUSED)
    const store = outcomesPathOf(join(root, '.git'))
    writeFileSync(store, '{"half":')
    const broken = await check(root)
    expect([broken.code, broken.compiled], broken.out).toEqual([1, 2])
    // A folder in the store's place can be neither read nor renamed over.
    rmSync(store)
    mkdirSync(join(store, 'in-the-way'), { recursive: true })
    for (let run = 0; run < 2; run++) {
      const unwritable = await check(root)
      expect([unwritable.code, unwritable.compiled], unwritable.out).toEqual([1, 2])
    }
    expect(readdirSync(join(root, '.git')).filter((name) => name.endsWith('.tmp'))).toEqual([])
  }, 60_000)
})

describe('the store', () => {
  const outcome = (name: string): Outcome => ({ ok: [[name, 1]], skipped: [], failed: [['Bad', 2, 'Refs', 'why']], other: [] })
  const DAY = 86_400_000

  it('answers for the same path, text and stamp, and for no other', () => {
    const path = join(scratch, 'key', 'store.json')
    const store = openOutcomes(path, 's')
    store.put('a.tsx', 'text', outcome('A'))
    store.save()
    expect(openOutcomes(path, 's').get('a.tsx', 'text')).toEqual(outcome('A'))
    expect(openOutcomes(path, 's').get('a.tsx', 'text ')).toBeNull()
    expect(openOutcomes(path, 's').get('b.tsx', 'text')).toBeNull()
    expect(openOutcomes(path, 's').get('a.tsxt', 'ext')).toBeNull()
    expect(openOutcomes(path, 't').get('a.tsx', 'text')).toBeNull()
  })

  it('passes over an entry of another shape', () => {
    const path = join(scratch, 'shape.json')
    const store = openOutcomes(path, 's')
    store.put('a.tsx', 'a', outcome('A'))
    store.put('b.tsx', 'b', outcome('B'))
    store.save()
    const kept = JSON.parse(readFileSync(path, 'utf8')) as Record<string, [number, Partial<Outcome>]>
    const [first] = Object.values(kept)
    delete first[1].failed
    writeFileSync(path, JSON.stringify(kept))
    const read = openOutcomes(path, 's')
    expect([read.get('a.tsx', 'a'), read.get('b.tsx', 'b')].filter(Boolean)).toHaveLength(1)
    writeFileSync(path, 'null')
    expect(openOutcomes(path, 's').get('b.tsx', 'b')).toBeNull()
  })

  it('keeps the entries used last, and what another checkout wrote meanwhile', () => {
    const path = join(scratch, 'bound.json')
    const at = (day: number) => openOutcomes(path, 's', { now: day * DAY, kept: 2 })
    const one = at(1)
    const two = at(1)
    one.put('a.tsx', '', outcome('A'))
    one.save()
    two.put('b.tsx', '', outcome('B'))
    two.save()
    const later = at(2)
    expect(later.get('a.tsx', '')).toEqual(outcome('A'))
    later.put('c.tsx', '', outcome('C'))
    later.save()
    const last = at(2)
    expect(['a.tsx', 'b.tsx', 'c.tsx'].map((file) => !!last.get(file, ''))).toEqual([true, false, true])
  })

  it('writes nothing when it learned nothing', () => {
    const path = join(scratch, 'still.json')
    openOutcomes(path, 's').save()
    expect(existsSync(path)).toBe(false)
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('leaves a folder it may not write as it is', () => {
    const dir = join(scratch, 'locked')
    mkdirSync(dir)
    chmodSync(dir, 0o500)
    const store = openOutcomes(join(dir, 'store.json'), 's')
    store.put('a.tsx', '', outcome('A'))
    expect(() => store.save()).not.toThrow()
    chmodSync(dir, 0o700)
    expect(readdirSync(dir)).toEqual([])
  })

  it('keeps nothing outside git, or when the compiler cannot be read', () => {
    expect(compilerStamp(join(repo, TALLY))).toMatch(/^[0-9a-f]{64}$/)
    expect(compilerStamp(join(scratch, 'none', 'tally.ts'))).toBeNull()
    const store = openOutcomes(null, 's')
    store.put('a.tsx', '', outcome('A'))
    store.save()
    expect(store.get('a.tsx', '')).toBeNull()
  })
})
