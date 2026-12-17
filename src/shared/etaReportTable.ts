import type { EtaAccuracy, EtaJobScore, EtaReport, EtaReportOwn, EtaReportRestate } from './contract-eta'
import { accuracyName, driftName, JOB_MARKS, jobMarks, jobName, minutes, modelWords, PERCENT_LOOKS, times, wording } from './etaReportWords'

/**
 * The report of how good the expected times are as a table (docs/agents/
 * etas.md "The report"): a row a measure, a column a window, so the 7 days
 * and the 30 stand side by side and a figure is read across. It reads the
 * same `EtaReport`s `reportWords` says as sentences (the command still
 * prints those), and says each figure the way they do. Pure: the computer's
 * page in Settings draws it.
 */

/** A figure in a window's column; null where that window kept nothing for the row. */
export type ReportCell = string | null
export type ReportRow = { label: string; cells: ReportCell[] }
/** Rows that belong together: a model's (its name, the harness whose mark it wears, and a line under the name), or a section's own. */
export type ReportGroup = { key: string; who?: { name: string; harness: string; note: string }; rows: ReportRow[] }
export type ReportSection = {
  key: 'drift' | 'plans' | 'accuracy' | 'turns' | 'tiers' | 'own' | 'board' | 'restate' | 'percent' | 'host'
  title: string
  groups: ReportGroup[]
  /** said in the rows' place when no window kept anything for the section */
  none: string
  /** what a window could not say, under the rows */
  notes: string[]
}
export type ReportTable = { windows: string[]; sections: ReportSection[] }

/** Every part of an `EtaReport` the table reads: a part added to the report is added here with its rows (etaReportTable.test.ts). */
export const TABLE_READS = ['days', 'drift', 'plans', 'jobs', 'baseline', 'accuracy', 'own', 'board', 'bootsPerDay', 'restate', 'percent'] as const satisfies readonly (keyof EtaReport)[]

const ofTen = (x: number): string => `${Math.round(x * 10)} in 10`
const fold = (x: number): string => `${times(x)}×`
const points = (x: number): string => `${Math.round(x)}%`
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** A row over every window, each cell made from that window's own entry; null where it has none. */
const across = <T>(per: (T | undefined)[], label: string, cell: (entry: T) => ReportCell): ReportRow => ({ label, cells: per.map((entry) => (entry === undefined ? null : cell(entry))) })
/** Rows some window has a figure for: a row of nothing is not drawn. */
const kept = (rows: ReportRow[]): ReportRow[] => rows.filter((row) => row.cells.some((cell) => cell !== null))
/** Each thing a list of windows names, in the order first met, with its entry in each window. */
function byKey<T>(windows: T[][], keyOf: (entry: T) => string): { key: string; per: (T | undefined)[] }[] {
  const keys: string[] = []
  for (const window of windows) for (const entry of window) if (!keys.includes(keyOf(entry))) keys.push(keyOf(entry))
  return keys.map((key) => ({ key, per: windows.map((window) => window.find((entry) => keyOf(entry) === key)) }))
}
const groupsWith = (groups: ReportGroup[]): ReportGroup[] => groups.filter((group) => group.rows.length > 0)

/** How a model's minutes ran against its runs, as the lines say it: long where a run took less than said, short where more. */
const ran = (ratio: number): string => (ratio >= 0.95 && ratio <= 1.05 ? 'As said' : ratio < 1 ? `${fold(1 / ratio)} long` : `${fold(ratio)} short`)

