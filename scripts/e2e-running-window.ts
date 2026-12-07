/**
 * What a thread is running, in a real window
 * (docs/agents/background-work-and-watching.md "What a thread is running").
 * A real server in this process on a temp database, with no harness behind
 * its threads (as the renderer soak's host, scripts/lib/soakHost.ts), and an
 * isolated window of the BUILT tree paired to it, driven over CDP. Real files
 * grow under a writer here, so the host's watch and `session.taskLog` read
 * what a command would write.
 *
 * Four threads:
 *   suite    waits on one background test run, 42 minutes old, printing
 *   three    waits on three things (one quiet for 11 minutes) and one that failed
 *   export   its open turn runs one long command
 *   review   waits on a subagent
 *
 * It proves the test sentence of lane W1: someone opens a thread that has
 * been busy for half an hour and can say what it does, whether it is alive,
 * and can be reading its output in one move. And that following a command
 * that prints fast costs no frames: every animation frame's interval and
 * every long task, with the output still, then at 400 lines a second.
 * Pictures go to the folder named by --shots.
 *
 * Run (build first: electron-vite build; a clean environment):
 *   env -i HOME="$HOME" PATH="$PATH" NODE_ENV=production \
 *     bun --preload scripts/lib/electron-stub.ts scripts/e2e-running-window.ts --shots /tmp/shots
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { configure } from 'aliax-core'
import { startServer } from '../src/main/server/index'
import { SETUP_OFFERED_KEY } from '../src/renderer/src/surfaces/setup/setupFlow'
import { Cdp, portFree, sleep, type Target } from './lib/packagedApp'

for (const key of Object.keys(process.env)) {
  if (/^TEMP_CODE_/.test(key) || key === 'ELECTRON_RUN_AS_NODE') {
    console.error(`${key} is set: run this in a clean environment (see the head of this file)`)
    process.exit(2)
  }
}

const REPO = resolve(import.meta.dir, '..')
const argAfter = (name: string): string | undefined => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined)
const SHOTS = argAfter('--shots')
const PORT = Number(argAfter('--port') ?? 9334)
const FAST_LINES = 400
const root = mkdtempSync(join(tmpdir(), 'tc-running-window-'))
const userData = join(root, 'window.userData')
const home = join(root, 'window.home')
const MARKER = `TEMP_CODE_USER_DATA=${userData}`
const MIN = 60_000

let failures = 0
const check = (name: string, ok: boolean, detail = ''): boolean => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
  return ok
}
const note = (msg: string): void => console.log(`      ${msg}`)

if (!existsSync(join(REPO, 'out', 'renderer', 'index.html'))) {
  console.error('out/ is missing: run electron-vite build first')
  process.exit(2)
}

// ── the host ────────────────────────────────────────────────────────────
process.env.TEMP_CODE_WARM_HARNESS = '0'
process.env.TEMP_CODE_NO_PROVIDER_CLI = '1'
configure({
  dataDir: join(root, 'aliax'),
  fetch: async (url) => {
    throw new Error(`unexpected fetch ${url}`)
  },
  secrets: { mode: 'chromiumKey', keychainItem: 'Test Safe Storage' },
  appName: 'temp-code-running-proof'
})
const server = await startServer(join(root, 'app.db'), { claimShim: false, remotePort: 0 })
if (!server.remote || server.remote.port === 0) throw new Error('the remote listener did not bind')
const registry = server.registry
const stub = (key: string, fn: unknown): void => {
  ;(registry as unknown as Record<string, unknown>)[key] = fn
}
// No harness behind any thread (soakHost.ts).
stub('handleFor', () => Promise.reject(new Error('this host runs no harness')))
stub('send', async () => {})
stub('whisper', () => {})
stub('sweepLiveness', () => [])
const sweep = registry as unknown as { livenessTimer?: ReturnType<typeof setInterval> | null }
if (sweep.livenessTimer) clearInterval(sweep.livenessTimer)
sweep.livenessTimer = null
const scheduler = registry.scheduler as unknown as { schedule: () => void; admit: () => string }
scheduler.schedule = () => {}
scheduler.admit = () => 'start'

const repo = join(root, 'shop')
const logs = join(repo, 'logs')
mkdirSync(logs, { recursive: true })
execFileSync('git', ['-C', repo, 'init', '-q'])
execFileSync('git', ['-C', repo, '-c', 'user.name=proof', '-c', 'user.email=proof@example.com', 'commit', '-q', '--allow-empty', '-m', 'init'])
const workspace = await registry.createWorkspace(repo, 'shop')
const project = await registry.createProject(workspace.id, 'shop', 'local')
const base = { provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', agentType: 'implementer', permission: 'edits', projectId: project.id } as const
const now = Date.now()

const SUITE_TOTAL = 1471
const suiteLine = (i: number): string => {
  const n = ((i - 1) % SUITE_TOTAL) + 1
  const file = `src/main/server/work/${['mail', 'sheets', 'outbox', 'agenda', 'people'][i % 5]}/case${i}.test.ts`
  if (i % 37 === 0) return ` \x1b[31m❯\x1b[39m [${n}/${SUITE_TOTAL}] ${file} \x1b[2m(9 tests | \x1b[22m\x1b[31m2 failed\x1b[39m\x1b[2m)\x1b[22m \x1b[33m1204ms\x1b[39m\n   \x1b[31m×\x1b[39m FAIL routes a scoped profile to its own account\n`
  return ` \x1b[32m✓\x1b[39m [${n}/${SUITE_TOTAL}] ${file} \x1b[2m(${(i % 40) + 3} tests)\x1b[22m \x1b[33m${(i * 7) % 400}ms\x1b[39m\n`
}
const suiteLog = join(logs, 'suite.log')
let suiteAt = 0
const writeSuite = (lines: number): void => {
  let text = ''
  for (let i = 0; i < lines; i++) text += suiteLine(++suiteAt)
  appendFileSync(suiteLog, text)
}
writeSuite(412)
// One long line, to see it wrap.
appendFileSync(suiteLog, ` stderr | a very long line: ${'the quick brown fox jumps over the lazy dog '.repeat(14)}\n`)

// suite: one background test run, 42 minutes old.
await registry.create({ ...base, id: 'run-suite', threadType: 'chat', title: 'Fix the key codes' })
registry.append('run-suite', { type: 'user-text', text: 'Fix the key codes on the sheet grid and run the whole suite on it.' })
registry.append('run-suite', { type: 'assistant-text', text: 'The fix is in `select.ts`: the arrow keys read `event.code`, which a remapped keyboard gets wrong. I changed them to `event.key` and started the whole suite in the background; I will read the result when it ends.', delta: false, msgId: 'suite-m1', blockIndex: 0 })
registry.append('run-suite', {
  type: 'background-tasks',
  tasks: ['Run the whole suite on the key-code fix'],
  items: [{ id: 'bsuite', label: 'Run the whole suite on the key-code fix', kind: 'shell', startedAt: now - 42 * MIN, command: `bunx vitest run > ${suiteLog} 2>&1`, callId: 'c-suite' }]
})
registry.append('run-suite', { type: 'turn-complete' })
registry.append('run-suite', { type: 'status', status: 'watching' })

// three: a gate printing, a build gone quiet, a wait on the gate's log; and a package that failed three minutes ago.
const gateLog = join(logs, 'gate.log')
const buildLog = join(logs, 'phone-build.log')
const packageLog = join(logs, 'package.log')
writeFileSync(gateLog, ['[gate] commit tier, 9 rows', 'ok   typecheck 3m 52s', 'ok   guards 41s', 'ok   unit: shared 1m 08s', 'run  unit: main'].join('\n') + '\n')
writeFileSync(buildLog, ['[76 / 94] Compiling TempCodeClient ThreadSheets.swift', '[77 / 94] Compiling TempCodeClient LinePhase.swift', '[78 / 94] Compiling TempCodeClientTests LinePhaseTests.swift', '[79 / 94] TempCodeClientTests-product'].join('\n') + '\n')
utimesSync(buildLog, new Date(now - 11 * MIN), new Date(now - 11 * MIN))
writeFileSync(packageLog, ['$ bun run package:linux', 'packaging platform=linux arch=x64', '\x1b[31merror\x1b[39m: ENOSPC: no space left on device, write', 'exited with code 1'].join('\n') + '\n')
await registry.create({ ...base, id: 'run-three', threadType: 'chat', title: 'Ship the phone build' })
registry.append('run-three', { type: 'user-text', text: 'Build the phone app, run the checks and package it.' })
registry.append('run-three', { type: 'assistant-text', text: 'Three things run now: the checks, the phone build, and a wait for the checks to end. The Linux package failed for lack of disk; I will run it again once the build frees its folder.', delta: false, msgId: 'three-m1', blockIndex: 0 })
const three = [
  { id: 'bgate', label: 'Run the checks before the commit', kind: 'shell' as const, startedAt: now - 22 * MIN, command: `bun run gate --tier commit > ${gateLog} 2>&1; echo EXIT $?` },
  { id: 'bbuild', label: 'Build the phone app', kind: 'shell' as const, startedAt: now - 16 * MIN, command: `swift build > ${buildLog} 2>&1` },
  { id: 'bwait', label: 'Wait for the checks to end', kind: 'shell' as const, startedAt: now - 21 * MIN, command: `until grep -q "^EXIT" ${gateLog}; do sleep 20; done` }
]
const pkg = { id: 'bpkg', label: 'Build the Linux package', kind: 'shell' as const, startedAt: now - 30 * MIN, command: `bun run package:linux > ${packageLog} 2>&1` }
registry.append('run-three', { type: 'background-tasks', tasks: [pkg, ...three].map((t) => t.label), items: [pkg, ...three] })
registry.append('run-three', { type: 'background-tasks', tasks: three.map((t) => t.label), items: three })
registry.append('run-three', { type: 'background-task', taskId: 'bpkg', description: pkg.label, status: 'failed', ranMs: 27 * MIN })
registry.append('run-three', { type: 'turn-complete' })
registry.append('run-three', { type: 'status', status: 'watching' })

// export: the open turn runs one long command.
const exportLog = join(logs, 'export.log')
writeFileSync(exportLog, '')
await registry.create({ ...base, id: 'run-export', threadType: 'chat', title: 'Check the sheet export' })
registry.append('run-export', { type: 'user-text', text: 'Check that every sheet in the corpus exports the same as before.' })
registry.append('run-export', { type: 'status', status: 'running' })
registry.append('run-export', { type: 'assistant-text', text: 'Running the export check over the whole corpus.', delta: false, msgId: 'export-m1', blockIndex: 0 })
registry.append('run-export', { type: 'tool-call', callId: 'c-export', name: 'Bash', input: { command: `python3 scripts/export_check.py > ${exportLog} 2>&1`, description: 'Run the export check over the corpus' } })

// review: waits on a subagent.
await registry.create({ ...base, id: 'run-review', threadType: 'chat', title: 'Review the mail fix' })
registry.append('run-review', { type: 'user-text', text: 'Have a reviewer read the mail fix.' })
registry.append('run-review', { type: 'assistant-text', text: 'A reviewer is reading it.', delta: false, msgId: 'review-m1', blockIndex: 0 })
await registry.create({ ...base, id: 'run-review-child', threadType: 'chat', title: "Read the mail fix as a reviewer", parentId: 'run-review' })
registry.append('run-review-child', { type: 'user-text', text: 'Review the mail fix.' })
registry.append('run-review-child', { type: 'status', status: 'running' })
registry.append('run-review', { type: 'turn-complete' })
registry.append('run-review', { type: 'status', status: 'watching' })

// The writer: the suite's log at a set rate, the gate's and the export's a line every two seconds.
let rate = 2
let exportAt = 0
const writer = setInterval(() => {
  const lines = rate / 20
  if (lines >= 1) writeSuite(Math.round(lines))
  else if (Math.random() < lines) writeSuite(1)
}, 50)
const slow = setInterval(() => {
  appendFileSync(gateLog, ` ✓ src/renderer/src/lib/case${exportAt}.test.ts (31 tests) 22ms\n`)
  appendFileSync(exportLog, `[${++exportAt} / 800] corpus/sheet${exportAt}.xlsx same\n`)
}, 2_000)

const created = await server.remoteAuth.createKey({ name: 'running-proof', audience: 'client', caps: ['operate'], createdBy: 'local' })
const hostUrl = `http://127.0.0.1:${server.remote.port}`
note(`host ${server.environmentId} at ${hostUrl}`)

// ── the window ──────────────────────────────────────────────────────────
let app: ChildProcess | null = null
function markedPids(): number[] {
  const out: number[] = []
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d) || Number(d) === process.pid) continue
    try {
      if (readFileSync(`/proc/${d}/environ`, 'latin1').split('\0').includes(MARKER)) out.push(Number(d))
    } catch {
      /* gone, or not ours */
    }
  }
  return out
}
function killWindow(signal: NodeJS.Signals): void {
  if (app?.pid) {
    try {
      process.kill(-app.pid, signal)
    } catch {
      app.kill(signal)
    }
  }
  for (const pid of markedPids()) {
    try {
      process.kill(pid, signal)
    } catch {
      /* already gone */
    }
  }
}
let cdp: Cdp | null = null
let cleaned = false
async function cleanup(): Promise<void> {
  if (cleaned) return
  cleaned = true
  clearInterval(writer)
  clearInterval(slow)
  cdp?.close()
  killWindow('SIGTERM')
  const until = Date.now() + 5_000
  while (Date.now() < until && markedPids().length) await sleep(200)
  killWindow('SIGKILL')
  await server.close().catch(() => undefined)
  if (!process.argv.includes('--keep')) rmSync(root, { recursive: true, force: true })
}
process.on('SIGINT', () => void cleanup().finally(() => process.exit(130)))
process.on('SIGTERM', () => void cleanup().finally(() => process.exit(143)))

