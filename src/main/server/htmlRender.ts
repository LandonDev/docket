import { nanoid } from 'nanoid'
import { appendFile, mkdir, open, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import {
  clampHtmlRenderHeight,
  HTML_RENDER_COLUMN_WIDTH,
  HTML_RENDER_MAX_HEIGHT,
  HTML_RENDER_MAX_TITLE_LENGTH,
  HTML_RENDER_MEASURE_WIDTHS,
  injectHtmlRenderBootstrap,
  type HtmlRenderAppearance,
  type HtmlRenderReference
} from '@shared/htmlRender'
import { renderKitDocument } from '@shared/pageKit/render'
import { KIT, PAGE_FORMAT, PartError, readParts, type Part } from '@shared/pageKit/schema'
import { PAGE_CALLS_FILE, type PageCall } from '@shared/pageKit/cost'

/**
 * Agent HTML pages (ported from T3 Code's HtmlRender.ts): local images are
 * inlined as data URIs, the theme bootstrap is injected, and the page is
 * stored under `<root>/<sessionId>/<pageId>.html` for the asset protocol to
 * serve. Previews and measurements go through an injected previewer
 * (src/main/htmlPreview.ts) so this module has no Electron import and the
 * e2e scripts can load it.
 */

const MIB = 1024 * 1024
export const MAX_IMAGE_BYTES = 10 * MIB
export const MAX_PAGE_BYTES = 25 * MIB
const formatMib = (bytes: number) => `${(bytes / MIB).toFixed(1)} MiB`

// Every message is built here and tells the agent what to do next.
export class HtmlRenderImagesNotFoundError extends Error {
  constructor(readonly paths: readonly string[]) {
    super(
      `These local images could not be read: ${paths.join(', ')}. Use absolute paths to existing image files, or remove them.`
    )
  }
}
export class HtmlRenderImageTooLargeError extends Error {
  constructor(
    readonly path: string,
    readonly sizeBytes: number
  ) {
    super(
      `${path} is ${formatMib(sizeBytes)}; each local image must be at most ${formatMib(MAX_IMAGE_BYTES)}.`
    )
  }
}
export class HtmlRenderPageTooLargeError extends Error {
  constructor(readonly sizeBytes: number) {
    super(
      `With its images inlined the page is ${formatMib(sizeBytes)}; the limit is ${formatMib(MAX_PAGE_BYTES)}. Use smaller images.`
    )
  }
}

export interface ConsoleMessage {
  readonly level: 'log' | 'info' | 'warning' | 'error'
  readonly text: string
}

export interface PreviewResult {
  /** Base64 PNG of the top `capturedHeight` pixels. */
  readonly png: string
  /** Height the page needs to show without scrolling. */
  readonly contentHeight: number
  readonly capturedHeight: number
  readonly consoleMessages: readonly ConsoleMessage[]
  /** What the page check found (src/shared/pageKit/lint.ts), one line each; absent when it found nothing. */
  readonly findings?: readonly string[]
}

/** A page's heights at each measured width, and what the check found while measuring. */
export interface Measured {
  readonly heights: Array<readonly [number, number]>
  readonly findings?: readonly string[]
}

export interface HtmlPreview extends PreviewResult {
  readonly width: number
  /** Local image paths that could not be read; they show as broken images. */
  readonly missingImages?: readonly string[]
}

/** The hidden window main provides; tests stub it. */
export interface HtmlPreviewer {
  preview(input: {
    html: string
    width: number
    appearance: HtmlRenderAppearance
  }): Promise<PreviewResult>
  measure(html: string, widths: readonly number[]): Promise<Measured>
}

let previewer: HtmlPreviewer | null = null
export function setHtmlPreviewer(next: HtmlPreviewer | null): void {
  previewer = next
}

/** Pass a self-contained page straight to the isolated window. Never resolve images off disk here. */
export function previewStoredPage(html: string, appearance: HtmlRenderAppearance) {
  return previewer?.preview({ html, appearance, width: 800 })
}

let root: string | null = null
/** `<userData>/html-renders`, set at boot (tests point it at a temp dir). */
export function setHtmlRenderRoot(dir: string): void {
  root = resolve(dir)
}

/** The pages' root, or null before boot sets it (Resources lists the pages under it). */
export const htmlRenderRoot = (): string | null => root

/** A stored page's HTML, or null when the thread has no such page. */
export async function readPage(sessionId: string, pageId: string): Promise<string | null> {
  if (!ID_PATTERN.test(sessionId) || !ID_PATTERN.test(pageId)) return null
  try {
    return await readFile(join(pagesDir(sessionId), `${pageId}.html`), 'utf8')
  } catch {
    return null
  }
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

export function pagesDir(sessionId: string): string {
  if (!root) throw new Error('HTML render storage is not configured')
  const dir = resolve(join(root, sessionId))
  if (!dir.startsWith(root + sep)) throw new Error('invalid session id')
  return dir
}

// ── local images ─────────────────────────────────────────────────────

const IMAGE_MIME_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon'
}
const IMAGE_EXTENSIONS = Object.keys(IMAGE_MIME_TYPES).join('|')
// POSIX `/…` (not protocol-relative `//…`) or Windows `C:\…` / `C:/…`.
const ABSOLUTE_PATH = String.raw`(?:/(?!/)|[a-z]:[\\/])`
// An absolute image path that is a whole quoted string ("…", '…', `…`) or an
// unquoted CSS url(…). URLs, data:, blob:, and relative paths never match.
const LOCAL_IMAGE_PATTERN = new RegExp(
  String.raw`(["'\x60])(${ABSOLUTE_PATH}(?:(?!\1)[^\r\n]){0,2048}?\.(?:${IMAGE_EXTENSIONS}))\1` +
    String.raw`|url\(\s*(${ABSOLUTE_PATH}[^\s"'\x60()]{0,2048}?\.(?:${IMAGE_EXTENSIONS}))\s*\)`,
  'gid'
)

export function findLocalImages(html: string): Array<{ start: number; end: number; path: string }> {
  return Array.from(html.matchAll(LOCAL_IMAGE_PATTERN)).flatMap((match) => {
    const span = match.indices?.[2] ?? match.indices?.[3]
    return span ? [{ start: span[0], end: span[1], path: html.slice(span[0], span[1]) }] : []
  })
}

// Inside a JS string literal a Windows path's backslashes are escaped.
const filePathFor = (reference: string) =>
  /^[a-z]:/i.test(reference) ? reference.replaceAll('\\\\', '\\') : reference

const dataUriPrefix = (path: string) =>
  `data:${IMAGE_MIME_TYPES[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream'};base64,`

const latin1 = (bytes: Uint8Array, start: number, end: number) =>
  String.fromCharCode(...bytes.subarray(start, end))

/**
 * Whether file bytes are an image, whatever the file is named, so a symlink or
 * renamed file cannot carry other data, such as a secret, into a page.
 */
export function isImageBytes(bytes: Uint8Array): boolean {
  const head = latin1(bytes, 0, 12)
  if (
    head.startsWith('\x89PNG') ||
    head.startsWith('\xff\xd8\xff') ||
    head.startsWith('GIF8') ||
    head.startsWith('\0\0\x01\0') ||
    (head.startsWith('BM') && head.slice(6, 10) === '\0\0\0\0') ||
    (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') ||
    /^ftyp(?:avif|avis|mif1)$/.test(head.slice(4, 12))
  ) {
    return true
  }
  return hasSvgRoot(new TextDecoder().decode(bytes.subarray(0, 4096)))
}

/** The index just past `token` at or after `from`, or -1 when it never appears. */
const after = (text: string, token: string, from: number) => {
  const at = text.indexOf(token, from)
  return at === -1 ? -1 : at + token.length
}

/**
 * Whether an XML document's root element is <svg>, after any processing
 * instructions, comments, and a doctype. One forward pass, so no input can
 * make it slow, and quoted text never counts as markup.
 */
const hasSvgRoot = (text: string) => {
  let at = 0
  while (at !== -1) {
    while (/\s/.test(text.charAt(at))) at += 1
    if (text.startsWith('<?', at)) at = after(text, '?>', at + 2)
    else if (text.startsWith('<!--', at)) at = after(text, '-->', at + 4)
    else if (text.slice(at, at + 9).toLowerCase() === '<!doctype') at = afterDoctype(text, at + 9)
    // XML names are case-sensitive, and only these characters can end one here.
    else return /^<svg[ \t\r\n/>]/.test(text.slice(at, at + 5))
  }
  return false
}

/** The index just past a doctype whose body starts at `from`, honoring quotes and its internal subset. */
const afterDoctype = (text: string, from: number) => {
  let inSubset = false
  let at = from
  while (at !== -1 && at < text.length) {
    const char = text[at]
    if (char === '"' || char === "'") at = after(text, char, at + 1)
    else if (inSubset && text.startsWith('<!--', at)) at = after(text, '-->', at + 4)
    else if (inSubset && text.startsWith('<?', at)) at = after(text, '?>', at + 2)
    else if (char === '>' && !inSubset) return at + 1
    else {
      if (char === '[') inSubset = true
      else if (char === ']') inSubset = false
      at += 1
    }
  }
  return -1
}

/** Up to `limit` bytes of a file: files can grow after `stat`. */
async function readCapped(path: string, limit: number): Promise<Uint8Array | null> {
  let handle
  try {
    handle = await open(path, 'r')
  } catch {
    return null
  }
  try {
    const buffer = Buffer.alloc(limit)
    let total = 0
    while (total < limit) {
      const { bytesRead } = await handle.read(buffer, total, limit - total, total)
      if (bytesRead === 0) break
      total += bytesRead
    }
    return buffer.subarray(0, total)
  } catch {
    return null
  } finally {
    await handle.close()
  }
}

/**
 * Replaces every local image reference with a data URI; unreadable paths stay as written. For a caller held
 * inside a fence, `mayRead` judges each picture by its resolved path, as it judges a page's own file: one outside
 * the thread's folders is left unread and reported exactly as a missing one is, before its size is even asked.
 */
export async function inlineLocalImages(
  html: string,
  mayRead?: (realPath: string) => Promise<boolean>
): Promise<{ html: string; missing: string[] }> {
  const references = findLocalImages(html)
  const files: Array<{ path: string; size: number | undefined }> = []
  // Where each picture is read from: the path as written, or where it leads for a fenced caller.
  const readFrom = new Map<string, string>()
  for (const path of new Set(references.map((reference) => reference.path))) {
    let file: string | null = filePathFor(path)
    if (mayRead) {
      file = await realpath(file).catch(() => null)
      if (file !== null && !(await mayRead(file))) file = null
    }
    if (file === null) {
      files.push({ path, size: undefined })
      continue
    }
    readFrom.set(path, file)
    const info = await stat(file).catch(() => null)
    files.push({ path, size: info?.isFile() ? info.size : undefined })
  }
  const oversized = files.find((file) => file.size !== undefined && file.size > MAX_IMAGE_BYTES)
  if (oversized?.size !== undefined) {
    throw new HtmlRenderImageTooLargeError(oversized.path, oversized.size)
  }
  const sizes = new Map(files.map((file) => [file.path, file.size]))
  const pageBytes = references.reduce((total, reference) => {
    const size = sizes.get(reference.path)
    return size === undefined
      ? total
      : total +
          dataUriPrefix(reference.path).length +
          Math.ceil(size / 3) * 4 -
          Buffer.byteLength(reference.path)
  }, Buffer.byteLength(html))
  if (pageBytes > MAX_PAGE_BYTES) throw new HtmlRenderPageTooLargeError(pageBytes)
  // Each read stops one byte past the image limit, and reading stops once
  // the images read so far cannot fit the page.
  let readBytes = 0
  const dataUris = new Map<string, string>()
  for (const file of files) {
    if (file.size === undefined) continue
    const bytes = await readCapped(readFrom.get(file.path)!, MAX_IMAGE_BYTES + 1)
    if (bytes === null || !isImageBytes(bytes)) continue
    if (bytes.byteLength > MAX_IMAGE_BYTES) {
      throw new HtmlRenderImageTooLargeError(file.path, bytes.byteLength)
    }
    readBytes += Math.ceil(bytes.byteLength / 3) * 4
    if (readBytes > MAX_PAGE_BYTES) throw new HtmlRenderPageTooLargeError(readBytes)
    dataUris.set(file.path, dataUriPrefix(file.path) + Buffer.from(bytes).toString('base64'))
  }
  const parts: string[] = []
  let cursor = 0
  for (const reference of references) {
    const dataUri = dataUris.get(reference.path)
    if (dataUri === undefined) continue
    parts.push(html.slice(cursor, reference.start), dataUri)
    cursor = reference.end
  }
  parts.push(html.slice(cursor))
  const inlined = parts.join('')
  const inlinedBytes = Buffer.byteLength(inlined)
  if (inlinedBytes > MAX_PAGE_BYTES) throw new HtmlRenderPageTooLargeError(inlinedBytes)
  return {
    html: inlined,
    missing: files.filter((file) => !dataUris.has(file.path)).map((file) => file.path)
  }
}

// ── the page a call names ────────────────────────────────────────────

/** The longest page a thread may send, as text or as a file. */
export const MAX_PAGE_SOURCE_CHARS = 512_000
const PAGE_FILE = /\.(?:html?|json)$/i

/** What a call names as its page: its parts, the HTML itself, or a file that holds either. */
export interface PageSource {
  readonly parts?: unknown
  readonly html?: string
  readonly path?: string
  /**
   * For a caller held inside a fence (a Work thread, a marked code thread): whether a file, by its resolved
   * path, is one it may read. It judges the page's own file and every local picture the page names (a `pictures`
   * part, an `<img>` or `url()` of a free page). Absent for a thread that reads the host's files with its own
   * tools anyway.
   */
  readonly mayRead?: (realPath: string) => Promise<boolean>
}

/** A page as the host draws it: its parts, or a free page's HTML; `fileBytes` when it came from a file. */
export type Page = ({ readonly kind: 'parts'; readonly parts: Part[] } | { readonly kind: 'html'; readonly html: string }) & { readonly fileBytes?: number }

export class HtmlRenderSourceError extends Error {}

/** Parts a harness sent as a JSON string. */
function partsText(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new PartError('parts must be a list, not words: e.g. ["The finding first.", {"facts": [["Waited", "42 min"]]}]')
  }
}

/** A file's parts: `{"parts": [...]}` or the list alone. An error names a field, never the file's text: the
 *  parser's own message quotes what it read, so it is not passed on. */
function partsOf(text: string, path: string): Part[] {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new HtmlRenderSourceError(`${path} is not JSON; a parts file is a list, or {"parts": [...]}.`)
  }
  return readParts(data, { fromFile: true })
}

