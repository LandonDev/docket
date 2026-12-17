# One Docket proof on the box

Run on the Linux box as the checkout owner. Use an existing build in a checkout
under `/srv/agents/work`. Start in that checkout. Set `P` to the script in the
proof worktree if your branch lacks it.

```bash
set -e
umask 077
TREE=$(pwd -P)
P="$TREE/scripts/one-docket-proof/proof"
if [[ ! -x "$P" ]]; then
  P=/srv/agents/work/temp-code/.claude/worktrees/build-the-real-data-proof-rig/scripts/one-docket-proof/proof
fi
R=/srv/agents/home/.one-docket-proof
test -x "$P"
test -s "$TREE/out/main/boot.js"
"$P" dump
```

The scripts use Node 22, the checkout's Electron and ws, Xvfb, xauth, ip, ss,
flock, setpriv and unshare. Keep all output under `$R`. Logs, dumps, screenshots and
profiles contain private data. Never add them to git. The script takes a lock
per run and refuses to replace a profile. Run one window or one copy at a time.
A window holds the lock across all ports. Stop and clean your own run before a repeat.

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

Check all six last-seen times and the Mac mirror before acceptance. Six host
names alone prove nothing about access to files or threads on those computers.

## Boot the copy for changes

```bash
C="$R/box-copy"
nohup "$P" copy "$TREE" 18643 > "$R/copy.log" 2>&1 </dev/null &
```

Wait for `Ready` in `$R/copy.log`. Check the log and sockets before connecting.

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
mail nudges and waiting Outbox items. It stops active sessions, disarms
batches and disables routines. The copy keeps historical key IDs. Its
local Work links point to a fresh environment ID. Check `pending` in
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

## Launch a private Mac profile

Keep the Mac disconnected until the master approves the launch scripts.
First run `copy` on the box and wait for its checks above. The Mac needs
Node 22.16 or newer, an unpackaged built tree, and noninteractive SSH
access through the existing `box` alias. Use the reviewed scripts on both
ends. On the Mac, run from the checkout containing the reviewed scripts.
The only inputs are the built tree and the path of the remote Unix socket.

```bash
set -e
umask 077
M="$PWD/scripts/one-docket-proof/mac.mjs"
TREE=$(pwd -P)
SOCKET=/srv/agents/home/.one-docket-proof/box-copy/in.sock
D="$HOME/Library/Application Support/temp-code-od-proof"
node "$M" start "$TREE" "$SOCKET" > "$HOME/od-proof-start.log" 2>&1 </dev/null &
```

Wait for `Ready` in `~/od-proof-start.log`. Do not drive a window on a
timeout or error. The launcher starts only the tree's Electron binary.
It uses `env -i`, a private home, vault and Work root, a short PATH, the
proof switch, an ephemeral CDP port and no remote listener. It disables
provider probes and directs provider and LifeOS endpoints to loopback.
The Mac still has network access and real checkout paths. Use this profile
only for inspection. Do not send a turn or change a real checkout.

The launcher reads the installed profile under `~/Library/Application Support`,
checking `temp-code` then `Docket`. It never stops the installed app.
It opens the source databases read-only, uses `VACUUM INTO` for hot and
cold when present and `cp -c` for other profile data. It excludes links,
lock files, boot instructions and the original identity. The scratch copy
gets a new ID. Scrub and install refuse a single-instance lock, linked
database, WAL or journal. Keep the source open as usual. Never remove
a lock or WAL by hand.

Before launching, the script clears the same pending work as the box
copy and checks the result. It replaces saved routes and the launch
mirror's routes with the one tunnel. It checks the public hello and
installs a fresh key minted by the copy through its private `mac.sock`.
The key stays out of logs and command arguments. No live key is needed.
Startup fails if the key digest, host, profile identity or route changes.

Before using CDP, and after each app restart, run the check again. It
verifies the process markers, log, tunnel, identity, key and database.
It refuses either grant-removal warning, any resumed work or a missing
boot record. Only use the port in a successful check.

```bash
node "$M" check
cat "$D/.od-proof/evidence.json"
```

Stop the scratch app and its tunnel by their recorded PIDs. The layout
switch may relaunch Electron. A replacement PID must hold the scratch
profile lock and carry the run marker. Save evidence before cleaning.

```bash
node "$M" stop
node "$M" clean
```

Clean refuses a locked profile. A failed launch can leave a private
directory for inspection. Stop and clean that run before starting again.
Then on the box run

```bash
"$P" stop box-copy
"$P" clean box-copy
```

The offline tests cover SQLite copying with an open writer, source
preservation, identity and route checks, cleanup of pending work, lock and
WAL refusals, launch variables and log checks. Only a Mac run can prove
APFS cloning, the installed profile's actual contents, SSH forwarding,
Electron startup and restart, CDP, grant safety, and shutdown on that
machine. Check the six launch-mirror rows there.

