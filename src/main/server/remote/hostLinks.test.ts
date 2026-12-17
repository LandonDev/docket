import { describe, expect, it } from 'vitest'
import type { ServerFrame } from '@shared/contract'
import type { MacBridgePush } from '@shared/contract-macbridge'
import { HostLinks, RelayRoster } from './hostLinks'
import { PeerAnswerLost, PeerCallDropped, PeerCalls, PeerOfflineError, answerLost, handlePeerRequest, type LinkRequest } from './peerCalls'

const MAC = `env_${'m'.repeat(22)}`
const BOX = `env_${'b'.repeat(22)}`
const OLD = `env_${'o'.repeat(22)}`

/** A fake peer registered on this host's PeerCalls, answering every call with its method and params. */
function registered(calls: PeerCalls, envId: string, offers: string[], connection: number): void {
  const socket = {
    connection,
    keyId: 'k',
    remote: true,
    send: (frame: ServerFrame) => {
      if (!('push' in frame) || frame.push !== 'peer.call') return
      const call = frame as Extract<MacBridgePush, { push: 'peer.call' }>
      handlePeerRequest(calls, socket, { method: 'peer.reply', params: { callId: call.callId, ok: true, result: { via: 'registered', method: call.method, params: call.params } } })
    }
  }
  handlePeerRequest(calls, socket, { method: 'peer.register', params: { from: envId, offers } })
}

function setup() {
  const calls = new PeerCalls(BOX, () => {})
  const links: Record<string, LinkRequest | null> = {}
  const sent: { id: string; method: string; params: unknown; timeoutMs?: number }[] = []
  const link = (id: string, up = true): void => {
    links[id] = up
      ? async (method, params, opts) => {
          sent.push({ id, method, params, timeoutMs: opts?.timeoutMs })
          return { via: 'link', method }
        }
      : null
  }
  const hosts = new HostLinks({ calls, offer: 'threads', link: (id) => links[id] ?? null, linkIds: () => Object.keys(links) })
  return { calls, hosts, link, sent }
}

