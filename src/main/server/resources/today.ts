import { open as openFile, readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  MADE_SOURCE_MAX,
  type MadeKind,
  type MadeList,
  type MadeListParams,
  type MadeOpen,
  type MadeRow,
  type MadeScope
} from '../../../shared/contract-resources-made'
import type { SessionMeta } from '../../../shared/events'

/**
 * Resources, R1 (docs/agents/resources.md): what the threads of a scope made for him, read from what this host
 * already holds. Nothing is stored. The sources:
 * - a thread's `html_render` pages (`html-renders/<thread>/*.html`), titled by the page's own `<title>`;
 * - a prototype thread's pinned looks (`looks:<thread>`), one row a thread;
 * - a thread's plan or research report (`sessions.plan_path`);
 * - a plan or report a thread wrote by hand under `.temp-code/plans/` or `.temp-code/reports/`, tied to the
 *   thread whose id its head names (the transcript mirror's "files touched" leaves out `.temp-code/`);
 * - the Work documents, sheets and decks of its threads' canvases (`work_canvas_items`).
 * Each source reads at most MADE_SOURCE_MAX rows a scope; a scope's rows are kept CACHE_MS.
 */

export type MadeSession = Pick<SessionMeta, 'id' | 'parentId' | 'projectId' | 'workspaceId' | 'title' | 'provider' | 'model' | 'reasoning' | 'planPath' | 'masterId' | 'isMaster'>

export interface CanvasItemRow {
  id: string
  session_id: string
  workspace_id: string | null
  kind: string
  title: string
  source: string
  created_at: number
  updated_at: number
}

export interface TodayDeps {
  /** Every thread on this host, archived ones too. */
  sessions(): readonly MadeSession[]
  project(id: string): { cwd: string; workspaceId: string } | null
  workspacePath(id: string): string | null
  /** `<userData>/html-renders`, or null when pages are not kept here. */
  pagesRoot(): string | null
  /** A thread's pinned looks. */
  looks(sessionId: string): readonly { title: string; at: number; thumb?: string; picture?: string }[]
  /** The titles of a thread's pages, by page id, as its `html_render` calls gave them (pageTitles.ts). */
  pageTitles?(sessionId: string): Promise<ReadonlyMap<string, string>>
  /** The canvas rows of these threads. */
  canvasItems(sessionIds: readonly string[]): readonly CanvasItemRow[]
  now?(): number
}

export const CACHE_MS = 30_000
/** How long an answer is kept while some page titles were still being read. */
export const PARTIAL_MS = 3_000
/** How long an answer waits for page titles. */
export const TITLE_WAIT_MS = 1_500
const HEAD_BYTES = 4096
const CANVAS_KIND: Record<string, MadeKind> = { document: 'document', sheet: 'sheet', slides: 'deck' }

/** The threads of a scope: its own, and every thread under them (subagents, a sub-master's batch). */
export function scopeThreads(scope: MadeScope, all: readonly MadeSession[], workspaceOfProject: (projectId: string) => string | null): Map<string, MadeSession> {
  const byId = new Map(all.map((s) => [s.id, s]))
  const roots: MadeSession[] = []
  if ('master' in scope) {
    const masters = new Set([scope.master])
    // A sub-master's threads carry its id: follow masters down until no new one is found.
    for (let grew = true; grew; ) {
      grew = false
      for (const s of all) if (s.masterId && masters.has(s.masterId) && s.isMaster && !masters.has(s.id)) masters.add(s.id), (grew = true)
    }
    for (const s of all) if (masters.has(s.id) || (s.masterId && masters.has(s.masterId))) roots.push(s)
  } else if ('project' in scope) {
    for (const s of all) if (s.projectId === scope.project) roots.push(s)
  } else {
    for (const s of all) if (s.workspaceId === scope.workspace || (s.projectId && workspaceOfProject(s.projectId) === scope.workspace)) roots.push(s)
  }
  const out = new Map<string, MadeSession>()
  for (const s of roots) if (byId.has(s.id)) out.set(s.id, s)
  // Children by parent: a subagent's pages are its thread's.
  const children = new Map<string, MadeSession[]>()
  for (const s of all) if (s.parentId) children.set(s.parentId, [...(children.get(s.parentId) ?? []), s])
  const stack = [...out.keys()]
  while (stack.length) {
    for (const child of children.get(stack.pop()!) ?? []) {
      if (out.has(child.id)) continue
      out.set(child.id, child)
      stack.push(child.id)
    }
  }
  return out
}

