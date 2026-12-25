#!/bin/sh
# Publish the release at HEAD: build a signed arm64 zip plus the box's
# temp-code-out-1.0.N.tar.gz (the same out/, no native parts), push them to
# the public repo's GitHub releases, and tag the source `v1.0.N`. The
# installed app (electron-updater, GitHub provider) downloads it the moment
# this script exits green when the app itself ran it (the Publish button, a
# batch's publish step: hostJobs.ts → update.ts), else on its next check:
# at launch, every 5 minutes, when a window comes forward after 15 idle
# minutes, or when the box says `release-available` over the peer link.
#
# What to publish is already decided by the local train: every green commit
# on master runs scripts/release.ts, which bumps release.json to N and
# package.json to 1.0.N and tags release-N. This script publishes whatever
# 1.0.N HEAD carries — it bumps nothing. Asked for a version the feed already
# serves, it says so and exits 0 at once (the release went out; nothing is
# built or uploaded twice); a release that exists but is a draft, or that the
# feed does not serve, is refused.
#
# The fast path, about five minutes on the Mac: signed but NOT notarized
# (Squirrel validates an update against the installed app's designated
# requirement, so the Developer ID signature is what makes updates install;
# Gatekeeper reads a notarization ticket only on a quarantined bundle, a
# browser download, and this app is its owner's alone), a zip and no dmg,
# the box's tarball packed from out/ and uploaded while the app is still
# being signed, and the zip uploaded to the draft while it is checked the way
# ShipIt will. What stands between a commit and the feed is the build, the
# signature and team checks, the tc-computer check, the ShipIt check and the
# feed check. The publish tier of the gate (the proofs) runs AFTER the feed
# serves the release: only the rows whose paths changed since the last
# published v1.0.N, a red row run once more alone, and a red result is a
# notice (`proof ✗ <row> …, log <path>`), never a failed or deleted release;
# the script still exits 0.
#   --notarize  or TEMP_CODE_NOTARIZE=1  notarize, for a release someone
#               else will download; needs the notary Keychain profile
#   --dmg       or TEMP_CODE_DMG=1       build and upload the dmg too, for
#               a fresh install (the README's download link)
#   --no-win    or TEMP_CODE_WIN=0       leave out the Windows files. By
#               default scripts/release-publish-win.sh builds and checks the
#               unsigned installer with its blockmap, the zip and latest.yml
#               from the same out/, in dist/win, BESIDE the Mac's sign and
#               upload, and adds them once the Mac's release is live
#               (docs/agents/windows-build.md). It never holds back or fails
#               the Mac's release: a failure is one
#               `proof ✗ windows <why>, log <path>` line and the exit stays
#               0. To retry, run scripts/release-publish-win.sh at the tag.
#               A publish a batch on the box runs leaves them to the box,
#               whose line is many times faster (publishWin.ts `ahead`)
#   TEMP_CODE_WIN_BESIDE=0               build the Windows files after the
#               Mac's release is live, not beside it (the old way)
#   --pack-only [dist-dir]               the box packing step alone, from
#               the out/ already built: nothing signed or uploaded
#   TEMP_CODE_RELAY=1                    set by the app when the host that asked for this
#               publish can build the zip from its changed blocks
#               (scripts/release-relay.ts): a slow network then carries about
#               a tenth of it. 0 in this Mac's shell profile turns it off
#   --gated     or TEMP_CODE_GATED=1     the publish tier runs BESIDE the
#               build, whole, and a red row stops the release (the old way)
#   --dry-run                            every local phase (install, build, sign,
#               pack, the zip's check, then the proofs) with its timing, on
#               any commit; nothing pushed, no release, no upload, no feed.
#               The installed app is read, as in a real publish, and never
#               changed: a dry run says whether an install would take the zip
#   GATE_SKIP=1                          no gate and no proofs, to retry an upload
#
# One line per phase with its duration, a fixed prefix the app's publish
# job reads (src/shared/releasePhases.ts):
#   phase › gate          the phase started
#   phase ✓ gate 71s      it passed, in that long
#   phase ✗ build 12s     it failed
#   phase – gate skipped  it was skipped
#   phase ✓ total 4m12s 1.0.283   the feed serves it: the release is live
#   phase ✓ windows 4m02s         the Windows files are on it, after the total
#   proof ✗ soak exit 1, log <path>   a red proof row, after the total line
#   proof ✓ soak passed on the second try
#
# Where it runs: a clean tree, on master (this checkout's, or origin's as last
# fetched). The app's own Publish makes that tree for the run, at the release's
# commit, and removes it after (src/main/server/releaseTree.ts): it never runs
# this script in a person's checkout. By hand, a checkout with any changed or
# untracked file is refused with what to do: electron-builder packs whatever
# sits at the root (its `files` is a deny-list), so an untracked file would
# ship.
#
# One-time setup this script checks for:
#   1. A "Developer ID Application" certificate in the Keychain
#      (developer.apple.com -> Certificates -> + -> Developer ID Application).
#   2. `gh auth login` with repo scope.
#   3. With --notarize: notary credentials stored as Keychain profile "aliax".
set -e
cd "$(dirname "$0")/.."
# A release is always a whole build: a build-in-parts variable left in the shell goes (scripts/lib/buildParts.ts).
unset TEMP_CODE_BUILD_PARTS TEMP_CODE_BUILD_SOURCES
. scripts/lib/release-notes.sh
. scripts/lib/release-install.sh
. scripts/lib/release-baseline.sh
. scripts/lib/release-shipit.sh
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:$PATH"

