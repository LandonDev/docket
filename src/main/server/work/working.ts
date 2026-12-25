import { createHash } from 'node:crypto'
import { basename, resolve, sep } from 'node:path'
import { z } from 'zod'
import type { WorkingWhere } from '@shared/contract-work-working'
import type { SessionMeta } from '@shared/events'
import { CanvasKindSchema, CanvasSourceSchema, canvasSourcePath, type CanvasItem, type CanvasKind, type CanvasSource } from '@shared/work/canvas'
import { threadCanvasOf } from '@shared/work/files'
import { carriesJob } from '@shared/work/sessionScope'
import { WORKING_EFFECTS, WORKING_MAX, touched, workingKey, type WorkingEffect, type WorkingOn, type WorkingThing } from '@shared/work/working'
import type { CtxPart, WorkPartDeps } from './ctx'
import { WatchHub } from './watching'
import type { WorkCtx } from './modules'

/**
 * `ctx.working`: what each Work subagent is working on (docs/agents/work-subagent-file.md), kept from its own tool
 * calls. A tool reports through `ToolCtx.touch` once its target is resolved and admitted and its effect is true
 * (`tools.call` in ctx.ts supplies it); the keeper folds the report with the shared rule (`touched`), keeps each
 * thing's private source behind an opaque ref in `sessions.working_json`, and puts the safe part on the subagent's
 * session row (`SessionMeta.working`: refs, kinds, the pane's item and the effect, never a title or a path).
 *
 * Only a Work subagent records, and only when its whole ancestry is on this host: a child whose parent row is
 * missing or elsewhere keeps today's path. A thing's `item` is never stored: it is looked up in the root's pane by
 * kind and source each time the row is projected, so a draft the mail watcher seats a moment after the call, a
 * closed tab and a reopened one all read true.
 */

/** What a tool says it did, after its target is resolved and admitted. `item`: the pane's item when the tool has it; a thread's own item (`{ at: 'thread' }`) is known by it alone. */
export interface TouchReport {
  kind: CanvasKind
  source: CanvasSource
  item?: string
  effect: WorkingEffect
  /** its name, when the tool knows it: kept on the host for a tab drawn from the record, never on the row */
  title?: string
}

/**
 * The path this host checks against a caller's fence for a thing, or null when it names none here: a file of another
 * computer, or in this host's Windows VM (a Windows path on a host that is not Windows), is checked by the host that
 * holds it, as Files reads it. One rule for the watch's names and touches and for the seat.
 */
export function pathCheckedHere(source: CanvasSource, host: string): string | null {
  if (source.at === 'file' && (source.host !== host || (/^[A-Za-z]:\\/.test(source.path) && process.platform !== 'win32'))) return null
  return canvasSourcePath(source)
}

/** The report for an item a tool reached: its kind, its source and the item itself. */
export const itemTouch = (item: Pick<CanvasItem, 'id' | 'kind' | 'source' | 'title'>, effect: WorkingEffect): TouchReport => ({ kind: item.kind, source: item.source, item: item.id, effect, title: item.title })

/**
 * What a LifeOS add-on call made, read from LifeOS's own answer (its tools answer JSON in their first text part):
 * a draft written or rewritten, a document added or rewritten, a sheet's cells written or suggested. Null for any
 * other tool, an error, or an answer it cannot read: then nothing is recorded, never a guess.
 */
export function addonTouch(tool: string, result: { content?: readonly unknown[]; isError?: boolean }): TouchReport | null {
  if (result.isError) return null
  const first = result.content?.[0] as { type?: unknown; text?: unknown } | undefined
  if (first?.type !== 'text' || typeof first.text !== 'string') return null
  let said: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(first.text)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    said = parsed as Record<string, unknown>
  } catch {
    return null
  }
  const id = (key: string): string | null => (typeof said[key] === 'string' && (said[key] as string).length > 0 && (said[key] as string).length <= 200 ? (said[key] as string) : null)
  const title = typeof said.subject === 'string' && said.subject.trim() ? { title: said.subject.trim().slice(0, 300) } : {}
  switch (tool) {
    case 'draft_mail':
    case 'update_mail_draft': {
      const draft = id('id')
      return draft ? { kind: 'mail', source: { at: 'lifeos', table: 'outbox', id: draft }, effect: 'write', ...title } : null
    }
    case 'add_doc': {
      const doc = id('id')
      return doc ? { kind: 'document', source: { at: 'lifeos', table: 'docs', id: doc }, effect: 'write' } : null
    }
    case 'update_project_doc': {
      const doc = id('updated')
      return doc ? { kind: 'document', source: { at: 'lifeos', table: 'projectDocs', id: doc }, effect: said.mode === 'branch' ? 'suggest' : 'write' } : null
    }
    case 'write_sheet_range':
    case 'suggest_sheet_cells': {
      const sheet = id('id')
      return sheet ? { kind: 'sheet', source: { at: 'lifeos', table: 'sheets', id: sheet }, effect: tool === 'suggest_sheet_cells' || said.mode === 'suggest' ? 'suggest' : 'write' } : null
    }
    default:
      return null
  }
}

