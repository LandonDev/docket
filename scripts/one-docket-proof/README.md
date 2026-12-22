# One Docket proof on the box

Run on the Linux box as the checkout owner. Pick a dedicated proof worktree
under `/srv/agents/work/temp-code/.claude/worktrees/` with its own installed
`node_modules` and an existing build. Replace the example worktree below
with yours. Never rebuild in the main checkout or under `/srv/agents/docket-builds/`.
Use the reviewed scripts for the whole run. An older launcher may share a directory with other builders.

```bash
set -e
umask 077
cd /srv/agents/work/temp-code/.claude/worktrees/one-docket-kit-preflight || exit 1
TREE=$(pwd -P)
P="$TREE/scripts/one-docket-proof/proof"
R=/srv/agents/home/.one-docket-proof
test -x "$P"
test -f "$(dirname "$P")/owner.mjs"
test -s "$TREE/out/main/boot.js"
"$P" dump
```

The scripts use Node 22, the checkout's Electron and ws, Xvfb, xauth, ip, ss,
flock, setpriv and unshare. Keep all output under `$R`. Logs, dumps, screenshots and
profiles contain private data. Never add them to git.

## Keep each run separate

Each run has its own directory, lock, log, PID and private namespaces.
Use one shell per run. A copy needs exclusive use of its build while it
holds the lock. Use a different worktree for a concurrent copy. Up to four
windows run at once, each with its own key (see below).

Before **each** launch, make a fresh owner marker. Save the printed file
path privately so you can recover after losing your shell. Never print
the marker or reuse one from another run.

```bash
OWNER_FILE=$(mktemp "$R/owner-XXXXXXXXXXXX")
openssl rand -hex 16 > "$OWNER_FILE"
export OD_PROOF_OWNER
OD_PROOF_OWNER=$(cat "$OWNER_FILE")
printf '%s\n' "$OWNER_FILE"
```

For recovery, set `OWNER_FILE` to the exact path you saved and repeat the
export and assignment above. The run stores a digest tied to its name.
`stop` and `clean` check the marker before signalling the PID and again
after taking the run lock. Both require the name. `drive`, `shot` and
`eval` also check ownership. Never use a legacy script to stop a named run.
After a successful clean, remove your marker with
`unlink "$OWNER_FILE"` and `unset OD_PROOF_OWNER`. Keep the log private.

If you lost the marker, first confirm the owner has finished. Run
`"$P" clean-stale "$NAME"` only for an abandoned run. It takes the run lock,
refuses any live proof process with that name, and logs each removal in
`$R/clean-stale.log`. It never signals a process. This also handles the old
`box-copy` directory. A reused PID in normal cleanup prints
`not ours, not signalled` and the lock still protects the live run.

The old shared `box-copy` let one checkout stop another's run. On December
17, PID 130469 stopped abruptly after the last app log entry at 19:58:19 UTC.
The PID and readiness files remained. The service recorded no OOM kill.
The journals were inaccessible and the builders' commands showed no matching
stop, so the cause remains unknown. Verify the socket even if `ready.json` exists.

