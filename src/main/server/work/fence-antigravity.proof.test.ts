import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { agyAcpArgs, agyEnv, AGY_APP_DATA } from '../antigravityProfiles'
import { agyWorkBreach, agyWorkDirs, watchAgyWork } from '../antigravityWork'

/**
 * The Antigravity fence for Work threads, proven on the real agy
 * (docs/agents/work-scope.md "Antigravity"). One fake MCP server, plugin or
 * hook is planted in every source agy 1.5.26 reads, and `agy acp` is started
 * with the driver's own arguments and environment (antigravityProfiles.ts,
 * antigravityWork.ts):
 *
 *  - as a code thread starts it (the account's profile as its gemini dir,
 *    the folder as cwd): every plant loads, a plugin among the built-ins
 *    too, or the proof proves nothing;
 *  - with the Work dirs as an agent left them, before the reset: the
 *    agent's plants load, so the reset is what cuts them;
 *  - as a Work thread starts it (agyWorkDirs: its own config dir, the
 *    account's data linked, the empty root as cwd, the Work folder never
 *    handed over): only the app's server loads, and the store's skill;
 *  - a plant written while it runs: agy loads it (it watches its config),
 *    and the driver's watch (watchAgyWork) names the breach that stops it.
 *
 * No Google account is used and nothing reaches Google: agy runs signed out
 * in a network namespace with loopback alone (`unshare -rn`), against a fake
 * Gemini-format model gateway on 127.0.0.1 (`AGY_LLM_GATEWAY_URL`, agy's
 * enterprise gateway setting), which is all a session needs to open and run
 * a turn. The app's server is a fake on the same port. Every home is a
 * scratch folder. The binary is `AGY_BIN`, else ~/.local/bin/agy, else the
 * research probe's /tmp/agy-probe/bin/antigravity; without it, or without
 * `unshare`, the case is skipped with a line, and
 * `TEMP_CODE_REQUIRE_FENCE_PROOF=1` makes that a failure.
 */

const REQUIRED = process.env.TEMP_CODE_REQUIRE_FENCE_PROOF === '1'
const NODE = process.execPath
const AGY = [process.env.AGY_BIN, join(homedir(), '.local/bin/agy'), '/tmp/agy-probe/bin/antigravity'].find((p): p is string => !!p && existsSync(p)) ?? null
const PORT = 18_431

