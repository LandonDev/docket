import { createHash } from 'node:crypto'
import { shiftMtime } from '../mtime.testkit'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PeerCallDropped } from '../../remote/peerCalls'
import { ClientRequestSchema, type ClientRequest } from '@shared/contract'
import type { CopyBack, FilesOpened, FilesTabs } from '@shared/contract-work-files'
import { canvasSourcePath, filesPaneOf } from '@shared/work'
import { copySavesBack, refKey } from '@shared/work/files'
import type { Caller } from '../modules'
import { copyCounts, copyDirOf, dropItemCopies, filesHandle as officeHandle } from '../office/files/handle'
import { setCloudDir, setCopyAllowed } from '../office/files/library'
import { copiesInFlight, copiesLeft, copyRecord, copySaved, copyTiming, ownCopyFolders, retryWaiting, sendBack, settleCopies } from './copies'
import { closeFilesState, filesHandle, filesState, itemsGone } from './handle'
import { forgetLibraries } from './places/libraries'
import { NEEDS_PRESS, NOT_REACHED, NotReachable, setThreadsMayWrite, sharedOf } from './policy'
import { fileWritten, onFileSaved, saveFile, versionWord, workingOn } from './save'
import { approver, HOST, makeRig, phone, reader, thread, window, WS, type Rig } from './testkit'
import { versionOf, withFileLocks, writeSeams } from './write'
import { startFileAutosaves } from './autosave'
import type { DocRevision } from '../service/wire'
import { adoptWordCopies, autosaveWords, saysSame, wordFollowed, wordImportPlace, wordRow, wordsLeft, wordTiming } from './word'
import { bodyOf } from './body'
import { stayFollowed, staysLeft } from './copyStays'
import { cloudOf, forgetUploads, lookAll, setUploadReader, uploadTiming, uploadWrote } from './uploads'
import { wordStoreOf } from './wordStore'

// Save as Word writes the Work service's Word export; here a stand-in's bytes.
const exported = vi.hoisted(() => ({ data: null as Buffer | null, during: null as (() => void | Promise<void>) | null }))
vi.mock('../formats/exporter', () => ({
  exportDoc: async () => {
    const data = (exported.data ?? Buffer.from('word export')).toString('base64')
    await exported.during?.()
    return { name: 'Plan.docx', data, warnings: [] }
  }
}))

/**
 * A copy saves back (copies.ts): two hosts, the workspace's (`env_box`) and his Mac (`env_mac`) with a dummy Teams
 * library, joined by a stand-in of the host link that runs the Mac's own handlers for a peer, as `servePeerWork`
 * does, after the contract has read the call. Dummy files only.
 */

const MAC = 'env_mac'
const AS_PEER: Caller = { kind: 'remote', caps: ['read', 'operate'], peer: HOST }

let box: Rig
let mac: Rig
let far: { module: string; verb: string; args: Record<string, unknown> }[]
let macUp: boolean
let refuse: string | null
let hold: Promise<void> | null
/** each read of the Mac's file waits on this first, when set */
let readGate: (() => Promise<void>) | null
/** the next writeBack lands on the Mac and its answer is lost on the way back */
let loseReply: boolean | 'dropped'
/** the Mac answers its file's reads with no version, as a build before versions did */
let noVersion: boolean
/** the Mac is online and answers each writeBack with this sentence, as its door says it over the link */
let farSays: string | null
let offSaved: () => void

beforeEach(() => {
  box = makeRig()
  mac = makeRig()
  ;(mac.ctx as { host: string }).host = MAC
  setCloudDir((host) => (host === HOST ? box.cloud : host === MAC ? mac.cloud : join(box.base, 'no-cloud')))
  forgetLibraries(box.db)
  forgetLibraries(mac.db)
  setCopyAllowed(box.db, WS, true)
  setThreadsMayWrite(true)
  copyTiming.grace = 0
  far = []
  macUp = true
  refuse = null
  hold = null
  readGate = null
  loseReply = false
  noVersion = false
  farSays = null
  Object.assign(box.ctx, {
    peer(this: unknown, host: string) {
      return {
        async call(module: string, verb: string, args: Record<string, unknown>) {
          far.push({ module, verb, args })
          if (!macUp || host !== MAC) throw new Error(`host offline: ${host} has no live link to this host`)
          if (refuse) throw new Error(refuse)
          if (hold && verb === 'writeBack') await hold
          if (farSays && verb === 'writeBack') throw new Error(farSays)
          if (verb === 'filesRead') await readGate?.()
          const req = ClientRequestSchema.parse({ id: 'peer', method: `work.${module}.${verb}`, params: args }) as ClientRequest
          const out = module === 'office' ? await officeHandle(req, mac.ctx, AS_PEER, () => null) : await filesHandle(req, mac.ctx, AS_PEER)
          if (!out.handled) throw new Error(`${req.method} is not answered there`)
          if (loseReply && verb === 'writeBack') {
            const how = loseReply
            loseReply = false
            // The outgoing link closing with the call out (E R18-S1), or the deadline.
            if (how === 'dropped') throw new PeerCallDropped(MAC, 'Mac went offline: it closed the socket with the call out')
            throw new Error('No answer: timed out')
          }
          if (noVersion && verb === 'filesRead') {
            const { version: _, ...older } = out.result as { version?: string }
            return older
          }
          return out.result
        }
      }
    }
  })
  // The module's start does this (index.ts): a save through the door of a copy's path sends it.
  offSaved = onFileSaved((path) => copySaved(box.ctx, path))
})
afterEach(() => {
  forgetUploads()
  setUploadReader(null)
  offSaved()
  setThreadsMayWrite(false)
  copyTiming.grace = 3000
  closeFilesState(box.db)
  closeFilesState(mac.db)
  mac.close()
  box.close()
})

const call = async <T>(method: string, params: Record<string, unknown>, by: Caller = window): Promise<T> => {
  const out = await filesHandle({ id: '1', method, params: { workspaceId: WS, ...params } } as never, box.ctx, by)
  return (out as { result: T }).result
}
const settled = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.all(copiesInFlight())
}
const writes = (): number => far.filter((c) => c.verb === 'writeBack').length

/** A file of the Mac's team library opened in a Files tab here: its copy, its tab and its path on the Mac. */
async function openFar(name: string, bytes: string | Buffer) {
  const path = join(mac.team, 'General', name)
  writeFileSync(path, bytes)
  const opened = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path }, name })
  const copy = canvasSourcePath(opened.item!.source)!
  return { path, copy, tabId: opened.tabId!, item: opened.item! }
}
const backOf = async (tabId: string): Promise<CopyBack | undefined> => (await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === tabId)?.back
/** The sheet editor's save of the copy: its bytes through Files' one door, by the version it read. */
const editorSaves = async (copy: string, bytes: string): Promise<void> => {
  const got = await saveFile({ roots: [dirname(copy)] }, `file::${copy}`, copy, Buffer.from(bytes), versionWord(await versionOf(copy)))
  expect('version' in got).toBe(true)
}

describe('a copy is made with where its file lies', () => {
  it("keeps the file's host, path and version, read in one look with its bytes, and the copy is as shared as the file", async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'workbook one')
    const r = copyRecord(box.ctx, WS, MAC, path)!
    expect(r).toMatchObject({ host: MAC, path, vm: 0, kind: 'sheet', state: 'ok', closed: 0 })
    expect(r.version).toBe(versionWord(await versionOf(path)))
    expect(readFileSync(copy, 'utf8')).toBe('workbook one')
    // The Mac answered its bytes and their version together.
    expect(far.map((c) => `${c.module}.${c.verb}`)).toEqual(['office.filesRead'])
    expect(await backOf(tabId)).toEqual({ is: 'ok', writes: 0, held: 0 })
    // Every editor's hold for a shared file reads this: the copy, and a document made beside it.
    expect(sharedOf(box.ctx, { at: 'file', host: HOST, path: copy })).toBe(true)
    expect(sharedOf(box.ctx, { at: 'file', host: HOST, path: join(dirname(copy), 'Roster.tcdoc') })).toBe(true)
  })

  it('is made once when two windows open the file at once: the second is answered the first tab, never read over an edit it took', async () => {
    const path = join(mac.team, 'General', 'Roster.xlsx')
    writeFileSync(path, 'workbook one')
    const ref = { at: 'file', host: MAC, path }
    // The second read of the Mac is slow: the first window's tab opens, and takes an edit, before it could land.
    let reads = 0
    let land!: () => void
    const late = new Promise<void>((done) => (land = done))
    readGate = () => (++reads === 2 ? late : Promise.resolve())
    const first = call<FilesOpened>('work.files.open', { ref, name: 'Roster.xlsx' })
    const second = call<FilesOpened>('work.files.open', { ref, name: 'Roster.xlsx' })
    const one = await Promise.race([first, second])
    const copy = canvasSourcePath(one.item!.source)!
    await editorSaves(copy, 'workbook two')
    land()
    const both = await Promise.all([first, second])
    await settled()
    expect(both.map((o) => o.tabId)).toEqual([one.tabId, one.tabId])
    expect(readFileSync(copy, 'utf8')).toBe('workbook two')
    expect(readFileSync(path, 'utf8')).toBe('workbook two')
    expect(copyRecord(box.ctx, WS, MAC, path)).toMatchObject({ state: 'ok', writes: 1, held: 1 })
    expect(far.filter((c) => c.verb === 'filesRead')).toHaveLength(1)
  })

  it('is found by where its file lies when a library row and a chip name it by two keys: one tab, one copy, no second read', async () => {
    const path = join(mac.team, 'General', 'Roster.xlsx')
    writeFileSync(path, 'workbook one')
    const ref = { at: 'file', host: MAC, path }
    const row = await call<FilesOpened>('work.files.open', { ref, name: 'Roster.xlsx', key: 'teams:mac~staff:General/Roster.xlsx' })
    const copy = canvasSourcePath(row.item!.source)!
    macUp = false
    await editorSaves(copy, 'workbook two')
    await settled()
    // The chip names the file by its host and path alone.
    const chip = await call<FilesOpened>('work.files.open', { ref, name: 'Roster.xlsx' })
    expect(chip.tabId).toBe(row.tabId)
    expect((await call<FilesTabs>('work.files.tabs', {})).tabs.filter((t) => t.copyOf?.path === path)).toHaveLength(1)
    expect(readFileSync(copy, 'utf8')).toBe('workbook two')
    expect(far.filter((c) => c.verb === 'filesRead')).toHaveLength(1)
  })

  it("opens a file under its own address when another tab holds the row's key for another file, and that tab's copy keeps saving to its own file", async () => {
    // A merged library row: the Mac's file first, then the same row from another computer, under the one row key.
    const first = join(mac.team, 'General', 'Roster.xlsx')
    const second = join(mac.team, 'Events', 'Roster.xlsx')
    writeFileSync(first, 'workbook one')
    writeFileSync(second, 'workbook elsewhere')
    const row = 'teams:merged~staff:Roster.xlsx'
    const a = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path: first }, name: 'Roster.xlsx', key: row })
    const copyA = canvasSourcePath(a.item!.source)!
    macUp = false
    await editorSaves(copyA, 'workbook two')
    await settled()
    macUp = true
    const b = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path: second }, name: 'Roster.xlsx', key: row })
    expect(b.tabId).not.toBe(a.tabId)
    expect(canvasSourcePath(b.item!.source)).not.toBe(copyA)
    // The first tab still holds its copy, and its changes still wait for its own file.
    expect(readFileSync(copyA, 'utf8')).toBe('workbook two')
    expect(copyRecord(box.ctx, WS, MAC, first)).toMatchObject({ copy: realpathSync(copyA), state: 'away' })
    expect(copyRecord(box.ctx, WS, MAC, second)).toMatchObject({ state: 'ok' })
    const tabs = (await call<FilesTabs>('work.files.tabs', {})).tabs
    expect(tabs.find((t) => t.id === a.tabId)).toMatchObject({ key: row, copyOf: { host: MAC, path: first } })
    expect(tabs.find((t) => t.id === b.tabId)?.copyOf).toMatchObject({ host: MAC, path: second })
    // Opened again under the row's key, each answers its own tab.
    expect((await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path: second }, name: 'Roster.xlsx', key: row })).tabId).toBe(b.tabId)
    expect((await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path: first }, name: 'Roster.xlsx', key: row })).tabId).toBe(a.tabId)
  })

  it("never answers another file's tab for a key it holds: a far file whose own address is another tab's key, and a library row here whose key a copy's tab holds", async () => {
    const x = join(mac.team, 'General', 'Roster.xlsx')
    const y = join(mac.team, 'Events', 'Roster.xlsx')
    writeFileSync(x, 'workbook x')
    writeFileSync(y, 'workbook y')
    // X's tab is keyed by Y's own address (a caller's key): Y opens in a tab of its own, never X's.
    const tx = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path: x }, name: 'Roster.xlsx', key: refKey({ at: 'file', host: MAC, path: y }) })
    const ty = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path: y }, name: 'Roster.xlsx' })
    expect(ty.tabId).not.toBe(tx.tabId)
    const tabs = (await call<FilesTabs>('work.files.tabs', {})).tabs
    expect(tabs.find((t) => t.id === ty.tabId)?.copyOf).toMatchObject({ host: MAC, path: y })
    expect(tabs.find((t) => t.id === tx.tabId)?.copyOf).toMatchObject({ host: MAC, path: x })
    // A copy's tab holds this host's library row's key (one merged row): the file here opens as itself.
    const listed = await call<{ entries: { name: string; key: string }[] }>('work.files.list', { at: { at: 'file', host: HOST, path: join(box.team, 'General') } })
    const rowKey = listed.entries.find((e) => e.name === 'Spring budget.xlsx')!.key
    const far = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path: join(mac.team, 'General', 'Spring budget.xlsx') }, name: 'Spring budget.xlsx', key: rowKey })
    const here = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: HOST, path: join(box.team, 'General', 'Spring budget.xlsx') }, name: 'Spring budget.xlsx' })
    expect(here.tabId).not.toBe(far.tabId)
    expect((await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === here.tabId)?.copyOf).toBeUndefined()
  })

  it('keeps no record for a kind that edits no bytes of the copy: a document opens on a copy whose changes stay here', async () => {
    const { path, copy } = await openFar('Plan.docx', 'word')
    expect(copyRecord(box.ctx, WS, MAC, path)).toBeNull()
    expect(sharedOf(box.ctx, { at: 'file', host: HOST, path: copy })).toBe(false)
    expect(copySavesBack('document', 'Plan.docx')).toBe(false)
    expect(copySavesBack('sheet', 'Roster.xlsx')).toBe(true)
    expect(copySavesBack('sheet', 'Roster.csv')).toBe(false)
    expect(copySavesBack('slides', 'Deck.pptx')).toBe(true)
    expect(copySavesBack('file', 'Agenda.md')).toBe(true)
  })
})

