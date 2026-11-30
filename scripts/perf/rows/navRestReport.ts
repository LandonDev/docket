/**
 * The nav pass's table from `rest-*` results: one line a press.
 *
 *   bun scripts/perf/rows/navRestReport.ts <results.json…>
 */
import { readFileSync } from 'node:fs'
import type { RunResults } from '../run'
import type { NavSample } from './navRest'

const fmt = (n: number | null | undefined): string => (n === null || n === undefined ? '–' : String(Math.round(n)))
const asks = (by: Record<string, number>): string => {
  const total = Object.values(by).reduce((a, b) => a + b, 0)
  if (!total) return '0'
  return `${total}: ` + Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k.replace(/^box:/, '')}${n > 1 ? '×' + n : ''}`).join(', ')
}

for (const file of process.argv.slice(2)) {
  const run = JSON.parse(readFileSync(file, 'utf8')) as RunResults
  console.log(`\n### ${run.id} (${run.family}, link ${run.link ? `${run.link.rttMs}/${run.link.rateMbit}${run.link.jitter ? '/j' + run.link.jitter : ''}` : 'none'}, commit ${run.commit})\n`)
  console.log('| row | press | accepted | commit | first frame | usable | settled | recalcs | sent | awaited before first frame | longest task (all >50 ms) | asks before first frame | asks before usable | LifeOS f/u | asks 1 s after | waited on | chunks | nodes −/+ to usable (to settled) |')
  console.log('|' + '---|'.repeat(18))
  for (const row of run.rows) {
    if (row.notRun) {
      console.log(`| ${row.id} | not run: ${row.notRun} |` + '|'.repeat(16))
      continue
    }
    row.samples.forEach((raw, i) => {
      const s = raw as NavSample
      const nav = s.nav
      const tasks = nav?.tasks ?? []
      const longest = tasks.length ? Math.max(...tasks.map((t) => t.ms)) : 0
      const sum = nav?.summary
      const chunks = (nav?.scripts ?? []).filter((c) => nav?.usable === null || c.at <= (nav?.usable ?? Infinity))
      const settled = nav?.settled ?? null
      console.log([
        row.id, `${i + 1}${s.case ? ' ' + s.case : ''}`, fmt(s.accepted), fmt(s.commit ?? s.first), fmt(s.firstFrame ?? nav?.firstFrame), fmt(s.usable) + (s.error ? ` (${s.error.slice(0, 80)})` : ''),
        settled === null ? (nav ? `never quiet in cap${nav.movingAtCap ? ' (animating)' : ''}` : '–') : fmt(settled),
        fmt(s.recalcs), fmt(s.asksSent), fmt(s.asksAwaited),
        `${longest}${tasks.length ? ' [' + tasks.map((t) => `${t.ms}@${t.at}`).join(' ') + ']' : ''}`,
        sum ? asks(sum.beforeFirst) : '–', sum ? asks(sum.beforeUsable) : asks(s.counts.t), sum ? `${sum.lifeosBeforeFirst}/${sum.lifeosBeforeUsable}` : String(s.counts.c),
        sum ? asks(sum.afterUsable) : asks(s.after.t), sum ? [...sum.usableWaitedOn].join('; ') || '–' : '–',
        chunks.length ? chunks.map((c) => `${c.name} ${Math.round(c.bytes / 1024)}k`).join(', ') : '0',
        nav ? `${nav.nodes.removedToUsable}/${nav.nodes.addedToUsable} (${nav.nodes.removed}/${nav.nodes.added})` : '–'
      ].join(' | ').replace(/^/, '| ').replace(/$/, ' |'))
    })
  }
  for (const row of run.rows) for (const [i, raw] of row.samples.entries()) {
    const s = raw as NavSample
    if (s.trace) console.log(`\ntrace ${row.id} #${i + 1}${s.case ? ' ' + s.case : ''}: ${JSON.stringify(s.trace)}`)
  }
}
