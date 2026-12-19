/**
 * A copied install made its own (docs/agents/several-computers.md "A copied install"), for real, on one machine that
 * plays two: an isolated instance's data copied to a second folder and booted under another TEMP_CODE_HARDWARE_ID.
 *
 *   bun scripts/e2e-copied-install.ts [--keep]
 *
 * 1. The first computer: an isolated instance (its own userData and Aliax vault) under hardware id `machine-one`
 *    makes its environment.json and a thread, then stops. Its files are hashed.
 * 2. The copy: both folders copied whole, and a scratch home given CLI sign-in files (TEMP_CODE_FRESH_HOME).
 * 3. The copy boots under `machine-two` with TEMP_CODE_COPY_CHOICE=own (the dialog's Make This Its Own Computer):
 *    it starts again, boot.ts sets everything copied aside, and it comes up as a fresh install with an id of its own
 *    and this machine's stamp, no copied thread, doctor.get's `startFresh`, and the setup screen open.
 * 4. The first computer's files are unchanged.
 *
 * Each launch is a desktop instance (the choice is never asked on a headless host) on an Xvfb display of the
 * script's own, so the instance's own relaunch keeps its display. Stopped by a marker in its environment. Needs
 * `out/main` (electron-vite build). No account, no network, nothing of the person's.
 */
import './lib/asOwner'
import { ownerEnv } from './lib/ownerKey'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join, relative, resolve } from 'node:path'
import { hardwareStamp } from '../src/main/hardwareId'
import { cdpEval } from './lib/devInstance'

const REPO = resolve(import.meta.dir, '..')
const KEEP = process.argv.includes('--keep')
let failures = 0
const check = (name: string, ok: boolean, detail = ''): boolean => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
  return ok
}
const log = (m: string): void => console.log(`      ${m}`)
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

if (!existsSync(join(REPO, 'out', 'main', 'boot.js'))) {
  console.error(`${REPO}/out/main is missing: run electron-vite build first`)
  process.exit(2)
}
const ELECTRON = join(REPO, 'node_modules', 'electron', 'dist', 'electron')

const root = realpathSync(mkdtempSync(join(tmpdir(), 'copied-install-e2e-')))
const MARK = `copied-install-e2e:${root}`
const home = join(root, 'home')
const tmp = join(root, 'tmp')
const runtime = join(root, 'run')
const logFile = join(root, 'instance.log')
const first = { data: join(root, 'one', 'Docket'), vault: join(root, 'one', 'aliax') }
const copy = { data: join(root, 'two', 'Docket'), vault: join(root, 'two', 'aliax') }
for (const d of [home, tmp, runtime, join(root, 'one'), join(root, 'two')]) mkdirSync(d, { recursive: true, mode: 0o700 })

const freePort = (): Promise<number> =>
  new Promise((ok, fail) => {
    const s = createServer()
    s.once('error', fail)
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      s.close(() => ok(port))
    })
  })

const until = async (label: string, ms: number, test: () => Promise<boolean> | boolean): Promise<boolean> => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await Promise.resolve(test()).catch(() => false)) return true
    await sleep(500)
  }
  log(`timed out: ${label}`)
  return false
}

/** Pids whose environment carries this run's marker: the instance, its relaunch, and their children. */
function marked(): number[] {
  const pids: number[] = []
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue
    try {
      if (readFileSync(`/proc/${name}/environ`, 'latin1').split('\0').includes(`COPIED_INSTALL_E2E=${MARK}`)) pids.push(Number(name))
    } catch {
      // not ours to read, or gone
    }
  }
  return pids
}

/** The display of the script's own: a relaunch outlives the process that asked for it, so xvfb-run would end too soon. Xvfb picks a free number and says it on fd 3. */
let xvfb: ChildProcess | undefined
async function display(): Promise<string> {
  xvfb = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'], detached: true })
  const said = await new Promise<string>((ok, fail) => {
    let text = ''
    const timer = setTimeout(() => fail(new Error('Xvfb named no display')), 15_000)
    xvfb!.stdio[3]!.on('data', (chunk: Buffer) => {
      text += chunk.toString()
      if (text.includes('\n')) {
        clearTimeout(timer)
        ok(text.trim())
      }
    })
  })
  return `:${said}`
}