describe('HostLinks', () => {
  it('reaches a host registered here with the offer by peer.call, and a host linked from here by a request on its listener', async () => {
    const { calls, hosts, link, sent } = setup()
    registered(calls, MAC, ['mac-bridge', 'threads'], 1)
    link(BOX)
    expect(hosts.reachable()).toEqual([
      { id: MAC, via: 'registered' },
      { id: BOX, via: 'link' }
    ])
    expect(hosts.via(MAC)).toBe('registered')
    expect(hosts.via(BOX)).toBe('link')
    expect(await hosts.call(MAC, 'thread.check', { caller: 'c', args: {} }, 5_000)).toMatchObject({ via: 'registered', method: 'thread.check' })
    expect(await hosts.call(BOX, 'thread.start', { caller: 'c', args: {} }, 7_000)).toMatchObject({ via: 'link', method: 'thread.start' })
    expect(sent).toEqual([{ id: BOX, method: 'thread.start', params: { caller: 'c', args: {} }, timeoutMs: 7_000 }])
  })
  it('a host registered without the offer is named as such; one nowhere is offline; a saved link that is down is not reachable', async () => {
    const { calls, hosts, link } = setup()
    registered(calls, OLD, ['mac-bridge'], 2)
    link(BOX, false)
    expect(hosts.reachable()).toEqual([])
    expect(hosts.via(OLD)).toBeNull()
    expect(hosts.refusal(OLD)).toContain('offers no threads')
    expect(hosts.refusal(MAC)).toContain('no live link')
    expect(hosts.refusal(BOX)).toContain('no live link')
    await expect(hosts.call(BOX, 'thread.check', {}, 1_000)).rejects.toBeInstanceOf(PeerOfflineError)
    await expect(hosts.call(MAC, 'thread.check', {}, 1_000)).rejects.toBeInstanceOf(PeerOfflineError)
  })
  it("a call that went out and lost its answer stays lost through HostLinks, on both routes; offline before the call is not lost (Sol R17-S1)", async () => {
    const links: Record<string, LinkRequest | null> = {}
    const calls = new PeerCalls(BOX, () => {})
    const h = new HostLinks({ calls, offer: 'threads', link: (id) => links[id] ?? null, linkIds: () => Object.keys(links) })
    // The outgoing link: its deadline, and its socket closing under the request (the link gone with it).
    links[BOX] = async () => {
      throw new PeerAnswerLost('thread.start on box timed out')
    }
    expect(answerLost(await h.call(BOX, 'thread.start', {}, 1_000).catch((e: unknown) => e))).toBe(true)
    links[BOX] = async () => {
      links[BOX] = null
      throw new PeerCallDropped(BOX, 'box closed the socket')
    }
    const closed = await h.call(BOX, 'thread.start', {}, 1_000).catch((e: unknown) => e)
    expect(closed).toBeInstanceOf(PeerOfflineError)
    expect(answerLost(closed)).toBe(true)
    // The registered route: the Mac's socket closes with the call out.
    const socket = { connection: 9, keyId: 'k', remote: true, send: () => {} }
    handlePeerRequest(calls, socket, { method: 'peer.register', params: { from: MAC, offers: ['threads'] } })
    const out = h.call(MAC, 'thread.start', {}, 60_000).catch((e: unknown) => e)
    calls.drop(9)
    expect(answerLost(await out)).toBe(true)
    // Offline before the call went out: the host out of reach, never lost.
    expect(answerLost(await h.call(MAC, 'thread.start', {}, 1_000).catch((e: unknown) => e))).toBe(false)
  })
  it('a link that drops under a request reads as the host out of reach; another failure passes through', async () => {
    const { hosts } = setup()
    const links: Record<string, LinkRequest | null> = {}
    const h = new HostLinks({ calls: new PeerCalls(BOX, () => {}), offer: 'threads', link: (id) => links[id] ?? null, linkIds: () => Object.keys(links) })
    links[BOX] = async () => {
      links[BOX] = null
      throw new Error('socket closed')
    }
    await expect(h.call(BOX, 'thread.check', {}, 1_000)).rejects.toBeInstanceOf(PeerOfflineError)
    links[BOX] = async () => {
      throw new Error('unknown session: x')
    }
    await expect(h.call(BOX, 'thread.check', {}, 1_000)).rejects.toThrow('unknown session: x')
    expect(hosts.reachable()).toEqual([])
  })
})

