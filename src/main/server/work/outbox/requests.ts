import type { HeldStore } from './store'
import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { DecisionResult, OutboxItem, OutboxRequest, OutboxRequestRow } from '@shared/contract-work-outbox'
import { errorText, needsHim, workText, type HeldRef, type WorkToolResult } from '@shared/work'
import { judgeAsk, type AskAction, type AskItem } from '@shared/work/outboxAsk'
import { summaryHead } from '@shared/work/outboxHead'
import type { Caller, ToolCtx, WorkCtx, WorkTool } from '../modules'
import { pressesFor } from '../files/policy'
import { LATER, type Outbox } from './outbox'
import { PRIVATE_CHANGE, PRIVATE_CHANGE_KINDS } from './words'

/**
 * A thread asks for his press (docs/agents/work-outbox.md "A thread asks for his press"). When he tells a Work thread
 * in so many words to send, discard or schedule some of its held items, the thread calls `outbox_request`: the host
 * checks his words (shared/work/outboxAsk.ts), stores one request and answers "asked". It performs nothing. The
 * transcript draws a card from the request's id; every press on it is his window's or his phone's own
 * `work.outbox.decide({request, receipts})` or `decline`, behind the Outbox's person gate. Away, a model, a routine,
 * a guest and a far parent have no way to reach either: no tool names them.
 *
 * What his press may release is bound to what he saw (the plan's contract, rule 4): each row he can press is a receipt
 * this host issued for this request, at the revision the card drew; the press names receipts, and the host allows
 * omissions only. One `UPDATE` claims the request, so a second press, device or tab gets it as it stands.
 */

export const REQUESTS_TABLE = 'work_outbox_requests'
/** A request lasts a day from the message of his that asked for it. */
export const REQUEST_TTL_MS = 24 * 3_600_000
/** How many of his newest messages may carry the words, and how old they may be. */
const OWNER_MESSAGES = 3
/** The most items of one job a request is judged against; past it the host refuses rather than judge part of them. */
const REACH_MAX = 1000

export const ASK_NO_THREAD = 'Refused: only a Work thread with a job asks for his press.'
/** One refusal for a ref unknown here and one of another job's: a thread learns nothing of what waits elsewhere. */
export const ASK_UNKNOWN = (ref: string): string => `Refused: there is no waiting item ${ref} in this thread's job. Call outbox_list for the refs.`
export const ASK_TOO_MANY = 'Refused: too many items wait in this job to check his words against all of them. Ask him to send them from his Outbox.'
export const ASK_SINCE = 'Refused: some of the items his words cover were decided since he wrote them. Ask him again in words.'
export const ASK_NOT_WAITING = (ref: string): string => `Refused: item ${ref} is not waiting on him (it is being sent, scheduled or done).`
/** An old held guest link request: a thread makes the link itself now (docs/agents/work-guests.md "A thread's link"). */
export const GUEST_SUPERSEDED = 'superseded by guest_link: make the link directly'
export const ASK_GUEST_LINK = (ref: string): string => `Refused: item ${ref} is an old guest link request, ${GUEST_SUPERSEDED}. guest_link makes it now, with no press, and withdraws this request.`
export const ASK_STALE = (ref: string): string => `Refused: item ${ref} went out of date. Only a discard can be asked for it.`
export const ASK_NO_LATER = (ref: string): string => `Refused: item ${ref} cannot be sent later.`
export const ASK_ANSWERED = 'Refused: he already answered a request from those words. Only new words of his give another; tell him the items wait in his Outbox.'
export const ASK_TWICE = 'Refused: an item is listed twice.'
export const ASK_NEEDS_WORDS = (ref: string): string => `Refused: item ${ref} is another thread's. Ask for it only when the owner tells you in words, and quote them.`
export const ASK_LATER_WORDS = 'Refused: a later send needs his words with the day and the time. Ask for a send now, or quote him.'
/** After his Not now, how long the same items are not asked for again without new words of his. */
export const ASK_COOL_MS = 30 * 60_000
export const ASK_COOLING = (mins: number): string =>
  `Refused: he chose Not now on a card with these items ${mins === 1 ? 'a minute' : `${mins} minutes`} ago. Do not ask for them again within 30 minutes of that unless he asks in words; they wait in his Outbox.`
export const NO_SUCH_REQUEST = 'There is no such request on this host.'
export const REQUEST_CLOSED = 'This request was already answered, or it ran out.'
export const BAD_RECEIPT = 'refused: a press on a request names only the rows this host showed for it'
export const MOVED = 'Its thread or this item moved to another job, or the thread was archived. Nothing was sent.'

type RequestState = OutboxRequest['state']
/** One row's end as the request keeps it. */
type KeptResult = { ref: HeldRef; ok: boolean; error?: string; state?: string; unknown?: true }
interface Asked {
  ref: HeldRef
  do: AskAction
  at?: number
  rev: number
  /** it goes only from its own page: the card says so on its row and issues it no receipt */
  ownPage?: true
}
interface Receipt {
  ref: HeldRef
  do: AskAction
  at?: number
  rev: number
  gen: number
}
type Row = {
  id: string
  n: number
  session_id: string
  root_id: string
  workspace_id: string | null
  sector: string | null
  quote: string
  source_seq: number
  clause_digest: string
  items: string
  receipts: string
  generation: number
  state: string
  why: string | null
  created_at: number
  expires_at: number
  answered_by: string | null
  answered_at: number | null
  answer: string | null
  results: string | null
}

export function ensureRequestTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${REQUESTS_TABLE} (
      id            TEXT PRIMARY KEY,
      session_id    TEXT NOT NULL,
      root_id       TEXT NOT NULL,
      workspace_id  TEXT,
      sector        TEXT,
      quote         TEXT NOT NULL,
      source_seq    INTEGER NOT NULL,
      clause_digest TEXT NOT NULL,
      items         TEXT NOT NULL,
      receipts      TEXT NOT NULL DEFAULT '{}',
      generation    INTEGER NOT NULL DEFAULT 1,
      state         TEXT NOT NULL,
      why           TEXT,
      created_at    INTEGER NOT NULL,
      expires_at    INTEGER NOT NULL,
      answered_by   TEXT,
      answered_at   INTEGER,
      answer        TEXT,
      results       TEXT,
      UNIQUE (session_id, source_seq)
    );
    CREATE INDEX IF NOT EXISTS work_outbox_requests_open ON ${REQUESTS_TABLE}(state, session_id);
  `)
}

const json = <T>(text: string | null, fallback: T): T => {
  if (!text) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}
const refKey = (ref: HeldRef): string => (ref.at === 'host' ? `host:${ref.id}` : `lifeos:${ref.table}:${ref.id}`)
/** The ref a tool lists: a host row's number, or a LifeOS draft's own kind and id. */
export const toolRef = (item: Pick<OutboxItem, 'ref' | 'n'>): string => (item.n !== null ? `#${item.n}` : item.ref.at === 'lifeos' ? `${item.ref.table === 'outbox' ? 'mail' : 'calendar'}:${item.ref.id}` : item.ref.id)

