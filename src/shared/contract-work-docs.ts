import { z } from 'zod'
import { CanvasSourceSchema } from './work/canvas'
import { EDITED_WITHIN, FIND_BY, FIND_GROUPS, FIND_KINDS, FIND_SORTS, FIND_WHERE, type FindEntry } from './work/docFind'
import { request, type CapsOf, type RelayOf } from './work/wire'

/**
 * The docs pillar's wire (docs/agents/work-docs.md): a document open in a
 * canvas or the Docs view, its live socket carried over the host's own link,
 * its comment threads, and who the agent writes as. Its methods are
 * `work.docs.<verb>` and its push `work.docs`; src/shared/work/wire.ts has
 * the helpers and the rules.
 *
 * A source is a LifeOS document (`{ at: 'lifeos', table: 'docs' }`), a
 * LifeOS project note that is a document (`table: 'projectDocs'`), or a
 * `.tcdoc` on this host. Every method names the source, not a canvas item, so
 * the Docs view opens a document with no thread. A mail's or a chat's
 * attachment read as a document is the one exception: the window names the
 * attachment's own source with the item that shows it (`itemId`).
 */

/** How the agent's own ideas land: written with Undo, or waiting as suggestions. A shared document always suggests. */
export type DocMode = 'suggests' | 'writes'

/** The last direct write an agent made, for the "Wrote 2 sections, 2:04 PM" line and its Undo. */
export interface DocWritten {
  text: string
  at: number
  /** the version cut just before the write: its Undo restores it (`work.history.restore`) */
  versionId: string
  /** the version cut just after it: Undo goes back only while the live text is still this (his words since would go too) */
  after?: string
}

export interface DocOpen {
  /** the Work service's name for it: a LifeOS doc id, or `file:<hash>` for a `.tcdoc` */
  doc: string
  /** the source to name in later calls: a project note resolves to its document */
  source: z.infer<typeof CanvasSourceSchema>
  title: string
  /** edit, or view for a caller that may only read */
  role: 'edit' | 'view'
  /** others can edit it: the agent's own ideas wait as suggestions */
  shared: boolean
  mode: DocMode
  written: DocWritten | null
  /** this caller's principal, as the document's comment rows name it */
  me: string
  /** words for each principal the document's rows name, as history's answers carry */
  names: Record<string, string>
  /**
   * The highest document schema the serving host reads and writes (work-kit `DOCUMENT_SCHEMA`); a
   * host from before the schema gate says nothing, which is 0. The editor offers nothing of a schema
   * above it (docs/agents/work-docs.md "The schema gate").
   */
  schema?: number
}

/** A LifeOS note kept as markdown, drawn read only in the document's place (`work.docs.note`). */
export interface DocNote {
  title: string
  markdown: string
  /** off: block documents are off in LifeOS; long: longer than LifeOS makes a document of */
  why: 'off' | 'long'
  /** its open would make it a document now (block documents came on since it was drawn) */
  canMake: boolean
}

export interface DocToken {
  token: string
  /** ms since the epoch */
  expiresAt: number
}

/** What `work.docs.open {ready}` adds to its answer: the editor's relayed socket, made for `schema`, and its first token. */
export interface DocReady {
  socket: string
  token: DocToken
  schema?: number
  /** its frames come as `work.docs.frames` pushes (asked with `ready.push`) */
  push?: true
}

/** A thread row as the shared editor reads it (work-kit `ThreadRow`); ids are the store's own. */
export interface DocThreadRow {
  thread: {
    publicId: string
    quote?: string
    resolved: boolean
    resolvedAt: number | null
    resolvedByMemberId: string | null
    createdAt: number
    updatedAt: number
    deletedAt: number | null
  }
  comments: Array<{
    publicId: string
    body: string
    authorMemberId: string
    reactions: Array<{ emoji: string; createdAt: number; memberIds: string[] }>
    createdAt: number
    updatedAt: number
    deletedAt: number | null
  }>
}

