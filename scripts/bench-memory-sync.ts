/**
 * What a memory exchange costs the host that receives it (docs/box.md "Memory: synced both ways", "The walk runs
 * on a thread"). A made-up memory home of the box's size (30 project folders of 183 small markdown files, 5,490
 * files, laid out as 15 projects under the work root and the same 15 under the home), a receiver's `handleExchange`
 * and `handleFiles` driven as a peer drives them, and a 10 ms timer that says how long the host's loop was held.
 * A chain of immediates beside it says how much work the round did on the loop in all, and its longest stretch
 * (not under `--busy`, whose own work it would count).
 *
 *   bun scripts/bench-memory-sync.ts                 the walk on its worker thread
 *   bun scripts/bench-memory-sync.ts --walker local  the walk in the host's own thread
 *   bun scripts/bench-memory-sync.ts --busy 2        each case again with the loop held 2 ms a turn by other work
 *
 * Cases: cold (no hash kept), warm (nothing changed), fold (a PC whose work root is its home: before 2026-12-22 the
 * box read and sent half its files to it every round), and the first round after a restart (hashes and state on disk).
 * The same file runs against an older checkout (`--walker` is ignored there), which is how "before" was measured.
 * With the walk on its thread and no `--busy`, each round's longest stretch is checked against
 * `MEMORY_LOOP_BUDGET_MS` (20 ms) and the run exits 1 when one is over.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const arg = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(`--${name}`)
  return at > 0 ? process.argv[at + 1]! : fallback
}
const PROJECTS = Number(arg('projects', '15'))
const FILES = Number(arg('files', '183'))
const PEERS = Number(arg('peers', '10'))
const BUSY_MS = Number(arg('busy', '0'))
const WALKER = arg('walker', 'worker')

const src = resolve(dirname(new URL(import.meta.url).pathname), '..', 'src/main/server/remote')
const { MemorySync, MEMORY_LOOP_BUDGET_MS } = (await import(join(src, 'memorySync.ts'))) as typeof import('../src/main/server/remote/memorySync')
const hasWalker = existsSync(join(src, 'memoryWalk.ts'))
const walkers = hasWalker ? ((await import(join(src, 'memoryWalk.ts'))) as typeof import('../src/main/server/remote/memoryWalk')) : null

const root = mkdtempSync(join(tmpdir(), 'bench-memory-'))
const home = join(root, 'home')
const work = join(root, 'work')
const enc = (path: string): string => path.replace(/[^A-Za-z0-9]/g, '-')

interface Entry { relPath: string; size: number; sha256: string; mode: number; mtime: number }
const mine: Entry[] = []
const old = new Date(Date.now() - 3_600_000)
for (let p = 0; p < PROJECTS; p++) {
  for (const base of [work, home]) {
    const rel = `.claude/projects/${enc(join(base, `project${p}`))}/memory`
    mkdirSync(join(home, rel), { recursive: true })
    for (let f = 0; f < FILES; f++) {
      const name = f === 0 ? 'MEMORY.md' : `note-${f}.md`
      const text = `---\nname: note ${p}-${f}\n---\n\n${`A line of a memory note about project ${p}, file ${f}. `.repeat(20 + ((p * 7 + f) % 40))}\n`
      const path = join(home, rel, name)
      writeFileSync(path, text)
      utimesSync(path, old, old)
      mine.push({ relPath: `${rel}/${name}`, size: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex'), mode: 0o644, mtime: Math.floor(old.getTime()) })
    }
  }
}

const settings = new Map<string, string>()
const make = (dataDir: string): InstanceType<typeof MemorySync> =>
  new MemorySync({
    environmentId: 'env_box',
    store: { getSetting: (key) => settings.get(key) ?? null, setSetting: (key, value) => void (value === null ? settings.delete(key) : settings.set(key, value)) },
    peers: { get: () => undefined, all: () => [] },
    dataDir,
    pathMap: () => ({ roots: {}, prefixes: {} }),
    home: () => home,
    workRoot: () => work,
    hostName: () => 'box',
    peerKind: () => 'own',
    pressure: async () => null,
    lag: () => 0,
    log: () => {},
    ...(walkers ? { walker: WALKER === 'local' ? walkers.localWalker(join(dataDir, 'memory-sync', 'hash-cache.json')) : walkers.workerWalker(join(dataDir, 'memory-sync', 'hash-cache.json'), join(src, 'memoryWalkWorker.ts')) } : {})
  } as ConstructorParameters<typeof MemorySync>[0])

/** Other work on the loop: each turn held `BUSY_MS`, as a host's loop is while it serves many threads. */
let busy: NodeJS.Immediate | null = null
const startBusy = (): void => {
  if (!BUSY_MS) return
  const turn = (): void => {
    const until = performance.now() + BUSY_MS
    while (performance.now() < until);
    busy = setImmediate(turn)
  }
  busy = setImmediate(turn)
}
const stopBusy = (): void => {
  if (busy) clearImmediate(busy)
  busy = null
}

interface Row { name: string; exchangeMs: number; filesMs: number; worst: number; mean: number; work: number; longest: number; pushed: number }
const rows: Row[] = []

