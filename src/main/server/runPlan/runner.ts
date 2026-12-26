import { createHash } from 'node:crypto'
import { nanoid } from 'nanoid'
import {
  approve,
  beginItself,
  begun,
  contentOf,
  dueItems,
  hold,
  stuckOn,
  tiesOf,
  waitLineOf,
  planDigest,
  release,
  roundsToRelease,
  viewOf,
  type JoinedThread,
  type PlanFacts,
  type PlanRun,
  type PlanThread,
  type PlanView,
  type ReviewBar,
  type RunFact,
  type RunPlan,
  type StartScope
} from '@shared/runPlan'
import type { RolePick } from '@shared/standingRules'
import type { RunPlanStore } from './store'

/**
 * The host's own start of a plan's threads (docs/agents/run-plan.md "Start"). On each event that could matter (his
 * press, a batch thread's state, a landing, a far thread's state, a boot) the host asks `tick(masterId)`: it lets go
 * the rounds whose rule is met, then starts each thread `dueItems` names, one at a time, in the plan's order, through
 * the same path a master's own `app_start_thread` takes (`deps.start`), as the master.
 *
 * **One start per thread, across a crash.** Before a start the runner writes the session's id into the plan
 * (`starting`); the session is made under that id (a local thread's row id, a far thread's `childId`). After the start
 * it writes the run. A boot (`reconcile`) reads each `starting` left behind: a session under that id with its brief
 * stored (or a far record under it) is the run; none means the start never happened, and the thread is due again
 * under a new id. A start whose id the path cannot name (a start across a workspace link, a linked task) is left
 * held for his look rather than started twice. Ticks of one master never overlap.
 */

export interface StartOutcome {
  /** started, or kept by its far host under this id (an answer that never came is still the batch's) */
  sessionId?: string
  host?: string
  pick?: RolePick
  /** a refusal in words: nothing started */
  refused?: string
}

export interface RunnerDeps {
  store: RunPlanStore
  now(): number
  /** the model a thread starts on as things stand: its own pick, else its role's recipe row; null when none names one */
  pickOf(masterId: string, thread: PlanThread): RolePick | null
  /** where a session that ran a plan thread stands; undefined when the host knows nothing of it. Asked once for each
   *  judgment of a plan (`facts`, `joined`), so the host reads what all its runs share once: never kept past a start */
  runFacts(masterId: string): (run: Pick<PlanRun, 'sessionId' | 'host'>) => RunFact | undefined
  /** every root thread of the master's batch, here and on other computers, archived ones too; absent: none are read */
  members?(masterId: string): JoinedThread[]
  /** the batch has ended */
  ended(masterId: string): boolean
  /** how a plan of this master begins (work/scope.ts `planBegins`, his `askPlan`); absent: it waits for his word */
  begins?(masterId: string): 'now' | 'starter' | 'ask'
  /** whether the master can start threads now: it exists here, is a master, and is not archived */
  masterHere(masterId: string): boolean
  /**
   * Start one thread as the master, under `sessionId` where the path can take a named id (`named: false` when it
   * cannot). Never throws for a refusal: it answers it.
   */
  start(masterId: string, thread: PlanThread, brief: string, sessionId: string, pick?: RolePick): Promise<StartOutcome>
  /** whether a model is out on every account now (accounts.ts `opensRead`): the plan's "If a model is out, use …" then applies */
  out?(pick: RolePick): boolean
  /** whether the path names the thread's id itself: false for a start across a link or a linked task */
  names(thread: PlanThread): boolean
  /** a start under `sessionId` happened: the local row with its brief stored, or a far record under that id */
  startedAs(masterId: string, sessionId: string, host: string): { host: string } | null
  /** the batch's review bar as its standing rules give it now; null when the host has none */
  barOf(masterId: string): ReviewBar | null
  /** a host line into the master (whisper: read at its next turn) */
  tell(masterId: string, line: string): void
  /** a host line that starts a turn of the master when it is at rest: a start it must fix, never left for a turn nobody starts */
  wake(masterId: string, line: string): void
  /** the one Needs you the host shows him on the master for its plan, or null to end it */
  need(masterId: string, need: { title: string; detail?: string } | null): void
  /** the plan or how it reads moved */
  changed?(masterId: string): void
  /** one line in the host's log */
  log?(line: string): void
}

const sha = (text: string): string => createHash('sha256').update(text).digest('hex')

