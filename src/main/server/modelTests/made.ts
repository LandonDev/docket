import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, open, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve, sep } from 'node:path'
import type { EventRow } from '@shared/events'
import { z } from 'zod'
import { MADE_CAPS, MADE_KINDS, type Made, type MadeFile, type MadeKind, type MadePage } from '@shared/modelTests'
import { pagesDir, prepare } from '../htmlRender'
import { classifyMedia, MEDIA_SNIFF_BYTES } from '../media'
import { titlesIn } from '../resources/pageTitles'
import { pageTitle } from '../resources/today'
import { blobOf, HARNESS_PATHS } from './scratch'

/**
 * What an attempt made (docs/agents/model-tests.md "What it made"): the files
 * it left in its folder and the pages its thread and its helpers showed, kept
 * beside its words under `files/` and `pages/` before the folder goes, so he
 * judges the thing and not the reply about it. Nothing here is ever run: a
 * page is drawn in the app's fence (drawn.ts), the rest is read as bytes.
 */

/** Folders that hold no work of the attempt's own, wherever they sit. */
const NEVER: ReadonlySet<string> = new Set([...HARNESS_PATHS, '.git', '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', '.parcel-cache', '.gradle', '.idea', '.vscode', '.venv', 'venv', '__pycache__', '.pytest_cache', 'coverage'])
/** Build output only beside a build's own file: a page left in a plain `dist/` is the attempt's work. */
const BUILT: ReadonlySet<string> = new Set(['dist', 'build', 'out', 'target', 'bin', 'obj'])
const BUILDS = /^(?:package\.json|cargo\.toml|pom\.xml|build\.gradle(?:\.kts)?|makefile|cmakelists\.txt|pyproject\.toml|setup\.py|go\.mod|.+\.(?:csproj|sln))$/i
const JUNK: ReadonlySet<string> = new Set(['.DS_Store', 'Thumbs.db'])
/** Entries a look through the folder takes at most: past it the rest is not listed. */
const WALK_MOST = 20_000

/** Every file under `dir` the attempt may have made, by path with `/`, sorted; links are not followed or taken. */
export async function filesIn(dir: string): Promise<string[]> {
  const out: string[] = []
  let seen = 0
  const walk = async (at: string, rel: string): Promise<void> => {
    const entries = (await readdir(at, { withFileTypes: true }).catch(() => [])).sort((a, b) => (a.name < b.name ? -1 : 1))
    const builds = entries.some((e) => e.isFile() && BUILDS.test(e.name))
    for (const e of entries) {
      if (++seen > WALK_MOST) return
      const path = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (!NEVER.has(e.name) && !(builds && BUILT.has(e.name))) await walk(join(at, e.name), path)
      } else if (e.isFile() && !JUNK.has(e.name)) out.push(path)
    }
  }
  await walk(dir, '')
  return out
}

const DRAWN = new Set(['.html', '.htm'])
const WORDS = new Set(['.md', '.markdown'])

/** How a file is shown: by its bytes where they say, else by its name. */
export function kindOf(path: string, head: Buffer): MadeKind {
  const ext = extname(path).toLowerCase()
  const media = classifyMedia(path, head.subarray(0, MEDIA_SNIFF_BYTES))
  // Chromium draws every picture type it lists but HEIC.
  if (media) return media.kind === 'image' && !/hei[cf]$/.test(media.mime) ? 'image' : 'other'
  if (head.includes(0)) return 'other'
  // A character cut at the head's end is no sign of bytes; anything else that is not UTF-8 is.
  const text = new TextDecoder().decode(head.subarray(0, Math.max(0, head.length - 4)))
  if (text.includes('\uFFFD')) return 'other'
  return DRAWN.has(ext) ? 'page' : WORDS.has(ext) ? 'markdown' : /^%PDF-/.test(text) ? 'other' : 'text'
}

async function headOf(path: string): Promise<Buffer> {
  const file = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(8_192)
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await file.close()
  }
}

