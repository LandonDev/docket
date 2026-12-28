# What is running: the book of things on each host

His words (2026-12-19): "It's just so hard to tell what is actually happening. I'd also like to see how much of the performance its taking from its computer and honestly specifically what each thing is."

The plan is `.temp-code/plans/r7-what-is-running.md`, in seven slices. This page says what is built. Slice 1, the book, is: `running.get` answers each host's true list of things. No screen draws it yet.

## The read

`running.get { scope? }` returns a `RunningReport` (src/shared/running.ts). It needs `read`, it is relayed as a `'link'` row, and it runs in the bulk lane, as `load.get` does. The scope is one of:

- `{ thread }`: that thread's things and its subagents' things.
- `{ batch: masterId }`: the master's own things and its batch's things on this host.
- `{ host: true }`, the default: the whole computer, with Docket's own lines and other programs.

A thing is something a person would name, never a pid: a dev server on a port, a build, a test run, a typecheck, a window, a browser, a simulator, a VM, a computer-use session, a wait, or the agent app itself. Each thing carries its kind, name, detail parts, minutes up, cores busy, memory, disk written (Linux), its thread with that thread's root, master and state, and a Stop flag. An ended thing also says when and why. The words of a row come from `src/shared/runningWords.ts` (`detailWords`, `endedWords`, `upWords`). Screens never build them by hand.

## The record (src/main/server/running/)

- **One look, no second scanner.** The book reads `HostLoadSampler.snapshot()` (load/sampler.ts), the same look and the same 2 s sharing that `load.get` answers from. On Linux that is /proc over the unit's cgroup. On a Mac it is one `ps` in `MAC_PS_FORMAT` (pid, ppid, pgid, rss, CPU time, age, args). On Windows it is the CIM table.
- **One grouping.** `groupsOf` (things.ts) assigns each process to one place: a thread's group (everything under one child of its agent app, or under one parentless process that carries the thread's mark), the agent app itself, a loose process of Docket's, or another program. The load roll-up (load/rollup.ts) sums these groups into costs. The book keeps them apart.
- **Kinds and names** (book.ts `thingsOf`):
  - A group with a ledger port row, a dev run or a listener is a `server`, named by the row's `what` or `listenerWords`.
  - A group with Chrome is a `browser`. One with Electron or Xvfb is a `window` ("Proof window", "Preview window", "Dev instance").
  - A group with qemu is a `vm`.
  - Any other group is a `command`. It takes the first `jobName` its processes match (Tests, Typecheck, Build…). Failing that, the model's own task label. Failing that, the scrubbed head of what it started.
  - A group of nothing but a shell, `sleep` or `tail` is "Wait". A group of nothing but a shell and a search is "Search".
  - An agent app's MCP servers, and the searches its own tools run, are summed into its `agent` row (`detail.helpers`).
- **Joined facts.** A group's task comes from the `TEMP_CODE_CALL` mark on its top process (read once per process on Linux). Without the mark, a task of the same thread that began within 2 s is taken as a guess, with `callSure: false`. Joining the task gives `said`, `callId` and `taskId`. Computer sessions add a `computer` thing, a `browser:<pane>` thing, or the Windows VM as the thing of the thread whose session holds it. With no such session, the VM stays a line of Docket's.
- **Disk written** is `write_bytes` of `/proc/<pid>/io`, read on every look for the processes of threads only (procScan.ts `readProcWrites`). It counts at least what was written: a child that came and went between two looks is missed.
- **Ended things.** The host is not the parent of what a thread runs, so it has no exit code. A thing keeps an ended row only when its end is known to be bad:
  - The guard swept it, because it lost its parent or passed the memory cap (`ProcessGuardDeps.ended` → `RunningBook.guardEnded`).
  - The agent app said its task failed. The sentence then comes from `endReason` (src/shared/endWords.ts), read over the end of the task's output. First it drops test-runner report lines, and stack frames and error dumps. Then it reads the last five lines, and only for words a shell or runtime prints itself when it stops:
    - Node's `listen EADDRINUSE`, "Port N is in use", Python's `Address already in use`;
    - V8's heap message, Java's and Python's memory errors;
    - `ENOSPC` and "No space left on device";
    - the shell's `…: command not found`, and Node's `Error: Cannot find module` when it is the last error;
    - `Killed`, `Terminated`, "terminated by signal", exit 137 or 143.

    So a failing test run whose titles name a signal or a port gives no reason. A taken port names its holder only when that thing already held the port when the task ended; a retry that began since is not the holder.

  Any other end leaves quietly. An ended row stays 30 minutes (`ENDED_KEEP_MS`), or until its thread starts a thing of the same name again.

  The guard's word on a process is kept until that process's thing goes. The process may outlive the SIGTERM; it is dropped once the process is gone, or after 5 minutes (`GUARD_END_KEEP_MS`). The cap reports only the processes a signal reached.
