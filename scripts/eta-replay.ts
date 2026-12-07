/**
 * The ETA estimator's measure and its seed (docs/agents/etas.md "How far
 * off it is"). Plays the traces scripts/eta-history.ts wrote, in the order
 * the threads ran, and prints how far the estimate was from the truth at a
 * quarter, half and three quarters of each thread's working time.
 *
 * Run:  bun scripts/eta-replay.ts [--traces <traces.jsonl>] [--write]
 *   --write  writes src/main/server/eta/seed.json (what the model had
 *            learned by the end, and the blend fitted on every thread) and
 *            replay.fixture.json.gz (the newest threads with no text in
 *            them, and the model and blend as they stood before them: what
 *            eta/replay.test.ts holds to its floor).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { Model, type Stats } from '../src/main/server/eta/model'
import { momentOf, replay, summarize, type ReplayShot, type Trace } from '../src/main/server/eta/replay'
import { fitBlend, type Blend } from '../src/main/server/eta/work'
import { packTrace } from '../src/main/server/eta/fixture'

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const write = process.argv.includes('--write')
const tracesPath = arg('traces', '/srv/agents/tmp/t1-eta/traces2.jsonl')
/** How many of the newest threads the fixture holds. */
const FIXTURE_THREADS = Number(arg('fixture', '300'))
/** The blend is fitted again this often, on the threads before. */
const REFIT = 250

const traces: Trace[] = readFileSync(tracesPath, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line) as Trace)
  .sort((a, b) => a.createdAt - b.createdAt)

const table = (title: string, shots: readonly ReplayShot[]): void => {
  console.log(`\n${title}`)
  console.log('point  runs   miss/length  miss min  within 25%  in range  said/true | by length: in range  said/true')
  for (const r of summarize(shots)) {
    console.log(
      `${String(r.point * 100).padStart(3)}%  ${String(r.runs).padStart(5)}  ${(r.medianShare * 100).toFixed(1).padStart(9)}%  ${r.medianMinutes.toFixed(1).padStart(8)}  ${(r.within25 * 100).toFixed(0).padStart(9)}%  ${(r.inRange * 100).toFixed(0).padStart(7)}%  ${r.bias.toFixed(2).padStart(9)} | ${(r.inRangeByLength * 100).toFixed(0).padStart(18)}%  ${r.biasByLength.toFixed(2).padStart(9)}`
    )
  }
  const m = momentOf(shots)
  console.log(
    `the three marks by length (a look at a random moment): middle miss ${(m.medianShare * 100).toFixed(1)}% of the run, ${m.medianMinutes.toFixed(1)} min, off by a factor of ${m.factor.toFixed(2)}; in range ${(m.inRange * 100).toFixed(0)}%; said/true ${m.bias.toFixed(2)}`
  )
}

/** --unweighted plays the first fit's way (every run's marks alike), for the before of a before-and-after. */
const weigh = !process.argv.includes('--unweighted')
const model = new Model()
const burn = Math.floor(traces.length * 0.3)
const cut = traces.length - FIXTURE_THREADS
let before: { stats: Stats; blend: Blend | null } | null = null
const scored: ReplayShot[] = []
const late: ReplayShot[] = []
const { rows } = replay(traces, model, {
  refit: REFIT,
  weigh,
  onThread: (i, shots, blend) => {
    if (i === cut && !before) before = { stats: model.dump(), blend }
    if (i >= burn) scored.push(...shots)
    if (i >= cut) late.push(...shots)
  }
})
console.log(`${traces.length} threads; the first ${burn} only teach; the blend is fitted again every ${REFIT} threads on those before`)
table('Every scored run', scored)
table('Runs with a task list', scored.filter((s) => s.listed))
table('Runs with no task list', scored.filter((s) => !s.listed))
table('Runs of an hour or more', scored.filter((s) => s.total >= 3_600_000))
table('Runs that ask for a review', scored.filter((s) => s.asks))
table(`The newest ${FIXTURE_THREADS} threads (the fixture)`, late)

if (write && !weigh) console.log('\n--unweighted writes nothing')
if (write && weigh) {
  const dir = join(import.meta.dir, '../src/main/server/eta')
  const blend = fitBlend(rows)
  writeFileSync(join(dir, 'seed.json'), `${JSON.stringify({ madeAt: new Date().toISOString().slice(0, 10), threads: traces.length, blend, stats: model.dump() })}\n`)
  const fixture = { before, traces: traces.slice(cut).map(packTrace) }
  // The fixture as the test plays it: from the table as it stood, with no refit and names cut to their kinds, so its
  // numbers sit a point or so off the run above.
  table('The fixture as eta/replay.test.ts plays it', replay(fixture.traces, new Model(before!.stats, false), { blend: before!.blend }).shots)
  writeFileSync(join(dir, 'replay.fixture.json.gz'), gzipSync(JSON.stringify(fixture), { level: 9 }))
  console.log(`wrote seed.json (${Object.keys(model.dump()).length} keys) and replay.fixture.json.gz`)
}
