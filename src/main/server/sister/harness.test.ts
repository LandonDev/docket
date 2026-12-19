import type { McpSdkServerConfigWithInstance, Options } from '@anthropic-ai/claude-agent-sdk'
import { describe, expect, it } from 'vitest'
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