- **Worst.** The book keeps each thing's peak CPU and memory while the thing lives.
- **One build per look.** Reads that come together, of any scope, share one build of that look's things (`RunningBook.building`, keyed by the look's clock). Each scope is then cut from it.
- **Ids.** A process thing's id is its top process with the thread (`p:<pid>@<start>/<thread>`), so two threads' jobs under one parent are two things. The id is opaque to a reader. On a Mac the start is `ps`'s `lstart` to the second (`MAC_PS_FORMAT`, run with LC_ALL=C), so a reused pid there is a new thing too.
- **Tight.** `machine.tight` takes the first of `tightFacts`. When memory is tight and one thing holds a fifth of the whole (`CULPRIT_SHARE`), the report names that thing, whichever thread owns it.

## Services (running/services.ts)

A thread can start a service that outlives it (`systemd-run --user`, or a unit file). It runs under the user's own systemd, outside Docket's unit, so no process table of ours holds it, yet it takes the same memory, swap and process slots. On 2026-12-24 eight such services held 10.0 GB of the box's 12 GB of swap and 1,704 slots, and no screen said so.

- A computer's scope carries `services`: each service under `user@<uid>.service/app.slice`, and under the slices in it, with its name, age, cores, memory, swap (`detail.swap`) and slots (`detail.slots`; threads count). The unit Docket itself runs in is left out.
- `serviceReader` reads six small files per service and starts no child process: 3 to 4 ms for nine services on the box. Its cores come from the read before, so a first read says none.
- The manager's group is looked for beside each group above Docket's unit (on the box, in the agents slice), then where systemd puts it by default. A Mac or a PC reads nothing, and the report has no `services`.
- Nothing ends a service by itself. His Stop does (`stopService`): `systemctl --user --no-block stop -- <unit>`, with the unit's name as the host read it. A thread's scope is refused. The row says Stopping until the group is gone.
- `systemctl --user` fails under Docket's own environment on the box: `dbus-run-session` starts Docket, and its bus has no systemd on it. `managerEnv` drops `DBUS_SESSION_BUS_ADDRESS` and names `XDG_RUNTIME_DIR`. By hand: `env -u DBUS_SESSION_BUS_ADDRESS XDG_RUNTIME_DIR=/run/user/$(id -u) systemctl --user …`.

Who holds the slots when they run short is said in the log as well ([host-load.md](host-load.md) "Process slots").

## Whose a process is (running/marks.ts)

- **The book has its own mark: `TEMP_CODE_OWNER`** (`OWNER_MARK` in src/shared/bashMarks.ts). It sits on the agent apps that carried no thread mark: Claude (a warm one carries `warm:<id>`) and Cursor. The guard never reads it: `markersOf` is unchanged, so the guard sweeps exactly what it swept before. A job that outlives its shell still counts as its thread's, in the load list and in the book.
- Codex, Muse and Antigravity carry `TEMP_CODE_THREAD`, as before. Cursor now also carries the instance mark (`guardInstanceEnv`), as the others do.
- **Warm apps.** A harness started warm keeps its warm mark for life. The driver notes which thread adopted it (`noteWarmAdopted`, on Claude and Codex), and `threadOfMark` reads the mark as that thread. tc-local (userTextBy.ts) and the book use this; the guard does not.
- **One read of the environment.** `linuxMarks(pid)` (`marksOfEnviron`) is the only read of another process's environment that the load list and the book make. It takes the guard's thread mark first, else the owner mark. Only the marks leave it. A failed read is null, never an error that carries what it read.
- **The guard keeps its own cache** of marks. Merging it with the sampler's is left for later.
- **Tests** (processGuard.test.ts): none of these is swept, even on the prod instance — a Cursor orphan, one from another instance, a warm Claude's MCP server.

