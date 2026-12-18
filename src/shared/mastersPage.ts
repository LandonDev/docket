import { blockedWords } from './batchWords'
import type { BatchState, MasterBrief } from './contract-batch'
import { fitLine } from './fitLine'
import { stepWord } from './stepWord'
import type { Eta } from './contract-eta'
import { finishOf, masterLive, masterRunning, needsOf, restWords, subsOf, threadOut, unread, type HeldMaster, type MasterNeed, type MastersByHost } from './mastersRules'

/**
 * The Masters page (docs/agents/master-threads.md "The Masters page"): every
 * live master on every linked host as one short list. It reads the briefs the
 * menu bar item reads (kept by MastersWatch) by the rules both share
 * (src/shared/mastersRules.ts) and lays one more over them, pure: which masters are listed (`pageRows`),
 * in what order, what a row says, the things under it that only he can do,
 * and a sub-master under its master. The window draws it
 * (surfaces/MastersView.tsx); the phone's page can build on the same rows.
 */

/** How long a master whose batch finished stays listed while he has not looked at it since. */
export const FINISHED_STAYS_MS = 24 * 3_600_000
/** A finished master's line, cut at a word. */
export const LANDED_LINE_MAX = 96

/**
 * Where a row sits, top to bottom: something only he can do; a turn on, or a
 * thread watching work of its own; listed but still (paused, queued); and a
 * batch that finished since he last looked.
 */
export type PageTier = 'needs' | 'working' | 'quiet' | 'finished'
const TIER_ORDER: readonly PageTier[] = ['needs', 'working', 'quiet', 'finished']

/** One thing only he can do, as a line under its master. */
export interface PageNeed {
  key: string
  kind: MasterNeed['kind']
  /** what he must do, or what waits on him */
  title: string
  /** an item's second half, on the same line */
  detail?: string
  /** the thread a press on the line opens: the master, or the batch thread that asks */
  open: { hostId: string; id: string }
  /** a failed step: Run again asks the master for this step */
  step?: string
}

/** A sub-master with something for him, under its master. */
export interface PageSub {
  hostId: string
  id: string
  title: string
  needs: PageNeed[]
}

/** A row's lead, in the status vocabulary's states (docs/DESIGN.md): needs him, a failure that shows, finished, at work, else how it stands still. */
export type PageMark = 'waiting' | 'failed' | 'done' | 'working' | 'paused' | 'queued' | 'stopped' | 'idle'

export interface PageRow {
  hostId: string
  id: string
  title: string
  tier: PageTier
  mark: PageMark
  /** the line under the title: the master's status in its own words; a failure that shows; what landed; else its state's word */
  line: string
  /** when the master wrote that status, or its batch finished; null where the line carries no time */
  at: number | null
  /** when its batch is expected done, while it is at work and the row's line is its own status or its state (mastersMenu.ts `finishOf`) */
  eta?: Eta
  needs: PageNeed[]
  subs: PageSub[]
}

const TURN_ON = new Set<string>(['starting', 'running'])

/**
 * Does anything of the master run now: its own turn, or a thread of its batch (a turn on, or watching work of its
 * own). A master at rest (watching, or idle) counts a queued thread too: its batch is not done (`masterRunning`);
 * a batch of paused threads leaves it still. One watching with no thread out watches work of its own (a build, a
 * deploy, the batch's gate), unless the engine names a thread that blocks the batch: then it watches a batch that
 * cannot go on. A thread on another host kept as its host's word that it is done is not out. A sub-master's batch
 * counts through its own row: the page lists it under its top, at the best tier of the two.
 */
function working(brief: HeldMaster, subs: ReturnType<typeof subsOf>): boolean {
  // A step of its batch's end runs: at work, its own harness gone or not (R1-S8).
  if (TURN_ON.has(brief.status) || brief.runningStep) return true
  if (brief.threads.some((t) => TURN_ON.has(t.status) || t.status === 'watching')) return true
  if (masterRunning(brief.status, brief, subs)) return true
  return brief.status === 'watching' && !brief.blocked && !brief.threads.some((t) => threadOut(t.status))
}

/**
 * A master no longer at work whose batch the engine finished after he last looked at it (the host's read mark; a
 * host with no mark never says he looked), for a day at most. A batch with landings that has not finished is not
 * this: its master is listed while it works or needs him, and at rest it has nothing new to say.
 */
export function finishedUnseen(brief: HeldMaster, now: number): boolean {
  const at = brief.landed?.at ?? null
  if (at === null || masterLive(brief)) return false
  return (brief.readAt === undefined || brief.readAt < at) && now - at < FINISHED_STAYS_MS
}

/**
 * What landed, in one line: "Landed Settings sheet", "Landed Settings sheet and Pricing tiers", "Landed Settings
 * sheet, Pricing tiers and 7 more"; with no thread left to name (a batch archived at its end), "Landed 6 threads".
 * Null when nothing landed.
 */
