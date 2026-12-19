/**
 * One of his own computers for real (lane B1, docs/agents/pc-setup.md "One of his own computers"): isolated
 * headless instances of the BUILT tree on this box, each with its own HOME, userData, key-file vault
 * (TEMP_CODE_ALIAX_DATA_DIR) and remote port, and a fake provider in place of Anthropic and OpenAI:
 *  - G, the giver, plays the Mac (TEMP_CODE_BUILD_PLATFORM=darwin). X names G's key the giver (`devices.setGiver`,
 *    as tc-local would), and G sets its Mac-bridge choices for X before the link is made.
 *  - X, the stand-in box.
 *  - M, a computer joined by the REAL setup link as one of his own: `devices.setup.make` with kind own on G,
 *    `devices.setup.peek` and `.start` on M, the three words matched, `devices.setup.allow` on G.
 * Every call "from M" goes over a socket opened with a ticket M's own proved link minted (`remote.environments.ticket`
 * → `devices.ticket`), as M's window opens one. Named checks, each PASS or FAIL:
 *  1. the join: X binds M as own, M's sockets to X hold `own`, M's manifest says own and M took G's bridge choices
 *  2. the rows his own computer may call on X are not refused for capability
 *  3. every row of OWN_DENIED and every `give` row is refused by X with `forbidden:`
 *  4. the giver's fence: a lane from M through X to G reads, and session.create waits for his press until
 *     `devices.setOpen` on G turns M on; with it on, a create at permission 'auto' and project.settings.set stay refused
 *  6. (run before 5) `devices.setKind` given: M's sockets close and reopen without `own`, rules.set is refused again;
 *     own once more: they reopen with it. While M is given, its relayed lane to G is refused (check 4's other side).
 *  5. Remove cuts M off: its sockets close in farewell and no new socket of its key holds `own`
 *  7. (run after 1, lane G3) agent settings and memory cross: a command G writes lands on X and on M under each
 *     home; one M writes, and a memory note in a project dir named from M's home, land on X under X's. With --win,
 *     M's home is a drive path (C:\Users\tcuser) and both syncs are on by default there, M being own.
 * Run: bun scripts/e2e-several-hosts.ts [--win --installer dist/temp-code-1.0.N-setup.exe]   (build first)
 * `--win`: M is a fresh install in the Windows rig (the `rig` instance, never `standing`), as tcuser, reaching X at
 * 10.0.2.2; its server is reached through an SSH tunnel. TC_SH_KEEP=1 keeps the run's folder.
 * On Linux each local instance runs under its own xvfb-run and dbus-run-session. Nothing here touches
 * /Applications/Docket.app, a real HOME or vault, the box's live temp-code.service, or his standing VM.
 */
import './lib/asOwner'
import { ownerEnv } from './lib/ownerKey'
import { Database } from 'bun:sqlite'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer as createHttp } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { chromiumDecrypt, deriveChromiumKey } from 'aliax-core/vault'
import { ClientRequestSchema } from '../src/shared/contract'
import { requiredCapability } from '../src/shared/capabilities'
import { OWN_DENIED } from '../src/shared/ownCaps'
import { FAREWELL_CLOSE, KIND_CHANGED_CLOSE } from '../src/shared/contract-devices'
import { RELAY_HOST_QUERY } from '../src/shared/contract-relay'
import { bridgeOf } from '../src/main/server/remote/linkDefaults'

const REPO = resolve(import.meta.dir, '..')
const KEEP = process.env.TC_SH_KEEP === '1'
const WIN = process.argv.includes('--win')
const argOf = (name: string): string | undefined => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined)
const T0 = Date.now()
const times: { name: string; ms: number; ok: boolean }[] = []
let failures = 0
const check = (name: string, ok: boolean, detail = ''): boolean => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail.slice(0, 600)}` : ''}`)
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
const until = async (label: string, ms: number, test: () => Promise<boolean> | boolean, every = 300): Promise<void> => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await Promise.resolve(test()).catch(() => false)) return
    await sleep(every)
  }
  throw new Error(`timed out: ${label}`)
}
const within = <T>(p: Promise<T>, ms: number, label: string): Promise<T> =>
  Promise.race([p, new Promise<T>((_, fail) => setTimeout(() => fail(new Error(`timed out: ${label}`)), ms))])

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

// ── the run's folder and instances ──
const root = (() => {
  const d = mkdtempSync(join(tmpdir(), 'tc-several-hosts-e2e-'))
  return spawnSync('realpath', [d]).stdout.toString().trim() || d
})()
interface Inst {
  name: string
  home: string
  tmp: string
  data: string
  log: string
  remote: number
  extra: Record<string, string>
  proc?: ChildProcess
}
async function inst(name: string, extra: Record<string, string> = {}): Promise<Inst> {
  const base = join(root, name)
  const i: Inst = { name, home: join(base, 'home'), tmp: join(base, 'tmp'), data: join(base, 'data'), log: join(root, `${name}.log`), remote: await freePort(), extra }
  for (const d of [i.home, i.tmp, i.data, join(i.home, '.codex'), join(i.home, '.claude')]) mkdirSync(d, { recursive: true })
  return i
}
const G = await inst('giver', { TEMP_CODE_BUILD_PLATFORM: 'darwin' })
const X = await inst('box')
const M = WIN ? null : await inst('own')

// ── a fake provider: nothing here signs in anywhere, and no instance reaches a real one ──
const provider = createHttp((_req, res) => {
  res.writeHead(404, { 'content-type': 'application/json' })
  res.end('{"error":"not here"}')
})
await new Promise<void>((ok) => provider.listen(0, '127.0.0.1', ok))
const providerPort = (provider.address() as { port: number }).port

// ── vaults sealed by key files the script can read ──
const vaultDir = (i: Inst): string => join(i.data, 'aliax')
const fileOf = (service: string, name: string): string => `${service}__${encodeURIComponent(name)}`
function seedVault(i: Inst): void {
  const dir = vaultDir(i)
  mkdirSync(join(dir, 'secrets'), { recursive: true, mode: 0o700 })
  writeFileSync(join(dir, 'vault.key'), `${randomBytes(32).toString('hex')}\n`, { mode: 0o600 })
  writeFileSync(join(dir, 'profiles.json'), '{}')
}
function readSecretText(i: Inst, file: string): string | null {
  const path = join(vaultDir(i), 'secrets', `${file}.bin`)
  if (!existsSync(path)) return null
  return chromiumDecrypt(deriveChromiumKey(readFileSync(join(vaultDir(i), 'vault.key'), 'utf8').trim()), readFileSync(path))
}
for (const i of [G, X, M]) if (i) seedVault(i)

