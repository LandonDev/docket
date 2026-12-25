/**
 * A server beside a thread, end to end in one isolated windowed instance (docs/agents/servers.md "9. Terminals in
 * threads"): two throwaway sshds on loopback, the app's own Servers service, and real Claude threads whose turns are
 * scripted by a fake provider behind the loopback gateway, so every tool call, shell and screen is the real one.
 *
 *   A. A thread that used no server draws no pane. Its first `server_run` opens the pane beside it without the caret,
 *      its output comes as it is printed, and its exit code ends it.
 *   B. A step of the transcript names its server and command; the server's name brings that command into view.
 *   C. A shell that asks a question: he takes over in the middle, the agent's next key is refused, he answers, hands it
 *      back, and the agent is told and goes on in the same shell.
 *   D. A subagent has a shell of its own there, under its own name, and its servers stand on its row.
 *   E. He opens a server himself: by `@`, from the `+` menu, and by dropping one on the thread; selected words go into
 *      the message as a quote.
 *   F. After a reload, with the thread at rest, all of it can still be read.
 *   H. A server on Ask: the command waits on a card over the composer, with Away on too; Deny runs nothing, Allow once runs
 *      it, and the thread hears each.
 *   I. A master shows the server its batch thread works on, under that thread's name.
 *   G. A job's thread has the same server as a tab of its canvas, and One Docket seats a code thread's the same way.
 *
 * Run: flock /tmp/81f5459a-servers-check.lock bun scripts/e2e-servers-threads.ts [--shots <dir>]
 * after TEMP_CODE_PROFILE=1 electron-vite build. Its own userData, HOME, vault and ports; it ends its own pids alone.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { freePort, sleep } from './e2e-work-lib'
import { seedFakeAccount } from './journeys/lib/fakeProvider'
import { until, Window } from './journeys/lib/window'
import { schemeSource } from './lib/seedScheme'
import { startTestSshd } from './lib/testSshd'
import type { ServersState } from '../src/shared/contract-servers'

const { values } = parseArgs({ options: { shots: { type: 'string' }, keep: { type: 'boolean' } } })
const repo = resolve(import.meta.dirname, '..')
const root = mkdtempSync('/tmp/tc-srv-')
const shots = resolve(values.shots ?? join(root, 'shots'))
let failures = 0
const check = (name: string, ok: boolean, seen: unknown = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `: ${JSON.stringify(seen)}`}`)
  if (!ok) failures++
}

// ── the instance's folders, and what stands on the servers ──────────────
const home = join(root, 'home')
const data = join(root, 'data')
const shop = join(root, 'shop')
for (const dir of [home, data, shop, shots, join(root, 'tmp'), join(root, 'no-vm'), join(home, '.claude'), join(home, 'store'), join(home, 'work')]) mkdirSync(dir, { recursive: true })
const log = join(root, 'instance.log')
seedFakeAccount(join(data, 'aliax'))
const script = (name: string, body: string): void => {
  writeFileSync(join(shop, name), `#!/bin/bash\n${body}\n`)
  chmodSync(join(shop, name), 0o755)
}
script('deploy.sh', `for step in "Fetching release 214" "Checking its hash" "Stopping workers" "Unpacking 1,204 files" "Installing packages" "Running 3 migrations" "Building assets" "Warming the cache" "Starting workers" "Health check: 200 OK"; do printf '\\033[32m✓\\033[0m %s\\n' "$step"; sleep 0.7; done; echo "Release 214 is live"`)
script('check.sh', `echo "checking shop.conf"; echo "shop.conf:12: unknown directive \\"proxy_pas\\"" >&2; exit 1`)
script('restart.sh', `read -r -p "3 people are checking out. Restart now? [y/N] " a; if [ "$a" = y ]; then echo "Restarted"; else echo "Left running"; fi`)
writeFileSync(join(shop, 'shop.conf'), 'listen 8080;\nproxy_pas http://127.0.0.1:3000;\n')
writeFileSync(join(shop, 'error.log'), Array.from({ length: 5 }, (_, i) => `02:1${i} upstream timed out while reading from 127.0.0.1:3000`).join('\n') + '\n')

// ── the scripted turns ──────────────────────────────────────────────────
type Result = { tool_use_id?: string; content?: string | { text?: string }[] }
type Step = { tool: string; input: object | ((said: string) => object) } | { say: string }
const terminalIn = (said: string): string => [...said.matchAll(/terminal_[\w-]+/g)].at(-1)?.[0] ?? 'terminal_none'
const TURNS: Record<string, Step[]> = {
  fix: [
    { tool: 'server_list', input: {} },
    { tool: 'server_run', input: { on: ['web-1'], command: 'tail -n 5 error.log' } },
    { tool: 'server_run', input: { on: ['web-1'], command: './check.sh' } },
    { tool: 'server_run', input: { on: ['web-1'], command: './deploy.sh' } },
    { say: 'Release 214 is live on web-1. The log had five timeouts from before it, and `shop.conf` has a misspelt directive on line 12.' }
  ],
  ask: [
    { tool: 'server_terminal', input: { do: 'open', server: 'web-1', title: 'restart' } },
    { tool: 'server_terminal', input: (said) => ({ do: 'type', id: terminalIn(said), text: './restart.sh', keys: ['enter'] }) },
    { tool: 'server_terminal', input: (said) => ({ do: 'type', id: terminalIn(said), text: 'n', keys: ['enter'] }) },
    { say: 'You have the shell. I wait until you hand it back.' }
  ],
  back: [
    { tool: 'server_terminal', input: (said) => ({ do: 'type', id: terminalIn(said), text: 'tail -n 2 error.log', keys: ['enter'] }) },
    { say: 'The shop restarted, and the log is quiet since.' }
  ],
  both: [
    { tool: 'spawn_agent', input: { title: 'Read the logs', agentType: 'explorer', provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', task: 'SRV-PROOF:kid Read the logs on both servers.' } },
    { say: 'A subagent reads the logs on both servers.' }
  ],
  kid: [
    { tool: 'server_list', input: {} },
    { tool: 'server_terminal', input: { do: 'open', server: 'web-1', title: 'logs', text: 'tail -n 3 error.log', keys: ['enter'] } },
    { tool: 'server_run', input: { on: ['db-1'], command: 'uptime' } },
    { say: 'Both are quiet.' }
  ],
  no: [
    { tool: 'server_run', input: { on: ['web-1'], command: 'touch denied.txt' } },
    { say: 'It waits for your word.' }
  ],
  yes: [
    { tool: 'server_run', input: { on: ['web-1'], command: 'echo allowed > allowed.txt' } },
    { say: 'It waits for your word.' }
  ],
  batch: [
    { tool: 'server_list', input: {} },
    { tool: 'server_run', input: { on: ['db-1'], command: 'df -h .' } },
    { tool: 'server_terminal', input: { do: 'open', server: 'db-1', text: 'uptime', keys: ['enter'] } },
    { say: 'The disk has room.' }
  ],
  job: [
    { tool: 'server_list', input: {} },
    { tool: 'server_run', input: { on: ['web-1'], command: './deploy.sh' } },
    { say: 'The release is live.' }
  ]
}
/** a step is held until it is let go, so the window can be looked at between two */
const held = new Map<string, Promise<void>>()
const letGo = new Map<string, () => void>()
const hold = (tag: string, step: number): void => void held.set(`${tag}:${step}`, new Promise((r) => letGo.set(`${tag}:${step}`, r)))
const release = (tag: string, step: number): void => letGo.get(`${tag}:${step}`)?.()

