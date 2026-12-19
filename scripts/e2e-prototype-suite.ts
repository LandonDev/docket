/**
 * The prototyping suite, end to end (docs/agents/prototype-threads.md): an
 * isolated WINDOWED instance of the BUILT tree (xvfb on Linux, fresh
 * userData, its own vault in key-file mode with one fake account), a real
 * Claude CLI under it, and a fake Anthropic that plays the model's part by
 * script. Everything the script's model asks for is done for real: the CLI
 * runs the scratch repo's preview command, and calls the app's own
 * `pin_look`.
 *
 *   1. A scratch project gets a design system: read off the repo
 *      (`workspace.detectDesignSystem`), corrected, saved. The prototype
 *      thread's first request to the model carries it.
 *   2. The thread starts the preview server and pins three looks, each with
 *      a picture and a live address. The window shows them.
 *   3. A press puts a look on the stage: its page runs in the fenced frame
 *      at the desktop size, then the phone size, then in the dark theme
 *      without a reload. Inside the guest: no bridge, its own port answers,
 *      the app's own server and the web do not.
 *   4. He writes a note on the look and one on a point of it, and sends
 *      them: one message of his reaches the thread, each look named. The
 *      thread answers with a second round, which leads the board; the
 *      first round folds.
 *   5. Compare sets two looks side by side, live. Build this there starts
 *      an implementation thread whose first message carries the look, his
 *      note and the design system's line.
 *   6. The Prototypes place lists the thread and its looks; Build this
 *      there starts a second build.
 *   7. The preview server is killed: the look falls back to its picture
 *      and says so.
 *
 * Nothing here touches the installed app, the box's service, its data, the
 * real vault, a phone or a real provider.
 *
 * Run: bun scripts/e2e-prototype-suite.ts     (build first: electron-vite build)
 * Report and pictures: /tmp/tc-prototype-suite/
 */
import './lib/asOwner'
import { randomBytes } from 'node:crypto'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { join } from 'node:path'
import { chromiumEncrypt, deriveChromiumKey } from 'aliax-core/vault'
import { PNG } from 'pngjs'
import type { DesignSystem } from '../src/shared/designSystem'
import type { ThreadLooks } from '../src/shared/looks'
import { Cdp, REPO, attach, prepareEnv, sh, sleep, type Target } from './lib/packagedApp'

prepareEnv()
const OUT = '/tmp/tc-prototype-suite'
const NET_LOG = '/tmp/tc-prototype-suite-netlog.json'
/** The names the DNS checks ask for: under .test, which no resolver answers, with a mark of this run. */
const DNS_MARK = randomBytes(4).toString('hex')
const dnsName = (way: string): string => `${way}-${DNS_MARK}.dnsprobe.test`
const ACCOUNT = 'fake@example.com'
const MARK = 'PROTO-SUITE-MARK'

if (!existsSync(join(REPO, 'out', 'main', 'index.js'))) {
  console.error('out/main is missing: run electron-vite build first')
  process.exit(2)
}
rmSync(OUT, { recursive: true, force: true })
rmSync(NET_LOG, { force: true })
mkdirSync(OUT, { recursive: true })

/** Thrown to end a run after the fence checks (C4_FENCE_ONLY=1), for a quick pass over the fence alone. */
class FenceOnly extends Error {}
let failures = 0
const check = (name: string, ok: boolean, detail = ''): boolean => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
  return ok
}
const log = (m: string): void => console.log(`      ${m}`)
const freePort = (): Promise<number> =>
  new Promise((ok) => {
    const s = createNetServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number }
      s.close(() => ok(port))
    })
  })
const until = async (label: string, ms: number, test: () => Promise<boolean> | boolean): Promise<boolean> => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await Promise.resolve(test()).catch(() => false)) return true
    await sleep(250)
  }
  log(`timed out: ${label}`)
  return false
}

