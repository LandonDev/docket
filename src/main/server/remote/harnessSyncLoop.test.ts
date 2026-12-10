import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { HarnessEntry } from '@shared/contract-harness'
import { HARNESS_LATER, HARNESS_MAX_ENTRIES, HarnessSync, type HarnessSyncDeps } from './harnessSync'
import { sha256 } from './harnessSet'

/**
 * A harness sync never holds the host's loop (docs/box.md "Harness config: newest file wins, through the box"). The receiver
 * checked every file the Mac listed with synchronous file calls (its real path twice, whether it is still as it
 * landed), as the memory exchange did before it held the box's loop 27.5 s on 2026-12-07. Here every synchronous
 * file call costs a millisecond of the thread, as on a loaded disk, and a manifest of 20,000 files must leave no
 * block of 100 ms.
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
const SENDER_HOME = '/Users/him'
let root = ''
let home = ''
let entries: HarnessEntry[] = []

const receiver = (over: Partial<HarnessSyncDeps> = {}): HarnessSync =>
  new HarnessSync({
    environmentId: 'env_box',
    store: { getSetting: () => null, setSetting: () => undefined },
    peers: { get: () => undefined, all: () => [] },
    dataDir: join(root, 'data'),
    defaultEnabled: false,
    home: () => home,
    log: () => undefined,
    pressure: async () => 0,
    ...over
  })

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'harness-loop-'))
  home = join(root, 'home')
  // A plugin marketplace of 20,000 files, every one landed before and still as it landed.
  const files: Record<string, unknown> = {}
  const store: [string, Buffer][] = []
  const tx = sha256(JSON.stringify(receiver().translationFor(SENDER_HOME)))
  for (let d = 0; d < FILES / 20; d++) {
    const dir = join(home, '.claude/plugins/marketplaces', `m${d}`)
    mkdirSync(dir, { recursive: true })
    for (let f = 0; f < 20; f++) {
      const relPath = `.claude/plugins/marketplaces/m${d}/f${f}.md`
      const data = Buffer.from(`# ${d}.${f}\n`)
      writeFileSync(join(home, relPath), data, { mode: 0o644 })
      const st = statSync(join(home, relPath))
      const sha = sha256(data)
      files[relPath] = { src: sha, landed: sha, size: st.size, mtimeMs: st.mtimeMs, mode: 0o644, tx, from: 'env_mac', home: SENDER_HOME, at: Math.floor(st.mtimeMs), seq: 1 }
      store.push([sha, data])
      entries.push({ relPath, size: st.size, sha256: sha, mode: 0o644, mtime: Math.floor(st.mtimeMs) })
    }
  }
  // Each file as the Mac sent it, kept by the box (C3), so none is asked for again.
  mkdirSync(join(root, 'data', 'harness-sync', 'store'), { recursive: true })
  for (const [sha, data] of store) writeFileSync(join(root, 'data', 'harness-sync', 'store', sha), data)
  writeFileSync(join(root, 'data', 'harness-sync', 'ledger.json'), JSON.stringify({ version: 2, epoch: 'e1', seq: 1, files, claude: {} }))
}, 300_000)

afterAll(() => rmSync(root, { recursive: true, force: true }))

const manifest = (sync: HarnessSync, list = entries, generation = 'g1') => sync.handleManifest({ from: 'env_mac', home: SENDER_HOME, generation, entries: list })

describe('a harness sync', () => {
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
      const answer = await manifest(sync)
      expect(answer.need).toEqual([])
      expect(answer.remove).toEqual([])
    } finally {
      slow.on = false
      clearInterval(beat)
      // The block still under way when the work ends has had no beat after it: counted here.
      longest = Math.max(longest, performance.now() - last)
    }
    expect(slow.calls).toBe(0)
    expect(longest).toBeLessThan(100)
  }, 300_000)

  it('asks a second sender to come back later while one is under way', async () => {
    const sync = receiver()
    const first = manifest(sync, entries.slice(0, 50), 'g-a')
    await expect(manifest(sync, entries.slice(0, 50), 'g-b')).rejects.toThrow(HARNESS_LATER)
    await first
  })

  it('waits while the disk or memory is under pressure', async () => {
    await expect(manifest(receiver({ pressure: async () => 55 }), entries.slice(0, 5))).rejects.toThrow(`${HARNESS_LATER}: the disk or memory is under pressure (55%)`)
  })

  it(`takes no more than ${HARNESS_MAX_ENTRIES} files`, async () => {
    const many = Array.from({ length: HARNESS_MAX_ENTRIES + 1 }, (_, i) => ({ ...entries[0], relPath: `.claude/commands/c${i}.md` }))
    await expect(manifest(receiver(), many)).rejects.toThrow(`over the ${HARNESS_MAX_ENTRIES}`)
  })
})
