# The master's playbook: his page and the ledger

Plan: `.temp-code/plans/r7-playbook.md` (slices 2, 5 and the first switch of 8). The built-in part (the core,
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

**Who writes it.** `playbook.set` and `playbook.addLine` (contract.ts, `admin`) are his press alone
(`playbookPressRefusal`, `src/main/server/playbook/press.ts`): his window's socket (it said the boot's window secret,
named no thread, on a computer with his desktop), or a client key of his that may approve and is not pending. A
computer's link passes: it relays a write its own host judged (RulesSync's forward and seed). A thread's shell, a
script, a tool and an MCP key are refused. No tool writes the page; `batch_rules` cannot. `playbook.addLine` adds his
words (or a part of them) at the end of the page, reach `batch` unless named, with the message it came from; the
same text twice is one line. The screen and the press in the transcript are slice 4.

## Lowest effort

His switch on the everywhere page (`floor`, `src/shared/playbook/floor.ts`). Absent, it is High: his answer 7 of
2026-12-19, "at least high for everything". `off` holds nothing. While set:
- every approved model's lowest effort is raised to the model's first rung at or above it (its top rung where none
  is), in the rules a thread reads (`rulesFrom`, orchestration.ts): `spawn_agent` fits a subagent to it, his routing
  rows read it, and the model table stops offering lower rungs. His saved rules are not rewritten.
- a thread started with `app_start_thread` below it is raised, and the answer's `floor` says from what to what.
Nothing is refused. A mode rung (`persistent`) is left as asked.
