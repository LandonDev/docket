#!/bin/sh
# The Windows files of the published release at HEAD (v1.0.N): the unsigned
# installer, its blockmap, the zip and latest.yml, the feed file a Windows
# install reads, made by scripts/release-win.ts and added to the release.
# release-publish.sh runs it with --ahead beside the Mac's sign and upload;
# its files go up once the Mac's release is live, so nothing here can hold
# back or fail the Mac's. By hand it adds the files to a release that went
# out without them, from that release's own tag.
#
#   scripts/release-publish-win.sh [--built] [--dry-run] [--ahead] [--upload-only] [--step-aside] [--dist DIR]
#     --built        out/ is already HEAD's build (release-publish.sh's own)
#     --dry-run      build and check; nothing claimed or uploaded
#     --ahead        the release is still a draft, its publish at work: the
#                    files are claimed on the draft and made now, and go up
#                    once it is published. Without --built, out/ is waited
#                    for on the draft and never built in this tree: the box
#                    runs it so beside a batch's publish, where a deploy may
#                    be building the app too
#     --upload-only  DIR already holds this version's four files (a run whose
#                    upload failed): they are checked against latest.yml and
#                    uploaded; nothing is built
#     --step-aside   when another pass owns the Windows files, say so in one
#                    "phase – windows left to …" line and exit 0 at once
#                    (release-publish.sh, whose proofs wait behind this);
#                    without it the script waits for that pass
#     --dist DIR     where the files are made and read (default dist)
#
# With neither --built nor --ahead, out/ is the release's own (the tarball its
# publish uploaded, held to its checksum and to this commit:
# scripts/lib/releaseOut.ts), and only a release whose out/ cannot be used is
# built again here.
#
# One pass owns a release's Windows files: the one whose claim is on the
# release (windows-claim.json, scripts/lib/releaseClaim.ts), made before
# anything is built. A release whose files are live and match is left as it is
# (exit 0). While another pass holds the claim nothing is built or uploaded
# here: this script waits until that pass's files are live, or takes the claim
# over once it is given up or silent for five minutes, and then replaces all
# four files. The claim is given up however this script ends. A release that
# cannot be read stops it: nothing is built or uploaded on a guess.
#
# The upload is scripts/release-upload.ts: one file at a time, a 408, a 429, a
# 5xx or a dropped connection tried again after a wait that doubles, each file
# checked by size and sha256 against what GitHub holds, latest.yml last, so a
# Windows install never reads a feed whose installer is not there yet. Then the
# release is read back as an install reads it, the installer whole, and files
# that do not match latest.yml are put right in the same run. The
# box's publish step runs this script from a clean tree at the release's tag
# when the Mac's pass left the release without its Windows files
# (src/main/server/publishWin.ts). TEMP_CODE_RELEASE_API and
# TEMP_CODE_RELEASE_WEB point it at a stand-in for GitHub (a proof's local
# server): gh is then never asked for a token.
#
# Its lines are release-publish.sh's (src/shared/releasePhases.ts):
#   phase › windows
#   phase ✓ windows 4m12s
#   phase ✗ windows 3m02s
#   proof ✗ windows <why, in one line>, log <path>
# The proof line makes a failure the app's notice beside a live release
# ("The proofs after v1.0.N are red: …"), never a failed release. Exits 0
# when the files are on the release (or built, on --dry-run), else 1.
#
# Adding files to a release does not make it Latest, and this script never
# publishes one; it still reads Latest before and after and puts it back if
# it moved (an older release published again took Latest on 2026-11-23).
set -e
cd "$(dirname "$0")/.."
# A release is always a whole build: a build-in-parts variable left in the shell goes (scripts/lib/buildParts.ts).
unset TEMP_CODE_BUILD_PARTS TEMP_CODE_BUILD_SOURCES
export PATH="$HOME/.cargo/bin:$HOME/.bun/bin:/opt/homebrew/bin:$PATH"

BUILT=0
DRY=0
AHEAD=0
UPLOAD_ONLY=0
ASIDE=0
DIST=dist
while [ $# -gt 0 ]; do
  case $1 in
    --built) BUILT=1 ;;
    --dry-run) DRY=1 ;;
    --ahead) AHEAD=1 ;;
    --upload-only) UPLOAD_ONLY=1 ;;
    --step-aside) ASIDE=1 ;;
    --dist) DIST=$2; shift ;;
    *) echo "usage: $0 [--built] [--dry-run] [--ahead] [--upload-only] [--step-aside] [--dist DIR]" >&2; exit 2 ;;
  esac
  shift
