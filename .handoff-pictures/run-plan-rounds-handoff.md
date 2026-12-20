# Hand-off: the run plan after the card (round seven, part P: additions, rounds, Away, just go)

Branch `r7-run-plan-rounds`, built on the card branch (`the-run-plan-card` from the box bundle, which sits on the host
branch). Not landed. It waits for the master's Opus security review and Opus council. When the host and card
branches land, rebase onto origin/master; on a CLAUDE.md conflict take master's file whole and fold in the one line.

## What it does

| Part | What he gets | Where |
|---|---|---|
| Additions never strand | A thread the master adds, or changes, after Start waits for his press; it holds no round. A round holding nothing he approved is passed through to approved work after it. One look lets go every round its rule frees | `src/shared/runPlan.ts` `roundRule`, `roundsToRelease`; `runPlan/runner.ts` `look` |
| One line of what waits | `waitLineOf`: a start that failed, the plan before Start, then "1 added thread waits for you", "Round 2 waits for you". It is the plan's one Needs you on the master, and the card's facts and folded line | `runPlan.ts`, `runner.ts` `needs`, `RunPlanCard.tsx`, `planModel.ts` |
| Rounds | With Start, When round N is done, On your word, by rule. His Start now (`runPlan.release`) and Hold (`runPlan.hold`, new) from a menu on the round heading's start words; held reads On hold and offers Follow its rule | `runPlan.ts` `hold`, `index.ts`, `server/index.ts`, `PlanRound.tsx` |
| A planning master starts nothing itself | `app_start_thread` from a master that keeps a run plan is refused (`PLAN_FIRST_REFUSAL`); the host's own starts pass by an inner flag | `apptools.ts` `planFirstRefusal`, `appStartThread(…, {fromPlan})` |
| Away | Away presses nothing; the master's away block says so (`AWAY_NIGHT`). `ifLimited` ("If a model is out, use …", approved with Start) now acts: a thread whose model is out on every account starts on it with no press | `awayPrompts.ts`, `runner.ts`, `server/index.ts` `out` |
| Just go | In One Docket, his own message to a master that opens with "just go" goes through `runPlan.sendGo`. Classic is untouched | `oneDocket/features/justGo.tsx`, `oneDocket/root/OneApp.tsx` |
| His ways beside a row (answer 8) | A note under a row's name only where it differs: a model off his recipe, an effort below High, a review under his bar. Also in `plan_threads`'s answer | `runPlan.ts` `waysNotes`, `viewOf`; `tool.ts`; `PlanRow.tsx` |
| Docs | run-plan.md (rounds, what waits, his ways, a planning master, Away, the go's window half), master-threads.md, CLAUDE.md's line | |

## What can now start threads, and who may make it do so

- **The runner**, as the master, through `startPlanned` → `appStartThread(…, {fromPlan: true})`. It starts only a
  thread he approved whose content still hashes to what he approved, once its round is released and its waits met.
- **A round's release**, by his `runPlan.release`, or by the host when the round's rule is met. New: the host also
  releases a round that holds nothing he approved, but only when a later round holds approved work. That frees only
  threads he approved.
- **His Hold** (`runPlan.hold`) starts nothing. It only delays.
- **A go** (`runPlan.sendGo`): the window sends it when his own One Docket message opens with "just go". It is behind
  `hisPress` like every press. The host reads no words.
- **`ifLimited`**: it changes the model of a thread the runner was starting anyway. It is one line he approved with
  Start, and it starts nothing new.
- **Less than before**: a master that keeps a run plan can no longer start threads itself.

## Walls and rules

Walls (a refusal in code, each with a test):

| Wall | Test |
|---|---|
| `runPlan.hold` is an approve row behind `hisPress`: refused to a bare socket, a `?thread=` socket, a read-and-operate key, an MCP key, a pending key, a peer link | `runPlan.server.test.ts` "refuses Start, a round and a go…" (hold added to every caller) |
| No forged go: `tc-local` (bare socket) and a thread's shell that says the window's word are refused `sendGo`; a steer and a queued message from another thread that say "just go" approve nothing; the master's own `plan_threads` with `go`/`approved` and "just go" text approves nothing | `runPlan.server.test.ts` "lets nothing but his own stamped message carry a go…" |
| A master with a run plan is refused its own start, plain and linked task | `runPlan.server.test.ts` "refuses a master that keeps a run plan its own start…" |
| An addition, or a change after Start, holds no round; an empty round passes only toward approved work; a held round waits past its rule | `runPlan.test.ts` rounds; `runner.test.ts` "passes a round…", "a round he held…", "an addition he has not approved…" |
| A begun round cannot be held | `runPlan.test.ts` "his Hold…" |
| The fallback model is used only when the approved one is out and the fallback is not | `runner.test.ts` "starts on his if a model is out pick…" |
| The window sends a go only for a master, only for words that open the message, never with Also send to, a new pass, a pause or a compaction | `justGo.test.ts` |
| Strict words (`goWords`): the host refuses `sendGo` unless the first words are "just go" with no quoted line and no forwarded block; a Tell draft that begins with "just go" (her words quoted under it) and one that quotes "just go" are both refused, nothing sent | `runPlan.test.ts` "goWords…"; `runPlan.server.test.ts` "writes a go only once…" |
| A draft a tool wrote into his composer (`noteWrittenDraft`) never carries a go on its send, even one that opens with "just go" | `justGo.test.ts` "never sends a go for his Send of a draft a tool wrote…" |
| A go on a message that sat in the queue over a minute does not ride: it lands plain and takes a kept go back | `runPlan.test.ts` "goRides" (pure); the server's `onHisText` reads it |

Rules, not walls:

- The window decides that a message was typed by him and not written into his composer by a tool. The host checks the
  words (`goWords`) but cannot see who typed them. The draft mark holds only if whatever writes a draft calls
  `noteWrittenDraft` as it writes: **the sister's "Tell the master" build must call it** (master: please tell that
  build). Her drafts quote her words with `>`, so the host's quote rule refuses them even without the mark.
