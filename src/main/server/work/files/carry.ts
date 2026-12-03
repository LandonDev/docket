import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, linkSync, lstatSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { FileDone, FileOrigin, FileRef } from '@shared/contract-work-files'
import { CARRY_FILES_MAX, CARRY_MAX, type CarryTree, type FileEntry, type FolderRef } from '@shared/work/files'
import type { Caller, WorkCtx } from '../modules'
import { vmCall } from '../office/vm/link'
import { guestChange, guestEntryOf, guestSaid, vmRecycle } from './vmVerbs'
import { vmList, type GuestEntry } from '../office/vm/files'
import { readPiece } from './save'
import { checkName, copyNoReplace, HELD_MOVED, NAME_TAKEN } from './write'
import { boundGuest, boundInto, boundThing, entryOf, exactIn, fenceOf, said, trashAfterMove, where, type Where } from './verbs'
import { trashInLibrary } from './trash'
import { changeDigest, workspaceHere } from './policy'
import { moveRefusalOf } from './readOnly'

/**
 * A held copy between two of his computers (docs/agents/work-files.md "Between two computers"): a thread's `file.act`
 * whose file lies on one host and whose folder lies on another. The press runs on the workspace's host, which reads
 * the file from its host a piece at a time (`carryRead`) and hands each piece on to the folder's host (`carryPut`),
 * keeping none of it: the pieces go from one link to the other, and the box writes no byte of the file to its disk.
 * The folder's host stages the pieces in a private folder of its data (never in the library, which would sync a half
 * file), checks the whole against the sha256 the workspace's host made as the pieces passed, and only then lands it
 * under the exact name the card showed, read back once more from where it landed. Either end refuses a call that does
 * not carry the act's own digest, so no other change rides these verbs.
 */

/** One piece: what each call carries over a link. */
export const CARRY_PIECE = 4 * 1024 * 1024
/** How long one press may carry: a 1 GB file at his VPN's measured rate (about 0.45 MB/s) takes about 40 minutes. */
export const CARRY_MS = 90 * 60_000
/** Staged pieces older than this are a copy that died: removed at the next stage and at boot. */
const STALE_MS = 6 * 60 * 60_000

const ONLY_ACTS = 'Only his press on a held copy carries a file between computers.'
const ONLY_LIBRARIES = 'Only a file of a library, or of the workspace’s own folder on its own host, is copied between computers.'
export const CHANGED_WHILE_READ = (name: string): string => `${name} changed while it was copied, so nothing was copied. Ask the thread again if it is still wanted.`

export interface CarryAsk {
  workspaceId: string
  verb: 'copy' | 'move'
  refs: FileRef[]
  to: FolderRef
  origin: FileOrigin
  /** which of `refs` */
  index: number
}

/** The act's own digest, the caller another host of his (or this host's own press), and a thing it names. */
function admitCarry(by: Caller, p: CarryAsk): void {
  const peer = by.kind === 'remote' && by.peer
  if (!peer && by.kind !== 'local') throw new Error(ONLY_ACTS)
  if (p.origin?.from !== 'act' || p.origin.digest !== changeDigest({ workspaceId: p.workspaceId, verb: p.verb, refs: p.refs, to: p.to })) throw new Error(ONLY_ACTS)
  if (!Number.isInteger(p.index) || p.index < 0 || p.index >= p.refs.length) throw new Error(ONLY_ACTS)
}

// ── the file's host ───────────────────────────────────────────────────

export interface CarryPiece {
  name: string
  data: string
  size: number
  version: string
  end: boolean
}

/**
 * `work.files.carryRead`: one piece of the act's file, with the version it was read at. Its first piece holds the
 * file to the card's key and version (`boundThing`, `boundGuest`) and to the size a copy between computers may be.
 * A folder is refused: its files are copied one by one in a later build.
 */
