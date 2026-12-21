import { afterEach, describe, expect, it } from 'vitest'
import { METHOD_CAPABILITY, capabilityRefusal, requiredCapability } from '@shared/capabilities'
import { CROSS_HOST_PEER_METHODS } from '@shared/contract-crosshost'
import { deviceBindingsHook } from './binding'
import { RELAY_METHODS, type HostPresence } from '@shared/contract-relay'
import {
  MANAGED_FOLLOWER_READS,
  MANAGED_LANE_READS,
  MANAGED_PURGED_KEY,
  managedLaneRefusal,
  MANAGED_GRANTS,
  MANAGED_SELF_KEY,
  ManagedHere,
  managedBound,
  managedCallRefusal,
  managedRequestRule,
  purgeManagedCopies
} from './managedFence'

const PURDUE = { by: 'Purdue', sector: 'purdue' }
const ME = 'env_pc'

const work = (kind: string, extra: Record<string, unknown> = {}) => ({ caller: {}, args: { firstMessage: '', cwd: '/', work: { kind, ...extra } } })

describe('managedCallRefusal: what reaches a managed computer from afar', () => {
  it('refuses a thread started there, a spawn, a Work thread started there and a workspace-link ask', () => {
    expect(managedCallRefusal('thread.start', { caller: {}, args: { firstMessage: 'hi', cwd: '/' } }, PURDUE)).toMatch(/managed by Purdue, and no thread starts there/)
    expect(managedCallRefusal('thread.start', work('start', { message: 'go' }), PURDUE)).toMatch(/no thread starts there/)
    expect(managedCallRefusal('thread.start', work('link', { op: 'rows' }), PURDUE)).toMatch(/no thread starts there/)
    expect(managedCallRefusal('thread.start', { caller: {}, args: { firstMessage: '', cwd: '/', link: { kind: 'code' } } }, PURDUE)).toMatch(/no thread starts there/)
    expect(managedCallRefusal('thread.spawn', { caller: {}, args: {} }, PURDUE)).toMatch(/thread.spawn does not reach it from afar/)
  })
  it("lets Work's asks that start nothing through: its desktop is still served", () => {
    expect(managedCallRefusal('thread.start', work('probe'), PURDUE)).toBeNull()
    expect(managedCallRefusal('thread.start', work('call', { module: 'office', verb: 'filesList', args: {} }), PURDUE)).toBeNull()
  })
  it("refuses the Mac bridge's commands, files and jobs, a publish, an add-on sign-in and the simulators", () => {
    for (const m of ['mac.run', 'mac.readFile', 'mac.listDir', 'mac.fetchFile', 'mac.writeFile', 'mac.jobStart', 'mac.jobWrite', 'publish.start', 'addons.signIn', 'host.simulator.shutdown'])
      expect(managedCallRefusal(m, { thread: { id: 't', title: 't', scope: 'work' }, args: {} }, PURDUE), m).toMatch(/does not reach it from afar/)
  })
  it("takes a Work thread's computer-use call and refuses a code thread's", () => {
    expect(managedCallRefusal('mac.computer', { thread: { id: 't', title: 't' }, args: { hold: { work: true } } }, PURDUE)).toBeNull()
    expect(managedCallRefusal('mac.computer', { thread: { id: 't', title: 't', scope: 'work' }, args: {} }, PURDUE)).toBeNull()
    expect(managedCallRefusal('mac.computer', { thread: { id: 't', title: 't' }, args: {} }, PURDUE)).toMatch(/does not reach it from afar/)
    expect(managedCallRefusal('mac.computerEnd', { thread: { id: 't', title: 't' }, args: {} }, PURDUE)).toBeNull()
  })
  it('leaves the reads and stops of a thread there, a pause and the relay alone; nothing drives one or takes one over', () => {
    const open = ['thread.list', 'thread.events', 'thread.check', 'thread.wait', 'thread.interrupt', 'thread.pause', 'thread.archive']
    for (const m of CROSS_HOST_PEER_METHODS) {
      if (m === 'thread.start') continue
      if (open.includes(m)) expect(managedCallRefusal(m, {}, PURDUE), m).toBeNull()
      else expect(managedCallRefusal(m, {}, PURDUE), m).toMatch(/does not reach it from afar/)
    }
    // thread.read reads any thread there whoever started it; relay.facade is the box's /mcp calling the host straight
    for (const m of ['thread.adopt', 'thread.send', 'thread.resume', 'thread.answer', 'thread.read', 'relay.facade']) expect(managedCallRefusal(m, {}, PURDUE), m).not.toBeNull()
    for (const m of ['mac.cancel', 'mac.held', 'relay.open', 'relay.frame', 'relay.close', 'host.devices', 'video.publish']) expect(managedCallRefusal(m, {}, PURDUE), m).toBeNull()
  })
})

