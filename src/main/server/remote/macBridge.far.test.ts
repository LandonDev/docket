import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { MacBridgePush, MacBridgeRequest } from '@shared/contract-macbridge'
import type { Target } from '@shared/computerKind'
import type { FarAskReport } from '@shared/farAsks'
import { MacBridge } from './macBridge'

let root: string
let home: string

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-macbridge-far-')))
  home = join(root, 'Users', 'me')
  mkdirSync(join(home, 'Private'), { recursive: true })
  mkdirSync(join(home, '.ssh'), { recursive: true })
  writeFileSync(join(home, 'Private', 'notes.txt'), 'notes')
  writeFileSync(join(home, '.ssh', 'id_ed25519'), 'key')
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

function bridge(self: Target = 'own') {
  const settings = new Map<string, string>()
  const sent: { method: string; params: unknown }[] = []
  const pushes: MacBridgePush[] = []
  const mb = new MacBridge({
    environmentId: 'env_mini',
    store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => void (v === null ? settings.delete(k) : settings.set(k, v)) },
    managedRoots: () => [],
    environments: () => [{ id: 'env_box', name: 'box' }],
    link: () => async (method: string, params?: unknown) => {
      sent.push({ method, params })
      return {}
    },
    home,
    shell: '/bin/sh',
    log: () => {},
    load: { intervalMs: 0 },
    selfKind: () => self
  })
  mb.subscribe((p) => pushes.push(p))
  const requests = (): MacBridgeRequest[] => pushes.flatMap((p) => (p.push === 'macBridge.request' ? [p.request] : []))
  const nextRequest = async (index = 0): Promise<MacBridgeRequest> => {
    for (let i = 0; i < 200; i++) {
      if (requests().length > index) return requests()[index]
      await new Promise((ok) => setTimeout(ok, 5))
    }
    throw new Error('no request')
  }
  const read = (path: string) =>
    mb.handle('mac.readFile', { thread: { id: 's1', title: 'Fix the build' }, args: { path } }, { from: 'env_box', deadlineAt: Date.now() + 15 * 60_000 })
  const far = (args: Record<string, unknown>) => mb.handle('mac.farDecide', { args: { by: 'Mac mini', ...args } } as never, { from: 'env_box', deadlineAt: Date.now() + 5_000 })
  const reports = (): FarAskReport[][] => sent.filter((s) => s.method === 'macBridge.asks.report').map((s) => (s.params as { asks: FarAskReport[] }).asks)
  const settle = () => new Promise((ok) => setTimeout(ok, 80))
  return { mb, sent, read, far, reports, settle, nextRequest }
}

it('keeps the box’s job check out of the Mac bridge if Work cannot answer', async () => {
  const { mb } = bridge()
  await expect(mb.handle('work.home.holds', { args: { sector: 'ref' } }, { from: 'env_box', deadlineAt: Date.now() + 5000 }))
    .rejects.toThrow('not a Mac bridge call')
})