describe('HostLinks: the way through the box (lane E4)', () => {
  const MINI = `env_${'i'.repeat(22)}`
  const PC = `env_${'p'.repeat(22)}`
  const SELF = `env_${'s'.repeat(22)}`
  function relaySetup(boxFeatures: string[] = ['threads.forward']) {
    const calls = new PeerCalls(SELF, () => {})
    const roster = new RelayRoster()
    let boxUp = true
    const sent: { method: string; params: unknown; timeoutMs?: number }[] = []
    let answer: (method: string, params: unknown) => unknown = () => ({ ok: true })
    const hosts = new HostLinks({
      calls,
      offer: 'threads',
      link: (id) => (id === BOX && boxUp ? async (method, params, opts) => (sent.push({ method, params, timeoutMs: opts?.timeoutMs }), answer(method, params)) : null),
      linkIds: () => [BOX],
      features: () => boxFeatures,
      self: SELF,
      listed: (box) => roster.rows(box)
    })
    roster.set(BOX, [
      { environmentId: SELF, link: 'up', features: ['threads.forward'], kind: 'own' },
      { environmentId: BOX, link: 'up', features: ['threads.forward'] },
      { environmentId: MINI, link: 'up', features: ['threads.forward', 'threads.startOnce'], kind: 'own' },
      { environmentId: PC, link: 'up', features: ['threads.forward'], kind: 'given' },
      { environmentId: OLD, link: 'up', features: [], kind: 'own' }
    ])
    return { hosts, roster, sent, setAnswer: (f: typeof answer) => (answer = f), boxDown: () => (boxUp = false) }
  }

  it('carries protected writes only when both the box and target know the mark', async () => {
    const msg = { caller: { projectPress: true }, args: { message: 'later' } }
    const old = relaySetup()
    await expect(old.hosts.call(MINI, 'thread.send', msg, 3000)).rejects.toThrow(BOX)
    expect(old.sent).toHaveLength(0)
    const { hosts, roster, sent } = relaySetup(['threads.forward', 'threads.projectPress'])
    await expect(hosts.call(MINI, 'thread.send', msg, 3000)).rejects.toThrow(MINI)
    expect(sent).toHaveLength(0)
    roster.set(BOX, [{ environmentId: MINI, link: 'up', features: ['threads.forward', 'threads.projectPress'], kind: 'own' }])
    await hosts.call(MINI, 'thread.send', msg, 3000)
    expect(sent).toMatchObject([{ method: 'thread.forward', params: { params: msg } }])
  })

  it("reaches one of his own computers the box lists up by thread.forward to the box; never itself, the box, a given computer or an older app", async () => {
    const { hosts, sent } = relaySetup()
    expect(hosts.reachable()).toEqual([
      { id: BOX, via: 'link' },
      { id: MINI, via: 'relay' }
    ])
    expect(hosts.via(MINI)).toBe('relay')
    expect(hosts.via(PC)).toBeNull()
    expect(hosts.via(SELF)).toBeNull()
    expect(hosts.offers(MINI, 'threads.startOnce')).toBe(true)
    expect(hosts.offers(MINI, 'threads.reach')).toBe(false)
    expect(hosts.refusal(PC)).toMatch('only his own computers')
    expect(hosts.refusal(OLD)).toMatch('an older app there')
    await hosts.call(MINI, 'thread.start', { caller: 'c', args: {} }, 7_000)
    expect(sent).toEqual([{ method: 'thread.forward', params: { target: MINI, method: 'thread.start', params: { caller: 'c', args: {} }, deadlineMs: 7_000 }, timeoutMs: 12_000 }])
  })

  it('a box that carries no forwards, or a computer it lists down, is no way; the box answering offline, or its link gone, reads as the host offline', async () => {
    expect(relaySetup([]).hosts.via(MINI)).toBeNull()
    const { hosts, roster, setAnswer, boxDown } = relaySetup()
    roster.onPush(BOX, { push: 'hosts', host: { environmentId: MINI, link: 'down', features: ['threads.forward'], kind: 'own' } })
    expect(hosts.via(MINI)).toBeNull()
    expect(hosts.refusal(MINI)).toMatch('no live link to the box')
    roster.onPush(BOX, { push: 'presence', hosts: [{ environmentId: MINI, link: 'up', features: ['threads.forward'], kind: 'own' }] })
    expect(hosts.via(MINI)).toBe('relay')
    setAnswer(() => {
      throw new Error(`host offline: ${MINI} has no live link to the box`)
    })
    await expect(hosts.call(MINI, 'thread.check', {}, 5_000)).rejects.toBeInstanceOf(PeerOfflineError)
    setAnswer(() => {
      throw new Error('forbidden: a given computer takes no threads')
    })
    await expect(hosts.call(MINI, 'thread.check', {}, 5_000)).rejects.toThrow('forbidden')
    boxDown()
    expect(hosts.via(MINI)).toBeNull()
  })

  it("the roster takes the box's hosts.facts answer when the link comes up, and keeps what it had when none comes", async () => {
    const roster = new RelayRoster()
    await roster.ask(BOX, async () => ({ hosts: [{ environmentId: MINI, name: 'Mac mini', link: 'up', kind: 'own', features: ['threads.forward'], facts: {} }, { bad: true }] }))
    expect(roster.rows(BOX)).toEqual([{ environmentId: MINI, name: 'Mac mini', link: 'up', kind: 'own', features: ['threads.forward'] }])
    expect(roster.nameOf(MINI)).toBe('Mac mini')
    await roster.ask(BOX, async () => {
      throw new Error('older box')
    })
    expect(roster.rows(BOX)).toHaveLength(1)
  })
})

