import { describe, expect, it } from 'vitest'
import { COMPUTER_KINDS, KIND_RULES, MAY_ACT, TARGETS, VERBS, actingKind, columnOf, hostKind, kindWords, kindsOf, laneRefusedTo, mayAct, mayOpenLane, type Caller, type Verb } from './computerKind'

describe('computerKind', () => {
  it('names every kind in every rule', () => {
    expect(Object.keys(KIND_RULES).sort()).toEqual([...COMPUTER_KINDS].sort())
    for (const kind of COMPUTER_KINDS) expect(Object.keys(KIND_RULES[kind]).sort()).toEqual(['harness', 'placed', 'sync', 'watched'])
  })

  it('gives a managed computer nothing and a given one only what follows', () => {
    expect(KIND_RULES.managed).toEqual({ sync: 'off', harness: false, placed: false, watched: false })
    expect(KIND_RULES.given.sync).toBe('follow')
    expect(KIND_RULES.own.harness).toBe(true)
  })

  it('has a cell for every column and target in every row', () => {
    for (const verb of VERBS) for (const column of ['giver', 'own'] as const) expect(Object.keys(MAY_ACT[verb][column]).sort()).toEqual([...TARGETS].sort())
  })

  it('fails on a verb with no row', () => {
    expect(() => mayAct('giver', 'own', 'nonsense' as Verb)).toThrow(/has no row/)
    expect(() => mayAct('giver', 'own', 'toString' as Verb)).toThrow(/has no row/)
  })

  it('lets only the giver, the phone and an own computer act', () => {
    const never: Caller[] = ['given', 'managed', 'admin', 'thread', 'box']
    for (const caller of never) {
      expect(columnOf(caller)).toBeNull()
      for (const verb of VERBS) for (const target of TARGETS) expect(mayAct(caller, target, verb, { turnedOn: true })).toBe(false)
    }
    for (const verb of VERBS) for (const target of TARGETS) expect(mayAct('phone', target, verb)).toBe(mayAct('giver', target, verb))
  })

  it('counts an old full key as given', () => {
    expect(actingKind('admin')).toBe('given')
    expect(actingKind('managed')).toBe('managed')
  })

  // The table as plan two's "Who may act on whom" writes it: [caller, target, verb, turnedOn, answer].
  const table: [Caller, Parameters<typeof mayAct>[1], Verb, boolean, boolean][] = [
    ['giver', 'managed', 'name', false, true],
    ['giver', 'managed', 'update', false, true],
    ['giver', 'managed', 'restart', false, true],
    ['giver', 'managed', 'manage', false, false],
    ['giver', 'given', 'update', false, false],
    ['giver', 'box', 'update', false, true],
    ['own', 'box', 'update', false, false],
    ['own', 'own', 'manage', false, true],
    ['own', 'giver', 'manage', false, false],
    ['own', 'giver', 'manage', true, true],
    ['own', 'giver', 'want', true, false],
    ['own', 'box', 'want', false, false],
    ['giver', 'box', 'want', false, true],
    ['own', 'own', 'syncPolicy', false, true],
    ['own', 'managed', 'syncPolicy', false, false],
    ['giver', 'given', 'syncNow', false, true],
    ['giver', 'managed', 'syncNow', false, false],
    ['own', 'given', 'syncNow', false, false],
    ['own', 'giver', 'syncNow', false, true],
    ['giver', 'managed', 'move', false, false],
    ['own', 'box', 'move', false, true],
    ['own', 'giver', 'move', true, true],
    ['giver', 'given', 'command', false, false],
    ['own', 'giver', 'command', false, false],
    ['own', 'given', 'ports', false, false],
    ['own', 'own', 'answer', false, true],
    ['own', 'giver', 'answer', true, false],
    ['own', 'own', 'answerFloor', true, false],
    ['phone', 'managed', 'answerFloor', false, true],
    ['own', 'giver', 'threads', false, true],
    ['own', 'managed', 'threads', true, false],
    ['giver', 'given', 'threads', false, false],
    ['admin', 'own', 'threads', false, false],
    ['managed', 'box', 'threads', false, false]
  ]
  it.each(table)('%s → %s: %s (turned on %s) is %s', (caller, target, verb, turnedOn, answer) => {
    expect(mayAct(caller, target, verb, { turnedOn })).toBe(answer)
  })

  it("reads a host's kind from its binding, else its key", () => {
    expect(hostKind({ bound: 'managed', keyId: 'K', giverKeyId: 'G', fullKey: true })).toBe('managed')
    expect(hostKind({ bound: null, keyId: 'G', giverKeyId: 'G', fullKey: true })).toBe('giver')
    expect(hostKind({ bound: null, keyId: 'K', giverKeyId: 'G', fullKey: true })).toBe('admin')
    expect(hostKind({ bound: null, keyId: 'K', giverKeyId: null, fullKey: true })).toBe('admin')
    // a device's key with no binding is no full key
    expect(hostKind({ bound: null, keyId: 'K', giverKeyId: 'G', fullKey: false })).toBeNull()
    // the box's own socket, and a host not registered now
    expect(hostKind({ bound: null, keyId: null, giverKeyId: 'G', fullKey: true })).toBeNull()
    expect(hostKind({ bound: null, keyId: undefined, giverKeyId: 'G', fullKey: true })).toBeNull()
  })

  it("keeps each host's kind by id, and leaves out a host with none", () => {
    const managed = { by: 'Purdue', sector: 'purdue' }
    expect(kindsOf([{ environmentId: 'a', kind: 'managed', managed }, { environmentId: 'b', kind: 'admin' }, { environmentId: 'c' }])).toEqual({ a: { kind: 'managed', managed }, b: { kind: 'admin' } })
  })

  it('words each kind', () => {
    expect(kindWords('managed', { by: 'Purdue', sector: 'purdue' })).toBe('Managed by Purdue')
    expect(kindWords('admin')).toBe('Holds a full key')
    expect(kindWords('given')).toBe('Given')
  })

  it("opens a window's lanes to the computers its kind may reach, and none for a given or managed window (C4)", () => {
    const giver = ['admin', 'give', 'read']
    const own = ['approve', 'device', 'operate', 'read', 'own']
    const given = ['approve', 'device', 'operate', 'read']
    for (const target of ['giver', 'own', 'given', 'managed', 'admin', undefined] as const) expect(mayOpenLane(giver, target)).toBe(true)
    expect([mayOpenLane(own, 'giver'), mayOpenLane(own, 'own')]).toEqual([true, true])
    for (const target of ['given', 'managed', 'admin', undefined] as const) expect(mayOpenLane(own, target)).toBe(false)
    for (const target of ['giver', 'own'] as const) expect([mayOpenLane(given, target), mayOpenLane(['admin', 'read'], target)]).toEqual([false, false])
    expect([laneRefusedTo(given), laneRefusedTo(own), laneRefusedTo(['admin']), laneRefusedTo(['operate', 'read'])]).toEqual([true, false, false, false])
  })
})
