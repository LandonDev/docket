/**
 * The ETA estimator's measure and its seed (docs/agents/etas.md "How far
 * off it is"). Plays the traces scripts/eta-history.ts wrote, in the order
 * the threads ran, and prints how far the estimate was from the truth at a
 * quarter, half and three quarters of each thread's working time.
 *
 * Run:  bun scripts/eta-replay.ts [--traces <traces.jsonl>] [--subagents <sub-traces.jsonl>] [--write] [--write-subs]
 *   --subagents <file>  plays the finished subagents too (scripts/eta-history.ts --subagents), among the threads
 *            in the order all began, and scores them in tables of their own. They read and teach trees of their
 *            own (model.ts `SubModel`), so every row of a thread's tables is the same with and without them.
 *   --write-subs  puts what the subagents taught (the `sub-` keys) and the weights fitted on them (`subBlend`)
 *            into seed.json, every other key and the fixture left as they are.
 *   --md <label>  prints the scores as one row of the table in docs/agents/etas.md "How far off it is"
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
import { START_POINT, batchLooks, batchShots, outlookAllDone, percentMiss, percentRows, momentOf, replay, summarize, summarizeBatches, tailRows, type BatchShot, type ReplayShot, type Trace } from '../src/main/server/eta/replay'
import { fitBlend, type Blend } from '../src/main/server/eta/work'
import { packTrace } from '../src/main/server/eta/fixture'

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const write = process.argv.includes('--write')
const writeSubs = process.argv.includes('--write-subs')
const subsPath = arg('subagents', '')
const tracesPath = arg('traces', '/srv/agents/tmp/t2-eta/traces4.jsonl')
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
  console.log('point  runs   miss/length  miss min  in range  done by held  range far/near  range min  said/true | by length: in range  said/true')
  for (const r of summarize(shots)) {
    console.log(
      `${String(r.point * 100).padStart(3)}%  ${String(r.runs).padStart(5)}  ${(r.medianShare * 100).toFixed(1).padStart(9)}%  ${r.medianMinutes.toFixed(1).padStart(8)}  ${(r.inRange * 100).toFixed(0).padStart(7)}%  ${(r.held * 100).toFixed(0).padStart(11)}%  ${`x${r.widthFactor.toFixed(1)}`.padStart(14)}  ${r.widthMinutes.toFixed(0).padStart(9)}  ${r.bias.toFixed(2).padStart(9)} | ${(r.inRangeByLength * 100).toFixed(0).padStart(18)}%  ${r.biasByLength.toFixed(2).padStart(9)}`
    )
  }
  const m = momentOf(shots)
  console.log(
    `the three marks by length (a look at a random moment): middle miss ${(m.medianShare * 100).toFixed(1)}% of the run, ${m.medianMinutes.toFixed(1)} min, off by a factor of ${m.factor.toFixed(2)}; in range ${(m.inRange * 100).toFixed(0)}%; said/true ${m.bias.toFixed(2)}`
  )
}

const subTraces: Trace[] = subsPath
  ? readFileSync(subsPath, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Trace)
      .sort((a, b) => a.createdAt - b.createdAt)
  : []
/** The subagents that only teach, as the first three tenths of the threads do. */
const subBurn = Math.floor(subTraces.length * 0.3)
const sub = { scored: [] as ReplayShot[], starts: [] as ReplayShot[], grid: [] as ReplayShot[], kind: new Map<ReplayShot, string>() }

const model = new Model()
const burn = Math.floor(traces.length * 0.3)
const cut = traces.length - FIXTURE_THREADS
let before: { stats: Stats; blend: Blend | null } | null = null
const scored: ReplayShot[] = []
const late: ReplayShot[] = []
const starts: ReplayShot[] = []
const grid: ReplayShot[] = []
const scoredIds = new Set<string>()
const { rows, walls, subRows, subBlend } = replay(traces, model, {
  refit: REFIT,
  walls: batchLooks(traces),
  percent: true,
  subs: subTraces,
  subFit: !process.argv.includes('--sub-even'),
  onSub: (i, shots, _blend, began, pointed) => {
    if (i < subBurn) return
    sub.scored.push(...shots)
    sub.starts.push(...(began ?? []))
    sub.grid.push(...(pointed ?? []))
    for (const s of shots) sub.kind.set(s, subTraces[i].agentType ?? 'implementer')
  },
  onThread: (i, shots, blend, began, pointed) => {
    if (i >= burn) grid.push(...(pointed ?? []))
    if (i === cut && !before) before = { stats: model.dump(), blend }
    if (i >= burn) scored.push(...shots)
    if (i >= burn) starts.push(...(began ?? []))
    if (i >= burn && traces[i].id) scoredIds.add(traces[i].id!)
    if (i >= cut) late.push(...shots)
  }
})
// A batch's look is scored when every thread in it was played after the threads that only teach.
const batches: BatchShot[] = batchShots(traces.filter((t) => t.id && scoredIds.has(t.id)), walls)
/** The same looks, asked when every thread is done: what a batch's end steps start from. */
const allDone: BatchShot[] = batchShots(traces.filter((t) => t.id && scoredIds.has(t.id)), walls, outlookAllDone)