// ── launch, rpc, stop ──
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
    CLAUDE_CONFIG_DIR: join(i.home, '.claude'),
    CODEX_HOME: join(i.home, '.codex'),
    AGENT_CLI_CREDENTIAL_STORE: 'file',
    NODE_ENV: 'production',
    SHELL: '/bin/bash',
    ...i.extra
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.TEMP_CODE_DEBUG_PORT
  delete env.WINVM_SSH_PORT
  delete env.WINVM_TPM_DIR
  // A thread's shell carries the service's hub and push keys and its own marks: none reaches a proof instance.
  for (const key of Object.keys(env)) if (/^TEMP_CODE_(HUB|APNS)_/.test(key) || ['TEMP_CODE_THREAD', 'TEMP_CODE_INSTANCE', 'TEMP_CODE_CALL'].includes(key)) delete env[key]
  const electron = join(REPO, 'node_modules', '.bin', 'electron')
  const argv = process.platform === 'linux' ? ['xvfb-run', '-a', '-s', '-screen 0 1280x800x24 -nolisten tcp', 'dbus-run-session', '--', electron, '.'] : [electron, '.']
  rmSync(join(i.data, 'server.json'), { force: true })
  appendFileSync(i.log, `\n===== launch ${new Date().toISOString()}\n`)
  const proc = spawn(argv[0], argv.slice(1), { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  proc.stdout?.on('data', (c: Buffer) => appendFileSync(i.log, c))
  proc.stderr?.on('data', (c: Buffer) => appendFileSync(i.log, c))
  i.proc = proc
}
const up = (i: Inst): Promise<void> => until(`${i.name} up`, 120_000, () => existsSync(join(i.data, 'server.json')))
const exited = (i: Inst): boolean => i.proc?.exitCode !== null || i.proc?.signalCode !== null

function rpcAt<T = any>(port: number, label: string, method: string, params: unknown = {}, timeoutMs = 60_000): Promise<T> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`)
  const id = `e2e-${Math.random().toString(36).slice(2)}`
  return new Promise<T>((ok, fail) => {
    const timer = setTimeout(() => {
      ws.close()
      fail(new Error(`${label}: no answer to ${method}`))
    }, timeoutMs)
    ws.addEventListener('open', () => ws.send(JSON.stringify({ id, method, params })))
    ws.addEventListener('message', (ev) => {
      const frame = JSON.parse(String(ev.data)) as { id?: string; ok?: boolean; result?: T; error?: string }
      if (frame.id !== id) return
      clearTimeout(timer)
      ws.close()
      if (frame.ok) ok(frame.result as T)
      else fail(new Error(`${label}: ${method}: ${frame.error}`))
    })
    ws.addEventListener('error', () => {
      clearTimeout(timer)
      fail(new Error(`${label}: socket error on ${method}`))
    })
  })
}
const rpc = <T = any>(i: Inst, method: string, params: unknown = {}): Promise<T> =>
  rpcAt<T>((JSON.parse(readFileSync(join(i.data, 'server.json'), 'utf8')) as { port: number }).port, i.name, method, params)

/** Every process started under one userData dir (xvfb and electron children outlive their group). */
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
function settingOn(i: Inst, key: string): string | null {
  const db = new Database(join(i.data, 'temp-code.db'), { readonly: true })
  try {
    return (db.query('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | null)?.value ?? null
  } finally {
    db.close()
  }
}
const logText = (i: Inst): string => (existsSync(i.log) ? readFileSync(i.log, 'utf8') : '')

// ── M: a local instance, or the Windows rig ──
interface Computer {
  label: string
  rpc<T = any>(method: string, params?: unknown): Promise<T>
  /** Its sealed box key, where the script can read its vault (a local instance). */
  boxKey(): string | null
  /** What it stored for the box of the Mac-bridge choices an own computer takes from the giver. */
  bridge(xEnv: string): Promise<Record<string, string>>
  /** Its home as its own paths spell it (`C:\\Users\\tcuser` in the rig). */
  home: string
  /** A file under its home, written and read as text (relPath with `/`); null when there is none. */
  writeHome(rel: string, text: string): Promise<void>
  readHome(rel: string): Promise<string | null>
  stop(): Promise<void>
}
function localComputer(i: Inst): Computer {
  return {
    label: 'M (local)',
    rpc: (method, params = {}) => rpc(i, method, params),
    boxKey: () => {
      const text = readSecretText(i, fileOf('addon', '~device-pins'))
      return text ? (/tc_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.exec(text)?.[0] ?? null) : null
    },
    bridge: async (xEnv) => bridgeOf({ getSetting: (k) => settingOn(i, k) }, xEnv) as Record<string, string>,
    home: i.home,
    writeHome: async (rel, text) => {
      mkdirSync(join(i.home, rel, '..'), { recursive: true })
      writeFileSync(join(i.home, rel), text)
    },
    readHome: async (rel) => (existsSync(join(i.home, rel)) ? readFileSync(join(i.home, rel), 'utf8') : null),
    stop: () => stop(i)
  }
}

/** M in the Windows rig: the `rig` instance only, fresh, the installer given, reached through an SSH tunnel. */
async function windowsComputer(boxPort: number): Promise<Computer> {
  const installer = resolve(argOf('--installer') ?? '')
  if (!argOf('--installer') || !existsSync(installer) || !/temp-code-1\.0\.\d+-setup\.exe$/.test(installer))
    throw new Error('--win needs --installer <dist/temp-code-1.0.N-setup.exe> built from this tree (docs/agents/windows-build.md); none was given, so M cannot be the rig')
  // The rig's own values, set before pcRig reads them: unset, a script could name his standing machine.
  const uid = process.getuid?.() ?? 0
  const asked = { WINVM_DIR: process.env.WINVM_DIR, WINVM_SSH_PORT: process.env.WINVM_SSH_PORT, WINVM_TPM_DIR: process.env.WINVM_TPM_DIR }
  if (/standing/.test(`${asked.WINVM_DIR ?? ''}${asked.WINVM_TPM_DIR ?? ''}`) || asked.WINVM_SSH_PORT === '22230') throw new Error(`refused: the environment names the standing machine (${JSON.stringify(asked)})`)
  process.env.WINVM_DIR = asked.WINVM_DIR || '/srv/agents/win-vm'
  process.env.WINVM_SSH_PORT = asked.WINVM_SSH_PORT || '22220'
  process.env.WINVM_TPM_DIR = asked.WINVM_TPM_DIR || `/tmp/win-vm-tpm-${uid}`
  const pcRig = await import('./lib/pcRig')
  const { APP_PROCESSES } = await import('./lib/winAppNames')
  if (pcRig.rig.instance !== 'rig' || pcRig.rig.sshPort === 22230) throw new Error(`refused: ${pcRig.rig.instance} on ${pcRig.rig.sshPort} is not the rig`)
  const pidFile = join(pcRig.rig.dir, 'run', 'qemu.pid')
  const running = existsSync(pidFile) && existsSync(`/proc/${readFileSync(pidFile, 'utf8').trim()}`)
  if (running) throw new Error(`the rig is up already (${pidFile}): another run holds it; this proof starts it fresh`)
  if (pcRig.anonGiB() >= 45) throw new Error(`the agents slice holds ${pcRig.anonGiB()} GiB; the rig waits for under 45`)
  log(`bringing up the rig (${pcRig.rig.dir}, SSH ${pcRig.rig.sshPort})`)
  const upAt = Date.now()
  const upped = await pcRig.vm('up', [], 900_000)
  if (upped.code !== 0) throw new Error(`up.sh failed: ${upped.out.slice(-300)}`)
  log(`the rig is up in ${Math.round((Date.now() - upAt) / 1000)} s`)
  const tunnels: ChildProcess[] = []
  const USER_DATA = `${pcRig.GUEST_LOCAL}\\tc-several-hosts`
  const envKeys = ['TEMP_CODE_USER_DATA', 'TEMP_CODE_E2E_DEVICES', 'TEMP_CODE_ALIAX_DATA_DIR', 'TEMP_CODE_DEBUG_PORT', 'TEMP_CODE_OWNER_KEY']
  // A windowed app writes no server.json (only a headless one does): its port is read from its window over CDP.
  const GUEST_CDP = 9333
  const down = async (): Promise<void> => {
    for (const t of tunnels) t.kill()
    await pcRig.ps(`Get-Process ${APP_PROCESSES} -EA 0 | Stop-Process -Force -EA 0; ${envKeys.map((k) => `[Environment]::SetEnvironmentVariable('${k}', $null, 'User')`).join('; ')}`).catch(() => {})
    await pcRig.vm('down', [], 300_000).catch(() => {})
  }
  try {
    const copied = await pcRig.vm('scp', [installer, 'guest:Downloads/'], 900_000)
    if (copied.code !== 0) throw new Error(`scp: ${copied.out.slice(-200)}`)
    const installed = await pcRig.vm('ssh', [`Downloads\\${basename(installer)} /S`], 1_800_000)
    if (installed.code !== 0) throw new Error(`the installer exited ${installed.code}: ${installed.out.slice(-200)}`)
    const app = await pcRig.installedApp()
    const fw = await pcRig.openHostPorts([boxPort])
    if (fw.code !== 0) throw new Error(`the guest's firewall: ${fw.out.slice(-200)}`)
    // The harness marker and the proof seam, honoured only under TEMP_CODE_USER_DATA; a vault of its own.
    const env = { TEMP_CODE_USER_DATA: USER_DATA, TEMP_CODE_E2E_DEVICES: '1', TEMP_CODE_ALIAX_DATA_DIR: `${USER_DATA}\\aliax`, TEMP_CODE_DEBUG_PORT: String(GUEST_CDP), ...ownerEnv() }
    await pcRig.ps(Object.entries(env).map(([k, v]) => `[Environment]::SetEnvironmentVariable('${k}', '${v}', 'User')`).join('; '))
    const started = await pcRig.inSession([app.exe])
    if (started.code !== 0) throw new Error(`the app did not start: ${started.out.slice(0, 200)}`)
    const cdp = await freePort()
    tunnels.push(pcRig.tunnel([`${cdp}:127.0.0.1:${GUEST_CDP}`]))
    await sleep(3000)
    const win = await pcRig.Window.attach(cdp, 180_000)
    let guestPort = 0
    await until("the app's window names its server's port", 180_000, async () => (guestPort = (await win.eval<number | null>('window.api.getServerPort()')) ?? 0) > 0, 3000)
    win.close()
    const local = await freePort()
    tunnels.push(pcRig.tunnel([`${local}:127.0.0.1:${guestPort}`]))
    await sleep(2500)
    log(`M is ${app.exe} in the rig, its server tunnelled to :${local}`)
    return {
      label: 'M (the Windows rig)',
      rpc: (method, params = {}) => rpcAt(local, 'M', method, params),
      boxKey: () => null,
      bridge: async (xEnv) => {
        const hosts = await rpcAt<{ environmentId: string; policy: string; maxRunning: number }[]>(local, 'M', 'macBridge.policy.get', {})
        const h = hosts.find((x) => x.environmentId === xEnv)
        return h ? { 'macBridge.policy.': h.policy, 'macBridge.maxRunning.': String(h.maxRunning) } : {}
      },
      home: pcRig.GUEST_HOME,
      // Bytes as base64, so no quoting of the text can go wrong in PowerShell.
      writeHome: async (rel, text) => {
        const path = `${pcRig.GUEST_HOME}\\${rel.replace(/\//g, '\\')}`
        const r = await pcRig.ps(`New-Item -Force -ItemType Directory (Split-Path '${path}') | Out-Null; [IO.File]::WriteAllBytes('${path}', [Convert]::FromBase64String('${Buffer.from(text).toString('base64')}'))`)
        if (r.code !== 0) throw new Error(`writing ${path} in the rig: ${r.out.slice(-200)}`)
      },
      readHome: async (rel) => {
        const path = `${pcRig.GUEST_HOME}\\${rel.replace(/\//g, '\\')}`
        const r = await pcRig.ps(`if (Test-Path '${path}') { [Convert]::ToBase64String([IO.File]::ReadAllBytes('${path}')) }`)
        const b64 = r.out.trim()
        return b64 ? Buffer.from(b64, 'base64').toString('utf8') : null
      },
      stop: down
    }
  } catch (err) {
    await down()
    throw err
  }
}