describe('his save goes back to the file', () => {
  it("sends a save through the door to the Mac's file by its version, and the version moves", async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'workbook one')
    await editorSaves(copy, 'workbook two')
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('workbook two')
    const r = copyRecord(box.ctx, WS, MAC, path)!
    expect(r.version).toBe(versionWord(await versionOf(path)))
    expect(writes()).toBe(1)
    expect(far.at(-1)!.args).toMatchObject({ origin: { from: 'window' }, ref: { at: 'file', host: MAC, path } })
    const back = await backOf(tabId)
    expect(back?.is).toBe('ok')
    expect(back?.at).toBeGreaterThan(0)
  })

  it("sends what a kind wrote without the door when his window says it saved, and nothing when the bytes are the file's", async () => {
    const { path, copy, tabId } = await openFar('Kickoff.pptx', 'deck one')
    // The deck writes its file by a rename of its own: only the window's word sends it.
    writeFileSync(copy, 'deck two')
    expect(await call<CopyBack>('work.files.copyBack', { tabId })).toMatchObject({ is: 'ok' })
    expect(readFileSync(path, 'utf8')).toBe('deck two')
    expect(await call<CopyBack>('work.files.copyBack', { tabId })).toMatchObject({ is: 'ok' })
    expect(writes()).toBe(1)
  })

  it('keeps one send in flight, and sends the newest bytes once after it', async () => {
    const { path, copy } = await openFar('Roster.xlsx', 'v1')
    let open!: () => void
    hold = new Promise((r) => (open = r))
    await editorSaves(copy, 'v2')
    await editorSaves(copy, 'v3')
    await editorSaves(copy, 'v4')
    open()
    await settled()
    expect(writes()).toBe(2)
    expect(Buffer.from(far.filter((c) => c.verb === 'writeBack')[1]!.args.data as string, 'base64').toString()).toBe('v4')
    expect(readFileSync(path, 'utf8')).toBe('v4')
  })

  it('counts each write of the copy, and says the file holds one only once a send of it landed or the file is found to hold its bytes', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'v1')
    let open!: () => void
    hold = new Promise((r) => (open = r))
    await editorSaves(copy, 'v2')
    // The write is counted at once; the file does not hold it while its send is under way.
    expect(copyRecord(box.ctx, WS, MAC, path)).toMatchObject({ writes: 1, held: 0 })
    expect(await backOf(tabId)).toMatchObject({ writes: 1, held: 0 })
    open()
    await settled()
    const sent = await backOf(tabId)
    expect(sent).toMatchObject({ is: 'ok', writes: 1, held: 1 })
    expect(sent?.at).toBeGreaterThan(0)
    // A write that leaves the bytes the file holds is held by that look, and its time is the look's, not the older send's.
    await new Promise((r) => setTimeout(r, 5))
    await editorSaves(copy, 'v2')
    await settled()
    const same = await backOf(tabId)
    expect(same).toMatchObject({ is: 'ok', writes: 2, held: 2 })
    expect(same!.at!).toBeGreaterThan(sent!.at!)
    expect(writes()).toBe(1)
    expect(readFileSync(path, 'utf8')).toBe('v2')
  })

  it("leaves a write the file could not take unheld: the line can say it is not saved there", async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'ours')
    writeFileSync(path, 'theirs')
    await editorSaves(copy, 'mine')
    await settled()
    expect(await backOf(tabId)).toMatchObject({ is: 'changed', writes: 1, held: 0 })
  })

  it("writes the file kind's text to the copy through the door, which sends it on", async () => {
    const { path, copy, tabId, item } = await openFar('Agenda.md', '# Agenda')
    const read = await call<{ version: string; locked?: string }>('work.files.read', { ref: item.source, itemId: item.id, offset: 0, length: 1000 })
    expect(read.locked).toBeUndefined()
    const saved = await call<{ version: string }>('work.files.write', { ref: item.source, text: '# Agenda\n- doors', version: read.version })
    expect(saved.version).toBeDefined()
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('# Agenda\n- doors')
    expect(readFileSync(copy, 'utf8')).toBe('# Agenda\n- doors')
    expect((await backOf(tabId))?.is).toBe('ok')
  })
})

describe('a file renamed or moved on its computer while its copy is open', () => {
  it("follows it once his window says where it went: his next edit reaches the renamed file, no \"(mine)\" file is made, and the renamed row opens the same tab", async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    // His window renamed it through the Mac's own door (the Mac's verbs), then tells the workspace's host.
    const renamed = join(dirname(path), 'Roster 2026.xlsx')
    const done = (await filesHandle({ id: 'r', method: 'work.files.rename', params: { workspaceId: WS, ref: { at: 'file', host: MAC, path }, name: 'Roster 2026.xlsx', op: 'op-r' } } as never, mac.ctx, window)) as { result: { entries: { ref: unknown }[] } }
    expect(done.result.entries[0]!.ref).toEqual({ at: 'file', host: MAC, path: renamed })
    await call('work.files.copiesMoved', { moves: [{ from: { at: 'file', host: MAC, path }, to: { at: 'file', host: MAC, path: renamed } }] })
    expect((await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === tabId)).toMatchObject({ name: 'Roster 2026.xlsx', copyOf: { host: MAC, path: renamed } })
    await editorSaves(copy, 'two')
    await settled()
    expect(readFileSync(renamed, 'utf8')).toBe('two')
    expect(readdirSync(dirname(path)).filter((n) => n.includes('(mine)'))).toEqual([])
    expect(await backOf(tabId)).toMatchObject({ is: 'ok', writes: 1, held: 1 })
    const again = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path: renamed }, name: 'Roster 2026.xlsx' })
    expect(again.tabId).toBe(tabId)
  })

  it('a send on its way when the file is renamed is sent again to the new name, never called gone', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    let open!: () => void
    hold = new Promise((r) => (open = r))
    await editorSaves(copy, 'two')
    // The send to the old name waits on the link; meanwhile the file is renamed on the Mac and the copy follows it.
    const renamed = join(dirname(path), 'Roster 2026.xlsx')
    await filesHandle({ id: 'r', method: 'work.files.rename', params: { workspaceId: WS, ref: { at: 'file', host: MAC, path }, name: 'Roster 2026.xlsx', op: 'op-r2' } } as never, mac.ctx, window)
    await call('work.files.copiesMoved', { moves: [{ from: { at: 'file', host: MAC, path }, to: { at: 'file', host: MAC, path: renamed } }] })
    hold = null
    open()
    await settled()
    expect(readFileSync(renamed, 'utf8')).toBe('two')
    expect(await backOf(tabId)).toMatchObject({ is: 'ok', writes: 1, held: 1 })
  })

  it("a closed copy whose follow never came reaches the renamed file: its computer says where it went, and nothing is made at the old name", async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    macUp = false
    await editorSaves(copy, 'two')
    await settled()
    await call('work.files.tabClose', { tabId })
    // Renamed on the Mac; the window's word of it to this host is lost on the way.
    const renamed = join(dirname(path), 'Roster 2026.xlsx')
    await filesHandle({ id: 'r', method: 'work.files.rename', params: { workspaceId: WS, ref: { at: 'file', host: MAC, path }, name: 'Roster 2026.xlsx', op: 'op-r3' } } as never, mac.ctx, window)
    macUp = true
    retryWaiting(box.ctx, [MAC])
    await settled()
    expect(readFileSync(renamed, 'utf8')).toBe('two')
    expect(existsSync(path)).toBe(false)
    expect(readdirSync(dirname(path)).filter((n) => n.includes('(mine)'))).toEqual([])
    // It held his last write, so the closed copy went.
    expect(copyRecord(box.ctx, WS, MAC, path)).toBeNull()
    expect(copyRecord(box.ctx, WS, MAC, renamed)).toBeNull()
  })

  it('a file of the same bytes put at the old name since never takes the moved copy\'s edits', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    const was = statSync(path)
    macUp = false
    await editorSaves(copy, 'two')
    await settled()
    await call('work.files.tabClose', { tabId })
    const renamed = join(dirname(path), 'Roster 2026.xlsx')
    await filesHandle({ id: 'r', method: 'work.files.rename', params: { workspaceId: WS, ref: { at: 'file', host: MAC, path }, name: 'Roster 2026.xlsx', op: 'op-r4' } } as never, mac.ctx, window)
    // Another file at the old name: the same bytes, even the same change time, so the same version word.
    writeFileSync(path, 'one')
    utimesSync(path, was.atime, was.mtime)
    macUp = true
    retryWaiting(box.ctx, [MAC])
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('one')
    expect(readFileSync(renamed, 'utf8')).toBe('two')
  })

  it('a move of two files of one name from two folders re-points neither copy to the other\'s file', async () => {
    const a = await openFar('Plan.xlsx', 'a')
    const otherDir = join(mac.team, 'Events')
    mkdirSync(otherDir, { recursive: true })
    const bPath = join(otherDir, 'Plan.xlsx')
    writeFileSync(bPath, 'b')
    const b = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path: bPath }, name: 'Plan.xlsx' })
    // A pair that names a path another of the workspace's copies already holds leaves both as they were.
    await call('work.files.copiesMoved', { moves: [{ from: { at: 'file', host: MAC, path: bPath }, to: { at: 'file', host: MAC, path: a.path } }] })
    expect(copyRecord(box.ctx, WS, MAC, a.path)).not.toBeNull()
    expect(copyRecord(box.ctx, WS, MAC, bPath)).not.toBeNull()
    expect((await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === b.tabId)?.copyOf?.path).toBe(bPath)
  })

  it("is re-pointed only by his own act, and never for a file of this host or a pair across two hosts", async () => {
    const { path } = await openFar('Roster.xlsx', 'one')
    const moves = [{ from: { at: 'file', host: MAC, path }, to: { at: 'file', host: MAC, path: `${path}.x` } }]
    await expect(call('work.files.copiesMoved', { moves }, thread('t1'))).rejects.toThrow('files_* tools')
    await expect(call('work.files.copiesMoved', { moves }, phone)).rejects.toThrow('this key may not change it')
    await expect(call('work.files.copiesMoved', { moves }, reader)).rejects.toThrow('this key may not change it')
    await call('work.files.copiesMoved', { moves: [{ from: { at: 'file', host: MAC, path }, to: { at: 'file', host: HOST, path: `${path}.x` } }] })
    expect(copyRecord(box.ctx, WS, MAC, path)).not.toBeNull()
  })
})

describe('a file that changed on its computer', () => {
  it('is never written over: the line says it changed, Reload takes theirs, Keep Both saves his beside it', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'ours')
    writeFileSync(path, 'theirs, longer')
    await editorSaves(copy, 'mine')
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('theirs, longer')
    expect((await backOf(tabId))?.is).toBe('changed')
    // Nothing more is sent over it until he chooses.
    await call('work.files.copyBack', { tabId })
    expect(writes()).toBe(1)

    // Keep Both: his bytes beside the file under the keep-both name, through the same door there; the tab shows that file.
    const kept = await call<FilesTabs>('work.files.copyKeep', { tabId })
    const mine = join(mac.team, 'General', 'Roster (mine).xlsx')
    expect(readFileSync(mine, 'utf8')).toBe('mine')
    expect(readFileSync(path, 'utf8')).toBe('theirs, longer')
    const tab = kept.tabs.find((t) => t.id === tabId)!
    expect(tab).toMatchObject({ name: 'Roster (mine).xlsx', copyOf: { host: MAC, path: mine }, back: { is: 'ok' } })
    expect(box.canvas.get(tab.itemId!)!.title).toBe('Roster (mine).xlsx')
    // A save after it goes to the new file.
    await editorSaves(copy, 'mine, again')
    await settled()
    expect(readFileSync(mine, 'utf8')).toBe('mine, again')
  })

  it("Keep Both takes the version of the file it made from the make's own receipt: a colleague's save just after is a change made there, never written over", async () => {
    const { path, copy, tabId } = await openFar('Agenda.xlsx', 'ours')
    writeFileSync(path, 'theirs')
    await editorSaves(copy, 'mine')
    await settled()
    writeSeams.afterMake = (to) => {
      delete writeSeams.afterMake
      writeFileSync(to, 'a colleague saved')
    }
    try {
      await call('work.files.copyKeep', { tabId })
    } finally {
      delete writeSeams.afterMake
    }
    const mine = join(mac.team, 'General', 'Agenda (mine).xlsx')
    await editorSaves(copy, 'mine, again')
    await settled()
    expect(readFileSync(mine, 'utf8')).toBe('a colleague saved')
    expect((await backOf(tabId))?.is).toBe('changed')
  })

  it("Keep Both of a recovered text draft keeps its words beside the file there, and the tab stays on the file", async () => {
    const { path, copy, tabId } = await openFar('Notes.md', 'ours')
    // Another window saved the copy since the draft was made: the draft's own bytes go beside the file, by its holder.
    await editorSaves(copy, 'another window')
    await settled()
    const got = await call<{ copy: { name: string } }>('work.files.write', { ref: { at: 'file', host: HOST, path: copy }, text: 'my draft', version: 'an old version', copy: true })
    expect(got.copy.name).toBe('Notes (mine).md')
    expect(readFileSync(join(mac.team, 'General', 'Notes (mine).md'), 'utf8')).toBe('my draft')
    expect(readFileSync(path, 'utf8')).toBe('another window')
    expect((await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === tabId)).toMatchObject({ name: 'Notes.md', copyOf: { host: MAC, path } })
  })

  it('Reload reads the file into the copy and drops what was not sent', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'ours')
    writeFileSync(path, 'theirs')
    await editorSaves(copy, 'mine')
    await settled()
    await call('work.files.copyReload', { tabId })
    expect(readFileSync(copy, 'utf8')).toBe('theirs')
    expect(copyRecord(box.ctx, WS, MAC, path)).toMatchObject({ state: 'ok', version: versionWord(await versionOf(path)) })
    // The write that was dropped is no longer owed: the file holds the copy as read again, and nothing is said saved.
    expect(await backOf(tabId)).toEqual({ is: 'ok', writes: 1, held: 1 })
  })

  it("Reload after Keep Both reads the file the tab now shows into the copy its item names, in the tab's one folder", async () => {
    const { copy, tabId, item } = await openFar('Roster.xlsx', 'ours')
    writeFileSync(join(mac.team, 'General', 'Roster.xlsx'), 'theirs')
    await editorSaves(copy, 'mine')
    await settled()
    await call('work.files.copyKeep', { tabId })
    const mine = join(mac.team, 'General', 'Roster (mine).xlsx')
    writeFileSync(mine, 'mine, changed on mac')
    await editorSaves(copy, 'his unsent change')
    await settled()
    expect((await backOf(tabId))?.is).toBe('changed')
    await call('work.files.copyReload', { tabId })
    // The item the tab shows still names its copy, and that copy holds the Mac's file now.
    const shown = box.canvas.get((await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === tabId)!.itemId!)!
    expect(canvasSourcePath(shown.source)).toBe(copy)
    expect(item.id).toBe(shown.id)
    expect(readFileSync(copy, 'utf8')).toBe('mine, changed on mac')
    expect(copyRecord(box.ctx, WS, MAC, mine)).toMatchObject({ copy, state: 'ok', version: versionWord(await versionOf(mine)) })
    expect(await backOf(tabId)).toEqual({ is: 'ok', writes: 2, held: 2 })
    // One folder for the tab: no other was made beside it.
    expect(readdirSync(copyDirOf(box.dataDir, filesPaneOf(WS)))).toEqual([basename(dirname(copy))])
  })

  it('a file gone there is said as gone, and nothing is made under its old name', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'ours')
    const { rmSync } = await import('node:fs')
    rmSync(path)
    await editorSaves(copy, 'mine')
    await settled()
    expect(existsSync(path)).toBe(false)
    expect((await backOf(tabId))?.is).toBe('gone')
  })
})

describe('the other computer not answering, or refusing', () => {
  it('waits here when the Mac does not answer, and is sent when its link is back', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    macUp = false
    await editorSaves(copy, 'two')
    await settled()
    expect((await backOf(tabId))?.is).toBe('away')
    expect(readFileSync(path, 'utf8')).toBe('one')
    // Looked at again: the link is still down, nothing is asked of it.
    retryWaiting(box.ctx, [])
    await settled()
    expect((await backOf(tabId))?.is).toBe('away')
    macUp = true
    retryWaiting(box.ctx, [MAC])
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('two')
    expect((await backOf(tabId))?.is).toBe('ok')
  })

  it('is sent on the next save, and a send a dead process left under way waits as unanswered', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    macUp = false
    await editorSaves(copy, 'two')
    await settled()
    macUp = true
    await editorSaves(copy, 'three')
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('three')
    box.db.prepare(`UPDATE work_files_copies SET state = 'sending'`).run()
    settleCopies(box.ctx)
    expect((await backOf(tabId))?.is).toBe('away')
  })

  it('a send that landed but whose answer was lost is known as landed on the next try, never as a change made there', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    loseReply = true
    await editorSaves(copy, 'two')
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('two')
    expect((await backOf(tabId))?.is).toBe('away')
    retryWaiting(box.ctx, [MAC])
    await settled()
    expect(await backOf(tabId)).toMatchObject({ is: 'ok', writes: 1, held: 1 })
    // His next edit goes over his own write, by the version the file holds now.
    await editorSaves(copy, 'three')
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('three')
    expect((await backOf(tabId))?.is).toBe('ok')
  })

  it('with the laptop online and its mapped drive gone for one save, waits as away and is sent once when the drive is back', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    // The PC's door says it in these words (policy.ts): the drive is away, the laptop is not.
    farSays = new NotReachable('J:').message
    await editorSaves(copy, 'two')
    await settled()
    expect(await backOf(tabId)).toMatchObject({ is: 'away', held: 0 })
    expect(readFileSync(path, 'utf8')).toBe('one')
    farSays = null
    const before = writes()
    retryWaiting(box.ctx, [MAC])
    await settled()
    retryWaiting(box.ctx, [MAC])
    await settled()
    expect(writes()).toBe(before + 1)
    expect(readFileSync(path, 'utf8')).toBe('two')
    expect(await backOf(tabId)).toMatchObject({ is: 'ok', writes: 1, held: 1 })
  })

  it('a policy refusal stays a refusal: said, nothing written, and never sent again on its own', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    farSays = NOT_REACHED
    await editorSaves(copy, 'two')
    await settled()
    expect(await backOf(tabId)).toMatchObject({ is: 'refused', detail: NOT_REACHED, held: 0 })
    farSays = null
    const before = writes()
    retryWaiting(box.ctx, [MAC])
    await settled()
    expect(writes()).toBe(before)
    expect(readFileSync(path, 'utf8')).toBe('one')
    expect((await backOf(tabId))?.is).toBe('refused')
  })

  it("says the Mac's refusal in its own words", async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    refuse = 'this host\'s bridge policy for that host is "read", and work.files.writeBack needs operate (Settings → Hosts)'
    await editorSaves(copy, 'two')
    await settled()
    expect(await backOf(tabId)).toMatchObject({ is: 'refused', detail: refuse, held: 0 })
    expect(readFileSync(path, 'utf8')).toBe('one')
  })
})

