# Away from computer: threads finish without the person

## One Docket

This describes the 1.0.524 pilot. The [current app](one-docket.md) always opens the classic layout.

Choose **Away history** (the moon on narrow windows) to search decisions,
reasons, threads, workspaces, projects and computers. Results show the
original notice text, local time and source thread, newest first. Click a
row or press Enter to open its thread. **Back to Away history** or Escape
outside an editor or dialog restores the query, scroll and focused row.
Back or Escape from history closes it and keeps the draft. Turning Away
off opens nothing. Settings still offers the last stretch and the Outbox
still holds work that needs approval.

The frame loads `oneDocket/features/awayHistory/entry.ts`. An open history
page, including one kept for return from its source thread, requests
`away.history` from connected hosts that advertise it. Like
`session.events`, the method requires read access and supports a linked
computer. Each host reads its own hot and cold event logs on a worker.
`src/main/server/awayHistory.ts` keeps event coordinates in memory and
scans new ranges on the next open. It checks thread visibility and reads
the original payload for each page. The client combines pages by host,
session ID and sequence number. On an Away update it reads only through
the newest known notice. Moves and removals trigger a fresh read. It drops
a disconnected host’s rows and reads them again on reconnect. Reading
history never changes a read mark, saved result, approval or mute setting.

A window with One Docket on sends `quietAway` on create, send and queue
requests to a supporting host. The registry saves that choice under
`quietAway:<thread id>`. Local children follow their starter’s current
choice at the next prompt until a direct send sets their own choice. A
restart or a send without the field keeps the choice. A supported window
with the switch off sends false on its next send or queue request for that
thread. Quiet instructions keep `note_decision` and skip routine recaps on
startup, live flips and return, including the master’s batch recap. The
display omits routine notices, successful decision tool calls and
duplicate timeline decisions. It keeps denials, failures, open cards,
sign-in requests and old messages. Older hosts keep their prompts and
inline records. When a provider lacks access to `note_decision`, including
when its app bridge is down, it keeps its report. Otherwise its decisions
would have no record.

The tests in `awayHistory.server.test.ts`, `sessions-away.test.ts`,
`AwayReturn.dom.test.tsx` and `features/awayHistory/` cover these paths.

## Switches and defaults

