import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { ClientRequestSchema, type ClientRequest } from '@shared/contract'
import { readOrigin, wireOrigin, type FileAct } from '@shared/contract-work-files'
import type { OutboxItem } from '@shared/contract-work-outbox'
import type { WorkToolResult } from '@shared/work'
import type { ActKindDef, Caller, ToolCtx, WorkCtx } from '../modules'
import { earnedOf } from '../outbox/earned'
import { ActKinds, PRESS_AFTER_ALL } from '../outbox/kinds'
import { NOT_EDITABLE, Outbox } from '../outbox/outbox'
import { ensureOutboxTables, HeldStore } from '../outbox/store'
import { filesHandle } from './handle'
import { NEEDS_APPROVE, NEEDS_PRESS, PEER_WRONG_ACT, setThreadsMayWrite } from './policy'
import { forgetLibraries } from './places/libraries'
import { setRoots } from '../office/files/library'
import { makeRig, peer, WS, type Rig } from './testkit'
import { goneWords, setSystemBin } from './trash'
import { IN_PLACE_ONLY, writeSeams } from './write'
import { fileActKind, fileActWords, filesPreamble, filesTools, notSent, NO_PLACE_IN_CHAT, OLDER_IN_PLACE, OLDER_PROOF, pressOp, searchWalk } from './tools'
import { setSearchWake } from './search'
import { setVmState } from '../office/vm/office'

/**
 * The agents' side of Files (docs/agents/work-files.md "Agents"): the `files_*` tools by place and caller, the
 * held `file.act` on the real hold (its sentence, its bindings, a press, a press gone stale, a press that runs on
 * another host), the made-by mark and its lens, and what the kind never gets: an edit, a grant, an earned offer.
 */

/** Places named as a thread may: by name (a library's id holds a hash of where it lies). */
const TEAM_GENERAL = 'General'
const TEAM_EVENTS = 'Events'

let rig: Rig
let outbox: Outbox
let whispers: string[]
let results: { sessionId: string; kind: string; summary: string; undo?: { args: unknown } }[]

/** The rig's context with the hold, Results and the host link of a real host. `far` answers a peer call as that host would. */
function workCtx(o: { host?: string; far?: (verb: string, params: unknown) => Promise<unknown> } = {}): WorkCtx {
  const base = { ...rig.ctx, host: o.host ?? rig.ctx.host } as WorkCtx & Record<string, unknown>
  const ctx = Object.assign(base, {
    held: { create: (act: { kind: 'file.act'; sessionId: string | null; payload: unknown }) => outbox.wire(outbox.hold(act).row), onDecided: () => () => {} },
    results: { add: (r: (typeof results)[number]) => void results.push(r) },
    links: { completeFor: async () => {} },
    threads: { resume: async () => {}, start: async () => '', ownerSaid: () => false },
    peer(this: { scope?: unknown }, host: string) {
      if (!this?.scope) throw new Error('ctx.peer is called on a tool\'s own ctx')
      return { call: async (_module: string, verb: string, params: unknown) => (o.far ? o.far(verb, params) : Promise.reject(new Error(`${host} is out of reach`))) }
    }
  })
  return ctx
}

function toolCtx(ctx: WorkCtx, sessionId = 't1', over: Partial<ToolCtx['scope']> = {}): ToolCtx {
  const scope = { ...ctx.scopeOf(sessionId)!, ...over }
  return Object.assign(Object.create(null), ctx, { scope, sessionId, signal: new AbortController().signal }) as ToolCtx
}

async function call(name: string, args: Record<string, unknown>, ctx: ToolCtx): Promise<WorkToolResult & { text: string }> {
  const tool = filesTools.find((t) => t.name === name)!
  const got = await tool.run(tool.input.parse(args), ctx)
  return { ...got, text: got.content.map((c) => ('text' in c ? c.text : '')).join('\n') }
}

/** The answer of the far host: its own module's handle, as `servePeerWork` runs it for a peer. */
const farBox = (verb: string, params: unknown): Promise<unknown> =>
  filesHandle({ id: 'peer', method: `work.files.${verb}`, params } as unknown as ClientRequest, rig.ctx, peer, undefined).then((a) => (a.handled ? a.result : Promise.reject(new Error('not handled'))))

const press = (item: { ref: OutboxItem['ref'] }): Promise<OutboxItem> => outbox.send(item.ref)

beforeEach(() => {
  rig = makeRig()
  setThreadsMayWrite(true)
  ensureOutboxTables(rig.db)
  rig.db.exec('CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, title TEXT)')
  rig.db.prepare('INSERT INTO sessions (id, title) VALUES (?, ?)').run('t1', 'Venue thread')
  whispers = []
  results = []
  const ctx = workCtx()
  outbox = new Outbox({
    ctx,
    store: new HeldStore(rig.db),
    kinds: new ActKinds(() => [{ id: 'files', ensure() {}, acts: [fileActKind as ActKindDef] }]),
    scopeKeyOf: (id) => ctx.scopeOf(id)?.workspaceId ?? null,
    routineOf: () => null,
    rootOf: (id) => id,
    routineRunOf: () => null,
    whisper: (_id, text) => void whispers.push(text)
  })
})
afterEach(() => {
  setThreadsMayWrite(false)
  rig.close()
})

describe('the places and reads', () => {
  it('lists the places by id with who else can open each, and never a host path', async () => {
    const got = await call('files_places', {}, toolCtx(workCtx()))
    const places = (got.structuredContent as { places: { place: string; name: string; who: string }[] }).places
    expect(places.map((p) => p.place)).toEqual(['folder', expect.stringMatching(/^env_box~\w+\/Events$/), expect.stringMatching(/^env_box~\w+\/General$/), expect.stringMatching(/^env_box~/)])
    expect(places[1]).toMatchObject({ name: 'Esports Staff, Events', who: 'Everyone in Esports Staff can open it.' })
    expect(places[0]).toMatchObject({ name: 'Dummy Esports', who: 'Only the owner and his threads.' })
    expect(got.text).not.toContain(rig.base)
  })

  it('lists a folder and finds a file by name, in words inside the place', async () => {
    const ctx = toolCtx(workCtx())
    const listed = await call('files_list', { place: 'Dummy Esports', path: 'Events' }, ctx)
    expect((listed.structuredContent as { entries: { file: string }[] }).entries.map((e) => e.file)).toEqual(['Events/Spring LAN', 'Events/Poster.png'])
    const found = await call('files_search', { query: 'budget' }, ctx)
    expect((found.structuredContent as { found: { place: string; file: string }[] }).found).toEqual(
      expect.arrayContaining([expect.objectContaining({ place: 'folder', file: 'Budget.xlsx' }), expect.objectContaining({ place: expect.stringMatching(/General$/), file: 'Spring budget.xlsx' })])
    )
    expect(found.text).not.toContain(rig.base)
  })

  it("names the VM's places it could not search when the VM did not wake, rather than saying nothing matched (Sol R1-S17)", async () => {
    const TOP = 'C:\\Users\\tcuser\\Dummy U\\Esports Staff - Documents'
    rig.db.prepare(`INSERT INTO work_office_files (key, value) VALUES ('vm:status', ?)`).run(
      JSON.stringify({ at: 1_700_000_000_000, status: { onedrive: { installed: true, running: true, account: 'a@dummy.edu' }, mounts: [{ path: TOP, type: 'team', web: null }], office: { installed: true, version: null, apps: [], account: null, licensed: null } }, tops: { [TOP]: ['Events', 'General'] } })
    )
    rig.settings.set(WS, { windowsVm: true })
    setVmState(() => ({ state: 'asleep', cannot: null }))
    setSearchWake(async () => {
      throw new Error('no machine')
    })
    try {
      const ctx = toolCtx(workCtx())
      const none = await call('files_search', { query: 'nothing like it' }, ctx)
      expect(none.text).toBe('Nothing named like "nothing like it" so far. Not searched: Events, General in the Windows VM, which did not wake; search there again later.')
      const some = await call('files_search', { query: 'budget' }, ctx)
      expect((some.structuredContent as { found: unknown[]; notSearched?: string }).found.length).toBeGreaterThan(0)
      expect((some.structuredContent as { notSearched?: string }).notSearched).toContain('Not searched: Events, General')
    } finally {
      setVmState(null)
      setSearchWake(null)
    }
  })

  it('opens a file beside the thread, by place and path or by its name alone', async () => {
    const ctx = toolCtx(workCtx())
    const byPath = await call('files_open', { place: 'folder', path: 'Events/Spring LAN/Bracket.pdf' }, ctx)
    expect(byPath.isError).toBeFalsy()
    const byName = await call('files_open', { name: 'Poster.png' }, ctx)
    expect(byName.isError).toBeFalsy()
    expect(rig.canvas.list('t1').map((i) => [i.kind, i.title])).toEqual([
      ['pdf', 'Bracket.pdf'],
      ['media', 'Poster.png']
    ])
  })

  it('reaches no place from a Work Chat, and nothing of another workspace', async () => {
    const chat = await call('files_places', {}, toolCtx(workCtx(), 'chat'))
    expect(chat).toMatchObject({ isError: true, text: NO_PLACE_IN_CHAT })
    for (const name of ['files_list', 'files_move', 'files_make']) {
      const got = await call(name, name === 'files_move' ? { place: 'folder', paths: ['notes.txt'], name: 'x.txt' } : name === 'files_make' ? { place: 'folder', kind: 'text' } : { place: 'folder' }, toolCtx(workCtx(), 'chat'))
      expect(got).toMatchObject({ isError: true, text: NO_PLACE_IN_CHAT })
    }
    // A thread of another workspace names its own folder only: this workspace's file is no path of its place.
    const other = await call('files_move', { place: 'folder', paths: ['../Dummy Esports/notes.txt'], name: 'x.txt' }, toolCtx(workCtx(), 't2'))
    expect(other.isError).toBe(true)
    const outside = await call('files_list', { place: 'folder', path: 'way out' }, toolCtx(workCtx()))
    expect(outside.isError).toBe(true)
    expect(existsSync(join(rig.folder, 'notes.txt'))).toBe(true)
  })
})