/** A change to a document's threads, one of the shared editor's writes (`ThreadWriteApi`). */
export const DocThreadOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('create'), body: z.string().min(1).max(40_000), quote: z.string().max(2000).optional() }),
  z.object({ op: z.literal('reply'), threadId: z.string().min(1).max(64), body: z.string().min(1).max(40_000) }),
  z.object({ op: z.literal('edit'), commentId: z.string().min(1).max(64), body: z.string().min(1).max(40_000) }),
  z.object({ op: z.literal('deleteComment'), commentId: z.string().min(1).max(64) }),
  z.object({ op: z.literal('deleteThread'), threadId: z.string().min(1).max(64) }),
  z.object({ op: z.literal('resolve'), threadId: z.string().min(1).max(64), resolved: z.boolean() }),
  z.object({ op: z.literal('react'), commentId: z.string().min(1).max(64), emoji: z.string().min(1).max(16), reacted: z.boolean() })
])
export type DocThreadOp = z.infer<typeof DocThreadOpSchema>

/** What `work.docs.find` answers (main/server/work/docs/find.ts). */
export interface FindAnswer {
  entries: FindEntry[]
  projects: { id: string; name: string }[]
  /** text matches for `query`: an entry's key and the words around its first match */
  hits: { key: string; snippet: string }[]
  /** false when a place held more than was read */
  complete: boolean
  /** why LifeOS's part is missing, when it is */
  lifeos?: string
}

const id = z.string().min(1).max(200)
const list = <T extends readonly [string, ...string[]]>(values: T) => z.array(z.enum(values)).max(values.length).optional()

/** A view's filters (shared/work/docFind.ts `FindFilter`). */
export const FindFilterSchema = z.object({
  projects: z.array(z.string().max(64)).max(200).optional(),
  kinds: list(FIND_KINDS),
  where: list(FIND_WHERE),
  shared: z.boolean().optional(),
  by: list(FIND_BY),
  within: z.enum(EDITED_WITHIN).optional(),
  after: z.number().int().optional(),
  before: z.number().int().optional(),
  review: z.boolean().optional(),
  held: z.boolean().optional()
})
/** What a saved view keeps (`FindSpec`). */
export const FindSpecSchema = z.object({
  query: z.string().max(500),
  filter: FindFilterSchema,
  group: z.enum(FIND_GROUPS),
  sort: z.enum(FIND_SORTS),
  layout: z.enum(['list', 'table'])
})

/** One relayed socket's frames, each a Hocuspocus message in base64. */
const frames = z.array(z.string().max(6_000_000)).max(200)
const socketId = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/)
/**
 * The canvas item that shows a mail's or a chat's attachment, when `source` names that attachment: the host finds the
 * document it read the file into by the item (work/docs/target.ts `attachmentPathOf`), so no path of its data
 * directory crosses the wire.
 */
const itemId = z.string().min(1).max(80).optional()

