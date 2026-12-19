/**
 * A managed computer for real (docs/agents/several-computers.md "A managed computer", devices/managedFence.ts): three
 * isolated headless instances of the BUILT tree on this box, set up the way scripts/e2e-given-computer.ts sets them up,
 * each with its own HOME, userData, key-file vault (TEMP_CODE_ALIAX_DATA_DIR) and remote port, a fake provider in place
 * of Anthropic and OpenAI, and no hub or APNs keys:
 *  - G, the giver (TEMP_CODE_BUILD_PLATFORM=darwin), holding one static Claude token to give;
 *  - X, the stand-in box, with Work on: a Purdue job and a Cosmic job, a skill and an add-on in its store;
 *  - C, the computer: activated by hand (devices.activate, devices.proof pin; TEMP_CODE_E2E_DEVICES=1), Work on, one
 *    folder he added in Files, its bridge letting X read.
 * Then X's giver key marks C managed (`devices.kind {kind: 'managed', by: 'Purdue', sector: 'purdue'}`), and each fence
 * row is a named check:
 *  1. C learns it is managed (`managed.self`, its log line) and the skill and add-on rows it followed are gone
 *  2. a thread start and a spawn from X to C are refused in the fence's words; nothing is made on C
 *  3. a Work call from X to C still answers (files_places lists C's folder)
 *  4. mac.run and mac.readFile from X to C are refused before they are sent
 *  6. no account reaches C: the next manifest grants none, C's given rows are gone, X's pull answer is empty
 *  7. a Work row granted back answers C's key for a Purdue workspace, is refused for a Cosmic one; work.set stays refused
 *  8. memory and harness sync cannot be turned on on C
 *  5. (C stopped) on a socket proved as C's peer socket X refuses skills.list; a window socket of the same key reads it
 *  9. G sets C back to given: C hears it, and a thread start from X is admitted again
 * --swap (lane G2b, devices/rekey.ts): C joins X on an old full key instead, as the Purdue PC did, and mints a key of
 * its own with it; the mark is G's press, "Change to a managed computer…" (`devices.managed` start): checked are the keys
 * the dialog lists, the swap done, the full key and the key it made revoked, C's box row on a device key, its env id and
 * its bridge policy for X kept. Then every fence row above runs on the swapped computer.
 * Run: bun scripts/e2e-managed-computer.ts   (build first: electron-vite build)
 * --win: C is the app installed in the Windows rig as tcuser instead (the default instance; never `standing`): the rig
 * comes up from a fresh overlay, the installer in dist/ (bun scripts/release-win.ts) is installed silently, C runs
 * headless under its own userData and key-file vault, and the rig goes down at the end. Refused while the rig is up.
 * On Linux each instance runs under its own xvfb-run and dbus-run-session. Nothing here touches /Applications, a real
 * HOME or vault, or the box's live temp-code.service. TC_MC_KEEP=1 keeps the run's folder.
 */
import './lib/asOwner'
import { ownerEnv } from './lib/ownerKey'
import { Database } from 'bun:sqlite'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttp, type IncomingMessage } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromiumDecrypt, chromiumEncrypt, deriveChromiumKey } from 'aliax-core/vault'
import { canonicalJson, signBytes } from '../src/shared/devices/keys'
import { E2E_APP_TOKEN_SEED, withAppToken } from './lib/appToken'

const REPO = resolve(import.meta.dir, '..')
const KEEP = process.env.TC_MC_KEEP === '1'
/** C is the app installed in the Windows rig (the default instance, never `standing`). */
const WIN = process.argv.includes('--win')
/** C starts on an old full key and is swapped in place (lane G2b). */
const SWAP = process.argv.includes('--swap')
let rigStarted = false
// One rig run got through every check but the database read and C's identity (both since changed); the second, with
// those fixed, stopped at the installer copy. Until a whole run passes, --win starts only when asked to try.
if (WIN && process.env.TC_MC_WIN_TRY !== '1') {
  console.error('--win is not proven yet (REPORT.md "--win"); set TC_MC_WIN_TRY=1 to try it in the rig')
  process.exit(2)
}
const T0 = Date.now()
const times: { name: string; ms: number; ok: boolean }[] = []
let failures = 0
const check = (name: string, ok: boolean, detail = ''): boolean => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
  return ok
}
const log = (m: string): void => console.log(`      ${m}`)
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function stage(name: string, fn: () => Promise<void>): Promise<void> {
  const before = failures
  const started = Date.now()
  console.log(`\n── ${name}`)
  try {
    await fn()
  } catch (err) {
    check(`${name}: ran to the end`, false, err instanceof Error ? err.message : String(err))
  }
  times.push({ name, ms: Date.now() - started, ok: failures === before })
}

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
  const d = mkdtempSync(join(tmpdir(), 'tc-managed-computer-e2e-'))
  return spawnSync('realpath', [d]).stdout.toString().trim() || d
})()
interface Inst {
  name: string
  home: string
  tmp: string
  data: string
  work: string
  log: string
  remote: number
  extra: Record<string, string>
  proc?: ChildProcess
  /** --win: C's local socket, through an SSH tunnel into the guest */
  port?: number
}
async function inst(name: string, extra: Record<string, string> = {}): Promise<Inst> {
  const base = join(root, name)
  const home = join(base, 'home')
  const i: Inst = { name, home, tmp: join(base, 'tmp'), data: join(base, 'data'), work: join(home, 'work'), log: join(root, `${name}.log`), remote: await freePort(), extra }
  for (const d of [i.home, i.tmp, i.data, i.work, join(i.home, '.codex'), join(i.home, '.claude')]) mkdirSync(d, { recursive: true })
  return i
}
const G = await inst('giver', { TEMP_CODE_BUILD_PLATFORM: 'darwin' })
const X = await inst('box')
const C = await inst('managed')

// ── the fake provider: one static Claude token G gives ──
const S1 = { name: 'static-one@example.com', id: 'u-static-one', token: 'ST-ONE' }
const fakeClaude = new Map([[S1.token, { uuid: S1.id, email: S1.name }]])
const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((ok) => {
    let text = ''
    req.on('data', (c: Buffer) => (text += c.toString()))
    req.on('end', () => ok(text))
  })
const provider = createHttp(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x')
  const bearer = (req.headers.authorization ?? '').replace(/^Bearer /, '')
  const json = (status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  await readBody(req)
  if (url.pathname === '/api/oauth/usage') return fakeClaude.has(bearer) ? json(200, { limits: [{ kind: 'session', group: 'session', percent: 10 }] }) : json(401, { error: 'expired' })
  if (url.pathname === '/api/oauth/profile') {
    const account = fakeClaude.get(bearer)
    return account ? json(200, { account, organization: { uuid: 'org-fake', name: 'Fake', rate_limit_tier: 'default_claude_max_5x' } }) : json(401, {})
  }
  json(404, { error: 'not here' })
})
await new Promise<void>((ok) => provider.listen(0, '127.0.0.1', ok))
const providerPort = (provider.address() as { port: number }).port

