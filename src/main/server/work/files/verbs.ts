import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { FileDone, FileMakeKind, FileOrigin, FileRef } from '@shared/contract-work-files'
import type { CanvasSource } from '@shared/work'
import { extOf, freeName, kindOfEntry, PLACE, questionFor, refKey, refusal, UNTITLED, type FileEntry, type FolderRef } from '@shared/work/files'
import type { Caller, WorkCtx } from '../modules'
import { doorPlace, filesState, placeRoot, withMarks } from './handle'
import { fileMakerFor } from './hooks'
import { isOwnForm, type FileForm, type OwnForm } from '@shared/work/fileForms'
import { blankOf, formAsked, MAKER_KIND, notOffered, offersIn, ownIn, templateExts, templateRefused } from './make'
import { fileMoved } from './moved'
import { folderEntry } from './places/folder'
import { rowOfStats, type DiskRow } from './places/disk'
import { trashAfterMove as trashSource, trashInLibrary } from './trash'
import { libraryEntry, libraryKey, teamsPlaces, type LibraryPlace } from './places/teams'
import { admitCaller, ASK_FIRST, locate, NO_WORKSPACE, workspaceHere, type DoorPlace, type WorkspaceRow } from './policy'
import { guestIdHere, isTop, vmMake, vmMove, vmRename, VM_NO_TEMPLATE, type VmBound, type VmWhere } from './vmVerbs'
import { vmStat } from '../office/vm/files'
import { accountOfPlace } from './places/drive'
import { DRIVE_APART } from './driveVerbs'
import { OfficeError } from '../office/carrier'
import type { RenameBinding } from './exclusiveRename'
import { checkName, FileRefused, GUEST_UNREAD, HELD_MOVED, IN_PLACE_ONLY, isHeldMoved, notAsNamed, UNCHECKABLE, WRITTEN_WHILE, isNameTaken, NAME_TAKEN, copyNoReplace, fileLocked, makeFile, makeFileReceipt, makeFolder, moveNoReplace, runOp, withFileLocks, type WriteFence } from './write'
import { versionWord } from './save'
import { moveRefusalOf } from './readOnly'

/**
 * New, rename, move and copy (docs/agents/work-files.md "New, rename, move and copy"), for the workspace's folder
 * and a library OneDrive syncs on this host. Each comes here after the door (`admitChange`, handle.ts) and runs
 * under its operation id (`runOp`), with the file's lock held (`withFileLocks`), through write.ts, which never
 * writes over anything. It answers the things as they are now and what could not be done, file by file, and
 * tells each changed folder's watchers.
 */

const NOT_A_FOLDER = 'That is a file, not a folder.'
const NOT_A_FILE = 'That is a folder, not a file.'
const NOT_BUILT_PLACE = 'That place is not read by this build yet.'
const WRITING = 'A thread is writing in this file. Try when it is done.'
const PLACE_ITSELF = 'A place itself cannot be renamed or moved.'

// ── seams ─────────────────────────────────────────────────────────────

/** Puts the source of a move across places in Trash, once its copy is checked (trash.ts). A test may stand in for it. */
export type TrashAfterMove = (ctx: WorkCtx, workspace: WorkspaceRow, sourcePath: string, op: string) => Promise<void>
const TO_TRASH: TrashAfterMove = (ctx, workspace, sourcePath, op) => trashSource(ctx, workspace, sourcePath, op).then(() => undefined)
let trashHook: TrashAfterMove = TO_TRASH
/** Tests only: how a moved file's source goes to Trash; null puts Trash itself back. */
export const setTrashHook = (fn: TrashAfterMove | null): void => void (trashHook = fn ?? TO_TRASH)
export const trashAfterMove: TrashAfterMove = (ctx, workspace, sourcePath, op) => trashHook(ctx, workspace, sourcePath, op)

/** Whether this host has Excel, which stands behind the grid for a library's `.xlsx`: on a Mac, by its app. */
let excelHere = (): boolean => process.platform === 'darwin' && existsSync('/Applications/Microsoft Excel.app')
/** Tests only. */
export const setExcelHere = (fn: (() => boolean) | null): void => void (excelHere = fn ?? (() => process.platform === 'darwin' && existsSync('/Applications/Microsoft Excel.app')))

/** What New offers in a place of this host now: the kinds that open ready to edit there. */
export const offeredIn = (place: Pick<DoorPlace, 'kind' | 'vm' | 'can'>): FileMakeKind[] => offersIn(place, (kind, form) => fileMakerFor(kind, form) !== null, excelHere())
/** Our own forms New also offers in a place of this host (make.ts `ownIn`): a library on its disk. */
export const ownOfferedIn = (place: Pick<DoorPlace, 'kind' | 'vm'>): OwnForm[] => ownIn(place)

// ── where things are ──────────────────────────────────────────────────

/** A located file or folder of this host: its place, its key, and the fence root a write in it may touch. */
export interface Where {
  path: string
  place: DoorPlace
  library?: LibraryPlace
  /** the place's top: never renamed or moved */
  top: string
  /** the real folder a write here stays inside: the workspace's folder, or the library */
  root: string
  key: string
  /** in a library OneDrive syncs in the Windows VM: a guest path, changed by the guest's helper (vmVerbs.ts) */
  vm?: boolean
}

const real = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

