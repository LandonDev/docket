import { afterEach, describe, expect, it } from 'vitest'
import { capabilityRefusal, type Principal } from '@shared/capabilities'
import { fenceOpen, givenHost, givenHostRefusal, ownFenceRefusal, relayedRefusal, actsAsGiven } from './hostRules'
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
