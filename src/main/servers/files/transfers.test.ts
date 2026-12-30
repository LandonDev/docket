import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ServersStateSchema, type Server, type ServersParams, type ServerTransfer, type TransferPlace } from '@shared/contract-servers'
import { engineRig, HIM, thread, until, type EngineRig } from '../../../../scripts/lib/serversEngineRig'
import { delayProxy, hasSshd, startTestSshd, type DelayProxy, type TestSshd } from '../../../../scripts/lib/testSshd'
import type { EngineOptions } from '../engine/service'
import { PARTS, type ServicePart } from '../parts'
import { numbered } from './copy'
import { ServersError } from '@shared/servers/words'
import { readSums, ServerSide } from './serverSide'
import { posixWord } from '../engine/quote'

const HARD_NAMES = ['a b', "it's", 'say "hi"', 'new\nline', '-rf', '--help', '$(touch pwned)', 'back\\slash', '*', 'été', '~', 'trail ', '.hidden']

/** Every entry under a folder with its mode, its time and a hash of its bytes. */
export function print(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of readdirSync(root, { recursive: true, encoding: 'utf8' }).sort()) {
    const s = lstatSync(join(root, f))
    out[f] = s.isSymbolicLink() ? `-> ${readlinkSync(join(root, f))}` : `${(s.mode & 0o777).toString(8)} ${s.isDirectory() ? 'folder' : `${Math.floor(s.mtimeMs / 1000)} ${createHash('sha256').update(readFileSync(join(root, f))).digest('hex')}`}`
  }
  return out
}
const sha = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')

/** A folder with all that is awkward: odd names, links, a second name, empty things, a closed folder, sizes on every edge. */
export function awkward(root: string, big = 3_000_000): void {
  mkdirSync(join(root, 'deep/er'), { recursive: true })
  mkdirSync(join(root, 'empty'))
  for (const [i, n] of HARD_NAMES.entries()) writeFileSync(join(root, i % 2 ? 'deep/er' : '.', n), randomBytes([0, 1, 511, 512, 513, 70_000][i % 6]), { mode: i % 3 ? 0o640 : 0o755 })
  writeFileSync(join(root, 'big'), randomBytes(big))
  linkSync(join(root, 'big'), join(root, 'deep/big again'))
  symlinkSync('../big', join(root, 'deep/link'))
  symlinkSync('/etc/passwd', join(root, 'out'))
  utimesSync(join(root, 'big'), 1_500_000_000, 1_500_000_000)
  mkdirSync(join(root, 'shut'))
  writeFileSync(join(root, 'shut/in'), 'in')
  chmodSync(join(root, 'shut'), 0o555)
}

describe('a copy’s names', () => {
  it('count up before the ending of a file, and at the end of a folder', () => {
    expect([numbered('a.txt', 2, false), numbered('a.b', 3, true), numbered('.env', 2, false), numbered('a', 2, false)]).toEqual(['a 2.txt', 'a.b 3', '.env 2', 'a 2'])
  })
})

describe('sums of files', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((x) => x.repeat(64))
  const names = ['plain', `new\n${c}  ./last`, 'back\\slash', 'gone', 'last']
  it("are read as GNU's writes them and as busybox's does, and no name passes for another's line", () => {
    const all = new Map([['plain', a], [names[1], b], ['back\\slash', a], ['last', b]])
    expect(readSums(`${a}  ./plain\n\\${b}  ./new\\n${c}  ./last\n\\${a}  ./back\\\\slash\n${b}  ./last\n`, names)).toEqual(all)
    expect(readSums(`${a}  ./plain\n${b}  ./new\n${c}  ./last\n${a}  ./back\\slash\n${b}  ./last\n`, names)).toEqual(all)
    expect(readSums(`Welcome\n${a}  ./plain\n`, names)).toEqual(new Map([['plain', a]]))
  })
})

