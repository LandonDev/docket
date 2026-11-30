import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkCtx } from '../modules'
import { madeSheetPath } from './index'

/** Where sheet_create puts a sheet when LifeOS is not connected: the job's folder, as doc_create does, so a paired window can open it. */
let dir: string
let db: DatabaseSync
const ctxOf = (workspaceId: string | null): WorkCtx =>
  ({ db, host: 'env_box', dataDir: join(dir, 'data'), scopeOf: () => (workspaceId === null ? { workspaceId: null } : { workspaceId }), reaches: () => true }) as unknown as WorkCtx

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'made-sheet-'))
  mkdirSync(join(dir, 'Purdue'))
  db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE workspaces (id TEXT PRIMARY KEY, name TEXT, path TEXT, kind TEXT, sector TEXT)')
  db.prepare("INSERT INTO workspaces VALUES ('w1', 'Purdue', ?, 'work', 'purdue')").run(join(dir, 'Purdue'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('a sheet made with no LifeOS', () => {
  it("lies in the job's folder under its title, never over a file there", () => {
    expect(madeSheetPath(ctxOf('w1'), 'root', 'Q3 / budget')).toBe(join(dir, 'Purdue', 'Q3 budget.tcsheet'))
    writeFileSync(join(dir, 'Purdue', 'Q3 budget.tcsheet'), 'x')
    expect(madeSheetPath(ctxOf('w1'), 'root', 'Q3 / budget')).toBe(join(dir, 'Purdue', 'Q3 budget 2.tcsheet'))
  })

  it('keeps it among the host’s own data for a thread with no folder', () => {
    expect(madeSheetPath(ctxOf(null), 'root', 'Loose').startsWith(join(dir, 'data', 'sheets', 'made'))).toBe(true)
  })
})
