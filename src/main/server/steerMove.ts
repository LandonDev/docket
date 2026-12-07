import type { AgentEvent } from '@shared/events'

/**
 * A steer moves the running call to the background.
 *
 * A harness reads a message sent into its turn only when the call in flight
 * ends: a person's steer sat behind poll loops and long commands for minutes
 * (.temp-code/reports/0ZpYEARoPO6d.md). Claude Code and Muse can each send a
 * running foreground command or subagent to the background, where it runs on
 * and reports by itself when it ends; the call returns at once and the model
 * reads the steer. This file is the rule: which calls move and when. The
 * registry asks the harness (sessions.ts `backgroundRunning`), the process
 * guard spares the moved call (processGuard.ts `spare`).
 */

/** A call younger than this is left to end by itself: most do, and the
 *  claude CLI lists a foreground command as a task only about 3 s in. */
export const STEER_MOVE_FLOOR_MS = 5_000

const SHELL_TOOL = /^(?:Bash|bash|shell|Shell|exec_command|run_terminal_cmd)$/
/** claude's built-in subagent (Task, later Agent) and Muse's subagent item. */
const SUBAGENT_TOOL = /^(?:Task|Agent|Subagent)$/

/** Whether a steer may move this call: a foreground shell command or a
 *  subagent. Never one the model backgrounded itself (it returned already),
 *  and never an app or MCP tool (no harness can move those). */
export function movesOnSteer(name: string, input: unknown): boolean {
  if (SUBAGENT_TOOL.test(name)) return true
  if (!SHELL_TOOL.test(name)) return false
  return !(input && typeof input === 'object' && (input as Record<string, unknown>).run_in_background === true)
}

interface OpenCall {
  startedAt: number
  /** The harness was asked once; a call it would not move is not asked again. */
  asked: boolean
}

/** The top-level calls a steer may move that are open right now, per thread. */
export class CallsInFlight {
  private readonly open = new Map<string, Map<string, OpenCall>>()
  /** Threads whose turn waits on the person (an approval, a question): no call of theirs is running. */
  private readonly held = new Set<string>()

  /** A thread's event: a top-level call opens once its input is whole (the row a driver sends
   *  ahead, while the model still writes the input, starts no clock), its result closes it, a
   *  settle closes all. A call that waited on an approval starts its clock when the turn runs
   *  again: the harness has no task to move before the command starts. */
  observe(threadId: string, event: AgentEvent, now: number): void {
    if (event.type === 'status' && event.status === 'waiting') this.held.add(threadId)
    else if (event.type === 'status' && this.held.delete(threadId) && event.status === 'running') {
      for (const call of this.open.get(threadId)?.values() ?? []) if (!call.asked) call.startedAt = now
    }
    if (event.type === 'tool-call') {
      if (event.partial || event.parentCallId || event.input === undefined || !movesOnSteer(event.name, event.input)) return
      let calls = this.open.get(threadId)
      if (!calls) this.open.set(threadId, (calls = new Map()))
      if (!calls.has(event.callId)) calls.set(event.callId, { startedAt: now, asked: false })
    } else if (event.type === 'tool-result') {
      this.open.get(threadId)?.delete(event.callId)
    } else if (event.type === 'status' && event.status !== 'running' && event.status !== 'waiting' && event.status !== 'starting') {
      this.open.delete(threadId)
    }
  }

  /** The calls to move now: open for `floorMs` or more and, unless `again`, not asked before. Each is marked asked. */
  take(threadId: string, now: number, floorMs = STEER_MOVE_FLOOR_MS, again = false): string[] {
    const due: string[] = []
    for (const [callId, call] of this.open.get(threadId) ?? []) {
      if ((call.asked && !again) || now - call.startedAt < floorMs) continue
      call.asked = true
      due.push(callId)
    }
    return due
  }

  /** Milliseconds until the next call not yet asked reaches the floor (0 when one has), or null with none. */
  nextDue(threadId: string, now: number, floorMs = STEER_MOVE_FLOOR_MS): number | null {
    let wait: number | null = null
    for (const call of this.open.get(threadId)?.values() ?? []) {
      if (call.asked) continue
      const left = Math.max(0, floorMs - (now - call.startedAt))
      if (wait === null || left < wait) wait = left
    }
    return wait
  }

  /** The calls open in the thread's turn now, asked or not. */
  openIds(threadId: string): string[] {
    return [...(this.open.get(threadId)?.keys() ?? [])]
  }

  forget(threadId: string): void {
    this.open.delete(threadId)
    this.held.delete(threadId)
  }
}
