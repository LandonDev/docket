import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocketServer } from 'ws'
import * as Y from 'yjs'
import { readPage } from 'work-kit/editor/page'
import { DOCUMENT_SCHEMA, fileDocName } from 'work-kit/collab-server'
import type { ClientRequest } from '@shared/contract'
import type { DocOpen, DocsPush, DocThreadRow } from '@shared/contract-work-docs'
import type { CanvasItem } from '@shared/work'
import type { WorkPush } from '@shared/contract-work'
import { FenceError } from '../../remote/fence'
import type { Caller, ToolCtx, WorkCtx } from '../modules'
import { servicePaths } from '../service/config'
import { startFakeConvex, type FakeConvex } from '../service/fakeConvex'
import { startWorkService, type RunningService } from '../service/serve'
import type { ServiceConfig } from '../service/wire'
import { NEEDS_PRESS } from '../files/policy'
import { ensureFilesTables } from '../files/tables'
import { ensureFilesTables as ensureOfficeFiles } from '../office/files/library'
import { docs } from './index'
import { createRelay, SOCKETS_MAX, type RelayOut } from './relay'
import { docsOf, stopDocs } from './state'
import { fromLifeos } from './threads'
import { changedParts, docTools, firstChangedBlock, SHARED_COMMENT } from './tools'

/*
 * The docs pillar on this host: the Work service in process (its socket
 * routes, a real Hocuspocus with gc off, a .tcdoc on disk and a fake LifeOS),
 * the module's methods and the agent's tools calling it as main does.
 */

const SECRET = 'd'.repeat(43)
const open: { dirs: string[]; services: RunningService[]; convex: FakeConvex[]; ctxs: WorkCtx[] } = { dirs: [], services: [], convex: [], ctxs: [] }

afterEach(async () => {
  for (const ctx of open.ctxs.splice(0)) stopDocs(ctx)
  await Promise.all(open.services.splice(0).map((s) => s.stop().catch(() => {})))
  await Promise.all(open.convex.splice(0).map((c) => c.close()))
  for (const d of open.dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function post(socketPath: string, path: string, body: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path, method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SECRET}` } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString() || '{}') as { error?: string }
        if ((res.statusCode ?? 500) >= 400) reject(Object.assign(new Error(parsed.error ?? `HTTP ${res.statusCode}`), { status: res.statusCode }))
        else resolve(parsed)
      })
    })
    req.on('error', reject)
    req.end(JSON.stringify(body))
  })
}

const md = (...lines: string[]) => lines.join('\n\n')

async function rig(o: { ownerSaid?: string[]; shared?: boolean; routineRunId?: string; sector?: string; workspace?: boolean; pane?: string; projects?: { _id: string; name: string; shared?: boolean }[]; made?: unknown[] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'm20-docs-'))
  open.dirs.push(dir)
  const convex = await startFakeConvex()
  open.convex.push(convex)
  mkdirSync(join(dir, 'data'), { recursive: true })
  const config: ServiceConfig = {
    port: 0,
    socketPath: servicePaths(join(dir, 'data')).socketPath,
    secret: SECRET,
    dataDir: join(dir, 'data', 'work-service'),
    hostedDir: join(dir, 'hosted'),
    host: 'env_box',
    lifeos: { here: true, url: convex.url },
    trusted: [],
    links: []
  }
  const service = await startWorkService(config, { jwt: async () => 'owner-jwt', log: () => {} })
  open.services.push(service)
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL)')
  db.prepare('INSERT INTO sessions (id, title) VALUES (?, ?)').run('t1', 'Northside PT kickoff')
  db.exec("CREATE TABLE workspaces (id TEXT PRIMARY KEY, path TEXT, name TEXT NOT NULL DEFAULT 'Unify', kind TEXT NOT NULL DEFAULT 'work', sector TEXT)")
  if (o.workspace) {
    mkdirSync(join(dir, 'Unify'), { recursive: true })
    db.prepare('INSERT INTO workspaces (id, path) VALUES (?, ?)').run('ws1', join(dir, 'Unify'))
  }
  docs.ensure(db)
  ensureFilesTables(db)
  ensureOfficeFiles(db)
  const path = join(dir, 'Onboarding plan.tcdoc')
  const source = { at: 'file', host: 'env_box', path } as const
  const item: CanvasItem = { id: 'i1', sessionId: 't1', kind: 'document', title: 'Onboarding plan', source, state: null, openedAt: 1, closedAt: null } as unknown as CanvasItem
  const pushes: WorkPush[] = []
  const items = new Map<string, CanvasItem>([['i1', item]])
  // LifeOS for doc_create: the job's projects, and docs:create making a document the fake store then serves.
  const lifeosOwner = {
    query: async (fn: string, args: { id?: string }) => (fn === 'docs:get' ? (convex.docs.get(args.id ?? '') ?? null) : fn === 'projects:list' ? (o.projects ?? []) : []),
    mutation: async (fn: string, args: Record<string, unknown>) => {
      if (fn !== 'docs:create') return null
      o.made?.push(args)
      const id = `kd${convex.docs.size + 1}`
      convex.docs.set(id, { _id: id, sector: o.sector ?? 'life', seq: 0, title: String(args.title), shared: false, markdown: '', plain: '' })
      return id
    }
  }
  const ctx = {
    db,
    host: 'env_box',
    dataDir: join(dir, 'data'),
    log: () => {},
    push: (p: WorkPush) => pushes.push(p),
    reaches: (by: Caller) => by.kind !== 'remote',
    // The thread's scope, as the tool's own (below): no batch row here, so a made document keeps the folder or LifeOS.
    scopeOf: () => ({ sector: o.sector ?? null, workspaceId: o.workspace ? 'ws1' : null }),
    settings: { workspace: () => ({ mayUseDesktop: [] }) },
    canvas: {
      onReplaced: () => () => {},
      forSession: () => [],
      forWorkspace: () => [],
      check: () => {},
      get: (id: string) => items.get(id) ?? null,
      paneOf: (id: string) => o.pane ?? id,
      open: (sessionId: string, kind: string, source: unknown, title: string) => {
        const made = { id: `i${items.size + 1}`, sessionId, kind, title, source, state: 'open', openedAt: 1, closedAt: null } as unknown as CanvasItem
        items.set(made.id, made)
        return made
      }
    },
    // His messages, `{path}` standing for this document's path as an Ask chip's head writes it.
    threads: { ownerSaid: (_: string, quote: string, about?: readonly string[]) => (o.ownerSaid ?? []).map((said) => said.replaceAll('{path}', path)).some((said) => said.includes(quote) && (!about || about.some((name) => said.toLowerCase().includes(name.toLowerCase())))) },
    lifeos: { connected: () => o.projects !== undefined, owner: () => lifeosOwner },
    service: {
      internal: (route: string, body: unknown) => post(config.socketPath, route, body),
      url: (route: string) => `ws://127.0.0.1:${service.port}${route}`
    }
  } as unknown as WorkCtx
  open.ctxs.push(ctx)
  // What each call said it did (work/working.ts), in order.
  const touches: { effect: string; item?: string; at: string; where?: unknown }[] = []
  const touch = (t: { effect: string; item?: string; source: { at: string } }, where?: unknown) => void touches.push({ effect: t.effect, ...(t.item ? { item: t.item } : {}), at: t.source.at, ...(where ? { where } : {}) })
  const toolCtx = { ...ctx, touch, sessionId: 't1', signal: new AbortController().signal, scope: { shared: () => o.shared === true, routineRunId: o.routineRunId ?? null, sector: o.sector ?? null, workspaceId: o.workspace ? 'ws1' : null } } as unknown as ToolCtx
  const name = fileDocName(path)
  const tool = async (tname: string, args: Record<string, unknown>): Promise<{ text: string; error: boolean }> => {
    // A rewrite is written over the text the agent read: these tests read just before, as an agent does.
    if (tname === 'doc_write' && !('revision' in args)) {
      const { item, doc, file } = args as { item?: string; doc?: string; file?: string }
      const read = await tool('doc_read', { ...(item ? { item } : {}), ...(doc ? { doc } : {}), ...(file ? { file } : {}) })
      args = { ...args, revision: /Revision (r[0-9a-f]+)/.exec(read.text)?.[1] }
    }
    const t = docTools.find((x) => x.name === tname)!
    const got = await t.run(t.input.parse(args), toolCtx)
    return { text: (got.content[0] as { text: string }).text, error: got.isError === true }
  }
  const ask = async <T,>(method: string, params: unknown, by: Caller = { kind: 'local', caps: [] }): Promise<T> => {
    const done = await docs.handle!({ id: '1', method, params } as ClientRequest, ctx, by)
    if (!done.handled) throw new Error('not handled')
    return done.result as T
  }
  const text = async () => (await service.collab.read(name, { path })).markdown
  const branches = async () => ((await post(config.socketPath, '/internal/history/branches', { file: path, fence: { sectors: 'all' } })) as { branches: unknown[] }).branches
  await service.collab.writeMarkdown(name, 'owner', md('# Week 1', 'Meet the team at 9:00 AM', '# Week 2', 'Shadow the front desk'), { path })
  await vi.waitFor(() => expect(existsSync(path)).toBe(true), 10_000)
  return { dir, path, source, name, service, ctx, toolCtx, pushes, touches, tool, ask, text, branches, convex, items, post: (route: string, body: unknown) => post(config.socketPath, route, body) }
}