Each instance a run launches gets an owner key of its own, made at launch and
kept as `owner.key` beside its data (pair.mjs `mintOwnerKey`). The kit's own
sockets say it, so they press as the copy's owner. Any other socket on the
copy reads and operates only (docs/agents/remote-access.md "The local
socket"). `tc-local` against a copy is such a socket. The live data takes no
owner key.

## Refresh the catalog

`dump` reads the live box with the repo's tc-local, keeps other computers
and replaces `$R/catalog.json` atomically. To supply two more parts, put one
JSON object per computer at the paths below and run

```bash
"$P" dump "mini=$R/mini.json" "pc1=$R/pc1.json"
/srv/agents/home/.bun/bin/bun "$TREE/scripts/one-docket-tabs.ts" "$R/catalog.json" > "$R/tabs.txt"
jq '.computers.box["hosts.facts"].hosts | map({platform,link,lastSeenAt})' "$R/catalog.json"
```

Use the results of `workspace.list` and `project.list` as arrays under those
exact keys. Include `work.links.list` with its links array and `hosts.facts`
with hosts and order. A database export can instead supply `environmentId`
and the first two arrays and omit missing replies. The complete count excludes
such a part. Refresh a part under the same name. Use the same computer ID only
once. The dump time records the refresh. Earlier parts keep their original rows.

Check all six last-seen times before acceptance. Six host
names alone prove nothing about access to files or threads on those computers.

## Boot the copy for changes

Use a private `node_modules` in the build checkout. A symlink to another
checkout would let a rebuild change that checkout's native modules.
Native packages and their `binding.gyp` files must resolve inside the tree.
The script takes the copy lock, rebuilds the native dependencies and makes
that checkout's Electron load `node-pty` before copying the database. It
stops if either command fails. To check those steps in the private Linux
tree on their own, run

```bash
set -e
cd "$TREE" || exit 1
[[ $(pwd -P) == /srv/agents/work/temp-code/.claude/worktrees/?* ]]
[[ -d node_modules && ! -L node_modules ]]
node_modules/.bin/electron-builder install-app-deps
ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron -e "require('node-pty')"
```

Pick a unique name for the copy.

```bash
NAME=copy-$(openssl rand -hex 6)
C="$R/$NAME"
printf '%s\n' "$NAME"
nohup "$P" copy "$TREE" 18643 "$NAME" > "$OWNER_FILE.log" 2>&1 </dev/null &
```

Require `Ready` in `$OWNER_FILE.log` within ten minutes. The script allows
three minutes for native dependencies, five minutes for SQLite and two more for startup and health. A timeout or
early exit ends the attempt. Check the log and sockets before connecting.

```bash
cat "$C/ready.json"
grep -E 'Copy verified|^\[remote\]|^\[peers\]' "$C/app.log"
curl -fsS --unix-socket "$C/in.sock" http://localhost/healthz
sqlite3 -readonly "$C/data/docket.db" 'SELECT count(*),max(made_at) FROM work_links_rows'
```

The box copy covers the **hot database only**. The 23 GB cold history and
stats stay on the box. Long threads can look short. A new cold database in
the copy contains only what the app archives during this run.

The script requires free space for `docket.db`, its WAL and 10 GiB. It opens
the hot file for reading and runs `VACUUM main INTO`. In the copy it clears
saved routes, push registrations, key hashes, webhooks, queued starts,
resume records, pending reviews and merges, reports, device changes,
mail nudges, fleet update requests and waiting Outbox items. It stops active
sessions, disarms batches and disables routines. Each copy
detaches local and remote batch members and drops held landings and queued
reports. Otherwise a stopped child can send a new report at boot. The copies
keep master flags, threads, timelines and completed steps. A review that was
mid-round or waiting when the copy was taken is closed as stopped: the app
would close it at boot and park its report. A new parked report
still stops startup. The copy keeps historical key IDs. Its
local Work links point to a fresh environment ID, and so does the mark of
each thread the box started across a link (`sessions.link_from`): left at the
old ID those threads would read as another computer's and lose their job. Check `pending` in
`ready.json` for the post-boot counts, including saved environments.
Every count must be zero. The host checkout stays read-only. An archive
cleanup can report EROFS there.

All Linux modes use a private home, profile, Aliax dir, PID namespace, hostname
and network with only loopback. The launcher builds the child environment from
scratch with provider probes off. It hides the live data and VM directories.
Copy readiness checks the app log, active rows, boot ledger, listener, sockets,
workspace reply and health. Only the remote listener reaches `in.sock`.
The implicit admin socket stays inside. Never run tc-local on the host against
the copy's server.json. Its port belongs to another network namespace.

When finished, use `"$P" stop "$NAME"`, save your evidence and run
`"$P" clean "$NAME"`.

## Run a Work thread on a second computer

Use `pair` in place of `copy`. Start with the variables and fresh dump above.
Use a fresh owner marker in your own shell.

```bash
NAME=pair-$(openssl rand -hex 6)
C="$R/$NAME"
printf '%s\n' "$NAME"
nohup "$P" pair "$TREE" 18643 "$NAME" > "$OWNER_FILE.log" 2>&1 </dev/null &
```

Require `Ready` in `$OWNER_FILE.log` within nine minutes (five to copy, four to start). A temporary giver in the same private
network uses the app's setup link, compares all three words and grants
`own` with no accounts, folders or workspaces. The script removes that link,
revokes the giver key and stops the giver. The peer keeps one saved host,
the copy. It has its own home, profile and Aliax vault. Check `pairedSockets`
in `ready.json` for loopback only.

Both hosts use a scripted app-server in a private mount. No model runs.
The script extends the handshake in
`src/main/server/drivers/fixtures/fake-app-server.mjs` to run a turn through
the thread's actual app MCP bridge. It records the offered tools and replies.
The box sees empty scratch folders for the copied jobs. The peer cannot see
those folders through its local Work path or the scratch path.

Pick the first job from the private dump, or set `job` to the sector under
test before assigning `folder`. Write a marker only in the copy. Check that
the home thread lists it and that the peer can start a Work Chat without a job.

```bash
jq -e '.peer | .kind == "own" and .state == "active" and .work and .jobs == 0' "$C/ready.json"
E=$(mktemp -d "$R/pair-XXXXXX")
echo "$E"
job=$(jq -er '[.computers.box["workspace.list"][] | select(.kind=="work" and .sector!=null)][0].sector' "$R/catalog.json")
folder=$(jq -er --arg j "$job" '.computers.box["workspace.list"][] | select(.sector==$j and .kind=="work") | .path | split("/") | last' "$R/catalog.json")
[[ -n "$folder" && "$folder" != . && "$folder" != .. && "$folder" != */* ]]
test -d "$C/work/Work/$folder"
test ! -L "$C/work/Work/$folder"
( set -C; printf 'Private file check\n' > "$C/work/Work/$folder/proof.txt" )
script='[{"tool":"files_places"},{"tool":"files_list","args":{"place":"folder"}}]'
"$P" drive "$NAME" box "$job" "$script" > "$E/home.json"
jq -e '.results[1].result.structuredContent.entries | tostring | contains("proof.txt")' "$E/home.json"
"$P" drive "$NAME" far - '[]' > "$E/far-chat.json"
jq -e '.peer and .scope=="work" and .servers==["app"] and (.tools|index("files_places")!=null)' "$E/far-chat.json"
```

Now start a thread for that same job on the peer and list its files.
`far` starts a parent in the job on the copy and calls `app_start_thread`
with the peer's environment ID. The driver checks the returned thread ID,
Work scope and sector on the peer. Only the peer runs the requested script.

```bash
if "$P" drive "$NAME" far "$job" "$script" > "$E/far-job.json"; then
  jq -e '.peer and .scope=="work" and .servers==["app"] and
    (.results[1].result.structuredContent.entries|tostring|contains("proof.txt"))' "$E/far-job.json"
else
  jq '.error // .results' "$E/far-job.json"
fi
```

On `6c0092dfb` the remote job start fails because the peer has no Work
workspace for the sector. Keep that result as the baseline. Slice 13 must
start the thread on demand and slice 14 must return the marker from home.
Only a successful start and a matching file prove the full path. Never
seed a job on the peer to bypass the refusal.

A fifth argument names the thread type: `chat` (the default), `research`,
`planning`, `project-plan`, `implementation`, `prototype`, or `master` for a
chat born pinned. A direct start also reports `row`, the thread as its host
stored it: scope, type, the master flag, access, whether it runs in its
job's folder and how many repos the job has. The type must change none of
the rest. With `-` for a Work Chat the row says it stands outside every
workspace, in the Work Chats folder, and a project plan there keeps a file
of its own (`ownPlan`).

```bash
for type in chat research planning project-plan implementation prototype master; do
  "$P" drive "$NAME" box "$job" '[]' "$type" > "$E/type-$type.json"
  jq -e '.scope=="work" and .servers==["app"] and .row.scope=="work" and .row.inJobFolder==1' "$E/type-$type.json"
done
for type in chat research planning project-plan implementation prototype master; do
  "$P" drive "$NAME" box - '[]' "$type" > "$E/chat-$type.json"
  jq -e '.scope=="work" and .servers==["app"] and .row.outside==1 and .row.inWorkChats==1' "$E/chat-$type.json"
done
jq -e '.row.ownPlan==1' "$E/chat-project-plan.json"
```

`drive` accepts `box` or `own` for a direct start and `far` for a start across
the link. Use `-` for a Work Chat. Omit the script for `files_places`, or
pass `'[]'` to inspect tools alone. A script can request up to 20 calls to
`files_*`, `repo_open`, `app_linked_workspaces` or `list_hosts`. A refusal or
a tool error gives a nonzero exit. For example, `"$P" drive "$NAME" far -` should
report that a Work Chat has no files place. Keep replies private.

### Away on the pair

`away` reads or flips Away on the copy (`box`) or its paired computer
(`own`): `away.get`, alone or with `places` for each workspace's key and name, and
`away.set` with exactly one of a workspace's key, `enabled` (all
workspaces), `code` or `work`. A host's refusal comes back as that step's
`error`. Each scripted turn also reports `away`: the state of the
`<away>` block the host put in that turn's own text (`on`, `off`, or null
for none), which is the host's own answer for that thread.

