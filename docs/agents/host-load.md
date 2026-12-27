# Load: each computer's CPU and memory, and Docket's part

Landon, 2026-12-08: "I want something in docket with hosts to where its very
easy to see the current memory and CPU usage across hosts and what is
attributed to docket". The night he asked, the box stood at load 60 to 95 on
32 cores with its slice at 84 of 90 GiB, and the answer took an hour of `ps`:
two Windows VMs 24 GB, another batch's Java builds 16 GB, MCP servers 14 GB,
33 agent apps 9.5 GB, typechecks 8.6 GB. The Computers place says that in one look.

## The read

`load.get` (src/shared/hostLoad.ts, a read any key may make, in the bulk
lane) answers `HostLoad` for the host it is asked of:

- `machine`: cores, the one-minute load average (null on Windows), cores
  busy, memory used of total.
- `limit`: the ceilings this user's programs run under where one is tighter
  than the machine, else null. Memory: of the groups from Docket's unit up,
  and the unit's `jobs` group where the host sits in `server` beside it
  (docs/box.md "The host keeps its share"), the one nearest its ceiling (the
  lower of `memory.high` and `memory.max`), with its `inactive_file` as
  `reclaimable`; process slots: the group nearest its `pids.max`, which may
  be another. On the box both were the agents slice; once the unit is
  delegated the memory limit is `jobs` (its 84 GiB throttle) unless the
  slice is nearer its 100 GiB cap.
- `docket`: Docket's own share, cores and bytes. Under a limit its memory is
  what the limit counts for Docket: the unit's `memory.current`, or the
  `jobs` group's where that group is the limit, since the limit does not
  count the host's own group; the `cache` and `kernel` parts come from the
  same group's memory.stat. So Docket's figure never passes the limit's
  "used". Elsewhere it is the resident memory of its processes, null when
  the table could not be read. Its cores are always the whole unit's. Under
  the `jobs` limit the `docket` kind's row still shows the resident memory
  of the host's own processes (1 to 3 GB), which that limit does not count:
  rows by process are resident memory and were never an exact split of a
  group's count.
- `breakdown`: whether the process table was read whole. When it was not
  (a failed walk of the unit, `ps` or CIM printing nothing), parts, costs,
  threads and batches are empty: a failed read never stands as a quiet
  machine.
- `parts`: the share by kind (`LOAD_KINDS`): `docket` (the server and its own
  helpers), `harness` (agent apps), `helper` (MCP servers), `job` (what a
  thread runs), `instance` (dev instances and browsers), `vm` (virtual
  machines), `cache` and `kernel` (the unit's `file` and `kernel` of its
  memory.stat, what the limit counts and no process's resident memory shows;
  Linux), `other` (this user's programs that are not Docket's).
- `costs`: the biggest costs by name, worst first, each with the thread and
  batch it belongs to or how many threads share it. Worst is the larger of a
  cost's share of the memory whole and of the cores (`costWeight`); the list
  is sorted and cut to `LOAD_ROWS` after the cgroup's rows join it.
- `threads` and `batches`: each thread's whole cost (its agent app, MCP
  servers, jobs, instances) and each batch's, its master's own included. A
  batch is said only where its master is this host's own: a box worker of a
  Mac master counts on its thread row alone. At most `LOAD_ROWS` of each.

The words are the contract's too, so the phone can say them: `memoryWhole`
(the limit where there is one, else the machine), `tightFacts` and
`tightWords` ("Memory limit nearly reached: 84 of 90 GB", or "Memory nearly
full" with no limit, from 90% of the whole once its reclaimable files are
taken off; "Process slots nearly full" from 80%; "CPU overloaded: load 62 on
32 cores" from a load 1.5 times the cores; "CPU full" from 95% busy; each
with a `short` form for where the figures already stand beside it),
`sizeWords`, `ofWords`, `coresWords`. CPU is said in cores busy, the unit of
the whole it is drawn in, never in percent of one core.

## Process slots

