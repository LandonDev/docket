/**
 * Back to Fable, for real (docs/agents/provider-traffic.md "Back on Fable"): an isolated headless instance of the
 * BUILT tree (electron-vite preview, fresh userData, its own vault in key-file mode, one account) with a fake
 * Anthropic in place of the real one, real Claude CLIs, driven over the instance's local socket.
 *
 *   1. A Fable 5.2 thread at high effort answers a first turn.
 *   2. Fable runs out: the fake refuses every Fable request with the 429 of Fable's weekly cap and its usage reads
 *      Fable full. The fallback takes the thread on as Opus 5.6; its row says so.
 *   3. Fable has room again. His next message starts a turn on Fable 5.2 at the same effort, and the row says
 *      "Back on Fable 5.2".
 *   4. Fable refuses again: the thread falls back once more, at no cost to the night's resumes, and its row says it
 *      stays on Opus for at least 12 hours. With room again inside that night, the next turn stays on Opus 5.6.
 *
 * Nothing here touches the installed app, the box's service, its data, the real vault or a real provider.
 *
 * Run: bun scripts/e2e-fable-return.ts     (build first: electron-vite build)
 * Report: /tmp/tc-fable-return/report.json
 */
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { chromiumEncrypt, deriveChromiumKey } from 'aliax-core/vault'
import { backOnWords, FELL_AGAIN_WORDS } from '../src/shared/fableReturn'
import { RESUMED_ON_OPUS_WORDS } from '../src/shared/limitStrip'
import { FABLE_FALLBACK_MODEL } from '../src/shared/limitResume'
import { REPO, prepareEnv, sh, sleep } from './lib/packagedApp'
import { stopTree } from './lib/processTree'

prepareEnv()
const OUT = '/tmp/tc-fable-return'
const ACCOUNT = 'fake@example.com'
const FABLE = 'claude-fable-5-2'
const OPUS = FABLE_FALLBACK_MODEL
/** How far ahead Fable's refusal names its reset: the host learns Fable is back only once that reset has passed and a
 *  read after it says so, as it would of a real weekly cap. */
const RESET_IN = 40_000
/** The host asks for one usage read per account at most this often (accounts.ts READ_ASK_MS), and the fall itself
 *  spent one: the read that says Fable is back comes within this after the reset. */
const READ_WAIT_MS = 11 * 60_000

if (!existsSync(join(REPO, 'out', 'main', 'index.js'))) {
  console.error('out/main is missing: run electron-vite build first')
  process.exit(2)
}
rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })

let failures = 0
const check = (name: string, ok: boolean, detail = ''): boolean => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
  return ok
}
const log = (m: string): void => console.log(`      ${m}`)

// ── the fake Anthropic: one streamed answer, or Fable's weekly cap ──────────
interface Seen {
  model: string
  at: number
  continued: boolean
  refused: boolean
}
const fake = {
  /** Fable is refused until then: its weekly cap is spent. */
  fableOutUntil: 0,
  requests: [] as Seen[],
  usageReads: 0
}
const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((ok) => {
    let text = ''
    req.on('data', (c) => (text += c))
    req.on('end', () => ok(text))
  })
const sse = (res: ServerResponse, events: [string, unknown][]): void => {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
  for (const [event, data] of events) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  res.end()
}
/** The 429 Fable's spent weekly cap answers with: the unified headers naming the Fable claim, and no retry. */
function refuseFable(res: ServerResponse, until: number): void {
  res.writeHead(429, {
    'content-type': 'application/json',
    'retry-after': String(Math.max(1, Math.ceil((until - Date.now()) / 1000))),
    'x-should-retry': 'false',
    'anthropic-ratelimit-unified-status': 'rejected',
    'anthropic-ratelimit-unified-reset': String(Math.ceil(until / 1000)),
    'anthropic-ratelimit-unified-representative-claim': 'seven_day_fable',
    'anthropic-ratelimit-unified-5h-status': 'allowed',
    'anthropic-ratelimit-unified-5h-utilization': '0.1'
  })
  res.end(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: "You've reached your Fable limit · resets later" } }))
}
const fableOut = (): boolean => Date.now() < fake.fableOutUntil
const provider = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x')
  const json = (status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  if (url.pathname === '/v1/messages' && req.method === 'POST') {
    const text = await readBody(req)
    const body = JSON.parse(text || '{}') as { model?: string }
    const model = body.model ?? 'unknown'
    // The CLI's own small calls (titles, summaries) go on a small model: only the turn's model counts here.
    const main = /fable|opus/.test(model)
    const seen: Seen = { model, at: Date.now(), continued: text.includes('<continue-run>'), refused: false }
    if (main) fake.requests.push(seen)
    if (/fable/.test(model) && fableOut()) {
      seen.refused = true
      return refuseFable(res, fake.fableOutUntil)
    }
    return sse(res, [
      ['message_start', { type: 'message_start', message: { id: 'msg_fake', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 12, cache_read_input_tokens: 4_000, output_tokens: 1 } } }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Done.' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } }],
      ['message_stop', { type: 'message_stop' }]
    ])
  }
  if (url.pathname === '/v1/messages/count_tokens') return json(200, { input_tokens: 12 })
  if (url.pathname === '/api/oauth/profile') return json(200, { account: { uuid: 'u-fake', email: ACCOUNT }, organization: { uuid: 'org-fake', name: 'Fake' } })
  if (url.pathname === '/api/oauth/usage') {
    fake.usageReads++
    const out = fableOut()
    return json(200, {
      five_hour: { utilization: 10, resets_at: new Date(Date.now() + 3_600_000).toISOString() },
      seven_day: { utilization: 20, resets_at: new Date(Date.now() + 86_400_000).toISOString() },
      seven_day_fable: { utilization: out ? 100 : 10, resets_at: new Date(out ? fake.fableOutUntil : Date.now() + 86_400_000).toISOString() }
    })
  }
  json(404, { error: 'not here' })
})
provider.keepAliveTimeout = 120_000
await new Promise<void>((ok) => provider.listen(0, '127.0.0.1', ok))
const providerPort = (provider.address() as { port: number }).port