/** A path another program named, inside a folder: relative, no way up, nothing a file system reads as more than a name. */
export const plainPath = (path: string): boolean =>
  path.length > 0 && path.length <= 1_000 && !/[\\\0]/.test(path) && !path.startsWith('/') && !/^[A-Za-z]:/.test(path) && path.split('/').every((p) => p !== '' && p !== '.' && p !== '..')

/** Where a kept file sits under an attempt's folder of results; null for a path that would leave it. */
export function keptPath(out: string, of: 'files' | 'pages', path: string): string | null {
  const root = resolve(out, of)
  const full = resolve(root, path)
  return plainPath(path) && full.startsWith(root + sep) ? full : null
}

/** The room a result has left: files counted, bytes counted. */
class Room {
  private files = 0
  private bytes = 0
  fits(size: number): boolean {
    return this.files < MADE_CAPS.files && size <= MADE_CAPS.fileBytes && this.bytes + size <= MADE_CAPS.allBytes
  }
  /** A page takes bytes and no file's place. */
  page(size: number): boolean {
    if (this.bytes + size > MADE_CAPS.allBytes) return false
    this.bytes += size
    return true
  }
  take(size: number): void {
    this.files++
    this.bytes += size
  }
}

export interface MadeInput {
  /** The attempt's threads, its root first, and the rows that name their pages. */
  threads: readonly { id: string; rows: readonly EventRow[] }[]
  /** Its folder; null when it had none. */
  dir: string | null
  /** For a start from a repo: the files its change names, and the branch they are on when not in the folder. Null reads the whole folder. */
  change: { names: readonly string[]; from?: string } | null
  env: NodeJS.ProcessEnv
  /** Where its result is kept (`<dataDir>/trials/<run>/<attempt>`). */
  out: string
}

const withoutTitle = (html: string): string => createHash('sha256').update(html.replace(/<title[^>]*>[\s\S]*?<\/title>/i, '')).digest('hex')

/** The pages the threads showed, in order, copied to `pages/`; a preview that became a page, or was drawn twice, once. */
async function keepPages(input: Pick<MadeInput, 'threads' | 'out'>, room: Room): Promise<{ pages: MadePage[]; html: string[] }> {
  const found: { at: number; id: string; html: string; title: string | null; draft: boolean; kit?: number }[] = []
  for (const thread of input.threads) {
    let dir: string
    try {
      dir = pagesDir(thread.id)
    } catch {
      continue
    }
    const titles = new Map(thread.rows.flatMap(({ event }) => (event.type === 'tool-result' && event.output.includes('pageId') ? titlesIn(event.output) : [])))
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      const [, id, draft] = /^([A-Za-z0-9_-]{1,64})(\.draft)?\.html$/.exec(name) ?? []
      if (!id) continue
      const path = join(dir, name)
      const st = await lstat(path).catch(() => null)
      if (!st?.isFile()) continue
      const data = draft ? null : await readFile(join(dir, `${id}.page.json`), 'utf8').then((t) => JSON.parse(t) as { kit?: unknown; title?: unknown }, () => null)
      const html = await readFile(path, 'utf8')
      found.push({ at: st.mtimeMs, id, html, title: titles.get(id) ?? (typeof data?.title === 'string' ? data.title : null) ?? pageTitle(html), draft: !!draft, ...(typeof data?.kit === 'number' ? { kit: data.kit } : {}) })
    }
  }
  found.sort((a, b) => a.at - b.at)
  const shown = new Set(found.filter((p) => !p.draft).map((p) => withoutTitle(p.html)))
  const pages: MadePage[] = []
  const html: string[] = []
  await rm(join(input.out, 'pages'), { recursive: true, force: true })
  // The shown pages take their room before the drafts do; the list stays in the order they came.
  const keep = new Set<(typeof found)[number]>()
  for (const draft of [false, true]) {
    for (const page of found.filter((p) => p.draft === draft)) {
      const hash = withoutTitle(page.html)
      if (draft && shown.has(hash)) continue
      if (keep.size >= MADE_CAPS.pages || !room.page(Buffer.byteLength(page.html))) continue
      if (draft) shown.add(hash)
      keep.add(page)
    }
  }
  if (keep.size) await mkdir(join(input.out, 'pages'), { recursive: true })
  for (const page of found) {
    if (!keep.has(page)) continue
    const file = `${pages.length + 1}.html`
    await writeFile(join(input.out, 'pages', file), page.html)
    pages.push({ file, title: page.title?.trim().slice(0, 200) || (page.draft ? 'Draft' : 'Page'), size: Buffer.byteLength(page.html), ...(page.draft ? { draft: true } : {}), ...(page.kit ? { kit: page.kit } : {}) })
    html.push(page.html)
  }
  return { pages, html }
}

