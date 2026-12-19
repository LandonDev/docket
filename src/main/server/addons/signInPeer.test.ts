import { describe, expect, it } from 'vitest'
import { ADDON_SIGN_IN_OFFER, type AddonSignInWait } from '@shared/contract-addonSignIn'
import { SIGNIN_NO_MAC, SIGNIN_NOT_SYNCED } from '@shared/addonGrantWords'
import { PeerOfflineError } from '../remote/peerCalls'
import { defaultMac } from '@shared/hostOrder'
import type { MacChoice } from '../remote/macChoice'
import { AddonSignInMac, addonSignInOffers, addonSignInRoute, ADDON_SIGN_IN_REPLY_SLACK_MS } from './signInPeer'

function grants(canSignIn: boolean) {
  const waits: { id: string; waitMs: number; joinOnly: boolean; by?: string }[] = []
  const cancels: { id: string; by: string }[] = []
  return {
    waits,
    cancels,
    canSignIn,
    signInAndWait: async (id: string, opts: { waitMs: number; joinOnly: boolean; by?: string }): Promise<AddonSignInWait> => {
      waits.push({ id, ...opts })
      return { outcome: 'signed-in' }
    },
    cancelOwnSignIn: (id: string, by: string) => {
      cancels.push({ id, by })
      return 'cancelled' as const
    }
  }
}

function calls(offering: string[], opts: { online?: string[]; fail?: Error } = {}) {
  const sent: { env: string; method: string; params: unknown; timeoutMs: number }[] = []
  return {
    sent,
    online: (env: string, offer: string) => offer === ADDON_SIGN_IN_OFFER && (opts.online ?? offering).includes(env),
    registeredIds: (offer: string) => (offer === ADDON_SIGN_IN_OFFER ? offering : []),
    call: async <T,>(env: string, method: string, params: unknown, timeoutMs: number): Promise<T> => {
      sent.push({ env, method, params, timeoutMs })
      if (opts.fail) throw opts.fail
      return (method === 'addons.signIn' ? { outcome: 'waiting', joined: false } : 'none') as T
    }
  }
}

const args = { id: 'ad_s', name: 'slack', waitMs: 1000, joinOnly: false }

describe('addonSignInRoute', () => {
  it('signs in on this host when it opens a browser, naming the thread as the starter', async () => {
    const g = grants(true)
    const c = calls(['env_mac'])
    const route = addonSignInRoute({ environmentId: 'env_mac', grants: g, calls: c as never, macPeerOf: () => null })
    expect(await route.signIn({ id: 's1' }, args)).toEqual({ outcome: 'signed-in' })
    expect(await route.cancel({ id: 's1' }, 'ad_s')).toBe('cancelled')
    expect(g.waits).toEqual([{ id: 'ad_s', waitMs: 1000, joinOnly: false, by: 'env_mac:s1' }])
    expect(g.cancels).toEqual([{ id: 'ad_s', by: 'env_mac:s1' }])
    expect(c.sent).toEqual([])
  })

  it("from the box, asks the thread's bridged Mac, else the one Mac that offers, waiting past the Mac's own wait", async () => {
    const c = calls(['env_a', 'env_b'])
    const route = addonSignInRoute({ environmentId: 'env_box', grants: grants(false), calls: c as never, macPeerOf: (id) => (id === 's1' ? 'env_b' : null) })
    expect(await route.signIn({ id: 's1' }, args)).toEqual({ outcome: 'waiting', joined: false })
    expect(c.sent[0]).toEqual({ env: 'env_b', method: 'addons.signIn', params: { caller: { environmentId: 'env_box', sessionId: 's1' }, args }, timeoutMs: 1000 + ADDON_SIGN_IN_REPLY_SLACK_MS })
    // Two Macs and no bridge: the default Mac, here the one whose id sorts first.
    expect(await route.signIn({ id: 's2' }, args)).toEqual({ outcome: 'waiting', joined: false })
    expect(c.sent[1]).toMatchObject({ env: 'env_a', method: 'addons.signIn' })
    const one = calls(['env_a'])
    const single = addonSignInRoute({ environmentId: 'env_box', grants: grants(false), calls: one as never, macPeerOf: () => 'env_gone' })
    expect(await single.cancel({ id: 's3' }, 'ad_s')).toBe('none')
    expect(one.sent[0]).toMatchObject({ env: 'env_a', method: 'addons.signInCancel', params: { caller: { environmentId: 'env_box', sessionId: 's3' }, args: { id: 'ad_s' } } })
  })

  it("asks the default Mac, the giver's, and never a PC, even when the thread's bridge names one", async () => {
    const c = calls(['env_a', 'env_giver', 'env_pc'])
    const pick = (online: readonly string[]): string | null => defaultMac([], online.filter((id) => id !== 'env_pc'), 'env_giver')
    const macs: MacChoice = { isMac: (id) => id !== 'env_pc', pick, canPublish: () => true, release: pick }
    const route = addonSignInRoute({ environmentId: 'env_box', grants: grants(false), calls: c as never, macPeerOf: () => 'env_pc', macs })
    await route.signIn({ id: 's1' }, args)
    expect(c.sent[0]).toMatchObject({ env: 'env_giver', method: 'addons.signIn' })
    const pcOnly = addonSignInRoute({ environmentId: 'env_box', grants: grants(false), calls: calls(['env_pc']) as never, macPeerOf: () => null, macs })
    expect(await pcOnly.signIn({ id: 's1' }, args)).toEqual({ outcome: 'failed', error: SIGNIN_NO_MAC })
  })

  it('answers no Mac, and a Mac that went offline, in plain words', async () => {
    const none = addonSignInRoute({ environmentId: 'env_box', grants: grants(false), calls: calls([]) as never, macPeerOf: () => null })
    expect(await none.signIn({ id: 's1' }, args)).toEqual({ outcome: 'failed', error: SIGNIN_NO_MAC })
    await expect(none.cancel({ id: 's1' }, 'ad_s')).rejects.toThrow(SIGNIN_NO_MAC)
    const gone = addonSignInRoute({ environmentId: 'env_box', grants: grants(false), calls: calls(['env_a'], { fail: new PeerOfflineError('env_a') }) as never, macPeerOf: () => null })
    expect(await gone.signIn({ id: 's1' }, args)).toEqual({ outcome: 'failed', error: 'refused: the Mac went offline; call addon_sign_in again once it is back' })
    await expect(gone.cancel({ id: 's1' }, 'ad_s')).rejects.toThrow('the Mac went offline')
  })

  it('offers sign-in only from a host that opens a browser', () => {
    expect(addonSignInOffers(true)).toEqual([ADDON_SIGN_IN_OFFER])
    expect(addonSignInOffers(false)).toEqual([])
  })
})