/** The words a request's head says: "Send 4 mails, post 1 message and discard 2". */
export function headOf(rows: readonly { do: AskAction; kind: string }[]): string {
  const counts = new Map<string, number>()
  for (const r of rows) {
    const verb = r.do === 'discard' ? 'discard' : r.do === 'later' ? 'send later' : r.kind === 'teams.post' || r.kind === 'chat.reply' || r.kind === 'frameio.post' ? 'post' : r.kind.includes('calendar') ? 'answer' : r.kind.startsWith('share') ? 'share' : r.kind === 'msform.move' ? 'move' : 'send'
    counts.set(verb, (counts.get(verb) ?? 0) + 1)
  }
  const noun = (verb: string, n: number): string => {
    const one = verb === 'post' ? 'message' : verb === 'answer' ? 'invite' : verb === 'share' ? 'share' : 'item'
    return `${n} ${n === 1 ? one : `${one}s`}`
  }
  const parts = [...counts].map(([verb, n]) => `${verb} ${noun(verb, n)}`)
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '')
  return text ? text[0]!.toUpperCase() + text.slice(1) : ''
}

export interface RequestDeps {
  ctx: WorkCtx
  outbox: Outbox
  /** the host's held rows, for a request its own thread withdraws (`supersede`) */
  store?: HeldStore
  rootOf(sessionId: string): string
  whisper(sessionId: string, text: string): void
  /** his recorded IANA zone */
  zone(): string
  /** the thread is here and not archived */
  alive(sessionId: string): boolean
  now?(): number
}

/** Each host's requests, by its database: a tool's context is made per call, its database is the host's. */
const byDb = new WeakMap<DatabaseSync, OutboxRequests>()
export const requestsOf = (ctx: Pick<WorkCtx, 'db'>): OutboxRequests | null => byDb.get(ctx.db) ?? null

export class OutboxRequests {
  /** Requests claimed whose items are still going: answered, not yet finished (`running` on the wire). */
  private readonly running = new Map<string, number>()
  /** Who hears a request made, answered, declined or ended (the thread records, work/threads/record.ts). */
  private readonly listeners = new Set<(request: OutboxRequest) => void>()

  constructor(private readonly deps: RequestDeps) {
    byDb.set(deps.ctx.db, this)
  }

  private isRunning(id: string): boolean {
    return (this.running.get(id) ?? 0) > 0
  }

  private get db(): DatabaseSync {
    return this.deps.ctx.db
  }
  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  // ── what a thread may see and ask ─────────────────────────────────────

  /** The waiting items a thread may name: its own tree's, and with `workspace` the same job's other threads'. Never another job's. */
  reach(sessionId: string, scope: 'thread' | 'workspace' = 'thread'): { item: OutboxItem; own: boolean }[] {
    const job = this.deps.ctx.scopeOf(sessionId)
    if (!job) return []
    const root = this.deps.rootOf(sessionId)
    // The job's whole waiting set, filtered by job before any cap: a cut list could pass part of a group as all of it.
    const listed = this.deps.outbox.list({ show: 'waiting', workspaceId: job.workspaceId ?? null, limit: REACH_MAX })
    if (listed.items.length >= REACH_MAX) throw new Error(ASK_TOO_MANY)
    return listed.items
      .filter((i) => needsHim(i) && (i.workspaceId ?? null) === (job.workspaceId ?? null) && (i.sector ?? null) === (job.sector ?? null))
      .flatMap((item) => {
        const own = !!item.sessionId && this.deps.rootOf(item.sessionId) === root
        // A Work Chat sees only its own tree; another thread's items join only when asked for.
        if (!own && (scope === 'thread' || !job.workspaceId)) return []
        return [{ item, own }]
      })
  }

  /**
   * The thread tree's own still-held requests of one kind that `same` says it just did another way, withdrawn
   * (`HeldStore.supersede`): out of his count, never run. Answers how many.
   */
  supersede(sessionId: string, kind: OutboxItem['kind'], same: (payload: unknown) => boolean): number {
    const store = this.deps.store
    if (!store) return 0
    const root = this.deps.rootOf(sessionId)
    let n = 0
    for (const row of store.list({ show: 'waiting' })) {
      if (row.kind !== kind || row.state !== 'held' || !row.sessionId || this.deps.rootOf(row.sessionId) !== root || !same(row.payload)) continue
      if (store.supersede(row.id, `Withdrawn: ${GUEST_SUPERSEDED}. The thread made the link itself.`)) n++
    }
    return n
  }

  /** `outbox_list` */
  list(sessionId: string, scope: 'thread' | 'workspace' = 'thread'): WorkToolResult {
    const rows = this.reach(sessionId, scope).map(({ item, own }) => {
      const words = !own && PRIVATE_CHANGE_KINDS.has(item.kind) ? PRIVATE_CHANGE : item.summary
      // An old guest link request: the thread makes the link itself now, which withdraws it.
      const state = item.kind === 'share.guestLink' ? GUEST_SUPERSEDED : item.state === 'stale' ? 'out of date' : item.state === 'failed' && item.outcomeUnknown ? 'may or may not have gone' : item.state
      // Why its own item ended as it did, as his Outbox says it: another thread's reason can quote its file, so it stays his.
      const why = own ? whyOf(item) : null
      return { ref: toolRef(item), act: words, state, thread: own ? 'this thread' : 'another thread', ...(why ? { why } : {}), ...(LATER[item.kind] ? { later: true } : {}) }
    })
    if (!rows.length) return workText('Nothing waits in the Outbox for this thread.')
    return { ...workText(rows.map((r) => [r.ref, r.act, r.state, r.thread, ...(r.why ? [r.why] : [])].join(' · ')).join('\n')), structuredContent: { items: rows } }
  }