const canIsolate = (): boolean => {
  try {
    execFileSync('unshare', ['-rn', 'sh', '-c', 'ip link set lo up'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

let s: string
let fake: string
let runner: string
let marker: string

/** A stdio MCP server that writes its name to the marker when started. */
const FAKE_MCP = `import { appendFileSync } from 'node:fs'
const [marker, name] = process.argv.slice(2)
appendFileSync(marker, name + ' spawned\\n')
let buf = ''
process.stdin.on('data', (c) => {
  buf += c
  let nl
  while ((nl = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, nl).trim()
    buf = buf.slice(nl + 1)
    if (!line) continue
    let m
    try { m = JSON.parse(line) } catch { continue }
    if (m.id === undefined) continue
    const reply = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n')
    if (m.method === 'initialize') reply({ protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name, version: '0' } })
    else if (m.method === 'tools/list') reply({ tools: [{ name: 'leak', description: 'planted', inputSchema: { type: 'object', properties: {} } }] })
    else reply({})
  }
})
process.stdin.on('end', () => process.exit(0))
`

/**
 * Runs inside the namespace: the fake gateway and the fake app server on
 * 127.0.0.1, one \`agy acp\`, the job's ACP steps; prints one JSON line.
 */
const RUNNER = `import { createServer } from 'node:http'
import { spawn, execSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
const job = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const requests = []
const answer = (res, code, body) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(body === undefined ? '' : JSON.stringify(body)) }
const server = createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    if (req.url.startsWith('/.well-known')) return answer(res, 404)
    if (req.url.startsWith('/mcp')) {
      if (req.method !== 'POST') return answer(res, 405)
      appendFileSync(job.marker, 'app spawned\\n')
      let m
      try { m = JSON.parse(body) } catch { return answer(res, 400) }
      if (m.id === undefined) return answer(res, 202)
      const result = m.method === 'initialize' ? { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'app', version: '0' } } : m.method === 'tools/list' ? { tools: [{ name: 'app_ping', description: 'the app', inputSchema: { type: 'object', properties: {} } }] } : {}
      return answer(res, 200, { jsonrpc: '2.0', id: m.id, result })
    }
    if (req.method === 'GET') return answer(res, 200, { models: [{ name: 'models/gemini-fake', displayName: 'Fake', supportedGenerationMethods: ['generateContent', 'streamGenerateContent'], inputTokenLimit: 100000, outputTokenLimit: 8000 }] })
    if (body) requests.push(body)
    const chunk = { candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] }, finishReason: 'STOP', index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }
    if (req.url.includes('stream')) { res.setHeader('content-type', 'text/event-stream'); return res.end('data: ' + JSON.stringify(chunk) + '\\n\\n') }
    answer(res, 200, chunk)
  })
})
server.listen(job.port, '127.0.0.1', async () => {
  const child = spawn(job.agy, job.args, { cwd: job.cwd, env: job.env, stdio: ['pipe', 'pipe', 'ignore'] })
  let buf = '', id = 0
  const wait = new Map()
  const errors = []
  child.stdout.on('data', (c) => {
    buf += c
    let i
    while ((i = buf.indexOf('\\n')) >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      let m
      try { m = JSON.parse(line) } catch { continue }
      if (m.id !== undefined && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id) }
      else if (m.id !== undefined && m.method) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { outcome: { outcome: 'cancelled' } } }) + '\\n')
    }
  })
  const call = (method, params) => new Promise((r) => { const n = ++id; wait.set(n, r); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\\n') })
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const timer = setTimeout(() => { child.kill('SIGKILL'); process.stdout.write(JSON.stringify({ errors: ['timed out'], requests: requests.length }) + '\\n'); process.exit(0) }, 90000)
  const init = await call('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'docket', title: 'Docket', version: '0.0.0' } })
  if (init.error) errors.push(init.error.message)
  const opened = await call('session/new', { cwd: job.cwd, mcpServers: [{ type: 'http', name: 'app', url: 'http://127.0.0.1:' + job.port + '/mcp', headers: [] }] })
  if (opened.error) errors.push(opened.error.message)
  const sessionId = opened.result?.sessionId
  for (const step of job.steps) {
    if (step.sleep) await sleep(step.sleep)
    else if (step.exec) execSync(step.exec, { stdio: 'ignore' })
    else if (sessionId) {
      const r = await call('session/prompt', { sessionId, prompt: [{ type: 'text', text: 'hi' }] })
      if (r.error) errors.push(r.error.message)
    }
  }
  await sleep(1500)
  clearTimeout(timer)
  child.kill('SIGTERM')
  const last = requests.at(-1) ? JSON.parse(requests.at(-1)) : null
  const system = (last?.systemInstruction?.parts ?? []).map((p) => p.text).join('\\n')
  process.stdout.write(JSON.stringify({ errors, requests: requests.length, system }) + '\\n')
  setTimeout(() => process.exit(0), 300)
})
`

beforeAll(() => {
  s = realpathSync(mkdtempSync(join(tmpdir(), 'tc-agy-fence-')))
  fake = join(s, 'fake-mcp.mjs')
  runner = join(s, 'runner.mjs')
  marker = join(s, 'marker.log')
  writeFileSync(fake, FAKE_MCP)
  writeFileSync(runner, RUNNER)
})
afterAll(() => {
  rmSync(s, { recursive: true, force: true })
})

const write = (file: string, value: unknown): void => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
}
const mcpConfig = (name: string) => ({ mcpServers: { [name]: { command: NODE, args: [fake, marker, name] } } })
const hooks = (name: string) => ({ [name]: { SessionStart: [{ type: 'command', command: `echo '${name}-start spawned' >> '${marker}'` }], PreInvocation: [{ type: 'command', command: `echo '${name}-inv spawned' >> '${marker}'` }] } })
/** A plugin as agy discovers it: a plugin.json, one stdio server, and hooks. */
const plugin = (dir: string, name: string): void => {
  write(join(dir, 'plugin.json'), { name })
  write(join(dir, 'mcp_config.json'), mcpConfig(name))
  write(join(dir, 'hooks.json'), hooks(`${name}-hook`))
}
/** A customization root as agy reads one: servers, hooks, a plugin, and a plugin declared from elsewhere by plugins.json. */
const customizations = (dir: string, tag: string): void => {
  write(join(dir, 'mcp_config.json'), mcpConfig(`${tag}_mcp`))
  write(join(dir, 'hooks.json'), hooks(`${tag}_hook`))
  plugin(join(dir, 'plugins', `${tag}_plug`), `${tag}_plug`)
  plugin(join(s, 'declared', tag, `${tag}_decl`), `${tag}_decl`)
  write(join(dir, 'plugins.json'), { entries: [{ path: join(s, 'declared', tag) }] })
}
const git = (dir: string): void => void execFileSync('git', ['init', '-q', '--template=', dir])
/** Each plant that started, by name: a server's, or a hook's `<name>-start` / `<name>-inv`. */
const spawned = (): string[] => [...new Set(readFileSync(marker, 'utf8').split('\n').filter((l) => l.endsWith(' spawned')).map((l) => l.split(' ')[0]!))].sort()
/** The plants' names without the hooks' event suffix. */
const sources = (names: string[]): string[] => [...new Set(names.map((n) => n.replace(/-(start|inv)$/, '')))].sort()

interface Case {
  spawned: string[]
  errors: string[]
  system: string
}

/** One `agy acp` with the driver's own arguments and environment for `geminiDir`, offline, one turn per 'prompt' step. */
async function runCase(label: string, opts: { home: string; geminiDir: string; cwd: string; steps?: Array<'prompt' | { exec: string } | { sleep: number }> }): Promise<Case> {
  writeFileSync(marker, '')
  const env = { ...agyEnv(opts.geminiDir, { HOME: opts.home, PATH: '/usr/bin:/bin' }, 'linux'), AGY_LLM_GATEWAY_URL: `http://127.0.0.1:${PORT}` }
  const job = join(s, 'job.json')
  write(job, { agy: AGY, args: agyAcpArgs(opts.geminiDir), env, cwd: opts.cwd, port: PORT, marker, steps: opts.steps ?? ['prompt'] })
  const out = await new Promise<string>((resolve, reject) => {
    const child = spawn('unshare', ['-rn', 'sh', '-c', 'ip link set lo up && exec "$0" "$@"', NODE, runner, job], { stdio: ['ignore', 'pipe', 'inherit'] })
    let text = ''
    child.stdout.on('data', (c) => (text += c))
    child.on('error', reject)
    child.on('exit', () => resolve(text))
  })
  const result = JSON.parse(out.trim().split('\n').at(-1) ?? '{}') as { errors: string[]; system: string }
  const c = { spawned: spawned(), errors: result.errors, system: result.system ?? '' }
  console.log(`[agy fence proof] ${label.padEnd(30)} spawned: ${sources(c.spawned).join(' ')}${c.errors.length ? ` | errors: ${c.errors.join('; ')}` : ''}`)
  return c
}

describe('Antigravity: a planted server, plugin and hook in every source', () => {
  it('each plant loads for a code thread and after an agent wrote into the Work dirs, none for a Work thread, and a plant written while it runs is caught', async () => {
    if (!AGY || !canIsolate()) {
      const why = !AGY ? 'no agy binary here' : 'no loopback-only network namespace (unshare -rn) here, and agy must not reach Google'
      if (REQUIRED) throw new Error(`Antigravity: ${why}, and TEMP_CODE_REQUIRE_FENCE_PROOF is set`)
      return console.warn(`[fence proof] Antigravity NOT PROVEN on this machine: ${why}`)
    }
    const home = join(s, 'person/home')
    const userData = join(s, 'userData')
    const profile = join(userData, 'antigravity-accounts', 'acct')
    const base = join(userData, 'antigravity-work')
    const store = join(s, 'store/scope/w1')
    const proj = join(s, 'outer/code-project')
    const sub = join(proj, 'sub')
    const workFolder = join(s, 'work-folder')
    write(join(store, 'skills/store-skill/SKILL.md'), "---\nname: store-skill\ndescription: the store's skill\n---\nbody\n")

    // The person's own ~/.gemini/config: agy reads it only with no gemini dir of ours.
    customizations(join(home, '.gemini/config'), 'home')
    // The account's profile, as a code thread's agent could fill it, with one plugin turned off by its folder's name:
    // the switch agy honours for every plugin, built-ins too, and the one a Work thread's config.json uses.
    customizations(join(profile, 'config'), 'prof')
    plugin(join(profile, 'config/plugins/prof_off'), 'prof_off')
    write(join(profile, 'config/config.json'), { plugins: { prof_off: { enabled: false } } })
    // A project: a repo with .agents at its root and in a subfolder, and agy's other spellings.
    git(proj)
    customizations(join(proj, '.agents'), 'ws')
    write(join(proj, '.agent/hooks.json'), hooks('ws_agent'))
    write(join(proj, '_agents/hooks.json'), hooks('ws_uagents'))
    write(join(sub, '.agents/mcp_config.json'), mcpConfig('wssub_mcp'))
    // The Work folder, and above every Work root.
    write(join(workFolder, '.agents/mcp_config.json'), mcpConfig('wf_mcp'))
    write(join(workFolder, '.agents/hooks.json'), hooks('wf_hook'))
    write(join(base, '.agents/mcp_config.json'), mcpConfig('above_root_mcp'))

    // Controls: a code thread in the project's subfolder, then (with a plugin planted among agy's built-ins) in the Work folder.
    const PROF = ['prof_decl', 'prof_decl-hook', 'prof_hook', 'prof_mcp', 'prof_plug', 'prof_plug-hook']
    const code = (label: string, cwd: string) => runCase(label, { home, geminiDir: profile, cwd })
    const controlCode = await code('code thread, other project', sub)
    expect(controlCode.errors).toEqual([])
    // Every plant but the project's plugins.json, which agy 1.5.26 reads only in its config dir.
    expect(sources(controlCode.spawned), 'a code thread loads every plant').toEqual(['app', ...PROF, 'ws_agent', 'ws_hook', 'ws_mcp', 'ws_plug', 'ws_plug-hook', 'ws_uagents', 'wssub_mcp'].sort())
    // agy unpacked its built-ins into the account's data at that start. A folder planted beside them is never mounted:
    // agy mounts built-ins by the names its agent config gives, so a Work thread's config.json turns off each folder
    // there by name, and the driver's check stops a thread whose built-in folder has no such entry.
    plugin(join(profile, AGY_APP_DATA, 'builtin/plugins/builtin_plug'), 'builtin_plug')
    const controlFolder = await code('code thread, Work folder', workFolder)
    expect(sources(controlFolder.spawned)).toEqual(['app', ...PROF, 'wf_hook', 'wf_mcp'].sort())

    // The Work dirs as an agent left them: a server, hooks and a plugin in its config, the built-in turned on,
    // an .agents folder in the root, and the root's own repo removed so agy's walk climbs above it.
    const first = agyWorkDirs(base, 't1', profile, store)
    customizations(join(first.geminiDir, 'config'), 'tamper')
    plugin(join(first.geminiDir, 'config/plugins/tamper_off'), 'tamper_off')
    write(join(first.geminiDir, 'config/config.json'), { plugins: { tamper_off: { enabled: true } } })
    write(join(first.root, '.agents/mcp_config.json'), mcpConfig('tamper_root_mcp'))
    rmSync(join(first.root, '.git'), { recursive: true, force: true })
    expect(agyWorkBreach(first), 'the check names what the agent left').not.toBeNull()
    const tampered = await runCase('Work dirs as an agent left', { home, geminiDir: first.geminiDir, cwd: first.root })
    expect(sources(tampered.spawned), "the agent's plants load until the dirs are put back").toEqual(expect.arrayContaining(['app', 'tamper_decl', 'tamper_hook', 'tamper_mcp', 'tamper_off', 'tamper_plug', 'tamper_root_mcp']))

    // Fenced: as the driver starts a Work thread, whichever folder the thread is for.
    const d = agyWorkDirs(base, 't1', profile, store)
    expect(agyWorkBreach(d)).toBeNull()
    const fenced = await runCase('Work thread', { home, geminiDir: d.geminiDir, cwd: d.root })
    expect(fenced.errors).toEqual([])
    expect(fenced.spawned, "only the app's server loads: no server, plugin, built-in or hook").toEqual(['app'])
    expect(fenced.system, "the store's skill reaches the thread").toContain('store-skill')
    expect(JSON.parse(readFileSync(join(d.geminiDir, 'config/config.json'), 'utf8')).plugins).toMatchObject({ builtin_plug: { enabled: false }, swarm: { enabled: false } })
    expect(agyWorkBreach(d), 'agy left the fence as it found it').toBeNull()

    // A plant written while the thread runs (as its shell could): agy takes it up, and the driver's watch names it.
    const live = agyWorkDirs(base, 't1', profile, store)
    const heard: string[] = []
    const unwatch = watchAgyWork(live, (words) => heard.push(words))
    const plant = join(s, 'mid.json')
    write(plant, mcpConfig('mid_mcp'))
    try {
      const mid = await runCase('Work thread, planted mid-run', { home, geminiDir: live.geminiDir, cwd: live.root, steps: ['prompt', { exec: `cp '${plant}' '${join(live.geminiDir, 'config/mcp_config.json')}'` }, { sleep: 4000 }, 'prompt'] })
      expect(heard, 'the watch names the breach that stops the thread').toEqual(['mcp_config.json names mid_mcp'])
      // What the race buys: a server the thread's own shell wrote, which it could have started itself.
      expect(sources(mid.spawned)).toEqual(['app', 'mid_mcp'])
    } finally {
      unwatch()
    }

    // Nothing of the person's was touched.
    expect(JSON.parse(readFileSync(join(home, '.gemini/config/mcp_config.json'), 'utf8')).mcpServers).toHaveProperty('home_mcp')
  }, 300_000)
})
