import { approve, begun, type RunPlan, type StartScope } from '@shared/runPlan'
import type { PlanThreadsArgs, RunPlanBrief, RunPlanPress, RunPlanPush, RunPlanResult } from '@shared/contract-runplan'
import { RunPlanRunner, type RunnerDeps } from './runner'
import { RunPlanStore, StaleRev } from './store'
import { proposePlan, type ToolCaller, type ToolDeps } from './tool'

export { RunPlanStore } from './store'
export { isRunPlanCall } from './tool'

/**
 * The run plans of this host as one service (docs/agents/run-plan.md): the store, the runner, the master's tool and
 * his presses. server/index.ts makes one at boot and wires it; apptools.ts and the bridge reach `propose`.
 *
 * Every method that decides in his name (`start`, `release`, `hold`, `goCheck`, `go`) is called only after his press passed
 * (server/hisPress.ts). `heardHim` is called for a row the host stamped as his. Nothing a thread can call reaches them.
 */
export class RunPlans {
  readonly runner: RunPlanRunner
  private pushListeners = new Set<(push: RunPlanPush) => void>()

  constructor(
    readonly store: RunPlanStore,
    private readonly deps: Omit<RunnerDeps, 'store' | 'changed'> & Pick<ToolDeps, 'check' | 'readFile'>
  ) {
    this.runner = new RunPlanRunner({ ...deps, store, changed: (id) => this.push(id) })
    store.digest = (plan) => this.runner.digest(plan)
    store.onChange((plan) => this.push(plan.masterId, plan))
  }

  onPush(listener: (push: RunPlanPush) => void): () => void {
    this.pushListeners.add(listener)
    return () => this.pushListeners.delete(listener)
  }

  private push(masterId: string, plan = this.store.get(masterId)): void {
    if (!plan) return
    const view = this.runner.view(plan)
    for (const l of this.pushListeners) l({ push: 'run-plan', masterId, rev: plan.rev, seq: plan.seq, state: view.state, toApprove: view.toApprove })
  }

  get(masterId: string, since?: number): RunPlanResult {
    // What he reads is what the rev names: a recipe that moved under the plan moves the rev before the answer.
    if (this.store.has(masterId)) this.runner.sync(masterId)
    const plan = this.store.get(masterId)
    return { plan, view: plan ? this.runner.view(plan) : null, changes: plan ? this.store.changes(masterId, since ?? 0) : [], ...(this.deps.begins ? { begins: this.deps.begins(masterId) } : {}) }
  }

  brief(masterId: string, itemId: string): RunPlanBrief {
    return this.store.brief(masterId, itemId)
  }

  /** Whether a master's batch has begun, for a master it started: a thread of its plan let go or started, or no plan at all. */
  begun(masterId: string): boolean {
    const plan = this.store.has(masterId) ? this.store.get(masterId) : null
    return !plan?.threads.length || plan.threads.some((t) => !!t.approved || begun(t))
  }

  /** `plan_threads` in its run plan form, as the master. */
  propose(caller: ToolCaller, args: PlanThreadsArgs): string {
    const out = proposePlan(
      {
        store: this.store,
        now: this.deps.now,
        check: this.deps.check,
        readFile: this.deps.readFile,
        hash: (plan, t) => this.runner.facts(plan.masterId, plan).hash(t),
        ...(this.deps.begins ? { begins: (id: string) => this.deps.begins!(id) } : {}),
        started: (id) => void this.runner.tick(id),
        view: (plan) => this.runner.view(plan)
      },
      caller,
      args
    )
    // A proposal changes what waits for him: the look after it shows the plan's one line under Needs you.
    void this.runner.tick(caller.id)
    return out
  }

  /** His Start. */
  start(masterId: string, rev: number, scope: StartScope, via: string): RunPlanPress {
    const { approved } = this.runner.start(masterId, rev, scope, via)
    return { ...this.get(masterId), approved }
  }

  /** His press on a later round. */
  release(masterId: string, rev: number, round: string, via: string): RunPlanPress {
    this.runner.release(masterId, rev, round, via)
    return { ...this.get(masterId), approved: [] }
  }

