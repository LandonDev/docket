import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { settingsOf } from '../bootMirror'
import { openDb, Store } from './db'

let db: ReturnType<typeof openDb>
let store: Store
beforeEach(() => {
  db = openDb(':memory:')
  db.exec('DELETE FROM settings')
  store = new Store(db)
})
afterEach(() => db.close())

const add = (...keys: string[]): void => keys.forEach((key) => store.setSetting(key, `v:${key}`))

// The boot read asks the same table through a connection of its own.
describe.each([
  ['the store', (prefix: string) => store.settingsWithPrefix(prefix)],
  ['the boot read', (prefix: string) => settingsOf(db).settingsWithPrefix(prefix)]
])('settings by prefix, %s', (_name, read) => {
  const keys = (prefix: string): string[] => [...read(prefix).keys()]

  it('answers in the order the keys were added, and an update moves none', () => {
    add('batch:c', 'batch:a', 'other', 'batch:b')
    store.setSetting('batch:c', 'later')
    expect([...read('batch:')]).toEqual([['batch:c', 'later'], ['batch:a', 'v:batch:a'], ['batch:b', 'v:batch:b']])
  })

  it('holds a key equal to the prefix, and not the neighbours on either side of the range', () => {
    add('batch;', 'batch:', 'batch:\u{1F600}', 'batch', 'batch9', 'batch:z')
    expect(keys('batch:')).toEqual(['batch:', 'batch:\u{1F600}', 'batch:z'])
  })

  it('takes _, % and letter case as they are written', () => {
    add('a_b1', 'aXb1', 'a%b1', 'A_b1')
    expect(keys('a_b')).toEqual(['a_b1'])
    expect(keys('a%b')).toEqual(['a%b1'])
    expect(keys('A_')).toEqual(['A_b1'])
  })

  it('answers every setting for an empty prefix, and none for a prefix nothing has', () => {
    add('z', 'a', 'm')
    expect(keys('')).toEqual(['z', 'a', 'm'])
    expect(keys('q')).toEqual([])
  })
})

it('finds the rows by the index of the key, never by reading the table', () => {
  add('batch:a')
  const prepare = db.prepare.bind(db)
  const seen: string[] = []
  db.prepare = ((sql: string) => {
    seen.push(sql)
    return prepare(sql)
  }) as typeof db.prepare
  new Store(db).settingsWithPrefix('batch:')
  const sql = seen.find((s) => s.includes('FROM settings WHERE key >='))!
  const plan = (prepare(`EXPLAIN QUERY PLAN ${sql}`).all('batch:', 'batch;') as { detail: string }[]).map((r) => r.detail)
  expect(plan).toEqual(['SEARCH settings USING INDEX sqlite_autoindex_settings_1 (key>? AND key<?)', 'USE TEMP B-TREE FOR ORDER BY'])
})
