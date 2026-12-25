import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { query, type McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { WorkspaceMeta } from '@shared/domain'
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
const { setAppAddons } = await import('../apptools')
const { orchestratorMcp } = await import('../orchestration')
const { macToolsMcp } = await import('../macTools')
const { setSeatCheck } = await import('../reviews/seats')
const { sisterHooks } = await import('../sister/harness')
const { configureOpenServers, noteOwnServers, ownServerRows } = await import('../openServers')
const { configureUserServers, UserServerRules } = await import('../userServers')

/**
 * Tool search is on for every claude thread (the CLI turns it off for our
 * base URL otherwise), and the app's own servers keep their tools in every
 * prompt while the add-on tools and the add-on management tools are found by
 * search (plan-L1Vrd-CMiZJ7.md section 5).
 */

const handles: DriverHandle[] = []
afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.dispose()
  setAppAddons(null)
  setSeatCheck(null)
  sisterHooks.current = null
  vi.unstubAllEnvs()
})

const session = (over: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id: 'ts-1', provider: 'claude', cwd: '/repo', model: 'claude-opus-5-5', reasoning: 'high', permission: 'safe', context1m: false, nativeId: null, ...over }) as SessionMeta

async function start(over: Partial<SessionMeta> = {}) {
  vi.mocked(query).mockImplementation(({ prompt }) => (async function* () {
    if (typeof prompt !== 'string') for await (const _message of prompt) { /* No CLI output. */ }
  })() as ReturnType<typeof query>)
  const handle = await claudeDriver.start({ session: session(over), emit: () => {}, setNativeId: () => {}, requestApproval: async () => false })
  handles.push(handle)
  return { handle, options: vi.mocked(query).mock.calls.at(-1)![0].options! }
}

/** Each tool's `anthropic/alwaysLoad` as a client lists the server. */
async function loads(server: McpSdkServerConfigWithInstance): Promise<Record<string, unknown>> {
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1' })
  await server.instance.connect(a)
  await client.connect(b)
  const { tools } = await client.listTools()
  await client.close()
  return Object.fromEntries(tools.map((t) => [t.name, t._meta?.['anthropic/alwaysLoad']]))
}

it('every claude spawn turns tool search on', async () => {
  const { options } = await start()
  expect(options.env?.ENABLE_TOOL_SEARCH).toBe('true')
  const { options: orchestrator } = await start({ id: 'ts-2', agentType: 'orchestrator' })
  expect(orchestrator.env?.ENABLE_TOOL_SEARCH).toBe('true')
})

it('no claude spawn waits more than 3 s for an MCP server, whatever the host itself was started with', async () => {
  vi.stubEnv('CLAUDE_CODE_MCP_STARTUP_WAIT_MS', '30000')
  setSeatCheck((id) => id === 'ts-seat')
  sisterHooks.current = {
    masterOf: (id) => (id === 'ts-sister' ? 'ts-master' : null),
    server: () => ({ type: 'sdk', name: 'sister', instance: {} }) as unknown as McpSdkServerConfigWithInstance,
    prompt: () => 'HER PROMPT'
  }
  const kinds: Partial<SessionMeta>[] = [{ id: 'ts-chat' }, { id: 'ts-orch', agentType: 'orchestrator' }, { id: 'ts-job', scope: 'work' }, { id: 'ts-seat', agentType: 'reviewer' }, { id: 'ts-sister' }]
  for (const kind of kinds) {
    const { options } = await start(kind)
    expect([kind.id, options.env?.CLAUDE_CODE_MCP_STARTUP_WAIT_MS]).toEqual([kind.id, '3000'])
    // The seat's and the sister's fences ran, so theirs is the env those leave.
    if (kind.id === 'ts-seat') expect(Object.keys(options.mcpServers!)).toEqual(['app'])
    if (kind.id === 'ts-sister') expect(Object.keys(options.mcpServers!)).toEqual(['sister'])
  }
})

