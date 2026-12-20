import { createHash, randomBytes } from 'node:crypto'
import { constants, createReadStream, lstatSync, realpathSync, type Stats } from 'node:fs'
import { link, lstat, mkdir, open, readdir, realpath, rename, rm, rmdir, stat, unlink } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { nameProblem } from '@shared/work/files'
import { handles } from '../../taskLog'
import { driveOf } from '../office/files/reach'
import { renameBound, renameExclusive, type RenameBinding } from './exclusiveRename'

/**
 * The one way the Files place changes a disk on this host (docs/agents/work-files.md). Every verb that makes,
 * renames, moves, copies, trashes, restores or uploads comes through here, so three rules hold in one place:
 * a name is one path component, both ends of a change lie inside the fence by their real paths, and nothing
 * is ever written over. Node has no `openat` and no no-replace rename, so each write resolves its folder
 * just before it writes, and checks where the result really landed just after. A move with no card is the one
 * exception that needs the disk's own no-replace rename, and gets it from the system (exclusiveRename.ts).
 */

/** `unknown`: a change whose outcome its disk did not say (a mapped drive that went away mid-delete). */
export type RefusedCode = 'name' | 'taken' | 'outside' | 'link' | 'gone' | 'too-big' | 'busy' | 'copy' | 'unknown'

/**
 * A move asked for in place (a change that went with no card, docs/agents/work-outbox.md "Only what leaves him")
 * that this disk or computer cannot make as one rename that never replaces (another disk, a disk or system without
 * that call, a folder something holds open): nothing was changed.
 */
export const IN_PLACE_ONLY = 'Here this move cannot be made as one rename that keeps the thing itself, so it needs the owner\'s press.'

/** A refusal a person reads: thrown for a name that is not allowed, a taken name, a path that left its root. */
export class FileRefused extends Error {
  constructor(
    readonly code: RefusedCode,
    message: string
  ) {
    super(message)
    this.name = 'FileRefused'
  }
}

/** The roots a change may touch: real paths of folders on this host (the workspace's folder, a library). */
export interface WriteFence {
  roots: readonly string[]
  /** A caller holding a directory open can bind byte writes to that directory after path admission. */
  bindWrite?: (admitted: string) => string
}

/**
 * Test seams, set only from tests. `beforeWrite` runs after a target is admitted and just before it
 * is written, so a test can swap a folder for a link there. `beforeCheck` runs after a copy is synced and
 * before it is read back, so a test can spoil it. `beforeRename` runs just before a folder is renamed onto the
 * empty folder reserved for it, so a test can take that name there. `across` makes every move take the path
 * between volumes. `afterMake` runs once a file is made, so a test can save over it there.
 */
export const writeSeams: { afterMake?: (to: string) => Promise<void> | void; beforeWrite?: (to: string) => Promise<void> | void; beforeCheck?: (copy: string) => Promise<void> | void; beforeRename?: (to: string) => Promise<void> | void; /** right after the checked writer answered ok, before any later read of the destination (Sol R9-S1 tests) */ afterRename?: (to: string) => Promise<void> | void; beforeRemove?: (src: string) => Promise<void> | void; across?: boolean | ((src: string) => boolean) } = {}
/** Whether the test seam sends this move down the copy path (`writeSeams.across`: every move, or the ones it picks). */
const acrossSeam = (src: string): boolean => (typeof writeSeams.across === 'function' ? writeSeams.across(src) : !!writeSeams.across)

/** A file at most this big is checked by its sha256; a bigger one by its size alone. */
export const HASH_MAX = 64 * 1024 * 1024
/** The most a folder may hold to be moved to another volume, where a move is a copy. */
const FOLDER_ACROSS_MAX = 2 * 1024 * 1024 * 1024
const WEEK = 7 * 24 * 60 * 60 * 1000
// Windows has no O_NOFOLLOW; there a link is still caught by the lstat the walk does first.
const NOFOLLOW = constants.O_NOFOLLOW ?? 0

const codeOf = (e: unknown): string | undefined => (e as NodeJS.ErrnoException | null)?.code
const within = (path: string, dir: string): boolean => {
  const r = relative(dir, path)
  return r === '' || (r !== '..' && !r.startsWith(`..${sep}`) && !r.startsWith(sep) && !/^[a-zA-Z]:/.test(r))
}
const gone = (): FileRefused => new FileRefused('gone', 'That file or folder is not there any more.')
const isLink = (): FileRefused => new FileRefused('link', 'That is a link to somewhere else, so it cannot be changed here.')
const changed = (): FileRefused => new FileRefused('outside', 'The folder changed while this ran, so nothing was put there.')
/** A move's source written or replaced after it was copied or linked: it stays, and the copy goes. */
export const WRITTEN_WHILE = (name: string): string => `${name} was written while it moved, so it stays where it is.`
const writtenWhileMoved = (path: string): FileRefused => new FileRefused('busy', WRITTEN_WHILE(basename(path)))

