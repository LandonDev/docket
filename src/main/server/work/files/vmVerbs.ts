import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { FileDone, FileGoneTo, FileMakeKind } from '@shared/contract-work-files'
import { freeName, refKey, UNTITLED, type FileEntry } from '@shared/work/files'
import type { WorkCtx } from '../modules'
import { entryOfGuest, vmList, vmVerbs, type GuestEntry } from '../office/vm/files'
import { vmCall, VmUnreachable } from '../office/vm/link'
import { OfficeError } from '../office/carrier'
import { filesState, withMarks } from './handle'
import { fileMakerFor } from './hooks'
import { blankOf, formIn, MAKER_KIND } from './make'
import { fileMoved } from './moved'
import { forgetVmList, libraryEntry, libraryKey, rowOfGuest, teamsPlaces, type LibraryPlace } from './places/teams'
import { closeTabsOn } from './trash'
import type { ShownWrites } from './copies'
import { dropName } from './names'
import { workspaceHere, type DoorPlace } from './policy'
import type { Caller } from '../modules'
import { fileLocked, FileRefused, GUEST_UNREAD, HASH_MAX, NAME_TAKEN, OpLost, UNCHECKABLE, withFileLocks } from './write'

/**
 * New, rename, move, edit and delete in a library OneDrive syncs in the Windows VM this host keeps
 * (docs/agents/work-files.md "The Windows VM's verbs"). The verbs of verbs.ts and trash.ts come here once the
 * door has admitted the change and their own operation id is journalled (`runOp`): each thing is changed by the
 * guest's helper (native/tc-office-win/TcOffice.cs, `files.mkdir`, `files.rename`, `files.move`, `files.write`,
 * `files.recycle`), which holds both ends to OneDrive's mounts again and journals the change under an operation id
 * made from this one. An answer lost on the way back is asked again by that same id, which the helper answers
 * without doing it twice; lost again, it is `OpLost`, and the same id from the caller asks once more.
 */

/** A located file or folder in the VM: its place there and its key. */
export interface VmWhere {
  path: string
  place: DoorPlace
  library: LibraryPlace
  key: string
}

const WRITING = 'A thread is writing in this file. Try when it is done.'
/** His own window, as the host itself asks for its places. */
const OWN: Caller = { kind: 'local', caps: ['read', 'operate', 'approve'] }
const PLACE_ITSELF = 'A place itself cannot be renamed or moved.'
export const VM_NO_TEMPLATE = 'A file in the Windows VM is made blank. Make it from a template in your workspace\'s folder.'

const dirOf = (path: string): string => path.slice(0, path.lastIndexOf('\\'))
const baseOf = (path: string): string => path.slice(path.lastIndexOf('\\') + 1)
const inDir = (dir: string, name: string): string => `${dir.replace(/\\+$/, '')}\\${name}`
const sameGuest = (a: string, b: string): boolean => a.replace(/\\+$/, '').toLowerCase() === b.replace(/\\+$/, '').toLowerCase()
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Whether a thing is a place's own top (a channel's folder, a library's): never renamed, moved or deleted. */
export const isTop = (w: VmWhere): boolean => sameGuest(w.path, w.library.top) || sameGuest(w.path, w.library.library.path)

/** The guest's operation id for one thing of a change: the change's own id, and the thing's place in it. */
export const guestOp = (op: string, i = 0): string => `tc-files:${op}:${i}`

/** How long one change in the guest may take: a recycle of a big folder is the longest. */
const CHANGE_MS = 120_000

/**
 * The guest's own word that an operation id's outcome cannot be told (Sol R9-S2): its journal holds a record a stopped
 * helper left (still `running` on disk), or one it cannot read. A new helper answers these with its own `unresolved`
 * code; an older one said `failed` with the same sentences. Either way nothing is known here: the change may have been
 * made, so it is carried as `OpLost` (the op id and the Undo stay), never as an ordinary refusal.
 */
const unresolvedReplay = (err: unknown): OpLost | null => {
  if (!(err instanceof OfficeError)) return null
  if (err.code === 'unresolved' || /^tc-office stopped before this change was known to be done\./.test(err.message) || /^The record of that operation id cannot be read/.test(err.message)) return new OpLost(err.message)
  return null
}

/**
 * One change in the guest, under its operation id. A lost answer (the link dropped after the request went, the
 * machine did not answer in time) is asked once more with the same id: the helper's journal answers what the first
 * did, or does it now if it never arrived. Lost twice, nothing is known here: `OpLost`. A replay the journal cannot
 * settle (a stopped helper's record, an unreadable one) is `OpLost` too, never an ordinary refusal (Sol R9-S2).
 */
