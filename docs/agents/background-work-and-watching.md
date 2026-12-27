# Background work and watching: a structured wait on the session row

## What a thread is running: the words, alive or stuck, and its output

A thread busy without talking (a long command, a background command, a
monitor, a wait on subagents or batch threads, a landing) says what it runs
or waits on as one line, never "Watching". The line and the times behind it
are `SessionMeta.busyWith` (`BusySchema`, src/shared/events.ts): `line`,
`since`, `item` (the row a press opens), `quietSince`, `neverPrinted`,
`notStarted`, and what the host last saw of the item the line names:
`lastOutputAt` (with `lastFrom`, the source it is of), `count`, `watches`. Every client draws that line; none
composes its own. After the line comes its age, then one fact that says
whether the thing is alive (`lineFact` in runWords.ts; the phone's twin
is ios/TempCodeClient/Sources/TempCodeClient/Rendering/RunWords.swift): the count its
tool printed while output is fresh ("428 of 1471"), else "last output
just now" or "last output 4m ago" (a wait's file: "written 4m ago"), and
in amber only once it is quiet ("no output for 11m"); nothing where the
host sees no output (a wait on agents, a landing). A wait says only that
its file was written, never the count in it, which is another command's.
"Just now" lasts 90
seconds (`FRESH_MS`), longer than the minute the wire holds a last-output
time, so a command that prints without a stop never reads "1m ago".
`statusDetail` and `activity` keep the older shape (the subject alone for a
watching row) for a reader that still says "Watching" in front.

A model's own sleep (Codex's `sleep` item, the `sleeping` phase) is a wait
by design: its line is "Waiting 30m" with `since` and `until`, never quiet
and never stuck while it holds (sessions.ts `statusWordsOf`, the notifier's
`sleepUntil`). A turn Codex starts by itself is a running row, so the idle
sweep never puts it down, and a command the model left running to poll
later (a Codex exec session) holds the harness from the sweep
(`DriverHandle.holdsHarness`, sessions.ts `holdsHarness`);
docs/agents/provider-traffic.md "What Codex 0.177.1 sends".

A thread whose harness lists a task or a cron reads watching, never idle:
only the driver's own word, once the list is empty, settles it
(`masterIdle` and an unpin leave such a row alone). The harness is held by
the work itself, not by the status: docs/box.md "Work under an idle harness"
says what holds it and what ends each hold.

A task the model forgot would hold its thread for as long as the CLI lists it,
so the Claude driver asks about it in one short hidden turn ("Checking
background tasks": `checkForgottenTasks`, drivers/claude.ts). At a turn's end it
asks about a task 10 minutes old, and again after 30. While the thread watches, a
look every 10 minutes (`startForgottenTimer`) asks once a task is 45 minutes old
(`UNASKED_AFTER_MS`) and 45 after the last ask: such an ask is a turn nobody
waits for, and nearly all of them end nothing. So a forgotten task can hold its
thread for up to 55 minutes. Each ask is a whole model turn, so the threads one look
finds go into one line (`forgottenLine`) and are asked one at a time, 5 s apart
(`FORGOTTEN_GAP_MS`): a host restart makes every thread's tasks old at the same
look. A thread keeps its place through later looks, and loses it when a turn
begins, its task ends or its harness goes.

- **The words** (src/shared/runWords.ts, src/shared/watch.ts `busyLine`).
  Every reading here runs on the host's main thread at each look at a thread, so each is linear in what it
  reads and reads at most the first 16 KB of a command (`COMMAND_READ_MAX`) and 1 KB of a label
  (`LABEL_READ_MAX`): the old loop pattern was cubic (40 s on a 56 KB command), and runWords.test.ts holds every
  reading to 50 ms on 500 KB of hostile text.
  A command is named by the model's own description with its first verb
  turned: "Run the commit-tier gate" reads "Running the commit-tier gate",
  "Wait for M0's passed line" reads "Waiting for M0's passed line", a
  "Start …" reads "Running …", a "Watch for …" reads "Waiting for …" and
  any other "Watch …" reads "Following …", so "Watching" leads no line
  (`runPhrase`). One that never started reads "Not started: read the
  run's final reply" (`notStartedLine` in watch.ts, both lines' one
  source; the colon is the lead's, drawn in amber). A command the model gave no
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
  threads": the threads out over the pass now on, not every thread the
  batch ever held; master-threads.md "A pass"). A landing leads with the word: "Landing, in review",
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
  what settled in the last 10 minutes with how (`finished`, `failed`,
  `stopped`; `EndedRuns`): background tasks, and a command of the open
  turn that had been a row (`RunsInFlight.closed`: its result finished or
  failed it, a settle under it stopped it), so a reader of its output keeps
  it when it ends. A call an approval card stands for (its `callId`; a
  card that names none, the newest open call only when it asks about a
  shell tool; and any call made while the card waits) is no row until the
  turn runs again, and then starts its clock; a command already running
  beside it stays listed, with its own start, while the thread waits. Never a command that only moved to the background: the
  harness lists that as a task, or its result is the Bash tool's receipt
  for one it moved (`detached`: the whole first line, id and file). A
  command the Bash tool's 10-minute limit moves is listed as a background
  task from the CLI's move signal (`task_updated.patch.is_backgrounded`: the
  Claude driver takes it out of its `foreground` set and lists it with its
  start and its call), so the thread reads as watching it, not idle. A foreground row never holds the
  thread, has no Stop of its own, is no background call to the process
  guard, and never makes Activity the right panel's first section. A wait
  on agents keeps one start across a `wait_for_agent` that timed out and
  was called again within a minute.
