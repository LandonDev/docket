import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ServerActor } from '@shared/contract-servers'
import { codeFeature, SERVICE_DIR_ENV, SERVICE_SOCKET_ENV } from '@shared/servers/service'
import { plainNode } from '../../../../scripts/lib/plainNode'
import { until } from '../../../../scripts/lib/serversEngineRig'
import { bundleServersService, SERVICE_EXTERNAL } from '../../../../scripts/lib/serversServiceBuild'
import { hasSshd, startTestSshd } from '../../../../scripts/lib/testSshd'
import { connectService, type ServersClient } from '../../server/servers/client'
import { boxProtection } from '../keys/secretStore'
import { hashOf, runService } from './run'

const HIM: ServerActor = { who: 'owner', via: 'window' }
const place = mkdtempSync(join(tmpdir(), 'docket-service-'))
const file = join(place, 'serversServiceProcess.js')
let code = ''
beforeAll(async () => {
  code = (await bundleServersService()).code
  writeFileSync(file, code)
}, 60_000)
afterAll(() => rmSync(place, { recursive: true, force: true }))

const ends: (() => unknown)[] = []
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end()
})

interface Up {
  child: ChildProcess
  dir: string
  socket: string
  gone: Promise<number | null>
  said(): string
}
/** The built file, run by plain Node with nothing beside it, as systemd runs it. */
async function up(o: { dir?: string; env?: Record<string, string>; waits?: boolean } = {}): Promise<Up> {
  const dir = o.dir ?? mkdtempSync(join(place, 'd-'))
  const socket = join(dir, 's.sock')
  const child = spawn(plainNode(), [file], { cwd: '/', env: { PATH: process.env.PATH, [SERVICE_DIR_ENV]: dir, [SERVICE_SOCKET_ENV]: socket, ...o.env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (said += d))
  const gone = new Promise<number | null>((resolve) => child.once('exit', (c) => resolve(c)))
  ends.push(async () => {
    child.kill('SIGKILL')
    await gone
  })
  if (o.waits !== false) await until(() => said.includes('listens at'))
  return { child, dir, socket, gone, said: () => said }
}
const docket = async (at: Up): Promise<ServersClient> => {
  const c = await connectService(at.socket, { build: '1.0.0', env: 'env_test' })
  ends.push(() => c.close())
  return c
}

describe('the service as one file', () => {
  it('asks for nothing but Node itself, and Electron where that runs it', () => {
    const asked = new Set([...code.matchAll(/\brequire\("([^"]+)"\)/g)].map((m) => m[1]))
    const beyond = [...asked].filter((m) => !m.startsWith('node:') && !builtinModules.includes(m))
    // ssh2's own compiled half is not shipped, and it says so to itself
    expect(beyond.sort()).toEqual(['./crypto/build/Release/sshcrypto.node', ...SERVICE_EXTERNAL].sort())
    expect(/[^\0-\x7f]/.test(code)).toBe(false)
  })

  it('is the same file wherever and whenever it is built, so its hash names its code', async () => {
    const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
    expect((await bundleServersService()).code).toBe(code)
    expect(code).not.toContain(version)
    expect(code).not.toContain(process.cwd())
  }, 60_000)

  it('says which code it runs, takes one service a folder, and ends when Docket asks', async () => {
    const one = await up()
    const c = await docket(one)
    expect(c.welcome().features).toContain(codeFeature(hashOf(file)))
    const two = await up({ dir: one.dir, waits: false })
    expect(await two.gone).toBe(3)
    expect(two.said()).toMatch(/already runs/)
    await c.end()
    expect(await one.gone).toBe(0)
    expect(existsSync(one.socket)).toBe(false)
    expect(one.said()).toMatch(/listens[\s\S]*Docket asked it to end[\s\S]*ended/)
  }, 60_000)

  it('keeps no key where nothing protects it, and says why', async () => {
    const c = await docket(await up())
    await expect(c.call({ method: 'servers.keys.make', params: { name: 'k' }, by: HIM })).rejects.toThrow(/keeps no key or password on this computer/)
  }, 60_000)

  it.skipIf(!hasSshd)('outlives the Docket that started a command, and after a crash says what it no longer knows', async () => {
    const sshd = await startTestSshd()
    ends.push(() => sshd.stop())
    // the way in is the computer's own agent, since no key may be kept here
    const agent = join(place, 'agent.sock')
    const agentd = spawn('ssh-agent', ['-D', '-a', agent], { stdio: 'ignore' })
    ends.push(() => agentd.kill())
    await until(() => existsSync(agent))
    execFileSync('ssh-add', ['-q', sshd.userKeyFile], { env: { ...process.env, SSH_AUTH_SOCK: agent }, stdio: 'ignore' })
    const one = await up({ env: { SSH_AUTH_SOCK: agent } })
    const first = await docket(one)
    const made = await first.call({ method: 'servers.save', params: { patch: { name: 'web', host: '127.0.0.1', port: sshd.port, user: userInfo().username } }, by: HIM })
    const serverId = 'done' in made ? made.done.id : ''
    const ran = await first.call({ method: 'servers.run', params: { serverId, command: 'echo one; sleep 1; echo two; sleep 60' }, by: HIM })
    const runId = 'done' in ran ? ran.done.id : ''
    const read = async (c: ServersClient, after: number): Promise<string> => {
      const got = await c.call({ method: 'servers.run.output', params: { runId, after, waitMs: 20_000 }, by: HIM })
      return 'done' in got ? got.done.text : ''
    }
    expect(await read(first, 0)).toBe('one\n')
    first.close()
    const second = await docket(one)
    expect(second.state().runs).toMatchObject([{ id: runId, state: 'running' }])
    expect(await read(second, 4)).toBe('two\n')
    one.child.kill('SIGKILL')
    await one.gone
    const after = await docket(await up({ dir: one.dir, env: { SSH_AUTH_SOCK: agent } }))
    expect(after.state()).toMatchObject({ servers: [{ id: serverId }], runs: [{ id: runId, state: 'failed', error: expect.stringMatching(/restarted while this ran/) }] })
  }, 60_000)

  it('stops at its unit’s signal with exit 0', async () => {
    const one = await up({ env: { DOCKET_SERVERS_KEPT: '1' } })
    expect(one.said()).toContain('listens at')
    one.child.kill('SIGTERM')
    expect(await one.gone).toBe(0)
  }, 60_000)
})

describe('when it goes by itself', () => {
  const inside = async (o: { stay: boolean; file?: string }): Promise<{ dir: string; left: Promise<number>; held: Awaited<ReturnType<typeof runService>> }> => {
    const dir = mkdtempSync(join(place, 'i-'))
    let left!: (code: number) => void
    const gone = new Promise<number>((resolve) => (left = resolve))
    const held = await runService({ dir, socket: join(dir, 's.sock'), build: 'test', file: o.file ?? file, stay: o.stay, protection: (d) => boxProtection(d), exit: left, log: () => {}, lingerMs: 500, lookMs: 30 })
    ends.push(() => held.stop())
    return { dir, left: gone, held }
  }
  const soon = (p: Promise<number>, ms: number): Promise<number | 'stays'> => Promise.race([p, new Promise<'stays'>((r) => setTimeout(() => r('stays'), ms))])

  it('is when nobody has used it, never while a Docket is there or systemd keeps it', async () => {
    const used = await inside({ stay: false })
    const c = await connectService(join(used.dir, 's.sock'), { build: '1', env: 'e' })
    ends.push(() => c.close())
    const [free, kept] = [await inside({ stay: false }), await inside({ stay: true })]
    expect(await free.left).toBe(0)
    expect(await soon(used.left, 700)).toBe('stays')
    expect(await soon(kept.left, 1)).toBe('stays')
    c.close()
    expect(await used.left).toBe(0)
  }, 30_000)

  it('is when root has put newer code in its file and nothing is open', async () => {
    const mine = join(place, 'swapped.js')
    writeFileSync(mine, 'one')
    const at = await inside({ stay: true, file: mine })
    expect(await soon(at.left, 150)).toBe('stays')
    writeFileSync(`${mine}.new`, 'two')
    renameSync(`${mine}.new`, mine)
    expect(await at.left).toBe(0)
  }, 30_000)

  it('is when its folder is gone; a socket a cleaner took is opened again', async () => {
    const at = await inside({ stay: true })
    rmSync(join(at.dir, 's.sock'))
    await until(() => existsSync(join(at.dir, 's.sock')))
    ;(await connectService(join(at.dir, 's.sock'), { build: '1', env: 'e' })).close()
    rmSync(at.dir, { recursive: true, force: true })
    expect(await at.left).toBe(0)
  }, 30_000)
})
