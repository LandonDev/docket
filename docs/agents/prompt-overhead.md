# What a fresh thread pays before it starts

Every thread's first model request carries a fixed overhead before the person's
first word: the harness's own system prompt and tools, the instruction files it
attaches, the host's mechanics and app tools, and the first message's wrapper.
When that overhead sits near the compaction threshold, the window refills to the
limit on every request and the thread compacts again and again (the thrash).
This file keeps the measured numbers; `bun run script:measure-first-request`
(scripts/measure-first-request.ts) makes them.

## Method

An isolated headless instance of the built tree with the gateway's shape trace
on (`TEMP_CODE_GATEWAY_SHAPE=1`, src/main/server/gatewayShape.ts) reads this
host's vault read-only. A detached worktree of the tree's HEAD is its project
(so its CLAUDE.md is the tree's) with the house preamble as the project's rules.
One chat thread per model at low effort is sent "Reply with the word ok and
nothing else." The first `[gateway:shape]` line of each thread on its own model
is its first request: every part by bytes, each scaled to the input tokens the
answer reported (a part's ≈ tokens is its share of the bytes times that total).
A `<system-reminder>` is split on its `Contents of <path>` headings, so each
instruction file is its own row. Muse Code talks to Meta itself, with no gateway
lane, so it has no row here.

Antigravity (`agy acp`) takes no gateway lane either. Its standing
instructions go in agy's system prompt (`_meta.antigravity.systemPrompt.append`,
docs/agents/antigravity.md), held by the `antigravity.*` and
`firstMessage.antigravity.implementation` rows of src/shared/promptBudget.ts
(about 2.2 KB for an implementation thread, 5.4 KB for a master). A
signed-in agy's first request, as its own answer reports it (measured on the box
on 2026-12-09, agy 1.5.26, Gemini 4 Neon at high, "Live proof" in
docs/agents/antigravity.md): 10,289 input tokens for a chat thread, 14,603 for a
Work chat.

What the isolated instance leaves out: its skills store is empty, so neither the
skill listing nor a `/skill` expansion shows (the sighting's listing was about
14k tokens; Codex's first message carried two design skills, about 15k tokens,
before skills went by pointer); and its auto memory is the project's memory dir
for the scratch worktree.

## The two sightings

- **Claude Opus 5.5 on the box (`NdDwla3D-WUO`).** The first request held
  167,400 input tokens on a 200k window. Project CLAUDE.md was ~121k tokens of it
  (296,940 characters, 72%), tool definitions ~21k, the skill listing ~14k, auto
  memory ~7k, the system prompt ~6k. After every compaction Claude Code attaches
  the instruction files again (29 `instructions` attachments in the CLI's
  transcript), so each window went from ~11.5k back to ~170k within one request.
  Claude Code's own guard ended five turns with "Autocompact is thrashing". CLAUDE.md
  grew from 7.9 KB on 2026-10-15 to 305 KB on 2026-11-10.
- **Codex gpt-6.1-sol on the Mac (`3Y4TQCSjiHQk`).** Turn 1 ran with
  `model_context_window` 258,400 (272,000 × 0.95, Codex's window for a model it
  has no metadata for) and every tool inline: 309,125 input tokens on its first
  request, a compaction after every request. Turn 2 had the model's metadata
  (475,000 = 500,000 × 0.95), tools in code mode, and a first request of 42,278.

## before on the box

2026-11-11, tempcode-box, tree c27aacf02, 2.1.311 (Claude Code), codex-cli 0.163.0. One thread per model at low effort, its first request.

### claude claude-sonnet-5-5

First request: 421,697 bytes, 160.8k input tokens of a 200.0k window (80.4%).

