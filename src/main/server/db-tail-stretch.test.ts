import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDb, Store } from './db'
import type { EventReader, SqlParam } from './dbWorkers'

describe('tail walk geometric stretch', () => {
  let root: string
  let db: ReturnType<typeof openDb>

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'tc-tail-stretch-'))
    db = openDb(join(root, 'test.db'))
    db.exec('BEGIN')
    const ins = db.prepare('INSERT INTO events (session_id, seq, ts, payload) VALUES (?, ?, ?, ?)')
    let seq = 1
    // 250 assistant blocks, each with 10 streamed delta pieces + 1 whole row = 2,750 rows.
    for (let b = 0; b < 250; b++) {
      const msgId = `m${b}`
      let text = ''
      for (let p = 0; p < 10; p++) {
        const piece = `p${p} `
        text += piece
        ins.run('s1', seq++, 1000 + seq, JSON.stringify({ type: 'assistant-text', msgId, blockIndex: 0, text: piece, delta: true }))
      }
      ins.run('s1', seq++, 1000 + seq, JSON.stringify({ type: 'assistant-text', msgId, blockIndex: 0, text, delta: false }))
    }
    db.exec('COMMIT')
  })

  afterAll(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })

  it('grows the tail scan stretch geometrically instead of jumping straight to 6,000 rows', async () => {
    const limits: number[] = []
    const reader = {
      available: true,
      query: async (sql: string, params: SqlParam[]) => {
        if (sql.includes("json_extract(payload, '$.callId')")) {
          limits.push(Number(params[params.length - 1]))
        }
        return db.prepare(sql).all(...params)
      }
    } as unknown as EventReader
    const store = new Store(db, { reader })
    const page = await store.eventsAsync('s1', { remotePage: { afterSeq: 0, tail: 60 } })
    // 60 blocks * 11 rows = 660 rows needed: first stretch is 240, second is 960 (not 5,760).
    expect(limits).toEqual([240, 960])
    expect(page.moreBefore).toBe(true)
    // Each kept block sends its first text piece + whole row = 120 rows for 60 blocks.
    expect(page.rows).toHaveLength(120)
    expect(page.rows[0]?.seq).toBe(2750 - 60 * 11 + 1)
  })
})
