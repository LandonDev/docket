import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { query } from '@anthropic-ai/claude-agent-sdk'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { gateway, startGateway, type Gateway } from '../gateway'
import { withoutHostKeys } from './binaries'
import { metaClaudeEnv } from './claude'
import { CLAUDE_REBIND, CLAUDE_ROUTE_ENV, claudeWarm, pinClaudeRoute, spawnOrAdoptClaude } from './claudeWarm'
import { envDiff, warmKey, type WarmSpec } from './warm'

/** A stand-in CLI: stays up reading stdin until killed, like a CLI waiting for `initialize`. */
const spec = (over: Partial<WarmSpec> = {}): WarmSpec => ({
  command: 'sh',
  // the args a spawn adds (the pinned --settings) land in sh's $0 and $1
  args: ['-c', 'exec cat'],
  cwd: '/tmp',
  env: { PATH: process.env.PATH, ANTHROPIC_BASE_URL: 'http://127.0.0.1:1/claude/~t=T1;a=work', CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' },
  ...over
})

const exited = (proc: { once: (ev: 'exit', fn: () => void) => unknown; exitCode: number | null }): Promise<void> =>
  proc.exitCode !== null ? Promise.resolve() : new Promise((ok) => proc.once('exit', () => ok()))

/** The spec the real SDK hands `spawnClaudeCodeProcess` for a thread whose env is built now, the way the driver builds it. */
const sdkSpec = (title?: string): Promise<WarmSpec> =>
  new Promise((ok, fail) => {
    const abort = new AbortController()
    const timer = setTimeout(() => fail(new Error('the SDK never spawned')), 20_000)
    const q = query({
      prompt: (async function* () {})(),
      options: {
        abortController: abort,
        pathToClaudeCodeExecutable: process.execPath,
        cwd: tmpdir(),
        ...(title ? { title } : {}),
        env: { ...withoutHostKeys(process.env), ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' },
        spawnClaudeCodeProcess: (o) => {
          clearTimeout(timer)
          ok({ command: o.command, args: o.args, cwd: o.cwd, env: { ...o.env } })
          throw new Error('no spawn in a test')
        }
      }
    })
    void (async () => {
      try {
        for await (const _ of q) void _
      } catch {
        // the refused spawn
      } finally {
        abort.abort()
      }
    })()
  })

describe('the spec the Agent SDK computes', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('is one shape for two starts though this process inherited another SDK\'s version', async () => {
    // The shell or older app that started us ran another SDK; ours writes its own version into process.env at its first query.
    vi.stubEnv('CLAUDE_AGENT_SDK_VERSION', '0.0.1')
    const first = await sdkSpec()
    expect(process.env.CLAUDE_AGENT_SDK_VERSION).not.toBe('0.0.1')
    const second = await sdkSpec()
    expect(first.env.CLAUDE_AGENT_SDK_VERSION).toBe(process.env.CLAUDE_AGENT_SDK_VERSION)
    expect(envDiff(first, second, CLAUDE_REBIND)).toEqual([])
    expect(warmKey(second, CLAUDE_REBIND)).toBe(warmKey(first, CLAUDE_REBIND))
  }, 60_000)

  it('is one shape for two threads with different titles', async () => {
    const [first, second, untitled] = [await sdkSpec('Fix the parser'), await sdkSpec('Write the docs'), await sdkSpec()]
    expect(warmKey(second, CLAUDE_REBIND)).toBe(warmKey(first, CLAUDE_REBIND))
    expect(warmKey(untitled, CLAUDE_REBIND)).toBe(warmKey(first, CLAUDE_REBIND))
  }, 60_000)
})

describe('the warm Claude process', () => {
  let gw: Gateway
  let dataDir: string
  beforeAll(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'tc-claude-warm-'))
    gw = await startGateway({ claimShim: false, tls: null, dataDir })
  })
  afterEach(() => {
    claudeWarm.retire()
  })
  afterAll(async () => {
    claudeWarm.close()
    await gw.stop()
    await rm(dataDir, { recursive: true, force: true })
  })

  it('a cold start becomes the shape to keep warm; the same shape adopts it under the thread\'s scope', async () => {
    const scope = { thread: 'T1', account: 'work', pin: false }
    const cold = spawnOrAdoptClaude(spec(), undefined, { thread: 'T1', scope, warmable: true })
    expect(cold.warmId).toBeNull()
    expect(cold.proc.pid).toBeGreaterThan(0)
    cold.proc.kill('SIGTERM')
    await exited(cold.proc)

    await claudeWarm.settled()
    const status = claudeWarm.status()
    expect(status.warm).toHaveLength(1)
    const warmId = status.warm[0].id
    // The warm process carries the warm URL, nothing of T1, and the gateway knows the id as unadopted.
    expect(gw.warmIds()).toEqual([{ id: warmId, thread: null }])
    expect(gateway()?.warmClaudeUrl(warmId)).toBe(`${gw.url('claude')}/~w=${warmId}`)

    const next = { thread: 'T2', account: 'home', pin: true }
    const adopted = spawnOrAdoptClaude(spec({ env: { ...spec().env, ANTHROPIC_BASE_URL: 'http://127.0.0.1:1/claude/~t=T2;a=home;pin=1' } }), undefined, { thread: 'T2', scope: next, warmable: true })
    expect(adopted.warmId).toBe(warmId)
    expect(claudeWarm.status().warm).toEqual([])
    expect(gw.warmIds()).toEqual([{ id: warmId, thread: 'T2' }])

    // Its exit releases the id at the gateway; the shape started twice in a
    // minute, so its refill is already warm under a new id.
    adopted.proc.kill('SIGTERM')
    await exited(adopted.proc)
    await claudeWarm.settled()
    await new Promise((ok) => setTimeout(ok, 20))
    expect(gw.warmIds().map((w) => w.id)).not.toContain(warmId)
    expect(gw.warmIds()).toEqual([{ id: claudeWarm.status().warm[0].id, thread: null }])
  })

  it('a thread the shim routes elsewhere, or a resumed one, spawns cold and warms nothing', async () => {
    const cold = spawnOrAdoptClaude(spec(), undefined, { thread: 'T3', scope: null, warmable: false })
    expect(cold.warmId).toBeNull()
    expect(claudeWarm.status().pending).toBe(false)
    expect(claudeWarm.status().warm).toEqual([])
    cold.proc.kill('SIGTERM')
    await exited(cold.proc)
  })

  it('another shape boots cold and is kept warm beside the first', async () => {
    spawnOrAdoptClaude(spec(), undefined, { thread: 'T4', scope: null, warmable: true }).proc.kill('SIGTERM')
    await claudeWarm.settled()
    const first = claudeWarm.status().warm[0]?.id
    expect(first).toBeDefined()
    const other = spawnOrAdoptClaude(spec({ args: ['-c', 'exec cat -u'] }), undefined, { thread: 'T5', scope: null, warmable: true })
    expect(other.warmId).toBeNull()
    other.proc.kill('SIGTERM')
    await exited(other.proc)
    await claudeWarm.settled()
    // Newest shape first; the first shape's process stays.
    const [second, kept] = claudeWarm.status().warm.map((w) => w.id)
    expect(second).toBeDefined()
    expect(second).not.toBe(first)
    expect(kept).toBe(first)
    await new Promise((ok) => setTimeout(ok, 20))
    expect(gw.warmIds().map((w) => w.id).sort()).toEqual([first, second].sort())
  })

  it("a Meta thread's token-mode env is a shape of its own: it never adopts an Anthropic thread's warm process", async () => {
    spawnOrAdoptClaude(spec(), undefined, { thread: 'T6', scope: null, warmable: true }).proc.kill('SIGTERM')
    await claudeWarm.settled()
    expect(claudeWarm.status().warm).toHaveLength(1)
    const meta = spawnOrAdoptClaude(spec({ env: { ...spec().env, ...metaClaudeEnv({ provider: 'claude', model: 'muse-wonder-1.0' }) } }), undefined, { thread: 'T7', scope: null, warmable: true })
    expect(meta.warmId).toBeNull()
    meta.proc.kill('SIGTERM')
    await exited(meta.proc)
    await claudeWarm.settled()
    expect(claudeWarm.status().warm).toHaveLength(2)
  })

  it('the abort signal of an adopting thread kills the adopted process', async () => {
    spawnOrAdoptClaude(spec(), undefined, { thread: 'T6', scope: null, warmable: true }).proc.kill('SIGTERM')
    await claudeWarm.settled()
    const abort = new AbortController()
    const adopted = spawnOrAdoptClaude(spec(), abort.signal, { thread: 'T7', scope: null, warmable: true })
    expect(adopted.warmId).not.toBeNull()
    abort.abort()
    await exited(adopted.proc)
    expect(adopted.proc.exitCode === null || adopted.proc.signalCode === 'SIGTERM').toBe(true)
  })
})

