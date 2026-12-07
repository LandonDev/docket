import { afterEach, beforeEach, expect, it } from 'vitest'
import { configure, type ServiceView, type UsageWindow } from 'aliax-core'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AccountsService } from './accounts'
import { HeadroomStore, type HeadroomSnapshot } from './headroom'
import { HeadroomSnapshotSchema } from '@shared/contract-m3a'
import { observingLimit, resetUnread } from './usageSamples'

/**
 * "Fable is out until 3:10 PM" must be true (src/shared/limitStrip.ts): the
 * time the host gives is the reset of the windows that are full, and with it
 * goes when the host last read them from the provider, so a reader can say
 * "about" for an old read. A cache or a failed poll is no read.
 */

let vaultDir: string
beforeEach(() => {
  vaultDir = mkdtempSync(join(tmpdir(), 'tc-opens-vault-'))
  configure({ dataDir: vaultDir, secrets: { mode: 'fileKey' }, fetch: async () => { throw new Error('unexpected network') } })
})
afterEach(() => rmSync(vaultDir, { recursive: true, force: true }))

const NOW = 1_800_000_000_000
const HOUR = 3_600_000
const WEEK = 7 * 24 * HOUR
const FABLE = 'claude-fable-5-2'
const OPUS = 'claude-opus-5-5'

function host(accounts = ['a']) {
  let now = NOW
  const windows = new Map<string, UsageWindow[]>()
  const headroom = new HeadroomStore({ environmentId: 'box', now: () => now })
  const svc = new AccountsService({
    vaultPresent: () => true, locked: () => false, owner: () => 'temp-code', now: () => now,
    listServices: async () => [{ id: 'claude-code', profiles: accounts.map((name, i) => ({ name, createdAt: 0, active: i === 0 })) }] as ServiceView[],
    pinned: () => null, headroom: () => headroom,
    usage: async sid => (sid === 'claude-code' ? accounts.map(name => ({ profileName: name, windows: windows.get(name) ?? [] })) : []),
    markStale: () => {}
  })
  return {
    svc, headroom,
    advance: (ms: number) => { now += ms },
    at: () => now,
    /** What aliax-core does on a fresh poll: each window's sample, then the whole answer. */
    poll: (account: string, answer: UsageWindow[]) => {
      windows.set(account, answer)
      for (const w of answer) svc.observeFreshWindow('claude-code', account, w)
      svc.observeFreshAnswer('claude-code', account, answer.map(w => w.label))
    },
    /** A report that came from a cache: the windows, with no sample behind them. */
    cached: (account: string, answer: UsageWindow[]) => { windows.set(account, answer) }
  }
}

const spent = (fableReset: number): UsageWindow[] => [
  { label: '5h', usedPercent: 10 },
  { label: 'Weekly', usedPercent: 60, resetsAt: NOW + WEEK },
  { label: 'Fable', usedPercent: 100, resetsAt: fableReset }
]

it('gives the reset of the full window, and when it was read', async () => {
  const h = host()
  await h.svc.list()
  h.poll('a', spent(NOW + 3 * HOUR))
  await h.svc.rebuildNow()
  expect(h.svc.opensRead('claude', FABLE)).toEqual({ at: NOW + 3 * HOUR, asOf: NOW })
  expect(h.svc.opensAt('claude', FABLE)).toBe(NOW + 3 * HOUR)
  // Only Fable is out: Opus has room, so nothing is waited for.
  expect(h.svc.opensRead('claude', OPUS)).toBeNull()
  h.svc.stop()
})

it('keeps the read where it was while polls answer from a cache, and moves it on a fresh one', async () => {
  const h = host()
  await h.svc.list()
  h.poll('a', spent(NOW + 3 * HOUR))
  await h.svc.rebuildNow()
  h.advance(40 * 60_000)
  await h.svc.rebuildNow()
  expect(h.svc.opensRead('claude', FABLE)).toEqual({ at: NOW + 3 * HOUR, asOf: NOW })
  h.poll('a', spent(NOW + 3 * HOUR))
  await h.svc.rebuildNow()
  expect(h.svc.opensRead('claude', FABLE)).toEqual({ at: NOW + 3 * HOUR, asOf: NOW + 40 * 60_000 })
  h.svc.stop()
})

it('has no date for a window no host has read from the provider', async () => {
  const h = host()
  await h.svc.list()
  h.cached('a', spent(NOW + 3 * HOUR))
  await h.svc.rebuildNow()
  expect(h.svc.opensRead('claude', FABLE)).toEqual({ at: NOW + 3 * HOUR, asOf: null })
  h.svc.stop()
})

