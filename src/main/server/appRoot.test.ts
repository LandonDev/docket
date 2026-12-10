import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { appRoot, bundleFile, outFile, unpacked } from './appRoot'

/**
 * The app's root from wherever the bundle put the code: out/main/index.js or a
 * lazy chunk, out/main/chunks/*.js. A lookup counted up from `__dirname` found
 * out/ from a chunk, and the box's Windows VM said its build had no
 * tc-computer.exe while resources/native held one (1.0.356).
 */

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
/** A build's folder as the box's deploy lays it out: package.json, out/main/chunks, resources/native/tc-computer.exe. */
function build(): string {
  const root = mkdtempSync(join(tmpdir(), 'tc-approot-'))
  dirs.push(root)
  writeFileSync(join(root, 'package.json'), '{"name":"temp-code"}')
  mkdirSync(join(root, 'out', 'main', 'chunks'), { recursive: true })
  mkdirSync(join(root, 'resources', 'native'), { recursive: true })
  writeFileSync(join(root, 'resources', 'native', 'tc-computer.exe'), 'MZ')
  return root
}

describe('appRoot', () => {
  it('is the folder holding package.json, from out/main and from a chunk under it alike', () => {
    const root = build()
    expect(appRoot(join(root, 'out', 'main'))).toBe(root)
    expect(appRoot(join(root, 'out', 'main', 'chunks'))).toBe(root)
  })

  it('falls back to two up from where it started when nothing above holds a package.json', () => {
    expect(appRoot('/a/b/c', () => false)).toBe(resolve('/a/b/c', '..', '..'))
  })

  it('finds the VM service and the computer service from code bundled into a chunk, by its real __dirname', () => {
    const root = build()
    const chunk = join(root, 'out', 'main', 'chunks', 'vm-test.js')
    // the lookups bundled as the app's main build bundles them: CommonJS, node's own modules external
    const entry = join(root, 'entry.ts')
    writeFileSync(
      entry,
      `import { tcComputerExe } from ${JSON.stringify(resolve(__dirname, 'work/winvm/serviceBin.ts'))}\n` +
        `import { computerBinaryPath } from ${JSON.stringify(resolve(__dirname, 'computer/binary.ts'))}\n` +
        `console.log(JSON.stringify({ vm: tcComputerExe({ env: {} }), mac: computerBinaryPath({}, 'win32') }))\n`
    )
    execFileSync(resolve(__dirname, '../../../node_modules/.bin/esbuild'), [entry, '--bundle', '--platform=node', '--format=cjs', `--alias:@shared=${resolve(__dirname, '../../shared')}`, '--external:electron', `--outfile=${chunk}`])
    const found = JSON.parse(execFileSync('node', [chunk], { encoding: 'utf8' })) as { vm: string | null; mac: string }
    expect(found.vm).toBe(join(root, 'resources', 'native', 'tc-computer.exe'))
    expect(found.mac).toBe(join(root, 'resources', 'native', 'tc-computer.exe'))
  })
})

describe('outFile', () => {
  /** outFile bundled into a chunk as the app's main build bundles it, run there: what it names for each built entry. */
  function fromChunk(root: string): Record<string, string> {
    const entry = join(root, 'entry.ts')
    writeFileSync(
      entry,
      `import { outFile } from ${JSON.stringify(resolve(__dirname, 'appRoot.ts'))}\n` +
        `console.log(JSON.stringify({ gateway: outFile('main', 'gateway.js'), capture: outFile('preload', 'capture.js'), renderer: outFile('renderer') }))\n`
    )
    const chunk = join(root, 'out', 'main', 'chunks', 'serverMain-test.js')
    execFileSync(resolve(__dirname, '../../../node_modules/.bin/esbuild'), [entry, '--bundle', '--platform=node', '--format=cjs', `--outfile=${chunk}`])
    return JSON.parse(execFileSync('node', [chunk], { encoding: 'utf8' })) as Record<string, string>
  }

  it('is out/<parts> under the root', () => {
    expect(outFile('main', 'gateway.js')).toBe(join(appRoot(), 'out', 'main', 'gateway.js'))
  })

  it('names out/main and out/preload from code in a lazy chunk, never out/main/chunks', () => {
    const root = build()
    expect(fromChunk(root)).toEqual({ gateway: join(root, 'out', 'main', 'gateway.js'), capture: join(root, 'out', 'preload', 'capture.js'), renderer: join(root, 'out', 'renderer') })
  })

  it('names the staged tree\u2019s own out/ under a code-only update', () => {
    const bundle = build()
    const staged = mkdtempSync(join(tmpdir(), 'tc-approot-staged-'))
    dirs.push(staged)
    mkdirSync(join(staged, 'out', 'main', 'chunks'), { recursive: true })
    symlinkSync(join(bundle, 'package.json'), join(staged, 'package.json'))
    expect(fromChunk(staged).gateway).toBe(join(staged, 'out', 'main', 'gateway.js'))
  })

  it('stays inside app.asar in a packed app: Electron reads a utility process, worker or preload there', () => {
    const asar = '/x/resources/app.asar'
    expect(appRoot(join(asar, 'out', 'main', 'chunks'), (path) => path === join(asar, 'package.json'))).toBe(asar)
  })
})

describe('under a code-only update', () => {
  it('the root is the staged folder, and what it links is the bundle’s own file', () => {
    const bundle = build()
    const staged = mkdtempSync(join(tmpdir(), 'tc-approot-staged-'))
    dirs.push(staged)
    mkdirSync(join(staged, 'out', 'main', 'chunks'), { recursive: true })
    for (const name of ['package.json', 'resources']) symlinkSync(join(bundle, name), join(staged, name))
    // from the staged index.js and from a staged chunk alike
    expect(appRoot(join(staged, 'out', 'main'))).toBe(staged)
    expect(appRoot(join(staged, 'out', 'main', 'chunks'))).toBe(staged)
    const helper = join(appRoot(join(staged, 'out', 'main')), 'resources', 'native', 'tc-computer.exe')
    expect(realpathSync(helper)).toBe(realpathSync(join(bundle, 'resources', 'native', 'tc-computer.exe')))
  })

  it('bundleFile names a shipped file by its real path, and one that is not there by its plain path', () => {
    expect(bundleFile('package.json')).toBe(realpathSync(join(appRoot(), 'package.json')))
    expect(bundleFile('resources', 'native', 'not-built-yet')).toBe(join(appRoot(), 'resources', 'native', 'not-built-yet'))
  })
})

describe('a packed app (Windows ships app.asar)', () => {
  it('names the copy of a file beside the archive, where a program can start it', () => {
    expect(unpacked('C:\\Docket\\resources\\app.asar\\scripts\\app-mcp-bridge.mjs')).toBe('C:\\Docket\\resources\\app.asar.unpacked\\scripts\\app-mcp-bridge.mjs')
    expect(unpacked('/x/resources/app.asar/node_modules/a/b.js')).toBe('/x/resources/app.asar.unpacked/node_modules/a/b.js')
  })

  it('leaves a loose app, and a path already beside the archive, as they are', () => {
    for (const path of ['/Applications/Docket.app/Contents/Resources/app/out/main/index.js', '/x/resources/app.asar.unpacked/a.js', '/x/app.asarx/a.js'])
      expect(unpacked(path)).toBe(path)
  })
})
