import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { NAME_TAKEN } from './write'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClientRequestSchema } from '@shared/contract'
import type { FileDone, FilesOpened, FilesListing, FilesPlaces, FilesTabs } from '@shared/contract-work-files'
import { canvasSourcePath, NOT_UNDONE } from '@shared/work'
import type { OutboxItem } from '@shared/contract-work-outbox'
import { refKey } from '@shared/work/files'
import { vmCanOf } from '@shared/work/filePlaces'
import type { ActKindDef, Caller, WorkCtx } from '../modules'
import { ActKinds } from '../outbox/kinds'
import { Outbox } from '../outbox/outbox'
import { ensureResults, Results } from '../outbox/results'
import { ensureOutboxTables, HeldStore } from '../outbox/store'
import { fileActKind, filesTools } from './tools'
import { fenceRequest, FenceError } from '../../remote/fence'
import { setVmCall, VmUnreachable } from '../office/vm/link'
import { PeerAnswerLost, PeerCallDropped } from '../../remote/peerCalls'
import { OfficeError } from '../office/carrier'
import { setVmState } from '../office/vm/office'
import { setCopyAllowed } from '../office/files/library'
import { copyRecord } from './copies'
import { closeFilesState } from './handle'
import { files } from './index'
import { forgetVmLists } from './places/teams'
import { makeBytes } from './verbs'
import { guestOutcomes, writerOutcome } from './vmVerbs'
import { changeDigest, setThreadsMayWrite } from './policy'
import { settleTrash } from './trash'
import { carryPut } from './carry'
import { cloudOf, forgetUploads, lookAll } from './uploads'
import { approver, at, HOST, peer, phone, thread, window, WS, type Rig, makeRig } from './testkit'

// Save as Word to… writes the Work service's Word export; here a stand-in's bytes.
vi.mock('../formats/exporter', () => ({ exportDoc: async () => ({ name: 'Minutes.docx', data: Buffer.from('word export').toString('base64'), warnings: [] }) }))

/**
 * New, rename, move, edit and delete in a library OneDrive syncs in the Windows VM (vmVerbs.ts), with the guest's
 * helper stood in through `setVmCall`: each verb's call and its answer, the helper's own verb list as the gate, the
 * door's cells for a place others can open, a lost answer asked again by its id, and the listener's fence.
 */

const TOP = 'C:\\Users\\tcuser\\Dummy U\\Esports Staff - Documents'
const GENERAL = `${TOP}\\General`
const VERBS = ['files.mkdir', 'files.rename', 'files.move', 'files.write', 'files.recycle', 'files.restore', 'files.outcome', 'files.proven', 'files.record']
const OLD_HELPER = "Files in the Windows VM cannot be changed from here yet. Open it there."

interface Call {
  verb: string
  args: Record<string, unknown>
}