NOTARIZE=${TEMP_CODE_NOTARIZE:-0}
DMG=${TEMP_CODE_DMG:-0}
WIN=${TEMP_CODE_WIN:-1}
GATED=${TEMP_CODE_GATED:-0}
DRY=0
while [ $# -gt 0 ]; do
  case $1 in
    --pack-only) exec scripts/release-pack-out.sh --dist "${2:-dist}" ;;
    --notarize) NOTARIZE=1 ;;
    --dmg) DMG=1 ;;
    --win) WIN=1 ;;
    --no-win) WIN=0 ;;
    --gated) GATED=1 ;;
    --dry-run) DRY=1 ;;
    *) echo "usage: $0 [--notarize] [--dmg] [--no-win] [--gated] [--dry-run] | --pack-only [dist-dir]" >&2; exit 2 ;;
  esac
  shift
done

REPO="LandonDev/docket"
PROFILE="${APPLE_KEYCHAIN_PROFILE:-aliax}"

# ── the phase lines ─────────────────────────────────────────────────────
now() { date +%s; }
fmt() { if [ "$1" -ge 60 ]; then echo "$(($1 / 60))m$(($1 % 60))s"; else echo "$1s"; fi; }
T0=$(now)
PH=
PH0=0
begin() { PH=$1; PH0=$(now); echo "phase › $1"; }
end() { echo "phase ✓ $PH $(fmt $(( $(now) - PH0 )))"; PH=; }
# The version the feed serves now: what the installed app fetches. A second argument bounds the request, in seconds.
feed_version() { curl -sL ${2:+--max-time "$2"} "https://github.com/$REPO/releases/latest/download/$1" | sed -n 's/^version: //p'; }
# The version the feed served before this publish, read before the release is promoted (run_proofs' baseline).
FEED_BEFORE=
# A background phase prints its own two lines; its output goes to a log.
bg_phase() { # bg_phase <name> <log> <cmd...>
  bp_name=$1; bp_log=$2; shift 2
  bp0=$(now)
  echo "phase › $bp_name"
  if "$@" >"$bp_log" 2>&1; then
    echo "phase ✓ $bp_name $(fmt $(( $(now) - bp0 )))"
  else
    echo "phase ✗ $bp_name $(fmt $(( $(now) - bp0 )))"
    return 1
  fi
}

STAGE=$(mktemp -d "${TMPDIR:-/tmp}/tc-publish.XXXXXX")
DRAFTED=0
GATE_PID=
PACK_PID=
UPLOAD_PID=
WIN_PID=
# A process and everything under it: the Windows build is several deep (bun, electron-builder, 7za).
kill_tree() {
  kt_under=$(pgrep -P "$1" 2>/dev/null || true)
  kill "$1" 2>/dev/null || true
  for kt in $kt_under; do kill_tree "$kt"; done
}
on_exit() {
  status=$1
  if [ "$status" -ne 0 ]; then
    [ -z "$PH" ] || echo "phase ✗ $PH $(fmt $(( $(now) - PH0 )))"
    for pid in $GATE_PID $PACK_PID $UPLOAD_PID; do kill_tree "$pid"; done
    [ -z "$WIN_PID" ] || kill_tree "$WIN_PID"
    # Drop the draft so a fixed build can run again; nothing reached the feed.
    if [ "$DRAFTED" = 1 ]; then
      gh api "repos/$REPO/releases" \
        --jq ".[] | select(.draft and .tag_name==\"v$VERSION\") | .id" 2>/dev/null |
        while read -r id; do gh api -X DELETE "repos/$REPO/releases/$id" >/dev/null; done
    fi
  fi
  rm -rf "$STAGE"
}
trap 'on_exit $?' EXIT
# Stopped while it waits (for the upload, most of a slow publish), the shell would leave with the last command's 0, and
# the draft would stay.
trap 'exit 143' TERM INT HUP