/** What a file was when a move took it: the same inode, size and change time are the bytes it copied or linked. */
const sameFile = (a: Pick<Stats, 'ino' | 'dev' | 'size' | 'mtimeMs'>, b: Pick<Stats, 'ino' | 'dev' | 'size' | 'mtimeMs'>): boolean => a.ino === b.ino && a.dev === b.dev && a.size === b.size && a.mtimeMs === b.mtimeMs

/** The sentence for a taken name, naming what is there. */
async function taken(name: string, at: string): Promise<FileRefused> {
  const folder = await lstat(at).then(
    (s) => s.isDirectory(),
    () => false
  )
  return new FileRefused('taken', `A ${folder ? 'folder' : 'file'} named "${name}" is already there.`)
}

async function realRoots(fence: WriteFence): Promise<string[]> {
  const roots = await Promise.all(fence.roots.map((r) => realpath(r).catch(() => null)))
  return roots.filter((r): r is string => r !== null)
}

/** A held act's press makes the name its card showed, or nothing: another free name is no change he saw (verbs, driveVerbs, vmVerbs). */
export const NAME_TAKEN = (name: string): string => `Something named ${name} is there now, so nothing was made: the press makes only the name it showed.`
export const isNameTaken = (text: string): boolean => /^Something named .+ is there now, so nothing was made: the press makes only the name it showed\.$/.test(text)
/** A held act's thing, or the folder it goes to, is not as the act was held for, found so by the host that writes (round 3). */
export const HELD_MOVED = (name: string): string => `${name} is not as it was when this was held, so nothing was done.`
/** His Undo's thing found otherwise than the change left it (a file put at its name since): it stays. */
export const CHANGED_SINCE = (name: string): string => `${name} changed since, so it was left as it is.`
/** The sentence for a thing not as its act named it: a held act's, or his Undo's. */
export const notAsNamed = (origin: { from: string } | undefined, name: string): string => (origin?.from === 'act' ? HELD_MOVED(name) : CHANGED_SINCE(name))
/** His Undo's thing, or the folder it goes back into, whose identity the change kept and the writer cannot read now (a Windows VM helper from before it said one): it stays, never moved by name in its place. */
export const UNCHECKABLE = (name: string): string => `${name} could not be checked as the one that moved, so nothing was done.`
/** His Undo's change of capitals alone that this computer cannot make bound to what it names (Sol R7-S2): nothing was done, and his Undo keeps it. */
export const CASE_UNSAFE = (name: string): string => `${name} cannot have its capitals changed back safely on this computer, so nothing was done.`
/** A read the writer needed in the Windows VM that did not answer (the link dropped, the machine asleep): nothing was done, and it may be asked again. */
export const GUEST_UNREAD = (name: string): string => `${name} could not be read in the Windows VM just now, so nothing was done.`
export const NOT_ITS_FOLDER = (name: string, folder: string): string => `${name} is now in ${folder}, which is not the folder it left, so it was not undone.`
export const NOT_ITS_THING = (name: string, folder: string): string => `${name} now in ${folder} is not the one the change moved, so it was not undone.`
export const isHeldMoved = (text: string): boolean => / is not as it was when this was held, so nothing was done\.$/.test(text)

/** Throws FileRefused('name') with nameProblem's sentence when `name` is not one path component a place takes. */
export function checkName(name: string): void {
  const problem = nameProblem(name)
  if (problem) throw new FileRefused('name', problem)
}

/**
 * The real path of `path` when it lies in one of the fence's roots, resolved now, links followed only to
 * check them: a path whose real spelling leaves every root, or whose last component is a symbolic link, is
 * refused ('outside' / 'link'). `must: 'exist'` (default) for a source; `must: 'parent'` for a target that
 * does not exist yet: its parent folder must exist, be a real folder in a root, and the answer is
 * `<real parent>/<name>`.
 */
export async function admitPath(fence: WriteFence, path: string, must: 'exist' | 'parent' = 'exist'): Promise<string> {
  const at = resolve(path)
  if (must === 'parent') {
    const name = basename(at)
    checkName(name)
    const to = join(await admitFolder(fence, dirname(at), true), name)
    if ((await lstat(to).catch(() => null))?.isSymbolicLink()) throw isLink()
    return to
  }
  const info = await lstat(at).catch((e) => {
    throw codeOf(e) === 'ENOENT' || codeOf(e) === 'ENOTDIR' ? gone() : e
  })
  if (info.isSymbolicLink()) throw isLink()
  const real = await realpath(at)
  if (!(await realRoots(fence)).some((root) => within(real, root))) throw new FileRefused('outside', 'That is outside the places this can change.')
  return real
}

/** A folder to write in, admitted: its real path. A verb's folder may not be a link; a target path's parent, spelled through one, may (`follow`). */
async function admitFolder(fence: WriteFence, dir: string, follow = false): Promise<string> {
  const real = follow ? await admitPath(fence, await realpath(dir).catch(() => dir)) : await admitPath(fence, dir)
  if (!(await stat(real)).isDirectory()) throw new FileRefused('gone', 'That folder is not there any more.')
  return real
}

/**
 * Every entry under `dir`, a real path, walked without following a link. Each entry's own lstat decides
 * what it is, so a path built from a real folder and names that are not links is a real path itself.
 * A socket, a pipe or a device is left out.
 */
