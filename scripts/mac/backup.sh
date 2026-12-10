#!/bin/bash
# Nightly Mac backup of the temp-code data dir to the R2 restic repo.
# Live SQLite files are never copied as files: each database is snapshotted
# with VACUUM INTO (one read transaction, so the app keeps writing) and the
# snapshot is what restic uploads. Secrets come from the login Keychain:
#   tempcode-restic       account landon          -> restic password
#   tempcode-r2-backups   account <access key id> -> R2 secret key
# Every Mac writes the one repo under a label of its own, mac-<short id> (the
# first six letters and digits of environment.json's id after env_, as
# src/shared/hostNames.ts shortEnvId), and forgets only its own snapshots, so
# one Mac's prune never drops another's day. Snapshots of the old shared label
# `mac` are left as they are.
set -euo pipefail
# BACKUP_TOOLS: a folder of stand-ins put first (scripts/mac/backupScripts.test.ts).
export PATH=${BACKUP_TOOLS:+$BACKUP_TOOLS:}/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin
data=${TEMP_CODE_DATA:-"$HOME/Library/Application Support/temp-code"}
staging=${TEMP_CODE_BACKUP_STAGING:-"$HOME/Library/Application Support/temp-code-backup-staging"}
export RESTIC_REPOSITORY=${TEMP_CODE_BACKUP_REPO:-s3:https://6d0588686eec76c3b1ceccc6205ee083.r2.cloudflarestorage.com/tempcode-backups/mac}
export AWS_DEFAULT_REGION=auto
export RESTIC_PASSWORD; RESTIC_PASSWORD=$(security find-generic-password -s tempcode-restic -a landon -w)
export AWS_ACCESS_KEY_ID; AWS_ACCESS_KEY_ID=$(security find-generic-password -s tempcode-r2-backups | sed -n 's/.*"acct"<blob>="\(.*\)"/\1/p')
export AWS_SECRET_ACCESS_KEY; AWS_SECRET_ACCESS_KEY=$(security find-generic-password -s tempcode-r2-backups -a "$AWS_ACCESS_KEY_ID" -w)
[[ -n $RESTIC_PASSWORD && -n $AWS_ACCESS_KEY_ID && -n $AWS_SECRET_ACCESS_KEY ]] || { echo 'ERROR: Keychain items missing' >&2; exit 1; }
[[ -d $data ]] || { echo "ERROR: no data dir at $data" >&2; exit 1; }
# The real folder: since the move to Docket's names (docs/agents/docket-data-move.md) temp-code is a
# link to Docket, and restic keeps a link as a link.
data=$(cd -P -- "$data" && pwd)
env_id=$(sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\(env_[^"]*\)".*/\1/p' "$data/environment.json" 2>/dev/null || true)
env_id=${env_id%%$'\n'*}
short=${env_id#env_}; short=${short//[^A-Za-z0-9]/}; short=${short:0:6}
[[ -n $short ]] || { echo "ERROR: no environment id in $data/environment.json: open Docket once first" >&2; exit 1; }
host="mac-$short"

mkdir -p "$staging"
if ! mkdir "$staging/.lock" 2>/dev/null; then echo 'another backup is running' >&2; exit 1; fi
cleanup() { rm -rf "$staging/.lock" "$staging/sqlite"; }
trap cleanup EXIT
echo "[$(date '+%F %T')] backup start as $host"

rm -rf "$staging/sqlite"; mkdir -p "$staging/sqlite"
for db in "$data"/*.db; do
  # temp-code.db is a link to docket.db since the move: one snapshot each.
  [[ -f $db && ! -L $db ]] || continue
  name=$(basename "$db"); tmp="$staging/sqlite/.tmp-$name"
  sqlite3 "$db" "VACUUM INTO '$tmp'"
  [[ $(sqlite3 "$tmp" 'PRAGMA quick_check') == ok ]] || { echo "ERROR: snapshot of $name failed its check" >&2; exit 1; }
  mv "$tmp" "$staging/sqlite/$name"
  echo "snapshot $name $(du -h "$staging/sqlite/$name" | cut -f1)"
done

# A data dir the history move left behind (temp-code.moved-<date>, see
# docs/history-move.md) has no writer, so its database files go up as they
# are; it stays covered until the user removes it.
moved=()
for dir in "$(dirname "$data")"/temp-code.moved-*; do [[ -d $dir ]] && moved+=("$dir"); done
# Files' previews are pictures of files made again on demand (docs/agents/work-files.md "Previews"): left out.
# So is every live Office session (docs/agents/work-office-live.md "What TempCode keeps"): Purdue's files stay off the backup.
excludes=()
for dir in "$data" ${moved[@]+"${moved[@]}"}; do
  excludes+=(--exclude "$dir/Cache" --exclude "$dir/Code Cache" --exclude "$dir/GPUCache"
    --exclude "$dir/DawnCache" --exclude "$dir/DawnWebGPUCache" --exclude "$dir/DawnGraphiteCache"
    --exclude "$dir/blob_storage" --exclude "$dir/Crashpad" --exclude "$dir/Service Worker"
    --exclude "$dir/work-files/previews" --exclude "$dir/work-files/preview-scratch"
    --exclude "$dir/Partitions/office-live-*")
done
restic backup --host "$host" --tag daily --quiet \
  --exclude "$data/*.db" --exclude "$data/*.db-wal" --exclude "$data/*.db-shm" --exclude "$data/*.db-journal" \
  "${excludes[@]}" \
  "$data" ${moved[@]+"${moved[@]}"} "$staging/sqlite"
restic forget --host "$host" --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune --quiet
restic check --quiet
echo "[$(date '+%F %T')] backup done: $(restic snapshots --host "$host" --latest 1 --compact 2>/dev/null | tail -1)"
