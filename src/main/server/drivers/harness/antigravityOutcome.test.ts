import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { errorStepAfter, lastStepIndex, sessionLogPath } from './antigravityOutcome'

// agy's session log as T3 Code reads it: table `steps` (idx, step_type, status, step_payload), an error step is type 17.
function logWith(steps: Array<[idx: number, type: number, payload: string]>): string {
  const dir = mkdtempSync(join(tmpdir(), 'agy-log-'))
  mkdirSync(join(dir, 'conversations'))
  const file = join(dir, 'conversations', 'sess-1.db')
  const db = new DatabaseSync(file)
  db.exec('CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB)')
  const insert = db.prepare('INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, 3, ?)')
  for (const [idx, type, payload] of steps) insert.run(idx, type, Buffer.from(payload))
  db.close()
  return file
}

describe("agy's session log", () => {
  it('lives under the profile\'s app-data folder by session id, and an id that is no file name has none', () => {
    expect(sessionLogPath('/p/antigravity-acp', '5f0c-1a')).toBe('/p/antigravity-acp/conversations/5f0c-1a.db')
    expect(sessionLogPath('/p/antigravity-acp', '../../etc/passwd')).toBeNull()
    expect(sessionLogPath('/p/antigravity-acp', 'a/b')).toBeNull()
  })

  it('a log agy holds locked reads as no answer at once: the turn never waits on its writer', () => {
    const file = logWith([[0, 15, 'a'], [1, 17, 'boom']])
    const writer = new DatabaseSync(file)
    writer.exec('BEGIN EXCLUSIVE')
    try {
      const started = performance.now()
      expect(lastStepIndex(file)).toBeNull()
      expect(errorStepAfter(file, 0)).toBeNull()
      expect(performance.now() - started).toBeLessThan(50)
    } finally {
      writer.exec('ROLLBACK')
      writer.close()
    }
    expect(errorStepAfter(file, 0)).toBe('boom')
  })

  it('a session with no log yet starts at -1; one with steps starts at its last', () => {
    expect(lastStepIndex(join(tmpdir(), 'agy-no-such', 'x.db'))).toBe(-1)
    expect(lastStepIndex(logWith([]))).toBe(-1)
    expect(lastStepIndex(logWith([[0, 15, 'a'], [4, 15, 'b']]))).toBe(4)
  })

  it('gives the error step only when it is the last step and the prompt added it', () => {
    const failed = logWith([[0, 15, 'reply'], [1, 14, 'input'], [2, 17, 'UNAVAILABLE (code 503): no capacity']])
    expect(errorStepAfter(failed, 0)).toBe('UNAVAILABLE (code 503): no capacity')
    // The prompt started after the error: it is an earlier turn's.
    expect(errorStepAfter(failed, 2)).toBeNull()
    // The model answered after the error (agy retried): the turn did not end on it.
    expect(errorStepAfter(logWith([[0, 17, 'boom'], [1, 15, 'recovered']]), -1)).toBeNull()
  })

  it('reads at most 16 KiB of the step', () => {
    expect(errorStepAfter(logWith([[0, 17, `QUOTA${'x'.repeat(40_000)}`]]), -1)).toHaveLength(16_384)
  })

  it('never follows a link, and a file that is no step log reads as nothing', () => {
    const real = logWith([[0, 17, 'boom']])
    const link = join(mkdtempSync(join(tmpdir(), 'agy-link-')), 'linked.db')
    symlinkSync(real, link)
    expect(errorStepAfter(link, -1)).toBeNull()
    expect(lastStepIndex(link)).toBeNull()
    const junk = join(mkdtempSync(join(tmpdir(), 'agy-junk-')), 'junk.db')
    writeFileSync(junk, 'not a database')
    expect(errorStepAfter(junk, -1)).toBeNull()
    expect(lastStepIndex(junk)).toBeNull()
  })
})
