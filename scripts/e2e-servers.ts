/**
 * All of Servers, as he uses it, in the app itself (docs/agents/servers.md "15 to 17. Proofs"):
 *
 *   bun scripts/e2e-servers.ts [--shots <dir>] [--only setup,terminals,restart,files,links,second,update] [--every]
 *
 * after `TEMP_CODE_PROFILE=1 electron-vite build`. Three isolated copies of the built app: a "box" with no window, home
 * for his servers, and two computers with windows linked to it. Seven throwaway sshds on loopback stand for his
 * servers: near, 40 ms away, on a thin line, one with no tar, one reached through another. Everything is done with
 * presses, keys and drags in the windows, and checked on the servers' own files.
 *
 *   setup      an empty page; five servers from pasted lines; a group; a name; a key made, put on all, replaced
 *   terminals  one press a shell; a split; a second one's name; a window of its own; two panes typed in at once
 *   restart    both ends of Docket quit and open again: every shell is there, with what it knew; the service held still
 *              for a while, as a sleep does; a cut line says so and one key opens it again
 *   files      a folder each way and between two servers, checked by hash; a line cut in the middle; find; a file edited
 *              where it lies; a file dropped from the desktop; a quit with unsaved words asks
 *   links      two servers linked and the link used; one reached through another; a web page of one, opened
 *   second     the other computer shows the same shell, types in it, and the first sees it
 *   update     a Docket that carries other service code says an update waits, ends nothing, and does it on his word
 *
 * `--every` then runs the parts' own walks too, which hold the threads, Ask and Away, take over, and the rest.
 *
 * One stand-in: the service is the run's own process and keeps keys as the box does, for a Linux window has no Keychain
 * (scripts/servers-walk/service.ts). Nothing here touches the installed app, a real HOME, ~/.ssh or a real server.
 */
import './lib/asOwner'
import { execFile, execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { build as bundle } from 'esbuild'
import type { Server, ServersMethod, ServersState, ServerTransfer } from '../src/shared/contract-servers'
import { servicePlace } from '../src/main/server/servers/place'
import { attach, freePort, proofRpc, sleep } from './e2e-work-lib'
import { until, Window } from './journeys/lib/window'
import { E2E_APP_TOKEN_SEED } from './lib/appToken'
import { SERVICE_EXTERNAL } from './lib/serversServiceBuild'
import { delayProxy, startTestSshd, type TestSshd } from './lib/testSshd'
import { startWebApp } from './lib/webAppRig'

const { values } = parseArgs({ options: { shots: { type: 'string' }, only: { type: 'string' }, every: { type: 'boolean' }, keep: { type: 'boolean' } } })
const repo = resolve(import.meta.dirname, '..')
const SERVICE = 'out/main/serversServiceProcess.js'
if (!existsSync(join(repo, SERVICE))) {
  console.error('out/main is missing: run TEMP_CODE_PROFILE=1 electron-vite build first')
  process.exit(2)
}
// a short path: a socket's name has 100 letters at most
const root = realpathSync(mkdtempSync('/tmp/tc-walk-'))
const shots = resolve(values.shots ?? join(root, 'shots'))
mkdirSync(shots, { recursive: true })
const abort = new AbortController()
let failures = 0
const check = (what: string, ok: boolean, seen: unknown = ''): boolean => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : `: ${JSON.stringify(seen)?.slice(0, 900)}`}`)
  if (!ok) failures++
  return ok
}
const wait = (what: string, ms: number, test: () => unknown | Promise<unknown>): Promise<void> => until(what, ms, test, abort.signal)
const sha = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')
const same = (a: string, b: string): boolean => existsSync(b) && sha(a) === sha(b)
const put = (file: string, data: string | Uint8Array): void => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, data)
}

// ── three copies of the app, and the service of each ─────────────────────
interface Copy {
  name: string
  home: string
  data: string
  remote: number
  debug: number
  tree: string
  windowed: boolean
  log: string
  proc: ChildProcess | null
  service: ChildProcess | null
}
const copyOf = async (name: string, windowed: boolean): Promise<Copy> => {
  const c: Copy = { name, home: join(root, name, 'home'), data: join(root, name, 'data'), remote: await freePort(), debug: await freePort(), tree: repo, windowed, log: join(root, `${name}.log`), proc: null, service: null }
  for (const d of [c.home, c.data, join(root, name, 'tmp'), join(c.home, 'work'), join(c.home, 'Desktop')]) mkdirSync(d, { recursive: true })
  // his own browser: it writes down what it was told to open
  mkdirSync(join(c.home, 'bin'), { recursive: true })
  writeFileSync(join(c.home, 'bin/xdg-open'), `#!/bin/sh\nprintf '%s' "$1" > '${join(c.home, 'opened')}'\n`, { mode: 0o755 })
  return c
}
const CLEAN = /^(TEMP_CODE_|CLAUDE|ANTHROPIC_|DOCKET_)/
const envOf = (c: Copy): Record<string, string> => ({
  ...Object.fromEntries(Object.entries(process.env as Record<string, string>).filter(([k]) => (!CLEAN.test(k) || k === 'TEMP_CODE_OWNER_KEY') && k !== 'ELECTRON_RUN_AS_NODE' && k !== 'SSH_AUTH_SOCK')),
  HOME: c.home,
  PATH: `${join(c.home, 'bin')}:${process.env.PATH}`,
  TMPDIR: join(root, c.name, 'tmp'),
  WINVM_DIR: join(root, 'no-vm'),
  TEMP_CODE_USER_DATA: c.data,
  TEMP_CODE_HEADLESS: c.windowed ? '0' : '1',
  TEMP_CODE_REMOTE_PORT: String(c.remote),
  ...(c.windowed ? { TEMP_CODE_DEBUG_PORT: String(c.debug), TEMP_CODE_ONE_DOCKET_PROOF: '1' } : {}),
  TEMP_CODE_APP_TOKEN_SEED: E2E_APP_TOKEN_SEED,
  TEMP_CODE_ALIAX_DATA_DIR: join(c.data, 'aliax'),
  TEMP_CODE_CLAIM_SHIM: '0',
  TEMP_CODE_FAKE_PROVIDERS: 'http://127.0.0.1:9',
  TEMP_CODE_WORK_ROOT: join(c.home, 'work'),
  CLAUDE_CONFIG_DIR: join(c.home, '.claude'),
  CODEX_HOME: join(c.home, '.codex'),
  AGENT_CLI_CREDENTIAL_STORE: 'file',
  NODE_ENV: 'production',
  SHELL: '/bin/bash'
})
/** Whose processes these are: every one this run started carries its folder. */
const ownPids = (dir = root): number[] =>
  readdirSync('/proc').filter((e) => /^\d+$/.test(e)).map(Number).filter((pid) => {
    if (pid === process.pid) return false
    try {
      return readFileSync(`/proc/${pid}/environ`, 'utf8').includes(`${dir}/`)
    } catch {
      return false
    }
  })