  /** His Hold on a round that has not begun, or his Hold taken off. */
  hold(masterId: string, rev: number, round: string, on: boolean, via: string): RunPlanPress {
    this.runner.hold(masterId, rev, round, on, via)
    return { ...this.get(masterId), approved: [] }
  }

  private waiting(masterId: string, plan: RunPlan): boolean {
    const facts = this.runner.facts(masterId, plan)
    return plan.threads.some((t) => !t.dropped && !begun(t) && (!t.approved || !!t.changed || !!t.held || facts.hash(t) !== t.approved.hash))
  }

  /**
   * Before his message with "go" is sent (`runPlan.sendGo`): the plan he saw must be the plan that is. Throws
   * `moved:` when it is not, and then nothing is sent.
   */
  goCheck(masterId: string, rev?: number): void {
    this.runner.sync(masterId)
    const plan = this.store.get(masterId)
    if (plan && rev !== undefined && rev !== plan.rev) throw new StaleRev(plan.rev)
  }

  /**
   * His own message to a master went with "go" on and is stored (server/index.ts calls this from the registry's
   * note of his row, so a go never stands without his message). A plan that waits for his Start is started now, as
   * Start all on the rev he saw. With nothing waiting, the go is kept for the master's next proposal, which it
   * approves and spends (runPlan/tool.ts), for an hour (`PLAN_GO_MS`). A go that came into a turn already running
   * (`midTurn`) is kept unarmed: that turn's proposal may predate his words (`rested` arms or drops it).
   * Returns the threads it approved now.
   */
  go(masterId: string, via: string, how: { rev?: number; midTurn?: boolean } = {}): string[] {
    this.runner.sync(masterId)
    const plan = this.store.get(masterId)
    if (plan && this.waiting(masterId, plan)) {
      // He named no rev, or the rev that is: a plan that moved between the check and his row starts nothing.
      if (how.rev !== undefined && how.rev !== plan.rev) return []
      let approved: string[] = []
      this.store.write(masterId, { by: 'him', via: `go:${via}`, op: 'Start all, by the go he sent with his message' }, (p) => {
        const out = approve(p, 'all', (t) => this.runner.facts(masterId, p).hash(t), this.deps.now(), 'him', `go:${via}`)
        approved = out.approved
        const { go: _go, ...rest } = out.plan
        return rest
      })
      void this.runner.tick(masterId)
      return approved
    }
    this.store.write(masterId, { by: 'him', via: `go:${via}`, quiet: true, op: how.midTurn ? 'He sent go into a running turn: a proposal after that turn starts without a press' : 'He sent go with his message: the next proposal starts without a press' }, (p) => ({
      ...p,
      go: { at: this.deps.now(), via, armed: !how.midTurn }
    }))
    return []
  }

  /**
   * The master came to rest. A go that came into the turn just ended is armed for the next one, unless that turn
   * proposed something: then the plan waits for his Start as any other, and the go is gone.
   */
  rested(masterId: string): void {
    if (!this.store.has(masterId)) return
    const plan = this.store.get(masterId)
    if (!plan?.go || plan.go.armed) return
    const proposed = this.waiting(masterId, plan)
    this.store.write(masterId, { by: 'host', via: 'runner', quiet: true, op: proposed ? 'The turn his go came into proposed already: the plan waits for his Start' : 'The go he sent is ready for the next proposal' }, (p): RunPlan => {
      const { go, ...rest } = p
      return proposed || !go ? rest : { ...rest, go: { ...go, armed: true } }
    })
  }

  /** His own message reached a master without "go": a go he gave before and the master has not spent is taken back. */
  heardHim(masterId: string, via: string): void {
    if (!this.store.has(masterId) || !this.store.get(masterId)?.go) return
    this.store.write(masterId, { by: 'him', via, quiet: true, op: 'His next message took the go back' }, (p): RunPlan => {
      const { go: _go, ...rest } = p
      return rest
    })
  }

  /** A master is gone for good: its plan, briefs and log go with it. */
  forget(masterId: string): void {
    if (this.store.has(masterId)) this.store.forget(masterId)
  }
}

let current: RunPlans | null = null
/** This host's run plans, once server/index.ts has made them; null before, and in a test that makes none. */
export const runPlans = (): RunPlans | null => current
export function setRunPlans(plans: RunPlans | null): void {
  current = plans
}