/** The start cell: the answer before a run has worked. */
const startRow = (shots: readonly ReplayShot[]): string => {
  const [r] = summarize(shots, [START_POINT])
  return `${r.runs} runs: middle miss ${(r.medianShare * 100).toFixed(1)}% of the run (${r.medianMinutes.toFixed(1)} min), said/true ${r.bias.toFixed(2)}, in range ${(r.inRange * 100).toFixed(0)}%, done by held ${(r.held * 100).toFixed(0)}%, range x${r.widthFactor.toFixed(1)}`
}
const batchRow = (shots: readonly BatchShot[]): string => {
  const r = summarizeBatches(shots)
  return `${r.looks} looks: middle miss ${(r.medianShare * 100).toFixed(1)}% of what was left (${r.medianMinutes.toFixed(1)} min), said/true ${r.bias.toFixed(2)}, in range ${(r.inRange * 100).toFixed(0)}%, done by held ${(r.held * 100).toFixed(0)}%`
}
console.log(`${traces.length} threads; the first ${burn} only teach; the blend is fitted again every ${REFIT} threads on those before`)
table('Every scored run', scored)
table('Runs with a task list', scored.filter((s) => s.listed))
table('Runs with no task list', scored.filter((s) => !s.listed))
table('Runs of an hour or more', scored.filter((s) => s.total >= 3_600_000))
table('Runs that ask for a review', scored.filter((s) => s.asks))
table(`The newest ${FIXTURE_THREADS} threads (the fixture)`, late)
console.log(`\nThe start, before a run has worked\nevery run: ${startRow(starts)}\nan hour or more: ${startRow(starts.filter((s) => s.total >= 3_600_000))}`)
console.log(`\nThe batch's finish (past batches, each half hour; threads at work and those queued behind them; worked time)\nits last row (a batch with no end step): ${batchRow(batches)}\n  four threads or more: ${batchRow(batches.filter((b) => b.threads >= 4))}\nevery thread done (what its end steps start from): ${batchRow(allDone)}\n  four threads or more: ${batchRow(allDone.filter((b) => b.threads >= 4))}`)

/** The percent: when it said about N, where the run truly was. */
const percentTable = (title: string, shots: readonly ReplayShot[]): void => {
  console.log(`\n${title}: ${shots.length} looks; the middle distance between said and true ${percentMiss(shots).toFixed(1)} points`)
  for (const r of percentRows(shots)) console.log(`  said ${String(r.said).padStart(2)}%: truly ${r.truth.toFixed(0).padStart(3)}% in the middle (${r.low.toFixed(0)} to ${r.high.toFixed(0)} for 8 in 10), off by ${r.miss.toFixed(0)} points in the middle; ${r.looks} looks`)
}
/** The review and the landing as steps after the list: where the answer put them, against where they were. */
const tails = (title: string, shots: readonly ReplayShot[]): void => {
  for (const r of tailRows(shots)) {
    console.log(`  ${title}, ${r.part === 'review' ? "the review's end" : 'the call to land'}: counted in ${r.counted} answers, ${(r.had * 100).toFixed(0)}% of those runs then had one; for those, said/true ${r.bias.toFixed(2)}, middle miss ${(r.miss * 100).toFixed(0)}% of the truth`)
  }
}
console.log('\nReview and landing counted after the list (ms of work from the answer to the review\'s end and to the call to land)')
tails('before a run has worked', starts)
tails('a quarter of the way in', scored.filter((s) => Math.abs(s.point - 0.25) < 1e-6))
tails('half way in', scored.filter((s) => Math.abs(s.point - 0.5) < 1e-6))

console.log('\nThe percent (the work behind over that and what is said to be left), at every twentieth of each run')
percentTable('every run', grid)
percentTable('runs of an hour or more', grid.filter((s) => s.total >= 3_600_000))
percentTable('with a task list', grid.filter((s) => s.listed))
percentTable('with a task list, an hour or more', grid.filter((s) => s.listed && s.total >= 3_600_000))
percentTable('with no task list', grid.filter((s) => !s.listed))