describe('managedLaneRefusal: a remote caller on a managed computer (a relayed lane)', () => {
  it('takes the reads of its threads and its name; refuses a thread, a message, a setting and every other read', () => {
    for (const m of MANAGED_LANE_READS) expect(managedLaneRefusal(m, PURDUE), m).toBeNull()
    expect(managedLaneRefusal('away.history', PURDUE)).toBeNull()
    expect(managedLaneRefusal('away.set', PURDUE)).not.toBeNull()
    expect(managedLaneRefusal('host.name.set', PURDUE)).toBeNull()
    // project.create crosses the relay for a thread's own worktree (contract-relay.ts): never onto a managed computer.
    for (const m of ['session.create', 'session.send', 'workspace.create', 'project.create', 'plans.set', 'hosts.set'])
      expect(managedLaneRefusal(m, PURDUE), m).toMatch(/managed by Purdue, and .* does not reach it from afar/)
    for (const m of ['fs.read', 'fs.list', 'file.read', 'project.files', 'project.diff', 'project.show', 'project.blame', 'project.compare', 'github.prDiff', 'media.read', 'attachment.read', 'search.project', 'work.office.filesRead', 'work.files.read', 'work.files.export', 'work.history.compare', 'rules.get', 'accounts.list', 'a.method.added.later'])
      expect(managedLaneRefusal(m, PURDUE), m).not.toBeNull()
  })
  it('takes no Open on… or Copy to… from afar (N6): nothing is copied onto it or opened on its screen', () => {
    for (const m of ['copy.piece', 'ui.open', 'copy.held', 'copy.decide', 'copy.read']) expect(managedLaneRefusal(m, PURDUE), m).toMatch(/does not reach it from afar/)
  })
  it('allows only reads the relay carries and a read key may make: no order slips in as a read', () => {
    for (const m of MANAGED_LANE_READS) {
      expect(Object.hasOwn(RELAY_METHODS, m), m).toBe(true)
      expect(requiredCapability({ method: m } as never), m).toBe('read')
    }
  })
})

const grantDeps = {
  sectorOfWorkspace: (id: string) => ({ ws_purdue: 'purdue', ws_cosmic: 'cosmic' })[id] ?? null,
  workspaceOfRoutine: (id: string) => ({ r_purdue: 'ws_purdue', r_cosmic: 'ws_cosmic' })[id] ?? null,
  hasSector: (s: string) => s === 'purdue' || s === 'cosmic'
}
const rule = (method: string, params: unknown, peerSocket = false, managed = PURDUE) => managedRequestRule({ method, params }, { managed, peerSocket }, grantDeps)

