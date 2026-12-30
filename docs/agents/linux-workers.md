# Linux workers

A worker is a Linux server with no window that runs threads for the home box and is home to nothing. There may be any
number of them; nothing knows them by name. Setting one up: [the runbook](../linux-worker-runbook.md). The home box is
the one in [linux-agent-host.md](linux-agent-host.md).

## Home, headless, worker

Three questions that were one before 2026-12-27 (src/main/worker.ts, src/main/headless.ts):

- `isHeadless()`: how the process runs, with no window. A worker is headless too.
- `isHomeBox()`: is this the one home: settings, claims, wants, the relay, the work kept for threads (`wip`), the phone's
  digest, Work. Everything that decides who is home asks this one. It is headless and not a worker, so the
  home box needs no new setting.
- `isWorker()`: known at boot (`readWorker`) by any one of `TEMP_CODE_WORKER=1` (the service's setting), the file
  `worker` in the data folder, whatever it holds, or its own record of having joined by a setup link. The marker comes
  back when it is lost, and nothing takes it away: a worker he removed stays a worker with no box, never a second home.

On the wire a worker says `build.worker: true` and `build.headless: false`, so every other computer, an older one
too, treats it as one of his computers and not as a box. An instance that plays a Mac or a PC in a proof is never one.

What a worker does differently from another computer of his:

- It takes his accounts from the link and nothing of LifeOS: Work's sign-in code is never kept on it (useLink.ts).
- It takes a job's code threads without their job, whatever its Work switch says, and no thread of the job itself ([workspace-links.md](workspace-links.md) "On a worker").
- Its terms for the box are its own, not his Mac's (`workerBridge`, remote/linkDefaults.ts): read and run, 32 commands
  at once. Its threads from the box have no count of their own, as between any two of his computers
  (several-computers.md "Threads from another computer"): its own running cap, by its memory, is the one limit.
- Its updater is the box's: `box-update` behind the deploy trigger. Update all… brings it to master (`hostFacts` says
  `deploys`), and one that does not start goes back (docs/box.md "Updating"). A worker on another version than the
  box's keeps working: the wire is read with defaults both ways, and a method one side lacks refuses in words.

## Joining with no window

`docket-join` (scripts/worker/docket-join.mjs) is run on the worker by root or `agents`. It asks for the link at a prompt
that shows nothing, or reads it from stdin, never from its arguments; talks to Docket on its own loopback socket;
shows the three words; and ends when the accounts are in. The link is in no log, file, command line or environment
there. The Mac still says Allow, and makes the computer `own` by the kind he picked for the link.

A socket with no owner's key may ask only `WORKER_JOIN` and `WORKER_READS` (localCaller.ts), on a worker, and once it is linked the reads
alone. On the home box and on a Mac the same call is refused as before.

## The kit

`scripts/worker/`, beside `scripts/box/` whose helpers and stages it runs. `apply.sh` sends both to the server by ssh and
runs `setup.sh` there; a finished stage is skipped until its file changes; `--dry-run` changes nothing. It refuses
tempcode-box, a machine with production sites, and a Docket that is no worker (`not_a_worker`).

