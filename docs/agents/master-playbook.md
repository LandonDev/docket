# The master's playbook: his page and the ledger

Plan: `.temp-code/plans/r7-playbook.md` (slices 2, 5, 6 and the first switch of 8). The built-in part (the core,
chapters and the `playbook` tool, slice 1) has its own build; this file covers what is his and what is learned.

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
same text twice is one line. The screen and the press in the transcript are slice 4.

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
- **A card reads them** with `playbook.facts { sessionId }` (`read`): every fact of that master's workspace on this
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