| Part | Bytes | ≈ tokens | Share |
|---|---:|---:|---:|
| Project CLAUDE.md | 305,539 | 116.5k | 72.5% |
| Tool definitions (27, 1 deferred) | 46,889 | 17.9k | 11.1% |
| Auto memory MEMORY.md | 18,401 | 7.0k | 4.4% |
| Other messages | 15,531 | 5.9k | 3.7% |
| System prompt | 14,947 | 5.7k | 3.5% |
| JSON framing and settings | 5,945 | 2.3k | 1.4% |
| User CLAUDE.md | 5,705 | 2.2k | 1.4% |
| The first message | 5,623 | 2.1k | 1.3% |
| Other system reminders (skills, deferred tools, context) | 2,778 | 1.1k | 0.7% |
| field:metadata | 212 | 81 | 0.1% |
| field:context_management | 59 | 22 | 0.0% |
| field:thinking | 42 | 16 | 0.0% |
| field:output_config | 16 | 6 | 0.0% |
| field:max_tokens | 6 | 2 | 0.0% |
| field:stream | 4 | 2 | 0.0% |

Tools by group: builtin 28,313, mcp:app 10,618, mcp:orchestrator 7,958.

### claude claude-opus-5-5

First request: 422,009 bytes, 160.9k input tokens of a 200.0k window (80.5%).

| Part | Bytes | ≈ tokens | Share |
|---|---:|---:|---:|
| Project CLAUDE.md | 305,539 | 116.5k | 72.4% |
| Tool definitions (27, 1 deferred) | 46,578 | 17.8k | 11.0% |
| Auto memory MEMORY.md | 18,401 | 7.0k | 4.4% |
| Other messages | 16,026 | 6.1k | 3.8% |
| System prompt | 14,947 | 5.7k | 3.5% |
| JSON framing and settings | 5,946 | 2.3k | 1.4% |
| The first message | 5,750 | 2.2k | 1.4% |
| User CLAUDE.md | 5,705 | 2.2k | 1.4% |
| Other system reminders (skills, deferred tools, context) | 2,778 | 1.1k | 0.7% |
| field:metadata | 212 | 81 | 0.1% |
| field:context_management | 59 | 22 | 0.0% |
| field:thinking | 42 | 16 | 0.0% |
| field:output_config | 16 | 6 | 0.0% |
| field:max_tokens | 6 | 2 | 0.0% |
| field:stream | 4 | 2 | 0.0% |

Tools by group: builtin 28,002, mcp:app 10,618, mcp:orchestrator 7,958.

### codex gpt-6.1-sol

First request: 109,380 bytes, 22.6k input tokens of a 475.0k window (4.8%).

| Part | Bytes | ≈ tokens | Share |
|---|---:|---:|---:|
| Developer messages | 56,151 | 11.6k | 51.3% |
| Tools in code mode (additional_tools) | 39,527 | 8.2k | 36.1% |
| User messages (AGENTS.md, context, the message) | 11,896 | 2.5k | 10.9% |
| field:client_metadata | 1,466 | 303 | 1.3% |
| JSON framing and settings | 190 | 39 | 0.2% |
| field:reasoning | 38 | 8 | 0.0% |
| field:prompt_cache_key | 36 | 7 | 0.0% |
| field:include | 31 | 6 | 0.0% |
| field:text | 19 | 4 | 0.0% |
| field:service_tier | 8 | 2 | 0.0% |
| field:parallel_tool_calls | 5 | 1 | 0.0% |
| field:store | 5 | 1 | 0.0% |
| field:stream | 4 | 1 | 0.0% |
| field:tool_choice | 4 | 1 | 0.0% |
| Tool definitions (0, 0 deferred) | 0 | 0 | 0.0% |

## before on the Mac

2026-11-11, the Mac, tree 2eb33144, Claude Code 2.1.312, codex-cli 0.164.0.

The Mac's Claude CLIs read `~/.claude/settings.json`, which sends them to the
Aliax shim and from there to the installed app, so the isolated instance's
gateway saw none of their requests and has no part table for them. The session
records give the totals: **Sonnet 159,445 and Opus 159,561 input tokens on a
200k window** (about 80%, as on the box). Cold Codex threads in the isolated
instance never reached a model: they reconnected on "workspace backend must use
an HTTPS origin without credentials" after unscoped discovery requests, so cases
(a) and (c) are unmeasured on the Mac. The warm case ran:

