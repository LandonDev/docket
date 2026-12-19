import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import { REPORT_REVIEW_DESCRIPTION, REPORT_REVIEW_PARAMS, REVIEW_READ_DESCRIPTION, REVIEW_READ_PARAMS, REVIEW_REQUEST_DESCRIPTION, REVIEW_REQUEST_PARAMS } from '@shared/reviewTools'
import { MacThreadTokens } from '../macTools'
import { bridgeCallRefusal, bridgeMcpConfig, REVIEW_REQUEST_SHAPE, REVIEW_READ_SHAPE, REPORT_REVIEW_SHAPE, setAppBridge, workBridgeRefusal } from '../apptools'
import { fenceReviewSeat, REVIEW_SEAT_ALLOWED, seatShellRefusal } from '../drivers/claude'
import { REVIEW_SEAT_NARROWING } from '../drivers/codex'
import { setSeatCheck } from './seats'

type Tool = { name: string; description: string; inputSchema: { properties: Record<string, { description?: string }>; required?: string[] } }
const bridge = (await import(join(import.meta.dirname, '..', '..', '..', '..', 'scripts', 'app-mcp-bridge.mjs'))) as {
  TOOLS: Tool[]
  REVIEW_SEAT_TOOLS: Tool[]
  WORK_HIDDEN: Set<string>
  listedTools: (...args: unknown[]) => Tool[]
  bridgeFor: (env: Record<string, string>, send: (method: string, params: unknown) => Promise<unknown>) => { reply(msg: unknown): Promise<{ result: { tools?: Tool[]; content?: { text: string }[] } } | null> }
  clientTimeoutMs: (name: string, args?: unknown) => number
}

afterEach(() => {
  setSeatCheck(null)
  setAppBridge(null)
})

