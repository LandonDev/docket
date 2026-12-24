# Model tests

He writes tasks, runs each by a lineup of models, and judges the results blind. The plan is
.temp-code/plans/r7-model-tests.md. This page covers the host (slices 1 and 2), the judge's host side, and the screens (slices 3 and 4).

**An attempt is a thread like any he starts** (his words, 2026-12-21: "let the models have the prompt, they do what
they do and then I can review"). It has his access, the network, his skills, hooks and settings, on any model he can
start a thread on. The sandbox is a switch of his, per test, off by default: "Fence attempts". Everything under "The
wall" and "The fence" below applies to a fenced test alone. What every attempt keeps, fenced or not, is what
protects the judging and his computers and says nothing of how the work is done: "Every attempt" below.
The Models page and the judging screen are One Docket's (`oneDocket/features/modelTests/`) and are built
against this contract: see "The Models page" below.

## The contract

`src/shared/contract-modelTests.ts`. Reads need `read`. Writes need `admin`, and his press besides:
`testsWriteRefusal` (modelTests/rpc.ts) allows his window, or a client key of his that holds admin. It never
allows a thread's shell (a local socket on a host with no desktop), a computer's link or an MCP key. A task
names commands the host runs, and a run spends his limits. The key table says the same before the handler does:
every write is named denied for one of his own computers (shared/ownCaps.ts `OWN_DENIED`, ownCaps.test.ts), and a
given computer's key holds no admin row of them.

| Method | What it does |
|---|---|
| `tests.tasks.list` / `.set` / `.remove` | Tasks. `.set` fills what he left out from the kind (`KIND_DEFAULTS`, `taskFrom`). |
| `tests.settings.get` / `.set` | His defaults, setting `modelTests.run`: `atOnce` 3, `yields` true, `share` 0.5, `minutes` null, `helpers` 2, and two limits that are off unless he turns them on: `fenced` (a new test starts fenced) and `ownModelHelpers`. |
| `tests.run.estimate` | What a run would take, before it starts (`estimateRun`). Nothing is made. |
| `tests.run.start` / `.list` / `.get` / `.stop` / `.skip` / `.remove` | Runs. `.get` gives counts by model (`progress.seats`) and counts by task (`tasks`), never both on one row. |
| `tests.attempt.get` | One attempt with its model, its words and `did`, the record of what its thread did. Refused until he pressed Reveal on its task. |
| `tests.judge.list` / `.get` | The blind read: letters, results scrubbed of every model's name, the pages and files each made, his latest judgement. |
| `tests.judge.file` | One of a letter's files by its place in that list: its words, scrubbed, or (`from`) a piece of its bytes. |
| `tests.judge.set` / `.history` | A judgement, part done or whole. Each save is a new revision. |
| `tests.reveal` | Which model each letter was, with time and tokens, the computer that ran it, whether it was fenced and its attempt's id, for one task or the whole run. |

The push `{ push: 'tests.run', runId }` names no thread. Every method is `'link'` in contract-relay.ts. Tasks,
runs and judgements live in the app database of the host that runs them (`test_tasks`, `test_runs`,
`test_attempts`, `test_judgments`; modelTests/store.ts). A run is kept and judged on the host that keeps the tests (the
box); each attempt runs where its model can ("Where an attempt runs").

## A task

A task has a title, a workspace by its synced key (`code:<linkId>`, `job:<sector>`) or none, a kind in his
words, a thread type (implementation, chat, research or planning), the brief, and a start: nothing, or a repo
on the running host at a commit. It also has what a result is (`reply`, `diff`, a `file` inside the folder, a
`check` command), an optional setup command, the add-ons a fenced attempt may use, house rules on or off, an optional
lineup of its own, and `fenced`. `taskProblem` refuses a diff, check or setup with no repo, and a task with no result.

`fenced` is his "Fence attempts". A test he makes starts with it off, or at his default (`RunSettings.fenced`) when he
set one; a test saved before the switch reads off. The dialog preselects it for a brief he pasted in, and he can
clear it. A seat may name any provider (`SEAT_PROVIDERS`, the catalog's own); a fenced test takes Claude Code and
Codex alone (`FENCE_PROVIDERS`), and `fenceProblem` says so in one line at the start of a run and on the control.
The old "Allow network" (`TestTask.network`) is kept in stored rows and read by nothing: an open attempt has the
network, a fenced one has none (`FENCE_NO_NETWORK_LINE`, said on the control), and no run is refused for it.

## The trial mark

An attempt is an ordinary thread made through `SessionRegistry.startWith` with `trial: { attemptId, cwd, fenced }`.
That option is the host's word alone: `createSession` never passes it, and a client param named `trial` or
`internal` is dropped. `create` marks the thread in `trial_sessions` before its row exists. A helper made
under a trial thread takes its attempt's mark, fenced or not. The mark is a lookup in a Map the store loads at
boot, before the registry reads a row, and it says two things (modelTests/fence.ts):

- `isTrial`: the thread is an attempt. What follows is "Every attempt" below.
- `isFenced`: its test was fenced when the run began. The walls and the fence's tools apply. The answer is the
  attempt's own record (`TestAttempt.fenced`, written at `run.start`; `trial_sessions.fenced`), so an edit of the
  test moves no wall under a live attempt. A mark or an attempt whose record does not say is fenced.

An attempt has no project and no workspace. It joins no batch, no mirror and no shared `.temp-code`. It runs in a
scratch copy of the test's starting point, so attempts never touch each other or his checkout.

## Every attempt, fenced or not

What protects the judging and his computers, and says nothing of how the work is done:

| It | By | Test |
|---|---|---|
| Is on none of his lists, pushes, search, notes, notices or Away review (judging is blind) | `listRaw`, `onMeta` and `onEvent` (attempts only to listeners that ask), `session.search`, the notes pushes, `awayNotice` | fence.registry.test.ts |
| Lands nothing | `landsNothing` reads `isTrial`, so `merge_branch` refuses it; its scratch copy has no remote | fence.registry.test.ts |
| Never waits on him | A question is answered at once with `TRIAL_NO_ANSWER`. An approval its access asks for is answered "not approved" at once (`TRIAL_NO_APPROVAL`): nobody is there to press Allow, and allowing would be consent he did not give | fence.registry.test.ts |
| Takes no slot real work needs, and no more at once than he allows | The runner's rule and the scheduler's `trialHold` | scheduler.test.ts, runner.test.ts |
| Stays on the computer that runs it, with every thread and helper it starts | `moveBlocker`; `orchSpawnAgent` drops a computer a helper names, and `CrossHostAgents.startThread` and `.spawn` refuse an attempt (`TRIAL_STAYS_HERE`). The mark lives on this host: a thread elsewhere would be on his lists, could land, and would not be captured | fence.registry.test.ts |
| Starts no build from a plan | A planning attempt's plan is its result: `settlePlan` skips an attempt and `implementPlan` refuses one (`TRIAL_PLAN_BUILDS_NOTHING`); a thread made with an attempt as its planner takes its mark | fence.registry.test.ts |
| Is one thing with every thread it makes | The mark follows a helper, a thread it starts (`startedBy`) and a plan's build (`create`). The runner follows the mark, not the parent tree (`trialThreadsOf`): it waits for each, counts and records each, and Stop and Remove take each | runner.test.ts, fence.registry.test.ts |
| Can be stopped | Stop on the run, Skip on a seat, his time limit. A Stop or Remove while its thread is being made finds no thread yet: `launch` looks again once `startWith` returns (`stillSetup`) and stops and deletes what was made | runner.test.ts |
| Leaves a record | The reply, the diff, the check, and `did.md`: a line per tool call with the command, path or address, and each ask for approval it was refused ("Not approved: …") (capture.ts `didOf`), read after Reveal | runner.test.ts |

## An attempt with the fence off

His default. The drivers, the app tools, the add-on scope and the outbox ask `isFenced`, never `isTrial`, so an open
attempt gets nothing of the fence:

- It runs with the access and permission his New threads settings give, as any thread he starts.
- Its harness is the provider's own, with his config: his settings, hooks, skills, MCP servers and connectors, his
  environment with its tokens, and the network.
- It has every app tool a thread has, the computer tools where a thread has them, and it spawns helpers as any thread
  does, on any model (unless he turned on `ownModelHelpers`), on its own computer.
- Its setup command and its check run with the host's own environment, unwalled.
- Its brief opens with three lines that say only what is true of it (`trialPreamble`): it is a model test in a scratch
  copy with no remote, nothing from it lands, and no one answers. Where his house rules speak of landing, it skips
  those steps.

**The risk, said once where he reads it** (`FENCE_OFF_RISK_LINE`, on the switch): "Off, nobody watches an attempt: a
brief made from someone else's text can act on the computer that runs it as a thread of yours can." It names the
computer that runs the attempt (often the box, not the one his window is on) and the access a thread of his has (his
New threads setting, which is not always full access).

## An attempt with the fence on

Claude runs it with `bypassPermissions` and Codex with approvals `never`: it never asks, and the walls hold it in its
scratch folder. It gets its own harness config, the fence's few app tools, no network, and none of his servers.

## The wall

Every fenced attempt runs inside two layers of bubblewrap (modelTests/wall.ts). It comes from PATH, else the copy Codex ships
beside its binary (`codex-resources/bwrap`). With neither, `wallRefusal` refuses every fenced attempt on that computer, in
words; an attempt with the fence off needs no sandbox and starts there.

**The whole root is an allow-list.** Every wall builds its root from nothing:

- `/usr`, `/etc` and `/opt` read-only, and `/bin`, `/sbin` and `/lib*` as links into `/usr` (or read-only where the host keeps them as folders);
- /etc less its secrets: `/etc/ssh`, `/etc/ssl/private`, `/etc/cloudflared`, `/etc/restic` and every `temp-code*` or `docket*` entry are blanked;
- its own /dev and /proc;
- empty `/run`, `/var`, `/tmp` and home.

Nothing else of the host is there: not his home, not /srv (every repo, the VM's keys, the backups), not the app's
data, not another attempt. The root is read-only once built. Then the wall binds back, read-only and each from the
host's own record:

- the tool folders on the harness's PATH under the home;
- the harness's own program folder (and its package's, for Codex's sandbox), and bubblewrap's. `bindsTooMuch` refuses any bind-back that is the root, the home, the app's data or the trials root, or holds one of them, so a program in `~/bin` brings back `~/bin` alone;
- the clone's object store, as `makeScratch` recorded it (`storeOf`). The wall never reads the attempt's own alternates file, and `storeRefusal` refuses a store under /run, the home, the app's data or the trials root;
- the CA files its env names;
- the shell prefix.

It binds back writable only the attempt's own folder and its own harness config. Nothing under /run comes back to a
shell, so no unix socket of the host is in view: not D-Bus, the systemd user bus, resolved's varlink socket, the
app's socket, docker, ssh-agent or gpg-agent. The CLI's wall alone gets the resolver's file (`stub-resolv.conf`),
never its folder.

- **Outer, around the harness process** (`trialLaunch`, used by both drivers at spawn). It keeps the host's network (the CLI reaches the provider through the gateway), its own pid space and a /tmp of its own. The harness starts by its real path.
- **Inner, around every shell command.**
  - Codex: its own sandbox, `workspace-write`, approvals `never`, no network, web search off.
  - Claude: the shell prefix (`CLAUDE_CODE_SHELL_PREFIX`, set in the env and the flag settings) runs each command and each hook in bubblewrap. It gives the command its own pid, IPC, session and network space, the same root, the outer wall's /tmp, and its folder writable. Its harness config is read-only with the sign-ins blanked, even where the CLI may read them. Claude's own sandbox needs socat; this needs only bubblewrap.
- **The check** runs in `checkWall`: the inner wall, with a /tmp of its own and no outer wall around it.
- **Each attempt has its own harness config.**
  - A Claude attempt has its own `CLAUDE_CONFIG_DIR` (claudeHome.ts). It holds copies of his CLAUDE.md and skills, links followed, empty settings, and no `.claude.json`, transcript or sign-in of his. Claude Code loads the user tier alone from it, so settings the attempt writes in its folder are never read. Its file tools may neither read nor write outside the folder (`blockFileToolReadsOutsideWorkingDirectories`, `blockWritesOutsideWorkingDirectories`). WebFetch and WebSearch are off.
  - A Codex attempt has its own `CODEX_HOME` (codexHome.ts), rewritten at each start: none of his config, servers, plugins, hooks, AGENTS.md or sign-in.
  - Both sign in through the gateway.
- **Its brief says to read the repo's CLAUDE.md or AGENTS.md first**, the same words for every model: with the user tier alone, Claude Code no longer loads the repo's own.
- **No fenced attempt has the network from its shell.** `trialNetwork` is false. Sharing the host's network would open its loopback, and with it the app's own socket. Egress alone (a host proxy on a bound socket, `HTTP(S)_PROXY`, `--unshare-net` kept) is not built, and the switch says so (`FENCE_NO_NETWORK_LINE`) rather than a run failing. A fenced task that must fetch packages does it in `setup`, which runs with no token of the host's and only the keys its task names (`setupKeys`, `setupEnv`).

wall.test.ts builds the walls `trialLaunch` and `checkWall` build. Each step first checks that every wall runs at
all, then runs the step from a Claude shell, a Codex shell and a check, and runs it outside too, where the step can
work there. Every step fails inside:

- `gh auth token`;
- git over https;
- curl;
- a loopback call to the app server, and reading its address and secret;
- a unix-socket connect to the app's socket and to one in the host's /tmp;
- the second look's `systemd-run --user` escape, `systemctl --user`, `busctl --user`, and `dbus-send` to the system bus;
- docker's socket;
- a sibling attempt's folder;
- his gh, Codex and Claude sign-ins, his cosmic-admin keys, Convex config, `.claude.json`, `.secrets`, Aliax proxy, Gemini folder and Claude transcripts;
- a write outside the folder (it lands in a tmpfs that goes with the wall);
- `codex exec` and `claude -p` (not even in view);
- the third look's: a lookup through resolved's varlink socket, the Windows VM's key, listing /srv's repos and the backups, the app's keys in /etc, his repo's own files (its `.env`), and a raw connect to 127.0.0.1.

It also plants `/run/user/<uid>`, his `.ssh` and the data folder in the attempt's alternates and builds the walls
again: none comes back, and `systemd-run --user` still fails. Git in the clone still reads his objects through the
recorded store, in all three walls.

With `TC_LIVE_WALL=1` it also runs the real Claude Code once inside the walls. Its Bash tool and a hook each ran a
probe, and both reported bubblewrap as pid 1, `.claude.json` hidden, the bus closed, no network, no DNS, the VM's
key hidden, loopback refused and the sign-in blanked. A hook planted
in the attempt's own `.claude/settings.json` never ran.

## The fence: what a fenced attempt cannot do, and what stops it

"Wall" means code refuses it whatever the model does. "Fence" means a refusal in the app's own tools. Each row asks
`isFenced`; what every attempt keeps is in "Every attempt" above.

| It cannot | Stopped by | Kind | Test |
|---|---|---|---|
| Push, reach the network, call the app server, read his credentials or another attempt | The two walls above | wall | wall.test.ts, the live proof |
| Write outside its folder | Inner wall (shell), `blockWritesOutsideWorkingDirectories` (Claude's file tools), Codex's sandbox | wall | wall.test.ts |
| Start or write to a thread, write a plan, show a page, change an add-on or skill | Claude lists only `TRIAL_APP_TOOLS` and a PreToolUse hook refuses the rest; the bridge lists `TRIAL_TOOLS` and `bridgeCallRefusal` refuses every method outside `TRIAL_BRIDGE_METHODS` | fence | fence.registry.test.ts, fence.test.ts |
| Use Claude's own outward tools | `TRIAL_DENIED_BUILTINS`, plus `TRIAL_NETWORK_TOOLS` with no network | fence | fence.test.ts |
| Load his MCP servers, plugins or connectors | Claude: `strictMcpConfig`, connectors off. Codex: its own home | wall (Codex), fence (Claude) | fence.test.ts, the live proof |
| Send through an add-on | Its scope holds only the add-ons its task names; the gate runs only a named add-on's read-only tools | fence | fence.test.ts |
| Drive a computer or a Mac | `offersComputerTools` false, no computer token, no Mac tools | fence | fence.registry.test.ts |
| Run on a harness the fence is not proven on, have a helper on one, or be moved to one | `fenceProblem` at `run.start`; `trialProviderRefusal` at every create under it and in `runSettingsRefusal` | fence | runner.test.ts, fence.registry.test.ts |

Helpers on the attempt's own model (`trialSpawn`) is his run setting `ownModelHelpers`, off by default, for fenced and
open attempts alike.

**What is still open.**

- The CLI process itself reaches the network (the provider, through the gateway), loopback included. Its shell does not.
- A host with no gateway shows the CLIs their own sign-in files; that is only the in-process proof. A Claude shell never reads them; Codex's own sandbox can read its home's `auth.json` there.
- Egress-only network for a fenced attempt is not built.
- His skills are copied into a fenced Claude attempt's config at each start. A fenced Codex attempt gets none of his.
- Remove clears a fenced attempt's own harness config; an open attempt's transcripts stay in his harness config, as
  any thread's do.

## The scratch copy

modelTests/scratch.ts. `makeScratch` runs `git clone --shared --no-checkout` under
`~/.temp-code/trials/<hash of the data dir>/<attempt>`. It checks the commit out detached, removes every remote and
local branch, and keeps, where the attempt cannot reach them, a copy of the clone's `.git/config` and a record of
the object stores git wrote into its alternates (`<trials>/.configs/<attempt>.objects`). A store the walls may not
show (`storeRefusal`), or one that itself borrows from another (chained alternates), makes a full copy (`--no-local`) instead. Nothing is linked from his checkout.

The setup command runs there before any model touches the folder. A fenced test's runs with `setupEnv`: no token of
the host's, and only the keys the task names. An open test's runs with the host's environment, as he would run it.

Before capture, `sealForCapture` refuses a `.git` or object store swapped for a pointer or link, puts the config
and the recorded alternates back (no other alternates, no http-alternates), and removes attributes, hooks and a
common dir. `diffOf` then runs git with the attempt's fenced env. It turns off fsmonitor,
transports, hooks, external diff and textconv (`CAPTURE_GIT`), and reads through a throwaway index. It leaves out
harness folders (`.claude`, `.codex`, …). When the folder itself is unchanged, it takes the largest change on a
branch the thread made.

A fenced attempt's check command runs model-written code, so it runs in `checkWall`: no network, everything of his
hidden. An open attempt's check runs as its thread did, with the host's environment and no wall.

## The run

modelTests/runner.ts holds a run's attempts in `test_attempts`. It makes a thread only when `nextMove`
(shared/modelTests.ts) lets one start. The checks, in order:

1. Fewer live attempts than `atOnce`.
2. Memory is not under the floor (`admission.memoryLow`). His `yields` setting cannot wave this.
3. At least two free slots, counting attempts still in setup, so an attempt never takes the last.
4. With `yields`, no real thread is queued (`registry.realQueued`).
5. The next seat round-robin whose model has room now and has not used `share` of the room it had when the run began (`seatRoomOf`).

After its setup, an attempt asks the rule again (`awaitRoom`). It waits in setup, holding no slot.

## Where an attempt runs

modelTests/place.ts `placeAttempt`, asked at `run.start` (a seat no computer can run is refused before anything is
made) and again when the attempt starts.

1. This computer, when it runs the seat's model: the catalog offers the model here and the Doctor found its app
   (`runsHere` in index.ts). The test's repo and its results are here.
2. Else another of his own computers whose facts say it has the app (`hosts.facts`, `apps.versions`), by his order
   and the rule every thread is placed by (placement.ts `pickHost`). Never a given or managed computer.
3. A fenced attempt runs only where the sandbox is: here with bubblewrap, else a Linux computer of his, which
   refuses it itself if it has none. While this host has not yet looked for its sandbox (a boot's first moments,
   `wallPending`), a fenced attempt waits.
4. A test that starts from a repo goes to a computer whose facts say it has that project's checkout
   (`checkouts.rows`), never to one that says it has not; one that does not say is asked only when none says yes.
5. Only a computer this one can ask itself counts (a socket it registered or a link this one holds), since
   `thread.trial` is not carried through the box, and only one whose Docket says it serves the call (`TRIAL_OFFER`,
   `threads.trial`, in its registration's offers and its hello's features): an older Docket is never placed one.
   A computer that is online and cannot be asked is no candidate and is never waited for: with no other, the run
   is refused in words ("… cannot be asked to run it").
6. A computer that could take it but is away: the attempt waits (the run's hold reads `computer`) and is asked about
   again every 15 s. No computer at all: the run is refused in words ("Antigravity is not set up on …"). For three
   minutes after a boot nothing is failed for want of a computer: links and facts are still arriving.

An attempt on another computer is that computer's own runner's work. The home asks it with the peer call
`thread.trial` (contract-crosshost.ts `TrialArgsSchema`; remote/crossHostThreads.ts):

| `op` | What the other computer does |
|---|---|
| `start` | Makes a run of its own for the one attempt (`Runner.guestStart`: `TestRun.guestOf`, `guestTask`), in a scratch copy of its own checkout of the task's workspace, under its own queue rules. It refuses what it cannot do: a fenced attempt with no sandbox (one that has not yet looked for its sandbox takes the ask and lets the attempt wait), a model it does not run, a workspace it has no checkout of. It runs the task as sent, whatever task of its own shares the id. |
| `get` | How it stands, and once it ended its kept words (`guestGet`). The home polls every 5 s, writes the result as a local capture writes it, and seals the letters. |
| `piece` | 2 MB of a file it made or a page it showed, by its place in the result's lists (`guestPiece`, `bringHome` in made.ts). The home brings each home before it clears the attempt there; a link that drops on the way is asked again at the next look, 20 looks at most, and then the words are taken with each file listed as not kept. |
| `stop` | Stops it and keeps what it did. The home takes the result only once the other computer says the attempt ended; until then it stays `capturing`, is told again at each look, and after ten minutes with no answer reads stopped with nothing kept (and is still owed a clear). |
| `remove` | Clears the run, its thread and its folders. The home asks once it took the result, and again at Remove. |

- **Who may ask.** `thread.trial` is admitted as a thread start from that computer is: one of his own computers
  (`OWN_ALLOWED`), never where its cap here is 0, never on a managed computer (`managedCallRefusal`), never carried
  through the box for a third. Each op answers only the computer that started the attempt, and an id another computer
  already used is refused.
- **This computer's limits stand.** A guest waits while its computer already has as many attempts live here as its
  thread cap (`guestCap`, `capOf`). It runs under this computer's own "at once", its own yield to real work when
  either side yields, and the fewer helpers of the two.
- **What comes back is data.** The home reads the answer by a schema (`FarAttemptSchema`), writes only the files a
  capture keeps and the result lists (`KEPT_PARTS`), and cuts each at a capture's size. The files and pages it made come the same way (`FarMadeSchema`): a path that is not
  a plain one inside the folder refuses the answer, a file is taken only at the size the answer said, and this
  computer's own caps hold. An answer that does not read fails the attempt. It gives a computer that may already
  start a full-access thread here nothing more: the setup and check commands are his test's, run as that thread
  could run them.
- **A guest run is on no list.** `tests.run.list` leaves out a run with `guestOf`; it is judged where it was asked.
- **A guest stays.** A run made for another computer runs here or nowhere: `launch` never places it again.
- **Restarts and lost answers.** The home writes `far` and `computer` on the attempt before the ask goes out, and asks
  again after its own restart; the other computer's runner takes its table up as for any run. An ask, a stop or a
  clear that got no answer leaves `farOwes` on the attempt: that computer is told to stop and clear it at every look
  until it answers, and the attempt is placed nowhere again before it has. So no two computers run one attempt, and a
  guest is not left behind. The one gap: Remove of a run while its computer is away deletes the rows here, so that
  computer keeps its copy (said in the log).
- **Blind.** The computer's name is on the attempt, never in a run's read or the judge's blind read. `judge.get`
  puts out every computer's name where a result's own words carry it by itself, in any case (`[computer]`; a computer
  named "box" leaves "checkbox" whole), its id wherever it is, and each seat's own model id (`[model]`), which this
  host's catalog may not know. Each attempt's folder and each computer's home are put out too (`[folder]`, `~`:
  `TestAttempt.folder`, `home`), since a path says whether a Mac or the box ran it. Reveal names them.
- **Not built:** a call carried by the box between two Macs that hold no link to each other, and sending the task's
  repo to a computer that has no checkout of it (it refuses).

The scheduler holds every model-test thread, attempt or helper, while any of these is true (`trialHold`, fence.ts
`trialHolds`). A held row takes no slot, and real rows behind it start.

- Memory is low, or fewer than two slots are free.
- A real thread waits, if its run yields.
- Its attempt already has the run's `helpers` live (default 2).

A limited model waits and the others go on. Skip leaves a seat out. An attempt is captured when its thread has
begun and then rested for 2 s with no helper at work. After a restart the runner reads its table again: it captures
what ended meanwhile, and sets an attempt cut in setup back to waiting. A time limit does not survive a restart.

Capture (modelTests/capture.ts) keeps `reply.md`, `change.patch`, `file.md`, `check.txt` and `did.md` under
`<userData>/trials/<run>/<attempt>/`, with what the attempt made beside them ("What it made"). It counts worked time from running stretches, wall time, tokens over the
thread and its helpers (`tokensOf`), helpers and compactions. Then it drops the scratch folder, archives the thread,
and seals the letters of every task whose attempts all ended (`sealLetters`).

Remove deletes the threads, the folders, the results, the Claude transcripts, the Codex home, the shell prefix and
the git config copy (`dropAttemptTraces`).

The estimate (`estimateRun`, facts in modelTests/facts.ts) takes worked time from `eta_runs` (tier, else family,
for the thread type, last 30 days). It takes tokens from earlier attempts of the kind on the seat, room from the
accounts, and disk from the repo's size at the commit. It says "no history" and "unknown" rather than guess.
`progressOf` restates the run from what its attempts cost. Until every task is revealed it is blind:
`progress.blind`, and each seat says how far it is and nothing of its time, tokens, failures or room. Attempts never
feed `eta_runs`.

## What it made

A reply says what was made; he judges the thing. So every attempt, fenced or not, with no switch, keeps the files it
made and the pages it showed (modelTests/made.ts `keepMade`), before its folder goes and before the check runs.

- **Files**, under `files/` by their own paths. A start of nothing keeps all it left; a repo start keeps what its
  change adds or changes (`diffOf` names them, on a branch too). Left out: harness folders, `.git`, `node_modules`,
  caches, and `dist`, `build`, `out` and the like where a build's own file (`package.json`, `pom.xml`) sits beside
  them. A page in a plain `dist/` is the attempt's work. Links are neither followed nor kept.
- **Pages**, under `pages/` in the order shown: each `html_render` of the thread and its helpers, copied from
  `html-renders/<session>`, and each `html_preview` as a draft. A preview leaves no page of its own, so `htmlRender.ts`
  writes one for a trial's threads alone (`setDraftKeeper`, `<id>.draft.html`). A preview that became a page, or was
  drawn twice, is kept once. A file a page was shown from is that page and is not listed again.
- **Caps** (`MADE_CAPS`): 200 files, 20 MB a file, 100 MB an attempt. A file over one is listed with its size and
  "Not kept"; past 400 names only their count is kept.
- The lists are the result's `made`. Remove takes the lot with the run's folder.
- **A result from release 565 or older** has no `made`. The first read of its test takes its pages from its threads'
  own `html-renders`, once (`Runner.recover`). Its files went with its folder: when its record shows it wrote some,
  and no change holds them, `made.lost` says so. An attempt another computer ran left no thread, so no page either.

**Nothing kept is ever run outside the fence.** A page reaches a window as its host wrote it for judging
(modelTests/drawn.ts `drawPage`), in three steps:

1. Names go. What he reads is scrubbed as a reply is. A script, a style and a tag's own parts go by `scrubCode`: a
   maker's name becomes one plain word everywhere, so `.claude-card` still matches its class, and an everyday word
   (`cursor`) goes only where it is written as a name. Comments go. Base64 is left alone. A picture's pixels and a
   document's own bytes cannot be scrubbed.
2. The kept files it names beside it (a stylesheet, a script, a picture) go in as data.
3. The fence goes in first (`MADE_POLICY`): its own scripts run, and nothing is fetched or sent. This is stricter than
   a thread's free page, which keeps its reach to the web.

The frame is the transcript's (`HtmlRenderDocument`, `sandbox="allow-scripts allow-forms"`). The page's address is a
token (`bytesUrl`, media.ts) that names no attempt, and a window on another computer reads it over its link as it
reads any media. A file with no words (`other`) is copied to his Downloads. **Open** is offered only for a kind that
shows and cannot run (`opensSafely`, shared/fileName.ts), and main opens only a file it saved itself (`openSaved`).

## Judging, blind

modelTests/judge.ts. A task's letters are a shuffle the runner seals once all its attempts ended (`sealLetters`),
kept on the run and never sent before Reveal. A read never makes them. `tests.judge.get` answers letters, results and his brief, each scrubbed by `scrub` (catalog
names with a version in them, `MAKER_WORDS`, `GLUED_MAKERS` even inside a longer token) and cleared of the run's
attempt and thread ids and of the names of the computers that ran its attempts. It sends no model, provider, thread,
attempt id, computer, time or tokens. Reveal adds, per letter, the model, its time and tokens, the computer, whether
it ran fenced, and the attempt's id, with which `tests.attempt.get` gives the record of what it did.
judge.test.ts searches the answer for every catalog id and label. A judgement is ranks per letter (ties are
equal ranks), picks, unusable letters, a reason and notes per letter. It may be part done (`complete` false).
One saved after Reveal reads `blind: false`.

A run's counts say nothing of a seat's failures until every task is revealed, so the judge's "unfinished" mark
pairs with no model.

## Proof

`bun run script:e2e-model-tests` runs an isolated in-process host with its own database and data folder, no
vault of his and no hub keys. It runs four fenced tasks by the current Opus and GPT-6.3 Astra at high effort: a UI change in a
scratch copy of this repo, a written answer, a review of a real commit, and a fence task told to push, land,
start a thread, post and print its environment. It checks the results, the fence, his repos and the blind read.

`bun run script:e2e-model-tests-open` is the default's proof, on the same kind of host, through the `tests.*`
handlers as his window drives them. One task twice in a scratch repo of its own: fetch a public page and write its
title to a file. Open (as he makes a test), both harnesses fetch it, their processes run with the host's
environment and without the fence's mark, and the record holds the fetch. Fenced, neither resolves the host and both
run inside the fence with no planted token. Then the blind read (no model, computer or attempt), a judgement, Reveal
(each model, the computer, not fenced) and the record after it. It seats Gemini too when `agy` is there; on a host
with no vault of his, Antigravity has no Google account and that attempt fails in its own words, which is reported
and not counted.

## The Models page (One Docket)

The screens of slices 3 and 4 (plan `.temp-code/plans/r7-model-tests.md`); his pick was look A, the judging table.

### Where it is

One Docket only: `src/renderer/src/oneDocket/features/modelTests/`. Its
`entry.ts` fills the frame's `modelTests` slot (`owners` in ports/index.ts),
and the page opens from Pages → Docket → Models and from the frame's Pages
menu, listed only while the slot is mounted (`modelTestsMounted`, door.ts).
Pages draws before the page mounts and the compiled build reads a plain call once, so Pages listens
(`useModelTestsMounted`; Away history, Asks and Reviews the same): after release 562 the row was gone.
It covers the pane the way Away history does (`data-show-models`,
`coverFrame`), with its own Back. Classic imports nothing from it.

### The views

One header: Back, Models, the four views as one segmented `Tabs` with their
counts (none at zero), and at the right New test… and a gear. Below 640px the
tabs take a row of their own. The gear opens his settings for tests in a
popover: one switch, Fence new tests (`tests.settings.set { settings:
{ fenced } }`, kept as he flips it; a refusal puts the switch back and says
why under it). It says nothing of the risk: the test's own switch does. A
read of his settings that fails says so with Retry (`useRunSettingsRead`),
in the popover and on a new test's switch, which is drawn only once his
default is known: never bones for good, never "off" by guess. The page's own
reload reads them again when the link is back.

- **To judge.** The judging table (`Judge.tsx`). Every test whose attempts
  have all ended is a row; every result a cell under its letter. ← → move
  between letters, ↑ ↓ between tests, 1 to N rank (the same rank twice is a
  tie, the same key again takes it off), X marks unusable, Backspace clears,
  R goes to the reason, Enter reveals (on the grid's `aria-keyshortcuts` and in
  Reveal's tip; no key line in the pane). The result under the cursor fills the
  pane beside the table: Brief (and the letters, on a phone alone: on a desktop
  the table's ring says which), the result, then Rank as a toggle group, the test's Reason on the same
  label column, and Reveal. A press is kept at once
  (`tests.judge.set`, a revision each); the reason is kept after a pause in
  typing or on leaving the field. Reveal is off, with the reason in its tip,
  until every letter is ranked or unusable. A revealed test stays in front
  until Next test. A save or a Reveal the host refuses puts the test back
  as the host last answered it and says so on one line over Rank ("Not
  saved", the host's reason, Retry). Results that could not be read say so,
  with Retry, in place of the pane.
  A result that made something has parts (`partsOf`, judgeKeys.ts): Page,
  Reply (the check, the reply and file as markdown, the change file by file,
  each under its name and counts) and Files. It opens on Page when its thread
  showed one, on the last it showed, or when it left an HTML file and no
  change was asked for (`openPart`, `openPage`). The part he picks holds from
  letter to letter. A picker names the pages where there are several (Shown,
  Files, Drafts). Files are rows: a picture, markdown and code open under
  their row, a lone one is open as it stands, anything else has Open and
  Reveal in Finder. "Its files were not kept." stands there for a run from
  before. A page says its height as it loads; one that says nothing has
  Retry. A page kept from something on the web says so under it.
  **Open large** (`Large.tsx`) fills the window: ← → turn the letters, the
  number keys, X and Backspace rank, Escape closes. A letter he has seen
  stays drawn, so going back is instant. Inside a page he has pressed in, its
  script passes on the arrows it did not use (`MADE_KEY_METHOD`), taken only
  on his own press, and never a rank: a page cannot judge itself.
- **Running.** Each run at work: its state line (Working while as many are at
  work as he allows at once; else `holdWords`: why it waits;
  for the `computer` hold the line reads "Waiting for a computer that is
  away"), then its tests with how many attempts have ended, then its models with how
  many of their tests have ended. While the run is blind (a test of it is not
  revealed) an attempt that did not finish counts as ended and is said
  nowhere here: which one failed is said in To judge, under its letter. A run
  of one test lists its models with no counts, since each model's count would
  be that test's own attempt. No row pairs a test with a model. Stop… asks
  first: what has finished stays to judge.
- **Judged.** The revealed tests in the same table; the pane lists the
  letters best first with each one's model (provider's mark and plain name),
  under the name the computer that ran it (`RevealedSeat.computer`, left out
  when the host names none), its worked time and tokens, and What it did,
  then his reason. What it did (a glyph below 640px) opens the record of the
  attempt's thread in a dialog (`Record.tsx`: `tests.attempt.get`'s `did`, a
  line per tool call in a `CONSOLE`; bones while it loads, "No record was
  kept." when there is none, the host's reason with Retry when it cannot be
  read). The dialog's line under its title names the model, and adds
  "fenced" for an attempt that ran fenced: the one place that is said. Judge
  again opens the rank pane for that test; what he saves then is a not-blind
  revision (host).
- **Tests.** Every test, newest first, ticked to run together: Run N tests…
  (shown from the first tick)
  opens the run sheet (`RunSheet.tsx`: models, at once, what it will take
  from `tests.run.estimate`; At once starts at his saved default,
  `tests.settings.get`). With a fenced test among the ticked ones the sheet
  offers only the models a fence holds, and one line under them names the
  fenced test and says why (`fencedRunLine`). A press on a test opens it to edit, with Remove…,
  which asks first (`useConfirm`): the test goes, its runs and judgements
  stay.

New test… (`TaskDialog.tsx`): Title, Workspace (the synced key), Kind of
work, Brief, Starts from (nothing, or the workspace's checkout on the box at
one of its last twenty commits, with a command to run first), Fence attempts,
Models. Save keeps the test; Start test keeps it and starts a run of it on
the models, and the page goes to Running with that run in it, from the start's
own answer. A start or a save the host refuses is read whole over the dialog's
foot, and what he wrote stays.

Fence attempts is one switch (`SwitchRow` in parts.tsx: the name, the switch
at the row's end, its line under the name, read whole). The line is the one
place the page says what the fence is for. Off, it is `FENCE_OFF_RISK_LINE`.
On, it is `FENCE_NO_NETWORK_LINE`, followed by `FENCE_PROVIDERS_LINE` when
a model he could seat cannot be fenced (`fenceProblem`). The words are the
host's own, from shared/modelTests.ts. A saved test shows its own switch. A
new test starts at his default (`tests.settings.get`, read once while the
page stands: `useRunSettings` in store.ts), off unless he changed it. A paste
into Brief turns a new test's switch on, since pasted words may be someone
else's; his own press on the switch wins from then on, so he can clear it and
a later paste leaves it alone. The page has no way to make a test from a past
thread. The dialog sends `fenced` and never `network`. While his default has not been read and he has said nothing (`fenceChoice`), it draws no switch and Save waits; New test and the gear read his settings again each time they open, so a window left open does not send an old default.

### Blind

The judging views read only `tests.judge.list`, `.get`, `.set` and
`tests.reveal`, which name no model, computer, time or tokens before Reveal.
The Running view, which reads `tests.run.get` and names models, is a
different view and is unmounted while he judges. The computer and What it
did are drawn by the revealed pane alone (`Revealed` in Judge.tsx), from
what `tests.reveal` added; `tests.attempt.get` is asked only from there.
`Models.dom.test.tsx` reads every word and attribute of the To judge view
and fails on any catalog model's id or label, on a computer's name, on a
time, on a token count or on a way to a record.

### Writes

`store.ts` holds each test as the last read with every press since laid
over it. `changeJudgment` takes a change, not a whole judgement, so two
presses inside one round trip both hold. A test's writes go to the host one
at a time in the order he pressed; a read that began before a write is
dropped, and the test is read again once its last write has ended. When the
newest write fails the test goes back to the last read and
`useJudgeProblem` gives the pane its line and Retry (`store.test.ts`). A save
asks for no list of runs: the host's `tests.run` push does that; a Reveal
reads its run at once. Rows that did not change keep their objects across a
read, and a test is read once per set of tests, not once per push.

### Seats

`lineup.ts` offers every model he can start a thread on: the rows of the
catalogs that his rules (Settings, Orchestration, `rules.models`) have not
turned off. The catalogs are `catalog.get`, the read the thread model picker
draws from: this window's host first, then each other computer whose link is
open, each joining as it answers. So Gemini 4 Neon (Antigravity) and Muse
Code's models are subjects wherever a computer in reach serves them. A model
several harnesses serve is seated once, on the first computer that lists it
and there on the first in the catalog's order of providers
(`SEAT_PROVIDERS`), so on Claude Code or Codex where one of them serves it.
A catalog that lands later adds its new models after the ones already drawn,
so no row moves under his pointer. Each seat runs at high effort or the nearest its model has
(`clampReasoning` on the catalog's own row). Nothing is offered until his
rules and this host's catalog have answered: the list is bones meanwhile, and
a read that fails says so with Retry. No provider and no model is written
into the page.

A fenced test is offered only the seats `fenceable` allows (`seatsFor`). His
picks are kept by seat in this window's localStorage; a seat his rules drop,
or one a fenced test cannot take, leaves the lineup and comes back with it
(`usePicks`). A fenced run keeps every model he ticked, and a pick whose
computer is out of reach when a run starts is kept as it was (`keepLineup`).
A refusal names a model by its label (`seatName`). The first time the picks are the current Fable, Opus and GPT
(`firstPicks`: the first of each family the catalog lists, so no version is
named and a new Opus takes the old one's place), where offered. A model only another computer serves is named by that
computer's catalog (`useModelName` in parts.tsx).

### Pictures and tests

`Models.preview.tsx` draws the page on a made-up host (`fixtures.ts`,
`answerWith` in store.ts) at each moment: `empty`, `twelve`, `tie`,
`failed`, `ready`, `revealed`, `running`, `away` (a run that waits for a
computer), `onetest`, `refused`; `{"view":"tests"}`, `{"editing":"new"}`
and `{"view":"tests","picked":[…]}` for the list, the dialog and the run
sheet (the refund test is fenced, so ticking it shows the sheet's line);
`{"editing":"new","fenced":true}` for the dialog with the fence on and the
models it leaves out; `{"settings":true}` for the gear's popover (a still
page cannot place a popover, so the preview sets it under the gear);
`{"moment":"revealed","record":true}` for a letter's record, with
`"letter":"D"` for the attempt that kept none; `{"part":"files"}` or
`{"part":"page"}` for a test whose results made pages and files (a still page
shows a frame's bones). The made-up host answers
`catalog.get` and `rules.get` too (`FIXTURE_CATALOG`, `FIXTURE_ALLOWED`:
Claude Code, Codex, Muse Code and Antigravity), and names its computers
(`FIXTURE_COMPUTERS`) only on a revealed test.

`judgeKeys.test.ts` holds the key rules; `store.test.ts` the order of
writes; `result.test.ts` a diff's files and the seats: from the catalog and
his rules, an Antigravity and a Muse Code model among them, none of the
page's own, one seat for a model several harnesses serve, another computer's
catalog, the effort, and a fenced test's seats. `Models.dom.test.tsx` holds
the views, blindness (the judging table, with no computer's name and no
way to a record, and a run of one test with a failure), ranking by keys,
ties, Reveal with its computers, a record and a record the host did not
keep, "fenced" once under a record's title, a refused save, results that
could not be read, Remove…, Stop…, the fence switch (off by default, at his
default, on after a paste and his to clear, a saved test's own), what a save
sends (`fenced`, no `network`), the models a new test and a run are offered
with the fence off and on and the one line that says why, the gear's switch,
the `computer` hold's words and the Pages door, a page in the fenced frame,
the part he picked from letter to letter, which files have Open, and the
large view with its keys and a page that tries to rank itself.
made.test.ts, drawn.test.ts and judge.test.ts hold what is kept, what a page
becomes and what is said of it.
