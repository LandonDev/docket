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
 * The msform_* tools on a fake carrier: what each answers, the one reach check
 * (another job's form, a Work Chat), the mode table for an agent's change,
 * the held make, collect, who-can-answer and reopen, and a carrier stop said
 * in the tool's answer.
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
const { WORK_MODULES } = await import('../modules')
WORK_MODULES.push(msforms)
afterAll(() => void WORK_MODULES.splice(WORK_MODULES.indexOf(msforms), 1))

let dir: string
let db: ReturnType<typeof openDb>
let work: ReturnType<typeof startWork>
let carrier: FakeCarrier
const sessions = new Map<string, SessionMeta>()
const registry = { get: (id: string) => sessions.get(id) ?? null, onRemoved: () => () => {}, onWorkspaceDeleted: () => () => {}, refreshOwnMeta: () => {} } as unknown as SessionRegistry

const call = async <T = unknown,>(method: string, params: unknown): Promise<T> => {
  const out = await work.handle(ClientRequestSchema.parse({ id: '1', method, params } as ClientRequest), LOCAL_PRINCIPAL)
  return (out.handled ? out.result : undefined) as T
}
const tool = async (name: string, args: unknown, session = 't1'): Promise<{ text: string; isError?: boolean }> => {
  const r = (await work.tools.call({ id: session, scope: 'work' }, name, args, new AbortController().signal)) as { content: Array<{ text?: string }>; isError?: boolean }
  return { text: r.content.map((c) => c.text ?? '').join(''), isError: r.isError }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tc-msform-tools-'))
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
  work = startWork({ db, store: new Store(db), registry, environmentId: 'env_test', dataDir: dir, log: () => {}, remoteFence: { roots: () => [dir], denied: () => [] } }, [outbox, canvas, msforms])
  await call('work.set', { enabled: true })
})
afterEach(() => {
  configureMsCarrier(null)
  work.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const QUESTIONS = [
  { title: 'Which night?', type: 'choice', options: ['Monday', 'Tuesday'], required: true },
  { title: 'Anything else?', type: 'text', required: false }
]
async function aForm(o: { state?: 'draft' | 'collecting'; mode?: 'suggests' | 'writes' } = {}): Promise<MsFormView> {
  const view = await call<MsFormView>('work.msforms.make', { workspaceId: 'w1', folder: { libraryId: TEST_LIBRARY.id, path: 'Esports' }, title: 'Spring sign-up' })
  const f = carrier.forms.get(view.formId)!
  f.questions = structuredClone(QUESTIONS) as typeof f.questions
  const store = new MsformsStore(db)
  store.update('w1', view.formId, { questions: f.questions, mode: o.mode ?? 'suggests' })
  if (o.state === 'collecting') {
    const { ref } = await call<{ ref: OutboxItem['ref'] }>('work.msforms.publish', { workspaceId: 'w1', formId: view.formId })
    await call('work.outbox.send', { ref })
  }
  return call<MsFormView>('work.msforms.get', { workspaceId: 'w1', formId: view.formId })
}

describe('the read tools', () => {
  it('msform_list and msform_read say the job’s forms and a form’s questions by number', async () => {
    const view = await aForm()
    expect((await tool('msform_list', {})).text).toContain(`${view.formId}: Spring sign-up, a draft`)
    const read = (await tool('msform_read', { form: view.formId })).text
    expect(read).toContain('1. Choice “Which night?” with Monday, Tuesday, required')
    expect(read).toContain('2. Text “Anything else?”')
    expect(read).toContain('Only people in the organization can answer')
  })

  it('msform_answers and msform_find read the workbook’s rows', async () => {
    const view = await aForm({ state: 'collecting' })
    carrier.forms.get(view.formId)!.count = 2
    carrier.pullBytes = formsWorkbook(['Which night?', 'Anything else?'], madeUpAnswers(2, (i) => [i ? 'Tuesday' : 'Monday', i ? 'Bring snacks' : '']))
    const answers = (await tool('msform_answers', { form: view.formId })).text
    expect(answers).toContain('Spring sign-up: 2 response(s)')
    expect(answers).toContain('Which night?')
    expect(answers).toContain('Bring snacks')
    expect((await tool('msform_find', { text: 'snacks' })).text).toBe('Spring sign-up · Anything else?: Bring snacks (Dummy Person 2)')
  })

  it('another job’s thread and a Work Chat are refused with the sentence', async () => {
    const view = await aForm()
    for (const session of ['t2', 'chat']) {
      const r = await tool('msform_read', { form: view.formId }, session)
      expect(r.isError).toBe(true)
      expect(r.text).toContain("a Microsoft form's answers are read only from a thread of the form's own job")
    }
  })

  it('a routine’s thread in Purdue reads no answers', async () => {
    const view = await aForm({ state: 'collecting' })
    scopes.set('t1', { workspaceId: 'w1', sector: 'purdue', routineRunId: 'run1' })
    const r = await tool('msform_answers', { form: view.formId })
    expect(r.isError).toBe(true)
    expect(r.text).toContain("a routine's thread does not read Purdue answers")
  })
})

describe('making and changing', () => {
  it('msform_create holds the make; nothing is made before his press', async () => {
    const r = await tool('msform_create', { title: 'Volunteer night', folder: TEST_LIBRARY.path + '\\Esports', questions: QUESTIONS, collect: true })
    expect(r.text).toContain('Held')
    expect(r.text).toContain('Nothing was made in Forms yet')
    expect(carrier.calls.filter((c) => c.op === 'make')).toEqual([])
  })

  it('a draft under Agent suggests: the change waits', async () => {
    const view = await aForm()
    const r = await tool('msform_edit', { form: view.formId, changes: [{ op: 'add', question: { title: 'When?', type: 'date', required: true } }] })
    expect(r.text).toContain("waits for the owner's Accept")
    expect(carrier.calls.some((c) => c.op === 'write')).toBe(false)
    const after = await call<MsFormView>('work.msforms.get', { workspaceId: 'w1', formId: view.formId })
    expect(after.suggestions.map((s) => s.words)).toEqual(['Add a Date “When?”, required'])
  })

  it('under Agent writes a change is written at once, and still when the form takes answers: his mode decides', async () => {
    const view = await aForm({ mode: 'writes' })
    const r = await tool('msform_edit', { form: view.formId, changes: [{ op: 'remove', question: 2 }] })
    expect(r.text).toContain('Written in Forms')
    expect(carrier.calls.filter((c) => c.op === 'write').map((c) => c.by)).toEqual(['pillar'])
    expect(carrier.calls.filter((c) => c.op === 'read')).toEqual([])
    // Accept responses on, changed in the page (the owner's form, 2026-11-29): the change still goes in, nothing waits.
    carrier.forms.get(view.formId)!.settings.accepting = true
    const r2 = await tool('msform_edit', { form: view.formId, changes: [{ op: 'remove', question: 1 }] })
    expect(r2.text).toContain('Written in Forms')
    const after = await call<MsFormView>('work.msforms.get', { workspaceId: 'w1', formId: view.formId })
    expect(after.suggestions).toEqual([])
    expect(after.questions).toEqual([])
  })

  it('under Agent writes every thread of the job writes: another thread, a master\'s child, a chat docked beside it', async () => {
    const view = await aForm({ mode: 'writes' })
    for (const [i, session] of ['t3', 'child', 'docked'].entries()) {
      const r = await tool('msform_edit', { form: view.formId, changes: [{ op: 'add', question: { title: `Q${i}`, type: 'text', required: false } }] }, session)
      expect(r.text).toContain('Written in Forms')
    }
    const after = await call<MsFormView>('work.msforms.get', { workspaceId: 'w1', formId: view.formId })
    expect(after.suggestions).toEqual([])
    expect(after.questions.slice(-3).map((q) => q.title)).toEqual(['Q0', 'Q1', 'Q2'])
  })

  it("a change that waited from before Agent writes says so as it is drawn, not the words it was held with, and still waits", async () => {
    const view = await aForm()
    await tool('msform_edit', { form: view.formId, changes: [{ op: 'remove', question: 2 }] })
    // a change held under the old rule carries its old words on the row
    const store = new MsformsStore(db)
    const row = store.get('w1', view.formId)!
    store.update('w1', view.formId, { suggestions: row.suggestions.map((x) => ({ ...x, held: 'The form takes answers, so Agent writes holds its changes for your Accept.' })) })
    await call('work.msforms.mode', { workspaceId: 'w1', formId: view.formId, mode: 'writes' })
    const after = await call<MsFormView>('work.msforms.get', { workspaceId: 'w1', formId: view.formId })
    expect(after.suggestions.map((x) => x.held)).toEqual(['Held before Agent writes was on. Accept all writes them.'])
    expect(carrier.calls.some((c) => c.op === 'write')).toBe(false)
    // back in Agent suggests, it waits with no held line at all
    await call('work.msforms.mode', { workspaceId: 'w1', formId: view.formId, mode: 'suggests' })
    expect((await call<MsFormView>('work.msforms.get', { workspaceId: 'w1', formId: view.formId })).suggestions[0]?.held).toBeUndefined()
  })

  it('under Agent suggests a change waits, and the thread is told it can be accepted all or the form switched', async () => {
    const view = await aForm()
    const r = await tool('msform_edit', { form: view.formId, changes: [{ op: 'remove', question: 2 }] })
    expect(r.text).toContain("waits for the owner's Accept")
    expect(r.text).toContain('Accept all')
    expect(r.text).toContain('Agent writes')
  })

  it("a change that waits opens the form's builder for his Accept, under a read grant", async () => {
    const view = await aForm()
    await tool('msform_edit', { form: view.formId, changes: [{ op: 'remove', question: 2 }] })
    expect(carrier.warmed).toEqual([view.formId])
  })

  it('his Accept says where it stands to every window showing the form, and nothing once it ended', async () => {
    const view = await aForm()
    await tool('msform_edit', { form: view.formId, changes: [{ op: 'remove', question: 2 }, { op: 'remove', question: 1 }] })
    const waiting = await call<MsFormView>('work.msforms.get', { workspaceId: 'w1', formId: view.formId })
    const stages: unknown[] = []
    const off = work.pushes.onPush((p) => void (p.push === 'work.msforms.applying' && stages.push(p.stage)))
    await call('work.msforms.review', { workspaceId: 'w1', formId: view.formId, accept: waiting.suggestions.map((x) => x.id), reject: [] })
    off()
    expect(stages).toEqual([{ stage: 'opening' }, { stage: 'changing', at: 1, of: 2 }, { stage: 'changing', at: 2, of: 2 }, { stage: 'reading' }, null])
  })

  it('his switch to Agent writes counts from the next change of a live thread', async () => {
    const view = await aForm()
    const first = await tool('msform_edit', { form: view.formId, changes: [{ op: 'remove', question: 2 }] })
    expect(first.text).toContain("waits for the owner's Accept")
    await call('work.msforms.mode', { workspaceId: 'w1', formId: view.formId, mode: 'writes' })
    const next = await tool('msform_edit', { form: view.formId, changes: [{ op: 'remove', question: 1 }] })
    expect(next.text).toContain('Written in Forms')
  })

  it("under Agent writes a routine's thread writes too, and a form taking answers takes the change", async () => {
    const view = await aForm({ state: 'collecting', mode: 'writes' })
    scopes.set('t1', { workspaceId: 'w1', sector: 'purdue', routineRunId: 'run1' })
    const r = await tool('msform_edit', { form: view.formId, changes: [{ op: 'change', question: 2, to: { title: 'Anything more?', type: 'text', required: false } }] })
    expect(r.text).toContain('Written in Forms')
    expect(carrier.calls.filter((c) => c.op === 'write').map((c) => c.by)).toEqual(['pillar'])
  })

  it('under Agent writes a narrowing on a form taking answers is set now; a wider audience and a later end date are still held', async () => {
    const view = await aForm({ state: 'collecting', mode: 'writes' })
    carrier.forms.get(view.formId)!.settings = { ...carrier.forms.get(view.formId)!.settings, onePerPerson: false }
    expect((await tool('msform_settings', { form: view.formId, onePerPerson: true })).text).toContain('Set in Forms')
    expect((await tool('msform_settings', { form: view.formId, orgOnly: false })).text).toContain('Held')
    expect(carrier.forms.get(view.formId)!.settings.orgOnly).toBe(true)
  })

  it('who can answer on a form taking answers is held; a closing end date runs', async () => {
    const view = await aForm({ state: 'collecting' })
    const r = await tool('msform_settings', { form: view.formId, orgOnly: false })
    expect(r.text).toContain('Held')
    expect(carrier.forms.get(view.formId)!.settings.orgOnly).toBe(true)
    const end = await tool('msform_settings', { form: view.formId, endDate: '12/1/2026' })
    expect(end.text).toContain('Set in Forms')
    expect(carrier.forms.get(view.formId)!.settings.endDate).toBe('12/1/2026')
  })

  it('msform_publish holds Collect responses; msform_close closes now and holds a reopen', async () => {
    const view = await aForm()
    expect((await tool('msform_publish', { form: view.formId })).text).toContain('No one can answer yet')
    expect(carrier.calls.some((c) => c.op === 'collect')).toBe(false)
    const open = await aForm({ state: 'collecting' })
    expect((await tool('msform_close', { form: open.formId, open: false })).text).toContain('is closed')
    expect(carrier.forms.get(open.formId)!.settings.accepting).toBe(false)
    expect((await tool('msform_close', { form: open.formId, open: true })).text).toContain('it reopens when he presses')
    expect(carrier.forms.get(open.formId)!.settings.accepting).toBe(false)
  })

  it('his Accept all that stops part way keeps the changes it did not reach waiting (live, 2026-11-25)', async () => {
    const view = await aForm()
    await tool('msform_edit', { form: view.formId, changes: [{ op: 'add', question: { title: 'Email', type: 'text', required: false } }, { op: 'add', question: { title: 'Phone', type: 'text', required: false } }] })
    const waiting = await call<MsFormView>('work.msforms.get', { workspaceId: 'w1', formId: view.formId })
    carrier.stopAt.write = 'Did 1 of 2 changes (added "Email"); the next did not take.'
    await call('work.msforms.review', { workspaceId: 'w1', formId: view.formId, accept: waiting.suggestions.map((x) => x.id), reject: [] }).catch(() => undefined)
    const after = await call<MsFormView>('work.msforms.get', { workspaceId: 'w1', formId: view.formId })
    expect(after.suggestions.map((x) => x.words)).toEqual([waiting.suggestions[1]!.words])
  })

  it('his Accept all drops a change the page has no control for, says so, and keeps the ones after it waiting (live, 2026-11-30)', async () => {
    const view = await aForm()
    const add = (title: string) => ({ op: 'add', question: { title, type: 'text', required: false } })
    await tool('msform_edit', { form: view.formId, changes: [add('Email'), add('Phone'), add('Size')] })
    const waiting = await call<MsFormView>('work.msforms.get', { workspaceId: 'w1', formId: view.formId })
    carrier.stopAt.write = 'Wrote 1 of 3 changes (added "Email"). Forms did not take the next, Add a Text “Phone”: the page has no control for it, so it no longer waits.'
    carrier.missing = true
    await expect(call('work.msforms.review', { workspaceId: 'w1', formId: view.formId, accept: waiting.suggestions.map((x) => x.id), reject: [] })).rejects.toThrow('no longer waits')
    const after = await call<MsFormView>('work.msforms.get', { workspaceId: 'w1', formId: view.formId })
    expect(after.suggestions.map((x) => x.words)).toEqual([waiting.suggestions[2]!.words])
  })

  it('his Accept drops a waiting change Forms cannot make on the form as it stands, writes nothing, and keeps the others waiting', async () => {
    const view = await aForm()
    await tool('msform_edit', { form: view.formId, changes: [{ op: 'add', question: { title: 'Email', type: 'text', required: false } }] })
    const store = new MsformsStore(db)
    const row = store.get('w1', view.formId)!
    // held before the rules refused a type changed in place
    const bad = { ...row.suggestions[0]!, id: 'badchange01', change: { op: 'change' as const, at: 0, question: { title: 'Name', type: 'date' as const, required: true } }, words: 'Change “Name” to Date “Name”, required' }
    store.update('w1', view.formId, { suggestions: [bad, ...row.suggestions] })
    const writes = carrier.calls.filter((c) => c.op === 'write').length
    await expect(call('work.msforms.review', { workspaceId: 'w1', formId: view.formId, accept: [bad.id, row.suggestions[0]!.id], reject: [] })).rejects.toThrow('It no longer waits. Nothing was written; the others still wait.')
    expect(carrier.calls.filter((c) => c.op === 'write').length).toBe(writes)
    expect(store.get('w1', view.formId)!.suggestions.map((x) => x.id)).toEqual([row.suggestions[0]!.id])
  })

  it("shows each branching rule under its item, and takes a thread's rule like any change: written under Agent writes, refused backward in one sentence", async () => {
    const view = await aForm({ mode: 'writes' })
    const list = [{ title: 'Role', type: 'choice' as const, options: ['Player', 'Staff'], required: false }, { title: 'Player', type: 'section' as const, required: false }, { title: 'Staff', type: 'section' as const, required: false }]
    carrier.forms.get(view.formId)!.questions = structuredClone(list)
    new MsformsStore(db).update('w1', view.formId, { questions: structuredClone(list) })
    const wrote = await tool('msform_edit', { form: view.formId, changes: [{ op: 'branch', question: 1, option: 'Staff', to: 3 }, { op: 'branch', question: 2, to: 'end' }] })
    expect(wrote.text).toContain('Written in Forms.')
    const read = await tool('msform_read', { form: view.formId })
    expect(read.text).toContain('1. Choice “Role” with Player, Staff\n   “Staff” → Section “Staff”\n2. Section “Player”\n   after this section → End of the form\n3. Section “Staff”')
    const back = await tool('msform_edit', { form: view.formId, changes: [{ op: 'branch', question: 3, to: 2 }] })
    expect(back).toMatchObject({ isError: true, text: expect.stringContaining('Forms branches forward only: “Player” comes before “Staff”.') })
  })

  it('refuses a section move Forms cannot make in one sentence, before anything waits or the page is touched', async () => {
    const view = await aForm()
    new MsformsStore(db).update('w1', view.formId, { questions: [{ title: 'Role', type: 'text', required: false }, { title: 'Player', type: 'section', required: false }, { title: 'Gamertag', type: 'text', required: false }, { title: 'Staff', type: 'section', required: false }] })
    const r = await tool('msform_edit', { form: view.formId, changes: [{ op: 'move', question: 4, to: 3 }] })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('“Staff” can go to place 1, 2 or 4')
    expect((await call<MsFormView>('work.msforms.get', { workspaceId: 'w1', formId: view.formId })).suggestions).toHaveLength(0)
  })

  it('a carrier stop is said in the answer with what was done', async () => {
    const view = await aForm({ mode: 'writes' })
    carrier.stopAt.write = 'Added 1 of 2 questions; the second, "Phone", did not show after Add. The form holds the first.'
    const r = await tool('msform_edit', {
      form: view.formId,
      changes: [
        { op: 'add', question: { title: 'Email', type: 'text', required: false } },
        { op: 'add', question: { title: 'Phone', type: 'text', required: false } }
      ]
    })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('Added 1 of 2 questions')
  })
})

describe('a dashboard reading a form', () => {
  it('reads counts through the reach check on the dashboard’s job, marked stale when the read was', async () => {
    const { msformSeries } = await import('./series')
    const view = await aForm({ state: 'collecting' })
    carrier.forms.get(view.formId)!.count = 2
    carrier.pullBytes = formsWorkbook(['Which night?', 'Anything else?'], madeUpAnswers(2, (i) => [i ? 'Tuesday' : 'Monday', '']))
    const mine = await msformSeries(work.ctx, { kind: 'model', caps: [], sessionId: 't1' }, { workspaceId: 'w1', formId: view.formId, range: 'option:Which night?' })
    expect(mine.cells.map((r) => r[0]!.v)).toEqual([1, 1])
    expect(mine.stale).toBe(false)
    await expect(msformSeries(work.ctx, { kind: 'model', caps: [], sessionId: 't2' }, { workspaceId: 'w1', formId: view.formId, range: 'count' })).rejects.toThrow("form's own job")
  })
})

describe('Work search and @', () => {
  const ask = (by: { kind: 'model' | 'local'; sessionId?: string }, text: string, workspaces = [{ id: 'w1', sector: 'purdue', name: 'Esports' }]) => {
    const notes: string[] = []
    return {
      notes,
      ask: { text, reach: { workspaces, chats: by.kind === 'local', sessionId: by.sessionId ?? null }, limit: 10, by: { ...by, caps: [] }, signal: new AbortController().signal, note: (q: { line: string }) => void notes.push(q.line) }
    }
  }

  it('finds forms by title and answers by a word, from memory alone, and says what is not read yet', async () => {
    const { msformSearch } = await import('./search')
    const view = await aForm({ state: 'collecting' })
    carrier.forms.get(view.formId)!.count = 2
    const before = ask({ kind: 'local' }, 'snacks')
    expect(await msformSearch.search(before.ask as never, work.ctx)).toEqual([])
    expect(before.notes).toEqual(['Answers to 1 form are not read yet.'])
    carrier.pullBytes = formsWorkbook(['Which night?', 'Anything else?'], madeUpAnswers(2, (i) => [i ? 'Tuesday' : 'Monday', i ? 'Bring snacks' : '']))
    await tool('msform_answers', { form: view.formId })
    const hits = await msformSearch.search(ask({ kind: 'local' }, 'snacks').ask as never, work.ctx)
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ title: 'Spring sign-up', snippet: 'Anything else?: Bring snacks', workspaceId: 'w1', open: { to: 'file', ref: { at: 'msform', formId: view.formId } } })
    expect((await msformSearch.search(ask({ kind: 'local' }, 'spring').ask as never, work.ctx)).map((h) => h.key)).toEqual([`msform:w1:${view.formId}`])
  })

  it('a Work Chat gets titles and no answers; another job’s thread gets nothing of this job', async () => {
    const { msformSearch } = await import('./search')
    const view = await aForm({ state: 'collecting' })
    carrier.forms.get(view.formId)!.count = 1
    carrier.pullBytes = formsWorkbook(['Which night?', 'Anything else?'], madeUpAnswers(1, () => ['Monday', 'Spring snacks']))
    await tool('msform_answers', { form: view.formId })
    const chat = await msformSearch.search(ask({ kind: 'model', sessionId: 'chat' }, 'spring').ask as never, work.ctx)
    expect(chat.map((h) => h.snippet ?? 'title')).toEqual(['title'])
    const other = await msformSearch.search(ask({ kind: 'model', sessionId: 't2' }, 'spring', [{ id: 'w1', sector: 'purdue', name: 'Esports' }]).ask as never, work.ctx)
    expect(other).toEqual([])
  })

  it('@ offers the job’s forms by title as chips of their own source, and none to a Work Chat', async () => {
    const { msformMentions } = await import('./search')
    const view = await aForm()
    const hits = await msformMentions.search('spring', { work: true, workspaceId: 'w1', sectors: ['purdue'], sessionId: 't1' }, work.ctx)
    expect(hits).toEqual([expect.objectContaining({ chip: { kind: 'msform', label: 'Spring sign-up', ref: { at: 'msform', host: 'env_test', workspaceId: 'w1', formId: view.formId, tenant: 'purdue0' } } })])
    expect(await msformMentions.search('spring', { work: true, workspaceId: null, sectors: 'all', sessionId: 'chat' }, work.ctx)).toEqual([])
  })

  it('a form whose library left reach gives Search no title and no cached answer, and @ no chip', async () => {
    const { msformMentions, msformSearch } = await import('./search')
    const view = await aForm({ state: 'collecting' })
    carrier.forms.get(view.formId)!.count = 1
    carrier.pullBytes = formsWorkbook(['Which night?', 'Anything else?'], madeUpAnswers(1, () => ['Monday', 'Spring snacks']))
    await tool('msform_answers', { form: view.formId })
    expect((await msformSearch.search(ask({ kind: 'local' }, 'snacks').ask as never, work.ctx)).length).toBe(1)
    // the synced library goes: the answers stay cached, but nothing of the form is said
    libs.list = []
    expect(await msformSearch.search(ask({ kind: 'local' }, 'snacks').ask as never, work.ctx)).toEqual([])
    expect(await msformSearch.search(ask({ kind: 'local' }, 'spring').ask as never, work.ctx)).toEqual([])
    expect(await msformMentions.search('spring', { work: true, workspaceId: 'w1', sectors: ['purdue'], sessionId: 't1' }, work.ctx)).toEqual([])
  })
})

