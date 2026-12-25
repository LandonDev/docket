# The Windows build: install, update, frame and keys

Docket on Windows 11 as a desktop app: an installer that needs no admin, an updater, the
Windows frame and Ctrl keys (milestone 12 of the Work plan). The host core under it (shells,
process trees, links, the path fence) is milestone 13's, and a Windows host linked to the box is
milestone 41's. Every Windows branch sits behind a platform check, and the Mac's build, release
and updater are as they were. What runs: the install, the window with its frame, the keys and
the update (seen in the rig, "Proof" below); threads, terminals and the harness CLIs run on the
host core, [windows-host.md](windows-host.md).

## Skills links at boot

The server's boot writes the skills views and scope pointers (src/main/server/skills/), which were
directory symlinks, and a standard Windows user may not make one: the first build stopped at boot
with EPERM. Milestone 13 owns those files; the master gave this milestone the smallest piece early
(src/main/server/skills/links.ts):

- On win32 the views' and pointers' directory links are junctions (`linkDir`), which need no
  privilege. A junction's target is absolute and reads back that way (with a trailing backslash),
  so `readDirLink` hands it back relative to the link's folder, as a symlink reads; every reader
  that feeds gc goes through it, so gc never takes the live generation. Windows will not rename a
  junction over another, so `swapDirLink` removes the old one and renames the new one in.
- A failed write-out never stops the boot, on any platform: `SkillMaterializer.start` and
  `SkillPointers.start` log it, and a refresh logs a scope it cannot point and goes on with the rest.
- Off win32 the links are the same symlinks, made, read and renamed by the same calls.

Milestone 13 finished the rest (the config dirs' file and directory links, copied generations,
a junction view through gc in the rig): [windows-host.md](windows-host.md) "Links and config dirs".

## The build

- **Config.** `electron-builder.yml` holds the `win` block (an `nsis` installer and a `zip`, both
  x64, the icon, the signing hook) and the `nsis` block (`oneClick: true`, `perMachine: false`).
  `build/electron-builder.win.yml` extends it with the file rules only a Windows pack needs, and
  **every Windows build passes it**: `electron-builder --win --config build/electron-builder.win.yml`.
  Never put a string under `win.files` in the main config: electron-builder folds the top-level
  `files` strings into one file set and a platform's strings become a second, wider one, whose
  union undoes every exclusion (the first Windows pack carried `src/`, `docs/` and `ios/`). Two
  configs joined by `extends` merge into one set.
- **Where it is built.** On the box beside a batch's publish, on the Mac by a publish pressed there (below), or on
  the box by hand (`bun scripts/release-win.ts`, after `electron-vite build`).
  electron-builder makes the NSIS installer anywhere, but it writes the uninstaller by running
  the half-built installer once: on a Mac it reads it out of the file in JavaScript instead
  (`UninstallerReader`), as LifeOS's release does, and on Linux it wants wine. The box has no
  wine, and electron-builder's own bundle (`toolsets.wine: 1.0.1`) does not start there (it
  carries no Windows DLLs of its own: `failed to load ntdll.dll`). So the box's build
  (scripts/release-win.ts `wineStandIn`, which the updater proof uses too) puts a `wine` first on
  PATH that calls the same `UninstallerReader` the Mac's build uses.
