import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { METHOD_CAPABILITY } from './capabilities'
import { ClientRequestSchema } from './contract'
import {
  RELAY_BOX_LOCAL,
  RELAY_METHODS,
  RELAY_NOT_CARRIED,
  RelayPrincipalSchema,
  relayPrincipalOf,
  linkDownText,
  relayForbidden,
  relayRefusal,
  relayState,
  sinceText,
  type HostPresence
} from './contract-relay'
import { isWorkMethod } from './work/wire'
import { BRIDGE_ROWS } from './manage'

const UTC = 'UTC'
// 2026-03-04 09:14 UTC
const T_0914 = Date.UTC(2026, 2, 4, 9, 14, 30)
const T_SAME_DAY = Date.UTC(2026, 2, 4, 18, 0)
const T_NEXT_DAY = Date.UTC(2026, 2, 5, 1, 0)

const host = (over: Partial<HostPresence> = {}): HostPresence => ({
  environmentId: 'env_mac',
  name: 'Studio',
  platform: 'darwin',
  link: 'up',
  since: T_0914,
  screen: 'unlocked',
  power: 'awake',
  lastSeenAt: T_0914,
  build: null,
  ...over
})

describe('relayState', () => {
  it('names the four states, link first, then power, then screen', () => {
    expect(relayState(host())).toBe('available')
    expect(relayState(host({ screen: 'locked' }))).toBe('locked')
    expect(relayState(host({ power: 'asleep' }))).toBe('asleep')
    expect(relayState(host({ power: 'asleep', screen: 'locked' }))).toBe('asleep')
    expect(relayState(host({ link: 'down', screen: 'locked', power: 'asleep' }))).toBe('unreachable')
    expect(relayState(host({ screen: 'unknown', power: 'unknown' }))).toBe('available')
  })
})

describe('sinceText', () => {
  it('is the clock alone today and the day before it otherwise', () => {
    expect(sinceText(T_0914, T_SAME_DAY, UTC)).toBe('09:14')
    expect(sinceText(T_0914, T_NEXT_DAY, UTC)).toBe('4 Mar 09:14')
    expect(sinceText(Date.UTC(2025, 11, 31, 23, 5), T_SAME_DAY, UTC)).toBe('31 Dec 23:05')
  })
  it('reads the zone it is given', () => {
    // 09:14 UTC is 10:14 in Paris in March (CET)
    expect(sinceText(T_0914, T_SAME_DAY, 'Europe/Paris')).toBe('10:14')
  })
  it('formats in the process zone when none is given', () => {
    expect(sinceText(T_0914, T_SAME_DAY)).toMatch(/^(\d{1,2} [A-Z][a-z]{2} )?\d\d:\d\d$/)
  })
})

describe('relayRefusal', () => {
  it('runs everything on an available host', () => {
    expect(relayRefusal(host(), 'link', T_SAME_DAY, UTC)).toBeNull()
    expect(relayRefusal(host(), 'screen', T_SAME_DAY, UTC)).toBeNull()
  })
  it('refuses only a screen method on a locked host', () => {
    expect(relayRefusal(host({ screen: 'locked' }), 'link', T_SAME_DAY, UTC)).toBeNull()
    expect(relayRefusal(host({ screen: 'locked' }), 'screen', T_SAME_DAY, UTC)).toBe('unavailable: the Mac is locked')
  })
  it('refuses everything on an asleep host', () => {
    expect(relayRefusal(host({ power: 'asleep' }), 'link', T_SAME_DAY, UTC)).toBe('unavailable: the Mac is asleep')
    expect(relayRefusal(host({ power: 'asleep', screen: 'locked' }), 'screen', T_SAME_DAY, UTC)).toBe('unavailable: the Mac is asleep')
  })
  it('refuses everything on an unreachable host and says since when', () => {
    expect(relayRefusal(host({ link: 'down' }), 'link', T_SAME_DAY, UTC)).toBe('unavailable: the Mac is unreachable since 09:14')
    expect(relayRefusal(host({ link: 'down' }), 'screen', T_NEXT_DAY, UTC)).toBe('unavailable: the Mac is unreachable since 4 Mar 09:14')
  })
})

