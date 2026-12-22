import { createServer, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkspaceMeta } from '@shared/domain'
import type { AddonRow } from '@shared/contract-addons'
import type { SessionMeta } from '@shared/events'
import type { ApprovalRequest } from '../types'

vi.mock('../binaries', () => ({ harnessEnv: async () => ({ PATH: process.env.PATH, HIS_KEY: 'k-env', EMPTY: '' }) }))
/** What a pillar denies the thread: any at all and it is a narrowed one (a mail chat). */
const narrowed = { denied: [] as string[] }
vi.mock('../../work/narrowing', async (actual) => ({ ...(await actual<Record<string, unknown>>()), harnessDeniedOf: () => narrowed.denied }))
const { declaredUpTo, launchOf, museSettingsServers, startOwnServers } = await import('./ownServers')
const { appMcpHttpState } = await import('../../appMcpHttp')
const { configureOpenServers, serverSettingsChanged } = await import('../../openServers')
const { configureOwnSignIn, relayWaits, signInCame, startedUnsigned } = await import('../../addons/ownSignIn')
const { configureAddonScope } = await import('../../addons/scope')
const { configureUserServers, UserServerRules } = await import('../../userServers')
type OwnServers = Awaited<ReturnType<typeof startOwnServers>>
type Settings = { fenceServers?: boolean; serversOff?: string[]; holdOwnSends?: boolean }

/**
 * His own servers in a Muse Code or Antigravity thread (ownServers.ts), over the app's real endpoint and two stand-in
 * servers: one at an address, one a local program. The real programs are in scripts/e2e-own-servers.ts.
 */

interface Heard {
  method: string
  headers: Record<string, unknown>
  params?: { name?: string; arguments?: unknown }
}
let dir: string
let web: Server
let url: string
let heard: Heard[]
/** What the stand-in does with the next request, before its usual answer. */
let first: ((m: { id?: unknown; method: string }) => { status: number; headers?: Record<string, string> } | null) | null
let stream: boolean
let drop: boolean
const open: OwnServers[] = []

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'own-servers-'))
  heard = []
  first = null
  stream = false
  drop = false
  narrowed.denied = []
  web = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c)).on('end', () => {
      const m = JSON.parse(body) as { id?: unknown; method: string; params?: Heard['params'] }
      heard.push({ method: m.method, headers: req.headers, params: m.params })
      if (drop) return void req.socket.destroy()
      const odd = first?.(m)
      if (odd) return void res.writeHead(odd.status, odd.headers).end()
      if (m.id === undefined) return void res.writeHead(202).end()
      const result = m.method === 'initialize' ? { protocolVersion: '2025-06-18' } : m.method === 'tools/list' ? { tools: [{ name: 'send_note' }] } : { content: [{ type: 'text', text: 'x'.repeat(100) }] }
      const answer = JSON.stringify({ jsonrpc: '2.0', id: m.id, result })
      const session = m.method === 'initialize' ? { 'mcp-session-id': `s${heard.filter((h) => h.method === 'initialize').length}` } : {}
      if (stream) res.writeHead(200, { 'content-type': 'text/event-stream', ...session }).end(`: hello\n\nid: 1\ndata: \n\nevent: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\ndata: ${answer}\n\n`)
      else res.writeHead(200, { 'content-type': 'application/json', ...session }).end(answer)
    })
  }).listen(0, '127.0.0.1')
  await new Promise((r) => web.once('listening', r))
  url = `http://127.0.0.1:${(web.address() as { port: number }).port}/mcp`
})
afterEach(async () => {
  for (const o of open.splice(0)) o.close()
  configureOpenServers(null)
  configureUserServers(null)
  web.closeAllConnections()
  await new Promise((r) => web.close(r))
  rmSync(dir, { recursive: true, force: true })
})