describe('only his own edit goes back', () => {
  it("refuses a thread, a read key and a key that may not approve, and sends nothing for any", async () => {
    const { copy, tabId, item } = await openFar('Roster.xlsx', 'one')
    writeFileSync(copy, 'two')
    await expect(call('work.files.copyBack', { tabId }, thread('t1'))).rejects.toThrow('A thread changes files with the files_* tools.')
    await expect(call('work.files.copyBack', { tabId }, reader)).rejects.toThrow('this key may not change it')
    await expect(call('work.files.copyBack', { tabId }, phone)).rejects.toThrow('this key may not change it')
    await expect(call('work.files.write', { ref: item.source, text: 'x', version: 'v' }, thread('t1'))).rejects.toThrow('files_* tools')
    await expect(call('work.files.write', { ref: item.source, text: 'x', version: 'v' }, phone)).rejects.toThrow('this key may not change it')
    expect(writes()).toBe(0)
    // A key that may approve is his own hand.
    await call('work.files.copyBack', { tabId }, approver)
    expect(writes()).toBe(1)
  })

  it('gives a thread no route of Files to the copy: the tools and the wire refuse it, and the copy reads as shared', async () => {
    const { copy, path } = await openFar('Roster.xlsx', 'one')
    // A thread's files_* tools name a place and a path in it; the pane's copies are in no place.
    await expect(call('work.files.rename', { ref: { at: 'file', host: HOST, path: copy }, name: 'x.xlsx', op: 'op-1' }, thread('t1'))).rejects.toThrow('files_* tools')
    await expect(call('work.files.copyKeep', { tabId: 'any' }, thread('t1'))).rejects.toThrow('files_* tools')
    // A thread copying into the pane is refused: a thread copies only into itself.
    await expect(officeHandle({ id: '1', method: 'work.office.filesCopy', params: { sessionId: filesPaneOf(WS), source: { at: 'file', host: MAC, path } } } as never, box.ctx, thread('t1'), () => null)).rejects.toThrow('No such thread of a job here.')
    // The editors' holds read the copy as a shared file (the sheet's suggestions, the deck's, a key's approve).
    expect(sharedOf(box.ctx, { at: 'file', host: HOST, path: copy })).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('one')
  })

  it("is admitted on the Mac only from another host of his, with its origin, for a file of a library there", async () => {
    const path = join(mac.team, 'General', 'Spring budget.xlsx')
    const ask = (by: Caller, params: Record<string, unknown>) => filesHandle({ id: '1', method: 'work.files.writeBack', params: { workspaceId: WS, ref: { at: 'file', host: MAC, path }, data: Buffer.from('x').toString('base64'), version: 'v', origin: { from: 'window' }, ...params } } as never, mac.ctx, by)
    await expect(ask(window, {})).rejects.toThrow("workspace's own host")
    await expect(ask(phone, {})).rejects.toThrow("workspace's own host")
    await expect(ask(AS_PEER, { origin: undefined })).rejects.toThrow('must say where it began')
    await expect(ask(AS_PEER, { ref: { at: 'file', host: MAC, path: join(mac.outside, 'secret.txt') } })).rejects.toThrow("not in this workspace's folder or a library")
    // A stale version is the conflict, and the file is left as it was.
    expect(await ask(AS_PEER, {}).then((a) => (a as { result: unknown }).result)).toMatchObject({ conflict: { version: expect.any(String) } })
    expect(readFileSync(path, 'utf8')).toBe('workbook')
  })
})

describe('a tab closed before its changes reached the file', () => {
  it('keeps the copy and sends it, then lets it go; reopened before, it shows what waits', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    macUp = false
    await editorSaves(copy, 'two')
    await settled()
    await call('work.files.tabClose', { tabId })
    // The tab's item went, and the copy stayed with what waits in it.
    expect(readFileSync(copy, 'utf8')).toBe('two')
    expect(copyRecord(box.ctx, WS, MAC, path)).toMatchObject({ closed: 1, state: 'away' })
    // Opened again, the tab shows the kept copy: nothing is read over it from the Mac.
    const again = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path }, name: 'Roster.xlsx' })
    expect(canvasSourcePath(again.item!.source)).toBe(copy)
    expect(readFileSync(copy, 'utf8')).toBe('two')
    expect(far.filter((c) => c.verb === 'filesRead')).toHaveLength(1)
    await call('work.files.tabClose', { tabId: again.tabId })
    macUp = true
    retryWaiting(box.ctx, [MAC])
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('two')
    expect(copyRecord(box.ctx, WS, MAC, path)).toBeNull()
    expect(existsSync(copy)).toBe(false)
  })

  it('closed while a send is on its way, keeps the newer write made during it and sends that before letting go', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    let open!: () => void
    hold = new Promise((r) => (open = r))
    await editorSaves(copy, 'two')
    // "two" is on its way; "three" is written to the copy, then the tab closes before the Mac answers.
    await editorSaves(copy, 'three')
    await call('work.files.tabClose', { tabId })
    open()
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('three')
    expect(copyRecord(box.ctx, WS, MAC, path)).toBeNull()
  })

  it('Discard drops the copy and what waits in it at once', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    macUp = false
    await editorSaves(copy, 'two')
    await settled()
    await call('work.files.tabClose', { tabId, discard: true })
    expect(copyRecord(box.ctx, WS, MAC, path)).toBeNull()
    expect(existsSync(copy)).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe('one')
  })

  it('Discard is his press alone: a key that may not approve is refused, and the tab and what waits stay', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    macUp = false
    await editorSaves(copy, 'two')
    await settled()
    await expect(call('work.files.tabClose', { tabId, discard: true }, phone)).rejects.toThrow(NEEDS_PRESS)
    expect((await call<FilesTabs>('work.files.tabs', {})).tabs.some((t) => t.id === tabId)).toBe(true)
    expect(copyRecord(box.ctx, WS, MAC, path)).toMatchObject({ closed: 0, state: 'away' })
    expect(readFileSync(copy, 'utf8')).toBe('two')
    // A key that may approve is his own hand.
    await call('work.files.tabClose', { tabId, discard: true }, approver)
    expect(copyRecord(box.ctx, WS, MAC, path)).toBeNull()
    expect(existsSync(copy)).toBe(false)
  })

  it('a plain close from a key that may only operate keeps what waits, and sends it', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    macUp = false
    await editorSaves(copy, 'two')
    await settled()
    await call('work.files.tabClose', { tabId }, phone)
    expect(copyRecord(box.ctx, WS, MAC, path)).toMatchObject({ closed: 1, state: 'away' })
    macUp = true
    retryWaiting(box.ctx, [MAC])
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('two')
  })

  it('a closed tab with nothing waiting lets its copy go once its last save had time to land', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    await call('work.files.tabClose', { tabId })
    await new Promise((r) => setTimeout(r, 5))
    await settled()
    expect(copyRecord(box.ctx, WS, MAC, path)).toBeNull()
    expect(existsSync(copy)).toBe(false)
  })

  it('Copy Teams files turned off drops the copies and what Files kept of them', async () => {
    const { path, copy } = await openFar('Roster.xlsx', 'one')
    await officeHandle({ id: '1', method: 'work.office.filesCopySet', params: { workspaceId: WS, on: false } } as never, box.ctx, window, () => null)
    expect(copyRecord(box.ctx, WS, MAC, path)).toBeNull()
    expect(existsSync(copy)).toBe(false)
    await sendBack(box.ctx, 'gone')
  })
})

/**
 * No edit is dropped in silence (.temp-code/plans/landed/F-edits-lost.md): whatever takes a copy's item away, and
 * whatever the host does at start or when Copy Teams files goes off, a copy whose changes have not reached its file
 * stays with its record until they do. Only his Discard drops it.
 */
describe('a copy with changes that have not reached its file', () => {
  /** The frame's removal hooks, the office pillar's first (the order that once took the folder). */
  const removedHooks = (): void => {
    for (const items of box.removed.splice(0)) {
      dropItemCopies(box.ctx, items)
      if (items.some((i) => i.sessionId === filesPaneOf(WS))) itemsGone(box.ctx, items.map((i) => i.id))
      copiesLeft(box.ctx, items)
    }
  }

  it("is sent by the host itself when a kind writes it its own way (the deck's replace), with no ask of his window", async () => {
    const { path, copy } = await openFar('Kickoff.pptx', 'deck one')
    writeFileSync(copy, 'deck two')
    fileWritten(copy)
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('deck two')
    expect(writes()).toBe(1)
  })

  it("waits, as its tab closes, for the editor's work on it under way: his last edit lands and is sent, never let go first", async () => {
    const { path, copy, tabId } = await openFar('Kickoff.pptx', 'deck one')
    // The deck's write of his last words, sent as the tab closed, still being made when the close is judged.
    let finish: () => void = () => {}
    const work = workingOn(copy, new Promise<void>((resolve) => (finish = resolve)).then(() => {
      writeFileSync(copy, 'deck with his words')
      fileWritten(copy)
    }))
    await call('work.files.tabClose', { tabId })
    await new Promise((r) => setTimeout(r, 20))
    expect(existsSync(copy)).toBe(true)
    expect(copyRecord(box.ctx, WS, MAC, path)).toMatchObject({ closed: 1 })
    finish()
    await work
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('deck with his words')
    expect(copyRecord(box.ctx, WS, MAC, path)).toBeNull()
  })

  it("keeps its copy when its item goes by another way than its tab's close, and sends it", async () => {
    const { path, copy, item } = await openFar('Roster.xlsx', 'one')
    macUp = false
    writeFileSync(copy, 'his edit')
    box.ctx.canvas.remove([item.id])
    removedHooks()
    expect(existsSync(copy)).toBe(true)
    expect(copyRecord(box.ctx, WS, MAC, path)).toMatchObject({ closed: 1 })
    macUp = true
    retryWaiting(box.ctx, [MAC])
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('his edit')
    expect(copyRecord(box.ctx, WS, MAC, path)).toBeNull()
    expect(existsSync(copy)).toBe(false)
  })

  it('keeps its folder from the office pillar\'s drop while its record stands, closed or not', async () => {
    const { copy, item } = await openFar('Roster.xlsx', 'one')
    dropItemCopies(box.ctx, [item])
    expect(existsSync(copy)).toBe(true)
  })

  it('is never read over from the file when opened again while its bytes are not what the file holds', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    writeFileSync(copy, 'his unsent edit')
    // The tab's row went with nothing told (a window's list behind, a stray dropped at start).
    box.db.prepare(`DELETE FROM work_files_tabs WHERE id = ?`).run(tabId)
    const again = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path }, name: 'Roster.xlsx' })
    expect(canvasSourcePath(again.item!.source)).toBe(copy)
    expect(readFileSync(copy, 'utf8')).toBe('his unsent edit')
    expect(far.filter((c) => c.verb === 'filesRead')).toHaveLength(1)
  })

  it('is sent after a restart once its computer answers, though no window asked before the host stopped', async () => {
    const { path, copy } = await openFar('Notes.txt', 'one')
    writeFileSync(copy, 'typed before the restart')
    settleCopies(box.ctx)
    retryWaiting(box.ctx, [MAC])
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('typed before the restart')
    expect(copyRecord(box.ctx, WS, MAC, path)).toMatchObject({ state: 'ok', closed: 0 })
  })

  it('stays when Copy Teams files goes off, and is sent; a copy with nothing waiting goes', async () => {
    const waiting = await openFar('Roster.xlsx', 'one')
    const clean = await openFar('Notes.txt', 'notes')
    macUp = false
    writeFileSync(waiting.copy, 'his edit')
    await officeHandle({ id: '1', method: 'work.office.filesCopySet', params: { workspaceId: WS, on: false } } as never, box.ctx, window, () => null)
    expect(readFileSync(waiting.copy, 'utf8')).toBe('his edit')
    expect(copyRecord(box.ctx, WS, MAC, waiting.path)).not.toBeNull()
    expect(copyRecord(box.ctx, WS, MAC, clean.path)).toBeNull()
    expect(existsSync(clean.copy)).toBe(false)
    macUp = true
    await sendBack(box.ctx, copyRecord(box.ctx, WS, MAC, waiting.path)!.id)
    expect(readFileSync(waiting.path, 'utf8')).toBe('his edit')
  })

  it('keeps a copy whose write was under way as Copy Teams files went off: judged under its writer lock once the write landed', async () => {
    const { path, copy } = await openFar('Roster.xlsx', 'one')
    macUp = false
    let land!: () => void
    // An editor's save of the copy holds its lock; the setting goes off meanwhile.
    const writing = withFileLocks([refKey({ at: 'file', host: HOST, path: copy })], () =>
      new Promise<void>((r) => (land = r)).then(() => {
        writeFileSync(copy, 'his last edit')
        copySaved(box.ctx, copy)
      })
    )
    const off = officeHandle({ id: '1', method: 'work.office.filesCopySet', params: { workspaceId: WS, on: false } } as never, box.ctx, window, () => null)
    await new Promise((r) => setTimeout(r, 5))
    expect(copyRecord(box.ctx, WS, MAC, path)).not.toBeNull()
    land()
    await writing
    await off
    expect(readFileSync(copy, 'utf8')).toBe('his last edit')
    expect(copyRecord(box.ctx, WS, MAC, path)).not.toBeNull()
    macUp = true
    await sendBack(box.ctx, copyRecord(box.ctx, WS, MAC, path)!.id)
    expect(readFileSync(path, 'utf8')).toBe('his last edit')
  })

  it('keeps a copy that is there and cannot be read as Copy Teams files goes off: a failed read is never clean', async () => {
    const { path, copy } = await openFar('Notes.txt', 'notes')
    const aside = `${copy}.aside`
    renameSync(copy, aside)
    // a read that fails with something other than "not there" (EISDIR here; EIO on a sick disk)
    mkdirSync(copy)
    await officeHandle({ id: '1', method: 'work.office.filesCopySet', params: { workspaceId: WS, on: false } } as never, box.ctx, window, () => null)
    expect(copyRecord(box.ctx, WS, MAC, path)).not.toBeNull()
    expect(existsSync(aside)).toBe(true)
  })
})

describe("his window on another computer of his (a key that may approve)", () => {
  it("reads a text copy's words and saves them back; a read key reads none", async () => {
    const { path, copy, tabId, item } = await openFar('Notes.txt', 'notes')
    const read = await call<{ data: string; version: string; locked?: string }>('work.files.read', { ref: item.source, itemId: item.id, offset: 0, length: 1000 }, approver)
    expect(Buffer.from(read.data, 'base64').toString()).toBe('notes')
    expect(read.locked).toBeUndefined()
    await expect(call('work.files.read', { ref: item.source, itemId: item.id, offset: 0, length: 1000 }, reader)).rejects.toThrow()
    await call('work.files.write', { ref: item.source, text: 'notes, typed on his Mac', version: read.version }, approver)
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('notes, typed on his Mac')
    expect((await backOf(tabId))?.is).toBe('ok')
    expect(readFileSync(copy, 'utf8')).toBe('notes, typed on his Mac')
  })
})

/**
 * A Word file of another computer (word.ts, the owner's ruling of 2026-11-23): opened in a Files tab it becomes a
 * document kept in the workspace's own folder; the Word file changes only by Save as Word, over it by version, or
 * beside it with Keep Both.
 */