export function where(ctx: WorkCtx, by: Caller, workspaceId: string, ref: FileRef, method: string): Where {
  const at = locate(ctx, by, workspaceId, ref.at === 'place' ? placeRoot(ctx, by, workspaceId, ref.id) : ref, method)
  if (at.in === 'place') throw new Error(NOT_BUILT_PLACE)
  if (at.in === 'drive') throw new Error(DRIVE_APART)
  const { place, library } = doorPlace(ctx, by, at)
  if (at.in === 'folder') return { path: at.path, place, top: at.root, root: at.root, key: refKey({ at: 'file', host: ctx.host, path: at.path }) }
  if (at.library.vm) return { path: at.path, place, library, top: library!.top, root: at.library.path, key: libraryKey(library!, at.path), vm: true }
  return { path: at.path, place, library, top: real(library!.top), root: real(at.library.path), key: libraryKey(library!, at.path) }
}

/** The key a path would have in the same place as `w`. */
const keyIn = (ctx: WorkCtx, w: Where, path: string): string => (w.library ? libraryKey(w.library, path) : refKey({ at: 'file', host: ctx.host, path }))

/** Where New makes a thing: a folder or a place's top; a lens (Recent, Starred, Home…) means the workspace's folder. */
export function makeFolderRef(ctx: WorkCtx, by: Caller, at: FolderRef): FolderRef {
  if (at.at !== 'place' || at.id === PLACE.folder || accountOfPlace(at.id)) return at
  return teamsPlaces(ctx, by).places.some((l) => l.place.id === at.id) ? at : { at: 'place', id: PLACE.folder }
}

/** A thing as a listing shows it now, or null when it is gone. */
export async function entryOf(ctx: WorkCtx, by: Caller, workspaceId: string, path: string, method: string): Promise<FileEntry | null> {
  const w = where(ctx, by, workspaceId, { at: 'file', host: ctx.host, path }, method)
  const row = await filesState(ctx).lister.row(w.path)
  if (!row) return null
  const entry = w.library ? libraryEntry(w.library, dirname(w.path), row) : folderEntry(ctx.host, dirname(w.path), row)
  return withMarks(filesState(ctx), workspaceId, [entry])[0]!
}

