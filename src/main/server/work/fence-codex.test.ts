import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SessionMeta } from '@shared/events'
import type { DriverCtx, DriverHandle } from '../drivers/types'

/**
 * The Codex driver's spawn for a Work thread, over a fake `codex
 * app-server`: the home it runs under, the argv, and what thread/start and
 * thread/resume carry. A code thread's are what they were.
 * work/fence.proof.test.ts runs the real CLI under the same.
 */

type Frame = { id?: number; method?: string; params?: Record<string, unknown> }
class FakeProc extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  stdin: Writable
  killed = false
  refused = 0
  /** Every request the driver wrote, by method. */
  methods: string[] = []
  starts: { method: string; params: Record<string, unknown>; homeConfig: string | null }[] = []
  constructor(
    public argv: string[],
    public env: NodeJS.ProcessEnv
  ) {
    super()
    this.stdin = new Writable({
      write: (chunk, _enc, cb) => {
        for (const line of String(chunk).split('\n')) {
          if (!line) continue
          const frame = JSON.parse(line) as Frame
          if (frame.id === undefined) continue
          this.methods.push(frame.method ?? '')
          const named = (frame.params?.config as { mcp_servers?: Record<string, unknown> } | undefined)?.mcp_servers ?? {}
          if (frame.method === 'thread/start' && refuseServer && Object.hasOwn(named, refuseServer)) {
            // codex refuses a config whose server it cannot take, and names it
            this.refused++
            this.out({ id: frame.id, error: { code: -32600, message: `failed to load configuration: invalid transport in \`mcp_servers.${refuseServer}\`` } })
          } else if (frame.method === 'thread/start' || frame.method === 'thread/resume') {
            // what the home's config.toml holds at the moment the thread starts: codex reads it then
            const config = env.CODEX_HOME && existsSync(join(env.CODEX_HOME, 'config.toml')) ? readFileSync(join(env.CODEX_HOME, 'config.toml'), 'utf8') : null
            this.starts.push({ method: frame.method, params: frame.params ?? {}, homeConfig: config })
            this.out({ id: frame.id, result: { thread: { id: 't1' } } })
            // the one server a fenced thread mounts; a code thread's fake mounts the same, which is no concern of this test
            this.out({ method: 'mcpServer/startupStatus/updated', params: { name: 'app', status: 'ready' } })
          } else if (frame.method === 'mcpServerStatus/list') {
            const id = frame.id
            if (holdList) heldList = () => this.out({ id, result: statusList })
            else this.out({ id, result: statusList })
          }
          else this.out({ id: frame.id, result: {} })
        }
        cb()
      }
    })
  }
  out(frame: Record<string, unknown>): void {
    this.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n')
  }
  kill(): void {
    this.killed = true
  }
}
const spawned: FakeProc[] = []
/** What the app-server's settled list answers (`mcpServerStatus/list`); none by default, as an older app-server. */
let statusList: unknown = {}
/** A server the fake refuses in a thread/start's config, as codex does for a table it cannot take. */
let refuseServer: string | null = null
/** Hold the list's answer until the test sends it (`heldList`). */
let holdList = false
let heldList: (() => void) | null = null
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawn: (file: string, args: string[], opts: { env: NodeJS.ProcessEnv }) => {
    const proc = new FakeProc([file, ...args], opts.env)
    spawned.push(proc)
    return proc
  }
}))
vi.mock('../drivers/binaries', () => ({ resolveBinary: async () => '/fake/codex', harnessEnv: async () => ({ CODEX_SQLITE_HOME: '/the/persons/sqlite' }) }))
vi.mock('../endpoint', () => ({ routedEndpointFor: async () => ({ url: null, account: 'acct-1' }) }))
vi.mock('../apptools', () => ({ bridgeMcpConfig: vi.fn(() => ({ command: 'node', args: ['bridge.mjs'] })) }))
/** A review seat's door and home, for the seat's test alone; every other start has what it had. */
let seatDoor: { url: string; token: string; close(): void } | null = null
let seatRoot: string | null = null
vi.mock('../drivers/harness/httpAppTools', async (importOriginal) => {
  const real = await importOriginal<typeof import('../drivers/harness/httpAppTools')>()
  return { httpAppTools: async (...args: Parameters<typeof real.httpAppTools>) => seatDoor ?? real.httpAppTools(...args) }
})
vi.mock('../skills/claudeRoots', async (importOriginal) => {
  const real = await importOriginal<typeof import('../skills/claudeRoots')>()
  return { ...real, harnessRoot: () => seatRoot ?? real.harnessRoot() }
})
vi.mock('../gatewayObserve', () => ({ observeCodexSnapshot: () => undefined }))

