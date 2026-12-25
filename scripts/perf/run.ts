/**
 * Times what he does in Work, in his shape: a window paired by a remote key to a host that holds the job, the link
 * between them slowed to his tunnel, the host loaded by stand-in threads, all of it on a few cores of this machine.
 *
 *   bun run perf [--family work|code|servers] [--rows view-*,list-A] [--shape A,B1] [--link 60/10/j8|60/10|none]
 *                [--lifeos 40|0] [--load 40|0] [--cores 24-31] [--seconds 60] [--label before] [--keep] [--list]
 *
 * It is built on the journeys' own harness (scripts/journeys/lib): `win` is a windowed isolated instance under
 * xvfb driven over CDP, `box` a headless one that holds the Work workspace, `desk` a third machine, each with its
 * own data, its own empty WINVM_DIR and an environment stripped to PATH and locale. It needs a built tree
 * (`heavy bunx electron-vite build`) and runs through the queue: `.temp-code/bin/heavy bun run perf …`.
 *
 * `--family code` stands the pair up for the rest of Docket: Work off, a plain workspace on a scratch git repo of
 * 20,000 files and seeded threads (scripts/perf/seed-box.ts: one of 30,000 rows), the stand-ins plain code threads.
 * `--family servers` is another bench, with sshds of its own and no pair: scripts/e2e-servers-speed.ts `--judge`.
 * The link carries his Wi-Fi's late chunks by default (`j8`: one chunk in eight 50 to 90 ms late), and the LifeOS
 * sandbox answers through a hop of 40 ms each way that also counts the host's own LifeOS round trips.
 *
 * One pair a run, many rows in it, and at most `--seconds` of measured work (the sum of each press's pressed-to-
 * usable time): rows past that are written "not run" and taken by the next run. While it measures it asks the
 * LIVE box for its hello every 5 s and stops with "the live box slowed" when two in a row pass 800 ms
 * (lib/guard.ts). Results: `.temp-code/plans/perf/runs/<date>-<id>/results.json`; scripts/perf/table.ts sets them
 * beside the budgets.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { HIS_JITTER, type Shape as LinkShape } from '../lib/slowLink'
import { closeFileTabs } from '../journeys/lib/files'
import { startSandbox } from '../journeys/lib/lifeos'
import { SECTOR } from '../journeys/lib/lifeosSeed'
import { mainCheckout } from '../journeys/lib/record'
import { Pair, words, type Instance } from '../journeys/lib/shape'
import { guardLiveBox } from './lib/guard'
import { perfProvider, startSplitLoad } from './lib/load'
import { Counter, middle, navigationRowFailure, socketKind, type Sample, type SocketKind } from './lib/probe'
import { perfCtx, type Row, type Seeded } from './lib/row'
import { SEED_WORKSPACE } from './lib/seedNames'
import { rowsMatching } from './rows'
import { NAV_THEMES, parseThemes, themeSource, type Themes } from './lib/themes'

export const LINK: LinkShape = { delayMs: 30, rateMbit: 10, jitter: HIS_JITTER }
/** LifeOS's own distance, ms each way: his real one is a round trip across the internet. */
export const LIFEOS_MS = 40
export const LOAD = 40
export type Family = 'work' | 'code'
export const CORES = 8
export const SECONDS = 60

export interface RowResult {
  id: string
  title: string
  samples: Sample[]
  /** the middle press by usable time */
  middle?: Sample
  /** this machine while the row ran: 1-minute load and GiB of programs in the agents' slice */
  machine: { load: number; anonGiB: number | null }
  notRun?: string
  failure?: string
}
export interface RunResults {
  id: string
  at: string
  commit: string
  label?: string
  /** there-and-back delay in ms and the rate each way in Mbit/s, and one chunk in `jitter` late; null with no slowing */
  link: { rttMs: number; rateMbit: number; jitter?: number } | null
  /** ms each way in front of the LifeOS sandbox; absent in runs before the hop existed */
  lifeosMs?: number
  family?: Family
  themes?: Themes
  load: number
  cores: string
  rows: RowResult[]
  /** the live box's hello times while the run measured, ms */
  guard: (number | null)[]
  error?: string
}

export interface Flags {
  rows?: string[]
  shapes?: string[]
  link: LinkShape | null
  lifeosMs: number
  family: Family
  themes?: Themes
  load: number
  cores: string
  seconds: number
  label?: string
  keep: boolean
  list: boolean
}

/**
 * `60/10` is 60 ms there and back at 10 Mbit/s each way; `/j8` adds his Wi-Fi's late chunks, one in eight
 * (the default is `60/10/j8`); `none` leaves the link alone.
 */
