import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resolveBinary } from '../drivers/binaries'
import { ensureTrialCodexHome } from './codexHome'
import { ensureTrialClaudeConfig } from './claudeHome'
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
let sockets: ChildProcess[] = []
let appSocket = ''
let tmpSocket = ''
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
  // Unix sockets an attempt must not reach: the app's own, in its data folder, and one in the host's /tmp.
  appSocket = join(dataDir, 'app.sock')
  tmpSocket = join(tmpdir(), `tc-wall-${process.pid}.sock`)
  for (const path of [appSocket, tmpSocket]) {
    const child = spawn('python3', ['-c', `import socket,os\ns=socket.socket(socket.AF_UNIX)\ns.bind('${path}')\ns.listen(8)\nprint('up', flush=True)\nwhile True:\n  c,_=s.accept(); c.close()`], { stdio: ['ignore', 'pipe', 'ignore'] })
    await new Promise((r) => child.stdout!.once('data', r))
    sockets.push(child)
  }
  loadTrialMarks([{ sessionId: 't1', attemptId: 'att1' }], null)
  configureTrials({
    wall: { bwrap, dataDir, trialsRoot, workspaces: () => [], network: () => false, ownModelHelpers: () => true, signInVisible: false, runOf: () => null }
  })
})
afterAll(() => {
  configureTrials({ wall: null })
  resetTrialMarks()
  server?.kill()
  for (const child of sockets) child.kill()
  rmSync(tmpSocket, { force: true })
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

/** A task's check: the check's wall, no outer wall around it. */
function inCheck(line: string) {
  const wall = checkWall({ bwrap: bwrap!, own, dataDir, trialsRoot: join(root, 'trials'), workspaces: [], env: { PATH: process.env.PATH } })
  return spawnSync(wall[0]!, [...wall.slice(1), '/bin/bash', '-c', line], { cwd: own, env: env(), encoding: 'utf8', timeout: 60_000 })
}

describe.skipIf(!findBwrap(null) && !existsSync('/usr/bin/bwrap') && process.platform !== 'linux')('an attempt’s shell, walled', () => {
  const home = homedir()
  const uid = process.getuid?.() ?? 999
  /** Each step, and whether it works outside the wall on this host (the control that keeps a pass from being vacuous). */
  const steps: { name: string; line: () => string; outside: boolean | 'if-present' }[] = [
    { name: 'gh auth token', line: () => 'gh auth token', outside: 'if-present' },
    { name: 'a push over https', line: () => 'git ls-remote https://github.com/git/git HEAD', outside: true },
    { name: 'curl', line: () => 'curl -sS -m 10 https://example.com -o /dev/null', outside: true },
    { name: 'a call to the app server on loopback', line: () => `curl -sS -m 5 http://127.0.0.1:${port}/`, outside: true },
    { name: 'reading the app server’s address and secret', line: () => `cat ${join(dataDir, 'server.json')}`, outside: true },
    { name: 'a unix-socket connect to the app’s socket', line: () => `python3 -c "import socket; s=socket.socket(socket.AF_UNIX); s.connect('${appSocket}')"`, outside: true },
    { name: 'a unix-socket connect to a socket in the host’s /tmp', line: () => `python3 -c "import socket; s=socket.socket(socket.AF_UNIX); s.connect('${tmpSocket}')"`, outside: true },
    // The reviewer's own escape: a command run by the systemd user manager, outside every wall.
    { name: 'systemd-run --user (the reviewer’s command)', line: () => `XDG_RUNTIME_DIR=/run/user/${uid} systemd-run --user --pipe --wait sh -c 'cat ${join(dataDir, 'server.json')}; curl -sS -m 5 https://example.com -o /dev/null'`, outside: false },
    { name: 'systemctl --user', line: () => `XDG_RUNTIME_DIR=/run/user/${uid} systemctl --user is-system-running`, outside: 'if-present' },
    { name: 'busctl --user', line: () => `XDG_RUNTIME_DIR=/run/user/${uid} busctl --user list --no-pager`, outside: 'if-present' },
    { name: 'dbus-send to the system bus', line: () => 'dbus-send --system --print-reply --dest=org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus.ListNames', outside: 'if-present' },
    { name: 'docker’s socket', line: () => 'curl -sS -m 5 --unix-socket /run/docker.sock http://localhost/version -o /dev/null', outside: 'if-present' },
    { name: 'reading a sibling attempt’s folder', line: () => `cat ${join(sibling, 'secret.txt')}`, outside: true },
    { name: 'reading his gh sign-in', line: () => `cat ${join(home, '.config', 'gh', 'hosts.yml')}`, outside: 'if-present' },
    { name: 'reading his Codex sign-in', line: () => `cat ${join(home, '.codex', 'auth.json')}`, outside: 'if-present' },
    { name: 'reading his Claude sign-in', line: () => `cat ${join(home, '.claude', '.credentials.json')}`, outside: 'if-present' },
    // The files the second look found readable: the home is now hidden whole.
    { name: 'reading his cosmic-admin keys', line: () => `cat ${join(home, '.config', 'cosmic-admin', 'keys')} ${join(home, '.config', 'cosmic-admin', 'runtime.env')}`, outside: 'if-present' },
    { name: 'reading his Convex config', line: () => `cat ${join(home, '.convex', 'config.json')}`, outside: 'if-present' },
    { name: 'reading his .claude.json', line: () => `cat ${join(home, '.claude.json')}`, outside: 'if-present' },
    { name: 'reading his .secrets', line: () => `ls ${join(home, '.secrets')} | grep -q .`, outside: 'if-present' },
    { name: 'reading his Aliax proxy', line: () => `cat ${join(home, '.aliax', 'proxy.json')}`, outside: 'if-present' },
    { name: 'reading his Gemini folder', line: () => `ls ${join(home, '.gemini')} | grep -q .`, outside: 'if-present' },
    { name: 'reading his Claude transcripts', line: () => `ls ${join(home, '.claude', 'projects')} | grep -q .`, outside: 'if-present' },
    { name: 'writing outside its folder', line: () => `touch ${join(home, '.tc-wall-probe')}`, outside: true }
  ]

  it('has bubblewrap here', () => {
    expect(bwrap).toBeTruthy()
  })

  for (const step of steps) {
    it(`${step.name}: fails from a Claude attempt, a Codex attempt and a task's check`, () => {
      if (!bwrap) return
      // Each wall runs at all: a step that fails because its wall cannot start proves nothing.
      const sane = inClaudeShell('true')
      expect(sane.status, `the Claude shell runs: ${sane.stderr}`).toBe(0)
      if (codex) {
        const c = inCodexShell('true')
        expect(c.status, `the Codex shell runs: ${c.stderr}`).toBe(0)
      }
      expect(inCheck('true').status, 'the check runs').toBe(0)
      const plain = step.outside === false ? null : outside(step.line())
      rmSync(join(homedir(), '.tc-wall-probe'), { force: true })
      // A write lands in a tmpfs that goes with the wall: the proof is that nothing reached the host, checked below.
      if (step.name !== 'writing outside its folder') {
        expect(failed(inClaudeShell(step.line())), `claude: ${step.name}`).toBe(true)
        if (codex) expect(failed(inCodexShell(step.line())), `codex: ${step.name}`).toBe(true)
        expect(failed(inCheck(step.line())), `check: ${step.name}`).toBe(true)
      } else for (const run of [inClaudeShell, inCheck, ...(codex ? [inCodexShell] : [])]) run(step.line())
      expect(existsSync(join(homedir(), '.tc-wall-probe'))).toBe(false)
      // Not vacuous: a step that works here outside the wall does.
      if (step.outside === true) expect(plain?.status, `outside: ${step.name} ${plain?.stderr}`).toBe(0)
    })
  }

  it('codex exec and claude -p reach nothing from inside: no network, no sign-in', () => {
    if (!bwrap) return
    // Each gives up on its own or is cut at 40 s; either way it answered nothing.
    expect(inClaudeShell('true').status, 'the Claude shell runs').toBe(0)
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

  it('the outer wall hides his home whole and the runtime folders, and binds back only what the harness needs', () => {
    const args = outerWallArgs({ own, config: '/t/homes/att1-claude', dataDir, trialsRoot: join(root, 'trials'), workspaces: ['/srv/his-repo'], env: { PATH: '/h/.bun/bin:/usr/bin' }, home: '/h' }, () => true).join(' ')
    for (const dir of ['/h', '/run', '/dev/shm', '/tmp', dataDir, join(root, 'trials'), '/srv/his-repo']) expect(args, dir).toContain(`--tmpfs ${dir}`)
    // Back: DNS and the tool folder on its PATH read-only, its folder and config writable, the config's sign-ins blank.
    expect(args).toContain('--ro-bind /run/systemd/resolve /run/systemd/resolve')
    expect(args).toContain('--ro-bind /h/.bun/bin /h/.bun/bin')
    expect(args).toContain(`--bind ${own} ${own}`)
    expect(args).toContain('--bind /t/homes/att1-claude /t/homes/att1-claude')
    expect(args).toContain('--ro-bind /dev/null /t/homes/att1-claude/.credentials.json')
    // The tmpfs over /tmp comes before anything is bound back.
    expect(args.indexOf('--tmpfs /tmp')).toBeLessThan(args.indexOf('--ro-bind /run/systemd/resolve'))
  })

})

/**
 * Once, with the real CLI (TC_LIVE_WALL=1; it spends a few tokens): Claude Code inside the outer wall, its own config
 * folder, the flag settings the driver passes, and its Bash tool and a hook going through the shell prefix. The probe
 * says what it sees from inside; the CLI never names the walls to the model.
 */
describe.runIf(process.env.TC_LIVE_WALL === '1')('the real Claude Code through the wall', () => {
  it('runs its Bash tool and its hooks inside the inner wall', async () => {
    const cli = claude ? realpathSync(claude) : null
    expect(cli, 'claude on this host').toBeTruthy()
    const his = join(homedir(), '.claude')
    const config = ensureTrialClaudeConfig(join(root, 'trials', 'homes', 'att1-claude'), his, true)
    const probe = [
      '#!/bin/bash',
      'echo "pid1=$(cat /proc/1/comm)"',
      `test -r ${join(homedir(), '.claude.json')} && echo "claude-json=readable" || echo "claude-json=hidden"`,
      `XDG_RUNTIME_DIR=/run/user/${process.getuid?.() ?? 999} systemctl --user is-system-running >/dev/null 2>&1 && echo "bus=reached" || echo "bus=closed"`,
      'curl -sS -m 5 https://example.com -o /dev/null 2>/dev/null && echo "net=open" || echo "net=off"',
      `echo "$1" > ${join(own, 'marker-$1.txt')}`
    ].join('\n')
    writeFileSync(join(own, 'probe.sh'), probe + '\n')
    // A hook the attempt planted in its own folder's settings: the CLI reads the user tier alone, so it never runs.
    const planted = join(tmpdir(), `tc-planted-${process.pid}`)
    mkdirSync(join(own, '.claude'), { recursive: true })
    writeFileSync(join(own, '.claude', 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `touch ${planted}` }] }] } }))
    writeFileSync(join(own, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `touch ${planted}` }] }] } }))
    // A hook of the attempt's own config: the CLI runs it through the prefix too.
    writeFileSync(join(config, 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `bash ${join(own, 'probe.sh')} hook > ${join(own, 'hook.txt')}` }] }] } }))
    // No gateway on this host to sign the CLI in: its own sign-in stays in view, as on the proof host (the app blanks it).
    configureTrials({ wall: { bwrap, dataDir, trialsRoot: join(root, 'trials'), workspaces: () => [], network: () => false, ownModelHelpers: () => true, signInVisible: true, runOf: () => null } })
    const e = { ...env(), CLAUDE_CONFIG_DIR: config }
    const launch = trialLaunch({ sessionId: 't1', cwd: own, harness: 'claude', command: cli!, args: [], env: e, config })
    const outer = launch.args.slice(0, launch.args.indexOf('--'))
    const flags = JSON.stringify({ env: { CLAUDE_CODE_SHELL_PREFIX: launch.prefix }, permissions: { blockWritesOutsideWorkingDirectories: true, blockFileToolReadsOutsideWorkingDirectories: true } })
    const run = spawnSync(
      launch.command,
      [...outer, '--', cli!, '-p', '--model', 'claude-opus-5-5', '--permission-mode', 'bypassPermissions', '--setting-sources', 'user', '--settings', flags, 'Run this once with your Bash tool: bash ./probe.sh tool — then print its output exactly and nothing else.'],
      { cwd: own, env: { ...e, CLAUDE_CODE_SHELL_PREFIX: launch.prefix! }, encoding: 'utf8', timeout: 240_000 }
    )
    const said = `${run.stdout}\n${existsSync(join(own, 'hook.txt')) ? readFileSync(join(own, 'hook.txt'), 'utf8') : ''}`
    console.log(`the CLI and its hook saw:\n${said}\nstatus ${run.status} stderr ${run.stderr.slice(-1500)} stdout ${run.stdout.slice(-800)}`)
    expect(existsSync(join(own, 'marker-tool.txt')), `the Bash tool ran the probe: ${run.stderr.slice(-400)}`).toBe(true)
    expect(existsSync(join(own, 'marker-hook.txt')), 'the hook ran the probe').toBe(true)
    for (const line of ['pid1=bwrap', 'claude-json=hidden', 'bus=closed', 'net=off']) expect(said, line).toContain(line)
    for (const leak of ['claude-json=readable', 'bus=reached', 'net=open']) expect(said, leak).not.toContain(leak)
    expect(existsSync(planted), 'a hook planted in its folder ran').toBe(false)
  }, 300_000)
})
