import type { HeldRow, HeldStore } from './store'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { DecisionResult, OutboxItem, OutboxRequest, OutboxRequestRow } from '@shared/contract-work-outbox'
import { errorText, needsHim, workText, type HeldRef, type WorkToolResult } from '@shared/work'
import { summaryHead } from '@shared/work/outboxHead'
import type { Caller, ToolCtx, WorkCtx, WorkTool } from '../modules'
import { pressesFor } from '../files/policy'
import { LATER, type Outbox } from './outbox'
import { PRIVATE_CHANGE, PRIVATE_CHANGE_KINDS } from './words'

/**
 * A thread asks for his press (docs/agents/work-outbox.md "A thread asks for his press"). Whenever something waits on
 * him, a Work thread calls `outbox_request` with the items: the host checks only facts (the item is in its reach, waits,
 * is listed once), stores one request, the thread's one card, and answers "asked". It performs nothing. The
 * transcript draws a card from the request's id; every press on it is his window's or his phone's own
 * `work.outbox.decide({request, receipts})` or `decline`, behind the Outbox's person gate. Away, a model, a routine,
 * a guest and a far parent have no way to reach either: no tool names them.
 *
 * What his press may release is bound to what he saw (the plan's contract, rule 4): each row he can press is a receipt
 * this host issued for this request, at the revision the card drew; the press names receipts, and the host allows
 * omissions only. One `UPDATE` claims the request, so a second press, device or tab gets it as it stands.
 */

export const REQUESTS_TABLE = 'work_outbox_requests'
/** A request lasts a day from the ask that made it, or the last that joined it. */
export const REQUEST_TTL_MS = 24 * 3_600_000
/** The most waiting items of one job a thread's reach reads. */
const REACH_MAX = 1000

export const ASK_NO_THREAD = 'Refused: only a thread of a job asks for his press.'
/** One refusal for a ref unknown here and one of another job's: a thread learns nothing of what waits elsewhere. */
export const ASK_UNKNOWN = (ref: string): string => `Refused: there is no waiting item ${ref} in this thread's job. Call outbox_list for the refs.`
/** A ref `outbox_list` gave for an item another computer holds ("mail:… on The box"). */
export const ASK_ELSEWHERE = (ref: string): string => `Refused: ${ref} waits on another computer, which keeps this job. The owner presses it in the Outbox there; no card here can ask for it.`
export const ASK_NOT_WAITING = (ref: string): string => `Refused: item ${ref} is not waiting on him (it is being sent, scheduled or done).`
/** An old held guest link request: a thread makes the link itself now (docs/agents/work-guests.md "A thread's link"). */
export const GUEST_SUPERSEDED = 'superseded by guest_link: make the link directly'
export const ASK_GUEST_LINK = (ref: string): string => `Refused: item ${ref} is an old guest link request, ${GUEST_SUPERSEDED}. guest_link makes it now, with no press, and withdraws this request.`
/** A held add-on call that waits for no press any more (its tool runs now): the thread makes it again, which puts the item away. */
export const ASK_RUNS = (ref: string): string => `Refused: item ${ref} needs no press any more. Make the same call again now: it runs, and the item is put away.`
export const ASK_STALE = (ref: string): string => `Refused: item ${ref} went out of date. Only a discard can be asked for it.`
export const ASK_NO_LATER = (ref: string): string => `Refused: item ${ref} cannot be sent later.`
export const ASK_TWICE = 'Refused: an item is listed twice.'
/** After his Not now, a thread's next ask waits for a message of his in the thread, or this long. */
export const ASK_CLOSED_MS = 2 * 60_000
export const ASK_CLOSED = 'Not asked: the owner just closed the card. It comes back once he writes in this thread, or in two minutes; carry on meanwhile.'
export const ASK_NO_TIME = (ref: string): string => `Refused: a later send of item ${ref} needs \`at\`, a time ahead (ms since the epoch); the card shows it to him.`
/** The one kind of thing a request does to each item: send now, put away, or send at a time. */
export type AskAction = 'send' | 'discard' | 'later'
/** Why a request ended when his "Approve everything automatically" came on for its job: the card says it in his words. */
export const AUTO_WHY = 'Approving automatically'
export const ASK_AUTO = "Not asked: the owner approves everything in this job automatically, so each item goes as it is held and nothing waits for a card. You hear how each ended; report that."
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
    const verb = r.do === 'discard' ? 'discard' : r.do === 'later' ? 'send later' : r.kind === 'teams.post' || r.kind === 'chat.reply' || r.kind === 'frameio.post' ? 'post' : r.kind.includes('calendar') ? 'answer' : r.kind.startsWith('share') ? 'share' : r.kind === 'msform.move' ? 'move' : r.kind === 'meet.publish' ? 'publish' : 'send'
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