```bash
"$P" away "$NAME" '[{"host":"box","method":"away.get","params":{}}]' > "$E/away-start.json"
key="job:$job"
"$P" away "$NAME" "$(jq -nc --arg k "$key" '[{host:"box",method:"away.set",params:{space:{key:$k,on:true}}},{host:"own",method:"away.get",params:{}}]')" > "$E/away-flip.json"
"$P" drive "$NAME" box "$job" '[]' | jq -e '.away == "on"'
"$P" drive "$NAME" own - '[]' | jq -e '.away != "on"'
```

### A master's batch on the pair

`batch` starts masters on the copy and reports what each of their threads
was told: every scripted turn reports `said`, the `<batch-context>` and
`<project-context>` blocks of its own text, whole, or null for none. The
driver picks two repos and a job itself, so the command names nothing. It
starts a code master's first thread, a later one (which reads the master with
`app_read_thread`), one in a second repo and one a window starts under the
master; a job master's two Work threads; a Work Chats master's thread on the
paired computer; and it asks a plain thread into the job master's batch, which
the host refuses. `projectNames` lists the other proof threads a thread's
project block names: it must be empty. The answer holds his project and
thread names: keep it with the evidence.

```bash
"$P" batch "$NAME" > "$E/batch.json"
jq -e '[.results[] | select(.projectNames | length > 0)] | length == 0' "$E/batch.json"
```