# ── the checks ──────────────────────────────────────────────────────────
IDENTITY=$(security find-identity -v -p codesigning | grep -o '"Developer ID Application: [^"]*"' | head -1 | tr -d '"')
[ -n "$IDENTITY" ] || {
  echo "no Developer ID Application certificate in the Keychain." >&2
  echo "developer.apple.com/account/resources/certificates/add -> Developer ID Application" >&2
  exit 1
}
# Read the team from the certificate itself. The Developer ID cert can belong to
# a different team than the Apple Development one, and a wrong --team-id makes
# notarization fail with an unhelpful error.
TEAM=$(printf '%s' "$IDENTITY" | sed -n 's/.*(\([A-Z0-9]*\))$/\1/p')
if [ "$NOTARIZE" = 1 ]; then
  xcrun notarytool history --keychain-profile "$PROFILE" >/dev/null 2>&1 || {
    echo "no notary credentials stored as profile '$PROFILE'. Create an app-specific password at" >&2
    echo "account.apple.com -> App-Specific Passwords, then run:" >&2
    echo "  xcrun notarytool store-credentials $PROFILE --apple-id <your-apple-id> --team-id $TEAM --password <app-specific-password>" >&2
    exit 1
  }
  export APPLE_KEYCHAIN_PROFILE="$PROFILE"
