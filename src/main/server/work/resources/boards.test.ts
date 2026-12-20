import { readFileSync, writeFileSync } from 'node:fs'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { emptyBoard } from '@shared/board'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { BoardRequestSchemas, type BoardPush } from '@shared/contract-board'
import { ResourceCall } from '@shared/contract-resources-made'
import { noLooks } from '@shared/looks'
import type { SessionMeta } from '@shared/events'
import { makeRig, type Rig, WS } from '../files/testkit'
import { closeFilesState } from '../files/handle'
import { BOARD_FILE, LOG_BYTES, packBoard } from './boards'
import { ResourceHost } from './host'

let rig: Rig, host: ResourceHost, threads: SessionMeta[], pushes: BoardPush[]
const thread = (id: string, over: Partial<SessionMeta> = {}) =>
  ({ id, title: id, workspaceId: WS, cwd: rig.folder, masterId: null, projectId: null, parentId: null, provider: 'claude', model: 'm', reasoning: 'high', ...over }) as SessionMeta
const edit = (s: SessionMeta, args: Extract<ResourceCall, { tool: 'board_edit' }>['args']) =>
  host.tool(s, ResourceCall.parse({ tool: 'board_edit', args })) as Promise<{ id: string; rev: number; ids?: string[]; refused?: string[]; board?: string }>

beforeEach(() => {
  rig = makeRig()
  rig.db.exec(`ALTER TABLE workspaces ADD COLUMN link_id TEXT;
  ALTER TABLE workspaces ADD COLUMN home TEXT;
  CREATE TABLE projects(id TEXT,name TEXT,workspace_id TEXT,lifeos_project_id TEXT);
  CREATE TABLE work_links_rows(id,work_host,work_workspace_id,work_name,work_sector,code_host,code_workspace_id,code_link_id,code_name,made_at);`)
  threads = [thread('master01', { isMaster: true, title: 'Order the chapters' }), thread('child', { masterId: 'master01' }), thread('chat'), thread('stranger', { workspaceId: 'w2', cwd: rig.otherFolder })]
  host = new ResourceHost(rig.ctx, {
    sessions: () => threads,
    looks: (id) => noLooks(id),
    attachments: () => [],
    pagesRoot: () => null,
    pageTitles: async () => new Map(),
    today: async () => [],
    ownFile: async () => false,
    work: async () => rig.ctx
  })
  pushes = []
  host.boards.onChange((p) => pushes.push(p))
})
afterEach(() => {
  host.watch.close()
  closeFilesState(rig.db)
  rig.close()
})

it('a thread makes a board in its house; it is listed, read as words and kept as a .tcboard', async () => {
  const made = await edit(threads[0], { title: 'Chapter order', ops: [{ op: 'add', id: 'one', x: 0, y: 0, name: 'Opening', line: 'Sets the scene' }, { op: 'add', id: 'two', x: 300, y: 0, name: 'Middle' }, { op: 'connect', from: 'one', to: 'two' }] })
  expect(made).toMatchObject({ rev: 1, ids: ['one', 'two', expect.any(String)] })
  expect(made.board).toContain('[one] Opening — Sets the scene')
  const { rows } = await host.list({ scope: { master: 'master01' } })
  expect(rows).toMatchObject([{ kind: 'board', title: 'Chapter order', filed: true }])
  const path = host.store.get(made.id)!.path
  expect(path).toMatch(/Resources\/_Workspace\/Order the chapters \(master01\)\/Chapter order\.tcboard$/)
  expect(Object.keys(unzipSync(readFileSync(path))).sort()).toEqual(['board.json', 'ops.jsonl', 'preview.md'])
  expect(await host.tool(threads[1], { tool: 'resource_read', args: { id: made.id } })).toMatchObject({ kind: 'board', text: expect.stringContaining('Opening') })
  // A thread cannot file a .tcboard of its own making.
  writeFileSync(rig.folder + '/x.tcboard', 'x')
  await expect(host.tool(threads[0], { tool: 'resource_file', args: { path: 'x.tcboard' } })).rejects.toThrow()
})

it('his edits and a thread’s at once both land, and each side sees the other’s', async () => {
  const { id } = await edit(threads[0], { title: 'Plan', ops: [{ op: 'add', id: 'a', x: 0, y: 0, name: 'Start' }] })
  pushes = []
  const [mine, theirs] = await Promise.all([
    host.boards.edit(id, '', [{ op: 'move', id: 'a', x: 40, y: 80 }, { op: 'note', x: 0, y: 200, text: 'Shorter' }]),
    edit(threads[1], { board: id, rev: 1, ops: [{ op: 'rename', id: 'a', name: 'Prologue' }] })
  ])
  const board = (await host.boards.open(id)).board
  expect(board.rev).toBe(3)
  expect(board.boxes[0]).toMatchObject({ x: 40, y: 80, name: 'Prologue' })
  expect(board.notes[0]).toMatchObject({ text: 'Shorter', by: '' })
  // His window hears both, with who and what changed.
  expect(pushes.map((p) => [p.by, p.rev])).toEqual([['', 2], ['child', 3]])
  expect(mine.board.rev).toBe(2)
  // The thread saw rev 1 and his edit came first: its answer carries the board as words, naming him.
  expect(theirs.board).toContain('The owner: Shorter')
  expect((await edit(threads[1], { board: id, rev: 3, ops: [{ op: 'move', id: 'a', x: 1, y: 1 }] })).board).toBeUndefined()
})

