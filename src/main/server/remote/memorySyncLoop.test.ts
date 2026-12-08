import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { MemoryEntry } from '@shared/contract-memory'
import { listMemory } from './memorySet'
import { MEMORY_EXCHANGE_MAX_ENTRIES, MEMORY_LATER, MemorySync, type MemorySyncDeps } from './memorySync'

/**
 * A memory exchange never holds the host's loop (docs/box.md "Memory: synced both ways"). On 2026-12-07 one held the
 * box's loop 27.5 s, in JavaScript and in disk waits, at a load of 100: it checked every file the driver sent with
 * four synchronous file calls. Here every synchronous file call costs a millisecond of the thread, as on a loaded
 * disk, and the exchange of 20,000 files must leave no block of 100 ms.
 */

const slow = { on: false, calls: 0 }
vi.mock('node:fs', async (orig) => {
  const real = (await orig()) as typeof import('node:fs')
  const held = <F extends (...args: never[]) => unknown>(fn: F): F =>
    ((...args: never[]) => {
      if (slow.on) {
        slow.calls++
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1)
      }
      return fn(...args)
    }) as F
  const out: Record<string, unknown> = { ...real }
  for (const name of ['existsSync', 'statSync', 'lstatSync', 'realpathSync', 'writeFileSync', 'renameSync', 'mkdirSync', 'chmodSync', 'utimesSync', 'unlinkSync', 'readFileSync', 'readdirSync', 'rmSync', 'rmdirSync'] as const) out[name] = held(real[name] as never)
  Object.assign(out.realpathSync as object, { native: held(real.realpathSync.native as never) })
  return { ...out, default: out }
})

const FILES = 20_000
let root = ''
let home = ''
let entries: MemoryEntry[] = []

const receiver = (over: Partial<MemorySyncDeps> = {}): MemorySync =>
  new MemorySync({
    environmentId: 'env_box',
    store: { getSetting: () => null, setSetting: () => undefined },
    peers: { get: () => undefined, all: () => [] },
    dataDir: join(root, 'data'),
    pathMap: () => ({ roots: {}, prefixes: {} }),
    home: () => home,
    hostName: () => 'box',
    log: () => undefined,
    pressure: async () => 0,
    ...over
  })

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'memory-loop-'))
  home = join(root, 'home')
  // 2,000 projects of ten notes each, as the box keeps (2,010 project dirs on 2026-12-07).
  for (let d = 0; d < FILES / 10; d++) {
    const dir = join(home, '.claude/projects', `-srv-agents-work-p${d}`, 'memory')
    mkdirSync(dir, { recursive: true })
    for (let f = 0; f < 10; f++) writeFileSync(join(dir, f === 0 ? 'MEMORY.md' : `note-${f}.md`), `# ${d}.${f}\n`)
  }
  // The driver has every file, each changed a minute later there: every one is asked for.
  entries = (await listMemory(home)).entries.map((e) => ({ ...e, sha256: (e.sha256[0] === 'a' ? 'b' : 'a') + e.sha256.slice(1), mtime: e.mtime + 60_000 }))
}, 300_000)

afterAll(() => rmSync(root, { recursive: true, force: true }))

const exchange = (sync: MemorySync, list = entries, from = 'env_mac') =>
  sync.handleExchange({ from, name: 'mac', generation: `g-${from}`, home: '/Users/him', entries: list, tombstones: [] } as never)

describe('a memory exchange', () => {
  it('leaves the loop no block of 100 ms over 20,000 files on a slow disk', async () => {
    const sync = receiver()
    let longest = 0
    let last = performance.now()
    const beat = setInterval(() => {
      const now = performance.now()
      longest = Math.max(longest, now - last)
      last = now
    }, 5)
    slow.on = true
    slow.calls = 0
    try {
      const answer = await exchange(sync)
      expect(answer.pull).toHaveLength(FILES)
    } finally {
      slow.on = false
      clearInterval(beat)
      // The block still under way when the work ends has had no beat after it: counted here.
      longest = Math.max(longest, performance.now() - last)
    }
    expect(slow.calls).toBe(0)
    expect(longest).toBeLessThan(100)
  }, 300_000)

  it('asks a second driver to come back later while one is under way', async () => {
    const sync = receiver()
    const first = exchange(sync, entries.slice(0, 100), 'env_mac')
    await expect(exchange(sync, entries.slice(0, 100), 'env_pc')).rejects.toThrow(MEMORY_LATER)
    await first
    await expect(exchange(sync, entries.slice(0, 100), 'env_pc')).resolves.toBeTruthy()
  }, 60_000)

  it('waits while the disk or memory is under pressure', async () => {
    await expect(exchange(receiver({ pressure: async () => 72.5 }), entries.slice(0, 10))).rejects.toThrow(`${MEMORY_LATER}: the disk or memory is under pressure (72.5%)`)
  })

  it(`takes no more than ${MEMORY_EXCHANGE_MAX_ENTRIES} files`, async () => {
    const many = Array.from({ length: MEMORY_EXCHANGE_MAX_ENTRIES + 1 }, (_, i) => ({ ...entries[0], relPath: `.claude/plans/p${i}.md` }))
    await expect(exchange(receiver(), many)).rejects.toThrow(`over the ${MEMORY_EXCHANGE_MAX_ENTRIES}`)
  })
})
