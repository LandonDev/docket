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