// ── the scratch repo: a small kit, and looks built from it ───────────────────
const scratch = join(OUT, 'shop')
const LOOK_PORT = await freePort()
const KIT_CSS = `:root { color-scheme: light dark; --ground: #f6f6f4; --ink: #17181b; --panel: #fff; --line: #d9d9d4; --accent: #2f6fed; }
@media (prefers-color-scheme: dark) { :root { --ground: #17181b; --ink: #e8e8e6; --panel: #1f2125; --line: #2c2f35; --accent: #5b9dff; } }
* { box-sizing: border-box; } body { margin: 0; font: 14px/22px system-ui, sans-serif; background: var(--ground); color: var(--ink); }
.kit-bar { display: flex; align-items: center; gap: 12px; padding: 12px 24px; border-bottom: 1px solid var(--line); }
.kit-button { height: 32px; padding: 0 12px; border: 0; border-radius: 8px; background: var(--accent); color: #fff; font: inherit; }
.kit-card { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 16px; }
.kit-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; padding: 24px; }
.kit-list { display: flex; flex-direction: column; gap: 8px; padding: 24px; }
@media (max-width: 600px) { .kit-grid { grid-template-columns: 1fr; padding: 12px; } .kit-list { padding: 12px; } }
#facts { margin-left: auto; font-variant-numeric: tabular-nums; opacity: 0.7; }`
const lookPage = (title: string, body: string): string => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><link rel="stylesheet" href="kit.css"></head>
<body><header class="kit-bar"><strong>${title}</strong><button class="kit-button" id="save">Save plan</button><span id="facts"></span></header>
${body}
<div style="height: 1600px"></div>
<script>window.__loadedAt = Date.now(); const say = () => { document.getElementById('facts').textContent = innerWidth + '×' + innerHeight + ' ' + (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); }; say(); addEventListener('resize', say); matchMedia('(prefers-color-scheme: dark)').addEventListener('change', say);</script></body></html>`
const cards = (n: number): string => `<main class="kit-grid">${Array.from({ length: n }, (_, i) => `<section class="kit-card"><h3>Plan ${i + 1}</h3><p>What this plan holds.</p></section>`).join('')}</main>`
const rows = (n: number): string => `<main class="kit-list">${Array.from({ length: n }, (_, i) => `<section class="kit-card">Plan ${i + 1}: what this plan holds.</section>`).join('')}</main>`
const LOOKS = [
  { file: 'cards.html', title: 'Three cards', note: 'The plans side by side as three cards', body: cards(3), round: 1 },
  { file: 'list.html', title: 'One list', note: 'The plans as one list, the cheapest first', body: rows(4), round: 1 },
  { file: 'wide.html', title: 'Six cards', note: 'Every add-on a card of its own', body: cards(6), round: 1 },
  { file: 'cards2.html', title: 'Three cards, tighter', note: 'The cards with his note taken: Save sits with the title', body: cards(3), round: 2 },
  { file: 'list2.html', title: 'One list, grouped', note: 'The list in two groups', body: rows(6), round: 2 }
]
/** A small picture of a look: bands of its own colour, so each differs. */
function picture(seed: number): Buffer {
  const png = new PNG({ width: 640, height: 400 })
  for (let y = 0; y < 400; y++) {
    for (let x = 0; x < 640; x++) {
      const i = (y * 640 + x) * 4
      const band = Math.floor(y / 40) % 2 === 0
      png.data[i] = band ? 31 + seed * 40 : 23
      png.data[i + 1] = band ? 33 + seed * 20 : 24
      png.data[i + 2] = band ? 37 : 27 + seed * 30
      png.data[i + 3] = 255
    }
  }
  return PNG.sync.write(png)
}
mkdirSync(join(scratch, 'looks'), { recursive: true })
mkdirSync(join(scratch, 'docs'), { recursive: true })
mkdirSync(join(scratch, 'shots'), { recursive: true })
writeFileSync(join(scratch, 'package.json'), JSON.stringify({ name: 'shop', private: true, scripts: { dev: `python3 -m http.server ${LOOK_PORT} --bind 127.0.0.1 --directory looks` } }, null, 2))
writeFileSync(join(scratch, 'docs', 'DESIGN.md'), '# Scratch Kit\n\nBuild every page from looks/kit.css: `kit-bar`, `kit-button`, `kit-card`, `kit-grid`, `kit-list`. No colour outside its tokens.\n')
writeFileSync(join(scratch, 'looks', 'kit.css'), KIT_CSS)
// A shared worker of the look's own: what it can reach is asked of it (a worker's socket passes no request hook).
writeFileSync(
  join(scratch, 'looks', 'shared.js'),
  `onconnect = (event) => { const port = event.ports[0]; port.onmessage = async (message) => { const { fetchUrl, socketUrl } = message.data; const got = await fetch(fetchUrl, { mode: 'no-cors' }).then(() => 'reached', () => 'blocked'); const sock = await new Promise((ok) => { try { const s = new WebSocket(socketUrl); s.onopen = () => ok('reached'); s.onerror = () => ok('blocked'); } catch { ok('blocked'); } }); port.postMessage({ got, sock }); }; };`
)
// A page of nothing but ways to ask the resolver for a name, as the parser reads them.
writeFileSync(
  join(scratch, 'looks', 'hints.html'),
  `<!doctype html><html><head><meta http-equiv="x-dns-prefetch-control" content="on"><link rel="dns-prefetch" href="//${dnsName('page-link')}"><link rel="preconnect" href="http://${dnsName('page-preconnect')}"></head><body><a href="http://${dnsName('page-anchor')}/">a</a></body></html>`
)
LOOKS.forEach((look, i) => {
  writeFileSync(join(scratch, 'looks', look.file), lookPage(look.title, look.body))
  writeFileSync(join(scratch, 'shots', look.file.replace('.html', '.png')), picture(i))
})
await sh(['git', '-C', scratch, 'init', '-q'], { quiet: true })
await sh(['git', '-C', scratch, 'add', '.'], { quiet: true })
await sh(['git', '-C', scratch, '-c', 'user.email=x@y', '-c', 'user.name=x', 'commit', '-q', '-m', 'init'], { quiet: true })

// ── the fake Anthropic: the model's part, by script ──────────────────────────
type Block = { type: 'text'; text: string } | { type: 'tool_use'; name: string; input: unknown }
const seen: { proto: string[]; build: string[]; other: number } = { proto: [], build: [], other: 0 }
const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((ok) => {
    let text = ''
    req.on('data', (c) => (text += c))
    req.on('end', () => ok(text))
  })
function answer(res: ServerResponse, model: string, blocks: Block[]): void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  const send = (event: string, data: unknown): void => void res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  send('message_start', { type: 'message_start', message: { id: `msg_${randomBytes(6).toString('hex')}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 12, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1 } } })
  blocks.forEach((block, index) => {
    if (block.type === 'text') {
      send('content_block_start', { type: 'content_block_start', index, content_block: { type: 'text', text: '' } })
      send('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text: block.text } })
    } else {
      send('content_block_start', { type: 'content_block_start', index, content_block: { type: 'tool_use', id: `toolu_${randomBytes(8).toString('hex')}`, name: block.name, input: {} } })
      send('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } })
    }
    send('content_block_stop', { type: 'content_block_stop', index })
  })
  send('message_delta', { type: 'message_delta', delta: { stop_reason: blocks.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } })
  send('message_stop', { type: 'message_stop' })
  res.end()
}
const pin = (tool: string, look: (typeof LOOKS)[number]): Block => ({
  type: 'tool_use',
  name: tool,
  input: { title: look.title, note: look.note, picture: join(scratch, 'shots', look.file.replace('.html', '.png')), url: `http://localhost:${LOOK_PORT}/${look.file}`, branch: 'proto/plans', ...(look.round > 1 ? { round: look.round } : {}) }
})
/** What the script's model says next in the prototype thread, from how far the conversation has come. */
function protoTurn(text: string, tools: string[]): Block[] {
  const bash = tools.find((name) => name === 'Bash')
  const pinLook = tools.find((name) => /(^|__)pin_look$/.test(name))
  if (!bash || !pinLook) return [{ type: 'text', text: `Cannot prototype: the tools are missing (Bash ${!!bash}, pin_look ${!!pinLook}).` }]
  const results = (text.match(/"type":"tool_result"/g) ?? []).length
  const noted = /Notes? on (the looks|look)/.test(text)
  if (results === 0) return [{ type: 'tool_use', name: bash, input: { command: 'npm run dev', description: 'Start the preview server', run_in_background: true } }]
  if (results === 1) return LOOKS.filter((look) => look.round === 1).map((look) => pin(pinLook, look))
  if (results === 4 && noted) return LOOKS.filter((look) => look.round === 2).map((look) => pin(pinLook, look))
  if (results >= 6) return [{ type: 'text', text: 'Round 2 is pinned: two looks that take your notes. I would pick Three cards, tighter.' }]
  return [{ type: 'text', text: 'Three looks are pinned, each built from the Scratch Kit. They differ in how many plans show at once. I would pick Three cards.' }]
}
const provider = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x')
  const json = (status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  if (url.pathname === '/v1/messages' && req.method === 'POST') {
    const text = await readBody(req)
    const body = JSON.parse(text || '{}') as { model?: string; tools?: { name: string }[] }
    const model = body.model ?? 'claude-haiku-5-5'
    const tools = (body.tools ?? []).map((tool) => tool.name)
    if (text.includes(MARK) && text.includes('PROTOTYPE thread') && tools.length) {
      seen.proto.push(text)
      return answer(res, model, protoTurn(text, tools))
    }
    if (text.includes('Build the look he picked') && tools.length) {
      seen.build.push(text)
      return answer(res, model, [{ type: 'text', text: 'Read the look. Building it on the project branch.' }])
    }
    seen.other++
    return answer(res, model, [{ type: 'text', text: 'ok' }])
  }
  if (url.pathname === '/v1/messages/count_tokens') return json(200, { input_tokens: 12 })
  if (url.pathname === '/api/oauth/profile') return json(200, { account: { uuid: 'u-fake', email: ACCOUNT }, organization: { uuid: 'org-fake', name: 'Fake' } })
  if (url.pathname === '/api/oauth/usage') return json(200, { five_hour: { utilization: 10, resets_at: new Date(Date.now() + 3_600_000).toISOString() }, seven_day: { utilization: 20, resets_at: new Date(Date.now() + 86_400_000).toISOString() } })
  json(404, { error: 'not here' })
})
provider.keepAliveTimeout = 120_000
await new Promise<void>((ok) => provider.listen(0, '127.0.0.1', ok))
const providerPort = (provider.address() as { port: number }).port