export async function carryRead(ctx: WorkCtx, by: Caller, p: CarryAsk & Inside & { offset: number; length: number }, signal?: AbortSignal): Promise<CarryPiece> {
  admitCarry(by, p)
  const top = where(ctx, by, p.workspaceId, p.refs[p.index]!, 'work.files.carryRead')
  if (!top.library && !(by.kind === 'local' && top.place.kind === 'folder')) throw new Error(ONLY_LIBRARIES)
  if (p.verb === 'move') refuseMove(ctx, p.rel !== undefined ? inside(top, p.rel) : top.path)
  const length = Math.max(0, Math.min(p.length, CARRY_PIECE))
  // A file inside the act's folder: the folder by its key, the file by the version its card bound it at.
  if (p.rel !== undefined) {
    if (p.offset === 0) await boundInside(p, top)
    const path = inside(top, p.rel)
    if (top.vm) {
      const got = (await vmCall('files.read', { path, offset: p.offset, length, version: true }, { signal })) as { data: string; size: number; eof: boolean; version: string }
      return { name: baseOf(path), data: got.data, size: got.size, version: got.version, end: got.eof }
    }
    return { name: baseOf(path), ...(await readPiece(path, p.offset, length)) }
  }
  const w = top
  if (w.vm) {
    if (p.offset === 0) await boundGuest(p, p.index, w)
    const got = (await vmCall('files.read', { path: w.path, offset: p.offset, length, version: true }, { signal })) as { data: string; size: number; eof: boolean; version: string }
    if (got.size > CARRY_MAX) throw new Error(tooBig(baseOf(w.path), got.size))
    return { name: baseOf(w.path), data: got.data, size: got.size, version: got.version, end: got.eof }
  }
  if (p.offset === 0) {
    boundThing(p, p.index, w, { version: true })
    const s = await stat(w.path)
    if (s.isDirectory()) throw new Error(`${basename(w.path)} is a folder, not a file.`)
    if (s.size > CARRY_MAX) throw new Error(tooBig(basename(w.path), s.size))
  }
  const got = await readPiece(w.path, p.offset, length)
  return { name: basename(w.path), ...got }
}

/** A file that moves its own way (a form's results workbook): a move between computers neither copies nor takes it. */
function refuseMove(ctx: WorkCtx, path: string): void {
  const no = moveRefusalOf(ctx, { host: ctx.host, path })
  if (no) throw new Error(no)
}

