import { describe, expect, it } from 'vitest'
import { forwardRefusal, forwardTerms, forwardedKey, ForwardAskerSchema } from './forwarding'

const base = { asker: 'env_a', target: 'env_t', box: 'env_box', verb: 'command' as const }

describe('forwardRefusal (the box)', () => {
  it('carries an own or giver asker to an own computer or the giver, the giver judging its own switch', () => {
    expect(forwardRefusal({ ...base, askerKind: 'own', targetKind: 'own' })).toBeNull()
    expect(forwardRefusal({ ...base, askerKind: 'giver', targetKind: 'own' })).toBeNull()
    expect(forwardRefusal({ ...base, askerKind: 'own', targetKind: 'giver' })).toBeNull()
  })

  it('refuses a given, managed, full-key or unknown asker, and a given or managed target, by kind', () => {
    expect(forwardRefusal({ ...base, askerKind: 'given', targetKind: 'own' })).toMatch('only his own computers')
    expect(forwardRefusal({ ...base, askerKind: 'managed', targetKind: 'own' })).toMatch('only his own computers')
    expect(forwardRefusal({ ...base, askerKind: 'admin', targetKind: 'own' })).toMatch('only his own computers')
    expect(forwardRefusal({ ...base, askerKind: null, targetKind: 'own' })).toMatch('does not know this computer')
    expect(forwardRefusal({ ...base, askerKind: 'giver', targetKind: 'managed' })).toMatch('managed computer')
    expect(forwardRefusal({ ...base, askerKind: 'own', targetKind: 'given' })).toMatch('given computer')
    expect(forwardRefusal({ ...base, askerKind: 'own', targetKind: null })).toMatch('does not know env_t')
  })

  it('refuses a forward to the asker itself and to the box', () => {
    expect(forwardRefusal({ ...base, target: 'env_a', askerKind: 'own', targetKind: 'own' })).toMatch('itself')
    expect(forwardRefusal({ ...base, target: 'env_box', askerKind: 'own', targetKind: 'own' })).toMatch('own link')
  })
})

describe('forwardTerms (the target)', () => {
  const asker = { environmentId: 'env_a', kind: 'own' as const }
  it("takes an own asker on an own computer with its permission when no policy is set", () => {
    expect(forwardTerms({ asker, self: 'own', turnedOn: false, policy: null, permission: 'auto' })).toEqual({ ok: true, permission: 'auto' })
  })
  it('on the giver, refuses until he turns that computer on', () => {
    expect(forwardTerms({ asker, self: 'giver', turnedOn: false, policy: null, permission: 'auto' })).toMatchObject({ ok: false, reason: expect.stringMatching('turns that computer on') })
    expect(forwardTerms({ asker, self: 'giver', turnedOn: true, policy: null, permission: 'auto' })).toEqual({ ok: true, permission: 'auto' })
  })
  it('refuses a given asker, and anything on a given computer', () => {
    expect(forwardTerms({ asker: { ...asker, kind: 'given' }, self: 'own', turnedOn: true, policy: null, permission: 'safe' }).ok).toBe(false)
    expect(forwardTerms({ asker, self: 'given', turnedOn: true, policy: null, permission: 'safe' }).ok).toBe(false)
  })
  it("cuts the permission to the policy this computer gives the asker; off refuses", () => {
    expect(forwardTerms({ asker, self: 'own', turnedOn: false, policy: 'off', permission: 'safe' }).ok).toBe(false)
    expect(forwardTerms({ asker, self: 'own', turnedOn: false, policy: 'read', permission: 'auto' })).toEqual({ ok: true, permission: 'safe' })
    expect(forwardTerms({ asker, self: 'own', turnedOn: false, policy: 'read+run', permission: 'auto' })).toEqual({ ok: true, permission: 'edits' })
    expect(forwardTerms({ asker, self: 'own', turnedOn: false, policy: 'read+run', permission: 'safe' })).toEqual({ ok: true, permission: 'safe' })
    expect(forwardTerms({ asker, self: 'own', turnedOn: false, policy: 'full', permission: 'auto' })).toEqual({ ok: true, permission: 'auto' })
  })
})

describe('the asker record', () => {
  it('keys a carried thread by target and thread, and the asker parses as the box sends it', () => {
    expect(forwardedKey('env_t', 's1')).toBe('crossHost.forwarded.env_t.s1')
    expect(ForwardAskerSchema.parse({ environmentId: 'env_a', kind: 'own' })).toEqual({ environmentId: 'env_a', kind: 'own' })
    expect(() => ForwardAskerSchema.parse({ environmentId: 'env_a', kind: 'box' })).toThrow()
  })
})

describe('the words for a carried command (lane N3)', () => {
  const base = { asker: 'env_mini', target: 'env_pc', box: 'env_box', verb: 'command' as const, what: 'commands' as const }
  it('say commands where a thread forward says threads', () => {
    expect(forwardRefusal({ ...base, askerKind: 'given', targetKind: 'own' })).toBe('only his own computers run commands on another computer')
    expect(forwardRefusal({ ...base, askerKind: 'own', targetKind: 'managed' })).toBe('a managed computer takes no commands from his other computers')
    expect(forwardRefusal({ ...base, target: 'env_mini', askerKind: 'own', targetKind: 'own' })).toBe('a computer runs its own commands itself, not through the box')
    expect(forwardRefusal({ ...base, asker: 'env_box', askerKind: 'giver', targetKind: 'own' })).toBe('the box reaches each computer on its own link, not through itself')
    const terms = forwardTerms({ asker: { environmentId: 'env_mini', kind: 'own' }, self: 'giver', turnedOn: false, policy: 'full', permission: 'auto', what: 'commands' })
    expect(terms).toEqual({ ok: false, reason: 'this Mac takes commands from another of his computers only once he turns that computer on here (Settings → Computers)' })
  })
})