describe('AddonSignInMac', () => {
  const mac = (g = grants(true), rows = ['ad_s']) =>
    new AddonSignInMac({ environments: () => [{ id: 'env_box' }], link: () => null, grants: g, addons: { get: (id) => (rows.includes(id) ? { id } : null) } })

  it("signs in for a known host's thread, the run named after that thread", async () => {
    const g = grants(true)
    expect(await mac(g).handle('addons.signIn', { caller: { environmentId: 'env_box', sessionId: 's1' }, args }, { from: 'env_box' })).toEqual({ outcome: 'signed-in' })
    expect(await mac(g).handle('addons.signInCancel', { caller: { environmentId: 'env_box', sessionId: 's1' }, args: { id: 'ad_s' } }, { from: 'env_box' })).toBe('cancelled')
    expect(g.waits[0]).toMatchObject({ by: 'env_box:s1' })
    expect(g.cancels).toEqual([{ id: 'ad_s', by: 'env_box:s1' }])
  })

  it('refuses an unknown host, a caller naming another host, no browser and extra arguments; a row not here yet waits for the sync', async () => {
    const params = { caller: { environmentId: 'env_box', sessionId: 's1' }, args }
    await expect(mac().handle('addons.signIn', params, { from: 'env_other' })).rejects.toThrow('does not know that host')
    await expect(mac().handle('addons.signIn', { ...params, caller: { environmentId: 'env_x', sessionId: 's1' } }, { from: 'env_box' })).rejects.toThrow('another host')
    await expect(mac(grants(false)).handle('addons.signIn', params, { from: 'env_box' })).rejects.toThrow(SIGNIN_NO_MAC)
    await expect(mac().handle('addons.signIn', { ...params, args: { ...args, extra: 1 } } as never, { from: 'env_box' })).rejects.toThrow()
    expect(await mac(grants(true), []).handle('addons.signIn', params, { from: 'env_box' })).toEqual({ outcome: 'failed', error: SIGNIN_NOT_SYNCED('slack') })
  })

  it('takes only its own peer calls', () => {
    expect(mac().onPeerPush('env_box', { push: 'peer.call', method: 'mac.run' } as never)).toBe(false)
    expect(mac().onPeerPush('env_box', { push: 'peer.call', method: 'addons.signIn' } as never)).toBe(true)
  })
})
