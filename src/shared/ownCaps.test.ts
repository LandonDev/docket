import { describe, expect, it } from 'vitest'
import { CAPABILITIES, DEVICE_REFUSED, METHOD_CAPABILITY, accessCeiling, capabilityRefusal, normalizeCaps, requiredCapability, type Capability } from './capabilities'
import type { ClientRequest } from './contract'
import { MODEL_TESTS_CAPS, MODEL_TESTS_WRITES } from './contract-modelTests'
import { OWN_ALLOWED, OWN_DENIED } from './ownCaps'

const DEVICE: Capability[] = ['approve', 'device', 'operate', 'read']
const OWN: Capability[] = [...DEVICE, 'own']
const methods = Object.keys(METHOD_CAPABILITY) as ClientRequest['method'][]
const adminRows = methods.filter((m) => METHOD_CAPABILITY[m] === 'admin')
const ask = (method: string, params?: unknown) => capabilityRefusal(OWN, { method: method as ClientRequest['method'], params })

describe('own: every admin row named, allowed or denied', () => {
  it('names each admin method once', () => {
    const unnamed = adminRows.filter((m) => !OWN_ALLOWED.has(m) && !OWN_DENIED.has(m))
    expect(unnamed, 'an admin method with no row in shared/ownCaps.ts: name it allowed or denied for his own computers').toEqual([])
    expect([...OWN_ALLOWED].filter((m) => OWN_DENIED.has(m))).toEqual([])
  })

  it('names no method the contract does not have', () => {
    const known = new Set<string>(methods)
    expect([...OWN_ALLOWED, ...OWN_DENIED].filter((m) => !known.has(m))).toEqual([])
    // An allowed row is an admin row: a read, operate or approve row needs no naming.
    expect([...OWN_ALLOWED].filter((m) => METHOD_CAPABILITY[m as ClientRequest['method']] !== 'admin')).toEqual([])
  })

  it('holds the device deny list, every remote.* admin row, the deploy and the giver inside the deny list', () => {
    for (const m of DEVICE_REFUSED) expect(OWN_DENIED.has(m), m).toBe(true)
    for (const m of adminRows.filter((m) => m.startsWith('remote.'))) expect(OWN_DENIED.has(m), m).toBe(true)
    for (const m of ['host.deploy', 'host.log', 'devices.claimGiver', 'harness.take']) expect(OWN_DENIED.has(m), m).toBe(true)
    // Lane C3: his own computers send and take harness config through the box.
    for (const m of ['harness.manifest', 'harness.file', 'harness.commit', 'harness.pull', 'harness.pull.file']) expect(OWN_ALLOWED.has(m), m).toBe(true)
  })
})

describe('own: capabilityRefusal', () => {
  it('refuses every row of the deny list, whatever cap it needs', () => {
    for (const m of OWN_DENIED) expect(ask(m), m).toBe(METHOD_CAPABILITY[m as ClientRequest['method']] === 'local' ? `forbidden: ${m} is local-only` : `forbidden: ${m} is not for one of his own computers`)
  })

  it.each(['work.lifeos.sectors', 'work.lifeos.sectors.apply'] as const)(
    'keeps %s off device keys even with admin or own', method => {
      expect(OWN_DENIED.has(method)).toBe(true)
      expect(capabilityRefusal([...OWN, 'admin'], { method })).not.toBeNull()
      expect(capabilityRefusal([...DEVICE, 'admin'], { method })).not.toBeNull()
      expect(capabilityRefusal(['read', 'approve', 'admin'], { method })).toBeNull()
    }
  )

  it("refuses every write of the model tests, to his own computer's key and a given one's: a task's commands and a run are his press alone", () => {
    // every admin row of the model tests is a write, so none is left for a lane to name allowed by oversight
    expect(Object.entries(MODEL_TESTS_CAPS).filter(([, cap]) => cap === 'admin').map(([m]) => m).sort()).toEqual([...MODEL_TESTS_WRITES].sort())
    for (const m of MODEL_TESTS_WRITES) {
      expect(OWN_DENIED.has(m), m).toBe(true)
      expect(ask(m), m).toBe(`forbidden: ${m} is not for one of his own computers`)
      expect(capabilityRefusal(DEVICE, { method: m }), m).toBe(`forbidden: ${m} needs admin`)
    }
    // its reads stay a reader's
    expect(ask('tests.tasks.list')).toBeNull()
    expect(ask('tests.run.list')).toBeNull()
  })

  it('allows every allowed admin row a device key is refused', () => {
    for (const m of OWN_ALLOWED) {
      expect(ask(m), m).toBeNull()
    }
    expect(capabilityRefusal(DEVICE, { method: 'rules.set' })).toBe('forbidden: rules.set needs admin')
    expect(ask('rules.set')).toBeNull()
    expect(ask('skills.set')).toBeNull()
    expect(ask('memory.exchange')).toBeNull()
    expect(ask('away.apply')).toBeNull()
    expect(ask('code.latest')).toBeNull()
  })

  it('refuses every give row, the param-level give rows among them', () => {
    for (const m of methods.filter((m) => METHOD_CAPABILITY[m] === 'give')) expect(ask(m), m).toBe(`forbidden: ${m} needs give`)
    expect(ask('devices.kind')).toBe('forbidden: devices.kind needs give')
    expect(ask('devices.remove')).toBe('forbidden: devices.remove needs give')
    expect(requiredCapability({ method: 'accounts.pull', params: { takeOver: true } })).toBe('give')
    expect(ask('accounts.pull', { takeOver: true })).toBe('forbidden: accounts.pull needs give')
    expect(ask('accounts.pull', {})).toBeNull()
  })

  it('refuses every local row, setGiver among them', () => {
    for (const m of methods.filter((m) => METHOD_CAPABILITY[m] === 'local')) expect(ask(m), m).toBe(`forbidden: ${m} is local-only`)
    expect(ask('devices.setGiver')).toBe('forbidden: devices.setGiver is local-only')
  })

  it('keeps the device key\'s own read, operate and approve rows, full access among them', () => {
    expect(ask('session.create', { permission: 'auto' })).toBeNull()
    expect(accessCeiling(OWN)).toBeUndefined()
    expect(ask('session.list')).toBeNull()
  })

  it('is never stored on a key row: normalizeCaps drops it', () => {
    expect(CAPABILITIES).toContain('own')
    expect(normalizeCaps(['device', 'own', 'operate'])).toEqual(['device', 'operate', 'read'])
  })
})
