import { describe, expect, it } from 'vitest'
import { REKEY_TTL_MS, rekeyClaimPayload, type DevicesPush, type RekeyOffer, type RekeyRecord } from '@shared/contract-devices'
import { canonicalJson, generateDeviceKeys, signBytes } from '@shared/devices/keys'
import { capabilityRefusal, type Principal } from '@shared/capabilities'
import { HostError } from '../remote/environments'
import { PeerRefusal } from '../remote/peerCalls'
import { probeStore } from '../remote/peers'
import { DEVICE_CAPS, proofBytes } from './binding'
import { makeBox } from './boxTestkit'
import { memoryPinsStore } from './given'
import { GiverRekeys, Rekeys } from './rekey'
import { RekeyHere } from './rekeyHere'

const PC = 'env_purdue'
const BOX = 'env_box'
const ADMIN_SOCKET = 7
const PROBE_SOCKET = 8

/** A box with the giver on file and the Purdue PC registered on an old full key, as it is today. */
async function setup() {
  const box = await makeBox()
  const admin = await box.auth.createKey({ name: 'Purdue laptop', audience: 'client', caps: ['admin', 'approve', 'operate', 'read'], createdBy: 'local' })
  // A key the PC's admin key made, and one it did not.
  const minted = await box.auth.createKey({ name: 'Made at Purdue', audience: 'client', caps: ['read'], createdBy: admin.key.id })
  const other = await box.auth.createKey({ name: 'Phone', audience: 'client', caps: ['read', 'operate'], createdBy: box.giverKey.id })
  const registered = new Map<string, { keyId: string | null; connection: number }>([
    [PC, { keyId: admin.key.id, connection: ADMIN_SOCKET }],
    ['env_mac', { keyId: box.giverKey.id, connection: 3 }],
    [BOX, { keyId: null, connection: 0 }]
  ])
  const toPc: DevicesPush[] = []
  const rekeys = new Rekeys(box.db, {
    auth: box.auth,
    bindings: box.bindings,
    giver: () => box.givers.giver(),
    boxEnvId: BOX,
    registrantOf: (envId) => (registered.has(envId) ? registered.get(envId)!.keyId : undefined),
    connectionOf: (envId) => registered.get(envId)?.connection ?? null,
    toComputer: (envId, push) => {
      if (!registered.has(envId)) return false
      if (envId === PC) toPc.push(push)
      return true
    },
    toGiver: (p) => box.toGiver.push(p),
    now: () => box.clock.now,
    log: () => {}
  })
  box.bindings.setSwaps({ fullKey: (envId, keyId) => rekeys.swapping(envId, keyId), waiting: (envId) => rekeys.waiting(envId) })
  const remote = (keyId: string): Principal => ({ kind: 'remote', keyId, name: keyId, audience: 'client', caps: box.auth.getKey(keyId)!.caps })
  const giver = remote(box.giverKey.id)
  const start = (narrow = false) => rekeys.start(giver, { envId: PC, by: 'Purdue', sector: 'purdue', narrow, giver: { envId: 'env_mac', name: 'MacBook' } })
  const device = generateDeviceKeys()
  const identity = { signPublic: device.signPublic, sealPublic: device.sealPublic }
  const claim = (rekeyId: string, opts: { keys?: typeof device; connection?: number; keyId?: string } = {}) => {
    const keys = opts.keys ?? device
    const id = { signPublic: keys.signPublic, sealPublic: keys.sealPublic }
    const signature = signBytes(keys.signPrivate, Buffer.from(canonicalJson(rekeyClaimPayload({ rekeyId, envId: PC, identity: id }))))
    return rekeys.claim(opts.connection ?? ADMIN_SOCKET, remote(opts.keyId ?? admin.key.id), { rekeyId, envId: PC, identity: id, signature })
  }
  const prove = (rekeyId: string, keyId: string, connection = PROBE_SOCKET, keys = device) => {
    const p = remote(keyId)
    const { nonce } = box.bindings.challenge(connection, p)
    return rekeys.prove(connection, p, { rekeyId, proof: signBytes(keys.signPrivate, proofBytes(nonce, PC, keyId)) })
  }
  const live = (keyId: string): boolean => box.auth.getKey(keyId)?.revokedAt === null
  const swaps = (): RekeyRecord[] => box.toGiver.filter((p): p is Extract<DevicesPush, { push: 'device-rekey' }> => p.push === 'device-rekey').map((p) => p.swap)
  return { box, rekeys, admin, minted, other, registered, toPc, remote, giver, start, claim, prove, device, identity, live, swaps }
}

