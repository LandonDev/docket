import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { adapter, configure, vault } from 'aliax-core'
import { accessExpiry, hasRefresh, refreshFingerprint, type ApplyOutcome, type Transfer } from 'aliax-core/sync'
import type { ServerPush } from '@shared/contract'
import type { SessionMeta } from '@shared/events'
import { AccountsService } from '../accounts'
import { AccountSync, HOME_PREFIX, TOMBSTONES_KEY, TOMBSTONE_TTL_MS, type ConfirmAnswer, type PullAnswer } from './accountSync'

// No Keychain in tests: the adapters' live reads say "not signed in".
vi.mock('aliax-core/keychain', () => ({
  readPassword: async () => {
    throw new Error('no keychain in tests')
  },
  writePassword: async () => {}
}))

const HOUR = 3_600_000
const claudeBlob = (exp: number, refresh: string | null = `R${exp}`): string =>
  JSON.stringify({ keychain: JSON.stringify({ claudeAiOauth: { accessToken: `T${exp}`, ...(refresh ? { refreshToken: refresh } : {}), expiresAt: exp } }), oauthAccount: { accountUuid: 'u1' } })
const tokensOf = (blob: string): Record<string, unknown> => JSON.parse(JSON.parse(blob).keychain).claudeAiOauth

/** A peer link as the sync sees it: connected, answering what the test scripts. */
function fakeLink(id: string, name = id) {
  const link = {
    id,
    env: { id, name },
    connected: true,
    lastSyncAt: null as number | null,
    lastError: null as string | null,
    request: vi.fn(async (_method: string, _params?: unknown): Promise<unknown> => ({ transfers: [] }))
  }
  return link
}
type FakeLink = ReturnType<typeof fakeLink>

function memoryStore() {
  const rows = new Map<string, string>()
  return {
    getSetting: (key: string) => rows.get(key) ?? null,
    setSetting: (key: string, value: string | null) => {
      if (value === null) rows.delete(key)
      else rows.set(key, value)
    }
  }
}

let dataDir = ''
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'tc-account-sync-'))
  // The Codex CLI's directory, empty unless a test signs it in (aliax-core's adapter reads $CODEX_HOME).
  process.env.CODEX_HOME = join(dataDir, 'codex-home')
})
afterEach(() => {
  delete process.env.CODEX_HOME
  rmSync(dataDir, { recursive: true, force: true })
})

