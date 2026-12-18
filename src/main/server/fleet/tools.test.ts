import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { WORK_SETTING_KEY } from '@shared/work'
import { appListFleetThreads, appReadThread, appSearchThreads, setAppFleet } from '../apptools'
import { openDb, Store } from '../db'
import type { DriverCtx, DriverHandle } from '../drivers/types'
import { cancelMirrors, cappedThreadDigest } from '../mirror'
import { SessionRegistry } from '../sessions'
import { scopeFactsOf, workspaceOfSession } from '../work/scope'
import { FleetThreads, type FleetPeer } from './threads'

/**
 * The thread tools across his computers (lane N2), on two real registries: a "Mac" whose thread asks, and a "box"
 * that answers through FleetThreads as it would over the link. What a code thread and a Work thread may list, search
 * and read of the box's threads, and a given computer turned away.
 */

vi.mock('../drivers', () => {
  const fake = (id: string) => ({
    id,
    start: async (ctx: DriverCtx): Promise<DriverHandle> => ({
      confirmsSteers: true,
      send: async () => ctx.emit({ type: 'status', status: 'running' } as AgentEvent),
      interrupt: () => {},
      alive: () => true,
      dispose: async () => {}
    })
  })
  return { BUILT_IN_DRIVERS: { claude: fake('claude'), codex: fake('codex'), muse: fake('muse'), cursor: fake('cursor') } }
})

const BOX = 'env_boxboxboxboxboxboxboxbox'.slice(0, 26)
const MAC = 'env_macmacmacmacmacmacmacmac'.slice(0, 26)

interface Host {
  root: string
  db: ReturnType<typeof openDb>
  store: Store
  reg: SessionRegistry
}

const hosts: Host[] = []
function host(): Host {
  const root = mkdtempSync(join(tmpdir(), 'tc-fleet-'))
  const db = openDb(join(root, 'test.db'))
  const store = new Store(db)
  store.setSetting('workspace.root', root)
  store.setSetting(WORK_SETTING_KEY, JSON.stringify({ enabled: true }))
  const h = { root, db, store, reg: new SessionRegistry(store) }
  hosts.push(h)
  return h
}

function fleetOf(h: Host, envId: string, over: Partial<ConstructorParameters<typeof FleetThreads>[0]> = {}): FleetThreads {
  return new FleetThreads({
    environmentId: envId,
    hostName: (id) => (id === BOX ? 'The box' : id === MAC ? 'Mac' : id),
    sessions: () => h.reg.list(),
    session: (id) => h.reg.get(id) ?? null,
    facts: () => ({ ...scopeFactsOf(h.reg), host: envId }),
    pull: () => null,
    projectLinkId: (id) => (id ? (h.reg.getProject(id)?.linkId ?? null) : null),
    search: async (query, sessionIds) => (await h.store.searchEvents({ query, sessionIds, perThread: true, limit: 20 })).hits,
    digest: (meta) => ({ digest: cappedThreadDigest(h.reg, meta) }),
    selfTarget: () => 'box',
    call: async () => {
      throw new Error('not reached')
    },
    workspaceOf: (s) => {
      const w = workspaceOfSession(scopeFactsOf(h.reg), s)
      return w ? { id: w.id, linkId: w.linkId ?? null } : null
    },
    sectorOf: (s) => workspaceOfSession(scopeFactsOf(h.reg), s)?.sector ?? null,
    ...over
  })
}

async function work(h: Host, name: string): Promise<string> {
  const path = join(h.root, 'Work', name)
  mkdirSync(path, { recursive: true })
  return (await h.reg.createWorkspace(path, name, { kind: 'work', sector: name })).id
}
async function code(h: Host): Promise<string> {
  const path = join(h.root, 'repo')
  mkdirSync(path, { recursive: true })
  const w = await h.reg.createWorkspace(path)
  return (await h.reg.createProject(w.id, 'main', 'local')).id
}

let mac: Host
let box: Host
let macThreads: { code: SessionMeta; purdue: SessionMeta; hypixel: SessionMeta }
let boxThreads: { code: SessionMeta; purdue: SessionMeta }
let peerKind: FleetPeer['kind']

beforeEach(async () => {
  mac = host()
  box = host()
  peerKind = 'own'
  const boxFleet = fleetOf(box, BOX, { peers: () => [{ id: MAC, name: 'Mac', kind: peerKind, online: true }] })
  // The Mac's ask goes up its link, where the box serves it with the Mac as the socket it came on.
  setAppFleet(fleetOf(mac, MAC, { box: () => BOX, call: async <T,>(_env: string, caller: Parameters<FleetThreads['serve']>[0], args: Parameters<FleetThreads['serve']>[1]) => (await boxFleet.serve(caller, args, MAC)) as T }))
  macThreads = {
    code: await mac.reg.create({ threadType: 'chat', projectId: await code(mac), title: 'Mac code' }),
    purdue: await mac.reg.create({ threadType: 'chat', workspaceId: await work(mac, 'purdue'), title: 'Mac Purdue' }),
    hypixel: await mac.reg.create({ threadType: 'chat', workspaceId: await work(mac, 'hypixel'), title: 'Mac Hypixel' })
  }
  boxThreads = {
    code: await box.reg.startWith({ threadType: 'chat', projectId: await code(box), title: 'Box build' }, 'the quarterly budget build'),
    purdue: await box.reg.startWith({ threadType: 'chat', workspaceId: await work(box, 'purdue'), title: 'Purdue budget' }, 'the quarterly budget for esports')
  }
  box.store.flushEvents()
})

