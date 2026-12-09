import type { AgentEvent, BackgroundTask, EndedTask } from '@shared/events'
import { runLabel } from '@shared/runWords'
import { movesOnSteer } from './steerMove'

/**
 * What a thread runs besides its background tasks: the shell commands its
 * open turn waits on, kept from the live event stream (never from the log:
 * a call whose harness restarted has no result and is not running), and
 * the tasks that ended a short while ago, so the list says how they ended.
 * The registry folds both into `SessionMeta.background` (sessions.ts
 * `backgroundOf`); runWatch.ts reads the open calls for their life.
 */

/** A command younger than this is no row: most end by themselves, and a row that comes and goes pulls the eye. */
export const RUN_ROW_FLOOR_MS = 10_000
/** How long an ended task stays in the list. */
export const ENDED_KEEP_MS = 10 * 60_000
/** The most ended tasks kept per thread. */
export const ENDED_KEEP = 3

export const SHELL_TOOL = /^(?:Bash|bash|shell|Shell|exec_command|run_terminal_cmd)$/

/** A shell call's command and description, read from its input whatever the harness calls them. */
export function shellInput(input: unknown): { command: string; description?: string } | null {
  if (!input || typeof input !== 'object') return null
  const o = input as Record<string, unknown>
  const raw = o.command ?? o.cmd ?? o.script
  const command = typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.filter((p) => typeof p === 'string').join(' ') : ''
  if (!command.trim()) return null
  const description = typeof o.description === 'string' && o.description.trim() ? o.description.trim() : undefined
  return { command, ...(description ? { description } : {}) }
}

/** The id an open turn's command goes by in the list: never a task's. */
export const callItemId = (callId: string): string => `call:${callId}`

interface OpenRun {
  callId: string
  label: string
  command: string
  startedAt: number
  /** Its call came in while the turn waited on the person: it has not started until the turn runs again. */
  held?: boolean
}

/** The open turn's shell commands, per thread. */
export class RunsInFlight {
  private readonly open = new Map<string, Map<string, OpenRun>>()
  /** Threads whose turn waits on the person: the commands that came in since have not started. */
  private readonly held = new Set<string>()

  /** Each open card's held calls, by thread and request: a call is released only by its own card. */
  private readonly cards = new Map<string, string[]>()

  /** A thread's event: a top-level shell call opens once its input is whole, its result closes it, a settle closes all.
   *  A held call starts its clock only at its own release: its own card answered allow, or the harness's word that it
   *  started (`started`). The turn running again after another card says nothing of it; a command already running
   *  beside it keeps its own clock. Returns whether the set changed. */
  observe(threadId: string, event: AgentEvent, now: number): boolean {
    if (event.type === 'status' && event.status === 'waiting') this.held.add(threadId)
    else if (event.type === 'status') this.held.delete(threadId)
    if (event.type === 'approval-resolved') {
      const key = `${threadId}\n${event.requestId}`
      const calls = this.cards.get(key) ?? []
      this.cards.delete(key)
      return event.allow ? calls.map((callId) => this.release(threadId, callId, now)).some(Boolean) : false
    }
    // The call an approval card stands for has not started. A card that names no call stands for the newest open one
    // only when it asks about a shell tool: an approval for another tool is no command's.
    if (event.type === 'approval-request') {
      const runs = this.open.get(threadId)
      const run = event.callId ? runs?.get(event.callId) : SHELL_TOOL.test(event.toolName) ? [...(runs?.values() ?? [])].at(-1) : undefined
      if (!run) return false
      this.cards.set(`${threadId}\n${event.requestId}`, [run.callId])
      while (this.cards.size > 256) this.cards.delete(this.cards.keys().next().value as string)
      if (run.held) return false
      run.held = true
      return true
    }
    if (event.type === 'tool-call') {
      if (event.partial || event.parentCallId || !SHELL_TOOL.test(event.name) || !movesOnSteer(event.name, event.input)) return false
      const shell = shellInput(event.input)
      if (!shell) return false
      let runs = this.open.get(threadId)
      if (!runs) this.open.set(threadId, (runs = new Map()))
      if (runs.has(event.callId)) return false
      runs.set(event.callId, { callId: event.callId, label: runLabel(shell.description, shell.command), command: shell.command, startedAt: now, ...(this.held.has(threadId) ? { held: true } : {}) })
      return true
    }
    if (event.type === 'tool-result') return this.open.get(threadId)?.delete(event.callId) ?? false
    if (event.type === 'status' && event.status !== 'running' && event.status !== 'waiting' && event.status !== 'starting') return this.open.delete(threadId)
    return false
  }

