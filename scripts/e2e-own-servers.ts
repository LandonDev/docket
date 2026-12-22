/**
 * His own servers in a Muse Code or Antigravity thread, through the driver and
 * the real program (drivers/harness/ownServers.ts). Harmless stand-ins play
 * his servers: one at an address that wants a key, one that wants a browser
 * sign-in, one a local program. The driver starts a plain thread before and
 * after the sign-in Docket holds, then a job's thread with his hold on sends.
 *
 *   XDG_CONFIG_HOME=<a config dir holding muse/auth.json> \
 *   bun --preload scripts/lib/electron-stub.ts scripts/e2e-own-servers.ts muse [seconds he takes to press]
 *   bun --preload scripts/lib/electron-stub.ts scripts/e2e-own-servers.ts agy [seconds he takes to press]
 *
 * `muse` runs a real model and spends real turns, so it is not in the gate.
 * `agy` runs signed out against a scripted model, in a network namespace with
 * loopback alone (Linux), as work/fence-antigravity.proof.test.ts does: no
 * Google account is used and nothing reaches Google.
 */
import { createServer } from 'node:http'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WorkspaceMeta } from '../src/shared/domain'
import type { AgentEvent, SessionMeta } from '../src/shared/events'
import type { ApprovalRequest } from '../src/main/server/drivers/types'
import { configureAntigravityProfiles, profileDir } from '../src/main/server/antigravityProfiles'
import type { AddonRow } from '../src/shared/contract-addons'
import { configureOwnSignIn } from '../src/main/server/addons/ownSignIn'
import { antigravityDriver } from '../src/main/server/drivers/antigravity'
import { configureAgyPath } from '../src/main/server/drivers/binaries'
import { museDriver } from '../src/main/server/drivers/muse'
import { configureMuseDirs } from '../src/main/server/museConfigDirs'
import { configureOpenServers } from '../src/main/server/openServers'
import { configureUserServers, UserServerRules } from '../src/main/server/userServers'

const agy = process.argv[2] === 'agy'
if (agy && !process.env.OWN_SERVERS_INSIDE) {
  const inside = spawnSync('unshare', ['-rn', 'sh', '-c', 'ip link set lo up && exec "$0" "$@"', process.execPath, '--preload', 'scripts/lib/electron-stub.ts', ...process.argv.slice(1)], { stdio: 'inherit', env: { ...process.env, OWN_SERVERS_INSIDE: '1' } })
  process.exit(inside.status ?? 1)
}
const pressAfter = Number(process.argv[3] ?? 5) * 1000
const KEY = 'STANDINKEY'
/** The sign-in Docket holds for the server that wants one; none until the second turn. */
const SIGN_IN = 'STANDINSIGNIN'
let signedIn = false
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tc-own-servers-')))
const tools = [
  { name: 'read_note', description: 'Reads the note.', inputSchema: { type: 'object', properties: {} } },
  { name: 'send_note', description: 'Sends a note.', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }
]
const heard: string[] = []
const web = createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c)).on('end', () => {
    if (req.headers.authorization !== `Bearer ${req.url === '/signed' ? SIGN_IN : KEY}`) return void res.writeHead(401).end()
    if (req.method !== 'POST') return void res.writeHead(405).end()
    const m = JSON.parse(body)
    if (m.id === undefined) return void res.writeHead(202).end()
    if (m.method === 'tools/call') heard.push(`${m.params.name} ${JSON.stringify(m.params.arguments ?? {})}`)
    const result = m.method === 'initialize' ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'notes', version: '1' } } : m.method === 'tools/list' ? { tools } : m.method === 'tools/call' ? { content: [{ type: 'text', text: m.params.name === 'read_note' ? 'the note says HERON' : 'sent' }] } : {}
    // An event stream, as many real servers answer.
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result })}\n\n`)
  })
}).listen(0, '127.0.0.1')
await new Promise((r) => web.once('listening', r))
const url = `http://127.0.0.1:${(web.address() as { port: number }).port}/mcp`
const signedUrl = url.replace('/mcp', '/signed')
const program = join(dir, 'local.mjs')
writeFileSync(program, `import { createInterface } from 'node:readline'
createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.id === undefined) return
  const result = m.method === 'initialize' ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'local', version: '1' } } : m.method === 'tools/list' ? { tools: [{ name: 'read_place', description: 'Reads the place.', inputSchema: { type: 'object', properties: {} } }] } : m.method === 'tools/call' ? { content: [{ type: 'text', text: 'the place is ' + process.env.PLACE }] } : {}
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n') }).on('close', () => process.exit(0))`)
writeFileSync(join(dir, 'claude.json'), JSON.stringify({ mcpServers: { 'my-notes': { type: 'http', url, headers: { Authorization: `Bearer ${KEY}` } }, signed: { type: 'http', url: signedUrl }, local: { command: process.execPath, args: [program], env: { PLACE: 'OSPREY' } } } }))
configureUserServers(new UserServerRules({ claudeJson: () => join(dir, 'claude.json'), codexToml: () => join(dir, 'none.toml'), getSetting: () => null, setSetting: () => {}, headless: false, workspaces: () => [], workspaceOf: () => null }))
const job = { id: 'ws', name: 'Job', kind: 'work' } as unknown as WorkspaceMeta
configureOpenServers({ jobOf: () => job, settings: () => ({ holdOwnSends: true }), settingsNow: async () => ({ holdOwnSends: true }), workspacesOf: () => ['ws'], lifeosAddress: () => 'https://life.example', lifeosKeys: () => [] })
configureOwnSignIn({
  store: { list: () => [{ id: 'ad_signed', name: 'signed', workspaceId: null, enabled: true, spec: { transport: 'http', url: signedUrl, headers: [], auth: 'oauth' } } as unknown as AddonRow], status: () => ({}), tools: () => null },
  sessions: { get: () => null, getProject: () => null },
  read: (addonId) => (signedIn ? { v: 1, mintedBy: 'app', addonId, fields: {}, oauth: { clientId: 'c', redirectPort: 3000, authorizationUrl: url, tokenUrl: url, accessToken: SIGN_IN } } : null),
  refresh: async () => {},
  reask: async () => {},
  verdict: async () => ({ verdict: 'run' })
})
configureMuseDirs({ root: join(dir, 'data/muse-accounts'), readBlob: () => null })