it('is the soonest account, with that account\'s own read', async () => {
  const h = host(['a', 'b'])
  await h.svc.list()
  h.poll('a', spent(NOW + 5 * HOUR))
  h.advance(60_000)
  h.poll('b', spent(NOW + 2 * HOUR))
  await h.svc.rebuildNow()
  expect(h.svc.opensRead('claude', FABLE)).toEqual({ at: NOW + 2 * HOUR, asOf: NOW + 60_000 })
  h.svc.stop()
})

it('says nothing once the reset has passed or an account has room', async () => {
  const h = host(['a', 'b'])
  await h.svc.list()
  h.poll('a', spent(NOW + HOUR))
  h.poll('b', spent(NOW + 2 * HOUR))
  await h.svc.rebuildNow()
  expect(h.svc.opensAt('claude', FABLE)).toBe(NOW + HOUR)
  // A window past its reset is spent no more (the Nov 25 fix): account a has room, with no new poll.
  h.advance(HOUR + 1)
  expect(h.svc.opensRead('claude', FABLE)).toBeNull()
  expect(h.svc.hasRoom('claude', FABLE, 'a')).toBe(true)
  h.svc.stop()
})

it('does not lend a newer sample\'s date to a reset the report still holds from before', async () => {
  const h = host()
  await h.svc.list()
  h.poll('a', spent(NOW + 3 * HOUR))
  await h.svc.rebuildNow()
  h.advance(30 * 60_000)
  // A fresh sample names another reset; the snapshot has not caught up with it yet.
  h.svc.observeFreshWindow('claude-code', 'a', { label: 'Fable', usedPercent: 100, resetsAt: NOW + 5 * HOUR })
  expect(h.svc.opensRead('claude', FABLE)).toEqual({ at: NOW + 3 * HOUR, asOf: null })
  await h.svc.rebuildNow()
  expect(h.svc.opensRead('claude', FABLE)).toEqual({ at: NOW + 5 * HOUR, asOf: NOW + 30 * 60_000 })
  h.svc.stop()
})

it('reads a cooldown the gateway set itself as exact, with one stamp from read to read', async () => {
  const h = host()
  await h.svc.list()
  h.poll('a', [{ label: '5h', usedPercent: 10 }, { label: 'Weekly', usedPercent: 60, resetsAt: NOW + WEEK }])
  await h.svc.rebuildNow()
  h.headroom.observe({ service: 'claude-code', account: 'a', model: FABLE, status: 429, quotaWindow: null, headers: new Headers({ 'retry-after': '120' }) })
  h.advance(1000)
  const first = h.svc.opensRead('claude', FABLE)
  // Never old to a reader (now - asOf is not past any threshold), and the same thirty seconds on: no push for nothing.
  expect(first).toEqual({ at: NOW + 120_000, asOf: NOW + 120_000 })
  h.advance(30_000)
  expect(h.svc.opensRead('claude', FABLE)).toEqual(first)
  h.svc.stop()
})

it('a limit that names no reset keeps the reset the host knows, with its date: an older cached one never replaces it nor reads as fresh', async () => {
  const h = host()
  await h.svc.list()
  h.poll('a', spent(NOW + 5 * HOUR))
  await h.svc.rebuildNow()
  h.advance(40 * 60_000)
  // What aliax-core fires for a 429 that says only "Fable is full": the window at 100% with the older reset its cache holds.
  h.svc.observeFreshWindow('claude-code', 'a', { label: 'Fable', usedPercent: 100, resetsAt: NOW + 3 * HOUR }, { resetUnread: true })
  await h.svc.rebuildNow()
  expect(h.svc.opensRead('claude', FABLE)).toEqual({ at: NOW + 5 * HOUR, asOf: NOW })
  // A real read after it moves both.
  h.advance(60_000)
  h.poll('a', spent(NOW + 6 * HOUR))
  await h.svc.rebuildNow()
  expect(h.svc.opensRead('claude', FABLE)).toEqual({ at: NOW + 6 * HOUR, asOf: NOW + 41 * 60_000 })
  h.svc.stop()
})

it('a limit that names no reset, with no read on file, dates nothing', async () => {
  const h = host()
  await h.svc.list()
  h.cached('a', spent(NOW + 3 * HOUR))
  h.svc.observeFreshWindow('claude-code', 'a', { label: 'Fable', usedPercent: 100, resetsAt: NOW + 3 * HOUR }, { resetUnread: true })
  await h.svc.rebuildNow()
  expect(h.svc.opensRead('claude', FABLE)).toEqual({ at: NOW + 3 * HOUR, asOf: null })
  h.svc.stop()
})