const baseOf = (path: string): string => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
const gb = (n: number): string => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.round(n / 1024 / 1024)} MB`)
/** A file over the most one copy between computers carries: said before anything goes. */
export const tooBig = (name: string, size: number): string => `${name} is ${gb(size)}; between two computers a file of ${gb(CARRY_MAX)} at most is copied. Copy it on its own computer into a folder OneDrive syncs there.`

/**
 * `work.files.carryTake`: a held move's last step on the file's host, asked only once its copy landed and was checked
 * on the folder's host: the file, still as held (`boundThing`, `boundGuest`), goes to this computer's own bin, or for
 * good from a drive with no bin (the card said so), or from the workspace's own folder to Trash. Answers how it went.
 */
export async function carryTake(ctx: WorkCtx, by: Caller, p: CarryAsk & Inside & { op: string }, signal?: AbortSignal): Promise<{ taken: true; gone?: string }> {
  admitCarry(by, p)
  if (p.verb !== 'move') throw new Error(ONLY_ACTS)
  const top = where(ctx, by, p.workspaceId, p.refs[p.index]!, 'work.files.carryTake')
  refuseMove(ctx, p.rel !== undefined ? inside(top, p.rel) : top.path)
  const op = `${p.op}:take`
  if (p.rel !== undefined) {
    // A file inside the act's folder, still as its card bound it: to this computer's own bin, or for good from a drive with none.
    if (!top.library) throw new Error(ONLY_LIBRARIES)
    await boundInside(p, top)
    const path = inside(top, p.rel)
    if (top.vm) {
      const got = await vmRecycle(ctx, p.workspaceId, { path, place: top.library.place, library: top.library, key: `${top.key}/${p.rel}` }, op, p.index)
      return { taken: true, ...(typeof got === 'object' ? { gone: got.gone } : {}) }
    }
    const got = await trashInLibrary(ctx, p.workspaceId, top.library, path, op, p.index, undefined, { forGood: top.library.place.bin === false })
    return { taken: true, ...(got && typeof got === 'object' ? { gone: got.gone } : {}) }
  }
  const w = top
  if (w.vm) {
    await boundGuest(p, p.index, w)
    const got = await vmRecycle(ctx, p.workspaceId, { path: w.path, place: w.library!.place, library: w.library!, key: w.key }, op, p.index)
    return { taken: true, ...(typeof got === 'object' ? { gone: got.gone } : {}) }
  }
  boundThing(p, p.index, w, { version: true })
  if (w.library) {
    const got = await trashInLibrary(ctx, p.workspaceId, w.library, w.path, op, p.index, undefined, { forGood: w.library.place.bin === false })
    return { taken: true, ...(got && typeof got === 'object' ? { gone: got.gone } : {}) }
  }
  if (by.kind !== 'local' || w.place.kind !== 'folder') throw new Error(ONLY_LIBRARIES)
  const workspace = workspaceHere(ctx.db, p.workspaceId)
  if (!workspace) throw new Error(ONLY_LIBRARIES)
  void signal
  await trashAfterMove(ctx, workspace, w.path, op)
  return { taken: true }
}

/** A file inside the act's folder: its path there (`/` between parts) and the version its card bound it at. */
export interface Inside {
  rel?: string
  expect?: string
}

/** A path inside a folder from its parts: each a name a folder could hold, never `.` or `..`. */
function inside(top: Pick<Where, 'path' | 'vm'>, rel: string): string {
  const parts = rel.split('/')
  for (const part of parts) {
    if (!part || part === '.' || part === '..') throw new Error('That is no path inside the folder.')
    checkName(part)
  }
  const slash = top.vm || /^[A-Za-z]:\\/.test(top.path) ? '\\' : sep
  return `${top.path.replace(/[\\/]+$/, '')}${slash}${parts.join(slash)}`
}

/** A file inside the act's folder: the folder is still the one held (its key), the file the version the card bound. */
async function boundInside(p: CarryAsk & Inside, top: Where): Promise<void> {
  if (top.vm) await boundGuest(p, p.index, top)
  else boundThing(p, p.index, top, { version: false })
  const path = inside(top, p.rel!)
  let now: string | null = null
  try {
    if (top.vm) {
      const e = (await vmCall('files.stat', { path })) as GuestEntry
      now = e.dir ? null : `${e.size}:${e.modified}:`
    } else {
      const st = lstatSync(path)
      now = st.isFile() ? `${st.size}:${Math.round(st.mtimeMs)}:` : null
    }
  } catch {
    now = null
  }
  if (now === null || now !== p.expect) throw new Error(HELD_MOVED(p.rel!))
}

/**
 * `work.files.carryTree`: a folder walked on its own host for a copy or move between two computers: each file by its
 * path in it, its size and its version as the press binds it (`size:changed:`), and each folder in it, empty ones too.
 * Links are left out. More than `CARRY_FILES_MAX` things stops the walk (`more`), which the card refuses.
 */
export async function carryTree(ctx: WorkCtx, by: Caller, p: { workspaceId: string; ref: FileRef }, signal?: AbortSignal): Promise<CarryTree> {
  const top = where(ctx, by, p.workspaceId, p.ref, 'work.files.carryTree')
  if (!top.library && top.place.kind !== 'folder') throw new Error(ONLY_LIBRARIES)
  const tree: CarryTree = { files: [], dirs: [] }
  const queue = ['']
  const full = (): boolean => tree.files.length + tree.dirs.length > CARRY_FILES_MAX
  while (queue.length && !full()) {
    signal?.throwIfAborted()
    const rel = queue.shift()!
    const dir = rel ? inside(top, rel) : top.path
    const rows: { name: string; dir: boolean; size: number; version: string }[] = []
    if (top.vm) {
      for (const e of (await vmCall('files.list', { dir }, { signal })) as GuestEntry[]) if (!e.link) rows.push({ name: e.name, dir: e.dir, size: e.size, version: `${e.size}:${e.modified}:` })
    } else {
      for (const name of readdirSync(dir)) {
        const st = lstatSync(join(dir, name))
        if (st.isSymbolicLink() || (!st.isFile() && !st.isDirectory())) continue
        rows.push({ name, dir: st.isDirectory(), size: st.size, version: `${st.size}:${Math.round(st.mtimeMs)}:` })
      }
    }
    for (const r of rows) {
      const at = rel ? `${rel}/${r.name}` : r.name
      if (r.dir) {
        tree.dirs.push(at)
        queue.push(at)
      } else tree.files.push({ rel: at, size: r.size, version: r.version })
    }
  }
  if (full() || queue.length) tree.more = true
  return tree
}

/**
 * `work.files.carryDirs`: the folder that goes, made on the folder's host under exactly its name (taken: refused, unless
 * `resume`, the press after a cut whose top is there already), then each folder in it, empty ones too.
 */
export async function carryDirs(ctx: WorkCtx, by: Caller, p: CarryAsk & { op: string; folder: string; dirs: string[]; resume?: boolean }, signal?: AbortSignal): Promise<{ made: number }> {
  admitCarry(by, p)
  checkName(p.folder)
  const to = where(ctx, by, p.workspaceId, p.to, 'work.files.carryDirs')
  if (!to.library) throw new Error(ONLY_LIBRARIES)
  boundInto(p, to)
  const top = { path: inside(to, p.folder), vm: to.vm }
  let made = 0
  const sorted = [...p.dirs].sort((a, b) => a.split('/').length - b.split('/').length)
  if (to.vm) {
    const names = async (dir: string): Promise<Map<string, boolean>> => new Map(((await vmCall('files.list', { dir }, { signal })) as GuestEntry[]).map((e) => [e.name.normalize('NFC').toLowerCase(), e.dir]))
    const make = async (dir: string, name: string, i: number, exclusive: boolean): Promise<void> => {
      const there = (await names(dir)).get(name.normalize('NFC').toLowerCase())
      if (there !== undefined) {
        if (exclusive || !there) throw new Error(NAME_TAKEN(name))
        return
      }
      await guestChange('files.mkdir', { dir, name, op: `${guestCarry(p.op, p.index)}:d${i}` }, signal)
      made++
    }
    await make(to.path, p.folder, 0, !p.resume)
    for (const [i, rel] of sorted.entries()) {
      const up = rel.split('/').slice(0, -1).join('/')
      await make(up ? inside(top, up) : top.path, rel.split('/').at(-1)!, i + 1, false)
    }
  } else {
    const make = (path: string, exclusive: boolean): void => {
      try {
        mkdirSync(path)
        made++
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || exclusive || !statSync(path).isDirectory()) throw err instanceof Error && (err as NodeJS.ErrnoException).code === 'EEXIST' ? new Error(NAME_TAKEN(basename(path))) : err
      }
    }
    if (!p.resume) exactIn(to.path, p.folder)
    make(top.path, !p.resume)
    for (const rel of sorted) make(inside(top, rel), false)
    said(ctx, by, p.workspaceId, [to.path], 'work.files.carryDirs')
  }
  return { made }
}

/**
 * `work.files.carryPrune`: a moved folder's own folders on its host, once every file of it went: each removed when
 * empty, deepest first, the folder last. One that is not empty (a file added since) stays. Answers how many went.
 */
export async function carryPrune(ctx: WorkCtx, by: Caller, p: CarryAsk & { op: string; dirs: string[] }, signal?: AbortSignal): Promise<{ removed: number }> {
  admitCarry(by, p)
  if (p.verb !== 'move') throw new Error(ONLY_ACTS)
  const top = where(ctx, by, p.workspaceId, p.refs[p.index]!, 'work.files.carryPrune')
  if (!top.library) throw new Error(ONLY_LIBRARIES)
  if (top.vm) await boundGuest(p, p.index, top)
  else boundThing(p, p.index, top, { version: false })
  const deepest = [...p.dirs].sort((a, b) => b.split('/').length - a.split('/').length).map((rel) => inside(top, rel))
  let removed = 0
  for (const [i, path] of [...deepest, top.path].entries()) {
    if (top.vm) {
      if (((await vmCall('files.list', { dir: path }, { signal })) as GuestEntry[]).length) continue
      await vmRecycle(ctx, p.workspaceId, { path, place: top.library.place, library: top.library, key: `${top.key}#d${i}` }, `${p.op}:prune`, i)
      removed++
      continue
    }
    try {
      rmdirSync(path)
      removed++
    } catch {
      // not empty: a file came since, and stays with its folder
    }
  }
  if (!top.vm) said(ctx, by, p.workspaceId, [top.path.slice(0, Math.max(top.path.lastIndexOf('/'), top.path.lastIndexOf('\\')))], 'work.files.carryPrune')
  return { removed }
}

