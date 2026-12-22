import type { SyncStatus } from '@shared/syncStatus'
import { describe, expect, it } from 'vitest'
import type { AdmissionState } from '@shared/contract-admission'
import { HostFactsCollector, pressureSeam, type HostFactsDeps } from './hostFacts'

const state = (over: Partial<AdmissionState> = {}): AdmissionState =>
  ({
    cap: 8,
    pinned: false,
    default: 8,
    running: 3,
    queued: 2,
    memory: { budgetMB: 16_384, reserveMB: 2_048, perProcessMB: 600, freeMB: 8_192, floorMB: 1_024 },
    ...over
  }) as AdmissionState

/** Two cores; each read adds `busy` of 100 ticks per core. */
function cpus() {
  let total = 0
  let busy = 0
  return {
    step: (share: number) => {
      total += 100
      busy += share * 100
    },
    read: () => [0, 1].map(() => ({ times: { user: busy, nice: 0, sys: 0, idle: total - busy, irq: 0 } }))
  }
}

function make(over: Partial<HostFactsDeps> = {}) {
  let admission = state()
  let now = 1_000
  const cpu = cpus()
  const facts = new HostFactsCollector({
    admission: () => admission,
    roomFor: () => 2,
    has: () => ({ display: true, computer: false }),
    docket: { version: '1.0.9', sha: 'abc' },
    cpus: cpu.read,
    now: () => now,
    ...over
  })
  let told = 0
  facts.onChange(() => told++)
  facts.start()
  return { facts, cpu, told: () => told, set: (a: Partial<AdmissionState>) => (admission = state(a)), later: () => (now += 15_000) }
}

