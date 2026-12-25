#!/usr/bin/env bash
# Daily box backup to the R2 restic repo (box-backup.service, prod.slice).
# temp-code's SQLite files are never copied live: each is snapshotted with
# VACUUM INTO as the agents user (one read transaction; the app keeps writing)
# into /srv/agents/backups/sqlite, and the live files are excluded. Postgres
# dumps come from prod-postgres-backup.timer into /srv/prod/backups/postgres.
set -euo pipefail
umask 077
source /etc/restic/box.env
export RESTIC_REPOSITORY RESTIC_PASSWORD_FILE AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_DEFAULT_REGION
for name in RESTIC_REPOSITORY RESTIC_PASSWORD_FILE AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do
  value=${!name:-}
  [[ -n $value && $value != *REPLACE* ]] || { echo "ERROR: configure $name in /etc/restic/box.env" >&2; exit 1; }
done
[[ -s $RESTIC_PASSWORD_FILE ]] || { echo 'ERROR: restic password file missing' >&2; exit 1; }
exec 9>/run/lock/box-backup.lock
flock -n 9 || { echo 'another backup is running' >&2; exit 1; }

data=${BOX_TEMP_CODE_DATA:-/srv/agents/temp-code-data}
snap=/srv/agents/backups/sqlite
/usr/local/sbin/box-sqlite-snapshot "$data" "$snap"

# The Servers service (docs/agents/servers.md "If the box is lost"): its database and the key file that seals its keys,
# copied by its own user into a folder of its own that no thread reads. Only the copies go up, never the live files.
# A copy that fails still lets the rest be backed up, and fails this run at its end.
servers=/var/lib/docket-servers
servers_paths=() servers_failed=0
if [[ -f $servers/servers.db ]]; then
  if runuser -u docket-servers -- python3 - "$servers" <<'PY'
import os, pathlib, shutil, sqlite3, sys
here = pathlib.Path(sys.argv[1])
new, old = here / 'backup.new', here / 'backup'
shutil.rmtree(new, ignore_errors=True)
new.mkdir(mode=0o700)
with sqlite3.connect(here / 'servers.db', timeout=60) as db:
    db.execute('VACUUM INTO ?', (str(new / 'servers.db'),))
with sqlite3.connect(new / 'servers.db') as db:
    if db.execute('PRAGMA quick_check').fetchall() != [('ok',)]:
        raise RuntimeError('servers.db: quick_check failed')
for seal in here.glob('seal-*.key'):
    shutil.copy2(seal, new / seal.name)
shutil.rmtree(old, ignore_errors=True)
os.replace(new, old)
PY
  then servers_paths=("$servers/backup")
  else servers_failed=1; echo 'ERROR: the copy of the Servers service failed' >&2; fi
fi

# Exit 3 is a saved snapshot without the files restic could not read, most often temp files gone while it read. Restic
# names each one; the old snapshots are still thinned and the repository checked. Any other code ends the run here.
code=0
restic backup --host tempcode-box --tag daily --quiet \
  --exclude-file=/etc/restic/excludes /srv/agents /srv/prod /etc "${servers_paths[@]}" || code=$?
case $code in
  0) ;;
  3) echo 'WARNING: the snapshot is saved without the files restic names above' >&2 ;;
  *) echo "ERROR: restic backup ended with exit code $code" >&2; exit "$code" ;;
esac
restic forget --host tempcode-box --keep-daily 7 --keep-weekly 4 --keep-monthly 6 --prune --quiet
restic check --quiet
echo "backup done: $(restic snapshots --host tempcode-box --latest 1 --compact 2>/dev/null | tail -1)"
((servers_failed == 0)) || exit 1
