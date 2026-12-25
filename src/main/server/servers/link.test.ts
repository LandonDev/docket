import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServerActor } from '@shared/contract-servers'
import { connectService } from './client'
import { ServiceLink, type ServiceRuntime } from './link'
import { servicePlace, SOCKET_PATH_MAX, UNIT_SOCKET } from './place'
import { serviceEnv, serviceRuntime } from './launch'
import { serviceProcesses } from './serviceProcess.testkit'

const owner: ServerActor = { who: 'owner', via: 'window' }
const me = { build: '1.0.2', env: 'env_box' }
let kit: ReturnType<typeof serviceProcesses>
const links: ServiceLink[] = []
const heard: string[] = []
const linkTo = (runtime: ServiceRuntime | null, busy = () => false): ServiceLink => {
  const link: ServiceLink = new ServiceLink(runtime, me, { client: () => {}, lost: () => {}, change: () => void heard.push(link.service().state), busy, log: () => {} })
  links.push(link)
  return link
}
const alive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
beforeEach(() => {
  kit = serviceProcesses()
})
afterEach(() => {
  for (const l of links.splice(0)) l.close()
  heard.length = 0
  kit.stop()
})

describe("this host's hold on its service", () => {
  it('starts it the first time it is needed, and the next Docket finds the one that runs', async () => {
    const runtime = kit.runtime()
    const first = linkTo(runtime)
    expect(first.known()).toBe(false)
    const [a, b] = await Promise.all([first.need(), first.need()])
    expect(a).toBe(b)
    expect([runtime.launches(), first.service().state, heard[0]]).toEqual([1, 'ready', 'starting'])
    const pid = kit.pid()
    first.close()
    expect(alive(pid)).toBe(true)
    const second = linkTo(runtime)
    expect(second.known()).toBe(true)
    const c = await second.need()
    expect([runtime.launches(), c.welcome().startedAt]).toEqual([1, a.welcome().startedAt])
  }, 30_000)

  it('says it is away when it dies, then has it back', async () => {
    const runtime = kit.runtime()
    const link = linkTo(runtime)
    const was = await link.need()
    process.kill(kit.pid(), 'SIGKILL')
    await expect.poll(() => link.now() === null || link.now() !== was, { timeout: 5_000 }).toBe(true)
    await expect(was.call({ method: 'servers.keys.make', params: { name: 'k' }, by: owner })).rejects.toMatchObject({ code: 'service-away' })
    await expect.poll(() => link.service().state, { timeout: 10_000 }).toBe('ready')
    expect(heard).toContain('away')
    expect(runtime.launches()).toBe(2)
  }, 30_000)

  it('replaces one of other code once nothing is open, and not before', async () => {
    const old = linkTo(kit.runtime({ code: 'one' }))
    const t = await (await old.need()).call({ method: 'servers.terminal.open', params: { serverId: 'server_a', cols: 80, rows: 24 }, by: owner })
    old.close()
    const pid = kit.pid()
    const runtime = kit.runtime({ code: 'two' })
    const link = linkTo(runtime)
    // the last Docket's hold ends a moment after its close
    await expect.poll(() => link.need().then(() => true, () => false), { timeout: 10_000 }).toBe(true)
    expect(link.service()).toMatchObject({ state: 'ready', updateWaits: true })
    expect([alive(pid), runtime.launches()]).toEqual([true, 0])
    if (!('done' in t)) throw new Error()
    await link.now()!.call({ method: 'servers.terminal.close', params: { terminalId: t.done.id }, by: owner })
    link.look()
    await expect.poll(() => link.service().state === 'ready' && !link.service().updateWaits && runtime.launches(), { timeout: 10_000 }).toBe(1)
    await expect.poll(() => alive(pid), { timeout: 5_000 }).toBe(false)
  }, 40_000)

  it('ends whoever keeps the same code only once, though it comes back the same', async () => {
    // as on the box while root has not put the new file in place
    const runtime = kit.runtime({ code: 'one', carried: 'two' })
    const link = linkTo(runtime)
    await link.need()
    await expect.poll(() => runtime.launches(), { timeout: 10_000 }).toBe(2)
    await expect.poll(() => link.service(), { timeout: 10_000 }).toMatchObject({ state: 'ready', updateWaits: false })
    await new Promise((r) => setTimeout(r, 500))
    expect(runtime.launches()).toBe(2)
  }, 40_000)

  it('restarts on his press with all it holds, and one too old to speak to as well', async () => {
    const link = linkTo(kit.runtime())
    await (await link.need()).call({ method: 'servers.terminal.open', params: { serverId: 'server_a', cols: 80, rows: 24 }, by: owner })
    const pid = kit.pid()
    expect(await link.restart()).toMatchObject({ state: 'ready' })
    expect(kit.pid()).not.toBe(pid)
    expect(link.now()!.state().terminals).toEqual([])
    link.close()
    process.kill(kit.pid(), 'SIGKILL')

    const old = linkTo(kit.runtime({ protocol: 99 }))
    await expect(old.need()).rejects.toMatchObject({ code: 'service-old' })
    expect(old.service()).toMatchObject({ state: 'old', why: 'Servers is newer than this Docket. Update Docket to go on.' })
    old.close()
    const oldPid = kit.pid()
    const next = linkTo(kit.runtime())
    await expect(next.need()).rejects.toMatchObject({ code: 'service-old' })
    expect(await next.restart()).toMatchObject({ state: 'ready' })
    await expect.poll(() => alive(oldPid), { timeout: 5_000 }).toBe(false)
  }, 60_000)

  it('says that another program holds it, and takes it when that one goes', async () => {
    const runtime = kit.runtime()
    runtime.launch!()
    let thief: Awaited<ReturnType<typeof connectService>> | null = null
    await expect.poll(async () => !!(thief ??= await connectService(runtime.place.socket, me).catch(() => null)), { timeout: 10_000 }).toBe(true)
    const link = linkTo(runtime)
    await expect(link.need()).rejects.toMatchObject({ code: 'service-away', message: expect.stringContaining('Another program on this computer holds Servers') })
    expect(link.service().state).toBe('away')
    thief!.close()
    await expect.poll(() => link.service().state, { timeout: 10_000 }).toBe('ready')
  }, 30_000)

  it('ends before the app is replaced, and nothing here starts it again', async () => {
    const runtime = kit.runtime()
    const link = linkTo(runtime)
    await link.need()
    const pid = kit.pid()
    link.endForInstall()
    await expect.poll(() => alive(pid), { timeout: 5_000 }).toBe(false)
    await expect(link.need()).rejects.toMatchObject({ code: 'service-away' })
    await new Promise((r) => setTimeout(r, 400))
    expect(runtime.launches()).toBe(1)
  }, 30_000)

  it('is not set up without root’s unit on the box, nor where no app gave it one', async () => {
    for (const link of [linkTo(null), linkTo({ place: { by: 'unit', socket: `${kit.dir}/none.sock`, dir: kit.dir }, carried: () => null })]) {
      await expect(link.need()).rejects.toMatchObject({ code: 'not-set-up' })
      expect(link.service()).toMatchObject({ state: 'absent', why: 'Servers is not set up on this computer.' })
    }
  })
})

