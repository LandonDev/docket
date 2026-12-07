import { constants } from 'node:fs'
import { open, readdir, realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { DESIGN_DOC_CANDIDATES, DS_DOCS_MAX, LOCKFILES, type RepoFacts } from '@shared/designSystem'

/**
 * What the host reads of a workspace's folder to fill its design system
 * (`workspace.detectDesignSystem`; the rules are `detectDesignSystem` in
 * shared/designSystem.ts). Every read is bounded and stays in the folder: a
 * link that leads out of it reads as no file, and the one search for a
 * components README walks no link at all.
 */

/** package.json and components.json, at most. */
export const REPO_JSON_MAX = 512 * 1024
/** How deep the search for a components README goes, and how many folders it opens. */
export const README_DEPTH = 5
export const README_DIRS_MAX = 2_000
const SKIP = new Set(['node_modules', 'dist', 'out', 'build'])

/** A file's real path when it is a file inside `root` (itself a real path); null otherwise. */
async function inside(root: string, rel: string): Promise<string | null> {
  const real = await realpath(join(root, rel)).catch(() => null)
  if (!real || !real.startsWith(root + sep)) return null
  return real
}

/** A file's text when it is a regular file inside the root of at most `max` bytes; never waits on what is no file. */
async function readInside(root: string, rel: string, max: number): Promise<string | undefined> {
  const real = await inside(root, rel)
  if (!real) return undefined
  const file = await open(real, constants.O_RDONLY | constants.O_NONBLOCK).catch(() => null)
  if (!file) return undefined
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > max) return undefined
    const bytes = Buffer.alloc(info.size)
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
    return bytes.subarray(0, bytesRead).toString('utf8')
  } finally {
    await file.close()
  }
}

/** Whether a repo path is a regular file inside the root. */
async function isFileInside(root: string, rel: string): Promise<boolean> {
  const real = await inside(root, rel)
  if (!real) return false
  const file = await open(real, constants.O_RDONLY | constants.O_NONBLOCK).catch(() => null)
  if (!file) return false
  try {
    return (await file.stat()).isFile()
  } finally {
    await file.close()
  }
}

/**
 * The components READMEs a repo keeps where no candidate names them, nearest
 * the root first: a `components/README.md` or `components/ui/README.md` up to
 * README_DEPTH folders down, past no link, no dot-folder and no build output.
 */
export async function findComponentReadmes(root: string, max = DS_DOCS_MAX): Promise<string[]> {
  const found: string[] = []
  let queue: string[] = ['']
  let opened = 0
  for (let depth = 0; depth <= README_DEPTH && queue.length && found.length < max; depth++) {
    const next: string[] = []
    for (const dir of queue) {
      if (opened++ >= README_DIRS_MAX || found.length >= max) break
      const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        const rel = dir ? `${dir}/${entry.name}` : entry.name
        // A Dirent of a link is neither a file nor a folder: no link is walked.
        if (entry.isFile() && entry.name === 'README.md' && /(^|\/)components(\/ui)?$/.test(dir)) found.push(rel)
        else if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIP.has(entry.name) && depth < README_DEPTH) next.push(rel)
      }
    }
    queue = next.sort()
  }
  return found.slice(0, max).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))
}

/** What the fill reads of a workspace's folder; `addons` are the add-ons this host serves it, by name. */
export async function repoFacts(root: string, addons?: readonly string[]): Promise<RepoFacts> {
  const base = await realpath(root).catch(() => null)
  if (!base) return { files: [], ...(addons?.length ? { addons } : {}) }
  const named = [...DESIGN_DOC_CANDIDATES, ...LOCKFILES.map((lock) => lock.file)]
  const [packageJson, componentsJson, present, readmes] = await Promise.all([
    readInside(base, 'package.json', REPO_JSON_MAX),
    readInside(base, 'components.json', REPO_JSON_MAX),
    Promise.all(named.map(async (rel) => ((await isFileInside(base, rel)) ? rel : null))),
    findComponentReadmes(base)
  ])
  const files = present.filter((rel): rel is string => rel !== null)
  for (const rel of readmes) if (!DESIGN_DOC_CANDIDATES.includes(rel)) files.push(rel)
  return {
    ...(packageJson !== undefined ? { packageJson } : {}),
    ...(componentsJson !== undefined ? { componentsJson } : {}),
    files,
    ...(addons?.length ? { addons } : {})
  }
}
