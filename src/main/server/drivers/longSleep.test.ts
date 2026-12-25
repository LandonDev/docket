import { afterEach, expect, it, vi } from 'vitest'
import { query, type HookCallbackMatcher, type Options } from '@anthropic-ai/claude-agent-sdk'
import type { SessionMeta } from '@shared/events'
import type { DriverHandle } from './types'

vi.mock('electron', () => ({ nativeImage: {} }))
vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>()),
  query: vi.fn()
}))
vi.mock('./binaries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./binaries')>()),
  resolveClaude: async () => ({ path: null })
}))
vi.mock('../endpoint', () => ({ routedEndpointFor: async () => ({ url: null }) }))

const { claudeDriver } = await import('./claude')
const { leadingSleepSeconds, LONG_SLEEP_REFUSAL } = await import('./longSleep')

const handles: DriverHandle[] = []
afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.dispose()
})

async function spawnOptions(permission: SessionMeta['permission']): Promise<Options> {
  vi.mocked(query).mockImplementation(({ prompt }) => (async function* () {
    if (typeof prompt !== 'string') for await (const _message of prompt) { /* No CLI output. */ }
  })() as ReturnType<typeof query>)
  const session = { id: 's-1', provider: 'claude', cwd: '/repo', model: 'claude-opus-5-6', reasoning: 'high', permission, context1m: false, nativeId: null, parentId: null, threadType: 'chat' } as SessionMeta
  handles.push(await claudeDriver.start({ session, emit: () => {}, setNativeId: () => {}, requestApproval: async () => false }))
  return vi.mocked(query).mock.calls.at(-1)![0].options!
}

/** The reasons the driver's PreToolUse hooks refuse this Bash call with. */
async function refusals(options: Options, tool_input: Record<string, unknown>, over: Record<string, unknown> = {}): Promise<string[]> {
  const found: string[] = []
  for (const m of (options.hooks?.PreToolUse ?? []) as HookCallbackMatcher[]) {
    if (m.matcher && !new RegExp(`^(?:${m.matcher})$`).test('Bash')) continue
    for (const hook of m.hooks) {
      const out = (await hook({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input, ...over } as never, 'call-1', { signal: new AbortController().signal })) as {
        hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string }
      }
      if (out.hookSpecificOutput?.permissionDecision === 'deny') found.push(out.hookSpecificOutput.permissionDecisionReason ?? '')
    }
  }
  return found
}

const REFUSED = ['sleep 30', 'sleep 240; tail -3 build.log', 'sleep 120 && cat out.txt', '  sleep 5m', 'sleep 1m 30s\ntail x.log', 'sleep 0.5h || true', 'sleep 60 | cat']
const ALLOWED = [
  'sleep 29', 'sleep 5; tail -3 build.log', 'sleep .5', 'sleep 600 &', 'sleep 600 & wait', 'sleep "$N"', 'sleep $((60 * 5))', 'sleepy 60',
  "timeout 600 bash -c 'until grep -q DONE x.log; do sleep 45; done'", 'until test -f done; do sleep 60; done', 'while true; do sleep 60; done',
  'bash wait.sh', './start.sh; sleep 60', "cat > wait.sh <<'E'\nsleep 600\nE", 'echo "sleep 600"'
]

it.each(['auto', 'edits', 'safe'] as const)('a call that starts with a long foreground sleep is refused under %s, and told what to do', async (permission) => {
  const options = await spawnOptions(permission)
  for (const command of REFUSED) expect(await refusals(options, { command }), command).toEqual([LONG_SLEEP_REFUSAL])
  for (const command of ALLOWED) expect(await refusals(options, { command }), command).toEqual([])
  expect(LONG_SLEEP_REFUSAL).toMatch(/end your turn now: its end wakes you.*run_in_background: true/)
  expect(LONG_SLEEP_REFUSAL).not.toContain('\n')
})

it('a background sleep, and one of a subagent inside the CLI, run', async () => {
  const options = await spawnOptions('auto')
  expect(await refusals(options, { command: 'sleep 600', run_in_background: true })).toEqual([])
  expect(await refusals(options, { command: 'sleep 600' }, { agent_id: 'a-1' })).toEqual([])
})

it('reads the spans as sleep adds them, in linear time', () => {
  expect(leadingSleepSeconds('sleep 1m 30s')).toBe(90)
  expect(leadingSleepSeconds('sleep 1.5h')).toBe(5400)
  expect(leadingSleepSeconds('sleep 1d; date')).toBe(86_400)
  const start = performance.now()
  for (const hostile of ['1'.repeat(200_000), '1 '.repeat(100_000), ' '.repeat(200_000)]) leadingSleepSeconds(`sleep ${hostile}x`)
  expect(performance.now() - start).toBeLessThan(500)
})
