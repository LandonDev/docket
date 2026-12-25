// The React Compiler's work kept between builds (scripts/lib/compilerCache.ts): what makes a new key, what is read
// back, and that a build with the cache writes what one without it does.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import react from '@vitejs/plugin-react'
import { build, type Plugin, type PluginOption } from 'vite'
import { afterAll, describe, expect, it } from 'vitest'
import { COMPILER_CACHE_ENV, compilerCacheDir, entryKey, keptCompiler, pruneCache, readEntry, toolsKey, writeEntry } from './compilerCache'

// Vite names a module by its real path, and a Mac's temp folder is a link.
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'compiler-cache-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const put = (file: string, text: string): string => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}
const entries = (dir: string): string[] => readdirSync(dir).flatMap((shard) => readdirSync(join(dir, shard)).map((name) => join(dir, shard, name)))

const BABEL = { plugins: [['babel-plugin-react-compiler', { target: '19', compilationMode: 'infer', panicThreshold: 'none' }]] }

/** Builds a two-file app at `root` through the real plugins; what it wrote, and how many files Babel ran for. */
async function app(root: string, dir: string | null, opts: { babel?: { plugins: unknown[] }; mode?: string } = {}): Promise<{ code: string; ran: number }> {
  const babel = opts.babel ?? BABEL
  const plugins = react({ babel: babel as never }) as PluginOption[]
  const step = plugins.flat().find((p) => (p as Plugin)?.name === 'vite:react-babel') as { transform: { handler: (...args: unknown[]) => unknown } }
  const real = step.transform.handler
  let ran = 0
  step.transform.handler = function (this: unknown, ...args: unknown[]) {
    ran++
    return real.apply(this, args)
  }
  const result = await build({
    configFile: false,
    root,
    mode: opts.mode,
    logLevel: 'error',
    plugins: keptCompiler(plugins, babel, root, dir),
    build: { write: false, minify: false, sourcemap: true, rollupOptions: { input: join(root, 'src/main.tsx'), external: /^react/, preserveEntrySignatures: 'strict' } }
  })
  const [chunk] = (result as { output: { type: string; code: string; map: { toString(): string } }[] }).output.filter((o) => o.type === 'chunk')
  return { code: `${chunk.code}\n${chunk.map.toString()}`, ran }
}
const source = (label: string): string => `import { useState } from 'react'\nexport function Row(props: { items: string[] }) {\n  const [n, setN] = useState(0)\n  const all = props.items.map((i) => i + n)\n  return <button onClick={() => setN(n + 1)} title="${label}">{all.join('…')}</button>\n}\n`
const tree = (name: string): string => {
  const root = join(scratch, name)
  put(join(root, 'package.json'), '{"name":"x"}')
  put(join(root, 'src/main.tsx'), `import { Row } from './Row'\nexport const App = () => <Row items={['a']} />\n`)
  put(join(root, 'src/Row.tsx'), source('one'))
  // The tools are found from the tree's own node_modules, as in the repo.
  for (const tool of ['@vitejs/plugin-react', '@babel/core', 'babel-plugin-react-compiler']) {
    put(join(root, 'node_modules', tool, 'package.json'), JSON.stringify({ name: tool, version: '1.0.0', main: 'index.js' }))
    put(join(root, 'node_modules', tool, 'index.js'), `// ${tool}`)
  }
  return root
}

describe('a build with the cache', () => {
  it('writes what a build without it does, source map and all, and runs Babel for no file it has seen', async () => {
    const root = tree('same')
    const dir = join(scratch, 'same-cache')
    const plain = await app(root, null)
    expect(plain.code).toContain('compiler-runtime')
    const cold = await app(root, dir)
    const warm = await app(root, dir)
    expect(cold).toEqual({ code: plain.code, ran: 2 })
    expect(warm).toEqual({ code: plain.code, ran: 0 })
  })

  it('runs Babel for the one file that changed', async () => {
    const root = tree('one')
    const dir = join(scratch, 'one-cache')
    await app(root, dir)
    put(join(root, 'src/Row.tsx'), source('two'))
    const next = await app(root, dir)
    expect(next.ran).toBe(1)
    expect(next.code).toBe((await app(root, null)).code)
    expect(next.code).toContain('two')
  })

  it('serves another folder of the same tree: a release and a deploy build a fresh clone', async () => {
    const dir = join(scratch, 'clone-cache')
    await app(tree('clone-a'), dir)
    const b = tree('clone-b')
    const second = await app(b, dir)
    expect(second.ran).toBe(0)
    expect(second.code).toBe((await app(b, null)).code)
  })

  it("runs Babel again when the compiler's version, its bytes, its options or the mode change", async () => {
    const root = tree('tools')
    const dir = join(scratch, 'tools-cache')
    await app(root, dir)
    expect((await app(root, dir)).ran).toBe(0)
    expect((await app(root, dir, { mode: 'staging' })).ran).toBe(2)
    expect((await app(root, dir, { babel: { plugins: [['babel-plugin-react-compiler', { target: '19', compilationMode: 'annotation', panicThreshold: 'none' }]] } })).ran).toBe(2)
    put(join(root, 'node_modules/babel-plugin-react-compiler/index.js'), '// patched in place')
    expect((await app(root, dir)).ran).toBe(2)
    put(join(root, 'node_modules/babel-plugin-react-compiler/package.json'), JSON.stringify({ name: 'babel-plugin-react-compiler', version: '1.0.1', main: 'index.js' }))
    expect((await app(root, dir)).ran).toBe(2)
  })

  it('runs Babel when an entry was cut short or changed, and puts a whole one back', async () => {
    const root = tree('cut')
    const dir = join(scratch, 'cut-cache')
    const { code } = await app(root, dir)
    const [first, second] = entries(dir)
    writeFileSync(first, readFileSync(first, 'utf8').slice(0, 200))
    writeFileSync(second, readFileSync(second, 'utf8').replace('"code":"', '"code":"alert(1);'))
    expect(await app(root, dir)).toEqual({ code, ran: 2 })
    expect(await app(root, dir)).toEqual({ code, ran: 0 })
  })

  it('builds as before when the folder cannot be written', async () => {
    const root = tree('no-folder')
    const file = put(join(scratch, 'a-file'), 'not a folder')
    expect((await app(root, join(file, 'cache'))).ran).toBe(2)
  })

  it('builds as before when a tool it must name is not found', async () => {
    const root = tree('no-tool')
    rmSync(join(root, 'node_modules/@babel/core'), { recursive: true })
    put(join(root, 'node_modules/@vitejs/plugin-react/package.json'), JSON.stringify({ name: '@vitejs/plugin-react', version: '1.0.0', main: 'index.js', dependencies: { 'no-such-package-here': '1' } }))
    const dir = join(scratch, 'no-tool-cache')
    await app(root, dir)
    expect((await app(root, dir)).ran).toBe(2)
  })
})

