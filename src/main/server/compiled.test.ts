import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AddonStore } from './addonStore'
import { COMPILED_MAX, compiled } from './compiled'
import { openDb } from './db'
import { Rekeys, type RekeysDeps } from './devices/rekey'
import { createReviewStore, type NewReview } from './reviews/store'
import { ThreadResources, type ThreadResourcesDeps } from './threadResources'
import { wordStoreDocs } from './work/files/imports'
import { ensureFilesTables } from './work/files/tables'
import type { WorkCtx } from './work/modules'
import { ensureCatalog } from './work/projects/catalog'
import { filing, shipOf } from './work/projects/filing'
import type { ProjectMeta, WorkspaceMeta } from '@shared/domain'

let dir: string
let path: string
let db: DatabaseSync
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-compiled-'))
  path = join(dir, 'a.db')
  db = new DatabaseSync(path)
  db.exec(`CREATE TABLE t(id TEXT, a INT); INSERT INTO t VALUES ('x', 1)`)
})
afterEach(() => {
  if (db.isOpen) db.close()
  rmSync(dir, { recursive: true, force: true })
})

const SQL = 'SELECT * FROM t WHERE id = ?'

describe('a read compiled once', () => {
  it('is compiled at its first ask alone, and each ask sees the newest rows', () => {
    const prepare = vi.spyOn(db, 'prepare')
    for (let i = 0; i < 20; i++) {
      db.exec(`UPDATE t SET a = ${i}`)
      expect(compiled(db, SQL).all('x')).toEqual([{ id: 'x', a: i }])
    }
    expect(prepare.mock.calls.filter(([sql]) => sql === SQL)).toHaveLength(1)
  })

  // node:sqlite reads the columns' count before SQLite compiles again: a statement kept past these misses a column or throws.
  it.each(['get', 'all'] as const)('reads the table as it is right after its schema moved: %s', (how) => {
    const read = (): unknown => [compiled(db, SQL)[how]('x')].flat()
    expect(read()).toEqual([{ id: 'x', a: 1 }])
    db.exec('ALTER TABLE t ADD COLUMN b INT DEFAULT 7')
    expect(read()).toEqual([{ id: 'x', a: 1, b: 7 }])
    db.exec('ALTER TABLE t DROP COLUMN a')
    expect(read()).toEqual([{ id: 'x', b: 7 }])
    db.exec('ALTER TABLE t ADD COLUMN c INT DEFAULT 8')
    expect(read()).toEqual([{ id: 'x', b: 7, c: 8 }])
    db.exec('BEGIN; ALTER TABLE t DROP COLUMN c')
    expect(read()).toEqual([{ id: 'x', b: 7 }])
    db.exec('ROLLBACK')
    expect(read()).toEqual([{ id: 'x', b: 7, c: 8 }])
    db.exec('DROP TABLE t')
    expect(read).toThrow('no such table: t')
    db.exec(`CREATE TABLE t(id TEXT, z INT); INSERT INTO t VALUES ('x', 9)`)
    expect(read()).toEqual([{ id: 'x', z: 9 }])
  })

  // The version goes back with a rollback, and the next change takes the same number again.
  it('keeps nothing from inside a transaction, whose schema can be undone', () => {
    const read = (): unknown => compiled(db, SQL).all('x')
    db.exec('BEGIN; DROP TABLE t; CREATE TABLE t(id TEXT, x INT, y INT)')
    expect(read()).toEqual([])
    db.exec('ROLLBACK; CREATE TABLE u(a); CREATE TABLE v(a)')
    expect(read()).toEqual([{ id: 'x', a: 1 }])
  })

  // Here node:sqlite's `all` misses the new column once even on a statement just compiled: no worse than that, and right after.
  it.each(['get', 'all'] as const)('answers as a new statement does when another connection moved the schema: %s', (how) => {
    const [plain, other] = [new DatabaseSync(path), new DatabaseSync(path)]
    const both = (): unknown[] => [compiled(db, SQL)[how]('x'), plain.prepare(SQL)[how]('x')]
    both()
    other.exec('ALTER TABLE t ADD COLUMN b INT DEFAULT 7')
    const [kept, fresh] = both()
    expect(kept).toEqual(fresh)
    expect(both().map((r) => [r].flat())).toEqual([[{ id: 'x', a: 1, b: 7 }], [{ id: 'x', a: 1, b: 7 }]])
    plain.close()
    other.close()
  })

  it('is dropped with a closed database, and compiled again if it opens', () => {
    const first = compiled(db, SQL)
    first.all('x')
    db.close()
    expect(() => compiled(db, SQL)).toThrow('database is not open')
    db.open()
    expect(compiled(db, SQL) === first).toBe(false)
    db.close()
    // Closed and opened with no ask between.
    db.open()
    expect(compiled(db, SQL).all('x')).toEqual([{ id: 'x', a: 1 }])
  })

  it('keeps no more than its bound: a text past it runs and is not kept', () => {
    const at = (i: number): string => `SELECT ${i} AS n`
    for (let i = 0; i < COMPILED_MAX + 5; i++) expect(compiled(db, at(i)).get()).toEqual({ n: i })
    expect(compiled(db, at(0))).toBe(compiled(db, at(0)))
    expect(compiled(db, at(COMPILED_MAX))).not.toBe(compiled(db, at(COMPILED_MAX)))
  })
})