async function walk(dir: string, most: number): Promise<{ files: string[]; dirs: string[]; links: string[]; bytes: number; seen: Map<string, Stats> }> {
  const tree = { files: [] as string[], dirs: [] as string[], links: [] as string[], bytes: 0, seen: new Map<string, Stats>() }
  const queue = [dir]
  for (let i = 0; i < queue.length; i++) {
    const names = await readdir(queue[i])
    if (tree.files.length + tree.dirs.length + tree.links.length + names.length > most) throw new FileRefused('too-big', `This folder holds more than ${most.toLocaleString('en')} things.`)
    const infos = await Promise.all(names.map((name) => lstat(join(queue[i], name)).catch(() => null)))
    names.forEach((name, n) => {
      const info = infos[n]
      const path = join(queue[i], name)
      if (!info) return
      if (info.isSymbolicLink()) tree.links.push(path)
      else if (info.isDirectory()) {
        tree.dirs.push(path)
        queue.push(path)
      } else if (info.isFile()) {
        tree.files.push(path)
        tree.bytes += info.size
        tree.seen.set(path, info)
      }
    })
  }
  return tree
}

/** Every file and folder under `dir`, admitted one by one (links are never followed and are reported, not walked). Bounded: more than `most` entries (default 50_000) is refused 'too-big'. Folders come before what they hold. */
export async function admitTree(fence: WriteFence, dir: string, most = 50_000): Promise<{ files: string[]; dirs: string[]; links: string[]; bytes: number; seen: Map<string, Stats> }> {
  return walk(await admitFolder(fence, dir), most)
}

/**
 * Checks that what was written at `to` really sits in `parent`, the folder admitted just before. When a
 * folder on the way was swapped for a link, it landed somewhere else: `undo` takes it away from where it
 * really is, and the change is refused.
 */
async function landed(parent: string, to: string, undo: (real: string) => Promise<unknown>): Promise<void> {
  const real = await realpath(to).catch(() => null)
  if (real !== null && dirname(real) === parent) return
  if (real !== null) await undo(real).catch(() => {})
  throw changed()
}

/** An undo that removes only the very thing that was made (same inode), wherever it really is. */
const removeIfSame =
  (made: Pick<Stats, 'ino' | 'dev'>) =>
  async (real: string): Promise<void> => {
    const now = await lstat(real)
    if (now.ino !== made.ino || now.dev !== made.dev) return
    await (now.isDirectory() ? rm(real, { recursive: true, force: true }) : unlink(real))
  }

/** The admitted folder a change writes in and the path it writes, resolved just before the write. */
async function targetOf(fence: WriteFence, dir: string, name: string): Promise<{ parent: string; to: string }> {
  checkName(name)
  const parent = await admitFolder(fence, dir)
  const to = join(parent, name)
  await writeSeams.beforeWrite?.(to)
  return { parent, to }
}

/**
 * Copies one file to `to`, which must not exist (EEXIST is the caller's to name), syncs it to disk and reads
 * it back: its size, and its sha256 when it is 64 MB or less, must match what was read. A copy that fails is
 * removed. `nofollow`: a source that is a link is refused, not followed.
 */
/** A file's sha256, read whole from its disk (a copy's check: no kept version, wherever the file lies). */
async function sha256Of(path: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) {
    signal?.throwIfAborted()
    hash.update(chunk as Buffer)
  }
  return hash.digest('hex')
}

/**
 * One file copied and checked: its size, and its sha256 read back from the copy, for a file of `HASH_MAX` or less,
 * or of any size when `whole` (a move, whose source is deleted after it).
 */
async function copyOne(from: string, to: string, nofollow: boolean, signal?: AbortSignal, whole = false): Promise<number> {
  const input = await open(from, constants.O_RDONLY | (nofollow ? NOFOLLOW : 0)).catch((e) => {
    throw codeOf(e) === 'ELOOP' ? isLink() : codeOf(e) === 'ENOENT' ? gone() : e
  })
  try {
    const info = await input.stat()
    if (!info.isFile()) throw new FileRefused('gone', 'That is not a file.')
    const hash = whole || info.size <= HASH_MAX ? createHash('sha256') : null
    const out = await open(to, 'wx')
    try {
      let size = 0
      try {
        const buf = Buffer.allocUnsafe(1024 * 1024)
        for (;;) {
          signal?.throwIfAborted()
          const { bytesRead } = await input.read(buf, 0, buf.length, null)
          if (!bytesRead) break
          hash?.update(buf.subarray(0, bytesRead))
          for (let at = 0; at < bytesRead; ) at += (await out.write(buf, at, bytesRead - at)).bytesWritten
          size += bytesRead
        }
        await out.sync()
      } finally {
        await out.close()
      }
      await writeSeams.beforeCheck?.(to)
      // Read back from the copy itself: a kept version skips the hash on a network drive, which would never match.
      const back = (await stat(to)).size
      if (back !== size || (hash && (await sha256Of(to, signal)) !== hash.digest('hex'))) throw new Error(`The copy of ${basename(from)} did not match it, so the copy was removed and ${basename(from)} stayed where it was.`)
      return size
    } catch (e) {
      await unlink(to).catch(() => {})
      throw e
    }
  } finally {
    await input.close()
  }
}

