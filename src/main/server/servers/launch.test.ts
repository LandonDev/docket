import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { SERVICE_AGAIN_ENV, SERVICE_AGAIN_EXIT } from '@shared/servers/service'
import { bundleServersService } from '../../../../scripts/lib/serversServiceBuild'
import { serviceRuntime } from './launch'
import { ServiceLink } from './link'
import { servicePlace } from './place'

const ends: (() => void)[] = []
afterEach(() => ends.splice(0).forEach((end) => end()))
const alive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

// The real service, built as it ships and run by Node in place of Docket's program: the two ends agree on how it is
// started, which code it is, what stays when Docket goes, and how it is replaced.
it.skipIf(process.platform === 'win32')('starts the real service, finds it again, replaces it for other code and ends it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsl-'))
  const { code } = await bundleServersService(join(import.meta.dirname, '../../../..'))
  const file = join(root, 'service.js')
  writeFileSync(file, code)
  const place = servicePlace({ platform: process.platform, headless: false, hisData: false, userData: root })
  const link = (): ServiceLink => {
    // read anew at each start of Docket, as a new release's file is
    const runtime = serviceRuntime({ place, program: process.execPath, args: [file], file })!
    const l = new ServiceLink(runtime, { build: '1.0.2', env: 'env_a' }, { client: () => {}, lost: () => {}, change: () => {}, busy: () => false, log: () => {} })
    ends.unshift(() => l.close())
    return l
  }
  const pid = (): number => Number(readFileSync(join(place.dir, 'service.pid'), 'utf8'))
  ends.push(() => {
    if (alive(pid())) process.kill(pid(), 'SIGKILL')
    rmSync(root, { recursive: true, force: true })
  })

  const first = link()
  const c = await first.need()
  expect(first.service()).toMatchObject({ state: 'ready', updateWaits: false })
  await c.call({ method: 'servers.save', params: { patch: { name: 'one', host: '203.0.113.1', user: 'root' } }, by: { who: 'owner', via: 'window' } })
  const was = pid()
  first.close()

  const second = link()
  await expect.poll(() => second.need().then((s) => s.state().servers.map((x) => x.name), () => null), { timeout: 10_000 }).toEqual(['one'])
  expect(pid()).toBe(was)
  second.close()

  writeFileSync(file, `${code}\n// other code\n`)
  const third = link()
  await third.need().catch(() => undefined)
  await expect.poll(() => third.service().state === 'ready' && !third.service().updateWaits && !alive(was), { timeout: 20_000 }).toBe(true)
  expect(pid()).not.toBe(was)
  expect(third.now()!.state().servers.map((s) => s.name)).toEqual(['one'])

  const last = pid()
  third.endForInstall()
  await expect.poll(() => alive(last), { timeout: 10_000 }).toBe(false)
}, 60_000)

// Windows' first start: it ends to have its key written down, is started again at once, and goes round no second time.
it.skipIf(process.platform === 'win32')('starts a service again that ended for it, once', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsl-'))
  ends.push(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'service.js')
  const said = join(root, 'said')
  writeFileSync(file, `require('fs').appendFileSync(${JSON.stringify(said)}, (process.env.${SERVICE_AGAIN_ENV} ?? '0') + process.pid + '\\n'); process.exit(${SERVICE_AGAIN_EXIT})`)
  const place = servicePlace({ platform: process.platform, headless: false, hisData: false, userData: root })
  serviceRuntime({ place, program: process.execPath, args: [file], file })!.launch!()
  const starts = (): string[] => (existsSync(said) ? readFileSync(said, 'utf8').trim().split('\n') : [])
  await expect.poll(starts, { timeout: 10_000 }).toHaveLength(2)
  await new Promise((r) => setTimeout(r, 500))
  expect(starts().map((s) => s[0])).toEqual(['0', '1'])
  expect(readFileSync(join(place.dir, 'service.pid'), 'utf8')).toBe(starts()[1].slice(1))
}, 20_000)
