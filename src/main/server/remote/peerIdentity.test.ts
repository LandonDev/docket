import { describe, expect, it } from 'vitest'
import type { ServerFrame } from '@shared/contract'
import { IDENTITY_SHARED_MS, type HardwareSaid } from '@shared/hardware'
import { PEER_IDENTITY_PUSH, PeerCalls, type PeerSocket } from './peerCalls'
import { BOUND_MISS_FRESH_MS, IDENTITY_ENFORCE_KEY, IdentityNotice, PeerIdentities, STAMP_FIRST_RELEASE, doctorIdentity, identityCheck, machineSaid, peerHardwareKey } from './peerIdentity'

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

describe('the switch, the refusals and the way out', () => {
  it('lands off: nothing is refused until peers.identity.enforce is on, and the setting says which', () => {
    const { ids, settings, lines } = identities()
    ids.seen(MAC, { hardware: A, model: 'Mac17,11', name: 'Fourteen' }, T0)
    expect(ids.enforcing()).toBe(false)
    expect(ids.refusal(MAC, { hardware: B })).toBeNull()
    expect(ids.refusal(MAC, {})).toBeNull()
    ids.setEnforcing(true)
    expect(settings.get(IDENTITY_ENFORCE_KEY)).toBe('on')
    expect(ids.enforcing()).toBe(true)
    ids.setEnforcing(false)
    expect(settings.get(IDENTITY_ENFORCE_KEY)).toBe('off')
    expect(ids.refusal(MAC, { hardware: B })).toBeNull()
    expect(lines).toEqual(['peers.identity.enforce is on', 'peers.identity.enforce is off'])
  })

  it('on: another stamp and no stamp are refused once the id holds one; the holder\'s stamp, fresh or unverified, never is', () => {
    const { ids } = identities()
    ids.setEnforcing(true)
    // nothing held: anything registers
    expect(ids.refusal(MAC, {})).toBeNull()
    expect(ids.refusal(MAC, { hardware: B })).toBeNull()
    ids.seen(MAC, { hardware: A, model: 'Mac17,11', name: 'Fourteen' }, T0)
    expect(ids.refusal(MAC, { hardware: A })).toBeNull()
    expect(ids.refusal(MAC, { hardware: A, hardwareUnverified: true })).toBeNull()
    expect(ids.refusal(MAC, { hardware: B })).toBe('identity-held: env_mac is the identity of another computer, "Fourteen" (Mac17,11). This computer needs an identity of its own.')
    expect(ids.refusal(MAC, { hardware: B, hardwareUnverified: true })).toMatch(/^identity-held: /)
    expect(ids.refusal(MAC, {})).toBe('identity-held: env_mac is the identity of "Fourteen" (Mac17,11), and this computer sent no hardware stamp, so it cannot be told from a copy. Update Docket on this computer.')
    expect(ids.refusal(MAC, { hardware: 'nope' })).toMatch(/sent no hardware stamp/)
    // another id is its own matter
    expect(ids.refusal('env_pc', { hardware: B })).toBeNull()
  })

  it('clear forgets an id, so the next stamp to register holds it', () => {
    const { ids, lines } = identities()
    ids.setEnforcing(true)
    ids.seen(MAC, { hardware: A, model: 'Mac16,5', name: 'Sixteen' }, T0)
    expect(ids.clear(MAC)).toMatchObject({ environmentId: MAC, holder: { stamp: A } })
    expect(ids.of(MAC)).toBeNull()
    expect(ids.all()).toEqual([])
    expect(ids.clear(MAC)).toBeNull()
    expect(ids.refusal(MAC, { hardware: B })).toBeNull()
    expect(ids.seen(MAC, { hardware: B, model: 'Mac17,11' }, T0 + 1)).toMatchObject({ kind: 'holder', first: true })
    expect(lines).toContain('the stamp held for env_mac is cleared (was "Sixteen" (Mac16,5))')
  })
})