/** Fills `to`, a new empty folder, with a copy of `tree` (walked from `from`), and checks it whole. Links are left out. */
async function fillFolder(tree: Awaited<ReturnType<typeof walk>>, from: string, to: string, signal?: AbortSignal, whole = false): Promise<void> {
  for (const dir of tree.dirs) {
    signal?.throwIfAborted()
    await mkdir(join(to, relative(from, dir)))
  }
  for (const file of tree.files) await copyOne(file, join(to, relative(from, file)), true, signal, whole)
  const copy = await walk(to, tree.files.length + tree.dirs.length + 1)
  if (copy.files.length !== tree.files.length || copy.dirs.length !== tree.dirs.length || copy.links.length || copy.bytes !== tree.bytes) throw new Error(`The copy of ${basename(from)} did not match it, so the copy was removed and ${basename(from)} stayed where it was.`)
}

/** A new empty folder `to`, made exclusively: a taken name is refused, never merged into. Its stats, to undo by. */
async function makeEmpty(name: string, to: string): Promise<Stats> {
  await mkdir(to).catch(async (e) => {
    throw codeOf(e) === 'EEXIST' ? await taken(name, to) : e
  })
  return lstat(to)
}

/** A new empty folder `name` in `dir`: exclusive (a taken name is refused 'taken', never merged into). Returns its path. */
export async function makeFolder(fence: WriteFence, dir: string, name: string): Promise<string> {
  const { parent, to } = await targetOf(fence, dir, name)
  const made = await makeEmpty(name, to)
  await landed(parent, to, removeIfSame(made))
  return to
}

/**
 * A new file `name` in `dir` holding `data` (bytes, or a path of this host to copy from, which need not be in the fence: a staged upload or a blank file shipped with the app). Exclusive create: never replaces. Written to disk (fsync) before it answers. Returns its path.
 * `aside` (an upload): the copy is made and checked under a hidden name beside it, then linked to its own name, which
 * refuses a taken one; a stop mid-copy leaves no part of a file under the name (`copyAside`).
 */
export async function makeFile(fence: WriteFence, dir: string, name: string, data: Uint8Array | { from: string; aside?: true }): Promise<string> {
  return (await makeAt(fence, dir, name, data)).to
}

/**
 * `makeFile` from bytes, answering the version of the bytes it wrote: its receipt, read off the file it opened, never a
 * look at the path after, which a colleague's save just after would answer as ours.
 */
export async function makeFileReceipt(fence: WriteFence, dir: string, name: string, data: Uint8Array): Promise<{ path: string; version: Version }> {
  const { to, wrote } = await makeAt(fence, dir, name, data)
  return { path: to, version: wrote! }
}

async function makeAt(fence: WriteFence, dir: string, name: string, data: Uint8Array | { from: string; aside?: true }): Promise<{ to: string; wrote?: Version }> {
  const { parent, to: admitted } = await targetOf(fence, dir, name)
  const to = fence.bindWrite?.(admitted) ?? admitted
  let created: Stats | undefined
  let wrote: Version | undefined
  try {
    if (!(data instanceof Uint8Array) && data.aside) await copyAside(data.from, parent, to)
    else if (data instanceof Uint8Array) {
      const out = await open(to, 'wx')
      try {
        if (fence.bindWrite) {
          // The parent may have been redirected only for the wx open. Before writing,
          // require the new descriptor and the checked house entry to be the same file.
          created = await out.stat()
          fence.bindWrite(admitted)
          const expected = realpathSync.native(admitted)
          const entry = lstatSync(expected)
          if (expected !== admitted || !entry.isFile() || entry.nlink !== 1 ||
              entry.dev !== created.dev || entry.ino !== created.ino) throw changed()
          fence.bindWrite(admitted)
        }
        await out.writeFile(data)
        await out.sync()
        const made = await out.stat()
        wrote = { size: made.size, mtimeMs: made.mtimeMs, ...(made.size <= HASH_MAX && !driveOf(to) ? { sha256: createHash('sha256').update(data).digest('hex') } : {}) }
      } catch (e) {
        if (created) {
          // Resolve the descriptor while open. The original path may now name someone else's file.
          const actual = await handles.pathOf(out.fd).catch(() => null)
          await removeIfSame(created)(actual ?? to).catch(() => {})
        } else if (!fence.bindWrite) await unlink(to).catch(() => {})
        throw e
      } finally {
        await out.close()
      }
    } else await copyOne(data.from, to, false)
  } catch (e) {
    throw codeOf(e) === 'EEXIST' ? await taken(name, to) : e
  }
  await landed(parent, to, removeIfSame(created ?? (await lstat(to))))
  await writeSeams.afterMake?.(admitted)
  return { to: admitted, wrote }
}

/**
 * Copies `from` to a hidden name in `parent` and checks it (`copyOne`), then gives it the name `to` with a hard link,
 * which never replaces (EEXIST is the caller's to name), and drops the hidden name. A disk with no hard links copies
 * straight to `to`, as before.
 */
