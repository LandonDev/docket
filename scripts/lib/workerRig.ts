/**
 * The proof of a home box with its Linux workers (scripts/e2e-workers.ts, scripts/e2e-worker-moves.ts): isolated
 * headless instances of the BUILT tree, each with its own HOME, userData, key-file vault and port, one scripted model
 * for all, and workers joined by the real `docket-join`. Import `./lib/asOwner` before this. Nothing here touches the
 * box's live service, a real HOME or vault, or a real provider.
 */
import { Database } from 'bun:sqlite'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromiumEncrypt, deriveChromiumKey } from 'aliax-core/vault'
import { fakeMessage, startFakeProvider, type FakeRequest, type FakeTool } from '../journeys/lib/fakeProvider'
import { E2E_APP_TOKEN_SEED, withAppToken } from './appToken'

const REPO = resolve(import.meta.dir, '../..')
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export interface Inst {
  name: string
  home: string
  tmp: string
  data: string
  work: string
  log: string
  remote: number
  extra: Record<string, string>
  env: string
  proc?: ChildProcess
}
export interface Meta {
  id: string
  title: string
  cwd: string
  status: string
  worktree?: string | null
  parentId: string | null
  masterId: string | null
  archived: boolean
}
type Row = { seq: number; event: { type: string; text?: string; [key: string]: unknown } }

/** What a thread's message asks of the scripted model: `RUN[<shell command>]` runs it once, then the turn ends. */
export const RUN = /RUN\[([^\]]+)\]/g

export class Rig {
  readonly root: string
  readonly made: Inst[] = []
  failures = 0
  /** Each shell command the model asked for, by thread text: a turn that ran twice asks twice. */
  readonly asked: string[] = []
  private provider: ReturnType<typeof startFakeProvider>

  constructor(name: string) {
    if (!existsSync(join(REPO, 'out', 'main', 'index.js'))) throw new Error('out/main is missing: run electron-vite build first')
    this.root = realpathSync(mkdtempSync(join(tmpdir(), `tc-${name}-`)))
    this.provider = startFakeProvider(() => {}, undefined, undefined, (body, id) => this.answer(body, id))
  }

  private answer(body: FakeRequest, id: string): Response | undefined {
    const users = (body.messages ?? []).filter((m) => m.role === 'user')
    const texts = users.flatMap(({ content }) => (typeof content === 'string' ? [content] : content.filter((b) => b.type === 'text').map((b) => b.text ?? ''))).join('\n')
    const said = JSON.stringify(body.messages ?? [])
    const bash = body.tools?.find((t) => t.name === 'Bash')?.name
    let tool: FakeTool | undefined
    for (const [i, m] of [...texts.matchAll(RUN)].entries()) {
      const call = `toolu_worker_${i}_${Buffer.from(m[1]).toString('hex').slice(0, 24)}`
      if (!bash || said.includes(`"tool_use_id":"${call}"`)) continue
      this.asked.push(m[1])
      tool = { id: call, name: bash, input: { command: m[1], description: 'Proof step', timeout: 300_000 } }
      break
    }
    return new Response(fakeMessage(body.model ?? 'claude-opus-5-5', tool, id), { headers: { 'content-type': 'text/event-stream' } })
  }