function ownGroups(reports: EtaReport[]): ReportGroup[] {
  type Scored = EtaReportOwn & { ratio: number; low: number; high: number; within: number; corrected: number }
  // The lines' own rule: a model's figures are said only where every one of them is there.
  const scored = (o: EtaReportOwn): o is Scored => o.gave > 0 && o.ratio !== null && o.low !== null && o.high !== null && o.within !== null && o.corrected !== null
  const figure = (cell: (o: Scored) => string) => (o: EtaReportOwn): ReportCell => (scored(o) ? cell(o) : null)
  const groups = groupsWith(
    byKey(
      reports.map((r) => r.own),
      (o) => `${o.family}|${o.harness}|${o.words}`
    ).map(({ key, per }) => {
      const first = per.find((o) => o !== undefined)!
      return {
        key,
        who: { name: modelWords(first), harness: first.harness, note: capital(wording(first.words)) },
        rows: kept([
          across(per, 'Its minutes ran', figure((o) => ran(o.ratio))),
          across(per, 'A run took, of the minutes its thread said', figure((o) => fold(o.ratio))),
          across(per, '8 runs in 10 took', figure((o) => `${fold(o.low)} to ${fold(o.high)}`)),
          across(per, 'Within twice the minutes said', figure((o) => ofTen(o.within))),
          across(per, "Within twice after the host's correction", figure((o) => ofTen(o.corrected))),
          // Said for a model with figures, and for one none of whose builds gave minutes.
          across(per, 'Builds that gave minutes', (o) => (scored(o) || o.gave === 0 ? `${o.gave} of ${o.builds}` : null))
        ])
      }
    })
  )
  // A model with figures before one that gave none, as the lines list them; each set in the order first met.
  const hasFigures = (group: ReportGroup): boolean => group.rows.length > 1
  return [...groups.filter(hasFigures), ...groups.filter((group) => !hasFigures(group))]
}

function restateGroups(reports: EtaReport[]): ReportGroup[] {
  const judged = (o: EtaReportRestate): boolean => o.judged > 0 && o.before !== null && o.after !== null
  return groupsWith(
    byKey(
      reports.map((r) => r.restate ?? []),
      (o) => `${o.family}|${o.harness}`
    ).map(({ key, per }) => {
      const first = per.find((o) => o !== undefined)!
      return {
        key,
        who: { name: modelWords(first), harness: first.harness, note: '' },
        rows: kept([
          across(per, 'Times asked about its minutes', (o) => `${o.asked}`),
          across(per, 'Answered with minutes', (o) => (o.asked ? `${o.answered} of ${o.asked}` : null)),
          across(per, 'Builds that restated', (o) => (o.builds ? `${o.restated} of ${o.builds}` : null)),
          across(per, "The host's reckoning from the end before a restatement", (o) => (judged(o) ? minutes(o.before!) : null)),
          across(per, "The host's reckoning from the end after one", (o) => (judged(o) ? minutes(o.after!) : null)),
          across(per, 'Restatements judged', (o) => (judged(o) ? `${o.judged}` : null))
        ])
      }
    })
  )
}

function percentSection(reports: EtaReport[], windows: string[]): ReportSection {
  const per = reports.map((r) => r.percent)
  type Mark = NonNullable<EtaReport['percent']>['marks'][number]
  const read = (m: Mark): boolean => m.looks >= PERCENT_LOOKS && m.truth !== null && m.low !== null && m.high !== null
  const marks = byKey(
    per.map((p) => (p ? p.marks.filter(read) : [])),
    (m) => `${m.said}`
  ).sort((a, b) => Number(a.key) - Number(b.key))
  const rows = kept([
    ...marks.flatMap(({ key, per: at }) => [
      across(at, `Said near ${key}%, truly through in the middle`, (m) => points(m.truth!)),
      across(at, `Said near ${key}%, 8 looks in 10 between`, (m) => `${points(m.low!)} to ${points(m.high!)}`)
    ]),
    across(per, 'Off by, in the middle', (p) => (p.looks && p.miss !== null ? `${Math.round(p.miss)} point${Math.round(p.miss) === 1 ? '' : 's'}` : null)),
    across(per, 'Looks', (p) => (p.looks ? `${p.looks}` : null)),
    across(per, 'Finished runs', (p) => (p.looks ? `${p.runs}` : null))
  ])
  // A window with looks and none near a mark says so: its mark rows are empty for a reason.
  const notes = per.flatMap((p, i) => (p && p.looks && !p.marks.some(read) ? [`${capital(windows[i])}: too few looks near 25, 50 or 75 to say where a thread truly was.`] : []))
  return { key: 'percent', title: 'The percent done', groups: rows.length ? [{ key: 'percent', rows }] : [], none: 'No run that was said a percent has finished', notes }
}