const docsPushes = (pushes: WorkPush[]) => pushes.filter((p): p is DocsPush => (p as { push: string }).push === 'work.docs')

describe('where a write landed', () => {
  it('is the first top-level block that differs, a list item its own and a quote one block', () => {
    expect(firstChangedBlock(md('# A', 'one', '# B', 'two'), md('# A', 'one', '# B', 'three'))).toBe(3)
    expect(firstChangedBlock(md('# A', 'one'), md('# A', 'one'))).toBeNull()
    expect(firstChangedBlock('- a\n- b\n- c', '- a\n- B\n- c')).toBe(1)
    expect(firstChangedBlock('> a\n> b\n\nafter', '> a\n> c\n\nafter')).toBe(0)
    expect(firstChangedBlock('> a\n> b\n\nafter', '> a\n> b\n\nlater')).toBe(1)
    expect(firstChangedBlock('# T\nline one\nline two', '# T\nline one\nline 2')).toBe(1)
    // A nested item is its parent's child: a write after a nested list names the paragraph that follows it, not a block past it.
    expect(firstChangedBlock('- a\n  - a1\n  - a2\n- b\n\nafter', '- a\n  - a1\n  - a2\n- b\n\nlater')).toBe(2)
    expect(firstChangedBlock('- a\n  - a1\n\nafter', '- a\n  - a1\n\nafter')).toBeNull()
    // A loose list: the nested item after a blank line is still the item's child.
    expect(firstChangedBlock('- a\n\n  - a1\n\n- b\n\nafter', '- a\n\n  - a1\n\n- b\n\nlater')).toBe(2)
    expect(firstChangedBlock('```\na\n\nb\n```\n\nafter', '```\na\n\nb\n```\n\nlater')).toBe(1)
  })

  it('is the last block when the change took blocks off the end, and the first for a text that was empty', () => {
    expect(firstChangedBlock(md('a', 'b', 'c'), md('a', 'b'))).toBe(1)
    expect(firstChangedBlock('', md('a', 'b'))).toBe(0)
    expect(firstChangedBlock(md('a'), '')).toBe(0)
  })
})

describe("what a subagent's document call says it did (work/working.ts)", () => {
  it('reads, then writes with where the write landed', async () => {
    const r = await rig()
    await r.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:30 AM', '# Week 2', 'Shadow the front desk'), because: 'own' })
    expect(r.touches).toEqual([
      { effect: 'read', item: 'i1', at: 'file' },
      { effect: 'write', item: 'i1', at: 'file', where: { block: 1 } }
    ])
  })

  it('says a suggestion as one: a shared document, and doc_suggest', async () => {
    const r = await rig({ shared: true })
    await r.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:30 AM', '# Week 2', 'Shadow the front desk'), because: 'own' })
    expect(r.touches.at(-1)).toMatchObject({ effect: 'suggest', item: 'i1' })
    const mine = await rig()
    await mine.tool('doc_suggest', { item: 'i1', markdown: md('# Week 1', 'Meet at 10', '# Week 2', 'Shadow the front desk') })
    // A suggestion names no place in the live text: the review marks show it.
    expect(mine.touches).toEqual([{ effect: 'suggest', item: 'i1', at: 'file' }])
  })

  it('says nothing for a refused or stale call', async () => {
    const r = await rig()
    const read = await r.tool('doc_read', { item: 'i1' })
    const revision = /Revision (r[0-9a-f]+)/.exec(read.text)![1]
    await r.service.collab.writeMarkdown(r.name, 'owner', md('# Week 1', 'Meet the team at 9:00 AM', 'Bring the keys', '# Week 2', 'Shadow the front desk'), { path: r.path })
    expect((await r.tool('doc_write', { item: 'i1', revision, markdown: md('# Week 1', 'x'), because: 'own' })).error).toBe(true)
    expect((await r.tool('doc_write', { item: 'i1', revision: undefined, markdown: md('# Week 1', 'x'), because: 'own' })).error).toBe(true)
    expect((await r.tool('doc_write', { item: 'nope', markdown: md('x'), because: 'own', revision: 'r0' })).error).toBe(true)
    expect(r.touches.map((t) => t.effect)).toEqual(['read'])
  })

  it('says a format change once it changed something', async () => {
    const r = await rig()
    await r.tool('doc_format', { item: 'i1', on: { quote: 'Shadow the front desk' }, run: { bold: true }, because: 'own' })
    await r.tool('doc_format', { item: 'i1', on: { quote: 'not in the text' }, run: { bold: true }, because: 'own' })
    expect(r.touches).toEqual([{ effect: 'write', item: 'i1', at: 'file' }])
  })

  it('says a document it made as written, with its item', async () => {
    const r = await rig({ workspace: true })
    const made = await r.tool('doc_create', { title: 'Made here' })
    expect(made.error).toBe(false)
    expect(r.touches).toEqual([{ effect: 'write', item: 'i2', at: 'file' }])
  })
})