describe('where it lives and what it is given', () => {
  it('is root’s on the box, and in its own folder for every other instance', () => {
    const at = (o: Partial<Parameters<typeof servicePlace>[0]>) => servicePlace({ platform: 'darwin', headless: false, hisData: true, userData: '/Users/x/Docket', ...o })
    expect(at({ platform: 'linux', headless: true })).toMatchObject({ by: 'unit', socket: UNIT_SOCKET })
    // a trial or a proof on the box never opens the installed one's
    expect(at({ platform: 'linux', headless: true, hisData: false, userData: '/tmp/t' })).toEqual({ by: 'docket', dir: '/tmp/t/servers', socket: '/tmp/t/servers/service.sock' })
    const long = at({ userData: `/${'d'.repeat(120)}`, tmp: '/tmp' })
    expect(long.socket).toMatch(/^\/tmp\/docket-servers-[0-9a-f]{16}\.sock$/)
    expect(long.socket.length).toBeLessThanOrEqual(SOCKET_PATH_MAX)
    expect(at({ platform: 'win32', userData: 'C:\\Users\\x\\Docket' }).socket).toMatch(/^\\\\\.\\pipe\\docket-servers-/)
  })
  it('is not there for a build that carries none, but on the box', () => {
    const at = (headless: boolean) => serviceRuntime({ place: servicePlace({ platform: 'linux', headless, hisData: true, userData: '/tmp/t' }), program: 'x', args: [], file: '/tmp/none.js' })
    expect(at(false)).toBeUndefined()
    expect(at(true)?.carried()).toBeNull()
    expect(at(true)?.launch).toBeUndefined()
  })
  it('hears none of this host’s tokens or marks', () => {
    const place = servicePlace({ platform: 'linux', headless: false, hisData: false, userData: '/tmp/t' })
    const env = serviceEnv({ PATH: '/bin', HOME: '/home/x', TEMP_CODE_HUB_TOKEN: 't', TEMP_CODE_THREAD: 'x', ANTHROPIC_API_KEY: 'k', ELECTRON_RUN_AS_NODE: '1' }, place)
    expect(env).toEqual({ PATH: '/bin', HOME: '/home/x', DOCKET_SERVERS_DIR: '/tmp/t/servers', DOCKET_SERVERS_SOCKET: '/tmp/t/servers/service.sock' })
  })
})
