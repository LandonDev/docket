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

Both modes use a private home, profile, Aliax dir, PID namespace, hostname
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
