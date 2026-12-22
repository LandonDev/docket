import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_PRINCIPAL } from '@shared/capabilities'
import { ClientRequestSchema, type ClientRequest } from '@shared/contract'
import type { MsFormView } from '@shared/contract-work-msforms'
import type { OutboxItem } from '@shared/contract-work-outbox'
import type { SessionMeta } from '@shared/events'
import type { WorkScope } from '@shared/work'
import { openDb, Store } from '../../db'
import type { SessionRegistry } from '../../sessions'
import { formsWorkbook, madeUpAnswers } from './answers/testWorkbook'
import { FakeCarrier, TEST_LIBRARY } from './testing'

/**
 * Moving a Microsoft form (docs/agents/work-msforms.md "Moving a form"), on a fake carrier: his Move to moves the
 * results workbook inside its library and the row follows; another library, a folder no library reaches and the
 * same folder are refused before anything runs; a form with no workbook yet moves by its row, and the next pull moves
 * the workbook Forms made in the old folder; a thread's move is held as `msform.move` for his press, its card naming
 * both folders and who opens each, and it rides outbox_request like the other held kinds.
 */

const scopes = vi.hoisted(() => new Map<string, { workspaceId: string | null; sector: string | null; routineRunId?: string | null }>())
vi.mock('../scope', async (orig) => ({
  ...(await orig<typeof import('../scope')>()),
  scopePart: () => ({
    scopeOf: (id: string): WorkScope | null => {
      const s = scopes.get(id)
      return s ? { sessionId: id, workspaceId: s.workspaceId, sector: s.sector, host: 'env_test', away: false, routineRunId: s.routineRunId ?? null, shared: () => false } : null
    },
    createWorkspace: async () => {
      throw new Error('not in this test')
    },
    admitSession: () => {}
  })
}))
const told = vi.hoisted(() => [] as string[][])
// Files' own push of a changed folder: what the move tells it, recorded (its locate is the Files tests' to prove)
vi.mock('../files/verbs', async (orig) => ({ ...(await orig<typeof import('../files/verbs')>()), said: (_ctx: unknown, _by: unknown, _ws: string, dirs: Iterable<string>) => void told.push([...dirs]) }))
const libs = vi.hoisted(() => ({ list: [] as unknown[] }))
vi.mock('../files/places/libraries', () => ({ librariesHere: () => libs.list, vmLibrariesHere: () => [], forgetLibraries: () => {} }))

const { startWork } = await import('../ctx')
const { outbox } = await import('../outbox/index')
// The canvas holds the pane a subagent's record is projected against.
const { canvas } = await import('../canvas/index')
const { msforms } = await import('./index')
const { configureMsCarrier } = await import('./carrier/types')
const { MsformsStore } = await import('./store')
const { resetAnswerReads } = await import('./answers/read')
const { OTHER_LIBRARY, MOVE_NOT_REACHED, MOVE_SAME } = await import('./forms')
const { MOVE_REFUSED } = await import('./carrier/move')
const { WORK_MODULES } = await import('../modules')
WORK_MODULES.push(msforms)
afterAll(() => void WORK_MODULES.splice(WORK_MODULES.indexOf(msforms), 1))

let dir: string
let db: ReturnType<typeof openDb>
let work: ReturnType<typeof startWork>
let carrier: FakeCarrier
const pushes: unknown[] = []
const logged: string[] = []
const sessions = new Map<string, SessionMeta>()
const registry = { get: (id: string) => sessions.get(id) ?? null, listWorkspaces: () => [], onRemoved: () => () => {}, onWorkspaceDeleted: () => () => {}, refreshOwnMeta: () => {} } as unknown as SessionRegistry

