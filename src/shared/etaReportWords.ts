import type { EtaAccuracy, EtaJobScore, EtaReport, EtaReportOwn } from './contract-eta'

/**
 * The report of how good the expected times are, in the lines he reads
 * (docs/agents/etas.md "The report"): the host sends numbers (`eta.report`,
 * `EtaReport`) and every reader says them with this one function: the
 * computer's page in Settings, the command (scripts/eta-report.ts).
 */

/** A model's family and its harness in his words ("Opus on Claude Code"): the report's lines and its table name a model one way. */
export const modelWords = (o: { family: string; harness: string }): string => `${FAMILY[o.family] ?? o.family}${o.harness ? ` on ${HARNESS[o.harness] ?? o.harness}` : ''}`
const FAMILY: Record<string, string> = { opus: 'Opus', fable: 'Fable', gpt: 'GPT', sonnet: 'Sonnet', muse: 'Muse' }
const HARNESS: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor', muse: 'Muse Code' }
export const times = (x: number): string => (x >= 10 ? x.toFixed(0) : x >= 1 ? x.toFixed(1) : x.toFixed(2))
const inTen = (x: number): string => `${Math.round(x * 10)} times in 10`
/** Which sentence asked for the minutes (track.ts ESTIMATE_WORDS_VERSION): a level is one wording's. */
export const wording = (words: number): string => (words <= 1 ? 'asked with the first wording' : words === 2 ? 'asked with the wording of 2026-12-07' : words === 3 ? 'asked with the wording of 2026-12-08' : `asked with wording ${words}`)
/** How few looks near a percent make a reading of it. */
export const PERCENT_LOOKS = 5
export const minutes = (ms: number): string => `${Math.max(1, Math.round(ms / 60_000))} min`

const SCOPES: Record<EtaAccuracy['scope'], string> = {
  board: 'All board runs', threads: 'Threads excluding Persistent', persistent: 'Persistent', agents: 'Subagents', batches: 'Whole batches'
}

export function accuracyName(g: EtaAccuracy): string {
  if (!g.tier) return SCOPES[g.scope]
  const [effort, version] = g.tier.split('/')
  const name = version?.replace(/^gpt-/, 'GPT ').replace(/-astra$/, ' Astra')
    .replace(/^(opus|fable|sonnet)-(\d+)-(\d+)$/, (_, model: string, a: string, b: string) => `${FAMILY[model]} ${a}.${b}`)
  return `${name || g.family} · ${effort.charAt(0).toUpperCase()}${effort.slice(1)}${g.scope === 'agents' ? ' · Subagents' : ''}`
}

const JOB_NAMES: Record<string, string> = {
  lands: 'Batch builds through landing', batch: 'Other batch threads', solo: 'Solo threads', agent: 'Subagents', master: 'Whole batches'
}
export const JOB_MARKS = { first: 'First', quarter: 'At 25%', half: 'Halfway', threeQuarter: 'At 75%', last: 'Last' } as const
export const jobMarks = Object.keys(JOB_MARKS) as (keyof typeof JOB_MARKS)[]
export function driftName({ family, tier }: { family: string; tier: string }): string {
  const name = FAMILY[family] ?? family
  return tier ? accuracyName({ scope: 'threads', tier, family: name, finishes: 0, marks: [] }) : name
}

export function jobName(g: EtaJobScore): string {
  const who: Record<string, string> = { own: 'Thread', master: 'Master', merge: 'Merge' }
  const name = JOB_NAMES[g.scope]
  if (!name) return ''
  if (g.family) {
    const model = g.tier ? accuracyName({ scope: 'threads', tier: g.tier, family: g.family, finishes: 0, marks: [] }) : FAMILY[g.family] ?? g.family
    return [name, model].join(' · ')
  }
  if (g.turns) return name + ' · ' + g.turns + (g.turns === 1 ? ' turn' : ' turns')
  if (g.by === 'none') return name + ' · No recorded review'
  if (!g.by) return name
  const reviewers = g.by.split('+').map(key => who[key])
  return reviewers.every(Boolean) ? [name, reviewers.join(' and '), g.rounds + (g.rounds === 1 ? ' round' : ' rounds')].join(' · ') : ''
}