describe.skipIf(process.platform === 'win32')('the Windows VM changed through its helper', () => {
  let rig: Rig
  let calls: Call[]
  /** what the stand-in guest holds, by lowercased path */
  let disk: Map<string, { path: string; dir: boolean; data: string; modified: number }>
  /** the stand-in's own journal: an op answered once */
  let journal: Map<string, unknown>
  let lose: number
  let refuseRecycle: boolean
  /** where the stand-in says a delete went with no bin entry (a cloud's bin), when set */
  let goneTo: 'onedrive' | 'team' | 'pc' | null
  /** runs while the stand-in's Recycle Bin takes a file: his words landing in its copy meanwhile */
  let onRecycle: (() => void) | null
  /** what the stand-in's `files.stat` says of OneDrive's upload (absent: a helper that cannot say) */
  let synced: boolean | undefined
  /** the stand-in's Recycle Bin: where each thing lies there, and the path it had */
  let recycled: Map<string, { path: string; f: { path: string; dir: boolean; data: string; modified: number } }>
  /** the stand-in helper's staged copies from another computer, by op */
  let staging: Map<string, Buffer>

  /**
   * Each thing's creation time and its file id as the stand-in keeps them, which a rename or a move keeps; said only
   * where `saysCreated` (a helper from before says neither). A thing made in another's place may get the old one's
   * creation time (NTFS's tunnelling), never its file id.
   */
  let saysCreated = false
  /** runs between the stand-in's move and its read-back of the new name (sync taking it, or putting another there) */
  let afterMove: ((to: string) => void) | null = null
  /** the stand-in's handle gives no receipt (GetFileInformationByHandle failed): the write answers `unproved` */
  let noReceipt = false
  let born = 132_000_000_000_000_000n
  let fids = 0
  const entryOf = (path: string) => {
    const f = disk.get(path.toLowerCase())! as { path: string; dir: boolean; data: string; modified: number; created?: string; fid?: string }
    return { name: f.path.slice(f.path.lastIndexOf('\\') + 1), path: f.path, dir: f.dir, size: f.dir ? 0 : Buffer.from(f.data, 'base64').length, modified: f.modified, local: true, link: false, ...(saysCreated && f.created ? { created: f.created, fileId: `f${f.fid}` } : {}) }
  }
  const put = (path: string, dir = false, data = '') => disk.set(path.toLowerCase(), { path, dir, data: Buffer.from(data).toString('base64'), modified: 1000, created: String(++born), fid: String(++fids) } as never)
  /** The identity the box keeps of what lies at a path (files/vmVerbs.ts `guestIdOf`). */
  const idOf = (path: string) => `vmf:f${(disk.get(path.toLowerCase()) as unknown as { fid: string }).fid}`
  /** The helper's `VersionOf`: size, change time and the bytes' sha256. */
  const versionOf = (path: string) => {
    const e = entryOf(path)
    return `${e.size}:${e.modified}:${createHash('sha256').update(Buffer.from(disk.get(path.toLowerCase())!.data, 'base64')).digest('hex')}`
  }
  const dirOf = (p: string) => p.slice(0, p.lastIndexOf('\\'))

  const now = Date.UTC(2026, 10, 23, 17)
  const status = (verbs?: string[], mount = TOP) =>
    rig.db.prepare(`INSERT OR REPLACE INTO work_office_files (key, value) VALUES ('vm:status', ?)`).run(
      JSON.stringify({
        at: now,
        status: { onedrive: { installed: true, running: true, account: 'a@dummy.edu' }, mounts: [{ path: mount, type: 'team', web: null }], office: { installed: true, version: null, apps: [], account: null, licensed: null }, ...(verbs ? { verbs } : {}) },
        tops: { [TOP]: ['Events', 'General'] }
      })
    )

  /** The helper as the guest runs it: each change once per op, a taken name refused. */
  const guest = async (verb: string, args: Record<string, unknown>): Promise<unknown> => {
    calls.push({ verb, args })
    // The request arrives and is done; its answer is lost on the way back.
    const lost = lose > 0 && verb.startsWith('files.') && verb !== 'files.list' && verb !== 'files.stat'
    if (lost) lose--
    const op = args.op as string | undefined
    if (verb === 'files.outcome') {
      if (lost) throw new VmUnreachable('the link dropped')
      return journal.has(op!) ? { state: 'done', verb: 'files.recycle', value: journal.get(op!) } : { state: 'unknown' }
    }
    if (op && journal.has(op) && verb !== 'files.carry') {
      if (lost) throw new VmUnreachable('the link dropped')
      return journal.get(op)
    }
    const answer = ((): unknown => {
      switch (verb) {
        case 'files.list':
          return [...disk.values()].filter((f) => dirOf(f.path).toLowerCase() === (args.dir as string).toLowerCase()).map((f) => entryOf(f.path))
        case 'files.stat':
          return { ...entryOf(args.path as string), ...(synced === undefined ? {} : { synced }) }
        case 'files.read': {
          const f = disk.get((args.path as string).toLowerCase())!
          return { data: f.data, size: Buffer.from(f.data, 'base64').length, eof: true, ...(args.version ? { version: versionOf(f.path), changed: f.modified } : {}) }
        }
        case 'files.mkdir':
        case 'files.write': {
          if (verb === 'files.write' && args.path) {
            const path = args.path as string
            if (!disk.has(path.toLowerCase())) return { conflict: { gone: true } }
            if (versionOf(path) !== args.expect) return { conflict: { version: versionOf(path), changed: 1000 } }
            disk.get(path.toLowerCase())!.data = args.data as string
            disk.get(path.toLowerCase())!.modified = 2000
            return { version: versionOf(path), changed: 2000, entry: entryOf(path) }
          }
          const to = `${args.dir}\\${args.name}`
          if (disk.has(to.toLowerCase())) throw Object.assign(new Error(`A file named "${args.name}" is already there.`), { code: 'refused' })
          verb === 'files.mkdir' ? put(to, true) : disk.set(to.toLowerCase(), { path: to, dir: false, data: args.data as string, modified: 1000 })
          return { entry: entryOf(to) }
        }
        case 'files.rename':
        case 'files.move': {
          const from = args.path as string
          const to = verb === 'files.rename' ? `${dirOf(from)}\\${args.name}` : `${args.dir}\\${from.slice(from.lastIndexOf('\\') + 1)}`
          if (disk.has(to.toLowerCase()) && to.toLowerCase() !== from.toLowerCase()) throw new Error(`A file named "${to.slice(to.lastIndexOf('\\') + 1)}" is already there.`)
          const f = disk.get(from.toLowerCase())! as { fid?: string }
          // His Undo's identities, checked on what the helper opened, before anything is written (TcOffice.cs `MoveProven`).
          const intoDir = dirOf(to)
          const folder = disk.get(intoDir.toLowerCase()) as { fid?: string } | undefined
          if (args.intoId && `f${folder?.fid}` !== args.intoId) throw new Error(`${intoDir.slice(intoDir.lastIndexOf('\\') + 1)} is not the one the change moved, so nothing was done.`)
          if (args.expectId && `f${f.fid}` !== args.expectId) throw new Error(`${from.slice(from.lastIndexOf('\\') + 1)} is not the one the change moved, so nothing was done.`)
          // …and the version a held act or his Undo names, read on the thing it moves (TcOffice.cs `VersionOn`, Sol R6-S1).
          const now = entryOf(from)
          if (args.expect && `${now.dir ? 0 : now.size}:${now.modified}:` !== args.expect) throw new Error(`${from.slice(from.lastIndexOf('\\') + 1)} is not the one the change moved, so nothing was done.`)
          const parent = disk.get(dirOf(from).toLowerCase()) as { fid?: string } | undefined
          disk.delete(from.toLowerCase())
          disk.set(to.toLowerCase(), { ...(f as object), path: to } as never)
          // The receipt from the moved thing's own handle, always the answer; the listing of its new name, read after,
          // says only whether it still shows that thing (TcOffice.cs `Answered`, Sol R7-S4).
          const receipt = noReceipt ? null : entryOf(to)
          afterMove?.(to)
          const listed = disk.get(to.toLowerCase()) ? entryOf(to) : null
          const fromId = saysCreated && parent?.fid ? { fromId: `f${parent.fid}` } : {}
          if (!receipt) {
            const { fileId: _, ...shown } = (listed ?? { name: to.slice(to.lastIndexOf('\\') + 1), path: to, dir: false, size: 0, modified: 0, local: true, link: false }) as { fileId?: string }
            return { entry: shown, unproved: true, ...(listed ? {} : { unlisted: true }), ...fromId }
          }
          const same = !!listed && (listed as { fileId?: string }).fileId === (receipt as { fileId?: string }).fileId
          return { entry: receipt, ...(same ? {} : { unlisted: true }), ...fromId }
        }
        case 'files.recycle': {
          if (refuseRecycle) throw new Error('The Recycle Bin refused the file.')
          onRecycle?.()
          const path = args.path as string
          if (goneTo) {
            disk.delete(path.toLowerCase())
            return { name: path.slice(path.lastIndexOf('\\') + 1), bin: '', gone: goneTo }
          }
          const bin = `C:\\$Recycle.Bin\\S-1-5-21\\$R${journal.size}`
          recycled.set(bin, { path, f: disk.get(path.toLowerCase())! })
          disk.delete(path.toLowerCase())
          return { name: path.slice(path.lastIndexOf('\\') + 1), bin }
        }
        case 'files.carry': {
          const have = staging.get(op!) ?? Buffer.alloc(0)
          const data = Buffer.from(args.data as string, 'base64')
          if ((args.offset as number) !== have.length) throw new Error('A piece of the copy went missing on the way, so nothing was copied.')
          staging.set(op!, Buffer.concat([have, data]))
          return { size: have.length + data.length }
        }
        case 'files.land': {
          const bytes = staging.get(args.op as string)
          if (!bytes || bytes.length !== args.size || createHash('sha256').update(bytes).digest('hex') !== args.sha256) throw new Error('The bytes that arrived are not the file\'s, so nothing was copied.')
          const to = `${args.dir}\\${args.name}`
          if (disk.has(to.toLowerCase())) throw new Error(`A file named "${args.name}" is already there.`)
          disk.set(to.toLowerCase(), { path: to, dir: false, data: bytes.toString('base64'), modified: 3000 })
          staging.delete(args.op as string)
          return { entry: entryOf(to) }
        }
        case 'files.unstage':
          staging.delete(args.op as string)
          return null
        case 'files.restore': {
          const held = recycled.get(args.bin as string)
          if (!held) throw new Error('That is not in the Recycle Bin any more.')
          if (held.path.toLowerCase() !== (args.to as string).toLowerCase()) throw new Error('The Recycle Bin holds something else there, so nothing was put back.')
          let to = held.path
          for (let i = 1; disk.has(to.toLowerCase()); i++) to = held.path.replace(/(\.[^.\\]*)?$/, (ext) => ` (restored)${i > 1 ? ` ${i}` : ''}${ext}`)
          disk.set(to.toLowerCase(), { ...held.f, path: to })
          recycled.delete(args.bin as string)
          return { entry: entryOf(to) }
        }
      }
      throw new Error(`unexpected ${verb}`)
    })()
    if (op && verb !== 'files.carry' && verb !== 'files.unstage') journal.set(op, answer)
    if (lost) throw new VmUnreachable('the link dropped')
    return answer
  }

  const call = async <T>(method: string, params: Record<string, unknown>, by: Caller = window): Promise<T> => {
    const out = await files.handle!({ id: '1', method, params: { workspaceId: WS, ...params } } as never, rig.ctx, by)
    return (out as { result: T }).result
  }
  const paired = <T>(method: string, params: Record<string, unknown>) => {
    fenceRequest(ClientRequestSchema.parse({ id: '1', method, params: { workspaceId: WS, ...params } }), rig.roots, [], [], HOST)
    return call<T>(method, params, approver)
  }
  const trashAt = { at: 'place', id: 'trash' }
  /** the calls that change something (reads and the status read behind an answer are left out) */
  const changes = () => calls.filter((c) => !['files.list', 'files.stat', 'files.read', 'guest.status'].includes(c.verb))
  let ops = 0
  const op = () => `op-0000-${++ops}`

  beforeEach(() => {
    vi.setSystemTime(now)
    rig = makeRig()
    calls = []
    journal = new Map()
    recycled = new Map()
    staging = new Map()
    lose = 0
    refuseRecycle = false
    goneTo = null
    onRecycle = null
    synced = undefined
    saysCreated = false
    afterMove = null
    noReceipt = false
    disk = new Map()
    put(`${GENERAL}\\Plan.txt`, false, 'first')
    put(`${GENERAL}\\Budgets`, true)
    put(`${GENERAL}\\Notes.txt`, false, 'x')
    put(`${TOP}\\Events\\Flyer.txt`, false, 'y')
    forgetVmLists()
    setVmState(() => ({ state: 'awake', cannot: null }))
    status(VERBS)
    setVmCall((verb, args) => guest(verb, (args ?? {}) as Record<string, unknown>))
  })
  afterEach(() => {
    vi.useRealTimers()
    forgetUploads()
    setVmCall(null)
    setThreadsMayWrite(false)
    closeFilesState(rig.db)
    rig.close()
  })

  describe('what the helper says it has', () => {
    it('maps the helper\'s verbs to the place\'s, and offers nothing without a way to ask a lost answer again', () => {
      expect(vmCanOf(VERBS)).toEqual(['make', 'rename', 'move', 'edit', 'trash'])
      expect(vmCanOf(['files.rename', 'files.outcome'])).toEqual(['rename'])
      expect(vmCanOf(VERBS.filter((v) => v !== 'files.outcome'))).toEqual([])
      expect(vmCanOf(undefined)).toEqual([])
    })

    it('gives a VM place the verbs its helper has, with what New makes there, and an older helper none', async () => {
      const got = await call<FilesPlaces>('work.files.places', {})
      const general = got.places.find((p) => p.vm && p.name === 'General')!
      expect(general.can).toEqual(vmCanOf(VERBS))
      // A folder and a text file always; an Office file only where a maker writes it (none is registered here).
      expect(general.makes).toEqual(['document', 'text', 'folder'])
      expect(calls).toEqual([])
      status()
      const old = (await call<FilesPlaces>('work.files.places', {})).places.find((p) => p.vm && p.name === 'General')!
      expect(old.can).toEqual([])
      expect(old.makes).toBeUndefined()
    })

    it('refuses every change in an older helper\'s place in the grammar\'s sentence, and asks it nothing', async () => {
      status()
      await expect(call('work.files.make', { at: at(GENERAL), kind: 'folder', op: op() })).rejects.toThrow(OLD_HELPER)
      await expect(call('work.files.rename', { ref: at(`${GENERAL}\\Plan.txt`), name: 'Plan 2.txt', op: op() })).rejects.toThrow(OLD_HELPER)
      await expect(call('work.files.move', { refs: [at(`${GENERAL}\\Plan.txt`)], to: at(`${GENERAL}\\Budgets`), op: op() })).rejects.toThrow(OLD_HELPER)
      await expect(call('work.files.write', { ref: at(`${GENERAL}\\Plan.txt`), text: 'x', version: 'v' })).rejects.toThrow(OLD_HELPER)
      expect(calls).toEqual([])
    })
  })

  describe('each verb', () => {
    it('makes a folder and a text file under a free name, and answers them as rows of the place', async () => {
      const id = op()
      const folder = await call<FileDone>('work.files.make', { at: at(GENERAL), kind: 'folder', op: id })
      expect(changes()).toEqual([{ verb: 'files.mkdir', args: { dir: GENERAL, name: 'Untitled folder', op: `tc-files:${id}:0` } }])
      expect(folder).toMatchObject({ refused: [], op: id, entries: [{ name: 'Untitled folder', kind: 'folder', key: 'lib:esportsstaffgeneral:Untitled folder', shared: true, folder: at(`${GENERAL}\\Untitled folder`) }] })
      // A name taken case-blind gets the next free one; the form's extension is added.
      const text = await call<FileDone>('work.files.make', { at: at(GENERAL), kind: 'text', name: 'notes', op: op() })
      expect(changes().at(-1)).toMatchObject({ verb: 'files.write', args: { dir: GENERAL, name: 'notes 2.txt', data: '' } })
      expect(text.entries[0]).toMatchObject({ name: 'notes 2.txt', kind: 'text', ref: at(`${GENERAL}\\notes 2.txt`) })
      // Docket's own forms are not kept here: a file of the VM opens as a copy, and a copy of ours saves nowhere.
      const before = changes().length
      await expect(call('work.files.make', { at: at(GENERAL), kind: 'document', form: 'tcdoc', op: op() })).rejects.toThrow("A .tcdoc file cannot be made in General. Make it in your workspace's folder.")
      expect(changes()).toHaveLength(before)
      // The changed folder is said to every window that may read it.
      expect(rig.pushes.filter((p) => (p.p as { at?: string }).at === 'lib:esportsstaffgeneral:')).toHaveLength(2)
    })

    it("makes a held act's New under the name its card showed or not at all, read case-blind as the guest names", async () => {
      // As a press sends it: the folder bound by its key (the act's things), never read from this host's disk.
      const folderKey = 'lib:esportsstaffgeneral:'
      const held = (name: string) => ({ at: at(GENERAL), kind: 'text', name, op: op(), origin: { from: 'act', id: 'h1', digest: 'd'.repeat(64), things: [{ key: folderKey, version: '0:1:' }] } })
      const before = changes().length
      await expect(call('work.files.make', held('Notes'))).rejects.toThrow(NAME_TAKEN('Notes.txt'))
      expect(changes()).toHaveLength(before)
      // The same folder, a name free there: made, though the guest's folder is no path of this disk.
      await call('work.files.make', held('Agenda'))
      expect(changes().at(-1)).toMatchObject({ verb: 'files.write', args: { dir: GENERAL, name: 'Agenda.txt' } })
      // Another folder than the one it was held for: refused before the guest is asked.
      const other = { ...held('Other'), origin: { from: 'act', id: 'h1', digest: 'd'.repeat(64), things: [{ key: 'lib:elsewhere:', version: '0:1:' }] } }
      const count = changes().length
      await expect(call('work.files.make', other)).rejects.toThrow('is not as it was when this was held')
      expect(changes()).toHaveLength(count)
      // His own New takes the next free name, as before.
      await call('work.files.make', { at: at(GENERAL), kind: 'text', name: 'Notes', op: op() })
      expect(changes().at(-1)).toMatchObject({ args: { name: 'Notes 2.txt' } })
    })

    it("renames and moves a held act's thing only as the guest finds it held: another file there now is refused before the guest changes anything", async () => {
      const file = `${GENERAL}\\Plan.txt`
      const [entry] = (await call<{ entries: { key: string; size?: number; changed?: number }[] }>('work.files.stat', { refs: [at(file)] })).entries
      const asHeld = `${entry!.size ?? 0}:${entry!.changed ?? 0}:`
      const origin = (version: string) => ({ from: 'act', id: 'h1', digest: 'd'.repeat(64), things: [{ key: entry!.key, version }] })
      const before = changes().length
      // The file at that name was replaced in the guest since it was held: its version is not the one shown.
      await expect(call('work.files.rename', { ref: at(file), name: 'Plan v2.txt', op: op(), origin: origin('1:1:') })).rejects.toThrow('Plan.txt is not as it was when this was held')
      await expect(call('work.files.move', { refs: [at(file)], to: at(`${GENERAL}\\Budgets`), op: op(), origin: origin('1:1:') })).rejects.toThrow('Plan.txt is not as it was when this was held')
      expect(changes()).toHaveLength(before)
      // As held: renamed.
      await call('work.files.rename', { ref: at(file), name: 'Plan v2.txt', op: op(), origin: origin(asHeld) })
      expect(changes().at(-1)).toMatchObject({ verb: 'files.rename', args: { name: 'Plan v2.txt' } })
    })

    it("keeps the thing's identity when the helper does not say its folder's (Sol R4-S1)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      put(`${GENERAL}\\Old\\A.txt`, false, 'A')
      setVmCall(async (verb, args) => {
        const answer = (await guest(verb, (args ?? {}) as Record<string, unknown>)) as Record<string, unknown>
        if (verb === 'files.move') delete answer.fromId
        return answer
      })
      const moved = await call<FileDone>('work.files.move', { refs: [at(`${GENERAL}\\Old\\A.txt`)], to: at(`${GENERAL}\\Budgets`), op: op() })
      expect(Object.values(moved.ids ?? {})).toEqual([{ id: expect.stringMatching(/^vmf:f\d+$/), version: expect.any(String) }])
    })

    it("his Undo's read of its folder that does not answer is a refusal for now, never 'is not as it was'; once the VM answers the same way back goes (Sol R5-S2)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      const oldId = idOf(`${GENERAL}\\Old`)
      const file = `${GENERAL}\\Plan.txt`
      const [e] = (await call<{ entries: { key: string; size?: number; changed?: number }[] }>('work.files.stat', { refs: [at(file)] })).entries
      const origin = { from: 'act', id: 'h1', digest: 'd'.repeat(64), things: [{ key: e!.key, version: `${e!.size ?? 0}:${e!.changed ?? 0}:` }], intoId: oldId }
      // The link drops on the writer's look at Old.
      let down = true
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (down && verb === 'files.stat' && a.path === `${GENERAL}\\Old`) throw new VmUnreachable('the link dropped')
        return guest(verb, a)
      })
      await expect(call('work.files.move', { refs: [at(file)], to: at(`${GENERAL}\\Old`), op: op(), asked: true, origin })).rejects.toThrow('Old could not be read in the Windows VM just now, so nothing was done.')
      expect(disk.has(file.toLowerCase())).toBe(true)
      down = false
      const done = await call<FileDone>('work.files.move', { refs: [at(file)], to: at(`${GENERAL}\\Old`), op: op(), asked: true, origin })
      expect(done.entries.map((x) => x.name)).toEqual(['Plan.txt'])
    })

    it("a lost reply for the second file after the first went keeps the first's receipt, says the second unknown, and the guest's journal settles it (Sol R6-S3)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      const files = [`${GENERAL}\\Plan.txt`, `${GENERAL}\\Notes.txt`]
      let moves = 0
      setVmCall(async (verb, args) => {
        // The second move arrives and is done in the guest; both its answers are lost on the way back.
        if (verb === 'files.move' && ++moves === 2) lose = 2
        return guest(verb, (args ?? {}) as Record<string, unknown>)
      })
      const id = op()
      const done = await call<FileDone>('work.files.move', { refs: files.map((f) => at(f)), to: at(`${GENERAL}\\Old`), op: id })
      expect(done.entries.map((e) => e.name)).toEqual(['Plan.txt'])
      expect(done.refused).toEqual([{ name: 'Notes.txt', text: expect.any(String), unknown: true, i: 1 }])
      expect(Object.keys(done.ids ?? {})).toHaveLength(1)
      setVmCall((verb, args) => guest(verb, (args ?? {}) as Record<string, unknown>))
      expect(await writerOutcome(rig.db, id, 2)).toMatchObject({ journal: 'done', guest: ['done', 'done'] })
    })

    it("Undo's journal read may wake a sleeping VM, once, for his press (E R17-O5)", async () => {
      const asked: unknown[] = []
      setVmCall(async (verb, _args, opts) => {
        if (verb === 'files.outcome') asked.push(opts)
        return { state: 'unknown' }
      })
      expect(await guestOutcomes('op-undo', 1)).toEqual({ fates: ['none'], values: [undefined] })
      expect(asked).toEqual([expect.objectContaining({ wake: true })])
    })

    it("a rename whose new name sync empties, or fills with another folder, before the read-back answers the moved folder's own receipt, unlisted (Sol R6-S4)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Drafts`, true)
      const drafts = idOf(`${GENERAL}\\Drafts`)
      afterMove = (to) => void disk.delete(to.toLowerCase())
      const gone = await call<FileDone>('work.files.rename', { ref: at(`${GENERAL}\\Drafts`), name: 'Archive', op: op() })
      expect(gone.unlisted).toEqual(['Archive'])
      expect(Object.values(gone.ids ?? {}).map((x) => x.id)).toEqual([drafts])
      put(`${GENERAL}\\Notes`, true)
      const notes = idOf(`${GENERAL}\\Notes`)
      afterMove = (to) => {
        const moved = disk.get(to.toLowerCase())!
        disk.set(`${GENERAL}\\Elsewhere`.toLowerCase(), { ...(moved as object), path: `${GENERAL}\\Elsewhere` } as never)
        disk.delete(to.toLowerCase())
        put(to, true)
      }
      const other = await call<FileDone>('work.files.rename', { ref: at(`${GENERAL}\\Notes`), name: 'Kept', op: op() })
      expect(other.unlisted).toEqual(['Kept'])
      expect(Object.values(other.ids ?? {}).map((x) => x.id)).toEqual([notes])
      expect(idOf(`${GENERAL}\\Kept`)).not.toBe(notes)
    })

    it("a co-worker's save of the same file between the write and the read-back is no part of the receipt: its version is the write's (Sol R7-S4)", async () => {
      saysCreated = true
      const file = `${GENERAL}\\Plan.txt`
      const id = idOf(file)
      const was = `${entryOf(file).size}:${entryOf(file).modified}:`
      // Right after the rename, a co-worker saves it: the same file id, a new size and time.
      afterMove = (to) => {
        const f = disk.get(to.toLowerCase())!
        f.data = Buffer.from('saved by a co-worker').toString('base64')
        f.modified = 9000
      }
      const done = await call<FileDone>('work.files.rename', { ref: at(file), name: 'Plan 2.txt', op: op() })
      expect(done.unlisted).toBeUndefined()
      expect(Object.values(done.ids ?? {})).toEqual([{ id, version: was }])
      expect(entryOf(`${GENERAL}\\Plan 2.txt`).modified).toBe(9000)
    })

    it("a write whose handle gave no receipt is said written with no identity: his Undo can never hold to it or move it by name (Sol R7-S4)", async () => {
      saysCreated = true
      noReceipt = true
      const done = await call<FileDone>('work.files.rename', { ref: at(`${GENERAL}\\Plan.txt`), name: 'Plan 2.txt', op: op() })
      expect(done.entries.map((e) => e.name)).toEqual(['Plan 2.txt'])
      expect(done.ids).toBeUndefined()
      expect(disk.has(`${GENERAL}\\Plan 2.txt`.toLowerCase())).toBe(true)
    })

    it("a look the helper answers failed (access denied) is a refusal for now, never 'not there'; once it can look, the same way back goes (Sol R6-S5)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      const file = `${GENERAL}\\Plan.txt`
      const [e] = (await call<{ entries: { key: string; size?: number; changed?: number }[] }>('work.files.stat', { refs: [at(file)] })).entries
      const origin = { from: 'act', id: 'h1', digest: 'd'.repeat(64), things: [{ key: e!.key, version: `${e!.size ?? 0}:${e!.changed ?? 0}:`, id: idOf(file) }], intoId: idOf(`${GENERAL}\\Old`) }
      let denied = true
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (denied && verb === 'files.stat' && a.path === file) throw new OfficeError(`Windows could not read ${file} (error 5).`, 'failed')
        return guest(verb, a)
      })
      await expect(call('work.files.move', { refs: [at(file)], to: at(`${GENERAL}\\Old`), op: op(), asked: true, origin })).rejects.toThrow('Plan.txt could not be read in the Windows VM just now, so nothing was done.')
      denied = false
      expect((await call<FileDone>('work.files.move', { refs: [at(file)], to: at(`${GENERAL}\\Old`), op: op(), asked: true, origin })).entries.map((x) => x.name)).toEqual(['Plan.txt'])
    })

    it('records the folder a thing left as it was before its move: one put at that path after it is never recorded (Sol R3-S3)', async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      put(`${GENERAL}\\Old\\A.txt`, false, 'A')
      const oldId = idOf(`${GENERAL}\\Old`)
      // Once the guest has moved A.txt, sync renames Old and makes a new Old.
      setVmCall(async (verb, args) => {
        const answer = await guest(verb, (args ?? {}) as Record<string, unknown>)
        if (verb === 'files.move') {
          const was = disk.get(`${GENERAL}\\Old`.toLowerCase())!
          disk.delete(`${GENERAL}\\Old`.toLowerCase())
          disk.set(`${GENERAL}\\Old aside`.toLowerCase(), { ...was, path: `${GENERAL}\\Old aside` })
          put(`${GENERAL}\\Old`, true)
        }
        return answer
      })
      const moved = await call<FileDone>('work.files.move', { refs: [at(`${GENERAL}\\Old\\A.txt`)], to: at(`${GENERAL}\\Budgets`), op: op() })
      expect(Object.values(moved.ids ?? {})).toEqual([{ id: expect.stringMatching(/^vmf:f\d+$/), from: oldId, version: expect.any(String) }])
    })

    it('a rename and a move answer each thing by the guest\'s creation time, and the folder it left; an older helper says none', async () => {
      saysCreated = true
      put(GENERAL, true)
      put(`${GENERAL}\\Drafts`, true)
      const renamed = await call<FileDone>('work.files.rename', { ref: at(`${GENERAL}\\Drafts`), name: 'Archive', op: op() })
      const folderId = idOf(`${GENERAL}\\Archive`)
      const general = idOf(GENERAL)
      expect(renamed.ids).toEqual({ [renamed.entries[0]!.key]: { id: folderId, from: general } })
      const moved = await call<FileDone>('work.files.move', { refs: [at(`${GENERAL}\\Plan.txt`)], to: at(`${GENERAL}\\Budgets`), op: op() })
      expect(Object.values(moved.ids ?? {})).toEqual([{ id: expect.stringMatching(/^vmf:f\d+$/), from: general, version: expect.any(String) }])
      saysCreated = false
      const old = await call<FileDone>('work.files.rename', { ref: at(`${GENERAL}\\Archive`), name: 'Drafts', op: op() })
      expect(old.ids).toBeUndefined()
    })

    it("his Undo's way back in the VM: a folder put at that path since is refused; the folder that moved goes; a helper that cannot say is refused where the change kept an identity, and goes by name where it kept none", async () => {
      saysCreated = true
      put(`${GENERAL}\\Archive`, true)
      const [entry] = (await call<{ entries: { key: string }[] }>('work.files.stat', { refs: [at(`${GENERAL}\\Archive`)] })).entries
      const moved = idOf(`${GENERAL}\\Archive`)
      const back = (id: string) => ({ from: 'act', id: 'h1', digest: 'd'.repeat(64), inPlace: true, things: [{ key: entry!.key, version: '0:1000:', unversioned: true, id }] })
      // Another folder at that path: refused before the guest changes anything.
      const before = changes().length
      await expect(call('work.files.rename', { ref: at(`${GENERAL}\\Archive`), name: 'Drafts', op: op(), origin: back('vmf:f-1') })).rejects.toThrow('Archive is not as it was when this was held')
      expect(changes()).toHaveLength(before)
      // A helper from before cannot say: a change that kept an identity is refused, never moved by name (Sol R2-S3)…
      saysCreated = false
      await expect(call('work.files.rename', { ref: at(`${GENERAL}\\Archive`), name: 'Drafts', op: op(), origin: back(moved) })).rejects.toThrow('Archive could not be checked as the one that moved, so nothing was done.')
      expect(changes()).toHaveLength(before)
      // …and one from before identities were kept goes by name and kind, as before.
      const { id: _none, ...noId } = back(moved).things[0]!
      await call('work.files.rename', { ref: at(`${GENERAL}\\Archive`), name: 'Drafts', op: op(), origin: { ...back(moved), things: [noId] } })
      expect(disk.has(`${GENERAL}\\Drafts`.toLowerCase())).toBe(true)
      // The very folder that moved, said by the guest: it goes.
      saysCreated = true
      const [drafts] = (await call<{ entries: { key: string }[] }>('work.files.stat', { refs: [at(`${GENERAL}\\Drafts`)] })).entries
      await call('work.files.rename', { ref: at(`${GENERAL}\\Drafts`), name: 'Archive', op: op(), origin: { ...back(moved), things: [{ key: drafts!.key, version: '0:1000:', unversioned: true, id: moved }] } })
      expect(disk.has(`${GENERAL}\\Archive`.toLowerCase())).toBe(true)
      // Into a folder: only the one the things left, by the guest's word.
      put(`${GENERAL}\\Old`, true)
      const oldId = idOf(`${GENERAL}\\Old`)
      const [plan] = (await call<{ entries: { key: string; size?: number; changed?: number }[] }>('work.files.stat', { refs: [at(`${GENERAL}\\Plan.txt`)] })).entries
      const into = (intoId: string) => ({ from: 'act', id: 'h1', digest: 'd'.repeat(64), things: [{ key: plan!.key, version: `${plan!.size ?? 0}:${plan!.changed ?? 0}:` }], into: undefined, intoId })
      await expect(call('work.files.move', { refs: [at(`${GENERAL}\\Plan.txt`)], to: at(`${GENERAL}\\Old`), op: op(), asked: true, origin: into('vmf:f-2') })).rejects.toThrow('Old is not as it was when this was held')
      const done = await call<FileDone>('work.files.move', { refs: [at(`${GENERAL}\\Plan.txt`)], to: at(`${GENERAL}\\Old`), op: op(), asked: true, origin: into(oldId) })
      expect(done.entries.map((e) => e.name)).toEqual(['Plan.txt'])
    })

    it("checks each thing of a held move just before its own move: one replaced while the one before it moved is refused, never moved", async () => {
      const files = [`${GENERAL}\\Plan.txt`, `${GENERAL}\\Notes.txt`]
      // Each one's own look: a page of VM rows asked at once is not looked at row by row.
      const stat = await Promise.all(files.map(async (f) => (await call<{ entries: { key: string; size?: number; changed?: number }[] }>('work.files.stat', { refs: [at(f)] })).entries[0]!))
      const things = stat.map((e) => ({ key: e.key, version: `${e.size ?? 0}:${e.changed ?? 0}:` }))
      // The first move's answer comes back once OneDrive has replaced the second file.
      setVmCall(async (verb, args) => {
        const answer = await guest(verb, (args ?? {}) as Record<string, unknown>)
        const notes = disk.get(`${GENERAL}\\Notes.txt`.toLowerCase())
        if (verb === 'files.move' && notes) notes.modified = 5000
        return answer
      })
      const done = await call<FileDone>('work.files.move', { refs: files.map((f) => at(f)), to: at(`${GENERAL}\\Budgets`), op: op(), asked: true, origin: { from: 'act', id: 'h1', digest: 'd'.repeat(64), things } })
      expect(done.entries.map((e) => e.name)).toEqual(['Plan.txt'])
      expect(done.refused).toEqual([{ name: 'Notes.txt', text: 'Notes.txt is not as it was when this was held, so nothing was done.', i: 1 }])
      expect(disk.has(`${GENERAL}\\Notes.txt`.toLowerCase())).toBe(true)
      expect(changes().filter((c) => c.verb === 'files.move')).toHaveLength(1)
    })

    it("his Undo of two things into a folder: one put at that path between the two moves takes neither the second, nor the first's place (Sol R2-S3)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      const oldId = idOf(`${GENERAL}\\Old`)
      const files = [`${GENERAL}\\Plan.txt`, `${GENERAL}\\Notes.txt`]
      const stat = await Promise.all(files.map(async (f) => (await call<{ entries: { key: string; size?: number; changed?: number }[] }>('work.files.stat', { refs: [at(f)] })).entries[0]!))
      const things = stat.map((e) => ({ key: e.key, version: `${e.size ?? 0}:${e.changed ?? 0}:` }))
      // Once the first has moved (the record helper proved it on its handles), sync moves Old aside and makes another
      // folder at its name: the second thing's own look just before its move finds the folder another (Sol R2-S3).
      let moved = false
      let looks = 0
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (moved && verb === 'files.stat' && a.path === `${GENERAL}\\Old` && ++looks === 1) {
          for (const [k, f] of [...disk.entries()].filter(([k]) => k === `${GENERAL}\\Old`.toLowerCase() || k.startsWith(`${GENERAL}\\Old\\`.toLowerCase()))) {
            disk.delete(k)
            const path = f.path.replace(`${GENERAL}\\Old`, `${GENERAL}\\Old gone`)
            disk.set(path.toLowerCase(), { ...f, path })
          }
          put(`${GENERAL}\\Old`, true)
        }
        if (verb === 'files.move') moved = true
        return guest(verb, a)
      })
      const done = await call<FileDone>('work.files.move', { refs: files.map((f) => at(f)), to: at(`${GENERAL}\\Old`), op: op(), asked: true, origin: { from: 'act', id: 'h1', digest: 'd'.repeat(64), things, intoId: oldId } })
      expect(done.entries.map((e) => e.name)).toEqual(['Plan.txt'])
      expect(done.refused).toEqual([{ name: 'Notes.txt', text: 'Old is not as it was when this was held, so nothing was done.', i: 1 }])
      expect(disk.has(`${GENERAL}\\Old gone\\Plan.txt`.toLowerCase()) && disk.has(`${GENERAL}\\Notes.txt`.toLowerCase())).toBe(true)
      expect(disk.has(`${GENERAL}\\Old\\Notes.txt`.toLowerCase())).toBe(false)
      expect(changes().filter((c) => c.verb === 'files.move')).toHaveLength(1)
    })

    it("his Undo's folder replaced after the host's look, as the guest writes: the helper finds it another on its handle and writes nothing (Sol R5-S1)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      const oldId = idOf(`${GENERAL}\\Old`)
      const file = `${GENERAL}\\Plan.txt`
      const [e] = (await call<{ entries: { key: string; size?: number; changed?: number }[] }>('work.files.stat', { refs: [at(file)] })).entries
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        // Sync puts another Old in its place, of the same creation time, while the request is on its way.
        if (verb === 'files.move' && a.path === file) {
          const was = disk.get(`${GENERAL}\\Old`.toLowerCase())!
          disk.set(`${GENERAL}\\Old`.toLowerCase(), { ...was, fid: String(++fids) } as never)
        }
        return guest(verb, a)
      })
      const done = await call<FileDone>('work.files.move', { refs: [at(file)], to: at(`${GENERAL}\\Old`), op: op(), asked: true, origin: { from: 'act', id: 'h1', digest: 'd'.repeat(64), things: [{ key: e!.key, version: `${e!.size ?? 0}:${e!.changed ?? 0}:` }], intoId: oldId } })
      expect(done).toMatchObject({ entries: [], refused: [{ name: 'Plan.txt', text: 'Old is not as it was when this was held, so nothing was done.' }] })
      expect(disk.has(file.toLowerCase()) && !disk.has(`${GENERAL}\\Old\\Plan.txt`.toLowerCase())).toBe(true)
      expect(changes().filter((c) => c.verb === 'files.move' || c.verb === 'files.rename')).toHaveLength(1)
    })

    it("his Undo's thing replaced by another of its name, size, time and creation time as the guest writes: the helper finds it another by its file id and writes nothing (Sol R5-S1)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      const file = `${GENERAL}\\Plan.txt`
      const id = idOf(file)
      const [e] = (await call<{ entries: { key: string; size?: number; changed?: number }[] }>('work.files.stat', { refs: [at(file)] })).entries
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        // While Windows tries the move again for a sharing violation, a teammate's Plan.txt takes the name: NTFS gives it
        // the old one's creation time; only its file id differs.
        if (verb === 'files.move' && a.path === file) {
          const was = disk.get(file.toLowerCase())!
          disk.set(file.toLowerCase(), { ...was, fid: String(++fids) } as never)
        }
        return guest(verb, a)
      })
      const done = await call<FileDone>('work.files.move', { refs: [at(file)], to: at(`${GENERAL}\\Old`), op: op(), asked: true, origin: { from: 'act', id: 'h1', digest: 'd'.repeat(64), things: [{ key: e!.key, version: `${e!.size ?? 0}:${e!.changed ?? 0}:`, id }] } })
      expect(done).toMatchObject({ entries: [], refused: [{ name: 'Plan.txt', text: 'Plan.txt is not as it was when this was held, so nothing was done.' }] })
      expect(disk.has(file.toLowerCase()) && !disk.has(`${GENERAL}\\Old\\Plan.txt`.toLowerCase())).toBe(true)
    })

    it("a co-worker's save of the thing itself as the guest writes is refused by the version on the helper's handle, nothing moved (Sol R6-S1)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      const file = `${GENERAL}\\Plan.txt`
      const id = idOf(file)
      const [e] = (await call<{ entries: { key: string; size?: number; changed?: number }[] }>('work.files.stat', { refs: [at(file)] })).entries
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        // The same file, saved: its file id stays, its version moves on.
        if (verb === 'files.move' && a.path === file) disk.get(file.toLowerCase())!.modified = 9000
        return guest(verb, a)
      })
      const done = await call<FileDone>('work.files.move', { refs: [at(file)], to: at(`${GENERAL}\\Old`), op: op(), asked: true, origin: { from: 'act', id: 'h1', digest: 'd'.repeat(64), things: [{ key: e!.key, version: `${e!.size ?? 0}:${e!.changed ?? 0}:`, id }] } })
      expect(done).toMatchObject({ entries: [], refused: [{ name: 'Plan.txt', text: 'Plan.txt is not as it was when this was held, so nothing was done.' }] })
      expect(disk.has(file.toLowerCase()) && !disk.has(`${GENERAL}\\Old\\Plan.txt`.toLowerCase())).toBe(true)
      expect(changes().filter((c) => c.verb === 'files.move')).toHaveLength(1)
    })

    it("a replacement of the same creation time before the host's look is refused there, and a helper without the checks proves nothing (Sol R5-S1)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      const file = `${GENERAL}\\Plan.txt`
      const id = idOf(file)
      const [e] = (await call<{ entries: { key: string; size?: number; changed?: number }[] }>('work.files.stat', { refs: [at(file)] })).entries
      const origin = (thingId: string) => ({ from: 'act', id: 'h1', digest: 'd'.repeat(64), things: [{ key: e!.key, version: `${e!.size ?? 0}:${e!.changed ?? 0}:`, id: thingId }] })
      const was = disk.get(file.toLowerCase())!
      disk.set(file.toLowerCase(), { ...was, fid: String(++fids) } as never)
      const before = changes().length
      await expect(call('work.files.move', { refs: [at(file)], to: at(`${GENERAL}\\Old`), op: op(), asked: true, origin: origin(id) })).rejects.toThrow('Plan.txt is not as it was when this was held')
      // The thing as it is now, but a helper without the whole record (one of round 6 says `files.proven` alone, and
      // takes no file's version nor a change of capitals on its handle): refused for now, nothing written (Sol R7-S2).
      status(VERBS.filter((v) => v !== 'files.record'))
      expect(await call('work.files.move', { refs: [at(file)], to: at(`${GENERAL}\\Old`), op: op(), asked: true, origin: origin(idOf(file)) })).toMatchObject({ entries: [], refused: [{ name: 'Plan.txt', text: 'Plan.txt could not be checked as the one that moved, so nothing was done.' }] })
      expect(changes()).toHaveLength(before)
      expect(disk.has(file.toLowerCase())).toBe(true)
    })

    it("never moves or renames a file put in the held one's place between the box's look and the helper's change: it goes back, and the press is refused", async () => {
      const file = `${GENERAL}\\Plan.txt`
      const [entry] = (await call<{ entries: { key: string; size?: number; changed?: number }[] }>('work.files.stat', { refs: [at(file)] })).entries
      const asHeld = `${entry!.size ?? 0}:${entry!.changed ?? 0}:`
      const origin = { from: 'act', id: 'h1', digest: 'd'.repeat(64), things: [{ key: entry!.key, version: asHeld }] }
      // OneDrive puts another file at that name after the box looked, before the helper's change.
      let swap = true
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (swap && (verb === 'files.move' || verb === 'files.rename') && a.path === file) {
          swap = false
          disk.get(file.toLowerCase())!.modified = 7000
        }
        return guest(verb, a)
      })
      await expect(call('work.files.move', { refs: [at(file)], to: at(`${GENERAL}\\Budgets`), op: op(), asked: true, origin })).resolves.toMatchObject({ entries: [], refused: [{ name: 'Plan.txt', text: 'Plan.txt is not as it was when this was held, so nothing was done.' }] })
      expect(disk.get(file.toLowerCase())).toMatchObject({ modified: 7000 })
      expect(disk.has(`${GENERAL}\\Budgets\\Plan.txt`.toLowerCase())).toBe(false)
      // The held version goes with the change, for a helper that checks it inside its own operation.
      expect(changes().find((c) => c.verb === 'files.move')?.args).toMatchObject({ expect: asHeld })
      // A rename the same way: the file swapped after the box's look goes back to its own name.
      const [now] = (await call<{ entries: { key: string; size?: number; changed?: number }[] }>('work.files.stat', { refs: [at(file)] })).entries
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (verb === 'files.rename' && a.path === file) disk.get(file.toLowerCase())!.modified = 8000
        return guest(verb, a)
      })
      await expect(call('work.files.rename', { ref: at(file), name: 'Plan v2.txt', op: op(), origin: { ...origin, things: [{ key: now!.key, version: `${now!.size ?? 0}:${now!.changed ?? 0}:` }] } })).rejects.toThrow('Plan.txt is not as it was when this was held')
      expect(disk.get(file.toLowerCase())).toMatchObject({ modified: 8000 })
      expect(disk.has(`${GENERAL}\\Plan v2.txt`.toLowerCase())).toBe(false)
    })

    it("makes a Word file from Files' own blank where no maker writes one (New → Document in a Teams library in the VM)", async () => {
      const made = await call<FileDone>('work.files.make', { at: at(GENERAL), kind: 'document', name: 'Minutes', op: op() })
      const blank = readFileSync(join(process.cwd(), 'resources', 'work-files', 'blank', 'blank.docx')).toString('base64')
      expect(changes().at(-1)).toMatchObject({ verb: 'files.write', args: { dir: GENERAL, name: 'Minutes.docx', data: blank } })
      expect(made.entries[0]).toMatchObject({ name: 'Minutes.docx', kind: 'document' })
    })

    it('saves a document as Word into a VM folder through files.write, under a free name, never over a file there', async () => {
      put(`${GENERAL}\\Minutes.docx`, false, 'theirs')
      // The document is open in the workspace, as the dialog's item is.
      await call('work.files.open', { ref: { at: 'file', host: HOST, path: join(rig.folder, 'Run of show.tcdoc') } })
      const id = op()
      const got = await call<{ name: string; ref: { path: string } }>('work.files.saveAsWord', { source: { at: 'file', host: HOST, path: join(rig.folder, 'Run of show.tcdoc') }, at: at(GENERAL), op: id })
      expect(changes()).toEqual([{ verb: 'files.write', args: { dir: GENERAL, name: 'Minutes 2.docx', data: Buffer.from('word export').toString('base64'), op: `tc-files:${id}:0` } }])
      expect(got).toMatchObject({ name: 'Minutes 2.docx', ref: at(`${GENERAL}\\Minutes 2.docx`) })
      expect(Buffer.from(disk.get(`${GENERAL}\\Minutes.docx`.toLowerCase())!.data, 'base64').toString()).toBe('theirs')
      // A key that may not approve, and a thread, write nothing there.
      await expect(call('work.files.saveAsWord', { source: { at: 'file', host: HOST, path: join(rig.folder, 'Run of show.tcdoc') }, at: at(GENERAL), op: op() }, phone)).rejects.toThrow('this key may not change it')
      await expect(call('work.files.saveAsWord', { source: { at: 'file', host: HOST, path: join(rig.folder, 'Run of show.tcdoc') }, at: at(GENERAL), op: op() }, thread('t1'))).rejects.toThrow('files_* tools')
      expect(changes()).toHaveLength(1)
    })

    it("Save As… from a key that may approve makes the file in a VM library, linked, and writes it again there by the version it made", async () => {
      const source = { at: 'file', host: HOST, path: join(rig.folder, 'Run of show.tcdoc') }
      await call('work.files.open', { ref: source })
      const got = await call<{ saved: { name: string; linked: boolean } }>('work.files.saveAs', { source, at: at(GENERAL), format: 'docx', name: 'Agenda', place: 'General', op: op() }, approver)
      expect(got.saved).toMatchObject({ name: 'Agenda.docx', linked: true })
      const made = versionOf(`${GENERAL}\\Agenda.docx`)
      const [link] = await call<{ id: string; state: string }[]>('work.files.links', { source }, approver)
      expect(link).toMatchObject({ state: 'saved' })
      // His Retry writes the document again over the file, by the version the guest answered when it was made.
      await call('work.files.linkAct', { id: link!.id, act: 'retry' }, approver)
      expect(changes().at(-1)).toMatchObject({ verb: 'files.write', args: { path: `${GENERAL}\\Agenda.docx`, expect: made } })
      // A key that may not approve neither saves there nor touches the link.
      await expect(call('work.files.saveAs', { source, at: at(GENERAL), format: 'docx', op: op() }, phone)).rejects.toThrow('this key may not change it')
      await expect(call('work.files.linkAct', { id: link!.id, act: 'unlink' }, phone)).rejects.toThrow()
    })

    it("says a linked file in a VM library saved there only once OneDrive has it", async () => {
      const source = { at: 'file', host: HOST, path: join(rig.folder, 'Run of show.tcdoc') }
      await call('work.files.open', { ref: source })
      await call('work.files.saveAs', { source, at: at(GENERAL), format: 'docx', name: 'Agenda', place: 'General', op: op() }, approver)
      const linked = async () => (await call<{ state: string; upload?: string }[]>('work.files.links', { source }, approver))[0]
      expect(await linked()).toMatchObject({ state: 'saved', upload: 'uploading' })
      synced = true
      await lookAll(rig.ctx)
      expect((await linked())?.upload).toBeUndefined()
    })

    it('follows a Save As into a VM library to the cloud, and drops what OneDrive did once the link writes it again', async () => {
      const source = { at: 'file', host: HOST, path: join(rig.folder, 'Run of show.tcdoc') }
      const made = `${GENERAL}\\Agenda.docx`
      await call('work.files.open', { ref: source })
      await call('work.files.saveAs', { source, at: at(GENERAL), format: 'docx', name: 'Agenda', place: 'General', op: op() }, approver)
      // The file Save As made has its record, as any write of ours into a library does: never In Teams before OneDrive has it.
      expect(cloudOf(WS, HOST, made)).toMatchObject({ is: 'uploading' })
      synced = true
      await lookAll(rig.ctx)
      expect(cloudOf(WS, HOST, made)).toMatchObject({ is: 'uploaded' })
      // The link's next write is new bytes: OneDrive's word on the last ones is not told of them.
      synced = undefined
      const [link] = await call<{ id: string }[]>('work.files.links', { source }, approver)
      await call('work.files.linkAct', { id: link!.id, act: 'retry' }, approver)
      expect(cloudOf(WS, HOST, made)).toMatchObject({ is: 'uploading' })
    })

    it('refuses a template and a name NTFS would not take, before the guest is asked', async () => {
      await expect(call('work.files.make', { at: at(GENERAL), kind: 'text', from: at(`${GENERAL}\\Plan.txt`), op: op() })).rejects.toThrow('made blank')
      await expect(call('work.files.make', { at: at(GENERAL), kind: 'folder', name: 'CON', op: op() })).rejects.toThrow('Windows keeps that name for itself.')
      expect(changes()).toEqual([])
    })

    it('renames a file, and his star on it follows', async () => {
      await call('work.files.star', { ref: at(`${GENERAL}\\Plan.txt`), name: 'Plan.txt', on: true })
      const id = op()
      const done = await call<FileDone>('work.files.rename', { ref: at(`${GENERAL}\\Plan.txt`), name: 'Plan final.txt', op: id })
      expect(changes()).toEqual([{ verb: 'files.rename', args: { path: `${GENERAL}\\Plan.txt`, name: 'Plan final.txt', op: `tc-files:${id}:0` } }])
      expect(done.entries[0]).toMatchObject({ name: 'Plan final.txt', key: 'lib:esportsstaffgeneral:Plan final.txt', starred: true })
      // A taken name is the guest's refusal in its own words; the place's top is never renamed.
      await expect(call('work.files.rename', { ref: at(`${GENERAL}\\Notes.txt`), name: 'Plan final.txt', op: op() })).rejects.toThrow('A file named "Plan final.txt" is already there.')
      await expect(call('work.files.rename', { ref: { at: 'place', id: 'box~x' }, name: 'x', op: op() })).rejects.toThrow()
    })

    it('moves each thing into a folder of the same place under an id of its own, a taken name refused alone', async () => {
      put(`${GENERAL}\\Budgets\\Notes.txt`, false, 'there')
      const id = op()
      const done = await call<FileDone>('work.files.move', { refs: [at(`${GENERAL}\\Plan.txt`), at(`${GENERAL}\\Notes.txt`)], to: at(`${GENERAL}\\Budgets`), op: id })
      expect(changes().map((c) => [c.verb, c.args.path, c.args.dir, c.args.op])).toEqual([
        ['files.move', `${GENERAL}\\Plan.txt`, `${GENERAL}\\Budgets`, `tc-files:${id}:0`],
        ['files.move', `${GENERAL}\\Notes.txt`, `${GENERAL}\\Budgets`, `tc-files:${id}:1`]
      ])
      expect(done.entries.map((e) => e.key)).toEqual(['lib:esportsstaffgeneral:Budgets/Plan.txt'])
      expect(done.refused).toEqual([{ name: 'Notes.txt', text: 'A file named "Notes.txt" is already there.', i: 1 }])
    })

    it('refuses a move to another place of the VM in the grammar\'s sentence, and asks the guest nothing', async () => {
      await expect(call('work.files.move', { refs: [at(`${GENERAL}\\Plan.txt`)], to: at(`${TOP}\\Events`), op: op() })).rejects.toThrow('Files in the Windows VM cannot go to another place yet. Open it there.')
      await expect(call('work.files.copy', { refs: [at(`${GENERAL}\\Plan.txt`)], to: at(`${GENERAL}\\Budgets`), op: op() })).rejects.toThrow('Nothing can be copied in General from here.')
      expect(changes()).toEqual([])
    })

    it('reads a file for his editor with its version, and saves it by that version, a stale one answered as a conflict', async () => {
      const read = await call<{ data: string; version: string; locked?: string }>('work.files.read', { ref: at(`${GENERAL}\\Plan.txt`), offset: 0, length: 100 })
      expect(read).toMatchObject({ data: Buffer.from('first').toString('base64'), version: versionOf(`${GENERAL}\\Plan.txt`) })
      expect(read.locked).toBeUndefined()
      const stale = await call<{ conflict?: unknown }>('work.files.write', { ref: at(`${GENERAL}\\Plan.txt`), text: 'second', version: '5:1:old' })
      expect(stale).toEqual({ conflict: { version: read.version, changed: 1000 } })
      const saved = await call<{ version: string }>('work.files.write', { ref: at(`${GENERAL}\\Plan.txt`), text: 'second', version: read.version })
      expect(saved.version).toBe(versionOf(`${GENERAL}\\Plan.txt`))
      const write = changes().filter((c) => c.verb === 'files.write').at(-1)!
      expect(write.args).toMatchObject({ path: `${GENERAL}\\Plan.txt`, data: Buffer.from('second').toString('base64'), expect: read.version })
      expect(write.args.op).toMatch(/^tc-files:/)
      // Gone, it is the save's conflict.
      disk.delete(`${GENERAL}\\Plan.txt`.toLowerCase())
      expect(await call('work.files.write', { ref: at(`${GENERAL}\\Plan.txt`), text: 'third', version: saved.version })).toEqual({ conflict: { gone: true } })
      // His edits kept beside it instead: "Name (mine).ext", never over anything.
      const copy = await call<{ copy: { name: string } }>('work.files.write', { ref: at(`${GENERAL}\\Plan.txt`), text: 'third', version: saved.version, copy: true })
      expect(copy.copy.name).toBe('Plan (mine).txt')
    })

    it('sends a file to the Recycle Bin after his window asks, keeping a row Trash lists, and puts it back on Undo', async () => {
      const id = op()
      await expect(call('work.files.trash', { refs: [at(`${GENERAL}\\Plan.txt`)], op: op() })).rejects.toThrow('Others can open that place: the window asks before this change.')
      const done = await call<FileDone>('work.files.trash', { refs: [at(`${GENERAL}\\Plan.txt`)], op: id, asked: true })
      expect(changes()).toEqual([{ verb: 'files.recycle', args: { path: `${GENERAL}\\Plan.txt`, op: `tc-files:${id}:0` } }])
      expect(done.trashed).toHaveLength(1)
      const row = rig.db.prepare(`SELECT state, provider, name, ref FROM work_files_trash WHERE id = ?`).get(done.trashed![0]!) as { state: string; provider: string; name: string; ref: string }
      expect([row.state, row.provider, row.name, JSON.parse(row.ref).bin]).toEqual(['held', 'onedrive', 'Plan.txt', expect.stringMatching(/^C:\\\$Recycle\.Bin\\/)])
      // Trash lists it; its file left the folder.
      const listed = (await call<{ entries: { name: string; where?: unknown }[] }>('work.files.list', { at: { at: 'place', id: 'trash' } })).entries
      expect(listed.map((e) => [e.name, e.where])).toEqual([['Plan.txt', { place: expect.stringMatching(/\/General$/), name: 'General', trail: [] }]])
      expect(disk.has(`${GENERAL}\\Plan.txt`.toLowerCase())).toBe(false)
      // Undo: the helper takes it out of the bin to where it was, by where it said it lies.
      const back = await call<FileDone>('work.files.restore', { ids: done.trashed, op: op() })
      expect(back.entries.map((e) => e.name)).toEqual(['Plan.txt'])
      expect(changes().at(-1)).toEqual({ verb: 'files.restore', args: { bin: JSON.parse(row.ref).bin, to: `${GENERAL}\\Plan.txt`, op: expect.stringMatching(/^tc-files:restore:/) } })
      expect(disk.has(`${GENERAL}\\Plan.txt`.toLowerCase())).toBe(true)
      expect(rig.db.prepare(`SELECT 1 FROM work_files_trash`).get()).toBeUndefined()
    })

    it("keeps no Trash row for a delete Windows made with no bin entry, and says where it went: nothing here can put it back", async () => {
      goneTo = 'team'
      const done = await call<FileDone>('work.files.trash', { refs: [at(`${GENERAL}\\Plan.txt`)], op: op(), asked: true })
      expect(done).toMatchObject({ refused: [], trashed: [], gone: [{ name: 'Plan.txt', to: 'team' }] })
      expect(rig.db.prepare(`SELECT 1 FROM work_files_trash`).get()).toBeUndefined()
      expect((await call<{ entries: unknown[] }>('work.files.list', { at: { at: 'place', id: 'trash' } })).entries).toEqual([])
      expect(disk.has(`${GENERAL}\\Plan.txt`.toLowerCase())).toBe(false)
    })

    it("renames a held act's folder whose time moved inside it, asking the guest no version for it", async () => {
      const folder = `${GENERAL}\\Budgets`
      const [entry] = (await call<{ entries: { key: string }[] }>('work.files.stat', { refs: [at(folder)] })).entries
      // Held at another time than the folder has now: a delete inside it since moved it.
      disk.get(folder.toLowerCase())!.modified = 5000
      const origin = (unversioned: boolean) => ({ from: 'act', id: 'h1', digest: 'd'.repeat(64), things: [{ key: entry!.key, version: '0:1000:', ...(unversioned ? { unversioned: true } : {}) }] })
      await expect(call('work.files.rename', { ref: at(folder), name: 'Finance', op: op(), origin: origin(false) })).rejects.toThrow('Budgets is not as it was when this was held')
      await call('work.files.rename', { ref: at(folder), name: 'Finance', op: op(), origin: origin(true) })
      expect(changes().at(-1)).toEqual({ verb: 'files.rename', args: { path: folder, name: 'Finance', op: expect.stringMatching(/^tc-files:/) } })
      expect(disk.has(`${GENERAL}\\Finance`.toLowerCase())).toBe(true)
    })

    it("lands a copy from another computer in a VM folder only whole: staged outside OneDrive's folders, checked, then under its exact name", async () => {
      const folder = `${GENERAL}\\Budgets`
      const [entry] = (await call<{ entries: { key: string }[] }>('work.files.stat', { refs: [at(folder)] })).entries
      const ref = { at: 'file' as const, host: 'env_pc', path: 'R:\\Esports\\Roster.xlsx' }
      const bytes = Buffer.alloc(5 * 1024 * 1024 + 9, 3)
      const ask = { workspaceId: WS, verb: 'copy' as const, refs: [ref], to: at(folder), index: 0 }
      const origin = { from: 'act' as const, id: 'h1', digest: changeDigest({ workspaceId: WS, verb: 'copy', refs: [ref], to: at(folder) }), things: [{ key: 'k', version: '1:1:' }], into: entry!.key }
      const put = (offset: number, data: Buffer, sha?: string) => carryPut(rig.ctx, peer, { ...ask, origin, op: 'carry:1', name: 'Roster.xlsx', offset, data: data.toString('base64'), size: bytes.length, ...(sha ? { sha256: sha } : {}) })
      const sha = createHash('sha256').update(bytes).digest('hex')
      expect(await put(0, bytes.subarray(0, 4 * 1024 * 1024))).toEqual({ staged: 4 * 1024 * 1024 })
      // Nothing in the folder until the last piece.
      expect(disk.has(`${folder}\\Roster.xlsx`.toLowerCase())).toBe(false)
      const landed = await put(4 * 1024 * 1024, bytes.subarray(4 * 1024 * 1024), sha)
      expect(landed).toMatchObject({ entry: { name: 'Roster.xlsx' } })
      expect(Buffer.from(disk.get(`${folder}\\Roster.xlsx`.toLowerCase())!.data, 'base64').equals(bytes)).toBe(true)
      expect(changes().filter((c) => c.verb.startsWith('files.')).map((c) => c.verb)).toEqual(['files.carry', 'files.carry', 'files.land'])
      // A name taken there is refused before a byte is staged, in the press's own words.
      await expect(put(0, bytes.subarray(0, 10))).rejects.toThrow(NAME_TAKEN('Roster.xlsx'))
      // A wrong digest is no press.
      await expect(carryPut(rig.ctx, peer, { ...ask, origin: { ...origin, digest: 'f'.repeat(64) }, op: 'carry:2', name: 'Other.xlsx', offset: 0, data: '', size: 1 })).rejects.toThrow('Only his press')
    })

    it('lets a paired key list and undo its VM delete through the OneDrive mount fence', async () => {
      const path = `${GENERAL}\\Plan.txt`
      expect(rig.ctx.reaches(approver, path)).toBe(false)
      const done = await paired<FileDone>('work.files.trash', { refs: [at(path)], op: op(), asked: true })
      expect(done.refused).toEqual([])
      const id = done.trashed![0]!
      const list = () => paired<FilesListing>('work.files.list', { at: trashAt })
      const undo = () => paired<FileDone>('work.files.restore', { ids: [id], op: op() })
      expect((await list()).entries).toMatchObject([{ key: `trash:${id}`, name: 'Plan.txt' }])

      status(VERBS, `${TOP} other`)
      expect((await list()).entries).toEqual([])
      expect(await undo()).toMatchObject({ entries: [], refused: [{ name: id, text: 'That is not in Trash any more.' }] })
      expect(changes().some((c) => c.verb === 'files.restore')).toBe(false)

      status(VERBS)
      expect(await undo()).toMatchObject({ entries: [{ name: 'Plan.txt' }], refused: [] })
      expect(disk.has(path.toLowerCase())).toBe(true)
      expect(recycled.size).toBe(0)
    })

    it('keeps an unsent copy and its tab until the Recycle Bin takes the original', async () => {
      const path = `${GENERAL}\\Plan.txt`
      setCopyAllowed(rig.db, WS, true)
      const opened = await call<FilesOpened>('work.files.open', { ref: at(path), name: 'Plan.txt' })
      const copy = canvasSourcePath(opened.item!.source)!
      writeFileSync(copy, 'unsent edits')
      rig.db.prepare("UPDATE work_files_copies SET state = 'refused', writes = 1 WHERE copy = ?").run(copy)
      const record = copyRecord(rig.ctx, WS, HOST, path)
      expect(record?.state).toBe('refused')
      const tab = async () => (await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === opened.tabId)

      refuseRecycle = true
      const remove = () => call<FileDone>('work.files.trash', { refs: [at(path)], op: op(), asked: true })
      expect(await remove()).toMatchObject({ trashed: [], refused: [{ name: 'Plan.txt', text: 'The Recycle Bin refused the file.' }] })
      expect(disk.has(path.toLowerCase())).toBe(true)
      expect(copyRecord(rig.ctx, WS, HOST, path)).toEqual(record)
      expect(readFileSync(copy, 'utf8')).toBe('unsent edits')
      expect(await tab()).toMatchObject({ copyOf: { host: HOST, path, vm: true } })

      refuseRecycle = false
      // His question showed the copy's one write: that is what goes.
      expect(await call<FileDone>('work.files.trash', { refs: [at(path)], op: op(), asked: true, writes: { [refKey(at(path))]: 1 } })).toMatchObject({ trashed: [expect.any(String)], refused: [] })
      expect(disk.has(path.toLowerCase())).toBe(false)
      expect(copyRecord(rig.ctx, WS, HOST, path)).toBeNull()
      expect(existsSync(copy)).toBe(false)
      expect(await tab()).toBeUndefined()
    })

    it('keeps what a copy took after his press while the Recycle Bin was slow: the tab closes, the copy stays', async () => {
      const path = `${GENERAL}\\Plan.txt`
      setCopyAllowed(rig.db, WS, true)
      const opened = await call<FilesOpened>('work.files.open', { ref: at(path), name: 'Plan.txt' })
      const copy = canvasSourcePath(opened.item!.source)!
      writeFileSync(copy, 'unsent edits')
      rig.db.prepare("UPDATE work_files_copies SET state = 'refused', writes = 1 WHERE copy = ?").run(copy)
      onRecycle = () => {
        writeFileSync(copy, 'unsent edits and one more')
        rig.db.prepare('UPDATE work_files_copies SET writes = 2 WHERE copy = ?').run(copy)
      }
      expect(await call<FileDone>('work.files.trash', { refs: [at(path)], op: op(), asked: true, writes: { [refKey(at(path))]: 1 } })).toMatchObject({ trashed: [expect.any(String)] })
      expect(disk.has(path.toLowerCase())).toBe(false)
      expect((await call<FilesTabs>('work.files.tabs', {})).tabs.some((t) => t.id === opened.tabId)).toBe(false)
      expect(copyRecord(rig.ctx, WS, HOST, path)).toMatchObject({ closed: 1, writes: 2 })
      expect(readFileSync(copy, 'utf8')).toBe('unsent edits and one more')
    })

    it('puts a deleted folder back beside a new one of its name, and a helper without the verb says where to put it back', async () => {
      const done = await call<FileDone>('work.files.trash', { refs: [at(`${GENERAL}\\Budgets`)], op: op(), asked: true })
      put(`${GENERAL}\\Budgets`, true)
      expect((await call<FileDone>('work.files.restore', { ids: done.trashed, op: op() })).entries.map((e) => e.name)).toEqual(['Budgets (restored)'])
      const again = await call<FileDone>('work.files.trash', { refs: [at(`${GENERAL}\\Notes.txt`)], op: op(), asked: true })
      status(VERBS.filter((v) => v !== 'files.restore'))
      expect((await call<FileDone>('work.files.restore', { ids: again.trashed, op: op() })).refused).toEqual([{ name: 'Notes.txt', text: 'Put it back from the Recycle Bin in the Windows VM.' }])
    })

    it('refuses the place itself, and a delete a thread asks for is never run from the wire', async () => {
      const top = await call<FileDone>('work.files.trash', { refs: [at(GENERAL)], op: op(), asked: true })
      expect(top.refused).toEqual([{ name: 'General', text: 'A place itself cannot be deleted.' }])
      expect(changes()).toEqual([])
    })

  })

  describe("a file made from bytes (Save As)", () => {
    const made = (data: Buffer) => makeBytes(rig.ctx, window, { workspaceId: WS, at: { at: 'file', host: HOST, path: GENERAL }, name: 'Budget.docx', data, op: op() }, 'work.files.saveAs')
    it("answers its receipt: the helper's look at the file it made, with these bytes' hash", async () => {
      const data = Buffer.from('docx one')
      expect((await made(data)).version).toBe(`${data.length}:1000:${createHash('sha256').update(data).digest('hex')}`)
    })
    it('answers none when the file the helper looked at is not these bytes', async () => {
      // A colleague's save landed between the helper's make and its look.
      setVmCall(async (verb, args) => {
        const got = (await guest(verb, (args ?? {}) as Record<string, unknown>)) as { entry?: { size: number } }
        return verb === 'files.write' && got.entry ? { entry: { ...got.entry, size: got.entry.size + 9 } } : got
      })
      expect((await made(Buffer.from('docx one'))).version).toBeUndefined()
    })
  })

  describe('a lost answer', () => {
    it('leaves no Trash row standing for a VM delete a dead process left half asked', async () => {
      rig.db
        .prepare(`INSERT INTO work_files_trash (id, workspace_id, ref, name, place, was_at, state, deleted_at, by, provider) VALUES ('r1', ?, ?, 'Plan.txt', 'p', ?, 'moving', 1, 'owner', 'onedrive')`)
        .run(WS, JSON.stringify(at(`${GENERAL}\\Plan.txt`)), JSON.stringify(at(GENERAL)))
      await settleTrash(rig.ctx)
      expect(rig.db.prepare(`SELECT 1 FROM work_files_trash WHERE id = 'r1'`).get()).toBeUndefined()
    })

    it('keeps a VM delete pending across lost replies and restart, then recovers Undo from the helper journal', async () => {
      const path = `${GENERAL}\\Plan.txt`
      const id = op()
      const helperOp = `tc-files:${id}:0`
      const remove = () => paired<FileDone>('work.files.trash', { refs: [at(path)], op: id, asked: true })
      lose = 3
      await expect(remove()).rejects.toThrow('The Windows VM is unreachable')
      const pending = () => rig.db.prepare("SELECT id, state, json_extract(ref, '$.recycleOp') AS op FROM work_files_trash").get()
      const row = pending() as { id: string }
      expect(row).toMatchObject({ id: expect.any(String), state: 'moving', op: helperOp })
      expect(disk.has(path.toLowerCase())).toBe(false)
      expect(recycled.size).toBe(1)
      await settleTrash(rig.ctx)
      expect(pending()).toEqual(row)

      const list = () => paired<FilesListing>('work.files.list', { at: trashAt })
      expect((await list()).entries).toEqual([])
      expect(pending()).toEqual(row)
      expect((await list()).entries).toMatchObject([{ key: `trash:${row.id}`, name: 'Plan.txt' }])
      expect(await remove()).toMatchObject({ trashed: [row.id], refused: [] })
      expect(changes().filter((c) => c.verb === 'files.recycle').map((c) => c.args.op)).toEqual([helperOp, helperOp])
      expect(await paired<FileDone>('work.files.restore', { ids: [row.id], op: op() })).toMatchObject({ entries: [{ name: 'Plan.txt' }], refused: [] })
      expect(pending()).toBeUndefined()
    })

    it('settled later from the journal, keeps what he typed in the copy since the delete was asked', async () => {
      const path = `${GENERAL}\\Plan.txt`
      setCopyAllowed(rig.db, WS, true)
      const opened = await call<FilesOpened>('work.files.open', { ref: at(path), name: 'Plan.txt' })
      const copy = canvasSourcePath(opened.item!.source)!
      lose = 3
      await expect(call<FileDone>('work.files.trash', { refs: [at(path)], op: op(), asked: true })).rejects.toThrow('The Windows VM is unreachable')
      // The answer was lost: the tab is still open, and he types again.
      writeFileSync(copy, 'typed after the delete was asked')
      rig.db.prepare("UPDATE work_files_copies SET state = 'refused', writes = writes + 1 WHERE copy = ?").run(copy)
      // The next Trash listing reads the helper's journal: the file went to the bin.
      await call<FilesListing>('work.files.list', { at: trashAt })
      await call<FilesListing>('work.files.list', { at: trashAt })
      expect((await call<FilesTabs>('work.files.tabs', {})).tabs.find((t) => t.id === opened.tabId)).toBeUndefined()
      expect(readFileSync(copy, 'utf8')).toBe('typed after the delete was asked')
      expect(copyRecord(rig.ctx, WS, HOST, path)).toMatchObject({ closed: 1 })
    })

    it('uses the pending VM delete when the paired window retries with a new operation id', async () => {
      const path = `${GENERAL}\\Notes.txt`
      const remove = (id: string) => paired<FileDone>('work.files.trash', { refs: [at(path)], op: id, asked: true })
      const id = op()
      lose = 2
      await expect(remove(id)).rejects.toThrow('The Windows VM is unreachable')
      const row = rig.db.prepare('SELECT id FROM work_files_trash').get() as { id: string }
      expect(await remove(op())).toMatchObject({ trashed: [row.id], refused: [] })
      expect(changes().filter((c) => c.verb === 'files.recycle').map((c) => c.args.op)).toEqual([`tc-files:${id}:0`, `tc-files:${id}:0`])
      expect(recycled.size).toBe(1)
    })

    it('keeps an unknown delete pending and resends only its original helper id on a confirmed retry', async () => {
      const path = `${GENERAL}\\Notes.txt`
      const sent: unknown[] = []
      setVmCall(async (verb, args) => {
        if (verb === 'files.recycle') {
          sent.push(args?.op)
          if (sent.length <= 2) throw new VmUnreachable('the request did not arrive')
        }
        return guest(verb, args ?? {})
      })
      const id = op()
      const remove = (id: string) => paired<FileDone>('work.files.trash', { refs: [at(path)], op: id, asked: true })
      await expect(remove(id)).rejects.toThrow('The Windows VM is unreachable')
      expect((await paired<FilesListing>('work.files.list', { at: trashAt })).entries).toEqual([])
      expect(disk.has(path.toLowerCase())).toBe(true)
      expect(sent).toEqual([`tc-files:${id}:0`, `tc-files:${id}:0`])

      expect(await remove(op())).toMatchObject({ trashed: [expect.any(String)], refused: [] })
      expect(sent).toEqual(Array(3).fill(`tc-files:${id}:0`))
      expect(recycled.size).toBe(1)
    })

    it('drops a pending row only when the helper confirms its refusal', async () => {
      const path = `${GENERAL}\\Plan.txt`
      const id = op()
      setVmCall(async (verb, args, opts) => {
        if (verb === 'files.recycle') throw new VmUnreachable('the refusal did not arrive')
        if (verb === 'files.outcome') {
          expect(args).toEqual({ op: `tc-files:${id}:0` })
          expect(opts?.wake).toBe(false)
          return { state: 'failed', verb: 'files.recycle', message: 'The Recycle Bin refused the file.' }
        }
        return guest(verb, args ?? {})
      })
      await expect(paired('work.files.trash', { refs: [at(path)], op: id, asked: true })).rejects.toThrow('The Windows VM is unreachable')
      expect(rig.db.prepare("SELECT state FROM work_files_trash").get()).toMatchObject({ state: 'moving' })
      expect((await paired<FilesListing>('work.files.list', { at: trashAt })).entries).toEqual([])
      expect(rig.db.prepare('SELECT 1 FROM work_files_trash').get()).toBeUndefined()
      expect(disk.has(path.toLowerCase())).toBe(true)
    })

    it('is asked again by the same id, which the guest answers without doing it twice', async () => {
      lose = 1
      const id = op()
      const done = await call<FileDone>('work.files.make', { at: at(GENERAL), kind: 'folder', name: 'Lost', op: id })
      expect(done.entries[0]!.name).toBe('Lost')
      expect(changes().map((c) => [c.verb, c.args.op])).toEqual([
        ['files.mkdir', `tc-files:${id}:0`],
        ['files.mkdir', `tc-files:${id}:0`]
      ])
      expect([...disk.keys()].filter((k) => k.endsWith('\\lost'))).toHaveLength(1)
    })

    it('lost twice, keeps its row as lost with its writer, so the same id from the caller reclaims it and is answered (Sol R10-S3)', async () => {
      lose = 2
      const id = op()
      await expect(call('work.files.rename', { ref: at(`${GENERAL}\\Plan.txt`), name: 'Renamed.txt', op: id })).rejects.toThrow('The Windows VM is unreachable')
      // The row survives the lost answer, its writer kept: a recovery meanwhile knows whose journal to ask.
      expect(rig.db.prepare(`SELECT state, writer FROM work_files_ops WHERE id = ?`).get(id)).toMatchObject({ state: 'lost', writer: 'guest' })
      // The rename was done in the guest; the same id again is answered from its journal, not refused for a name that is gone.
      const again = await call<FileDone>('work.files.rename', { ref: at(`${GENERAL}\\Plan.txt`), name: 'Renamed.txt', op: id })
      expect(again.entries[0]!.name).toBe('Renamed.txt')
      expect(changes().filter((c) => c.verb === 'files.rename').map((c) => c.args.op)).toEqual([`tc-files:${id}:0`, `tc-files:${id}:0`, `tc-files:${id}:0`])
    })
  })

  describe('the door, for a place others can open', () => {
    it('lets his window and a key with approve change it, and refuses a key without', async () => {
      await expect(call('work.files.rename', { ref: at(`${GENERAL}\\Plan.txt`), name: 'A.txt', op: op() }, phone)).rejects.toThrow('Others can open that place: this key may not change it.')
      await expect(call<FileDone>('work.files.rename', { ref: at(`${GENERAL}\\Plan.txt`), name: 'A.txt', op: op() }, approver)).resolves.toMatchObject({ entries: [{ name: 'A.txt' }] })
      // An editor's bytes go to his own window alone.
      await expect(call('work.files.read', { ref: at(`${GENERAL}\\A.txt`), offset: 0, length: 10 }, approver)).rejects.toThrow('read in his own window')
      await expect(call('work.files.write', { ref: at(`${GENERAL}\\A.txt`), text: 'x', version: 'v' }, approver)).rejects.toThrow('read in his own window')
    })

    it('refuses a thread on the wire: its changes go through the files_* tools, which hold them', async () => {
      rig.settings.set(WS, { windowsVm: true })
      await expect(call('work.files.rename', { ref: at(`${GENERAL}\\Plan.txt`), name: 'A.txt', op: op() }, thread('t1'))).rejects.toThrow('A thread changes files with the files_* tools.')
      expect(changes()).toEqual([])
    })

    it('needs where a change from another host began', async () => {
      await expect(call('work.files.rename', { ref: at(`${GENERAL}\\Plan.txt`), name: 'A.txt', op: op() }, peer)).rejects.toThrow('A change from another host of his must say where it began.')
      await expect(call<FileDone>('work.files.rename', { ref: at(`${GENERAL}\\Plan.txt`), name: 'A.txt', op: op(), origin: { from: 'window' } }, peer)).resolves.toMatchObject({ entries: [{ name: 'A.txt' }] })
    })

    it('never lets a guest path outside OneDrive\'s mounts reach the helper', async () => {
      for (const path of ['C:\\Users\\tcuser\\Desktop\\secret.txt', `${GENERAL}\\..\\..\\..\\Desktop\\secret.txt`, `${GENERAL}\\Plan.txt:stream`, `${GENERAL}/Plan.txt`, `${GENERAL}\\Plan.txt.`]) {
        await expect(call('work.files.rename', { ref: at(path), name: 'x.txt', op: op() }), path).rejects.toThrow()
        await expect(call('work.files.make', { at: at(path), kind: 'folder', op: op() }), path).rejects.toThrow()
      }
      await expect(call('work.files.move', { refs: [at(`${GENERAL}\\Plan.txt`)], to: at('C:\\Users\\tcuser\\Desktop'), op: op() })).rejects.toThrow("That is not in this workspace's folder or a library it may use.")
      expect(changes()).toEqual([])
    })
  })

  describe("the listener's fence", () => {
    const fenced = (method: string, params: Record<string, unknown>) => () => fenceRequest(ClientRequestSchema.parse({ id: '1', method, params: { workspaceId: WS, ...params } }), [rig.folder], [], [], HOST)

    it('passes a guest path in each verb that changes a file there, and still refuses this host\'s paths outside the roots', () => {
      const file = at(`${GENERAL}\\Plan.txt`)
      expect(fenced('work.files.make', { at: at(GENERAL), kind: 'folder', op: 'op-00001' })).not.toThrow()
      expect(fenced('work.files.rename', { ref: file, name: 'x.txt', op: 'op-00001' })).not.toThrow()
      expect(fenced('work.files.move', { refs: [file], to: at(`${GENERAL}\\Budgets`), op: 'op-00001' })).not.toThrow()
      expect(fenced('work.files.trash', { refs: [file], op: 'op-00001' })).not.toThrow()
      for (const method of ['work.files.make', 'work.files.rename', 'work.files.trash']) {
        const params = method === 'work.files.make' ? { at: at('/etc'), kind: 'folder', op: 'op-00001' } : method === 'work.files.rename' ? { ref: at('/etc/passwd'), name: 'x', op: 'op-00001' } : { refs: [at('/etc/passwd')], op: 'op-00001' }
        expect(fenced(method, params), method).toThrow(FenceError)
      }
      expect(fenced('work.files.move', { refs: [file], to: at('/etc'), op: 'op-00001' })).toThrow(FenceError)
      // An editor's bytes there are not for a key: the fence refuses the guest path for read and write.
      expect(fenced('work.files.read', { ref: file, offset: 0, length: 10 })).toThrow(FenceError)
      expect(fenced('work.files.write', { ref: file, text: 'x', version: 'v' })).toThrow(FenceError)
      expect(fenced('work.files.copy', { refs: [file], to: at(GENERAL), op: 'op-00001' })).toThrow(FenceError)
      // Save as Word to… names the VM folder by its guest path and the document by a path in the roots; a document
      // outside them, or claimed for another host, is still refused.
      const doc = at(join(rig.folder, 'Run of show.tcdoc'))
      expect(fenced('work.files.saveAsWord', { source: doc, at: at(GENERAL), op: 'op-00001' })).not.toThrow()
      expect(fenced('work.files.saveAs', { source: doc, at: at(GENERAL), format: 'pdf', op: 'op-00001' })).not.toThrow()
      expect(fenced('work.files.saveAs', { source: doc, at: at('/Users/him/OneDrive', 'env_mac0000000000000000000'), format: 'docx', op: 'op-00001' })).not.toThrow()
      expect(fenced('work.files.saveAs', { source: doc, at: at('/etc'), format: 'docx', op: 'op-00001' })).toThrow(FenceError)
      expect(fenced('work.files.saveAsWord', { source: doc, at: at('/Users/him/OneDrive', 'env_mac0000000000000000000'), op: 'op-00001' })).not.toThrow()
      expect(fenced('work.files.saveAsWord', { source: at('/etc/secret.tcdoc'), at: at(GENERAL), op: 'op-00001' })).toThrow(FenceError)
      expect(fenced('work.files.saveAsWord', { source: doc, at: at('/etc'), op: 'op-00001' })).toThrow(FenceError)
    })
  })

  describe("his Undo pressed from Results (Sol R8-S2, R8-S5)", () => {
    let outbox: Outbox
    let results: Results

    /** The outbox and Results on the rig, as noCard.test.ts wires them: a thread's no-card change makes a Result, and his press runs its way back. */
    async function wire(): Promise<WorkCtx> {
      setThreadsMayWrite(true)
      rig.settings.set(WS, { windowsVm: true })
      ensureOutboxTables(rig.db)
      ensureResults(rig.db)
      rig.db.exec('CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, title TEXT)')
      rig.db.prepare('INSERT INTO sessions (id, title) VALUES (?, ?)').run('t1', 'Tidy thread')
      const base = { ...rig.ctx } as WorkCtx & Record<string, unknown>
      const ends = new Map<string, Promise<OutboxItem>>()
      const ctx = Object.assign(base, {
        held: {
          create(act: { kind: 'file.act'; sessionId: string | null; payload: unknown; inline?: boolean; pressed?: boolean; waits?: boolean }) {
            const held = outbox.hold({ kind: act.kind, sessionId: act.sessionId, payload: act.payload, ...(act.inline ? { answers: true } : {}), ...(act.pressed ? { pressed: true } : {}), ...(act.waits ? { waits: true } : {}) })
            const item = outbox.wire(held.row)
            if (held.released) ends.set(item.ref.id, held.released.then((row) => outbox.wire(row)))
            return item
          },
          ended: (id: string) => ends.get(id) ?? null,
          get: (id: string) => {
            const row = outbox.store.get(id)
            return row ? outbox.wire(row) : null
          },
          onDecided: (fn: (item: OutboxItem, asHeld: unknown) => void) => outbox.onDecided(fn as never)
        },
        results: { add: (r: Parameters<Results['add']>[0]) => void results.add(r) },
        push: () => {},
        links: { completeFor: async () => {} },
        threads: { resume: async () => {}, start: async () => '', ownerSaid: () => false, asked: () => true }
      })
      outbox = new Outbox({
        ctx,
        store: new HeldStore(rig.db),
        kinds: new ActKinds(() => [{ id: 'files', ensure() {}, acts: [fileActKind as ActKindDef] }]),
        scopeKeyOf: (id) => ctx.scopeOf(id)?.workspaceId ?? null,
        routineOf: () => null,
        rootOf: (id) => id,
        routineRunOf: () => null,
        whisper: () => {},
        asked: () => true
      })
      results = new Results(rig.db, ctx, Date.now)
      outbox.onDecided((item) => results.sent(item as OutboxItem))
      const { WORK_MODULES } = await import('../modules')
      if (!WORK_MODULES.some((m) => m.id === 'files')) WORK_MODULES.push({ id: 'files', ensure() {}, tools: () => filesTools, acts: [fileActKind] } as never)
      return ctx
    }
    const tool = async (name: string, args: Record<string, unknown>, ctx: WorkCtx) => {
      const t = filesTools.find((x) => x.name === name)!
      const tctx = Object.assign(Object.create(null), ctx, { scope: ctx.scopeOf('t1')!, sessionId: 't1', signal: new AbortController().signal })
      const got = await t.run(t.input.parse(args), tctx as never)
      return { ...got, text: got.content.map((c) => ('text' in c ? c.text : '')).join('\n') }
    }
    const vmPlace = async (): Promise<string> => (await call<FilesPlaces>('work.files.places', {})).places.find((p) => p.vm && p.name === 'General')!.id
    const pressUndo = (id: string) => results.undo(id, new AbortController().signal, ((results.get(id)!.ref as { batch: string[] }).batch ?? []).length)
    afterEach(() => setThreadsMayWrite(false))

    it("a done move back in the VM whose follow-up read is lost stays done: the checked writer's answer is the outcome (Sol R8-S2)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      put(`${GENERAL}\\Old\\A.txt`, false, 'A')
      const ctx = await wire()
      const place = await vmPlace()
      const moved = await tool('files_move', { place, paths: ['Old/A.txt'], to: { place, path: 'Budgets' } }, ctx)
      expect(moved.isError, moved.text).toBeFalsy()
      expect(disk.has(`${GENERAL}\\Budgets\\A.txt`.toLowerCase())).toBe(true)
      const result = results.list({ sessionId: 't1' })[0]!
      // The way back: the guest's helper checks A.txt and Old on its handles, moves it back and answers its receipt;
      // the host's follow-up look at Old then drops. The writer's answer is the outcome; the read only places the file.
      let movedBack = false
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (verb === 'files.move') {
          const answer = await guest(verb, a)
          movedBack = true
          return answer
        }
        if (movedBack && verb === 'files.stat' && a.path === `${GENERAL}\\Old`) throw new OfficeError(`Windows could not read ${GENERAL}\\Old (error 59).`, 'failed')
        return guest(verb, a)
      })
      const done = await pressUndo(result.id)
      expect(done.undoneAt).toBeTruthy()
      expect(done.summary).not.toContain(NOT_UNDONE)
      expect(disk.has(`${GENERAL}\\Old\\A.txt`.toLowerCase())).toBe(true)
      expect(disk.has(`${GENERAL}\\Budgets\\A.txt`.toLowerCase())).toBe(false)
    })

    it("a record a stopped helper left, or one its journal cannot read, is unresolved: the Undo says unknown and keeps the record (Sol R8-S5)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      put(`${GENERAL}\\Old\\A.txt`, false, 'A')
      const ctx = await wire()
      const place = await vmPlace()
      await tool('files_move', { place, paths: ['Old/A.txt'], to: { place, path: 'Budgets' } }, ctx)
      const result = results.list({ sessionId: 't1' })[0]!
      const row = () => rig.db.prepare('SELECT * FROM work_results WHERE id = ?').get(result.id) as { undo: string }
      const act = outbox.store.list({ show: 'all' }).find((r) => r.via === 'asked')!
      const key = (act.result as { ref: { left: { key: string }[] } }).ref.left[0]!.key
      // A way back an earlier press lost: its record on the row, its lost journal row with its writer (Sol R10-S3),
      // and its op in the guest's journal left by a stopped helper.
      const undo = JSON.parse(row().undo) as { args: { acts: string[]; ops?: unknown } }
      undo.args.ops = { [undo.args.acts[0]!]: { [key]: { op: 'undo:lost', i: 0, n: 1, host: rig.ctx.host, at: Date.now() } } }
      rig.db.prepare('UPDATE work_results SET undo = ? WHERE id = ?').run(JSON.stringify(undo), result.id)
      rig.db.prepare(`INSERT INTO work_files_ops (id, workspace_id, verb, refs, state, at, writer) VALUES ('undo:lost', ?, 'move', 'null', 'lost', ?, 'guest')`).run(WS, Date.now())
      let says = 'stopped'
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (verb === 'files.outcome' && a.op === 'tc-files:undo:lost:0') return { state: says, verb: 'files.move' }
        return guest(verb, a)
      })
      for (says of ['stopped', 'unreadable']) {
        const kept = await pressUndo(result.id)
        expect(kept.undoneAt).toBeNull()
        expect(kept.summary).toContain('It is not known whether A.txt went back, so nothing more was done to it.')
        const open = Object.values((JSON.parse(row().undo) as { args: { ops: Record<string, Record<string, { op: string }>> } }).args.ops).flatMap((files) => Object.values(files))
        expect(open.map((f) => f.op)).toEqual(['undo:lost'])
        expect(disk.has(`${GENERAL}\\Budgets\\A.txt`.toLowerCase())).toBe(true)
      }
    })

    it("a delete whose record a stopped helper left, or whose record cannot be read, keeps its pending row: unresolved, not 'never ran' (Sol R8-S5, R9-O1)", async () => {
      rig.db.exec(`CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, title TEXT)`)
      // Both unresolved replies, each exercised through the same pending-delete press (Sol R9-O1).
      for (const [row, file, says] of [
        ['r2', 'Plan.txt', 'stopped'],
        ['r3', 'Notes.txt', 'unreadable']
      ] as const) {
        const path = `${GENERAL}\\${file}`
        rig.db
          .prepare(`INSERT INTO work_files_trash (id, workspace_id, ref, name, place, was_at, state, deleted_at, by, provider) VALUES (?, ?, ?, ?, 'p', ?, 'moving', 1, 'owner', 'onedrive')`)
          .run(row, WS, JSON.stringify({ ...at(path), recycleOp: `tc-files:dead-${row}:0` }), file, JSON.stringify(at(GENERAL)))
        setVmCall(async (verb, args) => {
          const a = (args ?? {}) as Record<string, unknown>
          if (verb === 'files.outcome' && a.op === `tc-files:dead-${row}:0`) return says === 'stopped' ? { state: 'stopped', verb: 'files.recycle' } : { state: 'unreadable' }
          // The helper's own journal refuses to run such a change's id again blind (TcOffice.cs `Journalled`).
          if (verb === 'files.recycle' && a.op === `tc-files:dead-${row}:0`)
            throw new OfficeError(says === 'stopped' ? 'tc-office stopped before this change was known to be done. Look at the folder before trying again.' : 'The record of that operation id cannot be read, so it is not known what it did. Nothing was done.', 'unresolved')
          return guest(verb, a)
        })
        const kept = await paired('work.files.trash', { refs: [at(path)], op: op(), asked: true }).catch((err: Error) => err)
        // Unresolved: the pending row and its helper id stay for a later look, and the words say it is not known.
        expect(rig.db.prepare(`SELECT state FROM work_files_trash WHERE id = ?`).get(row), says).toMatchObject({ state: 'moving' })
        expect(String(kept instanceof Error ? kept.message : JSON.stringify(kept)), says).toMatch(/not known/)
      }
    })

    /** Round 10's two-file cell, with B's forward reply lost: the act, its Result, and the stand-in's loss switches. */
    async function twoFileCell() {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      put(`${GENERAL}\\Old\\A.txt`, false, 'a')
      put(`${GENERAL}\\Old\\B.txt`, false, 'b')
      const ctx = await wire()
      const place = await vmPlace()
      const sw = { loseForwardB: true, loseBackB: 0, journalAway: false, blockA: false }
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        const op = a.op as string | undefined
        const onB = typeof a.path === 'string' && (a.path as string).toLowerCase().endsWith('\\b.txt')
        if (verb === 'files.move' && onB && sw.loseForwardB && !op?.includes(':undo:')) {
          await guest(verb, a)
          throw new VmUnreachable('the link dropped')
        }
        if (verb === 'files.move' && onB && op?.includes(':undo:') && sw.loseBackB > 0) {
          sw.loseBackB--
          await guest(verb, a)
          throw new VmUnreachable('the link dropped')
        }
        // A teammate's save lands in Old between the press's look and A's write: the guest refuses A alone.
        const onA = typeof a.path === 'string' && (a.path as string).toLowerCase().endsWith('\\a.txt')
        if (verb === 'files.move' && onA && op?.includes(':undo:') && sw.blockA) throw new OfficeError('A file named "A.txt" is already there.', 'refused')
        if (verb === 'files.outcome' && sw.journalAway) throw new VmUnreachable('the VM is asleep')
        return guest(verb, a)
      })
      const moved = await tool('files_move', { place, paths: ['Old/A.txt', 'Old/B.txt'], to: { place, path: 'Budgets' } }, ctx)
      expect(moved.isError, moved.text).toBeFalsy()
      sw.loseForwardB = false
      const result = results.list({ sessionId: 't1' })[0]!
      return { sw, result }
    }

    it("a recovered file's way back whose reply is lost keeps one record through later presses: never read back but on the journal's word (Sol R11-S1)", async () => {
      const { sw, result } = await twoFileCell()
      // Press 1: B is recovered from the forward journal; A goes back; B's way back is made but both replies are lost.
      sw.loseBackB = 2
      const kept = await pressUndo(result.id)
      expect(kept.undoneAt).toBeNull()
      expect(disk.has(`${GENERAL}\\Old\\A.txt`.toLowerCase())).toBe(true)
      // Press 2 while the journal cannot be asked: nothing claims B either way, and nothing moves it.
      sw.journalAway = true
      const before = calls.filter((c) => c.verb === 'files.move').length
      const still = await pressUndo(result.id)
      expect(still.undoneAt).toBeNull()
      expect(still.undo).toBeTruthy()
      expect(calls.filter((c) => c.verb === 'files.move').length).toBe(before)
      // Press 3 once the journal answers: B went back on its word alone, with no second move.
      sw.journalAway = false
      const done = await pressUndo(result.id)
      expect(done.undoneAt).toBeTruthy()
      expect(calls.filter((c) => c.verb === 'files.move').length).toBe(before)
      expect(disk.has(`${GENERAL}\\Old\\B.txt`.toLowerCase())).toBe(true)
      expect(disk.has(`${GENERAL}\\Budgets\\B.txt`.toLowerCase())).toBe(false)
    })

    it("a recovered file already back is left alone while another file holds the row open: the row completes once that one goes (Sol R11-S1)", async () => {
      const { sw, result } = await twoFileCell()
      // Press 1: B is recovered and goes back; A's way back is refused at the write (a teammate's save took its
      // old name between the press's look and the write).
      sw.blockA = true
      const partly = await pressUndo(result.id)
      expect(partly.undoneAt).toBeNull()
      expect(disk.has(`${GENERAL}\\Old\\B.txt`.toLowerCase())).toBe(true)
      // The name comes free; the next press puts A back and the row completes: B is never asked after or re-moved.
      sw.blockA = false
      const moves = calls.filter((c) => c.verb === 'files.move').length
      const done = await pressUndo(result.id)
      expect(done.undoneAt).toBeTruthy()
      expect(calls.filter((c) => c.verb === 'files.move').length).toBe(moves + 1)
      expect(disk.has(`${GENERAL}\\Old\\A.txt`.toLowerCase()) && disk.has(`${GENERAL}\\Old\\B.txt`.toLowerCase())).toBe(true)
    })

    it("a rename whose replies are both lost keeps its record from the op id: never judged from the paths, undone on the journal's word (Sol R12-S1)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Drafts`, true)
      const ctx = await wire()
      const place = await vmPlace()
      // The guest renames the folder; the reply is lost, and its same-id retry's too. The new name is readable at once.
      let lostRenames = 0
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (verb === 'files.rename' && !(a.op as string).includes(':undo:') && lostRenames < 2) {
          lostRenames++
          await guest(verb, a)
          throw new VmUnreachable('the link dropped')
        }
        return guest(verb, a)
      })
      const done = await tool('files_move', { place, paths: ['Drafts'], name: 'Archive' }, ctx)
      expect(done.isError, done.text).toBeFalsy()
      // Nothing read the paths to call it done: the record stays open under the op id the writer was sent.
      expect(done.text).toContain('May or may not have been renamed')
      const result = results.list({ sessionId: 't1' })[0]!
      const undone = await pressUndo(result.id)
      // The journal's kept receipt confirms the rename, and the way back renames it back.
      expect(undone.undoneAt).toBeTruthy()
      expect(disk.has(`${GENERAL}\\Drafts`.toLowerCase())).toBe(true)
      expect(disk.has(`${GENERAL}\\Archive`.toLowerCase())).toBe(false)
    })

    it("a move that loses its first file's reply keeps every record from the op id: the journal puts back what went, what never began needs nothing (Sol R12-S1)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      put(`${GENERAL}\\Old\\A.txt`, false, 'a')
      put(`${GENERAL}\\Old\\B.txt`, false, 'b')
      const ctx = await wire()
      const place = await vmPlace()
      // A's move is made in the guest but both replies are lost, before B's move is ever asked.
      let lostA = 0
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (verb === 'files.move' && (a.path as string).toLowerCase().endsWith('\\a.txt') && !(a.op as string).includes(':undo:') && lostA < 2) {
          lostA++
          await guest(verb, a)
          throw new VmUnreachable('the link dropped')
        }
        return guest(verb, a)
      })
      const done = await tool('files_move', { place, paths: ['Old/A.txt', 'Old/B.txt'], to: { place, path: 'Budgets' } }, ctx)
      expect(done.isError, done.text).toBeFalsy()
      expect(done.text).toContain('May or may not have been moved: A.txt, B.txt')
      const result = results.list({ sessionId: 't1' })[0]!
      const undone = await pressUndo(result.id)
      // A's journal receipt puts it back; B's writer holds no row for it, so it never left and needs nothing.
      expect(undone.undoneAt).toBeTruthy()
      expect(disk.has(`${GENERAL}\\Old\\A.txt`.toLowerCase())).toBe(true)
      expect(disk.has(`${GENERAL}\\Old\\B.txt`.toLowerCase())).toBe(true)
      expect(disk.has(`${GENERAL}\\Budgets\\A.txt`.toLowerCase())).toBe(false)
    })

    it("a filename typed in lowercase keeps its record by the call's own index, never its name (Sol R12-S2)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      put(`${GENERAL}\\Old\\A.txt`, false, 'a')
      put(`${GENERAL}\\Old\\B.txt`, false, 'b')
      const ctx = await wire()
      const place = await vmPlace()
      // The thread types b.txt; the stat holds B.txt. The move runs under the request's spelling and loses B's reply twice.
      let lostB = 0
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (verb === 'files.move' && (a.path as string).endsWith('\\b.txt') && !(a.op as string).includes(':undo:') && lostB < 2) {
          lostB++
          await guest(verb, a)
          throw new VmUnreachable('the link dropped')
        }
        return guest(verb, a)
      })
      const moved = await tool('files_move', { place, paths: ['Old/A.txt', 'Old/b.txt'], to: { place, path: 'Budgets' } }, ctx)
      expect(moved.isError, moved.text).toBeFalsy()
      const result = results.list({ sessionId: 't1' })[0]!
      const undone = await pressUndo(result.id)
      // B's record rode the call's index, whatever its spelling: the journal's receipt puts it back with A's.
      expect(disk.has(`${GENERAL}\\Old\\B.txt`.toLowerCase()), 'B back in Old').toBe(true)
      expect(disk.has(`${GENERAL}\\Budgets\\B.txt`.toLowerCase())).toBe(false)
      expect(undone.undoneAt).toBeTruthy()
    })

    it("a confirmed receipt keeps the index of the writer's call through a refusal before it (Sol R12-S2)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      put(`${GENERAL}\\Old\\X.txt`, false, 'x')
      put(`${GENERAL}\\Old\\A.txt`, false, 'a')
      put(`${GENERAL}\\Old\\B.txt`, false, 'b')
      const ctx = await wire()
      const place = await vmPlace()
      // X's forward move is refused at the write; A and b.txt land with receipts. Then b.txt's way back is refused
      // once (a name taken that comes free), so a later press retries it alone.
      const sw = { refuseForwardX: true, blockBackB: false }
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        const path = (a.path as string | undefined)?.toLowerCase() ?? ''
        const op = a.op as string | undefined
        if (verb === 'files.move' && path.endsWith('\\x.txt') && sw.refuseForwardX && !op?.includes(':undo:')) throw new OfficeError('A file named "X.txt" is already there.', 'refused')
        if (verb === 'files.move' && path.endsWith('\\b.txt') && sw.blockBackB && op?.includes(':undo:')) throw new OfficeError('A file named "b.txt" is already there.', 'refused')
        return guest(verb, a)
      })
      const moved = await tool('files_move', { place, paths: ['Old/X.txt', 'Old/A.txt', 'Old/b.txt'], to: { place, path: 'Budgets' } }, ctx)
      expect(moved.isError, moved.text).toBeFalsy()
      const result = results.list({ sessionId: 't1' })[0]!
      sw.blockBackB = true
      const partly = await pressUndo(result.id)
      expect(partly.undoneAt).toBeNull()
      expect(disk.has(`${GENERAL}\\Old\\A.txt`.toLowerCase())).toBe(true)
      // The name comes free: the next press retries b.txt alone, by its own index, never skipped as A's twin.
      sw.blockBackB = false
      const moves = calls.filter((c) => c.verb === 'files.move').length
      const done = await pressUndo(result.id)
      expect(done.undoneAt).toBeTruthy()
      expect(calls.filter((c) => c.verb === 'files.move').length).toBe(moves + 1)
      expect(disk.has(`${GENERAL}\\Old\\B.txt`.toLowerCase()), 'B back in Old').toBe(true)
    })

    it("an older peer's fixed unreachable sentence reads as unknown: the record is kept, and the journal settles it (Sol R14-S1)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Drafts`, true)
      const ctx = await wire()
      const place = await vmPlace()
      // The words as a build from before the distinct code sends them: a plain error, never the local class. The
      // call never reached the helper, so its journal holds no row.
      let threw = 0
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (verb === 'files.rename' && !(a.op as string).includes(':undo:') && threw < 2) {
          threw++
          throw new OfficeError('The Windows VM is unreachable: the link dropped after the request went. Try again: the same change is asked of it once.', 'failed')
        }
        return guest(verb, a)
      })
      const done = await tool('files_move', { place, paths: ['Drafts'], name: 'Archive' }, ctx)
      expect(done.isError, done.text).toBeFalsy()
      expect(done.text).toContain('May or may not have been renamed')
      const result = results.list({ sessionId: 't1' })[0]!
      const undone = await pressUndo(result.id)
      expect(undone.undoneAt).toBeTruthy()
      expect(disk.has(`${GENERAL}\\Drafts`.toLowerCase())).toBe(true)
    })

    it("a batch names a file once, by its record, never by two spellings (Sol R14-S3)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      put(`${GENERAL}\\Old\\A.txt`, false, 'a')
      put(`${GENERAL}\\Old\\B.txt`, false, 'b')
      put(`${GENERAL}\\Old\\C.txt`, false, 'c')
      const ctx = await wire()
      const place = await vmPlace()
      // The thread types b.txt; the stat holds B.txt; B's reply is lost twice. A second act joins the same Result.
      let lostB = 0
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (verb === 'files.move' && (a.path as string).endsWith('\\b.txt') && !(a.op as string).includes(':undo:') && lostB < 2) {
          lostB++
          await guest(verb, a)
          throw new VmUnreachable('the link dropped')
        }
        return guest(verb, a)
      })
      const one = await tool('files_move', { place, paths: ['Old/A.txt', 'Old/b.txt'], to: { place, path: 'Budgets' } }, ctx)
      expect(one.isError, one.text).toBeFalsy()
      const two = await tool('files_move', { place, paths: ['Old/C.txt'], to: { place, path: 'Budgets' } }, ctx)
      expect(two.isError, two.text).toBeFalsy()
      const row = results.list({ sessionId: 't1' })[0]!
      // One file, one word: it may or may not have moved; its other spelling is never counted "not done".
      expect(row.summary).toContain('may or may not have moved: b.txt')
      expect(row.summary).not.toContain('not done')
    })

    it("a peer that took the call and never answered is a loss: the record stays, and the writer's journal puts the file back (Sol R16-S1)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Drafts`, true)
      const ctx = await wire()
      const place = await vmPlace()
      // The writer journals the rename and replies after the caller's deadline: the answer, not the write, is lost.
      let timedOut = 0
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (verb === 'files.rename' && !(a.op as string).includes(':undo:') && timedOut < 1) {
          timedOut++
          await guest(verb, a)
          throw new PeerAnswerLost('the Mac did not answer thread.start within 120 s')
        }
        return guest(verb, a)
      })
      const done = await tool('files_move', { place, paths: ['Drafts'], name: 'Archive' }, ctx)
      expect(done.isError, done.text).toBeFalsy()
      expect(done.text).toContain('May or may not have been renamed')
      // This rig is both hosts at once: the writer's own row stands as a lost answer leaves it there, its guest
      // journal keeping the receipt.
      const result = results.list({ sessionId: 't1' })[0]!
      rig.db.prepare(`UPDATE work_files_ops SET state = 'lost' WHERE state = 'failed'`).run()
      const undone = await pressUndo(result.id)
      expect(undone.undoneAt).toBeTruthy()
      expect(disk.has(`${GENERAL}\\Drafts`.toLowerCase())).toBe(true)
      expect(disk.has(`${GENERAL}\\Archive`.toLowerCase())).toBe(false)
    })

    it("a link that drops after the change went out is a loss on either route: the op id is kept, and Results puts it back from the writer's journal (Sol R17-S1)", async () => {
      saysCreated = true
      // The registered Mac's socket closing with the call out, and the outgoing link's own deadline. Each reaches the
      // act's catch whole, as the peer call's error does (a multi-file move's VM step catches per file, so a
      // one-thing rename stands in for the dispatched change: the catch reads no verb).
      const cuts: [string, () => Error][] = [
        ['dropped', () => new PeerCallDropped('env_mac', 'Mac offline: env_mac closed the socket with the call out')],
        ['timed', () => new PeerAnswerLost('thread.start on box timed out')]
      ]
      for (const [label] of cuts) put(`${GENERAL}\\Drafts-${label}`, true)
      const ctx = await wire()
      const place = await vmPlace()
      for (const [label, cut] of cuts) {
        let lost = 0
        // The writer renames the folder and journals it; the link drops before its reply reaches the caller.
        setVmCall(async (verb, args) => {
          const a = (args ?? {}) as Record<string, unknown>
          if (verb === 'files.rename' && !(a.op as string).includes(':undo:') && lost < 1) {
            lost++
            await guest(verb, a)
            throw cut()
          }
          return guest(verb, a)
        })
        const done = await tool('files_move', { place, paths: [`Drafts-${label}`], name: `Archive-${label}` }, ctx)
        expect(done.isError, `${label}: ${done.text}`).toBeFalsy()
        expect(done.text, label).toContain('May or may not have been renamed')
        expect(disk.has(`${GENERAL}\\Archive-${label}`.toLowerCase()), label).toBe(true)
        // The link is back: the writer's own row stands as a lost answer leaves it, its journal holding the receipt.
        const result = results.list({ sessionId: 't1' })[0]!
        rig.db.prepare(`UPDATE work_files_ops SET state = 'lost' WHERE state = 'failed'`).run()
        const undone = await pressUndo(result.id)
        expect(undone.undoneAt, label).toBeTruthy()
        expect(disk.has(`${GENERAL}\\Drafts-${label}`.toLowerCase()), label).toBe(true)
        expect(disk.has(`${GENERAL}\\Archive-${label}`.toLowerCase()), label).toBe(false)
      }
    })

    it("a pre-write unreachable is a refusal, never a loss: nothing was sent, so nothing may have moved (Sol R16-O5)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Plans`, true)
      const ctx = await wire()
      const place = await vmPlace()
      const rows = results.list({ sessionId: 't1' }).length
      // The share goes away before the write can be sent: the writer's own away words, nothing dispatched.
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (verb === 'files.rename') throw new OfficeError('Plans is not reachable now: the share is away.', 'failed')
        return guest(verb, a)
      })
      const done = await tool('files_move', { place, paths: ['Plans'], name: 'Archive' }, ctx)
      expect(done.isError).toBe(true)
      expect(done.text).toContain('not reachable now')
      expect(done.text).not.toContain('May or may not')
      expect(results.list({ sessionId: 't1' }).length).toBe(rows)
    })

    it("a batch with only unknown writes leads with the unknown act and its files (Sol R16-O7)", async () => {
      saysCreated = true
      put(`${GENERAL}\\One`, true)
      put(`${GENERAL}\\Two`, true)
      const ctx = await wire()
      const place = await vmPlace()
      // Two renames, both answers lost (each write and its same-id retry).
      let lost = 0
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (verb === 'files.rename' && !(a.op as string).includes(':undo:') && lost < 4) {
          lost++
          throw new VmUnreachable('the link dropped')
        }
        return guest(verb, a)
      })
      expect((await tool('files_move', { place, paths: ['One'], name: 'One B' }, ctx)).isError).toBeFalsy()
      expect((await tool('files_move', { place, paths: ['Two'], name: 'Two B' }, ctx)).isError).toBeFalsy()
      const row = results.list({ sessionId: 't1' })[0]!
      expect(row.summary.startsWith('May or may not have moved: '), row.summary).toBe(true)
      expect(row.summary).toContain('One')
      expect(row.summary).toContain('Two')
    })

    it("a writer's refusal is an answer, not a loss: the thread hears the reason and no Results row is made (Opus R13-S1)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Drafts`, true)
      const ctx = await wire()
      const place = await vmPlace()
      const rows = results.list({ sessionId: 't1' }).length
      // Word in the VM still has the file open: the helper refuses with its own sentence.
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (verb === 'files.rename') throw new OfficeError('The process cannot access the file because it is being used by another process.', 'refused')
        return guest(verb, a)
      })
      const done = await tool('files_move', { place, paths: ['Drafts'], name: 'Archive' }, ctx)
      expect(done.isError).toBe(true)
      expect(done.text).toContain('The process cannot access the file')
      expect(done.text).not.toContain('May or may not')
      expect(results.list({ sessionId: 't1' }).length).toBe(rows)
      expect(disk.has(`${GENERAL}\\Drafts`.toLowerCase())).toBe(true)
    })

    it("an Undo whose records all settle 'not' completes the row in plain words, never an error that keeps the button (Opus R13-S1)", async () => {
      saysCreated = true
      const ctx = await wire()
      const place = await vmPlace()
      // Twice: a record whose writer holds no row for it (the call never reached the VM), and one whose journal says
      // the write failed. Both mean nothing moved, and one press closes the row.
      for (const says of ['none', 'failed'] as const) {
        put(`${GENERAL}\\Drafts-${says}`, true)
        let lostRenames = 0
        setVmCall(async (verb, args) => {
          const a = (args ?? {}) as Record<string, unknown>
          const op = a.op as string | undefined
          if (verb === 'files.rename' && !op?.includes(':undo:') && lostRenames < 2) {
            lostRenames++
            throw new VmUnreachable('the link dropped')
          }
          if (verb === 'files.outcome' && says === 'failed') return { state: 'failed', verb: 'files.rename' }
          return guest(verb, a)
        })
        const done = await tool('files_move', { place, paths: [`Drafts-${says}`], name: `Archive-${says}` }, ctx)
        expect(done.isError, done.text).toBeFalsy()
        const result = results.list({ sessionId: 't1' })[0]!
        const renames = calls.filter((c) => c.verb === 'files.rename' && (c.args.op as string).includes(':undo:')).length
        const undone = await pressUndo(result.id)
        expect(undone.undoneAt, says).toBeTruthy()
        // The note names the file (Sol R16-O3): it never reads over the row's other acts or an earlier press's moves.
        expect(undone.summary, says).toContain(`Drafts-${says} had not moved, so it needed no undoing.`)
        expect(calls.filter((c) => c.verb === 'files.rename' && (c.args.op as string).includes(':undo:')).length, says).toBe(renames)
        expect(disk.has(`${GENERAL}\\Drafts-${says}`.toLowerCase()), says).toBe(true)
      }
    })

    /**
     * A lost reply, then the same-id retry meets the record a stopped helper left and gets the unresolved refusal
     * (Sol R9-S2): the outcome is unknown, the file's record and the Undo stay; once the guest's journal can answer
     * for that id, the next press completes without moving anything again.
     */
    async function lostThenUnresolved(code: 'unresolved' | 'failed') {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      put(`${GENERAL}\\Old\\A.txt`, false, 'x')
      const ctx = await wire()
      const place = await vmPlace()
      const moved = await tool('files_move', { place, paths: ['Old/A.txt'], to: { place, path: 'Budgets' } }, ctx)
      expect(moved.isError, moved.text).toBeFalsy()
      const result = results.list({ sessionId: 't1' })[0]!
      const row = () => rig.db.prepare('SELECT * FROM work_results WHERE id = ?').get(result.id) as { undo: string }
      // The guest moves the file back, then its helper stops before keeping the outcome; the reply is lost. The
      // same-id retry finds the running record and answers the unresolved refusal (a new helper's own `unresolved`
      // code; an older one said `failed` with the same sentence).
      const stoppedOps = new Set<string>()
      let settles = false
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        const o = a.op as string | undefined
        if (verb === 'files.move' && o?.includes(':undo:')) {
          if (!stoppedOps.has(o)) {
            stoppedOps.add(o)
            // The move is made; the helper stops before journaling it, and the reply never arrives.
            const from = a.path as string
            const f = disk.get(from.toLowerCase())!
            disk.delete(from.toLowerCase())
            const to = `${a.dir}\\${from.slice(from.lastIndexOf('\\') + 1)}`
            disk.set(to.toLowerCase(), { ...f, path: to })
            throw new VmUnreachable('the link dropped')
          }
          throw new OfficeError('tc-office stopped before this change was known to be done. Look at the folder before trying again.', code)
        }
        if (verb === 'files.outcome' && settles && o && stoppedOps.has(o)) return { state: 'done', verb: 'files.move', value: null }
        return guest(verb, a)
      })
      const kept = await pressUndo(result.id)
      // The outcome is unknown: the file's record and the Undo stay, the row reads unconfirmed (never an ordinary
      // refusal), and the reason is the helper's own sentence.
      expect(kept.undoneAt).toBeNull()
      expect(kept.summary).toContain('tc-office stopped before this change was known to be done')
      expect(kept.summary).toContain('may or may not have gone')
      expect((kept.ref as { unresolved?: boolean }).unresolved).toBe(true)
      const open = Object.values((JSON.parse(row().undo) as { args: { ops?: Record<string, Record<string, { op: string }>> } }).args.ops ?? {}).flatMap((files) => Object.values(files))
      expect(open).toHaveLength(1)
      // Once the guest's journal answers for that id, the next press completes without moving anything again.
      settles = true
      const before = calls.filter((c) => c.verb === 'files.move').length
      const done = await pressUndo(result.id)
      expect(done.undoneAt).toBeTruthy()
      expect(calls.filter((c) => c.verb === 'files.move').length).toBe(before)
      expect(disk.has(`${GENERAL}\\Old\\A.txt`.toLowerCase())).toBe(true)
    }

    it("a lost reply on one file of a forward move keeps that file's record: Undo puts back what answered and stays open, then the journal's receipt puts back the rest (Sol R10-S1)", async () => {
      saysCreated = true
      put(`${GENERAL}\\Old`, true)
      put(`${GENERAL}\\Old\\A.txt`, false, 'a')
      put(`${GENERAL}\\Old\\B.txt`, false, 'b')
      const ctx = await wire()
      const place = await vmPlace()
      // The guest moves both; B's reply is lost on the way back, on the retry too. The journal cannot be asked yet.
      let bLost = 0
      let journalAway = true
      setVmCall(async (verb, args) => {
        const a = (args ?? {}) as Record<string, unknown>
        if (verb === 'files.move' && (a.path as string).toLowerCase().endsWith('\\b.txt') && !(a.op as string).includes(':undo:')) {
          bLost++
          await guest(verb, a)
          throw new VmUnreachable('the link dropped')
        }
        if (verb === 'files.outcome' && journalAway) throw new VmUnreachable('the VM is asleep')
        return guest(verb, a)
      })
      const moved = await tool('files_move', { place, paths: ['Old/A.txt', 'Old/B.txt'], to: { place, path: 'Budgets' } }, ctx)
      expect(moved.isError, moved.text).toBeFalsy()
      expect(bLost).toBe(2)
      expect(disk.has(`${GENERAL}\\Budgets\\A.txt`.toLowerCase()) && disk.has(`${GENERAL}\\Budgets\\B.txt`.toLowerCase())).toBe(true)
      const result = results.list({ sessionId: 't1' })[0]!
      // The row never claims B was not done: it may or may not have moved.
      expect(result.summary).not.toContain('not done: B.txt')
      // His press while the guest cannot be asked: A goes back on its receipt; B's way is unknown, so the Undo stays.
      const kept = await pressUndo(result.id)
      expect(kept.undoneAt).toBeNull()
      expect(kept.undo).toBeTruthy()
      expect(disk.has(`${GENERAL}\\Old\\A.txt`.toLowerCase())).toBe(true)
      expect(disk.has(`${GENERAL}\\Budgets\\B.txt`.toLowerCase())).toBe(true)
      // Once the guest's journal answers for B, the next press takes its receipt and puts B back the checked way.
      journalAway = false
      const done = await pressUndo(result.id)
      expect(done.undoneAt).toBeTruthy()
      expect(disk.has(`${GENERAL}\\Old\\B.txt`.toLowerCase())).toBe(true)
      expect(disk.has(`${GENERAL}\\Budgets\\B.txt`.toLowerCase())).toBe(false)
    })

    it("a lost reply whose same-id retry answers the helper's unresolved refusal keeps the record and the Undo; the guest journal then settles it (Sol R9-S2)", async () => {
      await lostThenUnresolved('unresolved')
    })

    it("an older helper's replay of a stopped record (code failed, the same sentence) is read the same way (Sol R9-S2)", async () => {
      await lostThenUnresolved('failed')
    })
  })
})
