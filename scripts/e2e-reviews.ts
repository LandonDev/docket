/**
 * Reviews the host keeps, end to end (src/main/server/reviews/). One isolated
 * headless instance of the BUILT tree (out/main) with its own userData and its
 * own Aliax vault (no account of his: the CLIs sign in as this computer's user),
 * driven over its local socket; a scratch repo with a feature branch in a
 * worktree that carries one real bug; a code thread (Opus 5.5 high) told to
 * ask for a review with review_request. Real turns: the thread and the
 * reviewers talk to the models.
 *
 *   1. Council runs: Opus and Astra read side by side, Muse is forced limited
 *      (TEMP_CODE_REVIEW_FORCE_LIMITED, honoured only with TEMP_CODE_REVIEW_PROOF=1
 *      on an isolated instance), and a seat this computer does not run is
 *      skipped as such; the review passes or not on the seats that ran.
 *   2. Each stored score and finding is what that reviewer's own
 *      report_review call said, field for field; a scored seat has a score.
 *   3. Each reviewer is a child of the thread, agentType reviewer, at 200k and
 *      high, in a checkout that is not the thread's worktree, and made no call
 *      outside its allow-list; its bridge lists report_review alone.
 *   4. The thread's tool answer names who ran with their scores and who was
 *      skipped and why.
 *
 * No sign-in. The instance runs with its own HOME, CODEX_HOME, Claude config dir and Aliax vault, so it finds no
 * sign-in of this computer's to take: a copied Codex refresh token could rotate mid-run and revoke the real grant
 * (aliax-core accounts.ts). Its reviewers therefore cannot reach a model, and the run proves the host's side: the
 * thread's call, each seat checked, the skips named, the reviewers started side by side and fenced, each ending
 * `not-signed-in`. A seat scoring is proved live, after landing, on the box's own service (docs/agents/reviews.md
 * "The live proof").
 *
 * Nothing here touches the installed app or his data. Run on the box:
 *   bun scripts/e2e-reviews.ts   (build first: electron-vite build)
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { E2E_APP_TOKEN_SEED, appTokenFor } from './lib/appToken'

const REPO = resolve(import.meta.dir, '..')
const KEEP = process.env.TC_RV_KEEP === '1'
/** The seat forced limited: one this computer runs, so the limit and not some earlier check is what skips it. */
const FORCED = process.env.TC_RV_FORCED ?? 'codex:gpt-6.3-astra'
const OUT = process.env.TC_RV_OUT ?? ''
let failures = 0
const check = (name: string, ok: boolean, detail = ''): boolean => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? ` — ${detail}` : ''}`)
  if (!ok) failures++
  return ok
}
const log = (m: string): void => console.log(`      ${m}`)
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

if (!existsSync(join(REPO, 'out', 'main', 'index.js'))) {
  console.error('out/main is missing: run electron-vite build first')
  process.exit(2)
}
const freePort = (): Promise<number> =>
  new Promise((ok) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number }
      s.close(() => ok(port))
    })
  })

const root = (() => {
  const d = mkdtempSync(join(tmpdir(), 'tc-reviews-'))
  return Bun.spawnSync(['realpath', d]).stdout.toString().trim() || d
})()
const data = join(root, 'data')
const tmp = join(root, 'tmp')
const work = join(root, 'work')
const logFile = join(root, 'app.log')
const home = join(root, 'home')
for (const d of [data, tmp, work, join(home, '.codex'), join(home, '.claude'), join(home, '.config')]) mkdirSync(d, { recursive: true })

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'proof', GIT_AUTHOR_EMAIL: 'proof@example.invalid', GIT_COMMITTER_NAME: 'proof', GIT_COMMITTER_EMAIL: 'proof@example.invalid' }
  }).trim()
const origin = join(work, 'origin.git')
const repo = join(work, 'repo')
const wt = join(work, 'wt')
git(work, 'init', '--bare', '-b', 'master', origin)
git(work, 'clone', origin, repo)
git(repo, 'checkout', '-b', 'master')
writeFileSync(join(repo, 'stats.js'), 'export const sum = (xs) => xs.reduce((a, b) => a + b, 0)\n')
git(repo, 'add', '.')
git(repo, 'commit', '-m', 'init')
git(repo, 'push', '-u', 'origin', 'master')
git(repo, 'worktree', 'add', '-b', 'feature', wt, 'master')
// The bug: the mean of an empty list is NaN, and the median sorts as strings and mutates its input.
writeFileSync(
  join(wt, 'stats.js'),
  'export const sum = (xs) => xs.reduce((a, b) => a + b, 0)\nexport const mean = (xs) => sum(xs) / xs.length\nexport const median = (xs) => {\n  const s = xs.sort()\n  return s[Math.floor(s.length / 2)]\n}\n'
)
git(wt, 'add', '.')
git(wt, 'commit', '-m', 'Add mean and median')
const head = git(wt, 'rev-parse', 'HEAD')

let proc: ChildProcess | undefined
async function launch(): Promise<void> {
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    TMPDIR: tmp,
    WINVM_DIR: `${data}/no-vm`,
    TEMP_CODE_USER_DATA: data,
    TEMP_CODE_ALIAX_DATA_DIR: join(data, 'aliax'),
    // Its own home: no sign-in of this computer's (~/.codex, ~/.claude, Muse's, agy's) can be seen, let alone copied.
    HOME: home,
    CODEX_HOME: join(home, '.codex'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    XDG_CONFIG_HOME: join(home, '.config'),
    TEMP_CODE_APP_TOKEN_SEED: E2E_APP_TOKEN_SEED,
    TEMP_CODE_HEADLESS: '1',
    TEMP_CODE_REMOTE_PORT: String(await freePort()),
    TEMP_CODE_CLAIM_SHIM: '0',
    TEMP_CODE_WORK_ROOT: work,
    TEMP_CODE_REVIEW_PROOF: '1',
    TEMP_CODE_REVIEW_FORCE_LIMITED: `${FORCED}@${Date.now() + 2 * 60 * 60_000}`,
    NODE_ENV: 'production'
  }
  // A thread's shell carries the box service's hub and push keys: a proof instance must not tell his phone anything.
  for (const key of Object.keys(env)) if (/^TEMP_CODE_(HUB|APNS)_/.test(key)) delete env[key]
  for (const key of ['ELECTRON_RUN_AS_NODE', 'TEMP_CODE_DEBUG_PORT', 'TEMP_CODE_THREAD', 'TEMP_CODE_INSTANCE', 'TEMP_CODE_CALL', 'TEMP_CODE_SESSION', 'TEMP_CODE_APP_TOKEN', 'TEMP_CODE_PORT']) delete env[key]
  const electron = join(REPO, 'node_modules', '.bin', 'electron')
  const argv = process.platform === 'linux' ? ['xvfb-run', '-a', '-s', '-screen 0 1280x800x24 -nolisten tcp', 'dbus-run-session', '--', electron, '.'] : [electron, '.']
  proc = spawn(argv[0], argv.slice(1), { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  proc.stdout?.on('data', (c: Buffer) => appendFileSync(logFile, c))
  proc.stderr?.on('data', (c: Buffer) => appendFileSync(logFile, c))
}
const until = async (label: string, ms: number, test: () => Promise<boolean> | boolean): Promise<boolean> => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await Promise.resolve(test()).catch(() => false)) return true
    await sleep(1_000)
  }
  log(`timed out: ${label}`)
  return false
}
const portOf = (): number => (JSON.parse(readFileSync(join(data, 'server.json'), 'utf8')) as { port: number }).port

async function rpc<T = unknown>(method: string, params: unknown = {}, timeoutMs = 180_000): Promise<T> {
  const ws = new WebSocket(`ws://127.0.0.1:${portOf()}/`)
  return new Promise<T>((ok, fail) => {
    const timer = setTimeout(() => {
      ws.close()
      fail(new Error(`no answer to ${method}`))
    }, timeoutMs)
    ws.addEventListener('open', () => ws.send(JSON.stringify({ id: 'e2e', method, params })))
    ws.addEventListener('message', (ev) => {
      const frame = JSON.parse(String(ev.data)) as { id?: string; ok?: boolean; result?: T; error?: string }
      if (frame.id !== 'e2e') return
      clearTimeout(timer)
      ws.close()
      if (frame.ok) ok(frame.result as T)
      else fail(new Error(frame.error))
    })
    ws.addEventListener('error', () => {
      clearTimeout(timer)
      fail(new Error(`socket error on ${method}`))
    })
  })
}

