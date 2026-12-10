import { describe, expect, it } from 'vitest'
import type { ServerFrame } from '@shared/contract'
import { IDENTITY_SHARED_MS, type HardwareSaid } from '@shared/hardware'
import { PEER_IDENTITY_PUSH, PeerCalls, type PeerSocket } from './peerCalls'
import { IdentityNotice, PeerIdentities, doctorIdentity, machineSaid, peerHardwareKey } from './peerIdentity'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const C = 'c'.repeat(64)
const MAC = 'env_mac'
const T0 = 1_800_000_000_000

function identities() {
  const settings = new Map<string, string>()
  const lines: string[] = []
  const ids = new PeerIdentities({
    getSetting: (key) => settings.get(key) ?? null,
    setSetting: (key, value) => void settings.set(key, value),
    settingsWithPrefix: (prefix) => new Map([...settings].filter(([key]) => key.startsWith(prefix))),
    log: (line) => lines.push(line)
  })
  return { ids, settings, lines }
}

describe('PeerIdentities', () => {
  it('keeps the first stamp it sees for an id, with its name, model and bundle', () => {
    const { ids, lines } = identities()
    expect(ids.of(MAC)).toBeNull()
    const first = ids.seen(MAC, { hardware: A, model: 'Mac17,11', name: 'Landons-MBP', bundle: '1.0.506' }, T0)
    expect(first).toEqual({ kind: 'holder', first: true, machine: { stamp: A, name: 'Landons-MBP', model: 'Mac17,11', bundle: '1.0.506', firstAt: T0, lastAt: T0 } })
    // The same machine again: when it was last seen moves, and so does what it runs; nothing else.
    const again = ids.seen(MAC, { hardware: A, model: 'Mac17,11', name: 'Landons-MBP', bundle: '1.0.507' }, T0 + 5)
    expect(again).toMatchObject({ kind: 'holder', first: false, machine: { firstAt: T0, lastAt: T0 + 5, bundle: '1.0.507' } })
    expect(ids.of(MAC)?.others).toEqual([])
    expect(ids.sharedFor(MAC, A, T0 + 5)).toBeNull()
    expect(lines).toEqual([])
  })

  it('notes another stamp under the id, logs it once, and never moves the holder', () => {
    const { ids, lines } = identities()
    ids.seen(MAC, { hardware: A, model: 'Mac17,11', name: 'Landons-MBP' }, T0)
    const other = ids.seen(MAC, { hardware: B, model: 'Mac16,5', name: 'Landons-MacBook-Pro-16' }, T0 + 10)
    expect(other).toMatchObject({ kind: 'other', first: true, machine: { stamp: B }, holder: { stamp: A } })
    expect(ids.seen(MAC, { hardware: B, model: 'Mac16,5', name: 'Landons-MacBook-Pro-16' }, T0 + 20)).toMatchObject({ kind: 'other', first: false })
    expect(ids.of(MAC)).toMatchObject({ holder: { stamp: A, lastAt: T0 }, others: [{ stamp: B, firstAt: T0 + 10, lastAt: T0 + 20 }] })
    expect(lines).toEqual(['two computers register as env_mac: "Landons-MBP" (Mac17,11) holds it, "Landons-MacBook-Pro-16" (Mac16,5) registered too'])
  })

  it('tells each of the two of the other, for a week after the other last registered', () => {
    const { ids } = identities()
    ids.seen(MAC, { hardware: A, model: 'Mac17,11', name: 'Fourteen' }, T0)
    ids.seen(MAC, { hardware: B, model: 'Mac16,5', name: 'Sixteen' }, T0 + 10)
    expect(ids.sharedFor(MAC, A, T0 + 20)).toEqual({ name: 'Sixteen', model: 'Mac16,5', at: T0 + 10 })
    expect(ids.sharedFor(MAC, B, T0 + 20)).toEqual({ name: 'Fourteen', model: 'Mac17,11', at: T0 })
    // The other one gone a week: the holder is alone again; the record stays.
    ids.seen(MAC, { hardware: A }, T0 + IDENTITY_SHARED_MS + 20)
    expect(ids.sharedFor(MAC, A, T0 + IDENTITY_SHARED_MS + 20)).toBeNull()
    expect(ids.of(MAC)?.others).toHaveLength(1)
    // A stamp the box never kept is no party to the id; nor is an id it holds nothing for.
    expect(ids.sharedFor(MAC, C, T0 + 20)).toBeNull()
    expect(ids.sharedFor('env_other', A, T0 + 20)).toBeNull()
  })

  it('keeps nothing for a registration with no stamp, a bad one, or one that is not a fresh read', () => {
    const { ids, settings } = identities()
    expect(ids.seen(MAC, { name: 'Old build' }, T0)).toEqual({ kind: 'unknown' })
    expect(ids.seen(MAC, { hardware: 'nope' }, T0)).toEqual({ kind: 'unknown' })
    expect(ids.seen(MAC, { hardware: A, hardwareUnverified: true }, T0)).toEqual({ kind: 'unknown' })
    expect(settings.size).toBe(0)
    // Held already, an unverified stamp neither moves the record nor counts as another machine.
    ids.seen(MAC, { hardware: A }, T0)
    const before = settings.get(peerHardwareKey(MAC))
    expect(ids.seen(MAC, { hardware: B, hardwareUnverified: true }, T0 + 1)).toEqual({ kind: 'unknown' })
    expect(settings.get(peerHardwareKey(MAC))).toBe(before)
  })

  it('keeps the eight newest other machines and lists every id it holds', () => {
    const { ids } = identities()
    ids.seen(MAC, { hardware: A }, T0)
    for (let i = 0; i < 10; i++) ids.seen(MAC, { hardware: String(i).repeat(64) }, T0 + 1 + i)
    expect(ids.of(MAC)?.others.map((m) => m.stamp[0])).toEqual(['9', '8', '7', '6', '5', '4', '3', '2'])
    ids.seen('env_pc', { hardware: C, model: 'Standard PC' }, T0)
    expect(ids.all().map((identity) => identity.environmentId).sort()).toEqual(['env_mac', 'env_pc'])
  })

  it('reads past a stored row that is not one', () => {
    const { ids, settings } = identities()
    settings.set(peerHardwareKey(MAC), '{nope')
    settings.set(peerHardwareKey('env_x'), JSON.stringify({ holder: { stamp: 'short' } }))
    expect(ids.of(MAC)).toBeNull()
    expect(ids.all()).toEqual([])
    expect(ids.seen(MAC, { hardware: A }, T0)).toMatchObject({ kind: 'holder', first: true })
  })
})

