import { afterEach, describe, expect, it } from 'vitest'
import { capabilityRefusal, type Principal } from '@shared/capabilities'
import { GIVEN_HOST_LOCAL, fenceOpen, givenHost, givenHostRefusal, manageRule, ownFenceRefusal, relayedRefusal, actsAsGiven } from './hostRules'
import { videoRemoteOn } from '@shared/video/settings'

const remote = (via?: string): Principal => ({ kind: 'remote', keyId: 'k', name: 'phone', audience: 'client', caps: ['admin', 'read'], ...(via ? { via } : {}) })

afterEach(() => {
  givenHost.current = () => false
  givenHost.own = () => false
})

describe('the destination host checks a relayed lane itself', () => {
  it('runs a relayed request only when RELAY_METHODS carries it, whatever caps the carrier named', () => {
    expect(relayedRefusal(remote('env_box'), 'workspace.list')).toBeNull()
    expect(relayedRefusal(remote('env_box'), 'work.lifeos.setToken')).toMatch(/not carried/)
    expect(relayedRefusal(remote('env_box'), 'accounts.push')).toMatch(/not carried/)
    expect(relayedRefusal(remote('env_box'), 'remote.keys.create')).toMatch(/not carried/)
    // a direct key, and the local window, are judged by their caps alone
    expect(relayedRefusal(remote(), 'accounts.push')).toBeNull()
    expect(relayedRefusal({ kind: 'local' }, 'work.lifeos.setToken')).toBeNull()
  })
})

describe('a given computer keeps its credentials to itself', () => {
  it('refuses the LifeOS session and credential methods to every remote principal, never to its own window', () => {
    givenHost.current = () => true
    for (const m of ['work.lifeos.jwt', 'accounts.pull', 'accounts.push', 'addons.grant.refresh']) {
      expect(givenHostRefusal(remote(), m), m).toMatch(/own/)
      expect(givenHostRefusal(remote('env_box'), m), m).toMatch(/own/)
      expect(givenHostRefusal({ kind: 'local' }, m), m).toBeNull()
    }
    expect(givenHostRefusal(remote(), 'session.list')).toBeNull()
  })

  it('changes nothing on a host that is not a given computer', () => {
    expect(givenHostRefusal(remote(), 'work.lifeos.jwt')).toBeNull()
  })

  it('asks whether this host is given only for a method it would refuse, and asks afresh each time', () => {
    let asked = 0
    let given = false
    givenHost.current = () => (asked++, given)
    for (const m of ['session.list', 'session.send', 'fs.read', 'work.lifeos.status']) expect(givenHostRefusal(remote(), m), m).toBeNull()
    for (const m of GIVEN_HOST_LOCAL) expect(givenHostRefusal({ kind: 'local' }, m), m).toBeNull()
    expect(asked).toBe(0)
    for (const m of GIVEN_HOST_LOCAL) {
      given = false
      expect(givenHostRefusal(remote(), m), m).toBeNull()
      given = true
      expect(givenHostRefusal(remote(), m), m).toBe(`forbidden: ${m} is this computer's own`)
    }
    expect(asked).toBe(2 * GIVEN_HOST_LOCAL.size)
  })
})