// ── the instance: windowed, isolated ─────────────────────────────────────────
const data = join(OUT, 'data')
const logFile = join(OUT, 'instance.log')
const debugPort = await freePort()
function seedVault(dir: string): void {
  mkdirSync(join(dir, 'secrets'), { recursive: true, mode: 0o700 })
  const password = randomBytes(32).toString('hex')
  writeFileSync(join(dir, 'vault.key'), `${password}\n`, { mode: 0o600 })
  writeFileSync(join(dir, 'profiles.json'), JSON.stringify({ 'claude-code': [{ name: ACCOUNT, accountId: 'u-fake', email: ACCOUNT, color: '#5b8def', createdAt: Date.now() }] }, null, 2))
  const blob = JSON.stringify({ keychain: JSON.stringify({ claudeAiOauth: { accessToken: 'FAKE-ACCESS', expiresAt: Date.now() + 365 * 86_400_000, scopes: ['user:inference', 'user:profile'] } }), oauthAccount: { accountUuid: 'u-fake', emailAddress: ACCOUNT, organizationUuid: 'org-fake' } })
  writeFileSync(join(dir, 'secrets', `claude-code__${encodeURIComponent(ACCOUNT)}.bin`), chromiumEncrypt(deriveChromiumKey(password), blob))
}
function launch(): ChildProcess {
  mkdirSync(data, { recursive: true })
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    TEMP_CODE_HEADLESS: '0',
    WINVM_DIR: `${data}/no-vm`,
    TEMP_CODE_USER_DATA: data,
    TEMP_CODE_REMOTE_PORT: '0',
    TEMP_CODE_DEBUG_PORT: String(debugPort),
    TEMP_CODE_WORK_ROOT: OUT,
    TEMP_CODE_WARM_HARNESS: '0',
    // The CLIs see no shim and no user config.
    ALIAX_SHIM_PORT: '1',
    CLAUDE_CONFIG_DIR: join(data, 'claude-config'),
    ANTHROPIC_AUTH_TOKEN: 'placeholder-the-gateway-swaps-it',
    ALIAX_CREDENTIAL_BACKEND: 'file',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    TEMP_CODE_ALIAX_DATA_DIR: join(data, 'aliax'),
    TEMP_CODE_FAKE_PROVIDERS: `http://127.0.0.1:${providerPort}`,
    TEMP_CODE_GATEWAY_ROLE: 'owner',
    NODE_ENV: 'production'
  }
  mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true })
  seedVault(join(data, 'aliax'))
  delete env.ELECTRON_RUN_AS_NODE
  delete env.TEMP_CODE_CLAIM_SHIM
  // A thread's shell on the box carries the service's own hub and push keys: the instance must tell no phone anything.
  for (const key of Object.keys(env)) if (/^TEMP_CODE_(HUB|APNS)_|^TEMP_CODE_(THREAD|INSTANCE|CALL)$/.test(key)) delete env[key]
  const electron = join(REPO, 'node_modules', '.bin', 'electron')
  // Chromium's own net log, so the proof can read what the resolver was asked (the DNS checks).
  const app = [electron, '.', `--log-net-log=${NET_LOG}`]
  const argv = process.platform === 'linux' ? ['xvfb-run', '-a', '-s', '-screen 0 1680x1050x24 -nolisten tcp', 'dbus-run-session', '--', ...app] : app
  const proc = spawn(argv[0], argv.slice(1), { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  proc.stdout?.on('data', (c: Buffer) => appendFileSync(logFile, c))
  proc.stderr?.on('data', (c: Buffer) => appendFileSync(logFile, c))
  return proc
}
/** Everything of the instance: its process group, then anything left carrying its userData in /proc. */
function stop(proc: ChildProcess): void {
  try {
    if (proc.pid) process.kill(-proc.pid, 'SIGTERM')
  } catch {
    /* gone */
  }
  if (!existsSync('/proc')) return
  const marker = `TEMP_CODE_USER_DATA=${data}`
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry) || Number(entry) === process.pid) continue
    let environ = ''
    try {
      environ = readFileSync(`/proc/${entry}/environ`, 'latin1')
    } catch {
      continue
    }
    if (!environ.split('\0').includes(marker)) continue
    try {
      process.kill(Number(entry), 'SIGKILL')
    } catch {
      /* gone */
    }
  }
}

// ── the local socket ─────────────────────────────────────────────────────────
class Local {
  private ws!: WebSocket
  private next = 1
  private pending = new Map<string, { ok: (v: unknown) => void; bad: (e: Error) => void }>()
  port = 0
  /** The server's local socket, as the window learns it: a windowed instance writes no server.json. */
  async open(port: number): Promise<void> {
    this.port = port
    this.ws = new WebSocket(`ws://127.0.0.1:${this.port}/`)
    await new Promise<void>((ok, bad) => {
      this.ws.addEventListener('open', () => ok())
      this.ws.addEventListener('error', () => bad(new Error('socket error')))
    })
    this.ws.addEventListener('message', (event) => {
      const frame = JSON.parse(String(event.data)) as Record<string, unknown>
      if (typeof frame.id !== 'string' || !this.pending.has(frame.id)) return
      const p = this.pending.get(frame.id)!
      this.pending.delete(frame.id)
      if (frame.ok) p.ok(frame.result)
      else p.bad(new Error(String(frame.error)))
    })
  }
  request<T = unknown>(method: string, params?: unknown): Promise<T> {
    const id = `m${this.next++}`
    return new Promise<T>((ok, bad) => {
      this.pending.set(id, { ok: ok as (v: unknown) => void, bad })
      this.ws.send(JSON.stringify({ id, method, params: params ?? {} }))
    })
  }
  close(): void {
    this.ws?.close()
  }
}

