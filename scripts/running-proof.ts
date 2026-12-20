// The book's read-only proof on a live Linux host (docs/agents/what-is-running.md "Proof").
// It runs this tree's book against the machine as it is: /proc over the unit's cgroup,
// the harnesses found by their command lines and their thread by their marks, and from
// the live service only reads over its local socket (tc-local: load.get, resources.listAll,
// computer.sessions). It sends no signal, writes nothing, and changes no service.
//
//   bun --preload scripts/lib/electron-stub.ts scripts/running-proof.ts [--json out.json] [--batch <masterId>]
//
// Prints: the read's cost (the look, the book's own pass on the loop, the extra reads), the
// checks (each thread process in exactly one thing; the sums beside the unit's own and beside
// load.get's per-thread figures), and the list, names only.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { coresColumn, sizeWords, type HostLoad } from '../src/shared/hostLoad'
import type { ThreadResource } from '../src/shared/contract-resources'
import type { RunningThing } from '../src/shared/running'
import { HARNESS, detailWords, endedWords } from '../src/shared/runningWords'
import { hostLoadSampler } from '../src/main/server/load/host'
import { markersOf } from '../src/main/server/processGuard'
import { cgroupTreePids, readProcTable } from '../src/main/server/procScan'
import { thingsOf } from '../src/main/server/running/book'
import { runningBook } from '../src/main/server/running/host'
import { parseSs } from '../src/main/server/threadPortsParse'

const arg = (name: string): string | null => {
  const at = process.argv.indexOf(name)
  return at > 0 ? (process.argv[at + 1] ?? null) : null
}
const live = <T>(method: string, params: object = {}): T | null => {
  try {
    return JSON.parse(execFileSync('tc-local', [method, JSON.stringify(params)], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, TEMP_CODE_THREAD: '' } })) as T
  } catch {
    return null
  }
}

// Whose each agent app is: its own marks (Codex, Muse: TEMP_CODE_THREAD; Claude: the gateway's ~t= scope).
const table = await readProcTable({ uid: process.getuid?.(), pids: () => cgroupTreePids() })
const harness = new Map<number, string>()
for (const p of table) {
  if (!HARNESS.test(p.args)) continue
  const environ = (() => {
    try {
      return readFileSync(`/proc/${p.pid}/environ`, 'utf8')
    } catch {
      return null
    }
  })()
  const thread = markersOf(environ).threadId
  if (thread && !thread.startsWith('warm:')) harness.set(p.pid, thread)
}
// A harness adopted warm keeps `warm:<id>` (the server knows whose from its registry): here, the thread its shells name.
const kidsOf = new Map<number, number[]>()
for (const p of table) kidsOf.set(p.ppid, [...(kidsOf.get(p.ppid) ?? []), p.pid])
for (const p of table) {
  if (!HARNESS.test(p.args) || harness.has(p.pid)) continue
  // The mark is exported inside a call's shell: its children carry it, the shell does not.
  const below: number[] = []
  for (let level = kidsOf.get(p.pid) ?? [], depth = 0; level.length && depth < 4; level = level.flatMap((k) => kidsOf.get(k) ?? []), depth++) below.push(...level)
  for (const kid of below) {
    let environ: string | null = null
    try {
      environ = readFileSync(`/proc/${kid}/environ`, 'utf8')
    } catch {}
    const thread = markersOf(environ).threadId
    if (thread && !thread.startsWith('warm:')) {
      harness.set(p.pid, thread)
      break
    }
  }
}

