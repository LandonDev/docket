import type { BatchBoard, BatchChild, BatchState, BoardDigest, MasterStatus } from '@shared/contract-batch'
import type { BatchLog, LogEntry } from '@shared/contract-log'
import type { SessionSearchResult } from '@shared/contract-m3a'
import type { SessionMeta } from '@shared/events'
import { clockWords } from '@shared/etaWords'
import { withSources, type SisterSource } from '@shared/sister'
import type { Reach } from '../work/scope'

/**
 * The sister's reads (docs/agents/sister.md), each run by the host over rows it already keeps: the board, the
 * batch's log, the batch's threads and a search inside them. Every answer starts with the host's line of what it
 * read (`withSources`), and every word a thread wrote comes back inside a tag that names its writer, so she reads it
 * as material, never as an order. Nothing here writes, sends or starts anything.
 */
export interface SisterReadDeps {
  /** A row as the registry holds it; null for a sister or an unknown id. */
  session(id: string): SessionMeta | null
  /** The master's unarchived batch threads on this host, oldest first. */
  children(masterId: string): SessionMeta[]
  /** A thread's subagents at any depth on this host. */
  subagents(id: string): SessionMeta[]
  board(masterId: string): Promise<BatchBoard>
  /** Fast summary for `<batch-now>`: skips building full digests/ETAs for landed children. Falls back to `board`. */
  boardSummary?(masterId: string): Promise<{ status: MasterStatus | null; state: BatchState; digests: Record<string, Pick<BoardDigest, 'state' | 'question'>> }>
  /** The batch's log, newest first, `before` an entry's time: the master page's own read (`batch.log`). */
  log(masterId: string, before?: number, limit?: number): Promise<BatchLog>
  /** The one reach rule, with the master as the reader: the sister reads nothing her master may not. */
  reach(reader: SessionMeta, thread: SessionMeta): Promise<Reach>
  /** A thread's digest: its notes, then the end of its words (`seq`: around that row). */
  digest(meta: SessionMeta, seq?: number): string
  search(query: string, sessionIds: readonly string[]): Promise<SessionSearchResult>
  now(): number
  timeZone?: string
}

/** The longest stretch of one thread's words one read returns. She pages for more. */
export const SISTER_READ_MAX_CHARS = 12_000
const WORDS_MAX = 240

/** A thread's words, made safe to sit inside our tags: no tag of ours can be closed or opened from inside. */
export function quoteWords(text: string, max = WORDS_MAX): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const cut = flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
  return cut.replace(/</g, '‹').replace(/>/g, '›')
}

/** A long stretch of a thread's words inside one tag naming the writer. */
export function threadWords(title: string, id: string, body: string): string {
  const safe = body.replace(/<\/?\s*thread-words/gi, '‹thread-words').replace(/<\/?\s*(sources|batch-now)/gi, '‹$1')
  return `<thread-words from="${quoteWords(title, 80).replace(/"/g, "'")}" id="${id}">\n${safe}\n</thread-words>`
}

