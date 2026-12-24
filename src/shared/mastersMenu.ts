import { runningStep } from './batchStatus'
import { needEnds } from './needEnds'
import { watchedLine } from './video/watchWords'
import { MASTER_LANDED_TITLES, fitLine, type BatchState, type MasterBrief, type MasterBriefs } from './contract-batch'
import type { SessionMeta } from './events'
import { stateLine } from './notes'
import { durationOf } from './work/duration'
import type { Eta } from './contract-eta'
import { etaLive, etaWords, laterWords } from './etaWords'
import { batchThreadStatus, finishOf, masterLive, needWords, needsOf, openNeeds, restWords, stepToken, subsOf, threadOut, turnToken, unread, type HeldMaster, type HeldThread, type MastersByHost } from './mastersRules'

export { finishOf, masterLive, needWords, needsOf, nextExpiry, stateWords, threadOut, unread, type HeldMaster, type HeldThread, type MasterNeed, type MastersByHost } from './mastersRules'

/**
 * The Mac's menu bar item (docs/agents/menu-bar-masters.md): his live masters
 * on every host this Mac is linked to, with Docket's window closed. This file
 * is its rules, apart from Electron: what a host says of a master
 * (`MasterBrief`, contract-batch.ts), how the pushes a link already carries
 * keep that current (`foldMasterPush`), which masters are listed and in what
 * order (`masterRows`), what each row says (`masterSays`), and the menu as
 * data (`trayMenu`). src/main/tray.ts draws it; server/mastersWatch.ts feeds it.
 * The Masters page (src/shared/mastersPage.ts) lists the same masters by the
 * same rules, with every thing a master needs (`needsOf`) under its row: the
 * rules both read are src/shared/mastersRules.ts.
 */

/** A row's lines in the menu, cut at a word: a native menu never wraps, it only grows wider. */
export const MENU_TITLE_MAX = 60
/** macOS wraps the line under a title at about 50 characters (measured on macOS 27, a 294 pt menu): two lines at most. */
export const MENU_LINE_MAX = 96

/**
 * The master's failed turn while it shows. A usage cap is told apart, since it clears on its own. A stop with no
 * verdict is no failure: Stopped is a muted state (docs/DESIGN.md "Status vocabulary") and most often his own press.
 */
export function masterFailure(meta: Pick<SessionMeta, 'status' | 'failure'>): MasterBrief['failure'] {
  const f = meta.failure
  // A watching master's limit is a status summary, never a failed-turn need.
  const cap = f?.kind === 'rate_limited' || f?.kind === 'quota'
  if (needEnds.turn(meta.status, f) && !(cap && meta.status === 'watching')) return null
  if (f) return { summary: f.summary, ...(f.at !== undefined ? { at: f.at } : {}), cap }
  return meta.status === 'error' ? { summary: 'Failed', cap: false } : null
}

/** What he has seen of a master's failures: `all`, both as they stand now; else what he had seen, less a failure that has cleared. */
function seenOf(brief: Pick<MasterBrief, 'failedStep' | 'failure'>, had: HeldMaster['seen'], all: boolean): HeldMaster['seen'] {
  const step = stepToken(brief)
  const turn = turnToken(brief)
  return all ? { step, turn } : { step: step ? had?.step : undefined, turn: turn ? had?.turn : undefined }
}

/**
 * The part of a brief a master's own meta holds; the rest (`line`, `needs`, `failedStep`, `threads`) is kept from
 * `prev`. A read mark that moved forward and leaves nothing unread is him reading the master as it stands: the
 * failures it holds now are seen (a late mark for an older look leaves it unread, and sees nothing). A master first
 * met already read is taken as seen.
 */
export function briefOfMeta(meta: SessionMeta, prev?: HeldMaster): HeldMaster {
  const next: HeldMaster = {
    line: null,
    lineAt: null,
    needs: [],
    failedStep: null,
    threads: [],
    ...prev,
    id: meta.id,
    title: meta.title,
    status: meta.status,
    asks: meta.agentAsks,
    failure: masterFailure(meta),
    updatedAt: meta.updatedAt,
    ...(meta.readAt !== undefined ? { readAt: meta.readAt } : {}),
    // a master taken out of a batch is no sub-master any more: never kept from `prev`
    parent: meta.masterId ?? undefined
  }
  return { ...next, seen: seenOf(next, prev?.seen, readNow(next, prev)) }
}

