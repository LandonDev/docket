import { z } from 'zod'
import { compactLayout, isWindowKey, MAX_LAYOUT_KEYS, MAX_NOTICES, MAX_PAGES, MAX_PLACES } from './workspaceLayoutMerge'

// The record's schema. Its merge is zod-free (workspaceLayoutMerge.ts): the first paint folds a record.
export { isWindowKey, MAX_LAYOUT_KEYS, mergeLayoutEntry, mergeWorkspaceLayout } from './workspaceLayoutMerge'

// Each star and each tab has its own clock. Keep false values: a computer
// returning with an old star must not bring it back. Order is one choice.
const localKey = z.string().max(512).regex(/^(?:(?:code|job):.+|chats|workChats)$/)
const key = localKey.refine(id => !isWindowKey(id))
const page = z.string().min(1).max(256).refine(id => !Object.hasOwn(Object.prototype, id))
const stamped = <T extends z.ZodType>(value: T) => z.object({ value, at: z.number().int().positive() })
const FOLDS = ['open', 'running', 'closed'] as const
const isPlace = (id: unknown): id is string => key.safeParse(id).success
const isFold = (fold: unknown): boolean => (FOLDS as readonly unknown[]).includes(fold)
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
  // A tab's side column: the order of its places (the job and its repos), and how each is folded. A place absent
  // from either keeps the default. A computer that does not know these fields drops them from what it reads and
  // keeps working; the newer ones keep their own copy.
  // Read leniently: a place this build cannot name (a key kind a newer computer added), a fold it does not know or
  // a place listed twice is dropped alone, and a field that is no such thing at all is dropped alone. Neither
  // refuses the row, or one new place would refuse every layout change of its tab.
  places: stamped(z.preprocess(
    ids => Array.isArray(ids) ? [...new Set(ids.filter(isPlace))].slice(0, MAX_PLACES) : ids,
    z.array(z.string())
  )).optional().catch(undefined),
  folds: stamped(z.preprocess(
    rows => rows && typeof rows === 'object' && !Array.isArray(rows)
      ? Object.fromEntries(Object.entries(rows).filter(([id, fold]) => isPlace(id) && isFold(fold)).slice(0, MAX_PLACES))
      : rows,
    z.record(z.string(), z.enum(FOLDS))
  )).optional().catch(undefined),
  favorites: z.record(page, flag).refine(rows => Object.keys(rows).length <= MAX_PAGES).optional()
})
// A limit line he closed (`limit:<provider>:<account>`) and what it showed then, so the close holds on his other
// computers. The window judges whether a line still shows that (doors/closed.ts); the record only carries it.
const notice = z.string().max(256).regex(/^limit:.+$/).refine(id => !Object.hasOwn(Object.prototype, id))
const closedNotice = stamped(z.string().min(1).max(8192))
const schema = (key: z.ZodString) => z.object({
  notices: z.record(notice, closedNotice).refine(rows => Object.keys(rows).length <= MAX_NOTICES).optional(),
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
  const { order, workspaces, links, notices } = raw as Record<string, unknown>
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
  if (notices && typeof notices === 'object') {
    for (const [id, value] of Object.entries(notices)) {
      const closed = closedNotice.safeParse(value)
      if (notice.safeParse(id).success && closed.success && closed.data.at <= maxStamp)
        (result.notices ??= {})[id] = closed.data
    }
  }
  if (workspaces && typeof workspaces === 'object') {
    for (const [id, value] of Object.entries(workspaces)) {
      if (!(windowOnly ? localKey : key).safeParse(id).success) continue
      const row = entry.safeParse(value)
      if (!row.success) continue
      // Reject future edits before they can move the removal cutoff. Zod
      // returns a copy, so filtering never changes the sender's record.
      for (const field of ['hidden', 'color', 'mascot', 'scheme', 'places', 'folds'] as const)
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