/** Work on the loop, by a chain of immediates: the time between one turn's end and the next one's start is other work. */
const spin = { on: null as NodeJS.Immediate | null, end: 0, work: 0, longest: 0, turns: 0 }
const startSpin = (): void => {
  Object.assign(spin, { work: 0, longest: 0, turns: 0, end: performance.now() })
  const turn = (): void => {
    const gap = performance.now() - spin.end
    spin.work += gap
    spin.longest = Math.max(spin.longest, gap)
    spin.turns++
    spin.on = setImmediate(turn)
    spin.end = performance.now()
  }
  spin.on = setImmediate(turn)
}
const stopSpin = (): void => {
  if (spin.on) clearImmediate(spin.on)
  spin.on = null
}
// What an empty turn costs here, taken off every turn of a round.
startSpin()
await new Promise((r) => setTimeout(r, 200))
stopSpin()
const emptyTurn = spin.work / Math.max(1, spin.turns)

/** One round as a peer drives it, with the loop's stalls measured by a 10 ms timer. */
async function round(name: string, sync: InstanceType<typeof MemorySync>, peer: { from: string; home: string; workRoot: string; entries: Entry[] }): Promise<void> {
  const stalls: number[] = []
  let last = performance.now()
  const timer = setInterval(() => {
    const now = performance.now()
    stalls.push(Math.max(0, now - last - 10))
    last = now
  }, 10)
  startBusy()
  if (!BUSY_MS) startSpin()
  const generation = `g-${Math.random().toString(36).slice(2)}`
  const t0 = performance.now()
  const answer = await sync.handleExchange({ from: peer.from, name: peer.from, home: peer.home, workRoot: peer.workRoot, generation, entries: peer.entries, tombstones: [] })
  const t1 = performance.now()
  await sync.handleFiles({ generation, files: [], done: true, landed: {}, removed: [] })
  const t2 = performance.now()
  stopBusy()
  stopSpin()
  clearInterval(timer)
  const worst = stalls.length ? Math.max(...stalls) : 0
  const mean = stalls.length ? stalls.reduce((a, b) => a + b, 0) / stalls.length : 0
  rows.push({ name, exchangeMs: t1 - t0, filesMs: t2 - t1, worst, mean, work: BUSY_MS ? NaN : Math.max(0, spin.work - spin.turns * emptyTurn), longest: BUSY_MS ? NaN : spin.longest, pushed: answer.push.length })
}

// A Mac-like peer: the same files under the same names (its paths map onto themselves).
const mac = (id: string): { from: string; home: string; workRoot: string; entries: Entry[] } => ({ from: id, home, workRoot: work, entries: mine })
// A PC whose work root is its home: it holds one folder for each project, where this host holds two.
const pcHome = 'C:\\Users\\bench'
const pc = {
  from: 'env_pc',
  home: pcHome,
  workRoot: pcHome,
  entries: mine.filter((e) => e.relPath.includes(enc(work))).map((e) => ({ ...e, relPath: e.relPath.replace(enc(work), enc('C:/Users/bench')) }))
}

const dataDir = join(root, 'data')
let sync = make(dataDir)
await round('cold: no hash kept', sync, mac('env_mac0'))
await round('warm: nothing changed', sync, mac('env_mac0'))
// The box's state holds a ledger for every computer it ever synced with (11 on 2026-12-22).
for (let i = 1; i <= PEERS; i++) await sync.handleExchange({ ...mac(`env_mac${i}`), generation: `fill-${i}`, tombstones: [] }).then(() => rows.length)
await round(`warm: nothing changed, ${PEERS + 1} peers in state`, sync, mac('env_mac0'))
// A thread wrote one note: the walk differs by one file (the peer has the old one, so it is sent).
writeFileSync(join(home, mine[7]!.relPath), 'A note a thread wrote again just now.\n')
await round('warm: one file changed here', sync, mac('env_mac0'))
await round('fold: a PC whose work root is its home, first round', sync, pc)
await round('fold: the same PC, next round', sync, pc)
await round('fold: the same PC, the round after', sync, pc)
sync.close()
await new Promise((r) => setTimeout(r, 3_500))
sync = make(dataDir)
await round('after a restart: hashes and state on disk', sync, mac('env_mac0'))
await round('after a restart: second round', sync, mac('env_mac0'))
sync.close()

const ms = (n: number): string => n.toFixed(n < 10 ? 1 : 0)
console.log(`\n${mine.length} files, walker=${walkers ? WALKER : 'none (older checkout)'}, busy=${BUSY_MS} ms a turn\n`)
const or = (n: number): string => (Number.isNaN(n) ? '-' : ms(n))
console.log('| case | exchange ms | files ms | timer worst stall ms | timer mean stall ms | work on the loop ms | longest stretch ms | files sent |')
console.log('|---|---:|---:|---:|---:|---:|---:|---:|')
for (const r of rows) console.log(`| ${r.name} | ${ms(r.exchangeMs)} | ${ms(r.filesMs)} | ${ms(r.worst)} | ${ms(r.mean)} | ${or(r.work)} | ${or(r.longest)} | ${r.pushed} |`)
// The budget (memorySync.ts MEMORY_LOOP_BUDGET_MS): no stretch of a round on the host's loop may be longer. Checked
// where the stretches are measured and the walk is on its thread; an older checkout has no budget to check.
let over = 0
if (typeof MEMORY_LOOP_BUDGET_MS === 'number' && !BUSY_MS && WALKER !== 'local') {
  const longest = Math.max(...rows.map((r) => r.longest))
  over = rows.filter((r) => r.longest > MEMORY_LOOP_BUDGET_MS).length
  console.log(`\nlongest stretch ${ms(longest)} ms; the budget is ${MEMORY_LOOP_BUDGET_MS} ms: ${over ? `OVER in ${over} of ${rows.length} rounds` : 'kept in every round'}`)
}
await new Promise((r) => setTimeout(r, 200))
rmSync(root, { recursive: true, force: true })
process.exit(over ? 1 : 0)
