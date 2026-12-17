import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClientRequestSchema } from '@shared/contract'
import type { SessionMeta } from '@shared/events'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { MoveExport, MoveImports, registerMoveModule, setMovingTo, type MoveHost } from './sessionMove'
import { limitMoveModule } from './limitMove'
import { firstRulesMoveModule } from './firstRulesMove'
import { SessionMover, handleSessionMove } from './remote/sessionMover'
import type { PeerLink } from './remote/peers'

/**
 * A thread stopped on a usage limit takes its stop with it when it moves to
 * another host (R1-S6, limitMove.ts): the row, his or spent as it was, and the
 * night's tries; a host that cannot keep them refuses the move by name; and a
 * move's freeze and the resumer's claim never overlap.
 */

/** No real harness ever boots here: a resume that got through would only be counted and recorded. */
const booted: string[] = []
vi.mock('./drivers', () => ({
  BUILT_IN_DRIVERS: {
    claude: {
      id: 'claude',
      start: async (ctx: { session: { id: string } }) => {
        booted.push(ctx.session.id)
        return { send: async () => {}, interrupt: () => {}, dispose: async () => {} }
      }
    }
  }
}))

const MAC = 'env_mac'
const BOX = 'env_box'
const ROOT = 'thread-root'
const CHILD = 'thread-child'

interface Host {
  env: string
  home: string
  data: string
  db: ReturnType<typeof openDb>
  store: Store
  registry: SessionRegistry
  move: MoveHost
  mover: SessionMover
}

let T: string
let now: number
/** The export's read of the thread's folder waits on this: a test holds it there. */
let folderRead: Promise<void> = Promise.resolve()
/** Runs before each request over the link: a test holds the transfer there. */
let onRequest: ((method: string) => Promise<void>) | null = null
let mac: Host
let box: Host

function makeHost(env: string, name: string, peer: () => Host): Host {
  const dir = join(T, name)
  const home = join(dir, 'home')
  const data = join(dir, 'data')
  mkdirSync(home, { recursive: true })
  mkdirSync(data, { recursive: true })
  const db = openDb(join(data, 'temp-code.db'))
  const store = new Store(db)
  const registry = new SessionRegistry(store)
  const move: MoveHost = {
    db,
    environmentId: env,
    dataDir: data,
    home: () => home,
    workRoot: () => home,
    pathMap: () => ({ roots: {}, prefixes: {} }),
    claudeDir: () => join(home, '.claude'),
    codexDir: () => join(home, '.codex'),
    gitDirty: async () => {
      await folderRead
      return []
    },
    forget: (ids) => store.forgetSessions(ids)
  }
  const link = {
    get env() {
      return { id: peer().env, name: peer().env, routes: [] }
    },
    connected: true,
    async request<R>(method: string, params: unknown): Promise<R> {
      await onRequest?.(method)
      const req = ClientRequestSchema.parse({ id: 'x', method, params: JSON.parse(JSON.stringify(params)) })
      const out = await handleSessionMove(req, peer().mover, { environmentId: env, kind: 'own' })
      if (!out.handled) throw new Error(`unhandled ${method}`)
      return JSON.parse(JSON.stringify(out.result ?? null)) as R
    }
  } as unknown as PeerLink
  const mover = new SessionMover({ host: move, registry, peers: { get: (id: string) => (id === peer().env ? link : undefined), all: () => [link] }, flush: () => store.flushEvents(), log: () => {} })
  return { env, home, data, db, store, registry, move, mover }
}

const project = (h: Host): string => join(h.home, 'shop')
const meta = (over: Partial<SessionMeta> & { id: string; cwd: string }): SessionMeta =>
  ({
    parentId: null,
    projectId: null,
    workspaceId: null,
    threadType: null,
    planPath: null,
    provider: 'claude',
    model: 'claude-sonnet-5-5',
    reasoning: 'medium',
    agentType: 'implementer',
    title: over.id,
    status: 'idle',
    pinned: false,
    archived: false,
    fast: false,
    ultrafast: false,
    context1m: false,
    busySince: null,
    pausedAt: null,
    frozenActiveElapsed: null,
    threadRules: null,
    permission: 'edits',
    nativeId: null,
    createdAt: 1,
    updatedAt: 1,
    ...over
  }) as SessionMeta

