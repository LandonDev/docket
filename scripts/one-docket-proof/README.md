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
holds the lock. Use a different worktree for a concurrent copy. A window
also holds the live pairing lock across all ports.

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

Use a private `node_modules` in the build checkout. A symlink to another
checkout would let a rebuild change that checkout's native modules.
Native packages and their `binding.gyp` files must resolve inside the tree.
The
script takes the copy lock, rebuilds the native dependencies and makes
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

Pick a unique name. For the approved Mac rehearsal only, use
both `export OD_MAC_REHEARSAL=1` and `NAME=mac-rehearsal-box` in place
of the first line. Keep the flag set for stop and cleanup. Keep that name
reserved even when the rehearsal is idle.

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
sessions, disarms batches and disables routines. Both the box and Mac copies
detach local and remote batch members and drop held landings and queued
reports. Otherwise a stopped child can send a new report at boot. The copies
keep master flags, threads, timelines and completed steps. A new parked report
still stops startup. The copy keeps historical key IDs. Its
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

When finished, use `"$P" stop "$NAME"`, save your evidence and run
`"$P" clean "$NAME"`. Keep the Mac copy running until the Mac disconnects
and the master asks you to stop it.

## Mac rehearsal checklist

Keep the Mac disconnected until the master approves this revision.
Use the same clean, reviewed Git revision of the scripts on the box and
Mac. On the box, run `export OD_MAC_REHEARSAL=1` and follow the copy
steps above with `NAME=mac-rehearsal-box` first.
Only this name opens the Mac key socket and pins the SSH helper at
`$R/mac-helper-<commit>/proof` beside the run
directory, outside the copy's mount. Check the commit
in `$C/ready.json` against the Mac script checkout's `git rev-parse HEAD`.
Use Node 22.16 or newer and Bun. Leave the installed app running.
Never run these commands in `~/IdeaProjects/temp-code`.

### Stop and report to the master

- before start: commits differ, `ssh -G` shows a forward or local command, the plist has `CFBundleURLTypes`, free space short, an unknown Local Storage key or unreadable record
- any start or check error or timeout, no retry
- any Keychain or TCC prompt, second tray icon, notification, stolen shortcut or new `tc-computer` process, never press Allow
- the sandbox canary, `sandbox_check` or Electron's start under the sandbox fails: stop; the run waits for the owner
- missing developer tools, any occupied proof port or unexpected listener owner
- any sandbox refusal after the deliberate probes, attempted outside write, unowned or non-loopback connection, unexpected home file, lost watcher or late sample
- if Electron cannot start with the Keychain services denied, leave the denials in place and report it
- any new Docket window or installed app activity. Never follow a link, including a `docket://` URL
- any process left after stop
- if the install still fails on a private fetch, stop and report, never restore git config or a credential helper

### Check login and build on the Mac

On the **box**, use the reviewed commit that started the copy. Print the
full commit and SHA-256 from Git. Give both values to the Mac thread
through the master, separately from the private bootstrap attachment.

```bash
set -eo pipefail
REV=$(node -p 'require(process.argv[1]).commit' "$C/ready.json")
test "$REV" = "$(git rev-parse HEAD)"
printf 'REV=%s\n' "$REV"
git show "$REV:scripts/one-docket-proof/mac-access.mjs" | sha256sum
```

On the **Mac**, save the attachment as `~/mac-access.mjs`. Set `REV`
and `BOOT_SHA256` from the master's message. Check the file against that
digest before executing it, even for login. Stop on any mismatch. The
scripts use the account home from the OS even if the shell sets another
`HOME`. Login reads `ssh -G`, refuses configured forwards or a local
command, then actually runs `true` on the box.

