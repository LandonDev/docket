/**
 * A Codex CLI behind Docket's own gateway, before its version becomes the
 * floor (scripts/box/85-temp-code.sh MIN_CODEX). Every Codex thread on a host
 * reaches OpenAI through the gateway's per-thread https port, so a new CLI is
 * proven there, not only straight against chatgpt.com.
 *
 * What runs: the real `GatewayCore` (gatewayCore.ts: the scoped https port,
 * the path rewrite, the 426 on a WebSocket upgrade, aliax-core's forward)
 * with a control plane of this script's own that answers one account from a
 * copied Codex sign-in, the CLI's `app-server` on a scratch CODEX_HOME that
 * trusts the port's CA (CODEX_CA_CERTIFICATE), and the driver's own boot
 * frames (drivers/codex.ts): initialize → thread/start with `chatgpt_base_url`
 * in its config → model/list → account/rateLimits/read → thread/goal/get →
 * turn/start. Then, per model:
 *   1. model/list names the newest model (`--expect`, default gpt-6.3-astra).
 *   2. A turn reaches the upstream through the gateway and ends. With the
 *      account out of usage the server refuses it before sampling: that
 *      refusal must read as a limit (limitText.ts, failureKind.ts), never a
 *      network or protocol fault. With room, the turn must answer PONG.
 *   3. Every request the CLI sent the port, with its status, and every
 *      WebSocket upgrade the port refused (426), so a transport change shows.
 *   4. Every request the app-server sent the client (the driver answers none
 *      of `currentTime/read`'s kind any more).
 *   5. A case named `<model>:<effort>:large` starts the thread as one with the
 *      row's large window (`largeWindowConfig`, the driver's own), and passes
 *      only when Codex reports a window past 800k.
 *
 * A case at the `persistent` effort (`gpt-6.3-astra:persistent`) is the live
 * proof of persistent mode (docs/agents/provider-traffic.md "Persistent mode",
 * "What waits for a live turn"). No such turn could run before the one Codex
 * account's reset (Mon Dec 14 2026, 10:04 PM Central); run it after. It asks
 * the model to sleep 90 s, say AWAKE while it works, read the time and end
 * with DONE, and records what was only read so far:
 *   a. the `sleep` item and its `durationMs` (the driver's wait phase);
 *   b. `--steer`: a `turn/steer` 20 s into the sleep, and how long after it
 *      the sleep ended (does input wake it, as the tool's text says);
 *   c. how the message it sends while working arrives (`send_message_to_user_async`:
 *      an agentMessage with `delivery` or `phase`, another item, or a request
 *      of the app-server's), every item type and server request by name;
 *   d. `--stop`: `turn/interrupt` 20 s into the sleep ends the turn as
 *      interrupted and no turn starts by itself in the 30 s after;
 *   e. the stream held through the sleep: no request failed at the network,
 *      and how long the longest /responses call stayed open.
 * Its frames land in frames-<model>-persistent.jsonl, scrubbed: copy them to
 * src/main/server/drivers/fixtures/codex/ and replay them in codex-astra.test.ts.
 *
 * Run: bun --preload scripts/lib/electron-stub.ts scripts/e2e-codex-cli-gateway.ts \
 *        [--codex <bin>] [--auth <auth.json>] [--expect <model>] [--steer] [--stop] [model:effort[:large] ...]
 * Defaults: `codex` on PATH, ~/.codex/auth.json, gpt-6.3-astra:low gpt-6.2-astra:low.
 * Install a CLI to try in a scratch prefix (npm i --prefix /tmp/codex-x @openai/codex@<v>).
 * Report: /tmp/tc-codex-cli-gateway/report.json and gateway.log. The sign-in
 * copy is deleted on exit; the report carries no token, account id or email.
 * Nothing here touches a running app, its data, its vault or its Codex.
 */