  check = (name: string, ok: boolean, detail = ''): boolean => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail.slice(0, 700)})` : ''}`)
    if (!ok) this.failures++
    return ok
  }
  note = (line: string): void => console.log(`      ${line}`)

  /** One stage; with STAGES=56 only those whose number is in it. */
  async stage(name: string, fn: () => Promise<void>): Promise<void> {
    if (process.env.STAGES && !process.env.STAGES.includes(name[0])) return
    const at = Date.now()
    console.log(`\n── ${name}`)
    try {
      await fn()
    } catch (err) {
      this.check(`${name}: ran to the end`, false, (err as Error).message)
    }
    this.note(`${Math.round((Date.now() - at) / 1000)} s`)
  }

  async until(label: string, ms: number, test: () => Promise<unknown> | unknown, every = 400): Promise<void> {
    const end = Date.now() + ms
    let last = ''
    while (Date.now() < end) {
      try {
        if (await test()) return
      } catch (err) {
        last = (err as Error).message
      }
      await sleep(every)
    }
    throw new Error(`timed out: ${label}${last ? ` (${last})` : ''}`)
  }

  async inst(name: string, extra: Record<string, string> = {}): Promise<Inst> {
    const base = join(this.root, name)
    const remote = await new Promise<number>((ok) => {
      const s = createServer()
      s.listen(0, '127.0.0.1', () => {
        const { port } = s.address() as { port: number }
        s.close(() => ok(port))
      })
    })
    const i: Inst = { name, home: join(base, 'home'), tmp: join(base, 'tmp'), data: join(base, 'data'), work: join(base, 'home', 'work'), log: join(this.root, `${name}.log`), remote, extra, env: '' }
    for (const d of [i.home, i.tmp, i.data, i.work, join(i.home, '.codex'), join(i.home, '.claude')]) mkdirSync(d, { recursive: true })
    writeFileSync(join(i.home, '.gitconfig'), '[user]\n\tname = Proof\n\temail = proof@example.test\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n')
    this.vault(i, {})
    this.made.push(i)
    return i
  }

  /** A vault under a key file; `account` gives it one long-lived Claude token the scripted model takes. */
  vault(i: Inst, o: { account?: string }): void {
    const dir = join(i.data, 'aliax')
    mkdirSync(join(dir, 'secrets'), { recursive: true, mode: 0o700 })
    const password = randomBytes(32).toString('hex')
    writeFileSync(join(dir, 'vault.key'), `${password}\n`, { mode: 0o600 })
    writeFileSync(join(dir, 'profiles.json'), JSON.stringify(o.account ? { 'claude-code': [{ name: o.account, email: o.account, accountId: 'journey-practice', createdAt: Date.now(), static: true }] } : {}))
    if (!o.account) return
    const keychain = JSON.stringify({ claudeAiOauth: { accessToken: 'JOURNEY-LOOPBACK', expiresAt: Date.now() + 365 * 86_400_000, scopes: ['user:inference', 'user:profile'] } })
    const blob = JSON.stringify({ keychain, oauthAccount: { accountUuid: 'journey-practice', emailAddress: o.account } })
    writeFileSync(join(dir, 'secrets', `claude-code__${encodeURIComponent(o.account)}.bin`), chromiumEncrypt(deriveChromiumKey(password), blob), { mode: 0o600 })
  }

  launch(i: Inst): void {
    const env: Record<string, string> = {
      ...(process.env as Record<string, string>),
      HOME: i.home,
      TMPDIR: i.tmp,
      WINVM_DIR: `${i.data}/no-vm`,
      TEMP_CODE_USER_DATA: i.data,
      TEMP_CODE_APP_TOKEN_SEED: E2E_APP_TOKEN_SEED,
      TEMP_CODE_HEADLESS: '1',
      TEMP_CODE_REMOTE_PORT: String(i.remote),
      TEMP_CODE_ALIAX_DATA_DIR: join(i.data, 'aliax'),
      TEMP_CODE_FAKE_PROVIDERS: `http://127.0.0.1:${this.provider.port}`,
      TEMP_CODE_GATEWAY_ROLE: 'owner',
      TEMP_CODE_CLAIM_SHIM: '0',
      TEMP_CODE_WORK_ROOT: i.work,
      CLAUDE_CONFIG_DIR: join(i.home, '.claude'),
      CODEX_HOME: join(i.home, '.codex'),
      AGENT_CLI_CREDENTIAL_STORE: 'file',
      NODE_ENV: 'production',
      SHELL: '/bin/bash',
      ...i.extra
    }
    for (const key of ['ELECTRON_RUN_AS_NODE', 'TEMP_CODE_DEBUG_PORT', 'TEMP_CODE_THREAD', 'TEMP_CODE_INSTANCE', 'TEMP_CODE_CALL', 'CLAUDECODE']) delete env[key]
    // The live service's keys, and this thread's own model settings, reach no proof instance.
    for (const key of Object.keys(env)) if (/^(TEMP_CODE_(HUB|APNS)_|ANTHROPIC_|CLAUDE_CODE_|CLAUDE_PID)/.test(key)) delete env[key]
    rmSync(join(i.data, 'server.json'), { force: true })
    appendFileSync(i.log, `\n===== launch ${new Date().toISOString()}\n`)
    // `TC_OTHERS_APP`: another built checkout the home box and the giver run, so a worker on this one is proved beside
    // the Docket they have today.
    const app = i.name.includes('worker') ? REPO : (process.env.TC_OTHERS_APP ?? REPO)
    const electron = join(app, 'node_modules', '.bin', 'electron')
    i.proc = spawn('xvfb-run', ['-a', '-s', '-screen 0 1280x800x24 -nolisten tcp', 'dbus-run-session', '--', electron, '.'], { cwd: app, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    i.proc.stdout?.on('data', (c: Buffer) => appendFileSync(i.log, c))
    i.proc.stderr?.on('data', (c: Buffer) => appendFileSync(i.log, c))
  }

  async up(i: Inst): Promise<void> {
    await this.until(`${i.name} up`, 180_000, () => existsSync(join(i.data, 'server.json')))
    await this.until(`${i.name} answers`, 60_000, async () => (i.env = (await this.rpc<{ environmentId: string }>(i, 'remote.status')).environmentId))
  }
  async start(...list: Inst[]): Promise<void> {
    for (const i of list) this.launch(i)
    await Promise.all(list.map((i) => this.up(i)))
  }

  /** Every process started under an instance's userData. */
  pids(i: Inst): number[] {
    return readdirSync('/proc').filter((e) => /^\d+$/.test(e)).map(Number).filter((pid) => {
      try {
        return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`TEMP_CODE_USER_DATA=${i.data}`)
      } catch {
        return false
      }
    })
  }
  /** `kill` ends it as a power cut does: nothing is written on the way out. */
  async stop(i: Inst, how: 'quit' | 'kill' = 'quit'): Promise<void> {
    const gone = (): boolean => !i.proc || i.proc.exitCode !== null || i.proc.signalCode !== null
    if (how === 'quit' && i.proc?.pid && !gone()) {
      for (const pid of this.pids(i).filter((p) => p !== i.proc?.pid)) {
        try {
          if (/electron\/dist\/electron\0\.\0?$/.test(readFileSync(`/proc/${pid}/cmdline`, 'utf8'))) process.kill(pid, 'SIGTERM')
        } catch {
          // gone
        }
      }
      await this.until(`${i.name} stops`, 40_000, gone).catch(() => {})
    }
    for (let round = 0; round < 3; round++)
      for (const pid of this.pids(i)) {
        try {
          process.kill(pid, 'SIGKILL')
        } catch {
          // gone
        }
      }
    await sleep(500)
  }
  async restart(i: Inst, how: 'quit' | 'kill' = 'quit'): Promise<void> {
    await this.stop(i, how)
    await this.start(i)
  }

  port = (i: Inst): number => (JSON.parse(readFileSync(join(i.data, 'server.json'), 'utf8')) as { port: number }).port

  /** One request on an instance's local socket, as its owner (asOwner.ts). */
  rpc<T = any>(i: Inst, method: string, params: unknown = {}, ms = 120_000): Promise<T> {
    return new Promise<T>((ok, fail) => {
      const ws = new WebSocket(`ws://127.0.0.1:${this.port(i)}/`)
      const timer = setTimeout(() => (ws.close(), fail(new Error(`${i.name}: no answer to ${method}`))), ms)
      const end = (fn: () => void): void => (clearTimeout(timer), ws.close(), fn())
      ws.addEventListener('open', () => ws.send(JSON.stringify({ id: 'e2e', method, params: withAppToken(method, params as Record<string, unknown>) })))
      ws.addEventListener('message', (ev) => {
        const frame = JSON.parse(String(ev.data)) as { id?: string; ok?: boolean; result?: T; error?: string }
        if (frame.id !== 'e2e') return
        end(() => (frame.ok ? ok(frame.result as T) : fail(new Error(`${i.name}: ${method}: ${frame.error}`))))
      })
      ws.addEventListener('error', () => end(() => fail(new Error(`${i.name}: socket error on ${method}`))))
    })
  }
  refused = (p: Promise<unknown>): Promise<string> => p.then(() => '', (err: Error) => err.message)

  threads = (i: Inst): Promise<Meta[]> => this.rpc<Meta[]>(i, 'session.list')
  thread = async (i: Inst, id: string): Promise<Meta | undefined> => (await this.threads(i)).find((t) => t.id === bare(id))
  rows = (i: Inst, id: string): Promise<Row[]> => this.rpc<Row[]>(i, 'session.events', { sessionId: bare(id), afterSeq: 0 })
  setting(i: Inst, key: string): string | null {
    const file = ['docket.db', 'temp-code.db'].map((n) => join(i.data, n)).find(existsSync)!
    const db = new Database(file, { readonly: true })
    try {
      return (db.query('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | null)?.value ?? null
    } finally {
      db.close()
    }
  }
  logText = (i: Inst): string => (existsSync(i.log) ? readFileSync(i.log, 'utf8') : '')
  /** Every byte an instance keeps outside its caches and builds, for a secret that must not be there. */
  holds(i: Inst, text: string): string[] {
    const out = Bun.spawnSync(['grep', '-rlaF', '--', text, i.data, i.log, i.home, i.tmp]).stdout.toString().trim()
    return out ? out.split('\n') : []
  }

  git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'Proof', GIT_AUTHOR_EMAIL: 'proof@example.test', GIT_COMMITTER_NAME: 'Proof', GIT_COMMITTER_EMAIL: 'proof@example.test', GIT_CONFIG_GLOBAL: '/dev/null' } }).trim()

  /** `giver` plays his Mac: it saves the box, and the box names it the giver. */
  async giver(mac: Inst, box: Inst): Promise<void> {
    const key = await this.rpc<{ token: string; key: { id: string } }>(box, 'remote.keys.create', { name: 'giver (e2e)', audience: 'client', caps: ['read', 'operate', 'approve', 'admin'] })
    await this.rpc(box, 'devices.setGiver', { keyId: key.key.id, name: 'giver (e2e)' })
    await this.rpc(mac, 'remote.environments.add', { url: `http://127.0.0.1:${box.remote}`, key: key.token, name: 'box' })
    await this.until("the giver's identity is on the box", 90_000, async () => !!(await this.rpc<{ giver: { identity?: unknown } | null }>(box, 'devices.giver')).giver?.identity)
    await this.until("the giver's link is up", 60_000, async () => (await this.rpc<{ box: unknown }>(mac, 'devices.computers')).box != null)
  }

  /** A worker joined by the real command, with no window and no owner's key: the link on stdin, the words read, Allow. */
  async join(mac: Inst, worker: Inst, name: string): Promise<{ link: string; out: string; code: number | null; words: string }> {
    const made = await this.rpc<{ link: string; pairingId: string }>(mac, 'devices.setup.make', { name, items: { accounts: true, lifeos: false, reader: false, folders: false }, workspaces: [], kind: { kind: 'own' } })
    const { TEMP_CODE_OWNER_KEY: _key, ...env } = process.env
    const p = spawn('node', [join(REPO, 'scripts/worker/docket-join.mjs')], { env: { ...env, TEMP_CODE_USER_DATA: worker.data } })
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (out += d))
    const done = new Promise<number | null>((r) => p.once('close', r))
    p.stdin.end(`${made.link}\n`)
    const words = (): string => /The words here: (.+)/.exec(out)?.[1].trim() ?? ''
    await this.until(`${worker.name} says its words`, 60_000, () => words() || p.exitCode !== null)
    let asking: { pairingId: string; state: string; words?: string[] } | undefined
    await this.until('the giver is asked', 90_000, async () => (asking = (await this.rpc<{ links: { pairingId: string; state: string; words?: string[] }[] }>(mac, 'devices.setup.links')).links.find((l) => l.pairingId === made.pairingId))?.state === 'asking')
    this.check(`${name}: the three words match`, asking?.words?.join(' ') === words() && words() !== '', `${words()} / ${asking?.words?.join(' ')}`)
    await this.rpc(mac, 'devices.setup.allow', { pairingId: made.pairingId })
    return { link: made.link, code: await done, out, words: words() }
  }

  async end(): Promise<never> {
    for (const i of this.made) await this.stop(i, 'kill')
    void this.provider.stop(true)
    if (this.failures === 0 && process.env.TC_KEEP !== '1') rmSync(this.root, { recursive: true, force: true })
    else this.note(`left for inspection: ${this.root}`)
    console.log(this.failures ? `\n${this.failures} FAILED` : '\nALL PASS')
    process.exit(this.failures ? 1 : 0)
  }
}

/** The thread's own id in a far one (`<host>:<id>`). */
export const bare = (id: string): string => id.slice(id.lastIndexOf(':') + 1)
