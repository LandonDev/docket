import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WebSocket } from 'ws'
import { openDb } from '../db'
import { RemoteAuth } from './auth'
import { ENVIRONMENTS_PREFIX } from './environments'
import { startRemoteListener, type RemoteListener } from './listener'
import { Peers, type LinkGone } from './peers'

/** What the Mac hears of its link to home, on the real listener, real keys and the real `Peers`: `gone` is what index.ts hands to `homeDown`. */
const HOME = 'env_box'
let root: string
let auth: RemoteAuth
let listener: RemoteListener
let peers: Peers
let rows: Record<string, string>
let gone: LinkGone[]
const until = async (ok: () => unknown): Promise<void> => void (await expect.poll(() => !!ok(), { timeout: 5_000 }).toBe(true))
const store = { getSetting: (k: string) => rows[k] ?? null, setSetting: (k: string, v: string | null) => void (v === null ? delete rows[k] : (rows[k] = v)), settingsWithPrefix: (p: string) => new Map(Object.entries(rows).filter(([k]) => k.startsWith(p))) }
const save = (token: string, port = listener.port): void => {
  rows[`${ENVIRONMENTS_PREFIX}${HOME}`] = JSON.stringify({ name: 'Box', routes: [{ url: `ws://127.0.0.1:${port}/ws`, kind: 'loopback' }], addedAt: 1, caps: ['read', 'admin'], keyName: 'k', key: token })
}
const key = () => auth.createKey({ name: 'Mac', audience: 'client', caps: ['read', 'admin'], createdBy: 'test' })

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'near-'))
  rows = {}
  gone = []
  auth = new RemoteAuth(openDb(join(root, 'a.db')))
  listener = await startRemoteListener({
    port: 0, auth, store: store as never, environmentId: HOME, version: '1.0.1',
    attach: (ws: WebSocket) => ws.send(JSON.stringify({ push: 'hello', environmentId: HOME, contract: 1, caps: ['admin'] }))
  })
  peers = new Peers({ store, environmentId: 'env_mac' } as never, {}, () => {})
  peers.onLinkGone((_id, why) => gone.push(why))
})
afterEach(async () => {
  peers.close()
  await listener.close()
  rmSync(root, { recursive: true, force: true })
})
const linked = async () => {
  const made = await key()
  save(made.token)
  peers.refresh()
  await until(() => peers.get(HOME)?.connected)
  return made
}

describe('the Mac’s link to home, for a terminal that came straight', () => {
  it('HOLDS: a real revoke, a farewell and taking home off the list are each told', async () => {
    const a = await linked()
    auth.revokeKey(a.key.id)
    await until(() => gone.length)
    expect(gone).toEqual([4001])
    const b = await key()
    save(b.token)
    peers.refresh()
    await until(() => peers.get(HOME)?.connected)
    auth.farewell(b.key.id)
    await until(() => gone.length === 2)
    delete rows[`${ENVIRONMENTS_PREFIX}${HOME}`]
    peers.refresh()
    expect(gone.at(-1)).toBe('removed')
  })

  // S6
  it('a link replaced because its address changed is told too', async () => {
    const a = await linked()
    // the new address does not answer: no link, for as long as it stays so
    save(a.token, 1)
    peers.refresh()
    await new Promise((r) => setTimeout(r, 1_000))
    expect(peers.get(HOME)?.connected).toBe(false)
    // and the key he takes back now closes nothing there
    auth.revokeKey(a.key.id)
    await new Promise((r) => setTimeout(r, 500))
    expect(gone).not.toEqual([])
  })
  it('a link replaced because its key changed is told too', async () => {
    const a = await linked()
    const b = await key()
    save(b.token)
    peers.refresh()
    await until(() => peers.get(HOME)?.connected)
    auth.revokeKey(a.key.id)
    await new Promise((r) => setTimeout(r, 500))
    expect(gone).not.toEqual([])
  })
})