describe('an agent writing a document', () => {
  it('on his own document its own idea is written as one version, and the bar is told what with the version Undo goes back to', async () => {
    const r = await rig()
    const said = await r.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:30 AM', '# Week 2', 'Shadow the front desk'), because: 'own' })
    expect(said).toEqual({ text: 'Wrote 1 section.', error: false })
    expect(await r.text()).toContain('9:30 AM')
    const written = docsPushes(r.pushes).find((p) => p.written)!.written!
    expect(written).toMatchObject({ text: 'Wrote 1 section', versionId: expect.any(String), after: expect.any(String) })
    // The version cut after the write is the live text: Undo is offered while it still is (the window compares them).
    const same = (await r.post('/internal/history/compare', { file: r.path, from: written.after, to: 'live', fence: { sectors: 'all' } })) as { diff: { stats: Record<string, number> } }
    expect(same.diff.stats).toMatchObject({ added: 0, removed: 0, changed: 0, moved: 0 })
    await r.service.collab.writeMarkdown(r.name, 'owner', md('# Week 1', 'Meet the team at 9:30 AM', 'Bring the keys', '# Week 2', 'Shadow the front desk'), { path: r.path })
    const since = (await r.post('/internal/history/compare', { file: r.path, from: written.after, to: 'live', fence: { sectors: 'all' } })) as { diff: { stats: Record<string, number> } }
    expect(since.diff.stats.added).toBe(1)
    await r.service.collab.writeMarkdown(r.name, 'owner', md('# Week 1', 'Meet the team at 9:30 AM', '# Week 2', 'Shadow the front desk'), { path: r.path })
    expect((await r.ask<DocOpen>('work.docs.open', { source: r.source })).written).toEqual(written)
    // Undo: the host puts back the version cut just before the write, while the document is as the agent left it.
    // A press that names no write (a window a release behind) restores nothing and leaves the line.
    expect(await r.ask('work.docs.dismiss', { source: r.source, undo: true })).toEqual({ ok: true, undone: false })
    expect((await r.ask<DocOpen>('work.docs.open', { source: r.source })).written).toEqual(written)
    expect(await r.ask('work.docs.dismiss', { source: r.source, undo: true, after: written.after })).toEqual({ ok: true, undone: true })
    expect(await r.text()).toContain('9:00 AM')
    expect(await r.text()).not.toContain('9:30 AM')
    expect((await r.ask<DocOpen>('work.docs.open', { source: r.source })).written).toBeNull()
  })

  it("Undo restores nothing once anyone changed the document after the agent's write: the check and the restore are the host's, in one turn", async () => {
    const r = await rig()
    await r.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:30 AM', '# Week 2', 'Shadow the front desk'), because: 'own' })
    const after = docsPushes(r.pushes).find((p) => p.written)!.written!.after
    // His line, typed after the write and before his press (another window).
    await r.service.collab.writeMarkdown(r.name, 'owner', md('# Week 1', 'Meet the team at 9:30 AM', 'Bring the keys', '# Week 2', 'Shadow the front desk'), { path: r.path })
    expect(await r.ask('work.docs.dismiss', { source: r.source, undo: true, after })).toEqual({ ok: true, undone: false })
    expect(await r.text()).toContain('Bring the keys')
    expect(await r.text()).toContain('9:30 AM')
    // The line is gone either way; a second press has nothing to undo.
    expect((await r.ask<DocOpen>('work.docs.open', { source: r.source })).written).toBeNull()
    expect(await r.ask('work.docs.dismiss', { source: r.source, undo: true, after })).toEqual({ ok: true, undone: false })
  })

  it("Undo acts only on the write its line shows: a newer write the window has not heard of is neither taken back nor cleared", async () => {
    const r = await rig()
    await r.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:30 AM', '# Week 2', 'Shadow the front desk'), because: 'own' })
    const first = docsPushes(r.pushes).filter((p) => p.written).at(-1)!.written!
    await r.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:30 AM', '# Week 2', 'Shadow at the clinic'), because: 'own' })
    const second = docsPushes(r.pushes).filter((p) => p.written).at(-1)!.written!
    expect(second.after).not.toBe(first.after)
    // His window still shows the first write's line when he presses.
    expect(await r.ask('work.docs.dismiss', { source: r.source, undo: true, after: first.after })).toEqual({ ok: true, undone: false })
    expect(await r.text()).toContain('clinic')
    expect((await r.ask<DocOpen>('work.docs.open', { source: r.source })).written).toEqual(second)
  })

  it('a write that lands while his Undo is asked keeps its own line', async () => {
    const r = await rig()
    await r.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:30 AM', '# Week 2', 'Shadow the front desk'), because: 'own' })
    const first = docsPushes(r.pushes).filter((p) => p.written).at(-1)!.written!
    const service = r.ctx.service as { internal(route: string, body: unknown): Promise<unknown> }
    const forward = service.internal
    service.internal = async (route, body) => {
      if (route === '/internal/docs/undo') {
        service.internal = forward
        await r.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:30 AM', '# Week 2', 'Shadow at the clinic'), because: 'own' })
      }
      return forward(route, body)
    }
    expect(await r.ask('work.docs.dismiss', { source: r.source, undo: true, after: first.after })).toEqual({ ok: true, undone: false })
    service.internal = forward
    const second = docsPushes(r.pushes).filter((p) => p.written).at(-1)!.written!
    expect(second.after).not.toBe(first.after)
    expect((await r.ask<DocOpen>('work.docs.open', { source: r.source })).written).toEqual(second)
    expect(await r.text()).toContain('clinic')
  })

  it("a word of his that lands between the rewrite and its after-version leaves the write with no Undo: it would take his word back", async () => {
    const r = await rig()
    const collab = r.service.collab as { edit: (...a: unknown[]) => Promise<void> }
    const edit = collab.edit
    // Right after the agent's own edit (the rewrite), his line lands, before the service cuts the version after it.
    collab.edit = async (...a: unknown[]) => {
      await edit.apply(r.service.collab, a)
      if (a[1] !== 'owner') {
        collab.edit = edit
        await r.service.collab.writeMarkdown(r.name, 'owner', md('# Week 1', 'Meet the team at 9:30 AM', 'Bring the keys', '# Week 2', 'Shadow the front desk'), { path: r.path })
      }
    }
    const said = await r.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:30 AM', '# Week 2', 'Shadow the front desk'), because: 'own' })
    collab.edit = edit
    expect(said.text).toBe('Wrote 1 section.')
    const written = docsPushes(r.pushes).find((p) => p.written)!.written!
    expect(written.after).toBeUndefined()
    expect(await r.text()).toContain('Bring the keys')
  })

  it("a change of his between the version before the rewrite and the rewrite itself (his margins) leaves it with no Undo", async () => {
    const r = await rig()
    const collab = r.service.collab as { edit: (...a: unknown[]) => Promise<void> }
    const edit = collab.edit
    // Just before the agent's own edit, after the version before it was cut: a change of his that leaves the words as
    // they are (a page setting), so the rewrite's revision still holds.
    collab.edit = async (...a: unknown[]) => {
      if (a[1] !== 'owner') {
        collab.edit = edit
        await edit.call(r.service.collab, r.name, 'owner', (doc: Y.Doc) => void doc.getMap('page').set('margin-test', 36), { path: r.path })
      }
      return edit.apply(r.service.collab, a)
    }
    const said = await r.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:30 AM', '# Week 2', 'Shadow the front desk'), because: 'own' })
    collab.edit = edit
    expect(said.text).toBe('Wrote 1 section.')
    expect(docsPushes(r.pushes).find((p) => p.written)!.written!.after).toBeUndefined()
  })

  it('set to suggest, its own idea waits as a branch and the text stays; asked in his own words, it is written', async () => {
    const r = await rig({ ownerSaid: ['Please change the meeting to 10:00 AM for everyone'] })
    expect((await r.ask<DocOpen>('work.docs.mode', { source: r.source, mode: 'suggests' })).mode).toBe('suggests')
    const own = await r.tool('doc_write', { file: r.path, markdown: md('# Week 1', 'Meet the team at 9:30 AM', '# Week 2', 'Shadow the front desk'), because: 'own' })
    expect(own.text).toMatch(/^Suggested in the document: changes to 1 section, because he set this document to suggest\./)
    expect(await r.text()).toContain('9:00 AM')
    expect(await r.branches()).toHaveLength(1)
    expect(docsPushes(r.pushes).some((p) => p.branches)).toBe(true)
    const asked = await r.tool('doc_write', { file: r.path, markdown: md('# Week 1', 'Meet the team at 10:00 AM', '# Week 2', 'Shadow the front desk'), because: 'asked', quote: 'change the meeting to 10:00 AM' })
    expect(asked).toEqual({ text: 'Wrote 1 section.', error: false })
    expect(await r.text()).toContain('10:00 AM')
  })

  it('on a shared document, "asked" with words he never typed is the agent\'s own idea and waits; with his words it is written', async () => {
    const r = await rig({ shared: true, ownerSaid: ['About this selection: “Shadow the front desk”, Onboarding plan ({path})\n\nmove week 2 to the clinic'] })
    const made = await r.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:00 AM', '# Week 2', 'Shadow at the clinic'), because: 'asked', quote: 'the owner wants this' })
    expect(made.text).toBe("Suggested in the document: changes to 1 section, because others share this document. The file has not changed. Tell the owner it waits there for him to accept or reject. The quote was not found among the owner's words in this thread, so this counts as your own idea.")
    expect(await r.text()).toContain('front desk')
    const asked = await r.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:00 AM', '# Week 2', 'Shadow at the clinic'), because: 'asked', quote: 'move week 2 to the clinic' })
    expect(asked.text).toBe('Wrote 1 section.')
    expect(await r.text()).toContain('clinic')
    // A written change on a shared document is not the agent's own idea: no Undo line.
    expect(docsPushes(r.pushes).some((p) => p.written)).toBe(false)
  })

  it('on a shared document, his words about another document, or naming it by its title alone, are not his ask for this one: it waits', async () => {
    const r = await rig({ shared: true, ownerSaid: ['In the Onboarding plan, move week 2 to the clinic'] })
    const said = await r.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:00 AM', '# Week 2', 'Shadow at the clinic'), because: 'asked', quote: 'move week 2 to the clinic' })
    expect(said.text).toBe('Suggested in the document: changes to 1 section, because others share this document. The file has not changed. Tell the owner it waits there for him to accept or reject. Others share this document and the owner\'s message with that quote does not point at it ("Onboarding plan": an Ask from the document, or its path), so this counts as your own idea.')
    expect(await r.text()).toContain('front desk')
    expect(await r.branches()).toHaveLength(1)
    // On his own document the quote alone is enough: nobody else reads it, and History keeps what was there.
    const mine = await rig({ ownerSaid: ['In the Onboarding plan, move week 2 to the clinic'] })
    expect((await mine.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:00 AM', '# Week 2', 'Shadow at the clinic'), because: 'asked', quote: 'move week 2 to the clinic' })).text).toBe('Wrote 1 section.')
  })

  it('a rewrite drafted from an older read is refused: what he typed since stays', async () => {
    const r = await rig()
    const read = await r.tool('doc_read', { item: 'i1' })
    const revision = /Revision (r[0-9a-f]+)/.exec(read.text)![1]
    // He adds a line while the agent drafts.
    await r.service.collab.writeMarkdown(r.name, 'owner', md('# Week 1', 'Meet the team at 9:00 AM', 'Bring the keys', '# Week 2', 'Shadow the front desk'), { path: r.path })
    const stale = await r.tool('doc_write', { item: 'i1', revision, markdown: md('# Week 1', 'Meet the team at 9:30 AM', '# Week 2', 'Shadow the front desk'), because: 'own' })
    expect(stale.error).toBe(true)
    expect(stale.text).toMatch(/changed since you read it/)
    expect(await r.text()).toContain('Bring the keys')
    expect(await r.text()).toContain('9:00 AM')
    // Unread, nothing is written; read again, the rewrite goes over his line.
    expect((await r.tool('doc_write', { item: 'i1', revision: undefined, markdown: md('# Week 1', 'x'), because: 'own' })).text).toMatch(/doc_read first/)
    expect(await r.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:30 AM', 'Bring the keys', '# Week 2', 'Shadow the front desk'), because: 'own' })).toEqual({ text: 'Wrote 1 section.', error: false })
    expect(await r.text()).toContain('Bring the keys')
  })

  it('a word he types between the tool\'s check and the service\'s write is never written over: the service checks the revision where it writes', async () => {
    const r = await rig()
    const read = await r.tool('doc_read', { item: 'i1' })
    const revision = /Revision (r[0-9a-f]+)/.exec(read.text)![1]
    const service = r.ctx.service as { internal(route: string, body: unknown): Promise<unknown> }
    const forward = service.internal
    // His line lands after the tool compared, just before the service writes.
    service.internal = async (route, body) => {
      if (route === '/internal/docs/write') await r.service.collab.writeMarkdown(r.name, 'owner', md('# Week 1', 'Meet the team at 9:00 AM', 'Bring the keys', '# Week 2', 'Shadow the front desk'), { path: r.path })
      return forward(route, body)
    }
    const said = await r.tool('doc_write', { item: 'i1', revision, markdown: md('# Week 1', 'Meet the team at 9:30 AM', '# Week 2', 'Shadow the front desk'), because: 'own' })
    service.internal = forward
    expect(said.error).toBe(true)
    expect(said.text).toMatch(/changed since you read it/)
    expect(await r.text()).toContain('Bring the keys')
    expect(await r.text()).toContain('9:00 AM')
  })

  it("a styled read's revision is of the text it answered, never of a later read", async () => {
    const r = await rig()
    const service = r.ctx.service as { internal(route: string, body: unknown): Promise<unknown> }
    const forward = service.internal
    // His line lands right after the styled read answered.
    service.internal = async (route, body) => {
      const got = await forward(route, body)
      if (route === '/internal/docs/read' && (body as { with?: string }).with === 'styles') await r.service.collab.writeMarkdown(r.name, 'owner', md('# Week 1', 'Meet the team at 9:00 AM', 'Bring the keys', '# Week 2', 'Shadow the front desk'), { path: r.path })
      return got
    }
    const read = await r.tool('doc_read', { item: 'i1', with: 'styles' })
    service.internal = forward
    expect(read.text).not.toContain('Bring the keys')
    const revision = /Revision (r[0-9a-f]+)/.exec(read.text)![1]
    const said = await r.tool('doc_write', { item: 'i1', revision, markdown: md('# Week 1', 'Meet the team at 9:30 AM', '# Week 2', 'Shadow the front desk'), because: 'own' })
    expect(said.text).toMatch(/changed since you read it/)
    expect(await r.text()).toContain('Bring the keys')
  })

  it('"routine" counts only in a routine\'s run; doc_suggest always waits', async () => {
    const r = await rig({ shared: true })
    expect((await r.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'x'), because: 'routine' })).text).toMatch(/This thread runs no routine/)
    // On a shared document a routine's run suggests: no grant covers its write (milestone 50's hold review, finding 6).
    const s = await rig({ shared: true, routineRunId: 'run1' })
    expect((await s.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:00 AM', '# Week 2', 'Routine words'), because: 'routine' })).text).toMatch(/^Suggested in the document: changes to 1 section, because .* none does, so this counts as your own idea\.$/)
    expect(await s.text()).not.toContain('Routine words')
    // On his own document it writes.
    const mine = await rig({ routineRunId: 'run1' })
    expect((await mine.tool('doc_write', { item: 'i1', markdown: md('# Week 1', 'Meet the team at 9:00 AM', '# Week 2', 'Routine words'), because: 'routine' })).text).toBe('Wrote 1 section.')
    expect(await mine.text()).toContain('Routine words')
    expect((await mine.tool('doc_suggest', { item: 'i1', markdown: md('# Week 1', 'Suggested words') })).text).toMatch(/^Suggested in the document: changes to 2 sections\. The file has not changed\./)
    expect(await mine.text()).toContain('Routine words')
  })

  it('a thread with no such item, or a path outside a .tcdoc, is told so', async () => {
    const r = await rig()
    expect(await r.tool('doc_read', { item: 'nope' })).toEqual({ text: 'This thread has no document nope in its canvas.', error: true })
    writeFileSync(join(r.dir, 'notes.txt'), 'x')
    expect((await r.tool('doc_read', { file: join(r.dir, 'notes.txt') })).text).toMatch(/LifeOS document, a .tcdoc file or a Google Doc/)
  })

  it("a name files_list answers is the job's own file, read and written there", async () => {
    const r = await rig({ workspace: true })
    const path = join(r.dir, 'Unify', 'Plan.tcdoc')
    await r.service.collab.writeMarkdown(fileDocName(path), 'owner', md('# Plan', 'Doors at nine'), { path })
    await vi.waitFor(() => expect(existsSync(path)).toBe(true), 10_000)
    expect((await r.tool('doc_read', { file: 'Plan.tcdoc' })).text).toMatch(/^This is Plan.tcdoc in Unify on this computer\.\n\n# Plan\n\nDoors at nine/)
    expect(await r.tool('doc_write', { file: 'Plan.tcdoc', markdown: md('# Plan', 'Doors at ten'), because: 'own' })).toEqual({ text: 'Wrote 1 section.', error: false })
    expect((await r.service.collab.read(fileDocName(path), { path })).markdown).toContain('Doors at ten')
  }, 20_000)

  it('a file that is not there is an error, never an empty document, by any name and by any tool', async () => {
    const r = await rig({ workspace: true })
    const asked: string[] = []
    const internal = r.toolCtx.service.internal
    r.toolCtx.service = { ...r.toolCtx.service, internal: (route: string, body: unknown) => (asked.push(route), internal(route, body)) } as never
    r.items.set('gone', { ...r.items.get('i1')!, id: 'gone', source: { at: 'file', host: 'env_box', path: join(r.dir, 'Gone.tcdoc') } } as CanvasItem)
    r.items.set('bare', { ...r.items.get('i1')!, id: 'bare', source: { at: 'file', host: 'env_box', path: 'Never made.tcdoc' } } as CanvasItem)
    const more = { doc_read: {}, doc_write: { markdown: 'x', because: 'own', revision: 'r0' }, doc_format: { on: { all: true }, run: { bold: true }, because: 'own' }, doc_suggest: { markdown: 'x' }, doc_comment: { quote: 'x', body: 'y' } }
    for (const [name, args] of Object.entries(more))
      for (const [named, words] of [[{ file: 'Never made.tcdoc' }, /^No file named "Never made.tcdoc"/], [{ file: join(r.dir, 'Unify', 'Never made.tcdoc') }, /^There is no file at /], [{ item: 'gone' }, /^There is no document at .*doc_create/], [{ item: 'bare' }, /without its full path/]] as const) {
        const got = await r.tool(name, { ...args, ...named })
        expect([name, got.error]).toEqual([name, true])
        expect(got.text).toMatch(words)
      }
    // The service was never asked, so nothing was made: not in the job, not in the folder this process stands in.
    expect(asked).toEqual([])
    for (const dir of [process.cwd(), r.dir, join(r.dir, 'Unify')]) expect(existsSync(join(dir, 'Never made.tcdoc'))).toBe(false)
  })

  it("no window opens a name against the program's folder", async () => {
    const r = await rig()
    await expect(r.ask('work.docs.open', { source: { at: 'file', host: 'env_box', path: 'Never made.tcdoc' } })).rejects.toThrow(/without its full path/)
  })
})

describe("a mail's attachment read as a document", () => {
  it('an agent reads it by its item and is refused a write or a comment, by item or by path', async () => {
    const r = await rig()
    const { attachmentDocPathOf, ATTACHMENT_READ_ONLY } = await import('./target')
    const ctx = r.ctx as unknown as { dataDir: string; canvas: { get: (id: string) => unknown } }
    const mail = { id: 'm1', sessionId: 't1', kind: 'document', title: 'Brief.docx', source: { at: 'mail', threadId: 'mt1', messageId: 'mm1', partId: '2', name: 'Brief.docx' } }
    const was = ctx.canvas.get
    ctx.canvas.get = (id: string) => (id === 'm1' ? mail : was(id))
    expect((await r.tool('doc_read', { item: 'm1' })).text).toMatch(/has not been opened yet/)
    const path = attachmentDocPathOf(ctx.dataDir, mail as never)
    mkdirSync(dirname(path), { recursive: true })
    await r.service.collab.writeMarkdown(fileDocName(path), 'owner', md('# Brief', 'Doors at nine'), { path })
    // The service holds it open; its file on disk is what says the pane has read the attachment.
    if (!existsSync(path)) writeFileSync(path, '')
    expect(await r.tool('doc_read', { item: 'm1' })).toEqual({ text: expect.stringMatching(/^# Brief\n\nDoors at nine\n\n\n---\nRevision r[0-9a-f]{16}: /), error: false })
    expect(await r.tool('doc_write', { item: 'm1', markdown: md('# Brief', 'Doors at ten'), because: 'own' })).toEqual({ text: ATTACHMENT_READ_ONLY, error: true })
    expect(await r.tool('doc_write', { file: path, markdown: md('# Brief', 'Doors at ten'), because: 'own' })).toEqual({ text: ATTACHMENT_READ_ONLY, error: true })
    expect(await r.tool('doc_comment', { item: 'm1', quote: 'Doors', body: 'Why nine?' })).toEqual({ text: ATTACHMENT_READ_ONLY, error: true })
  })
})

/** doc_create: the one way a thread makes a document it can write (work-docs.md "Making a document"). */
describe('a thread making a document', () => {
  it("makes a .tcdoc in the workspace's folder with its first text, opened in the canvas, and doc_write changes it", async () => {
    const r = await rig({ workspace: true })
    const made = await r.tool('doc_create', { title: 'UA status: talking points', markdown: md('# Talking points', 'C12: Mass Edit warns on conflicts.') })
    expect(made.error).toBe(false)
    expect(made.text).toMatch(/^Made UA status talking points\.tcdoc in the workspace's folder and opened it in the canvas as item i2\. Wrote/)
    const item = r.items.get('i2')!
    expect(item).toMatchObject({ kind: 'document', sessionId: 't1', source: { at: 'file', host: 'env_box', path: join(r.dir, 'Unify', 'UA status talking points.tcdoc') } })
    expect(existsSync(join(r.dir, 'Unify', 'UA status talking points.tcdoc'))).toBe(true)
    expect((await r.tool('doc_read', { item: 'i2' })).text).toContain('C12: Mass Edit warns on conflicts.')
    expect(await r.tool('doc_write', { item: 'i2', markdown: md('# Talking points', 'C12 and A38.'), because: 'own' })).toMatchObject({ error: false })
    expect((await r.tool('doc_read', { item: 'i2' })).text).toContain('C12 and A38.')
    // a second of the same name never writes over the first
    expect((await r.tool('doc_create', { title: 'UA status: talking points' })).text).toContain('UA status talking points 2.tcdoc')
  })

  it("from a subagent, opens in its root thread's pane and the subagent writes it there", async () => {
    const r = await rig({ workspace: true, pane: 'master' })
    expect((await r.tool('doc_create', { title: 'Brief' })).error).toBe(false)
    expect(r.items.get('i2')).toMatchObject({ sessionId: 'master' })
    expect(await r.tool('doc_write', { item: 'i2', markdown: 'Written by the child.', because: 'own' })).toMatchObject({ error: false })
  })

  it("in a job with LifeOS connected, makes a LifeOS document, with a project of the job when named; never one a guest sees, nor another job's", async () => {
    const made: unknown[] = []
    const r = await rig({ sector: 'unify', workspace: true, made, projects: [{ _id: 'p1', name: 'UnifyAssign' }, { _id: 'p2', name: 'TST portal', shared: true }] })
    const got = await r.tool('doc_create', { title: 'Talking points', markdown: 'Five fixes on staging.', project: 'p1' })
    expect(got).toMatchObject({ error: false, text: expect.stringMatching(/^Made a LifeOS document in the project and opened it in the canvas as item i2\./) })
    expect(made).toEqual([{ projectId: 'p1', title: 'Talking points' }])
    expect(r.items.get('i2')!.source).toEqual({ at: 'lifeos', table: 'docs', id: 'kd1' })
    expect((await r.tool('doc_read', { item: 'i2' })).text).toContain('Five fixes on staging.')
    expect(await r.tool('doc_create', { title: 'Shown', project: 'p2' })).toEqual({ text: expect.stringContaining('TST portal is shown to a guest'), error: true })
    expect(await r.tool('doc_create', { title: 'Far', project: 'p9' })).toEqual({ text: expect.stringContaining('This job has no LifeOS project p9'), error: true })
    expect((await r.tool('doc_create', { title: 'In the job' })).error).toBe(false)
    expect(made.at(-1)).toEqual({ sector: 'unify', title: 'In the job' })
  })

  it('an empty document tab a thread opened before is answered with the tool that makes one', async () => {
    const r = await rig({ workspace: true })
    r.items.set('i9', { id: 'i9', sessionId: 't1', kind: 'document', title: 'Talking points', source: { at: 'thread' } } as unknown as CanvasItem)
    for (const [name, args] of [['doc_read', { item: 'i9' }], ['doc_write', { item: 'i9', markdown: 'x', because: 'own', revision: 'r0' }]] as const)
      expect(await r.tool(name, args)).toEqual({ text: expect.stringContaining('Make a new document with doc_create'), error: true })
  })

  it("a Work Chat, with no folder and no LifeOS, is told where a document can be made", async () => {
    const r = await rig()
    expect(await r.tool('doc_create', { title: 'Brief' })).toEqual({ text: expect.stringContaining('so it has no folder'), error: true })
  })
})

describe('the fence', () => {
  it("a thread reaches only its own sector's LifeOS documents, whatever id it is handed", async () => {
    const r = await rig({ sector: 'purdue' })
    for (const [id, sector] of [['kdp', 'purdue'], ['kdc', 'cosmic']] as const) {
      r.convex.docs.set(id, { _id: id, sector, seq: 0, title: id, shared: false, markdown: '', plain: '' })
      await r.post('/internal/doc/write', { docId: id, markdown: `Words of ${sector}`, because: 'own', botId: 'k', fence: { sectors: 'all' } })
    }
    expect(await r.tool('doc_read', { doc: 'kdp' })).toEqual({ text: expect.stringMatching(/^Words of purdue\n\n\n---\nRevision r/), error: false })
    for (const [name, args] of [
      ['doc_read', { doc: 'kdc' }],
      ['doc_write', { doc: 'kdc', markdown: 'mine now', because: 'own' }],
      ['doc_comment', { doc: 'kdc', quote: 'Words', body: 'x' }]
    ] as const)
      expect(await r.tool(name, args)).toEqual({ text: 'LifeOS has no such document', error: true })
    expect((await r.post('/internal/doc/read', { docId: 'kdc', fence: { sectors: 'all' } }) as { markdown: string }).markdown).toBe('Words of cosmic\n')
  })
})

describe('an agent formatting a document', () => {
  const blue = { on: { styled: 'Heading 1' }, run: { color: '#0F4761' } }
  const margins = { setup: { margins: { left: 36, right: 36 } } }
  const snapshot = async (r: Awaited<ReturnType<typeof rig>>) => {
    const direct = await r.service.collab.hocuspocus.openDirectConnection(r.name, { principal: 'owner', role: 'edit', file: { path: r.path } })
    try {
      return { bytes: Y.encodeStateAsUpdate(direct.document!), page: readPage(direct.document!) }
    } finally {
      await direct.disconnect({ unloadImmediately: false })
    }
  }

  it('formats his own document with an Undo version, which restores the text formatting and margins', async () => {
    const r = await rig()
    expect(await r.tool('doc_format', { item: 'i1', ...blue, ...margins, because: 'own' })).toMatchObject({
      error: false, text: expect.stringMatching(/^Applied 3 formatting changes:.*Text colour set to #0F4761.*Margins become/)
    })
    const written = docsPushes(r.pushes).find((p) => p.written)?.written
    expect(written?.versionId).toBeTruthy()
    // Its after-version holds the format alone: Undo is offered for it.
    expect(written?.after).toBeTruthy()
    expect((await snapshot(r)).page?.setup.margins).toMatchObject({ left: 36, right: 36 })
    expect(await r.ask('work.docs.dismiss', { source: r.source, undo: true, after: written!.after })).toEqual({ ok: true, undone: true })
    expect((await snapshot(r)).page?.setup.margins).toMatchObject({ left: 72, right: 72 })
    expect((await r.tool('doc_read', { item: 'i1', with: 'styles' })).text).not.toContain('#0F4761')
  })

  it('a format whose after-version also took in a word of his offers no Undo', async () => {
    const r = await rig()
    const collab = r.service.collab as { edit: (...a: unknown[]) => Promise<void> }
    const edit = collab.edit
    // Right after the format's own edit, his line lands, before the version after it is cut.
    collab.edit = async (...a: unknown[]) => {
      await edit.apply(r.service.collab, a)
      if (typeof a[1] === 'string' && a[1].startsWith('agent:')) {
        collab.edit = edit
        await r.service.collab.writeMarkdown(r.name, 'owner', md('# Week 1', 'Meet the team at 9:00 AM', 'Bring the keys', '# Week 2', 'Shadow the front desk'), { path: r.path })
      }
    }
    expect((await r.tool('doc_format', { item: 'i1', ...blue, because: 'own' })).error).toBe(false)
    collab.edit = edit
    const written = docsPushes(r.pushes).find((p) => p.written)!.written!
    expect(written.versionId).toBeTruthy()
    expect(written.after).toBeUndefined()
    expect(await r.text()).toContain('Bring the keys')
  })

  it('a shared document keeps its bytes when asked has no owner quote, and writes with a verified quote', async () => {
    const r = await rig({ shared: true, ownerSaid: ['About this file: Onboarding plan ({path})\n\nMake both headings blue'] })
    const before = await snapshot(r)
    const no = await r.tool('doc_format', { file: r.path, ...blue, because: 'asked', quote: 'words he never typed' })
    expect(no.text).toMatch(/^Suggested in the document: formatting on 2 paragraphs\. .*quote was not found/)
    expect((await snapshot(r)).bytes).toEqual(before.bytes)
    expect((await snapshot(r)).page).toBeNull()
    expect(await r.branches()).toHaveLength(1)
    const asked = await r.tool('doc_format', { file: r.path, ...blue, because: 'asked', quote: 'both headings blue' })
    expect(asked).toEqual({ error: false, text: 'Formatted 2 paragraphs: Text colour set to #0F4761.' })
    expect((await snapshot(r)).page?.schema).toBe(1)
    expect(docsPushes(r.pushes).some((p) => p.written)).toBe(false)
  })

  it('a routine can write only in a run on his own document', async () => {
    const noRun = await rig({ shared: true })
    expect((await noRun.tool('doc_format', { item: 'i1', ...margins, because: 'routine' })).text).toMatch(/This thread runs no routine/)
    expect((await snapshot(noRun)).page).toBeNull()
    const sharedRun = await rig({ shared: true, routineRunId: 'run1' })
    expect((await sharedRun.tool('doc_format', { item: 'i1', ...margins, because: 'routine' })).text).toMatch(/^Suggested.*none does, so this counts as your own idea/)
    expect((await snapshot(sharedRun)).page).toBeNull()
    const privateRun = await rig({ routineRunId: 'run1' })
    expect((await privateRun.tool('doc_format', { item: 'i1', ...margins, because: 'routine' })).text).toMatch(/^Applied 1 formatting change/)
    expect((await snapshot(privateRun)).page?.setup.margins.left).toBe(36)
  })

  it('own ideas stay private on a shared document or in Suggests mode, and the page can be taken alone', async () => {
    const r = await rig({ shared: true })
    const before = await snapshot(r)
    const result = await r.tool('doc_format', { item: 'i1', ...blue, ...margins, because: 'own' })
    expect(result.text).toMatch(/^Suggested in the document: formatting on 3 formatting changes/)
    expect((await snapshot(r)).bytes).toEqual(before.bytes)
    expect(docsPushes(r.pushes).some((p) => p.branches)).toBe(true)
    const [branch] = await r.branches() as { id: string; diff: { page: string[]; rows: unknown[] } }[]
    expect(branch!.diff.page).toContainEqual(expect.stringMatching(/^Margins become/))
    expect(await r.post('/internal/history/decide', { file: r.path, branchId: branch!.id, which: ['@page'], accept: true, fence: { sectors: 'all' } })).toMatchObject({ left: 2 })
    expect((await snapshot(r)).page?.setup.margins.left).toBe(36)
    expect((await r.tool('doc_read', { item: 'i1', with: 'styles' })).text).not.toContain('#0F4761')

    const mine = await rig()
    await mine.ask('work.docs.mode', { source: mine.source, mode: 'suggests' })
    expect((await mine.tool('doc_format', { item: 'i1', ...margins, because: 'own' })).text).toMatch(/^Suggested in the document: formatting/)
    expect((await snapshot(mine)).page).toBeNull()
  })

  it('missing does not raise the schema, and the socket refuses malformed formatting with 400', async () => {
    const r = await rig()
    const before = await snapshot(r)
    expect(await r.tool('doc_format', { item: 'i1', on: { quote: 'no such words' }, run: { size: 17 }, ...margins, because: 'own' }))
      .toEqual({ error: false, text: 'Nothing in the document matches that.' })
    for (const change of [
      { setup: { columns: 5 } }, { setup: { margins: { left: -1 } } },
      { style: { name: 'Title', fontSize: 900 } }, { theme: { name: 'Incomplete' } },
      { header: { start: [{ field: 'unsupported' }], center: [], end: [] } },
      { text: { target: { all: true, styled: 'Title' }, run: { bold: true } } },
      { text: { target: { all: true }, run: { color: '#QQQQQQ' } } }
    ]) {
      await expect(r.post('/internal/docs/format', { file: r.path, principal: 'agent:env_box:t1', because: 'own', fence: { sectors: 'all' }, change }))
        .rejects.toMatchObject({ status: 400 })
    }
    await expect(r.post('/internal/docs/format', {
      file: r.path, principal: 'agent:env_box:t1', because: 'own', fence: { sectors: 'all', draftOnly: 0 }, change: margins
    })).rejects.toMatchObject({ status: 400 })
    expect((await snapshot(r)).bytes).toEqual(before.bytes)
    expect(await r.branches()).toEqual([])
  })

  it('doc_read describes a classic document and reports resolved style, theme, page and block formatting when styled', async () => {
    const r = await rig()
    const classic = await r.tool('doc_read', { file: r.path, with: 'styles' })
    expect(classic.text).toContain('This document has no styles of its own yet.')
    expect((await r.tool('doc_format', { file: r.path, ...blue, ...margins, style: { name: 'Heading 1', fontFamily: 'Arial', color: 'theme:accent1' }, because: 'own' })).error).toBe(false)
    const styled = await r.tool('doc_read', { file: r.path, with: 'styles' })
    expect(styled.text).toMatch(/^# Week 1/)
    expect(styled.text).toContain('Theme TempCode. Heading font')
    expect(styled.text).toContain('36 pt left')
    expect(styled.text).toContain('Heading 1: Arial, 16 pt, bold, #2A78D6 (theme:accent1)')
    expect(styled.text).toContain('Week 1: Heading 1, Text colour set to #0F4761.')
  })

  it('the fence refuses doc_format on a document outside the thread sector', async () => {
    const r = await rig({ sector: 'purdue' })
    r.convex.docs.set('kdc', { _id: 'kdc', sector: 'cosmic', seq: 0, title: 'kdc', shared: false, markdown: '', plain: '' })
    await r.post('/internal/doc/write', { docId: 'kdc', markdown: 'Words of cosmic', because: 'own', botId: 'k', fence: { sectors: 'all' } })
    expect(await r.tool('doc_format', { doc: 'kdc', ...margins, because: 'own' })).toEqual({ text: 'LifeOS has no such document', error: true })
    expect((await r.post('/internal/docs/read', { docId: 'kdc', with: 'styles', fence: { sectors: 'all' } }) as { styles: string[] }).styles)
      .toEqual(['This document has no styles of its own yet.'])
  })

  it('the doc_format description fits 400 UTF-8 bytes', () => {
    expect(Buffer.byteLength(docTools.find((tool) => tool.name === 'doc_format')!.description, 'utf8')).toBeLessThanOrEqual(400)
  })
})

describe('comments', () => {
  it('an agent comments on words, a table cell included; the thread is listed and named for its thread', async () => {
    const r = await rig()
    expect(await r.tool('doc_comment', { item: 'i1', quote: 'front desk', body: 'Which desk?' })).toEqual({ text: 'Commented.', error: false })
    const { rows, names } = await r.ask<{ rows: DocThreadRow[]; names: Record<string, string> }>('work.docs.threads', { source: r.source })
    expect(rows).toHaveLength(1)
    expect(rows[0]!.thread.quote).toBe('front desk')
    expect(rows[0]!.comments[0]!.authorMemberId).toBe('agent:env_box:t1')
    expect(names['agent:env_box:t1']).toBe('Northside PT kickoff')
    expect((await r.tool('doc_read', { item: 'i1' })).text).toContain('Open comments:\n- on “front desk”: Which desk?')
  })

  it('is refused on a shared document, which others read before he would', async () => {
    const r = await rig({ shared: true })
    expect(await r.tool('doc_comment', { item: 'i1', quote: 'front desk', body: 'Which desk?' })).toEqual({ text: SHARED_COMMENT, error: true })
    const { rows } = await r.ask<{ rows: DocThreadRow[] }>('work.docs.threads', { source: r.source })
    expect(rows).toEqual([])
  })

  it('words that are not there make no thread', async () => {
    const r = await rig()
    expect(await r.tool('doc_comment', { item: 'i1', quote: 'not in it', body: 'x' })).toEqual({ text: 'Those words are not in the document. Quote them exactly as they stand.', error: true })
    const { rows } = await r.ask<{ rows: DocThreadRow[] }>('work.docs.threads', { source: r.source })
    expect(rows.filter((x) => x.thread.deletedAt === null)).toEqual([])
  })

  it("his own replies, edits, reactions and resolve on a file's threads", async () => {
    const r = await rig()
    const made = await r.ask<DocThreadRow>('work.docs.thread', { source: r.source, change: { op: 'create', body: '[]', quote: 'Week 2' } })
    const reply = await r.ask<{ publicId: string }>('work.docs.thread', { source: r.source, change: { op: 'reply', threadId: made.thread.publicId, body: 'b' } })
    await r.ask('work.docs.thread', { source: r.source, change: { op: 'react', commentId: reply.publicId, emoji: '👍', reacted: true } })
    await r.ask('work.docs.thread', { source: r.source, change: { op: 'resolve', threadId: made.thread.publicId, resolved: true } })
    const [row] = (await r.ask<{ rows: DocThreadRow[] }>('work.docs.threads', { source: r.source })).rows
    expect(row!.thread).toMatchObject({ resolved: true, resolvedByMemberId: 'owner' })
    expect(row!.comments[1]!.reactions).toEqual([expect.objectContaining({ emoji: '👍', memberIds: ['owner'] })])
    expect(docsPushes(r.pushes).filter((p) => p.threads)).toHaveLength(4)
  })

  it("LifeOS's rows read as the editor's, an outside author by name", () => {
    expect(
      fromLifeos([
        {
          thread: { _id: 't', quote: 'q', resolved: false, at: 1, editedAt: 2 },
          comments: [{ _id: 'c', externalAuthor: { name: 'Dana Lee' }, body: '[]', reactions: [{ emoji: '👍', at: 3, by: ['owner'] }], at: 1, editedAt: 1 }]
        }
      ])
    ).toEqual([
      {
        thread: { publicId: 't', quote: 'q', resolved: false, resolvedAt: null, resolvedByMemberId: null, createdAt: 1, updatedAt: 2, deletedAt: null },
        comments: [{ publicId: 'c', body: '[]', authorMemberId: 'external:Dana Lee', reactions: [{ emoji: '👍', createdAt: 3, memberIds: ['owner'] }], createdAt: 1, updatedAt: 1, deletedAt: null }]
      }
    ])
  })
})

describe('opening a document', () => {
  it('a .tcdoc opens by its resolved name; a read-only key views; outside its roots a remote key is refused', async () => {
    const r = await rig()
    const opened = await r.ask<DocOpen>('work.docs.open', { source: r.source })
    expect(opened).toMatchObject({ doc: r.name, title: 'Onboarding plan', role: 'edit', shared: false, mode: 'writes', me: 'owner' })
    // The host says the highest document schema it reads and writes, so a window offers nothing newer.
    expect(opened.schema).toBe(DOCUMENT_SCHEMA)
    expect(DOCUMENT_SCHEMA).toBeGreaterThanOrEqual(1)
    await expect(r.ask('work.docs.open', { source: r.source }, { kind: 'remote', caps: ['read'] })).rejects.toBeInstanceOf(FenceError)
  })

  it('a document others read is edited, commented on and renamed by his press alone: his window or a key that may approve', async () => {
    const r = await rig()
    r.convex.docs.set('kds', { _id: 'kds', sector: 'life', seq: 0, title: 'Plan', shared: true, markdown: '', plain: '' })
    const source = { at: 'lifeos', table: 'docs', id: 'kds' } as const
    const roles: string[] = []
    ;(r.ctx as unknown as { service: Record<string, unknown> }).service.token = async (t: { role: string }) => (roles.push(t.role), 'tok')
    const operator: Caller = { kind: 'remote', caps: ['read', 'operate'] }
    const approver: Caller = { kind: 'remote', caps: ['read', 'operate', 'approve'] }
    expect((await r.ask<DocOpen>('work.docs.open', { source }, operator)).role).toBe('view')
    expect((await r.ask<DocOpen>('work.docs.open', { source }, approver)).role).toBe('edit')
    expect((await r.ask<DocOpen>('work.docs.open', { source })).role).toBe('edit')
    for (const by of [operator, approver, { kind: 'local', caps: [] } as Caller]) await r.ask('work.docs.token', { source }, by)
    expect(roles).toEqual(['view', 'edit', 'edit'])
    await expect(r.ask('work.docs.thread', { source, change: { op: 'create', body: '[]', quote: 'Plan' } }, operator)).rejects.toThrow(NEEDS_PRESS)
    await expect(r.ask('work.docs.rename', { source, title: 'Other' }, operator)).rejects.toThrow(NEEDS_PRESS)
    // One only he reads: a key that may operate edits it as before.
    r.convex.docs.get('kds')!.shared = false
    expect((await r.ask<DocOpen>('work.docs.open', { source }, operator)).role).toBe('edit')
  })

  it("the socket is relayed: a far window's frames reach the service and its answers come back", async () => {
    const r = await rig()
    ;(r.ctx as unknown as { service: Record<string, unknown> }).service.token = async () => 'tok'
    const { socket } = await r.ask<{ socket: string }>('work.docs.connect', { source: r.source })
    // A Hocuspocus auth message for a bad token: the service answers it, so a frame went there and back.
    await r.ask('work.docs.send', { socket, frames: [Buffer.from([0]).toString('base64')] })
    const got = await r.ask<{ frames: string[]; closed?: unknown }>('work.docs.recv', { socket })
    expect(got.frames.length + (got.closed ? 1 : 0)).toBeGreaterThan(0)
    await r.ask('work.docs.close', { socket })
    await expect(r.ask('work.docs.recv', { socket })).rejects.toThrow(/closed/)
  })
})

describe('an open that comes ready', () => {
  it("answers the editor's socket, made for the window's schema, and its first token beside the document; a plain open makes neither", async () => {
    const r = await rig()
    const roles: string[] = []
    ;(r.ctx as unknown as { service: Record<string, unknown> }).service.token = async (t: { role: string }) => (roles.push(t.role), 'tok')
    const asked: string[] = []
    const relay = docsOf(r.ctx).relay
    const connect = relay.connect.bind(relay)
    relay.connect = (url: string, doc: string) => (asked.push(url), connect(url, doc))
    const plain = await r.ask<DocOpen & { ready?: unknown }>('work.docs.open', { source: r.source })
    expect(plain.ready).toBeUndefined()
    expect(asked).toEqual([])
    const open = await r.ask<DocOpen & { ready?: { socket: string; token: { token: string; expiresAt: number }; schema?: number } }>('work.docs.open', { source: r.source, ready: { schema: 1 } })
    expect(open.doc).toBe(plain.doc)
    expect(open.ready).toMatchObject({ token: { token: 'tok' }, schema: 1 })
    expect(open.ready!.socket).toMatch(/.{8,}/)
    expect(asked[0]).toMatch(/\/w\/doc\/[^?]+\?schema=1$/)
    expect(roles).toEqual(['edit'])
    // The socket is the relay's own, as one `connect` made: frames go up it and it closes.
    await r.ask('work.docs.send', { socket: open.ready!.socket, frames: [Buffer.from([0]).toString('base64')] })
    await r.ask('work.docs.close', { socket: open.ready!.socket })
  })

  it('leaves out what it cannot make now, and still answers the document', async () => {
    const r = await rig()
    ;(r.ctx as unknown as { service: Record<string, unknown> }).service.token = async () => {
      throw new Error('The service is starting')
    }
    const open = await r.ask<DocOpen & { ready?: unknown }>('work.docs.open', { source: r.source, ready: {} })
    expect(open.doc).toBeTruthy()
    expect(open.ready).toBeUndefined()
  })
})

describe('the schema a window knows', () => {
  it("is said to the service in the socket's address, for the window whose socket this host opens; a window that says none says nothing", async () => {
    const r = await rig()
    ;(r.ctx as unknown as { service: Record<string, unknown> }).service.token = async () => 'tok'
    const asked: string[] = []
    const relay = docsOf(r.ctx).relay
    const connect = relay.connect.bind(relay)
    relay.connect = (url: string, doc: string) => (asked.push(url), connect(url, doc))
    const a = await r.ask<{ socket: string }>('work.docs.connect', { source: r.source, schema: 1 })
    const b = await r.ask<{ socket: string }>('work.docs.connect', { source: r.source })
    expect(asked[0]).toMatch(/\/w\/doc\/[^?]+\?schema=1$/)
    expect(asked[1]).toMatch(/\/w\/doc\/[^?]+$/)
    await r.ask('work.docs.close', { socket: a.socket })
    await r.ask('work.docs.close', { socket: b.socket })
    // Only a whole number is ever written into the address: nothing a socket could be steered with.
    const c = await r.ask<{ socket: string }>('work.docs.connect', { source: r.source, schema: '1&x=y' })
    expect(asked[2]).toMatch(/\/w\/doc\/[^?&]+$/)
    await r.ask('work.docs.close', { socket: c.socket })
  })
})

describe('the relay', () => {
  it('sends in order, holds frames sent before the socket opened, waits for an answer, says when it closed, and closes an idle one', async () => {
    const wss = new WebSocketServer({ port: 0 })
    const seen: string[] = []
    wss.on('connection', (ws) =>
      ws.on('message', (data: Buffer) => {
        seen.push(data.toString())
        if (data.toString() === 'bye') ws.close(4403, 'stop')
        else ws.send(Buffer.from(`echo ${data.toString()}`))
      })
    )
    await new Promise((resolve) => wss.once('listening', resolve))
    const port = (wss.address() as { port: number }).port
    let now = 0
    const relay = createRelay({ now: () => now, waitMs: 2000, idleMs: 60_000 })
    const id = relay.connect(`ws://127.0.0.1:${port}/x`, 'd1')
    expect(relay.docs()).toEqual(new Set(['d1']))
    relay.send(id, [Buffer.from('one').toString('base64'), Buffer.from('two').toString('base64')])
    const frames: string[] = []
    while (frames.length < 2) frames.push(...(await relay.recv(id)).frames.map((f) => Buffer.from(f, 'base64').toString()))
    expect(seen).toEqual(['one', 'two'])
    expect(frames).toEqual(['echo one', 'echo two'])
    // Every frame sent so far has left for the service: the socket's document.
    expect(await relay.sent(id)).toBe('d1')
    relay.send(id, [Buffer.from('bye').toString('base64')])
    let closed: unknown
    while (!closed) closed = (await relay.recv(id)).closed
    expect(closed).toEqual({ code: 4403, reason: 'stop' })
    expect(relay.docs()).toEqual(new Set())
    const idle = relay.connect(`ws://127.0.0.1:${port}/x`, 'd2')
    now = 120_000
    await expect.poll(() => relay.docs().has('d2'), { timeout: 7000 }).toBe(false)
    expect(() => relay.send(idle, [])).toThrow(/closed/)
    // A waiting recv hears the host stop at once.
    const waiting = relay.connect(`ws://127.0.0.1:${port}/x`, 'd3')
    const heard = relay.recv(waiting)
    relay.stop()
    expect((await heard).closed).toEqual({ code: 1001, reason: 'the host stopped' })
    wss.close()
  }, 15_000)
})

describe('a relayed socket whose frames are pushed', () => {
  const echoServer = async () => {
    const wss = new WebSocketServer({ port: 0 })
    wss.on('connection', (ws) =>
      ws.on('message', (data: Buffer) => {
        if (data.toString() === 'bye') ws.close(4403, 'stop')
        else for (const part of data.toString().split(',')) ws.send(Buffer.from(`echo ${part}`))
      })
    )
    await new Promise((resolve) => wss.once('listening', resolve))
    return { wss, url: `ws://127.0.0.1:${(wss.address() as { port: number }).port}/x` }
  }

  it("pushes the service's frames to its window at once and in order, with no recv, and its close last", async () => {
    const { wss, url } = await echoServer()
    let now = 0
    const relay = createRelay({ now: () => now, idleMs: 60_000 })
    const outs: RelayOut[] = []
    const window = new AbortController()
    const id = relay.connect(url, 'd1', { send: (out) => void outs.push(out), signal: window.signal })
    relay.send(id, [Buffer.from('a,b,c').toString('base64')])
    await expect.poll(() => outs.length).toBe(3)
    expect(outs.map((o) => [o.socket, o.seq, Buffer.from(o.frames[0]!, 'base64').toString()])).toEqual([
      [id, 1, 'echo a'],
      [id, 2, 'echo b'],
      [id, 3, 'echo c'],
    ])
    // Quiet for longer than the idle line: a pushed socket lives as long as its window's.
    now = 120_000
    await new Promise((r) => setTimeout(r, 5_500))
    expect(relay.docs().has('d1')).toBe(true)
    relay.send(id, [Buffer.from('bye').toString('base64')])
    await expect.poll(() => outs.at(-1)?.closed).toEqual({ code: 4403, reason: 'stop' })
    expect(outs.at(-1)).toMatchObject({ seq: 4, frames: [] })
    expect(() => relay.send(id, [])).toThrow(/closed/)
    relay.stop()
    wss.close()
  }, 15_000)

  it("closes when its window's socket goes, and the service's socket with it", async () => {
    const { wss, url } = await echoServer()
    const closedAtService = new Promise<void>((resolve) => wss.on('connection', (ws) => ws.on('close', () => resolve())))
    const relay = createRelay()
    const outs: RelayOut[] = []
    const window = new AbortController()
    const id = relay.connect(url, 'd1', { send: (out) => void outs.push(out), signal: window.signal })
    relay.send(id, [Buffer.from('a').toString('base64')])
    await expect.poll(() => outs.length).toBe(1)
    window.abort()
    await closedAtService
    expect(relay.docs()).toEqual(new Set())
    expect(() => relay.send(id, [])).toThrow(/closed/)
    relay.stop()
    wss.close()
  })

  it('a socket with no window to push to waits for recv, as a window a release behind reads it', async () => {
    const { wss, url } = await echoServer()
    const relay = createRelay({ waitMs: 2000 })
    const id = relay.connect(url, 'd1')
    relay.send(id, [Buffer.from('a').toString('base64')])
    const got = await relay.recv(id)
    expect(got.frames.map((f) => Buffer.from(f, 'base64').toString())).toEqual(['echo a'])
    relay.stop()
    wss.close()
  })

  it("the docs module pushes only to the asking window's socket, and says so; a call with no socket of its own reads by recv", async () => {
    const r = await rig()
    ;(r.ctx as unknown as { service: Record<string, unknown> }).service.token = async () => 'tok'
    const pushed: unknown[] = []
    const window = new AbortController()
    const mine: Caller = { kind: 'local', caps: [], reply: { send: (p) => void pushed.push(p), signal: window.signal } }
    const asked = await r.ask<{ socket: string; push?: true }>('work.docs.connect', { source: r.source, push: true }, mine)
    expect(asked.push).toBe(true)
    // A Hocuspocus auth message for a bad token: the service answers it, and the answer is pushed, not queued.
    await r.ask('work.docs.send', { socket: asked.socket, frames: [Buffer.from([0]).toString('base64')] }, mine)
    await expect.poll(() => pushed.length).toBeGreaterThan(0)
    expect(pushed[0]).toMatchObject({ push: 'work.docs.frames', socket: asked.socket, seq: 1 })
    const open = await r.ask<{ ready?: { socket: string; push?: true } }>('work.docs.open', { source: r.source, ready: { push: true } }, mine)
    expect(open.ready?.push).toBe(true)
    const plain = await r.ask<{ socket: string; push?: true }>('work.docs.connect', { source: r.source, push: true })
    expect(plain.push).toBeUndefined()
    window.abort()
    await r.ask('work.docs.close', { socket: plain.socket })
    // (the service hears the sockets close before the rig goes)
    await new Promise((resolve) => setTimeout(resolve, 300))
  })
})

describe('the relay\'s limits', () => {
  it('refuses a socket past the most a host holds', () => {
    const fake = () => ({ on() {}, close() {}, terminate() {}, send() {}, readyState: 0, binaryType: '' }) as never
    const relay = createRelay({ socket: fake })
    for (let i = 0; i < SOCKETS_MAX; i++) relay.connect('ws://x', `d${i}`)
    expect(() => relay.connect('ws://x', 'one more')).toThrow(/too many documents/)
    relay.stop()
  })
})

describe('words for the bar', () => {
  it('counts sections by heading, else paragraphs', () => {
    expect(changedParts('# A\n\nx\n\n# B\n\ny', '# A\n\nx2\n\n# B\n\ny')).toEqual({ count: 1, unit: 'section' })
    expect(changedParts('a\n\nb', 'a\n\nb2\n\nc')).toEqual({ count: 2, unit: 'paragraph' })
  })
})