/** Scored once per run, with an explicit count for each progress mark. */
function accuracyGroups(reports: EtaReport[], detail: boolean): ReportGroup[] {
  const groups = byKey(reports.map(r => (r.accuracy ?? []).filter(g => !!g.tier === detail)),
    g => [g.scope, g.family, g.tier].join('|'))
  const order = ['board', 'threads', 'persistent', 'agents', 'batches']
  const first = (per: (EtaAccuracy | undefined)[]) => per.find(g => g !== undefined)!
  return groups.sort((a, b) => order.indexOf(first(a.per).scope) - order.indexOf(first(b.per).scope)).map(({ key, per }) => {
    const g = first(per)
    const minutesOff = (at: 'first' | 'half' | 'last') => (x: EtaAccuracy) => x[at] ? `${x[at].miss.toFixed(1)} min` : null
    const note = g.scope === 'board' || g.scope === 'batches' ? '' :
      per.some(x => x?.marks.some(m => m.displayed < m.runs)) ? 'Includes earlier readings before display holds' : ''
    return {
      key, who: { name: accuracyName(g), harness: '', note },
      rows: kept([
        across(per, 'Recorded finishes', x => x.finishes ? String(x.finishes) : null),
        across(per, 'First forecast miss', minutesOff('first')),
        across(per, 'Halfway forecast miss', minutesOff('half')),
        across(per, 'Last forecast miss', minutesOff('last')),
        ...(g.scope === 'board' ? [
          across(per, 'Within 10 min of first forecast', x => x.first ? points(x.first.withinTen * 100) : null),
          across(per, 'Done by first forecast', x => x.first ? points(x.first.onTime * 100) : null)
        ] : []),
        across(per, 'Within 10 min of last forecast', x => x.last ? points(x.last.withinTen * 100) : null),
        across(per, 'Done by last forecast', x => x.last ? points(x.last.onTime * 100) : null),
        ...[25, 50, 75].map(point => across(per, `Progress miss at ${point}%`, x => {
          const m = x.marks.find(mark => mark.point === point)
          return m ? `${Number(m.miss.toFixed(1))} pt (${m.runs})` : null
        }))
      ])
    }
  })
}

function jobGroups(reports: EtaReport[], detail: boolean): ReportGroup[] {
  const entries = reports.map(r => (r.jobs ?? []).filter(g => jobName(g) && !!g.family === detail))
  const keyOf = (g: EtaJobScore) => [g.scope, g.family, g.tier, g.turns, g.by, g.rounds].join('|')
  const rows = byKey(entries, keyOf)
  const order = ['lands','batch','solo','agent','master']
  const first = (a: typeof rows[number]) => a.per.find(g => g !== undefined)!
  const rank = (g: EtaJobScore) => order.indexOf(g.scope) + (g.turns || g.by ? 5 : 0)
  return rows.sort((a,b) => rank(first(a))-rank(first(b))).map(entry => {
    const { key, per } = entry
    const g = first(entry)
    const baseline = reports.map(r => r.days === r.baseline?.days ? r.baseline.jobs.find(b => keyOf(b) === key) : undefined)
    return {
      key: 'job|' + key, who: { name: detail ? 'Jobs · ' + jobName(g) : jobName(g), harness: '', note: '' },
      rows: kept([
        across(per, 'Finished jobs', x => String(x.jobs)),
        ...jobMarks.map(k => across(per, 'Forecast miss · ' + JOB_MARKS[k], x => x[k] ? x[k].miss.toFixed(1) + ' min' : null)),
        across(baseline, 'First forecast miss at baseline', x => x.first ? x.first.miss.toFixed(1) + ' min' : null),
        ...jobMarks.flatMap(k => [
          across(per, 'Within 10 min · ' + JOB_MARKS[k], x => x[k] ? points(x[k].withinTen * 100) : null),
          across(per, 'Done by forecast · ' + JOB_MARKS[k], x => x[k] ? points(x[k].onTime * 100) : null)
        ]),
        across(per, 'First estimate / actual time left', x => x.ratio === undefined ? null : fold(x.ratio)),
        across(per, 'Time without a forecast', x => x.silent === undefined ? null : points(x.silent * 100)),
        ...[25,50,75].map(p => across(per, 'Progress miss at ' + p + '%', x => {
          const m = x.marks?.find(mark => mark.point === p)
          return m ? `${m.miss.toFixed(1)} pt (${m.jobs})` : p === 50 && x.percent !== undefined ? x.percent.toFixed(1) + ' pt' : null
        }))
      ])
    }
  })
}

