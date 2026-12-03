import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, readdirSync, realpathSync, rmSync, statSync, type Stats } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { basename, dirname, join, relative, sep } from 'node:path'
import type { FileDone, FileGoneTo, FileRef } from '@shared/contract-work-files'
import { freeName, kindOfEntry, LIST_PAGE_MAX, noBinDrive, PLACE, refKey, refusal, type FileEntry } from '@shared/work/files'
import type { Caller, WorkCtx } from '../modules'
import { doorPlace, filesState } from './handle'
import { libraryEntry, libraryKey, teamsPlaces, type LibraryPlace } from './places/teams'
import { settleVmRecycle, vmRecycle, vmRestore, type VmTrashRef, type VmWhere } from './vmVerbs'
import { gioBin, macBin, type BinGone, type SystemBin } from './bin'
import { desktopHelper } from '../office/index'
import { copyClosing, copyDeleted, type ShownWrites } from './copies'
import { folderEntry, folderName } from './places/folder'
import { dropName } from './names'
import { locate, within, workspaceHere, type WorkspaceRow } from './policy'
import { isGuestPath } from '../office/vm/files'
import { DRIVE_ROOT, driveOf, type DriveItem } from '../google/drive'
import { driveChanged, driveEntry, drivePlaceId, itemShared, kindOfItem } from './places/drive'
import { FileRefused, fileLocked, moveNoReplace, OpLost, runOp, withFileLocks } from './write'

/**
 * Trash for the workspace's own folder (docs/agents/work-files.md "Trash"). A delete is journalled in
 * `work_files_trash`: the row is written first (`moving`), the bytes move to
 * `<dataDir>/work-files/trash/<workspaceId>/<id>/<name>`, outside the folder so no thread's walk finds them,
 * and the row becomes `held`. Put back and Empty Trash each claim a row with one UPDATE that names the one state
 * it may leave (`held`), so a restore and a purge racing for a row never both win. `settleTrash` finishes or
 * undoes what a dead process left half done, and rows held 30 days are purged.
 */

export const TRASH_DAYS = 30
const DAY = 24 * 60 * 60 * 1000

type TrashCtx = Pick<WorkCtx, 'db' | 'host' | 'dataDir' | 'push' | 'log' | 'canvas'>
type LocateCtx = TrashCtx & Pick<WorkCtx, 'reaches' | 'scopeOf' | 'settings'>

export interface TrashRow {
  id: string
  workspace_id: string
  /** JSON: the file as it was, `{at:'file', host, path}` */
  ref: string
  name: string
  place: string
  /** JSON: the folder it lay in */
  was_at: string
  state: 'moving' | 'held' | 'restoring' | 'purging'
  held_at: number | null
  deleted_at: number
  by: string
  /** set for a row whose file sits in a provider's own bin (no bytes here) */
  provider: string | null
}

export const NOT_IN_TRASH = 'That is not in Trash any more.'
const WRITING = refusal({ id: PLACE.folder, kind: 'folder', name: '', host: '', env: '', shared: false, can: ['trash'], state: { state: 'ok' } }, 'trash', { name: '', kind: 'other', state: { is: 'writing' } })!.text

/** Where Trash keeps bytes on this host: under the data folder, never in a place. */
export const trashRoot = (dataDir: string): string => join(dataDir, 'work-files', 'trash')
const binOf = (dataDir: string, workspaceId: string, id: string): string => join(trashRoot(dataDir), workspaceId, id)
const pathOf = (json: string): string => (JSON.parse(json) as { path: string }).path
/** A row whose file sits in a Google Drive's own bin: its ref is a Google file or a Drive folder. */
const DRIVE_BIN = 'drive'
const inDriveBin = (row: Pick<TrashRow, 'provider'>): boolean => row.provider === DRIVE_BIN
const textOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))
/**
 * Whether a thing is where it was: `absent` only on its disk's own word (ENOENT, ENOTDIR) with the place's top still
 * there; `away` when the top itself cannot be reached (a mapped drive whose network went); any other failure is
 * `unknown`. Only `absent` says a delete happened.
 */
export function presenceOf(path: string, top: string): 'here' | 'absent' | 'away' | 'unknown' {
  try {
    lstatSync(path)
    return 'here'
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') return 'unknown'
    try {
      statSync(top)
      return 'absent'
    } catch {
      return 'away'
    }
  }
}
const lstatOr = (path: string): Stats | null => {
  try {
    return lstatSync(path)
  } catch {
    return null
  }
}

/** The real path of a workspace's folder, or the refusal when it is gone. */
export function rootOf(workspace: WorkspaceRow): string {
  try {
    return realpathSync(workspace.path)
  } catch {
    throw new Error(`${workspace.name}'s folder is not there any more.`)
  }
}

