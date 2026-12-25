import { z } from 'zod'
import { BoardOps } from './board'
import { PictureOps } from './contract-resources-pictures'

// Resources: what a master and its threads made for him (docs/agents/resources.md). Each host reads its saved
// files and the plans, reports, pages, looks and Work documents still in place,
// and the window merges the hosts' answers. `resources.list` is the thread clean-up ledger's (contract-resources.ts).

const id = z.string().min(1).max(256)

export const MADE_KINDS = ['page', 'looks', 'plan', 'report', 'document', 'sheet', 'deck', 'run', 'file', 'board'] as const
export type MadeKind = (typeof MADE_KINDS)[number]

/** Rows a page holds at most; the host reads at most this many per source and scope. */
export const MADE_PAGE_MAX = 100
export const MADE_TEXT_MAX = 200

export const MadeScopeSchema = z.union([z.object({ master: id }), z.object({ project: id }), z.object({ workspace: id })])
export type MadeScope = z.infer<typeof MadeScopeSchema>

/** How a row opens, in the viewer each kind has today. */
export type MadeOpen =
  | { at: 'saved' }
  /** An `html_render` page of a thread (One Docket's page reader, oneDocket/features/resources/page.tsx). */
  | { at: 'page'; sessionId: string; pageId: string }
  /** A prototype thread's pinned looks (its stage). */
  | { at: 'looks'; sessionId: string }
  /** A markdown file on this host: a plan or a report, read in the markdown reader. */
  | { at: 'markdown'; path: string }
  /** A Work document, sheet or deck, opened in its job's Files. `source` is a CanvasSource as the canvas keeps it. */
  | { at: 'work'; workspaceId: string; source: unknown }

/** How much of what a page was about its row carries, on one line; the open page has it whole. */
export const ABOUT_LINE_MAX = 200

/** An earlier page of a master under the same title (`MadeRow.earlier`): what differs from the newest. */
export type MadeVersion = Pick<MadeRow, 'id' | 'title' | 'madeAt' | 'changedAt' | 'open' | 'shown' | 'about'>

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
  previews?: { light: string; dark: string }
  filed?: boolean
  pinned?: boolean
  seen?: boolean
  archived?: boolean
  private?: boolean
  open: MadeOpen
  /** A page a master showed in its own transcript. */
  shown?: true
  /** What a shown page was about, one line: his message its turn answered, else the master's own first sentence. */
  about?: string
  /** The same title shown before, newest first: one row stands for them all. */
  earlier?: MadeVersion[]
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
  pinned: z.boolean().optional(),
  cursor: z.string().max(8192).optional(),
  limit: z.number().int().min(1).max(MADE_PAGE_MAX).optional()
})
export type MadeListParams = z.infer<typeof MadeListParamsSchema>

export const RESOURCE_FILES_MAX = 50
export const ResourceInput = z
  .object({
    path: z.string().min(1).optional(),
    paths: z.array(z.string().min(1)).min(1).max(RESOURCE_FILES_MAX).optional(),
    title: z.string().optional(),
    kind: z.enum(['file', 'pictures', 'page', 'report', 'plan']).optional(),
    note: z.string().optional()
  })
  .strict()
// board_edit: no board and a title makes one; `rev` is the one last seen, and a newer board comes back whole as text.
export const BoardEditInput = z
  .object({ board: id.optional(), title: z.string().max(200).optional(), rev: z.number().int().min(0).optional(), ops: BoardOps.optional(), undo: z.boolean().optional() })
  .strict()
export const ResourceCall = z.discriminatedUnion('tool', [
  z.object({ tool: z.literal('resource_file'), args: ResourceInput }),
  z.object({ tool: z.literal('resources_list'), args: z.object({ text: z.string().max(MADE_TEXT_MAX).optional() }).strict() }),
  z.object({ tool: z.literal('resource_read'), args: z.object({ id }).strict() }),
  z.object({ tool: z.literal('board_edit'), args: BoardEditInput }),
  z.object({ tool: z.literal('pictures_edit'), args: z.object({ set: id, ops: PictureOps }).strict() })
])
export type ResourceCall = z.infer<typeof ResourceCall>
export const ResourceAction = z.discriminatedUnion('act', [
  z.object({ act: z.literal('open'), id }),
  z.object({ act: z.literal('pin'), id, on: z.boolean() }),
  z.object({ act: z.literal('rename'), id, title: z.string().trim().min(1).max(200) }),
  z.object({ act: z.literal('destinations'), id }),
  z.object({ act: z.literal('move'), id, to: id }),
  z.object({ act: z.literal('trash'), id }),
  z.object({ act: z.literal('undo'), id }),
  z.object({ act: z.literal('keep'), sessionId: id, pageId: id }),
  z.object({ act: z.literal('backfill'), master: id.optional(), confirm: id.optional() })
])
export type ResourceAction = z.infer<typeof ResourceAction>
export type ResourceEstimate = {
  token: string
  groups: { title: string; count: number; bytes: number }[]
  count: number
  bytes: number
  filed: number
  failed: number
}
/** What an opened page of a master says with it: what it was about, whole, and the row of its thread it was shown at
 *  (absent once the thread is gone). */
export type ShownAt = { about?: string; at?: { sessionId: string; seq: number } }
export type ResourceView =
  | ({ html: string } & ShownAt)
  // A run record: its page from the house kit, drawn by the host as a stored page the window shows by its usual URL.
  // Or a master's live page as its transcript draws it; `kit` 0 is a page written by hand.
  | ({ page: { sessionId: string; pageId: string; title: string; kit: number } } & ShownAt)
  | { set: string }
  | { text: string }
  | { workspaceId: string; source: unknown }
export const ResourcesMadeRequestSchemas = [
  z.object({ id: z.string(), method: z.literal('app.resource'), params: z.object({ sessionId: id, call: ResourceCall }) }),
  z.object({ id: z.string(), method: z.literal('resources.made.change'), params: ResourceAction }),
  // → MadeList: the scope's resources on this host, newest first, paged by `cursor`.
  z.object({ id: z.string(), method: z.literal('resources.made.list'), params: MadeListParamsSchema })
] as const
