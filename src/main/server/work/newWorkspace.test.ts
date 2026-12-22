import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_PRINCIPAL } from '@shared/capabilities'
import type { ClientRequest } from '@shared/contract'
import { MAC_BRIDGE_OFFER } from '@shared/contract-macbridge'
import { WORK_SETTING_KEY } from '@shared/work'
import { cancelMirrors } from '../mirror'
import { openDb, Store } from '../db'
import type { PeerCalls } from '../remote/peerCalls'
import type { Peers } from '../remote/peers'
import { SessionRegistry } from '../sessions'
import { startWork, type Work } from './ctx'
import { office } from './office/index'
import { desktopsOf, LENDING_OFFER, ownerDesktops } from './scope'

/**
 * A new Work workspace starts with things on (the owner's ruling, 2026-11-22): his desktops in
 * `mayUseDesktop`, the Windows VM on, and Teams files copied here. Each is stored when the workspace
 * is made, so turning one off stays off, and a workspace made before reads as it always did.
 */

let root: string
let db: ReturnType<typeof openDb>
let store: Store
let registry: SessionRegistry
let work: Work
const by = { kind: 'local' as const, caps: [] }
const call = async <T>(method: string, params?: unknown): Promise<T> => {
  const answer = await work.handle({ id: '1', method, params } as ClientRequest, LOCAL_PRINCIPAL)
  if (!answer.handled) throw new Error(`not handled: ${method}`)
  return answer.result as T
}

let lenders: string[] = []
let registered: (() => void)[] = []
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-work-new-'))
  db = openDb(join(root, 'test.db'))
  store = new Store(db)
  store.setSetting('workspace.root', root)
  registry = new SessionRegistry(store)
  const links = [{ id: 'env_mac', env: { name: 'Mac', platform: 'darwin' }, build: null }, { id: 'env_pi', env: { name: 'pi', platform: 'linux' }, build: null }]
  const peers = { all: () => links, get: (id: string) => links.find((l) => l.id === id) } as unknown as Peers
  // The PC paired to the box by an ordinary link: registered with the bridge's offer and its own build.platform.
  lenders = ['env_pc']
  registered = []
  const peerCalls = {
    registeredIds: (offer?: string) => (offer === MAC_BRIDGE_OFFER ? lenders : []),
    info: (id: string) => (id.startsWith('env_pc') ? { name: 'PURDUE-LT.purdue.edu', build: { platform: 'win32' }, presence: null, at: 0, lastSeenAt: 0 } : null),
    nameOf: () => null,
    onRegister: (fn: () => void) => (registered.push(fn), () => {})
  } as unknown as PeerCalls
  work = startWork({ db, store, registry, homeRoute: { box: true }, environmentId: 'env_box', dataDir: root, peers, peerCalls, log: () => {} }, [office])
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
})
afterEach(async () => {
  work.close()
  cancelMirrors()
  await registry.close()
  db.close()
  rmSync(root, { recursive: true, force: true })
})

describe('ownerDesktops', () => {
  it("asks for the hosts lending their desktop by the Mac bridge's own offer", () => {
    expect(LENDING_OFFER).toBe(MAC_BRIDGE_OFFER)
  })
  it('names this host when it is a Mac or a PC, each saved desktop and each host lending its desktop, once each', () => {
    expect(ownerDesktops({ id: 'box', platform: 'linux' }, [{ id: 'mac', platform: 'darwin' }, { id: 'pi', platform: 'linux' }, { id: 'old' }], [{ id: 'mac' }, { id: 'pc', platform: 'win32' }])).toEqual(['mac', 'pc'])
    expect(ownerDesktops({ id: 'mac', platform: 'darwin' }, [{ id: 'win', platform: 'win32' }], [])).toEqual(['mac', 'win'])
  })
})

