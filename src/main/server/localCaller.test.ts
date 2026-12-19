import { describe, expect, it } from 'vitest'
import { actingCaps, bareLocal, LOCAL_PRINCIPAL, METHOD_CAPABILITY, requiredCapability, type Principal } from '@shared/capabilities'
import { approverOf, assertMayAnswer, ADDON_APPROVE_REFUSAL } from '@shared/addons'
import type { ClientRequest } from '@shared/contract'
import { BARE_COPY_ALSO, BARE_LOCAL_ALSO, BARE_MINT, localRefusal, markOwnerKey, notHisWords, operatorOpen, ownerPressRefusal, pressesAsHim, type LocalAt } from './localCaller'

const shut: LocalAt = { operator: false, capsOf: () => undefined }
const bare = (): Principal => ({ kind: 'local', socket: true })
const window: Principal = { kind: 'local', socket: true, ownWindow: true }
const copyOwner: Principal = { kind: 'local', socket: true, ownerKey: true }
const ask = (method: string, params?: unknown) => ({ method: method as ClientRequest['method'], params })
const methods = Object.keys(METHOD_CAPABILITY)
const tier = (method: string) => requiredCapability(ask(method))

describe('the inventory: every method a key needs more than read and operate for', () => {
  // The bridge's own calls (app.*, mac.*) answer as the thread whose token they carry; BARE_* are the host tools' own.
  const kept = (method: string) => method.startsWith('app.') || method.startsWith('mac.') || BARE_LOCAL_ALSO.has(method) || BARE_MINT.has(method)
  const his = methods.filter((m) => !['read', 'operate'].includes(tier(m)) && !kept(m))

  it('holds every approve, admin, give and local-only press, Outbox, grants, links, settings and moves among them', () => {
    expect(his.length).toBeGreaterThan(250)
    for (const m of ['work.outbox.send', 'work.outbox.decide', 'work.outbox.grant', 'work.outbox.setRules', 'work.links.set', 'work.links.setEveryThread',
      'session.approve', 'addons.set', 'addons.grant.setFields', 'userServers.set', 'project.setPreamble', 'workspace.setPreamble', 'session.move',
      'away.set', 'work.rules.add', 'work.mail.send', 'work.messages.send', 'session.clearNeed', 'devices.setGiver', 'review.set', 'rules.set', 'work.home.fold'])
      expect(his, m).toContain(m)
  })

  it.each(his)('%s: a bare local socket is refused in plain words; his window and a copy\'s owner pass', (method) => {
    expect(localRefusal(bare(), ask(method), shut)).toBe(notHisWords(method))
    expect(localRefusal(window, ask(method), shut)).toBeNull()
    expect(localRefusal(copyOwner, ask(method), shut)).toBeNull()
  })

  it("refuses a thread's socket too, and its message stays the thread's (userTextBy.test.ts)", () => {
    for (const method of his) expect(localRefusal({ kind: 'local', socket: true, thread: 't1' }, ask(method), shut)).toBe(notHisWords(method))
  })
})

it('leaves reads, a thread\'s operations, the bridge and the host tools open to a bare socket', () => {
  for (const method of methods.filter((m) => ['read', 'operate'].includes(tier(m)))) expect(localRefusal(bare(), ask(method), shut)).toBeNull()
  for (const method of ['app.listThreads', 'mac.run', ...BARE_LOCAL_ALSO]) expect(localRefusal(bare(), ask(method), shut)).toBeNull()
})

it("keeps the deploy trial's switch on a copy alone, never on his data", () => {
  for (const method of BARE_COPY_ALSO) {
    expect(localRefusal(bare(), ask(method), shut)).toBe(notHisWords(method))
    expect(localRefusal(bare(), ask(method), { ...shut, copy: true })).toBeNull()
  }
})

it('lets a bare socket make and end only keys and pairings no stronger than itself', () => {
  const at: LocalAt = { operator: false, capsOf: (_kind, id) => (id === 'weak' ? ['read'] : id === 'strong' ? ['read', 'admin'] : undefined) }
  expect(localRefusal(bare(), ask('remote.pairings.create', { name: 'probe', audience: 'client', caps: ['read'] }), at)).toBeNull()
  expect(localRefusal(bare(), ask('remote.keys.create', { name: 'k', audience: 'client', caps: ['read', 'operate'] }), at)).toBeNull()
  expect(localRefusal(bare(), ask('remote.keys.create', { name: 'k', audience: 'client', caps: ['read', 'approve'] }), at)).toBe(notHisWords('remote.keys.create'))
  expect(localRefusal(bare(), ask('remote.pairings.create', { name: 'k', audience: 'client' }), at)).toBe(notHisWords('remote.pairings.create'))
  expect(localRefusal(bare(), ask('remote.pairings.create', { name: 'k', audience: 'client', caps: ['read'], setup: {} }), at)).toBe(notHisWords('remote.pairings.create'))
  expect(localRefusal(bare(), ask('remote.keys.revoke', { id: 'weak' }), at)).toBeNull()
  expect(localRefusal(bare(), ask('remote.keys.revoke', { id: 'strong' }), at)).toBe(notHisWords('remote.keys.revoke'))
  expect(localRefusal(bare(), ask('remote.pairings.revoke', { id: 'nobody' }), at)).toBe(notHisWords('remote.pairings.revoke'))
})

