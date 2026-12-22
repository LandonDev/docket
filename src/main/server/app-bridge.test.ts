import { SKILL_VIEWS } from '../../shared/skills'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { WebSocket, WebSocketServer } from 'ws'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  HTML_PREVIEW_TOOL_DESCRIPTION,
  HTML_RENDER_TOOL_DESCRIPTION,
  HTML_TOOL_PARAMS,
  PAGE_GUIDE_TOOL_DESCRIPTION
} from '@shared/htmlRender'
import { CITE_TOOL_DESCRIPTION, CITE_TOOL_PARAMS } from '@shared/research'
import { NOTES_STREAK_STOP, POST_STATUS_DESCRIPTION, POST_STATUS_PARAMS, POST_STATUS_TOOL_NAME, UPDATE_NOTES_DESCRIPTION, UPDATE_NOTES_PARAMS, UPDATE_NOTES_TOOL_NAME } from '@shared/notes'
import { ThreadTypeSchema } from '@shared/domain'
import { REASONING_LEVELS } from '@shared/catalog'
import { NOTE_DECISION_DESCRIPTION, NOTE_DECISION_PARAMS, NOTE_DECISION_TOOL_NAME } from '@shared/away'
import { PLAN_THREADS_DESCRIPTION, PLAN_THREADS_PARAMS, PLAN_THREADS_TOOL } from '@shared/contract-eta'
import { AppPlanThreadsRequestSchema } from '@shared/contract-runplan'
import { PLAN_THREADS_MAX } from '@shared/runPlan'
import { NOTE_ASKS_DESCRIPTION, NOTE_ASKS_PARAMS, NOTE_ASKS_TOOL_NAME } from '@shared/contract-askList'
import {
  ADOPT_THREAD_PARAMS,
  ADOPT_THREAD_TOOL_DESCRIPTION,
  ADOPT_THREAD_TOOL_NAME,
  ARCHIVE_THREADS_PARAMS,
  ARCHIVE_THREADS_TOOL_DESCRIPTION,
  ARCHIVE_THREADS_TOOL_NAME,
  MOVE_THREAD_PARAMS,
  MOVE_THREAD_TOOL_DESCRIPTION,
  MOVE_THREAD_TOOL_NAME,
  BATCH_GATE_PARAMS,
  BATCH_GATE_TOOL_DESCRIPTION,
  BATCH_GATE_TOOL_NAME,
  BATCH_RULES_PARAMS,
  BATCH_RULES_TOOL_DESCRIPTION,
  BATCH_RULES_TOOL_NAME,
  DEPLOY_WATCH_TOOL_DESCRIPTION,
  DEPLOY_WATCH_TOOL_NAME,
  NEEDS_YOU_PARAMS,
  NEEDS_YOU_TOOL_DESCRIPTION,
  NEEDS_YOU_TOOL_NAME,
  RESTART_ELSEWHERE_PARAMS,
  RESTART_ELSEWHERE_TOOL_DESCRIPTION,
  RESTART_ELSEWHERE_TOOL_NAME
} from '@shared/gate'
import { PLAN_THREADS_SHAPE, NOTE_DECISION_SHAPE, NOTE_ASKS_SHAPE, POST_STATUS_SHAPE, SKILL_REMOVE_SHAPE, SKILL_WRITE_SHAPE, ADOPT_THREAD_SHAPE, ARCHIVE_THREADS_SHAPE, MOVE_THREAD_SHAPE, NEEDS_YOU_SHAPE, RESTART_ELSEWHERE_SHAPE, BATCH_GATE_SHAPE, BATCH_RULES_SHAPE, CITE_SHAPE, HTML_PREVIEW_SHAPE, HTML_RENDER_SHAPE, PAGE_GUIDE_SHAPE, MERGE_BRANCH_SHAPE, REPORT_FINDINGS_SHAPE } from './apptools'
import * as addons from '@shared/addons'
import { offeredProviders } from '@shared/catalog'
import { setAntigravityHost } from '@shared/antigravity'
import { BUILD_LOOK_PARAMS, BUILD_LOOK_TOOL_DESCRIPTION, BUILD_LOOK_TOOL_NAME, PIN_LOOK_PARAMS, PIN_LOOK_TOOL_DESCRIPTION, PIN_LOOK_TOOL_NAME } from '@shared/looks'
import { BUILD_LOOK_SHAPE, PIN_LOOK_SHAPE, PLAYBOOK_SHAPE, bridgeMcpConfig, setAppAddons, setAppBridge } from './apptools'
import { PLAYBOOK_PARAMS, PLAYBOOK_TOOL_DESCRIPTION, PLAYBOOK_TOOL_NAME } from '@shared/playbook/tool'
import { computerBridgeHooks, type ComputerBridge } from './computer/bridge'
import { MacThreadTokens } from './macTools'
import {
  MERGE_BRANCH_PARAMS,
  MERGE_BRANCH_TOOL_DESCRIPTION,
  REPORT_FINDINGS_PARAMS,
  REPORT_FINDINGS_TOOL_DESCRIPTION,
  REVIEW_FINDING_PARAMS
} from '@shared/review'
import {
  SKILL_LIST_DESCRIPTION,
  SKILL_LIST_TOOL,
  SKILL_REMOVE_DESCRIPTION,
  SKILL_REMOVE_PARAMS,
  SKILL_REMOVE_TOOL,
  SKILL_WRITE_DESCRIPTION,
  SKILL_WRITE_PARAMS,
  SKILL_WRITE_TOOL
} from '@shared/skills'

const bridgePath = join(import.meta.dirname, '..', '..', '..', 'scripts', 'app-mcp-bridge.mjs')

type BridgeTool = {
  name: string
  description: string
  inputSchema: {
    properties: Record<string, { description?: string }>
    required?: string[]
  }
}

const bridge = (await import(bridgePath)) as {
  TOOLS: BridgeTool[]
  MASTER_TOOLS: BridgeTool[]
  BATCH_TOOLS: BridgeTool[]
  PROTOTYPE_TOOLS: BridgeTool[]
  WORK_HIDDEN: Set<string>
  listedTools: (macToken: string, addons: boolean, work: boolean, linked: boolean, master: boolean, marked?: boolean, prototype?: boolean, mayPin?: boolean, reviewer?: boolean) => BridgeTool[]
  METHOD_FOR: Record<string, string>
  clientTimeoutMs: (name: string, args?: unknown) => number
  toolContent: (name: string, result: unknown) => Array<Record<string, unknown>>
  runsAsBridge: (moduleUrl: string, entry: string | undefined) => boolean
}

describe('app-mcp-bridge cite_source and thread types', () => {
  it("the bridge's cite_source matches the shared description and params", () => {
    const cite = bridge.TOOLS.find((t) => t.name === 'cite_source')!
    expect(cite.description).toBe(CITE_TOOL_DESCRIPTION)
    expect(Object.keys(cite.inputSchema.properties)).toEqual(Object.keys(CITE_SHAPE))
    expect(cite.inputSchema.required).toEqual(['url', 'claim'])
    for (const [name, schema] of Object.entries(cite.inputSchema.properties)) {
      expect(schema.description).toBe(CITE_TOOL_PARAMS[name as keyof typeof CITE_TOOL_PARAMS])
    }
  })

  it('the bridge lists plan_complete for planning and project-plan threads', () => {
    const tool = bridge.TOOLS.find((t) => t.name === 'plan_complete')!
    expect(tool).toBeDefined()
    expect(Object.keys(tool.inputSchema.properties)).toEqual(['summary'])
    expect(tool.description).toContain('project plan gets `status: complete`')
  })

  it("the bridge's effort enums are the host's ladder, persistent last", () => {
    const start = bridge.TOOLS.find((t) => t.name === 'app_start_thread')!
    const spawn = bridge.TOOLS.find((t) => t.name === 'spawn_agent')!
    const entry = (spawn.inputSchema.properties.agents as { items?: { properties?: Record<string, { enum?: string[] }> } }).items?.properties?.reasoning
    for (const field of [start.inputSchema.properties.reasoning, spawn.inputSchema.properties.reasoning, entry]) {
      expect((field as { enum?: string[] }).enum).toEqual([...REASONING_LEVELS])
    }
    expect(REASONING_LEVELS[REASONING_LEVELS.length - 1]).toBe('persistent')
  })

  it('app_start_thread offers every thread type, research included', () => {
    const start = bridge.TOOLS.find((t) => t.name === 'app_start_thread')!
    const threadType = start.inputSchema.properties.threadType as { enum?: string[] }
    expect(threadType.enum).toEqual(ThreadTypeSchema.options)
  })
})