export class RunPlanRunner {
  private chains = new Map<string, Promise<void>>()
  /** a look asked for and not yet begun, by master */
  private queued = new Map<string, Promise<void>>()
  private held = true

  constructor(private readonly deps: RunnerDeps) {}

  /** What failed of each master's look, as last logged. */
  private failing = new Map<string, string>()

  /**
   * One part of a look at a plan. A failure stops nothing else and is said in the host's log, once until the plan
   * changes, another failure comes, or that part succeeds: a thread that never starts must leave a word of why.
   */
  async part(masterId: string, what: 'look' | 'card', run: () => unknown): Promise<void> {
    const at = `${what} ${masterId}`
    try {
      await run()
      this.failing.delete(at)
    } catch (err) {
      const why = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 300)
      const said = `${this.revOf(masterId)}|${why}`
      if (this.failing.get(at) === said) return
      this.failing.set(at, said)
      this.deps.log?.(`[run-plan] the ${what === 'look' ? 'look at the plan' : "plan's card"} of master ${masterId} failed: ${why}`)
    }
  }

  private revOf(masterId: string): number | undefined {
    try {
      return this.deps.store.get(masterId)?.rev
    } catch {
      return undefined
    }
  }

  /** The facts the pure rules read, for one master. */
  facts(masterId: string, plan: RunPlan): PlanFacts {
    const bar = this.deps.barOf(masterId)
    return {
      run: this.deps.runFacts(masterId),
      hash: (t) => sha(contentOf(plan, t, this.deps.pickOf(masterId, t), bar)),
      ended: this.deps.ended(masterId),
      ...(this.deps.begins ? { begins: this.deps.begins(masterId) } : {})
    }
  }

  view(plan: RunPlan): PlanView {
    return viewOf(plan, this.facts(plan.masterId, plan), (t) => this.deps.pickOf(plan.masterId, t), this.deps.barOf(plan.masterId))
  }

  /**
   * The batch's threads no row of the plan names, oldest first. A row's thread is known by every id it has had: the
   * session its run started, and the one its work goes on in (moved, or started again elsewhere).
   */
  joined(masterId: string, plan: RunPlan | null = this.deps.store.get(masterId)): JoinedThread[] {
    const members = this.deps.members?.(masterId) ?? []
    if (!members.length) return []
    const known = new Set<string>()
    const factOf = this.deps.runFacts(masterId)
    for (const t of plan?.threads ?? []) {
      if (t.starting?.sessionId) known.add(t.starting.sessionId)
      for (const run of t.runs) {
        known.add(run.sessionId)
        const now = factOf(run)?.sessionId
        if (now) known.add(now)
      }
    }
    return members.filter((m) => !known.has(m.sessionId)).sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
  }

  /** A thread the master started itself under the title of a row still to start (or of one that failed) is that row's run. */
  private tie(masterId: string): void {
    const plan = this.deps.store.get(masterId)
    if (!plan) return
    const ties = tiesOf(plan, this.joined(masterId, plan), this.facts(masterId, plan))
    if (!ties.length) return
    const by = new Map(ties.map((t) => [t.id, t.thread]))
    this.deps.store.write(masterId, { by: 'host', via: 'runner', quiet: true, op: `Its master started ${ties.map((t) => `"${t.thread.title}"`).join(', ')} itself` }, (p) => ({
      ...p,
      threads: p.threads.map((t) => {
        const thread = by.get(t.id)
        if (!thread) return t
        const { held: _h, ...rest } = t
        return { ...rest, runs: [...t.runs, { sessionId: thread.sessionId, host: thread.host, at: thread.at!, by: 'master' as const, tied: 'title' as const, ...(thread.pick ? { pick: thread.pick } : {}) }] }
      })
    }))
  }

  /** What each master was last told its plan is stuck on; '' while it is not. */
  private stuckSaid = new Map<string, string>()

  /**
   * A plan that will not move by itself (`stuckOn`) is said to its master, once for each thing it is stuck on: a line
   * that starts its turn when it came to be stuck while this host watched, and one read at its next turn when it was
   * so already at the first look after a boot, so an update wakes no master of an old batch.
   */
  private stuck(masterId: string): void {
    const plan = this.deps.store.get(masterId)
    const on = plan && !this.deps.ended(masterId) ? stuckOn(plan, this.facts(masterId, plan)) : null
    const key = on ? [...on.waiting, ...on.on].map((t) => t.id).join('|') : ''
    const first = !this.stuckSaid.has(masterId)
    if (this.stuckSaid.get(masterId) === key) return
    this.stuckSaid.set(masterId, key)
    if (!on || !plan) return
    const round = plan.rounds.find((r) => !r.releasedAt)
    const line = `<plan-stuck>\nNothing of your run plan is at work, and ${on.waiting.length === 1 ? 'a thread waits' : `${on.waiting.length} threads wait`} for what will not come by itself: these ended without landing, or failed.\n${on.on.map((t) => `- "${t.title}" (${t.id})`).join('\n')}\nFinish or land them, or go on without them with plan_threads: {changes: [{op: "start", id: "${round?.id ?? on.waiting[0].id}"}]} begins ${round ? 'the next round' : 'it'} now; op drop or move changes what waits.\n</plan-stuck>`
    if (first) this.deps.tell(masterId, line)
    else this.deps.wake(masterId, line)
  }

  /** What the plan would start as things stand, hashed: the store keeps it on the plan at every write. */
  digest(plan: RunPlan): string {
    return sha(planDigest(plan, this.facts(plan.masterId, plan).hash))
  }

  /**
   * A recipe or a review bar that moved under the plan with no write (the master's `batch_rules`, his own rules
   * dialog) moves the rev (store.ts `sync`): before every write of any kind, every read and every look. So the rev he names covers the model
   * and the review each thread would start under, as he read them, and a press on a plan that moved is refused.
   * Answers whether it moved.
   */
  sync(masterId: string): boolean {
    return this.deps.store.sync(masterId)
  }

  /** His press of Start (server/hisPress.ts has passed): approve what he saw, then start what is due. */
  start(masterId: string, rev: number, scope: StartScope, via: string): { plan: RunPlan; approved: string[] } {
    let approved: string[] = []
    // A recipe moved since the rev he read: the rev moves now, and the write below refuses the press as `moved:`.
    this.sync(masterId)
    const plan = this.deps.store.write(masterId, { by: 'him', via, op: `Start ${scope === 'all' ? 'all' : 'round' in scope ? `round ${scope.round}` : `${scope.items.length} thread${scope.items.length === 1 ? '' : 's'}`}`, rev }, (p) => {
      const facts = this.facts(masterId, p)
      const out = approve(p, scope, facts.hash, this.deps.now(), 'him', via)
      approved = out.approved
      return out.plan
    })
    void this.tick(masterId)
    return { plan, approved }
  }

  /** His press on a later round, past its rule. */
  release(masterId: string, rev: number, round: string, via: string): RunPlan {
    this.sync(masterId)
    const plan = this.deps.store.write(masterId, { by: 'him', via, op: `Released round ${round}`, rev }, (p) => release(p, round, this.deps.now(), 'him'))
    void this.tick(masterId)
    return plan
  }

  /** His Hold on a round, or his Hold taken off: a held round begins only by his release. */
  hold(masterId: string, rev: number, round: string, on: boolean, via: string): RunPlan {
    this.sync(masterId)
    const plan = this.deps.store.write(masterId, { by: 'him', via, op: on ? `Held round ${round}` : `Gave round ${round} back to its rule`, rev }, (p) => hold(p, round, on, this.deps.now()))
    void this.tick(masterId)
    return plan
  }

  /** Hold every start until the boot resume is done (as the scheduler is held), then reconcile and look at every plan. */
  holdUntil(until: Promise<unknown>): void {
    this.held = true
    void until.finally(() => {
      this.held = false
      this.reconcile()
      for (const id of this.deps.store.masters()) void this.tick(id)
    })
  }

  /** Let the runner go with no boot to wait for (tests, a host with no resume). */
  open(): void {
    this.held = false
  }

  /**
   * After a restart: every `starting` mark left behind is settled. A session under its id is the run; none, and
   * the thread is due again under a new id; a start whose id the path never named is held for his look.
   */
  reconcile(): void {
    for (const masterId of this.deps.store.masters()) this.settle(masterId, 'boot')
  }

  /**
   * Settle the `starting` marks of one master that no start stands behind: after a restart, and at the head of every
   * look, where none can be in flight (looks of one master never overlap, and a look awaits its starts). So a start
   * whose closing write failed is read from what it left, never made again and never left `starting` for good.
   */
  private settle(masterId: string, via: 'boot' | 'runner'): void {
    const plan = this.deps.store.get(masterId)
    if (!plan?.threads.some((t) => t.starting && !t.runs.length)) return
    const cut: string[] = []
    this.deps.store.write(masterId, { by: 'host', via, quiet: true, op: via === 'boot' ? 'Settled the starts a restart cut' : 'Settled a start that was left open' }, (p) => ({
      ...p,
      threads: p.threads.map((t) => {
        if (!t.starting || t.runs.length) return t
        const { starting, ...rest } = t
        const found = starting.sessionId ? this.deps.startedAs(masterId, starting.sessionId, starting.host) : null
        if (found) return { ...rest, runs: [{ sessionId: starting.sessionId, host: found.host, at: starting.at, by: 'host' as const }] }
        if (!this.deps.names(t)) {
          cut.push(`- "${t.title}" (${t.id})`)
          return { ...rest, held: { why: 'Its start was cut and may have gone through: look at the board before you start it again.', at: this.deps.now() } }
        }
        return rest
      })
    }))
    if (cut.length) this.deps.wake(masterId, `<plan-held>\nThe start of these threads of your run plan was cut and may have gone through. Look at your batch: adopt the thread and drop it from the plan if it is there; else start it by its id (changes, op start).\n${cut.join('\n')}\n</plan-held>`)
  }

  /**
   * Look at one master's plan; returns once that look is done. Looks of one master never overlap, and a look asked
   * for while one waits its turn is that one: it reads the plan as it stands when it begins, which is after the ask.
   */
  tick(masterId: string): Promise<void> {
    const waiting = this.queued.get(masterId)
    if (waiting) return waiting
    const before = this.chains.get(masterId) ?? Promise.resolve()
    const next = before
      .then(() => {
        this.queued.delete(masterId)
        return this.part(masterId, 'look', () => this.look(masterId))
      })
    this.queued.set(masterId, next)
    this.chains.set(masterId, next)
    void next.finally(() => {
      if (this.chains.get(masterId) === next) this.chains.delete(masterId)
    })
    return next
  }

  private async look(masterId: string): Promise<void> {
    if (this.held || !this.deps.masterHere(masterId)) return
    this.settle(masterId, 'runner')
    this.tie(masterId)
    this.sync(masterId)
    let plan = this.deps.store.get(masterId)
    if (!plan) return
    // Filed where plans begin by themselves, and still so now: what it lacks since (its starter's batch has begun, a
    // recipe moved under it) is let go here.
    if (this.itself(plan)) {
      const { approved } = beginItself(plan, this.facts(masterId, plan).hash, this.deps.now())
      if (approved.length) plan = this.deps.store.write(masterId, { by: 'host', via: 'itself', quiet: true, op: 'Began by itself' }, (p) => beginItself(p, this.facts(masterId, p).hash, this.deps.now()).plan)
    }
    // A round passed through (nothing approved in it) frees the next at once, so let go until nothing more is due.
    const rounds: string[] = []
    for (let i = 0; i < plan.rounds.length; i++) {
      const due = roundsToRelease(plan, this.facts(masterId, plan))
      if (!due.length) break
      plan = this.deps.store.write(masterId, { by: 'host', via: 'runner', quiet: true, op: `Released ${due.map((r) => `round ${r}`).join(', ')} by its rule` }, (p) => due.reduce((x, r) => release(x, r, this.deps.now(), 'host'), p))
      rounds.push(...due)
    }
    const started: string[] = []
    const held: string[] = []
    // One at a time, each from the plan as it now stands: a start changes what is due (atOnce, a thread's run).
    for (;;) {
      plan = this.deps.store.get(masterId)!
      const id = dueItems(plan, this.facts(masterId, plan))[0]
      if (!id || this.held) break
      const thread = plan.threads.find((t) => t.id === id)!
      const brief = this.deps.store.brief(masterId, id)
      const named = this.deps.names(thread)
      const sessionId = named ? nanoid(12) : ''
      const at = this.deps.now()
      // The mark goes on disk before the start: a crash after it is settled by `reconcile`.
      this.deps.store.write(masterId, { by: 'host', via: 'runner', quiet: true, op: `Starting "${thread.title}"` }, (p) => ({
        ...p,
        threads: p.threads.map((t) => (t.id === id && !begun(t) ? { ...t, starting: { sessionId, host: t.computer ?? 'here', at } } : t))
      }))
      // His "If a model is out, use …", approved with the plan (`planDigest` covers it): a start on a model out on every
      // account goes on the one he named, unless that one is out too. Nothing else about the thread moves.
      const pick = this.deps.pickOf(masterId, thread)
      const instead = pick && plan.ifLimited && this.deps.out?.(pick) && !this.deps.out(plan.ifLimited) ? plan.ifLimited : undefined
      let out: StartOutcome
      try {
        out = brief ? await this.deps.start(masterId, thread, brief.text, sessionId, instead) : { refused: 'its brief is missing on this host' }
      } catch (err) {
        out = { refused: (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 300) }
      }
      const done = out.sessionId && !out.refused
      this.deps.store.write(masterId, { by: 'host', via: 'runner', quiet: true, op: done ? `Started "${thread.title}" as ${out.sessionId}` : `Could not start "${thread.title}": ${out.refused}` }, (p) => ({
        ...p,
        threads: p.threads.map((t) => {
          if (t.id !== id) return t
          const { starting: _s, ...rest } = t
          if (done) return { ...rest, runs: [...t.runs, { sessionId: out.sessionId!, host: out.host ?? 'here', at, by: 'host' as const, ...(out.pick ? { pick: out.pick } : {}) }] }
          return { ...rest, held: { why: (out.refused ?? 'it did not start').replace(/^refused:\s*/, ''), at } }
        })
      }))
      if (done) started.push(`- "${thread.title}": ${out.sessionId}${out.host && out.host !== 'here' ? ` on ${out.host}` : ''}${instead && pick ? ` (on ${instead.model}: ${pick.model} is out, and his plan names ${instead.model} for that)` : ''}`)
      else held.push(`- "${thread.title}" (${id}): ${(out.refused ?? '').replace(/^refused:\s*/, '')}`)
    }
    if (started.length) this.deps.tell(masterId, `<plan-started>\nThe host started these threads of your run plan; write to them by these ids.\n${started.join('\n')}\n</plan-started>`)
    // A start that could not be made is the master's to fix, and nothing else will start its turn: this line does.
    if (held.length) this.deps.wake(masterId, `<plan-held>\nThese threads of your run plan could not start, and what waits for them waits too. Fix each with plan_threads {changes: [{op: "set", id, thread: {…}}]} or drop it; ${this.itself(this.deps.store.get(masterId)!) ? 'it starts by itself once fixed, and {op: "start", id} tries it once more as it stands' : '{op: "start", id} tries it once more as it stands, and a fixed one waits for his word'}.\n${held.join('\n')}\n</plan-held>`)
    this.needs(masterId)
    this.stuck(masterId)
    if (rounds.length || started.length || held.length) this.deps.changed?.(masterId)
    // A plan of a master under this one waited for this batch to begin: it is looked at now, not at the next poll.
    if (rounds.length || started.length) for (const id of this.deps.store.masters()) if (id !== masterId && this.lets(id)) void this.tick(id)
  }

  /** Whether another master's plan has threads the host would let go now. */
  private lets(masterId: string): boolean {
    const plan = this.deps.store.get(masterId)
    return !!plan && this.itself(plan) && beginItself(plan, this.facts(masterId, plan).hash, this.deps.now()).approved.length > 0
  }

  /** Whether the plan begins by itself: filed so, and still so by his setting and its line now. */
  private itself(plan: RunPlan): boolean {
    return !!plan.itself && this.deps.begins?.(plan.masterId) === 'now'
  }

  /** The need last shown for each master's plan, so the batch is told only when it moves. */
  private shown = new Map<string, string>()

  /**
   * One Needs you on the master while anything of its plan waits for him (`waitLineOf`): a start the host could not
   * make, a plan that waits for his word, an addition or a change since, a round that begins on his word. The card
   * says the same line. It ends when nothing waits: the master starts it, fixes it or drops it. Away gives no word, so
   * under Away it stays, and only what was let go keeps moving.
   */
  needs(masterId: string): void {
    const plan = this.deps.store.get(masterId)
    const need = plan ? waitLineOf(plan, this.facts(masterId, plan)) : null
    const key = need ? `${need.title}|${need.detail}` : ''
    // The first look after a boot says it either way: a need shown before the restart may have ended meanwhile.
    if (this.shown.get(masterId) === key) return
    this.shown.set(masterId, key)
    this.deps.need(masterId, need)
  }
}
