import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ClientRequestSchema, type ClientRequest, type ServerPush } from '@shared/contract'
import type { SessionMoveResult } from '@shared/contract-session-move'
import { HOST_FEATURES } from '@shared/capabilities'
import { PROJECT_MOVE_FEATURE } from '@shared/moveFeature'
import type { ComputerKind } from '@shared/computerKind'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { moveRefusal, moveTermsHere, type MoveAsker } from '@shared/moving'
import { openDb, Store } from './db'
import { SessionRegistry } from './sessions'
import { landingCandidates, matchForm, type MoveHost } from './sessionMove'
import { RELAY_PREFIX, SessionMover, handleSessionMove, onMovePeerPush, settleStep, type MoveLink } from './remote/sessionMover'

// Lane N5: a thread moves between any two of his computers through the box, which carries the parts and keeps none;
// mayAct's move row is asked on the box for both ends and by each end of itself.

const BOX = 'env_box'
const ROOT = 'thread-root'

interface Host {
  env: string
  name: string
  kind: ComputerKind | 'box'
  home: string
  work: string
  db: ReturnType<typeof openDb>
  store: Store
  registry: SessionRegistry
  mover: SessionMover
  /** Askers this computer turned on (the giver's switch). */
  opened: Set<string>
  features: readonly string[]
}

let T: string
let hosts: Map<string, Host>
/** Methods whose answer is lost on the way back to the box: the call runs, the box hears a timeout. */
let loseAnswer: Set<string>
/** What the other computer's facts say of the thread's folder; null when it sent none. */
let holds: boolean | null = null
/** Computers out of the box's reach. */
let down: Set<string>

const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null)) as T

/** A computer's main process answering the box's peer.call, through the real handler (onMovePeerPush), replies reassembled. */
function peerCallLink(h: Host, carrier: (id: string) => boolean): MoveLink {
  let next = 0
  return {
    env: { name: h.name },
    request<T>(method: string, params?: unknown): Promise<T> {
      if (down.has(h.env)) return Promise.reject(new Error(`host offline: ${h.env}`))
      const callId = `call-${next++}`
      return new Promise<T>((resolve, reject) => {
        const chunks: string[] = []
        const push = { push: 'peer.call', callId, method, params: wire(params), deadlineMs: 60_000 } as unknown as ServerPush
        const reply = async (m: string, p?: unknown): Promise<unknown> => {
          const r = p as { callId: string; ok: boolean; result?: unknown; error?: string; chunks?: number; index?: number; data?: string }
          if (m === 'peer.chunk') {
            chunks[r.index!] = r.data!
            return { ok: true }
          }
          if (loseAnswer.has(method)) reject(new Error(`${method} timed out`))
          else if (!r.ok) reject(new Error(r.error))
          else resolve((r.chunks ? JSON.parse(chunks.join('')) : wire(r.result)) as T)
          return { ok: true }
        }
        expect(onMovePeerPush(push, BOX, { mover: h.mover, carrier, link: () => reply, log: () => {} })).toBe(true)
      })
    }
  }
}

/** The box's listener for a computer's own requests: the asker vouched by its socket, as server/index.ts `moveAsk` does. */
function boxListener(from: Host): MoveLink {
  const box = hosts.get(BOX)!
  return {
    env: { name: 'box' },
    features: box.features,
    async request<T>(method: string, params?: unknown): Promise<T> {
      const req = ClientRequestSchema.parse({ id: 'x', method, params: wire(params) }) as ClientRequest & { params: Record<string, unknown> }
      const asker: MoveAsker = { environmentId: from.env, kind: from.kind === 'box' ? 'giver' : from.kind }
      let moveAsker: MoveAsker | undefined
      if (req.method === 'session.move') {
        const end = (id: string) => (id === BOX ? ('box' as const) : (hosts.get(id)?.kind as ComputerKind | undefined) ?? null)
        const why = moveRefusal({ caller: asker.kind, from: end(String(req.params.from ?? BOX)), to: end(String(req.params.to)) })
        if (why) throw new Error(`forbidden: ${why}`)
        moveAsker = asker
      } else if (req.method === 'session.import.begin') moveAsker = asker
      else if (req.method === 'session.export.begin') req.params.asker = asker
      const out = await handleSessionMove(req, box.mover, moveAsker)
      if (!out.handled) throw new Error(`unhandled ${method}`)
      return wire(out.result) as T
    }
  }
}