/**
 * What a held act's press carried of a folder, by its path in it: `top` (the folder made), `landing` (its last piece
 * sent, the answer lost), `landed` (checked there), `taken` (a move's original went too).
 */
export type Carried = 'top' | 'landing' | 'landed' | 'taken'
export function carriedOf(db: DatabaseSync, act: string): Map<string, Carried> {
  return new Map((db.prepare(`SELECT rel, state FROM work_files_carried WHERE act = ?`).all(act) as { rel: string; state: Carried }[]).map((r) => [r.rel, r.state]))
}
export const markCarried = (db: DatabaseSync, act: string, rel: string, state: Carried): void =>
  void db.prepare(`INSERT INTO work_files_carried (act, rel, state, at) VALUES (?, ?, ?, ?) ON CONFLICT (act, rel) DO UPDATE SET state = excluded.state, at = excluded.at`).run(act, rel, state, Date.now())

// ── the folder's host ─────────────────────────────────────────────────

/** Where pieces wait on the folder's host: under its data, never in a library. */
export const carryDir = (dataDir: string): string => join(dataDir, 'work-files', 'carry')
const stagedOf = (dataDir: string, op: string, index: number): string => join(carryDir(dataDir), `${createHash('sha256').update(`${op}\u0000${index}`).digest('hex').slice(0, 32)}.part`)
/** The helper's operation id for one file staged in the Windows VM. */
const guestCarry = (op: string, index: number): string => `tc-carry:${op}:${index}`

export interface CarryPut extends CarryAsk {
  op: string
  /** a file of a folder that goes: the folder's name, and the file's path in it (`rel`) */
  folder?: string
  rel?: string
  /** the name it lands under: the source's, as the card showed it */
  name: string
  offset: number
  /** base64 */
  data: string
  size: number
  /** with the last piece: the sha256 of every byte, made as the pieces passed */
  sha256?: string
  /** a press before sent this file's last piece and lost the answer: a file at its name with exactly these bytes is that copy */
  again?: boolean
}