export async function guestChange<T>(verb: string, args: Record<string, unknown> & { op: string }, signal?: AbortSignal): Promise<T> {
  try {
    return (await vmCall(verb, args, { timeoutMs: CHANGE_MS, signal })) as T
  } catch (err) {
    const unresolved = unresolvedReplay(err)
    if (unresolved) throw unresolved
    if (!(err instanceof VmUnreachable)) throw err
  }
  try {
    return (await vmCall(verb, args, { timeoutMs: CHANGE_MS, signal })) as T
  } catch (again) {
    if (again instanceof VmUnreachable) throw new OpLost(`${again.message} Try again: the same change is asked of it once.`)
    throw unresolvedReplay(again) ?? again
  }
}

/** A thing the guest answered, as a listing row of its place, with his marks. */
export function guestEntryOf(ctx: WorkCtx, workspaceId: string, at: LibraryPlace, e: GuestEntry): FileEntry {
  return withMarks(filesState(ctx), workspaceId, [libraryEntry(at, dirOf(e.path), rowOfGuest(entryOfGuest(at.library.id, e)))])[0]!
}

/** Each changed folder: what was kept of its listing goes, and every window that may read hears that it changed (a guest path is named by any key that may read, as a listing is). */
export function guestSaid(ctx: WorkCtx, workspaceId: string, at: LibraryPlace, dirs: Iterable<string>): void {
  for (const dir of new Set(dirs)) {
    forgetVmList(at.library.id, dir)
    try {
      ctx.push({ push: 'work.files', workspaceId, at: libraryKey(at, dir) }, { need: 'read' })
    } catch (err) {
      ctx.log(`files: a changed folder's push failed: ${message(err)}`)
    }
  }
}

/**
 * New in a VM folder: a folder, a text file, or an Office file a maker writes, named as on this host, never over
 * anything. `data`: the new file's bytes made elsewhere (Save as Word to…, saveAsWord.ts) in place of a blank.
 * `exact`: a held act's press, which makes the name its card showed or nothing.
 */
export async function vmMake(ctx: WorkCtx, workspaceId: string, folder: VmWhere, p: { kind: FileMakeKind; name?: string; op: string; data?: Buffer; exact?: boolean }): Promise<FileDone & { version?: string }> {
  const form = formIn(folder.place, p.kind)
  const ext = form ? `.${form}` : ''
  const named = p.name?.trim()
  const wanted = named ? (ext && !named.toLowerCase().endsWith(ext) ? `${named}${ext}` : named) : `${UNTITLED[p.kind]}${ext}`
  // NTFS and OneDrive read names case-blind: the free name is found so.
  const names = new Set((await vmList(folder.library.library, folder.path)).map((e) => e.name.normalize('NFC').toLowerCase()))
  const taken = (n: string) => names.has(n.normalize('NFC').toLowerCase())
  // A held act's press makes the name its card showed, or nothing (as verbs.ts `exactIn` does on a disk).
  if (p.exact && named && taken(wanted)) throw new Error(NAME_TAKEN(wanted))
  const name = freeName(wanted, taken)
  const made = await withFileLocks([libraryKey(folder.library, inDir(folder.path, name))], async () => {
    if (p.kind === 'folder') return (await guestChange<{ entry: GuestEntry }>('files.mkdir', { dir: folder.path, name, op: guestOp(p.op) })).entry
    const data = p.data ?? (p.kind === 'text' || !form ? Buffer.alloc(0) : await makerBytes(ctx, p.kind, form, name.slice(0, name.length - ext.length)))
    return (await guestChange<{ entry: GuestEntry }>('files.write', { dir: folder.path, name, data: data.toString('base64'), op: guestOp(p.op) })).entry
  })
  guestSaid(ctx, workspaceId, folder.library, [folder.path])
  // Bytes he gave are made with their receipt: the helper's look at the file it made, in its version's words
  // (`VersionOf`), with these bytes' hash; a size that is not theirs is no receipt.
  const version = p.data && made.size === p.data.length ? `${made.size}:${made.modified}:${made.size <= HASH_MAX ? createHash('sha256').update(p.data).digest('hex') : ''}` : undefined
  return { entries: [guestEntryOf(ctx, workspaceId, folder.library, made)], refused: [], op: p.op, ...(version ? { version } : {}) }
}

