import { describe, expect, it } from 'vitest'
import { requiredCapability } from './capabilities'
import { RELAY_METHODS } from './contract-relay'
import { mayAct, TARGETS, type Caller } from './computerKind'
import { BRIDGE_ROWS, MANAGE_METHODS, manageMay, manageRefusal, PROGRAM_ROWS, TOOL_ROWS, type ManageMethod } from './manage'

const METHODS = Object.keys(MANAGE_METHODS) as ManageMethod[]
/** What a managed computer takes from the giver's window and his phone: its name, Update… and Restart. */
const MANAGED_TAKES: readonly ManageMethod[] = ['host.name.set', 'host.update', 'host.restart']
const SETTINGS = METHODS.filter((m) => !BRIDGE_ROWS.has(m) && !MANAGED_TAKES.includes(m))

describe("plan one's manage table (D1b)", () => {
  it('crosses the relay, and is admin or local for any other caller', () => {
    for (const m of METHODS) {
      expect(RELAY_METHODS[m], m).toBe('link')
      expect(['admin', 'local'], m).toContain(requiredCapability({ method: m, params: {} } as never))
    }
  })

  it("lets the giver's window and his phone set his own computers' rows, and a managed computer's name, update and restart alone", () => {
    for (const caller of ['giver', 'phone'] as const) {
      for (const m of METHODS) if (caller === 'giver' || m !== 'copy.piece') expect(manageRefusal(caller, 'own', m), `${caller} ${m}`).toBeNull()
      for (const m of MANAGED_TAKES) expect(manageRefusal(caller, 'managed', m), m).toBeNull()
      for (const m of SETTINGS) expect(manageRefusal(caller, 'managed', m), m).toMatch(/^forbidden/)
      for (const m of METHODS) expect(manageRefusal(caller, 'given', m), m).toMatch(/^forbidden/)
    }
  })

  it("lets one of his own computers set the other own computers', and the giver's only once he turned it on there", () => {
    for (const m of METHODS) expect(manageRefusal('own', 'own', m), m).toBeNull()
    for (const m of [...SETTINGS, 'host.update', 'host.restart'] as const) {
      // a program's row is never an own computer's on the giver: its own test below
      if (!PROGRAM_ROWS.has(m)) {
        expect(manageRefusal('own', 'giver', m)).toBe(`forbidden: ${m} from one of his own computers waits for his press on the giver`)
        expect(manageRefusal('own', 'giver', m, { turnedOn: true })).toBeNull()
      }
      for (const target of ['given', 'managed', 'box'] as const) expect(manageRefusal('own', target, m), `${target} ${m}`).toMatch(/^forbidden/)
    }
  })

  it('lets a row that names a program be set only by a caller who may also answer an ask there: never by an own computer on the giver', () => {
    expect([...PROGRAM_ROWS]).toEqual(['antigravity.path.set'])
    for (const m of PROGRAM_ROWS) {
      expect(MANAGE_METHODS[m], m).toBe('manage')
      // an own computer he turned on at the giver starts threads there and answers none of their asks: it names no program there
      // …and no press of his on the giver opens it, so the refusal never says one would
      for (const turnedOn of [true, false]) expect(manageRefusal('own', 'giver', m, { turnedOn })).toBe(`forbidden: ${m} names a program that computer runs: it is set there, or from the giver or his phone`)
      // where it could never manage, the words stay the table's own
      for (const target of ['given', 'managed', 'box'] as const) expect(manageRefusal('own', target, m, { turnedOn: true }), target).toBe(`forbidden: ${m} is not for one of his own computers there`)
      for (const target of ['given', 'managed'] as const) expect(manageRefusal('giver', target, m), target).toBe(`forbidden: ${m} is not for one of his own computers there`)
      expect(manageMay(['device', 'own', 'read'], 'giver', m)).toBe(false)
      // his window on the giver, his phone and an own computer on another own one set it as before
      for (const caller of ['giver', 'phone'] as const) for (const target of ['giver', 'own', 'box'] as const) expect(manageRefusal(caller, target, m), `${caller} ${target}`).toBeNull()
      expect(manageRefusal('own', 'own', m)).toBeNull()
      expect(manageMay(['admin', 'approve', 'operate', 'read'], 'own', m)).toBe(true)
      expect(manageMay(['device', 'own', 'read'], 'own', m)).toBe(true)
      const callers: Caller[] = ['giver', 'own', 'given', 'managed', 'admin', 'phone', 'thread', 'box']
      for (const caller of callers)
        for (const target of TARGETS)
          for (const turnedOn of [true, false])
            if (manageRefusal(caller, target, m, { turnedOn }) === null) expect(mayAct(caller, target, 'answer', { turnedOn }), `${caller} ${target}`).toBe(true)
    }
  })

  it("keeps the Mac bridge's rows off the giver and the box, turned on or not, and from widening the caller's own", () => {
    for (const m of BRIDGE_ROWS) {
      for (const caller of ['giver', 'phone', 'own'] as const) {
        expect(manageRefusal(caller, 'giver', m, { turnedOn: true })).toBe(`forbidden: ${m} is set at that computer's own screen`)
        expect(manageRefusal(caller, 'box', m, { turnedOn: true })).toBe(`forbidden: ${m} is set at that computer's own screen`)
      }
    }
    const policy = { environmentId: 'env_mini', policy: 'full' }
    expect(manageRefusal('own', 'own', 'macBridge.policy.set', { self: 'env_mini', params: policy })).toBe(
      'forbidden: macBridge.policy.set cannot widen what that computer lets this one do'
    )
    expect(manageRefusal('own', 'own', 'macBridge.policy.set', { self: 'env_studio', params: policy })).toBeNull()
    expect(manageRefusal('giver', 'own', 'macBridge.policy.set', { self: 'env_mini', params: policy })).toBeNull()
  })

  it('refuses every other caller and a computer the box does not know', () => {
    for (const caller of ['given', 'managed', 'admin', 'thread', 'box', null] as const)
      expect(manageRefusal(caller, 'own', 'admission.set')).toBe('forbidden: admission.set is set there from his own computers and his phone alone')
    expect(manageRefusal('giver', null, 'admission.set')).toBe('forbidden: admission.set reaches only a computer the box knows')
  })

  it("offers a control by the window's key and the computer's kind", () => {
    const giver = ['admin', 'approve', 'operate', 'read']
    const own = ['device', 'own', 'read']
    expect(manageMay(giver, 'own', 'admission.set')).toBe(true)
    expect(manageMay(giver, 'managed', 'admission.set')).toBe(false)
    expect(manageMay(giver, 'managed', 'host.name.set')).toBe(true)
    expect(manageMay(own, 'own', 'keeper.set')).toBe(true)
    // The giver's switch is the giver's to judge: offered, and the giver's refusal says why.
    expect(manageMay(own, 'giver', 'keeper.set')).toBe(true)
    expect(manageMay(own, 'giver', 'macBridge.policy.set')).toBe(false)
    expect(manageMay(['device', 'read'], 'own', 'admission.set')).toBe(false)
    expect(manageMay(giver, undefined, 'admission.set')).toBe(false)
    // An old full key's computer acts as a given one.
    expect(manageMay(giver, 'admin', 'admission.set')).toBe(false)
  })

  it('tools and the GitHub sign-in (M3): the giver and his own computers, never the box, a given or a managed one', () => {
    for (const m of TOOL_ROWS) {
      expect(manageRefusal('giver', 'own', m), m).toBeNull()
      expect(manageRefusal('phone', 'own', m), m).toBeNull()
      expect(manageRefusal('own', 'own', m), m).toBeNull()
      expect(manageRefusal('own', 'giver', m, { turnedOn: true }), m).toBeNull()
      expect(manageRefusal('own', 'giver', m), m).toMatch(/waits for his press on the giver/)
      expect(manageRefusal('giver', 'box', m)).toBe(`forbidden: ${m} is not for the box: it keeps its own tools`)
      for (const target of ['given', 'managed'] as const) expect(manageRefusal('giver', target, m), `${m} ${target}`).toMatch(/^forbidden/)
      expect(manageRefusal('admin', 'own', m)).toMatch(/^forbidden/)
      expect(manageRefusal('thread', 'own', m)).toMatch(/^forbidden/)
    }
  })

  describe('Open on… and Copy to… (N6)', () => {
    it('opens and copies onto his own computers and the box from the giver, never onto a managed or given one', () => {
      for (const m of ['ui.open', 'copy.piece'] as const) {
        expect(manageRefusal('giver', 'own', m)).toBeNull()
        expect(manageRefusal('giver', 'box', m)).toBeNull()
        expect(manageRefusal('giver', 'managed', m)).toBe(`forbidden: ${m} is not for one of his own computers there`)
        expect(manageRefusal('giver', 'given', m)).toBe(`forbidden: ${m} is not for one of his own computers there`)
        expect(manageRefusal('own', 'own', m)).toBeNull()
        expect(manageRefusal('own', 'giver', m)).toBe(`forbidden: ${m} from one of his own computers waits for his press on the giver`)
        expect(manageRefusal('own', 'giver', m, { turnedOn: true })).toBeNull()
        for (const target of ['given', 'managed', 'box'] as const) expect(manageRefusal('own', target, m), `${target} ${m}`).toMatch(/^forbidden/)
      }
    })

    it('takes a copy from a computer alone: his phone opens there but holds no file to send', () => {
      expect(manageRefusal('phone', 'own', 'ui.open')).toBeNull()
      expect(manageRefusal('phone', 'own', 'copy.piece')).toBe('forbidden: copy.piece comes from one of his computers')
    })

    it('reaches no computer the box does not list, such as the Windows VM', () => {
      expect(manageRefusal('giver', null, 'copy.piece')).toBe('forbidden: copy.piece reaches only a computer the box knows')
    })
  })
})