```bash
set -eo pipefail
HOME=$(node -p 'require("node:os").userInfo().homedir')
export HOME
cd "$HOME" || exit 1
umask 077
BOOT="$HOME/mac-access.mjs"
test -f "$BOOT" && test ! -L "$BOOT" || exit 1
test "$(/usr/bin/shasum -a 256 "$BOOT" | awk '{print $1}')" = "${BOOT_SHA256:?Need the approved SHA-256}" || exit 1
node "$BOOT" login
node "$BOOT" build "${REV:?Need the full reviewed commit}" > "$HOME/od-proof-build.log" 2>&1 </dev/null &
build_pid=$!
```

The script tries the existing `box` alias in batch mode first. If login
fails it uses `~/.orbstack/ssh/id_ed25519` alone with the same root host.
It disables prompts, agent additions and Keychain access. The launch
records its choice for the tunnel, helper, catalog and evidence. Login
as root would otherwise leave files that the app cannot update. Every
remote command uses `sudo -n -u agents -H` with the box Bun directory
first on PATH. Preflight checks the effective user, home, Bun and ownership
of the box checkout, proof directory and catalog. The tunnel runs no
remote command. Do not use a separate SSH or SCP command.

The guarded build refuses an existing path or link at `~/od-proof-src`.
It initializes a fresh Git checkout there, fetches only the reviewed
commit from `box:/srv/agents/work/temp-code` with `GIT_SSH_COMMAND` and
`--upload-pack='git -c safe.directory=* upload-pack'`, and checks out
that commit detached. It checks the bootstrap against the fetched file.
Before installation, the same SSH login reads the private `work-kit`
package as `agents`. The box checks `package.json`, both entries in
`bun.lock` and the installed `.bun-tag`. If the installed package lags
master, only the exact tagged entry in the box's Bun cache qualifies.
The SSH login can leave `agents` in a directory it cannot read. The
package command uses `env -C /srv/agents/work/temp-code` to give Bun a
readable working directory before it reads the script on stdin. A failed
remote command reports the exit status or timeout and up to twenty lines
of stderr. The script hides credentials and home paths and omits stdout.

The Mac checks its own manifests against that pin before priming a
private Bun cache in the scratch clone. It checks the installed tag
again after the frozen install. The script disables Git network protocols
for installation and leaves global and system Git config disabled.

It runs `bun install --frozen-lockfile`, then `bun node_modules/electron/install.js`
if the Electron binary is missing. In the scratch checkout the script
checks the Mac Electron binary with
`ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/Electron.app/Contents/MacOS/Electron -e "require('node-pty')"`.
If that fails, the build runs `bun run postinstall` once and repeats the
check. A second failure stops the build before launch. Do not retry it by
hand. After the check passes, the script builds with
`node --max-old-space-size=8192 node_modules/electron-vite/bin/electron-vite.js build`.
It requires the Electron executable and `out/main/boot.js`, `out/main/index.js`,
`out/preload/index.js` and `out/renderer/index.html`. Allow up to 15 minutes
per build command. A nonzero exit or missing output ends the attempt.

### Before launch

After the background build finishes, confirm its exit status and commit.
The launcher reads the installed profile under `~/Library/Application Support`,
checking `temp-code` then `Docket`.

```bash
wait "$build_pid"
cd "$HOME/od-proof-src" || exit 1
test "$(git rev-parse HEAD)" = "$REV"
TREE=$(pwd -P)
M="$TREE/scripts/one-docket-proof/mac.mjs"
W="$TREE/scripts/one-docket-proof/mac-walk.mjs"
SOCKET=/srv/agents/home/.one-docket-proof/mac-rehearsal-box/in.sock
D="$HOME/Library/Application Support/temp-code-od-proof"
df -k "$HOME/Library/Application Support"
plutil -p "$TREE/node_modules/electron/dist/Electron.app/Contents/Info.plist"
```

- [ ] Confirm free space covers the hot file, its WAL and 10 GiB. The launcher
  enforces that minimum before creating the scratch profile. It skips cold
  history, so long threads can look short.
- [ ] Check that SSH shows a hostname and no LocalForward, RemoteForward,
  DynamicForward or LocalCommand. The key calls also clear all forwards.
