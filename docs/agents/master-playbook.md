# The master's playbook

What a master knows when it starts, and where it looks up the rest. Plan: `.temp-code/plans/r7-playbook.md`
(round seven, part B). Built so far: slice 0 (the measure), slice 1 (the core, the chapters and the tool), his own
page (slice 2, "His page" below) and Lowest effort (slice 8's first switch); the ledger of past batches (slice 5)
and suggestions from past work (slice 6) below too. The looks (slice 3) and the page's screen (slice 4) are later builds.

The rule over all of it: the playbook is what a master knows, never a limit on a thread. Nothing here refuses a call
or tells a thread how to work; the few things that must hold are held by the host in other plans (the run plan's
Start, the Outbox's press).

## The core

`playbookCore(job)` (src/shared/playbook/core.ts) is the master's block: `MASTER_MECHANICS` and
`masterMechanicsFor` (orchestration.ts) are the core and Away's report line, with `JOB_MASTER_NOTE` and
`SUB_MASTER_MECHANICS` after it as before. It says, in this order: what a master is; real work goes to real
threads (`app_start_thread`), `spawn_agent` is for its own errands, and the supervision tools reach every batch
thread by its id; open with the plan (`plan_threads` takes a title, type, minutes and what a thread waits for; the
models and computers go to him in words until the run plan lands; no review is ordered unless he asks); let reports wake it, a question is not a
go; what is its own (no code while a thread is live, archive never delete, its tools before his hands, the end steps
through `batch_rules`, never the gate or release from here or by a thread); what he likes (the batch spread over all
his computers, `move_thread` with the branch pushed first; threads run only the tests they touched, since each
landing runs the repo's typecheck and guards); how to tell him (`post_status`, `needs_you`, times from reports); his word wins; and the list of
chapters, each with the moment to open it. "What he likes" is said as his liking, not as a rule: nothing here stops
a thread.

- **Where it rides.** Claude reads it in the system prompt, now **before** the subagent block (`mechanicsFor`), so
  "real threads" is read before `spawn_agent`. agy reads it in its system-prompt append, Codex and Muse once in
  their first message, after their type's words, as before. Its words name no position ("below"), so each order
  reads true.
- **The list comes from the table** (`chaptersFor`), so the core and the chapters cannot drift. A master whose batch
  came from a job (`fencedSession`) is listed the `work` chapter too.
- **Budget.** `playbook.core` (src/shared/promptBudget.ts) holds the core and Away's line to the 3,293 bytes of the
  block it replaced; it is 3,287.

## The chapters

`CHAPTERS` (src/shared/playbook/chapters.ts), each its own file under `chapters/`, each at most 4,096 bytes
(`playbook.chapter`). Written from master-threads.md and the research of 2026-12-19
(`.temp-code/reports/r7-how-masters-ran-work.md`): what each thing is, when it is right, and what masters did by
hand in its place.

| Chapter | Open when |
|---|---|
| `rounds` | before the first `plan_threads`: threads or subagents, how many, what waits, plan first or build |
| `show` | before a build that changes what he sees: a look round, pictures on his data before a release |
| `models` | before naming a model, and when one is limited |
| `computers` | before work goes to a Mac or PC, and when one drops: the app places build threads by load, `list_hosts`, `needs`, `restart_elsewhere` |
| `reviews` | before ordering or judging a review: none by default, and never one added to a brief unasked |
| `trouble` | a limit, an error, a stalled thread, a failed step: each `<batch-report>` and the next move |
| `ending` | before `batch_rules`, and at the last landing: steps by kind of project, what done means |
| `talking` | status, Needs you, Away, a night run, his questions |
| `handover` | the window fills, or the batch is done: notes, a successor with `from`, sub-masters |
| `tools` | every tool a master has, and what each replaces by hand |
| `work` | a batch that came from a job (listed to such a master alone) |

## The tool

`playbook { chapter? }`, read-only, master only (src/shared/playbook/tool.ts `playbookAnswer`, orchestration.ts
`playbookFor`). A chapter's text; no chapter, or an unknown one, answers the list; a thread that is no master now is
refused. `job` comes from the live row, so a Work master reads `work` and a code master is told no such chapter.

- **Claude:** the `app` server lists it beside `plan_threads` (apptools.ts), loaded for a master, deferred for a
  chat that may pin itself, and allowed in `APP_TOOLS`.
- **The bridge:** `MASTER_TOOLS` in scripts/app-mcp-bridge.mjs (a master alone, never a chat that may pin),
  `METHOD_FOR.playbook` → `app.playbook` (contract.ts, capabilities.ts `local`, index.ts). app-bridge.test.ts holds
  the bridge's words to the shared ones.
- **Room for it.** `batch_rules`' description lost its long account to the `ending` chapter (both paths), and
  Claude's `standing` parameter lists as an open object, as the bridge's does: `Batches.rulesTool` checks it against
  `StandingPatchSchema` and refuses with the field's path, as before. Claude's `batch_rules` went from 6,243 to
  3,255 bytes.

## Pointers where the need is

A `<batch-report>` names the chapter for its moment (batch.ts `pointer`, `withPointer`): a failed or blocked report
ends `(playbook: trouble)`, a thread whose host dropped `(playbook: computers)`, the done report
`(playbook: ending)`. Other done reports carry none.

**A gap, accepted.** `batch_rules`' words ("A master's playbook('ending') has the full account") and these pointers
are also read where no `playbook` tool is listed: on the bridge, a chat that may pin itself, and a Codex or Muse master
started before this change, until its harness starts again. Both are rare and short-lived; listing the tool to every
chat that may pin would cost every such chat's request.

## Measured

`bun scripts/measure-first-request.ts --master --reasoning high --tree <dir>` pins each thread as a master at its
create (`session.create { master: true }`) and runs it on its own copy of the host's vault (deleted after), with
the hub's and phone's keys stripped. The numbers are in prompt-overhead.md "A master's first request".

## Proof (2026-12-19)

Real Fable 5.2 High 1M masters on isolated instances, three on today's tree and three on this one, the same ask,
their started threads held in the queue (handoff: `.temp-code/reports/r7-playbook-core-handoff.md`). Every playbook
master opened five or six chapters unprompted before its first plan. With a plan file in the ask both sides planned
the same batch; with an open ask the playbook masters planned first and put a look round before each screen build
(3 of 3), where today's did neither (planned first 1 of 3, looks 0 of 3). The open ask is the evidence; the plan-file
ask is only a check that nothing broke, since both sides read the playbook plan, which holds the draft core and the
chapter table. On the open ask the started threads exited at once on the isolated copy, on both sides, so only each
master's first plan counts.

## Open

- His second most repeated order, high effort and 1M (208 lines), is only in the `models` chapter. No proof run went
  below high; his page (slice 2) is where it would be said to every master as his own line.
- A master's moments at a batch's end and when a computer drops were never reached in the proof (first turns only).

## Tests

src/main/server/playbook.test.ts (the list equals the table; a job's chapter only for a job; the core and each
chapter within budget; every tool a master is listed on the bridge, and every tool Claude's two servers register, is
named in `tools`; the answers; the rules a master must
hear, real threads before `spawn_agent`); promptBudget.test.ts (`claude.appTools.master`, `firstMessage.codex.master`,
`playbook.core`, `playbook.chapter`); app-bridge.test.ts (the bridge's copy); orchestration.test.ts (the block
first on Claude); batch.test.ts (the pointers).

## His page

His ways in his words, one page for everywhere and one per workspace (`src/shared/playbook/page.ts`). A page holds
what a master's standing rules hold (a recipe by role, the review bar, tests, the ask setting), his lines and the
Lowest effort switch. Each line reaches a master alone (`master`) or its batch threads too (`batch`); a line is at
most 500 characters, a page at most 64 lines.

**Stored and synced.** `settings` keys `playbook` and `playbook:<workspaceId>`, written through the registry's synced
setter (`PlaybookPages`, `src/main/server/playbook/pages.ts`). RulesSync carries it as the kind `playbook.get` /
`playbook.set`: the box holds the one copy, his own computers follow it, a workspace is matched by `linkId`. It is the
first feature kind that syncs every shared scope (`scoped`), seeded once per scope (`playbook.get:<linkId>`), so a
host older than `rulesSync.playbook` (HOST_FEATURES) is skipped, never failed. A managed computer gets none
(`clearHere`, and `playbook.get` is no follower read on its link). With the box out of reach a write is refused in
words, as rules are. A Work job's part (matched by sector, kept on its home) is slice 9: today a Work workspace's page
is its own host's.

**Under every master.** Two levels under the first master of a chain (`MasterRules.baseOf`, the `pageBase` dep):
the defaults, everywhere, the workspace, then each master. A master's own recipe, bar, tests and ask still win. His
batch lines are a field of their own, `EffectiveRules.his`: `overlayStanding` never replaces them, so a master that
sets `lines` keeps his. A sub-master reads them through its chain.

**What reads it, and the bytes.**
- A top master reads `## His playbook` after its own block (`masterMechanicsFor` → `SessionRegistry.playbookBlockFor`):
  the sentences for the rules his page sets, then every line, both reaches, at most 2,048 bytes
  (`share.ts MASTER_SHARE`). Lines past the cap are counted in one closing line, never cut. Claude and Antigravity read
  it fresh at every start; Codex and Muse in their first message.
- A batch thread reads his batch lines first in its standing block (`standingBlock`), at most 1,024 bytes
  (`BATCH_SHARE`).
- An empty page sends nothing: `pageBase(null, null)` is `DEFAULT_STANDING` and the master's block is `''`
  (playbook.test.ts "an empty page changes no byte"). `claude.master` and `antigravity.master` were raised by 2,048 for
  the share alone; promptBudget.test.ts measures a master with both pages full.

**When he changes it.** `SessionRegistry.setPlaybook` writes through `MasterRules.pageChanged`: every master whose
rules moved tells its batch once, by the path a rule change already takes (`changeLine`, which now diffs `his`). A
top master hears the page whole, once, ahead of its next message (`PlaybookPages.catchUp` from `takeNotices`), when it
differs from what it last read: a digest kept as `playbookHeard:<masterId>`, written when its prompt is built with the
block and when the notice was handed over. A Codex or Muse master's digest is dropped at a compaction, so it reads the
page again. A running master from before the page hears it once when the page first holds something.

**Adding a line never loses one.** `playbook.addLine` on a computer that follows the box goes to the box as itself
(`RulesSync.forwardAddLine`) and is appended to the page the box holds; the computer then follows. A whole page sent
from a copy that had not yet heard another computer's press would drop it. `playbook.set` stays a whole page (his
editor, slice 4).

**Who writes it.** `playbook.set` and `playbook.addLine` (contract.ts, `admin`) are his press alone
(`playbookPressRefusal`, `src/main/server/playbook/press.ts`): his window's socket (it said the boot's window secret,
named no thread, on a computer with his desktop), or a client key of his that may approve and is not pending. A
computer's link passes: it relays a write its own host judged (RulesSync's forward and seed). A thread's shell, a
script, a tool and an MCP key are refused. No tool writes the page; `batch_rules` cannot. `playbook.addLine` adds his
words (or a part of them) at the end of the page, reach `batch` unless named, with the message it came from; the
same text twice is one line. The press in the transcript is still to build.