describe('pinClaudeRoute', () => {
  const routed = { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787/claude/~t=T1;a=work', CLAUDE_CODE_OAUTH_TOKEN: 'routed' }
  const settingsOf = (args: string[]): Record<string, unknown> => JSON.parse(args[args.indexOf('--settings') + 1]) as Record<string, unknown>

  it("repeats a routed spawn's route in its flag settings, a key the env lacks as unset, and keeps the settings it had", () => {
    const args = ['--model', 'claude-opus-5-5', '--settings', JSON.stringify({ autoCompactEnabled: true })]
    const out = pinClaudeRoute(args, routed)
    const settings = settingsOf(out)
    expect(settings.autoCompactEnabled).toBe(true)
    expect(settings.apiKeyHelper).toBe('')
    const env = settings.env as Record<string, string>
    expect(Object.keys(env).sort()).toEqual([...CLAUDE_ROUTE_ENV].sort())
    expect(env.ANTHROPIC_BASE_URL).toBe(routed.ANTHROPIC_BASE_URL)
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe('routed')
    expect(env.ANTHROPIC_API_KEY).toBe('')
    expect(env.CLAUDE_CODE_USE_BEDROCK).toBe('')
    // the spec the pool keyed on is untouched
    expect(args[3]).toBe(JSON.stringify({ autoCompactEnabled: true }))
    expect(out.slice(0, 3)).toEqual(args.slice(0, 3))
  })

  it("keeps a Meta row's token and model pins, and adds --settings when there was none", () => {
    const env = { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8787/claude/~t=T1;a=key;s=meta', ...metaClaudeEnv({ provider: 'claude', model: 'muse-spark-1.3' }) }
    const out = pinClaudeRoute(['-p'], env)
    const pinned = settingsOf(out).env as Record<string, string>
    expect(pinned.ANTHROPIC_AUTH_TOKEN).toBe('routed')
    expect(pinned.ANTHROPIC_DEFAULT_HAIKU_MODEL).toBe('muse-spark-1.3')
    expect(pinned.CLAUDE_CODE_SUBAGENT_MODEL).toBe('muse-spark-1.3')
    expect(out[0]).toBe('-p')
    // an Anthropic thread leaves the person's model aliases alone
    expect(settingsOf(pinClaudeRoute([], routed)).env).not.toHaveProperty('ANTHROPIC_DEFAULT_HAIKU_MODEL')
  })

  it('reads the --settings=<json> form, and leaves a spawn with no route as it was', () => {
    const out = pinClaudeRoute([`--settings=${JSON.stringify({ fastMode: true })}`], routed)
    expect(out).toHaveLength(1)
    const settings = JSON.parse(out[0].slice('--settings='.length)) as { fastMode: boolean; env: Record<string, string> }
    expect(settings.fastMode).toBe(true)
    expect(settings.env.ANTHROPIC_BASE_URL).toBe(routed.ANTHROPIC_BASE_URL)
    const plain = ['--settings', '{}']
    expect(pinClaudeRoute(plain, { PATH: '/bin' })).toBe(plain)
  })
})
