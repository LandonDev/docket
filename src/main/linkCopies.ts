import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, open, readFile, readdir, realpath, rename, rm, stat, statfs, utimes, writeFile, type FileHandle } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { freeName, safeFileName } from '@shared/fileName'
import { folderOpens, systemOpens } from '@shared/linkOpens'

/**
 * This computer's copies of what a thread's links name on his other computers, and the one way a link opens a file here
 * (docs/agents/several-computers.md "A link in a thread opens where he sits"). The window reads the bytes over its own
 * lanes and hands them on part by part; main names, writes and opens. Copies lie in Downloads/Docket under the name the
 * thing has there. `linked-copies.json` in the app's data says which copy is of what: the same version is used again, a
 * newer one takes its place, and a copy he changed is never written over.
 */

/** What a copy is of: the computer, the path there and its version (a file's size and time, a folder's digest). */
export type CopyOf = { host: string; path: string; version: string }
export type CopyBegin = CopyOf & { name: string; folder: boolean; bytes: number }

type Kept = { version: string; at: string; stamp: string }

/** A copy under way: a folder of its own beside the finished ones, so nothing half written wears the real name. */
const PART = '.docket-copy-'
const INDEX_MOST = 2000

export type CopyDeps = {
  /** Downloads/Docket */
  root(): string
  /** the record's file, in the app's data */
  index: string
  /** answers '' once the system took the file, else why not */
  open(path: string): Promise<string>
  reveal(path: string): void
}

