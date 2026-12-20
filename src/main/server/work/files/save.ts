import { createHash, randomBytes } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { chmod, lstat, open, readdir, readFile as readBytes, rename, stat, unlink, type FileHandle } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { freeName, splitName } from '@shared/work/files'
import { bytesHere } from './places/disk'
import { admitPath, FileRefused, HASH_MAX, makeFileReceipt, versionOf, withFileLocks, type WriteFence } from './write'

/**
 * A file's own bytes, read and replaced where it lies (docs/agents/work-files.md "Saving"). The other verbs of
 * write.ts never write over anything; this is the one that does, for an editor's save alone, and only while the
 * file is still the version the editor read: a file that changed since is answered as a conflict and left as it
 * is, and one that is gone is never made again under its old name. The new bytes are written beside the file
 * under a hidden name, synced, and renamed over it, so a reader sees the old file or the new one, never half.
 */

/**
 * Whoever hears that a file's bytes were replaced, by its real path (a Files tab's copy that saves back, copies.ts):
 * by `saveFile`, or by an editor that writes its file its own way (the deck's `replaceKeeping`), which says so through
 * `fileWritten`. Told after the file holds the new bytes; a listener's fault never fails the save.
 */
const savedListeners = new Set<(path: string) => void>()
export function onFileSaved(fn: (path: string) => void): () => void {
  savedListeners.add(fn)
  return () => void savedListeners.delete(fn)
}
/**
 * An editor's work on a file under way, by the file's path (the deck's queue for its file: an edit, an undo, an accept).
 * A copy is judged clean or sent only once the work on it has ended (copies.ts `sendOnce`), so a close that comes
 * while his last edit is still being written never takes the copy, or that edit, away.
 */
const working = new Map<string, Set<Promise<unknown>>>()
const realOr = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}
export function workingOn<T>(path: string, run: Promise<T>): Promise<T> {
  const at = realOr(path)
  const set = working.get(at) ?? new Set<Promise<unknown>>()
  working.set(at, set)
  const tracked = run.finally(() => {
    set.delete(tracked)
    if (!set.size && working.get(at) === set) working.delete(at)
  })
  set.add(tracked)
  return run
}
/** Settles once no editor's work on the file is under way. */
export async function workDone(path: string): Promise<void> {
  const at = realOr(path)
  for (let set = working.get(at); set?.size; set = working.get(at)) await Promise.allSettled([...set])
}

/** An editor replaced a file's bytes: whoever listens hears it (`onFileSaved`). */
export function fileWritten(path: string): void {
  for (const fn of savedListeners) {
    try {
      fn(path)
    } catch {
      // a listener's fault is its own
    }
  }
}

/**
 * A whole file's bytes and its version from one look: its size and change time before and after the read must
 * agree with each other and with what was read, and the version's hash is of those very bytes, so the version a
 * save later names is the version of exactly these bytes. A file that changed while it was read is read once more.
 */
export async function readWhole(path: string, max: number): Promise<{ data: Buffer; version: string; sha256: string }> {
  for (let tries = 0; ; tries++) {
    const before = await stat(path)
    if (!before.isFile()) throw new FileRefused('gone', NOT_A_FILE)
    if (before.size > max) throw new FileRefused('too-big', `${basename(path)} is over ${Math.round(max / 1024 / 1024)} MB.`)
    const data = await readBytes(path)
    const after = await stat(path)
    if (data.length === after.size && after.size === before.size && after.mtimeMs === before.mtimeMs && after.ino === before.ino) {
      const sha256 = createHash('sha256').update(data).digest('hex')
      return { data, sha256, version: versionWord({ size: after.size, mtimeMs: after.mtimeMs, sha256 }) }
    }
    if (tries) throw new Error(`${basename(path)} changed while it was read. Try again.`)
  }
}

/**
 * One piece of a file for a copy made on another host, with the file's size and its version (`versionOf`: hashed
 * once while unchanged, never on a mapped drive), so the pieces of one copy are told apart from a file that changed
 * while it was read: each piece names the version it was read at.
 */
export async function readPiece(path: string, offset: number, length: number): Promise<{ data: string; size: number; version: string; end: boolean }> {
  const v = await versionOf(path)
  const version = versionWord(v)
  const want = Math.max(0, Math.min(length, v.size - offset))
  const buf = Buffer.alloc(want)
  let got = 0
  if (want) {
    const kept = await heldFile(path, version)
    try {
      while (got < want) {
        const { bytesRead } = await kept.file.read(buf, got, want - got, offset + got)
        if (!bytesRead) break
        got += bytesRead
      }
    } finally {
      letGo(path, kept)
    }
  }
  return { data: buf.subarray(0, got).toString('base64'), size: v.size, version, end: offset + got >= v.size }
}

