import type { DatabaseSync } from 'node:sqlite'
import { nanoid } from 'nanoid'
import type { OutboxItem, WorkResult } from '@shared/contract-work-outbox'
import { NOT_UNDONE, type UndoSpec } from '@shared/work'
import { WORK_MODULES, type ActKindDef, type WorkCtx } from '../modules'
import type { CtxPart } from '../ctx'
import { asJob } from '../scope'

/**
 * `ctx.results`: what a thread changed that lasts (`work_results`), with
 * its way back (docs/agents/work-outbox.md, "Results"). A pillar's write on
 * the owner's own files calls `ctx.results.add` with the inverse call; a
 * send that left makes one here too, with its kind's `wayBack`. The thread's
 * right panel lists them; the return from Away lists the writes made since
 * Away began. Undo runs the inverse call once, as the thread's own tool.
 */

export const RESULTS_TABLE = 'work_results'

export const NO_SUCH_RESULT = 'no such result on this host'
export const CANNOT_UNDO = 'refused: this cannot be taken back'
export const ALREADY_UNDONE = 'refused: already undone'
/** A press that does not say what it showed (a client from before batches): a batch is undone only as it was seen. */
export const BATCH_UNSEEN = 'Undo this on the desktop: this app cannot say what it showed.'
/** A batch that gained acts after his window drew it: his Undo takes back what he saw, or nothing. */
export const BATCH_GREW = 'More was done since you opened this. Look at it again, then undo.'
/** Acts that ran with no card join one Result while no more than this lies between them. */
export const BATCH_GAP_MS = 10 * 60_000
/** The most acts one such Result holds: the next starts a new one. */
export const BATCH_MOST = 200

