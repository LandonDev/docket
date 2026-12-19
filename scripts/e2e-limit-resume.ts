/**
 * Threads resume by themselves, for real (docs/agents/provider-traffic.md
 * "Threads resume by themselves"): an isolated headless instance of the
 * BUILT tree (electron-vite preview, fresh userData, its own vault in
 * key-file mode, one account) with a fake Anthropic in place of the real
 * one, real Claude CLIs, driven over the instance's local socket.
 *
 *   1. Three threads answer a first turn.
 *   2. The fake refuses every request with a 429 that names the session
 *      limit and its reset, a few seconds ahead. Each thread's next turn
 *      fails: its meta says which account, which window and when it resets,
 *      and that the host owes it a resume. Nothing resumes while it is out.
 *   3. The reset passes. With no message from anyone, all three threads get
 *      their continue: two finish their turn, each with its one notice row.
 *   4. The third thread's continues are refused again, three times. It is
 *      resumed three times in all; the fourth resume is refused by the cap,
 *      the thread says so in one row and its meta reads `spent`.
 *
 * The resumer's clock is shortened through its two proof seams
 * (TEMP_CODE_LIMIT_TICK_MS, TEMP_CODE_LIMIT_WAITS_MS); the rule is the one
 * the app runs. Nothing here touches the installed app, the box's service,
 * its data, the real vault or a real provider.
 *
 * Run: bun scripts/e2e-limit-resume.ts     (build first: electron-vite build)
 * Report: /tmp/tc-limit-resume/report.json
 */
import './lib/asOwner'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { chromiumEncrypt, deriveChromiumKey } from 'aliax-core/vault'
import { gaveUpWords, RESUME_CAP, resumedWords } from '../src/shared/limitResume'
import { REPO, prepareEnv, sh, sleep } from './lib/packagedApp'
import { stopTree } from './lib/processTree'

prepareEnv()
const OUT = '/tmp/tc-limit-resume'
const ACCOUNT = 'fake@example.com'
const CAP = RESUME_CAP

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