- `planFirstRefusal` reads the plan store of the master's own host. A master with no run plan is not refused (P3).
- `session.create {masterId}` from a shell is still the side door (P3).
- Everything in P1's "Rules, not walls" stands: the database on disk on the box, the box's word on a relayed press,
  a far thread's last state.

## Decisions (each also a note_decision)

- A thread the master changed after his Start no longer holds the next round (P1 had it hold). Nothing he has not
  seen strands what he has.
- A round holding nothing he approved is passed through only toward approved work after it.
- Hold is its own press (`runPlan.hold`), on a round not yet begun.
- A master that keeps a run plan is refused its own `app_start_thread`. Masters with none are unchanged until P3.
- `ifLimited` acts at start, with no press, as plan call 3b says.
- His ways are the recipe, the review bar and the High floor until the playbook page lands. A note names only his
  way, because the row's own value sits in its column.
- "Just go" is words he types (his answer 10), not a toggle. Only One Docket reads them, and only a message that opens
  with them. No rev is sent, so a go starts the plan as it stands.
- Start now and Hold sit in a menu on the round heading's start words, as look A's chevron draws. A round on his
  word keeps its Start in the foot.

## Proof

- Tests, each file run alone, all green: `src/shared/runPlan.test.ts` (55), `src/main/server/runPlan/` (runner 26,
  tool 27, store 10, server 5), `surfaces/threads/master/runPlan/` (planModel 25, RunPlanCard.dom 20),
  `oneDocket/features/justGo.test.ts` (4), `lib/oneDocketFence.test.ts` (6), `capabilities.test.ts` (25),
  `contract-relay` tests, `sessions-master-away.test.ts` (11), `oneDocket/root/OneApp.dom.test.tsx` (3). All of these
  in one vitest call did not finish in 5 minutes on this Mac (two real test servers at once). Alone, each finishes in
  seconds.