## His page in the window

"Your ways", One Docket's page of his playbook (`src/renderer/src/oneDocket/features/playbook/`; look A of
`.temp-code/reports/r7-playbook-looks.md` with look C's side column). The old layout has no screen for it.

- **Where.** Pages lists "Your ways" once: with the workspace in front, else among Docket's pages
  (`features/pages/directory.ts`, `useDirectory`). Settings → New threads → Masters has the one row that opens it
  (`surfaces/settings/Ways.tsx`, map row `defaults.ways`, need `oneDocket`): Settings keeps none of its values. Both
  go through `lib/yourWaysPort.ts`, so the old layout draws no row and imports no One Docket; a row listens for the
  page mounting (`useYourWaysMounted`).
  The page covers the frame's content rows as Away history does (`YourWays.tsx`); Back, Escape with nothing above it
  and a press in the top row close it, and the pane under it keeps its thread and drafts.
- **Its parts** (`ways.ts` `levelsOf`): Everywhere, then each member of the workspace in front, its job first, then
  each repo, each named as the workspace names it. A master reads everywhere's part and the part of the member it
  starts in. Opened outside a workspace the page has everywhere's part alone.
- **Which computer it asks** (`useWays.ts`): the home of his playbook, the box when this window has its own link to
  it, else this window's own server, which forwards a write to the box. A member with no row there is asked on the
  first computer in reach that has one. Every write answers the part as the computer now holds it, which replaces
  that part alone on the page.