/**
 * `work.files.carryPut`: one piece into the folder's host's staging, in order (a piece sent again after a lost answer
 * is taken as already there). With the last piece and its sha256: the staged whole is checked, then landed in the
 * folder under exactly its name (a taken name refuses, never another name), read back from where it landed, and the
 * staging goes. Answers what is staged so far, or the landed file.
 */
export async function carryPut(ctx: WorkCtx, by: Caller, p: CarryPut, signal?: AbortSignal): Promise<{ staged: number } | { entry: FileEntry }> {
  admitCarry(by, p)
  checkName(p.name)
  if (p.size > CARRY_MAX) throw new Error(tooBig(p.name, p.size))
  const to = where(ctx, by, p.workspaceId, p.to, 'work.files.carryPut')
  if (!to.library) throw new Error(ONLY_LIBRARIES)
  boundInto(p, to)
  // A file of a folder that goes: into the folder `carryDirs` made for it, under the folder's own name, at its path there.
  if (p.folder !== undefined && (!p.rel || p.rel.split('/').at(-1) !== p.name)) throw new Error(ONLY_ACTS)
  const dir = p.folder === undefined ? to.path : inside(to, [p.folder, ...p.rel!.split('/').slice(0, -1)].join('/'))
  const bytes = Buffer.from(p.data, 'base64')
  const last = p.offset + bytes.length >= p.size
  if (to.vm) return guestPut(ctx, p, to, dir, bytes, last, signal)
  if (p.offset === 0) {
    // The name is looked at before a byte is staged, and again as it lands.
    if (!statSync(dir).isDirectory()) throw new Error('That is a file, not a folder.')
    if (!p.again) exactIn(dir, p.name)
  }
  const staged = stagedOf(ctx.dataDir, p.op, p.index)
  const have = stage(ctx.dataDir, staged, p.offset, bytes)
  if (!last) return { staged: have }
  try {
    if (have !== p.size) throw new Error(`Only ${have} of ${p.size} bytes of ${p.name} arrived, so nothing was copied.`)
    if (!p.sha256 || (await sha256Of(staged)) !== p.sha256) throw new Error(`The bytes of ${p.name} that arrived are not the file's, so nothing was copied.`)
    const there = inside({ path: dir, vm: false }, p.name)
    const same = p.again && existsSync(there) && statSync(there).isFile() && statSync(there).size === p.size && (await sha256Of(there)) === p.sha256
    if (!same) exactIn(dir, p.name)
    const landed = same ? there : await land(staged, fenceOf(carryDir(ctx.dataDir), to.root), dir, p.name, signal)
    said(ctx, by, p.workspaceId, [dir], 'work.files.carryPut')
    const entry = await entryOf(ctx, by, p.workspaceId, landed, 'work.files.carryPut')
    if (!entry) throw new Error(`${p.name} landed but cannot be read back.`)
    return { entry }
  } finally {
    rmSync(staged, { force: true })
  }
}

/**
 * A checked file into its folder, never seen there half-written: copied under a name of its own beside it (Office's
 * `~$…` temporary shape) and read back whole (`whole`: every byte held to the staged ones, which hold to the source's
 * sha256), then given its real name in one step, never over anything: a hard link, else (a disk without them) a
 * rename once the name is seen free. A computer that stops between leaves only that temporary file, which its next
 * start removes (`pruneCarry`, by the `.landing` note beside the staged pieces).
 */
async function land(staged: string, fence: ReturnType<typeof fenceOf>, dir: string, name: string, signal?: AbortSignal): Promise<string> {
  const aside = `~$tc-carry-${basename(staged, '.part').slice(0, 16)}.tmp`
  const note = `${staged}.landing`
  writeFileSync(note, JSON.stringify({ path: join(dir, aside) }))
  let temp: string | null = null
  try {
    // The copy answers its real spelling, which for a mapped drive is the share's (`\\server\share\…`): the
    // landed file is named by the folder's own, as the place holds it.
    temp = await copyNoReplace(fence, staged, dir, aside, { whole: true, signal })
    const to = join(dirname(temp), name)
    try {
      linkSync(temp, to)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'EEXIST') throw new Error(NAME_TAKEN(name))
      if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EMLINK', 'ENOSYS'].includes(code ?? '')) throw err
      exactIn(dir, name)
      renameSync(temp, to)
    }
    return inside({ path: dir, vm: false }, name)
  } finally {
    if (temp) rmSync(temp, { force: true })
    rmSync(note, { force: true })
  }
}