done

REPO="LandonDev/docket"
VERSION=$(sed -n 's/^  "version": "\(1\.0\.[0-9]*\)",$/\1/p' package.json)
SHA=$(git rev-parse HEAD)
# In the gate's state folder: this checkout's own, or the one the app names for a tree it removes after the run.
LOG="${TEMP_CODE_GATE_DIR:-$(git rev-parse --absolute-git-dir)/temp-code-gate}/windows.log"
mkdir -p "$(dirname "$LOG")"
: >"$LOG"
WHY=$(mktemp "${TMPDIR:-/tmp}/tc-win-why.XXXXXX")
RC=$(mktemp "${TMPDIR:-/tmp}/tc-win-rc.XXXXXX")
OUT=$(mktemp "${TMPDIR:-/tmp}/tc-win-out.XXXXXX")
# The claim this run holds (its file's id on the release), and the process that keeps it alive.
CLAIM=
HOLD=
let_go() {
  if [ -n "$HOLD" ]; then kill "$HOLD" 2>/dev/null || true; HOLD=; fi
}
cleanup() {
  let_go
  [ -z "$CLAIM" ] || bun scripts/release-upload.ts drop --tag "v$VERSION" --claim "$CLAIM" >>"$LOG" 2>&1 || true
  rm -f "$WHY" "$RC" "$OUT"
}
trap cleanup EXIT
# Stopped (the app's Stop, a restart): the claim is given up on the way out. Killed outright, it goes stale instead.
trap 'exit 143' TERM INT HUP

now() { date +%s; }
fmt() { if [ "$1" -ge 60 ]; then echo "$(($1 / 60))m$(($1 % 60))s"; else echo "$1s"; fi; }
T0=$(now)
echo "phase › windows"
fail() {
  echo "phase ✗ windows $(fmt $(( $(now) - T0 )))"
  echo "proof ✗ windows $1, log $LOG"
  exit 1
}

# One call of the uploader: its "windows: " lines to the reader as they come,
# the rest to the log, its last word on stderr to $WHY. Returns its status.
upload() {
  {
    rc=0
    bun scripts/release-upload.ts "$@" 2>"$WHY" || rc=$?
    echo "$rc" >"$RC"
  } | tee -a "$LOG" | grep --line-buffered '^windows: ' || true
  cat "$WHY" >>"$LOG"
  return "$(cat "$RC" | grep . || echo 1)"
}

# The release's Windows files claimed, before anything is built. Live already:
# exit 0, touching nothing. Another pass's: waited for, or left to it.
take() {
  TOOK=0
  if [ "$ASIDE" = 1 ]; then upload take --tag "v$VERSION" --out "$OUT" || TOOK=$?; else upload take --tag "v$VERSION" --out "$OUT" --wait || TOOK=$?; fi
  case $TOOK in
    0) CLAIM=$(cat "$OUT") ;;
    3)
      echo "phase ✓ windows $(fmt $(( $(now) - T0 )))"
      echo "windows: v$VERSION already has its Windows files; $1"
      exit 0
      ;;
    4)
      echo "phase – windows left to $(cat "$OUT")"
      exit 0
      ;;
    *) fail "$(tail -1 "$WHY")" ;;
  esac
}

# The release's Windows files are this run's from here on. A build takes
# minutes: the claim is kept alive beside it, until the upload does so itself.
own() {
  take "nothing built or uploaded"
  bun scripts/release-upload.ts hold --tag "v$VERSION" --claim "$CLAIM" --pid $$ </dev/null >>"$LOG" 2>&1 &
  HOLD=$!
}
# The release's own build: its files come from the commit its tag names.
at_tag() {
  [ "$(git rev-parse -q --verify "v$VERSION^{commit}")" = "$SHA" ] ||
    fail "HEAD is not v$VERSION: fetch that tag by its exact ref (git fetch --no-tags origin +refs/tags/v$VERSION:refs/tags/v$VERSION) and check it out in a clean tree first"
}

[ -n "$VERSION" ] || fail "package.json version is not 1.0.N"
if [ "$DRY" = 0 ] || [ "$AHEAD" = 1 ]; then
  if [ -n "$TEMP_CODE_RELEASE_API" ]; then
    # A stand-in for GitHub: the real token never goes to it.
    GH_TOKEN=${GH_TOKEN:-stand-in}
  else
    GH_TOKEN=${GH_TOKEN:-$(gh auth token 2>/dev/null || true)}
    [ -n "$GH_TOKEN" ] || fail "gh is not signed in"
  fi
  export GH_TOKEN
