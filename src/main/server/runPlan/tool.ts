import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, resolve, sep } from 'node:path'
import { applyOps, approve, approvedNow, asksHim, beginItself, begun, emptyPlan, PLAN_BRIEF_MAX, PLAN_GO_MS, PlanRefused, release, startsItself, type PlanFacts, type PlanOp, type PlanThread, type PlanView, type RunPlan, type ThreadDraft } from '@shared/runPlan'
import type { PlanChangeArg, PlanThreadArg, PlanThreadsArgs } from '@shared/contract-runplan'
import type { RolePick } from '@shared/standingRules'
import type { ThreadType } from '@shared/domain'
import { briefSha, StaleRev, type RunPlanStore } from './store'

/**
 * `plan_threads` in its run plan form (docs/agents/run-plan.md "The master's side"): a master proposes its plan, or
 * changes to it, and the tool answers at once. The host starts what is let go at its next look. A plan that waits for
 * his word is started by its master (`startPlan`), and only after a message of his own reached it (word.ts).
 *
 * A call in today's form (titles, types, minutes and waits by title, no brief) is not a run plan: it stays the ETA's
 * list of what is coming, as before (eta/host.ts `planThreads`), and the caller sends it there.
 */

export interface ToolCaller {
  id: string
  isMaster?: boolean
  cwd: string
}

export interface ToolDeps {
  store: RunPlanStore
  now(): number
  /** the checks a start makes (apptools.ts `startRefusal` and the far-host rules), at the proposal: the refusal, or null */
  check(caller: ToolCaller, thread: PlanThread): string | null
  /** read a brief file once, only inside `root` (the master's own folder); null when it cannot be read there */
  readFile(path: string, root: string): string | null
  /** the hash his approval of a thread holds (runner.ts `facts`): the same one Start uses */
  hash(plan: RunPlan, thread: PlanThread): string
  /** how a plan of this master begins (work/scope.ts `planBegins`, his `askPlan`); absent: it waits for his word */
  begins?(masterId: string): 'now' | 'starter' | 'ask'
  /** something was let go: look at the plan now */
  started?(masterId: string): void
  /** how the plan reads now, for the notes beside each row where it differs from his ways */
  view?(plan: RunPlan): PlanView
  /** the facts the rules read, for what a start may begin */
  facts?(plan: RunPlan): PlanFacts
  /** when his newest message of his own reached this master after `after` (word.ts); null when none did */
  word?(masterId: string, after: number): Promise<number | null>
}

/** Whether a call is a run plan at all: a brief anywhere, rounds, changes or a rev. Else it is today's list. */
export function isRunPlanCall(args: PlanThreadsArgs): boolean {
  return !!(args.changes || args.rounds || args.basedOn !== undefined || args.end || args.atOnce || args.ifLimited || args.threads?.some((t) => t.brief !== undefined || t.briefPath !== undefined || t.id !== undefined))
}

const slug = (title: string): string =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'thread'

const norm = (title: string): string => title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** A new id for a thread: its words, made unique in the plan. */
function newId(taken: Set<string>, title: string): string {
  const base = slug(title)
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
  taken.add(id)
  return id
}

/** The draft fields an argument names; `brief` is filled by the caller from the text it keeps. */
function draftOf(arg: Partial<PlanThreadArg>): ThreadDraft {
  const d: ThreadDraft = {}
  if (arg.title !== undefined) d.title = arg.title.replace(/\s+/g, ' ').trim()
  const type = arg.threadType ?? arg.type
  if (type !== undefined) d.threadType = type as ThreadType
  if (arg.master !== undefined) d.master = arg.master ? true : undefined
  if (arg.role !== undefined) d.role = arg.role
  if (arg.model !== undefined) {
    const pick: RolePick = { model: arg.model, ...(arg.provider ? { provider: arg.provider } : {}), ...(arg.reasoning ? { reasoning: arg.reasoning } : {}), ...(arg.context1m ? { context1m: true } : {}) }
    d.pick = pick
  }
  for (const f of ['review', 'computer', 'needs', 'afterWhen', 'minutes', 'projectId', 'workspaceId', 'linkedTask', 'planPath', 'seedThreadIds'] as const) if (arg[f] !== undefined) (d as Record<string, unknown>)[f] = arg[f]
  if (arg.thenBuild !== undefined) d.thenBuild = arg.thenBuild ? true : undefined
  if (arg.screen !== undefined) d.screen = arg.screen ? true : undefined
  return d
}