const portOf = (c: Copy): number => (JSON.parse(readFileSync(join(c.data, 'server.json'), 'utf8')) as { port: number }).port
/** A copy with a window writes no server.json: its window says the port, kept where the other's lies. */
async function askPort(c: Copy): Promise<void> {
  if (!c.windowed || existsSync(join(c.data, 'server.json'))) return
  const page = await attach(c.debug, 3_000, abort.signal).catch(() => null)
  const port = await page?.eval<number | null>('window.api.getServerPort()').catch(() => null)
  page?.close()
  if (port) writeFileSync(join(c.data, 'server.json'), JSON.stringify({ port }))
}
const rpc = <T>(c: Copy, method: string, params: object = {}, ms = 120_000): Promise<T> => proofRpc<T>(portOf(c), method, params, ms)

/** `code`: the file whose hash the service says it runs; another than the app's own is an older build. */
async function startService(c: Copy, agent?: string): Promise<void> {
  const place = servicePlace({ platform: 'linux', headless: !c.windowed, hisData: false, userData: c.data, tmp: join(root, c.name, 'tmp') })
  mkdirSync(place.dir, { recursive: true, mode: 0o700 })
  // the folder of the run stands in its environment, so the sweep at the end finds it
  c.service = spawn('node', ['--no-warnings', join(root, 'service.cjs'), place.dir, place.socket, join(repo, SERVICE)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH!, HOME: c.home, USER: process.env.USER ?? '', LANG: 'C.UTF-8', TMPDIR: join(root, c.name, 'tmp'), ...(agent ? { SSH_AUTH_SOCK: agent } : {}) }
  })
  for (const out of [c.service.stdout, c.service.stderr]) out?.on('data', (b: Buffer) => appendFileSync(join(root, `${c.name}.service.log`), b))
  await wait(`the service of ${c.name}`, 15_000, () => existsSync(place.socket))
}
const quitting = new WeakSet<ChildProcess>()
function launch(c: Copy): void {
  rmSync(join(c.data, 'server.json'), { force: true })
  const proc = spawn('xvfb-run', ['-a', '-s', '-screen 0 1440x900x24 -nolisten tcp', 'dbus-run-session', '--', join(repo, 'node_modules/.bin/electron'), c.tree], { cwd: c.tree, env: envOf(c), detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  for (const out of [proc.stdout, proc.stderr]) out?.on('data', (b: Buffer) => appendFileSync(c.log, b))
  proc.once('exit', (code, signal) => quitting.has(proc) || abort.abort(new Error(`${c.name} ended early (${signal ?? code}); see ${c.log}`)))
  c.proc = proc
}
const up = (c: Copy): Promise<void> => wait(`${c.name} up`, 150_000, async () => (await askPort(c), existsSync(join(c.data, 'server.json'))) && !!(await rpc(c, 'remote.status', {}, 3_000).catch(() => null)))
const isApp = (pid: number): boolean => {
  try {
    const args = readFileSync(`/proc/${pid}/cmdline`, 'utf8')
    return /\/electron(\s|\0)/.test(args) && !args.includes('--type=') && !/xvfb-run|dbus-run-session/.test(args) && !args.startsWith('node')
  } catch {
    return false
  }
}
/** Ends the app and what it started, and leaves its service, as a quit does. */
async function end(c: Copy): Promise<void> {
  const proc = c.proc
  if (!proc?.pid) return
  quitting.add(proc)
  // the app itself is told first, and has time to write its tabs down; the group with its display goes after it
  const main = ownPids(join(root, c.name)).find((p) => p !== c.service?.pid && isApp(p))
  if (main) process.kill(main, 'SIGTERM')
  for (let i = 0; main && i < 60 && existsSync(`/proc/${main}`); i++) await sleep(250)
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    try {
      process.kill(-proc.pid, signal)
    } catch {
      // gone
    }
    for (let i = 0; i < 20 && ownPids(join(root, c.name)).some((p) => p !== c.service?.pid); i++) await sleep(200)
  }
  for (const pid of ownPids(join(root, c.name))) if (pid !== c.service?.pid) try { process.kill(pid, 'SIGKILL') } catch { /* gone */ }
  c.proc = null
}

// ── a window, and his hands in it ────────────────────────────────────────
const q = JSON.stringify
const PLACE = '[data-servers-place]'
const DIALOG = '[role="dialog"], [role="alertdialog"]'
class Seat {
  constructor(readonly w: Window, readonly name: string) {}
  static async at(c: Copy): Promise<Seat> {
    const w = await Window.attach(c.debug, abort.signal, (url) => url.includes('index.html'), 1440, 900, 180_000)
    const seat = new Seat(w, c.name)
    const ready = async (): Promise<void> => {
      await wait(`${c.name}'s window to reach its host`, 120_000, () => w.eval<boolean>('!!window.__docket?.registry?.primary()?.connected').catch(() => false))
      await sleep(1_500)
      const skip = await w.centre('[role="dialog"] button', 'Skip')
      if (skip) await w.click(skip)
      await sleep(500)
    }
    await ready()
    // One Docket, as he has it
    if (!(await w.eval<boolean>(`localStorage.getItem('docket.oneDocket.enabled.v2') === 'true'`))) {
      await w.eval(`(localStorage.setItem('docket.oneDocket.enabled.v2', 'true'), localStorage.removeItem('docket.layout.launch'))`)
      await w.reload()
      await ready()
    }
    await w.eval(`(document.documentElement.classList.add('theme-light'), window.dispatchEvent(new Event('docket:schemechange')))`)
    // the box was linked by a call, not by the window's own form, so the window is told to read its list
    await w.eval('window.__docket.loadSavedEnvironments()')
    await wait(`${c.name}'s window to reach the box`, 60_000, () => w.eval<boolean>(`window.__docket.registry.environments().some((e) => e.id !== 'local' && window.__docket.registry.link(e.id)?.connected)`))
    return seat
  }
  has = (text: string, within = PLACE): Promise<boolean> => this.w.eval<boolean>(`[...document.querySelectorAll(${q(within)})].some((e) => e.checkVisibility() && e.textContent.includes(${q(text)}))`)
  says = (text: string, ms = 30_000, within = PLACE): Promise<void> => wait(`“${text}” in ${this.name}'s window`, ms, () => this.has(text, within))
  async shot(name: string): Promise<void> {
    await sleep(450)
    await this.w.shot(join(shots, `${name}.png`))
    console.log(`      picture ${name}`)
  }
  press = (text: string, within = PLACE): Promise<void> => this.w.clickOn(within.split(',').map((s) => `${s} button`).join(','), text)
  menu = (id: string): Promise<unknown> => this.w.eval(`window.api.debug.menuClick(${q(id)})`)
  type = (text: string): Promise<unknown> => this.w.send('Input.insertText', { text })
  /** Puts his words in a field, over what stands there. It is found by the name a screen reader says. */
  async fill(label: string, text: string, within = DIALOG): Promise<void> {
    const field = (): Promise<{ x: number; y: number } | null> =>
      this.w.eval(`(() => {
        const name = (f) => f.getAttribute('aria-label') ?? (f.getAttribute('aria-labelledby')?.split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' ') || f.labels?.[0]?.textContent || '')
        const f = [...document.querySelectorAll(${q(within.split(',').flatMap((s) => [`${s} input`, `${s} textarea`]).join(','))})].find((f) => f.checkVisibility() && name(f).trim() === ${q(label)})
        f?.scrollIntoView({ block: 'nearest' })
        const r = f?.getBoundingClientRect()
        return r ? { x: r.x + Math.min(40, r.width / 2), y: r.y + Math.min(14, r.height / 2) } : null })()`)
    const at = await this.w.steadyPoint(`the field ${label}`, field, 8_000)
    // rows that scroll take no press until they stand still (lib/scrollActivity.ts)
    await wait('the scroll to end', 5_000, () => this.w.eval<boolean>(`!document.querySelector('[data-scroll-quiet]')`))
    await this.w.click(at)
    await this.w.key('Control+a')
    await this.type(text)
    // a miss says what stood in the way
    const [on, there] = await this.w.eval<[string | null, string]>(`((s) => [document.activeElement?.value ?? null, s?.outerHTML.slice(0, 300) ?? ''])(document.elementFromPoint(${at.x}, ${at.y}))`)
    if (on !== text) throw new Error(`the field ${label} did not take his words (${on}); at ${at.x}, ${at.y} stands ${there}`)
  }
  async toPage(): Promise<void> {
    await wait('the Servers page', 30_000, async () => {
      await this.menu('open_servers')
      await sleep(600)
      return this.w.eval<boolean>(`!!document.querySelector(${q(PLACE)})`)
    })
  }
  row = (id: string): string => `[data-server="${id}"] [data-row-open]`
  async menuOf(id: string, ...path: string[]): Promise<void> {
    await this.w.click(await this.w.steadyPoint('its row', () => this.w.centre(this.row(id))), 1, 'right')
    for (const item of path) {
      const at = await this.w.steadyPoint(item, () => this.w.centre('[role="menuitem"]', item))
      await this.w.click(at)
      await sleep(250)
    }
  }
  /** A drag by hand: what is held is what the page itself put on it, or files from the desktop. */
  async drag(from: { x: number; y: number }, to: { x: number; y: number }, over?: () => Promise<void>): Promise<void> {
    const mouse = (type: string, p: { x: number; y: number }, more: object = {}): Promise<unknown> => this.w.send('Input.dispatchMouseEvent', { type, ...p, ...more })
    let held: unknown = null
    this.w.tap((method, params) => method === 'Input.dragIntercepted' && (held = (params as { data: unknown }).data))
    await this.w.send('Input.setInterceptDrags', { enabled: true })
    await mouse('mouseMoved', from)
    await mouse('mousePressed', from, { button: 'left', buttons: 1, clickCount: 1 })
    for (const step of [4, 12, 24]) await mouse('mouseMoved', { x: from.x + step, y: from.y + step / 2 }, { button: 'left', buttons: 1 })
    await wait('the drag to begin', 5_000, () => held !== null)
    await this.drop(to, held as object, over)
    await mouse('mouseReleased', to, { button: 'left', clickCount: 1 })
    await this.w.send('Input.setInterceptDrags', { enabled: false })
  }
  async drop(to: { x: number; y: number }, data: object, over?: () => Promise<void>): Promise<void> {
    const send = (type: string): Promise<unknown> => this.w.send('Input.dispatchDragEvent', { type, ...to, data: { items: [], ...data } })
    await send('dragEnter')
    await send('dragOver')
    await sleep(120)
    await over?.()
    await send('dragOver')
    await send('drop')
  }
}
/** A pane of the files screen. */
const FILES = {
  names: (s: Seat, side: string): Promise<string[]> => s.w.eval(`[...document.querySelectorAll('[data-servers-pane=${side}] [data-files-name]')].filter((e) => e.checkVisibility()).map((e) => e.textContent)`),
  at: (s: Seat, side: string, name: string): Promise<{ x: number; y: number }> =>
    s.w.steadyPoint(`${name} on the ${side}`, () => s.w.eval(`(() => { const e = [...document.querySelectorAll('[data-servers-pane=${side}] [data-files-name]')].find((e) => e.checkVisibility() && e.textContent === ${q(name)}); const r = e?.getBoundingClientRect(); return r ? { x: r.x + Math.min(30, r.width / 2), y: r.y + r.height / 2 } : null })()`)),
  floor: (s: Seat, side: string): Promise<{ x: number; y: number }> => s.w.eval(`(() => { const r = [...document.querySelectorAll('[data-servers-pane=${side}] [role=listbox]')].find((e) => e.checkVisibility()).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.bottom - 30 } })()`),
  async go(s: Seat, side: string, path: string): Promise<void> {
    await s.w.click(await FILES.floor(s, side))
    await s.w.key('Control+l')
    await sleep(150)
    await s.w.key('Control+a')
    await s.type(path)
    await s.w.key('Enter')
    const folder = (): Promise<string> => s.w.eval(`[...document.querySelectorAll('[data-servers-pane=${side}] [role=listbox]')].find((e) => e.checkVisibility())?.getAttribute('aria-label') ?? ''`)
    await wait(`${path} on the ${side}`, 20_000, async () => (await folder()).endsWith(path))
    await sleep(300)
  }
}

const stops: (() => unknown)[] = []
const only = values.only?.split(',')
async function main(): Promise<void> {
  await bundle({ absWorkingDir: repo, entryPoints: ['scripts/servers-walk/service.ts'], outfile: join(root, 'service.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'error', alias: { '@shared': join(repo, 'src/shared') }, external: SERVICE_EXTERNAL })

  // ── his servers ─────────────────────────────────────────────────────────
  const names = ['web-1', 'web-2', 'db-1', 'nas', 'old-box'] as const
  // a machine with no tar: its shell finds the few programs named here and no more
  const bin = join(root, 'few')
  mkdirSync(bin)
  for (const p of ['sh', 'bash', 'ls', 'cat', 'mkdir', 'rm', 'mv', 'cp', 'uname', 'id', 'grep', 'sed', 'awk', 'chmod', 'echo', 'printf', 'test', 'head', 'tail', 'wc', 'stat', 'find', 'touch', 'df', 'hostname', 'dirname', 'basename', 'readlink', 'sleep']) {
    const at = ['/usr/bin', '/bin'].map((d) => join(d, p)).find(existsSync)
    if (at) symlinkSync(at, join(bin, p))
  }
  const sshd = {} as Record<(typeof names)[number] | 'inner', TestSshd>
  for (const name of names) sshd[name] = await startTestSshd(name === 'old-box' ? { config: [`SetEnv PATH=${bin}`] } : name === 'web-2' ? { config: [`SetEnv TMUX_TMPDIR=${root}`] } : {})
  sshd.inner = await startTestSshd()
  stops.push(...Object.values(sshd).map((s) => () => s.stop()))
  for (const [name, at] of Object.entries(sshd)) for (const file of ['.bashrc', '.profile']) writeFileSync(join(at.home, file), `cd\nPS1='\\[\\e[32m\\]\\u@${name}\\[\\e[0m\\]:\\[\\e[34m\\]\\w\\[\\e[0m\\]$ '\n`)
  // db-1 is 80 ms away and back; nas is on a line of 6 MB a second
  const far = await delayProxy(sshd['db-1'].port, 40)
  const thin = await delayProxy(sshd.nas.port, 5, 6 * 1024 * 1024)
  const plain = await delayProxy(sshd['web-2'].port, 0)
  stops.push(() => far.stop(), () => thin.stop(), () => plain.stop())
  const ports: Record<string, number> = { 'web-1': sshd['web-1'].port, 'web-2': plain.port, 'db-1': far.port, nas: thin.port, 'old-box': sshd['old-box'].port }
  const user = sshd['web-1'].user
  // the first way in: an agent holds what a password would do (sshd run by no root checks none)
  const agent = join(root, 'agent.sock')
  const agentProcess = spawn('ssh-agent', ['-D', '-a', agent], { stdio: 'ignore' })
  stops.push(() => agentProcess.kill())
  await wait('the agent', 5_000, () => existsSync(agent))
  // one key for all of them: sshd hangs up on a login that tries too many
  execFileSync('ssh-add', ['-q', sshd['web-1'].userKeyFile], { env: { ...process.env, SSH_AUTH_SOCK: agent }, stdio: 'ignore' })
  const first = sshd['web-1'].allowed()[0]!
  for (const s of Object.values(sshd)) s.setAllowed([first])

  // ── his computers ───────────────────────────────────────────────────────
  const [box, mac, pc] = [await copyOf('box', false), await copyOf('mac', true), await copyOf('pc', true)]
  stops.push(async () => {
    for (const c of [pc, mac, box]) await end(c)
    for (const pid of ownPids()) try { process.kill(pid, 'SIGKILL') } catch { /* gone */ }
  })
  await startService(box, agent)
  await startService(mac)
  await startService(pc)
  launch(box)
  await up(box)
  launch(mac)
  await up(mac)
  const link = async (c: Copy, name: string): Promise<void> => {
    const key = await rpc<{ token: string }>(box, 'remote.keys.create', { name, audience: 'client', caps: ['read', 'operate', 'approve', 'admin'] })
    await rpc(c, 'remote.environments.add', { url: `http://127.0.0.1:${box.remote}`, key: key.token, name: 'Box' })
  }
  await link(mac, 'Laptop')
  let him = await Seat.at(mac)

  const call = <T>(method: ServersMethod, params: object = {}): Promise<T> => rpc<T>(box, method, params)
  const state = (): Promise<ServersState> => call<ServersState>('servers.state')
  const server = async (name: string): Promise<Server> => (await state()).servers.find((s) => s.name === name)!
  const open = async (): Promise<ServersState['terminals']> => (await state()).terminals.filter((t) => t.state === 'open')
  const words = async (terminalId: string): Promise<string> => (await call<{ text: string }>('servers.terminal.text', { terminalId, lines: 300 })).text.replaceAll('\n', '')
  const copies = async (): Promise<ServerTransfer[]> => (await state()).transfers
  const shellOn = async (name: string): Promise<ServersState['terminals'][number]> => {
    const { id } = await server(name)
    return (await open()).findLast((t) => t.serverId === id)!
  }

  const part = async (id: string, title: string, walk: () => Promise<void>): Promise<void> => {
    // the servers and the key are what every other part stands on
    if (only && id !== 'setup' && !only.includes(id)) return
    console.log(`\n${title}`)
    await walk().catch(async (err: unknown) => {
      if (abort.signal.aborted) throw err
      failures++
      console.log(`FAIL  ${err instanceof Error ? err.stack : String(err)}`)
      await him.shot(`failed-${id}`).catch(() => {})
      await him.w.dismissPopups().catch(() => {})
    })
  }

  await part('setup', 'From nothing: five servers, a group, names, one key on all of them', async () => {
    await him.toPage()
    await him.says('No servers yet')
    await him.shot('01-empty')
    await him.press('Add servers…')
    await wait('the dialog', 10_000, () => him.has('Addresses', DIALOG))
    await him.type(names.map((n, i) => (i === 3 ? `ssh -p ${ports[n]} ${user}@127.0.0.1` : `${user}@127.0.0.1:${ports[n]} ${n}`)).join('\n'))
    await him.fill('Password', 'a-word-of-his')
    await him.fill('Group', 'Shop')
    await him.w.key('Tab')
    await him.shot('02-add')
    await him.press('Add 5', DIALOG)
    await wait('all five', 60_000, () => him.has('5 of 5 connected', DIALOG))
    await him.shot('03-added')
    await him.press('Done', DIALOG)
    const now = await state()
    check('five pasted lines are five servers in one new group, each signed in to', now.servers.length === 5 && now.groups.length === 1 && now.servers.every((s) => s.groupId === now.groups[0]!.id), now.servers.map((s) => [s.name, s.groupId]))

    // the one with no name of its own gets one, in its settings
    const unnamed = now.servers.find((s) => !(names as readonly string[]).includes(s.name))!
    await him.menuOf(unnamed.id, 'Settings…')
    await him.fill('Name', 'nas')
    await him.press('Save', DIALOG)
    await wait('its new name', 10_000, async () => !!(await server('nas')))
    await sleep(800)
    await him.shot('04-settings')
    await him.w.key('Escape')
    await sleep(600)
    await him.menuOf((await server('nas')).id, 'Move to', 'New group…')
    await him.type('Office')
    await him.w.key('Enter')
    await wait('its group', 10_000, async () => (await state()).groups.some((g) => g.name === 'Office'))
    await sleep(600)
    // and one is carried there by hand
    const [from, to] = [await him.w.steadyPoint('old-box', async () => him.w.centre(him.row((await server('old-box')).id))), await him.w.steadyPoint('nas', async () => him.w.centre(him.row((await server('nas')).id)))]
    await him.drag(from, { x: to.x, y: to.y + 8 }, () => him.shot('05-dragged'))
    await wait('it in its new group', 10_000, async () => (await server('old-box')).groupId === (await server('nas')).groupId)
    check('a server is named, moved by its menu and dragged by hand', true)

    await him.press('Keys')
    await him.says('No keys yet')
    await him.press('New key…')
    await him.fill('Name', 'laptop')
    for (const g of ['Shop', 'Office']) await him.w.clickOn(`[role="dialog"] button[aria-label="All of ${g}"]`)
    await him.shot('06-new-key')
    await him.press('Make and install', DIALOG)
    await wait('it on all of them', 60_000, () => him.has('laptop is ready', DIALOG))
    await him.shot('07-installed')
    await him.press('Done', DIALOG)
    const [key] = (await state()).keys
    const line = (k: string): string => k.split(' ')[1]!
    check('the key stands on all five', names.every((n) => sshd[n].allowed().some((l) => l.includes(line(key!.publicKey)))))
    // his first way in is gone: the key alone opens them now
    agentProcess.kill()
    for (const n of names) sshd[n].setAllowed(sshd[n].allowed().filter((l) => l.includes(line(key!.publicKey))))
    await sleep(600)
    await him.press('laptop')
    await him.press('Replace…', DIALOG)
    await him.shot('08-replace')
    await him.press('Replace', DIALOG)
    await wait('the new key everywhere', 60_000, async () => names.every((n) => !sshd[n].allowed().some((l) => l.includes(line(key!.publicKey)))))
    await wait('its word', 20_000, () => him.w.centre('[role="dialog"] button', 'Done'))
    await him.shot('09-replaced')
    await him.press('Done', DIALOG)
    const next = (await state()).keys.find((k) => k.installs.length === 5)
    check('replaced: a new key on all five, the old one on none', !!next && next.publicKey !== key!.publicKey && names.every((n) => sshd[n].allowed().length === 1 && sshd[n].allowed()[0]!.includes(line(next.publicKey))), (await state()).keys)
  })
  // what a part run alone stands on
  const id = Object.fromEntries((await state()).servers.map((s) => [s.name, s.id])) as Record<string, string>
  if (!only) check('five servers to walk on', names.every((n) => id[n]), id)

  /** The shells he left, and a word each keeps in its memory alone. */
  const marks = new Map<string, string>()
  const markShell = async (terminalId: string): Promise<void> => {
    const mark = `kept-${randomBytes(3).toString('hex')}`
    marks.set(terminalId, mark)
    await him.type(`WALK=${mark}; echo "I am ready"`)
    await him.w.key('Enter')
    await wait('its answer', 15_000, async () => (await words(terminalId)).split('I am ready').length > 2)
  }
  const press = async (name: string): Promise<void> => him.w.clickOn(him.row(id[name]!))
  const front = async (of = him): Promise<string> => {
    let held: string | null = null
    await wait('the shell in front', 30_000, async () => (held = await of.w.eval<string | null>(`(() => { const l = JSON.parse(localStorage.getItem('docket.servers.layout') ?? '{}'); const t = l.tabs?.find((t) => t.id === l.active); return t?.columns?.flatMap((c) => c.panes).find((p) => p.id === t.focus)?.terminalId ?? null })()`)))
    // his keys go to it once it has the caret
    await wait('the caret in it', 10_000, () => of.w.eval<boolean>(`!!document.activeElement?.closest('.docket-terminal')`))
    return held!
  }

  await part('terminals', 'Shells: tabs, a split, a window of its own', async () => {
    await him.toPage()
    await press('web-1')
    await markShell(await front())
    await him.menu('split_right')
    await wait('a second shell', 20_000, async () => (await open()).length === 2)
    await sleep(700)
    await markShell(await front())
    check('the second is told apart as web-1 (2)', (await open()).some((t) => t.title === 'web-1 (2)'), (await open()).map((t) => t.title))
    await him.shot('10-split')
    // one line for both
    await him.w.clickOn(`${PLACE} button[aria-label="More"]:not([data-server] *)`)
    await him.w.clickOn('[role="menuitemcheckbox"], [role="menuitem"]', 'Type in all at once')
    await sleep(400)
    await him.type('echo typed-in-both')
    await him.w.key('Enter')
    await wait('it in both', 10_000, async () => (await Promise.all((await open()).map((t) => words(t.id)))).every((t) => t.includes('typed-in-both')))
    check('typed once, run in both panes', true)
    await him.shot('11-both')
    await him.w.clickOn(`${PLACE} button[aria-label="More"]:not([data-server] *)`)
    await him.w.clickOn('[role="menuitemcheckbox"], [role="menuitem"]', 'Type in all at once')
    await press('db-1')
    await markShell(await front())
    await press('old-box')
    await markShell(await front())
    await him.press('Open in a new window')
    const other = await Window.attach(mac.debug, abort.signal, (url) => url === 'about:blank', 1000, 640, 20_000)
    await wait('its shell there', 20_000, () => other.eval<boolean>(`!!document.querySelector('.xterm-screen')`))
    await sleep(700)
    await other.shot(join(shots, '12-window.png'))
    other.close()
    check('four shells on three servers, one of them in a window of its own', (await open()).length === 4)
  })

  await part('restart', 'Docket quits, at both ends; the shells do not', async () => {
    if (!marks.size) {
      await him.toPage()
      await press('web-1')
      await markShell(await front())
    }
    const before = (await open()).map((t) => t.id).sort()
    const pid = box.service!.pid
    him.w.close()
    quitting.add(mac.proc!)
    await Promise.all([end(mac), end(box)])
    check('the service runs on with no Docket at all', box.service!.exitCode === null)
    launch(box)
    await up(box)
    launch(mac)
    await up(mac)
    him = await Seat.at(mac)
    await him.toPage()
    await wait('the shells', 30_000, () => him.w.eval<boolean>(`!!document.querySelector('.xterm-screen')`))
    check('every shell is still open, the same ones', q((await open()).map((t) => t.id).sort()) === q(before) && box.service!.pid === pid, [before, await open()])
    await him.shot('13-after-restart')
    await press('web-1')
    // the press may take him from one half of a split to the other
    await front()
    await him.w.clickOn(`${PLACE} .docket-terminal-host`)
    await sleep(300)
    const back = await front()
    await him.type('echo "I remember $WALK"')
    await him.w.key('Enter')
    await wait('what it knew', 15_000, async () => (await words(back)).includes(`I remember ${marks.get(back)}`))
    check('and it knows what it was told before', true)

    // a sleep: the service stands still, the line stays, and the clock has moved on
    box.service!.kill('SIGSTOP')
    await sleep(25_000)
    box.service!.kill('SIGCONT')
    await him.type('echo "awake again"')
    await him.w.key('Enter')
    await wait('the shell after it', 30_000, async () => (await words(back)).split('awake again').length > 2)
    check('held still for 25 seconds as a sleep holds it, it goes on where it was', true)

    // the line to one of them drops
    if (id['db-1']) {
      await press('db-1')
      const lost = await front()
      far.cut()
      await him.says('dropped', 60_000)
      await him.shot('14-dropped')
      far.heal()
      await him.w.clickOn(`${PLACE} button`, 'Open again')
      await wait('a new shell there', 30_000, async () => (await open()).some((t) => t.serverId === id['db-1'] && t.id !== lost))
      check('a dropped line is said on the shell, and Open again opens a new one there', true)
      await sleep(800)
      await him.shot('15-again')
    }
    // one inside tmux, on a line that drops
    if (spawnSync('tmux', ['-V']).status === 0) {
      stops.push(() => spawnSync('tmux', ['kill-server'], { env: { PATH: process.env.PATH!, TMUX_TMPDIR: root } }))
      await him.menuOf(id['web-2']!, 'New terminal in tmux')
      const kept = await front()
      await wait('its shell', 20_000, async () => (await open()).some((t) => t.id === kept && t.tmux))
      await sleep(800)
      await markShell(kept)
      plain.cut()
      await sleep(2_000)
      await him.shot('15-tmux-cut')
      plain.heal()
      await wait('it back', 60_000, async () => {
        await him.type('echo "still $WALK"')
        await him.w.key('Enter')
        await sleep(1_500)
        return (await words(kept)).includes(`still ${marks.get(kept)}`)
      })
      check('a shell inside tmux comes back by itself after a cut line, with what it knew', (await open()).some((t) => t.id === kept))
      await him.shot('15-tmux-back')
    } else console.log('      no tmux on this machine: that shell was not tried')
  })

  await part('files', 'Files: each way, between two servers, over a cut line, edited where they lie', async () => {
    const [web, nas, old] = [sshd['web-1'].home, sshd.nas.home, sshd['old-box'].home]
    for (let i = 0; i < 25; i++) put(join(web, `site/img/photo-${i}.jpg`), randomBytes(30_000 + i * 900))
    put(join(web, 'site/nginx.conf'), 'server {\n  listen 443 ssl;\n}\n')
    put(join(web, 'site/logs/error.log'), 'a line\n')
    put(join(web, 'dump.sql'), randomBytes(40 * 1024 * 1024))
    put(join(mac.home, 'Projects/README.md'), '# Shop\n')
    put(join(mac.home, 'Projects/assets/logo.svg'), '<svg/>\n')
    put(join(mac.home, 'Desktop/from the desktop.bin'), randomBytes(1_500_000))
    mkdirSync(join(nas, 'backup'))
    const settled = async (count: number, ms = 120_000): Promise<ServerTransfer[]> => {
      await wait(`copy ${count} to its end`, ms, async () => {
        const all = await copies()
        return all.length >= count && all.every((t) => ['done', 'failed', 'stopped'].includes(t.state))
      })
      return copies()
    }
    const all = (a: string, b: string): boolean => readdirSync(a, { recursive: true, encoding: 'utf8' }).every((f) => existsSync(join(b, f)) && (readdirSafe(join(a, f)) || same(join(a, f), join(b, f))))
    const readdirSafe = (at: string): boolean => {
      try {
        return !!readdirSync(at)
      } catch {
        return false
      }
    }
    await him.toPage()
    await him.menuOf(id['web-1']!, 'Files')
    await wait('its folder', 30_000, async () => (await FILES.names(him, 'left')).includes('site'))
    await sleep(800)
    await him.shot('16-files')
    if (!(await him.w.eval<boolean>(`!!document.querySelector('[data-servers-pane=right]')`))) await him.w.clickOn(`${PLACE} button[aria-label="Two panes"]`)
    await FILES.go(him, 'right', join(mac.home, 'Projects'))
    // back, forward and a new folder are the folder's own keys, though the app has another use for each
    await him.w.click(await FILES.at(him, 'left', 'site'), 2)
    await wait('the folder in it', 20_000, async () => (await FILES.names(him, 'left')).includes('nginx.conf'))
    await him.w.key('Control+[')
    await wait('back out of it', 10_000, async () => (await FILES.names(him, 'left')).includes('dump.sql'))
    await him.w.key('Control+Shift+n')
    await wait('a name to type', 10_000, () => him.w.eval<boolean>(`document.activeElement?.tagName === 'INPUT' && !!document.activeElement.closest('[data-servers-pane=left]')`))
    await him.type('from-the-keys')
    await him.w.key('Enter')
    await wait('the new folder', 10_000, () => existsSync(join(web, 'from-the-keys')))
    check('back and New folder by their keys, on the Servers page', true)
    // from the server to this computer, by hand
    await him.drag(await FILES.at(him, 'left', 'site'), await FILES.floor(him, 'right'), () => him.shot('17-dragging'))
    await settled(1)
    check('a folder dragged from a server to this computer: every file the same', all(join(web, 'site'), join(mac.home, 'Projects/site')), await copies())
    // and back the other way
    await him.w.click(await FILES.at(him, 'right', 'assets'))
    await him.w.key('Control+Enter')
    await settled(2)
    check('a folder copied from this computer to the server', same(join(mac.home, 'Projects/assets/logo.svg'), join(web, 'assets/logo.svg')), await copies())
    // from the desktop
    await him.drop(await FILES.floor(him, 'left'), { files: [join(mac.home, 'Desktop/from the desktop.bin')], dragOperationsMask: 1 })
    await settled(3)
    check('a file dropped from the desktop lands on the server', same(join(mac.home, 'Desktop/from the desktop.bin'), join(web, 'from the desktop.bin')), await copies())
    await sleep(600)
    await him.shot('18-copied')

    // straight between two servers, the thin line cut in the middle
    const on = (name: string, file: string): object => ({ at: 'server', serverId: id[name], file })
    await call('servers.transfers.start', { from: [on('web-1', join(web, 'dump.sql'))], to: on('nas', join(nas, 'backup')) })
    const dump = async (): Promise<ServerTransfer> => (await copies()).find((t) => t.from[0]!.file.endsWith('dump.sql'))!
    await wait('a part of it', 60_000, async () => (await dump()).bytes > 8e6)
    thin.cut()
    await sleep(1_500)
    await him.shot('19-cut')
    thin.heal()
    await settled(4)
    check('a copy between two servers goes on after its line was cut, and is whole', (await dump()).state === 'done' && same(join(web, 'dump.sql'), join(nas, 'backup/dump.sql')), await dump())

    // the machine with no tar
    await call('servers.transfers.start', { from: [on('web-1', join(web, 'site'))], to: on('old-box', old) })
    await settled(5)
    check('a folder to a machine with no tar', all(join(web, 'site'), join(old, 'site')), await copies())

    // find, then edit where it lies
    await him.w.click(await FILES.floor(him, 'left'))
    await him.w.key('Control+f')
    await wait('the field', 5_000, () => him.w.eval<boolean>(`document.activeElement?.getAttribute('aria-label')?.startsWith('Find in') === true`))
    await him.type('nginx')
    await wait('what it finds', 20_000, async () => (await FILES.names(him, 'left')).includes('nginx.conf'))
    await him.shot('20-find')
    await him.w.click(await FILES.at(him, 'left', 'nginx.conf'), 2)
    await wait('the editor', 20_000, () => him.w.eval<boolean>(`!!document.querySelector('[data-servers-file] .cm-content')`))
    await him.w.eval(`document.querySelector('[data-servers-file] .cm-content').focus()`)
    await him.w.key('Control+End')
    await him.type('# his own line\n')
    await him.w.key('Control+s')
    await wait('it on the server', 15_000, () => readFileSync(join(web, 'site/nginx.conf'), 'utf8').endsWith('# his own line\n'))
    check('a file edited on the server and saved in its place', true)
    await him.type('# not saved')
    await sleep(400)
    await him.shot('21-edit')
    // he quits with words he has not saved
    await him.w.eval(`void setTimeout(() => window.api.debug.menuClick('quit'), 0)`)
    const asks = await him.says('Save your changes to “nginx.conf”?', 15_000, DIALOG).then(() => true, () => false)
    check('a quit with unsaved words asks first', asks)
    if (asks) {
      await him.shot('22-quit-asks')
      await him.press('Cancel', DIALOG)
      await sleep(700)
      check('and Cancel keeps the app and the words', await him.has('# not saved'))
      await him.w.eval(`document.querySelector('[data-servers-file] .cm-content').focus()`)
      await him.w.key('Control+s')
      await wait('them saved', 15_000, () => readFileSync(join(web, 'site/nginx.conf'), 'utf8').endsWith('# not saved'))
    }
  })

  await part('links', 'Two servers linked, one through another, a web page of one', async () => {
    await him.toPage()
    await him.menuOf(id['web-1']!, 'Settings…')
    await him.press('Link…', DIALOG)
    await sleep(500)
    await him.shot('23-link')
    await him.press('Link', DIALOG)
    await wait('the link', 40_000, async () => (await state()).pairs.some((p) => p.state === 'ready'))
    await sleep(700)
    const [pair] = (await state()).pairs
    const [a, b] = [pair!.fromId, pair!.toId].map((x) => Object.entries(id).find(([, v]) => v === x)?.[0]) as [(typeof names)[number], (typeof names)[number]]
    await him.w.clickOn(`[role="dialog"] button[aria-label="Link to ${b}"]`)
    await him.w.clickOn('[role="menuitem"]', 'Test')
    await him.says('Works', 30_000, DIALOG)
    await him.shot('24-linked')
    const sshHome = join(sshd[a].home, '.ssh')
    // the login's home is a stand-in, and ssh asks the system for the real one: it is told the file here
    const config = readdirSync(sshHome).find((f) => f === 'config')
    // not spawnSync: the line to that server runs through this very process
    const said = config
      ? await new Promise<{ stdout: string; stderr: string }>((done) => execFile('ssh', ['-F', join(sshHome, 'config'), pair!.alias, 'echo "I am $HOME"'], { env: { PATH: process.env.PATH!, HOME: sshd[a].home }, timeout: 20_000 }, (_, stdout, stderr) => done({ stdout, stderr })))
      : null
    check(`ssh ${pair!.alias} on ${a} signs in to ${b}`, !!said?.stdout.includes(sshd[b].home), said && [said.stdout, said.stderr])
    await him.w.key('Escape')
    await sleep(600)

    // one behind another
    await him.press('Add…')
    await wait('the dialog', 10_000, () => him.has('Addresses', DIALOG))
    const key = (await state()).keys.find((k) => k.installs.length === 5) ?? (await state()).keys[0]!
    sshd.inner.allow(key.publicKey)
    await him.type(`ssh -J web-1 -p ${sshd.inner.port} ${user}@127.0.0.1`)
    await sleep(500)
    await him.shot('25-through')
    await him.press('Add', DIALOG)
    await wait('its answer', 40_000, () => him.w.centre('[role="dialog"] button', 'Done'))
    const inner = (await state()).servers.find((s) => !Object.values(id).includes(s.id))
    check('a server reached through another: added, and connected', !!inner && inner.via === id['web-1'] && (await state()).live.some((l) => l.serverId === inner.id && l.state === 'ready'), [inner, (await state()).live])
    await him.shot('26-inner')
    await him.press('Done', DIALOG)

    // a page that only the server can reach
    const app = await startWebApp({ title: 'Orders' })
    stops.push(() => app.stop())
    await him.menuOf(id['web-2']!, 'Open a port…')
    await him.says(`Port ${app.port}`, 30_000, DIALOG).catch(() => undefined)
    await him.shot('27-ports')
    // by the field, not the first Open: this machine's own ports are in the list above it
    await him.fill('Port', String(app.port))
    await him.w.key('Enter')
    await wait('it open', 30_000, async () => (await state()).web.some((w) => w.open))
    // what his own browser was told to open, by the stand-in for it
    const opened = join(mac.home, 'opened')
    await wait('the page in his browser', 15_000, () => existsSync(opened))
    const url = readFileSync(opened, 'utf8').trim()
    const page = await fetch(url.replace(/\/\/[^:/]+/, '//127.0.0.1'), { headers: { host: new URL(url).host } }).then((r) => r.text(), String)
    check('its page opens on this computer', page.includes('Orders'), [url, page.slice(0, 200)])
    await sleep(1_200)
    await him.shot('28-web')
    await him.w.dismissPopups()
  })

  await part('second', 'A second computer at the same shell', async () => {
    launch(pc)
    await up(pc)
    await link(pc, 'Office PC')
    const her = await Seat.at(pc)
    await him.toPage()
    await press('web-1')
    await front()
    await her.toPage()
    await her.w.clickOn(her.row(id['web-1']!))
    await wait('the shell on the second', 30_000, () => her.w.eval<boolean>(`!!document.querySelector('.xterm-screen')`))
    await sleep(1_200)
    const count = (await open()).length
    // with two shells on that server it is the newest one
    const shell = await front(her)
    await her.shot('29-second')
    // one window has the keyboard at a time: the other watches until he takes it over
    await her.press('Take over')
    await sleep(600)
    await her.type('echo typed-on-the-second')
    await her.w.key('Enter')
    await wait('it in the one shell', 15_000, async () => (await words(shell)).split('typed-on-the-second').length > 2)
    check('the second computer opened the same shell, and typed in it', (await open()).length === count)
    await him.shot('30-first-sees-it')
    // his own pane of it, where he has two shells of that server side by side
    await him.press('Take over')
    await sleep(600)
    await him.type('echo and-on-the-first')
    await him.w.key('Enter')
    await wait('it too', 15_000, async () => (await words(shell)).split('and-on-the-first').length > 2)
    await sleep(500)
    await her.shot('31-second-sees-it')
    her.w.close()
    await end(pc)
  })

  await part('update', 'A newer Docket finds the older service', async () => {
    if (!(await open()).length) {
      await him.toPage()
      await press('web-1')
      await front()
    }
    // the same build with one more line in the service's file, as an update that changed it
    const tree = join(root, 'newer')
    mkdirSync(join(tree, 'out'), { recursive: true })
    for (const f of ['package.json', 'node_modules', 'resources', 'scripts', 'build']) if (existsSync(join(repo, f))) symlinkSync(join(repo, f), join(tree, f))
    cpSync(join(repo, 'out'), join(tree, 'out'), { recursive: true })
    appendFileSync(join(tree, SERVICE), '\n// newer\n')
    const before = (await open()).map((t) => t.id)
    him.w.close()
    await Promise.all([end(mac), end(box)])
    box.tree = mac.tree = tree
    launch(box)
    await up(box)
    launch(mac)
    await up(mac)
    him = await Seat.at(mac)
    await him.toPage()
    await him.says('An update waits until nothing is open.')
    check('the update waits, and ended nothing', box.service!.exitCode === null && (await open()).length === before.length, await open())
    await him.shot('32-update-waits')
    await him.press('Update now…')
    await sleep(500)
    await him.shot('33-update-asks')
    await him.press('Update', DIALOG)
    await wait('the older one gone', 20_000, () => box.service!.exitCode !== null)
    await wait('the newer one', 40_000, async () => (await state()).service.state === 'ready' && !(await state()).service.updateWaits)
    check('on his word the newer one runs, with his servers in it', (await state()).servers.length >= 5 && !(await open()).length)
    await sleep(800)
    await him.shot('34-updated')
  })
}

try {
  await main()
} catch (err) {
  failures++
  console.log(`FAIL  ${err instanceof Error ? err.stack : String(err)}`)
} finally {
  for (const stop of stops.reverse()) await Promise.resolve(stop()).catch(() => {})
}
if (values.every && !failures) {
  for (const walk of ['page', 'terminal', 'files', 'screens', 'web', 'openssh', 'window', 'threads']) {
    console.log(`\n── e2e-servers-${walk}.ts`)
    const dir = join(shots, walk)
    const ran = spawnSync('bun', [join(repo, `scripts/e2e-servers-${walk}.ts`), walk === 'window' || walk === 'openssh' ? '--out' : '--shots', dir], { cwd: repo, stdio: 'inherit' })
    check(`the walk of ${walk}`, ran.status === 0, ran.status)
  }
}
console.log(`\n${failures ? `${failures} failed` : 'all passed'}; pictures in ${shots}`)
if (!values.keep && !failures && !shots.startsWith(root)) rmSync(root, { recursive: true, force: true })
process.exit(failures ? 1 : 0)