// ── vaults, sealed by key files the script can read ──
const vaultDir = (i: Inst): string => join(i.data, 'aliax')
const fileOf = (service: string, name: string): string => `${service}__${encodeURIComponent(name)}`
const keyOf = (i: Inst): Buffer => deriveChromiumKey(readFileSync(join(vaultDir(i), 'vault.key'), 'utf8').trim())
function seedVault(i: Inst, profiles: Record<string, unknown[]>, secrets: Record<string, string>): void {
  const dir = vaultDir(i)
  mkdirSync(join(dir, 'secrets'), { recursive: true, mode: 0o700 })
  writeFileSync(join(dir, 'vault.key'), `${randomBytes(32).toString('hex')}\n`, { mode: 0o600 })
  writeFileSync(join(dir, 'profiles.json'), JSON.stringify(profiles, null, 2))
  for (const [file, blob] of Object.entries(secrets)) writeFileSync(join(dir, 'secrets', `${file}.bin`), chromiumEncrypt(keyOf(i), blob))
}
const hasSecret = (i: Inst, file: string): boolean => existsSync(join(vaultDir(i), 'secrets', `${file}.bin`))
function readBlob(i: Inst, file: string): Record<string, any> | null {
  const path = join(vaultDir(i), 'secrets', `${file}.bin`)
  return existsSync(path) ? JSON.parse(chromiumDecrypt(keyOf(i), readFileSync(path))) : null
}
const claudeStatic = (token: string, account: { id: string; name: string }): string =>
  JSON.stringify({ keychain: JSON.stringify({ claudeAiOauth: { accessToken: token, expiresAt: Date.now() + 365 * 86_400_000, scopes: ['user:inference', 'user:profile'] } }), oauthAccount: { accountUuid: account.id, emailAddress: account.name } })
const row = (a: { name: string; id: string }, extra: Record<string, unknown> = {}) => ({ name: a.name, accountId: a.id, email: a.name, color: '#5b8def', createdAt: Date.now(), ...extra })
seedVault(X, {}, {})
seedVault(C, {}, {})
seedVault(G, { 'claude-code': [row(S1, { static: true })] }, { [fileOf('claude-code', S1.name)]: claudeStatic(S1.token, S1) })

// ── launch, rpc, stop ──
const WORK_SEED = randomBytes(32).toString('hex')
const MAC_SEED = randomBytes(32).toString('hex')
const workToken = (sessionId: string): string => createHmac('sha256', Buffer.from(WORK_SEED, 'hex')).update(sessionId).digest('base64url')
const macToken = (sessionId: string): string => createHmac('sha256', Buffer.from(MAC_SEED, 'hex')).update(`mac-bridge:${sessionId}`).digest('base64url')
function launch(i: Inst): void {
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    HOME: i.home,
    TMPDIR: i.tmp,
    WINVM_DIR: `${i.data}/no-vm`,
    TEMP_CODE_USER_DATA: i.data,
    TEMP_CODE_HEADLESS: '1',
    TEMP_CODE_REMOTE_PORT: String(i.remote),
    TEMP_CODE_REMOTE_TRACE: '1',
    TEMP_CODE_ALIAX_DATA_DIR: vaultDir(i),
    TEMP_CODE_FAKE_PROVIDERS: `http://127.0.0.1:${providerPort}`,
    TEMP_CODE_GATEWAY_ROLE: 'owner',
    TEMP_CODE_E2E_DEVICES: '1',
    TEMP_CODE_CLAIM_SHIM: '0',
    TEMP_CODE_APP_TOKEN_SEED: E2E_APP_TOKEN_SEED,
    TEMP_CODE_WORK_TOKEN_SEED: WORK_SEED,
    TEMP_CODE_MAC_TOKEN_SEED: MAC_SEED,
    TEMP_CODE_WORK_ROOT: i.work,
    CLAUDE_CONFIG_DIR: join(i.home, '.claude'),
    CODEX_HOME: join(i.home, '.codex'),
    AGENT_CLI_CREDENTIAL_STORE: 'file',
    NODE_ENV: 'production',
    SHELL: '/bin/bash',
    ...i.extra
  }
  for (const key of Object.keys(env)) if (/^TEMP_CODE_(HUB|APNS|DEBUG)_/.test(key)) delete env[key]
  delete env.ELECTRON_RUN_AS_NODE
  delete env.TEMP_CODE_DEBUG_PORT
  const electron = join(REPO, 'node_modules', '.bin', 'electron')
  const argv = process.platform === 'linux' ? ['xvfb-run', '-a', '-s', '-screen 0 1280x800x24 -nolisten tcp', 'dbus-run-session', '--', electron, '.'] : [electron, '.']
  rmSync(join(i.data, 'server.json'), { force: true })
  appendFileSync(i.log, `\n===== launch ${new Date().toISOString()}\n`)
  const proc = spawn(argv[0]!, argv.slice(1), { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  proc.stdout?.on('data', (c: Buffer) => appendFileSync(i.log, c))
  proc.stderr?.on('data', (c: Buffer) => appendFileSync(i.log, c))
  i.proc = proc
}
const until = async (label: string, ms: number, test: () => Promise<boolean> | boolean): Promise<void> => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await Promise.resolve(test()).catch(() => false)) return
    await sleep(300)
  }
  throw new Error(`timed out: ${label}`)
}
const soon = (label: string, ms: number, test: () => Promise<boolean> | boolean): Promise<boolean> =>
  until(label, ms, test).then(
    () => true,
    () => false
  )
const up = (i: Inst): Promise<void> => until(`${i.name} up`, 120_000, () => existsSync(join(i.data, 'server.json')))
const exited = (i: Inst): boolean => i.proc?.exitCode !== null || i.proc?.signalCode !== null

