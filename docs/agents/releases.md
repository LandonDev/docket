# Releases: the local train tags, `release:publish` ships

Two separate steps, on purpose, over one gate.

Move `stable` to master at each cutover and leave it alone between cutovers.

The repo is `LandonDev/docket`, renamed on 2026-11-25 from `LandonDev/temp-code`
(the same repo id; GitHub sends the old slug, its feed and `git` on to the new).
A release made since says `repo: docket` in its `app-update.yml`; an installed
copy that still says `temp-code` reaches the same feed through the redirect.
Every place that publishes, reads the feed or fetches `release.json` names the
new slug, and the linker takes both slugs as one
repo (src/shared/repoKey.ts).

What's New and the release notes tab take the running version's notes
from `release.json`. The update prompt can also show notes from the
feed, either plain Markdown or a Keep a Changelog section. A tab saved
for an older release shows “No release notes for this version”.

- **The gate is `bun run gate`** (scripts/gate.ts): one `STEPS` array, each
  step tagged `commit` or `publish`, and one `TIER_PATHS` map in the same
  file. `--tier commit|publish|all` picks the tier; `--since <ref>` adds
  the tiers that the paths changed since `<ref>` pull in; `--full` forces
  everything; `--only a,b` / `--skip a,b` / `--verbose` for a hand run.
  - `commit`: typecheck, the electron-vite build and, after it in the
    same lane, the bundle-size check (scripts/check-bundle-size.ts). The
    vitest row is `whenAsked`: a plain tier run skips it with a note, and
    only `--full` or `--only vitest` runs the whole suite. The whole suite
    is the building thread's job, in its own worktree, before it lands;
    the gate no longer runs it a second time on every landing. Every vitest
    run keeps its temp files in one folder, `<temp>/vt/<pid>`
    (`/dev/shm/vt-<user>/<pid>` on Linux, in memory, where it has 4 GB of room and no `TMPDIR` is
    named; scripts/lib/testRunFolder.ts), and removes it at the end; the next run
    removes one a killed run left. How to write a test: docs/release-gate.md "Writing a test". The
    `guards` row runs `GUARD_TESTS`. Since round eight it holds the walls
    a new contract method must be named at: remote/fence.test.ts,
    shared/ownCaps.test.ts and work/fence.test.ts, each red on the
    published 1.0.540, which nothing ran, and shared/manage.test.ts, which
    holds the rule for a row that names a program. A vitest row (guards, vitest) whose
    every test passed and whose only unhandled errors are vitest's own
    `[vitest-worker]: Timeout calling "<name>"` runs once more, with one line
    saying so, and the second run decides (`rerunVerdict`); any other
    unhandled error, or a failed test, fails at once.
    `publish`: renderer-soak, renderer-soak-chat, renderer-soak-typing,
    renderer-soak-scroll and renderer-soak-reconnect (the build lane, after the build, one after the
    other; Mac only), e2e-remote-fence, hub:test, ios:test, ios:test:client,
    computer:test (native/tc-computer, the computer-use service's package),
    the store proofs e2e-addons, e2e-addon-grants, e2e-skills-store and
    e2e-skills-drivers (a lane each, side by side: they share no folder,
    port or environment, docs/release-gate.md; two headless instances at
    most each, both hosts), and in the `computer` lane (Mac
    only) e2e-tc-computer, e2e-computer-bridge and e2e-computer-preview on
    TC Probe, then computer-bench (the computer task benchmark,
    `onlyAtPublish`: never when changed paths alone pulled the tier into a
    commit's hook). Each proof row runs its script entry with `--gate`
    ("Add-ons", "Skills" and "Computer use" below). A step's `capMs` is its
    hard cap, past which the gate kills it and fails it "passed its cap":
    the soaks 12 minutes, the bench 15, a proof row the 10-minute build
    wait plus three times its measured time (`proofCap`). A proof that
    boots an instance belongs in `publish`.
  - The build barrier: a run that selects `build` removes
    `<git-dir>/temp-code-gate/build.done` at its start, touches it once
    bundle-size passes and names it to every step as
    TEMP_CODE_SOAK_BUILD_DONE, so no proof reads an `out/` the build is
    rewriting (a retry at the same HEAD finds last run's valid stamp
    there). A proof waits through scripts/lib/gateBuild.ts
    `waitForGateBuild`: the done file when one is named, else HEAD's stamp
    in out/bundle-map.json, 10 minutes at most. It never builds; the soaks
    alone build a stale tree on a hand run.
  - Steps in one lane run in array order, one at a time; lanes run at
    once (typecheck and build + bundle-size together, vitest too under `--full`), with a combined status
    line on a terminal and `✓ step 12s` lines plus a per-step time table
    in a log. The first failure stops the rest; the failed step's log
    tail is printed and every step's full output is in
    `<git-dir>/temp-code-gate/logs/<step>.log`, the times in
    `last-run.json` beside it. docs/release-gate.md has the measured
    times on the Mac and the box.
  - Publish rows e2e-tc-computer, e2e-computer-bridge, e2e-computer-preview
    and computer-bench drive his screen (TC Probe, a scratch Chrome, the
    bench's desktop apps), so they run only when asked for: `--computer`,
    or an `--only` that names one (`askedSkips`). A publish's proofs, a
    commit whose paths pull the tier in, and a plain `--tier publish` leave
    them out, each "not run, ask with --computer". When the computer code
    itself changed since the release the feed served before this publish (native/tc-computer,
    src/main/server/computer, src/shared/computer: `COMPUTER_CODE`), the
    proofs mark them due (`computer-due.json` beside rows-green.json) and
    say so in one line, `proof – computer-proofs due: …`. The installed app
    on the Mac runs them the next time Away is on for Code, he has been idle
    five minutes and the screen is unlocked, and his first touch stops the
    run (src/main/server/nightProofs.ts). A red night run tells him in one
    notification; red on its release, or due over three days, is a red
    `proof ✗ computer-proofs …` row at the next publish (docs/release-gate.md
    "The computer proofs at night"). Asked for, they need the screen: the gate checks once on macOS and
    skips them if locked, asleep or unreadable; computer-swift still runs.
    Direct `--gate` runs also skip with exit 0 before work; run the skipped
    proofs by hand when unlocked (scripts/lib/macScreen.ts).
  - vitest, when asked for, runs one bounded forks pool (vitest.config.ts: four forks on
    Linux, half the cores on the Mac; the box's pids budget counts threads)
    and the gate's step writes the JSON report beside its log and reads it
    when the exit and the output disagree (`judgeReport` in scripts/gate.ts;
    docs/release-gate.md).
  - Caches: vitest keeps node_modules/.vite/vitest and SwiftPM each
    package's `.build`; the gate never cleans either. typecheck is skipped
    when no .ts/.tsx/.json (or generated Swift) file changed since the
    last green run, by a hash of that set stored in
    `<git-dir>/temp-code-gate/typecheck`; `--full` runs it anyway. A green
    run on a clean checkout leaves `record.json` beside it, and `--reuse`
    leaves out the rows it holds for the same commit.
  - The path map: a commit touching `ios/**`, scripts/gen-swift-contract.ts,
    src/shared/wireSchemas.ts, `src/shared/contract*.ts`,
    `src/main/server/remote/**`, `infra/hub/**`, the fence proof, the iOS
    runners, `native/tc-computer/**`, `src/shared/computer/**`, the computer
    generator, the add-on, skills and computer host code
    (`src/main/server/{addons,skills,computer}/**`, the store files, the
    add-on host's process and spawn, src/shared/addons.ts, skills.ts and
    `addonGrant*.ts`, museConfigDirs.ts, the app-tools bridge) or their
    proofs and helpers pulls the `publish` tier into the hook as well, so a
    contract change still cannot land stale Swift. The drivers stay out:
    nearly every commit touches them.

1. **Every green commit tags locally.** A post-commit hook on master
   (.githooks/, wired via core.hooksPath) runs `bun scripts/release.ts`
   after every commit: it gates on a clean tree + `gate --tier commit
   --since release-N` (the commits since the last release decide whether
   the `publish` tier joins), bumps release.json to N and package.json to
   `1.0.N`, commits both, and tags `release-N`, using your commit subject
   as the release notes. The release commit's subject is "release: vN — "
   and the notes' first 100 characters; the notes go whole in its body
   (releaseCheck.ts `releaseMessage`): Claude Code puts the last five
   subjects into every new thread's first request. That is bookkeeping: no user sees it, with one
   exception: right after the tag release.ts packs the gate's `out/` as a
   code-only update (`bun scripts/code-pack.ts`) and the host on that
   machine offers it to the owner's linked Mac app, staged there until he
   restarts ([code-only-updates.md](code-only-updates.md)). With nothing
   new since `release-N` (HEAD is the tagged commit, or only release
   bookkeeping follows it; scripts/releaseCheck.ts) it prints "nothing to
   release since release-N" and exits 0 with no bump, commit or tag.
   - If the hook skipped (tree was dirty at commit time, or the gate was
     red), the next green commit releases everything since; you can also
     run `bun scripts/release.ts "notes"` yourself (`--full` to run the
     typecheck the hash would skip). `--notes-file <path>` in the notes'
     place reads them from a file: the batch's release step and the
     Publish button pass theirs that way, since Linux refuses one argv or
     environment string over 128 KiB (a batch of forty landings once failed
     with `spawn E2BIG`).
   - A batch's release runs no second gate. Its gate step (`batch_gate`'s
     too) runs with `--since release-N`, so the publish tier's rows join
     there, and leaves a record in the app's own checkout; the release takes
     that record and packs that checkout's `out/`
     ([release-gate.md](../release-gate.md) "A release takes its gate's
     result"). The hook, a hand run and `--full` run the whole gate, and so
     does a release whose record does not stand.
   - The pack never fails the release and builds nothing: it refuses an
     `out/` that is not the gated commit's clean build and says why in one
     line (`code-only update: not packed: …`). Its lines come before
     release.ts's last one, which batch.ts reads.
   - Then one line says what the release takes to reach him: "release-N: a
     quick update for the Mac on 1.0.M (Restart to update)" or "release-N: needs a
     full release (Publish): <file> changed", held to the newest published
     release's base, and "the box runs 1.0.M: Update it for the host half"
     when the box is behind and the host's code changed
     ([code-only-updates.md](code-only-updates.md) "What a release takes to
     reach him"). Words only: nothing presses Publish or the box's Update.
   - Worker log: /tmp/temp-code-auto-release.log, with the per-step times.
   - Never commit with a broken typecheck "to fix later" — that blocks the
     train.
   - Commit messages carry no `Co-Authored-By` or other AI attribution
     trailers: GitHub renders them as a second contributor on every commit.
     `.claude/settings.json` turns the trailer off; do not add one by hand.
2. **`bun run release:publish` publishes HEAD's 1.0.N** (scripts/
   release-publish.sh): the fast path, about five minutes on the Mac. A
   clean tree on master (origin's as last fetched, or this checkout's own:
   "A publish from a clean tree" below; a tree with any changed or untracked
   file is refused with the files named and what to do); master pushed when
   origin does not hold the commit yet, the `v1.0.N` tag pushed, and a draft
   release opened first (its notes are the commit subjects since the last
   `v1.0.*` tag, newest first, cut at whole lines to 100,000 characters
   with "… and N more commits since vPREV" last: scripts/lib/release-notes.sh,
   since GitHub refuses a body over 125,000); then the electron-vite build.
   The publish tier of the gate does NOT stand in the way: it runs after
   the feed serves the release (`gate --tier publish --after-release
   vPREV`), only the rows whose paths changed since the last published
   v1.0.N (or since the row's own last pass, `rows-green.json`). vPREV is
   the version the feed served before this publish, read just before the
   release leaves draft (`proofs_base`, scripts/lib/release-baseline.sh):
   a publish that pushed its tag and failed before the feed changed is no
   baseline, so the computer code's due line counts from the release he
   has. The read is bounded (20 s) so a stalled request never holds the
   promotion; with the feed unread, or no tag here for its version, the
   baseline is unknown: every row runs, and the computer proofs' line says
   the baseline is unknown instead of counting from a tag a failed publish
   may have left. Each red
   row once more alone; `proof ✗ <row> <note>, log <path>` names a red row
   and `proof ✓ <row> passed on the second try` a flake, and neither fails
   or deletes the release (the script exits 0). `--gated` (or
   `TEMP_CODE_GATED=1`) brings back the old way: the whole tier beside the
   build, a red gate stopping the upload and deleting the draft.
   `GATE_SKIP=1` runs no gate and no proofs, to retry a failed upload.
   Before the build, the `install` phase runs `bun install --frozen-lockfile`
   unless the SHA-256 of `bun.lock` matches `node_modules/.tc-installed-lock`, written only
   after a successful install, then adds what a fresh tree still lacks
   (`install_publish_extras`, "A publish from a clean tree" below). ONE electron-builder call (`--mac zip`, the `sign` phase)
   packs, signs with the Developer ID Application identity in the login
   Keychain and zips, writing `Contents/Resources/app-update.yml` (the
   feed config electron-updater reads; electron-builder writes it only in
   a pack whose targets include zip or dmg, so a `--dir` pack plus a
   `--prepackaged` zip ships an app that fails every update check with
   ENOENT, as 1.0.278 did), latest-mac.yml and the blockmap; and the box's
   `temp-code-out-1.0.N.tar.gz` + `.sha256` (scripts/release-pack-out.sh:
   the same `out/`, package.json with `tempcodeBuild.sha`, release.json,
   bun.lock, scripts/box, scripts/app-mcp-bridge.mjs, a build-manifest.json) is packed from `out/` the
   moment the build is done and uploaded to the draft while the app is
   still being signed. The zip, its blockmap, latest-mac.yml and the installers from nothing
   (`install.sh` stamped with the signing team in place of `@DOCKET_TEAM@`, and `install.ps1`;
   scripts/install/, docs/agents/pc-setup.md "From nothing") go up to
   the draft, the zip last and on a slow network only its changed blocks ("The zip, in blocks" below), while the zip is checked the way Squirrel's ShipIt will
   (the `check` phase: against every installed copy of the app on this Mac,
   "The ShipIt check and the installed app" below; scripts/sqrlcheck.swift compiled once per version
   into ~/Library/Caches/temp-code-release) and refused
   without an app-update.yml naming github LandonDev/docket; a bundle
   that still lacks the file sets that feed itself (update.ts
   `applyFeedFallback`, `feedFallback` in updateInstall.ts). Then the draft
   goes live and the feed is read once a second until it names the
   version. One line per phase with its duration (`phase › build`,
   `phase ✓ build 1m11s`, `phase ✗ sign 12s`, `phase – gate after the
   release`, `phase ✓ total 4m12s 1.0.N`, then `phase › proofs` and its
   `proof` lines; the parser is src/shared/releasePhases.ts; the phases are
   install, gate, build, sign, pack, check, upload, feed, then windows and
   proofs after the total line). The
   total line is the moment the release is live: the app that ran the
   script fetches the update there, and a batch's publish step passes there,
   not when the proofs end. Restarting to update ends the proofs the app's
   own Publisher is running; their logs so far stay under
   `<git-dir>/temp-code-gate`. Not notarized by default: Squirrel
   validates an update against the installed app's designated requirement,
   so the signature is what makes updates install, and Gatekeeper reads a
   notarization ticket only on a quarantined (browser-downloaded) bundle.
   `--notarize` (or `TEMP_CODE_NOTARIZE=1`) notarizes through the `aliax`
   notarytool Keychain profile, checked only then; `--dmg` (or
   `TEMP_CODE_DMG=1`) builds and uploads the dmg too, for a fresh install;
   both for a release someone else will download. `--dry-run` runs every
   local phase with its timing on any commit and pushes, releases and
   uploads nothing (it reads the installed app as a real publish does, and
   changes nothing of it); `--pack-only [dir]` is the tarball alone. The Windows
   files are built from the same `out/` beside the Mac's sign and upload, in
   `dist/win`, and say nothing until the total line; after it, before the
   proofs, the `windows` phase says how adding them to the live
   release went (scripts/release-publish-win.sh, scripts/release-win.ts): the
   unsigned installer with its blockmap, the zip, then `latest.yml`, read
   back. They go up as soon as the release is live. It is on by default and never fails or holds back the Mac's
   release: a failure is `phase ✗ windows` and one `proof ✗ windows <why>,
   log <path>` line, the exit stays 0, and the app shows it as it shows a red
   proof. `--no-win` (or `TEMP_CODE_WIN=0`) leaves it out;
   `TEMP_CODE_WIN_BESIDE=0` builds them after the total line instead. A Mac with no
   `cargo-xwin` runs none of it and prints one line, `phase – windows left
   to the box: no cargo-xwin on this Mac`: the batch's publish step reads
   that as files still owed and builds them on the box at once ("Each half
   apart" below). A batch's publish from the box leaves them to the box from the start. The same script
   run at a release's tag adds the files to it later
   ([windows-build.md](windows-build.md) "The release"). It refuses a
   version the feed already serves. Apple silicon only; Intel is out of
   scope for now. The box's `box-update v1.0.N` lays that tarball in
   instead of building (docs/box.md "Build once"). docs/release-gate.md
   has the phase times.

3. **Both are buttons in the app too, still pressed by the user** (Settings →
   the box's page: Update…; Settings → Publish: New release;
   src/main/server/hostJobs.ts, src/shared/contract-host.ts,
   src/renderer/src/surfaces/settings/computers/ComputerPage.tsx and PublishPage.tsx).
   Publish… on New release runs `bun scripts/release.ts
   --notes-file <tmp>` (the notes in a file under the tmp dir, named by
   `TC_RELEASE_NOTES_FILE` and removed when the script closes; a peer's
   publish with the train off carries no notes) through the login shell in the
   checkout the `release.checkout` setting names (default
   ~/IdeaProjects/temp-code, the field beside the button), then `bun run
   release:publish` in a clean tree of the commit that cut left, never in
   that checkout ("A publish from a clean tree" below). The notes are
   prefilled from the commit subjects since the last `v1.0.*` tag; it refuses
   changed tracked files, a branch other than master (the cut commits to that
   checkout's master) and a version the feed already
   serves before starting, and the scripts' own refusals come through as the
   log's last lines. The log folds open under its row (last 40 lines,
   following, Stop kills the scripts' process group; one line once it passed). When the script
   exits green the Publisher adds the `update` phase itself: the installed
   app it runs in fetches the version the total line names (`selfUpdate`)
   and the log ends `phase ✓ update 31s` once "Restart to update" is there,
   `phase – update skipped (current)` on a dev instance or an old version.
   `host.publish*` is local-only: no key ever reaches it. "Deploy master…" on a
   box's Deploy row is `host.deploy` (admin, over the box's link) and the root-owned
   trigger of docs/box.md "Deploy from the app"; its confirm names the
   versions ("v1.0.270 → v1.0.273, 3 releases").

The batch publish peer modules are `remote/peerPublish.ts` (box) and
`remote/macPublish.ts` (Mac), with the `publish` offer and `publish.start` /
`publish.stop` contract in `src/shared/contract-publish.ts`. The box has
already cut and pushed the release: the Mac asks its Keychain for a signing
identity, refuses any branch but master (`RELEASE_BRANCH`: the tree runs that
commit's own release script with this Mac's signing identity and GitHub
sign-in, so no other branch's code is ever fetched to be built here), fetches
it by its exact ref into the release checkout's repository
(`+refs/heads/master:refs/remotes/origin/master`, no tags), holds the
requested SHA to that branch and its package.json to the requested `1.0.N`,
then calls `Publisher.publish(notes, { train: false, at })`. The Publisher
refuses a version the feed already serves or has passed, and refuses outright
when the feed cannot be read (`FEED_UNREAD`): the SHA may be any release on
master, an old one too, and an older release published now would take Latest
from a later one. release-publish.sh holds the same rule for a by-hand run
(the feed must name a version older than HEAD's, or nothing is published). That
mode runs only `bun run release:publish`, in a clean tree of that commit; the
checkout's own branch and files are never pulled or moved and decide nothing,
so it may be behind or hold files of his. The button still cuts then publishes. Progress
streams over `peer.progress`, the call returns the exit and a one-line
outcome ("Published 1.0.N in 4m12s"), and Stop kills the Publisher's
process group. Only a saved host whose caller id matches the link may ask.
Each Mac sends `hasReleaseCheckout` and `canSign` on `peer.register`
("Which Mac can sign" below). The box honors a
linked “Releases run on” Mac first. Otherwise it tries the thread's Mac,
the giver's Mac and the default Mac, skipping publishers that reported no
checkout or no signing identity. Older Macs stay eligible. Before Git runs, the Mac checks again
for a `.git` file or directory. If missing, it names the Mac and folder in
the refusal. A dropped link fails the call. The batch engine
(batch.ts) drives it as the `publish` step; `batch.stopStep` stops it. When
the master thread lives on the Mac the same engine runs there: the publish
step is `LocalPublish` (macPublish.ts, the same `run` with no link) and the
deploy step reaches the box as `host.deploy` + `host.log` over the Mac's
link (`remote/peerDeploy.ts`, which re-asks the log when the link comes
back after the box restarted into the new build). A green publish, or a
green deploy of a v1.0.N, is announced (src/main/server/releaseAnnounce.ts):
the box pushes `release-available { version }` down every registered Mac's
socket and the Mac's updater fetches it; on the Mac the announcer is the
local updater itself, and it also tells the box over each link it holds
(`release.announce { version }`, admin, bound to the computer's registered
socket), which pushes `release-available` to every host registered there.
So a Mac's own publish reaches his other Macs and the PCs that second; the
publishing Mac hears its own word back and its updater ignores it.

**What the app carries of node_modules is `dependencies` alone**, with their own dependencies.
That means the packages out/main and out/preload load at run time: those they `require`, plus
those main reads a file of by path (the Agent SDK's CLI and manifest, vtsls, node-pty's prebuilds).
Everything else is a devDependency: whatever the renderer, the Work service and the hosted pages
use, plus aliax-core, @muse-code/sdk and work-kit, which main compiles in. A package main starts
to import is a devDependency, which electron-vite compiles into out/, unless it must stay a file
on disk (a native addon, a program it spawns, a file it reads). Each package in `dependencies` is
copied in and signed file by file: 425 packages of renderer libraries made 34,414 of 1.0.363's
36,468 files. scripts/shippedDeps.test.ts holds the rule from the source, holds it from a built
out/ when there is one, and keeps the count of files copied from node_modules under its budget;
electron-builder.yml trims sources, docs and other platforms' binaries inside what ships. The
numbers are in docs/release-gate.md "The publish, phase by phase".

Never build into or swap /Applications/Docket.app (TempCode.app before the
rename, docs/agents/name-and-icon.md) yourself: the installed
app replaces itself from the feed, and only from the feed.

## A publish from a clean tree

His words, 2026-12-21: "Now that the mini is getting setup to release the macbook is going offline now get
everything done without it". The app's Publish had failed on every release since 1.0.539, and a master had published
540 to 543 by hand. It ran `release:publish` in the person's own checkout, and the script refuses a dirty tree. Every
checkout of this repo, on every one of his computers, holds untracked files that stay: `PROJECT.md` (the log every
thread adds to), editor locks, other threads' worktrees. Hiding them from git would be wrong: electron-builder's
`files` is a deny-list, so a file at the root is packed into the app. That checkout may also be far behind (the
mini's was 134 commits behind).

So the app never publishes from a person's checkout. It makes a tree for the run and removes it after
(src/main/server/releaseTree.ts `ReleaseTrees`), on the Mac that publishes (hostJobs.ts `Publisher`) and on the box
for the Windows files (publishWin.ts):

- **What it is**: `git worktree add --detach` at the release's whole commit id, off the checkout's repository,
  in `<the app's trees>/publish/publish-1.0.N` (`windows-1.0.N` on the box; `treesRootOf`, under the home folder, no
  space in the path). Nothing is cloned or downloaded. The checkout's files, branch and index are not touched, and
  nothing of it but committed objects can reach the tree. The tree is read back before use: at that commit, with
  `git status --porcelain --untracked-files=all` empty.
- **Which commit**: a peer's publish names it (`publish.start`'s SHA, held to origin's branch as the Mac fetched
  it, above). The button's is the checkout's HEAD after its cut. The Windows build's is the `v1.0.N` tag's, fetched
  by its exact ref (`+refs/tags/v1.0.N:refs/tags/v1.0.N`, never `--tags`: a whole tag fetch on the box is refused
  by one old tag that moved, v1.0.348) and held to the release's commit. The Publisher also fetches the tag of the
  version the feed serves, by its exact ref, since the notes and the proofs count from it and a checkout that is
  behind may not hold it.
- **One at a time, and the disk**: a tree with its install, `out/` and `dist/` is 5 to 6 GB, and twelve old ones
  once filled a Mac (ENOSPC in the Windows pack, 2026-11-24). One `ReleaseTrees` per host holds one tree; a second
  is refused. Before a tree is made, every tree an earlier run left in that folder is removed (names of the two
  shapes above only), and the disk is asked: under 15 GB free for a Mac's publish (`TREE_MIN_FREE_BYTES`), or 10 GB
  for the box's Windows build (`WIN_MIN_FREE_BYTES`), the run is refused in plain words, with nothing made. The
  tree is removed when the run ends, passed, failed or stopped, before the job says done. A tree left by a quit is
  removed at the app's next start (`Publisher.sweepTrees`) and before the next tree.
- **What a fresh tree lacks** (scripts/lib/release-install.sh `install_publish_extras`, inside the `install`
  phase): `bun install` runs no postinstall, so `node_modules/electron` has no `dist/` and no `path.txt`, and
  `infra/hub` has a lockfile of its own. Only the proofs after the release use them (the soaks start Electron,
  `hub:test` runs in infra/hub); the app that ships holds neither, since electron-builder packs its own download of
  Electron, checked against its checksums. Each is installed in the tree: Electron by its own
  `bun node_modules/electron/install.js`, which checks the download against the checksums the package carries
  (pinned by bun.lock), the hub's by `bun install --frozen-lockfile` in infra/hub. Nothing is copied from the
  person's checkout, though that would be quicker: a copy could be held to a version file and no more. On the Mac
  mini both took seconds. A failure is one `install:` line saying which proofs will be red, never a failed publish.
- **What outlives the tree**: the gate keeps its state in `<git-dir>/temp-code-gate`, and a tree's own git dir
  goes with the tree. So the app names the folder that lasts, the release checkout's own git dir, in
  `TEMP_CODE_GATE_DIR` (scripts/lib/gateDir.ts `gateStateDir`; gate.ts, the computer bench, release-publish.sh's
  `proofs.log` and release-publish-win.sh's `windows.log` all read it; the box's Windows build is given the project
  checkout's). `rows-green.json` (a red row runs again at the next publish), `computer-due.json` (what the night
  owes), each row's log and every path a `proof ✗ … log <path>` line names are there after the tree is gone, in
  the same place as when the publish ran in the checkout. A thread's own worktree is told nothing and keeps its own.
- **The night's computer proofs** (src/main/server/nightProofs.ts, docs/release-gate.md "The computer proofs at
  night") used to need the release checkout clean at the due commit. That checkout is no longer moved, so they make
  a tree of their own at the due commit (`night-1.0.N`, the same `ReleaseTrees`), prepare it (packages, Electron's
  own files, the build the proofs read: `NIGHT_PREP`) and remove it after. It is the one tree that gives way: a
  publish that needs the slot stops that run (`yields`), and the rows stay due.
- **master in a detached tree**: release-publish.sh takes a HEAD that origin's master holds, as last fetched, and
  then pushes only the `v1.0.N` tag: the commit is on origin already, and the checkout's own master, which may hold
  commits of his that are not this release's, is not pushed. A HEAD only this checkout's master holds (the train's
  own publish, the button's cut) pushes master first, as before.
- **By hand** nothing changes in a clean tree: `bun run release:publish`. In a dirty one the script names the
  files and prints the two commands that make a clean tree at the commit beside the checkout.
- **Stop** kills the running script's process group; pressed while the tree is being made, no script starts.
  Either way the tree is removed and the log ends `== stopped (SIGTERM)`.

### The ShipIt check and the installed app

Squirrel's ShipIt holds an update to the designated requirement of the app already installed. So the `check` phase
holds the new zip to every installed copy on the publishing Mac (scripts/lib/release-shipit.sh `installed_apps`):
the bundle the app that started the publish runs from (`TEMP_CODE_INSTALLED_APP`, set by the Publisher from
`installedAppOf`: the outermost `.app` of its own executable, none on a dev run), then `Docket.app` and, from before
the rename, `TempCode.app` in `/Applications` and in `~/Applications`. The Mac mini's app is in `~/Applications`; the
check once looked in `/Applications` alone, found nothing, and compared the new app with itself. Each copy found is
one `check: against the installed app at <path>` line; a zip that fails any of them is refused there
("REFUSING TO PUBLISH …"), before the draft is promoted, with the copy named. With no installed copy at all the line
says the check against one is SKIPPED and the zip is held to the app it was made from, which proves the zip whole
and nothing about an install. The checker's own input is closed, so it cannot read the list of copies. Without a
Swift toolchain the same question goes through codesign (`shipit_holds`:
the installed app's requirement from `codesign -d -r-`, then `--verify --deep --strict -R`). A dry run makes the
same reads.

### Which Mac can sign

`canSign` (remote/macPublish.ts) is what `security find-identity -v -p codesigning` lists for a "Developer ID
Application" identity when it is asked: names only, no key read. It was asked once per process and kept, and a
question that failed counted as "may sign", so the mini said it could sign with no certificate, a publish fell to it
and failed. Now:

- a running Mac asks at its start and every 5 minutes (`SigningWatch`; `canSign` is asynchronous, so a slow
  Keychain holds nothing up and the question is never asked in line) and registers again on every link when the
  answer changed, so a certificate added tonight puts that Mac into the choice within minutes, with no restart.
  What `peer.register` says is the watch's latest answer, kept before the registration starts; one made in the
  seconds before the first answer says nothing, as an older Mac does, and that first answer registers again. A
  question that fails is `false`: a Mac whose identities cannot be listed is never chosen;
- the Mac asks afresh before each publish and refuses at once, before any git, in words the
  box reads (`noSigningIdentity`, shared/contract-publish.ts). It tells its own watch (`SigningWatch.said`), so a
  read that failed only that once does not keep the Mac out: the next look that finds the identity registers again. The box then marks that Mac as unable
  (peerCalls.ts `cannotSign`) and throws `MacCannotSign`; the step logs it and chooses again: another Mac that can
  publish, or the wait for one. The same Mac saying so twice in one run is a failure.

Nothing here reads a key, changes a Keychain or sets up signing: which Mac holds the certificate stays his.

## A publish that checks before it says failed

A batch's publish step (src/main/server/batch.ts, `publishAct` and the methods after it) holds the feed to be the
truth of a release. In two weeks of December 2026, 4 of 13 publishes reported failed had shipped, 11 failures were
the signing Mac offline or the step falling to a Mac with no checkout and no signing identity ("spawn /bin/zsh
ENOENT"), and two masters published at once twice. Each false failure made a master run the whole end again.

- **The feed** (src/shared/releaseFeed.ts `releaseState`): the version `releases/latest/download/latest-mac.yml`
  serves, and each half of the release apart: the Mac's (`latest-mac.yml` of the release and the zip it names, at
  its size) and the Windows (`latest.yml` and the installer). A half whose feed file is there and does not match the
  file it names is `broken`, never live, with what differs (`windowsWhy`). A draft's files answer 404, so a draft reads absent; a
  5xx or no network reads unknown, never absent or live. `shipped` is the Mac half live with the feed naming this
  version or a later one.
- **Before any Mac is asked**, the step reads the feed: already shipped, it passes at once ("v1.0.N was already live
  when the publish was asked for", the halves named); a later release live, it is skipped with why, since
  publishing the older one would take Latest from it (2026-11-23).
- **Before it says failed**, it reads the feed again (`feedAfterFailure`): now and a minute later (`FEED_REREAD_MS`),
  and while the release's own files are public and only the feed lags, five times more. Shipped, the step passes and
  says the Mac's failure and what the feed serves; not, the failure stands with what was found.
- **A Mac that dropped off the link mid-publish** (`MacWentOffline`), or that answered "a publish is already
  running", may still be making the release: it is asked nothing more, and no other Mac is asked (`followFeed`). The
  feed is read each minute until the release is out (passed), a later one is (skipped), or the publish's own deadline
  passes (`PUBLISH_DEADLINE_MS`, 90 min from the ask, the one the Mac's run is held to; failed, with what the feed
  serves). The step's line: "the Mac's run goes on; reading the feed each minute, N min left". Each run is asked of
  the Mac `resolveMac` chose for it alone (`PublishLike.start`'s `mac`).
- **A restart during the publish**: the process that asked the Mac is gone, and the step found running at boot reads
  the feed each minute until the publish's deadline, counted from the ask (`publishLostAtBoot`, `publishAsked`):
  live, passed and the master told that the steps after it did not run; a later release live, skipped; neither by the
  deadline, failed as before, with what the feed serves.
- **"A publish of v1.0.N is already running"**: the Mac names the version it runs (`alreadyRunning`,
  shared/contract-publish.ts; `readAlreadyRunning` reads it). This step's own version, or none named, is followed on
  the feed as above. An earlier version: the same Mac is asked again when that run ends, to the deadline. A later
  version: this step is skipped, since that release holds everything this one has.
- **Only a Mac that can publish** (several-computers.md, `canPublish`): with none linked, `resolveMac` throws
  `PublishWaits` and the step WAITS, its line "waiting for MacBook Pro: it is not linked" and its time counted from
  the wait's start, kept across a restart (`publishWait`). It looks again when any computer registers
  (`PublishLike.onMacs`) and every 15 s, and reads the feed every 5 minutes, since another computer may have
  published meanwhile. Stop ends the wait. Which Mac signs stays his ("Releases run on"): nothing here changes a
  setting, sets up signing or reads a key.
- **One publish at a time on a host** (src/main/server/publishLock.ts): a second master publishing the same version
  joins the first (its line "v1.0.N, with the publish "…" started") and reports that result; another version waits
  until every publish ahead of it is gone, then reads the feed first. A publish held before it ran (its master gone)
  settles `retry`, and those that joined it take the lock again rather than fail. One still waiting for its Mac ends,
  skipped, when a later version is in line behind it. A publish whose Mac half is live frees the line (`free`): its
  own step may wait up to an hour more for the Windows files, and the next version's publish does not wait with it;
  one of the same version still joins it and takes its whole result. The lock is in memory: a restart empties it, and each step
  found running then reads the feed by itself.
- **Each half apart, and done only with both looked at**: the Mac half going live is said, counted and announced at
  once (his Macs fetch it then), and the step's line reads "v1.0.N is live for the Mac; its Windows files next". The
  step ends only when the Windows files' fate is known (`windowsBeforeDone`), so nothing after it starts first. The box
  makes them itself, beside the Mac's publish from the moment it asks a Mac, and adds them once the Mac half is live
  (windows-build.md "The release", `startAhead`); the Mac is told to leave them out (`leaveWindows`). A deploy
  written next to the publish runs beside it (master-threads.md, "side by side"): its restart waits for the step, so
  the box is not restarted under the making of those files (up to the drain's ceiling; a pass cut there leaves a claim
  the next one takes over, and the files are made again from the tag, once). Stop before the Mac half is live ends that
  pass and frees its claim; after, it ends the step's wait and the files still go on. A Mac that cannot be told makes
  its own: its Windows pass is heard out through its phase
  line, which comes before the proofs (the step never waits for those): passed or failed, the release is read; "left
  to the box" (no cargo-xwin), the box builds at once; `--no-win`, nothing is owed. Where no line came (the link
  dropped, the release was found live by the feed, a restart), the Mac's pass is given `WIN_GRACE_MS` (12 min) from
  when the Mac half went live. Missing after that, the box builds the files from the release's tag (windows-build.md
  "When the Mac's pass fails"), unless another pass owns them by then: it waits for that one ("One pass owns the
  Windows files" there). Files that are there and do not match are replaced at once, with no such wait, and the step's
  line says so. The step then passes as "v1.0.N published in 6m02s; Windows files live", "…; Windows files added from
  this host in 4m10s" (or "replaced"), "…; Windows files NOT on it" or "…; Windows files on it do NOT match", and the
  master hears all but the first in a sentence. Where this host can build them, a red `windows` line from the Mac's
  pass is told in that sentence alone, not as a red proof. The Windows half never fails the step. Stop during that wait ends the wait, not the release: the step
  passes on the Mac half and the files are still looked after. `winOwed` keeps the debt, and its count of builds cut
  short, across a restart: a step found running then reads the feed and takes up the same wait. "Live" in the engine's every-minute reads means the
  feed file names this version and the file it names is there at its size; before the step calls the Windows files live
  it reads the installer whole and holds it to the feed's sha512 (`verifyWindows`).
- `bun run release:publish` asked for a version that is already published and served by the feed says so and
  exits 0 at once, building nothing; a draft, or a release the feed does not serve, is still refused.
- Proofs: src/shared/releaseFeed.test.ts, batch.test.ts "a publish that checks before it says failed", publishLock,
  publishWin, releaseTree (the tree on a real repository: his untracked files stay out and stay put), hostJobs
  (the cut in the checkout, the publish in the tree, each failure), macPublish, peerPublish and macChoice tests, scripts/releaseUpload.test.ts against a stand-in for GitHub on
  loopback (a 408 on the installer then success; the feed file last; the Mac's pass adding the files mid-build), and
  releasePublish.test.ts running release-publish.sh against a fake gh. No real release is read or touched by them.

## The zip, in blocks

About nine tenths of a release's zip is the release before it, byte for byte: Electron, the Claude binary and most of
node_modules. Over 26 pairs of releases (1.0.420 to 1.0.567) 28 to 37 MB of 255 to 316 MB had changed. A Mac on a
slow network used to send all of it, 440 s for 1.0.568. Now, on a batch's publish, it sends what changed
(scripts/release-relay.ts):

1. The box's `publish.start` says `relay: true`; the Mac's app gives the script `TEMP_CODE_RELAY=1`. An older app on
   either side leaves it out, and the zip goes up whole.
2. After the sign, the Mac reads the last release's blockmap and compares it with the new one. It sends
   `<zip>.blocks` to the draft: one line of JSON (the runs to copy, the zip's size, sha256 and sha512), then the
   changed bytes. Its output says `relay › 1.0.N from 1.0.M` (`readRelayAsk`).
3. The box's publish step reads that line and runs the release commit's own release-relay.ts `build` in a scratch
   folder, as the app's user with its own GitHub sign-in (src/main/server/publishRelay.ts). It fetches the last zip
   while the blocks travel, builds the new zip, holds it to both hashes and uploads it as `<zip>.relayed`.
4. The Mac takes that copy only when GitHub's sha256 and size of it are the signed zip's, and then gives it the zip's name.
   Nobody else ever writes that name, so two uploads never meet.

Nothing opens a link between the two, no key or token moves, and the Mac asks nothing of the box but that line.

- **Whole instead.** With no box behind the publish (his own Publish button, a batch on the Mac), no last blockmap,
  over half the zip changed, or a network that would save less than the box's own 45 s (`BUILD_MS`; about 6 MB/s and
  up), nothing is sent and `gh` uploads the zip as before. The network's rate is that of the box tarball, uploaded
  minutes earlier in the same run.
- **A box that fails or is silent.** The whole upload starts the moment the blocks are up, while the box works, and is
  stopped only once the box's copy is proved. So a bad case costs the blocks' own time, about a tenth of a whole
  upload. A box that cannot build removes the blocks, which tells the Mac.
- **Nothing stays.** The Mac removes both working files when it is done. The box looks for the blocks before its upload
  and after it, and removes its copy if they are gone. Right before the draft goes live, `settle` removes
  both again, by those two names alone, and holds the zip to GitHub's sha256, whichever way it went up; a mismatch
  refuses the publish. The Windows files' claim (scripts/lib/releaseClaim.ts) is on the same draft and stays: neither
  pass touches the other's files.
- **Stopped.** The box's build lives as its Windows files do (batch.ts `startRelay`, `dropRelay`): his Stop, a failed
  publish or one that goes back to waiting for a Mac ends it, and it takes its copy and the blocks off the draft on
  the way out. A Mac that only dropped off the link publishes on, so the box builds on too, until the feed serves the
  release. A restart waits until it is over (`heldSteps`), its clean-up included. On the Mac, a stop while the script
  waits for the upload now deletes the draft; before, the script left with 0 there and the draft stayed.
  electron-updater reads only the file latest-mac.yml names.
- **Off:** `export TEMP_CODE_RELAY=0` in the publishing Mac's shell profile.

Measured 2026-12-24, 1.0.568 against 1.0.567 to a draft in a scratch repo: 29.1 MB sent of 316.3,
in 92.5, 105.7 and 111.3 s at about 0.5 MB/s, GitHub's sha256 the published zip's each time; the whole zip on the
same network took 485 s, and 543 s with the blocks sent first and no box listening. No publish has run it yet.
Not taken: Electron's language files (11.8 MB of the zip) could go, but they are among the bytes no longer sent; and
the box tarball (56 MB) still goes up whole from the Mac during the sign: the Mac's release does not wait for it, but
the box's Windows build does, since it is made from it. Proofs:
scripts/releaseRelay.test.ts (against the stand-in for GitHub), publishRelay, batch, hostJobs, releasePhases and
releasePublish tests.

## The keeper and an update

A Mac with "Open at login and keep running" on (src/main/keeper.ts, several-computers.md "Keep Docket running") has a
login agent that reopens Docket while its marker stands, and an update quits the app with the marker standing. So
"Restart to update" and a quit that installs a ready release write `<userData>/keeper/installing` first; the agent
does nothing while that file is under 10 minutes old, ShipIt swaps the bundle and relaunches it, and the relaunched
app lifts the hold. A ShipIt that never relaunches is covered once the hold runs out. `restartIntoCode` keeps the
marker and writes no hold: its `app.relaunch` takes the app back within seconds and the agent finds it running.

`bun run script:e2e-updater --keeper` proves it on a Mac: it turns the e2e copy's keeper on (its agent is
`dev.landon.tempcode.e2e.keeper`, booted out and deleted at the start and end of every run), checks the hold at the
restart, one copy after the relaunch past the agent's interval, a killed copy reopened by the agent, off unloading
it, and a plain quit staying quit.
Its Squirrel state lives in `~/Library/Caches/dev.landon.tempcode.e2e.ShipIt`.

## Update when idle, and from another computer

Lane D2 of plan one (src/main/updateTrigger.ts, src/main/server/updateIdle.ts, contract-hostUpdate.ts). A release
reaches a computer nobody sits at without his click, three ways:

- **When idle.** With "Update when idle" on (`updates.idle` in that computer's store, `updates.idle.get` and
  `updates.idle.set`; on by default for an `own` computer joined by setup link, off on the giver and everywhere else
  until he turns it on), a downloaded release or a staged quick update installs once nothing has run there for two
  minutes (`IDLE_INSTALL_MS`): no thread running or waiting for a slot, no Mac-bridge call asking, held or running, no
  computer-use session, no publish (its Windows upload and its proofs run on after the release this app downloads,
  and the restart would end them), and, while he is at the computer, no Docket window in front. `IdleClock` starts its two
  minutes again at anything that runs; the engine reads it on the host's 15 s admission read. The rule is pure and
  knows no platform: a Mac installs through Squirrel, a PC through its installer, run silent (`installerRun`,
windows-build.md "Update").
- **Told.** A release the Publish button or the box tells it of is fetched at once, as before (`selfUpdate`); with
  the setting on it then installs at the next idle moment.
- **On another of his computers' word.** `host.update {when: 'now' | 'idle'}` and `host.restart`, rows `update` and
  `restart` of the manage table (shared/manage.ts; a managed computer takes them from the giver's window and his
  phone). `planHostUpdate` decides: what waits installs now, or at the next idle moment even with the setting off;
  with nothing downloaded the feed's newest is fetched first, then installed as asked; nothing newer answers
  `current`; a dev build or a headless host `unavailable`. A want (K3) is answered the same way. `host.restart` starts
  Docket again, and with an update waiting that is its install.

An install nobody pressed goes down the quit path without the window's question (update.ts `quitNow`): every window
writes its layout, and threads mid-turn resume after the boot (`resume_after_boot`), as at any restart. The confirm on
the pressing window says how many pause ("2 running threads pause about a minute.").

**What another computer sees.** The updater's state rides the `docket` host fact (`DocketFact.update`: downloading,
waiting, installing, failed with the updater's words, from `docketUpdateOf`; `whenIdle` is the setting, absent where
the computer cannot update itself), sent the moment it moves (`HostFactsCollector.docketMoved`). A Mac's or a PC's
version row says "Ready to install 1.0.N", "Downloading 1.0.N…", "Installing 1.0.N…" or, in red, why the last install
failed, and its Update… sends `host.update {when: 'now'}` (computers/update.ts `useComputerUpdate`). A computer from before D2 has no `whenIdle` and keeps the deploy path.

**Proof.** `updateTrigger.test.ts` (the idle rule as a table, `planHostUpdate`, `docketUpdateOf`),
`server/updateIdle.test.ts`, `server/hostFacts.test.ts`, `IdleUpdateRow.dom.test.tsx`, `Updates.dom.test.tsx`, and on
a Mac `bun run script:e2e-updater --told` (host.update with nothing downloaded: fetched, installed, no click) and
`--idle` (the setting on, the window minimized: still the old version 90 s after the download, then installed by
itself). On Windows the same in the rig: `bun scripts/e2e-updater.ts --win --idle` (windows-build.md "Proof").

## Update all

Lane K3 of plan two (src/shared/fleetWant.ts, src/main/server/fleet/wants.ts and converge.ts, the Computers place's
Updates view). One press brings every computer to the newest Docket and agent apps; each computer does the work itself.

- **A want.** The box keeps `fleet.wants` (one setting, so it outlives a restart): per computer `{id, docket?: {when:
  'idle' | 'now'}, apps?: [...], asker, at}`, and the versions held after a failure. A want names no version: Docket's
  newest is the feed's on a Mac or a PC and master on the box, an app's the newest inside the range Docket supports, so
  no want moves a computer back (the schema is strict: a press carrying a version is refused). Only his press writes
  one: Update all…, a row's Update…, Try again.
- **Who may.** `fleet.update.run {targets}` and `fleet.update.cancel` are judged target by target on the box with
  `mayAct`'s `want` row, all or nothing: the giver's window and his phone for any computer; an `own` computer for
  itself and the other `own` ones, never the box or the giver; nobody else. Agent apps are also its `manage` row, so a
  given or managed computer takes Docket alone. A computer forwards its window's press to the box with its own key,
  never a thread's. `fleet.wants` reads them (the giver and the phone all, an `own` computer its own and the `own`
  ones', any other its own); `fleet.report` is a computer's word on its own want, over its own link only.
- **Each computer brings itself there** (`Converge`): it reads its want at link-up, on the box's `fleet.want` push, when
  its updater moves and every minute while one waits; Docket through `host.update`'s engine (`UpdateIdle.target`,
  `failure`) on a Mac or a PC and through `host.deploy master` on the box (its run named `fleet-<want id>`); agent apps
  through K2's `HeldUpdates`, which on Windows waits for the app's threads (`now` pauses them). Each item it reports:
  met or skipped (not installed, updated by hand, a dev build) clears it; failed clears it and holds that version on
  every other computer until he presses again (`fleet.wants`' `holds`). An ask is kept across the restart it causes
  (`fleet.asked`): a Docket that is still behind after three boots is reported failed ("It did not install").
- **Order.** Docket goes on the other computers first, then the box, then the computer he pressed from, so the view
  lasts; the box holds a want `gated` until those before it settle, and a computer before it that is offline, or has
  not settled in 30 minutes, holds nobody. An offline computer keeps its want and takes it when it is back. Agent apps
  go at once.
- **Remove** drops the removed computer's want, every want it asked for and what it held (a Farewell hook).

**The view.** Computers → Updates (docs/DESIGN.md "Computers"): a row a computer, a column Docket and each agent app
some computer has, the newer version after an arrow, "Not installed", a manual install's command behind a press with
Copy, the spinner while a want is open with where it stands in its tip, "Held: 1.0.515 failed on Mac mini" with Try
again on the other rows, Cancel while a want is open. Update all… and a row's Update… open one dialog
(UpdateAllDialog.tsx) drawn from `planUpdate`: what changes on each computer, what is skipped and why, how many running
threads pause and where, and "Docket installs: When idle / Now". Settings → Updates keeps this Mac's updater and
opens the view from its Every computer row.

**Proof.** `fleetWant.test.ts` (offline, manual, past the range, a managed computer's limits, the order, an `own`
caller's want for the box or the giver refused, no way to name a version), `fleet/wants.test.ts` (kept across a
restart, dropped at Remove, cleared when met, the order, a hold), `fleet/converge.test.ts`, `lib/updatesView.test.ts`,
`UpdatesView.dom.test.tsx`, and `bun run script:e2e-fleet-update`: the real book, converge, `UpdateIdle` and
`HeldUpdates` in one process for a box, two Macs and a Windows PC over a JSON link with fake installers (15 checks: one
press, all arrive in order; the PC offline catches up, Codex waiting for its thread; an `own` press for the box refused;
a failed release held, then installed on a second press; the wants outlive the box's restart and go at Remove). A run on
built isolated instances is still to do.

## The build's processes

`electron-vite build` builds main, preload and the renderer in one node
process. Here each has a process of its own, one after another. The rule
lives in electron.vite.config.ts, the one file every caller loads (`bun run
build`, the gate's `build` step, release.ts through the gate,
release-publish.sh, the box's box-update lib, the Windows build, the
proofs): its export asks `buildHold` (scripts/lib/buildHeap.ts) first, and
the process the caller started becomes a small parent that runs the same
command again for each part, then the hosted pages' build.

- **Room.** The renderer needs more heap than node gives by default (measured
  2026-11-23: 4.4 GB at its peak, past the limit of about 4 GB, and the
  release gate died "JavaScript heap out of memory"), so each child runs with
  `--max-old-space-size=8192` (BUILD_HEAP_MB), or the caller's own limit when
  that is larger. In a process of its own it does not start in the heap main
  has filled.
- **Never two at once.** Main beside the renderer held 7.9 GB 97 s in, with
  both still short of their peaks (main's process 5.8 GB, the renderer's 6.9;
  the box, 2026-12-24). A thread's tool call may hold 8 GiB (docs/box.md
  "The memory cap"), and nothing keeps two builds of one host apart.
- **Whole all the same.** The parent leaves with 0 only when every part and
  the hosted pages ended well; a failure gives its own status and nothing
  starts after it. A child's part comes in `TEMP_CODE_BUILD_ONE=<part>@<the
  parent's pid>`, which holds only for a process that parent started: one
  left in a shell is passed over, and that build is whole.
- The last line names each part's time.

scripts/lib/buildHeap.test.ts loads the config as a build does and holds what
it starts, and runs stand-ins for the parts.

### The React Compiler's work, kept

Babel, with babel-plugin-react-compiler, gives the same text for the same
file every time, so scripts/lib/compilerCache.ts keeps it: `reactCompiled()` in
electron.vite.config.ts wraps the plugin's Babel step in a build (never in
the dev server), and Babel runs only for a file whose key it has not seen.
Vite still reads, resolves, shakes, chunks and minifies every module.

- **The key** is the file's text and its path from the root, the versions of
  every package Babel and the compiler load as they are installed, the bytes
  of @vitejs/plugin-react, @babel/core and babel-plugin-react-compiler
  themselves, the options, the mode, NODE_ENV and node's version. A package
  it cannot find turns the cache off for that build.
- **An entry** carries the digest of its own bytes. One cut short or changed
  is passed over and written again. It is written beside its place and
  renamed in, so builds at once never read half of one.
- **Where.** `~/Library/Caches/docket-react-compiler` on a Mac,
  `$XDG_CACHE_HOME` or `~/.cache` on Linux, `%LOCALAPPDATA%` on Windows:
  outside the tree, since a publish and a deploy build a fresh clone. A
  file's path in the key is from the root, so every checkout of one user on
  one computer shares it: on the box the gate, a release, a deploy of master
  (its unit runs as the same user with the same HOME), the Windows publish
  and the threads' own builds; on a Mac its publish and its threads. No
  computer reads another's. A deploy of a release takes the built `out/` and
  builds nothing.
- **What clears it.** A build that added an entry removes those no build has
  read for 14 days, then the longest unread past 512 MB (one tree's 2,535
  entries are 54 MB). A new compiler, Babel or node leaves the old entries to
  age out. Deleting the folder is safe at any time: the next build runs Babel
  for every file.
- `TEMP_CODE_COMPILER_CACHE=0` turns it off; an absolute path moves it.

Measured on the box on 2026-12-25, old and new at one commit, one build at a
time, two pairs: after a change to one file a build took 302 s where the old
one took 550 (419 s of CPU against 721), then 298 s against 455 (447 against
643): about 36% less CPU. With nothing kept, one run: 429 s, 608 of CPU, about
as before. Each file Babel must run for adds about 0.07 s of CPU.

### The typecheck's heap

The typecheck's native compiler has no node heap. Where 5.x stands in for it
(below), scripts/typecheck.ts `tscEnv` gives that the same 8 GB: cold, the
main process's check needs 4.8.

## The compiler

`bun run typecheck` runs TypeScript 7, the native compiler, from the package
`typescript-native` (an alias of `typescript` in package.json, at an exact
version). `typescript` stays 5.x for what reads its API: eslint, the guard
tests, scripts/entry-graph.ts, and the editor's language server in a thread's
folder. Both name a `tsc`; `bunx tsc` is the 5.x one, so scripts/typecheck.ts
starts the native one by path (`TSC`). Do not move `typescript` itself to 7
until those run on it: 7 has no `ts.createProgram`.

- **What each needs.** 7 has no `baseUrl`: `paths` in the tsconfigs start
  with `./`. It refuses an import of a `.css` with no declaration
  (src/main/css.d.ts), and it tells a view of a plain buffer from one that
  may be shared (`Uint8Array<ArrayBuffer>`). 5.x reads the same files.
- **Platforms.** The compiler is a program per platform
  (`@typescript/typescript-<os>-<cpu>`, about 30 MB); bun.lock holds all and
  an install takes its own. Both sit in devDependencies: the shipped app
  carries neither.
- **A folder without it.** A node_modules older than the bun.lock that names
  the native compiler (any worktree, landing or gate that links a main
  checkout nobody has run `bun install` in since: nothing installs by
  itself, and `treeAt` links the branch's own tree's packages) is checked
  with 5.x, as every one was before, and the check says so in one line. Its
  build info and seeds are its own: each compiler reads only what its own
  version wrote. With neither package the check fails, saying nothing was
  checked. `bun install` in the main checkout makes them all fast.
- **One big function.** A handler that tests `req.method` a hundred times in
  a row makes the compiler walk back through every test at every later `req`.
  `serve` in src/main/server/index.ts was 64 of the 81 s of the main process's
  check, so it is three functions. `--generateTrace <dir>` names such a place
  (`checkSourceFile`, `checkDeferredNode`); stop it once trace.json is whole,
  since the type dump after it takes 10 GB.

## A thread's folder: packages, typecheck seeds, the build in parts

Every build thread works in its own worktree and used to start cold: a
typecheck read all 8,343 files of the renderer and 6,500 of main, a proof
rebuilt main, preload and the renderer for one changed file, and some
worktrees held a 2.4 GB copy of node_modules. Three caches and one command
take that away. None is required: every command works without them as
before, and nothing here tells a thread how to work.

Measured on the box (2026-12-19, load 4 to 14, about 50 threads running):
the hand-off .temp-code/reports/r7-build-cache-handoff.md has every number.

### `bun run ready`

scripts/ready.ts makes a folder ready in one place and does only what is
missing; run it in a new worktree, run it again whenever.

- **Packages.** A worktree links the main checkout's node_modules while that
  holds what the worktree's own bun.lock names (scripts/lib/buildParts.ts
  `lockDrift`: every package bun.lock places, by folder, against the version
  installed; a git pin by bun's `.bun-tag`, which holds the commit; a package
  locked to another platform is never drift). When it does not, or with
  `--own`, the worktree gets its own: hard links to every file of the main
  one (126,000 files in 2 s, no bytes copied; scripts/lib/readyDeps.ts
  `linkTree`), the packages that differ left out, then `bun install
  --frozen-lockfile` fetches those. A package with a `binding.gyp` (node-pty)
  is copied, so the install's rebuild never writes into the folder every
  other thread reads. `.vite`, `.vite-temp`, `.cache` and a stray
  `node_modules/node_modules` stay behind (two Reacts, memory note "box
  worktree own node_modules"). The install's environment lets bun's git
  fetch read its bare clone (`installEnv`, memory note "bun install of a
  moved git pin"); an Electron left without its binary is linked from the
  main one (`electronWhole`, memory note "worktree needs Electron dist").
  In the main checkout it changes nothing and says what is behind: every
  worktree reads it. A hard link is the same file in both trees, so a file
  written in place in an own tree (an editor, `cp` over it, an rsync of a
  dev core) is written in the main checkout too: replace files there, or
  run `bun run ready --own --copy <package>`, which makes that package
  real copies (in a tree that already has its own, in place).
- **Typecheck.** Plants the nearest seed (below) when the folder has no build
  info, and says from which commit.
- **Build.** Says which parts `build:changed` would keep, copy or build.

`--say` says what it would do and changes nothing.

### Typecheck seeds

`bun run typecheck` keeps each tsc's build info in the checkout's git dir
(`<git-dir>/temp-code-tsc/{node,web}.tsbuildinfo`), so a second run checks
only what changed: 99 s with no build info, 16 s from a seed and 15 s with
nothing changed, the largest process 4.5 GB (2026-12-24, the box, load 81 to
86). `typecheck:node` and `typecheck:web` run one tsc of that same script on
the same build info.

A checkout with no build info starts from a **seed** (scripts/lib/tscSeed.ts):

- A green whole check (both projects) of a clean tree leaves its build info
  as the seed of HEAD's tree, under the repo's common git dir
  (`temp-code-tsc-seeds/<tree>/`, the newest 16 kept, about 3 MB each), when
  HEAD is on the project branch, or in the app's own detached checkout of a
  commit about to land (`treeAt`): the landing's own step says so with
  `TEMP_CODE_TSC_SEED=1` (mergeReview.ts passes `seed` to `runGateStep`,
  gateRun.ts `gateEnv` sets it and drops one inherited from outside). A
  batch's gate, a job's step, a thread's branch and a thread's own detached
  tree leave none: their commits reach master through a landing, whose
  check leaves theirs.
- A checkout's first check takes the seed of HEAD's tree, or of the nearest
  first-parent commit behind it (200 back), made by the same version of the
  native compiler: a seed 5.x left is never read. tsc writes each path from
  the build info's folder, so the files, the package.json files and the
  folder `paths` counts from are moved to the new checkout and its
  node_modules (`moveBuildInfo`); a bare `lib.*.d.ts` is the compiler's own.
- **A seed warms; it decides nothing.** tsc keeps a hash of every file it
  read in the build info, and checks again each file whose text differs and
  every file that reads one. A type changed in an imported file fails the
  warm check (tscSeed.test.ts runs the real compiler: an imported type, a
  package's types in node_modules, a file the seed never saw, a seed cut
  short; and on this repo, in the hand-off). A seed that cannot be read, or
  is another TypeScript's, is passed over and the check runs cold.
- Writes go to a folder beside the store and are renamed in, so a reader
  never sees half a seed, and two checkouts saving at once lose nothing.

`merge_branch` and the gate run `bun run typecheck` in the app's own checkout
of the commit (review-before-merge.md). That checkout keeps its own build info
(the clean is git's and the build info is in the git dir), so it is warm from
the last landing; a seed warms it only when it is made again from nothing.

### The compiler check's store

The React Compiler ratchet (scripts/compilerRatchet.test.ts, a guard at every
landing) counts the functions the compiler refuses in the renderer. The
compiler reads one file at a time, so scripts/react-compiler-tally.ts keeps
each file's outcome (scripts/lib/compilerOutcomes.ts) and compiles only the
files it has no outcome for. Its last line says how many: `compiled now 8 of
2421 files`.

- The store is one file under the repo's common git dir
  (`temp-code-compiler-outcomes.json`), so every worktree and the landing's
  checkout share it. It holds the 10,000 entries used last, under 2 MB.
- An entry's key is a hash of the file's path and text, the versions of the
  compiler and Babel, and the text of the tally, which holds the options. A
  change to any of them compiles again.
- **It saves work and decides nothing.** A store that is missing, broken or
  cannot be written gives no answers, and every file is compiled. A file the
  compiler could not read at all is never kept. To empty it, delete the file.

### The build in parts: `bun run build:changed`

scripts/build-changed.ts gives the same `out/` as `electron-vite build`,
building only the parts whose sources changed. electron.vite.config.ts builds
the parts `TEMP_CODE_BUILD_PARTS` names (all when unset).

- **A part's key** (`partKey`) is a hash of every file of the tree it can
  read, as git reads it (blob ids, and the hash of an edited or untracked
  file), of every package installed against bun.lock (its version, and
  bun's tag for a git pin), of the platform and node, and of the variables
  and `.env*` files the config reads.
- **The package files a part read.** A package can change in place with
  neither version nor tag moving (aliax-core, @muse-code/sdk and work-kit
  are bundled into main, and core work rsyncs new source over
  node_modules). So each build records every node_modules file the part
  read with the hash of its bytes (`packageReads`), in the folder's record
  and beside the part in the store. A part is kept, or taken from the store,
  only while every one still hashes the same in this folder
  (`packagesMoved`); a part that read a package installed otherwise than
  bun.lock names is not stored at all, and a store entry built from other
  package files is replaced by the newest build; a taker reads the entry's
  `reads.json` again after its copy and takes nothing if it changed. A
  package file written while the build read it fails the run, as a source
  file does. Names are written with `/` on every platform (`packageFileName`:
  Windows' realpath gives backslashes). Main and the renderer bundle
  packages and always read some (`PACKAGE_PARTS`), so a record of theirs
  with no package reads (a reading that failed) is never current, stored or
  taken; preload keeps every package external and reads none. A key names
  what a part is blind to (`PART_BLIND`), never what it reads, so a new
  folder is in every key until someone says otherwise: main is blind to
  src/renderer, src/hosted and src/preload; preload to those and src/main;
  the renderer (with the hosted pages, built from it) to src/main,
  src/preload and native/. docs/, ios/, infra/, .github/ and top-level
  markdown are in no key. A test file is in the renderer's key alone, since
  Tailwind reads every file under its root for class names.
- **The check on the key.** Each build writes down every file it read
  (`partSources`: Rollup's modules and watched files, the hosted pages' as
  the renderer's). A part that read a file its key leaves out, one outside
  the tree, or one git ignores is built but not kept, and the run names the
  file (`strayReads`). So a wrong `PART_BLIND` costs a rebuild, never a
  stale part.
- **Folder-bound parts.** Main's source map holds electron-vite's
  placeholder for an imported resource (`?asset`), a hash of the file's
  absolute path, so a main built in another worktree differs from this one's
  in `index.js.map` (not in `index.js`). Main is stored under its key and
  its folder (`FOLDER_BOUND`, `storeKey`): shared only with the folder that
  built it. Preload and the renderer were shown the same across folders.
- **The bundle map in name order.** Rollup emits assets in the order their
  reads finish, so two whole builds of one tree listed out/bundle-map.json's
  chunks in two orders. The file is written in name order (`bundleMapText`)
  and compared that way, and it names a package's module from its
  `node_modules/` (`moduleName`): a worktree linking the main checkout's
  node_modules and one with its own read the same module at two paths.
- **Kept, copied or built.** A part is kept when this folder's record
  (`<git-dir>/temp-code-build/parts.json`) says its files under out/ were
  built from the key the tree has now and every file still has its hash (a
  plain `electron-vite build` since then shows as changed files). Else the
  repo's store (`<common-dir>/temp-code-build-store/<part>/<key>/`, three of
  each part kept) may hold it from another worktree: copied in and checked
  file by file. Else it is built. `--all` builds everything; `--no-store`
  neither takes nor gives.
- **What a whole build writes whichever part changed** is written every run:
  `out/code-base.json` (the base stamp, code-only-updates.md), the commit in
  `out/bundle-map.json` (`head`, which gateBuild.ts and the soaks read), and
  the two native helpers main's build starts (each skips itself when current
  or off the Mac).
- **A file edited during the build** makes a bundle of two states (memory note
  "never edit source during a build"). The tree is read before and after the
  build; a part whose files moved in between is not recorded, and the run
  fails naming them.
- One build writes a folder's out/ at a time: a lock in the git dir, made
  with O_EXCL so of two runs started together one gets it. It holds the
  run's pid and start (`processStart`), and is taken over from a holder that
  died, from a pid that now names another process (a crash, a reboot), and
  when it has read empty for 5 s (a run killed between making and writing
  it). A refusal names the lock file.
- **Never partial by accident.** electron.vite.config.ts builds the parts
  `TEMP_CODE_BUILD_PARTS` names only while `TEMP_CODE_BUILD_SOURCES` names a
  folder that exists, which build:changed makes for its build and removes
  after (`partsAsked`). A list left in a shell fails any other build with a
  message instead of building part of the app. The gate's steps drop both
  variables (`plainEnv`), and release-publish.sh, release-publish-win.sh
  and the box's deploy script unset them before they build.

The gate, a release, a publish, a packaged build and box-update never run
build:changed: they run `electron-vite build`, which builds everything
(above).
