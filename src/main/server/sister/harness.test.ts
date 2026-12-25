import type { McpSdkServerConfigWithInstance, Options } from '@anthropic-ai/claude-agent-sdk'
import { describe, expect, it } from 'vitest'
import { CLAUDE_COMPACT_CEILING, claudeCompactWindow, claudeWindow } from '@shared/compaction'
import { claudeExtraArgs } from '../drivers/claude'
import { sisterClaudeOptions, sisterHook } from './harness'

/** Her options pin the wall: whatever the driver built first, she leaves with one server, tool search and nothing read from a folder. */
const dirty = (): Options => ({
  model: 'claude-opus-5-5',
  cwd: '/repo',
  permissionMode: 'bypassPermissions',
  allowDangerouslySkipPermissions: true,
  additionalDirectories: ['/elsewhere'],
  mcpServers: { app: {} as never, orchestrator: {} as never, mac: {} as never, work: {} as never },
  allowedTools: ['mcp__app__app_start_thread', 'Bash'],
  disallowedTools: ['Task'],
  settingSources: ['user', 'project', 'local'],
  systemPrompt: { type: 'preset', preset: 'claude_code', append: 'implementer prompt' },
  hooks: { PreToolUse: [{ hooks: [async () => ({ continue: true })] }], Stop: [{ hooks: [async () => ({ continue: true })] }] },
  env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: '1', ANTHROPIC_BASE_URL: 'http://127.0.0.1:1' },
  extraArgs: { settings: JSON.stringify({ autoCompactEnabled: true, deniedMcpServers: [{ serverName: 'x' }] }) }
})
const server = { type: 'sdk', name: 'sister', instance: {} } as unknown as McpSdkServerConfigWithInstance