export const DocsRequestSchemas = [
  /** → DocOpen */
  /**
   * `ready`: the answer also carries `ready` (`DocReady`), the editor's relayed socket and its first token, made as
   * `work.docs.connect` (with `ready.schema`) and `work.docs.token` make them, when the host can make them now.
   */
  request('work.docs.open', z.object({ source: CanvasSourceSchema, itemId, ready: z.object({ schema: z.number().int().min(0).max(1000).optional(), push: z.literal(true).optional() }).optional() })),
  /** → DocNote | null: a LifeOS note LifeOS keeps as markdown, its text to draw read only; null for anything else */
  request('work.docs.note', z.object({ source: CanvasSourceSchema })),
  /** → DocToken: a collaboration token for the document, as this caller (edit, or view for a read-only key) */
  request('work.docs.token', z.object({ source: CanvasSourceSchema, itemId })),
  /** → { socket, push? }: a socket to the document on the host that serves it, relayed over this link */
  /** `schema`: the highest document schema the window's editor knows; the host says it to the service for it */
  /** `push`: the service's frames come as `work.docs.frames` pushes to this window's socket, with no `recv`; the answer says `push: true` when they do */
  request('work.docs.connect', z.object({ source: CanvasSourceSchema, itemId, schema: z.number().int().min(0).max(1000).optional(), push: z.literal(true).optional() })),
  /**
   * → { ok: true; stored?: number }: frames for the relayed socket, in order. `stored`: answered once the service has
   * applied every frame the socket sent and stored the document (a tab's close awaits it before anything judges the
   * file), with `stored` the time the service read that store back (epoch ms): what a document's save line says, and
   * `merged` when a store took in a change made where the file is kept (docs/agents/work-files.md).
   */
  request('work.docs.send', z.object({ socket: socketId, frames, stored: z.literal(true).optional() })),
  /** → { ok: true; stored: number }: his Replace on a file document's save that stopped at a change made there: his document is stored over it */
  request('work.docs.overrule', z.object({ socket: socketId })),
  /** → { frames, closed? }: what the socket received since the last ask; waits up to 20 s for something */
  request('work.docs.recv', z.object({ socket: socketId })),
  /** → { ok: true } */
  request('work.docs.close', z.object({ socket: socketId })),
  /** → { rows: DocThreadRow[]; names }: names for each author a row holds */
  request('work.docs.threads', z.object({ source: CanvasSourceSchema, itemId })),
  /** → the row made (create), the comment made (reply), or { ok: true } */
  request('work.docs.thread', z.object({ source: CanvasSourceSchema, change: DocThreadOpSchema })),
  /** → DocOpen: how the agent's own ideas land on this document */
  request('work.docs.mode', z.object({ source: CanvasSourceSchema, mode: z.enum(['suggests', 'writes']) })),
  /** → { ok: true }: a LifeOS document's new title (a .tcdoc is named by its file) */
  request('work.docs.rename', z.object({ source: CanvasSourceSchema, title: z.string().trim().min(1).max(200) })),
  /** → { ok: true }: the agent's last write is settled; the bar stops offering its Undo */
  /**
   * → { ok: true, undone? }: the agent's write line goes. `undo`: first the version before the write is restored, only
   * while the document is still as the agent left it (`undone` says whether it was), in one turn of the document.
   * `after`: the write the window's line shows (`DocWritten.after`); a line the host holds for another write is left
   * as it is, and an Undo with no `after` restores nothing.
   */
  request('work.docs.dismiss', z.object({ source: CanvasSourceSchema, undo: z.literal(true).optional(), after: z.string().min(1).max(64).optional() })),
  /** → { source, title }: a new LifeOS document in the sector, or in a project */
  request('work.docs.create', z.object({ sector: z.string().min(1).max(32), projectId: z.string().min(1).max(64).optional(), title: z.string().min(1).max(200) })),
  /** → FindAnswer (main/server/work/docs/find.ts): what a Work workspace lists, and with `query` the text matches; `refresh` reads LifeOS's catalog afresh */
  request('work.docs.find', z.object({ workspaceId: id, query: z.string().max(500).optional(), refresh: z.boolean().optional() })),
  /** → { views: SavedFindView[] }: the workspace's saved views, which the Files place reads as its saved searches; these three answer a window a release behind */
  request('work.docs.views', z.object({ workspaceId: id })),
  /** → SavedFindView: a new view, or one renamed and rewritten */
  request('work.docs.saveView', z.object({ workspaceId: id, id: id.optional(), name: z.string().trim().min(1).max(80), spec: FindSpecSchema })),
  /** → { ok: true } */
  request('work.docs.dropView', z.object({ workspaceId: id, id }))
] as const

/** Something changed on a document a screen may hold: its threads, its pending suggestions, or the agent's last write. */
export type DocsPush = { push: 'work.docs'; doc: string; threads?: true; branches?: true; written?: DocWritten | null; mode?: DocMode }
/**
 * A relayed socket's frames, pushed to the one window socket that asked for them (`push: true` on `work.docs.connect`
 * or `work.docs.open`'s `ready`), at once and in order: `seq` counts from 1 per socket, and a window that sees a gap
 * closes the socket so its editor makes another. `closed`: the socket is closed, and no push comes after it.
 */
export type DocsFramesPush = { push: 'work.docs.frames'; socket: string; seq: number; frames: string[]; closed?: { code: number; reason: string } }

export const DOCS_CAPS = {
  'work.docs.open': 'read',
  'work.docs.note': 'read',
  'work.docs.token': 'read',
  'work.docs.connect': 'read',
  'work.docs.send': 'read',
  'work.docs.overrule': 'operate',
  'work.docs.recv': 'read',
  'work.docs.close': 'read',
  'work.docs.threads': 'read',
  'work.docs.thread': 'operate',
  'work.docs.mode': 'operate',
  'work.docs.rename': 'operate',
  'work.docs.dismiss': 'operate',
  'work.docs.create': 'operate',
  'work.docs.find': 'read',
  'work.docs.views': 'read',
  'work.docs.saveView': 'operate',
  'work.docs.dropView': 'operate'
} satisfies CapsOf<typeof DocsRequestSchemas>
export const DOCS_RELAY = {} satisfies RelayOf<typeof DocsRequestSchemas>
