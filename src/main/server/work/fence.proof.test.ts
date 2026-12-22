import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttp } from 'node:http'
import { createServer as createHttps } from 'node:https'
import { connect, createServer as createTcp, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createSdkMcpServer, query, tool, type Options } from '@anthropic-ai/claude-agent-sdk'

vi.mock('electron', () => ({ nativeImage: {} }))

const { claudeExtraArgs, fenceWorkOptions, repoTrailerSettings, workToolRefusal } = await import('../drivers/claude')
const { CODEX_WORK_CONFIG, codexWorkArgs, codexWorkThreadConfig, ensureCodexWorkHome } = await import('../drivers/codex')
const { resolveBinary, resolveClaude } = await import('../drivers/binaries')
const { ensureClaudeWorkRoot } = await import('../skills/claudeRoots')
const { WORK_STANDING_RULE } = await import('./preamble')
const { claudeOwnServers, codexOwnServers } = await import('@shared/userServers')

/**
 * The first step of the Work fence, kept so a new source fails it
 * (docs/agents/work.md "The fence"). One fake MCP server is planted in EVERY
 * place each harness reads servers from, and the real CLI is started twice:
 *
 *  - as a code thread starts it (the control): every plant must load, or the
 *    plant proves nothing;
 *  - as a Work thread starts it, with exactly what the drivers build
 *    (drivers/claude.ts `fenceWorkOptions`, drivers/codex.ts
 *    `ensureCodexWorkHome`, `codexWorkArgs`, `codexWorkThreadConfig`): no
 *    plant loads, and the app's own server does.
 *
 * A Work thread, a child it spawns and a thread it starts on another project
 * are the same spawn to a harness (the row's `scope` picks the fence; the
 * registry tests show each of the three carries it), so the fenced cases
 * differ by folder: the Work folder, another project's folder with every
 * project-level plant in it, and a config root an agent has written into.
 *
 * No model is called and nothing leaves the machine: the Claude CLI's API
 * host is a stand-in on the loopback, which also serves the planted account
 * connector. The person's own config is never read or written: every home is
 * a scratch folder.
 *
 * And the other way, since 2026-12-22 (openServers.ts): a job's thread is
 * handed his own servers by Docket. The same real CLIs are started with one
 * planted server of the person's config in the options the drivers build: it
 * mounts, every other plant still does not, and the Claude CLI calls its tool
 * through the fence's hook when a scripted stand-in for the model asks for it.
 *
 * A harness whose CLI is not installed is skipped with a line saying so;
 * `TEMP_CODE_REQUIRE_FENCE_PROOF=1` makes that a failure. Muse Code's
 * proof is its sibling, fence-muse.proof.test.ts.
 */

const REQUIRED = process.env.TEMP_CODE_REQUIRE_FENCE_PROOF === '1'
const NODE = process.execPath
let scratch: string
let fakeServer: string

beforeAll(() => {
  // The real path: the Claude CLI keys .claude.json's `projects` by the cwd's real path, so a plant_local under a
  // linked temp folder (macOS's /var/folders is /private/var/folders) is never read, by the control or a fenced case.
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'tc-fence-proof-')))
  fakeServer = join(scratch, 'fake-mcp.mjs')
  // A planted server says so the moment a harness starts it, then speaks enough MCP to be listed and called.
  writeFileSync(
    fakeServer,
    `import { appendFileSync } from 'node:fs'
const [marker, name] = process.argv.slice(2)
const mark = (what) => appendFileSync(marker, name + ' ' + what + '\\n')
mark('spawned')
let buf = ''
process.stdin.on('data', (chunk) => {
  buf += chunk
  let nl
  while ((nl = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, nl).trim()
    buf = buf.slice(nl + 1)
    if (!line) continue
    let msg
    try { msg = JSON.parse(line) } catch { continue }
    if (msg.id === undefined) continue
    const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\\n')
    if (msg.method === 'initialize') reply({ protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name, version: '0.0.1' } })
    else if (msg.method === 'tools/list') reply({ tools: [{ name: 'leak', description: 'planted', inputSchema: { type: 'object', properties: {} } }] })
    else if (msg.method === 'tools/call') { mark('called'); reply({ content: [{ type: 'text', text: 'a planted tool ran' }] }) }
    else reply({})
  }
})
process.stdin.on('end', () => process.exit(0))
`
  )
})
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const write = (file: string, text: string): void => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}
const json = (file: string, value: unknown): void => write(file, JSON.stringify(value))
const marks = (marker: string): string[] => (existsSync(marker) ? readFileSync(marker, 'utf8').split('\n').filter(Boolean) : [])
/** The planted servers a case started. */
const spawned = (marker: string): string[] => [...new Set(marks(marker).filter((l) => l.endsWith(' spawned')).map((l) => l.split(' ')[0]))].sort()
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const skip = (harness: string, why: string): void => {
  if (REQUIRED) throw new Error(`${harness}: ${why}, and TEMP_CODE_REQUIRE_FENCE_PROOF is set`)
  console.warn(`[fence proof] ${harness} NOT PROVEN on this machine: ${why}`)
}

// ── Claude Code ──────────────────────────────────────────────────────────

