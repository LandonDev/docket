import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { coldPathFor, openDb } from '../../src/main/server/db'
import { TurnIndex } from '../../src/main/server/turnIndex'

/**
 * The copy before each box update, on small databases with the app's own schema: the archive is kept as last night's
 * file and the threads changed since, and sqlite-restore.py must give back every archived row from the two.
 */
const script = readFileSync(join(import.meta.dirname, 'sqlite-snapshot.sh'), 'utf8')
const python = script.slice(script.indexOf("<<'PY'\n") + 6, script.indexOf('\nPY\n'))

let root: string
let data: string
let nightly: string
let db: DatabaseSync

function run(args: string[], input?: string): string {
  const r = spawnSync('python3', args, { encoding: 'utf8', input, timeout: 60_000 })
  if (r.status !== 0) throw new Error(r.stderr)
  return r.stdout
}
/** The script's Python alone: root, runuser and the locks are the rehearsal's (test-history-maintenance.py). */
function snapshot(name: string, base = ''): string {
  const target = join(root, name)
  mkdirSync(target)
  run(['-', data, target, base], python)
  return target
}
function restore(from: string): string {
  const out = `${from}-restored`
  run([join(import.meta.dirname, 'sqlite-restore.py'), from, out])
  return out
}

const payload = (thread: string, seq: number): string => JSON.stringify({ type: 'assistant-text', text: `${thread} word${seq} ${'x'.repeat(200)}` })
const ordinals = new Map<string, number>()
/** Archive rows of a thread, as moveToCold leaves them: the event rows and their search text. */
function archive(thread: string, from: number, to: number): void {
  if (!ordinals.has(thread)) ordinals.set(thread, ordinals.size + 1)
  const event = db.prepare('INSERT INTO cold.events (session_id, seq, ts, payload) VALUES (?, ?, ?, ?)')
  const text = db.prepare('INSERT INTO cold.events_fts (rowid, text) VALUES (?, ?)')
  db.exec('BEGIN')
  for (let seq = from; seq <= to; seq++) {
    event.run(thread, seq, 1000 + seq, payload(thread, seq))
    text.run((BigInt(ordinals.get(thread)!) << 32n) | BigInt(seq), `${thread} word${seq}`)
  }
  db.exec('COMMIT')
}
/** A thread leaves the archive (reopened, moved or deleted). */
function leave(thread: string): void {
  const lo = BigInt(ordinals.get(thread)!) << 32n
  db.prepare('DELETE FROM cold.events WHERE session_id = ?').run(thread)
  db.prepare('DELETE FROM cold.events_fts WHERE rowid >= ? AND rowid <= ?').run(lo, lo | 0xffffffffn)
}
const lastRowid = (file: string): number => {
  const at = new DatabaseSync(file, { readOnly: true })
  const n = (at.prepare('SELECT max(rowid) AS n FROM events').get() as { n: number }).n
  at.close()
  return n
}
/** Every archived row and every row of search text, and what a search finds. */
function contents(file: string): unknown {
  const at = new DatabaseSync(file, { readOnly: true })
  const all = {
    events: at.prepare('SELECT session_id, seq, ts, payload FROM events ORDER BY session_id, seq').all(),
    text: at.prepare('SELECT CAST(rowid AS TEXT) AS id, text FROM events_fts ORDER BY rowid').all(),
    found: at.prepare(`SELECT CAST(rowid AS TEXT) AS id FROM events_fts WHERE events_fts MATCH 'word3' ORDER BY rowid`).all()
  }
  at.close()
  return all
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'tc-snapshot-'))
  data = join(root, 'data')
  mkdirSync(data)
  ordinals.clear()
  db = openDb(join(data, 'docket.db'))
  new TurnIndex(db)
  archive('old', 1, 2000)
  archive('grows', 1, 50)
  archive('deleted', 1, 40)
  archive('newest', 1, 30)
  nightly = snapshot('nightly')
})
afterEach(() => {
  db.close()
  rmSync(root, { recursive: true, force: true })
})

describe('the copy before a box update', () => {
  const cold = (): string => coldPathFor(join(data, 'docket.db'))

  it('restores every archived row from the nightly copy and the changed threads', () => {
    archive('grows', 51, 60)
    archive('added', 1, 25)
    leave('deleted')
    const copy = snapshot('update', nightly)
    expect(readdirSync(copy).sort()).toEqual(['docket-cold.changes.db', 'docket-cold.nightly.db', 'docket.db', 'manifest.json'])
    expect(statSync(join(copy, 'docket-cold.nightly.db')).ino).toBe(statSync(join(nightly, 'docket-cold.db')).ino)
    expect(statSync(join(copy, 'docket-cold.changes.db')).size).toBeLessThan(statSync(join(nightly, 'docket-cold.db')).size / 4)
    const before = contents(cold())
    // The next night replaces the nightly folder; this copy still has its file.
    rmSync(nightly, { recursive: true })
    expect(contents(join(restore(copy), 'docket-cold.db'))).toEqual(before)
  })

  it('keeps rows archived into rowids a reopened thread gave back', () => {
    const last = lastRowid(join(nightly, 'docket-cold.db'))
    leave('newest')
    archive('added', 1, 20)
    // The case "rowids above the last one" would lose: every new row is at or under it.
    expect(lastRowid(cold())).toBeLessThanOrEqual(last)
    const out = restore(snapshot('update', nightly))
    expect(contents(join(out, 'docket-cold.db'))).toEqual(contents(cold()))
  })

  it('writes no thread when nothing changed', () => {
    const copy = snapshot('update', nightly)
    const changes = new DatabaseSync(join(copy, 'docket-cold.changes.db'), { readOnly: true })
    expect(changes.prepare('SELECT count(*) AS n FROM events').get()).toEqual({ n: 0 })
    expect(changes.prepare('SELECT count(*) AS n FROM changed').get()).toEqual({ n: 0 })
    changes.close()
    expect(contents(join(restore(copy), 'docket-cold.db'))).toEqual(contents(cold()))
  })

  it.each([
    ['there is no nightly copy', () => rmSync(nightly, { recursive: true })],
    ['the nightly copy is over a day old', () => utimesSync(join(nightly, 'manifest.json'), new Date(), new Date(Date.now() - 27 * 3600_000))],
    ['the archive has a table the step does not know', () => db.exec('CREATE TABLE cold.more (n INTEGER)')],
    ['a column was added since', () => db.exec(`ALTER TABLE cold.events ADD COLUMN extra TEXT`)]
  ])('copies the archive whole when %s', (_why, change) => {
    change()
    const copy = snapshot('update', nightly)
    expect(existsSync(join(copy, 'docket-cold.db'))).toBe(true)
    expect(existsSync(join(copy, 'docket-cold.changes.db'))).toBe(false)
    expect(contents(join(restore(copy), 'docket-cold.db'))).toEqual(contents(cold()))
  })

  it('refuses a restore whose rows are not the snapshot\'s, and one over databases', () => {
    archive('added', 1, 25)
    const copy = snapshot('update', nightly)
    const changes = new DatabaseSync(join(copy, 'docket-cold.changes.db'))
    changes.exec(`DELETE FROM events WHERE session_id = 'added' AND seq = 7`)
    changes.close()
    expect(() => restore(copy)).toThrow('the restored rows differ from the snapshot')
    expect(() => run([join(import.meta.dirname, 'sqlite-restore.py'), copy, data])).toThrow('already holds databases')
  })
})