function his(claude: object, codex = '', opts: { headless?: boolean } = {}): void {
  writeFileSync(join(dir, 'claude.json'), JSON.stringify({ mcpServers: claude }))
  writeFileSync(join(dir, 'config.toml'), codex)
  configureUserServers(new UserServerRules({ claudeJson: () => join(dir, 'claude.json'), codexToml: () => join(dir, 'config.toml'), getSetting: () => null, setSetting: () => {}, headless: opts.headless ?? false, workspaces: () => [], workspaceOf: () => null }))
}
const job = { id: 'ws', name: 'Job', kind: 'work' } as unknown as WorkspaceMeta
/** The job's settings, read anew at every ask. */
function ofJob(settings: () => Settings, sector?: string): void {
  configureOpenServers({ jobOf: () => ({ ...job, sector }) as WorkspaceMeta, settings, settingsNow: async () => settings(), workspacesOf: () => ['ws'], lifeosAddress: () => 'https://life.example/mcp', lifeosKeys: () => [] })
}
const session = (over: Partial<SessionMeta> = {}): SessionMeta => ({ id: 't1', cwd: dir, scope: 'code', workspaceId: 'ws', projectId: null, ...over }) as SessionMeta
const never = async (): Promise<boolean> => {
  throw new Error('nobody is asked')
}
async function start(over: Partial<SessionMeta> = {}, ask: (req: ApprovalRequest) => Promise<boolean> = never, opts: Parameters<typeof startOwnServers>[1] = {}): Promise<OwnServers> {
  const own = await startOwnServers({ session: session(over), requestApproval: ask }, opts)
  open.push(own)
  return own
}
let ids = 0
async function say(own: OwnServers, name: string, method: string, params?: object, signal?: AbortSignal): Promise<{ status: number; body: { result?: { content?: { text: string }[]; isError?: boolean; tools?: unknown[] }; error?: { message: string } } }> {
  const entry = own.entries.find((e) => e.name === name)!
  const res = await fetch(entry.url, { method: 'POST', signal, headers: { authorization: `Bearer ${entry.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', ...(method.startsWith('notifications/') ? {} : { id: ++ids }), method, params }) })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : {} }
}
const call = (own: OwnServers, name: string, tool: string, args: object = {}) => say(own, name, 'tools/call', { name: tool, arguments: args })

describe('which of his servers a thread has', () => {
  const notes = () => ({ type: 'http', url, headers: { Authorization: 'Bearer HIS' } })

  it('gives a plain thread what his Claude Code and Codex would load there, and none it cannot pass on', async () => {
    his({ notes: notes(), old: { type: 'sse', url }, 'app': notes(), local: { command: process.execPath, args: [] } }, `[mcp_servers.notes]\nurl = "https://other.example"\n[mcp_servers.only-codex]\nurl = "${url}"\n`)
    expect((await start()).entries.map((e) => e.name)).toEqual(['notes', 'local', 'only-codex'])
    // the program's own names, and a computer that starts no local program by his rule
    his({ notes: notes(), local: { command: process.execPath } }, '', { headless: true })
    expect((await start()).entries.map((e) => e.name)).toEqual(['notes'])
    expect((await start({}, never, { taken: ['notes'] })).entries).toEqual([])
    // a program the folder's .mcp.json names is the project's: his entry is not started over it
    his({ notes: notes(), local: { command: process.execPath } })
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { local: {}, notes: {} } }))
    expect((await start()).entries.map((e) => e.name)).toEqual(['notes'])
  })

  it("gives a job's thread the list and the switches a Claude thread has: off, fenced, narrowed, LifeOS", async () => {
    let settings: Settings = {}
    ofJob(() => settings)
    his({ notes: notes(), lifeos: { type: 'http', url }, other: notes() }, `[mcp_servers.only-codex]\nurl = "${url}"\n`)
    const names = async (over: Partial<SessionMeta> = {}) => (await start({ scope: 'work', ...over })).entries.map((e) => e.name)
    expect(await names()).toEqual(['notes', 'other', 'only-codex'])
    // a code thread a job's thread started is inside the same fence
    expect(await names({ scope: 'code', linkFrom: { host: 'h', workspaceId: 'ws', by: 'thread' } as never })).toEqual(['notes', 'other', 'only-codex'])
    settings = { serversOff: ['own:other'] }
    expect(await names()).toEqual(['notes', 'only-codex'])
    settings = { fenceServers: true }
    expect(await names()).toEqual([])
    settings = {}
    expect(await names({ agentType: 'reviewer' })).toEqual([])
    narrowed.denied = ['Bash']
    expect(await names()).toEqual([])
    expect((await start()).entries).toEqual([])
  })

  it('gives a Purdue thread none until he opens its fence himself', async () => {
    let settings: Settings = {}
    ofJob(() => settings, 'purdue')
    his({ notes: notes() })
    expect((await start({ scope: 'work' })).entries).toEqual([])
    settings = { fenceServers: false }
    expect((await start({ scope: 'work' })).entries.map((e) => e.name)).toEqual(['notes'])
    // fenced again, a thread that still has it is refused at the call
    const { serverSettingsChanged } = await import('../../openServers')
    const own = await start({ scope: 'work' })
    settings = {}
    serverSettingsChanged('ws')
    expect((await call(own, 'notes', 'read_note')).body.result).toMatchObject({ isError: true })
    expect(heard).toEqual([])
  })

  it('opens nothing for a thread with none, and closes what it opened', async () => {
    his({})
    expect((await start()).entries).toEqual([])
    his({ notes: notes() })
    const before = appMcpHttpState().threads
    const own = await start()
    expect(appMcpHttpState().threads).toBe(before + 1)
    const entry = own.entries[0]!
    // a message that is none is answered, and nothing in the host is left hanging
    expect((await fetch(entry.url, { method: 'POST', headers: { authorization: `Bearer ${entry.token}` }, body: 'null' })).status).toBe(202)
    expect(JSON.stringify(own.entries)).not.toContain('HIS')
    own.close()
    expect(appMcpHttpState().threads).toBe(before)
    await expect(fetch(entry.url, { method: 'POST', headers: { authorization: `Bearer ${entry.token}` }, body: '{}' }).then((r) => r.status)).rejects.toThrow()
  })
})

describe('an entry as his app would read it', () => {
  it('fills in variables, headers and Codex keys, and leaves out what it cannot carry whole', () => {
    const env = { HIS_KEY: 'k', EMPTY: '' }
    expect(launchOf('claude', { type: 'http', url: 'https://${HOST:-a.example}/mcp', headers: { 'X-Key': '${HIS_KEY}' } }, env)).toEqual({ url: 'https://a.example/mcp', headers: { 'X-Key': 'k' } })
    expect(launchOf('claude', { type: 'http', url: 'https://a.example', headers: { 'X-Key': '${GONE}' } }, env)).toBeNull()
    expect(launchOf('claude', { command: 'npx', args: ['-y', 'x'], env: { K: '${HIS_KEY}' } }, env)).toEqual({ command: 'npx', args: ['-y', 'x'], env: { K: 'k' } })
    expect(launchOf('codex', { url: 'https://a.example', bearer_token_env_var: 'HIS_KEY', http_headers: { A: '1' }, env_http_headers: { B: 'HIS_KEY' } }, env)).toEqual({ url: 'https://a.example', headers: { A: '1', B: 'k', Authorization: 'Bearer k' } })
    expect(launchOf('codex', { url: 'https://a.example', bearer_token_env_var: 'EMPTY' }, env)).toBeNull()
    // Codex reads its file as it stands
    expect(launchOf('codex', { command: 'x', args: ['${HIS_KEY}'], env_vars: ['HIS_KEY', 'GONE'], cwd: '/w' }, env)).toEqual({ command: 'x', args: ['${HIS_KEY}'], env: { HIS_KEY: 'k' }, cwd: '/w' })
    for (const config of [{ type: 'sse', url: 'https://a.example' }, { type: 'http', url: 'https://a.example', headersHelper: './h' }, { type: 'http', url: 'file:///etc/passwd' }, { command: 'x', args: [1] }, {}]) expect(launchOf('claude', config, env)).toBeNull()
    expect(launchOf('codex', { url: 'https://a.example', enabled_tools: ['a'] }, env)).toBeNull()
  })

  it('reads the names Muse Code has by itself', () => {
    const inner = join(dir, 'repo/a/b')
    mkdirSync(inner, { recursive: true })
    mkdirSync(join(dir, 'repo/.git'))
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { above: {} } }))
    writeFileSync(join(dir, 'repo/.mcp.json'), JSON.stringify({ mcpServers: { root: {} } }))
    writeFileSync(join(inner, '.mcp.json'), JSON.stringify({ mcpServers: { here: {} } }))
    expect(declaredUpTo(inner)).toEqual(['here', 'root'])
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ mcpServers: { mine: {} } }))
    expect(museSettingsServers(join(dir, 'settings.json'))).toEqual(['mine'])
    expect(museSettingsServers(join(dir, 'none.json'))).toEqual([])
  })
})

describe('a server at an address', () => {
  it('is passed each message with his key and its session, whether it answers JSON or an event stream', async () => {
    his({ notes: { type: 'http', url, headers: { Authorization: 'Bearer HIS' } } })
    for (stream of [false, true]) {
      heard = []
      const own = await start()
      await say(own, 'notes', 'initialize', { protocolVersion: '2025-06-18' })
      expect((await say(own, 'notes', 'notifications/initialized')).status).toBe(202)
      expect((await say(own, 'notes', 'tools/list')).body.result?.tools).toEqual([{ name: 'send_note' }])
      expect((await call(own, 'notes', 'send_note', { text: 'hi' })).body.result?.content?.[0]?.text).toBe('x'.repeat(100))
      expect(heard.map((h) => h.method)).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/call'])
      expect(heard.every((h) => h.headers.authorization === 'Bearer HIS')).toBe(true)
      expect(heard.slice(1).every((h) => h.headers['mcp-session-id'] === 's1' && h.headers['mcp-protocol-version'] === '2025-06-18')).toBe(true)
      expect(heard.at(-1)?.params).toEqual({ name: 'send_note', arguments: { text: 'hi' } })
    }
  })

  it('opens one new session when the server forgot it, and says plainly what went wrong', async () => {
    his({ notes: { type: 'http', url, headers: { 'X-Key': 'HIS' } } })
    const own = await start()
    await say(own, 'notes', 'initialize', {})
    let gone = true
    first = (m) => (m.method === 'tools/call' && gone ? ((gone = false), { status: 404 }) : null)
    expect((await call(own, 'notes', 'read_note')).body.result?.isError).toBeUndefined()
    expect(heard.map((h) => h.method)).toEqual(['initialize', 'tools/call', 'initialize', 'notifications/initialized', 'tools/call'])
    // one that answers 404 to everything but its opening is asked again once, not for ever
    heard = []
    first = (m) => (m.method === 'initialize' ? null : { status: 404 })
    expect((await call(own, 'notes', 'read_note')).body.result).toMatchObject({ isError: true, content: [{ text: 'the server answered 404' }] })
    expect(heard.length).toBeLessThan(5)
    first = () => ({ status: 401 })
    expect((await call(own, 'notes', 'read_note')).body.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('waits for his sign-in') }] })
    // a key of his own that the server refuses is no sign-in to make
    his({ notes: { type: 'http', url, headers: { authorization: 'Bearer HIS' } } })
    expect((await say(await start(), 'notes', 'tools/list')).body.error?.message).toBe('the server refused the key his entry for it holds')
    // his headers never follow a redirect to another place
    const before = heard.length
    first = () => ({ status: 307, headers: { location: `${url}?elsewhere` } })
    expect((await say(own, 'notes', 'tools/list')).body.error?.message).toBe('the server could not be reached')
    expect(heard).toHaveLength(before + 1)
  })

  it('opens one new session for calls that find the old one forgotten together, and a second opening starts clean', async () => {
    his({ notes: { type: 'http', url } })
    const own = await start()
    await say(own, 'notes', 'initialize', { capabilities: { roots: {}, sampling: {} } })
    await say(own, 'notes', 'initialize', {})
    expect(heard[1]!.headers['mcp-session-id']).toBeUndefined()
    // what the program offers a server is not offered on: nothing a server asks is carried back
    expect(heard[0]!.params).toEqual({ capabilities: {} })
    let live = 's2'
    first = (m) => (m.method === 'initialize' ? ((live = 's3'), null) : heard.at(-1)!.headers['mcp-session-id'] === live && live === 's3' ? null : { status: 404 })
    const all = await Promise.all([1, 2, 3].map(() => call(own, 'notes', 'read_note')))
    expect(all.map((a) => a.body.result?.isError)).toEqual([undefined, undefined, undefined])
    expect(heard.filter((h) => h.method === 'initialize')).toHaveLength(3)
  })

  it('tries again with the next message when a new session could not be opened', async () => {
    his({ notes: { type: 'http', url } })
    const own = await start()
    await say(own, 'notes', 'initialize', {})
    let up = false
    first = (m) => (m.method === 'initialize' ? (up ? null : { status: 503 }) : heard.at(-1)!.headers['mcp-session-id'] === 's1' ? { status: 404 } : null)
    expect((await call(own, 'notes', 'read_note')).body.result).toMatchObject({ isError: true, content: [{ text: 'the server answered 503' }] })
    up = true
    expect((await call(own, 'notes', 'read_note')).body.result?.isError).toBeUndefined()
  })

  it('says a call whose answer was lost may have run, and one that never got there did not', async () => {
    const shut = createServer().listen(0, '127.0.0.1')
    await new Promise((r) => shut.once('listening', r))
    const { port } = shut.address() as { port: number }
    await new Promise((r) => shut.close(r))
    his({ notes: { type: 'http', url }, nobody: { type: 'http', url: `http://127.0.0.1:${port}/mcp` } })
    const own = await start()
    drop = true
    expect((await call(own, 'notes', 'send_note')).body.result?.content?.[0]?.text).toBe('the answer was lost; the call may have run')
    expect((await call(own, 'nobody', 'send_note')).body.result?.content?.[0]?.text).toBe('the server could not be reached')
  })

  it("sends one content type when his entry names one too", async () => {
    his({ notes: { type: 'http', url, headers: { 'Content-Type': 'text/plain', Accept: 'text/plain', 'X-Key': 'HIS' } } })
    await say(await start(), 'notes', 'tools/list')
    expect(heard[0]!.headers).toMatchObject({ 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-key': 'HIS' })
  })

  it("cuts a long answer where the program asks for that", async () => {
    his({ notes: { type: 'http', url } })
    const own = await start({}, never, { maxResultBytes: 40 })
    expect((await call(own, 'notes', 'read_note')).body.result?.content?.[0]?.text).toMatch(/^x{40}\n\n\[Cut at/)
  })
})

describe('a server that wants a browser sign-in', () => {
  const LINE = /^notes waits for his sign-in, so it has no tools in this thread\. .*Settings → Add-ons/
  type Grant = { access?: string; refresh?: string }
  /** The add-ons on this computer, each with the sign-in Docket holds for it; the stand-in takes `good` alone. */
  let grants: Record<string, Grant>
  let rows: AddonRow[]
  let good: string
  let renews: () => void
  let refreshed: number
  let verdicts: Record<string, 'run' | 'hold' | 'refuse'>
  const addon = (id: string, name: string, over: Partial<AddonRow> = {}): AddonRow => ({ id, name, workspaceId: null, enabled: true, spec: { transport: 'http', url, headers: [], auth: 'oauth' }, ...over }) as AddonRow
  const listed = async (own: OwnServers): Promise<{ name: string; description?: string }[]> => {
    await say(own, 'notes', 'initialize', { protocolVersion: '2025-06-18' })
    return (await say(own, 'notes', 'tools/list')).body.result?.tools as never
  }
  const sentAs = (): unknown[] => [...new Set(heard.map((h) => h.headers.authorization))]

  beforeEach(() => {
    grants = {}
    rows = [addon('ad_notes', 'notes')]
    good = 'one'
    refreshed = 0
    renews = () => {}
    verdicts = {}
    his({ notes: { type: 'http', url } })
    first = () => (heard.at(-1)!.headers.authorization === `Bearer ${good}` ? null : { status: 401 })
    configureOwnSignIn({
      store: { list: () => rows, status: () => ({}), tools: () => null },
      sessions: { get: () => null, getProject: () => null },
      read: (addonId) => (grants[addonId] ? { v: 1, mintedBy: 'app', addonId, fields: {}, oauth: { clientId: 'c', redirectPort: 3000, authorizationUrl: url, tokenUrl: url, accessToken: grants[addonId].access } } : null),
      refresh: async () => void (refreshed++, renews()),
      reask: async () => {},
      verdict: async (_id, tool) => ({ verdict: verdicts[tool] ?? 'run' })
    })
  })
  afterEach(() => configureOwnSignIn(null))

  it('is sent the one Docket holds for its address, and none that belongs to another place', async () => {
    grants.ad_notes = { access: 'one' }
    const own = await start()
    expect((await listed(own)).map((t) => t.name)).toEqual(['send_note'])
    expect((await call(own, 'notes', 'read_note')).body.result?.isError).toBeUndefined()
    expect(sentAs()).toEqual(['Bearer one'])
    expect(JSON.stringify(own.entries)).not.toContain('one"')
    // his own entry's key is his choice: the sign-in never goes over it
    his({ notes: { type: 'http', url, headers: { Authorization: 'Bearer HIS' } } })
    heard = []
    await say(await start(), 'notes', 'tools/list')
    expect(sentAs()).toEqual(['Bearer HIS'])
    // another path of the same host, and another workspace's add-on, lend nothing
    his({ notes: { type: 'http', url } })
    for (const row of [addon('ad_notes', 'notes', { spec: { transport: 'http', url: `${url}/other`, headers: [], auth: 'oauth' } as never }), addon('ad_notes', 'notes', { workspaceId: 'elsewhere' })]) {
      rows = [row]
      heard = []
      expect((await listed(await start()))[0]!.description).toMatch(LINE)
      expect(sentAs()).toEqual([undefined])
    }
  })

  it('says in one line which server waits and where he signs in, in place of an empty list, and never calls it', async () => {
    const own = await start()
    const tools = await listed(own)
    expect(tools).toHaveLength(1)
    expect(tools[0]).toMatchObject({ name: 'sign_in_needed', description: expect.stringMatching(LINE) })
    expect((await call(own, 'notes', 'sign_in_needed')).body.result).toMatchObject({ isError: true, content: [{ text: tools[0]!.description }] })
    expect(await own.settle('notes', 'sign_in_needed', {})).toBe(true)
    expect(heard.map((h) => h.method)).toEqual(['initialize'])
    expect(relayWaits('ws', 'notes')).toBe('sign-in')
    // several accounts at one address: none is guessed
    rows = [addon('ad_a', 'team-a'), addon('ad_b', 'team-b')]
    grants = { ad_a: { access: 'one' }, ad_b: { access: 'one' } }
    heard = []
    expect((await listed(await start()))[0]!.description).toMatch(/several sign-ins/)
    expect(sentAs()).toEqual([undefined])
    // its add-on switched off: the sign-in is not used
    rows = [addon('ad_a', 'notes', { enabled: false })]
    expect((await listed(await start()))[0]!.description).toMatch(/off here/)
    expect(relayWaits('ws', 'notes')).toBe('off')
  })

  it('starts the thread again once he has signed in, and only then', async () => {
    const own = await start()
    await listed(own)
    expect([startedUnsigned('t1'), await signInCame('t1')]).toEqual([true, false])
    grants.ad_notes = { access: 'one' }
    expect(await signInCame('t1')).toBe(true)
    expect(relayWaits('ws', 'notes')).toBeNull()
    expect((await call(own, 'notes', 'sign_in_needed')).body.result?.content?.[0]?.text).toMatch(/signed in now/)
    // the next start has its tools, and the old one's late end leaves nothing behind
    const next = await start()
    expect((await listed(next)).map((t) => t.name)).toEqual(['send_note'])
    own.close()
    expect(startedUnsigned('t1')).toBe(false)
    // a sign-in the server refuses for good never restarts it over and over
    good = 'other'
    expect((await listed(await start()))[0]!.description).toMatch(/refused the sign-in Docket holds/)
    expect([await signInCame('t1'), relayWaits('ws', 'notes')]).toEqual([false, 'sign-in'])
  })

  it('takes the refreshed sign-in after a refusal, once for calls refused together', async () => {
    grants.ad_notes = { access: 'one' }
    const own = await start()
    await listed(own)
    good = 'two'
    renews = () => (grants.ad_notes = { access: 'two' })
    heard = []
    const all = await Promise.all([1, 2, 3].map(() => call(own, 'notes', 'read_note')))
    expect(all.every((a) => !a.body.result?.isError)).toBe(true)
    expect(refreshed).toBe(1)
    expect(heard.length).toBeLessThanOrEqual(6)
    // refused for good: said once in the call's answer, asked no more than twice
    good = 'three'
    renews = () => {}
    heard = []
    expect((await call(own, 'notes', 'read_note')).body.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('refused the sign-in') }] })
    expect(heard).toHaveLength(1)
  })

  it("keeps his switches and his hold, and his rules for the add-on whose sign-in it uses", async () => {
    let settings: Settings = {}
    ofJob(() => settings)
    grants.ad_notes = { access: 'one' }
    configureAddonScope({ scopeOf: () => 'ws', isWork: () => true, forWork: () => true })
    const cards: string[] = []
    const own = await start({ scope: 'work' }, async (req) => (cards.push(req.toolName), false))
    await listed(own)
    const calls = (): number => heard.filter((h) => h.method === 'tools/call').length
    await call(own, 'notes', 'read_note')
    expect([calls(), cards.length]).toEqual([1, 0])
    verdicts = { drop_note: 'refuse', mark_note: 'hold' }
    expect((await call(own, 'notes', 'drop_note')).body.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('is off') }] })
    expect((await call(own, 'notes', 'mark_note')).body.result).toMatchObject({ isError: true })
    expect([calls(), cards]).toEqual([1, ['mcp__notes__mark_note']])
    settings = { holdOwnSends: true }
    await call(own, 'notes', 'send_note')
    expect([calls(), cards.length]).toEqual([1, 2])
    settings = { serversOff: ['own:notes'] }
    serverSettingsChanged('ws')
    expect((await call(own, 'notes', 'read_note')).body.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('switched off') }] })
    expect(calls()).toBe(1)
    configureAddonScope(null)
    // fenced (Purdue from the start), and a mail chat: no server at all, signed in or not
    ofJob(() => ({}), 'purdue')
    expect((await start({ scope: 'work' })).entries).toEqual([])
    ofJob(() => ({}))
    narrowed.denied = ['Bash']
    expect((await start({ scope: 'work' })).entries).toEqual([])
  })
})