// a box at work is slow, and a copy waits for what it waits for
describe.skipIf(!hasSshd)('copies', { timeout: 90_000 }, () => {
  let rig: EngineRig
  let dir: string
  let a: Server
  let b: Server
  const machines: TestSshd[] = []
  const lines: DelayProxy[] = []
  const machine = async (o?: Parameters<typeof startTestSshd>[0]): Promise<TestSshd> => {
    const s = await startTestSshd(o)
    machines.push(s)
    return s
  }
  const line = async (s: TestSshd, ms: number): Promise<DelayProxy> => {
    const l = await delayProxy(s.port, ms)
    lines.push(l)
    return l
  }
  const on = (s: Server, file: string): TransferPlace => ({ at: 'server', serverId: s.id, file })
  const start = (from: TransferPlace[], to: TransferPlace, more: Partial<ServersParams<'servers.transfers.start'>> = {}, by = HIM): Promise<ServerTransfer> => rig.call('servers.transfers.start', { from, to, ...more }, by)
  const row = (id: string): ServerTransfer => rig.state().transfers.find((t) => t.id === id)!
  const settled = (id: string, ms = 60_000): Promise<ServerTransfer> => until(() => !['running', 'queued'].includes(row(id).state) && row(id), ms)
  const act = (id: string, what: 'pause' | 'resume' | 'stop' | 'clear' | 'answer', clash?: 'replace' | 'skip' | 'both'): Promise<ServerTransfer | null> => rig.call('servers.transfers.act', { id, act: what, clash })
  const litter = (): string[] => readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) => /docket-part/.test(f))
  /** as Windows, and as a login with no shell of ours: SFTP alone */
  const sftpOnly = async (s: Server): Promise<void> => {
    await rig.call('servers.test', { id: s.id })
    rig.engine['svc'].change({ servers: rig.state().servers.map((x) => (x.id === s.id ? { ...x, facts: { os: 'Windows', tar: true, tmux: false, readAt: Date.now() } } : x)) })
  }

  /** through the service, which is what most of these are about; straight copies have a way of their own (pairs/straight.test.ts) */
  const rigged = async (limits?: EngineOptions['limits']): Promise<void> => {
    await rig?.stop()
    rig = engineRig({ parts: PARTS.map((p) => (p.id === 'pairs' ? { ...p, straight: undefined } : p)), limits })
    a = await rig.add('a', machines[0] ?? (await machine()))
    b = await rig.add('b', machines[1] ?? (await machine()))
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'docket-copies-'))
    for (const f of ['from', 'to']) mkdirSync(join(dir, f))
    await rigged()
  })
  afterEach(async () => {
    await rig.stop()
    await Promise.all([...lines.splice(0), ...machines.splice(0)].map((x) => x.stop()))
    execFileSync('chmod', ['-R', 'u+rwx', dir])
    rmSync(dir, { recursive: true, force: true })
  })

  it("close a folder at the end where the far tar leaves one that stands as it is, as busybox's does", async () => {
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'tar'), `#!/bin/sh\ntouch ${dir}/ran\nPATH=/usr/bin:/bin tar "$@" || exit\ncase "$*" in *x*) find ${dir}/to -type d ! -perm -700 -exec chmod 755 {} + ;; esac\n`, { mode: 0o755 })
    const small = await rig.add('small', await machine({ config: [`SetEnv PATH=${bin}:/usr/bin:/bin`] }))
    awkward(join(dir, 'from'))
    mkdirSync(join(dir, 'from/shut2/shut3'), { recursive: true })
    for (const f of ['shut2/shut3', 'shut2']) chmodSync(join(dir, 'from', f), 0o555)
    expect(await settled((await start([on(a, join(dir, 'from'))], on(small, join(dir, 'to')))).id)).toMatchObject({ state: 'done', error: null })
    expect(existsSync(join(dir, 'ran'))).toBe(true)
    expect(print(join(dir, 'to/from'))).toEqual(print(join(dir, 'from')))
  })

  it('leave no file session open: thirty of them, some failing and some stopped', async () => {
    await rigged({ filesIdleMs: 1_000 })
    const sessions = (): number[] => machines.map((s) => execFileSync('ps', ['-A', '-o', 'args='], { encoding: 'utf8' }).split('\n').filter((l) => /^\S*sftp-server /.test(l) && l.includes(`-d ${s.home}`)).length)
    // a size that is copied many at once and is read in bulk
    for (let i = 0; i < 12; i++) writeFileSync(join(dir, 'from', `f${i}`), randomBytes(400_000))
    mkdirSync(join(dir, 'shut'), { mode: 0o555 })
    const files = Array.from({ length: 12 }, (_, i) => on(a, join(dir, 'from', `f${i}`)))
    const ids: string[] = []
    for (let i = 0; i < 30; i++) {
      mkdirSync(join(dir, 'to', `${i}`))
      const from = i % 5 === 1 ? [...files, on(a, join(dir, 'from/none'))] : files
      ids.push((await start(from, on(b, i % 5 === 2 ? join(dir, 'shut') : join(dir, 'to', `${i}`)))).id)
    }
    for (const i of [3, 13, 23]) {
      await until(() => row(ids[i]).state !== 'queued', 60_000)
      await act(ids[i], 'stop')
    }
    const ends = await Promise.all(ids.map((id) => settled(id)))
    expect(ends.filter((t) => t.state === 'failed')).toHaveLength(12)
    // one on the shared connection and one on the bulk one, whatever became of the copies; and none in a while
    expect(Math.max(...sessions())).toBeLessThanOrEqual(2)
    await until(() => sessions().every((n) => n === 0))
    expect([a, b].map((s) => rig.engine['connections']['seats'].get(s.id)!.conn!.busy)).toEqual([false, false])
  })

  it('carry folders and files from one server to another, whole, with their rights and times', async () => {
    awkward(join(dir, 'from'))
    writeFileSync(join(dir, 'one file.bin'), randomBytes(2_345_678), { mode: 0o600 })
    const t = await start([on(a, join(dir, 'from')), on(a, join(dir, 'one file.bin'))], on(b, join(dir, 'to')))
    const done = await settled(t.id)
    expect(done).toMatchObject({ state: 'done', error: null, route: 'through', now: null })
    expect(print(join(dir, 'to/from'))).toEqual(print(join(dir, 'from')))
    expect([sha(join(dir, 'to/one file.bin')), statSync(join(dir, 'to/one file.bin')).mode & 0o777]).toEqual([sha(join(dir, 'one file.bin')), 0o600])
    // the second name is the same file there too
    expect(statSync(join(dir, 'to/from/big')).ino).toBe(statSync(join(dir, 'to/from/deep/big again')).ino)
    expect(done.bytes).toBeGreaterThan(5_000_000)
    expect(litter()).toEqual([])
    expect(ServersStateSchema.safeParse(rig.state()).error).toBeUndefined()
    expect((await rig.call('servers.record', { serverId: a.id })).rows.find((r) => r.act === 'transfer')).toMatchObject({ outcome: 'ok' })
    expect(await act(t.id, 'clear')).toBeNull()
    expect(rig.state().transfers).toEqual([])
  })

  it('go file by file where an end has no tar, with the same outcome', async () => {
    awkward(join(dir, 'from'))
    for (const [n, less] of [[1, b], [2, a]] as const) {
      await sftpOnly(less)
      mkdirSync(join(dir, `to${n}`))
      const done = await settled((await start([on(a, join(dir, 'from'))], on(b, join(dir, `to${n}`)))).id)
      expect(done).toMatchObject({ state: 'done', shape: 'files', error: null })
      expect(print(join(dir, `to${n}/from`))).toEqual(print(join(dir, 'from')))
      // joined into what stands there, by SFTP alone
      if (less === b) {
        writeFileSync(join(dir, 'to1/from/mine'), 'mine')
        writeFileSync(join(dir, 'to1/from/big'), 'old')
        expect(await settled((await start([on(a, join(dir, 'from/deep')), on(a, join(dir, 'from/big'))], on(b, join(dir, 'to1/from')), { clash: 'replace' })).id)).toMatchObject({ state: 'done', error: null })
        expect([sha(join(dir, 'to1/from/big')), readFileSync(join(dir, 'to1/from/mine'), 'utf8')]).toEqual([sha(join(dir, 'from/big')), 'mine'])
        rig.engine['svc'].change({ servers: rig.state().servers.map((x) => (x.id === b.id ? { ...x, facts: { ...x.facts!, os: 'Linux' } } : x)) })
      }
    }
    expect(litter()).toEqual([])
  })

  it('to Windows end at two names that are one there, on a second try too, and lose neither file', async () => {
    writeFileSync(join(dir, 'from/README'), 'big')
    writeFileSync(join(dir, 'from/readme'), 'small')
    const open = ServerSide.open.bind(ServerSide)
    const windows = vi.spyOn(ServerSide, 'open').mockImplementation(async (svc, id, signal) => Object.assign(await open(svc, id, signal), id === b.id ? { windows: async () => true } : {}))
    try {
      const t = await start([on(a, join(dir, 'from'))], on(b, join(dir, 'to')))
      const same = { state: 'failed', error: expect.stringMatching(/(README|readme) failed: two names in the folder are one on this disk\.$/) }
      expect(await settled(t.id)).toMatchObject(same)
      await act(t.id, 'resume')
      expect(await settled(t.id)).toMatchObject(same)
      expect(existsSync(join(dir, 'to/from'))).toBe(false)
      rmSync(join(dir, 'from/readme'))
      await act(t.id, 'resume')
      expect(await settled(t.id)).toMatchObject({ state: 'done', error: null })
      expect(readFileSync(join(dir, 'to/from/README'), 'utf8')).toBe('big')
    } finally {
      windows.mockRestore()
    }
  })

  it('on one server are made there, and no byte of them comes through here', async () => {
    const s = await machine()
    const l = await line(s, 0)
    const near = await rig.add('near', { ...s, port: l.port })
    awkward(join(dir, 'from'), 30_000_000)
    writeFileSync(join(dir, 'large'), randomBytes(30_000_000))
    const t = await settled((await start([on(near, join(dir, 'from')), on(near, join(dir, 'large'))], on(near, join(dir, 'to')))).id)
    expect(t).toMatchObject({ state: 'done', route: 'direct', bytes: expect.any(Number) })
    expect(print(join(dir, 'to/from'))).toEqual(print(join(dir, 'from')))
    expect(sha(join(dir, 'to/large'))).toBe(sha(join(dir, 'large')))
    expect(l.carried.up + l.carried.down).toBeLessThan(2_000_000)
    // beside itself: a second one, and never into itself
    const again = await settled((await start([on(near, join(dir, 'large')), on(near, join(dir, 'from'))], on(near, dir), { clash: 'replace' })).id)
    expect([again.state, sha(join(dir, 'large 2')), existsSync(join(dir, 'from 2/big'))]).toEqual(['done', sha(join(dir, 'large')), true])
    expect(await settled((await start([on(near, join(dir, 'from'))], on(near, join(dir, 'from/deep')))).id)).toMatchObject({ state: 'failed', error: expect.stringContaining('into itself') })
    expect(litter()).toEqual([])
  })

  it('ask when a name is taken; replace joins folders and keeps the rest, both keeps both, skip leaves it', async () => {
    mkdirSync(join(dir, 'from/site/new'), { recursive: true })
    mkdirSync(join(dir, 'to/site'), { recursive: true })
    writeFileSync(join(dir, 'from/site/index'), 'new')
    writeFileSync(join(dir, 'from/site/new/page'), 'page')
    writeFileSync(join(dir, 'from/f.txt'), 'new')
    writeFileSync(join(dir, 'to/site/index'), 'old', { mode: 0o600 })
    writeFileSync(join(dir, 'to/site/mine'), 'mine')
    writeFileSync(join(dir, 'to/f.txt'), 'old', { mode: 0o600 })
    const both = [on(a, join(dir, 'from/site')), on(a, join(dir, 'from/f.txt'))]
    const t = await settled((await start(both, on(b, join(dir, 'to')))).id)
    expect(t).toMatchObject({ state: 'clash', clashes: ['site', 'f.txt'] })
    expect(readFileSync(join(dir, 'to/f.txt'), 'utf8')).toBe('old')
    await act(t.id, 'answer', 'both')
    expect((await settled(t.id)).state).toBe('done')
    expect([readFileSync(join(dir, 'to/f 2.txt'), 'utf8'), readFileSync(join(dir, 'to/site 2/index'), 'utf8'), readFileSync(join(dir, 'to/f.txt'), 'utf8')]).toEqual(['new', 'new', 'old'])
    expect((await settled((await start(both, on(b, join(dir, 'to')), { clash: 'skip' })).id)).state).toBe('done')
    expect(readFileSync(join(dir, 'to/site/index'), 'utf8')).toBe('old')
    expect(await settled((await start(both, on(b, join(dir, 'to')), { clash: 'replace' })).id)).toMatchObject({ state: 'done', error: null })
    expect(['site/index', 'site/mine', 'site/new/page', 'f.txt'].map((f) => readFileSync(join(dir, 'to', f), 'utf8'))).toEqual(['new', 'mine', 'page', 'new'])
    expect(statSync(join(dir, 'to/f.txt')).mode & 0o777).toBe(0o600)
    // a folder is no file, and a link there leads nowhere of ours
    mkdirSync(join(dir, 'outside'))
    rmSync(join(dir, 'to/site/new'), { recursive: true })
    symlinkSync(join(dir, 'outside'), join(dir, 'to/site/new'))
    writeFileSync(join(dir, 'from/site/index'), 'newer')
    expect(await settled((await start([both[0]], on(b, join(dir, 'to')), { clash: 'replace' })).id)).toMatchObject({ state: 'failed', error: expect.stringContaining('is no folder there') })
    expect([readdirSync(join(dir, 'outside')), readFileSync(join(dir, 'to/site/index'), 'utf8')]).toEqual([[], 'new'])
  })

  it('go on after cuts at random points, and never leave half a file under the real name', async () => {
    const s = await machine()
    const t = await machine()
    const [la, lb] = [await line(s, 5), await line(t, 5)]
    const fa = await rig.add('far a', { ...s, port: la.port })
    const fb = await rig.add('far b', { ...t, port: lb.port })
    awkward(join(dir, 'from'), 25_000_000)
    for (let i = 0; i < 300; i++) writeFileSync(join(dir, 'from/deep', `small ${i}`), randomBytes(i * 37))
    const large = join(dir, 'large.bin')
    writeFileSync(large, randomBytes(60_000_000))
    const wanted = print(join(dir, 'from'))
    const copy = await start([on(fa, large), on(fa, join(dir, 'from'))], on(fb, join(dir, 'to')))
    let cuts = 0
    while (!['done', 'failed'].includes(row(copy.id).state) && cuts < 8) {
      await new Promise((r) => setTimeout(r, 60 + Math.random() * 500))
      const l = Math.random() < 0.5 ? la : lb
      l.cut()
      cuts++
      for (const f of readdirSync(join(dir, 'to'))) if (!f.startsWith('.')) expect(f === 'large.bin' ? sha(join(dir, 'to', f)) : print(join(dir, 'to', f))).toEqual(f === 'large.bin' ? sha(large) : wanted)
      await new Promise((r) => setTimeout(r, 50))
      l.heal()
      await until(() => ['done', 'failed'].includes(row(copy.id).state) || (row(copy.id).state === 'running' && row(copy.id).error === null && row(copy.id).bytes > 0), 30_000)
    }
    expect(await settled(copy.id, 90_000)).toMatchObject({ state: 'done', error: null })
    expect(cuts).toBeGreaterThan(1)
    expect(sha(join(dir, 'to/large.bin'))).toBe(sha(large))
    expect(print(join(dir, 'to/from'))).toEqual(wanted)
    expect(litter()).toEqual([])
  }, 150_000)

  it('go on when a folder is cut in the middle of a file, at either end', async () => {
    const lines2 = [await line(machines[0], 40), await line(machines[1], 40)]
    const [fa, fb] = [await rig.add('far a', { ...machines[0], port: lines2[0].port }), await rig.add('far b', { ...machines[1], port: lines2[1].port })]
    writeFileSync(join(dir, 'from/large'), randomBytes(40_000_000))
    const t = await start([on(fa, join(dir, 'from'))], on(fb, join(dir, 'to')))
    for (const l of lines2) {
      await until(() => row(t.id).error === null && row(t.id).bytes > 1_000_000)
      l.cut()
      await until(() => row(t.id).error !== null)
      expect(row(t.id)).toMatchObject({ state: 'running', error: expect.stringMatching(/dropped|Could not reach/) })
      l.heal()
      await until(() => row(t.id).error === null)
    }
    expect(await settled(t.id)).toMatchObject({ state: 'done', error: null })
    expect(print(join(dir, 'to/from'))).toEqual(print(join(dir, 'from')))
  })

  it('know their own work when the line goes just as it is put in place', async () => {
    awkward(join(dir, 'from'))
    writeFileSync(join(dir, 'one'), randomBytes(2_000_000))
    const place = ServerSide.prototype.place
    const lost = vi.spyOn(ServerSide.prototype, 'place').mockImplementation(async function (this: ServerSide, ...a) {
      await place.apply(this, a)
      if (lost.mock.calls.length < 3) throw new ServersError('dropped', { on: 'b' })
    })
    try {
      const t = await settled((await start([on(a, join(dir, 'from')), on(a, join(dir, 'one'))], on(b, join(dir, 'to')))).id)
      expect([t.state, t.error, lost.mock.calls.length]).toEqual(['done', null, 2])
    } finally {
      lost.mockRestore()
    }
    expect(readdirSync(join(dir, 'to')).sort()).toEqual(['from', 'one'])
    expect(print(join(dir, 'to/from'))).toEqual(print(join(dir, 'from')))
  })

  it('go on after the service was restarted, and after a pause', async () => {
    const far = await line(machines[1], 40)
    const fb = await rig.add('far', { ...machines[1], port: far.port })
    const large = join(dir, 'large.bin')
    writeFileSync(large, randomBytes(80_000_000))
    const t = await start([on(a, large)], on(fb, join(dir, 'to')))
    await until(() => row(t.id).bytes > 40_000_000)
    await act(t.id, 'pause')
    expect(row(t.id)).toMatchObject({ state: 'paused', bytesPerSecond: null })
    const paused = row(t.id).bytes
    await new Promise((r) => setTimeout(r, 300))
    expect([row(t.id).bytes, readdirSync(join(dir, 'to')).filter((f) => !f.startsWith('.'))]).toEqual([paused, []])
    await act(t.id, 'resume')
    await until(() => row(t.id).bytes > paused + 2_000_000)
    await rig.restart()
    expect(row(t.id).bytes).toBeGreaterThan(paused)
    expect(await settled(t.id)).toMatchObject({ state: 'done', totalBytes: 80_000_000, bytes: 80_000_000 })
    expect(sha(join(dir, 'to/large.bin'))).toBe(sha(large))
    // it went on from its part: from the start each time, 120 MB would have gone over the line
    expect(far.carried.up).toBeLessThan(115_000_000)
    expect(litter()).toEqual([])
  })

  it('start over from a part that is not the start of this file, however it came about', async () => {
    const far = await line(machines[1], 40)
    const fb = await rig.add('far', { ...machines[1], port: far.port })
    const large = join(dir, 'large.bin')
    writeFileSync(large, randomBytes(60_000_000))
    const t = await start([on(a, large)], on(fb, join(dir, 'to')))
    await until(() => row(t.id).bytes > 3_000_000)
    expect(await act(t.id, 'pause')).toMatchObject({ state: 'paused' })
    // damaged where it lies, with nothing to see from outside: only a hash tells
    const part = join(dir, 'to', readdirSync(join(dir, 'to')).find((f) => f.startsWith('.'))!)
    const bytes = readFileSync(part)
    bytes[1000] ^= 1
    writeFileSync(part, bytes)
    await act(t.id, 'resume')
    expect((await settled(t.id)).state).toBe('done')
    expect(sha(join(dir, 'to/large.bin'))).toBe(sha(large))
    // another file by the time it goes on
    const u = await start([on(a, large)], on(fb, join(dir, 'to')), { clash: 'both' })
    await until(() => row(u.id).bytes > 3_000_000)
    expect(await act(u.id, 'pause')).toMatchObject({ state: 'paused' })
    writeFileSync(large, randomBytes(50_000_000))
    await act(u.id, 'resume')
    expect((await settled(u.id)).state).toBe('done')
    expect(sha(join(dir, 'to/large 2.bin'))).toBe(sha(large))
  })

  it('stop and leave nothing behind, and a file that shrinks as it is read is never padded', async () => {
    const far = await line(machines[1], 40)
    const fb = await rig.add('far', { ...machines[1], port: far.port })
    awkward(join(dir, 'from'), 60_000_000)
    const t = await start([on(a, join(dir, 'from'))], on(fb, join(dir, 'to')))
    await until(() => row(t.id).bytes > 3_000_000)
    expect(litter().length).toBeGreaterThan(0)
    expect(await act(t.id, 'stop')).toMatchObject({ state: 'stopped' })
    await until(() => !litter().length)
    const u = await start([on(a, join(dir, 'from'))], on(fb, join(dir, 'to')))
    await until(() => row(u.id).bytes > 3_000_000)
    truncateSync(join(dir, 'from/big'), 1_000_000)
    expect((await settled(u.id)).state).toBe('done')
    expect(print(join(dir, 'to/from'))).toEqual(print(join(dir, 'from')))
  })

  it('go a few at a time on one server, and one that fails says why and can go on', async () => {
    writeFileSync(join(dir, 'x'), randomBytes(5_000_000))
    const shut = join(dir, 'shut')
    mkdirSync(shut, { mode: 0o555 })
    const no = await settled((await start([on(a, join(dir, 'x'))], on(b, shut))).id)
    expect(no).toMatchObject({ state: 'failed', error: expect.stringMatching(/^This login may not open .* on b/) })
    chmodSync(shut, 0o755)
    await act(no.id, 'resume')
    expect((await settled(no.id)).state).toBe('done')
    mkdirSync(join(dir, 'from/secret'), { mode: 0o000 })
    expect(await settled((await start([on(a, join(dir, 'from'))], on(b, join(dir, 'to')))).id)).toMatchObject({ state: 'failed', error: expect.stringMatching(/may not open .*secret on a/) })
    expect(await settled((await start([on(a, join(dir, 'none'))], on(b, join(dir, 'to')))).id)).toMatchObject({ state: 'failed', error: expect.stringContaining('is not there') })
    const many = await Promise.all(Array.from({ length: 7 }, () => start([on(a, join(dir, 'x'))], on(b, join(dir, 'to')), { clash: 'both' })))
    expect(rig.state().transfers.filter((t) => t.state === 'running').length).toBeLessThanOrEqual(3)
    for (const m of many) expect((await settled(m.id)).state).toBe('done')
    expect(readdirSync(join(dir, 'to')).filter((f) => f.startsWith('x')).length).toBe(7)
  })

  it('never go to a machine its server came to mean later, nor for a thread shut out since', async () => {
    const far = await line(machines[1], 40)
    const fb = await rig.add('far', { ...machines[1], port: far.port })
    writeFileSync(join(dir, 'x'), randomBytes(60_000_000))
    await rig.call('servers.access.set', { of: { at: 'server', id: a.id }, access: 'free' })
    await rig.call('servers.access.set', { of: { at: 'server', id: fb.id }, access: 'free' })
    const t = await start([on(a, join(dir, 'x'))], on(fb, join(dir, 'to')), {}, thread('t1'))
    await until(() => row(t.id).bytes > 1_000_000)
    await expect(rig.call('servers.transfers.act', { id: t.id, act: 'stop' }, thread('t2'))).rejects.toThrow(/^servers\/not-found/)
    await rig.call('servers.transfers.act', { id: t.id, act: 'pause' }, thread('t1'))
    await rig.call('servers.access.set', { of: { at: 'server', id: a.id }, access: 'off' })
    await act(t.id, 'resume')
    expect(await settled(t.id)).toMatchObject({ state: 'failed', error: expect.stringContaining('Agents may not use a') })
    await rig.call('servers.access.set', { of: { at: 'server', id: a.id }, access: 'free' })
    await rig.call('servers.save', { id: fb.id, patch: { port: machines[0].port } })
    await act(t.id, 'resume')
    expect(await settled(t.id)).toMatchObject({ state: 'failed', error: expect.stringContaining('points at another machine now') })
    expect(readdirSync(join(dir, 'to')).filter((f) => !f.startsWith('.'))).toEqual([])
  })

  it('take nothing of a hostile server outside the folder', async () => {
    const evil = join(dir, 'evil.tar')
    const src = join(dir, 'src')
    mkdirSync(src)
    writeFileSync(join(src, 'x'), 'pwned')
    execFileSync('tar', ['-C', src, '--transform', `s,x,../escaped,`, '-cPf', evil, 'x'])
    // its tar is a program of its own that sends what it likes
    const bin = join(dir, 'bin')
    mkdirSync(bin)
    writeFileSync(join(bin, 'tar'), `#!/bin/sh\ncase "$*" in *-x*) exec /usr/bin/tar "$@";; esac\nexec cat ${posixWord(evil)}\n`, { mode: 0o755 })
    const bad = await rig.add('bad', await machine({ config: [`SetEnv PATH=${bin}:/usr/bin:/bin`] }))
    writeFileSync(join(dir, 'from/y'), 'y')
    const t = await settled((await start([on(bad, join(dir, 'from'))], on(b, join(dir, 'to')))).id)
    expect(t).toMatchObject({ state: 'failed', error: expect.stringContaining('leads out of the folder') })
    expect([existsSync(join(dir, 'to/escaped')), existsSync(join(dir, 'escaped')), existsSync(join(dir, 'to/from'))]).toEqual([false, false, false])
  })

  it('go straight from server to server where a part lends the way, and are checked like any other', async () => {
    const s = await machine()
    const lent: string[] = []
    const pairs: ServicePart = {
      ...PARTS.find((p) => p.id === 'pairs')!,
      straight: async (fromId, toId) => {
        lent.push(`${fromId} ${toId}`)
        return { lend: false, ssh: (command) => `ssh -T -p ${s.port} -i ${posixWord(s.userKeyFile)} -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR ${s.user}@127.0.0.1 ${posixWord(command)}`, done: () => void lent.push('back') }
      }
    }
    await rig.restart({ parts: PARTS.map((p) => (p.id === 'pairs' ? pairs : p)) })
    const to = await rig.add('straight', s)
    awkward(join(dir, 'from'))
    writeFileSync(join(dir, 'one'), randomBytes(3_000_000))
    const t = await settled((await start([on(a, join(dir, 'from')), on(a, join(dir, 'one'))], on(to, join(dir, 'to')))).id)
    expect(t).toMatchObject({ state: 'done', error: null })
    expect(print(join(dir, 'to/from'))).toEqual(print(join(dir, 'from')))
    expect(sha(join(dir, 'to/one'))).toBe(sha(join(dir, 'one')))
    expect(lent).toEqual([`${a.id} ${to.id}`, 'back', `${a.id} ${to.id}`, 'back'])
  })
})