- **A line** is a row that opens its dialog (`LineDialog.tsx`): its words, where it is read, and by whom (masters and
  threads, or masters). Under a line the row says only what differs: "Masters only", and the thread it was kept from.
  The row's menu has Edit…, Move up, Move down, Move to another part and Remove. A move between parts writes the part
  it goes to first, then the part it left. Remove is at once, with Undo on its toast. A new line is added by the
  computer (`playbook.addLine`); an edit, a move and a reorder write the part whole (`playbook.set`). A refusal is
  said under the part, or in the dialog, in the computer's words.
- **Lowest effort** is the page's one setting, read from everywhere's part: Off, Medium, High, Extra high.
- **A new master reads** (`carryOf`): one row per workspace part, with its lines and the bytes of the block against
  the 2,048 share; a press shows the block itself, as `masterPlaybookBlock` makes it. Past the share a line in the
  list says where the cut falls ("A new master reads the lines below as a count"), so he orders what is always read.
- **Noticed here** and **Before here** come through one file, `learnedPort.ts`, from the same computer. Before here
  is `playbook.facts` by the workspace's key (`code:<linkId>`, `job:<sector>`; the page has no master's thread to
  name): the facts as the sentences a master reads, never the Now lines, with how many days and which computer.
  Noticed here is "Suggestions from past work" below: `playbook.suggestions.list` for each part the home computer
  holds (`offeredParts`, ways.ts), each line with its evidence's words and, where the workspace has several parts,
  the part it is for. Add is `playbook.suggestions.accept` and Dismiss `.dismiss`, by the preview's id, for that
  part alone: a part kept on another computer is offered nothing here, and no offered line is put in Everywhere.
  A window that may not press asks for no offer.