/** A blank Office file from its kind's maker, written in a private folder here and read back. */
async function makerBytes(ctx: WorkCtx, kind: Exclude<FileMakeKind, 'folder' | 'text'>, form: NonNullable<ReturnType<typeof formIn>>, title: string): Promise<Buffer> {
  const canvasKind = MAKER_KIND[kind]
  const maker = canvasKind ? fileMakerFor(canvasKind, form) : null
  // No maker of its own (a Word file): Files' own blank of the form, as New makes one anywhere else.
  if (!maker) {
    const blank = blankOf(form)
    if ('from' in blank) return readFileSync(blank.from)
    return Buffer.from(blank)
  }
  const stage = join(ctx.dataDir, 'work-files', 'staging', randomUUID())
  mkdirSync(stage, { recursive: true })
  try {
    const staged = join(stage, `blank.${form}`)
    await maker.blank({ form, path: staged, title })
    return readFileSync(staged)
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

/** Rename in the VM: the same folder, his whole new name, never over anything; what hangs on the file follows it. */
/**
 * A held act's thing (or his Undo's), as the act named it: the version it must be (`size:modified:`, a folder's size 0)
 * and the sentence for one that is not. The box's own look just before the helper's change cannot hold the guest
 * still, so the version goes with the change (`expect`, which a helper that checks it inside its operation refuses
 * on), and the helper's answer is proved by it: a thing moved that was not that version (replaced in the seconds
 * between) is moved back where it was, and the change refused. The press never moves another file.
 */
export interface VmBound {
  version: (i: number) => string | undefined
  says: (name: string) => string
  /** his Undo's way back: the identity the change kept of each thing, and of the folder it goes back into */
  id?: (i: number) => string | undefined
  intoId?: string
}

const guestVersion = (e: GuestEntry): string => `${e.dir ? 0 : e.size}:${e.modified}:`

/**
 * The helper moved `e` from `was` as bound, or the change is refused. A held act's version bound (`expect`) goes with
 * the change for a helper that checks it inside its own operation; this proves the answer for one that does not, and a
 * thing that was not that version goes back where it was. His Undo's way back (an identity bound) is the record
 * helper's own to check at the write, so its answer stands as the outcome (Sol R8-S2).
 */
async function provedOrBack(ctx: WorkCtx, e: GuestEntry, was: string, i: number, bound: VmBound | undefined, op: string): Promise<void> {
  // His Undo's way back (an identity bound): it went only to a helper that takes the whole record (`provenArgs`),
  // which checked the thing's identity and version and the folder's on the handles it wrote through. That answer is
  // the outcome; a read after it only says where the file is, never whether the writer ran, so no look here may turn
  // the helper's done into a refusal (Sol R8-S2).
  if (bound?.id?.(i) !== undefined || bound?.intoId !== undefined) return
  const expect = bound?.version(i)
  if (expect === undefined || guestVersion(e) === expect) return
  try {
    if (!sameGuest(e.path, was)) await guestChange('files.move', { path: e.path, dir: dirOf(was), op })
    if (baseOf(e.path) !== baseOf(was)) await guestChange('files.rename', { path: inDir(dirOf(was), baseOf(e.path)), name: baseOf(was), op: `${op}:name` })
  } catch (err) {
    ctx.log(`files: ${baseOf(was)} was not as held and could not be moved back from ${e.path}: ${message(err)}`)
  }
  throw new Error(bound?.says(baseOf(was)) ?? '')
}

/**
 * A thing's identity in the guest, whatever its name or times: the volume's serial and its file id as the helper reads
 * them on a handle (`fileId`, FILE_ID_INFO), which a rename or a move keeps and nothing else carries over (Sol R5-S1).
 * Null from a helper built before it said so. A creation time (`created`, an older receipt's `vm:` id) is no identity:
 * NTFS can give a thing made in another's place the old one's time.
 */
export function guestIdOf(e: GuestEntry): string | null {
  const id = (e as GuestEntry & { fileId?: unknown }).fileId
  return typeof id === 'string' && /^[0-9a-f]{16}:[0-9a-f]{32}$|^f\d+$/.test(id) ? `vmf:${id}` : null
}
/**
 * The helper takes each file's whole record of his Undo (TcOffice.cs `MoveProven`): the identities and a file's version
 * from the change, checked on the handles it writes through for every rename, a change of capitals alone included,
 * and a receipt from the handle alone (Sol R7-S2). `files.proven` came before the version and the capitals: a helper
 * that says only it is refused his Undo, which keeps the thing where it is.
 */
export const RECORD_VERB = 'files.record'
/** The guest's own word for a thing (an identity as `guestIdOf` makes it, without its mark). */
const guestWord = (id: string | undefined): string | undefined => (id?.startsWith('vmf:') ? id.slice(4) : undefined)
/** A helper's refusal that the thing or folder is another (it checked it on its handle): his Undo's permanent refusal, in the bound's words. */
const NOT_THE_ONE = /^(.+) is not the one the change moved, so nothing was done\.$/
/**
 * His Undo's way back in the VM goes only to a helper that takes the whole record (`RECORD_VERB`), with each identity
 * it must find: the thing's and, for a move, the folder it goes back into's (a file's version goes as `expect`). One
 * without a helper's word for them is refused for now (`UNCHECKABLE`), and keeps his Undo.
 */
function provenArgs(ctx: WorkCtx, i: number, bound: VmBound | undefined, name: string): Record<string, string> {
  const id = bound?.id?.(i)
  if (id === undefined && bound?.intoId === undefined) return {}
  const expectId = guestWord(id)
  const intoId = guestWord(bound?.intoId)
  if (!vmVerbs(ctx.db).includes(RECORD_VERB) || (id !== undefined && !expectId) || (bound?.intoId !== undefined && !intoId)) throw new Error(UNCHECKABLE(name))
  return { ...(expectId ? { expectId } : {}), ...(intoId ? { intoId } : {}) }
}
/** A guest change of his Undo's way back: the helper's refusal that a thing is another is said as the bound says it. */
type Changed = { entry: GuestEntry; fromId?: string; unlisted?: boolean; unproved?: boolean }
async function provenChange(verb: 'files.rename' | 'files.move', args: Record<string, unknown> & { op: string }, bound: VmBound | undefined): Promise<Changed> {
  try {
    return await guestChange<Changed>(verb, args)
  } catch (err) {
    const other = bound ? NOT_THE_ONE.exec(message(err)) : null
    if (other) throw new Error(bound!.says(other[1]!))
    throw err
  }
}
const fromWord = (fromId: unknown): string | null => (typeof fromId === 'string' && fromId ? guestIdOf({ fileId: fromId } as never) : null)
/**
 * What lies at a guest path now, by its identity (null where the helper cannot say one); null where the helper answered
 * that nothing is there. A read that did not answer proves nothing either way: it throws `GUEST_UNREAD`, a refusal his
 * Undo keeps for (Sol R5-S2).
 */
export async function guestIdHere(path: string): Promise<{ id: string | null } | null> {
  try {
    return { id: guestIdOf((await vmCall('files.stat', { path })) as GuestEntry) }
  } catch (err) {
    if (err instanceof OfficeError && err.code === 'not-found') return null
    throw new Error(GUEST_UNREAD(baseOf(path)))
  }
}

/** A thing's receipt from the helper's handle at the write: its identity, the folder it left, and a file's version (Sol R7-S4). */
const receiptOf = (e: GuestEntry, id: string, from: string | null): { id: string; from?: string; version?: string } => ({ id, ...(from ? { from } : {}), ...(e.dir ? {} : { version: guestVersion(e) }) })

export async function vmRename(ctx: WorkCtx, workspaceId: string, w: VmWhere, name: string, op: string, bound?: VmBound): Promise<FileDone> {
  const dir = dirOf(w.path)
  const to = inDir(dir, name)
  const key = libraryKey(w.library, to)
  const expect = bound?.version(0)
  let from: string | null = null
  let unlisted = false
  let unproved = false
  const moved = await withFileLocks([w.key, key], async () => {
    const proven = provenArgs(ctx, 0, bound, baseOf(w.path))
    const answer = await provenChange('files.rename', { path: w.path, name, op: guestOp(op), ...(expect ? { expect } : {}), ...proven }, bound)
    // The thing as its own handle said it at the rename (Sol R6-S4): its receipt, also where a listing of its new name
    // found nothing or another thing (`unlisted`).
    const e = answer.entry
    unlisted = answer.unlisted === true
    unproved = answer.unproved === true
    // The folder it stays in, by the helper's word on the handle it held through the rename.
    from = fromWord(answer.fromId)
    // Written, and no receipt from its handle (`unproved`): kept with no identity, so nothing is ever held to it or
    // moved back by its name (Sol R7-S4).
    if (!unproved) await provedOrBack(ctx, e, w.path, 0, bound, guestOp(`${op}:back`))
    carry(ctx, w, e, key)
    return e
  })
  guestSaid(ctx, workspaceId, w.library, [dir])
  const entry = guestEntryOf(ctx, workspaceId, w.library, moved)
  const id = unproved ? null : guestIdOf(moved)
  return { entries: [entry], refused: [], op, order: [0], ...(id ? { ids: { [entry.key]: receiptOf(moved, id, from) } } : {}), ...(unlisted ? { unlisted: [entry.name] } : {}) }
}

/** Carries what hangs on a moved thing (its items, star, recent, tab) to where the guest says it went. The thing has moved already; a fault here is said, not undone in the guest. */
function carry(ctx: WorkCtx, w: VmWhere, e: GuestEntry, key: string): void {
  if (sameGuest(e.path, w.path) && e.path === w.path) return
  try {
    fileMoved(ctx, { path: w.path, key: w.key }, { path: e.path, key }, { folder: e.dir })
  } catch (err) {
    ctx.log(`files: what hangs on ${baseOf(w.path)} could not follow it in the Windows VM: ${message(err)}`)
  }
}

/** Move inside one place of the VM: each thing one move into the folder; a taken name is that thing's refused row, and the rest still move. */
export async function vmMove(ctx: WorkCtx, workspaceId: string, all: readonly VmWhere[], to: VmWhere, op: string, check?: (i: number) => Promise<void>, bound?: VmBound): Promise<FileDone> {
  const done: GuestEntry[] = []
  /** each thing in `done` by its index in this ordered call — the record's one name (Sol R12-S2) */
  const order: number[] = []
  /** the identity of the folder each thing in `done` left, read just before its move (Sol R3-S3) */
  const froms: (string | null)[] = []
  /** a thing in `done` the helper moved with no receipt from its handle: kept with no identity (Sol R7-S4) */
  const unproved: boolean[] = []
  const unlisted: string[] = []
  const refused: FileDone['refused'] = []
  const changed = new Set<string>([to.path])
  for (const [i, w] of all.entries()) {
    const name = baseOf(w.path)
    try {
      if (isTop(w)) throw new Error(PLACE_ITSELF)
      if (fileLocked(w.key)) throw new Error(WRITING)
      const key = libraryKey(to.library, inDir(to.path, name))
      const went = await withFileLocks([w.key, key], async () => {
        // A held act's thing, as the guest finds it now, under its lock: the one before it took its time to move.
        await check?.(i)
        const expect = bound?.version(i)
        const proven = provenArgs(ctx, i, bound, name)
        const answer = await provenChange('files.move', { path: w.path, dir: to.path, op: guestOp(op, i), ...(expect ? { expect } : {}), ...proven }, bound)
        const e = answer.entry
        if (answer.unlisted) unlisted.push(e.name)
        // The folder it left, by the helper's word on the handle it held on it through the move: one put at that path
        // since is never recorded as the folder it left (Sol R3-S3, R5-S1).
        const from = fromWord(answer.fromId)
        if (!answer.unproved) await provedOrBack(ctx, e, w.path, i, bound, guestOp(`${op}:back`, i))
        carry(ctx, w, e, key)
        return { e, from, unproved: answer.unproved === true }
      })
      done.push(went.e)
      order.push(i)
      froms.push(went.from)
      unproved.push(went.unproved)
      changed.add(dirOf(w.path))
    } catch (err) {
      // A lost answer with nothing done before it is the whole change's: nothing is said done or refused that is not
      // known. After one that went, the ones that went keep their receipts, and this one is said unknown, its outcome
      // kept in the guest's journal under its own id (`guestOutcomes`), never guessed (Sol R6-S3).
      if (err instanceof OpLost && !done.length) throw err
      refused.push({ name, text: message(err), i, ...(err instanceof OpLost ? { unknown: true } : {}) })
      if (err instanceof OpLost) continue
    }
  }
  guestSaid(ctx, workspaceId, to.library, changed)
  const entries = done.map((e) => guestEntryOf(ctx, workspaceId, to.library, e))
  // Each thing by its identity and the folder it left's, for his Undo (`FileDone.ids`); an older helper says neither.
  const ids: NonNullable<FileDone['ids']> = {}
  for (const [i, e] of done.entries()) {
    const id = unproved[i] ? null : guestIdOf(e)
    // Each identity the writer could read is kept, the thing's even where its folder's could not be.
    if (id) ids[entries[i]!.key] = receiptOf(e, id, froms[i] ?? null)
  }
  return { entries, refused, op, order, ...(Object.keys(ids).length ? { ids } : {}), ...(unlisted.length ? { unlisted } : {}) }
}

/** What a save in the VM answers: as `saveFile` does on this host (save.ts `Saved`). */
export type VmSaved = { version: string; changed: number } | { conflict: { version: string; changed: number } | { gone: true } }

/** An editor's save of a file in the VM: its bytes replaced only while it is still the version `expect` names, written beside and renamed over it there. */
export async function vmSave(ctx: WorkCtx, workspaceId: string, w: VmWhere, data: Uint8Array, expect: string, op: string): Promise<VmSaved> {
  return withFileLocks([w.key], async () => {
    const got = await guestChange<{ version: string; changed: number; entry: GuestEntry } | { conflict: { version: string; changed: number } | { gone: true } }>('files.write', {
      path: w.path,
      data: Buffer.from(data).toString('base64'),
      expect,
      op: guestOp(op)
    })
    if ('conflict' in got) return { conflict: got.conflict }
    guestSaid(ctx, workspaceId, w.library, [dirOf(w.path)])
    return { version: got.version, changed: got.changed }
  })
}

/** A file's bytes and its version, read through the helper for his own window's editor. */
export async function vmReadVersioned(path: string, offset: number, length: number, version?: string, signal?: AbortSignal): Promise<{ data: string; size: number; version: string; changed: number; end: boolean }> {
  const got = (await vmCall('files.read', { path, offset, length, version: true }, { signal })) as { data: string; size: number; eof: boolean; version: string; changed: number }
  if (version !== undefined && version !== got.version) throw new Error('That file changed while it was read. Open it again.')
  return { data: got.data, size: got.size, version: got.version, changed: got.changed, end: got.eof }
}

export interface VmTrashRef {
  at: 'file'
  host: string
  path: string
  bin?: string
  /** The helper's operation id, kept before the request goes out. */
  recycleOp?: string
}

/**
 * What the guest's journal kept of each thing of one change (`guestOp(op, i)`, i < count): done, failed, never there
 * (`none`: it never ran, so it may be asked again), or `unread`: the guest could not be asked, its helper stopped
 * mid-change (`stopped`), or its record cannot be read (`unreadable`) — all unresolved, never "never ran" (Sol R8-S5).
 */
export async function guestOutcomes(op: string, count: number): Promise<{ fates: GuestFate[]; values: (unknown | undefined)[] }> {
  const fates: GuestFate[] = []
  // A done record's kept answer rides along (Sol R10-S1): a forward file whose reply was lost takes its receipt from
  // the journal, never from a path.
  const values: (unknown | undefined)[] = []
  for (let i = 0; i < count; i++) {
    try {
      // Asked at his Undo (tools.ts, and a far host's `outcome` for it): a sleeping VM is woken for the read, once, so his
      // press is settled now rather than when some other call wakes the guest (E R17-O5).
      const got = (await vmCall('files.outcome', { op: guestOp(op, i) }, { wake: true })) as { state: string; value?: unknown }
      fates.push(got.state === 'done' ? 'done' : got.state === 'failed' ? 'failed' : got.state === 'running' ? 'running' : got.state === 'unknown' ? 'none' : 'unread')
      values.push(got.state === 'done' ? got.value : undefined)
    } catch {
      fates.push('unread')
      values.push(undefined)
    }
  }
  return { fates, values }
}

/**
 * What the guest's journal keeps of one thing's change: done, failed, still running (a live helper's own word: one that
 * stopped answers `stopped`, read here as `unread`), no row, or not read (`unread`: unresolved either way, Sol R8-S5).
 */
export type GuestFate = 'done' | 'failed' | 'running' | 'none' | 'unread'
/**
 * What the writer on this host kept of a change under its operation id (`work.files.outcome`, Sol R6-S3, R7-S3): its
 * journal's answer (`running` while it is still under way here), and where that says nothing (a lost answer keeps no
 * row) or names a thing as unknown, the guest's own journal for each of its `count` things. Read on the writer's host
 * before any path is looked at.
 */
export type WriterOutcome = { journal: 'done' | 'failed' | 'stopped' | 'running' | 'none'; result?: FileDone; guest?: GuestFate[]; /** the guest journal's kept answer per thing where its fate is done (Sol R10-S1) */ guestValues?: (unknown | undefined)[] }
export async function writerOutcome(db: WorkCtx['db'], op: string, count: number): Promise<WriterOutcome> {
  const row = db.prepare(`SELECT state, result, writer FROM work_files_ops WHERE id = ?`).get(op) as { state: string; result: string | null; writer: string | null } | undefined
  // A row a stop cut off (write.ts `settleOps`) may have run: `stopped`, which only its own writer can settle.
  const stopped = row?.state === 'failed' && /The app stopped before this finished\./.test(row.result ?? '')
  if (row?.state === 'running') return { journal: 'running' }
  const journal = row?.state === 'done' ? 'done' : stopped ? 'stopped' : row?.state === 'failed' ? 'failed' : 'none'
  const result = journal === 'done' ? (JSON.parse(row!.result ?? '{}') as FileDone) : undefined
  // A journal is asked only of the writer that took the op (Sol R9-S3, R10-S3): the guest's for an op its helper
  // took (`writer`, recorded as the op starts and kept through a lost answer). An absent row means no writer here
  // ever took it (a dispatch that never began), and a row from before the writer was recorded cannot tell: neither
  // ever asks an unrelated VM.
  const guests = row?.writer === 'guest'
  const ask = guests && (journal === 'none' || journal === 'stopped' || !!result?.refused?.some((r) => r.unknown))
  const asked = ask && count > 0 && vmVerbs(db).includes('files.outcome') ? await guestOutcomes(op, Math.min(count, 100)) : null
  return { journal, ...(result ? { result } : {}), ...(asked ? { guest: asked.fates, guestValues: asked.values } : {}) }
}

/** What the helper's `files.recycle` answers: where the thing lies in the bin, or `gone` where Windows deleted it with no bin entry (a cloud's bin took it). */
type Recycled = { bin?: string; gone?: FileGoneTo }
type RecycleOutcome =
  | { state: 'done'; verb: string; value: Recycled }
  | { state: 'failed'; verb: string; message: string }
  | { state: 'running'; verb: string }
  /** a record a stopped helper left, or one its journal cannot read: unresolved either way (Sol R8-S5) */
  | { state: 'stopped' | 'unreadable'; verb?: string }
  | { state: 'unknown' }

async function recycleOutcome(op: string, opts?: { wake?: boolean; signal?: AbortSignal }): Promise<RecycleOutcome> {
  try {
    const got = (await vmCall('files.outcome', { op }, opts)) as RecycleOutcome
    if (got.state === 'unknown' || got.state === 'unreadable' || got.verb === 'files.recycle') return got
    throw new Error('The helper journal answered for another change.')
  } catch (err) {
    throw new OpLost(message(err))
  }
}

/** Called under the file's lock when the helper has confirmed the delete. One no bin holds (`gone`) keeps no row: nothing here can put it back. */
function keepRecycled(ctx: WorkCtx, workspaceId: string, w: VmWhere, id: string, ref: VmTrashRef, got: Recycled, shown: ShownWrites | false): void {
  if (got.gone) ctx.db.prepare("DELETE FROM work_files_trash WHERE id = ? AND state = 'moving'").run(id)
  else
    ctx.db
      .prepare("UPDATE work_files_trash SET ref = ?, state = 'held', held_at = COALESCE(held_at, ?) WHERE id = ? AND state = 'moving'")
      .run(JSON.stringify({ ...ref, bin: got.bin || undefined }), Date.now(), id)
  const workspace = workspaceHere(ctx.db, workspaceId)
  if (workspace) closeTabsOn(ctx, workspace, [w.key, refKey(ref)], '\\', shown)
  dropName(ctx.db, workspaceId, w.key)
  guestSaid(ctx, workspaceId, w.library, [dirOf(w.path)])
}

/** Settle a pending delete from the helper's journal, without asking the VM to wake or change a file. */
export async function settleVmRecycle(ctx: WorkCtx, workspaceId: string, w: VmWhere, id: string, ref: VmTrashRef, signal: AbortSignal): Promise<void> {
  const op = ref.recycleOp
  if (!op || fileLocked(w.key)) return
  await withFileLocks([w.key], async () => {
    if (!ctx.db.prepare("SELECT 1 FROM work_files_trash WHERE id = ? AND state = 'moving'").get(id)) return
    const got = await recycleOutcome(op, { wake: false, signal }).catch(() => null)
    // Settled after its answer was lost: the tab may have taken more of his words since, so its copy is kept.
    if (got?.state === 'done') keepRecycled(ctx, workspaceId, w, id, ref, got.value, false)
    else if (got?.state === 'failed') ctx.db.prepare("DELETE FROM work_files_trash WHERE id = ? AND state = 'moving'").run(id)
  })
}

/**
 * A delete in the VM goes to the Windows Recycle Bin. Keep a pending Trash row and the helper op through lost
 * replies, so a retry can settle it by that same id. Tabs and copies close only when the helper confirms the move.
 * Answers the row's id, or `{ gone }` where Windows deleted it with no bin entry (OneDrive's or a Teams site's bin
 * online took it), which keeps no row.
 */
export async function vmRecycle(ctx: WorkCtx, workspaceId: string, w: VmWhere, op: string, i: number, shown: ShownWrites = {}): Promise<string | { gone: FileGoneTo }> {
  if (isTop(w)) throw new FileRefused('busy', 'A place itself cannot be deleted.')
  if (fileLocked(w.key)) throw new FileRefused('busy', WRITING)
  return withFileLocks([w.key], async () => {
    const recycleOp = guestOp(op, i)
    const rows = ctx.db
      .prepare("SELECT id, state, ref FROM work_files_trash WHERE workspace_id = ? AND provider = 'onedrive' AND (state = 'moving' OR json_extract(ref, '$.recycleOp') = ?)")
      .all(workspaceId, recycleOp) as { id: string; state: string; ref: string }[]
    const previous = rows
      .map((row) => ({ ...row, ref: JSON.parse(row.ref) as VmTrashRef }))
      .filter(({ ref }) => ref.recycleOp && ref.host === ctx.host && sameGuest(ref.path, w.path))
    const same = previous.find(({ ref }) => ref.recycleOp === recycleOp)
    if (same?.state === 'held') return same.id
    const pending = same?.state === 'moving' ? same : previous.find((row) => row.state === 'moving')
    const id = pending?.id ?? randomUUID()
    const helperOp = pending?.ref.recycleOp ?? recycleOp
    const ref: VmTrashRef = pending?.ref ?? { at: 'file', host: ctx.host, path: w.path, recycleOp }
    if (!pending) {
      const parent = { at: 'file', host: ctx.host, path: dirOf(w.path) }
      ctx.db
        .prepare(`INSERT INTO work_files_trash (id, workspace_id, ref, name, place, was_at, state, deleted_at, by, provider) VALUES (?, ?, ?, ?, ?, ?, 'moving', ?, 'owner', 'onedrive')`)
        .run(id, workspaceId, JSON.stringify(ref), baseOf(w.path), w.place.id, JSON.stringify(parent), Date.now())
    }
    let got: Recycled
    try {
      const outcome = pending ? await recycleOutcome(helperOp) : null
      if (outcome?.state === 'running') throw new OpLost('The Recycle Bin has not confirmed that delete yet. Try again.')
      // Unresolved (the helper stopped during it, or its record cannot be read): the pending row and its helper id
      // stay for a later look, and the delete is never run again blind under a fresh id (Sol R8-S5).
      if (outcome?.state === 'stopped') throw new OpLost('It is not known whether that delete was made: tc-office stopped during it. Nothing more was done.')
      if (outcome?.state === 'unreadable') throw new OpLost('It is not known whether that delete was made: its record there cannot be read. Nothing more was done.')
      if (outcome?.state === 'failed') throw new Error(outcome.message)
      got = outcome?.state === 'done' ? outcome.value : await guestChange<Recycled>('files.recycle', { path: ref.path, op: helperOp })
    } catch (err) {
      if (!(err instanceof OpLost)) ctx.db.prepare("DELETE FROM work_files_trash WHERE id = ? AND state = 'moving'").run(id)
      throw err
    }
    // His question's watermark: a copy written while the bin was slow keeps what it took since.
    keepRecycled(ctx, workspaceId, w, id, ref, got, shown)
    return got.gone ? { gone: got.gone } : id
  })
}

export const VM_NO_RESTORE = 'Put it back from the Recycle Bin in the Windows VM.'

/**
 * Put back of a VM row: the helper takes the thing out of the Recycle Bin, by where it said it lies there, to the
 * folder it was in, never over anything (`files.restore`, which checks the bin's own record names that place). A
 * helper without the verb says to put it back from the Recycle Bin there.
 */
export async function vmRestore(ctx: WorkCtx, workspaceId: string, row: { path: string; bin: string; place: string }, op: string): Promise<FileEntry> {
  if (!vmVerbs(ctx.db).includes('files.restore')) throw new Error(VM_NO_RESTORE)
  const at = teamsPlaces(ctx, OWN).places.find((p) => p.place.id === row.place)
  if (!at) throw new Error(VM_NO_RESTORE)
  const e = await withFileLocks([libraryKey(at, row.path)], async () => (await guestChange<{ entry: GuestEntry }>('files.restore', { bin: row.bin, to: row.path, op: guestOp(op) })).entry)
  guestSaid(ctx, workspaceId, at, [dirOf(e.path)])
  return guestEntryOf(ctx, workspaceId, at, e)
}