describe('app-mcp-bridge computer tools over stdio', () => {
  type RpcRequest = { id: string; method: string; params: Record<string, unknown> }
  type McpReply = {
    id: string | number
    result: { tools: BridgeTool[]; content: Array<Record<string, unknown>>; isError?: boolean }
  }

  async function startBridge(
    answer: (request: RpcRequest, ws: WebSocket) => void,
    env: Record<string, string | undefined> = {},
    shortenDeadline = false
  ) {
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    await once(server, 'listening')
    const requests: RpcRequest[] = []
    server.on('connection', (ws) => {
      ws.on('message', (data) => {
        const request = JSON.parse(String(data)) as RpcRequest
        requests.push(request)
        answer(request, ws)
      })
    })
    // Make an accidental default deadline expire before the fake app answers,
    // without spending two minutes on the no-deadline regression test.
    const preload = `const original = globalThis.setTimeout;
      globalThis.setTimeout = (fn, ms, ...args) => original(fn, ms === 120000 ? 20 : ms, ...args);`
    const child = spawn(process.execPath, [
      ...(shortenDeadline ? ['--import', `data:text/javascript,${encodeURIComponent(preload)}`] : []),
      bridgePath
    ], {
      env: {
        ...process.env,
        TEMP_CODE_PORT: String((server.address() as { port: number }).port),
        TEMP_CODE_SESSION: 'computer-thread',
        TEMP_CODE_APP_TOKEN: 'app-token',
        TEMP_CODE_COMPUTER_TOKEN: undefined,
        TEMP_CODE_COMPUTER_IMAGES: undefined,
        TEMP_CODE_MAC_TOKEN: '',
        TEMP_CODE_ADDONS: '',
        ...env
      },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let stderr = ''
    child.stderr.on('data', (data) => { stderr += String(data) })
    const replies = new Map<string | number, (reply: McpReply) => void>()
    const lines = createInterface({ input: child.stdout })
    lines.on('line', (line) => {
      const reply = JSON.parse(line) as McpReply
      replies.get(reply.id)?.(reply)
      replies.delete(reply.id)
    })
    onTestFinished(async () => {
      const exited = once(child, 'exit')
      child.kill()
      await exited
      lines.close()
      for (const ws of server.clients) ws.terminate()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    })
    const notify = (method: string, params: Record<string, unknown>) => {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n')
    }
    const request = (id: string | number, method: string, params: Record<string, unknown> = {}) =>
      new Promise<McpReply>((resolve) => {
        replies.set(id, resolve)
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
      })
    return { request, notify, requests, stderr: () => stderr }
  }

  const reply = (ws: WebSocket, request: RpcRequest, result: unknown) =>
    ws.send(JSON.stringify({ id: request.id, ok: true, result }))
  const computerNames = (response: McpReply) => response.result.tools.filter((t) => t.name.startsWith('computer_'))
  const tokenEnv = { TEMP_CODE_COMPUTER_TOKEN: 'thread-token' }

  it("sends every call as its own thread with its own token, and refuses an argument a tool does not declare", async () => {
    const app = await startBridge((request, ws) => reply(ws, request, 'ok'), { TEMP_CODE_MAC_TOKEN: 'mac-token' })
    await app.request(1, 'tools/call', { name: 'app_read_thread', arguments: { threadId: 't2' } })
    await app.request(2, 'tools/call', { name: 'mac_list_dir', arguments: { path: '/tmp' } })
    expect(app.requests.map((r) => [r.method, r.params.sessionId, r.params.appToken])).toEqual([
      ['app.readThread', 'computer-thread', 'app-token'],
      ['mac.listDir', 'computer-thread', 'app-token']
    ])
    for (const [name, args] of [
      ['app_read_thread', { threadId: 't2', sessionId: 'another-thread' }],
      ['app_list_threads', { appToken: 'another-token' }],
      ['mac_list_dir', { path: '/tmp', sessionId: 'another-thread', token: 'another-token' }]
    ] as const) {
      const refused = await app.request(`${name}-refused`, 'tools/call', { name, arguments: args })
      expect(refused.result.isError).toBe(true)
      expect(refused.result.content[0].text).toMatch(new RegExp(`^refused: ${name} has no argument "(sessionId|appToken)"`))
    }
    expect((await app.request(3, 'tools/call', { name: 'list_agents', arguments: [] })).result.content[0].text).toBe("refused: list_agents's arguments must be an object")
    expect(app.requests).toHaveLength(2)
  })

  it('lists a Work thread no code tool but plan_complete and refuses a call to one without asking the app; a code master that reviews lists them all', async () => {
    const hidden = ['merge_branch', 'report_findings', 'batch_gate', 'deploy_watch', 'batch_rules']
    const work = await startBridge((request, ws) => reply(ws, request, 'ok'), { TEMP_CODE_SCOPE: 'work' })
    const names = (await work.request(1, 'tools/list')).result.tools.map((t) => t.name)
    expect(names.filter((n) => hidden.includes(n))).toEqual([])
    // a Work plan completes as a code plan does; the app answers a thread that is not a plan (planFlow.ts)
    expect(names).toContain('plan_complete')
    for (const name of hidden) {
      const refused = await work.request(`call-${name}`, 'tools/call', { name, arguments: {} })
      expect(refused.result).toEqual({ content: [{ type: 'text', text: `refused: ${name} is not a tool of a job's thread` }], isError: true })
    }
    expect(work.requests).toEqual([])
    const code = await startBridge((request, ws) => reply(ws, request, 'ok'), { TEMP_CODE_MASTER: '1', TEMP_CODE_REVIEWER: '1' })
    const all = (await code.request(1, 'tools/list')).result.tools.map((t) => t.name)
    expect([...hidden, 'plan_complete'].filter((n) => all.includes(n))).toEqual([...hidden, 'plan_complete'])
  })

  it("lists the providers the app offers, from the env bridgeMcpConfig gives it: Antigravity only once offered", async () => {
    const enums = async (env: Record<string, string>) => {
      const tools = (await (await startBridge((request, ws) => reply(ws, request, 'ok'), env)).request(1, 'tools/list')).result.tools
      const props = (name: string) => tools.find((t) => t.name === name)!.inputSchema.properties as Record<string, { enum?: string[] }>
      return [props('spawn_agent').provider.enum, props('app_start_thread').provider.enum]
    }
    const providersEnv = (): Record<string, string> => ({ TEMP_CODE_PROVIDERS: (bridgeMcpConfig('t')!.env as Record<string, string>).TEMP_CODE_PROVIDERS })
    setAppBridge({ port: 1, scriptPath: '/x.mjs', command: 'node', env: {} })
    try {
      expect(await enums(providersEnv())).toEqual([offeredProviders(), offeredProviders()])
      expect(offeredProviders()).not.toContain('antigravity')
      expect(offeredProviders()).toEqual(expect.arrayContaining(['claude', 'codex', 'cursor', 'muse']))
      setAntigravityHost({ installed: true, signedIn: true })
      expect(await enums(providersEnv())).toEqual([offeredProviders(), offeredProviders()])
      expect(offeredProviders()).toContain('antigravity')
    } finally {
      setAntigravityHost({ installed: false, signedIn: false })
      setAppBridge(null)
    }
    // An older app sends no list: the field is left free and the app refuses a name it does not run.
    expect(await enums({ TEMP_CODE_PROVIDERS: '' })).toEqual([undefined, undefined])
  })

  it('serves only when node runs the bridge itself, never from a bundle that inlines it', () => {
    const url = pathToFileURL(bridgePath).href
    expect(bridge.runsAsBridge(url, bridgePath)).toBe(true)
    expect(bridge.runsAsBridge(url, undefined)).toBe(false)
    expect(bridge.runsAsBridge(url, '/repo/scripts/.out/e2e-computer-bench.mjs')).toBe(false)
    // a proof's bundle: this file's code under the bundle's own url, run as the bundle
    const bundle = '/repo/scripts/.out/e2e-computer-bench.mjs'
    expect(bridge.runsAsBridge(pathToFileURL(bundle).href, bundle)).toBe(false)
  })

  it('will not start without its thread and token', async () => {
    const child = spawn(process.execPath, [bridgePath], { env: { ...process.env, TEMP_CODE_PORT: '1', TEMP_CODE_SESSION: 's', TEMP_CODE_APP_TOKEN: '' }, stdio: ['pipe', 'pipe', 'pipe'] })
    const [code] = await once(child, 'exit')
    expect(code).toBe(1)
  })

  it('sends batch_rules\' fields under rules, as app.batchRules takes them', async () => {
    const app = await startBridge((request, ws) => reply(ws, request, 'Rules set.'))
    await app.request(1, 'tools/call', { name: 'batch_rules', arguments: { land: 'all-at-once', summary: 'ship it' } })
    await app.request(2, 'tools/call', { name: 'batch_rules' })
    expect(app.requests.map((r) => r.params.rules)).toEqual([{ land: 'all-at-once', summary: 'ship it' }, {}])
  })

  it("returns update_notes' streak refusal verbatim", async () => {
    const app = await startBridge((request, ws) => reply(ws, request, NOTES_STREAK_STOP))
    const answer = await app.request(1, 'tools/call', { name: 'update_notes', arguments: { section: 'State', content: 'x' } })
    expect(app.requests.map((r) => r.method)).toEqual(['app.updateNotes'])
    expect(answer.result.content).toEqual([{ type: 'text', text: NOTES_STREAK_STOP }])
  })

  it('neither lists nor calls computer tools without the token', async () => {
    const app = await startBridge((request, ws) => reply(ws, request, 'threads'))
    expect(computerNames(await app.request(1, 'tools/list'))).toEqual([])
    const denied = await app.request(2, 'tools/call', { name: 'computer_act', arguments: {} })
    expect(denied.result.isError).toBe(true)
    app.notify('notifications/cancelled', { requestId: 2 })
    await app.request(3, 'tools/call', { name: 'app_list_threads' })
    expect(app.requests.map((r) => r.method)).toEqual(['app.listThreads'])
  })

  it('copies the app tool list exactly and fetches it once across concurrent lists', async () => {
    const tools = ['computer_apps', 'computer_observe', 'computer_act', 'computer_batch'].map((name) => ({
      name,
      description: `Server description for ${name}`,
      inputSchema: { type: 'object', properties: { custom: { type: 'string', enum: ['server-value'] } }, required: ['custom'] }
    }))
    const app = await startBridge((request, ws) => {
      setTimeout(() => reply(ws, request, { tools }), 30)
    }, tokenEnv)
    const lists = await Promise.all([app.request(1, 'tools/list'), app.request(2, 'tools/list')])
    for (const list of lists) expect(computerNames(list)).toEqual(tools)
    expect(app.requests).toHaveLength(1)
    expect(app.requests[0]).toMatchObject({
      method: 'app.computerTools', params: { sessionId: 'computer-thread', appToken: 'app-token', token: 'thread-token' }
    })
  })

  it('forwards the MCP id, token and parts setting, then returns text, ordered images and isError', async () => {
    const app = await startBridge((request, ws) => reply(ws, request, {
      text: 'The action failed',
      isError: true,
      images: [
        { label: 'step 1', data: 'Zmlyc3Q=', mimeType: 'image/png', width: 10, height: 20 },
        { label: 'step 2', data: 'c2Vjb25k', mimeType: 'image/jpeg', width: 30, height: 40 }
      ]
    }), { ...tokenEnv, TEMP_CODE_COMPUTER_IMAGES: 'parts' })
    const args = { app: 'Notes', action: 'left_click', coordinate: [10, 20] }
    const response = await app.request('act-1', 'tools/call', { name: 'computer_act', arguments: args })
    expect(app.requests[0]).toMatchObject({
      method: 'app.computer',
      params: { sessionId: 'computer-thread', appToken: 'app-token', call: 'act-1', tool: 'computer_act', args, token: 'thread-token', images: 'parts' }
    })
    expect(response.result).toEqual({
      content: [
        { type: 'text', text: 'The action failed' },
        { type: 'image', data: 'Zmlyc3Q=', mimeType: 'image/png' },
        { type: 'image', data: 'c2Vjb25k', mimeType: 'image/jpeg' }
      ],
      isError: true
    })
  })

  it('carries a key’s element and a selected-tab result through the existing bridge call', async () => {
    const text = 'Selected tab "Report" in window "Report - Chrome"\nkey Tab · process · changed\n\napp "Chrome" · window "Report - Chrome" · 1×1 · page not drawn'
    const app = await startBridge((request, ws) => reply(ws, request, { text, images: [], isError: false }), tokenEnv)
    const args = { app: 'Chrome', window: 'Report', action: 'key', element: 19, text: 'Tab' }
    const response = await app.request('web-key', 'tools/call', { name: 'computer_act', arguments: args })
    expect(app.requests[0]).toMatchObject({ method: 'app.computer', params: { args } })
    expect(response.result).toEqual({ content: [{ type: 'text', text }], isError: false })
    expect(app.requests[0].params).not.toHaveProperty('tabs')
    expect(app.requests[0].params).not.toHaveProperty('expectFocus')
  })

  it.each([undefined, 'none', 'invalid'])('uses images none for the setting %j and defaults missing arguments', async (images) => {
    const app = await startBridge((request, ws) => reply(ws, request, {
      text: 'done', images: [], isError: false
    }), { ...tokenEnv, TEMP_CODE_COMPUTER_IMAGES: images })
    const response = await app.request(7, 'tools/call', { name: 'computer_act' })
    expect(app.requests[0].params).toEqual({
      sessionId: 'computer-thread', appToken: 'app-token', call: 7, tool: 'computer_act', args: {}, token: 'thread-token', images: 'none'
    })
    expect(response.result).toEqual({ content: [{ type: 'text', text: 'done' }], isError: false })
  })

  it('waits for a computer answer past the default client deadline', async () => {
    const app = await startBridge((request, ws) => {
      setTimeout(() => reply(ws, request, { text: 'late answer', images: [], isError: false }), 80)
    }, tokenEnv, true)
    const timedOut = await app.request(0, 'tools/call', { name: 'app_list_threads' })
    expect(timedOut.result).toEqual({
      content: [{ type: 'text', text: 'error: app server timeout' }], isError: true
    })
    const response = await app.request(1, 'tools/call', { name: 'computer_act', arguments: { app: 'Notes', action: 'key', key: 'a' } })
    expect(response.result).toEqual({ content: [{ type: 'text', text: 'late answer' }], isError: false })
  })

  it.each([42, 'call-42'])('cancels only the pending computer call %j and ignores cancel errors', async (id) => {
    let pending: { request: RpcRequest; ws: WebSocket } | undefined
    const app = await startBridge((request, ws) => {
      if (request.method === 'app.computer') pending = { request, ws }
      else if (request.method === 'app.computerCancel') {
        ws.send(JSON.stringify({ id: request.id, ok: false, error: 'already stopping' }))
        reply(pending!.ws, pending!.request, { text: 'cancelled', images: [], isError: true })
      } else reply(ws, request, 'threads')
    }, tokenEnv)
    const result = app.request(id, 'tools/call', { name: 'computer_act', arguments: {} })
    await vi.waitFor(() => expect(pending).toBeDefined())
    app.notify('notifications/cancelled', { requestId: 'unrelated' })
    app.notify('notifications/cancelled', { requestId: id })
    expect((await result).result.isError).toBe(true)
    app.notify('notifications/cancelled', { requestId: id })
    await app.request('still-serving', 'tools/call', { name: 'app_list_threads' })
    expect(app.requests.filter((r) => r.method === 'app.computerCancel')).toEqual([
      expect.objectContaining({ params: { sessionId: 'computer-thread', appToken: 'app-token', call: id, token: 'thread-token' } })
    ])
  })

  it("lists computer_result from the app's list and sends it as app.computer with no client deadline", async () => {
    const tools = ['computer_apps', 'computer_observe', 'computer_act', 'computer_batch', 'computer_result'].map((name) => ({
      name,
      description: `Server description for ${name}`,
      inputSchema: { type: 'object', properties: {} }
    }))
    const app = await startBridge((request, ws) => {
      if (request.method === 'app.computerTools') reply(ws, request, { tools })
      else setTimeout(() => reply(ws, request, { text: 'left_click · ax · changed', images: [], isError: false }), 80)
    }, tokenEnv, true)
    expect(computerNames(await app.request(1, 'tools/list')).map((t) => t.name)).toContain('computer_result')
    const args = { id: 'c4' }
    const response = await app.request('read-1', 'tools/call', { name: 'computer_result', arguments: args })
    expect(app.requests.find((r) => r.method === 'app.computer')).toMatchObject({
      params: { sessionId: 'computer-thread', appToken: 'app-token', call: 'read-1', tool: 'computer_result', args, token: 'thread-token' }
    })
    expect(response.result).toEqual({ content: [{ type: 'text', text: 'left_click · ax · changed' }], isError: false })
  })

  it('a cancel for a computer_result sends app.computerCancel with its own request id', async () => {
    const pending = new Map<unknown, { request: RpcRequest; ws: WebSocket }>()
    const app = await startBridge((request, ws) => {
      if (request.method === 'app.computer') pending.set(request.params.call, { request, ws })
      else if (request.method === 'app.computerCancel') {
        const p = pending.get(request.params.call)!
        reply(ws, request, { cancelled: true })
        reply(p.ws, p.request, { text: 'cancelled', images: [], isError: true })
      } else reply(ws, request, 'threads')
    }, tokenEnv)
    const held = app.request('act-9', 'tools/call', { name: 'computer_act', arguments: {} })
    const read = app.request('read-9', 'tools/call', { name: 'computer_result', arguments: { id: 'c1' } })
    await vi.waitFor(() => expect(pending.size).toBe(2))
    app.notify('notifications/cancelled', { requestId: 'read-9' })
    expect((await read).result.isError).toBe(true)
    expect(app.requests.filter((r) => r.method === 'app.computerCancel')).toEqual([
      expect.objectContaining({ params: { sessionId: 'computer-thread', appToken: 'app-token', call: 'read-9', token: 'thread-token' } })
    ])
    const act = pending.get('act-9')!
    reply(act.ws, act.request, { text: 'done', images: [], isError: false })
    expect((await held).result.isError).toBe(false)
  })

  it('logs a discovery failure once, caches the empty list and keeps serving other tools', async () => {
    const app = await startBridge((request, ws) => {
      if (request.method === 'app.computerTools') {
        ws.send(JSON.stringify({ id: request.id, ok: false, error: 'computer unavailable\ntry later' }))
      } else reply(ws, request, 'threads still work')
    }, tokenEnv)
    expect(computerNames(await app.request(1, 'tools/list'))).toEqual([])
    expect(computerNames(await app.request(2, 'tools/list'))).toEqual([])
    expect((await app.request(3, 'tools/call', { name: 'app_list_threads' })).result).toEqual({
      content: [{ type: 'text', text: 'threads still work' }]
    })
    expect(app.requests.filter((r) => r.method === 'app.computerTools')).toHaveLength(1)
    await vi.waitFor(() => expect(app.stderr()).toBe('[app-bridge] computer tools: computer unavailable try later\n'))
  })

  const QUESTIONS = [{ question: 'Tabs or spaces?', header: 'Indent', options: [{ label: 'Tabs', description: 'one' }, { label: 'Spaces', description: 'two' }], multiSelect: false }]

  it('lists ask_user_question only to a thread whose harness has no ask of its own (TEMP_CODE_ASK)', async () => {
    const plain = await startBridge((request, ws) => reply(ws, request, { tools: [] }))
    expect((await plain.request(1, 'tools/list')).result.tools.map((t) => t.name)).not.toContain('ask_user_question')
    const agy = await startBridge((request, ws) => reply(ws, request, { tools: [] }), { TEMP_CODE_ASK: '1' })
    expect((await agy.request(1, 'tools/list')).result.tools.map((t) => t.name)).toContain('ask_user_question')
  })

  it('ask_user_question waits past the default client deadline as app.askUser, its MCP id as the call', async () => {
    const app = await startBridge((request, ws) => {
      setTimeout(() => reply(ws, request, 'The user answered:\n- Tabs or spaces? → Tabs'), 80)
    }, { TEMP_CODE_ASK: '1' }, true)
    const response = await app.request('ask-1', 'tools/call', { name: 'ask_user_question', arguments: { questions: QUESTIONS } })
    expect(response.result).toEqual({ content: [{ type: 'text', text: 'The user answered:\n- Tabs or spaces? → Tabs' }] })
    expect(app.requests.find((r) => r.method === 'app.askUser')).toMatchObject({
      params: { sessionId: 'computer-thread', appToken: 'app-token', call: 'ask-1', questions: QUESTIONS }
    })
  })

  it('a cancelled ask_user_question sends app.askCancel with its call; another call is not cancelled', async () => {
    let pending: { request: RpcRequest; ws: WebSocket } | undefined
    const app = await startBridge((request, ws) => {
      if (request.method === 'app.askUser') pending = { request, ws }
      else if (request.method === 'app.askCancel') {
        reply(ws, request, true)
        reply(pending!.ws, pending!.request, 'No answer: the question was withdrawn. Carry on with your best judgment.')
      } else reply(ws, request, 'threads')
    }, { TEMP_CODE_ASK: '1' })
    const result = app.request(7, 'tools/call', { name: 'ask_user_question', arguments: { questions: QUESTIONS } })
    await vi.waitFor(() => expect(pending).toBeDefined())
    app.notify('notifications/cancelled', { requestId: 'unrelated' })
    app.notify('notifications/cancelled', { requestId: 7 })
    await result
    expect(app.requests.filter((r) => r.method === 'app.askCancel')).toEqual([
      expect.objectContaining({ params: { sessionId: 'computer-thread', appToken: 'app-token', call: 7 } })
    ])
  })
})

describe("app-mcp-bridge's HTTP mode", () => {
  it('a request the client closes before its answer cancels each call it carried, as notifications/cancelled', async () => {
    const { serveHttp } = (await import(bridgePath)) as { serveHttp: (token: string, answer: (msg: unknown) => Promise<unknown>) => import('node:http').Server }
    const seen: unknown[] = []
    const server = serveHttp('tok', (msg) => {
      seen.push(msg)
      return (msg as { method?: string }).method === 'tools/call' ? new Promise(() => {}) : Promise.resolve(null)
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    onTestFinished(() => new Promise<void>((r) => server.close(() => r())))
    const port = (server.address() as { port: number }).port
    const control = new AbortController()
    const call = fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: { authorization: 'Bearer tok', 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'ask-3', method: 'tools/call', params: { name: 'ask_user_question', arguments: {} } }),
      signal: control.signal
    }).catch(() => null)
    await vi.waitFor(() => expect(seen).toHaveLength(1))
    control.abort()
    await call
    await vi.waitFor(() => expect(seen).toContainEqual({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'ask-3' } }))
  })
})