const getRow = (ctx: Pick<WorkCtx, 'db'>, id: string): TrashRow | undefined => ctx.db.prepare(`SELECT * FROM work_files_trash WHERE id = ?`).get(id) as TrashRow | undefined
const dropRow = (ctx: Pick<WorkCtx, 'db'>, id: string): void => void ctx.db.prepare(`DELETE FROM work_files_trash WHERE id = ?`).run(id)
const holdRow = (ctx: Pick<WorkCtx, 'db'>, id: string, from: TrashRow['state']): void => void ctx.db.prepare(`UPDATE work_files_trash SET state = 'held', held_at = COALESCE(held_at, ?) WHERE id = ? AND state = ?`).run(Date.now(), id, from)
/** The claim: the row leaves `held` for `to` only if it is still held, and only for its own workspace. One caller wins. */
const claim = (ctx: Pick<WorkCtx, 'db'>, workspaceId: string, id: string, to: 'restoring' | 'purging'): boolean =>
  Number(ctx.db.prepare(`UPDATE work_files_trash SET state = ? WHERE id = ? AND workspace_id = ? AND state = 'held'`).run(to, id, workspaceId).changes) === 1

/** A folder's listing changed: what was kept of it goes, and the windows that could name it hear so. */
function changed(ctx: TrashCtx, workspaceId: string, dir: string | null): void {
  const state = filesState(ctx)
  try {
    if (dir !== null) {
      state.lister.forget(dir)
      ctx.push({ push: 'work.files', workspaceId, at: refKey({ at: 'file', host: ctx.host, path: dir }) }, { need: 'read', path: dir })
    }
    ctx.push({ push: 'work.files', workspaceId, at: refKey({ at: 'place', id: PLACE.trash }) }, { need: 'read' })
  } catch (err) {
    ctx.log(`files: a Trash push failed: ${textOf(err)}`)
  }
}

/** A row's bytes are gone or still in place, and the row with them: whatever a half-done delete left is put right. */
async function settleMoving(ctx: TrashCtx, row: TrashRow): Promise<'held' | 'undone'> {
  if (inDriveBin(row)) {
    // A Drive delete a dead process left half asked: this host cannot tell whether Drive's bin took it, so no row
    // stands for it (the file is in its folder or in Drive's bin, which he can open; never lost).
    dropRow(ctx, row.id)
    return 'undone'
  }
  const source = lstatOr(pathOf(row.ref))
  if (row.provider) {
    // Older VM rows have no helper id to check. The file is either in its folder or in the bin.
    const guest = isGuestPath(pathOf(row.ref)) && process.platform !== 'win32'
    if (source || guest) dropRow(ctx, row.id)
    else holdRow(ctx, row.id, 'moving')
    return source || guest ? 'undone' : 'held'
  }
  const bin = binOf(ctx.dataDir, row.workspace_id, row.id)
  const held = lstatOr(join(bin, row.name))
  // A folder copied to another disk whose source was half removed: both are kept, nothing is lost.
  const both = !!held && !!source && held.isDirectory() && source.isDirectory() && readdirSync(join(bin, row.name)).length > 0
  if (held && (!source || both)) {
    holdRow(ctx, row.id, 'moving')
    if (both) ctx.log(`files: ${row.name} is in Trash and part of it is still in its folder; both were kept`)
    return 'held'
  }
  // Nothing moved, or a copy was cut short: the file is still where it was.
  dropRow(ctx, row.id)
  await rm(bin, { recursive: true, force: true })
  return 'undone'
}

/**
 * Closes the Files tabs that show this file, or anything inside this folder: their items go with them. A tab is
 * found by any of the file's keys (`keys`: its own, and for a library file the plain key a copy's tab holds), and
 * `sep` is the separator of the file's own disk. Called only once the bin took the thing. A copy's tab closes through
 * the copies' own door (`copyDeleted`): its changes go only as far as his question showed them (`shown`, the copy's
 * writes it named); one written since, or `false` (a delete settled later), keeps them.
 */
export function closeTabsOn(ctx: TrashCtx, workspace: WorkspaceRow, keys: readonly string[], sepOf: string = sep, shown: ShownWrites | false = {}): void {
  const state = filesState(ctx)
  const on = (key: string | undefined): boolean => !!key && keys.some((k) => key === k || key.startsWith(`${k}${sepOf}`))
  const root = workspace.path
  for (const tab of state.tabs.list(workspace.id).tabs) {
    if (tab.kind !== 'file' || !on(tab.key)) continue
    // His delete's own answer drops what he was told is lost; one settled later keeps it, words typed since among it.
    if (tab.copyOf) {
      if (shown === false) copyClosing(ctx as WorkCtx, workspace.id, tab, false)
      else copyDeleted(ctx as WorkCtx, workspace.id, tab, shown)
    }
    state.tabs.tabClose(workspace.id, tab.id, { at: { at: 'place', id: PLACE.folder }, name: folderName(workspace, root, root) })
  }
  for (const key of keys) {
    state.tabs.sidesDrop(workspace.id, key, sepOf)
    state.tabs.seatsDrop(workspace.id, key, sepOf)
  }
}

