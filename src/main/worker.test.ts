import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hostHeadless } from './buildInfo'
import { headlessOf, settingsHomeOf, startOnHostOf } from '@shared/linkHomes'
import { isBoxService } from './server/work/service/config'
import { boundBoxOf } from './server/fleet/threads'
import { isWorker, readWorker, setWorkerForTest, WORKER_FILE } from './worker'

let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'tc-worker-'))))
afterEach(() => {
  setWorkerForTest(false)
  rmSync(dir, { recursive: true, force: true })
})
const none = () => null
const read = (o: Partial<Parameters<typeof readWorker>[0]> = {}) => readWorker({ dataDir: dir, getSetting: none, env: {}, headless: true, ...o })

describe('who is a worker', () => {
  it('the box, with nothing set, is the home and gets no marker', () => {
    expect(read()).toBe(false)
    expect(existsSync(join(dir, WORKER_FILE))).toBe(false)
  })
  it('the service setting makes one, and the marker keeps it one when the setting is gone', () => {
    expect(read({ env: { TEMP_CODE_WORKER: '1' } })).toBe(true)
    expect(read()).toBe(true)
  })
  it('a marker nobody can read the sense of is a worker still', () => {
    writeFileSync(join(dir, WORKER_FILE), '\0garbage')
    expect(read()).toBe(true)
  })
  it('one that lost its setting and its marker is known by having joined, and gets its marker back', () => {
    expect(read({ getSetting: (k) => (k === 'devices.given' ? '{broken' : null) })).toBe(true)
    rmSync(join(dir, WORKER_FILE))
    expect(read({ getSetting: (k) => (k === 'devices.setup' ? '{}' : null) })).toBe(true)
    // Removed later, with no record left: a worker with no box, never a second home.
    expect(read()).toBe(true)
  })
  it('a desktop is never one, and neither is an instance that plays one', () => {
    expect(read({ headless: false, env: { TEMP_CODE_WORKER: '1' } })).toBe(false)
    expect(read({ env: { TEMP_CODE_WORKER: '1', TEMP_CODE_BUILD_PLATFORM: 'darwin' } })).toBe(false)
  })
})

describe('what a worker says and is taken for', () => {
  const box = { platform: 'linux', headless: true }
  const worker = { platform: 'linux', headless: false }
  it('its hello never says it is the box, so a build older than workers does not take it for one', () => {
    expect(hostHeadless({ TEMP_CODE_HEADLESS: '1' }, true)).toBe(false)
    expect(hostHeadless({ TEMP_CODE_HEADLESS: '1' }, false)).toBe(true)
    expect(headlessOf(worker)).toBe(false)
  })
  it('the settings home of a linked project stays the box among any number of workers', () => {
    const builds: Record<string, typeof box> = { env_a: worker, env_b: worker, env_c: box, env_d: worker }
    expect(settingsHomeOf(Object.keys(builds).map((environmentId) => ({ environmentId })), (id) => builds[id])).toBe('env_c')
  })
  it('"New threads start on the box" is the home box, not the worker whose id sorts first', () => {
    const copies = [{ environmentId: 'env_a' }, { environmentId: 'env_c' }]
    const homeOf = (id: string) => id === 'env_c'
    expect(startOnHostOf(copies, () => 'linux', 'box', { homeOf })).toBe('env_c')
  })
  it('it is bound to the box it was set up with, and is none itself', () => {
    const links = [{ id: 'env_c', connected: true, headless: true }]
    expect(boundBoxOf(links, { isBox: false, given: true, setUpWith: (id) => id === 'env_c', givesOn: () => false })).toBe('env_c')
  })
  it('with the box\'s folder names it is not behind the tunnel and writes no LifeOS documents', () => {
    const env = { TEMP_CODE_USER_DATA: '/srv/agents/temp-code-data' }
    expect(isBoxService(env, 'linux')).toBe(true)
    setWorkerForTest(true)
    expect(isWorker()).toBe(true)
    expect(isBoxService(env, 'linux')).toBe(false)
  })
})