/** How long a file read in pieces keeps its one handle after its last piece. */
export const PIECE_HOLD_MS = 5_000
type Held = { file: FileHandle; version: string; users: number; closed: boolean; timer?: ReturnType<typeof setTimeout> }
/**
 * One handle a file for the pieces of one copy: a share may read the whole file again on each fresh open (the rig's
 * moved 19 MB to read 4 MB of a deck that way). A handle is kept only for the version it opened, and closed a few
 * seconds after its last piece.
 */
const held = new Map<string, Promise<Held>>()
async function heldFile(path: string, version: string): Promise<Held> {
  const was = held.get(path)
  const h = was ? await was.catch(() => null) : null
  if (h && !h.closed && h.version === version && held.get(path) === was) {
    h.users++
    if (h.timer) clearTimeout(h.timer)
    return h
  }
  const made = open(path, 'r').then((file): Held => ({ file, version, users: 1, closed: false }))
  held.set(path, made)
  made.catch(() => held.get(path) === made && held.delete(path))
  return made
}
function letGo(path: string, h: Held): void {
  if (--h.users > 0) return
  h.timer = setTimeout(() => {
    if (h.users > 0) return
    h.closed = true
    void held.get(path)?.then((now) => now === h && held.delete(path), () => undefined)
    void h.file.close().catch(() => undefined)
  }, PIECE_HOLD_MS)
  h.timer.unref?.()
}
/** Every handle kept for pieces is closed now (a test, or the host going). */
export async function closeHeldFiles(): Promise<void> {
  const all = [...held.values()]
  held.clear()
  for (const h of await Promise.all(all.map((p) => p.catch(() => null)))) {
    if (!h || h.closed) continue
    h.closed = true
    if (h.timer) clearTimeout(h.timer)
    await h.file.close().catch(() => undefined)
  }
}

/** The most one read answers. */
export const READ_MAX = 4 * 1024 * 1024

type Version = Awaited<ReturnType<typeof versionOf>>
/** A version as one word a client keeps and hands back: its size, its change time and, where it has one, its sha256. */
export const versionWord = (v: Version): string => `${v.size}:${Math.round(v.mtimeMs)}:${v.sha256 ?? ''}`
/**
 * Whether the file is still the version a save names: the same bytes by size and sha256 where both words carry one (a
 * sync that only moved the file's time changed nothing in it), else the whole word.
 */
export function sameWord(now: string, expect: string): boolean {
  if (now === expect) return true
  const [size, time, sha] = now.split(':')
  const [wantSize, wantTime, wantSha] = expect.split(':')
  if (sha && wantSha) return size === wantSize && sha === wantSha
  // One side has no hash (a mapped drive is never hashed; a copy read before that rule names one): size and time.
  return size === wantSize && time === wantTime
}

export interface FileBytes {
  /** base64 */
  data: string
  /** the whole file's size */
  size: number
  version: string
  /** epoch ms the file last changed */
  changed: number
  /** this read reached the file's end */
  end: boolean
}

/** What a save that could not be made says: the file as it is now, or that it is gone. */
export type SaveConflict = { version: string; changed: number } | { gone: true }
export type Saved = { version: string; changed: number } | { conflict: SaveConflict }

const CLOUD_ONLY = 'This file is kept in the cloud. Download it first.'
const NOT_A_FILE = 'That is not a file.'
const tempOf = (path: string): string => join(dirname(path), `.${basename(path)}.${randomBytes(6).toString('hex')}.tmp`)

/**
 * Up to `length` bytes of a file from `offset`. `version`, when given, is the one an earlier read answered: a
 * file that changed since is refused as stale, so a read in parts is of one file. A file whose bytes are not
 * on this disk is never read (that would download it).
 */
export async function readFile(fence: WriteFence, path: string, offset: number, length: number, version?: string): Promise<FileBytes> {
  const real = await admitPath(fence, path)
  const info = await lstat(real)
  if (!info.isFile()) throw new FileRefused('gone', NOT_A_FILE)
  if (!bytesHere(info)) throw new Error(CLOUD_ONLY)
  const now = await versionOf(real)
  const word = versionWord(now)
  if (version !== undefined && version !== word) throw new Error('That file changed while it was read. Open it again.')
  const want = Math.max(0, Math.min(length, READ_MAX, now.size - offset))
  const buf = Buffer.alloc(want)
  let got = 0
  if (want) {
    const file = await open(real, 'r')
    try {
      while (got < want) {
        const { bytesRead } = await file.read(buf, got, want - got, offset + got)
        if (!bytesRead) break
        got += bytesRead
      }
    } finally {
      await file.close()
    }
  }
  return { data: buf.subarray(0, got).toString('base64'), size: now.size, version: word, changed: Math.round(now.mtimeMs), end: offset + got >= now.size }
}