/** One file or folder of the workspace's folder (a real path inside `root`) to Trash. Answers its row's id. */
async function trashOne(ctx: TrashCtx, workspace: WorkspaceRow, root: string, path: string, locked = false, shown: ShownWrites = {}): Promise<string> {
  const key = refKey({ at: 'file', host: ctx.host, path })
  // A move across places holds the file's lock already (`locked`): it is that move's own delete, not a second writer.
  if (!locked && fileLocked(key)) throw new FileRefused('busy', WRITING)
  const under = locked ? <T,>(_keys: readonly string[], fn: () => Promise<T>): Promise<T> => fn() : withFileLocks
  return under([key], async () => {
    const id = randomUUID()
    const name = basename(path)
    const file = { at: 'file', host: ctx.host, path }
    ctx.db
      .prepare(`INSERT INTO work_files_trash (id, workspace_id, ref, name, place, was_at, state, deleted_at, by) VALUES (?, ?, ?, ?, ?, ?, 'moving', ?, 'owner')`)
      .run(id, workspace.id, JSON.stringify(file), name, PLACE.folder, JSON.stringify({ ...file, path: dirname(path) }), Date.now())
    try {
      const bin = binOf(ctx.dataDir, workspace.id, id)
      await mkdir(dirname(bin), { recursive: true, mode: 0o700 })
      await mkdir(bin, { mode: 0o700 })
      await moveNoReplace({ roots: [root, trashRoot(ctx.dataDir)] }, path, bin, name)
    } catch (e) {
      // Whatever got as far as Trash is settled as the boot check would: nothing is lost either way.
      await settleMoving(ctx, getRow(ctx, id)!)
      if (getRow(ctx, id)?.state !== 'held') throw e
    }
    holdRow(ctx, id, 'moving')
    // In Trash: now its tabs close and Go to forgets it, and everything under a folder. Closed before, a move that
    // failed left him the file and none of what its tab held.
    closeTabsOn(ctx, workspace, [key], sep, shown)
    dropName(ctx.db, workspace.id, key)
    changed(ctx, workspace.id, dirname(path))
    return id
  })
}

/** `work.files.trash`: each ref, already through the door, to Trash. What could not go is said file by file. */
export function trashFiles(ctx: LocateCtx, by: Caller, workspaceId: string, refs: FileRef[], op: string, o: { forGood?: boolean; writes?: ShownWrites } = {}): Promise<FileDone> {
  return runOp(ctx.db, { id: op, workspaceId, verb: 'trash', refs }, async () => {
    const trashed: string[] = []
    const gone: NonNullable<FileDone['gone']> = []
    const refused: FileDone['refused'] = []
    // A delete no bin holds (a cloud took it, `BinGone`) is said where it went, with no Trash row to put back from.
    const took = (name: string, at: string | BinGone | null): void => void (typeof at === 'string' ? trashed.push(at) : at && gone.push({ name, to: at.gone }))
    for (const [i, ref] of refs.entries()) {
      const at = locate(ctx, by, workspaceId, ref, 'work.files.trash')
      if (at.in === 'library' && at.library.vm) {
        // A delete in the Windows VM goes to its Recycle Bin (vmVerbs.ts); the door has let it through only where the place's `can` holds `trash`.
        try {
          const { library } = doorPlace(ctx as WorkCtx, by, at)
          took(at.path.slice(at.path.lastIndexOf('\\') + 1), await vmRecycle(ctx as WorkCtx, workspaceId, { path: at.path, place: library!.place, library: library!, key: libraryKey(library!, at.path) }, op, i, o.writes))
        } catch (e) {
          if (e instanceof OpLost) throw e
          refused.push({ name: at.path.slice(at.path.lastIndexOf('\\') + 1), text: textOf(e) })
        }
        continue
      }
      if (at.in === 'library') {
        // A library on this host's disk: to this computer's own bin, from where OneDrive takes it to the library's.
        try {
          const { library } = doorPlace(ctx as WorkCtx, by, at)
          took(basename(at.path), await trashInLibrary(ctx, workspaceId, library!, at.path, op, i, binHere(), o))
        } catch (e) {
          refused.push({ name: basename(at.path), text: textOf(e), ...(e instanceof FileRefused && e.code === 'unknown' ? { unknown: true } : {}) })
        }
        continue
      }
      if (at.in !== 'folder') {
        refused.push({ name: at.id, text: 'Only a file of the workspace\'s folder goes to Trash here.' })
        continue
      }
      try {
        trashed.push(await trashOne(ctx, at.workspace, at.root, at.path, false, o.writes))
      } catch (e) {
        refused.push({ name: basename(at.path), text: textOf(e) })
      }
    }
    return { entries: [], refused, trashed, ...(gone.length ? { gone } : {}), op }
  })
}

const GONE_TO: Record<FileGoneTo, { one: string; many: string }> = {
  team: { one: "It is in the Teams site's recycle bin online.", many: "They are in the Teams site's recycle bin online." },
  onedrive: { one: "It is in OneDrive's recycle bin online.", many: "They are in OneDrive's recycle bin online." },
  pc: { one: "Windows deleted it, and it is not in this computer's Recycle Bin.", many: "Windows deleted them, and they are not in this computer's Recycle Bin." }
}

/**
 * Where the things a delete removed with no bin entry went, in a sentence or two: "It is in the Teams site's recycle
 * bin online." for all of one kind, else each group by its names ("Plan.docx: …"). Empty when every thing has a row.
 */
