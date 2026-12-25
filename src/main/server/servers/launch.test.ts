import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { SERVICE_AGAIN_ENV, SERVICE_AGAIN_EXIT } from '@shared/servers/service'
import { plainNode } from '../../../../scripts/lib/plainNode'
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
    const runtime = serviceRuntime({ place, program: plainNode(), args: [file], file })!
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
  serviceRuntime({ place, program: plainNode(), args: [file], file })!.launch!()
  const starts = (): string[] => (existsSync(said) ? readFileSync(said, 'utf8').trim().split('\n') : [])
  await expect.poll(starts, { timeout: 10_000 }).toHaveLength(2)
  await new Promise((r) => setTimeout(r, 500))
  expect(starts().map((s) => s[0])).toEqual(['0', '1'])
  expect(readFileSync(join(place.dir, 'service.pid'), 'utf8')).toBe(starts()[1].slice(1))
}, 20_000)

// macOS takes a service run out of Docket.app for Docket, and then opens no Docket while it lives.
it.skipIf(process.platform === 'win32')('on a Mac runs the service from a copy of the program, and moves an older one out of the way', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsm-'))
  const { code } = await bundleServersService(join(import.meta.dirname, '../../../..'))
  const file = join(root, 'service.js')
  writeFileSync(file, code)
  // an app whose program is Node under the program's own name, as `ps` shows Docket's
  const contents = join(root, 'Docket.app/Contents')
  for (const dir of ['MacOS', '_CodeSignature', 'Frameworks', 'Resources']) mkdirSync(join(contents, dir), { recursive: true })
  const program = join(contents, 'MacOS/Docket')
  writeFileSync(program, `#!/bin/bash\nexec -a "$0" ${JSON.stringify(plainNode())} ${JSON.stringify(file)} "$@"\n`, { mode: 0o755 })
  writeFileSync(join(contents, 'Info.plist'), 'as signed')
  writeFileSync(join(contents, '_CodeSignature/CodeResources'), 'the seal')
  const place = servicePlace({ platform: 'darwin', headless: false, hisData: false, userData: root })
  const link = (platform: NodeJS.Platform): ServiceLink => {
    const l = new ServiceLink(serviceRuntime({ place, program, args: [], file, platform })!, { build: '1.0.2', env: 'env_a' }, { client: () => {}, lost: () => {}, change: () => {}, busy: () => false, log: () => {} })
    ends.unshift(() => l.close())
    return l
  }
  const pid = (): number => Number(readFileSync(join(place.dir, 'service.pid'), 'utf8'))
  const line = (): string => execFileSync('ps', ['-ww', '-p', String(pid()), '-o', 'args='], { encoding: 'utf8' })
  ends.push(() => {
    if (alive(pid())) process.kill(pid(), 'SIGKILL')
    rmSync(root, { recursive: true, force: true })
  })

  // as 1.0.571 started it: out of the app itself
  const older = link('linux')
  const c = await older.need()
  await c.call({ method: 'servers.save', params: { patch: { name: 'one', host: '203.0.113.1', user: 'root' } }, by: { who: 'owner', via: 'window' } })
  expect(line()).toContain(program)
  const was = pid()
  older.close()
  expect(alive(was)).toBe(true)

  const newer = link('darwin')
  await newer.need()
  await expect.poll(() => newer.service().state === 'ready' && !newer.service().updateWaits && !alive(was), { timeout: 20_000 }).toBe(true)
  expect(newer.now()!.state().servers.map((s) => s.name)).toEqual(['one'])
  const copy = join(place.dir, 'program/Contents')
  expect(line()).toContain(join(copy, 'MacOS/Docket'))
  expect(statSync(join(copy, 'MacOS/Docket')).ino).not.toBe(statSync(program).ino)
  expect([readFileSync(join(copy, 'Info.plist'), 'utf8'), readFileSync(join(copy, '_CodeSignature/CodeResources'), 'utf8')]).toEqual(['as signed', 'the seal'])

  // it stays when Docket goes, and ends for a full update
  const now = pid()
  newer.close()
  expect(alive(now)).toBe(true)
  const last = link('darwin')
  await last.need()
  expect(pid()).toBe(now)
  last.endForInstall()
  await expect.poll(() => alive(now), { timeout: 10_000 }).toBe(false)

  // an older one that he quits beside: it goes with this Docket, or no Docket could be opened again
  const again = link('linux')
  await again.need()
  const left = pid()
  again.close()
  link('darwin').leaving(false)
  await expect.poll(() => alive(left), { timeout: 10_000 }).toBe(false)

  // its own stays at a quit, but for one that puts a downloaded release in
  const own = link('darwin')
  await own.need()
  const stays = pid()
  own.leaving(false)
  await new Promise((r) => setTimeout(r, 500))
  expect(alive(stays)).toBe(true)
  own.leaving(true)
  await expect.poll(() => alive(stays), { timeout: 10_000 }).toBe(false)
}, 90_000)