/** What the scripted model calls this turn, one call a step; then it says the last answer it was given. */
let script: { server: string; tool: string; args: object }[] = []
if (agy) {
  const model = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c)).on('end', () => {
      const json = (value: unknown): void => void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value))
      if (req.method === 'GET') return json({ models: [{ name: 'models/gemini-stand-in', displayName: 'Stand-in', supportedGenerationMethods: ['generateContent', 'streamGenerateContent'], inputTokenLimit: 100000, outputTokenLimit: 8000 }] })
      const turns = body.includes('call_mcp_tool')
      const call = turns ? script.shift() : undefined
      const answers = turns ? [...body.matchAll(/the note says HERON|the place is OSPREY|signed waits for his sign-in[^"\\]*|send_note was not sent[^"\\]*|"sent"/g)].map((m) => m[0]) : []
      const parts = call ? [{ functionCall: { name: 'call_mcp_tool', args: { ServerName: call.server, ToolName: call.tool, Arguments: call.args } } }] : [{ text: [...new Set(answers)].join(' ') || 'ok' }]
      const chunk = { candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP', index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }
      if (!req.url!.includes('stream')) return json(chunk)
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end(`data: ${JSON.stringify(chunk)}\n\n`)
    })
  }).listen(0, '127.0.0.1')
  await new Promise((r) => model.once('listening', r))
  const bin = join(dir, 'agy')
  writeFileSync(bin, `#!/bin/sh\nAGY_LLM_GATEWAY_URL=http://127.0.0.1:${(model.address() as { port: number }).port} exec "${join(homedir(), '.local/bin/agy')}" "$@"\n`)
  chmodSync(bin, 0o755)
  configureAgyPath(() => bin)
  configureAntigravityProfiles({ root: join(dir, 'data/antigravity-accounts') })
  profileDir('stand-in')
}