/**
 * The page a call names. `path` lets a thread write a page once and name the same file to html_preview and
 * html_render, never sending its text twice. The file is read under the rule a local picture has: an absolute
 * path to a regular file, of the kinds the call takes (.html, .htm, or .json for parts), within the size a page
 * may be, and text (no NUL byte), so no other file comes in under a page's name.
 */
export async function pageSource(input: PageSource): Promise<Page> {
  const given = [input.parts !== undefined, input.html !== undefined, input.path !== undefined].filter(Boolean).length
  if (given > 1) throw new HtmlRenderSourceError('Pass one of parts, html or path.')
  if (input.parts !== undefined) return { kind: 'parts', parts: readParts(typeof input.parts === 'string' ? partsText(input.parts) : input.parts) }
  if (input.html !== undefined) return { kind: 'html', html: input.html }
  const path = input.path
  if (path === undefined) throw new HtmlRenderSourceError('Pass parts, the page as data; html, a page written by hand; or path, an absolute path to a .json or .html file you wrote.')
  if (!new RegExp(`^${ABSOLUTE_PATH}`, 'i').test(path))
    throw new HtmlRenderSourceError(`${path} is not an absolute path; write the page to a file and pass its absolute path.`)
  if (!PAGE_FILE.test(path)) throw new HtmlRenderSourceError(`${path} is not a .json or .html file.`)
  // A fenced caller reads only its own folders, judged on the resolved path so a link cannot lead out, and
  // answered as a missing file is, so a refusal says nothing of what exists elsewhere.
  const unread = `${path} could not be read; pass the absolute path of a page you wrote.`
  const file = input.mayRead ? await realpath(path).catch(() => null) : path
  if (file === null || (input.mayRead && !(await input.mayRead(file)))) throw new HtmlRenderSourceError(input.mayRead ? `${path} could not be read; a page's file must be in this thread's own folder or its attachments.` : unread)
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) throw new HtmlRenderSourceError(unread)
  if (info.size > MAX_PAGE_SOURCE_CHARS * 4)
    throw new HtmlRenderSourceError(`${path} is ${formatMib(info.size)}; a page is at most ${MAX_PAGE_SOURCE_CHARS.toLocaleString('en-US')} characters.`)
  const bytes = await readCapped(file, MAX_PAGE_SOURCE_CHARS * 4 + 1)
  if (bytes === null) throw new HtmlRenderSourceError(`${path} could not be read.`)
  if (bytes.includes(0)) throw new HtmlRenderSourceError(`${path} is not a text file.`)
  const text = new TextDecoder().decode(bytes)
  if (text.length > MAX_PAGE_SOURCE_CHARS)
    throw new HtmlRenderSourceError(`${path} is ${text.length.toLocaleString('en-US')} characters; a page is at most ${MAX_PAGE_SOURCE_CHARS.toLocaleString('en-US')}.`)
  if (!text.trim()) throw new HtmlRenderSourceError(`${path} is empty.`)
  const fileBytes = bytes.byteLength
  return /\.json$/i.test(path) ? { kind: 'parts', parts: partsOf(text, path), fileBytes } : { kind: 'html', html: text, fileBytes }
}

