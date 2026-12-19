import { createHash } from 'node:crypto'
import { nanoid } from 'nanoid'
import {
  approve,
  begun,
  contentOf,
  dueItems,
  release,
  roundsToRelease,
  viewOf,
  type PlanFacts,
  type PlanRun,
  type PlanThread,
  type PlanView,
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
  /** where a session that ran a plan thread stands; undefined when the host knows nothing of it */
  runFact(masterId: string, run: Pick<PlanRun, 'sessionId' | 'host'>): RunFact | undefined
  /** the batch has ended */
  ended(masterId: string): boolean
  /** whether the master can start threads now: it exists here, is a master, and is not archived */
  masterHere(masterId: string): boolean
  /**
   * Start one thread as the master, under `sessionId` where the path can take a named id (`named: false` when it
   * cannot). Never throws for a refusal: it answers it.
   */
  start(masterId: string, thread: PlanThread, brief: string, sessionId: string): Promise<StartOutcome>
  /** whether the path names the thread's id itself: false for a start across a link or a linked task */
  names(thread: PlanThread): boolean
  /** a start under `sessionId` happened: the local row with its brief stored, or a far record under that id */
  startedAs(masterId: string, sessionId: string, host: string): { host: string } | null
  /** a host line into the master (whisper: read at its next turn) */
  tell(masterId: string, line: string): void
  /** the plan or how it reads moved */
  changed?(masterId: string): void
}

const sha = (text: string): string => createHash('sha256').update(text).digest('hex')

export class RunPlanRunner {
  private chains = new Map<string, Promise<void>>()
  /** a look asked for and not yet begun, by master */
  private queued = new Map<string, Promise<void>>()
  private held = true

  constructor(private readonly deps: RunnerDeps) {}

  /** The facts the pure rules read, for one master. */
  facts(masterId: string, plan: RunPlan): PlanFacts {
    return {
      run: (run) => this.deps.runFact(masterId, run),
      hash: (t) => sha(contentOf(plan, t, this.deps.pickOf(masterId, t))),
      ended: this.deps.ended(masterId)
    }
  }

  view(plan: RunPlan): PlanView {
    return viewOf(plan, this.facts(plan.masterId, plan), (t) => this.deps.pickOf(plan.masterId, t))
  }

  /** His press of Start (server/hisPress.ts has passed): approve what he saw, then start what is due. */
  start(masterId: string, rev: number, scope: StartScope, via: string): { plan: RunPlan; approved: string[] } {
    let approved: string[] = []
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
    const plan = this.deps.store.write(masterId, { by: 'him', via, op: `Released round ${round}`, rev }, (p) => release(p, round, this.deps.now(), 'him'))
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
    this.deps.store.write(masterId, { by: 'host', via, op: via === 'boot' ? 'Settled the starts a restart cut' : 'Settled a start that was left open' }, (p) => ({
      ...p,
      threads: p.threads.map((t) => {
        if (!t.starting || t.runs.length) return t
        const { starting, ...rest } = t
        const found = starting.sessionId ? this.deps.startedAs(masterId, starting.sessionId, starting.host) : null
        if (found) return { ...rest, runs: [{ sessionId: starting.sessionId, host: found.host, at: starting.at, by: 'host' as const }] }
        if (!this.deps.names(t)) return { ...rest, held: { why: 'Its start was cut and may have gone through: look at the board before you start it again.', at: this.deps.now() } }
        return rest
      })
    }))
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
        return this.look(masterId)
      })
      .catch(() => {})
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
    let plan = this.deps.store.get(masterId)
    if (!plan) return
    const rounds = roundsToRelease(plan, this.facts(masterId, plan))
    if (rounds.length) {
      plan = this.deps.store.write(masterId, { by: 'host', via: 'runner', op: `Released ${rounds.map((r) => `round ${r}`).join(', ')} by its rule` }, (p) => rounds.reduce((x, r) => release(x, r, this.deps.now(), 'host'), p))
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
      this.deps.store.write(masterId, { by: 'host', via: 'runner', op: `Starting "${thread.title}"` }, (p) => ({
        ...p,
        threads: p.threads.map((t) => (t.id === id && !begun(t) ? { ...t, starting: { sessionId, host: t.computer ?? 'here', at } } : t))
      }))
      let out: StartOutcome
      try {
        out = brief ? await this.deps.start(masterId, thread, brief.text, sessionId) : { refused: 'its brief is missing on this host' }
      } catch (err) {
        out = { refused: (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 300) }
      }
      const done = out.sessionId && !out.refused
      this.deps.store.write(masterId, { by: 'host', via: 'runner', op: done ? `Started "${thread.title}" as ${out.sessionId}` : `Could not start "${thread.title}": ${out.refused}` }, (p) => ({
        ...p,
        threads: p.threads.map((t) => {
          if (t.id !== id) return t
          const { starting: _s, ...rest } = t
          if (done) return { ...rest, runs: [...t.runs, { sessionId: out.sessionId!, host: out.host ?? 'here', at, by: 'host' as const, ...(out.pick ? { pick: out.pick } : {}) }] }
          return { ...rest, held: { why: (out.refused ?? 'it did not start').replace(/^refused:\s*/, ''), at } }
        })
      }))
      if (done) started.push(`- "${thread.title}": ${out.sessionId}${out.host && out.host !== 'here' ? ` on ${out.host}` : ''}`)
      else held.push(`- "${thread.title}": ${(out.refused ?? '').replace(/^refused:\s*/, '')}`)
    }
    if (started.length) this.deps.tell(masterId, `<plan-started>\nThe host started these threads of your run plan; write to them by these ids.\n${started.join('\n')}\n</plan-started>`)
    if (held.length) this.deps.tell(masterId, `<plan-held>\nThese threads of your run plan could not start. Fix them with plan_threads; he presses Start again.\n${held.join('\n')}\n</plan-held>`)
    if (rounds.length || started.length || held.length) this.deps.changed?.(masterId)
  }
}
