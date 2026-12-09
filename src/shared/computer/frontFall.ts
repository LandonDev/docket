/**
 * A step that cannot work in the background takes the front for a moment (docs/computer-protocol.md §26.17):
 * the host's half, pure. Under `computer.activeApp` `brief` (or with Away on) a step the service answered
 * `needs_tier { needed: 'front' }` runs again at `front` whatever the class's learned verdict says, and a press,
 * key, text or drag that saw no change in the background runs once more at `front`. Under `away` nothing here
 * runs: the step waits, or answers no change, as before.
 */
import { FRONT, TIER_ORDER, type ComputerAction, type StepResult, type Tier } from './protocol'

/**
 * The tiers for a step that needs the app in front: `front` kept even where the class's verdict left it out.
 * A learned `session` verdict drops `front` (two misses there), yet a disabled menu item needs activation only:
 * in a month of real use every one of Aside's 14 "needed the app in front" steps (⌘W, ⌘R, ⌥⌘J, a menu pick)
 * ran again with no `front` under that verdict and failed blaming his setting, which was `brief`.
 */
export function withFront(tiers: readonly Tier[]): Tier[] {
  return tiers.includes('front') ? [...tiers] : TIER_ORDER.filter((t) => t === 'front' || tiers.includes(t))
}

/** The verbs a background step that saw no change may run again in front: the short ones that have a `front` route. */
const FALLS: ReadonlySet<ComputerAction['action']> = new Set(['left_click', 'right_click', 'middle_click', 'double_click', 'triple_click', 'key', 'type', 'paste', 'perform', 'left_click_drag'])

/**
 * Whether a step that ran falls to `front`: ok at `ax` or `process` with nothing changed, a verb with a `front`
 * route (a click held for a `duration`, `perform raise` and long key repeats have none), and nothing after it in
 * the call has run, so running it again sends nothing twice past it.
 */
export function fallsToFront(action: ComputerAction, step: StepResult, laterRan: boolean): boolean {
  if (laterRan || step.status !== 'ok' || step.effect !== 'none') return false
  if (step.tier !== 'ax' && step.tier !== 'process') return false
  if (!FALLS.has(action.action)) return false
  if (action.action === 'perform' && action.name === 'raise') return false
  if (action.action.endsWith('_click') && action.duration !== undefined) return false
  return !(action.action === 'key' && (action.repeat ?? 1) > FRONT.keyRepeatMax)
}

/** The line before the step's own when it fell: why the app came forward. */
export function frontFallLine(app: string): string {
  return `nothing changed with ${app} in the background, so it was brought forward for a moment`
}