- [ ] Check that the tree's Electron plist has no `CFBundleURLTypes`.
- [ ] Require only the entries below at the scratch profile's top level.
  The launcher checks the list before starting Electron and records it
  with disk sizes and the helper commit in `.od-proof/preflight.json`.

| Entry | Why the proof needs it |
| --- | --- |
| `docket.db` | Hot workspace, project, thread and launch-mirror rows from a read-only `VACUUM INTO` |
| `Local Storage/leveldb` | Chromium data and journal files for renderer layout choices and tab labels |
| `Preferences` | Chromium's profile preferences, including page zoom |
| `launch-snapshot.json` | The first frame's saved layout, mirror and visible threads |
| `window-state.json` | Window bounds and slots |
| `environment.json` | A fresh Mac identity generated for this run |
| `.od-proof` | New run records, logs, scratch home, empty vault and Work root |

Before copying, the launcher reads Local Storage journals and tables
without opening the installed LevelDB for writes. It accepts `VERSION`,
`META:` and `METAACCESS:` records for any origin and data keys with an
origin between the leading underscore and the first NUL. It logs each
origin and its distinct data-key count to `start.log`. This counts stored
keys including deletions, with repeated versions counted once. It never
logs values. For each host label longer than 32 characters the log shows
only its first 12 characters, `…` and its length. Counts still use the full
origin. An unknown key stops the scan with a printable prefix of at
most 40 bytes. A parse or checksum error stops it with the file name.

The copy keeps all verified files byte for byte. The installed app can share
this store with a dev server or an older file-based renderer. Rewriting
a journal to remove those origins could alter the app's layout or replay
order. The walk loads only `tempcode-app://renderer` in the sandbox. The
launcher scans both the clone and the source again and compares file
hashes. Any change stops the run.

Optional profile files use `cp -c` one file at a time. No other source
entry qualifies. The launcher skips links, harnesses, vaults, keys,
cookies, network state and partitions. Scrub and install refuse a profile
lock, linked database, WAL or journal. Never remove those by hand.

### Required sandbox and watchers

No sandbox, no run. Never type a password. The launcher runs the copy,
scrub, key installation, checks, Electron, CDP walk, evidence staging and
cleanup through `/usr/bin/sandbox-exec`. The host controller handles SSH
outside the wall. It passes inputs to the workers through pipes. Electron
uses `--no-sandbox` only under this outer sandbox, since Chromium cannot
nest a second sandbox. Never run the entry script or worker commands by hand.

Before cloning any profile data, the controller runs all probes under both
the copy and app policies. For each, it reserves three loopback
ports and opens a fourth listener on a random unapproved port. The tree's
Electron runs as Node with a throwaway marker. It must create and remove
a file in the empty scratch directory. Writes to the account home and
shared temporary directory (`/private/tmp`), opening the user's
Keychains directory, a connection to the fourth listener and a connection
to the documentation address `192.0.2.1` must each fail with `EPERM`.
A missing file, a refused connection or a timeout fails the test.

The launcher checks for installed developer tools, then compiles
`mac-mach.c` inside the sandbox and runs it under the same profile. It
requires a policy denial and a failed Mach service lookup for
`com.apple.SecurityServer`, `com.apple.securityd` and
`com.apple.securityd.xpc`. An unrelated lookup must pass the policy check.
The probe makes no Keychain item request. Electron always runs with
`--use-mock-keychain`. Never grant access, list passwords or relax the rules.

The copy worker alone can read the allow-listed installed files above.
It has no network exception and rechecks the source identity before it
finishes. Scrub, launch, restart, watch, walk and cleanup run without those
source reads. The policy blocks Docket, TempCode and other `temp-code*`
profiles, Keychains, Cookies, SSH keys, Aliax, GitHub CLI, `.codex`,
`.claude*` and the other harness configuration directories. It allows
the exact scratch profile under that prefix.