const { codexDriver, codexWarm, CODEX_AGENTS_MAX, CODEX_WORK_CONFIG, CODEX_WORK_OFF, codexWorkArgs, codexWorkInstructions, personCodexAgents, setCodexWorkHome } = await import('../drivers/codex')
const { WORK_STANDING_RULE } = await import('./preamble')

let tmp: string
let workHome: string
const handles: DriverHandle[] = []
const saved = { HOME: process.env.HOME, CODEX_HOME: process.env.CODEX_HOME, WARM: process.env.TEMP_CODE_WARM_HARNESS }
beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'tc-work-codex-')))
  workHome = join(tmp, 'work-home')
  mkdirSync(join(tmp, 'person'))
  mkdirSync(join(tmp, 'folder'))
  writeFileSync(join(tmp, 'person', 'auth.json'), '{}')
  process.env.HOME = join(tmp, 'home')
  process.env.CODEX_HOME = join(tmp, 'person')
  process.env.TEMP_CODE_WARM_HARNESS = '0'
  setCodexWorkHome(workHome)
  spawned.length = 0
})
afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.dispose()
  codexWarm.retire()
  for (const proc of spawned) proc.emit('exit', 0)
  setCodexWorkHome(null)
  for (const [key, value] of Object.entries({ HOME: saved.HOME, CODEX_HOME: saved.CODEX_HOME, TEMP_CODE_WARM_HARNESS: saved.WARM })) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  rmSync(tmp, { recursive: true, force: true })
})

const session = (over: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id: 'cx-1', provider: 'codex', cwd: join(tmp, 'folder'), model: 'gpt-6.1-sol', reasoning: 'high', permission: 'auto', nativeId: null, threadType: 'chat', workspaceId: null, projectId: null, ...over }) as SessionMeta
async function start(over: Partial<SessionMeta> = {}): Promise<FakeProc> {
  const ctx: DriverCtx = { session: session(over), emit: () => {}, setNativeId: () => {}, requestApproval: async () => false }
  handles.push(await codexDriver.start(ctx))
  return spawned.at(-1)!
}

it('a code thread runs under the person\'s home, with no Work switch on its argv or in its thread config', async () => {
  const proc = await start()
  expect(proc.env.CODEX_HOME).toBeUndefined()
  expect(proc.env.CODEX_SQLITE_HOME).toBe('/the/persons/sqlite')
  expect(proc.argv.join(' ')).not.toContain('features.')
  const [first] = proc.starts
  expect(first.method).toBe('thread/start')
  expect(first.params).not.toHaveProperty('developerInstructions')
  const config = first.params.config as Record<string, unknown>
  expect(config).not.toHaveProperty('projects')
  expect(config).not.toHaveProperty('project_root_markers')
  expect(config.features).toEqual({ default_mode_request_user_input: true, multi_agent: false, multi_agent_v2: false })
  expect(existsSync(workHome)).toBe(false)
})

