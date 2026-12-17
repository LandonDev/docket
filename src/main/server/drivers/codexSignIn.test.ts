import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, SessionMeta } from '@shared/events'
import {
  CODEX_NO_ACCOUNT,
  CODEX_ROUTED_ACCOUNT,
  CODEX_ROUTED_TOKEN,
  CODEX_SIGN_IN_REFUSED,
  CodexSignInError,
  codexRowWarning,
  codexSignInFile,
  dropRoutedPlaceholder,
  ensureCodexSignIn,
  personCodexHome,
  setCodexSignInFile
} from './codexSignIn'
import { classifyFailure } from '../failureKind'

/**
 * Codex on a computer nobody signed in to (codexSignIn.ts): with no auth.json the app-server is pointed at the
 * thread's gateway port and signed in in memory with placeholders; with one, nothing changes. A fake app-server
 * stands in for the CLI, as in codex-astra.test.ts.
 */

type Frame = { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message: string } }
type Script = (proc: FakeProc, frame: Frame) => void

class FakeProc extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  stdin: Writable
  pid = 4243
  constructor(script: Script) {
    super()
    this.stdin = new Writable({
      write: (chunk, _enc, cb) => {
        for (const line of String(chunk).split('\n')) if (line) script(this, JSON.parse(line))
        cb()
      }
    })
  }
  reply(id: number, result: unknown): void {
    this.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n')
  }
  fail(id: number, message: string): void {
    this.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32600, message } }) + '\n')
  }
  kill(): void {}
}

const scripts: Script[] = []
const spawned: { proc: FakeProc; argv: string[] }[] = []
const ROUTE = 'https://127.0.0.1:4443/codex'
let routedUrl: string | null = ROUTE

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawn: (file: string, args: string[]) => {
    const script = scripts.shift()
    if (!script) throw new Error('no script for this spawn')
    const proc = new FakeProc(script)
    spawned.push({ proc, argv: [file, ...args] })
    return proc
  }
}))
vi.mock('./binaries', () => ({ resolveBinary: async () => '/fake/codex', harnessEnv: async () => ({}) }))
vi.mock('../endpoint', () => ({ routedEndpointFor: async () => ({ url: routedUrl, account: routedUrl ? 'box-codex' : null }) }))
vi.mock('../apptools', () => ({ bridgeMcpConfig: vi.fn(() => null) }))
vi.mock('../gatewayObserve', () => ({ observeCodexSnapshot: () => {} }))
vi.mock('../batch', () => ({ masterEditRefusal: () => null }))

const { codexDriver, codexWarm, bootOptions } = await import('./codex')

const session = { id: 'sess-signin', cwd: '/repo', model: 'gpt-6-astra', provider: 'codex', permission: 'auto', reasoning: 'medium', fast: false, ultrafast: false, nativeId: null, goal: null } as unknown as SessionMeta

let events: AgentEvent[]
let requests: Frame[]
let replies: Frame[]
const said: string[] = []

/** An app-server that records every frame; `signedIn` says what account/read finds. */
const app = ({ signedIn = false, refuseLogin = false } = {}): Script => (proc, frame) => {
  if (frame.method === undefined) {
    replies.push(frame)
    return
  }
  requests.push(frame)
  if (frame.id === undefined) return
  if (frame.method === 'thread/start') proc.reply(frame.id, { thread: { id: 't1' } })
  else if (frame.method === 'account/read') proc.reply(frame.id, { account: signedIn ? { type: 'chatgpt', email: 'him@example.com' } : null, requiresOpenaiAuth: true })
  else if (frame.method === 'account/login/start' && refuseLogin) proc.fail(frame.id, `failed to set external auth: invalid ID token format (${CODEX_ROUTED_TOKEN})`)
  else proc.reply(frame.id, {})
}

async function start(script: Script) {
  vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
  scripts.push(script)
  const handle = await codexDriver.start({ session, emit: (e) => events.push(e), setNativeId: () => {}, requestApproval: async () => true })
  return handle
}
const methods = () => requests.map((r) => r.method)
const threadConfig = () => requests.find((r) => r.method === 'thread/start')?.params?.config as Record<string, unknown>

beforeEach(() => {
  events = []
  requests = []
  replies = []
  said.length = 0
  spawned.length = 0
  scripts.length = 0
  routedUrl = ROUTE
  bootOptions.backoffMs = [0, 0]
  for (const level of ['log', 'warn', 'error', 'info', 'debug'] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void said.push(args.map(String).join(' ')))
})

