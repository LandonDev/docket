#!/bin/sh
# The Windows files of the published release at HEAD (v1.0.N): the unsigned
# installer, its blockmap, the zip and latest.yml, the feed file a Windows
# install reads, made by scripts/release-win.ts and added to the release.
# release-publish.sh runs it once the Mac's release is live, so nothing here
# can hold back or fail the Mac's; by hand it adds the files to a release
# that went out without them, from that release's own tag.
#
#   scripts/release-publish-win.sh [--built] [--dry-run] [--upload-only] [--dist DIR]
#     --built        out/ is already HEAD's build (release-publish.sh's own)
#     --dry-run      build and check; nothing uploaded, GitHub never asked
#     --upload-only  DIR already holds this version's four files (a run whose
#                    upload failed): they are checked against latest.yml and
#                    uploaded; nothing is built
#     --dist DIR     where the files are made and read (default dist)
#
# A release that already has its Windows files (the Mac's own pass got there
# first, or a run before this one), read before the build and again right
# before the upload, is left as it is: nothing is built or uploaded twice, and
# the script exits 0. A release that cannot be read stops the script: nothing
# is built or uploaded on a guess.
#
# The upload is scripts/release-upload.ts: one file at a time, a 408, a 429, a
# 5xx or a dropped connection tried again after a wait that doubles, each file
# checked by size and sha256 against what GitHub holds, latest.yml last, so a
# Windows install never reads a feed whose installer is not there yet. The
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
UPLOAD_ONLY=0
DIST=dist
while [ $# -gt 0 ]; do
  case $1 in
    --built) BUILT=1 ;;
    --dry-run) DRY=1 ;;
    --upload-only) UPLOAD_ONLY=1 ;;
    --dist) DIST=$2; shift ;;
    *) echo "usage: $0 [--built] [--dry-run] [--upload-only] [--dist DIR]" >&2; exit 2 ;;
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
trap 'rm -f "$WHY"' EXIT

now() { date +%s; }
fmt() { if [ "$1" -ge 60 ]; then echo "$(($1 / 60))m$(($1 % 60))s"; else echo "$1s"; fi; }
T0=$(now)
echo "phase › windows"
fail() {
  echo "phase ✗ windows $(fmt $(( $(now) - T0 )))"
  echo "proof ✗ windows $1, log $LOG"
  exit 1
}

# The Windows half already there and whole (latest.yml names an installer that
# matches its sha512): exit 0, touching nothing. Not there: go on. Unread: stop,
# since a build on a guess could replace the files another pass just made.
already_live() {
  LIVE=0
  bun scripts/release-upload.ts live --tag "v$VERSION" --feed latest.yml >>"$LOG" 2>"$WHY" || LIVE=$?
  case $LIVE in
    0)
      echo "phase ✓ windows $(fmt $(( $(now) - T0 )))"
      echo "windows: v$VERSION already has its Windows files; $1"
      exit 0
      ;;
    1) ;;
    *) fail "the release's Windows files could not be read ($(tail -1 "$WHY")); nothing built or uploaded" ;;
  esac
}

[ -n "$VERSION" ] || fail "package.json version is not 1.0.N"
if [ "$DRY" = 0 ]; then
  if [ -n "$TEMP_CODE_RELEASE_API" ]; then
    # A stand-in for GitHub: the real token never goes to it.
    GH_TOKEN=${GH_TOKEN:-stand-in}
  else
    GH_TOKEN=${GH_TOKEN:-$(gh auth token 2>/dev/null || true)}
    [ -n "$GH_TOKEN" ] || fail "gh is not signed in"
  fi
  export GH_TOKEN
  bun scripts/release-upload.ts check --tag "v$VERSION" >>"$LOG" 2>"$WHY" || fail "$(tail -1 "$WHY")"
  # The release's own build: its files come from the commit its tag names.
  [ "$(git rev-parse -q --verify "v$VERSION^{commit}")" = "$SHA" ] ||
    fail "HEAD is not v$VERSION: fetch that tag by its exact ref (git fetch --no-tags origin +refs/tags/v$VERSION:refs/tags/v$VERSION) and check it out in a clean tree first"
  already_live "nothing built or uploaded"
fi

if [ "$UPLOAD_ONLY" = 1 ]; then
  bun scripts/win-stage.ts check-files "$DIST" "$VERSION" >>"$LOG" 2>&1 ||
    fail "--upload-only: $DIST does not hold $VERSION's four files as latest.yml names them"
else
  if [ "$BUILT" = 0 ]; then
    bun install --frozen-lockfile >>"$LOG" 2>&1 || fail "bun install failed"
    bunx electron-vite build >>"$LOG" 2>&1 || fail "electron-vite build failed"
  fi
  mkdir -p "$DIST"
  bun scripts/release-win.ts --dist "$DIST" --sha "$SHA" --log "$LOG" >/dev/null 2>"$WHY" ||
    fail "not built: $(tail -1 "$WHY")"
fi

if [ "$DRY" = 1 ]; then
  echo "phase ✓ windows $(fmt $(( $(now) - T0 )))"
  echo "windows: $VERSION's installer, zip and latest.yml built and checked in $DIST/; nothing uploaded"
  exit 0
fi

# One file at a time, each tried again and checked; latest.yml last. Then the
# feed read back, and Latest put back if adding files moved it.
# Read again right before the upload: the Mac's own pass may have added the
# files while this one built, and its files are never replaced by this one's.
already_live "another pass added them while this one built; nothing uploaded"
RC=$(mktemp "${TMPDIR:-/tmp}/tc-win-rc.XXXXXX")
trap 'rm -f "$WHY" "$RC"' EXIT
{
  rc=0
  bun scripts/release-upload.ts put --tag "v$VERSION" --feed "$DIST/latest.yml" \
    "$DIST/temp-code-$VERSION-setup.exe" "$DIST/temp-code-$VERSION-setup.exe.blockmap" \
    "$DIST/Docket-$VERSION-win-x64.zip" 2>"$WHY" || rc=$?
  echo "$rc" >"$RC"
} | tee -a "$LOG" | grep --line-buffered '^windows: ' || true
cat "$WHY" >>"$LOG"
[ "$(cat "$RC")" = 0 ] || fail "$(tail -1 "$WHY")"

echo "phase ✓ windows $(fmt $(( $(now) - T0 )))"
echo "windows: https://github.com/$REPO/releases/download/v$VERSION/temp-code-$VERSION-setup.exe"
