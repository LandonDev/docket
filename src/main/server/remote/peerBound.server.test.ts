import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { configure } from 'aliax-core'
import { WebSocket } from 'ws'
import type { IdentityCheck } from '@shared/hardware'
import { generateDeviceKeys, signBytes } from '@shared/devices/keys'
import { deviceBindingsHook, proofBytes } from '../devices/binding'
import type { RunningServer } from '../index'
import { IDENTITY_ENFORCE_KEY } from './peerIdentity'
import { ownerText } from '@shared/windowProof'

/** What an isolated copy's launcher names (src/main/ownerKey.ts): the test's own socket says it. */
const OWNER_KEY = 'this-copy-owner-key-0123456789'

/**
 * `peers.identity.enforce` against a real startServer, on the two links a computer has today: a Mac's (or the Purdue
 * PC's) admin key, and a given computer's device key. Off, a registration and every bound call behave as before this
 * lane, and a call from a link that never registered is counted for `identity.check`. On, the same call is refused,
 * and the registered link still works.
 */
let root: string
let server: RunningServer
let base: string

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'tc-bound-'))
  configure({
    dataDir: join(root, 'aliax'),
    fetch: async () => {
      throw new Error('no network in tests')
    },
    secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
    appName: 'temp-code-test'
  })
  mkdirSync(join(root, 'out', 'renderer'), { recursive: true })
  writeFileSync(join(root, 'out', 'renderer', 'index.html'), '<!doctype html><html><body></body></html>')
  const { startServer } = await import('../index')
  // Work never loaded (its boot is no part of this and holds the start on a host with no window), and this copy's
  // owner key: the box's own socket asks `identity.check` and sets the switch, which a socket that proved nothing may
  // not since the local socket was closed (localCaller.ts).
  server = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0, appPath: root, ownerKey: OWNER_KEY, workAfter: new Promise<void>(() => {}) })
  base = `http://127.0.0.1:${server.remote!.port}`
  await server.remotePublished
}, 60_000)
afterAll(async () => {
  await server?.close()
  rmSync(root, { recursive: true, force: true })
})

