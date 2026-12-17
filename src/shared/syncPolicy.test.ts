import { describe, expect, it } from 'vitest'
import { COMPUTER_KINDS, type Caller, type ComputerKind } from './computerKind'
import {
  ACCOUNT_PICK,
  POLICY_WRITES,
  SYNC_POLICY,
  SYNC_POLICY_KINDS,
  SYNC_POLICY_VALUES,
  hereRefusal,
  policyKindOf,
  policyRefusal,
  policyRow,
  policySetRefusal
} from './syncPolicy'
import { SYNC_KINDS } from './syncStatus'
import { METHOD_CAPABILITY } from './capabilities'

describe('the sync policy table', () => {
  // Every kind of state against every kind of computer: the default and the values it may hold (plan two's table).
  const expected: Record<string, Record<ComputerKind, [string, string[]]>> = {
    shared: { giver: ['edit', ['off', 'follow', 'edit']], own: ['edit', ['off', 'follow', 'edit']], given: ['follow', ['off', 'follow']], managed: ['off', ['off']] },
    harness: { giver: ['edit', ['off', 'follow', 'edit']], own: ['edit', ['off', 'follow', 'edit']], given: ['off', ['off']], managed: ['off', ['off']] },
    memory: { giver: ['edit', ['off', 'edit']], own: ['edit', ['off', 'edit']], given: ['off', ['off']], managed: ['off', ['off']] },
    looks: { giver: ['edit', ['off', 'follow', 'edit']], own: ['edit', ['off', 'follow', 'edit']], given: ['follow', ['off', 'follow']], managed: ['follow', ['off', 'follow']] }
  }
  for (const kind of SYNC_POLICY_KINDS) {
    for (const computer of COMPUTER_KINDS) {
      it(`${kind} on a ${computer} computer`, () => {
        const limit = SYNC_POLICY[kind][computer]
        expect([limit.default, [...limit.allowed]]).toEqual(expected[kind][computer])
        expect(limit.allowed).toContain(limit.default)
      })
    }
  }

  it('accounts are a pick, never a value: the giver all its own, own and given his pick, managed none (G2a)', () => {
    expect(ACCOUNT_PICK).toEqual({ giver: 'all', own: 'pick', given: 'pick', managed: 'none' })
  })

  it('a row is the defaults, with each stored value its kind may hold', () => {
    expect(policyRow('own')).toEqual({ shared: 'edit', harness: 'edit', memory: 'edit', looks: 'edit' })
    expect(policyRow('own', { shared: 'follow', memory: 'off' })).toEqual({ shared: 'follow', harness: 'edit', memory: 'off', looks: 'edit' })
  })

  it('a stored value its kind may not hold reads as the default (a computer moved from own to given)', () => {
    expect(policyRow('given', { shared: 'edit', harness: 'edit', looks: 'edit' })).toEqual({ shared: 'follow', harness: 'off', memory: 'off', looks: 'follow' })
    expect(policyRow('managed', { shared: 'follow' }).shared).toBe('off')
  })

  it('names the policy kind of each record kind, and leaves accounts, links, Away, code and checkouts (a pick) outside', () => {
    expect(SYNC_KINDS.map((k) => [k, policyKindOf(k)])).toEqual([
      ['harness', 'harness'],
      ['memory', 'memory'],
      ['accounts', null],
      ['skills', 'shared'],
      ['addons', 'shared'],
      ['rules', 'shared'],
      ['projects', 'shared'],
      ['links', null],
      ['away', null],
      ['code', null],
      ['checkouts', null]
    ])
  })
})

