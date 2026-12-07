import { fitLine, type BatchState, type MasterBrief, type MasterBriefs, type NeedsYou } from './contract-batch'
import type { SessionMeta } from './events'
import { LIVE_STATUSES } from './session-lifecycle'
import { stateLine } from './notes'
import { durationOf } from './work/duration'

/**
 * The Mac's menu bar item (docs/agents/menu-bar-masters.md): his live masters
 * on every host this Mac is linked to, with Docket's window closed. This file
 * is its rules, apart from Electron: what a host says of a master
 * (`MasterBrief`, contract-batch.ts), how the pushes a link already carries
 * keep that current (`foldMasterPush`), which masters are listed and in what
 * order (`masterRows`), what each row says (`masterSays`), and the menu as
 * data (`trayMenu`). src/main/tray.ts draws it; server/mastersWatch.ts feeds it.
 */

/** A row's lines in the menu, cut at a word: a native menu never wraps, it only grows wider. */
export const MENU_TITLE_MAX = 60
/** macOS wraps the line under a title at about 50 characters (measured on macOS 27, a 294 pt menu): two lines at most. */
export const MENU_LINE_MAX = 96

/** A thread still out of its batch: a turn on, queued for one, or paused (sessions.ts `backgroundOf`'s rule). */
export const threadOut = (status: string): boolean => LIVE_STATUSES.has(status as SessionMeta['status']) || status === 'queued' || status === 'paused'

/** A batch thread as this side holds it. `direct`: its own host said so, on a host that is not its master's. The
 *  master's host keeps only a record of such a thread, so the thread's own word stands over that record, and is
 *  kept when the thread is no longer out (status `done`) for as long as the record still says it is. */
export type HeldThread = MasterBrief['threads'][number] & { direct?: boolean }
export type HeldMaster = Omit<MasterBrief, 'threads'> & {
  threads: HeldThread[]
  /** the failed step and the failed turn he has seen (`stepToken`, `turnToken`): one he has seen does not call him
   *  again when other news makes the master unread */
  seen?: { step?: string; turn?: string }
}

/** Is the master at work: its own turn is on or paused, or a thread of its batch is still out. */
export function masterLive(brief: Pick<HeldMaster, 'status' | 'threads'>): boolean {
  return LIVE_STATUSES.has(brief.status as SessionMeta['status']) || brief.status === 'paused' || brief.threads.some((t) => threadOut(t.status))
}

/**
 * The master's failed turn while it shows. A usage cap is told apart, since it clears on its own. A stop with no
 * verdict is no failure: Stopped is a muted state (docs/DESIGN.md "Status vocabulary") and most often his own press.
 */
export function masterFailure(meta: Pick<SessionMeta, 'status' | 'failure'>): MasterBrief['failure'] {
  const f = meta.failure
  if (f) return { summary: f.summary, cap: f.kind === 'rate_limited' || f.kind === 'quota' }
  return meta.status === 'error' ? { summary: 'Failed', cap: false } : null
}

/** Has the master news he has not seen: the host's read mark, as the rail's dot reads it. A host with no mark never says he saw it. */
const unread = (brief: Pick<MasterBrief, 'updatedAt' | 'readAt'>): boolean => brief.readAt === undefined || brief.updatedAt > brief.readAt

/** A failure's name for "he has seen this one": the step and when it failed; the failed turn's summary. */
const stepToken = (brief: Pick<MasterBrief, 'failedStep'>): string | undefined => (brief.failedStep ? `${brief.failedStep.name} ${brief.failedStep.at}` : undefined)
const turnToken = (brief: Pick<MasterBrief, 'failure'>): string | undefined => (brief.failure && !brief.failure.cap ? brief.failure.summary : undefined)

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
    failure: masterFailure(meta),
    updatedAt: meta.updatedAt,
    ...(meta.readAt !== undefined ? { readAt: meta.readAt } : {})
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

/** He pressed the master's row: the failures it holds now are seen. */
export function ackMaster(hosts: MastersByHost, hostId: string, id: string): boolean {
  const held = hosts.get(hostId)?.get(id)
  if (!held) return false
  hosts.get(hostId)!.set(id, { ...held, seen: seenOf(held, held.seen, true) })
  return true
}

