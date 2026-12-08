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
import { fileLocked, FileRefused, GUEST_UNREAD, HASH_MAX, NAME_TAKEN, NOT_ITS_FOLDER, NOT_ITS_THING, OpLost, UNCHECKABLE, withFileLocks } from './write'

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
 * One change in the guest, under its operation id. A lost answer (the link dropped after the request went, the
 * machine did not answer in time) is asked once more with the same id: the helper's journal answers what the first
 * did, or does it now if it never arrived. Lost twice, nothing is known here: `OpLost`.
 */
export async function guestChange<T>(verb: string, args: Record<string, unknown> & { op: string }, signal?: AbortSignal): Promise<T> {
  try {
    return (await vmCall(verb, args, { timeoutMs: CHANGE_MS, signal })) as T
  } catch (err) {
    if (!(err instanceof VmUnreachable)) throw err
  }
  try {
    return (await vmCall(verb, args, { timeoutMs: CHANGE_MS, signal })) as T
  } catch (again) {
    if (again instanceof VmUnreachable) throw new OpLost(`${again.message} Try again: the same change is asked of it once.`)
    throw again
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
 * The helper moved `e` from `was` as bound, or the change is refused: its version, and on his Undo's way back the
 * identities the change kept, the thing's by the helper's answer and the folder it now lies in by a look right after
 * (the guest does not compare them itself, so the host reads them on each side of its change). A held act's thing that
 * is not that version goes back where it was. His Undo's that its proof does not hold is left where it lies, said:
 * an Undo never moves anything back by a path that may name another's by now.
 */
async function provedOrBack(ctx: WorkCtx, e: GuestEntry, was: string, i: number, bound: VmBound | undefined, op: string): Promise<void> {
  const expect = bound?.version(i)
  const id = bound?.id?.(i)
  const thing = (expect === undefined || guestVersion(e) === expect) && (id === undefined || guestIdOf(e) === id)
  const into = !thing || bound?.intoId === undefined || (await guestIdAt(dirOf(e.path))) === bound.intoId
  if (thing && into) return
  if (id !== undefined || bound?.intoId !== undefined) throw new Error(thing ? NOT_ITS_FOLDER(baseOf(was), baseOf(dirOf(e.path))) : NOT_ITS_THING(baseOf(e.path), baseOf(dirOf(e.path))))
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
/** The helper takes his Undo's identities and checks them on the handles it writes through (TcOffice.cs `MoveProven`). */
export const PROVEN_VERB = 'files.proven'
/** The guest's own word for a thing (an identity as `guestIdOf` makes it, without its mark). */
const guestWord = (id: string | undefined): string | undefined => (id?.startsWith('vmf:') ? id.slice(4) : undefined)
/** A helper's refusal that the thing or folder is another (it checked it on its handle): his Undo's permanent refusal, in the bound's words. */
const NOT_THE_ONE = /^(.+) is not the one the change moved, so nothing was done\.$/
/**
 * His Undo's way back in the VM goes only to a helper that checks its identities on the handles it writes through
 * (`PROVEN_VERB`), with each identity it must find: the thing's and, for a move, the folder it goes back into's. One
 * without a helper's word for them is refused for now (`UNCHECKABLE`), and keeps his Undo.
 */
function provenArgs(ctx: WorkCtx, i: number, bound: VmBound | undefined, name: string): Record<string, string> {
  const id = bound?.id?.(i)
  if (id === undefined && bound?.intoId === undefined) return {}
  const expectId = guestWord(id)
  const intoId = guestWord(bound?.intoId)
  if (!vmVerbs(ctx.db).includes(PROVEN_VERB) || (id !== undefined && !expectId) || (bound?.intoId !== undefined && !intoId)) throw new Error(UNCHECKABLE(name))
  return { ...(expectId ? { expectId } : {}), ...(intoId ? { intoId } : {}) }
}
/** A guest change of his Undo's way back: the helper's refusal that a thing is another is said as the bound says it. */
async function provenChange(verb: 'files.rename' | 'files.move', args: Record<string, unknown> & { op: string }, bound: VmBound | undefined): Promise<{ entry: GuestEntry; fromId?: string }> {
  try {
    return await guestChange<{ entry: GuestEntry; fromId?: string }>(verb, args)
  } catch (err) {
    const other = bound ? NOT_THE_ONE.exec(message(err)) : null
    if (other) throw new Error(bound!.says(other[1]!))
    throw err
  }
}
const fromWord = (fromId: unknown): string | null => (typeof fromId === 'string' && fromId ? guestIdOf({ fileId: fromId } as never) : null)
/** The identity of what lies at a guest path now; null where the helper cannot say (an older one), nothing is there, or the read did not answer. */
export async function guestIdAt(path: string): Promise<string | null> {
  try {
    return (await guestIdHere(path))?.id ?? null
  } catch {
    return null
  }
}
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

export async function vmRename(ctx: WorkCtx, workspaceId: string, w: VmWhere, name: string, op: string, bound?: VmBound): Promise<FileDone> {
  const dir = dirOf(w.path)
  const to = inDir(dir, name)
  const key = libraryKey(w.library, to)
  const expect = bound?.version(0)
  let from: string | null = null
  const moved = await withFileLocks([w.key, key], async () => {
    const proven = provenArgs(ctx, 0, bound, baseOf(w.path))
    const answer = await provenChange('files.rename', { path: w.path, name, op: guestOp(op), ...(expect ? { expect } : {}), ...proven }, bound)
    const e = answer.entry
    // The folder it stays in, by the helper's word on the handle it held through the rename.
    from = fromWord(answer.fromId)
    await provedOrBack(ctx, e, w.path, 0, bound, guestOp(`${op}:back`))
    carry(ctx, w, e, key)
    return e
  })
  guestSaid(ctx, workspaceId, w.library, [dir])
  const entry = guestEntryOf(ctx, workspaceId, w.library, moved)
  const id = guestIdOf(moved)
  return { entries: [entry], refused: [], op, ...(id ? { ids: { [entry.key]: { id, ...(from ? { from } : {}) } } } : {}) }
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
  /** the identity of the folder each thing in `done` left, read just before its move (Sol R3-S3) */
  const froms: (string | null)[] = []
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
        // The folder it left, by the helper's word on the handle it held on it through the move: one put at that path
        // since is never recorded as the folder it left (Sol R3-S3, R5-S1).
        const from = fromWord(answer.fromId)
        await provedOrBack(ctx, e, w.path, i, bound, guestOp(`${op}:back`, i))
        carry(ctx, w, e, key)
        return { e, from }
      })
      done.push(went.e)
      froms.push(went.from)
      changed.add(dirOf(w.path))
    } catch (err) {
      // A lost answer is the whole change's: nothing is said done or refused that is not known.
      if (err instanceof OpLost) throw err
      refused.push({ name, text: message(err) })
    }
  }
  guestSaid(ctx, workspaceId, to.library, changed)
  const entries = done.map((e) => guestEntryOf(ctx, workspaceId, to.library, e))
  // Each thing by its identity and the folder it left's, for his Undo (`FileDone.ids`); an older helper says neither.
  const ids: NonNullable<FileDone['ids']> = {}
  for (const [i, e] of done.entries()) {
    const id = guestIdOf(e)
    const from = froms[i]
    // Each identity the writer could read is kept, the thing's even where its folder's could not be.
    if (id) ids[entries[i]!.key] = { id, ...(from ? { from } : {}) }
  }
  return { entries, refused, op, ...(Object.keys(ids).length ? { ids } : {}) }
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

/** What the helper's `files.recycle` answers: where the thing lies in the bin, or `gone` where Windows deleted it with no bin entry (a cloud's bin took it). */
type Recycled = { bin?: string; gone?: FileGoneTo }
type RecycleOutcome =
  | { state: 'done'; verb: string; value: Recycled }
  | { state: 'failed'; verb: string; message: string }
  | { state: 'running'; verb: string }
  | { state: 'unknown' }

async function recycleOutcome(op: string, opts?: { wake?: boolean; signal?: AbortSignal }): Promise<RecycleOutcome> {
  try {
    const got = (await vmCall('files.outcome', { op }, opts)) as RecycleOutcome
    if (got.state === 'unknown' || got.verb === 'files.recycle') return got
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
