import { afterEach, expect, it, vi } from 'vitest'
import { query, type HookCallbackMatcher } from '@anthropic-ai/claude-agent-sdk'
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

const handles: DriverHandle[] = []
afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.dispose()
})

/** The CLI runs a tool once every PreToolUse hook that matches it has answered: ours answers after the host's look. */
it('a write tool is held until the host has looked at the file it names, after the baseline; no other tool asks', async () => {
  vi.mocked(query).mockImplementation(({ prompt }) => (async function* () {
    if (typeof prompt !== 'string') for await (const _message of prompt) { /* No CLI output. */ }
  })() as ReturnType<typeof query>)
  const order: string[] = []
  let looked!: () => void
  let look = (path: string): Promise<void> => new Promise((resolve) => {
    order.push(path)
    looked = resolve
  })
  handles.push(await claudeDriver.start({
    session: { id: 's-1', provider: 'claude', cwd: '/work', model: 'claude-opus-5-5', reasoning: 'high', permission: 'edits', context1m: false, nativeId: null, parentId: null, threadType: 'chat' } as SessionMeta,
    emit: () => {},
    setNativeId: () => {},
    requestApproval: async () => false,
    awaitBaseline: async () => void order.push('baseline'),
    beforeWrite: (path) => look(path)
  }))
  const options = vi.mocked(query).mock.calls.at(-1)![0].options!
  const hooks = (tool: string, input: object) => ((options.hooks?.PreToolUse ?? []) as HookCallbackMatcher[])
    .filter((m) => !m.matcher || new RegExp(`^(?:${m.matcher})$`).test(tool))
    .flatMap((m) => m.hooks.map((hook) => hook({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input } as never, 'call-1', { signal: new AbortController().signal })))

  for (const [tool, input] of [['Write', { file_path: '/work/a.txt' }], ['Edit', { file_path: '/work/a.txt' }], ['MultiEdit', { file_path: '/work/a.txt' }], ['NotebookEdit', { notebook_path: '/work/a.txt' }]] as const) {
    order.length = 0
    let done = false
    const all = Promise.all(hooks(tool, input)).then(() => (done = true))
    await vi.waitFor(() => expect(order).toEqual(['baseline', '/work/a.txt']))
    await new Promise((r) => setTimeout(r, 10))
    expect(done, tool).toBe(false)
    looked()
    await all
  }
  // A look that throws, at once or later, refuses nothing.
  for (const broken of [() => Promise.reject(new Error('disk')), () => { throw new Error('disk') }]) {
    look = broken
    for (const out of await Promise.all(hooks('Write', { file_path: '/work/a.txt' }))) expect(out).not.toHaveProperty('hookSpecificOutput.permissionDecision', 'deny')
  }
  order.length = 0
  await Promise.all(hooks('Bash', { command: 'touch /work/a.txt' }))
  expect(order).toEqual(['baseline'])
})
