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

- The state is the person's, one copy per host, with **one switch for each
  workspace**: a repo, a job, Chats and Work chats, each on or off by
  itself. A workspace is named by its key, the same on every computer
  (src/shared/workspaceKey.ts: `code:<linkId>`, `code:<host>:<id>`,
  `job:<sector>`, `job:<host>:<id>`, `chats`, `workChats`). The state is
  two layers of records, each with its own stamp and writer
  (src/shared/awaySpaces.ts `AwayRecords`): `all.code` and `all.work`,
  every workspace of that kind at once, and `spaces[key]`, one workspace's
  own switch. A workspace reads its own record while that is newer than
  its kind's, else its kind's (`awayRecordFor`, `awayOnFor`). No key, or a
  key that names no workspace, is never away. It is saved with the
  stretch's tally of decisions per thread in the settings table (`away`,
  `away:decided`; src/main/server/away.ts `AwayService`). More than 512
  workspace records turn every workspace off (`MAX_AWAY_SPACES`).
- **The verbs** (src/shared/contract-away.ts). `away.get` (read) answers
  the state and the tally; with `places` it also answers each workspace of
  the host with the key its threads read now and the name of the
  workspace that key names (`placesOf`, server/workspaceKeys.ts): a repo
  linked to a job is told as the job, key and name. A caller behind the
  path fence hears only of workspaces whose folders it may name, and of
  no linked repo whose job's row it may not. `away.set`
  (approve) takes `space: { key, on }` for one workspace, `enabled` for
  all workspaces, and `code` or `work` (a client one release behind) for
  every workspace of that kind; `space` wins over `code`/`work`, which win
  over `enabled`, so a stale window's extra fields never widen a press.
  `away.apply` (admin) is the peer leg, and the `away` push follows every
  change.
- **The update and older readers.** A state saved or sent before
  workspaces had switches holds `code` and `work` alone: each is its
  kind's record, so every workspace starts from its kind's value and no
  thread changes at the update (`awayRecordsOf`). The state still carries
  `enabled`, `code` and `work` for a window, a phone or a peer one release
  behind (`awayStateFrom`, `awayKindSeen`): a kind reads on only while
  every workspace of it is away, and `enabled` only while both kinds do.
  A kind worked out this way carries the writer `derived`
  (`AWAY_DERIVED_WRITER`). An older client's Code or Work press sets
  every workspace of that kind and clears their own records.