export function goneWords(gone: readonly { name: string; to: FileGoneTo }[], all = gone.length): string {
  const groups = new Map<FileGoneTo, string[]>()
  for (const g of gone) groups.set(g.to, [...(groups.get(g.to) ?? []), g.name])
  if (groups.size === 1 && gone.length === all) {
    const [to, list] = [...groups][0]!
    return list.length === 1 ? GONE_TO[to].one : GONE_TO[to].many
  }
  return [...groups].map(([to, list]) => `${list.join(', ')}: ${list.length === 1 ? GONE_TO[to].one : GONE_TO[to].many}`).join(' ')
}

/** For a move across places, once its copy is checked and with the file's lock held by that move: the source, a file of the workspace's folder, goes to Trash. Journalled under its own id within `op`, so a retry does it once. Answers its row id. */
export function trashAfterMove(ctx: TrashCtx, workspace: WorkspaceRow, path: string, op: string): Promise<string> {
  const id = `${op}/trash/${createHash('sha256').update(path).digest('hex').slice(0, 16)}`
  return runOp(ctx.db, { id, workspaceId: workspace.id, verb: 'trash', refs: [path] }, async () => {
    const root = rootOf(workspace)
    const real = realpathSync(path)
    if (!within(real, root) || real === root) throw new FileRefused('outside', "Only a file of the workspace's folder goes to Trash here.")
    return trashOne(ctx, workspace, root, real, true)
  })
}

/** A library row for the Windows VM, including older rows that have no saved helper operation id. */
function vmTrashRef(row: TrashRow): VmTrashRef | null {
  if (row.provider !== 'onedrive' || process.platform === 'win32') return null
  const ref = JSON.parse(row.ref) as VmTrashRef
  return isGuestPath(ref.path) ? ref : null
}

/** Stored VM paths pass the same mount check as the original delete. */
function locateVmTrash(ctx: LocateCtx, by: Caller, row: TrashRow, ref: VmTrashRef) {
  try {
    const at = locate(ctx, by, row.workspace_id, ref, 'work.files.trash')
    return at.in === 'library' && at.library.vm ? at : null
  } catch {
    return null
  }
}

/** A remote key hears of no row it could not name. Drive rows are reached by the workspace folder. */
function visible(ctx: LocateCtx, by: Caller, row: TrashRow, workspace: WorkspaceRow): boolean {
  if (by.kind !== 'remote' || by.peer) return true
  if (inDriveBin(row)) return ctx.reaches(by, workspace.path)
  const ref = vmTrashRef(row)
  return ref ? !!locateVmTrash(ctx, by, row, ref) : ctx.reaches(by, pathOf(row.ref))
}

/** Give lost replies one bounded, read-only look at the helper's journal before listing Trash. */
async function settlePendingVmTrash(ctx: LocateCtx, by: Caller, workspaceId: string): Promise<void> {
  const rows = ctx.db.prepare("SELECT * FROM work_files_trash WHERE workspace_id = ? AND state = 'moving' AND provider = 'onedrive'").all(workspaceId) as unknown as TrashRow[]
  const signal = AbortSignal.timeout(2_000)
  for (const row of rows) {
    if (signal.aborted) break
    const ref = vmTrashRef(row)
    if (!ref?.recycleOp) continue
    const at = locateVmTrash(ctx, by, row, ref)
    if (!at) continue
    const { place, library } = doorPlace(ctx as WorkCtx, by, at)
    const w: VmWhere = { path: at.path, place, library: library!, key: libraryKey(library!, at.path) }
    await settleVmRecycle(ctx as WorkCtx, workspaceId, w, row.id, ref, signal)
  }
}

/** The folders from the workspace's top down to `dir`, by name. */
const trailOf = (root: string, dir: string): string[] => relative(root, dir).split(sep).filter((part) => part && part !== '..')

/** The Trash lens: the workspace's held rows, newest first, as rows that name where each was. */
export async function trashEntries(ctx: LocateCtx, by: Caller, workspace: WorkspaceRow): Promise<FileEntry[]> {
  await settlePendingVmTrash(ctx, by, workspace.id)
  const rows = ctx.db.prepare(`SELECT * FROM work_files_trash WHERE workspace_id = ? AND state = 'held' ORDER BY deleted_at DESC, id LIMIT ?`).all(workspace.id, LIST_PAGE_MAX) as unknown as TrashRow[]
  const root = workspace.path ? rootOf(workspace) : ''
  // A row of a delete in a library (the Windows VM's, or one on this disk) names its place and the folders below that place's top.
  const vmPlaces = rows.some((row) => row.provider && !inDriveBin(row)) ? teamsPlaces(ctx, by).places : []
  const whereOf = (row: TrashRow): NonNullable<FileEntry['where']> => {
    if (inDriveBin(row)) {
      const at = JSON.parse(row.was_at) as { account: string; trail?: string[] }
      return { place: row.place, name: at.account, trail: at.trail ?? [] }
    }
    const was = pathOf(row.was_at)
    const vm = vmPlaces.find((p) => p.place.id === row.place)
    if (vm) return { place: row.place, name: vm.place.name, trail: was.slice(vm.top.length).split(/[\\/]/).filter(Boolean) }
    return { place: row.place, name: workspace.name, trail: trailOf(root, was) }
  }
  return rows
    .filter((row) => visible(ctx, by, row, workspace))
    .map((row) => {
      const held = row.provider ? null : lstatOr(join(binOf(ctx.dataDir, workspace.id, row.id), row.name))
      const drive = inDriveBin(row) ? (JSON.parse(row.ref) as { at: string; mime?: string }) : null
      const dir = !!held?.isDirectory() || drive?.at === 'drive'
      return {
        key: `trash:${row.id}`,
        ref: null,
        folder: null,
        name: row.name,
        kind: drive ? kindOfItem({ name: row.name, mimeType: drive.mime ?? '', folder: dir }) : dir ? 'folder' : kindOfEntry(row.name).kind,
        ...(held && !dir ? { size: held.size } : {}),
        changed: row.deleted_at,
        where: whereOf(row)
      }
    })
}