describe('the key of the tools', () => {
  it('moves with the version of a package they load, nested ones too', () => {
    const root = tree('deps')
    const plugin = join(root, 'node_modules/babel-plugin-react-compiler')
    put(join(plugin, 'package.json'), JSON.stringify({ name: 'babel-plugin-react-compiler', version: '1.0.0', main: 'index.js', dependencies: { types: '^1' }, optionalDependencies: { gone: '1' } }))
    const nested = (version: string): string => put(join(plugin, 'node_modules/types/package.json'), JSON.stringify({ name: 'types', version }))
    nested('1.0.0')
    const before = toolsKey(root)
    expect(toolsKey(root)).toBe(before)
    nested('1.0.1')
    expect(toolsKey(root)).not.toBe(before)
  })

  it("finds this repo's own, whose step the cache wraps", () => {
    expect(toolsKey(process.cwd())).toMatch(/^[0-9a-f]{64}$/)
    // A plugin-react that renames its step would leave the cache idle: this says so at the upgrade.
    const plugins = react({ babel: BABEL as never }) as PluginOption[]
    expect(keptCompiler(plugins, BABEL, process.cwd(), join(scratch, 'x')).length).toBe(plugins.length + 1)
  })
})

describe('where it is', () => {
  it('follows XDG_CACHE_HOME; a path moves it and 0 turns it off', () => {
    expect(compilerCacheDir({ XDG_CACHE_HOME: '/c' }, 'linux', '/home/x')).toBe('/c/docket-react-compiler')
    expect(compilerCacheDir({ [COMPILER_CACHE_ENV]: '/elsewhere' }, 'linux', '/home/x')).toBe('/elsewhere')
    expect(compilerCacheDir({ [COMPILER_CACHE_ENV]: '0' }, 'linux', '/home/x')).toBeNull()
  })
  it('leaves the plugins as they were when it is off', () => {
    const plugins = react({ babel: BABEL as never }) as PluginOption[]
    expect(keptCompiler(plugins, BABEL, process.cwd(), null)).toBe(plugins)
  })
})

describe('the bound', () => {
  const day = 24 * 3_600_000
  const now = Date.now()
  /** Entries aged 0, 1, 2 … days, and their keys. */
  const filled = (name: string, n: number): { dir: string; keys: string[] } => {
    const dir = join(scratch, name)
    const keys = Array.from({ length: n }, (_, i) => entryKey('s', `f${i}`, 'x'))
    keys.forEach((key, i) => {
      writeEntry(dir, key, { code: 'x'.repeat(1000), map: null })
      const at = (now - i * day) / 1000
      utimesSync(join(dir, key.slice(0, 2), key.slice(2)), at, at)
    })
    return { dir, keys }
  }

  it('drops what no build has read for its age, then the longest unread past its size', () => {
    const { dir, keys } = filled('bound', 6)
    expect(pruneCache(dir, 1e9, 3.5 * day, now)).toBe(2)
    expect(keys.map((k) => !!readEntry(dir, k, now))).toEqual([true, true, true, true, false, false])
  })

  it('keeps the newest that fit', () => {
    const { dir, keys } = filled('size', 5)
    const each = statSync(entries(dir)[0]).size
    expect(pruneCache(dir, each * 2.5, 100 * day, now)).toBe(3)
    expect(keys.map((k) => !!readEntry(dir, k, now))).toEqual([true, true, false, false, false])
  })

  it('counts a read as use, and removes what a dead writer left after an hour', () => {
    const { dir, keys } = filled('used', 6)
    expect(readEntry(dir, keys[5], now)).not.toBeNull()
    const left = put(join(dir, 'ab', 'cd.1.0.tmp'), 'half')
    pruneCache(dir, 1e9, 4.5 * day, now)
    expect(readEntry(dir, keys[5], now)).not.toBeNull()
    expect(statSync(left).isFile()).toBe(true)
    pruneCache(dir, 1e9, 4.5 * day, now + 2 * 3_600_000)
    expect(() => statSync(left)).toThrow()
  })
})
