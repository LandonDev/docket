import type { ApprovalRequest } from '../drivers/types'

/**
 * A box thread's computer call with no Mac chosen (computer/bridge.ts `chooseMac`): placement picks a Mac for screen
 * work (crossHostAgents.ts `place` with `screen`) and the thread keeps it as its Mac bridge, so this call and the next go
 * there. One card asks first; full access answers it at once, as it answers every card Away allows
 * (sessions.ts requestApproval). A thread of a job is given only a Mac he left on in the job's settings.
 */
export interface ChooseMacDeps {
  /** Placement's Mac for screen work and why; throws the words when none fits. */
  place: (sessionId: string) => { host: string; why: string | null }
  name: (envId: string) => string
  /** Whether the thread's job may use that Mac (work/scope.ts `confirmFarDesktop`); a thread of no job always may. */
  may: (sessionId: string, envId: string) => Promise<boolean>
  approve: (sessionId: string, req: ApprovalRequest) => Promise<boolean>
  /** Keep it as the thread's Mac bridge (macTools.setThread). */
  keep: (sessionId: string, envId: string) => void
}

export const CHOOSE_MAC_TOOL = 'computer_mac'

export function chooseMac(deps: ChooseMacDeps): (sessionId: string, ask: { callId?: string; signal?: AbortSignal }) => Promise<string | null> {
  return async (sessionId, ask) => {
    let placed: { host: string; why: string | null }
    try {
      placed = deps.place(sessionId)
    } catch (err) {
      return `computer use needs a Mac, and none can take it: ${err instanceof Error ? err.message : String(err)}`
    }
    const name = deps.name(placed.host)
    const may = await deps.may(sessionId, placed.host).catch(() => false)
    if (!may) return `computer use needs a Mac, and this job may not use ${name}: its settings do not allow it, or the job's home could not be asked`
    const allow = await deps.approve(sessionId, {
      toolName: CHOOSE_MAC_TOOL,
      title: `Use ${name} for this thread's computer use?`,
      input: { mac: name, ...(placed.why ? { why: placed.why } : {}) },
      ...(ask.callId ? { callId: ask.callId } : {}),
      ...(ask.signal ? { signal: ask.signal } : {})
    })
    if (!allow) return `computer use needs a Mac, and ${name} was not allowed for this thread: go on without the screen, or he picks one in the thread menu ("Mac bridge")`
    deps.keep(sessionId, placed.host)
    return null
  }
}