- The state is the person's, one copy per host, and has two switches: Code
  threads and Work threads, each on or off by itself (none, Code only, Work
  only, both). It is `{ enabled, code, work, at, by }` and the stretch's
  tally of decisions per thread in the settings table (`away`,
  `away:decided`; src/main/server/away.ts `AwayService`, src/shared/away.ts).
  `enabled` is true only while both kinds are away: it is what a window, a
  phone or a peer one release behind reads. `away.get` (read), `away.set`
  (approve: `{ code?, work? }` sets each kind named and leaves the other;
  `{ enabled }` alone, an older client's, sets both), `away.apply` (admin,
  the peer leg) and the `away` push (src/shared/contract-away.ts). A row an
  older build wrote, or an older peer's state, has `enabled` alone and reads
  as both kinds at that value: a host that was away is away for both, off is
  off for both. Each kind keeps its own stamp (`codeAt`, `workAt`) and a
  peer's state merges kind by kind, newest wins (`mergeAway`), so a flip of
  one kind on one host never brings back a stale value of the other. The
  tally's stretch runs while any kind is away: the first kind on starts it,
  the last one off ends it. No home host: a computer that holds a link (a
  Mac or a PC) sends a flip to every link, applies the box's push when
  newer and never sends it back, and link-up settles both ways, newest wins;
  the box pushes each change to every computer registered there, so a flip
  on one Mac reaches his other Macs through it
  (remote/awaySync.ts; docs/box.md "Away from computer: one state on every
  host"). Only a person turns it off.
- **Each thread by its own kind.** A thread's kind is its row's scope
  (`sessions.scope`, stamped once at create: a Work workspace's thread, a
  Work Chat and anything a Work thread starts are `work`; every other thread
  is Code; `awayKindOf` in src/shared/away.ts). A code thread a job's thread
  started across a workspace link is Code here too, though it is fenced as a
  Work thread is (`awayKindOfSession` reads the scope alone;
  [workspace-links.md](workspace-links.md)). Everything below asks "is
  THIS thread away", its kind's switch alone: `SessionRegistry.awayFor`
  (sessions.ts), `awayNow(session)` (orchestration.ts, the spawn's
  mechanics), the Mac bridge by the calling box thread's `scope`
  (macBridge.ts `awayOn(thread)`, macJobs.ts, macComputer.ts `st.kind`), the
  computer session tier per thread (`SessionScheduler` `awayOn(threadId)`),
  and a Work scope's `away` (work/scope.ts: the Work switch). A flip tells
  only threads of the kind that changed, and answers only that kind's
  waiting cards (`awayChanged(kinds)` on the registry and the Mac bridge).
  Away for Code never makes a Work thread's ask go unasked, nor the reverse.
- Readers with no thread in hand take "both must be on", the reading that
  never answers for him where one kind still asks: `awayFor` of an id this
  host holds no row for; `MacComputer.awayFor` of a key with no call yet; a
  Mac card that names no kind at the flip. An old client's `away.get` reads
  `enabled`, the same "both". In the original layout, the toast and review read the
  stretch: they come when the last kind turns off.
- The words (src/main/server/awayPrompts.ts): `AWAY_MECHANICS` rides every
  prompt beside the steer rule (claude's system prompt through
  `mechanicsFor`, other harnesses' first message through threads.ts), with
  the `<away state="on">` block while away is on at spawn. The registry
  keeps what each live harness was told (`awayToldAs`): a flip whispers the
  block into every running or waiting turn (`awayChanged`), every other
  thread catches up ahead of its next turn (`takeNotices`: a send, the turn
  pass, a reports wake), so on and off again while idle tells it nothing.
  By default a master gathers its batch’s decisions in the final report.
- **The night, for a master** (lane F3; he typed "I'm going to sleep, get
  these threads done overnight and don't fail, stall, or error" into each
  master by hand, because a watching master heard Away only at its next
  child report and the block said nothing of its batch). A master's on
  block, at spawn and at a flip, carries `AWAY_NIGHT`: land the whole batch,
  never stall or stop on a question, find a way past an error, stall or
  limit (`awayBlock(enabled, master)`). On the flip on, a master with an open
  batch that is watching wakes at once with it (sessions.ts `awayMasters`,
  a `drainReports` wake with no reports), so it plans the night then. On
  the flip off, each such master holds `STATUS_BACK_LINE` (notesPrompts.ts;
  a running one hears it now) and rewrites its status at its next wake, so
  the first line he reads is current. Each flip is an `away` entry in every
  master's timeline of that kind, and `batch.timeline` answers `away`
  (`AwayStretch { since, until }`, his newest stretch away) for the board to
  mark everything since he left (docs/master-threads.md "The status, the
  timeline and what waits on him"). No summary page: the timeline is it.
  Proof: sessions-master-away.test.ts.
- The host backs the prompt up (sessions.ts `interceptAway`,
  `requestApproval`, in the emit path): while away, a question takes its
  recommended option ("Questions" below; since 2026-12-06, before which
  every question was answered with the typed `AWAY_QUESTION_REPLY`) and every
  approval is ALLOWED (since 2026-11-10; before, every one was denied):
  tool cards in safe and edits, the add-on and skill cards (`addon_add`
  too: the host stands in for the admin) and every computer card (the
  session tier has no card of its own since 2026-12-11, §20). One kind is still denied: a computer act
  the model flagged `pay` or `subscribe` (`awayVerdict`,
  `AWAY_DENIED_KINDS` in src/shared/away.ts, read off the call's own
  `confirm`, never a card's input; computer/run.ts raises that card with
  `ApprovalRequest.awayDenies`), with `AWAY_APPROVAL_REPLY`. One card is
  never answered: a sign-in code's (`computer_act` with `code: true`, CU B8;
  computer/codeAsk.ts), which waits for him or lapses when the field goes,
  and `AWAY_ON` tells the thread to finish around it. An allow
  remembers nothing (no bridge rule, no Skip). The request's row, its
  `waiting` and its resolved row are never written, so nothing reads Needs
  you and the notifier stays quiet; a driver with no resolver yet gets the
  card as usual after one retry. Turning away on answers the cards already
  waiting the same way (`Store.unresolvedRequests`, the newest rows only;
  the registry keeps each pending card's `awayDenies`). The Mac decides
  its own calls by its own Away state: a bridge read (secret paths too),
  command, job or write that would ask is allowed at once, quiet, and
  marked on its reply (`ctx.markAway` → `peer.reply { away: true }`,
  `PeerCalls.call`'s `onAway`), its prompts waiting at the flip decided by
  `MacBridge.awayChanged`; a box thread's computer call is allowed and
  says `away` in its answer, or refused with `MAC_AWAY_REFUSAL` when it
  spends money. The box writes the row (macTools.ts `awayAware`,
  computer/bridge.ts), and words a Mac on the older build's refusal
  (`MAC_AWAY_REFUSAL_LEGACY`) as a skipped row. Each of these, and each
  `note_decision` call (an app tool on every thread, `app.noteDecision`
  over the codex bridge; the same decision again in one away stretch
  answers "already noted" and writes no second row, `awayNotice`), is one
  `notice` of kind `away`
  (`away: { kind: decision | question | allowed | approval, text }`;
  `approval` is a denial, "Skipped while away", `allowed` "Allowed while
  away", drawn with the open lock; `question` is "Decided without asking"
  with the question and the option taken, one row a question) that counts
  toward the tally. The original
  layout draws the host's lead ("Allowed while away") in medium weight and
  the ask as its muted detail, with no colon and no question mark
  (NoticeRow.tsx `awayParts`); a decision, or an older row with no `away`
  part, is the message as one sentence.
- The app: the rail foot's Away row above Settings (chrome/AwayRow.tsx, a
  switch on lib/away.ts, its track from components/ui/switch-track.ts). Its
  press flips the kind of the place the window is on (Code in a code place,
  Work in a Work place, lib/placeScheme.ts `onPlaceKind`), its track shows
  that kind, and its label names the kinds away in words ("Away for Code",
  "Away for Work", "Away for both", or "Away" while none is: the switch
  keeps the name "Away from computer", cut at the rail's default width). Its context menu (right-click, the menu key) holds "Code
  threads" and "Work threads" with their ticks, then Both and Off. While no
  host has Work on, the row is Code's alone and has no menu: nothing sets
  Work by implication, since a Work thread keeps its scope when Work goes
  off. A flip names only the kinds it changes (`setAway`), so a window that
  missed another's flip never sets the other kind back; `enabled` rides
  along for an older host and a current one reads it only when no kind is
  named (`flipKinds`). `setAway` answers whether the host saved the flip;
  a refusal puts the row back with the toast "Couldn't change Away", which
  `{ quiet: true }` leaves to a page that shows its own line. Every Mac call a Work thread makes says `scope:
  'work'`, its background jobs' too (macTools.ts). Threads → Away for Code Threads and Away for
  Work Threads (checkbox rows, `MenuState.checked`; the Work row is
  `workOnly`). The original layout folds the notice into the run and shows
  one toast on return, "Decided without you in N threads" with Review
  (chrome/AwayReturn.tsx, AwayReviewDialog in the dialogs chunk). The phone
  has Away for Code and Away for Work in its host menu, each with its
  tally by the thread's scope (`AwayKinds`, `away.set {code}` or
  `{work}`); a host one release behind gets one switch that sets both
  (`{enabled}`). Its stretch runs while any kind is on.
- Proof: `bun run script:e2e-away` (a haiku thread asks a question while
  away and finishes without a card; `script:e2e-question-waits` is the
  questions' own; a safe-mode haiku thread's Bash write
  is allowed with no card; a flip off reaches a running turn); unit tests
  away, awaySync, sessions-away, macBridge, macBridgeWrite, macJobs,
  macTools, peerCalls, macComputer, computer/bridge, approval, schedule,
  the drivers' allows and denials, AwayRow.dom, AwayReturn.dom; by kind,
  each direction: away (four states, migration, the old wire),
  sessions-away "Away by kind", macBridge, macComputer, schedule, lib/away,
  nativeMenuState, menuTree. The window proof: `bun scripts/e2e-away-by-kind.ts`
  (.temp-code/plans/landed/F-away-by-kind.md).
- **A Work thread** (docs/agents/work-outbox.md) decides and carries on,
  and nothing it does leaves. `awayVerdict(ask, scope)` (src/shared/away.ts)
  answers by the scope of the thread that asks: a code thread as above; a
  Work thread's `addon_add` and `addon_remove` cards are denied
  (`awayAllows` in sessions.ts, at `requestApproval`, `interceptAway` and
  the flip's `answerWaitingCards`), its computer act the host reads as
  outward or the model flagged is held for the owner's press and asks no
  card, and text into a password field is denied. Away never releases a
  held act and never makes a grant: neither is a card. Away, by whichever
  kind is on, never answers an Outbox request (a thread's `outbox_request`,
  docs/agents/work-outbox.md "A thread asks for his press"): it is his
  press, not a card, so `interceptAway`, `answerWaitingCards` and
  `awayVerdict` never see it, and it stays open until he answers it or its
  day runs out. On the Mac bridge a
  Work thread's command on its floor (`workFloor`: the always-ask list,
  save an `osascript` that drives only local apps) stays a prompt, under
  Away and at the flip (`workMustAsk`, `awayKeeps`).

## Questions

A question a thread asks (`question-request`, the question card) follows
six rules. The shared ones are in src/shared/questions.ts; the host's are
in sessions.ts.

- **A question never expires.** The Claude CLI ends a hook after ten
  minutes unless its matcher says otherwise, and our AskUserQuestion hook
  (drivers/claude.ts) had no time of its own: a question he had not answered
  closed "dismissed" at ten minutes, the model asked again, and a message
  sent meanwhile waited behind it (13 master questions, one steer held 10.5
  minutes; .temp-code/reports/sfFJrM3434xf.md §1.6, 0ZpYEARoPO6d.md §2.3).
  The matcher now carries `QUESTION_HOOK_TIMEOUT_S` (2,000,000 s, about 23
  days: the CLI turns it into a timer, which holds at most 2^31 ms). No
  other driver times a question. Only an answer, Skip, Stop, Pause (it
  interrupts the turn, as Stop does), a message or Away closes one. A
  question whose turn ended with no resolved row (a Stop of a Codex
  question) is closed with its turn: the window shows it Dismissed, and
  the host answers only a question the thread still waits on, before it
  asks the driver (Codex keeps a question's call past its turn), so a late
  answer from a card, a parent's `answer_agent` or another host starts
  nothing, and each of them says the question is closed. A
  question that waits keeps its harness and its slot under the running cap
  for as long as it waits: nothing puts a waiting harness down yet.
- **It outlives a restart.** At boot a `waiting` row is stale, and an
  approval's call died with the process, so that row resets to idle. A row
  with an open question stays `waiting` (`resetStaleStatuses`): the rail and
  its master's board still say it needs him. Open means asked since the
  thread's last turn ended and not resolved since (`openQuestions`), so a
  card an older build's restart left unresolved, or an id a later harness
  used again, is never counted. The open cards are kept on disk by request
  id as the rows are written (`keepOpenCards`, `openCards:<id>`), so a wait
  buried under any number of later rows (background work while it waits)
  is still found. The log is the truth: the record moves only after its row is flushed
  to disk, and at boot every waiting thread, every thread cut mid-turn, and
  every thread that has a record, has it rebuilt from its committed rows,
  read back a page at a time to its turn's start (`recoverOpenCards`). A
  crash between a card's row and its record, or a wait from before the
  record, is set right there. A thread that died between a question's row
  and the `waiting` status after it still reads running: boot puts it back
  to `waiting` and takes it out of the boot resume, so no turn starts under
  the card. If the CLI's 23-day hook limit ever ends the call first, its turn's
  end closes the card: not handled. With no
  harness behind the card, an answer settles it and starts a turn on
  "Answers to your earlier questions" (`answer`, `closeStaleWait`), Skip
  dismisses it and idles the thread, and Stop does the same; an approval the
  dead process left open holds nothing.
- **Away takes the recommended option.** `recommendedOf`: the option whose
  label ends "(Recommended)" (the harnesses' own question tools tell a model
  to mark it so), every marked one where several may be picked, the first
  where none is marked. The host answers with those labels
  (`decideQuestions`) and writes one "Decided without asking" row a question
  with the choice ("Port: 8080"), which counts toward the tally. A question
  with no option to take is answered with `AWAY_QUESTION_REPLY`: the thread
  decides and calls `note_decision`. The rows are written once the card is
  settled (`takenFor`): a card that opens after all, or one on a thread that
  may not run (`turnRefusalOf`: it keeps its card), carries none.
  The flip to away answers the cards already waiting the same way, those
  kept across a restart too, and a boot with Away already on answers the
  ones it kept once its resume is done (`answerAwayWaiting`). A saved "on"
  may be one he turned off on another host while this one was down, so a
  boot doubts it (`AwayService.on`, which every decision Away makes reads:
  questions, approvals, the computer). Each kind is judged by its own writer
  (`codeBy`, `workBy` beside each kind's stamp, `awayWritersOf`; a state saved
  before them has one `by` for both), since he turns Code on at one computer
  and Work off at another. One another host last set is not away
  until a peer's state is applied or he sets that kind here, the same value
  again included; a host whose peers are gone for good leaves that wait by
  his own press. One this host set, on a host with a linked peer (one has
  synced its state here, `away:synced`, or this is the first boot of the
  build that keeps these marks, `away:marks`, and cannot tell), is in doubt
  only until the first peer state arrives, which a live link brings in
  seconds, or two minutes pass with none (`AWAY_DOUBT_MS`); then it stands,
  so a box a batch deploys at night while his Mac sleeps still answers for
  him. A host with no linked peer trusts its own "on" at once. A
  confirmation reaches the registry as a flip, which answers what waited. While a card
  of the thread's own wait still asks him, a driver's `running` is dropped
  (`stillAsked`): a card answered beside another, or a message a harness
  takes with a card open, leaves the thread waiting.
- **His message answers the card.** A harness reads input only at its next
  model request, which an open card holds back, so a message beside the
  card could not be read until the card closed. A message the person sends
  into a thread that waits on a question, queued or steered, from the window
  or the phone (`queueAdd`, `send`), is the answer: every open question gets
  his words as free text (`answerByMessage`), his message is the user row
  (with a steer id, stamped received), and the card's resolved row carries
  `via: 'message'`, so the card reads "Answered in your message:" and what was asked, once. A
  message with files cannot ride an answer: it goes into the turn as a
  steer, and once the harness has it the card is answered with
  `MESSAGE_QUESTION_REPLY`, a line saying his message follows
  (`pointOpenCards`); a harness that takes no input mid-turn keeps the card
  and the message queues. With no harness
  behind the card the message is the next turn, ahead of the queue. From
  him only: an agent's or the app's message queues as before; an Ask (a
  question of his own, which changes nothing) waits behind the card as
  before; a codex `/goal` and a send that switches model are never answers. While a card is open, the newest
  or one under an answered one, the composer's button says Answer, for either key, and sends as a
  steer (lib/composerAction.ts `answering`, lib/threadStripModel.ts `hasPendingQuestion`); a command, a
  harness switch, an empty box (Pause) and an approval keep their own.
- **A question asked over an unread message is not a card.** The steer the
  study found held 10.5 minutes was sent while the model was still writing
  its question: the harness had the message but would read it only after
  the question's call returned. When a question arrives while a steer of
  his own is unread (`hisSteerUnread`; an agent's steer and his own Ask do
  not count), the
  host answers it with the same line (`pointAtSteer`), writes the set as one
  a message answered, and the thread never reads waiting; the model reads
  the message next and asks again if it still must. A question that slips
  in while the steer is still on its way is answered the same way when the
  steer lands, if the harness took it into the running turn (codex says
  when it could not, `SendOpts.notInTurn`), that turn is still the open one
  (`steerEra`, which moves at a new turn, a Pause and a harness put down)
  on the harness it was sent to: a message that opened its own turn,
  landed late, was unread or on its way at a Pause, or was sent again to a
  fresh harness settles no question (its steer takes its fallback). The driver's word that the
  message was read ends it, and one message settles three questions at
  most, by either path; a fourth asks him.
- **A master's ask setting.** `SessionRegistry.askSettingOf` reads the
  standing rules of the master a thread obeys (`masterRules.askOf`,
  docs/agents/master-threads.md): a batch thread, a sub-master, and a
  subagent under either or under the master itself. `never`, the rules'
  default, and the host answers that thread's questions as Away does, with
  no card, he being here or not; a question with no option gets
  `UNASKED_QUESTION_REPLY`. `interview` and the card asks him. A thread
  outside every batch, and a master of his own, always ask. The setting
  is read from the master's own host at the question (`masterRules.askRuling`):
  the rows here when every master up to the one that set it is here; else
  the card is written and that host is asked (`thread.askRule`, from the
  owner of the thread or of a far subagent's parent), and its `never`
  answers the card. A host that does not hold the master names it and the
  host that owns its thread (`further`): the asker reads the master's row
  itself when it holds it (a far root's subagent sent back home), its pin
  read live, else asks that host. No copy here decides: not the mirror that host sent,
  not a window's seed, not the ask a spawn's brief carried. An unpinned
  master decides nothing, and a host that cannot be asked leaves the card
  his until it is back: a link coming up and the end of a boot's resume read
  every waiting thread again (`recheckWaiting`), and a read that got no
  reply at all (a call that timed out with the link still up) is asked again
  after 30 s, doubling to 10 minutes, while the question is open
  (`retryFarRuling`), and so is a second host the first one named that
  does not answer; a reply that leaves the card his stands. A read is for
  the questions open when it was asked: a reply that comes after a later
  read was answered is dropped, and a `never` answers only those questions
  (`askFarRuling`). A change of the setting reads the open questions again
  (`recheckAsks`, from `MasterRules.tell`): one he moves to `never` answers
  the cards already waiting, here and, through `thread.rules`, on the
  thread's host.

The card (components/ui/question-card.tsx): a set of several questions,
each with a marked option, starts its actions with **Take all
recommended**: one press sends the set, each question he has not answered
taking its marked option and each he has keeping his own
(`recommendedAnswers`; never the free-form row, and never an option nobody
recommended, so a set with one unmarked question has no such button). An
answered line names an option without its mark. The phone's card has the
same button by the same rule (ios/TempCodeClient `Rendering/Questions.swift`),
and reads a card his message answered as one line.

Proof: `bun run script:e2e-question-waits` (about 13 minutes: a real
thread's question open after eleven minutes, Away then answering it with the
option marked recommended, a message answering a second thread's card, and
a message sent while a third writes its question);
unit tests questions, sessions-questions, sessions-away, drivers/claude,
question-card.dom, QuestionCard.dom.