| Stage | |
|---|---|
| 05 | x86_64, systemd, cgroup v2, ssh on 22, room on the disk, a way out |
| 10, 20 | keys alone, the name, New York time as on the box, daily security updates; ufw with 22 alone, fail2ban |
| 30, 40 | the whole disk for `/`, swap; the `agents` user with no sudo and no Docker, `agents.slice`, inotify and file limits, in `zz-docket-worker.conf` so a provider's `/etc/sysctl.conf` does not lower them at boot |
| 50 | the toolchains, by name in `/usr/local/bin` (a thread's shell reads no profile.d); the libraries crates link; git gives up a silent clone after 90 s |
| 55 | the GitHub sign-in: a code he types |
| 60 | the agent apps, `temp-code.service`, `box-update` and its trigger, the file index, `docket-join`, the first build |
| 70 | the hourly cleanup; the end of idle file sessions |
| 90 | PASS, or the name of what is missing |

- **Two ways in first.** Stage 10 changes nothing until sshd's own log shows a login by two different keys, or by one with
  `--console`. Then a timer puts the old rules back after 15 minutes unless a fresh login came in.
- **The fence** (`fence_numbers`): the system keeps a sixteenth of memory, 2 to 12 GiB; the agents get the rest; 500 tasks
  a CPU thread, 4,000 to 32,000; swap an eighth, 2 to 16 GiB. 192 GB gives the agents 180 GiB and 16,000 tasks. ssh and
  root's shell have four times the agents' CPU share and 512 MiB of their own, so he can always get in.
- **The hardware check** comes before Docket: `hardware-check.sh short` (10 minutes) or `long` (8 hours): every core and 80% of
  memory worked and checked for wrong answers, the disks' own health, hardware errors in the kernel log. A restart on
  the way is a failure. `--long-check` marks a machine that must pass the long one: it gets no Docket, so no thread, until then.
- **The kernel** is Ubuntu 24.04's 6.8. Under the HWE kernel 7.0.0-56 the `temp-code` AppArmor profile loads and never
  attaches, and Electron dies for want of a sandbox (seen on two servers, 2026-12-27). Stage 10 holds the HWE packages;
  stage 60 runs a copy of `cat` at Docket's path before the build and stops if its label is not `temp-code`
  (profile-attaches.sh), and 90 asks the same. What 7.0 wants is not known.
- **The cleanup** (worker-clean.py) removes Cargo, Gradle, Maven and Next output nobody touched for 7 days, 1 day once the
  disk is 85% full, and only where git ignores it, tracks nothing in it, and nothing has it open. It never
  removes a worktree, a branch or a file git does not ignore.
- **Idle transfers** (idle-transfers.sh, every 15 minutes) ends each `sftp-server` over an hour old that moved nothing in
  20 s, whoever opened it. Docket left such sessions open until 2026-12-28 (servers.md "Files engine"), and they filled the places
  sshd gives. It goes once the box runs a Servers service with the mend: take the block out of stage 70, its line
  out of 90 and the file, and on each worker `systemctl disable --now docket-idle-transfers.timer` and remove the three files.

Left out on purpose: production sites, Coolify, the tunnel, LifeOS, backups, the Servers service, the Windows VM.
What a worker keeps is a copy: work is pushed, or kept on the box at each settle ("When one dies").

## Taking one out, and when one dies

**Taking one out** (any computer, not only a worker). Start new threads here, on its page and in its menu on Overview, writes
`hosts.held` on the box beside his order (lib/holdBack.ts). While it is off, placement picks it for nothing, a thread
that names it is refused, the mover never sends anything there, and a batch's threads at rest leave it as they leave a tight one. His
own window still starts what he picks it for. Move… under it (lib/moveOff.ts) moves every thread at rest there, batch or not, one at a
time by his own move, each to the box or a worker that holds its project and has the most room; each that stays is named with why.
Neither row is drawn while the box is older.

**When one dies.** A batch thread's work is on the box at each settle (`refs/docket/wip/<thread>`). After ten minutes offline it may
start again elsewhere from there (several-computers.md "A computer that drops mid-batch"), and the old copy stops when its
computer is back. A thread outside every batch waits for its computer: what it pushed is on GitHub, the rest is on that disk.

## Toolchains

The same on every worker, at the box's versions of 2026-12-27: Temurin 21.0.12.1, Rust 1.99.1 and stable with the Windows MSVC,
wasm32 and macOS targets, cargo-xwin 0.25.0, wasm-pack 0.15.1, uv 0.13.7, Node 22, Bun, git-lfs, a C compiler and
Electron's libraries. What a project fetches itself (Gradle and Maven by their wrappers, clang by CosmicClient's `tools/winbuild`)
it fetches there.

Not confirmed before a real worker builds them:

- cosmic-sky reads a private Maven. The box reaches it through a tunnel of its own; whether its public address
  answers a worker is not known, and the read token is his to add.
- CosmicClient's engine keeps `CosmicEngine-tools` (clang, dxc, wine) beside its checkout. clang is fetched by its own
  script; where dxc and wine come from is not written down there.
- CosmicUI's Java test servers need Java 21 and GitHub, both there; with no Docker they run Postgres and Valkey as
  plain programs, downloaded on first use.

**CosmicClient's `tools/far`** builds on another machine through `/srv/cosmic-game/bin/far-run`, a build disk, a Docker
image, slices and users that its own setup script makes for one named machine. A worker has none of them, so pointing
`FAR_HOST` at one is more work than running the thread there. On a worker with no key for it, `tools/far` says so and the build runs in place.

## Proofs

- `bun scripts/e2e-worker-jobs.ts`: a job's code thread started on a worker, moved box, worker, worker, box, and kept back.
- `bun scripts/e2e-worker-moves.ts`: a thread with a commit and uncommitted files moved box, worker, worker, box, worker, Mac;
  refused moves; moved by load; held back; a full disk's numbers; a worker dead for good (it waits the ten minutes).
- `bun scripts/e2e-workers.ts`: a home box, a Mac's stand-in and two workers from the built tree (scripts/lib/workerRig.ts).
  `TC_OTHERS_APP=<a built checkout>` runs the box and the Mac's stand-in on that Docket: on 2026-12-27 workers on this
  code passed every stage beside 1.0.574, so a worker joins before the box or the Mac is updated.
- `scripts/worker/kit.test.ts`, `src/main/worker.test.ts`, `localCaller.test.ts`, `useLink.test.ts`, `linkDefaults.test.ts`.