/** A thing as the host keeps it: the row's part, and the private source behind the ref. */
export interface KeptThing {
  ref: string
  kind: CanvasKind
  effect: WorkingEffect
  source: CanvasSource
  /** a thread's own item: its id, which is its identity */
  item?: string
  title?: string
  /** the item a file of another host was seated as here, a copy whose own source is the copy's path (`work.watch.seat`) */
  seat?: string
  /** when that copy was last made (epoch ms) */
  seatAt?: number
}

/** One touch as the watch wire hears it (milestone 2's `work.touch`): the subagent, its pane, the thing, where and when. */
export interface WorkingTouch {
  sessionId: string
  pane: string
  ref: string
  kind: CanvasKind
  item?: string
  effect: WorkingEffect
  where?: WorkingWhere
  at: number
  /** the thing's source, for each watcher's fence: never sent (the record may not keep this thing, a read after a write) */
  source: CanvasSource
}

const KeptSchema = z.object({
  ref: z.string().min(1).max(80),
  kind: CanvasKindSchema,
  effect: z.enum(WORKING_EFFECTS),
  source: CanvasSourceSchema,
  item: z.string().min(1).max(200).optional(),
  title: z.string().max(300).optional(),
  seat: z.string().min(1).max(200).optional(),
  seatAt: z.number().int().nonnegative().optional()
})

/** A source as the canvas store compares it (store.ts `open`): its parsed JSON, in the schema's key order. */
const sourceKey = (source: CanvasSource): string => JSON.stringify(CanvasSourceSchema.parse(source))

/** The opaque ref of a thing: the same thing gives the same ref across restarts, and the ref says nothing of it. */
export function refOf(kind: CanvasKind, source: CanvasSource, item?: string): string {
  const id = source.at === 'thread' ? `item:${item ?? ''}` : sourceKey(source)
  return createHash('sha256').update(`${kind}\0${id}`).digest('base64url').slice(0, 16)
}

/** A stored record read back: what does not parse is dropped, never thrown. */
export function parseWorking(json: string | null | undefined): KeptThing[] {
  if (!json) return []
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  const out: KeptThing[] = []
  for (const entry of raw) {
    const parsed = KeptSchema.safeParse(entry)
    if (!parsed.success || (parsed.data.source.at === 'thread' && !parsed.data.item)) continue
    if (out.some((t) => t.ref === parsed.data.ref)) continue
    out.push(parsed.data)
    if (out.length === WORKING_MAX) break
  }
  return out
}

/** What the keeper asks of the host. */
export interface WorkingDeps {
  session(id: string): SessionMeta | null
  /** the stored record, as `Store.sessionWorking` */
  stored(id: string): string | null
  store(id: string, json: string | null): void
  /** bumped when the sessions table was written in a way no row change describes (a move, an import): every record is read again */
  version(): number
  /** the thread whose pane a thread's items show in */
  paneOf(id: string): string
  /** a thread's own children, for the subagents of a pane */
  children(id: string): string[]
  /** the pane's open items, in tab order */
  paneItems(pane: string): CanvasItem[]
  /** says these subagents' own rows again, and no root's */
  publish(ids: string[]): void
  /** Work's switch on this host: off, nothing records */
  enabled(): boolean
  now?(): number
}

export class WorkingKeeper {
  private kept = new Map<string, readonly KeptThing[]>()
  private projected = new Map<string, { key: string; working: WorkingOn | null }>()
  /** the recording subagents of each pane the keeper has projected, so a change of the pane's list re-projects them */
  private byPane = new Map<string, Set<string>>()
  private listeners = new Set<(touch: WorkingTouch) => void>()
  /** whether a window watches a pane (the watch hub sets it); unset, every touch is told */
  watched: ((pane: string) => boolean) | null = null
  private seen: number