- **A window that may not write** (`capsMay` on `playbook.set`) reads the page alone: no menu, no Add…, the setting as
  a word.
- At 1,200px of window and wider the three learned sections sit in a 320px column beside the list; under it they
  follow the list.

## Lowest effort

His switch on the everywhere page (`floor`, `src/shared/playbook/floor.ts`). Absent, it is High. That is his own
choice, not a default we picked: his answer 7 of 2026-12-19 ("at least high for everything", "no medium reasoning"),
given against the plan's slice 8, which had it off like every limit. Do not "fix" it back to off; he moves it on the
page. `off` holds nothing. While set:
- every start on a host is held where its row is made (`SessionRegistry.create` → `floorHeld`): a plan's build and
  auto-start, a restart elsewhere and its tick, a start relayed from another computer (held again on receipt), a
  spawn, an `app_start_thread`. The new thread hears why ahead of its first message; the starter's answer says it
  (`floorNoteOf`; `app_start_thread`'s `floor`, the restart's answer, the build's brief). His own create, from his
  window or a device of his (`writtenByOwner`), stands as he picked it. The ladder is the running host's row for the
  model, a probed one included; `spawn_agent` and an `app_start_thread` sent elsewhere read the other computer's.
- every approved model's lowest effort is raised to the model's first rung at or above it (its top rung where none
  is), in the rules a thread reads (`rulesFrom`, orchestration.ts): `spawn_agent` fits a subagent to it, his routing
  rows read it, and the model table stops offering lower rungs. His saved rules are not rewritten.
- a thread started with `app_start_thread` below it is raised, and the answer's `floor` says from what to what.
Nothing is refused. A mode rung (`persistent`) is left as asked.

## The ledger and the facts

One append-only table per computer, `batch_ledger` (`src/main/server/playbook/ledger.ts`): one row per batch thread's
job when it ends, written by the host from records it already keeps, with no model in the loop. The Run record of a
batch reads the same table; this is its one writer.

- **A row**: the thread's workspace key (`code:<linkId>` or `job:<sector>`, by `threadWorkspaceKey`; a repo linked to a
  job counts under the job), type, first model and effort, when it started and ended, how it ended (landed, held,
  given-up, stopped-by-him, report), its first landing (clean, held, failed, none, from its `review` and `gate`
  notices), review rounds, minutes and kind (`eta_rounds`), whether a plan or a look came first, limit stops and
  whether it ran again, a restart elsewhere, and the model he moved it to. Unique on `(env_id, session_id,
  started_at)`; never updated, never dropped by age.
- **Written**: 10 s after a root batch thread's job closes (`Jobs.onClosed`), so the landing's notices are in. Filled
  once from everything the ETA tables hold (`playbook.ledger.filled`), then the last two days at each boot, in 25 ms
  slices off the start path.
- **What the host now keeps for it**: `sessions.born_model` and `born_reasoning`, set once by an insert trigger, so
  `session.tune` never moves them; `his_changes`, one row when his own call (`isHisCall`: his window or his client
  key) moves a batch thread's model. A model picked with a message is not recorded; a dropped computer is not.
- **The facts** (`src/main/server/playbook/facts.ts`, pure): first landing by shape, model by kind of work, reviews,
  how batches here end, what he changed, limits, time, size, each `{ id, text, cases, days }`. A fact needs eight
  cases or it is not made, and none says "best" or "should". The type is `src/shared/playbook/facts.ts`.
