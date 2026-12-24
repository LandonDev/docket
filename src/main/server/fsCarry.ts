import { open, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { FsPart, FsTree } from '@shared/contract-fsgit'

/**
 * What a window reads to carry a linked file or folder of this computer to its own (docs/agents/several-computers.md
 * "A link in a thread opens where he sits"): a file in parts of one version, and a folder's tree by relative names. Both
 * pass the path fence as any `fs.*` read does (remote/fence.ts); `secret` is his desktop's rule for keys and sign-ins
 * (remote/ownerReads.ts), asked here of every file of a tree, since the fence saw the folder alone.
 */

/** The most bytes one part carries. */
export const PART_BYTES = 2 * 1024 * 1024

/** The words both ends know a file by when it moved on while it was read. */
export const CHANGED = 'The file changed while it was read.'

const whole = (path: string): string => (path === '~' ? homedir() : /^~[\\/]/.test(path) ? join(homedir(), path.slice(2)) : resolve(path))

/** Bytes [offset, offset + length) of a file, refused when it is no longer the `version` the first part named. */
export async function fsReadPart(path: string, offset: number, length: number, version?: string): Promise<FsPart> {
  const file = await open(whole(path), 'r')
  try {
    const at = await file.stat()
    if (!at.isFile()) throw new Error('Not a file')
    const now = `${at.size}:${Math.trunc(at.mtimeMs)}`
    if (version !== undefined && version !== now) throw new Error(CHANGED)
    const want = Math.max(0, Math.min(length, PART_BYTES, at.size - offset))
    const bytes = Buffer.alloc(want)
    let got = 0
    while (got < want) {
      const { bytesRead } = await file.read(bytes, got, want - got, offset + got)
      if (bytesRead === 0) break
      got += bytesRead
    }
    return { dataBase64: bytes.subarray(0, got).toString('base64'), size: at.size, mtimeMs: Math.trunc(at.mtimeMs), version: now }
  } finally {
    await file.close()
  }
}

/** What Finder and Explorer leave in a folder: no file of his. */
const LITTER = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])

/**
 * Every file and folder under `path`, by relative name (`/` on every system), or `over: true` as soon as it holds more
 * than `files` files or `bytes` bytes. A link and a device are left out, and so is a key or a sign-in: `left` counts them.
 */
export async function fsTree(path: string, most: { files: number; bytes: number }, secret?: (real: string) => boolean): Promise<FsTree> {
  const root = await realpath(whole(path))
  if (!(await stat(root)).isDirectory()) throw new Error('Not a folder')
  const tree: FsTree = { files: [], folders: [], bytes: 0, left: 0, over: false }
  const dirs = ['']
  while (dirs.length) {
    const dir = dirs.pop()!
    const rows = await readdir(join(root, dir), { withFileTypes: true }).catch((err: unknown) => {
      if (!dir) throw err
      tree.left += 1
      return []
    })
    for (const row of rows) {
      if (LITTER.has(row.name)) continue
      const relative = dir ? `${dir}/${row.name}` : row.name
      const at = join(root, relative)
      if (secret?.(at) || !(row.isDirectory() || row.isFile())) {
        tree.left += 1
      } else if (row.isDirectory()) {
        tree.folders.push(relative)
        dirs.push(relative)
      } else {
        const facts = await stat(at).catch(() => null)
        if (!facts) continue
        tree.files.push({ relative, size: facts.size, mtimeMs: Math.trunc(facts.mtimeMs) })
        tree.bytes += facts.size
      }
      if (tree.files.length > most.files || tree.folders.length > most.files || tree.bytes > most.bytes) return { ...tree, files: [], folders: [], over: true }
    }
  }
  return tree
}