/** Each host a workspace at its own `shop`; the Mac also a thread and its subagent. */
function seed(scope?: 'work'): void {
  for (const h of [mac, box]) {
    mkdirSync(project(h), { recursive: true })
    h.store.insertWorkspace({ id: `ws-${h.env}`, name: 'shop', path: project(h), git: false, createdAt: 1 })
  }
  mac.store.insertSession(meta({ id: ROOT, cwd: project(mac), workspaceId: `ws-${MAC}`, ...(scope ? { scope } : {}) }))
  mac.store.insertSession(meta({ id: CHILD, parentId: ROOT, cwd: project(mac), workspaceId: `ws-${MAC}`, createdAt: 2, ...(scope ? { scope } : {}) }))
  mac.store.appendEvent(ROOT, { type: 'user-text', text: 'hello' })
  mac.store.flushEvents()
}


beforeEach(() => {
  T = realpathSync(mkdtempSync(join(tmpdir(), 'tc-move-modules-')))
  mac = makeHost(MAC, 'mac', () => box)
  box = makeHost(BOX, 'box', () => mac)
  now = Date.now()
  onRequest = null
  folderRead = Promise.resolve()
})
afterEach(async () => {
  for (const h of [mac, box]) {
    h.mover.close()
    await h.registry.close()
    h.db.close()
  }
  vi.restoreAllMocks()
  rmSync(T, { recursive: true, force: true })
})

const tries = (h: Host): number[] => (h.db.prepare(`SELECT at FROM limit_resumes WHERE root_id = ? ORDER BY at`).all(ROOT) as { at: number }[]).map((r) => r.at)

/** The Mac's thread stopped on a limit, the host's two tries of the night on file, its child his. */
function stopped(): void {
  seed()
  mac.store.putLimitStop({ sessionId: ROOT, why: 'limit', stoppedAt: now - 60_000, told: false })
  mac.store.putLimitStop({ sessionId: CHILD, why: 'cut', stoppedAt: now - 60_000, told: false, halted: true })
  mac.store.addLimitResume(ROOT, now - 3_600_000)
  mac.store.addLimitResume(ROOT, now - 1_800_000)
  mac.store.putLimitHeard([ROOT, CHILD], now - 7_200_000)
  mac.registry.resumer.reload([ROOT, CHILD])
}

describe('a stopped thread moved to another host', () => {
  beforeEach(() => {
    for (const h of [mac, box]) registerMoveModule(h.db, limitMoveModule())
  })

  it('takes its stop, his mark and its tries with it, and leaves none behind', async () => {
    stopped()
    await mac.mover.move({ sessionId: ROOT, to: BOX })
    expect(box.store.listLimitStops().map((r) => [r.sessionId, r.why, !!r.halted])).toEqual([
      // Lands his: no host resumes a thread across a move (R4-S1).
      [ROOT, 'limit', true],
      [CHILD, 'cut', true]
    ])
    expect(tries(box)).toEqual([now - 3_600_000, now - 1_800_000])
    expect(box.store.limitHeardAt(CHILD)).toBe(now - 7_200_000)
    // The resumer there has them; the one here has let them go.
    expect(box.registry.resumer.list().map((r) => r.sessionId).sort()).toEqual([CHILD, ROOT].sort())
    // The tries count there as they did here.
    expect(box.registry.resumer.made(ROOT)).toBe(2)
    expect(mac.store.listLimitStops()).toEqual([])
    expect(tries(mac)).toEqual([])
    expect(mac.registry.resumer.list()).toEqual([])
  })

  it('a host that cannot keep them refuses the move by name, and the source keeps everything', async () => {
    stopped()
    const exp = await MoveExport.build(mac.move, ROOT, 'm1', BOX)
    expect(Object.keys(exp.manifest.modules ?? {})).toEqual(['usage-limit'])
    const older = { ...box.move, db: box.db }
    // A host whose build has move modules but not this one.
    registerMoveModule(box.db, { id: 'usage-limit' })
    await expect(new MoveImports(older).begin(exp.manifest)).rejects.toThrow("this host cannot take the thread's usage-limit rows")
    expect(mac.store.listLimitStops()).toHaveLength(2)
    expect(tries(mac)).toHaveLength(2)
  })

  it('a thread with no stop carries nothing, so an older host still takes it', async () => {
    seed()
    const exp = await MoveExport.build(mac.move, ROOT, 'm1', BOX)
    expect(exp.manifest.modules).toBeUndefined()
  })
})