  /** The harness says it started a call's process (DriverCtx.observeRun's task): a held call is released. */
  started(threadId: string, callId: string, now: number): boolean {
    return this.release(threadId, callId, now)
  }

  private release(threadId: string, callId: string, now: number): boolean {
    const run = this.open.get(threadId)?.get(callId)
    if (!run?.held) return false
    run.startedAt = now
    delete run.held
    return true
  }

  /** The rows this event takes away, each with how its command ended: the result of a command old enough to be a
   *  row ('completed', 'failed'), or a settle with such commands still open ('stopped': the turn ended under them).
   *  Asked BEFORE `observe` takes the event. */
  closed(threadId: string, event: AgentEvent, now: number, floorMs = RUN_ROW_FLOOR_MS): { item: BackgroundTask; status: 'completed' | 'failed' | 'stopped' }[] {
    const runs = this.open.get(threadId)
    if (!runs?.size) return []
    const row = (run: OpenRun): BackgroundTask => ({ id: callItemId(run.callId), label: run.label, kind: 'shell', startedAt: run.startedAt, command: run.command, callId: run.callId, foreground: true })
    // A call still waiting on the person was never a row.
    const old = (run: OpenRun): boolean => !run.held && now - run.startedAt >= floorMs
    if (event.type === 'tool-result') {
      const run = runs.get(event.callId)
      return run && old(run) ? [{ item: row(run), status: event.isError ? 'failed' : 'completed' }] : []
    }
    if (event.type !== 'status' || event.status === 'running' || event.status === 'waiting' || event.status === 'starting') return []
    return [...runs.values()].filter(old).map((run) => ({ item: row(run), status: 'stopped' as const }))
  }

  /** Whether this event takes a row away. */
  closesRow(threadId: string, event: AgentEvent, now: number, floorMs = RUN_ROW_FLOOR_MS): boolean {
    return this.closed(threadId, event, now, floorMs).length > 0
  }

  /** The thread's open commands old enough to be rows, oldest first; `floorMs` 0 gives every one. */
  items(threadId: string, now: number, floorMs = RUN_ROW_FLOOR_MS): BackgroundTask[] {
    const out: BackgroundTask[] = []
    for (const run of this.open.get(threadId)?.values() ?? []) {
      // A call waiting on the person has not started; one already running beside it stays listed.
      if (run.held || now - run.startedAt < floorMs) continue
      out.push({ id: callItemId(run.callId), label: run.label, kind: 'shell', startedAt: run.startedAt, command: run.command, callId: run.callId, foreground: true })
    }
    return out.sort((a, b) => a.startedAt - b.startedAt)
  }

  /** Every thread with an open command. */
  threads(): string[] {
    return [...this.open].filter(([, runs]) => runs.size > 0).map(([id]) => id)
  }

  forget(threadId: string): void {
    this.open.delete(threadId)
    this.held.delete(threadId)
  }

  /** Every harness is gone, and its calls with it. */
  clear(): void {
    this.open.clear()
    this.held.clear()
  }
}

/** How long a task the live list dropped is remembered for the settle that says how it ended. */
export const DROPPED_KEEP_MS = 60_000