describe('the desktops a host knows', () => {
  it("lists a PC that registered on the box's peer link as a desktop, by its own platform", () => {
    expect(desktopsOf({ id: 'box', platform: 'linux' }, [], [{ id: 'pc', name: 'PURDUE-LT', platform: 'win32' }])).toEqual([{ id: 'pc', name: 'PURDUE-LT', platform: 'win32' }])
  })
  it('takes a lender that names no platform for an older Mac, and one that names Linux for no desktop', () => {
    expect(desktopsOf({ id: 'box', platform: 'linux' }, [], [{ id: 'mac', name: 'Mac' }, { id: 'pi', name: 'pi', platform: 'linux' }])).toEqual([{ id: 'mac', name: 'Mac', platform: null }])
  })
  it('names a host once, saved before lending, and falls back on its id', () => {
    expect(desktopsOf({ id: 'mac', platform: 'darwin' }, [{ id: 'win', name: 'Desk', platform: 'win32' }], [{ id: 'win', name: 'DESK-PC', platform: 'win32' }])).toEqual([
      { id: 'mac', name: 'mac', platform: 'darwin' },
      { id: 'win', name: 'Desk', platform: 'win32' }
    ])
  })
  it('turns on a desktop that pairs after the workspace was made, in every Work workspace, once; one he turned off stays off (F-default-allow.md row 3)', async () => {
    const made = await work.createWorkspace({ name: 'Purdue', sector: 'purdue' }, by)
    await call('work.workspace.set', { workspaceId: made.id, patch: { mayUseDesktop: ['env_mac'] } })
    lenders = ['env_pc', 'env_pc2']
    for (const fn of registered) fn()
    expect(work.settings.workspace(made.id).mayUseDesktop).toEqual(['env_mac', 'env_pc2'])
    // seen once: turned off by hand, it stays off at its next registration
    await call('work.workspace.set', { workspaceId: made.id, patch: { mayUseDesktop: ['env_mac'] } })
    for (const fn of registered) fn()
    expect(work.settings.workspace(made.id).mayUseDesktop).toEqual(['env_mac'])
  })

  it('answers work.desktops with a PC registered here after the workspace was made, so its switch can be turned on', async () => {
    const made = await work.createWorkspace({ name: 'Purdue', sector: 'purdue' }, by)
    await call('work.workspace.set', { workspaceId: made.id, patch: { mayUseDesktop: ['env_mac'] } })
    const desktops = await call<{ id: string; name: string; platform: string | null }[]>('work.desktops')
    expect(desktops.filter((d) => d.id !== 'env_box')).toEqual([
      { id: 'env_mac', name: 'Mac', platform: 'darwin' },
      { id: 'env_pc', name: 'PURDUE-LT', platform: 'win32' }
    ])
    const after = await call<{ mayUseDesktop: string[] }>('work.workspace.set', { workspaceId: made.id, patch: { mayUseDesktop: ['env_mac', 'env_pc'] } })
    expect(after.mayUseDesktop).toEqual(['env_mac', 'env_pc'])
  })
})