/** A host's brief taken into the held rows: what each thread's own host said, and what he has seen, are kept from `prev`. */
export function adoptBrief(brief: MasterBrief, prev?: HeldMaster): HeldMaster {
  // A read mark that moved forward while this side was not listening (a link down) is him reading the master too.
  return { ...brief, threads: mergeThreads(brief.threads, prev?.threads ?? []), seen: seenOf(brief, prev?.seen, readNow(brief, prev)) }
}

/** Did he just read the master as it stands: nothing unread, and the mark moved (or the master is first met). */
const readNow = (next: Pick<MasterBrief, 'updatedAt' | 'readAt'>, prev?: Pick<MasterBrief, 'readAt'>): boolean =>
  !unread(next) && (!prev || (next.readAt ?? 0) > (prev.readAt ?? 0))

/**
 * He pressed the master's row: the failures it holds now are seen. `only: 'step'` is his Run again on a failed
 * step (the Masters page): that step's failure alone is seen, and a failed turn he has not looked at still calls him.
 */
export function ackMaster(hosts: MastersByHost, hostId: string, id: string, only?: 'step'): boolean {
  const held = hosts.get(hostId)?.get(id)
  if (!held) return false
  hosts.get(hostId)!.set(id, { ...held, seen: only === 'step' ? { ...held.seen, step: stepToken(held) } : seenOf(held, held.seen, true) })
  return true
}

/**
 * The batch's threads as its master's host says them (`record`: the ones out), under what each thread's own host
 * said since. A thread's own word stands while it says the thread is out, or while the record says so against it.
 */
export function mergeThreads(record: readonly HeldThread[], prior: readonly HeldThread[]): HeldThread[] {
  const out = new Set(record.map((t) => t.id))
  const direct = prior.filter((t) => t.direct && (t.asks || threadOut(t.status) || out.has(t.id)))
  const said = new Set(direct.map((t) => t.id))
  return [...record.filter((t) => !said.has(t.id)), ...direct]
}

type BatchPart = Pick<BatchState, 'steps' | 'needs' | 'children'> & Partial<Pick<BatchState, 'landed' | 'landedCount' | 'finishedAt' | 'blocked'>>

/** A batch thread by the id a batch's own lists name it with: bare on the master's host, `<host>:<id>` on another. */
type Named = { sessionId: string; environmentId: string; title: string }
const namedBy = (id: string, children: readonly Named[] | undefined): Named | undefined => children?.find((c) => id === c.sessionId || id === `${c.environmentId}:${c.sessionId}`)

/**
 * The thread that blocks a batch's end, for a brief: the engine's own word (`BatchState.blocked`) with the thread's
 * title, where the host can still name it. Undefined while nothing blocks.
 */
export function blockedOf(blocked: BatchState['blocked'] | undefined, children: readonly Named[] | undefined): MasterBrief['blocked'] {
  if (!blocked) return undefined
  const child = namedBy(blocked.sessionId, children)
  const host = blocked.environmentId ?? child?.environmentId
  return { id: child?.sessionId ?? blocked.sessionId, title: child?.title ?? '', why: blocked.why, ...(host ? { host } : {}) }
}

/** The part of a brief the batch's state holds, as the master's host says it. */
export function briefOfBatch(state: BatchPart, now: number): Pick<MasterBrief, 'needs' | 'failedStep' | 'runningStep' | 'threads' | 'landed' | 'blocked'> {
  const failedAt = (s: BatchPart['steps'][number]): number => s.endedAt ?? s.at ?? 0
  const failed = state.steps.filter((s) => !needEnds.step(s, state.steps, state.finishedAt)).sort((a, b) => failedAt(b) - failedAt(a))[0]
  const running = runningStep(state.steps)
  return {
    needs: openNeeds(state.needs ?? [], now),
    failedStep: failed ? { name: failed.name, at: failedAt(failed) } : null,
    ...(running ? { runningStep: { name: running.name, at: running.startedAt ?? running.at ?? 0 } } : {}),
    threads: (state.children ?? []).flatMap((c) => {
      const status = batchThreadStatus(c.status, c.busy)
      return c.asks || threadOut(status) ? [{ id: c.sessionId, title: c.title, status, host: c.environmentId, ...(c.asks ? { asks: true } : {}) }] : []
    }),
    landed: landedOf(state.landed, state.children, state.finishedAt, state.landedCount),
    blocked: blockedOf(state.blocked, state.children)
  }
}