fi
if [ "$DRY" = 0 ] && [ "$AHEAD" = 0 ]; then
  bun scripts/release-upload.ts check --tag "v$VERSION" >>"$LOG" 2>"$WHY" || fail "$(tail -1 "$WHY")"
  at_tag
  own
fi

if [ "$UPLOAD_ONLY" = 1 ]; then
  bun scripts/win-stage.ts check-files "$DIST" "$VERSION" >>"$LOG" 2>&1 ||
    fail "--upload-only: $DIST does not hold $VERSION's four files as latest.yml names them"
else
  if [ "$BUILT" = 0 ]; then
    bun install --frozen-lockfile >>"$LOG" 2>&1 || fail "bun install failed"
    if [ "$AHEAD" = 1 ]; then
      # What needs no out/ is made while it is waited for; release-win.ts finds both done, or does them and says why not.
      bun scripts/win-stage.ts stage >>"$LOG" 2>&1 || true
      bun scripts/build-tc-computer-win.ts >>"$LOG" 2>&1 || true
      bun scripts/release-upload.ts out --tag "v$VERSION" --sha "$SHA" --until 2700 >>"$LOG" 2>"$WHY" ||
        fail "the release's out/ could not be used: $(tail -1 "$WHY")"
      echo "windows: made from the out/ v$VERSION's own publish built, there after $(fmt $(( $(now) - T0 )))"
    elif [ "$DRY" = 1 ]; then
      bunx electron-vite build >>"$LOG" 2>&1 || fail "electron-vite build failed"
    elif ! bun scripts/release-upload.ts out --tag "v$VERSION" --sha "$SHA" >>"$LOG" 2>"$WHY"; then
      echo "windows: the release's out/ could not be used ($(tail -1 "$WHY")); built here"
      bunx electron-vite build >>"$LOG" 2>&1 || fail "electron-vite build failed"
    fi
  fi
  # The draft is there by now: its publish made it before it built the app.
  [ "$DRY" = 1 ] || [ "$AHEAD" = 0 ] || own
  mkdir -p "$DIST"
  bun scripts/release-win.ts --dist "$DIST" --sha "$SHA" --log "$LOG" >/dev/null 2>"$WHY" ||
    fail "not built: $(tail -1 "$WHY")"
fi

if [ "$DRY" = 1 ]; then
  echo "phase ✓ windows $(fmt $(( $(now) - T0 )))"
  echo "windows: $VERSION's installer, zip and latest.yml built and checked in $DIST/; nothing uploaded"
  exit 0
fi

# Made beside the publish: nothing goes up before the release is live, and its
# tag must name the commit these files are from.
if [ "$AHEAD" = 1 ]; then
  echo "windows: $VERSION's files are made; they go up once the release is live"
  bun scripts/release-upload.ts check --tag "v$VERSION" --until 2700 >>"$LOG" 2>"$WHY" || fail "made, but $(tail -1 "$WHY")"
  T0=$(now)
  git fetch -q --no-tags origin "+refs/tags/v$VERSION:refs/tags/v$VERSION" >>"$LOG" 2>&1 || true
  at_tag
fi

# One file at a time, each tried again and checked; latest.yml last. Then the
# release read back, a mismatch put right, and Latest put back if adding files
# moved it. The claim lost on the way (this computer slept, and another pass
# took it over): nothing more is touched, and that pass is waited for.
while :; do
  PUT=0
  upload put --tag "v$VERSION" --claim "$CLAIM" ${HOLD:+--relieve "$HOLD"} --feed "$DIST/latest.yml" \
    "$DIST/temp-code-$VERSION-setup.exe" "$DIST/temp-code-$VERSION-setup.exe.blockmap" \
    "$DIST/Docket-$VERSION-win-x64.zip" || PUT=$?
  let_go
  [ "$PUT" != 0 ] || break
  [ "$PUT" = 5 ] || fail "$(tail -1 "$WHY")"
  CLAIM=
  echo "windows: $(tail -1 "$WHY")"
  take "the pass that took them over added them"
done

echo "phase ✓ windows $(fmt $(( $(now) - T0 )))"
echo "windows: https://github.com/$REPO/releases/download/v$VERSION/temp-code-$VERSION-setup.exe"