- **The Claude CLI.** The Claude Agent SDK ships its CLI as one optional package per platform, and
  a package manager installs only the builder's. With `npmRebuild: false` a Windows build made on
  a Mac would carry a Mach-O `claude` and no `claude.exe`. So
  `bun scripts/win-stage.ts stage` downloads `@anthropic-ai/claude-agent-sdk-win32-x64` at the
  version the installed SDK asks for, checks it against the sha512 `bun.lock` already holds, and
  unpacks it under `artifacts/win-stage/` (ignored by git); the Windows config lays it into
  `node_modules` and keeps every `*-darwin-*` and `*-linux-*` package out. `@muse-code/sdk` is
  plain JavaScript (the `muse` binary is the person's own install), so there is nothing to stage;
  the check fails the day it gains a platform package.
- **The release check.** `bun scripts/win-stage.ts check-app [dir]` judges a packed app
  (`dist/win-unpacked`), reading inside `app.asar` by its index: the app packed; `claude.exe`
  there, a 64-bit Windows executable, the version the SDK wants; no other platform's package;
  node-pty's win32-x64 prebuild; no Mac helper under `resources/native`; each program the OS
  starts (`RUN_FROM_DISK`) and each package an unpacked package requires beside the archive
  (`strandedModules`). `check-files <dist> <1.0.N>` judges the four release files and that
  `latest.yml` names the installer with its size and checksum. The rules are
  scripts/lib/winRelease.ts (`packedAppProblems`, `winFilesProblems`, `winReleaseFiles`).
- **Unsigned.** `build/sign-win.mjs` is the signing hook and it is empty (under `build/`, which no app carries, so the Mac bundle does not ship it). SmartScreen asks once
  on a download (More info, Run anyway). A certificate goes in the hook only if a machine refuses
  the build; LifeOS's hook (jsign with Azure Artifact Signing) is the pattern.

## Launch

A Windows launch paid for files: Defender scans each one a process opens, and the app was 3,512
loose files. Three changes, measured on the rig with Defender on (2026-12-10, R2-2):

- **`app.asar` on Windows alone** (`asar: true` in `build/electron-builder.win.yml`; the Mac stays
  `asar: false`). Electron reads the archive for require, fs, workers and preloads; only what the
  OS starts stays on disk under `app.asar.unpacked` (`asarUnpack`, judged by check-app above).
  electron-builder matches `asarUnpack` against a file's path in the project, so a file a `from:`
  set copies in is named by its source (the `**/` lines). Code reaches an unpacked file through
  `unpacked()` / `bundleFile` (src/main/server/appRoot.ts), the Claude CLI through
  `bundledClaudeExe` (drivers/binaries.ts).
- **No job helper at boot.** `warmJobHost` waits for the first `adoptTree` (windows-host.md).
- **The compile cache in the utility processes.** Main hands its folder to each fork as
  `NODE_COMPILE_CACHE` (`utilityEnv`); the child drops the variable, so nothing it starts writes
  there, and flushes 10 s in (`keepUtilityCompileCache`, src/main/utilityCompileCache.ts).

| | before (4cabab0f6) | after |
|---|---|---|
| files in win-unpacked / installed | 3,512 / 3,513 | 403 / 404 |
| installer | 218.5 MB | 213.0 MB |
| silent install | 65.2 s | 42.8 s |
| cold, rows visible (two runs after a clean reboot) | 29,570 / 24,665 ms | 6,169 / 5,487 ms |
| warm, rows visible | 2,465 ms (median of 3) | 2,652 ms (median of 6, 2,148–3,176) |
| Defender CPU-s during a cold launch | 24.9 / 17.3 | 4.0 / 3.7 |
| csc / tempcode-jobs at boot | 2 helpers | 0 |

Warm launch is unchanged: its files were already scanned, and two of the three utility processes now
load their cached code but still compile their lazy functions (~110 ms each, off the window's
path). What is left of a cold launch is mostly Work's chunk loading in main (~1 s between
`ready-to-show` and `work-loaded`, src/main/server/index.ts).

## The tools

tc-computer.exe, the Windows computer-use service (native/tc-computer-win, Rust), is cross-built
with cargo-xwin, which downloads Microsoft's CRT and Windows SDK headers and libraries on its first
run and links with lld. On the box: `~/.cargo/bin`, the SDK under `~/.cache/cargo-xwin`. On the
Mac, in the owner's account with no admin: rustup (`~/.rustup`, `~/.cargo`), the
`x86_64-pc-windows-msvc` target and `cargo install --locked cargo-xwin`, the SDK under
`~/Library/Caches/cargo-xwin` (1.1 GB; installed 2026-11-23, .temp-code/plans/landed/F-windows-installer.md).
The link step runs `lld-link`: on the box cargo-xwin's own, on the Mac Homebrew's `lld` formula
(`/opt/homebrew/bin/lld-link`, already there; `brew install lld` on a Mac without it). No clang-cl
or llvm-lib is needed while the crate compiles no C. The license question of the first download is
answered by `XWIN_ACCEPT_LICENSE=1`, which `buildCommand` sets.
`scripts/build-tc-computer-win.ts` puts `~/.cargo/bin` first on PATH, so a login shell without it
still finds them. Without cargo-xwin the Windows pass stops at its first step and says so.

Most releases ship the crate of one just before (60 of the 67 published December 7 to 24, 2026) and every
publish and deploy builds in a clean tree, so the same script keeps
the exe outside the tree, in `~/Library/Caches/temp-code-release/tc-computer-win/<key>` (`~/.cache/…`
on Linux). The key (`exeKey`) hashes what makes the exe: every file of the crate, `rustc`, `cargo`,
cargo-xwin and lld-link's versions, the SDK's package list, the cargo configs and the variables they
read, and the script itself. The same key again copies the exe in, held to the sha256 it was kept with;
a tool that does not answer, a kept file that is not whole, or a key that moved while cargo ran means a
full build. The five used last are kept (`EXES_KEPT`). `TEMP_CODE_TC_COMPUTER_CACHE=0` turns it off, and
another value names another folder. scripts/buildTcComputerWin.test.ts.

## The release