/** A held row's bytes back where they were, or at the folder's top when that folder is gone, under a free name. */
async function putBack(ctx: TrashCtx, workspace: WorkspaceRow, root: string, row: TrashRow): Promise<FileEntry> {
  if (inDriveBin(row)) return untrashInDrive(ctx, workspace, row)
  if (row.provider) return putBackFromBin(ctx, workspace, row)
  const from = join(binOf(ctx.dataDir, workspace.id, row.id), row.name)
  const was = pathOf(row.was_at)
  let dir = root
  try {
    const real = realpathSync(was)
    if (within(real, root) && statSync(real).isDirectory()) dir = real
  } catch {
    // its folder is gone: the top it is
  }
  const fence = { roots: [root, trashRoot(ctx.dataDir)] }
  let path = ''
  for (let tries = 0; !path; tries++) {
    const name = freeName(row.name, (n) => lstatOr(join(dir, n)) !== null, ' (restored)')
    try {
      path = await moveNoReplace(fence, from, dir, name)
    } catch (e) {
      // Another writer took the name between the look and the move: look again.
      if (!(e instanceof FileRefused && e.code === 'taken' && tries < 3)) throw e
    }
  }
  dropRow(ctx, row.id)
  await rm(binOf(ctx.dataDir, workspace.id, row.id), { recursive: true, force: true })
  changed(ctx, workspace.id, dir)
  const got = await filesState(ctx).lister.row(path)
  const entry = got ? folderEntry(ctx.host, dir, got) : { key: refKey({ at: 'file', host: ctx.host, path }), ref: { at: 'file' as const, host: ctx.host, path }, folder: null, name: basename(path), kind: kindOfEntry(basename(path)).kind }
  return { ...entry, where: { place: PLACE.folder, name: workspace.name, trail: trailOf(root, dir) } }
}

/** `work.files.restore`: Put back. A row of another workspace, one not held, or one the caller could not name, is that id's refusal. */
export function restoreRows(ctx: LocateCtx, by: Caller, workspace: WorkspaceRow, ids: string[], op: string): Promise<FileDone> {
  return runOp(ctx.db, { id: op, workspaceId: workspace.id, verb: 'restore', refs: ids }, async () => {
    // A library row needs no folder here: its file goes back from the computer's own bin.
    let root: string | null = null
    const entries: FileEntry[] = []
    const refused: FileDone['refused'] = []
    for (const id of ids) {
      const seen = getRow(ctx, id)
      const mine = seen && seen.workspace_id === workspace.id && visible(ctx, by, seen, workspace) ? seen : null
      if (!mine || !claim(ctx, workspace.id, id, 'restoring')) {
        refused.push({ name: mine?.name ?? id, text: NOT_IN_TRASH })
        continue
      }
      try {
        entries.push(await putBack(ctx, workspace, mine.provider ? '' : (root ??= rootOf(workspace)), mine))
      } catch (e) {
        ctx.db.prepare(`UPDATE work_files_trash SET state = 'held' WHERE id = ? AND state = 'restoring'`).run(id)
        refused.push({ name: mine.name, text: textOf(e) })
      }
    }
    return { entries, refused, op }
  })
}

/** A claimed row (`purging`) and its bytes go for good. */
async function purgeClaimed(ctx: TrashCtx, row: Pick<TrashRow, 'id' | 'workspace_id'>): Promise<void> {
  await rm(binOf(ctx.dataDir, row.workspace_id, row.id), { recursive: true, force: true })
  ctx.db.prepare(`DELETE FROM work_files_trash WHERE id = ? AND state = 'purging'`).run(row.id)
}

/** `work.files.purge`: Empty Trash for the workspace, or only `ids`. Only a row this call claimed is removed. */
export async function purgeRows(ctx: LocateCtx, by: Caller, workspace: WorkspaceRow, ids?: string[]): Promise<{ purged: number }> {
  const asked = ids ?? (ctx.db.prepare(`SELECT id FROM work_files_trash WHERE workspace_id = ? AND state = 'held'`).all(workspace.id) as { id: string }[]).map((r) => r.id)
  let purged = 0
  for (const id of asked) {
    const row = getRow(ctx, id)
    if (!row || row.workspace_id !== workspace.id || !visible(ctx, by, row, workspace) || !claim(ctx, workspace.id, id, 'purging')) continue
    await purgeClaimed(ctx, row)
    purged++
  }
  if (purged) changed(ctx, workspace.id, null)
  return { purged }
}

