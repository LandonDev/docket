import { expect, it } from 'vitest'
import { writtenByOwner } from '@shared/events'
import { localThreadOf, noteWarmAdopted, userTextByOf } from './userTextBy'

it("a window of this host is the owner; a client key that may approve is the owner's device; any other key, and every facade key, is not", () => {
  expect(userTextByOf({ kind: 'local' })).toEqual({ kind: 'owner' })
  const key = (audience: 'client' | 'mcp', caps: ('read' | 'operate' | 'approve' | 'admin')[]) => userTextByOf({ kind: 'remote', keyId: 'k1', name: 'Phone', audience, caps })
  expect(key('client', ['read', 'operate', 'approve'])).toEqual({ kind: 'key', keyId: 'k1', owner: true })
  expect(key('client', ['admin'])).toEqual({ kind: 'key', keyId: 'k1', owner: true })
  expect(key('client', ['read', 'operate'])).toEqual({ kind: 'key', keyId: 'k1', owner: false })
  expect(key('mcp', ['admin'])).toEqual({ kind: 'key', keyId: 'k1', owner: false })
  expect([key('client', ['approve']), key('mcp', ['approve']), { kind: 'thread', sessionId: 's' } as const, { kind: 'host', environmentId: 'e' } as const, { kind: 'app' } as const].map(writtenByOwner)).toEqual([true, false, false, false, false])
})

it("a local socket a thread's shell opened (tc-local's ?thread=) is that thread's, never his", () => {
  expect(userTextByOf({ kind: 'local', thread: 'master-1' })).toEqual({ kind: 'thread', sessionId: 'master-1' })
  expect(writtenByOwner(userTextByOf({ kind: 'local', thread: 'master-1' }))).toBe(false)
  const known = (id: string) => id === 'master-1'
  expect(localThreadOf('/?thread=master-1', known)).toBe('master-1')
  expect(localThreadOf('/?profile=remote&thread=master-1', known)).toBe('master-1')
  expect(localThreadOf('/?thread=nobody', known)).toBeNull()
  expect(localThreadOf('/', known)).toBeNull()
  // A warm harness's shells keep its warm mark: read as the thread that adopted it.
  expect(localThreadOf('/?thread=warm%3Aw7', known)).toBeNull()
  noteWarmAdopted('w7', 'master-1')
  expect(localThreadOf('/?thread=warm%3Aw7', known)).toBe('master-1')
})

it("a local socket that proved nothing writes as the app, never as him; his window and a copy's owner write as him", () => {
  expect(userTextByOf({ kind: 'local', socket: true })).toEqual({ kind: 'app' })
  expect(writtenByOwner(userTextByOf({ kind: 'local', socket: true }))).toBe(false)
  expect(userTextByOf({ kind: 'local', socket: true, ownWindow: true })).toEqual({ kind: 'owner' })
  expect(userTextByOf({ kind: 'local', socket: true, ownerKey: true })).toEqual({ kind: 'owner' })
  expect(userTextByOf({ kind: 'local', socket: true, thread: 't1' })).toEqual({ kind: 'thread', sessionId: 't1' })
})
