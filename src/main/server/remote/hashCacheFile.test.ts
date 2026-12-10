import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { HashEntry } from './harnessSet'
import { PersistedHashCache } from './hashCacheFile'
import { MemorySync } from './memorySync'

let root = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hash-cache-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const NOW = 1_800_000_000_000
const entry = (over: Partial<HashEntry> = {}): HashEntry => ({ size: 3, mtimeMs: NOW - 60_000, ino: 7, dev: 1, sha: 'a'.repeat(64), ...over })
const cacheAt = (path: string, maxEntries?: number) => new PersistedHashCache(path, { now: () => NOW, saveAfterMs: 60_000, maxEntries })

describe('the persisted hash cache', () => {
  it('reads a missing, corrupt or foreign file as empty', async () => {
    const path = join(root, 'hash-cache.json')
    for (const text of [null, '{not json', JSON.stringify({ version: 99, entries: { '/a': entry() } }), JSON.stringify({ version: 1, entries: 5 })]) {
      if (text !== null) writeFileSync(path, text)
      const cache = cacheAt(path)
      await cache.load()
      expect(cache.size).toBe(0)
    }
  })

  it('keeps its entries across a restart', async () => {
    const path = join(root, 'sub', 'hash-cache.json')
    const first = cacheAt(path)
    await first.load()
    first.set('/a', entry())
    first.set('/b', entry({ native: true, ino: 8 }))
    await first.close()
    const second = cacheAt(path)
    await second.load()
    expect(second.get('/a')).toEqual(entry())
    expect(second.get('/b')).toEqual(entry({ native: true, ino: 8 }))
    expect(readdirNames(join(root, 'sub'))).toEqual(['hash-cache.json'])
  })

  it('drops a malformed entry and leaves out a file changed within two seconds of the save', async () => {
    const path = join(root, 'hash-cache.json')
    writeFileSync(path, JSON.stringify({ version: 1, entries: { '/ok': entry(), '/nodev': { ...entry(), dev: undefined }, '/badsha': entry({ sha: 'xyz' }) } }))
    const cache = cacheAt(path)
    await cache.load()
    expect(cache.size).toBe(1)
    cache.set('/racy', entry({ mtimeMs: NOW - 500 }))
    await cache.save()
    expect(Object.keys(JSON.parse(readFileSync(path, 'utf8')).entries)).toEqual(['/ok'])
  })

  it('prefers what was set before its read finished', async () => {
    const path = join(root, 'hash-cache.json')
    writeFileSync(path, JSON.stringify({ version: 1, entries: { '/a': entry() } }))
    const cache = cacheAt(path)
    const loading = cache.load()
    cache.set('/a', entry({ sha: 'b'.repeat(64) }))
    await loading
    expect(cache.get('/a')?.sha).toBe('b'.repeat(64))
  })

  it('writes nothing past its bound', async () => {
    const path = join(root, 'hash-cache.json')
    const cache = cacheAt(path, 2)
    for (const key of ['/a', '/b', '/c']) cache.set(key, entry())
    await cache.save()
    expect(existsSync(path)).toBe(false)
  })

  it('keeps only what a walk asked about', async () => {
    const cache = cacheAt(join(root, 'hash-cache.json'))
    cache.set('/gone', entry())
    cache.set('/kept', entry())
    const walk = cache.walking()
    walk.cache.get('/kept')
    walk.cache.set('/new', entry())
    walk.done()
    expect([cache.get('/gone'), !!cache.get('/kept'), !!cache.get('/new')]).toEqual([undefined, true, true])
  })
})

const readdirNames = (dir: string): string[] => readdirSync(dir).sort()

describe('a memory walk', () => {
  const FILES = 200
  let home = ''
  const receiver = () =>
    new MemorySync({
      environmentId: 'env_box',
      store: { getSetting: () => null, setSetting: () => undefined },
      peers: { get: () => undefined, all: () => [] },
      dataDir: join(root, 'data'),
      pathMap: () => ({ roots: {}, prefixes: {} }),
      home: () => home,
      hostName: () => 'box',
      log: () => undefined,
      pressure: async () => 0
    } as never)
  const timings = () => ({ statMs: 0, hashMs: 0, hashed: 0, files: 0, hashWork: <T>(run: () => Promise<T>) => run() })
  const walk = async (sync: MemorySync) => {
    const t = timings()
    await (sync as unknown as { manifest(home: string, t: unknown): Promise<unknown> }).manifest(home, t)
    return t.hashed
  }

  beforeEach(() => {
    home = join(root, 'home')
    const old = new Date(Date.now() - 3_600_000)
    for (let d = 0; d < FILES / 10; d++) {
      const dir = join(home, '.claude/projects', `-p${d}`, 'memory')
      mkdirSync(dir, { recursive: true })
      for (let f = 0; f < 10; f++) {
        const file = join(dir, `note-${f}.md`)
        writeFileSync(file, `# ${d}.${f}\n`)
        utimesSync(file, old, old)
      }
    }
  })

  it('hashes nothing again after a restart', async () => {
    const first = receiver()
    expect(await walk(first)).toBe(FILES)
    expect(await walk(first)).toBe(0)
    first.close()
    await (first as unknown as { cache: PersistedHashCache }).cache.close()
    expect(await walk(receiver())).toBe(0)
  })

  it('drops only the landed path when a landing comes during a walk', async () => {
    const sync = receiver()
    const landed = join(home, '.claude/projects/-p3/memory/note-4.md')
    const scan = walk(sync)
    while (!(sync as unknown as { droppedInScan: unknown }).droppedInScan) await new Promise((resolve) => setImmediate(resolve))
    await (sync as unknown as { dropHash(path: string): Promise<void> }).dropHash(landed)
    expect(await scan).toBe(FILES)
    expect(await walk(sync)).toBe(1)
  })
})