it('a job\'s thread handed a server that was down at its last word waits 1.5 s, and its word is asked again at the turn\'s end', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ts-own-'))
  writeFileSync(join(dir, 'claude.json'), JSON.stringify({ mcpServers: { docs: { type: 'http', url: 'https://docs.example/mcp' }, tracker: { type: 'http', url: 'https://tracker.example/mcp' } } }))
  configureUserServers(new UserServerRules({ claudeJson: () => join(dir, 'claude.json'), codexToml: () => join(dir, 'none.toml'), getSetting: () => null, setSetting: () => {}, headless: true, workspaces: () => [], workspaceOf: () => null }))
  const job = { id: 'ws-job', name: 'Job', kind: 'work' } as unknown as WorkspaceMeta
  configureOpenServers({ jobOf: () => job, settings: () => ({}), settingsNow: async () => ({}), workspacesOf: () => ['ws-job'], lifeosAddress: () => 'https://life.example', lifeosKeys: () => [] })
  try {
    const wait = async (id: string) => (await start({ id, scope: 'work' })).options.env?.CLAUDE_CODE_MCP_STARTUP_WAIT_MS
    // Nothing known yet, then all up.
    expect(await wait('ts-own-1')).toBe('3000')
    noteOwnServers('claude', [{ name: 'docs', status: 'connected' }, { name: 'tracker', status: 'connected' }])
    expect(await wait('ts-own-2')).toBe('3000')
    // The CLI's word at the end of a turn whose init came before the server had settled.
    vi.mocked(query).mockImplementationOnce(() => Object.assign((async function* () {
      yield { type: 'result', subtype: 'success', total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 } }
    })(), { mcpServerStatus: async () => [{ name: 'docs', status: 'needs-auth' }, { name: 'tracker', status: 'connected' }] }) as unknown as ReturnType<typeof query>)
    handles.push(await claudeDriver.start({ session: session({ id: 'ts-own-3', scope: 'work' }), emit: () => {}, setNativeId: () => {}, requestApproval: async () => false }))
    await vi.waitFor(() => expect(ownServerRows(job)[0]).toMatchObject({ name: 'docs', signIn: 'all' }))
    expect(await wait('ts-own-4')).toBe('1500')
    noteOwnServers('claude', [{ name: 'docs', status: 'failed' }])
    expect(await wait('ts-own-5')).toBe('1500')
    noteOwnServers('claude', [{ name: 'docs', status: 'connected' }])
    expect(await wait('ts-own-6')).toBe('3000')
  } finally {
    configureOpenServers(null)
    configureUserServers(null)
    rmSync(dir, { recursive: true, force: true })
  }
})

it("the app's own tools are always loaded; the add-on management and skill tools are deferred", async () => {
  const { options } = await start()
  const app = await loads(options.mcpServers!.app as McpSdkServerConfigWithInstance)
  expect(app.app_list_threads).toBe(true)
  expect(app.merge_branch).toBe(true)
  expect(app.addon_list).toBe(false)
  expect(app.addon_add).toBe(false)
  expect(app.addon_remove).toBe(false)
  expect(app.skill_list).toBe(false)
  expect(app.skill_write).toBe(false)
  expect(app.skill_remove).toBe(false)
})

it('the orchestrator and Mac servers list every tool always loaded but the two found by search', async () => {
  // answer_agent and list_hosts are rarely asked, so search finds them (04e138277, docs/agents/prompt-overhead.md).
  const searched = ['answer_agent', 'list_hosts']
  for (const server of [orchestratorMcp(session({ agentType: 'orchestrator' })), macToolsMcp(session(), '/Users/me')]) {
    const all = await loads(server)
    expect(Object.keys(all).length).toBeGreaterThan(0)
    for (const [name, always] of Object.entries(all)) expect([name, always]).toEqual([name, !searched.includes(name)])
  }
})

it('the thread\'s add-on tools attach to its app server and are released when the handle ends', async () => {
  const attached: string[] = []
  const released: string[] = []
  setAppAddons({
    exposure: {
      attach: (s) => {
        attached.push(s.id)
        return () => released.push(s.id)
      }
    },
    list: () => '[]',
    add: async () => 'ok',
    remove: async () => 'ok',
    signIn: async () => 'ok',
    key: async () => 'ok',
    edit: async () => 'ok',
    hasAddons: () => false
  })
  const { handle } = await start({ id: 'ts-attach' })
  expect(attached).toEqual(['ts-attach'])
  expect(released).toEqual([])
  await handle.dispose()
  expect(released).toEqual(['ts-attach'])
})
