import { REASONING_LEVELS, stepRungs, type ProviderId, type Reasoning } from '../catalog'
import type { OrchestrationRules } from '../rules'
import type { Floor } from './page'

/**
 * "Lowest effort" (his playbook's switch, plan r7-playbook slice 8): no start runs below it. Set to High it holds every
 * approved model at high or above: the model policy's lowest effort is raised (so spawn_agent fits a subagent to it,
 * the routing rows read it and the model table a thread reads stops offering lower rungs), and a thread a thread
 * starts is raised to it and told so (apptools.ts). Nothing is refused. Off holds nothing.
 */

const rank = (r: Reasoning): number => REASONING_LEVELS.indexOf(r)

/** The rung of a model's ladder a start may not go below: its lowest step at or above the floor, else its top step. Null when nothing holds. */
export function floorStep(ladder: readonly Reasoning[], floor: Floor): Reasoning | null {
  if (floor === 'off') return null
  const steps = stepRungs(ladder)
  if (steps.length === 0) return null
  return steps.find((r) => rank(r) >= rank(floor)) ?? steps[steps.length - 1]
}

/** The rules with every approved model's lowest effort raised to the floor (a highest effort below it is raised too). */
export function withFloor(rules: OrchestrationRules, floor: Floor, ladderOf: (provider: ProviderId, model: string) => readonly Reasoning[]): OrchestrationRules {
  if (floor === 'off') return rules
  let models: OrchestrationRules['models'] | null = null
  for (const [key, policy] of Object.entries(rules.models)) {
    if (!policy.approved) continue
    const at = key.indexOf(':')
    const step = floorStep(ladderOf(key.slice(0, at) as ProviderId, key.slice(at + 1)), floor)
    if (!step) continue
    const min = policy.minReasoning && rank(policy.minReasoning) >= rank(step) ? policy.minReasoning : step
    const max = policy.maxReasoning && rank(policy.maxReasoning) < rank(min) ? min : policy.maxReasoning
    if (min === policy.minReasoning && max === policy.maxReasoning) continue
    models ??= { ...rules.models }
    models[key] = { ...policy, minReasoning: min, ...(max ? { maxReasoning: max } : {}) }
  }
  return models ? { ...rules, models } : rules
}

/** A start's effort held to the floor: the effort it runs at, and the words its answer says when it was raised. */
export function raiseStart(asked: Reasoning | undefined, ladder: readonly Reasoning[], floor: Floor): { reasoning: Reasoning | undefined; note: string | null } {
  const step = floorStep(ladder, floor)
  if (!step || !asked || stepRungs([asked]).length === 0 || rank(asked) >= rank(step)) return { reasoning: asked, note: null }
  return { reasoning: step, note: `effort raised from ${asked} to ${step}: his playbook's lowest effort is ${floor}` }
}