async function launch(): Promise<void> {
  if (!(await portFree(PORT))) throw new Error(`debug port ${PORT} is in use`)
  for (const dir of [userData, home, join(home, 'tmp')]) mkdirSync(dir, { recursive: true })
  // A windowed Linux run quits at boot when the origin migration's hidden window closes first.
  writeFileSync(join(userData, 'localstorage-migrated'), '')
  const env: Record<string, string> = {
    PATH: `${join(homedir(), '.bun/bin')}:/usr/local/bin:/usr/bin:/bin`,
    HOME: home,
    TMPDIR: join(home, 'tmp'),
    USER: process.env.USER ?? 'agents',
    LANG: 'C.UTF-8',
    SHELL: '/bin/bash',
    NODE_ENV: 'production',
    WINVM_DIR: `${userData}/no-vm`,
    TEMP_CODE_USER_DATA: userData,
    TEMP_CODE_DEBUG_PORT: String(PORT),
    TEMP_CODE_REMOTE_PORT: '0',
    TEMP_CODE_HEADLESS: '0',
    TEMP_CODE_CLAIM_SHIM: '0',
    TEMP_CODE_WARM_HARNESS: '0',
    TEMP_CODE_SOAK_WINDOW: '1',
    TEMP_CODE_ALIAX_DATA_DIR: join(userData, 'aliax'),
    ALIAX_CREDENTIAL_BACKEND: 'file',
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    CODEX_HOME: join(home, '.codex')
  }
  const bin = join(REPO, 'node_modules', '.bin', 'electron-vite')
  const out = openSync(join(root, 'window.log'), 'w')
  app = spawn('xvfb-run', ['-a', '-s', '-screen 0 1600x1000x24 -nolisten tcp', 'dbus-run-session', '--', bin, 'preview', '--skipBuild'], { cwd: REPO, env, stdio: ['ignore', out, out], detached: true })
}
async function pageOf(): Promise<Target> {
  const until = Date.now() + 120_000
  while (Date.now() < until) {
    try {
      const list = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()) as Target[]
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && t.url.endsWith('/index.html'))
      if (page) return page
    } catch {
      /* not up yet */
    }
    await sleep(250)
  }
  throw new Error(`no window on debug port ${PORT} within 120 s (see ${root}/window.log)`)
}
async function waitFor(c: Cdp, expr: string, ms: number, what: string): Promise<boolean> {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (await c.eval<boolean>(`!!(${expr})`).catch(() => false)) return true
    await sleep(200)
  }
  note(`timed out: ${what}`)
  return false
}
let shot = 0
async function picture(c: Cdp, name: string): Promise<void> {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  const { data } = (await c.send('Page.captureScreenshot', { format: 'png' })) as { data: string }
  writeFileSync(join(SHOTS, `${String(++shot).padStart(2, '0')}-${name}.png`), Buffer.from(data, 'base64'))
}

