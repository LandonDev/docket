import type { MadeList, MadeListParams, MadeRow, MadeScope } from '../../../shared/contract-resources-made'
import type { SessionMeta } from '../../../shared/events'

/** Resources (docs/agents/resources.md): a scope's threads, a page's title, and the paging of a list. */

export type MadeSession = Pick<SessionMeta, 'id' | 'parentId' | 'projectId' | 'workspaceId' | 'title' | 'provider' | 'model' | 'reasoning' | 'planPath' | 'masterId' | 'isMaster'>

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

export const newestFirst = (a: MadeRow, b: MadeRow): number => Number(!!b.pinned) - Number(!!a.pinned) || b.changedAt - a.changedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** `<changedAt>|<id>` of the last row a page held. */
export const cursorOf = (row: Pick<MadeRow, 'changedAt' | 'id' | 'pinned'>): string => `${row.pinned ? 'p' : ''}${row.changedAt}|${row.id}`

/** Filter, count and page rows already newest first. `inside` says a row's own words hold the text; `stack` puts rows
 *  that are one thing under one, before they are counted. */
export function pageOf(rows: readonly MadeRow[], params: Omit<MadeListParams, 'scope'>, inside?: (row: MadeRow) => boolean, stack: (rows: readonly MadeRow[]) => readonly MadeRow[] = (same) => same): MadeList {
  const text = params.text?.trim().toLowerCase()
  if (params.pinned !== undefined) rows = rows.filter((row) => !!row.pinned === params.pinned)
  const named = stack(text ? rows.filter((row) => row.title.toLowerCase().includes(text) || row.by.title.toLowerCase().includes(text) || !!inside?.(row)) : rows)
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