import { spawn, execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { configure, type Credential, type RouteScope } from 'aliax-core'
import { GatewayCore, type ControlPlane } from '../src/main/server/gatewayCore'
import { makeCertificate } from '../src/main/server/tls'
import { limitField } from '../src/main/server/limitText'
import { failureKindOf, type GatewayRefusal } from '../src/main/server/failureKind'
import { largeWindowConfig } from '../src/main/server/drivers/codex'

const OUT = '/tmp/tc-codex-cli-gateway'
const ACCOUNT = 'the-one-codex-account'
const arg = (name: string): string | null => {
  const i = process.argv.indexOf(name)
  return i > 0 ? (process.argv[i + 1] ?? null) : null
}
const CODEX = arg('--codex') ?? 'codex'
const AUTH = arg('--auth') ?? join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'auth.json')
const EXPECT = arg('--expect') ?? 'gpt-6.3-astra'
/** A persistent case: steer into the sleep, or stop the turn in it. */
const STEER = process.argv.includes('--steer')
const STOP = process.argv.includes('--stop')
const PERSISTENT_PROMPT =
  'This is a test of persistent mode. Do exactly this, in order: 1) sleep for 90 seconds with your clock tool; 2) send me the single word AWAKE as a message while you keep working (not as your final answer); 3) read the current time with your clock tool; 4) end the turn with the single word DONE.'
/** Flags that take no value: the word after one is a case, not its value. */
const BARE = new Set(['--steer', '--stop'])
const positional = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && (!all[i - 1]?.startsWith('--') || BARE.has(all[i - 1]!)))
const CASES = (positional.length ? positional : ['gpt-6.3-astra:low', 'gpt-6.2-astra:low']).map((c) => {
  const [model, effort = 'low', size] = c.split(':')
  return { model: model!, effort, large: size === 'large' }
})

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })
const HOME = join(OUT, 'codex-home')
mkdirSync(HOME, { recursive: true })
const tokens = JSON.parse(readFileSync(AUTH, 'utf8')).tokens as { access_token: string; account_id?: string }
copyFileSync(AUTH, join(HOME, 'auth.json'))
chmodSync(join(HOME, 'auth.json'), 0o600)
writeFileSync(join(HOME, 'config.toml'), '')
const secrets = [tokens.access_token, tokens.account_id].filter((s): s is string => !!s)
/** No token, account id or email leaves this script. */
const scrub = (text: string): string => secrets.reduce((t, s) => t.split(s).join('<redacted>'), text).replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<email>')

let failures = 0
const check = (name: string, ok: boolean, detail = ''): boolean => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
  return ok
}

// ── the gateway: Docket's byte path, a control plane of one account ──────────
const gatewayLog: string[] = []
const log = console.log
console.log = (...parts: unknown[]) => {
  const line = parts.map(String).join(' ')
  if (line.startsWith('[gateway]')) gatewayLog.push(scrub(line))
  log(...parts)
}
const responses: { path: string; status: number; limited: boolean }[] = []
const network: string[] = []
const credential: Credential = { authorization: `Bearer ${tokens.access_token}`, extraHeaders: tokens.account_id ? { 'chatgpt-account-id': tokens.account_id } : {} }
const control: ControlPlane = {
  credentialFor: async () => credential,
  profilesKnown: async () => [ACCOUNT],
  pinned: async () => ACCOUNT,
  usageReport: async () => undefined,
  usage: async () => [],
  substitute: async () => null,
  onUnauthorized: async () => null,
  observeLimit: (_s, _n, limit) => gatewayLog.push(`[proof] limit charged: ${JSON.stringify(limit)}`),
  pin: async () => {},
  onResponse: (info) => responses.push({ path: info.path, status: info.status, limited: info.status === 429 }),
  onRouted: () => {},
  onFailedOver: () => {},
  onError: (m) => gatewayLog.push(`[proof] gateway error: ${scrub(m)}`),
  onNetwork: (info) => network.push(scrub(`${info.path}: ${info.error}`))
}
configure({
  dataDir: join(OUT, 'aliax-none'),
  fetch: (input, init) => fetch(input, init),
  secrets: { mode: 'fileKey', path: join(OUT, 'aliax-none', 'none') },
  // Standby: nothing here refreshes or writes a sign-in.
  role: () => 'standby'
})
await makeCertificate(join(OUT, 'tls'), 'Docket proof CA')
const core = new GatewayCore({ control, tls: { cert: readFileSync(join(OUT, 'tls', 'cert.pem')), key: readFileSync(join(OUT, 'tls', 'key.pem')) }, trace: true, label: '[gateway]' })
await core.listen(0)

// ── one app-server per case, driven with the driver's frames ─────────────────
interface Frame { at: number; dir: 'in' | 'out'; kind: 'request' | 'response' | 'notify' | 'server-request'; method?: string; id?: number | string; body: unknown }
const version = execFileSync(CODEX, ['--version'], { encoding: 'utf8' }).trim()
console.log(`codex: ${version}`)
const report: Record<string, unknown> = { version, at: new Date().toISOString(), cases: [] as unknown[] }

