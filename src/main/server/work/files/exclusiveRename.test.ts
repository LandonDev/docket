import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LINUX_BOUND_SCRIPT, LINUX_SCRIPT, MAC_BOUND_SCRIPT, MAC_SCRIPT, renameBound, renameExclusive } from './exclusiveRename'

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
  it("his Undo's rename, bound: the renaming process checks the thing and the return folder on their handles and refuses another, nothing renamed (Sol R6-S2)", async () => {
    const id = (p: string) => ((st) => `${st.dev}:${st.ino}`)(lstatSync(p, { bigint: true }))
    mkdirSync(join(dir, 'Archive'))
    mkdirSync(join(dir, 'Old'))
    const archive = id(join(dir, 'Archive'))
    const old = id(join(dir, 'Old'))
    // Another folder swapped in at Archive's name: refused, both stay as they are.
    renameSync(join(dir, 'Archive'), join(dir, 'Elsewhere'))
    mkdirSync(join(dir, 'Archive'))
    writeFileSync(join(dir, 'Archive', 'theirs.txt'), 'theirs')
    expect(await renameBound(join(dir, 'Archive'), join(dir, 'Drafts'), { thing: archive })).toBe('thing')
    expect(readdirSync(join(dir, 'Archive'))).toEqual(['theirs.txt'])
    expect(existsSync(join(dir, 'Drafts'))).toBe(false)
    // The very folder, into the very folder: it goes, and keeps itself.
    expect(await renameBound(join(dir, 'Elsewhere'), join(dir, 'Old', 'Drafts'), { thing: archive, into: old })).toBe('ok')
    expect(id(join(dir, 'Old', 'Drafts'))).toBe(archive)
    // A return folder put at its name since: refused.
    writeFileSync(join(dir, 'a.txt'), 'A')
    const a = id(join(dir, 'a.txt'))
    renameSync(join(dir, 'Old'), join(dir, 'Old aside'))
    mkdirSync(join(dir, 'Old'))
    expect(await renameBound(join(dir, 'a.txt'), join(dir, 'Old', 'a.txt'), { thing: a, into: old })).toBe('into')
    expect(existsSync(join(dir, 'a.txt'))).toBe(true)
    // A taken name, and a thing gone.
    writeFileSync(join(dir, 'b.txt'), 'B')
    expect(await renameBound(join(dir, 'a.txt'), join(dir, 'b.txt'), { thing: a })).toBe('taken')
    expect(await renameBound(join(dir, 'none'), join(dir, 'c'), { thing: a })).toBe('gone')
  })

  it("his Undo's bound rename holds a file to its version from the change, read in the renaming process: a save since keeps its id and is refused, nothing renamed (Sol R7-S1)", async () => {
    const id = (p: string) => ((st) => `${st.dev}:${st.ino}`)(lstatSync(p, { bigint: true }))
    const version = (p: string) => ((st) => `${st.size}:${Math.round(st.mtimeMs)}:`)(lstatSync(p))
    writeFileSync(join(dir, 'Plan.txt'), 'first')
    const plan = id(join(dir, 'Plan.txt'))
    const was = version(join(dir, 'Plan.txt'))
    // A co-worker's save in place: the same file, a new version.
    writeFileSync(join(dir, 'Plan.txt'), 'saved by a co-worker')
    utimesSync(join(dir, 'Plan.txt'), new Date(), new Date(Date.now() + 5000))
    expect(id(join(dir, 'Plan.txt'))).toBe(plan)
    expect(await renameBound(join(dir, 'Plan.txt'), join(dir, 'Plan 2.txt'), { thing: plan, version: was })).toBe('thing')
    expect(existsSync(join(dir, 'Plan 2.txt'))).toBe(false)
    // Held to the version it has now, it goes.
    expect(await renameBound(join(dir, 'Plan.txt'), join(dir, 'Plan 2.txt'), { thing: plan, version: version(join(dir, 'Plan.txt')) })).toBe('ok')
    expect(id(join(dir, 'Plan 2.txt'))).toBe(plan)
  })

  it("his Undo's change of capitals alone is refused on Linux before anything is done: the renaming process cannot make it bound (Sol R7-S2)", async () => {
    writeFileSync(join(dir, 'PLAN.txt'), 'p')
    const plan = ((st) => `${st.dev}:${st.ino}`)(lstatSync(join(dir, 'PLAN.txt'), { bigint: true }))
    expect(await renameBound(join(dir, 'PLAN.txt'), join(dir, 'Plan.txt'), { thing: plan, case: true })).toBe('case')
    expect(readdirSync(dir)).toContain('PLAN.txt')
    expect(readdirSync(dir)).not.toContain('Plan.txt')
  })
})

describe('the call on each platform', () => {
  it("his Undo's bound rename: Linux by the folders' handles, macOS by path in one process, Windows by handles; another platform cannot (Sol R6-S2)", async () => {
    const said: { file: string; args: string[] }[] = []
    const run = (stdout: string) => async (file: string, args: string[]) => (said.push({ file, args }), { code: 0, stdout })
    expect(await renameBound('/a/Archive', '/a/Drafts', { thing: '1:2' }, { platform: 'linux', arch: 'x64', run: run('ok') })).toBe('ok')
    expect(said[0]).toEqual({ file: 'perl', args: ['-e', LINUX_BOUND_SCRIPT, '316', '/a', 'Archive', '/a', 'Drafts', '1:2', '', '', ''] })
    expect(await renameBound('/a/x', '/b/x', { into: '3:4' }, { platform: 'darwin', run: run('into') })).toBe('into')
    expect(said[1]).toEqual({ file: '/usr/bin/osascript', args: ['-l', 'JavaScript', '-e', MAC_BOUND_SCRIPT, '/a/x', '/b/x', '', '3:4', '', ''] })
    const winExe = async () => 'C:\\T\\tempcode-rename.exe'
    expect(await renameBound('C:\\a\\x', 'C:\\b\\x', { thing: '1:2', into: '3:4' }, { platform: 'win32', winExe, run: run('thing') })).toBe('thing')
    expect(said[2]).toEqual({ file: 'C:\\T\\tempcode-rename.exe', args: ['bound', '\\\\?\\C:\\a\\x', '\\\\?\\C:\\b\\x', '1:2', '3:4', '-'] })
    // A file's version from the change, and a change of capitals, go with the call (Sol R7-S1, R7-S2).
    expect(await renameBound('/a/Plan.txt', '/a/PLAN.txt', { thing: '1:2', version: '5:9:', case: true }, { platform: 'darwin', run: run('ok') })).toBe('ok')
    expect(said[3]!.args.slice(4)).toEqual(['/a/Plan.txt', '/a/PLAN.txt', '1:2', '', '5:9:', 'case'])
    expect(await renameBound('C:\\a\\x', 'C:\\a\\X', { thing: '1:2', version: '5:9:' }, { platform: 'win32', winExe, run: run('ok') })).toBe('ok')
    expect(said[4]!.args.at(-1)).toBe('5:9:')
    expect(await renameBound('/a', '/b', {}, { platform: 'freebsd', run: run('ok') })).toBe('cannot')
  })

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
