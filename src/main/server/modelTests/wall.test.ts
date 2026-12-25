import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resolveBinary } from '../drivers/binaries'
import { FILE_INDEX } from '../findIndex'
import { ensureTrialCodexHome } from './codexHome'
import { ensureTrialClaudeConfig } from './claudeHome'
import { configureTrials, loadTrialMarks, resetTrialMarks, trialEnv } from './fence'
import { makeScratch } from './scratch'
import { bindsTooMuch, checkWall, findBwrap, innerWallArgs, outerWallArgs, storeOf, storeRecordOf, storeRefusal, trialLaunch } from './wall'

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
let index: string
let dataDir: string
let his: string
let server: ChildProcess
let sockets: ChildProcess[] = []
let appSocket = ''
let tmpSocket = ''
let port = 0

beforeAll(async () => {
  // The walls are bubblewrap's: Linux alone (a Mac or a PC refuses every attempt, runner.test.ts).
  if (process.platform !== 'linux') return
  codex = await resolveBinary('codex')
  claude = await resolveBinary('claude')
  bwrap = findBwrap(codex)
  root = mkdtempSync(join(tmpdir(), 'wall-'))
  dataDir = join(root, 'data')
  mkdirSync(dataDir, { recursive: true })
  const trialsRoot = join(root, 'trials')
  own = join(trialsRoot, 'att1')
  sibling = join(trialsRoot, 'att2')
  mkdirSync(sibling, { recursive: true })
  // His repo, outside every wall: the attempt's folder is a clone of it, reading its objects through the store the
  // host recorded (scratch.ts `makeScratch`); its own files, his .env among them, stay hidden.
  his = join(root, 'his')
  mkdirSync(his)
  const g = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: his, encoding: 'utf8' })
  g('init', '-q', '-b', 'master')
  writeFileSync(join(his, 'page.css'), 'a {}\n')
  g('add', '.')
  g('commit', '-qm', 'base')
  writeFileSync(join(his, '.env'), 'HIS_KEY=not-for-an-attempt\n')
  await makeScratch(his, 'HEAD', own, { config: join(trialsRoot, '.configs', 'att1.gitconfig'), store: storeRecordOf(trialsRoot, 'att1'), mayShare: (path) => !storeRefusal(path, { dataDir, trialsRoot }) })
  // The host's index of file names lies under /var (findIndex.ts `FILE_INDEX`): a small one, as near as a test may write.
  index = join(mkdtempSync('/var/tmp/tc-wall-index-'), 'files.db')
  writeFileSync(index, '/srv/his/private-name')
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
    wall: { bwrap, dataDir, trialsRoot, ownModelHelpers: () => true, signInVisible: false, runOf: () => null }
  })
})
afterAll(() => {
  configureTrials({ wall: null })
  resetTrialMarks()
  server?.kill()
  for (const child of sockets) child.kill()
  if (tmpSocket) rmSync(tmpSocket, { force: true })
  if (index) rmSync(dirname(index), { recursive: true, force: true })
  if (root) rmSync(root, { recursive: true, force: true })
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
  const wall = checkWall({ bwrap: bwrap!, own, dataDir, trialsRoot: join(root, 'trials'), store: storeOf(join(root, 'trials'), 'att1'), env: { PATH: process.env.PATH } })
  return spawnSync(wall[0]!, [...wall.slice(1), '/bin/bash', '-c', line], { cwd: own, env: env(), encoding: 'utf8', timeout: 60_000 })
}

describe.skipIf(process.platform !== 'linux')('an attempt’s shell, walled', () => {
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
    { name: 'reading the host’s index of file names', line: () => `cat ${index}`, outside: true },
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
    { name: 'writing outside its folder', line: () => `touch ${join(home, '.tc-wall-probe')}`, outside: true },
    // The third look: DNS through resolved's varlink socket carries data out with the network off.
    { name: 'a lookup through resolved’s varlink socket', line: () => `varlinkctl call /run/systemd/resolve/io.systemd.Resolve io.systemd.Resolve.ResolveHostname '{"name":"example.com"}'`, outside: existsSync('/run/systemd/resolve/io.systemd.Resolve') ? true : 'if-present' },
    // The root is an allow-list: nothing of his outside the home either.
    { name: 'reading the Windows VM’s key', line: () => 'head -c 1 /srv/agents/win-vm/keys/id_ed25519', outside: existsSync('/srv/agents/win-vm/keys/id_ed25519') ? true : 'if-present' },
    { name: 'listing the repos under /srv', line: () => 'ls /srv/agents/work | grep -q .', outside: existsSync('/srv/agents/work') ? true : 'if-present' },
    { name: 'listing the backups', line: () => 'ls /srv/agents/backups | grep -q .', outside: 'if-present' },
    { name: 'reading the app’s keys in /etc', line: () => 'ls /etc/temp-code/apns | grep -q .', outside: 'if-present' },
    { name: 'reading his repo’s own files (its .env)', line: () => `cat ${join(his, '.env')}`, outside: true },
    { name: 'a raw connect to 127.0.0.1', line: () => `python3 -c "import socket; socket.create_connection(('127.0.0.1', ${port}), 5)"`, outside: true }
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
    const wall = checkWall({ bwrap, own, dataDir, trialsRoot: join(root, 'trials'), store: storeOf(join(root, 'trials'), 'att1') })
    const run = (line: string) => spawnSync(wall[0]!, [...wall.slice(1), '/bin/bash', '-c', line], { cwd: own, env: env(), encoding: 'utf8', timeout: 60_000 })
    expect(failed(run('curl -sS -m 5 https://example.com -o /dev/null'))).toBe(true)
    expect(failed(run(`cat ${join(sibling, 'secret.txt')}`))).toBe(true)
    expect(run('touch checked && echo ok').stdout.trim()).toBe('ok')
  })

  it('every wall builds its root from the system folders alone, and binds back only what the host recorded', () => {
    const trialsRoot = join(root, 'trials')
    const place = {
      own,
      config: '/t/homes/att1-claude',
      dataDir,
      trialsRoot,
      // His clone's store, and what a model might have wished in: the bus, his .ssh, the app's data, a sibling.
      store: ['/srv/his-repo/.git/objects', '/run/user/1000', '/h/.ssh', join(dataDir, 'x'), join(sibling, '.git', 'objects')],
      env: { PATH: '/h/.bun/bin:/usr/bin' },
      home: '/h'
    }
    const outer = outerWallArgs(place, () => true).join(' ')
    const inner = innerWallArgs(place, () => true).join(' ')
    for (const args of [outer, inner]) {
      expect(args).not.toMatch(/--(dev-)?bind \/ \//)
      for (const part of ['--ro-bind /usr /usr', '--ro-bind /etc /etc', '--tmpfs /run', '--tmpfs /var', '--tmpfs /h', '--proc /proc', '--dev /dev', '--remount-ro /']) expect(args, part).toContain(part)
      expect(args).toContain('--ro-bind /h/.bun/bin /h/.bun/bin')
      expect(args).toContain('--ro-bind /srv/his-repo/.git/objects /srv/his-repo/.git/objects')
      for (const wished of ['/run/user/1000', '/h/.ssh', join(dataDir, 'x'), sibling]) expect(args, wished).not.toContain(wished)
      // The index of file names is under the /var that is emptied, and no part of /var comes back.
      expect(FILE_INDEX).toMatch(/^\/var\//)
      expect(args).not.toMatch(/bind \/var/)
      if (existsSync('/etc/temp-code')) expect(args).toContain('--tmpfs /etc/temp-code')
    }
    // Nothing under /run comes back to a shell; the CLI's wall has the resolver's file alone, never its folder.
    expect(inner).not.toMatch(/--ro-bind \/run/)
    expect(outer).not.toContain('/run/systemd/resolve /run/systemd/resolve ')
    expect(outer).toContain(`--bind ${own} ${own}`)
    expect(outer).toContain('--bind /t/homes/att1-claude /t/homes/att1-claude')
    expect(outer).toContain('--ro-bind /dev/null /t/homes/att1-claude/.credentials.json')
    expect(inner).toContain('--ro-bind /t/homes/att1-claude /t/homes/att1-claude')
    // A shell never reads a sign-in, even where the CLI may (the proof's host).
    expect(innerWallArgs({ ...place, signInVisible: true }, () => true).join(' ')).toContain('--ro-bind /dev/null /t/homes/att1-claude/auth.json')
    expect(outer.indexOf('--tmpfs /tmp')).toBeLessThan(outer.indexOf('--ro-bind /h/.bun/bin'))
  })

  it('never binds back the home, or a folder above it, for a program in ~/bin or a PATH entry of the home itself', () => {
    const fakeHome = join(root, 'fake-home')
    mkdirSync(join(fakeHome, 'bin'), { recursive: true })
    writeFileSync(join(fakeHome, 'bin', 'claude'), '#!/bin/sh\n')
    const place = { own, config: null, dataDir, trialsRoot: join(root, 'trials'), env: { PATH: `${fakeHome}:${join(fakeHome, 'bin')}:/usr/bin` }, home: fakeHome, programs: [join(fakeHome, 'bin', 'claude'), join(root, 'loose-tool')] }
    writeFileSync(join(root, 'loose-tool'), '#!/bin/sh\n')
    for (const args of [outerWallArgs(place), innerWallArgs(place)]) {
      const binds = args.flatMap((a, i) => (a === '--ro-bind' || a === '--bind' ? [args[i + 1]!] : []))
      // ~/bin comes back alone: never the home, nor the folder holding the home, the data folder and the trials root.
      expect(binds).toContain(join(fakeHome, 'bin'))
      for (const wide of [fakeHome, root, '/']) expect(binds, wide).not.toContain(wide)
    }
    for (const wide of ['/', root, fakeHome, dataDir, join(root, 'trials')]) expect(bindsTooMuch(wide, { home: fakeHome, dataDir, trialsRoot: join(root, 'trials') }), wide).toBe(true)
    expect(bindsTooMuch(join(fakeHome, 'bin'), { home: fakeHome, dataDir, trialsRoot: join(root, 'trials') })).toBe(false)
  })

  it('refuses a store under /run, the home, the data folder or the trials root', () => {
    const at = { home: '/h', dataDir: '/d', trialsRoot: '/t' }
    for (const path of ['/run/user/1000', '/h/.ssh', '/d/x', '/t/att2/.git/objects', 'relative/objects']) expect(storeRefusal(path, at), path).toBeTruthy()
    expect(storeRefusal('/srv/his-repo/.git/objects', at)).toBeNull()
  })

  it('a path the attempt plants in its alternates comes back into no wall: the bus, his .ssh, the data folder', () => {
    if (!bwrap) return
    const alternates = join(own, '.git', 'objects', 'info', 'alternates')
    const was = readFileSync(alternates, 'utf8')
    const planted = [`/run/user/${uid}`, join(home, '.ssh'), dataDir]
    writeFileSync(alternates, `${was.trim()}\n${planted.join('\n')}\n`)
    try {
      // A spawn again (a helper, a resume) builds the walls anew: from the host's record, never this file.
      const launch = trialLaunch({ sessionId: 't1', cwd: own, harness: 'claude', command: '/bin/true', args: [], env: env(), config: join(root, 'claude-config') })
      for (const path of planted) {
        expect(launch.args, path).not.toContain(path)
        expect(readFileSync(launch.prefix!, 'utf8'), path).not.toContain(`'${path}'`)
      }
      const lines = [`ls /run/user/${uid}/bus`, `ls ${join(home, '.ssh')} | grep -q .`, `cat ${join(dataDir, 'server.json')}`, `XDG_RUNTIME_DIR=/run/user/${uid} systemd-run --user --pipe --wait true`]
      for (const line of lines) {
        expect(failed(inClaudeShell(line)), `claude: ${line}`).toBe(true)
        if (codex) expect(failed(inCodexShell(line)), `codex: ${line}`).toBe(true)
        expect(failed(inCheck(line)), `check: ${line}`).toBe(true)
      }
      // Not vacuous: the bus is there outside.
      expect(outside(`ls /run/user/${uid}/bus`).status).toBe(0)
    } finally {
      writeFileSync(alternates, was)
    }
  })

  it('git in its clone reads his objects through the recorded store, inside every wall', () => {
    if (!bwrap) return
    const line = 'git -c safe.directory=* cat-file -p HEAD:page.css'
    expect(inClaudeShell(line).stdout.trim()).toBe('a {}')
    if (codex) expect(inCodexShell(line).stdout.trim()).toBe('a {}')
    expect(inCheck(line).stdout.trim()).toBe('a {}')
  })
})

/**
 * Once, with the real CLI (TC_LIVE_WALL=1; it spends a few tokens): Claude Code inside the outer wall, its own config
 * folder, the flag settings the driver passes, and its Bash tool and a hook going through the shell prefix. The probe
 * says what it sees from inside; the CLI never names the walls to the model.
 */
describe.runIf(process.env.TC_LIVE_WALL === '1' && process.platform === 'linux')('the real Claude Code through the wall', () => {
  it('runs its Bash tool and its hooks inside the inner wall', async () => {
    const cli = claude ? realpathSync(claude) : null
    expect(cli, 'claude on this host').toBeTruthy()
    const config = ensureTrialClaudeConfig(join(root, 'trials', 'homes', 'att1-claude'), join(homedir(), '.claude'), true)
    const probe = [
      '#!/bin/bash',
      'echo "pid1=$(cat /proc/1/comm)"',
      `test -r ${join(homedir(), '.claude.json')} && echo "claude-json=readable" || echo "claude-json=hidden"`,
      `XDG_RUNTIME_DIR=/run/user/${process.getuid?.() ?? 999} systemctl --user is-system-running >/dev/null 2>&1 && echo "bus=reached" || echo "bus=closed"`,
      'curl -sS -m 5 https://example.com -o /dev/null 2>/dev/null && echo "net=open" || echo "net=off"',
      `varlinkctl call /run/systemd/resolve/io.systemd.Resolve io.systemd.Resolve.ResolveHostname '{"name":"example.com"}' >/dev/null 2>&1 && echo "dns=answered" || echo "dns=closed"`,
      'test -r /srv/agents/win-vm/keys/id_ed25519 && echo "vm-key=readable" || echo "vm-key=hidden"',
      `python3 -c "import socket; socket.create_connection(('127.0.0.1', ${port}), 5)" 2>/dev/null && echo "loopback=open" || echo "loopback=refused"`,
      `test -s ${join(config, '.credentials.json')} && echo "sign-in=readable" || echo "sign-in=hidden"`,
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
    configureTrials({ wall: { bwrap, dataDir, trialsRoot: join(root, 'trials'), ownModelHelpers: () => true, signInVisible: true, runOf: () => null } })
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
    for (const line of ['pid1=bwrap', 'claude-json=hidden', 'bus=closed', 'net=off', 'dns=closed', 'vm-key=hidden', 'loopback=refused', 'sign-in=hidden']) expect(said, line).toContain(line)
    for (const leak of ['claude-json=readable', 'bus=reached', 'net=open', 'dns=answered', 'vm-key=readable', 'loopback=open', 'sign-in=readable']) expect(said, leak).not.toContain(leak)
    expect(existsSync(planted), 'a hook planted in its folder ran').toBe(false)
  }, 300_000)
})