  /**
   * `outbox_request`: one request stored, or a refusal an agent can act on. Never performs anything. Items of the
   * asking thread's own tree need no words of his (his rule of 2026-12-02: a thread asks for its own work in the
   * thread); another thread's need his words, quoted, as `judgeAsk` reads them. A thread holds one open request: a new
   * ask joins it rather than stacking a second card.
   */
  async ask(sessionId: string, args: { items: { ref: string; do: AskAction; at?: number }[]; quote?: string }): Promise<WorkToolResult> {
    const refuse = (text: string): WorkToolResult => ({ ...workText(text), isError: true })
    const job = this.deps.ctx.scopeOf(sessionId)
    if (!job || !this.deps.alive(sessionId)) return refuse(ASK_NO_THREAD)
    let reach: { item: OutboxItem; own: boolean }[]
    try {
      reach = this.reach(sessionId, 'workspace')
    } catch (err) {
      return refuse(errorText(err))
    }
    const byTool = new Map(reach.map((r) => [toolRef(r.item), r]))
    const seen = new Set<string>()
    const asked: Asked[] = []
    for (const a of args.items) {
      const hit = byTool.get(a.ref)
      if (!hit) return refuse(ASK_UNKNOWN(a.ref))
      const { item } = hit
      if (seen.has(refKey(item.ref))) return refuse(ASK_TWICE)
      seen.add(refKey(item.ref))
      if (!needsHim(item)) return refuse(ASK_NOT_WAITING(a.ref))
      if (item.kind === 'share.guestLink') return refuse(ASK_GUEST_LINK(a.ref))
      if (item.state === 'stale' && a.do !== 'discard') return refuse(ASK_STALE(a.ref))
      if (a.do === 'later' && !LATER[item.kind]) return refuse(ASK_NO_LATER(a.ref))
      // An item that goes only from its own page is listed all the same: its row says so, and no press on the card takes
      // it. The list's copy of a LifeOS reply lacks the mail it quotes: read fresh, as the press will.
      let ownPage = ownPageOf(item)
      if (!ownPage && item.kind === 'mail.send' && item.ref.at === 'lifeos') {
        const fresh = await this.deps.outbox.get(item.ref).catch(() => null)
        ownPage = !fresh || ownPageOf(fresh)
      }
      asked.push({ ref: item.ref, do: a.do, ...(a.at !== undefined ? { at: a.at } : {}), rev: item.updatedAt, ...(ownPage ? { ownPage: true as const } : {}) })
    }
    const now = this.now()
    const root = this.deps.rootOf(sessionId)
    const quote = args.quote?.trim() ?? ''
    let source: { seq: number; at: number } | null = null
    let digest = ''
    if (quote) {
      const messages = this.deps.ctx.threads.ownerRecent(sessionId, OWNER_MESSAGES).filter((m) => m.at <= now && now - m.at <= REQUEST_TTL_MS)
      const items: AskItem[] = reach.map(({ item, own }) => ({ ref: toolRef(item), n: item.n, kind: item.kind, names: namesOf(item), own, heldAt: item.createdAt, ...(item.ref.at === 'host' ? { chipId: item.ref.id } : {}), ...(opOf(item) ? { op: opOf(item)! } : {}), ...(mayAsk(item) ? { may: mayAsk(item)! } : {}) }))
      // A LifeOS draft with no row here keeps no history: one of the tree's edited after his words makes "all" unprovable.
      const lifeosSince = (at: number): number => reach.filter(({ item, own }) => own && item.ref.at === 'lifeos' && item.updatedAt > at).length
      const verdict = judgeAsk({ quote, messages, items, asked: args.items, zone: this.deps.zone(), decidedSince: (at) => this.decidedSince(root, job.workspaceId ?? null, at) + lifeosSince(at) })
      if (!verdict.ok) return refuse(verdict.refusal)
      source = verdict.source
      digest = createHash('sha256').update(verdict.clause).digest('hex').slice(0, 32)
      // One message of his gives one request: once he answered it, only new words of his give another.
      const prior = this.db.prepare(`SELECT rowid AS n, * FROM ${REQUESTS_TABLE} WHERE session_id = ? AND source_seq = ?`).get(sessionId, verdict.source.seq) as unknown as Row | undefined
      if (prior && prior.state !== 'open') return refuse(ASK_ANSWERED)
    } else {
      // No words of his: the thread's own tree's items alone, sent now or put away, and none he just turned away.
      const outside = args.items.find((a) => !byTool.get(a.ref)!.own)
      if (outside) return refuse(ASK_NEEDS_WORDS(outside.ref))
      if (args.items.some((a) => a.do === 'later')) return refuse(ASK_LATER_WORDS)
      const closedAt = this.declinedWith(root, asked.map((a) => a.ref), now)
      if (closedAt !== null) return refuse(ASK_COOLING(Math.max(1, Math.round((now - closedAt) / 60_000))))
    }
    const expires = (source?.at ?? now) + REQUEST_TTL_MS
    // One open card a thread: a new ask joins it, so the rows stack on one card and never as a second one.
    const open = (this.db.prepare(`SELECT rowid AS n, * FROM ${REQUESTS_TABLE} WHERE session_id = ? AND state = 'open' ORDER BY created_at DESC`).all(sessionId) as unknown as Row[]).map((r) => this.settleIfDone(r)).filter((r) => r.state === 'open')
    for (const extra of open.slice(1)) this.void(this.row(extra.id)!, 'The thread asked again.')
    const joined = open[0] ? this.row(open[0].id) : null
    if (joined) {
      const had = json<Asked[]>(joined.items, [])
      const adds = asked.filter((a) => !had.some((h) => refKey(h.ref) === refKey(a.ref)))
      if (adds.length || (quote && !joined.quote)) {
        this.db
          // His words now carried keep their message's one request: a card with none takes that message's seq.
          .prepare(`UPDATE ${REQUESTS_TABLE} SET items = ?, expires_at = MAX(expires_at, ?), quote = CASE WHEN ? != '' AND quote = '' THEN ? ELSE quote END, source_seq = CASE WHEN ? IS NOT NULL AND source_seq < 0 THEN ? ELSE source_seq END, clause_digest = CASE WHEN ? != '' AND clause_digest = '' THEN ? ELSE clause_digest END WHERE id = ? AND state = 'open'`)
          .run(JSON.stringify([...had, ...adds]), expires, quote, quote.slice(0, 2000), source?.seq ?? null, source?.seq ?? null, digest, digest, joined.id)
        const v = this.view(this.row(joined.id)!)
        this.told(v)
        return this.asked(v)
      }
      // Nothing new: the card above already lists all of it, and this call draws no second one.
      return this.asked(this.view(joined), { again: true })
    }
    // The fresh reads above yield: where the thread stands is read again before anything is stored.
    const still = this.deps.ctx.scopeOf(sessionId)
    if (!this.deps.alive(sessionId) || !still || (still.workspaceId ?? null) !== (job.workspaceId ?? null) || (still.sector ?? null) !== (job.sector ?? null)) return refuse(ASK_NO_THREAD)
    const id = `rq_${randomUUID().replace(/-/g, '').slice(0, 16)}`
    // A request with no words of his keeps a seq of its own below zero: the one-request-a-message rule is for his words.
    const seq = source?.seq ?? -(now * 1000 + Math.floor(Math.random() * 1000))
    this.db
      .prepare(
        `INSERT INTO ${REQUESTS_TABLE} (id, session_id, root_id, workspace_id, sector, quote, source_seq, clause_digest, items, state, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`
      )
      .run(id, sessionId, root, job.workspaceId ?? null, job.sector ?? null, quote.slice(0, 2000), seq, digest, JSON.stringify(asked), now, expires)
    const made = this.view(this.row(id)!)
    this.told(made)
    return this.asked(made)
  }