function makeHost(env: string, name: string, kind: ComputerKind | 'box'): Host {
  const dir = join(T, name)
  const home = join(dir, 'home')
  const work = join(home, 'Docket')
  mkdirSync(work, { recursive: true })
  const db = openDb(join(dir, 'docket.db'))
  const store = new Store(db)
  const registry = new SessionRegistry(store)
  const moveHost: MoveHost = {
    db,
    environmentId: env,
    projectMoves: id => !!hosts.get(env)?.features.includes(PROJECT_MOVE_FEATURE) && !!hosts.get(id)?.features.includes(PROJECT_MOVE_FEATURE),
    peerName: id => hosts.get(id)?.name ?? id,
    plainFolder: id => registry.plainFolderOf(id),
    holdsProject: async () => holds,
    dataDir: dir,
    home: () => home,
    workRoot: () => work,
    pathMap: () => ({ roots: {}, prefixes: {} }),
    claudeDir: () => join(home, '.claude'),
    codexDir: () => join(home, '.codex'),
    forget: (ids) => store.forgetSessions(ids)
  }
  const features: Host['features'] = HOST_FEATURES
  const h = { env, name, kind, home, work, db, store, registry, features, opened: new Set<string>() } as Host
  const isBox = kind === 'box'
  h.mover = new SessionMover({
    host: moveHost,
    registry,
    peers: { get: () => undefined, all: () => [] },
    // The box reaches a computer by the socket it registered; a computer reaches the box by its link alone.
    reach: (id) => {
      if (isBox) {
        const far = hosts.get(id)
        return far && !down.has(id) ? peerCallLink(far, (from) => from === BOX) : null
      }
      return id === BOX ? boxListener(h) : null
    },
    hub: () => (isBox ? null : boxListener(h)),
    store,
    terms: (asker) => moveTermsHere({ asker, self: kind, turnedOn: !!asker.environmentId && h.opened.has(asker.environmentId) }),
    flush: () => store.flushEvents(),
    log: () => {}
  })
  hosts.set(env, h)
  return h
}

const meta = (over: Partial<SessionMeta> & { id: string; cwd: string }): SessionMeta => ({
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
})

const shop = (h: Host): string => join(h.work, 'shop')

/** A workspace `shop` under the computer's work root; with a thread at rest on it when `thread`. */
function seed(h: Host, thread = false): void {
  mkdirSync(shop(h), { recursive: true })
  h.store.insertWorkspace({ id: `ws-${h.name}`, name: 'shop', path: shop(h), git: false, createdAt: 1 })
  if (!thread) return
  h.store.insertSession(meta({ id: ROOT, cwd: shop(h), workspaceId: `ws-${h.name}` }))
  for (const e of [{ type: 'user-text', text: 'fix the cart' }, { type: 'assistant-text', text: 'done', delta: false }, { type: 'turn-complete', costUsd: 0 }] as AgentEvent[])
    h.store.appendEvent(ROOT, e)
  h.store.flushEvents()
}

const row = (h: Host, id = ROOT): { moved_to: string | null; moving_from: string | null; archived: number; cwd: string } | undefined =>
  h.db.prepare(`SELECT moved_to, moving_from, archived, cwd FROM sessions WHERE id = ?`).get(id) as never
const relays = (h: Host): number => h.store.settingsWithPrefix(RELAY_PREFIX).size

let giver: Host
let mini: Host
let pc: Host
let purdue: Host
let box: Host

beforeEach(() => {
  T = realpathSync(mkdtempSync(join(tmpdir(), 'tc-move-anywhere-')))
  hosts = new Map()
  loseAnswer = new Set()
  down = new Set()
  box = makeHost(BOX, 'box', 'box')
  giver = makeHost('env_giver', 'giver', 'giver')
  mini = makeHost('env_mini', 'mini', 'own')
  pc = makeHost('env_pc', 'pc', 'own')
  purdue = makeHost('env_purdue', 'purdue', 'managed')
})

