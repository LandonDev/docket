/**
 * The files engine's own speed (docs/agents/servers.md "5. Files engine"): the real engine over the system's sshd, near
 * and 40 ms away, with OpenSSH's own sftp and scp beside it. Every copy is whole: checked by hash and in its place.
 *
 *   bunx esbuild scripts/measure-servers-files.ts --bundle --platform=node --format=cjs --alias:@shared=./src/shared \
 *     --external:cpu-features --outfile=scripts/.out/measure-servers-files.cjs && node scripts/.out/measure-servers-files.cjs
 */
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Server } from '../src/shared/contract-servers'
import { ServerSide } from '../src/main/servers/files/serverSide'
import { engineRig, until } from './lib/serversEngineRig'
import { delayProxy, startTestSshd } from './lib/testSshd'

const MB = Number(process.env.MB ?? 300)
const time = async (fn: () => Promise<unknown>): Promise<number> => {
  const from = performance.now()
  await fn()
  return performance.now() - from
}
const say = (what: string, ms: number, bytes?: number): void => console.log(`${what.padEnd(64)} ${bytes ? `${(bytes / 1000 / ms).toFixed(0)} MB/s` : `${ms.toFixed(0)} ms`}`)

async function main(): Promise<void> {
  delete process.env.SSH_AUTH_SOCK
  const dir = mkdtempSync(join(tmpdir(), 'docket-measure-'))
  const [one, two] = [await startTestSshd(), await startTestSshd()]
  const rig = engineRig()
  const at = (f: string): string => join(dir, f)
  execFileSync('dd', ['if=/dev/urandom', `of=${at('large')}`, 'bs=1M', `count=${MB}`], { stdio: 'ignore' })
  const size = MB * 1024 * 1024
  mkdirSync(at('small'))
  for (let i = 0; i < 500; i++) writeFileSync(at(`small/f${i}`), `file ${i}\n`.repeat(40))
  const there = await rig.add('there', two)
  let n = 0
  const copy = async (from: Server, file: string, to: Server): Promise<number> => {
    const into = at(`to${n++}`)
    mkdirSync(into)
    return time(async () => {
      const t = await rig.call('servers.transfers.start', { from: [{ at: 'server', serverId: from.id, file }], to: { at: 'server', serverId: to.id, file: into } })
      const end = await until(() => rig.state().transfers.find((r) => r.id === t.id && !['queued', 'running'].includes(r.state)), 120_000)
      if (end.state !== 'done') throw new Error(end.error ?? end.state)
    })
  }
  for (const [name, delay] of [['near', 0], ['at 40 ms', 20]] as const) {
    const line = await delayProxy(one.port, delay)
    const s = await rig.add(name, { ...one, port: line.port })
    await rig.call('servers.test', { id: s.id })
    const list: number[] = []
    for (let i = 0; i < 20; i++) list.push(await time(() => rig.call('servers.files.list', { serverId: s.id, folder: at('small') })))
    say(`list 500 files, ${name}`, list.sort((a, b) => a - b)[18])
    for (let i = 0; i < 2; i++) {
      const signal = AbortSignal.timeout(120_000)
      const side = await ServerSide.open(rig.engine['svc'], s.id, signal)
      say(`one large file down, ${name}`, await time(async () => { for await (const b of side.give(at('large'), 0, size)) void b }), size)
      side.close()
      say(`one large file up from another server, hash and all, ${name}`, await copy(there, at('large'), s), size)
    }
    say(`500 small files as a folder to another server, ${name}`, await copy(s, at('small'), there))
    say(`500 small files as a folder from another server, ${name}`, await copy(there, at('small'), s))
    const ssh = ['-q', '-i', one.userKeyFile, '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-P', String(line.port)]
    const run = (cmd: string, args: string[]): Promise<number> => time(() => new Promise((r) => spawn(cmd, args, { stdio: 'ignore' }).once('exit', r)))
    say(`OpenSSH sftp, down, ${name}`, await run('sftp', [...ssh, `${one.user}@127.0.0.1:${at('large')}`, '/dev/null']), size)
    say(`OpenSSH scp, up, ${name}`, await run('scp', [...ssh, at('large'), `${one.user}@127.0.0.1:${at('up')}`]), size)
    if (delay) {
      // a key of his while a copy fills the same server's line
      const conn = await rig.engine['connections'].connect(s.id)
      const keys = await conn.exec({ command: 'cat', pty: { cols: 80, rows: 24 } })
      keys.stdout.resume()
      const echo = (): Promise<number> => time(() => new Promise((resolve) => (keys.stdout.once('data', resolve), keys.stdin.write('x'))))
      await echo()
      const quiet: number[] = []
      for (let i = 0; i < 20; i++) quiet.push(await echo())
      const going = copy(s, at('large'), there)
      const loud: number[] = []
      let over = false
      void going.finally(() => (over = true))
      while (!over) loud.push(await echo())
      await going
      const p95 = (l: number[]): number => l.sort((a, b) => a - b)[Math.floor(l.length * 0.95)]
      console.log(`a key to its echo ${name}: quiet p95 ${p95(quiet).toFixed(0)} ms; while a large file comes down p95 ${p95(loud).toFixed(0)} ms (${loud.length})`)
      keys.close()
    }
    await line.stop()
  }
  console.log(`memory ${Math.round(process.memoryUsage().rss / 1048576)} MB`)
  await rig.stop()
  await Promise.all([one.stop(), two.stop()])
  rmSync(dir, { recursive: true, force: true })
}
void main().then(
  () => process.exit(0),
  (err) => (console.error(err), process.exit(1))
)