/** What a brief file may never be, by its real path: the owner-read rules of remote/ownerReads.ts, given by the host. */
export interface BriefFence {
  /** the folder holds a key or sign-in folder, or the app's own data (a home folder, `/`): no brief is read from it */
  holds(realRoot: string): boolean
  /** the file is a key, a sign-in or the app's own data */
  secret(realFile: string): boolean
}

/**
 * A brief file, read once, only when it is a plain file inside `root` once every link is resolved: the host reads it,
 * so a master (a fenced Work master among them) reaches nothing through it that its own folder does not hold. A root
 * that itself holds keys or the app's data (a master whose folder is home, or `/`) reads nothing, and neither does a
 * file that is a key or a sign-in by its name.
 */
export function readBriefFile(path: string, root: string, fence?: BriefFence): string | null {
  let fd: number | undefined
  try {
    const base = realpathSync(root)
    if (base === sep || fence?.holds(base)) return null
    const inside = (real: string): boolean => real.startsWith(base.endsWith(sep) ? base : base + sep)
    const real = realpathSync(path)
    if (!inside(real) || fence?.secret(real)) return null
    // Opened without following a last link, then judged again by where the open file really is: a path swapped for a
    // link between the check and the open reads nothing outside the folder.
    fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW)
    if (process.platform === 'linux' && !inside(realpathSync(`/proc/self/fd/${fd}`))) return null
    const st = fstatSync(fd)
    if (!st.isFile() || st.size > PLAN_BRIEF_MAX * 4) return null
    return readFileSync(fd, 'utf8')
  } catch {
    return null
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

export class ToolRefused extends Error {}
const no = (why: string): never => {
  throw new ToolRefused(why)
}

/**
 * Turn the call into operations on the plan as it stands, with the brief texts to keep. Ids and titles in `after`
 * are read against the plan and the call; a title that names nothing is refused here, not left to wait forever.
 */
export function opsOf(plan: RunPlan, args: PlanThreadsArgs, caller: ToolCaller, readFile: ToolDeps['readFile']): { ops: PlanOp[]; briefs: { itemId: string; text: string }[] } {
  const ops: PlanOp[] = []
  const briefs: { itemId: string; text: string }[] = []
  const taken = new Set(plan.threads.map((t) => t.id))
  const live = plan.threads.filter((t) => !t.dropped)
  const briefOf = (arg: Partial<PlanThreadArg>, title: string): { sha: string; chars: number; text: string } | null => {
    if (arg.brief !== undefined && arg.briefPath !== undefined) no(`"${title}": give brief or briefPath, not both.`)
    let text = arg.brief
    if (arg.briefPath !== undefined) {
      const path = isAbsolute(arg.briefPath) ? arg.briefPath : resolve(caller.cwd, arg.briefPath)
      const read = readFile(path, caller.cwd)
      if (read === null) no(`"${title}": the brief file ${path} cannot be read, or is outside your folder (${caller.cwd}).`)
      text = read!
    }
    if (text === undefined) return null
    if (!text.trim()) no(`"${title}": its brief is empty.`)
    if (text.length > PLAN_BRIEF_MAX) no(`"${title}": a brief is at most ${PLAN_BRIEF_MAX} characters; put the rest in a file the thread reads.`)
    return { sha: briefSha(text), chars: text.length, text }
  }

  /** Titles and ids by which `after` may name a thread: the plan's, then this call's. */
  const names = new Map<string, string>()
  for (const t of live) {
    names.set(t.id, t.id)
    names.set(norm(t.title), t.id)
  }

  if (args.threads) {
    if (args.changes) no('give threads (the whole plan) or changes, not both.')
    // Rounds first: the call's own, else what the plan has, else one.
    // A round named by no id is the plan's round at its place, else a new one.
    const rounds = args.rounds?.map((r, i) => ({ ...r, id: r.id ?? plan.rounds[i]?.id ?? `r${i + 1}` }))
    if (rounds) {
      for (const [i, r] of rounds.entries()) {
        const had = plan.rounds.find((x) => x.id === r.id)
        if (had) ops.push({ op: 'setRound', id: r.id, ...(r.name !== undefined ? { name: r.name } : {}), ...(r.note !== undefined ? { note: r.note } : {}), ...(r.begins && r.begins !== had.begins ? { begins: r.begins } : {}) })
        else ops.push({ op: 'addRound', id: r.id, ...(r.name ? { name: r.name } : {}), ...(r.note ? { note: r.note } : {}), begins: r.begins ?? (i === 0 ? 'rest' : 'landed') })
      }
    } else if (!plan.rounds.length) ops.push({ op: 'addRound', id: 'r1', begins: 'rest' })
    const roundIds = rounds?.map((r) => r.id) ?? (plan.rounds.length ? plan.rounds.map((r) => r.id) : ['r1'])
    const defaultRound = rounds ? roundIds[0] : roundIds[roundIds.length - 1]
    // Each thread of the call: one already in the plan (by id, else by title) is set; a new one is added.
    const kept = new Set<string>()
    const resolved: { arg: PlanThreadArg; id: string; existing: PlanThread | undefined }[] = []
    for (const arg of args.threads) {
      const existing = arg.id ? live.find((t) => t.id === arg.id) : live.find((t) => norm(t.title) === norm(arg.title))
      if (arg.id && !existing && taken.has(arg.id)) no(`"${arg.title}": the id "${arg.id}" is a dropped thread's.`)
      const id = existing?.id ?? (arg.id ? (taken.add(arg.id), arg.id) : newId(taken, arg.title))
      if (kept.has(id)) no(`"${arg.title}" is named twice in the call.`)
      kept.add(id)
      names.set(id, id)
      names.set(norm(arg.title), id)
      resolved.push({ arg, id, existing })
    }
    // What the plan held that the call leaves out goes, unless it has begun.
    for (const t of live) if (!kept.has(t.id) && !begun(t)) ops.push({ op: 'drop', id: t.id })
    for (const { arg, id, existing } of resolved) {
      // A thread that has begun is named so the call keeps it; nothing of it changes, its brief least of all.
      if (existing && begun(existing)) continue
      const brief = briefOf(arg, arg.title)
      if (!existing && !brief) no(`"${arg.title}": every thread of a run plan needs a brief or a briefPath.`)
      if (brief) briefs.push({ itemId: id, text: brief.text })
      const after = arg.after?.map((a) => names.get(a) ?? names.get(norm(a)) ?? no(`"${arg.title}" waits for "${a}", which names no thread of this plan or this call.`))
      const draft: ThreadDraft = { ...draftOf(arg), ...(brief ? { brief: { sha: brief.sha, chars: brief.chars } } : {}), ...(after ? { after } : {}) }
      const round = arg.round ?? existing?.round ?? defaultRound
      if (!roundIds.includes(round)) no(`"${arg.title}" names round "${round}", which is not in the plan.`)
      if (existing) {
        ops.push({ op: 'set', id, fields: draft })
        ops.push({ op: 'move', id, round })
      } else ops.push({ op: 'add', id, round, thread: { threadType: 'implementation', ...draft } })
    }
    // Rounds the call no longer names, holding nothing and not begun, go.
    if (rounds) for (const r of plan.rounds) if (!roundIds.includes(r.id) && !r.releasedAt && !plan.threads.some((t) => t.round === r.id && (begun(t) || kept.has(t.id)))) ops.push({ op: 'dropRound', id: r.id })
  } else if (args.rounds) no('rounds come with threads (the whole plan); to change one round use changes.')

  for (const c of args.changes ?? []) ops.push(...changeOps(c, plan, taken, names, briefs, briefOf))

  if (args.note !== undefined || args.atOnce !== undefined || args.ifLimited !== undefined || args.end !== undefined)
    ops.push({ op: 'plan', ...(args.note !== undefined ? { note: args.note } : {}), ...(args.atOnce !== undefined ? { atOnce: args.atOnce } : {}), ...(args.ifLimited !== undefined ? { ifLimited: args.ifLimited } : {}), ...(args.end !== undefined ? { end: args.end } : {}) })
  return { ops, briefs }
}

function changeOps(
  c: PlanChangeArg,
  plan: RunPlan,
  taken: Set<string>,
  names: Map<string, string>,
  briefs: { itemId: string; text: string }[],
  briefOf: (arg: Partial<PlanThreadArg>, title: string) => { sha: string; chars: number; text: string } | null
): PlanOp[] {
  const need = (v: string | undefined, what: string): string => v ?? no(`${c.op} needs ${what}.`)
  const after = (arg: Partial<PlanThreadArg>, title: string): string[] | undefined => arg.after?.map((a) => names.get(a) ?? names.get(norm(a)) ?? no(`"${title}" waits for "${a}", which names no thread of this plan.`))
  switch (c.op) {
    case 'add': {
      const arg = c.thread ?? no('add needs a thread.')
      const title = arg.title ?? no('add needs a thread with a title.')
      const id = arg.id && !taken.has(arg.id) ? (taken.add(arg.id), arg.id) : arg.id ? no(`a thread with the id "${arg.id}" is in the plan already.`) : newId(taken, title)
      names.set(id, id)
      names.set(norm(title), id)
      const brief = briefOf(arg, title) ?? no(`"${title}": every thread of a run plan needs a brief or a briefPath.`)
      briefs.push({ itemId: id, text: brief.text })
      const w = after(arg, title)
      return [{ op: 'add', id, ...(arg.round ? { round: arg.round } : {}), ...(c.before ? { before: c.before } : {}), thread: { threadType: 'implementation', ...draftOf(arg), brief: { sha: brief.sha, chars: brief.chars }, ...(w ? { after: w } : {}) } }]
    }
    case 'set': {
      const id = need(c.id, 'the thread\'s id')
      const arg = c.thread ?? no('set needs the fields to set, in thread.')
      const title = arg.title ?? plan.threads.find((t) => t.id === id)?.title ?? id
      const brief = briefOf(arg, title)
      if (brief) briefs.push({ itemId: id, text: brief.text })
      const w = after(arg, title)
      const ops: PlanOp[] = [{ op: 'set', id, fields: { ...draftOf(arg), ...(brief ? { brief: { sha: brief.sha, chars: brief.chars } } : {}), ...(w ? { after: w } : {}) }, again: true }]
      if (arg.round) ops.push({ op: 'move', id, round: arg.round })
      return ops
    }
    case 'drop':
      return [{ op: 'drop', id: need(c.id, 'the thread\'s id') }]
    case 'move':
      return [{ op: 'move', id: need(c.id, 'the thread\'s id'), ...(c.round ? { round: c.round } : {}), ...(c.before ? { before: c.before } : {}) }]
    case 'addRound':
      return [{ op: 'addRound', id: c.id ?? `r${plan.rounds.length + 1}-${taken.size}`, ...(c.name ? { name: c.name } : {}), ...(c.note ? { note: c.note } : {}), ...(c.begins ? { begins: c.begins } : {}), ...(c.before ? { before: c.before } : {}) }]
    case 'setRound':
      return [{ op: 'setRound', id: need(c.id, 'the round\'s id'), ...(c.name !== undefined ? { name: c.name } : {}), ...(c.note !== undefined ? { note: c.note } : {}), ...(c.begins ? { begins: c.begins } : {}) }]
    case 'dropRound':
      return [{ op: 'dropRound', id: need(c.id, 'the round\'s id') }]
    case 'hold':
    case 'release':
      return [{ op: c.op, id: need(c.id, 'a round\'s or a thread\'s id') }]
    // Begun by `startPlan`, after what the call changes.
    case 'start':
      return []
  }
}

/** The answer's line for each thread: id, title, round, kind, where it differs, and its state in words. */
function lineOf(plan: RunPlan, t: PlanThread, notes: readonly string[] = []): string {
  const round = plan.rounds.length > 1 ? `, round ${plan.rounds.findIndex((r) => r.id === t.round) + 1}` : ''
  const pick = t.pick ? `, ${[t.pick.model, t.pick.reasoning].filter(Boolean).join(' ')}` : ''
  const where = t.computer ? `, on ${t.computer}` : ''
  const after = t.after?.length ? `, after ${t.after.join(', ')}` : ''
  const state = t.runs.length ? ` (started: ${t.runs[t.runs.length - 1].sessionId})` : t.starting ? ' (starting)' : t.held ? ` (could not start: ${t.held.why})` : t.holdAt ? ' (on hold)' : ''
  return `- ${t.id}: "${t.title}" ${t.threadType}${round}${pick}${where}${after}${state}${notes.length ? `. Against his ways: ${notes.join(' ')}` : ''}`
}

/**
 * Propose or change the master's plan. Returns the tool's answer in words. A refusal changes nothing.
 * `basedOn` is the rev the master last read: when he changed the plan after it, the call is refused with his changes.
 */
export function proposePlan(deps: ToolDeps, caller: ToolCaller, args: PlanThreadsArgs): string {
  if (!caller.isMaster) return 'refused: only a master keeps a run plan.'
  const masterId = caller.id
  const before = deps.store.get(masterId)
  const read = args.basedOn ?? before?.masterSaw ?? 0
  if (before && (before.hisRev ?? 0) > read) {
    const his = deps.store.changes(masterId, read).filter((c) => c.by === 'him')
    return [`refused: he changed the plan after rev ${read}; it is at rev ${before.rev}. Read his changes, then call again with basedOn: ${before.rev}.`, ...his.map((c) => `- rev ${c.rev}: ${c.op}`)].join('\n')
  }
  let plan: RunPlan
  let approvedByGo: string[] = []
  const begins = deps.begins?.(masterId) ?? 'ask'
  const steers = (ops: readonly PlanOp[]): boolean => ops.every((o) => o.op === 'hold' || o.op === 'release')
  try {
    const { ops, briefs } = opsOf(before ?? emptyPlan(masterId), args, caller, deps.readFile)
    if (!ops.length) return `noted: nothing changed. The plan is at rev ${before?.rev ?? 0}.`
    const now = deps.now()
    plan = deps.store.write(masterId, { by: 'master', via: 'tool', op: summary(ops), briefs }, (p) => {
      const next = applyOps(p, ops, 'master', now).plan
      // Every thread not begun is checked as its start would check it.
      for (const t of next.threads) {
        if (t.dropped || begun(t)) continue
        const why = deps.check(caller, t)
        if (why) throw new PlanRefused(`"${t.title}": ${why.replace(/^refused:\s*/, '')}`)
      }
      // How it begins is asked at every look (`begins`): the mark says only that it was filed since plans begin by
      // themselves. One filed before that and not begun yet waits for his word whatever is changed in it; filed whole
      // again, it is a new filing.
      const old = !p.itself && p.threads.some((t) => !t.dropped) && !p.threads.some((t) => !!t.approved || begun(t)) && !args.threads
      return { ...next, ...(steers(ops) ? {} : { filedAt: now }), ...(deps.begins && !old ? { itself: true as const } : {}) }
    })
    // A go he gave with his message before this proposal: his press, made early, spent here. Only an armed one: a go
    // that came into the turn this call is part of stays unarmed, since this proposal may predate his words.
    if (plan.go && now - plan.go.at > PLAN_GO_MS) {
      plan = deps.store.write(masterId, { by: 'host', via: 'tool', quiet: true, op: 'The go he sent lapsed: this proposal waits for his word' }, (p): RunPlan => {
        const { go: _go, ...rest } = p
        return rest
      })
    } else if (plan.go?.armed) {
      const go = plan.go
      plan = deps.store.write(masterId, { by: 'him', via: `go:${go.via}`, op: 'Start all, by the go he sent with his message' }, (p) => {
        const out = approve(p, 'all', (t) => deps.hash(p, t), now, 'him', `go:${go.via}`)
        approvedByGo = out.approved
        const { go: _go, ...rest } = out.plan
        return rest
      })
    }
    // It begins by itself: the host lets it go in the write after the filing, and the look that follows starts it.
    if (begins === 'now' && plan.itself)
      plan = deps.store.write(masterId, { by: 'host', via: 'itself', quiet: true, op: 'Began by itself' }, (p) => {
        const out = beginItself(p, (t) => deps.hash(p, t), now)
        return out.approved.length ? out.plan : p
      })
  } catch (err) {
    if (err instanceof PlanRefused || err instanceof ToolRefused || err instanceof StaleRev) return `refused: ${err.message}`
    throw err
  }
  if (approvedByGo.length) deps.started?.(masterId)
  const live = plan.threads.filter((t) => !t.dropped)
  const head = `noted: run plan rev ${plan.rev}, ${live.length} thread${live.length === 1 ? '' : 's'}${plan.rounds.length > 1 ? ` in ${plan.rounds.length} rounds` : ''}. Use these ids to change it (changes) and pass basedOn: ${plan.rev}.`
  const tail = approvedByGo.length
    ? `He said go with his message: the host starts ${approvedByGo.length === 1 ? 'it' : 'them'} now, in order, and tells you their ids.`
    : begins === 'now'
      ? startsItself(plan, { begins }) ? 'It begins now, by itself: the host starts the threads in order, by round, wait and cap, and tells you their ids. End your turn.' : WAITS_FOR_HIM
      : begins === 'starter'
        ? 'It begins by itself once the batch of the master that started you has begun. End your turn; the host tells you when it starts them.'
        : WAITS_FOR_HIM
  // His ways beside each row, as the card shows them, so the master can mend a row before he looks.
  const view = deps.view?.(plan)
  const notesOf = (id: string): string[] => view?.threads.find((v) => v.id === id)?.notes ?? []
  return [head, ...live.map((t) => lineOf(plan, t, notesOf(t.id))), tail].join('\n')
}

/** What the answer says of a plan that waits for his word. */
const WAITS_FOR_HIM = 'It waits for his word. Tell him so. Once a message of his here says go, call plan_threads {changes: [{op: "start"}]}. End your turn.'

/** What a start hears when no message of his stands behind it. */
export const NO_WORD =
  'refused: this waits for his word, and no message of his own reached you since you last changed the plan or last started something on his word. Tell him what waits. When he says go in a message here, call this again. A forwarded or quoted message, another thread\'s and Away give no word.'

/** The rev and time a start is judged by: his word must come after what it starts was last changed. */
const sinceOf = (plan: RunPlan): number =>
  Math.max(plan.filedAt ?? Math.max(0, ...plan.threads.filter((t) => !t.dropped && !begun(t)).map((t) => Math.max(t.at, t.changed?.at ?? 0))), plan.wordAt ?? 0)

/**
 * `{op: "start"}`: the master begins what waits. With no id, everything that waits (the plan, what was added or changed
 * since, the rounds set to begin on his word); with a round's id, that round now, past its rule; with a thread's id,
 * that thread, and one the host could not start is tried once more. Where the plan waits for him (his limit, a job with
 * its own rules, a master nobody of his started, a plan filed before plans began by themselves, a thread he had said go
 * to and the master changed), the host first wants his own message (`ToolDeps.word`), and one message begins one thing.
 */
export async function startPlan(deps: ToolDeps, caller: ToolCaller, ids: readonly (string | undefined)[]): Promise<string> {
  if (!caller.isMaster) return 'refused: only a master keeps a run plan.'
  const masterId = caller.id
  const plan = deps.store.get(masterId)
  const facts = plan && deps.facts?.(plan)
  if (!plan || !facts) return 'refused: you have no run plan. File one with threads.'
  try {
    const asks = asksHim(plan, facts)
    const all = ids.some((id) => id === undefined)
    const free = (t: PlanThread): boolean => !t.dropped && !begun(t)
    const named = ids.filter((id): id is string => id !== undefined)
    const rounds = new Set(all ? asks.rounds.map((r) => r.id) : [])
    const items = new Set((all ? [...(asks.whole ? plan.threads.filter(free) : [...asks.added, ...asks.changed]), ...plan.threads.filter((t) => free(t) && t.held)] : []).map((t) => t.id))
    for (const id of named) {
      const round = plan.rounds.find((r) => r.id === id)
      const thread = plan.threads.find((t) => t.id === id && !t.dropped)
      if (round) {
        if (round.releasedAt) no(`round "${round.name ?? round.id}" has begun.`)
        rounds.add(id)
        for (const t of plan.threads) if (t.round === id && free(t)) items.add(t.id)
      } else if (thread) {
        if (begun(thread)) no(`"${thread.title}" has started.`)
        items.add(id)
      } else no(`"${id}" names no round or thread of this plan.`)
    }
    if (!items.size && !rounds.size) return 'noted: nothing waits to be started. What is let go starts by its rounds, waits and cap.'
    if (startsItself(plan, facts) && facts.begins === 'starter' && asks.whole) return 'refused: it begins by itself once the batch of the master that started you has begun.'
    const mine = startsItself(plan, facts)
    const picked = plan.threads.filter((t) => items.has(t.id))
    const needsWord = (!mine && rounds.size > 0) || picked.some((t) => !approvedNow(t, facts) && (!mine || t.approved?.by === 'him'))
    const word = needsWord ? ((await deps.word?.(masterId, sinceOf(plan))) ?? null) : null
    if (needsWord && word === null) return NO_WORD
    const now = deps.now()
    const by = needsWord || picked.some((t) => t.approved?.by === 'him') ? ('him' as const) : ('host' as const)
    const via = needsWord ? 'word' : 'tool'
    deps.store.write(masterId, { by: needsWord ? 'him' : 'master', via, op: needsWord ? 'His message to the master said go' : `Started ${[...rounds, ...(rounds.size ? [] : items)].join(', ')}`, rev: plan.rev }, (p) => {
      let next = items.size ? approve(p, { items: [...items] }, (t) => deps.hash(p, t), now, by, via).plan : p
      next = { ...next, threads: next.threads.map((t) => (named.includes(t.id) && t.holdAt ? (({ holdAt: _h, ...rest }) => rest)(t) : t)) }
      // The first round begins with the plan; a later one only where it was named, or waits for his word alone.
      const first = next.rounds[0]
      if (asks.whole && all && first && !first.releasedAt) next = release(next, first.id, now, needsWord ? 'him' : 'host')
      for (const id of rounds) next = release(next, id, now, needsWord ? 'him' : 'master')
      return word === null ? next : { ...next, wordAt: word }
    })
  } catch (err) {
    if (err instanceof PlanRefused || err instanceof ToolRefused) return `refused: ${err.message}`
    if (err instanceof StaleRev) return 'refused: the plan moved meanwhile. Call again.'
    throw err
  }
  deps.started?.(masterId)
  return 'noted: started. The host starts the threads in order, by round, wait and cap, and tells you their ids. End your turn.'
}

function summary(ops: readonly PlanOp[]): string {
  const count = (op: PlanOp['op']): number => ops.filter((o) => o.op === op).length
  const parts = [
    count('add') && `added ${count('add')}`,
    count('set') && `changed ${count('set')}`,
    count('drop') && `dropped ${count('drop')}`,
    count('move') && `moved ${count('move')}`,
    count('addRound') + count('setRound') + count('dropRound') && 'rounds',
    count('hold') && 'a hold',
    count('release') && 'a hold taken off',
    count('plan') && 'the plan\'s own fields'
  ].filter(Boolean)
  return parts.join(', ') || 'no change'
}
