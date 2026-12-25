import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// first: the pillar's own index settles its import circle with the held acts
import '../index'
import type { LifeosClient } from '../../lifeos/ctx'
import { boxBrowser, setBoxBrowser, useBoxBrowser, wireBoxBrowser } from '../../../browser/box'
import { BUSY_MS, ensureRouteTables, OutlookRoute } from '../route'
import type { OwaCarrier } from './carrier'
import { Faces } from './faces'
import { owaCarrier } from './index'

/**
 * How long the busy report leaves the box's browser up (docs/agents/work-office.md "his busy time, reported"): the
 * host's own wiring, the carrier, its page and the route on a fake clock, over a stand-in for the browser's process
 * that answers DevTools as a signed-in Outlook would.
 */
const MIN = 60_000
const REPLY = JSON.stringify({ Body: { ResponseMessages: { Items: [{ ResponseClass: 'Success', RootFolder: { Items: [] } }] } } })

/** each stand-in browser's life on the fake clock */
let lives: { from: number; to?: number }[]
/** what the page's next calls answer: how long each takes, and its status; at once and 200 when empty */
let answers: { after: number; status: number }[]

vi.mock('../../../childPriority', async (original) => ({ ...(await original<object>()), spawnLowered: () => () => standIn() }))

function standIn(): unknown {
  const life: (typeof lives)[number] = { from: Date.now() }
  lives.push(life)
  const [input, output] = [new PassThrough(), new PassThrough()]
  const tell = (m: object) => void output.write(JSON.stringify(m) + '\0')
  const value = (v: unknown) => ({ result: { value: v } })
  const answer = (method: string, params: Record<string, unknown>): object => {
    if (method === 'Target.createTarget') return { targetId: 't1' }
    if (method === 'Target.attachToTarget') return { sessionId: 's1' }
    if (method !== 'Runtime.evaluate') return {}
    const code = String(params.expression)
    if (code === 'location.hostname') return value('outlook.cloud.microsoft')
    if (code.includes('GetPersonaPhoto')) return value({ status: 200, text: '', type: 'image/jpeg', expires: '', data: Buffer.alloc(200).toString('base64'), w: 96, h: 96 })
    return value({ status: answers[0]?.status ?? 200, text: REPLY })
  }
  let rest = ''
  input.on('data', (chunk) => {
    const parts = (rest + String(chunk)).split('\0')
    rest = parts.pop()!
    for (const { id, method, params, sessionId } of parts.map((p) => JSON.parse(p))) {
      // the page's own first call, whose headers sign the carrier's
      if (method === 'Page.navigate') tell({ method: 'Network.requestWillBeSent', sessionId, params: { request: { url: 'https://outlook.cloud.microsoft/owa/service.svc?action=X', headers: { authorization: 'Bearer stand-in' } } } })
      const result = answer(method, params)
      const slow = String(params?.expression).includes('action=FindItem') ? answers.shift() : undefined
      if (slow) setTimeout(() => tell({ id, sessionId, result }), slow.after)
      else tell({ id, sessionId, result })
    }
  })
  const child = Object.assign(new EventEmitter(), {
    stdio: [null, null, null, input, output],
    pid: 2 ** 22 - 7,
    exitCode: null as number | null,
    signalCode: null,
    kill: (): boolean => {
      child.exitCode = 0
      life.to = Date.now()
      return child.emit('exit')
    }
  })
  return child
}