describe('app-mcp-bridge update_notes', () => {
  it('carries the shared description and parameter texts', () => {
    const tool = bridge.TOOLS.find((t) => t.name === UPDATE_NOTES_TOOL_NAME)!
    expect(tool.description).toBe(UPDATE_NOTES_DESCRIPTION)
    const props = tool.inputSchema.properties as Record<string, { description?: string; enum?: string[] }>
    expect(props.section.description).toBe(UPDATE_NOTES_PARAMS.section)
    expect(props.mode.description).toBe(UPDATE_NOTES_PARAMS.mode)
    expect(props.mode.enum).toEqual(['replace', 'append'])
    expect(props.content.description).toBe(UPDATE_NOTES_PARAMS.content)
    expect(tool.inputSchema.required).toEqual(['section', 'content'])
  })
})

describe('app-mcp-bridge post_status', () => {
  it('carries the shared description and parameter text', () => {
    const tool = bridge.TOOLS.find((t) => t.name === POST_STATUS_TOOL_NAME)!
    expect(tool.description).toBe(POST_STATUS_DESCRIPTION)
    expect(Object.keys(tool.inputSchema.properties)).toEqual(Object.keys(POST_STATUS_SHAPE))
    expect(tool.inputSchema.properties.status.description).toBe(POST_STATUS_PARAMS.status)
    expect(tool.inputSchema.required).toEqual(['status'])
    expect(bridge.METHOD_FOR.post_status).toBe('app.postStatus')
  })
})

