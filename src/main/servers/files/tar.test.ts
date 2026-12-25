import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { badOnWindows, guard, insidePath, readTar, tooLong, weigh, windowsRoom, writeTar, type Entry, type Guarded, type Item } from './tar'

const NAMES = ['a b', "it's", 'new\nline', '-rf', 'back\\slash', 'été', '~', `${'long'.repeat(60)}`]
async function* bits(whole: Buffer, sizes: () => number): AsyncGenerator<Buffer> {
  for (let at = 0; at < whole.length; ) {
    const n = sizes()
    yield whole.subarray(at, (at += n))
  }
}
async function* items(list: (Partial<Entry> & { path: string; text?: string })[]): AsyncGenerator<Item> {
  for (const { text = '', ...e } of list) yield { entry: { kind: 'file', size: Buffer.byteLength(text), mode: 0o644, modifiedAt: 1000, ...e }, body: bits(Buffer.from(text), () => 4096) }
}
const collect = async (it: AsyncIterable<Buffer>): Promise<Buffer> => {
  const all: Buffer[] = []
  for await (const b of it) all.push(b)
  return Buffer.concat(all)
}
const none = (): Guarded => ({ hashes: new Map(), left: [] })
const paths = async (archive: Buffer, out = none()): Promise<string[]> => {
  const got: string[] = []
  for await (const { entry } of guard(readTar(bits(archive, () => 1 + Math.floor(Math.random() * 900)), (name, why) => out.left.push({ name, why })), out)) got.push(`${entry.kind} ${entry.path}`)
  return got
}

