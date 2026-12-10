import { describe, expect, it } from 'vitest'
import { generateDeviceKeys, type DeviceKeys } from '@shared/devices/keys'
import { offerId, sealOffer, type OfferAccount } from '@shared/devices/offer'
import type { GivenComputer } from './giverDevices'
import { ANSWERED_SETTING, GiverOffers, tokenIdentity, type OfferRowOnBox, type OnFileRow } from './giverOffers'

const T0 = 1_800_000_000_000
const claudeBlob = (account = 'u-new', email = 'new@x', extra: Record<string, unknown> = {}) =>
  JSON.stringify({ keychain: JSON.stringify({ claudeAiOauth: { accessToken: 'fake-a', expiresAt: 9e12 } }), oauthAccount: { accountUuid: account, emailAddress: email }, tokenKind: 'static', ...extra })
const staticBlob = claudeBlob()
const account = (over: Partial<OfferAccount['profile']> = {}, blob = staticBlob): OfferAccount => ({
  service: 'claude-code',
  mode: 'access',
  profile: { name: 'new@x', accountId: 'u-new', email: 'new@x', createdAt: 1, static: true, owner: null, ...over },
  blob,
  expiresAt: null
})

function rig(kind: GivenComputer['kind'] = 'own') {
  const giver = generateDeviceKeys()
  const mini = generateDeviceKeys()
  const computer: GivenComputer = { envId: 'env_mini', name: 'Mac mini', identity: { signPublic: mini.signPublic, sealPublic: mini.sealPublic }, generation: 1, seq: 3, state: 'active', accounts: true, kind }
  const onBox: OfferRowOnBox[] = []
  const onFile: OnFileRow[] = []
  const saved: OfferAccount[] = []
  const done: string[] = []
  const settings = new Map<string, string>()
  const clock = { now: T0 }
  let changed = 0
  const picks: string[] = []
  let swap: ((rows: OfferRowOnBox[]) => OfferRowOnBox[]) | null = null
  const offers = new GiverOffers({
    store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => void (v === null ? settings.delete(k) : settings.set(k, v)) },
    identify: tokenIdentity,
    now: () => clock.now,
    changed: () => void changed++,
    pickEverywhere: (service, account) => void picks.push(`${service}:${account}`),
    keys: () => giver,
    computers: () => [computer],
    box: () => ({
      request: async <T,>(method: string, params?: unknown): Promise<T> => {
        const id = (params as { done?: string } | undefined)?.done
        if (method === 'devices.offers' && !id) return { offers: swap ? swap([...onBox]) : [...onBox] } as T
        if (method === 'devices.offers' && id) {
          done.push(id)
          onBox.splice(onBox.findIndex((r) => r.id === id) >>> 0, 1)
          return { ok: true } as T
        }
        throw new Error(`unexpected ${method}`)
      }
    }),
    onFile: () => onFile,
    save: (a) => void saved.push(a),
    log: () => {}
  })
  const offer = (a: OfferAccount = account(), signer: DeviceKeys = mini, toKey = giver.sealPublic, issuedAt = clock.now): string => {
    const id = offerId('env_mini', a.service, a.profile.accountId)
    onBox.push({ id, envId: 'env_mini', at: 1, offer: sealOffer({ v: 1, id, from: 'env_mini', fromKey: signer.signPublic, toKey, issuedAt }, a, signer.signPrivate) })
    return id
  }
  return { offers, offer, onBox, onFile, saved, done, computer, settings, clock, picks, changes: () => changed, swapWith: (fn: typeof swap) => void (swap = fn) }
}