describe('managedRequestRule: a managed computer on the box', () => {
  it("refuses the follower reads on its peer socket, and leaves its window's reads alone", () => {
    for (const m of MANAGED_FOLLOWER_READS) {
      expect(rule(m, {}, true), m).toEqual({ refused: expect.stringMatching(/not copied to a computer managed by Purdue/) })
      expect(rule(m, {}, false), m).toBeNull()
    }
  })
  it('grants back each Work row for a workspace of its sector, and refuses one of another', () => {
    expect(rule('work.office.filesCopySet', { workspaceId: 'ws_purdue', on: true })).toEqual({ grant: true })
    expect(rule('work.office.filesCopySet', { workspaceId: 'ws_cosmic', on: true })).toEqual({ refused: expect.stringMatching(/for purdue job only/) })
    expect(rule('work.office.filesCopySet', { workspaceId: 'ws_unknown', on: true })).toHaveProperty('refused')
    expect(rule('work.routines.save', { workspaceId: 'ws_purdue', name: 'r', prompt: 'p' })).toEqual({ grant: true })
    expect(rule('work.routines.save', { workspaceId: 'ws_cosmic', name: 'r', prompt: 'p' })).toHaveProperty('refused')
    // A save naming another job's routine would move it into Purdue's workspace.
    expect(rule('work.routines.save', { id: 'r_cosmic', workspaceId: 'ws_purdue', name: 'r', prompt: 'p' })).toHaveProperty('refused')
    expect(rule('work.routines.save', { id: 'r_none', workspaceId: 'ws_purdue', name: 'r', prompt: 'p' })).toHaveProperty('refused')
    expect(rule('work.routines.save', { id: 'r_purdue', workspaceId: 'ws_purdue', name: 'r', prompt: 'p' })).toEqual({ grant: true })
    expect(rule('work.routines.remove', { id: 'r_purdue' })).toEqual({ grant: true })
    expect(rule('work.routines.remove', { id: 'r_cosmic' })).toHaveProperty('refused')
    expect(rule('work.routines.remove', { id: 'r_none' })).toHaveProperty('refused')
  })
  it("grants the VM's file sync only to the VM's own job, while the box holds its workspace", () => {
    expect(rule('work.office.vmSync', { libraries: [] })).toEqual({ grant: true })
    // cosmic has a Work workspace on the box here, yet the VM is not its job's
    expect(rule('work.office.vmSync', {}, false, { by: 'Cosmic', sector: 'cosmic' })).toHaveProperty('refused')
    expect(rule('work.office.vmSync', {}, false, { by: 'Purdue', sector: '' })).toHaveProperty('refused')
    expect(managedRequestRule({ method: 'work.office.vmSync' }, { managed: PURDUE, peerSocket: false }, { ...grantDeps, hasSector: () => false })).toHaveProperty('refused')
  })
  it("grants nothing that reaches every job on the box: the Files roots, their copy switch, the browser's picture, Work's switch", () => {
    for (const m of ['work.office.filesSetRoots', 'work.office.filesCopyOut', 'work.browser.video', 'work.set', 'work.mail.setWaiting']) expect(rule(m, {}), m).toBeNull()
  })
  it("has no word on anything else: the key decides, so work.set stays refused to a device key", () => {
    expect(rule('work.set', { enabled: false })).toBeNull()
    expect(rule('session.create', {})).toBeNull()
    expect(capabilityRefusal(['approve', 'device', 'operate', 'read'], { method: 'work.set', params: { enabled: false } } as never)).toMatch(/needs admin/)
  })
  it('grants back only rows a device key lacks: each is admin-tier, none local or give, none a credential', () => {
    for (const m of Object.keys(MANAGED_GRANTS)) {
      expect((METHOD_CAPABILITY as Record<string, string>)[m], m).toBe('admin')
      expect(capabilityRefusal(['approve', 'device', 'operate', 'read'], { method: m } as never), m).toMatch(/needs admin/)
    }
  })
})

describe('managedBound: the box reads the binding', () => {
  afterEach(() => {
    deviceBindingsHook.current = null
  })
  it('names who manages a computer the binding marks managed, and nothing else', () => {
    deviceBindingsHook.current = {
      kindOf: (envId: string) => (envId === 'env_m' ? { kind: 'managed', managed: PURDUE } : envId === 'env_g' ? { kind: 'given', managed: null } : null)
    } as never
    expect(managedBound('env_m')).toEqual(PURDUE)
    expect(managedBound('env_g')).toBeNull()
    expect(managedBound('env_x')).toBeNull()
    expect(managedBound(null)).toBeNull()
  })
})

function here(stored: Map<string, string> = new Map()) {
  let purged = 0
  const store = { getSetting: (k: string) => stored.get(k) ?? null, setSetting: (k: string, v: string | null) => void (v === null ? stored.delete(k) : stored.set(k, v)) }
  const managed = new ManagedHere({ environmentId: ME, store, purge: () => void purged++, log: () => {} })
  return { managed, stored, purged: () => purged }
}
const host = (envId: string, kind?: HostPresence['kind'], managed?: HostPresence['managed']): HostPresence => ({ environmentId: envId, name: envId, ...(kind ? { kind } : {}), ...(managed ? { managed } : {}) }) as HostPresence