/** The reports of one host, each a window, as one table: its sections in the order the lines are said. A section no window has a record for is left out. */
export function reportTable(reports: EtaReport[]): ReportTable {
  const windows = reports.map((r) => `${r.days} days`)
  const sections: ReportSection[] = []
  const flags = reports.find(r => r.days === 7)?.drift
  if (flags?.length) sections.push({
    key: 'drift', title: 'First forecast miss doubled', none: '',
    groups: [{ key: 'drift', rows: flags.map(f => ({
      label: `${driftName(f)} (${f.jobs} jobs this week)`,
      cells: [f.was, f.now].map(m => `${m.toFixed(1)} min`)
    })) }],
    notes: ['Median miss rose by at least five minutes, with at least five jobs in each week.']
  })
  // ExpectedTimes pins 'accuracy' above its model disclosure.
  const jobs = jobGroups(reports, false)
  const baseline = reports.find(r => r.baseline?.days === r.days)?.baseline
  if (jobs.length) sections.push({
    key: 'accuracy', title: 'Jobs', groups: jobs, none: '',
    notes: ['A job spans all turns through acceptance. Miss is the median distance either way. A gap counts as done now.',
      'Progress compares the percent shown with the share of work done. Counts in parentheses show jobs.',
      ...(baseline ? [`The baseline covers ${baseline.days} days ending ${new Date(baseline.at).toISOString().slice(0,10)}.`] : [])]
  })
  const summary = accuracyGroups(reports, false)
  if (summary.length) {
    sections.push({
      key: jobs.length ? 'turns' : 'accuracy', title: jobs.length ? 'Turns' : 'Forecast accuracy', groups: summary, none: '',
      notes: ['Miss is the median distance either way. Halfway uses the clock from first forecast to finish.',
        'Progress uses one reading near each share of active time. Counts in parentheses show runs. Parallel batches have no progress score.']
    })
  }
  const tiers = accuracyGroups(reports, true)
  const models = jobGroups(reports, true)
  if (jobs.length) for (const g of tiers) if (g.who) g.who.name = 'Turns · ' + g.who.name
  if (tiers.length || models.length) sections.push({ key: 'tiers', title: 'By model and effort', groups: [...models,...tiers], none: '', notes: ['A model appears with at least five finishes or five readings at one mark.'] })
  sections.push({ key: 'own', title: "Threads' own minutes", groups: ownGroups(reports), none: 'No build that gave minutes for every step has finished', notes: [] })
  const board = kept([
    across(reports.map((r) => r.board ?? undefined), 'Finished runs', (b) => `${b.runs}`),
    across(reports.map((r) => r.board ?? undefined), 'Done by the time first said', (b) => ofTen(b.heldFirst)),
    across(reports.map((r) => r.board ?? undefined), 'Done by the time last said', (b) => ofTen(b.heldLast)),
    across(reports.map((r) => r.board ?? undefined), 'In the middle a run took, of what the first time allowed', (b) => (b.ratio !== null ? fold(b.ratio) : null))
  ])
  if (!reports.some(r => r.accuracy?.some(g => g.scope === 'board'))) sections.push({ key: 'board', title: "The board's times", groups: board.length ? [{ key: 'board', rows: board }] : [], none: 'No run with a kept time has finished', notes: [] })
  const plans = byKey(reports.map(r => r.plans ?? []), p => p.family)
  if (plans.length) sections.push({
    key: 'plans', title: 'Staged plans', none: '',
    groups: plans.map(({ key, per }) => ({
      key, who: { name: modelWords({ family: key, harness: '' }), harness: '', note: '' },
      rows: kept([
        across(per, 'First batch plans with review, fixes or landing', p => p.plans ? `${p.staged} of ${p.plans}` : null),
        across(per, 'Event prompts answered with minutes', p => p.asks ? `${p.answered} of ${p.asks}` : null)
      ])
    })),
    notes: ['Event prompts follow review findings, new instructions or a return after a long stop.']
  })
  if (reports.some((r) => r.restate)) sections.push({ key: 'restate', title: 'Minutes kept true', groups: restateGroups(reports), none: 'No build was asked about its minutes, and none restated them', notes: [] })
  if (reports.some((r) => r.percent)) {
    const section = percentSection(reports, windows)
    if (summary.length) section.title = 'All readings before holds'
    sections.push(section)
  }
  const boots = kept([across(reports.map((r) => r.bootsPerDay ?? undefined), 'Starts a day', (n) => times(n))])
  if (boots.length) sections.push({ key: 'host', title: 'The host', groups: [{ key: 'host', rows: boots }], none: '', notes: [] })
  return { windows, sections }
}
