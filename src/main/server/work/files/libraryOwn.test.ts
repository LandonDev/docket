import { copyFileSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Y from 'yjs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FileDocStore, fileDocName, TCDOC_STATE } from 'work-kit/collab-server'
import { ClientRequestSchema } from '@shared/contract'
import type { FileDone, FilesOpened } from '@shared/contract-work-files'
import { boundToFile } from '../docs/fileBound'
import { othersOpen, targetOf } from '../docs/target'
import { ensureDocUid } from '../guests/fileIdent'
import type { Caller } from '../modules'
import { heldOf } from '../sheets/held'
import { tcsheetRev, TcsheetBackend } from '../sheets/host/backends'
import { readEntry, readZip } from '../sheets/patch/zip'
import { closeFilesState } from './handle'
import { sharedOf } from './policy'
import { files } from './index'
import { at, HOST, makeRig, window, WS, type Rig } from './testkit'
import { setSystemBin } from './trash'

/**
 * Docket's own document and sheet made in a Teams library (docs/agents/work-files.md "New"): each opens as the file it
 * is, saves where it lies, never over what OneDrive put there, and its tab follows a rename and a move.
 */

let rig: Rig
let ops = 0
beforeEach(() => {
  rig = makeRig()
})
afterEach(() => {
  setSystemBin(null)
  closeFilesState(rig.db)
  rig.close()
})

async function call<T = FileDone>(method: string, params: Record<string, unknown>, by: Caller = window): Promise<T> {
  const req = ClientRequestSchema.parse({ id: '1', method, params: { workspaceId: WS, ...params } })
  const out = await files.handle!(req, rig.ctx, by)
  if (!out.handled) throw new Error(`${method} was not handled`)
  return out.result as T
}
const op = (): string => `op-own-${++ops}`
const general = (...p: string[]) => join(rig.team, 'General', ...p)
const make = async (kind: 'document' | 'sheet', form: 'tcdoc' | 'tcsheet', name: string): Promise<string> => {
  await call('work.files.make', { at: at(general()), kind, form, name, op: op() })
  return general(`${name}.${form}`)
}
const open = (path: string) => call<FilesOpened>('work.files.open', { ref: at(path) })

const away = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'tc-other-computer-'))
  awayDirs.push(dir)
  return dir
}
const awayDirs: string[] = []
afterEach(() => {
  for (const d of awayDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
/** OneDrive bringing one computer's file to the other: a new file renamed over the path. */
const synced = (from: string, to: string): void => {
  copyFileSync(from, `${to}.sync`)
  renameSync(`${to}.sync`, to)
}
const text = { markdown: '', html: '' } as never
const typed = (doc: Y.Doc, said: string): Uint8Array => {
  doc.getText('body').insert(0, said)
  return Y.encodeStateAsUpdate(doc)
}
/** The live document a computer opens from the file: its state as it lies. */
const openedFrom = (path: string): Y.Doc => {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, readEntry(readZip(new Uint8Array(readFileSync(path))), TCDOC_STATE))
  return doc
}
const wordsIn = (path: string): string => openedFrom(path).getText('body').toString()

describe("Docket's own document and sheet in a library", () => {
  it('opens each as the document or sheet it is, on the file where it lies, never a copy', async () => {
    const doc = await make('document', 'tcdoc', 'Run of show')
    const sheet = await make('sheet', 'tcsheet', 'Budget')
    const d = await open(doc)
    expect(d.item).toMatchObject({ kind: 'document', source: { at: 'file', host: HOST, path: doc } })
    const s = await open(sheet)
    expect(s.item).toMatchObject({ kind: 'sheet', source: { at: 'file', host: HOST, path: sheet } })
    // The grid's store is the file itself, and the documents service's the file's own path.
    expect(heldOf(s.item!, rig.dataDir)).toEqual({ at: 'service', ref: { tcsheet: sheet } })
    const target = await targetOf(rig.ctx, window, 'work.docs.open', d.item!.source)
    expect(target).toMatchObject({ at: 'file', path: doc })
    // Others open it: an agent's idea there waits as a suggestion for his accept.
    expect(othersOpen(rig.ctx, target, null)).toBe(true)
  })

  it('is shared where it lives: a guest link refuses it as a file others open, before where guests can reach', async () => {
    // links.ts `resolve` refuses on `sharedOf` ahead of the box-only rule, so a Mac's library says the same line.
    for (const path of [await make('document', 'tcdoc', 'Run of show'), await make('sheet', 'tcsheet', 'Budget')]) expect(sharedOf(rig.ctx, at(path))).toBe(true)
    expect(sharedOf(rig.ctx, at(join(rig.folder, 'Notes.tcdoc')))).toBe(false)
  })

  it('saves the sheet in place, and writes nothing over a workbook OneDrive put at its path', async () => {
    const path = await make('sheet', 'tcsheet', 'Budget')
    const sheet = new TcsheetBackend(path)
    const { rev } = await sheet.load()
    expect(await sheet.append(rev, [{ by: 'owner', mutations: [] }])).toEqual({ rev: rev + 1 })
    expect(tcsheetRev(path)).toBe(rev + 1)
    TcsheetBackend.create(general('incoming.tcsheet'), 'Budget, theirs')
    renameSync(general('incoming.tcsheet'), path)
    const theirs = readFileSync(path)
    await expect(sheet.append(rev + 1, [{ by: 'owner', mutations: [] }])).rejects.toThrow('changed on disk since this sheet was opened')
    expect(readFileSync(path).equals(theirs)).toBe(true)
  })

  it('saves the document in place, and stores nothing over another document OneDrive put at its path', async () => {
    const path = await make('document', 'tcdoc', 'Run of show')
    ensureDocUid(path)
    const blank = readFileSync(path)
    const store = boundToFile(new FileDocStore())
    await store.load(fileDocName(path), { path })
    await store.store(fileDocName(path), new Uint8Array([0, 0]), { markdown: 'Doors at six', html: '' } as never, { path })
    expect(readFileSync(path).equals(blank)).toBe(false)
    // A co-author's own document synced over it: another file's id, so the open one stores nothing there.
    await new FileDocStore().store(fileDocName(general('incoming.tcdoc')), new Uint8Array([0, 0]), { markdown: 'Theirs', html: '' } as never, { path: general('incoming.tcdoc') })
    ensureDocUid(general('incoming.tcdoc'))
    renameSync(general('incoming.tcdoc'), path)
    const theirs = readFileSync(path)
    await expect(store.store(fileDocName(path), new Uint8Array([0, 0]), { markdown: 'Mine', html: '' } as never, { path })).rejects.toThrow(/not found/)
    expect(readFileSync(path).equals(theirs)).toBe(true)
  })

  it('two of his computers on one document: each takes in the other\'s edits, and both stand in the file', async () => {
    const path = await make('document', 'tcdoc', 'Run of show')
    ensureDocUid(path)
    // His other computer holds its own copy of the library, kept in step by OneDrive.
    const there = join(away(), 'Run of show.tcdoc')
    copyFileSync(path, there)
    const [here, other] = [boundToFile(new FileDocStore()), boundToFile(new FileDocStore())]
    await here.load(fileDocName(path), { path })
    await other.load(fileDocName(there), { path: there })
    const [mine, theirs] = [openedFrom(path), openedFrom(there)]
    // Each saves its own edit; OneDrive carries the other computer's in.
    await other.store(fileDocName(there), typed(theirs, 'Bar at seven. '), text, { path: there })
    synced(there, path)
    const got = await here.store(fileDocName(path), typed(mine, 'Doors at six. '), text, { path })
    expect(got).toMatchObject({ merge: expect.any(Uint8Array) })
    Y.applyUpdate(mine, (got as { merge: Uint8Array }).merge)
    await here.store(fileDocName(path), Y.encodeStateAsUpdate(mine), text, { path })
    // And back: the other computer takes this one's in at its next save.
    synced(path, there)
    const back = await other.store(fileDocName(there), typed(theirs, 'Coats at the door. '), text, { path: there })
    expect(back).toMatchObject({ merge: expect.any(Uint8Array) })
    Y.applyUpdate(theirs, (back as { merge: Uint8Array }).merge)
    await other.store(fileDocName(there), Y.encodeStateAsUpdate(theirs), text, { path: there })
    for (const said of ['Doors at six.', 'Bar at seven.', 'Coats at the door.']) expect(wordsIn(there)).toContain(said)
  })

  it('two of his computers on one sheet: a file with more of the same ops is taken in, one that parted from it stops', async () => {
    const path = await make('sheet', 'tcsheet', 'Budget')
    const there = join(away(), 'Budget.tcsheet')
    copyFileSync(path, there)
    const [here, other] = [new TcsheetBackend(path), new TcsheetBackend(there)]
    const { rev } = await here.load()
    await other.load()
    expect(await other.append(rev, [{ by: 'owner@other', mutations: [] }])).toEqual({ rev: rev + 1 })
    synced(there, path)
    // Its op comes in as the host catches up, and an append at the old revision is told it is behind.
    expect(await here.opsAfter(rev)).toEqual([expect.objectContaining({ rev: rev + 1, by: 'owner@other' })])
    expect(await here.append(rev, [{ by: 'owner', mutations: [] }])).toEqual({ stale: rev + 1 })
    expect(await here.append(rev + 1, [{ by: 'owner', mutations: [] }])).toEqual({ rev: rev + 2 })
    synced(path, there)
    expect(await other.opsAfter(rev + 1)).toEqual([expect.objectContaining({ rev: rev + 2, by: 'owner' })])
    // Both append at the same revision: the files part, and the one OneDrive brings in is never written over.
    expect(await other.append(rev + 2, [{ by: 'owner@other', mutations: [] }])).toEqual({ rev: rev + 3 })
    expect(await here.append(rev + 2, [{ by: 'owner', mutations: [] }])).toEqual({ rev: rev + 3 })
    synced(there, path)
    const theirs = readFileSync(path)
    await expect(here.append(rev + 3, [{ by: 'owner', mutations: [] }])).rejects.toThrow('changed on disk since this sheet was opened')
    expect(readFileSync(path).equals(theirs)).toBe(true)
  })

  it('carries its open tab through a rename in the channel and a move to another', async () => {
    const path = await make('document', 'tcdoc', 'Run of show')
    const { item } = await open(path)
    await call('work.files.rename', { ref: at(path), name: 'Run of show final.tcdoc', asked: true, op: op() })
    expect(rig.canvas.get(item!.id)!.source).toEqual(at(general('Run of show final.tcdoc')))
    // A move between channels is a copy, checked, then the file to the computer's own bin: one stands in here.
    setSystemBin({ put: async (path) => (rmSync(path), null) })
    await call('work.files.move', { refs: [at(general('Run of show final.tcdoc'))], to: at(join(rig.team, 'Events')), asked: true, op: op() })
    expect(rig.canvas.get(item!.id)).toMatchObject({ kind: 'document', source: at(join(rig.team, 'Events', 'Run of show final.tcdoc')) })
  })
})
