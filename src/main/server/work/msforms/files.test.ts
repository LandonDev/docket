import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ClientRequestSchema } from '@shared/contract'
import type { FilesOpened, FilesTabs } from '@shared/contract-work-files'
import { filesPaneOf } from '@shared/work/canvas'
import type { Caller } from '../modules'
import { closeFilesState } from '../files/handle'
import { files } from '../files/index'
import { librariesHere } from '../files/places/libraries'
import { at, makeRig, thread, window, WS, type Rig } from '../files/testkit'
import { forms } from '../forms/index'
import { ensureFormsTables, FormsStore } from '../forms/store'
import { msforms } from './index'
import { NOT_THIS_JOB } from './reach'
import { ensureMsformsTables, MsformsStore } from './store'
import { FORM_A } from './testing'
import { FORMS_WORKBOOK_MOVE } from './workbook'

/**
 * A form in a tab of the Files place: New → TempCode form makes our draft in the
 * workspace's Files pane, and a Microsoft form opens by its own source after the
 * one reach check.
 */

let rig: Rig
beforeEach(() => {
  rig = makeRig()
  ensureFormsTables(rig.db)
  ensureMsformsTables(rig.db)
})
afterEach(() => {
  closeFilesState(rig.db)
  rig.close()
})

async function call<T>(module: typeof files, method: string, params: Record<string, unknown>, by: Caller = window): Promise<T> {
  const req = ClientRequestSchema.parse({ id: '1', method, params: { workspaceId: WS, ...params } })
  const out = await module.handle!(req, rig.ctx, by)
  if (!out.handled) throw new Error(`${method} was not handled`)
  return out.result as T
}

describe('New → TempCode form', () => {
  it('makes an empty draft in the Files pane and opens it in a tab of its own', async () => {
    const made = await call<FilesTabs & { tabId: string; itemId: string }>(forms, 'work.forms.make', {})
    const tab = made.tabs.find((t) => t.id === made.tabId)!
    expect(tab).toMatchObject({ kind: 'file', name: 'Untitled form', itemId: made.itemId })
    const item = rig.ctx.canvas.get(made.itemId)!
    expect(item).toMatchObject({ kind: 'form', sessionId: filesPaneOf(WS) })
    expect(new FormsStore(rig.db).get(made.itemId)).toMatchObject({ state: 'draft', body: { title: 'Untitled form', questions: [] } })
    // Two makes are two drafts.
    const again = await call<{ tabId: string }>(forms, 'work.forms.make', {})
    expect(again.tabId).not.toBe(made.tabId)
  })

  it('is listed in the Forms view, and a thread may not make one', async () => {
    const made = await call<{ itemId: string }>(forms, 'work.forms.make', {})
    expect(await call(forms, 'work.forms.list', {})).toEqual([expect.objectContaining({ kind: 'ours', id: made.itemId, title: 'Untitled form', state: 'draft' })])
    await expect(call(forms, 'work.forms.make', {}, thread())).rejects.toThrow('Only the owner')
  })
})

describe('a Microsoft form in a tab', () => {
  const store = () => new MsformsStore(rig.db)
  const keep = (workspaceId = WS) => {
    const library = librariesHere(rig.ctx)[0]!
    return store().create({ workspaceId, formId: FORM_A, tenant: 'purdue0', sector: 'purdue', title: 'Spring sign-up', folder: { libraryId: library.id, path: 'General', siteUrl: 'https://purdue0.sharepoint.com/sites/Esports' }, madeBy: 'owner' })
  }
  const ref = { at: 'msform', host: 'env_test', workspaceId: WS, formId: FORM_A, tenant: 'purdue0' }

  it('opens by its source, once: opening it again answers its tab', async () => {
    void msforms
    keep()
    const opened = await call<FilesOpened>(files, 'work.files.open', { ref })
    expect(opened.item).toMatchObject({ kind: 'msform', title: 'Spring sign-up', source: { at: 'msform', formId: FORM_A, workspaceId: WS } })
    const again = await call<FilesOpened>(files, 'work.files.open', { ref })
    expect(again.tabId).toBe(opened.tabId)
  })

  it("refuses a form that is not this job's", async () => {
    keep('w2')
    await expect(call(files, 'work.files.open', { ref })).rejects.toThrow('not in this job')
    await expect(call(files, 'work.files.open', { ref }, thread())).rejects.toThrow()
    keep()
    await expect(call(files, 'work.files.open', { ref }, { kind: 'model', caps: [], sessionId: 'chat' })).rejects.toThrow()
    void NOT_THIS_JOB
  })
})