Both policies deny all writes by default. They allow the scratch profile
(including its home, vault and Work root), `~/od-proof-src`, the literal
`/dev/null` and the two exact directories from `getconf DARWIN_USER_TEMP_DIR`
and `getconf DARWIN_USER_CACHE_DIR` under `/private/var/folders`. Every worker
uses that private temp directory as `TMPDIR`. The SSH control socket stays
in the private clone. Shared temp, Homebrew and `/Users/Shared` stay closed.
Only the app policy adds the Saved Application State, Caches and HTTPStorages
entries for `com.github.Electron`. Both policies deny Apple Events. The only outbound
exceptions are the following numbered localhost ports.

| Port | Required listener |
| --- | --- |
| 18643 | The recorded SSH tunnel to the copy |
| 18644 | The marked Electron debug endpoint |
| 18645 | The marked Electron local WebSocket server |

The proof entry pins the desktop's ephemeral HTTP upgrade listener for
this process only. The controller checks the tunnel owner before use.
The watcher verifies listener ownership with `lsof`, checks connections
against that map and stops on a foreign listener or destination. CDP
checks require the two app listeners to belong to the marked main PID.
The window must report 18645 as its server port on each launch.

Bun calls libSystem's `sandbox_check` before driving the app and after
each restart. The private watcher checks all marked PIDs, watches
`log stream --style ndjson --predicate 'sender == "Sandbox"'` and samples
`lsof` every 1–2 seconds. It tracks installed windows and activation using
Core Graphics and AppKit. Keep the installed app in the background.
Review `.od-proof/refusals.ndjson` and `.od-proof/violation.json` privately
if the watcher stops the run. A blocked attempt is itself a finding.

The sudo trace is optional. If `sudo -n true` fails, skip the trace.
Never request sudo access or use the trace as a substitute for the sandbox.

```bash
TRACE_DIR=$(mktemp -d)
ps -axww | grep '[t]c-computer' || true
trace=
if sudo -n true 2>/dev/null; then
  sudo -n fs_usage -w -f filesys Electron 'Electron Helper' \
    'Electron Helper (Renderer)' 'Electron Helper (GPU)' \
    'Electron Helper (Plugin)' 'Electron Helper (Utility)' \
    > "$TRACE_DIR/files.log" 2> "$TRACE_DIR/fs-usage.err" </dev/null &
  trace=$!
fi
```

Run the copy and launch in the background and retain its output privately.

```bash
node "$M" start "$TREE" "$SOCKET" > "$TRACE_DIR/start.log" 2>&1 </dev/null &
start_pid=$!
```

The script clears pending work, assigns missing scratch paths to checkouts
and job folders, and checks settings and the launch snapshot for live box
references. It refuses home paths in settings, including saved checkout
picks and batch worktrees. It uses the tunnel's public hello to confirm
the copy ID, then installs a fresh copy key through the pinned helper. It starts Electron
with a fresh environment, private home and vault, the proof switch, provider
probes off and no remote listener. Inspect only.
Do not send a turn or change a real checkout.

### During the run

- [ ] Watch from startup for a Keychain or TCC permission prompt, a second
  tray icon, a notification or a new global shortcut. Stop on any of them.
- [ ] Check that the proof starts no `tc-computer` process. Compare the
  process list with the one before launch. Watch for any activity in the installed app.
- [ ] If you started the optional trace, check it during the run and after shutdown. The filter
  hides scratch paths before it looks for other paths, so a rename can
  still show its other endpoint. Inspect the original lines for writes,
  including file descriptors opened earlier. Check the process and PID
  because other Electron apps can appear too. Stop on any outside write
  by the proof or its helpers, or if you lose the trace.

```bash
check_trace() {
  test -n "$trace" || return 0
  awk -v dir="$D/" '{
    while ((i=index($0,dir))) $0=substr($0,1,i-1) "scratch:" substr($0,i+length(dir))
    print NR, $0
  }' "$TRACE_DIR/files.log" | grep -E '[[:space:]]/' > "$TRACE_DIR/outside.log" || test "$?" = 1
  cat "$TRACE_DIR/outside.log"
}
if test -n "$trace"; then
  ps -p "$trace" -o command= | grep -q fs_usage
  test ! -s "$TRACE_DIR/fs-usage.err"
fi
ps -axww | grep '[t]c-computer' || true
check_trace
```

