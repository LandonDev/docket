/**
 * Byte budgets on the parts of every prompt the host itself writes, held by
 * src/main/server/promptBudget.test.ts. Every Claude and Codex thread pays
 * these on every request, before its own work; a fixed overhead that fills
 * the window makes it compact on every request (docs/agents/prompt-overhead.md).
 * Each budget is what this code measured on 2026-11-11 plus 10%, rounded up
 * to the next KiB. Raising one is a reviewed one-line change with a reason.
 */
// Three deferred Resources schemas and pictures_edit, measured as part of each tools/list.
const RESOURCES_TOOLS = 1024 + 768
// board_edit's deferred schema (R5), measured 2,971 on 2026-12-19: its ops are spelled out so a thread writes them right the first time.
const BOARD_TOOL = 4096
export const PROMPT_BUDGET = {
  /** A 140-tool workspace grant, deferred names on Claude and the two bridge tools. */
  'grant.claudeNames': 6_144,
  'grant.bytesPerName': 43,
  'grant.bridge': 1_024,
  /** What one kind of thread adds to a project thread's system prompt beyond its repo's own instruction files: their
   *  headings alone (work/oneKind.ts `repoInstructions`). No new standing text (docs/agents/workspace-links.md). */
  'oneKind.standing': 256,
  'resources.tools': 1536,
  'board.tool': BOARD_TOOL,
  'pictures.tool': 768,
  /** The claude system-prompt append per thread type (orchestration.ts, mechanicsFor and the type's words). */
  'claude.chat': 9_216,
  'claude.planning': 10_240,
  'claude.implementation': 9_216,
  'claude.orchestration': 11_264,
  'claude.research': 10_240,
  'claude.prototype': 9_216,
  // Raised from 12,288 on 2026-12-10: with a saved Routing table a master read 12,364 once restart_elsewhere's words landed (N8).
  // Raised from 12,800 on 2026-12-19 by his playbook's share alone (playbook/share.ts MASTER_SHARE, 2,048): an empty page adds nothing.
  'claude.master': 14_848,
  'claude.subagent': 9_216,
  'claude.implementation.away': 11_264,
  /**
   * The app MCP server's tools/list as a claude implementation thread sees it (apptools.ts).
   * Raised from 19 KiB on 2026-12-05 for addon_sign_in, addon_key, addon_edit and addon_recipe:
   * all four are deferred, so a first request carries their names alone until tool search loads them.
   * Raised by 512 on 2026-12-19 for note_asks (the ask list's tool), measured 22,563: the list holds its words, but
   * a build thread's request carries its name alone (it is deferred, and `claude.appTools.loaded` stays 4,419).
   */
  'claude.appTools': 23_040 + RESOURCES_TOOLS + BOARD_TOOL,
  /**
   * The part of that list a request carries whole: the tools not marked for tool search (addons/exposure.ts
   * `deferredTool`). A thread that builds, plans or researches finds app_start_thread, html_preview, html_render and
   * the link tools by search (measured 4,419 on 2026-12-19, from 12,389); a master and a root chat keep them loaded
   * (`.front`). A new always-loaded tool is paid by every thread on every request: mark it for search unless most
   * threads call it (docs/agents/prompt-overhead.md has the counts).
   */
  'claude.appTools.loaded': 5_120,
  'claude.appTools.loaded.front': 14_336,
  /** The orchestrator server's loaded tools (orchestration.ts): measured 6,479 once a batch entry stopped repeating the spawn's descriptions (8,403 before). */
  'claude.orchestratorTools.loaded': 7_168,
  /**
   * The same server as a master lists it, every batch tool loaded (apptools.ts). 35,305 before the playbook; 32,797 on
   * 2026-12-19 with the playbook tool, once batch_rules' standing listed as an open object and its words moved to a chapter.
   * Held under what it weighed before. Raised by 3 KiB on 2026-12-19 when plan_threads became the run plan's tool
   * (docs/agents/run-plan.md), as bridge.tools.master was: 37,496 with it. Raised by 1 KiB on 2026-12-20 for
   * note_asks, the ask list's tool, which a master carries loaded: 38,620 with it.
   */
  // The master lists the same three deferred Resources tools (38,604 bytes with them, before note_asks).
  // And by 1 KiB when a project's ship steps gave batch_gate its `project` (docs/agents/master-threads.md): 39,951.
  // And board_edit (R5), deferred: 42,615 with it.
  'claude.appTools.master': 39_936 + RESOURCES_TOOLS + BOARD_TOOL,
  /**
   * The in-app browser's eight tools (browser/tools.ts) as the app server lists them on a computer with Docket's window:
   * deferred behind tool search until a thread uses them or runs a dev server, so a first request carries their names.
   * Measured 3,452 on 2026-12-19 (B1, four tools); eight read 6,631 (B2) and their texts were cut to 5,924 the same
   * day. Held at the plan's ceiling, 6,000, which is under the measure plus 10%.
   */
  'browser.tools': 6_000,
  /**
   * The same eight tools as the app bridge lists them (browser/bridgeTools.ts), which has no tool search to defer them:
   * browser_open in full, the others a line each, with the note for pages on another computer. Measured 5,501 on
   * 2026-12-19, nearly all of it the shapes (browser_act's steps); held at the plan's ceiling, 6,000, under 10% over it.
   */
  'bridge.browserTools': 6_000,
  /**
   * The ten server tools (servers/toolShapes.ts), listed only to a thread that may use a server (docs/agents/servers.md
   * "10. Agent tools"): behind tool search on Claude, on every request of a Codex, Muse or Antigravity thread.
   * Measured 6,809 on 2026-12-25, then 6,192 with the lengths left out of the shapes, which the app checks itself.
   * Raised from 6,656 the same day for the links between servers: `lend` on a run and a terminal, `server_link`'s test
   * and limits, and one key off one server. Raised from 6,912 for `server_web`: 7,310 with it.
   */
  'servers.tools': 7_424,
  /** The line such a thread reads with its mechanics (202), and the guide it reads once, at its first call (1,337). */
  'servers.line': 256,
  'servers.guide': 1_536,
  /**
   * The codex and Muse bridge's tools/list (scripts/app-mcp-bridge.mjs `listedTools`), each the widest of its variants
   * (linked workspace or not, prototype, reviewer): a thread's list, and with the Mac's and the add-ons' tools.
   * Lowered from 34,304 and 41,984 on 2026-12-07, when the batch's tools left every thread but a master's and a chat
   * that may pin itself, report_findings every thread but a reviewer's, and a spawn batch entry its repeated descriptions.
   * Raised by 1 KiB each on 2026-12-10 for ask_user_question (793 bytes), listed to agy's threads alone (Gemini G).
   * Raised by 1 KiB each on 2026-12-19 for review_request and review_read (1,121 bytes; docs/agents/reviews.md).
   */
  'bridge.tools': 31_232 + RESOURCES_TOOLS,
  // Raised from 37,888 on 2026-12-10: the Mac bridge tools' `host` (lane N3) read 38,695.
  'bridge.tools.macAndAddons': 39_936 + RESOURCES_TOOLS,
  /**
   * The same for a master (its batch's tools, needs_you, plan_threads) and a chat that may pin itself. These are the old
   * caps of every thread's list, held as they stood: deploy_watch, batch_rules' `standing`, app_start_thread's `role` and
   * `from` raised them through 2026-12-07 while every thread carried the master's tools. Raised by 1 KiB each on
   * 2026-12-10 for agy's ask_user_question, and by 1.5 KiB each the same day for restart_elsewhere and move_thread
   * (lanes N8 and N5, 964 and 393 bytes). And by 1 KiB each on 2026-12-19 for review_request and review_read. Raised by
   * 1 KiB each on 2026-12-19: plan_threads became the run plan's tool, with rounds, briefs and changes
   * (docs/agents/run-plan.md); 37,622 and 46,316 after its words were cut. Raised by 1 KiB each on 2026-12-20 for
   * note_asks (docs/agents/asks-list.md), listed to a master and a chat that may pin alone: 38,364 and 47,058.
   */
  'bridge.tools.master': 38_912 + RESOURCES_TOOLS + BOARD_TOOL,
  // And with N3's `host` too: 45,410.
  'bridge.tools.master.macAndAddons': 47_616 + RESOURCES_TOOLS + BOARD_TOOL,
  /**
   * agy's system-prompt append per thread (`_meta.antigravity.systemPrompt.append`, threads.ts systemPromptMechanics):
   * the notes, steer, away and computer mechanics and a master's block. Measured 2026-12-08.
   */
  'antigravity.implementation': 3_072,
  // Raised from 6,144 on 2026-12-19 by his playbook's share alone, as claude.master.
  'antigravity.master': 8_192,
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
  /**
   * A claude build thread's first message with the brief at its fullest. Lowered from 9,740 on 2026-12-19: it no longer
   * repeats the spawnable models and the supervising words its system prompt holds (measured 6,233, plus 10%).
   */
  'firstMessage.claude.implementation': 6_860,
  /** The one line under a message's skill pointers (slash.ts SKILL_NOTES_LINE): what keeps a skill's rules across a compaction. */
  'message.skillNotesLine': 256,
  /** The notes block a fresh window opens with after a compaction, at its fullest: `NOTES_AFTER_COMPACTION_MAX` of notes and the words around them. */
  'afterCompaction.notes': 17_408,
  /** The line a subagent's task ends with (eta/brief.ts `subBrief`), at its fullest with four-digit minutes. */
  'firstMessage.subagentBrief': 320,
  'firstMessage.codex.chat': 3_072,
  /** A Codex or Muse master's first message: its type's words and its block (sessions.ts). 5,737 before the playbook, 5,385 after (2026-12-19). */
  'firstMessage.codex.master': 6_144,
  /** A prototype's first message (threads.ts): measured 3,293 on 2026-12-06. */
  'firstMessage.codex.prototype': 4_096,
  'firstMessage.housePreamble': 2_048,
  /**
   * The `<batch-context>` block a batch thread's first message opens with (batchContext.ts), at its fullest: eight
   * rows, every title at its cap, a master on another computer. The block drops rows rather than pass it.
   */
  'firstMessage.batchContext': 1_792,
  /**
   * A master's sister (docs/agents/sister.md), added 2026-12-19: her whole system prompt (it replaces the harness's),
   * her tool server's tools/list, and the `<batch-now>` block ahead of each question, which drops rows rather than
   * pass 3 KiB (sister/reads.ts `SISTER_NOW_MAX`). Measured 2,521 (with the page and tell fences), 2,445 and 3,046 bytes.
   */
  // Raised from 3,072 on 2026-12-22: the line on `<head-start>` (whose words it holds, that an order there is never hers).
  'sister.prompt': 3_328,
  'sister.tools': 3_072,
  'firstMessage.sisterNow': 3_072,
  /**
   * The sister's `<head-start>` ahead of a question, at its fullest (sister/headStart.ts `SISTER_HEAD_START_MAX`, in
   * characters): her questions alone carry it, and after the first only what is new. 9,650 on his data, 2026-12-22.
   */
  'message.sisterHeadStart': 10_240,
  /**
   * The master's block on every request: the playbook's core and Away's report line (src/shared/playbook/core.ts),
   * held to the 3,293 bytes of the block it replaced. 2,941 on 2026-12-19.
   */
  'playbook.core': 3_293,
  /** One chapter of the playbook, read whole when a master opens it (src/shared/playbook/chapters.ts). */
  'playbook.chapter': 4_096,
  /** A top master's `<before-here>` block, its first message alone (playbook/facts.ts beforeHere drops whole sentences to stay inside). */
  'firstMessage.playbookFacts': 1_280
} as const satisfies Record<string, number>