it('a limit that names no reset borrows no date from a sample that carried no clock', async () => {
  const h = host()
  await h.svc.list()
  // The last real read of Fable said how much was used and named no reset.
  h.poll('a', [{ label: '5h', usedPercent: 10 }, { label: 'Weekly', usedPercent: 60, resetsAt: NOW + WEEK }, { label: 'Fable', usedPercent: 50 }])
  await h.svc.rebuildNow()
  h.advance(60_000)
  h.svc.observeFreshWindow('claude-code', 'a', { label: 'Fable', usedPercent: 100, resetsAt: NOW + 3 * HOUR }, { resetUnread: true })
  await h.svc.rebuildNow()
  // The cache's reset stands, since nothing better is known, and it is undated: a reader says "about".
  expect(h.svc.opensRead('claude', FABLE)).toEqual({ at: NOW + 3 * HOUR, asOf: null })
  h.svc.stop()
})

it('marks the sample the core fires inside a limit with no reset, and only that one', async () => {
  const { accounts } = await import('aliax-core')
  const observeLimit = accounts.observeLimit
  const seen: boolean[] = []
  configure({ dataDir: vaultDir, secrets: { mode: 'fileKey' }, fetch: async () => { throw new Error('unexpected network') }, hooks: { onUsageSample: () => void seen.push(resetUnread()) } })
  const limit = { window: { model: 'Fable' } } as const
  observingLimit(limit, () => observeLimit('claude-code', 'a', limit))
  const dated = { window: { model: 'Fable' }, resetsAt: NOW + HOUR } as const
  observingLimit(dated, () => observeLimit('claude-code', 'a', dated))
  expect(seen).toEqual([true, false])
  expect(resetUnread()).toBe(false)
  // A throw inside leaves no mark behind.
  expect(() => observingLimit(limit, () => { throw new Error('boom') })).toThrow('boom')
  expect(resetUnread()).toBe(false)
})

it('marks it where both gateway modes call the core: the in-process control', async () => {
  const { InProcessControl } = await import('./gatewayControl')
  const seen: boolean[] = []
  configure({ dataDir: vaultDir, secrets: { mode: 'fileKey' }, fetch: async () => { throw new Error('unexpected network') }, hooks: { onUsageSample: () => void seen.push(resetUnread()) } })
  const control = new InProcessControl({})
  control.observeLimit('claude-code', 'a', { window: { model: 'Fable' } })
  control.observeLimit('claude-code', 'a', { window: { model: 'Fable' }, resetsAt: NOW + HOUR })
  expect(seen).toEqual([true, false])
})

it('a reset a peer read later, arriving late, stands over the one a resetless limit kept', async () => {
  const h = host()
  await h.svc.list()
  h.poll('a', spent(NOW + 3 * HOUR))
  await h.svc.rebuildNow()
  // The Mac reads a later reset a minute on; the box hears of it only after its own 429.
  const mac = new HeadroomStore({ environmentId: 'mac', now: () => NOW + 60_000 })
  mac.observeUsage('claude-code', 'a', { label: 'Fable', usedPercent: 100, resetsAt: NOW + 5 * HOUR })
  h.advance(2 * 60_000)
  h.svc.observeFreshWindow('claude-code', 'a', { label: 'Fable', usedPercent: 100, resetsAt: NOW + 3 * HOUR }, { resetUnread: true })
  await h.svc.rebuildNow()
  expect(h.svc.opensRead('claude', FABLE)).toEqual({ at: NOW + 3 * HOUR, asOf: NOW })
  h.headroom.merge('mac', HeadroomSnapshotSchema.parse(JSON.parse(JSON.stringify(mac.own()))) as HeadroomSnapshot)
  await h.svc.rebuildNow()
  // Still full by the box's newer word, and until the Mac's reset, with the Mac's date.
  expect(h.svc.opensRead('claude', FABLE)).toEqual({ at: NOW + 5 * HOUR, asOf: NOW + 60_000 })
  expect(h.svc.hasRoom('claude', FABLE, 'a')).toBe(false)
  h.svc.stop()
})

it('a late read whose reset had passed before the window was seen full again names no reset, and grants no room', async () => {
  const h = host()
  await h.svc.list()
  h.poll('a', spent(NOW + 3 * HOUR))
  await h.svc.rebuildNow()
  // The Mac read a reset one minute away; the box's 429 comes two minutes later, after that reset, and says full.
  const mac = new HeadroomStore({ environmentId: 'mac', now: () => NOW + 30_000 })
  mac.observeUsage('claude-code', 'a', { label: 'Fable', usedPercent: 100, resetsAt: NOW + 60_000 })
  h.advance(2 * 60_000)
  h.svc.observeFreshWindow('claude-code', 'a', { label: 'Fable', usedPercent: 100, resetsAt: NOW + 3 * HOUR }, { resetUnread: true })
  h.headroom.merge('mac', HeadroomSnapshotSchema.parse(JSON.parse(JSON.stringify(mac.own()))) as HeadroomSnapshot)
  await h.svc.rebuildNow()
  expect(h.svc.hasRoom('claude', FABLE, 'a')).toBe(false)
  expect(h.svc.opensRead('claude', FABLE)).toBeNull()
  h.svc.stop()
})
