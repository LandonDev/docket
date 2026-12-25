/**
 * What scripts/e2e-servers-speed.ts measures with: one checkout's service and host as processes of their own, a window's
 * socket without the window, and the same key pressed through plain SSH.
 */
import { execFile, fork, spawn, type ChildProcess } from 'node:child_process'
import { connect } from 'node:net'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { build as bundle, type Plugin as BundlePlugin } from 'esbuild'
import { Client, type ClientChannel } from 'ssh2'
import { build, type Plugin } from 'vite'
import type { ServersState, ServerTerminal, StreamOpenAnswer } from '../../src/shared/contract-servers'
import { decodeFrame, encodeFrame, SERVER_STREAM_PATH, SERVER_STREAM_PROTOCOL, type StreamFrame } from '../../src/shared/servers/wire'
import { directIconImports } from '../lib/iconImports'
import { SERVICE_EXTERNAL } from '../lib/serversServiceBuild'
import type { TestSshd } from '../lib/testSshd'

export const root = resolve(import.meta.dirname, '../..')
export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
export const run = promisify(execFile)
export async function time(fn: () => Promise<unknown>): Promise<number> {
  const from = performance.now()
  await fn()
  return performance.now() - from
}

export interface Files {
  host: string
  page: string
}
/** The two processes' code and the page's, of one checkout. The helpers are this checkout's; what they import of `src` is the other's. */
export async function make(tree: string, out: Files, page: boolean): Promise<Files> {
  const alias = { '@renderer': join(tree, 'src/renderer/src'), '@aliax': join(tree, 'src/renderer/src/aliax'), '@server/shared': join(tree, 'src/shared'), '@shared': join(tree, 'src/shared') }
  const theirs = (p: string): string | null => (tree !== root && p.startsWith(`${root}/src/`) ? tree + p.slice(root.length) : null)
  const nodeSide: BundlePlugin = {
    name: 'tree',
    setup: (b) =>
      void b.onResolve({ filter: /^\.{1,2}\// }, (a) => {
        const p = theirs(resolve(a.resolveDir, a.path))
        return p ? b.resolve(`./${basename(p)}`, { resolveDir: dirname(p), kind: a.kind }) : null
      })
  }
  const webSide: Plugin = {
    name: 'tree',
    enforce: 'pre',
    resolveId(id, from) {
      const p = from && id.startsWith('.') ? theirs(resolve(dirname(from), id)) : null
      return p ? this.resolve(p, from, { skipSelf: true }) : null
    }
  }
  await bundle({ absWorkingDir: root, entryPoints: ['scripts/servers-terminal/host.ts'], outfile: out.host, bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'error', minify: true, keepNames: true, alias: { '@shared': alias['@shared'] }, external: SERVICE_EXTERNAL, plugins: [nodeSide] })
  if (page)
    await build({ configFile: false, logLevel: 'error', root: join(root, 'scripts/servers-terminal'), base: './', worker: { format: 'es' }, resolve: { alias }, plugins: [webSide, directIconImports(), react(), tailwindcss()], build: { outDir: out.page, emptyOutDir: true, minify: false } })
  return out
}

export interface Cost {
  /** percent of one core */
  cpu: number
  seconds: number
  writes: number
  pushes: number
  pushed: number
}
export interface Memory {
  held: number
  given: number
}
interface Proc {
  child: ChildProcess
  port: number
  ids: Record<string, string>
  ask<T>(what: 'memory' | 'cost'): Promise<T>
}
function start(file: string, args: string[]): Promise<Proc> {
  const child = fork(file, args, { execPath: 'node', execArgv: ['--expose-gc', '--no-warnings'], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] })
  const ask = <T>(what: string): Promise<T> =>
    new Promise((done) => {
      child.on('message', function got(m: Record<string, T>) {
        if (!(what in m)) return
        child.off('message', got)
        done(m[what]!)
      })
      child.send(what)
    })
  return new Promise((done, fail) => {
    child.once('exit', (code) => fail(new Error(`${args[0]} ended with ${code}`)))
    child.on('message', (m: { ready?: boolean; port?: number; ids?: Record<string, string> }) => m.ready && done({ child, port: m.port ?? 0, ids: m.ids ?? {}, ask }))
  })
}
async function end({ child }: Proc): Promise<void> {
  const gone = new Promise((r) => child.once('exit', r))
  if (child.connected) child.disconnect()
  await Promise.race([gone, wait(5_000)])
  child.kill('SIGKILL')
}