describe('agent apps from afar (K2)', () => {
  const APPS = ['providers.update', 'providers.install'] as const
  it("updates and installs on his own computers and the box from the giver's window and the phone, never on a given or managed one", () => {
    for (const caller of ['giver', 'phone'] as const)
      for (const m of APPS) {
        for (const target of ['own', 'box', 'giver'] as const) expect(manageRefusal(caller, target, m), `${caller} ${target} ${m}`).toBeNull()
        for (const target of ['given', 'managed'] as const) expect(manageRefusal(caller, target, m), `${caller} ${target} ${m}`).toMatch(/^forbidden/)
      }
  })

  it('from an own computer: on another own computer, on the giver once he turned it on, never on the box', () => {
    for (const m of APPS) {
      expect(manageRefusal('own', 'own', m)).toBeNull()
      expect(manageRefusal('own', 'giver', m)).toMatch(/waits for his press on the giver/)
      expect(manageRefusal('own', 'giver', m, { turnedOn: true })).toBeNull()
      for (const target of ['box', 'given', 'managed'] as const) expect(manageRefusal('own', target, m), target).toMatch(/^forbidden/)
      // An old full key, a given computer and a thread never.
      for (const caller of ['admin', 'given', 'managed', 'thread', 'box'] as const) expect(manageRefusal(caller, 'own', m), caller).toMatch(/^forbidden/)
    }
  })
})