## Safety

No command line leaves the host whole. A thing's `detail.head` is `shownCommand` (src/shared/commandScrub.ts): the program and at most two words that can name what runs, at most 80 characters. It cuts:

- `KEY=value` in front of the command, and `env`;
- every flag, and the word after a flag without `=`;
- a URL's user, path and query;
- `Bearer` strings, JWTs, email addresses and bare numbers;
- runs of 20 or more key-like characters with a digit among them;
- the words after a shell's `-c`;
- runs of 12 or more hex digits, and runs of 32 or more key characters with no digit.

A thing named after its program, and another program's line, go through the same scrub.

The guard's orphan log line prints only these scrubbed words. No pid crosses to a window.

## Cost (measured on the box, 2026-12-19)

| | |
|---|---|
| A first read (two looks 0.7 s apart) | 734–764 ms |
| A read inside the sampler's base | 11–21 ms wall |
| The book's own pass on the loop, 179–238 processes | 0.7–1.3 ms median, 2.5 ms worst |
| The same pass on a copied table of 546 processes | 1.7 ms median, 2.8 ms worst |
| Budget | 60 ms of loop at 500 processes |

The extra reads (`environ` once per group top, `io` each look) go through the libuv pool, `PROC_READERS` at a time. They fork no child.

## Per platform

- **Linux (the box):** everything above. Services are Linux's alone.
- **macOS:** the table comes from one `ps` (`MAC_PS_FORMAT`). Group, start (`lstart`) and CPU are known. No environment is read, so the tie of a group to its call is the 2 s guess, and a job that outlived its shell counts under another program. There are no disk writes. Those need `proc_pid_rusage` through `tc-computer`, which is a later slice.
- **Windows:** the CIM table every 15 s, with no per-process CPU and no environment. A thing is found by its tree alone. Windows still needs:
  - `KernelModeTime` and `UserModeTime` in `WIN_PS_TABLE` for cores per thing;
  - `WriteTransferCount` for disk writes;
  - a `list` verb on the Job Object helper, so that a process that left its agent app's tree can still be found.

  None of these is built. The rig proof decides the last one.

## Proof

`bun --preload scripts/lib/electron-stub.ts scripts/running-proof.ts [--json out.json] [--batch <masterId>]` runs this tree's book against the live box and changes nothing:

- It reads /proc over the unit's cgroup.
- It finds each agent app's thread from its marks, or from its shells' marks when the app was adopted warm.
- It reads `load.get`, `resources.listAll` and `computer.sessions` over tc-local, all read-only.
- It sends no signal.

It prints the read's cost, a check that every process of a thread sits in exactly one thing, each thread's memory beside `load.get`'s (median gap 0.1–3.6% on 2026-12-19), and the list by thread.

## Stop (running/stop.ts)

`running.stop { thing, scope? }` (capability `operate`, a `'link'` relay row) ends one thing by its id. Nothing else is in the request: no name, no command line, so nothing is stopped by pattern.

- The host finds the id in its book (`RunningBook.known`), then takes a fresh look at the process table and finds the thing's group again by the book's own id for it (`groupThingId`). Nothing reads into an id: it is opaque to Stop as to every screen.
- A process group that holds only the thing's processes gets SIGTERM as a group; any other process of the thing gets its own. A group the agent app shares is never signalled as a group. On Windows the top's tree ends at once (`killTree`).
- Five seconds later what is still there, by pid and start time, gets SIGKILL. A pid that came back as another process is left alone.
- Until it goes, the book says the thing is `stopping` and offers no second Stop.
- Refused with why: an id the book does not hold, a thing outside the request's scope (a thread's section names its thread; a subagent's things are its parent's), an ended thing, an agent app ("Stop the thread to end its agent app"), and a hosted thing. A VM, a browser page and a computer session carry `stop: false` with a `stopNote`: their own keepers end them.
- Not yet: the host line to the thread that one of its things was stopped.

## The screens (One Docket, look A)

Classic is unchanged. The shared panel and computer page read one neutral port, `lib/runningPort.ts`; One Docket's root binds it at load (`oneDocket/features/running/bind.tsx`, lazily loading `RunningSection` and `ComputerRunning`), so the old app never asks `running.get`.