/**
 * One line a call in `<root>/calls.jsonl`: which tool, how the page came (parts, html, path), the bytes the thread
 * sent and what the check found. No word of the page itself. `scripts/page-cost.ts --since` reads it to say how
 * many pages are parts pages and what a published page cost with its previews. Never lets a call fail.
 */
async function recordCall(tool: PageCall['tool'], input: PageSource & { sessionId?: string }, page: Page, findings: number, pageId?: string): Promise<void> {
  if (!root) return
  const mode: PageCall['mode'] = input.parts !== undefined ? 'parts' : input.html !== undefined ? 'html' : 'path'
  const sent = mode === 'parts' ? (typeof input.parts === 'string' ? input.parts : JSON.stringify(input.parts)) : mode === 'html' ? input.html! : input.path!
  const call: PageCall = {
    at: Date.now(),
    tool,
    mode,
    kit: page.kind === 'parts',
    bytes: Buffer.byteLength(sent),
    ...(page.fileBytes === undefined ? {} : { fileBytes: page.fileBytes }),
    findings,
    ...(input.sessionId && ID_PATTERN.test(input.sessionId) ? { sessionId: input.sessionId } : {}),
    ...(pageId ? { pageId } : {})
  }
  try {
    await mkdir(root, { recursive: true })
    await appendFile(join(root, PAGE_CALLS_FILE), `${JSON.stringify(call)}\n`)
  } catch {
    // the count is a convenience
  }
}