describe('app-mcp-bridge note_decision', () => {
  it('carries the shared description and parameter text', () => {
    const tool = bridge.TOOLS.find((t) => t.name === NOTE_DECISION_TOOL_NAME)!
    expect(tool.description).toBe(NOTE_DECISION_DESCRIPTION)
    expect(Object.keys(tool.inputSchema.properties)).toEqual(Object.keys(NOTE_DECISION_SHAPE))
    expect(tool.inputSchema.properties.decision.description).toBe(NOTE_DECISION_PARAMS.decision)
    expect(tool.inputSchema.required).toEqual(['decision'])
  })
})

describe('app-mcp-bridge note_asks', () => {
  it('carries the shared description and parameter text, and is listed to a master and a chat that may pin alone', () => {
    const tool = bridge.BATCH_TOOLS.find((t) => t.name === NOTE_ASKS_TOOL_NAME)!
    expect(tool.description).toBe(NOTE_ASKS_DESCRIPTION)
    expect(Object.keys(tool.inputSchema.properties)).toEqual(Object.keys(NOTE_ASKS_SHAPE))
    expect(tool.inputSchema.properties.asks.description).toBe(NOTE_ASKS_PARAMS.asks)
    expect(tool.inputSchema.properties.moves.description).toBe(NOTE_ASKS_PARAMS.moves)
    expect(tool.inputSchema.required).toBeUndefined()
    expect(bridge.METHOD_FOR.note_asks).toBe('app.noteAsks')
    expect(bridge.TOOLS.some((t) => t.name === NOTE_ASKS_TOOL_NAME)).toBe(false)
    const lists = (master: boolean, mayPin: boolean): boolean => bridge.listedTools('', false, false, false, master, false, false, mayPin, false).some((t) => t.name === NOTE_ASKS_TOOL_NAME)
    expect([lists(false, false), lists(true, false), lists(false, true)]).toEqual([false, true, true])
  })
})