describe('identity.check: whether the switch may go on', () => {
  const PC = 'env_pc'
  const machine = (stamp: string, more: Partial<{ name: string; model: string; bundle: string | null }> = {}) => ({ stamp, name: 'Fourteen', model: 'Mac17,11', bundle: '1.0.506', firstAt: T0, lastAt: T0, ...more })
  const held = (environmentId: string, holder: ReturnType<typeof machine>, others: ReturnType<typeof machine>[] = []) => ({ environmentId, holder, others })
  const whyOf = (check: ReturnType<typeof identityCheck>, id: string) => check.computers.find((computer) => computer.environmentId === id)?.why

  it('is safe when every listed computer holds a stamp from a bundle that sends one, and says each computer', () => {
    const check = identityCheck({
      enforce: false,
      computers: [
        { environmentId: MAC, name: 'Landon Mac', registered: { hardware: A } },
        { environmentId: PC, name: 'Purdue PC' }
      ],
      held: [held(MAC, machine(A)), held(PC, machine(B, { name: 'ESS-ICA28JSWTVQ', model: 'OptiPlex', bundle: `1.0.${STAMP_FIRST_RELEASE}` }))],
      models: { [MAC]: 'Mac17,11' },
      now: T0
    })
    expect(check).toEqual({
      enforce: false,
      safe: true,
      why: [],
      computers: [
        { environmentId: MAC, name: 'Landon Mac', model: 'Mac17,11', bundle: '1.0.506', registered: true, safe: true, why: null },
        { environmentId: PC, name: 'Purdue PC', model: 'OptiPlex', bundle: '1.0.503', registered: false, safe: true, why: null }
      ],
      bound: { since: T0, misses: [] }
    })
  })

  it('says why not, a line per computer: no stamp, the wrong model, two machines and no model named, an old or unknown bundle, a live registration that would be refused', () => {
    const check = identityCheck({
      enforce: false,
      computers: [
        { environmentId: 'env_none', name: 'Gaming PC' },
        { environmentId: 'env_model', name: 'Mac' },
        { environmentId: 'env_two', name: null },
        { environmentId: 'env_old', name: 'Old' },
        { environmentId: 'env_unknown', name: 'Unknown' },
        { environmentId: 'env_nostamp', name: 'No stamp', registered: { hardware: null } },
        { environmentId: 'env_copy', name: 'Copy', registered: { hardware: C } }
      ],
      held: [
        held('env_model', machine(A, { name: 'Sixteen', model: 'Mac16,5' })),
        held('env_two', machine(A), [machine(B, { name: 'Sixteen', model: 'Mac16,5' })]),
        held('env_old', machine(A, { bundle: '1.0.502' })),
        held('env_unknown', machine(A, { bundle: null })),
        held('env_nostamp', machine(A)),
        held('env_copy', machine(A)),
        // held, though the box no longer lists it: checked all the same
        held('env_gone', machine(A, { name: 'Gone', bundle: 'dev' }))
      ],
      models: { env_model: 'Mac17,11' },
      now: T0
    })
    expect(check.safe).toBe(false)
    expect(whyOf(check, 'env_none')).toMatch(/^no stamp is held for it/)
    expect(whyOf(check, 'env_model')).toBe('the stamp held is of "Sixteen" (Mac16,5), not of a Mac17,11: clear it (identity.clear) and let the right computer register first')
    expect(whyOf(check, 'env_two')).toBe('another computer registered under this id too ("Sixteen" (Mac16,5)); "Fourteen" (Mac17,11) holds it: name the model that should (models)')
    expect(whyOf(check, 'env_old')).toBe("its signed bundle is 1.0.502, older than 1.0.503, the first that sends a stamp: a fallback to the bundle's own code would be refused")
    expect(whyOf(check, 'env_unknown')).toBe("its signed bundle's version is unknown (it said none), so its fallback code may send no stamp")
    expect(whyOf(check, 'env_nostamp')).toBe('it is registered now from a build that sent no stamp')
    expect(whyOf(check, 'env_copy')).toBe('it is registered now from another computer than the one that holds the id, "Fourteen" (Mac17,11)')
    expect(whyOf(check, 'env_gone')).toMatch(/version is unknown \(dev\)/)
    expect(check.why).toHaveLength(8)
    expect(check.why[0]).toBe(`env_none (Gaming PC): ${whyOf(check, 'env_none')}`)
    expect(check.why[2]).toMatch(/^env_two \(Fourteen\): /)
  })

  it('an id two machines registered under is safe once the model that should hold it is named and does', () => {
    const two = held(MAC, machine(A), [machine(B, { name: 'Sixteen', model: 'Mac16,5' })])
    expect(identityCheck({ enforce: false, computers: [], held: [two], now: T0 }).safe).toBe(false)
    expect(identityCheck({ enforce: false, computers: [], held: [two], models: { [MAC]: 'Mac17,11' }, now: T0 }).safe).toBe(true)
    expect(identityCheck({ enforce: false, computers: [], held: [two], models: { [MAC]: 'Mac16,5' }, now: T0 }).safe).toBe(false)
  })

  it('a computer excepted by name may stay unsafe: the check passes and still says it', () => {
    const check = identityCheck({ enforce: true, computers: [{ environmentId: PC, name: 'Gaming PC' }], held: [], except: [PC], now: T0 })
    expect(check).toMatchObject({ enforce: true, safe: true, why: [], computers: [{ environmentId: PC, safe: false }] })
  })

  it('a bound call of the last day on a link not registered as its computer is a reason, by computer and key; an older one, and an excepted computer\'s, is not', () => {
    const miss = (method: string, from: string | null, key: string | null, lastAt: number, count = 1) => ({ method, from, key, count, firstAt: T0, lastAt, refused: false })
    const now = T0 + BOUND_MISS_FRESH_MS
    const input = {
      enforce: false,
      computers: [{ environmentId: MAC, name: 'Landon Mac' }],
      held: [held(MAC, machine(A))],
      bound: {
        since: T0,
        misses: [miss('accounts.pull', MAC, 'Landon Mac', T0 + 60_000, 3), miss('code.latest', MAC, 'Landon Mac', T0 + 120_000), miss('away.apply', null, null, T0 + 5), miss('harness.manifest', PC, 'Purdue PC', T0)]
      },
      now
    }
    const check = identityCheck(input)
    expect(check.safe).toBe(false)
    expect(check.why).toEqual([
      `env_mac (key "Landon Mac"): 4 calls came on a link not registered as that computer (accounts.pull, code.latest), the last at ${new Date(T0 + 120_000).toISOString()}: the switch refuses them`,
      `a link registered as no computer (key unnamed): 1 call came on a link not registered as that computer (away.apply), the last at ${new Date(T0 + 5).toISOString()}: the switch refuses them`
    ])
    // every miss is still listed, the stale one too
    expect(check.bound).toEqual(input.bound)
    expect(identityCheck({ ...input, except: [MAC] }).why).toHaveLength(1)
    expect(identityCheck({ ...input, now: now + 200_000 }).safe).toBe(true)
  })
})