describe('a Word file of another computer', () => {
  /** The document kind's import of the copy, as the importer does it: where Files says, then the item's replace. */
  async function imported(name: string, bytes: string | Buffer) {
    const opened = await openFar(name, bytes)
    const folder = wordImportPlace(box.ctx, opened.copy, opened.item.id)
    const doc = join(folder ?? dirname(opened.copy), name.replace(/\.docx$/, '.tcdoc'))
    writeFileSync(doc, '{"doc":1}')
    const next = box.ctx.canvas.replace(filesPaneOf(WS), opened.item.id, 'document', { at: 'file', host: HOST, path: doc }, name.replace(/\.docx$/, ''))
    return { ...opened, folder, doc, next }
  }
  let offFollow: () => void = () => {}
  beforeEach(() => {
    offFollow = box.ctx.canvas.onReplaced((old, next) => wordFollowed(box.ctx, old, next))
  })
  afterEach(() => offFollow())
  const tabOf = async (tabId: string) => (await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === tabId)
  const closeAndHear = async (tabId: string) => {
    await call('work.files.tabClose', { tabId })
    for (const items of box.removed.splice(0)) await wordsLeft(box.ctx, items)
  }

  it("becomes a document in the workspace's hidden Word store, nothing in his folder, and the tab says the Word file has not changed", async () => {
    const before = readdirSync(box.folder).sort()
    const { folder, doc, tabId, path } = await imported('Plan.docx', 'word bytes')
    expect(folder).toBe(wordStoreOf(box.ctx.dataDir, WS))
    expect(readdirSync(box.folder).sort()).toEqual(before)
    expect(wordRow(box.ctx, WS, MAC, path)).toMatchObject({ doc })
    // No edit of his yet: nothing to save, and the line says the Word file has not changed.
    expect((await tabOf(tabId))?.word).toEqual({ since: false })
  })

  it('keeps its tab named Plan.docx, with its Word glyph, once it is the document (the import names the document Plan)', async () => {
    const { tabId, next } = await imported('Plan.docx', 'word bytes')
    expect(next.title).toBe('Plan')
    expect((await tabOf(tabId))?.name).toBe('Plan.docx')
  })

  it('Save as Word writes the export over the file by its version; later edits say they are not in it yet', async () => {
    const { doc, tabId, path } = await imported('Plan.docx', 'word bytes')
    const saved = await call<{ at: number }>('work.files.wordSave', { tabId })
    expect(saved.at).toBeGreaterThan(0)
    expect(readFileSync(path, 'utf8')).toBe('word export')
    expect((await tabOf(tabId))?.word).toEqual({ at: saved.at, since: false })
    writeFileSync(doc, '{"doc":2}')
    shiftMtime(doc, 5000)
    // A document file's time alone is no edit: the live revision says what is unsaved.
    expect((await tabOf(tabId))?.word).toEqual({ at: saved.at, since: false })
  })

  it('a second Save as Word asks the file for its version alone, and pulls it whole only when it must', async () => {
    const { tabId, path } = await imported('Plan.docx', 'word bytes')
    const reads = () => far.filter((c) => c.verb === 'filesRead').map((c) => (c.args.length === 1 ? 'version' : 'bytes'))
    far.length = 0
    // The first save over the file keeps its original beside it: that one is pulled whole.
    expect((await call<{ at: number }>('work.files.wordSave', { tabId })).at).toBeGreaterThan(0)
    expect(reads()).toEqual(['version', 'bytes'])
    far.length = 0
    // The next: its version is the one this host wrote, its original kept: one byte asked, nothing pulled.
    expect((await call<{ at: number }>('work.files.wordSave', { tabId })).at).toBeGreaterThan(0)
    expect(reads()).toEqual(['version'])
    // Changed there: its version moved, so it is pulled to tell an edit from SharePoint's touch, and the save stops.
    far.length = 0
    writeFileSync(path, 'their edit')
    shiftMtime(path, 9000)
    expect(await call<{ conflict?: unknown }>('work.files.wordSave', { tabId })).toMatchObject({ conflict: { changed: expect.any(Number) } })
    expect(reads()).toEqual(['version', 'bytes'])
    expect(readFileSync(path, 'utf8')).toBe('their edit')
  })

  it("keeps no backup and pulls nothing while the holder's version proves the file is still the bytes TempCode wrote", async () => {
    const BLANK = readFileSync(join(process.cwd(), 'resources', 'work-files', 'blank', 'blank.docx'))
    const { tabId, path } = await imported('New.docx', BLANK)
    const store = wordStoreOf(box.ctx.dataDir, WS)
    const backups = () => (existsSync(store) ? readdirSync(store).filter((n) => n.includes('before TempCode')) : [])
    const reads = () => far.filter((c) => c.verb === 'filesRead').map((c) => (c.args.length === 1 ? 'version' : 'bytes'))
    // New made it here: the holder's digest for its version is our blank's. One byte asked, nothing kept.
    far.length = 0
    expect((await call<{ at: number }>('work.files.wordSave', { tabId })).at).toBeGreaterThan(0)
    expect(reads()).toEqual(['version'])
    expect(backups()).toEqual([])
    // Saved since: the digest is the export TempCode wrote. Still nothing pulled, nothing kept.
    far.length = 0
    expect((await call<{ at: number }>('work.files.wordSave', { tabId })).at).toBeGreaterThan(0)
    expect(reads()).toEqual(['version'])
    expect(backups()).toEqual([])
    // A save whose answer was lost wrote TempCode's own bytes too: the next one keeps no copy of them.
    loseReply = true
    exported.data = Buffer.from('word export, lost answer')
    await expect(call('work.files.wordSave', { tabId })).rejects.toThrow(/timed out/)
    exported.data = null
    expect((await call<{ at: number }>('work.files.wordSave', { tabId })).at).toBeGreaterThan(0)
    expect(backups()).toEqual([])
    // A colleague's save there: the digest is no longer ours, so his Replace keeps their file first, in the store.
    writeFileSync(path, 'a colleague saved')
    shiftMtime(path, 9000)
    const clash = await call<{ conflict?: { changed: number; version: string } }>('work.files.wordSave', { tabId })
    expect((await call<{ at?: number }>('work.files.wordSave', { tabId, replace: true, version: clash.conflict!.version })).at).toBeGreaterThan(0)
    expect(backups()).toEqual(['New (before TempCode saved it).docx'])
    expect(readFileSync(join(store, backups()[0]!), 'utf8')).toBe('a colleague saved')
  })

  it('keeps his edited document when the tab closes, and opens it again for the Word file, reading nothing over it', async () => {
    const { doc, tabId, path } = await imported('Plan.docx', 'word bytes')
    writeFileSync(doc, '{"doc":"his edit"}')
    shiftMtime(doc, 5000)
    await closeAndHear(tabId)
    expect(readFileSync(doc, 'utf8')).toBe('{"doc":"his edit"}')
    const reads = far.filter((c) => c.verb === 'filesRead').length
    const again = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path }, name: 'Plan.docx' })
    expect(again.item).toMatchObject({ kind: 'document', source: { path: doc } })
    expect(far.filter((c) => c.verb === 'filesRead')).toHaveLength(reads)
  })

  it('drops a document only once it is seen unchanged, never one whose words live only in the service', async () => {
    let rev = 'r0'
    ;(box.ctx as { service: unknown }).service = { internal: async () => ({ rev }) }
    // Typed into, the .tcdoc file not yet written: kept, his words with it.
    const typed = await imported('Typed.docx', 'word bytes')
    await autosaveWords(box.ctx, 1_000_000)
    rev = 'r1'
    await autosaveWords(box.ctx, 1_001_000)
    await closeAndHear(typed.tabId)
    expect(existsSync(typed.doc)).toBe(true)
    // Never looked at by the host: kept, since nothing says it is unchanged.
    const unseen = await imported('Unseen.docx', 'word bytes')
    await closeAndHear(unseen.tabId)
    expect(existsSync(unseen.doc)).toBe(true)
    // Seen at the revision it was made at, never typed into: it goes with its record.
    rev = 'r9'
    const looked = await imported('Plan.docx', 'word bytes')
    await autosaveWords(box.ctx, 2_000_000)
    await closeAndHear(looked.tabId)
    expect(existsSync(looked.doc)).toBe(false)
    expect(wordRow(box.ctx, WS, MAC, looked.path)).toBeNull()
  })

  it('keeps a document typed into in the last second before its tab closed: judged by the live revision at the close, not the last look', async () => {
    let rev = 'r0'
    const asked: string[] = []
    ;(box.ctx as { service: unknown }).service = { internal: async (path: string) => (asked.push(path), { rev }) }
    const quick = await imported('Quick.docx', 'word bytes')
    // The host's look saw it as made; he types "Approved" and closes within the second, before the next look.
    await autosaveWords(box.ctx, 3_000_000)
    rev = 'r1'
    await closeAndHear(quick.tabId)
    expect(existsSync(quick.doc)).toBe(true)
    expect(wordRow(box.ctx, WS, MAC, quick.path)?.doc).toBe(quick.doc)
    // The service was asked to store what the window sent before the judging.
    expect(asked.indexOf('/internal/docs/stored')).toBeGreaterThanOrEqual(0)
    expect(asked.lastIndexOf('/internal/docs/rev')).toBeGreaterThan(asked.indexOf('/internal/docs/stored'))
  })

  it("keeps a document a thread's pane still shows, though the Files tab that made it closes unchanged", async () => {
    const rev = 'r0'
    ;(box.ctx as { service: unknown }).service = { internal: async () => ({ rev }) }
    const shown = await imported('Shown.docx', 'word bytes')
    await autosaveWords(box.ctx, 5_000_000)
    box.canvas.open('t1', { kind: 'document', source: { at: 'file', host: HOST, path: shown.doc }, title: 'Shown' })
    await closeAndHear(shown.tabId)
    expect(existsSync(shown.doc)).toBe(true)
    expect(wordRow(box.ctx, WS, MAC, shown.path)?.doc).toBe(shown.doc)
  })

  it('keeps the document when the service cannot say what it holds', async () => {
    let rev = 'r0'
    let down = false
    ;(box.ctx as { service: unknown }).service = { internal: async () => { if (down) throw new Error('no service'); return { rev } } }
    const kept = await imported('Kept.docx', 'word bytes')
    await autosaveWords(box.ctx, 4_000_000)
    down = true
    await closeAndHear(kept.tabId)
    expect(existsSync(kept.doc)).toBe(true)
  })

  it('never writes over a Word file that changed there: the conflict, then Keep Both beside it', async () => {
    const { tabId, path } = await imported('Plan.docx', 'word bytes')
    writeFileSync(path, 'a colleague saved')
    const clash = await call<{ conflict: unknown }>('work.files.wordSave', { tabId })
    expect(clash.conflict).toBeTruthy()
    expect(readFileSync(path, 'utf8')).toBe('a colleague saved')
    const kept = await call<{ copy: { name: string } }>('work.files.wordSave', { tabId, keep: true })
    expect(kept.copy.name).toBe('Plan (mine).docx')
    expect(readFileSync(join(dirname(path), 'Plan (mine).docx'), 'utf8')).toBe('word export')
  })

  it("is never called changed when SharePoint only wrote its columns into it after the upload (body.ts)", async () => {
    const part = (words: string, extra: Record<string, string> = {}): Buffer =>
      Buffer.from(zipSync({ 'word/document.xml': strToU8(`<w:t>${words}</w:t>`), 'docProps/core.xml': strToU8('<p/>'), ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, strToU8(v)])) }))
    try {
      exported.data = part('Agenda doors')
      const { tabId, path } = await imported('Plan.docx', 'word bytes')
      expect((await call<{ at?: number }>('work.files.wordSave', { tabId })).at).toBeGreaterThan(0)
      // half a second after OneDrive's upload, the file comes back with SharePoint's parts in it
      writeFileSync(path, part('Agenda doors', { 'customXml/item1.xml': '<ct/>', 'docProps/custom.xml': '<c/>' }))
      shiftMtime(path, 2000)
      exported.data = part('Agenda doors kickoff')
      expect((await call<{ at?: number }>('work.files.wordSave', { tabId })).at).toBeGreaterThan(0)
      expect(readFileSync(path).equals(part('Agenda doors kickoff'))).toBe(true)
      // a colleague's words in it are a change made there, SharePoint's parts or not
      writeFileSync(path, part('a colleague saved', { 'customXml/item1.xml': '<ct/>' }))
      shiftMtime(path, 4000)
      exported.data = part('Agenda doors kickoff late')
      expect((await call<{ conflict?: unknown }>('work.files.wordSave', { tabId })).conflict).toBeTruthy()
    } finally {
      exported.data = null
    }
  })

  it('is never called changed when only its version moved (a sync touched it, its bytes the same)', async () => {
    const { tabId, path } = await imported('Plan.docx', 'word bytes')
    shiftMtime(path, 60_000)
    const got = await call<{ at?: number }>('work.files.wordSave', { tabId })
    expect(got.at).toBeGreaterThan(0)
    expect(readFileSync(path, 'utf8')).toBe('word export')
  })

  it("Replace on his press writes over a file that changed there, the file as it was kept first in the Word store, never his folder", async () => {
    const { tabId, path } = await imported('Plan.docx', 'word bytes')
    writeFileSync(path, 'a colleague saved')
    const clash = await call<{ conflict?: { changed: number; version: string } }>('work.files.wordSave', { tabId })
    expect(clash.conflict?.changed).toBeGreaterThan(0)
    const got = await call<{ at?: number }>('work.files.wordSave', { tabId, replace: true, version: clash.conflict!.version })
    expect(got.at).toBeGreaterThan(0)
    expect(readFileSync(path, 'utf8')).toBe('word export')
    const original = join(wordStoreOf(box.ctx.dataDir, WS), 'Plan (before TempCode saved it).docx')
    expect(readFileSync(original, 'utf8')).toBe('a colleague saved')
    expect(wordRow(box.ctx, WS, MAC, path)).toMatchObject({ original })
    expect(readdirSync(box.folder).filter((n) => n.includes('before TempCode'))).toHaveLength(0)
    // Kept once: a later save writes no second copy.
    await call('work.files.wordSave', { tabId, replace: true })
    expect(readdirSync(wordStoreOf(box.ctx.dataDir, WS)).filter((n) => n.includes('before TempCode'))).toHaveLength(1)
  })

  it('a save whose answer was lost is known as his own on the next press, for the same export and a newer one', async () => {
    const { tabId, path } = await imported('Lost.docx', 'word bytes')
    loseReply = true
    await expect(call('work.files.wordSave', { tabId })).rejects.toThrow(/timed out/)
    expect(readFileSync(path, 'utf8')).toBe('word export')
    // The same export again: its own write, never "changed there".
    expect((await call<{ at?: number }>('work.files.wordSave', { tabId })).at).toBeGreaterThan(0)
    loseReply = true
    exported.data = Buffer.from('word export, newer')
    await expect(call('work.files.wordSave', { tabId })).rejects.toThrow(/timed out/)
    exported.data = Buffer.from('word export, newest')
    expect((await call<{ at?: number }>('work.files.wordSave', { tabId })).at).toBeGreaterThan(0)
    expect(readFileSync(path, 'utf8')).toBe('word export, newest')
    // A colleague's save is still a change made there.
    writeFileSync(path, 'a colleague saved')
    expect(await call('work.files.wordSave', { tabId })).toMatchObject({ conflict: { changed: expect.any(Number) } })
    exported.data = null
  })

  it("Replace goes over the change its dialog named, never one made there after: that one is said again", async () => {
    const { tabId, path } = await imported('Brief.docx', 'word bytes')
    writeFileSync(path, 'a colleague saved')
    shiftMtime(path, -60_000)
    const clash = await call<{ conflict?: { changed: number; version: string } }>('work.files.wordSave', { tabId })
    // Another save lands there while his dialog is open.
    writeFileSync(path, 'and saved again')
    const got = await call<{ at?: number; conflict?: { changed: number; version: string } }>('work.files.wordSave', { tabId, replace: true, version: clash.conflict!.version })
    expect(got.conflict?.changed).toBeGreaterThan(clash.conflict!.changed)
    expect(readFileSync(path, 'utf8')).toBe('and saved again')
    expect((await call<{ at?: number }>('work.files.wordSave', { tabId, replace: true, version: got.conflict!.version })).at).toBeGreaterThan(0)
  })

  it('Replace by its version tells apart a change made there in the same millisecond, and one that names none is asked again', async () => {
    const { tabId, path } = await imported('Roster.docx', 'word bytes')
    writeFileSync(path, 'colleague A')
    const when = statSync(path).mtime
    const clash = await call<{ conflict?: { changed: number; version: string } }>('work.files.wordSave', { tabId })
    // B lands in the very millisecond A had, the same size: only its bytes differ.
    writeFileSync(path, 'colleague B')
    utimesSync(path, when, when)
    const got = await call<{ at?: number; conflict?: { changed: number; version: string } }>('work.files.wordSave', { tabId, replace: true, version: clash.conflict!.version, seen: clash.conflict!.changed })
    expect(got.conflict?.changed).toBe(clash.conflict!.changed)
    expect(got.conflict?.version).not.toBe(clash.conflict!.version)
    expect(readFileSync(path, 'utf8')).toBe('colleague B')
    // A window a release behind sends the time alone: asked again, never written over.
    expect(await call('work.files.wordSave', { tabId, replace: true, seen: got.conflict!.changed })).toMatchObject({ conflict: { changed: got.conflict!.changed } })
    expect(readFileSync(path, 'utf8')).toBe('colleague B')
  })

  it('refuses a thread, a read key and a key that may not approve', async () => {
    const { tabId, path } = await imported('Plan.docx', 'word bytes')
    await expect(call('work.files.wordSave', { tabId }, thread('t1'))).rejects.toThrow('files_* tools')
    await expect(call('work.files.wordSave', { tabId }, reader)).rejects.toThrow('this key may not change it')
    await expect(call('work.files.wordSave', { tabId }, phone)).rejects.toThrow('this key may not change it')
    expect(readFileSync(path, 'utf8')).toBe('word bytes')
  })

  describe('that changed there', () => {
    /** A real Word file of these paragraphs. */
    const docx = async (...lines: string[]): Promise<Buffer> => {
      const { writeDocx } = await import('work-kit/formats/docx')
      return Buffer.from(await writeDocx(lines.map((text, i) => ({ id: `b${i}`, type: 'paragraph', props: {}, content: [{ type: 'text', text, styles: {} }], children: [] })) as never, { threads: [], changes: [], notes: [], page: { headers: [], footers: [], sections: [] }, dropped: {} }))
    }
    const said = (blocks: unknown): string[] => (blocks as { content?: { text?: string }[] }[]).map((b) => (b.content ?? []).map((c) => c.text ?? '').join('')).filter(Boolean)
    type Asked = { act: string; theirs: unknown; base?: unknown; label: string; author: string; drop?: string; file: string }
    /** The Work service as these tests need it: it notes what main hands it, and answers as its route would. */
    function service(answer: (asked: Asked) => Record<string, unknown> = () => ({})) {
      const asked: Asked[] = []
      const state = { pending: true }
      ;(box.ctx as { service: unknown }).service = {
        internal: async (route: string, body: Asked) => {
          if (route === '/internal/docs/rev') return { rev: 'r1' }
          if (route === '/internal/history/branches') return { branches: [{ id: 'br1', status: state.pending ? 'pending' : 'merged' }] }
          if (route !== '/internal/word/theirs') return {}
          asked.push(body)
          return answer(body)
        }
      }
      return { asked, state }
    }
    /** A Word file opened as its document, then changed there by a colleague. */
    async function changed() {
      const got = await imported('Plan.docx', await docx('one', 'two'))
      writeFileSync(got.path, await docx('one', 'two, their edit'))
      shiftMtime(got.path, 9000)
      return got
    }

    /** The same package with its document part written another way: a namespace nothing uses, stored not deflated. */
    const rewritten = (data: Buffer, extra: Record<string, string> = {}): Buffer => {
      const parts = unzipSync(data)
      const xml = strFromU8(parts['word/document.xml']!)
      expect(xml).toContain('<w:document ')
      parts['word/document.xml'] = strToU8(xml.replace('<w:document ', '<w:document xmlns:sp="urn:schemas-there:rewrite" '))
      for (const [name, text] of Object.entries(extra)) parts[name] = strToU8(text)
      return Buffer.from(zipSync(parts, { level: 0 }))
    }

    /** His stop of 2026-12-17: an autosave's upload came back rewritten, twice its size, and the next autosave stopped on it. */
    it('is never called changed when the file was written again there and says what it said (saysSame)', async () => {
      const first = await docx('one', 'two')
      const { tabId, path } = await imported('Plan.docx', first)
      const there = rewritten(first, { 'word/webSettings.xml': '<w:webSettings/>', 'docProps/thumbnail.jpeg': 'jpeg' })
      expect(bodyOf(there)).not.toBe(bodyOf(first))
      writeFileSync(path, there)
      shiftMtime(path, 2000)
      try {
        exported.data = await docx('one', 'two', 'three')
        expect((await call<{ at?: number }>('work.files.wordSave', { tabId, auto: false })).at).toBeGreaterThan(0)
        expect(readFileSync(path).equals(exported.data)).toBe(true)
        expect(wordRow(box.ctx, WS, MAC, path)).toMatchObject({ stopped: null })
        // Written again there with a word of a colleague's in it: a change, and the save stops.
        const theirs = rewritten(await docx('one', 'two', 'three, their edit'))
        writeFileSync(path, theirs)
        shiftMtime(path, 4000)
        exported.data = await docx('one', 'two', 'three', 'four')
        expect((await call<{ conflict?: unknown }>('work.files.wordSave', { tabId })).conflict).toBeTruthy()
        expect(readFileSync(path).equals(theirs)).toBe(true)
        expect(wordRow(box.ctx, WS, MAC, path)!.stopped).toEqual(expect.any(Number))
      } finally {
        exported.data = null
      }
    })

    it('reads two Word files as saying the same only when their words, their parts and their pictures are the same', async () => {
      const first = await docx('one', 'two')
      expect(await saysSame(first, rewritten(first))).toBe(true)
      expect(await saysSame(first, rewritten(await docx('one', 'two ')))).toBe(false)
      // a picture changed, a part added: someone's edit
      expect(await saysSame(rewritten(first, { 'word/media/image1.png': 'a' }), rewritten(first, { 'word/media/image1.png': 'b' }))).toBe(false)
      // words a reader of the document's blocks never sees: a header, a comment, an insertion still pending
      expect(await saysSame(first, rewritten(first, { 'word/header9.xml': '<w:hdr><w:p><w:r><w:t>Draft</w:t></w:r></w:p></w:hdr>' }))).toBe(false)
      expect(await saysSame(first, rewritten(first, { 'word/comments.xml': '<w:comments><w:comment><w:p><w:r><w:t xml:space="preserve">why? </w:t></w:r></w:p></w:comment></w:comments>' }))).toBe(false)
      const xml = strFromU8(unzipSync(first)['word/document.xml']!)
      expect(xml).toContain('</w:body>')
      const pending = xml.replace('</w:body>', '<w:p><w:ins w:id="9" w:author="A"><w:r><w:t>theirs</w:t></w:r></w:ins></w:p></w:body>')
      expect(await saysSame(first, rewritten(first, { 'word/document.xml': pending }))).toBe(false)
      // parts that say nothing, and SharePoint's own, are no one's edit; a file that is no Word file says nothing
      expect(await saysSame(first, rewritten(first, { 'word/webSettings.xml': '<w:webSettings/>', 'word/people.xml': '<w15:people/>', 'docProps/thumbnail.jpeg': 'jpeg', 'customXml/item1.xml': '<ct/>', 'docProps/custom.xml': '<c/>' }))).toBe(true)
      expect(await saysSame(Buffer.from('word bytes'), Buffer.from('word bytes'))).toBe(false)
    })

    it('See changes reads the file as it is there and as he opened it, hands both to the compare, and writes nothing', async () => {
      const { tabId, path, doc } = await changed()
      const { asked } = service(() => ({ diff: { stats: {}, rows: [], lines: [] }, based: true }))
      const before = readFileSync(path)
      const record = wordRow(box.ctx, WS, MAC, path)
      const got = await call<{ diff: unknown; based: boolean; changed: number; version: string }>('work.files.wordTheirs', { tabId, act: 'see' })
      expect(got).toMatchObject({ based: true, changed: expect.any(Number), version: expect.any(String) })
      expect(got.version).not.toBe(record!.version)
      expect(asked).toHaveLength(1)
      expect(asked[0]).toMatchObject({ act: 'see', file: doc })
      expect(said(asked[0]!.theirs)).toEqual(['one', 'two, their edit'])
      expect(said(asked[0]!.base)).toEqual(['one', 'two'])
      expect(readFileSync(path).equals(before)).toBe(true)
      expect(wordRow(box.ctx, WS, MAC, path)).toEqual(record)
    })

    it('Use theirs makes his document the file by the version he saw: the record stands as a file just read, and his next save goes over it unasked', async () => {
      const { tabId, path } = await changed()
      const { asked } = service((a) => (a.act === 'see' ? { diff: {}, based: true } : { changed: 1, versionId: 'v1', rev: 'r1' }))
      // His own save meets the change: said on his line, where he can look at it.
      expect(await call('work.files.wordSave', { tabId })).toMatchObject({ conflict: {} })
      const line = (await tabOf(tabId))!.word!
      expect(line.stopped).toBeGreaterThan(0)
      const theirs = readFileSync(path)
      expect(await call('work.files.wordTheirs', { tabId, act: 'use', version: line.stoppedVersion })).toEqual({ used: 1 })
      expect(asked.at(-1)).toMatchObject({ act: 'use', label: expect.stringContaining('Before') })
      // Nothing was written there, and the line no longer says changed.
      expect(readFileSync(path).equals(theirs)).toBe(true)
      expect((await tabOf(tabId))?.word).toEqual({ since: false })
      // The file as it was there is kept before his next save goes over it, and that save asks nothing.
      expect((await call<{ at: number }>('work.files.wordSave', { tabId })).at).toBeGreaterThan(0)
      expect(readFileSync(path, 'utf8')).toBe('word export')
      expect(readFileSync(wordRow(box.ctx, WS, MAC, path)!.original!).equals(theirs)).toBe(true)
    })

    it('takes nothing in from a version he did not see: a newer change there is said again', async () => {
      const { tabId, path } = await changed()
      const { asked } = service(() => ({ diff: {}, based: true }))
      const seen = await call<{ version: string }>('work.files.wordTheirs', { tabId, act: 'see' })
      writeFileSync(path, await docx('one', 'two, their second edit'))
      shiftMtime(path, 19000)
      for (const act of ['use', 'suggest']) {
        const got = await call<{ moved?: { version: string } }>('work.files.wordTheirs', { tabId, act, version: seen.version })
        expect(got.moved?.version).not.toBe(seen.version)
        expect((await tabOf(tabId))?.word?.stoppedVersion).toBe(got.moved!.version)
      }
      expect(asked.map((a) => a.act)).toEqual(['see'])
    })

    it('their changes as suggestions: his save waits for each to be decided, then goes over the version he reviewed with no question', async () => {
      const { tabId, path } = await changed()
      const { asked, state } = service((a) => (a.act === 'suggest' ? { changed: 2, versionId: 'v1', branchId: 'br1' } : { diff: {}, based: true }))
      const seen = await call<{ version: string }>('work.files.wordTheirs', { tabId, act: 'see' })
      expect(await call('work.files.wordTheirs', { tabId, act: 'suggest', version: seen.version })).toEqual({ suggested: 2, branchId: 'br1' })
      expect(asked.at(-1)).toMatchObject({ act: 'suggest', author: 'external:Plan.docx' })
      expect((await tabOf(tabId))?.word).toMatchObject({ reviewing: 'br1', stoppedVersion: seen.version })
      await expect(call('work.files.wordSave', { tabId, reviewed: true })).rejects.toThrow('Accept or reject each change first.')
      expect(said(await blocks(path))).toEqual(['one', 'two, their edit'])
      state.pending = false
      expect((await call<{ at: number }>('work.files.wordSave', { tabId, reviewed: true })).at).toBeGreaterThan(0)
      expect(readFileSync(path, 'utf8')).toBe('word export')
      const after = (await tabOf(tabId))!.word!
      expect(after.reviewing).toBeUndefined()
      expect(after.stopped).toBeUndefined()
      await expect(call('work.files.wordSave', { tabId, reviewed: true })).rejects.toThrow('No change from there is being reviewed.')
    })

    it('a change made there during his review ends it: the save writes nothing, and the next look replaces the old suggestions', async () => {
      const { tabId, path } = await changed()
      const { asked, state } = service((a) => (a.act === 'suggest' ? { changed: 1, versionId: 'v1', branchId: 'br1' } : { diff: {}, based: true }))
      const seen = await call<{ version: string }>('work.files.wordTheirs', { tabId, act: 'see' })
      await call('work.files.wordTheirs', { tabId, act: 'suggest', version: seen.version })
      state.pending = false
      const newer = await docx('one', 'two, their second edit')
      writeFileSync(path, newer)
      shiftMtime(path, 19000)
      expect(await call('work.files.wordSave', { tabId, reviewed: true })).toMatchObject({ conflict: { version: expect.any(String) } })
      expect(readFileSync(path).equals(newer)).toBe(true)
      const line = (await tabOf(tabId))!.word!
      expect(line.reviewing).toBeUndefined()
      expect(line.stoppedVersion).not.toBe(seen.version)
      // The record forgot the branch with the review; one still on record is handed over to be dropped.
      box.ctx.db.prepare(`UPDATE work_files_word SET review_branch = 'br1' WHERE path = ?`).run(path)
      await call('work.files.wordTheirs', { tabId, act: 'suggest', version: line.stoppedVersion })
      expect(asked.at(-1)).toMatchObject({ act: 'suggest', drop: 'br1' })
    })

    it('refuses a thread, a read key and a key that may not approve, for every act', async () => {
      const { tabId } = await changed()
      const { asked } = service()
      for (const act of ['see', 'use', 'suggest']) {
        await expect(call('work.files.wordTheirs', { tabId, act }, thread('t1'))).rejects.toThrow('files_* tools')
        await expect(call('work.files.wordTheirs', { tabId, act }, reader)).rejects.toThrow('this key may not change it')
        await expect(call('work.files.wordTheirs', { tabId, act }, phone)).rejects.toThrow('this key may not change it')
      }
      await expect(call('work.files.wordSave', { tabId, reviewed: true }, thread('t1'))).rejects.toThrow('files_* tools')
      expect(asked).toEqual([])
    })

    const blocks = async (path: string): Promise<unknown> => (await import('work-kit/formats/docx')).readDocx(new Uint8Array(readFileSync(path))).blocks
  })
})

