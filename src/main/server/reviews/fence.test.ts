import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import { REPORT_REVIEW_DESCRIPTION, REPORT_REVIEW_PARAMS, REVIEW_READ_DESCRIPTION, REVIEW_READ_PARAMS, REVIEW_REQUEST_DESCRIPTION, REVIEW_REQUEST_PARAMS } from '@shared/reviewTools'
import { MacThreadTokens } from '../macTools'
import { bridgeCallRefusal, bridgeMcpConfig, REVIEW_REQUEST_SHAPE, REVIEW_READ_SHAPE, REPORT_REVIEW_SHAPE, setAppBridge, workBridgeRefusal } from '../apptools'
import { fenceReviewSeat, insideCheckout, REVIEW_SEAT_ALLOWED } from '../drivers/claude'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { REVIEW_SEAT_NARROWING, reviewSeatCodexHome } from '../drivers/codex'
import { statSync } from 'node:fs'
import { resolveBinary } from '../drivers/binaries'
import { FILE_INDEX } from '../findIndex'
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

  it('the bridge lists a seat report_review alone, the review tools to no reviewer, and to a job\'s thread where the app offers them', () => {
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
    const offered = (job: boolean): string[] => bridge.listedTools(null, false, job, false, false, !job, false, false, false, false, true, false, false, false, true).map((t) => t.name)
    for (const job of [true, false]) expect(offered(job)).toEqual(expect.arrayContaining(['review_request', 'review_read']))
    expect(workBridgeRefusal('app.reviewRequest', { sessionId: 'w' }, () => ({ scope: 'work', isMaster: false, parentId: null }))).toBeNull()
    expect(workBridgeRefusal('app.reviewRequest', { sessionId: 'w' }, () => ({ scope: 'work', isMaster: false, parentId: 'p', agentType: 'reviewer' }))).toMatch(/^refused:/)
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

  it('Claude Code: every tool handed to a seat is one its fence lets through, and no memory index comes with them', async () => {
    const fenced = fenceReviewSeat({ cwd: '/trees/review-1', env: { PATH: '/bin' }, tools: { type: 'preset', preset: 'claude_code' } } as unknown as Options, true)
    const hook = fenced.hooks!.PreToolUse![0]!.hooks[0]!
    const verdict = async (tool_name: string) =>
      ((await hook({ tool_name, tool_input: {} } as never, undefined, { signal: new AbortController().signal })) as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision ?? 'pass'
    // `tools` is the whole list of built-ins the session has: a name missing from it is never sent.
    const handed = fenced.tools as string[]
    expect(handed).toEqual(expect.arrayContaining(['Read', 'Grep', 'Glob']))
    for (const name of handed) {
      expect(await verdict(name), name).toBe('pass')
      expect(fenced.disallowedTools, name).not.toContain(name)
    }
    for (const name of ['AskUserQuestion', 'ScheduleWakeup', 'ReportFindings', 'ListAgents', 'SendMessage', 'CronCreate', 'TaskCreate', 'EnterWorktree', 'Bash']) {
      expect(handed).not.toContain(name)
      expect(await verdict(name), name).toBe('deny')
    }
    expect(fenced.env).toEqual({ PATH: '/bin', ENABLE_CLAUDEAI_MCP_SERVERS: 'false', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' })
  })

  for (const mode of ['default', 'acceptEdits', 'bypassPermissions', 'plan'] as const) {
    it(`a Claude seat has no shell at all, in ${mode} mode: every command is refused, a git read too`, async () => {
      const fenced = fenceReviewSeat({ cwd: '/trees/review-1', permissionMode: mode } as unknown as Options, true)
      expect(fenced.allowedTools).not.toContain('Bash')
      expect(fenced.disallowedTools).toEqual(expect.arrayContaining(['Bash', 'BashOutput', 'KillShell', 'Monitor']))
      const hook = fenced.hooks!.PreToolUse![0]!.hooks[0]!
      for (const command of ['git diff base..head', 'git diff "--outp"ut=/tmp/x', "git diff --out''put=/tmp/x", 'git grep -nOnode -e x', 'git grep -lOsh x', 'git grep "--no-in"dex a b', 'git diff --o*', 'rm -rf x', 'curl x']) {
        const out = (await hook({ tool_name: 'Bash', tool_input: { command } } as never, undefined, { signal: new AbortController().signal })) as { hookSpecificOutput?: { permissionDecision?: string } }
        expect(out.hookSpecificOutput?.permissionDecision, command).toBe('deny')
      }
    })
  }

  it('a Claude seat reads inside its checkout alone, by real path: no symlink out, no Glob pattern out', async () => {
    const root = mkdtempSync(join(tmpdir(), 'rv-fence-'))
    const tree = join(root, 'tree')
    const secret = join(root, 'secret')
    mkdirSync(join(tree, 'src'), { recursive: true })
    mkdirSync(secret)
    writeFileSync(join(secret, '.credentials.json'), '{}')
    writeFileSync(join(tree, 'src', 'a.ts'), 'x')
    // What a builder could commit: a link out of the checkout, to a file and to a folder.
    symlinkSync(join(secret, '.credentials.json'), join(tree, 'creds.json'))
    symlinkSync(secret, join(tree, 'out'))
    const fenced = fenceReviewSeat({ cwd: tree, permissionMode: 'bypassPermissions' } as unknown as Options, true)
    const hook = fenced.hooks!.PreToolUse![0]!.hooks[0]!
    const ask = async (tool_name: string, tool_input: Record<string, unknown> = {}) =>
      ((await hook({ tool_name, tool_input } as never, undefined, { signal: new AbortController().signal })) as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision ?? 'pass'
    expect(await ask('Read', { file_path: 'src/a.ts' })).toBe('pass')
    expect(await ask('Read', { file_path: join(tree, 'src/a.ts') })).toBe('pass')
    expect(await ask('Read', { file_path: '.docket-review/diff.patch' })).toBe('pass')
    expect(await ask('Grep', { pattern: 'x' })).toBe('pass')
    expect(await ask('Glob', { pattern: 'src/**/*.ts' })).toBe('pass')
    expect(await ask('Glob', { pattern: `${tree}/src/*.ts` })).toBe('pass')
    for (const [tool, input] of [
      ['Read', { file_path: 'creds.json' }],
      ['Read', { file_path: 'out/.credentials.json' }],
      ['Grep', { pattern: 'x', path: 'out' }],
      ['LS', { path: 'out' }],
      ['Read', { file_path: '/srv/agents/docket-data/docket.db' }],
      // The index of file names (findIndex.ts).
      ['Read', { file_path: FILE_INDEX }],
      ['Grep', { pattern: 'x', path: FILE_INDEX }],
      ['Glob', { pattern: `${dirname(FILE_INDEX)}/*` }],
      ['Bash', { command: `plocate -d ${FILE_INDEX} x` }],
      ['Read', { file_path: '../secret/.credentials.json' }],
      ['Glob', { pattern: `${secret}/*` }],
      ['Glob', { pattern: '../secret/*' }],
      ['Glob', { pattern: '/**/.credentials.json' }],
      ['Glob', { pattern: '~/.claude/*' }]
    ] as const)
      expect(await ask(tool, input), `${tool} ${JSON.stringify(input)}`).toBe('deny')
    for (const tool of ['Edit', 'Write', 'mcp__app__app_start_thread', 'mcp__orchestrator__spawn_agent', 'mcp__lifeos__send_mail', 'SomeNewTool']) expect(await ask(tool)).toBe('deny')
    expect(await ask('mcp__app__report_review')).toBe('pass')
    expect(insideCheckout(42, tree)).toBe(false)
  })

  it.runIf(process.platform === 'linux')("Codex: the index of file names tells a seat no more than its sandbox lets it list", async () => {
    const codex = await resolveBinary('codex')
    if (!codex) return
    // Codex's read-only sandbox denies no folder a read (docs/agents/reviews.md): the index is as open to a seat as the
    // folders it names. The day the sandbox shuts one, this fails, and the index must be shut to the seat with it.
    const root = mkdtempSync('/var/tmp/rv-index-')
    try {
      mkdirSync(join(root, 'private'))
      writeFileSync(join(root, 'private', 'name'), '')
      writeFileSync(join(root, 'files.db'), join(root, 'private', 'name'))
      const seat = (line: string) => spawnSync(codex, ['sandbox', '-c', `sandbox_mode="${REVIEW_SEAT_NARROWING.sandbox}"`, '--', '/bin/bash', '-c', line], { cwd: root, encoding: 'utf8', timeout: 60_000 })
      if (seat('true').status !== 0) return
      expect(seat('touch made').status).not.toBe(0)
      expect(seat(`ls ${join(root, 'private')}`).stdout.trim() === 'name').toBe(seat(`cat ${join(root, 'files.db')}`).stdout.includes('private/name'))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it("Codex: a seat's home is its own, 0700 all the way down, never the Work home other threads share", () => {
    const root = mkdtempSync(join(tmpdir(), 'rv-home-'))
    const home = reviewSeatCodexHome('rv-0123456789ab-1-1-1', root)
    expect(home).toBe(join(root, 'review-seats', 'rv-0123456789ab-1-1-1', 'codex'))
    for (const dir of [join(root, 'review-seats'), join(root, 'review-seats', 'rv-0123456789ab-1-1-1'), home]) expect(statSync(dir).mode & 0o777, dir).toBe(0o700)
    expect(() => reviewSeatCodexHome('../x', root)).toThrow(/names its folder/)
  })

  it('Codex: the read-only sandbox, never asking, no web', () => {
    expect(REVIEW_SEAT_NARROWING).toEqual({ sandbox: 'read-only', approvalPolicy: 'never', features: {}, webSearch: 'disabled' })
  })
})
