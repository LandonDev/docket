import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LINUX_SCRIPT, MAC_SCRIPT, renameExclusive } from './exclusiveRename'

/** The disk's own one-step rename that never replaces: real on Linux here, the call's shape on macOS and Windows. */

let dir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'tc-xrename-')))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe.runIf(process.platform === 'linux' && (process.arch === 'x64' || process.arch === 'arm64'))('on this Linux disk', () => {
  it('renames a file and a folder, each keeping itself (the same inode), in one step', async () => {
    writeFileSync(join(dir, 'a.txt'), 'A')
    mkdirSync(join(dir, 'Old'))
    writeFileSync(join(dir, 'Old', 'in.txt'), 'in')
    const file = statSync(join(dir, 'a.txt')).ino
    const folder = statSync(join(dir, 'Old')).ino
    mkdirSync(join(dir, 'to'))
    expect(await renameExclusive(join(dir, 'a.txt'), join(dir, 'to', 'a.txt'))).toBe(true)
    expect(await renameExclusive(join(dir, 'Old'), join(dir, '2025 é'))).toBe(true)
    expect(statSync(join(dir, 'to', 'a.txt')).ino).toBe(file)
    expect(statSync(join(dir, '2025 é')).ino).toBe(folder)
    expect(readFileSync(join(dir, '2025 é', 'in.txt'), 'utf8')).toBe('in')
    expect(existsSync(join(dir, 'a.txt')) || existsSync(join(dir, 'Old'))).toBe(false)
  })

  it('never replaces: a taken file name, a taken folder name, and an empty folder a plain rename would replace', async () => {
    writeFileSync(join(dir, 'a.txt'), 'A')
    writeFileSync(join(dir, 'b.txt'), 'B')
    mkdirSync(join(dir, 'Old'))
    mkdirSync(join(dir, 'Empty'))
    mkdirSync(join(dir, 'Full'))
    writeFileSync(join(dir, 'Full', 'x'), 'x')
    expect(await renameExclusive(join(dir, 'a.txt'), join(dir, 'b.txt'))).toBe(false)
    expect(await renameExclusive(join(dir, 'Old'), join(dir, 'Empty'))).toBe(false)
    expect(await renameExclusive(join(dir, 'Old'), join(dir, 'Full'))).toBe(false)
    expect(await renameExclusive(join(dir, 'a.txt'), join(dir, 'Empty'))).toBe(false)
    expect(readFileSync(join(dir, 'b.txt'), 'utf8')).toBe('B')
    expect(readdirSync(join(dir, 'Empty'))).toEqual([])
    expect(readdirSync(join(dir, 'Full'))).toEqual(['x'])
    expect(readdirSync(dir).sort()).toEqual(['Empty', 'Full', 'Old', 'a.txt', 'b.txt'])
  })

  it('answers false for a source that is gone', async () => {
    expect(await renameExclusive(join(dir, 'none'), join(dir, 'b'))).toBe(false)
  })
})

describe('the call on each platform', () => {
  const calls: { file: string; args: string[] }[] = []
  const answer =
    (stdout: string, code = 0) =>
    async (file: string, args: string[]) => {
      calls.push({ file, args })
      return { code, stdout }
    }
  beforeEach(() => void calls.splice(0))

  it('Linux: renameat2 by its number for the architecture, RENAME_NOREPLACE; another architecture cannot, and runs nothing', async () => {
    expect(await renameExclusive('/a', '/b', { platform: 'linux', arch: 'arm64', run: answer('ok') })).toBe(true)
    expect(calls[0]).toEqual({ file: 'perl', args: ['-e', LINUX_SCRIPT, '276', '/a', '/b'] })
    expect(LINUX_SCRIPT).toContain('-100, $ARGV[2], 1)')
    expect(await renameExclusive('/a', '/b', { platform: 'linux', arch: 'x64', run: answer('17') })).toBe(false)
    expect(calls[1].args[2]).toBe('316')
    expect(await renameExclusive('/a', '/b', { platform: 'linux', arch: 'riscv64', run: answer('ok') })).toBe(false)
    expect(calls).toHaveLength(2)
  })

  it('macOS: renamex_np with RENAME_EXCL through osascript', async () => {
    expect(await renameExclusive('/a b', '/c', { platform: 'darwin', run: answer('ok\n') })).toBe(true)
    expect(calls[0]).toEqual({ file: '/usr/bin/osascript', args: ['-l', 'JavaScript', '-e', MAC_SCRIPT, '/a b', '/c'] })
    expect(MAC_SCRIPT).toContain("renamex_np(argv[0], argv[1], 4)")
    expect(await renameExclusive('/a', '/c', { platform: 'darwin', run: answer('no') })).toBe(false)
  })

  it('Windows: MoveFileExW with no flags through the compiled helper; its error code is a refusal', async () => {
    const winExe = async () => 'C:\\T\\tempcode-rename.exe'
    expect(await renameExclusive('C:\\a', 'C:\\b', { platform: 'win32', winExe, run: answer('ok') })).toBe(true)
    expect(calls[0]).toEqual({ file: 'C:\\T\\tempcode-rename.exe', args: ['\\\\?\\C:\\a', '\\\\?\\C:\\b'] })
    expect(await renameExclusive('C:\\a', 'C:\\b', { platform: 'win32', winExe, run: answer('', 183) })).toBe(false)
  })

  it('Windows: a path of 260 characters or more, and a network share, go in their long-path form (Opus R2-O1)', async () => {
    const winExe = async () => 'C:\\T\\tempcode-rename.exe'
    const deep = `C:\\Users\\him\\Purdue\\${'Esports Staff - General\\'.repeat(12)}Plan.docx`
    expect(deep.length).toBeGreaterThanOrEqual(260)
    await renameExclusive(deep, `${deep}.moved`, { platform: 'win32', winExe, run: answer('ok') })
    await renameExclusive('\\\\nas\\share\\a', '\\\\nas\\share\\b', { platform: 'win32', winExe, run: answer('ok') })
    expect(calls.map((c) => c.args)).toEqual([
      [`\\\\?\\${deep}`, `\\\\?\\${deep}.moved`],
      ['\\\\?\\UNC\\nas\\share\\a', '\\\\?\\UNC\\nas\\share\\b']
    ])
  })

  it('a tool that will not start, a helper that will not compile, or another system: false, and nothing claimed', async () => {
    const fail = async () => {
      throw new Error('ENOENT')
    }
    expect(await renameExclusive('/a', '/b', { platform: 'darwin', run: fail })).toBe(false)
    expect(await renameExclusive('C:\\a', 'C:\\b', { platform: 'win32', winExe: fail, run: answer('ok') })).toBe(false)
    expect(await renameExclusive('/a', '/b', { platform: 'freebsd', run: answer('ok') })).toBe(false)
  })
})