- Typecheck and guards: left to landing (the owner's rule; merge_branch runs the typecheck).
- Pictures (made-up plans): `bun scripts/ui-preview.ts src/renderer/src/surfaces/threads/master/runPlan/RunPlanCard.preview.tsx#RunPlanRounds --shot --fresh --shot-widths 1440`
  and `#RunPlanRoundsNarrow --shot-widths 390`, dark and light, in `.handoff-pictures/` (the last commit: drop it
  before landing).
- impeccable's detector: no findings on the changed parts.

## Not proved, for the master's proof on the box copy

Run these on a copy of his real data, One Docket on, a real master with a plan of round seven's size:

1. Start all, then have the master add a thread (`plan_threads {changes: [{op: "add"}]}`): the side column shows one
   Needs you "1 added thread waits for you"; the card's facts say it; the addition is listed under round 1's
   counts; round 2 still begins by its rule when round 1 rests. Press Start: the addition starts, and the need ends.
2. On a later round of a started plan: open the start words' menu, press Hold, and see On hold; let the round
   before rest, and see nothing start; press Start now, and see it start. Do the same with Follow its rule.
3. Fold the card while an addition waits: the line reads the wait line with Start on its right edge. Repeat at 390.
4. In One Docket, type "just go" to a master whose plan waits: the plan starts. Type "don't just go yet" to another:
   nothing starts. In Classic, type "just go": it is a plain message.
5. From the master's own turn, `app_start_thread` once its plan exists: refused with the words above.
6. A row with its own model off the recipe and one with no review under a bar: each carries its note; others none.

## Not done

- P4 editing (runPlan.edit, pickers, drag), P5 warnings, P6's board line, P7 phone, P8 usage.
- The go is not marked on his sent message, and nothing shows a kept go before the master proposes.
- A round's rule itself (rest, landed, press) is not editable from the card. That needs runPlan.edit (P4).

## Fixes after review

Review: `r7-run-plan-rounds-review.md` (security 6, council 7). Every MUST, and the SHOULDs that were a few lines.

| Review | Done | Test |
|---|---|---|
| MUST 1: the master frees later rounds by changing a round he holds | A thread he approved holds the round after it even once the master changes or drops it (`holdsRound`); a round passes through only when none of its threads was ever approved; the master's `setRound.begins` is refused after his first Start. The wait line names a round held by a dropped thread ("Round 3 waits for you"); his Start now frees it | `runPlan.test.ts` "a master cannot free a later round…" (setRound, set, drop); `runner.test.ts` "never passes a round whose approved thread the master dropped" |
| MUST 2: `ifLimited` on a model he never saw | The foot draws "If a model is out" with the model whenever it is set; he approves what he sees | `RunPlanCard.dom` "draws the plan's fallback model in the foot…"; `planModel` "carries the plan's fallback model" |
| MUST 3: the go not bound to the plan he saw | The window sends the rev of the plan its card shows (`shownPlan`); on `moved:` his words go back in the field with why, nothing is sent, and the card reads again | `justGo.test.ts` "sends … the rev of the plan on his screen", "on a plan that moved, gives his words back…" |
| MUST 4: "just go ahead" read as a go | `goWords` takes "just go" only as a sentence of its own: the whole message, "just go."/"just go!" before the next sentence, a line, or "just go, …". "Just go ahead and walk me through the plan", "just go over/back/through/check…" are refused | `runPlan.test.ts` goWords; `runPlan.server.test.ts` (refused at the host); `justGo.test.ts` |
| MUST 5: land on the host's head | Rebased onto origin/r7-run-plan-host fdd6ccd01. Its mark-bound go (`goMark`) and its `store.write` digest check stand; `goWords`, the hold case and the minute rule (`goRides`, now read by the mark-bound go) sit on top. The text match is gone. The card commits I built on (to a9f778ae0) are replayed above it; the card's later head 7d889859d is not on this Mac | `runPlan.server.test.ts` 6 green, with the host's "binds a go to its own message…" |
| MUST 6: the foot's Start says nothing, blocks a round on his word | After Start the foot's press names what it starts ("Start 1 added thread", "Start 2 threads") and sends exactly the listed rows (`{items}`); a round on his word has Start now in its heading menu | `planModel` "is Start again for threads the master added…"; `RunPlanCard.dom` "after Start names its press…" |
| MUST 7: changed threads approved unseen | After Start, a changed thread is listed with the additions under its round's heading ("Waits for your Start"), out of its group, with "Changed: model was Fable 5.2 High 1M" | `planModel` "shows a thread the master changed after Start…" |
| MUST 8: no sign that a message starts the plan | Send is named "Send and start the plan" (or "Send and start what it plans" while no plan waits) while his words would carry a go; busy, with a spinner, until the host answers; his words come back on a refusal. One Docket only, through two optional fields of `SessionActions` (`sendWords`, `sendBusy`) that Classic never sets | `ComposerBar.dom` "names what a send does…"; `justGo.test.ts` "is busy until the host answers…" |

SHOULDs done: the wait line on its own line in the head, in the foreground's ink; waiting rows under their own quiet line and out of the round's counts; his bar noted only on builds (`waysNotes(…, barGoverns)`); the pictures' notes drawn from `waysNotes`; no Start now on a round with nothing approved; the held menu trigger is `aria-disabled` and keeps its focus. `planFirstRefusal` is off by default (`setPlanFirst`), as the master asked.

Not done: the drop or P7 way out for a phone that cannot press (doc line still owed); the menu open, Hold pressed and Classic are still not pictured (the static preview draws no open menu).

Tests run alone, all green: `src/shared/runPlan.test.ts` (59), `src/main/server/runPlan/` (72), `surfaces/threads/master/runPlan/` (49), `oneDocket/features/justGo.test.ts` (9), `chrome/ComposerBar.dom.test.tsx` (18), `chrome/Composer.layout.dom.test.tsx` (16), `oneDocket/features/overview/Composer.dom.test.tsx` (7), `lib/oneDocketFence.test.ts` (6), `scripts/compilerRatchet.test.ts` (2). Typecheck and guards: left to landing.

Decisions: a changed or master-dropped thread he approved holds again (reverses this build's first call); the composer's sign lives in two optional `SessionActions` fields so Classic draws nothing new; "Send and start what it plans" when no plan waits.

### Second rebase (onto the card)

Rebased onto origin/r7-run-plan-card 25368d169 (itself on r7-run-plan-host fdd6ccd01). The card's `Tally.failed` and its
"failed" state are kept beside this branch's rule that waiting rows are no part of a round's counts. The card's reopen
rule (a folded card opens when the rev or the next press's label changes) covers this branch's presses: a change by the
master or a new addition renames the foot's Start ("Start 2 threads") and opens the card. Test: `RunPlanCard.dom`
"opens a card he folded once the master changes a thread or adds another". Touched tests rerun alone, all green.

### Second look (security 8, council 8): the two left

| Review | Done | Test |
|---|---|---|
| A master frees a later round by moving threads | Each approval records the round he approved it in (`approved.round`); a thread holds that round's place wherever it sits (`heldRound`), and a round passes through only if none held there was ever approved. The master's `move` of a thread he approved is refused after Start | `runPlan.test.ts` "a master cannot free a later round by moving its threads out: to the next round, or to a new last round" |
| The changed and ways lines cut | Both lines wrap (`whitespace-normal`, `text-pretty`), at 1440 and 390; every field moved is read whole | pictures `RunPlanRounds.*` (a thread with three fields changed), `RunPlanRoundsNarrow.*` |
| Pictures cut off the composer | The go's words are on the Send button's face, not only in a tip; the kit's `BusyLabel` while the host answers. New preview `oneDocket/features/justGo.preview.tsx#GoComposer`, dark and light, 1440 and 390 | `ComposerBar.dom` "names what a send does…" |

Base: origin/r7-run-plan-card did not move (25368d169), so no rebase.

### Third rebase (onto the card in One Docket's slot)

Rebased onto origin/r7-run-plan-card 778e8a4ec. In One Docket the card fills the master page's slot under the board's
head (`MasterPlanSlot`); it is the same card and the same `usePlan`, so the presses and the go's rev work there
unchanged, and the composer is the master page's own, under `GoActions`. Test: `RunPlanCard.dom` "in One Docket's slot
under the board's head, presses the same and names the rev a go sends". Picture: `oneDocket/features/master/
RunPlanRoundsSlot.preview.tsx#RoundsOnMasterPage`. CLAUDE.md is master's whole. The compiler ratchet is over by one
(232 against 231) on the card base itself, before any commit of mine; none of my files adds a refused function.

### Fourth rebase (onto origin/master, after the busy guard)

The Send button's icon face no longer draws a bare spinner: only the go's words turn busy, through the kit's
`BusyLabel` (`busyLabelGuard.test.ts` green). Rebased onto origin/master (the card is in it). This hand-off now rides
with the pictures under `.handoff-pictures/`, out of docs/agents (the index guard asks every docs/agents file for an
entry). Guards: clean for my files; `scripts/gate.test.ts` "the screen steps…" fails on master's base too, and
`OneApp.dom.test.tsx` hangs in its imports on master's base too (checked in a clean worktree of the base).