/** Keeps an attempt's pages and files. Called while its folder still stands; what cannot be read is listed, never fatal. */
export async function keepMade(input: MadeInput): Promise<Made> {
  const room = new Room()
  const { pages, html } = await keepPages(input, room)
  const files: MadeFile[] = []
  await rm(join(input.out, 'files'), { recursive: true, force: true })
  const names = !input.dir ? [] : input.change ? [...input.change.names] : await filesIn(input.dir)
  let more = 0
  const root = input.dir ? await realpath(input.dir).catch(() => null) : null
  for (const path of names) {
    const to = keptPath(input.out, 'files', path)
    if (!to || !root) continue
    if (files.length >= MADE_CAPS.files + MADE_CAPS.listed) {
      more++
      continue
    }
    try {
      if (input.change?.from) {
        const blob = await blobOf(input.dir!, input.change.from, path, MADE_CAPS.fileBytes, input.env)
        if (!blob) continue
        const kept = !!blob.bytes && room.fits(blob.size)
        if (kept) {
          await mkdir(dirname(to), { recursive: true })
          await writeFile(to, blob.bytes!)
          room.take(blob.size)
        }
        files.push({ path, size: blob.size, kind: blob.bytes ? kindOf(path, blob.bytes.subarray(0, 8_192)) : 'other', kept })
        continue
      }
      const at = join(root, path)
      const st = await lstat(at)
      // A link, or a file under one, is not the attempt's own bytes: it may lead anywhere on the host.
      if (!st.isFile() || (await realpath(at)) !== at) continue
      const kind = kindOf(path, await headOf(at))
      // The file a page was shown from is that page: it is not said twice.
      if (kind === 'page' && html.length && st.size <= 2 * 1024 * 1024 && html.includes(await prepare(await readFile(at, 'utf8')).catch(() => ''))) continue
      const kept = room.fits(st.size)
      if (kept) {
        await mkdir(dirname(to), { recursive: true })
        await copyFile(at, to)
        room.take(st.size)
      }
      files.push({ path, size: st.size, kind, kept })
    } catch {
      // Gone or unreadable since it was listed.
    }
  }
  return { files, pages, ...(more ? { more } : {}) }
}