describe('a move and a host resume never overlap', () => {
  it('a thread frozen for a move is claimed by no resume: no try is counted against it', async () => {
    seed()
    mac.registry.limitClock = () => now
    // A turn the provider cut: the host owes it a resume once its clock runs.
    mac.registry.append(ROOT, { type: 'error', message: 'API Error: Connection error. fetch failed' })
    await new Promise((r) => setTimeout(r, 100))
    expect(mac.registry.resumer.owes(ROOT)).toBe(true)
    setMovingTo(mac.db, [ROOT, CHILD], BOX, 'm1')
    now += 3_600_000
    await mac.registry.resumer.tick()
    expect(tries(mac)).toEqual([])
    expect(booted).toEqual([])
    expect(mac.registry.resumer.list().map((r) => r.sessionId)).toEqual([ROOT])
  })
})

describe('his Stop while the thread is on its way (R2-S2)', () => {
  beforeEach(() => {
    for (const h of [mac, box]) registerMoveModule(h.db, limitMoveModule())
  })

  for (const way of ['push', 'pull'] as const) {
    it(`a Stop after the copy was taken withdraws the move: it stays here, stopped, and nothing lands there (${way})`, async () => {
      stopped()
      // Owed until now: the copy says owed.
      mac.store.putLimitStop({ sessionId: ROOT, why: 'limit', stoppedAt: now - 60_000, told: false })
      mac.registry.resumer.reload([ROOT])
      let release: () => void = () => {}
      const held = new Promise<void>((resolve) => (release = resolve))
      const at = way === 'push' ? 'session.import.commit' : 'session.export.commit'
      onRequest = async (method) => {
        if (method === at) await held
      }
      const moving = way === 'push' ? mac.mover.move({ sessionId: ROOT, to: BOX }) : box.mover.move({ sessionId: ROOT, from: MAC, to: BOX })
      await new Promise((r) => setTimeout(r, 50))
      // He presses Stop on the source while the link is held; it is answered.
      await mac.registry.interrupt(ROOT)
      release()
      await expect(moving).rejects.toThrow('stopped while it moved')
      expect(box.store.getSession(ROOT)).toBeNull()
      expect(mac.store.movingTo(ROOT)).toBeFalsy()
      expect(mac.store.listLimitStops().find((r) => r.sessionId === ROOT)?.halted).toBe(true)
      expect(box.registry.resumer.list()).toEqual([])
    })
  }
})