const pane = (id: string): string => `document.querySelector('[data-session-drop="${id}"]')`
/** The thread's own line in its transcript: the watching line, or the working line. */
const lineOf = (id: string): string => `(${pane(id)}?.querySelector('[role=status] button[aria-label*=", open "]'))`
const HIDE = `[...document.querySelectorAll('button[aria-label="Hide panel"]')].find((b) => { const r = b.getBoundingClientRect(); const top = r.width > 0 ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null; return !!top && (top === b || b.contains(top)) })`
const consoleRows = `[...document.querySelectorAll('[data-slot=run-console] .xterm-rows > div')].map((d) => d.textContent)`
const FRAMES = `(() => {
  if (window.__frames) return true
  const f = (window.__frames = { on: false, t: [], long: [] })
  new PerformanceObserver((list) => { for (const e of list.getEntries()) if (f.on) f.long.push(e.duration) }).observe({ type: 'longtask' })
  let prev = performance.now()
  const loop = (at) => { if (f.on) f.t.push(at - prev); prev = at; requestAnimationFrame(loop) }
  requestAnimationFrame(loop)
  return true
})()`
interface Frames { frames: number; meanMs: number; p95Ms: number; maxMs: number; over33: number; over50: number; longTasks: number; longMs: number }
async function measure(c: Cdp, seconds: number): Promise<Frames> {
  await c.eval(`(window.__frames.t = [], window.__frames.long = [], window.__frames.on = true)`)
  await sleep(seconds * 1000)
  return c.eval<Frames>(`(() => {
    const f = window.__frames
    f.on = false
    const t = [...f.t].sort((a, b) => a - b)
    const sum = t.reduce((a, b) => a + b, 0)
    const r = (n) => Math.round(n * 10) / 10
    return { frames: t.length, meanMs: r(sum / Math.max(1, t.length)), p95Ms: r(t[Math.floor(t.length * 0.95)] ?? 0), maxMs: r(t[t.length - 1] ?? 0), over33: t.filter((x) => x > 33.4).length, over50: t.filter((x) => x > 50).length, longTasks: f.long.length, longMs: r(f.long.reduce((a, b) => a + b, 0)) }
  })()`)
}