- **An older computer between two current ones** (the box not yet
  updated, between two Macs) keeps no workspace's record and passes on
  only the worked-out kinds. Two rules keep his computers from ever being
  more away than he set. First (`joinKind`, awaySpaces.ts): a worked-out
  ON is never taken; a worked-out OFF is taken as the kind's off where it
  is newer than what this host itself tells older readers, so one
  workspace turned off at one Mac turns its whole kind off at the other
  (coarse, and safe), while a host's own word coming back changes
  nothing; once the two exchange records directly, the worked-out off
  gives way to the records it stood for. Second (`AwayService.holdSpaces`,
  set by remote/awaySync.ts from each linked host's own `away.get`): a
  host that sends its state to one that answers no records refuses a
  press on one workspace with `AWAY_SPACE_HELD` ("A linked computer runs
  an older Docket. Until it is updated, Away is set for all workspaces at
  once."), so his computers do not come to read differently. All
  workspaces at once is a plain kind record and still works. The host
  says the hold in its snapshot (`spacesHeld`, on `away.get` and the
  `away` push), so a window offers no row that would be refused: the
  foot's list, a workspace's own Away row, the Settings list and the menu
  bar's "Away in This Workspace" are shown not available, with the
  sentence on hover. Proof:
  awaySpaces.test.ts "two current computers with an older one between
  them", awaySync.test.ts "a host this one sends to runs the older build".
- **A workspace removed.** When the one host a workspace lived on removes
  it (a repo of that host alone, a job it is home to; `soleKeyOf`), its
  own record, where it still says on, is written off (`AwayService.forget`
  through `registry.workspaceGoing`) and travels like any record. A repo
  whose link stamp other computers hold, and a stand-in, clear nothing:
  the key lives on elsewhere. The window turns on only a workspace it can
  name (`awaySpaces()`); turning one off needs no name.
- **Between computers.** Two hosts' records join one by one, newest wins,
  off at a tie (`mergeAwayRecords`), so a flip of one workspace on one
  computer never brings back a stale value of another. A press here is
  stamped past everything this host holds for the kind. The tally's
  stretch runs while any workspace is away: the first on starts it, the
  last off ends it. No home host: a computer that holds a link (a Mac or a
  PC) sends every change of a record to every link, applies the box's
  push when newer and never sends it back, and link-up settles both ways;
  the box pushes each change to every computer registered there, so a
  flip on one Mac reaches his other Macs through it (remote/awaySync.ts;
  docs/box.md "Away from computer: one state on every host"). Only a
  person turns it off.
- **Each thread by its own workspace.** A host names a thread's workspace
  from its own rows and the link rows it holds, read at each ask
  (`threadWorkspaceKey`; `storeWorkspaceKeys` in server/workspaceKeys.ts,
  wired as `registry.awayKeyOf`): a job's thread is its job's; a thread in
  a repo linked to a job follows the job, the one it started from while
  that link stands, else the repo's oldest link's; a repo with no link is
  its own; a thread outside every workspace is Chats', or Work chats'
  when it is a Work thread. A link made or removed moves the answer at
  the next ask. The window computes the same keys for its tabs
  (oneDocket/identity; `hostKeyParity.test.ts` holds the two equal).
  Everything below asks "is THIS thread away", its workspace's switch
  alone: `SessionRegistry.awayFor` and `awayKey` (sessions.ts),
  `awayNow(session)` (orchestration.ts, the spawn's mechanics), the Mac
  bridge by the workspace the calling box thread names (`thread.space`,
  `away.forCaller`; macBridge.ts, macJobs.ts, macComputer.ts), the
  computer session tier per thread, and a Work scope's `away`
  (work/scope.ts, through `registry.awayFor`). A flip tells only the
  threads of the workspaces that moved, and answers only their waiting
  cards (`awayChanged(change)` with `AwayChange { any, moved, has(key) }`).
  One workspace's switch never makes a thread of another workspace go
  unasked. What Away may answer is still judged by the thread's scope,
  the fence, never by the switch (`awayVerdict(ask, scope)`). The Mac
  bridge takes the workspace a calling computer names for its thread as
  given (`callerOf`): only his own computers reach the bridge
  (`forwardRefusal` refuses a given or a managed one), so this is the
  trust the old `scope` had, over a wider choice.
- Readers with no workspace in hand take the reading that never answers
  for him where one workspace still asks. A thread this host holds no row
  for, or whose workspace is gone, is never away. A box one release
  behind names no workspace for its thread on the Mac bridge: that thread
  is away only while every workspace of its kind is (`away.every(kind)`).
  The night's screen proofs run only while every Code workspace is away
  (`away.every('code')`; scripts/lib/choreBench.ts `awayCodeOf` reads the
  same from the saved row). In the original layout, the toast and review
  read the stretch: they come when the last workspace turns off.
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
  the first line he reads is current. Each flip is an `away` entry in the
  timeline of every master whose workspace moved (a flip of Code or Work
  recorded before workspaces had switches still shows), and `batch.timeline` answers `away`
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
- **The desktop: all workspaces in one press.** The foot's Away row
  (chrome/AwayRow.tsx, above Settings in the original layout's rail, at
  the foot of One Docket's side column; a switch on lib/away.ts, its track
  from components/ui/switch-track.ts) is every workspace at once. Its
  track is on while all are away. Its press turns all on, from none or
  from some, and all off once every one is. Its label is "Away", or "Some
  away" while only some workspaces are, with the track off and the moon in
  the warning tone; there is no third label. The switch keeps the name
  "Away from computer", cut at the rail's default width. Its context menu
  (right-click, the menu key) lists the workspaces that are away, each
  ticked and pressed to turn that one off; with none away there is no
  menu. While no computer has Work on, "all" is Code's workspaces alone
  (`away.set { code }`, else `{ enabled }`; `awayParams`): it never
  speaks for a Work thread left from when Work was on.
- **One workspace's own switch is in that workspace's menu**
  (chrome/awayRows.ts): a ticked "Away" row with the moon in a One Docket
  tab's menu, after Customize and Appearance
  (features/workspaceMenu/actions.ts; a repo inside a job has none of its
  own, since its threads are the job's), and in the original layout's
  workspace menu after Workspace settings and Appearance
  (chrome/WorkspaceMenu.tsx, for the workspace in front; in a repo linked
  to a job the row reads "Away in <job>", since it sets the job). The top row
  carries no Away mark.
- **Naming a workspace** (lib/awayPlace.ts, outside `oneDocket/`). One
  Docket names its workspaces by its tabs' keys, with Chats and Work
  chats, and the shown tab as the one in front (`showAwayPlaces`, from
  frame/Frame.tsx; a utility page such as Settings is over the workspace
  it was opened from). The original layout takes what each computer
  answers for its own workspaces (`away.get` with `places`), since only a
  host reads the links, asked again at that computer's `work.links` and
  `workspaces` pushes. A workspace is always said by the name of the
  workspace its key names: a repo linked to a job reads as the job, so
  the words say what a press sets. With no key (the computer has not
  answered, it is one release behind, or the window knows the workspace
  only by its own name for this computer, `code:local:…`) a workspace has
  no switch: nothing is set by a guess.
- **Where else it shows.** Threads → "Away in All Workspaces" and "Away
  in This Workspace", two checkbox rows (menuTree.ts ids `away_all` and
  `away`, `MenuState.checked`; the second held with no workspace to name).
  Settings → Away has "All workspaces" and, while only some are away, the
  workspaces that are, each with a switch that turns that one off
  (surfaces/settings/Away.tsx, rows `away.all` and the list
  `away.spaces`). Work's page says where the jobs stand and opens Away.
  The Mac's menu bar item has no Away switch.
- **A flip in the window** (`sendAway`, `setAway`): shown at once by the
  hosts' own rules (`setAwaySpace`, `setAwayKinds`) until the host
  answers, then the host's stamped state joined record by record with
  what its pushes said meanwhile. A refusal puts the row back with the
  toast "Couldn't change Away", or the host's own sentence when one
  workspace cannot be set alone behind an older computer
  (`awayRefusalWords`); the Settings page shows the reason on its row
  instead (`flipAway`). Every Mac call a Work thread makes says
  `scope: 'work'` and its workspace, its background jobs' too
  (macTools.ts). The original layout folds the notice into the run and
  shows one toast on return, "Decided without you in N threads" with
  Review (chrome/AwayReturn.tsx, AwayReviewDialog in the dialogs chunk).
- **The phone today.** The phone still has two switches in its host menu
  and Settings, "Away for Code" and "Away for Work", each with its tally
  by the thread's scope (`AwayKinds`, `away.set {code}` or `{work}`). It
  reads the fields kept for older readers: a switch shows on only while
  every workspace of that kind is away, so one workspace away on the
  desktop shows as off on the phone, and the phone counts no stretch for
  it. Its press sets every workspace of that kind and clears their own
  records. A phone follow-up must read `all` and `spaces`, show a switch
  for each workspace (keys and names by `away.get` with `places`, or the shared
  rule; `away.get` with `places` gives each key and name) and one for
  all, and count a stretch while any record is on. The
  generated contract already carries the new fields (`bun run gen:swift`).
- Proof: `bun run script:e2e-away` (a haiku thread asks a question while
  away and finishes without a card; `script:e2e-question-waits` is the
  questions' own; a safe-mode haiku thread's Bash write
  is allowed with no card; a flip off reaches a running turn); unit tests
  away, awaySync, sessions-away, macBridge, macBridgeWrite, macJobs,
  macTools, peerCalls, macComputer, computer/bridge, approval, schedule,
  the drivers' allows and denials, AwayRow.dom, AwayReturn.dom; by
  workspace: awaySpaces (records, the update, older readers, two
  computers), away "a switch per workspace", workspaceKeys, sessions-away
  "Away by workspace" (the stubbed switch, and the real service wired as
  the server wires it: isolation, a key of no workspace, a link's move,
  the update from Code alone and Work alone), lib/away, lib/awayPlace,
  nativeMenuState, menuTree, Away.dom, workspaceMenu/actions.dom. The
  window proof: `bun scripts/e2e-away-by-workspace.ts` (two repos and a
  job: one press, one workspace's thread decides and the others ask).
- **A Work thread** (docs/agents/work-outbox.md) decides and carries on,
  and nothing it does leaves. `awayVerdict(ask, scope)` (src/shared/away.ts)
  answers by the scope of the thread that asks: a code thread as above; a
  Work thread's `addon_add` and `addon_remove` cards are denied
  (`awayAllows` in sessions.ts, at `requestApproval`, `interceptAway` and
  the flip's `answerWaitingCards`), its computer act the host reads as
  outward or the model flagged is held for the owner's press and asks no
  card, and text into a password field is denied. Away never releases a
  held act and never makes a grant: neither is a card. Away, for whichever
  workspace it is on, never answers an Outbox request (a thread's `outbox_request`,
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
  questions, approvals, the computer). Each record, a kind's or a
  workspace's, is judged by its own writer (the `by` beside its stamp),
  since he turns one workspace on at one computer and another off at
  another. One another host last set is not away until a peer's state is
  applied or he sets that same record here, the same value again included
  (his press on one workspace confirms that workspace, not its kind); a host whose peers are gone for good leaves that wait by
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
