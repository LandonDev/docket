import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, openSync, closeSync, readdirSync, rmSync, statSync, writeSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { FileDone, FileOrigin, FileRef } from '@shared/contract-work-files'
import { CARRY_MAX, type FileEntry, type FolderRef } from '@shared/work/files'
import type { Caller, WorkCtx } from '../modules'
import { vmCall } from '../office/vm/link'
import { guestChange, guestEntryOf, guestSaid, vmRecycle } from './vmVerbs'
import { vmList, type GuestEntry } from '../office/vm/files'
import { readPiece } from './save'
import { checkName, copyNoReplace, NAME_TAKEN } from './write'
import { boundGuest, boundInto, boundThing, entryOf, exactIn, fenceOf, said, trashAfterMove, where, type Where } from './verbs'
import { trashInLibrary } from './trash'
import { changeDigest, workspaceHere } from './policy'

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
export async function carryRead(ctx: WorkCtx, by: Caller, p: CarryAsk & { offset: number; length: number }, signal?: AbortSignal): Promise<CarryPiece> {
  admitCarry(by, p)
  const w = where(ctx, by, p.workspaceId, p.refs[p.index]!, 'work.files.carryRead')
  if (!w.library && !(by.kind === 'local' && w.place.kind === 'folder')) throw new Error(ONLY_LIBRARIES)
  const length = Math.max(0, Math.min(p.length, CARRY_PIECE))
  if (w.vm) {
    if (p.offset === 0) await boundGuest(p, p.index, w)
    const got = (await vmCall('files.read', { path: w.path, offset: p.offset, length, version: true }, { signal })) as { data: string; size: number; eof: boolean; version: string }
    if (got.size > CARRY_MAX) throw new Error(tooBig(baseOf(w.path), got.size))
    return { name: baseOf(w.path), data: got.data, size: got.size, version: got.version, end: got.eof }
  }
  if (p.offset === 0) {
    boundThing(p, p.index, w, { version: true })
    const s = await stat(w.path)
    if (s.isDirectory()) throw new Error(`${basename(w.path)} is a folder: between computers its files are copied one by one, in a later build.`)
    if (s.size > CARRY_MAX) throw new Error(tooBig(basename(w.path), s.size))
  }
  const got = await readPiece(w.path, p.offset, length)
  return { name: basename(w.path), ...got }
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
export async function carryTake(ctx: WorkCtx, by: Caller, p: CarryAsk & { op: string }, signal?: AbortSignal): Promise<{ taken: true; gone?: string }> {
  admitCarry(by, p)
  if (p.verb !== 'move') throw new Error(ONLY_ACTS)
  const w = where(ctx, by, p.workspaceId, p.refs[p.index]!, 'work.files.carryTake')
  const op = `${p.op}:take`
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

// ── the folder's host ─────────────────────────────────────────────────

/** Where pieces wait on the folder's host: under its data, never in a library. */
export const carryDir = (dataDir: string): string => join(dataDir, 'work-files', 'carry')
const stagedOf = (dataDir: string, op: string, index: number): string => join(carryDir(dataDir), `${createHash('sha256').update(`${op}\u0000${index}`).digest('hex').slice(0, 32)}.part`)
/** The helper's operation id for one file staged in the Windows VM. */
const guestCarry = (op: string, index: number): string => `tc-carry:${op}:${index}`

export interface CarryPut extends CarryAsk {
  op: string
  /** the name it lands under: the source's, as the card showed it */
  name: string
  offset: number
  /** base64 */
  data: string
  size: number
  /** with the last piece: the sha256 of every byte, made as the pieces passed */
  sha256?: string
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
  const bytes = Buffer.from(p.data, 'base64')
  const last = p.offset + bytes.length >= p.size
  if (to.vm) return guestPut(ctx, p, to, bytes, last, signal)
  if (p.offset === 0) {
    // The name is looked at before a byte is staged, and again as it lands.
    if (!statSync(to.path).isDirectory()) throw new Error('That is a file, not a folder.')
    exactIn(to.path, p.name)
  }
  const staged = stagedOf(ctx.dataDir, p.op, p.index)
  const have = stage(ctx.dataDir, staged, p.offset, bytes)
  if (!last) return { staged: have }
  try {
    if (have !== p.size) throw new Error(`Only ${have} of ${p.size} bytes of ${p.name} arrived, so nothing was copied.`)
    if (!p.sha256 || (await sha256Of(staged)) !== p.sha256) throw new Error(`The bytes of ${p.name} that arrived are not the file's, so nothing was copied.`)
    exactIn(to.path, p.name)
    // Read back from where it landed: `whole` holds every byte to the staged ones, which hold to the source's sha256.
    const landed = await copyNoReplace(fenceOf(carryDir(ctx.dataDir), to.root), staged, to.path, p.name, { whole: true, signal })
    said(ctx, by, p.workspaceId, [to.path], 'work.files.carryPut')
    const entry = await entryOf(ctx, by, p.workspaceId, landed, 'work.files.carryPut')
    if (!entry) throw new Error(`${p.name} landed but cannot be read back.`)
    return { entry }
  } finally {
    rmSync(staged, { force: true })
  }
}

/** One piece into the guest: the helper stages it outside OneDrive's folders and lands it on the last (`files.carry`, `files.land`). */
async function guestPut(ctx: WorkCtx, p: CarryPut, to: Where, bytes: Buffer, last: boolean, signal?: AbortSignal): Promise<{ staged: number } | { entry: FileEntry }> {
  const op = guestCarry(p.op, p.index)
  // NTFS and OneDrive read names case-blind: the name is looked for so before a byte is staged.
  const taken = async (): Promise<boolean> => (await vmList(to.library!.library, to.path)).some((e) => e.name.normalize('NFC').toLowerCase() === p.name.normalize('NFC').toLowerCase())
  if (p.offset === 0 && (await taken())) throw new Error(NAME_TAKEN(p.name))
  const got = (await vmCall('files.carry', { op, offset: p.offset, data: bytes.toString('base64') }, { signal })) as { size: number }
  if (!last) return { staged: got.size }
  if (!p.sha256) throw new Error(`The bytes of ${p.name} that arrived are not the file's, so nothing was copied.`)
  const landed = (
    await guestChange<{ entry: GuestEntry }>('files.land', { op, dir: to.path, name: p.name, size: p.size, sha256: p.sha256 }, signal).catch((err: unknown) => {
      throw /is already there/.test(err instanceof Error ? err.message : String(err)) ? new Error(NAME_TAKEN(p.name)) : err
    })
  ).entry
  guestSaid(ctx, p.workspaceId, to.library!, [to.path])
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

/** Staged pieces of copies that died (older than `olderThan`; all of them at boot, when no copy runs). */
export function pruneCarry(dataDir: string, olderThan = 0): number {
  const dir = carryDir(dataDir)
  let n = 0
  try {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      try {
        if (Date.now() - statSync(path).mtimeMs >= olderThan) {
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
export type CarryCall = (host: string, verb: 'carryRead' | 'carryPut' | 'carryDrop' | 'carryTake', params: Record<string, unknown>) => Promise<unknown>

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

/** A fresh operation id for a copy no journal answers twice. */
export const carryOp = (): string => `carry:${randomUUID()}`