describe('a Microsoft form beside a chat (work.files.toThread)', () => {
  const ref = { at: 'msform', host: 'env_test', workspaceId: WS, formId: FORM_A, tenant: 'purdue0' }
  const keep = () => {
    const library = librariesHere(rig.ctx)[0]!
    return new MsformsStore(rig.db).create({ workspaceId: WS, formId: FORM_A, tenant: 'purdue0', sector: 'purdue', title: 'Spring sign-up', folder: { libraryId: library.id, path: 'General', siteUrl: 'https://purdue0.sharepoint.com/sites/Esports' }, madeBy: 'owner' })
  }

  it("opens in the thread's own pane as the same msform item the Forms view opens, once, and makes no tab", async () => {
    void msforms
    keep()
    const { item } = await call<{ item: { id: string; sessionId: string; kind: string; title: string; source: unknown } }>(files, 'work.files.toThread', { sessionId: 't1', ref })
    expect(item).toMatchObject({ sessionId: 't1', kind: 'msform', title: 'Spring sign-up', source: { at: 'msform', formId: FORM_A, workspaceId: WS, tenant: 'purdue0' } })
    // Closed and asked again: the same item, open again.
    rig.canvas.close(item.id)
    const again = await call<{ item: { id: string; state: string } }>(files, 'work.files.toThread', { sessionId: 't1', ref })
    expect(again.item).toMatchObject({ id: item.id, state: 'open' })
    expect(rig.canvas.list('t1').map((i) => i.id)).toEqual([item.id])
    expect((await call<FilesTabs>(files, 'work.files.tabs', {})).tabs.filter((t) => t.kind === 'file')).toEqual([])
  })

  it("refuses a form of no record, and a thread of another job", async () => {
    void msforms
    await expect(call(files, 'work.files.toThread', { sessionId: 't1', ref })).rejects.toThrow()
    keep()
    await expect(call(files, 'work.files.toThread', { sessionId: 't2', ref })).rejects.toThrow()
    expect(rig.canvas.list('t1')).toEqual([])
  })
})

describe("a form's results workbook in Files", () => {
  it('is never moved by Files, inside its library or out of it; the form moves it', async () => {
    void msforms
    const library = librariesHere(rig.ctx).find((l) => l.path === rig.team)!
    new MsformsStore(rig.db).create({
      workspaceId: WS,
      formId: FORM_A,
      tenant: 'purdue0',
      sector: 'purdue',
      title: 'Spring sign-up',
      folder: { libraryId: library.id, path: 'General', siteUrl: 'https://purdue0.sharepoint.com/sites/Esports' },
      workbook: { libraryId: library.id, path: 'General/Spring sign-up.xlsx', siteUrl: 'https://purdue0.sharepoint.com/sites/Esports', uniqueId: 'fce429aa-7efc-4bac-93c5-6219e85183f4', parentId: 'p', name: 'Spring sign-up.xlsx' },
      madeBy: 'owner'
    })
    const book = join(rig.team, 'General', 'Spring sign-up.xlsx')
    writeFileSync(book, 'answers')
    const move = (refs: unknown[], to: unknown) => call<{ entries: { name: string }[]; refused: { name: string; text: string }[] }>(files, 'work.files.move', { refs, to, op: `op-${Math.random().toString(36).slice(2, 10)}`, asked: true })
    const done = await move([at(book), at(join(rig.team, 'General', 'Plan.docx'))], at(join(rig.team, 'General', 'Budgets')))
    // A refusal carries the file's index in the ordered call (Work's one-name-per-file rule): the first ref.
    expect(done.refused).toEqual([{ name: 'Spring sign-up.xlsx', text: FORMS_WORKBOOK_MOVE, i: 0 }])
    expect(done.entries.map((e) => e.name)).toEqual(['Plan.docx'])
    expect(existsSync(book)).toBe(true)
    // into another place (a copy, then the original to the bin) it is refused the same way
    const across = await move([at(book)], at(rig.mine)).catch((e: Error) => ({ entries: [], refused: [{ name: 'x', text: e.message }] }))
    expect(across.refused.map((r) => r.text)).toEqual([FORMS_WORKBOOK_MOVE])
    expect(existsSync(book)).toBe(true)
  })
})
