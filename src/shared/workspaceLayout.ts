import { z } from 'zod'

// Each star and each tab has its own clock. Keep false values: a computer
// returning with an old star must not bring it back. Order is one choice.
const key = z.string().max(512).regex(/^(?:(?:code|job):.+|chats|workChats)$/)
const page = z.string().min(1).max(256).refine(id => !Object.hasOwn(Object.prototype, id))
const stamped = <T extends z.ZodType>(value: T) => z.object({ value, at: z.number().int().positive() })
const flag = stamped(z.boolean())
const entry = z.object({
  hidden: flag.optional(),
  favorites: z.record(page, flag).optional(),
  // Retain the old key as a forwarding address for late offline edits.
  movedTo: stamped(key).optional()
})
export const WorkspaceLayoutSchema = z.object({
  order: stamped(z.array(key).refine(ids => new Set(ids).size === ids.length)).optional(),
  workspaces: z.record(key, entry).optional()
})
export type WorkspaceLayout = z.infer<typeof WorkspaceLayoutSchema>
export type LayoutEntry = z.infer<typeof entry>

export function parseWorkspaceLayout(raw: unknown): WorkspaceLayout {
  if (!raw || typeof raw !== 'object') return {}
  const { order, workspaces } = raw as Record<string, unknown>
  const result: WorkspaceLayout = {}
  const parsed = WorkspaceLayoutSchema.shape.order.safeParse(order)
  if (parsed.success && parsed.data) result.order = parsed.data
  if (workspaces && typeof workspaces === 'object') {
    for (const [id, value] of Object.entries(workspaces)) {
      if (!key.safeParse(id).success) continue
      const row = entry.safeParse(value)
      if (row.success) (result.workspaces ??= {})[id] = row.data
    }
  }
  return result
}

// Agree even when two computers choose in the same millisecond.
function newest<T extends { at: number; value: unknown }>(a: T | undefined, b: T | undefined): T | undefined {
  if (!b) return a
  if (!a || b.at > a.at || (b.at === a.at && JSON.stringify(b.value) > JSON.stringify(a.value))) return b
  return a
}

export function mergeLayoutEntry(current: LayoutEntry, incoming: LayoutEntry): LayoutEntry {
  const hidden = newest(current.hidden, incoming.hidden)
  const movedTo = newest(current.movedTo, incoming.movedTo)
  let favorites = current.favorites
  for (const [id, choice] of Object.entries(incoming.favorites ?? {})) {
    if (newest(favorites?.[id], choice) === favorites?.[id]) continue
    if (favorites === current.favorites) favorites = { ...favorites }
    favorites![id] = choice
  }
  if (hidden === current.hidden && favorites === current.favorites && movedTo === current.movedTo) return current
  return { hidden, favorites, movedTo }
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
  return order === current.order && workspaces === current.workspaces ? current : { order, workspaces }
}
