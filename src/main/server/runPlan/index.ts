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
 * Every method that decides in his name (`start`, `release`, `go`, `heardHim`) is called only after his press passed
 * (server/hisPress.ts). Nothing a thread can call reaches them.
 */
export class RunPlans {
  readonly runner: RunPlanRunner
  private pushListeners = new Set<(push: RunPlanPush) => void>()

  constructor(
    readonly store: RunPlanStore,
    private readonly deps: Omit<RunnerDeps, 'store' | 'changed'> & Pick<ToolDeps, 'check' | 'readFile'>
  ) {
    this.runner = new RunPlanRunner({ ...deps, store, changed: (id) => this.push(id) })
    store.onChange((plan) => this.push(plan.masterId, plan))
  }

  onPush(listener: (push: RunPlanPush) => void): () => void {
    this.pushListeners.add(listener)
    return () => this.pushListeners.delete(listener)
  }

  private push(masterId: string, plan = this.store.get(masterId)): void {
    if (!plan) return
    const view = this.runner.view(plan)
    for (const l of this.pushListeners) l({ push: 'run-plan', masterId, rev: plan.rev, state: view.state, toApprove: view.toApprove })
  }

  get(masterId: string, since?: number): RunPlanResult {
    const plan = this.store.get(masterId)
    return { plan, view: plan ? this.runner.view(plan) : null, changes: plan ? this.store.changes(masterId, since ?? 0) : [] }
  }

  brief(masterId: string, itemId: string): RunPlanBrief {
    return this.store.brief(masterId, itemId)
  }

  /** `plan_threads` in its run plan form, as the master. */
  propose(caller: ToolCaller, args: PlanThreadsArgs): string {
    return proposePlan(
      {
        store: this.store,
        now: this.deps.now,
        check: this.deps.check,
        readFile: this.deps.readFile,
        hash: (plan, t) => this.runner.facts(plan.masterId, plan).hash(t),
        started: (id) => void this.runner.tick(id)
      },
      caller,
      args
    )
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

  /**
   * His own message to a master went with "go" on (the composer's control; `runPlan.sendGo`). A plan that waits
   * for his Start is started now, as Start all on the plan as it stands; with nothing waiting, the go is kept for the
   * master's next proposal, which it approves and spends (runPlan/tool.ts), for an hour (`PLAN_GO_MS`). Returns the
   * threads it approved now.
   */
  go(masterId: string, via: string, rev?: number): string[] {
    const plan = this.store.get(masterId)
    // The plan he saw waiting, when his window names one: a plan that moved since is not what he said go to.
    if (plan && rev !== undefined && rev !== plan.rev) throw new StaleRev(plan.rev)
    const waiting = !!plan?.threads.some((t) => !t.dropped && !begun(t) && (!t.approved || t.changed || this.runner.facts(masterId, plan).hash(t) !== t.approved.hash))
    if (plan && waiting) {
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
    this.store.write(masterId, { by: 'him', via: `go:${via}`, op: 'He sent go with his message: the next proposal starts without a press' }, (p) => ({ ...p, go: { at: this.deps.now(), via } }))
    return []
  }

  /** His own message to a master without "go": a go he gave before and the master has not spent is taken back. */
  heardHim(masterId: string, via: string): void {
    if (!this.store.get(masterId)?.go) return
    this.store.write(masterId, { by: 'him', via, op: 'His next message took the go back' }, (p): RunPlan => {
      const { go: _go, ...rest } = p
      return rest
    })
  }
}

let current: RunPlans | null = null
/** This host's run plans, once server/index.ts has made them; null before, and in a test that makes none. */
export const runPlans = (): RunPlans | null => current
export function setRunPlans(plans: RunPlans | null): void {
  current = plans
}
