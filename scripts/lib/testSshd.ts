/**
 * Throwaway SSH servers on loopback for tests and proofs of Servers (docs/agents/servers.md "A test SSH server").
 *
 *   const sshd = await startTestSshd()
 *   connect to 127.0.0.1:sshd.port as sshd.user with sshd.userKey …
 *   await sshd.stop()
 *
 * Each has a temp folder of its own with a host key and a user key made on the spot, reads no file of the machine's
 * own ssh setup, and takes a login by that key alone as the user who runs the test. It never listens beyond 127.0.0.1.
 *
 * That login has a throwaway home, `home`: a proof that put keys on such servers once wrote them into the real
 * `~/.ssh/authorized_keys` of whoever ran it (2026-12-25). `$HOME`, the list of keys, the shell's history, and the
 * folder a shell, a command and SFTP start in are all there, and a server whose `$HOME` is not does not start. The
 * user's entry in the system still names the real one: `~name`, and what asks the system for the home, go there.
 *
 * The sshd is the system's, one process, run with `-r -D`: in an agent's shell on the box the usual re-exec of each
 * connection's child fails and every connection is reset (2026-12-24), and `-r` is what turns it off.
 *
 * A forwarded agent's socket stands in a temp folder too. Since OpenSSH 10.1 sshd puts it in `~/.ssh/agent` of the home
 * the system names: one that cannot be told another place forwards no agent here (`forwardsAgent`).
 *
 * What it cannot do, run by a user who is not root: a password login (sshd cannot check one) and another user's login.
 *
 * `delayProxy` adds a delay each way in front of any port. It holds data back and drops none, so it stands for
 * distance, not for a bad line; `cut` ends every connection through it, as a lost link does.
 */
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { ownRunFolder } from './testRunFolder'

const run = promisify(execFile)

/** Where the system keeps sshd; it must be named whole, or sshd refuses to start. */
const SSHD = ['/usr/sbin/sshd', '/usr/local/sbin/sshd', '/opt/homebrew/sbin/sshd'].find((p) => existsSync(p)) ?? null
const SFTP = ['/usr/lib/openssh/sftp-server', '/usr/libexec/sftp-server', '/usr/libexec/openssh/sftp-server', '/usr/lib/ssh/sftp-server'].find((p) => existsSync(p)) ?? null
/** Whether this machine can run one: a test skips where it cannot (`describe.skipIf(!hasSshd)`). */
export const hasSshd = SSHD !== null && process.platform !== 'win32'

export interface TestSshd {
  host: '127.0.0.1'
  port: number
  user: string
  /** its temp folder: keys, config, log */
  dir: string
  /** the login's home, in `dir`; its `.ssh/authorized_keys` is the list sshd reads */
  home: string
  /** the login's private key, as text, and its file */
  userKey: string
  userKeyFile: string
  userPublicKey: string
  /** `SHA256:…` of the host key it shows */
  hostFingerprint: string
  /** adds a public key line that may log in from now on */
  allow(publicKey: string): void
  /** takes away every key added with `allow`, and the first one with `first: true` */
  allowed(): string[]
  setAllowed(lines: string[]): void
  /** comes back on the same port with another host key, as a machine that was replaced; its open connections end */
  newHostKey(): Promise<string>
  /** whether a session on it may use the caller's agent */
  forwardsAgent: boolean
  /** what sshd wrote, for a failure's message */
  log(): string
  /** ends it and all its connections, and removes the folder; safe to call twice */
  stop(): Promise<void>
}

export interface TestSshdOptions {
  /** lines for the end of sshd_config: `AllowTcpForwarding no`; a `SetEnv` is added to the server's own */
  config?: string[]
  /** sshd reads its keys from another place than the login's home, as some machines are set up */
  keysElsewhere?: boolean
  /** leave SFTP out, as some machines do */
  noSftp?: boolean
}

const live = new Set<{ killNow(): void }>()
let hooked = false
/** A test process that ends without `stop` (a crash, a timeout's exit) leaves no sshd and no folder behind. */
function endWithProcess(): void {
  if (hooked) return
  hooked = true
  process.on('exit', () => {
    for (const s of live) s.killNow()
  })
}

export async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  await new Promise((resolve) => server.close(resolve))
  return port
}

/** Where sshd may put an agent's socket: a short path, for a socket's name has 104 letters at most. Null: only in the real home. */
async function agentLines(config: string, folder: string): Promise<string[] | null> {
  const said = await run(SSHD!, ['-V']).then((r) => r.stdout + r.stderr, (err: { stderr?: string }) => err.stderr ?? '')
  const [, major, minor] = /OpenSSH_(\d+)\.(\d+)/.exec(said) ?? []
  // one too old to say its version has them in /tmp, as every one did before 10.1
  if (!major || Number(major) < 10 || (Number(major) === 10 && Number(minor) < 1)) return ['AllowAgentForwarding yes']
  const line = `AgentSocketPath shared:${folder}`
  return run(SSHD!, ['-t', '-f', config, '-o', line.replace(' ', '=')]).then(() => ['AllowAgentForwarding yes', line], () => null)
}