- [ ] Require a successful exit and `Ready` in `$TRACE_DIR/start.log` within
  12 minutes of start. The script limits copying to five minutes, tunnel
  startup to 30 seconds, Electron startup to two minutes and the final
  checks to two minutes. A late result, an error or a missing line ends the
  attempt. The log must show startup without grant loss before CDP reads
  the local workspace and project lists. The marked app must own the
  loopback debug port.
- [ ] Watch the screen and any optional trace throughout the walk. Stop immediately
  at any point listed above. Stop the walk by its own PID first if it
  is still running, then follow the shutdown steps.

```bash
wait "$start_pid"
grep '^Ready on 127.0.0.1:' "$TRACE_DIR/start.log"
check_trace
bun "$W" walk > "$TRACE_DIR/walk.log" 2>&1 </dev/null &
walk_pid=$!
```

The walk uses Bun's WebSocket on the checked debug port. It fetches
`catalog.json` into memory from the box at run time. It matches all six
launch-mirror identities and records mirror write times and catalog
last-seen times. It maps the Mac to `local` and the box to its fresh ID.
At each stage it also requires a connected copy and reads its workspace count.
A mirror row alone cannot prove a live connection.

The walk starts in the old layout. It opens Settings with Command-comma,
selects General, finds One Docket under Window, flips the switch and
captures “Restart to apply”. It presses the app's own Restart and requires
a new marked PID, fresh boot log and successful checks. The proof entry
records the app's own `app.relaunch` request and lets the app quit. The
controller waits for that PID to exit and repeats the same sandbox command.
The watcher must attest the new PID before the app bundle loads. This checks
the app's decision to restart and the resulting launch, not Electron's
native relaunch executable. Each restart
allows two minutes for boot, two seconds to settle and two minutes for
checks. The script stops on a missing root or copy connection after 30 seconds,
or a missing control or CDP reply after 15 seconds.

It checks the One Docket root and absence of `[data-native-navigation]`,
then uses the same steps to switch back. It captures all three stages at
1440, 864 and 390 px. The top row measures every tab, including overflow.
The walk checks the visible labels and overflow count against that list.
It compares labels with duplicates against code grouped by link ID and
jobs by sector, counting joined code under its job. Personal order can
differ. A mismatch fails the report. Workspace labels stay in memory
during comparison. Both copies of `report.json` hold counts and SHA-256
hashes of sorted lists for expected, observed, visible, missing and extra
tabs. Screenshots can show names. Keep them and the logs private.

```bash
wait "$walk_pid"
check_trace
cat "$TRACE_DIR/walk.log"
```

On failure, stop and report immediately. Do not rerun the walk.

### After stop

- [ ] Stop the recorded scratch PID and tunnel. The restart switch can
  replace Electron. Its new PID must hold the profile lock and carry the
  run marker. End the trace if still running. Save evidence before cleaning.
- [ ] Confirm `ps -axwwE | grep temp-code-od-proof` shows no leftover
  process. The bracket form below excludes grep itself. Keep process
  environments private.

```bash
node "$M" stop
if test -n "$trace"; then
  ps -p "$trace" -o command= | grep -q fs_usage
  sudo -n /bin/kill -INT "$trace"
  wait "$trace" || true
  test -s "$TRACE_DIR/files.log"
  check_trace
fi
```

After shutdown the sandboxed worker runs `find -newer` over the original
checkout and job roots. It ignores `.DS_Store`, the volume-root
`.Spotlight-V100` and `.fseventsd` trees, the two Darwin temp and cache
directories, and the three `com.github.Electron` Cocoa directories listed
above. There is no blanket exclusion for Git, generated files or synced
folders. Work by a live thread can show up too. A hit is a question for the
owner, never proof of who wrote it. Keep `.od-proof/sweep.json` and the private NUL-separated
`newer.paths` if there are changes or skipped roots. Report the result to
the master before cleaning. Review the optional trace if present.