// ── --win: C is the app installed in the Windows rig as tcuser (docs/agents/windows-vm.md, scripts/lib/pcRig.ts) ──
// Its data, vault, log and start file live under GDATA; the script reads its log, database and secrets by copying them
// out over SSH, reaches its local socket through a tunnel, and C reaches X and the fake provider at 10.0.2.2.
const GUEST_HOME = 'C:\\Users\\tcuser'
const GDATA = `${GUEST_HOME}\\AppData\\Local\\tc-managed-e2e`
const GDATA_REL = 'AppData/Local/tc-managed-e2e'
let rigLib: typeof import('./lib/pcRig') | null = null
const rigOf = async (): Promise<typeof import('./lib/pcRig')> => (rigLib ??= await import('./lib/pcRig'))
let cTunnel: ChildProcess | null = null
async function guestPs(script: string, ms = 120_000): Promise<string> {
  const r = await (await rigOf()).ps(script, ms)
  if (r.code !== 0) throw new Error(`guest: ${r.out.slice(-300)}`)
  return r.out.trim()
}
async function guestCopy(from: string, to: string, ms = 300_000): Promise<boolean> {
  return (await (await rigOf()).vm('scp', [from, to], ms)).code === 0
}
/** C's log: its stdout, which start.cmd sends to a file. */
async function cLog(): Promise<string> {
  if (WIN) await guestCopy(`guest:${GDATA_REL}/c.log`, C.log)
  return logOf(C)
}
/** One setting from C's database (copied out with its WAL on --win). */
async function cSetting(key: string): Promise<string | null> {
  if (WIN) {
    // A copy made in the guest first (SQLite holds the file open), named as this script reads it.
    const names = await guestPs(
      `$d='${GDATA}'; $s="$d\\snap"; Remove-Item -Recurse -Force -EA 0 $s; New-Item -ItemType Directory $s | Out-Null; $f = if (Test-Path "$d\\docket.db") {'docket'} else {'temp-code'}; foreach ($e in '','-wal','-shm') { if (Test-Path "$d\\$f.db$e") { Copy-Item "$d\\$f.db$e" "$s\\temp-code.db$e" } }; (Get-ChildItem $s).Name -join ','`
    )
    for (const end of ['', '-wal', '-shm']) rmSync(join(C.data, `temp-code.db${end}`), { force: true })
    for (const name of names.split(',').filter(Boolean)) await guestCopy(`guest:${GDATA_REL}/snap/${name}`, join(C.data, name))
  }
  return settingOn(C, key)
}
async function cHas(file: string): Promise<boolean> {
  return WIN ? (await guestPs(`Test-Path '${GDATA}\\aliax\\secrets\\${file}.bin'`)) === 'True' : hasSecret(C, file)
}
async function cBlob(file: string): Promise<Record<string, any> | null> {
  if (WIN) await guestCopy(`guest:${GDATA_REL}/aliax/secrets/${file}.bin`, join(vaultDir(C), 'secrets', `${file}.bin`))
  return readBlob(C, file)
}
function launchC(): Promise<void> | void {
  if (!WIN) return launch(C)
  return (async () => {
    const app = await (await rigOf()).installedApp()
    const env: Record<string, string> = {
      TEMP_CODE_USER_DATA: GDATA,
      TEMP_CODE_HEADLESS: '1',
      TEMP_CODE_REMOTE_PORT: '47399',
      TEMP_CODE_REMOTE_TRACE: '1',
      TEMP_CODE_ALIAX_DATA_DIR: `${GDATA}\\aliax`,
      TEMP_CODE_FAKE_PROVIDERS: `http://10.0.2.2:${providerPort}`,
      TEMP_CODE_GATEWAY_ROLE: 'owner',
      TEMP_CODE_E2E_DEVICES: '1',
      TEMP_CODE_CLAIM_SHIM: '0',
      TEMP_CODE_APP_TOKEN_SEED: E2E_APP_TOKEN_SEED,
      TEMP_CODE_WORK_ROOT: `${GDATA}\\work`,
      AGENT_CLI_CREDENTIAL_STORE: 'file',
      ...ownerEnv()
    }
    const cmd = ['@echo off', ...Object.entries(env).map(([k, v]) => `set "${k}=${v}"`), `del "${GDATA}\\server.json" 2>nul`, `"${app.exe}" >> "${GDATA}\\c.log" 2>&1`, ''].join('\r\n')
    writeFileSync(join(root, 'start.cmd'), cmd)
    if (!(await guestCopy(join(root, 'start.cmd'), `guest:${GDATA_REL}/`))) throw new Error('start.cmd did not reach the guest')
    await guestPs(`Remove-Item -Force -EA 0 '${GDATA}\\server.json'`)
    const started = await (await rigOf()).inSession(['C:\\Windows\\System32\\cmd.exe', '/c', `${GDATA}\\start.cmd`])
    if (started.code !== 0) throw new Error(`C did not start: ${started.out.slice(-200)}`)
  })()
}
async function upC(): Promise<void> {
  if (!WIN) return up(C)
  let guestPort = 0
  await until('C up in the guest', 180_000, async () => {
    const raw = await guestPs(`Get-Content -Raw -EA 0 '${GDATA}\\server.json'`)
    guestPort = raw ? (JSON.parse(raw) as { port: number }).port : 0
    return guestPort > 0
  })
  cTunnel?.kill()
  const local = await freePort()
  cTunnel = (await rigOf()).tunnel([`${local}:127.0.0.1:${guestPort}`])
  C.port = local
  await until("C's socket through the tunnel", 30_000, async () => !!(await rpc(C, 'remote.status', {}, 3_000)))
}
async function stopC(): Promise<void> {
  if (!WIN) return stop(C)
  await guestPs('Get-Process Docket,TempCode -EA 0 | Stop-Process -Force -EA 0; Start-Sleep 2').catch(() => '')
  cTunnel?.kill()
  cTunnel = null
}

/** One request on a socket, and the socket kept for more (a peer socket's challenge, register and reads). */
class Sock {
  private n = 0
  private constructor(private readonly ws: WebSocket) {}
  static open(url: string): Promise<Sock> {
    const ws = new WebSocket(url)
    return new Promise((ok, fail) => {
      ws.addEventListener('open', () => ok(new Sock(ws)))
      ws.addEventListener('error', () => fail(new Error(`socket error opening ${url.replace(/ticket=[^&]+/, 'ticket=…')}`)))
    })
  }
  call<T = any>(method: string, params: unknown = {}, ms = 60_000): Promise<T> {
    const id = `e2e-${++this.n}`
    return new Promise<T>((ok, fail) => {
      const timer = setTimeout(() => {
        this.ws.removeEventListener('message', on)
        fail(new Error(`no answer to ${method}`))
      }, ms)
      const on = (ev: MessageEvent): void => {
        const frame = JSON.parse(String(ev.data)) as { id?: string; ok?: boolean; result?: T; error?: string }
        if (frame.id !== id) return
        clearTimeout(timer)
        this.ws.removeEventListener('message', on)
        if (frame.ok) ok(frame.result as T)
        else fail(new Error(frame.error ?? 'refused'))
      }
      this.ws.addEventListener('message', on)
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  close(): void {
    this.ws.close()
  }
}
const localUrl = (i: Inst): string => `ws://127.0.0.1:${i.port ?? (JSON.parse(readFileSync(join(i.data, 'server.json'), 'utf8')) as { port: number }).port}/`
async function rpc<T = any>(i: Inst, method: string, params: unknown = {}, ms = 120_000): Promise<T> {
  const s = await Sock.open(localUrl(i))
  try {
    return await s.call<T>(method, withAppToken(method, params), ms).catch((err: Error) => {
      throw new Error(`${i.name}: ${method}: ${err.message}`)
    })
  } finally {
    s.close()
  }
}
const errorOf = (p: Promise<unknown>): Promise<string> => p.then((v) => `(no error: ${JSON.stringify(v)?.slice(0, 200)})`, (e: Error) => e.message)
/** An app tool's refusal: thrown, or answered as its text (app.startThread and app.spawnAgent answer a refusal as a string). */
const refusalOf = (p: Promise<unknown>): Promise<string> => p.then((v) => (typeof v === 'string' ? v : `(started: ${JSON.stringify(v)?.slice(0, 200)})`), (e: Error) => e.message)
/** A socket on X's remote listener under a bearer key: a ticket from /api/ticket, then /ws with it. */
async function remoteSock(bearer: string): Promise<Sock> {
  const res = await fetch(`http://127.0.0.1:${X.remote}/api/ticket`, { method: 'POST', headers: { authorization: `Bearer ${bearer}` } })
  if (!res.ok) throw new Error(`/api/ticket answered ${res.status}`)
  const { ticket } = (await res.json()) as { ticket: string }
  return ticketSock(ticket)
}
const ticketSock = (ticket: string): Promise<Sock> => Sock.open(`ws://127.0.0.1:${X.remote}/ws?ticket=${encodeURIComponent(ticket)}`)

function pidsOf(i: Inst): number[] {
  const out: number[] = []
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    try {
      if (readFileSync(`/proc/${entry}/environ`, 'utf8').split('\0').includes(`TEMP_CODE_USER_DATA=${i.data}`)) out.push(Number(entry))
    } catch {
      // gone, or not ours
    }
  }
  return out
}
async function stop(i: Inst): Promise<void> {
  if (i.proc?.pid && !exited(i)) {
    try {
      process.kill(-i.proc.pid, 'SIGTERM')
    } catch {
      /* gone */
    }
    await until(`${i.name} stops`, 20_000, () => exited(i)).catch(() => {})
    try {
      process.kill(-i.proc.pid, 'SIGKILL')
    } catch {
      /* gone */
    }
  }
  if (process.platform === 'linux')
    for (const pid of pidsOf(i)) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        /* gone */
      }
    }
  await sleep(500)
}
const cleanup = async (): Promise<void> => {
  await stopC()
  for (const i of [G, X]) await stop(i)
  if (WIN && rigStarted) {
    const down = await (await rigOf()).vm('down', [], 300_000)
    log(`rig down: exit ${down.code}`)
  }
  provider.close()
  if (!KEEP && failures === 0) rmSync(root, { recursive: true, force: true })
  else log(`left for inspection: ${root}`)
}
process.on('SIGINT', () => void cleanup().then(() => process.exit(130)))