describe('a Word file saved by itself', () => {
  const BLANK = readFileSync(join(process.cwd(), 'resources', 'work-files', 'blank', 'blank.docx'))
  let off: () => void = () => {}
  // The Work service's live revision of each document: what he types moves it; the .tcdoc file on disk never changes here.
  let rev = 'r0'
  beforeEach(() => {
    off = box.ctx.canvas.onReplaced((old, next) => wordFollowed(box.ctx, old, next))
    rev = 'r0'
    ;(box.ctx as { service: unknown }).service = { internal: async (path: string) => (path === '/internal/docs/rev' ? { rev } : {}) }
  })
  afterEach(() => off())
  async function opened(name: string, bytes: Buffer | string) {
    const path = join(mac.team, 'General', name)
    writeFileSync(path, bytes)
    const got = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path }, name })
    const doc = join(box.folder, name.replace(/\.docx$/, '.tcdoc'))
    writeFileSync(doc, '{"doc":1}')
    box.ctx.canvas.replace(filesPaneOf(WS), got.item!.id, 'document', { at: 'file', host: HOST, path: doc }, 'x')
    return { path, doc, tabId: got.tabId! }
  }
  const tabOf = async (tabId: string) => (await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === tabId)
  /** The host's look each second: a typed revision first seen, then still for the pause. */
  const looks = async (t: number): Promise<void> => {
    await autosaveWords(box.ctx, t)
    await autosaveWords(box.ctx, t + 5000)
  }

  it('looks one pass at a time over thirteen records, one read never answering, and saves his typing within the bound', async () => {
    // His document, shown in a tab, saving by itself.
    const { path, tabId } = await opened('Notes.docx', BLANK)
    await looks(1_000_000)
    expect((await tabOf(tabId))?.word).toMatchObject({ auto: true })
    // Twelve more records: nine saving by themselves with nothing unsaved, one whose read never answers, and two whose
    // documents are gone (one of those in Files' Trash, where Restore brings it back).
    const add = (name: string, doc: string, rev: string | null): void =>
      void box.db.prepare(`INSERT INTO work_files_word (workspace_id, host, path, vm, name, version, doc, doc_at, saved_at, saved_doc_at, at, auto, base_rev) VALUES (?, ?, ?, 0, ?, 'v', ?, 1, NULL, NULL, 1, 1, ?)`).run(WS, MAC, join(mac.team, name), name, doc, rev)
    for (let i = 0; i < 9; i++) {
      writeFileSync(join(box.folder, `Kept ${i}.tcdoc`), '{"doc":1}')
      add(`Kept ${i}.docx`, join(box.folder, `Kept ${i}.tcdoc`), 'r0')
    }
    const slow = join(box.folder, 'Slow.tcdoc')
    writeFileSync(slow, '{"doc":1}')
    add('Slow.docx', slow, 'r0')
    add('Gone.docx', join(box.folder, 'Gone.tcdoc'), 'r0')
    add('Trashed.docx', join(box.folder, 'Trashed.tcdoc'), 'r0')
    box.db.prepare(`INSERT INTO work_files_trash (id, workspace_id, ref, name, place, was_at, state, deleted_at, by) VALUES ('t1', ?, '{}', 'Trashed.tcdoc', 'folder', ?, 'kept', 1, 'window')`).run(WS, join(box.folder, 'Trashed.tcdoc'))
    expect((box.db.prepare(`SELECT count(*) AS n FROM work_files_word WHERE doc IS NOT NULL`).get() as { n: number }).n).toBe(13)
    const reads: string[] = []
    ;(box.ctx as { service: unknown }).service = {
      internal: (route: string, body: { file?: string }) => {
        if (route !== '/internal/docs/rev') return Promise.resolve({})
        reads.push(body.file!)
        return body.file === slow ? new Promise(() => {}) : Promise.resolve({ rev: body.file?.endsWith('Notes.tcdoc') ? rev : 'r0' })
      }
    }
    const was = wordTiming.read
    wordTiming.read = 50
    try {
      // A first look at all, the slow one waited out; one started meanwhile reads nothing.
      const first = autosaveWords(box.ctx, 1_001_000)
      await autosaveWords(box.ctx, 1_001_500)
      expect(reads.length).toBeLessThanOrEqual(12)
      const t0 = Date.now()
      await first
      expect(Date.now() - t0).toBeLessThan(1000)
      // The gone document's record went; the trashed one's stays for Restore.
      const names = (box.db.prepare(`SELECT name FROM work_files_word`).all() as { name: string }[]).map((r) => r.name)
      expect(names).not.toContain('Gone.docx')
      expect(names).toContain('Trashed.docx')
      // Seen once and saved with nothing new, the nine are not read again: his document and the slow one are.
      reads.length = 0
      await autosaveWords(box.ctx, 1_002_000)
      expect(reads.filter((f) => f.includes('Kept '))).toEqual([])
      expect(reads.some((f) => f.endsWith('Notes.tcdoc'))).toBe(true)
      // His keystroke at T: the passes each second see it, and the one at T + pause + one look saves it, slow read and all.
      // Bound: a save starts within pause (3 s) + 2 looks (1 s each) + one read's wait (2 s) = 7 s of his last keystroke.
      const T = 1_010_000
      rev = 'r1'
      for (let t = T + 1000; t <= T + 1000 + wordTiming.pause; t += 1000) await autosaveWords(box.ctx, t)
      expect(readFileSync(path, 'utf8')).toBe('word export')
      expect((await tabOf(tabId))?.word).toMatchObject({ auto: true, since: false })
    } finally {
      wordTiming.read = was
    }
  })

  it("shows a refusal of the save by itself on its line, never Saving; a drive away is said as away and tried again, and the save that lands clears both", async () => {
    const { path, tabId } = await opened('Refused.docx', BLANK)
    await looks(1_000_000)
    rev = 'r1'
    farSays = NOT_REACHED
    await looks(2_000_000)
    expect((await tabOf(tabId))?.word).toMatchObject({ auto: true, since: true, refused: NOT_REACHED })
    expect(readFileSync(path).equals(BLANK)).toBe(true)
    // The laptop answers, its drive does not: no refusal, the line still saving, tried again on the next look.
    farSays = new NotReachable('J:').message
    await looks(3_000_000)
    expect((await tabOf(tabId))?.word?.refused).toBeUndefined()
    expect((await tabOf(tabId))?.word).toMatchObject({ since: true, away: expect.any(Number) })
    farSays = null
    await looks(4_000_000)
    expect(readFileSync(path, 'utf8')).toBe('word export')
    expect((await tabOf(tabId))?.word).toMatchObject({ since: false })
    expect((await tabOf(tabId))?.word?.refused).toBeUndefined()
    expect((await tabOf(tabId))?.word?.away).toBeUndefined()
  })

  it("⌘S writes the Word file at once, inside Word's pause, and once more only when he typed since", async () => {
    const { path, tabId } = await opened('Pressed.docx', BLANK)
    await looks(1_000_000)
    rev = 'r1'
    const writes0 = writes()
    // His ⌘S, the instant after his key: no look has seen the revision, and none waited the pause.
    expect(await call('work.files.wordSave', { tabId, auto: true })).toMatchObject({ at: expect.any(Number) })
    expect(readFileSync(path, 'utf8')).toBe('word export')
    expect(writes()).toBe(writes0 + 1)
    // Pressed again with nothing new: nothing is written.
    await call('work.files.wordSave', { tabId, auto: true })
    expect(writes()).toBe(writes0 + 1)
  })

  it("⌘S with nothing typed writes nothing, even on a file TempCode never saved", async () => {
    const { path, tabId } = await opened('Untouched.docx', 'their own bytes')
    await call('work.files.wordAuto', { tabId, on: true })
    await looks(1_000_000)
    const writes0 = writes()
    await call('work.files.wordSave', { tabId, auto: true })
    expect(writes()).toBe(writes0)
    expect(readFileSync(path, 'utf8')).toBe('their own bytes')
  })

  it("⌘S holds the file's turn from the press, so a save by itself the same instant waits and never meets its own bytes as a change", async () => {
    const { path, tabId } = await opened('Instant.docx', BLANK)
    await looks(1_000_000)
    rev = 'r1'
    await autosaveWords(box.ctx, 2_000_000)
    // His ⌘S reads the live revision slowly; the look that ends Word's pause comes meanwhile.
    let release!: () => void
    const gate = new Promise<void>((ok) => (release = ok))
    let first = true
    ;(box.ctx as { service: unknown }).service = {
      internal: async (route: string) => {
        if (route !== '/internal/docs/rev') return {}
        if (first) {
          first = false
          await gate
        }
        return { rev }
      }
    }
    const writes0 = writes()
    const pressed = call<{ at?: number; conflict?: unknown }>('work.files.wordSave', { tabId, auto: true })
    await new Promise((ok) => setTimeout(ok, 20))
    const look = autosaveWords(box.ctx, 2_005_000)
    await new Promise((ok) => setTimeout(ok, 50))
    release()
    await look
    expect(await pressed).toMatchObject({ at: expect.any(Number) })
    expect(readFileSync(path, 'utf8')).toBe('word export')
    // One write: the look found the turn taken and the revision saved.
    expect(writes()).toBe(writes0 + 1)
    expect((await tabOf(tabId))?.word?.stopped).toBeUndefined()
  })

  it('typed words save with the .tcdoc file unchanged: autosave follows the live revision, never the file time', async () => {
    const { path, doc, tabId } = await opened('Notes.docx', BLANK)
    const fileTime = statSync(doc).mtimeMs
    await looks(1_000_000)
    expect((await tabOf(tabId))?.word).toMatchObject({ auto: true })
    rev = 'r1'
    // Seen once: still typing, nothing goes yet.
    await autosaveWords(box.ctx, 2_000_000)
    expect(readFileSync(path).equals(BLANK)).toBe(true)
    expect((await tabOf(tabId))?.word).toMatchObject({ since: true })
    await autosaveWords(box.ctx, 2_005_000)
    expect(readFileSync(path, 'utf8')).toBe('word export')
    expect(statSync(doc).mtimeMs).toBe(fileTime)
    expect((await tabOf(tabId))?.word).toMatchObject({ auto: true, since: false })
  })

  it('never says saved for a revision the Word file was not written from', async () => {
    const { tabId } = await opened('Notes.docx', BLANK)
    await looks(1_000_000)
    rev = 'r1'
    await looks(2_000_000)
    expect((await tabOf(tabId))?.word).toMatchObject({ since: false })
    // He types again: until that revision is written the tab is not saved.
    rev = 'r2'
    await autosaveWords(box.ctx, 3_000_000)
    expect((await tabOf(tabId))?.word).toMatchObject({ since: true })
  })

  it('never marks saved an edit made while its export was being made', async () => {
    const { tabId } = await opened('Agenda.docx', BLANK)
    await looks(4_000_000)
    rev = 'r1'
    // He types while the export runs: the file gets r1's words, and r2 is still to save.
    exported.during = () => void (rev = 'r2')
    await call('work.files.wordSave', { tabId })
    exported.during = null
    await autosaveWords(box.ctx, 4_100_000)
    expect((await tabOf(tabId))?.word).toMatchObject({ since: true })
  })

  it('a revision posted during an export stays dirty and gets its own Word save', async () => {
    const { path, doc, tabId } = await opened('Live.docx', BLANK)
    const readRev = vi.spyOn(box.ctx.service, 'internal')
    vi.useFakeTimers()
    let post!: (notice: DocRevision) => void
    const stop = startFileAutosaves(box.ctx, (receive) => (post = receive, () => {}))
    let release!: () => void
    let releaseSecond!: () => void
    let began!: () => void
    const exporting = new Promise<void>((resolve) => { began = resolve })
    const first = new Promise<void>((resolve) => { release = resolve })
    const second = new Promise<void>((resolve) => { releaseSecond = resolve })
    let exports = 0
    exported.during = () => {
      if (++exports !== 1) return second
      began()
      return first
    }
    try {
      post({ doc, rev: 'r0', loaded: true })
      exported.data = Buffer.from('first edit')
      post({ doc, rev: 'r1' })
      await vi.advanceTimersByTimeAsync(wordTiming.pause - 1)
      expect(exports).toBe(0)
      await vi.advanceTimersByTimeAsync(1)
      await exporting
      exported.data = Buffer.from('second edit')
      post({ doc, rev: 'r2' })
      await vi.advanceTimersByTimeAsync(wordTiming.pause)
      expect(exports).toBe(1)
      expect((await tabOf(tabId))?.word?.since).toBe(true)
      release()
      await vi.waitFor(() => {
        expect(wordRow(box.ctx, WS, MAC, path)?.saved_rev).toBe('r1')
        expect(readFileSync(path, 'utf8')).toBe('first edit')
      })
      expect((await tabOf(tabId))?.word?.since).toBe(true)
      releaseSecond()
      await vi.advanceTimersByTimeAsync(1)
      await vi.waitFor(() => expect(wordRow(box.ctx, WS, MAC, path)?.saved_rev).toBe('r2'))
      expect(exports).toBe(2)
      expect(readFileSync(path, 'utf8')).toBe('second edit')
      expect((await tabOf(tabId))?.word?.since).toBe(false)
      expect(readRev).not.toHaveBeenCalled()
    } finally {
      release()
      releaseSecond()
      stop()
      exported.during = null
      exported.data = null
      vi.useRealTimers()
    }
  })

  it("a Word file of someone's saves by itself only once he chose it, and stops at a change made there until his press", async () => {
    const { path, tabId } = await opened('Plan.docx', 'word bytes')
    await looks(1_000_000)
    rev = 'r1'
    await looks(2_000_000)
    expect(readFileSync(path, 'utf8')).toBe('word bytes')
    expect((await tabOf(tabId))?.word?.auto).toBeUndefined()
    expect((await tabOf(tabId))?.word?.since).toBe(true)
    await call('work.files.wordAuto', { tabId, on: true })
    await looks(3_000_000)
    expect(readFileSync(path, 'utf8')).toBe('word export')
    writeFileSync(path, 'a colleague saved')
    rev = 'r2'
    await looks(4_000_000)
    expect(readFileSync(path, 'utf8')).toBe('a colleague saved')
    expect((await tabOf(tabId))?.word?.stopped).toBeGreaterThan(0)
    rev = 'r3'
    await looks(5_000_000)
    expect(readFileSync(path, 'utf8')).toBe('a colleague saved')
    // The header's Replace names the change the line shows; one made after it stops it again, said by the line.
    const stopped = (await tabOf(tabId))!.word!
    expect(stopped.stoppedVersion).toEqual(expect.any(String))
    writeFileSync(path, 'a colleague saved twice')
    expect(await call('work.files.wordSave', { tabId, replace: true, version: stopped.stoppedVersion })).toMatchObject({ conflict: {} })
    expect(readFileSync(path, 'utf8')).toBe('a colleague saved twice')
    const again = (await tabOf(tabId))!.word!
    expect(again.stoppedVersion).not.toBe(stopped.stoppedVersion)
    await call('work.files.wordSave', { tabId, replace: true, version: again.stoppedVersion })
    expect(readFileSync(path, 'utf8')).toBe('word export')
    expect((await tabOf(tabId))?.word?.stopped).toBeUndefined()
  })

  it("finds the record by the document the tab shows when the tab's address and the record were written apart", async () => {
    const { tabId, doc } = await opened('Plan.docx', 'word bytes')
    const page = JSON.parse((box.db.prepare(`SELECT page FROM work_files_tabs WHERE id = ?`).get(tabId) as { page: string }).page)
    box.db.prepare(`UPDATE work_files_tabs SET page = ? WHERE id = ?`).run(JSON.stringify({ ...page, copyOf: { ...page.copyOf, path: `${page.copyOf.path}.old` } }), tabId)
    await call('work.files.wordAuto', { tabId, on: true })
    expect((box.db.prepare(`SELECT auto FROM work_files_word WHERE doc = ?`).get(doc) as { auto: number }).auto).toBe(1)
  })

  it('his choice is kept on the host from his window on another computer (a key that may approve); a thread and a read key cannot set it', async () => {
    const { tabId } = await opened('Plan.docx', 'word bytes')
    await call('work.files.wordAuto', { tabId, on: true }, approver)
    expect((await tabOf(tabId))?.word?.auto).toBe(true)
    await expect(call('work.files.wordAuto', { tabId, on: false }, thread('t1'))).rejects.toThrow()
    await expect(call('work.files.wordAuto', { tabId, on: false }, reader)).rejects.toThrow()
    expect((await tabOf(tabId))?.word?.auto).toBe(true)
  })
})