describe('linkDownText and relayForbidden', () => {
  it('say the same words', () => {
    expect(linkDownText(host(), T_SAME_DAY, UTC)).toBe('linkDown: the Mac is unreachable since 09:14')
    expect(linkDownText({ since: T_0914 }, T_NEXT_DAY, UTC)).toBe('linkDown: the Mac is unreachable since 4 Mar 09:14')
    expect(relayForbidden('remote.keys.list')).toBe('forbidden: remote.keys.list does not relay to another host')
  })
})

describe('RELAY_METHODS', () => {
  const contractMethods = new Set(
    (ClientRequestSchema.options as { shape: { method: { value: string } } }[]).map((o) => o.shape.method.value)
  )
  it('names only contract methods, none of them local but the Mac bridge rows of the manage table', () => {
    for (const m of Object.keys(RELAY_METHODS)) {
      expect(contractMethods.has(m), m).toBe(true)
      if (!BRIDGE_ROWS.has(m as never)) expect(METHOD_CAPABILITY[m as keyof typeof METHOD_CAPABILITY], m).not.toBe('local')
    }
    for (const m of RELAY_BOX_LOCAL) expect(contractMethods.has(m), m).toBe(true)
  })
  it('needs the screen for Xcode and desktop reveals, with other Work methods pinned in contract-work.test.ts', () => {
    expect(Object.entries(RELAY_METHODS).filter(([m, need]) => need === 'screen' && !isWorkMethod(m)).map(([m]) => m)).toEqual(['host.device.openXcode'])
    expect(RELAY_METHODS['work.reveal']).toBe('screen')
  })
  it('keeps fleet watches, sync and updates on the paired connection, even for an admin', () => {
    const direct = {
      'hosts.facts': 'read', 'hosts.unwatch': 'read', 'sync.status': 'read', 'sync.now': 'admin',
      'fleet.wants': 'read', 'fleet.update.run': 'admin', 'fleet.update.cancel': 'admin'
    } as const
    for (const method of Object.keys(direct) as (keyof typeof direct)[]) {
      expect(contractMethods.has(method), method).toBe(true)
      expect(METHOD_CAPABILITY[method], method).toBe(direct[method])
      expect(RELAY_NOT_CARRIED).toContain(method)
      expect(RELAY_BOX_LOCAL).not.toContain(method)
      expect(RELAY_METHODS[method], method).toBeUndefined()
    }
  })
  it('covers every method the phone speaks (the Swift SUBSET)', () => {
    // scripts/ is outside tsconfig.node.json, so the SUBSET is read off the generator's text: its method('…') rows.
    const source = readFileSync(resolve(__dirname, '../../scripts/gen-swift-contract.ts'), 'utf8')
    const spoken = [...source.matchAll(/^\s*method\('([^']+)'/gm)].map((m) => m[1])
    expect(spoken.length).toBeGreaterThan(20)
    const relayed = new Set<string>([...Object.keys(RELAY_METHODS), ...RELAY_BOX_LOCAL, ...RELAY_NOT_CARRIED])
    for (const m of RELAY_NOT_CARRIED) expect(RELAY_METHODS[m as keyof typeof RELAY_METHODS], m).toBeUndefined()
    // The key's own management rows (remote.*) are the box's business and never cross; everything else must.
    const missing = spoken.filter((m) => !relayed.has(m) && !m.startsWith('remote.'))
    expect(missing).toEqual([])
    for (const m of RELAY_BOX_LOCAL) expect(m.startsWith('remote.push.')).toBe(true)
  })
})

describe('the Outbox through the relay (milestone 46)', () => {
  it("carries every Outbox method to the host whose item it is, on the link alone: a held act on the Mac is pressed from the phone through the box", () => {
    for (const m of ['work.outbox.list', 'work.outbox.get', 'work.outbox.send', 'work.outbox.edit', 'work.outbox.discard', 'work.outbox.results', 'work.outbox.undo', 'work.outbox.grants', 'work.outbox.ungrant', 'work.outbox.rules', 'work.outbox.setRules', 'work.lifeos.status'] as const)
      expect(RELAY_METHODS[m], m).toBe('link')
    expect(RELAY_NOT_CARRIED).toEqual(expect.arrayContaining(['away.get', 'away.set']))
  })
})

describe("a thread's own worktree through the relay", () => {
  it('carries project.create and the branch list to the computer the thread will run on, as an operate and a read there', () => {
    expect(RELAY_METHODS['project.create']).toBe('link')
    expect(RELAY_METHODS['project.branches']).toBe('link')
    expect(METHOD_CAPABILITY['project.create']).toBe('operate')
    expect(METHOD_CAPABILITY['project.branches']).toBe('read')
    expect(RELAY_NOT_CARRIED).not.toContain('project.create')
  })
})

describe('the computers through the relay', () => {
  it("Stop on a Mac's row reaches the Mac; the wheel and a paste stay on the box, whose rows alone take input", () => {
    expect(RELAY_METHODS['computer.stop']).toBe('link')
    expect(RELAY_NOT_CARRIED).toEqual(expect.arrayContaining(['computer.drive', 'video.paste']))
  })
})

describe('read marks through the relay', () => {
  it('a Mac thread read on the phone is marked on the Mac', () => {
    expect(RELAY_METHODS['reviewPins.list']).toBe('link')
    expect(METHOD_CAPABILITY['reviewPins.list']).toBe('read')
    expect(RELAY_METHODS['reviewPins.set']).toBe('link')
    expect(METHOD_CAPABILITY['reviewPins.set']).toBe('operate')
    expect(METHOD_CAPABILITY['session.markRead']).toBe('operate')
    expect(RELAY_METHODS['session.markRead']).toBe('link')
    expect(RELAY_METHODS['session.markUnread']).toBe('link')
    expect(RELAY_METHODS['session.clearNeed']).toBe('link')
    expect(METHOD_CAPABILITY['session.clearNeed']).toBe('approve')
  })
})

describe('one of his own computers on a relayed lane', () => {
  it('sends own beside the caps, never in them, and only with the computer the box proved', () => {
    const lane = { keyId: 'k', name: 'Mac mini', audience: 'client' as const, caps: ['approve', 'device', 'operate', 'read', 'own'], provedEnv: 'env_mini' }
    const sent = relayPrincipalOf(lane)
    expect(sent).toEqual({ keyId: 'k', name: 'Mac mini', audience: 'client', caps: ['approve', 'device', 'operate', 'read'], own: 'env_mini' })
    // A host from before B1 parses it, the field dropped: the lane reads as the given computer's.
    const older = RelayPrincipalSchema.omit({ own: true }).parse(sent)
    expect(older).not.toHaveProperty('own')
    expect(RelayPrincipalSchema.parse(sent).own).toBe('env_mini')
    expect(relayPrincipalOf({ ...lane, provedEnv: undefined })).not.toHaveProperty('own')
    expect(relayPrincipalOf({ ...lane, caps: ['admin', 'read'] })).toEqual({ keyId: 'k', name: 'Mac mini', audience: 'client', caps: ['admin', 'read'] })
  })
})

describe('a computer read from another of his computers (C4)', () => {
  it("carries the page's and Load's reads, and of the setters only the manage table's (D1b)", () => {
    for (const m of ['admission.get', 'limits.settings', 'keeper.get', 'doctor.get', 'antigravity.path', 'userServers.get', 'host.name.get', 'host.readiness', 'load.get', 'running.get', 'power.status'] as const)
      expect(RELAY_METHODS[m], m).toBe('link')
    for (const m of ['admission.set', 'limits.settings.set', 'keeper.set', 'userServers.set', 'host.name.set', 'antigravity.path.set', 'macBridge.policy.set', 'providers.update', 'providers.install'] as const)
      expect(RELAY_METHODS[m], m).toBe('link')
    for (const m of ['remote.status', 'harness.settings.set', 'memory.settings.set', 'remote.settings.set', 'macBridge.decide'] as const)
      expect(RELAY_METHODS[m], m).toBeUndefined()
  })

  it("names the giver's window or his phone to the far computer, never beside an own computer's mark", () => {
    const lane = { keyId: 'k', name: 'MacBook Pro', audience: 'client' as const, caps: ['admin', 'read'] }
    expect(relayPrincipalOf(lane, 'giver')).toEqual({ ...lane, caller: 'giver' })
    expect(relayPrincipalOf(lane, null)).not.toHaveProperty('caller')
    expect(relayPrincipalOf({ ...lane, caps: ['device', 'own', 'read'], provedEnv: 'env_mini' }, 'giver')).toEqual({ ...lane, caps: ['device', 'read'], own: 'env_mini' })
    // A host from before D1b drops the word, and takes no manage row from afar.
    expect(RelayPrincipalSchema.omit({ caller: true }).parse(relayPrincipalOf(lane, 'phone'))).not.toHaveProperty('caller')
  })
})