### codex gpt-6.1-sol (warm)

First request: 132,677 bytes, 27.9k input tokens of a 475.0k window (5.9%).

| Part | Bytes | ≈ tokens | Share |
|---|---:|---:|---:|
| Developer messages | 68,810 | 14.5k | 51.9% |
| Tools in code mode (additional_tools) | 49,545 | 10.4k | 37.3% |
| User messages (AGENTS.md, context, the message) | 12,603 | 2.6k | 9.5% |
| field:client_metadata | 1,379 | 290 | 1.0% |
| JSON framing and settings | 190 | 40 | 0.1% |
| field:reasoning | 38 | 8 | 0.0% |
| field:prompt_cache_key | 36 | 8 | 0.0% |
| field:include | 31 | 7 | 0.0% |
| field:text | 19 | 4 | 0.0% |
| field:service_tier | 8 | 2 | 0.0% |
| field:parallel_tool_calls | 5 | 1 | 0.0% |
| field:store | 5 | 1 | 0.0% |
| field:stream | 4 | 1 | 0.0% |
| field:tool_choice | 4 | 1 | 0.0% |
| Tool definitions (0, 0 deferred) | 0 | 0 | 0.0% |

Tool surface: code mode (additional_tools).

## Codex: the fallback first turn, reproduced or not

| Host | Case | First request window | Tool surface | Input tokens |
|---|---|---:|---|---:|
| box, 0.163.0 | (a) cold | 475,000 | code mode | 22.6k |
| box, 0.163.0 | (b) adopts a warm app-server | 475,000 | code mode | 22.7k |
| box, 0.163.0 | (c) scratch CODEX_HOME, no models cache | 475,000 | code mode | 21.8k |
| Mac, 0.164.0 | (a) cold | not measured: the HTTPS-origin error | | |
| Mac, 0.164.0 | (b) adopts a warm app-server | 475,000 | code mode | 27.9k |
| Mac, 0.164.0 | (c) scratch CODEX_HOME | not measured: the HTTPS-origin error | | |

No case gave 258,400. The sighting's first turn stays unexplained in detail;
what the runs add is that a cold Codex 0.164 start whose discovery requests go
unscoped can fail to reach its backend at all, which fits "the models fetch
failed" better than a race. The driver now holds the first turn until
`model/list` names the thread's model (250 ms steps, 10 s at most, a stalls.log
line at the cap) and logs a first turn that still reports the 258,400 window for
a listed model; the host's thrash guard catches a recurrence either way. Warm
adoption needs no models check: the warm case read the model's metadata on both
hosts.

## after on the box

2026-11-11, tempcode-box, tree 62ed51c34, 2.1.311 (Claude Code), codex-cli 0.163.0. One thread per model at low effort, its first request.

### claude claude-sonnet-5-5

First request: 124,491 bytes, 45.8k input tokens of a 200.0k window (22.9%).

| Part | Bytes | ≈ tokens | Share |
|---|---:|---:|---:|
| Tool definitions (27, 1 deferred) | 46,889 | 17.2k | 37.7% |
| Auto memory MEMORY.md | 18,401 | 6.8k | 14.8% |
| Other messages | 15,531 | 5.7k | 12.5% |
| System prompt | 14,947 | 5.5k | 12.0% |
| Project CLAUDE.md | 12,986 | 4.8k | 10.4% |
| User CLAUDE.md | 5,705 | 2.1k | 4.6% |
| The first message | 5,623 | 2.1k | 4.5% |
| Other system reminders (skills, deferred tools, context) | 2,962 | 1.1k | 2.4% |
| JSON framing and settings | 1,108 | 407 | 0.9% |
| field:metadata | 212 | 78 | 0.2% |
| field:context_management | 59 | 22 | 0.0% |
| field:thinking | 42 | 15 | 0.0% |
| field:output_config | 16 | 6 | 0.0% |
| field:max_tokens | 6 | 2 | 0.0% |
| field:stream | 4 | 1 | 0.0% |

Tools by group: builtin 28,313, mcp:app 10,618, mcp:orchestrator 7,958.

