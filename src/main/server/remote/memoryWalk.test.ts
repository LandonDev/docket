import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { build as viteBuild } from 'vite'
import type { MemoryEntry } from '@shared/contract-memory'
import { MAIN_INPUTS } from '../../../../electron.vite.config'
import { encodeProjectDir } from './memorySet'
import { MEMORY_LAG_MAX_WAIT_MS, MEMORY_LATER, MemorySync, type MemorySyncDeps } from './memorySync'
import { MemoryWalk, WALK_WORKER_RETRY_MS, localWalker, serveMemoryWalk, workerWalker, type MemoryWalker } from './memoryWalk'

/**
 * The memory sync's walk on its own thread, and what keeps an exchange off a busy host's loop (docs/box.md "Memory:
 * synced both ways", "The walk runs on a thread").
 */

let root: string
let box: string
let work: string
const T0 = Date.UTC(2026, 11, 22, 9, 0, 0)
const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
const put = (home: string, rel: string, body: string, mtime = T0): void => {
  mkdirSync(dirname(join(home, rel)), { recursive: true })
  writeFileSync(join(home, rel), body)
  utimesSync(join(home, rel), new Date(mtime), new Date(mtime))
}
const mem = (project: string, file: string): string => `.claude/projects/${encodeProjectDir(project)}/memory/${file}`
const entry = (relPath: string, body: string, mtime = T0): MemoryEntry => ({ relPath, size: Buffer.byteLength(body), sha256: sha(body), mode: 0o644, mtime })

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-memwalk-')))
  box = join(root, 'box-home')
  work = join(root, 'work')
  for (const d of [box, work]) mkdirSync(d, { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const cachePath = (): string => join(root, 'box-data', 'memory-sync', 'hash-cache.json')

/** The worker's entry alone, built once, in the shape electron-vite gives the main bundle (CommonJS, `<entry>.js`). */
const outDir = mkdtempSync(join(tmpdir(), 'tc-memwalk-out-'))
afterAll(() => rmSync(outDir, { recursive: true, force: true }))
let building: Promise<string> | null = null
const builtWorker = (): Promise<string> =>
  (building ??= viteBuild({ configFile: false, logLevel: 'warn', resolve: { alias: { '@shared': resolve('src/shared') } }, build: { ssr: true, outDir, emptyOutDir: true, rollupOptions: { external: (id) => !id.startsWith('.') && !id.startsWith('/') && !id.startsWith('@shared') && !id.includes('/src/'), input: { memoryWalkWorker: MAIN_INPUTS.memoryWalkWorker }, output: { format: 'cjs', entryFileNames: '[name].js' } } } }).then(() => join(outDir, 'memoryWalkWorker.js')))

/** A walker that counts its walks. */
const counting = (): MemoryWalker & { walks: number } => {
  const real = localWalker(cachePath())
  const out = { ...real, walks: 0, walk: (home: string) => (out.walks++, real.walk(home)) }
  return out
}

const receiver = (over: Partial<MemorySyncDeps> = {}): { sync: MemorySync; log: string[] } => {
  const log: string[] = []
  const sync = new MemorySync({
    environmentId: 'env_box',
    store: { getSetting: () => null, setSetting: () => undefined },
    peers: { get: () => undefined, all: () => [] },
    dataDir: join(root, 'box-data'),
    pathMap: () => ({ roots: {}, prefixes: {} }),
    home: () => box,
    workRoot: () => work,
    hostName: () => 'box',
    peerKind: () => 'own',
    pressure: async () => 0,
    lag: () => 0,
    log: (line) => log.push(line),
    ...over
  })
  return { sync, log }
}

let rounds = 0
const exchange = (sync: MemorySync, entries: MemoryEntry[], from = 'env_mac', home = '/Users/him', workRoot?: string) =>
  sync.handleExchange({ from, name: from, generation: `g${++rounds}`, home, ...(workRoot ? { workRoot } : {}), entries, tombstones: [] })
const finish = (sync: MemorySync, landed: Record<string, string> = {}, files: { relPath: string; body: string }[] = []) =>
  sync.handleFiles({ generation: `g${rounds}`, done: true, landed, removed: [], files: files.map((f) => ({ relPath: f.relPath, mtime: T0 + 5_000, sha256: sha(f.body), mode: 0o644, dataBase64: Buffer.from(f.body).toString('base64') })) })

describe('the walk', () => {
  it('forgets the hash of a file that is gone, and hashes again a file this host wrote though its size and time are the same', async () => {
    const rel = mem('/srv/work/shop', 'one.md')
    put(box, rel, 'one')
    const walk = new MemoryWalk(cachePath())
    expect((await walk.walk(box)).hashed).toBe(1)
    expect(walk.size).toBe(1)
    expect((await walk.walk(box)).hashed).toBe(0)
    walk.drop(join(box, rel))
    expect((await walk.walk(box)).hashed).toBe(1)
    rmSync(join(box, rel))
    expect((await walk.walk(box)).manifest.entries).toEqual([])
    expect(walk.size).toBe(0)
  })

  it('takes a drop before its first walk: the table read from disk does not bring the hash back', async () => {
    const rel = mem('/srv/work/shop', 'one.md')
    put(box, rel, 'one')
    const first = new MemoryWalk(cachePath())
    expect((await first.walk(box)).hashed).toBe(1)
    await first.close()
    const second = new MemoryWalk(cachePath())
    second.drop(join(box, rel))
    expect((await second.walk(box)).hashed).toBe(1)
    expect((await second.walk(box)).hashed).toBe(0)
  })

  it('on its thread says only `same` when a walk found what the last one found, and sends the walk again after a change', async () => {
    put(box, mem('/srv/work/shop', 'one.md'), 'one')
    const port = new EventEmitter() as EventEmitter & { postMessage(message: unknown): void }
    const answers = new Map<number, (answer: Record<string, unknown>) => void>()
    port.postMessage = (message) => answers.get((message as { id: number }).id)?.(message as Record<string, unknown>)
    serveMemoryWalk(port, cachePath())
    let id = 0
    const walk = (): Promise<Record<string, unknown>> =>
      new Promise((done) => {
        answers.set(++id, done)
        port.emit('message', { id, op: 'walk', home: box })
      })
    const first = await walk()
    expect(first).toMatchObject({ ok: true, same: false, hashed: 1 })
    expect((first.manifest as { entries: unknown[] }).entries).toHaveLength(1)
    const second = await walk()
    expect(second).toMatchObject({ ok: true, same: true, hashed: 0 })
    expect(second.manifest).toBeUndefined()
    expect(second.walked).toBeUndefined()
    put(box, mem('/srv/work/shop', 'two.md'), 'two')
    const third = await walk()
    expect(third).toMatchObject({ ok: true, same: false, hashed: 1 })
    expect((third.manifest as { entries: unknown[] }).entries).toHaveLength(2)
    // A drop's file is read again, and the walk that finds the same bytes is the same walk.
    port.emit('message', { op: 'drop', real: join(box, mem('/srv/work/shop', 'two.md')) })
    expect(await walk()).toMatchObject({ ok: true, same: true, hashed: 1 })
  })

  it('walks in the host\'s own thread when its worker cannot start, and says so once', async () => {
    put(box, mem('/srv/work/shop', 'one.md'), 'one')
    const log: string[] = []
    const walker = workerWalker(cachePath(), join(root, 'no-such-worker.js'), (line) => log.push(line))
    expect((await walker.walk(box)).manifest.entries).toHaveLength(1)
    expect((await walker.walk(box)).manifest.entries).toHaveLength(1)
    expect(await walker.readState(join(root, 'none.json'))).toBeNull()
    expect(log).toHaveLength(1)
    expect(log[0]).toMatch(/^the walk runs on the host's own thread \(.+\); a worker thread is tried again in 3 min$/)
    await walker.close()
  })

  it('tries a new worker after the hold, which starts from the hash table this thread wrote', async () => {
    for (let i = 0; i < 40; i++) put(box, mem('/srv/work/shop', `note-${i}.md`), `note ${i}`)
    const built = await builtWorker()
    // No worker file yet: the thread cannot start, as on a host out of memory or tasks.
    const file = join(root, 'worker', 'memoryWalkWorker.js')
    const log: string[] = []
    let now = 1_000
    const walker = workerWalker(cachePath(), file, (line) => log.push(line), { now: () => now })
    try {
      expect((await walker.walk(box)).hashed).toBe(40)
      now += WALK_WORKER_RETRY_MS - 1
      expect((await walker.walk(box)).hashed).toBe(0)
      expect(log).toHaveLength(1)
      // The pressure has passed and the hold is over: the next walk is a worker's, and it reads no file again.
      cpSync(dirname(built), dirname(file), { recursive: true })
      now += 1
      const first = await walker.walk(box)
      expect(first.hashed).toBe(0)
      expect(first.manifest.entries).toHaveLength(40)
      expect(log).toEqual([expect.stringContaining('a worker thread is tried again in 3 min'), 'the walk is back on its worker thread'])
      // It is the worker that answers now: an unchanged walk is the manifest already held.
      const second = await walker.walk(box)
      expect(second.manifest).toBe(first.manifest)
      walker.drop(join(box, mem('/srv/work/shop', 'note-1.md')))
      expect((await walker.walk(box)).hashed).toBe(1)
      expect(log).toHaveLength(2)
    } finally {
      await walker.close()
    }
  }, 120_000)

  it('waits twice as long after each failure in a row, and after the last try stays in the host\'s own thread', async () => {
    put(box, mem('/srv/work/shop', 'one.md'), 'one')
    const log: string[] = []
    let now = 0
    const walker = workerWalker(cachePath(), join(root, 'no-such-worker.js'), (line) => log.push(line), { now: () => now, retryMs: 60_000, retries: 2 })
    const walk = async (): Promise<number> => (await walker.walk(box)).manifest.entries.length
    expect(await walk()).toBe(1)
    expect(log).toEqual([expect.stringContaining('tried again in 1 min')])
    now += 59_999
    expect(await walk()).toBe(1)
    expect(log).toHaveLength(1)
    now += 1
    expect(await walk()).toBe(1)
    expect(log[1]).toContain('tried again in 2 min')
    now += 60_000
    expect(await walk()).toBe(1)
    expect(log).toHaveLength(2)
    now += 60_000
    expect(await walk()).toBe(1)
    expect(log[2]).toMatch(/^the walk's worker thread failed 3 times in a row \(.+\): the walk stays on the host's own thread until a restart$/)
    // No more tries, however long it runs; each walk still answers.
    for (let i = 0; i < 3; i++) {
      now += 24 * 3_600_000
      expect(await walk()).toBe(1)
    }
    expect(log).toHaveLength(3)
    await walker.close()
  })

  it('is an entry of the main bundle, and the built entry walks as a worker thread', async () => {
    expect(MAIN_INPUTS.memoryWalkWorker).toBe(resolve('src/main/server/remote/memoryWalkWorker.ts'))
    expect(readFileSync(resolve('src/main/server/remote/memorySync.ts'), 'utf8')).toContain("outFile('main', 'memoryWalkWorker.js')")
    const built = await builtWorker()
    expect(existsSync(built)).toBe(true)
    for (let i = 0; i < 40; i++) put(box, mem('/srv/work/shop', `note-${i}.md`), `note ${i}`)
    const log: string[] = []
    const walker = workerWalker(cachePath(), built, (line) => log.push(line))
    try {
      const first = await walker.walk(box)
      expect(first.hashed).toBe(40)
      expect(first.manifest.entries).toHaveLength(40)
      expect(first.manifest.entries[0]).toMatchObject({ sha256: sha('note 0'), size: 6 })
      expect(first.walked.get(mem('/srv/work/shop', 'note-0.md'))).toMatchObject({ size: 6, ino: statSync(join(box, mem('/srv/work/shop', 'note-0.md'))).ino })
      // Nothing changed: the worker says `same`, and the host keeps the very manifest it has.
      const second = await walker.walk(box)
      expect(second.hashed).toBe(0)
      expect(second.manifest).toBe(first.manifest)
      expect(second.walked).toBe(first.walked)
      put(box, mem('/srv/work/shop', 'note-0.md'), 'note 0, edited', T0 + 1000)
      const third = await walker.walk(box)
      expect(third.hashed).toBe(1)
      expect(third.manifest.entries[0]).toMatchObject({ sha256: sha('note 0, edited') })
      walker.drop(join(box, mem('/srv/work/shop', 'note-1.md')))
      expect((await walker.walk(box)).hashed).toBe(1)
      mkdirSync(join(root, 'box-data', 'memory-sync'), { recursive: true })
      writeFileSync(join(root, 'box-data', 'memory-sync', 'state.json'), JSON.stringify({ version: 1, peers: { env_a: { files: { 'a.md': { remote: 'r', local: 'l' } } } }, tombstones: { 'gone.md': { at: 5 } } }))
      expect(await walker.readState(join(root, 'box-data', 'memory-sync', 'state.json'))).toEqual({ tombstones: { 'gone.md': { at: 5 } }, peers: { env_a: '{"files":{"a.md":{"remote":"r","local":"l"}}}' } })
      expect(log).toEqual([])
    } finally {
      await walker.close()
    }
  }, 120_000)
})

describe('an exchange on a busy host', () => {
  it('is turned away while the loop is behind, and taken once its computer has been turned away for 15 minutes', async () => {
    put(box, mem(join(work, 'shop'), 'one.md'), 'one')
    let now = T0
    let lag = 80
    const { sync } = receiver({ lag: () => lag, now: () => now })
    await expect(exchange(sync, [])).rejects.toThrow(`${MEMORY_LATER}: the host is busy (its loop is 80 ms behind)`)
    now += MEMORY_LAG_MAX_WAIT_MS - 1
    await expect(exchange(sync, [])).rejects.toThrow(MEMORY_LATER)
    now += 1
    expect((await exchange(sync, [])).push).toHaveLength(1)
    // It was taken a moment ago: its next one waits again, another computer's is taken, and a quiet loop takes any.
    await expect(exchange(sync, [])).rejects.toThrow(MEMORY_LATER)
    expect((await exchange(sync, [], 'env_other')).push).toHaveLength(1)
    lag = 10
    expect((await exchange(sync, [])).push).toHaveLength(1)
  })

  it('walks once in a round that changes nothing here, and again only after a round that landed a file', async () => {
    const rel = mem(join(work, 'shop'), 'one.md')
    put(box, rel, 'one')
    const walker = counting()
    const { sync } = receiver({ walker })
    const mine = entry(mem('/Users/him/IdeaProjects/shop', 'one.md'), 'one')
    await exchange(sync, [mine])
    expect(await finish(sync)).toMatchObject({ files: 1, written: 0 })
    expect(walker.walks).toBe(1)
    // The driver has a new file: it lands here, and the count after it is a walk's.
    const theirs = mem('/Users/him/IdeaProjects/shop', 'two.md')
    expect((await exchange(sync, [mine, entry(theirs, 'two')])).pull).toEqual([theirs])
    expect(await finish(sync, {}, [{ relPath: theirs, body: 'two' }])).toMatchObject({ files: 2, written: 1 })
    expect(walker.walks).toBe(3)
  })

  it('uses a walk this young for the next exchange where the host says so, never one from before a file landed here', async () => {
    put(box, mem(join(work, 'shop'), 'one.md'), 'one')
    const plain = counting()
    const each = receiver({ walker: plain }).sync
    await exchange(each, [])
    await exchange(each, [])
    expect(plain.walks).toBe(2)

    const walker = counting()
    const { sync } = receiver({ walker, walkReuseMs: 60_000, dataDir: join(root, 'box-data-2') })
    await exchange(sync, [], 'env_a')
    await exchange(sync, [], 'env_b')
    expect(walker.walks).toBe(1)
    const theirs = mem('/Users/him/IdeaProjects/shop', 'two.md')
    await exchange(sync, [entry(theirs, 'two')], 'env_a')
    expect(walker.walks).toBe(1)
    // The landing ends the reuse: the count after it is a walk, and so is the next exchange's.
    expect(await finish(sync, {}, [{ relPath: theirs, body: 'two' }])).toMatchObject({ files: 2, written: 1 })
    expect(walker.walks).toBe(2)
    expect((await exchange(sync, [], 'env_b')).push).toHaveLength(2)
    expect(walker.walks).toBe(2)
  })

  it('makes one walk of the walks asked for before it starts', async () => {
    put(box, mem(join(work, 'shop'), 'one.conflict-mac-20261222T090000.md'), 'one')
    const walker = counting()
    const { sync } = receiver({ walker })
    const [a, b, c] = await Promise.all([sync.conflicts(), sync.conflicts(), sync.conflicts()])
    expect(a).toHaveLength(1)
    expect(b).toEqual(a)
    expect(c).toEqual(a)
    expect(walker.walks).toBe(1)
  })

  it('writes its state only when a round changed it, and keeps another computer\'s ledger as it was read after a restart', async () => {
    const rel = mem(join(work, 'shop'), 'one.md')
    put(box, rel, 'one')
    const statePath = join(root, 'box-data', 'memory-sync', 'state.json')
    const inode = (): number => statSync(statePath).ino
    const state = (): { peers: Record<string, { files: Record<string, unknown> }> } => JSON.parse(readFileSync(statePath, 'utf8'))
    const theirs = entry(mem('/Users/him/IdeaProjects/shop', 'one.md'), 'one')
    const first = receiver().sync
    await exchange(first, [theirs], 'env_a')
    const written = inode()
    expect(state().peers.env_a.files[rel]).toEqual({ remote: sha('one'), local: sha('one') })
    // The same round again changes nothing: the file is not written.
    await exchange(first, [theirs], 'env_a')
    await finish(first)
    expect(inode()).toBe(written)
    await exchange(first, [theirs], 'env_b')
    expect(inode()).not.toBe(written)
    first.close()

    // After a restart only the computer that syncs is parsed; the other's ledger is written back as it was read.
    const second = receiver().sync
    const before = inode()
    await exchange(second, [theirs], 'env_a')
    expect(inode()).toBe(before)
    put(box, mem(join(work, 'shop'), 'two.md'), 'two')
    await exchange(second, [theirs, entry(mem('/Users/him/IdeaProjects/shop', 'two.md'), 'two')], 'env_a')
    expect(inode()).not.toBe(before)
    expect(Object.keys(state().peers.env_a.files)).toHaveLength(2)
    expect(state().peers.env_b.files[rel]).toEqual({ remote: sha('one'), local: sha('one') })
  })
})

describe('a computer whose work root is its home', () => {
  const PC = 'C:\\Users\\tc'
  const pcMem = (file: string): string => `.claude/projects/C--Users-tc-shop/memory/${file}`

  it('has its project folder paired with the project under this host\'s work root: the next round sends nothing back and makes no second folder', async () => {
    const rel = mem(join(work, 'shop'), 'one.md')
    put(box, rel, 'one')
    const { sync } = receiver()
    const first = await exchange(sync, [], 'env_pc', PC, PC)
    expect(first.push.map((f) => f.relPath)).toEqual([rel])
    await finish(sync, { [rel]: sha('one') })
    // The PC landed it under its own name for the project, and lists it from now on.
    for (let round = 0; round < 2; round++) {
      const next = await exchange(sync, [entry(pcMem('one.md'), 'one')], 'env_pc', PC, PC)
      expect(next.push).toEqual([])
      expect(next.pull).toEqual([])
      await finish(sync)
    }
    expect(existsSync(join(box, '.claude/projects', encodeProjectDir(join(box, 'shop'))))).toBe(false)
    // The PC's own new note lands in the project under the work root. In its text a project's path lands under the
    // work root, and what lives in a home (a hook, a config) under the home.
    const mine = pcMem('pc-note.md')
    const body = 'Build in C:\\Users\\tc\\shop\\src. The hook is C:\\Users\\tc\\.claude\\hooks\\x.sh, the config C:\\Users\\tc\\.codex\\config.toml, bun C:\\Users\\tc\\.bun\\bin\\bun.\n'
    expect((await exchange(sync, [entry(pcMem('one.md'), 'one'), entry(mine, body)], 'env_pc', PC, PC)).pull).toEqual([mine])
    await finish(sync, {}, [{ relPath: mine, body }])
    expect(readFileSync(join(box, mem(join(work, 'shop'), 'pc-note.md')), 'utf8')).toBe(`Build in ${work}/shop/src. The hook is ${box}/.claude/hooks/x.sh, the config ${box}/.codex/config.toml, bun ${box}/.bun/bin/bun.\n`)
    // The skills store's map reads this object's public map, which keeps the home reading (skills/skillText.ts).
    expect(sync.translationFor(PC, PC)).toEqual({ roots: {}, prefixes: { 'C:/Users/tc': box } })
  })

  it('sends and takes a checkout whose name starts like a system folder, and asks its own work root about a name that could be either', async () => {
    // `public-site` is a checkout: read as the folder Public/site of the home, the box held its memory back from the PC.
    const rel = mem(join(work, 'public-site'), 'one.md')
    put(box, rel, 'one')
    mkdirSync(join(work, 'Desktop-site'))
    const { sync } = receiver()
    expect((await exchange(sync, [], 'env_pc', PC, PC)).push.map((f) => f.relPath)).toEqual([rel])
    await finish(sync, { [rel]: sha('one') })
    // The PC's notes: one in `public-site`, one in a checkout the box has as `Desktop-site`, one on the real Desktop.
    const pcDir = (enc: string, file: string): string => `.claude/projects/C--Users-tc-${enc}/memory/${file}`
    const theirs = [entry(pcDir('public-site', 'one.md'), 'one'), entry(pcDir('public-site', 'two.md'), 'two'), entry(pcDir('Desktop-site', 'three.md'), 'three'), entry(pcDir('Desktop-shots', 'four.md'), 'four')]
    const answer = await exchange(sync, theirs, 'env_pc', PC, PC)
    expect(answer.push).toEqual([])
    expect(answer.pull.sort()).toEqual(theirs.slice(1).map((e) => e.relPath).sort())
    await finish(sync, {}, [{ relPath: theirs[1]!.relPath, body: 'two' }, { relPath: theirs[2]!.relPath, body: 'three' }, { relPath: theirs[3]!.relPath, body: 'four' }])
    expect(readFileSync(join(box, mem(join(work, 'public-site'), 'two.md')), 'utf8')).toBe('two')
    expect(readFileSync(join(box, mem(join(work, 'Desktop-site'), 'three.md')), 'utf8')).toBe('three')
    expect(readFileSync(join(box, mem(join(box, 'Desktop', 'shots'), 'four.md')), 'utf8')).toBe('four')
    expect(existsSync(join(box, '.claude/projects', encodeProjectDir(join(box, 'public-site'))))).toBe(false)
  })

  // chmod does not keep root out of a folder.
  it.skipIf(process.getuid?.() === 0)('never reads a work root it cannot list as holding no checkouts: the last listing stands in, and with none the round fails', async () => {
    mkdirSync(join(work, 'Desktop-site'))
    const pcDir = (file: string): string => `.claude/projects/C--Users-tc-Desktop-site/memory/${file}`
    const paired = (file: string): string => join(box, mem(join(work, 'Desktop-site'), file))
    const { sync } = receiver()
    // A work root that is not there has no checkouts, and the round goes on.
    const none = receiver({ workRoot: () => join(root, 'no-such-work'), dataDir: join(root, 'box-data-none') }).sync
    expect((await exchange(none, [entry(pcDir('zero.md'), 'zero')], 'env_pc', PC, PC)).pull).toEqual([pcDir('zero.md')])
    expect((await exchange(sync, [entry(pcDir('one.md'), 'one')], 'env_pc', PC, PC)).pull).toEqual([pcDir('one.md')])
    await finish(sync, {}, [{ relPath: pcDir('one.md'), body: 'one' }])
    expect(readFileSync(paired('one.md'), 'utf8')).toBe('one')
    chmodSync(work, 0o000)
    try {
      // The listing fails: the one read a round ago stands in, and the note lands in the checkout's folder again.
      const theirs = [entry(pcDir('one.md'), 'one'), entry(pcDir('two.md'), 'two')]
      expect((await exchange(sync, theirs, 'env_pc', PC, PC)).pull).toEqual([pcDir('two.md')])
      await finish(sync, {}, [{ relPath: pcDir('two.md'), body: 'two' }])
      expect(readFileSync(paired('two.md'), 'utf8')).toBe('two')
      // A host that has read no listing yet fails the round: nothing is paired by guess.
      const fresh = receiver({ dataDir: join(root, 'box-data-fresh') }).sync
      await expect(exchange(fresh, theirs, 'env_pc', PC, PC)).rejects.toThrow(/the work root .* could not be listed/)
      chmodSync(work, 0o755)
      expect((await exchange(fresh, theirs, 'env_pc', PC, PC)).pull).toEqual([])
    } finally {
      chmodSync(work, 0o755)
    }
    expect(existsSync(join(box, '.claude/projects', encodeProjectDir(join(box, 'Desktop', 'site'))))).toBe(false)
  })

  it('is not sent a file whose path there is another file\'s: two folders here that are one folder there cross once, not every round', async () => {
    // What the box held on 2026-12-22: each project under its work root, and again under its home.
    for (const base of [work, box]) for (const file of ['one.md', 'two.md']) put(box, mem(join(base, 'shop'), file), file)
    const { sync, log } = receiver()
    const theirs = [entry(pcMem('one.md'), 'one.md'), entry(pcMem('two.md'), 'two.md')]
    for (let round = 0; round < 3; round++) {
      const answer = await exchange(sync, theirs, 'env_pc', PC, PC)
      expect(answer.push).toEqual([])
      expect(answer.pull).toEqual([])
      expect(answer.remove).toEqual([])
      await finish(sync)
    }
    expect(log.filter((line) => line.includes('not sent'))).toEqual(['env_pc: 2 files here are not sent: there each would land on the path of another file (two folders here are one folder there)'])
    // An edit to the paired file still crosses.
    put(box, mem(join(work, 'shop'), 'one.md'), 'one, edited', T0 + 60_000)
    expect((await exchange(sync, theirs, 'env_pc', PC, PC)).push.map((f) => f.relPath)).toEqual([mem(join(work, 'shop'), 'one.md')])
  })
})