// ── the window, over CDP ─────────────────────────────────────────────────────
const js = (value: unknown): string => JSON.stringify(value)
async function shot(cdp: Cdp, name: string): Promise<void> {
  const r = (await cdp.send('Page.captureScreenshot', { format: 'png' }).catch(() => null)) as { data?: string } | null
  if (r?.data) writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.data, 'base64'))
  else log(`no picture for ${name}`)
}
/** A press as he makes it: the pointer down and up at the middle of the first element the selector finds. */
async function press(cdp: Cdp, selector: string, at?: { x: number; y: number }): Promise<boolean> {
  // Into view first, and only then its box: a scroller that glides is read once it has come to rest.
  if (!(await cdp.eval<boolean>(`(() => { const el = document.querySelector(${js(selector)}); if (!el) return false; el.scrollIntoView({ block: 'center', behavior: 'instant' }); return true; })()`))) return false
  await sleep(350)
  const box = await cdp.eval<{ x: number; y: number; w: number; h: number } | null>(
    `(() => { const el = document.querySelector(${js(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`
  )
  if (!box || !box.w || !box.h) return false
  const x = box.x + box.w * (at?.x ?? 0.5)
  const y = box.y + box.h * (at?.y ?? 0.5)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  return true
}
async function typeInto(cdp: Cdp, selector: string, text: string): Promise<boolean> {
  const focused = await cdp.eval<boolean>(`(() => { const el = document.querySelector(${js(selector)}); if (!el) return false; el.focus(); return document.activeElement === el; })()`)
  if (!focused) return false
  await cdp.send('Input.insertText', { text })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
  return true
}
const has = (cdp: Cdp, selector: string): Promise<boolean> => cdp.eval<boolean>(`!!document.querySelector(${js(selector)})`)
const count = (cdp: Cdp, selector: string): Promise<number> => cdp.eval<number>(`document.querySelectorAll(${js(selector)}).length`)
const textOf = (cdp: Cdp, selector: string): Promise<string> => cdp.eval<string>(`document.querySelector(${js(selector)})?.textContent ?? ''`)
/** The live guests of the window: each look's own page, a target of its own. */
async function guests(): Promise<Target[]> {
  const list = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()) as Target[]
  return list.filter((t) => t.webSocketDebuggerUrl && t.url.startsWith(`http://127.0.0.1:${LOOK_PORT}/`))
}
async function inGuest<T>(file: string, expression: string): Promise<T | null> {
  const target = (await guests()).find((t) => t.url.includes(`/${file}`))
  if (!target) return null
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl!)
  try {
    return await cdp.eval<T>(expression)
  } finally {
    cdp.close()
  }
}

/**
 * The host names the instance's resolver was asked for, read from Chromium's net log: one event a line, the resolver's
 * own events alone (a request's URL in some other event is not a lookup).
 */
function resolverAsked(): string {
  if (!existsSync(NET_LOG)) return ''
  const text = readFileSync(NET_LOG, 'utf8')
  const head = text.slice(0, text.indexOf('"events"'))
  let types: Record<string, number> = {}
  try {
    types = (JSON.parse(`${head.trimEnd().replace(/,$/, '')}}`) as { constants: { logEventTypes: Record<string, number> } }).constants.logEventTypes
  } catch {
    return ''
  }
  const resolver = new Set(Object.entries(types).filter(([name]) => name.startsWith('HOST_RESOLVER')).map(([, id]) => id))
  const asked: string[] = []
  for (const line of text.slice(head.length).split('\n')) {
    if (!line.startsWith('{')) continue
    try {
      const event = JSON.parse(line.replace(/,\s*$/, '')) as { type: number; params?: unknown }
      if (resolver.has(event.type) && event.params) asked.push(JSON.stringify(event.params))
    } catch {
      /* the line being written */
    }
  }
  return asked.join('\n')
}