// What the live service says of its threads, read-only.
const load = live<HostLoad>('load.get')
// Every thread's own title and batch, as the server's registry has them (`session.list`, read-only): `load.get` names
// only its heaviest rows, and a thread it leaves out must not show by its id.
const listed = live<{ id: string; title?: string; masterId?: string | null; parentId?: string | null; status?: string; archived?: boolean }[]>('session.list') ?? []
const titles = new Map<string, { title: string; masterId: string | null; parentId: string | null; status: string; archived: boolean }>([
  ...(load?.threads ?? []).map((t) => [t.threadId, { title: t.title, masterId: t.masterId ?? null, parentId: null, status: 'running', archived: false }] as const),
  ...listed.map((t) => [t.id, { title: t.title?.trim() || 'Untitled', masterId: t.masterId ?? null, parentId: t.parentId ?? null, status: t.status ?? 'idle', archived: t.archived === true }] as const)
])
const ports = live<{ resources?: ThreadResource[] } | ThreadResource[]>('resources.listAll', { kind: 'port' })
const portRows = Array.isArray(ports) ? ports : (ports?.resources ?? [])
const sessions = live<{ sessions: [] }>('computer.sessions')?.sessions ?? []
const listeners = (() => {
  try {
    return parseSs(execFileSync('ss', ['-ltnpH'], { encoding: 'utf8' }))
  } catch {
    return []
  }
})()

const sampler = hostLoadSampler(
  {
    harness: () => harness,
    thread: (id) => titles.get(id) ?? { title: 'Untitled', masterId: null },
    freeBytes: () => os.freemem()
  },
  'linux'
)
const book = runningBook({
  platform: 'linux',
  // No server in this process: a chain stops only at the harness.
  server: -1,
  host: () => ({ id: 'box', name: os.hostname(), platform: 'linux' }),
  sampler,
  thread: (id) => {
    const t = titles.get(id)
    return { title: t?.title ?? 'Untitled', masterId: t?.masterId ?? null, parentId: t?.parentId ?? null, status: t?.status ?? 'running', archived: t?.archived ?? false, background: null }
  },
  rootOf: (id) => {
    let at = id
    for (let hops = 0; hops < 16 && titles.get(at)?.parentId; hops++) at = titles.get(at)!.parentId!
    return at
  },
  liveThreads: () => [],
  ports: () => portRows,
  runs: () => [],
  listeners: async () => listeners,
  sessions: () => sessions,
  tailOf: async () => null
})

// The cost: a first read (two looks 0.7 s apart), then a second within the sampler's base (one look).
const t0 = performance.now()
const first = await book.read()
const firstMs = performance.now() - t0
await new Promise((done) => setTimeout(done, 2_500))
const t1 = performance.now()
const report = await book.read()
const secondMs = performance.now() - t1
// The book's own pass on the loop, apart from the reads: the pure function over the same look, timed alone.
const snap = await sampler.snapshot()
const passes: number[] = []
for (let i = 0; i < 20; i++) {
  const t = performance.now()
  thingsOf({ snapshot: snap, server: -1, thread: () => null, rootOf: (id) => id, ports: [], runs: [], listening: new Map(), tasks: () => ({ live: [], ended: [] }), taskThreads: [], sessions: [], callOf: () => null, writes: new Map() })
  passes.push(performance.now() - t)
}
passes.sort((a, b) => a - b)
// The same pass over a table of at least 500 processes: the live one copied, each copy under its own pids.
const copies = Math.max(1, Math.ceil(500 / Math.max(1, snap.look.procs.length)))
const shift = (n: number, k: number): number => (n > 0 ? n + k * 10_000_000 : n)
const wide = Array.from({ length: copies }, (_, k) => snap.look.procs.map((p) => ({ ...p, pid: shift(p.pid, k), ppid: shift(p.ppid, k) }))).flat()
const wideHarness = new Map([...Array(copies).keys()].flatMap((k) => [...snap.harness].map(([pid, id]) => [shift(pid, k), id] as const)))
const wideSnap = { ...snap, look: { ...snap.look, procs: wide }, harness: wideHarness }
const widePasses: number[] = []
for (let i = 0; i < 20; i++) {
  const t = performance.now()
  thingsOf({ snapshot: wideSnap, server: -1, thread: () => null, rootOf: (id) => id, ports: [], runs: [], listening: new Map(), tasks: () => ({ live: [], ended: [] }), taskThreads: [], sessions: [], callOf: () => null, writes: new Map() })
  widePasses.push(performance.now() - t)
}
widePasses.sort((a, b) => a - b)

