import { createHash } from 'node:crypto'
import { constants, createReadStream, type Stats } from 'node:fs'
import { chmod, copyFile, link, lstat, mkdir, open, readdir, readlink, rename, rm, symlink, unlink, utimes } from 'node:fs/promises'
import { basename, join, sep } from 'node:path'
import type { FarEntry, ServerStream } from '@shared/servers/service'
import { ServersError } from '@shared/servers/words'
import { badOnWindows, EMPTY, guard, readTar, writeTar, type Entry, type Item } from '../../servers/files/tar'
import type { FileJudge } from './files'
import { Receiver, Sender, WELL } from './pipes'

/**
 * A folder of this computer, listed, given and taken as one tar stream (docs/agents/servers.md "The private
 * protocol"). What comes is a server's word: tar.ts judges every entry, links are made last, and it is all written
 * into a part beside the place, which holds no link when the writing starts, so nothing is written through one. On a disk
 * that takes `A` and `a` for one name, a link never takes the place of a folder that was written into.
 */

const NOFOLLOW = process.platform === 'win32' ? 0 : constants.O_NOFOLLOW
const WINDOWS = process.platform === 'win32'
/** The rights a server is told. Windows has none of this kind, and Node makes up 0666: a folder nobody opens, and a file everybody writes. */
export const rightsOf = (folder: boolean, mode: number, windows = WINDOWS): number => (windows ? (folder ? 0o755 : 0o644) : mode & 0o7777)