describe('a Word file opened, whichever hears the replace first', () => {
  for (const order of ['the tab follows first', 'the record is made first'] as const) {
    it(`names its document in the record when ${order}`, async () => {
      // The tab store's own follow is registered when the Files state is first made.
      if (order === 'the tab follows first') filesState(box.ctx)
      const off = box.ctx.canvas.onReplaced((old, next) => wordFollowed(box.ctx, old, next))
      try {
        const opened = await openFar('Agenda.docx', 'word bytes')
        const folder = wordImportPlace(box.ctx, opened.copy, opened.item.id)
        const doc = join(folder!, 'Agenda.tcdoc')
        writeFileSync(doc, '{"doc":1}')
        box.ctx.canvas.replace(filesPaneOf(WS), opened.item.id, 'document', { at: 'file', host: HOST, path: doc }, 'Agenda')
        expect(wordRow(box.ctx, WS, MAC, opened.path)).toMatchObject({ doc })
        expect((await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === opened.tabId)?.word).toEqual({ since: false })
      } finally {
        off()
      }
    })
  }
})

describe('a Word file an older build opened, its document beside the copy with his edits', () => {
  it('is adopted at start as the kept document: never deleted with its tab, opened again for the Word file', async () => {
    const opened = await openFar('Screening.docx', 'word bytes')
    // As 1.0.367 left it: no record, and the document made beside the copy in the copy's own folder.
    box.db.prepare(`DELETE FROM work_files_word`).run()
    const doc = join(dirname(opened.copy), 'Screening.tcdoc')
    writeFileSync(doc, '{"his":"edits"}')
    box.ctx.canvas.replace(filesPaneOf(WS), opened.item.id, 'document', { at: 'file', host: HOST, path: doc }, 'Screening')
    expect(adoptWordCopies(box.ctx, (id) => filesState(box.ctx).tabs.list(id).tabs)).toBe(1)
    expect(wordRow(box.ctx, WS, MAC, opened.path)).toMatchObject({ doc, version: '' })
    // Adopting twice adds nothing.
    expect(adoptWordCopies(box.ctx, (id) => filesState(box.ctx).tabs.list(id).tabs)).toBe(0)
    expect((await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === opened.tabId)?.word).toEqual({ since: true })
    // His tab closes: the pillars' drops, the office pillar's first, leave the document where it lies.
    await call('work.files.tabClose', { tabId: opened.tabId })
    for (const items of box.removed.splice(0)) {
      dropItemCopies(box.ctx, items)
      await wordsLeft(box.ctx, items)
    }
    expect(readFileSync(doc, 'utf8')).toBe('{"his":"edits"}')
    const again = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path: opened.path }, name: 'Screening.docx' })
    expect(again.item).toMatchObject({ kind: 'document', source: { path: doc } })
    // Copy Teams files off keeps it as well.
    await officeHandle({ id: '1', method: 'work.office.filesCopySet', params: { workspaceId: WS, on: false } } as never, box.ctx, window, () => null)
    expect(existsSync(doc)).toBe(true)
  })

  it("Save as Word knows the file unchanged by the copy's own bytes beside it, with no version on record, and writes", async () => {
    const opened = await openFar('Screening.docx', 'word bytes')
    box.db.prepare(`DELETE FROM work_files_word`).run()
    const doc = join(dirname(opened.copy), 'Screening.tcdoc')
    writeFileSync(doc, '{"his":"edits"}')
    box.ctx.canvas.replace(filesPaneOf(WS), opened.item.id, 'document', { at: 'file', host: HOST, path: doc }, 'Screening')
    adoptWordCopies(box.ctx, (id) => filesState(box.ctx).tabs.list(id).tabs)
    const got = await call<{ at?: number }>('work.files.wordSave', { tabId: opened.tabId })
    expect(got.at).toBeGreaterThan(0)
    expect(readFileSync(opened.path, 'utf8')).toBe('word export')
    // A colleague's save after that is a change: never written over without his Replace.
    writeFileSync(opened.path, 'a colleague saved')
    writeFileSync(doc, '{"his":"more"}')
    const clash = await call<{ conflict?: { changed: number } }>('work.files.wordSave', { tabId: opened.tabId })
    expect(clash.conflict?.changed).toBeGreaterThan(0)
    expect(readFileSync(opened.path, 'utf8')).toBe('a colleague saved')
  })
})

