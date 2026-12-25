import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { duplexPair } from 'node:stream'
import { Client, Server, utils, type Connection, type ServerChannel } from 'ssh2'
import { ServersError } from '@shared/servers/words'
import { READY_MS, readFailure, type OpensshSignIn, type SshRun } from './signIn'

/**
 * The same `Client` where ssh cannot share a connection, as on Windows (docs/agents/servers.md "13. OpenSSH fallback and
 * import"): an ssh2 server inside this process takes the engine's channels and starts a process of the system's ssh for
 * each. One more process, with no command, stands for the connection: when it goes, all of it has dropped.
 *
 * So here each command, terminal, copy and forward signs in anew, a security key is touched for each, and a round trip
 * cannot be measured. Windows asks for the touch and the PIN in a window of its own.
 */
/** ssh's own line, from its start: what a server says before it shows a key is in that log too, inside a line of ssh's. */
export const HOST_KEY = /^debug1: Server host key: (\S+) (SHA256:\S+)/m
const OPENED = /^Authenticated to |Entering interactive session/m
const TTY = /\x1b\]docket;([^\x07]*)\x07/

export async function eachClient(o: OpensshSignIn, run: SshRun): Promise<Client> {
  const children = new Set<ChildProcess>()
  let count = 0
  const start = (more: string[], command: string[], first = false): { child: ChildProcess; log: string } => {
    const log = join(run.dir, `log${count++}`)
    // the first of a word's values counts, so these stand before the shared ones
    const own = ['-o', `StrictHostKeyChecking=${first ? 'accept-new' : 'yes'}`, '-o', 'BatchMode=yes', '-o', 'ControlMaster=no', '-o', 'ControlPath=none']
    const child = spawn(run.program, [...own, ...run.args, '-v', '-E', log, ...more, '--', run.target, ...command], { env: { ...run.env, TERM: 'xterm-256color' }, stdio: 'pipe', windowsHide: true, cwd: run.dir })
    children.add(child)
    child.once('close', () => children.delete(child))
    for (const s of [child, child.stdin, child.stdout, child.stderr]) s!.on('error', () => {})
    return { child, log }
  }
  const read = (log: string): string => {
    try {
      return readFileSync(log, 'utf8')
    } catch {
      return ''
    }
  }

  const heart = start(['-N'], [], true)
  let gone = false
  const over = new Promise<void>((resolve) => heart.child.once('close', () => ((gone = true), resolve())))
  heart.child.once('error', () => (gone = true))
  heart.child.stdout!.resume()
  heart.child.stderr!.resume()
  const until = Date.now() + (o.readyMs ?? READY_MS)
  try {
    for (;;) {
      o.signal?.throwIfAborted()
      const said = read(heart.log)
      const key = HOST_KEY.exec(said)
      if (key && !o.check({ type: key[1], fingerprint: key[2] })) throw new ServersError('host-key-changed', { on: o.on })
      if (key && OPENED.test(said)) break
      if (gone) throw readFailure(said, o.on)
      if (Date.now() > until) throw new ServersError('timed-out', { on: o.on })
      await new Promise((r) => setTimeout(r, 25))
    }
  } catch (err) {
    heart.child.kill()
    throw err
  }

  /** A shell of its own that sets a terminal's size on the server: ssh with no terminal here has no other way to say it. */
  let sizer: ChildProcess | null = null
  const size = (tty: string, cols: number, rows: number): void => {
    if (!/^\/dev\/[\w/.-]+$/.test(tty)) return
    if (!sizer) {
      sizer = start([], ['sh']).child
      sizer.stdout!.resume()
      sizer.stderr!.resume()
      sizer.once('close', () => (sizer = null))
    }
    sizer.stdin!.write(`stty rows ${rows} cols ${cols} < ${tty}\n`)
  }

  const carry = (channel: ServerChannel, more: string[], command: string[], pty: { cols: number; rows: number } | null): { child: ChildProcess; size(cols: number, rows: number): void } => {
    const { child, log } = start(more, command)
    let tty = ''
    let wanted: [number, number] | null = null
    channel.on('error', () => {})
    channel.pipe(child.stdin!)
    if (pty) {
      // its first words name the terminal, and are for us alone; what he typed before may stand in front of them
      let head: Buffer | null = Buffer.alloc(0)
      const pass = (d: Buffer): void => {
        if (!d.length || channel.write(d)) return
        child.stdout!.pause()
        channel.once('drain', () => child.stdout!.resume())
      }
      const open = (): void => {
        if (!head) return
        clearTimeout(late)
        const text = head.toString('latin1')
        const named = TTY.exec(text)
        const all = head
        head = null
        pass(named ? Buffer.concat([all.subarray(0, named.index), all.subarray(named.index + named[0].length)]) : all)
        tty = named?.[1] ?? ''
        if (tty && wanted) size(tty, ...wanted)
      }
      // a server that names none, such as Windows, is not waited for
      const late = setTimeout(open, 5_000)
      child.stdout!.on('data', (d: Buffer) => {
        if (!head) return pass(d)
        head = Buffer.concat([head, d])
        if (head.length > 4096 || TTY.test(head.toString('latin1'))) open()
      })
      child.stdout!.once('end', open)
    } else child.stdout!.pipe(channel, { end: false })
    child.stderr!.pipe(channel.stderr, { end: false })
    channel.once('close', () => child.kill())
    child.once('close', (code, signal) => {
      // 255 is ssh's own word for a connection that failed, and may be the command's too
      const lost = code === 255 && !OPENED.test(read(log))
      if (lost) channel.stderr.write(`${readFailure(read(log), o.on).words}\n`)
      if (signal) channel.exit(signal, false, '')
      else channel.exit(code ?? 255)
      channel.end()
      channel.close()
    })
    return { child, size: (cols, rows) => (tty ? size(tty, cols, rows) : (wanted = [cols, rows])) }
  }

  const server = new Server({ hostKeys: [utils.generateKeyPairSync('ed25519').private] }, (conn: Connection) => {
    conn.on('error', () => {})
    conn.on('authentication', (ctx) => ctx.accept())
    conn.on('session', (accept) => {
      const session = accept()
      let pty: { cols: number; rows: number } | null = null
      let on: ReturnType<typeof carry> | null = null
      session.on('pty', (yes, _no, info) => ((pty = { cols: info.cols, rows: info.rows }), yes?.()))
      // each ssh asks for the lent agent itself, as its own options say
      session.on('auth-agent', (yes) => yes?.())
      session.on('window-change', (yes, _no, info) => (on?.size(info.cols, info.rows), yes?.()))
      // ssh has no way to pass one on: ending it closes the channel, and the server hangs up on the command
      session.on('signal', (yes, _no, info) => (yes?.(), info.name === 'INT' && pty ? on?.child.stdin!.write('\x03') : on?.child.kill()))
      const sized = (then: string): string[] => [`stty rows ${pty!.rows} cols ${pty!.cols} 2>/dev/null; printf '\\033]docket;%s\\007' "$(tty)"; ${then}`]
      session.on('exec', (yes, _no, { command }) => void (on = carry(yes(), pty ? ['-tt'] : [], pty ? sized(command) : [command], pty)))
      session.on('shell', (yes) => void (on = carry(yes(), pty ? ['-tt'] : [], pty ? sized('exec "${SHELL:-/bin/sh}" -l') : [], pty)))
      session.on('subsystem', (yes, _no, { name }) => void (on = carry(yes(), ['-s'], [name], null)))
    })
    conn.on('tcpip', (accept, _reject, info) => {
      const host = info.destIP.includes(':') ? `[${info.destIP}]` : info.destIP
      const { child } = start(['-W', `${host}:${info.destPort}`], [])
      const channel = accept()
      channel.on('error', () => {})
      channel.pipe(child.stdin!)
      child.stdout!.pipe(channel)
      child.stderr!.resume()
      channel.once('close', () => child.kill())
      child.once('close', () => channel.close())
    })
  })
  server.on('error', () => {})

  const [near, far] = duplexPair()
  const client = new Client()
  await new Promise<void>((resolve, reject) => {
    client.on('error', reject).once('ready', resolve)
    client.connect({ sock: near, username: 'each', readyTimeout: 20_000 })
    ;(server as unknown as { injectSocket(s: unknown): void }).injectSocket(far)
  })
  void over.then(() => client.destroy())
  client.once('close', () => {
    for (const child of children) child.kill()
    far.destroy()
  })
  return client
}
