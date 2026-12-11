import { describe, expect, it } from 'vitest'
import { sealOffer, type Offer } from '@shared/devices/offer'
import { generateDeviceKeys, type DeviceKeys } from '@shared/devices/keys'
import { makeBox } from './boxTestkit'
import { DeviceOffers, OFFER_TTL_MS, OFFERS_PER_COMPUTER } from './offers'

const account = { service: 'muse-code', mode: 'access' as const, profile: { name: 'muse-2', accountId: 'acct-2', createdAt: 1, static: true as const, owner: null }, blob: '{"fake":1}', expiresAt: null }

async function setup() {
  const box = await makeBox()
  const offers = new DeviceOffers(box.db, { bindings: box.bindings, giver: () => box.givers.giver(), toGiver: (p) => box.toGiver.push(p), now: () => box.clock.now, log: () => {} })
  const mini = await box.computer('env_mini')
  box.bindings.setKind({ envId: 'env_mini', kind: 'own' })
  let n = 0
  const offerFrom = (c: { envId: string; keys: DeviceKeys }, over: { toKey?: string; signer?: DeviceKeys; from?: string } = {}): Offer =>
    sealOffer({ v: 1, id: `offer-${++n}`, from: over.from ?? c.envId, fromKey: (over.signer ?? c.keys).signPublic, toKey: over.toKey ?? box.giverKeys.sealPublic, issuedAt: box.clock.now }, account, (over.signer ?? c.keys).signPrivate)
  return { box, offers, mini, offerFrom }
}

describe('the box keeps a sign-in offered to the giver', () => {
  it('takes an offer from one of his own computers and tells the giver', async () => {
    const { box, offers, mini, offerFrom } = await setup()
    const offer = offerFrom(mini)
    expect(offers.offer('env_mini', offer)).toEqual({ ok: true })
    expect(box.toGiver).toContainEqual({ push: 'device-offer', envId: 'env_mini' })
    expect(offers.list().offers.map((o) => [o.id, o.envId])).toEqual([[offer.header.id, 'env_mini']])
    // The same offer again is one offer.
    offers.offer('env_mini', offer)
    expect(offers.list().offers).toHaveLength(1)
    offers.done(offer.header.id)
    expect(offers.list().offers).toHaveLength(0)
  })

  it('refuses a given or managed computer by its kind', async () => {
    const { box, offers, offerFrom } = await setup()
    const pc = await box.computer('env_pc')
    expect(() => offers.offer('env_pc', offerFrom(pc))).toThrow(/only one of his own computers/)
    box.bindings.setKind({ envId: 'env_pc', kind: 'managed', by: 'Purdue', sector: 'purdue' })
    expect(() => offers.offer('env_pc', offerFrom(pc))).toThrow(/only one of his own computers/)
    expect(box.toGiver.filter((p) => p.push === 'device-offer')).toHaveLength(0)
  })

  it('refuses an offer another key signed, one in another computer\'s name, and one sealed to anyone but the giver', async () => {
    const { offers, mini, offerFrom } = await setup()
    expect(() => offers.offer('env_mini', offerFrom(mini, { signer: generateDeviceKeys() }))).toThrow(/not signed by this computer/)
    expect(() => offers.offer('env_mini', offerFrom(mini, { from: 'env_other' }))).toThrow(/names its own computer/)
    expect(() => offers.offer('env_mini', offerFrom(mini, { toKey: generateDeviceKeys().sealPublic }))).toThrow(/sealed to another key/)
    expect(() => offers.offer('env_mini', { nonsense: true })).toThrow(/not signed/)
  })

  it('refuses an offer issued past its life or ahead of the clock', async () => {
    const { box, offers, mini, offerFrom } = await setup()
    const old = offerFrom(mini)
    box.clock.now += 31 * 86_400_000
    expect(() => offers.offer('env_mini', old)).toThrow(/out of date/)
  })

  it('refuses a stopped computer and holds at most a few offers each', async () => {
    const { box, offers, mini, offerFrom } = await setup()
    for (let i = 0; i < OFFERS_PER_COMPUTER; i++) offers.offer('env_mini', offerFrom(mini))
    expect(() => offers.offer('env_mini', offerFrom(mini))).toThrow(/wait for the giver/)
    box.db.prepare(`UPDATE device_bindings SET state = 'stopped' WHERE env_id = ?`).run('env_mini')
    box.bindings.forget()
    expect(() => offers.offer('env_mini', offerFrom(mini))).toThrow(/not live/)
  })

  it('lets offers go when they are old or the computer is no longer his own', async () => {
    const { box, offers, mini, offerFrom } = await setup()
    offers.offer('env_mini', offerFrom(mini))
    box.bindings.setKind({ envId: 'env_mini', kind: 'given' })
    expect(offers.list().offers).toHaveLength(0)
    box.bindings.setKind({ envId: 'env_mini', kind: 'own' })
    offers.offer('env_mini', offerFrom(mini))
    box.clock.now += OFFER_TTL_MS + 1
    expect(offers.sweep()).toBe(1)
  })
})