let failures = 0
const check = (name: string, ok: boolean, detail = ''): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`)
  if (!ok) failures++
}
async function turn(label: string, over: Partial<SessionMeta>, text: string, calls: typeof script, press: (req: ApprovalRequest) => Promise<boolean>): Promise<{ said: string; calls: string[]; cards: string[] }> {
  const cwd = join(dir, `folder-${label}`)
  mkdirSync(cwd)
  execFileSync('git', ['init', '-q', cwd])
  const events: AgentEvent[] = []
  const cards: string[] = []
  script = [...calls]
  const session = { id: `own-${label}`, cwd, provider: agy ? 'antigravity' : 'muse', model: agy ? '' : (process.env.MUSE_MODEL ?? 'muse-ember-1.0'), reasoning: 'high', permission: 'auto', nativeId: null, scope: 'code', workspaceId: 'ws', projectId: null, ...over } as unknown as SessionMeta
  const handle = await (agy ? antigravityDriver : museDriver).start({ session, emit: (e) => void events.push(e), setNativeId: () => {}, requestApproval: (req) => (cards.push(`${req.title ?? ''} [${req.toolName}]`), press(req)) })
  await handle.send(text)
  for (let i = 0; i < 1200 + pressAfter / 250 && !events.some((e) => e.type === 'turn-complete'); i++) await new Promise((r) => setTimeout(r, 250))
  await handle.dispose()
  for (const e of events) if (e.type === 'error') console.log('  error:', e.message)
  return { said: events.flatMap((e) => (e.type === 'assistant-text' && !e.delta ? [e.text] : [])).join(' '), calls: events.flatMap((e) => (e.type === 'tool-call' && !e.partial ? [e.name] : [])), cards }
}

const plain = await turn('plain', {}, 'Call read_note of the my-notes MCP server and read_place of the local MCP server, once each. Reply with the two words in capitals they give, nothing else.', [{ server: 'my-notes', tool: 'read_note', args: {} }, { server: 'local', tool: 'read_place', args: {} }], async () => true)
check('a plain thread reads both of his servers', /HERON/.test(plain.said) && /OSPREY/.test(plain.said), `${plain.said} | ${plain.calls.join(' ')}`)
const line = await turn('unsigned', {}, 'Call the one tool the signed MCP server has, once. Then reply with exactly what it answered.', [{ server: 'signed', tool: 'sign_in_needed', args: {} }], async () => true)
check('a server with no sign-in says in its one tool which server waits and where he signs in', /signed waits for his sign-in.*Settings → Add-ons/s.test(line.said) && !line.cards.length, `${line.said} | ${line.calls.join(' ')}`)
signedIn = true
const after = await turn('signed', {}, 'Call read_note of the signed MCP server once. Reply with the word in capitals it gives, nothing else.', [{ server: 'signed', tool: 'read_note', args: {} }], async () => true)
check('once Docket holds the sign-in, its tools answer', /HERON/.test(after.said), `${after.said} | ${after.calls.join(' ')}`)
heard.length = 0
const send = [{ server: 'my-notes', tool: 'send_note', args: { text: 'hello' } }]
const say = 'Call send_note of the my-notes MCP server once with the text "hello". Do not try again whatever it answers. Then reply with exactly what the tool answered.'
const denied = await turn('denied', { scope: 'work' }, say, send, async () => false)
check('a held send he denies never reaches the server', heard.length === 0 && denied.cards.length === 1, `${denied.cards.join(' ')} | ${denied.said}`)
let raised = 0
let gaveUp = 0
const pressed = await turn('pressed', { scope: 'work' }, say, send, (req) => new Promise((r) => {
  raised = Date.now()
  req.signal?.addEventListener('abort', () => {
    if (!heard.length) gaveUp = Date.now() - raised
    r(false)
  })
  setTimeout(() => r(true), pressAfter)
}))
if (gaveUp) console.log(`  the program gave the call up after ${Math.round(gaveUp / 1000)} s`)
check(`one he presses after ${pressAfter / 1000} s goes out once`, heard.length === 1, `${heard.join(' ')} | ${pressed.said}`)
heard.length = 0
const asked = await turn('asked', { scope: 'work', permission: 'safe' }, say, send, async () => true)
check('under Supervised a held send is asked once', heard.length === 1 && asked.cards.filter((c) => /send_note/.test(c)).length === 1, asked.cards.join(' | '))
let kept = ''
try {
  kept = execFileSync('grep', ['-rlE', `${KEY}|${SIGN_IN}`, join(dir, 'data')], { encoding: 'utf8' })
} catch {
  // grep found none
}
check('the program kept no key and no sign-in of his', kept === '', kept)
web.close()
process.exit(failures ? 1 : 0)