/** One piece into the guest: the helper stages it outside OneDrive's folders and lands it on the last (`files.carry`, `files.land`). */
async function guestPut(ctx: WorkCtx, p: CarryPut, to: Where, dir: string, bytes: Buffer, last: boolean, signal?: AbortSignal): Promise<{ staged: number } | { entry: FileEntry }> {
  const op = guestCarry(p.op, p.index)
  // NTFS and OneDrive read names case-blind: the name is looked for so before a byte is staged.
  const taken = async (): Promise<boolean> => (await vmList(to.library!.library, dir)).some((e) => e.name.normalize('NFC').toLowerCase() === p.name.normalize('NFC').toLowerCase())
  if (p.offset === 0 && !p.again && (await taken())) throw new Error(NAME_TAKEN(p.name))
  const got = (await vmCall('files.carry', { op, offset: p.offset, data: bytes.toString('base64') }, { signal })) as { size: number }
  if (!last) return { staged: got.size }
  if (!p.sha256) throw new Error(`The bytes of ${p.name} that arrived are not the file's, so nothing was copied.`)
  if (p.again && (await taken())) {
    // The press before landed it and lost the answer: the file there is this copy when its bytes are exactly these.
    const there = inside({ path: dir, vm: true }, p.name)
    const hash = createHash('sha256')
    let size = 0
    for (let offset = 0; ; ) {
      const piece = (await vmCall('files.read', { path: there, offset, length: CARRY_PIECE }, { signal })) as { data: string; eof: boolean }
      const b = Buffer.from(piece.data, 'base64')
      hash.update(b)
      offset += b.length
      size = offset
      if (piece.eof || !b.length) break
    }
    if (size !== p.size || hash.digest('hex') !== p.sha256) throw new Error(NAME_TAKEN(p.name))
    await vmCall('files.unstage', { op }, { signal }).catch(() => undefined)
    return { entry: guestEntryOf(ctx, p.workspaceId, to.library!, (await vmCall('files.stat', { path: there }, { signal })) as GuestEntry) }
  }
  const landed = (
    await guestChange<{ entry: GuestEntry }>('files.land', { op, dir, name: p.name, size: p.size, sha256: p.sha256 }, signal).catch((err: unknown) => {
      throw /is already there/.test(err instanceof Error ? err.message : String(err)) ? new Error(NAME_TAKEN(p.name)) : err
    })
  ).entry
  guestSaid(ctx, p.workspaceId, to.library!, [dir])
  return { entry: guestEntryOf(ctx, p.workspaceId, to.library!, landed) }
}

/** Writes a piece at its offset: a new staging at 0, the next piece at the end, a piece already there taken as sent. Answers the staged size. */
function stage(dataDir: string, staged: string, offset: number, bytes: Buffer): number {
  mkdirSync(carryDir(dataDir), { recursive: true, mode: 0o700 })
  pruneCarry(dataDir, STALE_MS)
  const have = existsSync(staged) ? statSync(staged).size : 0
  if (offset === 0 && have > 0 && have !== bytes.length) rmSync(staged, { force: true })
  const now = existsSync(staged) ? statSync(staged).size : 0
  if (offset + bytes.length <= now) return now
  if (offset !== now) throw new Error('A piece of the copy went missing on the way, so nothing was copied.')
  const fd = openSync(staged, now ? 'a' : 'wx', 0o600)
  try {
    for (let at = 0; at < bytes.length; ) at += writeSync(fd, bytes, at, bytes.length - at)
  } finally {
    closeSync(fd)
  }
  return now + bytes.length
}

async function sha256Of(path: string): Promise<string> {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(path)) h.update(chunk as Buffer)
  return h.digest('hex')
}

/** `work.files.carryDrop`: a copy that stopped lets go of what it staged on the folder's host. */
export async function carryDrop(ctx: WorkCtx, by: Caller, p: CarryAsk & { op: string }, signal?: AbortSignal): Promise<{ dropped: true }> {
  admitCarry(by, p)
  const to = where(ctx, by, p.workspaceId, p.to, 'work.files.carryDrop')
  if (to.vm) await vmCall('files.unstage', { op: guestCarry(p.op, p.index) }, { signal }).catch(() => undefined)
  else rmSync(stagedOf(ctx.dataDir, p.op, p.index), { force: true })
  return { dropped: true }
}

/** Staged pieces of copies that died (older than `olderThan`; all of them at boot, when no copy runs), and any file one left half-landed under its temporary name (`land`). */
export function pruneCarry(dataDir: string, olderThan = 0): number {
  const dir = carryDir(dataDir)
  let n = 0
  try {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      try {
        if (!olderThan || Date.now() - statSync(path).mtimeMs >= olderThan) {
          if (name.endsWith('.landing')) {
            const half = (JSON.parse(readFileSync(path, 'utf8')) as { path?: unknown }).path
            if (typeof half === 'string' && /^~\$tc-carry-[0-9a-f]{16}\.tmp$/.test(baseOf(half))) rmSync(half, { force: true })
          }
          rmSync(path, { force: true })
          n++
        }
      } catch {
        // gone already
      }
    }
  } catch {
    // no copies staged here yet
  }
  return n
}