/** A tool call that writes a file, as `didOf` (capture.ts) says it: a file tool, a page shown from a file, or a shell line that writes one. */
const WROTE = /^(?:(?:write|edit|multiedit|notebookedit|apply_patch|create|replace)(?:[ _]\w+)?(?::|$)|\S*html_(?:render|preview): \S+\.(?:html?|json)$|.*(?:<<-?\s*['"\\]?\w+|\bcat\s*>|\btee\s))/im

/**
 * What can still be kept of an attempt that ended before this was: the pages its threads showed, and whether it wrote
 * files, which went with its folder. `inChange`: its files are read in its change, so nothing is missing.
 */
export async function recoverMade(input: Pick<MadeInput, 'threads' | 'out'>, did: string, inChange: boolean): Promise<Made> {
  const { pages } = await keepPages(input, new Room())
  return { files: [], pages, ...(!inChange && WROTE.test(did) ? { lost: true } : {}) }
}

// ── an attempt another computer ran ──────────────────────────────────────

/** The most bytes one piece carries over a link. */
export const PIECE_BYTES = 2 * 1024 * 1024
export type Piece = { dataBase64: string; size: number }

/** Its lists as another computer sends them: read as data, each path a plain one, each cut at a capture's own caps. */
export const FarMadeSchema = z.object({
  files: z.array(z.object({ path: z.string().refine(plainPath), size: z.number().finite().min(0), kind: z.enum(MADE_KINDS), kept: z.boolean() })).max(MADE_CAPS.files + MADE_CAPS.listed),
  pages: z.array(z.object({ file: z.string().regex(/^\d{1,3}\.html$/), title: z.string().max(400), size: z.number().finite().min(0), draft: z.boolean().optional(), kit: z.number().int().min(1).max(999).optional() })).max(MADE_CAPS.pages),
  more: z.number().finite().min(0).optional(),
  lost: z.boolean().optional()
})

/** A piece of what is kept here, by its place in the lists; null when it is not kept or is gone. */
export async function pieceOf(out: string, made: Made | undefined, of: 'files' | 'pages', index: number, from: number): Promise<Piece | null> {
  const name = of === 'files' ? (made?.files[index]?.kept ? made.files[index]!.path : null) : (made?.pages[index]?.file ?? null)
  const path = name === null ? null : keptPath(out, of, name)
  if (!path) return null
  try {
    const file = await open(path, 'r')
    try {
      const { size } = await file.stat()
      const buffer = Buffer.alloc(Math.max(0, Math.min(PIECE_BYTES, size - from)))
      const { bytesRead } = await file.read(buffer, 0, buffer.length, from)
      return { dataBase64: buffer.subarray(0, bytesRead).toString('base64'), size }
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}

/**
 * Brings home what another computer kept, under this computer's own caps: each file is written where a capture here
 * would write it, and one that does not come (gone there, over a cap, or a name this disk cannot hold) is listed as
 * not kept. A link that drops rejects, and the whole is asked again later.
 */
export async function bringHome(out: string, made: Made, ask: (of: 'files' | 'pages', index: number, from: number) => Promise<Piece | null>): Promise<Made> {
  const room = new Room()
  const bring = async (of: 'files' | 'pages', index: number, path: string, size: number): Promise<boolean> => {
    const to = keptPath(out, of, path)
    if (!to || size > (of === 'files' ? MADE_CAPS.fileBytes : MADE_CAPS.allBytes)) return false
    const parts: Buffer[] = []
    for (let from = 0; ; ) {
      const piece = await ask(of, index, from)
      // Only as long as it said it was: a file that grows, or an answer with nothing in it, is not taken.
      if (!piece || typeof piece.dataBase64 !== 'string' || piece.size !== size) return false
      const bytes = Buffer.from(piece.dataBase64, 'base64')
      from += bytes.length
      if (from > size || (!bytes.length && from < size)) return false
      parts.push(bytes)
      if (from === size) break
    }
    try {
      await mkdir(dirname(to), { recursive: true })
      await writeFile(to, Buffer.concat(parts))
      return true
    } catch {
      return false
    }
  }
  await rm(join(out, 'files'), { recursive: true, force: true })
  await rm(join(out, 'pages'), { recursive: true, force: true })
  const pages: MadePage[] = []
  for (const [i, page] of made.pages.entries()) if (room.page(page.size) && (await bring('pages', i, page.file, page.size))) pages.push(page)
  const files: MadeFile[] = []
  for (const [i, file] of made.files.entries()) {
    const kept = file.kept && room.fits(file.size) && (await bring('files', i, file.path, file.size))
    if (kept) room.take(file.size)
    files.push({ ...file, kept })
  }
  return { ...made, files, pages }
}