export interface Watching {
  on(f: ((f: StreamFrame) => void) | null): void
  send(f: StreamFrame): void
  close(): void
}

/** One checkout's service and host, up for one turn. */
export class Side {
  private constructor(
    readonly whose: string,
    readonly service: Proc,
    readonly host: Proc
  ) {}
  static async open(files: Files, whose: string, socket: string, servers: { name: string; port: number; user: string; userKey: string }[]): Promise<Side> {
    const service = await start(files.host, ['service', socket, JSON.stringify(servers)])
    return new Side(whose, service, await start(files.host, ['host', socket, files.page]))
  }
  async close(): Promise<void> {
    await end(this.host)
    await end(this.service)
  }
  id = (name: string): string => this.service.ids[name]!
  call = async <T>(method: string, params: unknown): Promise<T> => {
    const said = (await fetch(`http://127.0.0.1:${this.host.port}/call`, { method: 'POST', body: JSON.stringify({ method, params }) }).then((r) => r.json())) as { result: T; error?: string }
    if (said.error) throw new Error(`${method}: ${said.error}`)
    return said.result
  }
  state = (): Promise<ServersState> => this.call('servers.state', {})
  open = (name: string, cols = 120, rows = 30): Promise<ServerTerminal> => this.call('servers.terminal.open', { serverId: this.id(name), cols, rows })
  type = (id: string, text: string): Promise<unknown> => this.call('servers.terminal.type', { terminalId: id, text })
  shut = (id: string): Promise<unknown> => this.call('servers.terminal.close', { terminalId: id })
  /** `count` terminals of `name` that print without end. */
  async flood(name: string, count: number): Promise<string[]> {
    const ids: string[] = []
    for (let i = 0; i < count; i++) {
      const t = await this.open(name)
      ids.push(t.id)
      await this.type(t.id, `yes "$(seq 1 30 | tr '\\n' ' ')"\r`)
    }
    await wait(1_000)
    return ids
  }
  /** A window's socket on a terminal, without the window. */
  async watch(terminalId: string, port = this.host.port): Promise<Watching> {
    const a = await this.call<StreamOpenAnswer>('servers.terminal.attach', { terminalId, drive: true })
    const ws = new WebSocket(`ws://127.0.0.1:${port}${SERVER_STREAM_PATH}${a.stream}?ticket=${a.ticket}`, [SERVER_STREAM_PROTOCOL])
    ws.binaryType = 'arraybuffer'
    let heard: ((f: StreamFrame) => void) | null = null
    const early: StreamFrame[] = []
    ws.onmessage = (e) => {
      const f = decodeFrame(new Uint8Array(e.data as ArrayBuffer))
      if (!f) return
      if (f.type === 'output') ws.send(encodeFrame({ type: 'ack', upTo: f.seq + f.bytes.length }))
      if (heard) heard(f)
      else early.push(f)
    }
    await new Promise((r, no) => ((ws.onopen = r), (ws.onerror = no)))
    return {
      on: (fn) => {
        heard = fn
        if (fn) for (const f of early.splice(0)) fn(f)
      },
      send: (f) => ws.send(encodeFrame(f)),
      close: () => ws.close()
    }
  }
}

// ── plain SSH, on the same links ──────────────────────────────────────────