for (const { model, effort, large } of CASES) {
  console.log(`\n── ${model} (${effort}) ──`)
  const thread = `proof-${model}-${Date.now().toString(36)}`
  const scope: RouteScope = { thread, account: ACCOUNT, pin: true, model }
  const port = await core.scopedCodexPort(thread, scope)
  const endpoint = `https://127.0.0.1:${port}/codex`
  const firstLog = gatewayLog.length
  const firstResponse = responses.length
  const env: NodeJS.ProcessEnv = { ...process.env, CODEX_HOME: HOME, CODEX_CA_CERTIFICATE: join(OUT, 'tls', 'ca.pem') }
  for (const k of Object.keys(env)) if (/^TEMP_CODE_(HUB|APNS)_/.test(k)) delete env[k]
  const proc = spawn(CODEX, ['app-server'], { stdio: ['pipe', 'pipe', 'pipe'], env, cwd: OUT })
  const t0 = Date.now()
  const frames: Frame[] = []
  const stderr: string[] = []
  proc.stderr.on('data', (d) => stderr.push(scrub(String(d))))
  let nextId = 1
  const pending = new Map<number, { ok: (r: unknown) => void; no: (e: Error) => void }>()
  const notes: { method: string; params: Record<string, unknown> }[] = []
  const waiters: (() => void)[] = []
  const request = (method: string, params: unknown, timeoutMs = 30_000): Promise<unknown> => {
    const id = nextId++
    frames.push({ at: Date.now() - t0, dir: 'out', kind: 'request', method, id, body: params })
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    return new Promise((ok, no) => {
      const timer = setTimeout(() => no(new Error(`${method} timed out after ${timeoutMs} ms`)), timeoutMs)
      pending.set(id, { ok: (r) => (clearTimeout(timer), ok(r)), no: (e) => (clearTimeout(timer), no(e)) })
    })
  }
  createInterface({ input: proc.stdout }).on('line', (line) => {
    let msg: { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string } }
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (msg.method && msg.id !== undefined) {
      // A request of the app-server's own: the driver answers approvals and questions; nothing else is owed.
      frames.push({ at: Date.now() - t0, dir: 'in', kind: 'server-request', method: msg.method, id: msg.id, body: msg.params })
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'not handled by the proof' } }) + '\n')
    } else if (msg.method) {
      frames.push({ at: Date.now() - t0, dir: 'in', kind: 'notify', method: msg.method, body: msg.params })
      notes.push({ method: msg.method, params: msg.params ?? {} })
      waiters.splice(0).forEach((w) => w())
    } else if (typeof msg.id === 'number') {
      frames.push({ at: Date.now() - t0, dir: 'in', kind: 'response', id: msg.id, body: msg.result ?? msg.error })
      const p = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) p?.no(new Error(msg.error.message ?? 'error'))
      else p?.ok(msg.result)
    }
  })
  const until = (pred: () => boolean, ms: number): Promise<boolean> =>
    new Promise((resolve) => {
      const done = (v: boolean): void => (clearTimeout(timer), resolve(v))
      const timer = setTimeout(() => done(pred()), ms)
      const look = (): void => (pred() ? done(true) : void waiters.push(look))
      look()
    })
  const boot: Record<string, string> = {}
  const step = async <T>(method: string, params: unknown): Promise<T | null> => {
    try {
      const r = (await request(method, params)) as T
      boot[method] = 'ok'
      return r
    } catch (e) {
      boot[method] = (e as Error).message
      return null
    }
  }
  const out: Record<string, unknown> = { model, effort, large, port }
  try {
    await step('initialize', { clientInfo: { name: 'temp-code', title: 'temp-code', version: '0.1.0' } })
    const started = await step<{ thread?: { id?: string } }>('thread/start', {
      cwd: OUT,
      model,
      approvalPolicy: 'never',
      sandbox: 'read-only',
      config: {
        features: { default_mode_request_user_input: true, multi_agent: false, multi_agent_v2: false },
        chatgpt_base_url: endpoint,
        ...(large ? largeWindowConfig({ model, context1m: true }) : {})
      }
    })
    const threadId = started?.thread?.id
    const list = await step<{ data?: { model?: string; id?: string; supportedReasoningEfforts?: { reasoningEffort?: string }[] }[] }>('model/list', {})
    const ids = (list?.data ?? []).map((m) => m.model ?? m.id ?? '')
    out.modelList = ids
    const row = list?.data?.find((m) => (m.model ?? m.id) === model)
    out.efforts = row?.supportedReasoningEfforts?.map((e) => e.reasoningEffort)
    check(`${model}: model/list names ${EXPECT}`, ids.includes(EXPECT), ids.slice(0, 6).join(', '))
    await step('account/rateLimits/read', {})
    if (threadId) await step('thread/goal/get', { threadId })
    check(`${model}: boot answered`, Object.values(boot).every((v) => v === 'ok') && !!threadId, JSON.stringify(boot))
    if (threadId) {
      const persistent = effort === 'persistent'
      check(`${model}: model/list offers the effort`, !persistent || !!out.efforts?.toString().includes('persistent'), String(out.efforts))
      const turnAt = Date.now()
      await step('turn/start', { threadId, input: [{ type: 'text', text: persistent ? PERSISTENT_PROMPT : 'Reply with exactly: PONG' }], effort })
      if (persistent) {
        const itemOf = (n: { method: string; params: Record<string, unknown> }) => n.params.item as { type?: string; id?: string; durationMs?: number } | undefined
        const sleepStart = (): boolean => notes.some((n) => n.method === 'item/started' && itemOf(n)?.type === 'sleep')
        const slept = await until(sleepStart, 180_000)
        const sleepItem = itemOf(notes.find((n) => n.method === 'item/started' && itemOf(n)?.type === 'sleep') ?? { method: '', params: {} })
        const sleepAt = Date.now()
        out.sleep = slept ? { durationMs: sleepItem?.durationMs ?? null, afterMs: sleepAt - turnAt } : null
        if (slept && (STEER || STOP)) {
          await new Promise((r) => setTimeout(r, 20_000))
          const turnId = String((notes.find((n) => n.method === 'turn/started')?.params.turn as { id?: string } | undefined)?.id ?? '')
          const sentAt = Date.now()
          if (STEER) await step('turn/steer', { threadId, expectedTurnId: turnId, input: [{ type: 'text', text: 'A note from the test while you sleep: carry on as asked.' }] })
          else await step('turn/interrupt', { threadId, turnId })
          const woke = await until(() => notes.some((n) => n.method === 'item/completed' && itemOf(n)?.type === 'sleep') || notes.some((n) => n.method === 'turn/completed'), 30_000)
          out[STEER ? 'steer' : 'stop'] = { sentAfterSleepMs: sentAt - sleepAt, endedTheSleep: woke, afterMs: woke ? Date.now() - sentAt : null }
        }
      }
      const ended = await until(() => notes.some((n) => n.method === 'turn/completed'), persistent ? 600_000 : 120_000)
      if (persistent) {
        const items = notes.filter((n) => n.method === 'item/completed').map((n) => n.params.item as Record<string, unknown>)
        // Every item type by name, and each agent message with the fields that say how it was delivered.
        out.itemTypes = [...new Set(items.map((i) => String(i.type)))]
        out.messages = items.filter((i) => i.type === 'agentMessage').map((i) => ({ text: String(i.text ?? '').slice(0, 80), phase: i.phase ?? null, delivery: i.delivery ?? null, keys: Object.keys(i) }))
        const selfStarted = notes.filter((n) => n.method === 'turn/started').length
        const status = (notes.find((n) => n.method === 'turn/completed')?.params.turn as { status?: string } | undefined)?.status
        check(`${model}: the model slept`, !!out.sleep, JSON.stringify(out.sleep))
        if (STOP) {
          // His Stop: the turn ends interrupted, and nothing goes on by itself after.
          const again = await until(() => notes.filter((n) => n.method === 'turn/started').length > selfStarted, 30_000)
          check(`${model}: a stop in the sleep ends the turn`, ended && status === 'interrupted', `status=${status}`)
          check(`${model}: no turn starts by itself after the stop`, !again)
        } else {
          check(`${model}: the turn ended by itself`, ended && status === 'completed', `status=${status}`)
          check(`${model}: it spoke while working`, (out.messages as { text: string }[]).some((m) => /AWAKE/.test(m.text)) || (out.itemTypes as string[]).some((t) => /message|dynamic/i.test(t) && t !== 'agentMessage'), JSON.stringify(out.messages))
          if (STEER) check(`${model}: a steer ended the sleep early`, !!(out.steer as { endedTheSleep?: boolean } | undefined)?.endedTheSleep, JSON.stringify(out.steer))
        }
        out.turnMs = Date.now() - turnAt
      }
      const done = notes.find((n) => n.method === 'turn/completed')?.params.turn as { status?: string; error?: { message?: string; codexErrorInfo?: unknown } } | undefined
      const error = notes.find((n) => n.method === 'error')?.params as { error?: { message?: string; codexErrorInfo?: unknown }; message?: string } | undefined
      const message = String(error?.message ?? error?.error?.message ?? done?.error?.message ?? '')
      const answer = notes
        .filter((n) => n.method === 'item/completed')
        .map((n) => (n.params.item as { type?: string; text?: string } | undefined))
        .filter((i) => i?.type === 'agentMessage')
        .map((i) => i!.text)
        .join(' ')
      const sampling = responses.slice(firstResponse).filter((r) => /\/responses$/.test(r.path))
      const last = sampling.at(-1) ?? null
      const refusal: GatewayRefusal | null = last && last.status >= 400 ? { status: last.status, code: null, account: ACCOUNT } : null
      const limit = limitField('codex', message).limit ?? null
      const kind = message ? failureKindOf({ message, provider: 'codex', model, account: ACCOUNT, accountKnown: true, limit, modelVisible: true, gateway: refusal }) : null
      Object.assign(out, { ended, status: done?.status, codexErrorInfo: error?.error?.codexErrorInfo ?? done?.error?.codexErrorInfo ?? null, message: scrub(message), answer, sampling, limit, kind })
      check(`${model}: the sampling call went through the gateway`, sampling.length > 0, sampling.map((r) => `${r.path} → ${r.status}`).join(', '))
      if (large) {
        const windows = notes
          .filter((n) => n.method === 'thread/tokenUsage/updated')
          .map((n) => (n.params.tokenUsage as { modelContextWindow?: number } | undefined)?.modelContextWindow ?? 0)
        out.window = Math.max(0, ...windows)
        check(`${model}: Codex runs the large window`, (out.window as number) > 800_000, `asked ${JSON.stringify(largeWindowConfig({ model, context1m: true }))}, reported ${out.window}`)
      }
      if (/PONG/.test(answer) || (persistent && !message)) check(`${model}: the turn answered`, true, answer)
      else check(`${model}: the refusal reads as a limit`, ended && (kind === 'rate_limited' || kind === 'quota') && !!limit, `kind=${kind} limit=${JSON.stringify(limit)} info=${JSON.stringify(out.codexErrorInfo)} "${scrub(message).slice(0, 160)}"`)
    }
  } finally {
    proc.kill()
    out.boot = boot
    out.serverRequests = frames.filter((f) => f.kind === 'server-request').map((f) => f.method)
    out.notifications = [...new Set(frames.filter((f) => f.kind === 'notify').map((f) => f.method))]
    out.gateway = gatewayLog.slice(firstLog)
    out.upgradesRefused = gatewayLog.slice(firstLog).filter((l) => l.includes('upgrade refused')).length
    out.stderrTail = stderr.join('').split('\n').filter(Boolean).slice(-8)
    writeFileSync(join(OUT, `frames-${model}${large ? '-large' : ''}${effort === 'persistent' ? '-persistent' : ''}.jsonl`), frames.map((f) => scrub(JSON.stringify(f))).join('\n') + '\n')
    ;(report.cases as unknown[]).push(out)
  }
  check(`${model}: no currentTime/read asked`, !(out.serverRequests as string[]).includes('currentTime/read'))
  check(`${model}: no request failed at the network`, network.length === 0, network.join(' | '))
}

await core.close()
rmSync(HOME, { recursive: true, force: true })
report.network = network
report.failures = failures
writeFileSync(join(OUT, 'report.json'), scrub(JSON.stringify(report, null, 2)))
writeFileSync(join(OUT, 'gateway.log'), gatewayLog.join('\n') + '\n')
console.log = log
console.log(`\n${failures ? `${failures} FAILED` : 'ALL PASS'} — ${join(OUT, 'report.json')}`)
process.exit(failures ? 1 : 0)
