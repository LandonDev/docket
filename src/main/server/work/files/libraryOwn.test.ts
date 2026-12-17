import { readFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FileDocStore, fileDocName } from 'work-kit/collab-server'
import { ClientRequestSchema } from '@shared/contract'
import type { FileDone, FilesOpened } from '@shared/contract-work-files'
import { boundToFile } from '../docs/fileBound'
import { othersOpen, targetOf } from '../docs/target'
import { ensureDocUid } from '../guests/fileIdent'
import type { Caller } from '../modules'
import { heldOf } from '../sheets/held'
import { tcsheetRev, TcsheetBackend } from '../sheets/host/backends'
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