// ── a socket as M's window opens one: a ticket from M's proved link, then /ws on X ──
interface Frame {
  id?: string
  ok?: boolean
  result?: any
  error?: string
  push?: string
  caps?: string[]
  environmentId?: string
}
interface Sock {
  hello: Promise<Frame>
  closed: Promise<{ code: number; reason: string }>
  open(): boolean
  call(method: string, params?: unknown, ms?: number): Promise<Frame>
  close(): void
}
function openSocket(url: string): Sock {
  const ws = new WebSocket(url)
  let n = 0
  const waiting = new Map<string, (f: Frame) => void>()
  let gotHello!: (f: Frame) => void
  const hello = new Promise<Frame>((ok) => (gotHello = ok))
  let gotClose!: (c: { code: number; reason: string }) => void
  const closed = new Promise<{ code: number; reason: string }>((ok) => (gotClose = ok))
  let isOpen = false
  const opened = new Promise<void>((ok, fail) => {
    ws.addEventListener('open', () => {
      isOpen = true
      ok()
    })
    ws.addEventListener('error', () => fail(new Error('socket error')))
  })
  opened.catch(() => {})
  ws.addEventListener('message', (ev) => {
    const f = JSON.parse(String(ev.data)) as Frame
    if (f.push === 'hello') gotHello(f)
    if (f.id && waiting.has(f.id)) {
      waiting.get(f.id)!(f)
      waiting.delete(f.id)
    }
  })
  ws.addEventListener('close', (ev) => {
    isOpen = false
    gotClose({ code: ev.code, reason: ev.reason })
    for (const w of waiting.values()) w({ ok: false, error: `socket closed (${ev.code})` })
    waiting.clear()
  })
  return {
    hello,
    closed,
    open: () => isOpen,
    call: async (method, params = {}, ms = 30_000) => {
      await opened
      const id = `e2e-${++n}`
      return new Promise<Frame>((ok) => {
        const timer = setTimeout(() => {
          waiting.delete(id)
          ok({ ok: false, error: 'no answer' })
        }, ms)
        waiting.set(id, (f) => {
          clearTimeout(timer)
          ok(f)
        })
        ws.send(JSON.stringify({ id, method, params }))
      })
    },
    close: () => ws.close()
  }
}