// ── the workspace's host: the press ───────────────────────────────────

/** How a press reaches either end: this host's own verbs, or another host of his. */
export type CarryCall = (host: string, verb: 'carryRead' | 'carryPut' | 'carryDrop' | 'carryTake' | 'carryDirs' | 'carryPrune', params: Record<string, unknown>) => Promise<unknown>

/** What a carry did: the files that landed, those that did not, and for a move those that landed but whose original stayed (`kept`). */
export type CarryDone = FileDone & { kept: { name: string; text: string }[] }

/**
 * A held copy between two computers, pressed: each file read from its host a piece at a time, each piece handed on
 * to the folder's host as it comes, the sha256 made as they pass and sent with the last. A file that changed while
 * read refuses its copy. Anything that stops a file before its last piece leaves nothing of it in the folder, lets go
 * of what was staged there, and is that file's refused row (`away` words a host that did not answer); the files before
 * it stay copied. A stop during a last piece is thrown: whether that file landed is the caller's to look at.
 */
export async function carryAcross(call: CarryCall, p: { workspaceId: string; verb: 'copy' | 'move'; refs: FileRef[]; to: FolderRef & { host: string }; origin: FileOrigin; op: string; from: string }, away: (err: unknown) => string | null, signal?: AbortSignal, progress?: (index: number, done: number, total: number) => void): Promise<CarryDone> {
  const entries: FileEntry[] = []
  const refused: FileDone['refused'] = []
  const kept: CarryDone['kept'] = []
  const base = { workspaceId: p.workspaceId, verb: p.verb, refs: p.refs, to: p.to, origin: p.origin }
  for (let index = 0; index < p.refs.length; index++) {
    const ask = { ...base, index }
    let name = baseOf((p.refs[index] as { path?: string }).path ?? `file ${index + 1}`)
    const hash = createHash('sha256')
    let offset = 0
    let version: string | null = null
    let size = 0
    let landing = false
    try {
      for (;;) {
        signal?.throwIfAborted()
        const piece = (await call(p.from, 'carryRead', { ...ask, offset, length: CARRY_PIECE })) as CarryPiece
        name = piece.name
        if (version === null) [version, size] = [piece.version, piece.size]
        else if (piece.version !== version) throw new Error(CHANGED_WHILE_READ(name))
        const bytes = Buffer.from(piece.data, 'base64')
        if (!bytes.length && offset < size) throw new Error(CHANGED_WHILE_READ(name))
        hash.update(bytes)
        const last = offset + bytes.length >= size
        landing = last
        const put = (await call(p.to.host, 'carryPut', { ...ask, op: p.op, name, offset, data: piece.data, size, ...(last ? { sha256: hash.digest('hex') } : {}) })) as { staged: number } | { entry: FileEntry }
        offset += bytes.length
        progress?.(index, offset, size)
        if (last) {
          if (!('entry' in put)) throw new Error(`${name} did not land.`)
          entries.push(put.entry)
          // A move: the original goes on its own computer, only now that the copy landed and was checked there. One that
          // will not go stays where it was, and its copy stays too: said so, never as nothing changed.
          if (p.verb === 'move') {
            await call(p.from, 'carryTake', { ...ask, op: p.op }).catch((err: unknown) => void kept.push({ name, text: away(err) ?? (err instanceof Error ? err.message : String(err)) }))
          }
          break
        }
      }
    } catch (err) {
      if (landing) throw err
      await call(p.to.host, 'carryDrop', { ...ask, op: p.op }).catch(() => undefined)
      refused.push({ name, text: away(err) ?? (err instanceof Error ? err.message : String(err)) })
    }
  }
  return { entries, refused, op: p.op, kept }
}

/** What a press carried of a folder: each file by its path in it, what did not go and why, a move's originals that stayed, and whether its own folders went. */
export interface FolderDone {
  landed: number
  total: number
  /** `maybe`: its last piece went and the answer did not come back, so it may stand there whole; the next press looks */
  missing: { rel: string; text: string; maybe?: true }[]
  kept: { name: string; text: string }[]
  pruned: boolean
}

/**
 * A folder between two computers, pressed: its folders made on the folder's computer, then each file carried and
 * checked as one file is (`carryAcross`), its card's version held at its first piece, then for a move its original
 * taken on its own computer once its copy is checked, and the folder's own folders removed once every file went and
 * each is empty. `done` is what a press before this one carried (the journal, `carriedOf`): this press carries only the
 * rest. A computer that stops answering ends the press there: what landed stays, the rest is `missing`.
 */