/**
 * The batch's threads as its master's host says them (`record`: the ones out), under what each thread's own host
 * said since. A thread's own word stands while it says the thread is out, or while the record says so against it.
 */
export function mergeThreads(record: readonly HeldThread[], prior: readonly HeldThread[]): HeldThread[] {
  const out = new Set(record.map((t) => t.id))
  const direct = prior.filter((t) => t.direct && (threadOut(t.status) || out.has(t.id)))
  const said = new Set(direct.map((t) => t.id))
  return [...record.filter((t) => !said.has(t.id)), ...direct]
}

type BatchPart = Pick<BatchState, 'steps' | 'needs' | 'children'>

/** The part of a brief the batch's state holds, as the master's host says it. */
export function briefOfBatch(state: BatchPart, now: number): Pick<MasterBrief, 'needs' | 'failedStep' | 'threads'> {
  const failedAt = (s: BatchPart['steps'][number]): number => s.endedAt ?? s.at ?? 0
  const failed = state.steps.filter((s) => s.status === 'failed').sort((a, b) => failedAt(b) - failedAt(a))[0]
  return {
    needs: openNeeds(state.needs ?? [], now),
    failedStep: failed ? { name: failed.name, at: failedAt(failed) } : null,
    threads: (state.children ?? []).filter((c) => threadOut(c.status)).map((c) => ({ id: c.sessionId, title: c.title, status: c.status, host: c.environmentId }))
  }
}

const openNeeds = (needs: readonly NeedsYou[], now: number): NeedsYou[] => needs.filter((n) => n.expiresAt === undefined || n.expiresAt > now)

/** Every host's masters as this Mac holds them: host → master id → brief. */
export type MastersByHost = Map<string, Map<string, HeldMaster>>

/** The pushes that move a brief, as a link and this host's own listeners carry them. */
export type MasterPush =
  | { push: 'session'; session: SessionMeta }
  | { push: 'sessions'; sessions: SessionMeta[] }
  | { push: 'notes'; sessionId: string; doc: { text: string; updatedAt: number | null } }
  | { push: 'batch'; state: Pick<BatchState, 'masterId' | 'steps' | 'needs' | 'children'> }
  | { push: 'session-removed'; sessionIds: string[] }

/** `unknown`: a master appeared that this side holds no brief of, so its host is asked for its briefs once. */
export type FoldResult = 'none' | 'changed' | 'unknown'

const worst = (a: FoldResult, b: FoldResult): FoldResult => (a === 'unknown' || b === 'unknown' ? 'unknown' : a === 'changed' || b === 'changed' ? 'changed' : 'none')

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
      const out = mine && !meta.archived && threadOut(meta.status)
      const next: HeldThread | null = mine && (out || direct) ? { id: meta.id, title: meta.title, status: out ? meta.status : 'done', host: from, ...(direct ? { direct } : {}) } : null
      if (was?.status === next?.status && was?.title === next?.title && !!was?.direct === !!next?.direct) continue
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
      const threads: HeldThread[] = [
        ...master.threads.filter((t) => t.host !== from),
        ...master.threads.filter((t) => t.host === from && !named.has(t.id)).map((t) => ({ ...t, status: 'done', direct: true })),
        ...mine.map((t) => ({ id: t.id, title: t.title, status: t.status, host: from, direct: true }))
      ]
      masters.set(master.id, { ...master, threads })
    }
  }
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
 * line; `batch` its needs-you items, failed step and threads.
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
      const { needs, failedStep, threads } = briefOfBatch(push.state, now)
      const next = { ...held, needs, failedStep, threads: push.state.children ? mergeThreads(threads, held.threads) : held.threads }
      own.set(held.id, { ...next, seen: seenOf(next, held.seen, false) })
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
  const need = openNeeds(brief.needs, now)[0]
  if (need) return need.title
  if (brief.status === 'waiting') return 'Needs you'
  const asks = brief.threads.find((t) => t.status === 'waiting')
  if (asks) return `${asks.title} needs you`
  if (brief.failedStep && brief.seen?.step !== stepToken(brief)) return `${brief.failedStep.name} failed`
  if (brief.failure && !brief.failure.cap && brief.seen?.turn !== turnToken(brief)) return brief.failure.summary
  return null
}

