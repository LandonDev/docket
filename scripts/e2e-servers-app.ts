import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { join } from 'node:path'
import type { ServersAnswer, ServersMethod, ServersParams, ServersState } from '../src/shared/contract-servers'
import { SERVICE_FLAG } from '../src/shared/servers/service'
import { Run, skipSetupOffer, sleep } from './e2e-work-lib'
import { seedFakeAccount } from './journeys/lib/fakeProvider'
import { startTestSshd } from './lib/testSshd'
import { perfProvider, startLoad } from './perf/lib/load'

/**
 * What Servers costs the app itself (docs/agents/servers.md "15. Speed"): two isolated instances of the built tree
 * under xvfb, one that never saw a server and one with 200 saved, 50 of them connected and ten terminals open. They
 * start by turns, for the first paint; then the second one's processes are weighed at rest and busy, and keys timed in
 * its own page, alone and while six threads stream. The machine's load stands beside each number.
 *
 * Run from the repo root after `electron-vite build`:
 *   env -u ELECTRON_RUN_AS_NODE bun scripts/e2e-servers-app.ts [--starts 5] [--out <dir>]
 */
const flag = process.argv.indexOf('--starts')
const STARTS = flag > 0 ? Number(process.argv[flag + 1]) : 5
const SAVED = 200
const CONNECTED = 50
const PRINTING = 10
const THREADS = 6

const lines: string[] = []
const say = (line: string): void => {
  lines.push(`${line}  [load ${loadavg()[0]!.toFixed(1)}]`)
  console.log(lines.at(-1))
}
const pick = (all: number[], part: number): number => all.toSorted((a, b) => a - b)[Math.min(all.length - 1, Math.floor(all.length * part))]!
const spread = (all: number[]): string => `${pick(all, 0.5).toFixed(1)} median, ${pick(all, 0.95).toFixed(1)} of 95 in 100, ${Math.min(...all).toFixed(1)} to ${Math.max(...all).toFixed(1)} (${all.length})`

/** The instance's own processes: whose environment names its folder. */
const KINDS = ["Docket's main process", 'the window', 'the Servers service', 'the drawing process'] as const
type Kind = (typeof KINDS)[number]
function processes(root: string): Map<Kind, number[]> {
  const found = new Map<Kind, number[]>(KINDS.map((k) => [k, []]))
  for (const pid of readdirSync('/proc').filter((n) => /^\d+$/.test(n)).map(Number)) {
    try {
      const line = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0')
      // Chromium writes its children's environment over with their names: they are known by the folder they are given
      if (!line.some((a) => a.includes(root)) && !readFileSync(`/proc/${pid}/environ`, 'utf8').includes(root)) continue
      const all = line.join(' ')
      const kind: Kind | null = line.includes(SERVICE_FLAG) ? 'the Servers service' : all.includes('--type=renderer') ? 'the window' : all.includes('--type=gpu-process') ? 'the drawing process' : /electron(\s|$)/.test(line[0]!) && !all.includes('--type=') ? "Docket's main process" : null
      if (kind) found.get(kind)!.push(pid)
    } catch {
      // it went, or is not ours to read
    }
  }
  return found
}
/** Its own memory and its share of what it has in common with others, MB. */
const weight = (pids: number[]): number => pids.reduce((n, pid) => n + Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] ?? 0) / 1024, 0)
const ticks = (pids: number[]): number => pids.reduce((n, pid) => n + readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' ').slice(11, 13).reduce((a, b) => a + Number(b), 0), 0)
async function weigh(root: string, when: string, seconds: number): Promise<void> {
  const all = processes(root)
  const before = new Map(KINDS.map((k) => [k, ticks(all.get(k)!)]))
  await sleep(seconds * 1000)
  for (const k of KINDS) {
    const pids = all.get(k)!
    if (pids.length) say(`${when}: ${k} ${weight(pids).toFixed(0)} MB, ${((ticks(pids) - before.get(k)!) / seconds).toFixed(1)} % of a core`)
  }
}

const drawn = (run: Run, expression: string, ms = 20_000): Promise<boolean> => run.until(expression, ms, () => run.page<boolean>(`!!(${expression})`))