afterEach(async () => {
  setAppFleet(null)
  cancelMirrors()
  for (const h of hosts.splice(0)) {
    await h.reg.close()
    h.db.close()
    rmSync(h.root, { recursive: true, force: true })
  }
})

const ids = (rows: unknown): string[] => (rows as { threadId: string }[]).map((r) => r.threadId)

describe("a code thread on one computer and the box's threads", () => {
  it("lists the box's code threads with their computer, and no Work job's", async () => {
    const a = await appListFleetThreads(mac.reg, macThreads.code, true)
    expect(ids(a.threads)).toContain(`${BOX}:${boxThreads.code.id}`)
    expect(ids(a.threads)).not.toContain(`${BOX}:${boxThreads.purdue.id}`)
    expect((a.threads as Record<string, unknown>[]).find((r) => r.threadId === `${BOX}:${boxThreads.code.id}`)).toMatchObject({ computer: 'The box', title: 'Box build' })
  })

  it("cannot search or read a Work job's threads there", async () => {
    const found = await appSearchThreads(mac.reg, macThreads.code, 'quarterly')
    expect(ids(found.hits)).toEqual([`${BOX}:${boxThreads.code.id}`])
    expect(await appReadThread(mac.reg, `${BOX}:${boxThreads.purdue.id}`, macThreads.code)).toMatch(/^refused: no thread/)
    expect(await appReadThread(mac.reg, `${BOX}:${boxThreads.code.id}`, macThreads.code)).toContain('the quarterly budget build')
  })
})

describe("a Work thread and the box's threads", () => {
  it("lists, searches and reads its own job's threads there alone", async () => {
    const a = await appListFleetThreads(mac.reg, macThreads.purdue, true)
    expect(ids(a.threads).filter((id) => id.startsWith(BOX))).toEqual([`${BOX}:${boxThreads.purdue.id}`])
    const found = await appSearchThreads(mac.reg, macThreads.purdue, 'quarterly')
    expect(ids(found.hits)).toEqual([`${BOX}:${boxThreads.purdue.id}`])
    expect(await appReadThread(mac.reg, `${BOX}:${boxThreads.purdue.id}`, macThreads.purdue)).toContain('esports')
    expect(await appReadThread(mac.reg, `${BOX}:${boxThreads.code.id}`, macThreads.purdue)).toMatch(/^refused: /)
  })

  it("sees nothing of another job's", async () => {
    const a = await appListFleetThreads(mac.reg, macThreads.hypixel, true)
    expect(ids(a.threads).filter((id) => id.startsWith(BOX))).toEqual([])
    expect(ids((await appSearchThreads(mac.reg, macThreads.hypixel, 'quarterly')).hits)).toEqual([])
    expect(await appReadThread(mac.reg, `${BOX}:${boxThreads.purdue.id}`, macThreads.hypixel)).toMatch(/^refused: /)
  })
})

describe('a given or managed computer', () => {
  it.each(['given', 'managed', 'admin'] as const)('as %s sees none of it', async (kind) => {
    peerKind = kind
    const a = await appListFleetThreads(mac.reg, macThreads.code, true)
    expect(ids(a.threads).filter((id) => id.startsWith(BOX))).toEqual([])
    expect(a.notReached).toEqual([expect.stringMatching(/^refused: /)])
    expect(await appReadThread(mac.reg, `${BOX}:${boxThreads.code.id}`, macThreads.code)).toMatch(/^refused: /)
  })
})

it('reads proposal rows through the bound box, never for a given computer', async () => {
  const boxFleet = fleetOf(box, BOX, { peers: () => [{ id: MAC, name: 'Mac', kind: peerKind, online: true }] })
  const reader = fleetOf(mac, MAC, {
    box: () => BOX, selfTarget: () => 'own',
    call: async <T,>(_env: string, caller: Parameters<FleetThreads['serve']>[0], args: Parameters<FleetThreads['serve']>[1]) =>
      (await boxFleet.serve(caller, args, MAC)) as T
  })
  const result = await reader.proposalRows(macThreads.code)
  expect(result.hosts.map(h => h.host)).toEqual([BOX, MAC])
  expect(result.hosts[0].workspaces[0]).not.toHaveProperty('preamble')
  await expect(reader.proposalRows(macThreads.purdue)).rejects.toThrow('refused')
  peerKind = 'given'
  await expect(reader.proposalRows(macThreads.code)).rejects.toThrow('refused')
})
