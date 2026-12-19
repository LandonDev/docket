import type { BackgroundTask, BackgroundTaskKind, BackgroundWork, Busy, RunLife, SessionMeta } from './events'
import { headItem, runPhrase } from './runWords'

/** An older host's rule (it sends no `busyWith`): a thread watching this long without waking is stale. */
export const STALE_WATCH_MS = 30 * 60_000

const TASK_WORDS: [BackgroundTaskKind, string, string][] = [
  ['shell', 'a command', 'commands'],
  ['monitor', 'a monitor', 'monitors'],
  ['agent', 'a background agent', 'background agents'],
  ['workflow', 'a workflow', 'workflows'],
  ['cron', 'a wake-up', 'wake-ups'],
  ['other', 'a background task', 'background tasks']
]

function counted(n: number, one: string, many: string): string {
  return n === 1 ? one : `${n} ${many}`
}

/** A subagent's title by its id, when one is known. */
export type AgentTitleOf = (id: string) => string | undefined

/** The session id inside an agent id: a cross-host child's `env_…:<sid>`
 *  names `<sid>` on its own host; any other id is itself. */
export function bareAgentId(id: string): string {
  return /^env_[A-Za-z0-9_-]+:(.+)$/.exec(id)?.[1] ?? id
}

/** The longest title a wait names in full; past it, cut at a word with "…". */
const WAIT_TITLE_MAX = 48

/** `text` cut to `max` at the last word boundary, "…" after; unchanged when it fits. */
export function cutAtWord(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  const head = t.slice(0, max)
  const space = head.lastIndexOf(' ')
  return `${(space > max / 2 ? head.slice(0, space) : head.slice(0, max - 1)).trimEnd()}…`
}

/** One agent's title as the wait words name it, or undefined when none is known. */
function titleIn(id: string, titleOf: AgentTitleOf | undefined): string | undefined {
  const title = titleOf?.(bareAgentId(id))?.trim()
  return title ? cutAtWord(title, WAIT_TITLE_MAX) : undefined
}

/** What a wait on these agents names: the first with a known title, and the
 *  rest counted ("Review the payment flow and 1 more"); "a subagent" or "3
 *  subagents" while no title is known. */
export function waitSubject(ids: readonly string[], titleOf?: AgentTitleOf): string {
  if (ids.length === 0) return 'a subagent'
  const first = ids.map((id) => titleIn(id, titleOf)).find((t) => !!t)
  if (!first) return counted(ids.length, 'a subagent', 'subagents')
  return ids.length === 1 ? first : `${first} and ${ids.length - 1} more`
}

/** The working line while a turn waits on its agents: "Waiting on Review the payment flow". */
export function waitLine(ids: readonly string[], titleOf?: AgentTitleOf): string {
  return `Waiting on ${waitSubject(ids, titleOf)}`
}

/** The longest line a thread's status may be (the board's cap for every thread). */
export const BUSY_LINE_MAX = 100

/** `lead` then `about` then " and N more" and `after`, the about cut at a word so the whole fits `BUSY_LINE_MAX`. */
function fitLine(lead: string, about: string, more: number, after = ''): string {
  const tail = `${more > 0 ? ` and ${more} more` : ''}${after}`
  const room = Math.max(8, BUSY_LINE_MAX - lead.length - 1 - tail.length)
  return `${lead} ${cutAtWord(about, room)}${tail}`.trim()
}

/** The line of an item that never started: the fact, then what it would have run, as one phrase ("Not started: read
 *  the run's final reply"). The colon stays with the lead, which every client draws in amber. */
export function notStartedLine(label: string, more = 0): string {
  const text = label.trim()
  return fitLine('Not started:', /^[A-Z][a-z]+\b/.test(text) ? text[0].toLowerCase() + text.slice(1) : text, more)
}

/** What a wait on these agents says: the first named by its title and the rest counted ("Waiting on Council Opus on the
 *  frame r1 and 1 more"), "Waiting on 3 subagents" while no title is known. `more` counts whatever else the thread waits
 *  on; `queued` how many of the agents have not started (", 2 queued"; a lone one ", queued"). */
function agentsLine(ids: readonly string[], titleOf: AgentTitleOf | undefined, more = 0, queued = 0): string {
  const first = ids.map((id) => titleIn(id, titleOf)).find((t) => !!t)
  const total = ids.length || 1
  const after = queued <= 0 ? '' : total + more === 1 ? ', queued' : `, ${Math.min(queued, total)} queued`
  if (!first) return fitLine('Waiting on', counted(total, 'a subagent', 'subagents'), more, after)
  return fitLine('Waiting on', first, ids.length - 1 + more, after)
}

/** The line of a turn held by a wait on its agents, as `busyLine` says agents; `queued` of them wait for a slot
 *  ("Waiting on Review the payment flow and 5 more, 2 queued"). */
export function waitingOnLine(ids: readonly string[], titleOf?: AgentTitleOf, queued = 0): string {
  return agentsLine(ids, titleOf, 0, queued)
}

/**
 * What a thread waits on, as its one line (docs/agents/background-work-and-watching.md
 * "The words"): never "Watching". Its own commands by name, the first verb of
 * the model's label turned ("Running the commit-tier gate and 2 more"), the
 * item named being the one that went quiet or never started, else the oldest
 * doing work; its subagents by the first one's title ("Waiting on Review the
 * payment flow and 1 more"); a master's batch counted ("Waiting on 3 of 7
 * threads"), its steps when every thread is done. One party is named and the
 * rest counted. `since` is when a wait with no item of its own began.
 */