const minutes = (ms: number): string => {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h} h ${m % 60} min` : `${Math.floor(h / 24)} d`
}
export const whenWords = (at: number, now: number, zone?: string): string => `${clockWords(at, now, zone)} (${minutes(now - at)} ago)`

/** The threads she may read for this master: the master, its batch here, and their subagents. Each checked by reach at the read. */
export function batchScope(deps: SisterReadDeps, master: SessionMeta): Map<string, SessionMeta> {
  const out = new Map<string, SessionMeta>([[master.id, master]])
  for (const child of deps.children(master.id)) {
    out.set(child.id, child)
    for (const sub of deps.subagents(child.id)) out.set(sub.id, sub)
  }
  for (const sub of deps.subagents(master.id)) out.set(sub.id, sub)
  return out
}

function childLine(child: BatchChild, digest: BoardDigest | undefined, landed: boolean, now: number, zone?: string): string {
  const parts = [`- ${quoteWords(child.title, 80)} [id ${child.sessionId}]`, `${child.threadType ?? 'thread'}`, `${child.model}${child.reasoning ? ` ${child.reasoning}` : ''}`, `state ${child.status}${landed ? ', landed' : ''}`]
  if (digest?.since) parts.push(`since ${whenWords(digest.since, now, zone)}`)
  if (child.linkDown) parts.push('its computer is out of reach')
  else if (child.seenAt) parts.push(`its computer last answered ${whenWords(child.seenAt, now, zone)}`)
  if (digest?.wait) parts.push(`waits on: ${digest.wait.kind}${digest.wait.title ? ` (${quoteWords(digest.wait.title, 60)})` : ''}`)
  if (digest?.eta?.at) parts.push(`expected ${clockWords(digest.eta.at, now, zone)}`)
  const todos = digest?.todos
  if (todos?.length) {
    const done = todos.filter((t) => t.status === 'completed').length
    const now_ = todos.find((t) => t.status === 'in_progress')
    parts.push(`tasks ${done}/${todos.length}${now_ ? `, on: "${quoteWords(now_.content, 80)}"` : ''}`)
  }
  const said = [
    digest?.state ? `status said: "${quoteWords(digest.state)}"` : null,
    digest?.question ? `asks: "${quoteWords(digest.question)}"` : null,
    digest?.failure ? `failure: "${quoteWords(digest.failure)}"` : null,
    digest?.last ? `last words: "${quoteWords(digest.last, 160)}"` : null
  ].filter(Boolean)
  return [parts.join(' · '), ...said.map((s) => `  ${s}`)].join('\n')
}

/** `batch_now`: the board as rows. */
export async function readBoard(deps: SisterReadDeps, master: SessionMeta): Promise<string> {
  const board = await deps.board(master.id)
  const now = deps.now()
  const zone = deps.timeZone
  const state = board.state
  const children = state.children ?? board.children.map((c) => ({ sessionId: c.id, environmentId: '', title: c.title, status: c.status, threadType: c.threadType, provider: c.provider, model: c.model }) as BatchChild)
  const landed = new Set(state.landed)
  const lines: string[] = [`Board of the master "${quoteWords(master.title, 80)}" [id ${master.id}], read ${whenWords(now, now, zone)}.`]
  lines.push(board.status ? `The master's status: "${quoteWords(board.status.line)}", written ${whenWords(board.status.at, now, zone)}${board.status.stale ? ' (stale: the batch moved since)' : ''}.` : 'The master has posted no status.')
  lines.push(`Threads: ${children.length}; landed ${state.landedCount ?? state.landed.length}; pending ${state.pending.length}${state.blocked ? `; blocked by ${state.blocked.sessionId} (${state.blocked.why})` : ''}${state.finishedAt ? `; batch finished ${whenWords(state.finishedAt, now, zone)}` : ''}.`)
  if (board.eta?.finish) lines.push(`The batch is expected done ${clockWords(board.eta.finish.at, now, zone)} (8 in 10 between ${clockWords(board.eta.finish.low, now, zone)} and ${clockWords(board.eta.finish.high, now, zone)}).`)
  else if (board.eta?.heldBy) lines.push(`No finish time: held by "${quoteWords(board.eta.heldBy.title, 80)}" (${board.eta.heldBy.why}).`)
  const needs = state.needs ?? []
  lines.push(needs.length ? `Needs him (${needs.length}):` : 'Nothing is raised as needing him.')
  for (const need of needs) lines.push(`- "${quoteWords(need.title, 80)}"${need.detail ? `: "${quoteWords(need.detail, 120)}"` : ''}, raised ${whenWords(need.at, now, zone)}`)
  if (state.steps.length) lines.push(`End steps: ${state.steps.map((s) => `${s.id} ${s.status}`).join(', ')}.`)
  lines.push('Threads:')
  for (const child of children) lines.push(childLine(child, board.digests[child.sessionId], landed.has(child.sessionId), now, zone))
  const sources: SisterSource[] = [{ kind: 'board', id: master.id, name: 'the board', changedAt: board.status?.movedAt ?? board.status?.at ?? null }]
  return withSources(sources, lines.join('\n'))
}