export async function exists(path: string): Promise<Stats | null> {
  try {
    return await lstat(path)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}
export async function hashFile(path: string): Promise<string> {
  const count = createHash('sha256')
  for await (const b of createReadStream(path, { flags: constants.O_RDONLY | NOFOLLOW, highWaterMark: 1024 * 1024 } as never)) count.update(b as Buffer)
  return count.digest('hex')
}

/** Everything under a folder, a folder before what is in it, no link followed. One he may not give away is told as `why`, and not gone into. */
async function* walk(root: string, judge?: FileJudge): AsyncGenerator<FarEntry & { real: string }> {
  const left = ['']
  for (let at = left.shift(); at !== undefined; at = left.shift()) {
    const names = (await readdir(join(root, at))).sort()
    for (const name of names) {
      const path = at ? `${at}/${name}` : name
      const real = join(root, path)
      const s = await exists(real)
      if (!s) continue
      let why: string | undefined
      try {
        judge?.entry(real)
      } catch {
        why = 'a key, a sign-in or the app’s own data'
      }
      const kind = why ? 'other' : s.isFile() ? 'file' : s.isDirectory() ? 'folder' : s.isSymbolicLink() ? 'link' : 'other'
      yield { path, real, kind, size: kind === 'file' ? s.size : 0, modifiedAt: Math.floor(s.mtimeMs), mode: rightsOf(kind === 'folder', s.mode), ...(kind === 'link' ? { target: await readlink(real) } : {}), ...(why ? { why } : {}) }
      if (kind === 'folder') left.push(path)
    }
  }
}

/** One JSON line an entry. */
export async function listTo(root: string, stream: ServerStream, o: { hash: boolean; judge: FileJudge }): Promise<void> {
  const out = new Sender(stream)
  let held = ''
  for await (const { real, ...e } of walk(root, o.judge)) {
    held += `${JSON.stringify(o.hash && e.kind === 'file' ? { ...e, hash: await hashFile(real) } : e)}\n`
    if (held.length < 64 * 1024) continue
    if (!(await out.send(Buffer.from(held)))) return
    held = ''
  }
  if (held && !(await out.send(Buffer.from(held)))) return
  await out.end()
}

/** A file's bytes, exactly as many as its entry says: one that shrank ends the stream, one that grew is given as it was. */
async function* fileBytes(real: string, size: number): AsyncGenerator<Buffer> {
  const h = await open(real, constants.O_RDONLY | NOFOLLOW)
  try {
    for (let at = 0; at < size; ) {
      const { bytesRead, buffer } = await h.read(Buffer.allocUnsafe(Math.min(256 * 1024, size - at)), 0, Math.min(256 * 1024, size - at), at)
      if (!bytesRead) throw new ServersError('changed-since', { what: basename(real), on: 'this computer' })
      yield buffer.subarray(0, bytesRead)
      at += bytesRead
    }
  } finally {
    await h.close()
  }
}

export async function giveFolder(root: string, stream: ServerStream, o: { only: boolean; judge: FileJudge }): Promise<void> {
  if (!(await lstat(root)).isDirectory()) throw new ServersError('failed', { what: basename(root), detail: 'it is no folder' })
  let only: Set<string> | null = null
  let out: Sender
  if (o.only) {
    let sender: Sender | null = null
    const wanted = new Receiver(stream, 0, (f) => sender?.heard(f))
    const names: Buffer[] = []
    for await (const b of wanted.bytes()) names.push(b)
    only = new Set(Buffer.concat(names).toString('utf8').split('\0').filter(Boolean))
    out = sender = new Sender(stream, 0, false)
  } else out = new Sender(stream)
  const items = async function* (): AsyncGenerator<Item> {
    for await (const e of walk(root, o.judge)) {
      if (e.kind === 'other' || (only && !only.has(e.path))) continue
      const entry: Entry = { path: e.path, kind: e.kind, size: e.size, mode: e.mode, modifiedAt: e.modifiedAt, ...(e.target === undefined ? {} : { target: e.target }) }
      yield { entry, body: e.kind === 'file' ? fileBytes(e.real, e.size) : EMPTY }
    }
  }
  for await (const b of writeTar(items())) if (!(await out.send(b))) return
  await out.end()
}

/** The part is opened again for a copy that goes on: closed folders are opened, and every link in it goes, since all of them come again. */
async function openPart(part: string): Promise<void> {
  const s = await exists(part)
  if (s && !s.isDirectory()) throw new ServersError('changed-since', { what: basename(part), on: 'this computer' })
  if (!s) return void (await mkdir(part, { mode: 0o700 }))
  for await (const e of openWalk(part)) if (e.kind === 'link') await unlink(e.real)
}
/** `walk` over a part, each folder opened to its owner before it is read. */
async function* openWalk(root: string): AsyncGenerator<{ real: string; kind: 'link' | 'folder' | 'other' }> {
  const left = [root]
  for (let at = left.shift(); at !== undefined; at = left.shift()) {
    await chmod(at, 0o700)
    for (const d of await readdir(at, { withFileTypes: true })) {
      const real = join(at, d.name)
      yield { real, kind: d.isSymbolicLink() ? 'link' : d.isDirectory() ? 'folder' : 'other' }
      if (d.isDirectory()) left.push(real)
    }
  }
}
export async function dropPart(part: string): Promise<void> {
  const s = await exists(part)
  if (!s) return
  if (s.isDirectory()) for await (const _ of openWalk(part)) void _
  await rm(part, { recursive: true, force: true })
}

export async function takeFolder(real: string, part: string, stream: ServerStream, o: { replace: boolean; judge: FileJudge }): Promise<void> {
  if (!o.replace && (await exists(real))) throw new ServersError('exists', { what: basename(real) })
  await openPart(part)
  const from = new Receiver(stream)
  const folders: { at: string; entry: Entry }[] = []
  const made = new Set<string>([part])
  /** the folders themselves, whatever they are called */
  const stand = new Set<string>()
  /** the files and links of this pass: one from an earlier pass is written again */
  const wrote = new Set<string>()
  const idOf = (s: Stats): string => `${s.dev}:${s.ino}`
  const folder = async (at: string): Promise<void> => {
    if (made.has(at)) return
    await folder(at.slice(0, at.lastIndexOf(sep)))
    const s = await exists(at)
    if (s && !s.isDirectory()) await rm(at)
    if (!s?.isDirectory()) await mkdir(at, { mode: 0o700 })
    stand.add(idOf(await lstat(at)))
    made.add(at)
  }
  for await (const { entry, body } of guard(readTar(from.bytes(), () => {}), { hashes: new Map(), left: [] })) {
    if (WINDOWS && entry.path.split('/').some(badOnWindows)) throw new ServersError('failed', { what: entry.path, detail: 'Windows allows no such name' })
    const at = join(part, ...entry.path.split('/'))
    // judged by where it will stand
    o.judge.entry(join(real, ...entry.path.split('/')))
    if (entry.kind === 'folder') {
      await folder(at)
      folders.push({ at, entry })
      continue
    }
    await folder(at.slice(0, at.lastIndexOf(sep)))
    const was = await exists(at)
    // on a disk that takes `A` and `a` for one name the second would take the first's place, and nobody would hear of it
    // and on a try after that one, the first lies there from the earlier pass, under its own name
    if (was && (stand.has(idOf(was)) || wrote.has(idOf(was)) || !(await namedSo(at, entry.path.split('/').at(-1)!)))) throw new ServersError('failed', { what: entry.path, detail: 'two names in the folder are one on this disk' })
    if (was) await rm(at, { force: true, recursive: true })
    if (entry.kind === 'link') await symlink(entry.target!, at)
    else if (entry.kind === 'hard') {
      const first = join(part, ...entry.target!.split('/'))
      await link(first, at).catch(() => copyFile(first, at, constants.COPYFILE_EXCL))
    } else {
      const h = await open(at, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, 0o600)
      try {
        for await (const b of body) await h.write(b)
        await h.chmod(entry.mode)
        await h.utimes(entry.modifiedAt / 1000, entry.modifiedAt / 1000)
      } finally {
        await h.close()
      }
    }
    wrote.add(idOf(await lstat(at)))
  }
  // the deepest first: a folder may be closed to writing
  for (const f of folders.reverse()) {
    await chmod(f.at, f.entry.mode)
    await utimes(f.at, f.entry.modifiedAt / 1000, f.entry.modifiedAt / 1000)
  }
  const there = await exists(real)
  if (!there) {
    await rename(part, real)
    const { found } = from.last!
    if (found) {
      await chmod(real, found.mode & 0o777).catch(() => undefined)
      await utimes(real, found.modifiedAt / 1000, found.modifiedAt / 1000).catch(() => undefined)
    }
  } else if (!o.replace) throw new ServersError('exists', { what: basename(real) })
  else {
    // looked at whole first, so nothing is moved when something cannot be
    await joinInto(part, real, false)
    await joinInto(part, real, true)
    await dropPart(part)
  }
  stream.send(WELL)
}

/** Whether what stands there has this very name, not one this disk takes for it. An accent may be written two ways: some disks change it. */
async function namedSo(at: string, name: string): Promise<boolean> {
  return (await readdir(join(at, '..'))).some((n) => n.normalize() === name.normalize())
}

/** Moves what a part holds into the folder that stands there, file by file, each in one step; the rest of that folder stays. Through no link. */
async function joinInto(from: string, to: string, go: boolean): Promise<void> {
  const top = await lstat(to)
  if (!top.isDirectory()) throw new ServersError('failed', { what: to, detail: 'it is no folder there' })
  for (const d of await readdir(from, { withFileTypes: true })) {
    const [a, b] = [join(from, d.name), join(to, d.name)]
    const there = await exists(b)
    if (d.isDirectory() && there?.isDirectory()) await joinInto(a, b, go)
    else if (there && (d.isDirectory() || there.isDirectory())) throw new ServersError('failed', { what: b, detail: there.isDirectory() ? 'it is a folder there' : 'it is no folder there' })
    else if (go) await rename(a, b)
  }
}
