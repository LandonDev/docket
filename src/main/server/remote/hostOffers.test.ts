import { describe, expect, it } from 'vitest'
import { ClientRequestSchema } from '@shared/contract'
import { PEER_OFFERS_MAX } from '@shared/contract-macbridge'
import { hostOffers } from './hostOffers'
import { bridgeOffers } from './macBridge'

/** What a Mac with everything on sends: bridge calls judged, computer use offered, add-on sign-in, a video service. */
const fullest = (): string[] => [...bridgeOffers(true, true), ...hostOffers({ addonSignIn: true, video: true, pages: true }, 'darwin')]

const register = (offers: string[]) =>
  ClientRequestSchema.safeParse({ id: 'r1', method: 'peer.register', params: { from: 'env_mac', offers } })

describe('the offers of peer.register', () => {
  it('a Mac that offers everything registers', () => {
    // 1.0.527 made this list 17 long against a cap of 16: the box answered `bad request` and the Mac never linked.
    const parsed = register(fullest())
    expect(parsed.success ? null : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)).toBeNull()
  })

  it('the fullest list is at most half the cap, so the next offers never meet it unseen', () => {
    expect(fullest().length).toBeGreaterThanOrEqual(17)
    expect(fullest().length * 2).toBeLessThanOrEqual(PEER_OFFERS_MAX)
  })

  it('names no offer twice', () => {
    const offers = fullest()
    expect(new Set(offers).size).toBe(offers.length)
  })

  it('offers project moves alongside the project stamp on each computer', () => {
    for (const platform of ['darwin', 'linux', 'win32'] as const) {
      const offers = hostOffers({ addonSignIn: false, video: false }, platform)
      expect(offers).toEqual(expect.arrayContaining(['threads.projectSector', 'threads.projectMove']))
    }
  })

  it('a list past the cap is still refused', () => {
    expect(register(Array.from({ length: PEER_OFFERS_MAX + 1 }, (_, i) => `offer-${i}`)).success).toBe(false)
  })

  it('a host with no display or add-on sign-in offers less', () => {
    expect(hostOffers({ addonSignIn: false, video: false }, 'linux')).not.toContain('video')
    expect(hostOffers({ addonSignIn: false, video: false }, 'win32')).not.toContain('publish')
    expect(hostOffers({ addonSignIn: false, video: false }, 'linux')).not.toContain('browser.pages')
    expect(hostOffers({ addonSignIn: false, video: false, pages: true }, 'darwin')).toContain('browser.pages')
  })
})