### One kind of thread on the pair

`onekind` proves that every thread of a job is the one kind with no press
(docs/agents/workspace-links.md "One kind of thread"). It reports the stamps
the boot's backfill left on the copy (`stamps`: all of them, Work threads,
project threads, masters, Purdue's, which must be 0, and the fenced threads
still without one), and for a thread you name the row of it (`thread`): scope,
its mark, whether it is stamped. Then a thread of one of his jobs starts a
thread in a repo linked to that job, twice: with the job as it stands, and
with his limit switched on by the copy's owner key, which is put back. Each
pass reports the tools both threads were offered and their rows. A copy is
not signed in to LifeOS, and a project thread's birth needs that, so on a copy
the first pass makes the older marked thread too (the kind refuses no start
the older kind made); only a signed-in computer makes the project thread. His own
repos are read-only in the run and a started thread needs a worktree of its
own, so the repo is a scratch one the proof makes and links on the copy alone.

It also reports the job the host recorded for his plain repo threads
(docs/agents/workspace-links.md "A plain thread carries its job"): `plain`
counts the records the boot left (all, Purdue's and those on a thread that
carries its job another way, both of which must be 0, the jobs they name, and
the unfenced repo threads without one), and `plain.born` is the row of a
thread started in the linked scratch repo with no job named.

That thread then runs one turn with its job's tools ("A plain thread has its
job's things"): it makes a document in the job's folder, lists the folder and
reads the job's Outbox. `plain.born.tools` says what it was offered (a count,
a write tool of each family, and how many that drive the job's screens, which
must be 0), `plain.born.calls` what each call answered, and `plain.born.after`
its row once more: still `code`, unmarked, unstamped.

```bash
"$P" onekind "$NAME" "$THREAD" > "$E/onekind.json"
jq -e '.plain.born.tools.files_make and .plain.born.tools.outbox_request and .plain.born.tools.screens == 0' "$E/onekind.json"
jq -e '[.plain.born.calls[] | select(.refused)] | length == 0' "$E/onekind.json"
jq -e '.plain.born.after.scope == "code" and .plain.born.after.marked == 0 and .plain.born.after.stamped == 0' "$E/onekind.json"
jq -e '.plain.born.recorded == 1 and .plain.born.stamped == 0 and .plain.born.scope == "code" and .plain.born.marked == 0' "$E/onekind.json"
jq -e '.plain.purdue == 0 and .plain.notPlain == 0 and .plain.alsoStamped == 0' "$E/onekind.json"
jq -e '.stamps.purdue == 0 and .thread.stamped == 1' "$E/onekind.json"
jq -e '[.results[] | select(.refused)] | length == 0' "$E/onekind.json"
jq -e '.results[1].started.row.carriesJob == 0' "$E/onekind.json"
```

