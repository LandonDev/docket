import { z } from 'zod'

// Each merge keeps the 512 most recently edited workspaces and up to 128
// pages apiece. Eviction makes the merge commutative but not associative.
// A later edit can bring a row back without fields that only an evicted
// copy held. A final exchange converges on what the computers still hold.
// Fields gone from every copy cannot be recovered.
export const MAX_LAYOUT_KEYS = 512
const MAX_PAGES = 128
const RETENTION = 90 * 24 * 60 * 60 * 1000

// Each star and each tab has its own clock. Keep false values: a computer
// returning with an old star must not bring it back. Order is one choice.
export const isWindowKey = (id: string): boolean => /^(code|job):(local|web):/.test(id)
const localKey = z.string().max(512).regex(/^(?:(?:code|job):.+|chats|workChats)$/)
const key = localKey.refine(id => !isWindowKey(id))
const page = z.string().min(1).max(256).refine(id => !Object.hasOwn(Object.prototype, id))
const stamped = <T extends z.ZodType>(value: T) => z.object({ value, at: z.number().int().positive() })
const flag = stamped(z.boolean())
// A link key alone cannot tell a new window which copies left the group.
// These hints never override live identity. Null retires a former association.
const wireCode = key.refine(id => /^code:[^:]+:.+$/.test(id))
const lastLink = stamped(z.string().max(512).regex(/^code:[^:]+$/).nullable())
const entry = z.object({
  hidden: flag.optional(),
  // Null explicitly restores the default. Keep it so older local settings
  // cannot import the previous choice again. Never send a local logo path.
  color: stamped(z.union([z.number().int().min(0).max(8), z.string().regex(/^#[a-fA-F0-9]{6}$/)]).nullable()).optional(),
  mascot: stamped(z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).nullable()).optional(),
  // Light or dark for this workspace. Absent means the rule's default.
  scheme: stamped(z.enum(['dark', 'light', 'system'])).optional(),
  favorites: z.record(page, flag).refine(rows => Object.keys(rows).length <= MAX_PAGES).optional()
})
const schema = (key: z.ZodString) => z.object({
  links: z.record(wireCode, lastLink).refine(rows => Object.keys(rows).length <= MAX_LAYOUT_KEYS).optional(),
  order: stamped(z.array(key).max(MAX_LAYOUT_KEYS).refine(ids => new Set(ids).size === ids.length)).optional(),
  workspaces: z.record(key, entry).refine(rows => Object.keys(rows).length <= MAX_LAYOUT_KEYS).optional()
})
export const WorkspaceLayoutSchema = schema(key)
const WindowLayoutSchema = schema(localKey)
export type WorkspaceLayout = z.infer<typeof WorkspaceLayoutSchema>
export type LayoutEntry = z.infer<typeof entry>

export function parseWorkspaceLayout(raw: unknown, windowOnly = false, maxStamp = Infinity): WorkspaceLayout {
  if (!raw || typeof raw !== 'object') return {}
  const { order, workspaces, links } = raw as Record<string, unknown>
  const result: WorkspaceLayout = {}
  const parsed = (windowOnly ? WindowLayoutSchema : WorkspaceLayoutSchema).shape.order.safeParse(order)
  if (parsed.success && parsed.data && parsed.data.at <= maxStamp) result.order = parsed.data
  if (links && typeof links === 'object') {
    for (const [id, value] of Object.entries(links)) {
      const link = lastLink.safeParse(value)
      if (wireCode.safeParse(id).success && link.success && link.data.at <= maxStamp)
        (result.links ??= {})[id] = link.data
    }
  }
  if (workspaces && typeof workspaces === 'object') {
    for (const [id, value] of Object.entries(workspaces)) {
      if (!(windowOnly ? localKey : key).safeParse(id).success) continue
      const row = entry.safeParse(value)
      if (!row.success) continue
      // Reject future edits before they can move the removal cutoff. Zod
      // returns a copy, so filtering never changes the sender's record.
      for (const field of ['hidden', 'color', 'mascot', 'scheme'] as const)
        if (row.data[field] && row.data[field].at > maxStamp) delete row.data[field]
      if (row.data.favorites) {
        for (const [page, choice] of Object.entries(row.data.favorites))
          if (choice.at > maxStamp) delete row.data.favorites[page]
      }
      ;(result.workspaces ??= {})[id] = row.data
    }
  }
  return compactLayout(result)
}

function latest(row: LayoutEntry): number {
  let at = Math.max(row.hidden?.at ?? 0, row.color?.at ?? 0, row.mascot?.at ?? 0, row.scheme?.at ?? 0)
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
function compactLayout(layout: WorkspaceLayout): WorkspaceLayout {
  const rows = layout.workspaces
  let at = layout.order?.at ?? 0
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
    const keep = hidden || favorites || row.color || row.mascot || row.scheme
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
  let favorites = current.favorites
  for (const [id, choice] of Object.entries(incoming.favorites ?? {})) {
    if (newest(favorites?.[id], choice) === favorites?.[id]) continue
    if (favorites === current.favorites) favorites = { ...favorites }
    favorites![id] = choice
  }
  if (hidden === current.hidden && favorites === current.favorites && color === current.color && mascot === current.mascot && scheme === current.scheme) return current
  return { hidden, favorites, color, mascot, scheme }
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
  let workspaces = current.workspaces
  for (const [id, row] of Object.entries(incoming.workspaces ?? {})) {
    const before = workspaces?.[id] ?? {}
    const next = mergeLayoutEntry(before, row)
    if (before === next) continue
    if (workspaces === current.workspaces) workspaces = { ...workspaces }
    workspaces![id] = next
  }
  const merged = order === current.order && workspaces === current.workspaces && links === current.links
    ? current : { order, workspaces, links }
  const compact = compactLayout(merged)
  if (compact !== merged && JSON.stringify(compact) === JSON.stringify(current)) return current
  return compact
}
