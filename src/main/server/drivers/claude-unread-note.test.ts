import { afterEach, expect, it, vi } from 'vitest'
import { query, type HookCallbackMatcher } from '@anthropic-ai/claude-agent-sdk'
import type { SessionMeta } from '@shared/events'
import type { DriverHandle } from './types'
import { HELD, TESTS_CHOSEN } from '../testRunNote'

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

it('a review or a landing sent in one message with a test run waits a message for its note, and nothing after it does', async () => {
  const frames: object[] = []
  let more = (): void => {}
  vi.mocked(query).mockImplementation(() => (async function* () {
    for (;;) {
      while (frames.length) yield frames.shift()
      await new Promise<void>((ok) => (more = ok))
    }
  })() as unknown as ReturnType<typeof query>)
  let began = 0
  handles.push(await claudeDriver.start({
    session: { id: 's-1', provider: 'claude', cwd: '/work', model: 'claude-opus-5-5', reasoning: 'high', permission: 'edits', context1m: false, nativeId: null, parentId: null, threadType: 'implementation' } as SessionMeta,
    emit: () => {},
    setNativeId: () => {},
    requestApproval: async () => false,
    mark: (name: string) => void (name === 'model' && began++)
  }))
  const options = vi.mocked(query).mock.calls.at(-1)![0].options!
  const message = async (id: string): Promise<void> => {
    const was = began
    frames.push({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id, usage: { input_tokens: 1, output_tokens: 1 } } } })
    more()
    await vi.waitFor(() => expect(began).toBe(was + 1))
  }
  const run = async (event: 'PreToolUse' | 'PostToolUse', tool: string, input: object, response = {}): Promise<string> => JSON.stringify(await Promise.all(((options.hooks?.[event] ?? []) as HookCallbackMatcher[])
    .filter((m) => !m.matcher || new RegExp(`^(?:${m.matcher})$`).test(tool))
    .flatMap((m) => m.hooks.map((hook) => hook({ hook_event_name: event, tool_name: tool, tool_input: input, tool_response: response, cwd: '/work' } as never, 'call-1', { signal: new AbortController().signal })))))
  const tests = (): Promise<string> => run('PostToolUse', 'Bash', { command: 'bun test' }, { stdout: ' 4 pass\n 0 fail', stderr: '' })
  const ask = (tool = 'mcp__app__review_request'): Promise<string> => run('PreToolUse', tool, {})

  await message('m1')
  await run('PostToolUse', 'Edit', { file_path: '/work/a.ts' })
  expect(await ask()).not.toContain(HELD)
  expect(await tests()).toContain(TESTS_CHOSEN)
  // Every call of this message, for it was written before the note was there to read.
  for (const tool of ['mcp__app__review_request', 'mcp__app__merge_branch']) expect(await ask(tool)).toContain(HELD)
  expect(await ask('mcp__app__review_read')).not.toContain(HELD)
  await message('m2')
  for (const tool of ['mcp__app__review_request', 'mcp__app__merge_branch']) expect(await ask(tool)).not.toContain(HELD)
  // Beside another run too: the note was read.
  expect(await tests()).not.toContain(TESTS_CHOSEN)
  expect(await ask()).not.toContain(HELD)
})
