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
const entry = z.object({
  hidden: flag.optional(),
  favorites: z.record(page, flag).refine(rows => Object.keys(rows).length <= MAX_PAGES).optional()
})
const schema = (key: z.ZodString) => z.object({
  order: stamped(z.array(key).max(MAX_LAYOUT_KEYS).refine(ids => new Set(ids).size === ids.length)).optional(),
  workspaces: z.record(key, entry).refine(rows => Object.keys(rows).length <= MAX_LAYOUT_KEYS).optional()
})
export const WorkspaceLayoutSchema = schema(key)
const WindowLayoutSchema = schema(localKey)
export type WorkspaceLayout = z.infer<typeof WorkspaceLayoutSchema>
export type LayoutEntry = z.infer<typeof entry>

export function parseWorkspaceLayout(raw: unknown, windowOnly = false, maxStamp = Infinity): WorkspaceLayout {
  if (!raw || typeof raw !== 'object') return {}
  const { order, workspaces } = raw as Record<string, unknown>
  const result: WorkspaceLayout = {}
  const parsed = (windowOnly ? WindowLayoutSchema : WorkspaceLayoutSchema).shape.order.safeParse(order)
  if (parsed.success && parsed.data && parsed.data.at <= maxStamp) result.order = parsed.data
  if (workspaces && typeof workspaces === 'object') {
    for (const [id, value] of Object.entries(workspaces)) {
      if (!(windowOnly ? localKey : key).safeParse(id).success) continue
      const row = entry.safeParse(value)
      if (!row.success) continue
      // Reject future edits before they can move the removal cutoff. Zod
      // returns a copy, so filtering never changes the sender's record.
      if (row.data.hidden && row.data.hidden.at > maxStamp) delete row.data.hidden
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
  let at = row.hidden?.at ?? 0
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
  if (!rows) return layout
  let at = layout.order?.at ?? 0
  for (const row of Object.values(rows)) at = Math.max(at, latest(row))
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
    if ((hidden || favorites) && hidden === row.hidden && favorites === row.favorites) continue
    if (kept === rows) kept = { ...rows }
    if (hidden || favorites) kept[key] = { hidden, favorites }
    else delete kept[key]
  }
  kept = limit(kept, MAX_LAYOUT_KEYS, latest)
  if (kept === rows && Object.keys(kept).length) return layout
  return { order: layout.order, workspaces: Object.keys(kept).length ? kept : undefined }
}

// Agree even when two computers choose in the same millisecond.
function newest<T extends { at: number; value: unknown }>(a: T | undefined, b: T | undefined): T | undefined {
  if (!b) return a
  if (!a || b.at > a.at || (b.at === a.at && JSON.stringify(b.value) > JSON.stringify(a.value))) return b
  return a
}

export function mergeLayoutEntry(current: LayoutEntry, incoming: LayoutEntry): LayoutEntry {
  const hidden = newest(current.hidden, incoming.hidden)
  let favorites = current.favorites
  for (const [id, choice] of Object.entries(incoming.favorites ?? {})) {
    if (newest(favorites?.[id], choice) === favorites?.[id]) continue
    if (favorites === current.favorites) favorites = { ...favorites }
    favorites![id] = choice
  }
  if (hidden === current.hidden && favorites === current.favorites) return current
  return { hidden, favorites }
}

/** Returns the same object on a replay, so neither sockets nor windows echo it. */
export function mergeWorkspaceLayout(current: WorkspaceLayout, incoming: WorkspaceLayout): WorkspaceLayout {
  const order = newest(current.order, incoming.order)
  let workspaces = current.workspaces
  for (const [id, row] of Object.entries(incoming.workspaces ?? {})) {
    const before = workspaces?.[id] ?? {}
    const next = mergeLayoutEntry(before, row)
    if (before === next) continue
    if (workspaces === current.workspaces) workspaces = { ...workspaces }
    workspaces![id] = next
  }
  const merged = order === current.order && workspaces === current.workspaces ? current : { order, workspaces }
  const compact = compactLayout(merged)
  if (compact !== merged && JSON.stringify(compact) === JSON.stringify(current)) return current
  return compact
}