// ── params that parse, for any method (zod 4's own defs), so the box's gate is what answers ──
type Z = { safeParse(v: unknown): { success: boolean }; _zod: { def: any } }
const STRINGS = ['e2e', 'x', 'env_e2e', 'e2e-skill', '00000000-0000-4000-8000-000000000000', 'https://example.com/e2e', 'e2e@example.com', '2026-01-01', '2026-01-01T00:00:00.000Z', '/tmp/e2e', 'abc123', 'A1', '0']
function sample(s: Z, depth = 0): unknown {
  const d = s?._zod?.def
  if (!d || depth > 14) return undefined
  const fits = (v: unknown): boolean => s.safeParse(v).success
  const first = (cands: unknown[]): unknown => cands.find(fits) ?? cands[0]
  switch (d.type) {
    case 'object': {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(d.shape as Record<string, Z>)) {
        if (v.safeParse(undefined).success) continue
        out[k] = sample(v, depth + 1)
      }
      return out
    }
    case 'string': {
      const checks = ((d.checks ?? []) as { _zod: { def: any } }[]).map((c) => c._zod.def)
      const min = checks.find((c) => c.check === 'min_length')?.minimum ?? 0
      const len = checks.find((c) => c.check === 'length_equals')?.length
      return first([...STRINGS, 'a'.repeat(Math.max(min, 1)), ...(len ? ['a'.repeat(len), '0'.repeat(len)] : []), 'e'.repeat(Math.max(min, 3))])
    }
    case 'template_literal':
      return first(STRINGS)
    case 'number':
    case 'int':
      return first([1, 0, 2, 10, 100, 1000, 60_000, 0.5, -1])
    case 'boolean':
      return false
    case 'literal':
      return d.values[0]
    case 'enum':
      return Object.values(d.entries)[0]
    case 'array': {
      const min = ((d.checks ?? []) as { _zod: { def: any } }[]).map((c) => c._zod.def).find((c) => c.check === 'min_length')?.minimum ?? 0
      return Array.from({ length: min }, () => sample(d.element, depth + 1))
    }
    case 'tuple':
      return (d.items as Z[]).map((x) => sample(x, depth + 1))
    case 'union': {
      for (const o of d.options as Z[]) {
        const v = sample(o, depth + 1)
        if (fits(v)) return v
      }
      return sample(d.options[0], depth + 1)
    }
    case 'intersection':
      return { ...(sample(d.left, depth + 1) as object), ...(sample(d.right, depth + 1) as object) }
    case 'record':
      return {}
    case 'nullable': {
      const v = sample(d.innerType, depth + 1)
      return fits(v) ? v : null
    }
    case 'optional':
    case 'default':
    case 'prefault':
    case 'catch':
    case 'readonly':
    case 'nonoptional':
      return sample(d.innerType, depth + 1)
    case 'pipe':
      return sample(d.in, depth + 1)
    case 'lazy':
      return sample(d.getter(), depth + 1)
    case 'null':
      return null
    default:
      return undefined
  }
}
const OPTIONS = (ClientRequestSchema as unknown as Z)._zod.def.options as { _zod: { def: { shape: { method: Z; params?: Z } } } }[]
const SCHEMAS = new Map<string, Z | undefined>(OPTIONS.map((o) => [o._zod.def.shape.method._zod.def.values[0] as string, o._zod.def.shape.params]))
/** Params the sampler cannot find (a refine): a tag no deploy has. */
const PARAMS: Record<string, unknown> = { 'host.deploy': { ref: 'v1.0.1' }, 'work.outbox.grant': { from: { at: 'host', id: 'e2e' }, matcher: {} } }
/** Params that parse for a method, or null when none was found (the row is then reported, not sent). */
function paramsFor(method: string, override?: unknown): unknown | null {
  const schema = SCHEMAS.get(method)
  const given = override ?? PARAMS[method]
  const tries = given !== undefined ? [given] : [schema ? sample(schema) : {}, {}, undefined]
  for (const p of tries) if (ClientRequestSchema.safeParse({ id: 'x', method, params: p }).success) return p ?? {}
  return null
}
/** The capability gate's own words (shared/capabilities.ts `capabilityRefusal`). */
const capRefused = (error: string | undefined): boolean => /^forbidden: \S+ (is not for one of his own computers|needs \w+|is local-only|is not for a given computer|waits for Allow)/.test(error ?? '')