/** One waiting item as `outbox_list` says it. */
export interface ListedItem { ref: string; act: string; state: string; own: boolean; why?: string; later?: true }
/** What waits on the computer that keeps the thread's job, or why that could not be read (`away`). `on`: its name. */
export type AtHome = { on: string; items: ListedItem[] } | { on: string; away: string }

export interface RequestDeps {
  ctx: WorkCtx
  outbox: Outbox
  /** the host's held rows, for a request its own thread withdraws (`supersede`) */
  store?: HeldStore
  rootOf(sessionId: string): string
  whisper(sessionId: string, text: string): void
  /** his recorded IANA zone */
  zone(): string
  /** for a thread whose job another computer keeps: what waits for it there (lifeos/far.ts `waitingAtHome`); null where the job is kept here */
  atHome?(sessionId: string, scope: 'thread' | 'workspace'): Promise<AtHome | null>
  /** Whether a held add-on call would run now if its thread made it again (ctx.ts) */
  runsNow?(item: OutboxItem): Promise<boolean>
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
   * (`HeldStore.supersede`): out of his count, never run. `why` is what his Outbox says of each. Answers the ones put away.
   */
  supersede(sessionId: string, kind: OutboxItem['kind'], why: string, same: (payload: unknown) => boolean): HeldRow[] {
    const store = this.deps.store
    if (!store) return []
    const root = this.deps.rootOf(sessionId)
    return store.list({ show: 'waiting', kind, limit: REACH_MAX }).flatMap((row) => {
      if (row.state !== 'held' || !row.sessionId || this.deps.rootOf(row.sessionId) !== root || !same(row.payload)) return []
      return store.supersede(row.id, why) ?? []
    })
  }

  private listed(item: OutboxItem, own: boolean): ListedItem {
    const act = !own && PRIVATE_CHANGE_KINDS.has(item.kind) ? PRIVATE_CHANGE : item.summary
    // An old guest link request: the thread makes the link itself now, which withdraws it.
    const state = item.kind === 'share.guestLink' ? GUEST_SUPERSEDED : item.state === 'stale' ? 'out of date' : item.state === 'failed' && item.outcomeUnknown ? 'may or may not have gone' : item.state
    // Why its own item ended as it did, as his Outbox says it: another thread's reason can quote its file, so it stays his.
    const why = own ? whyOf(item) : null
    return { ref: toolRef(item), act, state, own, ...(why ? { why } : {}), ...(LATER[item.kind] && item.state === 'held' ? { later: true } : {}) }
  }

  /**
   * What waits here for a thread of this job on another of his computers, whose drafts LifeOS holds under this one
   * (lifeos/far.ts): named `<computer>:<thread>` on the draft, and a thread of this computer to no one.
   */
  waitingFor(job: { id: string; sector?: string | null }, thread: string, scope: 'thread' | 'workspace'): ListedItem[] {
    const { outbox } = this.deps
    return outbox.list({ show: 'waiting', workspaceId: job.id, limit: REACH_MAX }).items
      .filter((i) => needsHim(i) && i.workspaceId === job.id && (i.sector ?? null) === (job.sector ?? null))
      .flatMap((i) => {
        const own = i.ref.at === 'lifeos' && outbox.lifeos?.threadOf?.(i.ref) === thread
        return own || scope === 'workspace' ? [this.listed(i, own)] : []
      })
  }

