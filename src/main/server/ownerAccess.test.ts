import { expect, it } from 'vitest'
import type { Caller } from './work/modules'
import { mustBePerson, NOT_A_PERSON } from './ownerAccess'
import { mustBePerson as workCheck, NOT_A_PERSON as workRefusal } from './work/outbox/person'
import { requireOwner } from './oneDocket/catalog/store'

it('keeps the same owner check and refusal for Work and the catalog', () => {
  expect(workCheck).toBe(mustBePerson)
  expect(workRefusal).toBe(NOT_A_PERSON)
  expect(() => requireOwner(true, { kind: 'local' }, false)).not.toThrow()
  const client = { kind: 'remote', audience: 'client', name: 'phone', keyId: 'k' } as const
  expect(() => requireOwner(true, { ...client, caps: ['admin'] }, false)).not.toThrow()
  expect(() => requireOwner(true, { ...client, caps: ['approve', 'operate'] }, false)).toThrow(
    NOT_A_PERSON
  )
})

it.each(['admin', 'approve'] as const)(
  'requires the exact %s capability on a person’s own call',
  (cap) => {
    const client: Caller = { kind: 'remote', audience: 'client', caps: [cap] }
    expect(() => mustBePerson(client, cap)).not.toThrow()
    expect(() => mustBePerson({ kind: 'local', caps: [cap] }, cap)).not.toThrow()
    for (const caller of [
      { ...client, audience: 'mcp' },
      { ...client, audience: undefined },
      { ...client, peer: 'box' },
      { ...client, kind: 'model' },
      { ...client, caps: [cap === 'admin' ? 'approve' : 'admin'] },
      { kind: 'local', caps: [] },
      { kind: 'local', peer: '', caps: [cap] }
    ] satisfies Caller[])
      expect(() => mustBePerson(caller, cap)).toThrow(NOT_A_PERSON)
  }
)
