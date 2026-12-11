import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateDeviceKeys, signBytes } from '@shared/devices/keys'
import { capabilityRefusal, type Capability } from '@shared/capabilities'
import { PeerCalls, PeerOfflineError } from '../remote/peerCalls'
import { PeerIdentities } from '../remote/peerIdentity'
import { WorkSettingsStore } from '../work/settings'
import { ownerDesktops } from '../work/scope'
import { reachableHosts } from '../work/office/files/tools'
import { deviceBindingsHook, liveBinding, mayRoute, proofBytes } from './binding'
import { makeBox } from './boxTestkit'

afterEach(() => {
  deviceBindingsHook.current = null
})

describe('a device socket proves itself', () => {
  it('is refused everything but devices.challenge and peer.register until its proof verifies', async () => {
    const box = await makeBox()
    const pc = await box.computer()
    const p = box.principalOf(pc)
    for (const method of ['accounts.pull', 'devices.mail', 'devices.ack', 'peer.reply', 'relay.frames']) expect(box.bindings.socketRefusal(p, 1, method)).toMatch(/needs this socket's proof/)
    expect(box.bindings.socketRefusal(p, 1, 'devices.challenge')).toBeNull()
    expect(box.bindings.socketRefusal(p, 1, 'peer.register')).toBeNull()
    expect(box.prove(pc, 1)).toBeNull()
    expect(box.bindings.provedEnv(1)).toBe('env_pc')
    expect(box.bindings.socketRefusal(p, 1, 'accounts.pull')).toBeNull()
    // The proof is the connection's own: another socket of the same key is still unproved.
    expect(box.bindings.socketRefusal(p, 2, 'accounts.pull')).not.toBeNull()
    box.bindings.dropConnection(1)
    expect(box.bindings.provedEnv(1)).toBeNull()
  })

  it("a window's socket opened with a ticket the proved socket minted starts proved; a bearer's own ticket does not", async () => {
    const box = await makeBox()
    const pc = await box.computer()
    const p = box.principalOf(pc)
    expect(box.prove(pc, 1)).toBeNull()
    const window = box.auth.consumeTicket(box.auth.mintTicket(p, box.bindings.provedEnv(1)!).ticket)!
    expect(window.provedEnv).toBe('env_pc')
    expect(box.bindings.adoptProof(2, window)).toBe(true)
    expect(box.bindings.socketRefusal(window, 2, 'session.create')).toBeNull()
    // A stolen bearer mints at /api/ticket: no proof rides it.
    const stolen = box.auth.consumeTicket(box.auth.mintTicket(p).ticket)!
    expect(box.bindings.adoptProof(3, stolen)).toBe(false)
    expect(box.bindings.socketRefusal(stolen, 3, 'session.create')).toMatch(/needs this socket's proof/)
    // A proved ticket outlives no Remove: the binding must still be live.
    const later = box.auth.mintTicket(p, 'env_pc').ticket
    box.farewell.remove('env_pc')
    expect(box.auth.consumeTicket(later)).toBeNull()
    expect(box.bindings.adoptProof(4, { ...window })).toBe(false)
  })

  it('refuses a proof by another key, one with no challenge, one spent already, and one for another env id', async () => {
    const box = await makeBox()
    const pc = await box.computer()
    const p = box.principalOf(pc)
    const { nonce } = box.bindings.challenge(1, p)
    const forged = signBytes(generateDeviceKeys().signPrivate, proofBytes(nonce, 'env_pc', pc.keyId))
    expect(box.bindings.registerRefusal(1, p, { from: 'env_pc', proof: forged })).toMatch(/does not verify/)
    // The nonce went with that try.
    const good = signBytes(pc.keys.signPrivate, proofBytes(nonce, 'env_pc', pc.keyId))
    expect(box.bindings.registerRefusal(1, p, { from: 'env_pc', proof: good })).toMatch(/devices.challenge on this socket first/)
    expect(box.bindings.registerRefusal(3, p, { from: 'env_pc', proof: good })).toMatch(/devices.challenge on this socket first/)
    box.bindings.challenge(1, p)
    expect(box.bindings.registerRefusal(1, p, { from: 'env_other' })).toMatch(/binds env_pc, not env_other/)
    expect(() => box.bindings.challenge(1, { ...p, caps: ['admin'] })).toThrow(/given computer's/)
  })

  it('a second key claiming a bound env id is refused, whatever it holds; an unbound env id registers as before', async () => {
    const box = await makeBox()
    const pc = await box.computer()
    const admin = { kind: 'remote' as const, keyId: box.giverKey.id, name: 'Mac', audience: 'client' as const, caps: ['admin' as const] }
    expect(box.bindings.registerRefusal(1, admin, { from: 'env_pc' })).toMatch(/another key may not register/)
    expect(box.bindings.registerRefusal(1, admin, { from: 'env_mac' })).toBeNull()
    const two = await box.computer('env_two')
    const p2 = box.principalOf(two)
    const { nonce } = box.bindings.challenge(1, p2)
    expect(box.bindings.registerRefusal(1, p2, { from: 'env_pc', proof: signBytes(two.keys.signPrivate, proofBytes(nonce, 'env_pc', two.keyId)) })).toMatch(/bound to another key/)
    void pc
  })

  it("a pending claim shuts no host out of its own id: it registers and routes as before", async () => {
    const box = await makeBox()
    const made = await box.auth.createKey({ name: 'x', audience: 'client', caps: ['pending'], createdBy: 'test' })
    const keys = generateDeviceKeys()
    expect(box.bindings.bindPending({ envId: 'env_mac', keyId: made.key.id, identity: { signPublic: keys.signPublic, sealPublic: keys.sealPublic }, generation: 1, name: 'x' }).ok).toBe(true)
    const admin = { kind: 'remote' as const, keyId: box.giverKey.id, name: 'Mac', audience: 'client' as const, caps: ['admin' as const] }
    expect(box.bindings.registerRefusal(1, admin, { from: 'env_mac' })).toBeNull()
    expect(box.bindings.mayRoute('env_mac')).toBe(true)
  })

  it('a device speaks only for the env id its socket proved (headroom, pulls); another key speaks for the host it names', async () => {
    const box = await makeBox()
    const pc = await box.computer()
    const p = box.principalOf(pc)
    expect(box.bindings.speakerFor(1, p, 'env_mac')).toBeNull()
    expect(box.prove(pc, 1)).toBeNull()
    expect(box.bindings.speakerFor(1, p, 'env_mac')).toBe('env_pc')
    const admin = { kind: 'remote' as const, keyId: box.giverKey.id, name: 'Mac', audience: 'client' as const, caps: ['admin' as const] }
    expect(box.bindings.speakerFor(2, admin, 'env_mac')).toBe('env_mac')
  })

  it('a stopped computer still proves; a removing one does not', async () => {
    const box = await makeBox()
    const pc = await box.computer()
    box.mailbox.post(box.letter(pc, 1, 'stop'))
    expect(box.prove(pc, 1)).toBeNull()
    box.farewell.remove('env_pc')
    expect(box.prove(pc, 2)).toMatch(/is removing/)
    // and a key in farewell is refused everything on a socket
    expect(box.bindings.socketRefusal(box.principalOf(pc), 1, 'peer.register')).toMatch(/farewell/)
  })
})

describe('liveBinding and every route', () => {
  it('is false once the computer is removed, and each route drops it', async () => {
    const box = await makeBox()
    const pc = await box.computer()
    deviceBindingsHook.current = box.bindings
    expect(liveBinding('env_pc')).toBe(true)
    expect(mayRoute('env_pc')).toBe(true)
    expect(liveBinding('env_mac')).toBe(false)
    expect(mayRoute('env_mac')).toBe(true)

    // Work's settings, ownerDesktops, Files reach and the bridge, with the computer live.
    const rows = new Map<string, string>()
    const store = {
      getSetting: () => null,
      setSetting: () => {},
      getWorkspaceWorkSettings: (id: string) => rows.get(id) ?? null,
      setWorkspaceWorkSettings: (id: string, json: string) => (rows.set(id, json), true)
    }
    const settings = new WorkSettingsStore(store, mayRoute)
    settings.setWorkspace('w1', { mayUseDesktop: ['env_mac', 'env_pc'] })
    const ctx = { host: 'env_box', scope: { workspaceId: 'w1' }, settings: { workspace: (id: string) => settings.workspace(id) } } as unknown as Parameters<typeof reachableHosts>[0]
    const calls = new PeerCalls('env_box', () => {})
    calls.setRoutable(mayRoute)
    calls.register({ connection: 7, keyId: pc.keyId, send: () => {} }, { from: 'env_pc', offers: ['mac-bridge'] })
    expect(settings.workspace('w1').mayUseDesktop).toEqual(['env_mac', 'env_pc'])
    expect(ownerDesktops({ id: 'env_box', platform: 'linux' }, [{ id: 'env_pc', platform: 'win32' }], [{ id: 'env_mac' }], mayRoute)).toEqual(['env_pc', 'env_mac'])
    expect(reachableHosts(ctx)).toEqual(['env_box', 'env_mac', 'env_pc'])
    expect(calls.registeredIds('mac-bridge')).toEqual(['env_pc'])

    const { removalId } = box.farewell.remove('env_pc')
    expect(liveBinding('env_pc')).toBe(false)
    expect(settings.workspace('w1').mayUseDesktop).toEqual(['env_mac'])
    expect(ownerDesktops({ id: 'env_box', platform: 'linux' }, [{ id: 'env_pc', platform: 'win32' }], [{ id: 'env_mac' }], mayRoute)).toEqual(['env_mac'])
    expect(reachableHosts(ctx)).toEqual(['env_box', 'env_mac'])
    expect(calls.registeredIds('mac-bridge')).toEqual([])
    expect(calls.online('env_pc')).toBe(false)
    await expect(calls.call('env_pc', 'mac.run', {} as never, 1000)).rejects.toBeInstanceOf(PeerOfflineError)

    box.farewell.handle(box.principalOf(pc), { op: 'receipt', removalId, signature: box.receipt(pc, removalId) })
    expect(box.bindings.get('env_pc')!.state).toBe('retired')
    expect(liveBinding('env_pc')).toBe(false)
    expect(mayRoute('env_pc')).toBe(false)
    expect(settings.workspace('w1').mayUseDesktop).toEqual(['env_mac'])
  })
})

describe('a removed computer set up again', () => {
  it("a retire tells the box once, so the machine's stamp goes with the binding and the next machine under the id is not refused", async () => {
    const box = await makeBox()
    const pc = await box.computer('env_pc')
    const settings = new Map<string, string>()
    const identities = new PeerIdentities({
      getSetting: (k) => settings.get(k) ?? null,
      setSetting: (k, v) => void settings.set(k, v),
      settingsWithPrefix: (prefix) => new Map([...settings].filter(([k]) => k.startsWith(prefix)))
    })
    identities.setEnforcing(true)
    identities.seen('env_pc', { hardware: 'a'.repeat(64), name: 'PC', model: 'B650', bundle: '1.0.510' }, box.clock.now)
    const other = { hardware: 'b'.repeat(64) }
    expect(identities.refusal('env_pc', other)).toContain('identity-held')

    const { removalId } = box.farewell.remove('env_pc')
    // Marked for removal is not retired yet: the stamp stays while the old machine may still answer.
    expect(box.retired).toEqual([])
    box.farewell.handle(box.principalOf(pc), { op: 'receipt', removalId, signature: box.receipt(pc, removalId) })
    expect(box.retired).toEqual(['env_pc'])
    for (const envId of box.retired) identities.clear(envId)
    expect(identities.refusal('env_pc', other)).toBeNull()
    // Retired already: a second retire changes no row and says nothing.
    box.bindings.retire('env_pc')
    box.bindings.retire('env_nobody')
    expect(box.retired).toEqual(['env_pc'])
  })

  it('comes back only under a new identity at a higher generation, never on its env id alone', async () => {
    const box = await makeBox()
    const pc = await box.computer('env_pc')
    const { removalId } = box.farewell.remove('env_pc')
    box.farewell.handle(box.principalOf(pc), { op: 'receipt', removalId, signature: box.receipt(pc, removalId) })
    expect(box.bindings.get('env_pc')!.state).toBe('retired')
    expect(box.bindings.nextGeneration('env_pc')).toBe(2)
    const fresh = generateDeviceKeys()
    const identity = { signPublic: fresh.signPublic, sealPublic: fresh.sealPublic }
    const old = { signPublic: pc.keys.signPublic, sealPublic: pc.keys.sealPublic }
    // The old identity, or the same generation, is refused.
    expect(box.bindings.bind({ envId: 'env_pc', keyId: 'K2', identity: old, generation: 2, name: 'PC' })).toMatchObject({ ok: false })
    expect(box.bindings.bind({ envId: 'env_pc', keyId: 'K2', identity, generation: 1, name: 'PC' })).toMatchObject({ ok: false })
    expect(box.bindings.bindPending({ envId: 'env_pc', keyId: 'K2', identity: old, generation: 2, name: 'PC' })).toMatchObject({ ok: false })
    // A new identity at generation 2: a pending row, with nothing of the old one's letters.
    const pending = box.bindings.bindPending({ envId: 'env_pc', keyId: 'K2', identity, generation: 2, name: 'PC' })
    expect(pending.ok).toBe(true)
    expect(box.bindings.get('env_pc')).toMatchObject({ state: 'pending', generation: 2, seq: null, keyId: 'K2' })
    expect(box.mailbox.newest('env_pc')).toBeNull()
    // A pending row blocks no route (a claim under another host's id would shut it out); a pending key registers nowhere.
    expect(box.bindings.mayRoute('env_pc')).toBe(true)
    // A second claim on the same env id while one is pending is refused; Allow makes it active.
    expect(box.bindings.bindPending({ envId: 'env_pc', keyId: 'K3', identity, generation: 2, name: 'PC' })).toMatchObject({ ok: false })
    expect(box.bindings.bind({ envId: 'env_pc', keyId: 'K2', identity, generation: 2, name: 'PC' })).toMatchObject({ ok: true, binding: { state: 'active' } })
  })
})

describe("a computer's kind", () => {
  it('starts given, and the giver sets it to managed and back; a missing or retired computer is refused', async () => {
    const box = await makeBox()
    await box.computer()
    expect(box.bindings.get('env_pc')!.computerKind).toBe('given')
    expect(box.bindings.kindOf('env_pc')).toEqual({ kind: 'given', managed: null })
    expect(box.bindings.setKind({ envId: 'env_pc', kind: 'managed', by: 'Purdue', sector: 'purdue' })).toMatchObject({ ok: true, binding: { computerKind: 'managed', managed: { by: 'Purdue', sector: 'purdue' } } })
    expect(box.bindings.kindOf('env_pc')).toEqual({ kind: 'managed', managed: { by: 'Purdue', sector: 'purdue' } })
    expect(box.bindings.setKind({ envId: 'env_pc', kind: 'given' })).toMatchObject({ ok: true, binding: { computerKind: 'given', managed: null } })
    expect(box.bindings.setKind({ envId: 'env_nope', kind: 'given' })).toMatchObject({ ok: false })
    expect(box.bindings.kindOf('env_nope')).toBeNull()
    box.bindings.retire('env_pc')
    expect(box.bindings.setKind({ envId: 'env_pc', kind: 'given' })).toMatchObject({ ok: false })
    expect(box.bindings.kindOf('env_pc')).toBeNull()
  })

  it("only give sets a kind: the giver's key may, a computer's own key and another full key may not", async () => {
    const box = await makeBox()
    const pc = await box.computer()
    const req = { method: 'devices.kind' as const, params: { envId: 'env_pc', kind: 'managed', by: 'Purdue', sector: 'purdue' } }
    expect(capabilityRefusal(box.givers.withGive({ kind: 'remote', keyId: box.giverKey.id, name: 'Mac', audience: 'client', caps: ['admin'] }), req)).toBeNull()
    expect(capabilityRefusal(box.principalOf(pc).caps, req)).toMatch(/needs give/)
    expect(capabilityRefusal(['device', 'admin', 'read'], req)).toMatch(/needs give/)
    expect(capabilityRefusal(['admin', 'read'], req)).toMatch(/needs give/)
  })
})

describe('one of his own computers', () => {
  it('holds `own` on its key while its live binding is of kind own; given, Remove and a retired binding end it', async () => {
    const box = await makeBox()
    box.auth.setOwnKey((keyId) => box.bindings.ownKey(keyId))
    const pc = await box.computer()
    const caps = async () => (await box.auth.verifyToken(pc.token))!.caps
    expect(await caps()).not.toContain('own')
    expect(box.bindings.setKind({ envId: 'env_pc', kind: 'own' })).toMatchObject({ ok: true, binding: { computerKind: 'own', managed: null } })
    expect(box.bindings.ownKey(pc.keyId)).toBe(true)
    expect(await caps()).toContain('own')
    // The key row never stores it: the box's binding is the one word.
    expect(box.auth.getKey(pc.keyId)!.caps).not.toContain('own')
    const p = (await box.auth.verifyToken(pc.token))!
    expect(capabilityRefusal(p.caps, { method: 'rules.set' })).toBeNull()
    expect(capabilityRefusal(p.caps, { method: 'remote.keys.create' })).toMatch(/not for one of his own computers/)
    // A window's ticket carries it as the bearer does.
    expect(box.auth.consumeTicket(box.auth.mintTicket(p, 'env_pc').ticket)!.caps).toContain('own')
    box.bindings.setKind({ envId: 'env_pc', kind: 'given' })
    expect(await caps()).not.toContain('own')
    box.bindings.setKind({ envId: 'env_pc', kind: 'own' })
    // Remove: the binding is no longer live, and the key holds nothing more than a given computer's.
    box.farewell.remove('env_pc')
    expect(box.bindings.ownKey(pc.keyId)).toBe(false)
    box.bindings.retire('env_pc')
    expect(box.bindings.ownKey(pc.keyId)).toBe(false)
  })

  it("an admin key is never `own`, whatever a binding names; the key's sockets hear the change", async () => {
    const box = await makeBox()
    box.auth.setOwnKey(() => true)
    const heard: string[] = []
    box.auth.onCapsChanged((keyId) => heard.push(keyId))
    const giver = (await box.auth.verifyToken((await box.auth.createKey({ name: 'Mac 2', audience: 'client', caps: ['admin'], createdBy: 'test' })).token))!
    expect(giver.caps).not.toContain('own')
    // Nor an mcp key, a pending claim's key or a phone's plain key, whatever the hook answers: only a client device key.
    for (const made of [{ audience: 'mcp' as const, caps: ['operate'] as const }, { audience: 'client' as const, caps: ['pending'] as const }, { audience: 'client' as const, caps: ['operate', 'approve'] as const }]) {
      const key = await box.auth.createKey({ name: 'k', audience: made.audience, caps: [...made.caps], createdBy: 'test' })
      expect((await box.auth.verifyToken(key.token))?.caps ?? [], made.audience + made.caps.join()).not.toContain('own')
    }
    box.auth.capsChanged('K1')
    expect(heard).toEqual(['K1'])
  })
})

describe("a lane the box relays to another host", () => {
  it("one of his own computers' lane carries the box's proof; a given computer's proves nothing here", async () => {
    const box = await makeBox()
    const lane = { kind: 'remote' as const, keyId: 'k_far', name: 'Mac mini via box', audience: 'client' as const, caps: ['approve', 'device', 'operate', 'read'] as Capability[], via: 'env_box' }
    expect(box.bindings.socketRefusal({ ...lane, ownLane: true, provedEnv: 'env_mini' }, 9, 'session.list')).toBeNull()
    expect(box.bindings.socketRefusal(lane, 9, 'session.list')).toMatch(/needs this socket's proof/)
    expect(box.bindings.socketRefusal({ ...lane, ownLane: true }, 9, 'session.list')).toMatch(/needs this socket's proof/)
    expect(box.bindings.socketRefusal({ ...lane, caps: [...lane.caps, 'own'], provedEnv: 'env_mini' }, 9, 'session.list')).toMatch(/needs this socket's proof/)
    // Not relayed: own or not, a device socket proves itself.
    expect(box.bindings.socketRefusal({ ...lane, via: undefined, ownLane: true, caps: [...lane.caps, 'own'], provedEnv: 'env_mini' }, 9, 'session.list')).toMatch(/needs this socket's proof/)
  })
})

describe('the box reads its bindings once, not on every frame', () => {
  const reads = (db: { prepare: (sql: string) => unknown }) => {
    const spy = vi.spyOn(db, 'prepare')
    return () => spy.mock.calls.filter(([sql]) => /SELECT .* FROM device_bindings/.test(String(sql))).length
  }

  it('answers kindOf, byKey and live from memory until a write here, then reads the table again', async () => {
    const box = await makeBox()
    const pc = await box.computer()
    const count = reads(box.db)
    for (let i = 0; i < 100; i++) {
      expect(box.bindings.kindOf('env_pc')).toEqual({ kind: 'given', managed: null })
      expect(box.bindings.byKey(pc.keyId)?.envId).toBe('env_pc')
      expect(box.bindings.mayRoute('env_pc')).toBe(true)
    }
    const once = count()
    expect(once).toBeLessThanOrEqual(1)
    box.bindings.setKind({ envId: 'env_pc', kind: 'managed', by: 'Purdue', sector: 'purdue' })
    expect(box.bindings.kindOf('env_pc')).toEqual({ kind: 'managed', managed: { by: 'Purdue', sector: 'purdue' } })
    expect(count()).toBe(once + 1)
    box.bindings.markRemoving('env_pc', 'rm1')
    expect(box.bindings.live('env_pc')).toBe(false)
    expect(count()).toBe(once + 2)
  })

  it('keeps nothing it read inside a transaction that rolled back', async () => {
    const box = await makeBox()
    await box.computer()
    box.db.exec('BEGIN')
    box.bindings.setKind({ envId: 'env_pc', kind: 'own' })
    expect(box.bindings.kindOf('env_pc')?.kind).toBe('own')
    box.db.exec('ROLLBACK')
    expect(box.bindings.kindOf('env_pc')?.kind).toBe('given')
  })
})
