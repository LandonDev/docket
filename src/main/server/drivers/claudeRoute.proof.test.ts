import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { query, type Options } from '@anthropic-ai/claude-agent-sdk'
import { resolveClaude } from './binaries'
import { spawnClaude } from './claudeWarm'

/**
 * A routed thread's address wins over the person's settings.json (claudeWarm.ts `pinClaudeRoute`), proven on the
 * real CLI. Aliax once wrote `env.ANTHROPIC_BASE_URL` (the unscoped shim address) into ~/.claude/settings.json, the
 * thread's config dir links that file, and the CLI applies a settings file's env over its process env: every thread
 * reached the gateway with no `~t=` scope. Here the config dir's settings.json holds that line and more (an API key,
 * a key helper, Bedrock), the process env holds the thread's scoped address, and a stand-in API on the loopback
 * records where each request arrived. The control spawns the CLI as the SDK would; the pinned case through
 * `spawnClaude`. No model is called and nothing leaves the machine.
 */

interface Seen {
  path: string
  apiKey: string | undefined
  authorization: string | undefined
}

let dir: string
let api: Server
let origin: string
const seen: Seen[] = []

beforeAll(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'tc-claude-route-')))
  api = createServer((req, res) => {
    seen.push({ path: req.url ?? '', apiKey: req.headers['x-api-key'] as string | undefined, authorization: req.headers.authorization })
    req.resume()
    // A 400 the CLI does not retry: the turn ends at once.
    res.writeHead(400, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'stand-in API' } }))
  })
  await new Promise<void>((ok) => api.listen(0, '127.0.0.1', ok))
  origin = `http://127.0.0.1:${(api.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((ok) => api.close(ok))
  rmSync(dir, { recursive: true, force: true })
})

/** One turn under a config dir whose settings.json holds `settingsEnv`; the paths the stand-in saw. */
async function turn(name: string, settings: Record<string, unknown>, pinned: boolean, settingSources?: Options['settingSources']): Promise<Seen[]> {
  const configDir = join(dir, name)
  mkdirSync(join(configDir), { recursive: true })
  writeFileSync(join(configDir, 'settings.json'), JSON.stringify(settings))
  writeFileSync(join(configDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true }))
  const cli = (await resolveClaude()).path
  const from = seen.length
  const options: Options = {
    cwd: dir,
    env: {
      PATH: process.env.PATH ?? '',
      HOME: join(dir, 'home'),
      CLAUDE_CONFIG_DIR: configDir,
      ANTHROPIC_BASE_URL: `${origin}/claude/~t=${name};a=work`,
      CLAUDE_CODE_OAUTH_TOKEN: 'routed',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      DISABLE_AUTOUPDATER: '1'
    },
    ...(cli ? { pathToClaudeCodeExecutable: cli } : {}),
    extraArgs: { settings: JSON.stringify({ autoCompactEnabled: true }) },
    ...(settingSources ? { settingSources } : {}),
    permissionMode: 'bypassPermissions',
    allowDangerouslySkipPermissions: true,
    ...(pinned
      ? {
          spawnClaudeCodeProcess: (o) =>
            spawnClaude({ command: o.command, args: o.args, cwd: o.cwd, env: o.env }, (o as { signal?: AbortSignal }).signal, name) as never
        }
      : {})
  }
  const q = query({ prompt: 'hi', options })
  try {
    for await (const msg of q) if (msg.type === 'result') break
  } catch {
    // the stand-in's refusal ends the turn
  }
  return seen.slice(from).filter((s) => s.path.includes('/v1/messages'))
}

/** What Aliax wrote for a terminal `claude`, and what else such a file could hold to move a thread off its route. */
const personSettings = (extra: Record<string, string> = {}): Record<string, unknown> => ({
  env: { ANTHROPIC_BASE_URL: `${origin}/unscoped`, ANTHROPIC_API_KEY: 'sk-ant-from-settings', ...extra },
  apiKeyHelper: 'echo sk-ant-from-helper'
})

describe("the person's settings.json cannot unroute a thread", () => {
  it('the control: spawned as the SDK would, the settings line sends the request unscoped under its key', async () => {
    const got = await turn('control', personSettings(), false)
    expect(got.length, 'the CLI reached the stand-in').toBeGreaterThan(0)
    // Without this the pinned case proves nothing: the file does override the process env.
    expect(got.every((s) => s.path.startsWith('/unscoped/'))).toBe(true)
  }, 90_000)

  it("pinned at the spawn: every request arrives with the thread's scope and its routed sign-in, not the file's key", async () => {
    const got = await turn('T1', personSettings(), true)
    expect(got.length).toBeGreaterThan(0)
    for (const s of got) {
      expect(s.path.startsWith('/claude/~t=T1;a=work/')).toBe(true)
      expect(s.apiKey).toBeUndefined()
      expect(s.authorization).toBe('Bearer routed')
    }
  }, 90_000)

  // A fenced Work or marked code thread reads only the user file, or none (claude.ts `fenceWorkOptions`); the flag's
  // settings apply under either.
  it('the control for a fenced Work thread: reading the user file alone, unpinned, it goes unscoped', async () => {
    const got = await turn('control-user', personSettings(), false, ['user'])
    expect(got.length).toBeGreaterThan(0)
    expect(got.every((s) => s.path.startsWith('/unscoped/'))).toBe(true)
  }, 90_000)

  for (const [label, sources] of [['the user file alone', ['user']], ['no settings files', []]] as const) {
    it(`a fenced thread that reads ${label} still arrives scoped under its routed sign-in`, async () => {
      const name = `F${sources.length}`
      const got = await turn(name, personSettings(), true, [...sources])
      expect(got.length).toBeGreaterThan(0)
      for (const s of got) {
        expect(s.path.startsWith(`/claude/~t=${name};a=work/`)).toBe(true)
        expect(s.apiKey).toBeUndefined()
        expect(s.authorization).toBe('Bearer routed')
      }
    }, 90_000)
  }

  it('a file that turns on Bedrock or a socket of its own still leaves the thread on its route', async () => {
    const got = await turn('T2', personSettings({ CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_UNIX_SOCKET: join(dir, 'nobody.sock') }), true)
    expect(got.length).toBeGreaterThan(0)
    expect(got.every((s) => s.path.startsWith('/claude/~t=T2;a=work/'))).toBe(true)
  }, 90_000)
})