describe('the box refuses a write the row does not hold edit for', () => {
  const row = (shared: 'off' | 'follow' | 'edit') => ({ shared, harness: 'off' as const, memory: 'edit' as const, looks: 'follow' as const })

  it('follow refuses a write; off refuses it too; edit lets it through', () => {
    expect(policyRefusal('skills.set', row('follow'))).toBe("forbidden: skills.set is follow only in this computer's sync options")
    expect(policyRefusal('rules.set', row('off'))).toBe("forbidden: rules.set is off in this computer's sync options")
    expect(policyRefusal('project.settings.set', row('edit'))).toBeNull()
    expect(policyRefusal('harness.manifest', row('edit'))).toMatch(/is off/)
    expect(policyRefusal('memory.exchange', row('edit'))).toBeNull()
    expect(policyRefusal('appearance.set', row('edit'))).toMatch(/follow only/)
    expect(policyRefusal('workspaceLayout.set', row('edit'))).toMatch(/follow only/)
  })

  it('never refuses a read, a method outside the policy, or a caller with no row (his phone, the box)', () => {
    expect(policyRefusal('rules.get', row('off'))).toBeNull()
    expect(policyRefusal('away.apply', row('off'))).toBeNull()
    expect(policyRefusal('devices.ack', row('off'))).toBeNull()
    expect(policyRefusal('skills.set', null)).toBeNull()
  })

  it('every write it names is a real method that already needs admin', () => {
    for (const m of Object.keys(POLICY_WRITES)) expect([m, METHOD_CAPABILITY[m as keyof typeof METHOD_CAPABILITY]]).toEqual([m, 'admin'])
  })
})

describe("a computer's own row, for what another host drives into it", () => {
  const row = { shared: 'off', harness: 'off', memory: 'off', looks: 'off' } as const
  const off = (k: keyof typeof row) => row[k]
  const on = () => 'edit' as const

  it('memory and agent settings files stop while off; themes stop when a linked computer sends them', () => {
    expect(hereRefusal('memory.exchange', off, false)).toBe("forbidden: memory.exchange is off in this computer's sync options")
    expect(hereRefusal('memory.files', off, true)).toMatch(/is off/)
    expect(hereRefusal('harness.manifest', off, true)).toMatch(/is off/)
    expect(hereRefusal('appearance.set', off, true)).toMatch(/is off/)
  })

  it('never refuses his own window or phone changing themes here, a shared write, or anything while on', () => {
    expect(hereRefusal('appearance.set', off, false)).toBeNull()
    expect(hereRefusal('skills.set', off, true)).toBeNull()
    expect(hereRefusal('memory.exchange', on, true)).toBeNull()
    expect(hereRefusal('away.apply', off, true)).toBeNull()
  })
})

describe('who may set whose row', () => {
  const callers: Caller[] = ['giver', 'phone', 'own', 'given', 'managed', 'admin', 'thread', 'box']
  const may = (caller: Caller, target: ComputerKind) => policySetRefusal(caller, target, 'shared', 'off') === null

  it('the giver and his phone set any row', () => {
    for (const t of COMPUTER_KINDS) {
      expect(may('giver', t)).toBe(true)
      expect(may('phone', t)).toBe(true)
    }
  })

  it("an own computer sets its own and other own computers' rows, never the giver's, a given's or a managed's", () => {
    expect(COMPUTER_KINDS.filter((t) => may('own', t))).toEqual(['own'])
  })

  it('a given or managed computer, an old full key, a thread and the box set none', () => {
    for (const c of callers.slice(3)) expect(COMPUTER_KINDS.filter((t) => may(c, t))).toEqual([])
  })

  it('only within the table: a value the target kind may not hold is refused in words', () => {
    expect(policySetRefusal('giver', 'given', 'shared', 'edit')).toBe('Skills, add-ons, rules and project settings cannot be follow and edit on a given computer')
    expect(policySetRefusal('giver', 'managed', 'memory', 'edit')).toMatch(/cannot be/)
    expect(policySetRefusal('giver', 'own', 'memory', 'follow')).toMatch(/cannot be follow/)
    expect(policySetRefusal('giver', 'own', 'harness', 'follow')).toBeNull()
    for (const v of SYNC_POLICY_VALUES) expect(policySetRefusal('giver', 'own', 'shared', v)).toBeNull()
  })
})
