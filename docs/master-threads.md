# Master threads

A master thread starts, watches and steers a batch of root threads. This
is the long account: why the shapes are what they are, how the pieces fit,
what is on the wire, and what proves it. CLAUDE.md "Master threads" is the
short one.

## Why

The iOS build ran fifteen implementation threads at once from one chat
thread. It worked because the person talked to that chat, not because the
app knew it was special: an orchestration thread supervises only the
subagents it spawned, and the chat had no tools over the threads it had
started. Three things hurt:

- Every thread ran typecheck, vitest and the build because its preamble
  said so, and the rebase rule made it run them twice. Fifteen gates on
  one box is the load this feature exists to end.
- A thread over its parent's cap was refused and had to retry, so a
  starter that wanted fifteen rows had to babysit the count.
- Fable was approved for nobody, so a chat that wanted Fable for a child
  routed around the policy through `app_start_thread`, which did not check
  it.

The fix is a role, a queue, one gate per batch, and (wave 3, after a day
of use) rules the master sets and the app runs when the batch is done. A
running cap and a model policy on threads were tried in wave 1 and taken
out again: the cap only made a batch slower than its slowest thread, and
a thread is a person's choice whoever starts it. Wave 4 came from one
more day: a planner the master had started called `app_start_thread` for
its own build, and the build left the board, since only a master's own
starts carried the batch; the pin on the project row kept a project to
one master; the fixed five steps said nothing a Minecraft plugin's master
could use. So the batch follows the starter, the pin is on the thread,
and the steps are a list the master writes.

## The master is a role, not a type

A root thread is pinned as a master on its own row (`sessions.is_master`,
`SessionMeta.isMaster`). Any root thread can be it; in practice a chat;
several threads of one project may be, each with its own batch keyed by
its id (one master per release train, another for a side quest). The pin
is "Make master thread" / "Remove as master" on the thread's context menu
(the rail row and the tab) and the RPC `session.setMaster { sessionId,
master }` (operate, as any start or steer is: a key that can start
threads can make one a master; a subagent is refused). Clients hear it as the thread's
meta push. Master is shown as a type and stays the pin in the data (the
study of his use, .temp-code/reports/kUJ41M4con-7.md: of the 85 threads
he typed since November 84 were chats and 37 became masters, so the list
of types asked a question he had answered). New thread opens a chat draft
at once (chrome/NewThreadButton.tsx), and while the composer shows an
unsent code draft its draft row offers Chat | Master | Prototype, a 24px
segmented switch (Prototype is a type of its own,
docs/agents/prototype-threads.md), with every other type behind the one control after it
(chrome/DraftType.tsx; the pick lives on the project's draft record as
`master`, so it survives a reload until the send), and the first send
creates the thread with `session.create { master: true }` (operate, like
`session.setMaster`; only `permission: 'auto'` raises a create, to
approve, and a subagent is refused). The flag is set before the eager boot, so the first
spawn carries the master block and the batch tools with no pin notice.
A thread that exists is pinned from its menu; the phone's New thread
sheet has no such pick yet. The harness's prompt and tool set were built at its spawn, and
the harness boots eagerly at create, before any pin: pinned or unpinned
once booted with no turn running (a watching master unpinned idles first),
the thread loses its handle and its next send spawns a harness that knows
what it is (the master block in the prompt and the batch tools, or
neither); pinned while it boots, or pinned or unpinned mid-turn, it hears
the change in the conversation (`masterPinNotice`, into the live turn or
ahead of its next message), and a handle that sat through the change
mid-turn is put down at its next turn start (`pinMoved`), so that
turn's harness carries it; never while the thread's own background tasks
live on that process, which a fresh harness would take with it. V1's M4 saw a
master call an adopted thread
"not part of my batch": its prompt had never said what a batch thread
is. The master's tab reads one muted "Master" after its title;
nothing else in the rail marks it or its children. Until wave 4 the pin
was `projects.master_thread_id`, one per project; a database from then
copies that pin into the flag the first time `is_master` is added
(db.ts) and the column is ignored since (it stays: master only adds).