async function copyAside(from: string, parent: string, to: string): Promise<void> {
  const aside = join(parent, `.${basename(to)}.${randomBytes(6).toString('hex')}.part`)
  await copyOne(from, aside, false)
  try {
    await link(aside, to)
  } catch (e) {
    await unlink(aside).catch(() => {})
    if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EMLINK', 'EXDEV'].includes(codeOf(e) ?? '')) throw e
    return void (await copyOne(from, to, false))
  }
  await unlink(aside).catch(() => {})
}

/**
 * Renames or moves a file or folder to `<toDir>/<name>`, never over anything: a taken name is refused
 * 'taken'. Inside one volume it is one step; across volumes it is a copy, synced and read back (size and
 * sha256 for a file of 64 MB or less, size alone above), then the source removed. A folder across volumes
 * over 2 GB, or holding a link (a copy leaves links out), is refused. Returns the new path.
 */
export async function moveNoReplace(fence: WriteFence, from: string, toDir: string, name: string, opts: { /** only as the disk's one rename that never replaces (`moveInPlace`); where it cannot make that, refuse (`IN_PLACE_ONLY`) and change nothing */ inPlace?: boolean; /** his Undo's (or, `forward`, a sampled change's own, Sol R8-S4): the identities the renaming process itself checks (`renameBound`), and the words for one that is not */ bound?: RenameBinding & { says: (which: 'thing' | 'into') => string; forward?: true } } = {}): Promise<string> {
  checkName(name)
  const src = await admitPath(fence, from)
  if ((await realRoots(fence)).includes(src)) throw new FileRefused('outside', 'A place itself cannot be moved.')
  const info = await lstat(src)
  const { parent, to } = await targetOf(fence, toDir, name)
  // The same thing under another spelling: a case change on a disk that reads names case-blind.
  const same = await lstat(to).then(
    (s) => s.ino === info.ino && s.dev === info.dev,
    () => false
  )
  if (same) {
    // His Undo's change of capitals goes through the bound writer as any of its renames does, never by name: the
    // process that renames checks the thing, its version and its folder, or refuses (Sol R7-S2).
    if (opts.bound) return moveInPlace(src, info, parent, to, name, { ...opts.bound, case: true })
    await rename(src, to)
    return to
  }
  if (opts.inPlace) return moveInPlace(src, info, parent, to, name, opts.bound)
  if (!info.isDirectory()) {
    try {
      if (acrossSeam(src)) throw Object.assign(new Error('across'), { code: 'EXDEV' })
      await link(src, to)
    } catch (e) {
      if (codeOf(e) === 'EEXIST') throw await taken(name, to)
      // No hard link here (another volume, or a disk without them): copy, check, then remove the source.
      if (!['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EMLINK'].includes(codeOf(e) ?? '')) throw e
      await copyOne(src, to, true).catch(async (e) => {
        throw codeOf(e) === 'EEXIST' ? await taken(name, to) : e
      })
      const copy = await lstat(to)
      await landed(parent, to, removeIfSame(copy))
      // The source goes only while it is still the file copied: a save since (in place, or a new file over its name)
      // stays, and the copy goes.
      await writeSeams.beforeRemove?.(src)
      const now = await lstat(src).catch(() => null)
      if (!now || !sameFile(now, info)) {
        await removeIfSame(copy)(to).catch(() => {})
        throw writtenWhileMoved(src)
      }
      await unlink(src)
      return to
    }
    await landed(parent, to, removeIfSame(info))
    // Linked, both names are one file: only a file saved over the old name since is another, and it is never unlinked.
    await writeSeams.beforeRemove?.(src)
    const now = await lstat(src).catch(() => null)
    if (!now || now.ino !== info.ino || now.dev !== info.dev) {
      await removeIfSame(info)(to).catch(() => {})
      throw writtenWhileMoved(src)
    }
    await unlink(src)
    return to
  }

  if (within(parent, src)) throw new FileRefused('outside', 'A folder cannot go inside itself.')
  const made = await makeEmpty(name, to)
  await landed(parent, to, removeIfSame(made))
  // A folder is renamed only onto the empty folder reserved for it: POSIX allows that and refuses when anything
  // appeared inside it since, and the reservation is looked at first, so a folder another writer put in its place is
  // never replaced. Windows cannot rename onto it, and letting it go first would leave the name open to a sync client
  // or another app: there the reservation is kept, the folder copied into it and checked, and only then the source removed.
  if (!acrossSeam(src) && info.dev === made.dev && process.platform !== 'win32') {
    // Held open, the reservation's inode cannot be freed and given to a folder made in its place.
    const hold = await open(to, 'r')
    const pinned = await hold.stat()
    const ours = async (): Promise<boolean> => {
      const now = await lstat(to).catch(() => null)
      return !!now && pinned.ino === made.ino && pinned.dev === made.dev && now.ino === pinned.ino && now.dev === pinned.dev
    }
    try {
      await writeSeams.beforeRename?.(to)
      if (!(await ours())) throw await taken(name, to)
      await rename(src, to)
    } catch (e) {
      // Only the reservation goes, and only while it is empty: rmdir leaves anything another writer put in it.
      if (await ours()) await rmdir(to).catch(() => {})
      if (e instanceof FileRefused) throw e
      if (['ENOTEMPTY', 'EEXIST'].includes(codeOf(e) ?? '')) throw await taken(name, to)
      if (codeOf(e) !== 'EXDEV') throw e
      // A bind mount on one device still answers EXDEV: copy instead, into a fresh empty folder.
      return moveAcross(fence, src, parent, to, await makeEmpty(name, to))
    } finally {
      await hold.close()
    }
    await landed(parent, to, (real) => rename(real, src))
    return to
  }
  return moveAcross(fence, src, parent, to, made, !acrossSeam(src) && info.dev === made.dev)
}