describe('tar', () => {
  let dir: string
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'docket-tar-'))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it("reads the system's own and writes what it takes, byte for byte", async () => {
    const from = join(dir, 'from')
    const to = join(dir, 'to')
    mkdirSync(join(from, 'deep/deeper'), { recursive: true })
    mkdirSync(join(from, 'empty'))
    mkdirSync(to)
    for (const [i, n] of NAMES.entries()) writeFileSync(join(from, i % 2 ? 'deep/deeper' : '.', n), Buffer.alloc(i * 30_001, n), { mode: i % 3 ? 0o600 : 0o755 })
    writeFileSync(join(from, 'none'), '')
    linkSync(join(from, 'a b'), join(from, 'z hard'))
    symlinkSync('deep/nowhere', join(from, 'link'))
    symlinkSync('/etc/passwd', join(from, 'out'))
    utimesSync(join(from, 'none'), 1_600_000_000, 1_600_000_000)
    for (const format of ['gnu', 'pax', 'ustar']) {
      if (format === 'ustar') rmSync(join(from, NAMES[7]), { force: true }), rmSync(join(from, 'deep/deeper', NAMES[7]), { force: true })
      const theirs = execFileSync('tar', [`--format=${format}`, '-C', from, '-cf', '-', '.'], { maxBuffer: 1e9 })
      const out = none()
      const mine = await collect(writeTar(guard(readTar(bits(theirs, () => 1 + Math.floor(Math.random() * 70_000)), (name, why) => out.left.push({ name, why })), out)))
      rmSync(to, { recursive: true })
      mkdirSync(to)
      execFileSync('tar', ['-xpf', '-', '-C', to], { input: mine })
      expect(readdirSync(to, { recursive: true }).sort()).toEqual(readdirSync(from, { recursive: true }).sort())
      execFileSync('diff', ['-r', '--no-dereference', from, to])
      expect(readlinkSync(join(to, 'out'))).toBe('/etc/passwd')
      expect([statSync(join(to, 'z hard')).ino, statSync(join(to, 'none')).mtimeMs]).toEqual([statSync(join(to, 'a b')).ino, 1_600_000_000_000])
      expect(out.hashes.get('a b')).toBe(createHash('sha256').update(readFileSync(join(from, 'a b'))).digest('hex'))
      expect(out.left).toEqual([])
      for (const f of readdirSync(from, { recursive: true, encoding: 'utf8' })) expect(lstatSync(join(to, f)).mode).toBe(lstatSync(join(from, f)).mode)
    }
  })

  it('gives every link last, and refuses what would be written through one', async () => {
    const archive = (list: Parameters<typeof items>[0]): Promise<Buffer> => collect(writeTar(items(list)))
    expect(await paths(await archive([{ path: 'l', kind: 'link', target: '/etc' }, { path: 'a', text: 'x' }, { path: 'd', kind: 'folder' }]))).toEqual(['file a', 'folder d', 'link l'])
    // one name on a Mac, two on Linux: the link comes when the folder stands already
    expect(await paths(await archive([{ path: 'L', kind: 'link', target: '/etc' }, { path: 'l/passwd', text: 'x' }]))).toEqual(['file l/passwd', 'link L'])
    for (const list of [
      [{ path: 'l', kind: 'link', target: '/etc' }, { path: 'l/passwd', text: 'x' }],
      [{ path: 'f', text: 'x' }, { path: 'f/g', text: 'x' }],
      [{ path: 'h', kind: 'hard', target: '/etc/passwd' }],
      [{ path: 'h', kind: 'hard', target: '../up' }],
      [{ path: 'h', kind: 'hard', target: 'never sent' }],
      [{ path: '../up', text: 'x' }],
      [{ path: 'a/../../up', text: 'x' }],
      [{ path: 'a/..', kind: 'folder' }],
      // the folder's rights are set last, and would be set on /etc
      [{ path: 'd', kind: 'folder', mode: 0o777 }, { path: 'd', kind: 'link', target: '/etc' }],
      [{ path: 'd/x', text: 'x' }, { path: 'd', kind: 'link', target: '/etc' }],
      [{ path: `${'d/'.repeat(1500)}x`, text: 'x' }]
    ] as Parameters<typeof items>[0][]) await expect(paths(await archive(list)), JSON.stringify(list)).rejects.toThrow(/^servers\/failed/)
    expect(() => insidePath('/etc/passwd')).toThrow(/leads out/)
  })

  it('takes away the right to run as another, and leaves out what is no file', async () => {
    const root = await collect(writeTar(items([{ path: 'su', text: 'x', mode: 0o4755 }])))
    for await (const { entry } of guard(readTar(bits(root, () => 512), () => {}), none())) expect(entry.mode).toBe(0o755)
    execFileSync('mkfifo', [join(dir, 'pipe')])
    writeFileSync(join(dir, 'z'), 'z')
    execFileSync('sh', ['-c', 'cd "$1" && touch "$(printf "caf\\351")"', 'sh', dir])
    const out = none()
    expect(await paths(execFileSync('tar', ['-C', dir, '-cf', '-', '.']), out)).toEqual(['file z'])
    expect(out.left.map((l) => l.why).sort()).toEqual(['its name is not UTF-8', 'no file, folder or link'])
  })

  it('never takes a cut or a broken stream for a whole one', async () => {
    const whole = await collect(writeTar(items([{ path: 'a', text: 'x'.repeat(5000) }, { path: 'b', text: 'y' }])))
    for (const at of [0, 100, 512, 3000, 512 + 5120, whole.length - 1024]) await expect(paths(whole.subarray(0, at)), String(at)).rejects.toThrow(/cut short/)
    const bad = Buffer.from(whole)
    bad[3] ^= 1
    await expect(paths(bad)).rejects.toThrow(/no tar/)
    await expect(collect(writeTar(items([{ path: 'a', text: 'abc', size: 4 }])))).rejects.toThrow(/cut short/)
    await expect(collect(writeTar(items([{ path: 'a', text: 'abc', size: 2 }])))).rejects.toThrow(/grew/)
  })

  it('stops at a tree without end, as one is that a server makes up', async () => {
    const endless = async function* (): AsyncGenerator<Item> {
      for (let i = 0; ; i++) yield { entry: { path: `f${i}`, kind: 'link', target: 'x', size: 0, mode: 0o644, modifiedAt: 0 }, body: bits(Buffer.alloc(0), () => 1) }
    }
    const take = async (): Promise<void> => {
      for await (const _ of guard(endless(), none(), weigh(100_000))) void _
    }
    await expect(take()).rejects.toThrow(/more files than/)
  })

  it('carries a size past 8 GB', async () => {
    const [head] = [(await writeTar(items([{ path: 'big', size: 9e9, text: 'x'.repeat(200_000) }])).next()).value as Buffer]
    for await (const { entry } of readTar(bits(head, () => 512), () => {})) {
      expect(entry.size).toBe(9e9)
      break
    }
  })

  it('knows the names Windows would read as something else', () => {
    expect(['a:b', 'con', 'NUL.txt', 'dot.', 'a\\b', 'sp '].every(badOnWindows)).toBe(true)
    expect(['a.b', 'console', 'été', 'a b'].some(badOnWindows)).toBe(false)
  })

  it('knows how long a path a Windows server takes', () => {
    // C:/Users/me/ and 247 letters make 259, and a folder's path ends at 247
    const room = windowsRoom('/C:/Users/me')
    expect(room).toBe(247)
    const of = (kind: string, path: string): boolean => tooLong({ kind, path }, room)
    expect([of('file', 'f'.repeat(247)), of('file', 'f'.repeat(248)), of('folder', 'd'.repeat(235)), of('folder', 'd'.repeat(236))]).toEqual([false, true, false, true])
    expect([of('file', `${'d'.repeat(235)}/f`), of('file', `${'d'.repeat(236)}/f`)]).toEqual([false, true])
    expect(windowsRoom('/srv/www')).toBe(Infinity)
  })
})