export async function carryFolder(call: CarryCall, p: { workspaceId: string; verb: 'copy' | 'move'; refs: FileRef[]; to: FolderRef & { host: string }; origin: FileOrigin; op: string; from: string; index: number; folder: string; tree: CarryTree; done: ReadonlyMap<string, Carried>; mark: (rel: string, state: Carried) => void }, away: (err: unknown) => string | null, signal?: AbortSignal, progress?: (done: number, total: number) => void): Promise<FolderDone> {
  const ask = { workspaceId: p.workspaceId, verb: p.verb, refs: p.refs, to: p.to, origin: p.origin, index: p.index }
  const state = new Map(p.done)
  const set = (rel: string, to: Carried): void => {
    state.set(rel, to)
    p.mark(rel, to)
  }
  const out: FolderDone = { landed: 0, total: p.tree.files.length, missing: [], kept: [], pruned: false }
  const counted = (): number => p.tree.files.filter((f) => state.get(f.rel) === 'landed' || state.get(f.rel) === 'taken').length
  await call(p.to.host, 'carryDirs', { ...ask, op: `${p.op}:dirs`, folder: p.folder, dirs: p.tree.dirs, resume: state.has('') })
  set('', 'top')
  progress?.(counted(), out.total)
  const take = async (rel: string, name: string): Promise<void> => {
    try {
      await call(p.from, 'carryTake', { ...ask, op: `${p.op}:t${rel.length}:${createHash('sha256').update(rel).digest('hex').slice(0, 12)}`, rel, expect: p.tree.files.find((f) => f.rel === rel)!.version })
      set(rel, 'taken')
    } catch (err) {
      out.kept.push({ name, text: away(err) ?? (err instanceof Error ? err.message : String(err)) })
    }
  }
  let stopped: string | null = null
  for (const [i, f] of p.tree.files.entries()) {
    const name = f.rel.slice(f.rel.lastIndexOf('/') + 1)
    const now = state.get(f.rel)
    if (now === 'taken' || (now === 'landed' && p.verb === 'copy')) continue
    if (stopped) {
      out.missing.push({ rel: f.rel, text: stopped })
      continue
    }
    if (now === 'landed') {
      // A move whose copy landed in a press before: only its original is left to go.
      await take(f.rel, name)
      continue
    }
    const fop = `${p.op}:f${i}`
    const inside = { ...ask, rel: f.rel, expect: f.version }
    const hash = createHash('sha256')
    let offset = 0
    let version: string | null = null
    let landing = false
    try {
      for (;;) {
        signal?.throwIfAborted()
        const piece = (await call(p.from, 'carryRead', { ...inside, offset, length: CARRY_PIECE })) as CarryPiece
        if (version === null) version = piece.version
        else if (piece.version !== version) throw new Error(CHANGED_WHILE_READ(name))
        const bytes = Buffer.from(piece.data, 'base64')
        if (!bytes.length && offset < piece.size) throw new Error(CHANGED_WHILE_READ(name))
        hash.update(bytes)
        const last = offset + bytes.length >= piece.size
        landing = last
        const put = (await call(p.to.host, 'carryPut', { ...ask, op: fop, folder: p.folder, rel: f.rel, name, offset, data: piece.data, size: piece.size, ...(last ? { sha256: hash.digest('hex') } : {}), ...(now === 'landing' ? { again: true } : {}) })) as { staged: number } | { entry: FileEntry }
        offset += bytes.length
        if (last) {
          if (!('entry' in put)) throw new Error(`${name} did not land.`)
          set(f.rel, 'landed')
          out.landed++
          if (p.verb === 'move') await take(f.rel, name)
          break
        }
      }
    } catch (err) {
      // The last piece's answer lost with its computer: it may have landed; the next press looks (`again`).
      const maybe = landing && !!away(err)
      if (maybe) set(f.rel, 'landing')
      else await call(p.to.host, 'carryDrop', { ...ask, op: fop }).catch(() => undefined)
      const text = away(err) ?? (err instanceof Error ? err.message : String(err))
      out.missing.push({ rel: f.rel, text, ...(maybe ? { maybe: true as const } : {}) })
      // A computer gone: the rest waits for the next press, said once.
      if (away(err)) stopped = text
    }
    progress?.(counted(), out.total)
  }
  // A move: once every file's original went, the folder's own folders go too, each only when empty.
  if (p.verb === 'move' && p.tree.files.every((f) => state.get(f.rel) === 'taken')) {
    await call(p.from, 'carryPrune', { ...ask, op: p.op, dirs: p.tree.dirs }).then(
      () => void (out.pruned = true),
      (err: unknown) => void out.kept.push({ name: p.folder, text: away(err) ?? (err instanceof Error ? err.message : String(err)) })
    )
  }
  return out
}

/** A fresh operation id for a copy no journal answers twice. */
export const carryOp = (): string => `carry:${randomUUID()}`