/** A master's state in the status vocabulary's word (docs/DESIGN.md), for a row whose master wrote no status line.
 *  Stopped and Queued are said only of a master listed for its batch's threads still out; a failed one says its failure. */
const STATUS_WORDS: Record<string, string> = {
  starting: 'Working',
  running: 'Working',
  watching: 'Watching',
  paused: 'Paused',
  queued: 'Queued',
  stopped: 'Stopped'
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

function rowOf(hostId: string, brief: HeldMaster, now: number): MasterRow | null {
  const need = needsHim(brief, now)
  if (need === null && !masterLive(brief)) return null
  const says =
    need ??
    (brief.failure
      ? brief.failure.summary
      : brief.line && brief.lineAt !== null
        ? `${fitLine(brief.line, MENU_LINE_MAX - 20)} (${ageWords(now - brief.lineAt).replace(/ /g, NBSP)})`
        : (STATUS_WORDS[brief.status] ?? 'Waiting on its batch'))
  // `says` is within the cap by construction where it carries an age; anything else is cut at a word.
  return { hostId, id: brief.id, title: fitLine(brief.title, MENU_TITLE_MAX) || 'Untitled', says: says.length <= MENU_LINE_MAX ? says : fitLine(says, MENU_LINE_MAX), needsHim: need !== null }
}

/** The rows: the masters that need him first, then the rest at work; each group by title, so a row keeps its place. */
export function masterRows(hosts: MastersByHost, now: number): MasterRow[] {
  const rows: MasterRow[] = []
  for (const [hostId, masters] of hosts) {
    for (const brief of masters.values()) {
      const row = rowOf(hostId, brief, now)
      if (row) rows.push(row)
    }
  }
  return rows.sort((a, b) => Number(b.needsHim) - Number(a.needsHim) || a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id))
}

/** The next moment a row changes with no push: a needs-you item's expiry. Null with none. */
export function nextExpiry(hosts: MastersByHost, now: number): number | null {
  let next: number | null = null
  for (const masters of hosts.values())
    for (const brief of masters.values())
      for (const need of brief.needs) if (need.expiresAt !== undefined && need.expiresAt > now && (next === null || need.expiresAt < next)) next = need.expiresAt
  return next
}

/** The menu as data, top to bottom (src/main/tray.ts maps it onto Electron's). */
export type TrayItem =
  | { kind: 'master'; hostId: string; id: string; label: string; sublabel: string }
  | { kind: 'separator' }
  /** words alone: no masters, or a host out of reach */
  | { kind: 'note'; label: string }
  | { kind: 'open'; label: string }

/**
 * The menu: the masters that need him, a rule, the rest, then a line for
 * each host out of reach (its rows stay as they were last heard) and the
 * door to the window. No counts and no headings: a row that needs him says
 * what he must do, in the status vocabulary's words ("Needs you", "Gate failed").
 */
export function trayMenu(rows: readonly MasterRow[], opts: { app: string; down?: readonly string[] }): TrayItem[] {
  const items: TrayItem[] = []
  const item = (row: MasterRow): TrayItem => ({ kind: 'master', hostId: row.hostId, id: row.id, label: row.title, sublabel: row.says })
  const first = rows.filter((r) => r.needsHim)
  const rest = rows.filter((r) => !r.needsHim)
  items.push(...first.map(item))
  if (first.length && rest.length) items.push({ kind: 'separator' })
  items.push(...rest.map(item))
  if (rows.length === 0) items.push({ kind: 'note', label: 'No masters at work' })
  items.push({ kind: 'separator' })
  for (const name of opts.down ?? []) items.push({ kind: 'note', label: `No link to ${name}` })
  items.push({ kind: 'open', label: `Open ${opts.app}` })
  return items
}