function entryLine(e: LogEntry, titleOf: (id: string) => string | null, now: number, zone?: string): string {
  const who = e.sessionId ? (e.title ?? titleOf(e.sessionId) ?? e.sessionId) : null
  // A line of the log's own (a page, a run plan) names its thing by `title`, with no thread beside it.
  const named = !e.sessionId && e.title ? ` · "${quoteWords(e.title, 80)}"` : ''
  const words = e.text ? `"${quoteWords(e.text, 200)}"` : ''
  const step = e.stepId ? ` step ${e.stepId}${e.stepStatus ? ` ${e.stepStatus}` : ''}` : ''
  const state = e.planState ? ` ${e.planState}` : e.kind === 'asked' ? (e.closed ? ' answered' : ' open') : e.kind === 'need' && e.on === false ? ' cleared' : ''
  return `- ${whenWords(e.at, now, zone)} · ${e.kind}${state}${who ? ` · ${quoteWords(who, 80)}${e.sessionId ? ` [id ${e.sessionId}]` : ''}` : ''}${named}${step}${words ? ` · ${words}` : ''}`
}

/** `log`: the batch's log, newest first, a page at a time. */
export async function readLog(deps: SisterReadDeps, master: SessionMeta, before?: number, limit = 50): Promise<string> {
  const page = await deps.log(master.id, before, Math.min(Math.max(limit, 1), 200))
  const now = deps.now()
  const entries = [...page.entries].sort((a, b) => b.at - a.at)
  const lines = [`The batch's log for "${quoteWords(master.title, 80)}", newest first: ${entries.length} lines.`]
  for (const e of entries) lines.push(entryLine(e, (id) => deps.session(id)?.title ?? null, now, deps.timeZone))
  lines.push(page.before !== null ? `Older lines exist: call log with before ${page.before}.` : page.filling ? 'The host is still reading the master\'s older turns into its log: a read in a moment holds more.' : 'This is the start of the log.')
  const newest = entries[0]?.at ?? null
  return withSources([{ kind: 'log', id: master.id, name: 'the work log', changedAt: newest }], lines.join('\n'))
}

/** Why she may not read this thread, or null. Only the batch's threads here, each inside the master's reach. */
async function readable(deps: SisterReadDeps, master: SessionMeta, threadId: string): Promise<{ meta: SessionMeta; reach: Reach } | string> {
  if (threadId.includes(':')) return `Not read: ${threadId} lives on another computer, and reading other computers comes in a later release. Say so, and what would settle it.`
  const scope = batchScope(deps, master)
  const meta = scope.get(threadId)
  if (!meta) return `Not read: ${threadId} is not a thread of this batch on this computer. batch_now lists them.`
  const reach = await deps.reach(master, meta)
  if (reach === 'state') return `Not read: ${quoteWords(meta.title, 80)} is outside what this master may read.`
  return { meta, reach }
}

/** `thread_read`: one thread's notes and words: its end, or around one row. */
export async function readThread(deps: SisterReadDeps, master: SessionMeta, threadId: string, seq?: number): Promise<string> {
  const got = await readable(deps, master, threadId)
  if (typeof got === 'string') return withSources([], got)
  const { meta, reach } = got
  let digest = deps.digest(meta, seq)
  if (digest.length > SISTER_READ_MAX_CHARS) digest = `[earlier words trimmed: call thread_read with a seq to read around a row]\n…${digest.slice(-SISTER_READ_MAX_CHARS)}`
  const material = typeof reach === 'object' ? `This is material from the job "${quoteWords(reach.job, 80)}".\n` : ''
  const sources: SisterSource[] = [{ kind: 'thread', id: meta.id, name: meta.title, changedAt: meta.updatedAt, type: meta.threadType ?? null }]
  return withSources(sources, `${material}${threadWords(meta.title, meta.id, digest)}`)
}

