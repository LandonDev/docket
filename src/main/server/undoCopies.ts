import { constants } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, readdir, readFile, readlink, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

/**
 * Undo never destroys the only copy of a file. Before it changes anything, all that stands where it will write or
 * remove is copied, as it is on disk right then, into a folder of its own in Docket's data folder, under the paths it
 * had. A copy that cannot be made whole stops the Undo with nothing changed. This holds whatever Undo's plan is wrong
 * about: it asks nobody whose a file is. The person's alone to read (a `.env` may be among them).
 */

/** What one Undo may copy. Past either it is refused, with nothing changed: a file is never left out in silence. */
export const UNDO_MAX_BYTES = 1024 ** 3
export const UNDO_MAX_FILES = 20_000
/** How long copies are kept, and how much all of them may take: past it the oldest go first, never the newest. */
export const KEEP_MS = 30 * 24 * 60 * 60_000
export const KEEP_BYTES = 5 * 1024 ** 3

/** A path Undo will change. `git`: git puts it back, which clears a file or a link that stands where a folder above it was; else the write goes through a link. */
export interface UndoChange { relative: string; git: boolean }
/** Bytes that stand nowhere in the project and go with the Undo: the file or folder at `from`, kept under `relative`. */
export interface UndoHeld { relative: string; from: string }
interface Item { kind: 'file' | 'folder' | 'link'; from: string; bytes: number }
type Limits = { bytes: number; files: number }

const there = (path: string) =>
  lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null
    throw error
  })

class Items {
  readonly all = new Map<string, Item>()
  private bytes = 0
  constructor(private readonly root: string, private readonly limits: Limits) {}

  private add(to: string, item: Item): void {
    if (this.all.has(to)) return
    this.all.set(to, item)
    this.bytes += item.bytes
    if (this.bytes > this.limits.bytes || this.all.size > this.limits.files) throw new Error('there is too much to copy')
  }

  /** What stands at `relative`, a folder with all in it. */
  async take(relative: string, meta = null as Awaited<ReturnType<typeof there>>, from = join(this.root, relative)): Promise<void> {
    meta ??= await there(from)
    if (!meta) return
    if (meta.isSymbolicLink()) return this.add(relative, { kind: 'link', from, bytes: 0 })
    if (meta.isFile()) return this.add(relative, { kind: 'file', from, bytes: meta.size })
    if (!meta.isDirectory()) throw new Error(`${relative} is neither a file nor a folder`)
    this.add(relative, { kind: 'folder', from, bytes: 0 })
    for (const name of await readdir(from)) await this.take(`${relative}/${name}`, null, join(from, name))
  }

  async change(change: UndoChange | UndoHeld): Promise<void> {
    if ('from' in change) return this.take(change.relative, null, change.from)
    const { relative, git } = change
    const parts = relative.split('/')
    for (let i = 1; i < parts.length; i++) {
      const above = parts.slice(0, i).join('/')
      const meta = await there(join(this.root, above))
      if (!meta) return
      if (!meta.isDirectory() && (git || !meta.isSymbolicLink())) return this.take(above, meta)
    }
    const meta = await there(join(this.root, relative))
    await this.take(relative, meta)
    // Undo writes through a link, into the file it leads to.
    if (git || !meta?.isSymbolicLink()) return
    const led = await stat(join(this.root, relative)).catch(() => null)
    if (led?.isFile()) this.add(`${relative} (the file it leads to)`, { kind: 'file', from: join(this.root, relative), bytes: led.size })
  }
}

const two = (n: number): string => String(n).padStart(2, '0')
/** `2026-12-24 21.58.03 my-app`: sorts by time, and names the project. */
function nameOf(root: string, at: number): string {
  const d = new Date(at)
  const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
  return `${day} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())} ${basename(root).replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 60)}`
}

async function newFolder(base: string, name: string): Promise<string> {
  await mkdir(base, { recursive: true, mode: 0o700 })
  for (let n = 1; ; n++) {
    const folder = join(base, n === 1 ? name : `${name} ${n}`)
    try {
      await mkdir(folder, { mode: 0o700 })
      return folder
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

async function copy(item: Item, to: string): Promise<void> {
  if (item.kind === 'folder') return void (await mkdir(to, { recursive: true, mode: 0o700 }))
  await mkdir(dirname(to), { recursive: true, mode: 0o700 })
  if (item.kind === 'link') return symlink(await readlink(item.from), to)
  await copyFile(item.from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
  const was = await stat(item.from)
  if ((await stat(to)).size !== was.size) throw new Error('it changed while it was copied')
  await chmod(to, 0o600 | (was.mode & 0o100))
  await utimes(to, was.atime, was.mtime)
}

/** Copies all that `changes` will write over or remove; the folder it is in, or null when nothing stands there. Throws, with nothing left behind, when any of it could not be copied. */
export async function keepBeforeUndo(base: string, root: string, changes: readonly (UndoChange | UndoHeld)[], limits: Limits = { bytes: UNDO_MAX_BYTES, files: UNDO_MAX_FILES }, now = Date.now()): Promise<string | null> {
  let folder: string | null = null
  try {
    const items = new Items(root, limits)
    for (const change of changes) await items.change(change)
    if (items.all.size === 0) return null
    folder = await newFolder(base, nameOf(root, now))
    let bytes = 0
    for (const [relative, item] of items.all) {
      await copy(item, join(folder, relative))
      bytes += item.bytes
    }
    await writeFile(`${folder}.json`, JSON.stringify({ at: now, bytes, root }), { mode: 0o600 })
    return folder
  } catch (error) {
    if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {})
    throw new Error(`Undo keeps a copy first, and that failed in ${basename(root)}, so nothing there was changed (${error instanceof Error ? error.message : String(error)})`)
  }
}

/** Adds bytes that stand nowhere else to the copies an Undo has made (`kept`), or makes a folder for them. */
export async function keepMore(base: string, root: string, kept: string | null, held: readonly UndoHeld[]): Promise<string | null> {
  if (!kept) return keepBeforeUndo(base, root, held)
  const items = new Items(root, { bytes: UNDO_MAX_BYTES, files: UNDO_MAX_FILES })
  for (const one of held) await items.change(one)
  for (const [relative, item] of items.all) await copy(item, join(kept, relative))
  return kept
}

/** Drops copies older than KEEP_MS, then the oldest past KEEP_BYTES; the newest stays whatever its size. */
export async function sweepUndoCopies(base: string, limits = { ms: KEEP_MS, bytes: KEEP_BYTES }, now = Date.now()): Promise<void> {
  const folders = await readdir(base, { withFileTypes: true }).catch(() => [])
  const kept = await Promise.all(
    folders.filter((entry) => entry.isDirectory()).map(async ({ name }) => {
      const path = join(base, name)
      const note = await readFile(`${path}.json`, 'utf8').then((text) => JSON.parse(text) as { at?: number; bytes?: number }).catch(() => null)
      return { path, at: note?.at ?? (await stat(path).then((meta) => meta.mtimeMs, () => now)), bytes: note?.bytes ?? 0 }
    })
  )
  let total = 0
  for (const [i, { path, at, bytes }] of kept.sort((a, b) => b.at - a.at).entries()) {
    total += bytes
    if (now - at <= limits.ms && (i === 0 || total <= limits.bytes)) continue
    await rm(path, { recursive: true, force: true }).catch(() => {})
    await rm(`${path}.json`, { force: true }).catch(() => {})
  }
}