// Checks: every process under a harness or with a thread's mark sits in exactly one running thing.
const things = report.things.filter((t) => t.state === 'running')
const counted = things.reduce((n, t) => n + t.processes, 0)
const unit = (() => {
  try {
    const path = readFileSync('/proc/self/cgroup', 'utf8').split('\n').find((l) => l.startsWith('0::'))!.slice(3).replace(/\/server$/, '')
    return Number(readFileSync(`/sys/fs/cgroup${path}/memory.current`, 'utf8'))
  } catch {
    return null
  }
})()
const memSum = things.reduce((n, t) => n + t.memory, 0)
const docketSum = report.docket.reduce((n, l) => n + l.memory, 0)
const perThread = new Map<string, number>()
for (const t of things) perThread.set(t.threadId, (perThread.get(t.threadId) ?? 0) + t.memory)
const loadPerThread = new Map((load?.threads ?? []).map((t) => [t.threadId, t.memory]))
const compared = [...perThread].filter(([id]) => loadPerThread.has(id)).map(([id, mine]) => Math.abs(mine - loadPerThread.get(id)!) / Math.max(1, loadPerThread.get(id)!))

const batch = arg('--batch')
const shown = batch ? things.filter((t) => t.masterId === batch || t.rootId === batch) : things
const now = Date.now()
const line = (t: RunningThing): string =>
  `${t.kind.padEnd(9)} ${t.name.padEnd(26)} ${coresColumn(t.cpu ?? 0).padStart(5)}  ${sizeWords(t.memory).padStart(7)}  ${detailWords(t, now)}${t.said ? `  · ${t.said}` : ''}${t.state === 'ended' ? `  · ${endedWords(t, now)}` : ''}`

console.log(`processes in the unit: ${table.length}; agent apps with a thread: ${harness.size}`)
console.log(`first read ${firstMs.toFixed(0)} ms (two looks 0.7 s apart); second read ${secondMs.toFixed(0)} ms`)
console.log(`the book's pass on the loop: median ${passes[10].toFixed(1)} ms, worst ${passes.at(-1)!.toFixed(1)} ms (budget 60 ms)`)
console.log(`the same pass at ${wide.length} processes: median ${widePasses[10].toFixed(1)} ms, worst ${widePasses.at(-1)!.toFixed(1)} ms`)
console.log(`things running: ${things.length} (agent apps ${things.filter((t) => t.kind === 'agent').length}); thread processes in them: ${counted}`)
console.log(`memory in things ${sizeWords(memSum)}, Docket's own lines ${sizeWords(docketSum)}, the unit's memory.current ${unit === null ? '—' : sizeWords(unit)}`)
console.log(`per thread against load.get: ${compared.length} threads, median gap ${(compared.sort((a, b) => a - b)[Math.floor(compared.length / 2)] * 100 || 0).toFixed(1)}%`)
console.log(`kinds: ${JSON.stringify(Object.fromEntries([...new Set(things.map((t) => t.kind))].map((k) => [k, things.filter((t) => t.kind === k).length])))}`)
console.log(`first read had ${first.things.length} things; machine ${coresColumn(report.machine.cpu ?? 0)} of ${report.machine.cores} cores, ${sizeWords(report.machine.memUsed)} of ${sizeWords(report.machine.memTotal)}`)
console.log('')
for (const [threadId, list] of Map.groupBy(shown, (t) => t.threadId)) {
  console.log(`${list[0].threadTitle} (${threadId})`)
  for (const t of list) console.log(`  ${line(t)}`)
}
console.log('')
console.log('Docket itself:')
for (const l of report.docket) console.log(`  ${l.name.padEnd(26)} ${coresColumn(l.cpu ?? 0).padStart(5)}  ${sizeWords(l.memory).padStart(7)}`)
const out = arg('--json')
if (out) writeFileSync(out, JSON.stringify({ firstMs, secondMs, passes, widePasses, report }, null, 2))
process.exit(0)