/**
 * A move with no card: one rename by the disk that never replaces (exclusiveRename.ts), a file or a folder alike, so
 * there is no moment with two names and nothing is copied or removed. Where the call refuses, the disk says why: a
 * name taken, the thing gone, or else a disk or computer that cannot make the one step (`IN_PLACE_ONLY`). A call
 * whose answer was lost but whose rename was made is read as made.
 */
async function moveInPlace(src: string, info: Stats, parent: string, to: string, name: string, bound?: RenameBinding & { says: (which: 'thing' | 'into') => string; forward?: true }): Promise<string> {
  if (info.isDirectory() && within(parent, src)) throw new FileRefused('outside', 'A folder cannot go inside itself.')
  if (acrossSeam(src)) throw new FileRefused('copy', IN_PLACE_ONLY)
  await writeSeams.beforeRename?.(to)
  // His Undo's, or a sampled forward change's own (`forward`): the process that renames checks what it names, so a
  // folder swapped in at that name is never renamed, and a file written between the sample and the rename is refused
  // with the sample, never moved under a receipt from before the write (Sol R8-S4).
  if (bound) {
    const done = await renameBound(src, to, bound)
    if (done === 'thing' || done === 'into') throw bound.forward ? writtenWhileMoved(src) : new Error(bound.says(done))
    if (done === 'gone') throw gone()
    if (done === 'taken') throw await taken(name, to)
    // A change of capitals this computer cannot make bound: a forward change keeps its press (`IN_PLACE_ONLY`, the
    // press-only refusal, so the card waits and auto-approve holds it: Sol R9-S6); his Undo's refusal stays.
    if (done === 'case') throw bound.forward ? new FileRefused('copy', IN_PLACE_ONLY) : new Error(CASE_UNSAFE(basename(src)))
    // A computer that cannot make the bound rename: a forward change keeps its press (as a disk without the one step
    // does); his Undo keeps the thing where it is.
    if (done === 'cannot') throw bound.forward ? new FileRefused('copy', IN_PLACE_ONLY) : new Error(UNCHECKABLE(basename(src)))
    // The writer's answer is the outcome: nothing reads the file after it to judge the write (Sol R9-S1). A later
    // read may only add a location line to the success (verbs.ts `placedAt`).
    await writeSeams.afterRename?.(to)
    return to
  }
  if (!(await renameExclusive(src, to))) {
    // A call whose answer was lost but whose rename was made is read as made: a read here only upgrades a refusal.
    const there = await lstat(to).catch(() => null)
    if (!there || there.ino !== info.ino || there.dev !== info.dev) {
      if (there) throw await taken(name, to)
      if (!(await lstat(src).catch(() => null))) throw gone()
      throw new FileRefused('copy', IN_PLACE_ONLY)
    }
  }
  await writeSeams.afterRename?.(to)
  return to
}

/** A folder moved as a copy (to another volume, or on Windows): copied into `to` (new, empty and held), checked, then the source removed. */
async function moveAcross(fence: WriteFence, src: string, parent: string, to: string, made: Stats, sameDisk = false): Promise<string> {
  const undo = removeIfSame(made)
  const where = sameDisk ? 'here' : 'to another disk'
  let tree: Awaited<ReturnType<typeof walk>>
  try {
    tree = await walk(src, 50_000)
    if (tree.bytes > FOLDER_ACROSS_MAX) throw new FileRefused('too-big', `This folder is over 2 GB, too big to move ${where}.`)
    if (tree.links.length) throw new FileRefused('link', `This folder holds a link, which cannot be moved ${where}.`)
    await fillFolder(tree, src, to)
    await landed(parent, to, undo)
  } catch (e) {
    await undo(to).catch(() => {})
    throw e
  }
  // The source is removed only where it still really is, and only while it holds just the files copied, each as it
  // was copied: a late write to a member, or a file added since, keeps the source whole, and the copy goes.
  if ((await admitPath(fence, src)) !== src) throw changed()
  await writeSeams.beforeRemove?.(src)
  const now = await walk(src, tree.files.length + tree.dirs.length + tree.links.length + 1).catch(() => null)
  if (!now || now.files.length !== tree.files.length || now.dirs.length !== tree.dirs.length || now.links.length || now.files.some((f) => !tree.seen.has(f) || !sameFile(now.seen.get(f)!, tree.seen.get(f)!))) {
    await undo(to).catch(() => {})
    throw writtenWhileMoved(src)
  }
  await rm(src, { recursive: true })
  return to
}

