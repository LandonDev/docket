import type { ComputerAction, ElementBrief } from '@shared/computer/protocol'
import { formatLine } from '@shared/computer/observation'
import { heldMark, heldTargets, readOutward, restage, unkept, uploadSends, type HeldTarget, type OutwardRead, type Screen } from '@shared/computer/outward'
import { computerHeldTitle } from '@shared/computer/words'
import { unkeptWords } from '../../computer/result'
import type { HeldComputerCall } from '../../computer/run'
import { withChrome, type IndexBook, type ReadTree } from '../box/ax'
import type { Step } from '../reader/act'

/**
 * A job's thread at a page of the browser pane (docs/agents/browser.md "A job's thread"): each step is judged from the
 * page as it is now, by the reading the computer tools and the box's browser use (outward.ts `readOutward`). A step that
 * sends, posts, pays, deletes or submits runs nothing and waits in the Outbox; his press finds its target again by what
 * it is and runs that one step, once, or says the page moved on.
 */

/** Who acts, when a job's thread does: the calling thread itself (a subagent's own id), whose Outbox keeps the step. */
export interface JobCaller {
  thread: string
}

/** The pane as an app, for the card and the hold's reading: a browser, so its address says what a page is. */
export const PAGE_APP = { name: "Docket's browser", bundleId: 'org.chromium.Chromium' } as const

export const PAGE_HOLD = {
  point: 'refused: use a ref, so the hold can read what the step will do',
  password: 'refused: a password is his to type. Call browser_needs_you, or browser_sign_in where you have it.',
  dialog: 'refused: a dialog step that accepts goes right before the step that raises the question, in the same call, and the two wait for his press together',
  gone: (ref: number): string => `refused: stale: [${ref}] is not on the page now; read again`,
  unplaced: "refused: the step names something the page does not have, so it cannot be kept for his press as it would run. Read the page again.",
  unkept: "held: this step sends, posts, pays, deletes or the like, and nothing here can keep it for the owner's press, so it was not carried out. Say what is ready to go and carry on with the rest.",
  hisHands: 'You are driving this page. Hand it back, then press again.',
  closed: 'the page this step waited on is closed',
  stale: 'the page no longer holds what was shown when this was held',
  files: 'a file it uploads changed since you were shown it'
} as const

/** The steps that only look or move about: they run as they are. */
const FREE: ReadonlySet<Step['do']> = new Set(['wait', 'hover', 'scroll', 'back', 'forward', 'reload'])
export const movesAbout = (step: Step): boolean => FREE.has(step.do) || (step.do === 'dialog' && step.accept === false)

/** The page as the hold reads a window: Chrome's frame round it, its address in the bar, every field whole. */
export function pageScreen(tree: ReadTree, book: IndexBook, page: string, title: string, url: string): Screen {
  const whole = withChrome(tree, book, page, title, url, false)
  return {
    app: PAGE_APP,
    focused: whole.focused,
    title,
    elements: new Map(
      whole.kept.map(({ line, parent }) => [
        line.index,
        { index: line.index, role: line.role, ...(line.name !== undefined ? { name: line.name } : {}), ...(line.value !== undefined ? { value: line.value } : {}), states: line.states, actions: line.actions, parent }
      ])
    )
  }
}

/** A step as the hold's reading takes it; the words that refuse one it cannot judge. Null for a step that only looks or moves about. */
export function asAction(step: Step): ComputerAction | string | null {
  if (movesAbout(step)) return null
  switch (step.do) {
    case 'click':
    case 'double_click':
    case 'right_click':
      return step.ref === undefined ? PAGE_HOLD.point : ({ action: step.do === 'click' ? 'left_click' : step.do, element: step.ref } as ComputerAction)
    case 'type':
      return { action: 'type', text: step.text, ...(step.ref !== undefined ? { element: step.ref } : {}) } as ComputerAction
    case 'press':
      return { action: 'key', text: step.key, ...(step.ref !== undefined ? { element: step.ref } : {}) } as ComputerAction
    case 'fill':
      return { action: 'set_value', value: step.text, element: step.ref } as ComputerAction
    case 'select':
      return { action: 'set_value', value: step.values.join(', '), element: step.ref } as ComputerAction
    case 'upload':
      return { action: 'left_click', element: step.ref } as ComputerAction
    default:
      return PAGE_HOLD.dialog
  }
}

const named = (screen: Screen, index: number): string => {
  const e = screen.elements.get(index)
  return e ? (e.name !== undefined ? `${e.role} ${JSON.stringify(e.name)}` : e.role) : 'the page'
}

const fileNames = (paths: readonly string[]): string => paths.map((p) => JSON.stringify(p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1))).join(', ')

/** What the host reads a step as doing, or null when it sends nothing as him: an upload runs unless it is a send too (outward.ts `uploadSends`), and a question answered Yes before anyone sees it waits. */
export function readStep(step: Step, action: ComputerAction, screen: Screen, accepts: boolean): OutwardRead | null {
  const sent = step.do === 'upload' ? uploadSends(screen, step.ref) : readOutward([action], screen)
  const read = sent && step.do === 'upload' ? { ...sent, on: `${fileNames(step.paths)} to ${named(screen, step.ref)}` } : sent
  if (!accepts) return read
  const on = `${read?.on ?? (action.element !== undefined ? named(screen, action.element) : 'the page')}, answering Yes to the question it asks`
  return { ...(read ?? { step: 0, why: 'control' as const, label: 'Confirm' }), on, grantable: false }
}

/** What a held step keeps, or the words for its thread when its target cannot be placed on the page or no press could ever run it. */
export function heldStep(o: { by: JobCaller; page: string; screen: Screen; read: OutwardRead; action: ComputerAction; step: Step }): Omit<HeldComputerCall, 'carryOut' | 'picture'> | string {
  const { screen, read, action } = o
  const targets = heldTargets([action], screen, null, read.label)
  if (!targets) return PAGE_HOLD.unplaced
  const never = unkept([action], targets, read.label, screen)
  if (never) return unkeptWords(never, true)
  const window = screen.title?.trim() || null
  const element = (index: number): ElementBrief | null => {
    const e = screen.elements.get(index)
    return e ? { index, line: formatLine({ type: 'element', depth: 0, index, role: e.role, ...(e.name !== undefined ? { name: e.name } : {}), states: [], actions: [] }).replace(/^\s*\[\d+\] /, '') } : null
  }
  const args = { app: PAGE_APP.name, page: o.page, ...(window ? { window } : {}), ...action }
  return {
    threadId: o.by.thread,
    tool: 'computer_act',
    args,
    app: PAGE_APP,
    window,
    why: 'screen',
    label: read.label,
    title: o.step.do === 'upload' ? `${read.label}: ${read.on} in ${PAGE_APP.name}`.slice(0, 200) : computerHeldTitle('computer_act', args, { appName: PAGE_APP.name, window, element }, read.label),
    read,
    mark: heldMark([action], targets, read.label, screen),
    targets,
    via: 'page'
  }
}

/** The held step on the page as it is now, its ref found again by what it is; null when the page moved on. */
export function pressedStep(step: Step, held: { action: ComputerAction; targets: HeldTarget[]; mark: string }, screen: Screen): Step | null {
  const now = restage([held.action], held.targets, held.mark, screen)?.[0]
  if (!now) return null
  return 'ref' in step && step.ref !== undefined && now.element !== undefined ? { ...step, ref: now.element } : step
}