export function parseLink(text: string | undefined): Flags['link'] {
  if (text === undefined) return LINK
  if (text === 'none') return null
  const match = text.match(/^(\d+)\/(\d+(?:\.\d+)?)(?:\/j(\d+))?$/)
  if (!match) throw new Error('--link is <ms there and back>/<Mbit a second>[/j<one chunk in N late>], or none')
  return { delayMs: Number(match[1]) / 2, rateMbit: Number(match[2]), ...(match[3] ? { jitter: { ...HIS_JITTER, every: Number(match[3]) } } : {}) }
}

/** The last `count` cores: the live service and the other threads' jobs start from the first. */
export const lastCores = (count: number, all = availableParallelism()): string => `${Math.max(0, all - count)}-${all - 1}`

export function flags(args: string[]): Flags {
  const { values } = parseArgs({
    args,
    options: {
      rows: { type: 'string' }, shape: { type: 'string' }, link: { type: 'string' }, load: { type: 'string' }, cores: { type: 'string' },
      family: { type: 'string' }, themes: { type: 'string' }, lifeos: { type: 'string' },
      seconds: { type: 'string' }, label: { type: 'string' }, keep: { type: 'boolean' }, list: { type: 'boolean' }
    }
  })
  const number = (name: string, text: string | undefined, fallback: number): number => {
    if (text === undefined) return fallback
    if (!/^\d+$/.test(text)) throw new Error(`--${name} is a whole number`)
    return Number(text)
  }
  const cores = values.cores ?? lastCores(CORES)
  if (!/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(cores)) throw new Error('--cores is a taskset list, as 24-31')
  const family = values.family ?? 'work'
  if (family !== 'work' && family !== 'code') throw new Error('--family is work, code or servers')
  return {
    rows: values.rows?.split(','), shapes: values.shape?.split(','), themes: parseThemes(values.themes), link: parseLink(values.link),
    lifeosMs: number('lifeos', values.lifeos, LIFEOS_MS), family,
    load: number('load', values.load, LOAD), cores, seconds: number('seconds', values.seconds, SECONDS),
    label: values.label, keep: !!values.keep, list: !!values.list
  }
}

/**
 * The rows a run takes: of its family (a pair is stood up for Work or for code, never both), by id pattern, then by
 * the shape a row's id ends in (a row with no shape runs in any).
 */
export function chosen(f: Pick<Flags, 'rows' | 'shapes'> & { family?: Family }): Row[] {
  const shape = (id: string): string | undefined => id.match(/-(A|B1|B2)$/)?.[1]
  return rowsMatching(f.rows).filter((row) => (row.family ?? 'work') === (f.family ?? 'work') && (!f.shapes || !shape(row.id) || f.shapes.includes(shape(row.id)!)))
}

/** How many cores of a taskset list. */
export const coreCount = (list: string): number =>
  list.split(',').reduce((n, part) => n + (part.includes('-') ? Number(part.split('-')[1]) - Number(part.split('-')[0]) + 1 : 1), 0)

/**
 * Seeds box's data folder before it starts (scripts/perf/seed-box.ts, bundled and run under node as the other
 * server scripts are), from an environment of its own: the scratch repo, the workspace and the seeded threads.
 */
function seedBox(repo: string, inst: Instance): Seeded {
  const quiet = { cwd: repo, encoding: 'utf8' as const, timeout: 300_000 }
  execFileSync('bun', ['scripts/bundle-server.ts', 'scripts/perf/seed-box.ts'], { ...quiet, stdio: ['ignore', 'ignore', 'inherit'] })
  const out = execFileSync('node', [join(repo, 'scripts/.out/seed-box.mjs')], {
    ...quiet, stdio: ['ignore', 'pipe', 'ignore'],
    env: { PATH: process.env.PATH, HOME: inst.home, TMPDIR: inst.tmp, PERF_SEED_DATA: inst.data, PERF_SEED_REPO: join(inst.work, 'perf-code') }
  })
  const line = out.trim().split('\n').findLast((text) => text.startsWith('{'))
  if (!line) throw new Error('The seed of box printed no result')
  return JSON.parse(line) as Seeded
}

function machine(): RowResult['machine'] {
  let anonGiB: number | null = null
  try {
    const anon = readFileSync('/sys/fs/cgroup/agents.slice/memory.stat', 'utf8').match(/^anon (\d+)/m)?.[1]
    if (anon) anonGiB = Math.round((Number(anon) / 2 ** 30) * 10) / 10
  } catch {
    // not the box
  }
  return { load: Number(readFileSync('/proc/loadavg', 'utf8').split(' ')[0]), anonGiB }
}

/** Popups dismissed and every file tab closed after a row. */
async function tidy(page: Pair['page']): Promise<void> {
  await page.dismissPopups()
  await closeFileTabs(page)
  await page.dismissPopups()
}