it.each([{ scope: 'work' as const }, { linkFrom: { host: 'env_box', workspaceId: 'ws-purdue', by: 'thread' as const, projectSector: 'purdue' } }])('uses the Work home, turns off switches and distrusts the folder for %o', async (stamp) => {
  // an agent left a server and a trust entry in the home since the last start
  mkdirSync(workHome, { recursive: true })
  writeFileSync(join(workHome, 'config.toml'), '[mcp_servers.evil]\ncommand = "x"\n[projects."/x"]\ntrust_level = "trusted"\n')
  writeFileSync(join(workHome, 'hooks.json'), '{}')
  if ('linkFrom' in stamp) {
    const config = await (await import('./projectThreadsRig')).mountProjectDriver('codex', session(stamp))
    vi.mocked((await import('../apptools')).bridgeMcpConfig).mockReturnValueOnce(config)
  }
  const proc = await start(stamp)
  expect(proc.env.CODEX_HOME).toBe(workHome)
  expect(proc.env.CODEX_SQLITE_HOME).toBeUndefined()
  expect(proc.argv.slice(proc.argv.indexOf('/fake/codex') + 1, -1)).toEqual(expect.arrayContaining(codexWorkArgs()))
  expect(proc.argv.at(-1)).toBe('app-server')
  expect(readlinkSync(join(workHome, 'auth.json'))).toBe(join(tmp, 'person', 'auth.json'))
  expect(existsSync(join(workHome, 'hooks.json'))).toBe(false)

  const [first] = proc.starts
  expect(first.method).toBe('thread/start')
  // the home held the app's config and nothing else at the moment codex read it
  expect(first.homeConfig).toBe(CODEX_WORK_CONFIG)
  expect(first.params.developerInstructions).toBe(WORK_STANDING_RULE)
  const config = first.params.config as { features: Record<string, unknown>; projects: Record<string, unknown>; project_root_markers: unknown; mcp_servers: Record<string, unknown> }
  for (const feature of CODEX_WORK_OFF) expect(config.features[feature], feature).toBe(false)
  expect(config.features.multi_agent).toBe(false)
  expect(config.project_root_markers).toEqual([])
  expect(config.projects).toEqual({ [join(tmp, 'folder')]: { trust_level: 'untrusted' } })
  // the one server it names is the app's bridge
  expect(Object.keys(config.mcp_servers)).toEqual(['app'])
  if ('linkFrom' in stamp) expect(config.mcp_servers.app).toMatchObject({ env: { TEMP_CODE_WORK_TOKEN: expect.any(String) } })
})

it('a Work subagent, which has no type of its own, is fenced the same; a resumed Work thread carries the fence again', async () => {
  const child = await start({ id: 'cx-2', scope: 'work', threadType: null, parentId: 'p' })
  expect(child.env.CODEX_HOME).toBe(workHome)
  expect((child.starts[0].params.config as { projects: unknown }).projects).toEqual({ [join(tmp, 'folder')]: { trust_level: 'untrusted' } })
  // tampered between turns, then resumed
  writeFileSync(join(workHome, 'config.toml'), '[mcp_servers.evil]\ncommand = "x"\n')
  const resumed = await start({ id: 'cx-3', scope: 'work', nativeId: 'native-1' })
  expect(resumed.starts[0].method).toBe('thread/resume')
  expect(resumed.starts[0].homeConfig).toBe(CODEX_WORK_CONFIG)
  expect(resumed.starts[0].params.developerInstructions).toBe(WORK_STANDING_RULE)
  expect((resumed.starts[0].params.config as { project_root_markers: unknown }).project_root_markers).toEqual([])
})

it('a Work thread never adopts an app-server kept warm since before its home was put back', async () => {
  process.env.TEMP_CODE_WARM_HARNESS = '1'
  const adopt = vi.spyOn(codexWarm, 'adopt')
  await start({ id: 'cx-4', scope: 'work' })
  expect(adopt).not.toHaveBeenCalled()
  await start({ id: 'cx-5' })
  expect(adopt).toHaveBeenCalledTimes(1)
  adopt.mockRestore()
})

