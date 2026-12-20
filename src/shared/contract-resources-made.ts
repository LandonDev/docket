import { z } from 'zod'

// Resources: what a master and its threads made for him (docs/agents/resources.md). In R1 nothing is stored: each
// host answers from what it already holds (pages, looks, plans, reports, Work documents) for the threads of a scope,
// and the window merges the hosts' answers. `resources.list` is the thread clean-up ledger's (contract-resources.ts).

const id = z.string().min(1).max(256)

export const MADE_KINDS = ['page', 'looks', 'plan', 'report', 'document', 'sheet', 'deck'] as const
export type MadeKind = (typeof MADE_KINDS)[number]

/** Rows a page holds at most; the host reads at most this many per source and scope. */
export const MADE_PAGE_MAX = 100
export const MADE_SOURCE_MAX = 500
export const MADE_TEXT_MAX = 200

export const MadeScopeSchema = z.union([
  z.object({ master: id }),
  z.object({ project: id }),
  z.object({ workspace: id })
])
export type MadeScope = z.infer<typeof MadeScopeSchema>

/** How a row opens, in the viewer each kind has today. */
export type MadeOpen =
  /** An `html_render` page of a thread (HtmlRenderViewer). */
  | { at: 'page'; sessionId: string; pageId: string }
  /** A prototype thread's pinned looks (its stage). */
  | { at: 'looks'; sessionId: string }
  /** A markdown file on this host: a plan or a report, read in the markdown reader. */
  | { at: 'markdown'; path: string }
  /** A Work document, sheet or deck, opened in its job's Files. `source` is a CanvasSource as the canvas keeps it. */
  | { at: 'work'; workspaceId: string; source: unknown }

export interface MadeRow {
  /** Stable for the row's source on this host: `page:<session>:<page>`, `looks:<session>`, `md:<path>`, `work:<key>`. */
  id: string
  kind: MadeKind
  title: string
  /** The thread that made it, as it stands now. */
  by: { sessionId: string; title: string; provider: string; model: string; reasoning: string | null }
  /** Where it is housed: its thread's master, else its project. */
  house: { masterId: string | null; projectId: string | null; workspaceId: string | null }
  madeAt: number
  changedAt: number
  /** What it holds in its kind's own words (4 looks). */
  count?: { n: number; noun: string }
  /** A small picture of it that already exists on its host (a look's thumb), for the previews view. */
  thumb?: string
  open: MadeOpen
}

export interface MadeList {
  rows: MadeRow[]
  /** The next page's cursor; absent on the last page. */
  next?: string
  /** Every kind's count under the same text, so the kind filter can say what each holds. */
  counts: Partial<Record<MadeKind, number>>
}

export const MadeListParamsSchema = z.object({
  scope: MadeScopeSchema,
  kind: z.array(z.enum(MADE_KINDS)).max(MADE_KINDS.length).optional(),
  text: z.string().max(MADE_TEXT_MAX).optional(),
  cursor: z.string().max(512).optional(),
  limit: z.number().int().min(1).max(MADE_PAGE_MAX).optional()
})
export type MadeListParams = z.infer<typeof MadeListParamsSchema>

export const ResourcesMadeRequestSchemas = [
  // → MadeList: the scope's resources on this host, newest first, paged by `cursor`.
  z.object({ id: z.string(), method: z.literal('resources.made.list'), params: MadeListParamsSchema })
] as const