const codexJwt = (exp: number): string => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(exp / 1000) })).toString('base64url')}.s`
const codexBlob = (refresh: string, exp = Date.now() + 86_400_000): string => JSON.stringify({ tokens: { access_token: codexJwt(exp), refresh_token: refresh, id_token: 'id', account_id: 'acct' }, last_refresh: 'now' })
const fpOf = (t: Transfer): string | null => refreshFingerprint(t.service, t.blob)
/** The receiver's ok for a handoff, as aliax-core answers it: the fingerprint of the grant it saved. */
const landedOk = (t: Transfer, owner: string | null = t.profile.owner): ApplyOutcome => ({ ok: true, name: t.profile.name, saved: true, owner, expiresAt: t.expiresAt, refreshFingerprint: fpOf(t) })

function host(environmentId: string, links: FakeLink[], extra: Partial<ConstructorParameters<typeof AccountSync>[0]> = {}) {
  const store = memoryStore()
  const nudge = vi.fn()
  const sync = new AccountSync({
    environmentId,
    store,
    peers: { get: (id) => links.find((l) => l.id === id) as never, all: () => links as never },
    nudge,
    log: () => {},
    liveAccountId: async () => null,
    activate: vi.fn(async () => {}),
    ...extra
  })
  // The core's vault hooks reach the sync the way aliax.ts wires them in the app.
  configure({
    dataDir,
    fetch: async (url) => {
      throw new Error(`unexpected fetch ${url}`)
    },
    secrets: { mode: 'fileKey', path: join(dataDir, 'vault.key') },
    environmentId,
    hooks: { onSecretSaved: sync.onSecretSaved, askOwner: sync.askOwner }
  })
  return { sync, store, nudge }
}

const transfer = (mode: Transfer['mode'], owner: string | null, blob: string, profile: Partial<Transfer['profile']> = {}): Transfer => ({
  service: 'claude-code',
  mode,
  profile: { name: 'a@x', accountId: 'u1', email: 'a@x', createdAt: 1, static: false, owner, ...profile },
  blob,
  expiresAt: accessExpiry('claude-code', blob)
})

describe('AccountSync as a host', () => {
  it('routes a new synced account before acknowledging the push', async () => {
    const accounts = new AccountsService({ usage: async () => [], live: async () => null, owner: () => null })
    const refreshNow = vi.fn(() => accounts.rebuildNow())
    const { sync } = host('env_pc', [], { refreshNow })
    const pickable = vi.fn()
    accounts.onPickable(pickable)
    const meta = { provider: 'claude', model: 'claude-opus-5-5' } as SessionMeta
    const expiresAt = Date.now() + 2 * HOUR
    const copy = transfer('access', null, claudeBlob(expiresAt, null), { static: true })
    try {
      await accounts.list()
      expect(accounts.routeFor(meta, null).route).toBeNull()
      pickable.mockClear()

      expect(await sync.handlePush('env_mac', copy)).toMatchObject({ ok: true, saved: true })
      expect(accounts.routeFor(meta, null).route).toEqual({ account: 'a@x', pin: false })
      expect(pickable).toHaveBeenCalledOnce()

      const renewal = { ...copy, blob: claudeBlob(expiresAt + HOUR, null) }
      expect(await sync.handlePush('env_mac', renewal)).toMatchObject({ ok: true, saved: true })
      expect(refreshNow).toHaveBeenCalledOnce()
    } finally {
      accounts.stop()
      sync.close()
    }
  })

  it('a sync that adds an account answers once the child has it, while an unrelated usage ask has not ended', async () => {
    let endAsk: () => void = () => {}
    const held = new Promise<[]>((resolve) => (endAsk = () => resolve([])))
    let forced = 0
    let asks = 0
    const accounts = new AccountsService({ usage: async (_id, force) => (asks++, force ? (forced++, held) : []), live: async () => null, owner: () => null })
    // As index.ts wires the push's refresh: the routing rebuild, then the gateway child's copy, which it reads from the vault.
    const published: string[][] = []
    const refreshNow = async (): Promise<void> => {
      await accounts.routeNow()
      published.push(vault.profiles('claude-code').map((p) => p.name))
    }
    const { sync } = host('env_pc', [], { refreshNow })
    const expiresAt = Date.now() + 2 * HOUR
    const names = (): string[] => accounts.snapshot().providers.claude.profiles.map((p) => p.name)
    try {
      expect(await sync.handlePush('env_mac', transfer('access', null, claudeBlob(expiresAt, null), { static: true }))).toMatchObject({ ok: true, saved: true })
      // His Refresh (or a failover's proof) asks the provider and the answer is slow.
      const refreshing = accounts.refresh('claude')
      await vi.waitFor(() => expect(forced).toBe(1))
      const asked = asks
      const other = JSON.stringify({ keychain: JSON.stringify({ claudeAiOauth: { accessToken: 'T2', expiresAt } }), oauthAccount: { accountUuid: 'u2' } })
      expect(await sync.handlePush('env_mac', transfer('access', null, other, { name: 'c@x', accountId: 'u2', email: 'c@x', static: true }))).toMatchObject({ ok: true, saved: true })
      // Answered with the ask still open, and with no usage ask of its own: the child has the account and routing knows it.
      expect(forced).toBe(1)
      expect(asks).toBe(asked)
      expect(published.at(-1)).toContain('c@x')
      expect(names()).toEqual(expect.arrayContaining(['a@x', 'c@x']))
      // The slow ask ends: its older picture never takes the new account away.
      endAsk()
      await refreshing
      expect(names()).toEqual(expect.arrayContaining(['a@x', 'c@x']))
    } finally {
      endAsk()
      accounts.stop()
      sync.close()
    }
  }, 15_000)

  it('a handoff lands provisionally with the fingerprint of what it saved, becomes the live sign-in on the release; an access copy lands stripped', async () => {
    const activate = vi.fn(async () => {})
    const { sync, nudge } = host('env_box', [], { activate })
    const later = Date.now() + 2 * HOUR
    const sent = transfer('handoff', 'env_box', claudeBlob(later))
    // A handoff that names no id is refused: its release could not be told from a stale one.
    expect(await sync.handlePush('env_mac', sent)).toEqual({ ok: false, reason: 'stale' })
    expect(await sync.handlePush('env_mac', sent, 'H1')).toEqual(landedOk(sent, 'env_mac'))
    await new Promise((r) => setTimeout(r, 10))
    // The row still names the sender: nothing here refreshes or uses the grant until the sender says it stripped its copy.
    expect(activate).not.toHaveBeenCalled()
    expect(vault.profiles('claude-code')[0]).toMatchObject({ owner: 'env_mac', static: false })
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'a@x')!)).toBe(true)
    const released = { service: 'claude-code' as const, accountId: 'u1', handoffId: 'H1', refreshFingerprint: fpOf(sent)! }
    expect(sync.handleReleased('env_other', released)).toEqual({ ok: false, reason: 'stale' })
    expect(sync.handleReleased('env_mac', { ...released, accountId: 'u9' })).toEqual({ ok: false, reason: 'unknown-account' })
    // A release that names another handoff, or another grant, is stale and changes nothing.
    expect(sync.handleReleased('env_mac', { ...released, handoffId: 'H0' })).toEqual({ ok: false, reason: 'stale' })
    expect(sync.handleReleased('env_mac', { ...released, refreshFingerprint: 'deadbeef' })).toEqual({ ok: false, reason: 'stale' })
    expect(sync.handleReleased('env_mac', { service: 'claude-code', accountId: 'u1' })).toEqual({ ok: false, reason: 'stale' })
    expect(vault.profiles('claude-code')[0]).toMatchObject({ owner: 'env_mac' })
    expect(sync.handleReleased('env_mac', released)).toEqual({ ok: true })
    await vi.waitFor(() => expect(activate).toHaveBeenCalledWith('claude-code', 'a@x', expect.any(String)), { timeout: 10_000, interval: 10 })
    expect(vault.profiles('claude-code')[0]).toMatchObject({ owner: 'env_box', static: false })
    expect(sync.handleReleased('env_mac', released)).toEqual({ ok: true })
    expect(nudge).toHaveBeenCalled()
    expect(await sync.handlePush('env_other', transfer('handoff', 'env_someone', claudeBlob(later)), 'H2')).toEqual({ ok: false, reason: 'not-for-us' })
    // An access copy that carries a refresh token is refused outright (admission.ts), never quietly stripped.
    expect(await sync.handlePush('env_mac', transfer('access', 'env_mac', claudeBlob(later + 1, 'R2'), { name: 'b@x', accountId: 'u2', email: 'b@x' }))).toEqual({ ok: false, reason: 'unknown-account' })
    expect(vault.profiles('claude-code').some((p) => p.name === 'b@x')).toBe(false)
    expect(await sync.handlePush('env_mac', transfer('access', 'env_mac', claudeBlob(later + 1, null), { name: 'b@x', accountId: 'u2', email: 'b@x' }))).toMatchObject({ ok: true, saved: true, owner: 'env_mac', refreshFingerprint: null })
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'b@x')!)).toBe(false)
  })

  it('in the legacy stretch a Mac one release behind hands off and releases with no id, as before', async () => {
    const { sync } = host('env_box', [], { handoffIdRequired: () => false })
    const sent = transfer('handoff', 'env_box', claudeBlob(Date.now() + 2 * HOUR))
    expect(await sync.handlePush('env_mac', sent)).toMatchObject({ ok: true, saved: true })
    expect(sync.handleReleased('env_mac', { service: 'claude-code', accountId: 'u1' })).toEqual({ ok: true })
    expect(vault.profiles('claude-code')[0]).toMatchObject({ owner: 'env_box' })
  })

  it('in the legacy stretch an old Mac\'s takeover confirm names no id and still settles', async () => {
    const { sync } = host('env_box', [], { releaseTimeoutMs: 60_000, handoffIdRequired: () => false })
    vault.upsertProfile('claude-code', { name: 'mine', accountId: 'u1', createdAt: 1, owner: 'env_box' })
    vault.saveSecret('claude-code', 'mine', claudeBlob(Date.now() + 2 * HOUR))
    const [t] = (await sync.handlePull('env_mac', { service: 'claude-code', name: 'mine', takeOver: true })).transfers
    expect(sync.handleConfirm('env_mac', { service: 'claude-code', accountId: 'u1', refreshFingerprint: fpOf(t)! })).toEqual({ ok: true })
    expect(sync.handleConfirm('env_mac', { service: 'claude-code', accountId: 'u1', refreshFingerprint: fpOf(t)!, handoffId: 'x' })).toEqual({ ok: true })
  })

  it('an older handoff onto an access-only copy is refused as stale and changes nothing', async () => {
    const { sync } = host('env_box', [])
    const later = Date.now() + 2 * HOUR
    vault.upsertProfile('claude-code', { name: 'a@x', accountId: 'u1', createdAt: 1, owner: 'env_mac' })
    vault.saveSecret('claude-code', 'a@x', claudeBlob(later, null))
    expect(await sync.handlePush('env_mac', transfer('handoff', 'env_box', claudeBlob(later - HOUR)), 'H1')).toEqual({ ok: false, reason: 'stale' })
    expect(vault.profiles('claude-code')[0]).toMatchObject({ owner: 'env_mac' })
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'a@x')!)).toBe(false)
    expect(sync.handleReleased('env_mac', { service: 'claude-code', accountId: 'u1', handoffId: 'H1' })).toEqual({ ok: false, reason: 'stale' })
  })

  it('a pull answers access copies of what this host owns or holds statically; takeOver hands the grant out and strips only on the taker\'s confirm', async () => {
    const { sync } = host('env_box', [], { releaseTimeoutMs: 60_000 })
    const later = Date.now() + 2 * HOUR
    vault.upsertProfile('claude-code', { name: 'mine', accountId: 'u1', createdAt: 1, owner: 'env_box' })
    vault.saveSecret('claude-code', 'mine', claudeBlob(later))
    vault.upsertProfile('claude-code', { name: 'theirs', accountId: 'u2', createdAt: 1, owner: 'env_mac' })
    vault.saveSecret('claude-code', 'theirs', claudeBlob(later, null))
    vault.upsertProfile('claude-code', { name: 'stat', accountId: 'u3', createdAt: 1, static: true })
    vault.saveSecret('claude-code', 'stat', JSON.stringify({ keychain: JSON.stringify({ claudeAiOauth: { accessToken: 'OAT', expiresAt: later } }), oauthAccount: {}, tokenKind: 'static' }))
    const { transfers } = await sync.handlePull('env_mac', {})
    expect(transfers.map((t) => [t.profile.name, t.mode, t.profile.owner, hasRefresh('claude-code', t.blob)])).toEqual([
      ['mine', 'access', 'env_box', false],
      ['stat', 'access', null, false]
    ])
    const pulled = await sync.handlePull('env_mac', { service: 'claude-code', name: 'mine', takeOver: true })
    const taken = pulled.transfers
    const handoffId = pulled.handoffId!
    expect(handoffId).toMatch(/^[\w-]{16}$/)
    expect(taken).toHaveLength(1)
    expect(taken[0]).toMatchObject({ mode: 'handoff', profile: { owner: 'env_mac' } })
    expect(hasRefresh('claude-code', taken[0].blob)).toBe(true)
    // Handed out, not given up: the grant is still refreshed here until the taker confirms it saved it.
    expect(vault.profiles('claude-code').find((p) => p.name === 'mine')).toMatchObject({ owner: 'env_box' })
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'mine')!)).toBe(true)
    expect(sync.handleConfirm('env_other', { service: 'claude-code', accountId: 'u1', refreshFingerprint: fpOf(taken[0])! })).toEqual({ ok: false, reason: 'not-released' })
    expect(sync.handleConfirm('env_mac', { service: 'claude-code', accountId: 'u1', refreshFingerprint: fpOf(taken[0])! })).toEqual({ ok: false, reason: 'stale' })
    expect(sync.handleConfirm('env_mac', { service: 'claude-code', accountId: 'u1', refreshFingerprint: fpOf(taken[0])!, handoffId: 'another' })).toEqual({ ok: false, reason: 'stale' })
    expect(sync.handleConfirm('env_mac', { service: 'claude-code', accountId: 'u1', refreshFingerprint: 'deadbeefdeadbeef', handoffId })).toEqual({ ok: false, reason: 'fingerprint' })
    expect(sync.handleConfirm('env_mac', { service: 'claude-code', accountId: 'u9', refreshFingerprint: 'x' })).toEqual({ ok: false, reason: 'unknown-account' })
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'mine')!)).toBe(true)
    expect(sync.handleConfirm('env_mac', { service: 'claude-code', accountId: 'u1', refreshFingerprint: fpOf(taken[0])!, handoffId })).toEqual({ ok: true })
    expect(vault.profiles('claude-code').find((p) => p.name === 'mine')).toMatchObject({ owner: 'env_mac' })
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'mine')!)).toBe(false)
    expect(vault.profiles('claude-code').find((p) => p.name === 'mine')?.releasedAt).toBeUndefined()
    // The same confirm again (its answer was lost) is still ok by the commit record; one naming no handoff is not.
    expect(sync.handleConfirm('env_mac', { service: 'claude-code', accountId: 'u1', refreshFingerprint: fpOf(taken[0])!, handoffId })).toEqual({ ok: true })
    expect(sync.handleConfirm('env_mac', { service: 'claude-code', accountId: 'u1', refreshFingerprint: fpOf(taken[0])! })).toEqual({ ok: false, reason: 'stale' })
    expect((await sync.handlePull('env_mac', { service: 'claude-code', name: 'mine', takeOver: true })).transfers).toEqual([])
  })

  it('a takeover whose commit a crash cut short (the record written, the strip or the owner not) is finished by the taker\'s confirm, never answered "kept" (F08)', async () => {
    const { sync, store } = host('env_box', [], { releaseTimeoutMs: 60_000 })
    const later = Date.now() + 2 * HOUR
    vault.upsertProfile('claude-code', { name: 'mine', accountId: 'u1', createdAt: 1, owner: 'env_box' })
    vault.saveSecret('claude-code', 'mine', claudeBlob(later))
    const fp = refreshFingerprint('claude-code', vault.readSecret('claude-code', 'mine')!)!
    // The record went to disk and the process died before the strip.
    store.setSetting('accounts.released.claude-code:u1', JSON.stringify({ id: 'h1', peer: 'env_mac', fingerprint: fp }))
    expect(sync.handleConfirm('env_other', { service: 'claude-code', accountId: 'u1', refreshFingerprint: fp, handoffId: 'h1' })).toEqual({ ok: false, reason: 'stale' })
    expect(sync.handleConfirm('env_mac', { service: 'claude-code', accountId: 'u1', refreshFingerprint: fp, handoffId: 'h1' })).toEqual({ ok: true })
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'mine')!)).toBe(false)
    expect(vault.profiles('claude-code')[0]).toMatchObject({ owner: 'env_mac' })
    // Died after the strip, before the owner moved: the confirm moves it, and says ok, not "kept".
    vault.upsertProfile('claude-code', { ...vault.profiles('claude-code')[0], owner: 'env_box' })
    expect(sync.handleConfirm('env_mac', { service: 'claude-code', accountId: 'u1', refreshFingerprint: fp, handoffId: 'h1' })).toEqual({ ok: true })
    expect(vault.profiles('claude-code')[0]).toMatchObject({ owner: 'env_mac' })
  })

  it('the live-CLI guard holds for a takeover too: the grant the CLI here is signed in with is never handed out', async () => {
    const later = Date.now() + 2 * HOUR
    const blob = claudeBlob(later)
    const { sync } = host('env_box', [], { releaseTimeoutMs: 60_000, liveFingerprint: async () => adapter('claude-code').fingerprintOf!(blob) })
    vault.upsertProfile('claude-code', { name: 'mine', accountId: 'u1', createdAt: 1, owner: 'env_box' })
    vault.saveSecret('claude-code', 'mine', blob)
    const answer = await sync.handlePull('env_mac', { service: 'claude-code', name: 'mine', takeOver: true })
    expect(answer.transfers).toEqual([])
    expect(answer.handoffId).toBeUndefined()
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'mine')!)).toBe(true)
  })

  it('the lineage is asked again under the handoff lock, on the grant that would leave (F26)', async () => {
    const blob = claudeBlob(Date.now() + 2 * HOUR)
    let asks = 0
    // The CLI signs in with this grant between the first look and the lock.
    const { sync } = host('env_box', [], { releaseTimeoutMs: 60_000, liveFingerprint: async () => (++asks === 1 ? null : adapter('claude-code').fingerprintOf!(blob)) })
    vault.upsertProfile('claude-code', { name: 'mine', accountId: 'u1', createdAt: 1, owner: 'env_box' })
    vault.saveSecret('claude-code', 'mine', blob)
    const answer = await sync.handlePull('env_mac', { service: 'claude-code', name: 'mine', takeOver: true })
    expect(asks).toBe(2)
    expect(answer.transfers).toEqual([])
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'mine')!)).toBe(true)
  })

  it('a lineage check that fails counts as unknown: nothing is handed off on a guess', async () => {
    const blob = claudeBlob(Date.now() + 2 * HOUR)
    const failing = host('env_box', [], { liveFingerprint: async () => { throw new Error('keychain busy') } })
    expect(await failing.sync.liveLineage('claude-code', blob)).toBe(true)
    const signedOut = host('env_box', [], { liveFingerprint: async () => null })
    expect(await signedOut.sync.liveLineage('claude-code', blob)).toBe(false)
    expect(await signedOut.sync.liveLineage('claude-code', 'not json')).toBe(true)
  })

  it('a takeOver with no confirm in time keeps the grant here, and a late confirm is refused', async () => {
    const { sync, nudge } = host('env_box', [], { releaseTimeoutMs: 40 })
    const later = Date.now() + 2 * HOUR
    vault.upsertProfile('claude-code', { name: 'mine', accountId: 'u1', createdAt: 1, owner: 'env_box' })
    vault.saveSecret('claude-code', 'mine', claudeBlob(later))
    const [t] = (await sync.handlePull('env_mac', { service: 'claude-code', name: 'mine', takeOver: true })).transfers
    expect(hasRefresh('claude-code', t.blob)).toBe(true)
    nudge.mockClear()
    await vi.waitFor(() => expect(nudge).toHaveBeenCalled(), { timeout: 10_000, interval: 10 })
    expect(vault.profiles('claude-code')[0]).toMatchObject({ owner: 'env_box' })
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'mine')!)).toBe(true)
    expect(sync.handleConfirm('env_mac', { service: 'claude-code', accountId: 'u1', refreshFingerprint: fpOf(t)! })).toEqual({ ok: false, reason: 'not-released' })
    // Handed out again: a fresh pending release replaces nothing stale.
    const second = await sync.handlePull('env_mac', { service: 'claude-code', name: 'mine', takeOver: true })
    const [again] = second.transfers
    expect(sync.handleConfirm('env_mac', { service: 'claude-code', accountId: 'u1', refreshFingerprint: fpOf(again)!, handoffId: second.handoffId })).toEqual({ ok: true })
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'mine')!)).toBe(false)
  })
})

describe('AccountSync as a client', () => {
  it("keeps each link's round as its accounts sync record, across a restart, behind while a withdrawal is owed", async () => {
    const box = fakeLink('env_box', 'box')
    const { sync, store } = host('env_mac', [box])
    expect(sync.syncRecords()).toEqual([expect.objectContaining({ kind: 'accounts', host: 'env_mac', state: 'behind', at: null })])
    await sync.syncWith('env_box')
    expect(sync.syncRecords()[0]).toMatchObject({ state: 'in-step', pending: 0 })
    expect(sync.syncRecords()[0].at).toBeGreaterThan(0)
    // Saved: a new sync on the same store reads the same record.
    expect(host('env_mac', [box], { store }).sync.syncRecords()[0].state).toBe('in-step')
    store.setSetting('accounts.withdrawals', JSON.stringify([{ to: 'env_box', removal: { service: 'codex', accountId: 'acct', at: 1 } }]))
    expect(sync.syncRecords()[0]).toMatchObject({ state: 'behind', pending: 1 })
    store.setSetting('accounts.withdrawals', null)
    box.request.mockImplementation(async () => {
      throw new Error('forbidden: accounts.pull needs admin')
    })
    await sync.syncWith('env_box')
    expect(sync.syncRecords()[0]).toMatchObject({ state: 'not-allowed', detail: 'forbidden: accounts.pull needs admin' })
    box.request.mockImplementation(async () => {
      throw new Error('timed out')
    })
    await sync.syncWith('env_box')
    expect(sync.syncRecords()[0]).toMatchObject({ state: 'failed', detail: 'timed out' })
    box.connected = false
    expect(sync.syncRecords()[0].state).toBe('offline')
  })

  it("a given computer's link to its box (a device key) pulls but never pushes its own sign-ins", async () => {
    const box = fakeLink('env_box', 'box')
    ;(box.env as { caps?: string[] }).caps = ['approve', 'device', 'operate', 'read']
    const { sync } = host('env_pc', [box])
    vault.upsertProfile('claude-code', { name: 'mine', accountId: 'u1', createdAt: 1 })
    vault.saveSecret('claude-code', 'mine', claudeBlob(Date.now() + 2 * HOUR))
    await sync.syncWith('env_box')
    expect(box.request.mock.calls.map((c) => c[0])).toEqual(['accounts.pull'])
    expect(box.lastError).toBeNull()
  })

  it('syncWith pulls what the peer shares, pushes access copies of its own, and hands a grant off in two phases when the peer is the home', async () => {
    const box = fakeLink('env_box', 'box')
    const { sync, store } = host('env_mac', [box])
    const later = Date.now() + 2 * HOUR
    vault.upsertProfile('claude-code', { name: 'mine', accountId: 'u1', createdAt: 1 })
    vault.saveSecret('claude-code', 'mine', claudeBlob(later))
    vault.upsertProfile('claude-code', { name: 'boxes', accountId: 'u9', email: 'boxes@x', createdAt: 1, owner: 'env_box' })
    vault.saveSecret('claude-code', 'boxes', claudeBlob(later - HOUR, null))
    vault.upsertProfile('codex', { name: 'cdx', accountId: 'acct', createdAt: 1 })
    vault.saveSecret('codex', 'cdx', codexBlob('CR'))
    store.setSetting(`${HOME_PREFIX}codex`, 'env_box')
    const shared = transfer('access', 'env_box', claudeBlob(later + 5, null), { name: 'boxes', accountId: 'u9', email: 'boxes@x' })
    const stranger = transfer('access', 'env_box', claudeBlob(later + 5, null), { name: 'planted', accountId: 'u-planted', email: 'planted@x' })
    box.request.mockImplementation(async (method: string, params?: unknown) => {
      if (method === 'accounts.pull') return { transfers: [shared, stranger] }
      if (method === 'accounts.push') return landedOk((params as { transfer: Transfer }).transfer, 'env_mac')
      if (method === 'accounts.released') return { ok: true }
      throw new Error(`unexpected ${method}`)
    })
    await sync.syncWith('env_box')
    // Pulled: the box's rotation of an account on file landed; the one this host never had did not.
    expect(vault.profiles('claude-code').find((p) => p.name === 'boxes')).toMatchObject({ owner: 'env_box' })
    expect(tokensOf(vault.readSecret('claude-code', 'boxes')!)).toMatchObject({ accessToken: `T${later + 5}` })
    expect(vault.profiles('claude-code').find((p) => p.accountId === 'u-planted')).toBeUndefined()
    // Pushed: claude as an access copy (home is this machine), codex as a handoff (home is the box), then the release.
    const calls = box.request.mock.calls.map((c) => [c[0], c[1]] as [string, { transfer?: Transfer; service?: string; accountId?: string }])
    const pushes = calls.filter((c) => c[0] === 'accounts.push').map((c) => c[1].transfer!)
    expect(pushes.map((t) => [t.service, t.mode, t.profile.owner, hasRefresh(t.service, t.blob)])).toEqual([
      ['claude-code', 'access', 'env_mac', false],
      ['codex', 'handoff', 'env_box', true]
    ])
    expect(calls.filter((c) => c[0] === 'accounts.released').map((c) => [c[1].service, c[1].accountId])).toEqual([['codex', 'acct']])
    expect(vault.profiles('codex')[0]).toMatchObject({ owner: 'env_box' })
    expect(vault.profiles('codex')[0].releasedAt).toBeUndefined()
    expect(hasRefresh('codex', vault.readSecret('codex', 'cdx')!)).toBe(false)
    expect(vault.profiles('claude-code').find((p) => p.name === 'mine')?.syncedAt).toBeGreaterThan(0)
    expect(box.lastSyncAt).toBeGreaterThan(0)
  })

  it('a handoff is stripped here only on an answer that echoes the fingerprint of what was sent', async () => {
    const box = fakeLink('env_box', 'box')
    const { sync, store } = host('env_mac', [box])
    vault.upsertProfile('codex', { name: 'cdx', accountId: 'acct', createdAt: 1 })
    vault.saveSecret('codex', 'cdx', codexBlob('CR'))
    store.setSetting(`${HOME_PREFIX}codex`, 'env_box')
    const answers: ApplyOutcome[] = [
      { ok: false, reason: 'stale' },
      { ok: true, name: 'cdx', saved: false, owner: 'env_box', expiresAt: null, refreshFingerprint: 'another-grant00' },
      { ok: true, name: 'cdx', saved: true, owner: 'env_mac', expiresAt: null, refreshFingerprint: null }
    ]
    box.request.mockImplementation(async (method: string) => {
      if (method === 'accounts.pull') return { transfers: [] }
      if (method === 'accounts.push') return answers.shift()
      throw new Error(`unexpected ${method}`)
    })
    for (let i = 0; i < 3; i++) {
      await sync.syncWith('env_box')
      expect(vault.profiles('codex')[0].owner).toBeUndefined()
      expect(hasRefresh('codex', vault.readSecret('codex', 'cdx')!)).toBe(true)
    }
    expect(box.request.mock.calls.filter((c) => c[0] === 'accounts.released')).toEqual([])
    // Dropped on the wire: the same.
    box.request.mockImplementation(async (method: string) => {
      if (method === 'accounts.pull') return { transfers: [] }
      throw new Error('socket closed')
    })
    await sync.syncWith('env_box')
    expect(hasRefresh('codex', vault.readSecret('codex', 'cdx')!)).toBe(true)
    expect(vault.profiles('codex')[0].owner).toBeUndefined()
    expect(box.lastError).toBe('socket closed')
  })

  it('a release the peer did not hear is told again on the next sync', async () => {
    const box = fakeLink('env_box', 'box')
    const { sync, store } = host('env_mac', [box])
    vault.upsertProfile('codex', { name: 'cdx', accountId: 'acct', createdAt: 1 })
    vault.saveSecret('codex', 'cdx', codexBlob('CR'))
    store.setSetting(`${HOME_PREFIX}codex`, 'env_box')
    let released = 0
    box.request.mockImplementation(async (method: string, params?: unknown) => {
      if (method === 'accounts.pull') return { transfers: [] }
      if (method === 'accounts.push') return landedOk((params as { transfer: Transfer }).transfer, 'env_mac')
      if (method === 'accounts.released') {
        released++
        if (released === 1) throw new Error('socket closed')
        return { ok: true }
      }
      throw new Error(`unexpected ${method}`)
    })
    await sync.syncWith('env_box')
    expect(vault.profiles('codex')[0]).toMatchObject({ owner: 'env_box' })
    expect(vault.profiles('codex')[0].releasedAt).toBeGreaterThan(0)
    expect(hasRefresh('codex', vault.readSecret('codex', 'cdx')!)).toBe(false)
    await sync.syncWith('env_box')
    expect(released).toBe(2)
    expect(vault.profiles('codex')[0].releasedAt).toBeUndefined()
    expect(box.request.mock.calls.filter((c) => c[0] === 'accounts.push')).toHaveLength(1)
  })

  it('the grant the Codex CLI here is signed in with is never handed off; a Cursor grant never is', async () => {
    const box = fakeLink('env_box', 'box')
    const { sync, store } = host('env_mac', [box])
    vault.upsertProfile('codex', { name: 'cdx', accountId: 'acct', createdAt: 1 })
    vault.saveSecret('codex', 'cdx', codexBlob('CR-LIVE'))
    vault.upsertProfile('cursor', { name: 'cur', accountId: 'cu', createdAt: 1 })
    vault.saveSecret('cursor', 'cur', JSON.stringify({ access: codexJwt(Date.now() + HOUR), refresh: 'CUR', vscdb: {} }))
    store.setSetting(`${HOME_PREFIX}codex`, 'env_box')
    store.setSetting(`${HOME_PREFIX}cursor`, 'env_box')
    rmSync(process.env.CODEX_HOME!, { recursive: true, force: true })
    const { mkdirSync } = await import('node:fs')
    mkdirSync(process.env.CODEX_HOME!, { recursive: true })
    writeFileSync(join(process.env.CODEX_HOME!, 'auth.json'), codexBlob('CR-LIVE'))
    box.request.mockImplementation(async (method: string, params?: unknown) => {
      if (method === 'accounts.pull') return { transfers: [] }
      if (method === 'accounts.push') return landedOk((params as { transfer: Transfer }).transfer, 'env_mac')
      throw new Error(`unexpected ${method}`)
    })
    await sync.syncWith('env_box')
    const pushes = () => box.request.mock.calls.filter((c) => c[0] === 'accounts.push').map((c) => (c[1] as { transfer: Transfer }).transfer)
    expect(pushes().map((t) => [t.service, t.mode, hasRefresh(t.service, t.blob)])).toEqual([
      ['codex', 'access', false],
      ['cursor', 'access', false]
    ])
    expect(hasRefresh('codex', vault.readSecret('codex', 'cdx')!)).toBe(true)
    expect(vault.profiles('codex')[0].owner).toBeUndefined()
    // The CLI rotated onto another token (or another sign-in): the stored grant is not the live one, and goes.
    writeFileSync(join(process.env.CODEX_HOME!, 'auth.json'), codexBlob('CR-ROTATED'))
    box.request.mockClear()
    box.request.mockImplementation(async (method: string, params?: unknown) => {
      if (method === 'accounts.pull') return { transfers: [] }
      if (method === 'accounts.push') return landedOk((params as { transfer: Transfer }).transfer, 'env_mac')
      if (method === 'accounts.released') return { ok: true }
      throw new Error(`unexpected ${method}`)
    })
    await sync.syncWith('env_box')
    expect(pushes().map((t) => [t.service, t.mode])).toEqual([
      ['codex', 'handoff'],
      ['cursor', 'access']
    ])
    expect(vault.profiles('codex')[0]).toMatchObject({ owner: 'env_box' })
    expect(hasRefresh('cursor', vault.readSecret('cursor', 'cur')!)).toBe(true)
  })

  it('a local vault write goes to subscribers as an account push and to every connected peer; a sync write does not', async () => {
    vi.useFakeTimers()
    try {
      const box = fakeLink('env_box', 'box')
      const { sync } = host('env_mac', [box])
      const got: ServerPush[] = []
      sync.subscribe((p) => got.push(p))
      const later = Date.now() + 2 * HOUR
      vault.upsertProfile('claude-code', { name: 'mine', accountId: 'u1', createdAt: 1 })
      vault.saveSecret('claude-code', 'mine', claudeBlob(later), 'sync')
      await vi.advanceTimersByTimeAsync(1_500)
      expect(got).toEqual([])
      vault.saveSecret('claude-code', 'mine', claudeBlob(later + 1))
      vault.saveSecret('claude-code', 'mine', claudeBlob(later + 2))
      await vi.advanceTimersByTimeAsync(1_500)
      expect(got).toHaveLength(1)
      expect(got[0]).toMatchObject({ push: 'account', from: 'env_mac', transfer: { mode: 'access', profile: { owner: 'env_mac' } } })
      expect(hasRefresh('claude-code', (got[0] as { transfer: Transfer }).transfer.blob)).toBe(false)
      expect(box.request).toHaveBeenCalledTimes(1)
      expect(box.request.mock.calls[0][0]).toBe('accounts.push')
    } finally {
      vi.useRealTimers()
    }
  })

  it('askOwner pulls one account from its owner and answers with the vault copy; a peer push lands a rotation of an account on file and nothing else', async () => {
    const box = fakeLink('env_box', 'box')
    const lines: string[] = []
    const { sync } = host('env_mac', [box], { log: (l) => lines.push(l) })
    const later = Date.now() + 2 * HOUR
    vault.upsertProfile('claude-code', { name: 'a@x', accountId: 'u1', createdAt: 1, owner: 'env_box' })
    vault.saveSecret('claude-code', 'a@x', claudeBlob(later - HOUR, null))
    box.request.mockImplementation(async () => ({ transfers: [transfer('access', 'env_box', claudeBlob(later, null))] }))
    const out = await sync.askOwner('claude-code', 'a@x', 'env_box')
    expect(box.request).toHaveBeenCalledWith('accounts.pull', { from: 'env_mac', service: 'claude-code', name: 'a@x' })
    expect(tokensOf(out!)).toMatchObject({ accessToken: `T${later}` })
    expect(await sync.askOwner('claude-code', 'a@x', 'env_unknown')).toBeNull()
    box.connected = false
    expect(await sync.askOwner('claude-code', 'a@x', 'env_box')).toBeNull()
    sync.onPeerPush('env_box', { push: 'account', from: 'env_box', transfer: transfer('access', 'env_box', claudeBlob(later + HOUR, null)) })
    expect(tokensOf(vault.readSecret('claude-code', 'a@x')!)).toMatchObject({ accessToken: `T${later + HOUR}` })
    // An account this host never had, and a copy the peer claims a third host owns: refused, and said so.
    sync.onPeerPush('env_box', { push: 'account', from: 'env_box', transfer: transfer('access', 'env_box', claudeBlob(later + HOUR, null), { name: 'planted', accountId: 'u-planted', email: 'planted@x' }) })
    sync.onPeerPush('env_box', { push: 'account', from: 'env_box', transfer: transfer('access', 'env_third', claudeBlob(later + 2 * HOUR, null)) })
    expect(vault.profiles('claude-code').map((p) => p.name)).toEqual(['a@x'])
    expect(tokensOf(vault.readSecret('claude-code', 'a@x')!)).toMatchObject({ accessToken: `T${later + HOUR}` })
    expect(lines.filter((l) => /refused|not admitted/.test(l))).toEqual([
      'claude-code planted from env_box: not admitted (unknown-account)',
      'claude-code a@x: rotation from env_box refused (not-owner)'
    ])
  })

  it('moving a home back to this machine takes the grants over: saved provisionally, confirmed with the fingerprint, then owned', async () => {
    const box = fakeLink('env_box', 'box')
    const { sync, store } = host('env_mac', [box])
    const later = Date.now() + 2 * HOUR
    store.setSetting(`${HOME_PREFIX}claude`, 'env_box')
    vault.upsertProfile('claude-code', { name: 'a@x', accountId: 'u1', createdAt: 1, owner: 'env_box' })
    vault.saveSecret('claude-code', 'a@x', claudeBlob(later, null))
    const handed = transfer('handoff', 'env_mac', claudeBlob(later))
    const confirms: unknown[] = []
    box.request.mockImplementation(async (method: string, params?: unknown) => {
      if (method === 'accounts.pull' && (params as { takeOver?: boolean }).takeOver) return { transfers: [handed] }
      if (method === 'accounts.pull') return { transfers: [] }
      if (method === 'accounts.confirm') {
        confirms.push(params)
        return { ok: true } satisfies ConfirmAnswer
      }
      throw new Error(`unexpected ${method}`)
    })
    await sync.setHome('claude', null)
    expect(sync.homes()).toEqual({})
    expect(confirms).toEqual([{ from: 'env_mac', service: 'claude-code', accountId: 'u1', refreshFingerprint: fpOf(handed) }])
    expect(vault.profiles('claude-code')[0]).toMatchObject({ owner: 'env_mac' })
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'a@x')!)).toBe(true)
  })

  it('a takeOver whose confirm answer is lost stays provisional and settles on the next sync, either way', async () => {
    const box = fakeLink('env_box', 'box')
    const { sync, store } = host('env_mac', [box])
    const later = Date.now() + 2 * HOUR
    store.setSetting(`${HOME_PREFIX}claude`, 'env_box')
    vault.upsertProfile('claude-code', { name: 'a@x', accountId: 'u1', createdAt: 1, owner: 'env_box' })
    vault.saveSecret('claude-code', 'a@x', claudeBlob(later, null))
    const handed = transfer('handoff', 'env_mac', claudeBlob(later))
    let confirmAnswer: ConfirmAnswer | Error = new Error('socket closed')
    box.request.mockImplementation(async (method: string, params?: unknown) => {
      if (method === 'accounts.pull' && (params as { takeOver?: boolean }).takeOver) return { transfers: [handed] }
      if (method === 'accounts.pull') return { transfers: [] }
      if (method === 'accounts.confirm') {
        if (confirmAnswer instanceof Error) throw confirmAnswer
        return confirmAnswer
      }
      throw new Error(`unexpected ${method}`)
    })
    await sync.setHome('claude', null)
    // Provisional: the grant is here, the row still names the box, so nothing here refreshes it.
    expect(vault.profiles('claude-code')[0]).toMatchObject({ owner: 'env_box' })
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'a@x')!)).toBe(true)
    // The owner timed out and kept the grant: this copy drops back to access-only.
    confirmAnswer = { ok: false, reason: 'not-released' }
    await sync.syncWith('env_box')
    expect(vault.profiles('claude-code')[0]).toMatchObject({ owner: 'env_box' })
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'a@x')!)).toBe(false)
    // Or the owner had stripped and only its answer was lost: the next ask makes this host the owner.
    vault.saveSecret('claude-code', 'a@x', claudeBlob(later), 'sync')
    confirmAnswer = { ok: true }
    await sync.syncWith('env_box')
    expect(vault.profiles('claude-code')[0]).toMatchObject({ owner: 'env_mac' })
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'a@x')!)).toBe(true)
    // The takeOver's own confirm, the one setHome's sync retried, then one per sync above.
    expect(box.request.mock.calls.filter((c) => c[0] === 'accounts.confirm')).toHaveLength(4)
  })
  it('takeBack, for the one-year token mint: the grant comes back from a reachable owner; one out of reach, or one that keeps it, is named', async () => {
    const box = fakeLink('env_box', 'box')
    const { sync } = host('env_mac', [box])
    const later = Date.now() + 2 * HOUR
    vault.upsertProfile('claude-code', { name: 'a@x', accountId: 'u1', createdAt: 1, owner: 'env_box' })
    vault.saveSecret('claude-code', 'a@x', claudeBlob(later, null), 'sync')
    const handed = transfer('handoff', 'env_mac', claudeBlob(later))
    let answer: Transfer[] = [handed]
    box.request.mockImplementation(async (method: string, params?: unknown) => {
      if (method === 'accounts.pull' && (params as { takeOver?: boolean }).takeOver) return { transfers: answer }
      if (method === 'accounts.confirm') return { ok: true } satisfies ConfirmAnswer
      throw new Error(`unexpected ${method}`)
    })
    expect(await sync.takeBack('claude-code', 'a@x', 'env_box')).toBeNull()
    expect(vault.profiles('claude-code')[0]).toMatchObject({ owner: 'env_mac' })
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'a@x')!)).toBe(true)
    // The owner has nothing to hand out (it no longer refreshes the grant): named, nothing changes here.
    vault.upsertProfile('claude-code', { name: 'a@x', accountId: 'u1', createdAt: 1, owner: 'env_box' })
    vault.saveSecret('claude-code', 'a@x', claudeBlob(later, null), 'sync')
    answer = []
    expect(await sync.takeBack('claude-code', 'a@x', 'env_box')).toBe('box kept the grant')
    expect(vault.profiles('claude-code')[0]).toMatchObject({ owner: 'env_box' })
    expect(hasRefresh('claude-code', vault.readSecret('claude-code', 'a@x')!)).toBe(false)
    // Out of reach, or a host this machine holds no link to: named by what is known, nothing asked.
    const asked = box.request.mock.calls.length
    box.connected = false
    expect(await sync.takeBack('claude-code', 'a@x', 'env_box')).toBe('box, which refreshes the grant, is not connected')
    expect(await sync.takeBack('claude-code', 'a@x', 'env_nowhere')).toBe('env_nowhere, which refreshes the grant, is not connected')
    expect(box.request.mock.calls.length).toBe(asked)
  })
})

describe('a static token as the live sign-in on a host (the box)', () => {
  const YEAR = 365 * 86_400_000
  const staticBlob = (token: string, exp: number, account = { uuid: 'u1', email: 'a@x' }): string =>
    JSON.stringify({ keychain: JSON.stringify({ claudeAiOauth: { accessToken: token, expiresAt: exp, scopes: ['user:profile', 'user:inference'] } }), oauthAccount: { accountUuid: account.uuid, emailAddress: account.email }, tokenKind: 'static' })
  const staticTransfer = (blob: string, profile: Partial<Transfer['profile']> = {}): Transfer => transfer('access', null, blob, { static: true, owner: null, ...profile })

  it('replaces the access copy that is live, follows its own renewal, and leaves another static token alone', async () => {
    const activate = vi.fn(async () => {})
    let liveId: string | null = null
    let liveExp: number | null = null
    const { sync } = host('env_box', [], { activate, liveAccountId: async () => liveId, liveExpiry: async () => liveExp })
    const now = Date.now()
    // The box holds a@x as an access copy refreshed by the Mac, and that copy is the live sign-in.
    expect((await sync.handlePush('env_mac', transfer('access', 'env_mac', claudeBlob(now + HOUR, null)))).ok).toBe(true)
    // Nothing was live, so the copy became the sign-in; wait for that install before the clock moves on.
    await vi.waitFor(() => expect(activate).toHaveBeenCalledTimes(1))
    liveId = 'u1'
    liveExp = now + HOUR
    activate.mockClear()
    // The Mac converted a@x: the static token lands over the copy (no owner left) and becomes the live sign-in.
    const first = await sync.handlePush('env_mac', staticTransfer(staticBlob('OAT1', now + YEAR)))
    expect(first).toMatchObject({ ok: true, saved: true, owner: null })
    await vi.waitFor(() => expect(activate).toHaveBeenCalledWith('claude-code', 'a@x', expect.stringContaining('OAT1')))
    expect(vault.profiles('claude-code').find((p) => p.name === 'a@x')).toMatchObject({ static: true })
    expect(vault.profiles('claude-code').find((p) => p.name === 'a@x')?.owner).toBeUndefined()
    liveExp = now + YEAR
    activate.mockClear()
    // Another account's static token: filed, not made live.
    expect((await sync.handlePush('env_mac', staticTransfer(staticBlob('OAT-B', now + YEAR, { uuid: 'u2', email: 'b@x' }), { name: 'b@x', accountId: 'u2', email: 'b@x' }))).ok).toBe(true)
    await new Promise((r) => setTimeout(r, 20))
    expect(activate).not.toHaveBeenCalled()
    // The same token again (re-saved, as any copy no older than the one held): nothing to install.
    expect(await sync.handlePush('env_mac', staticTransfer(staticBlob('OAT1', now + YEAR)))).toMatchObject({ ok: true })
    await new Promise((r) => setTimeout(r, 20))
    expect(activate).not.toHaveBeenCalled()
    // Its renewal, a year on: installed over the live one.
    const renewed = await sync.handlePush('env_mac', staticTransfer(staticBlob('OAT2', now + 2 * YEAR)))
    expect(renewed).toMatchObject({ ok: true, saved: true })
    await vi.waitFor(() => expect(activate).toHaveBeenCalledWith('claude-code', 'a@x', expect.stringContaining('OAT2')))
  })

  it('never replaces a sign-in this host refreshes itself', async () => {
    const activate = vi.fn(async () => {})
    const { sync } = host('env_mac', [], { activate, liveAccountId: async () => 'u1' })
    const now = Date.now()
    vault.upsertProfile('claude-code', { name: 'a@x', accountId: 'u1', email: 'a@x', createdAt: 1 })
    vault.saveSecret('claude-code', 'a@x', claudeBlob(now + HOUR))
    // A peer cannot land a static token over a grant this host owns ('static' refusal path is for the reverse); push one for another row.
    expect((await sync.handlePush('env_box', staticTransfer(staticBlob('OAT-B', now + YEAR, { uuid: 'u2', email: 'b@x' }), { name: 'b@x', accountId: 'u2', email: 'b@x' }))).ok).toBe(true)
    await new Promise((r) => setTimeout(r, 20))
    expect(activate).not.toHaveBeenCalled()
  })
})

describe('cliReadable', () => {
  it('gives an access-only codex blob the placeholder refresh token codex-cli 0.163 insists on, and leaves everything else alone', async () => {
    const { cliReadable, ACCESS_ONLY_REFRESH } = await import('./accountSync')
    const access = JSON.stringify({ auth_mode: 'chatgpt', OPENAI_API_KEY: null, tokens: { id_token: 'i', access_token: 'a', account_id: 'x' }, last_refresh: 't' })
    const out = JSON.parse(cliReadable('codex', access))
    expect(out.tokens.refresh_token).toBe(ACCESS_ONLY_REFRESH)
    expect(out.tokens.access_token).toBe('a')
    const owned = JSON.stringify({ tokens: { refresh_token: 'real', access_token: 'a' } })
    expect(cliReadable('codex', owned)).toBe(owned)
    expect(cliReadable('claude-code', access)).toBe(access)
    expect(cliReadable('codex', 'not json')).toBe('not json')
  })
})

describe('a Meta key across hosts', () => {
  const key = (accountId: string): string => JSON.stringify({ key: `LLM_${accountId}_secret` })
  const metaTransfer = (accountId: string, name = `Meta key …${accountId}`): Transfer => ({
    service: 'meta',
    mode: 'access',
    profile: { name, accountId, createdAt: 1, static: true, owner: null },
    blob: key(accountId),
    expiresAt: null
  })
  const tomb = (accountId: string, at = Date.now()) => ({ service: 'meta' as const, accountId, name: `Meta key …${accountId}`, static: true, at })
  it('a push from the Mac lands the key here as a static profile of nobody; a pull lists it as a static access copy', async () => {
    const mac = fakeLink('env_mac', 'Mac')
    const { sync } = host('env_box', [mac])
    expect(await sync.handlePush('env_mac', metaTransfer('1607'))).toMatchObject({ ok: true, saved: true, owner: null, expiresAt: null, refreshFingerprint: null })
    expect(vault.profiles('meta')).toMatchObject([{ name: 'Meta key …1607', accountId: '1607', static: true }])
    expect(vault.profiles('meta')[0].owner).toBeUndefined()
    expect(vault.readSecret('meta', 'Meta key …1607')).toBe(key('1607'))
    const answer = await sync.handlePull('env_mac', {})
    expect(answer.transfers.filter((t) => t.service === 'meta')).toMatchObject([{ service: 'meta', mode: 'access', profile: { accountId: '1607', static: true, owner: null } }])
    expect(answer.listed!.filter((l) => l.service === 'meta')).toEqual([{ service: 'meta', accountId: '1607', name: 'Meta key …1607', static: true, owner: null }])
  })
  it("a tombstone removes the key; the Mac's list no longer naming it does not", async () => {
    const mac = fakeLink('env_mac', 'Mac')
    const refreshNow = vi.fn(async () => {})
    const { sync } = host('env_box', [mac], { refreshNow })
    await sync.handlePush('env_mac', metaTransfer('1607'))
    await sync.handlePush('env_mac', metaTransfer('99', 'Other team'))
    mac.request.mockImplementation(async (method: string) => (method === 'accounts.pull' ? { transfers: [], listed: [], tombstones: [] } : { ok: true }))
    await sync.syncWith('env_mac')
    expect(vault.profiles('meta').map((p) => p.name).sort()).toEqual(['Meta key …1607', 'Other team'])
    mac.request.mockImplementation(async (method: string) => (method === 'accounts.pull' ? { transfers: [], listed: [], tombstones: [tomb('1607')] } : { ok: true }))
    await sync.syncWith('env_mac')
    expect(vault.profiles('meta').map((p) => p.name)).toEqual(['Other team'])
    expect(refreshNow).toHaveBeenCalled()
  })
})

describe('removals', () => {
  /** A profile on file here: `owner` undefined is this host's own; `refresh` false is an access-only copy. */
  const seed = (name: string, accountId: string, opts: { owner?: string; static?: boolean; refresh?: boolean } = {}): void => {
    vault.upsertProfile('claude-code', { name, accountId, createdAt: 1, ...(opts.owner ? { owner: opts.owner } : {}), ...(opts.static ? { static: true } : {}) })
    vault.saveSecret('claude-code', name, claudeBlob(Date.now() + 2 * HOUR, opts.refresh ? `R-${name}` : null), 'sync')
  }
  const names = (): string[] => vault.profiles('claude-code').map((p) => p.name).sort()
  const listed = (...accountIds: string[]): PullAnswer['listed'] => accountIds.map((accountId) => ({ service: 'claude-code' as const, accountId, name: accountId, static: false, owner: 'env_mac' }))
  const tomb = (accountId: string, isStatic = false, at = Date.now()) => ({ service: 'claude-code' as const, accountId, name: accountId, static: isStatic, at })

  it("a pull answer lists the owner's file: an access-only copy it no longer lists is deleted and the snapshot rebuilt at once; what this host refreshes, a handoff in flight, a static token and the CLI's sign-in stay", async () => {
    const mac = fakeLink('env_mac', 'Mac')
    const refreshNow = vi.fn(async () => {})
    const logs: string[] = []
    const { sync } = host('env_box', [mac], { refreshNow, log: (l) => logs.push(l), liveAccountId: async () => 'u6' })
    seed('copy', 'u1', { owner: 'env_mac' })
    seed('kept', 'u2', { owner: 'env_mac' })
    seed('mine', 'u3')
    seed('prov', 'u4', { owner: 'env_mac', refresh: true })
    seed('tok', 'u5', { static: true })
    seed('live', 'u6', { owner: 'env_mac' })
    mac.request.mockImplementation(async (method: string) => (method === 'accounts.pull' ? { transfers: [], listed: listed('u2'), tombstones: [] } : { ok: true }))
    await sync.syncWith('env_mac')
    expect(names()).toEqual(['kept', 'live', 'mine', 'prov', 'tok'])
    expect(refreshNow).toHaveBeenCalledTimes(1)
    expect(logs).toContain('claude-code copy: no longer on env_mac, which refreshed it; deleted here')
    expect(logs).toContain("claude-code live: no longer on env_mac, which refreshed it; kept (the CLI's sign-in here)")
    expect(logs).toContain('claude-code prov: no longer on env_mac, which refreshed it; kept (a handoff in flight)')
    expect(logs.some((l) => l.startsWith('claude-code mine:') && l.includes('deleted'))).toBe(false)
    expect(logs.some((l) => l.startsWith('claude-code tok:') && l.includes('deleted'))).toBe(false)
    // A host too old to list anything prunes nothing.
    mac.request.mockImplementation(async (method: string) => (method === 'accounts.pull' ? { transfers: [] } : { ok: true }))
    await sync.syncWith('env_mac')
    expect(names()).toEqual(['kept', 'live', 'mine', 'prov', 'tok'])
    expect(refreshNow).toHaveBeenCalledTimes(1)
  })

  it('a tombstone is the one thing that removes a static token, and never what this host refreshes or its CLI holds; an expired one is ignored', async () => {
    const mac = fakeLink('env_mac', 'Mac')
    const refreshNow = vi.fn(async () => {})
    const { sync } = host('env_box', [mac], { refreshNow, liveAccountId: async () => 'u6' })
    seed('kept', 'u2', { owner: 'env_mac' })
    seed('mine', 'u3')
    seed('tok', 'u5', { static: true })
    seed('live', 'u6', { owner: 'env_mac' })
    seed('old', 'u7', { owner: 'env_mac' })
    mac.request.mockImplementation(async (method: string) =>
      method === 'accounts.pull'
        ? { transfers: [], listed: listed('u2', 'u3', 'u5', 'u6', 'u7'), tombstones: [tomb('u5', true), tomb('u3'), tomb('u6'), tomb('u7', false, Date.now() - TOMBSTONE_TTL_MS - 1)] }
        : { ok: true }
    )
    await sync.syncWith('env_mac')
    expect(names()).toEqual(['kept', 'live', 'mine', 'old'])
    expect(refreshNow).toHaveBeenCalledTimes(1)
    // The same word as a push and as a call.
    sync.onPeerPush('env_mac', { push: 'accounts-removed', from: 'env_mac', removed: [tomb('u2')] })
    await vi.waitFor(() => expect(names()).toEqual(['live', 'mine', 'old']), { timeout: 10_000, interval: 10 })
    expect(await sync.handleRemoved('env_mac', { removed: [tomb('u7')] })).toEqual({ dropped: 1 })
    expect(names()).toEqual(['live', 'mine'])
    // A tombstone from a host that is not the copy's owner means nothing for it.
    seed('other', 'u8', { owner: 'env_other' })
    expect(await sync.handleRemoved('env_mac', { removed: [tomb('u8')] })).toEqual({ dropped: 0 })
    expect(names()).toEqual(['live', 'mine', 'other'])
  })

  it('the giver deleting a copy the box refreshes withdraws it there too, until the box answers (F12)', async () => {
    const box = fakeLink('env_box', 'box')
    let answer: 'down' | 'ok' = 'down'
    box.request.mockImplementation(async (method: string) => {
      if (method === 'accounts.removed' && answer === 'down') throw new Error('socket closed')
      return method === 'accounts.pull' ? { transfers: [], listed: [], tombstones: [] } : { dropped: 1 }
    })
    const mac = host('env_mac', [box])
    seed('copy', 'u9', { owner: 'env_box' })
    const out = await mac.sync.deleteProfile('claude-code', 'copy')
    expect(out).toMatchObject({ ok: true, removal: { accountId: 'u9', withdraw: 'env_box' } })
    await vi.waitFor(() => expect(box.request.mock.calls.filter(([m]) => m === 'accounts.removed')).toHaveLength(2))
    // The box did not answer: the withdrawal is owed, and goes first at the next sync.
    answer = 'ok'
    await mac.sync.syncWith('env_box')
    expect(box.request.mock.calls.filter(([m]) => m === 'accounts.removed')).toHaveLength(3)
    expect(box.request.mock.calls.findIndex(([m]) => m === 'accounts.removed', 2)).toBeLessThan(box.request.mock.calls.findIndex(([m]) => m === 'accounts.pull'))
    await mac.sync.syncWith('env_box')
    expect(box.request.mock.calls.filter(([m]) => m === 'accounts.removed')).toHaveLength(3)

    // On the box: the giver's withdrawal drops the grant it refreshes, and leaves a tombstone for every copy.
    const onBox = host('env_box', [])
    seed('grant', 'u9', { refresh: true })
    seed('other', 'u10', { refresh: true })
    const removal = { service: 'claude-code' as const, accountId: 'u9', name: 'copy', static: false, at: Date.now() }
    // A plain removal, or one naming another host, never touches what this host refreshes.
    expect(await onBox.sync.handleRemoved('env_mac', { removed: [removal] })).toEqual({ dropped: 0 })
    expect(await onBox.sync.handleRemoved('env_mac', { removed: [{ ...removal, withdraw: 'env_other' }] })).toEqual({ dropped: 0 })
    expect(await onBox.sync.handleRemoved('env_mac', { removed: [{ ...removal, withdraw: 'env_box' }] })).toEqual({ dropped: 1 })
    expect(names()).toEqual(['other'])
    expect(onBox.sync.tombstones().map((t) => t.accountId)).toEqual(['u9'])
    // A pull answer's tombstones never withdraw.
    seed('grant', 'u9', { refresh: true })
    expect(await onBox.sync.prune('env_mac', undefined, [{ ...removal, withdraw: 'env_box' }])).toBe(0)
  })

  it('deleteProfile here drops the row, rebuilds the snapshot at once, tells every link and subscriber, and keeps a tombstone for what this host refreshed or held statically (not a copy) until the account is on file again', async () => {
    const box = fakeLink('env_box', 'box')
    const refreshNow = vi.fn(async () => {})
    let clock = Date.now()
    const { sync, store } = host('env_mac', [box], { refreshNow, now: () => clock })
    const pushes: ServerPush[] = []
    sync.subscribe((p) => pushes.push(p))
    seed('mine', 'u1')
    seed('tok', 'u5', { static: true })
    seed('copy', 'u9', { owner: 'env_box' })
    expect(await sync.deleteProfile('claude-code', 'nobody')).toEqual({ ok: false, error: 'no claude-code profile named nobody' })

    const out = await sync.deleteProfile('claude-code', 'mine')
    expect(out).toEqual({ ok: true, removal: { service: 'claude-code', accountId: 'u1', name: 'mine', static: false, at: clock } })
    expect(names()).toEqual(['copy', 'tok'])
    expect(refreshNow).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(box.request).toHaveBeenCalledWith('accounts.removed', { from: 'env_mac', removed: [out.ok && out.removal] }), { timeout: 10_000, interval: 10 })
    expect(box.request).toHaveBeenCalledWith('accounts.removed', { from: 'env_mac', removed: [out.ok && out.removal] })
    expect(pushes).toEqual([{ push: 'accounts-removed', from: 'env_mac', removed: [out.ok && out.removal] }])
    expect(sync.tombstones()).toEqual([out.ok && out.removal])

    await sync.deleteProfile('claude-code', 'copy')
    await sync.deleteProfile('claude-code', 'tok')
    expect(names()).toEqual([])
    expect(sync.tombstones().map((t) => [t.accountId, t.static])).toEqual([['u1', false], ['u5', true]])
    // The pull answer carries the file and the tombstones for the peer's prune.
    const answer = await sync.handlePull('env_box', {})
    expect(answer.listed).toEqual([])
    expect(answer.tombstones?.map((t) => t.accountId)).toEqual(['u1', 'u5'])

    // The account lands here again (the box pushes it back): its tombstone is void.
    expect(await sync.handlePush('env_box', transfer('access', 'env_box', claudeBlob(clock + HOUR, null), { name: 'mine', accountId: 'u1' }))).toMatchObject({ ok: true, saved: true })
    expect(sync.tombstones().map((t) => t.accountId)).toEqual(['u5'])
    // Thirty days on, the rest is forgotten.
    clock += TOMBSTONE_TTL_MS + 1
    expect(sync.tombstones()).toEqual([])
    expect((await sync.handlePull('env_box', {})).listed).toEqual([{ service: 'claude-code', accountId: 'u1', name: 'mine', static: false, owner: 'env_box' }])
    // A broken row is ignored, not thrown on.
    store.setSetting(TOMBSTONES_KEY, '{not json')
    expect(sync.tombstones()).toEqual([])
  })
})