describe('his Stop at the other edges of a move (R3-S2)', () => {
  beforeEach(() => {
    for (const h of [mac, box]) registerMoveModule(h.db, limitMoveModule())
  })

  it('a Stop while the export reads the folder withdraws the move: the copy taken before it would not know', async () => {
    stopped()
    mac.store.putLimitStop({ sessionId: ROOT, why: 'limit', stoppedAt: now - 60_000, told: false })
    mac.registry.resumer.reload([ROOT])
    let read: () => void = () => {}
    folderRead = new Promise((resolve) => (read = resolve))
    const moving = mac.mover.move({ sessionId: ROOT, to: BOX })
    await new Promise((r) => setTimeout(r, 50))
    await mac.registry.stopRun(ROOT, { person: true })
    read()
    await expect(moving).rejects.toThrow('stopped while it moved')
    expect(box.store.getSession(ROOT)).toBeNull()
    expect(mac.store.listLimitStops().find((r) => r.sessionId === ROOT)?.halted).toBe(true)
  })

  it('a Stop that reaches the tombstone sends nothing on: the landing is his anyway, and no old Stop can be replayed on a later turn (R4-S2)', async () => {
    stopped()
    mac.store.putLimitStop({ sessionId: ROOT, why: 'limit', stoppedAt: now - 60_000, told: false })
    mac.registry.resumer.reload([ROOT])
    const sent: string[] = []
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    onRequest = async (method) => {
      sent.push(method)
      if (method === 'session.import.release') await held
    }
    const moving = mac.mover.move({ sessionId: ROOT, to: BOX })
    await new Promise((r) => setTimeout(r, 80))
    expect(mac.store.getSession(ROOT)).toBeNull()
    // Answered, never refused, and nothing goes on the link for it.
    await mac.registry.stopRun(ROOT, { person: true })
    release()
    await moving
    await new Promise((r) => setTimeout(r, 20))
    expect(sent.filter((m) => !m.startsWith('session.import'))).toEqual([])
    expect(box.registry.resumer.rowOf(ROOT)?.halted).toBe(true)
    expect(box.registry.resumesItself(ROOT)).toBe(false)
  })

})

describe('a thread that moved is never resumed by itself where it lands (R4-S1)', () => {
  beforeEach(() => {
    for (const h of [mac, box]) registerMoveModule(h.db, limitMoveModule())
  })

  for (const way of ['push', 'pull'] as const) {
    it(`an owed stop lands his, and its row says Continue goes on (${way})`, async () => {
      seed()
      mac.registry.limitClock = () => now
      // A turn the provider cut: owed a resume here.
      mac.registry.append(ROOT, { type: 'error', message: 'API Error: Connection error. fetch failed' })
      await new Promise((r) => setTimeout(r, 100))
      expect(mac.registry.resumesItself(ROOT)).toBe(true)
      if (way === 'push') await mac.mover.move({ sessionId: ROOT, to: BOX })
      else await box.mover.move({ sessionId: ROOT, from: MAC, to: BOX })
      expect(box.registry.resumer.rowOf(ROOT)?.halted).toBe(true)
      expect(box.registry.resumesItself(ROOT)).toBe(false)
      expect(box.store.eventsAfter(ROOT, 0).some((r) => r.event.type === 'notice' && r.event.message.includes('Continue goes on'))).toBe(true)
    })
  }
})

describe("the first message's rules a thread is owed, moved", () => {
  it('R39-S6: they ride their own move module, so a host that cannot keep them refuses the move by name, and the source keeps them', async () => {
    registerMoveModule(mac.db, firstRulesMoveModule())
    seed()
    mac.store.setOwesFirst(ROOT, true)
    const exp = await MoveExport.build(mac.move, ROOT, 'm1', BOX)
    expect(Object.keys(exp.manifest.modules ?? {})).toEqual(['first-rules'])
    await expect(new MoveImports({ ...box.move, db: box.db }).begin(exp.manifest)).rejects.toThrow("this host cannot take the thread's first-rules rows")
    expect(mac.store.owesFirst(ROOT)).toBe(true)
  })

  it('a host that keeps them takes them', async () => {
    for (const h of [mac, box]) registerMoveModule(h.db, firstRulesMoveModule())
    seed()
    mac.store.setOwesFirst(ROOT, true)
    await mac.mover.move({ sessionId: ROOT, to: BOX })
    expect(box.store.owesFirst(ROOT)).toBe(true)
  })
})
