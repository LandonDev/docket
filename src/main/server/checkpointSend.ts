import { createHash } from 'node:crypto'
import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import { dirname, join, relative as relativePath, sep } from 'node:path'
import type { GitChangedFile } from '@shared/contract-fsgit'
import { APP_DIR } from './appDir'

/**
 * What stood in a checkout at a send, for Undo's one rule: a file is removed only when it is known that it was not
 * there then. git's list names what was changed or new; the rest it leaves out by name is noted here (`namesLeftOut`),
 * so that a file it lists as new at a turn's end can be told from one it had left out. A path that was not there may
 * still hold the person's file, moved, even one a tool made in the turn: so the file must be younger than the send as
 * well (where the disk says), or the agent's own, or hold bytes the commit of the send has. One moved by a copy is
 * young: so it must not have the size of an ignored file that is gone since either (`sizesOf`). checkpoint.ts `owners` puts the questions; every doubt reads as "it was there".
 */

/** Past this many names nothing is known of the rest, so nothing is removed. */
const MAX_NAMES = 20_000
/** A plain folder has no git to name its files: past this many it is not walked to the end. */
const MAX_WALK = 5_000

/** One spelling for a disk that has several for one file. */
const fold = (path: string): string => path.normalize('NFC').toLowerCase()

/** git names a path from its repository's top; the project may be a folder below it. `''` at the top. */
async function prefixOf(root: string): Promise<string> {
  const from = await realpath(root)
  for (let at = from; ; at = dirname(at)) {
    if (await lstat(join(at, '.git')).then(() => true, () => false)) return at === from ? '' : `${relativePath(at, from).split(sep).join('/')}/`
    if (dirname(at) === at) return ''
  }
}

/** git's listing as the project names its files: git names them from the repository's top, and what is changed beside a
 *  project below it is none of the project's. An ignored folder that holds the project itself is `/`: all of it. */
export async function inProject<T extends { files: GitChangedFile[]; ignored?: string[] }>(root: string, index: T): Promise<T> {
  const prefix = await prefixOf(root)
  if (!prefix) return index
  const files = index.files.flatMap((file) => {
    const relative = file.relative.startsWith(prefix) ? file.relative.slice(prefix.length) : ''
    return relative ? [{ ...file, relative, path: join(root, relative) }] : []
  })
  const ignored = index.ignored?.flatMap((name) => (prefix.startsWith(name) ? ['/'] : name.startsWith(prefix) ? [name.slice(prefix.length)] : []))
  return { ...index, files, ...(ignored ? { ignored } : {}) }
}

/** `names` of files we hold no bytes of (the ignored, a repository inside, folders with a closing `/`), or nothing past MAX_NAMES. */
export const namesLeftOut = (names: readonly string[]): string[] | undefined => (names.length > MAX_NAMES ? undefined : [...names])

/** Every file under a folder of no repository; undefined past MAX_WALK or where a folder does not answer. */
export async function namesIn(root: string): Promise<string[] | undefined> {
  const names: string[] = []
  const folders = ['']
  let seen = 0
  try {
    for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
      for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
        if (++seen > MAX_WALK) return undefined
        const name = `${folder}${entry.name}`
        if (entry.isDirectory()) folders.push(`${name}/`)
        else names.push(name)
        // What a link leads to is not walked, so nothing below it is known.
        if (entry.isSymbolicLink()) names.push(`${name}/`)
      }
    }
    return names
  } catch {
    return undefined
  }
}

const folded = new WeakMap<readonly string[], ReadonlySet<string>>()
function foldedSet(names: readonly string[]): ReadonlySet<string> {
  const set = folded.get(names) ?? new Set(names.map(fold))
  folded.set(names, set)
  return set
}

/** Whether a path is one of `names`, or below one that is a folder, or where no list of ours looks: the app's own
 *  folder, and a repository or a submodule inside this one. */
export function leftOutBy(root: string, names: readonly string[]): (relative: string) => Promise<boolean> {
  const has = (path: string): boolean => foldedSet(names).has(path)
  const inner = new Map<string, Promise<boolean>>()
  return async (relative) => {
    const path = fold(relative)
    if (has('/') || has(path) || has(`${path}/`)) return true
    const parts = relative.split('/')
    if (parts.includes(APP_DIR)) return true
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join('/')
      if (has(`${fold(folder)}/`)) return true
      const git = join(root, folder, '.git')
      if (!inner.has(git)) inner.set(git, lstat(git).then(() => true, (error: NodeJS.ErrnoException) => error.code !== 'ENOENT' && error.code !== 'ENOTDIR'))
      if (await inner.get(git)) return true
    }
    return false
  }
}