  /** When he last chose Not now on a request of this tree that listed any of these items, within ASK_COOL_MS; else null. */
  private declinedWith(root: string, refs: readonly HeldRef[], now: number): number | null {
    const keys = new Set(refs.map(refKey))
    const rows = this.db.prepare(`SELECT items, answered_at FROM ${REQUESTS_TABLE} WHERE root_id = ? AND state = 'declined' AND answered_at > ?`).all(root, now - ASK_COOL_MS) as { items: string; answered_at: number }[]
    const hit = rows.filter((r) => json<Asked[]>(r.items, []).some((a) => keys.has(refKey(a.ref))))
    return hit.length ? Math.max(...hit.map((r) => Number(r.answered_at))) : null
  }

  /** The tool's answer: the request's id and host alone, so the card loads it from its host; and plain words for the thread. */
  private asked(r: OutboxRequest, opts: { again?: boolean } = {}): WorkToolResult {
    const said = opts.again
      ? `Already asked: request ${r.n} lists these items, and its card waits for the owner's press. Do not ask again; carry on.`
      : `Asked: request ${r.n} lists ${r.rows.length} item${r.rows.length === 1 ? '' : 's'} (${r.head}). It waits for the owner's press on the card in this thread; nothing has been sent. You will hear how each item ended; carry on with what does not wait on them.`
    // `ask`: how many rows the request had at this call, so the transcript draws the card once, at the newest call that
    // grew it (an earlier call's place reads one muted line); 0 for a call that added nothing.
    const card = { outboxRequest: { id: r.id, host: this.deps.ctx.host, ask: opts.again ? 0 : r.rows.length } }
    return { ...workText(JSON.stringify({ ...card, message: said })), structuredContent: card }
  }

  // ── what his screens read ─────────────────────────────────────────────

  private row(id: string): Row | null {
    return (this.db.prepare(`SELECT rowid AS n, * FROM ${REQUESTS_TABLE} WHERE id = ?`).get(id) as unknown as Row | undefined) ?? null
  }

  /** The open ones, voiding any that ran out or whose items were all decided elsewhere. */
  open(q: { sessionId?: string } = {}): OutboxRequest[] {
    const rows = this.db.prepare(`SELECT rowid AS n, * FROM ${REQUESTS_TABLE} WHERE state = 'open' ${q.sessionId ? 'AND session_id = ?' : ''} ORDER BY created_at ASC`).all(...(q.sessionId ? [q.sessionId] : [])) as unknown as Row[]
    return rows.flatMap((r) => {
      const v = this.settleIfDone(r)
      return v.state === 'open' ? [v] : []
    })
  }

  /** One request as the card draws it: each row its item now, and a receipt for each row he may press as drawn. */
  get(id: string, by: Caller): OutboxRequest {
    const row = this.row(id)
    if (!row) throw new Error(NO_SUCH_REQUEST)
    const v = row.state === 'open' ? this.settleIfDone(row) : this.view(row)
    return v.state === 'open' ? this.withReceipts(v, by) : this.seen(v, by)
  }

  /** He opened a row that changed since the ask: a fresh receipt at what he sees now. He ticks it himself. */
  viewRow(id: string, ref: HeldRef, by: Caller): OutboxRequestRow {
    const row = this.row(id)
    if (!row || row.state !== 'open') throw new Error(REQUEST_CLOSED)
    const asked = json<Asked[]>(row.items, []).find((a) => refKey(a.ref) === refKey(this.deps.outbox.canonical(ref)))
    if (!asked || asked.ownPage) throw new Error(BAD_RECEIPT)
    const item = this.itemOf(asked.ref)
    if (!item || !needsHim(item) || ownPageOf(item) || !this.placed(row, [asked.ref])) throw new Error(REQUEST_CLOSED)
    const issued = json<Record<string, Receipt>>(row.receipts, {})
    if (json<string[]>(row.answer, []).some((rid) => issued[rid] && refKey(issued[rid]!.ref) === refKey(asked.ref))) throw new Error(REQUEST_CLOSED)
    const receipt = this.issue(row, { ref: asked.ref, do: asked.do, ...(asked.at !== undefined ? { at: asked.at } : {}), rev: item.updatedAt })
    return { ref: asked.ref, do: asked.do, ...(asked.at !== undefined ? { at: asked.at } : {}), item: this.shown(item, by), receipt, changed: false, open: true }
  }

  // ── his press ─────────────────────────────────────────────────────────

  /**
   * His press on the card, for the rows he chose: all of them, the ticked ones, or one. One check of the press (open,
   * the generation, the time left, each receipt this request's and not pressed before), one `UPDATE` that adds these
   * receipts to the ones pressed before (the claim: a second press, device or tab of the same rows gets the request as
   * it stands), then each row through the Outbox's own decide in the order the thread listed them, as one press of
   * many. `discard`: of these receipts, the rows he put away in place of what the thread asked. The rows he left wait,
   * and the request stays open for them until each is pressed or decided elsewhere.
   */
  async answer(id: string, receipts: readonly string[], by: string, discard: readonly string[] = []): Promise<OutboxRequest> {
    const row = this.row(id)
    if (!row) throw new Error(NO_SUCH_REQUEST)
    if (row.state !== 'open' || row.expires_at <= this.now()) return this.view(row.state === 'open' ? this.void(row, 'It ran out.') : row)
    const issued = json<Record<string, Receipt>>(row.receipts, {})
    const unique = [...new Set(receipts)]
    const chosen = unique.map((rid) => issued[rid])
    if (!unique.length || chosen.some((r) => !r || r.gen !== Number(row.generation))) throw new Error(BAD_RECEIPT)
    if (discard.some((rid) => !unique.includes(rid))) throw new Error(BAD_RECEIPT)
    const refs = new Set(chosen.map((r) => refKey(r!.ref)))
    if (refs.size !== chosen.length) throw new Error(BAD_RECEIPT)
    const asked = json<Asked[]>(row.items, [])
    if (chosen.some((r) => !asked.some((a) => refKey(a.ref) === refKey(r!.ref) && a.do === r!.do && a.at === r!.at && !a.ownPage))) throw new Error(BAD_RECEIPT)
    // A row pressed before is pressed once: a second press of it gets the request as it stands.
    const before = json<string[]>(row.answer, [])
    const pressed = new Set(before.flatMap((rid) => (issued[rid] ? [refKey(issued[rid]!.ref)] : [])))
    if ([...refs].some((k) => pressed.has(k))) return this.view(row)
    // Where it all stands now: the thread still here, in the same job, and each item still of that job.
    if (!this.placed(row, chosen.map((r) => r!.ref))) return this.view(this.void(row, 'Its thread or an item moved to another job, or the thread was archived.'))
    const claimed = this.db
      .prepare(`UPDATE ${REQUESTS_TABLE} SET answered_by = ?, answered_at = ?, answer = ? WHERE id = ? AND state = 'open' AND generation = ? AND expires_at > ? AND COALESCE(answer, '') = ?`)
      .run(by, this.now(), JSON.stringify([...before, ...unique]), id, row.generation, this.now(), row.answer ?? '')
    if (Number(claimed.changes) !== 1) return this.view(this.row(id)!)
    // In the order the thread listed them: the order it said they must run.
    const order = (r: Receipt): number => asked.findIndex((a) => refKey(a.ref) === refKey(r.ref))
    const run = unique.map((rid) => ({ ...issued[rid]!, ...(discard.includes(rid) ? { do: 'discard' as const } : {}) })).sort((a, b) => order(a) - order(b))
    // Claimed, and its items still to go: a read meanwhile says so, so a press read back now is not called done.
    this.running.set(id, (this.running.get(id) ?? 0) + 1)
    let results: DecisionResult[] = []
    try {
      results = await this.run(id, row, run, by)
    } finally {
      this.running.set(id, (this.running.get(id) ?? 1) - 1)
    }
    // Every row pressed or decided elsewhere: the request is answered, and the thread is woken once with how each ended.
    // Rows still to press: the thread hears this press's ends ahead of its next turn.
    if (!this.finishIfSettled(id)) this.tellThread(row, this.outcomeNote(row, results, this.leftOf(this.row(id)!)))
    this.pushed(id)
    return this.view(this.row(id)!)
  }

