import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { EtaReportSchema } from '@shared/contract-eta'
import { reportWords } from '@shared/etaReportWords'
import { etaReport } from './report'

const MIN = 60_000
const DAY = 24 * 60 * MIN
const NOW = Date.UTC(2026, 11, 14, 21, 0)

function db(): DatabaseSync {
  const d = new DatabaseSync(':memory:')
  d.exec(`
    CREATE TABLE eta_runs (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, ended_at INTEGER NOT NULL, started_at INTEGER NOT NULL, worked INTEGER NOT NULL,
      type TEXT NOT NULL, family TEXT NOT NULL, tier TEXT, harness TEXT, batch INTEGER NOT NULL, first INTEGER NOT NULL, clean INTEGER NOT NULL, tasks INTEGER NOT NULL,
      said INTEGER, words INTEGER NOT NULL, level REAL, steers INTEGER NOT NULL, rounds INTEGER NOT NULL);
    CREATE TABLE eta_history (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, eta INTEGER, was INTEGER, why TEXT, step TEXT, on_step TEXT, late INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE eta_boots (at INTEGER NOT NULL);
  `)
  return d
}
const run = (d: DatabaseSync, o: { id: string; daysAgo: number; worked: number; said?: number; family?: string; harness?: string; words?: number; level?: number; type?: string; first?: boolean; clean?: boolean }): void =>
  void d
    .prepare(`INSERT INTO eta_runs (session_id, ended_at, started_at, worked, type, family, tier, harness, batch, first, clean, tasks, said, words, level, steers, rounds) VALUES (?, ?, ?, ?, ?, ?, 'high/x', ?, 1, ?, ?, 5, ?, ?, ?, 0, 0)`)
    .run(o.id, NOW - o.daysAgo * DAY, NOW - o.daysAgo * DAY - o.worked * MIN, o.worked * MIN, o.type ?? 'implementation', o.family ?? 'opus', o.harness ?? 'claude', o.first === false ? 0 : 1, o.clean === false ? 0 : 1, o.said ? o.said * MIN : null, o.words ?? 2, o.level ?? null)