/** From the launch to the window's first paint, and from the page's own start to it. */
async function start(run: Run, env: Record<string, string>): Promise<{ launch: number; paint: number }> {
  const from = Date.now()
  await run.start({ work: false, env })
  await drawn(run, `performance.getEntriesByName('first-contentful-paint').length`)
  return run.page(`(() => { const p = performance.getEntriesByName('first-contentful-paint')[0].startTime; return { launch: performance.timeOrigin + p - ${from}, paint: p } })()`)
}

/** Sixty keys into the terminal in front, each from its press to the row that shows it. */
async function keys(run: Run): Promise<number[]> {
  await run.send('Input.insertText', { text: "PS1=; stty -icanon; printf '\\xc2\\xa7'; cat >/dev/null" })
  await run.key('Enter', 'Enter', 13)
  await sleep(800)
  await run.page(`(() => {
    const rows = [...document.querySelectorAll('[data-servers-place] .xterm-rows')].find((r) => r.textContent.includes('\\u00a7'))
    const keys = window.__keys = []
    let typed = ''
    addEventListener('keydown', (e) => { if (e.key.length === 1) keys.push({ key: (typed += e.key), at: e.timeStamp, drawn: null }) }, true)
    new MutationObserver(() => { const now = performance.now(), text = rows.textContent; for (const k of keys) if (k.drawn === null && text.includes('\\u00a7' + k.key)) k.drawn = now }).observe(rows, { childList: true, subtree: true, characterData: true })
  })()`)
  const letters = 'abcdefghijklmnopqrstuvwxyz'
  for (let i = 0; i < 60; i++) {
    const key = letters[i % 26]!
    const at = { key, code: `Key${key.toUpperCase()}`, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) }
    await run.send('Input.dispatchKeyEvent', { type: 'keyDown', text: key, ...at })
    await run.send('Input.dispatchKeyEvent', { type: 'keyUp', ...at })
    await sleep(35 + (i % 7) * 6)
  }
  await sleep(600)
  const got = await run.page<{ at: number; drawn: number | null }[]>('window.__keys')
  return got.flatMap((k) => (k.drawn === null ? [] : [k.drawn - k.at]))
}