describe('peer.register and the machine', () => {
  function box() {
    const { ids, lines } = identities()
    const calls = new PeerCalls('env_box', () => {})
    calls.setIdentities(ids)
    const socket = (connection: number, keyName = 'Landon Mac') => {
      const frames: ServerFrame[] = []
      const s: PeerSocket = { connection, keyId: 'k1', keyName, send: (frame) => void frames.push(frame) }
      return { s, frames }
    }
    return { calls, ids, lines, socket }
  }

  it('the first machine registers as before and hears of no other', () => {
    const { calls, ids, socket } = box()
    const one = socket(1)
    expect(calls.register(one.s, { from: MAC, offers: ['mac-bridge'], hardware: A, model: 'Mac17,11', bundle: '1.0.506' })).toEqual({ environmentId: 'env_box' })
    expect(ids.of(MAC)?.holder).toMatchObject({ stamp: A, name: 'Landon Mac', model: 'Mac17,11', bundle: '1.0.506' })
    expect(one.frames).toEqual([])
  })

  it('a second machine under the id is registered, never refused: it hears of the first in the answer, and the socket it replaces in a push', () => {
    const { calls, lines, socket } = box()
    const one = socket(1)
    const two = socket(2)
    calls.register(one.s, { from: MAC, offers: ['mac-bridge'], name: 'Fourteen', hardware: A, model: 'Mac17,11' })
    const answer = calls.register(two.s, { from: MAC, offers: ['mac-bridge'], name: 'Sixteen', hardware: B, model: 'Mac16,5' })
    expect(answer).toMatchObject({ environmentId: 'env_box', identity: { name: 'Fourteen', model: 'Mac17,11' } })
    // Today's rule stands: the newest socket holds the id.
    expect(calls.connectionOf(MAC)).toBe(2)
    expect(one.frames).toEqual([{ push: PEER_IDENTITY_PUSH, from: 'env_box', shared: { name: 'Sixteen', model: 'Mac16,5', at: expect.any(Number) } }])
    expect(lines).toHaveLength(1)
    // The first machine comes back: it takes the id again, hears of the other, and the other's socket is told.
    const three = socket(3)
    expect(calls.register(three.s, { from: MAC, offers: ['mac-bridge'], name: 'Fourteen', hardware: A, model: 'Mac17,11' })).toMatchObject({ identity: { name: 'Sixteen', model: 'Mac16,5' } })
    expect(two.frames).toEqual([{ push: PEER_IDENTITY_PUSH, from: 'env_box', shared: { name: 'Fourteen', model: 'Mac17,11', at: expect.any(Number) } }])
    expect(lines).toHaveLength(1)
  })

  it('one machine on a new socket (a Mac that woke) tells nobody anything', () => {
    const { calls, socket } = box()
    const one = socket(1)
    const two = socket(2)
    calls.register(one.s, { from: MAC, offers: [], hardware: A })
    expect(calls.register(two.s, { from: MAC, offers: [], hardware: A })).toEqual({ environmentId: 'env_box' })
    expect(one.frames).toEqual([])
  })

  it('a build that says no stamp, and a stamp that is not a fresh read, register as before and are kept out of the record', () => {
    const { calls, ids, socket } = box()
    const old = socket(1)
    expect(calls.register(old.s, { from: MAC, offers: ['mac-bridge'] })).toEqual({ environmentId: 'env_box' })
    expect(ids.of(MAC)).toBeNull()
    const held = socket(2)
    calls.register(held.s, { from: MAC, offers: [], hardware: A })
    const unread = socket(3)
    expect(calls.register(unread.s, { from: MAC, offers: [], hardware: B, hardwareUnverified: true })).toEqual({ environmentId: 'env_box' })
    expect(calls.connectionOf(MAC)).toBe(3)
    expect(held.frames).toEqual([])
    expect(ids.of(MAC)).toMatchObject({ holder: { stamp: A }, others: [] })
  })

  it('with no record kept (a host that sets none), register answers as it always did', () => {
    const calls = new PeerCalls('env_box', () => {})
    const frames: ServerFrame[] = []
    expect(calls.register({ connection: 1, keyId: 'k', send: (f) => void frames.push(f) }, { from: MAC, offers: [], hardware: A })).toEqual({ environmentId: 'env_box' })
  })
})