/** The root a thread belongs to: a subagent's top-level thread. */
function rootOf(s: MadeSession, byId: ReadonlyMap<string, MadeSession>): MadeSession {
  let at = s
  for (let hops = 0; at.parentId && hops < 64; hops++) {
    const up = byId.get(at.parentId)
    if (!up) break
    at = up
  }
  return at
}

/** A file's first `bytes`, never more, whatever its size. */
export async function head(path: string, bytes = HEAD_BYTES): Promise<string> {
  const file = await openFile(path, 'r')
  try {
    const buf = Buffer.alloc(bytes)
    const { bytesRead } = await file.read(buf, 0, bytes, 0)
    return buf.subarray(0, bytesRead).toString('utf8')
  } finally {
    await file.close()
  }
}

const decode = (text: string): string =>
  text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()

/** A page's `<title>`, or null. */
export function pageTitle(html: string): string | null {
  const found = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]
  const title = found && decode(found)
  return title ? title.slice(0, 200) : null
}

/** A markdown file's title: its frontmatter `title:`, else its first `# ` heading, else null. */
export function markdownTitle(text: string): string | null {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]
  const fromFront = front && /^title:\s*(.+)$/m.exec(front)?.[1]?.trim().replace(/^["']|["']$/g, '')
  if (fromFront) return fromFront.slice(0, 200)
  const heading = /^#\s+(.+)$/m.exec(text)?.[1]?.trim()
  return heading ? heading.slice(0, 200) : null
}

/** The thread a markdown file names as its maker in its frontmatter, or null. */
export function frontmatterThread(text: string): string | null {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]
  const found = front && /^(?:thread|session|sessionId):\s*["']?([A-Za-z0-9_-]{8,64})["']?\s*$/m.exec(front)?.[1]
  return found || null
}

const isReport = (path: string): boolean => path.includes('/.temp-code/reports/') || path.includes('\\.temp-code\\reports\\')

/** Run `fn` over `items`, `limit` at a time. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const at = next++
        out[at] = await fn(items[at]!)
      }
    })
  )
  return out
}

export function createToday(deps: TodayDeps) {
  const now = deps.now ?? Date.now
  const cache = new Map<string, { at: number; rows: MadeRow[]; keep: number }>()
  const workspaceOfProject = (projectId: string): string | null => deps.project(projectId)?.workspaceId ?? null

  async function read(scope: MadeScope): Promise<{ rows: MadeRow[]; complete: boolean }> {
    let complete = true
    const all = deps.sessions()
    const byId = new Map(all.map((s) => [s.id, s]))
    const threads = scopeThreads(scope, all, workspaceOfProject)
    const rows: MadeRow[] = []
    const by = (s: MadeSession): MadeRow['by'] => ({ sessionId: s.id, title: s.title, provider: s.provider, model: s.model, reasoning: s.reasoning ?? null })
    const house = (s: MadeSession): MadeRow['house'] => {
      const root = rootOf(s, byId)
      return { masterId: root.masterId ?? (root.isMaster ? root.id : null), projectId: root.projectId, workspaceId: root.workspaceId ?? (root.projectId ? workspaceOfProject(root.projectId) : null) }
    }
    const row = (s: MadeSession, id: string, kind: MadeKind, title: string, madeAt: number, changedAt: number, open: MadeOpen, count?: MadeRow['count']): MadeRow => ({
      id,
      kind,
      title,
      by: by(s),
      house: house(s),
      madeAt,
      changedAt,
      ...(count ? { count } : {}),
      open
    })

    // Pages.
    const root = deps.pagesRoot()
    if (root) {
      // Every page of the scope is weighed by its time before the cut, so the newest are never the ones left out.
      const found: { s: MadeSession; path: string; pageId: string }[] = []
      for (const names of await mapLimit([...threads.values()], 16, async (s) => ({ s, names: await readdir(join(root, s.id)).catch(() => [] as string[]) }))) {
        for (const name of names.names) if (name.endsWith('.html') && !name.endsWith('.page.html')) found.push({ s: names.s, path: join(root, names.s.id, name), pageId: name.slice(0, -5) })
      }
      const dated = await mapLimit(found, 16, async (page) => ({ ...page, info: await stat(page.path).catch(() => null) }))
      const newest = dated.filter((page) => page.info).sort((a, b) => b.info!.mtimeMs - a.info!.mtimeMs).slice(0, MADE_SOURCE_MAX)
      // Titles come from each thread's results, read once (pageTitles.ts). A first read of a big scope takes long,
      // so the answer waits TITLE_WAIT_MS at most; a page whose thread is not read yet says its thread's name, and
      // the answer is kept only PARTIAL_MS so the next ask names it.
      const named = new Map<string, ReadonlyMap<string, string>>()
      const reads = [...new Set(newest.map((page) => page.s.id))].map((id) => deps.pageTitles?.(id).then((titles) => void named.set(id, titles)))
      const all = Promise.all(reads).then(() => true)
      complete = await Promise.race([all, new Promise<boolean>((done) => setTimeout(() => done(false), TITLE_WAIT_MS))])
      const pages = await mapLimit(newest, 16, async ({ s, path, pageId, info }) => {
        try {
          // Its call's title, else a `<title>` the page wrote itself, else its thread's name.
          const title = named.get(s.id)?.get(pageId) ?? pageTitle(await head(path))
          return row(s, `page:${s.id}:${pageId}`, 'page', title ?? s.title, info!.birthtimeMs || info!.mtimeMs, info!.mtimeMs, { at: 'page', sessionId: s.id, pageId })
        } catch {
          return null
        }
      })
      for (const page of pages) if (page) rows.push(page)
    }

    // Looks.
    let looksRead = 0
    for (const s of threads.values()) {
      if (looksRead >= MADE_SOURCE_MAX) break
      const looks = deps.looks(s.id)
      if (!looks.length) continue
      looksRead++
      const times = looks.map((look) => look.at)
      const newest = [...looks].sort((a, b) => b.at - a.at).find((look) => look.thumb || look.picture)
      const made = row(s, `looks:${s.id}`, 'looks', s.title, Math.min(...times), Math.max(...times), { at: 'looks', sessionId: s.id }, { n: looks.length, noun: looks.length === 1 ? 'look' : 'looks' })
      rows.push(newest ? { ...made, thumb: newest.thumb ?? newest.picture } : made)
    }

    // Plans and reports: each thread's own file, then those a thread wrote by hand.
    const seen = new Set<string>()
    const markdown = async (s: MadeSession, path: string): Promise<MadeRow | null> => {
      try {
        const [info, text] = await Promise.all([stat(path), head(path)])
        if (!info.isFile()) return null
        return row(s, `md:${path}`, isReport(path) ? 'report' : 'plan', markdownTitle(text) ?? s.title, info.birthtimeMs || info.mtimeMs, info.mtimeMs, { at: 'markdown', path })
      } catch {
        return null
      }
    }
    const own = [...threads.values()].filter((s) => s.planPath).slice(0, MADE_SOURCE_MAX)
    for (const found of await mapLimit(own, 16, (s) => markdown(s, s.planPath!))) {
      if (!found || found.open.at !== 'markdown') continue
      seen.add(found.open.path)
      rows.push(found)
    }
    const folders = new Set<string>()
    for (const s of threads.values()) {
      const project = s.projectId ? deps.project(s.projectId) : null
      const workspace = s.workspaceId ?? project?.workspaceId ?? null
      for (const base of [project?.cwd, workspace ? deps.workspacePath(workspace) : null]) {
        if (!base) continue
        folders.add(join(base, '.temp-code', 'plans'))
        folders.add(join(base, '.temp-code', 'reports'))
      }
    }
    const candidates: { path: string; mtime: number }[] = []
    for (const folder of folders) {
      const names = await readdir(folder).catch(() => [] as string[])
      const md = names.filter((name) => name.endsWith('.md')).map((name) => join(folder, name)).filter((path) => !seen.has(path))
      for (const one of await mapLimit(md, 16, async (path) => ({ path, mtime: (await stat(path).catch(() => null))?.mtimeMs ?? 0 }))) candidates.push(one)
    }
    candidates.sort((a, b) => b.mtime - a.mtime)
    const handMade = await mapLimit(candidates.slice(0, MADE_SOURCE_MAX), 16, async ({ path }) => {
      if (seen.has(path)) return null
      const text = await head(path).catch(() => '')
      // A file that names its maker in its frontmatter (`thread:`, `session:`, `sessionId:`) is that thread's, or no
      // thread's of this scope. Only a file that names none goes to the first id in its head that is a scope thread.
      const named = frontmatterThread(text)
      if (named) {
        const s = threads.get(named)
        return s ? markdown(s, path) : null
      }
      for (const token of text.match(/[A-Za-z0-9_-]{8,64}/g) ?? []) {
        const s = threads.get(token)
        if (s) return markdown(s, path)
      }
      return null
    })
    for (const found of handMade) {
      if (!found || found.open.at !== 'markdown' || seen.has(found.open.path)) continue
      seen.add(found.open.path)
      rows.push(found)
    }

    // Work documents, sheets and decks.
    const items = deps.canvasItems([...threads.keys()]).filter((item) => CANVAS_KIND[item.kind]).slice(0, MADE_SOURCE_MAX)
    const sources = new Set<string>()
    for (const item of items) {
      const s = threads.get(item.session_id)
      if (!s || sources.has(item.source)) continue
      sources.add(item.source)
      let source: unknown
      try {
        source = JSON.parse(item.source)
      } catch {
        continue
      }
      const workspaceId = item.workspace_id ?? house(s).workspaceId
      if (!workspaceId) continue
      rows.push(row(s, `work:${item.source}`, CANVAS_KIND[item.kind]!, item.title || basename(String((source as { path?: string }).path ?? '')) || s.title, item.created_at, item.updated_at, { at: 'work', workspaceId, source }))
    }

    return { rows: rows.sort(newestFirst), complete }
  }

  async function rowsOf(scope: MadeScope): Promise<MadeRow[]> {
    const key = JSON.stringify(scope)
    const kept = cache.get(key)
    if (kept && now() - kept.at < kept.keep) return kept.rows
    const { rows, complete } = await read(scope)
    cache.set(key, { at: now(), rows, keep: complete ? CACHE_MS : PARTIAL_MS })
    // Old scopes go: a window asks a few at a time.
    for (const [other, entry] of cache) if (now() - entry.at >= entry.keep) cache.delete(other)
    return rows
  }

  return {
    rowsOf,
    async list(params: MadeListParams): Promise<MadeList> {
      return pageOf(await rowsOf(params.scope), params)
    }
  }
}

export const newestFirst = (a: MadeRow, b: MadeRow): number => Number(!!b.pinned) - Number(!!a.pinned) || b.changedAt - a.changedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** `<changedAt>|<id>` of the last row a page held. */
export const cursorOf = (row: Pick<MadeRow, 'changedAt' | 'id' | 'pinned'>): string => `${row.pinned ? 'p' : ''}${row.changedAt}|${row.id}`

/** Filter, count and page rows already newest first. `inside` says a row's own words hold the text. */
export function pageOf(rows: readonly MadeRow[], params: Omit<MadeListParams, 'scope'>, inside?: (row: MadeRow) => boolean): MadeList {
  const text = params.text?.trim().toLowerCase()
  if (params.pinned !== undefined) rows = rows.filter((row) => !!row.pinned === params.pinned)
  const named = text ? rows.filter((row) => row.title.toLowerCase().includes(text) || row.by.title.toLowerCase().includes(text) || !!inside?.(row)) : rows
  const counts: MadeList['counts'] = {}
  for (const row of named) counts[row.kind] = (counts[row.kind] ?? 0) + 1
  const kinds = params.kind?.length ? new Set(params.kind) : null
  let shown = kinds ? named.filter((row) => kinds.has(row.kind)) : named
  if (params.cursor) {
    const at = params.cursor.indexOf('|')
    const after = { pinned: params.cursor.startsWith('p'), changedAt: Number(params.cursor.slice(0, at).replace(/^p/, '')), id: params.cursor.slice(at + 1) } as MadeRow
    if (at > 0 && Number.isFinite(after.changedAt)) shown = shown.filter((row) => newestFirst(after, row) < 0)
  }
  const limit = params.limit ?? 50
  const page = shown.slice(0, limit)
  return { rows: page, counts, ...(shown.length > limit ? { next: cursorOf(page[page.length - 1]!) } : {}) }
}
