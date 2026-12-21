import { describe, expect, it, vi } from 'vitest'
import { MacCannotSign, PublishWaits, noSigningIdentity, type PublishRun } from '@shared/contract-publish'
import { PeerCalls, PeerOfflineError } from './peerCalls'
import { PeerPublish } from './peerPublish'
import { defaultMac } from '@shared/hostOrder'
import { macChoice, type MacChoice } from './macChoice'

const args = { sha: 'a'.repeat(40), branch: 'master', version: '1.0.277', notes: 'Ship the fixes' }
const result: PublishRun = { ok: true, exit: 0, version: args.version, text: 'Published 1.0.277' }

/** `giver` is the giver's Mac; an id starting `pc` is a PC. */
const isMac = (id: string): boolean => !id.startsWith('pc')
const pick = (online: readonly string[]): string | null => defaultMac([], online.filter(isMac), 'giver')
const macs: MacChoice = { isMac, pick, canPublish: () => true, release: (online, own) => (own && isMac(own) && online.includes(own) ? own : pick(online)) }

function setup(ids = ['mac'], bridge: string | null = null) {
  let resolve!: (value: PublishRun) => void
  let reject!: (err: Error) => void
  const waiting = new Promise<PublishRun>((yes, no) => {
    resolve = yes
    reject = no
  })
  const order: string[] = []
  const call = vi.fn<PeerCalls['call']>((_envId, method) => {
    order.push(method)
    return (method === 'publish.start' ? waiting : Promise.resolve({ stopped: true })) as never
  })
  const calls = {
    online: vi.fn(
      (id: string, offer?: string) => ids.includes(id) && (!offer || offer === 'publish')
    ),
    registeredIds: vi.fn(() => ids),
    call,
    cancel: vi.fn(() => {
      order.push('cancel')
      reject(new Error('stopped'))
      return true
    })
  }
  const peer = new PeerPublish({
    environmentId: 'box',
    calls: calls as unknown as PeerCalls,
    macPeerOf: () => bridge,
    macs
  })
  return { peer, calls, resolve, reject, order }
}