/**
 * What a batch has landed and when it finished, for a brief: `landed` is the batch's own list in landing order (a
 * thread on another host as `<host>:<id>`), `children` the threads it can still name. Every landing counts; a title
 * is given only for a thread still named (a batch that archives its threads at its end keeps its count and its
 * finish, and names none). `recorded` is the batch's own count of every landing (`BatchState.landedCount`): a state's
 * `landed` leaves out a thread the host no longer names, so the count is taken from there where the host sends it,
 * and a first answer and a later push then say the same number. Undefined while nothing has landed and the batch
 * has not finished.
 */
export function landedOf(
  landed: readonly string[] | undefined,
  children: readonly Named[] | undefined,
  finishedAt: number | null | undefined,
  recorded?: number
): MasterBrief['landed'] {
  const ids = landed ?? []
  const at = finishedAt ?? null
  const count = recorded ?? ids.length
  if (count === 0 && at === null) return undefined
  const titles = ids.flatMap((id) => {
    const child = namedBy(id, children)
    return child ? [child.title || 'Untitled'] : []
  })
  return { titles: titles.slice(-MASTER_LANDED_TITLES).reverse(), count, at }
}

/** The pushes that move a brief, as a link and this host's own listeners carry them. */
export type MasterPush =
  | { push: 'session'; session: SessionMeta }
  | { push: 'sessions'; sessions: SessionMeta[] }
  | { push: 'notes'; sessionId: string; doc: { text: string; updatedAt: number | null } }
  | { push: 'batch'; state: BatchPart & Pick<BatchState, 'masterId' | 'landedAt'> }
  | { push: 'session-removed'; sessionIds: string[] }
  /** the batch's finish as its host shows it moved, came or went */
  | { push: 'master-eta'; masterId: string; eta: Eta | null }
  /** the master's status line, read only once the host's reader came back: the brief's line and its time */
  | { push: 'master-line'; masterId: string; line: string | null; lineAt: number | null }

/** `unknown`: a master appeared that this side holds no brief of, so its host is asked for its briefs once. */
export type FoldResult = 'none' | 'changed' | 'unknown'

const worst = (a: FoldResult, b: FoldResult): FoldResult => (a === 'unknown' || b === 'unknown' ? 'unknown' : a === 'changed' || b === 'changed' ? 'changed' : 'none')

/** A root thread's status in its batch, from its pushed meta: at rest over a landing or live subagents, it is at work. */
const statusInBatch = (meta: SessionMeta): string => batchThreadStatus(meta.status, meta.landing || meta.treeHasLiveWork)

/**
 * A thread's own host says its state. Its master, on whichever host, takes it: out, it is listed; not out, it
 * leaves (on its master's host) or stays as that host's word against an older record (from another host). A master
 * it no longer belongs to lets go of it.
 */
function foldThread(hosts: MastersByHost, from: string, meta: SessionMeta): FoldResult {
  let result: FoldResult = 'none'
  for (const [masterHost, masters] of hosts) {
    for (const master of masters.values()) {
      const mine = master.id === meta.masterId
      const was = master.threads.find((t) => t.id === meta.id)
      if (!mine && !was) continue
      const direct = masterHost !== from
      const status = statusInBatch(meta)
      const out = mine && !meta.archived && (meta.agentAsks || threadOut(status))
      const next: HeldThread | null = mine && (out || direct) ? { id: meta.id, title: meta.title, status: out ? status : 'done', host: from, ...(out && meta.agentAsks ? { asks: true } : {}), ...(direct ? { direct } : {}) } : null
      if (was?.status === next?.status && was?.asks === next?.asks && was?.title === next?.title && !!was?.direct === !!next?.direct) continue
      const rest = master.threads.filter((t) => t.id !== meta.id)
      masters.set(master.id, { ...master, threads: next ? [...rest, next] : rest })
      result = 'changed'
    }
  }
  return result
}