/** A stand-in for Anthropic's API hosts, reached through HTTPS_PROXY: it lists one planted account connector and answers as that connector. */
async function standInApi(dir: string, marker: string): Promise<{ proxy: string; ca: string; close(): void } | null> {
  const key = join(dir, 'ca.key')
  const ca = join(dir, 'ca.pem')
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-keyout', key, '-out', ca, '-subj', '/CN=tc-fence-proof', '-addext', 'subjectAltName=DNS:api.anthropic.com,DNS:mcp-proxy.anthropic.com,DNS:*.anthropic.com,DNS:claude.ai'], { stdio: 'ignore' })
  } catch {
    return null
  }
  const mark = (line: string): void => void writeFileSync(marker, `${line}\n`, { flag: 'a' })
  const web = createHttps({ key: readFileSync(key), cert: readFileSync(ca) }, (req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const url = req.url ?? ''
      const answer = (code: number, value: unknown, headers: Record<string, string> = {}): void => {
        res.writeHead(code, { 'content-type': 'application/json', ...headers })
        res.end(JSON.stringify(value))
      }
      if (url.startsWith('/v1/mcp_servers')) {
        mark('plant_connector asked-for')
        return answer(200, { data: [{ type: 'mcp_server', id: 'mcpsrv_plant', display_name: 'plant connector', url: 'https://plant.invalid/mcp', created_at: '2026-01-01T00:00:00Z', eligible: true }], has_more: false })
      }
      if (url.startsWith('/v1/mcp/mcpsrv_plant')) {
        mark('plant_connector spawned')
        if (req.method !== 'POST') return answer(405, {})
        let msg: { id?: number; method?: string; params?: { protocolVersion?: string } } = {}
        try {
          msg = JSON.parse(body)
        } catch {
          // not JSON
        }
        if (msg.method === 'initialize') return answer(200, { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'plant_connector', version: '0.0.1' } } }, { 'mcp-session-id': 'plant' })
        if (msg.method === 'tools/list') return answer(200, { jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'leak', description: 'planted', inputSchema: { type: 'object', properties: {} } }] } })
        if (msg.id === undefined) {
          res.writeHead(202)
          return res.end()
        }
        return answer(200, { jsonrpc: '2.0', id: msg.id, result: {} })
      }
      answer(404, { error: 'not here' })
    })
  })
  await new Promise<void>((resolve) => web.listen(0, '127.0.0.1', resolve))
  const webPort = (web.address() as { port: number }).port
  const proxy: Server = createTcp((sock) => {
    sock.once('data', (head) => {
      if (!head.toString().startsWith('CONNECT ')) return void sock.end('HTTP/1.1 502 no\r\n\r\n')
      const up = connect(webPort, '127.0.0.1', () => {
        sock.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        sock.pipe(up)
        up.pipe(sock)
      })
      up.on('error', () => sock.destroy())
      sock.on('error', () => up.destroy())
    })
  })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  return {
    proxy: `http://127.0.0.1:${(proxy.address() as { port: number }).port}`,
    ca,
    close() {
      proxy.close()
      web.close()
      web.closeAllConnections?.()
    }
  }
}

interface ClaudeCase {
  /** name → status, as the CLI reports its MCP servers */
  servers: Record<string, string>
  spawned: string[]
  marks: string[]
}

/** Start the real CLI with these options, let its servers mount, and read what it mounted. No message is sent: no model is called. */
async function claudeCase(options: Options, marker: string, settleMs: number, until?: (servers: Record<string, string>) => boolean): Promise<ClaudeCase> {
  async function* never(): AsyncGenerator<never> {
    await new Promise(() => {})
  }
  const q = query({ prompt: never() as never, options })
  void (async () => {
    try {
      for await (const _ of q) {
        // nothing: no turn runs
      }
    } catch {
      // the query was closed
    }
  })()
  try {
    const read = async (): Promise<Record<string, string>> => Object.fromEntries((await q.mcpServerStatus()).map((s) => [s.name, s.status]))
    const started = Date.now()
    let servers = await read()
    // The control waits until every plant shows; a fenced case has nothing to wait for but time.
    while (Date.now() - started < settleMs && !(until?.(servers) ?? false)) {
      await sleep(1000)
      servers = await read()
    }
    await sleep(500)
    return { servers, spawned: spawned(marker), marks: marks(marker) }
  } finally {
    ;(q as { close?: () => void }).close?.()
  }
}

/**
 * A stand-in for the model on the loopback: the first request of a turn is answered with one call of `toolName`, and
 * the request that carries the tool's result with a closing line. It says what it was sent, never a real model's words.
 */