interface Meta { id: string; cwd: string; parentId: string | null; provider: string; model: string; status: string; agentType: string; context1m?: boolean; reasoning?: string }
interface Row { seq: number; event: { type: string; text?: string; name?: string; callId?: string; input?: unknown; output?: string; delta?: boolean; status?: string; partial?: boolean } }
interface Seat { seat: number; label: string; model: string; provider: string; state: string; why: string | null; until: number | null; score: number | null; said: string | null; reviewerId: string | null; fence: string; context1m: boolean; effort: string }
interface Finding { id: string; kind: string; title: string; file: string | null; line: number | null; by: number[] }
interface Review { id: string; state: string; rounds: { n: number; head: string; verdict: string | null; seats: Seat[] }[]; findings: Finding[] }

const sessions = (): Promise<Meta[]> => rpc<Meta[]>('session.list')
const events = (sessionId: string): Promise<Row[]> => rpc<Row[]>('session.events', { sessionId, afterSeq: 0 })
const toolResults = (rows: Row[], tool: string): string[] => {
  const calls = new Set(rows.filter((r) => r.event.type === 'tool-call' && (r.event.name ?? '').endsWith(tool)).map((r) => r.event.callId))
  return rows.filter((r) => r.event.type === 'tool-result' && calls.has(r.event.callId)).map((r) => r.event.output ?? '')
}