/** The receipt Claude's Bash tool answers for a command it moved to the background (its time limit, a steer): the
 *  call returned, the command runs on. The whole first line, with the task's id and its file, so a command's own
 *  output that begins with the same words is not taken for it. */
const DETACHED = /^Command running in background with ID: [A-Za-z0-9_-]+\. Output is being written to: \S/

/** Whether a call's result is that receipt. */
export function detached(output: string): boolean {
  return DETACHED.test(output)
}

/** A task's settle status as the list says it ended. */
export function outcomeOf(status: string): EndedTask['outcome'] {
  if (status === 'failed') return 'failed'
  if (status === 'stopped' || status === 'killed') return 'stopped'
  return 'finished'
}

/** The tasks that ended a short while ago, per thread, newest first. */
export class EndedRuns {
  private readonly ended = new Map<string, EndedTask[]>()
  /** Tasks a thread's live list just dropped, by id: a harness often takes a task off its list a moment before it
   *  says how it ended. */
  private readonly gone = new Map<string, Map<string, { task: BackgroundTask; at: number }>>()

  /** The live list dropped these tasks. */
  dropped(threadId: string, tasks: readonly BackgroundTask[], now: number): void {
    let gone = this.gone.get(threadId)
    for (const [id, entry] of gone ?? []) if (now - entry.at >= DROPPED_KEEP_MS) gone!.delete(id)
    if (tasks.length) {
      if (!gone) this.gone.set(threadId, (gone = new Map()))
      for (const task of tasks) gone.set(task.id, { task, at: now })
    }
    if (gone && gone.size === 0) this.gone.delete(threadId)
  }

  /** A task the live list dropped within the last minute, taken out of the memory; null for any other. */
  takeDropped(threadId: string, taskId: string, now: number): BackgroundTask | null {
    const gone = this.gone.get(threadId)
    const entry = gone?.get(taskId)
    if (!entry) return null
    gone!.delete(taskId)
    if (gone!.size === 0) this.gone.delete(threadId)
    return now - entry.at < DROPPED_KEEP_MS ? entry.task : null
  }

  /** A task of the thread settled: keep what was known of it and how it ended. */
  note(threadId: string, task: BackgroundTask, status: string, now: number): void {
    const { life: _life, foreground: _foreground, ...rest } = task
    const list = [{ ...rest, endedAt: now, outcome: outcomeOf(status) }, ...(this.ended.get(threadId) ?? []).filter((t) => t.id !== task.id)]
    this.ended.set(threadId, list.slice(0, ENDED_KEEP))
  }

  /** The thread's ended tasks still worth showing. */
  list(threadId: string, now: number): EndedTask[] {
    const list = this.ended.get(threadId)
    if (!list) return []
    const kept = list.filter((t) => now - t.endedAt < ENDED_KEEP_MS)
    if (kept.length !== list.length) {
      if (kept.length) this.ended.set(threadId, kept)
      else this.ended.delete(threadId)
    }
    return kept
  }

  /** Threads with a task whose keep ran out since it was last read: their rows should go. A task the live list
   *  dropped that no settle named in a minute is forgotten here too. */
  expired(now: number): string[] {
    for (const [id, gone] of this.gone) {
      for (const [taskId, entry] of gone) if (now - entry.at >= DROPPED_KEEP_MS) gone.delete(taskId)
      if (gone.size === 0) this.gone.delete(id)
    }
    const out: string[] = []
    for (const [id, list] of this.ended) if (list.some((t) => now - t.endedAt >= ENDED_KEEP_MS)) out.push(id)
    return out
  }

  /** Threads the clock is still needed for: one with an ended task kept, or a dropped task remembered. */
  threads(): string[] {
    return [...new Set([...this.ended.keys(), ...this.gone.keys()])]
  }

  forget(threadId: string): void {
    this.ended.delete(threadId)
    this.gone.delete(threadId)
  }
}