/** Ends a process and all it started: each connection's sshd is a session of its own, so no process group holds them. */
function killTree(pid: number): void {
  let rows: number[][] = []
  try {
    rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().split(/\s+/).map(Number))
  } catch {
    // no ps: the listener alone
  }
  const all = [pid]
  for (let i = 0; i < all.length; i++) all.push(...rows.filter(([, parent]) => parent === all[i]).map(([child]) => child))
  for (const p of all) {
    try {
      process.kill(p, 'SIGKILL')
    } catch {
      // gone already
    }
  }
}

async function makeKey(file: string): Promise<string> {
  await run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'docket-test', '-f', file])
  return (await run('ssh-keygen', ['-l', '-E', 'sha256', '-f', `${file}.pub`])).stdout.split(' ')[1]
}

/** The one `SetEnv` line, for sshd heeds only the first: the login's own home, and what the caller sets. */
function setEnv(home: string, config: string[]): string {
  const theirs = config.filter((l) => SET_ENV.test(l)).map((l) => l.replace(SET_ENV, ''))
  const own = Object.entries({ HOME: home, HISTFILE: join(home, '.history') }).filter(([name]) => !theirs.some((t) => ` ${t}`.includes(` ${name}=`)))
  return ['SetEnv', ...own.map(([name, value]) => `${name}=${value}`), ...theirs].join(' ')
}
const SET_ENV = /^\s*SetEnv\s+/i

/** Whether the port answers as SSH does: a listener alone may be another process's. */
const answers = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const s = connect(port, '127.0.0.1')
    const done = (ok: boolean): void => {
      s.destroy()
      resolve(ok)
    }
    s.setTimeout(1000, () => done(false))
    s.once('error', () => done(false))
    s.once('data', (d) => done(d.toString('latin1').startsWith('SSH-2.0')))
  })