const without = new Run('servers-none')
const run = new Run('servers-app')
async function main(): Promise<void> {
  const near = await startTestSshd()
  run.later('stop the test server', () => near.stop())
  // a Linux window has no Keychain, so the service keeps no key here: it signs in by an SSH agent of the run's own
  const agent = join(run.root, 'agent.sock')
  const agentProcess = spawn('ssh-agent', ['-D', '-a', agent], { stdio: 'ignore' })
  process.on('exit', () => agentProcess.kill())
  await run.until('the agent', 5_000, () => existsSync(agent))
  execFileSync('ssh-add', ['-q', near.userKeyFile], { env: { ...process.env, SSH_AUTH_SOCK: agent }, stdio: 'ignore' })
  const provider = perfProvider(900)(() => {})
  process.on('exit', () => void provider.stop(true))
  for (const r of [without, run]) seedFakeAccount(join(r.data, 'aliax'))
  const env = { SSH_AUTH_SOCK: agent, TEMP_CODE_FAKE_PROVIDERS: `http://127.0.0.1:${provider.port}` }

  const call = <M extends ServersMethod>(method: M, params: ServersParams<M>): Promise<ServersAnswer<M>> => run.call(method, params)
  const state = (): Promise<ServersState> => call('servers.state', {}) as Promise<ServersState>
  const settle = async (r: Run): Promise<void> => {
    await drawn(r, `document.querySelector('button')`)
    await sleep(1500)
    await r.page(skipSetupOffer)
    await sleep(1000)
  }
  /** Fifty signed in and ten shells, as he would have left it. */
  const ids: string[] = []
  const connect = async (): Promise<string[]> => {
    for (let i = 0; i < CONNECTED; i += 10) await Promise.all(ids.slice(i, i + 10).map((id) => call('servers.test', { id })))
    const shells: string[] = []
    for (let i = 0; i < PRINTING; i++) shells.push((await call('servers.terminal.open', { serverId: ids[i]!, cols: 120, rows: 30 })).id)
    return shells
  }

  // both have been started once before they are timed: a first start makes its folders and databases
  await start(without, env)
  await settle(without)
  await weigh(without.root, 'no server, at rest', 30)
  await without.quit()
  await start(run, env)
  await settle(run)
  // the service outlives the app, so it is ended by hand once all is done
  process.on('exit', () => {
    for (const pid of processes(run.root).get('the Servers service')!) process.kill(pid)
  })
  const groups = await Promise.all(['Production', 'Staging', 'Game', 'Databases', 'Office'].map((name) => call('servers.group.save', { name })))
  for (let i = 0; i < SAVED; i++)
    ids.push((await call('servers.save', { patch: { name: `web-${i}`, host: '127.0.0.1', port: near.port, user: near.user, auth: { by: 'password' }, groupId: groups[i % groups.length]!.id, position: i } })).id)
  await connect()
  await run.quit()

  const times = { none: [] as { launch: number; paint: number }[], used: [] as { launch: number; paint: number }[] }
  for (let i = 0; i < STARTS; i++) {
    times.none.push(await start(without, env))
    await without.quit()
    times.used.push(await start(run, env))
    if (i < STARTS - 1) {
      await connect()
      await run.quit()
    }
  }
  for (const [what, all] of [['no server ever', times.none], ['200 saved', times.used]] as const) {
    say(`${what}: launch to first paint, ms: ${spread(all.map((t) => t.launch))}`)
    say(`${what}: the page's first paint, ms: ${spread(all.map((t) => t.paint))}`)
  }

  await settle(run)
  const shells = await connect()
  const live = (await state()).live.filter((l) => l.state === 'ready').length
  say(`${live} connected, ${(await state()).terminals.filter((t) => t.state === 'open').length} terminals open`)
  await sleep(5_000)
  await weigh(run.root, '200 saved, 50 connected, ten terminals, page closed, at rest', 60)
  await run.press('Servers', 'rail')
  await drawn(run, `document.querySelector('[data-server="${ids[PRINTING]}"] [data-row-open]')`)
  // one shell of its own, on a server that prints nothing
  await run.page(`document.querySelector('[data-server="${ids[PRINTING]}"] [data-row-open]').click()`)
  await drawn(run, `document.querySelector('[data-servers-place] .xterm-screen')`)
  await sleep(3_000)
  await weigh(run.root, 'a terminal in front, at rest', 60)
  await run.page(`document.querySelector('[data-servers-place] .xterm-helper-textarea').focus()`)
  say(`key to screen in the app, alone, ms: ${spread(await keys(run))}`)
  const again = async (what: string): Promise<void> => {
    await run.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'c', code: 'KeyC', windowsVirtualKeyCode: 67, modifiers: 2 })
    await sleep(500)
    await run.page('document.querySelector("[data-servers-place] .xterm-helper-textarea").focus()')
    say(`key to screen in the app, ${what}, ms: ${spread(await keys(run))}`)
  }

  for (const terminalId of shells) await call('servers.terminal.type', { terminalId, text: 'while :; do seq 1 200; sleep 0.05; done\r' })
  await sleep(2_000)
  await weigh(run.root, 'ten programs print steadily', 20)
  await again('ten others print')
  for (const terminalId of shells) await call('servers.terminal.type', { terminalId, text: '\x03' })

  const repo = join(run.root, 'repo')
  execFileSync('git', ['init', '-q', repo])
  const { id: workspaceId } = await run.call<{ id: string }>('workspace.create', { path: repo, name: 'cones' })
  await startLoad({ box: null, rpc: (_, method, params, ms) => run.call(method, params, ms) }, workspaceId, THREADS, { scope: 'code', room: 4 })
  await sleep(10_000)
  await again(`${THREADS} threads stream`)
  await weigh(run.root, `${THREADS} threads stream`, 20)
}

const end = async (err?: unknown): Promise<void> => {
  writeFileSync(join(run.root, 'numbers.txt'), lines.join('\n'))
  await without.stop().catch(() => {})
  await run.finish(err)
}
main().then(() => end(), end)