describe('app-mcp-bridge html tools', () => {
  it("the bridge's descriptions equal the shared constants and its schemas name the same params", () => {
    const preview = bridge.TOOLS.find((t) => t.name === 'html_preview')!
    const render = bridge.TOOLS.find((t) => t.name === 'html_render')!
    expect(preview.description).toBe(HTML_PREVIEW_TOOL_DESCRIPTION)
    expect(render.description).toBe(HTML_RENDER_TOOL_DESCRIPTION)
    expect(Object.keys(preview.inputSchema.properties)).toEqual(Object.keys(HTML_PREVIEW_SHAPE))
    expect(Object.keys(render.inputSchema.properties)).toEqual(Object.keys(HTML_RENDER_SHAPE))
    // A page comes as html or as path, so neither is required; html_render needs its title alone.
    expect(preview.inputSchema.required).toEqual([])
    expect(render.inputSchema.required).toEqual(['title'])
    const guide = bridge.TOOLS.find((t) => t.name === 'page_guide')!
    expect(guide.description).toBe(PAGE_GUIDE_TOOL_DESCRIPTION)
    expect(Object.keys(guide.inputSchema.properties)).toEqual(Object.keys(PAGE_GUIDE_SHAPE))
    for (const tool of [preview, render, guide]) {
      for (const [name, schema] of Object.entries(tool.inputSchema.properties)) {
        expect(schema.description).toBe(HTML_TOOL_PARAMS[name as keyof typeof HTML_TOOL_PARAMS])
      }
    }
  })

  it('passes the preview PNG through as an image part and everything else as text', () => {
    const parts = bridge.toolContent('html_preview', {
      png: 'UE5H',
      width: 864,
      contentHeight: 10,
      capturedHeight: 10,
      consoleMessages: []
    })
    expect(parts).toEqual([
      { type: 'text', text: JSON.stringify({ width: 864, contentHeight: 10, capturedHeight: 10, consoleMessages: [] }) },
      { type: 'image', data: 'UE5H', mimeType: 'image/png' }
    ])
    expect(bridge.toolContent('html_render', { htmlRender: { pageId: 'p' }, message: 'm' })).toEqual([
      { type: 'text', text: '{"htmlRender":{"pageId":"p"},"message":"m"}' }
    ])
    expect(bridge.toolContent('app_read_thread', 'digest')).toEqual([{ type: 'text', text: 'digest' }])
  })
})

describe('app-mcp-bridge merge_branch and report_findings', () => {
  it('a landing has no client deadline: the app holds its review, queue and gate and answers', () => {
    expect(bridge.clientTimeoutMs('merge_branch', { branch: 'feature' })).toBe(0)
    expect(bridge.clientTimeoutMs('report_findings')).toBe(120_000)
  })

  it("the bridge's merge_branch matches the shared description and params", () => {
    const t = bridge.TOOLS.find((x) => x.name === 'merge_branch')!
    expect(t.description).toBe(MERGE_BRANCH_TOOL_DESCRIPTION)
    expect(Object.keys(t.inputSchema.properties)).toEqual(Object.keys(MERGE_BRANCH_SHAPE))
    for (const [name, schema] of Object.entries(t.inputSchema.properties)) {
      expect(schema.description).toBe(MERGE_BRANCH_PARAMS[name as keyof typeof MERGE_BRANCH_PARAMS])
    }
  })

  it("the bridge's report_findings matches the shared description, params and finding fields", () => {
    const t = bridge.TOOLS.find((x) => x.name === 'report_findings')!
    expect(t.description).toBe(REPORT_FINDINGS_TOOL_DESCRIPTION)
    expect(Object.keys(t.inputSchema.properties)).toEqual(Object.keys(REPORT_FINDINGS_SHAPE))
    expect(t.inputSchema.required).toEqual(['findings'])
    for (const [name, schema] of Object.entries(t.inputSchema.properties)) {
      expect(schema.description).toBe(REPORT_FINDINGS_PARAMS[name as keyof typeof REPORT_FINDINGS_PARAMS])
    }
    const items = (t.inputSchema.properties.findings as { items: BridgeTool['inputSchema'] }).items
    expect(Object.keys(items.properties)).toEqual(Object.keys(REVIEW_FINDING_PARAMS))
    expect(items.required).toEqual(['file', 'summary', 'failure_scenario'])
    for (const [name, schema] of Object.entries(items.properties)) {
      expect(schema.description).toBe(REVIEW_FINDING_PARAMS[name as keyof typeof REVIEW_FINDING_PARAMS])
    }
  })
})

describe('app-mcp-bridge batch_rules', () => {
  it("the bridge's batch_rules matches the shared description and params, and maps to app.batchRules", () => {
    const t = bridge.BATCH_TOOLS.find((x) => x.name === BATCH_RULES_TOOL_NAME)!
    expect(t.description).toBe(BATCH_RULES_TOOL_DESCRIPTION)
    expect(Object.keys(t.inputSchema.properties)).toEqual(Object.keys(BATCH_RULES_SHAPE))
    for (const [name, schema] of Object.entries(t.inputSchema.properties)) {
      expect(schema.description).toBe(BATCH_RULES_PARAMS[name as keyof typeof BATCH_RULES_PARAMS])
    }
  })
})

describe('app-mcp-bridge adopt_thread', () => {
  it("the bridge's adopt_thread matches the shared description and params, and maps to app.adoptThread", () => {
    const t = bridge.BATCH_TOOLS.find((x) => x.name === ADOPT_THREAD_TOOL_NAME)!
    expect(t.description).toBe(ADOPT_THREAD_TOOL_DESCRIPTION)
    expect(Object.keys(t.inputSchema.properties)).toEqual(Object.keys(ADOPT_THREAD_SHAPE))
    for (const [name, schema] of Object.entries(t.inputSchema.properties)) {
      expect(schema.description).toBe(ADOPT_THREAD_PARAMS[name as keyof typeof ADOPT_THREAD_PARAMS])
    }
  })
})