describe('a new Work workspace', () => {
  it('may use his desktops and the Windows VM from the start', async () => {
    const made = await work.createWorkspace({ name: 'Purdue', sector: 'purdue' }, by)
    const settings = work.settings.workspace(made.id)
    expect(settings.mayUseDesktop).toEqual(process.platform === 'darwin' || process.platform === 'win32' ? ['env_box', 'env_mac', 'env_pc'] : ['env_mac', 'env_pc'])
    expect(settings.windowsVm).toBe(true)
    // no list is stored: one that was asleep, one met later and one a window names first are his too, until he turns one off
    const stored = () => JSON.parse(store.getWorkspaceWorkSettings(made.id)!) as { mayUseDesktop?: string[] }
    expect(stored()).toEqual({ voice: false, windowsVm: true })
    await call('work.workspace.set', { workspaceId: made.id, patch: { mayUseDesktop: [...settings.mayUseDesktop, 'env_named'] } })
    expect(stored().mayUseDesktop).toBeUndefined()
    lenders = [...lenders, 'env_late']
    expect(work.settings.workspace(made.id).mayUseDesktop).toEqual(expect.arrayContaining(['env_mac', 'env_pc', 'env_named', 'env_late']))
    await call('work.workspace.set', { workspaceId: made.id, patch: { mayUseDesktop: ['env_mac', 'env_named'] } })
    expect(stored().mayUseDesktop).toEqual(['env_mac', 'env_named'])
    expect(work.settings.workspace(made.id).mayUseDesktop).toEqual(['env_mac', 'env_named'])
  })
  it('copies Teams files from his desktops from the start', async () => {
    const made = await work.createWorkspace({ name: 'Purdue', sector: 'purdue' }, by)
    expect(await call('work.office.filesCopyGet', { workspaceId: made.id })).toEqual({ on: true })
  })
  it('keeps each one he turns off', async () => {
    const made = await work.createWorkspace({ name: 'Purdue', sector: 'purdue' }, by)
    await call('work.workspace.set', { workspaceId: made.id, patch: { mayUseDesktop: [], windowsVm: false } })
    await call('work.office.filesCopySet', { workspaceId: made.id, on: false })
    expect(work.settings.workspace(made.id)).toMatchObject({ mayUseDesktop: [], windowsVm: false })
    expect(await call('work.office.filesCopyGet', { workspaceId: made.id })).toEqual({ on: false })
  })
  it('reads a workspace made before with nothing stored as on: the Windows VM and Copy Teams files (F-default-allow.md rows 3a and 5)', async () => {
    const path = join(root, 'Old')
    mkdirSync(path)
    const old = await registry.createWorkspace(path, 'Old', { kind: 'work', sector: 'life' })
    // No list of computers stored: no limit, so every desktop known here (his to turn off).
    const known = (await call<{ id: string }[]>('work.desktops')).map((d) => d.id)
    expect(work.settings.workspace(old.id)).toMatchObject({ mayUseDesktop: known, windowsVm: true })
    expect(await call('work.office.filesCopyGet', { workspaceId: old.id })).toEqual({ on: true })
    // and off stays off once he turns it off
    await call('work.workspace.set', { workspaceId: old.id, patch: { windowsVm: false } })
    await call('work.office.filesCopySet', { workspaceId: old.id, on: false })
    expect(work.settings.workspace(old.id).windowsVm).toBe(false)
    expect(await call('work.office.filesCopyGet', { workspaceId: old.id })).toEqual({ on: false })
  })
})

describe('claim before making the folder', () => {
  it('returns the claim if Work turns off while the box answers', async () => {
    const pending = work.createWorkspace({ sector: 'ref' }, by)
    work.settings.set({ enabled: false })
    await expect(pending).rejects.toThrow('Work is off')
    expect(await call('work.home.list')).toEqual({ homes: [], copies: [] })
  })

  it('returns the claim when it cannot make the folder', async () => {
    store.setSetting('workspace.root', join(root, 'test.db'))
    await expect(work.createWorkspace({ sector: 'ref' }, by)).rejects.toThrow()
    expect(await call('work.home.list')).toEqual({ homes: [], copies: [] })
  })

  it('makes one job when the same computer races two creates', async () => {
    const results = await Promise.allSettled(['First', 'Other'].map(name => work.createWorkspace({ name, sector: 'ref' }, by)))
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(registry.listWorkspaces().filter(w => w.sector === 'ref')).toHaveLength(1)
  })

  it('makes no folder when the box is offline and still permits a job without a sector', async () => {
    work.close()
    work = startWork({ db, store, registry, homeRoute: { box: false }, environmentId: 'mini', dataDir: root }, [])
    await expect(work.createWorkspace({ name: 'Ref', sector: 'ref' }, by)).rejects.toThrow('offline')
    expect(existsSync(join(root, 'Work', 'Ref'))).toBe(false)
    expect(registry.listWorkspaces()).toEqual([])
    expect(await work.createWorkspace({ name: 'Notes' }, by)).toMatchObject({ kind: 'work', name: 'Notes' })
  })
})