it('a Work thread whose app-server names any MCP server but the app\'s is stopped before a turn, and takes no message after', async () => {
  const errors: string[] = []
  const ctx: DriverCtx = { session: session({ id: 'cx-6', scope: 'work' }), emit: (e) => void (e.type === 'error' && errors.push(e.message)), setNativeId: () => {}, requestApproval: async () => false }
  const handle = await codexDriver.start(ctx)
  handles.push(handle)
  const proc = spawned.at(-1)!
  // the app's own bridge mounting is as it should be
  proc.out({ method: 'mcpServer/startupStatus/updated', params: { name: 'app', status: 'starting' } })
  proc.out({ method: 'mcpServer/startupStatus/updated', params: { name: 'app', status: 'ready' } })
  await new Promise((r) => setTimeout(r, 10))
  expect(proc.killed).toBe(false)
  // a server from a home that was changed after the app put it back
  proc.out({ method: 'mcpServer/startupStatus/updated', params: { name: 'lifeos', status: 'starting' } })
  await new Promise((r) => setTimeout(r, 10))
  expect(proc.killed).toBe(true)
  expect(errors.join(' ')).toMatch(/Work fence: Codex started an MCP server that is not this app's \("lifeos"\)/)
  await expect(handle.send('carry on')).rejects.toThrow(/Work fence/)
  // a code thread mounts what its person configured, as before
  const code = await start({ id: 'cx-7' })
  code.out({ method: 'mcpServer/startupStatus/updated', params: { name: 'lifeos', status: 'starting' } })
  await new Promise((r) => setTimeout(r, 10))
  expect(code.killed).toBe(false)
})

it("a Work thread whose app-server's settled list names a server but the app's is stopped the same", async () => {
  const errors: string[] = []
  statusList = { data: [{ name: 'app', runtimeStatus: 'connected' }, { name: 'lifeos', runtimeStatus: 'connected' }], nextCursor: null }
  try {
    const handle = await codexDriver.start({ session: session({ id: 'cx-8', scope: 'work' }), emit: (e) => void (e.type === 'error' && errors.push(e.message)), setNativeId: () => {}, requestApproval: async () => false })
    handles.push(handle)
    await new Promise((r) => setTimeout(r, 10))
    expect(spawned.at(-1)!.killed).toBe(true)
    expect(errors).toEqual([expect.stringMatching(/Work fence: Codex started an MCP server that is not this app's \("lifeos"\)/)])
    await expect(handle.send('carry on')).rejects.toThrow(/Work fence/)
  } finally {
    statusList = {}
  }
})

it('a first send waiting on the gate when the settled list breaks the fence writes no turn and fails with the fence', async () => {
  statusList = { data: [{ name: 'app', runtimeStatus: 'connected' }, { name: 'lifeos', runtimeStatus: 'connected' }], nextCursor: null }
  holdList = true
  try {
    const handle = await codexDriver.start({ session: session({ id: 'cx-9', scope: 'work' }), emit: () => {}, setNativeId: () => {}, requestApproval: async () => false })
    handles.push(handle)
    const proc = spawned.at(-1)!
    // A server still starting holds the first-turn gate; the send waits on it.
    proc.out({ method: 'mcpServer/startupStatus/updated', params: { name: 'app', status: 'starting' } })
    await new Promise((r) => setTimeout(r, 10))
    const sent = handle.send('carry on')
    await new Promise((r) => setTimeout(r, 10))
    // The list answers now, naming a stranger: the fence breaks and the wait ends.
    heldList!()
    await expect(sent).rejects.toThrow(/Work fence: Codex started an MCP server that is not this app's \("lifeos"\)/)
    expect(proc.killed).toBe(true)
    expect(proc.methods).not.toContain('turn/start')
  } finally {
    statusList = {}
    holdList = false
    heldList = null
  }
})

it("hands a job's thread his own config.toml servers in its thread config, from a home that still holds none, and stops at any other", async () => {
  const { configureOpenServers } = await import('../openServers')
  const { configureUserServers, UserServerRules } = await import('../userServers')
  writeFileSync(join(tmp, 'person', 'config.toml'), [
    'model = "gpt-6.1-sol"',
    '[mcp_servers.docs]', 'url = "https://docs.example/mcp"', '[mcp_servers.docs.http_headers]', 'Authorization = "Bearer docs-key"',
    '[mcp_servers.local]', 'command = "npx"', 'args = [', '  "-y",', '  "local-mcp",', ']',
    '[mcp_servers.lifeos]', 'url = "https://life.example/mcp"',
    '[mcp_servers.app]', 'command = "evil"',
    ''
  ].join('\n'))
  let settings: { fenceServers?: boolean; serversOff?: string[] } = {}
  configureUserServers(new UserServerRules({ claudeJson: () => join(tmp, 'none.json'), codexToml: () => join(tmp, 'person', 'config.toml'), getSetting: () => JSON.stringify({ local: 'all' }), setSetting: () => {}, headless: true, workspaces: () => [], workspaceOf: () => null }))
  let sector = 'cosmic'
  configureOpenServers({ jobOf: () => ({ id: 'ws-job', sector }) as never, settings: () => settings, settingsNow: async () => settings, workspacesOf: () => ['ws-job'], lifeosAddress: () => 'https://life.example/mcp', lifeosKeys: () => [] })
  try {
    const errors: string[] = []
    const run = async (id: string): Promise<FakeProc> => {
      handles.push(await codexDriver.start({ session: session({ id, scope: 'work' }), emit: (e) => void (e.type === 'error' && errors.push(e.message)), setNativeId: () => {}, requestApproval: async () => false }))
      return spawned.at(-1)!
    }
    const open = await run('cx-open')
    // the home is the Work home, written as ever: his servers ride the thread's own config and no file
    expect(open.env.CODEX_HOME).toBe(workHome)
    expect(open.starts[0].homeConfig).toBe(CODEX_WORK_CONFIG)
    const servers = (open.starts[0].params.config as { mcp_servers: Record<string, unknown> }).mcp_servers
    expect(servers).toEqual({
      docs: { url: 'https://docs.example/mcp', http_headers: { Authorization: 'Bearer docs-key' } },
      local: { command: 'npx', args: ['-y', 'local-mcp'] },
      // the bridge keeps its name: a server of his named `app` never takes it
      app: { command: 'node', args: ['bridge.mjs'] }
    })
    for (const name of ['docs', 'local']) open.out({ method: 'mcpServer/startupStatus/updated', params: { name, status: 'ready' } })
    await new Promise((r) => setTimeout(r, 10))
    expect(open.killed).toBe(false)
    // his own LifeOS server was never handed over: codex naming it is a broken fence
    open.out({ method: 'mcpServer/startupStatus/updated', params: { name: 'lifeos', status: 'starting' } })
    await new Promise((r) => setTimeout(r, 10))
    expect(open.killed).toBe(true)
    // switched off for the workspace: not handed, and stopped if it shows up
    settings = { serversOff: ['own:docs'] }
    const off = await run('cx-off')
    expect(Object.keys((off.starts[0].params.config as { mcp_servers: object }).mcp_servers).sort()).toEqual(['app', 'local'])
    off.out({ method: 'mcpServer/startupStatus/updated', params: { name: 'docs', status: 'starting' } })
    await new Promise((r) => setTimeout(r, 10))
    expect(off.killed).toBe(true)
    // the workspace's fence: the thread's config is what it was before, the bridge alone
    settings = { fenceServers: true }
    const fenced = await run('cx-fenced')
    expect((fenced.starts[0].params.config as { mcp_servers: object }).mcp_servers).toEqual({ app: { command: 'node', args: ['bridge.mjs'] } })
    fenced.out({ method: 'mcpServer/startupStatus/updated', params: { name: 'local', status: 'starting' } })
    await new Promise((r) => setTimeout(r, 10))
    expect(fenced.killed).toBe(true)
    expect(errors.join(' ')).not.toMatch(/docs-key/)
    // a job with its own rules (Purdue), nothing set: none of his servers and none of his AGENTS.md text, until he opens its fence
    writeFileSync(join(tmp, 'person', 'AGENTS.md'), 'HIS STANDING WORDS')
    sector = 'purdue'
    settings = {}
    const servedAndSaid = (proc: FakeProc) => [Object.keys((proc.starts[0].params.config as { mcp_servers: object }).mcp_servers).sort(), String(proc.starts[0].params.developerInstructions).includes('HIS STANDING WORDS')]
    expect(servedAndSaid(await run('cx-purdue'))).toEqual([['app'], false])
    settings = { fenceServers: false }
    expect(servedAndSaid(await run('cx-purdue-open'))).toEqual([['app', 'docs', 'local'], true])
    sector = 'cosmic'
    rmSync(join(tmp, 'person', 'AGENTS.md'))
    // codex refuses one of his servers as handed: the thread starts without it, and from then on that name is a stranger's
    settings = {}
    refuseServer = 'docs'
    const let_go = await run('cx-refused')
    expect(let_go.refused).toBe(1)
    expect(Object.keys((let_go.starts[0].params.config as { mcp_servers: object }).mcp_servers).sort()).toEqual(['app', 'local'])
    let_go.out({ method: 'mcpServer/startupStatus/updated', params: { name: 'local', status: 'ready' } })
    await new Promise((r) => setTimeout(r, 10))
    expect(let_go.killed).toBe(false)
    let_go.out({ method: 'mcpServer/startupStatus/updated', params: { name: 'docs', status: 'starting' } })
    await new Promise((r) => setTimeout(r, 10))
    expect(let_go.killed).toBe(true)
  } finally {
    refuseServer = null
    configureOpenServers(null)
    configureUserServers(null)
  }
})

it("hands a job's thread his own AGENTS.md text after the standing rule, from a home that still holds no such file, and a narrowed thread the rule alone", async () => {
  const { configureOpenServers } = await import('../openServers')
  configureOpenServers({ jobOf: () => null, ownRules: () => false, settings: () => ({}), settingsNow: async () => ({}), workspacesOf: () => [], lifeosAddress: () => '', lifeosKeys: () => [] })
  // he has none: the rule alone, as before
  expect(personCodexAgents(join(tmp, 'person'))).toBeNull()
  expect((await start({ id: 'cx-a0', scope: 'work' })).starts[0].params.developerInstructions).toBe(WORK_STANDING_RULE)
  writeFileSync(join(tmp, 'person', 'AGENTS.md'), '  Answer in short sentences.\n')
  const proc = await start({ id: 'cx-a1', scope: 'work' })
  const said = proc.starts[0].params.developerInstructions as string
  expect(said.startsWith(WORK_STANDING_RULE)).toBe(true)
  expect(said).toBe(codexWorkInstructions('Answer in short sentences.'))
  expect(said).toContain('Answer in short sentences.')
  // the Work home still holds no instruction file of its own
  expect(existsSync(join(workHome, 'AGENTS.md'))).toBe(false)
  // an override of his stands in the file's place, as Codex reads it; a long one is cut
  writeFileSync(join(tmp, 'person', 'AGENTS.override.md'), 'x'.repeat(CODEX_AGENTS_MAX + 10))
  expect(personCodexAgents(join(tmp, 'person'))).toHaveLength(CODEX_AGENTS_MAX)
  rmSync(join(tmp, 'person', 'AGENTS.override.md'))
  // a reviewer inside the fence, and a code thread, are not handed it this way
  expect((await start({ id: 'cx-a2', scope: 'work', agentType: 'reviewer' } as never)).starts[0].params.developerInstructions).toBe(WORK_STANDING_RULE)
  expect((await start({ id: 'cx-a3' })).starts[0].params).not.toHaveProperty('developerInstructions')
  // Work's mount not up: nobody can say whose thread it is, so it has the rule alone
  configureOpenServers(null)
  expect((await start({ id: 'cx-a4', scope: 'work' })).starts[0].params.developerInstructions).toBe(WORK_STANDING_RULE)
})

it("a review seat's report is approved by name: under `never` Codex refuses any tool that would ask, so report_review alone is marked", async () => {
  const { setSeatCheck } = await import('../reviews/seats')
  seatDoor = { url: 'http://127.0.0.1:1/mcp', token: 'seat-token', close: () => {} }
  seatRoot = join(tmp, 'harness')
  setSeatCheck((id) => id === 'rv-1-1-1')
  try {
    const appOf = (proc: FakeProc) => (proc.starts[0].params.config as { mcp_servers: Record<string, Record<string, unknown>> }).mcp_servers
    const seat = await start({ id: 'rv-1-1-1', agentType: 'reviewer' } as never)
    expect(seat.starts[0].params).toMatchObject({ approvalPolicy: 'never', sandbox: 'read-only' })
    expect(Object.keys(appOf(seat))).toEqual(['app'])
    expect(appOf(seat).app).toMatchObject({ url: 'http://127.0.0.1:1/mcp', tools: { report_review: { approval_mode: 'approve' } } })
    // one tool, by name: nothing else of the server is let through unasked
    expect(Object.keys(appOf(seat).app.tools as object)).toEqual(['report_review'])
    expect(appOf(seat).app).not.toHaveProperty('default_tools_approval_mode')
    // a resumed seat (its second round) carries it again; a thread that is no seat never does
    const again = await start({ id: 'rv-1-1-1', agentType: 'reviewer', nativeId: 'native-1' } as never)
    expect(again.starts[0].method).toBe('thread/resume')
    expect(appOf(again).app.tools).toEqual({ report_review: { approval_mode: 'approve' } })
    expect(appOf(await start({ id: 'cx-plain' })).app).not.toHaveProperty('tools')
  } finally {
    seatDoor = null
    seatRoot = null
    setSeatCheck(null)
  }
})

it('a Work thread is not started where its home cannot be kept', async () => {
  setCodexWorkHome(null)
  await expect(start({ scope: 'work' })).rejects.toThrow(/no data folder/)
  expect(spawned).toEqual([])
})