describe('PeerPublish', () => {
  it('waits for the offline Mac, or names each linked Mac that cannot publish, before sending a call', () => {
    const calls = new PeerCalls('box', () => {})
    const send = vi.fn()
    calls.register({ connection: 1, keyId: 'mini', send }, {
      from: 'env_mini', offers: ['publish'], name: "Landon's Mac Mini", hasReleaseCheckout: false
    })
    const peer = (offline: string | null) => new PeerPublish({
      environmentId: 'box', calls, macPeerOf: () => null,
      macs: macChoice({ calls, giverKey: () => 'giver' }),
      offlineMac: () => offline
    })
    const waited = (p: PeerPublish): PublishWaits => {
      try {
        p.start('thread', args, vi.fn())
      } catch (err) {
        if (err instanceof PublishWaits) return err
        throw err
      }
      throw new Error('no wait')
    }
    expect(waited(peer('MacBook Pro'))).toMatchObject({ mac: 'MacBook Pro', why: 'it is not linked' })
    expect(waited(peer(null))).toMatchObject({ mac: 'a Mac that can publish', why: "Landon's Mac Mini has no checkout to publish from" })
    calls.register({ connection: 2, keyId: 'air', send }, { from: 'env_air', offers: ['publish'], name: 'MacBook Air', hasReleaseCheckout: true, canSign: false })
    expect(waited(peer(null)).why).toBe("Landon's Mac Mini has no checkout to publish from; MacBook Air has no signing identity")
    expect(send).not.toHaveBeenCalled()
    // No Mac known at all: no wait would end, so the step fails.
    const none = new PeerPublish({ environmentId: 'box', calls: new PeerCalls('box', () => {}), macPeerOf: () => null })
    expect(() => none.resolveMac('thread')).toThrow('No linked Mac can publish (no Mac paired).')
  })

  it('a Mac that can sign and has the checkout is asked', () => {
    const calls = new PeerCalls('box', () => {})
    calls.register({ connection: 1, keyId: 'pro', send: vi.fn() }, { from: 'env_pro', offers: ['publish'], name: 'MacBook Pro', hasReleaseCheckout: true, canSign: true })
    calls.register({ connection: 2, keyId: 'mini', send: vi.fn() }, { from: 'env_mini', offers: ['publish'], name: 'Mac Mini', hasReleaseCheckout: true, canSign: false })
    const peer = new PeerPublish({ environmentId: 'box', calls, macPeerOf: () => 'env_mini', macs: macChoice({ calls, giverKey: () => null }) })
    expect(peer.resolveMac('thread')).toBe('env_pro')
  })

  it("a Mac that answers the publish 'no signing identity' is out of the choice until it registers again: the next Mac is asked, or the step waits", async () => {
    const calls = new PeerCalls('box', () => {})
    // The Mac mini said it could sign when it linked; its Keychain says otherwise when the publish is asked.
    calls.register({ connection: 1, keyId: 'mini', send: vi.fn() }, { from: 'env_mini', offers: ['publish'], name: 'Mac Mini', hasReleaseCheckout: true, canSign: true })
    const refusal = noSigningIdentity('Mac Mini')
    vi.spyOn(calls, 'call').mockRejectedValue(new Error(refusal))
    const peer = new PeerPublish({ environmentId: 'box', calls, macPeerOf: () => null, macs: macChoice({ calls, giverKey: () => null }) })
    expect(peer.resolveMac('thread')).toBe('env_mini')
    const err = await peer.start('thread', args, () => {}).done.then(
      () => null,
      (e: unknown) => e
    )
    expect(err).toBeInstanceOf(MacCannotSign)
    expect(err).toMatchObject({ mac: 'env_mini', message: refusal })
    expect(calls.info('env_mini')?.canSign).toBe(false)
    // Nobody else can: the step waits, and its line says why.
    expect(() => peer.resolveMac('thread')).toThrow(new PublishWaits('a Mac that can publish', 'Mac Mini has no signing identity'))
    // Another Mac that can is asked instead.
    calls.register({ connection: 2, keyId: 'pro', send: vi.fn() }, { from: 'env_pro', offers: ['publish'], name: 'MacBook Pro', hasReleaseCheckout: true, canSign: true })
    expect(peer.resolveMac('thread')).toBe('env_pro')
    // Its certificate arrives and it registers again (SigningWatch): it is in the choice again.
    calls.register({ connection: 1, keyId: 'mini', send: vi.fn() }, { from: 'env_mini', offers: ['publish'], name: 'Mac Mini', hasReleaseCheckout: true, canSign: true })
    expect(calls.info('env_mini')?.canSign).toBe(true)
  })

  it('picks the thread bridge peer when it offers publish, else the only registered publisher', () => {
    const multiple = setup(['first', 'second'], 'second')
    expect(multiple.peer.resolveMac('thread')).toBe('second')
    const only = setup(['first'], 'offline')
    expect(only.peer.resolveMac('thread')).toBe('first')
    expect(only.calls.registeredIds).toHaveBeenCalledWith('publish')
    expect(setup().peer.resolveMac('thread')).toBe('mac')
  })

  it('with several Macs, runs on the default one, never a PC', () => {
    expect(setup(['first', 'giver', 'pc1']).peer.resolveMac('thread')).toBe('giver')
    expect(setup(['second', 'first', 'pc1']).peer.resolveMac('thread')).toBe('first')
    expect(setup(['giver', 'pc1'], 'pc1').peer.resolveMac('thread')).toBe('giver')
  })

  it('refuses when no Mac publishes', () => {
    expect(() => setup([]).peer.resolveMac('thread')).toThrow('no Mac paired')
    expect(() => setup(['pc1']).peer.resolveMac('thread')).toThrow('no Mac paired')
  })

  it('sends the caller, args, 90 minute deadline and call id; joins lines across progress frames', async () => {
    const { peer, calls, resolve } = setup()
    const lines: string[] = []
    const run = peer.start('thread', args, (line) => lines.push(line))
    expect(calls.call).toHaveBeenCalledWith(
      'mac',
      'publish.start',
      { caller: { environmentId: 'box', sessionId: 'thread' }, args },
      90 * 60_000,
      { callId: expect.any(String), onProgress: expect.any(Function) }
    )
    const opts = calls.call.mock.calls[0][4]!
    opts.onProgress!({ seq: 0, chunk: 'buil', skipped: 0 })
    opts.onProgress!({ seq: 1, chunk: 'ding\r', skipped: 0 })
    opts.onProgress!({ seq: 2, chunk: '\nfirst\n\nlast', skipped: 0 })
    expect(lines).toEqual(['building', 'first', ''])
    resolve(result)
    await expect(run.done).resolves.toEqual(result)
    expect(lines).toEqual(['building', 'first', '', 'last'])
  })

  it('returns a failed job as a result', async () => {
    const { peer, resolve } = setup()
    const { done } = peer.start('thread', args, () => {})
    const failed = { ...result, ok: false, exit: 1, text: 'notarization failed' }
    resolve(failed)
    await expect(done).resolves.toEqual(failed)
  })

  it('rejects with the Mac refusal text', async () => {
    const { peer, reject } = setup()
    const { done } = peer.start('thread', args, () => {})
    reject(new Error('the tree has uncommitted changes; commit first'))
    await expect(done).rejects.toThrow('the tree has uncommitted changes; commit first')
  })

  it('turns a dropped link into the publish offline error', async () => {
    const { peer, reject } = setup()
    const { done } = peer.start('thread', args, () => {})
    reject(new PeerOfflineError('mac'))
    await expect(done).rejects.toThrow('the Mac went offline during the publish')
  })

  it('sends stop to the same Mac with a 30 second deadline, then cancels the start call', async () => {
    const { peer, calls, order } = setup()
    const run = peer.start('thread', args, () => {})
    const rejected = expect(run.done).rejects.toThrow('stopped')
    await run.stop()
    expect(calls.call.mock.calls[1]).toEqual([
      'mac',
      'publish.stop',
      { caller: { environmentId: 'box', sessionId: 'thread' }, args: {} },
      30_000
    ])
    expect(calls.cancel).toHaveBeenCalledWith(calls.call.mock.calls[0][4]!.callId, 'stopped')
    expect(order).toEqual(['publish.start', 'publish.stop', 'cancel'])
    await rejected
  })

  it('cancels the start call even when the stop RPC fails', async () => {
    const { peer, calls } = setup()
    const run = peer.start('thread', args, () => {})
    const rejected = expect(run.done).rejects.toThrow('stopped')
    calls.call.mockRejectedValueOnce(new PeerOfflineError('mac'))
    await expect(run.stop()).rejects.toBeInstanceOf(PeerOfflineError)
    expect(calls.cancel).toHaveBeenCalledOnce()
    await rejected
  })
})