describe('in his own place a change runs at once, with Undo', () => {
  it('makes a file marked as the thread\'s, listed under Made by threads until he opens it', async () => {
    const got = await call('files_make', { place: 'folder', kind: 'text', name: 'Run sheet' }, toolCtx(workCtx()))
    expect(got.text).toMatch(/^Made Run sheet\.md in Dummy Esports\.\nUndo: files_undo with \{"op": "tool:/)
    expect(existsSync(join(rig.folder, 'Run sheet.md'))).toBe(true)
    const list = (at: unknown) => filesHandle({ id: 'x', method: 'work.files.list', params: { workspaceId: WS, at } } as never, rig.ctx, { kind: 'local', caps: ['read', 'operate', 'approve', 'admin'] }, undefined).then((a) => (a as { result: { entries: { name: string; madeBy?: string; fresh?: boolean; key: string; ref: unknown }[] } }).result.entries)
    const row = (await list({ at: 'file', host: rig.ctx.host, path: rig.folder })).find((e) => e.name === 'Run sheet.md')!
    expect(row).toMatchObject({ madeBy: 'Venue thread', fresh: true })
    const made = await list({ at: 'place', id: 'made' })
    expect(made).toEqual([expect.objectContaining({ name: 'Run sheet.md', madeBy: 'Venue thread', fresh: true })])
    // His window lists the lens beside Trash; a thread is not given it.
    const places = (by: Caller) => filesHandle({ id: 'x', method: 'work.files.places', params: { workspaceId: WS } } as never, rig.ctx, by, undefined).then((a) => (a as { result: { places: { id: string; name: string }[] } }).result.places.map((p) => p.id))
    expect(await places({ kind: 'local', caps: ['read'] })).toEqual(expect.arrayContaining(['made', 'trash']))
    expect(await places({ kind: 'model', caps: [], sessionId: 't1' })).not.toContain('made')
    // He opens it: no longer new.
    await filesHandle({ id: 'x', method: 'work.files.seen', params: { workspaceId: WS, ref: row.ref, name: row.name } } as never, rig.ctx, { kind: 'local', caps: ['read', 'operate'] }, undefined)
    expect((await list({ at: 'place', id: 'made' }))[0]).toMatchObject({ fresh: false })
    expect(results).toEqual([expect.objectContaining({ sessionId: 't1', kind: 'file.make', summary: 'Made Run sheet.md in Dummy Esports', undo: expect.objectContaining({ verb: 'files_undo' }) })])
  })

  it('moves, renames, copies and trashes, and each Undo puts it back', async () => {
    const ctx = toolCtx(workCtx())
    const opOf = (r: WorkToolResult) => (r.structuredContent as { undo: { op: string } }).undo.op
    const moved = await call('files_move', { place: 'folder', paths: ['notes.txt'], to: { place: 'folder', path: 'Events' } }, ctx)
    expect(moved.text).toMatch(/^Moved Events\/notes\.txt in Dummy Esports, Events\./)
    expect(existsSync(join(rig.folder, 'Events', 'notes.txt'))).toBe(true)
    expect((await call('files_undo', { op: opOf(moved) }, ctx)).text).toBe('Moved back: notes.txt.')
    expect(existsSync(join(rig.folder, 'notes.txt'))).toBe(true)

    const renamed = await call('files_move', { place: 'folder', paths: ['notes.txt'], name: 'kickoff.txt' }, ctx)
    expect(existsSync(join(rig.folder, 'kickoff.txt'))).toBe(true)
    await call('files_undo', { op: opOf(renamed) }, ctx)
    expect(existsSync(join(rig.folder, 'notes.txt'))).toBe(true)

    const copied = await call('files_copy', { place: 'folder', paths: ['notes.txt'], to: { place: 'folder', path: '' } }, ctx)
    expect(existsSync(join(rig.folder, 'notes 2.txt'))).toBe(true)
    await call('files_undo', { op: opOf(copied) }, ctx)
    expect(existsSync(join(rig.folder, 'notes 2.txt'))).toBe(false)

    const trashed = await call('files_trash', { place: 'folder', paths: ['notes.txt'] }, ctx)
    expect(trashed.text).toMatch(/^Put in Trash notes\.txt in Dummy Esports\./)
    expect(existsSync(join(rig.folder, 'notes.txt'))).toBe(false)
    expect((await call('files_undo', { op: opOf(trashed) }, ctx)).text).toBe('Put back: notes.txt.')
    expect(readFileSync(join(rig.folder, 'notes.txt'), 'utf8')).toBe('kickoff at 5')
  })

  it('refuses the Undo as stale when the file is no longer the one the change left', async () => {
    const ctx = toolCtx(workCtx())
    const moved = await call('files_move', { place: 'folder', paths: ['notes.txt'], to: { place: 'folder', path: 'Events' } }, ctx)
    writeFileSync(join(rig.folder, 'Events', 'notes.txt'), 'kickoff moved to 6, and more words')
    const back = await call('files_undo', { op: (moved.structuredContent as { undo: { op: string } }).undo.op }, ctx)
    expect(back).toMatchObject({ isError: true, text: 'notes.txt changed since, so it was left as it is.' })
    expect(existsSync(join(rig.folder, 'Events', 'notes.txt'))).toBe(true)
    // Nobody else's change is undone by its id: only a tool's own.
    expect(await call('files_undo', { op: 'window-op-123' }, ctx)).toMatchObject({ isError: true })
  })

  it("leaves a folder the thread made once a file was put in it, and a folder of the same name put in a moved one's place", async () => {
    const ctx = toolCtx(workCtx())
    const opOf = (r: WorkToolResult) => (r.structuredContent as { undo: { op: string } }).undo.op
    const made = await call('files_make', { place: 'folder', kind: 'folder', name: 'Drafts' }, ctx)
    writeFileSync(join(rig.folder, 'Drafts', 'his notes.txt'), 'his, added since')
    expect(await call('files_undo', { op: opOf(made) }, ctx)).toMatchObject({ isError: true, text: 'Drafts changed since, so it was left as it is.' })
    expect(readFileSync(join(rig.folder, 'Drafts', 'his notes.txt'), 'utf8')).toBe('his, added since')

    const moved = await call('files_move', { place: 'folder', paths: ['Drafts'], to: { place: 'folder', path: 'Events' } }, ctx)
    rmSync(join(rig.folder, 'Events', 'Drafts'), { recursive: true })
    mkdirSync(join(rig.folder, 'Events', 'Drafts'))
    expect(await call('files_undo', { op: opOf(moved) }, ctx)).toMatchObject({ isError: true, text: 'Drafts changed since, so it was left as it is.' })
    expect(existsSync(join(rig.folder, 'Events', 'Drafts'))).toBe(true)
  })

  it("asks a fresh press of the owner for a change made before what it left was sealed", async () => {
    const ctx = toolCtx(workCtx())
    const moved = await call('files_move', { place: 'folder', paths: ['notes.txt'], to: { place: 'folder', path: 'Events' } }, ctx)
    const op = (moved.structuredContent as { undo: { op: string } }).undo.op
    rig.db.prepare(`UPDATE work_files_ops SET seal = NULL WHERE id = ?`).run(op)
    expect(await call('files_undo', { op }, ctx)).toMatchObject({ isError: true, text: 'What this change left in notes.txt cannot be checked, so the owner changes it back himself.' })
    expect(existsSync(join(rig.folder, 'Events', 'notes.txt'))).toBe(true)
  })

  it('stops an Undo where the place became one others can open since the change, leaving it as it is', async () => {
    const ctx = toolCtx(workCtx())
    const made = await call('files_make', { place: 'folder', path: 'Events', kind: 'text', name: 'Run sheet' }, ctx)
    const renamed = await call('files_move', { place: 'folder', paths: ['Events/Poster.png'], name: 'Poster v2.png' }, ctx)
    // He adds the Events folder as a team's library: what the thread made there is the team's to see now.
    setRoots(rig.db, [{ folder: join(rig.folder, 'Events') }])
    forgetLibraries(rig.db)
    for (const done of [made, renamed]) {
      const back = await call('files_undo', { op: (done.structuredContent as { undo: { op: string } }).undo.op }, ctx)
      expect(back).toMatchObject({ isError: true, text: 'Others can open it now, so the owner changes it back himself.' })
    }
    expect(readdirSync(join(rig.folder, 'Events')).sort()).toEqual(['Poster v2.png', 'Run sheet.md', 'Spring LAN'])
    expect(outbox.store.list({})).toEqual([])
  })

  it('stops the Undo of a delete where what comes back would lie where others can open it now, and leaves it in Trash', async () => {
    const ctx = toolCtx(workCtx())
    const trashed = await call('files_trash', { place: 'folder', paths: ['Events/Poster.png'] }, ctx)
    expect(existsSync(join(rig.folder, 'Events', 'Poster.png'))).toBe(false)
    // He adds the Events folder as a team's library: a file put back there is the team's to see.
    setRoots(rig.db, [{ folder: join(rig.folder, 'Events') }])
    forgetLibraries(rig.db)
    const back = await call('files_undo', { op: (trashed.structuredContent as { undo: { op: string } }).undo.op }, ctx)
    expect(back).toMatchObject({ isError: true, text: 'Others can open it now, so the owner changes it back himself.' })
    expect(existsSync(join(rig.folder, 'Events', 'Poster.png'))).toBe(false)
    expect(rig.db.prepare(`SELECT state FROM work_files_trash`).all()).toEqual([{ state: 'held' }])
  })

  it("stops an Undo, and a key's Put back, where Put back would land in the workspace's top that others can open now, its old folder a link out", async () => {
    const ctx = toolCtx(workCtx())
    const trashed = await call('files_trash', { place: 'folder', paths: ['Events/Poster.png'] }, ctx)
    // The old folder is now a link to a private folder outside the workspace, which Put back does not take: it lands
    // in the workspace's top, which he made a team's library.
    renameSync(join(rig.folder, 'Events'), join(rig.base, 'Events moved'))
    symlinkSync(rig.outside, join(rig.folder, 'Events'))
    setRoots(rig.db, [{ folder: rig.folder }])
    forgetLibraries(rig.db)
    const back = await call('files_undo', { op: (trashed.structuredContent as { undo: { op: string } }).undo.op }, ctx)
    expect(back).toMatchObject({ isError: true, text: 'Others can open it now, so the owner changes it back himself.' })
    const { id } = rig.db.prepare(`SELECT id FROM work_files_trash`).get() as { id: string }
    const key: Caller = { kind: 'remote', caps: ['read', 'operate'] }
    await expect(filesHandle({ id: '1', method: 'work.files.restore', params: { workspaceId: WS, ids: [id], op: 'op-restore-0001' } } as unknown as ClientRequest, rig.ctx, key)).rejects.toThrow(NEEDS_PRESS)
    expect(existsSync(join(rig.folder, 'Poster.png'))).toBe(false)
    expect(rig.db.prepare(`SELECT state FROM work_files_trash`).all()).toEqual([{ state: 'held' }])
  })

  it('sends each moved thing back to its own folder, two of one name from two folders among them', async () => {
    const ctx = toolCtx(workCtx())
    for (const dir of ['A', 'B', 'C']) mkdirSync(join(rig.folder, dir))
    writeFileSync(join(rig.folder, 'A', 'Plan.txt'), 'from A')
    writeFileSync(join(rig.folder, 'B', 'Plan.txt'), 'from B')
    // A's goes; B's is refused, its name taken in C by then.
    const moved = await call('files_move', { place: 'folder', paths: ['A/Plan.txt', 'B/Plan.txt'], to: { place: 'folder', path: 'C' } }, ctx)
    expect(readFileSync(join(rig.folder, 'C', 'Plan.txt'), 'utf8')).toBe('from A')
    expect(existsSync(join(rig.folder, 'B', 'Plan.txt'))).toBe(true)
    // B's own file leaves B; the Undo still sends A's back to A, never to B.
    rmSync(join(rig.folder, 'B', 'Plan.txt'))
    expect((await call('files_undo', { op: (moved.structuredContent as { undo: { op: string } }).undo.op }, ctx)).text).toBe('Moved back: Plan.txt.')
    expect(readFileSync(join(rig.folder, 'A', 'Plan.txt'), 'utf8')).toBe('from A')
    expect(existsSync(join(rig.folder, 'B', 'Plan.txt'))).toBe(false)
  })

  it("undoes only the calling thread's own change: another thread of the workspace is told it is not one it can undo", async () => {
    rig.scopes.set('t3', { workspaceId: WS })
    const moved = await call('files_move', { place: 'folder', paths: ['notes.txt'], to: { place: 'folder', path: 'Events' } }, toolCtx(workCtx()))
    const op = (moved.structuredContent as { undo: { op: string } }).undo.op
    const other = await call('files_undo', { op }, toolCtx(workCtx(), 't3'))
    expect(other).toMatchObject({ isError: true, text: 'That change is not one this thread can undo: it is unknown here, or older than a week.' })
    expect(existsSync(join(rig.folder, 'Events', 'notes.txt'))).toBe(true)
    expect((await call('files_undo', { op }, toolCtx(workCtx()))).text).toBe('Moved back: notes.txt.')
  })
})

describe('in a place others can open a change is held as a file.act', () => {
  it('holds a move into a channel with one sentence that carries every fact, bound to the file and the folder', async () => {
    const ctx = toolCtx(workCtx())
    const got = await call('files_move', { place: 'folder', paths: ['Budget.xlsx'], to: { place: TEAM_EVENTS, path: '' } }, ctx)
    // The thread's result names the item and nothing of the change: its transcript is read by any key that may read the thread.
    expect(got.text).toMatch(/^Held as item 1: a change to a file others can open\. /)
    expect(got.text).not.toMatch(/Budget/)
    expect(existsSync(join(rig.folder, 'Budget.xlsx'))).toBe(true)
    expect(existsSync(join(rig.team, 'Events', 'Budget.xlsx'))).toBe(false)
    const [item] = outbox.store.list({})
    expect(item).toMatchObject({ kind: 'file.act', state: 'held', workspaceId: WS, sessionId: 't1', verb: 'Move', summary: 'Move Budget.xlsx to Esports Staff, Events. Everyone in Esports Staff can open it.' })
    const p = item!.payload as FileAct
    expect(p).toMatchObject({ workspaceId: WS, host: rig.ctx.host, verb: 'move', things: [{ name: 'Budget.xlsx', version: expect.stringMatching(/^1200:\d+:$/) }], into: { place: expect.stringMatching(/Events$/), key: expect.any(String) }, audience: 'Everyone in Esports Staff can open it.' })
    expect(p.request.to).toEqual({ at: 'file', host: rig.ctx.host, path: join(rig.team, 'Events') })
    // No results row: nothing was done.
    expect(results).toEqual([])
  })

  it('holds every verb in a shared place whatever the thread says, and refuses a delete there', async () => {
    const ctx = toolCtx(workCtx())
    const held = [
      await call('files_make', { place: TEAM_GENERAL, kind: 'text', name: 'Agenda' }, ctx),
      await call('files_move', { place: TEAM_GENERAL, paths: ['Plan.docx'], name: 'Plan v2.docx' }, ctx),
      await call('files_move', { place: TEAM_GENERAL, paths: ['Plan.docx'], to: { place: TEAM_GENERAL, path: 'Budgets' } }, ctx),
      await call('files_copy', { place: TEAM_GENERAL, paths: ['Plan.docx'], to: { place: TEAM_GENERAL, path: 'Budgets' } }, ctx),
      await call('files_copy', { place: 'folder', paths: ['notes.txt'], to: { place: 'My OneDrive', path: '' } }, ctx)
    ]
    for (const got of held) expect(got.text).toMatch(/^Held as item \d+: a change to a file others can open\. /)
    expect(outbox.store.list({}).map((r) => r.summary)).toEqual([
      'Make Agenda.txt in Esports Staff, General. Everyone in Esports Staff can open it.',
      'Rename Plan.docx to Plan v2.docx in Esports Staff, General. Everyone in Esports Staff can open it.',
      'Move Plan.docx to Esports Staff, General, Budgets. Everyone in Esports Staff can open it.',
      'Copy Plan.docx to Esports Staff, General, Budgets. Everyone in Esports Staff can open it.',
      'Copy notes.txt to My OneDrive. Whoever you shared My OneDrive with can open it.'
    ])
    expect(existsSync(join(rig.team, 'General', 'Agenda.txt'))).toBe(false)
    expect(existsSync(join(rig.team, 'General', 'Plan.docx'))).toBe(true)
    // A delete there is held too: nothing goes until his press.
    const deleted = await call('files_trash', { place: TEAM_GENERAL, paths: ['Plan.docx'] }, ctx)
    expect(deleted.text).toMatch(/^Held as item \d+: a change to a file others can open\. /)
    expect(outbox.store.list({}).at(-1)!.summary).toBe('Delete Plan.docx from Esports Staff, General. Everyone in Esports Staff can open it.')
    expect(existsSync(join(rig.team, 'General', 'Plan.docx'))).toBe(true)
    const out = await call('files_move', { place: TEAM_GENERAL, paths: ['Plan.docx'], to: { place: 'folder', path: '' } }, ctx)
    expect(out).toMatchObject({ isError: true, text: 'Files of Esports Staff, General are copied out, never moved: copy it instead.' })
    // A copy out into his own folder changes nothing others see: it runs at once, with its Undo.
    const copied = await call('files_copy', { place: TEAM_GENERAL, paths: ['Plan.docx'], to: { place: 'folder', path: '' } }, ctx)
    expect(copied.text).toMatch(/^Copied Plan\.docx in .+\.\nUndo: files_undo/)
    expect(readFileSync(join(rig.folder, 'Plan.docx'), 'utf8')).toBe('word')
  })

  it('holds every change in a workspace kept in OneDrive, and in a library reached inside its folder, and runs it on his press', async () => {
    // His workspace's own folder lies in his OneDrive: whoever he shared it with sees what changes there.
    const synced = join(rig.mine, 'Esports Ops')
    mkdirSync(join(synced, 'Archive'), { recursive: true })
    writeFileSync(join(synced, 'Plan.docx'), 'word')
    rig.db.prepare('UPDATE workspaces SET path = ? WHERE id = ?').run(synced, WS)
    const ctx = toolCtx(workCtx())
    const held = [
      await call('files_make', { place: 'folder', kind: 'text', name: 'Agenda' }, ctx),
      await call('files_move', { place: 'folder', paths: ['Plan.docx'], to: { place: 'folder', path: 'Archive' } }, ctx),
      await call('files_copy', { place: 'folder', paths: ['Plan.docx'], to: { place: 'folder', path: 'Archive' } }, ctx),
      await call('files_move', { place: 'folder', paths: ['Plan.docx'], name: 'Plan v2.docx' }, ctx)
    ]
    for (const got of held) expect(got.text).toMatch(/^Held as item \d+: a change to a file others can open\. /)
    expect(readdirSync(synced).sort()).toEqual(['Archive', 'Plan.docx'])
    expect(existsSync(join(synced, 'Archive', 'Plan.docx'))).toBe(false)
    expect(existsSync(join(synced, 'Plan v2.docx'))).toBe(false)
    expect(results).toEqual([])
    // His press runs the move as his window's change: no question, no second hold.
    const move = outbox.store.list({})[1]!
    expect(await press({ ref: { at: 'host', id: move.id } })).toMatchObject({ state: 'sent', result: { summary: 'Moved: Plan.docx.' } })
    expect(existsSync(join(synced, 'Archive', 'Plan.docx'))).toBe(true)
    // His own window changes it at once, and a key changes it only with approve, as in a library.
    const verb = (by: Caller, name: string) => filesHandle({ id: 'x', method: 'work.files.make', params: { workspaceId: WS, op: `op-${name}`, at: { at: 'place', id: 'folder' }, kind: 'text', name } } as never, rig.ctx, by, undefined)
    rig.roots.splice(0, rig.roots.length, synced)
    await expect(verb({ kind: 'remote', caps: ['read', 'operate'] }, 'Phone note')).rejects.toThrow(NEEDS_APPROVE)
    await verb({ kind: 'remote', caps: ['read', 'operate', 'approve'] }, 'Approved note')
    await verb({ kind: 'local', caps: ['read', 'operate', 'approve', 'admin'] }, 'Window note')
    expect(readdirSync(synced).filter((n) => n.endsWith(' note.md')).sort()).toEqual(['Approved note.md', 'Window note.md'])

    // A library he added that lies inside a private workspace's folder is the library's, reached either way.
    rig.db.prepare('UPDATE workspaces SET path = ? WHERE id = ?').run(rig.folder, WS)
    mkdirSync(join(rig.folder, 'Team share'))
    setRoots(rig.db, [{ folder: join(rig.folder, 'Team share') }])
    forgetLibraries(rig.db)
    const inside = await call('files_make', { place: 'folder', path: 'Team share', kind: 'text', name: 'Inside' }, ctx)
    expect(inside.text).toMatch(/^Held as item \d+: /)
    expect(readdirSync(join(rig.folder, 'Team share'))).toEqual([])
    // The rest of his own folder still runs at once.
    expect((await call('files_make', { place: 'folder', kind: 'text', name: 'Mine' }, ctx)).text).toMatch(/^Made Mine\.md in Dummy Esports\./)
  })

  it('runs the held act on his press as his window\'s change, once', async () => {
    const ctx = toolCtx(workCtx())
    await call('files_move', { place: 'folder', paths: ['Budget.xlsx'], to: { place: TEAM_EVENTS, path: '' } }, ctx)
    const [row] = outbox.store.list({})
    const sent = await press({ ref: { at: 'host', id: row!.id } })
    expect(sent).toMatchObject({ state: 'sent', result: { summary: 'Moved: Budget.xlsx.' } })
    expect(existsSync(join(rig.team, 'Events', 'Budget.xlsx'))).toBe(true)
    expect(existsSync(join(rig.folder, 'Budget.xlsx'))).toBe(false)
    expect(whispers).toEqual(['The owner sent held item 1 (a change to a file others can open).'])
    // A second press runs nothing.
    expect(await press({ ref: { at: 'host', id: row!.id } })).toMatchObject({ state: 'sent' })
  })

  it("sends a thread's held delete to the computer's own bin on his press, once", async () => {
    const binned: string[] = []
    setSystemBin({
      async put(path) {
        binned.push(path)
        rmSync(path, { recursive: true })
        return null
      }
    })
    try {
      await call('files_trash', { place: TEAM_GENERAL, paths: ['Plan.docx'] }, toolCtx(workCtx()))
      const [row] = outbox.store.list({})
      expect(existsSync(join(rig.team, 'General', 'Plan.docx'))).toBe(true)
      expect(await press({ ref: { at: 'host', id: row!.id } })).toMatchObject({ state: 'sent', result: { summary: 'Deleted: Plan.docx.' } })
      expect(binned).toEqual([join(rig.team, 'General', 'Plan.docx')])
      expect(await press({ ref: { at: 'host', id: row!.id } })).toMatchObject({ state: 'sent' })
      expect(binned).toHaveLength(1)
    } finally {
      setSystemBin(null)
    }
  })

  it('marks a file a held make made, once he pressed', async () => {
    await call('files_make', { place: TEAM_GENERAL, kind: 'text', name: 'Agenda' }, toolCtx(workCtx()))
    const [row] = outbox.store.list({})
    expect(await press({ ref: { at: 'host', id: row!.id } })).toMatchObject({ state: 'sent' })
    expect(existsSync(join(rig.team, 'General', 'Agenda.txt'))).toBe(true)
    const made = await filesHandle({ id: 'x', method: 'work.files.list', params: { workspaceId: WS, at: { at: 'place', id: 'made' } } } as never, rig.ctx, { kind: 'local', caps: ['read'] }, undefined)
    expect((made as { result: { entries: unknown[] } }).result.entries).toEqual([expect.objectContaining({ name: 'Agenda.txt', madeBy: 'Venue thread' })])
  })

  it("makes Docket's own document in a library on his press, as the card named it", async () => {
    await call('files_make', { place: TEAM_GENERAL, kind: 'document', form: 'tcdoc', name: 'Run of show' }, toolCtx(workCtx()))
    const [row] = outbox.store.list({})
    expect((row!.payload as { request: { form?: string; name?: string } }).request).toMatchObject({ form: 'tcdoc', name: 'Run of show.tcdoc' })
    expect(await press({ ref: { at: 'host', id: row!.id } })).toMatchObject({ state: 'sent' })
    expect(existsSync(join(rig.team, 'General', 'Run of show.tcdoc'))).toBe(true)
    expect(existsSync(join(rig.team, 'General', 'Run of show.docx'))).toBe(false)
  })

  it('shows the change his press will make: the kind a New makes, one folder at a time, and never a copy under another name', async () => {
    const ctx = toolCtx(workCtx())
    await call('files_make', { place: TEAM_GENERAL, kind: 'sheet' }, ctx)
    expect(outbox.store.list({})[0]!.summary).toBe('Make a new sheet in Esports Staff, General. Everyone in Esports Staff can open it.')
    // Files of two folders would be said as lying in the first one's.
    mkdirSync(join(rig.team, 'General', 'Archive'))
    const two = await call('files_copy', { place: TEAM_GENERAL, paths: ['Plan.docx', 'Budgets/2026.xlsx'], to: { place: TEAM_GENERAL, path: 'Archive' } }, ctx)
    expect(two).toMatchObject({ isError: true, text: 'Those are in different folders: move or copy the files of one folder at a time.' })
    // A copy into a folder that holds the name would land as "Plan 2.docx": refused when held, stale when it comes to be so after.
    writeFileSync(join(rig.team, 'General', 'Archive', 'Plan.docx'), 'theirs')
    const taken = await call('files_copy', { place: TEAM_GENERAL, paths: ['Plan.docx'], to: { place: TEAM_GENERAL, path: 'Archive' } }, ctx)
    expect(taken).toMatchObject({ isError: true, text: expect.stringContaining('already holds something named Plan.docx') })
    rmSync(join(rig.team, 'General', 'Archive', 'Plan.docx'))
    await call('files_copy', { place: TEAM_GENERAL, paths: ['Plan.docx'], to: { place: TEAM_GENERAL, path: 'Archive' } }, ctx)
    const copy = outbox.store.list({}).at(-1)!
    writeFileSync(join(rig.team, 'General', 'Archive', 'Plan.docx'), 'theirs, after')
    expect(await press({ ref: { at: 'host', id: copy.id } })).toMatchObject({ state: 'stale', error: expect.stringContaining('already holds something named Plan.docx') })
    expect(readdirSync(join(rig.team, 'General', 'Archive'))).toEqual(['Plan.docx'])
  })

  it('makes exactly the name the card showed or nothing: a named New, and a Copy whose name is taken in another case', async () => {
    const ctx = toolCtx(workCtx())
    // A named New refused when held where the name is taken, and stale when it comes to be taken after.
    writeFileSync(join(rig.team, 'General', 'Agenda.txt'), 'theirs')
    expect(await call('files_make', { place: TEAM_GENERAL, kind: 'text', name: 'Agenda' }, ctx)).toMatchObject({ isError: true, text: expect.stringContaining('already holds something named Agenda.txt') })
    rmSync(join(rig.team, 'General', 'Agenda.txt'))
    await call('files_make', { place: TEAM_GENERAL, kind: 'text', name: 'Agenda' }, ctx)
    const make = outbox.store.list({}).at(-1)!
    // Taken in another case, which the exact-path check on this disk does not see: the write's own case-blind check does.
    writeFileSync(join(rig.team, 'General', 'agenda.txt'), 'theirs')
    expect(await press({ ref: { at: 'host', id: make.id } })).toMatchObject({ state: 'stale', error: expect.stringContaining('Something named Agenda.txt is there now') })
    expect(readdirSync(join(rig.team, 'General')).filter((n) => /agenda/i.test(n))).toEqual(['agenda.txt'])
    // A Copy into a folder that holds the name in another case: never "Plan 2.docx", nothing copied.
    mkdirSync(join(rig.team, 'General', 'Archive'))
    await call('files_copy', { place: TEAM_GENERAL, paths: ['Plan.docx'], to: { place: TEAM_GENERAL, path: 'Archive' } }, ctx)
    const copy = outbox.store.list({}).at(-1)!
    writeFileSync(join(rig.team, 'General', 'Archive', 'plan.docx'), 'theirs')
    // Stale, as the New's is: nothing was copied, and nothing may have gone.
    expect(await press({ ref: { at: 'host', id: copy.id } })).toMatchObject({ state: 'stale', error: expect.stringContaining('Something named Plan.docx is there now') })
    expect(readdirSync(join(rig.team, 'General', 'Archive'))).toEqual(['plan.docx'])
  })

  it('copies or moves only the things the card named, as the host that writes finds them at the write', async () => {
    mkdirSync(join(rig.team, 'General', 'Archive'))
    const plan = join(rig.team, 'General', 'Plan.docx')
    const stat = async (path: string) => (await filesHandle({ id: 'x', method: 'work.files.stat', params: { workspaceId: WS, refs: [{ at: 'file', host: rig.ctx.host, path }] } } as never, rig.ctx, peer, undefined)) as { result: { entries: { key: string; size?: number; changed?: number }[] } }
    const held = (await stat(plan)).result.entries[0]!
    const archive = (await stat(join(rig.team, 'General', 'Archive'))).result.entries[0]!
    const origin = (version: string, into = archive.key) => ({ from: 'act', id: 'h1', digest: 'd'.repeat(64), things: [{ key: held.key, version }], into })
    const window: Caller = { kind: 'local', caps: ['read', 'operate', 'approve', 'admin'] }
    const verb = (method: string, o: unknown) => filesHandle({ id: 'x', method, params: { workspaceId: WS, refs: [{ at: 'file', host: rig.ctx.host, path: plan }], to: { at: 'file', host: rig.ctx.host, path: join(rig.team, 'General', 'Archive') }, op: `op-${Math.random()}`, origin: o, asked: true } } as never, rig.ctx, window, undefined).then((a) => (a as { result: { entries: unknown[]; refused: { text: string }[] } }).result)
    const asHeld = `${held.size ?? 0}:${held.changed ?? 0}:`
    // The file was replaced after the press checked it: the write refuses it, nothing copied or moved.
    for (const method of ['work.files.copy', 'work.files.move']) {
      const got = await verb(method, origin('1:1:'))
      expect(got.entries).toEqual([])
      expect(got.refused[0]!.text).toBe('Plan.docx is not as it was when this was held, so nothing was done.')
    }
    // Another folder than the one it was held to go to: refused before anything is read.
    await expect(verb('work.files.copy', origin(asHeld, 'file:elsewhere'))).rejects.toThrow('Archive is not as it was when this was held')
    expect(readdirSync(join(rig.team, 'General', 'Archive'))).toEqual([])
    // As held, it is copied.
    expect((await verb('work.files.copy', origin(asHeld))).entries).toHaveLength(1)
    expect(readdirSync(join(rig.team, 'General', 'Archive'))).toEqual(['Plan.docx'])
  })

  it('answers a press whose answer was lost from its own receipt, though the old path is gone', async () => {
    const ctx = toolCtx(workCtx())
    await call('files_move', { place: TEAM_GENERAL, paths: ['Plan.docx'], name: 'Plan v2.docx' }, ctx)
    const row = outbox.store.list({})[0]!
    expect(await press({ ref: { at: 'host', id: row.id } })).toMatchObject({ state: 'sent', result: { summary: 'Renamed: Plan v2.docx.' } })
    // The rename landed and its answer went missing: pressed again, the act finds its receipt, not a stale old path.
    const again = await fileActKind.execute(fileActKind.payload.parse(row.payload), { ...workCtx(), item: { sessionId: 't1', workspaceId: WS, ref: { at: 'host', id: row.id } } } as never)
    expect(again).toMatchObject({ summary: 'Renamed: Plan v2.docx.' })
    expect(readdirSync(join(rig.team, 'General')).filter((n) => n.startsWith('Plan'))).toEqual(['Plan v2.docx'])
  })

  it("answers a held delete pressed again from its own receipt: the file is in its bin, never called stale or sent twice", async () => {
    const binned: string[] = []
    setSystemBin({
      async put(path) {
        binned.push(path)
        rmSync(path, { recursive: true })
        return null
      }
    })
    try {
      await call('files_trash', { place: TEAM_GENERAL, paths: ['Plan.docx'] }, toolCtx(workCtx()))
      const row = outbox.store.list({})[0]!
      expect(await press({ ref: { at: 'host', id: row.id } })).toMatchObject({ state: 'sent', result: { summary: 'Deleted: Plan.docx.' } })
      // The delete landed and the host stopped before the Outbox heard: pressed again, the act finds its receipt.
      const again = await fileActKind.execute(fileActKind.payload.parse(row.payload), { ...workCtx(), item: { sessionId: 't1', workspaceId: WS, ref: { at: 'host', id: row.id } } } as never)
      expect(again).toMatchObject({ summary: 'Deleted: Plan.docx.' })
      expect(binned).toHaveLength(1)
    } finally {
      setSystemBin(null)
    }
  })

  it('does nothing on a press gone stale: the file changed, the file moved, the folder gone, the thread moved', async () => {
    const ctx = toolCtx(workCtx())
    const holdMove = async (): Promise<string> => {
      await call('files_move', { place: 'folder', paths: ['Budget.xlsx'], to: { place: TEAM_GENERAL, path: 'Budgets' } }, ctx)
      return outbox.store.list({}).at(-1)!.id
    }
    // the file changed
    let id = await holdMove()
    writeFileSync(join(rig.folder, 'Budget.xlsx'), 'a different workbook')
    expect(await press({ ref: { at: 'host', id } })).toMatchObject({ state: 'stale', error: 'Budget.xlsx changed since this was held, so nothing was done. Ask the thread again if it is still wanted.' })
    // the file moved
    id = await holdMove()
    renameSync(join(rig.folder, 'Budget.xlsx'), join(rig.folder, 'Events', 'Budget.xlsx'))
    expect(await press({ ref: { at: 'host', id } })).toMatchObject({ state: 'stale', error: 'Budget.xlsx is no longer where it was, so nothing was done.' })
    renameSync(join(rig.folder, 'Events', 'Budget.xlsx'), join(rig.folder, 'Budget.xlsx'))
    // the folder it was to go in is gone
    id = await holdMove()
    rmSync(join(rig.team, 'General', 'Budgets'), { recursive: true })
    expect(await press({ ref: { at: 'host', id } })).toMatchObject({ state: 'stale', error: 'The folder Budgets is gone or moved, so nothing was done.' })
    mkdirSync(join(rig.team, 'General', 'Budgets'))
    // the thread was carried to another workspace (a history import, a move)
    id = await holdMove()
    rig.scopes.set('t1', { workspaceId: 'w2' })
    expect(await press({ ref: { at: 'host', id } })).toMatchObject({ state: 'stale', error: 'The thread that asked for this is no longer in that workspace, so nothing was done.' })
    expect(existsSync(join(rig.folder, 'Budget.xlsx'))).toBe(true)
    expect(existsSync(join(rig.team, 'General', 'Budgets', 'Budget.xlsx'))).toBe(false)
  })

  it('takes no edit, no grant and no earned offer, and Away presses nothing', async () => {
    const away = toolCtx(workCtx(), 't1', { away: true })
    await call('files_move', { place: TEAM_GENERAL, paths: ['Plan.docx'], name: 'Plan v2.docx' }, away)
    const [row] = outbox.store.list({})
    expect(row).toMatchObject({ state: 'held' })
    expect(existsSync(join(rig.team, 'General', 'Plan.docx'))).toBe(true)
    const ref = { at: 'host' as const, id: row!.id }
    await expect(outbox.edit(ref, { ...(row!.payload as object), request: { refs: [], name: 'Other.docx' } })).rejects.toThrow(NOT_EDITABLE)
    await expect(outbox.grant(ref, {})).rejects.toThrow('file.act is always held; no grant can be made for it')
    expect(earnedOf('file.act', row!.payload)).toBeNull()
    expect(fileActKind.matcher).toBeUndefined()
  })

  it('runs a held act on the file\'s own host with the origin that host needs, and that host refuses any other change under it', async () => {
    // The thread runs on a Mac whose workspace may use the box; the library is the box's.
    rig.settings.set(WS, { mayUseDesktop: [rig.ctx.host] })
    const mac = workCtx({ host: 'env_mac', far: farBox })
    const ctx = toolCtx(mac)
    const got = await call('files_move', { place: TEAM_GENERAL, host: rig.ctx.host, paths: ['Spring budget.xlsx'], to: { place: TEAM_GENERAL, path: 'Budgets' } }, ctx)
    expect(got.text).toMatch(/^Held as item 1: a change to a file others can open\. /)
    expect(outbox.store.list({})[0]!.summary).toMatch(/^Move Spring budget\.xlsx to Esports Staff, General, Budgets\./)
    const [row] = outbox.store.list({})
    const p = row!.payload as FileAct
    expect(p.host).toBe(rig.ctx.host)
    // The box refuses the same change under the act's id with another digest, and with no origin at all.
    await expect(farBox('move', { workspaceId: WS, refs: p.request.refs, to: p.request.to, op: 'act:forged-1', origin: { from: 'act', id: row!.id, digest: 'f'.repeat(64) } })).rejects.toThrow(PEER_WRONG_ACT)
    await expect(farBox('move', { workspaceId: WS, refs: p.request.refs, to: p.request.to, op: 'act:forged-2' })).rejects.toThrow('must say where it began')
    expect(existsSync(join(rig.team, 'General', 'Spring budget.xlsx'))).toBe(true)
    // His press on the Mac carries it out on the box.
    const macOutbox = new Outbox({ ctx: mac, store: outbox.store, kinds: new ActKinds(() => [{ id: 'files', ensure() {}, acts: [fileActKind as ActKindDef] }]), scopeKeyOf: () => WS, routineOf: () => null, rootOf: (id) => id, routineRunOf: () => null, whisper: () => {} })
    expect(await macOutbox.send({ at: 'host', id: row!.id })).toMatchObject({ state: 'sent' })
    expect(existsSync(join(rig.team, 'General', 'Budgets', 'Spring budget.xlsx'))).toBe(true)
    expect(existsSync(join(rig.team, 'General', 'Spring budget.xlsx'))).toBe(false)
  })
})

describe('a change with no card, written on another computer of his (docs/agents/work-files.md "Older builds")', () => {
  /** A rename held on his Mac of a file on the box, then run as the hold runs one with no card (`via: 'asked'`) or his press. */
  async function heldOnTheMac(far: (verb: string, params: Record<string, unknown>) => Promise<unknown>) {
    rig.settings.set(WS, { mayUseDesktop: [rig.ctx.host] })
    const mac = workCtx({ host: 'env_mac', far: (verb, params) => far(verb, params as Record<string, unknown>) })
    await call('files_move', { place: TEAM_GENERAL, host: rig.ctx.host, paths: ['Plan.docx'], name: 'Plan v2.docx' }, toolCtx(mac))
    const row = outbox.store.list({})[0]!
    const run = (via: string) => fileActKind.execute(fileActKind.payload.parse(row.payload), { ...mac, item: { sessionId: 't1', workspaceId: WS, ref: { at: 'host', id: row.id }, via } } as never)
    return { run }
  }
  const team = (...names: string[]) => readdirSync(join(rig.team, 'General')).filter((n) => names.includes(n))
  /** The box as a peer reaches it: the contract's own parse first, as `servePeerWork` makes it. */
  const parsedBox = (verb: string, params: Record<string, unknown>) => farBox(verb, (ClientRequestSchema.parse({ id: 'peer', method: `work.files.${verb}`, params }) as { params?: unknown }).params)

  it('an older writer refuses its shape and changes nothing, and it waits for his press, which that writer then runs', async () => {
    // A build from before the bound: its origin knows `window` and `act`, and would drop `inPlace` and copy and remove.
    const OLD = z.discriminatedUnion('from', [z.object({ from: z.literal('window') }), z.object({ from: z.literal('act'), id: z.string(), digest: z.string() })])
    const sent: unknown[] = []
    const older = async (verb: string, params: Record<string, unknown>) => {
      if (['stat', 'places', 'list'].includes(verb)) return farBox(verb, params)
      sent.push(params.origin)
      const origin = OLD.safeParse(params.origin)
      if (!origin.success) throw new Error(`the arguments do not fit work.files.${verb}: ${origin.error.issues[0]?.message ?? 'invalid'}`)
      return farBox(verb, { ...params, origin: origin.data })
    }
    const { run } = await heldOnTheMac(older)
    await expect(run('asked')).rejects.toThrow(`${PRESS_AFTER_ALL}${OLDER_IN_PLACE}`)
    expect(sent).toEqual([expect.objectContaining({ from: 'inPlace' })])
    expect(team('Plan.docx', 'Plan v2.docx')).toEqual(['Plan.docx'])
    // His own press carries no bound, and that writer runs it as it always did.
    expect(await run('outbox')).toMatchObject({ summary: 'Renamed: Plan v2.docx.' })
    expect(team('Plan.docx', 'Plan v2.docx')).toEqual(['Plan v2.docx'])
  })

  it('a writer that knows the bound reads the shape as one rename: where that would need a copy and a removal it changes nothing', async () => {
    const { run } = await heldOnTheMac(parsedBox)
    writeSeams.across = true
    try {
      await expect(run('asked')).rejects.toThrow(IN_PLACE_ONLY)
      expect(team('Plan.docx', 'Plan v2.docx')).toEqual(['Plan.docx'])
    } finally {
      writeSeams.across = false
    }
  })

  it("his Undo's way back goes to another computer as `record`; a writer from before the whole record (one that knows `proven`) refuses it, nothing changes, and the Undo keeps it (Sol R5-S1, R7-S2)", async () => {
    const act = { from: 'act' as const, id: 'h1', digest: 'd'.repeat(64), things: [{ key: 'k', version: '1:2:', id: '1:2' }], inPlace: true }
    expect(wireOrigin(act)).toMatchObject({ from: 'record' })
    expect(readOrigin(wireOrigin(act))).toEqual(act)
    expect(wireOrigin({ ...act, things: [{ key: 'k', version: '1:2:' }], intoId: '3:4' })).toMatchObject({ from: 'record' })
    // A writer of round 6: it knows `proven` (identities alone), and not `record` (each file's version and a change of
    // capitals checked where it renames).
    const ROUND6 = z.discriminatedUnion('from', [z.object({ from: z.literal('window') }), z.object({ from: z.literal('act'), id: z.string(), digest: z.string() }), z.object({ from: z.literal('proven'), id: z.string(), digest: z.string() }), z.object({ from: z.literal('inPlace'), id: z.string(), digest: z.string() })])
    const sent: unknown[] = []
    const older = async (verb: string, params: Record<string, unknown>) => {
      if (['stat', 'places', 'list'].includes(verb)) return farBox(verb, params)
      sent.push(params.origin)
      if (!ROUND6.safeParse(params.origin).success) throw new Error(`the arguments do not fit work.files.${verb}: invalid`)
      return farBox(verb, params)
    }
    rig.settings.set(WS, { mayUseDesktop: [rig.ctx.host] })
    const mac = workCtx({ host: 'env_mac', far: (verb, params) => older(verb, params as Record<string, unknown>) })
    await call('files_move', { place: TEAM_GENERAL, host: rig.ctx.host, paths: ['Plan.docx'], name: 'Plan v2.docx' }, toolCtx(mac))
    const row = outbox.store.list({})[0]!
    const payload = fileActKind.payload.parse(row.payload) as FileAct
    payload.things[0]!.id = '1:2'
    await expect(fileActKind.execute(payload, { ...mac, item: { sessionId: 't1', workspaceId: WS, ref: { at: 'host', id: row.id }, via: 'undo' } } as never)).rejects.toThrow(`Plan.docx could not be checked as the one that moved, so nothing was done. ${OLDER_PROOF}`)
    expect(sent).toEqual([expect.objectContaining({ from: 'record' })])
    expect(team('Plan.docx', 'Plan v2.docx')).toEqual(['Plan.docx'])
  })

  it("his Undo's `record` through the real peer parser and handler binds the checked writer: a save at the rename is refused there, nothing moved (Sol R8-S1)", async () => {
    rig.settings.set(WS, { mayUseDesktop: [rig.ctx.host] })
    const sent: unknown[] = []
    const mac = workCtx({
      host: 'env_mac',
      far: (verb, params) => {
        if (!['stat', 'places', 'list'].includes(verb)) sent.push((params as Record<string, unknown>).origin)
        return parsedBox(verb, params as Record<string, unknown>)
      }
    })
    await call('files_move', { place: TEAM_GENERAL, host: rig.ctx.host, paths: ['Plan.docx'], name: 'Plan v2.docx' }, toolCtx(mac))
    const row = outbox.store.list({})[0]!
    const payload = fileActKind.payload.parse(row.payload) as FileAct
    // His Undo's way back names the thing by its identity on its disk, as a receipt does.
    const file = join(rig.team, 'General', 'Plan.docx')
    const st = lstatSync(file, { bigint: true })
    payload.things[0]!.id = `${st.dev}:${st.ino}`
    // Past the receiver's own checks, as the renaming process starts: a co-worker saves the file in place
    // (the same id, a new version). Only the checked writer catches it; the by-name path would rename the save.
    writeSeams.beforeRename = (to) => {
      if (!to.endsWith('Plan v2.docx')) return
      writeSeams.beforeRename = undefined
      writeFileSync(file, 'saved by a co-worker')
      utimesSync(file, new Date(), new Date(Date.now() + 5000))
    }
    try {
      await expect(fileActKind.execute(payload, { ...mac, item: { sessionId: 't1', workspaceId: WS, ref: { at: 'host', id: row.id }, via: 'undo' } } as never)).rejects.toThrow(
        'Plan.docx is not as it was when this was held, so nothing was done.'
      )
    } finally {
      writeSeams.beforeRename = undefined
    }
    expect(sent).toEqual([expect.objectContaining({ from: 'record' })])
    expect(team('Plan.docx', 'Plan v2.docx')).toEqual(['Plan.docx'])
    expect(readFileSync(file, 'utf8')).toBe('saved by a co-worker')
  })

  it('the shape reads back as the act it stands for, and only a rename or a move of an act with no card takes it', () => {
    const act = { from: 'act' as const, id: 'h1', digest: 'd'.repeat(64), things: [{ key: 'k', version: '1:2:' }], into: 'f', inPlace: true }
    expect(wireOrigin(act)).toEqual({ from: 'inPlace', id: 'h1', digest: 'd'.repeat(64), things: [{ key: 'k', version: '1:2:' }], into: 'f' })
    expect(readOrigin(wireOrigin(act))).toEqual(act)
    const pressed = { ...act, inPlace: undefined }
    expect(wireOrigin(pressed)).toBe(pressed)
    expect(wireOrigin({ from: 'window' })).toEqual({ from: 'window' })
  })
})

describe('what a press says it did (docs/agents/work-files.md "The held act")', () => {
  /** His Mac presses an act whose files lie on the box (`rig.ctx.host`): `far` answers as the box, after `before` runs. */
  function onTheBox(before: (verb: string, params: Record<string, unknown>) => Promise<void> | void) {
    rig.settings.set(WS, { mayUseDesktop: [rig.ctx.host] })
    const asked: { verb: string; op?: string }[] = []
    const mac = workCtx({
      host: 'env_mac',
      far: async (verb, params) => {
        const p = params as Record<string, unknown>
        if (!['stat', 'places', 'list'].includes(verb)) asked.push({ verb, op: p.op as string })
        await before(verb, p)
        return farBox(verb, params)
      }
    })
    const macOutbox = new Outbox({ ctx: mac, store: outbox.store, kinds: new ActKinds(() => [{ id: 'files', ensure() {}, acts: [fileActKind as ActKindDef] }]), scopeKeyOf: () => WS, routineOf: () => null, rootOf: (id) => id, routineRunOf: () => null, whisper: () => {} })
    return { ctx: toolCtx(mac), asked, outbox: macOutbox }
  }

  it('says a refused change changed nothing, never "may have gone", and a later press runs it again under an id of its own', async () => {
    let refuse = true
    const box = onTheBox((verb) => {
      if (verb === 'rename' && refuse) throw new Error('Windows would not rename Budgets: OneDrive is still working on something in it. Try again once OneDrive has finished. Nothing changed.')
    })
    await call('files_move', { place: TEAM_GENERAL, host: rig.ctx.host, paths: ['Budgets'], name: 'Budget archive' }, box.ctx)
    const row = outbox.store.list({})[0]!
    const first = await box.outbox.send({ at: 'host', id: row.id })
    expect(first).toMatchObject({ state: 'failed', error: 'Windows would not rename Budgets: OneDrive is still working on something in it. Try again once OneDrive has finished. Nothing changed.' })
    expect(first.outcomeUnknown).toBeFalsy()
    // The journals keep the first press's failure under its id: the next press asks under its own, and is done.
    refuse = false
    expect(await box.outbox.send({ at: 'host', id: row.id })).toMatchObject({ state: 'sent', result: { summary: 'Renamed: Budget archive.' } })
    expect(box.asked.map((a) => a.op)).toEqual([(row.payload as FileAct).op, `${(row.payload as FileAct).op}#2`])
    expect(existsSync(join(rig.team, 'General', 'Budget archive'))).toBe(true)
  })

  it('says a change it can see was done is done though its answer was lost, and one it cannot tell may have gone', async () => {
    let lose = true
    const box = onTheBox(async (verb, params) => {
      if (verb !== 'rename' || !lose) return
      // The box renamed it, and the answer never came back.
      await farBox(verb, params)
      throw new Error('The box stopped answering.')
    })
    await call('files_move', { place: TEAM_GENERAL, host: rig.ctx.host, paths: ['Plan.docx'], name: 'Plan v2.docx' }, box.ctx)
    const row = outbox.store.list({})[0]!
    expect(await box.outbox.send({ at: 'host', id: row.id })).toMatchObject({ state: 'sent', result: { summary: 'Renamed: Plan v2.docx.' } })
    // Something else took the new name too: neither as it was nor done, so it may have gone.
    lose = false
    const odd = onTheBox((verb) => {
      if (verb === 'rename') {
        writeFileSync(join(rig.team, 'General', 'Notes v2.txt'), 'theirs')
        throw new Error('The box stopped answering.')
      }
    })
    writeFileSync(join(rig.team, 'General', 'Notes.txt'), 'mine')
    await call('files_move', { place: TEAM_GENERAL, host: rig.ctx.host, paths: ['Notes.txt'], name: 'Notes v2.txt' }, odd.ctx)
    const other = outbox.store.list({}).at(-1)!
    expect(await odd.outbox.send({ at: 'host', id: other.id })).toMatchObject({ state: 'failed', outcomeUnknown: true })
  })

  it("renames a folder whose size or time moved since it was held, but not one renamed, moved or turned into a file; a folder's move stays bound", async () => {
    const ctx = toolCtx(workCtx())
    const budgets = join(rig.team, 'General', 'Budgets')
    const later = (path: string) => utimesSync(path, new Date(Date.now() + 60_000), new Date(Date.now() + 60_000))
    await call('files_move', { place: TEAM_GENERAL, paths: ['Budgets'], name: 'Finance' }, ctx)
    const rename = outbox.store.list({}).at(-1)!
    expect((rename.payload as FileAct).things[0]).toMatchObject({ name: 'Budgets', folder: true })
    // A file deleted and one added inside it: its time moved, which a folder's rename does not hold.
    writeFileSync(join(budgets, 'New.xlsx'), 'new')
    later(budgets)
    expect(await press({ ref: { at: 'host', id: rename.id } })).toMatchObject({ state: 'sent', result: { summary: 'Renamed: Finance.' } })
    renameSync(join(rig.team, 'General', 'Finance'), budgets)
    // A folder's move is bound to it as it was.
    mkdirSync(join(rig.team, 'General', 'Archive'))
    await call('files_move', { place: TEAM_GENERAL, paths: ['Budgets'], to: { place: TEAM_GENERAL, path: 'Archive' } }, ctx)
    const move = outbox.store.list({}).at(-1)!
    writeFileSync(join(budgets, 'Another.xlsx'), 'more')
    later(budgets)
    expect(await press({ ref: { at: 'host', id: move.id } })).toMatchObject({ state: 'stale', error: 'Budgets changed since this was held, so nothing was done. Ask the thread again if it is still wanted.' })
    // A folder of that name put in its place, made a file: its kind changed.
    await call('files_move', { place: TEAM_GENERAL, paths: ['Budgets'], name: 'Finance' }, ctx)
    const again = outbox.store.list({}).at(-1)!
    rmSync(budgets, { recursive: true })
    writeFileSync(budgets, 'a file now')
    expect(await press({ ref: { at: 'host', id: again.id } })).toMatchObject({ state: 'stale' })
    expect(existsSync(join(rig.team, 'General', 'Finance'))).toBe(false)
  })

  it("says where a delete went that no bin of the computer holds, keeps no Trash row for it, and says a delete Windows did not make changed nothing", async () => {
    let gone = true
    setSystemBin({
      async put(path) {
        if (!gone) throw new Error(`Windows did not delete ${path.split('/').pop()}: it is still in its folder. Nothing changed.`)
        rmSync(path, { recursive: true })
        return { gone: 'team' }
      }
    })
    try {
      await call('files_trash', { place: TEAM_GENERAL, paths: ['Plan.docx'] }, toolCtx(workCtx()))
      const row = outbox.store.list({})[0]!
      expect(await press({ ref: { at: 'host', id: row.id } })).toMatchObject({ state: 'sent', result: { summary: "Deleted: Plan.docx. It is in the Teams site's recycle bin online." } })
      expect(rig.db.prepare('SELECT COUNT(*) AS n FROM work_files_trash').get()).toEqual({ n: 0 })
      gone = false
      writeFileSync(join(rig.team, 'General', 'Notes.txt'), 'notes')
      await call('files_trash', { place: TEAM_GENERAL, paths: ['Notes.txt'] }, toolCtx(workCtx()))
      const kept = outbox.store.list({}).at(-1)!
      const out = await press({ ref: { at: 'host', id: kept.id } })
      expect(out).toMatchObject({ state: 'failed', error: 'Notes.txt: Windows did not delete Notes.txt: it is still in its folder. Nothing changed.' })
      expect(out.outcomeUnknown).toBeFalsy()
      expect(existsSync(join(rig.team, 'General', 'Notes.txt'))).toBe(true)
    } finally {
      setSystemBin(null)
    }
  })

  it("gives a thread a file's time in the owner's zone with the zone said, not UTC", async () => {
    const zoned = Object.assign(workCtx(), { clock: { lifeos: () => 'America/Chicago', desktop: () => null, host: 'UTC' } }) as WorkCtx
    const at = Date.UTC(2026, 11, 2, 23, 9, 56)
    utimesSync(join(rig.team, 'General', 'Plan.docx'), at / 1000, at / 1000)
    const got = await call('files_list', { place: TEAM_GENERAL }, toolCtx(zoned))
    const plan = (got.structuredContent as { entries: { file: string; changed?: string }[] }).entries.find((e) => e.file === 'Plan.docx')!
    expect(plan.changed).toMatch(/^Dec 2(, 2026)?, 5:09 PM Central$/)
  })
})

describe("from one shared place into another (the owner's ruling of 2026-12-02)", () => {
  it('holds a move from a channel into My OneDrive with both ends and who can open each, and his press copies, checks, then sends the source to its bin', async () => {
    const binned: string[] = []
    setSystemBin({
      async put(path) {
        // The copy is there, whole, before the source is asked to go.
        expect(readFileSync(join(rig.mine, 'Plan.docx'), 'utf8')).toBe('word')
        binned.push(path)
        rmSync(path, { recursive: true })
        return null
      }
    })
    try {
      const got = await call('files_move', { place: TEAM_GENERAL, paths: ['Plan.docx'], to: { place: 'My OneDrive', path: '' } }, toolCtx(workCtx()))
      expect(got.text).toMatch(/^Held as item 1: /)
      const [row] = outbox.store.list({})
      expect(row!.summary).toBe('Move Plan.docx from Esports Staff, General to My OneDrive. Whoever you shared My OneDrive with can open it. Everyone in Esports Staff can open it where it is now.')
      expect(existsSync(join(rig.mine, 'Plan.docx'))).toBe(false)
      expect(await press({ ref: { at: 'host', id: row!.id } })).toMatchObject({ state: 'sent', result: { summary: 'Moved: Plan.docx.' } })
      expect(binned).toEqual([join(rig.team, 'General', 'Plan.docx')])
      expect(readFileSync(join(rig.mine, 'Plan.docx'), 'utf8')).toBe('word')
    } finally {
      setSystemBin(null)
    }
  })

  it('deletes nothing when the copy fails its check: the copy is removed, the source stays, and the row says nothing changed', async () => {
    const binned: string[] = []
    setSystemBin({ put: async (path) => (binned.push(path), null) })
    writeSeams.beforeCheck = (copy) => writeFileSync(copy, 'not the same bytes')
    try {
      await call('files_move', { place: TEAM_GENERAL, paths: ['Plan.docx'], to: { place: 'My OneDrive', path: '' } }, toolCtx(workCtx()))
      const [row] = outbox.store.list({})
      const out = await press({ ref: { at: 'host', id: row!.id } })
      expect(out).toMatchObject({ state: 'failed', error: 'Plan.docx: The copy of Plan.docx did not match it, so the copy was removed and Plan.docx stayed where it was. Nothing changed; press again.' })
      expect(out.outcomeUnknown).toBeFalsy()
      expect(binned).toEqual([])
      expect(readFileSync(join(rig.team, 'General', 'Plan.docx'), 'utf8')).toBe('word')
      expect(existsSync(join(rig.mine, 'Plan.docx'))).toBe(false)
    } finally {
      delete writeSeams.beforeCheck
      setSystemBin(null)
    }
  })

  it("runs on the files' own computer over the host link: a thread on the Mac, the files on another host", async () => {
    rig.settings.set(WS, { mayUseDesktop: [rig.ctx.host] })
    const mac = workCtx({ host: 'env_mac', far: farBox })
    const got = await call('files_copy', { place: TEAM_GENERAL, host: rig.ctx.host, paths: ['Plan.docx'], to: { place: 'My OneDrive', path: '' } }, toolCtx(mac))
    expect(got.text).toMatch(/^Held as item 1: /)
    const [row] = outbox.store.list({})
    expect(row!.summary).toBe('Copy Plan.docx from Esports Staff, General to My OneDrive. Whoever you shared My OneDrive with can open it. Everyone in Esports Staff can open it where it is now.')
    const macOutbox = new Outbox({ ctx: mac, store: outbox.store, kinds: new ActKinds(() => [{ id: 'files', ensure() {}, acts: [fileActKind as ActKindDef] }]), scopeKeyOf: () => WS, routineOf: () => null, rootOf: (id) => id, routineRunOf: () => null, whisper: () => {} })
    expect(await macOutbox.send({ at: 'host', id: row!.id })).toMatchObject({ state: 'sent', result: { summary: 'Copied: Plan.docx.' } })
    expect([readFileSync(join(rig.mine, 'Plan.docx'), 'utf8'), readFileSync(join(rig.team, 'General', 'Plan.docx'), 'utf8')]).toEqual(['word', 'word'])
  })

  it("still refuses a team's file moved into his own folder, and says a move out of a drive with no bin deletes it there for good", async () => {
    const out = await call('files_move', { place: TEAM_GENERAL, paths: ['Plan.docx'], to: { place: 'folder', path: '' } }, toolCtx(workCtx()))
    expect(out).toMatchObject({ isError: true, text: 'Files of Esports Staff, General are copied out, never moved: copy it instead.' })
    const base = { things: [{ key: 'k', name: 'Roster.xlsx', version: '1:1:' }], from: { place: 'r', name: 'R: Esports', trail: [] }, into: { place: 't', name: 'RecWell, Sport Programs', trail: [], key: 't' }, request: { refs: [] as never }, audience: 'Everyone in RecWell can open it.', fromAudience: 'Everyone with access to R: Esports can open it.', noBin: 'R:' }
    expect(fileActWords({ ...base, verb: 'move' }).summary).toBe('Move Roster.xlsx from R: Esports to RecWell, Sport Programs. Everyone in RecWell can open it. Everyone with access to R: Esports can open it where it is now. R: has no bin: once the copy is checked, Roster.xlsx is deleted from R: for good.')
    // A copy leaves the original: nothing is said of a delete.
    expect(fileActWords({ ...base, verb: 'copy' }).summary).toBe('Copy Roster.xlsx from R: Esports to RecWell, Sport Programs. Everyone in RecWell can open it. Everyone with access to R: Esports can open it where it is now.')
  })
})

describe('a search on a slow drive of another computer', () => {
  it('answers what it found within its bound, says how far it got, and takes a folder to search under', async () => {
    rig.settings.set(WS, { mayUseDesktop: [rig.ctx.host] })
    let looks = 0
    // Each folder's look on the far computer takes 60 ms, as a VPN share's take seconds.
    const slow = async (verb: string, params: unknown): Promise<unknown> => {
      if (verb === 'list') {
        looks++
        await new Promise((done) => setTimeout(done, 60))
      }
      return farBox(verb, params)
    }
    for (let i = 0; i < 12; i++) mkdirSync(join(rig.team, 'General', `Season ${i}`, 'Rosters'), { recursive: true })
    writeFileSync(join(rig.team, 'General', 'Season 0', 'Rosters', 'Roster final.xlsx'), 'x')
    searchWalk.ms = 150
    try {
      const ctx = toolCtx(workCtx({ host: 'env_mac', far: slow }))
      const t0 = Date.now()
      const got = await call('files_search', { query: 'roster final', place: TEAM_GENERAL, host: rig.ctx.host }, ctx)
      expect(Date.now() - t0).toBeLessThan(1000)
      const said = got.structuredContent as { found: unknown[]; stopped?: string }
      expect(said.stopped).toMatch(/^Searched \d+ folders? in 0 s and stopped\. Narrow it to a folder with `path`\.$/)
      expect(looks).toBeLessThan(6)
      // Narrowed to the folder: found, and nothing said of stopping.
      searchWalk.ms = 5_000
      const narrow = await call('files_search', { query: 'roster final', place: TEAM_GENERAL, path: 'Season 0', host: rig.ctx.host }, ctx)
      expect(narrow.structuredContent).toEqual({ found: [expect.objectContaining({ file: 'Season 0/Rosters/Roster final.xlsx' })] })
      expect(await call('files_search', { query: 'x', path: 'Season 0' }, ctx)).toMatchObject({ isError: true, text: 'A `path` is a folder of a place: name the place too.' })
    } finally {
      searchWalk.ms = 20_000
    }
  })

  it('never waits out one look slower than its bound', async () => {
    rig.settings.set(WS, { mayUseDesktop: [rig.ctx.host] })
    const slow = async (verb: string, params: unknown): Promise<unknown> => {
      if (verb === 'list') await new Promise((done) => setTimeout(done, 2_000))
      return farBox(verb, params)
    }
    searchWalk.ms = 150
    try {
      const t0 = Date.now()
      const got = await call('files_search', { query: 'roster', place: TEAM_GENERAL, host: rig.ctx.host }, toolCtx(workCtx({ host: 'env_mac', far: slow })))
      expect(Date.now() - t0).toBeLessThan(800)
      expect(got.text).toBe('Nothing named like "roster" so far. Searched 0 folders in 0 s and stopped. Narrow it to a folder with `path`.')
    } finally {
      searchWalk.ms = 20_000
    }
  })

  it('stops when the call is stopped, with what it found so far', async () => {
    rig.settings.set(WS, { mayUseDesktop: [rig.ctx.host] })
    const stop = new AbortController()
    const slow = async (verb: string, params: unknown): Promise<unknown> => {
      if (verb === 'list') setTimeout(() => stop.abort(), 10)
      if (verb === 'list') await new Promise((done) => setTimeout(done, 200))
      return farBox(verb, params)
    }
    const ctx = Object.assign(toolCtx(workCtx({ host: 'env_mac', far: slow })), { signal: stop.signal })
    const got = await call('files_search', { query: 'nothing like it', place: TEAM_GENERAL, host: rig.ctx.host }, ctx)
    expect(got.text).toBe('Nothing named like "nothing like it" so far. Stopped after 0 folders.')
  })
})

describe('the words', () => {
  it('says each verb in one sentence, a phone drawing only the summary included', () => {
    const base = { things: [{ key: 'k', name: 'Spring budget.xlsx', version: '1:1:' }], from: { place: 'p', name: 'Esports Staff, General', trail: [] }, audience: 'Everyone in Esports Staff can open it.' }
    expect(fileActWords({ ...base, verb: 'move', request: { refs: [] as never }, into: { place: 'e', name: 'Esports Staff, Events', trail: [], key: 'e' } })).toEqual({ summary: 'Move Spring budget.xlsx to Esports Staff, Events. Everyone in Esports Staff can open it.', verb: 'Move' })
    expect(fileActWords({ ...base, verb: 'copy', things: [...base.things, { key: 'a', name: 'A.docx', version: '' }, { key: 'b', name: 'B.docx', version: '' }], request: { refs: [] as never }, into: { place: 'e', name: 'Esports Staff, Events', trail: ['2026'], key: 'e' } }).summary).toBe('Copy Spring budget.xlsx, A.docx and 1 more to Esports Staff, Events, 2026. Everyone in Esports Staff can open it.')
  })

  it('says where a delete with no bin entry went, a press that changed nothing, and names each press its own id', () => {
    expect(goneWords([{ name: 'A.docx', to: 'team' }])).toBe("It is in the Teams site's recycle bin online.")
    expect(goneWords([{ name: 'A.docx', to: 'onedrive' }, { name: 'B.mp4', to: 'onedrive' }])).toBe("They are in OneDrive's recycle bin online.")
    expect(goneWords([{ name: 'A.docx', to: 'pc' }])).toBe("Windows deleted it, and it is not in this computer's Recycle Bin.")
    // Some went to the Recycle Bin too, or to two places: each group by its names.
    expect(goneWords([{ name: 'B.mp4', to: 'team' }], 2)).toBe("B.mp4: It is in the Teams site's recycle bin online.")
    expect(goneWords([{ name: 'A.docx', to: 'team' }, { name: 'B.mp4', to: 'pc' }])).toBe("A.docx: It is in the Teams site's recycle bin online. B.mp4: Windows deleted it, and it is not in this computer's Recycle Bin.")
    expect(notSent('Windows could not rename Budgets (error 87)')).toBe('Windows could not rename Budgets (error 87). Nothing changed; press again.')
    expect(notSent('Windows would not rename Budgets: something has it open. Close what uses it, then try again. Nothing changed.')).toBe('Windows would not rename Budgets: something has it open. Close what uses it, then try again. Nothing changed.')
    expect([pressOp('act:x', 1), pressOp('act:x', 2), pressOp('act:x')]).toEqual(['act:x', 'act:x#2', 'act:x'])
  })

  it('tells a workspace thread how files in shared places are changed, and a Work Chat nothing', () => {
    expect(filesPreamble({ workspaceId: WS })).toMatch(/files_\* tools.*a rename or a new folder runs at once when the owner asked.*a move to another folder of the same channel or network drive.*a delete.*a copy.*are held for his press/)
    expect(filesPreamble({ workspaceId: null })).toBeNull()
  })
})