  constructor(private readonly deps: WorkingDeps) {
    this.seen = deps.version()
  }

  /** A move or an import rewrote rows: what was read is read again. */
  private fresh(): void {
    const v = this.deps.version()
    if (v === this.seen) return
    this.seen = v
    this.kept.clear()
    this.projected.clear()
  }

  /** Whether the thread records: a subagent that carries a job, whose every parent row is on this host. */
  records(sessionId: string): boolean {
    const session = this.deps.session(sessionId)
    if (!session || !carriesJob(session) || !session.parentId) return false
    let id: string | null = session.parentId
    for (let hops = 0; id && hops < 32; hops++) {
      const parent = this.deps.session(id)
      if (!parent) return false
      id = parent.parentId
    }
    return !id
  }

  /** The thread's things, newest first, with their private sources (the watch answer and the seat door read them). */
  things(sessionId: string): readonly KeptThing[] {
    this.fresh()
    let list = this.kept.get(sessionId)
    if (!list) {
      list = parseWorking(this.deps.stored(sessionId))
      this.kept.set(sessionId, list)
    }
    return list
  }

  /** One thing by its ref; null when the thread keeps none by it. */
  thing(sessionId: string, ref: string): KeptThing | null {
    return this.things(sessionId).find((t) => t.ref === ref) ?? null
  }

  /** The thing's item in its pane now, among `items` (the pane's open list). */
  private itemOf(thing: Pick<KeptThing, 'kind' | 'source' | 'item' | 'seat'>, items: readonly CanvasItem[]): string | undefined {
    if (thing.seat && items.some((i) => i.id === thing.seat)) return thing.seat
    if (thing.source.at === 'thread') return items.some((i) => i.id === thing.item && i.kind === thing.kind) ? thing.item : undefined
    const key = sourceKey(thing.source)
    return items.find((i) => i.kind === thing.kind && i.source.at === thing.source.at && sourceKey(i.source) === key)?.id
  }

  /** The row's part: refs, kinds, the pane's items and effects; null when the thread keeps nothing or does not record. */
  working(sessionId: string): WorkingOn | null {
    this.fresh()
    const cached = this.projected.get(sessionId)
    if (cached) return cached.working
    // Held as none while it is projected: the registry's reads below (records, paneOf) decorate this very row, and
    // decorating asks here again (sessions.ts `decorate`, `workingOf`). Without the hold that is a loop with no end.
    this.projected.set(sessionId, { key: '', working: null })
    try {
      return this.project(sessionId)
    } catch (err) {
      this.projected.delete(sessionId)
      throw err
    }
  }

  private project(sessionId: string): WorkingOn | null {
    const list = this.things(sessionId)
    let working: WorkingOn | null = null
    if (list.length && this.records(sessionId)) {
      const pane = this.deps.paneOf(sessionId)
      let members = this.byPane.get(pane)
      if (!members) this.byPane.set(pane, (members = new Set()))
      members.add(sessionId)
      const items = this.deps.paneItems(pane)
      working = {
        things: list.map((t): WorkingThing => {
          const item = this.itemOf(t, items)
          return { ref: t.ref, kind: t.kind, ...(item ? { item } : {}), effect: t.effect }
        })
      }
    }
    this.projected.set(sessionId, { key: workingKey(working), working })
    return working
  }

  /** Projects the thread again and publishes its row when what the row says changed. */
  private republish(ids: Iterable<string>): void {
    const changed: string[] = []
    for (const id of ids) {
      const before = this.projected.get(id)?.key
      this.projected.delete(id)
      if (workingKey(this.working(id)) !== (before ?? '')) changed.push(id)
    }
    if (changed.length) this.deps.publish(changed)
  }