  /** The press's rows, each through the Outbox's own decide, in order, its results kept and pushed as each settles. */
  private async run(id: string, row: Row, chosen: Receipt[], by: string): Promise<DecisionResult[]> {
    const root = row.root_id
    // What became of each item is kept as it settles: a press cut off keeps what it reached, and what it never reached
    // reads as not started, never as done.
    const keep = (r: DecisionResult): void => {
      const kept = json<KeptResult[]>(this.row(id)?.results ?? null, []).filter((k) => refKey(k.ref) !== refKey(r.ref))
      // An item the host could not confirm keeps that: May have gone, never "not sent", on every surface.
      kept.push({ ref: r.ref, ok: r.ok, ...(r.error ? { error: r.error } : {}), ...(r.item ? { state: r.item.state } : {}), ...(!r.ok && r.item?.outcomeUnknown ? { unknown: true as const } : {}) })
      this.db.prepare(`UPDATE ${REQUESTS_TABLE} SET results = ? WHERE id = ?`).run(JSON.stringify(kept), id)
      // Each row's end reaches the card as it lands, on every window and the phone.
      this.pushed(id)
    }
    return this.deps.outbox.decide(
      chosen.map((r) => ({ ref: r.ref, do: r.do, rev: r.rev, ...(r.at !== undefined ? { at: r.at } : {}) })),
      {
        by,
        via: `request:${id}`,
        many: true,
        // The asking thread hears one note for the whole press, in place of a note per item of its own.
        quiet: (item) => !!item.sessionId && this.deps.rootOf(item.sessionId) === root,
        // Where it stands is checked again inside each item's own lock, just before its claim: a thread archived or an
        // item moved while earlier items were going stops the rest.
        admit: (item) => (this.placedNow(row, item) ? null : MOVED),
        onResult: keep
      }
    )
  }

  /** How many of the request's rows still wait on him, unpressed. */
  private leftOf(row: Row): number {
    const issued = json<Record<string, Receipt>>(row.receipts, {})
    const pressed = new Set(json<string[]>(row.answer, []).flatMap((rid) => (issued[rid] ? [refKey(issued[rid]!.ref)] : [])))
    return json<Asked[]>(row.items, []).filter((a) => {
      const item = this.itemOf(a.ref)
      return !pressed.has(refKey(a.ref)) && !!item && needsHim(item)
    }).length
  }

  /**
   * An open request he pressed rows of, with every row now pressed or decided elsewhere and no press running: it is
   * answered, its notice is done, and its thread is woken once with how each item ended. True when this call ended it.
   */
  private finishIfSettled(id: string): boolean {
    const row = this.row(id)
    if (!row || row.state !== 'open' || this.isRunning(id) || !json<string[]>(row.answer, []).length || this.leftOf(row) > 0) return false
    const done = this.db.prepare(`UPDATE ${REQUESTS_TABLE} SET state = 'answered' WHERE id = ? AND state = 'open'`).run(id)
    if (Number(done.changes) !== 1) return false
    const kept = json<KeptResult[]>(row.results, [])
    const results: DecisionResult[] = kept.map((k) => {
      const item = this.itemOf(k.ref)
      return { ref: k.ref, ok: k.ok, ...(k.error ? { error: k.error } : {}), ...(item ? { item } : {}) }
    })
    const note = this.outcomeNote(row, results, 0)
    void this.deps.ctx.threads.resume(row.session_id, note).catch(() => this.tellThread(row, note))
    this.deps.ctx.tell.done(requestKey(id))
    this.pushed(id)
    return true
  }

  /**
   * What the asking thread hears of a press: the counts (`answerNote`), then a line an item, by its ref: its own tree's
   * with the reason his Outbox shows, another thread's in fixed words alone (its reason can quote its file).
   */
  private outcomeNote(row: Row, results: readonly DecisionResult[], left: number): string {
    const lines = results.map((r) => {
      const item = r.item ?? this.itemOf(r.ref) ?? undefined
      const own = !!item?.sessionId && this.deps.rootOf(item.sessionId) === row.root_id
      return `${item ? toolRef(item) : r.ref.id}: ${lineOf(r, item, own)}`
    })
    return `${answerNote(row.n, results, left)}${lines.length ? `\n${lines.join('\n')}` : ''}`
  }

  /** Not now: the items still wait in his Outbox. */
  decline(id: string, by: string): OutboxRequest {
    const row = this.row(id)
    if (!row) throw new Error(NO_SUCH_REQUEST)
    if (row.state === 'open' && row.expires_at <= this.now()) return this.view(this.void(row, 'It ran out.'))
    const done = this.db.prepare(`UPDATE ${REQUESTS_TABLE} SET state = 'declined', answered_by = ?, answered_at = ? WHERE id = ? AND state = 'open' AND expires_at > ?`).run(by, this.now(), id, this.now())
    if (Number(done.changes) === 1) {
      this.tellThread(row, `The owner chose Not now on request ${row.n}. The items still wait in his Outbox. Do not ask for them again within 30 minutes unless he asks in words.`)
      this.deps.ctx.tell.done(requestKey(id))
      this.pushed(id)
    }
    return this.view(this.row(id)!)
  }