```bash
if ps -axwwE | grep -q '[t]emp-code-od-proof'; then
  echo 'A proof process remains. Inspect it privately before cleaning.'
  exit 1
fi
```

For a completed walk, send only the eleven screenshots and report. The
sandboxed worker stages the files in a private folder under the scratch
clone's `.git`. The host removes the staging folder after transfer. It
uses SCP with a fixed receiver as `agents` under
`box:/srv/agents/home/.one-docket-proof/mac-rehearsal/<run-id>/`.
It checks ownership and file count. No raw catalog, key or trace travels
with the evidence. After a successful transfer, clean the scratch profile,
including the local comparison and screenshots. By default `clean` also
removes `~/od-proof-src` and its private package cache. It checks the
account home, exact path, build marker, directory identity and commit.
Use `node "$M" clean --keep-source` to retain that verified build for a
second run at the same commit. Resume at “Before launch” after the build
exit check in that case.

```bash
bun "$W" upload
cd "$HOME" || exit 1
node "$M" clean
```

Clean refuses a locked profile. Stop and clean the box copy with
`"$P" stop mac-rehearsal-box` and `"$P" clean mac-rehearsal-box`. Only a Mac run can prove
APFS cloning, the real profile, SSH forwarding, Electron startup and
restart, permissions, CDP, folder safety, the six rows and shutdown.
Only the Mac can prove the policy and Mach probe compile, all five refusals
return EPERM, the service lookups fail, the marked listeners are correct,
libSystem sees every process inside the wall, the log
stream and file samples work without root, and no prompts appear.

## Run a Work thread on a second computer

Use `pair` in place of `copy`. Start with the variables and fresh dump above.
Use a fresh owner marker in your own shell. Leave the Mac copy alone.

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

`drive` accepts `box` or `own` for a direct start and `far` for a start across
the link. Use `-` for a Work Chat. Omit the script for `files_places`, or
pass `'[]'` to inspect tools alone. A script can request up to 20 calls to
`files_*`, `repo_open`, `app_linked_workspaces` or `list_hosts`. A refusal or
a tool error gives a nonzero exit. For example, `"$P" drive "$NAME" far -` should
report that a Work Chat has no files place. Keep replies private.

Stop both hosts together, save the evidence and confirm that the audit skipped
the live box. Start a fresh pair for each test that needs an empty peer.

```bash
"$P" stop "$NAME"
"$P" audit "$NAME"
cp "$C"/{audit,evidence}.json "$E/"
"$P" clean "$NAME"
```

## Open a read-only window

Make a fresh owner marker as above. The port sets the run name.

```bash
"$P" audit
W="$R/window-19643"
nohup "$P" window "$TREE" 19643 > "$OWNER_FILE.log" 2>&1 </dev/null &
```

Require `Ready` in `$OWNER_FILE.log` within two minutes. CDP listens on the chosen port inside
the private network. The helpers reach it through `$W/in.sock`. The only bridge
out connects to the live box's port 7677. The script presses Skip on the fresh
profile's setup dialog. It checks the paired hello for read alone and refuses
a relayed lane. The window can read the box. Test writes on the copy.

Turn on One Docket in the fresh profile. Wait for the reload before the
second check. Expect `true` for the new shell and `false` for the old sidebar.

```bash
cat "$W/ready.json"
"$P" eval 19643 'localStorage.setItem("docket.oneDocket.enabled.v2","true"); localStorage.removeItem("docket.layout.launch"); location.reload()'
"$P" eval 19643 '!!document.querySelector(".one-window")'
"$P" eval 19643 '!!document.querySelector("[data-native-navigation]")'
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
Restore your own marker and use the interrupted window's port. If another
builder owns the window, report the audit result to them and leave it alone.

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
`NODE_ENV=test ./node_modules/.bin/vitest run scripts/one-docket-proof/{proof,mac,owner,mac-wall}.test.ts`.