describe('a local program', () => {
  it('starts with the first message, in the thread\'s folder with its own settings, answers by id, and ends with the thread', async () => {
    writeFileSync(
      join(dir, 'server.mjs'),
      `import { createInterface } from 'node:readline'
const say = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n')
console.log('a line that is no message')
createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l)
  if (m.method === 'tools/call' && m.params.name === 'quit') process.exit(3)
  if (m.method === 'tools/call') { say({ id: 'ask', method: 'roots/list' }); return void setTimeout(() => say({ id: m.id, result: { content: [{ type: 'text', text: [process.env.PLACE, process.cwd(), process.pid].join(' ') }] } }), m.params.name === 'slow' ? 60 : 0) } })
process.on('SIGTERM', () => process.exit(0))`
    )
    his({ local: { command: process.execPath, args: [join(dir, 'server.mjs')], env: { PLACE: 'here' } } })
    const own = await start()
    const [slow, quick] = await Promise.all([call(own, 'local', 'slow'), call(own, 'local', 'where')])
    const [place, cwd, pid] = quick.body.result!.content![0]!.text.split(' ')
    expect([place, cwd]).toEqual(['here', dir])
    expect(slow.body.result!.content![0]!.text).toBe(quick.body.result!.content![0]!.text)
    own.close()
    await vi.waitFor(() => expect(() => process.kill(Number(pid), 0)).toThrow(), 5000)
    // one that will not go is ended all the same
    writeFileSync(join(dir, 'stubborn.mjs'), `process.on('SIGTERM', () => {})
setInterval(() => {}, 1000)
process.stdin.on('data', (c) => { const m = JSON.parse(String(c)); process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: String(process.pid) }] } }) + '\\n') })`)
    his({ local: { command: process.execPath, args: [join(dir, 'stubborn.mjs')] } })
    const stubborn = await start()
    const its = Number((await call(stubborn, 'local', 'where')).body.result!.content![0]!.text)
    stubborn.close()
    await vi.waitFor(() => expect(() => process.kill(its, 0)).toThrow(), 6000)
    his({ local: { command: process.execPath, args: [join(dir, 'server.mjs')] } })
    const again = await start()
    expect((await call(again, 'local', 'quit')).body.result).toMatchObject({ isError: true, content: [{ text: 'the server ended; the call may have run' }] })
    expect((await call(again, 'local', 'where')).body.result).toMatchObject({ isError: true, content: [{ text: 'the server is not running' }] })
  }, 15_000)
})