  /** The threads that asked are gone: their open requests end. */
  sessionsRemoved(ids: readonly string[]): void {
    for (const id of ids) for (const r of this.db.prepare(`SELECT rowid AS n, * FROM ${REQUESTS_TABLE} WHERE (session_id = ? OR root_id = ?) AND state = 'open'`).all(id, id) as unknown as Row[]) this.void(r, 'Its thread was removed.', false)
  }

  /**
   * Every open request told again in the notice's words of now: a row the ledger kept from before, with his quote in
   * it, is replaced under its key by one without (the digest keeps one row a key).
   */
  retell(): void {
    try {
      // The stored rows as they are: LifeOS's list may not have arrived yet, so nothing is judged decided here.
      for (const row of this.db.prepare(`SELECT rowid AS n, * FROM ${REQUESTS_TABLE} WHERE state = 'open'`).all() as unknown as Row[]) this.told(this.view(row), { push: false })
      // A request answered, declined or void whose notice outlived it (a stop before its `done`) leaves the ledger.
      for (const row of this.db.prepare(`SELECT id FROM ${REQUESTS_TABLE} WHERE state != 'open'`).all() as { id: string }[]) this.deps.ctx.tell.done(requestKey(row.id))
    } catch (err) {
      this.deps.ctx.log(`outbox: open requests were not told again: ${errorText(err)}`)
    }
  }

  /** Every open request that ran out or whose items were all decided elsewhere, ended now. */
  sweep(): void {
    try {
      this.open()
    } catch (err) {
      this.deps.ctx.log(`outbox: requests were not swept: ${errorText(err)}`)
    }
  }

  // ── inside ────────────────────────────────────────────────────────────

  private settleIfDone(row: Row): OutboxRequest {
    if (row.expires_at <= this.now()) return this.view(this.void(row, 'It ran out.'))
    if (!this.placed(row, [])) return this.view(this.void(row, 'Its thread moved to another job, or was archived.'))
    const asked = json<Asked[]>(row.items, [])
    // An item LifeOS holds is unknown here until its list has arrived: absent then is not decided.
    const loaded = this.deps.outbox.lifeos?.loadedTables?.() ?? null
    const unknown = asked.some((a) => a.ref.at === 'lifeos' && !this.itemOf(a.ref) && !(a.ref.table === 'outbox' ? loaded?.outbox : loaded?.calendarOps))
    const items = asked.map((a) => this.itemOf(a.ref))
    // A request he pressed rows of ends answered once the rest were decided elsewhere; one he never pressed is void.
    if (!unknown && json<string[]>(row.answer, []).length && this.finishIfSettled(row.id)) return this.view(this.row(row.id)!)
    if (!unknown && !json<string[]>(row.answer, []).length && items.every((i) => !i || !needsHim(i))) return this.view(this.void(row, 'Every item was decided elsewhere.'))
    return this.view(row)
  }

  private void(row: Row, why: string, tell = true): Row {
    const done = this.db.prepare(`UPDATE ${REQUESTS_TABLE} SET state = 'void', why = ?, generation = generation + 1 WHERE id = ? AND state = 'open'`).run(why, row.id)
    if (Number(done.changes) === 1) {
      if (tell) this.tellThread(row, `Request ${row.n} ran out; the items still wait in his Outbox.`)
      this.deps.ctx.tell.done(requestKey(row.id))
      this.pushed(row.id)
    }
    return this.row(row.id) ?? row
  }

  /** The asking thread is still here, unarchived, in the request's job, and each named item is still of that job. */
  private placed(row: Row, refs: readonly HeldRef[]): boolean {
    if (!this.deps.alive(row.session_id)) return false
    const job = this.deps.ctx.scopeOf(row.session_id)
    if (!job || (job.workspaceId ?? null) !== row.workspace_id || (job.sector ?? null) !== row.sector) return false
    return refs.every((ref) => {
      const item = this.itemOf(ref)
      return !!item && this.itemPlaced(row, item)
    })
  }

  /** The request's thread still stands where it asked, and this row's item too (`admit`, inside the item's lock). */
  private placedNow(row: Row, item: { workspaceId: string | null; sector: string | null; sessionId: string | null }): boolean {
    return this.placed(row, []) && this.itemPlaced(row, item)
  }

  /** An item is of the request's job by its stamp and by where its own thread stands now. */
  private itemPlaced(row: Row, item: { workspaceId: string | null; sector: string | null; sessionId: string | null }): boolean {
    if ((item.workspaceId ?? null) !== row.workspace_id || (item.sector ?? null) !== row.sector) return false
    if (!item.sessionId) return true
    const now = this.deps.ctx.scopeOf(item.sessionId)
    return !!now && (now.workspaceId ?? null) === row.workspace_id && (now.sector ?? null) === row.sector
  }

  /** How many of the asking tree's items, held before `at` and waiting then, were decided after it. */
  private decidedSince(root: string, workspaceId: string | null, at: number): number {
    const rows = this.db
      .prepare(
        `SELECT session_id FROM work_held_acts WHERE ${workspaceId === null ? 'workspace_id IS NULL' : 'workspace_id = ?'} AND created_at <= ? AND ((decided_at IS NOT NULL AND decided_at > ?) OR (dismissed_at IS NOT NULL AND dismissed_at > ?) OR (state IN ('held', 'failed', 'scheduled', 'stale') AND updated_at > ?))`
      )
      .all(...(workspaceId === null ? [] : [workspaceId]), at, at, at, at) as { session_id: string | null }[]
    return rows.filter((r) => !!r.session_id && this.deps.rootOf(r.session_id) === root).length
  }

  private itemOf(ref: HeldRef): OutboxItem | null {
    return this.deps.outbox.itemNow(ref)
  }