/** Rows held longer than 30 days go, bytes and all: at start and once a day. Answers how many. */
export async function purgeOld(ctx: TrashCtx, now = Date.now()): Promise<number> {
  const old = ctx.db.prepare(`SELECT id, workspace_id FROM work_files_trash WHERE state = 'held' AND held_at < ?`).all(now - TRASH_DAYS * DAY) as { id: string; workspace_id: string }[]
  let purged = 0
  for (const row of old) {
    if (!claim(ctx, row.workspace_id, row.id, 'purging')) continue
    await purgeClaimed(ctx, row)
    purged++
  }
  return purged
}

/**
 * The boot check: a row a dead process left half done is finished or undone. `moving`: held when its bytes are in
 * Trash, dropped when they are still in place. `restoring`: dropped when its bytes left Trash, else held again.
 * `purging`: purged.
 */
export async function settleTrash(ctx: TrashCtx): Promise<{ held: number; undone: number; restored: number; purged: number }> {
  const out = { held: 0, undone: 0, restored: 0, purged: 0 }
  const rows = ctx.db.prepare(`SELECT * FROM work_files_trash WHERE state IN ('moving', 'restoring', 'purging')`).all() as unknown as TrashRow[]
  for (const row of rows) {
    try {
      if (row.state === 'moving') {
        // The next Trash listing can read the helper's journal. Starting Files does not ask the VM.
        if (!vmTrashRef(row)?.recycleOp) out[await settleMoving(ctx, row)]++
      } else if (row.state === 'purging') {
        await purgeClaimed(ctx, row)
        out.purged++
      } else if (!row.provider && lstatOr(join(binOf(ctx.dataDir, row.workspace_id, row.id), row.name)) === null) {
        dropRow(ctx, row.id)
        await rm(binOf(ctx.dataDir, row.workspace_id, row.id), { recursive: true, force: true })
        out.restored++
      } else {
        // Held again; for a Drive row too: a second Put back of a file Drive already took out of its bin does no harm.
        holdRow(ctx, row.id, 'restoring')
        out.held++
      }
    } catch (err) {
      ctx.log(`files: Trash row ${row.id} could not be settled: ${textOf(err)}`)
    }
  }
  return out
}

/** A deleted workspace's Trash bytes go (its rows go with the workspace's other rows). */
export function removeTrashOf(ctx: Pick<WorkCtx, 'dataDir'>, workspaceId: string): void {
  rmSync(join(trashRoot(ctx.dataDir), workspaceId), { recursive: true, force: true })
}

// ── a library: the computer's own bin ─────────────────────────────────

export type { SystemBin } from './bin'

export const FROM_THE_BIN = 'Put it back from the recycle bin.'
export const PLACE_ITSELF = 'A place itself cannot be deleted.'

/**
 * This host's own bin: the Trash on a Mac (bin.ts); on a PC the Recycle Bin through tc-office's `files.recycle`, which
 * cancels a delete Windows would make for good (too big for the bin, a drive with none) and says where the thing
 * lies, and its `files.restore`; `gio trash` on Linux, which never deletes for good, with no way back by path.
 */
export function systemBin(): SystemBin {
  if (process.platform === 'darwin') return macBin()
  if (process.platform === 'win32') {
    const helper = (): NonNullable<ReturnType<typeof desktopHelper>> => {
      const got = desktopHelper()
      if (!got) throw new Error('tc-office is not running on this PC.')
      return got
    }
    return {
      put: async (path, op) => {
        const got = await helper().call<{ bin?: string; gone?: BinGone['gone'] }>('files.recycle', { path, op: `${op}:bin` })
        return got.gone ? { gone: got.gone } : got.bin || null
      },
      back: async (bin, to, op) => (await helper().call<{ entry: { path: string } }>('files.restore', { bin, to, op: `${op}:back` })).entry.path
    }
  }
  return gioBin()
}

/** His own window, as the host itself asks for its places. */
const OWN: Caller = { kind: 'local', caps: ['read', 'operate', 'approve'] }

/** The bin library deletes use; a test hands its own. */
let theBin: SystemBin | null = null
export const setSystemBin = (bin: SystemBin | null): void => void (theBin = bin)
const binHere = (): SystemBin => (theBin ??= systemBin())

/** A library file's keys: its own, and the plain one a copy's tab holds. */
const keysOf = (ctx: Pick<WorkCtx, 'host'>, library: LibraryPlace, path: string): string[] => [libraryKey(library, path), refKey({ at: 'file', host: ctx.host, path })]
const sameDir = (a: string, b: string): boolean => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase()

/**
 * A delete in a library on this host's disk (Teams, OneDrive): the row is written first (`moving`), the thing goes to
 * this computer's own bin, never for good, and the row is held with `provider: 'onedrive'`, no bytes here, and where
 * the bin says it lies (`bin` in its ref), from where Put back takes it. OneDrive then takes the delete to the
 * library's own recycle bin. A Files tab on it closes once the bin has taken it, never before: a bin that refuses
 * leaves the file, and the tab with the changes its copy has not sent. Answers the row's id; `{ gone }` where the
 * computer deleted it with no bin entry (a folder a cloud syncs, `BinGone`): no row is kept, as nothing here can put
 * it back, and the answer says where it went.
 */
