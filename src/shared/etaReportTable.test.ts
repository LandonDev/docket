import { describe, expect, it } from 'vitest'
import { EtaReportSchema, type EtaReport } from './contract-eta'
import { reportTable, TABLE_READS } from './etaReportTable'
import { reportWords } from './etaReportWords'

const board = { runs: 38, heldFirst: 0.3, heldLast: 1, ratio: 2.9 }
const opus = { family: 'opus', harness: 'claude', words: 2, builds: 5, gave: 4, ratio: 0.7, low: 0.5, high: 3, within: 0.75, corrected: 0.75 }
const week: EtaReport = { days: 7, own: [opus], board, bootsPerDay: 4 }
const month: EtaReport = { days: 30, own: [{ ...opus, builds: 14, gave: 11, ratio: 1.4, low: 0.6, high: 3.2, within: 0.8, corrected: 0.9 }], board: { ...board, runs: 90 }, bootsPerDay: 2.5 }
const rows = (reports: EtaReport[], key: string): string[] =>
  (reportTable(reports).sections.find((s) => s.key === key)?.groups ?? []).flatMap((g) => [...(g.who ? [`${g.who.name} (${g.who.harness}) ${g.who.note}`.trim()] : []), ...g.rows.map((r) => `${r.label}: ${r.cells.join(' | ')}`)])

