import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { emptyBoard, SOMEONE } from '@shared/board'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { BoardRequestSchemas, type BoardPush } from '@shared/contract-board'
import { ResourceCall } from '@shared/contract-resources-made'
import { noLooks } from '@shared/looks'
import type { SessionMeta } from '@shared/events'
import { makeRig, type Rig, WS } from '../files/testkit'
import { closeFilesState } from '../files/handle'
import { BOARD_FILE, LOG_BYTES, boardSeams, packBoard } from './boards'
import { boardCall } from './boardCalls'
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

it('each side’s Undo reverts only its own ops, and his takes back what a thread did to his', async () => {
  const { id } = await edit(threads[0], { title: 'Plan', ops: [{ op: 'add', id: 'a', x: 0, y: 0, name: 'Start' }] })
  await host.boards.edit(id, '', [{ op: 'move', id: 'a', x: 500, y: 500 }])
  // He moved the thread's box since: its Undo would take his move with it, so it is refused.
  expect((await edit(threads[0], { board: id, undo: true })).refused).toEqual(['Your last change was already replaced.'])
  expect((await host.boards.open(id)).board.boxes[0]).toMatchObject({ x: 500, y: 500 })
  // A thread removes his box and both its arrows; his Undo puts all three back.
  const made = await host.makeBoard({ workspace: WS }, 'Mine')
  await host.boards.edit(made.id, '', [{ op: 'add', id: 'a', x: 0, y: 0, name: 'A' }, { op: 'add', id: 'b', x: 300, y: 0, name: 'B' }, { op: 'add', id: 'c', x: 600, y: 0, name: 'C' }, { op: 'connect', id: 'ab', from: 'a', to: 'b' }, { op: 'connect', id: 'bc', from: 'b', to: 'c' }])
  expect((await host.boards.edit(made.id, 'chat', [{ op: 'remove', id: 'b' }])).refused).toEqual([])
  expect((await host.boards.open(made.id)).board.arrows).toEqual([])
  expect((await host.boards.undo(made.id, '')).refused).toEqual([])
  const back = (await host.boards.open(made.id)).board
  expect(back.boxes.map((b) => b.id).sort()).toEqual(['a', 'b', 'c'])
  expect(back.arrows.map((a) => a.id).sort()).toEqual(['ab', 'bc'])
})

it('keeps the board before a thread’s save, and his restore puts it back whole and can itself be taken back', async () => {
  const { id } = await host.makeBoard({ workspace: WS }, 'Mine')
  await host.boards.edit(id, '', [{ op: 'add', id: 'a', x: 0, y: 0, name: 'A' }, { op: 'add', id: 'b', x: 300, y: 0, name: 'B' }, { op: 'add', id: 'c', x: 600, y: 0, name: 'C' }, { op: 'connect', id: 'ab', from: 'a', to: 'b' }, { op: 'connect', id: 'bc', from: 'b', to: 'c' }])
  await host.boards.edit(id, 'chat', [{ op: 'remove', id: 'b' }], 'Tidy')
  const { versions } = host.boards.versions(id)
  expect(versions).toMatchObject([{ n: 1, by: 'chat', byTitle: 'Tidy', rev: 1 }])
  pushes = []
  const put = await host.boards.restore(id, 1)
  expect(put.board.rev).toBe(3)
  const b = (await host.boards.open(id)).board
  expect(b.boxes).toHaveLength(3)
  expect(b.arrows.map((a) => a.id).sort()).toEqual(['ab', 'bc'])
  expect(pushes).toMatchObject([{ rev: 3, by: '' }])
  // The board as it stood before the restore is kept too.
  expect(host.boards.versions(id).versions[0]).toMatchObject({ n: 2, by: '', byTitle: 'You', rev: 2 })
  await expect(host.boards.restore(id, 99)).rejects.toThrow('That version is no longer kept.')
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
  expect((await host.boards.open(id)).board.boxes).toEqual([{ id: 'a', x: 0, y: 0, w: 200, h: 72, name: 'Box', by: SOMEONE, at: 0 }])
  expect(strFromU8(zip['board.json'])).toContain('far')
})

it('New board from his window lands in the scope’s folder; only his window may call board requests', async () => {
  const { id } = await host.makeBoard({ workspace: WS }, 'Seating')
  expect(host.store.get(id)).toMatchObject({ row: { kind: 'board', by: { title: 'You' } } })
  expect(host.store.get(id)!.path).toMatch(/Resources\/_Workspace\/Seating\.tcboard$/)
  await expect(host.makeBoard({ master: 'child' }, 'x')).rejects.toThrow('No such master.')
  expect(BoardRequestSchemas.map((s) => s.shape.method.value)).toEqual(['resources.board.open', 'resources.board.edit', 'resources.board.undo', 'resources.board.versions', 'resources.board.restore', 'resources.board.make'])
})

