import { serviceSessionId } from '../../computer/sessionId'
import type { Step } from '../reader/act'
import type { WorkspaceHost } from './spaces'
import type { IndexBook } from './ax'

/** No Work input goes directly to the debugger. Resolve the same node in the computer's own read, then
 * let the ordinary computer policy, password check, hit test and Outbox judge one step at a time. */
export async function workStep(
  host: WorkspaceHost, thread: string, target: string, book: IndexBook, step: Step | null, noOutbox: boolean, check: () => void, signal?: AbortSignal
): Promise<string | null> {
  await host.service.connection()
  const service = host.scope.service
  if (!service) throw new Error('The browser session closed.')
  const window = '#' + await service.windowFor(target)
  // A marked code thread that carries no job has no Outbox to keep an outward step in: it is refused there.
  const ctx = { threadId: thread, signal, work: noOutbox }
  const args = { app: 'Chromium', window, screenshot: false }
  check()
  const read = await host.sessions.run(ctx, 'computer_observe', args)
  if (read.isError) throw new Error(read.body || 'Could not read this window.')
  if (!step) return null
  check()
  const at: Record<string, unknown> = {}
  if ('ref' in step && step.ref !== undefined) {
    const key = book.nodes.get(step.ref)?.key
    const element = key?.startsWith(target + ':') ? service.elementFor(serviceSessionId(thread), key) : undefined
    if (!element) throw new Error('Stale ref. Read this page again.')
    at.element = element
  }
  let action: Record<string, unknown>
  switch (step.do) {
    case 'click':
    case 'double_click':
    case 'right_click':
    case 'hover':
      if (!at.element) throw new Error('Use a ref so the Work hold can check what the click will do.')
      action = { action: step.do === 'click' ? 'left_click' : step.do === 'hover' ? 'mouse_move' : step.do }
      break
    case 'press': action = { action: 'key', text: step.key }; break
    case 'type': action = { action: 'type', text: step.text }; break
    case 'fill': action = { action: 'set_value', value: step.text }; break
    case 'select':
      if (step.values.length !== 1) throw new Error('Choose one value at a time.')
      action = { action: 'set_value', value: step.values[0] }
      break
    case 'scroll': {
      const d = step.deltaY || step.deltaX || 600
      action = { action: 'scroll', scroll_amount: Math.max(1, Math.round(Math.abs(d) / 100)), scroll_direction: step.deltaX && !step.deltaY ? d < 0 ? 'left' : 'right' : d < 0 ? 'up' : 'down' }
      break
    }
    default: throw new Error('Use a page control for this step in Work.')
  }
  const result = await host.sessions.run(ctx, 'computer_act', { ...args, ...action, ...at })
  if (result.isError) throw new Error(result.body || 'The step was refused.')
  return result.steps.length ? null : (result.body || 'The step waits for his press.')
}
