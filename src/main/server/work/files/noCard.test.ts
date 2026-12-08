import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { OutboxItem, WorkResult } from '@shared/contract-work-outbox'
import { NOT_UNDONE, type WorkToolResult } from '@shared/work'
import type { ActKindDef, ToolCtx, WorkCtx } from '../modules'
import { ActKinds, PRESS_AFTER_ALL } from '../outbox/kinds'
import { Outbox } from '../outbox/outbox'
import { BATCH_GAP_MS, BATCH_GREW, BATCH_UNSEEN, ensureResults, Results, UNDO_CUT } from '../outbox/results'
import { ensureOutboxTables, HeldStore } from '../outbox/store'
import { setThreadsMayWrite } from './policy'
import { makeRig, WS, type Rig } from './testkit'
import { setSystemBin } from './trash'
import { batchOf, fileActKind, filesTools, MOVED_TAKES, NO_CARD, UNDO_HIS } from './tools'
import { IN_PLACE_ONLY, withFileLocks, writeSeams } from './write'

/**
 * Only what leaves him needs his press (docs/agents/work-files.md "Agents"; the owner's decision of 2026-12-06): in
 * a thread he asked for the job, a rename, a move inside one library and a new folder in a place others can open run with no
 * card, each batch one Result with one Undo; a delete, a new file and a move out of the shared place keep the card.
 * Dummy files only: the "team" library is a folder of the test's.
 */

const GENERAL = 'General'
const EVENTS = 'Events'

let rig: Rig
let outbox: Outbox
let results: Results
let asked: Set<string>
let runs: Map<string, string>
let now: number
let binned: string[]

function workCtx(): WorkCtx {
  const base = { ...rig.ctx } as WorkCtx & Record<string, unknown>
  const ends = new Map<string, Promise<OutboxItem>>()
  return Object.assign(base, {
    held: {
      create(act: { kind: 'file.act'; sessionId: string | null; payload: unknown; inline?: boolean; pressed?: boolean; waits?: boolean }) {
        const held = outbox.hold({ kind: act.kind, sessionId: act.sessionId, payload: act.payload, ...(act.inline ? { answers: true } : {}), ...(act.pressed ? { pressed: true } : {}), ...(act.waits ? { waits: true } : {}) })
        const item = outbox.wire(held.row)
        if (held.released) ends.set(item.ref.id, held.released.then((row) => outbox.wire(row)))
        return item
      },
      ended: (id: string) => ends.get(id) ?? null,
      get: (id: string) => {
        const row = /^#?\d+$/.test(id) ? outbox.store.byNumber(Number(id.replace('#', ''))) : outbox.store.get(id)
        return row ? outbox.wire(row) : null
      },
      onDecided: (fn: (item: OutboxItem, asHeld: unknown) => void) => outbox.onDecided(fn as never)
    },
    results: { add: (r: Parameters<Results['add']>[0]) => void results.add(r) },
    push: () => {},
    links: { completeFor: async () => {} },
    threads: { resume: async () => {}, start: async () => '', ownerSaid: () => false, asked: (id: string) => asked.has(id) }
  })
}

function toolCtx(ctx: WorkCtx, sessionId = 't1'): ToolCtx {
  return Object.assign(Object.create(null), ctx, { scope: ctx.scopeOf(sessionId)!, sessionId, signal: new AbortController().signal }) as ToolCtx
}

async function call(name: string, args: Record<string, unknown>, ctx: ToolCtx): Promise<WorkToolResult & { text: string }> {
  const tool = filesTools.find((t) => t.name === name)!
  const got = await tool.run(tool.input.parse(args), ctx)
  return { ...got, text: got.content.map((c) => ('text' in c ? c.text : '')).join('\n') }
}

const waiting = (): OutboxItem[] => outbox.list({ show: 'waiting' }).items
const journal = (): WorkResult[] => results.list({ sessionId: 't1' })
const general = (...parts: string[]): string => join(rig.team, 'General', ...parts)
/** His Undo from a window that drew the row as it stands: it says how many acts it showed. */
const undoAsSeen = (id: string): Promise<WorkResult> => results.undo(id, new AbortController().signal, (results.get(id)!.ref as { batch: string[] }).batch.length)

let ctx: WorkCtx

beforeEach(async () => {
  rig = makeRig()
  setThreadsMayWrite(true)
  ensureOutboxTables(rig.db)
  ensureResults(rig.db)
  rig.db.exec('CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, title TEXT)')
  rig.db.prepare('INSERT INTO sessions (id, title) VALUES (?, ?)').run('t1', 'Tidy thread')
  asked = new Set(['t1'])
  runs = new Map()
  now = 1_800_000_000_000
  binned = []
  setSystemBin({
    async put(path) {
      binned.push(path)
      rmSync(path, { recursive: true })
      return null
    }
  })
  ctx = workCtx()
  outbox = new Outbox({
    ctx,
    store: new HeldStore(rig.db),
    kinds: new ActKinds(() => [{ id: 'files', ensure() {}, acts: [fileActKind as ActKindDef] }]),
    scopeKeyOf: (id) => ctx.scopeOf(id)?.workspaceId ?? null,
    routineOf: () => null,
    rootOf: (id) => id,
    routineRunOf: (id) => runs.get(id) ?? null,
    whisper: () => {},
    asked: (id) => asked.has(id)
  })
  results = new Results(rig.db, ctx, () => now)
  outbox.onDecided((item) => results.sent(item as OutboxItem))
  // The Undo finds the pillar's tool in the module list, as on a real host.
  const { WORK_MODULES } = await import('../modules')
  if (!WORK_MODULES.some((m) => m.id === 'files')) WORK_MODULES.push({ id: 'files', ensure() {}, tools: () => filesTools, acts: [fileActKind] } as never)
})
afterEach(() => {
  setSystemBin(null)
  setThreadsMayWrite(false)
  rig.close()
})