it("opens every press to the box's operator while root's file stands", () => {
  const open: LocalAt = { ...shut, operator: true }
  expect(localRefusal(bare(), ask('work.outbox.send'), open)).toBeNull()
  expect(pressesAsHim(bare(), open)).toBe(true)
  expect(pressesAsHim({ kind: 'local', socket: true, thread: 't' }, open)).toBe(false)
})

it("asks his own press of a batch's steps and a thread's rules: his window, or a client key of his that may approve", () => {
  expect(ownerPressRefusal(bare(), 'batch.setRules', shut)).toBe(notHisWords('batch.setRules'))
  expect(ownerPressRefusal({ kind: 'local', socket: true, ownWindow: true, thread: 't' }, 'batch.setRules', shut)).toBe(notHisWords('batch.setRules'))
  expect(ownerPressRefusal(window, 'batch.setRules', shut)).toBeNull()
  expect(ownerPressRefusal(LOCAL_PRINCIPAL, 'batch.setRules', shut)).toBeNull()
  const key = (audience: 'client' | 'mcp', caps: ('read' | 'operate' | 'approve' | 'admin' | 'pending')[]): Principal => ({ kind: 'remote', keyId: 'k', name: 'k', audience, caps })
  expect(ownerPressRefusal(key('client', ['read', 'operate', 'approve']), 'batch.setRules', shut)).toBeNull()
  expect(ownerPressRefusal(key('client', ['admin']), 'batch.setRules', shut)).toBeNull()
  expect(ownerPressRefusal(key('client', ['read', 'operate']), 'batch.setRules', shut)).not.toBeNull()
  expect(ownerPressRefusal(key('mcp', ['admin']), 'batch.setRules', shut)).not.toBeNull()
  expect(ownerPressRefusal(key('client', ['approve', 'pending']), 'batch.setRules', shut)).not.toBeNull()
})

it("answers an add-on's card as the reader and operator a bare socket is, so it may deny and never allow", () => {
  expect(() => assertMayAnswer('mcp__app__addon_add', true, approverOf(bare()))).toThrow(ADDON_APPROVE_REFUSAL)
  expect(() => assertMayAnswer('mcp__app__addon_add', false, approverOf(bare()))).not.toThrow()
  expect(() => assertMayAnswer('mcp__app__addon_add', true, approverOf(window))).not.toThrow()
})

it('holds a bare socket to read and operate; the host\'s own calls and his window keep the whole list', () => {
  expect(bareLocal(bare())).toBe(true)
  expect(bareLocal(LOCAL_PRINCIPAL)).toBe(false)
  expect(actingCaps(bare())).toEqual(['read', 'operate'])
  expect(actingCaps(window)).toContain('admin')
  expect(actingCaps(LOCAL_PRINCIPAL)).toContain('admin')
})

it("marks a socket the copy's owner only on its key, never a thread's socket, the shared principal or a host with no key", () => {
  const p = bare()
  expect(markOwnerKey(p, 'wrong', 'the-key-of-this-copy')).toBe(false)
  expect(markOwnerKey(p, 'the-key-of-this-copy', undefined)).toBe(false)
  expect(bareLocal(p)).toBe(true)
  expect(markOwnerKey(p, 'the-key-of-this-copy', 'the-key-of-this-copy')).toBe(true)
  expect(bareLocal(p)).toBe(false)
  expect(markOwnerKey({ kind: 'local', socket: true, thread: 't' }, 'k'.repeat(20), 'k'.repeat(20))).toBe(false)
  expect(markOwnerKey({ kind: 'local' }, 'k'.repeat(20), 'k'.repeat(20))).toBe(false)
})

it("opens the operator's door only on a headless host and only for a file root made that no one else may write", () => {
  const file = (uid: number, mode: number) => () => ({ uid, mode, isFile: () => true })
  expect(operatorOpen(true, '/x', file(0, 0o100644))).toBe(true)
  expect(operatorOpen(false, '/x', file(0, 0o100644))).toBe(false)
  expect(operatorOpen(true, '/x', file(1000, 0o100644))).toBe(false)
  expect(operatorOpen(true, '/x', file(0, 0o100666))).toBe(false)
  expect(operatorOpen(true, '/nowhere/temp-code.operator')).toBe(false)
})