export function landedLine(landed: NonNullable<MasterBrief['landed']>): string | null {
  const [first, second] = landed.titles
  if (landed.count === 0) return null
  if (first === undefined) return `Landed ${landed.count} ${landed.count === 1 ? 'thread' : 'threads'}`
  const rest = landed.count - (second === undefined ? 1 : 2)
  const more = rest > 0 ? ` and ${rest} more` : ''
  const names = second === undefined ? `${first}${more}` : rest > 0 ? `${first}, ${second}${more}` : `${first} and ${second}`
  return fitLine(`Landed ${names}`, LANDED_LINE_MAX)
}

/** A question that waits on him, in the status vocabulary's own word for it (docs/DESIGN.md: "Needs you"). */
const NEEDS_ANSWER = 'Needs your answer'

function pageNeed(hostId: string, masterId: string, need: MasterNeed): PageNeed {
  const master = { hostId, id: masterId }
  switch (need.kind) {
    case 'item':
      return { key: `item:${need.id}`, kind: need.kind, title: need.title, ...(need.detail ? { detail: need.detail } : {}), open: master }
    case 'ask':
      return { key: 'ask', kind: need.kind, title: NEEDS_ANSWER, open: master }
    case 'thread':
      return { key: `thread:${need.host}:${need.id}`, kind: need.kind, title: need.title || 'Untitled', detail: NEEDS_ANSWER, open: { hostId: need.host, id: need.id } }
    case 'step':
      // Said as the board says it ("Tests failed"); `step` stays the stored name, which Run again's message names.
      return { key: `step:${need.name}`, kind: need.kind, title: `${stepWord(need.name)} failed`, open: master, step: need.name }
    case 'failure':
      return { key: 'failure', kind: need.kind, title: need.summary, open: master }
  }
}

/** How a master that only stands still stands: paused, queued, stopped. */
function stillMark(brief: HeldMaster): PageMark {
  const has = (status: string): boolean => brief.status === status || brief.threads.some((t) => t.status === status)
  return has('paused') ? 'paused' : has('queued') ? 'queued' : brief.status === 'stopped' ? 'stopped' : 'idle'
}

/** Is the master listed for what it does or waits to do: at work by the menu bar item's rule, or queued for its own turn. */
const live = (brief: HeldMaster): boolean => masterLive(brief) || brief.status === 'queued'

/**
 * A batch nobody works on that cannot finish: its master is at rest and the engine names the thread that blocks
 * its end (stopped, errored, ended without completing, out of reach). It answers "is anything stuck", so its
 * master stays listed, standing still, and says what blocks it. It does not call him: the master was told, and a
 * batch he left that way would hold the rail's mark for good. And it leaves as a finished one does, once he has
 * looked at the master or a day has passed since its last news: his own Stop blocks a batch too, and a batch he
 * stopped on purpose, or one left from last month, must not sit on the page for good.
 */
const stuck = (brief: HeldMaster, now: number): boolean => !!brief.blocked && !live(brief) && unread(brief) && now - brief.updatedAt < FINISHED_STAYS_MS

/** A master's own tier, its sub-masters left out; null when it is not listed for itself. A master queued for its own turn stands still: it is listed, as one whose threads are queued is. */
function tierOf(brief: HeldMaster, needs: readonly PageNeed[], now: number, subs: ReturnType<typeof subsOf>): PageTier | null {
  if (needs.length) return 'needs'
  if (live(brief)) return working(brief, subs) ? 'working' : 'quiet'
  if (stuck(brief, now)) return 'quiet'
  return finishedUnseen(brief, now) ? 'finished' : null
}

/** A blocked batch's lead: failed where its thread errored, the master's own standing where the thread is only paused, else stopped. */
const blockedMark = (why: string, brief: HeldMaster): PageMark => (why === 'errored' || why === 'failed' ? 'failed' : why === 'paused' ? stillMark(brief) : 'stopped')

/** What blocks a stuck batch, in the batch's own words: "Blocked: Icon set was stopped". */
function blockedLine(blocked: NonNullable<MasterBrief['blocked']>): string {
  return blockedWords({ sessionId: blocked.id, why: blocked.why as NonNullable<BatchState['blocked']>['why'] }, blocked.title)
}

const better = (a: PageTier | null, b: PageTier | null): PageTier | null => (a === null ? b : b === null ? a : TIER_ORDER.indexOf(a) <= TIER_ORDER.indexOf(b) ? a : b)

const byTitle = (a: { title: string; id: string }, b: { title: string; id: string }): number => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id)