export function linkCopies(deps: CopyDeps) {
  type Going = { of: CopyBegin; at: string; name: string; files: Map<string, FileHandle>; unwatch?: () => void }
  const going = new Map<string, Going>()
  const goingOf = (id: unknown): Going => {
    const one = typeof id === 'string' ? going.get(id) : undefined
    if (!one) throw new Error('that copy is not open')
    return one
  }

  const keyOf = (of: CopyOf): string => `${of.host}\n${of.path}`
  const readIndex = async (): Promise<Record<string, Kept>> => {
    try {
      const said: unknown = JSON.parse(await readFile(deps.index, 'utf8'))
      return said && typeof said === 'object' ? (said as Record<string, Kept>) : {}
    } catch {
      return {}
    }
  }
  let writing: Promise<unknown> = Promise.resolve()
  const record = (of: CopyOf, kept: Kept): Promise<unknown> =>
    (writing = writing.catch(() => undefined).then(async () => {
      const { [keyOf(of)]: _old, ...rest } = await readIndex()
      const rows = Object.entries(rest).slice(1 - INDEX_MOST)
      await writeFile(deps.index, JSON.stringify(Object.fromEntries([...rows, [keyOf(of), kept]])))
    }))

  /** A name of the tree as a path under `at`: each part made safe, none able to climb out. */
  const inside = (at: string, relative: string): string => {
    const parts = relative.split('/').filter(Boolean)
    if (!parts.length || parts.length > 200 || parts.some((p) => p === '.' || p === '..')) throw new Error('that name is not one')
    return join(at, ...parts.map(dotName))
  }

  const end = async (id: unknown, keep: boolean): Promise<string | null> => {
    const one = goingOf(id)
    going.delete(id as string)
    one.unwatch?.()
    await Promise.all([...one.files.values()].map((f) => f.close()))
    const made = join(one.at, one.name)
    try {
      if (!keep) return null
      if (one.of.folder) await mkdir(made, { recursive: true })
      const root = deps.root()
      const old = (await readIndex())[keyOf(one.of)]
      // The older copy of the same thing gives way while it is as it was made; one he changed stays, and this one takes a number.
      if (old && old.at.startsWith(root + sep) && existsSync(old.at) && (await stampOf(old.at)) === old.stamp) await rm(old.at, { recursive: true, force: true })
      const at = join(root, freeName(one.name, (name) => existsSync(join(root, name))))
      await rename(made, at)
      await record(one.of, { version: one.of.version, at, stamp: await stampOf(at) })
      return at
    } finally {
      await rm(one.at, { recursive: true, force: true })
    }
  }

  return {
    /** The copy made of this same version, while it is still here (his own changes to it are kept). */
    async kept(of: CopyOf): Promise<string | null> {
      const had = (await readIndex())[keyOf(of)]
      return had && had.version === of.version && existsSync(had.at) ? had.at : null
    },
    async begin(of: CopyBegin, watch?: (gone: () => void) => () => void): Promise<string> {
      const root = deps.root()
      await mkdir(root, { recursive: true })
      const disk = await statfs(root).catch(() => null)
      if (disk && disk.bavail * disk.bsize < of.bytes) throw new Error('This computer has too little free space for it.')
      const id = randomUUID()
      const at = join(root, `${PART}${id.slice(0, 8)}`)
      await mkdir(at)
      const one: Going = { of, at, name: dotName(of.name), files: new Map() }
      going.set(id, one)
      one.unwatch = watch?.(() => void end(id, false).catch(() => undefined))
      return id
    },
    async folder(id: unknown, relative: string): Promise<void> {
      const one = goingOf(id)
      await mkdir(inside(join(one.at, one.name), relative), { recursive: true })
    },
    /** The next bytes of a file (`relative` is '' for a lone file); `mtimeMs` with the last of them, and the file takes that time. */
    async part(id: unknown, relative: string, bytes: Uint8Array, mtimeMs?: number): Promise<void> {
      const one = goingOf(id)
      const path = relative ? inside(join(one.at, one.name), relative) : join(one.at, one.name)
      let file = one.files.get(path)
      if (!file) {
        if (relative) await mkdir(join(path, '..'), { recursive: true })
        // Never with a run bit, whatever the original wore; `wx`: two names the disk folds into one never share a file.
        one.files.set(path, (file = await open(path, 'wx', 0o644)))
      }
      for (let at = 0; at < bytes.byteLength; ) {
        const { bytesWritten } = await file.write(bytes, at, bytes.byteLength - at)
        if (bytesWritten <= 0) throw new Error('the disk took no more of the file')
        at += bytesWritten
      }
      if (mtimeMs === undefined) return
      one.files.delete(path)
      await file.close()
      await utimes(path, mtimeMs / 1000, mtimeMs / 1000)
    },
    end,
    /**
     * Opens a thing of this computer: a document in the system's app, a folder in the file manager. Anything else (an app,
     * a script, a shortcut, a kind not known) is pointed at in its folder, and so is a name that stands for another file.
     */
    async open(path: string): Promise<'opened' | 'shown'> {
      const real = await realpath(path)
      const facts = await stat(real)
      const may = facts.isDirectory() ? folderOpens(path) && folderOpens(real) && !existsSync(join(real, 'Contents', 'Info.plist')) : facts.isFile() && systemOpens(path) && systemOpens(real)
      if (may && (await deps.open(real)) === '') return 'opened'
      deps.reveal(path)
      return 'shown'
    },
    /** What a window that went, or an app that quit, left half written. */
    async sweep(): Promise<void> {
      const root = deps.root()
      const live = new Set([...going.values()].map((g) => g.at))
      for (const name of await readdir(root).catch(() => []))
        if (name.startsWith(PART) && !live.has(join(root, name))) await rm(join(root, name), { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

/** `safeFileName`, with a leading dot kept: `.github` in a repo's folder is its name. */
function dotName(name: string): string {
  const dot = /^\.(?=[^.])/.test(name)
  return dot ? `.${safeFileName(name.slice(1))}` : safeFileName(name)
}

/** What a copy looks like on this disk, so a change he made to it shows: a file's size and time, a folder's files by name. */
export async function stampOf(path: string): Promise<string> {
  const facts = await stat(path)
  if (!facts.isDirectory()) return `${facts.size}:${Math.trunc(facts.mtimeMs)}`
  const rows: string[] = []
  const walk = async (dir: string, name: string): Promise<void> => {
    for (const row of await readdir(dir, { withFileTypes: true })) {
      if (row.name === '.DS_Store' || row.name === 'desktop.ini' || row.name === 'Thumbs.db') continue
      const at = join(dir, row.name)
      if (row.isDirectory()) await walk(at, `${name}${row.name}/`)
      else {
        const file = await stat(at).catch(() => null)
        rows.push(`${name}${row.name} ${file?.size}:${file && Math.trunc(file.mtimeMs)}`)
      }
    }
  }
  await walk(path, '')
  return createHash('sha256').update(rows.sort().join('\n')).digest('hex')
}