### Starts inside one job, on the pair

`starts` makes three scratch repos on the copy, links two of them to a job with the owner key and has a scripted
master of that job start a thread in the first. That thread starts one back in the job, one in the second repo, one
in the job and one in its own repo on the paired computer, and a helper there. It is refused the unlinked repo, and
the job once the link is gone. Each case gives the call's answer and the row its host stored, the ids named by what they are.

```bash
"$P" starts "$NAME" > "$E/starts.json"
jq '.cases' "$E/starts.json"
```

### Stop on the pair

`running` proves his Stop (`running.stop`, docs/agents/what-is-running.md) against real processes that are the
proof's own. It starts two scratch threads on the copy. Each scripted agent app keeps scratch sleeps running
under it (`scripted.mjs` `hold`): three processes in a group of their own, and for the first thread one more in the
agent app's own group. The command names nothing and reaches nothing outside the run's private PID namespace.

It then asks the host, in order, to stop: the second thread's thing in the first thread's scope, the first thread's
agent app, and an id the book does not hold. Each must be refused with nothing ended. Then the first thread's two
things, one at a time: each must end whole, and every other process of the namespace is counted before and after
(`alsoGone` must be 0). `stands` says the two agent apps, the second thread's thing and the server still run.

```bash
"$P" running "$NAME" > "$E/running.json"
jq -e '.ok and ([.steps[].alsoGone] | add == 0) and (.stands | all)' "$E/running.json"
```

Stop both hosts together, save the evidence and confirm that the audit skipped
the live box. Start a fresh pair for each test that needs an empty peer.

```bash
"$P" stop "$NAME"
"$P" audit "$NAME"
cp "$C"/{audit,evidence}.json "$E/"
"$P" clean "$NAME"
```

## Open a read-only window

Up to four threads hold a window on the live box at once. Each window is its
thread's own: its own read key, profile, private network, debug port and run
folder. `WINDOW_CEILING` in `line.mjs` is the count. Past it, a launch waits
in line and prints who holds each window, who is ahead and for how long.
The wait sleeps on file locks the kernel frees when a holder dies. The first
in line also waits while the box's service slice has less than 4 GB under its
`memory.high` (`MEMORY_ROOM`), says so once, and looks again every 15 s: the
live service shares that slice, and a window's app takes about 1 GB.

Make a fresh owner marker as above. Leave out the port: the launcher takes
the first free name from `window-19643` up and prints it. The port is
private to the run's network.

```bash
OD_PROOF_OWNER=$(cat "$OWNER_FILE") nohup "$P" window "$TREE" > "$OWNER_FILE.log" 2>&1 </dev/null &
until N=$(sed -n 's/^Run //p' "$OWNER_FILE.log"); [[ -n $N ]]; do sleep 1; done
W="$R/$N"; PORT=${N#window-}
"$P" line
```

Require `Ready` in `$OWNER_FILE.log` within two minutes of `Slot`. A wait
in line comes first and has no limit; `"$P" line` shows it. CDP listens on
the port inside the private network. The helpers reach it through
`$W/in.sock`. The only bridge out connects to the live box's port 7677. The
script presses Skip on the fresh profile's setup dialog.

The key is named `od-<thread>-<20 hex digits>` after `TEMP_CODE_THREAD`. A
pairing for `read` alone makes it, and one window pairs at a time under
`keys.lock`, which refuses a fifth live proof key. Before Ready the run checks
that the key's row holds `read` alone as a client, that the paired hello says
`read` alone, that no lane is relayed, and that the box refuses each write in
`WRITES` (`window.mjs`) with the words its gate uses for the capability the
write needs: a send (operate), an approval (approve), a Needs you clear
(approve), a theme setting (admin), a layout save (admin) and the key list
(admin). Each request is harmless had it run. `evidence.json` keeps the list
as `refused`, and `watch` says whether the run found its thread to watch. Test writes on the copy.