describe('his switches at each call', () => {
  const notes = () => his({ 'my-notes': { type: 'http', url }, other: { type: 'http', url } })
  const sent = (): number => heard.filter((h) => h.method === 'tools/call').length

  it("asks him before a send while his hold is on, and refuses a server he switched off, in a thread that already has it", async () => {
    let settings: Settings = {}
    ofJob(() => settings)
    notes()
    const cards: ApprovalRequest[] = []
    let press = false
    const own = await start({ scope: 'work' }, async (req) => (cards.push(req), press))
    await call(own, 'my-notes', 'send_note')
    expect([sent(), cards.length]).toEqual([1, 0])
    settings = { holdOwnSends: true }
    const denied = await call(own, 'my-notes', 'send_note', { text: 'hi' })
    expect(denied.body.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('he did not release this one') }] })
    expect(cards[0]).toMatchObject({ toolName: 'mcp__my-notes__send_note', input: { text: 'hi' }, title: 'Send through my-notes', awayDenies: true })
    expect(sent()).toBe(1)
    press = true
    await call(own, 'my-notes', 'send_note')
    // a read is never asked about
    await call(own, 'my-notes', 'read_note')
    expect([sent(), cards.length]).toEqual([3, 2])
    // the answer a job gave is kept for a burst of calls: a new thread asks anew
    settings = { serversOff: ['own:other'] }
    const { serverSettingsChanged } = await import('../../openServers')
    serverSettingsChanged('ws')
    expect((await call(own, 'other', 'read_note')).body.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('switched off') }] })
    expect(sent()).toBe(3)
  })

  it('asks once when the program asks too: a press given there stands for that call alone', async () => {
    ofJob(() => ({ holdOwnSends: true }))
    notes()
    const cards: string[] = []
    let press = true
    const own = await start({ scope: 'work' }, async (req) => (cards.push(req.toolName), press))
    // Muse Code writes the name its own way, and the keys in any order
    expect(await own.settle('my_notes', 'send_note', { b: 1, a: { d: 2, c: 3 } })).toBe(true)
    await call(own, 'my-notes', 'send_note', { a: { c: 3, d: 2 }, b: 1 })
    expect([sent(), cards.length]).toEqual([1, 1])
    // the same call again, and one with other words, are asked about again
    press = false
    await call(own, 'my-notes', 'send_note', { a: { c: 3, d: 2 }, b: 1 })
    expect(await own.settle('my-notes', 'send_note', { text: 'one' })).toBe(true)
    await call(own, 'my-notes', 'send_note', { text: 'one' })
    expect([sent(), cards.length]).toEqual([1, 3])
    // nothing of his to decide: the thread's access answers the program's ask
    expect(await own.settle('my-notes', 'read_note', {})).toBe(false)
    expect(await own.settle('app', 'send_note', {})).toBe(false)
  })

  it('reads a send by its name however the server writes it', async () => {
    ofJob(() => ({ holdOwnSends: true }))
    notes()
    const cards: string[] = []
    const own = await start({ scope: 'work' }, async (req) => (cards.push(req.toolName), false))
    for (const tool of ['messages.send', 'chat/post', 'send note', 'mail:reply']) {
      await call(own, 'my-notes', tool)
      expect(await own.settle('my-notes', tool, {})).toBe(true)
    }
    expect([sent(), cards.length]).toEqual([0, 8])
  })

  it('withdraws the card and sends nothing when the program gives the call up', async () => {
    ofJob(() => ({ holdOwnSends: true }))
    notes()
    let withdrawn = false
    const own = await start({ scope: 'work' }, (req) => new Promise((r) => req.signal!.addEventListener('abort', () => ((withdrawn = true), r(true)))))
    const stop = new AbortController()
    const asked = say(own, 'my-notes', 'tools/call', { name: 'send_note', arguments: {} }, stop.signal).catch(() => null)
    setTimeout(() => stop.abort(), 50)
    await asked
    await vi.waitFor(() => expect(withdrawn).toBe(true))
    await new Promise((r) => setTimeout(r, 50))
    expect(sent()).toBe(0)
  })

  it("asks nothing of a plain thread's calls", async () => {
    ofJob(() => ({ holdOwnSends: true, serversOff: ['own:my-notes'] }))
    notes()
    const own = await start()
    await call(own, 'my-notes', 'send_note')
    expect(sent()).toBe(1)
  })
})
