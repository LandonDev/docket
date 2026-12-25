#!/usr/bin/env bash
# box-tmp-keep, before each nightly clean-up of /tmp: writes the lines that
# keep the git worktrees standing there, the folder each running process works
# in, and the whole top folder of a program run from there. Every odd character becomes `?`, which tmpfiles
# matches to any one character. If this fails, the clean-up does not run.
set -euo pipefail
shopt -s nullglob
export LC_ALL=C
OUT=${1:-/run/tmpfiles.d/tmp-in-use.conf}
REPOS=${2:-/srv/agents/work}
trees=("$REPOS"/*/.git/worktrees/*/gitdir "$REPOS"/*/*/.git/worktrees/*/gitdir)
mkdir -p "$(dirname "$OUT")"
{
  ((${#trees[@]} == 0)) || sed 's|/\.git$||' "${trees[@]}"
  # A process that ends meanwhile has no link left to read.
  readlink /proc/[0-9]*/cwd || true
  { readlink /proc/[0-9]*/exe || true; } | sed 's|^\(/tmp/[^/]*\)/.*|\1|'
} | sed -n 's/[^A-Za-z0-9_./-]/?/g; s|^/tmp/.|x &|p' | sort -u > "$OUT.new"
mv -f "$OUT.new" "$OUT"
