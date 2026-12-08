import type { EtaReport, EtaReportOwn } from './contract-eta'

/**
 * The report of how good the expected times are, in the lines he reads
 * (docs/agents/etas.md "The report"): the host sends numbers (`eta.report`,
 * `EtaReport`) and every reader says them with this one function: the
 * computer's page in Settings, the command (scripts/eta-report.ts).
 */

const FAMILY: Record<string, string> = { opus: 'Opus', fable: 'Fable', gpt: 'GPT', sonnet: 'Sonnet', muse: 'Muse' }
const HARNESS: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor', muse: 'Muse Code' }
const times = (x: number): string => (x >= 10 ? x.toFixed(0) : x >= 1 ? x.toFixed(1) : x.toFixed(2))
const inTen = (x: number): string => `${Math.round(x * 10)} times in 10`
/** Which sentence asked for the minutes (track.ts ESTIMATE_WORDS_VERSION): a level is one wording's. */
const wording = (words: number): string => (words <= 1 ? 'asked with the first wording' : words === 2 ? 'asked with the wording of 2026-12-07' : `asked with wording ${words}`)

/** The report as the lines he reads: one a model, the board's, the restarts. Says so where nothing was kept. */
export function reportWords(r: EtaReport): string[] {
  const span = `the last ${r.days} days`
  const lines: string[] = []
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
  if (r.bootsPerDay !== null) lines.push(`The host started ${times(r.bootsPerDay)} times a day.`)
  return lines
}