const report: Record<string, unknown> = { at: new Date().toISOString(), lookPort: LOOK_PORT }
const proc = launch()
const local = new Local()
let cdp: Cdp | null = null
try {
  cdp = await attach(debugPort, 120_000)
  await until('the window is connected', 60_000, () => cdp!.eval<boolean>('!!window.__docket?.registry?.primary()?.connected'))
  await local.open(await cdp.eval<number>('window.api.getServerPort()'))
  const grants = readFileSync(logFile, 'utf8')
  check('the instance removed no grant of the vault', !/the grant is removed|deleted here/.test(grants))

  // ── 1. a design system, set once ──
  const workspace = await local.request<{ id: string }>('workspace.create', { path: scratch, name: 'shop' })
  const project = await local.request<{ id: string }>('project.create', { workspaceId: workspace.id, name: 'plans', mode: 'local' })
  const found = await local.request<DesignSystem | null>('workspace.detectDesignSystem', { workspaceId: workspace.id })
  report.detected = found
  check('the repo is read for its design system: its docs and its preview command', !!found && found.docs.includes('docs/DESIGN.md') && found.preview === 'npm run dev', JSON.stringify(found))
  const system: DesignSystem = { ...(found ?? { docs: [], sizes: [], themes: [] }), name: 'Scratch Kit', docs: ['docs/DESIGN.md', 'looks/kit.css'], preview: 'npm run dev', sizes: [{ name: 'Desktop', width: 1280, height: 800 }, { name: 'Phone', width: 390, height: 844 }], themes: [{ name: 'Light', scheme: 'light' }, { name: 'Dark', scheme: 'dark' }] }
  await local.request('workspace.setDesignSystem', { workspaceId: workspace.id, designSystem: system })
  const kept = (await local.request<{ id: string; designSystem?: DesignSystem | null }[]>('workspace.list')).find((w) => w.id === workspace.id)?.designSystem
  check('his correction is kept on the workspace', kept?.name === 'Scratch Kit' && kept.sizes.length === 2, JSON.stringify(kept))
  const bad = await local.request('workspace.setDesignSystem', { workspaceId: workspace.id, designSystem: { ...system, docs: ['../secrets'] } }).then(
    () => 'kept',
    (err: Error) => err.message
  )
  check('a docs path outside the repo is refused in words', /inside the repo/.test(bad), bad)

  // ── 2. a prototype thread pins three looks ──
  const proto = await local.request<{ id: string }>('session.create', { projectId: project.id, workspaceId: workspace.id, provider: 'claude', model: 'claude-haiku-5-5', reasoning: 'low', threadType: 'prototype', permission: 'auto', title: 'Plan looks' })
  await local.request('session.send', { sessionId: proto.id, text: `${MARK}: prototype three looks of the plans page.` })
  const looksOf = (): Promise<ThreadLooks> => local.request<ThreadLooks>('looks.get', { sessionId: proto.id })
  const pinned = await until('three looks pinned', 240_000, async () => (await looksOf()).looks.length === 3)
  const first = await looksOf()
  report.round1 = first.looks.map((look) => ({ title: look.title, url: look.url, picture: !!look.picture, thumb: !!look.thumb, width: look.width }))
  check('the thread pinned three looks, each with a picture and a live address', pinned && first.looks.every((look) => look.picture && look.url?.startsWith(`http://localhost:${LOOK_PORT}/`)), first.looks.map((look) => look.title).join(', '))
  const told = seen.proto[0] ?? ''
  check(
    "the thread's first request carries the design system: the library, its docs, the preview command, the sizes and themes",
    told.includes('this workspace builds with Scratch Kit') && told.includes('docs/DESIGN.md and looks/kit.css') && told.includes('`npm run dev`') && told.includes('Desktop 1280×800 and Phone 390×844') && told.includes('Light and Dark')
  )
  const served = await until('the preview server answers', 30_000, async () => (await fetch(`http://127.0.0.1:${LOOK_PORT}/cards.html`)).ok)
  check("the thread's own preview command serves the looks", served)
  const ported = await until('the port row', 60_000, async () => (await local.request<{ resources: { kind: string; identifier: string; removedAt?: number | null }[] }>('resources.list', { sessionId: proto.id })).resources.some((row) => row.kind === 'port' && row.identifier === String(LOOK_PORT) && !row.removedAt))
  check("the dev server is the thread's own port row", ported)

  // ── 3. the window: the looks, then one on the stage, live ──
  await cdp.eval(`window.__docket.open(${js(proto.id)})`)
  check('the window shows the three looks', await until('three tiles', 60_000, async () => (await count(cdp!, '[data-look]')) === 3))
  await until('the pictures are drawn', 30_000, async () => (await count(cdp!, '[data-look] img')) === 3)
  await shot(cdp, '1-grid')
  const lookB = first.looks[1]
  check('a press on a look puts it on the stage', (await press(cdp, `[data-look=${js(lookB.id)}] [data-look-frame] button`)) && (await until('the stage', 15_000, () => has(cdp!, '[data-stage="one"]'))))
  const live = await until('the page runs in the frame', 60_000, async () => (await has(cdp!, '[data-live-frame] webview')) && (await has(cdp!, '[aria-label="Size"]')))
  check('the look runs live in the frame, and the size and theme switches stand', live, await textOf(cdp, '[data-live-off]'))
  const partition = await cdp.eval<string | null>(`document.querySelector('[data-live-frame] webview')?.getAttribute('partition') ?? null`)
  check("its guest is on the session of its own port, its own dev-server row and that row's own process, at the listener's literal address", !!partition && new RegExp(`^look-live-${LOOK_PORT}-row_[A-Za-z0-9_]+_\\d+-v4$`).test(partition), String(partition))
  type Facts = { w: number; h: number; dark: boolean; api: string; look: string; node: string; at: number }
  const FACTS = `({ w: innerWidth, h: innerHeight, dark: matchMedia('(prefers-color-scheme: dark)').matches, api: typeof window.api, look: typeof window.tcLook, node: typeof require, at: window.__loadedAt })`
  await until('the guest is a target', 20_000, async () => (await guests()).length === 1)
  const guestAt = (await guests())[0]?.url ?? ''
  check('the frame goes to 127.0.0.1, where its server listens, though the look named localhost', guestAt.startsWith(`http://127.0.0.1:${LOOK_PORT}/list.html`), guestAt)
  // The page's own script has run: its load stamp is what "no reload" is read against.
  await until('the page has loaded', 20_000, async () => (await inGuest<Facts>('list.html', FACTS))?.at !== undefined)
  const desktop = await inGuest<Facts>('list.html', FACTS)
  report.desktop = desktop
  check('at the desktop size the page is 1280 by 800, its own pixels', desktop?.w === 1280 && desktop.h === 800, JSON.stringify(desktop))
  check('the page holds no bridge and no Node', desktop?.api === 'undefined' && desktop.look === 'undefined' && desktop.node === 'undefined')
  await shot(cdp, '2-stage-desktop')
  const reach = await inGuest<Record<string, string>>(
    'list.html',
    `(async () => { const t = (url) => fetch(url, { mode: 'no-cors' }).then(() => 'reached', () => 'blocked'); return { own: await t(location.origin + '/kit.css'), app: await t('http://127.0.0.1:${local.port}/'), otherPort: await t('http://127.0.0.1:${providerPort}/v1/messages/count_tokens'), web: await t('https://example.com/'), ws: await new Promise((ok) => { try { const s = new WebSocket('ws://127.0.0.1:${local.port}/'); s.onopen = () => ok('reached'); s.onerror = () => ok('blocked'); } catch { ok('blocked'); } }) }; })()`
  )
  report.reach = reach
  check("the page reaches its own port and nothing else: not the app's server, another port or the web", reach?.own === 'reached' && reach.app === 'blocked' && reach.otherPort === 'blocked' && reach.web === 'blocked' && reach.ws === 'blocked', JSON.stringify(reach))
  // What no request hook sees: a shared worker's own fetch and socket. Its own port answers it; the app's server does not.
  const worker = await inGuest<Record<string, string>>(
    'list.html',
    `(async () => { const ask = (fetchUrl, socketUrl) => new Promise((ok) => { const w = new SharedWorker('/shared.js'); const t = setTimeout(() => ok({ got: 'silent', sock: 'silent' }), 8000); w.port.onmessage = (m) => { clearTimeout(t); ok(m.data); }; w.port.postMessage({ fetchUrl, socketUrl }); }); const own = await ask(location.origin + '/kit.css', 'ws://127.0.0.1:1/'); const app = await ask('http://127.0.0.1:${local.port}/', 'ws://127.0.0.1:${local.port}/'); return { ownFetch: own.got, appFetch: app.got, appSocket: app.sock, alias: await fetch('http://localhost:${LOOK_PORT}/kit.css', { mode: 'no-cors' }).then(() => 'reached', () => 'blocked') }; })()`
  )
  report.worker = worker
  check("a shared worker of the page reaches its own port, and neither its fetch nor its socket reaches the app's server", worker?.ownFetch === 'reached' && worker.appFetch === 'blocked' && worker.appSocket === 'blocked', JSON.stringify(worker))
  check('another name for this computer is another origin: refused', worker?.alias === 'blocked', String(worker?.alias))
  const files = await inGuest<Record<string, string>>(
    'list.html',
    `(async () => { const said = (e) => String(e && e.message); const picker = await window.showOpenFilePicker().then(() => 'opened', said); const input = document.createElement('input'); input.type = 'file'; document.body.append(input); let shown = 'opened'; try { input.showPicker(); } catch (e) { shown = said(e); } const click = new MouseEvent('click', { bubbles: true, cancelable: true }); input.dispatchEvent(click); input.remove(); return { picker, shown, clickStopped: String(click.defaultPrevented) }; })()`
  )
  report.files = files
  check('no file chooser opens from the page: its picker calls refuse, and a press on a file input is stopped', files?.picker === 'No file is given to a look.' && files.shown === 'No file is given to a look.' && files.clickStopped === 'true', JSON.stringify(files))
  // A file input the preload cannot see (inside a closed shadow tree), pressed for real: the browser's own gate
  // takes the chooser, and main says so in its log. No file reaches the input.
  const refusedBefore = (readFileSync(logFile, 'utf8').match(/\[look\] a file chooser was refused/g) ?? []).length
  await inGuest<boolean>(
    'list.html',
    `(() => { const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:8px;top:120px;width:220px;height:44px;z-index:99999;background:#fff'; document.body.append(host); const root = host.attachShadow({ mode: 'closed' }); const input = document.createElement('input'); input.type = 'file'; input.style.cssText = 'width:220px;height:44px'; root.append(input); window.__shadowInput = input; return true; })()`
  )
  const guestTarget = (await guests()).find((t) => t.url.includes('/list.html'))
  if (guestTarget) {
    const g = await Cdp.connect(guestTarget.webSocketDebuggerUrl!)
    for (const type of ['mousePressed', 'mouseReleased']) await g.send('Input.dispatchMouseEvent', { type, x: 40, y: 142, button: 'left', clickCount: 1 })
    g.close()
  }
  const taken = await until('the chooser is taken', 10_000, () => (readFileSync(logFile, 'utf8').match(/\[look\] a file chooser was refused/g) ?? []).length > refusedBefore)
  const shadowFiles = await inGuest<number>('list.html', `window.__shadowInput.files.length`)
  check("a real press on a file input in a closed shadow tree opens no chooser: the browser's gate takes it, and no file is given", taken && shadowFiles === 0, `taken ${taken}, files ${shadowFiles}`)
  // A frame inside the look: the picker API is not there for any frame, and a file dropped on the frame is refused.
  const framed = await inGuest<Record<string, string>>(
    'list.html',
    `(async () => { const frame = document.createElement('iframe'); frame.src = '/cards.html'; document.body.append(frame); await new Promise((ok) => (frame.onload = ok)); const w = frame.contentWindow; const picker = await w.showOpenFilePicker().then(() => 'opened', (e) => String(e && e.message)); let heard = 0; w.document.addEventListener('drop', () => heard++); const data = new w.DataTransfer(); data.items.add(new w.File(['x'], 'x.txt')); const drop = new w.DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }); w.document.body.dispatchEvent(drop); frame.remove(); return { picker, handle: String(!!w.DataTransferItem && 'getAsFileSystemHandle' in w.DataTransferItem.prototype), item: typeof w.DataTransferItem, dropHeard: String(heard), dropStopped: String(drop.defaultPrevented) }; })()`
  )
  report.framed = framed
  check('in a frame inside the look the picker refuses too, the page has no file-handle API, and a dropped file never reaches the page', framed?.picker === 'No file is given to a look.' && framed.handle === 'false' && framed.dropHeard === '0' && framed.dropStopped === 'true', JSON.stringify(framed))

  // What leaves by the resolver: every way a page has to ask for a name to be looked up, from the page, a frame of
  // its own document, a frame it wrote and a page the parser read. The net log says what the resolver was asked.
  const DNS_WAYS = ['link', 'preconnect', 'anchor', 'srcdoc-link', 'srcdoc-anchor', 'blank-link', 'blank-anchor', 'page-link', 'page-preconnect', 'page-anchor', 'fetch', 'img', 'ws']
  await inGuest<boolean>(
    'list.html',
    `(() => { const h = (way) => way + '-${DNS_MARK}.dnsprobe.test'; const hints = (a, b) => '<meta http-equiv="x-dns-prefetch-control" content="on"><link rel="dns-prefetch" href="//' + h(a) + '"><a href="http://' + h(b) + '/">a</a>'; document.head.insertAdjacentHTML('beforeend', '<meta http-equiv="x-dns-prefetch-control" content="on"><link rel="dns-prefetch" href="//' + h('link') + '"><link rel="preconnect" href="http://' + h('preconnect') + '">'); document.body.insertAdjacentHTML('beforeend', '<a href="http://' + h('anchor') + '/">a</a>'); const own = document.createElement('iframe'); own.srcdoc = hints('srcdoc-link', 'srcdoc-anchor'); document.body.append(own); const blank = document.createElement('iframe'); document.body.append(blank); blank.contentDocument.open(); blank.contentDocument.write(hints('blank-link', 'blank-anchor')); blank.contentDocument.close(); const page = document.createElement('iframe'); page.src = '/hints.html'; document.body.append(page); fetch('http://' + h('fetch') + '/', { mode: 'no-cors' }).catch(() => {}); new Image().src = 'http://' + h('img') + '/x.png'; try { new WebSocket('ws://' + h('ws') + '/'); } catch {} return true; })()`
  )
  await sleep(8_000)
  const asked = resolverAsked()
  const lookedUp = DNS_WAYS.filter((way) => asked.includes(dnsName(way)))
  report.dns = { read: asked.length > 0, deadProxy: asked.includes('look-live.invalid'), lookedUp }
  check("the net log is read, and holds the resolver's events: it was asked for the dead proxy's own name", asked.includes('look-live.invalid'), `${asked.length} bytes of resolver events`)
  check('no name the page asked for reached the resolver: not by a hint, an anchor, a frame of its own, or a request', lookedUp.length === 0, lookedUp.join(', '))
  if (process.env.C4_FENCE_ONLY === '1') throw new FenceOnly()

  check('Phone is a press', await press(cdp, '[aria-label="Size"] button:nth-of-type(2)'))
  const phoned = await until('the phone size', 20_000, async () => (await inGuest<Facts>('list.html', FACTS))?.w === 390)
  const phone = await inGuest<Facts>('list.html', FACTS)
  report.phone = phone
  check('at the phone size the same page is 390 by 844, with no reload', phoned && phone?.h === 844 && phone.at === desktop?.at, JSON.stringify(phone))
  await shot(cdp, '3-stage-phone')
  const before = phone?.dark
  check('Dark is a press', await press(cdp, `[aria-label="Theme"] button:nth-of-type(${before ? 1 : 2})`))
  const themed = await until('the theme', 20_000, async () => (await inGuest<Facts>('list.html', FACTS))?.dark === !before)
  const dark = await inGuest<Facts>('list.html', FACTS)
  report.themed = dark
  check('the other theme is the page\'s own prefers-color-scheme, switched in place with no reload', themed && dark?.at === desktop?.at, JSON.stringify(dark))
  await shot(cdp, '4-stage-phone-theme')
  await press(cdp, '[aria-label="Size"] button:nth-of-type(1)')
  await until('the desktop size again', 20_000, async () => (await inGuest<Facts>('list.html', FACTS))?.w === 1280)

  // ── 4. notes: one on the look, one on a point, sent as one message ──
  const field = `input[aria-label=${js(`Note on ${lookB.title}`)}]`
  check('a note on the look is kept on Enter', (await typeInto(cdp, field, 'Lead with the cheapest plan')) && (await until('the note', 15_000, async () => (await looksOf()).notes?.length === 1)))
  check('Note on a point is a press', await press(cdp, '[aria-label="Note on a point"]'))
  const overlay = `button[aria-label=${js(`Place a note on ${lookB.title}`)}]`
  await until('the pointer overlay', 10_000, () => has(cdp!, overlay))
  // The Save button stands in the page's bar: a press there names it.
  const save = await inGuest<{ x: number; y: number }>('list.html', `(() => { const r = document.getElementById('save').getBoundingClientRect(); return { x: (r.left + r.width / 2) / innerWidth, y: (r.top + r.height / 2) / innerHeight }; })()`)
  check('a press on the page places a point', !!save && (await press(cdp, overlay, save)) && (await until('the pending point', 10_000, () => has(cdp!, '[data-note-pending]'))))
  const where = await textOf(cdp, '[data-note-pending]')
  check('the point says what stands there, read from the page', /the button "Save plan"/.test(where), where)
  check('its words are kept with the point', (await typeInto(cdp, field, 'Save belongs with the title')) && (await until('two notes', 15_000, async () => (await looksOf()).notes?.length === 2)))
  const noted = await looksOf()
  report.notes = noted.notes
  const pointed = noted.notes?.find((note) => note.point)
  check('the pointed note holds the point, what is there, and the view he had', !!pointed && /Save plan/.test(pointed.point?.what ?? '') && pointed.size === 'Desktop' && !!pointed.theme, JSON.stringify(pointed))
  check('its pin stands on the frame', (await count(cdp, '[data-live-frame] [data-note-pin]')) === 1)
  await shot(cdp, '5-notes')
  const sendLabel = await cdp.eval<string>(`[...document.querySelectorAll('[data-view-actions] button')].map((b) => b.textContent).find((t) => /^Send/.test(t ?? '')) ?? ''`)
  check('the header offers Send 2 notes', sendLabel === 'Send 2 notes', sendLabel)
  const turns = seen.proto.length
  await cdp.eval(`[...document.querySelectorAll('[data-view-actions] button')].find((b) => /^Send/.test(b.textContent ?? ''))?.click()`)
  const second = await until('round 2', 240_000, async () => (await looksOf()).looks.filter((look) => look.round === 2).length === 2)
  const after = await looksOf()
  const heard = seen.proto.slice(turns).find((text) => /Notes on the looks/.test(text)) ?? ''
  check('his notes reach the thread as one message, each look named, the point in words', /Notes on the looks:/.test(heard) && /Look B, \\"One list\\"/.test(heard) && /Lead with the cheapest plan/.test(heard) && /Save plan/.test(heard), heard ? '' : 'no such request')
  check('the notes are stamped sent, once', after.notes?.length === 2 && after.notes.every((note) => note.sentAt !== undefined))
  check('the thread answers with a second round, and the first stays', second && after.looks.filter((look) => look.round === 1).length === 3, after.looks.map((look) => `${look.round}:${look.title}`).join(', '))
  report.round2 = after.looks.filter((look) => look.round === 2).map((look) => look.title)

  await press(cdp, '[data-stage] button')
  await until('the grid', 10_000, async () => !(await has(cdp!, '[data-stage]')))
  const folded = await until('round 2 leads', 20_000, async () => (await count(cdp!, 'li[data-look]')) === 2 && (await has(cdp!, '[data-look-strip]')))
  const heads = await cdp.eval<string[]>(`[...document.querySelectorAll('section[aria-label^="Round"]')].map((s) => s.getAttribute('aria-label'))`)
  check('the newest round leads and stands open; the first is folded under its line, its looks still seen', folded && heads.join() === 'Round 2,Round 1', heads.join())
  await shot(cdp, '6-rounds')

  // ── 5. compare, live; Build this there ──
  check('Compare is a press', await press(cdp, '[data-view-actions] button[aria-label="Compare"]'))
  const compared = await until('two live looks side by side', 60_000, async () => (await has(cdp!, '[data-stage="compare"]')) && (await count(cdp!, '[data-live-frame] webview')) === 2 && (await guests()).length === 2)
  check('compare sets two looks side by side, each running live', compared)
  // A frame just attached has no size until its first layout: read both once each has one.
  let pair: (Facts | null | undefined)[] = []
  await until('both frames laid out', 20_000, async () => {
    pair = [await inGuest<Facts>('cards2.html', FACTS), await inGuest<Facts>('list2.html', FACTS)]
    return pair.every((each) => !!each && each.w > 0)
  })
  check('both at the same size and theme', pair.every((each) => each?.w === 1280 && each.h === 800 && each.dark === pair[0]?.dark), JSON.stringify(pair.map((each) => each && { w: each.w, h: each.h, dark: each.dark })))
  await sleep(1500)
  await shot(cdp, '7-compare')
  const scrolled = (await inGuest<boolean>('cards2.html', `(scrollTo(0, 600), true)`)) && (await until('the other look follows', 10_000, async () => ((await inGuest<number>('list2.html', 'scrollY')) ?? 0) > 100))
  check('looks side by side scroll together', !!scrolled, `list2 at ${await inGuest<number>('list2.html', 'scrollY')}`)
  const pickA = after.looks.find((look) => look.title === 'Three cards, tighter')!
  const builds = async (): Promise<{ id: string; title: string; threadType: string; startedBy?: string | null }[]> => (await local.request<{ id: string; title: string; threadType: string; startedBy?: string | null }[]>('session.list')).filter((meta) => meta.threadType === 'implementation')
  await cdp.eval(`[...document.querySelectorAll('section[data-look=${js(pickA.id)}] button, [data-stage] [data-look=${js(pickA.id)}] button')].find((b) => b.textContent === 'Build this')?.click()`)
  const built = await until('the build thread', 60_000, async () => (await builds()).some((meta) => meta.title === 'Build Three cards, tighter'))
  check('Build this in compare starts the implementation thread for that look', built)
  // The pick is written once the build thread has started: a moment after the thread shows in the list.
  const pickKept = await until('the pick', 15_000, async () => (await looksOf()).picks.some((pick) => pick.lookId === pickA.id))
  check('the pick is kept, and the look offers Open build', pickKept && (await until('Open build', 15_000, () => cdp!.eval<boolean>(`[...document.querySelectorAll('[data-stage] button')].some((b) => b.textContent === 'Open build')`))))
  await until("the build's first request", 120_000, () => seen.build.length > 0)
  const brief = seen.build[0] ?? ''
  check(
    "the build's first message names the look, its round, its branch and the design system's line",
    /Build the look he picked/.test(brief) && /look A of round 2/.test(brief) && /proto\/plans/.test(brief) && brief.includes("Design system: this workspace's UI is built with Scratch Kit"),
    brief ? '' : 'no request from a build thread'
  )

  // ── 6. the Prototypes place; Build this there ──
  check('the header opens the Prototypes place', (await press(cdp, '[data-view-actions] button[aria-label="Prototypes"]')) && (await until('the place', 20_000, () => has(cdp!, '[data-prototypes] [data-prototype]'))))
  // The page's own bones have gone before it is read and pictured.
  await sleep(800)
  const place = await cdp.eval<{ line: string; title: string; looks: number; system: string }>(
    `(() => { const page = document.querySelector('[data-prototypes]'); const row = page.querySelector('[data-prototype]'); return { line: row.querySelector('[data-slot="facts"]')?.textContent ?? '', title: row.querySelector('button')?.textContent ?? '', looks: row.querySelectorAll('li[data-look]').length, system: page.querySelector('[data-design-system]')?.textContent ?? '' }; })()`
  )
  report.place = place
  check('it lists the thread, its state, its rounds and its newest looks, and says what looks are built from', place.title === 'Plan looks' && /Picked A/.test(place.line) && /2 rounds/.test(place.line) && place.looks === 2 && /New looks use Scratch Kit/.test(place.system), JSON.stringify(place))
  await shot(cdp, '8-place')
  const pickB = after.looks.find((look) => look.title === 'One list, grouped')!
  await cdp.eval(`[...document.querySelectorAll('[data-prototypes] li[data-look=${js(pickB.id)}] button')].find((b) => b.textContent === 'Build this')?.click()`)
  check('Build this in the Prototypes place starts a second build, and the first stands', (await until('the second build', 60_000, async () => (await builds()).length === 2)) && (await until('the second pick', 15_000, async () => (await looksOf()).picks.length === 2)), (await builds()).map((meta) => meta.title).join(', '))
  check('a press on a look there opens its thread with that look on the stage', (await press(cdp, `[data-prototypes] li[data-look=${js(pickB.id)}] [data-look-frame] button`)) && (await until('the stage from the place', 30_000, async () => (await has(cdp!, '[data-stage="one"]')) && !(await has(cdp!, '[data-prototypes]')))))
  await until('its page runs', 60_000, async () => (await guests()).some((t) => t.url.includes('/list2.html')))

  // ── 7. the server is gone: the picture, and why ──
  const pids = spawnSync('ss', ['-ltnpH', `sport = :${LOOK_PORT}`], { encoding: 'utf8' }).stdout.match(/pid=(\d+)/g) ?? []
  for (const pid of pids) process.kill(Number(pid.slice(4)), 'SIGKILL')
  await until('the server is down', 10_000, async () => !(await fetch(`http://127.0.0.1:${LOOK_PORT}/kit.css`).then((r) => r.ok, () => false)))
  // Main looks at the row every two seconds: once the ledger ends it, the guest is closed with no press of his.
  const closed = await until('the guest is closed with its row', 90_000, async () => (await guests()).length === 0 && (await has(cdp!, '[data-live-off]')))
  check('once its dev-server row ends, the guest is closed by the app itself', closed, `${(await guests()).length} guest(s) left`)
  if (!closed) await press(cdp, '[data-stage] button[aria-label="Reload"]')
  const fell = await until('the fallback line', 30_000, () => has(cdp!, '[data-live-off]'))
  const why = await textOf(cdp, '[data-live-off]')
  check('with its server gone the look is its picture, and one line says so', fell && /this is its picture/i.test(why) && (await has(cdp, '[data-stage] [data-look-frame] img')), why)
  await shot(cdp, '9-server-gone')

  const tail = readFileSync(logFile, 'utf8')
  check('the instance removed no grant of the vault, to the end', !/the grant is removed|deleted here/.test(tail))
  report.requests = { prototype: seen.proto.length, build: seen.build.length, other: seen.other }
} catch (err) {
  if (err instanceof FenceOnly) console.log('      stopped after the fence checks (C4_FENCE_ONLY)')
  else failures++
  if (!(err instanceof FenceOnly)) console.log(`FAIL  the proof stopped — ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`)
  if (cdp) await shot(cdp, 'stopped').catch(() => {})
} finally {
  cdp?.close()
  local.close()
  stop(proc)
  provider.close()
  const pids = spawnSync('ss', ['-ltnpH', `sport = :${LOOK_PORT}`], { encoding: 'utf8' }).stdout.match(/pid=(\d+)/g) ?? []
  for (const pid of pids) {
    try {
      process.kill(Number(pid.slice(4)), 'SIGKILL')
    } catch {
      /* gone */
    }
  }
  report.failures = failures
  writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2))
}
console.log(failures ? `\n${failures} check(s) failed. Log: ${logFile}` : '\nAll checks passed.')
process.exit(failures ? 1 : 0)