export function busyLine(bg: BackgroundWork | null | undefined, titleOf?: AgentTitleOf, since?: number | null): Busy {
  const tasks: readonly BackgroundTask[] = bg?.tasks ?? []
  const agents = bg?.agents ?? []
  const out = bg?.batch && bg.batch.out > 0 ? bg.batch : null
  const waitSince = since ?? bg?.watchingSince ?? null
  const plain = (line: string): Busy => ({ line, ...(waitSince != null ? { since: waitSince } : {}) })
  const head = headItem(tasks.map((t) => ({ ...t, quietSince: t.life?.quietSince, notStarted: t.life?.notStarted })))
  const alarmed = !!head && (head.notStarted || head.quietSince !== undefined)
  // The news first: an item that never started or went quiet, whatever else is out.
  if (head && (alarmed || (!out && !agents.length))) {
    const more = tasks.length - 1 + agents.length + (out ? out.out : 0)
    const { lead, about } = runPhrase(head.label)
    const line = head.notStarted ? notStartedLine(head.label, more) : fitLine(lead, about, more)
    return { line, ...itemTimes(head, tasks.find((t) => t.id === head.id)?.life) }
  }
  if (out) return plain(fitLine('Waiting on', `${out.out} of ${out.total} threads`, tasks.length + agents.length))
  if (agents.length) return plain(agentsLine(agents, titleOf, tasks.length))
  return plain(bg?.batch ? "Waiting on the batch's steps" : 'Waiting on background work')
}

/** The times a line about one item carries: its start, and its quiet or never-started fact. */
export function itemTimes(item: { id: string; startedAt: number }, life: RunLife | undefined): Omit<Busy, 'line'> {
  return {
    since: item.startedAt,
    item: item.id,
    ...(life?.quietSince !== undefined ? { quietSince: life.quietSince } : {}),
    ...(life?.quietSince !== undefined && life.lastOutputAt === undefined ? { neverPrinted: true } : {}),
    ...(life?.notStarted ? { notStarted: true } : {}),
    ...(life?.lastOutputAt !== undefined ? { lastOutputAt: life.lastOutputAt } : {}),
    ...(life?.lastOutputAt !== undefined && life.lastFrom !== undefined ? { lastFrom: life.lastFrom } : {}),
    ...(life?.count ? { count: life.count } : {}),
    ...(life?.watches ? { watches: life.watches } : {})
  }
}

/** What a wait is made of: one task alone (no subagents, no batch thread
 *  out) by its label, in the model's words, and one subagent alone by its
 *  title when `titleOf` knows it; else counted, "3 subagents, a monitor",
 *  batch first, then subagents, then each task kind; "" when there is
 *  nothing. */
export function watchPhrase(bg: BackgroundWork | null | undefined, titleOf?: AgentTitleOf): string {
  if (!bg) return ''
  const batchOut = !!(bg.batch && bg.batch.out > 0)
  const lone = bg.tasks.length === 1 && !bg.agents.length && !batchOut
  const label = lone ? bg.tasks[0].label.trim() : ''
  if (label) return label
  const loneAgent = bg.agents.length === 1 && !bg.tasks.length && !batchOut
  const agentTitle = loneAgent ? titleIn(bg.agents[0], titleOf) : undefined
  if (agentTitle) return agentTitle
  const parts: string[] = []
  if (bg.batch && bg.batch.out > 0) parts.push(counted(bg.batch.out, 'a batch thread', 'batch threads'))
  if (bg.agents.length) parts.push(counted(bg.agents.length, 'a subagent', 'subagents'))
  for (const [kind, one, many] of TASK_WORDS) {
    const n = bg.tasks.filter((t) => t.kind === kind).length
    if (n) parts.push(counted(n, one, many))
  }
  return parts.join(', ')
}


/** What a watching thread waits on, never empty: the counted phrase, else
 *  a master's batch steps (every batch thread is done), else background work. */
export function watchSubject(bg: BackgroundWork | null | undefined, titleOf?: AgentTitleOf): string {
  return watchPhrase(bg, titleOf) || (bg?.batch ? "the batch's steps" : 'background work')
}

/** A watching thread whose wait may be stuck: the item its line names has gone quiet past what is normal for it, or
 *  never started (the host's `busyWith`, runWatch.ts). How long it has watched is no sign: a test run of an hour that
 *  still prints is working. A host that sends no `busyWith` keeps the older rule: watching longer than STALE_WATCH_MS
 *  on nothing but its own tasks (live subagents and a master's batch have liveness of their own, and Stop all,
 *  which ends the thread's own background work, could not stop them). */
export function isStaleWatch(meta: Pick<SessionMeta, 'status' | 'background' | 'busyWith'>, now: number): boolean {
  if (meta.status === 'watching' && meta.busyWith) return meta.busyWith.quietSince !== undefined || !!meta.busyWith.notStarted
  const bg = meta.background
  const since = bg?.watchingSince
  if (meta.status !== 'watching' || since == null || now - since <= STALE_WATCH_MS) return false
  return !bg?.agents.length && !bg?.batch
}