describe('app-mcp-bridge archive_threads', () => {
  it("the bridge's archive_threads matches the shared description and params, and maps to app.archiveThreads", () => {
    const t = bridge.BATCH_TOOLS.find((x) => x.name === ARCHIVE_THREADS_TOOL_NAME)!
    expect(t.description).toBe(ARCHIVE_THREADS_TOOL_DESCRIPTION)
    expect(Object.keys(t.inputSchema.properties)).toEqual(Object.keys(ARCHIVE_THREADS_SHAPE))
    for (const [name, schema] of Object.entries(t.inputSchema.properties)) {
      expect(schema.description).toBe(ARCHIVE_THREADS_PARAMS[name as keyof typeof ARCHIVE_THREADS_PARAMS])
    }
  })
})

describe('app-mcp-bridge restart_elsewhere', () => {
  it("the bridge's restart_elsewhere matches the shared description and params, and maps to app.restartElsewhere", () => {
    const t = bridge.BATCH_TOOLS.find((x) => x.name === RESTART_ELSEWHERE_TOOL_NAME)!
    expect(t.description).toBe(RESTART_ELSEWHERE_TOOL_DESCRIPTION)
    expect(Object.keys(t.inputSchema.properties)).toEqual(Object.keys(RESTART_ELSEWHERE_SHAPE))
    for (const [name, schema] of Object.entries(t.inputSchema.properties)) {
      expect(schema.description).toBe(RESTART_ELSEWHERE_PARAMS[name as keyof typeof RESTART_ELSEWHERE_PARAMS])
    }
    expect(bridge.METHOD_FOR.restart_elsewhere).toBe('app.restartElsewhere')
  })
})

describe('app-mcp-bridge plan_threads', () => {
  it('lists plan_threads to a master alone, with the shared description and params, and maps it to app.planThreads', () => {
    expect(bridge.TOOLS.some((x) => x.name === PLAN_THREADS_TOOL)).toBe(false)
    expect(bridge.listedTools('', false, false, false, false).some((x) => x.name === PLAN_THREADS_TOOL)).toBe(false)
    expect(bridge.listedTools('', false, false, false, true).some((x) => x.name === PLAN_THREADS_TOOL)).toBe(true)
    const tool = bridge.MASTER_TOOLS.find((x) => x.name === PLAN_THREADS_TOOL)!
    expect(tool.description).toBe(PLAN_THREADS_DESCRIPTION)
    expect(Object.keys(tool.inputSchema.properties)).toEqual(Object.keys(PLAN_THREADS_SHAPE))
    expect(tool.inputSchema.properties.threads.description).toBe(PLAN_THREADS_PARAMS.threads)
    expect(bridge.METHOD_FOR.plan_threads).toBe('app.planThreads')
  })

  it('holds one limit on the plan for every harness: the bridge listing, the claude tool and the RPC schema', () => {
    const tool = bridge.MASTER_TOOLS.find((x) => x.name === PLAN_THREADS_TOOL)!
    expect((tool.inputSchema.properties.threads as { maxItems?: number }).maxItems).toBe(PLAN_THREADS_MAX)
    for (const [name, schema] of Object.entries(tool.inputSchema.properties)) expect((schema as { description?: string }).description, name).toBe(PLAN_THREADS_PARAMS[name as keyof typeof PLAN_THREADS_PARAMS])
    const list = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `Thread ${i}`, brief: 'b' }))
    expect(PLAN_THREADS_SHAPE.threads.safeParse(list(PLAN_THREADS_MAX)).success).toBe(true)
    expect(PLAN_THREADS_SHAPE.threads.safeParse(list(PLAN_THREADS_MAX + 1)).success).toBe(false)
    const ask = (n: number) => AppPlanThreadsRequestSchema.safeParse({ id: '1', method: 'app.planThreads', params: { sessionId: 's', threads: list(n) } }).success
    expect(ask(PLAN_THREADS_MAX)).toBe(true)
    expect(ask(PLAN_THREADS_MAX + 1)).toBe(false)
    // The bridge names the fields a master uses most, each one the claude tool takes; the host takes the rest too.
    const item = tool.inputSchema.properties.threads as { items: { properties: Record<string, unknown> } }
    const claude = (PLAN_THREADS_SHAPE.threads.unwrap().element as { shape: Record<string, unknown> }).shape
    for (const key of Object.keys(item.items.properties)) expect(claude, key).toHaveProperty(key)
    for (const key of ['title', 'threadType', 'round', 'brief', 'briefPath', 'model', 'reasoning', 'review', 'computer', 'after']) expect(item.items.properties, key).toHaveProperty(key)
  })
})

describe('app-mcp-bridge needs_you', () => {
  it("the bridge lists needs_you to a master alone, matching the shared description and params, and maps it to app.needsYou", () => {
    expect(bridge.TOOLS.some((x) => x.name === NEEDS_YOU_TOOL_NAME)).toBe(false)
    expect(bridge.listedTools('', false, false, false, false).some((x) => x.name === NEEDS_YOU_TOOL_NAME)).toBe(false)
    expect(bridge.listedTools('', false, false, false, true).some((x) => x.name === NEEDS_YOU_TOOL_NAME)).toBe(true)
    const t = bridge.MASTER_TOOLS.find((x) => x.name === NEEDS_YOU_TOOL_NAME)!
    expect(t.description).toBe(NEEDS_YOU_TOOL_DESCRIPTION)
    // An act only he can do; never a question or a choice, and never past a rule to ask him nothing.
    expect(t.description).toContain('nor a question or choice: decide those; a rule to ask him nothing holds.')
    expect(t.description).not.toMatch(/ask (that|it) in your reply/)
    expect(Object.keys(t.inputSchema.properties)).toEqual(Object.keys(NEEDS_YOU_SHAPE))
    for (const [name, schema] of Object.entries(t.inputSchema.properties)) {
      expect(schema.description).toBe(NEEDS_YOU_PARAMS[name as keyof typeof NEEDS_YOU_PARAMS])
    }
    expect(bridge.METHOD_FOR.needs_you).toBe('app.needsYou')
  })
})

describe('app-mcp-bridge playbook', () => {
  it('the bridge lists playbook to a master alone, matching the shared description and params, and maps it to app.playbook', () => {
    expect(bridge.TOOLS.some((x) => x.name === PLAYBOOK_TOOL_NAME)).toBe(false)
    expect(bridge.listedTools('', false, false, false, false).some((x) => x.name === PLAYBOOK_TOOL_NAME)).toBe(false)
    // A chat that may pin itself is listed the batch's tools, not a master's own: it reads no core yet.
    expect(bridge.listedTools('', false, false, false, false, false, false, true).some((x) => x.name === PLAYBOOK_TOOL_NAME)).toBe(false)
    expect(bridge.listedTools('', false, false, false, true).some((x) => x.name === PLAYBOOK_TOOL_NAME)).toBe(true)
    const t = bridge.MASTER_TOOLS.find((x) => x.name === PLAYBOOK_TOOL_NAME)!
    expect(t.description).toBe(PLAYBOOK_TOOL_DESCRIPTION)
    expect(Object.keys(t.inputSchema.properties)).toEqual(Object.keys(PLAYBOOK_SHAPE))
    for (const [name, schema] of Object.entries(t.inputSchema.properties)) {
      expect(schema.description).toBe(PLAYBOOK_PARAMS[name as keyof typeof PLAYBOOK_PARAMS])
    }
    expect(bridge.METHOD_FOR.playbook).toBe('app.playbook')
  })
})