afterEach(() => {
  codexWarm.retire()
  for (const { proc } of spawned) proc.emit('exit', 0)
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  setCodexSignInFile(true)
  bootOptions.backoffMs = [1500, 4000]
})

describe('a Codex thread on a computer with no sign-in', () => {
  beforeEach(() => setCodexSignInFile(false))

  it('starts in ChatGPT mode: the process takes the gateway port, opts in, signs in with placeholders before its thread', async () => {
    const handle = await start(app())
    const argv = spawned[0].argv.join(' ')
    expect(argv).toContain(`chatgpt_base_url="${ROUTE}"`)
    expect(argv.indexOf('chatgpt_base_url')).toBeLessThan(argv.indexOf('app-server'))
    expect(requests[0]).toMatchObject({ method: 'initialize', params: { capabilities: { experimentalApi: true } } })
    expect(methods().slice(0, 3)).toEqual(['initialize', 'account/read', 'account/login/start'])
    expect(requests[2].params).toEqual({ type: 'chatgptAuthTokens', accessToken: CODEX_ROUTED_TOKEN, chatgptAccountId: CODEX_ROUTED_ACCOUNT, chatgptPlanType: null })
    expect(methods().indexOf('account/login/start')).toBeLessThan(methods().indexOf('thread/start'))
    // The thread's own requests go to the same port: the gateway's route.
    expect(threadConfig().chatgpt_base_url).toBe(ROUTE)
    await handle.dispose()
  })

  it("refuses Codex's ask for fresh tokens after a 401, and says nothing of it as a decision", async () => {
    const handle = await start(app())
    spawned[0].proc.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'account/chatgptAuthTokens/refresh', params: { reason: 'unauthorized', previousAccountId: CODEX_ROUTED_ACCOUNT } }) + '\n')
    await new Promise((r) => setTimeout(r, 20))
    expect(replies.find((r) => r.id === 99)?.error?.message).toMatch(/gateway/)
    expect(events.filter((e) => e.type === 'error')).toEqual([])
    await handle.dispose()
  })

  it('a process already signed in (a keyring sign-in) is left as it is', async () => {
    const handle = await start(app({ signedIn: true }))
    expect(methods()).not.toContain('account/login/start')
    expect(threadConfig().chatgpt_base_url).toBe(ROUTE)
    await handle.dispose()
  })

  it('with no account Docket can route, the thread says so in his words and runs nothing', async () => {
    routedUrl = null
    scripts.push(app())
    await expect(codexDriver.start({ session, emit: (e) => events.push(e), setNativeId: () => {}, requestApproval: async () => true })).rejects.toThrow(CODEX_NO_ACCOUNT)
    expect(spawned).toEqual([])
    scripts.length = 0
  })

  it('a Codex that refuses the sign-in is named in his words, and the token is in no error', async () => {
    vi.stubEnv('TEMP_CODE_WARM_HARNESS', '0')
    scripts.push(app({ refuseLogin: true }))
    const err = await codexDriver.start({ session, emit: (e) => events.push(e), setNativeId: () => {}, requestApproval: async () => true }).catch((e: Error) => e)
    expect((err as Error).message).toBe(CODEX_SIGN_IN_REFUSED)
    expect(JSON.stringify(events)).not.toContain(CODEX_ROUTED_TOKEN)
  })

  it('the placeholder is in no log line and no file', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tc-codex-signin-'))
    try {
      vi.stubEnv('CODEX_HOME', home)
      setCodexSignInFile(null)
      const handle = await start(app())
      await handle.dispose()
      expect(methods()).toContain('account/login/start')
      expect(said.join('\n')).not.toContain(CODEX_ROUTED_TOKEN)
      expect(said.join('\n')).not.toContain(CODEX_ROUTED_TOKEN.split('.')[1])
      expect(readdirSync(home)).toEqual([])
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

describe('a Codex thread on a computer signed in by hand', () => {
  it('never reads, writes or replaces the auth.json, and boots as before', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tc-codex-signin-'))
    const auth = join(home, 'auth.json')
    writeFileSync(auth, '{"tokens":"his own"}')
    const before = statSync(auth)
    try {
      vi.stubEnv('CODEX_HOME', home)
      setCodexSignInFile(null)
      const handle = await start(app({ signedIn: true }))
      await handle.dispose()
      expect(readFileSync(auth, 'utf8')).toBe('{"tokens":"his own"}')
      expect(statSync(auth).mtimeMs).toBe(before.mtimeMs)
      expect(spawned[0].argv.join(' ')).not.toContain('chatgpt_base_url')
      expect(requests[0].params).not.toHaveProperty('capabilities')
      expect(methods()).not.toContain('account/read')
      expect(methods()).not.toContain('account/login/start')
      expect(threadConfig().chatgpt_base_url).toBe(ROUTE)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

describe('the sign-in parts', () => {
  afterEach(() => setCodexSignInFile(true))

  it("asks only whether the home's auth.json is there, under CODEX_HOME or the home's .codex on every platform", () => {
    setCodexSignInFile(null)
    const asked: string[] = []
    expect(codexSignInFile('/h/.codex', (p) => (asked.push(p), false))).toBe(false)
    expect(asked).toEqual([join('/h/.codex', 'auth.json')])
    expect(personCodexHome({ CODEX_HOME: '/custom' }, '/h')).toBe('/custom')
    expect(personCodexHome({}, '/h')).toBe(join('/h', '.codex'))
    expect(personCodexHome({}, 'C:\\Users\\him')).toBe(join('C:\\Users\\him', '.codex'))
  })

  it('the placeholder is a JWT in shape, with no expiry to refresh on', () => {
    const parts = CODEX_ROUTED_TOKEN.split('.')
    expect(parts).toHaveLength(3)
    expect(parts.every(Boolean)).toBe(true)
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString())
    expect(claims).not.toHaveProperty('exp')
    expect(claims['https://api.openai.com/auth'].chatgpt_account_id).toBe(CODEX_ROUTED_ACCOUNT)
  })

  it('ensureCodexSignIn leaves a signed-in process alone and throws his words, without the token, when refused', async () => {
    const calls: string[] = []
    expect(await ensureCodexSignIn({ request: async (m) => (calls.push(m), { account: { type: 'chatgpt' } }) })).toBe('own')
    expect(calls).toEqual(['account/read'])
    const refused = ensureCodexSignIn({ request: async (m) => { if (m === 'account/login/start') throw new Error(CODEX_ROUTED_TOKEN); return { account: null } } })
    await expect(refused).rejects.toBeInstanceOf(CodexSignInError)
    await expect(refused).rejects.toThrow(CODEX_SIGN_IN_REFUSED)
  })

  it('the gateway drops the placeholder account header and keeps a real one', () => {
    const placeholder: Record<string, string> = { 'chatgpt-account-id': CODEX_ROUTED_ACCOUNT, authorization: 'Bearer x' }
    dropRoutedPlaceholder(placeholder)
    expect(placeholder).toEqual({ authorization: 'Bearer x' })
    const real: Record<string, string> = { 'chatgpt-account-id': 'acct-123' }
    dropRoutedPlaceholder(real)
    expect(real).toEqual({ 'chatgpt-account-id': 'acct-123' })
  })

  it("the Agent apps row warns only when Codex is installed with no sign-in and no account to route", () => {
    expect(codexRowWarning({ found: true }, false, 0)).toBe(CODEX_NO_ACCOUNT)
    expect(codexRowWarning({ found: true }, true, 0)).toBeNull()
    expect(codexRowWarning({ found: true }, false, 1)).toBeNull()
    expect(codexRowWarning({ found: false }, false, 0)).toBeNull()
    expect(codexRowWarning({ found: true, error: 'app tools unavailable for Codex' }, false, 0)).toBeNull()
  })
})

describe("Codex's 401 with no sign-in", () => {
  const ctx = (message: string) => ({ message, provider: 'codex' as const, model: 'gpt-6-astra', account: 'box-codex', accountKnown: true, modelVisible: true })

  it('reads as not signed in on this computer, not as a lapsed session', () => {
    const raw = 'unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses'
    const failure = classifyFailure(ctx(raw))
    expect(failure.kind).toBe('oauth_expired')
    expect(failure.summary).toBe('Codex is not signed in on this computer')
    expect(failure.cause).toMatch(/Sign in to Codex on this computer/)
  })

  it("the driver's own refusals carry their words to the card", () => {
    expect(classifyFailure(ctx(CODEX_NO_ACCOUNT)).cause).toBe(CODEX_NO_ACCOUNT)
    expect(classifyFailure(ctx(CODEX_SIGN_IN_REFUSED)).cause).toBe(CODEX_SIGN_IN_REFUSED)
  })
})
