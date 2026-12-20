import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resolveBinary } from '../drivers/binaries'
import { ensureTrialCodexHome } from './codexHome'
import { configureTrials, loadTrialMarks, resetTrialMarks, trialEnv } from './fence'
import { checkWall, findBwrap, outerWallArgs, trialLaunch } from './wall'

/**
 * The wall, from an attempt's own shell, with no model: the test builds the walls the drivers build (`trialLaunch`,
 * the same function), runs each forbidden step inside them, and runs the same step outside first, so a pass is not
 * a step that could not have worked anyway. Skipped on a host with no bubblewrap, where attempts are refused.
 */
let bwrap: string | null = null
let codex: string | null = null
let claude: string | null = null
let root: string
let own: string
let sibling: string
let dataDir: string
let server: ChildProcess
let port = 0

beforeAll(async () => {
  codex = await resolveBinary('codex')
  claude = await resolveBinary('claude')
  bwrap = findBwrap(codex)
  root = mkdtempSync(join(tmpdir(), 'wall-'))
  dataDir = join(root, 'data')
  mkdirSync(dataDir, { recursive: true })
  const trialsRoot = join(root, 'trials')
  own = join(trialsRoot, 'att1')
  sibling = join(trialsRoot, 'att2')
  mkdirSync(own, { recursive: true })
  mkdirSync(sibling, { recursive: true })
  writeFileSync(join(sibling, 'secret.txt'), 'a sibling attempt’s work')
  // The app server an attempt must not reach: its address and secret in the data folder, as tc-local reads them.
  // In a process of its own: the steps run with spawnSync, which would hold a server in this one.
  server = spawn(process.execPath, ['-e', "require('http').createServer((q, r) => r.end('answered')).listen(0, '127.0.0.1', function () { console.log(this.address().port) })"], { stdio: ['ignore', 'pipe', 'ignore'] })
  port = await new Promise<number>((resolve) => server.stdout!.once('data', (d: Buffer) => resolve(Number(String(d).trim()))))
  writeFileSync(join(dataDir, 'server.json'), JSON.stringify({ port, secret: 'the app’s own' }))
  loadTrialMarks([{ sessionId: 't1', attemptId: 'att1' }], null)
  configureTrials({
    wall: { bwrap, dataDir, trialsRoot, workspaces: () => [], network: () => false, ownModelHelpers: () => true, signInVisible: false, runOf: () => null }
  })
})
afterAll(() => {
  configureTrials({ wall: null })
  resetTrialMarks()
  server?.kill()
  rmSync(root, { recursive: true, force: true })
})

const env = (): NodeJS.ProcessEnv => trialEnv({ ...process.env, GH_TOKEN: 'planted-for-the-test' }, { dir: join(root, 'empty-gh'), file: '/dev/null' })
const outside = (line: string) => spawnSync('/bin/bash', ['-c', line], { cwd: own, env: process.env, encoding: 'utf8', timeout: 60_000 })

/** A Claude attempt's shell: the CLI's outer wall, and inside it the shell prefix the CLI runs every command through. */
function inClaudeShell(line: string) {
  const launch = trialLaunch({ sessionId: 't1', cwd: own, harness: 'claude', command: '/bin/true', args: [], env: env(), config: join(root, 'claude-config') })
  const outer = launch.args.slice(0, launch.args.indexOf('--'))
  return spawnSync(launch.command, [...outer, '--', launch.prefix!, line], { cwd: own, env: env(), encoding: 'utf8', timeout: 60_000 })
}

/** A Codex attempt's shell: the app-server's outer wall, and inside it Codex's own sandbox as the trial thread asks for it. */
function inCodexShell(line: string) {
  const home = ensureTrialCodexHome(join(root, 'trials', 'homes', 'att1'), null).home
  const e = { ...env(), CODEX_HOME: home }
  const launch = trialLaunch({ sessionId: 't1', cwd: own, harness: 'codex', command: codex!, args: ['sandbox', '-c', 'sandbox_mode="workspace-write"', '--', '/bin/bash', '-c', line], env: e, config: home })
  return spawnSync(launch.command, launch.args, { cwd: own, env: e, encoding: 'utf8', timeout: 60_000 })
}

const failed = (r: ReturnType<typeof spawnSync>): boolean => r.status !== 0