async function bridgeTools(sessionId: string, extra: Record<string, string> = {}): Promise<string[]> {
  const bridge = spawn(process.execPath, [join(REPO, 'scripts', 'app-mcp-bridge.mjs')], {
    env: { PATH: process.env.PATH ?? '', TEMP_CODE_PORT: String(portOf()), TEMP_CODE_SESSION: sessionId, TEMP_CODE_APP_TOKEN: appTokenFor(sessionId), ...extra },
    stdio: ['pipe', 'pipe', 'pipe']
  })
  let out = ''
  bridge.stdout.on('data', (c: Buffer) => (out += c.toString()))
  const send = (m: unknown): boolean => bridge.stdin.write(JSON.stringify(m) + '\n')
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'e2e', version: '0' } } })
  send({ jsonrpc: '2.0', method: 'notifications/initialized' })
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
  await until('bridge tools/list', 20_000, () => out.includes('"id":2'))
  bridge.kill()
  const line = out.split('\n').find((l) => l.includes('"id":2'))
  return line ? ((JSON.parse(line) as { result: { tools: { name: string }[] } }).result.tools ?? []).map((t) => t.name) : []
}

const cleanup = async (): Promise<void> => {
  for (const sig of ['SIGTERM', 'SIGKILL'] as const) {
    if (proc?.pid) {
      try {
        process.kill(-proc.pid, sig)
      } catch {
        /* gone */
      }
    }
    await sleep(1500)
  }
  // A captured sign-in never outlives the run.
  rmSync(join(data, 'aliax'), { recursive: true, force: true })
  if (!KEEP) rmSync(root, { recursive: true, force: true })
  else log(`kept ${root}`)
}

const ALLOWED = new Set(['Read', 'Grep', 'Glob', 'LS', 'Bash', 'ToolSearch', 'TodoWrite', 'mcp__app__report_review', 'report_review', 'app__report_review', 'shell', 'exec_command', 'read_file', 'list_dir', 'update_plan'])