export const options = (s: TestSshd): string[] => ['-F', 'none', '-i', s.userKeyFile, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR']
export const ssh = (s: TestSshd, port: number): string[] => [...options(s), '-p', String(port), `${s.user}@127.0.0.1`]

/** One shared connection, as a careful hand sets OpenSSH up: what comes after it signs in to nothing. */
export async function sharedSsh(s: TestSshd, port: number, socket: string): Promise<{ args: string[]; stop(): void }> {
  const master = spawn('ssh', ['-MN', '-S', socket, ...ssh(s, port)], { stdio: 'ignore' })
  const args = ['-F', 'none', '-S', socket]
  for (let i = 0; i < 200; i++) {
    if (await run('ssh', [...args, '-O', 'check', 'x']).then(() => true, () => false)) return { args, stop: () => void master.kill() }
    await wait(25)
  }
  throw new Error('the shared connection did not come')
}
/** Milliseconds until `ssh` in a terminal says its first word. */
export async function sshPrompt(args: string[]): Promise<number> {
  const from = performance.now()
  const child = spawn('ssh', args, { stdio: ['pipe', 'pipe', 'ignore'] })
  await new Promise<void>((r) => child.stdout.once('data', () => r()))
  const ms = performance.now() - from
  child.kill()
  return ms
}
export async function sftp(s: TestSshd, port: number, line: string): Promise<void> {
  const child = spawn('sftp', [...options(s), '-q', '-P', String(port), '-b', '-', `${s.user}@127.0.0.1`], { stdio: ['pipe', 'ignore', 'inherit'] })
  child.stdin.end(`${line}\n`)
  await new Promise<void>((r, no) => child.once('exit', (code) => (code ? no(new Error(`sftp ended with ${code}`)) : r())))
}

// ── a key and its echo ────────────────────────────────────────────────────

export interface Echo {
  press(): Promise<void>
  close(): void
}
/** `cat` says nothing of its own: what comes back is the far side's terminal, a round trip and no program. */
const QUIET = 'PS1=; stty -icanon; printf ready; cat >/dev/null'

/** `ssh -tt`: what a terminal of his own would have. */
export async function openSshEcho(s: TestSshd, port: number): Promise<Echo> {
  const child = spawn('ssh', ['-tt', ...ssh(s, port), QUIET], { stdio: ['pipe', 'pipe', 'ignore'] })
  let heard: (() => void) | null = null
  await new Promise<void>((r) => child.stdout.on('data', (d: Buffer) => (d.includes('ready') ? r() : heard?.())))
  await wait(150)
  return { press: () => new Promise((r) => ((heard = r), child.stdin.write('a'))), close: () => void child.kill() }
}
/** The bare library with a socket of ours: the best the engine could do. */
export async function bareEcho(s: TestSshd, port: number): Promise<Echo> {
  const sock = connect(port, '127.0.0.1')
  sock.setNoDelay(true)
  const client = new Client()
  await new Promise((r, no) => client.once('ready', r).once('error', no).connect({ sock, username: s.user, privateKey: s.userKey }))
  const ch = await new Promise<ClientChannel>((r, no) => client.exec(QUIET, { pty: true }, (err, c) => (err ? no(err) : r(c))))
  let heard: (() => void) | null = null
  await new Promise<void>((r) => ch.on('data', (d: Buffer) => (d.includes('ready') ? r() : heard?.())))
  await wait(150)
  return { press: () => new Promise((r) => ((heard = r), ch.write('a'))), close: () => void client.destroy() }
}
export async function docketEcho(side: Side, name: string): Promise<Echo> {
  const t = await side.open(name)
  const w = await side.watch(t.id)
  const text = new TextEncoder()
  let heard: (() => void) | null = null
  let words = ''
  let on = false
  const ready = new Promise<void>((r) =>
    w.on((f) => {
      if (f.type !== 'output') return
      if (on) return heard?.()
      words += Buffer.from(f.bytes).toString()
      // the shell shows the command first; the word it prints stands at a line's start
      if (/[\r\n]ready/.test(words)) {
        on = true
        r()
      }
    })
  )
  w.send({ type: 'input', bytes: text.encode(`${QUIET}\r`) })
  await ready
  await wait(150)
  return {
    press: () => new Promise((r) => ((heard = r), w.send({ type: 'input', bytes: text.encode('a') }))),
    close: () => {
      w.close()
      void side.shut(t.id).catch(() => {})
    }
  }
}
/** Keys on each, one after the other, so all meet the same moments of the machine. */
export async function pressed(all: [string, Echo][], keys: number): Promise<Map<string, number[]>> {
  const got = new Map<string, number[]>(all.map(([who]) => [who, []]))
  for (let i = 0; i < keys; i++)
    for (const [who, echo] of all) {
      got.get(who)!.push(await time(echo.press))
      await wait(3 + (i % 5) * 2)
    }
  return got
}