const results: Record<string, unknown> = {}
try {
  await launch()
  const page = await pageOf()
  cdp = await Cdp.connect(page.webSocketDebuggerUrl!)
  const c = cdp
  await c.send('Page.enable')
  // The fresh install's first screen marked as offered, and a panel wide enough to read a line.
  await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem(${JSON.stringify(SETUP_OFFERED_KEY)}, '1'); window.__proofLoaded = true` })
  await c.send('Page.reload')
  await waitFor(c, 'window.__proofLoaded === true', 30_000, 'the window loaded again')
  if (!(await waitFor(c, `window.__docket?.registry?.primary?.()?.connected && typeof window.__docket.open === 'function'`, 90_000, 'the app'))) throw new Error('the app did not come up')
  const windowLog = readFileSync(join(root, 'window.log'), 'utf8')
  check('the window shares no vault: no grant removed, nothing deleted', !/the grant is removed|deleted here/.test(windowLog))
  await c.eval(`window.__docket.registry.primary().request('remote.environments.add', ${JSON.stringify({ url: hostUrl, key: created.token, name: 'proof' })}).then(() => window.__docket.loadSavedEnvironments(window.__docket.registry.primary())).then(() => true)`)
  await waitFor(c, `window.__docket.sessionStore.metaOf('run-suite')`, 60_000, "the host's threads")
  await c.eval(FRAMES)

  // ── 1. a thread busy for 42 minutes ──
  console.log('\n[1] a thread that has waited 42 minutes on one test run')
  await c.eval(`window.__docket.open('run-suite').then(() => true)`)
  await waitFor(c, `${lineOf('run-suite')}`, 60_000, "the thread's line")
  await sleep(1_500)
  const said = await c.eval<string>(`${lineOf('run-suite')}.closest('[role=status]').getAttribute('aria-label')`)
  const lineText = await c.eval<string>(`${lineOf('run-suite')}.closest('[role=status]').textContent`)
  check('the thread says what it runs, in one line', /^Running the whole suite on the key-code fix/.test(said), said)
  check('with how long it has run, in whole minutes', /4[23]m(?! \d+s)/.test(lineText), lineText)
  // The host's watch looks every five seconds: the line's sign of life shows once it has.
  await waitFor(c, `${lineOf('run-suite')}.closest('[role=status]').querySelector('[data-slot=life-fact]')`, 15_000, "the line's fact")
  const alive = await c.eval<string>(`${lineOf('run-suite')}.closest('[role=status]').querySelector('[data-slot=life-fact]')?.textContent ?? ''`)
  check('and whether it is alive: the count its tool printed last, with nothing amber', /^, \d+ of 1471$/.test(alive) && !(await c.eval<boolean>(`!!${lineOf('run-suite')}.closest('[role=status]').querySelector('.text-warning')`)), alive)
  check('"Watching" is nowhere on the screen', !(await c.eval<boolean>(`/\\bWatching\\b/.test(document.body.innerText)`)))
  const rail = await c.eval<string>(`[...document.querySelectorAll('[data-rail-row], [data-thread-row], [data-slot=sidebar] a, nav [role=treeitem]')].map((e) => e.textContent).filter((t) => /Fix the key codes/.test(t)).join(' || ')`)
  note(`the rail's row: ${rail || '(no marker found)'}`)
  await picture(c, 'thread-busy-42-minutes')

  // One move: press the line.
  const coldMs = await c.eval<number>(`new Promise((done) => {
    const at = performance.now();
    ${lineOf('run-suite')}.click()
    const look = () => {
      const rows = [...document.querySelectorAll('[data-slot=run-console] .xterm-rows > div')]
      if (rows.some((d) => /case\\d+\\.test\\.ts/.test(d.textContent))) done(Math.round(performance.now() - at))
      else if (performance.now() - at > 20000) done(-1)
      else requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  })`)
  check('one press on the line and its output is on screen', coldMs >= 0, `${coldMs} ms from the press to the first lines, the panel and the console loading for the first time`)
  results.pressToOutputColdMs = coldMs
  await sleep(1_500)
  check('one thing running draws no list, and while it prints says nothing over its output: Stop alone', await c.eval<boolean>(`!document.querySelector('[data-slot=activity-scroller]') && document.querySelectorAll('[data-slot=activity-section] [data-slot=run-fact]').length === 0 && document.querySelectorAll('[data-slot=activity-section] button[aria-label=Stop]').length === 1`))
  check('and where its output is read from: the log its command writes, then its own', (await c.eval<string>(`[...document.querySelectorAll('[data-slot=activity-section] [aria-label="Output from"] button')].map((b) => b.textContent).join(' | ')`)) === 'suite.log | Output')
  check('the output keeps its colours', await c.eval<boolean>(`[...document.querySelectorAll('[data-slot=run-console] .xterm-rows span')].some((s) => /xterm-fg-\\d|xterm-dim/.test(s.className))`))
  await picture(c, 'one-move-its-output')

  // Warm: close the panel and press again.
  await c.eval(`${HIDE}?.click()`)
  await sleep(600)
  const warmMs = await c.eval<number>(`new Promise((done) => {
    const at = performance.now();
    const line = ${lineOf('run-suite')};
    if (!line || document.querySelector('[data-slot=run-console]')) return done(-2)
    line.click()
    const look = () => {
      const rows = [...document.querySelectorAll('[data-slot=run-console] .xterm-rows > div')]
      if (rows.some((d) => /case\\d+\\.test\\.ts/.test(d.textContent))) done(Math.round(performance.now() - at))
      else if (performance.now() - at > 20000) done(-1)
      else requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  })`)
  results.pressToOutputWarmMs = warmMs
  note(`the second press, everything loaded: ${warmMs} ms (-2: the panel would not close by its button)`)
  if (warmMs === -2) await sleep(200)
  await sleep(1_500)

  // ── 2. following fast output costs no frames ──
  console.log('\n[2] following a command that prints fast')
  rate = 0
  await sleep(2_500)
  const still = await measure(c, 10)
  rate = FAST_LINES
  await sleep(2_500)
  const before = suiteAt
  const fast = await measure(c, 12)
  const printed = suiteAt - before
  results.framesStill = still
  results.framesFollowing = fast
  results.linesPrintedWhileMeasured = printed
  note(`still:     ${JSON.stringify(still)}`)
  note(`following: ${JSON.stringify(fast)} (${printed} lines in 12 s)`)
  // The newest line on screen against the newest the writer wrote: within three seconds of it (a read a second).
  const tail = await c.eval<number>(`Math.max(0, ...(${consoleRows}).map((t) => Number((/case(\\d+)\\.test/.exec(t) || [])[1] || 0)))`)
  const written = suiteAt
  results.tailBehindLines = written - tail
  check('it kept following: the newest line on screen is within three seconds of the newest written', tail > before && written - tail <= FAST_LINES * 3, `on screen case ${tail}, written ${written}`)
  check('no long task while it follows 400 lines a second', fast.longTasks === 0, `${fast.longTasks} long tasks, ${fast.longMs} ms`)
  check('no frame over 50 ms more than with the output still', fast.over50 <= still.over50 + 1, `${fast.over50} following, ${still.over50} still`)
  check('the frame rate holds within a tenth', fast.frames >= still.frames * 1.2 * 0.9, `${Math.round(fast.frames / 12)} a second following, ${Math.round(still.frames / 10)} still`)

  // ── 3. scroll back without a yank, Latest, Find, Copy ──
  console.log('\n[3] scrolling back, Latest, Find, Copy')
  const at = await c.eval<{ x: number; y: number }>(`(() => { const r = document.querySelector('[data-slot=run-console] [role=log]').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`)
  for (let i = 0; i < 6; i++) {
    await c.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: -400 })
    await sleep(60)
  }
  await sleep(700)
  const top1 = await c.eval<string>(`(${consoleRows})[0]`)
  await sleep(3_000)
  const top2 = await c.eval<string>(`(${consoleRows})[0]`)
  check('a reader who scrolled up stays where they are while it prints', top1 === top2 && top1.length > 0, top1.slice(0, 60))
  check('and is offered Latest', await c.eval<boolean>(`[...document.querySelectorAll('[data-slot=run-console] button')].some((b) => b.textContent.trim() === 'Latest')`))
  await picture(c, 'scrolled-back')
  await c.eval(`[...document.querySelectorAll('[data-slot=run-console] button')].find((b) => b.textContent.trim() === 'Latest')?.click()`)
  await sleep(1_500)
  check('Latest brings the end back', await c.eval<boolean>(`(() => { const rows = ${consoleRows}; const last = Math.max(0, ...rows.map((t) => Number((/case(\\d+)\\.test/.exec(t) || [])[1] || 0))); return last > ${suiteAt - FAST_LINES * 4} && ![...document.querySelectorAll('[data-slot=run-console] button')].some((b) => b.textContent.trim() === 'Latest') })()`))
  rate = 2
  await sleep(1_200)
  const rowsBefore = await c.eval<number>(`document.querySelectorAll('[data-slot=run-console] .xterm-rows > div').length`)
  await c.eval(`document.querySelector('[data-slot=run-console] button[aria-label="Find in the output"]').click()`)
  await waitFor(c, `document.querySelector('[data-slot=run-console] input[aria-label="Find in the output"]')`, 5_000, 'the Find field')
  await c.eval(`document.querySelector('[data-slot=run-console] input[aria-label="Find in the output"]').focus()`)
  await c.eval(`(() => { window.__sel = []; const at = performance.now(); const tick = () => { const n = [...document.querySelectorAll('[data-slot=run-console] .xterm-rows span')].filter((s) => s.style.backgroundColor).length; const rows = document.querySelectorAll('[data-slot=run-console] .xterm-rows > div').length; window.__sel.push([Math.round(performance.now() - at), n, rows]); if (performance.now() - at < 1500) setTimeout(tick, 30) }; tick(); return true })()`)
  await c.send('Input.insertText', { text: 'FAIL' })
  await sleep(1700)
  note(`painted cells over time [ms, cells, rows]: ${await c.eval<string>(`JSON.stringify(window.__sel.filter((e, i, all) => i === 0 || e[1] !== all[i - 1][1] || e[2] !== all[i - 1][2]))`)}`)
  const found = await c.eval<string>(`document.querySelector('[data-slot=run-console] [aria-live=polite]')?.textContent ?? ''`)
  check('Find counts every place the word stands', /\d+ of \d+/.test(found) || /\d+/.test(found), found)
  // xterm's DOM renderer paints a selected cell's own background: the hit is the cells so painted.
  const drawn = await c.eval<{ text: string; bg: string }[]>(`[...document.querySelectorAll('[data-slot=run-console] .xterm-rows span')].filter((s) => s.style.backgroundColor).map((s) => ({ text: s.textContent, bg: s.style.backgroundColor }))`)
  note(`the hit as drawn: ${JSON.stringify(drawn).slice(0, 300)}`)
  check('opening Find changes nothing of the output under it', (await c.eval<number>(`document.querySelectorAll('[data-slot=run-console] .xterm-rows > div').length`)) === rowsBefore, `${rowsBefore} rows`)
  check('the hit it stands on is drawn selected', drawn.map((d) => d.text).join('').toUpperCase().includes('FAIL'), JSON.stringify(drawn).slice(0, 160))
  await picture(c, 'find')
  await c.eval(`document.querySelector('[data-slot=run-console] button[aria-label="Close Find"]').click()`)
  await c.eval(`document.querySelector('[data-slot=run-console] button[aria-label="Copy the output"]').click()`)
  check('Copy says it copied', await waitFor(c, `document.querySelector('[data-slot=run-console] button[aria-label="Copied"]')`, 3_000, 'Copied'))
  check('a long line wraps: nothing scrolls sideways', await c.eval<boolean>(`(() => { const v = document.querySelector('[data-slot=run-console] .xterm-viewport'); return v.scrollWidth <= v.clientWidth + 1 })()`))

  // ── 4. three things and one that failed ──
  console.log('\n[4] three things at once, one quiet, and one that failed')
  await c.eval(`window.__docket.open('run-three').then(() => true)`)
  await waitFor(c, `${lineOf('run-three')}`, 60_000, "the thread's line")
  // The host's watch looks every five seconds: the quiet build shows once it has.
  await waitFor(c, `/no output for 1[01]m/.test(${lineOf('run-three')}.closest('[role=status]').textContent)`, 20_000, 'the quiet fact')
  const threeSaid = await c.eval<string>(`${lineOf('run-three')}.closest('[role=status]').getAttribute('aria-label')`)
  check('the line leads with what has gone quiet, and counts the rest', /^Building the phone app and 2 more, no output for 1[01]m$/.test(threeSaid), threeSaid)
  check('the quiet fact alone is amber', await c.eval<boolean>(`(() => { const s = ${lineOf('run-three')}.closest('[role=status]'); const amber = s.querySelectorAll('.text-warning'); return amber.length === 1 && /no output for/.test(amber[0].textContent) })()`))
  await picture(c, 'three-things-one-quiet')
  await c.eval(`${lineOf('run-three')}.click()`)
  await waitFor(c, `document.querySelectorAll('[data-slot=activity-scroller] [data-kind]').length >= 4`, 20_000, 'the rows')
  await sleep(1_500)
  const rows = await c.eval<{ label: string; pressed: string | null; ended: boolean; amber: boolean; red: boolean }[]>(`[...document.querySelectorAll('[data-slot=activity-scroller] [data-kind]')].map((r) => ({ label: r.textContent, pressed: r.querySelector('[data-row-open]')?.getAttribute('aria-pressed') ?? null, ended: r.hasAttribute('data-ended'), amber: !!r.querySelector('.text-warning'), red: !!r.querySelector('.text-destructive') }))`)
  for (const r of rows) note(`row: ${r.label}${r.pressed === 'true' ? '  [chosen]' : ''}`)
  check('a row each, and what failed still listed', rows.length === 4 && rows.filter((r) => r.ended).length === 1, `${rows.length} rows`)
  check('the row the line names is chosen', rows.find((r) => r.pressed === 'true')?.label.startsWith('Build the phone app') === true)
  check('only the quiet row is amber, only the failed one red', rows.filter((r) => r.amber).length === 1 && rows.find((r) => r.amber)?.label.startsWith('Build the phone app') === true && rows.filter((r) => r.red).length === 1 && rows.find((r) => r.red)?.ended === true)
  check('the wait says what it watches, never that it is quiet', /gate\.log written just now/.test(rows.find((r) => r.label.startsWith('Wait for the checks'))?.label ?? ''))
  check("the chosen row's output shows under the rows", await waitFor(c, `(${consoleRows}).some((t) => /79 \\/ 94/.test(t))`, 10_000, 'the build log'))
  await picture(c, 'three-rows-and-output')
  await c.eval(`[...document.querySelectorAll('[data-slot=activity-scroller] [data-kind][data-ended] [data-row-open]')][0].click()`)
  check('what failed still opens its output', await waitFor(c, `(${consoleRows}).some((t) => /ENOSPC/.test(t))`, 10_000, 'the package log'))
  await picture(c, 'what-failed-and-its-output')
  // The transcript's own record of it: what ran, how it ended, how long, its output one press away.
  // With the panel hidden, so the failure is on screen once.
  // (Every open thread keeps its own panel mounted: the one on screen is the one to hide.)
  await c.eval(`${HIDE}?.click()`)
  await sleep(500)
  // (Another open thread's panel stays mounted out of sight: the one that counts is the one drawn on top.)
  check('the panel is hidden for it', !(await c.eval<boolean>(`[...document.querySelectorAll('[data-slot=activity-section]')].some((e) => { const r = e.getBoundingClientRect(); const top = r.width > 0 ? document.elementFromPoint(r.left + r.width / 2, r.top + 20) : null; return !!top && e.contains(top) })`)))
  const record = `[...${pane('run-three')}.querySelectorAll('button')].find((b) => /^Task failed Build the Linux package/.test(b.getAttribute('aria-label') ?? ''))`
  check('the transcript keeps the record: what ran, how it ended, how long', (await c.eval<string>(`${record}?.getAttribute('aria-label') ?? ''`)) === 'Task failed Build the Linux package, 27m')
  await c.eval(`${record}.click()`)
  check('and its output is one press away there too', await waitFor(c, `[...${pane('run-three')}.querySelectorAll('[data-slot=tool-output]')].some((e) => /ENOSPC/.test(e.textContent))`, 10_000, "the record's output"))
  // The fold's open is a height motion: the picture waits for it to end.
  await sleep(700)
  await picture(c, 'the-record-in-the-transcript')

  // ── 5. the open turn's long command ──
  console.log("\n[5] a long command of the open turn")
  await c.eval(`window.__docket.open('run-export').then(() => true)`)
  await waitFor(c, `${pane('run-export')}?.querySelector('[data-slot=turn-line] [data-turn-words]')`, 60_000, 'the working line')
  const told = await waitFor(c, `/Running the export check over the corpus/.test(${pane('run-export')}.querySelector('[data-slot=turn-line] [data-turn-words]').textContent)`, 30_000, "the host's line on the working line")
  check("the working line says the host's line for the command", told, await c.eval<string>(`${pane('run-export')}.querySelector('[data-slot=turn-line] [data-turn-words]').textContent`))
  check('and the count its tool printed', await waitFor(c, `/^, \\d+ of 800$/.test(${pane('run-export')}.querySelector('[data-slot=turn-line] [data-slot=life-fact]')?.textContent ?? '')`, 15_000, "the working line's fact"))
  await picture(c, 'working-on-one-command')
  await c.eval(`${pane('run-export')}.querySelector('[data-slot=turn-line] button').click()`)
  check('its press opens that command\'s output', await waitFor(c, `(${consoleRows}).some((t) => /corpus\\/sheet\\d+\\.xlsx same/.test(t))`, 15_000, 'the export log'))
  await sleep(800)
  await picture(c, 'working-its-output')
  const spinners = await c.eval<number>(`${pane('run-export')}.querySelectorAll('[data-slot=spinner], .animate-spin').length`)
  results.spinnersOnAWorkingThread = spinners
  check('one mark of work per thread at most', spinners <= 1, `${spinners}`)

  // ── 6. a wait on a subagent ──
  console.log('\n[6] a wait on a subagent')
  await c.eval(`window.__docket.open('run-review').then(() => true)`)
  await waitFor(c, `${lineOf('run-review')}`, 60_000, "the thread's line")
  const reviewSaid = await c.eval<string>(`${lineOf('run-review')}.closest('[role=status]').getAttribute('aria-label')`)
  check('it names the subagent it waits on', /^Waiting on Read the mail fix as a reviewer/.test(reviewSaid), reviewSaid)
  await c.eval(`${lineOf('run-review')}.click()`)
  await sleep(1_500)
  // What is drawn where the panel's first row stands: the subagent's own row (a section kept mounted out of sight is not it).
  const first = await c.eval<string>(`(() => { const hide = [...document.querySelectorAll('button[aria-label="Hide panel"]')].find((b) => b.getBoundingClientRect().width > 0); if (!hide) return ''; const r = hide.getBoundingClientRect(); let el = document.elementFromPoint(r.left - 150, r.bottom + 40); for (let hops = 0; el && hops < 6 && (el.textContent ?? '').trim().length < 8; hops++) el = el.parentElement; return (el?.textContent ?? '').trim().slice(0, 80) })()`)
  check('its press opens the subagent, in Agents', /Read the mail fix as a reviewer/.test(first), first)
  await picture(c, 'waiting-on-a-subagent')

  // ── 7. calm ──
  await c.eval(`window.__docket.open('run-suite').then(() => true)`)
  await sleep(2_000)
  // Everything that moves without end in the waiting thread's own pane and panel (the rail's marks are other threads';
  // the output's own scrollbar fading once is the output's).
  const moving = await c.eval<string[]>(`(() => { const pane = ${pane('run-suite')}; return document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.target && a.effect.getComputedTiming().iterations === Infinity && (pane.contains(a.effect.target) || a.effect.target.closest('[data-slot=activity-section]'))).map((a) => { const t = a.effect.target; const timing = a.effect.getComputedTiming(); return (a.animationName || a.transitionProperty || 'animation') + ' x' + timing.iterations + ' ' + Math.round(Number(timing.duration)) + 'ms on ' + t.tagName + '[' + (t.getAttribute('data-slot') || '') + '] .' + String(t.className).slice(0, 80) + ' in [' + (t.parentElement?.closest('[data-slot]')?.getAttribute('data-slot') || '') + ']' }) })()`)
  results.movingOnAWaitingThread = moving
  check('nothing spins or pulses on a thread that waits', moving.length === 0, moving.join(', ') || 'no animation that repeats')
} catch (err) {
  failures++
  console.error(err)
  if (cdp) await picture(cdp, 'at-the-failure').catch(() => undefined)
  if (cdp) console.log(await cdp.eval<string>(`[...document.querySelectorAll('[data-session-drop] [role=status]')].map((e) => e.outerHTML.slice(0, 900)).join('\n---\n')`).catch((e) => String(e)))
} finally {
  console.log(`\nresults ${JSON.stringify(results)}`)
  await cleanup()
}
console.log(failures ? `\n${failures} FAILED` : '\nall passed')
process.exit(failures ? 1 : 0)
