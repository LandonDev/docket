import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Options, query as Query, SpawnedProcess } from '@anthropic-ai/claude-agent-sdk'
import type { SessionMeta } from '@shared/events'

/**
 * No Claude start on Linux asks for Node's process report: the report holds the main thread until every worker thread
 * has answered (drivers/binaries.ts `bundledClaudeExe`). Each of the host's three callers of `query()` runs here with
 * the real choice of CLI and the real SDK, up to the spawn: no CLI starts.
 */
const home = vi.hoisted(() => ({ was: process.env.HOME, dir: '' }))
const asked = vi.hoisted(() => [] as (Options | undefined)[])

vi.mock('electron', () => ({ nativeImage: {} }))
vi.unmock('./title')
vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const sdk = await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>()
  const query = (({ options }: Parameters<typeof Query>[0]) => {
    asked.push(options)
    const none = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), killed: false, exitCode: null, kill: () => true })
    sdk.query({ prompt: (async function* () {})(), options: { ...options, spawnClaudeCodeProcess: () => none as unknown as SpawnedProcess } }).close()
    return (async function* () {})()
  }) as unknown as typeof Query
  return { ...sdk, query }
})
vi.mock('../endpoint', () => ({ routedEndpointFor: async () => ({ url: null }) }))

// No standalone `claude` of this computer's: the bundled CLI is the one chosen.
home.dir = mkdtempSync(join(tmpdir(), 'tc-claude-start-'))
process.env.HOME = home.dir
const { claudeDriver } = await import('./claude')
const { generateText } = await import('./title')
const { fimComplete } = await import('../fim')
const { resolveClaude } = await import('./binaries')

afterAll(() => {
  if (home.was === undefined) delete process.env.HOME
  else process.env.HOME = home.was
  rmSync(home.dir, { recursive: true, force: true })
})

describe.runIf(process.platform === 'linux')('a Claude start on Linux', () => {
  const report = vi.spyOn(process.report, 'getReport')
  beforeEach(() => {
    asked.length = 0
    report.mockClear()
  })

  const starts: Record<string, () => Promise<unknown>> = {
    'a thread': async () => {
      const session = { id: 'nr-1', provider: 'claude', cwd: '/repo', model: 'claude-opus-5-5', reasoning: 'high', permission: 'safe', context1m: false, nativeId: null } as SessionMeta
      const handle = await claudeDriver.start({ session, emit: () => {}, setNativeId: () => {}, requestApproval: async () => false })
      await handle.dispose()
    },
    'a title': () => generateText('Write a title'),
    'a completion': () => fimComplete('/repo', 'a.ts', 'const a = ', '')
  }

  it.each(Object.keys(starts))('%s names the bundled glibc CLI, and the SDK asks for no process report', async (name) => {
    expect((await resolveClaude()).path).toBeNull()
    await starts[name]()
    expect(asked).toHaveLength(1)
    const path = asked[0]?.pathToClaudeCodeExecutable
    expect(path && basename(dirname(path))).toBe(`claude-agent-sdk-linux-${process.arch}`)
    expect(report).not.toHaveBeenCalled()
  })
})
