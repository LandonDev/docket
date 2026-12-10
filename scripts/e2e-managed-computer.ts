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
 * Run: bun scripts/e2e-managed-computer.ts   (build first: electron-vite build)
 * On Linux each instance runs under its own xvfb-run and dbus-run-session. Nothing here touches /Applications, a real
 * HOME or vault, or the box's live temp-code.service. TC_MC_KEEP=1 keeps the run's folder.
 */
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
const localUrl = (i: Inst): string => `ws://127.0.0.1:${(JSON.parse(readFileSync(join(i.data, 'server.json'), 'utf8')) as { port: number }).port}/`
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
  for (const i of [C, G, X]) await stop(i)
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
const FENCE_START = /refused: this computer is managed by Purdue, and no thread starts there at another computer's word/
const fenceOf = (method: string): RegExp => new RegExp(`refused: this computer is managed by Purdue, and ${method.replace('.', '\\.')} does not reach it from afar`)

let xEnv = ''
let gEnv = ''
let cEnv = ''
let cKey = ''
let gKey = ''
let caller = ''
let purdue = { id: '', path: '' }
let cosmic = { id: '', path: '' }
let workThread = ''
const folder = join(C.home, 'TempCode proof Purdue folder')
try {
  launch(X)
  await up(X)
  xEnv = (await rpc<{ environmentId: string }>(X, 'remote.status')).environmentId
  const xOrigin = `http://127.0.0.1:${X.remote}`
  launch(G)
  launch(C)
  await Promise.all([up(G), up(C)])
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
    const cMint = await rpc<{ token: string; key: { id: string } }>(X, 'remote.keys.create', { name: 'managed (e2e)', audience: 'client', caps: ['read'] })
    cKey = cMint.token
    const cId = await rpc<{ envId: string; identity: { signPublic: string; sealPublic: string } }>(C, 'devices.proof', { op: 'identity' })
    const given = await rpc<{ activated: boolean; manifested: boolean }>(G, 'devices.proof', { op: 'give', args: { envId: cId.envId, keyId: cMint.key.id, identity: cId.identity, generation: 1, name: 'Purdue PC (e2e)' } })
    check('G: bound C on X and posted its activate letter and first manifest', given.activated && given.manifested, JSON.stringify(given))
    const pinned = await rpc<{ environment: { id: string; caps: string[] } | null }>(C, 'devices.proof', {
      op: 'pin',
      args: { giver: { signPublic: gId.signPublic, name: 'giver (e2e)', envId: gEnv }, box: { envId: xEnv, origin: xOrigin }, boxKey: cKey, generation: 1, name: 'box' }
    })
    check('C: pinned the giver and saved the box with a device key', pinned.environment?.id === xEnv && pinned.environment.caps.includes('device'), JSON.stringify(pinned.environment))
    await until('C registers on X', 90_000, () => new RegExp(`\\[peer-calls\\] ${cEnv} registered \\(offers [^)]*threads`).test(logOf(X)))
    log(logOf(X).match(new RegExp(`\\[peer-calls\\] ${cEnv} registered[^\\n]*`))?.[0] ?? '')
    await until('the static account reaches C', 90_000, async () => (await claudeNames(C)).includes(S1.name))
    check('C: holds the static account G gives', true)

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
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'TempCode proof note.txt'), 'proof\n')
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
  await stage('mark: G marks C managed by Purdue', async () => {
    followedBefore = { skills: (await skillsOn(C)).includes(SKILL), addons: (await addonsOn(C)).includes(ADDON) }
    const s = await remoteSock(gKey)
    try {
      const set = await s.call<{ binding: Binding }>('devices.kind', { envId: cEnv, kind: 'managed', by: 'Purdue', sector: 'purdue' })
      check("X: devices.kind with the giver's key marks C managed", set.binding.computerKind === 'managed' && set.binding.managed?.by === 'Purdue' && set.binding.managed.sector === 'purdue', JSON.stringify(set.binding))
    } finally {
      s.close()
    }
  })

  await stage('1. C learns it is managed, and the rows it followed are gone', async () => {
    const heard = await soon('C keeps managed.self', 60_000, () => settingOn(C, 'managed.self') !== null)
    check('C: managed.self names Purdue and its sector', heard && JSON.stringify(JSON.parse(settingOn(C, 'managed.self') ?? 'null')) === JSON.stringify({ by: 'Purdue', sector: 'purdue' }), String(settingOn(C, 'managed.self')))
    // The setting is written before the line, and the line reaches the log through a pipe: wait for it.
    await soon("C's log line", 15_000, () => /\[managed\] removed \d+ skills/.test(logOf(C)))
    const line = logOf(C).match(/\[managed\] this computer is now managed[^\n]*/)?.[0]
    check('C: logged that it is now managed', line === '[managed] this computer is now managed by Purdue (sector purdue)', String(line))
    const purged = logOf(C).match(/\[managed\] removed \d+ skills, \d+ add-on rows and the synced rules/)?.[0]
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
    check('X: app.startThread to C is refused in the fence\'s words', FENCE_START.test(start), start)
    const spawned = await refusalOf(rpc(X, 'app.spawnAgent', { sessionId: caller, environmentId: cEnv, task: 'should not spawn' }))
    check('X: app.spawnAgent to C is refused in the fence\'s words', fenceOf('thread.spawn').test(spawned), spawned)
    await sleep(2_000)
    const after = await sessionIdsOn(C)
    check('C: no thread was made', after.length === before.length && after.every((id) => before.includes(id)), `${before.length} → ${after.length}`)
    check('C: nothing reached it to refuse (X stopped both before sending)', !/\[managed\] refused thread\.(start|spawn)/.test(logOf(C)))
  })

  await stage('3. a Work call from X to C still answers', async () => {
    const places = await workCall('files_places', {})
    const place = placeOnC(places)
    check("X: files_places on a Purdue Work thread names C's folder (a Work call answered by C)", !!place, JSON.stringify(places).slice(0, 400))
    check('C: refused no Work ask', !/\[managed\] refused thread\.start/.test(logOf(C)))
  })

  await stage('4. mac.run and mac.readFile from X to C are refused before they are sent', async () => {
    const token = macToken(caller)
    const ran = await errorOf(rpc(X, 'mac.run', { sessionId: caller, token, command: 'touch /tmp/should-not-exist-managed-e2e', cwd: folder }))
    check('X: mac.run to C is refused by the fence', fenceOf('mac.run').test(ran), ran)
    const read = await errorOf(rpc(X, 'mac.readFile', { sessionId: caller, token, path: join(folder, 'TempCode proof note.txt') }))
    check('X: mac.readFile to C is refused by the fence', fenceOf('mac.readFile').test(read), read)
    check('C: neither call arrived', !/\[managed\] refused mac\./.test(logOf(C)) && !existsSync('/tmp/should-not-exist-managed-e2e'))
  })

  await stage('6. no account reaches C', async () => {
    const seq = (await bindingOf(cEnv))?.seq ?? 0
    // Nothing in G learns the kind from the box by itself (giverDevices.setKind has no caller), so G is asked to send again.
    const moved = await soon('a newer manifest reaches X on its own', 20_000, async () => ((await bindingOf(cEnv))?.seq ?? 0) > seq)
    if (!moved) {
      log('no newer manifest within 20 s; G: devices.computer retry')
      await rpc(G, 'devices.computer', { envId: cEnv, action: 'retry' })
      await soon('a newer manifest reaches X', 30_000, async () => ((await bindingOf(cEnv))?.seq ?? 0) > seq)
    }
    const letter = newestLetter(cEnv)
    const grants = letter?.letter.header.grants ?? []
    check('X: the newest manifest for C grants no account', letter?.kind === 'manifest' && grants.length === 0, `seq ${letter?.seq} (was ${seq}), grants ${JSON.stringify(grants).slice(0, 200)}`)
    const gone = await soon('C drops the given account', 60_000, async () => !(await claudeNames(C)).includes(S1.name))
    check('C: the given account is gone, its secret too', gone && !hasSecret(C, fileOf('claude-code', S1.name)), JSON.stringify(await claudeNames(C)))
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
      check("C's window: work.mail.setWaiting for the Purdue job passes the fence", !/^(refused|forbidden)/.test(waiting), waiting)
      const other = await errorOf(win.call('work.office.filesCopySet', { workspaceId: cosmic.id, on: true }))
      check("C's window: the same row for the Cosmic job is refused", /refused: work\.office\.filesCopySet is granted to this computer for purdue job only/.test(other), other)
      const otherMail = await errorOf(win.call('work.mail.setWaiting', { workspaceId: cosmic.id, days: 3 }))
      check("C's window: work.mail.setWaiting for the Cosmic job is refused", /granted to this computer for purdue job only/.test(otherMail), otherMail)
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
    const identity = readBlob(C, fileOf('addon', '~device-identity'))?.keys as { signPrivate: string } | undefined
    if (!identity) throw new Error("no device identity in C's vault")
    await stop(C)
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
    launch(C)
    await up(C)
    await until('C registers on X again', 90_000, () => (logOf(X).match(new RegExp(`\\[peer-calls\\] ${cEnv} registered`, 'g')) ?? []).length > registrations)
    check('C: back up and registered on X, still managed', settingOn(C, 'managed.self') !== null)
  })

  await stage('9. G sets C back to given: a thread start is admitted again', async () => {
    const s = await remoteSock(gKey)
    try {
      const set = await s.call<{ binding: Binding }>('devices.kind', { envId: cEnv, kind: 'given' })
      check("X: devices.kind given with the giver's key", set.binding.computerKind === 'given', JSON.stringify(set.binding))
    } finally {
      s.close()
    }
    const heard = await soon('C clears managed.self', 60_000, () => settingOn(C, 'managed.self') === null)
    const said = await soon("C's log line", 15_000, () => logOf(C).includes('[managed] this computer is no longer managed'))
    check('C: heard it (managed.self cleared, logged)', heard && said, String(settingOn(C, 'managed.self')))
    const before = await sessionIdsOn(C)
    const started = await rpc<{ threadId: string; host: string } | string>(X, 'app.startThread', { sessionId: caller, environmentId: cEnv, threadType: 'chat', provider: 'claude', firstMessage: 'hello again from the box', title: 'admitted again' }).catch((err: Error) => err.message)
    check('X: app.startThread to C is admitted', typeof started === 'object' && started.host === cEnv, JSON.stringify(started))
    const made = await soon('the thread appears on C', 30_000, async () => (await sessionIdsOn(C)).some((id) => !before.includes(id)))
    check('C: the thread was made there (its cap is above 0 again)', made)
  })
} catch (err) {
  check('the run', false, err instanceof Error ? err.message : String(err))
} finally {
  await cleanup()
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