  private view(row: Row): OutboxRequest {
    const asked = json<Asked[]>(row.items, [])
    const issued = json<Record<string, Receipt>>(row.receipts, {})
    const answeredRefs = new Set(json<string[]>(row.answer, []).flatMap((rid) => (issued[rid] ? [refKey(issued[rid]!.ref)] : [])))
    const results = json<KeptResult[]>(row.results, [])
    const rows: OutboxRequestRow[] = asked.map((a) => {
      const item = this.itemOf(a.ref)
      // A press cut off before its results were kept still says what became of each item it reached.
      const chosenHere = answeredRefs.has(refKey(a.ref))
      // While a press runs, an item it has not reached yet has no result: it may still go.
      const result = results.find((r) => refKey(r.ref) === refKey(a.ref)) ?? (chosenHere && results.length && !this.isRunning(row.id) ? { ok: false, error: 'not started' } : undefined)
      return { ref: a.ref, do: a.do, ...(a.at !== undefined ? { at: a.at } : {}), ...(item ? { item } : {}), changed: !!item && item.updatedAt !== a.rev, open: !!item && needsHim(item) && !chosenHere, ...(a.ownPage || (item && ownPageOf(item)) ? { ownPage: true as const } : {}), ...(result ? { result } : {}) }
    })
    return {
      id: row.id,
      n: Number(row.n),
      sessionId: row.session_id,
      workspaceId: row.workspace_id,
      sector: row.sector,
      quote: row.quote,
      // The window's own words for it (shared/work/outboxHead.ts), so the notice, the card and the row say one thing.
      head: rows.every((r) => r.item) && rows.length ? summaryHead(rows.filter((r) => r.do === 'send').map((r) => r.item!), rows.filter((r) => r.do === 'discard').map((r) => r.item!), { later: rows.filter((r) => r.do === 'later').map((r) => r.item!) }) : headOf(asked.map((a) => ({ do: a.do, kind: rows.find((r) => refKey(r.ref) === refKey(a.ref))?.item?.kind ?? 'mail.send' }))),
      state: row.state as RequestState,
      ...(row.why ? { why: row.why } : {}),
      createdAt: Number(row.created_at),
      expiresAt: Number(row.expires_at),
      answeredBy: row.answered_by,
      answeredAt: row.answered_at === null ? null : Number(row.answered_at),
      rows,
      ...(this.isRunning(row.id) ? { running: true as const } : {})
    }
  }

  /** Receipts for every row he may press as the card draws it now: unchanged since the ask, still waiting. */
  private withReceipts(v: OutboxRequest, by: Caller): OutboxRequest {
    const row = this.row(v.id)!
    return {
      ...this.seen(v, by),
      rows: v.rows.map((r) => {
        const shown = { ...r, ...(r.item ? { item: this.shown(r.item, by) } : {}) }
        if (!r.item || !r.open || r.changed || r.ownPage) return shown
        return { ...shown, receipt: this.issue(row, { ref: r.ref, do: r.do, ...(r.at !== undefined ? { at: r.at } : {}), rev: r.item.updatedAt }) }
      })
    }
  }

  /** The same receipt for the same row at the same revision; a new one when it moved. */
  private issue(row: Row, r: Omit<Receipt, 'gen'>): string {
    const issued = json<Record<string, Receipt>>(this.row(row.id)?.receipts ?? row.receipts, {})
    const gen = Number(row.generation)
    const same = Object.entries(issued).find(([, x]) => refKey(x.ref) === refKey(r.ref) && x.rev === r.rev && x.do === r.do && x.at === r.at && x.gen === gen)
    if (same) return same[0]
    const rid = `rc_${randomUUID().replace(/-/g, '').slice(0, 16)}`
    issued[rid] = { ...r, gen }
    this.db.prepare(`UPDATE ${REQUESTS_TABLE} SET receipts = ? WHERE id = ?`).run(JSON.stringify(issued), row.id)
    return rid
  }

  private seen(v: OutboxRequest, by: Caller): OutboxRequest {
    return { ...v, rows: v.rows.map((r) => (r.item ? { ...r, item: this.shown(r.item, by) } : r)) }
  }

  /** A private change is his press's alone to read (index.ts `seenBy`'s rule). */
  private shown(item: OutboxItem, by: Caller): OutboxItem {
    if (pressesFor(by) || !PRIVATE_CHANGE_KINDS.has(item.kind)) return item
    return { ...item, summary: PRIVATE_CHANGE, payload: null, error: null }
  }

  private tellThread(row: Row, text: string): void {
    try {
      this.deps.whisper(row.session_id, text)
    } catch (err) {
      this.deps.ctx.log(`outbox: request ${row.n}'s thread was not told: ${errorText(err)}`)
    }
  }

  /** The notice: he asked for it and waits on it, so it does not wait for the digest. It opens the thread, where the card is. */
  private told(r: OutboxRequest, opts: { push?: boolean } = {}): void {
    try {
      // Counts and verbs alone: a digest read needs only read, and his quote can name a person or a file.
      // Counts and kinds, never a tool's or an add-on's own words: a digest read needs only read.
      const items = r.rows.every((row) => row.item) && r.rows.length
      const title = items ? summaryHead(r.rows.filter((row) => row.do === 'send').map((row) => row.item!), r.rows.filter((row) => row.do === 'discard').map((row) => row.item!), { later: r.rows.filter((row) => row.do === 'later').map((row) => row.item!), generic: true }) : r.head
      this.deps.ctx.tell({ kind: 'outbox.request', workspaceId: r.workspaceId, title: `Asked: ${title}`, key: requestKey(r.id), open: { thread: r.sessionId }, by: r.createdAt + 60_000 })
    } catch (err) {
      this.deps.ctx.log(`outbox: request ${r.n} was not told: ${errorText(err)}`)
    }
    if (opts.push !== false) this.pushed(r.id)
  }

