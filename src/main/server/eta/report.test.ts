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

describe('minutes kept true, in the report', () => {
  const kept = (): DatabaseSync => {
    const d = db()
    d.exec(`
      CREATE TABLE eta_asks (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, run_started INTEGER NOT NULL, at INTEGER NOT NULL, why TEXT NOT NULL, family TEXT NOT NULL, harness TEXT, words INTEGER NOT NULL, answered_at INTEGER);
      CREATE TABLE eta_restates (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, run_started INTEGER NOT NULL, at INTEGER NOT NULL, asked INTEGER NOT NULL, family TEXT NOT NULL, harness TEXT, words INTEGER NOT NULL, before_eta INTEGER, after_eta INTEGER);
    `)
    return d
  }
  const ask = (d: DatabaseSync, id: string, daysAgo: number, answered: boolean, family = 'opus', harness = 'claude'): void =>
    void d.prepare(`INSERT INTO eta_asks (session_id, run_started, at, why, family, harness, words, answered_at) VALUES (?, 0, ?, 'first', ?, ?, 3, ?)`).run(id, NOW - daysAgo * DAY, family, harness, answered ? NOW - daysAgo * DAY + MIN : null)
  /** A restatement in the run of `id` that ended `daysAgo` days ago after `worked` minutes: the time shown was `before` minutes from that end, then `after`. */
  const restate = (d: DatabaseSync, id: string, daysAgo: number, worked: number, before: number, after: number, family = 'opus', harness = 'claude'): void => {
    const ended = NOW - daysAgo * DAY
    d.prepare(`INSERT INTO eta_restates (session_id, run_started, at, asked, family, harness, words, before_eta, after_eta) VALUES (?, ?, ?, 1, ?, ?, 3, ?, ?)`).run(id, ended - worked * MIN, ended - 10 * MIN, family, harness, ended - before * MIN, ended + after * MIN)
  }

  it('says how often a model was asked and said again, how many builds restated, and what a restatement did to the time', () => {
    const d = kept()
    for (const [i, worked] of [60, 70, 80].entries()) run(d, { id: `o${i}`, daysAgo: 1, worked, said: 60, words: 3 })
    ask(d, 'o0', 1, true)
    ask(d, 'o1', 1, true)
    ask(d, 'o2', 1, false)
    // Two builds restated, one of them twice: before, the time shown was 30, 40 and 50 minutes from the end; after, 5, 15 and 20.
    restate(d, 'o0', 1, 60, 30, 5)
    restate(d, 'o1', 1, 70, 40, 15)
    restate(d, 'o1', 1, 70, 50, 20)
    // GPT was asked three times and never said its minutes again.
    for (let i = 0; i < 3; i++) ask(d, `g${i}`, 2, false, 'gpt', 'codex')
    // Out of the window: counted in the month alone.
    ask(d, 'old', 20, true)
    const week = etaReport(d, NOW, 7)
    expect(EtaReportSchema.safeParse(week).success).toBe(true)
    expect(week.restate).toEqual([
      { family: 'opus', harness: 'claude', asked: 3, answered: 2, builds: 3, restated: 2, judged: 3, before: 40 * MIN, after: 15 * MIN },
      { family: 'gpt', harness: 'codex', asked: 3, answered: 0, builds: 0, restated: 0, judged: 0, before: null, after: null }
    ])
    expect(etaReport(d, NOW, 30).restate![0]).toMatchObject({ asked: 4, answered: 3 })
    const lines = reportWords(week)
    expect(lines).toContain("Minutes kept true, the last 7 days: Opus on Claude Code, asked 3 times, it answered with minutes after 2. 2 of 3 builds restated. The host's reckoning was 15 min from the end after a restatement, 40 min before (3 restatements).")
    expect(lines).toContain('Minutes kept true, the last 7 days: GPT on Codex, asked 3 times, it never answered with minutes.')
  })

  it('calls a first set of minutes an answer, never a restatement (R5-O1)', () => {
    const d = kept()
    run(d, { id: 'f', daysAgo: 1, worked: 60, said: 60, words: 3 })
    // Asked for the minutes its list carried none of, it gave them: one answer, and nothing said again.
    ask(d, 'f', 1, true)
    const week = etaReport(d, NOW, 7)
    expect(week.restate).toEqual([expect.objectContaining({ asked: 1, answered: 1, restated: 0 })])
    const line = reportWords(week).find((l) => l.startsWith('Minutes kept true'))!
    expect(line).toContain('asked 1 time, it answered with minutes after 1.')
    expect(line).not.toContain('said its minutes again')
  })

  it('counts a build that restated before the window and ended in it, and never a restatement set beside an end that came before it or after now', () => {
    const d = kept()
    // Restated eight days ago, ended six days ago: in the week's report it is a build that restated.
    run(d, { id: 'long', daysAgo: 6, worked: 3 * 24 * 60, said: 60, words: 3 })
    d.prepare(`INSERT INTO eta_restates (session_id, run_started, at, asked, family, harness, words, before_eta, after_eta) VALUES ('long', ?, ?, 0, 'opus', 'claude', 3, ?, ?)`).run(NOW - 9 * DAY, NOW - 8 * DAY, NOW - 7 * DAY, NOW - 6 * DAY - 30 * MIN)
    expect(etaReport(d, NOW, 7).restate).toEqual([{ family: 'opus', harness: 'claude', asked: 0, answered: 0, builds: 1, restated: 1, judged: 1, before: DAY, after: 30 * MIN }])
    // A run written over at a later end, past the report's own moment: nothing of it is scored yet.
    const future = kept()
    run(future, { id: 'f', daysAgo: -1, worked: 60, said: 60, words: 3 })
    restate(future, 'f', -1, 60, 30, 5)
    expect(etaReport(future, NOW, 7).restate).toEqual([])
  })

  it('judges no restatement of a run that has not ended, or that was given up, and says so where nothing was kept', () => {
    const d = kept()
    run(d, { id: 'c1', daysAgo: 1, worked: 60, said: 60, clean: false })
    restate(d, 'c1', 1, 60, 30, 5)
    restate(d, 'open', 1, 60, 30, 5)
    expect(etaReport(d, NOW, 7).restate).toEqual([])
    expect(reportWords(etaReport(kept(), NOW, 7))).toContain('Minutes kept true, the last 7 days: no build was asked about its minutes, and none restated them.')
    // A host from before the record says nothing of it.
    expect(reportWords({ days: 7, own: [], board: null, bootsPerDay: null }).some((l) => l.startsWith('Minutes kept true'))).toBe(false)
  })
})