describe('ManagedHere: the computer learns its kind from the box', () => {
  it('becomes managed from the hello, keeps it across a restart, and purges once', () => {
    const a = here()
    expect(a.managed.current()).toBeNull()
    a.managed.heard([host('env_other', 'managed', PURDUE), host(ME, 'given')])
    expect(a.managed.current()).toBeNull()
    a.managed.heard([host(ME, 'managed', PURDUE)])
    expect(a.managed.current()).toEqual(PURDUE)
    a.managed.heard([host(ME, 'managed', PURDUE)])
    expect(a.purged()).toBe(1)
    expect(JSON.parse(a.stored.get(MANAGED_SELF_KEY)!)).toEqual(PURDUE)
    const b = here(a.stored)
    expect(b.managed.current()).toEqual(PURDUE)
    expect(b.purged()).toBe(0)
  })
  it('hears a presence push; a list without this computer, or with no kind, says nothing', () => {
    const a = here()
    a.managed.onPeerPush({ push: 'presence', hosts: [host(ME, 'managed', PURDUE)] })
    expect(a.managed.current()).toEqual(PURDUE)
    a.managed.heard([host('env_other')])
    a.managed.heard([host(ME)])
    a.managed.heard(undefined)
    expect(a.managed.current()).toEqual(PURDUE)
    a.managed.heard([host(ME, 'given')])
    expect(a.managed.current()).toBeNull()
    expect(a.stored.has(MANAGED_SELF_KEY)).toBe(false)
  })
  it('refuses what its fence refuses only once managed', () => {
    const a = here()
    expect(a.managed.callRefusal('mac.run', {})).toBeNull()
    expect(a.managed.laneRefusal('session.create')).toBeNull()
    a.managed.heard([host(ME, 'managed', PURDUE)])
    expect(a.managed.callRefusal('mac.run', {})).toMatch(/does not reach it from afar/)
    expect(a.managed.callRefusal('thread.start', work('probe'))).toBeNull()
    expect(a.managed.laneRefusal('session.create')).toMatch(/does not reach it from afar/)
  })
})

describe('the purge, owed until it runs whole', () => {
  it('runs again at the next word after one that threw, and not after one that finished', () => {
    const stored = new Map<string, string>()
    let tries = 0
    const store = { getSetting: (k: string) => stored.get(k) ?? null, setSetting: (k: string, v: string | null) => void (v === null ? stored.delete(k) : stored.set(k, v)) }
    const m = new ManagedHere({ environmentId: ME, store, purge: () => { if (++tries === 1) throw new Error('disk busy') }, log: () => {} })
    m.heard([host(ME, 'managed', PURDUE)])
    expect(tries).toBe(1)
    expect(stored.has(MANAGED_PURGED_KEY)).toBe(false)
    m.heard([host(ME, 'managed', PURDUE)])
    expect(tries).toBe(2)
    expect(stored.get(MANAGED_PURGED_KEY)).toBe('1')
    m.heard([host(ME, 'managed', PURDUE)])
    expect(tries).toBe(2)
    // no longer managed, then managed again: owed once more
    m.heard([host(ME, 'given')])
    m.heard([host(ME, 'managed', PURDUE)])
    expect(tries).toBe(3)
  })
})

describe('purgeManagedCopies', () => {
  it('removes every skill and add-on row and puts the rules back', () => {
    const skills = new Map([['s1', {}], ['s2', {}]])
    const addons = new Map([['a1', {}]])
    let cleared = false
    const out = purgeManagedCopies({
      skills: { list: () => [...skills.keys()].map((id) => ({ id })), remove: (id) => skills.delete(id) },
      addons: { list: () => [...addons.keys()].map((id) => ({ id })), remove: (id) => addons.delete(id) },
      clearRules: () => void (cleared = true),
      log: () => {}
    })
    expect(out).toEqual({ skills: 2, addons: 1 })
    expect(skills.size + addons.size).toBe(0)
    expect(cleared).toBe(true)
  })
})