describe('app-mcp-bridge pin_look and build_look', () => {
  it('the bridge lists them to a prototype thread alone, matching the shared descriptions and params, and maps them to app.pinLook and app.buildLook', () => {
    const names = [PIN_LOOK_TOOL_NAME, BUILD_LOOK_TOOL_NAME]
    for (const name of names) expect(bridge.TOOLS.some((x) => x.name === name)).toBe(false)
    const plain = bridge.listedTools('', false, false, false, false, false, false).map((x) => x.name)
    const proto = bridge.listedTools('', false, false, false, false, false, true).map((x) => x.name)
    for (const name of names) {
      expect(plain).not.toContain(name)
      expect(proto).toContain(name)
    }
    // Every other thread's list is as it was: the two are the whole difference.
    expect(proto.filter((name) => !plain.includes(name))).toEqual(names)
    const pin = bridge.PROTOTYPE_TOOLS.find((x) => x.name === PIN_LOOK_TOOL_NAME)!
    expect(pin.description).toBe(PIN_LOOK_TOOL_DESCRIPTION)
    expect(Object.keys(pin.inputSchema.properties)).toEqual(Object.keys(PIN_LOOK_SHAPE))
    for (const [name, schema] of Object.entries(pin.inputSchema.properties)) expect(schema.description).toBe(PIN_LOOK_PARAMS[name as keyof typeof PIN_LOOK_PARAMS])
    const build = bridge.PROTOTYPE_TOOLS.find((x) => x.name === BUILD_LOOK_TOOL_NAME)!
    expect(build.description).toBe(BUILD_LOOK_TOOL_DESCRIPTION)
    expect(Object.keys(build.inputSchema.properties)).toEqual(Object.keys(BUILD_LOOK_SHAPE))
    for (const [name, schema] of Object.entries(build.inputSchema.properties)) expect(schema.description).toBe(BUILD_LOOK_PARAMS[name as keyof typeof BUILD_LOOK_PARAMS])
    expect(bridge.METHOD_FOR.pin_look).toBe('app.pinLook')
    expect(bridge.METHOD_FOR.build_look).toBe('app.buildLook')
  })
})

describe('app-mcp-bridge batch_gate', () => {
  it("the bridge's batch_gate matches the shared description and params, and maps to app.batchGate", () => {
    const t = bridge.BATCH_TOOLS.find((x) => x.name === BATCH_GATE_TOOL_NAME)!
    expect(t.description).toBe(BATCH_GATE_TOOL_DESCRIPTION)
    expect(Object.keys(t.inputSchema.properties)).toEqual(Object.keys(BATCH_GATE_SHAPE))
    for (const [name, schema] of Object.entries(t.inputSchema.properties)) {
      expect(schema.description).toBe(BATCH_GATE_PARAMS[name as keyof typeof BATCH_GATE_PARAMS])
    }
  })
})

describe('app-mcp-bridge deploy_watch', () => {
  it("the bridge's deploy_watch matches the shared description, takes no argument, and maps to app.deployWatch", () => {
    const t = bridge.BATCH_TOOLS.find((x) => x.name === DEPLOY_WATCH_TOOL_NAME)!
    expect(t.description).toBe(DEPLOY_WATCH_TOOL_DESCRIPTION)
    expect(t.inputSchema.properties).toEqual({})
    expect(bridge.METHOD_FOR.deploy_watch).toBe('app.deployWatch')
  })
})

describe('app-mcp-bridge skill tools', () => {
  it('copies the shared words, maps each to its app.skill* method and waits on a card with no client deadline', () => {
    const list = bridge.TOOLS.find((x) => x.name === SKILL_LIST_TOOL)!
    expect(list.description).toBe(SKILL_LIST_DESCRIPTION)
    expect(Object.keys(list.inputSchema.properties)).toEqual([])
    const write = bridge.TOOLS.find((x) => x.name === SKILL_WRITE_TOOL)!
    expect(write.description).toBe(SKILL_WRITE_DESCRIPTION)
    expect(Object.keys(write.inputSchema.properties)).toEqual(Object.keys(SKILL_WRITE_SHAPE))
    for (const [name, schema] of Object.entries(write.inputSchema.properties)) expect(schema.description).toBe(SKILL_WRITE_PARAMS[name as keyof typeof SKILL_WRITE_PARAMS])
    // The CLIs it may name are the app tools' own (apptools.ts SKILL_WRITE_SHAPE): Antigravity's too, since G10.
    expect((write.inputSchema.properties as { harnesses: { items: { enum: string[] }; maxItems: number } }).harnesses.items.enum).toEqual(['all', ...SKILL_VIEWS])
    expect((write.inputSchema.properties as { harnesses: { maxItems: number } }).harnesses.maxItems).toBe(SKILL_VIEWS.length + 1)
    expect(write.inputSchema.required).toEqual(['name'])
    const remove = bridge.TOOLS.find((x) => x.name === SKILL_REMOVE_TOOL)!
    expect(remove.description).toBe(SKILL_REMOVE_DESCRIPTION)
    expect(Object.keys(remove.inputSchema.properties)).toEqual(Object.keys(SKILL_REMOVE_SHAPE))
    for (const [name, schema] of Object.entries(remove.inputSchema.properties)) expect(schema.description).toBe(SKILL_REMOVE_PARAMS[name as keyof typeof SKILL_REMOVE_PARAMS])
    expect([bridge.METHOD_FOR.skill_list, bridge.METHOD_FOR.skill_write, bridge.METHOD_FOR.skill_remove]).toEqual(['app.skillList', 'app.skillWrite', 'app.skillRemove'])
    expect([bridge.clientTimeoutMs('skill_write'), bridge.clientTimeoutMs('skill_remove'), bridge.clientTimeoutMs('skill_list')]).toEqual([0, 0, 120_000])
  })

  it('lists the three skill tools on every codex and Muse thread, with no add-on in scope', () => {
    const listed = (bridge as unknown as { listedTools: (macToken?: string, addons?: boolean) => BridgeTool[] }).listedTools(undefined, false).map((t) => t.name)
    expect(listed).toEqual(expect.arrayContaining([SKILL_LIST_TOOL, SKILL_WRITE_TOOL, SKILL_REMOVE_TOOL]))
  })
})

