import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { unzipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Jobs from './archiveJobs'

/** A worker that does as it is told: answers, says nothing, fails; and ends when told, or never. */
class Made extends EventEmitter {
  static all: Made[] = []
  static acts = (_job: unknown): 'answer' | 'nothing' | 'fail' => 'answer'
  static ends = true
  asked = 0
  told = 0
  /** Whether it keeps the process up. */
  holds = true
  constructor() {
    super()
    Made.all.push(this)
  }
  ref() {
    this.holds = true
  }
  unref() {
    this.holds = false
  }
  postMessage(job: unknown) {
    this.asked++
    const act = Made.acts(job)
    if (act === 'answer') queueMicrotask(() => this.emit('message', { result: this.asked }))
    if (act === 'fail') queueMicrotask(() => this.emit('error', new Error('out of memory')))
  }
  terminate() {
    this.told++
    if (Made.ends) queueMicrotask(() => this.emit('exit', 1))
    return new Promise<number>(() => {})
  }
}
let madeUp = false
let real = 0
vi.mock('node:worker_threads', async (load) => {
  const mod = await load<typeof import('node:worker_threads')>()
  class Counted extends mod.Worker {
    constructor(...args: ConstructorParameters<typeof mod.Worker>) {
      super(...args)
      real++
    }
  }
  return { ...mod, Worker: new Proxy(Counted, { construct: (at, args) => (madeUp ? new Made() : Reflect.construct(at, args)) }) }
})

let jobs: typeof Jobs
beforeEach(async () => {
  vi.resetModules()
  jobs = await import('./archiveJobs')
  Object.assign(Made, { all: [], acts: () => 'answer', ends: true })
  madeUp = false
  real = 0
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const page = (html = '<p>Hello</p>') => ({ kind: 'page', title: 't', html }) as const
const read = { kind: 'readPage', bytes: new Uint8Array(3) } as const
const run = { kind: 'run', files: { 'run.json': '{}' } } as const
const board = { kind: 'readBoard', bytes: new Uint8Array(3), title: 't' } as const
const threads = () =>
  readdirSync('/proc/self/task').filter((id) => {
    try {
      return readFileSync(`/proc/self/task/${id}/comm`, 'utf8').trim() === 'resource-job'
    } catch {
      return false
    }
  }).length
const refused = 'This resource could not be processed within the preview limits.'

describe('the resource worker itself', () => {
  it('does a hundred jobs, one after another and at once, on one thread', async () => {
    const { bytes } = await jobs.archiveJob(page())
    const before = process.platform === 'linux' ? threads() : 0
    for (let i = 0; i < 50; i++) expect((await jobs.archiveJob({ kind: 'readPage', bytes: bytes.slice() })).html).toContain('Hello')
    await Promise.all(Array.from({ length: 50 }, (_, i) => jobs.archiveJob(page(`<p>${i}</p>`))))
    expect(real).toBe(1)
    if (process.platform === 'linux') expect([before, threads()]).toEqual([1, 1])
  })

  it('goes on after a job it cannot do, on the same thread', async () => {
    await expect(jobs.archiveJob(read)).rejects.toThrow(refused)
    expect((await jobs.archiveJob(page())).bytes.length).toBeGreaterThan(0)
    expect(real).toBe(1)
  })

  it('zips a run record beside a page, each on its own thread', async () => {
    const [packed, zip] = await Promise.all([jobs.archiveJob(page()), jobs.archiveJob(run)])
    expect(packed.bytes.length).toBeGreaterThan(0)
    expect(Object.keys(unzipSync(zip))).toEqual(['run.json'])
    expect(real).toBe(2)
  })

  it('keeps no process up once it has answered', async () => {
    const file = fileURLToPath(new URL('./resourceWorker.ts', import.meta.url))
    const code = `const { Worker } = require('node:worker_threads')
      const w = new Worker(${JSON.stringify(file)}); w.on('message', (m) => { console.log(m.result.length > 0); w.unref() })
      w.postMessage({ kind: 'run', files: { a: 'b' } })`
    const { stdout } = await promisify(execFile)(process.execPath, ['-e', code], { timeout: 20_000 })
    expect(stdout.trim()).toBe('true')
  }, 25_000)
})

describe('a worker that fails, is late or will not end', () => {
  beforeEach(() => {
    madeUp = true
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  const late = async (job: Parameters<typeof jobs.archiveJob>[0] = page()) => {
    const asked = expect(jobs.archiveJob(job)).rejects.toThrow(refused)
    await vi.advanceTimersByTimeAsync(15_000)
    await asked
  }

  it('is given up at 15 s, not before, and the job behind it runs on a new one', async () => {
    Made.acts = () => 'nothing'
    let over = false
    const first = jobs.archiveJob(page()).catch((e: Error) => ((over = true), e.message))
    const second = jobs.archiveJob(page())
    await vi.advanceTimersByTimeAsync(14_999)
    expect([over, Made.all.length]).toEqual([false, 1])
    Made.acts = () => 'answer'
    await vi.advanceTimersByTimeAsync(1)
    expect(await first).toBe(refused)
    await second
    expect(Made.all.map((w) => [w.asked, w.told])).toEqual([[1, 1], [1, 0]])
  })

  it('that broke down fails its own job alone', async () => {
    let asked = 0
    Made.acts = () => (asked++ ? 'answer' : 'fail')
    const [first, second] = await Promise.allSettled([jobs.archiveJob(page()), jobs.archiveJob(page())])
    expect([first.status, second.status]).toEqual(['rejected', 'fulfilled'])
    expect(Made.all.map((w) => [w.asked, w.told])).toEqual([[1, 1], [1, 0]])
  })

  it('counts while it has not ended: with three so, none is made, in any lane, and it is said once', async () => {
    const said = vi.spyOn(console, 'warn').mockImplementation(() => {})
    Made.acts = () => 'nothing'
    Made.ends = false
    await late()
    await late(board)
    Made.acts = () => 'fail'
    await expect(jobs.archiveJob(run)).rejects.toThrow(refused)
    expect(Made.all.length).toBe(jobs.LEAVING_MAX)
    Made.acts = () => 'answer'
    for (const job of [page(), run, board, run]) await expect(jobs.archiveJob(job)).rejects.toThrow(refused)
    expect(Made.all.length).toBe(3)
    expect(said).toHaveBeenCalledTimes(1)
    // One is gone after all: the next job gets a worker.
    Made.all[0]!.emit('exit', 1)
    await jobs.archiveJob(run)
    expect(Made.all.length).toBe(4)
  })

  it('that ended is not counted, however many there were', async () => {
    Made.acts = () => 'nothing'
    for (let i = 0; i < 5; i++) await late()
    expect(Made.all.length).toBe(5)
  })

  it('holds the process up during a job only, given up or not', async () => {
    Made.acts = () => 'nothing'
    const first = jobs.archiveJob(page()).catch(() => {})
    await vi.advanceTimersByTimeAsync(1)
    expect(Made.all[0]!.holds).toBe(true)
    await vi.advanceTimersByTimeAsync(15_000)
    await first
    Made.acts = () => 'answer'
    await jobs.archiveJob(page())
    expect(Made.all.map((w) => w.holds)).toEqual([false, false])
  })

  it('leaves the other lanes at work', async () => {
    Made.acts = (job) => ((job as { kind: string }).kind === 'run' ? 'answer' : 'nothing')
    const page1 = jobs.archiveJob(page()).catch(() => 'late')
    await jobs.archiveJob(run)
    await jobs.archiveJob(run)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(await page1).toBe('late')
    expect(Made.all.map((w) => w.told)).toEqual([1, 0])
  })
})
