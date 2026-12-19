import { describe, expect, it } from 'vitest'
import { REAL_REQUEST_BUDGET, REAL_REQUEST_TOKENS } from '../../src/shared/promptBudget'
import { claudeReal, codexReal, compareMarkdown, cutAt, environmentParts, firstMessageParts, GROUP_ORDER, groupSums, overBudget, realFirstRequest, realMarkdown, reminderBlockParts, serverOf, tokensOf } from './realFirstRequest'

const line = (o: unknown): string => JSON.stringify(o)
const tool = (name: string, pad: number, defer = false): Record<string, unknown> => ({ name, description: 'd'.repeat(pad), input_schema: {}, ...(defer ? { defer_loading: true } : {}) })

const FIRST = `<project-context>\nThis thread belongs to project "Alpha".\n</project-context>\n\n<batch-context>\nYou are one thread of the batch.\n</batch-context>\n\n<thread-instructions>\nYou are running an IMPLEMENTATION thread.\n</thread-instructions>\n\n## Project rules\n\n- Work in your own worktree.\n\n## The master's rules\n\n- Tests: run the ones you touched.\n\n## The task\n\nBuild it.`
const ENV = `# Environment\nYou have been invoked here.\n\nThe following deferred tools are now available via ToolSearch. Their schemas are NOT loaded:\nCronCreate\nMcpTaskCheck: when asked how a task is going\nmcp__app__addon_list\nmcp__app__lifeos__add_task\nmcp__app__lifeos__get_task\nmcp__work__doc_read\n\nThe following MCP servers require authentication before their tools can be used:\nmobbin\n\n# MCP Server Instructions\n\n## kobra\nCall list_components first.\n\nThe following skills are available for use with the Skill tool:\n\n- animate: Build an animation…\n- impeccable: Use when the user wants to design…\n\nThis list is shortened to save room.\n\nToday's date is 2026-12-19.`
const INSTRUCTIONS = `<system-reminder>\nCodebase and user instructions are shown below.\n\nContents of /data/claude-config/ws-1/CLAUDE.md (user's private global instructions for all projects):\n\n# His rules\n\nContents of /repo/CLAUDE.md (project instructions, checked into the codebase):\n\n# The index\n</system-reminder>`
const MEMORY = `<system-reminder>\nAuto-memory is shown below.\n\nContents of /data/claude-config/ws-1/projects/-repo/memory/MEMORY.md (user's auto-memory, persists across conversations):\n\n- [Box dev loop](box-dev-loop.md)\n</system-reminder>`
const CONTEXT = `<system-reminder>\nAs you answer the user's questions, you can use the following context:\n# gitStatus\nCurrent branch: master\n</system-reminder>`

const transcript = [
  line({ type: 'api-request-route' }),
  line({
    type: 'api-request-shape',
    shape: {
      system: [{ type: 'text', text: 'x-billing' }, { type: 'text', text: `You are Claude Code.\n# Harness\nWords of its own.\n\nYou can orchestrate subagents across providers with the orchestrator tools.\n## Working notes (every thread keeps them)\nNotes words.` }],
      tools: [tool('Bash', 400), tool('Read', 200), tool('mcp__app__update_notes', 300), tool('mcp__orchestrator__spawn_agent', 500), tool('DeferredToolPlaceholder', 20, true)]
    }
  }),
  line({ type: 'api-request-blob', hash: 'h1', message: { role: 'user', content: [{ type: 'text', text: INSTRUCTIONS }, { type: 'text', text: MEMORY }, { type: 'text', text: CONTEXT }, { type: 'text', text: FIRST }] } }),
  line({ type: 'api-request-blob', hash: 'h2', message: { role: 'system', content: [{ type: 'text', text: ENV }] } }),
  line({ type: 'api-request', params: { model: 'claude-fable-5-2' }, tail: ['h1', 'h2'] }),
  '{"type":"assistant","message":{"model":"<synthetic>","usage":{}}',
  line({ type: 'assistant', message: { model: 'claude-fable-5-2', usage: { input_tokens: 2, cache_creation_input_tokens: 900, cache_read_input_tokens: 98 } } }),
  line({ type: 'assistant', message: { model: 'claude-fable-5-2', usage: { input_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 99_000 } } })
]