### claude claude-opus-5-5

First request: 124,803 bytes, 45.9k input tokens of a 200.0k window (22.9%).

| Part | Bytes | ≈ tokens | Share |
|---|---:|---:|---:|
| Tool definitions (27, 1 deferred) | 46,578 | 17.1k | 37.3% |
| Auto memory MEMORY.md | 18,401 | 6.8k | 14.7% |
| Other messages | 16,026 | 5.9k | 12.8% |
| System prompt | 14,947 | 5.5k | 12.0% |
| Project CLAUDE.md | 12,986 | 4.8k | 10.4% |
| The first message | 5,750 | 2.1k | 4.6% |
| User CLAUDE.md | 5,705 | 2.1k | 4.6% |
| Other system reminders (skills, deferred tools, context) | 2,962 | 1.1k | 2.4% |
| JSON framing and settings | 1,109 | 408 | 0.9% |
| field:metadata | 212 | 78 | 0.2% |
| field:context_management | 59 | 22 | 0.0% |
| field:thinking | 42 | 15 | 0.0% |
| field:output_config | 16 | 6 | 0.0% |
| field:max_tokens | 6 | 2 | 0.0% |
| field:stream | 4 | 1 | 0.0% |

Tools by group: builtin 28,002, mcp:app 10,618, mcp:orchestrator 7,958.

### codex gpt-6.1-sol

First request: 109,648 bytes, 22.7k input tokens of a 475.0k window (4.8%).

| Part | Bytes | ≈ tokens | Share |
|---|---:|---:|---:|
| Developer messages | 56,152 | 11.6k | 51.2% |
| Tools in code mode (additional_tools) | 39,527 | 8.2k | 36.0% |
| User messages (AGENTS.md, context, the message) | 12,163 | 2.5k | 11.1% |
| field:client_metadata | 1,466 | 304 | 1.3% |
| JSON framing and settings | 190 | 39 | 0.2% |
| field:reasoning | 38 | 8 | 0.0% |
| field:prompt_cache_key | 36 | 7 | 0.0% |
| field:include | 31 | 6 | 0.0% |
| field:text | 19 | 4 | 0.0% |
| field:service_tier | 8 | 2 | 0.0% |
| field:parallel_tool_calls | 5 | 1 | 0.0% |
| field:store | 5 | 1 | 0.0% |
| field:stream | 4 | 1 | 0.0% |
| field:tool_choice | 4 | 1 | 0.0% |
| Tool definitions (0, 0 deferred) | 0 | 0 | 0.0% |

Tool surface: code mode (additional_tools).

## What changed

| | before | after |
|---|---:|---:|
| Claude Sonnet 5.5, first request | 160.8k of 200k (80.4%) | 45.8k of 200k (22.9%) |
| Claude Opus 5.5, first request | 160.9k of 200k (80.5%) | 45.9k of 200k (22.9%) |
| Codex gpt-6.1-sol, first request | 22.6k of 475k (4.8%) | 22.7k of 475k (4.8%) |