describe('app-mcp-bridge add-on tools', () => {
  type Listed = BridgeTool[]
  const addonBridge = bridge as unknown as {
    ADDON_TOOLS: Listed
    ADDON_CALL_TOOLS: Listed
    listedTools: (macToken?: string, addons?: boolean) => Listed
    METHOD_FOR: Record<string, string>
    clientTimeoutMs: (name: string, args?: unknown) => number
    toolResult: (name: string, result: unknown) => Record<string, unknown>
  }
  const byName = (name: string) => [...addonBridge.ADDON_TOOLS, ...addonBridge.ADDON_CALL_TOOLS].find((t) => t.name === name)!
  const same = (name: string, description: string, params: Record<string, string>) => {
    const t = byName(name)
    expect(t.description).toBe(description)
    expect(Object.keys(t.inputSchema.properties)).toEqual(Object.keys(params))
    for (const [key, schema] of Object.entries(t.inputSchema.properties)) expect(schema.description).toBe(params[key])
  }

  it("carries the shared words of every add-on tool", () => {
    expect(byName(addons.ADDON_LIST_TOOL).description).toBe(addons.ADDON_LIST_DESCRIPTION)
    same(addons.ADDON_ADD_TOOL, addons.ADDON_ADD_DESCRIPTION, addons.ADDON_ADD_PARAMS)
    same(addons.ADDON_REMOVE_TOOL, addons.ADDON_REMOVE_DESCRIPTION, addons.ADDON_REMOVE_PARAMS)
    same(addons.ADDON_SIGN_IN_TOOL, addons.ADDON_SIGN_IN_DESCRIPTION, addons.ADDON_SIGN_IN_PARAMS)
    same(addons.ADDON_KEY_TOOL, addons.ADDON_KEY_DESCRIPTION, addons.ADDON_KEY_PARAMS)
    same(addons.ADDON_EDIT_TOOL, addons.ADDON_EDIT_DESCRIPTION, addons.ADDON_EDIT_PARAMS)
    same(addons.ADDON_RECIPE_TOOL, addons.ADDON_RECIPE_DESCRIPTION, addons.ADDON_RECIPE_PARAMS)
    same(addons.ADDON_FIND_TOOL, addons.ADDON_FIND_DESCRIPTION, addons.ADDON_FIND_PARAMS)
    same(addons.ADDON_CALL_TOOL, addons.ADDON_CALL_DESCRIPTION, addons.ADDON_CALL_PARAMS)
  })

  it('lists addon_find and addon_call only with add-ons in scope, the management tools always', () => {
    const names = (addonsOn: boolean) => addonBridge.listedTools(undefined, addonsOn).map((t) => t.name)
    expect(names(false)).toEqual(
      expect.arrayContaining(['addon_list', 'addon_add', 'addon_remove', 'addon_sign_in', 'addon_key', 'addon_edit', 'addon_recipe'])
    )
    expect(names(false)).not.toContain('addon_find')
    expect(names(false)).not.toContain('addon_call')
    expect(names(true)).toEqual(expect.arrayContaining(['addon_find', 'addon_call']))
  })

  it('maps each tool to its app method, waits on the server for add, remove and call, and passes a call through whole', () => {
    expect(addonBridge.METHOD_FOR).toMatchObject({
      addon_list: 'app.addonList',
      addon_add: 'app.addonAdd',
      addon_remove: 'app.addonRemove',
      addon_sign_in: 'app.addonSignIn',
      addon_key: 'app.addonKey',
      addon_edit: 'app.addonEdit',
      addon_recipe: 'app.addonRecipe',
      addon_find: 'app.addonFind',
      addon_call: 'app.addonCall'
    })
    expect(
      ['addon_add', 'addon_remove', 'addon_sign_in', 'addon_key', 'addon_edit', 'addon_call', 'addon_list', 'addon_find', 'addon_recipe'].map((n) =>
        addonBridge.clientTimeoutMs(n)
      )
    ).toEqual([0, 0, 0, 0, 0, 0, 120_000, 120_000, 120_000])
    const image = { type: 'image', data: 'AAAA', mimeType: 'image/png' }
    expect(addonBridge.toolResult('addon_call', { content: [image], isError: true, structuredContent: { ok: false } })).toEqual({
      content: [image],
      isError: true,
      structuredContent: { ok: false }
    })
    expect(addonBridge.toolResult('addon_call', { content: [{ type: 'text', text: 'x' }] })).toEqual({ content: [{ type: 'text', text: 'x' }] })
    expect(addonBridge.toolResult('addon_list', '[]\nnote')).toEqual({ content: [{ type: 'text', text: '[]\nnote' }] })
  })

  it("bridgeMcpConfig gives a box thread its computer token while its Mac bridge offers computer use, and none otherwise", () => {
    setAppBridge({ port: 1, scriptPath: '/x.mjs', command: 'node', env: {} })
    const tokens = new MacThreadTokens(null, 'computer')
    computerBridgeHooks.current = { offered: (id: string) => id === 'bridged' } as unknown as ComputerBridge
    computerBridgeHooks.tokens = tokens
    try {
      const env = (id: string): Record<string, string> => bridgeMcpConfig(id, { computerImages: 'none' })!.env as Record<string, string>
      expect(env('bridged')).toMatchObject({ TEMP_CODE_COMPUTER_TOKEN: tokens.tokenFor('bridged'), TEMP_CODE_COMPUTER_IMAGES: 'none' })
      expect(env('plain').TEMP_CODE_COMPUTER_TOKEN).toBeUndefined()
    } finally {
      computerBridgeHooks.current = null
      computerBridgeHooks.tokens = null
      setAppBridge(null)
    }
  })

  it('bridgeMcpConfig gives a Work thread no browser switch, and a plain thread one where pages open', async () => {
    const { setAppToolsRegistry } = await import('./apptools')
    const { browserHooks } = await import('./browser/hooks')
    setAppBridge({ port: 1, scriptPath: '/x.mjs', command: 'node', env: {} })
    const rows: Record<string, unknown> = { work: { id: 'work', parentId: null, provider: 'codex', scope: 'work' }, plain: { id: 'plain', parentId: null, provider: 'codex' } }
    setAppToolsRegistry({ get: (id: string) => rows[id] ?? null } as never)
    browserHooks.current = { refusal: () => null, engine: () => Promise.reject(new Error('none')) }
    try {
      const env = (id: string): Record<string, string> => bridgeMcpConfig(id, { computerImages: 'none' })!.env as Record<string, string>
      expect(env('work').TEMP_CODE_BROWSER).toBeUndefined()
      expect(env('plain').TEMP_CODE_BROWSER).toBe('1')
    } finally {
      browserHooks.current = null
      setAppToolsRegistry(null as never)
      setAppBridge(null)
    }
  })

  it('bridgeMcpConfig sets TEMP_CODE_ADDONS while the thread\'s scope holds an add-on', () => {
    setAppBridge({ port: 1, scriptPath: '/x.mjs', command: 'node', env: {} })
    const hooks = { exposure: { attach: () => () => {} }, list: () => '', add: async () => '', remove: async () => '', signIn: async () => '', key: async () => '', edit: async () => '' }
    try {
      setAppAddons({ ...hooks, hasAddons: (id) => id === 'with' })
      expect((bridgeMcpConfig('with')!.env as Record<string, string>).TEMP_CODE_ADDONS).toBe('1')
      expect((bridgeMcpConfig('without')!.env as Record<string, string>).TEMP_CODE_ADDONS).toBeUndefined()
    } finally {
      setAppAddons(null)
      setAppBridge(null)
    }
  })
})

describe('app-mcp-bridge placement (E2)', () => {
  it("list_hosts and needs match the shared words, and list_hosts maps to app.listHosts", async () => {
    const { LIST_HOSTS_DESCRIPTION, NEEDS_PARAM_DESCRIPTION } = await import('./orchestration')
    const list = bridge.TOOLS.find((t) => t.name === 'list_hosts')!
    expect(list.description).toBe(LIST_HOSTS_DESCRIPTION)
    expect(list.inputSchema.properties).toEqual({})
    expect(bridge.METHOD_FOR.list_hosts).toBe('app.listHosts')
    for (const name of ['spawn_agent', 'app_start_thread']) {
      const needs = bridge.TOOLS.find((t) => t.name === name)!.inputSchema.properties.needs as { type: string; description: string }
      expect(needs.type).toBe('array')
      expect(needs.description).toBe(NEEDS_PARAM_DESCRIPTION)
    }
  })
})

describe('app-mcp-bridge move_thread', () => {
  it("the bridge's move_thread matches the shared description and params, maps to app.moveThread, and a Work thread is listed none", () => {
    const t = bridge.BATCH_TOOLS.find((x) => x.name === MOVE_THREAD_TOOL_NAME)!
    expect(t.description).toBe(MOVE_THREAD_TOOL_DESCRIPTION)
    expect(Object.keys(t.inputSchema.properties)).toEqual(Object.keys(MOVE_THREAD_SHAPE))
    for (const [name, schema] of Object.entries(t.inputSchema.properties)) expect(schema.description).toBe(MOVE_THREAD_PARAMS[name as keyof typeof MOVE_THREAD_PARAMS])
    expect(bridge.listedTools('', false, false, false, true).some((x) => x.name === MOVE_THREAD_TOOL_NAME)).toBe(true)
    expect(bridge.listedTools('', false, true, false, true).some((x) => x.name === MOVE_THREAD_TOOL_NAME)).toBe(false)
    expect(bridge.METHOD_FOR.move_thread).toBe('app.moveThread')
  })

  it('a Work chat that may pin itself is listed what a Work master is of a batch, and no code tool (orchestration.ts chatPinsItself)', () => {
    const names = (master: boolean, mayPin: boolean): string[] => bridge.listedTools('', false, true, false, master, false, false, mayPin).map((x) => x.name)
    const batch = (list: string[]): string[] => list.filter((n) => bridge.BATCH_TOOLS.some((t) => t.name === n))
    const chat = names(false, true)
    expect(batch(chat)).toEqual(batch(names(true, false)))
    expect(batch(chat)).toContain('batch_rules')
    for (const name of bridge.WORK_HIDDEN) if (name !== 'batch_rules') expect(chat, name).not.toContain(name)
    // A Work thread that is no chat at the root is listed none of them.
    expect(batch(names(false, false))).toEqual([])
  })
})
