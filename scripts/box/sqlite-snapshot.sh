#!/usr/bin/env bash
# box-sqlite-snapshot <data dir> <target> [<nightly copy>]
# Caller holds /run/lock/box-backup.lock. VACUUM reads a consistent database
# while the live host keeps writing. Publish the generation only when all pass.
# With a nightly copy, the archive (docket-cold.db, nine tenths of the bytes) is
# kept as a hard link to that night's file plus the threads whose rows differ
# from it; sqlite-restore.py puts the two together. docs/box.md "The copy before an update".
set -euo pipefail
umask 077
[[ $EUID == 0 && ( $# == 2 || $# == 3 ) ]] || exit 2
data=$1 target=$2 nightly=${3:-}
parent=$(dirname "$target")
install -d -m 700 -o agents -g agents "$parent"
staging=$(mktemp -d "$parent/.tmp-snapshot-XXXXXX")
chown agents:agents "$staging"
trap 'rm -rf -- "$staging"' EXIT
runuser -u agents -- python3 - "$data" "$staging" "$nightly" <<'PY'
import json, os, pathlib, sqlite3, sys, time, uuid
# temp-code.db is a link to docket.db since the move to Docket's names: one copy each.
files = sorted(f for f in pathlib.Path(sys.argv[1]).glob('*.db') if not f.is_symlink())
if not files:
    raise RuntimeError('no SQLite databases to snapshot')
staging = pathlib.Path(sys.argv[2])
nightly = pathlib.Path(sys.argv[3]) if sys.argv[3] else None
manifest = {'version': 1, 'generation': uuid.uuid4().hex, 'databases': {}}
# All the archive holds. A table this step does not know means a whole copy.
ARCHIVE = {'events', 'events_fts', 'events_fts_config', 'events_fts_content', 'events_fts_data', 'events_fts_docsize', 'events_fts_idx'}
# The nightly timer spreads its start over 20 minutes, so a day-old copy may be a little over a day old.
NIGHTLY_MAX_AGE = 26 * 3600

def quick_check(db, name):
    if db.execute('PRAGMA quick_check').fetchall() != [('ok',)]:
        raise RuntimeError(f'{name}: quick_check failed')

def changes_since(source, base, dest):
    """Write to dest every thread of the archive whose rows are not the base's. None when only a whole copy will do."""
    made = base.parent / 'manifest.json'
    if not base.is_file() or not made.is_file() or time.time() - made.stat().st_mtime > NIGHTLY_MAX_AGE:
        return None
    db = sqlite3.connect(dest.as_uri(), uri=True, timeout=60, isolation_level=None)
    try:
        db.execute('ATTACH ? AS live', (source.as_uri() + '?mode=ro',))
        db.execute('ATTACH ? AS base', (base.as_uri() + '?mode=ro',))
        # One read transaction: the threads compared are the threads copied.
        db.execute('BEGIN')
        schema = {s: db.execute(f'SELECT type, name, tbl_name, sql FROM {s}.sqlite_master ORDER BY type, name').fetchall() for s in ('live', 'base')}
        if schema['live'] != schema['base'] or {name for kind, name, *_ in schema['live'] if kind == 'table'} != ARCHIVE:
            return None
        # Rows leave the archive too (a thread reopened, moved or deleted), and SQLite then gives their rowids out
        # again, so "every rowid above the last one" would miss rows. A row is never changed once written: a thread
        # with the same count, seqs and rowids is the same thread. The primary key's index answers all of it.
        for s in ('live', 'base'):
            db.execute(f'''CREATE TEMP TABLE {s}_threads AS SELECT session_id, count(*) AS n, min(seq) AS lo, max(seq) AS hi,
                           sum(seq) AS seqs, sum(rowid) AS places FROM {s}.events GROUP BY session_id''')
        db.execute('CREATE TABLE main.threads AS SELECT session_id, n, lo, hi, seqs FROM live_threads')
        db.execute('''CREATE TABLE main.changed AS
            SELECT session_id FROM (SELECT * FROM live_threads EXCEPT SELECT * FROM base_threads)
            UNION SELECT session_id FROM (SELECT * FROM base_threads EXCEPT SELECT * FROM live_threads)''')
        db.execute('CREATE TABLE main.events AS SELECT * FROM live.events WHERE session_id IN (SELECT session_id FROM main.changed)')
        # The search text's id is the thread and the seq, never given out twice.
        db.execute('CREATE TABLE main.fts_gone AS SELECT id FROM base.events_fts_docsize WHERE id NOT IN (SELECT id FROM live.events_fts_docsize)')
        db.execute('CREATE TABLE main.fts_new AS SELECT id, c0 AS text FROM live.events_fts_content WHERE id NOT IN (SELECT id FROM base.events_fts_docsize)')
        counts = {'events': db.execute('SELECT coalesce(sum(n), 0) FROM main.threads').fetchone()[0],
                  'events_fts': db.execute('SELECT count(*) FROM live.events_fts_docsize').fetchone()[0]}
        db.execute('COMMIT')
        quick_check(db, dest.name)
        return counts
    finally:
        db.close()

for source in files:
    if nightly and source.stem.endswith('-cold'):
        dest = staging / f'{source.stem}.changes.db'
        base = nightly / source.name
        counts = changes_since(source, base, dest)
        if counts:
            # The link keeps that night's file for as long as this copy, after the next night replaces it.
            os.link(base, staging / f'{source.stem}.nightly.db')
            manifest['databases'][source.name] = counts
            print(f'snapshot {source.name} {dest.stat().st_size} bytes of changed threads, on the nightly copy')
            continue
        dest.unlink(missing_ok=True)
        print(f'snapshot {source.name}: no nightly copy to build on, copied whole')
    dest = staging / source.name
    with sqlite3.connect(source.as_uri() + '?mode=ro', uri=True, timeout=60) as db:
        db.execute('VACUUM INTO ?', (str(dest),))
    with sqlite3.connect(dest) as db:
        quick_check(db, source.name)
        counts = {'sqlite_master': db.execute('SELECT count(*) FROM sqlite_master').fetchone()[0]}
        for (name,) in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"):
            quoted = '"' + name.replace('"', '""') + '"'
            counts[name] = db.execute(f'SELECT count(*) FROM {quoted}').fetchone()[0]
        manifest['databases'][source.name] = counts
    print(f'snapshot {source.name} {dest.stat().st_size} bytes')
(staging / 'manifest.json').write_text(json.dumps(manifest, sort_keys=True) + '\n')
print('snapshot generation=' + manifest['generation'])
PY
# No consumer can see a partial snapshot. The daily target is replaced while
# its lock is held; dated pre-update targets do not already exist.
if [[ -e $target ]]; then rm -rf -- "$target"; fi
mv "$staging" "$target"