Turn on One Docket in the fresh profile. Wait for the reload before the
second check. Expect `true` for the new shell and `false` for the old sidebar.

```bash
cat "$W/ready.json"
"$P" eval $PORT 'localStorage.setItem("docket.oneDocket.enabled.v2","true"); localStorage.removeItem("docket.layout.launch"); location.reload()'
"$P" eval $PORT '!!document.querySelector(".one-window")'
"$P" eval $PORT '!!document.querySelector("[data-native-navigation]")'
"$P" shot $PORT
"$P" stop $N
cat "$W/evidence.json" "$W/revoked.json"
"$P" audit $N
```

Shots overwrite `1440.png`, `864.png` and `390.png` in the run directory. Each
uses a 900 px viewport height. `OD_SHOT_WIDTHS=1440,1100,864,390` takes other
widths, each 320 to 3840 px, written under their own numbers. Copy the files you need before cleaning.

```bash
E=$(mktemp -d "$R/shots-XXXXXX")
cp "$W"/*.png "$W"/{audit,evidence,revoked}.json "$E/"
"$P" clean $N
```

## How a window ends

A window's key is revoked whichever way it ends:

- `stop`, or an hour after `Slot`: the runner revokes it.
- The thread that opened it ends: the runner watches the thread's own
  process, the one the box's service started, and stops within three seconds.
  From a shell the service did not start there is no thread to watch, and the
  log says so.
- The runner dies: a keeper started beside it sleeps on the run's lock and
  revokes the key the moment the runner and its app are gone. It holds the
  window's slot until then, so the next in line opens only after the key is
  revoked.
- The runner and its keeper die together, as a restart of the box's service
  does: one line in this user's crontab runs `proof sweep` every two minutes
  from the project's checkout, outside the service. Each launch adds that line
  if it is missing, keeps every other line, and opens no window without it.
  Every launch also sweeps first.

The sweep finishes only a window whose run lock is free and that has no
`revoked.json`. It revokes the pairing and key the run made, audits it and
records the end. A folder with no `run.json` died before it had a client name,
so it holds no key: the sweep writes `revoked.json` with nothing revoked. It
never signals a process and needs no owner marker, because it only takes
access away. A folder it cannot finish is said in `sweep.log` and passed over,
so it never keeps the sweep from the next one; it stays unfinished and blocks
every new window until a sweep succeeds.

Once a window's key is revoked, the keeper or the sweep removes its profile
(`data`, `home`, `aliax`): the app's cached copies of his mail, files and
threads. The run's evidence stays until `clean`. A finished window whose
profile is still there, because its keeper died or a scrub failed, is scrubbed
by the next sweep once its run lock is free.

## Check the result

After a window stops, `audit.json` must show zero `liveKeys`, `livePairings`,
`wideKeys` and `processes`. The run's own key is the key its pairing made or
any key under its client name made since it began, whatever that key holds.
Another run's key never counts for it or against it. `wideKeys` counts own
keys that ever held more than `read`, revoked or not. `processes` counts this
user's processes that still carry the run's name or profile. Consumed,
cancelled and expired pairings are inactive. Both `copy` and `pair` skip the
live check and record `skipped` in their audit files.

`"$P" audit` with no name lists every live `od-` key as `open`, held by a
window whose runner lives, or as an `orphan` with the exact revoke command.
It exits nonzero only for an orphan. Run `"$P" sweep` first: an orphan the
sweep cannot finish has no run folder or a folder that says it finished.
Verify such a key belongs to no live run before you use its command.

## Who held a window and who waited

`windows.log` gets one line when a run joins the line, opens and ends, with
the run, its thread, its slot and how it ended (`stopped`, `hour ended`,
`thread ended`, `runner died`, `swept`, `app exited`, `failed`, `left the
line`). It holds no key, code or name of his. `"$P" record` prints a row per
run and the waits in all, `"$P" record json` the same as data.

## Pair copies stay one per build

`copy` and `pair` keep their rule: a copy holds its build tree alone, a pair
shares it. Each copies the 3 GB hot database with `VACUUM INTO` under a read
transaction on the live file and boots a full headless app, so the box pays
far more for one than for a window. Use another worktree for another copy.

Run the safety tests from the proof checkout with
`NODE_ENV=test ./node_modules/.bin/vitest run scripts/one-docket-proof/{proof,native,owner,line}.test.ts`.