const logOf = (i: Inst): string => (existsSync(i.log) ? readFileSync(i.log, 'utf8') : '')
function settingOn(i: Inst, key: string): string | null {
  const db = new Database(join(i.data, 'temp-code.db'), { readonly: true })
  try {
    return (db.query('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | null)?.value ?? null
  } finally {
    db.close()
  }
}
function newestLetter(envId: string): { seq: number; kind: string; letter: { header: { id: string; seq: number; grants?: unknown[] } } } | null {
  const db = new Database(join(X.data, 'temp-code.db'), { readonly: true })
  try {
    const r = db.query('SELECT seq, kind, letter FROM device_state WHERE env_id = ?').get(envId) as { seq: number; kind: string; letter: string } | null
    return r ? { seq: r.seq, kind: r.kind, letter: JSON.parse(r.letter) } : null
  } finally {
    db.close()
  }
}
interface Binding {
  envId: string
  state: string
  seq: number | null
  kind: string | null
  computerKind?: string | null
  managed?: { by: string; sector: string } | null
}
const bindingOf = async (envId: string): Promise<Binding | undefined> => (await rpc<{ bindings: Binding[] }>(X, 'devices.list')).bindings.find((b) => b.envId === envId)
const claudeNames = async (i: Inst): Promise<string[]> => ((await rpc<{ providers: { claude: { profiles: { name: string }[] } } }>(i, 'accounts.list')).providers.claude.profiles ?? []).map((p) => p.name)
const skillsOn = async (i: Inst): Promise<string[]> => (await rpc<{ skills: { name: string }[] }>(i, 'skills.list')).skills.map((s) => s.name)
const addonsOn = async (i: Inst): Promise<string[]> => (await rpc<{ addons: { name: string }[] }>(i, 'addons.list')).addons.map((a) => a.name)
const sessionIdsOn = async (i: Inst): Promise<string[]> => (await rpc<{ id: string }[]>(i, 'session.list')).map((s) => s.id)

const SKILL = 'managed-proof-skill'
const ADDON = 'managedproofaddon'
// The fence's words; the calling tool says its own "refused: " ahead of them, never twice.
const FENCE_START = /this computer is managed by Purdue, and no thread starts there at another computer's word/
const fenceOf = (method: string): RegExp => new RegExp(`this computer is managed by Purdue, and ${method.replace('.', '\\.')} does not reach it from afar`)
const once = (said: string): boolean => !said.includes('refused: refused:')

/**
 * --win: the rig up from a fresh overlay (refused while another run holds it), the installer from dist/ installed
 * silently as tcuser, the guest let through to X and the fake provider, and C's data folder made with its vault.
 */
async function rigSetup(): Promise<void> {
  const rig = await rigOf()
  if (spawnSync('pgrep', ['-f', 'qemu-system.*-name tc-win11,']).status === 0) throw new Error('the rig is already up: another run holds it')
  if (rig.anonGiB() >= 45) throw new Error(`the agents slice holds ${rig.anonGiB()} GiB; the rig waits for under 45`)
  const installer = readdirSync(join(REPO, 'dist')).find((f) => /-setup\.exe$/.test(f))
  if (!installer) throw new Error('no installer in dist/: bun scripts/release-win.ts first')
  let t = Date.now()
  const upped = await rig.vm('up', [], 900_000)
  if (upped.code !== 0) throw new Error(`up.sh: ${upped.out.slice(-300)}`)
  rigStarted = true
  log(`rig up in ${Math.round((Date.now() - t) / 1000)} s`)
  t = Date.now()
  if (!(await guestCopy(join(REPO, 'dist', installer), 'guest:Downloads/', 1_200_000))) throw new Error('the installer did not reach the guest within 20 minutes')
  const installed = await rig.vm('ssh', [`Downloads\\${installer} /S`], 1_800_000)
  check(`rig: ${installer} installs silently as tcuser`, installed.code === 0, `${Math.round((Date.now() - t) / 1000)} s ${installed.out.slice(-200)}`)
  const fw = await rig.openHostPorts([X.remote, providerPort])
  check("rig: the guest may reach X and the fake provider, for this run", fw.code === 0, fw.out)
  await guestPs(`Remove-Item -Recurse -Force -EA 0 '${GDATA}'; New-Item -ItemType Directory -Force '${GDATA}\\aliax\\secrets','${GDATA}\\work' | Out-Null`)
  for (const f of ['vault.key', 'profiles.json']) if (!(await guestCopy(join(vaultDir(C), f), `guest:${GDATA_REL}/aliax/`))) throw new Error(`${f} did not reach the guest`)
}

let xEnv = ''
let gEnv = ''
let cEnv = ''
let cKey = ''
/** --swap: C's full key, and the key it made with it; both end with the swap. */
let cFull = { id: '', token: '' }
let cMade = ''
let gKey = ''
let caller = ''
let purdue = { id: '', path: '' }
let cosmic = { id: '', path: '' }
let workThread = ''
const folder = WIN ? `${GUEST_HOME}\\TempCode proof Purdue folder` : join(C.home, 'TempCode proof Purdue folder')
const cWork = WIN ? `${GDATA}\\work` : C.work
try {
  launch(X)
  await up(X)
  xEnv = (await rpc<{ environmentId: string }>(X, 'remote.status')).environmentId
  const xOrigin = `http://127.0.0.1:${X.remote}`
  // C reaches X as the guest does: 10.0.2.2 is the box's loopback.
  const cBoxOrigin = WIN ? `http://10.0.2.2:${X.remote}` : xOrigin
  launch(G)
  if (WIN) await rigSetup()
  await launchC()
  await Promise.all([up(G), upC()])
  gEnv = (await rpc<{ environmentId: string }>(G, 'remote.status')).environmentId
  cEnv = (await rpc<{ environmentId: string }>(C, 'remote.status')).environmentId
  log(`G ${gEnv}, X ${xEnv}, C ${cEnv}; fake provider :${providerPort}; logs under ${root}`)

  await stage('setup: G gives C, X holds Work, a skill and an add-on', async () => {
    const minted = await rpc<{ token: string; key: { id: string } }>(X, 'remote.keys.create', { name: 'giver (e2e)', audience: 'client', caps: ['read', 'operate', 'approve', 'admin'] })
    gKey = minted.token
    await rpc(X, 'devices.setGiver', { keyId: minted.key.id, name: 'giver (e2e)' })
    await rpc(G, 'remote.environments.add', { url: xOrigin, key: gKey, name: 'box' })
    const gId = (await rpc<{ identity: { signPublic: string } }>(G, 'devices.proof', { op: 'identity' })).identity
    await until("G's claim names its identity on X", 60_000, async () => (await rpc<{ giver: { identity: { signPublic: string } } | null }>(X, 'devices.giver')).giver?.identity.signPublic === gId.signPublic)
    if (SWAP) {
      // As the Purdue PC was made: a full key minted on the box by hand, saved on C, and a key C makes with it.
      const full = await rpc<{ token: string; key: { id: string } }>(X, 'remote.keys.create', { name: 'Purdue laptop (e2e)', audience: 'client', caps: ['read', 'operate', 'approve', 'admin'] })
      cFull = { id: full.key.id, token: full.token }
      await rpc(C, 'remote.environments.add', { url: cBoxOrigin, key: full.token, name: 'box' })
      await until('C registers on X with its full key', 90_000, () => new RegExp(`\\[peer-calls\\] ${cEnv} registered \\(offers [^)]*threads`).test(logOf(X)))
      const s = await remoteSock(full.token)
      try {
        cMade = (await s.call<{ key: { id: string } }>('remote.keys.create', { name: 'made by the PC (e2e)', audience: 'client', caps: ['read'] })).key.id
      } finally {
        s.close()
      }
      check('C: on X with a full key, and a key of its own made with it', !!cMade)
    } else {
      const cMint = await rpc<{ token: string; key: { id: string } }>(X, 'remote.keys.create', { name: 'managed (e2e)', audience: 'client', caps: ['read'] })
      cKey = cMint.token
      const cId = await rpc<{ envId: string; identity: { signPublic: string; sealPublic: string } }>(C, 'devices.proof', { op: 'identity' })
      const given = await rpc<{ activated: boolean; manifested: boolean }>(G, 'devices.proof', { op: 'give', args: { envId: cId.envId, keyId: cMint.key.id, identity: cId.identity, generation: 1, name: 'Purdue PC (e2e)' } })
      check('G: bound C on X and posted its activate letter and first manifest', given.activated && given.manifested, JSON.stringify(given))
      const pinned = await rpc<{ environment: { id: string; caps: string[] } | null }>(C, 'devices.proof', {
        op: 'pin',
        args: { giver: { signPublic: gId.signPublic, name: 'giver (e2e)', envId: gEnv }, box: { envId: xEnv, origin: cBoxOrigin }, boxKey: cKey, generation: 1, name: 'box' }
      })
      check('C: pinned the giver and saved the box with a device key', pinned.environment?.id === xEnv && pinned.environment.caps.includes('device'), JSON.stringify(pinned.environment))
      await until('C registers on X', 90_000, () => new RegExp(`\\[peer-calls\\] ${cEnv} registered \\(offers [^)]*threads`).test(logOf(X)))
      log(logOf(X).match(new RegExp(`\\[peer-calls\\] ${cEnv} registered[^\\n]*`))?.[0] ?? '')
      await until('the static account reaches C', 90_000, async () => (await claudeNames(C)).includes(S1.name))
      check('C: holds the static account G gives', true)
    }

    // X: Work on, a Purdue job and a Cosmic job, a skill and an add-on (the store C follows).
    await rpc(X, 'work.set', { enabled: true })
    purdue = await rpc(X, 'workspace.create', { kind: 'work', sector: 'purdue', name: 'E2E Purdue' })
    cosmic = await rpc(X, 'workspace.create', { kind: 'work', sector: 'cosmic', name: 'E2E Cosmic' })
    await rpc(X, 'work.workspace.set', { workspaceId: purdue.id, patch: { mayUseDesktop: [cEnv] } })
    await rpc(X, 'skills.set', { skill: { name: SKILL, workspaceId: null, files: [{ path: 'SKILL.md', text: `---\nname: ${SKILL}\ndescription: proof\n---\nA proof skill.` }] } })
    await rpc(X, 'addons.set', { addon: { name: ADDON, workspaceId: null, spec: { transport: 'stdio', command: 'true', args: [], env: [], auth: 'none' } } }).catch(async (err: Error) => {
      log(`addons.set with auth none: ${err.message}; trying auth fields`)
      await rpc(X, 'addons.set', { addon: { name: ADDON, workspaceId: null, spec: { transport: 'stdio', command: 'true', args: [], env: [], auth: 'fields' } } })
    })
    check('X: holds the skill and the add-on', (await skillsOn(X)).includes(SKILL) && (await addonsOn(X)).includes(ADDON))
    // C: Work on, one folder he added, its bridge letting X read.
    await rpc(C, 'work.set', { enabled: true })
    if (WIN) await guestPs(`New-Item -ItemType Directory -Force '${folder}' | Out-Null; Set-Content -Path '${folder}\\TempCode proof note.txt' -Value proof`)
    else {
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, 'TempCode proof note.txt'), 'proof\n')
    }
    await rpc(C, 'work.office.filesSetRoots', { roots: [{ folder }] })
    await rpc(C, 'macBridge.policy.set', { environmentId: xEnv, policy: 'read' })
    // A thread on X to call from, and its bridge pointed at C (for mac.*).
    caller = (await rpc<{ id: string }>(X, 'session.create', { provider: 'claude', cwd: X.work, title: 'managed proof caller', threadType: 'chat', permission: 'auto' })).id
    const bridge = await rpc<{ macPeer: string; online: boolean }>(X, 'macBridge.thread.set', { sessionId: caller, macPeer: cEnv }).catch((err: Error) => ({ macPeer: '', online: false, error: err.message }))
    log(`X: macBridge.thread.set → ${JSON.stringify(bridge)}`)
    workThread = (await rpc<{ id: string }>(X, 'session.create', { workspaceId: purdue.id, cwd: purdue.path, threadType: 'chat', title: 'TempCode proof Work thread' })).id
    // C follows X's store, if it does for a device link.
    const followed = await soon("C follows X's skill and add-on", 90_000, async () => (await skillsOn(C)).includes(SKILL) && (await addonsOn(C)).includes(ADDON))
    log(followed ? "C: holds X's skill and add-on" : `C: did not follow X's store within 90 s (skills ${JSON.stringify(await skillsOn(C))}, add-ons ${JSON.stringify(await addonsOn(C))})`)
    // Baseline before the mark: a Work call from X lists C's folder.
    const places = await workCall('files_places', {})
    log(`baseline files_places on X names C's folder: ${placeOnC(places) ? 'yes' : 'no'}`)
  })

  let followedBefore = { skills: false, addons: false }
  await stage(SWAP ? 'mark: G changes C to a managed computer (the swap)' : 'mark: G marks C managed by Purdue', async () => {
    followedBefore = { skills: (await skillsOn(C)).includes(SKILL), addons: (await addonsOn(C)).includes(ADDON) }
    if (SWAP) return void (await swapC())
    const s = await remoteSock(gKey)
    try {
      const set = await s.call<{ binding: Binding }>('devices.kind', { envId: cEnv, kind: 'managed', by: 'Purdue', sector: 'purdue' })
      check("X: devices.kind with the giver's key marks C managed", set.binding.computerKind === 'managed' && set.binding.managed?.by === 'Purdue' && set.binding.managed.sector === 'purdue', JSON.stringify(set.binding))
    } finally {
      s.close()
    }
  })

  await stage('1. C learns it is managed, and the rows it followed are gone', async () => {
    const heard = await soon('C keeps managed.self', 60_000, async () => (await cSetting('managed.self')) !== null)
    check('C: managed.self names Purdue and its sector', heard && JSON.stringify(JSON.parse((await cSetting('managed.self')) ?? 'null')) === JSON.stringify({ by: 'Purdue', sector: 'purdue' }), String(await cSetting('managed.self')))
    // The setting is written before the line, and the line reaches the log through a pipe: wait for it.
    await soon("C's log line", 15_000, async () => /\[managed\] removed \d+ skills/.test(await cLog()))
    const line = (await cLog()).match(/\[managed\] this computer is now managed[^\n]*/)?.[0]
    check('C: logged that it is now managed', line === '[managed] this computer is now managed by Purdue (sector purdue)', String(line))
    const purged = (await cLog()).match(/\[managed\] removed \d+ skills, \d+ add-on rows and the synced rules/)?.[0]
    check('C: purged its copies once', !!purged, String(purged))
    const skills = await skillsOn(C)
    const addons = await addonsOn(C)
    check(`C: the skill ${followedBefore.skills ? 'it followed' : '(never followed)'} is gone`, !skills.includes(SKILL), JSON.stringify(skills))
    check(`C: the add-on ${followedBefore.addons ? 'it followed' : '(never followed)'} is gone`, !addons.includes(ADDON), JSON.stringify(addons))
    if (!followedBefore.skills || !followedBefore.addons) log('note: C had not followed the row(s) before the mark, so "gone" proves less than it says')
    await sleep(5_000)
    check('C: still holds neither after 5 s (it follows nothing now)', !(await skillsOn(C)).includes(SKILL) && !(await addonsOn(C)).includes(ADDON))
  })

  await stage('2. a thread start and a spawn from X to C are refused', async () => {
    const before = await sessionIdsOn(C)
    const start = await refusalOf(rpc(X, 'app.startThread', { sessionId: caller, environmentId: cEnv, threadType: 'chat', provider: 'claude', firstMessage: 'hello from the box', title: 'should not start' }))
    check('X: app.startThread to C is refused in the fence\'s words, "refused:" said once', FENCE_START.test(start) && once(start), start)
    const spawned = await refusalOf(rpc(X, 'app.spawnAgent', { sessionId: caller, environmentId: cEnv, task: 'should not spawn' }))
    check('X: app.spawnAgent to C is refused in the fence\'s words, "refused:" said once', fenceOf('thread.spawn').test(spawned) && once(spawned), spawned)
    await sleep(2_000)
    const after = await sessionIdsOn(C)
    check('C: no thread was made', after.length === before.length && after.every((id) => before.includes(id)), `${before.length} → ${after.length}`)
    check('C: nothing reached it to refuse (X stopped both before sending)', !/\[managed\] refused thread\.(start|spawn)/.test(await cLog()))
    // A lane the box relays to C (his phone or another window reaching C through X): reads only.
    const res = await fetch(`http://127.0.0.1:${X.remote}/api/ticket`, { method: 'POST', headers: { authorization: `Bearer ${gKey}` } })
    const lane = await Sock.open(`ws://127.0.0.1:${X.remote}/ws?ticket=${encodeURIComponent(((await res.json()) as { ticket: string }).ticket)}&host=${encodeURIComponent(cEnv)}`)
    try {
      const made = await errorOf(lane.call('session.create', { provider: 'claude', cwd: cWork, title: 'should not start', threadType: 'chat' }))
      check('X: a lane relayed to C refuses session.create in the fence\'s words', fenceOf('session.create').test(made), made)
      const read = await errorOf(lane.call('session.list'))
      check('X: the same lane still reads session.list', read.startsWith('(no error'), read.slice(0, 200))
    } finally {
      lane.close()
    }
    const afterLane = await sessionIdsOn(C)
    check('C: still no new thread', afterLane.length === before.length, `${before.length} → ${afterLane.length}`)
  })

  await stage('3. a Work call from X to C still answers', async () => {
    const places = await workCall('files_places', {})
    const place = placeOnC(places)
    check("X: files_places on a Purdue Work thread names C's folder (a Work call answered by C)", !!place, JSON.stringify(places).slice(0, 400))
    check('C: refused no Work ask', !/\[managed\] refused thread\.start/.test(await cLog()))
  })

  await stage('4. mac.run and mac.readFile from X to C are refused before they are sent', async () => {
    const token = macToken(caller)
    const ran = await errorOf(rpc(X, 'mac.run', { sessionId: caller, token, command: 'touch /tmp/should-not-exist-managed-e2e', cwd: folder }))
    check('X: mac.run to C is refused by the fence', fenceOf('mac.run').test(ran) && once(ran), ran)
    const read = await errorOf(rpc(X, 'mac.readFile', { sessionId: caller, token, path: WIN ? `${folder}\\TempCode proof note.txt` : join(folder, 'TempCode proof note.txt') }))
    check('X: mac.readFile to C is refused by the fence', fenceOf('mac.readFile').test(read) && once(read), read)
    check('C: neither call arrived', !/\[managed\] refused mac\./.test(await cLog()) && !existsSync('/tmp/should-not-exist-managed-e2e'))
  })

  await stage('6. no account reaches C', async () => {
    const seq = (await bindingOf(cEnv))?.seq ?? 0
    // The box pushes the kind to the giver (device-kind), and the giver sends an empty manifest by itself: no nudge.
    // The mark may already have moved the seq before this stage read it, so either a newer letter or the newest empty one.
    const sent = await soon('an empty manifest reaches X by itself', 60_000, async () => {
      const l = newestLetter(cEnv)
      return l?.kind === 'manifest' && (l.letter.header.grants ?? []).length === 0
    })
    log(`seq ${seq} when the stage began; ${sent ? 'an empty manifest is the newest' : 'no empty manifest within 60 s'}`)
    const letter = newestLetter(cEnv)
    const grants = letter?.letter.header.grants ?? []
    check('X: the newest manifest for C grants no account', letter?.kind === 'manifest' && grants.length === 0, `seq ${letter?.seq} (was ${seq}), grants ${JSON.stringify(grants).slice(0, 200)}`)
    const gone = await soon('C drops the given account', 60_000, async () => !(await claudeNames(C)).includes(S1.name))
    check('C: the given account is gone, its secret too', gone && !(await cHas(fileOf('claude-code', S1.name))), JSON.stringify(await claudeNames(C)))
    const pulled = await rpc<{ transfers?: unknown[]; listed?: unknown[]; tombstones?: unknown[] }>(X, 'accounts.pull', { from: cEnv }).catch((err: Error) => ({ error: err.message }) as { error: string; transfers?: unknown[]; listed?: unknown[] })
    check("X: its pull answer to C carries nothing", (pulled.transfers ?? []).length === 0 && (pulled.listed ?? []).length === 0, JSON.stringify(pulled).slice(0, 300))
  })

  await stage('7. the Work rows granted back, by sector', async () => {
    const { ticket } = await rpc<{ ticket: string }>(C, 'remote.environments.ticket', { id: xEnv, url: `ws://127.0.0.1:${X.remote}/ws` })
    const win = await ticketSock(ticket)
    try {
      const own = await errorOf(win.call('work.office.filesCopySet', { workspaceId: purdue.id, on: true }))
      check("C's window: work.office.filesCopySet for the Purdue job answers", own.startsWith('(no error'), own)
      const waiting = await errorOf(win.call('work.mail.setWaiting', { workspaceId: purdue.id, days: 3 }))
      check("C's window: work.mail.setWaiting is no longer granted, even for the Purdue job", /^(refused|forbidden)/.test(waiting), waiting)
      const other = await errorOf(win.call('work.office.filesCopySet', { workspaceId: cosmic.id, on: true }))
      check("C's window: the same row for the Cosmic job is refused", /refused: work\.office\.filesCopySet is granted to this computer for purdue job only/.test(other), other)
      for (const method of ['work.office.filesSetRoots', 'work.office.filesCopyOut', 'work.browser.video'] as const) {
        const said = await errorOf(win.call(method, method === 'work.office.filesSetRoots' ? { roots: [] } : method === 'work.office.filesCopyOut' ? { folder: '/tmp/none', on: true } : {}))
        check(`C's window: ${method} is no longer granted`, /^(refused|forbidden)/.test(said), said)
      }
      const sw = await errorOf(win.call('work.set', { enabled: false }))
      check("C's window: work.set stays refused", /^(forbidden|refused)/.test(sw), sw)
      check('X: Work is still on', (await rpc<{ enabled: boolean }>(X, 'work.get').catch(() => ({ enabled: true }))).enabled !== false)
    } finally {
      win.close()
    }
  })

  await stage('8. memory and harness sync stay off on C', async () => {
    const memory = await errorOf(rpc(C, 'memory.settings.set', { enabled: true }))
    check('C: memory.settings.set {enabled: true} is refused', memory.includes('refused: this computer is managed; harness config and memory do not sync to it'), memory)
    const harness = await errorOf(rpc(C, 'harness.settings.set', { enabled: true }))
    check('C: harness.settings.set {enabled: true} is refused', harness.includes('refused: this computer is managed; harness config and memory do not sync to it'), harness)
  })

  await stage("5. C's peer socket is refused the follower reads; its window socket reads them", async () => {
    // A window socket of C's key, minted over C's own proved link, while C runs.
    const { ticket } = await rpc<{ ticket: string }>(C, 'remote.environments.ticket', { id: xEnv, url: `ws://127.0.0.1:${X.remote}/ws` })
    const win = await ticketSock(ticket)
    try {
      const listed = await win.call<{ skills: { name: string }[] }>('skills.list').then((r) => r.skills.map((x) => x.name), (e: Error) => e.message)
      check("C's window socket: skills.list reads X's store", Array.isArray(listed) && listed.includes(SKILL), JSON.stringify(listed))
    } finally {
      win.close()
    }
    // C's peer socket: C stopped, a socket of its key proves itself as C (its identity from its vault) and registers.
    // On Windows the vault's key is sealed for tcuser by DPAPI (aliax-core's wrap), so C's sign key cannot be read
    // from outside the guest: the peer-socket half is not run there (the box's side is the same code either way).
    const identity = (await cBlob(fileOf('addon', '~device-identity')).catch((err: Error) => (WIN ? (log(`C's identity unreadable from outside: ${err.message}`), null) : Promise.reject(err))))?.keys as { signPrivate: string } | undefined
    if (!identity && WIN) {
      console.log("SKIP  C's peer socket on --win: its sign key is sealed for tcuser in the guest (DPAPI), so no socket can prove itself as C")
      return
    }
    if (!identity) throw new Error("no device identity in C's vault")
    await stopC()
    await sleep(2_000)
    const peer = await remoteSock(cKey)
    try {
      const { nonce } = await peer.call<{ nonce: string }>('devices.challenge')
      const keyId = /^tc_([A-Za-z0-9_-]+)\./.exec(cKey)?.[1] ?? ''
      const proof = signBytes(identity.signPrivate, Buffer.from(canonicalJson({ nonce, from: cEnv, keyId })))
      await peer.call('peer.register', { from: cEnv, offers: ['threads'], proof })
      check('a socket of C\'s key proved itself as C and registered', true)
      for (const method of ['skills.list', 'addons.list', 'rules.get', 'project.settings.get'] as const) {
        const params = method === 'project.settings.get' ? { projectId: 'none' } : method === 'rules.get' ? { workspaceId: null } : {}
        const said = await errorOf(peer.call(method, params))
        check(`X: ${method} on C's peer socket is refused`, said.startsWith(`refused: ${method} is not copied to a computer managed by Purdue`), said)
      }
      const t = await peer.call<{ ticket: string }>('devices.ticket')
      const win2 = await ticketSock(t.ticket)
      try {
        const listed = await win2.call<{ skills: { name: string }[] }>('skills.list').then((r) => r.skills.map((x) => x.name), (e: Error) => e.message)
        check('a ticket socket of the same key, never registered: skills.list reads', Array.isArray(listed) && listed.includes(SKILL), JSON.stringify(listed))
      } finally {
        win2.close()
      }
    } finally {
      peer.close()
    }
    await sleep(1_000)
    const registrations = (logOf(X).match(new RegExp(`\\[peer-calls\\] ${cEnv} registered`, 'g')) ?? []).length
    await launchC()
    await upC()
    await until('C registers on X again', 90_000, () => (logOf(X).match(new RegExp(`\\[peer-calls\\] ${cEnv} registered`, 'g')) ?? []).length > registrations)
    check('C: back up and registered on X, still managed', (await cSetting('managed.self')) !== null)
  })

  await stage('9. G sets C back to given: a thread start is admitted again', async () => {
    const s = await remoteSock(gKey)
    try {
      const set = await s.call<{ binding: Binding }>('devices.kind', { envId: cEnv, kind: 'given' })
      check("X: devices.kind given with the giver's key", set.binding.computerKind === 'given', JSON.stringify(set.binding))
    } finally {
      s.close()
    }
    const heard = await soon('C clears managed.self', 60_000, async () => (await cSetting('managed.self')) === null)
    const said = await soon("C's log line", 15_000, async () => (await cLog()).includes('[managed] this computer is no longer managed'))
    check('C: heard it (managed.self cleared, logged)', heard && said, String(await cSetting('managed.self')))
    const before = await sessionIdsOn(C)
    const started = await rpc<{ threadId: string; host: string } | string>(X, 'app.startThread', { sessionId: caller, environmentId: cEnv, threadType: 'chat', provider: 'claude', firstMessage: 'hello again from the box', title: 'admitted again' }).catch((err: Error) => err.message)
    check('X: app.startThread to C is admitted', typeof started === 'object' && started.host === cEnv, JSON.stringify(started))
    const made = await soon('the thread appears on C', 30_000, async () => (await sessionIdsOn(C)).some((id) => !before.includes(id)))
    check('C: the thread was made there (its cap is above 0 again)', made)
    // A swapped computer was kept with no accounts at all (GiverRekeys.keep): given, it still has none to come back.
    if (!SWAP) {
      const back = await soon('the account comes back', 60_000, async () => (await claudeNames(C)).includes(S1.name))
      check('C: the giver gives its account again, by itself', back, JSON.stringify(await claudeNames(C)))
    }
  })
} catch (err) {
  check('the run', false, err instanceof Error ? err.message : String(err))
} finally {
  await cleanup()
}