describe('a tidy in a place others can open, in a thread he asked', () => {
  it('moves 20 files into a new folder with no card, and journals them as one Result with one Undo', async () => {
    for (let i = 1; i <= 20; i++) writeFileSync(general(`Receipt ${i}.pdf`), `r${i}`)
    const t = toolCtx(ctx)
    const made = await call('files_make', { place: GENERAL, kind: 'folder', name: 'Receipts' }, t)
    expect(made.isError).toBeFalsy()
    expect(made.text).toContain(NO_CARD)
    // Ten one by one, then ten in one call: a thread does both.
    for (let i = 1; i <= 10; i++) {
      const got = await call('files_move', { place: GENERAL, paths: [`Receipt ${i}.pdf`], to: { place: GENERAL, path: 'Receipts' } }, t)
      expect(got.isError).toBeFalsy()
      expect(got.text).not.toMatch(/^Held/)
    }
    const rest = await call('files_move', { place: GENERAL, paths: Array.from({ length: 10 }, (_, i) => `Receipt ${i + 11}.pdf`), to: { place: GENERAL, path: 'Receipts' } }, t)
    expect(rest.isError).toBeFalsy()

    expect(readdirSync(general('Receipts')).filter((n) => n.startsWith('Receipt'))).toHaveLength(20)
    expect(existsSync(general('Receipt 1.pdf'))).toBe(false)
    // No card: nothing waits on him, and Done lists none of it.
    expect(waiting()).toEqual([])
    expect(outbox.list({ show: 'done' }).items).toEqual([])
    // Every act kept its row, decided by `asked`.
    const rows = outbox.store.list({ show: 'all' })
    expect(rows).toHaveLength(12)
    expect(rows.every((r) => r.state === 'sent' && r.decidedBy === 'asked' && r.via === 'asked')).toBe(true)
    // One Result, one Undo, for the whole batch.
    const list = journal()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ kind: 'file.act', summary: `Moved 20 things and made 1 folder in Esports Staff, General; each moved thing takes ${MOVED_TAKES}`, undo: { pillar: 'files', verb: 'files_undo', label: 'Undo all' } })
    expect((list[0]!.undo!.args as { acts: string[] }).acts).toHaveLength(12)
  })

  it('his Undo puts every file back and deletes nothing: the folder it made is left, and said', async () => {
    for (let i = 1; i <= 3; i++) writeFileSync(general(`Receipt ${i}.pdf`), `r${i}`)
    const t = toolCtx(ctx)
    await call('files_make', { place: GENERAL, kind: 'folder', name: 'Receipts' }, t)
    await call('files_move', { place: GENERAL, paths: ['Receipt 1.pdf', 'Receipt 2.pdf', 'Receipt 3.pdf'], to: { place: GENERAL, path: 'Receipts' } }, t)
    await call('files_move', { place: GENERAL, paths: ['Plan.docx'], name: 'Plan v2.docx' }, t)
    const [row] = journal()
    const undone = await undoAsSeen(row!.id)
    expect(undone.undoneAt).not.toBeNull()
    for (let i = 1; i <= 3; i++) expect(existsSync(general(`Receipt ${i}.pdf`))).toBe(true)
    expect(existsSync(general('Plan.docx'))).toBe(true)
    expect(existsSync(general('Plan v2.docx'))).toBe(false)
    // Nothing is deleted on an Undo: a folder goes with all it holds, and nobody named that.
    expect(binned).toEqual([])
    expect(existsSync(general('Receipts'))).toBe(true)
    expect(undone.summary).toContain('Receipts was left where it is')
    expect(waiting()).toEqual([])
    // The Undo's own acts make no Result of their own, and are decided by him.
    expect(journal()).toHaveLength(1)
    expect(outbox.store.list({ show: 'all' }).filter((r) => r.via === 'undo').every((r) => r.decidedBy === 'owner' && r.state === 'sent')).toBe(true)
  })

  it('his Undo of a folder rename never renames another folder put at that path since (a taken name is the test below)', async () => {
    mkdirSync(general('Drafts'))
    writeFileSync(general('Drafts', 'a.txt'), 'a')
    await call('files_move', { place: GENERAL, paths: ['Drafts'], name: 'Archive' }, toolCtx(ctx))
    // A teammate moves Archive away and puts a different folder at that path.
    renameSync(general('Archive'), general('Elsewhere'))
    mkdirSync(general('Archive'))
    writeFileSync(general('Archive', 'theirs.txt'), 'theirs')
    await expect(undoAsSeen(journal()[0]!.id)).rejects.toThrow('Archive is not as it was when this was held, so nothing was done.')
    expect(readdirSync(general('Archive'))).toEqual(['theirs.txt'])
    expect(existsSync(general('Drafts'))).toBe(false)
    expect(readdirSync(general('Elsewhere'))).toEqual(['a.txt'])
  })

  it('his Undo moves a thing back only into the folder it left: one made again under that name since is another', async () => {
    mkdirSync(general('Old'))
    writeFileSync(general('Old', 'A.txt'), 'A')
    await call('files_move', { place: GENERAL, paths: ['Old/A.txt'], to: { place: GENERAL, path: 'Budgets' } }, toolCtx(ctx))
    renameSync(general('Old'), general('Old gone'))
    mkdirSync(general('Old'))
    await expect(undoAsSeen(journal()[0]!.id)).rejects.toThrow('Old is not as it was when this was held, so nothing was done.')
    expect(existsSync(general('Budgets', 'A.txt'))).toBe(true)
    expect(readdirSync(general('Old'))).toEqual([])
  })

  it('his Undo that lands where its proof does not hold leaves it there and says so: it moves nothing back by path, and keeps Undo (Sol R3-S1)', async () => {
    mkdirSync(general('Old'))
    writeFileSync(general('Old', 'A.txt'), 'A')
    await call('files_move', { place: GENERAL, paths: ['Old/A.txt'], to: { place: GENERAL, path: 'Budgets' } }, toolCtx(ctx))
    // In the moment before A.txt's rename, sync moves Old aside and makes another folder at its name. Nothing is
    // renamed after: no return by path, which could take a teammate's file put at A.txt's name meanwhile.
    let renames = 0
    writeSeams.beforeRename = () => {
      renames++
      if (renames > 1) return
      renameSync(general('Old'), general('Old gone'))
      mkdirSync(general('Old'))
    }
    let kept: WorkResult
    try {
      kept = await undoAsSeen(journal()[0]!.id)
    } finally {
      writeSeams.beforeRename = undefined
    }
    expect(renames).toBe(1)
    expect(kept.summary.slice(kept.summary.indexOf(NOT_UNDONE))).toContain('A.txt is now in Old, which is not the folder it left, so it was not undone.')
    expect(kept.summary).not.toContain('Nothing changed')
    expect(kept.undoneAt).toBeNull()
    expect(kept.undo).toBeTruthy()
    expect(readFileSync(general('Old', 'A.txt'), 'utf8')).toBe('A')
    expect(readdirSync(general('Old gone'))).toEqual([])
    expect(existsSync(general('Budgets', 'A.txt'))).toBe(false)
  })

  it('a thing moved and then renamed by a teammate before it could be listed keeps its receipt: the Result says so, and his Undo names it as not undone (Sol R3-S4)', async () => {
    mkdirSync(general('Old'))
    writeFileSync(general('Old', 'A.txt'), 'A')
    writeFileSync(general('Old', 'B.txt'), 'B')
    // After A.txt's rename into Budgets and before B.txt's, a teammate renames A.txt there.
    writeSeams.beforeRename = (to) => void (to.endsWith(join('Budgets', 'B.txt')) && renameSync(general('Budgets', 'A.txt'), general('Budgets', 'A by them.txt')))
    try {
      const got = await call('files_move', { place: GENERAL, paths: ['Old/A.txt', 'Old/B.txt'], to: { place: GENERAL, path: 'Budgets' } }, toolCtx(ctx))
      expect(got.isError).toBeFalsy()
    } finally {
      writeSeams.beforeRename = undefined
    }
    const row = outbox.store.list({ show: 'all' }).find((r) => r.via === 'asked')!
    expect(row.state).toBe('sent')
    expect((row.result as { summary: string }).summary).toContain('A.txt could not be found where it went.')
    expect(((row.result as { ref: { left: { name: string }[] } }).ref.left).map((l) => l.name)).toEqual(['A.txt', 'B.txt'])
    const undone = await undoAsSeen(journal()[0]!.id)
    expect(undone.summary.slice(undone.summary.indexOf(NOT_UNDONE))).toContain('A.txt')
    expect(readFileSync(general('Old', 'B.txt'), 'utf8')).toBe('B')
    expect(readFileSync(general('Budgets', 'A by them.txt'), 'utf8')).toBe('A')
  })

  it("his Undo of a folder rename whose writer finds it renamed another folder is a refusal that keeps Undo, never Undone (Sol R4-S5)", async () => {
    mkdirSync(general('Drafts'))
    await call('files_move', { place: GENERAL, paths: ['Drafts'], name: 'Archive' }, toolCtx(ctx))
    // After the identity check and before the rename, sync puts another folder at Archive.
    writeSeams.beforeRename = (to) => {
      if (!to.endsWith('Drafts')) return
      writeSeams.beforeRename = undefined
      renameSync(general('Archive'), general('Elsewhere'))
      mkdirSync(general('Archive'))
      writeFileSync(general('Archive', 'theirs.txt'), 'theirs')
    }
    let kept: WorkResult
    try {
      kept = await undoAsSeen(journal()[0]!.id)
    } catch (err) {
      writeSeams.beforeRename = undefined
      throw err
    }
    expect(kept.undoneAt).toBeNull()
    expect(kept.undo).toBeTruthy()
    expect(kept.summary.slice(kept.summary.indexOf(NOT_UNDONE))).toContain('Drafts now in General is not the one the change moved, so it was not undone.')
    // Left where it landed, never renamed back by path.
    expect(readdirSync(general('Drafts'))).toEqual(['theirs.txt'])
    expect(existsSync(general('Elsewhere'))).toBe(true)
  })

  it('a rename whose new name a teammate took elsewhere before it was listed keeps its receipt, and the batch says so after another act joins (Sol R4-S7)', async () => {
    const t = toolCtx(ctx)
    writeFileSync(general('Notes.txt'), 'n')
    // Right after Notes.txt is renamed, sync moves it away (the read-back finds nothing).
    const seam = writeSeams.beforeRename
    let renamed = false
    writeSeams.beforeRename = (to) => void (to.endsWith('Notes 2.txt') && (renamed = true))
    const { lister } = await import('./handle').then((m) => ({ lister: m.filesState(ctx).lister }))
    const row = lister.row.bind(lister)
    lister.row = async (path: string) => (renamed && path.endsWith('Notes 2.txt') ? null : row(path))
    try {
      await call('files_move', { place: GENERAL, paths: ['Notes.txt'], name: 'Notes 2.txt' }, t)
    } finally {
      writeSeams.beforeRename = seam
      lister.row = row
    }
    const one = outbox.store.list({ show: 'all' }).find((r) => r.via === 'asked')!
    expect(((one.result as { ref: { left: { name: string; id?: string }[] } }).ref.left).map((l) => [l.name, !!l.id])).toEqual([['Notes 2.txt', true]])
    expect(journal()[0]!.summary).toContain('Notes 2.txt could not be found where it went')
    writeFileSync(general('X.txt'), 'x')
    await call('files_move', { place: GENERAL, paths: ['X.txt'], name: 'X2.txt' }, t)
    expect(journal()).toHaveLength(1)
    expect(journal()[0]!.summary).toContain('not found where it went: Notes 2.txt')
  })

  it('his Undo leaves a folder its receipt holds no identity for where it is, a replacement at that name untouched, and keeps Undo (Sol R4-S1)', async () => {
    mkdirSync(general('Drafts'))
    await call('files_move', { place: GENERAL, paths: ['Drafts'], name: 'Archive' }, toolCtx(ctx))
    // As a change from before identities were kept, or one through a VM helper that cannot say, left it.
    const row = outbox.store.list({ show: 'all' }).find((r) => r.via === 'asked')!
    const result = row.result as { summary: string; ref: { left: { id?: string; from?: string }[] } }
    for (const l of result.ref.left) {
      delete l.id
      delete l.from
    }
    rig.db.prepare('UPDATE work_held_acts SET result = ? WHERE id = ?').run(JSON.stringify(result), row.id)
    // A teammate moves Archive away and makes another folder at its name: its key and kind read the same.
    renameSync(general('Archive'), general('Elsewhere'))
    mkdirSync(general('Archive'))
    writeFileSync(general('Archive', 'theirs.txt'), 'theirs')
    const kept = await undoAsSeen(journal()[0]!.id)
    expect(kept.undoneAt).toBeNull()
    expect(kept.undo).toBeTruthy()
    expect(kept.summary.slice(kept.summary.indexOf(NOT_UNDONE))).toContain('Archive could not be checked as the one the change moved, so it was left as it is.')
    expect(readdirSync(general('Archive'))).toEqual(['theirs.txt'])
    expect(existsSync(general('Drafts'))).toBe(false)
  })

  it('a receipt whose identity is a VM creation time proves nothing: the thing is left where it is and Undo kept (Sol R5-S1)', async () => {
    mkdirSync(general('Drafts'))
    await call('files_move', { place: GENERAL, paths: ['Drafts'], name: 'Archive' }, toolCtx(ctx))
    const row = outbox.store.list({ show: 'all' }).find((r) => r.via === 'asked')!
    const result = row.result as { ref: { left: { id?: string }[] } }
    for (const l of result.ref.left) l.id = 'vm:132000000000000001'
    rig.db.prepare('UPDATE work_held_acts SET result = ? WHERE id = ?').run(JSON.stringify(result), row.id)
    const kept = await undoAsSeen(journal()[0]!.id)
    expect(kept.undoneAt).toBeNull()
    expect(kept.summary).toContain('Archive could not be checked as the one the change moved, so it was left as it is.')
    expect(existsSync(general('Archive')) && !existsSync(general('Drafts'))).toBe(true)
  })

  it('leaves a file that changed since as it is, and says so on the Result', async () => {
    writeFileSync(general('A.txt'), 'a')
    writeFileSync(general('B.txt'), 'b')
    const t = toolCtx(ctx)
    await call('files_move', { place: GENERAL, paths: ['A.txt', 'B.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
    writeFileSync(general('Budgets', 'B.txt'), 'someone else typed here since')
    const [row] = journal()
    const undone = await undoAsSeen(row!.id)
    expect(existsSync(general('A.txt'))).toBe(true)
    expect(existsSync(general('Budgets', 'B.txt'))).toBe(true)
    expect(undone.summary).toContain('Not undone: B.txt changed since')
  })

  it('his Undo takes back the batch he saw: one that grew since his window drew it is refused', async () => {
    for (const n of ['A', 'B']) writeFileSync(general(`${n}.txt`), n)
    const t = toolCtx(ctx)
    await call('files_move', { place: GENERAL, paths: ['A.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
    const seen = journal()[0]!
    await call('files_move', { place: GENERAL, paths: ['B.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
    await expect(results.undo(seen.id, new AbortController().signal, 1)).rejects.toThrow(BATCH_GREW)
    // A press that does not say what it showed takes back no batch.
    await expect(results.undo(seen.id, new AbortController().signal)).rejects.toThrow(BATCH_UNSEEN)
    expect(existsSync(general('Budgets', 'A.txt'))).toBe(true)
    expect((await results.undo(seen.id, new AbortController().signal, 2)).undoneAt).not.toBeNull()
    expect(existsSync(general('A.txt')) && existsSync(general('B.txt'))).toBe(true)
  })

  it('only he undoes a batch: a thread that calls the way back itself is refused, and nothing moves', async () => {
    const t = toolCtx(ctx)
    const moved = await call('files_move', { place: GENERAL, paths: ['Plan.docx'], to: { place: GENERAL, path: 'Budgets' } }, t)
    const item = String((moved.structuredContent as { ran: number }).ran)
    expect(moved.text).not.toContain('files_undo')
    const back = await call('files_undo', { acts: [item] }, t)
    expect(back).toMatchObject({ isError: true, text: UNDO_HIS })
    expect(existsSync(general('Budgets', 'Plan.docx'))).toBe(true)
  })

  it('a batch that only made folders has no Undo: there is nothing it could take back without deleting', async () => {
    await call('files_make', { place: GENERAL, kind: 'folder', name: 'Receipts' }, toolCtx(ctx))
    expect(journal()[0]).toMatchObject({ summary: 'Made: Receipts', undo: null })
  })

  it('starts a new Result after ten quiet minutes, and after an Undo', async () => {
    for (const n of ['A', 'B', 'C']) writeFileSync(general(`${n}.txt`), n)
    const t = toolCtx(ctx)
    await call('files_move', { place: GENERAL, paths: ['A.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
    now += BATCH_GAP_MS + 1
    await call('files_move', { place: GENERAL, paths: ['B.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
    expect(journal()).toHaveLength(2)
    await undoAsSeen(journal()[0]!.id)
    await call('files_move', { place: GENERAL, paths: ['C.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
    expect(journal()).toHaveLength(3)
    expect(journal()[0]).toMatchObject({ summary: `Moved: C.txt; it takes ${MOVED_TAKES}`, undo: { label: 'Move it back' } })
  })
})

describe('a disk that can move a thing only as a copy and a removal', () => {
  beforeEach(() => {
    for (const name of ['A.txt', 'B.txt']) writeFileSync(general(name), name)
  })
  afterEach(() => void (writeSeams.across = false))

  it('changes nothing with no card: the move then waits for his press, and his press makes it', async () => {
    writeSeams.across = true
    const got = await call('files_move', { place: GENERAL, paths: ['Plan.docx'], to: { place: GENERAL, path: 'Budgets' } }, toolCtx(ctx))
    expect(got.text).toMatch(/^Held as item/)
    expect(existsSync(general('Plan.docx'))).toBe(true)
    expect(existsSync(general('Budgets', 'Plan.docx'))).toBe(false)
    const [item] = waiting()
    expect(item).toMatchObject({ kind: 'file.act', state: 'failed', error: expect.stringContaining(IN_PLACE_ONLY) })
    expect(item!.error!.startsWith(PRESS_AFTER_ALL)).toBe(true)
    expect(item!.outcomeUnknown).toBeFalsy()
    expect(journal()).toEqual([])
    // His own press carries no such bound: the copy and the removal are his to allow.
    const sent = await outbox.send(item!.ref)
    expect(sent.error ?? null).toBeNull()
    expect(sent).toMatchObject({ state: 'sent', decidedBy: 'owner' })
    expect(existsSync(general('Budgets', 'Plan.docx'))).toBe(true)
    expect(existsSync(general('Plan.docx'))).toBe(false)
  })

  it('and a rename the same way', async () => {
    writeSeams.across = true
    const got = await call('files_move', { place: GENERAL, paths: ['Plan.docx'], name: 'Plan v2.docx' }, toolCtx(ctx))
    expect(got.text).toMatch(/^Held as item/)
    expect(existsSync(general('Plan.docx'))).toBe(true)
    expect(existsSync(general('Plan v2.docx'))).toBe(false)
  })

  it('some go and some cannot: what went is said, the rest waits as an item of its own, and his press moves it', async () => {
    writeSeams.across = (src) => src.endsWith('B.txt')
    const got = await call('files_move', { place: GENERAL, paths: ['A.txt', 'B.txt'], to: { place: GENERAL, path: 'Budgets' } }, toolCtx(ctx))
    expect(got.text).toContain('Moved: A.txt.')
    expect(got.text).toMatch(/Held as item \d+/)
    expect(got.structuredContent).toMatchObject({ heldNames: ['B.txt'] })
    expect(existsSync(general('Budgets', 'A.txt')) && existsSync(general('B.txt'))).toBe(true)
    expect(existsSync(general('Budgets', 'B.txt'))).toBe(false)
    // One item waits, and it names B.txt alone; the Result says what was not done.
    const [item] = waiting()
    expect(waiting()).toHaveLength(1)
    expect(item).toMatchObject({ kind: 'file.act', state: 'held' })
    expect((item!.payload as { things: { name: string }[] }).things.map((t) => t.name)).toEqual(['B.txt'])
    expect(journal()[0]!.summary).toContain('Moved: A.txt')
    expect(await outbox.send(item!.ref)).toMatchObject({ state: 'sent', decidedBy: 'owner' })
    expect(existsSync(general('Budgets', 'B.txt'))).toBe(true)
    expect(existsSync(general('B.txt'))).toBe(false)
  })

  it('the rest waits for his own press even where the job approves everything automatically', async () => {
    outbox.store.setAuto(WS, true, 'owner')
    writeSeams.across = (src) => src.endsWith('B.txt')
    const got = await call('files_move', { place: GENERAL, paths: ['A.txt', 'B.txt'], to: { place: GENERAL, path: 'Budgets' } }, toolCtx(ctx))
    expect(got.structuredContent).toMatchObject({ heldNames: ['B.txt'] })
    await new Promise((r) => setTimeout(r, 30))
    expect(waiting()).toHaveLength(1)
    expect(waiting()[0]).toMatchObject({ state: 'held', decidedBy: null })
    expect(existsSync(general('B.txt')) && !existsSync(general('Budgets', 'B.txt'))).toBe(true)
  })

  it('the rest is marked for his own press: a switch turned on later passes it by, and its question does not count it', async () => {
    writeSeams.across = (src) => src.endsWith('B.txt')
    await call('files_move', { place: GENERAL, paths: ['A.txt', 'B.txt'], to: { place: GENERAL, path: 'Budgets' } }, toolCtx(ctx))
    const [rest] = waiting()
    expect(rest).toMatchObject({ state: 'held', pressOnly: true })
    expect(outbox.autoWaiting(WS)).toEqual([])
    expect(outbox.setAuto(WS, true, 'owner', [])).toEqual({ on: true, released: 0 })
    await new Promise((r) => setTimeout(r, 30))
    expect(outbox.store.byRef(rest!.ref)).toMatchObject({ state: 'held', decidedBy: null, pressOnly: true })
    expect(existsSync(general('B.txt')) && !existsSync(general('Budgets', 'B.txt'))).toBe(true)
  })

  it('a change the disk refused in place is marked the same, and his press still makes it', async () => {
    writeSeams.across = true
    await call('files_move', { place: GENERAL, paths: ['Plan.docx'], to: { place: GENERAL, path: 'Budgets' } }, toolCtx(ctx))
    const [item] = waiting()
    expect(item).toMatchObject({ state: 'failed', pressOnly: true })
    expect(outbox.autoReleases(item!)).toBe(false)
    writeSeams.across = false
    expect(await outbox.send(item!.ref)).toMatchObject({ state: 'sent', decidedBy: 'owner' })
  })

  it('a rest that cannot be held either is said, on the answer and on an Undo’s row', async () => {
    const t = toolCtx(ctx)
    // Something takes B.txt's name in the folder while the first run is under way.
    writeSeams.across = (src) => src.endsWith('B.txt') && (writeFileSync(general('Budgets', 'B.txt'), 'theirs'), true)
    const got = await call('files_move', { place: GENERAL, paths: ['A.txt', 'B.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
    expect(got.text).toContain('Moved: A.txt.')
    expect(got.text).toContain('already holds something named B.txt')
    expect(got.structuredContent).toMatchObject({ notHeld: { names: ['B.txt'] } })
    expect(waiting()).toEqual([])
    expect(readFileSync(general('B.txt'), 'utf8')).toBe('B.txt')
  })

  it('an Undo that meets the same, with the old name taken since: the row reads partly undone and names the thing', async () => {
    const t = toolCtx(ctx)
    await call('files_move', { place: GENERAL, paths: ['A.txt', 'B.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
    // B.txt cannot go back as one rename, and something takes its old name while the way back is under way.
    writeSeams.across = (src) => src.endsWith('B.txt') && (writeFileSync(general('B.txt'), 'theirs'), true)
    const undone = await undoAsSeen(journal()[0]!.id)
    expect(undone.undoneAt).toBeTruthy()
    expect(undone.summary).toContain(NOT_UNDONE)
    expect(undone.summary.slice(undone.summary.indexOf(NOT_UNDONE))).toContain('B.txt')
    expect(existsSync(general('A.txt'))).toBe(true)
    expect(readFileSync(general('Budgets', 'B.txt'), 'utf8')).toBe('B.txt')
    expect(readFileSync(general('B.txt'), 'utf8')).toBe('theirs')
    expect(waiting()).toEqual([])
  })

  it('an Undo whose way back the disk refuses in part (a name taken since) reads partly undone, names it, and keeps Undo for it', async () => {
    await call('files_move', { place: GENERAL, paths: ['A.txt', 'B.txt'], to: { place: GENERAL, path: 'Budgets' } }, toolCtx(ctx))
    const id = journal()[0]!.id
    // A co-author takes B.txt's old name after the Undo's checks and before its rename.
    writeSeams.beforeRename = (to) => void (to.endsWith('B.txt') && writeFileSync(general('B.txt'), 'theirs'))
    const partly = await undoAsSeen(id)
    writeSeams.beforeRename = undefined
    expect(existsSync(general('A.txt')) && readFileSync(general('Budgets', 'B.txt'), 'utf8') === 'B.txt').toBe(true)
    expect(partly.undoneAt).toBeNull()
    expect(partly.undo).toBeTruthy()
    expect(partly.summary.slice(partly.summary.indexOf(NOT_UNDONE))).toContain('B.txt: A file named "B.txt" is already there.')
    expect(partly.summary.slice(partly.summary.indexOf(NOT_UNDONE))).not.toContain('A.txt')
    // Its Undo stands, so no later change joins its batch.
    await call('files_move', { place: GENERAL, paths: ['Plan.docx'], name: 'Plan 2.docx' }, toolCtx(ctx))
    expect(journal()).toHaveLength(2)
    // Pressed again once the name is free, it puts back B.txt alone and reads undone.
    rmSync(general('B.txt'))
    const done = await undoAsSeen(id)
    expect(done.undoneAt).toBeTruthy()
    expect(done.summary).not.toContain(NOT_UNDONE)
    expect(existsSync(general('A.txt')) && readFileSync(general('B.txt'), 'utf8') === 'B.txt' && !existsSync(general('Budgets', 'B.txt'))).toBe(true)
  })

  it('pressed again after a partial Undo, it runs only what did not go back: two renames of one folder in the batch are not said undone twice (Sol R2-S5)', async () => {
    const t = toolCtx(ctx)
    mkdirSync(general('Drafts'))
    await call('files_move', { place: GENERAL, paths: ['Drafts'], name: 'Review' }, t)
    await call('files_move', { place: GENERAL, paths: ['Review'], name: 'Archive' }, t)
    await call('files_move', { place: GENERAL, paths: ['A.txt', 'B.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
    const id = journal()[0]!.id
    expect(journal()).toHaveLength(1)
    writeSeams.beforeRename = (to) => void (to.endsWith('B.txt') && writeFileSync(general('B.txt'), 'theirs'))
    const partly = await undoAsSeen(id)
    writeSeams.beforeRename = undefined
    expect(partly.undoneAt).toBeNull()
    expect(existsSync(general('Drafts')) && !existsSync(general('Archive')) && !existsSync(general('Review'))).toBe(true)
    // Its way back now names only the move, whose B.txt is still to go.
    expect((partly.undo!.args as { acts: string[] }).acts).toHaveLength(1)
    rmSync(general('B.txt'))
    const done = await undoAsSeen(id)
    expect(done.undoneAt).toBeTruthy()
    expect(done.summary).not.toContain(NOT_UNDONE)
    expect(readFileSync(general('B.txt'), 'utf8')).toBe('B.txt')
    expect(existsSync(general('Drafts'))).toBe(true)
  })

  it('a batch where one way back succeeds and another is refused whole for now keeps its Undo for that one, and a second press finishes it (Sol R3-S5)', async () => {
    const t = toolCtx(ctx)
    mkdirSync(general('Old'))
    writeFileSync(general('Old', 'C.txt'), 'C')
    await call('files_move', { place: GENERAL, paths: ['A.txt'], name: 'A2.txt' }, t)
    await call('files_move', { place: GENERAL, paths: ['Old/C.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
    const id = journal()[0]!.id
    expect(journal()).toHaveLength(1)
    // C.txt's old name is taken for now: its whole way back is refused; A2.txt's goes.
    writeFileSync(general('Old', 'C.txt'), 'theirs')
    const partly = await undoAsSeen(id)
    expect(existsSync(general('A.txt')) && !existsSync(general('A2.txt'))).toBe(true)
    expect(partly.undoneAt).toBeNull()
    expect(partly.undo).toBeTruthy()
    expect((partly.undo!.args as { acts: string[] }).acts).toHaveLength(1)
    expect(partly.summary.slice(partly.summary.indexOf(NOT_UNDONE))).toContain('C.txt')
    rmSync(general('Old', 'C.txt'))
    const done = await undoAsSeen(id)
    expect(done.undoneAt).toBeTruthy()
    expect(done.summary).not.toContain(NOT_UNDONE)
    expect(readFileSync(general('Old', 'C.txt'), 'utf8')).toBe('C')
  })

  it('a folder put at the old name before his first press is never taken for the one put back: the row says it was not undone (Sol R3-S6)', async () => {
    const t = toolCtx(ctx)
    mkdirSync(general('Drafts'))
    await call('files_move', { place: GENERAL, paths: ['Drafts'], name: 'Archive' }, t)
    await call('files_move', { place: GENERAL, paths: ['A.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
    // A teammate moves Archive away and makes a new Drafts.
    renameSync(general('Archive'), general('Elsewhere'))
    mkdirSync(general('Drafts'))
    const undone = await undoAsSeen(journal()[0]!.id)
    expect(existsSync(general('A.txt'))).toBe(true)
    expect(undone.summary.slice(undone.summary.indexOf(NOT_UNDONE))).toContain('Archive')
    expect(existsSync(general('Elsewhere'))).toBe(true)
  })

  it('a Result whose words fill the row still says what was not undone, in its words and as data (Sol R3-S7)', async () => {
    const long = Array.from({ length: 12 }, (_, i) => `${String(i).padStart(2, '0')} ${'quarterly budget review notes '.repeat(6).trim()}.txt`)
    for (const name of long) writeFileSync(general(name), name)
    await call('files_move', { place: GENERAL, paths: long, to: { place: GENERAL, path: 'Budgets' } }, toolCtx(ctx))
    const id = journal()[0]!.id
    expect(journal()[0]!.summary.length).toBeGreaterThan(1900)
    writeFileSync(general('Budgets', long[3]!), 'changed since')
    const undone = await undoAsSeen(id)
    expect(undone.summary.length).toBeLessThanOrEqual(2000)
    expect(undone.summary).toContain(`${NOT_UNDONE}${long[3]} changed since`)
    expect((undone.ref as { notUndone?: boolean }).notUndone).toBe(true)
    expect(long.filter((name) => existsSync(general('Budgets', name)))).toEqual([long[3]])
  })

  it('a read that does not find one thing proves nothing: the good inverse goes, the row keeps Undo for the other, and a second press finishes (Sol R4-S2)', async () => {
    const t = toolCtx(ctx)
    mkdirSync(general('Old'))
    writeFileSync(general('Old', 'C.txt'), 'C')
    await call('files_move', { place: GENERAL, paths: ['A.txt'], name: 'A2.txt' }, t)
    await call('files_move', { place: GENERAL, paths: ['Old/C.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
    const id = journal()[0]!.id
    // The read of C.txt finds nothing for now (its library's computer away; here, a sync holding it aside).
    renameSync(general('Budgets', 'C.txt'), general('Budgets', '.C.txt.sync'))
    const partly = await undoAsSeen(id)
    expect(existsSync(general('A.txt'))).toBe(true)
    expect(partly.undoneAt).toBeNull()
    expect(partly.undo).toBeTruthy()
    expect((partly.undo!.args as { acts: string[] }).acts).toHaveLength(1)
    expect(partly.summary.slice(partly.summary.indexOf(NOT_UNDONE))).toContain('C.txt could not be found where the change left it')
    renameSync(general('Budgets', '.C.txt.sync'), general('Budgets', 'C.txt'))
    const done = await undoAsSeen(id)
    expect(done.undoneAt).toBeTruthy()
    expect(done.summary).not.toContain(NOT_UNDONE)
    expect(readFileSync(general('Old', 'C.txt'), 'utf8')).toBe('C')
  })

  it('an Undo a restart cut off after its first part reads cut off with its Undo for the rest, and the next press does only the rest (Sol R4-S4)', async () => {
    const t = toolCtx(ctx)
    mkdirSync(general('Old'))
    writeFileSync(general('Old', 'C.txt'), 'C')
    await call('files_move', { place: GENERAL, paths: ['A.txt'], name: 'A2.txt' }, t)
    await call('files_move', { place: GENERAL, paths: ['Old/C.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
    const id = journal()[0]!.id
    const row = () => rig.db.prepare('SELECT * FROM work_results WHERE id = ?').get(id) as Record<string, unknown>
    // The stop comes as the second part (A2.txt's rename back) is about to write: what the database holds then is what
    // the next start finds. C.txt's part has ended.
    let atStop: Record<string, unknown> | null = null
    writeSeams.beforeRename = (to) => void (to.endsWith('A.txt') && !atStop && (atStop = { ...row() }))
    try {
      await undoAsSeen(id)
    } finally {
      writeSeams.beforeRename = undefined
    }
    expect(atStop!.undoing_at).toBeTruthy()
    expect(atStop!.undone_at).toBeNull()
    // As the stop left it: A2.txt's rename never ran, its writer's journal row is the one a start settles as failed
    // (write.ts `settleOps`), and the row is as it was then.
    renameSync(general('A.txt'), general('A2.txt'))
    for (const { op } of Object.values((JSON.parse(atStop!.undo as string) as { args: { ops?: Record<string, { op: string }> } }).args.ops ?? {}))
      rig.db.prepare(`UPDATE work_files_ops SET state = 'failed', result = ? WHERE id = ?`).run(JSON.stringify({ message: 'The app stopped before this finished.' }), op)
    rig.db.prepare('UPDATE work_results SET summary = ?, ref = ?, undo = ?, undone_at = ?, undoing_at = ? WHERE id = ?').run(atStop!.summary as string, atStop!.ref as string | null, atStop!.undo as string, atStop!.undone_at as number | null, atStop!.undoing_at as number, id)
    expect(new Results(rig.db, ctx, () => now).recover()).toBe(1)
    const cut = results.get(id)!
    expect(cut.undoneAt).toBeNull()
    expect(cut.summary).toContain(`${NOT_UNDONE}${UNDO_CUT}`)
    expect((cut.undo!.args as { acts: string[] }).acts).toHaveLength(1)
    const done = await undoAsSeen(id)
    expect(done.undoneAt).toBeTruthy()
    expect(done.summary).not.toContain(NOT_UNDONE)
    expect(existsSync(general('A.txt')) && readFileSync(general('Old', 'C.txt'), 'utf8') === 'C').toBe(true)
  })

  it('pressed again, it never takes back a second time what the row recorded as back, though a teammate moved it again since (Sol R4-S6)', async () => {
    await call('files_move', { place: GENERAL, paths: ['A.txt', 'B.txt'], to: { place: GENERAL, path: 'Budgets' } }, toolCtx(ctx))
    const id = journal()[0]!.id
    writeSeams.beforeRename = (to) => void (to.endsWith('B.txt') && writeFileSync(general('B.txt'), 'theirs'))
    try {
      expect((await undoAsSeen(id)).undoneAt).toBeNull()
    } finally {
      writeSeams.beforeRename = undefined
    }
    // A teammate moves the same A.txt back into Budgets on purpose, and B.txt's old name comes free.
    renameSync(general('A.txt'), general('Budgets', 'A.txt'))
    rmSync(general('B.txt'))
    const done = await undoAsSeen(id)
    expect(done.undoneAt).toBeTruthy()
    expect(readFileSync(general('B.txt'), 'utf8')).toBe('B.txt')
    expect(existsSync(general('Budgets', 'A.txt')) && !existsSync(general('A.txt'))).toBe(true)
  })

  describe('a stop between a writer\'s answer and the row (Sol R5-S3)', () => {
    async function batch() {
      const t = toolCtx(ctx)
      mkdirSync(general('Old'))
      writeFileSync(general('Old', 'C.txt'), 'C')
      await call('files_move', { place: GENERAL, paths: ['A.txt'], name: 'A2.txt' }, t)
      await call('files_move', { place: GENERAL, paths: ['Old/C.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
      const id = journal()[0]!.id
      const row = () => rig.db.prepare('SELECT * FROM work_results WHERE id = ?').get(id) as Record<string, unknown>
      const restore = (at: Record<string, unknown>) =>
        rig.db.prepare('UPDATE work_results SET summary = ?, ref = ?, undo = ?, undone_at = ?, undoing_at = ? WHERE id = ?').run(at.summary as string, at.ref as string | null, at.undo as string, at.undone_at as number | null, at.undoing_at as number, id)
      return { id, row, restore }
    }

    it("after the first way back's writer answered and before the row heard it: the next press reads its journal, never 'not found'", async () => {
      const { id, row, restore } = await batch()
      // The row as it stood while C.txt's way back was being written (its id kept on the row); the writer then answered.
      let atStop: Record<string, unknown> | null = null
      writeSeams.beforeRename = (to) => void (to.endsWith('C.txt') && !atStop && (atStop = { ...row() }))
      try {
        await undoAsSeen(id)
      } finally {
        writeSeams.beforeRename = undefined
      }
      // The stop came then: C.txt is back and its writer's journal holds that; A2.txt's way back never ran.
      renameSync(general('A.txt'), general('A2.txt'))
      restore(atStop!)
      expect(new Results(rig.db, ctx, () => now).recover()).toBe(1)
      const done = await undoAsSeen(id)
      expect(done.undoneAt).toBeTruthy()
      expect(done.summary).not.toContain(NOT_UNDONE)
      expect(readFileSync(general('Old', 'C.txt'), 'utf8')).toBe('C')
      expect(existsSync(general('A.txt'))).toBe(true)
    })

    it('after the last way back\'s writer answered: the next press completes it from the journal, and no row is left with an empty way back', async () => {
      const { id, row, restore } = await batch()
      const saved: unknown[] = []
      let atStop: Record<string, unknown> | null = null
      writeSeams.beforeRename = (to) => {
        saved.push((JSON.parse(row().undo as string) as { args: { acts: string[] } }).args.acts.length)
        if (to.endsWith('A.txt') && !atStop) atStop = { ...row() }
      }
      try {
        await undoAsSeen(id)
      } finally {
        writeSeams.beforeRename = undefined
      }
      expect(saved.every((n) => (n as number) > 0)).toBe(true)
      // The stop came right after A2.txt's writer answered: everything is back, and the row never heard the last of it.
      restore(atStop!)
      expect(new Results(rig.db, ctx, () => now).recover()).toBe(1)
      const done = await undoAsSeen(id)
      expect(done.undoneAt).toBeTruthy()
      expect(done.summary).not.toContain(NOT_UNDONE)
      expect(existsSync(general('A.txt')) && readFileSync(general('Old', 'C.txt'), 'utf8') === 'C').toBe(true)
      // A row a build before this one left with no acts in its way back reads as undone at the next start.
      rig.db.prepare('UPDATE work_results SET undo = ?, undone_at = NULL, undoing_at = 1 WHERE id = ?').run(JSON.stringify({ pillar: 'files', verb: 'files_undo', args: { acts: [] } }), id)
      new Results(rig.db, ctx, () => now).recover()
      expect(results.get(id)!.undoneAt).toBeTruthy()
    })
  })

  it('nothing goes, one for the disk and one for another reason: it waits for his press, and his press runs it afresh', async () => {
    writeSeams.across = (src) => src.endsWith('B.txt')
    const t = toolCtx(ctx)
    // A.txt's key, as a held act names it: a save holds that lock while it writes.
    asked.clear()
    await call('files_move', { place: GENERAL, paths: ['A.txt'], name: 'A2.txt' }, t)
    const key = (waiting()[0]!.payload as { things: { key: string }[] }).things[0]!.key
    await outbox.discard(waiting()[0]!.ref)
    asked.add('t1')
    let free!: () => void
    const writing = withFileLocks([key], () => new Promise<void>((r) => (free = r)))
    const got = await call('files_move', { place: GENERAL, paths: ['A.txt', 'B.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
    free()
    await writing
    expect(got.text).toMatch(/^Held as item/)
    expect(existsSync(general('A.txt')) && existsSync(general('B.txt'))).toBe(true)
    const [item] = waiting()
    expect(item).toMatchObject({ state: 'failed' })
    expect(item!.error!.startsWith(PRESS_AFTER_ALL)).toBe(true)
    // His press does not answer the old refusal: both move.
    expect(await outbox.send(item!.ref)).toMatchObject({ state: 'sent', decidedBy: 'owner' })
    expect(existsSync(general('Budgets', 'A.txt')) && existsSync(general('Budgets', 'B.txt'))).toBe(true)
  })

  it('his Undo of a batch where one thing cannot go back as one rename: the rest go back, that one waits, and the row says so', async () => {
    const t = toolCtx(ctx)
    await call('files_move', { place: GENERAL, paths: ['A.txt', 'B.txt'], to: { place: GENERAL, path: 'Budgets' } }, t)
    writeSeams.across = (src) => src.endsWith('B.txt')
    const undone = await undoAsSeen(journal()[0]!.id)
    expect(existsSync(general('A.txt'))).toBe(true)
    expect(existsSync(general('Budgets', 'B.txt')) && !existsSync(general('B.txt'))).toBe(true)
    expect(undone.summary).toContain(`${NOT_UNDONE}B.txt now needs your press to go back`)
    expect(waiting()).toHaveLength(1)
    expect((waiting()[0]!.payload as { things: { name: string }[] }).things.map((x) => x.name)).toEqual(['B.txt'])
    // His press on that card moves B.txt itself back: the card is bound to B's identity, not A's (Sol R2-S4).
    writeSeams.across = false
    expect(await outbox.send(waiting()[0]!.ref)).toMatchObject({ state: 'sent', decidedBy: 'owner' })
    expect(readFileSync(general('B.txt'), 'utf8') === 'B.txt' && !existsSync(general('Budgets', 'B.txt'))).toBe(true)
  })

  it('his Undo keeps the same bound: a way back that would copy and remove waits for his press', async () => {
    const t = toolCtx(ctx)
    await call('files_move', { place: GENERAL, paths: ['Plan.docx'], to: { place: GENERAL, path: 'Budgets' } }, t)
    writeSeams.across = true
    await expect(undoAsSeen(journal()[0]!.id)).rejects.toThrow(/needs your press to go back/)
    expect(existsSync(general('Budgets', 'Plan.docx'))).toBe(true)
    expect(waiting()).toHaveLength(1)
  })
})

describe('what still waits for his press', () => {
  it('a delete: one card for the call, every file named, nothing deleted before the press', async () => {
    for (let i = 1; i <= 4; i++) writeFileSync(general(`Old ${i}.txt`), 'x')
    const got = await call('files_trash', { place: GENERAL, paths: [1, 2, 3, 4].map((i) => `Old ${i}.txt`) }, toolCtx(ctx))
    expect(got.text).toMatch(/^Held as item/)
    const items = waiting()
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ kind: 'file.act', state: 'held', verb: 'Delete', deletes: { count: 4, how: 'delete' } })
    expect((items[0]!.payload as { things: { name: string }[] }).things.map((t) => t.name)).toEqual(['Old 1.txt', 'Old 2.txt', 'Old 3.txt', 'Old 4.txt'])
    for (let i = 1; i <= 4; i++) expect(existsSync(general(`Old ${i}.txt`))).toBe(true)
    expect(journal()).toEqual([])
  })

  it('a copy, even inside one library: it is a new file that takes the rights of the folder it lands in', async () => {
    const got = await call('files_copy', { place: GENERAL, paths: ['Plan.docx'], to: { place: EVENTS, path: '' } }, toolCtx(ctx))
    expect(got.text).toMatch(/^Held as item/)
    expect(existsSync(join(rig.team, 'Events', 'Plan.docx'))).toBe(false)
    expect(waiting().map((i) => i.verb)).toEqual(['Copy'])
    expect(journal()).toEqual([])
  })

  it('a move into another channel of the same team: it is a copy and a delete of the original', async () => {
    const got = await call('files_move', { place: GENERAL, paths: ['Plan.docx'], to: { place: EVENTS, path: '' } }, toolCtx(ctx))
    expect(got.text).toMatch(/^Held as item/)
    expect(existsSync(general('Plan.docx'))).toBe(true)
    expect(existsSync(join(rig.team, 'Events', 'Plan.docx'))).toBe(false)
    expect(journal()).toEqual([])
  })

  it('the writer holds the line itself: a move into another place run as asked changes nothing and waits for his press', async () => {
    // Were the rule at the hold ever wrong about where a thing lies (a place inside another's folder, named through
    // the outer one), the host that writes still refuses to copy and delete with no card.
    await call('files_move', { place: GENERAL, paths: ['Plan.docx'], to: { place: EVENTS, path: '' } }, toolCtx(ctx))
    const [held] = waiting()
    const row = outbox.store.claim(held!.ref.id, 'asked', null, { via: 'asked' })!
    const ran = await (outbox as unknown as { noCard(row: unknown, def: ActKindDef, answers: boolean): Promise<{ state: string; error: string | null }> }).noCard(row, fileActKind as unknown as ActKindDef, true)
    expect(ran).toMatchObject({ state: 'failed', error: expect.stringContaining(IN_PLACE_ONLY) })
    expect(existsSync(general('Plan.docx'))).toBe(true)
    expect(existsSync(join(rig.team, 'Events', 'Plan.docx'))).toBe(false)
    expect(waiting()).toHaveLength(1)
    expect(journal()).toEqual([])
    // His press on the card he then reads moves it: the copy and the delete are his to allow.
    expect(await outbox.send(held!.ref)).toMatchObject({ state: 'sent', decidedBy: 'owner' })
    expect(existsSync(join(rig.team, 'Events', 'Plan.docx'))).toBe(true)
    expect(existsSync(general('Plan.docx'))).toBe(false)
  })

  it('a new file; and a move out of a Teams library is still refused by the place itself', async () => {
    const t = toolCtx(ctx)
    expect((await call('files_make', { place: GENERAL, kind: 'text', name: 'Agenda' }, t)).text).toMatch(/^Held as item/)
    const out = await call('files_move', { place: GENERAL, paths: ['Plan.docx'], to: { place: 'folder', path: '' } }, t)
    expect(out).toMatchObject({ isError: true, text: expect.stringContaining('copied out, never moved') })
    expect(existsSync(general('Agenda.txt'))).toBe(false)
    expect(existsSync(general('Plan.docx'))).toBe(true)
    expect(waiting()).toHaveLength(1)
  })

  it('every change of a thread he did not ask, and of a routine’s run', async () => {
    asked.clear()
    expect((await call('files_move', { place: GENERAL, paths: ['Plan.docx'], name: 'Plan v2.docx' }, toolCtx(ctx))).text).toMatch(/^Held as item/)
    asked.add('t1')
    runs.set('t1', 'run-1')
    expect((await call('files_move', { place: GENERAL, paths: ['Spring budget.xlsx'], to: { place: GENERAL, path: 'Budgets' } }, toolCtx(ctx))).text).toMatch(/^Held as item/)
    expect(existsSync(general('Plan.docx'))).toBe(true)
    expect(existsSync(general('Spring budget.xlsx'))).toBe(true)
    expect(waiting()).toHaveLength(2)
    expect(journal()).toEqual([])
  })

  it('his Undo takes back only what ran with no card: an act he pressed himself is not found by it', async () => {
    asked.clear()
    await call('files_move', { place: GENERAL, paths: ['Plan.docx'], name: 'Plan v2.docx' }, toolCtx(ctx))
    const [held] = waiting()
    await outbox.send(held!.ref)
    const got = await call('files_undo', { acts: [held!.ref.id] }, Object.assign(toolCtx(ctx), { pressed: true }))
    expect(got.isError).toBe(true)
    expect(existsSync(general('Plan v2.docx'))).toBe(true)
  })

  it('his press already made lets nothing go that does not stay: a delete under the mark is held all the same', async () => {
    const got = await call('files_trash', { place: GENERAL, paths: ['Plan.docx'] }, Object.assign(toolCtx(ctx), { pressed: true }))
    expect(got.text).toMatch(/^Held as item/)
    expect(existsSync(general('Plan.docx'))).toBe(true)
    expect(binned).toEqual([])
  })
})

describe('the batch in words', () => {
  const act = (verb: 'move' | 'copy' | 'rename' | 'make', n: number, name = 'General') => ({ id: `${verb}${n}`, payload: { verb, things: Array.from({ length: n }, (_, i) => ({ key: `k${i}`, name: `f${i}`, version: '1:1:' })), from: { place: 'p', name, trail: [] } } as never, result: { summary: `Did ${verb}.` } })

  it('says one act as itself and many by count, with the place when they share one', () => {
    expect(batchOf([act('move', 1)])).toMatchObject({ summary: `Did move; it takes ${MOVED_TAKES}`, undo: { label: 'Move it back', args: { acts: ['move1'] } } })
    expect(batchOf([act('move', 14), act('rename', 4), act('make', 2)]).summary).toBe(`Moved 14 things, renamed 4 things and made 2 folders in General; each moved thing takes ${MOVED_TAKES}`)
    expect(batchOf([act('move', 2, 'General'), act('move', 3, 'Events')]).summary).toBe(`Moved 5 things; each moved thing takes ${MOVED_TAKES}`)
  })

  it('says a moved thing takes its new folder’s permissions, once, and only where something moved', () => {
    expect(batchOf([act('rename', 2), act('make', 1)]).summary).toBe('Renamed 2 things and made 1 folder in General')
    const none = { ...act('move', 2), result: { summary: 'Moved nothing.', ref: { left: [] } } }
    expect(batchOf([none, act('rename', 1)]).summary).not.toContain(MOVED_TAKES)
  })

  it('counts what each act landed, not what it was asked', () => {
    const partial = { ...act('move', 5), result: { summary: 'Moved: f0, f1.', ref: { left: [{ name: 'f0' }, { name: 'f1' }] } } }
    expect(batchOf([partial, act('move', 3)]).summary).toBe(`Moved 5 things in General; each moved thing takes ${MOVED_TAKES}; not done: f2, f3, f4`)
  })
})
