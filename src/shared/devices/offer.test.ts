import { describe, expect, it } from 'vitest'
import { canonicalJson, generateDeviceKeys, openSealed } from './keys'
import { isOfferAccount, offerFresh, offerId, offerSignedBy, openOffer, sealOffer, OFFER_TTL_MS, type OfferAccount, type OfferHeader } from './offer'

const giver = generateDeviceKeys()
const pc = generateDeviceKeys()
const header = (over: Partial<OfferHeader> = {}): OfferHeader => ({ v: 1, id: offerId('env_mini', 'muse-code', 'acct-muse'), from: 'env_mini', fromKey: pc.signPublic, toKey: giver.sealPublic, issuedAt: 1, ...over })
const account = (over: Partial<OfferAccount> = {}): OfferAccount => ({
  service: 'muse-code',
  mode: 'access',
  profile: { name: 'muse-work', accountId: 'acct-muse', email: 'him@example.com', createdAt: 1, static: true, owner: null },
  blob: '{"fake":"secret"}',
  expiresAt: null,
  ...over
})
const sender = { envId: 'env_mini', signPublic: pc.signPublic }

describe('a sign-in offered to the giver', () => {
  it('opens on the giver, signed by the computer that offered it', () => {
    const offer = sealOffer(header(), account(), pc.signPrivate)
    expect(offerSignedBy(offer, pc.signPublic)).toBe(true)
    const opened = openOffer(offer, giver, sender)
    expect(opened.ok && opened.account.profile.accountId).toBe('acct-muse')
  })

  it('carries nothing of the account in the clear', () => {
    const offer = sealOffer(header(), account(), pc.signPrivate)
    const wire = JSON.stringify(offer)
    expect(wire).not.toContain('acct-muse')
    expect(wire).not.toContain('him@example.com')
    expect(wire).not.toContain('fake')
  })

  it('refuses another sender, a bent header and another addressee', () => {
    const offer = sealOffer(header(), account(), pc.signPrivate)
    expect(openOffer(offer, giver, { envId: 'env_other', signPublic: pc.signPublic })).toEqual({ ok: false, reason: 'wrong-sender' })
    const stranger = generateDeviceKeys()
    expect(openOffer(offer, giver, { envId: 'env_mini', signPublic: stranger.signPublic })).toEqual({ ok: false, reason: 'wrong-sender' })
    expect(openOffer({ ...offer, header: { ...offer.header, issuedAt: 2 } }, giver, sender)).toEqual({ ok: false, reason: 'bad-signature' })
    expect(openOffer(offer, stranger, sender)).toEqual({ ok: false, reason: 'wrong-addressee' })
    // Signed by another key in the computer's name: the box's check fails too.
    const forged = sealOffer(header(), account(), stranger.signPrivate)
    expect(offerSignedBy(forged, pc.signPublic)).toBe(false)
    expect(openOffer(forged, giver, sender)).toEqual({ ok: false, reason: 'bad-signature' })
  })

  it('takes only a static grant of a service the giver gives', () => {
    expect(isOfferAccount(account())).toBe(true)
    expect(isOfferAccount(account({ service: 'codex' }))).toBe(false)
    expect(isOfferAccount(account({ service: 'cursor' }))).toBe(false)
    expect(isOfferAccount(account({ service: 'addon' }))).toBe(false)
    expect(isOfferAccount({ ...account(), mode: 'handoff' })).toBe(false)
    expect(isOfferAccount(account({ profile: { ...account().profile, static: false } as never }))).toBe(false)
    expect(isOfferAccount(account({ profile: { ...account().profile, owner: 'env_mini' } as never }))).toBe(false)
    expect(isOfferAccount({ ...account(), extra: 1 })).toBe(false)
    // A bare secret's name, and an empty address, are no account.
    expect(isOfferAccount(account({ profile: { ...account().profile, name: '~device-pins' } }))).toBe(false)
    expect(isOfferAccount(account({ profile: { ...account().profile, email: '' } }))).toBe(false)
    expect(() => sealOffer(header(), account({ service: 'codex' }), pc.signPrivate)).toThrow()
  })

  it("binds its id to the account, so a box cannot file one offer under another's id", () => {
    const bent = sealOffer(header({ id: offerId('env_mini', 'muse-code', 'acct-other') }), account(), pc.signPrivate)
    expect(offerSignedBy(bent, pc.signPublic)).toBe(true)
    expect(openOffer(bent, giver, sender)).toEqual({ ok: false, reason: 'malformed' })
    expect(offerId('env_mini', 'muse-code', 'acct-muse')).toBe(offerId('env_mini', 'muse-code', 'acct-muse'))
    expect(offerId('env_mini', 'muse-code', 'acct-muse')).not.toBe(offerId('env_other', 'muse-code', 'acct-muse'))
  })

  it('seals under its own label: the letter key opens no offer', () => {
    const offer = sealOffer(header(), account(), pc.signPrivate)
    expect(openSealed(giver.sealPrivate, giver.sealPublic, offer, Buffer.from(canonicalJson({ offer: offer.header })))).toBeNull()
  })

  it('lives thirty days, and not ahead of the clock', () => {
    expect(offerFresh(1_000, 1_000 + OFFER_TTL_MS)).toBe(true)
    expect(offerFresh(1_000, 1_001 + OFFER_TTL_MS)).toBe(false)
    expect(offerFresh(1_000 + 3_600_000, 1_000)).toBe(false)
  })
})