if (subTraces.length) {
  console.log(`\n── Subagents: ${subTraces.length} played among the threads; the first ${subBurn} only teach ──`)
  table('Every scored subagent run', sub.scored)
  for (const kind of ['implementer', 'explorer', 'reviewer']) table(`Subagents: ${kind}`, sub.scored.filter((s) => sub.kind.get(s) === kind))
  table('Subagent runs with a task list', sub.scored.filter((s) => s.listed))
  table('Subagent runs with no task list', sub.scored.filter((s) => !s.listed))
  table('Subagent runs of half an hour or more', sub.scored.filter((s) => s.total >= 1_800_000))
  console.log(`\nSubagents, the start, before a run has worked\nevery run: ${startRow(sub.starts)}`)
  console.log('\nSubagents, the percent, at every twentieth of each run')
  percentTable('every subagent run', sub.grid)
  percentTable('with a task list', sub.grid.filter((s) => s.listed))
  percentTable('with no task list', sub.grid.filter((s) => !s.listed))
  percentTable('with no task list, half an hour or more', sub.grid.filter((s) => !s.listed && s.total >= 1_800_000))
}

const md = arg('md', '')
if (md) {
  const pct = (x: number): string => `${(x * 100).toFixed(0)}%`
  const cells = (shots: readonly ReplayShot[]): string => summarize(shots).map((r) => `${(r.medianShare * 100).toFixed(1)}% (${r.medianMinutes.toFixed(0)} min)`).join(' / ')
  const long = scored.filter((s) => s.total >= 3_600_000)
  const [st] = summarize(starts, [START_POINT])
  const [stLong] = summarize(starts.filter((s) => s.total >= 3_600_000), [START_POINT])
  const b = summarizeBatches(batches)
  const d = summarizeBatches(allDone)
  console.log(
    `\n| ${md} | ${cells(scored)} | ${cells(long)} | ${(st.medianShare * 100).toFixed(1)}%, said/true ${st.bias.toFixed(2)}, hold ${pct(st.inRange)}; 1 h+: ${(stLong.medianShare * 100).toFixed(1)}%, ${stLong.bias.toFixed(2)}, ${pct(stLong.inRange)} | ${summarize(scored).map((r) => pct(r.inRange)).join(', ')}; 1 h+: ${summarize(long).map((r) => pct(r.inRange)).join(', ')} | x${summarize(scored).map((r) => r.widthFactor.toFixed(1)).join(', ')} | ${summarize(scored).map((r) => pct(r.held)).join(', ')}; 1 h+: ${summarize(long).map((r) => pct(r.held)).join(', ')} | last row: ${(b.medianShare * 100).toFixed(1)}% (${b.medianMinutes.toFixed(0)} min), said/true ${b.bias.toFixed(2)}, hold ${pct(b.inRange)}, done by held ${pct(b.held)}; every thread done: ${(d.medianShare * 100).toFixed(1)}% (${d.medianMinutes.toFixed(0)} min), ${d.bias.toFixed(2)}, ${pct(d.inRange)}, ${pct(d.held)} (${b.looks} looks) |`
  )
}

if (writeSubs && subTraces.length) {
  const file = join(import.meta.dir, '../src/main/server/eta/seed.json')
  const seed = JSON.parse(readFileSync(file, 'utf8')) as { stats: Stats; subBlend?: Blend | null; subagents?: number }
  // Only the subagents' own trees: every key a thread reads stays as the seed had it. Their minutes' level is
  // not seeded either, as a thread's is not (below).
  const taught = Object.entries(model.dump()).filter(([key]) => key.startsWith('sub-') && !key.startsWith('sub-ratio'))
  const stats = Object.fromEntries([...Object.entries(seed.stats).filter(([key]) => !key.startsWith('sub-')), ...taught].sort(([a], [b]) => (a < b ? -1 : 1)))
  writeFileSync(file, `${JSON.stringify({ ...seed, subagents: subTraces.length, subBlend: fitBlend(subRows) ?? subBlend, stats })}\n`)
  console.log(`wrote ${taught.length} subagent keys and their blend into seed.json`)
}

if (write) {
  const dir = join(import.meta.dir, '../src/main/server/eta')
  const blend = fitBlend(rows)
  // How a thread's own minutes have run is not seeded from the history: it holds a day of them (29 steps of seven
  // threads on 2026-12-07), and the host learns each model's level from its own finished runs (work.ts `ownLevel`).
  const stats = Object.fromEntries(Object.entries(model.dump()).filter(([key]) => !key.startsWith('ratio')))
  writeFileSync(join(dir, 'seed.json'), `${JSON.stringify({ madeAt: new Date().toISOString().slice(0, 10), threads: traces.length, blend, stats })}\n`)
  const fixture = { before, traces: traces.slice(cut).map(packTrace) }
  // The fixture as the test plays it: from the table as it stood, with no refit and names cut to their kinds, so its
  // numbers sit a point or so off the run above.
  table('The fixture as eta/replay.test.ts plays it', replay(fixture.traces, new Model(before!.stats, false), { blend: before!.blend }).shots)
  writeFileSync(join(dir, 'replay.fixture.json.gz'), gzipSync(JSON.stringify(fixture), { level: 9 }))
  console.log(`wrote seed.json (${Object.keys(stats).length} keys) and replay.fixture.json.gz`)
}