const within = (path: string, root: string) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)
const real = (path: string) => realpath(path).catch(() => null)

/**
 * What a fenced thread may name as a page's file: one in its own attachments, or in its folder, though never in
 * another thread's attachments there. Each root is resolved, so a link in or out of a root is judged where it
 * leads. `own` are the thread's attachment folders (attachmentDirsOf), `folder` its cwd, `checkouts` the repos open
 * to it (shared/openedRepos.ts), each a worktree no other thread works in.
 */
export function fencedPageReach(reach: { readonly folder?: string | null; readonly own: readonly string[]; readonly checkouts?: readonly string[] }): (realPath: string) => Promise<boolean> {
  return async (path) => {
    for (const dir of [...reach.own, ...(reach.checkouts ?? [])]) {
      const mine = await real(dir)
      if (mine && within(path, mine)) return true
    }
    const folder = reach.folder ? await real(reach.folder) : null
    if (!folder || !within(path, folder)) return false
    // Every thread's attachments sit side by side: a sibling's are not this thread's.
    for (const dir of reach.own) {
      const all = await real(dirname(dir))
      if (all && within(path, all)) return false
    }
    return true
  }
}

/** The document a page is drawn as: a kit page from its parts, a free page as written. */
const documentOf = (page: Page, title: string) => (page.kind === 'parts' ? renderKitDocument(page.parts, title) : page.html)