/** Copies a file or a whole folder to `<toDir>/<name>`, never over anything; links inside a folder are neither followed nor copied; the copy is checked whole (count and bytes, and sha256 per file of 64 MB or less) before it answers, and a copy that fails half way is removed. Returns the new path. */
export async function copyNoReplace(fence: WriteFence, from: string, toDir: string, name: string, opts: { signal?: AbortSignal; /** check every file's sha256, whatever its size: a move, which deletes the source after */ whole?: boolean } = {}): Promise<string> {
  checkName(name)
  const src = await admitPath(fence, from)
  const info = await lstat(src)
  const tree = info.isDirectory() ? await walk(src, 50_000) : null
  const { parent, to } = await targetOf(fence, toDir, name)
  if (!tree) {
    await copyOne(src, to, true, opts.signal, opts.whole).catch(async (e) => {
      throw codeOf(e) === 'EEXIST' ? await taken(name, to) : e
    })
    await landed(parent, to, removeIfSame(await lstat(to)))
    return to
  }
  const made = await makeEmpty(name, to)
  const undo = removeIfSame(made)
  await landed(parent, to, undo)
  try {
    await fillFolder(tree, src, to, opts.signal, opts.whole)
    await landed(parent, to, undo)
  } catch (e) {
    await undo(to).catch(() => {})
    throw e
  }
  return to
}

/** A file's version, for "is it still the one shown": its size, its change time and, for a file of 64 MB or less, its sha256. */
export async function versionOf(path: string): Promise<{ size: number; mtimeMs: number; sha256?: string }> {
  const { size, mtimeMs, ctimeMs, ino } = await stat(path)
  // A mapped or network drive: each hash is the whole file over the link again, so its version is its size and time.
  if (size > HASH_MAX || driveOf(path)) return { size, mtimeMs }
  // A file read in pieces asks once a piece: unchanged since its last hash, that hash is its version.
  const stamp = `${size}:${mtimeMs}:${ctimeMs}:${ino}`
  const was = hashed.get(path)
  if (was?.stamp === stamp) {
    hashed.delete(path)
    hashed.set(path, was)
    return { size, mtimeMs, sha256: was.sha256 }
  }
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  const sha256 = hash.digest('hex')
  hashed.delete(path)
  hashed.set(path, { stamp, sha256 })
  for (const key of hashed.keys()) {
    if (hashed.size <= HASHED_MOST) break
    hashed.delete(key)
  }
  return { size, mtimeMs, sha256 }
}

/** The last hash of each file lately versioned, by its size, times and file id: a hash is the whole file read again. */
const hashed = new Map<string, { stamp: string; sha256: string }>()
const HASHED_MOST = 256

type Version = Awaited<ReturnType<typeof versionOf>>
/** Whether two versions are one: by sha256 when both have it, else by size and time. */
export const sameVersion = (a: Version, b: Version): boolean => (a.sha256 && b.sha256 ? a.sha256 === b.sha256 : a.size === b.size && a.mtimeMs === b.mtimeMs)

// ── locks ─────────────────────────────────────────────────────────────

/** Each held key's last waiter: the next caller waits for it. */
const queues = new Map<string, Promise<void>>()

/** Runs `fn` with these keys held, one caller at a time per key (keys are `refKey`s; taken in sorted order so two callers never deadlock). In this process only. */
export async function withFileLocks<T>(keys: readonly string[], fn: () => Promise<T>): Promise<T> {
  const releases: (() => void)[] = []
  try {
    for (const key of [...new Set(keys)].sort()) {
      const before = queues.get(key) ?? Promise.resolve()
      let release!: () => void
      const mine = new Promise<void>((r) => (release = r))
      const tail = before.then(() => mine)
      queues.set(key, tail)
      releases.push(() => {
        release()
        if (queues.get(key) === tail) queues.delete(key)
      })
      await before
    }
    return await fn()
  } finally {
    for (const release of releases) release()
  }
}

/** Whether a key is held now (a save in flight): a rename answers "A thread is writing in this file" from it. */
export const fileLocked = (key: string): boolean => queues.has(key)

// ── the journal ───────────────────────────────────────────────────────

/**
 * A change whose answer was lost on the way back (the Windows VM's link dropped after the request went): what it did
 * is not known here. `runOp` keeps its row as `lost`, writer and all (Sol R10-S3): the same id reclaims it and runs
 * again, and the other side's own journal answers what the first did (docs/agents/work-files.md "The Windows VM's
 * verbs"); `replayed` and the delete door read a lost row as no answer.
 */
export class OpLost extends Error {}

const inFlight = new Map<string, Promise<unknown>>()
const failedRow = (e: unknown): string => JSON.stringify({ message: e instanceof Error ? e.message : String(e), code: e instanceof FileRefused ? e.code : undefined })
const kept = (result: string | null): Error => {
  const { message, code } = JSON.parse(result ?? '{}') as { message?: string; code?: RefusedCode }
  return code ? new FileRefused(code, message ?? '') : new Error(message)
}