describe('a review seat is fenced on every harness', () => {
  it("its bridge carries its own token and the seat's word, and nothing of the Mac, computer, add-ons or Work", () => {
    const tokens = new MacThreadTokens(null, 'app-bridge')
    setAppBridge({ port: 4321, scriptPath: '/b.mjs', command: 'node', env: {}, tokens })
    setSeatCheck((id) => id === 'seat-1')
    const env = (bridgeMcpConfig('seat-1') as { env: Record<string, string> }).env
    expect(env).toEqual({ TEMP_CODE_PORT: '4321', TEMP_CODE_SESSION: 'seat-1', TEMP_CODE_APP_TOKEN: tokens.tokenFor('seat-1'), TEMP_CODE_REVIEW_SEAT: '1' })
  })

  it('the app answers a seat its report and refuses it every other app or Mac call, even with its own token', () => {
    const tokens = new MacThreadTokens(null, 'app-bridge')
    setAppBridge({ port: 4321, scriptPath: '/b.mjs', command: 'node', env: {}, tokens })
    setSeatCheck((id) => id === 'seat-1')
    const appToken = tokens.tokenFor('seat-1')
    expect(bridgeCallRefusal('app.reportReview', { sessionId: 'seat-1', appToken }, undefined, () => [])).toBeNull()
    for (const method of ['app.startThread', 'app.spawnAgent', 'app.sendToAgent', 'app.workCall', 'app.addonCall', 'app.htmlRender', 'app.reviewRequest', 'mac.run'])
      expect(bridgeCallRefusal(method, { sessionId: 'seat-1', appToken }, undefined, () => [])).toBe(`forbidden: ${method} is not available to a reviewer`)
    // Another thread's report is refused by the engine (it holds no seat), not here.
    const other = tokens.tokenFor('thread-a')
    expect(bridgeCallRefusal('app.reportReview', { sessionId: 'thread-a', appToken: other }, undefined, () => [])).toBeNull()
  })

  it('the bridge lists a seat report_review alone, and the review tools to no Work thread and no reviewer', () => {
    expect(bridge.listedTools('mac', true, false, true, true, false, true, true, false, true, true, true).map((t) => t.name)).toEqual(['report_review'])
    const plain = bridge.listedTools(null, false, false, false, false, false, false, false, false, false, true, false).map((t) => t.name)
    expect(plain).toEqual(expect.arrayContaining(['review_request', 'review_read']))
    expect(plain).not.toContain('report_review')
    const reviewer = bridge.listedTools(null, false, false, false, false, false, false, false, true, false, true, false).map((t) => t.name)
    expect(reviewer).not.toContain('review_request')
    const work = bridge.listedTools(null, false, true, false, false, false, false, false, false, false, true, false).map((t) => t.name)
    expect(work).not.toContain('review_request')
    const marked = bridge.listedTools(null, false, false, false, false, true, false, false, false, false, true, false).map((t) => t.name)
    expect(marked).not.toContain('review_request')
    expect(bridge.WORK_HIDDEN.has('review_request')).toBe(true)
    expect(workBridgeRefusal('app.reviewRequest', { sessionId: 'w' }, () => ({ scope: 'work', isMaster: false, parentId: null }))).toBe("refused: app.reviewRequest is not a Work thread's tool")
    // The call waits for the round: the app answers it, with no client deadline.
    expect(bridge.clientTimeoutMs('review_request')).toBe(0)
  })

  for (const provider of ['codex', 'muse', 'antigravity']) {
    it(`a ${provider} seat on the app's own HTTP door is listed report_review alone, and refused anything else without asking the app`, async () => {
      const asked: string[] = []
      const b = bridge.bridgeFor(
        { TEMP_CODE_SESSION: 'rv-1-1-0-1', TEMP_CODE_APP_TOKEN: 't', TEMP_CODE_REVIEW_SEAT: '1', TEMP_CODE_PROVIDERS: 'claude,codex,muse,antigravity', TEMP_CODE_MASTER: '1', TEMP_CODE_ADDONS: '1' },
        async (method) => {
          asked.push(method)
          return 'ok'
        }
      )
      const names = (await b.reply({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))!.result.tools!.map((t) => t.name)
      expect(names).toEqual(['report_review'])
      for (const name of ['spawn_agent', 'app_start_thread', 'send_to_agent', 'html_render']) {
        const out = await b.reply({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: {} } })
        expect(out!.result.content![0]!.text).toBe(`refused: ${name} is not available to a reviewer`)
      }
      expect(asked).toEqual([])
    })
  }

  it("the bridge's review tools say what Claude's say", () => {
    const pairs: [Tool, string, Record<string, string>, Record<string, unknown>][] = [
      [bridge.TOOLS.find((t) => t.name === 'review_request')!, REVIEW_REQUEST_DESCRIPTION, REVIEW_REQUEST_PARAMS, REVIEW_REQUEST_SHAPE],
      [bridge.TOOLS.find((t) => t.name === 'review_read')!, REVIEW_READ_DESCRIPTION, REVIEW_READ_PARAMS, REVIEW_READ_SHAPE]
    ]
    for (const [tool, description, params, shape] of pairs) {
      expect(tool.description).toBe(description)
      expect(Object.keys(tool.inputSchema.properties)).toEqual(Object.keys(shape))
      for (const [name, schema] of Object.entries(tool.inputSchema.properties)) expect(schema.description).toBe(params[name])
    }
    const report = bridge.REVIEW_SEAT_TOOLS[0]!
    expect(report.description).toBe(REPORT_REVIEW_DESCRIPTION)
    expect(Object.keys(report.inputSchema.properties)).toEqual(Object.keys(REPORT_REVIEW_SHAPE))
    for (const [name, schema] of Object.entries(report.inputSchema.properties)) expect(schema.description).toBe(REPORT_REVIEW_PARAMS[name as keyof typeof REPORT_REVIEW_PARAMS])
  })

  it('Claude Code: the app server alone, no settings or connectors, no pre-approved shell, every write and agent denied', () => {
    const options = { cwd: '/trees/review-1', permissionMode: 'default', mcpServers: { app: { type: 'sdk' }, orchestrator: { type: 'sdk' }, work: { type: 'sdk' } }, disallowedTools: ['Task'], allowedTools: ['Bash', 'mcp__orchestrator__spawn_agent'], extraArgs: { 'mcp-config': 'x' } } as unknown as Options
    expect(fenceReviewSeat({ ...options }, false)).toEqual(options)
    const fenced = fenceReviewSeat(options, true)
    expect(Object.keys(fenced.mcpServers!)).toEqual(['app'])
    expect(fenced.strictMcpConfig).toBe(true)
    expect(fenced.settingSources).toEqual([])
    expect(fenced.env?.ENABLE_CLAUDEAI_MCP_SERVERS).toBe('false')
    expect(fenced.allowedTools).toEqual([...REVIEW_SEAT_ALLOWED])
    expect(fenced.allowedTools).not.toContain('Bash')
    expect(fenced.disallowedTools).toEqual(expect.arrayContaining(['Task', 'Agent', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch']))
    expect(fenced.extraArgs).toBeUndefined()
  })

  it("a Claude seat of a safe thread runs git's read commands alone: no write, no push, no network, in any mode", async () => {
    const fenced = fenceReviewSeat({ cwd: '/trees/review-1', permissionMode: 'default' } as unknown as Options, true)
    const hook = fenced.hooks!.PreToolUse![0]!.hooks[0]!
    const ask = async (tool_name: string, tool_input: Record<string, unknown> = {}) =>
      ((await hook({ tool_name, tool_input } as never, undefined, { signal: new AbortController().signal })) as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision ?? 'pass'
    for (const command of ['git diff base..head', 'git log --oneline -5', 'git show HEAD:src/a.ts', 'git grep -n mean', 'git blame stats.js', 'git ls-files'])
      expect(await ask('Bash', { command })).toBe('allow')
    for (const command of [
      'rm -rf node_modules', 'echo hi > f', 'git push origin feature', 'git commit -am x', 'git checkout master', 'curl https://example.com', 'wget x',
      'git diff; rm x', 'git diff && curl x', 'git log | sh', 'git diff $(curl x)', 'git diff `id`', 'git diff --output=/tmp/x', 'git diff --ext-diff',
      'git -C / log', 'git grep -O mean', 'sqlite3 docket.db "delete from reviews"', 'node -e 1', 'git config core.pager x', 'git diff\nrm x'
    ])
      expect(await ask('Bash', { command }), command).toBe('deny')
    expect(await ask('Read', { file_path: 'src/a.ts' })).toBe('pass')
    expect(await ask('Read', { file_path: '/trees/review-1/stats.js' })).toBe('pass')
    expect(await ask('Grep', { pattern: 'x' })).toBe('pass')
    for (const file_path of ['/srv/agents/docket-data/docket.db', '../../.claude/.credentials.json', '/trees/review-10/x']) expect(await ask('Read', { file_path }), file_path).toBe('deny')
    for (const tool of ['Edit', 'Write', 'mcp__app__app_start_thread', 'mcp__orchestrator__spawn_agent', 'mcp__lifeos__send_mail', 'SomeNewTool']) expect(await ask(tool)).toBe('deny')
    expect(await ask('mcp__app__report_review')).toBe('pass')
    expect(seatShellRefusal(undefined)).toMatch(/git's read commands alone/)
  })

  it('Codex: the read-only sandbox, never asking, no web', () => {
    expect(REVIEW_SEAT_NARROWING).toEqual({ sandbox: 'read-only', approvalPolicy: 'never', features: {}, webSearch: 'disabled' })
  })
})
