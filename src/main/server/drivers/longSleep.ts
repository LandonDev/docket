import type { HookJSONOutput } from '@anthropic-ai/claude-agent-sdk'

/**
 * A foreground `sleep` holds the turn and does nothing: the end of a background command wakes the thread by itself.
 * Claude Code itself refused such a call until December 2026; this puts the refusal back. Only a call that
 * STARTS with a long sleep is refused: a loop that checks for something, a sleep further in, a script's own, a
 * `sleep 600 &` and a `run_in_background` call all run. docs/agents/background-work-and-watching.md
 */
export const LONG_SLEEP_S = 30

export const LONG_SLEEP_REFUSAL =
  'Not run: a foreground sleep holds your turn and does nothing. If what you wait for already runs in the background, end your turn now: its end wakes you. If not, start it, or a loop that checks for it, with run_in_background: true, then end your turn.'

/** `sleep` and its spans, up to the end of that command; a lone `&` after them is a background job and does not match. */
const LEADING_SLEEP = /^\s*sleep((?:[ \t]+(?:\d+(?:\.\d+)?|\.\d+)[smhd]?)+)[ \t]*(?:$|[;|\r\n]|&&)/
const UNIT_S: Record<string, number> = { m: 60, h: 3600, d: 86_400 }

/** The seconds a command sleeps before it does anything else; 0 when it does not start with a plain sleep. */
export function leadingSleepSeconds(command: string): number {
  const spans = LEADING_SLEEP.exec(command)?.[1].trim().split(/[ \t]+/) ?? []
  return spans.reduce((sum, span) => sum + parseFloat(span) * (UNIT_S[span.at(-1)!] ?? 1), 0)
}

/** The PreToolUse hook on Bash, in every permission mode. A subagent inside the CLI (`agent_id`) is let through: the end of its turn is the end of it, so nothing would wake it. */
export async function longSleepHook(hookInput: unknown): Promise<HookJSONOutput> {
  const { agent_id, tool_input } = hookInput as { agent_id?: string; tool_input?: { command?: unknown; run_in_background?: unknown } | null }
  const command = tool_input?.command
  if (agent_id || tool_input?.run_in_background === true || typeof command !== 'string') return { continue: true }
  if (leadingSleepSeconds(command) < LONG_SLEEP_S) return { continue: true }
  return { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: LONG_SLEEP_REFUSAL } }
}