describe('the percent, in the report', () => {
  const kept = (): DatabaseSync => {
    const d = db()
    d.exec(`CREATE TABLE eta_percent (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER NOT NULL, said INTEGER NOT NULL, truth INTEGER NOT NULL);`)
    return d
  }
  const look = (d: DatabaseSync, id: string, daysAgo: number, said: number, truth: number, started = 0): void =>
    void d.prepare(`INSERT INTO eta_percent (session_id, started_at, ended_at, said, truth) VALUES (?, ?, ?, ?, ?)`).run(id, started, NOW - daysAgo * DAY, said, truth)

  it('says where a run truly was when the percent read about 25, 50 and 75', () => {
    const d = kept()
    // Three runs, looked at near each mark: said 50, they were truly at 40, 55 and 70.
    for (const [i, truths] of [[15, 40, 70], [25, 55, 75], [30, 70, 90]].entries()) {
      look(d, `r${i}`, 1, 22 + i, truths[0])
      look(d, `r${i}`, 1, 48 + i, truths[1])
      look(d, `r${i}`, 1, 76 + i, truths[2])
    }
    // Two more near 50, to make five; a look from before the window; and a look far from every mark.
    look(d, 'r0', 1, 55, 50)
    look(d, 'r1', 1, 45, 60)
    look(d, 'old', 20, 50, 5)
    look(d, 'r2', 1, 5, 2)
    const week = etaReport(d, NOW, 7)
    expect(EtaReportSchema.safeParse(week).success).toBe(true)
    expect(week.percent).toMatchObject({ runs: 3, looks: 12 })
    expect(week.percent!.marks).toEqual([
      { said: 25, looks: 3, truth: 25, low: 15, high: 30 },
      { said: 50, looks: 5, truth: 55, low: 40, high: 70 },
      { said: 75, looks: 3, truth: 75, low: 70, high: 90 }
    ])
    // Only a mark five looks or more stand behind is said.
    const lines = reportWords(week)
    expect(lines).toContain('The percent done, the last 7 days: said 50, a thread was truly 55% through in the middle (40 to 70 for 8 in 10). Off by 6 points in the middle; 12 looks at 3 finished runs.')
    expect(etaReport(d, NOW, 30).percent!.looks).toBe(13)
  })

  it('says so where nothing was kept, where too little was, and nothing for a host from before the record', () => {
    expect(reportWords(etaReport(kept(), NOW, 7))).toContain('The percent done, the last 7 days: no run that was said a percent has finished.')
    const few = kept()
    look(few, 'a', 1, 50, 60)
    expect(reportWords(etaReport(few, NOW, 7))).toContain('The percent done, the last 7 days: off by 10 points in the middle over 1 look at 1 finished run; too few near 25, 50 or 75 to say where a thread truly was.')
    // Looks that all fall outside the three bands still say how far off the percent was.
    const far = kept()
    for (let i = 0; i < 100; i++) look(far, `r${i % 4}`, 1, 95, 80)
    expect(reportWords(etaReport(far, NOW, 7))).toContain('The percent done, the last 7 days: off by 15 points in the middle over 100 looks at 4 finished runs; too few near 25, 50 or 75 to say where a thread truly was.')
    // Two runs of one thread that ended at one recorded instant are two runs.
    const twin = kept()
    look(twin, 'a', 1, 50, 60, 1)
    look(twin, 'a', 1, 50, 60, 2)
    expect(etaReport(twin, NOW, 7).percent).toMatchObject({ runs: 2, looks: 2 })
    expect(etaReport(db(), NOW, 7).percent).toBeUndefined()
    expect(reportWords(etaReport(db(), NOW, 7)).some((l) => l.startsWith('The percent done'))).toBe(false)
  })

  it('says each mark it can, the first in full and the rest short', () => {
    const d = kept()
    for (let i = 0; i < 5; i++) {
      look(d, `r${i}`, 1, 25, 10 + i * 5)
      look(d, `r${i}`, 1, 50, 40 + i * 5)
      look(d, `r${i}`, 1, 75, 60 + i * 5)
    }
    expect(reportWords(etaReport(d, NOW, 7))).toContain(
      'The percent done, the last 7 days: said 25, a thread was truly 20% through in the middle (10 to 30 for 8 in 10); said 50, truly 50% through (40 to 60); said 75, truly 70% through (60 to 80). Off by 5 points in the middle; 15 looks at 5 finished runs.'
    )
  })
})