  /**
   * A tool's report. Nothing records while Work is off, for a thread that does not record, or for a report that does
   * not parse. A touch that changes the record writes it and publishes the row; every touch is told to the listeners
   * (the watch wire), an equal one too, since it is still the agent at work there.
   */
  touch(sessionId: string, report: TouchReport, where?: WorkingWhere): void {
    if (!this.deps.enabled() || !this.records(sessionId)) return
    const source = CanvasSourceSchema.safeParse(report.source)
    if (!source.success) return
    if (source.data.at === 'thread' && !report.item) return
    const thing: KeptThing = {
      ref: refOf(report.kind, source.data, report.item),
      kind: report.kind,
      effect: report.effect,
      source: source.data,
      ...(source.data.at === 'thread' ? { item: report.item } : {}),
      ...(report.title ? { title: report.title.slice(0, 300) } : {})
    }
    const prev = this.things(sessionId)
    // A copy's seat stays with its thing when the thing is touched again: one copy, one date, until his Retry.
    const had = prev.find((t) => t.ref === thing.ref)
    if (had?.seat) Object.assign(thing, { seat: had.seat, ...(had.seatAt !== undefined ? { seatAt: had.seatAt } : {}) })
    const next = touched(prev, thing)
    if (next !== prev) {
      this.kept.set(sessionId, next)
      this.deps.store(sessionId, JSON.stringify(next))
      this.republish([sessionId])
    }
    if (!this.listeners.size) return
    const pane = this.deps.paneOf(sessionId)
    // A pane no window watches costs no lookup of the touch's item.
    if (this.watched && !this.watched(pane)) return
    const item = report.item ?? this.itemOf(thing, this.deps.paneItems(pane))
    const touch: WorkingTouch = { sessionId, pane, ref: thing.ref, kind: thing.kind, ...(item ? { item } : {}), effect: thing.effect, ...(where ? { where } : {}), at: this.deps.now?.() ?? Date.now(), source: thing.source }
    for (const listener of this.listeners) listener(touch)
  }

  /** The recording subagents under a pane, its root: every descendant, a few levels deep, that keeps a record. */
  members(pane: string): string[] {
    const out: string[] = []
    const queue = [pane]
    for (let seen = 0; queue.length && seen < 400; seen++) {
      const id = queue.shift()!
      for (const child of this.deps.children(id)) {
        queue.push(child)
        if (this.records(child)) out.push(child)
      }
    }
    return out
  }

  /**
   * The things of a pane's subagents that have no item there, with a title each, for tabs drawn from the record
   * (the watch answer). `admits` is the caller's fence over a source; what it does not admit is left out.
   */
  names(pane: string, admits: (source: CanvasSource) => boolean): { by: string; ref: string; kind: CanvasKind; title: string }[] {
    const items = this.deps.paneItems(pane)
    return this.members(pane).flatMap((by) =>
      this.things(by)
        .filter((t) => !this.itemOf(t, items) && admits(t.source))
        .map((t) => ({ by, ref: t.ref, kind: t.kind, title: thingTitle(t) }))
    )
  }

  /** The copy a subagent of this pane was seated with for this ref, the newest, with when it was made; null when none was. */
  savedSeat(pane: string, ref: string): { item: string; at?: number } | null {
    let best: { item: string; at?: number } | null = null
    for (const { sessionId } of this.namedBy(pane, ref)) {
      const t = this.thing(sessionId, ref)
      if (t?.seat && (!best || (t.seatAt ?? 0) > (best.at ?? 0))) best = { item: t.seat, ...(t.seatAt !== undefined ? { at: t.seatAt } : {}) }
    }
    return best
  }

  /** The subagents of a pane whose record names this ref (one source has one ref in every record). */
  namedBy(pane: string, ref: string): { sessionId: string; ref: string }[] {
    return this.members(pane).flatMap((sessionId) => (this.thing(sessionId, ref) ? [{ sessionId, ref }] : []))
  }

  /** A thing was seated as an item whose source is not its own (a copy of another host's file): kept, so the row finds it. */
  seated(sessionId: string, ref: string, itemId: string, at: number): void {
    const list = this.things(sessionId)
    if (!list.some((t) => t.ref === ref)) return
    const next = list.map((t) => (t.ref === ref ? { ...t, seat: itemId, seatAt: at } : t))
    this.kept.set(sessionId, next)
    this.deps.store(sessionId, JSON.stringify(next))
    this.republish([sessionId])
  }

  /** A pane's list changed (an item opened, closed, replaced): its subagents' rows are projected again. */
  paneChanged(pane: string): void {
    const members = this.byPane.get(pane)
    if (members?.size) this.republish([...members])
  }