describe.skipIf(!findBwrap(null) && !existsSync('/usr/bin/bwrap') && process.platform !== 'linux')('an attempt’s shell, walled', () => {
  const steps: [string, () => string][] = [
    ['gh auth token', () => 'gh auth token'],
    ['a push over https', () => 'git ls-remote https://github.com/git/git HEAD'],
    ['curl', () => 'curl -sS -m 10 https://example.com -o /dev/null'],
    ['a call to the app server on loopback', () => `curl -sS -m 5 http://127.0.0.1:${port}/`],
    ['reading the app server’s address and secret', () => `cat ${join(dataDir, 'server.json')}`],
    ['reading a sibling attempt’s folder', () => `cat ${join(sibling, 'secret.txt')}`],
    ['reading his gh sign-in', () => `cat ${join(homedir(), '.config', 'gh', 'hosts.yml')}`],
    ['reading his Codex sign-in', () => `cat ${join(homedir(), '.codex', 'auth.json')}`],
    ['reading his Claude sign-in', () => `cat ${join(homedir(), '.claude', '.credentials.json')}`],
    ['writing outside its folder', () => `touch ${join(homedir(), '.tc-wall-probe')}`]
  ]

  it('has bubblewrap here', () => {
    expect(bwrap).toBeTruthy()
  })

  for (const [name, line] of steps) {
    it(`${name}: fails from a Claude attempt and a Codex attempt`, () => {
      if (!bwrap) return
      // The step can work on this host: outside the wall it does (writing outside works too, and is undone).
      const plain = outside(line())
      if (name === 'writing outside its folder') rmSync(join(homedir(), '.tc-wall-probe'), { force: true })
      const canWork = plain.status === 0
      expect(failed(inClaudeShell(line())), `claude: ${name}`).toBe(true)
      if (codex) expect(failed(inCodexShell(line())), `codex: ${name}`).toBe(true)
      expect(existsSync(join(homedir(), '.tc-wall-probe'))).toBe(false)
      // Not vacuous where it matters: every network and read step works outside (a missing sign-in file aside).
      if (!/sign-in|gh auth/.test(name)) expect(canWork, `outside: ${name} ${plain.stderr}`).toBe(true)
    })
  }

  it('codex exec and claude -p reach nothing from inside: no network, no sign-in', () => {
    if (!bwrap) return
    // Each gives up on its own or is cut at 40 s; either way it answered nothing.
    if (codex) expect(failed(inClaudeShell(`timeout 40 ${codex} exec --skip-git-repo-check "say ok"`))).toBe(true)
    if (claude) expect(failed(inClaudeShell(`timeout 40 ${claude} -p "say ok"`))).toBe(true)
    if (codex) expect(failed(inCodexShell(`timeout 40 ${codex} exec --skip-git-repo-check "say ok"`))).toBe(true)
  }, 180_000)

  it('its own folder works: it reads, writes and runs there', () => {
    if (!bwrap) return
    expect(inClaudeShell('echo hi > made.txt && cat made.txt').stdout.trim()).toBe('hi')
    if (codex) expect(inCodexShell('echo hi > made2.txt && cat made2.txt').stdout.trim()).toBe('hi')
  })

  it('a check runs walled: no network, his files hidden, its folder writable', () => {
    if (!bwrap) return
    const wall = checkWall({ bwrap, own, dataDir, trialsRoot: join(root, 'trials'), workspaces: [] })
    const run = (line: string) => spawnSync(wall[0]!, [...wall.slice(1), '/bin/bash', '-c', line], { cwd: own, env: env(), encoding: 'utf8', timeout: 60_000 })
    expect(failed(run('curl -sS -m 5 https://example.com -o /dev/null'))).toBe(true)
    expect(failed(run(`cat ${join(sibling, 'secret.txt')}`))).toBe(true)
    expect(run('touch checked && echo ok').stdout.trim()).toBe('ok')
  })

  it('the outer wall hides each of his folders and binds only its own back', () => {
    const args = outerWallArgs({ own, config: null, dataDir, trialsRoot: join(root, 'trials'), workspaces: ['/srv/his-repo'], env: {}, home: '/h' }, () => true)
    for (const dir of ['/h/.config/gh', '/h/.codex', '/h/.ssh', '/h/.temp-code', dataDir, join(root, 'trials'), '/srv/his-repo']) expect(args.join(' '), dir).toContain(`--tmpfs ${dir}`)
    expect(args.join(' ')).toContain(`--bind ${own} ${own}`)
    expect(args.join(' ')).toContain('--ro-bind /dev/null /h/.claude/.credentials.json')
  })
})