/** --swap: G's press, and what it must come to (devices/rekey.ts, rekeyHere.ts). */
async function swapC(): Promise<void> {
  const preview = await rpc<{ keys: { id: string; name: string }[]; refusal: string | null }>(G, 'devices.managed', { op: 'preview', envId: cEnv })
  check("G: the dialog's preview lists C's full key and the key it made", preview.refusal === null && preview.keys.map((k) => k.id).sort().join() === [cFull.id, cMade].sort().join(), JSON.stringify(preview))
  const bridgeBefore = (await rpc<{ environmentId: string; policy: string }[]>(C, 'macBridge.policy.get')).find((r) => r.environmentId === xEnv)?.policy
  const outcome = await rpc<{ state: string }>(G, 'devices.managed', { op: 'start', envId: cEnv, by: 'Purdue', sector: 'purdue', narrow: false }, 120_000)
  check('G: the press comes to done', outcome.state === 'done', JSON.stringify(outcome))
  // The list holds live keys only: an ended one is gone from it.
  const keys = await rpc<{ id: string }[]>(X, 'remote.keys.list')
  const ended = (id: string): boolean => !keys.some((k) => k.id === id)
  check('X: the full key and the key it made are revoked', ended(cFull.id) && ended(cMade))
  const bound = (await rpc<{ bindings: Binding[] }>(X, 'devices.list')).bindings.find((b) => b.envId === cEnv)
  check('X: C is bound under the same env id, managed by Purdue', bound?.computerKind === 'managed' && bound.managed?.by === 'Purdue' && bound.state === 'active', JSON.stringify(bound))
  const pins = readBlob(C, fileOf('addon', '~device-pins'))
  cKey = typeof pins?.boxKey === 'string' ? pins.boxKey : typeof pins?.secret === 'string' ? (JSON.parse(pins.secret) as { boxKey: string }).boxKey : ''
  check("C: its pins hold the new key, and no swap is left in its vault", !!cKey && !hasSecret(C, fileOf('addon', '~device-rekey')))
  const saved = (await rpc<{ id: string; caps: string[] }[]>(C, 'remote.environments.list')).find((e) => e.id === xEnv)
  check("C: X's saved row is the same, now on a device key", !!saved && saved.caps.includes('device') && !saved.caps.includes('admin'), JSON.stringify(saved))
  const bridgeAfter = (await rpc<{ environmentId: string; policy: string }[]>(C, 'macBridge.policy.get')).find((r) => r.environmentId === xEnv)?.policy
  check("C: its bridge policy for X is kept", bridgeBefore === bridgeAfter && bridgeAfter === 'read', `${bridgeBefore} → ${bridgeAfter}`)
  const newKeyId = /^tc_([A-Za-z0-9_-]+)\./.exec(cKey)?.[1] ?? 'none'
  await until('C registers on X with the device key', 90_000, () => new RegExp(`\\[peer-calls\\] ${cEnv} registered[^\\n]*key ${newKeyId}\\)`).test(logOf(X)))
  const kept = await rpc<{ computers: { envId: string; kind?: string }[] }>(G, 'devices.computers')
  check('G: keeps C as a managed computer', kept.computers.some((c) => c.envId === cEnv && c.kind === 'managed'), JSON.stringify(kept.computers))
}

async function workCall(tool: string, args: Record<string, unknown>): Promise<unknown> {
  return rpc(X, 'app.workCall', { sessionId: workThread, token: workToken(workThread), call: Math.floor(Math.random() * 1e9), tool, args }, 180_000).catch((err: Error) => ({ error: err.message }))
}
function placeOnC(result: unknown): { name: string; host?: string } | undefined {
  const places = (result as { structuredContent?: { places?: { name: string; host?: string }[] } })?.structuredContent?.places ?? []
  return places.find((p) => p.host === cEnv && p.name.startsWith('TempCode proof Purdue folder'))
}

console.log('\ntimes:')
for (const t of times) console.log(`  ${t.ok ? 'ok  ' : 'FAIL'} ${(t.ms / 1000).toFixed(1).padStart(6)} s  ${t.name}`)
console.log(`  total ${((Date.now() - T0) / 1000).toFixed(1)} s`)
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`)
process.exit(failures === 0 ? 0 : 1)
