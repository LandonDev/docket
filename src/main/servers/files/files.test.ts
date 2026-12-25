import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SERVERS_ANSWERS, type Server, type ServersAnswer, type ServersMethod, type ServersParams } from '@shared/contract-servers'
import { engineRig, thread, type EngineRig } from '../../../../scripts/lib/serversEngineRig'
import { hasSshd, startTestSshd, type TestSshd } from '../../../../scripts/lib/testSshd'
import { findPattern } from './browse'
import { folderMode } from './change'
import { Far } from './far'

/** Names that a shell, a tool or a careless join would read as something else. */
export const HARD_NAMES = ['a b', "it's", 'say "hi"', 'new\nline', '-rf', '--help', '$(touch pwned)', '`id`', 'back\\slash', 'semi;colon', '*', 'été', '~', ' lead', 'trail ', '.hidden', '[x]', '!!', '%PATH%', '#']

describe.skipIf(!hasSshd)('files on a server', () => {
  let sshd: TestSshd
  let rig: EngineRig
  let server: Server
  let dir: string
  const call = async <M extends ServersMethod>(method: M, params: Omit<ServersParams<M>, 'serverId'>): Promise<ServersAnswer<M>> => {
    const answer = await rig.call(method, { serverId: server.id, ...params } as unknown as ServersParams<M>)
    expect(SERVERS_ANSWERS[method].safeParse(answer).error).toBeUndefined()
    return answer
  }
  const text = (piece: { data: string }): string => Buffer.from(piece.data, 'base64').toString()
  const b64 = (s: string | Buffer): string => Buffer.from(s).toString('base64')
  const change = (c: ServersParams<'servers.files.change'>['change']): Promise<null> => call('servers.files.change', { change: c })
  const litter = (): string[] => readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => /docket-part/.test(f))

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'docket-files-'))
    sshd = await startTestSshd()
    rig = engineRig()
    server = await rig.add('web', sshd)
  })
  afterEach(async () => {
    await rig.stop()
    await sshd.stop()
    execFileSync('chmod', ['-R', 'u+rwx', dir])
    rmSync(dir, { recursive: true, force: true })
  })

  it('lists every name as it is, with links, owners and hidden files', async () => {
    for (const n of HARD_NAMES) writeFileSync(join(dir, n), n)
    mkdirSync(join(dir, 'folder'))
    symlinkSync('folder', join(dir, 'to folder'))
    symlinkSync('nowhere', join(dir, 'broken'))
    const { files, more, folder } = await call('servers.files.list', { folder: dir })
    expect([more, folder]).toEqual([false, dir])
    expect(files.map((f) => f.name).sort()).toEqual([...HARD_NAMES, 'folder', 'to folder', 'broken'].sort())
    expect(files.find((f) => f.name === 'to folder')).toMatchObject({ kind: 'link', leadsTo: 'folder', target: 'folder' })
    expect(files.find((f) => f.name === 'broken')).toMatchObject({ kind: 'link', leadsTo: null, target: 'nowhere' })
    expect(files.find((f) => f.name === 'a b')).toMatchObject({ kind: 'file', size: 3, owner: sshd.user })
    for (const n of HARD_NAMES) expect((await call('servers.files.stat', { file: join(dir, n) })).entry).toMatchObject({ name: n, kind: 'file' })
    expect((await call('servers.files.stat', { file: join(dir, 'to folder') })).entry).toMatchObject({ kind: 'link', leadsTo: 'folder' })
    await expect(call('servers.files.list', { folder: join(dir, 'none') })).rejects.toThrow(/^servers\/no-file/)
  })

  it('sends a big folder as it comes, every name once', async () => {
    execFileSync('sh', ['-c', 'cd "$1" && seq 1 12500 | xargs touch', 'sh', dir])
    let page = await call('servers.files.list', { folder: dir, pages: true })
    expect(page.next).toBeTruthy()
    const names = page.files.map((f) => f.name)
    let pages = 1
    while (page.next) {
      page = await call('servers.files.list', { folder: dir, next: page.next })
      names.push(...page.files.map((f) => f.name))
      pages++
    }
    expect([names.length, new Set(names).size]).toEqual([12500, 12500])
    expect(pages).toBeGreaterThan(3)
    const whole = await call('servers.files.list', { folder: dir })
    expect([whole.files.length, whole.more]).toEqual([10_000, true])
    await expect(call('servers.files.list', { folder: dir, next: 'list_no' })).rejects.toThrow(/^servers\/ended/)
  })

  it('finds names by their letters, and reads none of them as a pattern', async () => {
    mkdirSync(join(dir, 'x/y'), { recursive: true })
    for (const n of ['x/Report.TXT', 'x/y/report.txt', 'x/y/other', 'star*name', 'starname', '[a]']) writeFileSync(join(dir, n), '')
    const find = async (name: string): Promise<string[]> => (await call('servers.files.find', { folder: dir, name })).files.map((f) => f.file.slice(dir.length + 1))
    expect(await find('report')).toEqual(['x/Report.TXT', 'x/y/report.txt'])
    expect(await find('r*n')).toEqual(['star*name'])
    expect(await find('[a]')).toEqual(['[a]'])
    expect(await find('; touch pwned')).toEqual([])
    expect(findPattern('a?b')).toBe('*a\\?b*')
    const some = await call('servers.files.find', { folder: dir, name: 'r', limit: 2 })
    expect([some.files.length, some.more]).toEqual([2, true])
  })

  it('says what room the disk has', async () => {
    const { freeBytes, totalBytes } = await call('servers.files.space', { folder: dir })
    expect(freeBytes).toBeGreaterThan(0)
    expect(totalBytes).toBeGreaterThan(freeBytes!)
  })

  it('makes, moves, links and deletes under any name, and no name runs', async () => {
    for (const n of HARD_NAMES) {
      const at = join(dir, n)
      await change({ op: 'folder', at })
      await expect(change({ op: 'folder', at })).rejects.toThrow(/^servers\/exists/)
      writeFileSync(join(at, n), 'in')
      await change({ op: 'move', from: at, to: `${at}.moved` })
      expect([existsSync(at), readFileSync(join(`${at}.moved`, n), 'utf8')]).toEqual([false, 'in'])
      await change({ op: 'link', at, to: `${n}.moved` })
      expect(readlinkSync(at)).toBe(`${n}.moved`)
      await expect(change({ op: 'delete', at: [`${at}.moved`], all: false })).rejects.toThrow(/not empty/)
      await change({ op: 'mode', at: `${at}.moved`, mode: 0o640, all: true })
      expect([statSync(`${at}.moved`).mode & 0o777, statSync(join(`${at}.moved`, n)).mode & 0o777]).toEqual([0o750, 0o640])
      await change({ op: 'owner', at: `${at}.moved`, owner: sshd.user, all: true })
      await change({ op: 'delete', at: [at, `${at}.moved`], all: true })
      expect(readdirSync(dir)).toEqual([])
    }
    expect(existsSync(join(process.env.HOME!, 'pwned'))).toBe(false)
  })

  it('moves over nothing, deletes no link’s far end, and never the home', async () => {
    writeFileSync(join(dir, 'a'), 'a')
    writeFileSync(join(dir, 'b'), 'b')
    await expect(change({ op: 'move', from: join(dir, 'a'), to: join(dir, 'b') })).rejects.toThrow(/^servers\/exists/)
    expect(readFileSync(join(dir, 'b'), 'utf8')).toBe('b')
    mkdirSync(join(dir, 'keep'))
    writeFileSync(join(dir, 'keep/me'), '')
    symlinkSync('keep', join(dir, 'link'))
    await change({ op: 'delete', at: [`${join(dir, 'link')}/`], all: true })
    expect([existsSync(join(dir, 'link')), existsSync(join(dir, 'keep/me'))]).toEqual([false, true])
    for (const at of ['~', '/', '~/..', '/tmp/..']) await expect(change({ op: 'delete', at: [at], all: true })).rejects.toThrow(/holds this login's home|failed|no-permission/)
    expect(folderMode(0o604)).toBe(0o705)
    await expect(change({ op: 'owner', at: join(dir, 'a'), owner: 'root', all: false })).rejects.toThrow(/^servers\/no-permission: This login may not/)
  })

  it('reads a file in pieces of one version, and saves it whole with its mode and through a link', async () => {
    const at = join(dir, 'conf')
    const was = Buffer.from('é'.repeat(1_200_000))
    writeFileSync(at, was, { mode: 0o751 })
    chmodSync(at, 0o751)
    symlinkSync('conf', join(dir, 'link'))
    const first = await call('servers.files.read', { file: join(dir, 'link') })
    writeFileSync(at, 'another now')
    const rest = [first]
    while (rest.at(-1)!.offset + Buffer.from(rest.at(-1)!.data, 'base64').length < first.size) rest.push(await call('servers.files.read', { file: join(dir, 'link'), offset: rest.length * 1024 * 1024 }))
    expect(Buffer.concat(rest.map((p) => Buffer.from(p.data, 'base64'))).equals(was)).toBe(true)
    expect(new Set(rest.map((p) => p.version)).size).toBe(1)
    await expect(call('servers.files.write', { file: join(dir, 'link'), data: b64('mine'), base: first.version })).rejects.toThrow(/^servers\/changed-since/)
    expect(readFileSync(at, 'utf8')).toBe('another now')
    const now = await call('servers.files.read', { file: at })
    const saved = await call('servers.files.write', { file: join(dir, 'link'), data: b64('mine\r\n'), base: now.version })
    expect([readFileSync(at, 'utf8'), statSync(at).mode & 0o777, lstatSync(join(dir, 'link')).isSymbolicLink()]).toEqual(['mine\r\n', 0o751, true])
    expect((await call('servers.files.read', { file: at })).version).toBe(saved.version)
    expect(litter()).toEqual([])
  })

  it('makes a new file only where there is none, sees a change within one second, and refuses one too large', async () => {
    const at = join(dir, 'new')
    const made = await call('servers.files.write', { file: at, data: b64('1'), base: null })
    await expect(call('servers.files.write', { file: at, data: b64('2'), base: null })).rejects.toThrow(/^servers\/exists/)
    writeFileSync(at, '3')
    await expect(call('servers.files.write', { file: at, data: b64('4'), base: made.version })).rejects.toThrow(/^servers\/changed-since/)
    expect(readFileSync(at, 'utf8')).toBe('3')
    execFileSync('truncate', ['-s', '9M', at])
    await expect(call('servers.files.read', { file: at })).rejects.toThrow(/^servers\/too-large/)
    expect(await call('servers.files.read', { file: at, offset: 0, length: 1 })).toMatchObject({ data: b64('3'), size: 9 * 1024 * 1024 })
    // a log that grows: the bytes of this moment, of the file as it is now
    writeFileSync(at, 'one\n')
    await call('servers.files.read', { file: at, length: 1 })
    writeFileSync(at, 'one\ntwo\n')
    expect(await call('servers.files.read', { file: at, offset: 4, now: true })).toMatchObject({ data: b64('two\n'), size: 8 })
    expect(text(await call('servers.files.read', { file: '/proc/self/status' }))).toContain('State:')
    await expect(call('servers.files.read', { file: '/dev/zero' })).rejects.toThrow(/it is no file/)
  })

  it('refuses a new name Windows would change or call missing, on a Windows server alone', async () => {
    const home = vi.spyOn(Far.prototype, 'home').mockResolvedValue('/C:/Users/me')
    try {
      const refused = [['servers.files.write', { file: `${dir}/dot.`, data: b64('x'), base: null }], ['servers.files.change', { change: { op: 'folder', at: `${dir}/a?b` } }]] as const
      for (const [method, params] of refused) await expect(call(method, params as never)).rejects.toThrow(/(dot\.|a\?b) failed: Windows allows no such name/)
      await expect(change({ op: 'folder', at: `/C:/${'d'.repeat(200)}/${'e'.repeat(60)}` })).rejects.toThrow(/Windows takes no path that long/)
      writeFileSync(join(dir, 'old'), 'x')
      await expect(change({ op: 'move', from: `${dir}/old`, to: `${dir}/con` })).rejects.toThrow(/con failed: Windows allows no such name/)
      expect(readdirSync(dir)).toEqual(['old'])
    } finally {
      home.mockRestore()
    }
    await change({ op: 'folder', at: `${dir}/a?b` })
    expect(existsSync(join(dir, 'a?b'))).toBe(true)
  })

  it('says plainly when the login lacks the right, and still saves where only the folder is closed', async () => {
    const shut = join(dir, 'shut')
    mkdirSync(shut)
    writeFileSync(join(shut, 'open'), 'old', { mode: 0o644 })
    writeFileSync(join(shut, 'secret'), 'x', { mode: 0o000 })
    writeFileSync(join(shut, 'fixed'), 'old', { mode: 0o444 })
    linkSync(join(shut, 'open'), join(dir, 'hard'))
    chmodSync(shut, 0o555)
    await expect(call('servers.files.read', { file: join(shut, 'secret') })).rejects.toThrow(/^servers\/no-permission: This login may not open .*secret on web/)
    await expect(call('servers.files.write', { file: join(shut, 'more'), data: '', base: null })).rejects.toThrow(/^servers\/no-permission/)
    await expect(change({ op: 'delete', at: [join(shut, 'open')], all: false })).rejects.toThrow(/^servers\/no-permission/)
    const fixed = await call('servers.files.read', { file: join(shut, 'fixed') })
    await expect(call('servers.files.write', { file: join(shut, 'fixed'), data: b64('new'), base: fixed.version })).rejects.toThrow(/^servers\/no-permission/)
    const open = await call('servers.files.read', { file: join(shut, 'open') })
    await call('servers.files.write', { file: join(shut, 'open'), data: b64('new'), base: open.version })
    expect([readFileSync(join(shut, 'open'), 'utf8'), readFileSync(join(shut, 'fixed'), 'utf8'), readdirSync(shut).sort()]).toEqual(['new', 'old', ['fixed', 'open', 'secret']])
  })

  it('lets a thread on Ask see names, and waits for him before it reads or changes anything', async () => {
    writeFileSync(join(dir, 'a'), 'a')
    const by = thread('t1')
    for (const [method, params] of [['servers.files.list', { folder: dir }], ['servers.files.stat', { file: join(dir, 'a') }], ['servers.files.find', { folder: dir, name: 'a' }], ['servers.files.space', { folder: dir }]] as const) expect(await rig.ask(method, { serverId: server.id, ...params } as never, by)).toHaveProperty('done')
    for (const [method, params] of [['servers.files.read', { file: join(dir, 'a') }], ['servers.files.change', { change: { op: 'link', at: join(dir, 'l'), to: '/etc' } }]] as const) expect(await rig.ask(method, { serverId: server.id, ...params } as never, by)).toHaveProperty('waits')
    expect(existsSync(join(dir, 'l'))).toBe(false)
  })
})