describe('sisterClaudeOptions', () => {
  it('leaves one server, tool search alone, no settings source and her own prompt', () => {
    const o = sisterClaudeOptions(dirty(), server, 'HER PROMPT')
    expect(Object.keys(o.mcpServers ?? {})).toEqual(['sister'])
    expect(o.tools).toEqual(['ToolSearch'])
    expect(o.settingSources).toEqual([])
    expect(o.strictMcpConfig).toBe(true)
    expect(o.systemPrompt).toBe('HER PROMPT')
    expect(o.permissionMode).toBe('default')
    expect(o.allowDangerouslySkipPermissions).toBeUndefined()
    expect(o.additionalDirectories).toBeUndefined()
    expect(o.allowedTools?.every((t) => t.startsWith('mcp__sister__'))).toBe(true)
    expect(o.disallowedTools).toContain('Bash')
    expect(o.disallowedTools).toContain('WebFetch')
    expect(o.hooks?.Stop).toBeUndefined()
    expect(o.hooks?.PreToolUse).toHaveLength(1)
    expect(o.env?.CLAUDE_CODE_ENABLE_TODO_TOOLS).toBeUndefined()
    expect(o.env?.ENABLE_CLAUDEAI_MCP_SERVERS).toBe('false')
    expect(o.env?.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:1')
    const settings = JSON.parse(o.extraArgs!.settings as string) as Record<string, unknown>
    expect(settings.disableClaudeAiConnectors).toBe(true)
    expect(settings.deniedMcpServers).toBeUndefined()
    expect(settings.autoCompactEnabled).toBe(true)
  })

  it("keeps the compaction point the driver gave her, 400k of a 1M window as her master's", () => {
    for (const context1m of [false, true]) {
      const built = claudeExtraArgs({ model: 'claude-fable-5-2', context1m, threadType: 'chat', sister: true })
      const o = sisterClaudeOptions({ ...dirty(), extraArgs: built }, server, 'p')
      const settings = JSON.parse(o.extraArgs!.settings as string) as Record<string, unknown>
      expect(settings.autoCompactEnabled).toBe(true)
      expect(settings.autoCompactWindow).toBe(claudeCompactWindow(claudeWindow({ model: 'claude-fable-5-2', context1m }), CLAUDE_COMPACT_CEILING))
    }
  })

  it('keeps the model, effort, 1M window and fast mode her pick asked for, and nothing else of them reaches past her wall', () => {
    const asked = { ...dirty(), model: 'claude-fable-5-2[1m]', effort: 'max' as const, extraArgs: { settings: JSON.stringify({ fastMode: true, autoCompactEnabled: true }) } }
    const o = sisterClaudeOptions(asked, server, 'p')
    expect(o.model).toBe('claude-fable-5-2[1m]')
    expect(o.effort).toBe('max')
    expect((JSON.parse(o.extraArgs!.settings as string) as Record<string, unknown>).fastMode).toBe(true)
    const plain = sisterClaudeOptions(dirty(), server, 'p')
    expect({ ...o, model: undefined, effort: undefined, extraArgs: undefined, canUseTool: undefined, hooks: undefined }).toEqual({
      ...plain,
      model: undefined,
      effort: undefined,
      extraArgs: undefined,
      canUseTool: undefined,
      hooks: undefined
    })
  })

  it('starts in the default permission mode whatever access her row holds: his default for new threads never reaches her', () => {
    // Her create names no access (the new-thread access guard), so her row takes his New threads default, which may be
    // Full access. The driver maps each to a mode; her options, applied last, put `default` back and drop the bypass.
    const modes = { safe: 'default', edits: 'acceptEdits', auto: 'bypassPermissions' } as const
    for (const access of ['safe', 'edits', 'auto'] as const) {
      const o = sisterClaudeOptions({ ...dirty(), permissionMode: modes[access], ...(access === 'auto' ? { allowDangerouslySkipPermissions: true } : {}) }, server, 'p')
      expect(o.permissionMode, access).toBe('default')
      expect(o.allowDangerouslySkipPermissions, access).toBeUndefined()
    }
  })

  it('her process is started with --permission-mode default and tool search alone, from a row in Full access', async () => {
    const sdk = await import('@anthropic-ai/claude-agent-sdk')
    const real = sdk.createSdkMcpServer({ name: 'sister', version: '0', tools: [] })
    const abort = new AbortController()
    let argv: string[] = []
    const options = sisterClaudeOptions({ ...dirty(), permissionMode: 'bypassPermissions', allowDangerouslySkipPermissions: true }, real, 'p')
    try {
      // The spawn is where the SDK hands over the command line: read it, and start nothing.
      const run = sdk.query({
        prompt: 'x',
        options: {
          ...options,
          abortController: abort,
          spawnClaudeCodeProcess: (spawn: { args: string[] }) => {
            argv = spawn.args
            abort.abort()
            throw new Error('read, not started')
          }
        } as never
      })
      for await (const _ of run) break
    } catch {
      // The spawn was refused on purpose.
    }
    const line = argv.join(' ')
    expect(line).toMatch(/--permission-mode[= ]default\b/)
    expect(line).not.toMatch(/bypassPermissions|dangerously-skip-permissions/)
    expect(line).toMatch(/--tools[= ]ToolSearch\b/)
    expect(line).toMatch(/--setting-sources[= ]( |$|--)/)
    expect(line).toContain('--strict-mcp-config')
  })

  it('refuses at the hook and at canUseTool, whatever the permission mode', async () => {
    const o = sisterClaudeOptions(dirty(), server, 'p')
    const deny = (r: unknown) => (r as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision
    expect(deny(await sisterHook({ tool_name: 'Bash' }))).toBe('deny')
    expect(deny(await sisterHook({ tool_name: 'mcp__app__app_start_thread' }))).toBe('deny')
    expect(deny(await sisterHook({}))).toBe('deny')
    expect(deny(await sisterHook({ tool_name: 'mcp__sister__batch_now' }))).toBeUndefined()
    const verdict = await o.canUseTool!('Bash', {}, { signal: new AbortController().signal, toolUseID: 'x' } as never)
    expect(verdict?.behavior).toBe('deny')
  })
})