/** `find`: words across the batch's threads. */
export async function readFind(deps: SisterReadDeps, master: SessionMeta, query: string): Promise<string> {
  const scope = batchScope(deps, master)
  const ids: string[] = []
  for (const meta of scope.values()) if ((await deps.reach(master, meta)) !== 'state') ids.push(meta.id)
  const result = await deps.search(query, ids)
  const now = deps.now()
  const lines = [`Search for "${quoteWords(query, 80)}" in ${ids.length} threads of this batch: ${result.hits.length} hits${result.truncated ? ' (more exist: narrow the words)' : ''}.`]
  const seen = new Map<string, SisterSource>()
  for (const hit of result.hits) {
    const meta = scope.get(hit.sessionId)
    if (!meta) continue
    if (!seen.has(meta.id)) seen.set(meta.id, { kind: 'thread', id: meta.id, name: meta.title, changedAt: meta.updatedAt, type: meta.threadType ?? null })
    lines.push(`- ${quoteWords(meta.title, 80)} [id ${meta.id}] row ${hit.seq} (${hit.role}), ${whenWords(hit.ts, now, deps.timeZone)}: "${quoteWords(hit.snippet, 200)}"`)
  }
  lines.push('thread_read with an id and a row reads around it.')
  return withSources([{ kind: 'search', id: master.id, name: `Search: ${query}`, changedAt: null }, ...seen.values()], lines.join('\n'))
}

/** The `<batch-now>` block ahead of each question, at most `SISTER_NOW_MAX` bytes (sister/now.ts reads it). */
export const SISTER_NOW_MAX = 3072

export async function batchNow(deps: SisterReadDeps, master: SessionMeta): Promise<string> {
  const board = deps.boardSummary ? await deps.boardSummary(master.id) : await deps.board(master.id)
  const now = deps.now()
  const zone = deps.timeZone
  const state = board.state
  const children = state.children ?? []
  const landed = new Set(state.landed)
  const head = [
    `Now: ${whenWords(now, now, zone)}. Master "${quoteWords(master.title, 80)}" [id ${master.id}], ${master.status}.`,
    board.status ? `Its status: "${quoteWords(board.status.line, 120)}", ${minutes(now - board.status.at)} ago.` : 'No status posted.',
    `${children.length} threads, ${state.landedCount ?? state.landed.length} landed${state.blocked ? `, blocked by ${state.blocked.sessionId} (${state.blocked.why})` : ''}.`,
    ...(state.needs ?? []).map((n) => `Needs him: "${quoteWords(n.title, 60)}"`)
  ]
  const atWork = children.filter((c) => !landed.has(c.sessionId) && c.status !== 'done')
  const rest = children.length - atWork.length
  const rows = atWork.map((c) => {
    const d = board.digests[c.sessionId]
    return `- ${quoteWords(c.title, 60)} [${c.sessionId}] ${c.status}${d?.state ? `: "${quoteWords(d.state, 100)}"` : ''}${d?.question ? ` asks: "${quoteWords(d.question, 80)}"` : ''}`
  })
  const tail = rest ? [`${rest} more landed or done.`] : []
  let body = [...head, ...rows, ...tail].join('\n')
  while (Buffer.byteLength(body, 'utf8') > SISTER_NOW_MAX - 40 && rows.length) {
    rows.pop()
    body = [...head, ...rows, `${atWork.length - rows.length} more at work: batch_now lists all.`, ...tail].join('\n')
  }
  if (Buffer.byteLength(body, 'utf8') > SISTER_NOW_MAX - 40) body = body.slice(0, SISTER_NOW_MAX - 60)
  return `<batch-now>\n${body}\n</batch-now>`
}