describe('the swap on the box (devices/rekey.ts)', () => {
  it('runs offer, claim, proof and finish: a managed device key in place, the full key and the keys it made revoked', async () => {
    const t = await setup()
    const { rekeyId, expiresAt } = t.start()
    expect(expiresAt).toBe(t.box.clock.now + REKEY_TTL_MS)
    const offer = t.toPc[0] as RekeyOffer & { push: string }
    expect(offer).toMatchObject({ push: 'device-rekey-offer', rekeyId, box: { envId: BOX }, giver: { signPublic: t.box.giverKeys.signPublic, envId: 'env_mac', name: 'MacBook' } })

    const answer = await t.claim(rekeyId)
    // The same env id, bound to the new key; not the computer's until the swap is done: no kind (it reads as its full
    // key), and the account sync admits it as before, so an undone swap leaves it as it was.
    expect(t.box.bindings.get(PC)).toMatchObject({ envId: PC, keyId: answer.keyId, state: 'active', computerKind: 'given', generation: answer.generation })
    expect(t.box.bindings.kindOf(PC)).toBeNull()
    expect(t.box.mailbox.admittedFor(PC)).toBeUndefined()
    expect(t.box.auth.getKey(answer.keyId)!.caps.sort()).toEqual([...DEVICE_CAPS].sort())
    // Two keys live until the proof: the full key is not touched yet.
    expect(t.live(t.admin.key.id)).toBe(true)

    expect(t.prove(rekeyId, answer.keyId)).toEqual({ ok: true })
    expect(t.live(t.admin.key.id)).toBe(true)
    const done = t.rekeys.finish(PROBE_SOCKET, t.remote(answer.keyId), { rekeyId })
    expect(done.revoked.sort()).toEqual([t.admin.key.id, t.minted.key.id].sort())
    expect(t.live(t.admin.key.id)).toBe(false)
    expect(t.live(t.minted.key.id)).toBe(false)
    expect(t.live(t.other.key.id)).toBe(true)
    expect(t.live(answer.keyId)).toBe(true)
    expect(t.box.bindings.get(PC)).toMatchObject({ computerKind: 'managed', managed: { by: 'Purdue', sector: 'purdue' } })
    expect(t.box.bindings.kindOf(PC)).toEqual({ kind: 'managed', managed: { by: 'Purdue', sector: 'purdue' } })
    // The full key no longer registers as the PC.
    expect(t.box.bindings.registerRefusal(ADMIN_SOCKET, t.remote(t.admin.key.id) as Principal & { kind: 'remote' }, { from: PC })).toMatch(/another key may not register/)
    expect(t.swaps().map((s) => s.phase)).toEqual(['offered', 'claimed', 'done'])
    expect(t.swaps().at(-1)).toMatchObject({ identity: t.identity, generation: answer.generation, managed: { by: 'Purdue', sector: 'purdue' } })
    // A lost answer is asked again: done says the same, and revokes nothing more.
    expect(t.rekeys.finish(PROBE_SOCKET, t.remote(answer.keyId), { rekeyId })).toEqual({ revoked: [] })
    // Done is not undone: the abort finds nothing under way.
    expect(t.rekeys.abort(PC)).toEqual({ ended: false })
    expect(t.live(answer.keyId)).toBe(true)
  })

  it('gives the narrower key, without approve, when he turned the switch on', async () => {
    const t = await setup()
    const { rekeyId } = t.start(true)
    const answer = await t.claim(rekeyId)
    expect(t.box.auth.getKey(answer.keyId)!.caps.sort()).toEqual(['device', 'operate', 'read'])
  })

  it('refuses a start from anyone but the giver: the box itself, another key', async () => {
    const t = await setup()
    const params = { envId: PC, by: 'Purdue', sector: 'purdue', narrow: false, giver: { envId: 'env_mac', name: 'MacBook' } }
    expect(() => t.rekeys.start({ kind: 'local' } as Principal, params)).toThrow(/box's own socket/)
    expect(() => t.rekeys.start(t.remote(t.admin.key.id), params)).toThrow(/only the giver/)
    expect(() => t.rekeys.start(t.remote(t.other.key.id), params)).toThrow(/only the giver/)
    expect(t.toPc).toEqual([])
  })

  it("refuses a target that is the box, the giver, a device key, no full key, not linked, or already being swapped", async () => {
    const t = await setup()
    const refusal = (envId: string) => t.rekeys.preview(envId).refusal
    expect(refusal(BOX)).toMatch(/box's own socket/)
    expect(refusal('env_mac')).toMatch(/giver's own key/)
    expect(refusal('env_gone')).toMatch(/not linked/)
    const pc = await t.box.computer('env_given')
    t.registered.set('env_given', { keyId: pc.keyId, connection: 9 })
    expect(refusal('env_given')).toMatch(/device key already/)
    // A phone's key registers no computer; one that did would hold no full key.
    t.registered.set('env_phone', { keyId: t.other.key.id, connection: 10 })
    expect(refusal('env_phone')).toMatch(/no full key/)
    expect(t.rekeys.preview(PC)).toMatchObject({ refusal: null, keys: [{ id: t.admin.key.id, name: 'Purdue laptop' }, { id: t.minted.key.id, name: 'Made at Purdue' }] })
    t.start()
    expect(refusal(PC)).toMatch(/under way/)
    expect(() => t.start()).toThrow(/under way/)
  })

  it('a failure at each step leaves the full key and no binding', async () => {
    const t = await setup()
    const { rekeyId } = t.start()
    // A claim by another key, on another socket, or signed by a key that is not the identity's: refused.
    await expect(t.claim(rekeyId, { keyId: t.other.key.id })).rejects.toThrow(/only the key being swapped/)
    await expect(t.claim(rekeyId, { connection: 99 })).rejects.toThrow(/registered on/)
    const forged = generateDeviceKeys()
    await expect(
      t.rekeys.claim(ADMIN_SOCKET, t.remote(t.admin.key.id), { rekeyId, envId: PC, identity: t.identity, signature: signBytes(forged.signPrivate, Buffer.from(canonicalJson(rekeyClaimPayload({ rekeyId, envId: PC, identity: t.identity })))) })
    ).rejects.toThrow(/does not verify/)
    expect(t.box.bindings.get(PC)).toBeNull()
    const answer = await t.claim(rekeyId)
    // A proof by the wrong key, or from the full key: refused, nothing revoked.
    expect(() => t.prove(rekeyId, answer.keyId, PROBE_SOCKET, generateDeviceKeys())).toThrow(/does not verify/)
    expect(() => t.rekeys.prove(ADMIN_SOCKET, t.remote(t.admin.key.id), { rekeyId, proof: 'x' })).toThrow(/new key proves/)
    // Finish on a socket that never proved, or from the full key: refused.
    expect(() => t.rekeys.finish(PROBE_SOCKET, t.remote(answer.keyId), { rekeyId })).toThrow(/proved socket/)
    expect(() => t.rekeys.finish(ADMIN_SOCKET, t.remote(t.admin.key.id), { rekeyId })).toThrow(/proved socket/)
    expect(t.live(t.admin.key.id)).toBe(true)
    expect(t.live(t.minted.key.id)).toBe(true)
  })

  it('ends a swap not done in 15 minutes: the new key revoked, its binding dropped whole, the full key registers as before', async () => {
    const t = await setup()
    const { rekeyId } = t.start()
    const answer = await t.claim(rekeyId)
    t.box.clock.now += REKEY_TTL_MS - 1
    expect(t.rekeys.sweep()).toBe(0)
    t.box.clock.now += 1
    expect(t.rekeys.sweep()).toBe(1)
    expect(t.live(answer.keyId)).toBe(false)
    expect(t.live(t.admin.key.id)).toBe(true)
    expect(t.box.bindings.get(PC)).toBeNull()
    // Not retired: the full key may register as the PC again.
    expect(t.box.bindings.registerRefusal(ADMIN_SOCKET, t.remote(t.admin.key.id) as Principal & { kind: 'remote' }, { from: PC })).toBeNull()
    expect(() => t.prove(rekeyId, answer.keyId)).toThrow(/ended/)
    await expect(t.claim(rekeyId)).rejects.toThrow(/ended/)
    expect(t.swaps().at(-1)!.phase).toBe('expired')
  })

  it('ends one on abort, offered or claimed, and the full key stays', async () => {
    const t = await setup()
    t.start()
    expect(t.rekeys.abort(PC)).toEqual({ ended: true })
    expect(t.swaps().at(-1)!.phase).toBe('aborted')
    const { rekeyId } = t.start()
    const answer = await t.claim(rekeyId)
    expect(t.rekeys.abort(PC)).toEqual({ ended: true })
    expect(t.live(answer.keyId)).toBe(false)
    expect(t.live(t.admin.key.id)).toBe(true)
    expect(t.box.bindings.get(PC)).toBeNull()
    expect(t.rekeys.abort(PC)).toEqual({ ended: false })
  })

  it('lets the full key register again while its swap waits, and offers the swap again when it does', async () => {
    const t = await setup()
    const { rekeyId } = t.start()
    await t.claim(rekeyId)
    // A restart lost the claim's answer: the PC comes back on its full key, and is offered the same swap.
    expect(t.box.bindings.registerRefusal(ADMIN_SOCKET, t.remote(t.admin.key.id) as Principal & { kind: 'remote' }, { from: PC })).toBeNull()
    t.toPc.length = 0
    t.rekeys.registered(PC)
    expect(t.toPc).toEqual([expect.objectContaining({ push: 'device-rekey-offer', rekeyId })])
    // Another key registering as it is never offered anything.
    t.registered.set(PC, { keyId: t.other.key.id, connection: ADMIN_SOCKET })
    t.rekeys.registered(PC)
    expect(t.toPc).toHaveLength(1)
  })

  it('refuses a proof or a claim past the 15 minutes, before the sweep has run', async () => {
    const t = await setup()
    const { rekeyId } = t.start()
    const answer = await t.claim(rekeyId)
    t.box.clock.now += REKEY_TTL_MS
    expect(() => t.prove(rekeyId, answer.keyId)).toThrow(/ended/)
    expect(t.live(answer.keyId)).toBe(false)
    const again = await setup()
    const second = again.start()
    again.box.clock.now += REKEY_TTL_MS
    // The claim's own wait (the key's hash) is where the end passes: nothing is minted after it.
    await expect(again.claim(second.rekeyId)).rejects.toThrow(/ended/)
    expect(again.box.bindings.get(PC)).toBeNull()
  })

  it('revokes nothing and stays claimed when finish fails partway, and never revokes the new key once the full key is gone', async () => {
    const t = await setup()
    const { rekeyId } = t.start()
    const answer = await t.claim(rekeyId)
    t.prove(rekeyId, answer.keyId)
    const revoke = t.box.auth.revokeKey.bind(t.box.auth)
    t.box.auth.revokeKey = (id: string) => {
      if (id === t.minted.key.id) throw new Error('database is locked')
      return revoke(id)
    }
    expect(() => t.rekeys.finish(PROBE_SOCKET, t.remote(answer.keyId), { rekeyId })).toThrow(/locked/)
    expect(t.box.auth.getKey(t.admin.key.id)!.revokedAt).toBeNull()
    expect(t.box.bindings.get(PC)!.computerKind).toBe('given')
    expect(t.rekeys.list().swaps[0].phase).toBe('claimed')
    // A full key gone by another road: the sweep at the end keeps the new key, the computer's only one.
    t.box.auth.revokeKey = revoke
    revoke(t.admin.key.id)
    t.box.clock.now += REKEY_TTL_MS
    t.rekeys.sweep()
    expect(t.live(answer.keyId)).toBe(true)
    expect(t.rekeys.list().swaps[0].phase).toBe('done')
    // Completed whole: managed, and the key the full key made ended with it.
    expect(t.box.bindings.get(PC)).toMatchObject({ computerKind: 'managed', managed: { by: 'Purdue', sector: 'purdue' } })
    expect(t.live(t.minted.key.id)).toBe(false)
  })

  it('never stops on a swap it cannot close out: the row is marked ended and the next sweep runs', async () => {
    const t = await setup()
    const { rekeyId } = t.start()
    await t.claim(rekeyId)
    // The full key revoked by hand, then the binding gone before the sweep: completing it cannot set a kind.
    t.box.auth.revokeKey(t.admin.key.id)
    t.box.db.prepare(`DELETE FROM device_bindings WHERE env_id = ?`).run(PC)
    t.box.bindings.forget()
    t.box.clock.now += REKEY_TTL_MS
    expect(t.rekeys.sweep()).toBe(1)
    expect(t.rekeys.list().swaps[0].phase).toBe('expired')
    expect(t.rekeys.sweep()).toBe(0)
    expect(() => t.rekeys.preview(PC)).not.toThrow()
  })

  it("holds the gates: the giver's verbs are give, the computer's steps an admin or device key's, the proof let through unproved", async () => {
    const t = await setup()
    expect(capabilityRefusal(['admin', 'approve', 'operate', 'read'], { method: 'devices.rekey' })).not.toBeNull()
    expect(capabilityRefusal(['give', 'read'], { method: 'devices.rekey' })).toBeNull()
    expect(capabilityRefusal(['read', 'operate'], { method: 'devices.rekeyStep' })).not.toBeNull()
    expect(capabilityRefusal([...DEVICE_CAPS], { method: 'devices.rekeyStep' })).toBeNull()
    expect(capabilityRefusal(['admin', 'read'], { method: 'devices.managed' })).not.toBeNull()
    const { rekeyId } = t.start()
    const answer = await t.claim(rekeyId)
    const p = t.remote(answer.keyId)
    expect(t.box.bindings.socketRefusal(p, PROBE_SOCKET, 'devices.rekeyStep')).toBeNull()
    expect(t.box.bindings.socketRefusal(p, PROBE_SOCKET, 'devices.mail')).toMatch(/needs this socket's proof/)
  })

  it('answers a claim asked again with the same identity under a new secret, and refuses another identity', async () => {
    const t = await setup()
    const { rekeyId } = t.start()
    const first = await t.claim(rekeyId)
    const again = await t.claim(rekeyId)
    expect(again.keyId).toBe(first.keyId)
    expect(again.key).not.toBe(first.key)
    expect(await t.box.auth.verifyToken(again.key)).not.toBeNull()
    expect(await t.box.auth.verifyToken(first.key)).toBeNull()
    await expect(t.claim(rekeyId, { keys: generateDeviceKeys() })).rejects.toThrow(/another identity/)
  })
})

describe("the computer's half (devices/rekeyHere.ts)", () => {
  /** The PC wired to the box above over two in-memory sockets: its full key's and the probe's. */
  async function pc(opts: { pinned?: boolean; probeFails?: number; resaveFails?: number } = {}) {
    const t = await setup()
    const pins = memoryPinsStore()
    if (opts.pinned) pins.write('{}')
    const pinned: unknown[] = []
    const held = memoryPinsStore()
    let refreshed = 0
    let probeFails = opts.probeFails ?? 0
    let resaveFails = opts.resaveFails ?? 0
    const answer = async <T,>(run: () => T | Promise<T>): Promise<T> => {
      try {
        return await run()
      } catch (err) {
        throw new PeerRefusal((err as Error).message)
      }
    }
    const here = new RekeyHere({
      environmentId: PC,
      identity: { keys: () => t.device, publicIdentity: () => t.identity },
      given: {
        pins: () => (pins.read() ? ({ boxKey: JSON.parse(pins.read()!).boxKey } as never) : null),
        pinGiver: async (input) => {
          pinned.push(input)
          pins.write(JSON.stringify(input))
        }
      },
      held,
      link: (envId) => (envId === BOX ? (method, params) => answer(() => (method === 'devices.rekeyStep' ? t.rekeys.claim(ADMIN_SOCKET, t.remote(t.admin.key.id), params as never) : Promise.reject(new Error(method)))) as never : null),
      originOf: () => 'https://box.example',
      openProbe: async (_envId, key) => {
        if (probeFails-- > 0) throw new Error('ECONNRESET')
        const keyId = /^tc_([A-Za-z0-9_-]+)\./.exec(key)![1]
        if (!(await t.box.auth.verifyToken(key))) throw new HostError('unauthorized', 'the box rejected the key')
        const p = t.remote(keyId)
        const route = (method: string, params: unknown): unknown => {
          if (method === 'devices.challenge') return t.box.bindings.challenge(PROBE_SOCKET, p)
          const op = (params as { op?: string }).op
          if (method === 'devices.rekeyStep' && op === 'prove') return t.rekeys.prove(PROBE_SOCKET, p, params as never)
          if (method === 'devices.rekeyStep' && op === 'finish') return t.rekeys.finish(PROBE_SOCKET, p, params as never)
          throw new Error(method)
        }
        return { request: ((method: string, params: unknown) => answer(() => route(method, params))) as never, close: () => t.box.bindings.dropConnection(PROBE_SOCKET) }
      },
      resave: async () => {
        if (resaveFails-- > 0) throw new Error('the vault is locked')
        refreshed++
      },
      sleep: async () => {},
      now: () => t.box.clock.now,
      log: () => {}
    })
    return { t, here, pinned, held, refreshed: () => refreshed }
  }

  const offerOf = (t: Awaited<ReturnType<typeof setup>>): RekeyOffer => {
    t.start()
    return t.toPc.at(-1) as unknown as RekeyOffer
  }

  it('takes the offer: claims, proves on a second socket, then pins the new key; the env id stays its own', async () => {
    const { t, here, pinned, held, refreshed } = await pc()
    expect(await here.take(BOX, offerOf(t))).toBe(true)
    const key = (pinned[0] as { boxKey: string }).boxKey
    expect(pinned[0]).toMatchObject({ box: { envId: BOX, origin: 'https://box.example' }, giver: { signPublic: t.box.giverKeys.signPublic }, generation: 1 })
    expect(t.box.bindings.get(PC)).toMatchObject({ envId: PC, computerKind: 'managed' })
    expect(await t.box.auth.verifyToken(key)).not.toBeNull()
    expect(t.live(t.admin.key.id)).toBe(false)
    expect(held.read()).toBeNull()
    expect(refreshed()).toBe(1)
  })

  it('takes no offer once it is set up from a giver, nor one naming another box', async () => {
    const set = await pc({ pinned: true })
    expect(await set.here.take(BOX, offerOf(set.t))).toBe(false)
    const other = await pc()
    expect(await other.here.take('env_elsewhere', offerOf(other.t))).toBe(false)
    expect(other.t.live(other.t.admin.key.id)).toBe(true)
  })

  it('never drops the new key once the box finished: after the 15 minutes, a failed first try, a refusal of its own', async () => {
    const { t, here, pinned, held, refreshed } = await pc({ probeFails: 1 })
    const offer = offerOf(t)
    const answer = await t.claim(offer.rekeyId)
    t.prove(offer.rekeyId, answer.keyId)
    t.rekeys.finish(PROBE_SOCKET, t.remote(answer.keyId), { rekeyId: offer.rekeyId })
    // The PC restarts long after, its network not up at first.
    t.box.clock.now += 2 * REKEY_TTL_MS
    held.write(JSON.stringify({ v: 1, rekeyId: offer.rekeyId, box: { envId: BOX, origin: 'https://box.example' }, giver: offer.giver, key: answer.key, generation: answer.generation, expiresAt: offer.expiresAt }))
    expect(await here.resume()).toBe(true)
    expect((pinned[0] as { boxKey: string }).boxKey).toBe(answer.key)
    expect(refreshed()).toBe(1)
    expect(held.read()).toBeNull()
  })

  it('saves the row again until it lands, and at the next start when the pins were written first', async () => {
    const flaky = await pc({ resaveFails: 2 })
    expect(await flaky.here.take(BOX, offerOf(flaky.t))).toBe(true)
    expect(flaky.refreshed()).toBe(1)
    const cut = await pc()
    const offer = offerOf(cut.t)
    const answer = await cut.t.claim(offer.rekeyId)
    const held = { v: 1, rekeyId: offer.rekeyId, box: { envId: BOX, origin: 'https://box.example' }, giver: offer.giver, key: answer.key, generation: answer.generation, expiresAt: offer.expiresAt }
    cut.held.write(JSON.stringify(held))
    // The last run wrote the pins and stopped before the row was saved.
    await cut.here['deps'].given.pinGiver({ giver: offer.giver, box: held.box, boxKey: answer.key, generation: answer.generation })
    expect(await cut.here.resume()).toBe(true)
    // Pinned again, the same pins: a seal the last run may not have made is made now.
    expect(cut.pinned).toHaveLength(2)
    expect(cut.pinned[1]).toEqual(cut.pinned[0])
    expect(cut.refreshed()).toBe(1)
    expect(cut.held.read()).toBeNull()
  })

  it('tries the proof again after a dropped socket, and drops the swap once the box refuses its key, keeping the full key', async () => {
    const flaky = await pc({ probeFails: 2 })
    expect(await flaky.here.take(BOX, offerOf(flaky.t))).toBe(true)
    const ended = await pc()
    const offer = offerOf(ended.t)
    // The box gives up on it between the claim and the proof.
    const claimOnly = ended.t.rekeys.claim.bind(ended.t.rekeys)
    ended.t.rekeys.claim = async (...args) => {
      const a = await claimOnly(...args)
      ended.t.rekeys.abort(PC)
      return a
    }
    expect(await ended.here.take(BOX, offer)).toBe(false)
    expect(ended.pinned).toEqual([])
    expect(ended.held.read()).toBeNull()
    expect(ended.t.live(ended.t.admin.key.id)).toBe(true)
  })

  it('resumes a swap a restart cut short, and forgets one its pins already hold', async () => {
    const { t, here, pinned, held } = await pc()
    const offer = offerOf(t)
    const answer = await t.claim(offer.rekeyId)
    held.write(JSON.stringify({ v: 1, rekeyId: offer.rekeyId, box: { envId: BOX, origin: 'https://box.example' }, giver: offer.giver, key: answer.key, generation: answer.generation, expiresAt: offer.expiresAt }))
    expect(await here.resume()).toBe(true)
    expect(pinned).toHaveLength(1)
    expect(t.live(t.admin.key.id)).toBe(false)
    expect(here.resume()).toBeNull()
  })
})

describe("the giver's half", () => {
  const record = (over: Partial<RekeyRecord> = {}): RekeyRecord => ({
    rekeyId: 'r1',
    envId: PC,
    name: 'Purdue laptop',
    phase: 'done',
    narrow: false,
    managed: { by: 'Purdue', sector: 'purdue' },
    startedAt: 1,
    expiresAt: 2,
    endedAt: 2,
    identity: { signPublic: 's', sealPublic: 'p' },
    generation: 1,
    ...over
  })

  function giver(answers: Record<string, unknown> = {}) {
    const kept: unknown[] = []
    const activated: unknown[] = []
    const after: string[] = []
    const asked: { method: string; params: unknown }[] = []
    const g = new GiverRekeys({
      box: () => ({ envId: BOX, origin: 'https://box.example', request: async <T,>(method: string, params?: unknown) => (asked.push({ method, params }), answers[method] as T) }),
      computers: {
        list: () => kept as never,
        add: (c) => (kept.push({ ...c, seq: 0, state: 'active' }), c as never),
        firstManifestAfterAck: (envId) => void after.push(envId),
        activate: async (envId, extra) => (activated.push({ envId, extra }), true)
      },
      environmentId: 'env_mac',
      giverName: () => 'MacBook',
      log: () => {}
    })
    return { g, kept, activated, after, asked }
  }

  it('keeps a finished swap as a managed computer with no accounts, and sends its activate letter', async () => {
    const { g, kept, activated, after } = giver()
    await g.heard(record())
    expect(kept).toEqual([expect.objectContaining({ envId: PC, accounts: false, kind: 'managed', managed: { by: 'Purdue', sector: 'purdue' }, generation: 1 })])
    expect(after).toEqual([PC])
    expect(activated).toEqual([{ envId: PC, extra: { box: { envId: BOX, origin: 'https://box.example' }, giver: { envId: 'env_mac', name: 'MacBook' } } }])
    // Heard twice, kept once.
    await g.heard(record())
    expect(kept).toHaveLength(1)
  })

  it("answers his press when the swap ends, or says it is under way when the minute runs out", async () => {
    const { g, asked } = giver({ 'devices.rekey': { rekeyId: 'r1', expiresAt: 99 } })
    const pressed = g.start({ envId: PC, by: 'Purdue', sector: 'purdue', narrow: true })
    await Promise.resolve()
    await g.heard(record({ phase: 'expired' }))
    expect(await pressed).toEqual({ state: 'ended', why: expect.stringMatching(/15 minutes/) })
    expect(asked[0]).toEqual({ method: 'devices.rekey', params: { op: 'start', envId: PC, by: 'Purdue', sector: 'purdue', narrow: true, giver: { envId: 'env_mac', name: 'MacBook' } } })
    expect(await g.start({ envId: PC, by: 'Purdue', sector: 'purdue', narrow: false }, 1)).toEqual({ state: 'waiting', expiresAt: 99 })
  })

  it('keeps at catch-up only a swap the box still binds under the same identity', async () => {
    const bound = (identity: string, state = 'active') => ({ envId: PC, generation: 1, state, identity: { signPublic: identity, sealPublic: 'p' } })
    const removed = giver({ 'devices.rekey': { swaps: [record()] }, 'devices.list': { bindings: [bound('s', 'retired')] } })
    await removed.g.catchUp()
    expect(removed.kept).toEqual([])
    const other = giver({ 'devices.rekey': { swaps: [record()] }, 'devices.list': { bindings: [bound('someone else')] } })
    await other.g.catchUp()
    expect(other.kept).toEqual([])
    const live = giver({ 'devices.rekey': { swaps: [record(), record({ rekeyId: 'r0', phase: 'expired' })] }, 'devices.list': { bindings: [bound('s')] } })
    await live.g.catchUp()
    expect(live.kept).toHaveLength(1)
  })
})

describe("the swap's second socket (remote/peers.ts probeStore)", () => {
  it('reads the saved row with the new key in its place, and keeps nothing it writes to that row', () => {
    const rows = new Map<string, string>([['remote.environments.env_box', JSON.stringify({ name: 'box', routes: [{ url: 'wss://box', kind: 'tunnel' }], caps: ['admin'], key: 'tc_old.secret' })]])
    const store = { getSetting: (k: string) => rows.get(k) ?? null, setSetting: (k: string, v: string | null) => void (v === null ? rows.delete(k) : rows.set(k, v)), settingsWithPrefix: (p: string) => new Map([...rows].filter(([k]) => k.startsWith(p))) }
    const before = rows.get('remote.environments.env_box')
    const probe = probeStore(store, 'env_box', 'tc_new.secret')
    expect(JSON.parse(probe.getSetting('remote.environments.env_box')!).key).toBe('tc_new.secret')
    probe.setSetting('remote.environments.env_box', JSON.stringify({ name: 'renamed', key: 'tc_new.secret' }))
    probe.setSetting('other', 'kept')
    expect(rows.get('remote.environments.env_box')).toBe(before)
    expect(rows.get('other')).toBe('kept')
  })
})