**A batch's publish: the box makes them.** 580 MB take the MacBook's line over 15 minutes and the box's about
one, so where a batch on the box publishes, the box builds and uploads the Windows files and the Mac
leaves them out; never both. When the step asks a Mac, `startAhead` (batch.ts) starts `WindowsHalf.ahead`
(src/main/server/publishWin.ts): a clean tree at the release's commit, and `release-publish-win.sh --ahead` in it,
which installs, claims the files on the draft, makes and checks them, waits for the release to be published, holds
its tag to the commit and adds them, `latest.yml` last. Its claim is kept all that time ("One pass owns the Windows
files" below), so a pass that starts meanwhile stands aside or waits. It never builds the app, since a deploy may be building it on the box at that moment: the `out/` is the one the publish itself built,
which the Mac uploads to the draft for `box-update` while it signs (`temp-code-out-1.0.N.tar.gz`; whole at least
151 s before the release went live in 29 releases of December 2026). scripts/lib/releaseOut.ts waits for it and takes
it only when it matches its `.sha256` and GitHub's digest, its manifest names the version, the commit and the tree's
bun.lock, and it holds plain files alone. The code-only update's pack lies on the box already and is not used: it is
built from the commit before the version bump, and the app compiles release.json and package.json's version in, so
those Windows files would give the last release's number. The Mac is asked with
`leaveWindows`; its Publisher sets `TEMP_CODE_WIN=0`, and its script prints `phase – windows left to the box: its
batch builds them`, claiming nothing. The Mac half is announced as soon as it is live and `windowsTail` waits for the
files. A Mac half that fails or never goes out stops the pass, and so does his Stop before it is live, or a Mac that
dropped out and is waited for. A deploy may run beside all this: its restart waits for the pass (`heldSteps`). When what was made ahead does not go on,
the box makes them once more from the tag, as below, and a second failure is the one "Windows files NOT on it". A Mac
from before the offer `publish-leaves-windows`, or one already running that publish for somebody else, makes its
own, and the box waits for it. `winHere` keeps the choice across a restart: the cut files are then built from the
tag at once.

**A publish on the Mac itself** (the Publish button, a batch that lives there, the script by hand)
makes the Windows files beside the Mac's, from the same `out/`: once
the build is done `windows_begin` starts `scripts/release-publish-win.sh --built --ahead --step-aside --dist
dist/win`, niced, while the Mac's app is signed, zipped and uploaded. It claims the files on the draft, makes them
and uploads nothing before the release is live. Its lines are kept back: the Mac
zip and `latest-mac.yml` go live exactly as before, the `phase ✓ total` line comes, and only then does
`windows_pass` pass its lines on and wait for its end, before the
proofs, so the soaks never share the Mac with the pack. The two packs cannot meet: `dist/**` is left out
of what each packs, each writes its own side of it, `npmRebuild` is off so node_modules is only read, and
tc-computer.exe and the staged CLI land under `native/` and `artifacts/`, which the Mac's pack leaves out.
The upload itself is not started earlier: on a slow line it would take the Mac's own. A Mac half that
fails ends the Windows build with it (`kill_tree`). `TEMP_CODE_WIN_BESIDE=0` builds after the total line,
as until December 2026. It never holds back or fails the Mac's release:

- `scripts/release-win.ts` makes the files from the `out/` the publish just built: cargo-xwin there,
  the win32 Claude CLI staged, tc-computer.exe cross-built, one electron-builder call on the Windows
  config (a config file of the run's own carries the output folder and `tempcodeBuild.sha`), the
  packed app checked (`check-app`), its `resources/app-update.yml` read for github LandonDev/docket,
  the four files checked against `latest.yml` (`check-files`). It exits 1 with one line saying which
  step failed.
- `release-publish-win.sh` uploads to the live release through `scripts/release-upload.ts`
  (scripts/lib/releaseUpload.ts), one file at a time: the installer, its blockmap and the zip, then
  `latest.yml` last, so a Windows install never reads a feed whose installer is not there yet. A 408,
  a 429, a 5xx or a dropped connection is tried again after a wait that doubles (2 s to a minute, six
  tries a file); a half-sent file a timed-out try left is removed first; each file is read back, its
  size and sha256 held to the file's, and sent again when they differ. Any other answer fails at once
  with GitHub's words. Then it reads `latest.yml` and the installer it names back from the release, and
  puts Latest back if adding files moved it (adding files does not move it; publishing an older release
  again did, 2026-11-23).
- **One pass owns the Windows files** (scripts/lib/releaseClaim.ts). Two computers can make them, the Mac that
  published and the box. On v1.0.567 both uploaded, and the release ended with the box's installer beside the Mac's
  `latest.yml`: every Windows install would have downloaded it and refused it. The owner is the pass that holds
  `windows-claim.json`, a small file on the release: GitHub refuses a second file of one name, so one pass alone can
  make it, and it outlives both computers. Its label says who ("a Mac", "the box", never a computer's name), since
  when, when it was last alive, and the sha512 of the installer once built. `release-publish-win.sh` takes it before
  it installs or builds anything (`release-upload.ts take`), says it is alive each minute (`hold` beside the build,
  then `put` itself) and removes it when it ends, stopped or failed too. A pass that builds beside the publish
  (`--ahead`) makes its claim on the draft, before it packs, so whoever began early owns the release from before it is
  out; a draft deleted takes the claim with it.
  - While another pass holds it, nothing is built or uploaded here. The box's script waits for that pass, and says
    so; the Mac's (`--step-aside`, from release-publish.sh) prints `phase – windows left to the box, since …` and
    goes on to its proofs.
  - Silent for five minutes (`CLAIM_STALE_MS`), a claim is stale and one other pass takes it over: it removes the
    claim by its id, which GitHub answers to one pass alone, makes its own, and replaces all four files. A pass that
    wakes after that (a Mac that slept) finds its claim gone before the next file it would remove or send, and stops.
    A hung build stops being kept alive after 45 minutes. Times are GitHub's own (its answers' Date).
- **The four files are one set.** What another build left under their names is removed before the first is sent, the
  `latest.yml` first of all, and `latest.yml` goes up last: at no moment does the release offer a feed that names
  another build's installer. After the upload the release is read back as an install reads it: GitHub's list must hold
  exactly this build's four files, and the installer, read whole, must have the size and sha512 `latest.yml` gives.
  Files that differ are put up again in the same run (three rounds); github.com lagging its own list is waited for,
  ten minutes by the clock, and the proof line then says which of the two it was.
- A release whose Windows files are live and match is left as it is (exit 0). One that cannot be read stops the
  script, building and uploading nothing.
- `--upload-only --dist DIR` uploads four files already made (a run whose upload failed), checked
  against `latest.yml` first, under a claim like any other run. `TEMP_CODE_RELEASE_API` and
  `TEMP_CODE_RELEASE_WEB` point it at a stand-in for GitHub (scripts/lib/githubStandIn.ts, the proofs in
  scripts/releaseUpload.test.ts and scripts/releaseClaim.test.ts, which runs two passes at once; its
  `TEMP_CODE_CLAIM_PROOF=real` runs them at the app's own bounds, up to nine minutes apart).
- Its lines: `phase › windows`, then `phase ✓ windows 4m12s`, or `phase ✗ windows 3m02s` and
  `proof ✗ windows <why>, log <path>`. The app reads that proof line as it reads a red proof: a notice
  beside the live release ("The proofs after v1.0.N are red: windows (…). The release stays live."),
  and the publish's exit stays 0. The log is `<git-dir>/temp-code-gate/windows.log`.
- `--no-win` (or `TEMP_CODE_WIN=0`) leaves it out: `phase – windows skipped (--no-win)`. `--win` is
  the default and kept for old callers. `--dry-run` runs it too, with nothing uploaded.
- **When a Mac's own pass fails** (GitHub 408 and 503 on three of four releases in December 2026): the
  batch's publish step reads the release once the Mac's run is over, and when its Mac half is live and
  its Windows files are not there, or do not match each other, the box builds them itself (src/main/server/publishWin.ts): the
  release's tag fetched by its exact ref and held to the commit the release named, a clean tree of its
  own at that commit under the app's gates folder (releaseTree.ts: what an earlier build left is removed
  first, and under 10 GB free it is refused), `scripts/release-publish-win.sh` there (its own install,
  the release's `out/` as above, and only when that cannot be used a build of its own; niced, stopped at
  an hour, `WIN_BUILD_MS`), the tree removed after. The publish step waits for this before it ends, and passes either way; the master hears each half apart
  ("both halves are live now", or "Windows files NOT on it" or "Windows files on it do NOT match" with why). A build a restart cut runs once
  more after boot. Wherever the Mac's run was not seen to end, its own pass is given 12 minutes first
  (`winOwed`, `WIN_GRACE_MS`).
- **A Mac with no cargo-xwin** (one that only signs, the Mac mini) does not try: release-publish.sh
  prints `phase – windows left to the box: no cargo-xwin on this Mac`, and the box builds the files at
  once, without the 12 minutes.
- **By hand:** fetch the tag by its exact ref (`git fetch --no-tags origin
  +refs/tags/v1.0.N:refs/tags/v1.0.N`; a plain `git fetch --tags` on the box is refused by an old tag
  that moved), check it out in a clean tree (`git worktree add --detach ../win-1.0.N v1.0.N`) and run
  `scripts/release-publish-win.sh`: it takes the release's own `out/`, or builds it when that cannot be used,
  refuses a HEAD that is not the release's tag and a release that is still a draft, and adds the files.
- **"Restart to update" during the pass ends it**: the app's Publisher runs the script, and the
  restart stops the Publisher's process group. That release then has no Windows files until a retry
  or the next release; a Windows install's check fails quietly meanwhile. A batch's publish has the box
  build them. The app's own idle install waits for the publish to end (updateTrigger.ts `publishing`):
  v1.0.568's upload was cut two minutes in when the Mac that published it restarted into it.

The files:

| File | What |
|---|---|
| `temp-code-1.0.N-setup.exe` | the installer, about 300 MB |
| `temp-code-1.0.N-setup.exe.blockmap` | its block map, for differential downloads |
| `Docket-1.0.N-win-x64.zip` (`TempCode-…` before the rename) | the app unpacked, for a PC that refuses the installer; a copy made this way does not update itself |
| `latest.yml` | the feed file a Windows install reads, beside the Mac's `latest-mac.yml` |
| `install.ps1` | from nothing: `irm …/releases/latest/download/install.ps1 \| iex` checks the installer named by `latest.yml` against its sha512, runs it with `/S` and opens Docket with the setup link (docs/agents/pc-setup.md "From nothing"); uploaded with the Mac's release |

A release with no `latest.yml` (every one before 1.0.367, or one whose pass failed) leaves a Windows install's
check failing quietly until the next one that has it.

## Install

**The first screen.** A fresh install (no saved hosts, no workspaces, no accounts) opens on one
screen, "Paste the setup link" (surfaces/setup/SetupFirstRun.tsx, its own lazy chunk), with
Continue and Skip; Settings → Add a computer… → **Use a setup link on this PC** opens the same later. The steps that follow,
LifeOS's install among them, are docs/agents/pc-setup.md "The setup link". Docket's own `setup.exe`
stays the one installer: LifeOS is a step of that screen, never a part of the NSIS bundle, and it never
runs again on an `--updated` reinstall.

One click, per user: the installer writes `%LOCALAPPDATA%\Programs\Docket` and asks for no
admin. `build/installer.nsh` names the folder after the product (electron-builder's default for
this mode is the package name, `temp-code`); an update keeps the folder the first install chose,
so an install from before the rename stays in `Programs\TempCode` with `Docket.exe` in it
(docs/agents/name-and-icon.md "The update across the rename").
Silent: `temp-code-1.0.N-setup.exe /S`. The Start menu and the desktop get a shortcut, and the
shortcut's AppUserModelId is the app id (`dev.landon.tempcode`), which the app sets too
(`APP_USER_MODEL_ID` in src/main/windowFrame.ts) so toasts and the taskbar group find it.

The data (the database, checkpoints, logs) is `%LOCALAPPDATA%\Docket`, moved there from
`%LOCALAPPDATA%\temp-code` (the package's name) at the first launch with a junction left at the old
name; the database keeps its name, `temp-code.db` ([docket-data-move.md](docket-data-move.md)).
Not Electron's default `%APPDATA%`: a managed PC copies the roaming profile at sign-out and this folder runs to gigabytes
(`localUserData`, set in src/main/index.ts before anything reads the path). electron-updater's
downloads are `%LOCALAPPDATA%\temp-code-updater`.

## The vault

**Where it lives.** The account vault is Aliax's folder under the ROAMING profile,
`%APPDATA%\aliax` (`ALIAX_DATA_DIR`, src/main/aliax.ts): `profiles.json`, `secrets\*.bin` and the
key file `vault.key`. A managed PC may copy that folder to a server at sign-out.

**What seals it.** aliax-core's key-file mode with a wrap (src/main/aliax/vaultMode.ts
`secretsModeFor`): `vault.key` holds the vault's password sealed by Electron's `safeStorage`,
`aliax-wrap:v1:<base64>`. On Windows `safeStorage` is DPAPI for the current user: Chromium keeps
its key in `%LOCALAPPDATA%\temp-code\Local State`, sealed by DPAPI, and seals our password with it.
There is no PowerShell (a Purdue PC may hold PowerShell to Constrained Language) and no native
addon. Only the main process opens the vault, after `whenReady`; a read before then is a lock that
lifts on a later read, never a new key. The Mac (the Keychain) and the box (a plain 0600 key file)
are unchanged.

**The reader** (aliax-core vault.ts `fileKeyPassword`) tells four states apart:
- no key and no sealed secret: a new vault, sealed from the start, so on a fresh install a plain
  key never exists;
- an exact 64-hex key (a vault from before this release): migrated once, under a lock file, to a
  NEW password: every secret re-sealed into `secrets.next`, read back, the sealed key written to
  `vault.key.next`, then both moved into place. A crash at any step leaves the old set or the new
  one whole, and the next open finishes or undoes it. A plain copy of the old key, in a roaming
  profile or a backup, opens nothing afterwards. A blob the old key cannot open (sealed under a key
  an older build lost) is carried across unchanged and named in a warning, a folder inside
  `secrets/` moves whole, and any other failure of the move is a `VaultLocked`, so Start fresh
  shows instead of an error on every read;
- an exact wrapped key: opened;
- anything else, or no key beside sealed secrets: `VaultLocked`, nothing made or rewritten (the old
  reader made a new key in silence, which stranded every secret). The Accounts page shows one line,
  "The vault on this computer does not open.", with **Start fresh**, which moves the vault aside
  whole into `%APPDATA%\aliax\locked-<time>` and starts an empty one.

**What it stops.** A copied `%APPDATA%\aliax` (with or without `%LOCALAPPDATA%\temp-code`), read by
another Windows user or on another PC: the key does not open for them.

**What it does not stop:**
- an administrator of that PC acting as him, or installing something that runs as him;
- anything that already runs as him;
- on a domain-joined PC (Purdue's), the domain's DPAPI backup key, which lets the domain's
  administrators recover his DPAPI secrets.

**Downgrade locks it.** A release from before this one reads `aliax-wrap:v1:` as a plain key and
cannot open the vault. Going back means Start fresh (and, on a given computer, a new setup link).
Deleting `%LOCALAPPDATA%\temp-code` loses Chromium's key and locks the vault the same way.

**CLI files that hold a secret on Windows**, outside the vault and not sealed by it:
- `%USERPROFILE%\.claude\.credentials.json`: Claude Code's live sign-in (Windows has no Keychain
  for it);
- `%USERPROFILE%\.codex\auth.json`: Codex's live sign-in;
- `%USERPROFILE%\.config\muse\auth.json`: Muse's own login, and the per-account copies under
  `%LOCALAPPDATA%\temp-code\muse-accounts\` (museConfigDirs.ts);
- the Claude config roots TempCode makes (skills/claudeRoots.ts) keep a copy of
  `.credentials.json` on Windows, where they copy rather than link (`CLAUDE_COPIED_FILES`).

## Update

electron-updater's NSIS path: the same feed (`latest.yml`), the same check, download and
"Restart to update" as the Mac, and `quitAndInstall` runs the downloaded installer, which shows
its own progress window and starts the app again. What differs (src/main/update.ts,
updateInstall.ts):

- **No Squirrel.** ShipIt's log, its staged bundle and its launchd job are read and cleared only
  on a Mac. Off the Mac the attempt record (`update-attempt.json`) alone says an install did not
  land, and a retry drops electron-updater's `pending` download.
- **Only "Restart to update" installs.** `autoInstallOnAppQuit` is off on win32
  (`installsWhenQuitting`): the NSIS installer runs silently for minutes after the window closes,
  and an app started meanwhile would be the old one, which the installer then closes. On a Mac a
  release still installs on quit.
- **The child tree is stopped first.** The app is unpacked, the installer replaces thousands of
  plain files, and Windows will not replace one a running process holds open: a bundled
  `claude.exe` kept warm fails the update. A child does not die with its parent on Windows. So
  "Restart to update" runs the app's own shutdown ahead of the installer (`beforeInstall`: the
  mid-turn threads recorded for the next boot, the terminals, the server, the helpers), then
  `stopChildTree` reads one process table (`Get-CimInstance Win32_Process`) and ends every
  descendant that is not the app's own executable, and anything else running out of the install
  folder (`installBlockers`: a parent id counts only when the parent is older than the child,
  since Windows reuses ids). One `taskkill /F` over that exact list, never `/T`, which would walk
  the tree again past that check (`taskkillArgs`). Milestone 13's `procTree.ts` and its Job
  Objects can take this over.
- **An installer that never starts.** electron-updater quits only once it has started the
  installer; when it cannot (its `error`, a missing download) the app would be left open with its
  work already stopped. So if no quit has begun eight seconds after `quitAndInstall`, the app
  starts itself again (`relaunchIfStillHere`), and its attempt record says the update never installed.
- **Without a click** (lane D2, releases.md "Update when idle, and from another computer"):
  an idle install or `host.update` takes the same path as "Restart to update", the child tree
  stopped first, with no window's question, and runs the installer silent: `quitAndInstall(true,
  true)`, so `/S --force-run`, which installs with no window and starts Docket when done
  (`installerRun`, updateInstall.ts). His own press still shows the installer's progress window.
  The keeper (several-computers.md "Keep Docket running") holds off while `keeper/installing`
  is under 20 minutes old, so its task never starts the old copy mid-install.
- **The install takes minutes** in the rig (five to seven, with Defender on and an emulated disk),
  under the installer's own progress window; the new app starts when it is done.

## The frame

src/main/windowFrame.ts (`frameOptions`), used by windows.ts:

- `titleBarStyle: 'hidden'` with a title bar overlay: Windows draws its own minimise, maximise and
  close over the page's bar, so Snap Layouts, the hover states and the red close are the system's.
  The overlay is clear and 40px tall, the bar's height; `window:set-zoom` rescales it with the page,
  and a theme change sets only its colours (`captionInk`), so a zoomed bar keeps its height.
- The renderer leaves that corner empty: `chrome/WindowControls.tsx` draws a spacer as wide as
  the system says the buttons are (`env(titlebar-area-width)`), and no controls of ours. A Linux
  window keeps the system's frame and its buttons, so it draws none of ours either; the /ui page
  keeps the drawn ones, 40px tall at the bar's top, the live row's line. The bar is the drag region, as on the Mac.
- The glyphs take the ink of the app's theme. Only the page knows its theme, so it writes the
  shell colour to its `theme-color` and main reads `did-change-theme-color` (`isDarkColor`).
- No native menu bar (`setMenuBarVisibility(false)`); the menu still exists and its accelerators
  run, Ctrl where the Mac has ⌘. A lone Alt opens the in-app bar in its place
  (chrome/MenuBar.tsx `menuBarPlace`, [menu-bar.md](menu-bar.md)), the way to the rows with no
  key: Open File…, Show Logs, Force Reload, the profile. Read in code and tested in jsdom; not
  yet seen on the rig.
- **No Mica.** The plan named it; docs/DESIGN.md has one neutral palette and no glass, and it wins.
  The shell is the opaque `sidebar` tone on every platform.
- **Reduced motion.** Chromium on Windows reports `prefers-reduced-motion: reduce` whenever
  Windows' animation effects are off (`SPI_GETCLIENTAREAANIMATION`: Settings → Accessibility →
  Visual effects, or "Animate controls and elements inside windows" in Performance Options,
  which managed PCs, remote sessions and VMs often clear), and follows it live. 1.0.377 read that
  as no motion at all, so spinners, the working mark and the streamed text's fades went still
  (measured in the rig, .temp-code/plans/landed/F-windows-motion.md). Reduced now keeps the
  marks of work moving, and Settings → Appearance → Motion can set Full on a PC whose setting
  he cannot change (appearance.md "Motion").
- The lock and sleep come from `powerMonitor` (`screenOfIdleState` for the state at boot); the
  display is kept awake while threads work, as on a Mac (`powerSaveBlocker`).

## Keys

One key map, `src/renderer/src/lib/keys.ts`:

- `modKey(e)`: the command modifier, ⌘ on a Mac and Ctrl elsewhere, one of the two alone. For the
  chords where Ctrl on a Mac means something else: ⌘Enter in the composer, ⌘click on Send, ⌘P.
- `modOrCtrl(e)`: either key, which most chords have always taken on every platform.
- `ctrlOnly`, `altOnly`, `macCommand`, `chordKey`, `bareKey` for the rest.
- `keyHint("mod+shift+M")` is `⌘⇧M` on a Mac and `Ctrl+Shift+M` elsewhere; `keyCaps` gives the
  caps one by one. `lib/settings.ts`'s key list, the in-app menu bar and every tooltip go through them.

`lib/keysGuard.test.ts` holds it: no renderer file but `lib/keys.ts` reads `metaKey`, and none
types a key glyph outside a comment (Appshots, a Mac-only feature, is the one exception). A test
whose keys are a Mac's says so with `vi.mock("…/lib/platform", () => ({ IS_MAC: true }))`.

A Windows host's glyph is a desktop (`hostKind` in lib/hostPlatform.ts, `chrome/HostGlyph.tsx`).

## Proof

Seen in the rig on 2026-11-19, as the standard user, never elevated (`bun scripts/e2e-updater.ts
--win`, screenshots in .temp-code/plans/landed/M12/):

- **Install.** The installer ran silently over SSH in session 0 and exited 0 in 270 to 350 s
  (Defender on, an emulated disk): `%LOCALAPPDATA%\Programs\TempCodeE2E`, nothing under Program
  Files, a Start menu shortcut. The bundled `claude.exe --version` answered `2.1.280 (Claude Code)`.
- **The window.** Windows' own caption buttons over the page's bar, the caption space 136px, none
  of ours; their glyphs in the theme's ink in dark and in light (the page's `theme-color`, an
  `oklch()` string, reaches `did-change-theme-color` as a colour); Alt shows no menu bar; Ctrl+,
  opens Settings; every hint on the Keybindings page reads Ctrl and no ⌘ shows anywhere; Ctrl+=
  zooms to 110% and the caption buttons grow with the 44px bar. The database is under
  `%LOCALAPPDATA%`.
- **Update.** check → download → Restart to update off a local feed: the app shuts its work down,
  the bundled `claude.exe` left running out of the install folder is gone within six seconds, the
  installer's own progress window runs for six to eight minutes, then starts 1.0.N, which answers
  its version with no pending update and no failure and has cleared its attempt record.

Not seen: Snap Layouts on hovering maximise (milestone 43's pointer input can drive it, not yet tried); a
real thread or a warm harness across the update (milestone 13); the real product's name
(`Docket`; the test builds are `DocketE2E`, the folder rule is the same); the zip.

**The first published installer** (2026-11-23, .temp-code/plans/landed/F-windows-installer.md):

- 1.0.367 is the first release with Windows files, put there by the default pass after the Mac's
  release went live (8:20 PM CT); `releases/latest/download/latest.yml` names its installer.
- The box built master's head the same way (`release-win.ts`, the wine stand-in), and the slim
  bundle carries what Windows needs: the win32 `claude.exe`, node-pty's `win32-x64` prebuild with
  `conpty.dll` and `OpenConsole.exe`, `tc-computer.exe`, the GitHub feed config; 3,099 files.
- `bun scripts/e2e-win-install.ts --url <the release's setup.exe>` in the rig as the standard user:
  the download (10 s), the silent install (104 s), nothing under Program Files, the Start menu entry,
  `claude.exe --version`, `tc-computer.exe version` on the desktop, the app on the desktop with its
  data in `%LOCALAPPDATA%\temp-code`, its server up, its update check of the real feed clean; a
  Claude thread answered one turn, and its `computer_apps` call made the app start `tc-computer.exe`
  out of the install folder. `--installer <file>` does the same with a build of ours.
- The turn needed the account saved (`window.aliax.capture('claude-code')`) and then the app started
  again: before the restart the gateway answered "no saved account" (its process holds the account
  list main gave it at start). Whether adding an account on the Accounts page has the same gap on
  Windows was not tried.
- The update from 1.0.365 to 1.0.366 (`e2e-updater.ts --win --busy`, two copies of master's head):
  check, download, Restart to update with a bundled `claude.exe` running out of the install folder,
  the new app back in 82 s (it was six to eight minutes before the slim bundle).
- The update from 1.0.508 to 1.0.509 packed as `app.asar` (2026-12-10, `--win --busy`): both copies
  pass the release check, the silent install takes 43 s, the busy `claude.exe` runs out of
  `app.asar.unpacked` and is gone after the restart, and the new app answers 51 s after Restart. A
  fresh profile opens on the setup link's dialog, which held Ctrl+, until the driver learned to
  Skip it.
- Keep running and update when idle, 1.0.508 to 1.0.509 (2026-12-10, `--win --idle --locked`,
  plan two's G4; shots and log in .temp-code/plans/landed/G4-windows-keeper/): `keeper.set` on as
  the standard user registered `\DocketE2E keeper` (every minute), wrote the Run value and compiled
  `keep.exe`, with no admin and no prompt. The copy ended by force came back by the task 26 to 53 s
  later, the old copy and the new. With the release downloaded, the window minimized and the screen
  locked, nothing installed for 90 s, then the copy quit by itself 144 s after ready, the installer
  ran with no window while the hold stood (`installing` and the marker both there), and the new
  copy answered 170 s after, behind the lock screen, the hold lifted and the keeper still on. Off
  took the task, the Run value, the helper and the marker away. A first run found the Windows
  shutdown clearing the marker before the install was named, fixed by saying it first (update.ts).

The driver, on the box: builds 1.0.N-1 and 1.0.N as `DocketE2E` with the harness block (`--rename`
builds the old one as `TempCodeE2E` and records the folder, program, shortcuts, uninstall entries
and AUMID before and after), serves
the new one from a local feed, installs the old one silently, starts it on the desktop, checks the
frame, both themes, Alt, Ctrl+, and the key list over CDP, runs the bundled CLI, and drives the
update until the relaunched app answers. `--busy` starts the bundled `claude.exe` from the install
folder before the restart and checks the sweep ended it; `--idle` (G4) turns the keeper on, ends the copy by force
and waits for its task to start it again, then turns Update when idle on, downloads, minimizes and presses nothing,
holds the install to the two quiet minutes and to its silence, and after it checks the keeper on the new copy, ends
that by force too and turns the keeper off (`--locked` locks the screen while it waits); `--reuse` keeps the builds; `--rig-up`
uses a rig that is already up; `--build-only` stops after the builds. The guest reaches the feed
and the box reaches the guest's CDP ports through one SSH connection (`-R` and `-L`): Chromium's
debug port listens on the guest's own loopback, where QEMU's forward does not reach. Each build has
its own CDP port (9333 old, 9335 new): the installer inherits the old app's listening debug socket
and holds it while it starts the new app. Over SSH, list a standard user's desktop processes with
`Get-Process`; a CIM query of them is refused.

An installed app opens a debug port only beside `TEMP_CODE_USER_DATA` (`debugPort`, `src/main/harness.ts`;
one-docket.md "Clearing a Needs you"). The updater pass bakes both into its builds. `e2e-win-install.ts` and
`e2e-win-motion.ts` drive a real install, so they set both in the guest and name the folder the app takes on
its own; with the variable set the app is an isolated instance, which skips the `docket://` registration.
Neither has run in the rig since that change (2026-12-19).

Unit tests: `src/main/windowFrame.test.ts` (window options per platform, the data folder),
`scripts/winRelease.test.ts` (the release file list, the config, the release check),
`src/main/updateInstall.test.ts` (the child sweep, taskkill's arguments, the install on quit,
the relaunch when no quit begins, the silent run nobody pressed), `src/main/keeper.test.ts` (the Windows keeper), `src/main/server/skills/links.test.ts` (junctions, boot), `src/main/presence.test.ts` (the lock at boot),
`src/renderer/src/lib/keys.test.ts` and `keysGuard.test.ts`, `chrome/WindowControls.dom.test.tsx`,
`chrome/HostGlyph.dom.test.tsx`.