The cap on process slots is shared by every group under it, so what fills it
may be no part of Docket's. `slotWatch` (load/slots.ts) asks on the running
cap's own 15 s read (admission.ts `onRead`), on no timer of its own. When the
slots pass `PIDS_TIGHT` (80%) of the nearest cap, it writes one log line with
the three groups that hold the most, each by where it sits:
`[slots] 13,112 of 16,000 process slots in agents.slice. Most:
user@999.service/app.slice/lab.service 9,900, temp-code.service/jobs 3,000, …`.
It says it again only after the count fell under 75%. Under the line it reads
at most two small files per group above the unit; over it, one walk of the
capped group (2 to 5 ms on the box). Linux only.

## The sampler

src/main/server/load/. Nothing runs while no one is looking: there is no
timer on the host. `HostLoadSampler.read()` (sampler.ts) takes a look when
asked; an answer younger than `SHARE_MS` (2 s) is given again and a read
asked while one is out shares it, so three windows on one host cost one
look. CPU is the difference of two looks: the look before when it is no
older than `BASE_MAX_MS` (30 s), else a second look `FIRST_GAP_MS` (0.7 s)
after the first, so a first read says CPU at once. Every interval is on
`performance.now()`, never the wall clock. The machine's and the unit's CPU
clocks are read together at the start of a look and divided by the span
between two such starts; a process's CPU is divided by the span between the
two tables' ends, and is said only for a process the table before held with
the same pid and start time (`procKey`): one it did not hold may be new or
missed, and is left unknown until the next look. Measured on the box with
390 processes in the unit: a first read answers in 0.75 s, of which 0.7 s is
the wait.

### What a look reads

look.ts, behind an io the tests fake:

