import type { HookJSONOutput, McpSdkServerConfigWithInstance, Options } from '@anthropic-ai/claude-agent-sdk'
import { SISTER_BUILTINS, SISTER_SERVER, SISTER_TOOLS, SISTER_TOOLS_ON_USE, sisterToolName, sisterToolRefusal } from '@shared/sister'

/**
 * The sister's Claude Code options (docs/agents/sister.md "How only answers holds"). Applied last, over whatever the
 * driver built, so nothing a thread type, the Mac bridge, Work or his own servers added survives:
 *
 *  - `tools: ['ToolSearch']`: no other built-in exists in her process. No shell, no file tool, no web, no agent.
 *  - one MCP server, hers; `strictMcpConfig` so no server of his, no plugin's, no `.mcp.json` and no connector mounts.
 *  - `settingSources: []`: no CLAUDE.md, no settings, no skills from any folder.
 *  - her own system prompt in place of the harness's (sister/prompt.ts).
 *  - a PreToolUse hook, the only one, that refuses any tool outside her allow-list (`sisterToolRefusal`). A hook fires
 *    in every permission mode; `canUseTool` refuses whatever reaches it as well.
 *
 * The hooks are set by the server when it wires her tools (index.ts); a sister with none set boots nothing
 * (sessions.ts `sisterReady`).
 */
export interface SisterHooks {
  /** Her master's id, or null for an ordinary thread. */
  masterOf(sessionId: string): string | null
  /** Her tool server, built over her master's batch. */
  server(sessionId: string, masterId: string): McpSdkServerConfigWithInstance
  /** Her system prompt. */
  prompt(masterId: string): string
}

export const sisterHooks: { current: SisterHooks | null } = { current: null }

/** Built-ins named here are refused twice over, should a later CLI ignore `tools`. Not the wall: the allow-list is. */
export const SISTER_DENIED_BUILTINS: readonly string[] = [
  'Bash', 'BashOutput', 'KillShell', 'KillBash', 'Monitor', 'Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'NotebookRead', 'Glob', 'Grep', 'LS',
  'WebFetch', 'WebSearch', 'Task', 'Agent', 'Workflow', 'DesignSync', 'SendMessage', 'ListAgents', 'CronCreate', 'CronDelete', 'CronList',
  'RemoteTrigger', 'ScheduleWakeup', 'EnterWorktree', 'ExitWorktree', 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'TaskStop',
  'AskUserQuestion', 'Skill', 'SlashCommand', 'ExitPlanMode', 'EnterPlanMode', 'PushNotification'
]

export const sisterHook = async (hookInput: unknown): Promise<HookJSONOutput> => {
  const toolName = (hookInput as { tool_name?: unknown } | null)?.tool_name
  const why = typeof toolName === 'string' ? sisterToolRefusal(toolName) : 'This call is not available: this thread answers and files pages into his Resources, nothing else.'
  if (!why) return { continue: true }
  return { continue: true, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }
}

/** Her options, written over `options` in place. */
export function sisterClaudeOptions(options: Options, server: McpSdkServerConfigWithInstance, prompt: string): Options {
  options.mcpServers = { [SISTER_SERVER]: server }
  options.tools = [...SISTER_BUILTINS]
  options.allowedTools = [...SISTER_TOOLS, ...SISTER_TOOLS_ON_USE].map(sisterToolName)
  options.disallowedTools = [...SISTER_DENIED_BUILTINS]
  options.strictMcpConfig = true
  options.settingSources = []
  options.systemPrompt = prompt
  options.permissionMode = 'default'
  delete options.allowDangerouslySkipPermissions
  delete options.additionalDirectories
  delete options.agents
  delete options.plugins
  options.canUseTool = async (toolName) => ({ behavior: 'deny', message: sisterToolRefusal(toolName) ?? 'This thread answers and files pages into his Resources, nothing else.' })
  options.hooks = { PreToolUse: [{ hooks: [sisterHook] }] }
  const env = { ...(options.env ?? {}) }
  delete env.CLAUDE_CODE_ENABLE_TODO_TOOLS
  options.env = { ...env, ENABLE_TOOL_SEARCH: 'true', ENABLE_CLAUDEAI_MCP_SERVERS: 'false' }
  // The account's connectors off by the setting too (fenceWorkOptions does the same for a Work thread).
  const extra = { ...(options.extraArgs ?? {}) }
  let settings: Record<string, unknown> = {}
  try {
    settings = typeof extra.settings === 'string' ? (JSON.parse(extra.settings) as Record<string, unknown>) : {}
  } catch {
    settings = {}
  }
  delete settings.deniedMcpServers
  extra.settings = JSON.stringify({ ...settings, disableClaudeAiConnectors: true })
  options.extraArgs = extra
  return options
}