fi
VERSION=$(sed -n 's/^  "version": "\(1\.0\.[0-9]*\)",$/\1/p' package.json)
[ -n "$VERSION" ] || { echo "package.json version is not 1.0.N" >&2; exit 1; }
N=${VERSION#1.0.}
[ "$(sed -n 's/^  "n": \([0-9]*\),$/\1/p' release.json)" = "$N" ] || {
  echo "release.json n and package.json version disagree — let the train bump them" >&2; exit 1
}
SHA=$(git rev-parse HEAD)
if [ "$DRY" = 1 ]; then
  echo "dry run of $VERSION ($(git rev-parse --short HEAD)) signed as $IDENTITY: nothing pushed, no release, no upload"
else
  GH_TOKEN=$(gh auth token) || { echo "gh is not signed in" >&2; exit 1; }
  export GH_TOKEN

  # Release what is committed, so the tag and the artifact always match. A
  # detached worktree at master's tip counts (the train publishes from one
  # while the main checkout carries other threads' uncommitted work).
  # Untracked files count: electron-builder would pack them.
  DIRTY=$(git status --porcelain)
  [ -z "$DIRTY" ] || {
    echo "working tree is dirty — a release is built from committed files alone, and these are not:" >&2
    printf '%s\n' "$DIRTY" | sed -n '1,10p' >&2
    DIRTY_N=$(printf '%s\n' "$DIRTY" | wc -l | tr -d ' ')
    [ "$DIRTY_N" -le 10 ] || echo "… and $((DIRTY_N - 10)) more" >&2
    echo "What to do: commit or remove them, or leave this checkout as it is and publish from a clean tree at this commit:" >&2
    echo "  git worktree add --detach ../publish-$VERSION $(git rev-parse --short HEAD) && cd ../publish-$VERSION && bun run release:publish" >&2
    echo "then remove that tree (git worktree remove --force ../publish-$VERSION). The app's own Publish does this by itself." >&2
    exit 1
  }
  # On master: origin's as last fetched (the commit is pushed already, so nothing of this checkout's master is
  # pushed: the app's clean tree at a release the box cut, made off a checkout whose own master may be behind or
  # hold commits that are not this release's), else this checkout's own, pushed below.
  if git merge-base --is-ancestor HEAD refs/remotes/origin/master 2>/dev/null; then
    PUSH_MASTER=0
  elif git merge-base --is-ancestor HEAD master 2>/dev/null; then
    PUSH_MASTER=1
  else
    echo "HEAD is not on master (origin's as last fetched, or this checkout's)" >&2
    exit 1
  fi
  if gh release view "v$VERSION" --repo "$REPO" >/dev/null 2>&1; then
    # Asked again for a release that already went out (the run that made it
    # died after the feed served it, or its report never arrived): out of
    # draft and served by the feed, it passed. Nothing is built, signed or
    # uploaded a second time; a draft, or a release the feed does not serve,
    # is still refused.
    if [ "$(gh release view "v$VERSION" --repo "$REPO" --json isDraft --jq .isDraft 2>/dev/null)" = false ] &&
      [ "$(feed_version latest-mac.yml 20 || true)" = "$VERSION" ]; then
      echo "v$VERSION is already published and the feed serves it: nothing built, nothing uploaded"
      echo "phase ✓ total $(fmt $(( $(now) - T0 ))) $VERSION"
      exit 0
    fi
    echo "v$VERSION is already published — commit something and let the train bump first" >&2
    exit 1
  fi
  # Only a release newer than the one the feed serves goes out: publishing an older one would take Latest from it
  # (2026-11-23), and HEAD may be any release on master. Unread, nothing is published on a guess.
  FEED_NOW=$(feed_version latest-mac.yml 20 || true)
  FEED_N=${FEED_NOW#1.0.}
  case "$FEED_N" in
    '' | *[!0-9]*)
      echo "the feed could not be read (it must say which release is live before a newer one goes out): nothing published; try again" >&2
      exit 1
      ;;
  esac
  [ "$FEED_N" -lt "$N" ] || {
    echo "the feed serves v$FEED_NOW, which is not older than v$VERSION: publishing this one would take Latest from it" >&2
    exit 1
  }
  echo "publishing $VERSION ($(git rev-parse --short HEAD)) signed as $IDENTITY, $([ "$NOTARIZE" = 1 ] && echo notarized || echo 'not notarized'), $([ "$DMG" = 1 ] && echo 'zip and dmg' || echo 'zip only')$([ "$WIN" = 1 ] && echo ', and the Windows installer')"

  # Push the source first: GitHub creates the v1.0.N tag at master's remote tip
  # the moment the release leaves draft, so master must already be there or the
  # tag lands on the previous commit and the final tag push is rejected.
  git tag -f "v$VERSION"
  # Two lines: under set -e a failure left of && does not stop the script, and
  # a rejected master push (the box pushed meanwhile) once went on to publish.
  [ "$PUSH_MASTER" = 0 ] || git push -q origin master
  git push -q -f origin "v$VERSION"

  # The draft release now, so the tarball can go up while the app is signed.
  # Title and notes from the commits since the last published release; the
  # auto-release commits are noise to a reader, so they stay out.
  PREV_TAG=$(git tag --list 'v1.0.*' --sort=-v:refname | sed -n 2p)
  # 400 bytes a line, then whole lines up to 100,000 bytes (GitHub refuses a
  # body over 125,000 characters), the dropped ones counted on a last line.
  NOTES=$(git log --no-merges --pretty='- %s' ${PREV_TAG:+$PREV_TAG..}HEAD | grep -v '^- release: ' | cut -c1-400 | cap_release_notes 100000 "$PREV_TAG" || true)
  [ -n "$NOTES" ] || NOTES="- Docket $VERSION"
  gh release create "v$VERSION" --repo "$REPO" --draft --title "Docket $VERSION" --notes "$NOTES" >/dev/null
  DRAFTED=1
fi

# ── install, before the gate and build ──────────────────────────────────
install_publish_dependencies "$STAGE/install.log" || exit 1

# ── gate, beside the build only with --gated ────────────────────────────
# The publish tier of the gate (scripts/gate.ts): the renderer soak, the
# remote fence proof, the hub tests and the iOS packages. The commit tier
# already ran in the train; this is what it leaves to publish. By default it
# runs after the feed (run_proofs below). With --gated it runs whole beside
# the build and its verdict is read before anything reaches the feed. The
# renderer soak is the one step that reads out/: it waits for build.done
# (touched below once the build and its size check pass).
if [ -n "$GATE_SKIP" ]; then
  echo "phase – gate skipped"
elif [ "$GATED" = 1 ]; then
  bg_phase gate "$STAGE/gate.log" env TEMP_CODE_SOAK_BUILD_DONE="$STAGE/build.done" bun run gate --tier publish &
  GATE_PID=$!
else
  echo "phase – gate after the release"
fi

# The proofs after the release: the publish tier's rows whose paths changed
# since the version the feed served before this publish, not a tag a failed
# publish left (proofs_base, scripts/lib/release-baseline.sh; gate.ts --after-release),
# each red row tried once more alone. Their phase and proof lines reach the
# app; the gate's whole output and each row's log stay under
# <git-dir>/temp-code-gate (or $TEMP_CODE_GATE_DIR). Red proofs never change this script's exit.
run_proofs() {
  if [ -n "$GATE_SKIP" ]; then echo "phase – proofs skipped"; return 0; fi
  if [ "$GATED" = 1 ]; then echo "phase – proofs in the gate"; return 0; fi
  PREV=$(proofs_base "$VERSION" "$FEED_BEFORE")
  # The gate's state folder: this checkout's own, or the one the app names for a tree that is removed after the
  # run (scripts/lib/gateDir.ts), so the proofs' logs and what they leave for the next publish outlive the tree.
  PROOFS_LOG="${TEMP_CODE_GATE_DIR:-$(git rev-parse --git-dir)/temp-code-gate}/proofs.log"
  mkdir -p "$(dirname "$PROOFS_LOG")"
  { TEMP_CODE_SOAK_BUILD_DONE="$STAGE/build.done" bun run gate --tier publish --after-release="$PREV" 2>&1 || true; } |
    tee "$PROOFS_LOG" | grep --line-buffered -E '^(phase|proof) ' || true
}

# The Windows files, made beside the Mac's sign and upload, from the same out/ and into a folder of their own
# (dist/win: both packs leave dist/ out of what they pack, and each writes only its own side of it), niced under the
# Mac's. The pass claims them on the draft before it builds (scripts/lib/releaseClaim.ts) and uploads nothing until
# the release is live. Its lines are kept in windows.out and come out after the total line: until then no phase of
# it may stand between a reader and the Mac's.
windows_begin() {
  [ "$WIN" = 1 ] && [ "${TEMP_CODE_WIN_BESIDE:-1}" != 0 ] && windows_tools || return 0
  mkdir -p dist/win
  if [ "$DRY" = 1 ]; then set -- --dry-run; else set -- --ahead --step-aside; fi
  nice -n 10 scripts/release-publish-win.sh --built "$@" --dist dist/win >"$STAGE/windows.out" 2>&1 &
  WIN_PID=$!
}
windows_tools() { PATH="$HOME/.cargo/bin:$PATH" cargo xwin --version >/dev/null 2>&1; }
# After the total line: the Mac's release is live by then and nothing here can change that or this script's exit.
# The pass's end is waited for here and nowhere before. Its phase and proof lines reach the app; its log is
# <git-dir>/temp-code-gate/windows.log. Before the proofs, so the soaks never share the machine with the pack.
windows_pass() {
  # A batch's publish: the box it runs on builds them beside this run, and told this Mac to leave them (hostJobs.ts
  # `LEAVE_WINDOWS_ENV`). Its line reads "left to", so nobody takes them for files nobody asked for.
  if [ "$WIN" = 0 ] && [ -n "$TEMP_CODE_WIN_LEFT" ]; then echo "phase – windows left to $TEMP_CODE_WIN_LEFT"; return 0; fi
  if [ "$WIN" = 0 ]; then echo "phase – windows skipped (--no-win)"; return 0; fi
  # A Mac that only signs has no cargo-xwin, and the pass could do nothing but fail at its first step. One plain
  # line instead: the box's publish step reads it and builds the files from the release's tag
  # (src/shared/releasePhases.ts `handed`, src/main/server/publishWin.ts).
  if ! windows_tools; then
    echo "phase – windows left to the box: no cargo-xwin on this Mac"
    return 0
  fi
  if [ -z "$WIN_PID" ]; then
    if [ "$DRY" = 1 ]; then scripts/release-publish-win.sh --built --dry-run --dist dist/win || true; else scripts/release-publish-win.sh --built --step-aside --dist dist/win || true; fi
    return 0
  fi
  # What it said so far, then each line as it comes.
  said=0
  while :; do
    going=0
    if kill -0 "$WIN_PID" 2>/dev/null; then going=1; fi
    lines=$(wc -l <"$STAGE/windows.out")
    [ "$lines" -le "$said" ] || sed -n "$((said + 1)),$((lines))p" "$STAGE/windows.out"
    said=$lines
    [ "$going" = 1 ] || break
    sleep 1
  done
  WIN_RC=0
  wait "$WIN_PID" || WIN_RC=$?
  WIN_PID=
  if [ "$WIN_RC" != 0 ] && ! grep -q '^proof ✗ windows ' "$STAGE/windows.out"; then
    # Killed before it could say why.
    echo "phase ✗ windows 0s"
    echo "proof ✗ windows its build ended with $WIN_RC and no word, log ${TEMP_CODE_GATE_DIR:-$(git rev-parse --absolute-git-dir)/temp-code-gate}/windows.log"
  fi
}

# ── build ───────────────────────────────────────────────────────────────
# electron-vite into out/, then the bundle-size check. The train's gate
# typechecked this very commit, so the typecheck is not run again here.
begin build
TEMP_CODE_REQUIRE_NATIVE=1 bunx electron-vite build >"$STAGE/build.log" 2>&1 || { tail -40 "$STAGE/build.log" >&2; exit 1; }
bun scripts/check-bundle-size.ts >>"$STAGE/build.log" 2>&1 || { tail -40 "$STAGE/build.log" >&2; exit 1; }
touch "$STAGE/build.done"
end

# The same out/ for the box: temp-code-out-1.0.N.tar.gz and its sha256,
# which box-update v1.0.N downloads instead of cloning and building
# (scripts/release-pack-out.sh; docs/box.md "Updating"). Packed and uploaded
# to the draft while the app is signed; a red gate deletes the draft.
rm -rf dist
mkdir -p dist
pack_and_upload() {
  bg_phase pack "$STAGE/pack.log" scripts/release-pack-out.sh --dist dist --sha "$SHA" || return 1
  [ "$DRY" = 0 ] || return 0
  pu0=$(now)
  gh release upload "v$VERSION" --repo "$REPO" --clobber \
    "dist/temp-code-out-$VERSION.tar.gz" "dist/temp-code-out-$VERSION.tar.gz.sha256" >"$STAGE/pack-upload.log" 2>&1 ||
    { echo "the tarball upload failed:" >&2; tail -5 "$STAGE/pack-upload.log" >&2; return 1; }
  # What this network carries now, in bytes a second: the zip's upload chooses its way by it.
  echo $(($(wc -c <"dist/temp-code-out-$VERSION.tar.gz") / ($(now) - pu0 + 1))) >"$STAGE/rate"
}
pack_and_upload &
PACK_PID=$!
windows_begin

# ── sign ────────────────────────────────────────────────────────────────
# One electron-builder call packs out/ into dist/mac-arm64/$PRODUCT.app,
# signs it and zips it (the dmg too on --dmg), writing latest-mac.yml and
# the blockmap beside the zip. One call on purpose: electron-builder writes
# Contents/Resources/app-update.yml, the feed config electron-updater reads,
# in an afterPack hook that runs only when the targets include zip or dmg
# (app-builder-lib PublishManager). A `--dir` pack followed by a
# `--prepackaged` zip signs an app without that file; 1.0.278 shipped so and
# every update check of the installed app failed with ENOENT. The zip of a
# single call holds $PRODUCT.app at its root, as ShipIt needs. It picks the
# certificate itself and rejects the full "Developer ID Application: ..."
# string, so hand it just the name and team. The commit this build came
# from rides in the bundled package.json (tempcodeBuild.sha;
# src/main/buildInfo.ts reads it for the hello).
begin sign
# The bundle's and the files' name: electron-builder.yml's productName.
PRODUCT=$(sed -n 's/^productName: //p' electron-builder.yml)
[ -n "$PRODUCT" ] || { echo "electron-builder.yml names no productName" >&2; exit 1; }
TARGETS=zip
[ "$DMG" = 1 ] && TARGETS="zip dmg"
# shellcheck disable=SC2086
bunx electron-builder --mac $TARGETS --arm64 --publish never \
  -c.extraMetadata.tempcodeBuild.sha="$SHA" \
  -c.mac.identity="${IDENTITY#Developer ID Application: }" \
  -c.mac.notarize="$([ "$NOTARIZE" = 1 ] && echo true || echo false)" \
  >"$STAGE/sign.log" 2>&1 || { tail -40 "$STAGE/sign.log" >&2; exit 1; }
APP=$PWD/dist/mac-arm64/$PRODUCT.app
[ -d "$APP" ] || { echo "electron-builder left no $APP" >&2; exit 1; }
COMPUTER="$APP/Contents/Resources/app/resources/native/tc-computer"
[ -f "$COMPUTER" ] || { echo "REFUSING TO PUBLISH $VERSION: signed app has no tc-computer" >&2; exit 1; }
codesign --verify --strict -R="anchor apple generic and certificate leaf[subject.OU] = \"$TEAM\"" "$COMPUTER" >"$STAGE/computer-sign.log" 2>&1 || {
  echo "REFUSING TO PUBLISH $VERSION: tc-computer fails codesign --verify --strict for team $TEAM" >&2; exit 1
}
ZIP="dist/$PRODUCT-$VERSION-arm64.zip"
[ -f "$ZIP" ] || { echo "electron-builder left no $ZIP" >&2; exit 1; }
if [ ! -f dist/latest-mac.yml ]; then
  echo "latest-mac.yml written here (electron-builder left none)"
  SHA512=$(openssl dgst -sha512 -binary "$ZIP" | base64 | tr -d '\n')
  SIZE=$(wc -c <"$ZIP" | tr -d ' ')
  printf 'version: %s\nfiles:\n  - url: %s\n    sha512: %s\n    size: %s\npath: %s\nsha512: %s\nreleaseDate: %s\n' \
    "$VERSION" "$(basename "$ZIP")" "$SHA512" "$SIZE" "$(basename "$ZIP")" "$SHA512" "'$(date -u +%Y-%m-%dT%H:%M:%S.000Z)'" \
    >dist/latest-mac.yml
fi

end

# ── upload, to the draft, beside the check ──────────────────────────────
# Only what this run made: the zip (with its blockmap when electron-builder
# wrote one), latest-mac.yml, and the dmg on --dmg. Without latest-mac.yml
# the feed exists but no app can ever see an update. The unversioned dmg
# copy gives the README a download link that never goes stale. A draft is
# nobody's feed, so the files go up while the zip is checked; a refusal
# deletes the draft with them.
set -- dist/latest-mac.yml
# The installers from nothing (scripts/install/, docs/agents/pc-setup.md "From nothing"): install.sh stamped
# with the team that signed this app, which it checks before it installs; install.ps1 as it is.
sed "s/@DOCKET_TEAM@/$TEAM/" scripts/install/install.sh >dist/install.sh
cp scripts/install/install.ps1 dist/install.ps1
set -- "$@" dist/install.sh dist/install.ps1
[ -f "$ZIP.blockmap" ] && set -- "$@" "$ZIP.blockmap"
if [ "$DMG" = 1 ]; then
  cp "dist/$PRODUCT-$VERSION-arm64.dmg" "dist/$PRODUCT-arm64.dmg"
  set -- "$@" "dist/$PRODUCT-$VERSION-arm64.dmg" "dist/$PRODUCT-arm64.dmg"
  [ -f "dist/$PRODUCT-$VERSION-arm64.dmg.blockmap" ] && set -- "$@" "dist/$PRODUCT-$VERSION-arm64.dmg.blockmap"
fi
# The zip last, and alone: about nine tenths of it is the last release's, so when the host that asked for this
# publish can put it together (TEMP_CODE_RELAY=1) and the network is slow, only the changed blocks are sent
# (scripts/release-relay.ts; docs/agents/releases.md "The zip, in blocks"). Any trouble there, and it goes up whole.
upload_release() {
  gh release upload "v$VERSION" --repo "$REPO" --clobber "$@" || return 1
  if [ "${TEMP_CODE_RELAY:-0}" = 1 ] &&
    bun scripts/release-relay.ts send --tag "v$VERSION" --from "$FEED_NOW" --zip "$ZIP" --rate "$(cat "$STAGE/rate" 2>/dev/null)" >&3; then
    return 0
  fi
  gh release upload "v$VERSION" --repo "$REPO" --clobber "$ZIP"
}
if [ "$DRY" = 0 ]; then
  bg_phase upload "$STAGE/upload.log" upload_release "$@" 3>&1 &
  UPLOAD_PID=$!
fi

# Before anything reaches the feed: check the zip the way Squirrel's ShipIt
# will. ShipIt copies the update out of the zip and validates the copy against
# the installed app's designated requirement with
# SecStaticCodeCheckValidityWithErrors (nested code, strict, all
# architectures); the 1.0.205 install on 2026-10-10 failed exactly there.
# The reference is every installed copy on this Mac (scripts/lib/release-shipit.sh
# `installed_apps`): the bundle the app that started this publish runs from,
# and Docket.app or, from before the rename, TempCode.app in /Applications
# and in ~/Applications. The new zip must satisfy each one's requirement, or
# the publish is refused here, before the draft is promoted. With no installed
# copy at all the check against one is skipped, and said so: the zip is then
# held to the requirement of the app it was made from, which proves the zip
# and its signature are whole and nothing about an install.
# scripts/sqrlcheck.swift makes ShipIt's call, compiled once per version of
# the file into ~/Library/Caches/temp-code-release; without a Swift
# toolchain the same question is asked through codesign (`shipit_holds`).
refuse() {
  echo "REFUSING TO PUBLISH $VERSION: $1" >&2
  exit 1
}
begin check
ditto -x -k "$ZIP" "$STAGE/unzipped" || refuse "the zip does not extract"
[ -d "$STAGE/unzipped/$PRODUCT.app" ] || refuse "the zip holds no $PRODUCT.app"
# The feed config electron-updater reads at every check. Without it the
# installed app can never see another release (1.0.278); with another repo
# in it, it would update from somewhere else.
FEED_FILE="$STAGE/unzipped/$PRODUCT.app/Contents/Resources/app-update.yml"
[ -f "$FEED_FILE" ] || refuse "the app in the zip has no Contents/Resources/app-update.yml (electron-updater's feed config)"
for want in "provider: github" "owner: LandonDev" "repo: docket"; do
  grep -qx "$want" "$FEED_FILE" || refuse "Contents/Resources/app-update.yml does not say '$want'"
done
echo "app-update.yml names github LandonDev/docket"
SQRL_DIR="$HOME/Library/Caches/temp-code-release"
SQRL="$SQRL_DIR/sqrlcheck-$(shasum -a 256 scripts/sqrlcheck.swift | cut -c1-16)"
if [ -x "$SQRL" ] || { mkdir -p "$SQRL_DIR" && swiftc -O -o "$SQRL.$$" scripts/sqrlcheck.swift 2>"$STAGE/swiftc.log" && mv "$SQRL.$$" "$SQRL"; }; then
  :
else
  echo "swiftc unavailable ($(head -1 "$STAGE/swiftc.log")); asking the same of codesign (--verify --deep --strict -R <the installed app's requirement>)" >&2
  SQRL=
fi
installed_apps "$PRODUCT" /Applications "$HOME/Applications" >"$STAGE/installed-apps"
if [ -s "$STAGE/installed-apps" ]; then
  while IFS= read -r installed; do
    echo "check: against the installed app at $installed"
    # </dev/null: the checker must not read the list of copies this loop is reading.
    shipit_holds "$SQRL" "$installed" "$STAGE/unzipped/$PRODUCT.app" </dev/null ||
      refuse "the new zip does not satisfy the designated requirement of the installed app at $installed: ShipIt would refuse this update there. If that copy is not a release build, remove it and publish again"
  done <"$STAGE/installed-apps"
else
  echo "check: no installed $PRODUCT.app or TempCode.app in /Applications or $HOME/Applications: the check against an installed app is SKIPPED; the zip is held to the app it was made from"
  shipit_holds "$SQRL" "$APP" "$STAGE/unzipped/$PRODUCT.app" ||
    refuse "the extracted zip fails the signature check against the app it was made from"
fi
echo "zip validates"
end

# ── the gate's verdict, and the tarball's upload ────────────────────────
if [ -n "$GATE_PID" ]; then
  wait "$GATE_PID" || { tail -60 "$STAGE/gate.log" >&2; refuse "the publish gate is red"; }
  GATE_PID=
fi
wait "$PACK_PID" || refuse "the box tarball was not packed and uploaded"
PACK_PID=

if [ "$DRY" = 1 ]; then
  echo "phase ✓ total $(fmt $(( $(now) - T0 ))) $VERSION"
  echo "dry run of $VERSION done: dist/ holds the zip, latest-mac.yml and the box tarball; nothing left this machine"
  windows_pass
  FEED_BEFORE=$(feed_version latest-mac.yml 20 || true)
  run_proofs
  exit 0
fi

wait "$UPLOAD_PID" || { tail -10 "$STAGE/upload.log" >&2; exit 1; }
UPLOAD_PID=
# Whichever way it went up: GitHub's own sha256 of the zip is the signed file's, and no working file stays.
bun scripts/release-relay.ts settle --tag "v$VERSION" --zip "$ZIP" || refuse "the zip on the draft is not the one signed here"

# ── feed ────────────────────────────────────────────────────────────────
# Out of draft, then what the app will actually fetch, read once a second
# until it names this version (five minutes at most: GitHub's latest
# redirect lagged past a minute for 1.0.485), rather than trusting the upload.
begin feed
# Bounded: a stalled read never holds the promotion; unread, the proofs say the baseline is unknown.
FEED_BEFORE=$(feed_version latest-mac.yml 20 || true)
gh release edit "v$VERSION" --repo "$REPO" --draft=false >/dev/null
DRAFTED=0
tries=0
until [ "$(feed_version latest-mac.yml)" = "$VERSION" ]; do
  tries=$((tries + 1))
  [ "$tries" -lt 300 ] || {
    echo "the feed still serves '$(feed_version latest-mac.yml)', expected '$VERSION'" >&2
    exit 1
  }
  sleep 1
done
end

echo "phase ✓ total $(fmt $(( $(now) - T0 ))) $VERSION"
echo "published $VERSION — feed verified at github.com/$REPO/releases"
windows_pass
run_proofs