describe("the giver's fence", () => {
  const own = (on = 'env_mini'): Principal & { kind: 'remote' } => ({ kind: 'remote', keyId: 'k', name: 'Mac mini via box', audience: 'client', caps: ['approve', 'device', 'operate', 'read'], via: 'env_box', provedEnv: on, ownLane: true })
  afterEach(() => {
    fenceOpen.of = () => false
  })

  it('on the giver: reads pass, threads and settings wait for his press for that computer alone', () => {
    expect(ownFenceRefusal(own(), 'session.list', 'read')).toBeNull()
    for (const [m, need] of [['session.create', 'operate'], ['session.send', 'operate'], ['project.settings.set', 'admin'], ['hosts.set', 'admin']] as const) {
      expect(ownFenceRefusal(own(), m, need), m).toMatch(/waits for his press/)
    }
    fenceOpen.of = (env) => env === 'env_mini'
    expect(ownFenceRefusal(own(), 'session.create', 'operate')).toBeNull()
    // On the giver the lane holds no `own`: with the switch on, an admin row is still refused, by the device key's rule.
    expect(capabilityRefusal(own().caps, { method: 'project.settings.set' })).toBe('forbidden: project.settings.set needs admin')
    expect(ownFenceRefusal(own(), 'project.settings.set', 'admin')).toBeNull()
    // Never the giver's asks, nor an act in his name there, nor a full-access start: switch on or not.
    for (const m of ['session.approve', 'session.permission', 'work.outbox.decide', 'work.mail.send', 'session.create']) {
      expect(ownFenceRefusal(own(), m, 'approve'), m).toMatch(/answered on this Mac or his phone/)
    }
    // Another own computer is not turned on by the mini's switch, nor one the box named no computer for.
    expect(ownFenceRefusal(own('env_16'), 'session.create', 'operate')).toMatch(/waits for his press/)
    expect(ownFenceRefusal({ ...own(), provedEnv: undefined }, 'session.create', 'operate')).toMatch(/waits for his press/)
  })

  it('on another own computer: allowed; on a given computer: refused; never asked of a direct or non-own caller', () => {
    givenHost.current = () => true
    givenHost.own = () => true
    expect(ownFenceRefusal(own(), 'session.create', 'operate')).toBeNull()
    expect(ownFenceRefusal(own(), 'project.settings.set', 'admin')).toBeNull()
    // Another own computer's plain asks are its to answer.
    expect(ownFenceRefusal(own(), 'session.approve', 'approve')).toBeNull()
    givenHost.own = () => false
    expect(ownFenceRefusal(own(), 'session.create', 'operate')).toMatch(/not for one of his own computers here/)
    expect(ownFenceRefusal(own(), 'session.list', 'read')).toMatch(/not for one of his own computers here/)
    givenHost.current = () => false
    expect(ownFenceRefusal({ ...own(), via: undefined }, 'session.create', 'operate')).toBeNull()
    expect(ownFenceRefusal(remote('env_box'), 'session.create', 'operate')).toBeNull()
    // `own` in the caps without the lane's mark is no relayed own lane: the box's word is the mark alone.
    expect(ownFenceRefusal({ ...own(), ownLane: undefined, caps: ['device', 'read', 'own'] }, 'session.create', 'operate')).toBeNull()
  })
})

describe("one of his own computers' screen", () => {
  it('keeps the given default off only on a given computer that is not his own', () => {
    expect(actsAsGiven()).toBe(false)
    givenHost.current = () => true
    expect(actsAsGiven()).toBe(true)
    givenHost.own = () => true
    expect(actsAsGiven()).toBe(false)
    expect(videoRemoteOn(null, { owner: true, given: actsAsGiven() })).toBe(true)
    expect(videoRemoteOn('0', { owner: true, given: actsAsGiven() })).toBe(false)
  })
})

