import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerPush } from '@shared/contract'
import type { DesignSystem } from '@shared/designSystem'
import { openDb, Store } from '../db'
import { SessionRegistry } from '../sessions'
import { PROJECT_SETTINGS_DEBOUNCE_MS, ProjectSettingsSync, refusal, unheard } from './projectSettingsSync'

// A workspace's design system on two hosts, as its name is (workspaceRename.pair.test.ts): the Mac and the box
// (the settings home), each with its own database, registry and ProjectSettingsSync, joined by an in-memory link.

const MAC = 'env_mac'
const BOX = 'env_box'
const WS_LINK = 'wl_temp'

const KOBRA: DesignSystem = { name: 'Kobra on Base UI', docs: ['docs/DESIGN.md'], addon: 'kobra', preview: 'bun run ui:preview', sizes: [], themes: [] }
const HEROUI: DesignSystem = { name: 'HeroUI', docs: [], sizes: [], themes: [] }

interface Host {
  db: ReturnType<typeof openDb>
  store: Store
  registry: SessionRegistry
  sync: ProjectSettingsSync
  /** each `workspaces` push this host's windows saw */
  pushes: number
}

let mac: Host
let box: Host
let link: {
  id: string
  env: { id: string; name: string }
  connected: boolean
  build: { platform: string; headless?: boolean } | null
  request: <T>(method: string, params?: unknown) => Promise<T>
}

function host(id: string, path: string, peers: () => unknown[], platform: string, headless: boolean): Host {
  const db = openDb(':memory:')
  const store = new Store(db)
  store.insertWorkspace({ id: `w-${id}`, name: 'temp-code', path, git: true, createdAt: 1 })
  store.setWorkspaceLink(`w-${id}`, WS_LINK)
  const registry = new SessionRegistry(store)
  const sync = new ProjectSettingsSync({
    environmentId: id,
    platform,
    headless,
    registry,
    store,
    peers: { get: (p: string) => peers().find((l: any) => l.id === p), all: peers } as never,
    log: () => {}
  })
  return { db, store, registry, sync, pushes: 0 }
}

const designOf = (h: Host): DesignSystem | null => h.registry.listWorkspaces()[0]?.designSystem ?? null

beforeEach(() => {
  box = host(BOX, '/srv/agents/work/temp-code', () => [], 'linux', true)
  link = {
    id: BOX,
    env: { id: BOX, name: 'box' },
    connected: true,
    build: { platform: 'linux', headless: true },
    async request<T>(method: string, params?: unknown): Promise<T> {
      if (!link.connected) throw new Error('box is not connected')
      const p = (params ?? {}) as Record<string, any>
      if (method === 'project.list') return box.registry.listProjects() as T
      if (method === 'workspace.list') return box.registry.listWorkspaces() as T
      // The box's own handler: its sync writes it there, the home.
      if (method === 'workspace.setDesignSystem') return (await box.sync.setWorkspaceDesignSystem(p.workspaceId, p.designSystem)) as T
      throw new Error(`unexpected ${method}`)
    }
  }
  mac = host(MAC, '/Users/me/IdeaProjects/temp-code', () => [link], 'darwin', false)
  box.registry.onCatalog((kind) => {
    if (kind !== 'workspaces') return
    box.pushes++
    if (link.connected) mac.sync.onPeerPush(BOX, { push: 'workspaces', workspaces: box.registry.listWorkspaces() } as ServerPush)
  })
  mac.registry.onCatalog((kind) => void (kind === 'workspaces' && mac.pushes++))
})

afterEach(() => {
  mac.sync.close()
  box.sync.close()
  mac.db.close()
  box.db.close()
  vi.useRealTimers()
})