describe('the review’s tool fixes', () => {
  it('a later end date on a form taking answers is held, not set', async () => {
    const view = await aForm({ state: 'collecting' })
    carrier.forms.get(view.formId)!.settings.endDate = '12/1/2026'
    await tool('msform_read', { form: view.formId })
    const r = await tool('msform_settings', { form: view.formId, endDate: '12/31/2026' })
    expect(r.text).toContain('Held')
    expect(carrier.forms.get(view.formId)!.settings.endDate).toBe('12/1/2026')
  })

  it('a read never makes a draft’s workbook: no pull for a draft but on his press', async () => {
    const view = await aForm()
    carrier.forms.get(view.formId)!.count = 1
    await tool('msform_answers', { form: view.formId })
    expect(carrier.calls.some((c) => c.op === 'pull')).toBe(false)
  })
})

describe("what a subagent's form call says it did (work/working.ts)", () => {
  const said = () =>
    (registry as unknown as { workingOf: (m: SessionMeta) => { things: { kind: string; effect: string }[] } | null }).workingOf(sessions.get('k1')!)?.things.map((t) => [t.kind, t.effect]) ?? []
  beforeEach(() => {
    scopes.set('k1', { workspaceId: 'w1', sector: 'purdue' })
    sessions.set('k1', { id: 'k1', parentId: 't1', provider: 'claude', workspaceId: 'w1', scope: 'work' } as SessionMeta)
  })

  it('reads the form, suggests a change under Agent suggests, and holds Collect responses', async () => {
    const view = await aForm()
    expect((await tool('msform_read', { form: view.formId }, 'k1')).isError).toBeFalsy()
    expect(said()).toEqual([['msform', 'read']])
    expect((await tool('msform_edit', { form: view.formId, changes: [{ op: 'remove', question: 2 }] }, 'k1')).isError).toBeFalsy()
    expect(said()).toEqual([['msform', 'suggest']])
    expect((await tool('msform_publish', { form: view.formId }, 'k1')).isError).toBeFalsy()
    expect(said()).toEqual([['msform', 'held']])
  })

  it('says nothing for a refused call or a listing', async () => {
    await aForm()
    expect((await tool('msform_read', { form: 'x'.repeat(24) }, 'k1')).isError).toBe(true)
    expect((await tool('msform_list', {}, 'k1')).isError).toBeFalsy()
    expect(said()).toEqual([])
  })
})
