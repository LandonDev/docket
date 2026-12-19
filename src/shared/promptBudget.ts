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
  'claude.prototype': 9_216,
  // Raised from 12,288 on 2026-12-10: with a saved Routing table a master read 12,364 once restart_elsewhere's words landed (N8).
  'claude.master': 12_800,
  'claude.subagent': 9_216,
  'claude.implementation.away': 11_264,
  /**
   * The app MCP server's tools/list as a claude implementation thread sees it (apptools.ts).
   * Raised from 19 KiB on 2026-12-05 for addon_sign_in, addon_key, addon_edit and addon_recipe:
   * all four are deferred, so a first request carries their names alone until tool search loads them.
   */
  'claude.appTools': 22_528,
  /**
   * The in-app browser's four tools (browser/tools.ts) as the app server lists them on a computer with Docket's window:
   * deferred behind tool search until a thread uses them or runs a dev server, so a first request carries their names.
   * Measured 3,452 on 2026-12-19 (B1), budget that plus 10% to the next KiB; the plan's ceiling for all eleven is 6,000.
   */
  'browser.tools': 4_096,
  /**
   * The codex and Muse bridge's tools/list (scripts/app-mcp-bridge.mjs `listedTools`), each the widest of its variants
   * (linked workspace or not, prototype, reviewer): a thread's list, and with the Mac's and the add-ons' tools.
   * Lowered from 34,304 and 41,984 on 2026-12-07, when the batch's tools left every thread but a master's and a chat
   * that may pin itself, report_findings every thread but a reviewer's, and a spawn batch entry its repeated descriptions.
   * Raised by 1 KiB each on 2026-12-10 for ask_user_question (793 bytes), listed to agy's threads alone (Gemini G).
   */
  'bridge.tools': 30_208,
  // Raised from 37,888 on 2026-12-10: the Mac bridge tools' `host` (lane N3) read 38,695.
  'bridge.tools.macAndAddons': 38_912,
  /**
   * The same for a master (its batch's tools, needs_you, plan_threads) and a chat that may pin itself. These are the old
   * caps of every thread's list, held as they stood: deploy_watch, batch_rules' `standing`, app_start_thread's `role` and
   * `from` raised them through 2026-12-07 while every thread carried the master's tools. Raised by 1 KiB each on
   * 2026-12-10 for agy's ask_user_question, and by 1.5 KiB each the same day for restart_elsewhere and move_thread
   * (lanes N8 and N5, 964 and 393 bytes).
   */
  'bridge.tools.master': 36_864,
  // And with N3's `host` too: 45,410.
  'bridge.tools.master.macAndAddons': 45_568,
  /**
   * agy's system-prompt append per thread (`_meta.antigravity.systemPrompt.append`, threads.ts systemPromptMechanics):
   * the notes, steer, away and computer mechanics and a master's block. Measured 2026-12-08.
   */
  'antigravity.implementation': 3_072,
  'antigravity.master': 6_144,
  'antigravity.implementation.away': 4_096,
  /**
   * An agy thread's first message (threads.ts threadPreamble): its type's words, the mechanics left to the append.
   * Measured 2026-12-08; raised 2026-12-10 (8,173) when it learnt spawn_agent and the spawnable models in place of
   * "no spawn tools here", which sent Gemini to agy's own invoke_subagent (Gemini N1).
   */
  'firstMessage.antigravity.implementation': 9_216,
  /** What the host wraps around a codex thread's first message (threads.ts threadPreamble) and the house preamble (projectPreamble.ts). */
  // Raised from 5,120 on 2026-12-17: the brief on keeping its expected time true (eta/brief.ts, 611 bytes at its fullest) took the fullest message from 4,822 to 5,126.
  'firstMessage.codex.implementation': 5_632,
  /** A claude build thread's first message with the brief at its fullest: measured 8,852 on 2026-12-17, plus 10%. */
  'firstMessage.claude.implementation': 9_740,
  /** The line a subagent's task ends with (eta/brief.ts `subBrief`), at its fullest with four-digit minutes. */
  'firstMessage.subagentBrief': 320,
  'firstMessage.codex.chat': 3_072,
  /** A prototype's first message (threads.ts): measured 3,293 on 2026-12-06. */
  'firstMessage.codex.prototype': 4_096,
  'firstMessage.housePreamble': 2_048,
  /**
   * The `<batch-context>` block a batch thread's first message opens with (batchContext.ts), at its fullest: eight
   * rows, every title at its cap, a master on another computer. The block drops rows rather than pass it.
   */
  'firstMessage.batchContext': 1_792
} as const satisfies Record<string, number>

export type PromptPart = keyof typeof PROMPT_BUDGET