The project CLAUDE.md went from 305,539 bytes (~116k tokens) to an index of
about 13 KB, which took a Claude thread's first request well under the 35% of
its window this work aimed for (a real thread also carries the skill listing,
about 14k tokens, which the isolated instance has none of: about 60k, 30%). The largest parts left are the tool
definitions (the CLI's own, the app server and the orchestrator) and the auto
memory index. Codex was already small on this host: its tools ride in code
mode once it has the model's metadata. The Mac's after-run was not made: its
isolated instance sees neither the Claude requests (they go through the Aliax
shim) nor a cold Codex start (see "before on the Mac").

**Tool words.** Lane N2 (2026-12-10) gave `app_list_threads` `hosts` and `query` in place of a search tool of its own,
and trimmed the list and read tools' words to stay inside `claude.appTools` and `bridge.tools.master`, each within
a few bytes of its budget before.

**The brief on expected time** (2026-12-17, docs/agents/etas-briefs.md). A build thread's block lost the habit
sentence of 2026-12-08 and its one line of history (240 bytes and up to 76) and gained three lines: 315 bytes with
no number, 611 at their fullest; a thread that may spawn gained one sentence of 101. A Codex build's first message
is 4,822 bytes with a bare brief and 5,126 at its fullest, so `firstMessage.codex.implementation` went from 5,120
to 5,632, once. A Claude build's is 8,548 and 8,852: its new row `firstMessage.claude.implementation` is 9,740,
the measure and a tenth. A subagent's task ends with one line, 233 bytes as written and 247 with four-digit
minutes, under `firstMessage.subagentBrief` (320). All are measured by src/main/server/promptBudget.test.ts on
the words `threadPreamble` builds. `script:measure-first-request` was not run before or after: it needs a built
tree and a live request per model, and this change adds bytes to the first user message alone, which the test
counts exactly.

**His clock** (2026-12-25, docs/agents/etas.md "His timezone"). A thread that talks to him reads one line on whose
hour to say, 108 bytes where this computer keeps his zone and about 170 where it does not; a subagent reads none, nor
does any thread where his desktop has not said a zone. The budgets are held with the line on. Two sentences on
supervising subagents went from every Claude prompt in the same week, 167 bytes.

**The batch block** (2026-12-19, docs/agents/master-threads.md). A root thread with a master opens with
`<batch-context>` after the project block: 258 bytes for a batch's first thread, 595 with the master and three
batch-mates named, 1,554 at its fullest (a far master, eight rows, titles cut at 60 code points), under
`firstMessage.batchContext` (1,792); src/main/server/promptBudget.test.ts measures the fullest. A thread adopted
after its first message pays the same block once, in the next message its harness takes. The project block
loses a row for each batch-mate and for the master, so a full batch's first message grows by less than the block.
A thread with no master pays nothing: `script:measure-first-request` on the box, before (e91492b7b) and after, has
"The first message" at 5,894 bytes for claude-fable-5-2 and 6,021 for claude-opus-5-5 both times. The whole
request read 178,690 then 162,309 bytes, and 174,455 then 158,398: the 16 KB between is the row of the CLI's own
reminders (18,056 then 2,006 bytes), no part of what the host sends; why it moved was not traced. The Codex lane
saw no first request on either tree.

**A master's first request** (2026-12-19, [master-playbook.md](master-playbook.md)). Measured with
`script:measure-first-request --master --reasoning high` on the box: each thread pinned as a master at its create, on
its own copy of the vault. "Before" is origin/master at 12bdcc76f, with a plain chat on the same tree beside it; "after" is the playbook's core, chapters and tool (40 tools in place of 39).

| Model | Thread | Whole request | Tool definitions | `mcp:app` | System prompt |
|---|---|---:|---:|---:|---:|
| claude-opus-5-5 | chat, before | 158,512 | 49,998 | 11,762 | 16,363 |
| claude-opus-5-5 | master, before | 174,147 | 62,275 | 24,039 | 19,348 |
| claude-fable-5-2 | chat, before | 163,009 | 50,309 | 11,762 | 20,889 |
| claude-fable-5-2 | master, before | 178,124 | 62,586 | 24,039 | 23,874 |
| claude-opus-5-5 | master, after | 170,684 | 59,699 | 21,463 | 18,996 |
| claude-fable-5-2 | master, after | 175,181 | 60,010 | 21,463 | 23,522 |
So a Claude master paid about 3.0 KB more prompt and 12.3 KB more tools than a chat; with the playbook its first request is 2.9 to 3.5 KB smaller than before, the `playbook` tool included. Codex's request was not seen on
an isolated copy: its CLI refused the copied sign-in ("selected workspace missing from routing discovery"). Its
master's first message is the part the host writes, measured in process by promptBudget.test.ts
(`firstMessage.codex.master`): 5,737 bytes before, 5,385 after. In process, the Claude master's system-prompt
append went from 11,409 to 11,057 bytes, agy's from 6,113 to 5,761, and the `app` server's full master list (every
tool loaded, `claude.appTools.master`) from 35,305 to 32,797 with the `playbook` tool in it. After the review
(steering by id, what `plan_threads` takes, the two lines of what he likes) the core grew by 242 bytes: the Claude
append is 11,299, agy's 6,003, Codex's first message 5,627, all still under before; the live rows above are from
before that change and were not run again. Asking a master for a status at nearly every reply (2026-12-20) added 44
bytes to the core (3,243 of 3,293) and 56 to `post_status`'s words, which every thread's tools carry
(`claude.appTools` 26,960 of 28,928, `bridge.tools` 32,034 of 33,024). The talking chapter grew by 42 bytes and
rides only a `playbook` read; the 302-byte quiet reminder (`STATUS_QUIET_LINE`) rides only the turn after two
replies with no status.

**Sizing an entry.** The index grew back to 39,998 of its 40,000 bytes by 2026-12-06 and was cut to about 29.6 KB by
moving the Work entry's pillar detail into the pillars' own work-*.md files. An entry holds what a thread must
know before it touches the subject, and the link: about 150 bytes for a new subject, at most a five-word gloss per
link in a list; the detail goes to the linked file.

## A real thread (2026-12-19)

`script:measure-first-request` measures a bare thread: no skills, add-ons, servers of his, batch or master. A real
thread's first request was 77k to 83k tokens in December, not the 45.9k above. `bun run
script:measure-real-first-request -- "<label>=<file>@<window>" …` reads a thread that really ran, from the record
its own harness keeps: Claude Code writes each request's system blocks and tools (`api-request-shape`) and its
messages (`api-request-blob`) into its transcript (`<config dir>/projects/<cwd>/<native_id>.jsonl`); Codex writes
every input item into its rollout (`~/.codex/sessions/Y/M/D/rollout-…-<native_id>.jsonl`). Nothing is sent and the
app's database is not opened. Each part's tokens are its share of the bytes times the input tokens the first answer
reported. `--budget` holds a Claude thread to `REAL_REQUEST_BUDGET` and `REAL_REQUEST_TOKENS`
(src/shared/promptBudget.ts) and exits 1 naming the parts over: run it on a thread started after a change to what a
first request carries. Nothing runs it for you: no test or gate holds these two, since they need a real thread's
record. The host-written parts are held by src/main/server/promptBudget.test.ts and the index by claudeMdBudget.test.ts. The parser is scripts/lib/realFirstRequest.ts, its test beside it.

### Before, batch build threads of this repo

| Part | Fable 5.2, 200k | Fable 5.2, 1M | Opus 5.5, 200k | Opus 5.5, 1M | GPT-6.3 Astra |
|---|---:|---:|---:|---:|---:|
| System prompt | 8.2k | 7.9k | 6.5k | 6.1k | 4.9k |
| Tool schemas | 19.1k | 19.5k | 19.2k | 18.7k | 7.2k |
| Deferred tool names | 2.0k | 3.2k | 2.0k | 1.6k | 945 |
| Skills listing | 11.4k | 11.7k | 11.7k | 11.8k | 2.1k |
| MCP servers | 444 | 1.2k | 448 | 1.1k | 0 |
| Instruction files | 17.4k | 17.8k | 17.5k | 17.7k | 714 |
| Memory | 6.9k | 7.0k | 6.9k | 6.8k | 0 |
| First message | 9.6k | 8.9k | 9.1k | 7.5k | 6.2k |
| Context | 6.7k | 720 | 6.8k | 644 | 0 |
| Environment | 349 | 357 | 351 | 331 | 88 |
| **Whole request** | **82.1k** | **78.2k** | **80.7k** | **72.4k** | **22.1k** |

Where the bytes were, on Claude: tool schemas 50.7 KB (Claude Code's own 30.1, the app's 12.2, the orchestrator's
8.4); the project CLAUDE.md 40.1 KB; the skills listing 30.3 KB (85 skills, each description up to 1,536
characters); the first message 23 to 25 KB, 2.1 KB of it the spawning words the system prompt already holds; the
memory index 18.3 KB; and in 67 of 298 threads a git status of 6 to 18 KB, the last release commit's subject (16 KB
for v537's notes).

### After, on an isolated instance of the branch

One implementation thread per model at high effort, his 54 skills in the store, the house preamble as project
rules, no master (so no batch block or master's rules: about 5.2k tokens a real batch build adds back).

| Part | Fable 5.2, 200k | Fable 5.2, 1M | Opus 5.5, 200k | Opus 5.5, 1M |
|---|---:|---:|---:|---:|
| System prompt | 7.8k | 7.8k | 6.2k | 6.2k |
| Tool schemas | 15.2k | 15.2k | 15.2k | 15.2k |
| Deferred tool names | 396 | 396 | 399 | 399 |
| Skills listing | 4.2k | 4.2k | 4.4k | 4.4k |
| MCP servers | 548 | 548 | 552 | 552 |
| Instruction files | 8.3k | 8.3k | 8.4k | 8.4k |
| Memory | 6.9k | 7.0k | 7.0k | 7.0k |
| First message | 3.5k | 3.6k | 3.7k | 3.7k |
| Context | 649 | 649 | 654 | 654 |
| Environment | 610 | 610 | 614 | 615 |
| **Whole request** | **48.3k** | **48.3k** | **47.1k** | **47.2k** |

These threads listed skills with a 120-character cap, since withdrawn (below): with the listing whole again (30,106
bytes measured with the real CLI, 7.2k tokens more) they read 55.5k and 54.3k, and a real batch build about 60k
(Fable 60.7k, Opus 59.5k): 30% of a 200k window, from 41%. What is left is mostly Claude Code's own (its prompt
4.6k, its 11 built-in tools 11.4k, which the SDK cannot defer), the skills listing (11.4k), the memory index (6.9k)
and the index (6.1k). Codex's request (GPT-6.3 Astra, 22.1k) did not change: nothing it is sent was touched.

### What was cut, and what holds it

| Part | The change | Held by |
|---|---|---|
| The index | CLAUDE.md is an 18 KB index: 400 bytes of words an entry. The names its entries carried (files, functions, flags) moved whole to [index-names.md](index-names.md) | scripts/claudeMdBudget.test.ts |
| The skills listing | Not cut. A 120-character cap (30,106 bytes to 10,760) dropped "Use when", "Only runs when explicitly invoked" and "never" clauses from 35 of the 78 descriptions, which tell the model when to call a skill and when not to. The cap is now 1,460 (`SKILL_LISTING_DESC_CHARS`), where the farthest clause ends (1,436, Claude Code's own dataviz): the listing is what it was. The saving left is his to choose: a skill scoped to the workspace that uses it is listed nowhere else (the Cosmic and LifeOS skills are listed in every workspace today) | userServers.test.ts over drivers/fixtures/skill-clauses.json (each real description's length and clause end; his skills' words left out, the repo is public) |
| The app's tools | app_start_thread, html_preview, html_render, links_propose and app_linked_workspaces go by name on a thread that builds, plans, researches or runs for a parent, and load on its first tool search for them; a master and a root chat keep them loaded (apptools.ts `frontThread`). Of 500 threads, 11 started a thread and 18 showed a page | `claude.appTools.loaded`, `.loaded.front` |
| The orchestrator's tools | answer_agent and list_hosts by name; a spawn batch entry says its fields once (`spawnEntryShape`): 8,403 bytes to 6,479 | `claude.orchestratorTools.loaded` |
| The Mac's and the computer tools | By name on a thread that inherited its Mac from its parent or its starter, until it uses one; a thread with its own switch keeps all 12 loaded (macTools.ts `loadsTools`). Of 1,081 such threads on the box in five days of December, 13 called a Mac tool and 3 a computer tool. The first request of the real CLI: 25,331 bytes of schemas to none | macTools.test.ts, computer/mcp.test.ts |
| The first message | A Claude thread's spawn note says the rule and points at its system prompt for the models and supervising (threads.ts `spawnNote`): 8,852 bytes to 6,233. Codex, Muse and agy still read both there | `firstMessage.claude.implementation` |
| The git status | A release commit's subject holds the notes' first 100 characters, the notes go in its body (releaseCheck.ts `releaseMessage`) | releaseCheck.test.ts |

Nothing was taken out of reach: every tool is listed by name and loads on a tool search, every skill is listed whole
and opens by its path, and the index's names are one grep away.

### Skills across a compaction

A skill run through Claude Code's Skill tool is attached again after every compaction (`invoked_skills`), up to
20,000 characters each. The thread "Clear a Needs you…" compacted 45 times in 5 hours with emil-design-eng (27 KB,
cut to 20,000 characters), impeccable and better-ui attached after each: 40 KB, about 15k tokens of each fresh
window, and it ran the cut skill again 22 times. A `/skill` in a message now points Claude Code at the skill's file,
as it did Codex, Muse and agy: a tool result, which a compaction's summary replaces. One line under the pointers
(slash.ts `SKILL_NOTES_LINE`, held by `message.skillNotesLine`) says so and asks the thread to keep the rules it means
to follow under a "Skills" heading in its notes, which come back after every compaction. A leading `/skill` is still
Claude Code's own to run, and a Work thread's Claude Code keeps the Skill tool, which reads inside the fence.

The trade: a skill read by path does not come back after a compaction, so a long UI build keeps a design skill's rules
only as its notes hold them (the proof thread listed five from its notes after `/compact`). A skill run as a leading
`/skill`, or through the Skill tool, still comes back whole after each.

### Notes after a compaction

The `<thread-notes>` block a fresh window opens with holds at most 16 KB of notes (shared/notes.ts `boundNotes`,
`NOTES_AFTER_COMPACTION_MAX`; held by `afterCompaction.notes`). Nine notes files in ten were under 4.1 KB and go
whole; two masters' had reached 196 KB and 490 KB, sent whole into every window a compaction had just emptied.

## A master's sister

Her request drops what a thread carries (docs/agents/sister.md): her own system prompt in place of the harness's
(`sister.prompt`, 2,100 bytes), one server of five reads (`sister.tools`, 2,445 bytes) and tool search as her only
built-in, no CLAUDE.md, memory, skills or settings (`settingSources: []`), and a lead block of at most 3,046 bytes
(`firstMessage.sisterNow`), all held by src/main/server/promptBudget.test.ts. Since 2026-12-22 her first question also
carries `<head-start>`, at most 10,000 characters (`message.sisterHeadStart`), and a later one only what is new. On
the wire, on his data: 11,352 tokens for her first request without it, 16,134 with it whole (scripts/proof-sister.ts
`--head-start`). It rides her questions alone: no other thread's request moved.

## One kind of thread

A project thread of the one kind (workspace-links.md, "One kind of thread"; on in every job unless he turned it off, never in Purdue) carries its repo's `CLAUDE.md` and `.claude/CLAUDE.md`, as
a code thread in that repo does, under one short heading each; nothing else is added. `oneKind.standing` holds the
headings (src/shared/promptBudget.ts, measured in src/main/server/promptBudget.test.ts).

## Workspace grant overhead

`bun run script:measure-first-request --workspace-grants` runs offline.
The 140-tool stand-in costs 5,909 bytes of deferred Claude names.
Adding 25 tools from a second server brings this to 6,774 bytes.
The test checks the 6,144-byte single-server cap and a combined average
of at most 43 bytes per name, including separators. The bridge adds
only `addon_find` and `addon_call`, 907 bytes for either case. These
figures measure registration overhead, not model tokens.

## The server tools

A thread with no server open to it pays nothing for them, but one name (`server_setup`) behind Claude's tool search
([servers.md](servers.md) "The tools"). With one, a Codex, Muse or Antigravity thread carries the list on every request,
7,310 bytes (`servers.tools`), and each reads one line, 202 (`servers.line`). The guide, 1,336 bytes, comes with the
first call and not before (`servers.guide`). Leaving the lengths out of the listed shapes took the list from 6,809
to 6,192; links between servers and `server_web` came after.