- **A master reads them** once, in its first message: `<before-here>` (`SessionRegistry.beforeHereOf`), at most eight
  sentences and 1,280 bytes (`firstMessage.playbookFacts`), whole sentences dropped from the end; `''` for a workspace
  with no past batches. Only a top master. The "Now" line (limits and computers now) is the caller's to give
  (`factsFor`'s `now`); none is given yet.
- **A card reads them** with `playbook.facts { sessionId }` (`read`), his page with `{ workspaceKey }`: every fact of that master's workspace on this
  computer.
- Rows stay on the computer that ran the thread: a master on the box reads the box's. Sending other computers' rows
  to the box is slice 9.
- Proof: `bun scripts/playbook-ledger-proof.ts --fresh` fills a copy of the box's database and prints counts per
  workspace key; `scripts/playbook-ways-proof.ts` shows a new master and a batch thread reading a line of his on a
  copy. Both print counts and booleans only.

## Suggestions from past work

Only the person can open or act on suggestions. The host runs no model, starts no thread and adds nothing to
a prompt on a read. `playbook.suggestions.list` takes a workspace id. It returns up to ten proposals, ranked by
count and then by age. Each includes the suggested line, its source, how many times it happened, the window in
days, the latest evidence time and the master ids. See `src/shared/playbook/suggestions.ts`.

The host checks both the ledger key and the master's workspace. Two repos can share a job key. It reads up to
60 top masters with closed batch jobs in the past 60 days. The matching rules live in
`src/main/server/playbook/{evidence,suggest}.ts`.

- An exact sentence of 20 to 180 characters counts once per message. It needs three messages in at least two
  batches, including a match in one of the newest three. The host reads newest first and errs toward hiding
  suggestions. A phrase like “instead” or “no longer” stops the count for every older sentence, even on other
  topics. A different statement that shares a subject word ends the run of exact matches. Even a short line
  or a pasted passage that cannot count as evidence can hide a valid suggestion this way. The word check can
  miss a change of mind phrased in different words. No model reads the messages.
  The reader skips questions, forwards, orders and likely secrets. It uses
  up to 256 short messages per master from the newest 1,024 indexed turns per event file, or 256 recent
  events while the index fills. It skips messages over 2,000 characters and event rows over 16,384 characters.
- On a headless host, only messages with a paired key's owner stamp count. A bare local socket could write
  older rows with an owner stamp on desktops too. The stamp alone never authorizes a press.
- Standing lines, recipes, bars and steps count masters created in the window. The newest three masters must
  all carry the standing line. The app uses fixed words for known rules and otherwise shows a line
  only if the owner also wrote it. It never quotes a shell command, a title or a master's own notes.
- The last three masters must agree on a recipe row, review bar or list of planned steps. A missing row breaks
  the run. A recipe or review setting on either page takes precedence.
- A change of model needs the same switch on three threads of one kind within 30 days. Only the latest switch
  per thread counts. A newer switch to a different model for the role rules out the old choice. The host can only see changes that `his_changes` records.
- High effort with 1M needs a majority of Claude threads, at least eight matches across two or more batches.
  The first closed job per thread in the window counts. The ETA tier supplies the effort for older jobs.

`playbook.suggestions.accept` takes the workspace id, proposal id and optional reach. It rechecks the evidence
and appends one line through the page store. The default reach is `master`. A line shares the same 2,048 and
1,024 byte caps as any other line. A press never changes a recipe, review bar or limit. To leave a suggestion
for later, do nothing. `playbook.suggestions.dismiss` takes both ids and changes no page. Both calls return
the page and remaining suggestions. The id covers the workspace, source and line. A count change leaves the id
alone. If the line no longer qualifies, the host refuses the press and asks for a fresh read.

All three calls require `admin` and the page's press check. A registered link from an own computer can relay
the checked call. RulesSync maps a linked workspace by `linkId` and routes the calls to the page's home.
The home keeps the latest decision per workspace and text hash in `playbook_suggestions`. A page save cannot
replace a decision. After a decision, only newer matches count. The proposal must meet its full threshold
again. For effort, both the match count and the total start over. For the last three masters, all three must
have started after the decision. A matching line on either page hides it.
The host drops marks older than the window on the next decision. A host without the feature gets no new calls.
A disconnected home refuses a press. The phone contract stays the same.

Run `bun scripts/playbook-learning-proof.ts /path/to/docket.db` to count suggestions on an in-memory copy.
The script opens both source files read-only. It checks the High and 1M counts against ETA jobs and flags
other proposal types for a separate check. It prints no names or messages.