afterEach(async () => {
  for (const h of hosts.values()) {
    h.mover.close()
    await h.registry.close()
    h.db.close()
  }
  rmSync(T, { recursive: true, force: true })
})

describe('a move between two computers, through the box', () => {
  it.each(['source', 'destination'])('checks the stored project mark even when the registry missed it and the %s has no project offer', async end => {
    seed(mini, true)
    seed(pc)
    const mark = { by: 'thread', host: mini.env, workspaceId: 'job', projectSector: 'purdue' }
    // A registry that saw the thread before its stored mark would otherwise let it through.
    expect(mini.store.getSession(ROOT)?.linkFrom).toBeUndefined()
    mini.db.prepare('UPDATE sessions SET link_from = ? WHERE id = ?').run(JSON.stringify(mark), ROOT)
    const older = end === 'source' ? mini : pc
    older.features = HOST_FEATURES.filter(feature => feature !== PROJECT_MOVE_FEATURE)
    const move = () => mini.mover.move({ sessionId: ROOT, to: pc.env })
    await expect(move()).rejects.toThrow(/Both computers must be able to run a job's threads in its repos/)
    expect(row(mini)).toMatchObject({ moved_to: null, archived: 0 })
    expect(row(pc)).toBeUndefined()
    expect(relays(box)).toBe(0)
    older.features = HOST_FEATURES
    // Support alone is not authority to install a raw stamp without its live grant.
    await expect(move()).rejects.toThrow(/verify the project/)
    expect(row(pc)).toBeUndefined()
  })

  it('keeps the press rule from a message on an owner move and refuses every tool route', async () => {
    seed(mini, true)
    seed(pc)
    seed(box)
    mini.store.insertSession(meta({ id: 'writer', cwd: shop(mini), projectPress: true }))
    mini.registry.admitThreadWrite(ROOT, 'writer')
    expect(mini.store.getSession(ROOT)?.projectPress).toBe(true)
    for (const [caller, target] of [[mini, box], [box, pc], [pc, pc], [giver, pc]]) {
      await expect(caller.mover.move({ sessionId: ROOT, from: mini.env, to: target.env, byTool: true })).rejects.toThrow(/person can move this thread/)
      expect(row(mini)).toMatchObject({ moved_to: null, archived: 0 })
      expect(row(target)).toBeUndefined()
    }
    box.features = HOST_FEATURES.filter(f => f !== PROJECT_MOVE_FEATURE)
    await expect(giver.mover.move({ sessionId: ROOT, from: mini.env, to: pc.env, byTool: true }))
      .rejects.toThrow(/Update Docket on box/)
    box.features = HOST_FEATURES
    await mini.mover.move({ sessionId: ROOT, to: pc.env })
    expect(pc.store.getSession(ROOT)).toMatchObject({ projectPress: true })
    expect(pc.store.getSession(ROOT)?.linkFrom).toBeUndefined()
  })

  it.each(['opened_repo', 'project_press'])('refuses %s by name when the receiver cannot keep the approval rule', async column => {
    seed(mini, true)
    seed(pc)
    mini.db.prepare(`UPDATE sessions SET ${column} = ? WHERE id = ?`).run(column === 'project_press' ? 1 : '{}', ROOT)
    pc.features = HOST_FEATURES.filter(f => f !== PROJECT_MOVE_FEATURE)
    await expect(mini.mover.move({ sessionId: ROOT, to: pc.env })).rejects.toThrow('Update Docket on ' + pc.name)
    expect(row(mini)).toMatchObject({ moved_to: null, archived: 0 })
    expect(row(pc)).toBeUndefined()
  })

  it.each(['source', 'destination'])('keeps a far project starter without a link when the %s is older', async end => {
    seed(mini, true)
    seed(pc)
    mini.db.prepare("UPDATE sessions SET far_starter = 'project' WHERE id = ?").run(ROOT)
    const older = end === 'source' ? mini : pc
    older.features = HOST_FEATURES.filter(feature => feature !== PROJECT_MOVE_FEATURE)
    const move = () => mini.mover.move({ sessionId: ROOT, to: pc.env })
    await expect(move()).rejects.toThrow(/Both computers must be able to run a job's threads in its repos/)
    expect(row(mini)).toMatchObject({ moved_to: null, archived: 0 })
    expect(row(pc)).toBeUndefined()
    older.features = HOST_FEATURES
    await move()
    expect(pc.store.getSession(ROOT)?.farStarter).toBe('project')
    expect(pc.store.getSession(ROOT)?.linkFrom).toBeUndefined()
  })

  it('refuses to export a delegated press requirement to a host that would discard it', async () => {
    seed(mini, true)
    seed(box)
    box.features = []
    const mark = { by: 'thread', host: mini.env, workspaceId: 'repo', projectPress: true }
    mini.db.prepare('UPDATE sessions SET link_from = ? WHERE id = ?').run(JSON.stringify(mark), ROOT)
    await expect(mini.mover.move({ sessionId: ROOT, to: BOX })).rejects.toThrow(/Both computers must be able to run a job's threads in its repos/)
    expect(row(box)).toBeUndefined()
    expect(row(mini)).toMatchObject({ moved_to: null, archived: 0 })
  })

  it('keeps the registry ban on moving marked children even when both hosts support project threads', async () => {
    seed(mini, true)
    seed(box)
    const linkFrom = { by: 'thread' as const, host: mini.env, workspaceId: 'job' }
    mini.store.insertSession(meta({ id: 'child', parentId: ROOT, cwd: shop(mini), linkFrom: { ...linkFrom, projectSector: 'purdue' } }))
    const move = () => mini.mover.move({ sessionId: ROOT, to: BOX })
    await expect(move()).rejects.toThrow(/stays on its host/)
    expect(row(box)).toBeUndefined()
    expect(row(mini, 'child')).toMatchObject({ moved_to: null, archived: 0 })
  })

  it("a move that names the folder it carries (the app's move for load) is this computer's own word about its own thread, and goes straight to the other end", async () => {
    seed(mini, true)
    seed(pc)
    const folder = '/Users/tc/work/shop/.claude/worktrees/fix'
    // Another's ask never names a folder on this computer.
    await expect(mini.mover.move({ sessionId: ROOT, to: pc.env, cwd: folder }, { environmentId: pc.env, kind: 'own' })).rejects.toThrow(/names its folder only from the computer that holds the thread/)
    // Nor does this computer name one for a thread another computer holds.
    await expect(mini.mover.move({ sessionId: ROOT, from: pc.env, to: mini.env, cwd: folder })).rejects.toThrow(/names its folder only from the computer that holds the thread/)
    // The Mac mini reaches the PC only through the box: such a move is not carried by a third computer.
    await expect(mini.mover.move({ sessionId: ROOT, to: pc.env, cwd: folder })).rejects.toThrow(/goes straight to the other computer/)
    expect(row(mini)).toMatchObject({ moved_to: null, archived: 0 })
    expect(row(pc)).toBeUndefined()
    expect(relays(box)).toBe(0)
  })

  it('Mac to Mac: the Mac mini asks its own server, the box carries the thread to the PC and keeps none of it', async () => {
    seed(mini, true)
    seed(pc)
    const result: SessionMoveResult = await mini.mover.move({ sessionId: ROOT, to: pc.env })
    expect(result).toMatchObject({ from: mini.env, to: pc.env, sessionId: ROOT, cwd: shop(pc) })
    // The PC holds the thread, live, at its own folder; the Mac mini keeps a tombstone.
    expect(row(pc)).toMatchObject({ moving_from: null, archived: 0, cwd: shop(pc) })
    expect(pc.store.eventCounts(ROOT).hot + pc.store.eventCounts(ROOT).cold).toBe(3)
    expect(row(mini)).toMatchObject({ moved_to: pc.env, archived: 1 })
    // The box carried it and holds nothing: no row, no event, no record left.
    expect(row(box)).toBeUndefined()
    expect(relays(box)).toBe(0)
  })

  it('a third computer moves a thread it holds no end of: the Mac mini sends the PC\'s thread to the giver once he turned the Mac mini on there', async () => {
    seed(pc, true)
    seed(giver)
    await expect(mini.mover.move({ sessionId: ROOT, from: pc.env, to: giver.env })).rejects.toThrow(/only once he turns that computer on here/)
    // Refused by the giver before anything moved: the PC's thread is whole and thawed.
    expect(row(pc)).toMatchObject({ moved_to: null, archived: 0 })
    expect(row(giver)).toBeUndefined()
    expect(relays(box)).toBe(0)
    giver.opened.add(mini.env)
    await mini.mover.move({ sessionId: ROOT, from: pc.env, to: giver.env })
    expect(row(giver)).toMatchObject({ moving_from: null, archived: 0, cwd: shop(giver) })
  })

  it('an own computer pulling the giver\'s thread is refused by the giver until he turned it on', async () => {
    seed(giver, true)
    seed(mini)
    await expect(mini.mover.move({ sessionId: ROOT, from: giver.env, to: mini.env })).rejects.toThrow(/forbidden: .*only once he turns that computer on here/)
    expect(row(giver)).toMatchObject({ moved_to: null, archived: 0 })
    expect(row(mini)).toBeUndefined()
  })

  it('a managed computer is never an end: the box refuses, and so does the computer itself', async () => {
    seed(giver, true)
    seed(purdue)
    await expect(giver.mover.move({ sessionId: ROOT, to: purdue.env })).rejects.toThrow(/managed computer neither gives nor takes threads/)
    expect(row(giver)).toMatchObject({ moved_to: null, archived: 0 })
    // Were the box to carry it, the managed computer judges the asker of itself.
    const asker: MoveAsker = { environmentId: giver.env, kind: 'giver' }
    expect(moveTermsHere({ asker, self: 'managed', turnedOn: false })).toMatch(/managed computer/)
    await expect(purdue.mover.importBegin({} as never, asker)).rejects.toThrow(/forbidden: a managed computer/)
  })

  it('a thread that works is refused and stays whole; nothing lands and the box keeps no record', async () => {
    seed(mini, true)
    seed(pc)
    mini.store.updateSession(ROOT, { status: 'running' })
    await expect(box.mover.move({ sessionId: ROOT, from: mini.env, to: pc.env })).rejects.toThrow(/working/)
    expect(row(mini)).toMatchObject({ moved_to: null, moving_from: null, archived: 0 })
    expect(row(pc)).toBeUndefined()
    expect(relays(box)).toBe(0)
  })

  it('a release the box sent whose answer was lost: the box keeps the record and settles it once both ends are in reach', async () => {
    seed(mini, true)
    seed(pc)
    loseAnswer.add('session.import.release')
    const result = await box.mover.move({ sessionId: ROOT, from: mini.env, to: pc.env })
    expect(result.pendingRelease).toBe(true)
    // The release ran and its answer was lost: the box cannot know, so it keeps the record.
    expect(relays(box)).toBe(1)
    loseAnswer.clear()
    down.add(pc.env)
    await box.mover.settleRelays(mini.env)
    expect(relays(box)).toBe(1)
    down.clear()
    await box.mover.settleRelays(pc.env)
    expect(relays(box)).toBe(0)
    expect(row(pc)).toMatchObject({ moving_from: null, archived: 0 })
  })

  it('a commit answer lost on the source: the box finds the tombstone and the landing is released', async () => {
    seed(mini, true)
    seed(pc)
    loseAnswer.add('session.export.commit')
    const result = await box.mover.move({ sessionId: ROOT, from: mini.env, to: pc.env })
    expect(result.to).toBe(pc.env)
    expect(row(mini)).toMatchObject({ moved_to: pc.env, archived: 1 })
    expect(row(pc)).toMatchObject({ moving_from: null, archived: 0 })
    expect(relays(box)).toBe(0)
  })

  it('a landing whose release never reached it is claimed by the settle; a freeze nobody finished thaws', async () => {
    seed(mini, true)
    seed(pc)
    // The release never arrives: the PC's landing stays hidden.
    const dropRelease = pc.mover.importRelease.bind(pc.mover)
    pc.mover.importRelease = () => {
      throw new Error('session.import.release timed out')
    }
    const result = await box.mover.move({ sessionId: ROOT, from: mini.env, to: pc.env })
    expect(result.pendingRelease).toBe(true)
    expect(row(pc)).toMatchObject({ moving_from: mini.env })
    pc.mover.importRelease = dropRelease
    await box.mover.settleRelays(pc.env)
    expect(row(pc)).toMatchObject({ moving_from: null, archived: 0 })
    expect(relays(box)).toBe(0)
  })
})

describe('the box\'s calls on a computer', () => {
  it.each(['pull', 'relay'])('rejects a %s when the export names another source', async route => {
    seed(mini, true)
    const target = route === 'pull' ? box : pc
    seed(target)
    const begin = mini.mover.exportBegin.bind(mini.mover)
    mini.mover.exportBegin = async params => ({ ...await begin(params), from: giver.env })
    await expect(box.mover.move({ sessionId: ROOT, from: mini.env, to: target.env })).rejects.toThrow(/did not answer|not asked for/)
    expect(row(mini)).toMatchObject({ moved_to: null, archived: 0 })
    expect(row(target)).toBeUndefined()
    expect(relays(box)).toBe(0)
  })

  it('checks the direct socket and the registered relay source independently of the supplied asker', async () => {
    seed(mini, true)
    seed(pc)
    seed(box)
    const manifest = await mini.mover.exportBegin({ sessionId: ROOT, moveId: 'bound', to: pc.env })
    const asker = { environmentId: mini.env, kind: 'own' as const }
    const forged = { manifest: { ...manifest, to: BOX }, relaySource: mini.env, asker }
    await expect(boxListener(pc).request('session.import.begin', forged)).rejects.toThrow(/source does not match/)
    const request = ClientRequestSchema.parse({ id: '1', method: 'session.import.begin', params: forged })
    await expect(handleSessionMove(request, box.mover)).rejects.toThrow(/source does not match/)
    const receiver = peerCallLink(pc, from => from === BOX)
    await expect(receiver.request('session.import.begin', { manifest, asker, relaySource: giver.env })).rejects.toThrow(/source does not match/)
    await expect(receiver.request('session.import.begin', { manifest, asker })).rejects.toThrow(/source does not match/)
    expect(row(pc)).toBeUndefined()
    expect(row(box)).toBeUndefined()
  })

  it('a thread that works in a folder of repos stays, whole and startable, and the words say whether the other computer has the folder', async () => {
    seed(box, true)
    box.store.setSetting(`thread-plain-folder:${ROOT}`, '1')
    const project = await box.registry.createProject('ws-box', 'Alpha', 'local')
    box.registry.linkCatalog({ workspaces: [], projects: [{ id: project.id, linkId: 'pl_client' }] })
    for (const [has, said] of [[true, `${mini.name} has that folder too: start a thread there to go on`], [false, `${mini.name} has no copy of that folder`], [null, `whether ${mini.name} has that folder is not known now`]] as const) {
      holds = has
      await expect(box.mover.move({ sessionId: ROOT, to: mini.env })).rejects.toThrow(`it works in the folder shop itself, with no branch of its own for a move to carry; ${said}`)
      expect(row(box)).toMatchObject({ moved_to: null, archived: 0 })
      expect(row(mini)).toBeUndefined()
      expect(box.db.prepare('SELECT moving_to FROM sessions WHERE id = ?').get(ROOT)).toEqual({ moving_to: null })
    }
  })

  it('are served only from the box it links to, and a call that begins a move must name its asker', async () => {
    seed(mini, true)
    const notTheBox = peerCallLink(mini, () => false)
    await expect(notTheBox.request('session.move.status', { environmentId: BOX, ids: [ROOT] })).rejects.toThrow(/only for the box it links to/)
    const fromBox = peerCallLink(mini, (id) => id === BOX)
    await expect(fromBox.request('session.export.begin', { sessionId: ROOT, moveId: 'm1', to: pc.env })).rejects.toThrow(/named nobody/)
    expect(row(mini)).toMatchObject({ moved_to: null, archived: 0 })
  })
})

describe('the rules, alone', () => {
  it('moveRefusal: both ends by mayAct; the giver\'s own switch is left to the giver', () => {
    expect(moveRefusal({ caller: 'phone', from: 'own', to: 'giver' })).toBeNull()
    expect(moveRefusal({ caller: 'own', from: 'giver', to: 'own' })).toBeNull()
    expect(moveRefusal({ caller: 'own', from: 'own', to: 'box' })).toBeNull()
    expect(moveRefusal({ caller: 'giver', from: 'own', to: 'managed' })).toMatch(/managed/)
    expect(moveRefusal({ caller: 'own', from: 'given', to: 'own' })).toMatch(/given computer/)
    expect(moveRefusal({ caller: 'admin', from: 'own', to: 'box' })).toMatch(/only his own computers/)
    expect(moveRefusal({ caller: 'given', from: 'given', to: 'box' })).toMatch(/only his own computers/)
    expect(moveRefusal({ caller: 'giver', from: 'own', to: null })).toMatch(/does not know/)
  })

  it('moveTermsHere: each end judges the asker of itself, the giver by his switch', () => {
    const own: MoveAsker = { environmentId: 'env_mini', kind: 'own' }
    expect(moveTermsHere({ asker: own, self: 'giver', turnedOn: false })).toMatch(/turns that computer on/)
    expect(moveTermsHere({ asker: own, self: 'giver', turnedOn: true })).toBeNull()
    expect(moveTermsHere({ asker: own, self: 'own', turnedOn: false })).toBeNull()
    expect(moveTermsHere({ asker: { environmentId: null, kind: 'phone' }, self: 'own', turnedOn: false })).toBeNull()
    expect(moveTermsHere({ asker: { environmentId: 'x', kind: 'admin' }, self: 'box', turnedOn: false })).toMatch(/only his own computers/)
  })

  it('settleStep: the same rule for two linked hosts and for two the box carried between', () => {
    expect(settleStep({ id: 'a', state: 'exporting', peer: 'b', moveId: null }, { id: 'a', state: 'provisional', peer: 'a0', moveId: null }, 'b', 'a0')).toEqual({ local: 'thaw', remote: 'session.import.abort' })
    expect(settleStep({ id: 'a', state: 'tombstone', peer: 'b' }, { id: 'a', state: 'provisional', peer: 'a0', moveId: null }, 'b', 'a0')).toEqual({ local: null, remote: 'session.import.release' })
    expect(settleStep({ id: 'a', state: 'live' }, { id: 'a', state: 'absent' }, 'b', 'a0')).toEqual({ local: null, remote: null })
  })
})

describe('a PC\'s paths land by the homes each names', () => {
  it('matchForm writes a Windows path with forward slashes and an upper-case drive', () => {
    expect(matchForm('c:\\Users\\landon\\Docket\\shop\\')).toBe('C:/Users/landon/Docket/shop')
    expect(matchForm('/srv/agents/work/shop/')).toBe('/srv/agents/work/shop')
  })

  it('a PC\'s work root and home map onto the box\'s', () => {
    const fromPc = { map: { roots: {}, prefixes: {} }, senderHome: 'C:\\Users\\landon', senderWork: 'C:\\Users\\landon\\Docket', home: '/srv/agents', work: '/srv/agents/work' }
    expect(landingCandidates('C:\\Users\\landon\\Docket\\shop\\src', fromPc)[0]).toBe('/srv/agents/work/shop/src')
    expect(landingCandidates('C:\\Users\\landon\\notes', fromPc)[0]).toBe('/srv/agents/notes')
    // A path no rule covers stays as the sender wrote it.
    expect(landingCandidates('D:\\games\\x', fromPc)).toEqual(['D:\\games\\x'])
  })
})