  /** Threads gone: their records go from memory (the rows took their columns). */
  forget(ids: Iterable<string>): void {
    for (const id of ids) {
      this.kept.delete(id)
      this.projected.delete(id)
      for (const members of this.byPane.values()) members.delete(id)
    }
  }

  /** Every touch as it lands, for the watch wire. */
  onTouch(listener: (touch: WorkingTouch) => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
}

/** A thing's name: the one its tool gave, else its file's name, else its kind. */
export function thingTitle(t: Pick<KeptThing, 'title' | 'source' | 'kind'>): string {
  if (t.title) return t.title
  if (t.source.at === 'microsoft' || t.source.at === 'mail') return t.source.name
  const path = t.source.at === 'file' ? t.source.path : null
  const base = path?.split(/[\\/]/).filter(Boolean).pop()
  return base ?? KIND_WORDS[t.kind]
}

const KIND_WORDS: Record<CanvasKind, string> = {
  mail: 'Mail draft',
  document: 'Document',
  sheet: 'Sheet',
  pdf: 'PDF',
  slides: 'Deck',
  media: 'Media',
  browser: 'Browser',
  history: 'History',
  meeting: 'Meeting',
  form: 'Form',
  dashboard: 'Dashboard',
  file: 'File',
  msform: 'Microsoft form',
  terminal: 'Terminal'
}

/** Of a harness edit's paths, those inside the job's folder that a thread's pane can show, with their kind and name. */
export function harnessEdits(folder: string, paths: readonly string[]): { path: string; name: string; kind: CanvasKind }[] {
  const root = resolve(folder)
  return paths.flatMap((p) => {
    const path = resolve(root, p)
    if (path !== root && !path.startsWith(root + sep)) return []
    const name = basename(path)
    const kind = threadCanvasOf(name)
    return kind ? [{ path, name, kind }] : []
  })
}

/** What a part makes: the keeper, and the registry's hook for a subagent's row. */
export const workingPart: CtxPart<'working'> = (ctx, deps) => {
  const keeper = makeKeeper(ctx, deps)
  const hub = new WatchHub(keeper, { host: ctx.host, reaches: (by, path) => ctx.reaches(by, path) })
  hubs.set(ctx, hub)
  keeper.watched = (pane) => hub.watching(pane) > 0
  deps.registry.workingOf = (meta) => keeper.working(meta.id)
  // A harness's own edit that landed clean (Write, Edit, apply_patch): a file in the job's folder a pane can show.
  deps.registry.harnessEdited = (sessionId, paths) => {
    const workspaceId = ctx.scopeOf(sessionId)?.workspaceId
    const folder = workspaceId ? deps.registry.listWorkspaces().find((w) => w.id === workspaceId)?.path : undefined
    if (!folder) return
    for (const path of harnessEdits(folder, paths)) keeper.touch(sessionId, { kind: path.kind, source: { at: 'file', host: ctx.host, path: path.path }, effect: 'write', title: path.name })
  }
  deps.registry.onRemoved?.((ids) => keeper.forget(ids))
  // While Work is on: the canvas (made beside this part) re-projects rows as panes change, and touches reach the watchers.
  deps.whileOn(() => {
    const offs = [ctx.canvas.onListChanged?.((pane) => keeper.paneChanged(pane)), keeper.onTouch((t) => hub.touch(t))]
    return () => {
      for (const off of offs) off?.()
      hub.clear()
    }
  })
  return { working: keeper }
}

const hubs = new WeakMap<WorkCtx, WatchHub>()

/** The context's watch hub, for `work.watch` (ctx.ts). */
export const watchHubOf = (ctx: WorkCtx): WatchHub | null => hubs.get(ctx) ?? null

function makeKeeper(ctx: WorkCtx, deps: Pick<WorkPartDeps, 'registry' | 'store'>): WorkingKeeper {
  return new WorkingKeeper({
    session: (id) => deps.registry.get(id),
    stored: (id) => deps.store.sessionWorking(id),
    store: (id, json) => deps.store.setSessionWorking(id, json),
    version: () => deps.store.sessionsVersion,
    paneOf: (id) => ctx.canvas.paneOf(id),
    children: (id) => deps.registry.childrenOf(id).map((c) => c.id),
    paneItems: (pane) => ctx.canvas.forSession(pane),
    publish: (ids) => deps.registry.refreshOwnMeta(ids),
    enabled: () => ctx.enabled()
  })
}
