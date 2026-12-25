# Master threads: a project's batch of root threads

docs/master-threads.md is the long account (why, the wire, the proofs);
this is the short one.
- **The run plan.** `plan_threads` with briefs, rounds or changes is the
  master's run plan, kept by its host; it begins as the master files it, then the host
  starts each thread itself (docs/agents/run-plan.md). Titles alone stay the
  board's list of what is coming. Once turned on (`setPlanFirst`, off in
  this build), a master that keeps a run plan is refused its own
  `app_start_thread` (`planFirstRefusal`): new work is an addition that
  waits for his press, Away or not.
- **Archive and restore.** The host handles a direct archive in
  `sessions.ts` and `masterArchive.ts`. It checks each batch root, including
  sub-masters and members on other computers. The desktop and phone ask for
  a typed reply (`report`). The `archive-check` reply counts working, waiting,
  stopped and pinned members, unreachable members and unlanded branches
  from explicit holds and Git. The member host checks its worktree and
  local refs against the target with the same `branchState` as the ETA.
  A build with no branch or one already merged adds no warning. A failed
  Git read protects the batch during quiet archive and boot repair.
  Only working or waiting members put Stop in the heading. The host checks
  the stamp again on confirmation. Older clients get a plain refusal.
  Archive never removes resources.
  A remote member checks its own state through `thread.archive`. Its master
  keeps the link. An approved archive records an offline member under
  `archive:away:` and checks it again on reconnect. It takes that member only
  at rest. A busy reply keeps the request for the next check. A restore
  cancels the pending archive. If a take fails, the host
  undoes the claims from that attempt.
  Each child records its owner in `archive:owner:<id>`. A separate restore
  clears the claim, even on send. Restore brings the master and local rows
  back first. A failed remote restore keeps its `archive:far:` claim and
  returns a `restore-pending` notice. The link hook and the minute timer
  retry outstanding claims. A board or end archive earns no master claim.
  Before status recovery, the first boot checks old local batches whose
  master already sits in the archive. It takes settled branches and leaves
  a branch intact if a descendant needs work or a check on another computer.
  It skips predecessors marked `archive:handover:` or named in a successor's
  original handover block, even after someone unpins the successor.
  `archive:repaired-batches:1` keeps the count and
  prevents a second pass. See `sessions-master.test.ts` and
  `masterSuccessor.registry.test.ts`.