/** A root thread's meta: its own row when it is a master, and its place in a batch. A sub-master is both. */
function foldMeta(hosts: MastersByHost, from: string, meta: SessionMeta): FoldResult {
  if (meta.parentId) return 'none'
  const own = hosts.get(from)
  const held = own?.get(meta.id)
  let result: FoldResult = 'none'
  if (own && meta.isMaster && !meta.archived) {
    own.set(meta.id, briefOfMeta(meta, held))
    result = held ? 'changed' : 'unknown'
  } else if (own && held) {
    own.delete(meta.id)
    result = 'changed'
  }
  return worst(result, foldThread(hosts, from, meta))
}

/**
 * A host's whole word of its threads in other hosts' batches (`MasterBriefs.out`), taken as what stands now: each
 * one named is out as it says; any other thread of that host a master here holds is not out, whatever was heard
 * before (a link down hides the push that said so).
 */
export function reconcileThreads(hosts: MastersByHost, from: string, out: MasterBriefs['out']): void {
  const named = new Set(out.map((t) => t.id))
  for (const [masterHost, masters] of hosts) {
    if (masterHost === from) continue
    for (const master of masters.values()) {
      const mine = out.filter((t) => t.masterId === master.id)
      if (!mine.length && !master.threads.some((t) => t.host === from)) continue
      // A move can leave the same root in the previous host's record until its next push.
      const arrived = new Set(mine.map(t => t.id))
      const threads: HeldThread[] = [
        ...master.threads.filter((t) => t.host !== from && !arrived.has(t.id)),
        ...master.threads.filter((t) => t.host === from && !named.has(t.id)).map((t) => ({ ...t, status: 'done', asks: undefined, direct: true })),
        ...mine.map((t) => ({ id: t.id, title: t.title, status: t.status, host: from, ...(t.asks ? { asks: true } : {}), direct: true }))
      ]
      masters.set(master.id, { ...master, threads })
    }
  }
}

/**
 * A host's word of its threads in other hosts' batches (`MasterBriefs.out`) kept current by its own pushes: a root
 * thread's meta replaces its entry, and one no longer out (settled, archived, out of every batch) leaves it. The
 * watch keeps one per host, so an answer that came before its masters' host answered is laid over that host's
 * briefs when they come (`reconcileThreads`).
 */
export function foldOut(out: MasterBriefs['out'], push: MasterPush): MasterBriefs['out'] {
  const metas = push.push === 'session' ? [push.session] : push.push === 'sessions' ? push.sessions : []
  let next = out
  for (const meta of metas) {
    if (meta.parentId) continue
    const rest = next.filter((t) => t.id !== meta.id)
    const status = statusInBatch(meta)
    next = meta.masterId && !meta.archived && (meta.agentAsks || threadOut(status)) ? [...rest, { id: meta.id, title: meta.title, status, masterId: meta.masterId, ...(meta.agentAsks ? { asks: true } : {}) }] : rest
  }
  return next
}

/** A host left the saved list: what it said of threads on other hosts' masters is let go (their records stand again). Answers the hosts whose masters held some. */
export function dropDirect(hosts: MastersByHost, from: string): string[] {
  const touched: string[] = []
  for (const [masterHost, masters] of hosts) {
    for (const master of masters.values()) {
      if (!master.threads.some((t) => t.direct && t.host === from)) continue
      masters.set(master.id, { ...master, threads: master.threads.filter((t) => !(t.direct && t.host === from)) })
      if (!touched.includes(masterHost)) touched.push(masterHost)
    }
  }
  return touched
}

/**
 * One push from `from` folded into the held briefs, in place. Nothing is
 * asked of a host here: a `session` moves a master's title, status and
 * failure, or a batch thread's state on its master; `notes` its status
 * line; `master-line` the line its host could read only late; `batch` its
 * needs-you items, failed step and threads.
 */
