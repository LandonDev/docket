import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { copyDummyRow, dummyRowByWholeId } from './msformsRows'

/** The rig copies a row by its whole id alone, and never a real form's (the move trial's slip, 2026-12-02). */

const PREFIX = 'Ob0wQVN8nEGx5YdY1tY_IWOPFlgEi5FBgwZfJjGGCBh'
const REAL = `${PREFIX}URDdQWjJaQUY2TUk0TFAwR1lZNyQlQCN0PWcu`
const DUMMY = `${PREFIX}UM0xCQUc2RjRSWEM5UzBEMUdPREQ3TDlPViQlQCN0PWcu`
let dir: string
let live: string
const table = 'CREATE TABLE work_msforms (workspace_id TEXT, form_id TEXT, title TEXT, folder TEXT, stopped TEXT, PRIMARY KEY (workspace_id, form_id))'

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-msforms-rows-'))
  live = join(dir, 'live.db')
  const db = new DatabaseSync(live)
  db.exec(table)
  // the real form first, so a prefix match would find it
  db.prepare('INSERT INTO work_msforms VALUES (?, ?, ?, ?, ?)').run('w', REAL, 'Purdue Esports Stakeholder Survey', '{"path":"Sport Programs/Esports/Landon"}', null)
  db.prepare('INSERT INTO work_msforms VALUES (?, ?, ?, ?, ?)').run('w', DUMMY, 'TempCode proof move 2332 one', '{"path":"TempCode proof move 2332 A"}', 'old stop')
  db.close()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('a rig row copy', () => {
  it('refuses a prefix, an unknown id and a real form, and copies a dummy by its whole id', () => {
    const db = new DatabaseSync(live, { readOnly: true })
    expect(() => dummyRowByWholeId(db, 'w', PREFIX)).toThrow('no row has exactly that id')
    expect(() => dummyRowByWholeId(db, 'w', 'Ob0wQ')).toThrow('not a whole form id')
    expect(() => dummyRowByWholeId(db, 'w', `${PREFIX}%`)).toThrow('not a whole form id')
    expect(() => dummyRowByWholeId(db, 'w', REAL)).toThrow('never copied')
    expect(dummyRowByWholeId(db, 'w', DUMMY).title).toBe('TempCode proof move 2332 one')
    db.close()
    const rig = new DatabaseSync(join(dir, 'rig.db'))
    rig.exec(table)
    copyDummyRow(live, rig, { workspaceId: 'w', formId: DUMMY, rigWorkspace: 'wproof', patch: { folder: '{"path":"TempCode proof move 2332 B"}' } })
    expect(() => copyDummyRow(live, rig, { workspaceId: 'w', formId: PREFIX, rigWorkspace: 'wproof' })).toThrow()
    expect(rig.prepare('SELECT workspace_id, form_id, folder, stopped FROM work_msforms').all()).toEqual([{ workspace_id: 'wproof', form_id: DUMMY, folder: '{"path":"TempCode proof move 2332 B"}', stopped: null }])
    rig.close()
  })
})