let DISPLAY = ''
let debugPort = 0
let current: { data: string } | undefined

async function launch(label: string, at: { data: string; vault: string }, extra: Record<string, string>): Promise<void> {
  debugPort = await freePort()
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_RUNTIME_DIR: runtime,
    TMPDIR: tmp,
    SHELL: '/bin/bash',
    LANG: 'C.UTF-8',
    NODE_ENV: 'production',
    DISPLAY,
    WINVM_DIR: join(root, 'no-vm'),
    TEMP_CODE_USER_DATA: at.data,
    ...ownerEnv(),
    TEMP_CODE_ALIAX_DATA_DIR: at.vault,
    TEMP_CODE_CLAIM_SHIM: '0',
    TEMP_CODE_WARM_HARNESS: '0',
    TEMP_CODE_DEBUG_PORT: String(debugPort),
    TEMP_CODE_REMOTE_PORT: String(await freePort()),
    COPIED_INSTALL_E2E: MARK,
    ...extra
  }
  appendFileSync(logFile, `\n===== ${label}\n`)
  const child = spawn(ELECTRON, ['--no-sandbox', '--disable-gpu', REPO], { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  child.stdout?.on('data', (c: Buffer) => appendFileSync(logFile, c))
  child.stderr?.on('data', (c: Buffer) => appendFileSync(logFile, c))
  child.unref()
  current = at
  log(`${label}: pid ${child.pid}, debug ${debugPort}`)
  // Up once its socket answers. The copy's first process quits and starts again, so the answer is the relaunch's.
  const up = await until(`${label} up`, 180_000, async () => await rpc('session.list').then(() => true))
  if (!up) throw Error(`${label} never came up; see ${logFile}`)
}

async function stop(): Promise<void> {
  for (const sig of ['SIGTERM', 'SIGKILL'] as const) {
    for (const pid of marked()) {
      try {
        process.kill(pid, sig)
      } catch {
        // gone
      }
    }
    if (await until('instance gone', 20_000, () => marked().length === 0)) break
  }
  current = undefined
}

/** One request on the running launch's own server, made by its window (`window.__docket`, every build): a desktop
 *  instance publishes no server.json. */
async function rpc<T = unknown>(method: string, params: unknown = {}): Promise<T> {
  const expr = `(async () => JSON.stringify(await window.__docket.registry.primary().request(${JSON.stringify(method)}, ${JSON.stringify(params)})))()`
  return JSON.parse(await cdpEval<string>(debugPort, expr)) as T
}

/** Every file under the folders with its hash: what "untouched" is held to. */
function hashes(...dirs: string[]): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (base: string, dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      const st = statSync(path, { throwIfNoEntry: false })
      if (st?.isDirectory()) walk(base, path)
      else if (st?.isFile()) out.set(`${base}:${relative(base, path)}`, createHash('sha256').update(readFileSync(path)).digest('hex'))
    }
  }
  for (const dir of dirs) if (existsSync(dir)) walk(dir, dir)
  return out
}

const envRecord = (dir: string): { id?: string; hardware?: string } => {
  try {
    return JSON.parse(readFileSync(join(dir, 'environment.json'), 'utf8'))
  } catch {
    return {}
  }
}