export async function trashInLibrary(ctx: TrashCtx, workspaceId: string, library: LibraryPlace, path: string, op: string, i = 0, bin: SystemBin = binHere(), o: { forGood?: boolean; writes?: ShownWrites; /** a move across places holds the file's lock already: this is that move's own delete */ locked?: boolean } = {}): Promise<string | BinGone | null> {
  if (sameDir(path, library.top) || sameDir(path, library.library.path)) throw new FileRefused('busy', PLACE_ITSELF)
  const keys = keysOf(ctx, library, path)
  if (!o.locked && keys.some(fileLocked)) throw new FileRefused('busy', WRITING)
  const under = o.locked ? <T,>(_keys: readonly string[], fn: () => Promise<T>): Promise<T> => fn() : withFileLocks
  return under([keys[0]!], async () => {
    const drive = noBinDrive(path) ?? library.place.name
    const was = presenceOf(path, library.top)
    if (was === 'away') throw new FileRefused('busy', `${drive} is not reachable now.`)
    if (was !== 'here') throw new FileRefused('gone', 'That file or folder is not there any more.')
    const it = lstatSync(path)
    const id = randomUUID()
    const file = { at: 'file', host: ctx.host, path }
    ctx.db
      .prepare(`INSERT INTO work_files_trash (id, workspace_id, ref, name, place, was_at, state, deleted_at, by, provider) VALUES (?, ?, ?, ?, ?, ?, 'moving', ?, 'owner', 'onedrive')`)
      .run(id, workspaceId, JSON.stringify(file), basename(path), library.place.id, JSON.stringify({ ...file, path: dirname(path) }), Date.now())
    let where: string | BinGone | null
    try {
      // A drive with no bin, his yes to a delete for good given: no bin is asked, which would only refuse.
      if (library.place.bin === false && o.forGood) throw new FileRefused('busy', `${drive} has no bin.`)
      where = await bin.put(path, `${op}:${i}`)
    } catch (e) {
      // A bin that failed after the thing left (a crash on its answer's way back) moved it all the same: the row stands,
      // with no way back by path. Only the disk's own word that it is gone says so: a drive that went away, or a look
      // that failed, leaves no row and no closed tab, and says it is not known (`unknown`), never Deleted.
      const now = presenceOf(path, library.top)
      if (now === 'away' || now === 'unknown') {
        dropRow(ctx, id)
        throw new FileRefused('unknown', now === 'away' ? `${drive} stopped answering mid-delete. Look in its folder once it is back.` : `Its disk did not say whether it went: ${textOf(e)}`)
      }
      if (now === 'here') {
        dropRow(ctx, id)
        // A mapped or network drive has no bin: gone for good, only on his yes to exactly that (`forGood`, the window's
        // "Deleted from R: at once; it cannot be put back."), never on a delete asked of a bin.
        if (library.place.bin !== false) throw e
        if (!o.forGood) throw new FileRefused('busy', `${drive} has no bin: a delete there cannot be put back, so it is asked as one.`)
        // Only the thing he was asked about: one that took its name since is left.
        const at = lstatSync(path)
        if (at.ino !== it.ino || at.dev !== it.dev) throw new FileRefused('busy', `Something new is at ${basename(path)} now, so nothing was deleted.`)
        rmSync(path, { recursive: true, force: false })
        const workspace = workspaceHere(ctx.db, workspaceId)
        if (workspace) closeTabsOn(ctx, workspace, keys, sep, o.writes ?? {})
        dropName(ctx.db, workspaceId, keys[0]!)
        filesState(ctx).lister.forget(dirname(path))
        changed(ctx, workspaceId, null)
        return null
      }
      ctx.log(`files: ${basename(path)} left for the bin, whose answer failed: ${textOf(e)}`)
      where = null
    }
    // The thing has left: now its tabs close and Go to forgets it. Closed before, a bin that refused left him the
    // file and none of what its copy's tab still held.
    const workspace = workspaceHere(ctx.db, workspaceId)
    if (workspace) closeTabsOn(ctx, workspace, keys, sep, o.writes ?? {})
    dropName(ctx.db, workspaceId, keys[0]!)
    if (typeof where === 'string') ctx.db.prepare(`UPDATE work_files_trash SET ref = ? WHERE id = ?`).run(JSON.stringify({ ...file, bin: where }), id)
    if (where && typeof where === 'object') dropRow(ctx, id)
    else holdRow(ctx, id, 'moving')
    const dir = dirname(path)
    filesState(ctx).lister.forget(dir)
    try {
      ctx.push({ push: 'work.files', workspaceId, at: libraryKey(library, dir) }, { need: 'read', path: dir })
    } catch (err) {
      ctx.log(`files: a changed folder's push failed: ${textOf(err)}`)
    }
    changed(ctx, workspaceId, null)
    return where && typeof where === 'object' ? where : id
  })
}