  /** Hears each request that moved, as it stands now; returns its off. */
  onChange(fn: (request: OutboxRequest) => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private pushed(id: string): void {
    try {
      const row = this.row(id)
      if (!row) return
      const request = this.view(row)
      this.deps.ctx.push({ push: 'work.outbox.request', request }, { need: 'approve' })
      for (const fn of this.listeners) fn(request)
    } catch (err) {
      this.deps.ctx.log(`outbox: request ${id} was not pushed: ${errorText(err)}`)
    }
  }
}

export const requestKey = (id: string): string => `request:${id}`

/**
 * What a request may ask for an item, where not every action: one from its own page none, one out of date a discard
 * alone, one that cannot wait no later send (`ask`'s own refusals). A range or an "all" covers it only for those.
 */
function mayAsk(item: OutboxItem): AskAction[] | null {
  if (item.kind === 'share.guestLink' || ownPageOf(item)) return []
  if (item.state === 'stale') return ['discard']
  return LATER[item.kind] ? null : ['send', 'discard']
}

/** One item's end in the asking thread's note: what it did, or why not; another thread's reason in fixed words alone. */
function lineOf(r: DecisionResult, item: OutboxItem | undefined, own: boolean): string {
  const state = r.item?.state ?? item?.state
  if (r.ok) return state === 'scheduled' ? 'scheduled' : state === 'discarded' || (state === 'stale' && (r.item ?? item)?.dismissedAt) ? 'discarded' : r.item?.lifeos === 'queued' ? 'queued in LifeOS' : 'sent'
  const why = own && (r.item ?? item) ? whyOf({ ...(r.item ?? item)!, ...(r.error && !(r.item ?? item)!.error ? { error: r.error } : {}) }) : null
  if (why) return why
  if (r.item?.outcomeUnknown) return 'it may or may not have gone; he checks before it is sent again'
  return /changed since/i.test(r.error ?? '') ? 'not sent: it changed since he saw it' : /own page/i.test(r.error ?? '') ? 'not sent: it goes from its own page' : 'not sent'
}

/** Why an item did not go, in the words his Outbox shows: the failure or the out-of-date reason, and whether it may have gone. */
export function whyOf(item: Pick<OutboxItem, 'state' | 'error' | 'outcomeUnknown'>): string | null {
  const error = item.error?.trim()
  if (item.state === 'failed') return item.outcomeUnknown ? `It may or may not have gone; he checks before it is sent again.${error ? ` ${error}` : ''}` : `Not sent.${error ? ` ${error}` : ''}`
  if (item.state === 'stale') return `Out of date.${error ? ` ${error}` : ''}`
  return null
}

/** A live screen's act, a computer act and a LifeOS reply that quotes its mail go only from their own page, alone. */
const ownPageOf = (item: OutboxItem): boolean => item.state === 'live' || item.kind === 'computer.act' || (item.kind === 'mail.send' && !!(item.payload as { quote?: unknown } | null)?.quote)

/** A calendar act's own answer, so "accept" never names a decline. */
function opOf(item: OutboxItem): string | null {
  const p = (item.payload ?? {}) as Record<string, unknown>
  if (item.kind === 'calendar.op') return typeof p.kind === 'string' ? p.kind : null
  if (item.kind === 'office.calendar.op') return p.op === 'create' ? 'create' : typeof p.answer === 'string' ? p.answer : null
  return null
}

/** What names an item exactly, for "a unique full name": its people, its place, its file, its title. */
function namesOf(item: OutboxItem): string[] {
  const p = (item.payload ?? {}) as Record<string, unknown>
  const out: string[] = []
  const add = (v: unknown): void => {
    if (typeof v === 'string' && v.trim().length >= 3) out.push(v.trim())
  }
  const people = (list: unknown): void => {
    if (Array.isArray(list)) for (const a of list) typeof a === 'string' ? add(a) : (add((a as { name?: unknown })?.name), add((a as { address?: unknown })?.address))
  }
  const m = (p.message ?? null) as Record<string, unknown> | null
  if (m) {
    people(m.to)
    add(m.subject)
  }
  people(p.to)
  add(p.subject)
  add(p.chat)
  add(p.title)
  add(p.name)
  add(p.email)
  add(p.eventTitle)
  return [...new Set(out)]
}

/** What the asking thread hears once his press settled: counts and safe reasons, never another thread's words. */
export function answerNote(n: number, results: readonly DecisionResult[], left: number): string {
  const ok = results.filter((r) => r.ok)
  const scheduled = ok.filter((r) => r.item?.state === 'scheduled').length
  const discarded = ok.filter((r) => r.item?.state === 'discarded' || (r.item?.state === 'stale' && r.item.dismissedAt)).length
  const queued = ok.filter((r) => r.item?.state !== 'scheduled' && r.item?.state !== 'discarded' && r.item?.state !== 'stale' && (r.item?.kind === 'mail.send' || r.item?.kind === 'calendar.op')).length
  const sent = ok.length - queued - scheduled - discarded
  const unknown = results.filter((r) => !r.ok && r.item?.outcomeUnknown)
  const failed = results.filter((r) => !r.ok && !r.item?.outcomeUnknown)
  // Fixed words only: a provider's own error can quote a file or a person, and the thread's transcript is read by more than his press.
  const why = (f: DecisionResult): string => (/changed since/i.test(f.error ?? '') ? 'changed since he saw it' : /out of date/i.test(f.error ?? '') ? 'out of date' : /own page/i.test(f.error ?? '') ? 'goes from its own page' : 'not sent')
  const reasons = [...new Set(failed.map(why))]
  const parts = [
    ...(sent ? [`sent ${sent}`] : []),
    ...(queued ? [`queued ${queued} in LifeOS (they go after his undo time)`] : []),
    ...(scheduled ? [`scheduled ${scheduled}`] : []),
    ...(discarded ? [`discarded ${discarded}`] : []),
    ...(unknown.length ? [`${unknown.length} may have gone (its send did not say how it ended; it is not to be sent again until he has checked)`] : []),
    ...(failed.length ? [`${failed.length} not sent (${reasons.join('; ')})`] : []),
    ...(left ? [`${left} still wait${left === 1 ? 's' : ''} on the card for his press`] : [])
  ]
  return `The owner approved request ${n}: ${parts.join(', ') || 'nothing went'}. Do not send any of them another way.`
}

// ── the tools ───────────────────────────────────────────────────────────

const ListInput = z.object({ scope: z.enum(['thread', 'workspace']).optional().describe('thread (default): this thread and its subagents; workspace: also the same job\'s other threads') }).strict()
const AskInputSchema = z
  .object({
    items: z
      .array(
        z.object({
          ref: z.string().min(1).max(200).describe('the ref outbox_list gave'),
          do: z.enum(['send', 'discard', 'later']),
          at: z.number().int().optional().describe('for later: the exact time he named, ms since the epoch')
        }).strict()
      )
      .min(1)
      .max(50),
    quote: z.string().min(1).max(2000).optional().describe("his own words in this thread that tell you to do this, quoted exactly; needed only for another thread's items")
  })
  .strict()

export function requestTools(): WorkTool[] {
  const need = (ctx: ToolCtx): OutboxRequests => {
    const r = requestsOf(ctx)
    if (!r) throw new Error('the Outbox is not running on this host')
    return r
  }
  return [
    {
      name: 'outbox_list',
      description:
        "List the held items waiting in the owner's Outbox that this thread may ask him about, each with the ref outbox_request takes. Read only. Each of this thread's own items that did not go carries why, in the words his Outbox shows him: read it here before you tell the owner why an item failed or went out of date, and never guess.",
      input: ListInput,
      readOnly: true,
      run: async (args, ctx) => need(ctx).list(ctx.sessionId, (args as z.infer<typeof ListInput>).scope ?? 'thread')
    },
    {
      name: 'outbox_request',
      description:
        "Ask the owner to approve held items on a card in this thread, where he approves all, some or one, or discards them. When you have held everything a step needs, call this once with all of this thread's held items (and its subagents'), in the order they must run; they need no words of his. Another thread's items you may list only when he told you in words to send or discard them: quote his words. A thread has one open card, and a new ask joins it. It only asks: nothing goes until his press on the card, and you hear how each item ended.",
      input: AskInputSchema,
      readOnly: true,
      run: (args, ctx) => need(ctx).ask(ctx.sessionId, AskInputSchema.parse(args))
    }
  ]
}