export async function startTestSshd(options: TestSshdOptions = {}): Promise<TestSshd> {
  if (!SSHD || !hasSshd) throw new Error('no sshd on this machine')
  endWithProcess()
  const dir = mkdtempSync(join(ownRunFolder(), 'docket-sshd-'))
  const at = (name: string): string => join(dir, name)
  // A Mac's temp path is too long for a socket's.
  const sockets = mkdtempSync(process.platform === 'linux' ? join(ownRunFolder(), 'dsshd-') : '/tmp/dsshd-')
  let agent: string[] | null = null
  const home = at('home')
  const list = options.keysElsewhere ? at('authorized_keys') : join(home, '.ssh/authorized_keys')
  const config = options.config ?? []
  let child: ChildProcess | null = null
  let stopped = false
  const killNow = (): void => {
    if (child?.pid && child.exitCode === null && child.signalCode === null) killTree(child.pid)
    for (const d of [dir, sockets]) rmSync(d, { recursive: true, force: true })
  }
  const me = { killNow }
  live.add(me)

  const log = (): string => (existsSync(at('log')) ? readFileSync(at('log'), 'utf8') : '')
  const end = async (): Promise<void> => {
    const was = child
    child = null
    if (!was?.pid || was.exitCode !== null || was.signalCode !== null) return
    const gone = new Promise((resolve) => was.once('exit', resolve))
    killTree(was.pid)
    await gone
  }
  const begin = async (port: number): Promise<boolean> => {
    writeFileSync(
      at('config'),
      [
        `Port ${port}`,
        'ListenAddress 127.0.0.1',
        `HostKey ${at('host')}`,
        `PidFile ${at('pid')}`,
        `AuthorizedKeysFile ${list}`,
        setEnv(home, config),
        // the temp folder's modes are not a home's
        'StrictModes no',
        'UsePAM no',
        'PasswordAuthentication no',
        'KbdInteractiveAuthentication no',
        'PubkeyAuthentication yes',
        ...(agent ?? ['AllowAgentForwarding no']),
        'AllowTcpForwarding yes',
        'PrintMotd no',
        'MaxStartups 100',
        ...(SFTP && !options.noSftp ? [`Subsystem sftp ${SFTP} -d ${home}`] : []),
        ...config.filter((l) => !SET_ENV.test(l)),
        // last, for sshd heeds the first it reads
        'MaxSessions 100',
        ''
      ].join('\n')
    )
    const started = spawn(SSHD, ['-r', '-D', '-f', at('config'), '-E', at('log')], { stdio: 'ignore' })
    child = started
    let failed = false
    started.once('error', () => (failed = true))
    for (let i = 0; i < 100; i++) {
      if (failed || started.exitCode !== null) return false
      if (await answers(port)) return true
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return false
  }

  /** Signs in once: nothing may run here for a login that would write into the real home. */
  const checkHome = async (port: number): Promise<void> => {
    const { stdout } = await run('ssh', ['-F', 'none', '-i', at('user'), '-p', String(port), '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', '127.0.0.1', 'echo "$HOME"'])
    const said = stdout.trim()
    const wanted = /(?:^|\s)HOME=(\S+)/.exec(setEnv(home, config))![1]
    // a command of the caller's own may put the login on a machine of its own, with a home there
    const elsewhere = config.some((l) => /^\s*ForceCommand\s/i.test(l))
    if (!said || said === userInfo().homedir || (said !== wanted && !elsewhere)) throw new Error(`the test login's home is ${said || 'unknown'}, not ${wanted}`)
  }

  try {
    mkdirSync(join(home, '.ssh'), { recursive: true, mode: 0o700 })
    // sshd starts every shell in the home the system knows; bash and zsh read these first, and leave it
    for (const file of ['.bashrc', '.profile', '.zshenv']) writeFileSync(join(home, file), 'cd\n')
    let hostFingerprint = await makeKey(at('host'))
    await makeKey(at('user'))
    const userPublicKey = readFileSync(at('user.pub'), 'utf8').trim()
    writeFileSync(list, `${userPublicKey}\n`, { mode: 0o600 })
    writeFileSync(at('config'), `HostKey ${at('host')}\n`)
    agent = await agentLines(at('config'), sockets)
    let port = 0
    // a free port may be taken before sshd binds it: another is tried
    for (let i = 0; !port && i < 5; i++) {
      const wanted = await freePort()
      if (await begin(wanted)) port = wanted
      else await end()
    }
    if (!port) throw new Error(`sshd did not start:\n${log().slice(-2000)}`)
    await checkHome(port)
    const allowed = (): string[] => readFileSync(list, 'utf8').split('\n').filter(Boolean)
    const setAllowed = (lines: string[]): void => writeFileSync(list, lines.map((l) => `${l}\n`).join(''), { mode: 0o600 })
    return {
      host: '127.0.0.1',
      port,
      user: userInfo().username,
      dir,
      home,
      userKey: readFileSync(at('user'), 'utf8'),
      userKeyFile: at('user'),
      userPublicKey,
      get hostFingerprint() {
        return hostFingerprint
      },
      allow: (line) => setAllowed([...allowed(), line.trim()]),
      allowed,
      setAllowed,
      forwardsAgent: agent !== null,
      newHostKey: async () => {
        await end()
        for (const f of ['host', 'host.pub']) rmSync(at(f), { force: true })
        hostFingerprint = await makeKey(at('host'))
        if (!(await begin(port))) throw new Error(`sshd did not come back:\n${log().slice(-2000)}`)
        return hostFingerprint
      },
      log,
      stop: async () => {
        if (stopped) return
        stopped = true
        await end()
        live.delete(me)
        killNow()
      }
    }
  } catch (err) {
    await end()
    live.delete(me)
    killNow()
    throw err
  }
}

export interface DelayProxy {
  port: number
  /** ends every connection through it, and refuses new ones until `heal` */
  cut(): void
  heal(): void
  /** bytes carried each way since the start */
  readonly carried: { up: number; down: number }
  stop(): Promise<void>
}

/**
 * A TCP proxy to 127.0.0.1:`port` that holds each piece `delayMs` in each direction: a round trip of twice that.
 * `perSecond`: the bytes it carries each way in a second, for a line a copy takes a while over.
 */
export async function delayProxy(port: number, delayMs: number, perSecond = Infinity): Promise<DelayProxy> {
  const sockets = new Set<Socket>()
  const carried = { up: 0, down: 0 }
  let shut = false
  const pipe = (from: Socket, to: Socket, way: 'up' | 'down'): void => {
    // what waits is bounded, so a fast sender feels a slow receiver through it
    let waiting = 0
    const most = Math.min(32 * 1024 * 1024, perSecond / 4)
    /** when the line has carried all it was given */
    let free = 0
    // timers of unlike lengths may ring out of turn: each lets the oldest piece go
    const held: (() => void)[] = []
    const later = (fn: () => void, bytes = 0): void => {
      const now = performance.now()
      free = Math.max(free, now) + (bytes / perSecond) * 1000
      held.push(fn)
      setTimeout(() => held.shift()!(), delayMs + free - now)
    }
    from.on('data', (data: Buffer) => {
      waiting += data.length
      if (waiting > most) from.pause()
      later(() => {
        waiting -= data.length
        if (waiting <= most / 2) from.resume()
        if (to.destroyed) return
        carried[way] += data.length
        if (!to.write(data)) {
          from.pause()
          to.once('drain', () => from.resume())
        }
      }, data.length)
    })
    from.on('end', () => later(() => to.end()))
    from.on('error', () => to.destroy())
    from.on('close', () => {
      sockets.delete(from)
      later(() => to.destroy())
    })
  }
  const server: Server = createServer({ allowHalfOpen: true }, (near) => {
    if (shut) return void near.destroy()
    const far = connect({ port, host: '127.0.0.1', allowHalfOpen: true })
    for (const s of [near, far]) {
      s.setNoDelay(true)
      sockets.add(s)
    }
    pipe(near, far, 'up')
    pipe(far, near, 'down')
  })
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const drop = (): void => {
    for (const s of sockets) s.destroy()
    sockets.clear()
  }
  return {
    port: (server.address() as { port: number }).port,
    cut: () => {
      shut = true
      drop()
    },
    heal: () => void (shut = false),
    carried,
    stop: async () => {
      drop()
      await new Promise((resolve) => server.close(resolve))
    }
  }
}