describe('the report as a table', () => {
  it('reads every part of a report: a part added to EtaReport gets its rows here too', () => {
    expect([...TABLE_READS].sort()).toEqual(Object.keys(EtaReportSchema.shape).sort())
  })

  it('names a column a window and sets each figure of a row in its window, said as the lines say it', () => {
    const table = reportTable([week, month])
    expect(table.windows).toEqual(['7 days', '30 days'])
    expect(table.sections.map((s) => s.key)).toEqual(['own', 'board', 'host'])
    expect(rows([week, month], 'own')).toEqual([
      'Opus on Claude Code (claude) Asked with the wording of 2026-12-07',
      'Its minutes ran: 1.4× long | 1.4× short',
      'A run took, of the minutes its thread said: 0.70× | 1.4×',
      '8 runs in 10 took: 0.50× to 3.0× | 0.60× to 3.2×',
      'Within twice the minutes said: 8 in 10 | 8 in 10',
      "Within twice after the host's correction: 8 in 10 | 9 in 10",
      'Builds that gave minutes: 4 of 5 | 11 of 14'
    ])
    expect(rows([week, month], 'board')).toEqual(['Finished runs: 38 | 90', 'Done by the time first said: 3 in 10 | 3 in 10', 'Done by the time last said: 10 in 10 | 10 in 10', 'In the middle a run took, of what the first time allowed: 2.9× | 2.9×'])
    expect(rows([week, month], 'host')).toEqual(['Starts a day: 4.0 | 2.5'])
    // The figures are the sentences' own: the same numbers, said the same way.
    const said = reportWords(week).join(' ')
    for (const figure of ['1.4 times long', '0.70', '0.50 to 3.0', '4 of 5', '38 finished runs', '2.9 times', '4.0 times a day']) expect(said).toContain(figure)
  })

  it('keeps models, harnesses and wordings apart, and a window with no entry for one says nothing there', () => {
    const gpt = { family: 'gpt', harness: 'codex', words: 3, builds: 9, gave: 0, ratio: null, low: null, high: null, within: null, corrected: null }
    const older = { ...opus, words: 1 }
    expect(rows([week, { ...month, own: [...month.own, older, gpt] }], 'own')).toEqual([
      'Opus on Claude Code (claude) Asked with the wording of 2026-12-07',
      'Its minutes ran: 1.4× long | 1.4× short',
      'A run took, of the minutes its thread said: 0.70× | 1.4×',
      '8 runs in 10 took: 0.50× to 3.0× | 0.60× to 3.2×',
      'Within twice the minutes said: 8 in 10 | 8 in 10',
      "Within twice after the host's correction: 8 in 10 | 9 in 10",
      'Builds that gave minutes: 4 of 5 | 11 of 14',
      'Opus on Claude Code (claude) Asked with the first wording',
      'Its minutes ran:  | 1.4× long',
      'A run took, of the minutes its thread said:  | 0.70×',
      '8 runs in 10 took:  | 0.50× to 3.0×',
      'Within twice the minutes said:  | 8 in 10',
      "Within twice after the host's correction:  | 8 in 10",
      'Builds that gave minutes:  | 4 of 5',
      // One that gave no minutes has the one row that says so, and no row of figures it has none for.
      'GPT on Codex (codex) Asked with the wording of 2026-12-08',
      'Builds that gave minutes:  | 0 of 9'
    ])
  })

  it('says a model as the lines do: its figures only where every one is there, and one that ran as said or short in those words', () => {
    // A figure missing: the lines say nothing of that model, and so does the table.
    expect(rows([{ ...week, own: [{ ...opus, ratio: null }] }], 'own')).toEqual([])
    expect(reportWords({ ...week, own: [{ ...opus, ratio: null }] })[0]).toContain('no build that gave minutes')
    expect(rows([{ ...week, own: [{ ...opus, ratio: 1.02 }] }], 'own')[1]).toBe('Its minutes ran: As said')
    expect(rows([{ ...week, own: [{ ...opus, ratio: 2 }] }], 'own')[1]).toBe('Its minutes ran: 2.0× short')
    // One that gave no minutes is listed after those with figures, whichever the host named first.
    const gpt = { family: 'gpt', harness: 'codex', words: 3, builds: 9, gave: 0, ratio: null, low: null, high: null, within: null, corrected: null }
    expect(reportTable([{ ...week, own: [gpt, opus] }]).sections[0].groups.map((g) => g.who!.name)).toEqual(['Opus on Claude Code', 'GPT on Codex'])
  })

  it('says nothing kept in a section rows would stand in, and leaves out a section no window has a record for', () => {
    const nothing = (days: number): EtaReport => ({ days, own: [], board: null, bootsPerDay: null })
    const table = reportTable([nothing(7), nothing(30)])
    expect(table.sections.map((s) => [s.key, s.groups.length, s.none])).toEqual([
      ['own', 0, 'No build that gave minutes for every step has finished'],
      ['board', 0, 'No run with a kept time has finished']
    ])
    // The board kept in one window alone: its rows, with nothing in the other.
    expect(rows([nothing(7), month], 'board')[0]).toBe('Finished runs:  | 90')
    // A host that keeps the records and has none yet says so.
    const empty = reportTable([{ ...nothing(7), restate: [], percent: { runs: 0, looks: 0, miss: null, marks: [] } }])
    expect(empty.sections.map((s) => [s.key, s.groups.length, s.none])).toEqual([
      ['own', 0, 'No build that gave minutes for every step has finished'],
      ['board', 0, 'No run with a kept time has finished'],
      ['restate', 0, 'No build was asked about its minutes, and none restated them'],
      ['percent', 0, 'No run that was said a percent has finished']
    ])
  })

  it('minutes kept true: a model a group, asked and answered, and the reckoning only where restatements were judged', () => {
    const restate = [
      { family: 'opus', harness: 'claude', asked: 3, answered: 2, builds: 5, restated: 2, judged: 2, before: 12 * 60_000, after: 5 * 60_000 },
      { family: 'gpt', harness: 'codex', asked: 0, answered: 0, builds: 9, restated: 0, judged: 0, before: null, after: null }
    ]
    expect(rows([{ ...week, restate }], 'restate')).toEqual([
      'Opus on Claude Code (claude)',
      'Times asked about its minutes: 3',
      'Answered with minutes: 2 of 3',
      'Builds that restated: 2 of 5',
      "The host's reckoning from the end before a restatement: 12 min",
      "The host's reckoning from the end after one: 5 min",
      'Restatements judged: 2',
      'GPT on Codex (codex)',
      'Times asked about its minutes: 0',
      'Builds that restated: 0 of 9'
    ])
  })

  it('the percent: a mark enough looks stand behind is two rows, and a window with looks near none says so', () => {
    const marks = [
      { said: 50, looks: 160, truth: 55, low: 25, high: 85 },
      { said: 25, looks: 120, truth: 20, low: 10, high: 45 },
      { said: 75, looks: 4, truth: 70, low: 40, high: 95 }
    ]
    const table = reportTable([
      { ...week, percent: { runs: 3, looks: 9, miss: 16, marks: [] } },
      { ...month, percent: { runs: 18, looks: 412, miss: 13.4, marks } }
    ])
    const percent = table.sections.find((s) => s.key === 'percent')!
    expect(percent.groups[0].rows.map((r) => `${r.label}: ${r.cells.join(' | ')}`)).toEqual([
      'Said near 25%, truly through in the middle:  | 20%',
      'Said near 25%, 8 looks in 10 between:  | 10% to 45%',
      'Said near 50%, truly through in the middle:  | 55%',
      'Said near 50%, 8 looks in 10 between:  | 25% to 85%',
      'Off by, in the middle: 16 points | 13 points',
      'Looks: 9 | 412',
      'Finished runs: 3 | 18'
    ])
    expect(percent.notes).toEqual(['7 days: too few looks near 25, 50 or 75 to say where a thread truly was.'])
  })
})

it('keeps the legacy table when needed and reports the actual samples and misses when available', () => {
  const score = { miss: 1.25, onTime: 0.87, withinTen: 0.52 }
  const report: EtaReport = { ...week, accuracy: [
    { scope: 'board', first: score, half: score, last: score, finishes: 8, marks: [] },
    { scope: 'persistent', finishes: 0, marks: [{ point: 50, runs: 5, displayed: 3, miss: 8 }] },
    { scope: 'batches', finishes: 2, marks: [], first: score, half: score, last: score }
  ] }
  expect(rows([report], 'accuracy')).toContain('Whole batches ()')
  expect(rows([report], 'accuracy')).toContain('Within 10 min of last forecast: 52%')
  expect(rows([report], 'accuracy')).toContain('Done by last forecast: 87%')
  expect(rows([report], 'accuracy')).toContain('Progress miss at 50%: 8 pt (5)')
  expect(reportWords(report).join(' ')).toContain('3 after display holds')
  expect(rows([week], 'accuracy')).toEqual([])
})
