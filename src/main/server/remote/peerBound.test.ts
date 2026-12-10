import { describe, expect, it } from 'vitest'
import { METHOD_CAPABILITY } from '@shared/capabilities'
import { BOUND_PEER_METHODS, BoundWatch, boundMiss, isBound, type BoundCall } from './peerBound'

const MAC = 'env_mac'

/** A box where `MAC` registered on connection 1, and connection 2 signed in with a key and registered as nothing. */
const call = (method: string, connection: number, params: unknown = {}, local = false): BoundCall => ({
  method,
  params,
  local,
  connection,
  connectionOf: (envId) => (envId === MAC ? 1 : null),
  environmentOf: (c) => (c === 1 ? MAC : null)
})

describe('the methods bound to a computer\'s registered socket', () => {
  it('every one is a peer method the contract knows, and none is listed twice', () => {
    expect(new Set(BOUND_PEER_METHODS).size).toBe(BOUND_PEER_METHODS.length)
    const unknown = BOUND_PEER_METHODS.filter((method) => !(method in METHOD_CAPABILITY))
    expect(unknown).toEqual([])
    for (const method of ['accounts.pull', 'accounts.push', 'accounts.removed', 'accounts.headroom', 'harness.manifest', 'memory.exchange', 'catalog.link', 'catalog.exchange', 'code.latest', 'code.chunk', 'devices.claimGiver', 'devices.post', 'session.import.begin', 'session.export.begin', 'away.apply', 'wip.put', 'macBridge.asks.report'])
      expect(isBound(method)).toBe(true)
  })

  it.each(BOUND_PEER_METHODS)('%s on a socket that registered as no computer is a miss, whether or not it names one', (method) => {
    expect(boundMiss(call(method, 2))).toEqual({ method, from: null, words: `forbidden: ${method} is for a computer's registered link, and this link registered as none` })
    expect(boundMiss(call(method, 2, { from: MAC }))).toEqual({ method, from: MAC, words: `forbidden: ${method} came as ${MAC} on a link that is not registered as that computer` })
  })

  it.each(BOUND_PEER_METHODS)('%s on its computer\'s registered socket runs', (method) => {
    expect(boundMiss(call(method, 1))).toBeNull()
    expect(boundMiss(call(method, 1, { from: MAC }))).toBeNull()
  })

  it('a registered socket that names another computer is a miss: the id is never rewritten to fit', () => {
    expect(boundMiss(call('accounts.pull', 1, { from: 'env_other' }))).toMatchObject({ from: 'env_other' })
    // a `from` that is no string names nobody: the socket's own registration decides
    expect(boundMiss(call('accounts.pull', 1, { from: 7 }))).toBeNull()
    expect(boundMiss(call('accounts.pull', 2, null))).toMatchObject({ from: null })
  })

  it('the host\'s own socket is exempt, and a method off the list is none of its business', () => {
    expect(boundMiss(call('accounts.pull', 2, { from: MAC }, true))).toBeNull()
    for (const method of ['peer.register', 'session.move', 'crossHost.start', 'ports.open', 'relay.open', 'doctor.get']) {
      expect(isBound(method)).toBe(false)
      expect(boundMiss(call(method, 2, { from: MAC }))).toBeNull()
    }
  })
})

describe('BoundWatch', () => {
  const T0 = 1_800_000_000_000
  const miss = (method: string, from: string | null = MAC) => ({ method, from, words: '' })

  it('counts every miss by method, computer and key, and logs a kind at once and then every ten minutes', () => {
    const lines: string[] = []
    const watch = new BoundWatch(T0, (line) => lines.push(line))
    watch.note(miss('accounts.pull'), 'Landon Mac', false, T0)
    watch.note(miss('accounts.pull'), 'Landon Mac', false, T0 + 1_000)
    watch.note(miss('accounts.pull'), 'Landon Mac', false, T0 + 9 * 60_000)
    expect(lines).toEqual(['accounts.pull would be refused (env_mac, key "Landon Mac"): the link is not registered as that computer; it ran, since peers.identity.enforce is off (1 so far)'])
    watch.note(miss('accounts.pull'), 'Landon Mac', false, T0 + 11 * 60_000)
    expect(lines[1]).toContain('(4 so far)')
    // another key, another computer and another method are kinds of their own
    watch.note(miss('accounts.pull'), 'Purdue PC', false, T0 + 2)
    watch.note(miss('code.latest', null), null, false, T0 + 3)
    expect(lines.slice(2)).toEqual([
      'accounts.pull would be refused (env_mac, key "Purdue PC"): the link is not registered as that computer; it ran, since peers.identity.enforce is off (1 so far)',
      'code.latest would be refused (no computer named, key unnamed): the link registered as no computer; it ran, since peers.identity.enforce is off (1 so far)'
    ])
    expect(watch.since).toBe(T0)
    expect(watch.list()).toEqual([
      { method: 'accounts.pull', from: MAC, key: 'Landon Mac', count: 4, firstAt: T0, lastAt: T0 + 11 * 60_000, refused: false },
      { method: 'accounts.pull', from: MAC, key: 'Purdue PC', count: 1, firstAt: T0 + 2, lastAt: T0 + 2, refused: false },
      { method: 'code.latest', from: null, key: null, count: 1, firstAt: T0 + 3, lastAt: T0 + 3, refused: false }
    ])
  })

  it('says a refusal as one, and speaks at once when the switch turns', () => {
    const lines: string[] = []
    const watch = new BoundWatch(T0, (line) => lines.push(line))
    watch.note(miss('away.apply'), 'k', false, T0)
    watch.note(miss('away.apply'), 'k', true, T0 + 1)
    watch.note(miss('away.apply'), 'k', true, T0 + 2)
    expect(lines).toEqual([
      'away.apply would be refused (env_mac, key "k"): the link is not registered as that computer; it ran, since peers.identity.enforce is off (1 so far)',
      'away.apply refused (env_mac, key "k"): the link is not registered as that computer (2 so far)'
    ])
    expect(watch.list()).toMatchObject([{ count: 3, refused: true }])
  })

  it('keeps two hundred kinds, the newest', () => {
    const watch = new BoundWatch(T0, () => {})
    for (let i = 0; i < 205; i++) watch.note(miss('accounts.pull', `env_${i}`), null, false, T0 + i)
    const kept = watch.list()
    expect(kept).toHaveLength(200)
    expect(kept[0].from).toBe('env_5')
    expect(kept.at(-1)?.from).toBe('env_204')
  })
})
