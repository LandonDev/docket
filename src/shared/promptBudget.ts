/**
 * Byte budgets on the parts of every prompt the host itself writes, held by
 * src/main/server/promptBudget.test.ts. Every Claude and Codex thread pays
 * these on every request, before its own work; a fixed overhead that fills
 * the window makes it compact on every request (docs/agents/prompt-overhead.md).
 * Each budget is what this code measured on 2026-11-11 plus 10%, rounded up
 * to the next KiB. Raising one is a reviewed one-line change with a reason.
 */
export const PROMPT_BUDGET = {
  /** The claude system-prompt append per thread type (orchestration.ts, mechanicsFor and the type's words). */
  'claude.chat': 9_216,
  'claude.planning': 10_240,
  'claude.implementation': 9_216,
  'claude.orchestration': 11_264,
  'claude.research': 10_240,
  'claude.master': 12_288,
  'claude.subagent': 9_216,
  'claude.implementation.away': 11_264,
  /**
   * The app MCP server's tools/list as a claude implementation thread sees it (apptools.ts).
   * Raised from 19 KiB on 2026-12-05 for addon_sign_in, addon_key, addon_edit and addon_recipe:
   * all four are deferred, so a first request carries their names alone until tool search loads them.
   */
  'claude.appTools': 22_528,
  /**
   * The codex and Muse bridge's tools/list (scripts/app-mcp-bridge.mjs): the base set, and with the Mac's and the add-ons' tools.
   * Raised from 32 KiB on 2026-12-06 for deploy_watch, after trimming batch_gate's text to make most of the room.
   */
  'bridge.tools': 33_792,
  'bridge.tools.macAndAddons': 40_960,
  /** What the host wraps around a codex thread's first message (threads.ts threadPreamble) and the house preamble (projectPreamble.ts). */
  'firstMessage.codex.implementation': 5_120,
  'firstMessage.codex.chat': 3_072,
  'firstMessage.housePreamble': 2_048
} as const satisfies Record<string, number>

export type PromptPart = keyof typeof PROMPT_BUDGET