describe("a workspace's design system across the pair", () => {
  it('one set on the box reaches the Mac on its push', async () => {
    vi.useFakeTimers()
    await box.sync.setWorkspaceDesignSystem('w-env_box', KOBRA)
    await vi.advanceTimersByTimeAsync(PROJECT_SETTINGS_DEBOUNCE_MS + 10)
    expect(designOf(box)).toEqual(KOBRA)
    expect(designOf(mac)).toEqual(KOBRA)
    expect(mac.pushes).toBe(1)
  })

  it('one set on the Mac is written on the box first, and both read it after the one call; a clear goes the same way', async () => {
    await mac.sync.syncWith(BOX)
    await mac.sync.setWorkspaceDesignSystem('w-env_mac', KOBRA)
    expect(designOf(box)).toEqual(KOBRA)
    expect(designOf(mac)).toEqual(KOBRA)
    await mac.sync.setWorkspaceDesignSystem('w-env_mac', null)
    expect(designOf(box)).toBeNull()
    expect(designOf(mac)).toBeNull()
  })

  it("one set on the Mac before the box's first catalog arrives still goes to the box: the home is asked, never guessed", async () => {
    // No pull has run: the Mac has heard nothing of the box's workspaces.
    await mac.sync.setWorkspaceDesignSystem('w-env_mac', KOBRA)
    expect(designOf(box)).toEqual(KOBRA)
    expect(designOf(mac)).toEqual(KOBRA)
    // The first pull finds the home holding what he saved.
    await mac.sync.syncWith(BOX)
    expect(designOf(mac)).toEqual(KOBRA)
  })

  it('a box in reach that will not say which workspaces it holds refuses the save, and nothing is written', async () => {
    const request = link.request
    link.request = (async (method: string, params?: unknown) => {
      if (method === 'workspace.list') throw new Error('busy')
      return request(method, params)
    }) as typeof link.request
    await expect(mac.sync.setWorkspaceDesignSystem('w-env_mac', KOBRA)).rejects.toThrow(unheard('temp-code', 'box'))
    expect(designOf(mac)).toBeNull()
    expect(designOf(box)).toBeNull()
  })

  it("the home's wins over the Mac's own on link-up, and the same one pushes nothing", async () => {
    mac.registry.setWorkspaceDesignSystem('w-env_mac', HEROUI)
    box.registry.setWorkspaceDesignSystem('w-env_box', KOBRA)
    await mac.sync.syncWith(BOX)
    expect(designOf(mac)).toEqual(KOBRA)
    const before = mac.pushes
    await mac.sync.syncWith(BOX)
    expect(mac.pushes).toBe(before)
  })

  it('with the box out of reach the Mac refuses, and nothing is written', async () => {
    await mac.sync.syncWith(BOX)
    link.connected = false
    await expect(mac.sync.setWorkspaceDesignSystem('w-env_mac', KOBRA)).rejects.toThrow(refusal('temp-code', 'box'))
    expect(designOf(mac)).toBeNull()
    expect(designOf(box)).toBeNull()
  })

  it('an unlinked workspace, or a Work one, is written here alone and follows nothing', async () => {
    mac.store.setWorkspaceLink('w-env_mac', null)
    await mac.sync.syncWith(BOX)
    await mac.sync.setWorkspaceDesignSystem('w-env_mac', HEROUI)
    expect(designOf(mac)).toEqual(HEROUI)
    expect(designOf(box)).toBeNull()

    mac.store.setWorkspaceLink('w-env_mac', WS_LINK)
    mac.db.prepare(`UPDATE workspaces SET kind = 'work' WHERE id = 'w-env_mac'`).run()
    box.registry.setWorkspaceDesignSystem('w-env_box', KOBRA)
    await mac.sync.syncWith(BOX)
    expect(designOf(mac)).toEqual(HEROUI)
    await mac.sync.setWorkspaceDesignSystem('w-env_mac', null)
    expect(designOf(mac)).toBeNull()
    expect(designOf(box)).toEqual(KOBRA)
  })
})

describe('SessionRegistry.setWorkspaceDesignSystem', () => {
  it('keeps the setting on the row, pushes only a change, and refuses an unknown workspace', () => {
    box.registry.setWorkspaceDesignSystem('w-env_box', KOBRA)
    expect(box.pushes).toBe(1)
    box.registry.setWorkspaceDesignSystem('w-env_box', { ...KOBRA })
    expect(box.pushes).toBe(1)
    // A fresh read of the database reads it back; an unreadable row reads as none.
    expect(new Store(box.db).listWorkspaces()[0]!.designSystem).toEqual(KOBRA)
    box.db.prepare(`UPDATE workspaces SET design_system = '{"name":' WHERE id = 'w-env_box'`).run()
    expect(new Store(box.db).listWorkspaces()[0]).not.toHaveProperty('designSystem')
    expect(() => box.registry.setWorkspaceDesignSystem('w-none', null)).toThrow('unknown workspace: w-none')
  })
})
