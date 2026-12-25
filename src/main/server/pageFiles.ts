import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { open, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import type { FsPage, FsPagePart } from '@shared/contract-fsgit'
import { hostRealAsync } from './remote/fence'
import { classifyMedia, mediaServes, underDenied, MEDIA_READ_CHUNK_BYTES } from './media'

/**
 * The files of an HTML page he looks at (docs/agents/work-files.md "An HTML file is its live page"). The page is code
 * from anywhere, so this computer, the one the file lies on, decides what it may read, at every read:
 *
 * - `fs.page` and `work.files.page` admit the page's own file as any read of it is admitted, and answer a token.
 *   `fs.pagePart` reads by that token and a path under the page's root: no caller names a path of its own.
 * - The root is the project the file is in, else its own folder.
 * - Every path is resolved first, links too: what lies outside the root is refused.
 * - A dotfile, a key, a sign-in, the app's data and the denied folders are refused, inside the root as well. A page
 *   that itself lies under a dot folder (a worktree) still has its own folder.
 * - A file whose bytes are still in a cloud is refused: a page downloads nothing.
 */

interface Grant {
  /** the page's real path */
  file: string
  /** the real folder it is in, and the root its addresses start at */
  dir: string
  root: string
  /** a copy of a file of another computer: what lies beside the copy is no part of its page */
  alone: boolean
}

export interface PageRules {
  /** the checkouts this host knows as projects */
  projects(): string[]
  /** a real path nobody's page may read: a key, a sign-in, the app's data */
  secret(real: string): boolean
  /** a folder that holds one of those: it is no page's root */
  holds(real: string): boolean
  /** the file belongs to a job whose files go nowhere else, so its page has no web */
  walled(real: string): boolean | Promise<boolean>
}

let rules: PageRules = { projects: () => [], secret: () => false, holds: () => false, walled: () => false }
export const setPageRules = (next: PageRules): void => void (rules = next)

const MOST = 256
const grants = new Map<string, Grant>()
/** Drop every token (tests). */
export const resetPageTokens = (): void => grants.clear()

const TEXT: Record<string, string> = {
  html: 'text/html',
  htm: 'text/html',
  xhtml: 'application/xhtml+xml',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  json: 'application/json',
  map: 'application/json',
  webmanifest: 'application/manifest+json',
  xml: 'text/xml',
  txt: 'text/plain',
  md: 'text/plain',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  vtt: 'text/vtt',
  wasm: 'application/wasm',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  pdf: 'application/pdf'
}

const real = (path: string): Promise<string | null> => hostRealAsync(path).catch(() => null)
const fold = (path: string): string => (process.platform === 'linux' ? path : path.toLowerCase())
/** A path's steps under a folder, or null when it lies outside. */
function under(path: string, folder: string): string[] | null {
  const root = fold(folder).replace(/[\\/]+$/, '') + sep
  if (fold(path) === root.slice(0, -1)) return []
  return fold(path).startsWith(root) ? path.slice(root.length).split(sep) : null
}
const plain = (steps: string[] | null): boolean => !!steps && !steps.some((step) => step.startsWith('.'))

/** The page's root: the deepest project that holds it (`cwd` counts when it is a checkout), else its own folder. */
async function rootOf(file: string, cwd: string | undefined): Promise<string> {
  const named = cwd && existsSync(join(cwd, '.git')) ? [cwd] : []
  const roots = await Promise.all([...rules.projects(), ...named].map((path) => real(resolve(path))))
  return roots.filter((path): path is string => !!path && under(file, path) !== null && !rules.holds(path)).sort((a, b) => b.length - a.length)[0] ?? dirname(file)
}

/** The page's token for a file its caller was already let read; null when it is no file, or a secret. */
export async function grantPage(path: string, o: { cwd?: string; alone?: boolean } = {}): Promise<FsPage | null> {
  const file = await real(resolve(path))
  const info = file ? await stat(file).catch(() => null) : null
  if (!file || !info?.isFile() || underDenied(file) || (!o.alone && rules.secret(file))) return null
  const grant = { file, dir: dirname(file), root: o.alone ? dirname(file) : await rootOf(file, o.cwd), alone: !!o.alone }
  const token = randomBytes(16).toString('hex')
  grants.set(token, grant)
  if (grants.size > MOST) grants.delete(grants.keys().next().value!)
  return { token, path: relative(grant.root, file).split(sep).join('/'), web: !(await rules.walled(file)) }
}

/** `fs.page`: fenced as `fs.media` is. `owner` is given for his own desktop, which reads past the roots. */
export const fsPage = async (path: string, cwd: string | undefined, owner: boolean): Promise<FsPage | null> => (owner || mediaServes(path) ? grantPage(path, { cwd }) : null)

/** The file on this computer a token's page is, for his Open in browser press. */
export const pageFileOf = (token: string): string | null => grants.get(token)?.file ?? null

/** A path under the page's root as a real file it may read, or null. */
async function admitted(grant: Grant, path: string): Promise<string | null> {
  const at = await real(path)
  if (!at || (grant.alone && at !== grant.file)) return null
  if (at === grant.file) return at
  if (rules.secret(at) || underDenied(at)) return null
  return plain(under(at, grant.dir)) || plain(under(at, grant.root)) ? at : null
}

function mimeOf(path: string, head: Buffer): string {
  const ext = extname(path).slice(1).toLowerCase()
  const mime = TEXT[ext] ?? classifyMedia(path, head)?.mime ?? 'application/octet-stream'
  if (mime !== 'text/html') return mime
  // Said only when its bytes are UTF-8; otherwise the page's own <meta charset> decides, as in a browser.
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true })
    return 'text/html; charset=utf-8'
  } catch {
    return mime
  }
}