describe('IdentityNotice', () => {
  it('holds what a host said until that host says otherwise, and for a week at most', () => {
    const lines: string[] = []
    const notice = new IdentityNotice((line) => lines.push(line))
    expect(notice.current(T0)).toBeNull()
    notice.told('env_box', { name: 'Sixteen', model: 'Mac16,5', at: T0 })
    notice.told('env_box', { name: 'Sixteen', model: 'Mac16,5', at: T0 + 5 })
    expect(notice.current(T0 + 10)).toEqual({ name: 'Sixteen', model: 'Mac16,5', at: T0 + 5 })
    expect(lines).toEqual(['env_box says another computer registers under this computer\'s id: "Sixteen" (Mac16,5)'])
    expect(notice.current(T0 + 5 + IDENTITY_SHARED_MS)).toBeNull()
    // A register answer with no identity: the host sees one machine again.
    notice.told('env_box', undefined)
    expect(notice.current(T0 + 10)).toBeNull()
    // Anything that is not a sharing says nothing.
    notice.told('env_box', { name: 'x' })
    notice.told('env_box', 'yes')
    expect(notice.current(T0 + 10)).toBeNull()
  })
})

describe('what a host says of its own machine', () => {
  const said: HardwareSaid = { hardware: A, model: 'Mac17,11' }
  it('peer.register carries the stamp, the model and the bundle; nothing where the app has none', () => {
    expect(machineSaid({ said, bundle: '1.0.506' })).toEqual({ hardware: A, model: 'Mac17,11', bundle: '1.0.506' })
    expect(machineSaid({ said: { hardware: A, hardwareUnverified: true } })).toEqual({ hardware: A, hardwareUnverified: true })
    expect(machineSaid({ said: null, bundle: '1.0.506' })).toEqual({ bundle: '1.0.506' })
    expect(machineSaid(undefined)).toEqual({})
  })
  it('doctor.get says the machine, a copy, what it was told, and what it holds', () => {
    const { ids } = identities()
    ids.seen(MAC, { hardware: A }, T0)
    expect(doctorIdentity({ said, copied: true }, { name: 'Sixteen', model: null, at: T0 }, ids.all())).toEqual({
      hardware: A,
      model: 'Mac17,11',
      unverified: false,
      copied: true,
      shared: { name: 'Sixteen', model: null, at: T0 },
      peers: [{ environmentId: MAC, holder: { stamp: A, name: null, model: null, bundle: null, firstAt: T0, lastAt: T0 }, others: [] }]
    })
    expect(doctorIdentity(null, null, [])).toEqual({ hardware: null, model: null, unverified: false, copied: false, shared: null, peers: [] })
    expect(doctorIdentity({ said: { hardware: A, hardwareUnverified: true }, copied: false }, null, []).unverified).toBe(true)
  })
})