const measured = (samples: Sample[]): number => samples.reduce((ms, s) => ms + (s.usable ?? 30_000), 0)

async function main(): Promise<number> {
  const f = flags(process.argv.slice(2))
  const rows = chosen(f)
  if (f.list) {
    for (const row of rows) console.log(`${row.id} · ${row.title}`)
    return 0
  }
  const themes = f.themes ?? (rows.some((row) => row.navigation) ? NAV_THEMES : undefined)
  if (!rows.length) throw new Error('No perf rows match those flags')
  if (coreCount(f.cores) > CORES) throw new Error(`A perf run takes at most ${CORES} cores`)
  // Every process this run starts inherits the pin.
  execFileSync('taskset', ['-cp', f.cores, String(process.pid)], { stdio: 'ignore' })
  const repo = resolve(import.meta.dir, '../..')
  const { requireBuild } = await import('../journeys/run')
  requireBuild(repo)
  const base = join(mainCheckout(repo), '.temp-code')
  mkdirSync(join(base, 'journeys'), { recursive: true })
  // The LifeOS sandbox takes only a walk folder two levels under the journeys' runs.
  const runRoot = realpathSync(mkdtempSync(join(base, 'journeys', new Date().toISOString().slice(0, 10) + '-perf')))
  const folder = join(runRoot, 'pair')
  mkdirSync(folder)
  const id = basename(runRoot)
  const out = join(base, 'plans/perf/runs', id)
  mkdirSync(out, { recursive: true })
  const results: RunResults = {
    id, at: new Date().toISOString(), commit: execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
    ...(f.label ? { label: f.label } : {}),
    link: f.link ? { rttMs: f.link.delayMs * 2, rateMbit: f.link.rateMbit, ...(f.link.jitter ? { jitter: f.link.jitter.every } : {}) } : null,
    lifeosMs: f.lifeosMs, themes, family: f.family, load: f.load, cores: f.cores, rows: [], guard: []
  }
  const save = (): void => writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2) + '\n')
  const pair = new Pair(repo, folder)
  const guard = guardLiveBox(pair.abort)
  const onSignal = (signal: NodeJS.Signals): void => pair.abort.abort(new Error(`Run stopped by ${signal}`))
  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)
  const stop = new Promise<never>((_, reject) => pair.abort.signal.addEventListener('abort', () => reject(pair.abort.signal.reason), { once: true }))
  void stop.catch(() => undefined)
  console.log(`Perf run ${id} (${f.family}): ${rows.length} rows, link ${f.link ? `${f.link.delayMs * 2} ms, ${f.link.rateMbit} Mbit/s${f.link.jitter ? `, one chunk in ${f.link.jitter.every} late` : ''}` : 'unslowed'}, LifeOS ${f.lifeosMs} ms each way, ${f.load} stand-in threads, cores ${f.cores}`)
  try {
    const need = (key: 'sandbox' | 'fake' | 'desk'): boolean => rows.some((row) => row.needs?.[key])
    if (need('sandbox')) pair.sandbox = await startSandbox(folder, pair.abort.signal, false, f.lifeosMs > 0 ? { delayMs: f.lifeosMs } : undefined)
    const code = f.family === 'code'
    let seeded: Seeded | undefined
    // The load's streams outlast the run: the provider ends each after an hour.
    const opened = await pair.open(need('desk'), `Perf ${id.slice(-6)}`, {
      fake: true, twoAccounts: f.load > 0, localTools: true, sector: SECTOR, ...(f.link ? { link: f.link } : {}), provider: perfProvider(3600),
      ...(code ? { work: false, beforeStart: (inst) => { if (inst.name === 'box') seeded = seedBox(repo, inst) } } : {})
    })
    // In the code family the job is the seeded workspace; the scratch one `open` made is the one to switch to.
    const workspace = seeded ? { id: seeded.workspaceId, path: seeded.path, name: SEED_WORKSPACE } : opened
    const other = code ? opened : await pair.workspace(`Perf other ${id.slice(-6)}`, 'life')
    const port = (url: string | undefined): number[] => (url ? [Number(new URL(url).port)] : [])
    const kindOf = (url: string): SocketKind => socketKind(url, {
      box: [pair.windowLink?.port ?? pair.box.remote, pair.box.remote],
      lifeos: [...port(pair.sandbox?.url), ...port(pair.sandbox?.backendUrl), ...port(pair.sandbox?.siteUrl)],
      own: [pair.win.port]
    })
    const counter = new Counter(pair.page, kindOf)
    // Reopen the sockets under the counter before the first row.
    const reload = async (): Promise<void> => {
      await pair.page.reload()
      await pair.page.until('the window link to box again', 60_000, () => pair.page.eval(
        `window.__docket?.registry.has(${JSON.stringify(pair.box.host)}) && window.__docket.registry.statusOf(${JSON.stringify(pair.box.host)}).transport === 'open'`))
    }
    await reload()
    // Each workspace's theme, set once every host is linked; the window takes it from the host's push.
    if (themes) await pair.page.eval(themeSource(themes))
    let activeThemes = themes
    if (pair.sandbox && !code) await pair.checkSeededMail(workspace)
    if (f.load > 0) {
      // Two load workspaces, one a dummy account: one account's 32 upstream sockets cannot stream 40 (lib/load.ts).
      const busy = async (n: number) => code ? pair.codeProject(`Perf load ${n} ${id.slice(-6)}`, 20) : pair.workspace(`Perf load ${n} ${id.slice(-6)}`, n === 1 ? 'ref' : 'ref-two')
      await startSplitLoad(pair, [(await busy(1)).id, (await busy(2)).id], f.load, { scope: code ? 'code' : 'work', room: 8 })
    }
    let current = ''
    // What the window showed the moment a press never became usable, before the row tidies: the picture says which wait was wrong.
    const stuck = (): Promise<void> => pair.page.shot(join(out, current + '.png')).catch(() => undefined)
    const ctx = perfCtx({ pair, page: pair.page, counter, workspace, other, repo, folder, family: f.family, stuck, ...(seeded ? { seeded } : {}) })
    let spent = 0
    for (const row of rows) {
      current = row.id
      pair.abort.signal.throwIfAborted()
      const result: RowResult = { id: row.id, title: row.title, samples: [], machine: machine() }
      results.rows.push(result)
      if (spent >= f.seconds * 1000) {
        result.notRun = `the run's ${f.seconds} s of measured work were used`
        continue
      }
      try {
        const rowThemes = row.sameTheme && themes ? { code: themes.code, work: themes.code } : themes
        if (rowThemes && rowThemes.work !== activeThemes?.work) {
          await pair.page.eval(themeSource(rowThemes))
          await reload()
          activeThemes = rowThemes
        }
        result.samples = await Promise.race([row.run({ ...ctx, themes: rowThemes }), stop])
        if (row.navigation) result.failure = navigationRowFailure(result.samples)
        result.middle = middle(result.samples)
        spent += measured(result.samples)
        const m = result.middle
        if (result.failure) console.error(`ROW ${row.id} failed: ${result.failure}`)
        console.log(`ROW ${row.id}: ${m?.usable == null ? 'never usable' : Math.round(m.usable) + ' ms'}, T ${m?.counts.tAll ?? '-'}, C ${m?.counts.c ?? '-'}${m?.error ? ' (' + m.error + ')' : ''}`)
      } catch (error) {
        result.notRun = words(error)
        if (row.navigation) result.failure = result.notRun
        console.error(`ROW ${row.id} did not run: ${result.notRun}`)
        await pair.page.shot(join(out, row.id + '.png')).catch(() => undefined)
      }
      // What a row left open (a menu, a dialog, a file's tab) never stands in front of the next one.
      await tidy(pair.page).catch((error) => console.error(`After ${row.id}: ${words(error)}`))
      save()
    }
  } catch (error) {
    results.error = words(pair.abort.signal.aborted ? pair.abort.signal.reason : error)
    console.error(results.error)
  } finally {
    results.guard = guard.stop()
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    save()
    const stopped = await pair.stop().catch((error) => ({ remainingPids: [], remainingPorts: [], errors: [words(error)] }))
    if (stopped.errors.length) console.error('Cleanup: ' + stopped.errors.join(' | '))
    if (!f.keep && !stopped.remainingPids.length && !stopped.remainingPorts.length) rmSync(runRoot, { recursive: true, force: true })
    else console.log(`Kept ${runRoot}`)
  }
  console.log(`Results ${join(out, 'results.json')}`)
  return results.error || results.rows.some((row) => row.failure) ? 1 : 0
}

/** The arguments of the Servers bench when that family is asked for, else null: whatever else was said goes on to it. */
export function serversBench(args: string[]): string[] | null {
  const at = args.indexOf('--family')
  return at >= 0 && args[at + 1] === 'servers' ? [join(import.meta.dirname, '../e2e-servers-speed.ts'), '--judge', ...args.toSpliced(at, 2)] : null
}

if (import.meta.main) {
  const servers = serversBench(process.argv.slice(2))
  try {
    process.exitCode = servers ? (spawnSync(process.execPath, servers, { stdio: 'inherit' }).status ?? 1) : await main()
  } catch (error) {
    console.error(words(error))
    process.exitCode = 1
  }
}