describe('HostFactsCollector', () => {
  it('reads every part at start and says nothing of it', () => {
    const { facts, told } = make()
    expect(facts.snapshot()).toEqual({
      has: { at: 1_000, display: true, computer: false, work: false },
      docket: { at: 1_000, version: '1.0.9', sha: 'abc' },
      load: { at: 1_000, cores: 2, cpu: null, memUsed: 8_192 * 2 ** 20, memTotal: 16_384 * 2 ** 20, tight: [] },
      pressure: { at: 1_000, what: [] },
      threads: { at: 1_000, running: 3, waiting: 2, cap: 8, free: 5 }
    })
    expect(told()).toBe(0)
  })

  it('stays quiet while nothing moved past its step, and speaks when a thread starts', () => {
    const { facts, cpu, told, set, later } = make()
    cpu.step(0.2)
    later()
    facts.tick()
    expect(told()).toBe(1) // the first CPU figure
    cpu.step(0.25)
    later()
    facts.tick()
    expect(told()).toBe(1)
    set({ running: 4 })
    later()
    facts.tick()
    expect(told()).toBe(2)
    expect(facts.snapshot().threads).toMatchObject({ running: 4, free: 4 })
  })

  it('says CPU is tight past nine tenths of the cores, and memory below the floor, once two reads agree', () => {
    const { facts, cpu, set } = make()
    cpu.step(0.95)
    set({ memory: { budgetMB: 16_384, reserveMB: 2_048, perProcessMB: 600, freeMB: 512, floorMB: 1_024 } })
    facts.tick()
    expect(facts.snapshot().load).toMatchObject({ cpu: 1.9, tight: [] })
    cpu.step(0.95)
    facts.tick()
    expect(facts.snapshot().load).toMatchObject({ cpu: 1.9, tight: ['cpu', 'memory'] })
  })

  it('says the load a core, the loop and the swap, and is tight by the table: the night of 2026-12-21', () => {
    let lagMs = 8
    let load1: number | null = 0.4
    const { facts, set, told, later } = make({ lagMs: () => lagMs, load1: () => load1, swap: () => ({ used: 12 * 2 ** 30, total: 12 * 2 ** 30 }) })
    expect(facts.snapshot()).toMatchObject({ load: { tight: [] }, pressure: { load1: 0.4, lagMs: 8, swapTotal: 12 * 2 ** 30, what: [] } })
    // The loop 700 ms behind in most seconds, a queue of 4 a core, memory at 97%.
    lagMs = 700
    load1 = 8
    set({ memory: { budgetMB: 16_384, reserveMB: 2_048, perProcessMB: 600, freeMB: 512, floorMB: 1_024 } })
    later()
    facts.tick()
    expect(facts.snapshot().load?.tight).toEqual([]) // one read is not yet the computer's word
    later()
    facts.tick()
    expect(facts.snapshot()).toMatchObject({ load: { tight: ['cpu', 'memory'] }, pressure: { lagMs: 700, load1: 8, what: ['memory', 'lag', 'load'] } })
    expect(told()).toBeGreaterThan(0)
    // The loop alone, with memory back: tight still, as the CPU's word on the wire.
    load1 = 0.4
    set({})
    later()
    facts.tick()
    later()
    facts.tick()
    expect(facts.snapshot()).toMatchObject({ load: { tight: ['cpu'] }, pressure: { what: ['lag'] } })
  })

  it('judges each measure by itself: memory steady at 97% is said while the loop comes and goes', () => {
    let lagMs = 8
    const { facts, set, later } = make({ lagMs: () => lagMs })
    set({ memory: { budgetMB: 16_384, reserveMB: 2_048, perProcessMB: 600, freeMB: 512, floorMB: 1_024 } })
    const said: string[] = []
    // The loop over and under its line at alternate reads: no two reads agree on it, memory agrees at every one.
    for (const lag of [700, 8, 700, 8, 700, 8]) {
      lagMs = lag
      later()
      facts.tick()
      said.push(((facts.snapshot().pressure as unknown as { what: string[] }).what ?? []).join('+'))
    }
    expect(said).toEqual(['', 'memory', 'memory', 'memory', 'memory', 'memory'])
    expect(facts.snapshot().load?.tight).toEqual(['memory'])
    // Two reads behind in a row: the loop's word joins, and leaves after two reads back.
    for (const lag of [700, 700]) {
      lagMs = lag
      later()
      facts.tick()
    }
    expect(facts.snapshot().pressure).toMatchObject({ what: ['memory', 'lag'] })
    for (const lag of [8, 8]) {
      lagMs = lag
      later()
      facts.tick()
    }
    expect(facts.snapshot().pressure).toMatchObject({ what: ['memory'] })
  })

  it('a queue that gives way to a full CPU and back keeps the computer tight: reasons that replace each other never unsay it', () => {
    let load1 = 0.4
    const { facts, cpu, later } = make({ load1: () => load1 })
    // Two cores: a load of 4 is a queue; with it gone the cores are still full.
    const tight: string[] = []
    for (const queue of [true, true, false, true, false, true]) {
      load1 = queue ? 4 : 0.4
      cpu.step(0.97)
      later()
      facts.tick()
      tight.push((facts.snapshot().load?.tight ?? []).join())
    }
    expect(tight.slice(2)).toEqual(['cpu', 'cpu', 'cpu', 'cpu'])
  })

  it('an older computer that reads no load average, loop or swap says none of them', () => {
    const { facts } = make()
    const { load, pressure } = facts.snapshot()
    expect(Object.keys(load!).sort()).toEqual(['at', 'cores', 'cpu', 'memTotal', 'memUsed', 'tight'])
    expect(pressure).toEqual({ at: 1_000, what: [] })
  })

  it("a proof's seam says a file's numbers in place of the computer's own, and nothing with no file named", () => {
    expect(pressureSeam(undefined, () => '{"memShare":0.96}')).toBeUndefined()
    let text: string | null = JSON.stringify({ memShare: 0.96, lagMs: 700, memTotal: 16_384 * 2 ** 20 })
    const { facts, later } = make({ override: pressureSeam('/tmp/p.json', () => text) })
    later()
    facts.tick()
    expect(facts.snapshot()).toMatchObject({ load: { memUsed: Math.round(0.96 * 16_384 * 2 ** 20), tight: ['cpu', 'memory'] }, pressure: { lagMs: 700, what: ['memory', 'lag'] } })
    // The file gone or unreadable: the computer's own numbers again.
    text = 'not json'
    later()
    facts.tick()
    later()
    facts.tick()
    expect(facts.snapshot()).toMatchObject({ load: { tight: [] }, pressure: { what: [] } })
  })

  it('does not flap a computer that sits at the line', () => {
    const { facts, cpu, told, later } = make()
    cpu.step(0.5)
    later()
    facts.tick()
    const before = told()
    for (const share of [0.92, 0.88, 0.92, 0.88, 0.92]) {
      cpu.step(share)
      later()
      facts.tick()
    }
    expect(facts.snapshot().load?.tight).toEqual([])
    expect(told()).toBe(before) // the CPU figure stays inside its step of a core, and the tight flag never moves
  })

  it('gives the slots a caller may take: the lower of its room and the cap', () => {
    const { facts } = make()
    expect(facts.snapshot('env_mac').threads?.free).toBe(2)
    expect(facts.snapshot().threads?.free).toBe(5)
  })

  it('says whether he is here only where someone sits at the computer', () => {
    expect(make().facts.snapshot().here).toBeUndefined()
    let idle = 30
    let away = false
    const { facts, later } = make({ idleS: () => idle, away: () => away })
    expect(facts.snapshot().here?.here).toBe(true)
    idle = 300
    later()
    facts.tick()
    expect(facts.snapshot().here?.here).toBe(false)
    idle = 0
    away = true
    facts.tick()
    expect(facts.snapshot().here?.here).toBe(false)
  })

  it('keeps a part that did not move, stamp and all', () => {
    const { facts, set, later } = make()
    const before = facts.snapshot().threads
    later()
    facts.tick()
    expect(facts.snapshot().threads).toBe(before)
    set({ running: 4 })
    later()
    facts.tick()
    expect(facts.snapshot().threads?.at).toBe(31_000)
  })

  it('carries the sync records as a part, said at once on syncMoved and only when they moved (L1a)', () => {
    let records: SyncStatus[] = [{ kind: 'memory', host: 'mac', state: 'behind', at: null, tried: null, pending: null, detail: null }]
    const { facts, told } = make({ sync: () => records })
    expect(facts.snapshot().sync).toEqual({ at: 1_000, records })
    facts.syncMoved()
    expect(told()).toBe(0)
    records = [{ ...records[0], state: 'in-step', at: 5, tried: 5 }]
    facts.syncMoved()
    expect(told()).toBe(1)
    expect(facts.snapshot().sync).toMatchObject({ records: [{ state: 'in-step' }] })
  })

  it('carries the checkouts as a slow part, said at once on checkoutsMoved and only when a row moved (L4)', () => {
    const row = { project: 'p1', name: 'temp-code', branch: 'master', ahead: 0, behind: 0, uncommitted: 0, fetchedAt: 900 }
    let fact: { at: number; rows: (typeof row)[] } | null = null
    const { facts, told } = make({ checkouts: () => fact })
    expect(facts.snapshot().checkouts).toBeUndefined()
    fact = { at: 2_000, rows: [row] }
    facts.checkoutsMoved()
    expect(told()).toBe(1)
    expect(facts.snapshot().checkouts).toEqual(fact)
    fact = { at: 3_000, rows: [row] }
    facts.checkoutsMoved()
    expect(told()).toBe(1)
    fact = { at: 4_000, rows: [{ ...row, behind: 3 }] }
    facts.checkoutsMoved()
    expect(told()).toBe(2)
    expect(facts.snapshot().checkouts).toMatchObject({ rows: [{ behind: 3 }] })
  })

  it('carries the agent apps\' versions as a slow part, said on appsMoved only when a version moved', () => {
    let versions: Record<string, string> = { codex: '0.176.1', claude: '2.1.320' }
    const { facts, told, later } = make({ apps: () => versions })
    expect(facts.snapshot().apps).toEqual({ at: 1_000, versions })
    later()
    facts.appsMoved()
    facts.focus()
    expect(told()).toBe(0)
    versions = { codex: '0.177.1', claude: '2.1.320' }
    facts.appsMoved()
    expect(told()).toBe(1)
    expect(facts.snapshot().apps).toEqual({ at: 16_000, versions: { codex: '0.177.1', claude: '2.1.320' } })
  })

  it('says nothing of a sync round that moved only its stamps, every 15 s read included', () => {
    let records: SyncStatus[] = [{ kind: 'memory', host: 'mac', state: 'in-step', at: 1_000, tried: 1_000, pending: null, detail: null }]
    const { facts, told, later } = make({ sync: () => records })
    for (let round = 1; round <= 20; round++) {
      later()
      records = [{ ...records[0], at: 1_000 + round * 15_000, tried: 1_000 + round * 15_000 }]
      facts.tick()
      facts.syncMoved()
    }
    expect(told()).toBe(0)
    expect(facts.snapshot().sync?.records).toMatchObject([{ at: 1_000 }])
  })

  it('runs the slow parts\' rounds on its slow read, every 40th quick read, with no timer of theirs', () => {
    let rounds = 0
    const { facts } = make({ slow: () => rounds++ })
    for (let i = 0; i < 80; i++) facts.tick()
    expect(rounds).toBe(2)
  })

  it('reads nothing before it starts', () => {
    let reads = 0
    const facts = new HostFactsCollector({ admission: () => state(), roomFor: () => 0, has: () => (reads++, { display: true, computer: false }), docket: { version: '1', sha: null } })
    facts.focus()
    facts.tick()
    expect(reads).toBe(0)
    expect(facts.snapshot()).toEqual({})
  })

  it('reports Work only while on and connected, and tells peers as soon as that changes', () => {
    const { facts, told, later } = make()
    facts.workMoved(true, false)
    facts.workMoved(false, true)
    expect(told()).toBe(0)
    later()
    facts.workMoved(true, true)
    expect(facts.snapshot('peer').has).toEqual({ at: 16_000, display: true, computer: false, work: true })
    later()
    facts.focus()
    facts.workMoved(true, true)
    expect(told()).toBe(1)
    expect(facts.snapshot().has?.at).toBe(16_000)
    facts.workMoved(true, false)
    expect(facts.snapshot().has?.work).toBe(false)
    facts.workMoved(true, true)
    facts.workMoved(false, true)
    expect(facts.snapshot().has?.work).toBe(false)
    expect(told()).toBe(4)
  })

  it('reads the slow parts again on focus', () => {
    let computer = false
    const { facts, told } = make({ has: () => ({ display: true, computer }) })
    computer = true
    facts.focus()
    expect(facts.snapshot().has?.computer).toBe(true)
    expect(told()).toBe(1)
  })

  it('says its updater in the docket part, at once when it moves (D2)', () => {
    let fact: { update?: { phase: 'downloading' | 'waiting' | 'installing' | 'failed'; version?: string; why?: string }; whenIdle?: boolean } = { whenIdle: true }
    const { facts, told } = make({ updater: () => fact })
    expect(facts.snapshot().docket).toMatchObject({ version: '1.0.9', whenIdle: true })
    expect(facts.snapshot().docket?.update).toBeUndefined()
    fact = { update: { phase: 'waiting', version: '1.0.10' }, whenIdle: true }
    facts.docketMoved()
    expect(told()).toBe(1)
    expect(facts.snapshot().docket?.update).toEqual({ phase: 'waiting', version: '1.0.10' })
    facts.docketMoved()
    expect(told()).toBe(1)
    fact = { update: { phase: 'failed', version: '1.0.10', why: 'The download stopped' }, whenIdle: false }
    facts.docketMoved()
    expect(told()).toBe(2)
    expect(facts.snapshot().docket).toMatchObject({ update: { phase: 'failed', why: 'The download stopped' }, whenIdle: false })
  })
})