export type PromptPart = keyof typeof PROMPT_BUDGET

/**
 * A real thread's first request by group of parts, in bytes, for a Claude build thread of this repo
 * (scripts/lib/realFirstRequest.ts names the groups; `bun run script:measure-real-first-request -- --budget` reads a
 * real thread's own record against them). These hold what the host does not write itself and so no unit test can
 * measure: Claude Code's own prompt and tools, the skills listing it builds from his skills, his servers' names.
 * Each is the measure of 2026-12-19 after the cut, plus about 15%.
 */
export const REAL_REQUEST_BUDGET = {
  'System prompt': 24_576,
  'Tool schemas': 49_152,
  'Deferred tool names': 12_288,
  // His skills' descriptions keep every trigger and never clause (drivers/claude.ts SKILL_LISTING_DESC_CHARS): 30,265 measured, as before the cut.
  'Skills listing': 34_816,
  'Instruction files': 26_624,
  Memory: 21_504,
  'First message': 22_528
} as const satisfies Record<string, number>

/**
 * The whole first request of a Claude build thread in this repo, in input tokens: about 61k measured after the cut
 * for a batch build (docs/agents/prompt-overhead.md), plus 10%. These budgets are read by
 * `measure-real-first-request --budget` alone: no test or gate runs it, since a real thread's record is needed.
 */
export const REAL_REQUEST_TOKENS = 67_000
