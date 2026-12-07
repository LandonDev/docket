# Background work and watching: a structured wait on the session row

## What a thread is running: the words, alive or stuck, and its output

A thread busy without talking (a long command, a background command, a
monitor, a wait on subagents or batch threads, a landing) says what it runs
or waits on as one line, never "Watching". The line and the times behind it
are `SessionMeta.busyWith` (`BusySchema`, src/shared/events.ts): `line`,
`since`, `item` (the row a press opens), `quietSince`, `neverPrinted`,
`notStarted`. Every client draws that line; none composes its own.
`statusDetail` and `activity` keep the older shape (the subject alone for a
watching row) for a reader that still says "Watching" in front.

- **The words** (src/shared/runWords.ts, src/shared/watch.ts `busyLine`).
  A command is named by the model's own description with its first verb
  turned: "Run the commit-tier gate" reads "Running the commit-tier gate",
  "Wait for M0's passed line" reads "Waiting for M0's passed line", a
  "Start …" reads "Running …" (`runPhrase`). A command the model gave no
  description (the CLI then labels it with the command line, the guard's
  marks in front) is named by its shape, never by its loop (`commandName`,
  `runLabel`): `until grep -q X F; do sleep` is "Waiting for F", a loop
  that asks an address "Waiting for localhost:5173", `tail -f F` "Following
  F", `sleep 45` "Waiting 45s", `cmd > F.log` "Running cmd (F.log)".
  Several things: one is named and the rest counted ("… and 2 more"); the
  one named is the item that went quiet or never started, else the oldest
  doing work (never a waiter or a follower, `isWaiter`), `headItem`. A wait
  on subagents names the first by title ("Waiting on Council Opus on the
  frame r1 and 1 more"); a master's batch is counted ("Waiting on 3 of 7
  threads"). A landing leads with the word: "Landing, in review",
  "Landing, behind 2 in the queue", "Landing, running the checks",
  "Landing, merging" (`landingWords`; mergeReview.ts says each stage to
  `registry.setLanding`). A line is at most 100 characters
  (`BUSY_LINE_MAX`), cut at a word.
- **Rows** (`SessionMeta.background`). `tasks` also lists the shell
  commands the open turn waits on, once each is 10 seconds old
  (`foreground: true`, id `call:<callId>`; src/main/server/runItems.ts
  `RunsInFlight`, kept from the live event stream, so a call whose harness
  restarted is never shown as running). A command that moves to the
  background (a steer) keeps its start: one item, one age. `ended` lists
  the tasks that settled in the last 10 minutes with how (`finished`,
  `failed`, `stopped`; `EndedRuns`). A foreground row never holds the
  thread, has no Stop of its own, is no background call to the process
  guard, and never makes Activity the right panel's first section. A wait
  on agents keeps one start across a `wait_for_agent` that timed out and
  was called again within a minute.
- **Alive or stuck** (src/main/server/runWatch.ts, `RunLife` on each task).
  The host stats, every 5 seconds, the files whose growth says an item is
  alive: its own output, the logs its command sends output to, and for a
  wait loop or a follower the file it watches (never its own output). It
  keeps when they last grew and the item's longest gap. An item is quiet
  (`quietSince`) when they have not grown for the longer of 10 minutes and
  three times its longest gap so far, 30 minutes at most, and 30 if it
  never printed (`quietSince` in runWords.ts). A wait loop with no file, a
  monitor and a server (by its label or command, or a `port` row on the
  thread's ledger) are never quiet, only old. A command of the open turn
  for which the Claude CLI names no task within a minute is `notStarted`
  (a hook that hung): only on a host whose CLI has been seen to name one.
  `count` is the pair a tool printed last ("[79 / 94]", "212 of 800";
  `countOf`), never an estimate. The wire moves only when a fact changes:
  a first output, a quiet's start or end, a count at most every 15 seconds,
  and the last-output time at most once a minute. An item whose output the
  host cannot see carries no `life` at all, and its row says nothing of it.
  A stale watch (`isStaleWatch`: the banner, the amber) is a quiet or
  never-started one, not one that is old.
- **Where output is** (src/main/server/runFiles.ts, taskLog.ts,
  runOutput.ts). Claude's CLI writes every shell command's output,
  foreground or background, and a monitor's events, to
  `<tmp>/claude-<uid>/<cwd slug>/<session id>/tasks/<task id>.output` from
  its first line; a foreground call's file is deleted at its end, when the
  tool result holds the whole of it. The driver tells the host the task of
  each call (`DriverCtx.observeRun`), so the host can find a foreground
  call's file. Codex and Muse write no file and stream the output
  (`item/commandExecution/outputDelta`, `item/delta`): their drivers hand
  each piece to `observeRun` and the host keeps the last megabyte per
  running call in memory until its result lands. `session.taskLog` takes
  `source`, an index into the task's `sources` (the logs its command names
  and the file a waiter watches, by name, then "Output"); a log is read
  only under the thread's folder or a temp folder (`readableLog`). It
  answers `lastAt`, when that source last grew.
- **Not done here.** A command the Bash tool's 10-minute limit moved to
  the background is still left out of the list by the Claude driver (its
  `foreground` set: the CLI's bookkeeping for those is unreliable). A
  background agent's and a workflow's own output are a transcript, not a
  log: they open as threads. No percent and no time left: only how long a
  thing has run (lane T1 owns estimates).

## The older account: tasks, the steer move, waits and the Activity section

- The claude driver keeps every live background task as an item
  (`BackgroundTaskSchema` in src/shared/events.ts: id, the model's label,
  `kind` shell | monitor | agent | workflow | cron | other from
  `kindOf(task_type | type)`, `startedAt`, the Stop hook's `command`, the
  starting call's `callId`; a session cron is `cron:<id>`) and emits
  `background-tasks { tasks, items }` whenever the items move (`tasks`, the
  labels alone, stays for old rows, the phone and the MCP facade). The
  registry folds it into `SessionMeta.background` (transient, like
  `activity`): `tasks`, `agents` (live subagent ids), `batch { out, total }`
  for a pinned master's local children, and `watchingSince` (set when a
  status moves the row into watching). A child's status change re-pushes its
  non-root parent and its master. The legacy activity line is `watchLine`,
  "Waiting on <watchSubject>" (what a current reader draws is `busyWith.line`,
  above): `watchPhrase` names one task alone by its
  label and one subagent alone by its title, and counts anything more ("3
  subagents, a monitor"; the strip, `wait_for_agent` and the settle report
  read the same words; src/shared/watch.ts, with `STALE_WATCH_MS`
  30 min and `isStaleWatch`), "Waiting on the batch's steps" for a master
  with nothing out. A running turn a `wait_for_agent` holds (the meta's
  `awaiting`) says its agents by title in its activity and `statusDetail`,
  "Waiting on Review the payment flow" or "Waiting on Review the payment
  flow and 1 more" (`waitingOnLine`, `statusWordsOf`; an id `env_…:<sid>` reads by its bare
  `<sid>`), and a parent below the root re-words when its child's title
  lands.
- A steer moves the running command into this state. While a person's
  message sits unread in a live turn, the registry sends each top-level
  shell command or subagent call that has run for 5 s to the background
  (src/main/server/steerMove.ts: `movesOnSteer`, `STEER_MOVE_FLOOR_MS`,
  `CallsInFlight`; sessions.ts `armSteerMove`, `backgroundRunning`;
  `DriverHandle.backgroundCall`, claude's `query.backgroundTasks(toolUseId)`
  and Muse's `task/background`). The call's result reads "Command was
  manually backgrounded", the model reads the steer at its next request,
  and the command runs on as a background task with its `callId`: it holds
  the thread in Watching, shows in Activity, can be stopped there, and
  wakes the thread with its result. A command the Bash timeout
  backgrounded is different and still holds nothing (the driver's
  `foreground` set; a steer's call is in `moved`). The process guard
  spares the moved call's processes (`ProcessGuard.spare`, told before the
  harness is asked). On Claude Code the model is told on that result that
  the command still runs and must not be started again, waited on or
  polled (`STEER_MOVED_NOTE`); Muse tells its own model, keeps the call's
  row open until the command ends, and its driver lists the task itself
  (`movedTasks` in drivers/muse.ts). Never moved: a call under the floor, one already
  `run_in_background`, a subagent's own calls, an app or MCP tool
  (`batch_gate`, `merge_branch`, `mac_run`), and any call on Codex, which
  has no such request. The whole account, its proof and its limits:
  [docs/box.md](../box.md) "A steer moves the running command to the
  background".
- A wait is a state of the turn, never a transcript row
  (surfaces/agentSteps.ts): while open, `isHiddenTool` hides it and the
  working line says `waitLine` (its `wait` phase, fed by TurnEnd when
  nothing after the wait speaks or runs: `openWaitOf`); once it returns, each agent
  it returned on (`waitOutcomes`: done, idle, watching, waiting, failed,
  error, stopped, paused) folds into the run as an `AgentStepRow`,
  "Finished <title>" (Failed, Needs you, Stopped, Paused by state), the
  same step a report draws; a steered, aborted, timed-out or refused wait
  leaves nothing. A batch spawn draws one `SpawnChildRow` per stamped
  child. Every agent row names its agent by `agentTitle`
  (lib/agentTitle.ts).
- `session.stopTask { sessionId, taskId }` (operate) stops one task through
  the SDK's `query.stopTask` (`DriverHandle.stopTask`); `session.taskLog
  { sessionId, taskId, from? }` (read) answers `TaskLog` from
  src/main/server/taskLog.ts: one of its sources ("Where output is", above),
  tailed by portLog.ts `readTail`, else
  the call's output in the transcript, else `none`. Neither is in the
  phone's subset. The desktop transcript folds a `background-task` settle
  into the run it woke as one step (`Block.task` in fold.ts, "Task finished
  <label>" through `TaskStepRow`), never a row of its own, beside the
  subagent reports, spawns and host notices that fold the same way
  (`isFoldedStep`, docs/TRANSCRIPT.md "Thinking, closing lines and
  notices"); the event also feeds the digest and the phone.
- A root idle or done whose `background.agents` is non-empty reads
  "Waiting on a subagent" / "Waiting on N subagents" wherever `threadStatus`
  or the rail's `rowState` decides (`settledWithAgents`,
  lib/threadStripModel.ts), and the fleet header counts it on its own
  ("1 waiting, 1 done").
- The title bar's agents cue (chrome/AgentsCue.tsx, left of ⋯): while any
  subagent of the thread on screen (the one its pane shows,
  `useShownThreadId`: a master's open child) works, watches, waits or is queued (by
  `parentId`, any depth; a master's batch is its board's), a quiet 24px
  control (`ROW_CONTROL`): the loudest state's glyph, one 12px provider mark
  per distinct provider of the live agents (`HarnessIcon`, a Meta model's
  maker's mark; one drawing once, `markDrawing`; at most four, then "+N"), and "3 agents", or "1 needs you"
  in amber while one waits; its line "Agents: 1 needs you, 2 working on
  Claude Code and Codex"; working is the still dot while the thread's own
  turn runs; a new count morphs (`MorphText`); a click opens
  or closes the right panel on Agents, pressed whenever the open panel
  draws Agents, by name or as its default (RightPanel reports the section
  it draws, `useShownSection` in lib/rightPanel.ts; `useAgentsCue` in
  lib/threads/agents.ts, woken only for a change in that thread's tree).
  The Agents rows end with a model line: logo, model, effort and context
  window (`ModelLine`, surfaces/threads/ModelMark.tsx).
- Renderer: `lib/activity.ts` joins the meta's `background`, the thread's
  dev servers (its tree's ledger rows and the runs the pane started for it,
  `threadServers`) and its running Mac calls into
  `activityRows` (a master's batch as one row, then oldest first; never a
  row for subagents, which the Agents section lists; a background shell that opened a listed dev server is
  that server's row, matched by call id, else by command; `rowStale`, `hasActivity`, `stopActivity`, `stopAll` =
  `session.killBackground`). `surfaces/threads/ActivitySection.tsx` is the
  right panel's Activity section: 28px rows (glyph, label, the age, Stop;
  a failed Stop toasts), a shell or a monitor row folding open onto its command and its
  `session.taskLog` output (a failed read says so), a dev
  server row the dev servers pane. The slot above the composer (`WorkingStrip`, its rule
  `composerSlotOf` in lib/threadStripModel.ts) holds only the open turn's
  elapsed time and Stop while it works or waits, and the held rows (paused
  with Stop and Continue, stopped with Resume, queued with Start now); a
  watching thread leaves it empty and the transcript's closing line under
  the last settled turn says the thread's line ("Running the commit-tier
  gate and 2 more", its lead in the word's weight) with its age and, in
  amber, only that it has gone quiet (", no output for 11m") or the lead
  "Not started", and opens Agents when it waits on subagents, else
  Activity (`watchSection` in lib/rightPanel.ts; `WatchingLine` in
  surfaces/transcript/TurnEnd.tsx, `onOpenActivity` through AgentTranscript).
  The thread on screen is left out of the paused banner (every thread has
  the slot, an orchestration parent's too, and no transcript draws the live
  turn under it) and out of the
  recovery banner for its own failure (its FailureCard has Continue; a
  failed descendant keeps the line). A watch is
  stale (`isStaleWatch`: the amber, the banner, which says "Quiet") when what
  its line names has gone quiet or never started (against a host that sends
  no `busyWith`: past `STALE_WATCH_MS` on the thread's own tasks alone), and
  Stop all
  (`session.killBackground`) ends only the thread's own background work;
  `chrome/ThreadBanners.tsx` `staleWatchers` adds one banner for the other
  roots of the project watching stale.