/**
 * The page's rows. A master is listed while it needs him or is at work (the
 * menu bar item's rule), or while its batch finished with news he has not
 * seen. A sub-master is no row of its own: its work counts as its master's,
 * and it shows under that master only while it needs him. Sorted by need,
 * then by title, so a row keeps its place between looks.
 */
export function pageRows(hosts: MastersByHost, now: number): PageRow[] {
  type Node = { hostId: string; brief: HeldMaster; needs: PageNeed[]; tier: PageTier | null }
  const raw: { hostId: string; brief: HeldMaster; needs: PageNeed[] }[] = []
  for (const [hostId, masters] of hosts) {
    for (const brief of masters.values()) raw.push({ hostId, brief, needs: needsOf(brief, now).map((need) => pageNeed(hostId, brief.id, need)) })
  }
  // A master that asks is a thread of the batch above it too: it is said once, as that master (a sub-master's
  // line, or its own row), never also as a thread of the batch it sits in, at any depth.
  const asking = new Set(raw.filter((n) => n.needs.length).map((n) => `${n.hostId}:${n.brief.id}`))
  // A sub-master's batch at work, at any depth, is its master's work too (`masterRunning`).
  const held = subsOf(raw.map((n) => n.brief))
  const nodes: Node[] = raw.map((n) => {
    const needs = n.needs.filter((need) => !(need.kind === 'thread' && asking.has(`${need.open.hostId}:${need.open.id}`)))
    return { ...n, needs, tier: tierOf(n.brief, needs, now, held) }
  })
  // A sub-master names its master by id alone; one on its own host is preferred, as a thread's is.
  const parentOf = (node: Node): Node | undefined => {
    const id = node.brief.parent
    if (!id || id === node.brief.id) return undefined
    return nodes.find((n) => n.brief.id === id && n.hostId === node.hostId) ?? nodes.find((n) => n.brief.id === id)
  }
  const topOf = (node: Node): Node => {
    const chain = [node]
    for (let up = parentOf(node); up; up = parentOf(up)) {
      const at = chain.indexOf(up)
      // Masters that name each other in a ring have no top: the ring's first by id stands for it, the same from every start.
      if (at >= 0) return chain.slice(at).reduce((a, b) => (a.brief.id <= b.brief.id ? a : b))
      chain.push(up)
    }
    return chain[chain.length - 1]
  }
  const under = new Map<Node, Node[]>()
  for (const node of nodes) {
    const top = topOf(node)
    if (top !== node) under.set(top, [...(under.get(top) ?? []), node])
  }
  const rows: PageRow[] = []
  for (const node of nodes) {
    if (topOf(node) !== node) continue
    const subs = under.get(node) ?? []
    // A sub-master that finished is its master's news, not his: only its needs and its work count above it.
    const tier = subs.reduce<PageTier | null>((best, sub) => better(best, sub.tier === 'finished' ? null : sub.tier), node.tier)
    if (tier === null) continue
    const { brief, hostId } = node
    // A failure listed under the row is not said twice; one that only shows (a usage cap, or one he has seen) is the line.
    const failed = brief.failure && !node.needs.some((n) => n.kind === 'failure') ? brief.failure.summary : null
    const finished = tier === 'finished' && brief.landed ? brief.landed : null
    const status = brief.line && brief.lineAt !== null ? brief.line : null
    // A finished batch says what landed; one that landed nothing says the master's own words only if it wrote
    // them after the finish (an older status beside the check would read as the batch's end), else that it finished.
    const landed = finished ? (landedLine(finished) ?? (status && brief.lineAt! >= finished.at! ? status : 'Finished')) : null
    // Standing still with a thread that blocks its batch (at rest and stuck, or watching a batch that cannot go
    // on): the row says what blocks it, in the status's place.
    const blocked = tier === 'quiet' && brief.blocked ? brief.blocked : null
    rows.push({
      hostId,
      id: brief.id,
      title: brief.title || 'Untitled',
      tier,
      mark: tier === 'needs' ? 'waiting' : finished ? 'done' : failed ? 'failed' : blocked ? blockedMark(blocked.why, brief) : tier === 'working' ? 'working' : stillMark(brief),
      line: landed ?? failed ?? (blocked ? blockedLine(blocked) : (status ?? restWords(brief, held))),
      at: finished ? finished.at : !failed && !blocked && status ? brief.lineAt : null,
      // Beside what landed, a failure or a thread that blocks the batch, a finish would promise against the line.
      ...(!finished && !failed && !blocked && finishOf(brief) ? { eta: finishOf(brief)! } : {}),
      needs: node.needs,
      subs: subs
        .filter((sub) => sub.needs.length)
        .map((sub) => ({ hostId: sub.hostId, id: sub.brief.id, title: sub.brief.title || 'Untitled', needs: sub.needs }))
        .sort(byTitle)
    })
  }
  return rows.sort((a, b) => TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier) || byTitle(a, b))
}
