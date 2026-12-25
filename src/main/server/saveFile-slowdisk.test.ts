import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { configure, type ServiceView } from 'aliax-core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AccountsSnapshot } from '@shared/accounts'
import { AccountsService } from './accounts'
import { HeadroomStore } from './headroom'
import { flushLaunchFacts, keepLaunchFactsIn, readLaunchFact, writeLaunchFact } from './launchFacts'

/** A disk whose renames take `ms`, on the loop or off it, counting each kind by file. */
const disk = vi.hoisted(() => ({ ms: 0, onLoop: [] as string[], offLoop: [] as string[] }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const renameSync = (from: string, to: string): void => {
    disk.onLoop.push(to)
    if (disk.ms) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, disk.ms)
    fs.renameSync(from, to)
  }
  return { ...fs, renameSync, default: { ...fs, renameSync } }
})
vi.mock('node:fs/promises', async (original) => {
  const promises = await original<typeof import('node:fs/promises')>()
  const fs = await vi.importActual<typeof import('node:fs')>('node:fs')
  return {
    ...promises,
    // Real files, done in the call: the clock of the four-minute test is a fake one.
    mkdir: async (path: string, opts: { recursive: true }) => fs.mkdirSync(path, opts),
    writeFile: async (path: string, text: string) => fs.writeFileSync(path, text),
    rename: async (from: string, to: string) => {
      disk.offLoop.push(to)
      if (disk.ms) await new Promise((resolve) => setTimeout(resolve, disk.ms))
      fs.renameSync(from, to)
    }
  }
})

let dir: string
let headroomFile: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-save-slow-'))
  headroomFile = join(dir, 'headroom.json')
  keepLaunchFactsIn(() => dir)
  Object.assign(disk, { ms: 0, onLoop: [], offLoop: [] })
})
afterEach(() => {
  vi.useRealTimers()
  keepLaunchFactsIn(null)
  rmSync(dir, { recursive: true, force: true })
})

const answer = (store: HeadroomStore, account: string): void =>
  store.observe({ service: 'claude-code', account, model: null, status: 200, headers: new Headers() })

it('the routing memory and a launch fact keep the loop free while the disk takes 2 s', async () => {
  const store = new HeadroomStore({ environmentId: 'box', file: headroomFile })
  disk.ms = 2_000
  const delay = monitorEventLoopDelay({ resolution: 10 })
  delay.enable()
  answer(store, 'a')
  writeLaunchFact('slow', 1, 'kept')
  await vi.waitFor(() => {
    expect(readLaunchFact('slow', 1)).toBe('kept')
    expect(Object.keys(JSON.parse(readFileSync(headroomFile, 'utf8')).hosts.box)).toEqual(['claude-code:a'])
  }, { timeout: 12_000, interval: 50 })
  delay.disable()
  console.log(`worst loop delay ${Math.round(delay.max / 1e6)} ms`)
  expect(delay.max / 1e6).toBeLessThan(100)
}, 20_000)

it('four busy minutes rename neither file on the loop, and write the accounts picture once a minute', async () => {
  configure({ dataDir: join(dir, 'vault'), secrets: { mode: 'fileKey' }, fetch: async () => { throw new Error('unexpected network') } })
  vi.useFakeTimers()
  const store = new HeadroomStore({ environmentId: 'box', file: headroomFile })
  let name = 'first'
  const accounts = new AccountsService({
    vaultPresent: () => true, locked: () => false, owner: () => 'temp-code', now: () => Date.now(),
    listServices: async () => [{ id: 'claude-code', profiles: [{ name, createdAt: 0, active: true }] }] as ServiceView[],
    pinned: () => null, headroom: () => store, usage: async () => [], markStale: () => {}
  })
  for (let second = 0; second < 240; second++) {
    answer(store, 'a')
    if (second % 7 === 0) {
      name = `account-${second}`
      await accounts.rebuildNow()
    }
    await vi.advanceTimersByTimeAsync(1_000)
  }
  accounts.stop()
  const count = (all: string[], file: string): number => all.filter((path) => path.endsWith(file)).length
  const [routing, picture] = ['headroom.json', 'accounts.json'].map((file) => ({ onLoop: count(disk.onLoop, file), offLoop: count(disk.offLoop, file) }))
  console.log('renames in 240 s', JSON.stringify({ routing, picture }))
  expect([routing.onLoop, picture.onLoop]).toEqual([0, 0])
  expect(routing.offLoop).toBeGreaterThan(30)
  expect(picture.offLoop).toBe(4)
  // Quit keeps what the minute held back.
  flushLaunchFacts()
  expect(readLaunchFact<AccountsSnapshot>('accounts', 1)?.providers.claude.profiles.map((p) => p.name)).toEqual([name])
})