export function foldMasterPush(hosts: MastersByHost, from: string, push: MasterPush, now: number): FoldResult {
  const own = hosts.get(from)
  switch (push.push) {
    case 'session':
      return foldMeta(hosts, from, push.session)
    case 'sessions':
      return push.sessions.reduce<FoldResult>((out, meta) => worst(out, foldMeta(hosts, from, meta)), 'none')
    case 'notes': {
      const held = own?.get(push.sessionId)
      if (!own || !held) return 'none'
      const line = stateLine(push.doc.text)
      if (line === held.line) return 'none'
      own.set(held.id, { ...held, line, lineAt: line ? (push.doc.updatedAt ?? now) : null })
      return 'changed'
    }
    case 'batch': {
      const held = own?.get(push.state.masterId)
      if (!own || !held) return 'none'
      const { needs, failedStep, runningStep, threads, landed, blocked } = briefOfBatch(push.state, now)
      // A state with no `children` (an older host) cannot name what landed: what was held stands. One that says
      // nothing of what blocks it (`blocked` absent, never null) leaves that as held too.
      const { runningStep: _was, ...rest } = held
      const next = {
        ...rest,
        needs,
        failedStep,
        ...(runningStep ? { runningStep } : {}),
        threads: push.state.children ? mergeThreads(threads, held.threads) : held.threads,
        landedAt: push.state.children ? push.state.landedAt : held.landedAt,
        landed: push.state.children ? landed : held.landed,
        blocked: push.state.blocked === undefined ? held.blocked : blocked
      }
      own.set(held.id, { ...next, seen: seenOf(next, held.seen, false) })
      return 'changed'
    }
    case 'master-eta': {
      const held = own?.get(push.masterId)
      if (!own || !held || (held.eta?.at === push.eta?.at && !held.eta?.slip === !push.eta?.slip)) return 'none'
      const { eta: _was, ...rest } = held
      own.set(held.id, push.eta ? { ...rest, eta: push.eta } : rest)
      return 'changed'
    }
    case 'master-line': {
      const held = own?.get(push.masterId)
      if (!own || !held || (held.line === push.line && held.lineAt === push.lineAt)) return 'none'
      own.set(held.id, { ...held, line: push.line, lineAt: push.line === null ? null : push.lineAt })
      return 'changed'
    }
    case 'session-removed': {
      let out: FoldResult = 'none'
      const gone = (t: HeldThread): boolean => t.host === from && push.sessionIds.includes(t.id)
      for (const [masterHost, masters] of hosts) {
        for (const master of masters.values()) {
          if (!master.threads.some(gone)) continue
          // A thread on another host's master: its own host's word that it is gone stays, as "not out", against
          // that master's older record, whether this side had heard the thread's host before or only the record.
          const far = masterHost !== from
          masters.set(master.id, { ...master, threads: master.threads.flatMap((t): HeldThread[] => (!gone(t) ? [t] : far ? [{ ...t, status: 'done', direct: true }] : [])) })
          out = 'changed'
        }
      }
      for (const id of push.sessionIds) if (own?.delete(id)) out = 'changed'
      return out
    }
  }
}

/** "Done about 9:40 AM", on the reading computer's own clock (etaWords.ts). Here and not with the rules a first
 *  paint reads (mastersRules.ts): the time's words stay out of it. */
export function finishWords(eta: Pick<Eta, 'at' | 'slip'>, now: number, zone?: string): string {
  const later = laterWords(eta)
  return `Done ${etaWords(eta.at, now, zone)}${later ? `, ${later}` : ''}`
}

/** "just now", "38 min ago", "1 hr 10 min ago", "3 days ago": how old a status line is. */
export function ageWords(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes < 1) return 'just now'
  const days = Math.floor(minutes / 1440)
  return days >= 1 ? `${days} ${days === 1 ? 'day' : 'days'} ago` : `${durationOf(minutes)} ago`
}

/**
 * What only he can do for a master, in the words the row says; null with
 * nothing. A needs-you item and a question stand until they are answered. A
 * failed step and a failed turn stand until he has seen them: he read the
 * master while it held them, or pressed its row. One he has seen does not
 * call him again when other news comes, and a batch he left dead does not
 * hold the glyph. A usage cap is never his.
 */
export function needsHim(brief: HeldMaster, now: number): string | null {
  const first = needsOf(brief, now)[0]
  return first ? needWords(first) : null
}

/** Holds an age's words together, so a wrapped line never leaves "ago)" alone on the next. */
const NBSP = '\u00A0'

/** One master's row. */
export interface MasterRow {
  hostId: string
  id: string
  title: string
  /** under the title: what he must do, else the master's own status line and its age */
  says: string
  needsHim: boolean
}