it('bounds a board: a full one refuses edits, its log drops the oldest lines, an oversized file opens read-only', async () => {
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
  // A file that claims more than BOARD_FILE inflated, or is past it on disk, opens empty and refuses every edit,
  // and nothing is saved over it.
  for (const bad of [zipSync({ 'board.json': new Uint8Array(BOARD_FILE + 1) }), new Uint8Array(BOARD_FILE + 1)]) {
    writeFileSync(path, bad)
    rmGood(id)
    expect((await host.boards.open(id)).readOnly).toBeTruthy()
    expect((await host.boards.edit(id, '', [{ op: 'move', id: 'a', x: 1, y: 1 }])).refused[0]).toMatch(/^This board cannot be changed/)
    expect(Buffer.compare(readFileSync(path), Buffer.from(bad))).toBe(0)
  }
})

const rmGood = (id: string) => rmSync(join(rig.ctx.dataDir, 'resource-boards'), { recursive: true, force: true }) ?? id

/** 98 bytes whose zip64 record claims four billion entries. */
function zip64() {
  const b = new Uint8Array(98)
  const v = new DataView(b.buffer)
  v.setUint32(0, 0x06064b50, true); v.setBigUint64(4, 44n, true); v.setUint16(12, 45, true); v.setUint16(14, 45, true)
  v.setBigUint64(24, 4_000_000_000n, true); v.setBigUint64(32, 4_000_000_000n, true)
  v.setUint32(56, 0x07064b50, true); v.setUint32(72, 1, true)
  v.setUint32(76, 0x06054b50, true); v.setUint16(84, 0xffff, true); v.setUint16(86, 0xffff, true); v.setUint32(88, 0xffffffff, true); v.setUint32(92, 0xffffffff, true)
  return b
}
/** 64 MB of zeros that says it holds 100 bytes. */
function liar() {
  const z = zipSync({ 'board.json': new Uint8Array(64 * 1024 * 1024) }, { level: 9 })
  const v = new DataView(z.buffer)
  v.setUint32(22, 100, true)
  for (let i = z.length - 22; i >= 0; i--) if (v.getUint32(i, true) === 0x02014b50) { v.setUint32(i + 24, 100, true); break }
  return z
}

it('a file that lies about its zip answers at once, opens read-only and is never saved over', async () => {
  const { id } = await host.makeBoard({ workspace: WS }, 'Plan')
  const path = host.store.get(id)!.path
  for (const bad of [zip64(), liar()]) {
    writeFileSync(path, bad)
    rmGood(id)
    const t = performance.now()
    expect((await host.boards.open(id)).readOnly).toBeTruthy()
    expect((await host.boards.edit(id, '', [{ op: 'note', x: 0, y: 0, text: 'x' }])).readOnly).toBeTruthy()
    expect(performance.now() - t).toBeLessThan(1000)
    expect(Buffer.compare(readFileSync(path), Buffer.from(bad))).toBe(0)
  }
  // A board.json that does not parse is refused the same way.
  writeFileSync(path, zipSync({ 'board.json': strToU8('{') }))
  rmGood(id)
  expect((await host.boards.edit(id, '', [{ op: 'note', x: 0, y: 0, text: 'x' }])).refused).toEqual(["This board cannot be changed: This board’s file is damaged."])
  expect(strFromU8(unzipSync(readFileSync(path))['board.json'])).toBe('{')
})

// Off Linux too: on Linux the save is a rename through the held folder (saveFile), which cannot leave a torn file.
it.runIf(process.platform !== 'linux')('a torn save opens from the kept good copy, which is written back', async () => {
  const { id } = await host.makeBoard({ workspace: WS }, 'Plan')
  await host.boards.edit(id, '', [{ op: 'add', id: 'a', x: 0, y: 0, name: 'Kept' }])
  const write = vi.spyOn(boardSeams, 'write').mockImplementationOnce(async (fh, bytes) => {
    await fh.write(bytes, 0, bytes.length >> 1, 0)
    throw new Error('disk gone')
  })
  await expect(host.boards.edit(id, '', [{ op: 'rename', id: 'a', name: 'Lost' }])).rejects.toThrow('disk gone')
  write.mockRestore()
  const got = await host.boards.open(id)
  expect(got.readOnly).toBeUndefined()
  expect(got.board.boxes[0].name).toBe('Kept')
  // The good bytes went back onto the file.
  expect(JSON.parse(strFromU8(unzipSync(readFileSync(host.store.get(id)!.path))['board.json'])).boxes[0].name).toBe('Kept')
})