try {
  DISPLAY = await display()
  log(`root ${root}, display ${DISPLAY}`)

  // ── 1. the first computer ─────────────────────────────────────────────
  await launch('the first computer', first, { TEMP_CODE_HARDWARE_ID: 'machine-one' })
  const one = envRecord(first.data)
  check('the first computer keeps its stamp', one.hardware === hardwareStamp('machine-one'), String(one.id))
  await rpc('session.create', { title: 'from the first computer', threadType: 'chat', cwd: home }).catch((err) => log(`no thread made: ${err.message}`))
  await stop()
  const before = hashes(first.data, first.vault)
  log(`${before.size} files on the first computer`)

  // ── 2. the copy ───────────────────────────────────────────────────────
  cpSync(first.data, copy.data, { recursive: true, verbatimSymlinks: true })
  if (existsSync(first.vault)) cpSync(first.vault, copy.vault, { recursive: true, verbatimSymlinks: true })
  else mkdirSync(copy.vault, { recursive: true })
  writeFileSync(join(copy.vault, 'profiles.json'), '{"copied":true}\n')
  for (const file of ['.claude/.credentials.json', '.codex/auth.json']) {
    mkdirSync(join(home, file, '..'), { recursive: true })
    writeFileSync(join(home, file), '{"refresh":"copied"}\n')
  }
  mkdirSync(join(home, '.claude'), { recursive: true })
  writeFileSync(join(home, '.claude', 'settings.json'), '{}\n')

  // ── 3. the copy made its own ──────────────────────────────────────────
  await launch('the copy', copy, { TEMP_CODE_HARDWARE_ID: 'machine-two', TEMP_CODE_COPY_CHOICE: 'own', TEMP_CODE_FRESH_HOME: home })
  const two = envRecord(copy.data)
  check('the copy has an identity of its own', !!two.id && two.id !== one.id, `${one.id} → ${two.id}`)
  check('the copy holds its own machine’s stamp', two.hardware === hardwareStamp('machine-two'))
  const aside = readdirSync(home).filter((n) => n.startsWith('Docket-set-aside-')).map((n) => join(home, n))[0]
  check('everything copied went to one folder in the home folder', !!aside, aside ? basename(aside) : 'none')
  if (aside) {
    const support = join(aside, 'Application Support')
    check('the copied data folder is there whole', envRecord(join(support, basename(copy.data))).id === one.id)
    check('the copied vault is there', existsSync(join(support, basename(copy.vault), 'profiles.json')))
    check('the CLI sign-ins are there', existsSync(join(aside, 'home', '.claude', '.credentials.json')) && existsSync(join(aside, 'home', '.codex', 'auth.json')))
  }
  check('the copied sign-ins are gone from the home folder', !existsSync(join(home, '.claude', '.credentials.json')) && !existsSync(join(home, '.codex', 'auth.json')))
  check('the CLI settings stay', existsSync(join(home, '.claude', 'settings.json')))
  check('the copied vault is not the copy’s now', !existsSync(join(copy.vault, 'profiles.json')) || readFileSync(join(copy.vault, 'profiles.json'), 'utf8') !== '{"copied":true}\n')
  const titles = (await rpc<{ title: string }[]>('session.list')).map((m) => m.title)
  check('no copied thread runs on the copy', !titles.includes('from the first computer'), titles.join(', ') || 'none')
  const doctor = await rpc<{ startFresh?: { aside: string }; identity?: { copied: boolean } }>('doctor.get')
  check('doctor.get says the launch started fresh', doctor.startFresh?.aside === aside, doctor.startFresh?.aside ?? 'absent')
  check('doctor.get no longer calls it a copy', doctor.identity?.copied === false)
  const setup = await until('the setup screen', 60_000, async () =>
    /setup link/i.test(await cdpEval<string>(debugPort, 'document.body.innerText').catch(() => ''))
  )
  check('the window opens on the setup screen', setup)
  await stop()

  // ── 4. the first computer is untouched ────────────────────────────────
  const after = hashes(first.data, first.vault)
  const changed = [...before].filter(([path, hash]) => after.get(path) !== hash).map(([path]) => path)
  check('the first computer’s files are unchanged', changed.length === 0 && after.size === before.size, changed.slice(0, 5).join(', '))
  const ran = spawnSync('grep', ['-c', 'start fresh: moved', logFile], { encoding: 'utf8' }).stdout.trim()
  log(`boot moved ${ran} things (see ${logFile})`)
} catch (err) {
  check('the run', false, err instanceof Error ? err.message : String(err))
} finally {
  await stop()
  if (xvfb?.pid) {
    try {
      process.kill(xvfb.pid, 'SIGTERM')
    } catch {
      // gone
    }
  }
  if (!KEEP && failures === 0) rmSync(root, { recursive: true, force: true })
  else log(`kept ${root}`)
}
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