- **The master is a role, pinned on the thread.** Any root thread is
  pinned as a master on its own row (`sessions.is_master`,
  `SessionMeta.isMaster`; "Make master thread" / "Remove as master" on the
  thread's context menu, rail row and tab; RPC `session.setMaster
  { sessionId, master }`, operate (any key that starts and steers threads;
  never admin), a subagent refused, answered as the
  thread's meta push; the row is disabled on an unsent draft with "Send a
  message first" as its tooltip, since the host pins only a thread it knows).
  **Master is shown as a type; in the data it stays this pin.** New
  thread opens a chat draft at once (chrome/NewThreadButton.tsx: no list
  of types), and an unsent code draft's row offers Chat | Master | Prototype
  as a 24px segmented switch with every other type behind the one control after it
  (chrome/DraftType.tsx; `DRAFT_CHOICES`, `OTHER_THREAD_TYPES` in
  surfaces/threads/threadTypes.ts, where a lane adds a choice; a research
  draft's options sit after its type and leave with it; a draft with no
  project offers no Master). Master is a chat born pinned: the
  pick is kept on the draft's record as `master`, and
  its first send passes `session.create { master: true }` (operate, like
  any create; only `permission: 'auto'` raises it to approve through
  `requiredCapability`, and a create that names none is held to `edits` for
  a key without approve, new-thread-access.md; a subagent refused), which sets the flag before
  the eager boot, so the first spawn is a master's; the phone's draft row
  offers the same pick to any key that can send. Several threads of one project may be, each with
  its own batch keyed by its id. `projects.master_thread_id` is read once
  into the flag when the column is added and ignored since (the column
  stays; `ProjectMeta.masterThreadId` left the wire). Its tab reads one
  muted "Master" after the title; nothing else marks it.
  `isMasterSession(session)` (orchestration.ts) reads the flag off the live
  row when the registry knows the id (the harness boots eagerly at create,
  so a thread pinned after that still gets the batch tools and supervises
  its batch; its prompt and tool set were built at that spawn, so
  `setMaster` drops the handle of a booted thread with no turn running,
  pinned or unpinned (a watching master unpinned idles first), whose next
  send spawns a harness that knows what it is, and whispers
  `masterPinNotice` into one mid-turn or still booting, the next spawn
  carrying the change), `registry.isMaster(id)` in the registry,
  `isMasterThread` (lib/masterThread.ts) in the renderer. The master's
  prompt carries `MASTER_MECHANICS` through `mechanicsFor`.
- **A chat pins itself.** The first `app_start_thread` from a chat
  pins it before the create (`SessionRegistry.selfPin`, the rule
  `chatPinsItself` in orchestration.ts; told on `started`, taken back on
  `refused` when the chat has no batch thread), so the new thread carries its id:
  a root chat with no master of its own that is a code chat with a project
  or a Work chat (in a job, with a project or none, or in Work Chats). A
  chat of a job in one of its repos does too where he started it himself;
  one a thread of the job started works in that job's batch. A chat in a batch keeps handing its
  starts to that batch; one asked for `master: true` hands the batch to the
  new master and stays a chat; a start across a workspace link pins nothing.
  The turn hears `<master-pinned>` (`masterPinNotice { self }`) with the
  mechanics, and on Claude where its batch tools are, deferred at its spawn
  (`batchToolsFor`; the notice names the ones that thread has,
  `masterToolsDeferred`), each still checking the pin at the call. A code
  chat lists `batch_rules`, `batch_gate`, `deploy_watch`, `adopt_thread`,
  `archive_threads`, `restart_elsewhere`, `move_thread` and `needs_you`; a
  chat that carries a job lists all but `restart_elsewhere`. The bridge lists the same but
  `needs_you`, a master's there. A chat he unpinned lists none
  (`mayPinItself`, sessions.ts; no `TEMP_CODE_MAY_PIN` on its bridge). A Work chat that pins itself is a Work
  master as he makes one: the same fence, and the land step until he writes
  more (see "A Work chat's earlier starts"). A handle that sat through a pin or an unpin mid-turn is put
  down at its next turn start (`pinMoved`), never while its own background
  tasks live, so that turn's harness is a master's. "Remove as master"
  stays his and is remembered (`master-declined:<id>` in settings): that
  chat does not pin itself again until he pins it. At the end of a batch
  with no thread that lands a branch and no landing on its row, the
  built-in steps (gate, release, publish, deploy) are skipped as "nothing
  landed", whoever wrote them; a shell step runs as written. So a chat that
  starts one research thread gates and releases nothing. Only a `steps`
  list marks the steps written (`StoredBatch.stated`): a summary or `then`
  alone does not. Steps nobody wrote skip a gate or release whose script
  (`scripts/gate.ts`, `scripts/release.ts`) the checkout lacks, with the
  reason, never red.
- **A Work chat's earlier starts.** A Work chat that becomes a master, by
  its own start or by his Make master (one path: `SessionRegistry.bringIn`
  from `setMaster` and from `selfPin` once its start went through), takes
  into its batch the threads it started before the pin. `earlierStarts`
  (work/scope.ts) picks them: root Work threads whose `startedBy` is the
  chat, of its own job (`batchMayHold`), unarchived, in no batch and no
  masters themselves. The engine's door checks each again
  (`Batches.joinEarlier`, then `setBatchMembership`), so an id from outside
  the fence joins nothing. A thread that would hold the batch (failed,
  stopped, paused, no finished turn) stays out. Threads that joined done
  run no end and send the master no report: the pin wakes nobody. One still
  at work joins and the batch ends on it as on any member. A code master
  takes none, since its end lands and gates branches; nor does a master in
  another's batch; a marked code thread a Work chat started joins by its
  start alone, never here. Nothing runs at boot: an old chat changes only
  when he presses Make master or it starts a thread. A thread that joins
  this way keeps its own `updatedAt` (`updateSession { keepTime }`, passed
  by `setBatchMembership { earlier }` alone; `adopt` writes the time as
  before), so its place by last activity, its read mark and its "Archive
  done" age do not move. One that joined settled is marked `unreported`
  (`SessionMeta.unreported`, the setting `batchUnreported:<id>`): its
  master never heard that result, so it keeps its own unread mark under
  the master and the master's row reads unread for it
  (read-and-unread.md "A master's batch"). The mark goes at the thread's
  next turn start, when it leaves the batch, or with the thread. The
  thread menu offers Make master on a Work chat or research thread, with a
  project or none (lib/threadMenu.ts); a pinned Work thread of any type
  keeps Remove as master. Tests: work/chatMaster.test.ts.
- **What a job's master adopts.** A master he started takes any thread of
  its own job with `adopt_thread`, here (`setBatchMembership` asks
  `batchMayHold`) or on another of his computers, where the call names the
  job's sector and that host checks its own row of the thread
  (`thread.adopt` `job`, work/scope.ts `wireJobOf`; never a withheld
  job's). One a thread of the job started takes only its own starts
  (`Batches.adoptTool`); he adds the rest from the board, whose
  `batch.adopt` keeps the job's whole reach. A Work master with no project
  is offered its job's Work threads with no project on its host
  (`adoptCandidates`, master/boardActions.ts).
- **The master edits until a thread is live.** The claude driver no
  longer denies a master Edit, MultiEdit, Write and NotebookEdit at its
  spawn. A PreToolUse hook asks at each of those calls
  (`masterEditRefusal`, batch.ts) and refuses while the batch has a thread
  that is queued, starting, running, waiting, watching or paused
  (`Batches.liveChild`), here or on another host, or a sub-master whose
  own batch is open or red; with none live the tools are the master's again. Asked per call because a chat becomes a master
  mid-turn and the tool set is fixed at spawn. The shell is not held, nor
  is a Codex or Muse master's native file change: under full access
  neither harness asks the host first, so the rule there is the master's
  own words (MASTER_MECHANICS: "you edit no code, even if you can").
  Under the asking policies Codex asks first, and its file-change approval
  (`item/fileChange/requestApproval`, `applyPatchApproval`) is declined
  with no card while `masterEditRefusal` refuses, the reason a `batch`
  notice row (drivers/codex.ts).
- **Sub-masters.** A master in another master's batch (`isSubMaster`:
  the pin and a `masterId`) starts with steps of land alone
  (`SUB_MASTER_BATCH_RULES`, `startingRulesFor` where the row is first
  made) and reads one more line (`SUB_MASTER_MECHANICS`): the batch above
  runs the gate and the release once, and it writes such a step only when
  its master tells it to. It is one thread of the batch above: its settles
  wake that master as any batch thread's do, it counts as done there only
  when its own batch has closed with no red step that stops its end (`subOpen`), and a
  landing in its batch is kept on every row above in the same project
  (`landedBelow`, `StoredBatch.below`): the end steps above reopen, the
  release notes above carry its subjects, an early `batch_gate` counts it.
  The top board's drawing of the row is not built yet.
- **A thread starts a master too.** `app_start_thread { master: true }`
  (apptools.ts; the bridge declares it for Codex and Muse) passes
  `master: true` to the create, so the new root thread is pinned before its
  eager boot, as his Master pick on a draft makes one; it shows and unpins in
  his window as his own do. Any thread that may start a thread may start
  one, in the same places: in its own workspace (a Work thread's is a Work
  master) and across a workspace link (a Work thread's is a marked code
  master, a code thread's a Work master). Any type the start path allows,
  as he pins any root thread by hand. On another host it is refused
  (`MASTER_HERE_ONLY`: `thread.start` carries no pin). It joins a batch by
  the starter's rule (`batchMembershipOf`): a master's master is a batch
  thread of the starter, and so a master may start masters, as he can nest
  them by hand; a plain thread's master is in no batch, unless that thread
  is itself in one. Depth and count are bound by the running cap and the
  queue alone. It gets no more tools than a master he pins; one that
  carries a job has the early gate, the deploy watch and the move where his
  press stands behind it ("A master that carries a job" below); a marked master's batch holds only marked threads
  (`batchMayHold`). No tool lets a thread pin or unpin an existing thread;
  `session.setMaster` stays his. Proof: `bun run script:e2e-master-start`
  (a Work thread asked in words starts a master, which starts one thread and
  reads its answer); tests in work/links/masterStart.test.ts.
- **Where a One Docket master is filed.** A master started in a repo in
  One Docket names no project and makes none: it takes the repo's home
  project (the project of the thread he stands in, else the one holding
  his newest own thread, else the oldest root project;
  oneDocket/features/project/home.ts,
  [one-docket.md](one-docket.md#a-repos-home-project)). Its batch, its
  project block and its place in Classic and on the phone are that
  project's. A successor started from it stays in the same project.
- **A successor master.** "New master from this…" (thread menu, rail row,
  tab; master/NewMasterDialog.tsx) and `app_start_thread { master: true,
  from }` start the next master for the same work (masterSuccessor.ts):
  the old one's standing rules, its steps when someone wrote them (a land
  or then he chose carries alone), its notes
  as a `thread:` seed, and its folder (a worktree project gets the next
  name, `nextName`). `session.successorPlan` fills the dialog; Continue
  opens a master draft whose first send is `session.create { successor }`.
  A Work master in Work Chats has no project: its menu offers the row all
  the same, and Continue opens a Work Chats master draft in its own folder
  and workspace (lib/successorDraft.ts `successorPlace`), where the host
  starts it.
  A draft that moves to a new folder names it in the draft row, still (a
  folder-add glyph and the name), where the folder and branch pickers stand
  on any other draft: the host makes the folder at that send, and a pick
  there would act on the old checkout (Composer.tsx `DraftRow`).
  The first message's stamp ends with `## The master before you`: the old
  transcript's path, its report (the `## Outcome`), and whether it still
  runs, and the rules it carried in one line. The old master is archived
  once that first message is stored, when its batch has closed and it has
  no work (a paused turn and watched background work count); a batch
  stopped on a red end step has not closed (`Batches.unfinished`, as the
  batch above reads a sub-master), so a failed gate stays in view; else it
  stays. The pick (`successor:<id>`) is spent only once that first row is on
  disk, and the archive it owes is kept (`successor-archive:<old id>`) until
  it ran: a restart in between keeps the seed and the block, and boot
  (`finishFollowedArchives`, from resetStaleStatuses) archives the old master
  only if its batch may still close. A master that started its own successor
  is marked with that first row (`successor-handover:<id>`); at its settle the
  mark becomes the same owed archive, and a boot archives one found at rest. A master that starts its own successor is archived when its turn
  ends. Classic's dialog alone offers a next folder: One Docket's does not,
  and a master a thread starts works in the old one's. A worktree project of the folder's name is reused, and two starts
  of one name at once make one (`folderProject`). A folder made now opens
  its journal with a line that names the old folder's (`journalFollows`,
  mirror.ts: `follows "<old name>"; its journal: <path>`); a folder already
  there keeps its journal as it was. The phone has the
  same row in a master's ⋯ and a sheet of the same switches with his first
  message, which creates the successor at once (docs/agents/ios-client.md).
  The draft is its own (`#successor:<old id>` on the project's key, the old
  master's host). The new one joins no starter's batch; a master a job
  started before the job came with it, or one of the other scope, is
  refused. A master that carries its job in a repo is followed by one of
  the same kind: his press names the job (`successorCreate`, admitted as
  any thread of the job in a repo is, `workAdmissionFor`), and of threads
  only one of that job may start it (`successorStarterRefusal`: the notes
  it carries are the job's). Tests: masterSuccessor.test.ts, .registry.test.ts,
  NewMasterDialog.dom.test.tsx.
- **A batch's threads know their batch** (2026-12-19). A root thread with a
  master opens its first message with `<batch-context>`
  (src/main/server/batchContext.ts, pure; sessions.ts attaches it beside the
  project block, so the message reads project block, batch block, thread
  instructions, his words). It says whose batch the thread is in, points at
  the master's notes in one line (`app_read_thread <master id>`: the digest
  carries `## Notes`, no notes text is copied), and lists the batch's other
  root threads on this computer, newest first, 8 at most (`BATCH_INDEX_MAX`),
  the rest counted ("…and N more", or "This batch has N other threads on this
  computer." when none is named). A counted thread gets no pointer: no tool
  lists a batch, and the reader may not open every thread it counts. A row is
  the type, the title (60 code points, `<` and `>` taken out, a double quote
  made a single one so it stays inside its quotes), the status, the age and
  `app_read_thread <id>`. The block holds no file path: every pointer is a
  tool call, which checks the reader's reach when it is made.
  Who gets it: every root thread with a `masterId`, whatever started it (a
  Classic window, One Docket, the phone, `app_start_thread`, another
  computer); the host does not know the layout. A sub-master reads the batch
  above and its own threads read its batch. A subagent and a thread with no
  master get none. When the master is on another computer the block names it
  `<host>:<id>` with no title, from the owner mark (`farMasterHost`,
  orchestration.ts: the thread's own mark, else its starter's), and lists the
  batch-mates this host holds; with no mark it says only "a master on another
  computer". A start the box carried for another computer (`thread.forward`)
  names the computer that asked, never the box: the mark is the asker's.
  Batch-mates on other computers are neither named nor counted yet.
  A thread adopted after its first message (`setBatchMembership`) reads the
  block once, with the next message its harness takes, after the master's
  rules and with no project block again: the mark `batchContextOwed:<id>`
  (settings) is set at adoption and cleared when that message is delivered,
  so a failed send owes it still. A `/compact` command and a watchdog's
  retry carry none. Same words, same reach rule, same budget.
  The walls: a thread is named only where `SessionRegistry.reachOf(reader,
  thread)` answers `'words'`. A `{job}` or `'state'` answer, a check that
  throws and one that takes over three seconds (`BATCH_REACH_WAIT_MS`: a slow
  job home never holds a send) are all counted, never named. The master's
  title and id follow the same rule; without it the block says "a master's
  batch". The reach is asked of the master and the 8 newest alone, so a
  thread the reader may not read takes a slot and is counted.
  For a batch thread the project block's list (threads.ts `projectContext`,
  its words unchanged) leaves out the master and the batch-mates, archived
  ones too, so nothing is said twice; a thread with no master reads the list
  as before. A marked thread that read plain batch-mates' titles and
  transcript paths in that list now hears them only where its reach is full.
  The block is held under `firstMessage.batchContext` (1,792 bytes,
  src/shared/promptBudget.ts) and drops its oldest rows before it passes it.
  Tests: batchContext.test.ts (each wall), sessions-batch-context.test.ts
  (the stored first message of each kind of thread), promptBudget.test.ts.
- **Subagents have titles.** `spawn_agent` (and each batch entry, and the
  codex bridge's `app.spawnAgent`) takes `title`, 3 to 6 plain words the
  transcript, the rail and the Agents list name the agent by; the
  orchestrator's prompt asks for it, `cleanAgentTitle` keeps it one line of
  at most 60 characters, and a batch entry never inherits a top-level one.
  An agent spawned without one starts on its task's first line and the host
  writes its title from the task at once (`SessionRegistry.titleFromTask`,
  the root threads' one-shot `generateTitle`; a rename before it lands
  wins, no answer keeps the first line); a spawn on another host sends
  `autoTitle` on `thread.spawn` and that host writes it.
- **The children are root threads, not subagents.** Each carries the
  master's id (`sessions.master_id`, `SessionMeta.masterId`,
  `session.create { masterId }`) and, when it waits for a sibling, that
  sibling's id (`after_id`, `after`); any type, model, effort, context
  window or host. **The batch follows the starter** (`batchMembershipOf`,
  orchestration.ts): a thread a master starts carries the master's id; a
  thread a batch root starts (a plan calling `app_start_thread` for its own
  build) inherits that root's `masterId`, unless that batch is gone
  (`batchGone`: its master held here and archived, or no longer a master;
  a master on another host is that host's to say); `startedBy` stays the
  caller either way. A batch that is gone holds no landing either (`hold`,
  `remoteLanding`): a thread that still names it lands now, as one of his
  own, and the landing's receipt records nothing on the former batch: its
  row is not reopened and its each-landing commands do not run. One door
  (`liveRow`) answers "gone" for every landing path: `hold`,
  `remoteLanding`, `landed`, and a sub-master's landing told to the batch
  above (`landedBelow`). A far host's withdrawal is the one exception: it
  clears its own hold, made before the master went away, whether or not the
  batch is gone (by its id, else its commit; never one the end has begun to
  merge), so a pin again finds no stale hold. A saved end of a gone batch is not
  dispatched at boot, and a completion check that finds the master gone after any
  of its waits stops there: no step, no archive, no "done". Its phase stays on the
  row, so a pin again goes on from it once. A run already under way stops at
  its next act: one act, one check, at its start. The end's acts are the
  origin sync, a held merge, gate, release, publish, deploy and one shell
  command. Each reads the check once where it starts, after every wait
  before it (its line, a branch read, the box's version), through one door
  (`actStarts`) that every path uses: the automatic end, `batch_gate`'s gate
  and release, each-landing commands and a far hold. The late-landing rule
  (`deferForLanding`) is the automatic end's own, and so is `joinedSince`: a
  far start in placement (its answer still out, `pending`, or kept and still
  placed by its host, `placing`: set by a `starting` answer and by a read
  that says it, ended by a read without it from a host that says it,
  `CROSS_HOST_PLACING_PROTOCOL`), or a thread that joined since the cycle
  began, pauses the end at its next act (its merges, its origin sync and the
  older box's plain deploy retry too), the cursor kept; a refusal lets it go
  on, a real join opens a new cycle. A thread whose harness boots says
  `starting` without `placing`, and is no placement. The completion reads it as well, after its read of the
  far hosts (the read that hears a far start's refusal, which the host watch
  asks for while a start is in placement), before each archive it makes and
  before it writes done (`joinedNow`): the old cycle's word stays owed, and a
  thread that joined is the next review's. What that read found is said
  first: the board's outage, and a member whose host is out of reach holds
  the word with that reason, told once, before placement defers anything. A far start in
  placement arms nothing (only a child that joins does), the saved cursor
  does not resume while one stands, and a review that comes while the end holds its guard (its
  admission, its refusal) is kept for when the guard lets go. An act that did not start
  stays owed on the run's record, and a pin again resumes the run there
  (`review`, as a restart does), scheduled by the pin itself (`setMaster`'s
  `onPin`, which the engine hears); `batch_gate` says nothing was tagged, and
  its release stays owed to the end. An act that started finishes, and its
  result stands. A held merge or the origin sync stopped at its start leaves
  the land step owed (a held merge keeps its hold), and the end runs again
  from the land step. A merge is one act: its move, its push and its
  receipt go together, and nothing reads the check between them (the
  shutdown and Git checks stay). Its one check is at its first write: the
  target's move, or the push when the target already holds the commit
  (mergeBranch.ts `atFirstWrite`); the queue turn, the fetch and Git's reads
  are waits before it, and the turn checks only who holds the branch. Inside
  a held landing (mergeReview.ts `landHeld`'s `live`) the rebase and the gate
  are each checked where they start; a hold stopped anywhere keeps its
  checked commit. Each landing carries its own ordered list of each-landing
  commands (`landingDebts`), saved in one write with the landing; a branch
  the end merges itself (all-at-once) is such a landing, its list saved with
  its record. The end's steps begin by running every landing's list and
  waiting for them (`drainLandings`), and so does the completion check
  (`thenPhase`), live and at boot from a saved owed row, so no gate,
  release, archive or done comes before them. A command
  leaves its landing's list in the write that starts it; a red command, or a
  run with nowhere to run, clears that landing's rest; a gone master leaves
  the rest owed. Runs, replays and clears touch one landing's list only, and
  a replay never takes a list a run of this process holds. The line of such
  runs holds the end while any of them waits or runs. At boot a command still
  queued is pending again and its landing's list replays it; one that started
  and was cut is lost and told once, never run again for that landing, and run
  for any other landing that still owes it. A lost landing command leaves the
  saved end standing: it resumes, drains the other lists, then goes on. Deploy from the Mac to an older box reads the check again
  before its plain second request (peerDeploy.ts `deploy`'s `live`): gone,
  nothing is asked, and the deploy stays owed to the pin. It runs in `app_start_thread`, the cross-host `thread.start`
  (`masterId` rides in the args; the Mac stamps it and the box caller as
  `startedBy`) and `SessionRegistry.create` when `startedBy` names a thread
  and no `masterId` was given; the board's add sheet passes `masterId`
  itself. A plan child's auto-started build (planFlow.ts) inherits the
  plan's `masterId`, `after` and `startedBy` the same way; `planThreadId`
  links the two. `batch.adopt { masterId, sessionIds }` (operate) and the
  master's `adopt_thread { threadId }` tool (codex `app.adoptThread`) bring
  an existing unarchived root of this host in (`masterId`, and `startedBy`
  when it had none); a master, a subagent or a thread of another batch is
  refused with its reason. A plain code master cannot adopt a protected
  thread, even if only a message marked it. This also holds for a far adoption.
  `batch.archive { masterId, which: 'done' |
  'all' }` (operate; it never deletes anything, and an older client's
  `removeResources` is ignored) archives the children through the
  fleet's `session.batch` (done = done, or idle after a turn; all = every
  one, the queued ones archived first so stopping a sibling never starts
  them, then the live ones stopped) and leaves the master.
  `supervisedBy(caller, session)` is the one check every supervision tool
  runs: the caller's subagents, and for a master every root thread on this
  host carrying its id, and every far one of its batch whoever started it
  (crossHostAgents `childOf` reads the batch index); a refusal says why and
  what to do (`refusedAgent`: the `<host>:<id>` of a far thread, a batch
  thread's subagent is that thread's, another batch, adopt_thread).
  `list_agents` marks rows `subagent` or `thread`. Stop, archive, delete
  (docs/master-threads.md "Stopping, archiving and deleting a batch
  thread"): a person may do all three to any batch thread; a master stops
  (`interrupt_agent`: a batch thread with its own subagents,
  `registry.stopSubtree`; a queued thread leaves the queue unstarted,
  archived, which is what a Stop does to any queued row now, the master's,
  a far host's `thread.interrupt` or a tree stop) and archives
  (`archive_threads { which | threadIds }`, codex `app.archiveThreads`,
  `Batches.archiveTool`) and never deletes (irreversible: the person's;
  MASTER_MECHANICS says so). A tree stop's subagents report to no one
  (`quietSettles`), and a stopped turn's settle leaves parked reports for
  the next turn. `session.interrupt { subtree: true }` is a menu's Stop:
  the thread and what it started, never its parent (a subagent line, the
  Agents section's Stop). The renderer says every failed thread action
  with the host's reason (lib/threadActionFailure.ts), never swallows a
  Delete or Archive, and the board drops a deleted child at once
  (`useBoardLayout` remembers a listed child the store stopped holding,
  `boardLayout`'s `removed`; the host re-pushes the batch on a removal it
  listed). Proof: sessions-batch-actions.test.ts,
  MasterView.dom's board actions and `bun run
  script:e2e-batch-child-actions` (real haiku threads). A thread
  settling (idle, error, waiting; never a pause) reports to everyone in
  `settleTargets`, once each: its parent or else its master
  (`settleTarget`), and the thread that started it (`startedBy`) when that
  is someone else, so a plan's build started by the plan reports to the
  master and to the plan; `notifyParentOfSettle` writes the
  `<subagent-report>`, a waiting one with its question for `answer_agent`;
  a `wait_for_agent` in flight takes the settle instead. A far child's
  settle has a fixed id on its host, the seq of the status row it settled
  on (`settleSeq`), carried by the wait's answer, a check and the push
  (`crossHost.settled`), which its host sends about 300 ms after the wait
  answered. A read that returns a settle marks it collected for that
  reader (crossHostAgents.ts `collected`) and drops a parked copy
  (`dropSettleReports` by id); a push of a settle already collected is
  taken and wakes no one. A push that came first (a slow link) is parked
  until the read drops it. A read whose answer is lost collects nothing,
  so the push is the reader's; a give-up always goes, since no read
  carries its reason. A host that sends no id keeps the older rule, by
  the times the two reads were made. What any read gives a master of a
  thread (check_agent, wait_for_agent, app_read_thread, here or on
  another host) is the one reach rule on the thread's own host
  (work/scope.ts `reach`; workspace-links.md "Reach between threads"):
  its words, its words under its job's material line, or its state; a plan child's
  plan-complete report is its one report; two threads naming each other as
  master wake neither. A thread a master (or a batch root) starts on
  another host is a batch member there and counted here: the asking side
  indexes it under the master (`crossHost.batch.<masterId>`),
  `Batches.members` joins it with the local roots keyed
  `<envId>:<sessionId>`, `batch.get` lists every child with its host
  (`children`), its state comes from the settle pushes and one
  `thread.list` per host when the local children are done (a far child is
  done when its host says `done` or `idle` and no landing of it still runs
  there: `CrossHostThreadState.landing`; a read or settle its host made
  before the one kept is dropped, by the host's own `at`; a read names the
  thread's last landing, so a lost `landed` report is counted once from
  it), its settle report's
  `completedTurn` marks the master unread as a near child's turn does
  (docs/agents/read-and-unread.md "A master's batch"), a host out of reach blocks the
  end as `unreachable` naming the host, whatever its thread last said (one
  seen done may have started again; `checkHosts` reads the host again each
  minute and the row says "Waiting on the link"; archiving it while its host
  is out of reach takes it out of the batch here, and Docket tries the
  archive once its host answers, only if that host checks rest and the thread
  is still at rest; a thread taken out by name
  (`archive_threads` with ids), or a far one out of the batch here, takes its
  hold with it, and the end reads the batch again before each held merge,
  `leave` in batch.ts; a thread whose branch is held is not "done" for Archive
  done, and one he archives himself still lands, `archivable`), Pause and Resume cascade to it
  (`thread.pause/resume`), `batch.archive` archives it there
  (`thread.archive`, listed in `succeeded`), `batch.adopt` takes a
  `<envId>:<sessionId>` root (`thread.adopt`), and it lands through its own
  host's `merge_branch`, which asks the owner first (`crossHost.landing`:
  held with `{ branch, host }` under all-at-once after a push to origin,
  else merged and pushed there and reported); the owner's land step fetches
  origin and fast-forwards the project checkout before the gate and release,
  and merges a held far branch from origin. The sender cuts its commit
  subjects to the schema's limit (`landingSubjects`): the owner refuses the
  whole call past it, and that landing would never be counted. A far landing says where it actually
  lands: its host adds the repository its thread's checkout reads
  (`crossHost.landing { repo }`), started or adopted alike, and keeps it
  with the receipt at landing (`keepLanded`), so a read that recovers a lost
  report hands the engine the same destination. One in another
  repository, or on another target than its code master's project branch,
  is neither held nor recorded, so it arms nothing above and enters no notes
  (`otherDestination`); a second checkout name of the same repository and
  branch counts. Unknown on either side (an older host, a checkout with no
  repository read, a Work master's linked work), it counts. docs/box.md "A master's batch across hosts".
- **Orchestration threads are retired.** He rejected the type twice; in use it
  was an implementation thread that could not edit, one more supervisor under
  the master. No desktop picker offers it (`STARTABLE_THREAD_TYPES`,
  surfaces/threads/threadTypes.ts; AddThreadDialog; the Start build dialog;
  the milestone's button is Build milestone N, a thread the brief points at
  the project plan, with no planPath; the thread menu lists an old row's own
  type, ticked), the planner's preamble no
  longer suggests it, and `app_start_thread { threadType: 'orchestration' }`
  (Claude's tool and the bridge alike) starts an implementation thread and
  says so in `typeNote` (`ORCHESTRATION_RETIRED`, apptools.ts), so old batch
  files still work. Old rows keep their type and OrchestrationView; nothing
  was migrated. A batch's implementation thread spawns under the
  orchestrator model policy (`policyRoleOf`, its `masterId`). The phone's
  pickers offer it no more either (`ThreadChoices`, docs/agents/ios-client.md);
  it decodes the old rows by the generated enum and still draws them.
- **A code chat makes a small fix itself.** Its handoff text (threads.ts
  `codeChatHandoffs`) says to land it on the project's branch in the
  project's own checkout, with the merge note when the project reviews
  merges; the one handoff question is for more than a small fix.
- **The master's block is the playbook's core** (2026-12-19,
  [master-playbook.md](master-playbook.md)): `MASTER_MECHANICS` is
  `playbookCore()` (src/shared/playbook/core.ts) and Away's report line, read
  before the subagent tools on Claude. It keeps "A question is not a go:
  answer it and wait." and "Do what your tools can do (deploy, sign in by
  computer use, ssh); never hand him a command.", and lists the chapters a
  master opens with its `playbook` tool.
- **A research thread's settle carries its report.** The `<subagent-report>` of
  a root research thread that settles idle names `Report: <path>` and the
  report's TL;DR (its `TL;DR` section, else the frontmatter summary, 1,200
  characters at most; `reportTldr`, orchestration.ts), so the starter reads the
  report and not only the last reply.
- **Routing reaches every spawner, once he saved it.** `mechanicsFor` prints
  Settings → Subagents' Routing table for every Claude thread that spawns
  when a rules row is saved for its workspace or for all; the
  built-in rows name older models, so with nothing saved no thread reads them.
  Conduct stays the orchestrator prompt's alone; an old orchestration row
  reads Routing the same way (`savedRulesOf`, the workspace by the thread's
  project, else its own `workspaceId`).
- **A thread is the person's choice; the model policy is for subagents.**
  The orchestration rules (src/shared/rules.ts `modelApproved`,
  `approvedDefault`, `fitReasoning`; Settings → Subagents' Who may start it, Everyone /
  Lead threads only / Off, Fable orchestrators-only by default, and a
  model the saved rules do not list is Off: a copy saved before that rule
  is written out once with every catalog model it lacked as Everyone,
  `explicitModels`) govern `spawn_agent` alone. The page lists every
  provider's models from the host's live catalog (`catalog.get`, asked at
  each mount: the static rows, the probed ones such as Muse Code's, the Meta
  rows under claude and codex), an empty provider as one muted line, and a
  model the rules name that the catalog lacks as a muted "not on this host"
  row that keeps its policy (`staleModels` in lib/tcserver/rules.ts). A
  probed row the copy never decided reads its `defaultApproval`
  (`withProbedDefaults`, applied in `rules.get` and `rulesFor`, never
  written back, so the page and `spawn_agent` agree on each host); the page
  saves Off as `approved: false` so a decision is never taken for absence. A static catalog
  row is judged the same way through the copy's `seen` list, the catalog keys it has been
  read beside: a row it has never seen (GPT-6.3 Astra on rules saved before it) reads its
  `defaultApproval` once (`withNewRowDefaults`, in `getOrchestrationRules`, never written
  back), and the next save stores the row and the key, so a later Off stays off. A copy older
  than the list counts its `models` keys as seen. `seen` only grows: every save keeps the
  stored copy's keys (`mergeSeen`), so an older peer whose schema drops the field wipes
  nothing (sessions-new-rows.test.ts). The rules and the thread
  defaults have one copy, on the box: `remote/rulesSync.ts` on the Mac
  seeds each shared scope (global, and every workspace by `linkId`) from the
  Mac once, then follows the box on link-up, its `workspaces` push and
  every 5 minutes (a read sent before a forwarded write never lands over
  it), and sends `rules.set`/`defaults.set` there (refused while it is
  offline; the box stores a rule for a model it cannot run). `rules.get` and
  `defaults.get` answer `home { name, online }` when the copy is another
  host's: Settings → Subagents and New threads say "Saved on the box, for
  every computer." under the title, or that the box is offline with every
  control held, and a refused write rolls back with the row's red line. Each host also knows what the others run
  (`peerCatalogs.ts`: `catalog.exchange`, admin, on every rules sync; kept
  under `catalog:peer:<envId>`), since one copy of the rules cannot make the
  box run Muse Code: the spawnable table lists another reachable host's
  approved rows this one lacks under that host (`- muse on <Mac>
  (environmentId: "mac"):`), `spawn_agent` and `app_start_thread` that name
  a host check the model against that host's rows (`hostCatalogView`), one
  that names none is refused with the environmentId that reaches it
  (`hostServing`), and `withProbedDefaults` reads every host's probed rows.
  Proof: `bun run script:e2e-rules-sync` (`TEMP_CODE_PROBED_CATALOG=<file>`
  answers an isolated instance's probes; docs/box.md "Orchestration rules
  and thread defaults: one copy, on the box"). `app_start_thread`, the
  cross-host `thread.start` and `session.create` check the catalog only (the
  named host's for a start there): the model exists for some provider, the
  effort is on its ladder (else refused, never clamped), `context1m` where
  offered. `spawn_agent`'s refusal of an orchestrators-only model and the
  approved table point a thread at `app_start_thread` for the same model as
  a thread.
- **The queue: `after` and the running cap.**
  `ThreadScheduler` (src/main/server/scheduler.ts) creates a thread
  `queued` (SessionStatusSchema: not live, never counted, never resumed by
  the liveness sweep) for three reasons. Its `after` sibling has not finished
  (met when the sibling is `done`, or `idle` after a turn, or archived or
  deleted; one that errored, stopped or paused keeps the waiter queued,
  and a sibling that is a master is finished only once its batch is
  closed with no red end step (`Batches.unfinished`, as the batch above and
  a successor read it), the scheduler woken when it closes: `batchOpen`,
  `batchClosed`);
  only a root whose create opted in waits on `after` (`session.create
  { queue: true }`, or any thread with a `masterId`), on its first message.
  `after` holds on this host only: an `app_start_thread` to another host
  that names it is refused (`AFTER_HERE_ONLY`), a code master's included,
  since `thread.start` carries no such field.
  Or the host is at its running cap (src/main/server/admission.ts): the
  `admission.maxRunning` setting when pinned, else floor((budget − reserve)
  / perProcess) (and on macOS also capped at `cores * 5`, `DARWIN_THREADS_PER_CORE`),
  budget the smaller of the cgroup's memory.high/max and the
  machine's memory, reserve the larger of 15% and 8 GiB on Linux and Windows (50% and
  16 GiB on macOS), perProcess each provider's median harness tree read
  every 60 s, weighted by the live mix (PSS from smaps_rollup on Linux,
  240 MB until five readings, Antigravity and Muse 320; whole-tree physical
  footprint via `top -l 1 -stats pid,ppid,mem` with tree-summed `ps` fallback
  on macOS, 200 MB until five readings, Antigravity and Muse 280; CIM working
  set and 450 MB on Windows); admission also pauses while available memory is
  under 10% of the budget (on Linux the smaller of MemAvailable and the
  cgroup's room, `cgroupRoomBytes`; `kern.memorystatus_level` on macOS:
  os.freemem() there counts only never-used pages). A parked `watching`
  thread holds no slot and wakes past the cap. Slots are
  counted by handle: every harness up or booting counts (`handles` ∪
  `starting`), whatever its row says, and a running or watching row with
  no harness (a zombie the liveness sweep has not reached, a master Stop
  idled) holds none. That is, every live
  harness counts, roots and subagents, in starting, running, waiting or
  watching (unarchived), plus every row still holding a handle; warm
  processes and queued rows never do. The count and the queue come from the
  session index (sessionIndex.ts `live` and `queued`, roots and subagents)
  and the live handles: a pass reads no sessions table. The cap applies to every start: create's eager
  boot, a first message, a send on a thread whose handle is gone, a
  `spawn_agent` child (created `queued`; `wait_for_agent` waits through
  queued and starting; spawn, `list_agents` and `check_agent` say "queued ·
  120 of 120 running"). `admit` decides in `SessionRegistry.send` (the user
  row and its preamble stamp land as a held-back boot stores them, the
  message waits at the front of the thread's queue marked `stored` on the
  wire, so the composer's queue skips it and the transcript's row is its
  one appearance); `startQueued` (the
  scheduler; `session.start { sessionId }`, operate, the strip's Start now,
  past `after` and past the cap) sends it through the same path; a focused
  send is admitted over the cap, up to two (`scheduler.focused`, wired
  to the host's FocusSet). `tick` runs on every meta change and removal and after boot once the BootResumer is done
  (`holdUntil`), in this order (`ranked`): first a thread held at the cap
  20 minutes that no one waits for (`ROOT_FLOOR_MS`, so one busy tree
  starves no other master's threads); then the helpers of a thread at work
  (`helper`: its parent's row is live, a running thread's wait names it, or
  another host's thread spawned it here), the deepest first; then the rest;
  within each oldest first (createdAt, then the order the scheduler queued
  them in). By age alone a batch's roots always went before the helpers they
  spawn: on 2026-12-19 sixty research roots took all 36 slots, each then
  waited on helpers still in line, and the box sat full and idle for 3.6
  hours (helpers waited up to 167 min). A thread inside `wait_for_agent`
  holds no slot while it waits on its helpers (sessions.ts `holdWait`,
  scheduler.ts `slots`): its harness stays, its row running, and the queue
  takes its slot. When the wait has its answer (a helper reported, a
  timeout, another thread's message such as its master's) it takes a slot
  back before any queued thread (`retake`, at once when one is free, or
  when the person looks at it), saying "Waiting for a free slot" meanwhile.
  Short memory holds no thread back from its wait: it starts no process. A
  thread with a command of its own running (`runsInFlight`, a background
  task) keeps its slot through a wait. This cannot lock: a thread holding a
  slot never waits on one that has none.
  Where the cap can be passed, each case by at most one thread per thread
  blocked in a wait: the person's own message into the turn (or a board
  order) and the turn's end return at once with no slot check, and a shell
  call or background task the thread starts beside its wait counts it again
  at once. Each passes itself: no pass starts anything while the count is
  over, and a turn that ended leaves an idle harness `reclaimIdle` puts
  down.
  Processes stay bounded: while as many threads as the cap wait on helpers,
  a thread that no one waits for does not start (`waitingRoom`; its row
  says "3 of 54 running, 54 waiting on helpers", and no idle harness is put
  down for it), so a batch of roots and helpers holds about twice the cap's
  harnesses (about 250 MB each on the box), and the memory floor still
  holds every start; helpers deepest first keep each level of a deeper tree
  within the cap. A wait that cannot return holds no place in the room
  (sessions.ts `stuckOnHelpers`: every agent it names is here and settled
  or halted, at least one halted: paused, or queued behind a tree or a
  sibling he paused). Short memory with nothing at work lets one helper
  start at a time (`spare`), so harnesses waiting on helpers never hold
  memory under the floor with those helpers locked out. For waits the host cannot
  see will not return (an agent on a far host asleep, an `all` wait with
  one child paused), a row held 20 minutes goes through the room while
  fewer than twice the cap wait (`throughRoom`, `ROOM_FLOOR_TIMES`), so at
  worst the cap at work and twice it waiting; a timer runs the pass at the
  20 minutes (`armFloor`), since a host whose threads all wait sees no
  change to run one. A far caller's room here
  (`callerCap`) still counts its threads blocked in a wait: they give this
  host's slot back, not that host's room. Nothing limits how many threads a
  thread may start. A pass reserves the slots of the starts it picks before
  launching them, and while rows wait on the cap it puts down the
  longest-idle harnesses (`reclaimIdle`, 3 s grace, never one with a pass,
  queued messages or reports due), which is how a settle frees a slot. The
  BootResumer resumes up to the cap and leaves the rest `queued` with their
  nudge stored (`queueResume`; their ledger rows stay). A queued row's
  `statusDetail` reads "Waiting for <sibling>" ("(errored)" /
  "(stopped)" / "(paused)" appended), "54 of 54 running, 4 ahead" (its
  place among the threads the next slots go to, threads back from a wait
  counted; "next in line" first) or "Waiting
  for memory" (scheduler.ts `QueuedLine`), and its `activity` the legacy
  "Queued  waiting for memory" for old readers, pushed only when it
  changes, a place that only moved at most every 15 s (`LINE_GAP_MS`). A
  thread inside a wait says how many of the agents it waits on are still
  queued ("Waiting on Review the payment flow and 5 more, 2 queued",
  watch.ts `waitingOnLine`); `list_agents` says "queued: 120 of 120 running". RPCs
  `admission.get` (read: cap, pinned, default, running, queued, memory) and
  `admission.set { cap | null }` (admin); Threads at once on Settings →
  Threads and on each other computer's page shows it
  (surfaces/settings/computers/ThreadsRows.tsx).
  Or, for a thread another host started here, that host is at its cap here
  (`callerCap`, wired from crossHostThreads.ts; docs/box.md "Threads across
  hosts"): `app_start_thread` and `spawn_agent` to a host past it are never
  refused, the thread waits in line there with "Waiting for a free slot"
  (the board's "Waiting for a free slot on <host>", batchWords.ts) and
  starts when one of that caller's threads there ends. Its slot in the
  batch is held while it waits, as any queued member's is. A start with
  `environmentId: "mac"`, `"any"` or `needs` is placed first (placement.ts:
  his own Macs, or with `any` every computer of his and this one, by need, his
  order, a free slot, else the shortest line), its answer's
  `placed` says where and why, and `list_hosts` shows each computer as
  placement sees it (docs/agents/several-computers.md "Placement"). The
  fleet's Stop and Archive done take a queued root as "remove from the
  queue" and archive it.
- **The batch's rules are a steps list the master writes, and the engine
  runs it** (src/main/server/batch.ts, src/shared/contract-batch.ts
  `BatchRulesSchema`): `land` as-they-finish (merge_branch fast-forwards
  each child's branch as it lands) or all-at-once (merge_branch answers
  "HELD: the batch lands all at once; the master will merge <branch> when
  every thread is done", records the branch, and the engine lands the
  held branches in landing order at the end, each rebased and typechecked
  again once an earlier one has moved the target, one that no longer
  applies reported and left held: mergeReview.ts `landHeld`); `steps: BatchStepSpec[]`
  (`{ id, name, kind, run?, cwd?, when? }`, at most 32) in the order they
  run; `then` notify (a `batch` notice row on the master and a wake) or
  archive-children (the same, and every done child archived); and one
  `summary` line in the master's words. The kinds: `land` (always first;
  a list without one gets it); `gate` (the commit tier once, on the commit
  at the project branch's head, in the host's own clean checkout of that
  commit, never the project checkout: an edit not committed there is not
  tested; mergeReview.ts `gateTree`); `release` (`bun
  scripts/release.ts --notes-file <tmp> --push`, the notes the master's
  title then each landed subject's first line, cut at whole subjects to
  16 KiB with "… and N more" (`boundNotes`, `RELEASE_NOTES_MAX` in batch.ts),
  written to a file under the tmp dir that gateRun.ts removes when the run
  ends: the tag, and master with it pushed to origin; the step's detail, on the board and in the
  master's report, is release.ts's line on what it takes to reach him ("release-N: a quick update
  for the Mac on 1.0.M (Restart to update)" or "release-N: needs a full release (Publish): <file> changed",
  then "; the box runs 1.0.M: Update it for the host half" when the box is behind; batch.ts
  `releaseReach`, the box's version handed in as `--box-version` from its deploy status read live, no
  box line when the box gives no answer within five seconds, nor when a deploy step follows the release in the end
  (that deploy updates the box; a `batch_gate` run keeps the line); code-only-updates.md "What a release takes to reach him"); with nothing new since the last
  tag the step is skipped as "nothing to release since release-N" and a
  publish or deploy after it takes that version); `publish` (the Mac's publish job
  for that commit over the peer link, "Releases" above; a person's
  decision; if no linked Mac can publish, the step names the offline
  preferred Mac when known and the linked Macs without checkouts. Wait
  for the preferred Mac to link or restore a checkout and reconnect.
  A linked Mac set for releases always answers for itself and names the
  folder if it lacks a checkout. The step passes at the script's `phase ✓ total` line, when the feed
  serves the release, and the deploy after it starts then; the proofs that
  run after it go on in the step's log, and a red one is a `done` notice to
  the master naming the row and its log, `redProofsNotice` in
  src/shared/releasePhases.ts, never a failed step); `deploy` (the box's deploy trigger of docs/box.md "Deploy from
  the app": `v1.0.N` when a publish passed, `master` otherwise; skipped as
  "needs a release" when no release step comes before it); `shell`
  (`run` through the login shell in `cwd`, default the project checkout,
  on the GateQueue in its own process group, stdout and stderr streamed
  into the step's `log`, exit 0 passes; `when: 'each-landing'` runs it
  again after every landing, serialized, and leaves it out of the end).
  `stepsProblem` refuses a repeated or bad id, two steps of one built-in
  kind, a shell step without `run` and `run` on anything else. Default:
  land, gate, release. The master writes the list with the `batch_rules`
  app tool (master only; codex over the bridge as `app.batchRules`;
  MASTER_MECHANICS says to write the steps that fit the project, for a
  Minecraft plugin build, deploy to the dev server, smoke test, for this
  app gate, release, publish, deploy, and to state them to the person), a
  person over `batch.setRules { masterId, rules }` (operate, a partial);
  a new list keeps the telemetry of every step whose id and kind stay.
  Where the master's project has ship steps, they are the list, and every
  other project the batch landed in runs its own after ("Ship steps on the project" below).
  The engine runs when the last child is done (every unarchived root
  carrying the masterId is `done`, or `idle` with a turn completed,
  `Store.hasCompletedTurn`, and no subagent still working: an idle root
  over live subagents is watching, not done, and Archive done leaves it); an errored or stopped child blocks the end,
  and so does one idle on a turn that ended in a failure (its row's
  `failure`, a usage cap; `blocked.why` `failed`; a paused child `paused`, one idle on a turn it never completed `no-turn`, or `interrupted` ("was stopped") when a person's Stop ended that turn, `Store.lastTurnStopped`), `blocked` names it and
  the master is told once as a `<batch-report>`. A red gate or release
  step's `detail` is the step the gate names as failing and its first
  error line, or that line alone when nothing finer than the row's own
  step failed, so the row's name is never said twice
  (`gateFailureDetail`, src/shared/gate.ts; the runner keeps the first
  error line past its tail), no duration, and the gate notice carries the
  same words as `GateNotice.detail`; a failed step whose log only repeats
  its detail opens no console (`hasConsole`, master/steps.ts). `describeTool` (sessions.ts) words
  every tool the strip can meet, the CLI's task tools, the app's and the
  orchestrator's included; an unknown name is humanized, never printed raw.
  Steps run in order on the `GateQueue`'s line for the project's repo (a shell step with its own `cwd`, that repo's line; a line per repo,
  `lineOf`: another repo's landings and steps go on beside them), a gate and the release after
  it as one turn of that line (no landing between them: `Kept`; a branch moved from
  outside the queue sends the gate round again, `MOVED_ROUNDS`), a gate or
  release outcome a `gate` notice row on the master; a red step stops the rest and tells the
  master; the steps after land run whenever the batch ends, on the commit at
  the project branch's head (the gate in the host's clean checkout of that
  commit, the release on the commit the gate judged), however the branches got there (a
  child that fast-forwarded the branch itself never called merge_branch;
  deploy without a release step before it is skipped, as "needs a release",
  and the built-in steps when nothing landed and no thread can land, above); the land step counts only threads with a branch to land
  (`canLand`: implementation and orchestration, a chat or research thread
  once it landed or holds one, a Work build once it opened a repo to
  change, a planner never); a planning child whose
  plan is complete holds the batch open until its build exists. One on
  another host holds it until this host has taken its build in. One door:
  every root thread made on that host for a master here is handed to this
  host in its create, before its first send (sessions.ts `create`,
  `joinFarMaster`, `carryOwner`, then `crossHost.child`), whatever started it
  (Auto-start, Start build, `app_start_thread`). It is handed through the
  same fact that gave it the master: `batchMembershipFrom` names the master
  and `via`, the root its membership came through, so a subagent's start
  registers through its root's owner (`farStarters`). A batch's start on
  another host (`thread.start`) is idempotent and answered at once. It
  names the thread's id (`childId`, crossHostAgents.ts `startThread`), and
  the child is the batch's, pending, before the start is sent. The receiving
  host keeps the child durably the moment the start arrives (its id, its
  owner, its brief: crossHostThreads.ts `underChildId`, `STARTING_KEY`),
  before any slow placement, and answers: the thread when it is made at
  once, or when its brief is stored by the time the answer goes (its harness
  still booting), else `starting`, the state it lists it in while it is
  placed (a restart there places it at boot, `resumeStarts`). The kept start owns the
  thread's brief until the brief is stored: its entry goes in the step that
  stores the first message (sessions.ts `startWith`'s `kept`), the row owes
  no brief of its own, so a boot's `dropUnbriefed` leaves it, and a boot
  that finds the row without its brief sends the kept brief to it once,
  under the same id (`briefKept`). From the brief's write until its driver
  has it, the brief is owed as a start (`SendArgs.owed`: one owed-start
  record, `picked`, written in the first row's own transaction, so the disk
  holds both or neither: db.ts `flushEvents`'s `within`, which answers
  whether it committed; a first row that rolled back is no stored brief, so
  nothing is handed to the driver and the start is refused with that
  reason, at once or on its kept record; gone as the driver
  is handed it or as this process gives it up; the kept entry goes once that
  write commits), so a host that stops between the two finds it
  at boot (`restoreOwedStarts` queues it again, from an idle row too) and the
  scheduler sends the stored brief once, with no second row. The same id again
  answers the same child, on every start path (a code start,
  `startLinkedCode`, `startWork`). A child in placement (its answer still
  out, or kept and still placed by its host, `placing`: batch.ts
  `inPlacement`) is no member yet: it
  holds the end (`joinedSince`) and arms no new cycle, and the host watch and
  a reconnect read its host until it joins or is refused. A host that refuses
  it in placement keeps the refusal with its reason and lists it once
  (`CrossHostThreadState.refused`); after that the id stays refused for good
  (`heardRefusal`): a read that names it is still told the refusal, until its
  owner stops asking (a lost reply cannot hide the reason), a read that names
  none lists it no more, and the same start sent again (a lost reply) is told
  why and never placed. The starter takes it the same
  way from the batch's read and from `list_agents` (which shows it
  `refused`): it drops it and tells the thread that started it why
  (crossHostAgents.ts `refusedThere`), and the batch's wake resumes the saved
  run from its cursor. A child that joins opens one new cycle. The start
  tool says a `starting` answer as "kept; starting on <host>" (`starting` on
  apptools.ts `StartedThread`; its type and recipe notes say what was asked),
  never that a thread works. Placement is one fact, the kept record's, read
  first while it stands (until the brief is stored, even once the row is
  made): a start sent again, `list_agents`, `check_agent` and `wait_for_agent`
  answer from it (`CrossHostThreadState.placing`), and only that fact gives
  the words "kept; starting on <host>"; a harness that boots says `starting`
  without them. A wait during placement waits for it or times out saying so,
  never `linkDown`, and a refusal is its answer. An answer that never comes (a dropped
  link, a deadline on either transport) is not a refusal: the child stays
  pending under that id, and the tool gets the id with "it may have started:
  check it before starting again" (`pending` on the start's result,
  apptools.ts `StartedThread`; the Claude tool's note carries those words
  and never says a thread was made; its type and recipe notes say what was
  asked: `ORCHESTRATION_ASKED`, "asked for as called"). The starter sends
  the same start again, under the same id, at every read of that host (each
  reconnect, and each tick of the host watch, which reads while a start is
  pending) until it has an answer (`resendStarts`); a start still out is not
  sent twice. It sends again only to a host that says it takes a start
  idempotently (`START_ONCE`, `threads.startOnce` in its registration's
  offers or its hello's features: `HostTransport.offers`), as read when the
  start's first send reached that host, and kept with the start (`startOnce`)
  across reconnects and an upgrade there; a sent start goes again only while
  that host still offers it, so one rolled back to an older build gets no
  second send. A first send that reached nothing (`unsent`) lets the first
  resend that reaches the host decide. A pending record saved before round
  37, with neither, is taken as an older host's (`legacyStart`). So is a
  pending start whose host no longer offers it and refuses its id on
  archive (rolled back to a build from before tombstones): it is taken out
  here alone, its outcome unknown, and `check_agent` says by the host's offer
  now that it is not sent again. A resend
  answered under another id is taken as an older host's answer: that thread
  is the record. An older host would start a second
  thread under an id of its own, so its start goes once; a lost answer stays
  pending, its words and `check_agent`'s say it is not sent again, and
  `archive_threads` takes it out here alone (that host cannot find it by this
  id), saying whether it started there is unknown (`unknown` on the far
  archive's result). Archive all says the same, in the tool, on the
  desktop's board (`unknown` on `batch.archive`'s result, a toast of its own)
  and on the phone (its Archive sheet keeps the words, `BoardActions.archiveWords`,
  beside any failure). Only the host's own refusal (`PeerRefusal`) clears it. No start
  reuses an id by matching its words. `check_agent` says what its host
  answered, never `linkDown` while the link is up. `archive_threads` on a
  start its host has not made sends the archive all the same: that host
  keeps a tombstone for the id (`TOMB_PREFIX`), so a late start under it is
  refused ("this start was taken out before it arrived"). An archive of a
  start still kept there (its brief not stored) writes the tombstone too,
  and the tombstone is read again just before the first message is stored
  (`SendArgs.gate`, crossHostThreads.ts `unlessTakenOut`) and at boot, so a
  start taken out while it was placed sends no brief and its row goes (the
  kept start stays until the row is gone, so a boot cut during that delete
  finds it again). An
  answer that comes back after the start was taken out does not put it back
  in the batch (`startThread` reads the batch before it records the answer). A host from before
  `childId` picks its own id, as it did. A thread of a batch whose master is
  on another host starts threads only on its own host: never on the master's
  host, never on a third (nothing there could register with a master two hops
  away, and a start back on the master's host would be pending on two hosts at
  once). The starter refuses it before anything runs: "refused: start it on
  this host, or ask your master to start it there. Nothing was started."
  (`batchMembershipFrom`'s `owner`, orchestration.ts `OWN_HOST_ONLY`, and
  `farMasterWords` for a third host). So does a receiving host when
  `thread.start`'s `masterHost` is not the caller's host. A thread whose
  master lives on its own host (made there, or by an older host's start that
  names no master host) is that host's batch child for the hold, the receipt
  and the timeline, whoever started it (crossHostThreads.ts `batchOwnerOf`);
  a starter on another host keeps only its replies and its reach. A Work
  thread an older host starts here under a master that lives here passes this
  host's batch rule before its first send (sessions.ts `assertBatchScope`,
  work/scope.ts `batchMayHold`): a thread of another job is refused with a
  plain line, never filed in the wrong job's batch. An unrelated host's batch
  id that names a thread here is dropped, as before (`startLinkedCode`). A subagent another host spawned starts no root here: whether its parent is in a
  batch, and whose, is that host's to know, so `app_start_thread` refuses it
  before anything runs, naming the host (orchestration.ts `farSpawnHost`). Until this host has answered
  for the planner's build, its read says the planner is in its handoff
  (`handoff`), which counts as not done here; an implementation id alone
  never ends it, a build gone or archived does. The build's landing under
  all-at-once is held by this host. The end
  runs once per cycle: at all-done when it never ran, or when since it last
  started a landing came in (landed, held, or reported by a far host), a
  child joined that was not in the batch then, or the rules were set
  (the master's `batch_rules`, even unchanged: the hand re-run; his
  `batch.setRules` only when it changes them, and the rules dialog sends
  nothing on a Save that changed nothing, R1-S2); a
  child resuming and settling idle again, a child leaving or a failed step
  never starts it (`armed`, `ranChildren` on the row), so a failed publish
  never cuts a fresh release on the next idle. `batch_gate` stays the master's way to run
  the gate and release steps early, with children still out left out of
  the land step (refused when the list names no gate). It never holds the
  master's turn: it answers at once with the run's place ("Started: Gate
  queued, 2nd in line behind …"), runs on (`gateRun`), and tells the
  outcome as a `<batch-report>` ("batch_gate: passed on <head> in 4m 12s,
  release-N: a quick update for the Mac on 1.0.M (Restart to update)" or "FAILED on <head> at …" with the log tail) once the gating is
  released; a call while the batch's steps run answers where they stand
  (`runWords`) and starts nothing. A branch the master landed itself with `merge_branch` (for a thread that
  could not) is a landing of its own batch (`landed`): `batch_gate` takes it, the land step counts it, it
  arms the end, and the batch's `landed` list and `landedCount` hold the master's own id for every reader; a sub-master's own landing stays its batch above's. It fetches origin first when a far
  thread landed, and tags only the head its gate judged: the gate and its
  release are one turn at the queue, so no landing goes between them, and a
  head moved from outside the queue sends the gate round again by itself
  (twice at most, then the report says so). A landing while the end runs
  makes the end give way to the cycle it armed (`landedLate`,
  `deferForLanding`), as a hold does. The deploy step passes at once when the box
  already runs what it would deploy, joins the same deploy when one runs, and
  waits for another master's to end ([linux-agent-host.md](linux-agent-host.md),
  "A deploy step of a batch"). `deploy_watch` (master only, code
  scope) does the same for a box deploy the master started outside the
  steps (`tc-local host.deploy`): it answers where the deploy stands and,
  while one is pending or running, keeps `deployWatch` on the row and one
  follower on the deploy log for every watching master; the end is a
  `<batch-report>` (passed with its time, or FAILED with the exit and the
  log's last line), across the restart through `resumeAfterBoot`. The deploy restarts
  the box's own process: the row is persisted before the trigger fires and
  `Batches.resumeAfterBoot` (after the BootResumer) closes the step from
  the trigger's exit file, runs the steps after it and `then` (owed on the
  row with the pass, in the run's record, so they run once). From the host's start until that look, every
  batch's guard is held (`holdForBoot`, called before the engine follows the registry): a thread that settles
  while the host still resumes its threads starts no end, resumes no saved run and asks for no deploy; its
  review reads, writes and tells nothing and is run after the look; a landing is recorded but resets no step
  (the look reopens its batch's end steps first, as a landing's always did, unless the row holds a deploy to
  follow: the end gives way to the landing once that deploy has ended),
  and its own commands wait, owed on the row; `batch_gate` answers "this host has just started…; call again in
  a moment". The hold has a limit (`BOOT_HOLD_MS`, ten minutes): a boot resume that has not ended by then is
  looked past once, said in the log, so a thread that never comes back cannot hold every batch. Without the hold a review took the saved run for one his returned master left
  (below), asked for the deploy again and followed it beside boot's own follower; one follower was cut and its
  hold of the guard never let go, so `batch_gate` answered "starting" until the next restart (release 547).
  One follower a master holds one hold (`followDeploy`: a second closes the first and lets its hold go). A
  guard held by nothing (no run in flight, counted by `working` from inside each run; no deploy followed; no
  step running) is let go at the next review or `batch_gate`, with a line in the land step's log (`freeStuck`).
  A publish lost to the restart ends its run's record at boot (whatever phase the row held), before the feed
  answers, so no review asks the Mac again. At boot every armed batch is reviewed once,
  its far hosts read afresh; a run cut between two steps resumes from its record (`phase: steps`: the run's id,
  the next step it owes, its "nothing landed" decision, its accepted steps' words) and never from the step rows;
  a release still owed after its gate runs that gate alone again, then goes on at the owed step. Both followers close
  on their own deploy's id alone (`deployId`, `HostJobStatus.id`); another
  deploy's status is an outcome not known here, never theirs; a gate, a
  release or a shell step still running at a restart is failed as such and
  the master told what runs it again (`afterLost`); the land step, open
  from the first landing to the end, lost nothing and stays open. `batch.stopStep
  { masterId, stepId }` (operate) kills a running shell step's process
  group or stops the Mac's publish job. Seam: `TEMP_CODE_GATE_STUB=<json>`
  (rules `{ step, branch?, ok, log? }`) decides a gate or release step
  without spawning.
- **The master's standing rules** (src/shared/standingRules.ts the shapes
  and the words, src/main/server/masterRules.ts the host): what he would
  otherwise type into every brief, kept once on the master and obeyed by
  every thread of its batch. Five rules: a model `recipe` per role
  (planner, implementer, prototype, research, computer for the Mac and
  computer use: `{ provider?, model, reasoning?, context1m? }`); a `review`
  bar with its round cap (`{ opus, sol, rounds }`, rounds 0 skips reviews);
  the `tests` scope (`touched` or `suite`); `ask` (`never` or `interview`);
  and `lines`, his own words, each read as written. Every batch has the
  defaults until its master says otherwise (`DEFAULT_STANDING`: Opus 9 and
  Sol 8 in 2 rounds, touched tests, ask never, no recipe).
  - **Where they live.** On the master's row, `ThreadRules.standing`
    (`sessions.thread_rules`; the steps stay in the `batch:<id>` row). A
    save of the tune alone (`session.setThreadRules` from the options
    dialog or an older client) keeps them; an empty `standing` clears them.
    A change to them never reboots the master's harness.
  - **Resolved live, never copied** (`MasterRules.effectiveOf`): a master's
    rules are the defaults, his playbook page (everywhere, then the
    workspace: [master-playbook.md](master-playbook.md)), then every master
    above it laid on, the nearest winning (a recipe row, the bar, the scope,
    the ask setting and the lines each win when set; his own batch lines,
    `EffectiveRules.his`, are never replaced). A sub-master inherits this way, and an edit on the
    top master reaches its threads too. A batch thread obeys the master its
    `masterId` names; a subagent what its root does, or its root's own rules
    when the root is a master (`masterOf`).
  - **They reach every thread** in its first message, after the project's
    rules, under `## The master's rules` (`blockFor`, through
    `decidePreamble`'s `master` on every start path:
    [project-preambles.md](project-preambles.md)). A Work thread is told
    nothing of reviews or tests. The master itself reads no block of these;
    a top master reads his page as `## His playbook` after its own block. The
    spawner's `preamble: false` is of the project's rules alone: the
    master's still ride. A kickoff that waited in the queue is sent with the
    block it was stamped with, and an edit made meanwhile is read after that
    block and before the task (`sinceStamp`), never ahead of it. The review
    line always opens "Reviews (/council, /sol-loop)": the review skills
    read the pass scores and the round cap from a line that starts so. A
    rule that names a kind of review (`review.recipe`, one of his kinds in
    docs/agents/reviews.md) says it next ("the kind of review is Screens");
    `review.start` (`rest` or `asked`) says when a build's review starts.
    `batch_rules` sets either and null lets it follow again.
  - **The recipe is obeyed, never enforced** (apptools.ts `recipeFill`,
    `fillFromRecipe`): `app_start_thread` from a master or a batch thread
    that names no model runs on the row for the thread's role, by
    `threadType` (planning and project-plan: planner; implementation:
    implementer; research: research; prototype: prototype,
    docs/agents/prototype-threads.md) or the call's own `role`
    (computer); a call that names the row's model takes the effort and the
    window it left out. A call that names another model, effort or window
    starts as called, and the answer's `recipe` says so; nothing is
    refused. A row the host does not serve fills nothing, and neither does
    one that cannot take what the call names (the 1M window on a model
    without one, an effort off its ladder): the recipe never turns a start
    that was valid into a refusal. A row names its provider in the words a
    thread reads wherever the model id alone does not (several providers
    list it, or none here does: `pickWords`, `muse-wonder-1.0 (provider
    codex) high`). A batch plan's
    build runs on the implementer row (planFlow.ts `buildRow`), under a
    model picked in Start build. The board's add sheet opens on the row for
    its type and follows the type until he picks a model himself.
  - **An edit reaches threads already running**, as one block of what
    changed (`changeLine`), and never starts a turn: into a live turn as a
    whisper, else ahead of the thread's next message (`catchUp`, from
    `takeNotices`, the way Away catches up). What a thread last heard is
    kept only between an edit and the turn that hears it
    (`rulesHeard:<sessionId>`): no row means it heard the rules as they
    stand, so edits that cancel out tell it nothing, several edits are one
    block, and a restart loses none. The row moves only once a live harness
    took the whisper (`whisperLive`, `heardUpTo`): one it declined stays
    owed to the next turn, told once. Lines to one thread go one at a time,
    each worked out from what the last left heard (`deliver`), so a rule a
    first edit added and a second took away while the first was in flight
    is taken away in words; a turn that starts while a line is with the
    harness does not tell it again. A changed recipe is read whole
    ("the whole list now"), so a role it no longer names has no row.
    A thread adopted into the batch hears them whole at its next turn. A
    master whose rules he changed in the dialog hears how they read
    (`masterEditNotice`).
  - **Other hosts.** `thread.start` and `thread.adopt` carry the master's
    effective rules; the far host keeps them (`masterRules:<masterId>`), so
    the first message there carries them and so does what that thread
    starts. `thread.spawn` carries the rules its child obeys
    (`rulesUnder`), since the far host holds no row for the parent: the
    subagent's first message has them (`blockFor`'s `given`). The board's
    add sheet on a host that does not hold the master sends them with
    `session.create` (`masterRules`), kept once the create stands and apart
    from the host's word (`masterRules.window:<masterId>`, `seedMirror`):
    read only where the master's own host has sent none, so a window never
    speaks over the master's host, and a later add's replaces an earlier
    one's. An edit goes
    as `thread.rules`, once per change per host (crossHostAgents.ts
    `syncRules`; a pass whose rules went stale while it waited stops); a
    host out of reach hears at the batch's next refresh, and one from
    before the method refuses it once per change. The far host takes
    `thread.rules` only from the host that owns a thread of that batch
    there, and from one that keeps a start of that batch still being placed
    (its first brief reads them); an answer of `threads: 0` records no update,
    so the next refresh sends it again. A start, an adoption and an edit carry
    when the master's host read the rules (`rulesAt`, strictly later at each
    read: crossHostAgents.ts `rulesStamp`); the far host keeps the newer
    (`setMirror`, `masterRulesAt:<masterId>`), so a start sent again after a
    lost answer, or an adoption that waited, never rolls back an edit it heard
    since. A host that keeps the rules lists `rules.standing` in its hello
    (`HOST_FEATURES`); the dialog offers the Threads part only to one that
    does, since an older one would take the save and keep nothing.
  - **Set in words or by hand.** The master records what he states through
    `batch_rules`' `standing` (a field sets, null puts the default back, a
    part of the bar alone keeps the others), and the answer says back what
    it set; a recipe row no host serves, an effort off the model's ladder or
    a window it does not offer is refused (`recipePickProblem`), and a
    refused field sets nothing. By hand it is the Threads part of the rules
    dialog (docs/LAYOUT.md "Master"), from the board menu's When done… or the thread
    menu's Batch rules…; its save lays only the fields he changed since it
    opened on the master's rules as they stand at the save (`ownAfterEdit`),
    so what the master set meanwhile, and an override that happens to match
    the master above, stay. A Work master and a marked one hold the rules
    too and set them in words with `batch_rules` (listed to both,
    `batchToolsFor`); its steps are checked against the job's rule
    (`jobBatchProblem`): the master changes no step, only how the batch
    lands, what follows and its summary. The dialog shows a job's master the
    review bar and the tests as any other's; a Work thread is told them once
    it has a repo open (`masterRules.ts` `isWork`).
  - **Whether a run plan asks him first** is one row there, "Run plan":
    Starts by itself, or Asks you first (`StandingRules.askPlan`, off by
    default; docs/agents/run-plan.md "Beginning"). His press alone writes
    it: `batch_rules` has no such field, `session.setThreadRules` asks
    `hisPress` when it moves, and a save that does not name it (an older
    window) leaves it.
  - **The ask setting decides whether a thread's question is a card.**
    `registry.masterRules.askOf(session)` answers `never`, `interview`, or
    null outside every batch, and the registry reads it at each question
    (`SessionRegistry.askSettingOf`): under `never`, the default, the host
    answers the question with its recommended option and rows the choice;
    under `interview` the card asks him
    (docs/agents/away-from-computer.md "Questions"). It is read
    from the master's own host at the question (`askRuling`): its rows
    here, else a card that host is asked about (`thread.askRule`, answered
    from its rows as they stand), whose `never` answers it. No copy here
    decides (the mirror, a window's seed, a spawn's brief); a host out of
    reach leaves the card his. A master he unpinned is no master: its
    threads obey none of its rules, and its word to a thread is no master
    order.
  - An edit is owed (`rulesHeard`) to every subagent here of the master
    and of its batch threads as to the threads themselves, and a thread a
    subagent here starts joins its root's batch (`batchMembershipOf`). A
    whisper counts as heard at Claude's hook hand-over, or when Codex or
    Muse accepts the turn/steer (the model reads it at its next step); a
    message's line once its send is delivered, and an edit made meanwhile
    waits for that receipt, then follows in order. One handed
    back unread stays owed on disk, and the boot and Pause resumes carry
    it.
  - A thread the board adds on another host (its create carries the
    master's rules) is taken in by the master's host before its first
    message: the thread's host asks every reachable host `thread.join`
    (answered as soon as one takes it in or the master's host says why not,
    never held by a slow third host), and the one holding the master adopts
    it back as `batch.adopt` does (thread.adopt),
    so the end waits for it, `thread.rules` reaches it and its landing
    counts there. Its host sends two facts in every state (the adopt reply,
    each read), never one bit for both: `CrossHostThreadState.kickoff`, no
    turn completed yet, which every owner since that field holds the end on;
    and, with it, `briefIn`, the brief arrived (`hasUserText`, the evidence the
    owner's own rule reads). The owner reads them as a thread of its own:
    `kickoff` alone is a brief on its way, a wait with no word (and what a
    host before round 16 says); with `briefIn` the first turn ran and ended
    without completing, and an ordinary thread blocks with the local reason:
    `failed`, "was stopped" (`stopped`, from that host's `lastTurnStopped`),
    else "ended its turn without completing" (a restart under an approval
    wait). A prototype is judged by its own rule, so one whose first turn
    failed for good counts once its host owes no resume. The receiving host's
    at-rest archive makes the same decision. A settle ends `kickoff` on the
    record until the review's read; an older host never says it, as before (`joinMaster`, crossHostAgents.ts; a create waits 5 s at
    most). Not taken in (a host out of reach, an older Docket there, or
    the master's host refusing with its own reason, which the error carries),
    the create is refused and leaves nothing, before any harness boots: the board
    shows the refusal and he adds it again. `syncRules` sends again at the next refresh after any push not
    taken.
  - Not done: a subagent on another host hears nothing of a later edit
    until its parent briefs it again (`thread.spawn` names no master), and
    `thread.rules` reaches batch roots alone, so its waiting card is not read
    again when he sets `never` (its next question asks his host afresh); a
    thread such a subagent starts joins no batch (`batchMembershipOf` stops
    at its missing parent); the dialog's pickers list the master's own host's models, so a
    model only another host serves is set in words; a `rulesHeard` row of
    a thread that never runs again stays (`MasterRules.forget` is there
    for a caller).
- **Step telemetry on the wire.** `BatchState` (`batch.get`, `batch.board`,
  and the pushes, coalesced to four a second while a log streams) carries
  `rules`, `steps`. Sockets watching that master (boardWatch.ts) get
  `batch-delta`, each step's log as `{ from, lines }` since the last push;
  a socket that never asked `batch.board` gets
  the whole state as `batch`. The phone's board asks `batch.board` and
  folds the deltas as the desktop does (`BatchDelta.fold`,
  ios/TempCodeClient Rendering/BoardHeld.swift). `steps` is the list
  in order, each `{ id, name, kind }` with `status` pending | running |
  passed | failed | skipped, `detail`, `startedAt`, `endedAt`, `progress
  { done, total, label? }` (land: branches merged of total; gate: the
  tier's steps done with the running one as label; publish and deploy:
  their stage) and `log` (the newest 200 console lines; a shell step's
  opens with `$ <run>` and ends with its outcome), plus `landed`,
  `pending`, `held` (all-at-once), `blocked`, `finishedAt` and `doneAt`. The board
  draws a running step as a row with its live console from exactly these.
- **A pass.** A master's counts and percent are of the pass now on, not
  the batch's whole history. One rule, `passOf` in src/shared/batchPass.ts:
  a pass begins when a master with nothing live gets a live thread (its
  first start, or the first after the batch was all done) and ends when
  nothing is live. Its threads are the live ones and those at rest since
  it began. The host says when the batch last came to rest: `doneAt` on
  the stored batch, set when the end finishes, when a batch with no end
  to run comes to rest, and when nothing is live but a failed or stopped
  thread holds the end (`atRest`, `restAt`, batch.ts; a paused thread and
  one on a computer out of reach are live), kept through the next landing
  (which clears `finishedAt`); `passFloor(masterId)` reads it, and it
  rides `BatchState` and `MasterBrief`. With no `doneAt` (a batch older
  than the field, an older host) the pass reaches back from the earliest
  live thread's start through every thread that came to rest after it. A
  failed or stopped thread at rest in the pass counts in the total and
  never as done; a master of its own is one thread; a thread with no row
  here (far, or not yet started) is live. With nothing live there is no
  pass and the count is the batch's whole. Readers: the host's
  "Waiting on 3 of 5 threads" (`backgroundOf`, sessions.ts), the batch's
  percent (`batchProgress`, eta/host.ts), the phone's Live Activity
  (`batchTally`, batch.ts: the pass, or the whole batch with none on),
  and in One Docket the card's count and bar, Overview's panel head and
  its mini board (`batchPass`, `passWords`, features/sidebar/scope.ts).
  An archived landing counts in the percent by the time it landed
  (`archivedLandings`, from the batch's `landedAt`), never by its
  `updatedAt`, which Archive done moves; a landing whose time was not
  kept takes its thread's start. This "pass" is a batch's; the board's
  **New pass** (`NewPassDialog`) is a thread's new turn.
  Known limits, each a follow-up:
  - A thread's rest time is its `updatedAt` (`passThread`; scope.ts in
    the window). No stored stamp moves only with a status change:
    `lastEventAt` lives in memory and `landedAt` covers landings alone.
    So a rename, a pin or a model change during a pass counts an older
    thread in it as done. The fix is a stored rest stamp on the row.
  - A finished thread woken in a later pass is live in it and brings all
    its recorded work into the percent: one woken thread with three
    hours of old work beside four new half-hour threads reads about 55%
    before anything moves. The fix is to count a woken thread's work
    from the pass's start.
  - A batch that last rested before `doneAt` existed has no floor until
    it rests again, and its first landing clears `finishedAt`: its first
    pass after the upgrade can change its count once.
  - `batchProgress` reads a failed child at rest as live (`live:
    !c.done`, eta/host.ts), so with no floor the pass reaches back to
    that child's start.
- **When the board asks.** `batch.board` goes when the board shows (on
  mount, on a new socket, every `BOARD_RENEW_MS` 45 s while it shows), and
  the far hosts' digests the same (`useShownReads` in
  master/useMasterModel.ts). Parking asks nothing, and a show asks again
  only once the last ask is 45 s old: the host's watch outlives it by a
  minute and pushes what moved meanwhile. A new socket while parked asks
  on the next show (master/useBoard.dom.test.tsx).
  The host answers at once with what it holds (boardDigest.ts `board`): a
  child whose first tail read (its newest 400 rows, once a boot) is not in
  yet answers without its last words and question, and they follow as its
  `board` push once the read lands; the asking socket watches the master
  from its ask (boardWatch.ts), so the push reaches it. A first open after
  a host boot waits on no child's rows (batch.test.ts "answers before a
  slow tail read resolves").
- **The master stays live until the batch is done.** A master whose batch
  is open (`Batches.open`: children exist and not all are done, or the
  engine is at work) takes `watching` in place of `idle` when its turn
  ends: the harness stays up, the queue and the completed-turn pass drain
  on that watching as on idle, the boot ledger keeps it so a restart brings
  it back (into a turn, then watching again), and the batch closing idles
  it (`registry.masterIdle` when nothing is coming). A dead harness under a
  watching row is settled the moment the driver's stream ends
  (`harnessGone` → `settleGoneHarness`), the liveness sweep being the
  fallback past the grace: a master kept watching by its batch reads
  `stopped` with its clock at zero (Resume boots a fresh harness with the
  restart nudge and a clock that starts then; the parked reports follow at
  its settle), a thread watching its own background work settles idle, a
  report to a dead watching master boots a fresh harness (`drainReports`); Stop and
  Stop background tasks on a watching master idle it for real (a one-shot
  `stopWatching`), and Stop writes the stopped row and his Stop's mark,
  so a child's report then waits for his next message and a restart
  before the harness is down nudges nothing, as after a Stop on a running
  master (below, R3-O1, R4-S2); unpinning idles it, and `liveIds` counts handles and
  boots only. `decorate` gives a watching master its batch's reason ahead
  of the watch line ("Blocked: A errored", "Blocked: A ended its turn
  without completing": `blockedWords` in src/shared/batchWords.ts, which the
  phone says too; the board's blocked row under Needs you says why alone,
  `blockedReason`) and every meta carries
  `lastEventAt`. A batch that has not moved for `STALE_WATCH_MS` (30 min:
  the children's last rows, a far child's last settle, the steps, the
  master itself) while its master watches unblocked is told once as a
  `<batch-report>` naming every thread with its state and age
  (`Batches.checkStalls`, every minute, the stamp on the row), and again
  only after the batch moves and goes quiet again; a blocked batch is not
  a stall.
- **A resting master over a batch at work reads running.** One rule
  (`masterRunning`, `batchAtWork`, src/shared/mastersRules.ts): a master
  watching or idle counts as running while a thread of its batch is
  starting, running, watching or queued (`threadAtWork`), a step of its
  end runs, or a sub-master's batch is at work (`subsOf`, by `parent`, any
  depth). A thread at rest whose landing runs, or whose subagents work,
  goes out as `watching` (`batchThreadStatus`: `mastersBrief`, the session
  push's `landing` and `treeHasLiveWork`, a batch child's `busy`), so older
  windows and the phone count it too. It falls back the moment the last
  one is done. A waiting thread is Needs you and a paused one is his pause;
  neither counts. Nor does one at rest that will resume by itself (a far
  `resumes`, a local usage-limit wait) until it starts again. A failed or
  stopped one counts for nothing either: the
  master's row says Watching and its family's section Needs you. One Docket's rows, the Masters
  page's `working` and `restWords` (Working, not "Waiting on its batch")
  and the menu bar read it. The phone's MastersPage.swift does not yet.
- **A plain thread's Needs you says what it needs.** A thread outside any
  batch has no board to state its need. Its own question, approval and
  failure are cards at the transcript's end. Two needs had no place in the
  open thread: sends held in the Outbox, its agents' included (the Work
  head lists them above the first message, off screen in a long thread,
  and a code thread has no head), and an agent's question, which sat on
  its spawn row somewhere in the transcript. The row now says them
  ("Needs you 2 mails to send", "Needs you An agent has a question") and
  the slot above the composer names them with Open, at rest and beside
  Stop while a turn runs (surfaces/threads/NeedLine.tsx, drawn by
  WorkingStrip.tsx; `useAskNeed`, lib/threads/agents.ts; `HeldNeed`,
  surfaces/transcript/HeldNeed.tsx; one-docket.md). The strip asks for
  a send only when one of the thread's tree waits (`useHoldsSend`),
  read from the writers the Outbox store sets beside its count
  (`sendWriters`, lib/threads/sendWriters.ts), so a code thread
  with no send loads nothing of Work. A master shows the
  same line; its board's Needs you does not count sends (one-docket.md
  says why). In One Docket the line also says the thread's own need,
  which the cards alone said before: its question or approval ("It asked
  you a question", Show jumps to the card), its failed turn ("Failed"
  and the reason, Show jumps to the failure) and, beside Resume, its
  stop (`useOwnNeed`, lib/threads/agents.ts; `lineNeedOf`,
  oneDocket/features/activity/activity.ts, the row's own rule). In One
  Docket he can clear such a need by hand, on the row
  and on this line, with a Clear that is always in sight and is off
  with its reason where his window may not clear: `session.clearNeed` writes `clearedNeed` on the
  thread that owns the need, the host drops it when that thread's
  status moves or a new question or approval card is raised, and only
  his window may make the call, known by the window's secret (`needCleared`,
  src/shared/needEnds.ts; src/main/server/needClear.ts; one-docket.md
  "Clearing a Needs you"). The line takes the record through
  lib/threads/needLinePort.ts, which Classic leaves empty. A master's
  own failed turn is cleared with its thread's record (`needsOf`'s
  `cleared.failure`); a raised item is dropped by `batch.clearNeed`, which
  the same Clear and the board's Dismiss send; a failed step keeps its
  seen mark.
- **A message to a live thread goes straight in.** To a watching master it
  starts a turn at once (the idle path). To any thread mid-turn and not
  paused, `queueAdd` whispers it into the live turn as a `<user-steer>`
  with its user row kept (`steerLive`; attachments still queue; the
  composer's Enter steers by default, `MID_TURN_DEFAULT`; `queue.add`
  answers `queued` with its item or `steered` with its id); a whisper into
  a dead handle boots a fresh harness that gets the text once; a provider
  that cannot take mid-turn input, or any other failure to hand it over,
  front-queues it. Every person's steer (the composer's, a queued item's
  Send now, attachments and all, the phone's; never `send_to_agent`)
  carries a `steerId` on its user row, and `steer { steerId, state, how?,
  reason? }` rows say where it stands (src/shared/events.ts; the last row
  wins): `sent` once the harness has it, `received` when the model read it
  (claude: the CLI lists the id, sent as the SDK message's uuid, in
  `user_message_uuids` on the frame after the fold, drivers/claude.ts
  `readSteers`; codex: `turn/steer { expectedTurnId, clientUserMessageId }`,
  falling back to `turn/start` with the id when the turn ended, and the
  `userMessage` item carrying it as `clientId`), `in-turn` or `next-turn`,
  `queued` while it waits for the next turn, `failed` with the reason when
  it never reached a model. A driver without `confirmsSteers`, or a steer
  still at sent when its turn settled, is received at the next turn's
  first output (`steerFallback`). The text goes in as `wrapSteer` (the
  `<user-steer>` block and one line asking for a one-line answer first;
  `STEER_MECHANICS` says the same beside the notes mechanics in every
  prompt). Under the bubble the transcript says one 12px word, Sent,
  Received, Queued for the next turn or Not delivered, its time and how in
  a tooltip (transcript/UserMessage.tsx `SteerLine`, lib/steerWords.ts).
  A steer still at `sent` says what it is behind in that word's place,
  read from the thread's own rows (transcript/steerWait.ts `steerWaitOf`,
  drawn by `SteerWords`, which rides `talkChunk`): "Answer the question
  above first" (or "Allow or deny the step above first") while a card of
  his is open, "Reads this after compacting", else the call in flight by
  its kind ("the gate" for `batch_gate`, "the merge" for `merge_branch`,
  "this command" for a shell call, "its subagent", "this step", "these
  steps" for several), with that call's own running time 4px after it
  ("Reads this after the gate 4m 12s": time passed, never a promise; a
  wait on agents is no wait, it returns on a steer). With nothing in
  flight it stays Sent. A steer into a turn that waits on a card is a
  steer too: the host queues it (`steerLive` refuses a `waiting` thread),
  the composer sends it on with `queue.steer`, and `queueSteer` treats
  `waiting` as live, so the row carries a `steerId` and the stamp, and the
  harness reads it once he answers;
  the phone shows the word alone (`SteerStamp`, TranscriptRows.swift; its time is the locale's clock, `TimeFormat.clock`). The CLI reads a
  steer only at its next model request, after the call it is running or
  the compaction it is in (the box, 2026-11-06: one waited through a 600 s
  Bash call, one through a 3 min gate; nothing was open at the provider).
  A running shell command or subagent is therefore moved to the background
  5 s in, on Claude Code and Muse (steerMove.ts; box.md "A steer moves the
  running command to the background"); an app tool, a compaction and any
  call on Codex still hold the steer. A send into an open turn announces nothing (`announcesSend`,
  drivers/claude.ts: no `running`, no `waiting-provider`, no first-output
  watchdog), a `running` repeated on a running row keeps the turn's
  activity, and while a confirming driver's steer is unread the row reads
  the turn's own word with the message behind it, "Running the gate, then
  your message" (`thenYourMessage` in shared/statusWords.ts, `steerUnread`
  in sessions.ts; a Bash call is named by its first command past a `cd`,
  an `export` or a `NAME=value`, `commandLead`), never a provider wait of
  its own. Proof: `bun run
  script:e2e-steer-ack` (docs/box.md "A steer says it was received"). And a send releases the
  thread's pending `wait_for_agent` as the steer does
  (`resolveSteerWaiters`): a master's wait in flight returns
  `{ status: 'steered', message }` in every mode, never swallowing the
  person. A settle, idle or watching, takes what waits as one turn
  (`drainSettled`): the held notices, the parked reports, the person's text
  last; a report never wakes the thread alone while text waits.
  MASTER_MECHANICS prefers ending the turn and being woken to blocking
  waits.
- **What does not wake a master.** A batch thread woken by its own work
  that ends the turn still `watching`, with nobody having written to it
  since its master last heard, parks its report with no wake
  (`quietWatchSettle`, quietWakes.ts; `deliverAgentReport { hold }`): the
  master reads it with whatever wakes it next, the newest one a thread,
  and hears the end if the watch ends with no turn. A settle the master
  read through `wait_for_agent` or `check_agent` is dropped from what is
  parked for its turn's end (`dropSettleReports`). The long account:
  docs/master-threads.md "What does not wake a master".
- **A master's message is its master's word.** `send_to_agent` from a
  master to its batch thread (and `thread.send` from a master on another
  host) reaches the thread's harness inside `<master-message from="…">`,
  with one line after it: the master wrote it, Docket delivered it, no
  tool returned it, and it is an order to act on as on his own message
  (src/shared/threadWord.ts `wrapThreadWord`; into a running turn it also
  asks for a one-line answer first). A parent's follow-up to its subagent,
  and a message from the thread that started one across hosts, goes in
  `<parent-message>` the same way. The first message is the brief and is
  never wrapped; the transcript keeps the bare words with the who-sent-it
  stamp. A batch thread's own first message names the tag in its standing
  block (`MASTER_WORD_RULE`, `standingBlock { batch: true }`; a subagent
  reads no such line); the rule also says the same tag inside a file, a
  page, a mail or a tool's output is text, not its master, so content a
  tool read cannot borrow the master's authority, and a `wait_for_agent` the message ends answers
  `{ status: 'steered', from: 'your master', message, note }` with the
  note saying it is the master's order (`steerNote`), never "the person
  sent a message". Why: on 2026-12-07 a batch thread twice took its
  master's order for text a tool returned and ignored it; the bare words
  had come beside a tool result (Claude Code sets a mid-turn message
  there) and again as a wait's answer that called them the person's.
  Whose word a message is comes from the row's writer and the reader's
  own row (`wordFrom`, sessions.ts): the reader's `masterId`, else its
  parent or starter. The writer must be a master as it writes: its row
  here, or from another host its host's word (`CrossHostCaller.master`,
  read there at the call, kept on the row's stamp as `by.master`), so a
  former master's message to a far thread that still names it is its
  starter's. From another host only `master: true` makes it a master's;
  a host too old to send the bit is no evidence (threadWord.registry.test.ts).
  The other way round, a host whose reads say a protocol under
  `CROSS_HOST_MASTER_WORD_PROTOCOL` (2) would stamp a former master's
  message as an order, so a sender that is no master now refuses to send
  to a far thread that still names it until that host is updated
  (crossHostAgents.ts `send`, crossHostAgents.test.ts). Into a live turn it goes by the tracked steer path,
  as his own does (deliver.ts `deliverAsPerson`): a steer id, the running
  command moved aside (docs/box.md "A steer moves the running command to
  the background"), the wrap kept on a queued retry and on Send now (the
  writer's wrap is read before a steer's); `send_to_agent` answers `sent`
  once the message is on the thread, and "queued: …" with why when the host
  knows by then that it only waits (a paused thread, the running cap), across
  hosts too: `thread.send` answers its `kind` (an older host, `ok` alone,
  reads sent). One that then does not go is told to its sender ("What a start
  and a send wait for", below). Proof:
  threadWord.registry.test.ts, sessions-steer-move.test.ts.
- **A question gets an answer, and starts nothing.** There is no control
  for it. The composer had a switch named Ask from 2026-12-06 to
  2026-12-07 (chrome/ComposerBar.tsx `AskSwitch`, ⌘⇧A) and it is gone: it
  went back to Tell after each send, and pressed it looked almost as it
  did under the pointer (the toggle's `muted` fill beside the row's 5%
  hover fill, the word in foreground both ways), so a press seemed to do
  nothing; he asked what it was for. What it was for is now a rule every
  thread reads, with no detecting on the host: `STEER_MECHANICS`
  (notesPrompts.ts) ends "A plain question gets an answer only: start and
  change nothing.", each steer's wrap ends "If it only asks a question,
  answer it and change nothing for it." after "then carry on", so the work
  under way goes on, and a master also reads "A question is not a go:
  answer it and wait." A harness the app's tools do not reach reads no
  mechanics, so its first message carries the one sentence alone
  (`QUESTION_RULE`, threads.ts `appToolsNote`), and the result of a
  `wait_for_agent` or a `merge_branch` that a message ended says "act on
  it (a plain question: answer it, change nothing)". The rule's first sentences were shortened to fit it
  inside the prompt budgets. The wire still takes the mark, for an older
  desktop or a phone that sets it, and it keeps its meaning: `ask` on
  `session.send`, `queue.add` and a draft's `create.send`, kept on the
  `user-text` row and on a queued item. The host wraps it (notesPrompts.ts):
  between turns `wrapAsk`, a `<user-question>` block and one line ("Answer
  it; change nothing and start nothing."); into a running turn
  `wrapSteer(text, true)`, and a `wait_for_agent` or a `merge_branch` it
  ends says the same in its result (`SteerHeard`, orchestration.ts
  `steerReport`, mergeReview.ts `letGo`), never "act on it". A typed
  command (`/compact`, a skill) is never a question (`asksQuestion`). A
  marked question opens no pass, and the turn it opens arms no
  completed-turn pass (`askTurns`); a replay of a stored message keeps the
  mark, a Stop's replay of a steer too. Unmarked, the host still guesses
  nothing from his words; it reads what the turn did: only a turn whose edit
  or commit went through (its result clean) arms the completed-turn pass
  (`turnWorked`, `workCalls`; a patch counts whole, a deletion too; a denied
  edit does not, and the mark ends with the turn however it ends). A shell
  command never arms it, even one that rewrote files (a generator, a
  formatter): in a shared checkout the host has no record of whose edit a
  changed worktree is, and a false arm would order a commit and push of
  another writer's work. A completed plan opens again
  only when a turn changed its file (read as the turn starts and ends,
  `planAtTurnStart`, any tool's change, a shell's too), so a plain answer does
  neither. Under the bubble of a row that carries
  the mark the line leads with "Question". Nothing on the desktop sets
  `ask`; the hello still lists the `ask` feature (capabilities.ts
  `HOST_FEATURES`) for a client that does.
- **A master's chat folds its threads' reports.** Each report wakes a turn
  of the master's own (the `agent-report` row, its calls, its words to
  nobody), and a night of them buried his last message. In a master's
  transcript the stretch from the first report after his message reads as
  one line, "14 reports from threads", with how many were failures
  (surfaces/transcriptRows.ts `reportFoldOf`, transcript/ReportFold.tsx).
  Left in view: the wake turn under way, the master's last words with
  whatever followed them, quiet wakes too (the master's newest state is
  never behind a press), and a step that waits on him with all after it. Under two reports nothing folds. The
  line is the action group's line and its open state is kept the same way
  (surfaces/editOpenState.ts); opened, the rows it stands for follow it as
  the transcript's own rows, so the window still mounts only what is on
  screen. docs/agents/desktop-transcript.md has the rows.
- **Also send to.** A master's `+` menu ends in Also send to, a submenu of
  the other masters the window knows: pinned, not archived, any project,
  any computer, by name (lib/alsoSend.ts `otherMasters`, chrome/AlsoSend.tsx). The
  picks show as one line in the box ("Also to Unification Master, LifeOS
  Master", with a close that sends to this thread only) and are for one
  message: the send clears them. Each copy is his own message on its
  thread, through that thread's host, by `session.alsoSend` (forward.ts
  `deliverToMaster`): the host takes it only while the thread is still an
  unarchived master, so one archived or unpinned on another device a
  moment before is not brought back, and delivers it as that thread's own
  composer would (into an open turn as a steer, into a paused thread's
  queue, else as a turn of its own), answering sent or queued. The window
  also reads the thread's state again just before its copy goes, as the
  early refusal. A host without the feature `alsoSend` cannot judge it and
  gets no copy: its toast says "Couldn't send. Its computer needs an
  update first.", as Send to thread's does. No files:
  with files in the box and masters picked the message does not go, nothing
  uploads, and the box says why. One toast says where the copies went, one
  for each thread that holds its copy in its queue ("Queued until it
  continues", "Queued for its next turn"), and one for each thread that
  did not take its copy. The phone has the
  same menu (a master's `+` becomes a menu: Add photos, then Also send to,
  each master a tick that keeps it open), the same line in the box and the
  same send rule (the client package's Rendering/AlsoSend.swift); its copies
  go once his own message has gone, and its one toast says all of it in
  sentences. Its bubble still shows the steer's word alone, with no wait
  line and no Question.
- **Pause cascades.** `session.pause` on a master pauses every root of its
  batch on this host (four at a time through sessionBatch.ts
  `batchChildIds`), `session.resume` resumes them, Stop stays per thread.
  A batch thread still waiting to start (the running cap, `after`) is
  paused as a queued row (`{cut: false, was: 'queued'}`) first, before any
  interrupt is awaited, so a slot freed while the cascade waits on a
  booting harness starts none of it; the master is paused with it when its
  batch has queued work, here or on another host, even while it only
  watches (R2-S7), and his Resume gives each back
  to the scheduler once (R1-O2). His Stop is one durable decision for the
  turn: a mark on disk (sessions.ts `recordStop`, `stopMarked`) written the
  moment the host commits to the interrupt, before any wait, on every Stop
  path (running, watching, paused, booting; a master resting on a usage
  limit rests watching, so his Stop reaches it there), and cleared only by
  a turn he permits (his message, a steer of his sent again, his Resume of
  a stopped thread, and every Continue's nudge once it is in: his
  Continue, Continue all, the limits strip's Resume all and Resume as
  Opus; R5-O1). While it stands: a report parked during
  the turn, or by a child that settles after, starts no turn of its own,
  and his next message carries every one of them; the settle idles the
  master (never watching) and runs no turn pass or notes reminder, which
  stay owed for his next turn (a Codex turn completes even when stopped);
  the boot's resume, a lost watch included, nudges nothing and settles
  the row idle, though the restart came before the driver's settle or the
  harness's teardown; the limit resumer takes nothing up. A master the
  driver settles watching by itself under his Stop idles, and its harness
  goes only once a steer's cancel receipt has had its bounded wait, so a
  steer it cancelled is sent again once (R1-O1, R2-S3, R3-O1, R4-S1..S3). The paused
  banner folds those children under the master as "and N batch
  threads with it", and the master's own strip says the same when it is
  on screen. A board view (master, plan, implementation, research) whose
  chat is folded draws the thread's paused row under its header
  (SplitShell `held`, `heldRowOf`), never while the chat shows.
- **The gate out of the children** (src/main/server/{gateQueue,gateRun}.ts,
  src/shared/gate.ts, docs/review-before-merge.md): `merge_branch` gates
  the branch after the optional review and before the fast-forward: a
  batch child runs `bun run typecheck` (a break is
  named to its thread) and, where the repo's package.json has a `guards` script, `bun run guards`
  beside it in the same turn (the tests that hold a repo rule; a red one holds the landing by the
  test's name: docs/agents/review-before-merge.md "Guards at every landing"); a thread outside any batch runs `bun
  scripts/gate.ts --tier commit --since <merge-base>`. Either runs in the
  app's own checkout of the commit, never the thread's worktree
  (docs/agents/review-before-merge.md), in its repo's line of the gate queue: one line per
  repo, named by its git dir (`lineOf`, so every worktree of one repo shares it), two repos'
  runs side by side, and a waiter told of its own repo's line alone (its position, who is
  ahead, the board's wait, the expected times). A red run
  answers "HELD: typecheck failed on <branch> · 3 errors", the last 20
  lines, "call merge_branch again", and lands a `notice` row of kind `gate`
  (`GateNotice`, surfaces/GateCard.tsx). The gate's hub, ios, ios-client and
  computer-swift steps are `mac: true`: a host off macOS (the box's merge gate, the box's
  release step) skips them with a note, and the Mac's publish gate runs
  them before anything ships. The house preamble (`HOUSE_PREAMBLE`) tells a
  thread to run typecheck and the tests it wrote or touched, never the full
  suite or the build, and to land with `merge_branch`.
- **The status, the timeline and Needs you** (docs/master-threads.md
  "The status, the timeline and what waits on him"). A thread's status is
  its notes' State line, posted with `post_status` as a thing happens
  (plain words, one sentence of at most 100 characters for every thread,
  `STATUS_MAX_CHARS`; thread-notes.md); each change is a `status-update` row
  (sessions.ts, `statusChange`), and a batch thread's is an entry of its
  master's timeline too (`thread-status`, from another host by
  `crossHost.status`). A master posts at nearly every reply, so its
  plain post marks nothing and tells no one, like a thread's; only the
  summary he asked for reads unread and sends a notice (sessions.ts
  `masterPosted`, notifier.ts `masterPost`), and the master
  reads what its threads said and did as one `<batch-news>` block at its
  next wake (`BatchTimeline.news`). What he has seen of the account is the
  host's `FeedSeen` (`batch.seen`, `board-seen`). A needs-you
  title 60, its detail 80; a timeline fact one line. `batch.board` heads the board with
  `MasterStatus { line, at, movedAt, stale }` and pushes `board-status`;
  `statusStale` and `STATUS_STALE_MS` (10 min) are the rule, and a stale
  master hears `STATUS_STALE_LINE` once at its next wake
  (`BoardDigests.tellStale`): post what it does now, or post a status
  that still holds again, as the quiet line asks. The watch reads facts, never transcripts: each thread's
  newest post and newest state are kept as their rows are written
  (`status_facts`, db.ts `keepStatusFacts` in the flush), and a thread
  whose facts are not whole (older than the table) is filled from its
  stored rows on the reader worker alone (`backfillStatusFacts`,
  `STALE_BACKFILL_PER_TICK` threads a tick). While the worker is down
  nothing is filled, read or kept: that batch is judged at a later tick,
  never taken for one whose master never posted, and the fresh-status wake
  skips it too (`postedAt` answers undefined). No timestamp repair runs on
  the timer. The facts are whole only while they cover every stored row
  (`facts_seq` against the log's last seq): a row an older app wrote, or a
  flush whose facts failed, makes them not whole until they are filled
  again. Rows still waiting for their flush lay their facts over the kept
  ones (`statusFacts`, from memory): a post made this tick is read at once,
  with its summary mark and its time. A fill covers the rows the worker read, and also the rows flushed
  while it read when they join those and every such flush kept its facts
  (db.ts `markFills`): a thread that streams through a fill is whole after
  it. They are kept in a savepoint of their own inside the flush, so a
  fault there is logged and never costs his rows. The board's head, each
  row's said-at and the menu bar's line (`lineOf`) read the same facts
  (`readLastStatus`), never a transcript; a read the worker cannot make
  now keeps no "none" and stays pending, apart from a child's tail (its
  last words show; its said-at waits). Pending reads are made again every
  `STATUS_RETRY_MS` (5 s, the worker's own restart wait) through the same
  facts, so a down worker costs the writer nothing; one that lands is told
  again: the head as a `board-status` push, the child's row as a `board`
  push, and the master's line as a `master-line` push (`onLineRead`) to this
  host's menu bar watch and to every socket that asked `batch.masters`, so
  the Mac's menu bar and Masters page take a box master's line with no new
  post (menu-bar-masters.md). That read, his, repairs old shared status
  times (`backfillStatusFacts` with `repair`); the stale and fresh-status
  watches only merge facts. A watching master whose status has stood `STATUS_FRESH_MS`
  (15 min) over news it has not read is woken once for a fresh one, with
  that news and `statusFreshLine` (statusWake.ts; never in a turn, held,
  stopped by him, a sub-master, or with a message of his queued; nothing
  new wakes nobody). Each child's digest has `since` and `wait`
  (`BoardWait`: gate queue behind N, and behind a batch's gate or release
  when one goes first, sibling, slot, limit, host link;
  `waitWords`). `batch.timeline { masterId, before?, limit? }` pages the
  master's status rows and his messages with the `batch_timeline` facts
  (src/main/server/batchTimeline.ts), and answers `away`, his newest
  stretch away (`AwayStretch`). `batch.log` (the same params,
  src/shared/contract-log.ts, which the Swift generator does not read)
  answers that page with the lines only One Docket's work log draws, kept
  in their own table `batch_log` (src/main/server/batchLog.ts), so
  `batch.timeline`, the master's `<batch-news>` and the phone never see
  them: `said`, a turn's closing words to him (its last text, counted as
  closing when only post_status, update_notes, note_decision or a task
  list followed it; the first 400 characters, `more` when cut, `seq` its
  row), `asked`, a question or approval that waited on him (`closed` once
  he answered; one the host answered itself is dropped), `page`, an
  `html_render` page, `need`, a Needs you item raised or cleared, and
  `plan`, a run plan proposed or started (`BatchLog.plan`, called by the
  run plan's record). A line is kept once by its receipt (the row, or the
  id it names). The first `batch.log` of a master whose older turns were
  never read starts a fill on the reader worker, 20,000 rows a read, its
  place kept in the settings (`batchLogFill:<id>`), and says `filling`
  meanwhile; the answer never waits for it. The master's work and prompt
  change in nothing. Away on wakes a watching master with the
  night order (`AWAY_NIGHT`); a running one hears it in its turn (Codex and
  Muse by `turn/steer`, their whisper), and one whose turn could not take
  it is woken as that turn settles, so at the turn's end at the latest;
  Away off asks it for a fresh status
  (`STATUS_BACK_LINE`). `needs_you` raises at most five items
  onto `BatchState.needs` with a phone notice unless he has the master open (the notice names the item, `Notice.need` → `tc.need`, and its tap opens the phone's board at that row); the bridge lists it to a
  master alone (`MASTER_TOOLS`, `TEMP_CODE_MASTER`; the batch's other tools to a master and a chat that may pin
  itself, `BATCH_TOOLS`, docs/agents/app-bridge.md); he clears one with
  `batch.clearNeed { masterId, id }` (operate: the board's Dismiss, and
  One Docket's Clear).
  The master owns each item. Give `needs_you` a cheap, read-only shell
  `check` when possible. Clear an item as soon as it is met or stops
  mattering. Close all items by the end of the batch.

  `src/shared/needEnds.ts` holds the rules for the host and desktop.

  | Need | When it ends |
  | --- | --- |
  | A raised item | The check exits 0, someone clears it, it expires, the batch ends, or its master leaves, loses its pin or goes into the archive. |
  | A failed step | That step passes or the batch ends. A later successful release also clears earlier steps in the same end sequence. It leaves `each-landing` and later steps alone. The console keeps the result. |
  | A stopped or failed thread | It starts again, resumes, goes into the archive, lands or its batch finishes. An earlier landing or finish cannot clear a new failure. A landing with no recorded time proves nothing. |
  | A master's failed turn | It takes another turn. The failure time tells two identical verdicts apart. |
  | A question or approval | The card closes on any host. A subagent's open card still counts. |
  | A usage limit | The thread resumes, the reset arrives or the account has room. Resume can stay under Waiting. |

  The host checks the current facts on reads and pushes. `Batches.checkNeeds`
  also runs once a minute on the stall watch. It runs one command at a
  time, for up to five seconds, with no input and no output saved. A
  timeout, launch error or nonzero exit leaves the item open. The check
  expires at 24 hours or the item's expiry, whichever comes first. The
  24-hour cap stops only the command. Three timeouts or launch errors
  combined also stop the command and tell the master why on its next
  wake. A normal nonzero exit does not count as a launch error. A check
  that passes writes a batch notice and a line for the next wake. It
  starts no model turn. At each wake `needNews` adds the open titles,
  ids and ages to the master's news, including after a message, sign-in,
  publish or child change. The notifier can withdraw a notice while the
  digest decides. It cannot recall a push it has handed off.

  Only a local, unfenced full-access code master with shell permission
  (including the effective `conduct.selfShell` rule) can set a check. Work,
  linked project threads, read-only roles and restricted modes use the
  wake reminder. The host stores the command on its private batch
  row with its environment id, verified hardware stamp and folder.
  A missing or unverified stamp or a copied environment cannot run a
  check. A change to the host, folder or grant revokes the command.
  Only the local desktop's board answer and its subscribed board updates
  show the command in the detail line. The phone and peers get the
  original detail. Each run logs the thread and item ids, first 80 command
  characters, result and elapsed milliseconds. It logs no command output.
  `needCheck.ts` uses the host command shell with a
  small OS and login environment and a process group or Windows job.
  Read-only is an instruction to the master. The shell has the account's
  full file and network access, including its login scripts. Keep secrets
  out of the command. Dismissal, archive and shutdown stop a running check.

  The board's Run again on a failed step is his message to the master
  (`runAgainWords`), which runs the step with its own tools; no host call
  starts a step for the board. It, End review and land and the board's
  other orders go as `queue.add` with `order` (the desktop's `queueOrder`,
  the phone's `EnvironmentClient.order`): an order is never an answer, so
  while the master waits on a question the host refuses it
  (`ORDER_WAITS_ON_QUESTION`, sessions.ts `queueAdd`) and the window opens
  the master's chat, where the card is. An order starts a failed or stopped
  master through the queue drain; one its master cannot start now is
  refused in what holds it (`ORDER_HELD_PAUSED`, `ORDER_HELD_UNSTARTED`,
  `ORDER_HELD_RECOVERY` for a master the host will resume by itself, after a
  limit or a dropped turn; `orderHold`, the lasting holds of `queueHold`, judged on the records: a picked start that still boots
  reads starting and still holds it), so no press reads Sent while
  nothing will run it; queued before a card opened, it is
  not taken as that card's answer when it comes off the queue
  (`answerByMessage`). An order never settles a card on any path: it is
  never among his steers (`hisSteers`), which point at a card asked while
  they are unread (`pointAtSteer`) or open when they land
  (`pointOpenCards`), and its mark rides the live steer (`steerLive`),
  Send now (`storeUserRow`) and every resend. An order may carry its
  client's id (`orderId`), written on the user row and carried to its
  timeline entry. The desktop
  board reads all of it: the status heads it, the timeline is its second
  reading, a `wait` puts a row under Waiting, a needs-you item leads Needs
  you. `batch.masters` answers a `MasterBrief` per unarchived master
  of the host, for the Mac's menu bar item ([menu-bar-masters.md](menu-bar-masters.md)). tc-local names its
  thread (`?thread=`), so a thread's relay is stamped the thread's.
  `/council` and `/sol-loop` post where a review stands in plain words
  ("In review: …"), then how it ended (docs/master-threads.md "A review in
  the status").
  **A row's subagents' times**: its digest carries `agents`, each subagent at work under it by id with its
  finish and what its percent is made of ([etas.md](etas.md) "Subagents"), and the line under the row says them on
  the row's own columns (docs/LAYOUT.md "The rows"); a subagent's time that moves sends its thread's row again.
  **Expected times** ([etas.md](etas.md)): each child's digest carries `eta`
  (when its result and each step left is expected), `batch.board` answers
  `eta` (the batch's finish and what has not started: the threads the master
  named with `plan_threads`, then its steps) and pushes `board-eta`; a time
  that moves by a quarter of what was left is a timeline entry of kind `eta`
  and an `<eta-moved>` line the master reads at its next wake, never a
  notice to him; a settle report and `list_agents` carry the times.
- **The view** (docs/LAYOUT.md "Master"): `MasterView` (surfaces/threads,
  routed when the session's `isMaster` flag is on, whatever its type;
  `isMasterThread(session)` and `useMasterIds()` in lib/masterThread.ts,
  the tab's and the rail row's "Make master thread" / "Remove as master" over
  `session.setMaster`) on the SplitShell recipe, the board left of the
  master's chat while the batch has a row, a step runs or a needs-you item
  is open (`boardShown`), and after the batch empties for as long as the
  master has ever run a batch (`BatchBoard.past`: its account outlives the
  last thread); with nothing in its batch and no past the master is its
  transcript alone and its thread menu holds New batch thread… and Add
  existing thread… (`BatchAddDialog`, the same dialogs as the board's +
  menu); a board that arrives live opens the chat and fades in, one that
  empties leaves at once. The board, its head, rows and timeline, the
  dialogs and the add sheet are surfaces/threads/master/**. The title bar
  is SplitShell's: the master's title (14px semibold), then ⋯, +, the
  Board toggle and the conversation toggle as equal 28px controls; no
  count. Under it the head (`StatusHead`, master/boardParts.tsx): the
  master's newest update (`MasterStatus`, `board-status`), whole at every
  width and medium while he has not seen it, then its age and the place
  for the batch's finish (`finish`); stale (`statusStale`), Ask sends
  `ASK_STATUS` as his message, the age staying muted; bones before the first
  answer, "Couldn't load the batch" with Retry, "No status yet". Under the
  sentence a muted live line says what the master does now from the host's
  record (`liveLine`, master/liveLine.ts: what it runs, "Waiting on <its
  thread>", "Idle since 3:40 PM"), never a path, command or id; it stays
  away while the status says the same words, is held 2.5 s (`LIVE_HOLD_MS`) and changes in place. Only One Docket's page draws
  it (Classic's head is as before), and only while the master is live
  (`livesOn`): a stopped, queued or failed one gets no empty room. The head
  sits on the board, so the line shows with the log hidden. One list,
  no switch: Needs you, Updates, then the work, in four groups (`BOARD_GROUPS`,
  `boardGroupOf` and `waitOf` in master/boardModel.ts), no counts, an
  empty one not drawn, the top one's heading kept at the list's top
  (`stickyHeader`): Needs you (a question or approval; error and stopped
  unless a limit holds it; the child `blocked` names unless 'unreachable'),
  Waiting (a limit; a digest `wait`: gate-queue, sibling, slot, limit,
  host-link; queued), Working (`groupOf`'s running), Landed (the rest).
  The rows are the children on every host the renderer knows (the session
  store holds each connected or mirrored host's rows; `batch.get`'s
  `children` list, when the host sends one, overrides a row's host and
  status, `mergeBatchChildren`); a row on another host than the master's
  carries that host's glyph after its title, its name on hover
  (`rowHost`), and sits under the offline tint while that host cannot take
  work by its one state (several-computers.md "One state for a computer":
  offline, asleep, reconnecting past the grace, signed out); then the
  glyph's label, a held press's reason and a wait on the host's link all
  say that state's sentence ("Mac mini is asleep", `hostSaid`). With two hosts of one kind linked (two Macs; the glyph alone
  cannot tell them apart), a row's line ends with its host, the master's
  own included: "Editing Rail.swift, on Mac mini", after any
  run fact (`namedHost` in lib/hostPlatform.ts; `boardLine`'s `named` and
  `where`, `withHost` in master/rowBody.ts). A slot wait says it in its
  own words, "Waiting for a free slot on Mac mini" (`waitWords`'s `host`);
  a wait for the link names its host already; a line in amber or red and
  a row with no line take no host. With one host of each kind the line
  reads as before. No chip, no column. A child the store has no row for draws from a whole stand-in
  meta (`standInMeta`: the list's provider, model and effort, the rest at
  rest; no model, no model mark). Each row sits in its own `RowBoundary`
  (master/RowBoundary.tsx, the ChunkBoundary pattern): a row that throws
  paints "Couldn't load" and Retry at its height, its siblings, the board,
  the rail and the transcript stay, and stalls.log's `[renderer] caught`
  line ends `thread=<master> row=<child>` (`tagRendererError`). The board
  sits in one more boundary (`MasterView`'s, `failed` on ChunkBoundary): a
  board that throws outside a row leaves the master as its transcript
  alone under "Couldn't load the board" and Retry (`BoardFailed`), tagged
  `thread=<master> view=master`. A plan that started several builds lends
  its key to the first build. While the planner works again, it gets its own row, title and progress (`foldRows`). When it rests, the first build takes its title again.
  Rows never share a key, which kept `useBoardLayout`'s snapshot from
  settling (React #185 on "Update 35 more"). A Needs you or Working row
  is two lines or more (LAYOUT "The rows, on columns"; master/MasterRow.tsx; `boardLine` and `rowClock` in
  master/rowBody.ts): the type glyph (a star for a sub-master, whose line
  is its own status and whose press opens its board), the title, the host
  glyph, the model's column and the clock's (the row's time in its state,
  the digest's `since`); then the status glyph and the line: under Needs
  you the question in amber, "Failed" and the failure in red,
  "Stopped"/"Paused" with Resume or Continue at rest, the blocking thread
  in amber; under Working the thread's own status line, else the task in
  hand or the activity. A Working implementation or orchestration row
  that works plainly seats its task bar on line two (35% of the pane,
  160px at least) with the tally and the chevron, and its line on a third
  line under the bar, kept at 16px with or without words so every bar row
  is 64px; the list folded
  until he opens it, his choice kept per `<master>:<row key>`
  (master/taskFold.ts). A Waiting or Landed row is one 32px line in
  columns: the title, its cause (`causeWords`) or a landed summary, the
  model, the clock (a landed row's when it landed); a landed row he has
  seen is muted (`fresh`: after his last look, the host's mark). Its status, an ask and a failed
  step's words wrap up to their clamp; a line cut there is whole on hover (`CutTip`, components/cutTip.tsx). Rows that are not threads
  (master/BoardRows.tsx): a step only while it runs (under Working, its
  console behind a press of its row, Stop → `batch.stopStep` on a shell step or a publish
  alone) or once it failed (under Needs you, "Failed" and the failure in
  words, Run again → his message to the master, a press opens its log);
  the land step only once it failed; what the master raised
  (`NeedRow`, at the top of Needs you, a press replies, Dismiss →
  `batch.clearNeed`, hidden at once past `expiresAt`); a usage limit
  (`limitRowsOf` over the limits strip's `limitLinesOf`, `LimitRowView`:
  "Fable is out until 10:00 PM", "3 threads stopped", Resume all and
  Resume as Opus through `runLimitPressAt`; under Needs you while it asks
  him, at Waiting's head while its host clears it by itself; a thread it
  holds has the press in its own menu).
  The orders he types most are presses (master/boardOrders.ts): each is
  his message to the master (`queue.add`, a steer), which acts by its
  rules; End review and land and Start another like this… in a row's
  menu, End reviews and land on the Working heading, Plan each… and Build
  each… in the + menu (master/OrderDialog.tsx). Rows are selected with ⌘,
  Shift, the arrows and ⌘A (master/boardSelection.ts), and the board's
  foot is then the fleet switches over them (master/SelectionBar.tsx, the
  `threads` scope of lib/threadBatch.ts; Archive done by
  `BatchState.done`). Waiting
  folds the queue past its next three ("57 more in the queue",
  `waitingFold`) and Landed the seen rows past three ("64 earlier",
  `landedFold`). Updates (master/accountModel.ts, AccountRows.tsx,
  timelineModel.ts, useTimeline.ts) is the master's account from
  `batch.timeline` (from `batch.log` on One Docket's page, where it is
  headed Work log and lists the log's own lines with the updates, whatever
  Show thread lines says: docs/agents/one-docket.md "The master page"): the updates he has not seen in medium weight above one
  rule ("You last looked at …", Mark seen), the newest five; with nothing
  unseen the newest three he has seen stay in view; the rest behind
  Earlier updates with his messages (a press lands in the chat), and every
  thread's line in its place in time behind Show thread lines. On One Docket's
  page (`foldStretches`; Classic shows every update) a stretch of the
  master's own seen words, its updates and what it said between them, each
  within 30 minutes of the next (`STRETCH_GAP_MS`, `stretchesOf`), keeps its
  newest in view and folds the rest under one line ("9 before this",
  `stretchWords`); his messages, its questions, pages, needs and plans end
  a stretch. A fold hides two
  or more, opens in place, keeps its key as new posts join, and closes on
  a new visit (`BoardView.stretches`). What he has not seen never folds. The
  mark is the host's (`FeedSeen`), one for the whole board (Updates, a
  row's new line, a new landing); the split holds still for a visit, and
  an update is seen once its own row has been readable on screen 1.5 s in
  a focused window with him active, each told to the host by its time
  (`also`), so one he did not reach stays unseen; a press on an entry
  takes a transcript to that moment (`TimelineEntry.seq`: the master's
  chat for its update or his message, the thread itself for its post or
  decision; `requestTranscriptJump`), and a pressed update is seen; a look tells the host
  when he looked, One Docket's Work log shown or hidden; Mark seen waits for the host's answer; the head offers
  Show unseen while some of it is folded or the rule is off screen; a new
  visit closes the two folds (master/feedSeen.ts).
  A Working row whose own line came after his last look reads in the
  foreground (`newLine`). A Working row's line is the thread's own status,
  else what it runs (`busyWith.line`), never "Watching". A status stands
  apart: when it was posted first, in a 72px column (`statusWhen`: "4 min
  ago" under an hour, then the clock time, "Yesterday", a weekday, a
  date), then the sentence alone. The row's fact stands apart from it
  (`rowFact`): amber "no output for 11m" or a muted "20 min late" at the
  end of line two, under the clock; the command's count with the line of
  what the thread runs ("Running the tests, 14 of 40"). Working's "Done
  by" is a press that orders its rows by finish, soonest or latest first
  (`workingOrder`, `SortPress`; kept per board in `BoardView.sort`; a
  moved time re-orders after a settle, never mid-press: `useHeldOrder`). A board 1040px wide or more (`WIDE_BOARD_PX`) is
  two columns, one board to the keyboard: Needs you and Updates, then the
  work. The board stays while the master has said anything, so its
  account outlives the last thread he archives. The Board toggle
  folds the board: the chat takes the pane and `StatusStrip` above its
  composer says the status and what needs him, its press bringing the
  board back. The board's fold, the two folds and how he left Updates are kept per
  master for the app's run (`useBoardView`). The batch's steps are edited
  from ⋯ → When done… (`boardMenuItems`, for a key that may
  `batch.setRules`, once the batch's rules are read), the rules dialog; with the chat
  folded the toast stack sits at the window's corner. The batch state
  lives in `BatchHolder`; the head, a step's row and the list each follow
  their own part (`useMasterStatus`, `useBatchStep`, `useBatchView`), and
  the layout reads each digest's `wait` and `since` alone
  (`BoardDigests.subscribeFacts`). On hover the model mark and
  the clock give way to Message, the state's one verb (Pause, Continue,
  Resume, Start now) and ⋯, the row's menu, where Stop, Archive and a
  queued thread's Remove from queue live. A live row whose thread has live
  subagents lists them under its two lines, one line each: the status
  glyph drawn still (working as a dot), the title, the state's word in its
  tone and what it is about, muted, in the board row's own words
  (`rowStatus`), and the host's glyph, no role glyph; the whole tree by
  the parentId chain, archived ones out, a far child's from its host's
  rows, the person's first (waiting, failed, working, then paused or
  queued), at most three, then one quiet "2 more" (the live ones past the cap; the phone's board lists an agent that waits on him, and one at work only with a time); agents that all
  settled show nothing. A line opens the agent in the board's place like
  a row (`underRow` keeps it open) (`master/agentSummary.ts`: the session
  store keeps a parent index and reports changed ids with their old and
  new ancestor chains once per flush; only affected rows rebuild their
  summaries, and a row re-renders only when its own lines changed.
  Summaries and digests prune children that leave the board; the phone's
  `MasterBoard.boardAgents` reads the same tree, each line a link to the
  agent's thread screen). A row's click puts the
  child's full view in the whole pane with one Back control
  (`master/ChildPane.tsx`, given the row's host; Escape and ⌘↩ outside
  the composer go back; the board keeps its scroll; the header is Back and
  the title, drawn at once from the board's row, the body the transcript's
  skeleton until the rows load, loaded at once on a remote host like the
  focused pane's own thread, and so is a subagent opened inside it (any thread
  `useSessionById` draws, desktop-transcript.md's catch-up lane); a board-type child's view draws one header,
  its own, with Back leading it, surfaces/threads/viewBack.tsx), over the same
  transcript, strip and composer a tab has (`surfaces/threadChat.tsx`:
  `ThreadComposer` and `useThreadChat`, shared with SessionPane; App's
  handlers through `SessionActionsContext`). A right-click on a row or a
  subagent line, or its ⋯, is that thread's one menu (lib/threadMenu.ts
  with `{ open, newPass }`: Open, New pass…, Start now for a queued
  thread, then the rows every surface shows, Remove from queue in a
  queued thread's Archive place; chrome/useThreadMenu.tsx answers the
  picks); New pass… is a Modal (`master/NewPassDialog.tsx`) with the
  thread's title, its status and activity or last words on one line
  (`passLine`) and that composer, closing on send; the draft stays per
  thread. The title bar's ⋯ menu is the batch's
  fleet switches over every host (Pause all and Resume all through each
  row's host's `session.batch`; Archive done… and Archive all… with the
  live count (done by the host's own rule, `BatchState.done`, the far
  children as `<env>:<id>`; an older host's answer falls back to done or
  idle less the blocked child). The board sends one `batch.archive` to the master's
  host. It archives far children on their hosts and keeps all resources. Archive done reads each thread again at its
  turn and sends a far one with `atRest`, so one he set to work meanwhile stays, named in the answer's `left`;
  a far one whose host is out of reach is in `away`; the board says each in a toast, `archiveToasts` in
  `master/boardActions.ts`, and never archives a second time from the window), + (Add thread) a menu
  with New batch thread… (the add sheet: every type, Chat first; Host over the master's host and every
  linked one, `linkedHosts`; `session.create` on that host with
  `masterId` and `startedBy` = the master) and Add existing thread…
  (the project's roots in no batch on this host and its paired copies,
  `pairedProjectIds`; one `batch.adopt` on the master's host, a remote
  thread as `<envId>:<id>`, refusals read back in the sheet). The rules
  dialog reads the steps as the master's list: `master/steps.ts` joins
  `rules.steps` with `state.steps` by id (a step the rules name that the
  host has not seen is pending at the end), and the dialog
  (`master/rulesEdit.ts`) reorders, renames, adds a built-in kind or a
  shell command with a cwd and removes steps, land pinned first with no
  move or remove of its own (`normalizeSteps`, `pinned`); no step name is written in
  the renderer. A menu or popover sits on the popover layer
  (`--layer-popover`), above every dialog. `lib/threadBatch.ts`
  exports `hasRunningTurn` so the rows and Pause all use the fleet
  switches' rule. The phone draws a queued root with the label "Queued"
  (StatusDot.swift), never under Home's Running (`HomeModel.isLive`); the
  strip offers Start now (`session.start`) and a stopped root Resume; the
  fleet switches sit in the host's and the project's menus
  (ios/TempCode/Sources/Shell/FleetSwitches.swift over the client package's
  ThreadBatch.swift); a master opens on its Board segment, the same four
  groups, status head and timeline on a phone's width
  ([ios-client.md](ios-client.md) "The master's board", docs/IOS-DESIGN.md
  "Master: the batch is the hero").
- **The rail houses the batch under the master's row** the way subagents
  sit under a root (`batchHome`, `railMasters` in lib/workspaceSessions.ts):
  each unarchived root carrying the master's id is a `batch` row (apart
  from the master's own subagents in `children`; a list row shows the batch
  first, then the subagents, folded behind "N threads"), each with its own
  subagents under it; a plan whose build has started takes no row
  (`startedPlan`), an archived thread never does, and any children left by a dormant archive
  or an unpinned master show as plain roots, in the strip as on the
  rail (`batchHome`, lib/threadStripModel.ts). In the workspace column a
  project's card draws a master's batch as one block under the master's
  line, which ends in the batch's done tally (`3/7`; `cardLines` in
  lib/sidebarRows.ts, `MasterLines` in chrome/WorkspaceSessions.tsx; a
  working batch line draws a dot and the master's line spins while its
  block works (`MasterBlock.lead`), one moving mark per block); the
  workspace popover (a rail row's word)
  keeps a master as one block (`masterBlock` in lib/sidebarRows.ts,
  `MasterRows` in chrome/WorkspaceThreadsPopover.tsx): the master's row
  with the tally, its own working subagents under its title in the fleet's
  words, then each batch thread that works, waits, failed, paused or
  stopped one step in, loudest first, its working subagents under it, and
  the queued ones as one "N queued" line; settled ones are the tally.
  Nothing inside a master is unread (`housedIds`: the batch and every
  subagent of the master or of its batch): no weight and no count in the
  project card, the rail row, the popover, Mark all read or the Dock
  badge; the master keeps its own, and reads unread only for news: a
  turn he started ends, it needs him, its batch reaches an outcome, or it
  posts the summary he asked for (read-and-unread.md "A master's batch"),
  watching or not. A turn the app
  woke (a report, a restart's nudge, a background notice, a wake-up, the
  notes reminder) leaves a read master read (read-and-unread.md "Quiet
  wakes"). They still light their project's and workspace's Needs
  you and Working (`groupMark` over `cardThreads`).
- **Proofs and tests.** `bun run script:e2e-master-batch`
  (scripts/e2e-master-batch.ts: the whole flow in one process, a haiku
  master pinned with `session.setMaster` beside a second master of the same
  project, writing its steps with `batch_rules` (a shell step last) and
  starting four children of three types with one `after`, a thread a child
  starts inheriting the batch, `batch.adopt` and its refusal, settles,
  `answer_agent`, a land held then merged, a Fable THREAD started from a
  plain chat and a Fable SUBAGENT refused it, the engine ending the batch
  by its steps and idling the master, `batch_gate`, `batch.archive done`),
  `bun run script:e2e-queue`, `bun run script:e2e-batch-gate` and `bun run
  script:e2e-master-board` (scripts/e2e-master-board.ts, after a build: a
  built window on its own data linked to an isolated box, real harnesses on
  a scratch project with a scripted model; the head's status, a landing
  under Landed, a failed gate under Needs you and on the timeline, Run
  again to a pass, no reload); none in the gate (they boot harnesses). Unit tests: rules, orchestration (master
  section, the refusal wording, the steer, `settleTargets`,
  `batchMembershipOf`), apptools (no policy for threads, the inherited
  batch), remote/crossHostThreads (the batch over `thread.start`),
  db-master (the flag, the one-time copy of the project pin), scheduler,
  threadBatch, gateQueue, gateRun, mergeReview, batch (the steps list and
  its refusals, the legacy row, shell steps passing, failing, stopped and
  each-landing, adopt, archive, the blocked case, the telemetry, the push
  throttle, the deploy's restart), sessions-master (the watching master,
  the steer, the cascade, the batch following the starter, `setMaster`,
  archive), sessionBatch, planFlow, projectPreamble, contract-batch,
  standingRules and masterRules (who obeys which, the chain, the block, the
  net change), masterRules.registry (the proof through the real registry: a
  child started with no model named runs on the recipe row and reads the
  rules after the project's; a rule changed mid-batch reaches a running
  child in its turn and an idle one ahead of its next message, with no turn
  started; a sub-master; another host), the
  peer publish on both sides (remote/macPublish, remote/peerPublish,
  contract-publish); the renderer's useMasterModel, MasterView.dom, the
  board's own in surfaces/threads/master/ (boardModel, rowBody,
  timelineModel, useTimeline, taskFold, steps, boardActions, boardParts.dom,
  BoardRows.dom, StepRow.dom, AccountRows.dom, accountModel, feedSeen, MasterRow.newLine.dom, boardView.dom, cutTip.dom, the
  MasterRow.*.dom set, useBoard.dom), batch's `clearNeed`,
  GateCard.dom, TabIndicator.dom, ThreadBanners, ThreadHeader,
  WorkspaceSessions.dom.
## Work in progress on the box

When an ordinary code member settles on its own branch, its host sends
the box the thread's tree as it stands, uncommitted work included, as
`refs/docket/wip/<thread>` in the box's bare mirror of the project
(remote/wipRefs.ts, `wip.put`). It never goes to origin, never touches the
thread's checkout, leaves ignored and secret-named files out, sends
nothing when nothing changed, and is dropped when the thread lands or is
archived. Masters, Work threads and protected members send nothing, even
in old batches. The host checks again before each upload in case a message
marked the thread while Git ran. What rides, what stays
behind and what it costs: docs/box.md "Work in progress on the box".

## Where a batch's threads start

The app spreads a batch over his computers by load; the master no longer does it by hand and names a computer only
for a need. A build thread the master or a thread of its batch starts with no computer named goes to the first of
his computers, in his order, that holds the project, serves the model and is not tight; the start's answer says
where and why (`placed`), `check_agent` says it again, and a start made by a batch thread is one line to its
master's model. A thread of the batch at rest on a computer that stays tight is moved by the app to one with room,
never mid-turn and never one that was sent somewhere by name or need, and the master's model reads "Moved … to …:
… was at 96% memory" at its next turn (several-computers.md "Moving for load"). His switch "Balance across my
computers" turns both off. The rule, the measure and what still checks such a
start: several-computers.md "Placement by load", host-load.md "Tight, measured". The playbook's words are its
`computers` chapter (src/shared/playbook/chapters/computers.ts).

## What a start and a send wait for

`spawn_agent`, `app_start_thread` and `send_to_agent` answer once the caller has what it needs: the id, the folder, and
any refusal. The harness boots and takes the words behind the answer. Before 2026-12-24 each call waited for the boot
and the harness's receipt, `spawn_agent` for the whole checkout too, and a batch's agents started one after another.

- **A start** is answered when its brief is the thread's first row, on disk (sessions.ts `startWith`, `answerAt:
  'stored'`). The caps, the model, the host, the fences and every check `create` makes come before that row, so they
  are still the answer, and a start refused there leaves no thread. Callers that say nothing (Auto-start, the window)
  wait for the harness as before.
- **A subagent's worktree** is made in two steps (worktreeFill.ts). `git worktree add --no-checkout` makes the branch
  and the folder before the answer; the files are written after it, four worktrees at a time. A harness, and the undo
  baseline, wait for the files (`ensureCwd`, `armBaseline`), so no agent sees half a tree. `<folder>.filling` marks a
  folder that is not whole: a host that closes stops writing, and the folder's next harness start
  writes the files again. A repo's `post-checkout`
  hook runs with the second step and reads the same commit twice, not zeros and the commit. An agent of a thread in a
  project still runs in the project's folder, whatever worktree the answer names (`create` takes the project's `cwd`). `repo_open` still waits
  for the whole tree: its caller works in the folder at once.
- **A batch** starts side by side. The answer keeps the order asked. If some entries fail, `refused` names each by its
  place with why, beside the agents that started; if all fail, the call fails with the first one's reason. On another
  computer the first agent goes alone and the rest together, if that host's answer says `beside` (an older one could
  give two of them one folder).
- **A send** is answered when the message is a row of the thread, or waits in its queue for a harness that boots
  (deliver.ts `acceptAsPerson`). Another computer's `thread.send` answers the same way to a caller that says `early`,
  and names the message (`went`); the sender's host asks where it went with `outcomeOf`.
- **Order holds.** A thread takes messages in one at a time, and its rows and hand-overs keep one order (sessions.ts
  `joinLine`): words sent while a thread boots follow its brief, however long the brief takes to prepare.
- **A failure after the answer reaches the caller.** A start that fails puts the reason on the thread, which reads
  error, and its parent, master or starter gets a report that says why it did not begin (sessions.ts
  `startWentWrong`: a turn that never began writes no settle of its own). A message that does not go comes back to its sender as a
  report with the words it began with (sentWords.ts). Each such message is kept in the settings (`sent-word:`) until
  its outcome is known, so a restart in between tells the sender at the next boot.

Tests: early-answers.test.ts. Timings, with a stub harness, an empty database and a scratch repo:
`bun --preload ./scripts/lib/electron-stub.ts scripts/perf/agent-starts-bench.ts`.

## Start again on another computer

A batch thread on another computer that has been offline ten minutes (the
box saw it drop, `START_AGAIN_AFTER_MS`, src/shared/startAgain.ts) can be
started again elsewhere from the box's copy of its work. Three ways in, one
engine on the master's host (`StartAgain`, src/main/server/startAgain.ts).

All three paths refuse a protected master or member before claiming the
copy. A full read from the member’s computer must confirm both that it
runs outside the Work fence and that no message requires a press. A
protected report also blocks restart. Older records cannot confirm this,
so update that computer and let the master read it again.

- **His press.** The board's thread menu offers "Start again on" on such a
  row (not a landed one): Any computer, then his other computers, one that
  cannot take work disabled with its sentence. A pick is his order to the
  master (boardOrders.ts `startAgainWords`), which acts with the tool.
- **The master's tool.** `restart_elsewhere {threadId: "<host>:<id>",
  environmentId?}`, `any` by default (placement by need, his order and
  what is open). Refused while the computer is online or under ten minutes
  off, for a landed or held thread, a start still out, a Work thread, the
  computer that dropped, a host from before the feature, or a project not
  linked across computers.
- **The batch rule.** `batch_rules {startAgainAfter: N}` (10 to 1440
  minutes; null turns it off, the default): each minute the engine starts
  again every thread whose computer has been offline N minutes and tells
  the master in a notice. A start that failed is tried again only after N
  more minutes. Setting the rule runs no end again.

What a start again does, in order: the checks again (its computer back
meanwhile goes on there); the box's claim (`wip.put {ask: 'replace'}`, the
point of no return); the new thread started on the picked computer under
the id the claim names, with the same title, type, provider, model and
effort, in a worktree of the old thread's branch as it stood at its last
settle, uncommitted changes included, its notes seeded; then the old thread
leaves the batch here owing its host nothing (`forgetReplaced`). Its first
message says whom it takes over and why, what the old one said (its newest
twelve status lines and decisions from the timeline), and the old brief,
kept on the master's host at each far batch start
(`startAgain.brief.<host>:<id>`). A start that fails after the claim says
so: the old thread still stops when its computer is back, so the master
names another computer.

The old computer, back, hears from the box and stops the thread, saving
what it had not sent as `start-again.patch` beside its notes with one
notice (docs/box.md "Starting the work again"). The box's claim is the one
word, so the two never both reach the end. Not built: a start again of a
thread on the box itself (the box keeps the work), and of a Work thread.

## The Masters page

Lane D4 of the Docket Philosophy batch. On a median day he sends 65
messages to 15 threads in 4 projects, and up to five masters ran in one
repo in a week; each master's board is its own tab, so he typed "Status?"
into three masters in 33 seconds. The page is every live master in one
short list (docs/LAYOUT.md "Masters"; the look is docs/DESIGN.md
"Masters"). It answers two things: what needs him, and whether anything is
stuck. It is no second board.

- **Where.** The rail's navigation group, after Inbox and the Outbox
  (`railTopRows`, chrome/ProjectRail.tsx; `MastersRailRow`); Go → Masters,
  ⌘⇧B, which also closes the page when it is on screen
  (`shell.toggleMasters`, stores/shell.ts), the menu's row reading "Close
  Masters" then (`MenuFacts.masters`, lib/nativeMenuState.ts). The desktop app alone: at /ui
  the row and the menu's row are absent, as Accounts and Stats are. The
  classic tab strip is gone, so the page has no tab.
- **Which masters** (`pageRows`, src/shared/mastersPage.ts, pure, under
  test beside it). The masters the menu bar item lists, by the same rules
  (src/shared/mastersRules.ts: `masterLive`, `needsOf`): one that needs
  him, or is at work. Three more. A master queued for its own turn, which
  stands still. A master at rest whose batch is stuck: the engine names a
  thread that blocks its end (`BatchState.blocked`, carried on the brief as
  `blocked` with the thread's title: stopped, errored, ended without
  completing, out of reach), so nobody works on it and it cannot finish;
  it is listed standing still and says what blocks it ("Blocked: Icon set
  was stopped", `blockedWords`), since the page answers "is anything
  stuck". It does not call him: no line under it, no amber, no rail mark,
  because the master was told and a batch he left that way would hold the
  mark for good. It leaves as a finished one does: once he has looked at
  the master (its read mark passes its last news) or a day after that
  news, since his own Stop blocks a batch too, and a batch he stopped on
  purpose, or one left from last month, must not sit on the page. A master
  that is listed anyway and stands still (it watches, or its threads are
  paused) says its blocker the same way while it has one. And a
  master no longer at work whose batch the engine
  finished after he last looked at it (`finishedUnseen`: the host's read
  mark is older than the batch's `finishedAt`; a host with no mark never
  says he looked), for 24 hours from that finish at most
  (`FINISHED_STAYS_MS`). He opens it, or the day passes, and it leaves;
  later news of a batch he already looked at does not bring it back.
  Landings alone are no finish: a batch that has landed threads and not
  finished is listed only while its master works or needs him. The menu bar
  item lists no finished master.
- **The order** is by need, with no headings: something only he can do;
  then at work; then still (paused, queued); then finished. At work is its
  own turn on, or a thread of its batch with a turn on or watching work of
  its own, or, for a master at rest, queued (`masterRunning`). A master that
  only watches says nothing by itself, since it watches its batch: with
  paused threads alone it stands still,
  and with no thread out it watches work of its own (a build, a deploy,
  the batch's gate) and is at work, unless the engine names a thread that
  blocks the batch: then it watches a batch that cannot go on, and stands
  still. Inside each tier, by title, so a row keeps its place
  between looks.
- **A row** is the master's title and its workspace, then its status in
  its own words, with that status's age ("4 min ago", `ageWords`) under
  the row's mark. A master at work whose host can say when its batch will
  be done says so under its workspace ("Done about 9:40 AM", then how late
  it is under that in muted words, "45 min late", `lateFact`, a board
  row's words; in a narrow page both go under the status; not one whose moment has passed with no new one; `PageRow.eta`
  from `finishOf`: never beside what landed, a failure or a thread that
  blocks it, and not for a host out of reach, whose time is from when it
  was last heard). With no
  status of its own it says its state's word (`stateWords`). A failure
  that shows and is not his to act on (a usage limit, or one he has seen)
  stands in the status's place. A finished one says what landed in one
  line, the two newest by name and the rest counted ("Landed Settings
  sheet, Pricing tiers and 7 more", `landedLine`), with when it finished;
  a batch that archived its threads at its end has no thread left to name
  and says the count ("Landed 6 threads"), and one that landed nothing
  says the master's own words only if it wrote them after the finish, else
  "Finished".
  A master with nothing for him is those two lines and nothing else: no
  count, no thread list, no bar.
- **Needs you**, under the row, is `needsOf` whole, in the menu bar item's
  order, one line each: what the master raised (`needs_you`, title then
  detail), its own question, each batch thread that waits on his answer
  ("Needs your answer"), an unseen failed step, its own unseen failed turn.
  The `asks` flag on a brief or thread includes questions and approvals
  from its live subagents. The host updates it even while the root runs.
  Each line has one press: it opens the master, or the batch thread that
  asks, on that thread's own host. A failed step's line is Run again and
  nothing else: it sends the master the board's own words (`runAgainWords`,
  master/boardModel.ts), leaves the page open, and once the word is sent
  marks that step's failure seen (`masters:ack` with `step`; a failed turn
  he has not looked at still calls him), so the line leaves and he never
  presses twice; it comes back only if the step fails again. Where his key
  may not send, or the master's host is out of reach, there is no Run
  again and the line opens the master; while this window's own link to
  that host is away it is held with the link's words. A batch thread that
  asks from a host out of reach says its one state's sentence ("The box is
  offline", "Mac mini is asleep") where its detail stood. A stopped or failed batch thread and a model's
  limit are not items here: the brief does not carry them, the master is
  told of both, and its board lists them.
- **A sub-master** (`MasterBrief.parent`, its meta's `masterId`) is no row
  of its own. Its work counts as its master's (a master at rest whose
  sub-master's batch runs is listed as working), and it shows under that
  master, one step in, only while it needs him, with its own lines. One
  under another shows under the top master. A master that asks is said
  once, as that master, never also as a thread of the batch it sits in, at
  any depth; a thread a batch says waits whose own brief asks nothing (the
  batch's record is older) stays a line of that batch. One whose master
  this side does not hold (an older host sends no `parent`) is a row of its
  own. A sub-master whose own host is out of reach, under a master in
  reach, says so on its own line.
- **A host out of reach** keeps its masters as last heard: the title
  muted, never by opacity, and its one state's sentence where the age
  stood ("The box is offline", "Mac mini is asleep").
- **The feed is the menu bar item's.** A window asks no host and opens no
  board for the page. The main process's `MastersWatch`
  (src/main/server/mastersWatch.ts, docs/agents/menu-bar-masters.md) already
  holds every linked host's briefs from one ask a link and the pushes that
  link carries; it now runs while either the menu bar item or a window
  holds it (`hold`, `drop`), so the page works with the setting off and on
  Windows. `MastersFeed` (src/main/server/mastersFeed.ts) gives a window
  the state whole when it joins (`masters:watch`, src/main/mastersIpc.ts)
  and again when it differs from what that window was last told, once a
  burst (250 ms): never for a change that moves nothing a window reads (a
  running step's log line), and a window that joined mid-burst is put right
  when the burst ends. The window keeps one subscription however many read
  it (lib/masters.ts: the page, the rail's mark), for as long as it lives:
  the watch holds a host's masters as last heard only while someone holds
  it, so a window that let go and came back would lose the rows of a host
  out of reach. Main lets go when the window closes. The rail's mark reads
  the shared rules alone (`anyNeeds`), which keeps the page's own rules out
  of the first paint; the page lays its rows over the state as it arrives,
  each minute, and at a needs-you item's expiry. It never polls and boots
  no harness. So the page lists the hosts the main process links to: this
  one, and each saved host whose key holds admin.
- **Why not the window's own sockets.** A socket that has asked for a
  board no longer hears the whole `batch` push for the masters it does not
  watch (server/index.ts, `asksBoards`), so a window cannot keep every
  master's needs current from what it already hears.
- **Loading and empty.** Until every host in reach has answered once
  (`MastersState.ready`) and no row is known, the list is bones drawn from
  sample rows; with none at work, one `Empty`, "No masters at work".
- **His press on a master** also tells the watch he has seen its failure
  (`masters:ack`, `MastersWatch.ack`), so the menu bar item's dot goes out
  too. The thread opens as a press in the menu bar item opens one
  (lib/trayOpen.ts).
- **The phone's page** (lane P1). `batch.masters` (read) is in the phone's
  contract (`MasterBrief`, `MasterBriefs` in scripts/gen-swift-contract.ts's
  `SUBSET`), and each phone socket asks its own host, a relayed one on its own lane;
  a host older than the read refuses it and its masters are not listed.
  Each host's last `out` is laid over the other hosts' masters as
  `reconcileThreads` does. The phone does not fold pushes: a socket that asked
  `batch.board` stops hearing the whole `batch` push for the masters it is
  not watching, so it asks `batch.masters` again when a socket opens, when
  the page opens, every 45 s while it shows, and a second after a burst of
  `sessions`, `batch`, `batch-delta`, `notes` or `session-removed` pushes
  while it shows. The rows are `pageRows`, ported word for word to
  ios/TempCodeClient's Rendering/MastersPage.swift; the account is
  docs/agents/ios-client.md "The Masters page".
- **Left open at the review's cap** (council, 2026-12-07: Opus 8, Sol
  7.5; the code review before it, Sol 9). A stopped master whose batch's
  gate still runs after its threads finished is not listed: the brief
  carries no running step, and the menu bar item says the same of it. The
  cure is the engine's own open-and-active word on the brief.
- **Proof.** src/shared/mastersPage.test.ts (the order, what a row says,
  the sub-master, the finished batch), src/shared/mastersMenu.test.ts
  (`needsOf`, `landedOf`, `parent`), src/main/server/mastersWatch.test.ts
  (the holders, the state, the brief's landings), mastersFeed.test.ts,
  lib/masters.dom.test.tsx, surfaces/MastersView.dom.test.tsx. Drawn at
  two, eight and twenty masters, the window at its least, a host out of
  reach, cut words, bones and empty: `bun run ui:preview
  src/renderer/src/surfaces/MastersView.preview.tsx#MastersStates --shot
  --fresh`. Not run against a live host: the rows a real batch gives are
  the menu bar item's, which its own proof covers.

## The sister

A master may have a sister: a second session tied to it by `sessions.sister_of` that answers his questions about the
batch from the board, the log and the batch's threads, and can do nothing to it. She is no thread of the batch: no
board row, no count, no settle report, no list. The master cannot see or reach her. [sister.md](sister.md).

## Ship steps on the project

Slice A6 of the model plan. A workspace project (docs/agents/work-projects.md, "Workspace projects on the job home")
holds the steps that run when a batch lands in it: the kinds a batch has (`land`, `gate`, `release`, `publish`,
`deploy`) and shell steps of his own, each a command line and a folder. He writes them once. Every master that lands
there runs them. A project with no steps is as before: the batch runs its own rules.

### Who writes them

`work.projects.setSteps {workspaceId, revision, projectId, steps}` on the job's home (`WorkspaceProjects.setSteps`,
src/main/server/work/projects/service.ts). It saves the whole list, in order, against the list revision he read. A
stale sheet writes nothing. It is his press alone:

- `OWNER_PRESSES` (localCaller.ts): a bare local socket (`tc-local`, a thread's shell), a socket that named a thread and
  a key without approve are refused at the door; an MCP key whatever it holds.
- `PROJECTS_CAPS` and ownCaps.ts: admin, so only his desktop's own key.
- host.ts `workspaceProjectRequest`: `mustBePerson(by, 'admin')`, and no thread (`fromThread`, `kind: 'model'`), no
  peer, no phone, no relayed call (`via`).
- `shipListProblem` (src/shared/work/workspaceProjects.ts): the batch's own `stepsProblem`. A shell step's folder is
  empty (the project's checkout), his path from the root, or a path inside the checkout with no `..`. Not from `~`.
  A built-in step takes no folder.

No model tool writes, changes or reorders a step. A master reads them by name: `batch_rules` with no field says whose
the steps are and names every other landed project's, each by its name and kind (`shipWords`, batch.ts). A command
he wrote may hold a token, so no thread is shown its words or its folder, and a project's step logs its name, not its
command line, since the log's tail reaches the master.

### How the engine reads them

`deps.ship(projectId)` (batch.ts) asks `registry.workspaceShip`, which A5's part sets on the job's home:
`shipOf` (work/projects/filing.ts). It finds the one workspace project a `projects` row files under through a live
link, the same match `filing` uses, and gives its steps when it is active and has some. The thread's session goes
with each read (the master's for its own project, the landing thread's for another), so a thread born from one job
(`linkFrom.projectSector`) is never given another job's steps, as for its rules. A revoked link, two matches,
a list that does not parse: no steps, never a guess. On a computer that is not the job's home there is no
`workspaceShip`, and every batch there runs its own rules, as before.

### The master's own project

`bindShip` puts his project's steps in the batch row when the batch is set or its end starts (`setRules`, `finish`,
`gate`). A read (`get`, `rules`) writes nothing: it shows his steps over the row (`shipView`). An end in flight (the
guard held, or one of its steps running) keeps the list it began with; its shell steps still read his at the spawn.
The first time his steps take a row, the list it held is kept as `priorSteps`, never run. `shipStepsProblem` (src/shared/contract-batch.ts) refuses any list that
is not his, step by step with `sameStep`: a thread's `batch_rules` and his own `batch.setRules` on the board alike (he
changes them on the project). A master still sets how the batch lands, what follows, the summary and a step's display
name. This holds for every master whose project has steps, Classic or marked, and for a Work master through the repo
its batch landed in (`homeOf`, "A master that carries a job").

### Every other project the batch landed in

`otherShips` runs in `thenPhase`, after the master's own steps and before the last word, so a restart's resume path
runs it too. `otherProjects` groups the landed threads here by their own project row's workspace project, skips the
master's own, takes each project once (the project row each thread landed in is kept at its landing, `landedIn`, so
a thread moved after it landed does not move its landing), and sorts by his project order (the catalog row's order). Each project's steps
run in that row's checkout, in order:

- `land` and each-landing steps are skipped: their threads landed themselves through `merge_branch`.
- `gate` and `release` run through `runStep` in that checkout on its branch (refused when it stands elsewhere). The
  release takes the app's own notes and never changes the version the master's own publish reads.
- `shell` runs through `runShell` with that project's steps.
- `publish` and `deploy` belong to the master's own project (one Mac publish, one box deploy). In another project they
  are red, with the reason.

A red step stops that project's later steps. The others go on. The master is told each red one and the end stops, as
for a red step of its own. All green, the report names them. The board's rows are `ship:<project>:<step>`, named
"<project> · <step>" (`row.shipSteps`), so the wire shape, Classic and the phone are unchanged. A project whose steps
all passed in this end is not run again after a restart.

### The wall on a shell step

`runShell` takes, for a master's own project with steps and for another project's step, the command and the folder
from the project's steps by the step's id, twice: before the step waits its turn in the host's queue, and again in
the queue's callback just before the spawn. Only the second answer starts anything, so a link a thread swaps in
while the step waits is refused, and a command he changed meanwhile runs as he now has it. It never takes them from the row, a thread's call, a
branch name, a title or a file. A step id that is not his is refused. `shipFolder` (src/main/server/shipFolder.ts)
resolves the folder: a path inside the checkout that climbs out, or that a link inside the checkout leads out of, is
refused, and so is a folder that is not there. The command starts in the folder's real path. Nothing is put into the
command line: no template, no variable of the thread's.

### What a step says to the master

A step's output reaches the master's `<batch-report>` through `stepOutput`: its last 4,000 bytes (`STEP_OUTPUT_MAX`),
with every tag broken (`sealed`, then any `<tag` as `&lt;tag`, in any case). No line a command prints can close the
report or open a `<user-steer>` or `<master-message>`. This covers a shell step's failure, another project's red step,
and `batch_gate`'s gate and release failures.

### batch_gate {project}

`batch_gate {project: "<name>"}` runs another landed project's gate, then its release, from its own steps, in its
own checkout, now (`projectGate`). The thread's `notes` are dropped: the release's notes are the app's. Naming the
master's own project, or a master whose project has steps, runs the batch's own gate and release with the app's
notes. A job's master that a thread started is refused twice, whatever it names: the bridge (`workBridgeRefusal`) and
the engine (`Batches.narrow`).

### A master that carries a job

His words, 2026-12-22: "The whole point is that they are just threads and they can do code and work things". A master
of a job (a Work thread, or a thread of the job in one of its repos) runs its batch as any master does, with one wall
kept: **a step is his**. The app runs a step with no approval, and this master reads mail and files strangers wrote.

- **His steps alone** (`jobBatchProblem`): he writes them on the project (`work.projects.setSteps`) or on the batch
  (`batch.setRules`), whoever started the master. Its `batch_rules` sets how the batch lands (all at once too), what
  follows and the summary. The list starts as the land step (`JOB_BATCH_RULES`). A step's own release notes are the
  app's: `batch_gate` drops the ones the master writes.
- **Whose master it is** (work/scope.ts `startedByHim`, `wholeMaster`): a root thread with no starter, no routine run
  and no other computer's start behind it, or one whose starter is itself a master he started. Such a master has
  `batch_gate`, `deploy_watch` and `move_thread`. One a helper, a routine or a thread this host cannot name started
  has none of the three (`NARROW_MASTER_NOTE` tells it); its steps run when its threads are done. The bridge hears it as
  `TEMP_CODE_WHOLE_MASTER`.
- **The checkout its steps run in** (`Batches.homeOf`, `stepsIn`): its project's; a master in the job's own folder has
  the one repo its batch landed in, landings of a master under it among them, by `landedIn` (every repo each thread landed in), a far landing's repository matched to this host's copy (`copyOf`).
  That project's ship steps are then the batch's (`bindShip`); once the batch lands in a second repo the list goes back
  to what it held (`shipOf`), and each project runs its own (`otherShips`). A gate, release, publish, deploy or
  folder-less command on the batch's own list then fails in words and runs nowhere.
- **Hold all, land once** holds the threads on this computer. One on another computer lands there: a master in no repo
  has no checkout to merge its branch in.
- **Moves.** `move_thread` sends `byTool: 'job'`, which an older computer refuses; `true` still moves no protected
  thread (`checkToolMove`). As `job` it moves only rows that carry a job, read on the computer that holds them: never one
  from before the job came with it, one in no job, or one of a withheld job (Purdue), which the batch could not take
  back. Both ends ask the job's home, as for his own move, and the thread rejoins the batch by `thread.adopt`.
  Both the move and an adoption ask first whether that computer checks a job (`threads.adoptJob`): an older one drops the
  job unread.
- **Not yet: `restart_elsewhere`** and `startAgainAfter`. The box keeps no copy of a job's thread (wipRefs.ts), a start
  from it makes a plain thread, and a job's thread lands only from its own `tc/link-<id>` branch. No job's master is
  listed the tool, and the rule is refused in words.

### Open

- **A project with no steps is no wall.** A master whose project has no steps (every project, until a steps screen
  exists), or a master on a computer that is not the job's home, keeps today's behaviour: its `batch_rules` may name
  a shell command, as before. The plan's line "run a command at a batch's end: wall after A1 and A6" is not true yet.
  It becomes true when a project with no steps runs land alone and the board says "no ship steps", which ships with
  the steps screen or the Review sheet's proposal (the master's ruling, 2026-12-19).
- **Shell steps run in the live checkout**, not a clean checkout of the commit the end judged (`gateTree`). An
  uncommitted file there (a `package.json` script, a Makefile, a thread's edit in progress) decides what his command
  does. This was already so for a master's own shell steps; it now reaches every landed project too.
- **A thread that landed on another computer** is not grouped under its project: its checkout is not here.
- **`batch.get` over a bare socket** still carries the bound rules, command words included, to any local reader
  (A1's read surface). The app's thread tools show names only; a thread's shell on the home can read the same words
  from the database, so taking them off the socket would be no wall until A3.

### Tests

`batchShip.test.ts` (the engine, on scratch git repos), `workspaceProjects.test.ts` "ship steps" (the store and the
callers), `localCaller.test.ts` (the door).

## The run plan card

Slice P2 of plans/r7-run-plan.md, look A ("Table of rounds") of
reports/r7-run-plan-card-looks.md. A master proposes a run plan with
`plan_threads`; the card shows it on the master's page and carries the
press that starts it where it waits for him. The host keeps the plan and decides what starts
(docs/agents/run-plan.md); the card reads and presses, nothing more.

- **Where.** A shared part of the master's page, so Classic and One Docket
  draw the same card: surfaces/threads/master/runPlan/. One Docket's page
  draws it in its slot under the board's head: OneApp binds `MasterPlanSlot`
  with `bindRunPlan`, and MasterView hands the slot the batch's facts
  (`PlanSlotContext`). Classic draws it at the head of the master's
  transcript, on the transcript's column (`withPlanHead`); a pane that did
  not split its chat gives it the composer's top edge instead. Classic
  imports nothing from oneDocket/.
- **What it reads.** `runPlan.get` on mount and on each new link session,
  again on a `run-plan` push that names another rev (usePlan.ts). The
  answer's `view` holds the host's states; a host that sends none leaves
  `readAlone` to read the same from the document. Beside it the window
  lays what it knows of the batch: the recipe and review bar of the
  master's standing rules (`effectiveOf`), the end steps, the computers'
  names (planModel.ts, pure, under test).
- **A plan that begins by itself** (run-plan.md "Beginning") arrives started and folded; Start is drawn only where
  it waits for him. One that waits for the batch above its master stands folded too: round one reads "With the batch above" (the answer's `begins`).
- **How it reads.** Columns Thread, Model, Review, Computer. A heading per
  round, with its count and when it starts: With Start, When round N is
  done, On your word; a plan of one round has no heading. A round of more
  than eight threads lists threads that run the same way (kind, model,
  review, computer) as one group row that opens. "At the end" in the foot
  names the end steps. Under 560px of its own width each row is two lines,
  the name over its facts as one sentence; a container query picks the
  shape, so the first paint is right.
- **The presses.** Start sends `runPlan.start` with the rev he saw and
  scope `all`; while several rounds wait for him, "Round 1 only" beside it
  sends `{round}`. Once all is approved, a later round that waits on his
  word offers "Start round N" (`runPlan.release`). After Start, a later
  round's start words open a menu of Start now and Hold (`runPlan.hold`);
  held, it reads On hold and offers Follow its rule. What the master added
  to a running round is listed under its counts until he presses; the
  host's one line of what waits (`waitLine`) rides in the card's facts and
  on its folded line. A row off his ways carries the host's note under its
  name (`notes`). A press holds every
  other until the host answers; a spinner takes the label's place. A plan
  that moved since he looked (`moved:`) is read again and the card says
  "The plan changed while you looked. Check it and press again." Any other
  refusal is said in the card in the host's words. A key that may not
  press sees Start held (`useMayPress`; the host's `hisPress` is the wall).
- **After Start.** A round that began is one line of counts (Needs you,
  Working, In review) and how many of its threads are done; its threads
  are the board's to show. A round that begins while the card is open
  lands its counts with `.step-land`. Once nothing waits for his press the
  card folds to one line (`PlanLine`); a press opens it, and a new thing
  to press opens it again.
- **Loading.** Most masters have no plan, so the card arrives with its
  answer and draws nothing while none is proposed. Where a plan is known
  to be there (`expected`), the card's bones are drawn from the 86-thread
  sample while the first read is out.
- **Left for later slices.** Every value is words here; slice P4 makes each
  the look's quiet picker, adds the card's menu and drag. Warnings are the
  host's words above the plan, read-only; slice P5 fills them and adds each
  one's fix. Slice P6 moves the folded line to the board's head.
- **In the transcript.** A `plan_threads` call reads "Proposed a plan",
  "Added 2 threads" or "Changed the plan" (surfaces/appTool.ts).
- **Pictures.** `bun run ui:preview src/renderer/src/surfaces/threads/master/runPlan/RunPlanCard.preview.tsx#RunPlanStates --shot`
  (and `#RunPlanNarrow`): each state on made-up plans of 3 and 86 threads.