/**
 * The journal behind operation ids (`work_files_ops`). `run` answers what `fn` answers and keeps it under
 * `op.id`; the same id again answers the kept result and does not call `fn` (a retry after a lost answer
 * does nothing twice). `fn` must answer something JSON holds: a later call gets it back through JSON
 * (undefined comes back as null). An id seen with another workspace, verb or refs is refused. A run that
 * threw is kept as failed with its sentence, and the same id again throws that sentence without running
 * (the caller mints a new id to try again), save an `OpLost`, whose row is kept as `lost` with its writer (the same
 * id asked again reclaims and runs it; the writer tag routes any recovery meanwhile: Sol R10-S3). While one is
 * running, the same id again waits for it in this process.
 */
export function runOp<T>(db: DatabaseSync, op: { id: string; workspaceId: string; verb: string; refs: unknown; /** the writer that takes this op (Sol R9-S3): the guest's helper, else this host's disk */ writer?: 'guest' }, fn: () => Promise<T>): Promise<T> {
  const refs = JSON.stringify(op.refs ?? null)
  // One statement decides who runs it: the caller whose row went in. The writer is recorded as the op starts, so a
  // recovery asks that writer's journal alone (vmVerbs.ts `writerOutcome`, Sol R9-S3). A row a lost answer left
  // (`lost`) is reclaimed by the same change and run again (Sol R10-S3).
  const reclaimed = Number(db.prepare(`UPDATE work_files_ops SET state = 'running', at = ? WHERE id = ? AND state = 'lost' AND workspace_id = ? AND verb = ? AND refs = ?`).run(Date.now(), op.id, op.workspaceId, op.verb, refs).changes) === 1
  const mine = reclaimed || Number(db.prepare(`INSERT INTO work_files_ops (id, workspace_id, verb, refs, state, at, writer) VALUES (?, ?, ?, ?, 'running', ?, ?) ON CONFLICT (id) DO NOTHING`).run(op.id, op.workspaceId, op.verb, refs, Date.now(), op.writer ?? null).changes) === 1
  if (!mine) {
    const row = db.prepare(`SELECT workspace_id, verb, refs, state, result FROM work_files_ops WHERE id = ?`).get(op.id) as { workspace_id: string; verb: string; refs: string; state: string; result: string | null }
    if (row.workspace_id !== op.workspaceId || row.verb !== op.verb || row.refs !== refs) return Promise.reject(new Error('That operation id was used for another change.'))
    if (row.state === 'done') return Promise.resolve(JSON.parse(row.result ?? 'null') as T)
    if (row.state === 'failed') return Promise.reject(kept(row.result))
    return (inFlight.get(op.id) as Promise<T> | undefined) ?? Promise.reject(new FileRefused('busy', 'This change is still under way.'))
  }
  // `fn` starts on the next tick, so the run is in the map before anything of it can finish.
  const run = Promise.resolve()
    .then(fn)
    .then(
      (value) => {
        db.prepare(`UPDATE work_files_ops SET state = 'done', result = ? WHERE id = ?`).run(JSON.stringify(value ?? null), op.id)
        return value
      },
      (e: unknown) => {
        // A lost answer keeps its row, state `lost`, writer and all: the same id reclaims it, and until then a
        // recovery still knows which writer's journal to ask (Sol R10-S3).
        if (e instanceof OpLost) db.prepare(`UPDATE work_files_ops SET state = 'lost' WHERE id = ? AND state = 'running'`).run(op.id)
        else db.prepare(`UPDATE work_files_ops SET state = 'failed', result = ? WHERE id = ?`).run(failedRow(e), op.id)
        throw e
      }
    )
    .finally(() => inFlight.delete(op.id))
  inFlight.set(op.id, run)
  return run
}

/** Whether an operation id was run here before, in any state: a press sent again is asked of its journal, not anew. */
export const opKnown = (db: DatabaseSync, id: string): boolean => !!db.prepare(`SELECT 1 FROM work_files_ops WHERE id = ?`).get(id)

/**
 * A done op's answer, told again later: an upload's begin learns at its commit that its file landed, so the same op
 * sent again (the commit's answer was lost, even across a restart) answers that instead of a fresh upload (upload.ts).
 */
export function amendOp(db: DatabaseSync, id: string, result: unknown): void {
  db.prepare(`UPDATE work_files_ops SET result = ? WHERE id = ? AND state = 'done'`).run(JSON.stringify(result ?? null), id)
}

/** At boot: rows left `running` by a process that died are marked failed ("The app stopped before this finished."). Returns how many. */
export function settleOps(db: DatabaseSync): number {
  return Number(db.prepare(`UPDATE work_files_ops SET state = 'failed', result = ? WHERE state = 'running'`).run(failedRow(new Error('The app stopped before this finished.'))).changes)
}

/** Drops rows older than a week. */
export function pruneOps(db: DatabaseSync, now = Date.now()): number {
  return Number(db.prepare(`DELETE FROM work_files_ops WHERE at < ? AND state != 'running'`).run(now - WEEK).changes)
}