// ── the run ──
let xEnv = ''
let gEnv = ''
let mEnv = ''
let mKeyId = ''
let xOrigin = ''
let m: Computer | null = null
const report: string[] = []
const cleanup = async (): Promise<void> => {
  for (const s of openSockets) s.close()
  await m?.stop().catch(() => {})
  for (const i of [G, X]) await stop(i)
  provider.close()
  if (!KEEP && failures === 0) rmSync(root, { recursive: true, force: true })
  else log(`left for inspection: ${root}`)
}
const openSockets: Sock[] = []
process.on('SIGINT', () => void cleanup().then(() => process.exit(130)))

interface Binding {
  envId: string
  keyId: string
  state: string
  computerKind: string
}
const bindingOf = async (envId: string): Promise<Binding | undefined> => (await rpc<{ bindings: Binding[] }>(X, 'devices.list')).bindings.find((b) => b.envId === envId)
const mState = (): Promise<{ state: { kind?: string } | null }> => m!.rpc('devices.proof', { op: 'state' })
/** A socket on X as M's window opens it; `host` makes it a relayed lane to that host. */
async function mSocket(host?: string): Promise<Sock> {
  const { ticket } = await m!.rpc<{ ticket: string }>('remote.environments.ticket', { id: xEnv, url: xOrigin })
  const s = openSocket(`ws://127.0.0.1:${X.remote}/ws?ticket=${encodeURIComponent(ticket)}${host ? `&${RELAY_HOST_QUERY}=${encodeURIComponent(host)}` : ''}`)
  openSockets.push(s)
  return s
}
/** X's log lines for sockets of M's key opened after a mark: the caps each held. */
const mSocketsAfter = (mark: number): string[][] =>
  logText(X)
    .slice(mark)
    .split('\n')
    .filter((l) => l.includes(`socket open: key ${mKeyId} (`))
    .map((l) => /\((.*), ([a-z,]+)\) from /.exec(l)?.[2].split(',') ?? [])