## Run a Work thread on a second computer

Use `pair` in place of `copy`. Start with the variables and fresh dump above.
Stop and clean any copy you started first. Leave the Mac tunnel closed.

```bash
C="$R/box-copy"
nohup "$P" pair "$TREE" 18643 > "$R/pair.log" 2>&1 </dev/null &
```

Wait for `Ready` in `$R/pair.log`. A temporary giver in the same private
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
"$P" drive box "$job" "$script" > "$E/home.json"
jq -e '.results[1].result.structuredContent.entries | tostring | contains("proof.txt")' "$E/home.json"
"$P" drive far - '[]' > "$E/far-chat.json"
jq -e '.peer and .scope=="work" and .servers==["app"] and (.tools|index("files_places")!=null)' "$E/far-chat.json"
```

Now start a thread for that same job on the peer and list its files.
`far` starts a parent in the job on the copy and calls `app_start_thread`
with the peer's environment ID. The driver checks the returned thread ID,
Work scope and sector on the peer. Only the peer runs the requested script.

```bash
if "$P" drive far "$job" "$script" > "$E/far-job.json"; then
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

`drive` accepts `box` or `own` for a direct start and `far` for a start across
the link. Use `-` for a Work Chat. Omit the script for `files_places`, or
pass `'[]'` to inspect tools alone. A script can request up to 20 calls to
`files_*`, `repo_open`, `app_linked_workspaces` or `list_hosts`. A refusal or
a tool error gives a nonzero exit. For example, `"$P" drive far -` should
report that a Work Chat has no files place. Keep replies private.

Stop both hosts together, save the evidence and confirm that the audit skipped
the live box. Start a fresh pair for each test that needs an empty peer.

```bash
"$P" stop box-copy
"$P" audit box-copy
cp "$C"/{audit,evidence}.json "$E/"
"$P" clean box-copy
```

## Open a read-only window

```bash
"$P" audit
W="$R/window-19643"
nohup "$P" window "$TREE" 19643 > "$R/window-19643.log" 2>&1 </dev/null &
```

Wait for `Ready` in `$R/window-19643.log`. CDP listens on the chosen port inside
the private network. The helpers reach it through `$W/in.sock`. The only bridge
out connects to the live box's port 7677. The script presses Skip on the fresh
profile's setup dialog. It checks the paired hello for read alone and refuses
a relayed lane. The window can read the box. Test writes on the copy.

```bash
cat "$W/ready.json"
"$P" eval 19643 '!!document.querySelector("[data-native-navigation]")'
"$P" eval 19643 '(async () => {
  const remote = __docket.registry.links().find(l => l !== __docket.registry.primary())
  const rows = await remote.request("workspace.list", {})
  const nav = document.querySelector("[data-native-navigation] nav")
  return {total: rows.length, classic: rows.filter(w => nav?.innerText.includes(w.name)).length}
})()'
"$P" shot 19643
"$P" stop window-19643
cat "$W/evidence.json" "$W/revoked.json"
"$P" audit window-19643
```

Shots overwrite `1440.png`, `864.png` and `390.png` in the run directory. Each
uses a 900 px viewport height. Copy the files you need before cleaning.

```bash
E=$(mktemp -d "$R/shots-XXXXXX")
cp "$W"/*.png "$W"/{audit,evidence,revoked}.json "$E/"
"$P" clean window-19643
```

## Check the result

After a window stops, `audit.json` must show zero `liveKeys` and
`livePairings`. It checks credentials made since this run began with an
`od-` name or this window's pairing ID, even if the client used another
name. Consumed, cancelled and expired pairings are inactive. Pairing
a personal device cannot block cleanup. Both `copy` and `pair` skip the
live check and record `skipped` in their audit files.

A window pairs with a live read key. Exit, stop or the one-hour timeout
revokes it. Check that `revoked.json` lists the evidence's `createdAt` and
`remaining` is zero. A crash can leave the key active indefinitely.
Every new window refuses to start while any `window-*` directory lacks
`revoked.json`. Run the first command even if the old process is gone.
Use the interrupted window's own port in the next commands.

```bash
"$P" audit || true
"$P" stop window-19643
"$P" audit window-19643
"$P" clean window-19643
```

The global audit lists every unrevoked `od-` key and the exact revoke
command for each. It exits nonzero when it finds one. Prefer stop, which
also cancels the pairing and records cleanup. If the profile is lost,
verify the key belongs to the interrupted run and use its printed command.
Repeat the audit. Keep any remaining directory until cleanup succeeds.

Run the safety tests from the proof checkout with
`NODE_ENV=test ./node_modules/.bin/vitest run scripts/one-docket-proof/proof.test.ts`.