it('each side’s Undo reverts only its own ops', async () => {
  const { id } = await edit(threads[0], { title: 'Plan', ops: [{ op: 'add', id: 'a', x: 0, y: 0, name: 'Start' }] })
  await host.boards.edit(id, '', [{ op: 'move', id: 'a', x: 500, y: 500 }])
  const undone = await edit(threads[0], { board: id, undo: true })
  expect(undone.refused).toBeUndefined()
  const b = (await host.boards.open(id)).board
  expect(b.boxes).toHaveLength(0)
  // His move went with the box; his Undo now has nothing left to put back.
  expect((await host.boards.undo(id, '')).refused).toEqual(['Your last change was already replaced.'])
})

it('keeps a board to its house and its words as text', async () => {
  const { id } = await edit(threads[0], { title: '<b>Plan</b>', ops: [{ op: 'add', id: 'a', x: 0, y: 0, name: '<img src=x onerror=alert(1)>' }] })
  await expect(edit(threads[3], { board: id, ops: [{ op: 'remove', id: 'a' }] })).rejects.toThrow()
  await expect(edit(threads[2], { board: id, ops: [{ op: 'remove', id: 'a' }] })).rejects.toThrow('No such board in this house.')
  const { board } = await host.boards.open(id)
  expect(board.boxes[0].name).toBe('<img src=x onerror=alert(1)>')
  // A board.json changed outside Docket opens through the same strict reader.
  const path = host.store.get(id)!.path
  const zip = unzipSync(readFileSync(path))
  zip['board.json'] = strToU8(JSON.stringify({ title: 'T', boxes: [{ id: 'a', name: { html: '<b>' }, x: 'far', script: 'x' }] }))
  writeFileSync(path, zipSync(zip))
  expect((await host.boards.open(id)).board.boxes).toEqual([{ id: 'a', x: 0, y: 0, w: 200, h: 72, name: 'Box', by: '', at: 0 }])
  expect(strFromU8(zip['board.json'])).toContain('far')
})

it('New board from his window lands in the scope’s folder; only his window may call board requests', async () => {
  const { id } = await host.makeBoard({ workspace: WS }, 'Seating')
  expect(host.store.get(id)).toMatchObject({ row: { kind: 'board', by: { title: 'You' } } })
  expect(host.store.get(id)!.path).toMatch(/Resources\/_Workspace\/Seating\.tcboard$/)
  await expect(host.makeBoard({ master: 'child' }, 'x')).rejects.toThrow('No such master.')
  expect(BoardRequestSchemas.map((s) => s.shape.method.value)).toEqual(['resources.board.open', 'resources.board.edit', 'resources.board.undo', 'resources.board.make'])
})

it('bounds a board: a full one refuses edits, its log drops the oldest lines, an oversized file is refused before it is read', async () => {
  // The log keeps its newest lines within LOG_BYTES.
  const change = { kind: 'notes' as const, id: 'n', before: null, after: { text: 'x'.repeat(1000) } }
  const log = Array.from({ length: 2000 }, (_, i) => ({ rev: i + 1, by: '', at: 0, changes: [change] }))
  const kept = strFromU8(unzipSync(packBoard(emptyBoard('T'), log).bytes)['ops.jsonl']).split('\n')
  expect(kept.join('\n').length).toBeLessThanOrEqual(LOG_BYTES)
  expect(JSON.parse(kept.at(-1)!).rev).toBe(2000)
  // Past BOARD_JSON a board is full.
  const big = { ...emptyBoard('T'), notes: [{ id: 'n', x: 0, y: 0, text: 'é'.repeat(600 * 1024), by: '', at: 0 }] }
  expect(packBoard(big as never, []).full).toBe(true)

  const { id } = await edit(threads[0], { title: 'Plan', ops: [{ op: 'add', id: 'a', x: 0, y: 0, name: 'Start' }] })
  const path = host.store.get(id)!.path
  // A thread's edit counts against its daily bytes.
  const used = rig.ctx.db.prepare('SELECT bytes FROM resource_daily WHERE session=?').get('master01') as { bytes: number }
  expect(used.bytes).toBeGreaterThan(0)
  // A zip that would inflate past BOARD_FILE is refused before it is inflated.
  writeFileSync(path, zipSync({ 'board.json': new Uint8Array(BOARD_FILE + 1) }))
  await expect(host.boards.open(id)).rejects.toThrow('This board is too large to open.')
  // A file past BOARD_FILE on disk is refused before a byte is read.
  writeFileSync(path, new Uint8Array(BOARD_FILE + 1))
  await expect(host.boards.open(id)).rejects.toThrow()
  await expect(host.boards.edit(id, '', [{ op: 'move', id: 'a', x: 1, y: 1 }])).rejects.toThrow()
})
