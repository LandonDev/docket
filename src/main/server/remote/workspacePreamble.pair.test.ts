import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerPush } from '@shared/contract'
import { openDb, Store } from '../db'
import { SessionRegistry } from '../sessions'
import { PROJECT_SETTINGS_DEBOUNCE_MS, ProjectSettingsSync, refusal, withoutPreambles } from './projectSettingsSync'

// A workspace's preamble on two hosts, as its design system is (workspaceDesignSystem.pair.test.ts): the Mac and the
// box (the settings home), each with its own database, registry and ProjectSettingsSync, joined by an in-memory link.
// `managed` makes the Mac a managed computer: the box answers it as index.ts does, with no preamble.

const MAC = 'env_mac'
const BOX = 'env_box'
const WS_LINK = 'wl_temp'

interface Host {
  db: ReturnType<typeof openDb>
  store: Store
  registry: SessionRegistry
  sync: ProjectSettingsSync
}

let mac: Host
let box: Host
let managed: boolean
let link: {
  id: string
  env: { id: string; name: string }
  connected: boolean
  build: { platform: string; headless?: boolean } | null
  request: <T>(method: string, params?: unknown) => Promise<T>
}

let policy: 'off' | 'follow' | 'edit' = 'edit'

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
    policy: () => policy,
    log: () => {}
  })
  return { db, store, registry, sync }
}

const boxWorkspaces = () => (managed ? withoutPreambles(box.registry.listWorkspaces()) : box.registry.listWorkspaces())
const preambleOf = (h: Host) => {
  const w = h.registry.listWorkspaces()[0]!
  return { preamble: w.preamble ?? null, enabled: w.preambleEnabled ?? true }
}

beforeEach(() => {
  managed = false
  policy = 'edit'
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
      if (method === 'workspace.list') return boxWorkspaces() as T
      if (method === 'workspace.setPreamble') return (await box.sync.setWorkspacePreamble(p.workspaceId, p.preamble, p.enabled)) as T
      throw new Error(`unexpected ${method}`)
    }
  }
  mac = host(MAC, '/Users/me/IdeaProjects/temp-code', () => [link], 'darwin', false)
  box.registry.onCatalog((kind) => {
    if (kind === 'workspaces' && link.connected) mac.sync.onPeerPush(BOX, { push: 'workspaces', workspaces: boxWorkspaces() } as ServerPush)
  })
})

afterEach(() => {
  mac.sync.close()
  box.sync.close()
  mac.db.close()
  box.db.close()
  vi.useRealTimers()
})

describe("a workspace's preamble across the pair", () => {
  it('one set on the box reaches the Mac on its push', async () => {
    vi.useFakeTimers()
    await box.sync.setWorkspacePreamble('w-env_box', 'House rules', true)
    await vi.advanceTimersByTimeAsync(PROJECT_SETTINGS_DEBOUNCE_MS + 10)
    expect(preambleOf(mac)).toEqual({ preamble: 'House rules', enabled: true })
  })

  it('one set on the Mac is written on the box first; turning it off goes the same way', async () => {
    await mac.sync.syncWith(BOX)
    await mac.sync.setWorkspacePreamble('w-env_mac', 'House rules', true)
    expect(preambleOf(box)).toEqual({ preamble: 'House rules', enabled: true })
    expect(preambleOf(mac)).toEqual({ preamble: 'House rules', enabled: true })
    await mac.sync.setWorkspacePreamble('w-env_mac', 'House rules', false)
    expect(preambleOf(box)).toEqual({ preamble: 'House rules', enabled: false })
    expect(preambleOf(mac)).toEqual({ preamble: 'House rules', enabled: false })
  })

  it('a computer that follows its settings sends no preamble to the box, nor a design system', async () => {
    await mac.sync.syncWith(BOX)
    policy = 'follow'
    await expect(mac.sync.setWorkspacePreamble('w-env_mac', 'House rules', true)).rejects.toThrow(/follow the box on this computer/)
    await expect(mac.sync.setWorkspaceDesignSystem('w-env_mac', null)).rejects.toThrow(/follow the box/)
    expect(preambleOf(box)).toEqual({ preamble: null, enabled: true })
  })

  it("the home's wins over the Mac's own on link-up", async () => {
    mac.registry.setWorkspacePreamble('w-env_mac', 'Mine', true)
    box.registry.setWorkspacePreamble('w-env_box', 'The box', true)
    await mac.sync.syncWith(BOX)
    expect(preambleOf(mac)).toEqual({ preamble: 'The box', enabled: true })
  })

  it('a box out of reach refuses the save, and nothing is written', async () => {
    await mac.sync.syncWith(BOX)
    link.connected = false
    await expect(mac.sync.setWorkspacePreamble('w-env_mac', 'House rules', true)).rejects.toThrow(refusal('temp-code', 'box'))
    expect(preambleOf(mac).preamble).toBeNull()
  })

  it('a managed computer is sent no preamble and keeps its own', async () => {
    managed = true
    mac.registry.setWorkspacePreamble('w-env_mac', 'Purdue rules', true)
    box.registry.setWorkspacePreamble('w-env_box', 'House rules', true)
    await mac.sync.syncWith(BOX)
    expect(preambleOf(mac)).toEqual({ preamble: 'Purdue rules', enabled: true })
    expect(withoutPreambles(box.registry.listWorkspaces())[0]).not.toHaveProperty('preamble')
  })
})