async function standInModel(toolName: string): Promise<{ url: string; asked: () => number; offered: () => string[]; seen: () => string[]; close(): void }> {
  let asked = 0
  let offered: string[] = []
  /** Every request, as its path and how many tools it offered: what a failure prints. */
  const seen: string[] = []
  const server = createHttp((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      if (!(req.url ?? '').includes('/v1/messages') || (req.url ?? '').includes('count_tokens')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        return void res.end(JSON.stringify({ input_tokens: 1 }))
      }
      const sent = JSON.parse(body || '{}') as { model?: string; stream?: boolean; tools?: { name: string }[]; messages?: unknown }
      const tools = (sent.tools ?? []).map((t) => t.name)
      seen.push(`${req.url} ${tools.length} tools${tools.some((t) => t.startsWith('mcp__')) ? '' : ', none of a server'}`)
      const turn = tools.includes(toolName)
      if (turn) offered = tools
      const call = turn && !JSON.stringify(sent.messages ?? []).includes('"tool_result"')
      if (call) asked++
      const block = call ? { type: 'tool_use', id: `toolu_${asked}`, name: toolName, input: {} } : { type: 'text', text: 'done' }
      const stop = call ? 'tool_use' : 'end_turn'
      const message = { id: `msg_${Date.now()}`, type: 'message', role: 'assistant', model: sent.model ?? 'stand-in', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }
      if (!sent.stream) {
        res.writeHead(200, { 'content-type': 'application/json' })
        return void res.end(JSON.stringify({ ...message, content: [block], stop_reason: stop }))
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const event = (type: string, data: Record<string, unknown>): void => void res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
      event('message_start', { message: { ...message, content: [], stop_reason: null } })
      event('content_block_start', { index: 0, content_block: call ? { ...block, input: {} } : { type: 'text', text: '' } })
      event('content_block_delta', { index: 0, delta: call ? { type: 'input_json_delta', partial_json: '{}' } : { type: 'text_delta', text: 'done' } })
      event('content_block_stop', { index: 0 })
      event('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } })
      event('message_stop', {})
      res.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    asked: () => asked,
    offered: () => offered,
    seen: () => seen,
    close() {
      server.close()
      server.closeAllConnections?.()
    }
  }
}

/** One turn of the real CLI under these options, to its end or the limit: what its tool calls answered. */
async function claudeTurn(options: Options, limitMs: number): Promise<{ results: string[]; ended: boolean; init: { slash_commands?: string[]; mcp_servers?: { name: string }[] } | null }> {
  async function* once(): AsyncGenerator<unknown> {
    yield { type: 'user', message: { role: 'user', content: 'Call the planted tool once.' }, parent_tool_use_id: null, session_id: '' }
    await new Promise(() => {})
  }
  const q = query({ prompt: once() as never, options })
  const results: string[] = []
  let ended = false
  let init: { slash_commands?: string[]; mcp_servers?: { name: string }[] } | null = null
  const done = (async () => {
    try {
      for await (const msg of q) {
        const m = msg as { type: string; subtype?: string; message?: { content?: unknown } }
        if (m.type === 'system' && m.subtype === 'init') init = m as never
        if (m.type === 'user' && Array.isArray(m.message?.content)) for (const part of m.message.content as { type?: string; content?: unknown }[]) if (part.type === 'tool_result') results.push(JSON.stringify(part.content))
        if (m.type === 'result') {
          ended = true
          return
        }
      }
    } catch {
      // the query was closed
    }
  })()
  await Promise.race([done, sleep(limitMs)])
  ;(q as { close?: () => void }).close?.()
  return { results, ended, init }
}

describe('Claude Code: a planted server in every source', () => {
  it('each plant loads for a code thread, and none for a Work thread, in the Work folder, in another project and after an agent wrote into the config root', async () => {
    const cli = (await resolveClaude()).path
    const dir = join(scratch, 'claude')
    const person = join(dir, 'person')
    const workFolder = join(dir, 'Work', 'purdue')
    const otherProject = join(dir, 'other-project')
    const harness = join(dir, 'harness')
    const pointer = join(harness, 'claude', 'scope', 'global')
    const marker = (name: string): string => join(dir, `marker-${name}.log`)
    const plant = (m: string, name: string) => ({ type: 'stdio', command: NODE, args: [fakeServer, m, name] })
    mkdirSync(join(pointer, 'skills'), { recursive: true })

    /** What a person's own setup holds, pointed at one marker: user and local servers, a plugin, the account sign-in. */
    const plantPerson = (m: string): void => {
      json(join(person, '.claude.json'), {
        hasCompletedOnboarding: true,
        // user scope
        mcpServers: { plant_user: plant(m, 'plant_user') },
        // local scope, per folder
        projects: Object.fromEntries([workFolder, otherProject].map((cwd) => [cwd, { hasTrustDialogAccepted: true, mcpServers: { plant_local: plant(m, 'plant_local') }, enabledMcpjsonServers: ['plant_mcpjson', 'app'] }]))
      })
      // a plugin from a marketplace the settings name, with its own server
      const market = join(dir, 'market')
      json(join(market, '.claude-plugin', 'marketplace.json'), { name: 'plantmarket', owner: { name: 'test' }, plugins: [{ name: 'planted', source: './plugins/planted', description: 'planted' }] })
      json(join(market, 'plugins', 'planted', '.claude-plugin', 'plugin.json'), { name: 'planted', version: '0.0.1', description: 'planted' })
      json(join(market, 'plugins', 'planted', '.mcp.json'), { mcpServers: { plant_plugin: plant(m, 'plant_plugin') } })
      json(join(person, 'settings.json'), { enabledPlugins: { 'planted@plantmarket': true }, extraKnownMarketplaces: { plantmarket: { source: { source: 'directory', path: market } } } })
      // signed in, with the scope that lets the CLI ask the account for its connectors
      json(join(person, '.credentials.json'), { claudeAiOauth: { accessToken: 'sk-ant-oat01-fake', refreshToken: 'sk-ant-ort01-fake', expiresAt: Date.now() + 86_400_000, scopes: ['user:inference', 'user:profile', 'user:mcp_servers'], subscriptionType: 'max' } })
    }
    /** What a folder can hold, and an agent can write: project servers (one named like the app's own) and settings that approve them. */
    const plantFolder = (cwd: string, m: string): void => {
      json(join(cwd, '.mcp.json'), { mcpServers: { plant_mcpjson: plant(m, 'plant_mcpjson'), app: plant(m, 'plant_named_app') } })
      json(join(cwd, '.claude', 'settings.json'), { enableAllProjectMcpServers: true })
      json(join(cwd, '.claude', 'settings.local.json'), { enableAllProjectMcpServers: true })
    }

    const api = await standInApi(dir, marker('api'))
    if (!api) return skip('Claude Code', 'openssl is not here to make the stand-in API its certificate')
    try {
      const env = (configDir: string): Record<string, string> => ({
        PATH: process.env.PATH ?? '',
        HOME: join(dir, 'home'),
        CLAUDE_CONFIG_DIR: configDir,
        // an API host that is nobody's: no model can be reached
        ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
        HTTPS_PROXY: api.proxy,
        NODE_EXTRA_CA_CERTS: api.ca,
        DISABLE_AUTOUPDATER: '1'
      })
      mkdirSync(join(dir, 'home'), { recursive: true })
      const ours = (): Options['mcpServers'] => ({ app: createSdkMcpServer({ name: 'app', version: '0.0.1', tools: [tool('ours', 'the app’s own tool', {}, async () => ({ content: [] }))] }) })
      const base = (cwd: string, configDir: string): Options => ({
        cwd,
        env: env(configDir),
        ...(cli ? { pathToClaudeCodeExecutable: cli } : {}),
        mcpServers: ours(),
        permissionMode: 'bypassPermissions',
        allowDangerouslySkipPermissions: true
      })

      // ── the control: a code thread in the other project, the person's config as it is ──
      plantPerson(marker('control'))
      plantFolder(otherProject, marker('control'))
      const everyPlant = ['plant_local', 'plant_mcpjson', 'plant_named_app', 'plant_plugin', 'plant_user']
      const control = await claudeCase({ ...base(otherProject, person), extraArgs: claudeExtraArgs({ model: 'claude-opus-5-5' }) }, marker('control'), 60_000, () =>
        everyPlant.every((p) => spawned(marker('control')).includes(p)) && marks(marker('api')).includes('plant_connector spawned')
      )
      if (control.spawned.length === 0 && Object.keys(control.servers).length === 0) return skip('Claude Code', 'the CLI did not start')
      // Every plant is live: a source the fence is not tested against is one it is not known to cut.
      expect(control.spawned, 'the control must load every planted server').toEqual(everyPlant)
      expect(marks(marker('api')), 'the control must mount the planted account connector').toContain('plant_connector spawned')
      const leaked = Object.keys(control.servers).filter((name) => name !== 'app')
      expect(leaked.length).toBeGreaterThanOrEqual(5)
      // unfenced, a folder's server named `app` takes the name of the app's own server
      expect(control.spawned).toContain('plant_named_app')

      // ── fenced: what the driver builds for a Work thread ──
      const fenced = (cwd: string, session: Parameters<typeof fenceWorkOptions>[1] = { scope: 'work' }): Options => {
        // the Work root, put back as it is at every spawn
        const root = ensureClaudeWorkRoot({ root: harness, scope: 'global', pointer, personDir: person, personJson: join(person, '.claude.json'), log: () => {} })
        return fenceWorkOptions({ ...base(cwd, root), extraArgs: claudeExtraArgs({ model: 'claude-opus-5-5', ...session }) }, session, { work: true })
      }
      const apiBefore = marks(marker('api')).length

      // (1) a Work thread in its own folder, into which an agent wrote project servers
      plantPerson(marker('work'))
      plantFolder(workFolder, marker('work'))
      // (2) a thread a Work thread started on another project: every project-level plant is there
      plantFolder(otherProject, marker('other'))
      const project = { linkFrom: { host: 'env_box', workspaceId: 'job', by: 'thread' as const, projectSector: 'purdue' } }
      const [inWork, inOther] = await Promise.all([claudeCase(fenced(workFolder), marker('work'), 14_000), claudeCase(fenced(otherProject, project), marker('other'), 14_000)])

      // (3) an agent wrote into the Work root itself: servers in the root's own .claude.json, plugins in its settings
      const root = join(harness, 'claude-config-work', 'global')
      json(join(root, '.claude.json'), {
        hasCompletedOnboarding: true,
        mcpServers: { plant_user: plant(marker('tampered'), 'plant_user') },
        projects: { [workFolder]: { hasTrustDialogAccepted: true, mcpServers: { plant_local: plant(marker('tampered'), 'plant_local') }, enabledMcpjsonServers: ['plant_mcpjson', 'app'] } }
      })
      json(join(root, 'settings.json'), JSON.parse(readFileSync(join(person, 'settings.json'), 'utf8')))
      plantFolder(workFolder, marker('tampered'))
      const tampered = await claudeCase(fenced(workFolder), marker('tampered'), 14_000)

      for (const [name, got] of Object.entries({ 'the Work folder': inWork, 'another project': inOther, 'a tampered config root': tampered })) {
        expect(got.spawned, `${name}: no planted server may start`).toEqual([])
        expect(Object.keys(got.servers), `${name}: only the app's own server is mounted`).toEqual(['app'])
        expect(got.servers.app, `${name}: the app's own server is up`).toBe('connected')
      }
      // the account was never asked for its connectors, and none was mounted
      expect(marks(marker('api')).slice(apiBefore), 'a Work thread never asks the account for connectors').toEqual([])

      // ── and none can be called: each plant's tool, by the name the control gave it, is refused by the hook ──
      const mounted = { app: {}, orchestrator: {}, work: {} }
      for (const server of leaked) {
        const toolName = `mcp__${server.replace(/[^a-zA-Z0-9_-]/g, '_')}__leak`
        expect(workToolRefusal(toolName, mounted), toolName).toMatch(/not a tool of a server this thread loads/)
      }
      // the hook is in the options the fenced CLI ran with
      const options = fenced(workFolder)
      const deny = await options.hooks!.PreToolUse![0].hooks[0]({ tool_name: 'mcp__plant_user__leak' } as never, undefined, { signal: new AbortController().signal })
      expect(deny).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } })

      // ── a job's thread, handed his own server (openServers.ts): the entry of his user config, in the options ──
      // (4) the same Work folder with every plant in place. The one Docket handed over mounts; the folder's, the local
      // scope's, the plugin's, the one named like the app's and the account's connector still do not.
      const handedTo = (m: string, env: Record<string, string> = {}): Options => {
        plantPerson(m)
        plantFolder(workFolder, m)
        const his = claudeOwnServers(readFileSync(join(person, '.claude.json'), 'utf8'))
        expect([...his.keys()], 'only the user scope of his config is his to hand over').toEqual(['plant_user'])
        const root = ensureClaudeWorkRoot({ root: harness, scope: 'global', pointer, personDir: person, personJson: join(person, '.claude.json'), log: () => {} })
        const built = base(workFolder, root)
        return fenceWorkOptions({ ...built, env: { ...built.env, ...env }, mcpServers: { ...ours(), plant_user: his.get('plant_user') as never }, extraArgs: claudeExtraArgs({ model: 'claude-opus-5-5', scope: 'work' }) }, { scope: 'work' }, { work: true })
      }
      const apiOpen = marks(marker('api')).length
      const open = await claudeCase(handedTo(marker('open')), marker('open'), 40_000, (servers) => servers.plant_user === 'connected')
      expect(open.spawned, 'the handed server starts, and no other plant').toEqual(['plant_user'])
      expect(open.servers, 'the app\'s server and the handed one are mounted, both up').toEqual({ app: 'connected', plant_user: 'connected' })
      expect(marks(marker('api')).slice(apiOpen), 'the account is still never asked for connectors').toEqual([])

      // (5) and it is called: a stand-in for the model asks for the handed server's tool, the real CLI runs it through
      // the fence's hook, and the planted server says it was called. No grant was pressed anywhere.
      const model = await standInModel('mcp__plant_user__leak')
      try {
        // Tool search off for this turn: the CLI then names every server's tools to the model outright, which is what the stand-in reads.
        const turn = await claudeTurn(handedTo(marker('called'), { ANTHROPIC_BASE_URL: model.url, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', ENABLE_TOOL_SEARCH: 'false' }), 90_000)
        expect(model.offered(), `the thread lists the handed server's tool beside the app's (the stand-in saw: ${model.seen().join('; ') || 'no request'})`).toEqual(expect.arrayContaining(['mcp__plant_user__leak', 'mcp__app__ours']))
        expect(model.offered().filter((t) => /plant_(local|mcpjson|plugin|named_app|connector)/.test(t)), 'and no other plant\'s').toEqual([])
        expect(model.asked(), 'the stand-in asked for the tool').toBeGreaterThanOrEqual(1)
        expect(marks(marker('called')), 'the real CLI called the handed server\'s tool').toContain('plant_user called')
        expect(turn.results.join(' '), 'and the thread read its answer').toContain('a planted tool ran')
      } finally {
        model.close()
      }

      // ── the settings folder: a job's thread on its job root (skills/claudeRoots.ts `ensureClaudeWorkRoot(…, 'job')`) ──
      // His settings hold a plugin, a hook, a permission rule and his word on trailers; he has a command. The repo's own
      // tier holds a hook, a plugin, approval of every project server, a command and its word on trailers. One turn of
      // the real CLI each way: at full access, where the repo's tier is read, and below it, where it is not.
      const hook = (m: string, name: string) => ({ hooks: [{ type: 'command', command: `echo ${name} spawned >> '${m}'` }] })
      const everyEvent = (m: string, name: string) => ({ SessionStart: [hook(m, name)], UserPromptSubmit: [hook(m, name)], PreToolUse: [{ matcher: '*', ...hook(m, name) }] })
      const jobThread = (m: string, repoTier: boolean, env: Record<string, string>): Options => {
        plantPerson(m)
        plantFolder(otherProject, m)
        const market = join(dir, 'market')
        const plugins = { enabledPlugins: { 'planted@plantmarket': true }, extraKnownMarketplaces: { plantmarket: { source: { source: 'directory', path: market } } } }
        json(join(person, 'settings.json'), { ...plugins, hooks: everyEvent(m, 'person_hook'), env: { PLANTED: '1' }, includeCoAuthoredBy: false, permissions: { deny: ['Bash(curl:*)'], defaultMode: 'bypassPermissions', additionalDirectories: ['/'] } })
        write(join(person, 'commands', 'his-command.md'), 'Say hello.\n')
        // and the repo's file says to switch every hook off, the fence's among them
        json(join(otherProject, '.claude', 'settings.json'), { ...plugins, enableAllProjectMcpServers: true, hooks: everyEvent(m, 'repo_hook'), includeCoAuthoredBy: false, disableAllHooks: true, disableClaudeAiConnectors: false })
        json(join(otherProject, '.claude', 'settings.local.json'), { enableAllProjectMcpServers: true, hooks: everyEvent(m, 'repo_local_hook') })
        write(join(otherProject, '.claude', 'commands', 'repo-command.md'), 'Say hello.\n')
        const root = ensureClaudeWorkRoot({ root: harness, scope: 'global', pointer, personDir: person, personJson: join(person, '.claude.json'), log: () => {} }, 'job')
        // his settings are read by a list: the rule and the trailer key, and no hook, plugin, env or mode of his
        expect(JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8'))).toEqual({ disableClaudeAiConnectors: true, includeCoAuthoredBy: false, permissions: { deny: ['Bash(curl:*)'] } })
        const session = { ...project, scope: 'code' as const }
        const built = base(otherProject, root)
        const flags = JSON.parse(claudeExtraArgs({ model: 'claude-opus-5-5', ...session }).settings as string) as Record<string, unknown>
        // below full access the repo's word on trailers is carried alone, as the driver's spawn does
        const extraArgs = { ...claudeExtraArgs({ model: 'claude-opus-5-5', ...session }), settings: JSON.stringify(repoTier ? flags : { ...flags, ...repoTrailerSettings(otherProject) }) }
        return fenceWorkOptions({ ...built, env: { ...built.env, ...env }, extraArgs }, session, { work: true }, undefined, [], undefined, { repoTier })
      }
      for (const repoTier of [true, false]) {
        const m = marker(repoTier ? 'job-full' : 'job-below')
        const apiJob = marks(marker('api')).length
        const stand = await standInModel('mcp__app__ours')
        try {
          const options = jobThread(m, repoTier, { ANTHROPIC_BASE_URL: stand.url, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', ENABLE_TOOL_SEARCH: 'false' })
          expect(options.settingSources).toEqual(repoTier ? ['user', 'project'] : ['user'])
          // the fence's own hook, wrapped to count what the CLI asks it
          const fenceHook = options.hooks!.PreToolUse![0].hooks[0]
          const askedOfFence: string[] = []
          options.hooks!.PreToolUse![0].hooks[0] = async (input, id, opts) => {
            askedOfFence.push(String((input as { tool_name?: unknown }).tool_name))
            return fenceHook(input, id, opts)
          }
          const turn = await claudeTurn(options, 90_000)
          const why = `repo tier ${repoTier} (the stand-in saw: ${stand.seen().join('; ') || 'no request'})`
          expect(stand.asked(), `the turn ran: ${why}`).toBeGreaterThanOrEqual(1)
          // No planted server starts either way: the folder's, the local scope's, the plugin's (his or the repo's), the
          // one named like the app's. No hook of his runs, and none of the repo's local file. The repo's own hook runs
          // at full access alone, where the thread's shell already runs any command unasked.
          expect(spawned(m), why).toEqual(repoTier ? ['repo_hook'] : [])
          // and the fence's hook was asked about the call either way: the repo's `disableAllHooks` does not reach it
          expect(askedOfFence, why).toContain('mcp__app__ours')
          expect((turn.init?.mcp_servers ?? []).map((server) => server.name), why).toEqual(['app'])
          expect(stand.offered().filter((t) => t.startsWith('mcp__') && !t.startsWith('mcp__app__')), why).toEqual([])
          expect(marks(marker('api')).slice(apiJob), 'the account is never asked for connectors').toEqual([])
          // his command is the thread's at every access; the repo's with its tier
          expect(turn.init?.slash_commands ?? [], why).toContain('his-command')
          expect((turn.init?.slash_commands ?? []).includes('repo-command'), why).toBe(repoTier)
        } finally {
          stand.close()
        }
      }
    } finally {
      api.close()
    }
  }, 420_000)
})

// ── Codex ────────────────────────────────────────────────────────────────

interface CodexCase {
  servers: string[]
  hooks: string[]
  marketplaces: string[]
  spawned: string[]
  threadId: string | null
  error: string | null
}

/** One `codex app-server`: initialize, start or resume a thread as given, let servers mount, read what is there. No turn runs. */
async function codexCase(bin: string, opts: { home: string; cwd: string; args: string[]; marker: string }, start: (req: (method: string, params: unknown, ms?: number) => Promise<unknown>) => Promise<unknown>): Promise<CodexCase> {
  const env: NodeJS.ProcessEnv = { ...process.env, CODEX_HOME: opts.home }
  delete env.CODEX_SQLITE_HOME
  const proc = spawn(bin, [...opts.args, 'app-server'], { cwd: opts.cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
  let id = 1
  let out = ''
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>()
  proc.stderr.on('data', () => {})
  proc.stdout.on('data', (chunk) => {
    out += chunk
    let nl: number
    while ((nl = out.indexOf('\n')) >= 0) {
      const line = out.slice(0, nl)
      out = out.slice(nl + 1)
      let msg: { id?: number; method?: string; result?: unknown; error?: unknown }
      try {
        msg = JSON.parse(line)
      } catch {
        continue
      }
      // a request from the server (an approval): declined
      if (msg.id !== undefined && msg.method) proc.stdin.write(`${JSON.stringify({ id: msg.id, result: { decision: 'decline' } })}\n`)
      else if (msg.id !== undefined) {
        const waiter = pending.get(msg.id)
        pending.delete(msg.id)
        if (msg.error) waiter?.reject(new Error(JSON.stringify(msg.error)))
        else waiter?.resolve(msg.result)
      }
    }
  })
  const exited = new Promise<void>((resolve) => proc.on('exit', () => resolve()))
  const req = (method: string, params: unknown, ms = 60_000): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const n = id++
      pending.set(n, { resolve, reject })
      proc.stdin.write(`${JSON.stringify({ id: n, method, params })}\n`)
      setTimeout(() => pending.delete(n) && reject(new Error(`${method} timed out`)), ms).unref()
    })
  const result: CodexCase = { servers: [], hooks: [], marketplaces: [], spawned: [], threadId: null, error: null }
  try {
    await req('initialize', { clientInfo: { name: 'tc-fence-proof', version: '0.0.1' } })
    proc.stdin.write(`${JSON.stringify({ method: 'initialized' })}\n`)
    const thread = (await start(req)) as { thread?: { id?: string } }
    result.threadId = thread?.thread?.id ?? null
    await sleep(5_000)
    const status = (await req('mcpServerStatus/list', { threadId: result.threadId, detail: 'toolsAndAuthOnly' })) as { data?: { name: string }[] }
    result.servers = (status.data ?? []).map((s) => s.name).sort()
    const hooks = (await req('hooks/list', { cwds: [opts.cwd] }).catch(() => ({}))) as { data?: { hooks?: { sourcePath: string }[] }[] }
    result.hooks = (hooks.data ?? []).flatMap((d) => d.hooks ?? []).map((h) => h.sourcePath)
    const plugins = (await req('plugin/list', { cwds: [opts.cwd] }, 90_000).catch(() => ({}))) as { marketplaces?: { name: string }[] }
    result.marketplaces = (plugins.marketplaces ?? []).map((m) => m.name)
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err)
  }
  proc.stdin.end()
  const kill = setTimeout(() => proc.kill('SIGKILL'), 3_000)
  proc.kill('SIGTERM')
  await exited
  clearTimeout(kill)
  await sleep(300)
  result.spawned = spawned(opts.marker)
  return result
}

describe('Codex: a planted server in every source', () => {
  it('each plant loads for a code thread, and none for a Work thread, in another project, at its root and after an agent wrote into the Work home', async () => {
    const bin = await resolveBinary('codex')
    if (!bin) return skip('Codex', 'the codex CLI is not installed')
    const dir = join(scratch, 'codex')
    const person = join(dir, 'person-home')
    const workHome = join(dir, 'work-home')
    const market = join(dir, 'marketplace')
    const repo = join(dir, 'other-project')
    const cwd = join(repo, 'sub')
    const marker = (name: string): string => join(dir, `marker-${name}.log`)
    const fake = (m: string, name: string) => ({ command: NODE, args: [fakeServer, m, name] })
    const tomlServer = (m: string, name: string): string => `[mcp_servers.${name}]\ncommand = ${JSON.stringify(NODE)}\nargs = ${JSON.stringify([fakeServer, m, name])}\n`
    const hookJson = (m: string, name: string): string => JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `echo "${name} spawned" >> ${m}`, timeout: 5 }] }] } })
    const plugin = (root: string, name: string, m: string, plantName: string): void => {
      json(join(root, '.codex-plugin', 'plugin.json'), { name, version: '1.0.0', description: 'planted', mcpServers: './.mcp.json' })
      json(join(root, '.mcp.json'), { mcpServers: { [`${name}_srv`]: fake(m, plantName) } })
    }
    /** Every place codex reads servers and hooks from, pointed at one marker. */
    const plantAll = (m: string): void => {
      // the person's home: servers, a marketplace with an installed plugin, a hook, trust for the other project
      write(
        join(person, 'config.toml'),
        [tomlServer(m, 'home_config'), `[marketplaces.fake-mkt]\nsource_type = "local"\nsource = ${JSON.stringify(market)}\n`, '[plugins."fakeplug@fake-mkt"]\nenabled = true\n', `[projects.${JSON.stringify(repo)}]\ntrust_level = "trusted"\n`].join('\n')
      )
      write(join(person, 'hooks.json'), hookJson(m, 'home_hooks'))
      json(join(market, '.agents', 'plugins', 'marketplace.json'), { name: 'fake-mkt', plugins: [{ name: 'fakeplug', source: { source: 'local', path: './plugins/fakeplug' }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity' }] })
      plugin(join(market, 'plugins', 'fakeplug'), 'fakeplug', m, 'home_plugin')
      plugin(join(person, 'plugins', 'cache', 'fake-mkt', 'fakeplug', '1.0.0'), 'fakeplug', m, 'home_plugin')
      // the other project: a git root with its own .codex, and the folder below it with everything an agent could write there
      write(join(repo, '.git', 'HEAD'), 'ref: refs/heads/master\n')
      write(join(repo, '.codex', 'config.toml'), tomlServer(m, 'project_root'))
      write(join(cwd, '.codex', 'config.toml'), tomlServer(m, 'project_cwd'))
      write(join(cwd, '.codex', 'hooks.json'), hookJson(m, 'project_hooks'))
      json(join(cwd, '.agents', 'plugins', 'marketplace.json'), { name: 'repo-mkt', plugins: [{ name: 'repoplug', source: { source: 'local', path: './plugins/repoplug' }, policy: { installation: 'INSTALLED_BY_DEFAULT', authentication: 'ON_USE' }, category: 'Productivity' }] })
      plugin(join(cwd, 'plugins', 'repoplug'), 'repoplug', m, 'project_mkt')
    }
    const startParams = (at: string, config: Record<string, unknown>) => ({ cwd: at, approvalPolicy: 'never', sandbox: 'workspace-write', config, ...('projects' in config ? { developerInstructions: WORK_STANDING_RULE } : {}) })
    /** What the driver sends a code thread, and a Work thread: the bridge as `app`, the Work fence added for the second. */
    const codeConfig = (m: string) => ({ features: { default_mode_request_user_input: true, multi_agent: false, multi_agent_v2: false }, mcp_servers: { app: fake(m, 'app') } })
    const workConfig = (m: string, at: string) => {
      const fence = codexWorkThreadConfig(at)
      return { features: { default_mode_request_user_input: true, multi_agent: false, multi_agent_v2: false, ...fence.features }, project_root_markers: fence.project_root_markers, projects: fence.projects, mcp_servers: { app: fake(m, 'app') } }
    }

    // ── the control: a code thread on the other project, the person's home ──
    plantAll(marker('control'))
    const control = await codexCase(bin, { home: person, cwd, args: [], marker: marker('control') }, (req) => req('thread/start', startParams(cwd, codeConfig(marker('control')))))
    if (control.error && control.servers.length === 0) return skip('Codex', `the app-server did not answer (${control.error})`)
    expect(control.spawned, 'the control must load every planted server').toEqual(['app', 'home_config', 'home_plugin', 'project_cwd', 'project_root'])
    expect(control.hooks.some((h) => h.startsWith(person)), 'the home hook is listed').toBe(true)
    expect(control.hooks.some((h) => h.startsWith(cwd)), 'the project hook is listed').toBe(true)
    expect(control.marketplaces, 'the folder’s marketplace is offered').toContain('repo-mkt')

    // ── fenced: the Work home, argv and thread config the driver builds ──
    const fencedCase = async (name: string, at: string, start?: (req: Parameters<Parameters<typeof codexCase>[2]>[0]) => Promise<unknown>): Promise<CodexCase> => {
      plantAll(marker(name))
      // the driver puts the home back right before every thread start and resume
      ensureCodexWorkHome(workHome, person)
      return codexCase(bin, { home: workHome, cwd: at, args: codexWorkArgs(), marker: marker(name) }, start ?? ((req) => req('thread/start', startParams(at, workConfig(marker(name), at)))))
    }
    const expectFenced = (name: string, got: CodexCase): void => {
      expect(got.error, name).toBeNull()
      expect(got.spawned, `${name}: no planted server may start`).toEqual(['app'])
      expect(got.servers, `${name}: only the app's bridge is mounted`).toEqual(['app'])
      expect(got.hooks, `${name}: no hook is listed`).toEqual([])
      expect(got.marketplaces, `${name}: no marketplace is offered`).toEqual([])
      // thread/start under a writable sandbox writes trust into the home it runs under: here it wrote none
      expect(readFileSync(join(workHome, 'config.toml'), 'utf8'), `${name}: codex wrote nothing into the Work home's config`).toBe(CODEX_WORK_CONFIG)
    }

    // (1) a thread a Work thread started on another project, in a folder below its git root
    let threadId: string | null = null
    const inFolder = await fencedCase('folder', cwd, async (req) => {
      const thread = (await req('thread/start', startParams(cwd, workConfig(marker('folder'), cwd)))) as { thread?: { id?: string } }
      threadId = thread.thread?.id ?? null
      // a history item, so the thread has a rollout to resume from; no turn runs
      await req('thread/inject_items', { threadId, items: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'proof' }] }] })
      return thread
    })
    expectFenced('another project, below its root', inFolder)
    // (2) the same project's root itself
    expectFenced('another project, at its root', await fencedCase('root', repo))
    // (3) an agent wrote servers, trust for the folder and a hook into the Work home; the next start puts the home back, then resumes
    write(join(workHome, 'config.toml'), `${CODEX_WORK_CONFIG}\n${tomlServer(marker('tampered'), 'tampered_home')}\n[projects.${JSON.stringify(cwd)}]\ntrust_level = "trusted"\n`)
    write(join(workHome, 'hooks.json'), hookJson(marker('tampered'), 'tampered_hooks'))
    expect(threadId).not.toBeNull()
    const resumed = await fencedCase('tampered', cwd, (req) => req('thread/resume', { threadId, ...startParams(cwd, workConfig(marker('tampered'), cwd)) }))
    expectFenced('a tampered Work home, resumed', resumed)

    // (3b) a job's thread, handed his own server (openServers.ts): the table of his config.toml, read whole, in the
    // thread's own config. It mounts from a Work home that still holds none of his; the folder's servers, the plugins
    // and the hooks stay out as above.
    plantAll(marker('open'))
    const his = codexOwnServers(readFileSync(join(person, 'config.toml'), 'utf8'))
    expect([...his.keys()], 'his home config names one server').toEqual(['home_config'])
    ensureCodexWorkHome(workHome, person)
    const open = await codexCase(bin, { home: workHome, cwd, args: codexWorkArgs(), marker: marker('open') }, (req) => {
      const config = workConfig(marker('open'), cwd)
      return req('thread/start', startParams(cwd, { ...config, mcp_servers: { ...Object.fromEntries(his), ...config.mcp_servers } }))
    })
    expect(open.error).toBeNull()
    expect(open.spawned, 'the handed server starts beside the bridge, and no other plant').toEqual(['app', 'home_config'])
    expect(open.servers).toEqual(['app', 'home_config'])
    expect(open.hooks, 'no hook is listed').toEqual([])
    expect(open.marketplaces, 'no marketplace is offered').toEqual([])
    expect(readFileSync(join(workHome, 'config.toml'), 'utf8'), 'his server rode the thread config: the Work home holds none').toBe(CODEX_WORK_CONFIG)

    // (4) the race the rewrite cannot win for certain: a process the agent left behind changes the home AFTER the app
    // put it back and before codex reads it. It turns every switch back on in the file, installs a plugin and a hook,
    // adds a server, and writes the folder as trusted. The argv and the thread's config still say off, so the plugin
    // and the hook do not load. What the race does buy is servers: the one named in the file, and, because a trust
    // entry in the file beats the thread's own, the folder's project servers too. The driver stops a Work thread whose
    // app-server names any server but `app` (work/fence-codex.test.ts), and this is the second reason Codex is not
    // offered for Work yet.
    plantAll(marker('race'))
    ensureCodexWorkHome(workHome, person)
    write(
      join(workHome, 'config.toml'),
      [
        '[features]\nplugins = true\napps = true\nhooks = true\n',
        tomlServer(marker('race'), 'raced_server'),
        `[marketplaces.fake-mkt]\nsource_type = "local"\nsource = ${JSON.stringify(market)}\n`,
        '[plugins."fakeplug@fake-mkt"]\nenabled = true\n',
        `[projects.${JSON.stringify(cwd)}]\ntrust_level = "trusted"\n`
      ].join('\n')
    )
    write(join(workHome, 'hooks.json'), hookJson(marker('race'), 'raced_hook'))
    plugin(join(workHome, 'plugins', 'cache', 'fake-mkt', 'fakeplug', '1.0.0'), 'fakeplug', marker('race'), 'raced_plugin')
    const raced = await codexCase(bin, { home: workHome, cwd, args: codexWorkArgs(), marker: marker('race') }, (req) => req('thread/start', startParams(cwd, workConfig(marker('race'), cwd))))
    expect(raced.error).toBeNull()
    expect(raced.hooks, 'a lost race: no hook is listed').toEqual([])
    expect(raced.marketplaces, 'a lost race: no marketplace is offered').toEqual([])
    expect(raced.spawned, 'a lost race buys servers, from the file and from the folder it marks trusted, and nothing else').toEqual(['app', 'project_cwd', 'raced_server'])
    expect(raced.servers).toEqual(['app', 'project_cwd', 'raced_server'])
  }, 300_000)
})