describe.runIf(process.platform === 'linux')("the box's browser and the busy report", () => {
  let dir: string
  let carrier: OwaCarrier
  let route: OutlookRoute
  let reports: { from: number; to: number; blocks: unknown[] }[]
  const running = (): boolean => boxBrowser()!.browser.running
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: Date.UTC(2026, 11, 8, 0, 5) })
    lives = []
    answers = []
    reports = []
    dir = mkdtempSync(join(tmpdir(), 'owa-idle-'))
    const bin = join(dir, 'chromium')
    writeFileSync(bin, '')
    vi.stubEnv('TEMP_CODE_BOX_CHROMIUM', bin)
    const host = wireBoxBrowser({
      dataDir: dir,
      registry: { rootSessionOf: (id: string) => id, onMeta() {}, onRemoved() {} } as never,
      store: { getSetting: () => null, setSetting() {}, settingsWithPrefix: () => new Map() } as never,
      log: () => {}
    })!
    mkdirSync(host.root, { recursive: true })
    writeFileSync(join(host.root, 'owa.json'), JSON.stringify({ account: 'dana@example.com' }))
    carrier = owaCarrier()!
    const lifeos = {
      query: async () => [],
      mutation: async (fn: string, args: Record<string, unknown>) => (fn === 'calendarOps:localBusy' ? void reports.push(args as never) : 'src1'),
      action: async () => null
    } as unknown as LifeosClient
    const db = new DatabaseSync(':memory:')
    ensureRouteTables(db)
    route = new OutlookRoute({ db, lifeos: () => lifeos, carrier, host: 'env_box', log: (line) => expect.unreachable(line) })
    await route.beat()
  })

  afterEach(async () => {
    await boxBrowser()?.browser.stop()
    setBoxBrowser(null)
    vi.useRealTimers()
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  })

  it('over a day, a report leaves the browser it started up for 90 s, and LifeOS sees a changed report once, at the new day', async () => {
    for (let i = 0; i < 96; i++) {
      await route.reportBusy()
      await pass(BUSY_MS)
    }
    const up = lives.reduce((sum, l) => sum + (l.to ?? Date.now()) - l.from, 0) / 1_000
    const same = reports.filter((r, i) => i > 0 && JSON.stringify(r) === JSON.stringify(reports[i - 1])).length
    expect({ reports: reports.length, starts: lives.length, secondsUpPerReport: up / reports.length, unchanged: same }).toEqual({ reports: 96, starts: 96, secondsUpPerReport: 90, unchanged: 95 })
  })

  it('any other use after the report, or during it, puts the five minutes back', async () => {
    await route.reportBusy()
    await pass(MIN)
    // the live check before a booking is not the report
    await carrier.busyIn('2026-12-08T17:00:00Z', '2026-12-08T18:00:00Z')
    await pass(4 * MIN)
    expect(running()).toBe(true)
    await pass(2 * MIN)
    expect(running()).toBe(false)

    await pass(BUSY_MS)
    answers = [{ after: 20_000, status: 200 }]
    const reporting = route.reportBusy()
    await pass(5_000)
    useBoxBrowser()()
    await pass(15_000)
    await reporting
    await pass(4 * MIN)
    expect(running()).toBe(true)
    await pass(2 * MIN)
    expect(running()).toBe(false)
  })

  it('a browser that was already up keeps its five minutes', async () => {
    await carrier.busyIn('2026-12-08T17:00:00Z', '2026-12-08T18:00:00Z')
    await pass(MIN)
    await route.reportBusy()
    await pass(4 * MIN)
    expect(running()).toBe(true)
    await pass(2 * MIN)
    expect(running()).toBe(false)
    expect(lives).toHaveLength(1)
  })

  it('is not stopped under a report that takes longer than 90 s', async () => {
    // the session lapsed: the page is opened again and the read asked again
    answers = [{ after: 55_000, status: 401 }, { after: 55_000, status: 200 }]
    const reporting = route.reportBusy()
    await pass(109_000)
    expect(reports).toHaveLength(0)
    expect(running()).toBe(true)
    await pass(1_000)
    await reporting
    expect(reports).toHaveLength(1)
    await pass(89_000)
    expect(running()).toBe(true)
    await pass(2_000)
    expect(running()).toBe(false)
    expect(lives).toHaveLength(1)
  })

  it('faces that wait for the browser are read while the report has it up', async () => {
    const query = async (fn: string) => (fn === 'mail:accounts' ? [{ _id: 'a1', address: 'dana@example.com', defaultSector: 'lab' }] : { rows: [{ sector: 'lab', participants: ['Pat <pat@example.com>'] }] })
    const faces = new Faces({ carrier: () => carrier, lifeos: () => ({ query }) as unknown as LifeosClient, sector: () => 'lab' as never })
    try {
      expect(await faces.faces({ sector: 'lab' }, ['pat@example.com'])).toMatchObject({ 'pat@example.com': { later: true } })
      expect(lives).toHaveLength(0)
      // just after a look of the faces' own timer: the next is a minute on
      await pass(MIN + 1_000)
      await route.reportBusy()
      await pass(85_000)
      expect(faces.sizes()).toEqual({ kept: 1, wanted: 0 })
    } finally {
      faces.stop()
    }
  })
})