// On Linux the save cannot tear, but a file torn by other means still opens from the kept good copy.
it.runIf(process.platform === 'linux')('a torn file opens from the kept good copy, which is written back', async () => {
  const { id } = await host.makeBoard({ workspace: WS }, 'Plan')
  await host.boards.edit(id, '', [{ op: 'add', id: 'a', x: 0, y: 0, name: 'Kept' }])
  const path = host.store.get(id)!.path
  const whole = readFileSync(path)
  writeFileSync(path, whole.subarray(0, whole.length >> 1))
  const got = await host.boards.open(id)
  expect(got.readOnly).toBeUndefined()
  expect(got.board.boxes[0].name).toBe('Kept')
  expect(JSON.parse(strFromU8(unzipSync(readFileSync(path))['board.json'])).boxes[0].name).toBe('Kept')
})

// Off Linux (the Mac and Windows take the same path) the write goes through a descriptor checked to be the board.
it.runIf(process.platform !== 'linux')('a file swapped in at the board’s path before the write is never written', async () => {
  const { id } = await host.makeBoard({ workspace: WS }, 'Plan')
  const path = host.store.get(id)!.path
  const open = vi.spyOn(boardSeams, 'open').mockImplementationOnce(async (p, flags) => {
    renameSync(path, path + '.away')
    writeFileSync(path, 'another job’s file')
    return (await import('node:fs/promises')).open(p, flags)
  })
  try {
    await expect(host.boards.edit(id, '', [{ op: 'note', x: 0, y: 0, text: 'x' }])).rejects.toThrow('The board changed while saving. Try again.')
  } finally {
    open.mockRestore()
  }
  expect(readFileSync(path, 'utf8')).toBe('another job’s file')
})

it.runIf(process.platform === 'linux')('a Resources folder swapped before the write is never written through', async () => {
  const { id } = await host.makeBoard({ workspace: WS }, 'Plan')
  const r = host.store.get(id)!
  const folder = r.house.folder
  const open = vi.spyOn(boardSeams, 'open').mockImplementationOnce(async (p, flags) => {
    const fh = await (await import('node:fs/promises')).open(p, flags)
    renameSync(folder, folder + '.away')
    mkdirSync(folder)
    writeFileSync(r.path, 'another job’s file')
    return fh
  })
  try {
    await expect(host.boards.edit(id, '', [{ op: 'note', x: 0, y: 0, text: 'x' }])).rejects.toThrow()
  } finally {
    open.mockRestore()
  }
  expect(readFileSync(r.path, 'utf8')).toBe('another job’s file')
})

it('a thread named like him reads as a thread in the board’s words', async () => {
  threads[1] = thread('child', { masterId: 'master01', title: 'The owner' })
  const { id } = await edit(threads[0], { title: 'Plan', ops: [{ op: 'add', id: 'a', x: 0, y: 0, name: 'Start' }] })
  await edit(threads[1], { board: id, rev: 1, ops: [{ op: 'note', x: 0, y: 0, text: 'Mine' }] })
  const words = (await edit(threads[0], { board: id, rev: 1, ops: [{ op: 'move', id: 'a', x: 5, y: 5 }] })).board!
  expect(words).toContain('Thread "The owner": Mine')
  expect(words).not.toMatch(/^- The owner: Mine/m)
})

it('only his window may make a board call', async () => {
  const { id } = await host.makeBoard({ workspace: WS }, 'Plan')
  const req = { method: 'resources.board.open', params: { id } } as Parameters<typeof boardCall>[0]
  const key = (over: object) => ({ kind: 'remote', keyId: 'k', name: 'n', audience: 'client', caps: ['approve'], ...over }) as never
  const refused: [string, Parameters<typeof boardCall>[1]][] = [
    ['the local socket without the window secret', { principal: { kind: 'local' }, desktop: true, peer: false }],
    ['a thread’s socket', { principal: { kind: 'local', thread: 's1' }, desktop: true, peer: false }],
    ['his window’s mark on a host with no desktop', { principal: { kind: 'local', ownWindow: true }, desktop: false, peer: false }],
    ['a computer’s link', { principal: { kind: 'local', ownWindow: true }, desktop: true, peer: true }],
    ['another agent’s key', { principal: key({ audience: 'mcp' }), desktop: true, peer: false }],
    ['a key waiting for Allow', { principal: key({ caps: ['approve', 'pending'] }), desktop: true, peer: false }]
  ]
  for (const [, who] of refused) await expect(boardCall(req, who, host)).rejects.toThrow('Only your window can open or change Resources.')
  for (const method of ['resources.board.edit', 'resources.board.undo', 'resources.board.versions', 'resources.board.restore', 'resources.board.make'])
    await expect(boardCall({ method, params: { id, ops: [], n: 1, scope: { workspace: WS }, title: 'x' } } as never, refused[1][1], host)).rejects.toThrow('Only your window')
  expect(await boardCall(req, { principal: { kind: 'local', ownWindow: true }, desktop: true, peer: false }, host)).toMatchObject({ id })
  expect(await boardCall(req, { principal: key({}), desktop: false, peer: false }, host)).toMatchObject({ id })
})