describe('Save as Word to a folder he picks', () => {
  const doc = () => ({ at: 'file' as const, host: HOST, path: join(box.folder, 'Run of show.tcdoc') })
  let n = 0
  const op = () => `op-word-${++n}-0000`
  // The document he saves is open in the workspace, as the dialog's item is.
  beforeEach(async () => void (await call('work.files.open', { ref: doc() })))

  it("exports only a document open in the named workspace: another job's, or one open nowhere, is refused and nothing is written", async () => {
    const theirs = { at: 'file' as const, host: HOST, path: join(box.otherFolder, 'Payroll notes.tcdoc') }
    writeFileSync(theirs.path, '{}')
    await call('work.files.open', { workspaceId: 'w2', ref: theirs })
    await expect(call('work.files.saveAsWord', { source: theirs, at: { at: 'place', id: 'folder' }, op: op() })).rejects.toThrow('That document is not open in this workspace.')
    await expect(call('work.files.saveAsWord', { source: { at: 'lifeos', table: 'docs', id: 'd-elsewhere' }, at: { at: 'place', id: 'folder' }, op: op() })).rejects.toThrow('That document is not open in this workspace.')
    expect(readdirSync(box.folder).filter((f) => f.endsWith('.docx'))).toEqual([])
    // The document open here still goes.
    expect((await call<{ name: string }>('work.files.saveAsWord', { source: doc(), at: { at: 'place', id: 'folder' }, op: op() })).name).toBe('Plan.docx')
  })

  it('writes the export as a new .docx into a library folder here under a free name, never over the file there', async () => {
    const general = join(box.team, 'General')
    const got = await call<{ name: string; ref: { path: string } }>('work.files.saveAsWord', { source: doc(), at: { at: 'file', host: HOST, path: general }, op: op() })
    // Plan.docx is there already: the export lands beside it, and that file is untouched.
    expect(got.name).toBe('Plan 2.docx')
    expect(readFileSync(join(general, 'Plan 2.docx'), 'utf8')).toBe('word export')
    expect(readFileSync(join(general, 'Plan.docx'), 'utf8')).toBe('word')
    // His own name, with the form's extension added.
    const named = await call<{ name: string }>('work.files.saveAsWord', { source: doc(), at: { at: 'file', host: HOST, path: general }, name: 'Run of show', op: op() })
    expect(named.name).toBe('Run of show.docx')
    // The same press again (its operation id) answers what it did, and makes nothing twice.
    const id = op()
    await call('work.files.saveAsWord', { source: doc(), at: { at: 'place', id: 'folder' }, op: id })
    await call('work.files.saveAsWord', { source: doc(), at: { at: 'place', id: 'folder' }, op: id })
    expect(readdirSync(box.folder).filter((f) => f.endsWith('.docx'))).toEqual(['Plan.docx'])
  })

  it("writes into a library on his Mac through the Mac's own door, never over a file there", async () => {
    const general = join(mac.team, 'General')
    const got = await call<{ name: string; ref: { host: string; path: string } }>('work.files.saveAsWord', { source: doc(), at: { at: 'file', host: MAC, path: general }, op: op() })
    expect(far.map((c) => `${c.verb}:${c.args.into}`)).toEqual(['writeBack:true'])
    expect(got).toMatchObject({ name: 'Plan 2.docx', ref: { host: MAC, path: join(general, 'Plan 2.docx') } })
    expect(readFileSync(join(general, 'Plan 2.docx'), 'utf8')).toBe('word export')
    expect(readFileSync(join(general, 'Plan.docx'), 'utf8')).toBe('word')
    // The file it made is followed to the cloud as any write of ours there: the Mac alone says it lies in a library.
    expect(cloudOf(WS, MAC, got.ref.path)).toBeUndefined()
    setUploadReader(async () => false)
    await lookAll(box.ctx, () => Date.now() + uploadTiming.every)
    expect(cloudOf(WS, MAC, got.ref.path)).toMatchObject({ is: 'uploading' })
  })

  it('refuses a thread, a read key and a key that may not approve, and writes nothing', async () => {
    const here = { at: 'file' as const, host: HOST, path: join(box.team, 'General') }
    const there = { at: 'file' as const, host: MAC, path: join(mac.team, 'General') }
    await expect(call('work.files.saveAsWord', { source: doc(), at: here, op: op() }, thread('t1'))).rejects.toThrow('files_* tools')
    await expect(call('work.files.saveAsWord', { source: doc(), at: { at: 'place', id: 'folder' }, op: op() }, reader)).rejects.toThrow('This key may not change files.')
    // A key whose roots reach the library is still not his hand there without approve.
    box.roots.push(box.team)
    await expect(call('work.files.saveAsWord', { source: doc(), at: here, op: op() }, phone)).rejects.toThrow('this key may not change it')
    await expect(call('work.files.saveAsWord', { source: doc(), at: there, op: op() }, phone)).rejects.toThrow('this key may not change it')
    expect(far).toEqual([])
    expect(readdirSync(join(box.team, 'General')).filter((f) => f.endsWith('.docx'))).toEqual(['Plan.docx'])
    // A key that may approve is his own hand.
    expect((await call<{ name: string }>('work.files.saveAsWord', { source: doc(), at: here, op: op() }, approver)).name).toBe('Plan 2.docx')
  })
})

describe("saved is not uploaded: a Mac's OneDrive says when it has the file", () => {
  /** The sweep's own clock: another host's file is asked `every` after our write. */
  const swept = () => Date.now() + uploadTiming.every
  const cloudOfTab = async (tabId: string) => (await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === tabId)?.cloud

  it('says nothing until the Mac answers, then uploading, then uploaded once its OneDrive item is, as the Mac reads it', async () => {
    let uploaded: boolean | null = false
    const asked: string[] = []
    setUploadReader(async (path) => (asked.push(path), uploaded))
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'workbook one')
    await editorSaves(copy, 'workbook two')
    await settled()
    // the Mac alone knows whether the file lies in a folder OneDrive syncs
    expect(await cloudOfTab(tabId)).toBeUndefined()
    await lookAll(box.ctx, swept)
    expect(asked).toEqual([path])
    expect(await cloudOfTab(tabId)).toMatchObject({ is: 'uploading' })
    uploaded = true
    await lookAll(box.ctx, swept)
    expect(await cloudOfTab(tabId)).toMatchObject({ is: 'uploaded' })
  })

  it("never says In Teams of a colleague's version that synced down over our write: the Mac's flag counts only for our own bytes", async () => {
    setUploadReader(async () => true)
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'workbook one')
    await editorSaves(copy, 'workbook two')
    await settled()
    // A colleague's save comes down from OneDrive before the first look: the file's flag is of their bytes.
    writeFileSync(path, 'a colleague saved, synced down')
    await lookAll(box.ctx, swept)
    expect(await cloudOfTab(tabId)).toBeUndefined()
  })

  it("keeps the computer's own line where its holder cannot read OneDrive (a PC), and asks no more", async () => {
    let asks = 0
    setUploadReader(async () => (asks++, null))
    const { copy, tabId } = await openFar('Roster.xlsx', 'workbook one')
    await editorSaves(copy, 'workbook two')
    await settled()
    await lookAll(box.ctx, swept)
    await lookAll(box.ctx, swept)
    expect(await cloudOfTab(tabId)).toBeUndefined()
    expect(await backOf(tabId)).toMatchObject({ is: 'ok', writes: 1, held: 1 })
    expect(asks).toBe(1)
  })

  it('asks the Mac once a sweep for all its files, and a host that does not answer holds up no other', async () => {
    const asked: string[] = []
    setUploadReader(async (path) => (asked.push(path), false))
    const files: Awaited<ReturnType<typeof openFar>>[] = []
    for (const name of ['A.xlsx', 'B.xlsx', 'C.xlsx']) {
      const opened = await openFar(name, `${name} one`)
      await editorSaves(opened.copy, `${name} two`)
      files.push(opened)
    }
    await settled()
    // A PC whose link holds every ask and never answers.
    const real = (box.ctx as unknown as { peer: (this: unknown, host: string) => unknown }).peer
    Object.assign(box.ctx, { peer: (host: string) => (host === 'env_pc' ? { call: () => new Promise(() => undefined) } : real.call(box.ctx, host)) })
    uploadWrote(box.ctx, { workspace_id: WS, host: 'env_pc', path: 'C:\\Team\\D.xlsx', vm: false })
    const was = uploadTiming.ask
    uploadTiming.ask = 50
    try {
      far.length = 0
      await lookAll(box.ctx, swept)
      const ups = far.filter((c) => c.verb === 'uploaded')
      expect(ups).toHaveLength(1)
      expect((ups[0]!.args.refs as unknown[]).length).toBe(3)
      expect(asked.sort()).toEqual(files.map((f) => f.path).sort())
      for (const f of files) expect(await cloudOfTab(f.tabId)).toMatchObject({ is: 'uploading' })
    } finally {
      uploadTiming.ask = was
    }
  })

  it("never lets an answer about an earlier write mark a newer one uploaded", async () => {
    let answer!: (v: boolean) => void
    setUploadReader(() => new Promise((resolve) => (answer = resolve)))
    const { copy, tabId } = await openFar('Roster.xlsx', 'workbook one')
    await editorSaves(copy, 'workbook two')
    await settled()
    const looking = lookAll(box.ctx, swept)
    await new Promise((r) => setTimeout(r, 20))
    // A newer save lands while the Mac is asked about the older one.
    await editorSaves(copy, 'workbook three')
    await settled()
    answer(true)
    await looking
    expect(await cloudOfTab(tabId)).not.toMatchObject({ is: 'uploaded' })
    // Asked again after the newer write, the Mac's yes is of it: only that one says In Teams.
    const again = lookAll(box.ctx, swept)
    await new Promise((r) => setTimeout(r, 20))
    answer(true)
    await again
    expect(await cloudOfTab(tabId)).toMatchObject({ is: 'uploaded' })
  })

  it('tells no cloud from the moment a new send leaves, and an answer asked before it is of the older bytes', async () => {
    let uploaded = true
    let answer: ((v: boolean) => void) | null = null
    setUploadReader(() => (answer ? new Promise((resolve) => (answer = resolve)) : Promise.resolve(uploaded)))
    const { copy, tabId } = await openFar('Roster.xlsx', 'workbook one')
    await editorSaves(copy, 'workbook two')
    await settled()
    await lookAll(box.ctx, swept)
    expect(await cloudOfTab(tabId)).toMatchObject({ is: 'uploaded' })
    // A look is under way when the next save's send leaves and is held on its way to the Mac.
    answer = () => undefined
    const looking = lookAll(box.ctx, swept)
    await new Promise((r) => setTimeout(r, 20))
    let open!: () => void
    hold = new Promise((r) => (open = r))
    await editorSaves(copy, 'workbook three')
    await new Promise((r) => setTimeout(r, 20))
    expect(await backOf(tabId)).toMatchObject({ is: 'sending' })
    expect(await cloudOfTab(tabId)).toBeUndefined()
    // The Mac's yes about the older bytes lands while the send is out: nothing is told of the new ones.
    answer!(true)
    await looking
    expect(await cloudOfTab(tabId)).toBeUndefined()
    answer = null
    uploaded = false
    await lookAll(box.ctx, swept)
    expect(await cloudOfTab(tabId)).toBeUndefined()
    open()
    await settled()
    // The send landed: from here its own write is followed.
    await lookAll(box.ctx, swept)
    expect(await cloudOfTab(tabId)).toMatchObject({ is: 'uploading' })
  })

  it("asks nothing of a write younger than a sweep's wait, though a timer from an earlier save runs the sweep", async () => {
    // The Mac's flag is still the last bytes' for a moment after each write: read too soon, it says uploaded.
    const asked: string[] = []
    setUploadReader(async (path) => (asked.push(path), true))
    const { copy, tabId } = await openFar('Roster.xlsx', 'workbook one')
    await editorSaves(copy, 'workbook two')
    await settled()
    await lookAll(box.ctx, swept)
    expect(await cloudOfTab(tabId)).toMatchObject({ is: 'uploaded' })
    asked.length = 0
    await editorSaves(copy, 'workbook three')
    await settled()
    // The earlier save's timer fires just after this write.
    await lookAll(box.ctx)
    expect(asked).toEqual([])
    expect(await cloudOfTab(tabId)).toBeUndefined()
    await lookAll(box.ctx, swept)
    expect(await cloudOfTab(tabId)).toMatchObject({ is: 'uploaded' })
  })

  it("is the workspace's host's question alone", async () => {
    const out = filesHandle({ id: '1', method: 'work.files.uploaded', params: { workspaceId: WS, ref: { at: 'file', host: MAC, path: join(mac.team, 'General', 'x.xlsx') } } } as never, mac.ctx, window)
    await expect(out).rejects.toThrow("Only the workspace's own host asks this.")
  })
})


