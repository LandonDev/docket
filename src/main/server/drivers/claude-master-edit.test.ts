import { afterEach, expect, it, vi } from 'vitest'
import { query, type HookCallbackMatcher, type Options } from '@anthropic-ai/claude-agent-sdk'
import type { SessionMeta } from '@shared/events'
import type { Batches } from '../batch'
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
const { setBatches } = await import('../batch')
const { setPlainFolders } = await import('../plainFolder')

/**
 * The master's editing tools at the Claude driver's spawn (docs/master-threads.md
 * "The master edits until a thread is live"): never denied in the tool set,
 * which is fixed at spawn; refused at each editing call while the batch has
 * a live thread.
 */

const handles: DriverHandle[] = []
afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.dispose()
  setBatches(null)
})

const session = (over: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id: 'm-1', provider: 'claude', cwd: '/repo', model: 'claude-opus-5-5', reasoning: 'high', permission: 'auto', context1m: false, nativeId: null, parentId: null, threadType: 'chat', ...over }) as SessionMeta

async function spawnOptions(over: Partial<SessionMeta> = {}): Promise<Options> {
  vi.mocked(query).mockImplementation(({ prompt }) => (async function* () {
    if (typeof prompt !== 'string') for await (const _message of prompt) { /* No CLI output. */ }
  })() as ReturnType<typeof query>)
  const handle = await claudeDriver.start({ session: session(over), emit: () => {}, setNativeId: () => {}, requestApproval: async () => false })
  handles.push(handle)
  return vi.mocked(query).mock.calls.at(-1)![0].options!
}

/** What the PreToolUse hooks matched to `tool` decide, in order: the first denial's reason, else null. */
async function editDenial(options: Options, tool: string, input: object = {}): Promise<string | null> {
  const matchers = (options.hooks?.PreToolUse ?? []) as HookCallbackMatcher[]
  for (const m of matchers) {
    if (m.matcher && !new RegExp(`^(?:${m.matcher})$`).test(tool)) continue
    for (const hook of m.hooks) {
      const out = (await hook({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input } as never, 'call-1', { signal: new AbortController().signal })) as {
        hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string }
      }
      if (out.hookSpecificOutput?.permissionDecision === 'deny') return out.hookSpecificOutput.permissionDecisionReason ?? ''
    }
  }
  return null
}

const live = (title: string | null): void =>
  setBatches({ liveChild: () => (title ? { id: 'c-1', title } : null) } as unknown as Batches)

it("a master's tool set keeps the editing tools, as a chat's does", async () => {
  const master = await spawnOptions({ isMaster: true })
  const chat = await spawnOptions({ id: 'c-0' })
  for (const tool of ['Edit', 'MultiEdit', 'Write', 'NotebookEdit']) expect(master.disallowedTools).not.toContain(tool)
  expect([...(master.disallowedTools ?? [])].sort()).toEqual([...(chat.disallowedTools ?? [])].sort())
})

it('each editing call asks the batch: refused while a thread is live, allowed again when none is, and never refused for a thread that is no master', async () => {
  const master = await spawnOptions({ isMaster: true })
  live(null)
  for (const tool of ['Edit', 'MultiEdit', 'Write', 'NotebookEdit']) expect(await editDenial(master, tool)).toBe(null)
  live('Fix the login')
  for (const tool of ['Edit', 'MultiEdit', 'Write', 'NotebookEdit']) expect(await editDenial(master, tool)).toMatch(/Batch thread "Fix the login" \(c-1\) is live/)
  // The shell is not an editing tool: the rule names the four.
  expect(await editDenial(master, 'Bash')).toBe(null)
  live(null)
  expect(await editDenial(master, 'Edit')).toBe(null)
  const chat = await spawnOptions({ id: 'c-0' })
  live('Fix the login')
  expect(await editDenial(chat, 'Edit')).toBe(null)
})

it("a job's thread in a folder of repos is refused an edit of his instruction files there, with where he makes it, and no other (plainFolder.ts)", async () => {
  setPlainFolders((id) => (id === 'm-1' ? '/client' : null))
  try {
    const inFolder = await spawnOptions()
    for (const file_path of ['/client/CLAUDE.md', '/client/site/.mcp.json', '/client/.claude/settings.json'])
      expect(await editDenial(inFolder, 'Write', { file_path })).toContain(`he makes the change in ${file_path}`)
    expect(await editDenial(inFolder, 'Edit', { file_path: '/client/site/src/a.ts' })).toBe(null)
    expect(await editDenial(await spawnOptions({ id: 'c-0' }), 'Write', { file_path: '/client/CLAUDE.md' })).toBe(null)
  } finally {
    setPlainFolders(null)
  }
})