interface Socket {
  ws: WebSocket
  closed: Promise<void>
  request: (method: string, params?: unknown) => Promise<{ ok: boolean; result?: any; error?: string }>
}
function open(url: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    let next = 1
    const pending = new Map<string, (frame: any) => void>()
    ws.on('message', (d) => {
      const frame = JSON.parse(String(d))
      pending.get(frame.id)?.(frame)
    })
    const closed = new Promise<void>((r) => ws.on('close', () => r()))
    ws.on('error', reject)
    ws.on('open', () =>
      resolve({
        ws,
        closed,
        request: (method, params = {}) =>
          new Promise((r) => {
            const id = String(next++)
            pending.set(id, r)
            ws.send(JSON.stringify({ id, method, params }))
          })
      })
    )
  })
}
/** A peer link as the far main process opens it: a ticket for its key, no Origin. */
async function peer(token: string): Promise<Socket> {
  const res = await fetch(`${base}/api/ticket`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
  const { ticket } = (await res.json()) as { ticket: string }
  return open(`ws://127.0.0.1:${server.remote!.port}/ws?ticket=${ticket}`)
}
const local = async (): Promise<Socket> => {
  const socket = await open(`ws://127.0.0.1:${server.port}/`)
  socket.ws.send(ownerText(OWNER_KEY))
  return socket
}
const key = async (name: string, caps: Parameters<RunningServer['remoteAuth']['createKey']>[0]['caps']) => server.remoteAuth.createKey({ name, audience: 'client', caps, createdBy: 'local' })
const enforce = (on: boolean): void => server.store.setSetting(IDENTITY_ENFORCE_KEY, on ? 'on' : 'off')

const FOURTEEN = { from: 'env_fourteen', offers: [], name: 'Fourteen', hardware: 'a'.repeat(64), model: 'Mac17,11', bundle: '1.0.510' }
const SIXTEEN = { ...FOURTEEN, name: 'Sixteen', hardware: 'b'.repeat(64), model: 'Mac16,5' }

describe("a Mac's admin key link", () => {
  it('off: an unregistered link is served as before and counted; on: it is refused and the registered link works', async () => {
    const box = await local()
    const { token } = await key('Fourteen', ['admin'])
    const check = async (): Promise<IdentityCheck> => (await box.request('identity.check')).result
    const missesOf = async (method: string) => (await check()).bound.misses.filter((miss) => miss.key === 'Fourteen' && miss.method === method)

    // Off. A link that has not registered: both calls run, as on master, and each is counted.
    const first = await peer(token)
    expect(await first.request('code.latest')).toMatchObject({ ok: true })
    expect(await first.request('accounts.headroom', { from: 'env_fourteen', snapshot: null })).toMatchObject({ ok: true })
    expect(await missesOf('code.latest')).toMatchObject([{ from: null, count: 1, refused: false }])
    expect(await missesOf('accounts.headroom')).toMatchObject([{ from: 'env_fourteen', count: 1, refused: false }])

    // Registered: neither is a miss any more. Naming another computer still is.
    expect(await first.request('peer.register', FOURTEEN)).toMatchObject({ ok: true, result: { environmentId: server.environmentId } })
    expect(await first.request('code.latest')).toMatchObject({ ok: true })
    expect(await first.request('accounts.headroom', { from: 'env_fourteen', snapshot: null })).toMatchObject({ ok: true })
    expect((await missesOf('code.latest'))[0].count).toBe(1)
    expect((await missesOf('accounts.headroom'))[0].count).toBe(1)
    expect(await first.request('accounts.headroom', { from: 'env_other', snapshot: null })).toMatchObject({ ok: true })
    expect((await missesOf('accounts.headroom')).find((miss) => miss.from === 'env_other')).toMatchObject({ count: 1, refused: false })

    // Off, another machine registers under the id and takes it, as on master: nothing is refused.
    const copy = await peer(token)
    expect(await copy.request('peer.register', SIXTEEN)).toMatchObject({ ok: true })
    expect(await first.request('peer.register', FOURTEEN)).toMatchObject({ ok: true })

    // The switch is not for a peer's key, and it stays off while the check says a computer would be refused.
    expect(await first.request('identity.check')).toMatchObject({ ok: false })
    const ready = await check()
    expect(ready).toMatchObject({ enforce: false, safe: false })
    expect(ready.why.join('\n')).toMatch(/calls? came on a link not registered as that computer/)
    const refused = await box.request('identity.enforce', { on: true })
    expect(refused.ok).toBe(false)
    expect(refused.error).toContain('peers.identity.enforce stays off')
    expect((await check()).enforce).toBe(false)

    // On. The copy's link, no longer registered, is refused each bound call; a second machine cannot register.
    enforce(true)
    const none = await copy.request('code.latest')
    expect(none).toMatchObject({ ok: false })
    expect(none.error).toContain("forbidden: code.latest is for a computer's registered link, and this link registered as none")
    const named = await copy.request('accounts.headroom', { from: 'env_fourteen', snapshot: null })
    expect(named.error).toContain('forbidden: accounts.headroom came as env_fourteen on a link that is not registered as that computer')
    const held = await copy.request('peer.register', SIXTEEN)
    expect(held).toMatchObject({ ok: false })
    expect(held.error).toContain('identity-held')
    expect(held.error).toContain('"Fourteen" (Mac17,11)')
    expect(held.error).not.toMatch(/\bMac\b/)
    expect((await missesOf('code.latest'))[0]).toMatchObject({ count: 2, refused: true })

    // The registered link works as before, and may not speak as another computer.
    expect(await first.request('code.latest')).toMatchObject({ ok: true })
    expect(await first.request('accounts.headroom', { from: 'env_fourteen', snapshot: null })).toMatchObject({ ok: true })
    expect((await first.request('accounts.headroom', { from: 'env_other', snapshot: null })).error).toContain('came as env_other')

    // The same machine on a second link while the first still answers is a twin; once the first is gone it gets in.
    const twin = await copy.request('peer.register', FOURTEEN)
    expect(twin).toMatchObject({ ok: false })
    expect(twin.error).toContain('identity-twin')
    first.ws.close()
    await first.closed
    await expect.poll(async () => (await copy.request('peer.register', FOURTEEN)).ok, { timeout: 10_000 }).toBe(true)
    expect(await copy.request('code.latest')).toMatchObject({ ok: true })

    // The way out: the stamp cleared, the other machine registers and holds the id.
    expect(await box.request('identity.clear', { environmentId: 'env_fourteen' })).toMatchObject({ ok: true, result: { cleared: true, was: { holder: { model: 'Mac17,11' } } } })
    expect(await box.request('identity.clear', { environmentId: 'env_fourteen' })).toMatchObject({ ok: true, result: { cleared: false, was: null } })
    const other = await peer(token)
    expect(await other.request('peer.register', SIXTEEN)).toMatchObject({ ok: true })
    expect((await check()).computers.find((computer) => computer.environmentId === 'env_fourteen')).toMatchObject({ model: 'Mac16,5', registered: true })

    expect(await box.request('identity.enforce', { on: false })).toMatchObject({ ok: true, result: { enforce: false } })
    for (const socket of [box, copy, other]) socket.ws.close()
  }, 60_000)
})

describe("a given computer's device key link", () => {
  it('needs its proof either way, and with the proof made on registering its calls pass with the switch off and on', async () => {
    const keys = generateDeviceKeys()
    const made = await key('PC', ['approve', 'device', 'operate', 'read'])
    expect(deviceBindingsHook.current!.bind({ envId: 'env_pc', keyId: made.key.id, identity: { signPublic: keys.signPublic, sealPublic: keys.sealPublic }, generation: 1, name: 'PC' })).toMatchObject({ ok: true })
    const box = await local()
    const misses = async (): Promise<number> => ((await box.request('identity.check')).result as IdentityCheck).bound.misses.filter((miss) => miss.key === 'PC').length
    const headroom = { from: 'env_pc', snapshot: null }

    for (const on of [false, true]) {
      enforce(on)
      const link = await peer(made.token)
      // Before the proof: refused by the device rule, as on master, whatever the switch says.
      const early = await link.request('accounts.headroom', headroom)
      expect(early).toMatchObject({ ok: false })
      expect(early.error).toContain("needs this socket's proof")
      const { nonce } = (await link.request('devices.challenge')).result
      const registered = await link.request('peer.register', { from: 'env_pc', offers: [], hardware: 'c'.repeat(64), model: 'B650', bundle: '1.0.510', proof: signBytes(keys.signPrivate, proofBytes(nonce, 'env_pc', made.key.id)) })
      expect(registered).toMatchObject({ ok: true })
      expect(await link.request('accounts.headroom', headroom)).toMatchObject({ ok: true })
      expect(await link.request('accounts.pull', { from: 'env_pc' })).toMatchObject({ ok: true })
      expect(await link.request('catalog.exchange', { from: 'env_pc', catalog: {} })).toMatchObject({ ok: true })
      link.ws.close()
      await link.closed
    }
    expect(await misses()).toBe(0)
    enforce(false)
    box.ws.close()
  }, 60_000)
})