const call = async <T = unknown,>(method: string, params: unknown): Promise<T> => {
  const out = await work.handle(ClientRequestSchema.parse({ id: '1', method, params } as ClientRequest), LOCAL_PRINCIPAL)
  return (out.handled ? out.result : undefined) as T
}
const tool = async (name: string, args: unknown, session = 't1'): Promise<{ text: string; isError?: boolean }> => {
  const r = (await work.tools.call({ id: session, scope: 'work' }, name, args, new AbortController().signal)) as { content: Array<{ text?: string }>; isError?: boolean }
  return { text: r.content.map((c) => c.text ?? '').join(''), isError: r.isError }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tc-msform-move-'))
  db = openDb(join(dir, 'test.db'))
  db.prepare("INSERT INTO workspaces (id, name, path, created_at, kind, sector) VALUES ('w1', 'Esports', ?, 0, 'work', 'purdue')").run(dir)
  db.prepare("INSERT INTO workspaces (id, name, path, created_at, kind, sector) VALUES ('w2', 'Cosmic', ?, 0, 'work', 'cosmic')").run(dir)
  scopes.clear()
  scopes.set('t1', { workspaceId: 'w1', sector: 'purdue' })
  scopes.set('t2', { workspaceId: 'w2', sector: 'cosmic' })
  scopes.set('chat', { workspaceId: null, sector: null })
  // a second thread of the job, a master's child and a chat docked beside the form: each is a thread of w1
  for (const id of ['t3', 'child', 'docked']) scopes.set(id, { workspaceId: 'w1', sector: 'purdue' })
  for (const id of ['t1', 't2', 'chat', 't3', 'child', 'docked']) sessions.set(id, { id, provider: 'claude', workspaceId: scopes.get(id)!.workspaceId, scope: 'work' } as SessionMeta)
  libs.list = [TEST_LIBRARY]
  carrier = new FakeCarrier('w1')
  carrier.modeOf = (id) => new MsformsStore(db).get('w1', id)?.mode ?? 'suggests'
  configureMsCarrier(carrier)
  resetAnswerReads()
  work = startWork({ db, store: new Store(db), registry, environmentId: 'env_test', dataDir: dir, log: (line: string) => void logged.push(line), remoteFence: { roots: () => [dir], denied: () => [] } }, [outbox, canvas, msforms])
  work.pushes.onPush((p) => pushes.push(p))
  pushes.length = 0
  await call('work.set', { enabled: true })
})
afterEach(() => {
  configureMsCarrier(null)
  work.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const LIB = '/sites/RecWell/Shared Documents'
/** the same SharePoint library as the VM's, under the disk's name on this host */
const TWIN = { ...TEST_LIBRARY, id: 'box~recwell-disk', path: '/home/box/RecWell - Documents', vm: undefined }
const OTHER = { ...TEST_LIBRARY, id: 'box~other', path: 'C:\\Users\\tcuser\\purdue.edu\\Other - Documents', web: 'https://purdue0.sharepoint.com/sites/Other/Shared Documents/' }

const ask = (formId: string) => ({ workspaceId: 'w1', formId })
async function aForm(o: { answers?: number } = {}): Promise<MsFormView> {
  const view = await call<MsFormView>('work.msforms.make', { workspaceId: 'w1', folder: { libraryId: TEST_LIBRARY.id, path: 'Esports' }, title: 'Spring sign-up' })
  const f = carrier.forms.get(view.formId)!
  f.questions = [{ title: 'Which night?', type: 'choice', options: ['Mon', 'Tue'], required: true }]
  new MsformsStore(db).update('w1', view.formId, { questions: f.questions, state: o.answers === undefined ? 'draft' : 'collecting' })
  if (o.answers !== undefined) {
    f.count = o.answers
    carrier.pullBytes = formsWorkbook(['Which night?'], madeUpAnswers(o.answers, (i) => [i ? 'Tue' : 'Mon']))
  }
  return call<MsFormView>('work.msforms.get', ask(view.formId))
}
const moving = () => pushes.filter((p) => (p as { push: string }).push === 'work.msforms.moving').map((p) => (p as { stage: unknown }).stage)

describe('his Move to', () => {
  it('moves the results workbook inside its library, and the row, its workbook and the next read follow', async () => {
    const view = await aForm({ answers: 1 })
    await call('work.msforms.refresh', ask(view.formId))
    expect(new MsformsStore(db).get('w1', view.formId)!.workbook).toMatchObject({ path: 'Esports/x.xlsx', parentId: 'parent-1' })
    pushes.length = 0
    const moved = await call<MsFormView>('work.msforms.move', { ...ask(view.formId), folder: { libraryId: TEST_LIBRARY.id, path: 'Sport Programs/Team' } })
    expect(carrier.moves).toEqual([{ siteUrl: 'https://purdue0.sharepoint.com/sites/RecWell', uniqueId: 'fce429aa-7efc-4bac-93c5-6219e85183f4', from: `${LIB}/Esports`, to: `${LIB}/Sport Programs/Team`, audience: 'same' }])
    expect(carrier.calls.at(-1)).toMatchObject({ op: 'move', by: 'owner' })
    expect(moved.folder).toMatchObject({ libraryId: TEST_LIBRARY.id, path: 'Sport Programs/Team', label: 'RecWell › Documents › Sport Programs › Team' })
    expect(moved.workbook).toMatchObject({ path: 'Sport Programs/Team/x.xlsx', parentId: 'parent-2', uniqueId: 'fce429aa-7efc-4bac-93c5-6219e85183f4' })
    expect(moved.rev).toBe(view.rev)
    // every window showing it hears the stage, then nothing, then the view
    expect(moving()).toEqual(['opening', 'moving', 'checking', null])
    // both folders are told, so Files lists the form in its new folder
    expect(told.at(-1)).toEqual(['C:\\Users\\tcuser\\purdue.edu\\RecWell - Documents\\Esports', 'C:\\Users\\tcuser\\purdue.edu\\RecWell - Documents\\Sport Programs\\Team'])
    expect(pushes.some((p) => (p as { push: string; view?: MsFormView }).push === 'work.msforms' && (p as { view: MsFormView }).view?.folder.path === 'Sport Programs/Team')).toBe(true)
    // an answer after the move is read from the workbook where it is now
    carrier.forms.get(view.formId)!.count = 2
    carrier.pullBytes = formsWorkbook(['Which night?'], madeUpAnswers(2, (i) => [i ? 'Tue' : 'Mon']))
    await expect(call('work.msforms.refresh', ask(view.formId))).resolves.toMatchObject({ count: 2 })
    expect(carrier.asks.at(-1)).toMatchObject({ folderServerPath: `${LIB}/Sport Programs/Team`, movingFrom: null })
  })

  it('takes a folder named as Files names it, in the same library under another of this host’s names', async () => {
    libs.list = [TEST_LIBRARY, TWIN]
    const view = await aForm({ answers: 1 })
    await call('work.msforms.refresh', ask(view.formId))
    const moved = await call<MsFormView>('work.msforms.move', { ...ask(view.formId), folder: { at: 'file', host: 'env_test', path: '/home/box/RecWell - Documents/Team' } })
    expect(moved.folder).toMatchObject({ libraryId: TEST_LIBRARY.id, path: 'Team' })
  })

  it('refuses another library, a folder no library here reaches, and the folder it is in, before anything runs', async () => {
    libs.list = [TEST_LIBRARY, OTHER]
    const view = await aForm({ answers: 1 })
    await call('work.msforms.refresh', ask(view.formId))
    carrier.calls.length = 0
    await expect(call('work.msforms.move', { ...ask(view.formId), folder: { libraryId: OTHER.id, path: 'Esports' } })).rejects.toThrow(OTHER_LIBRARY)
    await expect(call('work.msforms.move', { ...ask(view.formId), folder: { libraryId: 'box~nowhere', path: 'Esports' } })).rejects.toThrow(MOVE_NOT_REACHED)
    await expect(call('work.msforms.move', { ...ask(view.formId), folder: { at: 'file', host: 'env_mac', path: '/Users/landon/RecWell/Team' } })).rejects.toThrow(MOVE_NOT_REACHED)
    await expect(call('work.msforms.move', { ...ask(view.formId), folder: { libraryId: TEST_LIBRARY.id, path: 'esports' } })).rejects.toThrow(MOVE_SAME)
    expect(carrier.calls).toEqual([])
    expect(new MsformsStore(db).get('w1', view.formId)!.folder.path).toBe('Esports')
  })

  it('is his alone: a thread’s own call is refused, and a carrier stop leaves the row where it was', async () => {
    const view = await aForm({ answers: 1 })
    await call('work.msforms.refresh', ask(view.formId))
    const asThread = msforms.handle!({ id: '1', method: 'work.msforms.move', params: { ...ask(view.formId), folder: { libraryId: TEST_LIBRARY.id, path: 'Team' } } } as ClientRequest, work.ctx, { kind: 'model', caps: [], sessionId: 't1' })
    await expect(asThread).rejects.toThrow('only the owner')
    carrier.stopAt.move = MOVE_REFUSED
    await expect(call('work.msforms.move', { ...ask(view.formId), folder: { libraryId: TEST_LIBRARY.id, path: 'Team' } })).rejects.toThrow('SharePoint refused')
    expect(new MsformsStore(db).get('w1', view.formId)).toMatchObject({ folder: { path: 'Esports' }, workbook: { path: 'Esports/x.xlsx' } })
  })
})

describe('a form with no workbook yet', () => {
  it('moves by its row, and the next pull moves the workbook Forms made where the form was', async () => {
    const view = await aForm()
    const moved = await call<MsFormView>('work.msforms.move', { ...ask(view.formId), folder: { libraryId: TEST_LIBRARY.id, path: 'Team' } })
    expect(moved.folder.path).toBe('Team')
    expect(carrier.moves).toEqual([])
    expect(new MsformsStore(db).get('w1', view.formId)!.movedFrom).toMatchObject({ libraryId: TEST_LIBRARY.id, path: 'Esports', by: 'owner' })
    // a second move keeps the folder Forms will make it in
    await call('work.msforms.move', { ...ask(view.formId), folder: { libraryId: TEST_LIBRARY.id, path: 'Team/Spring' } })
    expect(new MsformsStore(db).get('w1', view.formId)!.movedFrom).toMatchObject({ path: 'Esports' })
    // Forms makes the first workbook in Esports; his Refresh's pull finds it there and moves it
    new MsformsStore(db).update('w1', view.formId, { state: 'collecting' })
    carrier.forms.get(view.formId)!.count = 1
    carrier.pullBytes = formsWorkbook(['Which night?'], madeUpAnswers(1, () => ['Mon']))
    await expect(call('work.msforms.refresh', ask(view.formId))).resolves.toMatchObject({ count: 1 })
    expect(carrier.asks.at(-1)).toMatchObject({ folderServerPath: `${LIB}/Team/Spring`, movingFrom: `${LIB}/Esports` })
    const row = new MsformsStore(db).get('w1', view.formId)!
    expect(row).toMatchObject({ movedFrom: null, workbook: { path: 'Team/Spring/x.xlsx', parentId: 'parent-2' } })
  })

  it('moved back where it was made, waits for nothing', async () => {
    const view = await aForm()
    await call('work.msforms.move', { ...ask(view.formId), folder: { libraryId: TEST_LIBRARY.id, path: 'Team' } })
    await call('work.msforms.move', { ...ask(view.formId), folder: { libraryId: TEST_LIBRARY.id, path: 'Esports' } })
    expect(new MsformsStore(db).get('w1', view.formId)!.movedFrom).toBeNull()
  })
})

describe("a thread's move, held", () => {
  const VM = 'C:\\Users\\tcuser\\purdue.edu\\RecWell - Documents'
  it('holds msform.move with both folders and who opens each; no grant, Away releases none; his press moves it', async () => {
    const view = await aForm({ answers: 1 })
    await call('work.msforms.refresh', ask(view.formId))
    carrier.calls.length = 0
    const said = await tool('msform_move', { form: view.formId, folder: `${VM}\\Team` })
    expect(said.text).toContain('Nothing moved yet')
    // who opens each folder is read before the hold; nothing moved
    expect(carrier.calls).toEqual([{ op: 'scope', formId: view.formId, by: 'pillar' }])
    carrier.calls.length = 0
    const [held] = (await call<{ items: OutboxItem[] }>('work.outbox.list', {})).items.filter((i) => i.kind === 'msform.move')
    expect(held).toMatchObject({ kind: 'msform.move', state: 'held', verb: 'Move form', summary: 'Move Spring sign-up to RecWell › Documents › Team' })
    const content = (held!.payload as { content: string }).content
    expect(content).toContain('From RecWell › Documents › Esports: the members of RecWell can open it.')
    expect(content).toContain('To RecWell › Documents › Team: the members of RecWell can open it.')
    // no matcher: no grant carries it, so nothing Away releases either
    const { msformMoveKind } = await import('./acts')
    expect(msformMoveKind.matcher).toBeUndefined()
    await expect(call('work.outbox.grant', { ref: held!.ref, label: 'always' })).rejects.toThrow()
    expect(await call<OutboxItem>('work.outbox.send', { ref: held!.ref })).toMatchObject({ state: 'sent' })
    expect(carrier.calls).toEqual([{ op: 'move', formId: view.formId, by: 'act' }])
    expect(new MsformsStore(db).get('w1', view.formId)!.folder.path).toBe('Team')
  })

  it('is stale on his press once the form moved since, and refused before it is held for another library', async () => {
    libs.list = [TEST_LIBRARY, OTHER]
    const view = await aForm({ answers: 1 })
    await call('work.msforms.refresh', ask(view.formId))
    expect((await tool('msform_move', { form: view.formId, folder: 'C:\\Users\\tcuser\\purdue.edu\\Other - Documents\\Esports' })).text).toContain(OTHER_LIBRARY)
    await tool('msform_move', { form: view.formId, folder: `${VM}\\Team` })
    const [held] = (await call<{ items: OutboxItem[] }>('work.outbox.list', {})).items.filter((i) => i.kind === 'msform.move')
    await call('work.msforms.move', { ...ask(view.formId), folder: { libraryId: TEST_LIBRARY.id, path: 'Elsewhere' } })
    expect(await call<OutboxItem>('work.outbox.send', { ref: held!.ref })).toMatchObject({ state: 'stale' })
    expect(new MsformsStore(db).get('w1', view.formId)!.folder.path).toBe('Elsewhere')
  })

  it('rides outbox_request like the other held kinds', async () => {
    const view = await aForm({ answers: 1 })
    await call('work.msforms.refresh', ask(view.formId))
    await tool('msform_move', { form: view.formId, folder: `${VM}\\Team` })
    const listed = (await tool('outbox_list', {})).text
    const ref = /^(#\d+) · Move Spring sign-up/m.exec(listed)
    expect(ref, listed).not.toBeNull()
    const asked = await tool('outbox_request', { items: [{ ref: ref![1], do: 'send' }] })
    expect(asked.isError, asked.text).toBeFalsy()
    const { requests } = await call<{ requests: { head: string; state: string; rows: unknown[] }[] }>('work.outbox.requests', {})
    expect(requests.at(-1)).toMatchObject({ head: 'Move 1 form', state: 'open' })
    expect(requests.at(-1)!.rows).toHaveLength(1)
  })
})

describe('who opens the new folder', () => {
  const VM = 'C:\\Users\\tcuser\\purdue.edu\\RecWell - Documents'
  it('his confirm is told when other people open the new folder, and a move not told so is refused before it runs', async () => {
    const view = await aForm({ answers: 1 })
    await call('work.msforms.refresh', ask(view.formId))
    carrier.folderAudience = 'differs'
    const plan = await call<{ from: string; to: string; audience: string; words: string | null }>('work.msforms.movePlan', { ...ask(view.formId), folder: { libraryId: TEST_LIBRARY.id, path: 'Private' } })
    expect(plan).toEqual({ from: 'RecWell › Documents › Esports', to: 'RecWell › Documents › Private', audience: 'differs', words: "People who can open RecWell › Documents › Private differ from RecWell › Documents › Esports: they will be able to read the answers' workbook." })
    carrier.moves.length = 0
    await expect(call('work.msforms.move', { ...ask(view.formId), folder: { libraryId: TEST_LIBRARY.id, path: 'Private' } })).rejects.toThrow('Confirm the move to go on; nothing moved.')
    expect(carrier.moves).toEqual([])
    // told, it moves, and the move's own visit checks the word again
    const moved = await call<MsFormView>('work.msforms.move', { ...ask(view.formId), folder: { libraryId: TEST_LIBRARY.id, path: 'Private' }, audience: 'differs' })
    expect(moved.folder.path).toBe('Private')
    expect(carrier.moves.at(-1)).toMatchObject({ audience: 'differs' })
  })

  it('refuses when who opens the folders cannot be told, his move and a thread’s hold alike', async () => {
    const view = await aForm({ answers: 1 })
    await call('work.msforms.refresh', ask(view.formId))
    carrier.folderAudience = null
    await expect(call('work.msforms.move', { ...ask(view.formId), folder: { libraryId: TEST_LIBRARY.id, path: 'Team' } })).rejects.toThrow('could not tell who can open those folders')
    expect((await tool('msform_move', { form: view.formId, folder: `${VM}\\Team` })).text).toContain('could not tell who can open those folders')
    expect((await call<{ items: OutboxItem[] }>('work.outbox.list', {})).items.filter((i) => i.kind === 'msform.move')).toEqual([])
    expect(new MsformsStore(db).get('w1', view.formId)!.folder.path).toBe('Esports')
  })

  it('the held card says it, and his press runs only while it holds', async () => {
    const view = await aForm({ answers: 1 })
    await call('work.msforms.refresh', ask(view.formId))
    carrier.folderAudience = 'differs'
    await tool('msform_move', { form: view.formId, folder: `${VM}\\Private` })
    const [held] = (await call<{ items: OutboxItem[] }>('work.outbox.list', {})).items.filter((i) => i.kind === 'msform.move')
    expect((held!.payload as { content: string; audience: string }).content).toContain("they will be able to read the answers' workbook.")
    expect((held!.payload as { audience: string }).audience).toBe('differs')
    // the folder's permissions changed back meanwhile: the press does not move it on the old word
    carrier.folderAudience = 'same'
    expect(await call<OutboxItem>('work.outbox.send', { ref: held!.ref })).toMatchObject({ state: 'failed' })
    expect(new MsformsStore(db).get('w1', view.formId)!.folder.path).toBe('Esports')
  })

  it('a form with no workbook reads who opens the folders too, before its row moves', async () => {
    const view = await aForm()
    carrier.folderAudience = 'differs'
    await expect(call('work.msforms.move', { ...ask(view.formId), folder: { libraryId: TEST_LIBRARY.id, path: 'Private' } })).rejects.toThrow('Confirm the move')
    expect(new MsformsStore(db).get('w1', view.formId)).toMatchObject({ folder: { path: 'Esports' }, movedFrom: null })
    await call('work.msforms.move', { ...ask(view.formId), folder: { libraryId: TEST_LIBRARY.id, path: 'Private' }, audience: 'differs' })
    expect(new MsformsStore(db).get('w1', view.formId)).toMatchObject({ folder: { path: 'Private' }, movedFrom: { path: 'Esports' } })
  })

  it('msform_move takes the folder by its label or its path in the library, as a thread names it (live, 2026-12-03)', async () => {
    const view = await aForm({ answers: 1 })
    await call('work.msforms.refresh', ask(view.formId))
    for (const [i, named] of ['RecWell › Documents › Team', 'RecWell › Team 2', 'Sport Programs/Team 3'].entries()) {
      expect((await tool('msform_move', { form: view.formId, folder: named })).text, named).toContain('Nothing moved yet')
      const items = (await call<{ items: OutboxItem[] }>('work.outbox.list', {})).items.filter((x) => x.kind === 'msform.move')
      expect((items[0]!.payload as { to: { path: string } }).to.path).toBe(['Team', 'Team 2', 'Sport Programs/Team 3'][i])
      await call('work.outbox.discard', { ref: items[0]!.ref })
    }
  })
})