`isMasterSession(session)` reads the flag off the live row when the
registry knows the id, not off the object it was handed. Why: the harness
boots eagerly at `create`, before a person pins the thread, and the tool
closures the driver builds hold that first meta; the batch tools are
attached at spawn (after the driver's own awaits) and the supervision
tools check the caller on every call, so a thread pinned a moment after
it was made still gets `batch_rules` and still supervises its batch. A
thread pinned mid-turn gets the tools whole at its next turn start (a
handle that sat through a pin is put down then); a chat that may pin
itself lists them deferred from its spawn ("A chat pins itself" below).

A master is an orchestrator under the one rule that still asks, the
subagent model policy: `policyRoleOf(session, master)` in
src/shared/rules.ts answers `'orchestrator'` for an orchestration thread,
an orchestrator agent, a master, or an implementation thread in a master's
batch (`masterId` set: it took the retired orchestration thread's place,
and Fable was the one thing that type gave), and `policyRole(session)` in
orchestration.ts reads the flag, so a master may `spawn_agent` Fable
where a chat may not. Its prompt carries `MASTER_MECHANICS` through
`mechanicsFor` (a Codex or Muse master reads it in its first message, and a
pin after that rides the conversation ahead of its next message: those
harnesses resume their own session and never read a prompt again).

### A chat pins itself

Since November no plain chat started a root thread: every chat that
started threads was a master, pinned by hand, and 15 of 51 masters acted
as one from their first message. So the first `app_start_thread` from a
chat sets the pin (`SessionRegistry.selfPin`, called in
`startThreadAs` before the create, so the new thread carries the chat's
id and its settles reach it; the row is pinned at once, the chat is told
only when a start went through (`started`), and the starts of one turn
share the pin: it is taken back only when every one of them failed and
the chat has no batch thread (`refused`; a thread made that failed its
first turn keeps the chat a master and tells it), so a refused start
leaves a chat a chat). `chatPinsItself` (orchestration.ts) is the
rule: a root chat that is no master and in no batch, and is a code chat
with a project or a Work chat. A Work chat joined the rule on 2026-12-19:
on his data one Work chat had started 57 root threads that no master held.
It is a Work master as he makes one, under its birth fence, with a job's
master's batch tools and the land step until he writes more, so its pin runs
nothing in a repo; with a project or none, in a job or in Work Chats. At its pin it
takes in the Work threads of its own job that it started before
(docs/agents/master-threads.md "A Work chat's earlier starts"). Left
out: a chat of a job in one of its repos that a thread, a routine or another
computer started (one he started pins itself); a chat that is
itself a batch thread (the batch follows the starter, so its starts stay
in the batch above it); a code chat with no project (a batch runs its
steps on one); a chat asked to
start a master (`master: true`: it hands the batch to that master and
stays a chat, or the new master would be born a sub-master that lands
only); a start across a workspace link. The pin lands mid-turn, so the
chat hears `<master-pinned>` in that turn, saying it started a thread and
is a master for it, with `MASTER_MECHANICS` and a line that steps are
for threads that will land code. Two things make the pinned
turn work. Its tool set was fixed at spawn, so every chat that may pin
itself lists its batch tools deferred behind tool search
(`batchToolsFor`; names in its prompt, no descriptions). A code chat
lists `batch_rules`, `batch_gate`, `deploy_watch`, `adopt_thread`,
`archive_threads`, `restart_elsewhere`, `move_thread` and `needs_you`. A
Work chat he started lists all but `restart_elsewhere`; one a thread
started lists `batch_rules`, `adopt_thread`, `archive_threads` and
`needs_you` (docs/agents/master-threads.md "A master that carries a job").
A chat he unpinned (`master-declined:<id>`) lists none (`mayPinItself`):
every call would refuse. The notice
tells a Claude chat how to load them, and each call checks the pin as
before. And its next turn starts on a fresh harness (`pinMoved`),
whose prompt carries the master block and whose batch tools are listed
whole. Codex and Muse list every tool through the bridge, so they hear
the notice alone; the bridge lists a chat that may pin itself the same
tools but `needs_you`, which it lists to a master. "Remove as master" stays his: the unpin is remembered
(`master-declined:<id>`, gone with the thread), and that chat does not
pin itself at its next start; his own pin clears it. It starts with the
steps any master has (land, gate, release), one default for every top
master. But steps nobody wrote do not run on a batch that cannot land:
while the rules are the ones the row started with (`StoredBatch.stated`
is false until `batch_rules` or `batch.setRules`), no thread of the batch
lands a branch and the row holds no landing of its own or from below (a
landed thread archived since still counts), the end skips every step
after land as "nothing landed" and reports done. So a chat that asks for
one research thread never gates or releases the project on its way out.
Steps a master or the person wrote run as written, as they always did.

### The master edits until a thread is live

A master was denied Edit, MultiEdit, Write and NotebookEdit at its spawn,
yet 13 of 51 masters committed code through the shell: the small fix
between batches is real work. With the pin automatic, a chat would lose
its editing tools by starting a research thread. So the rule now is that
a master keeps them until its batch has a live thread. The tool set
cannot change mid-turn, and a chat becomes a master mid-turn, so the
driver denies nothing at spawn and asks at each editing call
(`masterEditRefusal`, a PreToolUse hook, which fires in every permission
mode): refused while a batch thread is queued, starting, running,
waiting, watching or paused (`Batches.liveChild`, threads on other hosts
too; a sub-master whose own batch is open or stopped on a red step
counts, whatever its status), with the thread named and the way to send it
the change; allowed when none is, so the tools come back when the batch is quiet with no
respawn. The row is read live, so a harness spawned before the pin is
held to the rule the moment the thread is a master. The shell is not
held: nothing could tell an edit from a build. An old orchestration
thread without self-edit still loses the tools at spawn, by its conduct
rule.

### Sub-masters

He asked whether masters could start masters, to make master "just a
type of thread". They could already (the next paragraph); what was
missing is that a master inside a batch behaved as a top one, and would
gate and release the project from the middle of someone else's batch. A
sub-master is a master with a `masterId` (`isSubMaster`). Its batch row
starts with land alone (`SUB_MASTER_BATCH_RULES`, chosen by
`startingRulesFor` when the row is first made; a top master's stays land,
gate, release), and its prompt adds `SUB_MASTER_MECHANICS`: the batch
above runs the gate and the release once, and it writes such a step only
when its master tells it to. That is a default and a sentence, not a
refusal: `batch_rules` still takes whatever it is given, so its master
says so in words. To the batch above it is one batch thread: its settles
wake that master (running to watching says what it watches), it shows in
`list_agents` and on the board with its status, and it is done there only
when its own batch has closed and no step that stops its end is red
(`subOpen`: one he stopped idles over an open batch, and one whose merge
failed is idle with a failed land step; the end above must run on
neither; a red each-landing step is a report and holds nothing). A landing in its
batch records in its own row, and every batch above in the same project
keeps it too (`landedBelow` writes `StoredBatch.below`, the landing
thread's id to its subjects): the end steps above reopen, since the
project head moved for them, the release notes above carry the subjects
even after the sub-master is archived, and an early `batch_gate` above
counts it as a landing once it is in this checkout (one pushed on another
host reaches it at that batch's own end). A sub-master or a thread of
another project keeps its landings to itself: a batch gates and releases
its own checkout. A landing that arrives while a batch's end or early
gate runs arms the row and finds the review shut, so the end of that run
looks again; what the end merges itself (the held branches) arms nothing,
and a branch held from outside it still does. What the
top board draws for the row is lane M4's.

A thread can start a master as well: `app_start_thread { master: true }`
passes `master: true` to the same create, so the new thread is pinned
before its first spawn. The owner asked for it after a Work thread told
"start a master thread to run this" could only refuse. Each rule is a rule
that already held, so the start adds no new reach: the places a thread may
start a thread (its own workspace, across a workspace link, never another
host for a master, since `thread.start` carries no pin: `MASTER_HERE_ONLY`),
the types the start allows (he pins any root thread by hand), the batch by
the starter (`batchMembershipOf`: a master's master is its batch thread, a
plain thread's in no batch unless that thread is in one), the tools by the
row (a master that carries a job has `batch_rules`, and `batch_gate`,
`deploy_watch` and `move_thread` (at rest, or a watching one with `endJobs`) where he started it; only the person
writes its steps: agents/master-threads.md "A master that carries a job"), the scope of the batch (`batchMayHold`). A master may start masters because he can nest them by
hand; the running cap and the queue bound how many run, and one started
by a master is a sub-master ("Sub-masters" above). On another host it is
still refused (`MASTER_HERE_ONLY`), and the tool's `master` text says
"This host only". No tool pins or
unpins a thread that exists: that stays `session.setMaster`, his alone.
The tool's own words tell a model what a master is for, so it asks for
one only when the work needs a batch.

### A successor master

He never reuses a master across releases. All seven game-update masters
opened with "read the previous Update N master", Update 39's brief
repeated Update 38's spawn rules word for word, and "Stability and Bug
Fixes" was replaced one minute after its third compaction with the same
2,858-character list pasted in. "New master from this…" on a master's
thread menu, rail row and tab starts the next one without that typing
(src/main/server/masterSuccessor.ts; the dialog in docs/LAYOUT.md
"Master").

- **What it carries.** The old master's standing rules (`ThreadRules.standing`
  copied to the new row), its batch steps when someone wrote them
  (`StoredBatch.stated`: defaults nobody wrote carry nothing), its notes as
  the seed (a `thread:` attachment on the first message, whose digest holds
  `## Notes`), and its folder. Each update master lives in a worktree
  project named for its release ("Update 39", `~/.temp-code/worktrees/update-39`),
  so the next is offered by `nextName` (the last number plus one): a new
  worktree project in the same workspace. A master in a checkout project
  has no folder to follow and runs where it did. The title is the next
  name too, or the old title with " 2" (`nextTitle`, both ways in). A
  worktree project of that name already in the workspace is used, never a
  second one.
- **What the new master reads first.** Its first message's stamp ends with
  `## The master before you` (`successorBlock`, built at that message by
  `successorAtFirst` from the pick kept under `successor:<id>`): the old title and
  id, the absolute path of its transcript with its last report as the
  `## Outcome` at the top and `app_read_thread <id>` as the way in by id
  (the file is named for the title the mirror last saw), the standing rules
  it carried in one line with his own lines quoted (the master reads no
  rules block of its own), and what became of the old master. A stamp that is this block alone
  opens with its own heading (`ownHeaded`), as the standing rules do.
- **The old master.** It is archived once the new one's first message is
  stored, when its batch has closed (`Batches.open` false) and it has no
  work (a turn running, waiting, queued or paused, or background work it
  is watching). Else it stays, and the block says it is still running and
  to leave its threads to it. A master that starts its own successor
  through the tool hands over: the turn that asked is not counted, and it
  is archived when that turn ends idle with nothing waiting after it (a
  queued message, a parked report, a pass) and its batch still closed
  (`successor-handover:<id>`, spent at that settle whatever it is). A create that is
  never sent archives nothing; the seed rides that first message too, on
  every start path.
- **The new master's place.** It joins no batch of whoever started it: a
  successor takes the old one's place, in the batch above when the old one
  was a sub-master, else in none.
- **Two ways in.** The window: `session.successorPlan { sessionId }` (read)
  fills the dialog; Continue opens a master draft whose first send is
  `session.create { master, successor: { fromId, rules?, steps?, notes?, folder? } }`
  (a carry left out is on; the dialog sends `false` for one it did not
  offer); the draft is its own (`<project key>#successor:<old id>`, on the
  old master's host), so his unsent words for the project stay where they
  were. A thread: `app_start_thread { master: true, from: <masterId> }`
  carries all of it and takes the next folder; `from` without `master`,
  with `workspaceId`, on another host, from a Work thread to a code master
  or back, or naming a thread that is not a master is refused in words. A
  master a job's thread started across a link is refused both ways: its
  successor starts from the job.

Why not a new thread type? An orchestration thread is one run: its
children are subagents, its view the fleet board, archived when done. A
master lives as long as the project and its children are proper threads.
The mechanics are the same tools; only the scope differs.

## The children are root threads

A batch thread is a root thread of any type, model, effort, context window
and host that carries the master's id (`sessions.master_id`,
`SessionMeta.masterId`, `session.create { masterId }`) and, when it must
wait for a sibling, that sibling's id (`after_id`, `after`). They are not
subagents: a subagent has a `parentId`, folds under its parent in the rail
and reads its notes through the parent's digest. A batch thread has its
own row (housed under the master's in the rail, one step in like a
subagent's: `batchHome` in lib/workspaceSessions.ts; a plan whose build
has started takes no row, the build is the row), its own view and its own
notes, and outlives the master's turn. What the master gets is supervision by id:
`supervisedBy(caller, session)` is the one check every supervision tool
runs, and it admits the caller's subagents plus, for a project's master,
every root thread on this host that carries its id. The refusal reads "is
not a subagent or batch thread of this session".

**The batch follows the starter.** `batchMembershipOf(starter)`
(orchestration.ts) is the one rule: a thread a master starts carries the
master's id; a thread a batch root starts inherits that root's
`masterId`, unless that batch is gone (`batchGone`: its master archived, or
no longer a master); a thread anyone else starts carries none. A gone
batch holds no landing: a thread that still names it lands as his own, and
its receipt records nothing on the former batch (no reopened row, no
each-landing command). `startedBy` stays
the caller in every case. It runs in `app_start_thread` (with `after`
when the thread is in a batch), in the cross-host `thread.start`
(`crossHostAgents.startThread` puts `masterId` in the args and the other
host stamps it with the caller as `startedBy`; the ids are the caller's
host's, so that host reports to neither and the caller's host supervises;
the asking side indexes the thread under the master, so the engine there
counts it, docs/box.md "A master's batch across hosts"), and in
`SessionRegistry.create` whenever `startedBy` names a thread and the
caller gave no `masterId`, which is what `session.create` from a thread
and the plan flow's auto-started build go through (planFlow.ts also
passes the plan's `masterId`, `after` and `startedBy` explicitly). Every
one of these starts with its first message in the same step
(`SessionRegistry.startWith`, which calls `create`): the brief is the
thread's first row, or the thread is removed and the caller hears why, so
the board never holds a titled child with no rows. A host that exits between
the row and the brief removes the thread at its next boot: the thread is
owed its brief (`oweBrief`) until the brief is on disk or the row is gone,
so a boot cut again mid-delete leaves it owed for the boot after. A
window's folded step that fails before the brief keeps its thread for him
to retry, and owes it nothing, so a restart keeps it too. A prototype's
build whose brief Looks keeps to send at boot (`PENDING_BUILD`,
`finishBuilds`) is left to that brief: boot awaits the gateway between the
two, so the delete could otherwise remove a build its brief was reaching. From
the board, + (Add thread) opens the add sheet (type, every one with Chat
first, model, effort, context, host, after, brief) and passes `masterId` and `startedBy` = the master
itself, on whichever linked host was picked. Why the starter and not
the project: the case that broke was a planner the master had started
calling `app_start_thread` for its build (hand-off `how: manual`); the
build had `startedBy` = the plan and no `masterId`, left the board, and
its settles went to the plan alone. `list_agents` marks each row
`subagent` or `thread`; a batch row carries its type, model, effort, host
and status.

**Adopt and archive.** `batch.adopt { masterId, sessionIds }` (operate)
brings existing unarchived root threads of this host into the batch:
each takes the master's id and, when it had none, the master as
`startedBy` (`registry.setBatchMembership`), the master gets the `batch`
push and hears the thread's next settle. Refused, each with its reason:
the master itself, another master, a subagent, an archived thread, a
thread of another batch, an unknown id. The master does the same with the
`adopt_thread { threadId }` tool (codex over the bridge as
`app.adoptThread`). `batch.archive { masterId, which }`
(operate) archives the batch's children and leaves the master: `done` is
the done ones (done, or idle on a completed turn with no failure; the ids
`BatchState.done` lists, which the board's Archive done count reads), `all` is every one: the
queued ones leave first (stopping a sibling meets their `after`, and the
scheduler started them before their archive came), then the live ones
stop, then the rest archive; all of it through the fleet's own
`session.batch` (sessionBatch.ts, four at a time). A batch archive never
deletes anything (I R15, 2026-12-08): an older client's `removeResources`
is ignored, and the relay drops it (remote/relay.ts). The master does the same with `archive_threads` (below).

**Stopping, archiving and deleting a batch thread.** The rule: the person
may stop, archive or delete any batch thread; the master may stop and
archive its batch threads and never delete one. Deleting is irreversible
and the transcript goes with it, so it stays a person's act, from the
board's row menu, the rail or the strip; an archived thread can be
restored. The master's prompt (`MASTER_MECHANICS`) says so, and
`archive_threads`' description says it cannot delete: asked to delete, it
archives and tells the person.

- Stop. The master's `interrupt_agent` on a batch thread stops it with its
  own subagents (`registry.stopSubtree`): a subagent left running reports
  back and wakes the thread it was stopped for. On a queued thread it
  takes it out of the queue unstarted, archived (`INTERRUPT_WORDS` are its
  answers). The person's Stop is `session.interrupt`: from the strip the
  visible root's whole run, from a menu `subtree: true`, the thread and
  what it started, so Stop on a subagent line under a board row stops that
  subagent and leaves the batch thread working. Every tree stop also
  takes queued members out of the queue (`stopTree` reaches `queued`
  rows), so nothing of a stopped or archived tree starts later; the
  subagents a tree stop ended report to no one (`quietSettles`), and the
  settle that ends a stopped turn leaves the reports parked for the
  thread's next turn instead of starting one (`stoppedSettle`).
- Archive. `archive_threads { which: 'done' | 'all' }` or `{ threadIds }`
  (master only; codex over the bridge as `app.archiveThreads`;
  `Batches.archiveTool`): the done ones, all, or the named batch threads,
  here or `<host>:<id>` on another host, each archived as the person's
  Archive does (a running one stopped first). The answer names what it
  archived, what failed with why, and what it refused (not in the batch,
  a subagent, already archived). A batch blocked on a thread tells the
  master to fix it or take it out with `archive_threads`.
- Delete. The person's Delete confirms naming the thread; a thread at
  work reads "It stops first, and its transcript is gone for good."
  (`deleteBody` in chrome/DeleteThreadDialog.tsx, in the dialogs chunk),
  and the host stops the tree before the rows go. The board drops the row
  the moment its host says `session-removed`, though the batch's list
  still names it: `useBoardLayout` remembers a listed child the store
  held and no longer holds, and `boardLayout` never stands one back up
  from the list; the host re-pushes the batch's state when a removed id
  was in it.
- Refusals. A supervision tool refused says why and what to do
  (`refusedAgent`): a thread on another host goes by `<host>:<id>`, a
  subagent of a batch thread is that thread's to stop, a thread of
  another master's batch or one in no batch (adopt_thread brings it in).
  A master acts on every far batch thread, whoever started it (a plan
  child's build started on the Mac is filed under the plan child and found
  through the batch index). On the person's side nothing fails in silence:
  a menu pick, the rail's and the strip's Delete and Archive, Remove from
  queue (a `session.batch` answer with a failed id) and the title bar's
  Archive done or all say what failed, the thread and the host's reason
  (lib/threadActionFailure.ts, loaded on first use through
  lib/threadActionToast.ts: a toast "Couldn't delete it" over
  "<thread>: <why>", or the archive dialog's error line), and a refused
  delete leaves the row where it was.

**Settles.** A thread settling (idle, error or waiting, never a pause)
reports to everyone in `settleTargets`, once each: its parent, else its
master (`settleTarget`), and the thread that started it (`startedBy`)
when that is someone else. So a build the master started reports to the
master once; a build the plan started reports to the master (it is in
the batch) and to the plan (it started it), each once; a thread a plain
chat started reports to the chat. `notifyParentOfSettle` writes the
`<subagent-report>` that names the thread, its status and its last
words, and for a waiting thread the question with its `requestId`, so
the master answers it with `answer_agent`; a target that is archived or
gone hears nothing. A `wait_for_agent` in flight takes the settle instead
of a report. A plan child's plan-complete report (planFlow.ts, to its
starter) is its one report, not two. Two threads naming each other as
master wake neither. Children on other hosts are not supervised yet.

**What does not wake a master (2026-12-07).** Two things woke masters for
nothing, in every batch, many times a day.

- *A thread's own wake that ends still watching.* A batch thread whose
  turn ends behind its own background command settles `watching`; each
  time the command's end or a reminder woke it and it went back to
  waiting, its master was woken with the same reply plus a line. Now a
  root thread that ends a turn `watching`, when nobody (he, its master,
  another thread) has written to it since its listeners last heard from
  it, is a quiet settle (`quietWatchSettle`, quietWakes.ts;
  `writtenSince` in sessions.ts, set by `send` and `queueAdd` for a
  message that is not the app's own, cleared by a settle that is told;
  unset since a restart reads as written, so the first settle after one
  tells). Its report is still written, and parked for the listener with
  no wake (`deliverAgentReport { hold }`, the report's `held`): it rides
  the listener's next turn, whatever starts it (another thread's report,
  a `<batch-report>`, his own message, which carries it ahead of his
  words), and it keeps no idle master's harness or watch
  (`reportsDue`). Still a wake: the first watching settle after someone
  wrote to the thread (its brief taken up, the answer to an order),
  every settle that is not `watching`, every settle of a subagent
  (its parent may sleep on the reply), and a prototype showing looks.
  The hold is decided for the settle being reported, never carried: the
  quiet watch's bit (`quietWatches`) ends as soon as the thread leaves
  that watch, so a `watching` → `waiting`, `error` or `stopped` with no
  turn between, and the turn after it, wake as any settle does
  (sessions-watch-settle.test.ts). A quiet report that takes the place of
  a due one still parked for the same agent stays due: the wake the older
  one was owed is kept. If the watch ends with no turn (its preview
  killed: `watching` to `idle`), the listeners hear that end, since the
  settle before it woke nobody; after a settle they did hear, that move
  adds nothing, as before. A thread on another host already told its
  owner nothing on `watching` (crossHostThreads.ts `unsettled`).
- *A reply already read.* A child that settled while its parent was
  mid-turn parked a report for the turn's end; if the parent then read
  the same settle through `wait_for_agent` or `check_agent`, the turn's
  end woke it again with "old replies I had already collected". A
  settle report is now marked (`AgentReport.settle`): the tools drop
  the parked one for the agent they have just answered for
  (`collected` in orchestration.ts, `dropSettleReports`), and a newer
  settle of one agent takes the place of the one still parked, so a
  reader gets one report an agent, the newest. An agent on another host
  counts the same way only when its host answered its settle: a
  `check_agent` the host answered live in a settled state, or a wait whose
  answer is the settle (`RemoteWaitReport.settled`); a timeout, a lost
  link's last-seen state or a wait another agent ended carries no reply,
  and the parked report stays. Such a read drops only the settles its host
  had read by then: a far settle report keeps its host's read time
  (`AgentReport.settledAt`, from `crossHost.settled`'s `at`), the far
  answer says when it read (`ThreadWaitResult.at`, a check's `at`), and a
  settle read after it (a follow-up he sent while a group wait went on)
  stays parked. A report that carries a give-up (`gaveUp`) is never
  dropped by a read, which does not repeat its reason, and an older host's
  answer with no time drops nothing (sessions-watch-settle.test.ts). A landing's
  report, a plan's and Work's notice are not settles and are never dropped.

Proof: sessions-watch-settle.test.ts.

## The queue: `after` alone

A thread whose `after` sibling has not finished is created `queued` and
started later, never refused. That is the one reason to queue; wave 1's
running cap (`threads.maxRunning`, four by default) is gone with its RPCs
and its Settings field. Why: a cap made a batch wait on slots the box did
not need freed, since the load the feature exists to end was the gates,
not the harnesses, and the gate now runs once. A person who wants fewer
threads at once starts fewer.

`ThreadScheduler` (src/main/server/scheduler.ts) owns the decision.
`after` is met when the sibling is `done`, or `idle` after at least one
turn, or archived or deleted; a sibling that errored, stopped or paused
keeps the waiter queued and its line says so. Only a request that opted in
queues: `session.create { queue: true }`, or any thread with a `masterId`;
a person's own new thread starts at once. The decision is `admit` on the
FIRST message in `SessionRegistry.send`, which every start path ends in:
the user row and its preamble stamp land exactly as a held-back boot
stores them, the status goes `queued`, and the message waits at the front
of the thread's queue. `startQueued` (the scheduler when the sibling
settles; `session.start { sessionId }` from the strip's "Start now", past
`after`) sends it through the same path, `queued` → `starting`; after a
restart the first user row is the message. `tick` runs oldest-first on
every meta change and removal, and after boot only once the BootResumer
is done (`holdForBoot`).

A queued root's `activity` reads "Queued  waiting for <sibling>"
("(errored)", "(stopped)" or "(paused)" appended), pushed only when it
changes. The rail draws a still gray dot, the tab edge "Queued" with that
line as its tooltip, the working strip the line with "Start now". The
fleet switches' Stop and Archive done take a queued root as "remove from
the queue" and archive it (lib/threadBatch.ts), and so does a Stop that
reaches a queued thread any other way (`interrupt_agent`, `thread.interrupt`
from another host, a tree stop): it never starts; Pause and Resume leave it.
The boot resumer and the liveness sweep never touch it.

## The policy is for subagents

The model policy's `approved` is `true`, `'orchestrators'` or `false`
(src/shared/rules.ts). `modelApproved(rules, provider, model, role)` lets
an `'orchestrators'` model through only for an `'orchestrator'` role.
Settings → Subagents' Who may start it reads Everyone / Lead threads only /
Off. Fable (`claude-fable-5-2`, `claude-fable-5-1`, `claude-fable-5`) defaults to orchestrators
only in `DEFAULT_RULES.models`; a saved rules object replaces the whole
map, so a database with its own entries keeps them.

Only `spawn_agent` (`resolveSpawnSpecs`) checks it, with the caller's
role. A thread is a person's choice whoever starts it: `app_start_thread`
(`appStartThread`), the cross-host `thread.start` that goes through it,
`session.create`, a plan → build hand-off and the phone's New thread check
the catalog alone: the model exists for some provider (a gpt model asked
for under provider "claude" routes to codex; only a model no provider
serves is refused), the effort is on the model's ladder (else refused,
never clamped), `context1m` only where offered. Wave 1 had the policy on
`app_start_thread` too, so a chat was refused Fable for a thread it could
start by hand from the composer; that asymmetry is what went. The refusal
`spawn_agent` gives for an orchestrators-only model names the model and
the role and points at `app_start_thread`: "may not spawn it as a
subagent. Pick an approved model, or start the work as a thread with
app_start_thread (threads follow no model policy), or ask the user for a
master thread"; `spawnableModels(rules, role)` marks the
rows "(orchestrators only)" for a `thread` caller with the same note.

## The gate out of the children

Every thread lands through the `merge_branch` app tool (mergeReview.ts):
the optional review, then the gate, then the fast-forward and push. The
gate step depends on who calls (`MergeReviews.stepFor`): a batch child (a
session with `masterId`) runs `bun run typecheck` alone; a thread outside
any batch runs `bun scripts/gate.ts --tier commit --since <merge-base>`,
the commit tier its preamble used to make it run itself. Both run in the
app's own checkout of the commit that lands (`treeAt`, since 2026-12-06;
docs/agents/review-before-merge.md), not in the branch's worktree, and on
the `GateQueue` line of that repo (src/main/server/gateQueue.ts: FIFO, one
run at a time per line, a waiter told its place). Since 2026-12-08 there
is one line per repo (`lineOf`, the repo's git dir), so a landing never
waits behind another repo's.

**A batch's gate and its release are one turn at the queue (2026-12-07).**
The two were two turns, so a landing queued behind the gate went in
between them; the release then found a head the gate had not judged and,
rightly, tagged nothing, and with landings every few minutes batch_gate
passed four times in an evening and released nothing. A gate that a
release directly follows now keeps its turn when it ends (`Kept`, `keep` and
`follow` on `GateQueue.run`): the release goes next whoever waits, and a
landing waits behind both ("Waiting to merge behind a release",
`BoardWait.behind`, `GateQueue.behind`). So the commit judged is the
commit tagged. The turn is let go at once when no release follows (the
gate failed, `release: false`, the end deferred), and by itself after
`KEEP_MS` if its follower never comes. The refusal stays for what moves the
branch from outside the queue (a push from another host taken in, a commit
made by hand): then the gate goes again on the new head by itself, twice at
most (`MOVED_ROUNDS`), in batch_gate and at the batch's end, before the
master is told; a commit made on the branch while the gate ran sends it
round the same way, and a gate whose head cannot be read judges nothing. A
list that writes a step between the gate and its release gives the turn up
(that step is never run a second time, so a moved head is reported as
before). A landing between the land step and the gate, or right after an
all-at-once landing, is no hole: the gate reads the head at its own turn
and judges whatever is there. A branch another host held, and the plain
merge the end falls back to, take a turn of their own at the queue, so no
batch's end moves the checkout under another batch's gate or release. A
held branch, of this host or another, can be withdrawn (his Stop, its
thread taken out) until that turn comes: the end reads its hold again then. The
end waits for a thread's landing that is still out before it calls the
batch done, and looks again after it archived (one that lands arms the
next cycle). From its first write, the end has one saved phase
(`StoredBatch.phase`), written in one statement at each change: its steps
running; after a deploy that passed, the steps after it and the last word are owed; once
every step has passed, the last word is owed, written with the last outcome
the automatic end accepts (and a release's version and the commit it pushed)
in one write, whatever stood before. The code that decides whether a step goes
round decides that: a gate whose branch gained a commit while it ran, sent
round, goes back to pending and owes nothing; a list that ends at the land
step owes the word with the land step's pass. One completion check decides the last word, from every door:
the steps' own end, a thread's settle, the host watch, and boot, which goes
straight to it when the row owes the last word. While the steps run, the
phase is the run's record, written with each outcome the run accepts: the
run's id, the next step it owes, what it decided at its start (no thread
lands, so the built-in gate and release skip), and each accepted step's
words for its report. Boot resumes a run from that record alone, at the step
it owes, and never reads the step rows to decide what to run: they are for
show, and may hold an earlier run's or a batch_gate's results. A release
still owed after its gate was accepted is bound to a gate run in this
process: that gate alone runs again, and the run goes on at the step it owes,
with nothing between them run twice. Every armed batch is looked at once at
boot, with its far hosts read afresh. A row master saved before the record
resumes from its after-deploy mark (`afterDeploy`), from the deploy. A red step of the end's own, the deploy's follower among
them, ends the phase. The check judges every known thread
by the rule the end starts with (`memberDone`), before the last word and
again after the archive's waits: one here at work again (a follow-up during
the release), one on a current host that is not done there (at work,
landing, owed a resume, or idle after a failed turn: its host's read says
`failed`, and its at-rest archive refuses it too; or idle with none of its
turns completed, after its brief arrived: its host's read says `kickoff`
and `briefIn`, with `stopped` when his Stop ended it, and it blocks as such
a thread here does, "was stopped" or "ended its turn without completing";
the at-rest archive there refuses it too; a prototype's stop is its own
business on every host, and it is never archived by the batch; an older
host says nothing of it), one on any host that cannot be read, or one whose
archive at rest its host refuses because it began work after that read
holds the word. An older host's thread is left only when a read answered it
idle or done. A thread here brings the check back with its settle, the host
watch a far one each minute, with the queue free; the done report gives no
count of what was archived. The check carries each thread's one reason to the land
step's log and to the master's report, told once per reason, in one wording
whatever it is (a thread that failed or was stopped, a host out of reach, an
archive its host did not take, a timeout among them): the steps have run
(naming those that passed), and the last word waits until the batch's
remaining threads are done; the way out stays (archive_threads, putting the
thread right, or the archive tried again at the next look). A thread at work
or landing is no news. The threads here are judged first: while one holds
the word, no other host is read, and the row is written only when the
reason changed. A host out of reach
is told only when the read before also found that same host out of reach,
each host on its own (the board's one block is for show): the first failed
read after a restart of this host (the batch's own deploy of it among them)
is logged, not told, and two hosts down are each told at their second read. A stall report in
that phase says the same first. While a phase stands the batch is open
(`open()`, so `unfinished()`): the master stays watching, and a successor
neither archives it nor calls its batch closed. A row master saved before
the phase carries its mark (`afterDeploy`), read into it at load. The end owns its phase: only a red step of
the automatic end clears it. A batch_gate the master runs while the last word
waits writes the gate and release rows with its own result, and touches
neither the phase nor what the end's steps did, which the phase keeps for
its report (`line`, `ran`). Lost to a restart, that batch_gate run is told
as lost, and boot still goes to the completion check. A thread on an
older host is left, as before, and the report says so. A publish ships the commit its release named as pushed
(`StoredBatch.released`; a release that names none, from an older script,
stops the publish, which says so, and no commit is read from the branch in
its place): a landing that waited behind
the release and moved the branch since sends the gate and the release
round again first, so nothing is published that no gate judged; a deploy of
the branch does the same. They take that round only when the release directly
follows its gate and no step is written between the release and them, so a
round never runs a step twice; otherwise the publish or deploy stops and
says which step is in the way. An each-landing step waits
its turn behind a release like anything else. A push that reaches origin
alone from another host between the gate and the release's own push is the
release script's: release.ts fetches origin's branch (no tags) right before
its bump and stops with nothing released when the fetched commit is one the
checkout lacks, moves the branch and makes the tag in one ref transaction (a
release-N already here refuses both), pushes
the branch and the tag in one atomic push, and takes its own bump and tag back
when that push is refused. The release step then fails in those words; no
round is taken for it. The call does not
hold the child's turn through all that: a landing that must wait in line,
or a message from the master (or from him), makes it answer "NOT LANDED
YET" at once, the landing runs on, and its outcome reaches the child as a
`<merge-report>`. A conflict with the target answers at the call, and the
landings waiting in one repo's line share one typecheck
(docs/agents/review-before-merge.md "Landings that do not wait in line").

Why typecheck per land and the commit tier once? A typecheck break is
named to the thread that made it, which is the one that can fix it. The
tests and the build prove the merged tree, and the merged tree exists
once, at the batch's end. A child runs the tests it wrote or touched
itself, since a thread that cannot run its own test writes a wrong one.

A red run answers "HELD: typecheck failed on <branch> · 3 errors", the
last 20 lines, "call merge_branch again", and lands a `notice` row of kind
`gate` (`GateNotice { step, branch, ok, log, at }`, src/shared/gate.ts)
that the transcript draws as surfaces/GateCard.tsx with the tail folded
and no actions; a green run lands the same row, quiet. It sits beside the
review's `ReviewNotice` row: the review decides whether the branch may
merge, the gate whether the tree is green, and a head that passed review
is not reviewed again when its gate held it. "Merge anyway" past a held
review skips the gate: it is the person's call. The runner is gateRun.ts:
it finds bun where the app does (`BUN_INSTALL`, `~/.bun`, Homebrew, else
PATH), puts that directory ahead of the child's PATH because gate.ts and
release.ts spawn `bun` by name and the box's service has no bun on its
own PATH, and drops the post-commit hook's `GIT_*`. The gate's hub, ios
and ios-client steps are `mac: true` (scripts/gate.ts `macOnlySkips`): a
host off macOS skips them with "needs the Mac; release:publish runs it
there" instead of failing on a missing swift, so a contract change lands
through the box's merge gate and the box's release step; the Mac's
publish runs them once the release is live, and a red one is a notice
(docs/release-gate.md "Proofs after the release"; `--gated` runs them
before anything ships).
`TEMP_CODE_GATE_STUB=<json>` (rules `{ step, branch?, ok, log? }`) decides
a gate or release step without spawning, for the proofs.

The house preamble (`HOUSE_PREAMBLE`, projectPreamble.ts) tells a thread
to run typecheck and the tests it wrote or touched, never the full suite
or the build, and to land with `merge_branch`; a saved workspace default
still equal to the old text is rewritten once (`migrateHousePreamble`,
marker `preamble-migrated:batch-gate`), an edited one is left alone. The
post-commit hook's train is unchanged.

## The rules, and the engine that runs them

What happens when the batch is done is the master's decision and the
app's work. `BatchRulesSchema` (src/shared/contract-batch.ts):

| rule | values | default | what the engine does |
| --- | --- | --- | --- |
| `land` | `as-they-finish` \| `all-at-once` | as-they-finish | merge_branch fast-forwards each branch as its thread lands; or answers "HELD: the batch lands all at once; the master will merge <branch> when every thread is done", records the branch, and the engine merges the held branches in landing order at the end |
| `steps` | `BatchStepSpec[]`, at most 32 | land, gate, release | the steps in the order written, each by its kind (below) |
| `then` | `notify` \| `archive-children` | notify | a `batch` notice row on the master and a wake; or the same, and every done child archived (each read afresh at its turn; a far one's host read right before and asked to archive it only while it is still at rest there; the board shows what was archived) |
| `summary` | one line | — | the rules in the master's words, e.g. "Land all seven, gate once, release, then tell me" |

A step is `{ id, name, kind, run?, cwd?, when? }`: an id unique in the
list (letters, digits, dots, dashes), the name the board shows, and a
kind:

| kind | what the engine does |
| --- | --- |
| `land` | the landings; always first (a list without one gets `{ id: 'land', name: 'Land' }` at the front) |
| `gate` | `bun scripts/gate.ts --tier commit` once on the project checkout at the project branch's head |
| `release` | `bun scripts/release.ts --notes-file <tmp> --push`, the notes (the master's title, then each landed subject's first line, cut at whole subjects to 16 KiB with "… and N more") in a temp file removed after the run: the tag, and master with it, pushed to origin; with nothing new since the last `release-N` the step is skipped as "nothing to release since release-N" and the steps after it take that version |
| `publish` | the Mac's publish job for that commit over the peer link (below); a person's decision; skipped "needs a release" without a release before it |
| `deploy` | the box's deploy trigger (docs/box.md "Deploy from the app"), side by side with a `publish` written next to it: `v1.0.N` when a publish passed before it, `master` otherwise, with the commit this cycle's release pushed, as release.ts names it ("pushed master at <sha> and release-N to origin", `releasedCommit`; a skipped release names the commit it pushed too), kept as `released`; a release that names none (an older release.ts) stops the deploy and says so, and no commit is read from the branch in its place, the same field the publish ships: a branch that moved since sends the gate and release round again on it (`MOVED_ROUNDS`), as the publish does, and past those rounds the deploy stops): the box builds nothing if `master` moved before it fetched. A box that cannot bind it (its installed updater, or its app, older than the check: `DeployStatus.unbound`) deploys master as fetched, as before, and the step reads what went live from the run's own fact (`HostJobStatus.built`: the box reads box-update's source line from the whole log on disk, at boot too, and the Mac reads it from the box's status), else the step log's tail (`builtCommit`): the released commit passes, another fails naming both, and one not known passes saying so; either way its detail names `bash scripts/box/apply.sh --from 85 --through 87`, and the master is told once a batch that until it is run on the box as root a deploy can pick up a commit pushed after the release; skipped "needs a release" when no release step comes before it (a skipped release step counts) |
| `shell` | `run` through the login shell in `cwd` (default the project checkout), detached in its own process group, stdout and stderr line by line into the step's log; exit 0 passes, anything else fails with "exit N after 3s · <last line>" |

`when` is `all-done` (the default: the end of the batch) or
`each-landing`, for a shell step that runs again after every landing (a
deploy to a dev server): the runs are serialized per master, hold the
engine's gating so the end waits for them, keep the step's last outcome
at the end instead of running it again, and a red one tells the master
without blocking the end. A run takes its hold when it joins the line
(`runLandingSteps`), not when its turn comes: two landings back to back
once let a review already queued start the end ahead of the second
landing's steps, and the gate ran between them. `stepsProblem` refuses a repeated or bad id,
two steps of one built-in kind, a shell step without `run`, `run` on any
other kind. Why a list and not more booleans: the five fixed steps were
this app's release train; a Minecraft plugin's batch wants build, deploy
to the dev server, smoke test, and only the master knows which. The
built-in kinds keep their behaviour and their progress labels; a shell
step is the escape hatch, on the same queue with the same telemetry.

The master writes the list with the `batch_rules` app tool (master only,
by the flag at harness boot; codex over the bridge as `app.batchRules`;
with no field it answers the rules as they stand, with fields it sets
those and keeps the rest; `steps` is always the whole list; its `standing`
field keeps the person's standing rules for the batch, which every thread
of it obeys: docs/agents/master-threads.md "The master's standing rules");
`MASTER_MECHANICS` says to write the steps that fit the project when it
opens a batch and to state them to the person in one line. A person sets
them over `batch.setRules { masterId, rules }` (operate, a partial). A new
list keeps the telemetry of every step whose id and kind stay, in the new
order and with the new names (`reconcileSteps`); a row from the
fixed-five days reads its booleans as a list (`legacySteps`). Every change
is the `batch` push.

`Batches` (src/main/server/batch.ts) follows the registry (`attach`: a
child's status change, archive or removal reviews its batch) and runs when
the last child is done: every unarchived root carrying the masterId is
`done`, or `idle` with a turn completed (`Store.hasCompletedTurn`: a thread
between its first user row and its first turn is idle too, and must not
end a batch early) and no subagent still working (`background.agents`: an
idle root over live subagents is watching them, not done, so the board
files it with the work and Archive done leaves it instead of archiving it
and killing them). A child that errored or stopped blocks the end, and
so does a child idle on a turn that ended in a failure (its row carries
`failure`: a usage cap, a refused route; `blocked.why` is `failed`): it did
no work, and counting it done once ended a batch with nothing new every
time it retried. An idle child with a user turn but no completed one
blocks as `interrupted` ("was stopped") when a person's Stop ended that
turn (`Store.lastTurnStopped`: the `last_turn_stopped` mark on
`session_folds`, set by an error row stamped `stopped`, cleared by a user
row or a completed turn) and as `no-turn` otherwise. `blocked` names the child, the master is told once as a
`<batch-report>`, and nothing runs until it is fixed or archived. Once
per reason while it stays blocked: a thread seen done and in reach has its
told reasons forgotten (`forgetTold`), so if it fails again later, in this
cycle or another, the master hears it again, before the end and with the
last word owed. One retrying a failed turn goes through running, never
done, so it is told once. An archive its host did not take (a timeout) is
the exception: the thread reads done all the while, so that warning stays
until its archive goes through or it leaves the batch (`archiveTold`), and
archives that keep timing out are told once.

**A host that does not answer holds the end.** With a child on another
host, every end is behind one read of that host (`review`:
`RemoteBatchLike.refresh`, a `thread.list` a host), made after the review
has armed for a child that joined since the last end, and made again when
a far thread joins while it is out. A host out of reach
blocks as `unreachable` whatever its thread last said: one last seen done
may have started again unseen (his message there, a resume after a
limit), and a release cut past it cannot be taken back. The thread still
out is named first, else the one last seen done. The master is told once,
quietly (no unread mark), in words that fit: "is out of reach" for a
thread still out, "was last seen done, but its host is out of reach … and
it may have started again unseen" for a done one. A block of the
thread's own (errored, stopped, failed, by its last word) still comes
first, as it did. The board says why the end waits
through `BatchChild.linkDown`: the thread's row sits under Waiting as
"Waiting on the link to <host>", and a change of what is out of reach is
pushed (`setUnreachable`). A done thread sends nothing to say its host is
back, so the stall watch's timer reads again each minute every batch that
found a host out of reach (`checkHosts`, also while a local thread still
works). A settle a far thread sent while its link was down is lost, and the
watch takes no batch whose last read said that thread works: so a link
coming up reviews once every armed batch, and every one whose last word is
owed, with a thread on that host, its hosts read afresh (`linkUp`, from
index.ts `linkOpened`, and a host registering its link with this one).
It is due whatever read is out, since a read of several hosts may already
have passed that one: its review shares the one read waiting after the one
out, and an end that holds the batch reads it when it lets go. A link that
comes up while the last word's own read is in hand, or during the archive's
waits after it, makes that read stale for the host: its thread may have
taken a follow-up while the link was down. The completion check stops
there, before the first archive or before completion is saved, the word
stays owed, and the review the reconnect left due reads the hosts afresh
when the end lets go. The reads of one master's hosts go one at a time, with at most
one more waiting that every ask made meanwhile shares (`readHosts`): an
answer never reaches the records out of the order it was asked in, and
the read asked last decides (`lastRead`, read in the review itself), so
an older answer that says all is well starts no end past a newer one.
The watch asks for no new read while one is still out, so a host slower
than the timer is not outrun. The host back with every thread done runs the end; back
with its thread working, the end waits for the thread as for any other.
A thread that leaves the batch no longer holds it. One taken out by name
(`archive_threads` with its id) takes its held branch with it; one whose
branch is held is not a "done" thread, so Archive done and
`archive_threads` `which: 'done'` leave it until the end has landed it, and
one he archives from the rail himself still lands (it was told its work is
recorded; 2026-12-07, after an Archive done dropped every held branch and
the batch shipped without them). A host gone for
good need not hold the batch for ever: `archive_threads` of its thread takes it
out of the batch here (`away`), the answer says it stays on its host, and
Docket tries the archive there once the host answers, only if that host
checks rest (protocol 1) and the thread is still at rest (`retryArchives`, on the same minute timer). The block's
words name that way out. After a restart a row stored blocked as
`unreachable` counts its host out of reach until a read of it begins (a
review while the end holds the batch, a deploy followed on, keeps the
block), and the watch reads it at once.

**What a far host says, and in what order.** Every read of a far thread
(`thread.list`, `thread.check`, `thread.adopt`) and every settle carries
its host's time of reading (`CrossHostThreadState.at`): the owner keeps
it on the record (`hostAt`) and drops a state its host read before the
one it holds, so a settle and a read crossing on the way never put an old
state back, whichever arrives first; a settle dropped so wakes nobody
either. A read also says when merge_branch
still runs for the thread there (`landing`: a steer let the call go and
the turn ended idle): such a thread is not done, and the minute watch
reads its host again, since a landing that does not land reports nothing.
A read that says `resumes` (stopped on a usage limit its host resumes by
itself: `stateOf` asks the registry's `resumesItself`) is not done either,
and its host refuses the end's at-rest archive of it; the settle that host
sends once it owes no resume clears the mark and the batch looks again,
and the minute watch reads such a host meanwhile. Every read also says
what its host knows (`protocol`, CROSS_HOST_PROTOCOL: 1 archives only at
rest when asked and says when a landing runs; the owner keeps it as
`hostProtocol`, 0 from an older host). The end's automatic archive, and an
archive owed since a host was out of reach (read first), go only to a host
at 1: an older one drops `atRest` and would stop a turn he began there.
The done report names what landed and what is left, with no count of what
was archived: the board shows the archive.
The end leaves such a thread and its done report names it, since that
host's idle may also hide a landing (one made later reopens the batch).
His own archive is sent as before.
And a read names the thread's last landing, kept on its host as it lands
(`keepLanded`): an owner whose `landed` report was lost on the way counts
it from the read, once; the late report then counts nothing more. The
record keeps every commit it counted (`landedShas`), so receipts of two
landings in either order count each once. Each receipt, and the read's
last landing, carry when the thread landed by its host's clock (`at`), and
the batch keeps the newest one's branch and subjects (`farLandedAt`): an
earlier landing reported late keeps its commit and never takes the newer
one's place. A host older than 2026-12-07 sends none of these, and
its threads are followed as before.

**The held branches at the end (all-at-once).** Every branch of a batch
that lands all at once was reviewed and typechecked on the same target: a
hold does not move it. So once the first held commit has merged, the next
is no fast-forward, and the end once stopped there ("not a fast-forward",
with every branch after it never tried). Now the land step goes through
the holds in landing order and lands each as a landing is landed
(`BatchesDeps.landHeld`, mergeReview.ts `landHeld`, under the landing
lock): while the target still leads to the held commit, or already holds
it, that commit merges as it was checked; otherwise the branch is rebased
from the held commit in the app's own checkout (`rebaseOnto`: the result
must be the tree a plain merge of that commit into the target gives, so
what lands is the change that was reviewed, and the branch and its
worktree are brought along), the landing's gate step (typecheck, for a
batch thread) runs again on the rebased commit in a clean checkout of it,
and that commit merges. The thread's row says "(rebased onto master
first)" and the land step's log "feat-b was rebased onto master and
checked again before it merged". A branch that does not land is reported,
never dropped: a rebase that conflicts (its files named), a red step on
the rebased commit, a branch that has left the commit it was held at, a
branch in no worktree, a thread a job started (it lands only through its
own call). It stays held and as it was, the pass goes on to the branches
after it, and when the pass is over the land step fails naming every one
with its reason; nothing is gated or released over a branch left out. Its
thread fixes it and calls `merge_branch` again: the new hold arms the end,
which lands it and runs the steps. A merge that may have moved the target
(merged here with the push refused, or a target nobody could read back)
ends the pass at once, and the report says so in its own words: put the
push right, then set the rules again to run the end again, with the
branches after it named as not tried. The hold is told the rebased commit
once its step has passed and before it merges (`landHeld`'s `checked`),
so whatever cuts the merge short (a refused push, a restart before the
row recorded it) the next pass lands that exact commit: the target
already holds it, nothing is rebased or checked twice, and it is pushed
only when origin lacks it (`originHolds`, origin asked where the branch
is: a push of a commit origin has moved on past would be refused with
nothing left to push). No
commit is ever taken from where a branch stands now: a rebase that found
nothing to rebase lands the held commit or refuses. A hold made
while the end runs (a thread holding again as its earlier hold landed, or
holding its first after the pass began), and a branch that lands while it
runs (`landedLate`: a landing waiting its turn behind the end's gate
merges before the release's turn; one during the publish or a handed-off
deploy), are kept and the end gives way to them (`deferForLanding`): made
during the pass, the land step stays open; made after it, a step still
waiting its turn in the gate queue does not run, a step already running
finishes and the next does not start, and nothing is called done or
archived. The cycle it armed lands it and runs the steps on the head that
has it; both exits of a handed-off deploy look at the batch again, so that
cycle starts at once. The each-landing steps never give way, and
`batch_gate` ties its release to its gate's head instead (below).
The engine closing stops a landing in flight before its next step.
A branch another host pushed is merged from origin as it was held or not
at all: its rebase is its own host's, and the land step says so by name.
So the far holds go first in the pass, while the target is where they
were checked, and this host's own, which can rebase, follow. The far merge
carries the engine's close signal (`fastForwardFromOrigin`), and the end
reads its own close between bringing the checkout up to origin and the
gate. A far thread stopped while its host asked about its hold asks again
with `withdraw`: the hold is let go of, and nothing recorded, when it
names the same commit and the end has not begun to merge it (answer: not
held); else it stands. A held branch of this host the end rebased and
moved, cut short before its step passed, keeps that commit on the hold
(`HeldLanding.rebased`, on the row), and the next pass hands it back to
`landHeld`, which gates it instead of refusing the branch as moved. A second far
hold after the first is no fast-forward: it is reported and stays held,
and its thread lands again. Rebasing it here would need its host's
checkout and dependencies, and its host's word on what was checked.

Then, on the project repo's
`GateQueue` line: the held branches (all-at-once) under the land step, and the
steps after it in the order written (`runSteps`), the each-landing ones
passed over. A red step stops the rest, the step says why, and the master
is told. **The end runs once per cycle.** It runs at all-done when it has
never run, or when, since it last started, a landing came in
(merge_branch landed a branch, held one under all-at-once, or a far host
reported one), a child joined that was not in the batch then (adopted, or
started into it), or the rules were set (`batch_rules` or `batch.setRules`,
even with the same steps: the hand re-run once something outside the batch
is fixed). Nothing else starts it again: not a child resuming and settling
idle with nothing landed, not a child leaving (archive-children archives
them at the end), not a failed step. A failed publish therefore never cuts
a fresh release on the next idle; one batch once tagged eight empty
releases in a row that way, a child retrying a capped turn every ten
minutes. The row keeps `armed` (a landing, a hold, an adoption or a rules
call since the last start) and `ranChildren` (the children when the end
last started; a row from before the field takes the children it finds as
seen). A landing after any end step ran reopens the steps after land. The gate and the release
row the master with `gate` notice rows as `batch_gate` does; `batch_gate`
stays the master's way to run the gate and release steps early, with
children still out left out of the land step ("4 of 7 landed · 3 left
out"), and is refused when the list names no gate. It answers at once
with where the run stands ("Started: Gate queued, 2nd in line behind …,
then the release") and the master ends its turn; the outcome comes as a
`<batch-report>` ("batch_gate: passed on 3f2a9c01d4 in 4m 12s, release-N
tagged", or "FAILED on … at <step>" with the log tail), so a steer never
waits behind the queue, the gate and the release (it once held one 31
minutes). With a thread on another host landed, it first brings the
checkout up to origin, as the end does (`syncOrigin`: one turn of the gate
queue, the target's own ref moved, the close read at the move); a fetch
that fails is the report and nothing runs, and so is a commit a far host
named in its `landed` receipt that the target still lacks after it (that
host landed with `push: false`; the row keeps those commits as
`farCommits`). The project checkout is shared, so a gate or release step
runs only while it is on the target at its turn, and the gate runs in the
app's own clean checkout of the head it read (mergeReview.ts `gateTree`,
the landings' `treeAt` and lock, a `batch-gate` folder of its own): an edit
nobody committed in the shared checkout, or a switch away and back while
it ran, is never what it judges, and a checkout that did not stay that
commit while it ran is no pass. It reads the head as the
gate's turn begins and again as the release's does: a branch that landed
between them is not tagged unchecked; nothing is tagged, and the report
says to call `batch_gate` again. The release passes that head to
release.ts (`--expect <branch>@<sha>`, with `--green-from <the gate's own
checkout>`, whose record of the rows that passed and whose `out/` it takes,
so it runs none of them again: docs/release-gate.md "A release takes its
gate's result"; a gate that a release follows runs with `--since release-N`,
so the rows that release needs run in it), which reads the checkout again
before and after its own gate and after the origin read, makes the bump as
a commit on that commit alone (a scratch index; the branch moves to it only
while it still names that commit, so a checkout switched meanwhile cannot
take it), and tags and pushes only that; the end's release is tied to its gate's head the same way. A
thread on another host that lands while `batch_gate`'s gate runs pushed to
origin, not here, so the release gives way and the report says to call
`batch_gate` again. release.ts with `--push` reads origin's branch right
before the bump, and one that moved past HEAD stops it with nothing
committed; the branch and the tag go up in one `--atomic` push, so origin
never keeps a tag its branch refused. A push origin refuses (another host
pushed after the read) is read back from origin: where it did not go, the
run takes back its own bump and tag, each only while it still names what
the run made, and puts release.json and package.json back only while the
checkout and its index still hold the bump's own (a file a sibling changed
meanwhile is kept, and the words say the refs alone went back), so the checkout is never a release ahead of origin that the
next sync cannot fast-forward over; where origin cannot be read, the tag
stays and the words say so. A `batch_gate` run lost to a restart is told to call it again
(`gateCall` on the row: `started`, then the step that began), once: boot
tells it whether a step of it was running or it was still taking origin
in, and clears the mark, as an end that starts does. "Nothing ran" only
when the mark proves no step began; a release lost while it ran may
already have pushed its tag (it packs the update after the push), so
the master is told to read origin's tags before calling batch_gate
again, and an older build's mark (`true`, whatever step its run had
reached) gets the words for an outcome not known here. A second
call while the batch's steps run answers their state and starts nothing. The steps after land
run whenever the batch ends: they run on the project checkout at the
project branch's head, which does not depend on how the branches got
there (Update 33's children fast-forwarded and pushed the branch
themselves, never calling merge_branch, and the whole end was skipped as
"nothing landed" in 45 ms, nothing for the board to show). "nothing landed"
is now the land step's detail when no thread had a branch to land; only a
deploy with no release step before it is skipped, as "needs a release".
The land step counts only threads with a branch to land (`canLand`:
implementation and orchestration threads, a chat or research thread once
it landed or holds one, a planning thread never), so "4 of 7 landed" never
counts the planners among the seven. A planning child whose plan is
complete (`planCompletedAt`) and whose build does not exist yet
(`implementationId` unset) is not done: the build starts after the plan
settles, and the batch must not end in that gap. `batch.stopStep { masterId, stepId }` (operate) kills a running
shell step's process group (the step fails as "stopped after 12s") or
stops the Mac's publish job; a gate or release step runs to its end.
The board's Run again on a failed step starts nothing on the host: it
sends the master his message ("Run the batch's Gate step again.",
MasterView.tsx `runAgainWords`), and the master runs the step with its own
tools: `batch_gate` for a gate or a release now, `batch_rules` with its
steps to run the batch's end again once every thread is done, the shell
for a step that runs after each landing. This is the rule, not a stopgap.
A host call that ran the step itself (`batch.rerun`) was built and
dropped: five reviews each found a new way for a press to start an end
the engine's own cycle would not have started (past a host out of reach,
ahead of a queued landing's steps, twice for one press). One door starts
the end, the review at all-done, and the master is the one that asks for
it again.
The board's orders are the same kind of press (master/boardOrders.ts,
docs/LAYOUT.md "Master", "The orders"): End review and land, Start
another like this…, Plan each… and Build each… each send the master one
message in his name, and the master starts, tells and lands by its own
rules (the recipe fills a start that names no model, `recipeFill`). The
fleet switches over selected rows and a limit's Resume presses are not
orders: they go to each thread's own host (`session.batch`).

Each step carries its telemetry on the wire (`BatchStep`): its spec's
`id`, `name` and `kind`, `status`
pending | running | passed | failed | skipped, `detail` (one line; a red
gate or release step's is the step the gate names as failing and its
first error line, less a test runner's own mark and a test's time,
`gateFailureDetail` in src/shared/gate.ts: "vitest: src/x.test.ts >
name", or the line alone when nothing finer than the row's
own step failed: 'error: Module not found "scripts/gate.ts"' on a Gate
row, "src/x.ts(12,3): error TS2322 …" on a Typecheck one; with no duration,
and the gate notice row carries the same words as `GateNotice.detail`; the
runner keeps the first error line past its 40-line tail; `fail()` never
overwrites a detail a step already set; the board opens no console for a
failed step whose log only repeats its detail),
`startedAt`, `endedAt`, `progress { done, total, label? }` (land: branches
merged of total; gate: the tier's steps done of total with the running
one as label, read from gate.ts's own `gate: … N steps`, `› step` and
`✓ step` lines; publish: the script's phases done of eight (gate, build,
sign, zip, pack, upload, feed, and the Mac app's own update) with the
running one as label, read from release-publish.sh's `phase › name` and
`phase ✓ name 71s` lines by src/shared/releasePhases.ts; deploy:
box-update's stages seen of seven (source, modules, build, trial,
snapshot, commit, prune) from its `SOURCE:` / `TRIAL PASS:` lines) and
`log` (the console lines as they arrive, the newest 200 kept; the publish
and deploy logs end with one line naming the version and the time, the
publish one with every phase's time in brackets; a shell step's opens
with `$ <run>` and ends with `== <name> passed in 3s`).
The `batch` push is coalesced to at most four a second while a log
streams (the first change goes out at once, the rest trail), and the row
is persisted with each push, so a restart keeps the log. The board draws
a running step as a row with its live console and an elapsed timer from
exactly these fields; `batch.get` answers the same shape.

**The release on the box.** `release.ts --push` (only the engine passes
it; the post-commit train never does) pushes the branch and the new
`release-N` tag to origin after tagging, so the Mac can publish the
commit. With nothing new since the newest `release-N` (HEAD is that
commit, or only release bookkeeping follows it: scripts/releaseCheck.ts)
release.ts prints "nothing to release since release-N (package.json
1.0.N)" and exits 0 with no bump, commit or tag (`--push` still pushes the
branch and that tag); the step is `skipped` with those words, no gate row
says it passed, the done line carries it, and a publish after it takes the
existing `1.0.N` (`releaseOutcome`). `batch_gate`'s report says the same words. Its gate runs through gate.ts, whose Mac-only steps are skipped
off macOS as above.

**The publish, from the box, on the Mac** (remote/peerPublish.ts on the
box, remote/macPublish.ts on the Mac, src/shared/contract-publish.ts;
docs/box.md "Publish a box release through the Mac peer"). The Mac adds
the `publish` offer to its peer.register. The box picks the master's
`macBridge.thread` peer when it is online with the offer, else the only
Mac registered with it; none is "no Mac paired", several name the Macs.
One `publish.start` call (90 minutes) carries the box's caller, the
40-character SHA, the branch, the `1.0.N` version and the notes; the Mac
fetches origin, pulls the branch `--ff-only` in its release checkout
(`release.checkout`, the Publisher's login-shell git), refuses a HEAD that
is not that SHA or whose package.json is not that version, and runs the
job exactly as the Mac release row's Publish… button does except for the
train: `Publisher.publish(notes, { train: false })` is `bun run
release:publish` alone, since the box already cut release N (running
release.ts again would cut N+1). The Publisher's refusals (dirty tree, not
master, a version the feed already serves, a publish already running)
come back as the step's failure text; the job's log lines stream through
`peer.progress` into the step's `log`; the result is the exit and a
one-line outcome. `batch.stopStep { masterId, stepId }` (operate) on the
publish step sends `publish.stop`, which kills the Publisher's process
group, then cancels the call. A publish in flight when the box restarts is failed with a
pointer to the Mac's publish log. The step's detail ends "v1.0.N published
in 4m43s", and the version is announced (src/main/server/releaseAnnounce.ts):
the box sends `release-available { version }` down every registered Mac's
socket, the Mac's updater fetches it at once (update.ts `selfUpdate`) and
"Restart to update" is there without waiting for the poll. The Mac's own
Publisher already did the same for itself as the script's `update` phase.

**The same engine on the Mac.** When the master thread lives on the Mac,
`publish` is `LocalPublish` (remote/macPublish.ts: the peer handler's
`run` with no link, Stop through the Publisher) and `deploy` is
`PeerDeploy` (remote/peerDeploy.ts): `host.deploy` with the ref over the
Mac's link to the box (exactly one connected link, else the step names
the choices), then `host.log { job: 'deploy' }` for the snapshot and the
box's `host-log` pushes on the link for the rest. The box restarts into
the new build mid-deploy and the link drops; when it comes back `linkUp`
asks for the log again and feeds only the text the step has not seen (the
box's new process re-reads the whole file), and the fresh snapshot's done
status closes the step. A deploy of a v1.0.N announces the version to the
local updater too. A publish step found running at boot whose version this
Mac now runs is passed ("this host restarted into it"): the person clicked
Restart during the batch.

**The deploy, and the restart it causes.** `deploy: 'box'` fires
`host.deploy` with the ref (hostJobs.ts `DeployTrigger`: the ref written to
`/run/temp-code/deploy/request`, the root-owned runner's `log` and `exit`
files followed); its lines stream into the step and its `==` stages into
the progress label. The deploy restarts the box's temp-code service, which
kills the master's harness and this engine mid-step, so the row
(`batch:<masterId>`, with `deployRef`) is persisted and pushed before the
trigger fires, and after the BootResumer `Batches.resumeAfterBoot` reads
the trigger's status: a `done` with its exit closes the step, runs the
steps after it (a smoke test the master wrote) and `then`, a `running` is
followed on, no files (the deploy did not run) fail it. Each deploy has
its own id, made by the step and kept on the row (`deployId`) before the
trigger fires; the trigger keeps it beside the request (`<dir>/run`, a
file the runner leaves alone) and every status names the run the files
show (`HostJobStatus.id`, null for a run it did not ask for). The step
closes on its own deploy's end and no other's: a status of another deploy
(an earlier one of the same ref, one that ran after ours ended unseen, or
the run before when a restart came between the row's write and the
request) fails it as "its outcome is not known here", in words that say
so. A done status carries the log's last line (`DeployStatus.last`), so a
failure's words survive a missed stream. A deploy that passed writes what
it still owes with the pass (`phase`, after the deploy): a restart before
the steps after it are done runs what is left at boot, once, and the report
comes once. Ids must match on both sides. A status that names no deploy (a
host older than ids), or a follower with no id of its own (a row or watch
from before them), is taken at its word only while one follower watched
one run with no gap: not after a restart, and not once the box's link came
back meanwhile (`DeployLike.seam`, counted by remote/peerDeploy.ts
`linkUp`). Otherwise it is shown in the log and never passes the step or
the watch: the outcome is "not known here", in words.

**What a restart finds running** (`resumeAfterBoot`). A deploy is
followed, as above. A publish and a deploy that ran side by side go on
from the run's record, each to its own end (docs/agents/master-threads.md
"side by side"). A publish alone is closed by the version this host now
runs, or failed with a pointer to the Mac's log. A gate, a release or a
shell step is lost with the process: failed as "the host restarted
during the step", and the master told (also when a deploy is followed
on) what runs it again in words that are true of the row (`afterLost`): a step that runs after each landing
"runs again after the next landing"; with the end armed (a landing came
while it ran, or the step was `batch_gate`'s with threads still out) "the
batch's end runs again once every thread is done"; otherwise "set the
rules again with batch_rules (the same steps will do)", since a call with
no field only reads the rules. The land step is no process: it is open
from the first landing until the end closes it, so one found open lost
nothing. It stays open, the master hears nothing (on 2026-12-06 a deploy
mid-batch told a master its step "Land" was lost and to run the end
again, with threads still out), and if the end itself was merging what it
held, the row is armed again: a merge is safe to make twice. Every armed
batch is looked at once at boot, whatever its land step says, when every
thread on this host is done (one still out reviews it when it settles):
no settle may be coming to review it. A thread on another host is asked
through that review's fresh read, never taken by what was last seen of
it, since its settle may have been sent while this host was down. A row
whose publish boot reported is left to that report: the end waits for a
rules call. The master itself comes back through the boot ledger
(below).

**A step that ends after the engine is closed writes nothing.** The
server's close disposes the engine before the store closes
(`Batches.dispose`, src/main/server/index.ts `close`). From then on no
review runs, no step starts (one waiting in the gate queue finds the
engine closed when its turn comes), and a run that ends writes no row, no
notice, no timeline line and no report, reads no thread, and starts no
next step: a gate that ended green after the close once went on to tell
the master through a closed store. The row keeps what it last said, the
step still running, and the next boot's `resumeAfterBoot` tells the
master it was lost, as above.

**A deploy the master started itself.** A master that deploys outside its
steps (`tc-local host.deploy master`) calls `deploy_watch` and ends its
turn rather than polling `host.deployStatus` in a Bash loop. The tool
answers where the deploy stands; while one is pending or running the row
keeps `deployWatch` and one follower on the deploy log serves every
watching master. When the deploy ends each is told by a `<batch-report>`:
passed with its time, or FAILED with the exit and the log's last line.
The watch keeps the deploy's id: a master whose deploy ended unseen is
told it cannot be followed, never the outcome of the one after it. The
report is parked before the row's watch is cleared, in one synchronous
stretch, as the batch's settle under the master's own id (so the transcript
shows it as the batch's) with the watch's own key (`settleKey`): a hard stop
between the two gives the report again at boot and the registry keeps one
of that watch parked, while a second watch in the same turn keeps its own. The watch survives the restart the deploy makes: `resumeAfterBoot`
follows the trigger again, and its exit file closes it.

## The master stays live, and the person reaches it

A master whose batch is open never idles. `Batches.open(masterId)` is true
while children exist and not all are done, or the engine is at work, or a
step is running; `SessionRegistry.append` turns such a master's `idle`
into `watching` before the row is persisted (`masterKeepsWatching`): the
harness stays up, the batch's settles and `<batch-report>`s wake it as
ordinary turns, the queue and the completed-turn pass drain on that
watching as they do on idle, and the boot ledger (`resume_after_boot`)
keeps the row so a restart brings the master back (into a turn with the
restart nudge, then watching again). The batch closing idles it: the next
turn end is a real idle, and a batch that closes with nothing coming (its
children deleted) idles the master through `registry.masterIdle` from
the engine's review. A dead harness under a watching row is settled by one
rule, `registry.settleGoneHarness`: at once on the driver's word when its
stream ends with the process and no turn is open (`DriverCtx.harnessGone`;
V1 fix H, 2026-10-27), and past the grace by the liveness sweep as the
fallback (S4 of the stability sweep). A master kept watching by its batch
reads `stopped` ("The harness behind this master is gone; Resume brings it
back"), with nothing frozen since no turn was open, so Resume boots a fresh
harness with the restart nudge and a clock that starts then, and the parked
reports follow at its settle; a thread watching its own background work
settles idle (the tasks died with it); neither gets an error row, the
"died mid-turn" words being kept for a turn that was running. A report to a dead watching master boots a
fresh harness instead of parking for ever (`drainReports`); one to a
stopped master parks until Resume. A batch that stops moving is said once:
every minute the engine looks at each open batch whose master is watching
and not blocked (`Batches.checkStalls`), takes the newest movement over the
children's last rows, a far child's last settle, its own steps and the
master itself, and past `STALE_WATCH_MS` (30 minutes) sends one
`<batch-report>` naming every thread with its state and age ("No batch
thread has moved for 32 min: "A" (a1) working (last event 32 min ago),
"B" (b1) queued (waiting for "A"), "C" (c1) done."); the stamp stays on the
row, and only movement after it re-arms the watch, so a quiet batch is
never nagged. Stop and Stop background tasks on a
watching master idle it for real (a one-shot `stopWatching` that
`masterKeepsWatching` honours until the next turn starts: a send or a
report drain), so it holds no running slot; unpinning a watching master
idles it. Slots are counted by handle (`liveIds`: a harness up or booting),
never by a row's status. `decorate` gives a watching master its real reason
from its batch ahead of the watch line ("Blocked: A errored", "Blocked: A
ended its turn without completing", "Gate running since 14:02"; the
blocked words are `blockedWords` in src/shared/batchWords.ts, the
phone's; the board's blocked row says why alone, `blockedReason`), and every meta carries `lastEventAt`, the last
row's time, so a row can say how long it has been still.

A person's message reaches any live thread at once (`steerLive`, S1). To a
watching master it starts a turn (the idle path in `send`). To a thread
mid-turn and not paused, `queueAdd` (what the composer calls for a running
thread; its Enter steers by default, `MID_TURN_DEFAULT`, a stored
preference winning) does not queue: the user row is kept on the transcript
and the text is whispered into the live turn as
`<user-steer>…</user-steer>` (a send with a `steerId`, never the host's
`whisper`, which only adds to an open turn and holds a line it cannot place
for the next message; a message with attachments still queues), and `queue.add` answers `{ kind: 'steered', id }`
so the renderer never looks for its text in the pushed list. A whisper into
a dead handle boots a fresh harness that gets the text as a plain message
once; a provider that cannot take mid-turn input front-queues it. A
master's steer and a batch child's are acknowledged like any thread's: the
user row carries a `steerId`, one word under the bubble says Sent, then
Received when the model read it (Queued for the next turn, or Not
delivered with the reason); while it is unread the word gives way to what
it waits behind, with that call's running time ("Reads this after the gate
4m 12s", "Answer the question above first"), and the wrapper and `MASTER_MECHANICS` ask the
model to answer the steer in one short line before it acts on it (CLAUDE.md
"A message to a live thread goes straight in"). A send
into a live turn releases the thread's pending `wait_for_agent` as the
steer does (`resolveSteerWaiters`): a master's wait in flight returns
`{ status: 'steered', message }` in every mode, so a blocking wait never
swallows the person; the agents keep running and the master waits again
after acting. A settle into watching (native, or a master's open batch)
drains what waits as idle does, and as ONE turn (`drainSettled`, S2): the
held notices first, the parked `<subagent-report>`s next, the person's
text last; a report delivered while text waits goes with that text instead
of waking the thread alone. `MASTER_MECHANICS` tells the master to prefer
ending its turn and being woken over blocking waits.

The chat half of a master (M5, 2026-12-06; the account is
docs/agents/master-threads.md). Three things keep the chat his and the
master's. A question is answered and starts nothing: every thread is told
so once in its steer rule, and a master also reads "A question is not a
go" (three times a master took a question as an order). The switch that
marked a message a question, Ask, shipped for a day and was removed on
2026-12-07: pressed, it looked as it did under the pointer, and it went
back after each send, so it read as doing nothing. In a master thread
the transcript draws no list of his messages at its left, since the
board's timeline lists them with their times. The threads' reports fold: from the
first report after his message, the wake turns read as one line ("14
reports from threads"), the master's newest closing words and the turn
under way left in view. And one message can go to several masters: a
master's `+` menu has Also send to, and each copy is his own message on
its thread, by that thread's host.

The batch's blocks and a restart. `blockOf` names a paused child
(`paused`: "is paused: Resume it or remove it"), one idle on a turn it
never completed (`no-turn`: "ended its turn without completing: send it a
message or remove it") and one a person stopped mid-turn (`interrupted`:
"was stopped: send it a message or remove it") beside an errored, stopped or failed one, the master
told once as a `<batch-report>`; a complete plan with no build still holds
the batch open, unblocked. The engine fails any step still running at a
restart other than a deploy it can follow (gate, release and land join
shell), tells the master, and lets the batch close.

Pause and Resume cascade: `session.pause` on a master pauses every root of
its batch on this host (sessionBatch.ts `batchChildIds`, four at a time
through `runSessionBatch`, each child's tree as a pause of that child),
`session.resume` resumes them, Stop stays per thread, and a pause of a
child alone touches neither its master nor its siblings. The paused
banner (chrome/ThreadBanners.tsx `bannerThreads`) folds a batch thread
paused with its master under the master's line: "Master is paused, and 3
batch threads with it, and 2 Mac jobs with it".

While the person is away (Away from computer, src/main/server/away.ts),
every thread of the batch decides without asking and notes each choice
with `note_decision`, and the host answers any question or approval for
them (CLAUDE.md "Away from computer"). The master's mechanics add one
rule: its final report gathers every child's decisions under "Decisions
made while you were away". Its away block adds his goodnight order
(`AWAY_NIGHT`): land the batch, never stall or stop on a question, find a
way. A master watching through the flip on wakes at once with it; at the
flip off it rewrites its status at its next wake (`STATUS_BACK_LINE`;
docs/agents/away-from-computer.md "The night, for a master").

## The status, the timeline and what waits on him

Lane M1 of the Docket Philosophy batch (.temp-code/plans/docket-philosophy/COMMON.md):
the host side. The board (M4), the phone (M7), the menu bar (D5), Away (F3) and
the review scores (M6) build on this wire. The phone's board reads it too
(docs/agents/ios-client.md "The master's board"). The desktop board reads all of it:
the status heads the board, the timeline is its second reading, a
`wait` puts a row under Waiting with its cause, and a needs-you item is a
row at the top of Needs you (docs/LAYOUT.md "Master").

- **A status is a thread's own words, posted as a thing happens.** The
  first line under its notes' State (`stateLine`, src/shared/notes.ts) is
  its status, for every thread. `post_status { status }` (an app tool on
  every thread and on the bridge; `appPostStatus`, apptools.ts) sets it:
  one plain sentence of at most `STATUS_MAX_CHARS` (100, so the board's
  head and a feed entry show it whole in a 400px pane and on the phone; 140
  until the design council of 2026-12-07), for a master and a thread alike,
  longer refused with the limit in the answer, never cut;
  it takes the old first line's place and leaves the rest of State. Each
  change of the line is kept as a `status-update { line }` row on the
  thread (src/shared/events.ts): sessions.ts appends one from the notes'
  change listener when `statusChange(previous, next)` says the line moved,
  so a post, an `update_notes` on State, his panel edit and a file edit all
  write it, and an edit that leaves the line alone writes none. The row is
  timed like every row, so a thread's status history is its
  `status-update` rows. Clients skip the type in a transcript (the fold's
  default; the phone keeps it as `.unknown`); a cleared line is a row with
  `line: ''`, read as no status and left out of the timeline.
- **Plain words, when something happens.** Landon, 2026-12-07: "'Code
  lanes landed', 'landed', 'master's gates are green', these don't mean
  anything to me. The master thread should just be adding the status
  updates as things happen in real language." And: "the benefit of master
  is it should know everything and be able to be the gatekeeper to me." So
  the words a model reads about a status are these, and nothing else asks
  for one: `POST_STATUS_DESCRIPTION` (src/shared/notes.ts, every harness's
  tool list) says when to post (a part of the goal is done, something
  broke, the person is needed) and how (one plain sentence for someone who
  has not read the code, where things stand and what is left; no lane codes, shas, counts of threads, review
  rounds, "landed", "gate", "green", "rebase"; one good line and one bad
  one); MASTER_MECHANICS (orchestration.ts) tells a master it is his one
  account of the batch and to post when the picture changes, not only at
  milestones and not at every wake; the notes mechanics name the tool. `update_notes`
  still refuses any thread's State whose first line is over the cap
  (`appUpdateNotes`), and a longer line from another edit (his panel, the
  file) is recorded cut at a word for every thread (`fitLine`,
  contract-batch.ts); the notes keep it whole, and the board reads the
  same cut line (`boardLine`, boardDigest.ts), so a row's `stateAt` stays
  the time of the line it shows (postStatus.test.ts).
- **The master is the gatekeeper.** Landon, 2026-12-07: "the benefit of
  master is it should know everything and be able to be the gatekeeper to
  me for what I should know and interact with." Two rules follow, each held
  by a test.
  What reaches him is the master's call: the master's own update marks its
  row unread and sends one notice in its words (sessions.ts, the notes
  listener, for a tool's post alone, never his own edit of its notes:
  `onMasterPost`; `Notifier.masterPost`, event `finished`, kind `batch`),
  and a thing only he can do raises Needs you as before. A batch thread's
  own update marks nothing and tells no one; its finished turn no longer
  marks the master unread (masterNews.ts keeps only `completedTurn`), and
  a batch thread gone quiet sends no "No output" notice (`Notifier.sweep`
  skips a thread of a live batch). A thread a host runs for another host's
  batch is as quiet there, though its master is not in that registry
  (`remoteBatch`, by `crossHostThreads.ownerOf`). A batch thread that
  fails or asks him something still tells him: both put its row under
  Needs you (sessions-quiet-wakes.test.ts, notifier.test.ts).
  The master in fact knows everything, cheaply: at its next wake, ahead of
  the message that woke it, it reads one `<batch-news>` block
  (`BatchTimeline.news`, taken in `takeNotices`): each thread's newest
  status since it last read, each decision a thread took without him
  (`note_decision`), each landing, failure, limit and step's end, newest
  first, `NEWS_LINES_MAX` (40) lines at most, each told once. The mark
  (`batchNewsHeard:<masterId>` in settings) is the number of the last fact
  read in the order facts were recorded (`Store.batchFactsAfter`), not a
  time, so a line another host tells late is still told, and what a block
  has no room for waits for the next wake. It starts just before the
  master's first fact (`BatchTimeline.add`, the first thread's start), so a
  thread that speaks and settles before anything else happens is told at
  the first wake. Reading moves no mark: `news` answers the block and a
  `heard` that the send which carried it calls once its harness took it
  (`takeNotices` hands it to that send alone, never a slot another send
  could take); a send the harness refused leaves it unread for the next
  wake. Such a send passes `SendOpts.receipt` (held lines, reports, news),
  so a harness that answers a start later waits for it: Codex returns only
  once `turn/start` is answered and throws on a refusal
  (statusWake.test.ts, codex.test.ts). A Work thread in a code master's batch
  (a linked job's, here or on another host) is told by its state alone,
  "posted a status" or "decided without him" with its id for
  `app_read_thread`, never its words, as its settle report is: each fact
  keeps its source's scope (`TimelineEntry.work`, from the row here or the
  far child's record), and one without it, or of a thread gone, counts as
  Work (`wordsReach`, src/shared/work/ids.ts; statusWake.test.ts,
  crossHostAgents.test.ts). A step is named as the
  board names it (`stepWord`, src/shared/stepWord.ts: "Tests" for the
  stored "Gate"). It starts no turn by itself; the one wake it causes is
  the fresh-status wake below. A kind this code does not know reads by
  its title and text, so a later lane's fact (a moved time) is told too
  (statusFeed.test.ts).
- **Every status in one feed.** A batch thread's status is an entry of its
  master's timeline as well as a row on its own log: `BatchTimeline.row`
  follows every appended row (`registry.onEvent`) and records a root
  thread's `status-update` as a `thread-status` fact (`sessionId`, `title`
  as it was, `text`) and a decision it noted while he was away as
  `decision`, under its master (a sub-master's under its own master; a
  subagent's and a thread of no batch nowhere). A thread another host runs
  is told by that host: `crossHost.status { from, sessionId, masterId,
  title, kind, text, at, seq? }` (remote/crossHostThreads.ts `onRow`, on
  the path a settle takes; what is said while the link is down is held,
  200 lines at most, kept on disk under `crossHost.unsaid` so a restart
  loses none, tried again every 30 s and sent oldest first, ahead of any
  settle), and the owner writes the same fact under the thread's far id
  (`crossHostAgents.status`, never later than its own clock), with `seq`,
  the row on the thread's own log, so a press opens the far thread at that
  line. `seq` is the receipt too, in the write itself: the timeline keeps
  one fact per thread and row (`Store.addBatchFact` writes it only when
  none is kept, in one statement), so a line told again after its answer
  was lost is kept once, and one whose write failed is written at its next
  try. A line of a thread that left that batch here (the
  owner keeps the ones that left, `crossHost.left.<masterId>`), or of a
  batch whose master is no master now, is answered ok and dropped, logged
  once. A line of a thread not yet taken in (its join's answer still on
  the way back, or lost) is answered `{ later: true }`: the sender holds
  back that thread's lines, in order, for up to a day, and the other
  threads' go on; a link that is down, or an older host without the
  method, stop the whole queue until the retry (crossHostAgents.test.ts,
  crossHostThreads.test.ts). His message
  to the master carries `seq`, its row, so a press on it in the timeline
  scrolls the chat there (`requestTranscriptJump`). A thread's history from
  before 2026-12-07 is not in the feed.
- **What he has seen.** One mark a master, kept by the host as it keeps a
  thread's read mark, so the desktop and the phone draw one split:
  `FeedSeen { at, lookedAt, also? }` (`at`: every update of the master's at
  or before it is seen; `also`: the times of the updates newer than `at`
  that he has seen one by one, so one he did not reach stays unseen
  whatever was seen above it, `updateUnseen`; `lookedAt`: when a screen of
  his last said he looked), in settings under `feedSeen:<masterId>`.
  `batch.seen { masterId, at, also? }` (operate, relayed as `link`) moves
  it and answers it: `at` forward only and never past now, the times in
  `also` joined to the ones kept, every one for as long as it is newer than
  `at` (200 a call, `FEED_SEEN_CALL_MAX`); a call with the mark's own `at`
  says only that he looked. Of two answers the newer is told by
  `newerSeen` (a greater `at`, else more updates seen, else a later look),
  since two calls can land in one millisecond. What the mark already
  keeps is never judged by the clock again, so a clock set back takes no
  read away; new times are taken up to the master's newest status
  (`Store.statusClock`), which can be ahead of the clock. A post is named
  by its time: a thread's status rows never share one. `Store.appendEvent`
  gives each a time later than every row the thread has stored
  (`statusClock`, read once from the store, so a restart or a clock set
  back hands out no time twice), and statuses stored with one time before
  that rule are given times of their own in the store itself, in the
  order they were written, the first time a process reads or posts for
  that thread (`Store.settleStatusTimes`: the look for shared times reads
  the rows' times alone, so a thread with none pays nothing more), so the
  timeline's page, the board's head and the next post see the same
  distinct times. The newest page of the timeline has no upper bound in
  time. `batch.board` and `batch.timeline` answer
  `seen`, and the sockets watching the master hear `board-seen` when `at`
  or the list changes. `batch.board` also answers `past`: whether the
  master's timeline holds a fact (`BatchTimeline.hasPast`), by which a
  client keeps the board for its account once the last thread is gone. Before he ever looked it stands at
  the master's creation, or for a master older than the mark at when this
  host first kept one (`feedSeenFloor`), so an upgrade lights nothing.
  Unseen counts the master's own updates alone; a row's line reads new
  while `BoardDigest.stateAt` (the time of the `status-update` row that
  carried the line it shows, read by itself on a cold board so an old line
  keeps its time) is past the mark. When a client moves the
  mark, and how it holds the split still for a visit, is docs/LAYOUT.md
  "Master".
- **Age and the stale rule.** `batch.board` answers `status: MasterStatus
  | null` (contract-batch.ts): `line`, `at` (its newest `status-update`
  row, read once per master off the loop; before it has one, its notes'
  line timed by the notes), `movedAt` (the newest of its children's status
  changes and its steps' times) and `stale`. `statusStale(at, movedAt, now)`
  is the rule: the batch moved after the status and the status is older
  than `STATUS_STALE_MS` (10 minutes). A client ticks it itself from `at`
  and `movedAt`; the host pushes `board-status { masterId, status }` to the
  sockets watching the master when the line, its time or `movedAt` change.
  Once a minute (`STALL_CHECK_MS`) the host looks at every open batch
  (`Batches.openMasters`, `BoardDigests.tellStale`) and whispers
  `STATUS_STALE_LINE` (notesPrompts.ts) to a stale master once per status:
  read at its next wake. The line asks for a post
  only if something happened that he would want to know, and for nothing
  otherwise; `STATUS_BACK_LINE`, held when Away turns off, asks the same
  way.
- **Summarize** (`statusSummary.ts`). Landon: "I want a 'summarize'
  button to press when there is more than 2 unread status updates that
  will turn ALL the past status updates into one status line for me and
  archive the rest." The press (`batch.summarize`) is his order to the
  master, a message in his name as Run again is; no host call writes the
  sentence. The host gathers what the order needs: the master's updates
  since the last summary, oldest first, each with its time in his zone
  (`summaryOrder`: the newest `SUMMARY_LINES_MAX`, 500, and a line that
  says older ones are left out when there are more), under one line
  that asks for a single status that stands for all of them and says
  where things are now, and that names the order's id. Those words ride
  in the message, not in the master's standing prompt. It goes as a
  question of his (`ask`), so it answers no question card the master
  opens meanwhile and arms no review pass; since a question's wrapper
  says to change nothing, the order says that its whole answer is that
  one `post_status` call. A master in a turn takes it
  as a steer and carries on; a settled one takes a turn for it. It
  answers with `post_status` and `summary: "<id>"`; the registry asks
  the summaries what that stands for (`claim`: the span, only while the
  order of that id stands, so an answer to an earlier order never
  claims a later one's updates) and writes the `status-update` row with
  its span (`summary: { through, count }`, `postSummary`), even when the
  sentence is the status it already had. **The edge:** `through` is the
  time of the master's newest update at the press. Every line of its
  timeline at or before it is archived once the row is written: its
  updates seen or unseen, the threads' lines and his own messages
  between them. An update the master posts while it writes the summary
  is later than `through`: it is not covered and stays above the
  summary. A second summary covers everything after the first's
  `through`, so the first summary's own line folds under it, its covered
  updates still in the history below. **What the host keeps:** an order
  not yet answered (`statusSummaryAsk:<master>` in the settings table:
  its id, when, until when, the span, the phone's key), so a restart
  between the press and the answer loses nothing and the master's post
  after it is still the summary. The archive's edge is kept nowhere but
  in the rows: it is read from the master's newest summary row
  (`lastSummary`) and held in memory from then on, so it can never say
  more than the log holds. Every `batch.timeline` answer carries the
  state (`FeedSummary`: `through`, and `asking` while one is being
  written), as it carries the seen mark, so the phone and a second
  window fold the same lines away and both show the press as working.
  **Seen:** pressing is his act of dealing with them, so when the row
  lands the host marks everything up to `through` seen
  (`BatchTimeline.markSeen` with `looked` false: when he last looked
  stays as it was, so what his threads said while the master wrote is
  still new to him); the summary itself arrives unseen, as any update
  does. Only his own press may ask (`writtenByOwner`): a thread's shell
  or a key that is not his is refused. **Refused, in his words, with
  nothing kept** (`summaryRefusal`): a master that is stopped, failed,
  paused, archived, or waiting on a question (it is his to answer
  first; the order would wait behind it past the host's three minutes);
  fewer than two updates to cover. **A master that does not answer**
  within `SUMMARY_WAIT_MS` (3 minutes): the order is over, nothing is
  archived, the press may be made again, and a late answer posts as a
  plain status. A press while an order stands, or while one is being
  made (two windows at one moment), joins it and sends nothing more. The order's own row is in the master's transcript and is left
  out of its account (`isSummaryOrder`, `rowEntry`: the lead with the
  order's id, which no sentence he typed carries): it is the press's,
  not words he wrote. A summary is the master's newest status to the
  Masters page, the menu bar and a notice (`MasterStatus.summary` marks
  it); phones are not sent one he asked for on a phone within the last
  minute (`askedOnPhone`, used up by that one notice through the
  notifier's `quietPost`, which stamps it `onScreen`; a phone is a key
  with a push registration; the host cannot address one phone apart
  from another, so with two neither is told).
- **A status kept fresh while the batch moves** (`statusWake.ts`).
  Landon: "I also want it to update more frequently." A master posts when
  it is woken, so a long stretch with no settle left its sentence
  standing while its threads moved. The same minute's pass now wakes a
  master that watches its batch when three things hold: its status is
  older than `STATUS_FRESH_MS` (15 minutes, the one constant), it has had
  no turn and no such wake for as long (`quietSince`: a master that had a
  turn inside the time had its chance to speak), and its batch holds news
  it has not read (`BatchTimeline.unreadNews`: a thread's post or
  decision, a landing, a failure, a limit, a step's end; asking moves no
  mark) or a moved finish is held for it (`<eta-moved>`,
  `SessionRegistry.holdsNotice`). A master's mark starts with its batch's
  first fact, so what its threads say from the batch's start is news to
  it, whether or not a pass has run. The wake is one
  message: the `<batch-news>` block it would read at any wake, then
  `statusFreshLine` ("Your status is 18 min old and your threads have
  moved since: the news is above…"), which asks for one plain sentence if
  the picture changed and for nothing otherwise. It takes the held stale
  line's place, so the master reads one ask. With nothing new it wakes
  nobody. It wakes only a master that is `watching`: never one in a turn,
  asking, paused, held at the cap, failed or stopped, nor one he stopped
  (it idles until its next turn), nor a sub-master (its status is its
  master's to pass on), nor one a message of his or a parked report is
  about to wake (`SessionRegistry.wakeSettled`), and never twice inside
  the interval. The line is the wake's own send's (`drainReports`'
  `line`): never held, parked or kept on disk, so a wake that does not
  start, or whose send fails, says nothing later, when it would no longer
  be true. A master with no status yet is asked for its first ("You have
  posted no status yet…"). The wake writes no row and marks nothing; the
  status the master posts is its record, and marks and notifies as any
  post of its does. Whether he is typing to the master is not known to
  the host: a master is woken by its batch's settles at any moment
  already, and a message sent into a live turn reaches it as a steer, so
  a wake that lands while he types costs him nothing. Left as they are:
  a status-only turn restarts the stall watch's 30 minutes for that
  master; after a host restart a master's last turn is read from its
  row's last change; a send the harness refuses after the held lines were
  read loses that news, as for any wake; and a master whose turn he
  stopped watches again and may be woken, as a settle wakes it. MASTER_MECHANICS tells a master to post when the
  picture changes, not only at milestones and not at every wake. Proof:
  statusWake.test.ts.
- **Time in state and why a row waits.** Each child's `BoardDigest` carries
  `since` (when it took its status: the row that set it, among the rows the
  board's tail read reaches, else `busySince` while it works) and `wait`
  (`BoardWait`): `gate-queue` with `ahead` (its merge_branch on the host's
  gate queue, `GateQueue.aheadOf` by the run's owner, pushed as the queue
  moves), `sibling` (queued for `after`, with its title), `slot` (queued for
  the running cap), `limit` (stopped on a usage limit; `until` is left for
  the resets lane to fill), and `host-link` for a child on another host
  (the board reads that one off `BatchChild.linkDown`). `waitWords`
  (src/shared/batchWords.ts) says each one.
- **The timeline.** `batch.timeline { masterId, before?, limit? }` (read;
  relayed as `link`) answers `BatchTimeline { entries, before }`, newest
  first, `limit` 50 by default and 200 at most; `before` (epoch ms,
  exclusive) asks for the next older page and is null at the start. An
  entry (`TimelineEntry`) is one of `status` (the master's words), `message`
  (his message to the master, one line of its first 120 characters, by the
  author stamp: his window, or a key that could approve), `started`,
  `landed`, `errored`, `limited` (a batch thread, `sessionId` and its
  `title` then; `text` the failure's summary), `step` (`stepId`, `title`
  its name, `stepStatus` running, passed or failed, `text` its detail; the
  land step's are its landings) and `away` (`on`, for the master's kind of
  thread). The answer's `away` (`AwayStretch { since, until }`, `until`
  null while he is still away; null when he never left) is his newest
  stretch away for the master's kind, from the host's flips, even one from
  before the master: the board marks the entries since he left under it
  (`BatchTimeline.awayStretch`). A fact's `text` and `title` are one line of at most
  `TIMELINE_LINE_MAX` (140), cut at a word. Two bounded sources (src/main/server/batchTimeline.ts): the
  master's own rows, read by its session id, and the `batch_timeline` table
  (`master_id, at, kind, session_id, payload`; master '' for the host's
  Away), written as things happen: a batch thread's first sight (`started`
  at its creation, once per master and thread; one older than its master,
  adopted, at its first sight) and its error or limit from
  the registry's metas, each landing and each step's begin and end from the
  engine, each Away flip. A page is longer than `limit` only when one
  millisecond holds more; otherwise it never ends inside a millisecond a source
  may hold more of (`mergePage`). A deleted master takes its rows with it.
- **A review in the status.** The `council` and `sol-loop` skills (the
  skills store, global) have a thread post where its review stands with
  `post_status`, in plain words that start "In review" while it runs: "In
  review: two reviewers are reading the change", "In review, second pass:
  fixing two things the reviewers found"; when it ends, "Reviewed and ready
  to merge" or "Review ended with two things left, written in my final
  message". A score may be said plainly ("at 8 and 9 of 10 after two
  passes"); no model names and no codes like "round 2 of 3" (the rest is in
  the thread's final reply): lane M6 wrote "Review round 2 of 2: Opus 9,
  Sol 7.5" there until 2026-12-07, and he could not read it. The pass
  scores and round cap still come from the first message's "Reviews
  (/council, /sol-loop)" rule (lane E1) or a later `<master-rules>`, else
  the brief. No code of its own: the line is the child's digest `state` and
  one `status-update` row per post (proof:
  src/main/server/postStatus.test.ts). The board's End review and land
  order reads the line's start (`inReview`, master/boardOrders.ts: "In
  review", and "Review round" for a thread that began before the change).
- **Needs you.** `needs_you` (a master tool, Claude and the codex bridge's
  `app.needsYou`): `title` raises an item, `clear` clears one by id,
  neither lists the open ones. It is for an act only he can do, never a
  question or a choice: the master decides those, and a rule to ask him
  nothing still holds (its description says so, `NEEDS_YOU_TOOL_DESCRIPTION`
  in src/shared/gate.ts and its bridge copy; app-bridge.test.ts). A title is at most `NEEDS_TITLE_MAX` (60)
  characters and starts with what he must do, a detail at most
  `NEEDS_DETAIL_MAX` (80); longer is refused, never cut. At most
  `NEEDS_YOU_OPEN_MAX` (5) open;
  `expiresInMinutes` drops one on its own. The items live in the batch row
  and ride `BatchState.needs` (`NeedsYou { id, title, detail?, at,
  expiresAt? }`), so `batch.get`, `batch.board` and the `batch` push carry
  them; an expired one leaves at the host's next read, and a client hides
  it at once. A raise sends one `needs_you` notice to his phone
  (`Notifier.needsYou`), unless he has the master open on a screen. The
  notice carries the item's id (`Notice.need`, `tc.need` in the APNs
  payload, the relay's notice and the hub's): the phone's tap opens the
  master's board at that row. The hub drops fields it does not name, so
  until infra/hub is deployed with `need` a hub-sent notice has none and
  the phone matches the item by the notice's words. He
  clears one himself with `batch.clearNeed { masterId, id }` (operate; the
  board's Dismiss, `Batches.clearNeed`), which answers the batch's state;
  an id that is not open changes nothing.
- **Who wrote a message.** A local socket is the owner's window on a Mac,
  but on the box it is `tc-local`, which threads use: 212 messages a
  master sent its children through it read as his. tc-local now names the
  thread whose shell runs it (`TEMP_CODE_THREAD`, as `?thread=`), the host
  checks the thread is its own (`localThreadOf`) and stamps what that
  socket writes `{ kind: 'thread', sessionId }` (userTextBy.ts). An unnamed
  local socket stays the owner's. Readers of the stamp: the timeline's
  `message` entries, Work's `ownerMessages`, quiet wakes (`turnByOf`):
  each now reads a thread's relay as a thread's.

## The view

docs/LAYOUT.md "Master" has the diagram and the rules; the board, its
head, rows and timeline, the dialogs and the add sheet are the UI thread's
(surfaces/threads/master/**). The choices, from the mock:

- **Borrowed.** The board | sash | chat recipe (SplitShell) every board
  thread uses, the chat on the right folding from a header toggle. A child row
  is an `Item` with the status vocabulary's `StatusMark`, the one map every
  row in the app reads. The opened row is the thread's own view, docked in
  place instead of a modal. The settle rows in the chat are the reports the master already
  receives.
- **The master says where the batch is.** The board's head is its status
  sentence with its age, and Ask once it is stale; one switch turns the
  board from Threads to Timeline, what happened, newest first. A board
  wide enough shows both and needs no switch.
- **Grouping by what the row needs from you.** Needs you, Working,
  Waiting, Landed, with no counts. With ten children the question you ask
  the board is "who is blocked on me", so that group leads and holds only
  what he alone can move: a question, a failure, a stopped thread, the
  thread that blocks the batch's end, what the master raised, a limit that
  stopped a thread only he can move, a failed step. A row that only waits
  sits under Waiting with its cause; a usage limit is one row, the
  threads it holds under Waiting, so the time is said once, and a limit
  the host resumes by itself is no ask: it heads Waiting.
- **The orders he types, as presses.** He typed spawn orders about 460
  times and "every thread in council, end and land" to masters. Each is
  now one press that sends the master the message he would have typed, so
  the master stays the one that acts and its chat says what it did. Rows
  can be selected, and the fleet switches then act on the selection. No
  toolbar at rest: a press is in a row's menu, on a heading's hover, in
  the + menu, or in the bar that shows only while rows are selected.
- **Two shapes of row.** A live row is two lines: the title, the model
  and the row's time in its state, then its own status line; a row with a
  task bar gives the bar line two and its status the line under it, three
  lines at one fixed height. A row that
  waits or landed is one line read down as columns. Nothing wraps; a cut
  line is whole on hover.
- **The batch's own work as rows, only when it needs eyes.** A step is a
  row while it runs, first under Working with its console open under it
  (Stop on a shell step or a publish, the two the host can stop),
  and once it failed, under Needs you with Run again. The land step is a
  row only when it failed: its landings are the threads' rows. A pending or
  passed step is not on the board; the timeline says it passed. The steps are
  edited from the ⋯ menu's When done….
- **Long lists fold.** Waiting shows what waits for a reason, then the
  queue's next three over "57 more in the queue"; Landed shows what landed
  since his last look over "64 earlier". A landing he has seen reads
  muted.
- **One sheet for a child's identity.** Type, model, effort, context, host
  and an optional sibling to wait for. The same shape serves the button
  and the master's own tool call.
- **Every host on one board.** The rows are the batch's children on every
  host the renderer knows, a child on the box beside one at home; a row
  away from the master's host carries that host's glyph, and sits under the offline tint while
  that host is out of reach. Every action, the menus and the archive go to
  the row's own host; the add sheet starts a child on any linked host.
- **Land stays first.** The rules dialog pins the land step at the top,
  as the engine runs it: no move or remove of its own, nothing moves above
  it, and the add picker never offers it.
- **A landed row says only when.** Its clock says when it landed; a
  thread that never lands says its summary, a master its status. No
  glyph: a mark that only says "nothing is happening" is noise
  (docs/DESIGN.md "Status vocabulary").
- **An opened child shows at once.** Back and the title draw from the
  board's row; the transcript's skeleton holds the body until the host has
  answered for the thread's rows (the store's `loaded`, or a `loaded` load
  phase), never a blank body for a child the board knows only by its meta.
- **The board comes with the batch.** It shows while the batch has a row,
  a step runs or the master has raised something for him (`boardShown` in
  master/useMasterModel.ts). A master with nothing in its batch is its
  transcript alone, as any thread, and its thread menu holds New batch
  thread… and Add existing thread…; its steps are written with
  `batch_rules` and stated in its chat, the rules dialog coming with the
  board's ⋯. The first child brings the board with the chat open, fading
  in; the batch emptying takes it away at once, or when its last running
  step ends.
- **The board folds too.** The Board toggle gives the pane to the chat;
  a strip above the composer then says the status and what needs him, and
  brings the board back.
- **Left out on purpose.** No cost column, no counts (none in the title
  bar), no badges on the title. A task bar is on a Working implementation
  or orchestration row that works plainly, seated on line two with `3/7`
  and the chevron right after it, the row's status on the line under it, every bar on the board one width (35%
  of the board pane, 160px at least), its task list folded until he opens
  it (docs/LAYOUT.md "Master"); every other live row with tasks ends its
  line in `3/7`, and a one-line row has neither. The phone's MasterBoard
  rows keep the tally alone. The type is the row's glyph, its word in a
  tooltip. On hover the row offers Message, the one verb its state calls
  for and ⋯; a stopped or paused row under Needs you shows its Resume or
  Continue at rest; everything else is the row's menu.

Files: surfaces/threads/MasterView.tsx (routed when the session is a
master, whatever its type: the head, the list, the timeline pane, the
fold, the presses of the rows that are not threads), master/useMasterModel.ts
(`useBoard`: `batch.board` on mount and every 45 s while the pane shows,
then the `board`, `batch` and `board-status` pushes through
`batchFromPush` and `foldBatchPush`; `BatchHolder` and its readers
`useMasterStatus`, `useBatchStep`, `useBatchView`; `boardLayout`, the
list's rows that change only when one joins, leaves or moves group, plan
or host), master/boardModel.ts (the groups, `waitOf`, `boardGroupOf`, the
folds, `limitRows`, `boardItems`), master/boardParts.tsx (`StatusHead`,
`GroupHeading`, `FoldLine`, `StatusStrip`), master/MasterRow.tsx and
master/rowBody.ts (`boardLine`, `rowClock`, `rowStatus`),
master/BoardRows.tsx (`StepRow`, `NeedRow`, `LimitRowView`),
master/accountModel.ts, master/AccountRows.tsx, master/feedSeen.ts,
master/timelineModel.ts and master/useTimeline.ts,
master/boardView.ts (what is kept per master),
components/cutTip.tsx, master/taskFold.ts, master/steps.ts (`stepState`,
`stepDetail`), master/RulesDialog.tsx, master/board.preview.tsx over
master/boardFixture.ts (the static previews for `ui:preview`: BoardSmall,
BoardTimeline, BoardWide, BoardLarge, BoardLargeLanded, BoardStale,
BoardFolded, BoardNarrow, BoardLoading, BoardReadFailed and the part
previews) and master/BoardRows.fixtures.tsx, master/AddThreadDialog.tsx,
lib/masterThread.ts (`isMasterThread`, the renderer's read of the flag on
the thread).

## The wire

- Sessions: `is_master`, `master_id`, `after_id`; `SessionMeta.isMaster`,
  `.masterId`, `.after`; the `queued` status in `SessionStatusSchema`.
  Projects: `master_thread_id` stays in the table, read once and never
  written; `ProjectMeta.masterThreadId` left the wire (gen:swift ran).
- `session.create { masterId?, after?, queue?, startedBy? }` (operate),
  `session.start { sessionId }` (operate), `session.setMaster { sessionId,
  master }` (operate), `batch.get`, `batch.board` (the board in one answer:
  children, a digest each, the state; src/main/server/boardDigest.ts) and
  `batch.children` and `batch.timeline` (read),
  `batch.setRules { masterId, rules }`, `batch.stopStep { masterId,
  stepId }`,
  `batch.clearNeed { masterId, id }` (the board's Dismiss), `batch.adopt
  { masterId, sessionIds }` and `batch.archive { masterId, which }`
  (operate)
  (src/shared/contract-batch.ts: `BatchRulesSchema` with `steps:
  BatchStepSpec[]`, `BatchStep` with its spec's id, name and kind and its
  telemetry, `BatchState` with `rules`, `steps`, `held`, `blocked`,
  `finishedAt`, `needs`, `BatchAdoptResult`, `MasterStatus`, `BoardWait`, `BatchTimeline`), `app.batchGate`, `app.batchRules`, `app.adoptThread`,
  `app.archiveThreads` and `app.needsYou` (local, the codex bridge), the cross-host
  `thread.start` args' `masterId`, `thread.pause`, `thread.resume`,
  `thread.archive`, `thread.adopt` and the `crossHost.landing` report
  (src/shared/contract-crosshost.ts; `BatchState.children` and
  `blocked.why: 'unreachable'` in contract-batch.ts), the peer methods
  `publish.start` / `publish.stop` under the `publish` offer
  (src/shared/contract-publish.ts).
- Pushes: `batch` (every client, coalesced), `board` and `board-status`
  (the sockets watching the master), the ordinary `session` meta
  on a pin change and with its `activity` line for a queued row.
- The Swift contract carries `queued`, `GateNotice`, the `batch` push and
  the batch types (`BatchState` with its `Children`, `BatchStep`,
  `BatchStepSpec`, `BatchRules`, `BatchLand`, `BatchThen`,
  `BatchAdoptResult`, `SessionBatchResult`, `TimelineEntry`,
  `BatchTimeline`, the `status-update` row), and the methods `batch.get`, `batch.timeline`,
  `batch.setRules`, `batch.stopStep`, `batch.adopt`, `batch.archive`,
  `session.setMaster` and `session.batch`. The phone's master opens on its
  Board (docs/IOS-DESIGN.md "Master: the batch is the hero"): the rows in
  four groups, the foot with the steps and the running step's console, the
  bar's + Thread and fleet switches, the Rules, add, adopt and archive
  sheets, and the pin for any key that can operate. The client lands the push at most
  twice a second and asks `batch.get` every 5 s while the board shows. On
  Home a queued root is not under Running (`HomeModel.isLive` counts running
  and starting only).

## Proofs and tests

- `bun run script:e2e-master-start` (scripts/e2e-master-start.ts, the
  registry in one process, haiku threads): a Work thread asked in plain
  words starts a master; it is a Work master of the same workspace with
  `adopt_thread` and no `batch_rules`; it starts one thread of its batch
  and reads its answer. work/links/masterStart.test.ts holds each start
  path, the refusals and the bridge's declared argument.

- `bun run script:e2e-master-batch` (scripts/e2e-master-batch.ts) is the
  whole flow in one process: a scratch repo with a bare origin, every gate
  step stubbed, haiku threads against the real provider. A chat thread
  pinned with `session.setMaster` (a second master of the same project
  beside it, with an empty batch of its own) writes its steps with
  `batch_rules` (land, gate, release and a shell smoke test) and starts
  four children of three types with its own `app_start_thread` calls (one
  `after`); three start at once and the `after` child queues with its
  line; a thread created with a child as `startedBy` inherits the
  masterId; `batch.adopt` takes a loose thread and refuses the second
  master; `list_agents` marks the rows `thread`; the master is watching,
  not idle, while the batch is open; settles wake the master, the waiting
  child is answered through `answer_agent`, the plan child reports once,
  the `after` child starts only once its sibling is idle after a turn;
  child a lands through `merge_branch` held then merged; a chat that is
  not the master starts a Fable THREAD and is refused a Fable SUBAGENT
  while the master's `spawn_agent` is not; with every child done the
  engine runs the steps on its own, the shell step last in the project
  checkout with its lines in the log, rows "Batch done" on the master,
  wakes it with a `<batch-report>` and the master idles; then `batch_gate`
  starts the run and its `<batch-report>` names the tag and `batch.get` shows every step passed; `batch.archive
  done` archives the four children and leaves both masters. ALL PASS on
  the box on 2026-10-22.
- `bun run script:e2e-batch-child-actions` (scripts/e2e-batch-child-actions.ts):
  a haiku master pinned with `session.setMaster` and three haiku batch
  threads (working, queued `after` it, done). In a real turn the master
  stops the queued thread with `interrupt_agent` (it leaves the queue
  unstarted, archived) and archives the done one with `archive_threads`,
  and has no way to delete; the person's Stop idles the working thread,
  Remove from queue archives a second queued thread, and Delete on the
  working thread stops and removes it while the dequeued one never
  starts. ALL PASS on the box on 2026-11-05.
- `bun run script:e2e-queue`: six haiku threads start at once (no cap),
  `after` holds and releases.
- `bun run script:e2e-batch-gate`: a pinned master, two haiku children,
  one typecheck stubbed red then green, then `batch_gate`.
- `bun run script:e2e-batch-gate-report` (scripts/e2e-batch-gate-report.ts):
  a sonnet master and a gate held open by the proof. `batch_gate` answers
  "Started: …" and the master's turn ends with the gate still running; a
  second call answers "Already running …" and starts no gate; the gate let
  go, the release runs and the `<batch-report>` wakes the master into a
  turn that settles. ALL PASS on the box on 2026-12-06.
- `bun run script:e2e-batch-landing-order`
  (scripts/e2e-batch-landing-order.ts): no model and no window; the real
  registry, engine, `merge_branch` landing and gate queue on a scratch
  repo with a bare origin. Two threads call `merge_branch` back to back in
  a batch with two each-landing shell steps, a gate and a smoke step: both
  land (the second rebased), the four each-landing runs come before the
  gate and the smoke step, the end runs once. ALL PASS on the box on
  2026-12-07; on the engine before the hold moved, the gate ran between
  the second landing's two steps.
- `bun run script:e2e-batch-all-at-once`
  (scripts/e2e-batch-all-at-once.ts): the same shape, a batch that lands
  all at once. Three threads are held on one master; at the end the first
  merges as held, the second is rebased, typechecked again and merged, and
  the third, which conflicts, is named with its file and stays held, with
  nothing gated; its thread rebases by hand and lands again, and the gate
  and a smoke step run once on the head that holds all three. ALL PASS on
  the box on 2026-12-07; before the fix the end stopped at the second
  branch.
- `bun run script:e2e-master-board` (scripts/e2e-master-board.ts, after
  `electron-vite build`): the board live, in a built window on its own
  data linked to an isolated box, over a small batch on a scratch project
  whose gate script is red until a file is there. The threads are real
  harnesses with their real tools; only the model is scripted
  (scripts/journeys/lib/fakeProvider.ts). In one window it never reloads: the
  master writes its status with `update_notes` and the head shows the
  sentence and its age, then a second one, the first moving to the
  timeline; a thread commits on a branch and lands it with `merge_branch`,
  and its row moves to Landed, one line, its clock the time it landed;
  the last thread settles, the steps run and the gate fails, a row under
  Needs you saying "Tests failed" with Run again, and the timeline says
  "Landed" with the title and "Gate failed"; with the gate mended, Run
  again sends the master his message, the scripted master answers with
  `batch_gate`, the gate passes, the row leaves and the
  timeline says "Gate passed". The window logs no error. Pictures of each
  stage land in `--out` (default /tmp/tc-master-board).
- Unit tests: rules.test.ts (the tri-state, the master flag),
  orchestration.test.ts (the table by role, supervision, settle reports to
  the master and the starter, `settleTargets`, `batchMembershipOf`, the
  refusal wording), apptools.test.ts (no policy for threads, the catalog
  refusals, `masterId` and `after` from a master and inherited from a
  batch thread), remote/crossHostThreads.test.ts (`startedBy` and
  `masterId` over `thread.start`), db-master.test.ts (the flag's
  round trip, the one-time copy of the project pin), scheduler.test.ts
  (`after` alone), batch.test.ts (the steps list and its refusals, the
  legacy row, a new list keeping telemetry, shell steps passing, failing,
  stopped, each-landing and at a restart, adopt, archive, the blocked
  case, the all-at-once merge and its refusal, the telemetry, the push
  throttle, the deploy's restart, the publish's restart, `batch_gate`
  answering at once and reporting, `deploy_watch`),
  contract-batch.test.ts, sessions-batch-actions.test.ts (every action
  over every kind of batch thread: the master's interrupt_agent and
  archive_threads, the person's Stop, Archive, Delete and Remove from
  queue on a working, queued, booting, done, plan-started and adopted
  thread and one with subagents, and the refusals' words),
  crossHostAgents.test.ts (a far batch thread a batch thread started,
  stopped and dequeued by the master; one deleted on its host leaving the
  batch), sessions-master.test.ts (the watching master,
  the steer and `wait_for_agent` on it, the pause cascade, the batch
  following the starter, `setMaster`, archive), sessionBatch.test.ts,
  planFlow.test.ts (the build's inheritance), remote/macPublish.test.ts, remote/peerPublish.test.ts,
  contract-publish.test.ts, hostJobs.test.ts (`train: false`), gate.test.ts
  (the Mac-only skips), gateRun.test.ts (`--push`), threadBatch.test.ts,
  gateQueue.test.ts, mergeReview.test.ts, projectPreamble.test.ts; the
  renderer's useMasterModel.test.ts, MasterView.dom.test.tsx, the board's
  own under surfaces/threads/master/ (boardModel.test.ts: the groups, the
  folds, the limit rows and the list; rowBody.test.ts: `boardLine` and
  `rowClock`; timelineModel.test.ts and useTimeline.test.ts: the pages, the
  lines, "You left", the reads; taskFold.test.ts, steps.test.ts,
  boardActions.test.ts, agentSummary.test.ts, rulesEdit.test.ts;
  boardParts.dom.test.tsx: the head, its two widths, stale and Ask, the
  folds' lines, the strip; BoardRows.dom.test.tsx and StepRow.dom.test.tsx:
  the step, need and limit rows; Timeline.dom.test.tsx,
  boardView.dom.test.tsx, cutTip.dom.test.tsx, the MasterRow.*.dom.test.tsx
  set, useBoard.dom.test.tsx, useAgentSummaries.dom.test.tsx and the
  dialogs'), batchNeeds.test.ts's `clearNeed`,
  GateCard.dom.test.tsx, TabIndicator.dom.test.tsx, ThreadBanners.test.ts,
  WorkingStrip tests, ThreadHeader.test.ts,
  WorkspaceSessions.dom.test.tsx, useThreadMenu.dom.test.tsx and
  threadActionFailure.test.ts. MasterView.dom.test.tsx's "Stop, archive
  and delete a batch thread from the board" drives the row menu on two
  fake hosts: Delete on the box's thread reaches the box alone and the row
  leaves at once, a refused Delete and a failed Remove from queue toast
  the reason, Archive all names the thread it left behind, and Stop on a
  subagent line stops that subagent alone.

None of the proofs that boot harnesses are in the release gate.

## Not yet

- A job's master that runs in no repo runs its steps in the one its batch
  landed in. A batch in two repos has no checkout for a step of its own:
  each project runs its own ship steps. `restart_elsewhere` is not a job's
  master's yet (agents/master-threads.md "A master that carries a job").
- A master starts only on its own host (`MASTER_HERE_ONLY`), so a Work
  master on the box cannot start a marked code master on the Mac; it
  starts plain batch threads there, and a code master in the box's copy of
  the workspace.
- A far batch child is counted, paused, stopped, archived, adopted and
  landed from the master's host; a thread that child starts on ITS host (a
  far plan's build) joins the batch there and is not seen by the master's
  engine. One deleted on its own host leaves the master's batch at the
  next refresh (a `thread.list` answer that omits it), which runs once the
  local children are done.
- A far child's "done" is its host's `done` or `idle`; the engine cannot
  read a completed turn over the link.
- A thread outside any batch passing `after` to `app_start_thread` has it
  dropped; the tool description says it is for a master.
- `batch.stopStep` stops a shell step and the publish; a gate or release
  step runs to its end.
- `each-landing` is for shell steps; a gate on every landing is a shell
  step that runs it.
- A thread pinned mid-turn gets the batch tools whole at its next turn
  start; a chat that pins itself finds them behind tool search in the turn
  of the pin. The edit rule is asked at each call, so it never waits.
- The edit rule holds Edit, MultiEdit, Write and NotebookEdit on Claude
  alone; the shell is not held, and a Codex or Muse master has the rule in
  words only.
- A sub-master's "land only" is its starting steps and a line of prompt;
  `batch_rules` refuses it nothing.
- The publish step's progress counts the script's phases and the deploy
  step's box-update's stages; a line neither script prints as such adds
  nothing to the count.