- **Linux**: `/proc/meminfo`, the load average, `os.cpus()`, the server's
  own cgroup (`memory.current`, `cpu.stat`'s `usage_usec`; the whole unit
  when the host sits in its `server` group, docs/box.md "The host keeps its
  share") and the groups above it for the limit, and the process table of that cgroup alone
  (procScan.ts `readProcTable` over `cgroupTreePids`, the guard's own read,
  which now carries each process's CPU time and start). No child process,
  and no walk of every pid on the machine; a walk of the unit that fails is
  a failed table, never a scan of every pid in its place: what is under the limit and not Docket's is
  the limit's count less the unit's, one subtraction. A process with no
  harness above it has its environment read for a thread's mark
  (`TEMP_CODE_THREAD`, processGuard.ts `markersOf`) once while it lives, by
  pid and start; a read that fails is asked again at the next look. Off a unit (a Linux desktop) the table is this user's whole,
  an owner check a pid, and Docket's are those under the server.
- **macOS**: one `ps` of this user's processes through the exec broker
  (`MAC_PS_FORMAT`: its group, CPU time and age, one format for the load
  list and the book);
  Docket's are those under the server in the tree, the rest are `other`, a
  cost per program. Free memory is the reading admission.ts already keeps.
  No environment is read (it would cost a `ps` a process), so a job that
  outlived its shell counts as another program there.
- **Windows**: the CIM table (procTree.ts `scanWinProcesses`), a PowerShell
  a look, so it is kept `WIN_TABLE_MS` (15 s); an empty table is a failed
  one and is not kept. Another user's processes (CIM gives them no command
  line) are left out. It has no CPU clock per process: Docket's cores are
  null and the page says "Docket's CPU not measured here".

### The roll-up

rollup.ts, pure, over the one grouping the book of what is running shares
(running/things.ts `groupsOf`; the words in shared/runningWords.ts;
docs/agents/what-is-running.md). A process is a thread's when a harness is above it in the
tree (the registry's harness pids), or, with none above it, when its
environment carried the thread's mark. A thread's processes under one child
of its harness are one group: a Bash call, or an MCP server (a child that is
no shell and runs a program or package named for MCP, or whose own word is
`mcp`: `isMcpServer`). A group is a virtual machine if it holds a
`qemu-system` process, an instance if it holds Electron, a browser or Xvfb,
else a job, named by what its processes run (`jobName` over `headOf`: the
program, and for a runner such as node, npx or java its next two words that
are no flag; never a file or folder a command names, never a shell's words)
— Tests, Typecheck, Gate, Proof, Build, Java build… — else by its heaviest
program that is no shell. A thread's jobs of one name are one cost. Agent
apps, MCP servers and Docket's own processes are one cost each across all
threads, with the count of threads. A process of Docket's that is no
thread's is `docket`, but an agent app kept warm (`harness`, checked first),
an add-on's server (`helper`) and a machine the keeper runs (`vm`, "Windows
VM" or "Work's Windows VM"; any other machine is "Virtual machine", since
its own name may say anything).

What it does not know: memory is resident memory as `ps` says it, so pages
two processes share are counted in each, and the rows can add up to more
than the unit's count. A process that began and ended between two looks is
in the unit's CPU clock, so in Docket's total, and in no part.

## The page

The Load page is gone (plan-CX-KHTVYn5-u, lane J1b): its meters are
Overview's in the Computers place (docs/DESIGN.md "Computers"), and its
lists are the Load section of each computer's own page
(src/renderer/src/surfaces/computers/LoadSection.tsx): Threads on {mac} in
Settings for this computer (`here.load`), and for the rest that computer's
page in the Computers place (`pc.load`; J1c, ComputerDetail.tsx). A
press on a computer's name in Overview opens that page
(`computerLoadPage`, lib/computerPage.ts). Its command, `open_load`, stays
for a stored key or a script and opens Overview; the menu has no Load row.
The meters and the read (`Meters`, `useHostLoads`) live in
surfaces/computers/hostLoads.tsx.

Overview stands every computer the window is linked to in one column, 40px
of air between two, each with its name, its one sentence and its meters. The
section shows one computer's meters and its list, under the heading "Load".
A computer's load: what is tight, in warning ink, a line
each; then two meters side by side, CPU and Memory, each one stack on its
own left edge (what it measures, the figure "84 of 90 GB", a 6px bar,
"Docket 79 GB" under the bar beside a dot of the bar's own ink). The bar has
two fills from one left edge, what is in use and over it Docket's part, each
slid by a transform (`indicatorShift`). The key's dot hangs in the gutter so
the words stand on the meter's edge, and is gone when there is no Docket
fill to name. A tight meter's fills are warning ink. Under a limit the
memory meter is "Memory limit"; the figure's hover says the load average, or
the limit with the whole machine's figure and the process slots.

Under the meters, a list on three columns that repeat under two quiet
headings: the name with whose it is under it, CPU, Memory, the figures
right-aligned in tabular numerals. Costs, Threads or Batches by the one
choice over the list, 24px under the meters (kept in `docket.load.show`, so
the next computer's page opens on the same list); five rows, then
"Show all" (six show whole), folded again when the choice changes. A row
that is a thread's is one button, named by its own words and figures with
"Open" before them for a reader: it closes Settings and opens the thread on
its host (lib/hostThreadOpen.ts, App's `onOpenHostThread`, as the Masters
page and the menu bar open one). A cost with no cores to say reads an en dash. With no table read,
the list's place says "Could not read what is running here"; where Docket's
part could not be read either, that one line is the cause, and the meters
add no key line of their own (a computer that lists its processes but not
Docket's cores, Windows, keeps "Docket's CPU not measured here"). A cost row's
cores are tenths in their right-aligned column: an idle row reads "0.0",
never a bare "0" under the others' tenths.

A computer with no reading says so in one line. With its link down,
Overview's sentence and the page's own line say its one state
(several-computers.md "One state for a computer": "Offline since 9:14 AM",
"Asleep", "Signed out", "Reconnecting…") and the section is absent, asking
nothing. With its link open, the section says "Update Docket here to see
its load" or "Did not answer". Before it has answered, each waits in
Skullet's bones of a sample computer, in its own place.

`useHostLoads` asks each linked computer (one alone, given its id, for a
computer's page) every `LOAD_POLL_MS` (5 s) while a page that shows it is
on screen and the window is in view, and never otherwise; one
read is out per computer at a time, so a slow machine gets no queue, and
only the newest read's answer is kept. A reading older than `LOAD_STALE_MS`
(15 s) shows as "Did not answer", the 15 s counted from when the window last
came into view if that is later: a window hidden for a minute does not call
every computer silent while its fresh answers come in; and a computer out of reach drops its
reading, so a reconnect waits for a fresh one.

Fixtures and pictures: surfaces/computers/LoadSection.fixtures.tsx (a calm
computer, a tight one, by thread and by batch, the window at its least, one
that could not read its processes, one out of reach, one too old, one
silent), `bun run ui:preview
src/renderer/src/surfaces/computers/LoadSection.preview.tsx#LoadStates --shot`.

## Host facts

Each computer also says a little about itself all the time, beside its
presence, so the box and every window know it without asking (plan
t4GVIlDpPqu2, lane B2). The record is open: named parts, each stamped with
the host's clock when it was read (src/shared/hostFacts.ts). A reader keeps
a part it does not know, so later lanes add parts without a new message.

| Part | What | Read |
|---|---|---|
| `load` | cores, CPU busy, memory used of the whole (the limit where there is one), what is tight in two words (`cpu`, `memory`) | 15 s |
| `pressure` | what is short in the table's own words (`what`: memory, swap, lag, load, cpu), the one-minute load average, Docket's own loop lag, swap used and whole (Linux). A part of its own, so `load` and the phone's contract keep their shape; a Docket that does not know it keeps it and reads `load.tight` | 15 s |
| `threads` | running, waiting, the cap, and `free`: as sent to a computer, the slots that computer may take here (the lower of its cross-host room and the cap's); on a computer's own row, the cap's alone | 15 s |
| `here` | he is at it: awake, unlocked, touched in the last 2 minutes; absent on the box | 15 s |
| `has` | a screen, the computer-use service with both grants, and `work` (Work on and LifeOS connected) | boot, a window forward, 10 min, and when grants or Work readiness change |
| `docket` | version and sha | boot, a window forward, 10 min, and when the updater changes |
| `sync` | every sync record this computer keeps, one a computer and kind (several-computers.md "One status a kind") | 15 s, and at once after a Sync now |
| `checkouts` | each linked checkout: project, branch, ahead, behind, uncommitted, fetched at; read by checkouts.ts in a round the slow read starts (`slow`; one `git status --porcelain=v2 --branch` a checkout), the collector takes the last round from memory (one-project-across-hosts.md "Checkouts on each computer") | with the slow parts, and at once after a round |
| `apps` | each agent app found and its version (claude, codex, muse, antigravity, cursor), as the Doctor last read them (binaries.ts `doctorVersions`, in memory): whether a row such as GPT-6.3 Astra (Codex 0.177.0) runs there. Nothing reads it yet to gate the spawn table, `list_hosts` or the picker | with the slow parts, and at once when a Doctor read moves a version (`onAppVersions`, `appsMoved`) |

The keeper is src/main/server/hostFacts.ts (`HostFactsCollector`). It has
no timer of its own: the quick parts are read on the running cap's own
15 s memory read (admission.ts `onRead`), the slow ones every 40th of those,
at boot and when a window comes forward. Every read is in memory or one
cheap system call (`os.cpus()`); no child process. A read that moved
nothing says nothing and keeps the part as it was, stamp and all, so a
part's stamp is when it last moved. `load` moves only past steps worth
acting on (`loadMoved`: a tenth of the cores, at least one; a twentieth of
the memory; what is tight), and so does `pressure` (`pressureMoved`: what
is short, the load by a quarter of itself, the loop across a line of the
table or by a quarter second, the swap by a tenth); every other part moves
on any change but its stamp. `sync` and `checkouts` carry stamps inside their lists too (a
record's `at` and `tried`, a row's `fetchedAt`) that move at every round:
a round that moved only those says nothing until they are ten minutes past
the ones sent (`partMoved`, `INNER_STAMPS`), so "last synced" is never more
than ten minutes behind and an idle computer sends nothing between. A
checkouts round the slow read starts says only what it found; Sync now also
says it is syncing as it starts. `has` is read again when the
computer-use service's grants change. The collector starts before Work
and reports `work: false` until the switch is on and the LifeOS session
says it is connected. It listens to both from the time Work starts.
Sign-out, loss of the connection or switching Work off clears the fact
at once. Older computers omit `work`, which means unknown.

On the wire the facts ride what already goes (relayServe.ts):
peer.register carries every part, and each peer.presence after it only the
parts that moved since that link last took them (`factsMoved`, kept per
link, reset when the link drops or a register fails). A part that does not
read is dropped alone; it never refuses the message it rides on. The box
keeps each computer's facts in memory (remote/hostsTable.ts): a register
takes the place of what it had, a presence's parts merge in (`mergeFacts`,
the newer stamp wins), and a computer whose link goes down keeps only its
slow parts, since its load, threads and here are no longer true.

`hosts.facts` (read) answers every computer the host knows: its own row first
(`own`, link up), then each relay row with its presence (link, since,
screen, power) and its newest facts, and his order of computers, the
setting `hosts.order` (a JSON list of environment ids; empty until he sets
one). A `hosts` push, to the sockets that asked `hosts.facts` alone (until one sends `hosts.unwatch`, as the phone
does when it leaves Computers, or closes), carries
one computer's entry when its presence moved
(a row that only changed its last-seen time has not) or its facts did, once
for both when they move together.
The host's own entry is pushed when its own facts or presence moved, so
facts reach the windows on every platform and for the box itself.
His order moving (`hosts.set`) sends those sockets a `hosts-order` push
with the whole order (`HostsTable.orderMoved`); a save that kept it sends
nothing. On a Mac, `macBridge.limits.set` changes the slots free to the
computer it names, which ride its link's facts: that link alone hears the
facts again at once (relayServe.ts `limitsMoved`), and only when they moved.

What one idle computer sends: nothing more than before. Its one
peer.presence a minute per link (the heartbeat that was there) carries no
facts while nothing moved; a part that moves adds that part to the next
presence, sent at once. A busy computer whose load or threads move past
their step sends at most one presence per 15 s read. A window asks
`hosts.facts` once per link when the first reader mounts (one feed for the
window, lib/hostFacts.ts `ensureHostFeed`) or the link comes back, takes
the answer in place of what it kept, then merges the pushes: no poll. It
keeps every computer each link lists, which the one state reads
(several-computers.md "One state for a computer").

Overview reads it (lib/hostFacts.ts): in each computer's sentence, "3 of 8
threads running, 2 waiting" (`threadsWords`), from that computer's own
`threads` part; none for a computer out of reach or one too old to say. The
computers stand in his order (`inHisOrder`: those he placed first, the
rest after, as they came), as the linked computer first by link id gives
it (the box keeps his settings), else this one's own: the order does not
hang on which link answered first.

## Tight, measured

Landon, 2026-12-21: "We need to build into masters to watch their
performance on the machine and auto load balance". That night two batches
ran on the box: its slice stood at 93 of 96 GiB with 12 GB of swap full,
the load at 60 to 266 on 32 cores, and the host's loop stalled 500 to
1,000 ms in every second for an hour, until the kernel ran out of memory.
His Macs sat idle.

One table says when a computer is tight (src/shared/hostPressure.ts
`PRESSURE`, pure, tested in hostPressure.test.ts). The computer reads it
of itself at each 15 s read (`pressureOf`), says or unsays each measure once
two reads in a row agree on that measure (so memory steady at 97% is said
while the loop's word comes and goes). Every measure is judged alone
(`measuresOf`) and held that way; only then are swap beside memory and a
full CPU beside a queue left out of the words (`said`), so reasons that
replace each other never leave a tight computer unsaid. It sends it in `load.tight` (two words every Docket reads)
and in the `pressure` part (its own words and the numbers).

| Measure | Tight at | Room below | That night |
|---|---|---|---|
| Memory in use, of the limit (the slice's `memory.high`/`max` on the box, else the machine; admission.ts) | 90% | 75% | 97% |
| Swap in use, counted only with memory past 80% | 90% | | 100% |
| One-minute load average a core | 1.5 | 1.0 | 1.9 to 8.3 |
| Cores busy, of the cores | 90% | 70% | |
| Docket's own loop: the middle of its last 15 one-second worst delays (stalls.ts `sustainedLagMs`) | 250 ms | 100 ms | 500 to 1,000 ms |
| Free disk under 200 GB, or under a quarter of a smaller disk (`diskShare`), as a share of that | 95% | 85% | |

The disk is the one Docket's data is on. The loop's measure is a median on purpose: one long pause in a quiet
quarter minute reads as nothing, and a loop behind in most seconds reads as
behind. `room` (`hasRoom`) is lower than `tight`: a computer takes work
moved off another only with room to spare, so two computers near the line
never pass a thread back and forth. The mover reads it
(several-computers.md "Moving for load").

Who reads it: placement (`isOpen`, and `fullness` for which has the most room;
src/shared/hostRoom.ts, several-computers.md "Placement by load"), the window's own starts (lib/startBalance.ts), the mover (loadMover.ts: tight for 30 s without a break to
leave, `hasRoom` to arrive), `list_hosts` (`load.why`, "at 97% memory and 700 ms
behind", `pressureWords` over `numbersOf`). The measure moves no admission:
the running cap still holds new starts on memory alone ("Waiting for
memory").

A proof makes one instance tight without loading the machine:
`TEMP_CODE_TEST_PRESSURE_FILE=<file>` names a JSON file whose numbers the
computer says in place of its own at each read (`{"memShare": 0.96,
"lagMs": 700, "load1": 60}`; hostFacts.ts `pressureSeam`). Unset, as in
every installed Docket, nothing is read. It changes what the computer says
of itself, never what it admits.

## Proof

Unit: load/rollup.test.ts (a small box of 21 processes: every kind, the
names, the thread and batch sums, CPU from two looks), load/look.test.ts
(the cgroup and `/proc` readings from the box's own files, each platform's
look), load/sampler.test.ts (two looks on a first read, a shared read, a
young answer given again, an environment read once, nothing between reads,
the tight words), src/shared/hostLoad.test.ts (the figures in words),
computers/LoadSection.dom.test.tsx (the section's states, the list's
choice kept, a press on a thread), computers/hostLoads.poll.dom.test.tsx
(one read out per computer, a quiet reading expiring, a dropped link, one
computer alone), lib/settingsMapGuard.dom.test.tsx (`here.load` and
`pc.load` drawn). Host facts: src/shared/hostFacts.test.ts (what
moved, the inner stamps held, the merge, the words, the order),
server/hostFacts.test.ts (quiet within a step, a no-op sync round said to
no one, the slow rounds on the slow read, the free slots per caller, here,
focus, Work), placement.server.test.ts (Work changes across two headless
servers), checkouts.test.ts (no timer past the first round),
remote/hostsTable.test.ts (the answer, the pushes), relayServe.test.ts
(every part with register, the moved ones with presence, all again after a
drop), peerCalls.test.ts (both schemas carry facts and keep an unknown
part), admission.test.ts (`onRead`), computers/Overview.dom.test.tsx (the
sentence) and computers/LoadSection.dom.test.tsx (his order).

Live, on the box, 2026-12-08, the real sampler beside the cgroup's files
and `ps` over the unit's pids: the slice 59 of 90 GB and 6,760 of 16,000
slots against the same from `memory.current`, `memory.high`, `pids.current`
and `pids.max`; Docket 53 GB against the unit's `memory.current` 53 GB;
Docket's processes 48 GB in 390 against `ps` 49.3 GB in 386 a few seconds
later; the Windows VM 8.1 GB against 8.1; MCP servers 16 GB against 17.0 GB
by grep for the two servers' names; agent apps 12 GB against 12.6.