describe("a real thread's first request, from a Claude Code transcript", () => {
  const r = claudeReal(transcript)!
  const part = (group: string, name: string): number => r.parts.find((p) => p.group === group && p.part.startsWith(name))?.bytes ?? -1

  it('reads the model and the input tokens of the first answer, cached or not', () => {
    expect(r.harness).toBe('claude')
    expect(r.model).toBe('claude-fable-5-2')
    expect(r.input).toBe(1000)
  })

  it("splits the system prompt into Claude Code's own and the app's part", () => {
    expect(part('System prompt', "Claude Code's own")).toBeGreaterThan(40)
    expect(part('System prompt', "The app's part")).toBe(Buffer.byteLength('You can orchestrate subagents across providers with the orchestrator tools.\n## Working notes (every thread keeps them)\nNotes words.'))
  })

  it('sums the loaded tool schemas by server and leaves a deferred one out', () => {
    expect(r.parts.filter((p) => p.group === 'Tool schemas').map((p) => p.part)).toEqual(["Claude Code's own (2)", 'app (1)', 'orchestrator (1)'])
    expect(part('Tool schemas', 'app (1)')).toBe(Buffer.byteLength(JSON.stringify(tool('mcp__app__update_notes', 300))))
  })

  it('counts the deferred tool names by server, an add-on apart from the app', () => {
    const names = r.parts.filter((p) => p.group === 'Deferred tool names').map((p) => p.part)
    expect(names).toEqual(['How to load one', "Claude Code's own (2)", 'app (1)', 'app, add-on lifeos (2)', 'work (1)'])
  })

  it('finds the skills listing, the instruction files, the memory index and the context', () => {
    expect(r.parts.find((p) => p.group === 'Skills listing')?.part).toBe('2 skills')
    expect(part('Instruction files', 'His own CLAUDE.md')).toBeGreaterThan(0)
    expect(part('Instruction files', "The project's CLAUDE.md")).toBeGreaterThan(0)
    expect(part('Memory', 'The index')).toBeGreaterThan(0)
    expect(part('Context', 'Account')).toBe(Buffer.byteLength(CONTEXT))
    expect(part('MCP servers', 'Sign-in')).toBeGreaterThan(0)
  })

  it('splits the first message into the blocks the host writes and the brief', () => {
    const names = r.parts.filter((p) => p.group === 'First message').map((p) => p.part)
    expect(names).toEqual(['Project context (the shared folder, reports, recent threads)', 'Batch context', "The thread type's instructions", 'Project rules', "Standing rules (the master's)", 'The brief'])
    expect(part('First message', 'The brief')).toBe(Buffer.byteLength('## The task\n\nBuild it.'))
    expect(groupSums(r).get('First message')).toBe(Buffer.byteLength(FIRST))
  })

  it('leaves no byte of a block uncounted, and scales a part to the reported tokens by its share', () => {
    const blocks = [INSTRUCTIONS, MEMORY, CONTEXT, FIRST, ENV].reduce((n, t) => n + Buffer.byteLength(t), 0)
    const tools = [tool('Bash', 400), tool('Read', 200), tool('mcp__app__update_notes', 300), tool('mcp__orchestrator__spawn_agent', 500)].reduce((n, t) => n + Buffer.byteLength(JSON.stringify(t)), 0)
    const system = Buffer.byteLength(`x-billing\nYou are Claude Code.\n# Harness\nWords of its own.\n\nYou can orchestrate subagents across providers with the orchestrator tools.\n## Working notes (every thread keeps them)\nNotes words.`)
    expect(r.bytes).toBe(blocks + tools + system)
    expect(tokensOf(r, r.bytes)).toBe(1000)
    expect(tokensOf(r, Math.round(r.bytes / 4))).toBe(250)
  })

  it('answers null for a transcript with no request shape', () => {
    expect(claudeReal([line({ type: 'user', message: { content: 'hi' } })])).toBeNull()
    expect(realFirstRequest([''])).toBeNull()
  })
})