/**
 * Replaces a file's bytes, when it is still `expect` (a `versionWord`). Answers its new version, or the
 * conflict: what the file is now, or that it is gone. One save of a file at a time (`key` is its `refKey`).
 *
 * A lost answer (audit A4): a file that already holds these very bytes is this save, landed before its answer was lost,
 * and answers its version with nothing written. `tried`: the sha256 of the caller's earlier saves on `expect` whose
 * answer never came; a file holding one of them holds his own words, and is written over by its version now. Any other
 * bytes there are a conflict.
 */
export async function saveFile(fence: WriteFence, key: string, path: string, data: Uint8Array, expect: string, tried: readonly string[] = []): Promise<Saved> {
  return withFileLocks([key], async () => {
    let real: string
    try {
      real = await admitPath(fence, path)
    } catch (e) {
      if (e instanceof FileRefused && e.code === 'gone') return { conflict: { gone: true } }
      throw e
    }
    // Only a directory-relative rename keeps both ends bound through a parent swap.
    if (fence.bindWrite && process.platform !== 'linux') throw new FileRefused('outside', 'Cannot safely replace this resource on this computer.')
    const admitted = real
    real = fence.bindWrite?.(admitted) ?? admitted
    const info = await lstat(real)
    if (!info.isFile()) throw new FileRefused('gone', NOT_A_FILE)
    const before = await versionOf(real)
    if (!sameWord(versionWord(before), expect)) {
      const there = before.sha256
      if (there !== undefined && before.size === data.length && there === createHash('sha256').update(data).digest('hex')) return { version: versionWord(before), changed: Math.round(before.mtimeMs) }
      if (there === undefined || !tried.includes(there)) return { conflict: { version: versionWord(before), changed: Math.round(before.mtimeMs) } }
      expect = versionWord(before)
    }
    fence.bindWrite?.(admitted)
    const temp = tempOf(real)
    const out = await open(temp, 'wx', info.mode & 0o777)
    // The receipt is the version of the bytes written here, read off the staged file (a rename keeps its time), never
    // a look after the rename, which a sync's own write that came right after would answer as ours.
    let wrote: Version
    try {
      try {
        fence.bindWrite?.(admitted)
        await out.writeFile(data)
        if (fence.bindWrite) await out.chmod(info.mode & 0o777)
        await out.sync()
        const staged = await out.stat()
        wrote = { size: staged.size, mtimeMs: staged.mtimeMs, ...(staged.size <= HASH_MAX ? { sha256: createHash('sha256').update(data).digest('hex') } : {}) }
      } finally {
        await out.close()
      }
      if (!fence.bindWrite) await chmod(temp, info.mode & 0o777).catch(() => {})
      // The file is looked at once more just before it is replaced, by its whole version (its hash where it has one,
      // so a rewrite of the same size that kept its time is seen): a writer that came while ours was written wins.
      const last = await lstat(real).catch(() => null)
      if (!last) return { conflict: { gone: true } }
      const now = await versionOf(real)
      if (last.ino !== info.ino || !sameWord(versionWord(now), expect)) return { conflict: { version: versionWord(now), changed: Math.round(now.mtimeMs) } }
      fence.bindWrite?.(admitted)
      await rename(temp, real)
    } finally {
      await unlink(temp).catch(() => {})
    }
    const dir = await open(dirname(real), 'r').catch(() => null)
    await dir?.sync().catch(() => {})
    await dir?.close()
    fileWritten(admitted)
    return { version: versionWord(wrote), changed: Math.round(wrote.mtimeMs) }
  })
}

/** His edits kept beside a file that changed under them: a new file "Name (mine).ext" in the same folder, never over anything. Returns its path. */
export async function saveCopy(fence: WriteFence, path: string, data: Uint8Array): Promise<string> {
  return (await saveCopyReceipt(fence, path, data)).path
}

/** `saveCopy`, answering the version of the bytes it wrote too: its receipt, never a look at the path after, which a colleague's save just after would answer as ours. */
export async function saveCopyReceipt(fence: WriteFence, path: string, data: Uint8Array): ReturnType<typeof makeFileReceipt> {
  const dir = dirname(path)
  const names = new Set((await readdir(await admitPath(fence, dir))).map((n) => n.toLowerCase()))
  const { stem, ext } = splitName(basename(path))
  const name = freeName(`${stem} (mine)${ext}`, (n) => names.has(n.toLowerCase()))
  return makeFileReceipt(fence, dir, name, data)
}