it('the reads asked many times a second compile nothing after their first ask', () => {
  const host = openDb(':memory:')
  ensureFilesTables(host)
  ensureCatalog(host)
  host.exec(`INSERT INTO work_files_word (workspace_id, host, path, name, version, doc, at) VALUES ('w', 'env_a', '/a.docx', 'a', '1', '/data/work-files/word/a', 1)`)
  host.exec(`INSERT INTO workspace_projects (id, sector, name, state, steps, rules, updated_at) VALUES ('wp', 'purdue', 'P', 'active', '[]', '', 1);
    INSERT INTO workspace_project_members (project_id, kind, ref) VALUES ('wp', 'lifeos', 'l')`)
  const reviews = createReviewStore(host)
  reviews.create({ id: 'r', sessionId: 's', subject: {}, askedBy: 'thread', recipeId: 'council', recipe: {}, skips: [], workKind: 'plumbing', builder: {}, state: 'reading', createdAt: 1, imported: false, masterId: null, projectId: null, workspaceId: null, linkId: null, askerId: null, until: null, note: null, endedAt: null } as unknown as NewReview)
  const addons = new AddonStore(host)
  const rekeys = new Rekeys(host, {} as RekeysDeps)
  const resources = new ThreadResources({ db: host } as ThreadResourcesDeps)
  const ctx = { db: host, host: 'env_a', enabled: () => true, lifeos: {} } as unknown as WorkCtx
  const spaces = [{ id: 'job', kind: 'work', sector: 'purdue' }, { id: 'code' }] as WorkspaceMeta[]
  const reads: Record<string, () => unknown> = {
    'a swap under way (every ask for a computer\'s kind)': () => rekeys.swapping('env_b', 'k'),
    "a thread's resources": () => [resources.list('s'), resources.list('s', true)],
    'the project a row files under': () => filing(ctx, spaces, { id: 'q', workspaceId: 'job', lifeosProjectId: 'l' } as ProjectMeta),
    "a project's ship steps": () => shipOf(ctx, spaces, { id: 'p', workspaceId: 'code' } as ProjectMeta),
    "a thread's reviews": () => [reviews.openFor('s'), reviews.openFor('s', 'plumbing'), reviews.newestFor('s'), reviews.seatOf('s')],
    'the kept Word documents': () => wordStoreDocs(host, '/data'),
    "an add-on's marks": () => addons.workMarks('x')
  }
  const first = Object.fromEntries(Object.entries(reads).map(([name, read]) => [name, read()]))
  expect(first['the kept Word documents']).toHaveLength(1)
  expect(first['the project a row files under']).toBeTruthy()
  const prepare = vi.spyOn(host, 'prepare')
  for (const [name, read] of Object.entries(reads)) {
    for (let i = 0; i < 20; i++) expect(read(), name).toEqual(first[name])
    expect(prepare.mock.calls.map(([sql]) => sql), `${name} compiles at each ask: read it through compiled()`).toEqual([])
  }
  host.close()
})
