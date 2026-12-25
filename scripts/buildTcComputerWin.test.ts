import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { crateFiles, EXES_KEPT, exeKey, exeStore, keep, takeKept, type Ask } from './build-tc-computer-win'

let dir: string
let crate: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-exe-'))
  crate = join(dir, 'tree', 'native', 'tc-computer-win')
  mkdirSync(join(crate, 'src'), { recursive: true })
  mkdirSync(join(crate, '.cargo'))
  writeFileSync(join(crate, 'Cargo.toml'), '[package]')
  writeFileSync(join(crate, 'Cargo.lock'), 'v1')
  writeFileSync(join(crate, '.cargo', 'config.toml'), 'crt-static')
  writeFileSync(join(crate, 'src', 'main.rs'), 'fn main() {}')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const tools = (over: Record<string, string | null> = {}): Ask => (cmd, args) => {
  const asked = [cmd, ...args].join(' ')
  const said: Record<string, string | null> = { 'rustc -vV': 'rustc 1.95.0', 'cargo -vV': 'cargo 1.95.0', 'cargo xwin --version': 'cargo-xwin 0.24.1', 'lld-link --version': 'LLD 21', ...over }
  return said[asked] ?? null
}
const env = (over: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ CARGO_HOME: join(dir, 'cargo-home'), ...over })
const key = (ask: Ask = tools(), e: NodeJS.ProcessEnv = env()): string => exeKey(crate, e, ask, join(dir, 'caches'))

describe('the key tc-computer.exe is kept under', () => {
  it('is the same for the same crate in another tree, whatever cargo left in target/', () => {
    const one = key()
    mkdirSync(join(crate, 'target', 'release'), { recursive: true })
    writeFileSync(join(crate, 'target', 'release', 'junk'), 'x')
    expect(key()).toBe(one)
    expect(crateFiles(crate).map((line) => line.split(' ')[0])).toEqual(['.cargo/config.toml', 'Cargo.lock', 'Cargo.toml', 'src/main.rs'])
  })

  it('moves with a source file, a new file, the lockfile and the crate’s cargo config', () => {
    const seen = new Set([key()])
    for (const [file, text] of [['src/main.rs', 'fn main() { }'], ['src/new.rs', ''], ['Cargo.lock', 'v2'], ['.cargo/config.toml', 'dynamic']]) {
      writeFileSync(join(crate, file), text)
      seen.add(key())
    }
    expect(seen.size).toBe(5)
  })

  it('moves with the toolchain, the linker, the SDK, a cargo config above the crate and a build variable, and with nothing else of the environment', () => {
    const seen = new Set([key()])
    for (const over of [{ 'rustc -vV': 'rustc 1.96.0' }, { 'cargo -vV': 'cargo 1.96.0' }, { 'cargo xwin --version': 'cargo-xwin 0.25.0' }, { 'lld-link --version': null }]) seen.add(key(tools(over)))
    for (const over of [{ RUSTFLAGS: '-g' }, { CARGO_PROFILE_RELEASE_LTO: 'off' }, { XWIN_SDK_VERSION: '10' }, { TARGET_CC: 'clang' }, { CL: '/O1' }]) seen.add(key(tools(), env(over)))
    expect(seen.size).toBe(10)
    expect(key(tools(), env({ CLAUDE_CODE_SESSION_ID: 'a', HOME: '/x', LINKS: 'y' }))).toBe(key())
    mkdirSync(join(dir, 'caches', 'cargo-xwin', 'xwin'), { recursive: true })
    writeFileSync(join(dir, 'caches', 'cargo-xwin', 'xwin', 'DONE'), 'Win11SDK_10.0.26100')
    seen.add(key())
    mkdirSync(join(dir, 'tree', '.cargo'))
    writeFileSync(join(dir, 'tree', '.cargo', 'config.toml'), 'lto = false')
    seen.add(key())
    expect(seen.size).toBe(12)
  })

  it('is none when a tool does not answer or the crate holds what is no plain file: the build is whole', () => {
    expect(() => key(tools({ 'rustc -vV': null }))).toThrow('rustc -vV said nothing')
    symlinkSync('/etc/hosts', join(crate, 'src', 'linked.rs'))
    expect(() => key()).toThrow('src/linked.rs is not a plain file')
  })
})

describe('the kept exes', () => {
  const to = (): string => join(crate, 'target', 'x', 'release', 'tc-computer.exe')
  const store = (): string => join(dir, 'store')
  const name = (n: number): string => n.toString(16).padStart(64, '0')

  it('gives back the exe kept under a key, and nothing under another', () => {
    const exe = join(dir, 'built.exe')
    writeFileSync(exe, 'MZ exe')
    expect(takeKept(store(), name(1), to())).toBe(false)
    keep(store(), name(1), exe)
    expect(takeKept(store(), name(2), to())).toBe(false)
    expect(existsSync(to())).toBe(false)
    expect(takeKept(store(), name(1), to())).toBe(true)
    expect(readFileSync(to(), 'utf8')).toBe('MZ exe')
    expect(readdirSync(store())).toEqual([name(1)])
  })

  it('never gives a file that is not the one it kept, and drops it so the next build is kept', () => {
    const exe = join(dir, 'built.exe')
    writeFileSync(exe, 'MZ exe')
    keep(store(), name(1), exe)
    writeFileSync(join(store(), name(1), 'tc-computer.exe'), 'MZ')
    expect(takeKept(store(), name(1), to())).toBe(false)
    expect(existsSync(to())).toBe(false)
    keep(store(), name(1), exe)
    expect(takeKept(store(), name(1), to())).toBe(true)
  })

  it('keeps the few used last', () => {
    const exe = join(dir, 'built.exe')
    writeFileSync(exe, 'MZ exe')
    for (let n = 1; n <= EXES_KEPT; n++) {
      keep(store(), name(n), exe)
      utimesSync(join(store(), name(n)), n, n)
    }
    expect(takeKept(store(), name(1), to())).toBe(true)
    keep(store(), name(EXES_KEPT + 1), exe)
    expect(readdirSync(store()).sort()).toEqual([1, 3, 4, 5, 6].map(name))
  })

  it('live outside every tree, and are off at 0', () => {
    expect(exeStore({})).toMatch(/temp-code-release\/tc-computer-win$/)
    expect(exeStore({ TEMP_CODE_TC_COMPUTER_CACHE: '/x' })).toBe('/x')
    expect(exeStore({ TEMP_CODE_TC_COMPUTER_CACHE: '0' })).toBeNull()
  })

  it('stands alone: the box lays in this script and the crate, nothing else of scripts/', () => {
    const script = readFileSync(join(import.meta.dirname, 'build-tc-computer-win.ts'), 'utf8')
    expect([...script.matchAll(/^import .* from '([^']+)'/gm)].every((m) => m[1].startsWith('node:'))).toBe(true)
  })
})