const sse = (events: object[]): string => events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
let replies = 0
function message(model: string, step: { id: string; name: string; input: object } | { text: string }): Response {
  const tool = 'id' in step ? step : null
  return new Response(
    sse([
      { type: 'message_start', message: { id: `msg_srv_${++replies}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
      { type: 'content_block_start', index: 0, content_block: tool ? { type: 'tool_use', id: tool.id, name: tool.name, input: {} } : { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(tool.input) } : { type: 'text_delta', text: (step as { text: string }).text } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } },
      { type: 'message_stop' }
    ]),
    { headers: { 'content-type': 'text/event-stream' } }
  )
}
const provider = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  idleTimeout: 255,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname === '/api/oauth/profile') return Response.json({ account: { uuid: 'journey-practice', email: 'practice@example.test' }, organization: { uuid: 'journeys', name: 'Practice' } })
    if (pathname === '/api/oauth/usage') return Response.json({ limits: [] })
    if (pathname === '/v1/messages/count_tokens') return Response.json({ input_tokens: 10 })
    if (pathname !== '/v1/messages' || request.method !== 'POST') return Response.json({ error: 'no such endpoint' }, { status: 404 })
    const body = (await request.json()) as { model?: string; messages?: { role: string; content: string | (Result & { type: string; text?: string })[] }[]; tools?: { name: string }[] }
    const blocks = (body.messages ?? []).filter((m) => m.role === 'user').flatMap((m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content } as Result & { type: string; text?: string }] : m.content))
    const model = body.model ?? 'claude-haiku-5-5'
    // the newest order in the thread is the turn's
    const tag = blocks.flatMap((b) => (b.type === 'text' ? [...(b.text ?? '').matchAll(/SRV-PROOF:(\w+)/g)].map((m) => m[1]) : [])).at(-1)
    const turn = tag ? TURNS[tag] : undefined
    if (!tag || !turn || !body.tools?.length) return message(model, { text: 'Servers' })
    const done = blocks.filter((b) => b.tool_use_id?.startsWith(`toolu_${tag}_`))
    const n = done.length
    appendFileSync(join(root, 'provider.log'), `${tag}:${n}\n`)
    await held.get(`${tag}:${n}`)
    const step = turn[n]
    if (!step) return message(model, { text: 'Done.' })
    if ('say' in step) return message(model, { text: step.say })
    const said = blocks.map((b) => (typeof b.content === 'string' ? b.content : (b.content ?? []).map((p) => p.text ?? '').join('\n'))).join('\n')
    const name = body.tools.find((t) => t.name.endsWith(`__${step.tool}`))?.name ?? `mcp__${step.tool === 'spawn_agent' ? 'orchestrator' : 'app'}__${step.tool}`
    return message(model, { id: `toolu_${tag}_${n}`, name, input: typeof step.input === 'function' ? step.input(said) : step.input })
  }
})

// ── the instance ────────────────────────────────────────────────────────
const debug = await freePort()
const env: Record<string, string> = {
  PATH: ['/srv/agents/home/.local/bin', '/srv/agents/home/.bun/bin', process.env.PATH ?? '/usr/bin:/bin'].join(':'),
  LANG: process.env.LANG ?? 'C.UTF-8',
  HOME: home,
  TMPDIR: join(root, 'tmp'),
  WINVM_DIR: join(root, 'no-vm'),
  CLAUDE_CONFIG_DIR: join(home, '.claude'),
  CODEX_HOME: join(home, '.codex'),
  TEMP_CODE_USER_DATA: data,
  TEMP_CODE_HEADLESS: '0',
  TEMP_CODE_REMOTE_PORT: '0',
  TEMP_CODE_DEBUG_PORT: String(debug),
  TEMP_CODE_ALIAX_DATA_DIR: join(data, 'aliax'),
  TEMP_CODE_CLAIM_SHIM: '0',
  TEMP_CODE_WARM_HARNESS: '0',
  TEMP_CODE_FAKE_PROVIDERS: provider.url.origin,
  TEMP_CODE_LIFEOS_URL: 'http://127.0.0.1:0',
  TEMP_CODE_LIFEOS_MCP_URL: 'http://127.0.0.1:0/mcp',
  TEMP_CODE_WORK_ROOT: join(home, 'work'),
  TEMP_CODE_WORK_PORT: String(await freePort()),
  AGENT_CLI_CREDENTIAL_STORE: 'file',
  NODE_ENV: 'production',
  // lets this instance, which is no installed app, take the One Docket layout for its last part
  TEMP_CODE_ONE_DOCKET_PROOF: '1',
  SSH_AUTH_SOCK: join(root, 'agent.sock'),
  SHELL: '/bin/bash'
}
let proc: ChildProcess | null = null
const abort = new AbortController()
function ownPids(): number[] {
  return readdirSync('/proc').filter((e) => /^\d+$/.test(e)).map(Number).filter((pid) => {
    if (pid === process.pid) return false
    try {
      return readFileSync(`/proc/${pid}/environ`, 'utf8').includes(`${root}/`)
    } catch {
      return false
    }
  })
}
const web = await startTestSshd()
const db = await startTestSshd()
// each shell is a plain one that says which server it is on, and stands where Docket put it
for (const [name, at] of [['web-1', web], ['db-1', db]] as const) for (const file of ['.bashrc', '.profile']) writeFileSync(join(at.home, file), `PS1='\\[\\e[32m\\]\\u@${name}\\[\\e[0m\\]:\\[\\e[34m\\]\\w\\[\\e[0m\\]$ '\n`)
// a machine with no keychain keeps no key: the instance signs in by an agent of its own, which holds both
const keys = spawn('ssh-agent', ['-D', '-a', env.SSH_AUTH_SOCK], { stdio: 'ignore' })
await until('the key agent', 5_000, () => existsSync(env.SSH_AUTH_SOCK))
for (const at of [web, db]) execFileSync('ssh-add', ['-q', at.userKeyFile], { env: { ...process.env, SSH_AUTH_SOCK: env.SSH_AUTH_SOCK }, stdio: 'ignore' })
async function stop(): Promise<void> {
  if (proc?.pid) try { process.kill(-proc.pid, 'SIGTERM') } catch { /* gone */ }
  for (let i = 0; i < 20 && ownPids().length; i++) await sleep(250)
  for (const pid of ownPids()) try { process.kill(pid, 'SIGKILL') } catch { /* gone */ }
  provider.stop(true)
  keys.kill()
  await web.stop()
  await db.stop()
}

async function main(): Promise<void> {
  const bin = join(repo, 'node_modules', '.bin', 'electron')
  proc = spawn('xvfb-run', ['-a', '-s', '-screen 0 1440x900x24 -nolisten tcp', 'dbus-run-session', '--', bin, '.'], { cwd: repo, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  proc.stdout?.on('data', (b: Buffer) => appendFileSync(log, b))
  proc.stderr?.on('data', (b: Buffer) => appendFileSync(log, b))
  proc.once('exit', (code, signal) => abort.abort(new Error(`the instance ended early (${signal ?? code}); see ${log}`)))
  const page = await Window.attach(debug, abort.signal, undefined, 1440, 900, 180_000)
  const wait = (label: string, ms: number, test: () => unknown | Promise<unknown>): Promise<void> => until(label, ms, test, abort.signal)
  const rpc = async <T>(method: string, params: object = {}): Promise<T> => {
    const r = await page.eval<{ ok: boolean; value?: T; error?: string }>(`(async () => {
      try { return { ok: true, value: await window.__docket.registry.primary().request(${JSON.stringify(method)}, ${JSON.stringify(params)}) } }
      catch (e) { return { ok: false, error: String(e?.message ?? e) } }
    })()`)
    if (!r.ok) throw new Error(`${method}: ${r.error}`)
    return r.value as T
  }
  const ready = async (): Promise<void> => {
    await wait('the window to reach its host', 120_000, () => page.eval<boolean>('!!window.__docket?.registry?.primary()?.connected').catch(() => false))
    await sleep(1_500)
    const skip = await page.centre('[role="dialog"] button', 'Skip')
    if (skip) await page.click(skip)
  }
  const shot = async (name: string): Promise<void> => {
    await sleep(500)
    const { data: png } = (await page.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: await page.eval<number>('innerWidth'), height: await page.eval<number>('innerHeight'), scale: 1.5 } })) as { data: string }
    writeFileSync(join(shots, `${name}.png`), Buffer.from(png, 'base64'))
    console.log(`      picture ${name}`)
  }
  const has = (text: string, within = 'body'): Promise<boolean> => page.eval<boolean>(`[...document.querySelectorAll(${JSON.stringify(within)})].some((e) => e.checkVisibility() && e.textContent.includes(${JSON.stringify(text)}))`)
  const pane = (): Promise<boolean> => page.eval<boolean>('[...document.querySelectorAll("[data-server-pane]")].some((e) => e.checkVisibility())')
  /** what the pane's terminal shows, from xterm's own rows */
  const screen = (): Promise<string> => page.eval<string>('[...document.querySelectorAll(".docket-terminal .xterm-rows > div")].filter((e) => e.checkVisibility()).map((e) => e.textContent.trimEnd()).join("\\n")')
  const open = (id: string): Promise<unknown> => page.eval(`window.__app.openSession(${JSON.stringify(id)})`)
  const send = (id: string, text: string): Promise<unknown> => rpc('session.send', { sessionId: id, text })
  const state = (): Promise<ServersState> => rpc<ServersState>('servers.state', {})
  const resting = (id: string) => () => page.eval<boolean>(`['idle', 'done'].includes(window.__docket.sessionStore.metaOf(${JSON.stringify(id)})?.status)`)
  /** xterm draws on a canvas: its words are the service's own copy of the screen */
  const text = async (terminalId: string): Promise<string> => (await rpc<{ text: string }>('servers.terminal.text', { terminalId, lines: 200 })).text
  /** the same with no line ends: a narrow shell folds a line where it must */
  const flat = async (terminalId: string): Promise<string> => (await text(terminalId)).replaceAll('\n', '')

  await ready()
  await rpc('work.set', { enabled: true })
  const code = await rpc<{ id: string }>('workspace.create', { path: join(home, 'store'), name: 'Store' })
  await rpc('servers.service.restart').catch((e: unknown) => console.log(`      service: ${String(e)}`))
  await wait('the Servers service', 60_000, async () => (await state()).service.state === 'ready')

  const group = await rpc<{ id: string }>('servers.group.save', { name: 'Shop' })
  const add = async (name: string, at: typeof web): Promise<string> => {
    const row = await rpc<{ id: string }>('servers.save', { patch: { name, host: at.host, port: at.port, user: at.user, auth: { by: 'password' }, groupId: group.id, startIn: shop } })
    const test = await rpc<unknown>('servers.test', { id: row.id }).catch((e: unknown) => String(e))
    console.log(`      ${name}: ${JSON.stringify(test).slice(0, 200)}`)
    return row.id
  }
  const webId = await add('web-1', web)
  await add('db-1', db)
  await rpc('servers.access.set', { of: { at: 'group', id: group.id }, access: 'free' })

  const thread = (title: string, extra: object = {}): Promise<{ id: string }> => rpc('session.create', { workspaceId: code.id, title, provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', permission: 'auto', threadType: 'chat', ...extra })

  /** One part's failure is told and the next is still walked: a run waits long for its turn on the box. */
  const part = async (title: string, walk: () => Promise<void>): Promise<void> => {
    console.log(`\n${title}`)
    await walk().catch(async (err: unknown) => {
      if (abort.signal.aborted) throw err
      failures++
      console.log(`FAIL  ${err instanceof Error ? err.stack : String(err)}`)
      await shot(`failed-${title[1].toLowerCase()}`).catch(() => {})
      for (const go of letGo.values()) go()
    })
  }
  const fix = (await thread('Put release 214 live')).id
  await part('[A] the first use of a server opens it beside the thread', async () => {
    await open(fix)
    hold('fix', 0)
    await send(fix, 'Put release 214 live on web-1 and see why it was slow. SRV-PROOF:fix')
    await sleep(2_500)
    check('a thread that used no server has no pane', !(await pane()))
    await page.clickOn('[data-composer] [contenteditable="true"], [data-composer] textarea')
    await page.typeKeys('and tell me')
    const caret = (): Promise<string> => page.eval<string>('document.activeElement?.closest("[data-composer]") ? "composer" : document.activeElement?.tagName ?? ""')
    hold('fix', 3)
    release('fix', 0)
    await wait('the pane', 90_000, pane)
    check('it opens by itself and leaves the caret in the message', (await caret()) === 'composer', await caret())
    await wait('two commands ended', 30_000, async () => (await state()).runs.filter((r) => r.endedAt !== null).length === 2)
    release('fix', 3)
    await wait('the release to begin', 30_000, async () => (await state()).runs.some((r) => r.command === './deploy.sh' && r.bytes > 100))
    await shot('a1-watching')
    check('a console that fits has no scrollbar', await page.eval<boolean>('[...document.querySelectorAll("[data-server-pane] .scrollbar.vertical")].every((b) => b.classList.contains("invisible"))'))
    await wait('the thread to rest', 60_000, resting(fix))
    const runs = (await state()).runs
    check('each command stands with its exit code', JSON.stringify(runs.map((r) => [r.command, r.exit])) === JSON.stringify([['tail -n 5 error.log', 0], ['./check.sh', 1], ['./deploy.sh', 0]]), runs.map((r) => [r.command, r.exit]))
    await shot('a2-done')
  })
  await part('[B] a step of the transcript opens its place', async () => {
    const line = await page.centre('button', 'Ran 3 commands on web-1')
    check('the group says how many commands, and where', !!line, await page.eval<string[]>('[...document.querySelectorAll("[data-block] button, button[aria-expanded]")].map((b) => b.textContent.trim()).filter(Boolean).slice(0, 30)'))
    if (line) await page.click(line)
    await wait('the steps', 10_000, () => has('./check.sh', '[data-block]'))
    await page.resize(1440, 420)
    await sleep(600)
    await page.clickOn('[data-block] button', 'Open web-1 here')
    await sleep(800)
    await shot('b1-step')
    await page.resize(1440, 900)
  })
  await part('[C] take over, and hand back', async () => {
    hold('ask', 2)
    await send(fix, 'Restart the shop. SRV-PROOF:ask')
    await wait('the question', 60_000, async () => {
      const t = (await state()).terminals.at(-1)
      return t && (await text(t.id)).includes('Restart now?')
    })
    const shell = (await state()).terminals.at(-1)!
    // he had pressed a step, so the pane stays where he looked; the new terminal is a tab
    await wait('its tab', 10_000, () => page.centre('[data-server-pane] [role="tab"]', 'restart'))
    await page.clickOn('[data-server-pane] [role="tab"]', 'restart')
    await wait('Take over', 10_000, () => page.centre('button', 'Take over'))
    await shot('c1-agent-types')
    await page.clickOn('button', 'Take over')
    await wait('his keyboard', 10_000, async () => (await state()).terminals.find((t) => t.id === shell.id)?.driver?.who === 'owner')
    release('ask', 2)
    await wait('the thread to rest', 60_000, resting(fix))
    check('the agent’s next key was refused while he types', !(await text(shell.id)).includes('Left running'), await text(shell.id))
    await page.clickOn('.docket-terminal-host')
    await page.typeKeys('y\n')
    await wait('his answer', 10_000, async () => (await text(shell.id)).includes('Restarted'))
    await shot('c2-he-types')
    await page.clickOn('button', 'Hand back')
    await wait('the agent to have it', 10_000, async () => (await state()).terminals.find((t) => t.id === shell.id)?.driver?.who !== 'owner')
    await sleep(1_500)
    await wait('the thread to rest', 60_000, resting(fix))
    await send(fix, 'Look at the log. SRV-PROOF:back')
    await wait('the agent in the same shell', 60_000, async () => (await flat(shell.id)).includes('tail -n 2 error.log'))
    check('it is the same shell', (await state()).terminals.length === 1)
    await wait('the thread to rest', 60_000, resting(fix))
    await shot('c3-handed-back')
  })
  await part('[D] a subagent has its own shell', async () => {
    await send(fix, 'Read the logs on both. SRV-PROOF:both')
    await wait('its shell', 120_000, async () => (await state()).terminals.length === 2 && (await state()).runs.some((r) => r.command === 'uptime' && r.endedAt !== null))
    await wait('the thread to rest', 90_000, resting(fix))
    await sleep(1_500)
    await page.clickOn('[data-server-pane] [role="tab"]', 'web-1')
    await sleep(500)
    check('its shell stands under its name', !!(await page.centre('[data-server-pane] [role="tab"]', 'Read the logs')))
    check('the second server has a tab', !!(await page.centre('[data-server-pane] [role="tab"]', 'db-1')))
    await page.clickOn('[data-server-pane] [role="tab"]', 'Read the logs')
    // a row of several steps opens to each; one alone is the subagent's own row
    const group = await page.eval<{ x: number; y: number } | null>(`(() => { const e = [...document.querySelectorAll('[data-block] button, button[aria-expanded="false"]')].filter((e) => e.checkVisibility() && /spawned/i.test(e.textContent)).at(-1); const r = e?.getBoundingClientRect(); return r ? { x: r.x + 40, y: r.y + r.height / 2 } : null })()`)
    if (group && !(await page.centre('button', 'Open db-1 here'))) await page.click(group)
    await sleep(800)
    check('the subagent’s row names its servers', !!(await page.centre('button', 'Open db-1 here')))
    await shot('d1-subagent')
  })
  await part('[E] he opens one himself, and quotes it', async () => {
    await page.clickOn('[data-server-pane] [role="tab"]', 'restart')
    await sleep(500)
    const box = await page.eval<{ x: number; y: number; width: number }>('(() => { const r = [...document.querySelectorAll("[data-server-pane] .xterm-screen")].find((e) => e.checkVisibility()).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width }; })()')
    await page.drag({ x: box.x + 2, y: box.y + 26 }, { x: box.x + Math.min(box.width - 10, 460), y: box.y + 60 })
    await sleep(500)
    await shot('e1-selected')
    const ask = await page.centre('[data-canvas-selection-bar] button')
    check('a selection offers the message', !!ask)
    if (ask) await page.click(ask)
    await sleep(500)
    check('the words are in the message as a quote', await has('web-1:', '[data-composer]'))
    await shot('e2-quote')
    const other = (await thread('Look at the database')).id
    await open(other)
    await sleep(1_500)
    await page.clickOn('[data-composer] [contenteditable="true"], [data-composer] textarea')
    await page.typeKeys('Is @db')
    await wait('the servers in the list', 10_000, () => page.centre('[data-mention="server"]'))
    await shot('e3-mention')
    await page.key('Enter')
    await wait('the pane', 20_000, pane)
    await wait('a shell of his', 20_000, async () => (await state()).terminals.some((t) => t.sessionId === other && t.openedBy.who === 'owner'))
    await sleep(800)
    await shot('e4-opened')
    await sleep(700)
    check('the caret stays in the message he is writing', (await page.eval<string>('document.activeElement?.closest("[data-composer]") ? "composer" : document.activeElement?.className ?? ""')) === 'composer', await page.eval('document.activeElement?.outerHTML.slice(0, 200)'))
    await page.clickOn('[data-composer] button[aria-label="Add"], [data-composer] button[aria-label="Add to the message"], [data-composer] [data-add-menu]').catch(() => {})
    await sleep(500)
    const row = await page.centre('[role="menuitem"]', 'Open a server')
    check('the + menu has his servers', !!row, await page.eval<string[]>('[...document.querySelectorAll("[data-composer] button")].map((b) => b.getAttribute("aria-label") ?? b.textContent.trim())'))
    if (row) {
      await page.hover(row)
      await page.click(row)
      await sleep(600)
      await shot('e5-menu')
      await page.dismissPopups()
    }
    await page.eval(`(() => { const row = [...document.querySelectorAll('[data-composer]')].find((e) => e.checkVisibility()); const data = new DataTransfer(); data.setData('application/x-docket-server', ${JSON.stringify(webId)}); window.__drag = data; row.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data })); })()`)
    await sleep(400)
    await shot('e6-drop')
    await page.eval(`[...document.querySelectorAll('[data-composer]')].find((e) => e.checkVisibility()).dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__drag }))`)
    await wait('the dropped server', 20_000, () => page.centre('[data-server-pane] [role="tab"]', 'web-1'))
    check('a server dropped on the thread opens beside it', true)
  })
  await part('[F] the record after a reload', async () => {
    await page.eval(schemeSource({ code: 'light', work: 'light' }))
    await page.reload()
    await ready()
    await open(fix)
    await wait('the pane', 30_000, pane)
    await page.clickOn('[data-server-pane] [role="tab"]', 'web-1')
    await page.clickOn('[data-server-pane] [role="tab"]', 'Commands')
    await sleep(1_500)
    await shot('f1-light')
    await page.clickOn('[data-server-pane] button', 'Files')
    await wait('its files', 20_000, () => has('shop.conf', '[data-server-pane]'))
    await shot('f3-files')
    await page.clickOn('[data-server-pane] button', 'Files')
    await sleep(500)
    await page.resize(760, 900)
    await sleep(800)
    await shot('f2-narrow')
    await page.resize(1440, 900)
  })
  await part('[H] a server on Ask, and Away', async () => {
    await rpc('servers.access.set', { of: { at: 'server', id: webId }, access: 'ask' })
    const waits = async (): Promise<ServersState['waits']> => (await state()).waits
    await send(fix, 'Clean up. SRV-PROOF:no')
    await wait('the ask', 60_000, async () => (await waits()).length === 1)
    await wait('its card', 20_000, () => page.centre('[data-server-waits] button', 'Deny'))
    check('the card says exactly what would run, and where', (await has('touch denied.txt', '[data-server-waits]')) && (await has('web-1', '[data-server-waits]')))
    await shot('h1-asks')
    await page.clickOn('[data-server-waits] button', 'Deny')
    await wait('no ask', 10_000, async () => (await waits()).length === 0)
    await wait('the thread to rest', 60_000, resting(fix))
    check('a no runs nothing', !existsSync(join(shop, 'denied.txt')))
    await rpc('away.set', { enabled: true })
    await sleep(1_000)
    await send(fix, 'Write the note. SRV-PROOF:yes')
    await wait('the ask', 60_000, async () => (await waits()).length === 1)
    await sleep(4_000)
    check('under Away it still waits for him', (await waits()).length === 1 && !existsSync(join(shop, 'allowed.txt')))
    await shot('h2-away')
    await page.clickOn('[data-server-waits] button', 'Allow once')
    await wait('the command he allowed', 20_000, () => existsSync(join(shop, 'allowed.txt')))
    await sleep(1_500)
    await wait('the thread to rest', 60_000, resting(fix))
    check('the thread heard it ran', await page.eval<boolean>(`document.body.textContent.includes('It waits for your word.')`))
    await shot('h3-allowed')
    await rpc('away.set', { enabled: false })
    await rpc('servers.access.set', { of: { at: 'server', id: webId }, access: 'free' })
  })
  await part('[I] a master shows its batch threads’ servers', async () => {
    const master = (await thread('Ship the shop', { threadType: 'master' })).id
    const child = (await thread('Check the disks', { masterId: master })).id
    await send(child, 'Check the disk of db-1. SRV-PROOF:batch')
    await wait('its shell', 90_000, async () => (await state()).terminals.some((t) => t.sessionId === child))
    await wait('the thread to rest', 60_000, resting(child))
    await open(master)
    await wait('the pane beside the master', 20_000, pane)
    check('the server has its tab there', !!(await page.centre('[data-server-pane] [role="tab"]', 'db-1')))
    await sleep(1_000)
    check('its shell stands under the batch thread’s name', !!(await page.centre('[data-server-pane] [role="tab"]', 'Check the disks')))
    await shot('i1-master')
  })
  await part('[G] a job’s thread, and One Docket', async () => {
    const job = await rpc<{ id: string }>('workspace.create', { kind: 'work', name: 'Shop launch' })
    const jobThread = (await thread('Put the launch live', { workspaceId: job.id, scope: 'work' })).id
    await open(jobThread)
    await send(jobThread, 'Put the launch live. SRV-PROOF:job')
    await wait('its command', 90_000, async () => (await state()).runs.some((r) => r.sessionId === jobThread && r.bytes > 100))
    await sleep(1_000)
    await shot('g1-job')
    await wait('the thread to rest', 60_000, resting(jobThread))
    await page.eval(`localStorage.setItem('docket.oneDocket.enabled.v2', 'true'); localStorage.removeItem('docket.layout.launch')`)
    await page.reload()
    await ready()
    await sleep(2_000)
    check('the window is One Docket', await has('Overview', 'button, a, [role="tab"]'))
    // no facade here: the thread is opened as he opens it, by its row
    for (const name of ['Store', 'Put release 214 live']) {
      const at = await page.eval<{ x: number; y: number } | null>(`(() => {
        const e = [...document.querySelectorAll('button, a, [role="tab"], [role="option"], [role="treeitem"]')].find((e) => e.checkVisibility() && (e.getAttribute('aria-label') ?? e.textContent).trim().startsWith(${JSON.stringify(name)}));
        const r = e?.getBoundingClientRect(); return r ? { x: r.x + Math.min(r.width / 2, 60), y: r.y + r.height / 2 } : null })()`)
      if (at) await page.click(at)
      else console.log(`      no ${name} to press`)
      await sleep(2_000)
    }
    check('One Docket seats it the same way', await pane())
    await shot('g2-one-docket')
  })
}

try {
  await main()
} catch (err) {
  failures++
  console.log(`FAIL  ${err instanceof Error ? err.stack : String(err)}`)
} finally {
  await stop()
  console.log(`\n${failures ? `${failures} failed` : 'all passed'}; pictures in ${shots}; log ${log}`)
  if (!values.keep && !failures && !shots.startsWith(root)) rmSync(root, { recursive: true, force: true })
}
process.exit(failures ? 1 : 0)