describe('a far copy in one pass', () => {
  const MB = 1024 * 1024
  const big = (n: number, seed = 1): string => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + ((i * seed) % 26))).join('')
  const scratch = (): string[] => {
    const out: string[] = []
    const walk = (dir: string): void => {
      if (!existsSync(dir)) return
      for (const d of readdirSync(dir, { withFileTypes: true })) {
        const at = join(dir, d.name)
        if (d.isDirectory()) walk(at)
        else if (/\.part-/.test(d.name)) out.push(at)
      }
    }
    walk(copyDirOf(box.ctx.dataDir, filesPaneOf(WS)))
    return out
  }
  const pieces = () => far.filter((c) => c.verb === 'filesRead').map((c) => c.args.offset)

  it('asks each piece once, writes the copy once, and hashes it on the way in: the record names the bytes that came', async () => {
    const before = { ...copyCounts }
    const bytes = big(9 * MB)
    const { copy, path } = await openFar('Roster.xlsx', bytes)
    // 256 KB, then 4 MB pieces: each offset once.
    const asked = pieces()
    expect(asked).toEqual([...new Set(asked)])
    expect(asked).toHaveLength(Math.ceil((9 * MB - 256 * 1024) / (4 * MB)) + 1)
    expect(copyCounts.commits - before.commits).toBe(1)
    expect(copyCounts.staged - before.staged).toBe(1)
    expect(readFileSync(copy, 'utf8')).toBe(bytes)
    expect(copyRecord(box.ctx, WS, MAC, path)!.sent).toBe(createHash('sha256').update(bytes).digest('hex'))
    expect(scratch()).toEqual([])
  })

  it('leaves no tab and no scratch when the file changes under every read, its host refuses, or the open is cancelled after a piece', async () => {
    const path = join(mac.team, 'General', 'Moving.xlsx')
    writeFileSync(path, big(9 * MB))
    const open = (signal?: AbortSignal) => filesHandle({ id: '1', method: 'work.files.open', params: { workspaceId: WS, ref: { at: 'file', host: MAC, path }, name: 'Moving.xlsx' } } as never, box.ctx, window, signal)
    const tabs = async () => (await call<FilesTabs>('work.files.tabs', {})).tabs.filter((t) => t.name === 'Moving.xlsx')
    // Changed while it was read, every time: refused after one more read.
    let n = 0
    readGate = async () => {
      if (++n % 2 === 0) shiftMtime(path, n)
    }
    await expect(open()).rejects.toThrow('changed while it was read')
    expect(scratch()).toEqual([])
    expect(await tabs()).toEqual([])
    // Its host stops answering after the first piece (a revoke, a move away).
    n = 0
    readGate = async () => {
      if (++n === 2) refuse = 'That file is not in a library this host syncs.'
    }
    await expect(open()).rejects.toThrow('not in a library')
    refuse = null
    expect(scratch()).toEqual([])
    expect(await tabs()).toEqual([])
    // He let it go after its first piece.
    const stop = new AbortController()
    n = 0
    readGate = async () => {
      if (++n === 2) stop.abort()
    }
    await expect(open(stop.signal)).rejects.toThrow()
    readGate = null
    expect(scratch()).toEqual([])
    expect(await tabs()).toEqual([])
  })
})

describe('each copy its own file', () => {
  /** His other window's save of the copy, under the lock every editor of it takes (`refKey` of the copy here). */
  const secondWindowSaves = async (copy: string, bytes: string): Promise<void> => {
    const got = await saveFile({ roots: [dirname(copy)] }, refKey({ at: 'file', host: HOST, path: copy }), copy, Buffer.from(bytes), versionWord(await versionOf(copy)))
    expect('version' in got).toBe(true)
  }

  it('Keep Both, then the original opened again: two copies, each with its own bytes and its own file, and closing either leaves the other', async () => {
    const { path, tabId, copy } = await openFar('Roster.xlsx', 'original')
    writeFileSync(path, 'colleague')
    await editorSaves(copy, 'my edits')
    await settled()
    await call<FilesTabs>('work.files.copyKeep', { tabId })
    const mine = join(dirname(path), 'Roster (mine).xlsx')
    const second = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path } })
    const theirs = canvasSourcePath(second.item!.source)!
    expect(theirs).not.toBe(copy)
    expect(dirname(theirs)).not.toBe(dirname(copy))
    expect(readFileSync(copy, 'utf8')).toBe('my edits')
    expect(readFileSync(theirs, 'utf8')).toBe('colleague')
    // Each edit goes to its own file.
    await editorSaves(copy, 'my edits, again')
    await editorSaves(theirs, 'colleague, with mine')
    await settled()
    expect(readFileSync(mine, 'utf8')).toBe('my edits, again')
    expect(readFileSync(path, 'utf8')).toBe('colleague, with mine')
    // Closing the original's tab takes its copy alone.
    await call('work.files.tabClose', { tabId: second.tabId })
    await new Promise((r) => setTimeout(r, 5))
    await settled()
    expect(existsSync(theirs)).toBe(false)
    expect(readFileSync(copy, 'utf8')).toBe('my edits, again')
    await editorSaves(copy, 'my edits, thrice')
    await settled()
    expect(readFileSync(mine, 'utf8')).toBe('my edits, thrice')
  })

  it('a Keep Both whose answer was lost after the file was made makes no second file when he presses it again', async () => {
    const { path, tabId, copy } = await openFar('Roster.xlsx', 'original')
    writeFileSync(path, 'colleague')
    await editorSaves(copy, 'my edits')
    await settled()
    loseReply = true
    await expect(call('work.files.copyKeep', { tabId })).rejects.toThrow()
    const kept = await call<FilesTabs>('work.files.copyKeep', { tabId })
    expect(readdirSync(dirname(path)).filter((name) => name.includes('(mine)'))).toEqual(['Roster (mine).xlsx'])
    expect(kept.tabs.find((t) => t.id === tabId)).toMatchObject({ copyOf: { host: MAC, path: join(dirname(path), 'Roster (mine).xlsx') } })
    // A later conflict's Keep Both is a new press: it makes its own file.
    writeFileSync(join(dirname(path), 'Roster (mine).xlsx'), 'colleague again')
    await editorSaves(copy, 'my edits again')
    await settled()
    await call('work.files.copyKeep', { tabId })
    expect(readdirSync(dirname(path)).filter((name) => name.includes('(mine')).sort()).toEqual(['Roster (mine) (mine).xlsx', 'Roster (mine).xlsx'])
  })

  it('the outgoing link dropping after Keep Both made the file is a lost answer too: the next press makes no second file (E R18-S1)', async () => {
    const { path, tabId, copy } = await openFar('Roster.xlsx', 'original')
    writeFileSync(path, 'colleague')
    await editorSaves(copy, 'my edits')
    await settled()
    loseReply = 'dropped'
    await expect(call('work.files.copyKeep', { tabId })).rejects.toThrow()
    await call<FilesTabs>('work.files.copyKeep', { tabId })
    expect(readdirSync(dirname(path)).filter((name) => name.includes('(mine)'))).toEqual(['Roster (mine).xlsx'])
  })

  it('Reload puts the file in the copy whole: a reader that had the copy open reads its old bytes, never part of the new', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'ours')
    writeFileSync(path, 'theirs, a good deal longer')
    await editorSaves(copy, 'mine')
    await settled()
    const { openSync, closeSync } = await import('node:fs')
    const fd = openSync(copy, 'r')
    try {
      await call('work.files.copyReload', { tabId })
      expect(readFileSync(fd, 'utf8')).toBe('mine')
    } finally {
      closeSync(fd)
    }
    expect(readFileSync(copy, 'utf8')).toBe('theirs, a good deal longer')
  })

  it('Reload drops nothing his other window saved while the file was read, or after the question he answered', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'ours')
    writeFileSync(path, 'theirs')
    await editorSaves(copy, 'mine')
    await settled()
    let go!: () => void
    const gate = new Promise<void>((r) => (go = r))
    readGate = () => gate
    const reloading = call('work.files.copyReload', { tabId })
    await new Promise((r) => setTimeout(r, 5))
    await secondWindowSaves(copy, 'his other window')
    go()
    await expect(reloading).rejects.toThrow(/edited/)
    readGate = null
    expect(readFileSync(copy, 'utf8')).toBe('his other window')
    expect(copyRecord(box.ctx, WS, MAC, path)).toMatchObject({ state: 'changed', writes: 2 })
    // The question he answered named one write; the copy holds two now: nothing is dropped.
    await expect(call('work.files.copyReload', { tabId, writes: 1 })).rejects.toThrow(/edited/)
    expect(readFileSync(copy, 'utf8')).toBe('his other window')
    // Asked again with what it holds now, Reload takes theirs.
    await call('work.files.copyReload', { tabId, writes: 2 })
    expect(readFileSync(copy, 'utf8')).toBe('theirs')
  })

  it('a closed copy that cannot be read keeps its record and folder, and goes once it reads as held', async () => {
    const { chmodSync } = await import('node:fs')
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    chmodSync(copy, 0)
    await call('work.files.tabClose', { tabId })
    await new Promise((r) => setTimeout(r, 5))
    await settled()
    expect(copyRecord(box.ctx, WS, MAC, path)).toMatchObject({ closed: 1 })
    chmodSync(copy, 0o600)
    expect(readFileSync(copy, 'utf8')).toBe('one')
    retryWaiting(box.ctx, [MAC])
    await settled()
    expect(copyRecord(box.ctx, WS, MAC, path)).toBeNull()
    expect(existsSync(copy)).toBe(false)
  })

  it('an edit landing while a closed copy is let go keeps the copy, and that edit is sent', async () => {
    const { path, copy, tabId } = await openFar('Roster.xlsx', 'one')
    let free!: () => void
    const freed = new Promise<void>((r) => (free = r))
    // An editor's last save under way, holding the copy's lock as it writes.
    const last = withFileLocks([refKey({ at: 'file', host: HOST, path: copy })], async () => {
      await freed
      writeFileSync(copy, 'two')
      fileWritten(copy)
    })
    await call('work.files.tabClose', { tabId })
    await new Promise((r) => setTimeout(r, 5))
    free()
    await last
    await new Promise((r) => setTimeout(r, 5))
    await settled()
    expect(readFileSync(path, 'utf8')).toBe('two')
    expect(copyRecord(box.ctx, WS, MAC, path)).toBeNull()
  })

  it('two records an older build left on one copy are each given their own: the newer keeps it, the older a copy of it that sends nothing', async () => {
    const roster = await openFar('Roster.xlsx', 'roster')
    const plan = await openFar('Plan.xlsx', 'plan')
    // As an older build left them: Plan's record and its tab's item name Roster's copy, and Roster's copy is the newer.
    box.db.prepare(`UPDATE work_files_copies SET copy = ?, dir = ?, at = 1 WHERE path = ?`).run(roster.copy, dirname(roster.copy), plan.path)
    box.db.prepare(`UPDATE work_files_tabs SET item_id = ? WHERE id = ?`).run(roster.item.id, plan.tabId)
    ownCopyFolders(box.ctx)
    const r = copyRecord(box.ctx, WS, MAC, roster.path)!
    const p = copyRecord(box.ctx, WS, MAC, plan.path)!
    expect(r.copy).toBe(realpathSync(roster.copy))
    expect(p.copy).not.toBe(r.copy)
    expect(p.dir).not.toBe(r.dir)
    expect(readFileSync(p.copy, 'utf8')).toBe('roster')
    // Its bytes are not its file's: nothing goes to Plan until his Reload or Keep Both.
    expect(p.state).toBe('changed')
    const planTab = (await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === plan.tabId)!
    expect(canvasSourcePath(box.canvas.get(planTab.itemId!)!.source)).toBe(p.copy)
    const rosterTab = (await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === roster.tabId)!
    expect(canvasSourcePath(box.canvas.get(rosterTab.itemId!)!.source)).toBe(roster.copy)
    await settled()
    expect(readFileSync(plan.path, 'utf8')).toBe('plan')
    // Run again, it finds nothing to do.
    ownCopyFolders(box.ctx)
    expect(copyRecord(box.ctx, WS, MAC, plan.path)!.copy).toBe(p.copy)
  })
})

describe('a copy that saves nowhere', () => {
  const removedHooks = async (): Promise<void> => {
    for (const items of box.removed.splice(0)) {
      dropItemCopies(box.ctx, items)
      await staysLeft(box.ctx, items)
    }
  }
  const tabOf = async (tabId: string) => (await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === tabId)
  const touch = (path: string, bytes: string): void => {
    writeFileSync(path, bytes)
    shiftMtime(path, 5_000)
  }
  let off: () => void
  beforeEach(() => {
    Object.assign(box.ctx, { service: { internal: async () => ({}) } })
    off = box.ctx.canvas.onReplaced((old, next) => stayFollowed(box.ctx, old, next))
  })
  afterEach(() => off())

  it('a workbook whose computer named no version: edits stay in the tab, are kept on close and shown again, and nothing is sent', async () => {
    noVersion = true
    const { path, copy, tabId } = await openFar('Old.xlsx', 'one')
    expect(copyRecord(box.ctx, WS, MAC, path)).toBeNull()
    expect(await tabOf(tabId)).toMatchObject({ stays: { edited: false } })
    touch(copy, 'mine')
    expect((await tabOf(tabId))?.stays).toEqual({ edited: true })
    await call('work.files.tabClose', { tabId })
    await removedHooks()
    expect(readFileSync(copy, 'utf8')).toBe('mine')
    const again = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path }, name: 'Old.xlsx' })
    expect(canvasSourcePath(again.item!.source)).toBe(copy)
    expect(again.item!.kind).toBe('sheet')
    expect(readFileSync(copy, 'utf8')).toBe('mine')
    expect(far.filter((c) => c.verb === 'filesRead')).toHaveLength(1)
    // No way back was made up for it.
    expect(writes()).toBe(0)
    expect(readFileSync(path, 'utf8')).toBe('one')
    expect((await tabOf(again.tabId!))?.back).toBeUndefined()
  })

  it('one he did not edit goes with its tab, and Discard drops one he did', async () => {
    noVersion = true
    const deck = await openFar('Old.pptx', 'deck')
    await call('work.files.tabClose', { tabId: deck.tabId })
    await removedHooks()
    expect(existsSync(dirname(deck.copy))).toBe(false)
    const book = await openFar('Old.xlsx', 'one')
    touch(book.copy, 'mine')
    // Discard is his press alone.
    await expect(call('work.files.tabClose', { tabId: book.tabId, discard: true }, phone)).rejects.toThrow()
    await call('work.files.tabClose', { tabId: book.tabId, discard: true })
    await removedHooks()
    expect(existsSync(dirname(book.copy))).toBe(false)
    const again = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path: book.path }, name: 'Old.xlsx' })
    expect(readFileSync(canvasSourcePath(again.item!.source)!, 'utf8')).toBe('one')
  })

  it('an .rtf opened as a document: his edits in the document made of it are kept on close and opened again', async () => {
    const { path, copy, tabId, item } = await openFar('Notes.rtf', '{\\rtf1 notes}')
    expect(item.kind).toBe('document')
    // The importer makes the document beside the copy, and the tab follows it.
    const doc = join(dirname(copy), 'Notes.tcdoc')
    writeFileSync(doc, 'made')
    const full = box.canvas.get(item.id)!
    box.ctx.canvas.replace(full.sessionId, full.id, 'document', { at: 'file', host: HOST, path: doc }, 'Notes.tcdoc')
    expect((await tabOf(tabId))?.stays).toEqual({ edited: false })
    touch(doc, 'his words')
    expect((await tabOf(tabId))?.stays).toEqual({ edited: true })
    await call('work.files.tabClose', { tabId })
    await removedHooks()
    expect(readFileSync(doc, 'utf8')).toBe('his words')
    const again = await call<FilesOpened>('work.files.open', { ref: { at: 'file', host: MAC, path }, name: 'Notes.rtf' })
    expect(again.item).toMatchObject({ kind: 'document' })
    expect(canvasSourcePath(again.item!.source)).toBe(realpathSync(doc))
    expect(writes()).toBe(0)
  })

  it('keeps a document whose words the service could not store', async () => {
    const { tabId, copy, item } = await openFar('Notes.odt', 'odt')
    const doc = join(dirname(copy), 'Notes.tcdoc')
    writeFileSync(doc, 'made')
    const full = box.canvas.get(item.id)!
    box.ctx.canvas.replace(full.sessionId, full.id, 'document', { at: 'file', host: HOST, path: doc }, 'Notes.tcdoc')
    Object.assign(box.ctx, { service: { internal: async () => Promise.reject(new Error('service down')) } })
    await call('work.files.tabClose', { tabId })
    await removedHooks()
    expect(existsSync(doc)).toBe(true)
  })

  it('the old text copy stays read only, with no record', async () => {
    noVersion = true
    const { item, tabId } = await openFar('Agenda.md', 'agenda')
    expect((await tabOf(tabId))?.stays).toBeUndefined()
    const read = await call<{ locked?: string }>('work.files.read', { ref: item.source, itemId: item.id, offset: 0, length: 1000 })
    expect(read.locked).toBeTruthy()
  })
})
