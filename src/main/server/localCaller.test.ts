import { describe, expect, it } from 'vitest'
import { actingCaps, bareLocal, LOCAL_PRINCIPAL, METHOD_CAPABILITY, requiredCapability, type Principal } from '@shared/capabilities'
import { approverOf, assertMayAnswer, ADDON_APPROVE_REFUSAL } from '@shared/addons'
import type { ClientRequest } from '@shared/contract'
import { BARE_COPY_ALSO, BARE_LOCAL_ALSO, BARE_MINT, doctorDoor, doorClosedWords, localRefusal, markOwnerKey, notHisWords, OPERATOR_LIFE_MS, operatorOpen, operatorState, OWNER_PRESSES, ownerPressRefusal, pressesAsHim, watchDoor, type LocalAt } from './localCaller'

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

it('lets a bare socket make and end only keys and pairings that read, which press nothing', () => {
  const at: LocalAt = { operator: false, capsOf: (_kind, id) => (id === 'weak' ? ['read'] : id === 'strong' ? ['read', 'admin'] : id === 'operates' ? ['read', 'operate'] : undefined) }
  expect(localRefusal(bare(), ask('remote.pairings.create', { name: 'probe', audience: 'client', caps: ['read'] }), at)).toBeNull()
  expect(localRefusal(bare(), ask('remote.keys.create', { name: 'k', audience: 'client', caps: ['read'] }), at)).toBeNull()
  for (const caps of [['read', 'operate'], ['read', 'approve'], ['admin'], []])
    expect(localRefusal(bare(), ask('remote.keys.create', { name: 'k', audience: 'client', caps }), at), caps.join()).toBe(notHisWords('remote.keys.create'))
  expect(localRefusal(bare(), ask('remote.keys.revoke', { id: 'operates' }), at)).toBe(notHisWords('remote.keys.revoke'))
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

it("asks his own press of an answer to a card, a batch's steps, a project's ship steps, a thread's rules and Take over", () => {
  expect([...OWNER_PRESSES].sort()).toEqual(['batch.setRules', 'computer.drive', 'session.answer', 'session.setThreadRules',
  'work.addons.grant', 'work.addons.list', 'work.addons.propose', 'work.addons.revoke', 'work.outbox.setForWork', 'work.outbox.setRules', 'work.projects.setSteps'])
  // The app's own paths that answer for him never come through the door: a master's answer_agent rides its thread's token.
  expect(localRefusal(bare(), ask('app.answerAgent'), shut)).toBeNull()
  for (const method of OWNER_PRESSES) {
    expect(ownerPressRefusal(bare(), method, shut)).toBe(notHisWords(method))
    expect(ownerPressRefusal({ kind: 'local', socket: true, thread: 't' }, method, shut)).toBe(notHisWords(method))
    expect(ownerPressRefusal(window, method, shut)).toBeNull()
    expect(ownerPressRefusal(copyOwner, method, shut)).toBeNull()
  }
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

it("asks his own press of a project's ship steps: tc-local, a thread's socket and a key a bare socket made cannot write one", () => {
  const method = 'work.projects.setSteps'
  expect(tier(method)).toBe('admin')
  expect(localRefusal(bare(), ask(method), shut)).toBe(notHisWords(method))
  expect(ownerPressRefusal(bare(), method, shut)).toBe(notHisWords(method))
  expect(ownerPressRefusal({ kind: 'local', socket: true, ownWindow: true, thread: 't' }, method, shut)).toBe(notHisWords(method))
  const key = (audience: 'client' | 'mcp', caps: ('read' | 'operate' | 'approve' | 'admin' | 'pending')[]): Principal => ({ kind: 'remote', keyId: 'k', name: 'k', audience, caps })
  // The only key a bare socket may mint reads; it presses nothing.
  expect(ownerPressRefusal(key('client', ['read']), method, shut)).not.toBeNull()
  expect(ownerPressRefusal(key('mcp', ['admin']), method, shut)).not.toBeNull()
  expect(ownerPressRefusal(window, method, shut)).toBeNull()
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

describe("the box's operator door", () => {
  const now = 1_800_000_000_000
  const file = (uid: number, mode: number, mtimeMs = now - 60_000, ctimeMs = mtimeMs) => () => ({ uid, mode, mtimeMs, ctimeMs, isFile: () => true })

  it('opens only on a headless host for a file root made that no one else may write', () => {
    expect(operatorOpen(true, now, '/x', file(0, 0o100644))).toBe(true)
    expect(operatorOpen(false, now, '/x', file(0, 0o100644))).toBe(false)
    expect(operatorOpen(true, now, '/x', file(1000, 0o100644))).toBe(false)
    expect(operatorOpen(true, now, '/x', file(0, 0o100666))).toBe(false)
    expect(operatorOpen(true, now, '/nowhere/temp-code.operator')).toBe(false)
  })

  it('closes itself fifteen minutes after the file was made, and a date set ahead does not keep it open', () => {
    expect(operatorState(true, now, '/x', file(0, 0o100644, now - OPERATOR_LIFE_MS + 1000))).toEqual({ state: 'open', until: now + 1000 })
    expect(operatorState(true, now, '/x', file(0, 0o100644, now - OPERATOR_LIFE_MS)).state).toBe('expired')
    expect(operatorState(true, now, '/x', file(0, 0o100644, now - 3 * 3_600_000)).state).toBe('expired')
    // `touch -d` moves the modified time ahead; the kernel's changed time stays the old file's.
    expect(operatorState(true, now, '/x', file(0, 0o100644, now + 3_600_000, now - 2 * OPERATOR_LIFE_MS)).state).toBe('expired')
    expect(operatorState(true, now, '/x', file(0, 0o100644, now + 3_600_000, now - 1000)).state).toBe('expired')
  })

  it('refuses in words that say the door closed itself, and says so in the doctor read and the log', () => {
    expect(localRefusal(bare(), ask('away.set'), { ...shut, doorClosed: true })).toBe(doorClosedWords('away.set'))
    expect(doorClosedWords('away.set')).toContain('older than 15 minutes')
    expect(doctorDoor({ state: 'open', until: now })).toEqual({ state: 'open', file: '/etc/temp-code.operator', until: new Date(now).toISOString() })
    expect(doctorDoor({ state: 'shut' })).toEqual({ state: 'shut', file: '/etc/temp-code.operator' })
    const lines: string[] = []
    let door: ReturnType<typeof operatorState> = { state: 'shut' }
    const read = watchDoor(() => door, (line) => lines.push(line))
    read()
    door = { state: 'open', until: now }
    read()
    read()
    door = { state: 'expired', since: now }
    read()
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('the door is open until')
    expect(lines[1]).toContain('closed after 15 minutes')
  })
})