/** A file as it stands: what tells whether it was somewhere before the send, whatever it is called now. */
export interface Seen {
  ino: number
  size: number
  /** When its bytes were written, and when the file came to be: a move keeps both. `born` is 0 where the disk does not say. */
  written: number
  born: number
  /** Its bytes as git names them, where they were read. */
  blob?: string
}

/** The bytes git is asked about; a larger file is one git may not hold. */
const MAX_BLOB = 1024 * 1024

/** The bytes at `path` as git names them; undefined when too large or not to be read. */
export async function blobAt(path: string): Promise<string | undefined> {
  const meta = await lstat(path).catch(() => null)
  const bytes = meta?.isFile() && meta.size <= MAX_BLOB ? await readFile(path).catch(() => null) : null
  return bytes ? createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex') : undefined
}

/** The file at `path`; null when there is none. A folder, as any other failure, throws. */
export async function seenAt(path: string): Promise<Seen | null> {
  const meta = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
    throw error
  })
  if (meta?.isDirectory()) throw new Error('a folder')
  return meta && { ino: meta.ino, size: meta.size, written: meta.mtimeMs, born: meta.birthtimeMs }
}

/** Whether a file came to be after `at`: a time still to come is no answer, nor is one the disk makes up (`keepsBirths`). */
export const bornSince = (file: Seen, at: number): boolean => file.born >= at && file.born <= Date.now() + 1_000

/** Whether the disk under `root` says when a file came to be. One that does not answers 0, or the last change. */
export const keepsBirths = (root: string): Promise<boolean> => lstat(root).then((top) => top.birthtimeMs > 0 && top.birthtimeMs !== top.ctimeMs, () => false)

/** Ignored files whose size a send notes. */
const MAX_SIZED = 500

/** The sizes of the single files among `names`, of the first MAX_SIZED that no compiler made. An empty one has nothing to lose. */
export async function sizesOf(root: string, names: readonly string[]): Promise<Record<string, number>> {
  const single = names.filter((name) => !/(?:\/|\.(?:pyc|pyo|class|o|obj))$/.test(name)).slice(0, MAX_SIZED)
  const sizes = await Promise.all(single.map((name) => lstat(join(root, name)).then((meta) => (meta.isFile() ? meta.size : 0), () => 0)))
  return Object.fromEntries(single.map((name, i) => [name, sizes[i]!] as const).filter(([, size]) => size))
}

/** Whether anything about the file changed since `at`. */
export const changedAfter = (path: string, at: number): Promise<boolean> => lstat(path).then((meta) => meta.ctimeMs >= at, () => false)

const MAX_HASHED = 8 * 1024 * 1024
const hashOf = async (path: string): Promise<string> => createHash('sha1').update(await readFile(path)).digest('hex')

/** A file as a turn left it: what a later send tells the person's own change by. The hash is for one the turn itself
 *  may have written (changed since `at`), where a mere touch must not pass for a change of the person's. */
export async function markOf(path: string, at: number): Promise<string> {
  const meta = await lstat(path).catch(() => null)
  if (!meta) return ''
  const stamp = [meta.ino, meta.size, meta.mtimeMs, meta.ctimeMs].join(':')
  const written = meta.isFile() && meta.size <= MAX_HASHED && Math.max(meta.mtimeMs, meta.ctimeMs) >= at
  return written ? `${stamp} ${await hashOf(path).catch(() => '')}` : stamp
}

/** What a move leaves as it was: which file it is, by its number, its size and when its bytes were written, since some
 *  disks give numbers too large to tell apart. '' where there was nothing. */
export const sameFile = (of: Seen | string | undefined): string => (typeof of === 'object' ? [of.ino, of.size, of.written] : (of ?? '').split(':').slice(0, 3)).join(':')

/** The mark of a file that is as `mark` says, untouched or touched with the same bytes: its hash goes on from turn to
 *  turn, so new times alone (a stash and its pop) never make a file the person's. Null when it is not. */
export async function sameMark(path: string, mark: string): Promise<string | null> {
  const now = await markOf(path, Infinity)
  const [stamp, hash] = mark.split(' ')
  if (now === stamp) return mark
  return now && hash && (await hashOf(path).catch(() => null)) === hash ? `${now} ${hash}` : null
}