describe('the report of how good the times are', () => {
  it('sets each model own minutes beside what its runs took, as said and after the host correction', () => {
    const d = db()
    // Four Opus builds that gave minutes: they took 0.5, 0.6, 0.7 and 3 times what they said. One gave none.
    for (const [i, [said, worked]] of [[100, 50], [100, 60], [100, 70], [20, 60]].entries()) run(d, { id: `o${i}`, daysAgo: 1 + i, worked, said, level: 0.6 })
    run(d, { id: 'o9', daysAgo: 2, worked: 40 })
    // Out of the report: a follow-up run, a run given up, a chat, a run of two minutes, a run from before the window.
    run(d, { id: 'x1', daysAgo: 1, worked: 30, said: 30, first: false })
    run(d, { id: 'x2', daysAgo: 1, worked: 30, said: 30, clean: false })
    run(d, { id: 'x3', daysAgo: 1, worked: 30, said: 30, type: 'chat' })
    run(d, { id: 'x4', daysAgo: 1, worked: 2, said: 30 })
    run(d, { id: 'x5', daysAgo: 20, worked: 30, said: 30 })
    const week = etaReport(d, NOW, 7)
    expect(week.own).toHaveLength(1)
    expect(week.own[0]).toMatchObject({ family: 'opus', harness: 'claude', words: 2, builds: 5, gave: 4, low: 0.5, high: 3 })
    expect(week.own[0].ratio).toBeCloseTo(0.7, 5)
    // Within twice as said: 0.5, 0.6 and 0.7 are, 3 is not. After the level of 0.6: 0.83, 1, 1.17 are, 5 is not.
    expect(week.own[0].within).toBe(0.75)
    expect(week.own[0].corrected).toBe(0.75)
    // The month takes the older run in.
    expect(etaReport(d, NOW, 30).own[0].builds).toBe(6)
    const [line] = reportWords(week)
    expect(line).toBe("Threads' own minutes, the last 7 days: Opus on Claude Code ran 1.4 times long (a run took 0.70 of what its thread said, 0.50 to 3.0 for 8 in 10; 4 runs). Within twice as said 8 times in 10; 8 times in 10 after the host's correction. 4 of 5 builds gave minutes (asked with the wording of 2026-12-07).")
  })

  it('keeps models, harnesses and wordings apart, and says which gave no minutes', () => {
    const d = db()
    run(d, { id: 'g1', daysAgo: 1, worked: 90, said: 60, family: 'gpt', harness: 'codex' })
    run(d, { id: 'o1', daysAgo: 1, worked: 30, said: 100, words: 1 })
    run(d, { id: 'f1', daysAgo: 1, worked: 50, family: 'fable' })
    const lines = reportWords(etaReport(d, NOW, 7))
    expect(lines.some((l) => l.includes('GPT on Codex ran 1.5 times short (a run took 1.5 times what its thread said'))).toBe(true)
    expect(lines.some((l) => l.includes('Opus on Claude Code ran 3.3 times long') && l.endsWith('1 of 1 builds gave minutes (asked with the first wording).'))).toBe(true)
    expect(lines).toContain('Fable on Claude Code: none of 1 builds gave minutes for every step (asked with the wording of 2026-12-07).')
    // What crosses the wire is numbers the contract takes: a group with no minutes has none, never a NaN.
    const sent = JSON.parse(JSON.stringify(etaReport(d, NOW, 7)))
    expect(EtaReportSchema.parse(sent).own.find((o) => o.family === 'fable')).toMatchObject({ gave: 0, ratio: null, within: null })
    // A run that took what its thread said is said so.
    const even = db()
    run(even, { id: 'e1', daysAgo: 1, worked: 60, said: 60 })
    expect(reportWords(etaReport(even, NOW, 7))[0]).toContain('Opus on Claude Code ran as said (a run took 1.0 times what its thread said')
  })

  it('sets the board times beside when threads finished: the time first said, and the time last said', () => {
    const d = db()
    const told = (id: string, minute: number, kind: string, eta?: number): void => void d.prepare(`INSERT INTO eta_history (session_id, at, kind, eta) VALUES (?, ?, ?, ?)`).run(id, NOW - DAY + minute * MIN, kind, eta === undefined ? null : NOW - DAY + eta * MIN)
    // a: first said minute 60, done at 50. b: first said 60, moved to 120, done at 100. c: said 60, done at 90. d: still out.
    told('a', 0, 'first', 60)
    told('a', 50, 'finish')
    told('b', 0, 'first', 60)
    told('b', 40, 'move', 120)
    told('b', 100, 'finish')
    told('c', 0, 'first', 60)
    told('c', 90, 'finish')
    told('d', 0, 'first', 60)
    // Not scored: a time already past when it was said (e), and a move stamped after the finish does not stand for the last time said (f).
    told('e', 30, 'first', 20)
    told('e', 40, 'finish')
    // g: said 60, moved to 80 at minute 30, done at 70; a move stamped after that end (minute 75) is not the last time said: 80 is.
    d.prepare(`INSERT INTO eta_history (session_id, at, kind, eta) VALUES ('g', ?, 'first', ?)`).run(NOW - 2 * DAY, NOW - 2 * DAY + 60 * MIN)
    d.prepare(`INSERT INTO eta_history (session_id, at, kind, eta) VALUES ('g', ?, 'move', ?)`).run(NOW - 2 * DAY + 30 * MIN, NOW - 2 * DAY + 80 * MIN)
    d.prepare(`INSERT INTO eta_history (session_id, at, kind, eta) VALUES ('g', ?, 'move', ?)`).run(NOW - 2 * DAY + 75 * MIN, NOW - 2 * DAY + 300 * MIN)
    d.prepare(`INSERT INTO eta_history (session_id, at, kind, eta) VALUES ('g', ?, 'finish', NULL)`).run(NOW - 2 * DAY + 70 * MIN)
    const r = etaReport(d, NOW, 7)
    expect(r.board).toMatchObject({ runs: 4 })
    expect(r.board!.heldFirst).toBeCloseTo(1 / 4, 9)
    // a, b and g were done by the time last said (g's is its move to 80, not the one stamped after its end).
    expect(r.board!.heldLast).toBeCloseTo(3 / 4, 9)
    // What each took over what the first time allowed: 50/60, 70/60, 90/60, 100/60: the middle of four, the third.
    expect(r.board!.ratio).toBeCloseTo(1.5, 9)
    expect(reportWords(r)).toContain("The board's times, the last 7 days: 4 finished runs. Done by the time first said 3 times in 10, by the time last said 8 times in 10; in the middle a run took 1.5 times what the first time allowed.")
    // A thread taken up again is two runs, each set beside its own first time.
    told('a', 200, 'first', 260)
    told('a', 250, 'finish')
    expect(etaReport(d, NOW, 7).board!.runs).toBe(5)
  })

  it('counts how often the host started, and says nothing of it before a day of the ledger', () => {
    const d = db()
    for (let i = 0; i < 12; i++) d.prepare(`INSERT INTO eta_boots (at) VALUES (?)`).run(NOW - 3 * DAY + i * 6 * 60 * MIN)
    const r = etaReport(d, NOW, 7)
    expect(r.bootsPerDay).toBeCloseTo(4, 5)
    expect(reportWords(r).at(-1)).toBe('The host started 4.0 times a day.')
    const fresh = db()
    fresh.prepare(`INSERT INTO eta_boots (at) VALUES (?)`).run(NOW - 60 * MIN)
    expect(etaReport(fresh, NOW, 7).bootsPerDay).toBeNull()
  })

  it('reads a host from before the records as having none, in words that say so', () => {
    const r = etaReport(new DatabaseSync(':memory:'), NOW, 7)
    expect(r).toEqual({ days: 7, own: [], board: null, bootsPerDay: null })
    expect(reportWords(r)).toEqual(["Threads' own minutes, the last 7 days: no build that gave minutes for every step has finished.", "The board's times, the last 7 days: no run with a kept time has finished."])
    // Any other fault is heard: a file that cannot be read is not "nothing kept".
    expect(() => etaReport({ prepare: () => ({ all: () => { throw new Error('database is locked') } }) }, NOW, 7)).toThrow('database is locked')
  })
})
