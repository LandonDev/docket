/**
 * The Servers engine's own speed (docs/agents/servers.md "Speed budgets"): the real engine behind its real socket,
 * over the system's sshd, near and at a distance.
 *
 *   bunx esbuild scripts/measure-servers-engine.ts --bundle --platform=node --format=cjs --alias:@shared=./src/shared \
 *     --external:cpu-features --outfile=scripts/.out/measure-servers-engine.cjs && node scripts/.out/measure-servers-engine.cjs
 */
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Server } from '../src/shared/contract-servers'
import { connectService } from '../src/main/server/servers/client'
import { openDoor } from '../src/main/servers/door'
import { engineRig, HIM, until } from './lib/serversEngineRig'
import { delayProxy, startTestSshd } from './lib/testSshd'

const at = (list: number[], q: number): number => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * q))]
const show = (name: string, list: number[]): void => console.log(`${name.padEnd(62)} p50 ${at(list, 0.5).toFixed(1)}  p95 ${at(list, 0.95).toFixed(1)} ms  (${list.length})`)
const time = async (fn: () => Promise<unknown>): Promise<number> => {
  const from = performance.now()
  await fn()
  return performance.now() - from
}

async function main(): Promise<void> {
  delete process.env.SSH_AUTH_SOCK
  const sshd = await startTestSshd()
  const far = await delayProxy(sshd.port, 20)
  const rig = engineRig()
  const socket = join(tmpdir(), `docket-measure-${process.pid}.sock`)
  const door = await openDoor(rig.engine, socket)
  const c = await connectService(socket, { build: 'm', env: 'm' })
  /** as Docket's host asks: the command, then its output as soon as there is some */
  const command = async (serverId: string, text: string): Promise<string> => {
    const ran = await c.call({ method: 'servers.run', params: { serverId, command: text }, by: HIM })
    const got = await c.call({ method: 'servers.run.output', params: { runId: 'done' in ran ? ran.done.id : '', waitMs: 30_000 }, by: HIM })
    return 'done' in got ? got.done.text : ''
  }
  const near = await rig.add('near', sshd)
  const there = await rig.add('far', { ...sshd, port: far.port })

  for (const [name, row] of [['near', near], ['at 40 ms', there]] as const) {
    const first: number[] = []
    for (let i = 0; i < 10; i++) {
      await rig.call('servers.disconnect', { id: row.id })
      first.push(await time(() => command(row.id, 'echo hi')))
    }
    show(`first connection to a command's first byte, ${name}`, first)
    const warm: number[] = []
    for (let i = 0; i < 100; i++) warm.push(await time(() => command(row.id, 'echo hi')))
    show(`a command on a warm connection to its first byte, ${name}`, warm)
  }

  const conn = await rig.engine['connections'].connect(near.id)
  const keys = await conn.exec({ command: 'cat', pty: { cols: 80, rows: 24 } })
  keys.stdout.resume()
  const echo = (): Promise<number> => time(() => new Promise((resolve) => (keys.stdout.once('data', resolve), keys.stdin.write('x'))))
  await echo()
  const quiet: number[] = []
  for (let i = 0; i < 300; i++) quiet.push(await echo())
  show('a key to its echo in the service, near', quiet)
  const floods = await Promise.all([1, 2, 3].map(() => rig.call('servers.run', { serverId: near.id, command: 'yes' })))
  await until(() => rig.state().runs.filter((r) => r.bytes > 50e6).length === 3, 60_000)
  const from = { at: performance.now(), bytes: rig.state().runs.reduce((n, r) => n + r.bytes, 0) }
  const loud: number[] = []
  for (let i = 0; i < 300; i++) loud.push(await echo())
  show('the same, with three commands printing without end', loud)
  const during: number[] = []
  for (let i = 0; i < 50; i++) during.push(await time(() => command(near.id, 'echo hi')))
  show("a command's first byte, with the three printing", during)
  const read = (rig.state().runs.reduce((n, r) => n + r.bytes, 0) - from.bytes) / (performance.now() - from.at) / 1000
  console.log(`the three printed ${Math.round(read)} MB/s together; memory ${Math.round(process.memoryUsage().rss / 1048576)} MB`)
  for (const f of floods) await rig.call('servers.run.stop', { runId: f.id })
  keys.close()

  const many = await Promise.all(Array.from({ length: 25 }, () => startTestSshd()))
  const rows: Server[] = []
  for (const [i, s] of many.entries()) rows.push(await rig.add(`m${i}`, s))
  const all = await time(() => Promise.all(rows.map((r) => command(r.id, 'echo hi'))))
  ;(globalThis as { gc?: () => void }).gc?.()
  console.log(`25 more servers, connected and a command run on each at once: ${Math.round(all)} ms; ${rig.engine.connected} connections, memory ${Math.round(process.memoryUsage().rss / 1048576)} MB`)

  c.close()
  await door.close()
  await rig.stop()
  await far.stop()
  await Promise.all([sshd, ...many].map((s) => s.stop()))
}
void main().then(
  () => process.exit(0),
  (err) => (console.error(err), process.exit(1))
)
