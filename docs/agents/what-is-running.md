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

- **Linux (the box):** everything above.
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

## Not yet (the plan's later slices)

- `running.watch` and its push;
- `running.tail`;
- `SessionMeta.running`, the "3 running" on a row;
- the `running` host fact;
- the screens (slice 2);
- `running.stop` (slice 3);
- leftovers and the day record (slice 4);
- the `list_running` tool (slice 5);
- the phone (slice 6);
- a cgroup per thread (slice 7).