/** Where an address may be, in order: under the root, then under each folder from the page's own up to the root, since a
 *  built site asks for `/assets/x.js` from its own top folder, which is not the project's. */
function places(grant: Grant, steps: string[]): string[] {
  const out = [join(grant.root, ...steps)]
  for (let dir = grant.dir; dir !== grant.root && under(dir, grant.root); dir = dirname(dir)) out.push(join(dir, ...steps))
  return out
}

/** `fs.pagePart`: bytes of one of the page's files, by its address under the page's root. Null when it may not be read. */
export async function readPagePart(token: string, at: string, offset: number, length: number): Promise<FsPagePart | null> {
  const grant = grants.get(token)
  if (!grant || at.includes('\0') || (sep === '\\' && /[\\:]/.test(at))) return null
  // The newest read is the last to go.
  grants.delete(token)
  grants.set(token, grant)
  const steps = at.split('/').filter(Boolean)
  if (steps.includes('..')) return null
  for (const place of places(grant, steps)) {
    // The spelling is judged as well as the file: a link's dot name is refused though what it points at is not.
    if (place !== grant.file && !plain(under(place, grant.dir)) && !plain(under(place, grant.root))) continue
    const part = await readAt(grant, place, at, offset, length)
    if (part) return part
  }
  return null
}

async function readAt(grant: Grant, place: string, at: string, offset: number, length: number): Promise<FsPagePart | null> {
  let file = await admitted(grant, place)
  if (!file) return null
  if ((await stat(file).catch(() => null))?.isDirectory()) {
    file = await admitted(grant, join(file, 'index.html'))
    if (!file) return null
    if (at !== '' && !at.endsWith('/')) return { redirect: true }
  }
  const handle = await open(file, 'r').catch(() => null)
  if (!handle) return null
  try {
    const st = await handle.stat()
    // No blocks under its size: its bytes are still in a cloud (work/files/places/disk.ts `bytesHere`).
    if (!st.isFile() || (st.size > 0 && st.blocks === 0)) return null
    const buffer = Buffer.alloc(Math.max(0, Math.min(length, MEDIA_READ_CHUNK_BYTES, st.size - offset)))
    let read = 0
    while (read < buffer.length) {
      const { bytesRead } = await handle.read(buffer, read, buffer.length - read, offset + read)
      if (bytesRead === 0) break
      read += bytesRead
    }
    const bytes = buffer.subarray(0, read)
    return { dataBase64: bytes.toString('base64'), mime: mimeOf(basename(file), offset === 0 ? bytes : Buffer.alloc(0)), size: st.size, mtimeMs: st.mtimeMs }
  } catch {
    return null
  } finally {
    await handle.close().catch(() => undefined)
  }
}