function rowOf(hostId: string, brief: HeldMaster, now: number, subs: ReturnType<typeof subsOf>, zone?: string, away = false): MasterRow | null {
  const need = needsHim(brief, now)
  if (need === null && !masterLive(brief)) return null
  // A master at work says when its batch will be done first, then its own status and that status's age. One on a
  // host out of reach says none: its finish is from when it was last heard.
  const due = away ? null : finishOf(brief)
  // One whose moment has passed with no new one is no time (etaWords.ts `etaLive`).
  const finish = due && etaLive(due, now) ? due : null
  const done = finish ? finishWords(finish, now, zone).replace(/ /g, NBSP) : ''
  const says =
    need ??
    (brief.failure
      ? brief.failure.summary
      : brief.line && brief.lineAt !== null
        ? `${done ? `${done}. ` : ''}${fitLine(brief.line, MENU_LINE_MAX - 20 - (done ? done.length + 2 : 0))} (${ageWords(now - brief.lineAt).replace(/ /g, NBSP)})`
        : done || restWords(brief, subs))
  // `says` is within the cap by construction where it carries an age; anything else is cut at a word.
  return { hostId, id: brief.id, title: fitLine(brief.title, MENU_TITLE_MAX) || 'Untitled', says: says.length <= MENU_LINE_MAX ? says : fitLine(says, MENU_LINE_MAX), needsHim: need !== null }
}

/** The rows: the masters that need him first, then the rest at work; each group by title, so a row keeps its place. */
export function masterRows(hosts: MastersByHost, now: number, zone?: string, away: ReadonlySet<string> = new Set()): MasterRow[] {
  const rows: MasterRow[] = []
  const subs = subsOf([...hosts.values()].flatMap((masters) => [...masters.values()]))
  for (const [hostId, masters] of hosts) {
    for (const brief of masters.values()) {
      const row = rowOf(hostId, brief, now, subs, zone, away.has(hostId))
      if (row) rows.push(row)
    }
  }
  return rows.sort((a, b) => Number(b.needsHim) - Number(a.needsHim) || a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id))
}

/** The menu as data, top to bottom (src/main/tray.ts maps it onto Electron's). */
export type TrayItem =
  | { kind: 'master'; hostId: string; id: string; label: string; sublabel: string }
  | { kind: 'separator' }
  /** words alone: no masters, or a host out of reach */
  | { kind: 'note'; label: string }
  | { kind: 'open'; label: string }
  /** Capture's aim, as the double ⌘ starts it (src/main/aim) */
  | { kind: 'capture'; label: string }
  /** his Stop on a watched Mac: every stream of its windows to elsewhere ends (video/watchers.ts) */
  | { kind: 'stopWatching'; label: string }

/**
 * The menu: the masters that need him, a rule, the rest, then a line for
 * each host whose link is down, in its one state's sentence ("The box is
 * offline", src/shared/hostState.ts; its rows stay as they were last heard),
 * and the door to the window. No counts and no headings: a row that needs him says
 * what he must do, in the status vocabulary's words ("Needs you", "Gate failed").
 */
export function trayMenu(rows: readonly MasterRow[], opts: { app: string; away?: readonly string[]; watchedFrom?: readonly string[]; masters?: boolean; capture?: boolean }): TrayItem[] {
  const items: TrayItem[] = []
  // Capture stands over the door where this computer has it: a press aims, with no window opened.
  const doors: TrayItem[] = [...(opts.capture ? [{ kind: 'capture' as const, label: 'Capture' }] : []), { kind: 'open', label: `Open ${opts.app}` }]
  // Watched from elsewhere comes first: the sign (docs/agents/live-video.md "The sign"), with his Stop
  const watched = watchedLine(opts.watchedFrom ?? [])
  if (watched) items.push({ kind: 'note', label: watched }, { kind: 'stopWatching', label: 'Stop watching' }, { kind: 'separator' })
  // the item is there only as the sign, his masters' setting off: no masters' rows
  if (opts.masters === false) {
    items.push(...doors)
    return items
  }
  const item = (row: MasterRow): TrayItem => ({ kind: 'master', hostId: row.hostId, id: row.id, label: row.title, sublabel: row.says })
  const first = rows.filter((r) => r.needsHim)
  const rest = rows.filter((r) => !r.needsHim)
  items.push(...first.map(item))
  if (first.length && rest.length) items.push({ kind: 'separator' })
  items.push(...rest.map(item))
  if (rows.length === 0) items.push({ kind: 'note', label: 'No masters at work' })
  items.push({ kind: 'separator' })
  for (const said of opts.away ?? []) items.push({ kind: 'note', label: said })
  items.push(...doors)
  return items
}