export function jobWords(g: EtaJobScore): string {
  const pieces = [jobName(g), g.jobs + (g.jobs === 1 ? ' job' : ' jobs')]
  for (const k of jobMarks) {
    const score = g[k]
    if (score) pieces.push(`${JOB_MARKS[k]} off by ${score.miss.toFixed(1)} min, ${Math.round(score.withinTen*100)}% within 10 min, ${Math.round(score.onTime*100)}% done by forecast`)
  }
  if (g.ratio !== undefined) pieces.push('First estimate ' + times(g.ratio) + '× actual time left')
  if (g.silent !== undefined) pieces.push('No time shown for ' + Math.round(g.silent*100) + '% of elapsed time')
  for (const m of g.marks ?? []) pieces.push(`Progress at ${m.point}% off by ${m.miss.toFixed(1)} points (${m.jobs})`)
  if (g.percent !== undefined && !g.marks?.some(m => m.point === 50)) pieces.push('Progress halfway off by ' + g.percent.toFixed(1) + ' points')
  return pieces.join('. ') + '.'
}

/** The report as the lines he reads: one a model, the board's, the restarts. Says so where nothing was kept. */
export function reportWords(r: EtaReport): string[] {
  const span = `the last ${r.days} days`
  const lines: string[] = []
  for (const flag of r.drift ?? []) {
    lines.push(`${driftName(flag)} median first forecast miss rose from ${flag.was.toFixed(1)} min last week to ${flag.now.toFixed(1)} min over the last 7 days (${flag.jobs} jobs).`)
  }
  for (const p of r.plans ?? []) {
    const who = FAMILY[p.family] ?? p.family
    if (p.plans) lines.push(`${who} included review, fixes or landing in ${p.staged} of ${p.plans} first batch plans over ${r.days} days.`)
    if (p.asks) lines.push(`${who} answered ${p.answered} of ${p.asks} event prompts with minutes over ${r.days} days.`)
  }
  if (r.jobs?.length) {
    lines.push('Jobs over ' + span, ...r.jobs.filter(jobName).map(jobWords))
    if (r.baseline) {
      lines.push(`Baseline for ${r.baseline.days} days ending ${new Date(r.baseline.at).toISOString().slice(0,10)}`,
        ...r.baseline.jobs.filter(g => jobName(g) && !g.family && !g.by && !g.turns).map(jobWords))
    }
    lines.push('Turns')
  }
  const gave = r.own.filter((o): o is EtaReportOwn & { ratio: number; low: number; high: number; within: number; corrected: number } => o.gave > 0 && o.ratio !== null && o.low !== null && o.high !== null && o.within !== null && o.corrected !== null)
  if (!gave.length) lines.push(`Threads' own minutes, ${span}: no build that gave minutes for every step has finished.`)
  for (const o of gave) {
    const who = `${FAMILY[o.family] ?? o.family}${o.harness ? ` on ${HARNESS[o.harness] ?? o.harness}` : ''}`
    const long =
      o.ratio >= 0.95 && o.ratio <= 1.05
        ? `ran as said (a run took ${times(o.ratio)} times what its thread said`
        : o.ratio < 1
          ? `ran ${times(1 / o.ratio)} times long (a run took ${times(o.ratio)} of what its thread said`
          : `ran ${times(o.ratio)} times short (a run took ${times(o.ratio)} times what its thread said`
    lines.push(
      `Threads' own minutes, ${span}: ${who} ${long}, ${times(o.low)} to ${times(o.high)} for 8 in 10; ${o.gave} run${o.gave === 1 ? '' : 's'}). Within twice as said ${inTen(o.within)}; ${inTen(o.corrected)} after the host's correction. ${o.gave} of ${o.builds} builds gave minutes (${wording(o.words)}).`
    )
  }
  for (const o of r.own.filter((x) => x.gave === 0)) lines.push(`${FAMILY[o.family] ?? o.family}${o.harness ? ` on ${HARNESS[o.harness] ?? o.harness}` : ''}: none of ${o.builds} builds gave minutes for every step (${wording(o.words)}).`)
  if (r.board) lines.push(`The board's times, ${span}: ${r.board.runs} finished run${r.board.runs === 1 ? '' : 's'}. Done by the time first said ${inTen(r.board.heldFirst)}, by the time last said ${inTen(r.board.heldLast)}${r.board.ratio !== null ? `; in the middle a run took ${times(r.board.ratio)} times what the first time allowed` : ''}.`)
  else lines.push(`The board's times, ${span}: no run with a kept time has finished.`)
  // Minutes kept true: one line a model that was asked or that restated; a model that never answered an ask with
  // minutes is named, as one that gives none is.
  for (const o of r.restate ?? []) {
    const who = `${FAMILY[o.family] ?? o.family}${o.harness ? ` on ${HARNESS[o.harness] ?? o.harness}` : ''}`
    const asked = o.asked ? (o.answered ? `asked ${o.asked} time${o.asked === 1 ? '' : 's'}, it answered with minutes after ${o.answered}` : `asked ${o.asked} time${o.asked === 1 ? '' : 's'}, it never answered with minutes`) : 'never asked'
    const builds = o.builds ? ` ${o.restated} of ${o.builds} builds restated.` : ''
    const truer = o.judged && o.before !== null && o.after !== null ? ` The host's reckoning was ${minutes(o.after)} from the end after a restatement, ${minutes(o.before)} before (${o.judged} restatement${o.judged === 1 ? '' : 's'}).` : ''
    lines.push(`Minutes kept true, ${span}: ${who}, ${asked}.${builds}${truer}`)
  }
  if (r.restate && !r.restate.length) lines.push(`Minutes kept true, ${span}: no build was asked about its minutes, and none restated them.`)
  // The percent done: when it said about 25, 50 and 75, where the run truly was. A mark few looks stand behind is left out.
  if (r.percent) {
    const marks = r.percent.marks.filter((m): m is typeof m & { truth: number; low: number; high: number } => m.looks >= PERCENT_LOOKS && m.truth !== null && m.low !== null && m.high !== null)
    const over = `${r.percent.looks} look${r.percent.looks === 1 ? '' : 's'} at ${r.percent.runs} finished run${r.percent.runs === 1 ? '' : 's'}`
    const off = r.percent.miss !== null ? `${Math.round(r.percent.miss)} point${Math.round(r.percent.miss) === 1 ? '' : 's'}` : null
    if (!r.percent.looks) lines.push(`The percent done, ${span}: no run that was said a percent has finished.`)
    // The distance over every look is said whenever there are looks; where a thread truly was, only near a mark enough looks stand behind.
    else if (!marks.length) lines.push(`The percent done, ${span}: ${off ? `off by ${off} in the middle over ${over}` : over}; too few near 25, 50 or 75 to say where a thread truly was.`)
    else {
      const said = marks.map((m, i) => `said ${m.said}, ${i === 0 ? 'a thread was truly ' : 'truly '}${Math.round(m.truth)}% through${i === 0 ? ' in the middle' : ''} (${Math.round(m.low)} to ${Math.round(m.high)}${i === 0 ? ' for 8 in 10' : ''})`)
      lines.push(`The percent done, ${span}: ${said.join('; ')}.${off ? ` Off by ${off} in the middle;` : ''} ${over}.`)
    }
  }
  for (const g of r.accuracy ?? []) {
    const label = accuracyName(g)
    if (g.first && g.half && g.last) {
      const misses = [g.first, g.half, g.last].map(x => x.miss.toFixed(1)).join(', ')
      lines.push(`${label} over ${r.days} days (${g.finishes} finishes). Median absolute miss at first, halfway and last was ${misses} min. ${Math.round(g.last.withinTen * 100)}% finished within 10 min of the last forecast and ${Math.round(g.last.onTime * 100)}% by it.`)
    }
    for (const m of g.marks) lines.push(`${label} at ${m.point}% of active time. Median miss of ${m.miss.toFixed(1)} points across ${m.runs} runs (${m.displayed} after display holds).`)
  }
  if (r.bootsPerDay !== null) lines.push(`The host started ${times(r.bootsPerDay)} times a day.`)
  return lines
}