describe("a real thread's first request, from a Codex rollout", () => {
  const rollout = [
    line({ type: 'session_meta', payload: { base_instructions: { text: 'You are Codex. '.repeat(40) } } }),
    line({ type: 'response_item', payload: { type: 'additional_tools', tools: [{ type: 'namespace', name: 'functions', tools: [{ name: 'exec' }, { name: 'wait' }] }, { type: 'namespace', name: 'agents', tools: [{ name: 'spawn_agent' }] }] } }),
    line({ type: 'response_item', payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'You are Codex. '.repeat(40) }] } }),
    line({ type: 'response_item', payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text: '<skills_instructions>\n- animate: (file: r0/animate/SKILL.md)\n</skills_instructions>' }, { type: 'input_text', text: '<tools>\nDeferred tool namespaces:\n- mcp__app\n</tools>' }] } }),
    line({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions\n\nRules.' }, { type: 'input_text', text: '<environment_context>\n<cwd>/repo</cwd>\n</environment_context>' }] } }),
    line({ type: 'turn_context', payload: { model: 'gpt-6.3-astra' } }),
    line({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: FIRST }] } }),
    line({ type: 'event_msg', payload: { type: 'token_count', info: null } }),
    line({ type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 22_113 } } } }),
    line({ type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 40_000 } } } })
  ]
  const r = realFirstRequest(rollout)!

  it('reads the rollout as Codex, with the first token count that holds one', () => {
    expect(r.harness).toBe('codex')
    expect(r.model).toBe('gpt-6.3-astra')
    expect(r.input).toBe(22_113)
    expect(codexReal(rollout)).toEqual(r)
  })

  it('counts the base instructions once: the developer message that repeats them is the rollout\'s alone', () => {
    const system = r.parts.filter((p) => p.group === 'System prompt')
    expect(system.map((p) => p.part)).toEqual(["Codex's own (base instructions)"])
  })

  it('names the tools by namespace, the skills by name, the deferred namespaces, AGENTS.md and the first message by block', () => {
    expect(r.parts.filter((p) => p.group === 'Tool schemas').map((p) => p.part)).toEqual(["Codex's own, functions (2)", "Codex's own, agents (1)"])
    expect(groupSums(r).has('Skills listing')).toBe(true)
    expect(groupSums(r).has('Deferred tool names')).toBe(true)
    expect(r.parts.find((p) => p.group === 'Instruction files')?.part).toBe('AGENTS.md')
    expect(groupSums(r).get('First message')).toBe(Buffer.byteLength(FIRST))
  })
})

describe('the pieces', () => {
  it('names a tool\'s server from its wire name', () => {
    expect(serverOf('Bash')).toBe("Claude Code's own")
    expect(serverOf('mcp__app__merge_branch')).toBe('app')
    expect(serverOf('mcp__app__lifeos__add_task')).toBe('app, add-on lifeos')
    expect(serverOf('mcp__cosmic-admin__server_start')).toBe('cosmic-admin')
  })

  it('cuts a text at each mark it holds, at a line start alone, and keeps what precedes the first', () => {
    const marks = [{ mark: '<a>', part: 'A' }, { mark: '## B', part: 'B' }]
    expect(cutAt('lead\n<a>\nx\n## B\ny', marks, 'L').map((p) => [p.part, p.text])).toEqual([['L', 'lead\n'], ['A', '<a>\nx\n'], ['B', '## B\ny']])
    // A mark inside a line is words, not a block.
    expect(cutAt('say <a> here', marks, 'L')).toEqual([{ part: 'L', text: 'say <a> here' }])
    expect(firstMessageParts('Just do it.')).toEqual([{ group: 'First message', part: 'The brief', bytes: 11 }])
  })

  it('reads a reminder with no file as context, and the environment with no listing as environment', () => {
    expect(reminderBlockParts(CONTEXT)).toEqual([{ group: 'Context', part: 'Account, git status', bytes: Buffer.byteLength(CONTEXT) }])
    expect(environmentParts('# Environment\nHere.')).toEqual([{ group: 'Environment', part: 'Folder, platform, model, date', bytes: 19 }])
  })

  it('writes a table with each group in bold, its parts under it, and a side-by-side table in tokens', () => {
    const r = claudeReal(transcript)!
    const md = realMarkdown('Fable 5.2', r, 200_000)
    expect(md).toContain('### Fable 5.2')
    expect(md).toContain('1.0k input tokens of a 200.0k window (0.5%)')
    expect(md).toContain('| **Tool schemas** |')
    expect(md).toContain('|   app (1) |')
    const both = compareMarkdown([{ label: 'before', request: r }, { label: 'after', request: { ...r, input: 500 } }])
    expect(both.split('\n')[0]).toBe('| Part | before | after |')
    expect(both).toContain('| **Whole request** | **1.0k** | **500** |')
    for (const group of groupSums(r).keys()) expect(GROUP_ORDER as readonly string[]).toContain(group)
  })

  it('names the groups a request has over their budget, and the whole request over its tokens', () => {
    const r = claudeReal(transcript)!
    expect(overBudget(r, REAL_REQUEST_BUDGET, REAL_REQUEST_TOKENS)).toEqual([])
    const over = overBudget({ ...r, input: 82_100 }, { 'Tool schemas': 100, Memory: 1_000_000 }, REAL_REQUEST_TOKENS)
    expect(over).toHaveLength(2)
    expect(over[0]).toMatch(/^Tool schemas: [\d,]+ bytes of 100$/)
    expect(over[1]).toBe('the whole request: 82,100 input tokens of 60,000')
    // Every budgeted group is one the tables name.
    for (const group of Object.keys(REAL_REQUEST_BUDGET)) expect(GROUP_ORDER as readonly string[]).toContain(group)
  })
})
