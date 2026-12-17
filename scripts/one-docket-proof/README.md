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
per run and refuses to replace a profile. Give each window a distinct port.
Only one copy can run at a time. Stop and clean your own run before a repeat.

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

The script checks df for 10 GiB free, opens only the live hot database for
reading and runs `VACUUM main INTO`. It clears saved routes, push registrations,
resume records, queued starts and reports on the copy, stops active rows and
disables routines. The app can create an empty cold database and archive rows
there. The copy keeps key hashes and has a fresh environment ID. Local Work
links point to that ID. The copy has no live peer routes, provider accounts
or LifeOS connection. The host checkout stays read-only. An archive cleanup
can report EROFS there.

All modes use a private home, profile, Aliax dir, PID namespace, hostname
and network with only loopback. The launcher builds the child environment from
scratch with provider probes off. It hides the live data and VM directories.
Copy readiness checks the app log, active rows, boot ledger, listener, sockets,
workspace reply and health. Only the remote listener reaches `in.sock`.
The implicit admin socket stays inside. Never run tc-local on the host against
the copy's server.json. Its port belongs to another network namespace.

Docket forwards host TCP listeners to real computers. Keep TCP inside the
namespace. For the separate Mac profile proof, run this tunnel on the Mac
in the background and keep its PID.

```bash
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:18643:/srv/agents/home/.one-docket-proof/box-copy/in.sock box &
tunnel=$!
```

In the scrubbed Mac profile alone use the copy's `ready.json` environmentId
for the saved box and its mirror references. Replace every route to the box
with the tunnel at `http://127.0.0.1:18643`. Use the copied key. End that
tunnel with `kill "$tunnel"` on the Mac. On the box, stop the copy, compare
the audit below and keep any evidence you need before cleaning.

```bash
"$P" stop box-copy
diff -u <(jq 'del(.at)' "$C/before.json") <(jq 'del(.at)' "$C/after.json")
"$P" clean box-copy
```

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

Stop both hosts together, save the evidence and check for changes on the
live box. Start a fresh pair for each test that needs an empty peer.

```bash
"$P" stop box-copy
cp "$C"/{before,after,evidence}.json "$E/"
"$P" clean box-copy
diff -u <(jq 'del(.at)' "$E/before.json") <(jq 'del(.at)' "$E/after.json")
```

## Open a read-only window

```bash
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
diff -u <(jq 'del(.at)' "$W/before.json") <(jq 'del(.at)' "$W/after.json")
```

Shots overwrite `1440.png`, `864.png` and `390.png` in the run directory. Each
uses a 900 px viewport height. Copy the files you need before cleaning.

```bash
E=$(mktemp -d "$R/shots-XXXXXX")
cp "$W"/*.png "$W"/{before,after,evidence,revoked}.json "$E/"
"$P" clean window-19643
```

## Check the result

Each run records counts and max `made_at` for links and `updated_at` for sessions,
plus a hash of read marks. Settings have no timestamp, so compare the count and
hash of all rows. `"$P" audit` prints a fresh sample. The live service can change
these during a run. Investigate any diff before claiming an unchanged snapshot.

Pairing and revocation themselves write live auth records. The window stops on
exit, on request or after one hour. Stop checks the PID marker and retries
cleanup if the supervisor died. The script matches its read key by creation
time and the unique client hostname or pairing ID. Check that `revoked` contains
the same `createdAt` as the evidence and that `remaining` is zero. After a crash
repeat the stop command even if the window has closed. A failed revocation
blocks cleaning. Keep that run directory and retry stop when the box responds.

Run the safety tests from the proof checkout with
`NODE_ENV=test ./node_modules/.bin/vitest run scripts/one-docket-proof/proof.test.ts`.