describe('a copy’s ask to replace the holder', () => {
  const held = () => {
    const box = identities()
    box.ids.seen(MAC, { hardware: A, model: 'Mac17,11', name: '14-inch', bundle: '1.0.509' }, T0)
    return box
  }

  it('is kept beside the holder until he answers, and outlives the holder registering again', () => {
    const { ids, lines } = held()
    expect(ids.replaceState(MAC, B)).toBe('none')
    expect(ids.request(MAC, { hardware: B, model: 'Mac16,5', name: '16-inch' }, T0 + 1)).toBe('waiting')
    ids.seen(MAC, { hardware: A, model: 'Mac17,11', name: '14-inch' }, T0 + 2)
    ids.seen(MAC, { hardware: C, model: 'Mac16,5', name: 'other' }, T0 + 3)
    expect(ids.of(MAC)?.request).toEqual({ stamp: B, name: '16-inch', model: 'Mac16,5', at: T0 + 1 })
    expect(ids.replaceState(MAC, B)).toBe('waiting')
    expect(ids.replaceState(MAC, C)).toBe('none')
    expect(lines.some((line) => line.includes('asks to replace'))).toBe(true)
  })

  it('his Allow moves the id to the asking machine and keeps the old holder among the others', () => {
    const { ids } = held()
    ids.request(MAC, { hardware: B, model: 'Mac16,5', name: '16-inch' }, T0 + 1)
    const now = ids.allowReplace(MAC, A, T0 + 2)
    expect(now.holder).toMatchObject({ stamp: B, name: '16-inch', model: 'Mac16,5' })
    expect(now.others.map((m) => m.stamp)).toEqual([A])
    expect(now.request).toBeUndefined()
    expect(ids.replaceState(MAC, B)).toBe('allowed')
    // With the refusals on, the old holder is now the one turned away.
    ids.setEnforcing(true)
    expect(ids.refusal(MAC, { hardware: A })).toMatch(/^identity-held/)
    expect(ids.refusal(MAC, { hardware: B })).toBeNull()
  })

  it('a copy never allows its own ask', () => {
    const { ids } = held()
    ids.request(MAC, { hardware: B }, T0 + 1)
    expect(() => ids.allowReplace(MAC, B)).toThrow(/cannot allow its own request/)
    expect(ids.of(MAC)?.holder.stamp).toBe(A)
  })

  it('his Decline is heard by the copy, and a new ask replaces it', () => {
    const { ids } = held()
    ids.request(MAC, { hardware: B }, T0 + 1)
    ids.declineReplace(MAC, T0 + 2)
    expect(ids.replaceState(MAC, B)).toBe('declined')
    expect(() => ids.allowReplace(MAC, A)).toThrow(/No request/)
    ids.request(MAC, { hardware: B }, T0 + 3)
    expect(ids.replaceState(MAC, B)).toBe('waiting')
  })

  it('an id the box holds no computer for has nothing to replace, and the holder asking is already allowed', () => {
    const { ids } = identities()
    expect(() => ids.request(MAC, { hardware: B })).toThrow(/holds no computer/)
    const box = held()
    expect(box.ids.request(MAC, { hardware: A })).toBe('allowed')
  })
})