describe('asks answered from afar, on the computer the ask waits on', () => {
  it('tells the box what waits at each change, the floor marked', async () => {
    const b = bridge()
    b.mb.setPolicy('env_box', 'read')
    expect(await b.mb.linkUp('env_box')).toBe(true)
    // Nothing waits: a new link hears nothing.
    expect(b.reports()).toEqual([])
    const plain = b.read(join(home, 'Private', 'notes.txt'))
    const key = b.read(join(home, '.ssh', 'id_ed25519'))
    await b.nextRequest(1)
    await b.settle()
    const last = b.reports().at(-1)!
    expect(last.map((a) => [a.request.path, a.floor])).toEqual([
      [join(home, 'Private', 'notes.txt'), null],
      [join(home, '.ssh', 'id_ed25519'), 'a credential path']
    ])
    expect(last[0].request.threadTitle).toBe('Fix the build')
    for (const a of last) b.mb.decide(a.request.id, false)
    await Promise.allSettled([plain, key])
    await b.settle()
    expect(b.reports().at(-1)).toEqual([])
    b.mb.close()
  })

  it('tells a host that registers what already waits', async () => {
    const b = bridge()
    b.mb.setPolicy('env_box', 'read')
    const read = b.read(join(home, 'Private', 'notes.txt'))
    const r = await b.nextRequest()
    await b.mb.linkUp('env_box')
    expect(b.reports()[0].map((a) => a.request.id)).toEqual([r.id])
    b.mb.decide(r.id, false)
    await expect(read).rejects.toThrow()
    b.mb.close()
  })

  it('marks a command on the always-ask list with its reason', async () => {
    const b = bridge()
    b.mb.setPolicy('env_box', 'read+run')
    await b.mb.linkUp('env_box')
    const run = b.mb.handle('mac.run', { thread: { id: 's1', title: 't' }, args: { argv: ['sudo', 'true'], cwd: home } }, { from: 'env_box', deadlineAt: Date.now() + 15 * 60_000 })
    const r = await b.nextRequest()
    expect(b.mb.farReport()).toEqual([{ floor: 'sudo', request: expect.objectContaining({ id: r.id }) }])
    b.mb.decide(r.id, false)
    await expect(run).rejects.toThrow()
    b.mb.close()
  })

  it("lets another own computer's window answer a plain ask here", async () => {
    const b = bridge('own')
    b.mb.setPolicy('env_box', 'read')
    const read = b.read(join(home, 'Private', 'notes.txt'))
    const r = await b.nextRequest()
    await expect(b.far({ id: r.id, allow: true, caller: 'own' })).resolves.toEqual({ ok: true })
    await expect(read).resolves.toMatchObject({ content: 'notes' })
    b.mb.close()
  })

  it('refuses an own window the floor, and the phone the floor without Face ID', async () => {
    const b = bridge('own')
    b.mb.setPolicy('env_box', 'read')
    const read = b.read(join(home, '.ssh', 'id_ed25519'))
    const r = await b.nextRequest()
    await expect(b.far({ id: r.id, allow: true, caller: 'own' })).rejects.toThrow('forbidden: a credential path is answered at that computer, on the giver or on his phone')
    await expect(b.far({ id: r.id, allow: true, caller: 'phone' })).rejects.toThrow('forbidden: a credential path needs Face ID on the phone')
    await expect(b.far({ id: r.id, allow: true, caller: 'phone', faceId: true })).resolves.toEqual({ ok: true })
    await expect(read).resolves.toMatchObject({ content: 'key' })
    b.mb.close()
  })

  it("refuses an own window an ask on the giver, and every caller that never answers", async () => {
    const b = bridge('giver')
    b.mb.setPolicy('env_box', 'read')
    const read = b.read(join(home, 'Private', 'notes.txt'))
    const r = await b.nextRequest()
    await expect(b.far({ id: r.id, allow: true, caller: 'own' })).rejects.toThrow('forbidden: an ask on the giver is answered there or on his phone')
    await expect(b.far({ id: r.id, allow: true, caller: 'thread' })).rejects.toThrow("forbidden: a thread's tool never answers an ask")
    await expect(b.far({ id: r.id, allow: true, caller: 'box' })).rejects.toThrow("forbidden: the box's own socket never answers an ask")
    await expect(b.far({ id: r.id, allow: true, caller: 'mcp' })).rejects.toThrow('forbidden: an mcp key never answers an ask')
    await expect(b.far({ id: r.id, allow: true, caller: 'given' })).rejects.toThrow('forbidden: a given computer never answers an ask')
    await expect(b.far({ id: r.id, allow: true, caller: 'managed' })).rejects.toThrow('forbidden: a managed computer never answers an ask')
    await expect(b.far({ id: r.id, allow: true, caller: 'admin' })).rejects.toThrow('forbidden: an old full key never answers an ask')
    // The phone answers an ask on the giver: a deny.
    await expect(b.far({ id: r.id, allow: false, caller: 'phone' })).resolves.toEqual({ ok: true })
    await expect(read).rejects.toThrow()
    await expect(b.far({ id: r.id, allow: true, caller: 'phone' })).rejects.toThrow('that ask is no longer waiting')
    b.mb.close()
  })
})
