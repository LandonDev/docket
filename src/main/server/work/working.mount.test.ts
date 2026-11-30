import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { LOCAL_PRINCIPAL } from '@shared/capabilities'
import type { ClientRequest } from '@shared/contract'
import type { SessionMeta } from '@shared/events'
import type { CanvasSource } from '@shared/work/canvas'
import { handled, NOT_HANDLED, type WorkScope } from '@shared/work'
import { openDb, Store } from '../db'
import { CANVAS_OPEN_MAX, canvasStoreOf, ensureCanvasTables } from './canvas/store'
import type { SessionRegistry } from '../sessions'
import type { ToolCtx, WorkModule } from './modules'

// The mount alone, as mount.test.ts has it: a thread's scope is what the test says.
const scopes = new Map<string, WorkScope>()
vi.mock('./scope', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./scope')>()),
  scopePart: () => ({
    scopeOf: (id: string) => scopes.get(id) ?? null,
    createWorkspace: async () => {
      throw new Error('not in this test')
    },
    admitSession: () => {}
  })
}))
const { startWork } = await import('./ctx')

/**
 * `ToolCtx.touch` through the one dispatch (`tools.call`): what a tool says it did is kept for a Work subagent, as
 * the call goes; a call refused before its tool runs says nothing; what was said stands when the call then fails;
 * calls finishing out of order keep the order of their touches; nothing is kept once Work is off.
 */

const sheet: CanvasSource = { at: 'lifeos', table: 'sheets', id: 'S1' }
const doc: CanvasSource = { at: 'lifeos', table: 'docs', id: 'D1' }
let release: (() => void) | null = null

const reporter: WorkModule = {
  id: 'mail',
  ensure: () => {},
  tools: () => [
    {
      name: 'mail_fake_write',
      description: 'Writes, then says so',
      input: z.object({ fail: z.boolean().optional() }),
      readOnly: false,
      run: async (args, ctx: ToolCtx) => {
        ctx.touch?.({ kind: 'sheet', source: sheet, effect: 'write' })
        if ((args as { fail?: boolean }).fail) throw new Error('the write landed, then the answer failed')
        return { content: [{ type: 'text', text: 'written' }] }
      }
    },
    {
      name: 'mail_fake_path',
      description: 'Writes a file by its path',
      input: z.object({}),
      readOnly: false,
      run: async (_args, ctx: ToolCtx) => {
        ctx.touch?.({ kind: 'sheet', source: { at: 'file', host: 'env_test', path: '/private/Pay.xlsx' }, effect: 'write' })
        return { content: [{ type: 'text', text: 'written' }] }
      }
    },
    {
      name: 'mail_fake_far',
      description: "Writes a file on another computer",
      input: z.object({}),
      readOnly: false,
      run: async (_args, ctx: ToolCtx) => {
        ctx.touch?.({ kind: 'sheet', source: { at: 'file', host: 'env_mac', path: '/Users/me/Pay.xlsx' }, effect: 'write' })
        return { content: [{ type: 'text', text: 'written there' }] }
      }
    },
    {
      name: 'mail_fake_slow',
      description: 'Waits for the test, then writes the document',
      input: z.object({ first: z.boolean().optional() }),
      readOnly: false,
      run: async (args, ctx: ToolCtx) => {
        if ((args as { first?: boolean }).first) ctx.touch?.({ kind: 'document', source: doc, effect: 'write' })
        await new Promise<void>((resolve) => (release = resolve))
        if (!(args as { first?: boolean }).first) ctx.touch?.({ kind: 'document', source: doc, effect: 'write' })
        return { content: [{ type: 'text', text: 'written late' }] }
      }
    }
  ]
}

/** Files' door as a far file meets it: a copy here, under the host's own data. `copies` counts its reads of the far file. */
let copies = 0
const files: WorkModule = {
  id: 'files',
  ensure: () => {},
  handle: async (req, ctx) => {
    if ((req.method as string) !== 'work.files.toThread') return NOT_HANDLED
    copies++
    const p = (req as unknown as { params: { sessionId: string; name?: string } }).params
    return handled({ item: ctx.canvas.open(p.sessionId, 'sheet', { at: 'file', host: 'env_test', path: '/data/copies/Pay.xlsx' }, p.name ?? 'Pay.xlsx') })
  }
}