describe("plan one's manage table on the computer (D1b)", () => {
  const lane = (p: Partial<Extract<Principal, { kind: 'remote' }>>): Principal => ({ kind: 'remote', keyId: 'k', name: 'MacBook Pro via box', audience: 'client', caps: ['device', 'read'], via: 'env_box', ...p })
  const ownLane = (env = 'env_studio'): Principal => lane({ caps: ['device', 'own', 'read'], provedEnv: env, ownLane: true })
  afterEach(() => {
    givenHost.managed = () => false
    fenceOpen.of = () => false
  })

  it('judges only a relayed manage row, and leaves the rest to the usual rules', () => {
    expect(manageRule(lane({ farCaller: 'giver' }), 'session.list', {})).toBeNull()
    expect(manageRule({ ...(lane({ farCaller: 'giver' }) as Extract<Principal, { kind: 'remote' }>), via: undefined }, 'admission.set', {})).toBeNull()
    expect(manageRule({ kind: 'local' }, 'admission.set', {})).toBeNull()
  })

  it("takes the giver's window and his phone on one of his own computers, and an own computer there too", () => {
    givenHost.current = () => true
    givenHost.own = () => true
    expect(manageRule(lane({ farCaller: 'giver' }), 'admission.set', { cap: 2 })).toEqual({ ok: true })
    expect(manageRule(lane({ farCaller: 'phone' }), 'macBridge.limits.set', { environmentId: 'env_box', maxThreads: 3 })).toEqual({ ok: true })
    expect(manageRule(ownLane(), 'keeper.set', { on: true })).toEqual({ ok: true })
    // His own computer never widens the bridge policy this one gives it.
    expect(manageRule(ownLane('env_studio'), 'macBridge.policy.set', { environmentId: 'env_studio', policy: 'full' })).toEqual({ refused: 'forbidden: macBridge.policy.set cannot widen what that computer lets this one do' })
    // A lane the box named nobody on (an old full key, an older box) takes no manage row.
    expect(manageRule(lane({ caps: ['admin', 'read'] }), 'admission.set', { cap: 2 })).toEqual({ refused: 'forbidden: admission.set is set there from his own computers and his phone alone' })
  })

  it('on the giver: an own computer only once he turned it on here, and never its Mac bridge', () => {
    expect(manageRule(ownLane(), 'admission.set', { cap: 2 })).toEqual({ refused: 'forbidden: admission.set from one of his own computers waits for his press on the giver' })
    fenceOpen.of = (env) => env === 'env_studio'
    expect(manageRule(ownLane(), 'admission.set', { cap: 2 })).toEqual({ ok: true })
    expect(manageRule(ownLane(), 'macBridge.limits.set', { environmentId: 'env_box', maxThreads: 3 })).toEqual({ refused: "forbidden: macBridge.limits.set is set at that computer's own screen" })
    expect(manageRule(lane({ farCaller: 'phone' }), 'macBridge.policy.set', { environmentId: 'env_box', policy: 'full' })).toEqual({ refused: "forbidden: macBridge.policy.set is set at that computer's own screen" })
  })

  it("takes an agent app's update and install from afar on his own computers, never on a managed or given one (K2)", () => {
    givenHost.current = () => true
    givenHost.own = () => true
    for (const m of ['providers.update', 'providers.install']) {
      expect(manageRule(lane({ farCaller: 'giver' }), m, { provider: 'codex' })).toEqual({ ok: true })
      expect(manageRule(ownLane(), m, { provider: 'codex' })).toEqual({ ok: true })
    }
    givenHost.managed = () => true
    expect(manageRule(lane({ farCaller: 'giver' }), 'providers.update', { provider: 'codex' })).toEqual({ refused: 'forbidden: providers.update is not for one of his own computers there' })
    givenHost.managed = () => false
    givenHost.own = () => false
    expect(manageRule(lane({ farCaller: 'phone' }), 'providers.install', { provider: 'codex' })).toEqual({ refused: 'forbidden: providers.install is not for one of his own computers there' })
  })

  it('on a managed computer only its name, and on a given one nothing', () => {
    givenHost.current = () => true
    givenHost.managed = () => true
    expect(manageRule(lane({ farCaller: 'giver' }), 'host.name.set', { name: 'Purdue PC' })).toEqual({ ok: true })
    expect(manageRule(lane({ farCaller: 'giver' }), 'admission.set', { cap: 2 })).toEqual({ refused: 'forbidden: admission.set is not for one of his own computers there' })
    givenHost.managed = () => false
    expect(manageRule(lane({ farCaller: 'giver' }), 'host.name.set', { name: 'PC' })).toEqual({ refused: 'forbidden: host.name.set is not for one of his own computers there' })
    expect(manageRule(ownLane(), 'host.name.set', { name: 'PC' })).toEqual({ refused: 'forbidden: host.name.set is not for one of his own computers there' })
  })

  it('Open on… and Copy to… (N6): his own computers and the giver once turned on; never a managed or given one; no copy from his phone', () => {
    const piece = { copy: 'copy-0001', name: 'a.txt', size: 1, offset: 0, data: 'YQ==' }
    givenHost.current = () => true
    givenHost.own = () => true
    expect(manageRule(lane({ farCaller: 'giver' }), 'copy.piece', piece)).toEqual({ ok: true })
    expect(manageRule(ownLane(), 'ui.open', { thread: { id: 's1', host: 'env_box' } })).toEqual({ ok: true })
    expect(manageRule(lane({ farCaller: 'phone' }), 'ui.open', { thread: { id: 's1', host: 'env_box' } })).toEqual({ ok: true })
    expect(manageRule(lane({ farCaller: 'phone' }), 'copy.piece', piece)).toEqual({ refused: 'forbidden: copy.piece comes from one of his computers' })
    givenHost.managed = () => true
    for (const m of ['copy.piece', 'ui.open'])
      expect(manageRule(lane({ farCaller: 'giver' }), m, piece)).toEqual({ refused: `forbidden: ${m} is not for one of his own computers there` })
    givenHost.managed = () => false
    givenHost.own = () => false
    expect(manageRule(ownLane(), 'copy.piece', piece)).toEqual({ refused: 'forbidden: copy.piece is not for one of his own computers there' })
    givenHost.current = () => false
    expect(manageRule(ownLane(), 'copy.piece', piece)).toEqual({ refused: 'forbidden: copy.piece from one of his own computers waits for his press on the giver' })
    fenceOpen.of = (env) => env === 'env_studio'
    expect(manageRule(ownLane(), 'copy.piece', piece)).toEqual({ ok: true })
  })
})