- **A thread's Running section** (`RunningSection.tsx`). It takes Activity's seat in the panel (`PanelFacts.running`, `sectionsFor`); a Watching line's ask for Activity opens Running. It names the computer by its own mark, then two meters: the computer's CPU and memory, with the thread's share under each ("This thread 11.2 cores"). What is tight goes over them, naming the thing that holds memory when one does. Then each thing: its glyph, its name, its detail line (`detailWords`), its cost, and a Stop under the pointer. A thing that ended badly keeps its row last, its line in red and never cut (`endedLine`). A thing with a background task opens its output under the list (`RunConsole`). An empty list says "Nothing running".
- **A master's section** asks `{ batch }` of its own computer and of every computer a batch thread lives on, and adds the answers up: "This batch", "8 things in 5 threads, on 2 computers". Each batch thread is a line that unfolds to its things and opens the thread. Its computer's name stands under its memory when the batch spans more than one.
- **A computer's page** keeps the Load meters. Under them, in place of the Costs, Threads and Batches list, each thread that runs something there is a line, heaviest first, with its things' names under its title, or "At rest", or its bad end in red. Its batch is named ("In Shop launch") only where the page holds lines of more than one batch (`batchesMixed`). Then "Services", where there are any: one line with what they hold together ("9.8 GB in swap, 1,704 process slots"), which unfolds to each service with its Stop; a press on the line folds it, as it opens no thread. Then "Docket itself" and "Other programs", one line each.
- **A computer that cannot answer** (a Docket from before `running.get`, or one gone quiet) loses nothing: its page keeps the old list (`fallback` on the port's `Computer`), and a thread there keeps its Activity under one line, "Update Docket on ‹name› to see what is running".
- **Stop asks first.** A press opens the app's one confirm (`confirmAction`): "Stop Build in ‹thread› on ‹computer›?", the thing's detail line and how many processes end, and a red Stop. The stop runs inside the confirm, so a refusal is its red line. It names the scope it was pressed in, so a thread's section never stops another thread's thing. A key that may not run `running.stop` sees no Stop.
- **Rows hold still** (`model.ts` `holdOrder`, `held.ts`). The order last drawn is kept. A line moves only when its weight passes its neighbour's by a tenth, or by half a core, and never while the pointer or the keyboard is in the list: then a new line goes last and nothing slides under a hand. A new line otherwise enters by weight; a gone line leaves. What runs stands over the agent app, and that over what ended.
- **A reading redraws only what moved.** `ThingRow` is memoized on what it draws (`thingDrawn`): a reading that changes none of a row's words or figures draws nothing.
- **Narrow lists.** Below 24rem of list width (the panel at its usual 320px) a name takes the whole row, a thread's title and a thing's name alike, and its figures drop to the line under it, still in their columns. Below 17rem a thing's detail takes a row of its own as well, with the figures under it, so it is never cut to nothing. At full width a thing's detail runs the whole row under its name.
- **For a reader who cannot see.** Each cores figure says "cores busy"; a Stop is named with its thread ("Stop Build in ‹thread›").
- Every screen reads every 5 s while the window is in view (`useRunning`), as the Load section does. `running.watch` is still to come.

### The words of a row

- A command's head puts the word that says what runs first (`headWords`): a runner that runs a file gives way to the file, so "node …/electron-vite build" reads "electron-vite build". `bun run build` keeps its runner.
- A "Wait" says what waits where a shell runs a script ("r7-heavy.sh bun run"), else what it waits with ("sleep", "tail gate.log"). With nothing of its own to say, a row borrows the model's words for its call (`said`), never a guessed tie's (`callSure: false`).
- A thread with no title is "Untitled", as its row says elsewhere. An id is never a name.

## Not yet (the plan's later slices)

- `running.watch` and its push;
- `running.tail` (output of a thing with no background task: a ledger server, a dev run);
- `SessionMeta.running`, the "3 running" on a row, and the resting row's "still up" words;
- the `running` host fact;
- leftovers and the day record (slice 4);
- the `list_running` tool (slice 5);
- Stop on the phone (slice 6: its computer page lists what runs, `RunningList.swift`);
- a cgroup per thread (slice 7).