/**
 * Put back of a library row: from the computer's own bin to where it was, by where the bin said it lies, never over
 * anything ("Name (restored)" beside one of its name). A row whose bin said nothing, or a bin that cannot be asked
 * so, says to put it back from the recycle bin.
 */
async function putBackFromBin(ctx: TrashCtx, workspace: WorkspaceRow, row: TrashRow): Promise<FileEntry> {
  const ref = JSON.parse(row.ref) as { path: string; bin?: string }
  if (!ref.bin) throw new Error(FROM_THE_BIN)
  const guest = isGuestPath(ref.path) && process.platform !== 'win32'
  const op = `restore:${row.id}`
  let back: FileEntry
  if (guest) back = await vmRestore(ctx as WorkCtx, workspace.id, { path: ref.path, bin: ref.bin, place: row.place }, op)
  else {
    const bin = binHere()
    if (!bin.back) throw new Error(FROM_THE_BIN)
    const path = await bin.back(ref.bin, ref.path, op)
    const got = await filesState(ctx).lister.row(path)
    const at = teamsPlaces(ctx as WorkCtx, OWN).places.find((p) => p.place.id === row.place)
    back =
      at && got
        ? libraryEntry(at, dirname(path), got)
        : { key: refKey({ at: 'file', host: ctx.host, path }), ref: { at: 'file', host: ctx.host, path }, folder: null, name: basename(path), kind: kindOfEntry(basename(path)).kind, shared: true }
    const dir = dirname(path)
    filesState(ctx).lister.forget(dir)
    if (at) ctx.push({ push: 'work.files', workspaceId: workspace.id, at: libraryKey(at, dir) }, { need: 'read', path: dir })
  }
  dropRow(ctx, row.id)
  changed(ctx, workspace.id, null)
  return back
}

// ── a Google Drive: Drive's own bin ───────────────────────────────────

/**
 * A Drive file or folder to Drive's own bin (`files.update {trashed: true}`), which keeps it 30 days. The row is
 * written first (`moving`), with no bytes here and `provider: 'drive'`; then Drive is asked; then the row is held.
 * Put back is `untrash`, to the folder it was in. Empty Trash drops the row only: Drive empties its own bin, and
 * nothing here deletes a Drive file for good. A tab on the file closes once Drive took it, never before: a Drive that
 * refused, or whose answer was lost, leaves the tab and the file. Answers the row's id.
 */
export async function trashInDrive(ctx: TrashCtx, workspace: WorkspaceRow, o: { account: string; item: DriveItem; trail: string[] }): Promise<string> {
  const { account, item } = o
  const ref = item.folder ? { at: 'drive' as const, account, folderId: item.id } : { at: 'google' as const, account, fileId: item.id, mime: item.mimeType }
  const key = refKey(ref)
  if (fileLocked(key)) throw new FileRefused('busy', WRITING)
  return withFileLocks([key], async () => {
    const id = randomUUID()
    const parent = item.parents[0] ?? DRIVE_ROOT
    ctx.db
      .prepare(`INSERT INTO work_files_trash (id, workspace_id, ref, name, place, was_at, state, deleted_at, by, provider) VALUES (?, ?, ?, ?, ?, ?, 'moving', ?, 'owner', ?)`)
      .run(id, workspace.id, JSON.stringify(ref), item.name, drivePlaceId(account), JSON.stringify({ at: 'drive', account, folderId: parent, trail: o.trail }), Date.now(), DRIVE_BIN)
    try {
      await driveOf(ctx as WorkCtx, account).trash(item.id)
    } catch (e) {
      dropRow(ctx, id)
      throw e
    }
    const state = filesState(ctx)
    for (const tab of state.tabs.list(workspace.id).tabs) {
      if (tab.kind === 'file' && tab.key === key) state.tabs.tabClose(workspace.id, tab.id, { at: { at: 'place', id: PLACE.folder }, name: folderName(workspace, workspace.path, workspace.path) })
    }
    dropName(ctx.db, workspace.id, key)
    holdRow(ctx, id, 'moving')
    driveChanged(ctx, workspace.id, account, item.parents.length ? item.parents : [DRIVE_ROOT])
    changed(ctx, workspace.id, null)
    return id
  })
}

/** A Drive row put back: Drive takes the file out of its bin, into the folder it was in. */
async function untrashInDrive(ctx: TrashCtx, workspace: WorkspaceRow, row: TrashRow): Promise<FileEntry> {
  const ref = JSON.parse(row.ref) as { at: 'drive'; account: string; folderId: string } | { at: 'google'; account: string; fileId: string }
  const id = ref.at === 'drive' ? ref.folderId : ref.fileId
  const back = await driveOf(ctx as WorkCtx, ref.account).untrash(id)
  dropRow(ctx, row.id)
  driveChanged(ctx, workspace.id, ref.account, back.parents.length ? back.parents : [DRIVE_ROOT])
  changed(ctx, workspace.id, null)
  const was = JSON.parse(row.was_at) as { trail?: string[] }
  return { ...driveEntry(ref.account, back, await itemShared(ctx as WorkCtx, ref.account, back)), where: { place: row.place, name: ref.account, trail: was.trail ?? [] } }
}