/** Each changed folder: what was kept of it goes, and whoever could name it hears that it changed. */
export function said(ctx: WorkCtx, by: Caller, workspaceId: string, dirs: Iterable<string>, method: string): void {
  const state = filesState(ctx)
  for (const dir of new Set(dirs)) {
    state.lister.forget(dir)
    try {
      const w = where(ctx, by, workspaceId, { at: 'file', host: ctx.host, path: dir }, method)
      ctx.push({ push: 'work.files', workspaceId, at: w.key }, { need: 'read', path: dir })
    } catch (err) {
      ctx.log(`files: a changed folder's push failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
}

/** A name nothing in `dir` has, read case-blind (APFS, NTFS and OneDrive read names so). */
export function freeIn(dir: string, name: string): string {
  const names = new Set(readdirSync(dir).map((n) => n.normalize('NFC').toLowerCase()))
  return freeName(name, (n) => names.has(n.normalize('NFC').toLowerCase()))
}

/** A held act's press (`origin.from: 'act'`) makes the name its card showed, or nothing: another free name is no change he saw. */
const pressedAct = (p: { origin?: FileOrigin }): boolean => p.origin?.from === 'act'
export { isHeldMoved, isNameTaken, NAME_TAKEN }
/** `name` in `dir`, read case-blind as `freeIn` reads it, or the refusal that it is taken. */
export function exactIn(dir: string, name: string): string {
  if (freeIn(dir, name) !== name) throw new Error(NAME_TAKEN(name))
  return name
}

/**
 * A held act's thing is the one its card named, as this host finds it at the write (round 3): its key, and for a file
 * or folder that is changed, its version (`size:changed:`, as the listing says it). The press checked them before;
 * this, under the thing's own lock, is what holds through any gap between that check and the write.
 */
export function boundThing(p: { origin?: FileOrigin }, i: number, w: Where, o: { version: boolean }): void {
  // A held act's things, or his Undo's (`from: 'window'`): each as it was named, or nothing moves it.
  if (!p.origin?.things) return
  const t = p.origin.things[i]
  if (!t) return
  if (t.key !== w.key) throw new Error(notAsNamed(p.origin, basename(w.path)))
  // His Undo's way back names the very thing the change moved: another put at that path since is left as it is. A
  // thing in the VM is checked by the guest's word (`boundGuest`).
  if (t.id !== undefined && !w.vm && idOf(w.path) !== t.id) throw new Error(notAsNamed(p.origin, basename(w.path)))
  // A thing in the Windows VM is a guest path, no path of this disk: its key is checked here, and the guest's own
  // helper answers whether it is there when the verb reaches it (vmVerbs.ts).
  if (w.vm) return
  let now: string | null = null
  try {
    const st = statSync(w.path)
    now = `${st.isDirectory() ? 0 : st.size}:${Math.round(st.mtimeMs)}:`
  } catch {
    now = null
  }
  // A folder's rename holds its key alone (`unversioned`): its time moves with what is inside it.
  if (now === null || (o.version && !unversioned(t) && now !== t.version)) throw new Error(notAsNamed(p.origin, basename(w.path)))
}
/**
 * A held act's thing in the Windows VM, as the guest's own helper finds it just before the verb goes to it (round 4):
 * its key, and its version as the guest states it (`size:modified:`, as the listing says it). No path of this disk.
 */
export async function boundGuest(p: { origin?: FileOrigin }, i: number, w: Where): Promise<void> {
  if (!p.origin?.things) return
  const t = p.origin.things[i]
  if (!t) return
  if (t.key !== w.key) throw new Error(notAsNamed(p.origin, guestName(w.path)))
  let now: string | null
  try {
    const e = await vmStat(w.library!.library.id, w.path)
    now = `${e.kind === 'folder' ? 0 : e.size}:${e.modified}:`
  } catch (err) {
    // Only the helper's own "not there" proves it gone; a read that did not answer is refused for now (Sol R5-S2).
    if (!(err instanceof OfficeError && err.code === 'not-found')) throw new Error(GUEST_UNREAD(guestName(w.path)))
    now = null
  }
  if (now === null || (!unversioned(t) && now !== t.version)) throw new Error(notAsNamed(p.origin, guestName(w.path)))
  // His Undo's way back: the guest's identity of it must be the one the change moved. A change that kept one is never
  // moved by name where the guest cannot say it now (a helper from before it said one): refused, not guessed.
  if (t.id !== undefined) guestIdIs(await guestIdHere(w.path), t.id, p.origin, w.path)
}
/** `boundInto` in the VM: the folder his Undo goes back into, by the guest's identity of it; one it cannot say is refused. */
export async function boundGuestInto(p: { origin?: FileOrigin }, to: Where): Promise<void> {
  const intoId = p.origin && 'intoId' in p.origin ? p.origin.intoId : undefined
  if (intoId !== undefined) guestIdIs(await guestIdHere(to.path), intoId, p.origin, to.path)
}
/** What the guest said of a path (`guestIdHere`) is the identity a change kept, or the refusal: gone or another, or not one it can say. */
function guestIdIs(here: { id: string | null } | null, id: string, origin: FileOrigin | undefined, path: string): void {
  if (here && here.id === null) throw new Error(UNCHECKABLE(guestName(path)))
  if (here?.id !== id) throw new Error(notAsNamed(origin, guestName(path)))
}
const guestName = (path: string): string => path.slice(path.lastIndexOf('\\') + 1)
/** What a held act (or his Undo) bound each thing to, for the helper's change and the proof of its answer (vmVerbs.ts `VmBound`). */
const guestBound = (p: { origin?: FileOrigin }): VmBound | undefined => {
  const things = p.origin?.things
  const intoId = p.origin && 'intoId' in p.origin ? p.origin.intoId : undefined
  if (!things && intoId === undefined) return undefined
  return {
    version: (i) => (!things || unversioned(things[i]) ? undefined : things[i]?.version),
    says: (name) => notAsNamed(p.origin, name),
    id: (i) => things?.[i]?.id,
    ...(intoId !== undefined ? { intoId } : {})
  }
}
/** A held act's thing whose version is not held: a folder's rename (tools.ts `renamesFolder`). */
const unversioned = (t: NonNullable<FileOrigin['things']>[number] | undefined): boolean => !!t && 'unversioned' in t && t.unversioned === true
/** The folder a held act's move or copy was held to go to, by its key, as this host finds it at the write. */
export function boundInto(p: { origin?: FileOrigin }, to: Where): void {
  if (p.origin?.from === 'act' && p.origin.into !== undefined && p.origin.into !== to.key) throw new Error(HELD_MOVED(basename(to.path)))
  // His Undo's way back goes only into the folder the things left: one made again under its name since is another.
  const intoId = p.origin && 'intoId' in p.origin ? p.origin.intoId : undefined
  if (intoId !== undefined && !to.vm && idOf(to.path) !== intoId) throw new Error(notAsNamed(p.origin, basename(to.path)))
}

/**
 * His Undo's way back, looked at where the disk made it: whether what now lies at the new path is in the folder it
 * left (`intoId`) and is the thing the change moved. The writer's answer is the outcome, so this read never refuses
 * anything (Sol R9-S1): one it cannot read, or finds otherwise (sync moved the folder aside in the instant after the
 * rename), is a location note on the success (`unlisted`: the thing went, and could not be found where it went).
 * Undefined where nothing was bound to look for.
 */
function provedAt(p: { origin?: FileOrigin }, i: number, inPlace: boolean): ((moved: string) => boolean) | undefined {
  const intoId = p.origin && 'intoId' in p.origin ? p.origin.intoId : undefined
  const id = inPlace ? p.origin?.things?.[i]?.id : undefined
  if (intoId === undefined && id === undefined) return undefined
  return (moved) => (intoId === undefined || idOf(dirname(moved)) === intoId) && (id === undefined || idOf(moved) === id)
}

/** What the renaming process itself holds his Undo's way back to (write.ts `moveNoReplace` `bound`). */
type Bind = RenameBinding & { says: (which: 'thing' | 'into') => string; forward?: true }
/**
 * His Undo's way back, bound in the writer (Sol R6-S2): the thing's identity, and for a move the folder it goes back
 * into's, which the process that renames checks on the folders' handles just before the rename (exclusiveRename.ts
 * `renameBound`); one that is not is refused in the bound's words, nothing renamed. Undefined for anything else.
 */
function bindOf(p: { origin?: FileOrigin }, i: number, w: Where, into?: Where): Bind | undefined {
  if (!inPlaceOnly(p.origin)) return undefined
  const t = p.origin?.things?.[i]
  const thing = t?.id
  const intoId = into && p.origin && 'intoId' in p.origin ? p.origin.intoId : undefined
  if (thing === undefined && intoId === undefined) return undefined
  // A file's version from the change, compared by the renaming process on the thing it checked (Sol R7-S1): a save by
  // another since keeps its id and is still not the original. A folder's size and time move with what is inside it.
  const version = thing !== undefined && t && !unversioned(t) && !isFolderAt(w.path) ? t.version : undefined
  return { ...(thing ? { thing } : {}), ...(intoId ? { into: intoId } : {}), ...(version ? { version } : {}), says: (which) => notAsNamed(p.origin, which === 'into' && into ? basename(into.path) : basename(w.path)) }
}

/** A file's version as the listing says it (`size:changed:`) from a look of its own; none for a folder, whose size and time move with what is inside it. */
const versionAt = (st: { isDirectory(): boolean; size: number; mtimeMs: number }): string | undefined => (st.isDirectory() ? undefined : `${st.size}:${Math.round(st.mtimeMs)}:`)

/**
 * A change with no card holds the thing it sampled through the rename (Sol R8-S4): the renaming process checks the
 * sampled identity, and a file's sampled version, on the thing it renames, so a receipt's version is always the moved
 * file's own. One written in the moment between the sample and the rename is refused with nothing moved
 * (`WRITTEN_WHILE`), and the change waits for his press, as a save an instant earlier already left it (`boundThing`).
 * Undefined where the identity cannot be read: the unbound rename then goes, and the receipt carries no identity, so
 * his Undo never holds to it.
 */
const forwardBind = (p: { origin?: FileOrigin }, id: string | null, version: string | undefined, w: Where): Bind | undefined =>
  inPlaceOnly(p.origin) && id ? { thing: id, ...(version ? { version } : {}), forward: true, says: () => WRITTEN_WHILE(basename(w.path)) } : undefined

/** Whether a folder lies at `path`; true where nothing can be read there (the bound's own look then says it is gone). */
const isFolderAt = (path: string): boolean => {
  try {
    return lstatSync(path).isDirectory()
  } catch {
    return true
  }
}

/** A thing's identity on its disk, whatever its name: its device and file number (`FileDone.ids`), or null where it cannot be read. */
export function idOf(path: string): string | null {
  try {
    const st = lstatSync(path, { bigint: true })
    return `${st.dev}:${st.ino}`
  } catch {
    return null
  }
}

/** A located thing in the VM, as vmVerbs.ts takes it. */
const vmOf = (w: Where): VmWhere => ({ path: w.path, place: w.place, library: w.library!, key: w.key })
/** The grammar's own sentence for a verb a place does not carry out. */
const cannotIn = (place: DoorPlace, verb: 'copy'): string => refusal(place, verb)?.text ?? 'That cannot be done here.'

export const fenceOf = (...roots: string[]): WriteFence => ({ roots: [...new Set(roots)] })
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err))
const asFolder = (w: Where): void => {
  if (!statSync(w.path).isDirectory()) throw new Error(NOT_A_FOLDER)
}

// ── the verbs ─────────────────────────────────────────────────────────

interface Change {
  workspaceId: string
  op: string
  /** where the change began: a held act's press is held to the names it showed */
  origin?: FileOrigin
}
type MakeAsk = Change & { at: FolderRef; kind: FileMakeKind; form?: OwnForm; name?: string; from?: CanvasSource; asked?: boolean }
type RenameAsk = Change & { ref: FileRef; name: string }
type MoveAsk = Change & { refs: FileRef[]; to: FolderRef }
type Verb = 'make' | 'rename' | 'move' | 'copy'

/** What the journal keeps of a change, so the same change again is known by it. */
const journalled = (verb: Verb, p: Partial<MakeAsk & RenameAsk & MoveAsk>): unknown =>
  verb === 'make' ? { at: p.at, kind: p.kind, name: p.name ?? null, from: p.from ?? null, ...(p.form ? { form: p.form } : {}) } : verb === 'rename' ? { ref: p.ref, name: p.name } : { refs: p.refs, to: p.to }

/**
 * A change this operation id already finished answers what it did, before anything is looked up again: after a
 * rename the old name is gone, so a retry that located it first would fail. Only the same change in the same
 * workspace is answered so, never to a thread; anything else goes through the door as new.
 */
export function replayed(ctx: WorkCtx, by: Caller, verb: Verb, p: Change & Partial<MakeAsk & RenameAsk & MoveAsk>): Promise<FileDone> | null {
  if (by.kind === 'model') return null
  admitCaller(ctx, by, p.workspaceId)
  const refs = journalled(verb, p)
  // A row a lost answer left (`lost`) is no receipt: the same change reclaims and runs it (write.ts `runOp`).
  const done = ctx.db.prepare(`SELECT 1 FROM work_files_ops WHERE id = ? AND workspace_id = ? AND verb = ? AND refs = ? AND state NOT IN ('running', 'lost')`).get(p.op, p.workspaceId, verb, JSON.stringify(refs))
  return done ? runOp<FileDone>(ctx.db, { id: p.op, workspaceId: p.workspaceId, verb, refs }, () => Promise.reject(new Error('This change is still under way.'))) : null
}

/**
 * The real path of a file the templates pillar keeps in its scratch folder (`<userData>/work-templates/scratch`),
 * or null: only a regular file that truly lies inside it, whatever links its name passes through.
 */
function templateScratch(ctx: Pick<WorkCtx, 'dataDir' | 'host'>, from: CanvasSource): string | null {
  if (from.at !== 'file' || from.host !== ctx.host) return null
  try {
    const root = realpathSync(join(ctx.dataDir, 'work-templates', 'scratch'))
    const path = realpathSync(from.path)
    return path.startsWith(`${root}/`) || path.startsWith(`${root}\\`) ? path : null
  } catch {
    return null
  }
}

/** New: a document, sheet, deck, text file or folder in the folder, in the form its place keeps, named for its kind unless he named it. */
export async function makeVerb(ctx: WorkCtx, by: Caller, p: MakeAsk, method: string): Promise<FileDone> {
  const folder = where(ctx, by, p.workspaceId, makeFolderRef(ctx, by, p.at), method)
  // The folder a held New was held to be made in (its version changes with every file made there: not asked).
  boundThing(p, 0, folder, { version: false })
  if (folder.vm) {
    // In the Windows VM: what New offers there, made blank by the guest's helper (a folder there is the guest's to check).
    if (!offersIn(folder.place, (kind, form) => fileMakerFor(kind, form) !== null).includes(p.kind)) throw new Error(notOffered(folder.place, p.kind))
    if (p.from && p.kind !== 'folder') throw new Error(VM_NO_TEMPLATE)
    // Our own form is not kept in the VM: a file there opens as a copy made here, and a copy of ours saves nowhere.
    formAsked(folder.place, p.kind, p.form)
    const named = p.name?.trim()
    if (named) checkName(named)
    return runOp(ctx.db, { id: p.op, workspaceId: p.workspaceId, verb: 'make', refs: journalled('make', p), writer: 'guest' }, () => vmMake(ctx, p.workspaceId, vmOf(folder), { kind: p.kind, name: named, op: p.op, exact: pressedAct(p) }))
  }
  asFolder(folder)
  const form = formAsked(folder.place, p.kind, p.form)
  let template: string | null = null
  let ext = form ? `.${form}` : ''
  if (p.from && p.kind !== 'folder') {
    // A template the templates pillar filled for this make lies in its own scratch folder, which is no place of the
    // workspace: it is that pillar's to hand over (SEAMS.md "templates"), so it is read where it lies and no rule
    // between places is asked. Anything else is a file of a place, located for the caller as every source is.
    const scratch = templateScratch(ctx, p.from)
    const from = scratch ? { path: scratch, place: folder.place } : where(ctx, by, p.workspaceId, p.from, method)
    if (statSync(from.path).isDirectory()) throw new Error(NOT_A_FILE)
    // A template from another place is a copy of it: Teams files stay in Teams, and one into a shared place is asked first.
    if (from.place.id !== folder.place.id) {
      const no = refusal(from.place, 'copy', null, folder.place)
      if (no) throw new Error(no.text)
      if (questionFor(from.place, 'copy', null, folder.place) !== null && !p.asked) throw new Error(ASK_FIRST)
    }
    const fromExt = extOf(from.path)
    // A form asked for by name is made from a template of that form alone.
    if (!(p.form ? [p.form] : templateExts(folder.place, p.kind)).includes(fromExt as FileForm)) throw new Error(templateRefused(folder.place, p.kind, basename(from.path), p.form))
    template = from.path
    ext = `.${fromExt}`
  }
  // Our own document or sheet needs no Office maker behind it: the place takes it (`formAsked`) or has said why not.
  if (!isOwnForm(ext.slice(1)) && !offersIn(folder.place, (kind, form) => fileMakerFor(kind, form) !== null, excelHere()).includes(p.kind)) throw new Error(notOffered(folder.place, p.kind))
  const named = p.name?.trim()
  if (named) checkName(named)
  return runOp(ctx.db, { id: p.op, workspaceId: p.workspaceId, verb: 'make', refs: journalled('make', p) }, async () => {
    const wanted = named ? (ext && !named.toLowerCase().endsWith(ext) ? `${named}${ext}` : named) : `${UNTITLED[p.kind]}${ext}`
    const name = named && pressedAct(p) ? exactIn(folder.path, wanted) : freeIn(folder.path, wanted)
    const fence = fenceOf(folder.root)
    const made = await withFileLocks([keyIn(ctx, folder, join(folder.path, name))], async () => {
      if (p.kind === 'folder') return makeFolder(fence, folder.path, name)
      if (template) return makeFile(fence, folder.path, name, { from: template })
      const kind = MAKER_KIND[p.kind]
      const maker = kind && form ? fileMakerFor(kind, form) : null
      if (!maker || !form) return makeFile(fence, folder.path, name, blankOf(form!))
      // A maker writes in a private folder of its own; what it wrote is then put in the place, never over anything.
      const stage = join(ctx.dataDir, 'work-files', 'staging', randomUUID())
      mkdirSync(stage, { recursive: true })
      try {
        const staged = join(stage, `blank.${form}`)
        await maker.blank({ form, path: staged, title: name.slice(0, name.length - ext.length) })
        return await makeFile(fence, folder.path, name, { from: staged })
      } finally {
        rmSync(stage, { recursive: true, force: true })
      }
    })
    said(ctx, by, p.workspaceId, [folder.path], method)
    const entry = await entryOf(ctx, by, p.workspaceId, made, method)
    return { entries: entry ? [entry] : [], refused: [], op: p.op } satisfies FileDone
  })
}

/**
 * A new file of bytes made elsewhere (Save as Word to…: a document's Word export, saveAsWord.ts) in the folder,
 * under a free name, never over anything: a lens means the workspace's folder, as for New. The door has been passed
 * by the caller (`admitChange` as `make`); the Windows VM's file is written by its helper (`vmMake` with the bytes).
 */
/** A file made from bytes under a free name; `version` is the receipt of the bytes made, where the holder gave one. */
export async function makeBytes(ctx: WorkCtx, by: Caller, p: { workspaceId: string; at: FolderRef; name: string; data: Buffer; op: string }, method: string): Promise<FileDone & { version?: string }> {
  const folder = where(ctx, by, p.workspaceId, makeFolderRef(ctx, by, p.at), method)
  checkName(p.name)
  if (folder.vm) return vmMake(ctx, p.workspaceId, vmOf(folder), { kind: 'document', name: p.name, op: p.op, data: p.data })
  asFolder(folder)
  const name = freeIn(folder.path, p.name)
  const { path: made, version } = await withFileLocks([keyIn(ctx, folder, join(folder.path, name))], () => makeFileReceipt(fenceOf(folder.root), folder.path, name, p.data))
  said(ctx, by, p.workspaceId, [folder.path], method)
  // The file made is its own receipt: a look at it that misses just after (a sync folder's fresh file) never says it was not made.
  const entry = await entryOf(ctx, by, p.workspaceId, made, method).catch(() => null)
  return { entries: [entry ?? madeEntry(ctx.host, made)], refused: [], op: p.op, version: versionWord(version) }
}

/** A file just made, by what its making knows: its path and name. */
function madeEntry(host: string, path: string): FileEntry {
  const ref: CanvasSource = { at: 'file', host, path }
  const name = basename(path)
  return { key: refKey(ref), ref, folder: null, name, kind: kindOfEntry(name).kind }
}

/** The change went with no card (`origin.inPlace`, set by the held act's own run): it may only keep the thing itself. */
const inPlaceOnly = (origin: FileOrigin | undefined): boolean => origin?.from === 'act' && origin.inPlace === true

/** Moves one thing to `dir`/`name` in its own place and carries what hangs on it; a fault in the carrying moves it back (`undo`: his Undo's way back keeps the writer's outcome instead, the fault logged). */
async function moveInside(ctx: WorkCtx, w: Where, fence: WriteFence, dir: string, name: string, key: string, inPlace = false, undo = false, bound?: Bind): Promise<string> {
  const moved = await moveNoReplace(fence, w.path, dir, name, { inPlace, ...(bound ? { bound } : {}) })
  if (moved === w.path) return moved
  try {
    fileMoved(ctx, { path: w.path, key: w.key }, { path: moved, key })
  } catch (err) {
    // His Undo's way back: the writer's answer is the outcome; what hangs on it not following is logged, never
    // repaired by a path.
    if (undo) {
      ctx.log(`files: what hangs on ${basename(w.path)} could not follow it: ${message(err)}`)
      return moved
    }
    // Back by the same bound: what went as one rename goes back as one.
    await moveNoReplace(fence, moved, dirname(w.path), basename(w.path), { inPlace }).catch((back) => ctx.log(`files: ${basename(w.path)} could not be moved back after a fault: ${message(back)}`))
    throw err
  }
  return moved
}

/** Rename: the same folder, a new name, never over anything. A name that differs only by case is a rename. */
export async function renameVerb(ctx: WorkCtx, by: Caller, p: RenameAsk, method: string): Promise<FileDone> {
  const w = where(ctx, by, p.workspaceId, p.ref, method)
  if (w.vm ? isTop(vmOf(w)) : w.path === w.top || w.path === w.root) throw new Error(PLACE_ITSELF)
  checkName(p.name)
  if (fileLocked(w.key)) throw new Error(WRITING)
  if (w.vm) return runOp(ctx.db, { id: p.op, workspaceId: p.workspaceId, verb: 'rename', refs: journalled('rename', p), writer: 'guest' }, async () => (await boundGuest(p, 0, w), vmRename(ctx, p.workspaceId, vmOf(w), p.name, p.op, guestBound(p))))
  return runOp(ctx.db, { id: p.op, workspaceId: p.workspaceId, verb: 'rename', refs: journalled('rename', p) }, async () => {
    const dir = dirname(w.path)
    const to = join(dir, p.name)
    const key = keyIn(ctx, w, to)
    const proving = provedAt(p, 0, inPlaceOnly(p.origin))
    // What it is on its disk, read before it moves (a rename keeps it): his Undo finds this thing again, not its name.
    const { moved, id, from, row, version } = await withFileLocks([w.key, key], async () => {
      boundThing(p, 0, w, { version: true })
      const id = idOf(w.path)
      const from = idOf(dir)
      // As a look just before it says it (a rename keeps its size and time): its receipt, and its version for his Undo
      // from the write, never from a listing after it (Sol R7-S4).
      const st = lstatSync(w.path)
      const row = rowOfStats(p.name, st)
      const version = versionAt(st)
      return { moved: await moveInside(ctx, w, fenceOf(w.root), dir, p.name, key, inPlaceOnly(p.origin), !!proving, bindOf(p, 0, w) ?? forwardBind(p, id, version, w)), id, from, row, version }
    })
    said(ctx, by, p.workspaceId, [dir], method)
    // The writer's answer is the outcome; the looks after only place it (Sol R9-S1). One that cannot be read, finds
    // another, or cannot be listed (taken elsewhere by sync in the instant after): the thing went, keeps its receipt
    // from the write, and is said not found where it went (`unlisted`).
    const placed = proving ? proving(moved) : true
    const listed = placed ? await entryOf(ctx, by, p.workspaceId, moved, method).catch(() => null) : null
    const entry = listed ?? (w.library ? libraryEntry(w.library, dir, { ...row, name: basename(moved) }) : folderEntry(ctx.host, dir, { ...row, name: basename(moved) }))
    return { entries: [entry], refused: [], op: p.op, order: [0], ...(id ? { ids: { [entry.key]: { id, ...(from ? { from } : {}), ...(version ? { version } : {}) } } } : {}), ...(listed ? {} : { unlisted: [entry.name] }) } satisfies FileDone
  })
}

/**
 * Move: inside one place each thing is one rename into the folder; a taken name is that thing's refused row and
 * the rest still move. Across places (the workspace's folder into a library) it is a copy, checked, what hangs on
 * the file carried to the copy, then the source to Trash; a failed Trash takes the copy away again.
 */
export async function moveVerb(ctx: WorkCtx, by: Caller, p: MoveAsk, method: string): Promise<FileDone> {
  const to = where(ctx, by, p.workspaceId, p.to, method)
  const all = p.refs.map((ref) => where(ctx, by, p.workspaceId, ref, method))
  // A pillar's file that moves its own way (a form's results workbook, with its form) is never moved here.
  const blocked = new Map(all.flatMap((w) => ((no) => (no ? [[w, no] as const] : []))(moveRefusalOf(ctx, { host: ctx.host, path: w.path }))))
  if (to.vm || all.some((w) => w.vm)) {
    // Within one place of the VM: the door has refused a move across places, which no VM place takes.
    if (!to.vm || all.some((w) => !w.vm || w.place.id !== to.place.id)) throw new Error('Files in the Windows VM move only within their place.')
    if (blocked.size) throw new Error([...blocked.values()][0]!)
    boundInto(p, to)
    await boundGuestInto(p, to)
    return runOp(ctx.db, { id: p.op, workspaceId: p.workspaceId, verb: 'move', refs: journalled('move', p), writer: 'guest' }, async () => {
      // Every thing as held before any moves, and each again just before its own move, with the folder his Undo goes
      // back into: one replaced while the ones before it moved is refused, never moved in its place. The helper's
      // answer is then proved by the same identities (vmVerbs.ts `provedOrBack`).
      for (const [i, w] of all.entries()) await boundGuest(p, i, w)
      return vmMove(ctx, p.workspaceId, all.map(vmOf), vmOf(to), p.op, async (i) => (await boundGuestInto(p, to), await boundGuest(p, i, all[i]!)), guestBound(p))
    })
  }
  asFolder(to)
  boundInto(p, to)
  const workspace = workspaceHere(ctx.db, p.workspaceId)
  return runOp<MoveDone>(ctx.db, { id: p.op, workspaceId: p.workspaceId, verb: 'move', refs: journalled('move', p) }, async () => {
    const done: string[] = []
    /** each path in `done` by its index in this ordered call — the record's one name (Sol R12-S2) */
    const order: number[] = []
    const moved: NonNullable<MoveDone['moved']> = []
    const refused: FileDone['refused'] = []
    // Each thing moved inside its place by its identity on its disk, and the folder it left's, by its new path; and
    // as a look just before its rename said it (a rename keeps its size and time): its receipt where its new name can
    // no longer be listed.
    const idsAt = new Map<string, { id: string; from?: string; version?: string }>()
    const rowsAt = new Map<string, DiskRow>()
    /** moved, and the look after could not read it or found another there: a location note, never a refusal (Sol R9-S1) */
    const misplaced = new Set<string>()
    const changed = new Set<string>([to.path])
    for (const w of all) {
      const name = basename(w.path)
      try {
        if (w.path === w.top || w.path === w.root) throw new Error(PLACE_ITSELF)
        if (blocked.has(w)) throw new Error(blocked.get(w)!)
        if (fileLocked(w.key)) throw new Error(WRITING)
        const key = keyIn(ctx, to, join(to.path, name))
        const i = all.indexOf(w)
        let now: string
        if (w.place.id === to.place.id) {
          const proving = provedAt(p, i, inPlaceOnly(p.origin))
          now = await withFileLocks([w.key, key], async () => {
            // His Undo's folder and thing, each again at this thing's own write: the one before it took its time to
            // move, and a folder put at that path meanwhile is another (Sol R2-S3).
            boundInto(p, to)
            boundThing(p, i, w, { version: true })
            const id = idOf(w.path)
            const from = idOf(dirname(w.path))
            const st = lstatSync(w.path)
            const row = rowOfStats(name, st)
            const version = versionAt(st)
            const there = await moveInside(ctx, w, fenceOf(w.root, to.root), to.path, name, key, inPlaceOnly(p.origin), !!proving, bindOf(p, i, w, to) ?? forwardBind(p, id, version, w))
            if (id) idsAt.set(there, { id, ...(from ? { from } : {}), ...(version ? { version } : {}) })
            rowsAt.set(there, { ...row, name: basename(there) })
            // The writer's answer is the outcome; this look after only places it (Sol R9-S1): one it cannot read or
            // finds another is said not found where it went, never a refusal.
            if (proving && !proving(there)) misplaced.add(there)
            return there
          })
        } else {
          // Into another place it is a copy and a delete of the original: never for a change that went with no card,
          // whatever place its things were named through.
          if (inPlaceOnly(p.origin)) throw new FileRefused('copy', IN_PLACE_ONLY)
          // A library's source goes to its own computer's bin, so it needs no workspace kept here (another host's press).
          if (!workspace && !w.library) throw new Error(NO_WORKSPACE)
          now = await withFileLocks([w.key, key], () => (boundThing(p, i, w, { version: true }), moveAcross(ctx, p.workspaceId, workspace, w, to, name, key, p.op, i)))
        }
        done.push(now)
        order.push(i)
        moved.push({ from: w.path, to: now })
        changed.add(dirname(w.path))
      } catch (err) {
        refused.push({ name, text: message(err), i: all.indexOf(w) })
      }
    }
    said(ctx, by, p.workspaceId, changed, method)
    // A thing moved and then taken elsewhere by another (its folder moved aside by sync) can no longer be listed where it
    // went: it still went, and keeps its receipt from the write, said (`unlisted`).
    const unlisted: string[] = []
    const entries = await Promise.all(
      done.map(async (path) => {
        const listed = misplaced.has(path) ? null : await entryOf(ctx, by, p.workspaceId, path, method).catch((err: unknown) => (rowsAt.has(path) ? null : Promise.reject(err)))
        if (listed) return listed
        const row = rowsAt.get(path)
        if (!row) throw new Error(`${basename(path)} moved, and is not there now.`)
        unlisted.push(row.name)
        return to.library ? libraryEntry(to.library, dirname(path), row) : folderEntry(ctx.host, dirname(path), row)
      })
    )
    const ids = Object.fromEntries(entries.flatMap((e, i) => (idsAt.has(done[i]!) ? [[e.key, idsAt.get(done[i]!)!]] : [])))
    return { entries, refused, op: p.op, moved, order, ...(Object.keys(ids).length ? { ids } : {}), ...(unlisted.length ? { unlisted } : {}) }
  })
}

/**
 * A move as its journal keeps it: beside what the wire answers, where each thing that moved came from, so an Undo
 * sends each back to its own folder, two things of one name from two folders among them. The wire leaves it out.
 */
export type MoveDone = FileDone & { moved?: { from: string; to: string }[] }

/**
 * One thing moved to another place: copied and checked whole (size and sha256 of every file, read back on this
 * disk, `whole`), carried, then its source deleted: one of the workspace's folder to Trash, one of a library to its
 * computer's own bin, one of a drive with no bin for good (his press was told so). A copy that does not match is
 * removed and the source stays; a source that will not go takes the copy away again. Either way nothing changed.
 */
async function moveAcross(ctx: WorkCtx, workspaceId: string, workspace: WorkspaceRow | null, w: Where, to: Where, name: string, key: string, op: string, i: number): Promise<string> {
  const copy = await copyNoReplace(fenceOf(w.root, to.root), w.path, to.path, name, { whole: true })
  const drop = (): void => rmSync(copy, { recursive: true, force: true })
  try {
    fileMoved(ctx, { path: w.path, key: w.key }, { path: copy, key })
  } catch (err) {
    drop()
    throw err
  }
  try {
    if (w.library) {
      await trashInLibrary(ctx, workspaceId, w.library, w.path, `${op}:move`, i, undefined, { forGood: w.library.place.bin === false, locked: true })
    } else await trashAfterMove(ctx, workspace!, w.path, op)
  } catch (err) {
    // The source stays where it was: what was carried goes back to it, and the copy goes.
    try {
      fileMoved(ctx, { path: copy, key }, { path: w.path, key: w.key })
    } catch (back) {
      ctx.log(`files: what hangs on ${name} could not be carried back: ${message(back)}`)
    }
    drop()
    throw err
  }
  return copy
}

/** Copy: each thing into the folder; a name there already gets the next free one ("Name 2"), since a copy never means to replace. */
export async function copyVerb(ctx: WorkCtx, by: Caller, p: MoveAsk, method: string): Promise<FileDone> {
  const to = where(ctx, by, p.workspaceId, p.to, method)
  if (to.vm) throw new Error(cannotIn(to.place, 'copy'))
  asFolder(to)
  boundInto(p, to)
  const all = p.refs.map((ref) => where(ctx, by, p.workspaceId, ref, method))
  return runOp(ctx.db, { id: p.op, workspaceId: p.workspaceId, verb: 'copy', refs: journalled('copy', p) }, async () => {
    const done: string[] = []
    const refused: FileDone['refused'] = []
    for (const w of all) {
      const name = basename(w.path)
      try {
        if (w.path === w.root) throw new Error('A place itself cannot be copied.')
        const free = pressedAct(p) ? exactIn(to.path, name) : freeIn(to.path, name)
        const i = all.indexOf(w)
        done.push(await withFileLocks([w.key, keyIn(ctx, to, join(to.path, free))], () => (boundThing(p, i, w, { version: true }), copyNoReplace(fenceOf(w.root, to.root), w.path, to.path, free))))
      } catch (err) {
        refused.push({ name, text: message(err) })
      }
    }
    if (done.length) said(ctx, by, p.workspaceId, [to.path], method)
    const entries = (await Promise.all(done.map((path) => entryOf(ctx, by, p.workspaceId, path, method)))).filter((e): e is FileEntry => e !== null)
    return { entries, refused, op: p.op } satisfies FileDone
  })
}