let dir: string
let db: ReturnType<typeof openDb>
let store: Store
let work: ReturnType<typeof startWork>
const sessions = new Map<string, SessionMeta>()
const published: string[][] = []
// As the real registry decorates: a Work subagent's meta carries the keeper's answer (sessions.ts `decorate`).
const registry = {
  get: (id: string) => {
    const meta = sessions.get(id)
    const working = meta?.parentId ? (registry as unknown as { workingOf: ((m: SessionMeta) => unknown) | null }).workingOf?.(meta) : null
    return meta ? { ...meta, ...(working ? { working } : {}) } : null
  },
  listWorkspaces: () => [],
  onRemoved: () => () => {},
  onWorkspaceDeleted: () => () => {},
  refreshOwnMeta: (ids: Iterable<string>) => void published.push([...ids]),
  childrenOf: (id: string) => [...sessions.values()].filter((s) => s.parentId === id),
  workingOf: null
} as unknown as SessionRegistry
const scopeFor = (id: string): WorkScope => ({ sessionId: id, workspaceId: 'w1', sector: 'purdue', host: 'env_test', away: false, routineRunId: null, shared: () => false })
const req = (method: string, params?: unknown): ClientRequest => ({ id: '1', method, params }) as ClientRequest
const things = (id: string) => (registry as unknown as { workingOf: (m: SessionMeta) => { things: { kind: string }[] } | null }).workingOf(sessions.get(id)!)?.things.map((t) => t.kind) ?? []

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tc-work-touch-'))
  db = openDb(join(dir, 'test.db'))
  store = new Store(db)
  ensureCanvasTables(db)
  sessions.clear()
  scopes.clear()
  published.length = 0
  release = null
  for (const [id, parentId] of [
    ['root', null],
    ['kid', 'root'],
    ['kid2', 'root']
  ] as const) {
    sessions.set(id, { id, parentId, provider: 'claude', scope: 'work' } as SessionMeta)
    scopes.set(id, scopeFor(id))
    db.prepare(`INSERT INTO sessions (id, parent_id, provider, model, reasoning, agent_type, title, cwd, status, created_at, updated_at) VALUES (?, ?, 'claude', 'm', 'medium', 'implementer', 't', '/', 'idle', 1, 1)`).run(id, parentId)
  }
  vi.spyOn(console, 'error').mockImplementation(() => {})
  work = startWork({ db, store, registry, environmentId: 'env_test', dataDir: dir, log: () => {} }, [reporter, files])
  await work.handle(req('work.set', { enabled: true }), LOCAL_PRINCIPAL)
})
afterEach(() => {
  work.close()
  db.close()
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const call = (id: string, tool: string, args: Record<string, unknown> = {}) => work.tools.call(sessions.get(id)!, tool, args, new AbortController().signal)

describe('a tool’s report through the one dispatch', () => {
  it('keeps what a subagent’s call said once it succeeds, and publishes its row', async () => {
    expect(await call('kid', 'mail_fake_write')).toMatchObject({ content: [{ text: 'written' }] })
    expect(things('kid')).toEqual(['sheet'])
    expect(published).toEqual([['kid']])
    expect(store.sessionWorking('kid')).toContain('S1')
  })

  it("gives the registry's decorated meta the record, and reads no decorated row itself (it would ask the keeper again)", async () => {
    await call('kid', 'mail_fake_write')
    expect(registry.get('kid')?.working?.things.map((t) => t.kind)).toEqual(['sheet'])
  })

  it('keeps what was said when the call then throws: the change happened', async () => {
    await expect(call('kid', 'mail_fake_write', { fail: true })).rejects.toThrow('the answer failed')
    expect(things('kid')).toEqual(['sheet'])
  })

  it('never fails a call when the record cannot be kept', async () => {
    db.exec('DROP TABLE work_canvas_items')
    expect(await call('kid', 'mail_fake_write')).toMatchObject({ content: [{ text: 'written' }] })
  })

  it('says nothing for a call refused before its tool runs', async () => {
    expect(await call('kid', 'mail_fake_write', { fail: 'yes' })).toMatchObject({ isError: true })
    expect(things('kid')).toEqual([])
    expect(published).toEqual([])
  })

  it('keeps the order of the touches when calls finish out of order', async () => {
    const slow = call('kid', 'mail_fake_slow', { first: true })
    await vi.waitFor(() => expect(release).not.toBeNull())
    await call('kid', 'mail_fake_write')
    release!()
    await slow
    expect(things('kid')).toEqual(['sheet', 'document'])
  })

  it('keeps nothing for a root, which shows its own pane', async () => {
    await call('root', 'mail_fake_write')
    expect(things('root')).toEqual([])
    expect(store.sessionWorking('root')).toBeNull()
  })

  it('keeps nothing a call says after Work turned off mid-call, and keeps what it had', async () => {
    await call('kid', 'mail_fake_write')
    const slow = call('kid', 'mail_fake_slow')
    await vi.waitFor(() => expect(release).not.toBeNull())
    await work.handle(req('work.set', { enabled: false }), LOCAL_PRINCIPAL)
    release!()
    await slow
    expect(things('kid')).toEqual(['sheet'])
  })
})

describe('work.watch through the router', () => {
  it("gives a socket its pane's touches once it asks, and none once it stops or Work turns off", async () => {
    const heard: { push: string; by?: string }[] = []
    const abort = new AbortController()
    const socket = { send: (p: { push: string }) => void heard.push(p), signal: abort.signal }
    const on = await work.handle(req('work.watch', { sessionId: 'kid', on: true }), LOCAL_PRINCIPAL, socket)
    expect(on).toMatchObject({ handled: true, result: { pane: 'root', names: [] } })
    await call('kid', 'mail_fake_write')
    expect(heard.filter((p) => p.push === 'work.touch')).toMatchObject([{ by: 'kid', effect: 'write', pane: 'root' }])
    await work.handle(req('work.watch', { sessionId: 'root', on: false }), LOCAL_PRINCIPAL, socket)
    await call('kid', 'mail_fake_write')
    expect(heard.filter((p) => p.push === 'work.touch')).toHaveLength(1)
    await work.handle(req('work.watch', { sessionId: 'root', on: true }), LOCAL_PRINCIPAL, socket)
    await work.handle(req('work.set', { enabled: false }), LOCAL_PRINCIPAL)
    await work.handle(req('work.set', { enabled: true }), LOCAL_PRINCIPAL)
    await call('kid', 'mail_fake_write')
    expect(heard.filter((p) => p.push === 'work.touch')).toHaveLength(1)
  })

  it('names what has no tab, and refuses a code thread or a call with no socket', async () => {
    await call('kid', 'mail_fake_write')
    const on = await work.handle(req('work.watch', { sessionId: 'root', on: true }), LOCAL_PRINCIPAL, { send: () => {} })
    expect(on).toMatchObject({ result: { names: [{ by: 'kid', kind: 'sheet', title: 'Sheet' }] } })
    await expect(work.handle(req('work.watch', { sessionId: 'root', on: true }), LOCAL_PRINCIPAL)).rejects.toThrow('over a socket')
    sessions.set('code', { id: 'code', parentId: null, provider: 'claude' } as SessionMeta)
    await expect(work.handle(req('work.watch', { sessionId: 'code', on: true }), LOCAL_PRINCIPAL, { send: () => {} })).rejects.toThrow('not a Work thread')
  })
})

describe('work.watch.seat through the router', () => {
  const refOfKid = () => (registry as unknown as { workingOf: (m: SessionMeta) => { things: { ref: string; item?: string }[] } | null }).workingOf(sessions.get('kid')!)!.things[0]
  const remoteKey = { kind: 'remote' as const, keyId: 'k', name: 'Phone', audience: 'client' as const, caps: ['read', 'operate'] as const }

  it("opens a tab in the root's pane for a thing with none, once, and answers its own item after", async () => {
    await call('kid', 'mail_fake_write')
    const { ref } = refOfKid()
    const [a, b] = await Promise.all([
      work.handle(req('work.watch.seat', { sessionId: 'kid', ref }), LOCAL_PRINCIPAL),
      work.handle(req('work.watch.seat', { sessionId: 'kid', ref }), LOCAL_PRINCIPAL)
    ])
    const item = (a as { result: { item: { id: string; sessionId: string; kind: string } } }).result.item
    expect(item).toMatchObject({ sessionId: 'root', kind: 'sheet' })
    expect((b as { result: { item: { id: string } } }).result.item.id).toBe(item.id)
    expect(refOfKid().item).toBe(item.id)
    expect(store.sessionWorking('kid')).toContain('S1')
  })

  it("refuses with a sentence at the pane's tab cap, and opens once a tab is free", async () => {
    await call('kid', 'mail_fake_write')
    const { ref } = refOfKid()
    const panes = canvasStoreOf(db)
    const made = Array.from({ length: CANVAS_OPEN_MAX }, (_, i) => panes.open('root', { kind: 'file', source: { at: 'file', host: 'env_test', path: `/w/${i}.txt` }, title: `${i}.txt` }))
    await expect(work.handle(req('work.watch.seat', { sessionId: 'kid', ref }), LOCAL_PRINCIPAL)).rejects.toThrow(/already has 32 items open/)
    panes.close(made[0]!.id)
    await expect(work.handle(req('work.watch.seat', { sessionId: 'kid', ref }), LOCAL_PRINCIPAL)).resolves.toMatchObject({ result: { item: { kind: 'sheet' } } })
  })

  it("says a far file's tab is a copy, whose and since when, and finds that copy again after", async () => {
    await call('kid', 'mail_fake_far')
    const { ref } = refOfKid()
    copies = 0
    const seat = async (fresh?: boolean) => (await work.handle(req('work.watch.seat', { sessionId: 'kid', ref, ...(fresh ? { fresh } : {}) }), LOCAL_PRINCIPAL)) as { result: { item: { id: string }; copy?: { host: string; at: number } } }
    const first = await seat()
    expect(first.result.copy?.host).toBe('env_mac')
    expect(refOfKid().item).toBe(first.result.item.id)
    const again = await seat()
    expect([again.result.item.id, again.result.copy?.at, copies]).toEqual([first.result.item.id, first.result.copy?.at, 1])
    // His Retry reads the file again from its computer, into the same tab, and the copy's time moves.
    await new Promise((r) => setTimeout(r, 5))
    const retried = await seat(true)
    expect([retried.result.item.id, copies]).toEqual([first.result.item.id, 2])
    expect(retried.result.copy!.at).toBeGreaterThan(first.result.copy!.at)
  })

  it('makes one copy for two subagents on one far file, and both records find it', async () => {
    await call('kid', 'mail_fake_far')
    await call('kid2', 'mail_fake_far')
    copies = 0
    const { ref } = refOfKid()
    const [a, b] = await Promise.all([work.handle(req('work.watch.seat', { sessionId: 'kid', ref }), LOCAL_PRINCIPAL), work.handle(req('work.watch.seat', { sessionId: 'kid2', ref }), LOCAL_PRINCIPAL)])
    const id = (a as { result: { item: { id: string } } }).result.item.id
    expect([(b as { result: { item: { id: string } } }).result.item.id, copies]).toEqual([id, 1])
    const of = (sid: string) => (registry as unknown as { workingOf: (m: SessionMeta) => { things: { item?: string }[] } | null }).workingOf(sessions.get(sid)!)?.things[0]?.item
    expect([of('kid'), of('kid2')]).toEqual([id, id])
  })

  it("opens a closed copy's tab again with its date, and a sibling that joins later takes the same copy, with no read of the far file", async () => {
    await call('kid', 'mail_fake_far')
    copies = 0
    const { ref } = refOfKid()
    const seat = async (sid: string, fresh?: boolean) => (await work.handle(req('work.watch.seat', { sessionId: sid, ref, ...(fresh ? { fresh } : {}) }), LOCAL_PRINCIPAL)) as { result: { item: { id: string; rev: number; state: string }; copy?: { at: number } } }
    const first = await seat('kid')
    canvasStoreOf(db).close(first.result.item.id)
    const back = await seat('kid')
    expect([back.result.item.id, back.result.item.state, back.result.copy?.at, copies]).toEqual([first.result.item.id, 'open', first.result.copy?.at, 1])
    await call('kid2', 'mail_fake_far')
    const sibling = await seat('kid2')
    expect([sibling.result.item.id, sibling.result.copy?.at, copies]).toEqual([first.result.item.id, first.result.copy?.at, 1])
    // His Retry reads it again into the same item, under a new rev, so an open reader reads the new bytes.
    const retried = await seat('kid', true)
    expect([retried.result.item.id, copies]).toEqual([first.result.item.id, 2])
    expect(retried.result.item.rev).toBeGreaterThan(back.result.item.rev)
  })

  it('refuses a ref the subagent keeps no record of', async () => {
    await expect(work.handle(req('work.watch.seat', { sessionId: 'kid', ref: 'nope' }), LOCAL_PRINCIPAL)).rejects.toThrow('keeps no such thing')
  })

  it("refuses a remote key a file its roots do not reach, before anything opens", async () => {
    // A file the fence admits for no remote key (this rig hands in no roots).
    expect((await call('kid', 'mail_fake_path')).isError).toBeFalsy()
    const thing = refOfKid()
    await expect(work.handle(req('work.watch.seat', { sessionId: 'kid', ref: thing.ref }), remoteKey as never)).rejects.toThrow("roots do not reach")
  })
})