describe("the giver's press on an offered sign-in", () => {
  it('lists what one of his own computers offered, and adds it on his press as this Mac\'s own', async () => {
    const r = rig()
    const id = r.offer()
    expect(await r.offers.offered()).toEqual([{ id, envId: 'env_mini', computer: 'Mac mini', service: 'claude-code', account: 'u-new', email: 'new@x', at: 1 }])
    // Listing changes nothing.
    expect(r.saved).toEqual([])
    expect(await r.offers.answer(id, true)).toEqual({ ok: true })
    expect(r.saved.map((a) => [a.service, a.profile.accountId, a.profile.name])).toEqual([['claude-code', 'u-new', 'new@x']])
    // "All computers" holds where he picked accounts for one.
    expect(r.picks).toEqual(['claude-code:u-new'])
    // A second press on the same offer, from another window, adds nothing.
    r.offer()
    expect(await r.offers.answer(id, true)).toEqual({ ok: false, reason: 'refused' })
    expect(r.saved).toHaveLength(1)
    expect(r.done).toEqual([id, id])
    expect(r.changes()).toBe(2)
  })

  it("keeps only the fields a given computer may hold, never the desktop app's session", async () => {
    const r = rig()
    const id = r.offer(account({}, claudeBlob('u-new', 'new@x', { appSession: [{ name: 'sessionKey', value: 'fake' }] })))
    expect(await r.offers.answer(id, true)).toEqual({ ok: true })
    expect(Object.keys(JSON.parse(r.saved[0].blob)).sort()).toEqual(['keychain', 'oauthAccount', 'tokenKind'])
  })

  it('refuses an offer whose token names another account than its label', async () => {
    const r = rig()
    r.offer(account({}, claudeBlob('u-someone-else', 'new@x')))
    r.offer(account({ accountId: 'u-two', email: 'two@x', name: 'two@x' }, claudeBlob('u-two', 'not-two@x')))
    expect(await r.offers.offered()).toEqual([])
    expect(r.done).toHaveLength(2)
  })

  it('takes the offer he saw: a box that files another under its id, or shows an answered or old one again, is refused', async () => {
    const r = rig()
    const id = r.offer()
    const other = account({ accountId: 'u-other', email: 'other@x', name: 'other@x' }, claudeBlob('u-other', 'other@x'))
    r.offer(other)
    const otherRow = r.onBox[1]
    r.swapWith((rows) => rows.map((row) => (row.id === id ? { ...otherRow, id } : row)))
    expect(await r.offers.answer(id, true)).toEqual({ ok: false, reason: 'refused' })
    expect(r.saved).toEqual([])
    r.swapWith(null)
    // Declined, then shown again by the box: refused.
    const again = r.offer(account({ accountId: 'u-3', email: 'three@x', name: 'three@x' }, claudeBlob('u-3', 'three@x')))
    const kept = r.onBox.find((row) => row.id === again)!
    expect(await r.offers.answer(again, false)).toEqual({ ok: true })
    expect(JSON.parse(r.settings.get(ANSWERED_SETTING)!)).toHaveProperty([again])
    r.onBox.push(kept)
    expect((await r.offers.offered()).map((o) => o.id)).not.toContain(again)
    // Issued more than thirty days ago.
    r.offer(account({ accountId: 'u-4', email: 'four@x', name: 'four@x' }, claudeBlob('u-4', 'four@x')), undefined, undefined, T0 - 31 * 86_400_000)
    expect((await r.offers.offered()).map((o) => o.account)).not.toContain('u-4')
  })

  it('Decline lets it go and adds nothing', async () => {
    const r = rig()
    const id = r.offer()
    expect(await r.offers.answer(id, false)).toEqual({ ok: true })
    expect(r.saved).toEqual([])
    expect(await r.offers.offered()).toEqual([])
  })

  it('never lands over an account, or an email, already here, and keeps a name apart', async () => {
    const r = rig()
    r.onFile.push({ name: 'mine', accountId: 'u-new' })
    const same = r.offer()
    expect(await r.offers.answer(same, true)).toEqual({ ok: false, reason: 'on-file' })
    r.onFile.splice(0, 1, { name: 'other', accountId: 'u-other', email: 'NEW@x' })
    expect(await r.offers.offered()).toEqual([])
    r.onFile.splice(0, 1, { name: 'NEW@X', accountId: 'u-other' })
    r.onBox.length = 0
    r.settings.clear()
    const named = r.offer()
    expect(await r.offers.answer(named, true)).toEqual({ ok: true })
    expect(r.saved[0].profile.name).toBe('new@x (2)')
  })

  it('refuses an offer another key signed, one not sealed to this Mac, and one with a refresh token', async () => {
    const r = rig()
    r.offer(account(), generateDeviceKeys())
    r.offer(account(), undefined, generateDeviceKeys().sealPublic)
    r.onBox.push({ ...r.onBox[0], id: 'other-id' })
    r.offer(account({ accountId: 'u-r', email: 'r@x', name: 'r@x' }, JSON.stringify({ keychain: JSON.stringify({ claudeAiOauth: { accessToken: 'a', refreshToken: 'r', expiresAt: 1 } }), oauthAccount: { accountUuid: 'u-r', emailAddress: 'r@x' } })))
    expect(await r.offers.offered()).toEqual([])
    expect(r.done).toHaveLength(4)
    expect(r.saved).toEqual([])
  })

  it('takes nothing from a computer that is given, managed or stopped here, whatever the box says', async () => {
    for (const kind of ['given', 'managed'] as const) {
      const r = rig(kind)
      const id = r.offer()
      expect(await r.offers.answer(id, true)).toEqual({ ok: false, reason: 'refused' })
      expect(r.saved).toEqual([])
    }
    const r = rig()
    r.computer.state = 'stopped'
    const id = r.offer()
    expect(await r.offers.answer(id, true)).toEqual({ ok: false, reason: 'refused' })
    expect(await r.offers.answer('gone', true)).toEqual({ ok: false, reason: 'gone' })
  })
  it("reads whose a Meta key or a Muse login is from the token itself", async () => {
    expect(await tokenIdentity('claude-code', claudeBlob('u9', 'nine@x'))).toEqual({ accountId: 'u9', email: 'nine@x' })
    expect(await tokenIdentity('claude-code', '{}')).toBeNull()
    expect(await tokenIdentity('codex', '{}')).toBeNull()
  })
})