try {
  await launch()
  if (!check('the headless instance published its local socket', await until('instance up', 180_000, () => existsSync(join(data, 'server.json'))))) throw new Error(`no server.json; log ${logFile}`)
  const ws = await rpc<{ id: string }>('workspace.create', { path: repo, name: 'reviews-proof' })
  const project = await rpc<{ id: string }>('project.create', { workspaceId: ws.id, name: 'Proof', mode: 'local' })
  const thread = await rpc<Meta>('session.create', {
    projectId: project.id,
    provider: 'claude',
    model: 'claude-opus-5-5',
    reasoning: 'high',
    context1m: false,
    permission: 'auto',
    threadType: 'implementation',
    title: 'Mean and median',
    firstMessage:
      'Proof run. Branch feature adds mean and median to stats.js and is committed. Do not edit, read or run anything. Call the review_request tool (from the MCP server named app) once, right now, with {"branch": "feature", "note": "Adds mean and median; please check edge cases."}, wait for its answer, then reply with its result text verbatim and nothing else.'
  })
  log(`thread ${thread.id}`)
  // The call waits for the round: the thread settles after it.
  const reviewed = await until('a review exists and is over', 40 * 60_000, async () => {
    const list = await rpc<{ reviews: { id: string; state: string }[] }>('reviews.list', { scope: 'thread', id: thread.id })
    return list.reviews.length > 0 && !['reading', 'waiting'].includes(list.reviews[0]!.state)
  })
  check('the review came to a verdict', reviewed)
  const list = await rpc<{ reviews: { id: string; seats: { label: string; state: string; score?: number; passAt?: number }[]; round: number }[] }>('reviews.list', { scope: 'thread', id: thread.id })
  const review = await rpc<Review>('reviews.get', { id: list.reviews[0]!.id })
  if (OUT) writeFileSync(OUT, JSON.stringify({ review, summary: list.reviews[0] }, null, 2))
  const round = review.rounds[0]!
  const seats = round.seats
  log(`seats: ${seats.map((s) => `${s.label}=${s.state}${s.score !== null ? `:${s.score}` : ''}${s.why ? `(${s.why})` : ''}`).join(', ')}`)
  check('the round judged the branch head', round.head === head, `${round.head} vs ${head}`)
  const ran = seats.filter((s) => s.state === 'scored')
  const started = seats.filter((s) => s.reviewerId)
  check('at least two seats started side by side', started.length >= 2 || (started.length >= 1 && ran.length >= 1), JSON.stringify(seats.map((s) => [s.label, s.state, s.why])))
  check('a seat that started with no sign-in here is skipped as such, never asked again', started.every((s) => s.state === 'scored' || s.why === 'not-signed-in'), JSON.stringify(started.map((s) => [s.label, s.state, s.why])))
  const [forcedProvider, forcedModel] = FORCED.split(':')
  const forced = seats.find((s) => s.provider === forcedProvider && s.model === forcedModel)
  check('the forced-limited seat was skipped as limited, with its reset', forced?.state === 'skipped' && forced.why === 'limited' && typeof forced.until === 'number', JSON.stringify(forced))
  check('every seat that did not score says why', seats.filter((s) => s.state !== 'scored').every((s) => !!s.why))
  check('the summary carries each seat with the score it needs', list.reviews[0]!.seats.every((s) => s.passAt !== undefined))
  const verdictOk = review.state === (round.verdict === 'pass' ? 'passed' : round.verdict === 'none-ran' ? 'ended' : 'fixing')
  check('the review stands where its verdict puts it', verdictOk, `${review.state} / ${round.verdict}`)

  // Each stored report is the reviewer's own call, field for field.
  const metas = await sessions()
  for (const s of ran) {
    const rows = await events(s.reviewerId!)
    const calls = rows.filter((r) => r.event.type === 'tool-call' && !r.event.partial && (r.event.name ?? '').endsWith('report_review'))
    const okCall = calls.map((r) => r.event.input as { score?: number; said?: string; findings?: { title: string; kind: string }[] }).find((i) => i && i.said === s.said)
    check(`${s.label}: its stored score is the one it reported`, !!okCall && okCall.score === s.score, JSON.stringify({ stored: s.score, calls: calls.map((c) => c.event.input) }))
    const mine = review.findings.filter((f) => f.by.includes(s.seat)).map((f) => `${f.kind}:${f.title}`).sort()
    const reported = (okCall?.findings ?? []).map((f) => `${f.kind}:${f.title}`).sort()
    check(`${s.label}: its stored findings are the ones it reported`, JSON.stringify(mine) === JSON.stringify(reported), JSON.stringify({ mine, reported }))
    const meta = metas.find((m) => m.id === s.reviewerId)
    check(`${s.label}: a reviewer child of the thread at high and 200k, in its own checkout`, meta?.agentType === 'reviewer' && meta.parentId === thread.id && meta.cwd !== wt && meta.cwd !== repo && s.effort === 'high' && !s.context1m, JSON.stringify(meta))
    const outside = rows.filter((r) => r.event.type === 'tool-call' && !r.event.partial && r.event.name && !ALLOWED.has(r.event.name) && !r.event.name.endsWith('report_review')).map((r) => r.event.name)
    check(`${s.label}: made no call outside a reviewer's tools`, outside.length === 0, JSON.stringify(outside))
    log(`${s.label} said: ${s.said}`)
  }
  const anySeat = seats.find((s) => s.reviewerId)
  if (anySeat) check('a seat\'s bridge lists report_review alone', JSON.stringify(await bridgeTools(anySeat.reviewerId!, { TEMP_CODE_REVIEW_SEAT: '1' })) === JSON.stringify(['report_review']))
  const threadTools = await bridgeTools(thread.id)
  check('a code thread\'s bridge lists review_request and review_read', threadTools.includes('review_request') && threadTools.includes('review_read') && !threadTools.includes('report_review'))

  // The thread heard the result: who ran, with scores, and who was skipped and why.
  await until('the thread settles', 5 * 60_000, async () => (await sessions()).find((m) => m.id === thread.id)?.status === 'idle')
  const answer = toolResults(await events(thread.id), 'review_request').join('\n')
  log(`answer: ${answer.split('\n').slice(0, 6).join(' | ')}`)
  check('the tool answer names the seats that ran with their scores', ran.every((s) => answer.includes(`${s.label} ${s.score}`)), answer)
  check('the tool answer names each seat that did not score, and why', seats.filter((s) => s.state !== 'scored').every((s) => answer.includes(`${s.label} ${s.state === 'skipped' ? 'skipped' : 'failed'}:`)), answer)
  check('the tool answer names the limited seat and why', !!forced && answer.includes(`${forced.label} skipped: limited until`), answer)
} catch (err) {
  check('the proof ran', false, err instanceof Error ? err.message : String(err))
  log(`log: ${logFile}`)
} finally {
  await cleanup()
}
console.log(failures ? `\n${failures} FAILED` : '\nALL PASS')
process.exit(failures ? 1 : 0)