export { PartError }

// ── prepare, preview, publish, remove ────────────────────────────────

const MIN_PREVIEW_WIDTH = 240
const MAX_PREVIEW_WIDTH = 1_600

// The bootstrap goes in first so its head scan never runs over inlined image data.
const inline = (html: string, mayRead?: PageSource['mayRead']) => inlineLocalImages(injectHtmlRenderBootstrap(html), mayRead)

/** The self-contained page that gets stored: local images inlined, theme bootstrap injected. */
export async function prepare(html: string, mayRead?: PageSource['mayRead']): Promise<string> {
  const inlined = await inline(html, mayRead)
  if (inlined.missing.length > 0) throw new HtmlRenderImagesNotFoundError(inlined.missing)
  return inlined.html
}

/** Whose previews are kept beside their pages, as `<id>.draft.html`: a model test's threads (modelTests/made.ts), whose pages are judged. */
let keepsDrafts: (sessionId: string) => boolean = () => false
export function setDraftKeeper(keeps: (sessionId: string) => boolean): void {
  keepsDrafts = keeps
}

async function keepDraft(sessionId: string, html: string): Promise<void> {
  try {
    const dir = pagesDir(sessionId)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, `${nanoid(16)}.draft.html`), html)
  } catch (err) {
    console.error('[html-render] could not keep a preview:', err)
  }
}