- **Alive or stuck** (src/main/server/runWatch.ts, `RunLife` on each task).
  The host looks, every 5 seconds, at the files whose growth says an item is
  alive: its own output, the logs its command sends output to, and for a
  wait loop or a follower the file it watches (never its own output). Each
  look goes through the same guarded open as a read (below): a log behind
  a link out of the allowed folders says nothing of its life or its count. Such a file is
  unseen (`UNSEEN` in runWatch.ts), never silent: what the host cannot see
  is no sign either way, and when the command's standard output goes to an
  unseen file its own empty output is none either, so the item has no life
  to judge and is never quiet. While any stream the run is known to write
  is unseen, no verdict of quiet is given at all (a readable stderr file
  that stays empty beside a hidden stdout log says nothing of the work),
  and that holds too when stdout goes to a path the host cannot name
  (`> "$BUILD_LOG"`: the watch keeps that hidden stream with the item);
  what the host saw grow still shows. A command whose stdout or stderr
  goes where the host cannot read (`/dev/null`, a place outside the
  thread's folders) takes no sign of life from its own empty output: its
  life is its readable logs, and with none it says nothing and is never
  quiet. Which files are a command's at all is the rule below ("Accepted
  forms"): a line the host does not read whole names none, and one that
  still sends output somewhere (any redirect or pipe) is blind
  (`CommandShape.blind`): never judged quiet from files, stdout or stderr
  alike. A file a wait watches that the host has never
  seen (a marker written at the end, `build.done`) is no sign yet: the
  wait is old, never quiet, until it appears. A file a wait watches that
  is there is shown as itself from the first look: its own last write,
  though that was before the wait began or the file is empty (a wait
  joined to a check already running). It
  keeps when they last grew and the item's longest gap. An item is quiet
  (`quietSince`) when they have not grown for the longer of 10 minutes and
  three times its longest gap so far, 30 minutes at most, and 30 if it
  never printed (`quietSince` in runWords.ts); the delay runs from the
  later of the last growth and the item's start, so a wait on a file last
  written before it began is not quiet at once, and then says the file's
  real age. A wait loop with no file, a
  monitor and a server (by its label or command, or a `port` row on the
  thread's ledger) are never quiet, only old. A command of the open turn
  for which the Claude CLI names no task within a minute is `notStarted`
  (a hook that hung): only on a host whose CLI has been seen to name one.
  `count` is the pair a tool printed last ("[79 / 94]", "212 of 800";
  `countOf`), never an estimate. The wire moves only when a fact changes:
  a first output, a quiet's start or end, a count at most every 15 seconds,
  the last-output time at most once a minute, and a change in the source a
  reader opens first (`opens`: a log that becomes readable, or stops
  being). An item whose output the
  host cannot see carries no `life` at all, and its row says nothing of it.
  A stale watch (`isStaleWatch`: the banner, the amber) is a quiet or
  never-started one, not one that is old.
- **Accepted forms: strict to accept, lenient to refuse** (`acceptedForm`
  in src/shared/runWords.ts; the table in runWords.test.ts is the rule's
  test). A named file is shown or timed only when the line is read whole
  by one recogniser for writers, follows and waits alike: a prelude of
  harmless steps, each closed by `&&` or `;` (`export NAME=value`, whose
  value is a plain word or a quoted one and may hold `$NAME` but never
  `$(` or a backtick, as in `export PATH="/srv/agents/home/.bun/bin:$PATH"
  &&`; `cd <absolute folder>`, the folder its relative paths are under
  when joined by `&&`; after `cd <absolute> ;`, or a `;` that ends a
  chain with a cd in it (`cd /x && export P=…;`), the folder is not
  sure, since what follows runs even where that cd failed, so a relative
  path names nothing until a later `cd <absolute> &&`; a relative cd refuses the line; one balanced `( … )`
  that fills the rest of the line is read inside by these same rules,
  and any other group names no file), then the work, the
  line's first command, in one of these forms; what follows the work
  after `;`, `&&`, `||` or a background `&` runs once it ended and is read
  only for where output goes (a pipe there, or a redirect to any file but
  one the work names, makes the line blind: its file is still named,
  never judged quiet; a list's own `||` is no pipe, so `cmd > log 2>&1 ||
  tail -30 log` is named and visible, and `; echo "exit: $?" >> log` adds
  to the log the host already reads; only a whole literal operand is that
  log, never `>> log$SUFFIX`). A wait ends at
  the `done` that closes its list, after a `;` or a newline, never a
  `done` its condition searches for:

  | Form | Its files |
  |---|---|
  | one simple command (`NAME=value` and wrappers in front allowed), with redirects `>`, `>>`, `1>`, `2>`, `2>>`, `&>`, `2>&1`, `>&2` to literal paths, spaced or not | every redirect target; stdout's and stderr's ends |
  | the same piped into `tee [-a] file…` | every file of the tee |
  | `tail` with known flags (`-n N`, `-c N`, `-q`, `--retry`), `-f` or `-F`, and one file | the file it follows |
  | `until COND; do sleep N; done`, `while ! COND; do sleep N; done`, `while true; do COND && break; sleep N; done`, where COND is `grep`/`egrep`/`fgrep` with known flags (`-m N`, `-e PAT`, `-q`, `-E`…), one pattern and ONE file, or `test -f F` / `[ -f F ]` (`-e`, `-s` and the like) | the one file COND reads (a wait on two files names neither) |
  | `sleep N` | none (a wait with nothing to watch) |

  Paths are literal. A relative one resolves only from the call's own
  directory, as its harness reported it (Codex's `cwd`); where the
  harness says none (Claude's shell, whose directory moves between
  calls), a relative named file names nothing and the run's own Output
  stands. The thread's folder is the read fence alone. A line longer than
  the host reads (`COMMAND_READ_MAX`) is never whole: no file, and blind.
  A wait's condition may send its own stderr to /dev/null and name grep
  by its path (`/usr/bin/grep`). Anything else is refused and names no
  file: a relative cd, a variable or a substitution in the work
  (`"$LOG"`, `$(…)`), a glob, a home (`~`), an escape, a group, a
  comment, an unclosed quote, a redirect of another descriptor (`3>`), an
  option a form does not list (rg's `--glob`, grep's `--include`), any
  other program in a wait or a pipe. A refused line shows its own Output;
  with any redirect or pipe it is blind, and never judged quiet from
  files. Its words (what a line says it runs or waits for) are read
  leniently, since a wrong guess there costs a word, never a file; the
  file a wait's or a follow's words name is the form's, so a refused wait
  reads "Waiting in a loop". An accepted first command that names a file
  gives the line its kind: `bun run build > log; tail -F log` is the
  build, its words and its watch.
- **Where output is** (src/main/server/runFiles.ts, taskLog.ts,
  runOutput.ts). Claude's CLI writes every shell command's output,
  foreground or background, and a monitor's events, to
  `<tmp>/claude-<uid>/<cwd slug>/<session id>/tasks/<task id>.output` from
  its first line (on a Mac too: `/tmp/claude-<id>/<cwd slug>/<session>/tasks/<task>.output`,
  checked on his Mac on 2026-12-07); a foreground call's file is deleted at its end, when the
  tool result holds the whole of it. "Output" is only that file, for a
  task the thread lists or its log recorded (an id it never had names
  nothing), found by the thread's own session and the task's id, and read
  only where the opened file's real path is exactly that task's file in
  the thread's own task folder under the canonical temp root
  (`claudeTaskPaths`, `ownAt`); never a path a thread printed (the port
  sweep's notes of paths in shell text are for dev servers only). The
  watch's look at an item's own output makes the same check. The driver tells the host the task of
  each call (`DriverCtx.observeRun`), so the host can find a foreground
  call's file. Codex and Muse write no file and stream the output
  (`item/commandExecution/outputDelta`, `item/delta`): their drivers hand
  each piece to `observeRun` and the host keeps the last megabyte per
  running call in memory until its result lands. `session.taskLog` takes
  `source`, an index into the task's `sources` (the logs its command names
  and the file a waiter watches, by name, then "Output"); a file is read
  only under the thread's folder (or its real path), a temp folder, or the
  CLI's task folder for the thread's session (`readableFor`), and through
  one guarded open (`openChecked`, taskLog.ts): resolved, checked, opened
  without following a last link, then checked again where the open file
  really is before any byte is read: the descriptor's own path, from
  /proc/self/fd on Linux and from lsof on macOS (the kernel's path for the
  descriptor). Where the system cannot say, no file's bytes are read: on
  Windows (from Node) neither a named log nor the CLI's task file (which
  the host cannot find there anyway: no uid, no task folder), so a Claude
  command's output shows once its call ends, from its result, and Codex's
  and Muse's from their streams as they run; there a named log is never
  the source opened first (`handles.binds`), Output is. The text, its marks and the
  watch's count come from ONE read (`readFile`, `readTailChecked`), which
  takes the bytes just before the reader's place with the text; only after
  its last byte is the file judged again, and the answer is given up when
  it is another file, shorter than what was read, or holds other bytes
  where they were read (a retry that wrote over it meanwhile). It answers
  `lastAt`, when that source last grew, `name`, a named log's file name
  (the settled step's row and the phone's sheet show it, and `lastAt`,
  with the text, since a later run may have written the log since; the
  Activity console says "Written 3:40 PM" beside the tab unless a line
  near it already dates that same log at that time: the item's last
  output, which its row and the thread's line say, carries the source it
  is of (`lastFrom`, the name in `sources`, Output for its own), and the
  log's time is left out only when that source is this log and the times
  are within a minute and a half (`dated`, `datedFrom`). Another stream's
  time (a warning in Output 70 s after the log's last write), a source not
  known (a host one version back) or a line that says a count in its
  time's place leaves the log's time said. The console under the thread's
  line, which has no tab, says the name too ("gate.log, written 3:40 PM",
  or "gate.log" alone under the same rule), unless the line's words name
  the file already. The phone's sheet puts the log's name before the
  line's amber, "gate.log, no output for 11m", only when the amber's time
  is of that log (a wait whose title names it says the amber alone); of
  another source or one not known, the amber stands alone over the log's
  own line ("build.out, written 2:59 PM"). It keeps the old text's name
  and time until a new file's read from its start replaces it),
  `file`, the file's own identity, `mark` and `seam` (a mark of the bytes
  before `next`, and before `from` as they stand now), and `own` when it
  read the item's own output in the place of a log that is not there or
  cannot be read.
- **The place** (surfaces/threads/ActivitySection.tsx, the right panel's
  Activity). One thing running, the one the thread's line names (nine
  waits in ten): no list. Its Stop stands on the output's own row and its
  output fills the section; with more than one place to read from
  ("suite.log", "Output") those are a toggle on that row, the first
  chosen. Its one fact shows only when the moving output cannot say it:
  quiet or never started (amber), or last printed a while ago ("Last output
  6m ago, 412 of 1471"); while it prints, the thread's line has the count
  and a second copy here would trail it. The list of places is the
  command's and never changes (an index into it keeps its meaning); what
  the host adds is which one opens first (`opens`): the first log that is
  there and may be read, else its own output. A named file is shown as
  itself (by its name, its contents as they stand, when it was last
  written), as a wait's file is: nothing ties its bytes to one run, so a
  log two runs write shows both under its name, and a thread's own look
  at its job's log (`tail -5`) changes nothing. Quiet from a file is that
  file's own last written. A held call's row waits for its own release:
  `RunsInFlight` releases it only by its own card or by the harness's
  word that it started the call's process. A record's read (`first`)
  goes on to the next log that can be read when the first cannot; a read
  of a log that is not there or cannot be opened gets the item's own
  output marked `own`, and the console shows "Output" for it: a fallback kept
  apart from the reader's own pick, which it stands in for and never
  replaces: spent when the host's `opens` moves again, when he presses a
  place, or when a read of the place refused (his pick, else the host's),
  tried 5 seconds after the last answer with one read in flight per item
  and place, kept across the pane being hidden and shown (`FELL_RETRY_MS`,
  `useLogFallback` in lib/activity.ts, shared with the working line's
  inline console), can be read again, and the console returns to it. The
  phone's output sheet says it is reading while the text read again from
  its start is due (`TaskTail.read`). The file a wait watches is another
  command's by nature and is read as it stands. Several things: a row
  each (name, the one fact under it, its age in whole minutes, Stop), what
  ended in the last ten minutes last ("Failed 3m ago", red), and the output
  of the chosen row under them. The row the thread's line names is chosen
  until the reader presses another; the pick is kept per thread outside the
  section (`activityPick`, lib/activity.ts), by row key and by the call
  that started it, so a command keeps its place when it moves to the
  background. What the reader was shown stays when it ends (its ended
  row, the console never swapped) until the thread's line names the next
  thing or the reader picks. A wait says the file it watches and when that was last
  written ("gate.log written 4m ago"; "Watches gate.log" before any write
  is seen), never its own silence and never the count in that file, which
  is another command's.
- **One move.** A press on the thread's line (the transcript's closing
  line while it waits, the working line while its turn runs one long
  command) opens the panel on what the line names (`lineOpens`): that
  command's output in Activity, its subagents in Agents when it waits on
  any and the line names no command, else Activity; a turn held by a wait
  on subagents opens Agents by name (its agents may be another host's). Where no panel can show (a row too
  narrow, a bare view such as the Work dock's, a subagent's own tab:
  `usePanelReach` in lib/rightPanel.ts, set by ThreadView) the closing
  line is plain words, never a press that does nothing, and the working
  line opens its command under itself, the card carrying the running
  command's live output (the same console, through the terminal's lazy
  chunk) under its text, read from the place Activity would open: the
  first log its command writes to that is there, else its own output,
  a fresh console for each. While a thread is busy
  under a settled turn the turn's closing line is left out and the
  thread's line stands in its place ("Worked for 4m" over "Running the
  suite, 42m" would read as finished); it comes back, with its hover
  actions, once the thread is at rest.
- **The console** (surfaces/RunConsole.tsx, lib/runConsole.ts). xterm,
  read-only, in the terminal's lazy chunk (`terminalChunk`, exported from
  TerminalView.tsx: the first paint carries none of it). It reads
  `session.taskLog` from the offset it last read, once a second while on
  screen, and writes what is new: the command's own colours, long lines
  wrapped, 20,000 lines to scroll back through. It follows the end; a
  reader who scrolls up stays where they are and is offered "Latest". Find
  (the row's button, ⌘F with the console focused) counts every place a
  word stands and steps through them newest first, built on xterm's own
  buffer (no add-on, no new dependency): a printed line that wrapped is
  searched whole, and a hit is selected by its cells (`findHits`, `cellAt`:
  a wide character is two). Find's field takes the place of the row's
  toggle while it is open, so the output never moves or resizes under it
  (a row resize would drop the hit's selection). Copy takes the whole
  output as printed. "No output yet" shows only once a read came back
  empty, never before the first answer. A log written over from its start,
  a path that holds another file now (`TaskLog.file`, its inode and
  birth), or one written over in place and grown past the console's place
  (a `seam` that is not the last read's `mark`) clears the console and
  reads it again from its tail; a finished call's output is read once from the transcript and
  not asked for again. The panel is 320px wide until dragged: from about
  480px a test suite reads one line a test, and the width carries to the
  next thread. A command's first line is the command itself, dimmed, on its
  own output; a log does not repeat it.
- **The record** (surfaces/transcript). A call that held its turn a minute
  or more says how long on its own row once it settles ("Ran the whole
  suite 42m"; `ranFor` in actionModel.ts, from the block's `ts` and
  `doneTs`), and opens onto its command and output as every call does. A
  background task that settled is one step ("Task failed Build the Linux
  package 27m"; `background-task.ranMs`, from when the driver first saw
  it) that opens onto what it printed: the log its command wrote, as it
  stands now, under its name and when it was last written ("gate.log,
  written 3:40 PM": a retry may have written it since), else the file the
  CLI kept (`TaskStepRow` in ActivityRow.tsx asks for the source the host
  itself opens first, `session.taskLog`'s `first`, then the task's own
  output when the log is gone; a read that failed says so
  and is tried again at the next press; a read slower than 300 ms says
  "Loading" in plain words, with no spinner; the host finds a long-ended task's
  command by the task's id in the thread's own log, db.ts
  `backgroundTaskItem`, asked only by such a press and never handed a path). A command the open turn waited on leaves no second step
  (the Claude driver's `awaited` map: its call's row is its record; the
  task's settle and the call's result may come in either order, five
  seconds apart at most), one whose call answered with the Bash tool's
  background receipt (`detached` in runItems.ts: its time limit moved it)
  or returned long before, or that the CLI says it moved, leaves its own
  (a move the host only asked for, and the harness refused, changes
  nothing), and a task the CLI marks ended before it says so keeps
  its name and its clock for its step.
- **Proofs.** `bun run script:e2e-running` runs one real Claude turn
  against the registry and the watch (a foreground command printing a line
  a second, a subagent, a background command) and checks the line, the
  life, the count and the reads against the CLI's real files.
  `bun run script:e2e-running-window` drives a window of the built tree
  paired to a server in the script, with real files growing: one press to
  the output, the frames with the output still and at 400 lines a second,
  scrolling back, Latest, Find, Copy, three things with one quiet and one
  failed, the working line, a wait on a subagent. On the box (xvfb, 60 Hz):
  410 ms from the first press to the first lines with both chunks cold, 70
  ms after; 60 frames a second still and following, no frame over 33 ms and
  no long task in either.
- **Not done here.** A background agent's and a workflow's own
  output are a transcript, not a log: they open as threads. A landing's
  stages are words on the line, not a panel. No percent and no time left:
  only how long a thing has run (lane T1 owns estimates; its slot is right
  after an age, on the line and on a row).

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
- A long empty wait is refused. On Claude Code a Bash call that starts with
  a `sleep` of 30 s or more in the foreground does not run, in any
  permission mode (`longSleepHook`, src/main/server/drivers/longSleep.ts):
  the refusal tells the model to end its turn if the job already runs in
  the background, else to start it, or a loop that checks for it, with
  `run_in_background`. Never refused: a shorter sleep, a loop, a sleep
  further into the command or in a script, `sleep N &`, a sleep of a
  variable, a background call, and a call of a subagent inside the CLI
  (`agent_id`: the end of its turn is the end of it). The prompt says
  nothing of it.
- A steer moves the running command into this state. While a person's
  message, or a master's or a parent's to its thread, sits unread in a live turn, the registry sends each top-level
  shell command or subagent call that has run for 5 s to the background
  (src/main/server/steerMove.ts: `movesOnSteer`, `STEER_MOVE_FLOOR_MS`,
  `CallsInFlight`; sessions.ts `armSteerMove`, `backgroundRunning`;
  `DriverHandle.backgroundCall`, claude's `query.backgroundTasks(toolUseId)`
  and Muse's `task/background`). The call's result reads "Command was
  manually backgrounded", the model reads the steer at its next request,
  and the command runs on as a background task with its `callId`: it holds
  the thread in Watching, shows in Activity, can be stopped there, and
  wakes the thread with its result. A command the Bash timeout
  backgrounded holds the thread the same way from the CLI's move signal
  ("Rows" above; a steer's call is in `moved`). The process guard
  spares the moved call's processes (`ProcessGuard.spare`, told before the
  harness is asked). On Claude Code the model is told on that result that
  the command still runs and must not be started again, waited on or
  polled (`STEER_MOVED_NOTE`); Muse tells its own model, keeps the call's
  row open until the command ends, and its driver lists the task itself
  (`movedTasks` in drivers/muse.ts). Never moved: a call under the floor, one already
  `run_in_background`, a subagent's own calls, an app or MCP tool
  (`batch_gate`, `merge_branch`, `mac_run`), and any call on Codex, which
  has no such request. The CLI stops a moved command 30 minutes after the
  move, which can cut at most the command's foreground timeout off its life.
  The whole account, its proof and its limits:
  [docs/box.md](../box.md) "A steer moves the running command to the
  background".
- A wait ends with its work. A foreground command that only waits (a sleep,
  or a loop that sleeps, with nothing but reads around it: `readWait` in
  src/main/server/waitEnd.ts) returns as soon as a background task it waits
  for ends, since the model reads the harness's word of that end only once
  the command returns. The task is one the command names (its id, its output
  file, a log its command writes), or, for a sleep that is no loop, the
  thread's only running background task (`endsWait`). Left alone: a command
  that writes, reaches the network, starts a job or is not read whole; a
  wait that also names a task still running; a loop that names none; a call
  under 5 s old, until it gets there. A loop has 6 s to see the end itself
  (`LOOP_GRACE_MS`), so it prints what the model asked for. A task that
  ended while the model was writing the wait counts; one it was told of
  before does not. The registry (`endWaits`) asks `DriverHandle.endWait`:
  claude moves the call with the steer's `query.backgroundTasks`, and in the
  call's PostToolUse hook (`endedWaitResult`) stops what is left of it and
  puts the host's words in place of its result: "Docket ended this wait
  early: background task <id> (<label>) finished", then the last lines of
  the task's output (`waitEndedNote`, `registry.taskTail`). No
  `STEER_MOVED_NOTE`: nobody wrote. The wait's own task is marked ambient,
  so it has no row, holds nothing and wakes nothing. Claude Code only:
  Codex and Antigravity cannot move a running call, and Muse's move cannot
  carry a result of ours. Timed by `bun run script:e2e-wait-end` (the real
  CLI, a stand-in for the model).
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
  the call's output in the transcript, else `none`. The phone reads
  `session.taskLog` too (its output sheet, Boards.swift `taskLog`); Stop is
  the desktop's. The desktop transcript folds a `background-task` settle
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
  right panel's Activity section ("The place" above): rows of glyph, label,
  the age and Stop (a failed Stop toasts), a shell or a monitor row choosing
  whose output the console under the rows shows, a dev
  server row the dev servers pane. The slot above the composer (`WorkingStrip`, its rule
  `composerSlotOf` in lib/threadStripModel.ts) holds only the open turn's
  elapsed time and Stop while it works or waits, and the held rows (paused
  with Stop and Continue, stopped with Resume, queued with Start now); a
  watching thread leaves it empty and the transcript's closing line under
  the last settled turn says the thread's line ("Running the commit-tier
  gate and 2 more", its lead in the word's weight) with its age and, in
  amber, only that it has gone quiet (", no output for 11m") or the lead
  "Not started", and opens what it names: that command's output in
  Activity, else Agents when it waits on subagents, else Activity
  (`lineOpens` in lib/activity.ts, `watchSection` in lib/rightPanel.ts; `WatchingLine` in
  surfaces/transcript/TurnEnd.tsx, `onOpenActivity` through AgentTranscript).
  The thread on screen is left out of the paused banner (every thread has
  the slot, an orchestration parent's too, and no transcript draws the live
  turn under it) and out of the
  recovery banner for its own failure (its FailureCard has Continue; a
  failed descendant keeps the line). A watch is
  stale (`isStaleWatch`: the amber, the banner, which says "Quiet", the thread and for how long: "Quiet  Ship the phone build  for 11m") when what
  its line names has gone quiet or never started (against a host that sends
  no `busyWith`: past `STALE_WATCH_MS` on the thread's own tasks alone), and
  Stop all
  (`session.killBackground`) ends only the thread's own background work;
  `chrome/ThreadBanners.tsx` `staleWatchers` adds one banner for the other
  roots of the project watching stale.
