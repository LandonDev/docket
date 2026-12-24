#!/usr/bin/env python3
"""box-sqlite-restore <snapshot dir> <new dir>: whole databases from a snapshot of sqlite-snapshot.sh.

An archive kept as the nightly file plus its changed threads is put back together
and checked against the snapshot; the rest are copied. The snapshot is only read,
and the new folder must not hold databases: stop the host, restore beside its data,
then swap by hand (docs/box.md "The copy before an update").
--in-place: the new folder already holds copies of the snapshot's files, each
nightly archive under its own name (scripts/perf/copy-snapshot.sh).
"""
import json
import pathlib
import shutil
import sqlite3
import sys


def put_together(changes, archive, want):
    """Make `archive`, a copy of the nightly file, the archive as it was when `changes` was written."""
    db = sqlite3.connect(archive.as_uri(), uri=True, isolation_level=None)
    try:
        db.execute('ATTACH ? AS c', (changes.as_uri() + '?mode=ro',))
        db.execute('BEGIN')
        db.execute('DELETE FROM main.events WHERE session_id IN (SELECT session_id FROM c.changed)')
        db.execute('INSERT INTO main.events SELECT * FROM c.events')
        db.execute('DELETE FROM main.events_fts WHERE rowid IN (SELECT id FROM c.fts_gone)')
        db.execute('INSERT INTO main.events_fts (rowid, text) SELECT id, text FROM c.fts_new')
        db.execute('COMMIT')
        db.execute('CREATE TEMP TABLE got AS SELECT session_id, count(*) AS n, min(seq) AS lo, max(seq) AS hi, sum(seq) AS seqs FROM main.events GROUP BY session_id')
        wrong = db.execute('''SELECT count(*) FROM (SELECT * FROM (SELECT * FROM got EXCEPT SELECT * FROM c.threads)
                              UNION ALL SELECT * FROM (SELECT * FROM c.threads EXCEPT SELECT * FROM got))''').fetchone()[0]
        counts = {'events': db.execute('SELECT count(*) FROM main.events').fetchone()[0],
                  'events_fts': db.execute('SELECT count(*) FROM main.events_fts_docsize').fetchone()[0]}
        if wrong or counts != want:
            raise RuntimeError(f'{archive.name}: the restored rows differ from the snapshot ({wrong} thread rows, {counts}, expected {want})')
        if db.execute('PRAGMA quick_check').fetchall() != [('ok',)]:
            raise RuntimeError(f'{archive.name}: quick_check failed')
    finally:
        db.close()


def main():
    args = [a for a in sys.argv[1:] if a != '--in-place']
    if len(args) != 2:
        sys.exit(__doc__)
    snapshot, out = (pathlib.Path(a).resolve() for a in args)
    manifest = json.loads((snapshot / 'manifest.json').read_text())
    if '--in-place' not in sys.argv:
        out.mkdir(mode=0o700, parents=True, exist_ok=True)
        if any(out.glob('*.db*')):
            sys.exit(f'ERROR: {out} already holds databases')
    for name, want in sorted(manifest['databases'].items()):
        changes = snapshot / name.replace('.db', '.changes.db')
        source = snapshot / name.replace('.db', '.nightly.db') if changes.is_file() else snapshot / name
        if '--in-place' not in sys.argv:
            shutil.copyfile(source, out / name)
        if changes.is_file():
            put_together(changes, out / name, want)
        print(f'restored {name}: {want.get("events", 0)} event rows')


if __name__ == '__main__':
    main()