try {
  launch(X)
  await up(X)
  xEnv = (await rpc<{ environmentId: string }>(X, 'remote.status')).environmentId
  // The rig reaches X at the box's loopback through QEMU; the link names that origin.
  if (WIN) await rpc(X, 'remote.settings.set', { publicOrigin: `http://10.0.2.2:${X.remote}` })
  xOrigin = WIN ? `http://10.0.2.2:${X.remote}` : `http://127.0.0.1:${X.remote}`
  launch(G)
  if (M) launch(M)
  await Promise.all([up(G), ...(M ? [up(M)] : [])])
  gEnv = (await rpc<{ environmentId: string }>(G, 'remote.status')).environmentId
  m = M ? localComputer(M) : await windowsComputer(X.remote)
  mEnv = (await m.rpc<{ environmentId: string }>('remote.status')).environmentId
  log(`G ${gEnv}, X ${xEnv}, ${m.label} ${mEnv}; logs under ${root}`)

  const setupFailures = failures
  await stage('setup: G is the giver; M joins by the setup link as one of his own', async () => {
    const gKey = await rpc<{ token: string; key: { id: string } }>(X, 'remote.keys.create', { name: 'giver (e2e)', audience: 'client', caps: ['read', 'operate', 'approve', 'admin'] })
    await rpc(X, 'devices.setGiver', { keyId: gKey.key.id, name: 'giver (e2e)' })
    await rpc(G, 'remote.environments.add', { url: `http://127.0.0.1:${X.remote}`, key: gKey.token, name: 'box' })
    await until("G's claim fills in the giver's identity on X", 90_000, async () => !!(await rpc<{ giver: { identity?: unknown } | null }>(X, 'devices.giver')).giver?.identity)
    await until("G's link to X is up", 60_000, async () => (await rpc<{ box: unknown }>(G, 'devices.computers')).box != null, 1000)
    // His Mac-bridge choices for the box on G, which one of his own computers takes.
    await rpc(G, 'macBridge.policy.set', { environmentId: xEnv, policy: 'read' }).catch((err: Error) => log(`G: macBridge.policy.set: ${err.message}`))
    await rpc(G, 'macBridge.limits.set', { environmentId: xEnv, maxRunning: 3 }).catch((err: Error) => log(`G: macBridge.limits.set: ${err.message}`))
    const made = await rpc<{ link: string; pairingId: string }>(G, 'devices.setup.make', {
      name: 'Own (e2e)',
      items: { accounts: false, lifeos: false, reader: false, folders: false },
      workspaces: [],
      kind: { kind: 'own' }
    })
    check('G: Make link gives a link on the box origin', made.link.startsWith(`${xOrigin}/setup#v1.`), `${made.link.length} chars`)
    const peek = await m!.rpc<Record<string, unknown>>('devices.setup.peek', { link: made.link })
    log(`M peek: ${JSON.stringify(peek).slice(0, 300)}`)
    await m!.rpc('devices.setup.start', { link: made.link })
    let words: string[] | null = null
    await until('M has the three words', 60_000, async () => !!(words = (await m!.rpc<{ words: string[] | null } | null>('devices.setup.state'))?.words ?? null))
    let asking: { pairingId: string; state: string; words?: string[] } | undefined
    await until("G's link waits for Allow", 90_000, async () => (asking = (await rpc<{ links: { pairingId: string; state: string; words?: string[] }[] }>(G, 'devices.setup.links')).links.find((l) => l.pairingId === made.pairingId))?.state === 'asking', 1000)
    check('the three words match on both screens', JSON.stringify(asking?.words) === JSON.stringify(words), `${words?.join(' · ')} / ${asking?.words?.join(' · ')}`)
    const allowed = await rpc<{ ok: boolean; envId: string }>(G, 'devices.setup.allow', { pairingId: made.pairingId })
    check('G: Allow joins M', allowed.ok && allowed.envId === mEnv, JSON.stringify(allowed))
    await until("M's setup is done", 120_000, async () => (await m!.rpc<{ done: boolean } | null>('devices.setup.state'))?.done === true, 1000)
  })

  if (failures > setupFailures) throw new Error('setup failed: nothing after it can be proven')

  await stage('1. the join: M is one of his own on X, on M, and on its sockets', async () => {
    await until('X binds M active as own', 60_000, async () => {
      const b = await bindingOf(mEnv)
      return b?.state === 'active' && b.computerKind === 'own'
    })
    const b = (await bindingOf(mEnv))!
    mKeyId = b.keyId
    check('X: M is bound, active, computerKind own', b.state === 'active' && b.computerKind === 'own', JSON.stringify({ state: b.state, computerKind: b.computerKind, keyId: b.keyId }))
    await until("M's own peer link is on X with own", 60_000, () => mSocketsAfter(0).some((caps) => caps.includes('own')))
    check("X: M's peer link socket holds own", mSocketsAfter(0).some((caps) => caps.includes('own')), JSON.stringify(mSocketsAfter(0)))
    const s = await mSocket()
    const hello = await within(s.hello, 20_000, 'hello on M\'s window socket')
    check("M's window socket to X: hello's caps hold own", !!hello.caps?.includes('own') && hello.environmentId === xEnv, JSON.stringify(hello.caps))
    s.close()
    await until("M's manifest says own", 60_000, async () => (await mState()).state?.kind === 'own')
    check("M: the giver's applied manifest says kind own", (await mState()).state?.kind === 'own')
    const giverBridge = bridgeOf({ getSetting: (k) => settingOn(G, k) }, xEnv) as Record<string, string>
    const mine = await m!.bridge(xEnv)
    log(`G's bridge for X: ${JSON.stringify(giverBridge)}; M's: ${JSON.stringify(mine)}`)
    const wanted = WIN ? (['macBridge.policy.', 'macBridge.maxRunning.'] as const) : (Object.keys(giverBridge) as (keyof typeof giverBridge)[])
    check(
      "M: took G's Mac-bridge choices for X",
      wanted.length > 0 && giverBridge['macBridge.policy.'] === 'read' && wanted.every((k) => giverBridge[k] === undefined || mine[k] === giverBridge[k]),
      JSON.stringify({ giver: giverBridge, m: mine })
    )
  })

  await stage('7. agent settings and memory cross through X (G3)', async () => {
    const pc = WIN
    // Claude Code's name for a project's dir: the cwd with every other character as `-` (memorySet.ts encodeProjectDir).
    const enc = (cwd: string): string => cwd.replace(/[^A-Za-z0-9]/g, '-')
    const sep = pc ? '\\' : '/'
    // G → X → M: a command naming G's home lands under each home. Written before G's switch: turning it on starts a round.
    mkdirSync(join(G.home, '.claude', 'commands'), { recursive: true })
    writeFileSync(join(G.home, '.claude', 'commands', 'g3-ship.md'), `run ${G.home}/bin/ship\n`)
    // A headless instance sends nothing by default; on the rig M is a desktop of kind own, so both are on unasked.
    // G's round ends before M's switch: the box keeps one round at a time, and a second manifest ends the first.
    await rpc(G, 'harness.settings.set', { enabled: true })
    await rpc(G, 'harness.sync', {})
    const onX = (rel: string): string | null => (existsSync(join(X.home, rel)) ? readFileSync(join(X.home, rel), 'utf8') : null)
    check("X: G's command lands under X's home", onX('.claude/commands/g3-ship.md') === `run ${X.home}/bin/ship\n`, String(onX('.claude/commands/g3-ship.md')))
    if (!pc) await m!.rpc('harness.settings.set', { enabled: true })
    const mHarness = await m!.rpc<{ enabled: boolean }>('harness.status')
    const mMemory = await m!.rpc<{ enabled: boolean }>('memory.status')
    check('M: agent settings and memory sync are on', mHarness.enabled && mMemory.enabled, JSON.stringify({ harness: mHarness.enabled, memory: mMemory.enabled }))
    await m!.rpc('harness.sync', {})
    const mHome = pc ? m!.home.replace(/\\/g, '/') : m!.home
    const landed = await m!.readHome('.claude/commands/g3-ship.md')
    check("M: G's command lands under M's home", landed === `run ${mHome}/bin/ship\n`, String(landed))
    // M → X: a command and a memory note naming M's home as M spells it.
    await m!.writeHome('.claude/commands/g3-notes.md', `notes in ${m!.home}${sep}notes${sep}today.md\n`)
    await m!.rpc('harness.sync', {})
    check("X: M's command lands under X's home", onX('.claude/commands/g3-notes.md') === `notes in ${X.home}/notes/today.md\n`, String(onX('.claude/commands/g3-notes.md')))
    await m!.writeHome(`.claude/projects/${enc(`${m!.home}${sep}shop`)}/memory/g3-note.md`, `Build in ${m!.home}${sep}shop with bun.\n`)
    await m!.rpc('memory.sync', {})
    const xNote = `.claude/projects/${enc(`${X.home}/shop`)}/memory/g3-note.md`
    await until("M's memory note lands on X", 60_000, () => onX(xNote) !== null, 1000).catch(() => {})
    check("X: M's memory note lands in X's project dir under X's home", onX(xNote) === `Build in ${X.home}/shop with bun.\n`, `${xNote}: ${String(onX(xNote))}`)
    const after = await m!.rpc<{ environments: { environmentId: string; error: string | null }[] }>('memory.status')
    const errs = after.environments.filter((e) => e.error).map((e) => `${e.environmentId}: ${e.error}`)
    check('M: its memory record with X names no error', errs.length === 0, errs.join('; ') || 'in step')
  })

  let s2: Sock | null = null
  await stage('2. every row his own computer may call on X passes the gate', async () => {
    s2 = await mSocket()
    await within(s2.hello, 20_000, 'hello')
    const rows: [string, unknown?][] = [
      ['rules.set'],
      ['skills.set', { skill: { name: 'e2e-own', workspaceId: null, files: [{ path: 'SKILL.md', text: '---\nname: e2e-own\ndescription: e2e\n---\nNothing.\n' }] } }],
      ['memory.status'],
      ['memory.exchange'],
      ['away.apply'],
      ['away.set', { enabled: false }],
      ['project.settings.set'],
      ['code.latest']
    ]
    for (const [method, override] of rows) {
      const params = paramsFor(method, override)
      if (params === null) {
        check(`X: ${method} from M`, false, 'no params that parse were found')
        continue
      }
      const a = await s2.call(method, params)
      check(`X: ${method} from M is not refused for capability`, a.ok === true || !capRefused(a.error), a.ok ? 'ok' : `answered: ${a.error}`)
    }
  })

  await stage('3. every denied row and every give row is refused by X', async () => {
    const s = s2 ?? (await mSocket())
    const give = [...SCHEMAS.keys()].filter((method) => {
      const p = paramsFor(method)
      return p !== null && requiredCapability({ method, params: p } as never) === 'give'
    })
    // The two rows that are give only by their params.
    const rows: [string, string, unknown | null][] = [
      ...[...OWN_DENIED].map((method): [string, string, unknown | null] => [method, 'denied', paramsFor(method)]),
      ...give.filter((g) => !OWN_DENIED.has(g)).map((method): [string, string, unknown | null] => [method, 'give', paramsFor(method)])
    ]
    const pull = paramsFor('accounts.pull')
    if (pull !== null) rows.push(['accounts.pull', 'give (takeOver)', paramsFor('accounts.pull', { ...(pull as object), takeOver: true })])
    const pair = paramsFor('remote.pairings.create')
    if (pair !== null) rows.push(['remote.pairings.create', 'give (setup)', paramsFor('remote.pairings.create', { ...(pair as object), setup: { verifier: 'e2e', bundle: 'e2e', name: 'e2e' } })])
    const refused: string[] = []
    const passed: string[] = []
    const unsent: string[] = []
    const words = new Map<string, number>()
    for (const [method, why, params] of rows) {
      if (!SCHEMAS.has(method)) {
        unsent.push(`${method} (no such method)`)
        continue
      }
      if (params === null) {
        unsent.push(`${method} (no params that parse)`)
        continue
      }
      if (!s.open()) throw new Error(`M's socket closed at ${method}`)
      const a = await s.call(method, params)
      if (!a.ok && /^forbidden:/.test(a.error ?? '')) {
        refused.push(method)
        const w = (a.error ?? '').replace(/^forbidden: \S+ /, '')
        words.set(w, (words.get(w) ?? 0) + 1)
      } else passed.push(`${method} [${why}] → ${a.ok ? 'ok' : a.error}`)
    }
    report.push(`### 3. rows refused\n\n${rows.length} rows (${OWN_DENIED.size} OWN_DENIED, ${give.length} give rows by METHOD_CAPABILITY, 2 give by params)\n\nwords:\n${[...words].map(([w, n]) => `- ${n} × "${w}"`).join('\n')}\n\nrefused: ${refused.join(', ')}\n`)
    log(`${rows.length} rows: ${refused.length} refused; words: ${[...words].map(([w, n]) => `${n}× "${w}"`).join('; ')}`)
    check(`X: all ${OWN_DENIED.size} OWN_DENIED rows refused with forbidden:`, [...OWN_DENIED].every((x) => refused.includes(x)), [...passed, ...unsent].filter((x) => OWN_DENIED.has(x.split(' ')[0]!)).join('; '))
    const giveRows = rows.filter(([, why]) => why.startsWith('give'))
    check(`X: all ${giveRows.length} give rows refused with forbidden:`, giveRows.length > 0 && passed.filter((x) => / \[give/.test(x)).length === 0 && unsent.filter((u) => giveRows.some(([g]) => u.startsWith(g))).length === 0, [...passed, ...unsent].join('; '))
    check('X: nothing sent was let through', passed.length === 0, passed.join('; '))
    if (unsent.length) log(`not sent: ${unsent.join('; ')}`)
  })

  await stage("4. the giver's fence: a lane from M through X to G", async () => {
    const lane = await mSocket(gEnv)
    const hello = await within(lane.hello, 30_000, 'hello on the lane to G')
    // The hello on a relayed lane is the box's (relayServe swallows G's own), so its caps are X's view of M's key.
    check("the lane is G's", hello.environmentId === gEnv, JSON.stringify({ env: hello.environmentId, caps: hello.caps }))
    const list = await lane.call('session.list', {})
    check('G: session.list from M passes', list.ok === true || !/^forbidden:/.test(list.error ?? ''), list.ok ? 'ok' : `${list.error}`)
    // A folder G holds as a workspace, so the path fence after the giver's lets the create through.
    const folder = join(G.home, 'own-e2e')
    mkdirSync(folder, { recursive: true })
    const ws = await rpc<{ id: string }>(G, 'workspace.create', { path: folder, name: 'own-e2e' })
    const create = { cwd: folder, workspaceId: ws.id, title: 'e2e from his own computer' }
    const before = await lane.call('session.create', create)
    check('G: session.create from M waits for his press', !before.ok && /waits for his press/.test(before.error ?? ''), before.ok ? 'ok' : `${before.error}`)
    const opened = await rpc<{ ok: boolean }>(G, 'devices.setOpen', { envId: mEnv, on: true })
    check('G: devices.setOpen turns M on', opened.ok === true)
    const after = await lane.call('session.create', create)
    check('G: then session.create from M is not refused for that', after.ok === true || !/waits for his press|^forbidden:/.test(after.error ?? ''), after.ok ? `ok (${after.result?.id})` : `${after.error}`)
    if (after.ok && after.result?.id) await rpc(G, 'session.delete', { id: after.result.id }).catch(() => {})
    // Still refused with the switch on: a thread at full access answers its own asks, and G's settings are his.
    const auto = await lane.call('session.create', { ...create, permission: 'auto' })
    check("G: session.create with permission 'auto' is still refused", !auto.ok && /^forbidden:/.test(auto.error ?? ''), auto.ok ? `ok (${auto.result?.id})` : `${auto.error}`)
    if (auto.ok && auto.result?.id) await rpc(G, 'session.delete', { id: auto.result.id }).catch(() => {})
    const settings = await lane.call('project.settings.set', paramsFor('project.settings.set'))
    check('G: project.settings.set is refused', !settings.ok && /^forbidden:/.test(settings.error ?? ''), settings.ok ? 'ok' : `${settings.error}`)
    await rpc(G, 'devices.setOpen', { envId: mEnv, on: false })
    lane.close()
  })

  await stage('6. devices.kind back to given, then own again: the sockets follow', async () => {
    const s = await mSocket()
    await within(s.hello, 20_000, 'hello')
    let mark = logText(X).length
    const set = await rpc<{ ok: boolean }>(G, 'devices.setKind', { envId: mEnv, kind: { kind: 'given' } })
    check('G: devices.setKind given', set.ok === true)
    const closed = await within(s.closed, 20_000, "M's socket closing")
    check(`M's open socket closes with ${KIND_CHANGED_CLOSE}`, closed.code === KIND_CHANGED_CLOSE, JSON.stringify(closed))
    check('X: the binding says given', (await bindingOf(mEnv))?.computerKind === 'given')
    await until("M's peer link reopens on X", 90_000, () => mSocketsAfter(mark).length > 0, 500)
    check("X: M's peer link reopened without own", mSocketsAfter(mark).every((caps) => !caps.includes('own') && caps.includes('device')), JSON.stringify(mSocketsAfter(mark)))
    const again = await mSocket()
    const hello = await within(again.hello, 20_000, 'hello')
    check("M's new window socket: hello's caps lack own", !hello.caps?.includes('own'), JSON.stringify(hello.caps))
    const rules = await again.call('rules.set', paramsFor('rules.set'))
    check('X: rules.set from M is refused again', !rules.ok && capRefused(rules.error), `${rules.error}`)
    await until("M's manifest says given", 60_000, async () => (await mState()).state?.kind === 'given')
    check('M: the next manifest says given', true)
    // The fence's other side: a given computer's relayed lane to the giver still proves nothing there.
    const givenLane = await mSocket(gEnv)
    const gl = await givenLane.call('session.list', {}).catch((err: Error) => ({ ok: false, error: `lane not opened: ${err.message}` }) as Frame)
    check("4 (given): a given computer's relayed lane to G is refused", !gl.ok && /^forbidden:|lane not opened/.test(gl.error ?? ''), gl.ok ? 'ok' : `${gl.error}`)
    givenLane.close()
    // And back: own holds again on the sockets that reopen.
    mark = logText(X).length
    await rpc(G, 'devices.setKind', { envId: mEnv, kind: { kind: 'own' } })
    const closedAgain = await within(again.closed, 20_000, "M's socket closing")
    check(`own again: the socket closes with ${KIND_CHANGED_CLOSE}`, closedAgain.code === KIND_CHANGED_CLOSE, JSON.stringify(closedAgain))
    await until("M's peer link reopens with own", 90_000, () => mSocketsAfter(mark).some((caps) => caps.includes('own')), 500)
    // The link's socket opens before its proof (peer.register) lands; on the rig the ticket can ask in between.
    let third!: Sock
    await until("M's link proves itself again and mints a ticket", 60_000, async () => !!(third = await mSocket()), 1000)
    check("own again: hello's caps hold own", !!(await within(third.hello, 20_000, 'hello')).caps?.includes('own'))
    third.close()
  })

  await stage('5. Remove cuts M off', async () => {
    const s = await mSocket()
    await within(s.hello, 20_000, 'hello')
    const boxKey = m!.boxKey()
    const removed = await rpc<{ ok: boolean }>(G, 'devices.computer', { envId: mEnv, action: 'remove' })
    check('G: Remove answered', removed.ok === true)
    const closed = await within(s.closed, 30_000, "M's socket closing")
    check(`M's open socket closes in farewell (${FAREWELL_CLOSE})`, closed.code === FAREWELL_CLOSE, JSON.stringify(closed))
    await until('X: the binding leaves live', 30_000, async () => ['removing', 'retired'].includes((await bindingOf(mEnv))?.state ?? ''))
    check('X: the binding is removing or retired', true, (await bindingOf(mEnv))?.state)
    const ticket = await m!.rpc<{ ticket: string }>('remote.environments.ticket', { id: xEnv, url: xOrigin }).then(
      (t) => t,
      (err: Error) => ({ error: err.message })
    )
    if ('ticket' in ticket) {
      const late = openSocket(`ws://127.0.0.1:${X.remote}/ws?ticket=${encodeURIComponent(ticket.ticket)}`)
      openSockets.push(late)
      const hello = await within(late.hello, 10_000, 'hello').catch(() => null)
      check("a new socket of M's key: refused, or no own", hello === null || !hello.caps?.includes('own'), JSON.stringify(hello?.caps ?? (await within(late.closed, 10_000, 'close').catch(() => null))))
    } else check("a new socket of M's key: M gets no ticket", true, ticket.error)
    if (boxKey) {
      const t = await fetch(`http://127.0.0.1:${X.remote}/api/ticket`, { method: 'POST', headers: { authorization: `Bearer ${boxKey}` } })
      const hello = (await (await fetch(`http://127.0.0.1:${X.remote}/api/hello`, { headers: { authorization: `Bearer ${boxKey}` } })).json()) as { key?: { caps: string[] } }
      check("X: M's key gets no ticket and no own", (t.status === 401 || t.status === 403) && !hello.key?.caps.includes('own'), `ticket ${t.status}, hello caps ${JSON.stringify(hello.key?.caps ?? null)}`)
    } else log("M's key is not readable here (the rig's vault): the bearer check is skipped")
    await until('X retires M on its receipt', 120_000, async () => (await bindingOf(mEnv))?.state === 'retired', 1000).catch(() => log('no receipt yet (retired comes with M\'s receipt)'))
    log(`binding at the end: ${(await bindingOf(mEnv))?.state}`)
  })
} catch (err) {
  check('the run', false, err instanceof Error ? (err.stack ?? err.message) : String(err))
} finally {
  await cleanup()
}
console.log('\ntimes:')
for (const t of times) console.log(`  ${t.ok ? 'ok  ' : 'FAIL'} ${(t.ms / 1000).toFixed(1).padStart(6)} s  ${t.name}`)
console.log(`  total ${((Date.now() - T0) / 1000).toFixed(1)} s`)
if (report.length) {
  mkdirSync('/tmp/b1-e2e', { recursive: true })
  writeFileSync('/tmp/b1-e2e/rows.md', report.join('\n'))
}
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`)
process.exit(failures === 0 ? 0 : 1)