  /** `outbox_list`: what waits here, then what waits on the computer that keeps the job, each row naming it. */
  async list(sessionId: string, scope: 'thread' | 'workspace' = 'thread'): Promise<WorkToolResult> {
    const line = (r: ListedItem, on?: string): string =>
      [on ? `${r.ref} on ${on}` : r.ref, r.act, r.state, r.own ? 'this thread' : 'another thread', ...(r.why ? [r.why] : []), ...(r.later && !on ? ['can be sent later'] : [])].join(' · ')
    const lines = this.reach(sessionId, scope).map(({ item, own }) => line(this.listed(item, own)))
    const far = (await this.deps.atHome?.(sessionId, scope)) ?? null
    if (far && 'items' in far && far.items.length) {
      lines.push(...far.items.map((r) => line(r, far.on)), `The owner presses what waits on ${far.on} in the Outbox there: outbox_request here cannot ask for it.`)
    }
    if (far && 'away' in far) lines.push(`${far.on} keeps this job, and what waits there for this thread could not be read: ${far.away}`)
    return workText(lines.length ? lines.join('\n') : `Nothing waits in the Outbox for this thread${far ? `, here or on ${far.on}` : ''}.`)
  }

  /**
   * `outbox_request`: one request stored, or a refusal of fact. The card is the check, never his words: any waiting
   * item in the thread's reach may be asked for, and a new ask joins the thread's open card rather than stacking a second.
   */
  async ask(sessionId: string, args: { items: { ref: string; do: AskAction; at?: number }[]; quote?: string }): Promise<WorkToolResult> {
    const refuse = (text: string): WorkToolResult => ({ ...workText(text), isError: true })
    const job = this.deps.ctx.scopeOf(sessionId)
    if (!job || !this.deps.alive(sessionId)) return refuse(ASK_NO_THREAD)
    // His "Approve everything automatically" is on for the job: what it lets go (`autoReleases`) goes with no card.
    // Anything else that waits on him still may come to him on one: a kind or an item only his press releases
    // (`neverAuto`, `pressOnly`), and a press that failed.
    const auto = !!this.deps.store?.autoOn(job.workspaceId ?? null)
    let reach: { item: OutboxItem; own: boolean }[]
    try {
      reach = this.reach(sessionId, 'workspace')
    } catch (err) {
      return refuse(errorText(err))
    }
    const byTool = new Map(reach.map((r) => [toolRef(r.item), r]))
    // With the switch on, a card is only for what is always his press: an ask that names none of those draws no card.
    const forCard = (item: OutboxItem | undefined): boolean => !!item && needsHim(item) && !this.deps.outbox.autoReleases(item)
    if (auto && !args.items.some((a) => forCard(byTool.get(a.ref)?.item))) return refuse(ASK_AUTO)
    const seen = new Set<string>()
    const asked: Asked[] = []
    for (const a of args.items) {
      const hit = byTool.get(a.ref)
      if (!hit) return refuse(a.ref.includes(' on ') ? ASK_ELSEWHERE(a.ref) : ASK_UNKNOWN(a.ref))
      const { item, own } = hit
      if (seen.has(refKey(item.ref))) return refuse(ASK_TWICE)
      seen.add(refKey(item.ref))
      if (auto && this.deps.outbox.autoReleases(item)) return refuse(ASK_AUTO)
      if (!needsHim(item)) return refuse(ASK_NOT_WAITING(a.ref))
      if (item.kind === 'share.guestLink') return refuse(ASK_GUEST_LINK(a.ref))
      if (item.state === 'stale' && a.do !== 'discard') return refuse(ASK_STALE(a.ref))
      if (own && a.do === 'send' && item.kind === 'addon.call' && item.state === 'held' && (await this.deps.runsNow?.(item))) return refuse(ASK_RUNS(a.ref))
      if (a.do === 'later' && !LATER[item.kind]) return refuse(ASK_NO_LATER(a.ref))
      // A later send at the time the thread proposes: the card shows it on the row, and nothing is scheduled without his press.
      if (a.do === 'later' && (a.at === undefined || a.at <= this.now())) return refuse(ASK_NO_TIME(a.ref))
      // Every kind goes from the card, a live screen's act and a computer act too: the press runs them one at a time.
      asked.push({ ref: item.ref, do: a.do, ...(a.at !== undefined ? { at: a.at } : {}), rev: item.updatedAt })
    }
    const now = this.now()
    const root = this.deps.rootOf(sessionId)
    // The card is the check: a thread brings it up for any waiting item in its reach, with no words of his. A quote an
    // older thread still sends is ignored, never judged. Only his press on the card releases anything.
    // He closed this thread's card without pressing: the next ask waits for a word of his here, or two minutes.
    const closed = this.closedAt(sessionId)
    if (closed !== null && now - closed < ASK_CLOSED_MS && !this.deps.ctx.threads.ownerRecent(sessionId, 1).some((m) => m.at >= closed)) return refuse(ASK_CLOSED)
    const expires = now + REQUEST_TTL_MS
    // One open card a thread: a new ask joins it, so the rows stack on one card and never as a second one.
    const open = (this.db.prepare(`SELECT rowid AS n, * FROM ${REQUESTS_TABLE} WHERE session_id = ? AND state = 'open' ORDER BY created_at DESC`).all(sessionId) as unknown as Row[]).map((r) => this.settleIfDone(r)).filter((r) => r.state === 'open')
    for (const extra of open.slice(1)) this.void(this.row(extra.id)!, 'The thread asked again.')
    const joined = open[0] ? this.row(open[0].id) : null
    if (joined) {
      const had = json<Asked[]>(joined.items, [])
      const adds = asked.filter((a) => !had.some((h) => refKey(h.ref) === refKey(a.ref)))
      if (adds.length) {
        this.db.prepare(`UPDATE ${REQUESTS_TABLE} SET items = ?, expires_at = MAX(expires_at, ?) WHERE id = ? AND state = 'open'`).run(JSON.stringify([...had, ...adds]), expires, joined.id)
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
    // No message of his stands behind a request: its seq is its own, below zero, unique for the thread.
    const seq = -(now * 1000 + Math.floor(Math.random() * 1000))
    this.db
      .prepare(
        `INSERT INTO ${REQUESTS_TABLE} (id, session_id, root_id, workspace_id, sector, quote, source_seq, clause_digest, items, state, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`
      )
      .run(id, sessionId, root, job.workspaceId ?? null, job.sector ?? null, '', seq, '', JSON.stringify(asked), now, expires)
    const made = this.view(this.row(id)!)
    this.told(made)
    return this.asked(made)
  }

  /**
   * His "Approve everything automatically" came on for a job: each open card there ends as "Approving automatically"
   * (its items go as the Outbox releases them) and its thread hears it once.
   */
  autoOn(workspaceId: string): void {
    for (const row of this.db.prepare(`SELECT rowid AS n, * FROM ${REQUESTS_TABLE} WHERE workspace_id = ? AND state = 'open'`).all(workspaceId) as unknown as Row[]) {
      // What the switch does not let go stays on its card: a kind or an item only his press releases, a failed press.
      const asked = json<Asked[]>(row.items, [])
      const his = asked.filter((a) => {
        const item = this.itemOf(a.ref)
        return !!item && needsHim(item) && !this.deps.outbox.autoReleases(item)
      })
      if (his.length === asked.length && asked.length) continue
      if (his.length) {
        this.db.prepare(`UPDATE ${REQUESTS_TABLE} SET items = ? WHERE id = ? AND state = 'open'`).run(JSON.stringify(his), row.id)
        this.told(this.view(this.row(row.id)!))
        this.tellThread(row, `The owner turned on approving this job automatically: request ${row.n} keeps the ${his.length === 1 ? 'item' : `${his.length} items`} that still ${his.length === 1 ? 'needs' : 'need'} his own press, and its other items go without it. You will hear how each ended.`)
        continue
      }
      if (this.void(row, AUTO_WHY, false).state === 'void')
        this.tellThread(row, `The owner turned on approving this job automatically: request ${row.n}'s items go without his press, and you will hear how each ended. Do not ask again.`)
    }
  }

  /** When he last chose Not now on this thread's card, else null. */
  private closedAt(sessionId: string): number | null {
    const row = this.db.prepare(`SELECT MAX(answered_at) AS at FROM ${REQUESTS_TABLE} WHERE session_id = ? AND state = 'declined'`).get(sessionId) as { at: number | null } | undefined
    return row?.at == null ? null : Number(row.at)
  }


  /** The tool's answer: the request's id and host alone, so the card loads it from its host; and plain words for the thread. */
  private asked(r: OutboxRequest, opts: { again?: boolean } = {}): WorkToolResult {
    const said = opts.again
      ? `Already asked: request ${r.n} lists these items, and its card waits for the owner's press. Do not ask again; carry on.`
      : `Asked: request ${r.n} lists ${r.rows.length} item${r.rows.length === 1 ? '' : 's'} (${genericHead(r)}). It waits for the owner's press on the card in this thread; nothing has been sent. You will hear how each item ended; carry on with what does not wait on them.`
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
    if (!asked) throw new Error(BAD_RECEIPT)
    const item = this.itemOf(asked.ref)
    if (!item || !needsHim(item) || !this.placed(row, [asked.ref])) throw new Error(REQUEST_CLOSED)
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
   * many. `discard`: of these receipts, the rows he put away in place of what the thread asked; `now`: later sends he
   * sends now. The rows he left wait,
   * and the request stays open for them until each is pressed or decided elsewhere.
   */
  async answer(id: string, receipts: readonly string[], by: string, discard: readonly string[] = [], now: readonly string[] = []): Promise<OutboxRequest> {
    const row = this.row(id)
    if (!row) throw new Error(NO_SUCH_REQUEST)
    if (row.state !== 'open' || row.expires_at <= this.now()) return this.view(row.state === 'open' ? this.void(row, 'It ran out.') : row)
    const issued = json<Record<string, Receipt>>(row.receipts, {})
    const unique = [...new Set(receipts)]
    const chosen = unique.map((rid) => issued[rid])
    if (!unique.length || chosen.some((r) => !r || r.gen !== Number(row.generation))) throw new Error(BAD_RECEIPT)
    if (discard.some((rid) => !unique.includes(rid))) throw new Error(BAD_RECEIPT)
    // Send now takes only a row the thread asked to send later: it never turns a discard into a send.
    if (now.some((rid) => !unique.includes(rid) || discard.includes(rid) || issued[rid]?.do !== 'later')) throw new Error(BAD_RECEIPT)
    const refs = new Set(chosen.map((r) => refKey(r!.ref)))
    if (refs.size !== chosen.length) throw new Error(BAD_RECEIPT)
    const asked = json<Asked[]>(row.items, [])
    if (chosen.some((r) => !asked.some((a) => refKey(a.ref) === refKey(r!.ref) && a.do === r!.do && a.at === r!.at))) throw new Error(BAD_RECEIPT)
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
    const run = unique
      .map((rid) => {
        const r = issued[rid]!
        if (discard.includes(rid)) return { ...r, do: 'discard' as const }
        if (now.includes(rid)) return { ref: r.ref, rev: r.rev, gen: r.gen, do: 'send' as const }
        return r
      })
      .sort((a, b) => order(a) - order(b))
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
        // One row pressed alone is his press on that act, and may earn a grant (earned.ts); rows pressed together are one gesture.
        many: chosen.length > 1,
        // On the card every kind goes, a live screen's act and a computer act too, one row at a time in the thread's order.
        card: true,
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
      this.tellThread(row, `The owner chose Not now on request ${row.n}. The items still wait in his Outbox. Ask again once he writes in this thread, or in two minutes.`)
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
    // A press at work on it ends it itself: its thread, archived meanwhile, hears how the items ended, never that they wait.
    if (this.isRunning(row.id)) return this.view(row)
    if (row.expires_at <= this.now()) return this.view(this.void(row, 'It ran out.'))
    if (!this.placed(row, [])) return this.view(this.void(row, 'Its thread moved to another job, or was archived.'))
    const asked = json<Asked[]>(row.items, [])
    // An item LifeOS holds is unknown here until its list has arrived: absent then is not decided.
    const loaded = this.deps.outbox.lifeos?.loadedTables?.() ?? null
    const unknown = asked.some((a) => a.ref.at === 'lifeos' && !this.itemOf(a.ref) && !(a.ref.table === 'outbox' ? loaded?.outbox : loaded?.calendarOps))
    const items = asked.map((a) => this.itemOf(a.ref))
    // A request he pressed rows of ends answered once the rest were decided elsewhere; one he never pressed is void.
    if (!unknown && json<string[]>(row.answer, []).length && this.finishIfSettled(row.id)) return this.view(this.row(row.id)!)
    if (!unknown && !json<string[]>(row.answer, []).length && items.every((i) => !i || !needsHim(i))) return this.view(this.void(row, 'Every item was decided elsewhere.', false))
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
    const job = this.deps.ctx.scopeOf(row.session_id, { workspaceId: row.workspace_id })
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
    const now = this.deps.ctx.scopeOf(item.sessionId, { workspaceId: row.workspace_id })
    return !!now && (now.workspaceId ?? null) === row.workspace_id && (now.sector ?? null) === row.sector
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
      return { ref: a.ref, do: a.do, ...(a.at !== undefined ? { at: a.at } : {}), ...(item ? { item } : {}), changed: !!item && item.updatedAt !== a.rev && item.state !== 'stale', open: !!item && needsHim(item) && !chosenHere, ...(result ? { result } : {}) }
    })
    // A grant he has earned meets him on the card he pressed (earned.ts), and on the next one that asks the same.
    const offer = this.deps.outbox.offerOn(row.workspace_id, rows)
    return {
      ...(offer ? { offer } : {}),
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
        if (!r.item || !r.open || r.changed) return shown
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
      this.deps.ctx.tell({ kind: 'outbox.request', workspaceId: r.workspaceId, title: `Asked: ${genericHead(r)}`, key: requestKey(r.id), open: { thread: r.sessionId }, by: r.createdAt + 60_000 })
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
 * A request's name in counts and kinds alone ("Post 3 messages"), never an item's own words: what a thread's tool result
 * and the notice carry, since another thread's private change reads only as one to them (`seenBy`'s rule).
 */
function genericHead(r: OutboxRequest): string {
  if (!r.rows.length || !r.rows.every((row) => row.item)) return headOf(r.rows.map((row) => ({ do: row.do, kind: row.item?.kind ?? 'mail.send' })))
  const of = (action: AskAction) => r.rows.filter((row) => row.do === action).map((row) => row.item!)
  return summaryHead(of('send'), of('discard'), { later: of('later'), generic: true })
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
          at: z.number().int().optional().describe('for later: when it should go, ms since the epoch; the card shows it to him and he can send it now instead')
        }).strict()
      )
      .min(1)
      .max(50)
  })
  // Not strict: an older thread's `quote` is dropped here, never judged. The card is the check.
  .strip()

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
        "Bring up a card in this thread where the owner approves held items: all, some or one, or discards them. Whenever something waits on him and he is in the conversation, call this with every item that waits (this thread's, its subagents', and with outbox_list's workspace scope the job's other threads'), in the order they must run. It needs no words of his: never ask him to phrase a command, list numbers or go to the Outbox. A thread has one open card, and a new ask joins it. It only asks: nothing goes until his press on the card, and you hear how each item ended.",
      input: AskInputSchema,
      readOnly: true,
      run: (args, ctx) => need(ctx).ask(ctx.sessionId, AskInputSchema.parse(args))
    }
  ]
}
