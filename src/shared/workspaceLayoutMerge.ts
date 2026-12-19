import type { LayoutEntry, WorkspaceLayout } from './workspaceLayout'

// The workspace layout's merge, without the schema (workspaceLayout.ts), so the
// first paint can fold a record without carrying zod.
//
// Each merge keeps the 512 most recently edited workspaces and up to 128
// pages apiece. Eviction makes the merge commutative but not associative.
// A later edit can bring a row back without fields that only an evicted
// copy held. A final exchange converges on what the computers still hold.
// Fields gone from every copy cannot be recovered.
export const MAX_LAYOUT_KEYS = 512
export const MAX_PAGES = 128
export const MAX_NOTICES = 32
/** The places a tab's side column may order and fold: a job and its repos. */
export const MAX_PLACES = 64
/** How a place of a tab's side column is folded: everything, what is at work alone, its heading alone. */
export type PlaceFold = 'open' | 'running' | 'closed'
const RETENTION = 90 * 24 * 60 * 60 * 1000

export const isWindowKey = (id: string): boolean => /^(code|job):(local|web):/.test(id)

function latest(row: LayoutEntry): number {
  let at = Math.max(row.hidden?.at ?? 0, row.color?.at ?? 0, row.mascot?.at ?? 0, row.scheme?.at ?? 0, row.places?.at ?? 0, row.folds?.at ?? 0)
  for (const choice of Object.values(row.favorites ?? {})) at = Math.max(at, choice.at)
  return at
}

// A union of two valid records must itself fit on the wire.
function limit<T>(rows: Record<string, T>, cap: number, time: (item: T) => number): Record<string, T> {
  const list = Object.entries(rows)
  if (list.length <= cap) return rows
  list.sort(([a, x], [b, y]) => time(y) - time(x) || (a < b ? -1 : 1))
  return Object.fromEntries(list.slice(0, cap))
}

// Never use the receiver's clock. Resolve each field before expiring a
// removal, so even skewed clocks agree on both the winner and the cutoff.
export function compactLayout(layout: WorkspaceLayout): WorkspaceLayout {
  const rows = layout.workspaces
  let at = layout.order?.at ?? 0
  for (const closed of Object.values(layout.notices ?? {})) at = Math.max(at, closed.at)
  for (const row of Object.values(rows ?? {})) at = Math.max(at, latest(row))
  if (layout.links) {
    let links = layout.links
    for (const link of Object.values(links)) at = Math.max(at, link.at)
    for (const [id, link] of Object.entries(links)) {
      if (link.value !== null || link.at >= at - RETENTION) continue
      if (links === layout.links) links = { ...links }
      delete links[id]
    }
    links = limit(links, MAX_LAYOUT_KEYS, link => link.at)
    if (links !== layout.links || !Object.keys(links).length)
      layout = { ...layout, links: Object.keys(links).length ? links : undefined }
  }
  if (layout.notices) {
    // A close older than the retention speaks of a limit long over.
    const live = Object.entries(layout.notices).filter(([, closed]) => closed.at >= at - RETENTION)
    const notices = limit(Object.fromEntries(live), MAX_NOTICES, closed => closed.at)
    if (Object.keys(notices).length !== Object.keys(layout.notices).length)
      layout = { ...layout, notices: Object.keys(notices).length ? notices : undefined }
  }
  if (!rows) return layout
  const expired = (flag: { value: boolean; at: number }) => !flag.value && flag.at < at - RETENTION
  let kept = rows
  for (const [key, row] of Object.entries(rows)) {
    const hidden = row.hidden && !expired(row.hidden) ? row.hidden : undefined
    let favorites = row.favorites
    if (favorites) {
      const flags = Object.entries(favorites)
      const active = flags.filter(([, flag]) => !expired(flag))
      if (!active.length) favorites = undefined
      else if (active.length !== flags.length || flags.length > MAX_PAGES)
        favorites = limit(Object.fromEntries(active), MAX_PAGES, choice => choice.at)
    }
    const keep = hidden || favorites || row.color || row.mascot || row.scheme || row.places || row.folds
    if (keep && hidden === row.hidden && favorites === row.favorites) continue
    if (kept === rows) kept = { ...rows }
    if (keep) kept[key] = { ...row, hidden, favorites }
    else delete kept[key]
  }
  kept = limit(kept, MAX_LAYOUT_KEYS, latest)
  if (kept === rows && Object.keys(kept).length) return layout
  return { ...layout, workspaces: Object.keys(kept).length ? kept : undefined }
}

// Agree even when two computers choose in the same millisecond.
function newest<T extends { at: number; value: unknown }>(a: T | undefined, b: T | undefined): T | undefined {
  if (!b) return a
  if (!a || b.at > a.at || (b.at === a.at && JSON.stringify(b.value) > JSON.stringify(a.value))) return b
  return a
}

export function mergeLayoutEntry(current: LayoutEntry, incoming: LayoutEntry): LayoutEntry {
  const hidden = newest(current.hidden, incoming.hidden)
  const color = newest(current.color, incoming.color)
  const mascot = newest(current.mascot, incoming.mascot)
  const scheme = newest(current.scheme, incoming.scheme)
  // The side column's order and folds are one choice apiece, as the tabs' order is. A record from a computer that
  // does not know them carries neither, so it changes neither.
  const places = newest(current.places, incoming.places)
  const folds = newest(current.folds, incoming.folds)
  let favorites = current.favorites
  for (const [id, choice] of Object.entries(incoming.favorites ?? {})) {
    if (newest(favorites?.[id], choice) === favorites?.[id]) continue
    if (favorites === current.favorites) favorites = { ...favorites }
    favorites![id] = choice
  }
  if (hidden === current.hidden && favorites === current.favorites && color === current.color && mascot === current.mascot && scheme === current.scheme && places === current.places && folds === current.folds) return current
  return { hidden, favorites, color, mascot, scheme, places, folds }
}

/** Returns the same object on a replay, so neither sockets nor windows echo it. */
export function mergeWorkspaceLayout(current: WorkspaceLayout, incoming: WorkspaceLayout): WorkspaceLayout {
  const order = newest(current.order, incoming.order)
  let links = current.links
  for (const [id, link] of Object.entries(incoming.links ?? {})) {
    if (newest(links?.[id], link) === links?.[id]) continue
    if (links === current.links) links = { ...links }
    links![id] = link
  }
  let notices = current.notices
  for (const [id, closed] of Object.entries(incoming.notices ?? {})) {
    if (newest(notices?.[id], closed) === notices?.[id]) continue
    if (notices === current.notices) notices = { ...notices }
    notices![id] = closed
  }
  let workspaces = current.workspaces
  for (const [id, row] of Object.entries(incoming.workspaces ?? {})) {
    const before = workspaces?.[id] ?? {}
    const next = mergeLayoutEntry(before, row)
    if (before === next) continue
    if (workspaces === current.workspaces) workspaces = { ...workspaces }
    workspaces![id] = next
  }
  const merged = order === current.order && workspaces === current.workspaces && links === current.links && notices === current.notices
    ? current : { order, workspaces, links, notices }
  const compact = compactLayout(merged)
  if (compact !== merged && JSON.stringify(compact) === JSON.stringify(current)) return current
  return compact
}