// ── the instance (the shape of scripts/e2e-warm-start.ts) ────────────────────
interface Inst {
  data: string
  log: string
  logFd: number
  proc: ReturnType<typeof Bun.spawn> | null
  mainPid: number | null
}
function seedVault(dir: string): void {
  mkdirSync(join(dir, 'secrets'), { recursive: true, mode: 0o700 })
  const password = randomBytes(32).toString('hex')
  writeFileSync(join(dir, 'vault.key'), `${password}\n`, { mode: 0o600 })
  writeFileSync(join(dir, 'profiles.json'), JSON.stringify({ 'claude-code': [{ name: ACCOUNT, accountId: 'u-fake', email: ACCOUNT, color: '#5b8def', createdAt: Date.now() }] }, null, 2))
  const blob = JSON.stringify({ keychain: JSON.stringify({ claudeAiOauth: { accessToken: 'FAKE-ACCESS', expiresAt: Date.now() + 365 * 86_400_000, scopes: ['user:inference', 'user:profile'] } }), oauthAccount: { accountUuid: 'u-fake', emailAddress: ACCOUNT } })
  writeFileSync(join(dir, 'secrets', `claude-code__${encodeURIComponent(ACCOUNT)}.bin`), chromiumEncrypt(deriveChromiumKey(password), blob))
}
function launch(): Inst {
  const data = join(OUT, 'data')
  mkdirSync(data, { recursive: true })
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    TEMP_CODE_HEADLESS: '1',
    WINVM_DIR: `${data}/no-vm`,
    TEMP_CODE_USER_DATA: data,
    TEMP_CODE_REMOTE_PORT: '0',
    TEMP_CODE_GATEWAY_TRACE: '1',
    TEMP_CODE_WORK_ROOT: OUT,
    TEMP_CODE_WARM_HARNESS: '0',
    // The resumer looks every second and waits seconds, not minutes, between resumes.
    TEMP_CODE_LIMIT_TICK_MS: '1000',
    TEMP_CODE_LIMIT_WAITS_MS: '2000,3000,4000',
    // The CLIs see no shim and no user config.
    ALIAX_SHIM_PORT: '1',
    CLAUDE_CONFIG_DIR: join(data, 'claude-config'),
    ANTHROPIC_AUTH_TOKEN: 'placeholder-the-gateway-swaps-it',
    ALIAX_CREDENTIAL_BACKEND: 'file',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    TEMP_CODE_ALIAX_DATA_DIR: join(data, 'aliax'),
    TEMP_CODE_FAKE_PROVIDERS: `http://127.0.0.1:${providerPort}`,
    TEMP_CODE_GATEWAY_ROLE: 'owner'
  }
  mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true })
  seedVault(join(data, 'aliax'))
  delete env.ELECTRON_RUN_AS_NODE
  delete env.TEMP_CODE_CLAIM_SHIM
  // A thread's shell on the box carries the service's own hub and push keys: the instance must tell no phone anything.
  for (const key of Object.keys(env)) if (/^TEMP_CODE_(HUB|APNS)_|^TEMP_CODE_(THREAD|INSTANCE|CALL)$/.test(key)) delete env[key]
  const file = join(OUT, 'instance.log')
  const inst: Inst = { data, log: file, logFd: openSync(file, 'a'), proc: null, mainPid: null }
  inst.proc = Bun.spawn([join(REPO, 'node_modules', '.bin', 'electron-vite'), 'preview', '--skipBuild'], { cwd: REPO, env, stdout: inst.logFd, stderr: inst.logFd })
  return inst
}
const until = async (label: string, ms: number, test: () => Promise<boolean> | boolean): Promise<void> => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await Promise.resolve(test()).catch(() => false)) return
    await sleep(200)
  }
  throw new Error(`timed out: ${label}`)
}
/** Everything of the instance, by the pids this script launched, then anything left carrying its userData in /proc. */
async function stop(inst: Inst): Promise<void> {
  const left = await stopTree([inst.mainPid ?? 0, inst.proc?.pid ?? 0])
  if (left.length) log(`${left.length} process(es) needed SIGKILL`)
  inst.mainPid = null
  if (inst.logFd >= 0) {
    closeSync(inst.logFd)
    inst.logFd = -1
  }
  if (existsSync('/proc')) {
    const marker = `TEMP_CODE_USER_DATA=${inst.data}`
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
}

// ── the local socket, as tc-local speaks it ──────────────────────────────────
type Row = { sessionId: string; seq: number; event: { type: string; status?: string; kind?: string; message?: string; text?: string } }
class Local {
  private ws!: WebSocket
  private next = 1
  private pending = new Map<string, { ok: (v: unknown) => void; bad: (e: Error) => void }>()
  /** Every row pushed for a subscribed thread, in order. */
  readonly rows: Row[] = []
  async open(inst: Inst): Promise<void> {
    await until('server.json', 90_000, () => existsSync(join(inst.data, 'server.json')))
    const { port, pid } = JSON.parse(readFileSync(join(inst.data, 'server.json'), 'utf8')) as { port: number; pid: number }
    inst.mainPid = pid
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/`)
    await new Promise<void>((ok, bad) => {
      this.ws.addEventListener('open', () => ok())
      this.ws.addEventListener('error', () => bad(new Error('socket error')))
    })
    this.ws.addEventListener('message', (event) => {
      const frame = JSON.parse(String(event.data)) as Record<string, unknown>
      if (typeof frame.id === 'string' && this.pending.has(frame.id)) {
        const p = this.pending.get(frame.id)!
        this.pending.delete(frame.id)
        if (frame.ok) p.ok(frame.result)
        else p.bad(new Error(String(frame.error)))
        return
      }
      const rows = (frame.push === 'events' ? frame.rows : frame.push === 'event' ? [frame.row] : []) as Row[]
      this.rows.push(...rows)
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
    this.ws.close()
  }
}

interface Meta {
  id: string
  status: string
  model?: string | null
  reasoning?: string | null
  account?: string | null
  canContinue?: boolean
  failure?: { kind: string; account: string | null; summary: string; roomElsewhere?: boolean; limit?: { window?: unknown; resetsAt: number | null }; resume?: { made: number; state: string } } | null
}

const scratch = join(OUT, 'scratch')
mkdirSync(scratch, { recursive: true })
await sh(['git', '-C', scratch, 'init', '-q'], { quiet: true })
writeFileSync(join(scratch, 'README.md'), '# fable return scratch\n')
await sh(['git', '-C', scratch, 'add', '.'], { quiet: true })
await sh(['git', '-C', scratch, '-c', 'user.email=x@y', '-c', 'user.name=x', 'commit', '-q', '-m', 'init'], { quiet: true })

const report: Record<string, unknown> = { at: new Date().toISOString() }
const inst = launch()
const local = new Local()
try {
  await local.open(inst)
  const meta = async (id: string): Promise<Meta | undefined> => (await local.request<Meta[]>('session.list')).find((m) => m.id === id)
  const noticesOf = (id: string): string[] => local.rows.flatMap((r) => (r.sessionId === id && r.event.type === 'notice' && r.event.kind === 'limit' ? [r.event.message ?? ''] : []))
  const settled = (id: string, after: number): boolean =>
    local.rows.some((r) => r.sessionId === id && r.seq > after && r.event.type === 'status' && (r.event.status === 'idle' || r.event.status === 'error'))
  const lastSeq = (id: string): number => Math.max(0, ...local.rows.filter((r) => r.sessionId === id).map((r) => r.seq))
  /** His message, and the turn it starts settled; answers the main-model requests that turn made. */
  const turn = async (id: string, text: string): Promise<Seen[]> => {
    const mark = lastSeq(id)
    const from = fake.requests.length
    await local.request('session.send', { sessionId: id, text })
    await until(`turn "${text}"`, 120_000, () => settled(id, mark))
    await sleep(500)
    return fake.requests.slice(from)
  }

  // ── 1. a Fable thread answers a first turn ──
  const { id } = await local.request<{ id: string }>('session.create', { cwd: scratch, provider: 'claude', model: FABLE, reasoning: 'high', threadType: 'chat', permission: 'auto', title: 'fable return' })
  await local.request('session.subscribe', { sessionId: id })
  const first = await turn(id, 'Reply with the single word ready.')
  check('the first turn ran on Fable 5.2', first.length > 0 && first.every((r) => r.model.startsWith(FABLE) && !r.refused), first.map((r) => r.model).join(', '))

  // ── 2. Fable runs out: the fallback takes it on as Opus 5.6 ──
  fake.fableOutUntil = Date.now() + RESET_IN
  await local.request('session.send', { sessionId: id, text: 'And now the word steady.' })
  await until('the fallback', 120_000, async () => (await meta(id))?.model === OPUS && noticesOf(id).some((m) => m.startsWith(RESUMED_ON_OPUS_WORDS)))
  await until('the fallback turn settled', 120_000, async () => (await meta(id))?.status === 'idle')
  const fell = await meta(id)
  check('Fable refused, and the thread went on as Opus 5.6 at the same effort', fell?.model === OPUS && fell.reasoning === 'high' && fake.requests.some((r) => r.refused) && fake.requests.some((r) => r.model.startsWith(OPUS) && r.continued), `${fell?.model} ${fell?.reasoning}; rows: ${noticesOf(id).join(' | ')}`)
  const still = await turn(id, 'Fable is still out: one more word.')
  check('while Fable is out, the next turn stays on Opus 5.6', still.length > 0 && still.every((r) => r.model.startsWith(OPUS)), still.map((r) => r.model).join(', '))

  // ── 3. Fable's reset passes: once a read after it says so, the next turn runs on Fable ──
  await sleep(Math.max(0, fake.fableOutUntil - Date.now()) + 1_000)
  const resetAt = Date.now()
  const readsAt = fake.usageReads
  // A turn now asks for the read (and still runs on Opus: nothing vouches for Fable yet).
  report.returnTry1 = (await turn(id, 'Past the reset: word 1.')).map((r) => r.model)
  await until('a usage read after the reset', READ_WAIT_MS, () => fake.usageReads > readsAt)
  report.readAfterResetS = Math.round((Date.now() - resetAt) / 1000)
  await sleep(2_000)
  const back = await turn(id, 'Room is back: word 2.')
  report.returnTry2 = back.map((r) => r.model)
  const returned = await meta(id)
  check('with room again, the next turn ran on Fable 5.2 at the same effort', back.length > 0 && back.every((r) => r.model.startsWith(FABLE) && !r.refused) && returned?.model === FABLE && returned.reasoning === 'high', `${back.map((r) => r.model).join(', ')}; ${JSON.stringify(Object.keys(report).filter((k) => k.startsWith('returnTry')).map((k) => report[k]))}`)
  check(`its row says "${backOnWords(FABLE)}"`, noticesOf(id).at(-1) === backOnWords(FABLE), noticesOf(id).join(' | '))

  // ── 4. Fable refuses again: one return a night ──
  fake.fableOutUntil = Date.now() + RESET_IN
  const before = noticesOf(id).length
  await local.request('session.send', { sessionId: id, text: 'Fable refuses again.' })
  await until('the second fallback', 120_000, async () => (await meta(id))?.model === OPUS && noticesOf(id).length > before && noticesOf(id).at(-1) !== backOnWords(FABLE))
  await until('the second fallback settled', 120_000, async () => (await meta(id))?.status === 'idle')
  check('it fell back once more, and its row says it stays on Opus for the night', noticesOf(id).at(-1) === FELL_AGAIN_WORDS, noticesOf(id).at(-1))
  // Its reset passes and a read says Fable has room: inside the night, the thread stays on Opus all the same.
  await sleep(Math.max(0, fake.fableOutUntil - Date.now()) + 1_000)
  const reads2 = fake.usageReads
  await turn(id, 'Past the reset: one word.')
  await until('a usage read after the second reset', READ_WAIT_MS, () => fake.usageReads > reads2)
  await sleep(2_000)
  const held = await turn(id, 'Room inside the night: one word.')
  report.usageReads = fake.usageReads
  check('with Fable back inside the night, the next turn stays on Opus 5.6', held.length > 0 && held.every((r) => r.model.startsWith(OPUS)) && (await meta(id))?.model === OPUS, held.map((r) => r.model).join(', '))

  report.requests = fake.requests
  report.notices = noticesOf(id)
  report.hostLog = readFileSync(inst.log, 'utf8').split('\n').filter((l) => l.includes('[limits]'))
} catch (err) {
  check('the run finished', false, err instanceof Error ? err.message : String(err))
  report.error = String(err)
  report.requests = fake.requests
} finally {
  local.close()
  await stop(inst)
  provider.close()
}
report.failures = failures
writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 2))
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
process.exit(failures ? 1 : 0)