export function ensureResults(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${RESULTS_TABLE} (
      id           TEXT PRIMARY KEY,
      session_id   TEXT NOT NULL,
      root_id      TEXT NOT NULL,
      workspace_id TEXT,
      kind         TEXT NOT NULL,
      summary      TEXT NOT NULL,
      account      TEXT,
      ref          TEXT,
      undo         TEXT,
      undone_at    INTEGER,
      created_at   INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS work_results_root ON ${RESULTS_TABLE} (root_id, created_at);
    CREATE INDEX IF NOT EXISTS work_results_session ON ${RESULTS_TABLE} (session_id);
    CREATE INDEX IF NOT EXISTS work_results_created ON ${RESULTS_TABLE} (created_at);
  `)
  // An Undo under way is its own mark, apart from one finished (`undone_at`): a stop in the middle leaves it to put
  // right at the next start (`Results.recover`), never a row that says Undone for what may not have gone back.
  const columns = (db.prepare(`SELECT name FROM pragma_table_info('${RESULTS_TABLE}')`).all() as { name: string }[]).map((c) => c.name)
  if (!columns.includes('undoing_at')) db.exec(`ALTER TABLE ${RESULTS_TABLE} ADD COLUMN undoing_at INTEGER`)
}

/** What a stop in the middle of an Undo leaves on its row: what went back stays back, and his Undo stays for the rest. */
export const UNDO_CUT = 'A restart cut this Undo short. Press Undo for the rest.'

type Row = { id: string; session_id: string; root_id: string; workspace_id: string | null; kind: string; summary: string; account: string | null; ref: string | null; undo: string | null; undone_at: number | null; undoing_at?: number | null; created_at: number }

const json = (text: string | null): unknown => {
  if (text === null) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const wire = (r: Row): WorkResult => ({
  id: r.id,
  sessionId: r.session_id,
  rootId: r.root_id,
  workspaceId: r.workspace_id,
  kind: r.kind,
  summary: r.summary,
  account: r.account,
  ref: json(r.ref),
  undo: json(r.undo) as UndoSpec | null,
  undoneAt: r.undone_at,
  createdAt: r.created_at
})

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** The Results table on one host, and the one way to carry a result back. */
/** A row's words at most `SAID_MAX` long: what an Undo adds (`tail`, at most half of it) is kept whole, the row's own cut to fit. */
const SAID_MAX = 2000
export function fitSaid(base: string, tail: string): string {
  const end = tail.length > SAID_MAX / 2 ? `${tail.slice(0, SAID_MAX / 2 - 1)}…` : tail
  const room = SAID_MAX - end.length
  return `${base.length > room ? `${base.slice(0, room - 1)}…` : base}${end}`
}

/**
 * Whether anything of a row has gone back, as far as the row can tell (Sol R6-S7, R7-S7): its own mark (`went`); for a
 * row an older build left partly undone, which kept no mark, what its saved way back recorded as back (`back`) says
 * something went, and with none of that it cannot tell (undefined: the word stays as that build read it). A row no
 * Undo has touched yet has put nothing back.
 */
function wentOf(ref: { went?: boolean; partly?: true; notUndone?: boolean }, args: unknown): boolean | undefined {
  if (typeof ref.went === 'boolean') return ref.went
  const back = (args as { back?: Record<string, unknown> } | null | undefined)?.back
  if (back && Object.keys(back).length) return true
  return ref.partly === true || ref.notUndone === true ? undefined : false
}

export class Results {
  constructor(
    private readonly db: DatabaseSync,
    private readonly ctx: WorkCtx,
    private readonly now: () => number = Date.now
  ) {}

  add(r: { sessionId: string; kind: string; summary: string; account?: string; ref?: unknown; undo?: UndoSpec }): WorkResult {
    const id = nanoid()
    const workspaceId = this.ctx.scopeOf(r.sessionId)?.workspaceId ?? null
    this.db
      .prepare(`INSERT INTO ${RESULTS_TABLE} (id, session_id, root_id, workspace_id, kind, summary, account, ref, undo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, r.sessionId, this.rootOf(r.sessionId), workspaceId, r.kind, r.summary, r.account ?? null, r.ref === undefined ? null : JSON.stringify(r.ref), r.undo ? JSON.stringify(r.undo) : null, this.now())
    const result = this.get(id)!
    this.ctx.push({ push: 'work.outbox.result', result }, { need: 'read' })
    this.told(result)
    return result
  }

  private readonly listeners = new Set<(result: WorkResult) => void>()

  /** Hears each Result made or undone (a thread's record folds them, work/threads/record.ts); returns its off. */
  onChange(fn: (result: WorkResult) => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private told(result: WorkResult): void {
    for (const fn of [...this.listeners]) {
      try {
        fn(result)
      } catch (err) {
        this.ctx.log(`results: a listener failed: ${errorText(err)}`)
      }
    }
  }

  get(id: string): WorkResult | null {
    const row = this.db.prepare(`SELECT * FROM ${RESULTS_TABLE} WHERE id = ?`).get(id) as Row | undefined
    return row ? wire(row) : null
  }

  /** The thread whose panel lists a result: the root of the tree (a subagent's writes are its root's). */
  private rootOf(sessionId: string): string {
    try {
      return this.ctx.canvas.paneOf(sessionId)
    } catch {
      return sessionId
    }
  }

  /** A root thread's results with its subagents' (a subagent asking gets its own), or every one since a time; newest first. */
  list(q: { sessionId?: string; since?: number; limit?: number; ids?: string[] }): WorkResult[] {
    const limit = q.limit ?? 200
    const where: string[] = []
    const args: (string | number)[] = []
    if (q.sessionId !== undefined) {
      where.push('(root_id = ? OR session_id = ?)')
      args.push(q.sessionId, q.sessionId)
    }
    if (q.since !== undefined) {
      where.push('created_at >= ?')
      args.push(q.since)
    }
    // A view's listed rows, by id: each answers whatever is newer (Sol R7-S6).
    if (q.ids) {
      if (!q.ids.length) return []
      where.push(`id IN (${q.ids.map(() => '?').join(', ')})`)
      args.push(...q.ids)
    }
    const sql = `SELECT * FROM ${RESULTS_TABLE}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, rowid DESC LIMIT ?`
    return (this.db.prepare(sql).all(...args, limit) as Row[]).map(wire)
  }

  /**
   * Runs a result's way back, once: the row is claimed by one UPDATE before
   * the call starts (`undoing_at`), so a second press finds it under way and
   * runs nothing. It reads undone only once the call has ended (`undone_at`).
   * A call that fails gives the claim back, so he can try again. What goes back
   * is written to the row as each part of it ends (`undoProgress`), so a stop in
   * the middle keeps it (`recover`).
   */
  async undo(id: string, signal: AbortSignal, shown?: number): Promise<WorkResult> {
    const result = this.get(id)
    if (!result) throw new Error(NO_SUCH_RESULT)
    if (!result.undo) throw new Error(CANNOT_UNDO)
    // What he saw is what is undone: a batch that grew since his window drew it is refused before the claim. Once
    // claimed it gains nothing more (`batched` joins only a row not undone).
    const batch = (result.ref as { batch?: unknown } | null)?.batch
    if (Array.isArray(batch) && batch.length !== shown) throw new Error(shown === undefined ? BATCH_UNSEEN : BATCH_GREW)
    const claimed = this.db.prepare(`UPDATE ${RESULTS_TABLE} SET undoing_at = ? WHERE id = ? AND undone_at IS NULL AND undoing_at IS NULL`).run(this.now(), id)
    if (Number(claimed.changes) !== 1) throw new Error(ALREADY_UNDONE)
    const spec = result.undo
    // What is still to go back, as the way back says after each part: the row's way back from then on.
    // Whether anything of this row has gone back, as its writers confirmed: kept on the row (`went`) from the first part
    // that did, so a restart's row and a later press say "Partly undone" only then (Sol R6-S7).
    const ref = (result.ref as { base?: string; unchecked?: string; went?: boolean; partly?: true; notUndone?: boolean } | null) ?? {}
    let went = wentOf(ref, spec.args)
    const progress = (rest: Record<string, unknown>, moved?: boolean): void => {
      if (moved && went !== true) {
        went = true
        this.db.prepare(`UPDATE ${RESULTS_TABLE} SET ref = ? WHERE id = ? AND undoing_at IS NOT NULL`).run(JSON.stringify({ ...ref, went: true }), id)
      }
      this.db.prepare(`UPDATE ${RESULTS_TABLE} SET undo = ? WHERE id = ? AND undoing_at IS NOT NULL`).run(JSON.stringify({ ...spec, args: rest }), id)
    }
    try {
      const { kept, again, unchecked, rest, moved } = await asJob([result.sessionId, this.rootOf(result.sessionId)], result.workspaceId, () => this.runBack(result.sessionId, spec, signal, progress))
      if (moved) went = true
      // An Undo of many that left some as they are says which, on the row he pressed. One the disk refused for now (a
      // name taken since) keeps the row's Undo for it: pressed again it puts back the rest, and the row never joins a
      // later batch (`partly`).
      // The row's own words (kept on its ref from the first press), then what went back unchecked (a folder no
      // identity was read for, said by any press), then what did not go back (this press's alone).
      const base = ref.base ?? result.summary.split(NOT_UNDONE)[0]!
      const checked = unchecked ?? ref.unchecked ?? null
      // Files whose way back is still open (`rest.ops`): no writer has answered for them, so the row claims nothing
      // either way ("Undo unconfirmed", Sol R9-S5) until one does.
      const unresolved = !!kept && !!rest && Object.keys((rest as { ops?: Record<string, unknown> }).ops ?? {}).length > 0
      // What was not undone is data on the row (`notUndone`), and its words keep their room when the row's own are long.
      const said = fitSaid(base, `${checked ? `. ${checked}` : ''}${kept ? `${NOT_UNDONE}${kept}` : ''}`)
      const nextRef = JSON.stringify({ ...ref, base, ...(checked ? { unchecked: checked } : {}), notUndone: !!kept, unresolved: unresolved ? true : undefined, ...(kept && went !== undefined ? { went } : {}), ...(kept && again ? { partly: true } : {}) })
      // What did go back is not run again: the way back the tool says is still to go (`rest`) is the row's from now.
      const undo = kept && again && rest ? JSON.stringify({ ...spec, args: rest }) : JSON.stringify(spec)
      if (kept && again) this.db.prepare(`UPDATE ${RESULTS_TABLE} SET summary = ?, ref = ?, undo = ?, undoing_at = NULL WHERE id = ?`).run(said, nextRef, undo, id)
      // Undone; pressed again, it put back the rest: what an earlier press left is no longer said.
      else this.db.prepare(`UPDATE ${RESULTS_TABLE} SET summary = ?, ref = ?, undone_at = ?, undoing_at = NULL WHERE id = ?`).run(said, nextRef, this.now(), id)
    } catch (err) {
      this.db.prepare(`UPDATE ${RESULTS_TABLE} SET undoing_at = NULL WHERE id = ?`).run(id)
      throw new Error(`couldn't undo: ${errorText(err)}`)
    }
    const done = this.get(id)!
    this.ctx.push({ push: 'work.outbox.result', result: done }, { need: 'read' })
    this.told(done)
    return done
  }

  /**
   * At start: a row whose Undo a stop cut off. Nothing is run again: its way back is what the last part that ended
   * left (`undoProgress`), what went back stays back, and the row says so and keeps its Undo for the rest. A write
   * whose answer the stop lost is the Outbox's (it reads may-or-may-not-have-gone there); the next press finds its
   * thing by identity, so it never moves anything twice. Answers how many it put right.
   */
  recover(): number {
    const cut = this.db.prepare(`SELECT * FROM ${RESULTS_TABLE} WHERE undoing_at IS NOT NULL AND undone_at IS NULL`).all() as Row[]
    for (const row of cut) {
      // A way back with nothing left in it (a build before this one wrote it last) was done: the row reads so.
      const acts = ((json(row.undo) as UndoSpec | null)?.args as { acts?: unknown } | undefined)?.acts
      if (Array.isArray(acts) && acts.length === 0) {
        this.db.prepare(`UPDATE ${RESULTS_TABLE} SET undone_at = ?, undoing_at = NULL WHERE id = ?`).run(this.now(), row.id)
        continue
      }
      const ref = (json(row.ref) as { base?: string; went?: boolean; partly?: true; notUndone?: boolean } | null) ?? {}
      const base = ref.base ?? row.summary.split(NOT_UNDONE)[0]!
      const said = fitSaid(base, `${NOT_UNDONE}${UNDO_CUT}`)
      // "Partly undone" only where a part that ended put something back (`went`, from `undoProgress`); a row from an
      // older build that cannot tell keeps the word it had.
      const went = wentOf(ref, (json(row.undo) as UndoSpec | null)?.args)
      // Per-file records the cut press saved (`ops`): no writer has answered for them, so the row claims nothing
      // either way ("Undo unconfirmed", Sol R10-S2) until one does.
      const unresolved = Object.keys(((json(row.undo) as UndoSpec | null)?.args as { ops?: Record<string, unknown> } | undefined)?.ops ?? {}).length > 0
      const { went: _, ...rest } = ref
      this.db.prepare(`UPDATE ${RESULTS_TABLE} SET summary = ?, ref = ?, undoing_at = NULL WHERE id = ?`).run(said, JSON.stringify({ ...rest, base, notUndone: true, partly: true, unresolved: unresolved ? true : undefined, ...(went !== undefined ? { went } : {}) }), row.id)
    }
    return cut.length
  }

  /**
   * The inverse call is a tool of the pillar that wrote, run as the thread that wrote, and marked as his own press
   * (`ToolCtx.pressed`): only a person with approve reaches an Undo (index.ts). Answers what it left as it was, if
   * the tool said so (`structuredContent.notUndone`), else null, and whether its Undo stays for that (`again`: the
   * disk refused it for now), with the arguments of the way back still to go where the tool names them (`rest`).
   */
  private async runBack(sessionId: string, undo: UndoSpec, signal: AbortSignal, undoProgress?: (rest: Record<string, unknown>, went?: boolean) => void): Promise<{ kept: string | null; again: boolean; unchecked: string | null; rest: Record<string, unknown> | null; moved: boolean }> {
    const scope = this.ctx.scopeOf(sessionId)
    if (!scope) throw new Error('the thread that wrote it is gone')
    const mod = WORK_MODULES.find((m) => m.id === undo.pillar)
    const tool = mod?.tools?.(scope).find((t) => t.name === undo.verb || t.name === `${undo.pillar}_${undo.verb}`)
    if (!tool) throw new Error(`${undo.pillar} has no ${undo.verb} on this host`)
    const parsed = tool.input.safeParse(undo.args ?? {})
    if (!parsed.success) throw new Error(`the way back no longer fits ${tool.name}`)
    const answer = await tool.run(parsed.data, { ...this.ctx, scope, sessionId, signal, pressed: true, ...(undoProgress ? { undoProgress } : {}) })
    if (answer.isError) throw new Error(answer.content.map((c) => ('text' in c ? c.text : '')).join(' ').trim() || 'it failed')
    const { notUndone: kept, again, unchecked, rest, went } = (answer.structuredContent as { notUndone?: unknown; again?: unknown; unchecked?: unknown; rest?: unknown; went?: unknown } | undefined) ?? {}
    const said = typeof unchecked === 'string' && unchecked ? unchecked : null
    const still = rest && typeof rest === 'object' && !Array.isArray(rest) ? (rest as Record<string, unknown>) : null
    // A tool that does not say what went (an older pillar) is taken as having put something back, as before.
    const moved = went !== false
    return typeof kept === 'string' && kept ? { kept, again: again === true, unchecked: said, rest: still, moved } : { kept: null, again: false, unchecked: said, rest: null, moved }
  }

  /**
   * An act that ran with no card (`via: 'asked'`) joins the Result of the ones just before it in its thread's tree:
   * one row and one Undo for a batch (`ActKindDef.together`), a new one after a quiet `BATCH_GAP_MS`, an Undo, or
   * `BATCH_MOST` acts. Answers false for a kind that tells no batch.
   */
  private batched(item: OutboxItem, def: ActKindDef | undefined): boolean {
    if (!def?.together || item.ref.at !== 'host' || !item.sessionId) return false
    const root = this.rootOf(item.sessionId)
    const at = this.now()
    const last = this.db.prepare(`SELECT * FROM ${RESULTS_TABLE} WHERE root_id = ? AND kind = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(root, item.kind) as Row | undefined
    const was = last && last.undone_at === null && !last.undoing_at ? (json(last.ref) as { batch?: string[]; last?: number; partly?: true } | null) : null
    const open = was && !was.partly && Array.isArray(was.batch) && was.batch.length < BATCH_MOST && typeof was.last === 'number' && at - was.last <= BATCH_GAP_MS ? was.batch : null
    const ids = [...(open ?? []), item.ref.id]
    const acts = ids.flatMap((id) => {
      const act = id === item.ref.id ? item : this.ctx.held.get(id)
      return act ? [{ id, payload: act.payload, result: (act as OutboxItem).result ?? null }] : []
    })
    const told = def.together(acts as never)
    const ref = JSON.stringify({ batch: ids, last: at })
    if (!open || !last) {
      this.add({ sessionId: item.sessionId, kind: item.kind, summary: told.summary, ref: { batch: ids, last: at }, ...(told.undo ? { undo: told.undo } : {}) })
      return true
    }
    this.db.prepare(`UPDATE ${RESULTS_TABLE} SET summary = ?, ref = ?, undo = ? WHERE id = ? AND undone_at IS NULL AND undoing_at IS NULL`).run(told.summary, ref, told.undo ? JSON.stringify(told.undo) : null, last.id)
    const result = this.get(last.id)!
    this.ctx.push({ push: 'work.outbox.result', result }, { need: 'read' })
    this.told(result)
    return true
  }

  /** A send that left makes a Result, with its kind's way back; a mail's is none. */
  sent(item: OutboxItem): void {
    if (item.state !== 'sent' || !item.sessionId) return
    // His Undo's own inverse acts are told by the Result he undid.
    if (item.via === 'undo') return
    const def = WORK_MODULES.flatMap((m) => m.acts ?? []).find((d) => d.kind === item.kind)
    if (item.via === 'asked' && this.batched(item, def as ActKindDef | undefined)) return
    const undo = item.result && def?.wayBack ? def.wayBack(item.result) : null
    // "Echo with Slack: “Standup at 10”": what it was about is the row's detail, so sends of one tool read apart.
    const cut = item.summary.indexOf(': ')
    const about = cut > 0 ? item.summary.slice(cut + 2) : item.account
    this.add({
      sessionId: item.sessionId,
      kind: item.kind,
      summary: item.result?.summary || item.summary,
      ...(about ? { account: about } : {}),
      ref: { held: item.ref, ...(item.result?.ref !== undefined ? { open: item.result.ref } : {}) },
      ...(undo ? { undo } : {})
    })
  }
}

const parts = new WeakMap<WorkCtx, Results>()

/** The context's Results, for the outbox module's methods. */
export const resultsOf = (ctx: WorkCtx): Results | null => parts.get(ctx) ?? null

export const resultsPart: CtxPart<'results'> = (ctx, deps) => {
  const results = new Results(deps.db, ctx)
  parts.set(ctx, results)
  // An Undo a stop cut off reads as cut off, with its Undo, never as Undone.
  try {
    const cut = results.recover()
    if (cut) ctx.log(`results: ${cut} Undo(s) were cut off by a stop; their rows keep Undo for the rest`)
  } catch (err) {
    ctx.log(`results: could not put right an Undo a stop cut off: ${errorText(err)}`)
  }
  // A send that left, from any thread on this host, while Work is on (the hold sends nothing while it is off).
  deps.whileOn(() => ctx.held.onDecided((item) => results.sent(item as OutboxItem)))
  return {
    results: {
      add: (r) => void results.add(r)
    }
  }
}