// ── the fake Anthropic: one streamed answer, or the session limit's 429 ──────
interface Seen {
  /** The thread's marker word, found in the request's own conversation. */
  marker: string | null
  at: number
  continued: boolean
  refused: boolean
}
const fake = {
  /** Every request is refused until then: the session window is spent. */
  limitedUntil: 0,
  /** Refusals still owed to one thread's requests, each naming a reset `again` ms ahead. */
  refuse: new Map<string, number>(),
  again: 3_000,
  requests: [] as Seen[]
}
const MARKERS = ['THREAD-A', 'THREAD-B', 'THREAD-C']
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
/** The 429 a spent session window answers with: Anthropic's unified limit headers, and no retry. */
function refuse(res: ServerResponse, until: number): void {
  res.writeHead(429, {
    'content-type': 'application/json',
    'retry-after': String(Math.max(1, Math.ceil((until - Date.now()) / 1000))),
    'x-should-retry': 'false',
    'anthropic-ratelimit-unified-status': 'rejected',
    'anthropic-ratelimit-unified-reset': String(Math.ceil(until / 1000)),
    'anthropic-ratelimit-unified-representative-claim': 'five_hour',
    'anthropic-ratelimit-unified-5h-status': 'rejected',
    'anthropic-ratelimit-unified-5h-reset': String(Math.ceil(until / 1000)),
    'anthropic-ratelimit-unified-5h-utilization': '1.0'
  })
  res.end(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: "You've hit your session limit · resets soon" } }))
}
const provider = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x')
  const json = (status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  if (url.pathname === '/v1/messages' && req.method === 'POST') {
    const text = await readBody(req)
    const body = JSON.parse(text || '{}') as { model?: string }
    const marker = MARKERS.find((m) => text.includes(m)) ?? null
    const seen: Seen = { marker, at: Date.now(), continued: text.includes('<continue-run>'), refused: false }
    fake.requests.push(seen)
    const owed = marker ? (fake.refuse.get(marker) ?? 0) : 0
    if (Date.now() < fake.limitedUntil || owed > 0) {
      seen.refused = true
      if (Date.now() >= fake.limitedUntil && marker) fake.refuse.set(marker, owed - 1)
      return refuse(res, Math.max(fake.limitedUntil, Date.now() + fake.again))
    }
    const model = body.model ?? 'claude-haiku-5-5'
    return sse(res, [
      ['message_start', { type: 'message_start', message: { id: 'msg_fake', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 12, cache_read_input_tokens: 4_000, output_tokens: 1 } } }],
      ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Carried on.' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } }],
      ['message_stop', { type: 'message_stop' }]
    ])
  }
  if (url.pathname === '/v1/messages/count_tokens') return json(200, { input_tokens: 12 })
  if (url.pathname === '/api/oauth/profile') return json(200, { account: { uuid: 'u-fake', email: ACCOUNT }, organization: { uuid: 'org-fake', name: 'Fake' } })
  if (url.pathname === '/api/oauth/usage') {
    const out = Date.now() < fake.limitedUntil
    return json(200, {
      five_hour: { utilization: out ? 100 : 10, resets_at: new Date(out ? fake.limitedUntil : Date.now() + 3_600_000).toISOString() },
      seven_day: { utilization: 20, resets_at: new Date(Date.now() + 86_400_000).toISOString() }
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
  account?: string | null
  canContinue?: boolean
  failure?: { kind: string; account: string | null; summary: string; roomElsewhere?: boolean; limit?: { window?: unknown; resetsAt: number | null }; resume?: { made: number; state: string } } | null
}

const scratch = join(OUT, 'scratch')
mkdirSync(scratch, { recursive: true })
await sh(['git', '-C', scratch, 'init', '-q'], { quiet: true })
writeFileSync(join(scratch, 'README.md'), '# limit resume scratch\n')
await sh(['git', '-C', scratch, 'add', '.'], { quiet: true })
await sh(['git', '-C', scratch, '-c', 'user.email=x@y', '-c', 'user.name=x', 'commit', '-q', '-m', 'init'], { quiet: true })

const report: Record<string, unknown> = { at: new Date().toISOString() }
const inst = launch()
const local = new Local()
try {
  await local.open(inst)
  const metas = async (): Promise<Map<string, Meta>> => new Map((await local.request<Meta[]>('session.list')).map((m) => [m.id, m]))
  const noticesOf = (id: string): string[] => local.rows.flatMap((r) => (r.sessionId === id && r.event.type === 'notice' && r.event.kind === 'limit' ? [r.event.message ?? ''] : []))
  const settled = (id: string, after: number): boolean =>
    local.rows.some((r) => r.sessionId === id && r.seq > after && r.event.type === 'status' && (r.event.status === 'idle' || r.event.status === 'error'))
  const lastSeq = (id: string): number => Math.max(0, ...local.rows.filter((r) => r.sessionId === id).map((r) => r.seq))

  // ── 1. three threads, one answered turn each ──
  const threads: { id: string; marker: string }[] = []
  for (const marker of MARKERS) {
    const { id } = await local.request<{ id: string }>('session.create', { cwd: scratch, provider: 'claude', model: 'claude-haiku-5-5', reasoning: 'low', threadType: 'chat', permission: 'auto', title: `limit resume ${marker}` })
    await local.request('session.subscribe', { sessionId: id })
    threads.push({ id, marker })
    await local.request('session.send', { sessionId: id, text: `${marker}: reply with the single word ready.` })
  }
  await until('three first turns', 180_000, () => threads.every((t) => settled(t.id, 0)))
  const first = await metas()
  check('three threads answered their first turn', threads.every((t) => first.get(t.id)?.status === 'idle' && !first.get(t.id)?.failure), threads.map((t) => first.get(t.id)?.status).join(', '))

  // ── 2. the session limit hits all three ──
  const RESET_IN = 20_000
  const reset = Date.now() + RESET_IN
  fake.limitedUntil = reset
  // Thread A's continues stay refused after the reset: three in all, each with a reset a few seconds on.
  fake.refuse.set('THREAD-A', CAP)
  const marks = new Map(threads.map((t) => [t.id, lastSeq(t.id)]))
  for (const t of threads) await local.request('session.send', { sessionId: t.id, text: `${t.marker}: and now the word steady.` })
  await until('three limit failures', 120_000, async () => {
    const now = await metas()
    return threads.every((t) => now.get(t.id)?.failure?.kind === 'rate_limited' && settled(t.id, marks.get(t.id)!))
  })
  const stopped = await metas()
  report.stopped = threads.map((t) => stopped.get(t.id)?.failure)
  check(
    'each stopped thread says which account, which window and that the host owes it a resume',
    threads.every((t) => {
      const f = stopped.get(t.id)?.failure
      return f?.account === ACCOUNT && f.limit?.window === '5h' && f.resume?.state === 'owed' && f.resume.made === 0
    }),
    JSON.stringify(stopped.get(threads[0].id)?.failure)
  )
  check(
    'and when it resets, within a few seconds of the provider\'s own word',
    threads.every((t) => Math.abs((stopped.get(t.id)?.failure?.limit?.resetsAt ?? 0) - reset) < 5_000),
    threads.map((t) => `${((stopped.get(t.id)?.failure?.limit?.resetsAt ?? 0) - reset) / 1000}s`).join(', ')
  )
  check('nothing resumes while the window is spent', Date.now() < reset && !fake.requests.some((r) => r.continued), `${Math.round((reset - Date.now()) / 1000)} s before the reset`)

  // ── 3. the window resets: with no input, all three go on ──
  const [a, b, c] = threads
  await until('B and C resumed and finished', RESET_IN + 90_000, async () => {
    const now = await metas()
    return [b, c].every((t) => noticesOf(t.id).length >= 1 && !now.get(t.id)?.failure && now.get(t.id)?.status === 'idle')
  })
  for (const t of [b, c]) {
    const resumed = fake.requests.filter((r) => r.marker === t.marker && r.continued)
    check(`${t.marker} went on by itself after the reset, once`, resumed.length >= 1 && resumed.every((r) => r.at >= reset - 1_000 && !r.refused) && noticesOf(t.id).join('|') === resumedWords('limit', 1), `${resumed.length} continue request(s); rows: ${noticesOf(t.id).join(' | ')}`)
  }
  await until('A resumed once', 60_000, () => noticesOf(a.id).length >= 1)
  check('THREAD-A was resumed with the other two', noticesOf(a.id)[0] === resumedWords('limit', 1), noticesOf(a.id)[0])

  // ── 4. the fourth resume is refused by the cap ──
  await until('A told it waits', 120_000, () => noticesOf(a.id).some((m) => m.includes('waiting for you')))
  const told = noticesOf(a.id)
  check(
    `THREAD-A was resumed ${CAP} times and then told it waits`,
    told.join('|') === [...Array.from({ length: CAP }, (_, i) => resumedWords('limit', i + 1)), gaveUpWords('cap', CAP)].join('|'),
    told.join(' | ')
  )
  // Room is back and the resumer keeps looking: a fourth continue would go out now.
  const before = fake.requests.filter((r) => r.marker === a.marker && r.continued).length
  await sleep(12_000)
  const end = await metas()
  check(
    'the fourth resume never goes out, and the meta says the night is spent',
    fake.requests.filter((r) => r.marker === a.marker && r.continued).length === before && noticesOf(a.id).length === told.length && end.get(a.id)?.failure?.resume?.state === 'spent' && end.get(a.id)?.failure?.resume?.made === CAP,
    `${before} continue request(s) for THREAD-A; ${JSON.stringify(end.get(a.id)?.failure?.resume)}`
  )
  check('the other two stayed finished', [b, c].every((t) => end.get(t.id)?.status === 'idle' && !end.get(t.id)?.failure))
  const hostLog = readFileSync(inst.log, 'utf8').split('\n').filter((l) => l.includes('[limits]'))
  report.requests = fake.requests.map((r) => ({ ...r, at: r.at - reset }))
  report.notices = Object.fromEntries(threads.map((t) => [t.marker, noticesOf(t.id)]))
  report.hostLog = hostLog
  for (const line of hostLog) log(line)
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