it('scores absolute minutes, two-sided accuracy and one reading per active mark with separate tiers', () => {
  const d = db()
  d.exec('CREATE TABLE eta_percent (id INTEGER PRIMARY KEY, session_id TEXT, started_at INTEGER, ended_at INTEGER, said INTEGER, truth INTEGER, sub INTEGER)')
  for (let i = 0; i < 6; i++) {
    const id = String(i)
    run(d, { id, daysAgo: 0, worked: 40, family: 'gpt' })
    d.prepare('UPDATE eta_runs SET tier=? WHERE session_id=?').run(i === 5 ? 'persistent/astra' : 'high/astra', id)
    for (const [kind, at, delta] of [['first', -40, -10], ['move', -30, 20], ['move', -1, 12], ['finish', 0, null]] as const) {
      d.prepare('INSERT INTO eta_history(session_id, at, kind, eta) VALUES (?,?,?,?)').run(id, NOW + at * MIN, kind, delta === null ? null : NOW + delta * MIN)
    }
    for (const truth of [39, 41, 44, 50, 51]) {
      d.prepare('INSERT INTO eta_percent(session_id, started_at, ended_at, said, truth, sub) VALUES (?,?,?,?,?,0)').run(id, NOW - 40 * MIN, NOW, i === 5 ? 90 : 57, truth)
    }
  }
  const report = EtaReportSchema.parse(etaReport(d, NOW))
  expect(report.accuracy?.find(x => x.scope === 'board')).toMatchObject({
    finishes: 6, first: { miss: 10, withinTen: 1, onTime: 0 }, half: { miss: 20 }, last: { miss: 12, withinTen: 0, onTime: 1 }
  })
  expect(report.accuracy?.find(x => x.tier === 'high/astra')).toMatchObject({
    family: 'gpt', finishes: 5, marks: [{ point: 50, runs: 5, displayed: 0, miss: 7 }]
  })
  expect(report.accuracy?.find(x => x.scope === 'persistent')).toMatchObject({ finishes: 1, marks: [{ miss: 40 }] })
  expect(report.percent?.runs).toBe(5)
})