/** Screenshots a page in the hidden window, tolerating unreadable local images. */
export async function preview(
  input: PageSource & {
    sessionId?: string
    width?: number
    appearance?: HtmlRenderAppearance
  }
): Promise<HtmlPreview> {
  if (!previewer) throw new Error('The preview window is not available in this build.')
  const width = Math.min(
    MAX_PREVIEW_WIDTH,
    Math.max(MIN_PREVIEW_WIDTH, Math.round(input.width ?? HTML_RENDER_COLUMN_WIDTH))
  )
  const page = await pageSource(input)
  const inlined = await inline(documentOf(page, 'Preview'), input.mayRead)
  const shot = await previewer.preview({
    html: inlined.html,
    width,
    appearance: input.appearance ?? 'dark'
  })
  await recordCall('html_preview', input, page, shot.findings?.length ?? 0)
  if (input.sessionId && keepsDrafts(input.sessionId)) await keepDraft(input.sessionId, inlined.html)
  return {
    ...shot,
    width,
    ...(inlined.missing.length === 0 ? {} : { missingImages: inlined.missing })
  }
}

async function measure(html: string): Promise<{ heights?: HtmlRenderReference['heights']; findings?: readonly string[] }> {
  if (!previewer) return {}
  try {
    const measured = await previewer.measure(html, HTML_RENDER_MEASURE_WIDTHS)
    return {
      heights: [...measured.heights].sort(([left], [right]) => left - right),
      ...(measured.findings?.length ? { findings: measured.findings } : {})
    }
  } catch (err) {
    console.error('[html-render] could not measure a page; publishing it without heights:', err)
    return {}
  }
}

/** A published page: what the transcript keeps, and what the check found (for the thread, never stored). */
export interface Published {
  readonly reference: HtmlRenderReference
  readonly findings?: readonly string[]
}

/**
 * Stores a prepared page for the renderer to show inline, measuring its
 * height at each frame width and checking it as it does. With no height the
 * frame fits the page.
 */
export async function publish(
  input: PageSource & {
    sessionId: string
    title: string
    height?: number
  }
): Promise<Published> {
  const page = await pageSource(input)
  const title = input.title.trim().slice(0, HTML_RENDER_MAX_TITLE_LENGTH) || 'HTML'
  const html = await prepare(documentOf(page, title), input.mayRead)
  const dir = pagesDir(input.sessionId)
  const pageId = nanoid(16)
  const filePath = join(dir, `${pageId}.html`)
  await mkdir(dir, { recursive: true })
  await writeFile(filePath, html)
  // A kit page keeps its data beside its file, so it can be drawn again by a later kit (a saved Page).
  const dataPath = join(dir, `${pageId}.page.json`)
  if (page.kind === 'parts') await writeFile(dataPath, JSON.stringify({ format: PAGE_FORMAT, kit: KIT, title, parts: page.parts }))
  let measured: Awaited<ReturnType<typeof measure>>
  try {
    measured = await measure(html)
  } catch (err) {
    // Only the returned reference lets thread deletion find the page: its file and its data both go.
    await rm(filePath, { force: true })
    await rm(dataPath, { force: true })
    throw err
  }
  await recordCall('html_render', input, page, measured.findings?.length ?? 0, pageId)
  return {
    reference: {
      sessionId: input.sessionId,
      pageId,
      title,
      height: clampHtmlRenderHeight(input.height ?? HTML_RENDER_MAX_HEIGHT),
      ...(page.kind === 'parts' ? { kit: KIT } : {}),
      ...(measured.heights === undefined ? {} : { heights: measured.heights })
    },
    ...(measured.findings ? { findings: measured.findings } : {})
  }
}

/** Deletes every page of the given threads. */
export async function removePages(sessionIds: readonly string[]): Promise<void> {
  if (!root) return
  for (const id of sessionIds) {
    try {
      await rm(pagesDir(id), { recursive: true, force: true })
    } catch {
      // an id that cannot name a directory had no pages
    }
  }
}
