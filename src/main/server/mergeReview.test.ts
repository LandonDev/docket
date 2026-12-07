import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { DEFAULT_REVIEW_SETTINGS, PROTOTYPE_NO_MERGE, type ReviewSettings } from '@shared/review'
import { NO_MERGE_PREFIX } from './landsNothing'
import { MergeRefusal, type MergeBundle } from './mergeBranch'
import { GateQueue } from './gateQueue'
import type { GateRunOptions, GateRunResult } from './gateRun'
import { MergeReviews, subjectsOf, type Landed, type MergeReviewDeps } from './mergeReview'
import { settleSuppressed } from './orchestration'

/** A gate runner that passes every step and records what it was asked. */
function fakeGate(outcome: (o: GateRunOptions) => Partial<GateRunResult> = () => ({})) {
  const runs: GateRunOptions[] = []
  const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
    // The landing's stop signal rides every run; what the step was asked is the rest.
    const { signal: _signal, ...asked } = o
    runs.push(asked)
    return { ok: true, log: `stub ${o.step}`, ms: 1200, exitCode: 0, ...outcome(o) }
  }
  return { runs, runGate }
}
const green = fakeGate().runGate

/**
 * A registry of plain maps: sessions, event logs, subscribers. Creating a
 * child appends agent-spawned to its parent (as the real one does);
 * `settle(id, status)` plays the reviewer's end of turn.
 */
function fakeRegistry() {
  const sessions = new Map<string, SessionMeta>()
  const events = new Map<string, EventRow[]>()
  const subs = new Map<string, Set<(row: EventRow) => void>>()
  const sent: { id: string; text: string }[] = []
  /** what a landing no call waits on delivers (deliverAgentReport), and the lines held for a next turn (whisper) */
  const reports: { id: string; text: string; quiet?: boolean; status: string }[] = []
  const whispers: { id: string; text: string }[] = []
  const steerWaiters = new Map<string, Set<(heard: { text: string; ask: boolean }) => void>>()
  const metaListeners = new Set<(m: SessionMeta, producer: string) => void>()
  /** threads whose last turn a person's Stop ended (the tree stop reaches a reviewer) */
  const stoppedByHim = new Set<string>()
  let n = 0
  const settings = new Map<string, string>()
  let review: ReviewSettings | null = null
  const meta = (over: Partial<SessionMeta>): SessionMeta => ({
    id: `s${++n}`,
    parentId: null,
    projectId: 'p1',
    workspaceId: 'w1',
    threadType: 'implementation',
    planPath: null,
    provider: 'claude',
    model: 'claude-haiku-5-5',
    reasoning: 'medium',
    agentType: 'implementer',
    title: 't',
    cwd: '/repo',
    status: 'idle',
    pinned: false,
    archived: false,
    permission: 'auto',
    fast: false,
    ultrafast: false,
    context1m: false,
    busySince: null,
    pausedAt: null,
    frozenActiveElapsed: null,
    nativeId: null,
    createdAt: 1,
    updatedAt: 1,
    ...over
  } as SessionMeta)
  const append = (id: string, event: AgentEvent): void => {
    const list = events.get(id) ?? []
    const row: EventRow = { sessionId: id, seq: list.length + 1, ts: Date.now(), event }
    list.push(row)
    events.set(id, list)
    for (const l of subs.get(id) ?? []) l(row)
  }
  const registry: MergeReviewDeps['registry'] = {
    get: (id) => sessions.get(id) ?? null,
    eventsAfter: (id, after) => (events.get(id) ?? []).filter((r) => r.seq > after),
    subscribe: (id, l) => {
      const set = subs.get(id) ?? new Set()
      set.add(l)
      subs.set(id, set)
      return () => set.delete(l)
    },
    append,
    interrupt: async (id) => {
      const m = sessions.get(id)
      if (m) settle(id, 'idle')
    },
    getProject: () => ({ id: 'p1', workspaceId: 'w1', name: 'p', mode: 'local', branch: 'master', cwd: '/repo', archived: false, createdAt: 1 }),
    effectiveReview: () => ({ settings: review ?? DEFAULT_REVIEW_SETTINGS, source: review ? 'project' : 'default' }),
    create: async (raw) => {
      const m = meta({
        ...(raw as Partial<SessionMeta>),
        status: 'running',
        threadType: null,
        permission: (raw.permission ?? 'auto') as SessionMeta['permission']
      })
      sessions.set(m.id, m)
      if (raw.parentId) append(raw.parentId, { type: 'agent-spawned', childSessionId: m.id })
      return m
    },
    send: async (id, text) => {
      sent.push({ id, text })
    },
    nextSteer: (id) => {
      let resolve!: (heard: { text: string; ask: boolean }) => void
      const promise = new Promise<{ text: string; ask: boolean }>((r) => (resolve = r))
      const set = steerWaiters.get(id) ?? new Set()
      set.add(resolve)
      steerWaiters.set(id, set)
      return { promise, cancel: () => void set.delete(resolve) }
    },
    onMeta: (l) => {
      metaListeners.add(l)
      return () => metaListeners.delete(l)
    },
    deliverAgentReport: (id, report) => {
      reports.push({ id, text: report.text, quiet: report.quiet, status: report.status })
    },
    whisper: (id, text) => {
      whispers.push({ id, text })
    },
    lastTurnStopped: (id) => stoppedByHim.has(id)
  }
  const settle = (id: string, status: SessionMeta['status']): void => {
    const m = sessions.get(id)
    if (!m) return
    sessions.set(id, { ...m, status })
    append(id, { type: 'status', status })
    for (const l of metaListeners) l({ ...m, status }, 'test')
  }
  /** The person's message into the thread's live turn (sessions.ts resolveSteerWaiters). */
  const steer = (id: string, text: string, ask = false): void => {
    const set = steerWaiters.get(id)
    steerWaiters.delete(id)
    for (const w of set ?? []) w({ text, ask })
  }
  const add = (over: Partial<SessionMeta>): SessionMeta => {
    const m = meta(over)
    sessions.set(m.id, m)
    return m
  }
  const store = {
    getSetting: (k: string) => settings.get(k) ?? null,
    setSetting: (k: string, v: string | null) => (v === null ? settings.delete(k) : settings.set(k, v)),
    settingsWithPrefix: (p: string) => new Map([...settings].filter(([k]) => k.startsWith(p)))
  }
  return {
    registry,
    store,
    sent,
    reports,
    whispers,
    steer,
    /** Stop reaching a thread still queued: archived, its status untouched, the meta pushed. */
    archive: (id: string): void => {
      const m = sessions.get(id)
      if (!m) return
      const next = { ...m, status: 'queued' as const, archived: true }
      sessions.set(id, next)
      for (const l of metaListeners) l(next, 'test')
    },
    /** A person's Stop on a thread: its turn ends and reads as stopped. */
    stop: (id: string): void => {
      stoppedByHim.add(id)
      settle(id, 'idle')
    },
    steerWaiting: (id: string) => steerWaiters.get(id)?.size ?? 0,
    metaListening: () => metaListeners.size,
    settings,
    sessions,
    add,
    settle,
    append,
    setReview: (r: ReviewSettings | null) => (review = r),
    rows: (id: string) => events.get(id) ?? [],
    /** the thread's notice rows of one kind (the review rows by default; every merge also lands a gate row) */
    notices: (id: string, kind: string | null = 'review') =>
      (events.get(id) ?? [])
        .map((r) => r.event)
        .filter((e) => e.type === 'notice' && (kind === null || e.kind === kind)) as Extract<AgentEvent, { type: 'notice' }>[],
    reviewer: () => [...sessions.values()].find((s) => s.agentType === 'reviewer') ?? null
  }
}

function fakeGit(over: Partial<NonNullable<MergeReviewDeps['git']>> = {}) {
  const calls: string[] = []
  /** the commit each merge named (undefined: the branch's head, as a branch that is the target lands) */
  const pinned: (string | undefined)[] = []
  const bundle: MergeBundle = {
    cwd: '/repo',
    branch: 'feature',
    target: 'master',
    base: 'base0000000',
    head: 'head0000000',
    diff: '--- a/x.ts\n+++ b/x.ts\n+const y = 1\n',
    diffTruncated: false,
    commits: 'abc123 feature: do the thing\n',
    files: ['x.ts'],
    empty: false
  }
  return {
    calls,
    pinned,
    bundle,
    git: {
      branchOf: async (cwd: string) => (cwd === '/wt' ? 'feature' : 'master'),
      defaultBranchOf: async () => 'master',
      worktreeOf: async (_cwd: string, branch: string) => (branch === 'feature' ? '/wt' : null),
      hasOrigin: async () => true,
      buildMergeBundle: async () => bundle,
      fastForwardMerge: async (cwd: string, branch: string, target: string, push: boolean, at?: string) => {
        calls.push(`merge ${branch}->${target}@${cwd}${push ? ' push' : ''}`)
        pinned.push(at)
        return { sha: 'head0000000', merged: branch !== target, pushed: push }
      },
      targetMoved: async () => false,
      rebaseOnto: async () => ({ head: 'head0000000', base: 'base0000000', rebased: false }),
      headOf: async () => bundle.head,
      ...over
    }
  }
}

const ON: ReviewSettings = { ...DEFAULT_REVIEW_SETTINGS, beforeMerge: true, provider: 'claude', model: 'claude-haiku-5-5', reasoning: 'low', maxMinutes: 15 }
const finding = (over: Record<string, unknown> = {}) => ({
  file: 'x.ts',
  line: 1,
  summary: 'y is never used',
  failure_scenario: 'nothing reads y',
  verdict: 'CONFIRMED',
  ...over
})
const tick = () => new Promise((r) => setTimeout(r, 5))

let reg: ReturnType<typeof fakeRegistry>
beforeEach(() => {
  reg = fakeRegistry()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('merge_branch from a prototype thread', () => {
  it('refuses in one line that says why, starts no landing, and refuses a subagent under it too', async () => {
    const { git, calls } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const proto = reg.add({ cwd: '/wt', threadType: 'prototype' })
    const text = await reviews.mergeBranch(proto, {})
    expect(text).toBe(PROTOTYPE_NO_MERGE)
    expect(text.split('\n')).toHaveLength(1)
    expect(text).toMatch(/^refused: a prototype thread shows looks and never lands/)
    const child = reg.add({ cwd: '/wt', threadType: null, parentId: proto.id })
    expect(await reviews.mergeBranch(child, { branch: 'feature' })).toBe(PROTOTYPE_NO_MERGE)
    expect(calls).toEqual([])
    expect(reviews.landing(proto.id)).toBeNull()
    expect(reg.notices(proto.id)).toEqual([])
  })

  it('refuses a subagent another host spawned here from under a prototype, and that child\'s own subagents: the mark stands in for the parent this host does not hold', async () => {
    const { git, calls } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const far = reg.add({ cwd: '/wt', threadType: null, parentId: 'a-thread-of-another-host' })
    reg.store.setSetting(`${NO_MERGE_PREFIX}${far.id}`, '1')
    expect(await reviews.mergeBranch(far, {})).toBe(PROTOTYPE_NO_MERGE)
    const under = reg.add({ cwd: '/wt', threadType: null, parentId: far.id })
    expect(await reviews.mergeBranch(under, {})).toBe(PROTOTYPE_NO_MERGE)
    expect(calls).toEqual([])
    // Another host's child with no mark lands as before.
    const plain = reg.add({ cwd: '/wt', threadType: null, parentId: 'a-thread-of-another-host' })
    expect(await reviews.mergeBranch(plain, {})).toContain('Merged feature into master')
  })
})

describe('merge_branch without a review', () => {
  it('merges at once when the setting is off and leaves one plain row', async () => {
    const { git, calls } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/wt' })
    const text = await reviews.mergeBranch(impl, {})
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(text).toContain('Merged feature into master')
    expect(text).toContain('pushed to origin')
    expect(reg.reviewer()).toBeNull()
    expect(reg.notices(impl.id).map((n) => n.review?.outcome)).toEqual(['skipped'])
  })

  it('answers refusals as text: no branch, nothing to merge, a merge that is not a fast-forward', async () => {
    const { git } = fakeGit({
      branchOf: async () => null
    })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/wt' })
    expect(await reviews.mergeBranch(impl, {})).toMatch(/^refused: .*not on a branch/)

    const empty = fakeGit({ buildMergeBundle: async () => ({ ...fakeGit().bundle, empty: true }) })
    expect(await new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git: empty.git }).mergeBranch(impl, {})).toMatch(/^nothing to merge/)

    const noFf = fakeGit({
      fastForwardMerge: async () => {
        throw new MergeRefusal('git merge --ff-only feature failed: not a fast-forward. Rebase feature onto master and merge again.')
      }
    })
    expect(await new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git: noFf.git }).mergeBranch(impl, {})).toMatch(/^refused: git merge --ff-only/)
  })
})

describe('merge_branch under review', () => {
  it('sends the reviewer the diff against the merge-base, the commits, the files and the brief', async () => {
    reg.setReview(ON)
    const { git, bundle } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/wt' })
    reg.append(impl.id, { type: 'user-text', text: 'Build the thing.\n\nWith care.' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    const reviewer = reg.reviewer()!
    expect(reviewer).toMatchObject({ parentId: impl.id, provider: 'claude', model: 'claude-haiku-5-5', reasoning: 'low', permission: 'auto', cwd: '/wt', projectId: 'p1' })
    expect(reviewer.title).toBe('Review: feature → master')
    expect(reg.rows(impl.id).some((r) => r.event.type === 'agent-spawned')).toBe(true)
    const brief = reg.sent.find((s) => s.id === reviewer.id)!.text
    expect(brief).toContain('merge of branch feature into master in /repo')
    expect(brief).toContain('Build the thing.\n\nWith care.')
    expect(brief).toContain(bundle.commits.trim())
    expect(brief).toContain('x.ts')
    expect(brief).toContain(bundle.diff)
    expect(brief).toContain(`${bundle.base.slice(0, 10)}..${bundle.head.slice(0, 10)}`)
    expect(brief).toContain('call report_findings ONCE')
    expect(reviews.isReviewer(reviewer.id)).toBe(true)
    expect(reviews.isReviewer(impl.id)).toBe(false)
    reviews.reportFindings(reviewer, { findings: [] })
    await pending
  })

  it('a thread in the project checkout names its branch; the reviewer runs in that branch\'s worktree', async () => {
    reg.setReview(ON)
    const { git } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/repo' })
    const onTarget = fakeGit({ buildMergeBundle: async () => ({ ...fakeGit().bundle, branch: 'master', empty: true }) })
    expect(await new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git: onTarget.git }).mergeBranch(impl, {})).toMatch(
      /^nothing to do: master has nothing unpushed\. If your work is on another branch/
    )
    const pending = reviews.mergeBranch(impl, { branch: 'feature' })
    await tick()
    const reviewer = reg.reviewer()!
    expect(reviewer.cwd).toBe('/wt')
    expect(reg.sent.find((s) => s.id === reviewer.id)!.text).toContain('The change is checked out in your working directory.')
    reviews.reportFindings(reviewer, { findings: [] })
    await pending
  })

  it("a reviewer's settle never wakes the implementation thread, during the run or after it", async () => {
    reg.setReview(ON)
    const { git } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/wt' })
    expect(settleSuppressed(impl)).toBe(false)
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    const reviewer = reg.reviewer()!
    expect(settleSuppressed(reviewer)).toBe(true)
    reviews.reportFindings(reviewer, { findings: [] })
    await pending
    // The run is forgotten once merged; the reviewer still settles quietly.
    expect(settleSuppressed(reviewer)).toBe(true)
    // And one from before a restart, known only by its title.
    expect(settleSuppressed(reg.add({ agentType: 'reviewer', title: 'Review: x → master', parentId: impl.id }))).toBe(true)
    expect(settleSuppressed(reg.add({ agentType: 'reviewer', title: 'Audit the thing', parentId: impl.id }))).toBe(false)
  })

  it('no blocking findings: merges and leaves "Reviewed by …: no blocking findings (2 minor)"', async () => {
    reg.setReview(ON)
    const { git, calls } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/wt' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    const reviewer = reg.reviewer()!
    expect(reviews.reportFindings(reviewer, { findings: [finding({ verdict: 'PLAUSIBLE' }), finding({ verdict: 'PLAUSIBLE', line: 2 })] })).toMatch(/^reported 2 findings/)
    const text = await pending
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(text).toContain('Reviewed by Haiku 5.5: no blocking findings (2 minor)')
    expect(text).toContain('Minor findings (not blocking)')
    const [row] = reg.notices(impl.id)
    expect(row.message).toBe('Reviewed by Haiku 5.5: no blocking findings (2 minor)')
    expect(row.review).toMatchObject({ outcome: 'pass', merged: true, pushed: true, reviewerId: reviewer.id, branch: 'feature', target: 'master' })
    expect(row.review?.minor).toHaveLength(2)
    // A second report is refused: the run has its answer.
    expect(reviews.reportFindings(reviewer, { findings: [] })).toMatch(/^refused/)
  })

  it('blocking findings: holds the merge, lands the card, tells the model to address them', async () => {
    reg.setReview(ON)
    const { git, calls } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/wt' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    const reviewer = reg.reviewer()!
    reviews.reportFindings(reviewer, { findings: [finding(), finding({ verdict: 'PLAUSIBLE', line: 9, summary: 'maybe' })] })
    const text = await pending
    expect(calls).toEqual([])
    expect(text).toMatch(/^HELD: Reviewed by Haiku 5.5: 1 blocking finding \(1 minor\) — merge held\. Address these before merging, then call merge_branch again/)
    expect(text).toContain('1. x.ts:1 [CONFIRMED] — y is never used')
    expect(text).toContain('Failure: nothing reads y')
    const [row] = reg.notices(impl.id)
    expect(row.review).toMatchObject({ outcome: 'held', merged: false })
    expect(row.review?.blocking).toEqual([finding()])
    expect(row.review?.minor.map((f) => f.line)).toEqual([9])
    expect(reviews.heldRun(impl.id, row.review!.runId)).not.toBeNull()
    expect(reviews.heldRun('other', row.review!.runId)).toBeNull()
  })

  it('"any finding" blocks on a plausible one too', async () => {
    reg.setReview({ ...ON, blockOn: 'any' })
    const { git, calls } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/wt' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [finding({ verdict: 'PLAUSIBLE' })] })
    expect(await pending).toMatch(/^HELD/)
    expect(calls).toEqual([])
  })

  it('Merge anyway: merges past a held review, rows it, and survives a restart', async () => {
    reg.setReview(ON)
    const { git, calls } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/wt' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [finding()] })
    await pending
    const runId = reg.notices(impl.id)[0].review!.runId
    // A new instance over the same store: the held run is still there.
    const after = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const result = await after.override(impl.id, runId)
    expect(result).toEqual({ sha: 'head0000000', merged: true, pushed: true })
    expect(calls).toEqual(['merge feature->master@/repo push'])
    const rows = reg.notices(impl.id)
    expect(rows[1].message).toBe('Merged anyway: 1 blocking finding overridden')
    expect(rows[1].review).toMatchObject({ outcome: 'merged-anyway', runId, merged: true })
    await expect(after.override(impl.id, runId)).rejects.toThrow(/no held review/)
    expect(reg.store.settingsWithPrefix('review:run:').size).toBe(0)
  })

  it('a head that passed is not reviewed twice when the merge itself failed', async () => {
    reg.setReview(ON)
    let fail = true
    const { git, calls } = fakeGit({
      fastForwardMerge: async (_cwd, branch, target, push) => {
        if (fail) throw new MergeRefusal('git push origin master failed: rejected')
        calls.push(`merge ${branch}->${target} ${push}`)
        return { sha: 'head0000000', merged: true, pushed: push }
      }
    })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/wt' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [] })
    expect(await pending).toMatch(/^refused: Review passed, but git push origin master failed/)
    fail = false
    const second = await reviews.mergeBranch(impl, {})
    expect(second).toContain('no blocking findings')
    expect([...reg.sessions.values()].filter((s) => s.agentType === 'reviewer')).toHaveLength(1)
    expect(reg.notices(impl.id).map((n) => n.review?.outcome)).toEqual(['pass'])
    expect(reg.notices(impl.id)[0].review?.reason).toBe('already reviewed')
  })

  it('timeout: stops the reviewer, merges, and says the review timed out', async () => {
    vi.useFakeTimers()
    reg.setReview({ ...ON, maxMinutes: 2 })
    const { git, calls } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/wt' })
    const pending = reviews.mergeBranch(impl, {})
    await vi.advanceTimersByTimeAsync(10)
    const reviewer = reg.reviewer()!
    await vi.advanceTimersByTimeAsync(2 * 60_000 + 1)
    const text = await pending
    expect(text).toContain('Review by Haiku 5.5 timed out after 2 min — merged without it')
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(reg.sessions.get(reviewer.id)?.status).toBe('idle')
    expect(reg.notices(impl.id)[0].review).toMatchObject({ outcome: 'timeout', merged: true, minutes: 2 })
    // A report after the timeout is refused: the run is over.
    expect(reviews.reportFindings(reviewer, { findings: [] })).toMatch(/^refused/)
  })

  it('a reviewer that ends without reporting counts as a failed review: merged, said so', async () => {
    reg.setReview(ON)
    const { git, calls } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/wt' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    reg.settle(reg.reviewer()!.id, 'error')
    const text = await pending
    expect(text).toContain('failed to run (the reviewer ended error without reporting) — merged without it')
    expect(calls).toHaveLength(1)
    expect(reg.notices(impl.id)[0].review).toMatchObject({ outcome: 'failed', merged: true })
  })

  it('report_findings outside a review, or with a bad shape, is refused', async () => {
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git: fakeGit().git })
    const impl = reg.add({})
    expect(reviews.reportFindings(impl, { findings: [] })).toMatch(/not the reviewer/)
    reg.setReview(ON)
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    const reviewer = reg.reviewer()!
    expect(reviews.reportFindings(reviewer, { findings: [{ summary: 'no file' }] })).toMatch(/^refused: findings\.0\.file/)
    reviews.reportFindings(reviewer, { findings: [] })
    await pending
  })
})

describe('the gate before the merge', () => {
  it('a batch child runs typecheck alone in its worktree, on the queue, and lands a green gate row', async () => {
    const { git, calls } = fakeGit()
    const { runs, runGate } = fakeGate()
    const landed: Landed[] = []
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue(), onLanded: (l) => landed.push(l) })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    const text = await reviews.mergeBranch(child, {})
    expect(runs).toEqual([{ cwd: '/wt', step: 'typecheck', branch: 'feature', since: undefined }])
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(text).toContain('Merged feature into master')
    expect(text).toContain('Typecheck passed on feature in 1s')
    const gates = reg.notices(child.id, 'gate')
    expect(gates.map((n) => [n.gate?.step, n.gate?.ok, n.message])).toEqual([['typecheck', true, 'Typecheck passed on feature']])
    expect(landed).toEqual([{ session: child, branch: 'feature', target: 'master', sha: 'head0000000', subjects: ['feature: do the thing'] }])
  })

  it('a red typecheck holds the merge: HELD text with the tail, a failed gate row, nothing merged', async () => {
    const { git, calls } = fakeGit()
    const log = 'src/a.ts(3,1): error TS2322: wrong\nsrc/b.ts(9,2): error TS2345: also wrong\nFound 2 errors in 2 files.'
    const { runGate } = fakeGate((o) => (o.step === 'typecheck' ? { ok: false, log, exitCode: 1 } : {}))
    const landed: Landed[] = []
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, onLanded: (l) => landed.push(l) })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    const text = await reviews.mergeBranch(child, {})
    expect(text).toMatch(/^HELD: typecheck failed on feature, 2 errors/)
    expect(text).toContain('error TS2345')
    expect(text).toContain('call merge_branch again')
    expect(calls).toEqual([])
    expect(landed).toEqual([])
    const [row] = reg.notices(child.id, 'gate')
    expect(reg.notices(child.id, null)).toHaveLength(1)
    expect(row.message).toBe('Typecheck failed on feature, 2 errors')
    expect(row.gate).toMatchObject({ step: 'typecheck', branch: 'feature', ok: false, log })
    expect(reg.notices(child.id)).toEqual([])
  })

  it('a thread outside any batch runs the commit tier since the merge-base, serialized like the rest', async () => {
    const { git, calls } = fakeGit()
    const { runs, runGate } = fakeGate()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate })
    const impl = reg.add({ cwd: '/wt' })
    const text = await reviews.mergeBranch(impl, {})
    expect(runs).toEqual([{ cwd: '/wt', step: 'gate', branch: 'feature', since: 'base0000000' }])
    expect(calls).toHaveLength(1)
    expect(text).toContain('Gate passed on feature')
    const red = fakeGate(() => ({ ok: false, log: '✓ typecheck 2s passed\n✗ vitest 40s failed: 1 test', exitCode: 1 }))
    const held = await new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: red.runGate }).mergeBranch(impl, {})
    expect(held).toMatch(/^HELD: gate failed on feature, at vitest/)
  })

  it('two threads gate one at a time through the shared queue, and the waiter hears it', async () => {
    const { git } = fakeGit()
    let release!: () => void
    const gateDone = new Promise<void>((r) => (release = r))
    const order: string[] = []
    const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
      order.push(`start ${o.branch}`)
      if (o.branch === 'feature') await gateDone
      order.push(`end ${o.branch}`)
      return { ok: true, log: '', ms: 5, exitCode: 0 }
    }
    const queue = new GateQueue()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue })
    const a = reg.add({ cwd: '/wt', masterId: 'm' })
    const other = fakeGit({ branchOf: async () => 'second', buildMergeBundle: async () => ({ ...fakeGit().bundle, branch: 'second' }) })
    const reviews2 = new MergeReviews({ registry: reg.registry, store: reg.store, git: other.git, runGate, queue })
    const b = reg.add({ cwd: '/wt2', masterId: 'm' })
    const pa = reviews.mergeBranch(a, {})
    await tick()
    const pb = reviews2.mergeBranch(b, {})
    await tick()
    expect(order).toEqual(['start feature'])
    release()
    await pa
    const tb = await pb
    expect(order).toEqual(['start feature', 'end feature', 'start second', 'end second'])
    expect(tb).toMatch(/in the gate queue behind 1/)
  })

  it('two landings race: one lock holds the gate, the merge and the push; the second rebases onto the moved target under it', async () => {
    // A fake repo: the target's head moves with every merge; a branch whose
    // base is behind it is not a fast-forward until rebased.
    const repo = { target: 'base0000000' }
    const bases = new Map<string, string>([['feature', 'base0000000'], ['second', 'base0000000']])
    const heads = new Map<string, string>([['feature', 'feature-head'], ['second', 'second-head']])
    const calls: string[] = []
    const gitFor = (branch: string) =>
      fakeGit({
        branchOf: async (cwd: string) => (cwd === '/repo' ? 'master' : branch),
        worktreeOf: async (_cwd: string, b: string) => (b === branch ? `/wt-${branch}` : null),
        buildMergeBundle: async () => ({ ...fakeGit().bundle, branch, head: `${branch}-head`, base: bases.get(branch)! }),
        targetMoved: async (_cwd: string, b: string) => bases.get(b) !== repo.target,
        rebaseOnto: async (cwd: string, b: string, target: string) => {
          calls.push(`rebase ${b} onto ${target}@${cwd}`)
          bases.set(b, repo.target)
          heads.set(b, `${b}-rebased`)
          return { head: `${b}-rebased`, base: repo.target, rebased: true }
        },
        headOf: async (_cwd: string, b: string) => heads.get(b)!,
        fastForwardMerge: async (_cwd: string, b: string, target: string, push: boolean) => {
          if (bases.get(b) !== repo.target) throw new MergeRefusal(`git merge --ff-only ${b} failed: not a fast-forward`)
          calls.push(`merge ${b}->${target}${push ? ' push' : ''}`)
          repo.target = `${b}-landed`
          return { sha: repo.target, merged: true, pushed: push }
        }
      }).git
    let release!: () => void
    const gateDone = new Promise<void>((r) => (release = r))
    const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
      calls.push(`gate ${o.branch}`)
      if (o.branch === 'feature') await gateDone
      return { ok: true, log: '', ms: 5, exitCode: 0 }
    }
    const queue = new GateQueue()
    const a = reg.add({ cwd: '/wt-feature', masterId: 'm' })
    const b = reg.add({ cwd: '/wt-second', masterId: 'm' })
    const pa = new MergeReviews({ registry: reg.registry, store: reg.store, git: gitFor('feature'), runGate, queue }).mergeBranch(a, {})
    await tick()
    const pb = new MergeReviews({ registry: reg.registry, store: reg.store, git: gitFor('second'), runGate, queue }).mergeBranch(b, {})
    await tick()
    // The second landing waits for the first's push, not only its typecheck.
    expect(calls).toEqual(['gate feature'])
    release()
    const ta = await pa
    const tb = await pb
    expect(calls).toEqual(['gate feature', 'merge feature->master push', 'rebase second onto master@/wt-second', 'gate second', 'merge second->master push'])
    expect(ta).toContain('Merged feature into master')
    expect(tb).toContain('Merged second into master')
    expect(tb).toContain('rebased onto master first')
    expect(tb).not.toMatch(/^refused/)
    expect(repo.target).toBe('second-landed')
  })

  it('a rebase that hits conflicts refuses the landing and leaves the review standing', async () => {
    const { git, calls } = fakeGit({
      targetMoved: async () => true,
      rebaseOnto: async () => {
        throw new MergeRefusal('rebasing feature onto master (abc) hit conflicts in x.ts; the branch is as it was. Rebase it by hand, resolve them, and merge again.')
      }
    })
    const { runs, runGate } = fakeGate()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    const text = await reviews.mergeBranch(child, {})
    expect(text).toMatch(/^refused: rebasing feature onto master .*hit conflicts in x\.ts/)
    expect(runs).toEqual([])
    expect(calls).toEqual([])
  })

  it('a passed review whose gate failed is not reviewed again on the next call', async () => {
    const { git } = fakeGit()
    const red = fakeGate(() => ({ ok: false, log: 'Found 1 error.', exitCode: 1 }))
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: red.runGate })
    const impl = reg.add({ cwd: '/wt' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [] })
    expect(await p).toMatch(/^HELD: gate failed/)
    const reviewers = [...reg.sessions.values()].filter((s) => s.agentType === 'reviewer').length
    const greenReviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const text = await greenReviews.mergeBranch(impl, {})
    expect(text).toContain('Reviewed by Haiku 5.5: no blocking findings')
    expect(reg.notices(impl.id).at(-1)?.review).toMatchObject({ outcome: 'pass', merged: true, reason: 'already reviewed' })
    expect([...reg.sessions.values()].filter((s) => s.agentType === 'reviewer').length).toBe(reviewers)
  })

  it('Merge anyway past a held review skips the gate but still tells the batch', async () => {
    const { git, calls } = fakeGit()
    const red = fakeGate(() => ({ ok: false, log: 'Found 1 error.', exitCode: 1 }))
    const landed: Landed[] = []
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: red.runGate, onLanded: (l) => landed.push(l) })
    const child = reg.add({ cwd: '/wt', masterId: 'm' })
    const p = reviews.mergeBranch(child, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [finding()] })
    expect(await p).toMatch(/^HELD: Reviewed by/)
    const runId = reg.notices(child.id).at(-1)!.review!.runId
    await reviews.override(child.id, runId)
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(red.runs).toEqual([])
    expect(landed.map((l) => l.branch)).toEqual(['feature'])
  })

  it('subjectsOf reads the bundle log', () => {
    expect(subjectsOf('abc1234 first\nbody line\n\ndef5678 second\n')).toEqual(['first', 'second'])
  })
})

/** A promise a test settles by hand. */
function gate<T = void>() {
  let open!: (v: T) => void
  const closed = new Promise<T>((r) => (open = r))
  return { closed, open }
}
const ticks = async (n = 4) => {
  for (let i = 0; i < n; i++) await tick()
}

describe('a landing gives way to a message', () => {
  it('with no steer the call waits and answers as before: no report, no line, no promise kept', async () => {
    const { git, calls } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const text = await reviews.mergeBranch(impl, {})
    expect(text).toMatch(/^Merged feature into master\. master is at head000000, pushed to origin\. Gate passed on feature in 1s\.$/)
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(reg.reports).toEqual([])
    expect(reg.whispers).toEqual([])
    expect([...reg.settings.keys()].filter((k) => k.startsWith('landing:'))).toEqual([])
    // Nothing is left listening on the thread.
    expect(reg.steerWaiting(impl.id)).toBe(0)
    expect(reg.metaListening()).toBe(0)
  })

  it('a question into the landing lets go the same way and says to answer it, never to act on it', async () => {
    const { git } = fakeGit()
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'has it landed?', true)
    const text = await p
    expect(text).toMatch(/^NOT LANDED YET\./)
    expect(text).toContain('has it landed?')
    expect(text).toContain('Answer that question now; change nothing and start nothing because of it.')
    expect(text).not.toContain('Act on that message now.')
    reviews.reportFindings(reg.reviewer()!, { findings: [] })
    await ticks()
  })

  it('steered during the review: answers at once, never as landed; the landing goes on and reports LANDED', async () => {
    const { git, calls } = fakeGit()
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'From the master: hold the deploy note.')
    const text = await p
    expect(text).toMatch(/^NOT LANDED YET\. The landing of feature into master is still running: in review by Haiku 5\.5, \d+s so far of at most 15 min\./)
    expect(text).toContain('From the master: hold the deploy note.')
    expect(text).toContain('<merge-report>')
    // Nothing in it says the branch is in: no sha, no "Merged", no "pushed".
    expect(text).not.toMatch(/Merged |is at [0-9a-f]{6}|pushed to origin|no blocking findings/)
    expect(calls).toEqual([])
    expect(reg.reports).toEqual([])
    expect(reg.settings.get(`landing:promised:${impl.id}`)).toBe(JSON.stringify({ branch: 'feature', target: 'master' }))
    // The reviewer still reports into the run, and the merge follows.
    reviews.reportFindings(reg.reviewer()!, { findings: [] })
    await ticks()
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0]).toMatchObject({ id: impl.id, quiet: true, status: 'done' })
    expect(reg.reports[0].text).toMatch(/^<merge-report>\nThe landing merge_branch began \(feature into master\) has ended, and no call was left waiting on it: this is its whole outcome\. LANDED\. Reviewed by Haiku 5\.5: no blocking findings\. master is at head000000, pushed to origin\./)
    expect(reg.reports[0].text).toMatch(/<\/merge-report>$/)
    expect(reg.settings.has(`landing:promised:${impl.id}`)).toBe(false)
    expect(reg.whispers).toEqual([])
  })

  it('steered in the gate queue: says who it waits behind, then lands and reports', async () => {
    const { git, calls } = fakeGit()
    const queue = new GateQueue()
    const ahead = gate()
    void queue.run('gate Batch one', () => ahead.closed)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'status?')
    const text = await p
    expect(text).toMatch(/^NOT LANDED YET\. The landing of feature into master is still running: in the gate queue behind 1 \(gate Batch one\), \d+s so far\./)
    expect(calls).toEqual([])
    ahead.open()
    await ticks()
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0].text).toContain('this is its whole outcome. LANDED. Merged feature into master.')
  })

  it('steered during the gate: says the step that runs; a red gate reports NOT LANDED with the tail', async () => {
    const { git, calls } = fakeGit()
    const running = gate<Partial<GateRunResult>>()
    const runGate = async (o: GateRunOptions): Promise<GateRunResult> => ({ ok: true, log: `stub ${o.step}`, ms: 1200, exitCode: 0, ...(await running.closed) })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'status?')
    expect(await p).toMatch(/^NOT LANDED YET\. The landing of feature into master is still running: running typecheck, \d+s so far\./)
    running.open({ ok: false, log: 'src/x.ts(3,1): error TS2322: nope\nFound 1 error.', exitCode: 1 })
    await ticks()
    expect(calls).toEqual([])
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0]).toMatchObject({ status: 'failed', quiet: true })
    expect(reg.reports[0].text).toMatch(/whole outcome\. NOT LANDED\. HELD: typecheck failed/)
    expect(reg.reports[0].text).toContain('error TS2322: nope')
    expect(reg.reports[0].text).toContain('call merge_branch again')
  })

  it('a review that holds after the call let go reports HELD with the findings', async () => {
    const { git, calls } = fakeGit()
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'status?')
    await p
    reviews.reportFindings(reg.reviewer()!, { findings: [finding()] })
    await ticks()
    expect(calls).toEqual([])
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0].status).toBe('failed')
    expect(reg.reports[0].text).toMatch(/whole outcome\. NOT LANDED\. HELD: Reviewed by Haiku 5\.5: 1 blocking finding — merge held/)
    expect(reg.reports[0].text).toContain('x.ts:1 [CONFIRMED] — y is never used')
    // The card is in the transcript as it is for a call that waited.
    expect(reg.notices(impl.id).at(-1)?.review).toMatchObject({ outcome: 'held', merged: false })
  })

  it('a second call joins the landing in flight: one landing, the outcome answered once, no report', async () => {
    const { git, calls } = fakeGit()
    const running = gate()
    const gateRuns: string[] = []
    const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
      gateRuns.push(o.branch)
      await running.closed
      return { ok: true, log: '', ms: 1200, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const first = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'status?')
    expect(await first).toMatch(/^NOT LANDED YET/)
    // The model acted on the message and waits again: the same landing, no second gate.
    const second = reviews.mergeBranch(impl, { branch: 'feature' })
    await tick()
    expect(gateRuns).toEqual(['feature'])
    // Another branch while it runs is refused at once, and starts nothing.
    expect(await reviews.mergeBranch(impl, { branch: 'other' })).toMatch(/^refused: this thread's landing of feature into master is still running \(running typecheck, .*Nothing was started for other\./)
    running.open()
    const text = await second
    expect(text).toMatch(/^This is the landing already under way \(begun \d+s ago\); no second one was started\. Merged feature into master\./)
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(gateRuns).toEqual(['feature'])
    expect(reg.reports).toEqual([])
    expect(reg.settings.has(`landing:promised:${impl.id}`)).toBe(false)
    // The flight is over: the next call is a landing of its own.
    expect(await reviews.mergeBranch(impl, {})).toMatch(/^Merged feature into master/)
  })

  it('a second call gives way to a steer too, and two calls that both wait both answer', async () => {
    const { git, calls } = fakeGit()
    const running = gate()
    const runGate = async (): Promise<GateRunResult> => {
      await running.closed
      return { ok: true, log: '', ms: 1200, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const a = reviews.mergeBranch(impl, {})
    const b = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'one')
    expect(await a).toMatch(/^NOT LANDED YET/)
    expect(await b).toMatch(/^NOT LANDED YET/)
    const c = reviews.mergeBranch(impl, {})
    const d = reviews.mergeBranch(impl, {})
    await tick()
    running.open()
    expect(await c).toContain('Merged feature into master')
    expect(await d).toContain('Merged feature into master')
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(reg.reports).toEqual([])
  })

  it('a landing that ends in the instant a steer comes is answered by the call, not lost', async () => {
    const { git } = fakeGit()
    const running = gate()
    const runGate = async (): Promise<GateRunResult> => {
      await running.closed
      return { ok: true, log: '', ms: 1200, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    // The steer wins the race by a microtask; the landing ends before the call reads it.
    reg.steer(impl.id, 'status?')
    running.open()
    const text = await p
    await ticks()
    const told = text.startsWith('NOT LANDED YET') ? reg.reports.map((r) => r.text) : [text]
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('Merged feature into master')
  })
})

describe('Stop under a landing', () => {
  it('during the review: the reviewer stops, nothing merges, the thread hears at its next turn, and the next call reviews afresh', async () => {
    const { git, calls } = fakeGit()
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const stop = new AbortController()
    const p = reviews.mergeBranch(impl, {}, stop.signal)
    await tick()
    const reviewer = reg.reviewer()!
    stop.abort()
    reg.settle(impl.id, 'idle')
    const text = await p
    expect(text).toMatch(/^CANCELLED before the merge: the turn that waited on this landing ended \(Stop, Pause or a lost harness\) while it was in review by Haiku 5\.5/)
    expect(text).toContain('Nothing was merged into master.')
    expect(calls).toEqual([])
    expect(reg.sessions.get(reviewer.id)?.status).toBe('idle')
    // No wake: a held line, not a report.
    expect(reg.reports).toEqual([])
    expect(reg.whispers).toHaveLength(1)
    expect(reg.whispers[0].text).toMatch(/^<merge-report>\nThe landing merge_branch began \(feature into master\) has ended, and no call was left waiting on it: this is its whole outcome\. NOT LANDED\. CANCELLED before the merge/)
    // A late report from the stopped reviewer changes nothing.
    expect(reviews.reportFindings(reviewer, { findings: [] })).toMatch(/^refused/)
    await ticks()
    expect(calls).toEqual([])
    // Asked to go on, the thread lands again: a new review of the head.
    reg.settle(impl.id, 'running')
    const again = reviews.mergeBranch(impl, {})
    await tick()
    const second = [...reg.sessions.values()].filter((s) => s.agentType === 'reviewer')
    expect(second).toHaveLength(2)
    reviews.reportFindings(second[1], { findings: [] })
    expect(await again).toContain('Reviewed by Haiku 5.5: no blocking findings')
    expect(calls).toEqual(['merge feature->master@/repo push'])
  })

  it('in the gate queue: it is over at once, and when its turn comes it runs nothing', async () => {
    const { git, calls } = fakeGit()
    const queue = new GateQueue()
    const ahead = gate()
    void queue.run('land other', () => ahead.closed)
    const { runs, runGate } = fakeGate()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const stop = new AbortController()
    const p = reviews.mergeBranch(impl, {}, stop.signal)
    await tick()
    stop.abort()
    reg.settle(impl.id, 'idle')
    // The queue has not moved: the thread is told now, not when the job ahead ends.
    expect(await p).toMatch(/^CANCELLED before the merge: .* while it was in the gate queue behind 1 \(land other\)/)
    expect(reg.whispers).toHaveLength(1)
    // It left the line: the board no longer reads it as waiting there.
    expect(queue.labels).toEqual(['land other'])
    expect(queue.aheadOf(impl.id)).toBeNull()
    // Asked to go on: a landing of its own takes the place.
    reg.settle(impl.id, 'running')
    const again = reviews.mergeBranch(impl, {})
    await tick()
    expect(runs).toEqual([])
    ahead.open()
    expect(await again).toMatch(/^Merged feature into master/)
    expect(runs).toHaveLength(1)
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(reg.notices(impl.id, 'gate')).toHaveLength(1)
    expect(queue.busy).toBe(false)
  })

  it('during the gate: the run is told to stop, lands no row, and nothing merges even when it came back green', async () => {
    const { git, calls } = fakeGit()
    let signal: AbortSignal | undefined
    const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
      signal = o.signal
      await new Promise<void>((r) => o.signal?.addEventListener('abort', () => r(), { once: true }))
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const stop = new AbortController()
    const p = reviews.mergeBranch(impl, {}, stop.signal)
    await tick()
    expect(signal?.aborted).toBe(false)
    stop.abort()
    expect(await p).toMatch(/^CANCELLED before the merge: .* while it was running typecheck/)
    expect(signal?.aborted).toBe(true)
    expect(calls).toEqual([])
    expect(reg.notices(impl.id, null)).toEqual([])
  })

  it('once the merge has begun it finishes, and the thread hears LANDED at its next turn', async () => {
    const pushing = gate()
    const { git, calls } = fakeGit({
      fastForwardMerge: async (cwd: string, branch: string, target: string, push: boolean) => {
        calls.push('merge begins')
        await pushing.closed
        calls.push(`merge ${branch}->${target}@${cwd}${push ? ' push' : ''}`)
        return { sha: 'head0000000', merged: true, pushed: push }
      }
    })
    const landed: Landed[] = []
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue(), onLanded: (l) => landed.push(l) })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const stop = new AbortController()
    const p = reviews.mergeBranch(impl, {}, stop.signal)
    await tick()
    expect(calls).toEqual(['merge begins'])
    stop.abort()
    await tick()
    reg.settle(impl.id, 'idle')
    pushing.open()
    expect(await p).toMatch(/^Merged feature into master\. master is at head000000, pushed to origin/)
    expect(calls).toEqual(['merge begins', 'merge feature->master@/repo push'])
    expect(landed.map((l) => l.branch)).toEqual(['feature'])
    expect(reg.reports).toEqual([])
    expect(reg.whispers).toHaveLength(1)
    expect(reg.whispers[0].text).toContain('this is its whole outcome. LANDED. Merged feature into master.')
    expect(reg.notices(impl.id).at(-1)?.review).toMatchObject({ merged: true, pushed: true })
  })

  it('a turn that ends with no abort signal (a bridge thread, Pause, a lost harness) cancels the same way, and the line waits for the turn to be over', async () => {
    const { git, calls } = fakeGit()
    const running = gate()
    const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
      await Promise.race([running.closed, new Promise<void>((r) => o.signal?.addEventListener('abort', () => r(), { once: true }))])
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    // A card opens and closes in the same turn: still live.
    reg.settle(impl.id, 'waiting')
    reg.settle(impl.id, 'running')
    await tick()
    expect(reg.whispers).toEqual([])
    reg.settle(impl.id, 'paused')
    expect(await p).toMatch(/^CANCELLED before the merge/)
    expect(calls).toEqual([])
    expect(reg.whispers).toHaveLength(1)
    expect(reg.metaListening()).toBe(0)
  })

  it('an abort that outruns the status holds the line until the turn is over', async () => {
    const { git } = fakeGit()
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const stop = new AbortController()
    const p = reviews.mergeBranch(impl, {}, stop.signal)
    await tick()
    stop.abort()
    await p
    await ticks()
    // The row still reads running: a line whispered now could die with the turn.
    expect(reg.whispers).toEqual([])
    reg.settle(impl.id, 'idle')
    await tick()
    expect(reg.whispers).toHaveLength(1)
    expect(reg.metaListening()).toBe(0)
  })

  it('a landing no call waits on is not the stopped turn\'s: it lands and reports', async () => {
    const { git, calls } = fakeGit()
    const running = gate()
    const runGate = async (): Promise<GateRunResult> => {
      await running.closed
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const stop = new AbortController()
    const p = reviews.mergeBranch(impl, {}, stop.signal)
    await tick()
    reg.steer(impl.id, 'answer me')
    expect(await p).toMatch(/^NOT LANDED YET/)
    // Stop after the call returned: the turn ends, the landing is on its own.
    stop.abort()
    reg.settle(impl.id, 'idle')
    running.open()
    await ticks()
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0].text).toContain('LANDED. Merged feature into master.')
    expect(reg.whispers).toEqual([])
  })
})

describe('what a freed thread cannot slip past its landing', () => {
  it('a branch that moved while it landed is refused: the newer commits were not reviewed or gated', async () => {
    let head = 'head0000000'
    const { git, calls } = fakeGit({ headOf: async () => head })
    const running = gate()
    const runGate = async (): Promise<GateRunResult> => {
      await running.closed
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'also fix the typo before you land')
    await p
    // The thread commits the fix while its typecheck still runs on the old head.
    head = 'head1111111'
    running.open()
    await ticks()
    expect(calls).toEqual([])
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0].text).toMatch(/NOT LANDED\. refused: feature moved while it was landing \(head000000 when the landing read it, head111111 now\), so the newer commits were not reviewed or gated\. Nothing was merged\./)
  })

  it('a branch that moved before its turn in the queue is refused before the gate runs', async () => {
    let head = 'head0000000'
    const { git, calls } = fakeGit({ headOf: async () => head })
    const queue = new GateQueue()
    const ahead = gate()
    void queue.run('land other', () => ahead.closed)
    const { runs, runGate } = fakeGate()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue })
    const impl = reg.add({ cwd: '/wt', masterId: 'm' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    head = 'head1111111'
    ahead.open()
    expect(await p).toMatch(/^refused: feature moved while it was landing/)
    expect(runs).toEqual([])
    expect(calls).toEqual([])
  })

  it('a head that cannot be read merges nothing', async () => {
    const { git, calls } = fakeGit({
      headOf: async () => {
        throw new Error('unknown revision feature')
      }
    })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', masterId: 'm' })
    expect(await reviews.mergeBranch(impl, {})).toMatch(/^refused: could not read feature's head before the merge \(unknown revision feature\); nothing was merged/)
    expect(calls).toEqual([])
  })
})

describe('a promised report across a restart', () => {
  it('a landing the app died under is reported as not finished, once, and only to a thread still here', async () => {
    const { git } = fakeGit()
    const impl = reg.add({ cwd: '/wt' })
    const gone = reg.add({ cwd: '/wt', archived: true })
    reg.settings.set(`landing:promised:${impl.id}`, JSON.stringify({ branch: 'feature', target: 'master' }))
    reg.settings.set(`landing:promised:${gone.id}`, JSON.stringify({ branch: 'old', target: 'master' }))
    reg.settings.set('landing:promised:nobody', '{')
    new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, lostReportDelayMs: 0 })
    // Still owed until it is handed over: a second restart inside the wait loses nothing.
    expect([...reg.settings.keys()].filter((k) => k.startsWith('landing:'))).toHaveLength(3)
    await ticks()
    expect([...reg.settings.keys()].filter((k) => k.startsWith('landing:'))).toEqual([])
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0]).toMatchObject({ id: impl.id, quiet: true, status: 'failed' })
    expect(reg.reports[0].text).toMatch(/^<merge-report>\nThe app restarted while the landing merge_branch began \(feature into master\) was running\. The app does not know how far it got: it may have merged, merged and pushed, or neither\./)
    // It claims neither outcome.
    expect(reg.reports[0].text).not.toMatch(/LANDED/)
    // A second boot has nothing left to say.
    new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, lostReportDelayMs: 0 })
    await ticks()
    expect(reg.reports).toHaveLength(1)
  })
})

describe('what the review of the change added', () => {
  it('the merge names the commit that was checked, never the branch (a branch that is the target lands as itself)', async () => {
    const a = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git: a.git, runGate: green, queue: new GateQueue() })
    await reviews.mergeBranch(reg.add({ cwd: '/wt', masterId: 'm' }), {})
    expect(a.pinned).toEqual(['head0000000'])
    const b = fakeGit({ buildMergeBundle: async () => ({ ...fakeGit().bundle, branch: 'master' }) })
    const onTarget = new MergeReviews({ registry: reg.registry, store: reg.store, git: b.git, runGate: green, queue: new GateQueue() })
    await onTarget.mergeBranch(reg.add({ cwd: '/repo', masterId: 'm' }), {})
    expect(b.pinned).toEqual([undefined])
  })

  it('a rebase that began from another head than the one checked refuses the landing', async () => {
    const { git, calls } = fakeGit({
      targetMoved: async () => true,
      rebaseOnto: async () => ({ head: 'head2222222', base: 'base1111111', rebased: true, from: 'head1111111' })
    })
    const { runs, runGate } = fakeGate()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const text = await reviews.mergeBranch(reg.add({ cwd: '/wt', masterId: 'm' }), {})
    expect(text).toMatch(/^refused: feature moved while it was landing \(head000000 when the landing read it, head111111 when the rebase began\)/)
    expect(runs).toEqual([])
    expect(calls).toEqual([])
  })

  it('a worktree that left the branch while its gate ran lands nothing', async () => {
    let on = 'feature'
    const { git, calls } = fakeGit({ branchOf: async (cwd: string) => (cwd === '/wt' ? on : 'master') })
    const runGate = async (): Promise<GateRunResult> => {
      on = 'other'
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const text = await reviews.mergeBranch(reg.add({ cwd: '/wt', masterId: 'm' }), {})
    expect(text).toMatch(/^refused: \/wt left feature while its typecheck ran, so the run did not check what would land\. Nothing was merged\./)
    expect(calls).toEqual([])
  })

  it("the person's Stop reaches the reviewer of a landing no call waits on: nothing merges, and no report wakes the thread", async () => {
    const { git, calls } = fakeGit()
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'answer me')
    expect(await p).toMatch(/^NOT LANDED YET/)
    // Stop on the thread stops its children too: the reviewer ends with no report.
    reg.settle(impl.id, 'idle')
    reg.stop(reg.reviewer()!.id)
    await ticks()
    expect(calls).toEqual([])
    expect(reg.reports).toEqual([])
    expect(reg.whispers).toHaveLength(1)
    expect(reg.whispers[0].text).toMatch(/NOT LANDED\. CANCELLED before the merge: the review of feature was stopped \(Stop or Pause on this thread\) before it reported\. Nothing was merged into master\./)
    expect(reg.settings.has(`landing:promised:${impl.id}`)).toBe(false)
    expect(reviews.landing(impl.id)).toBeNull()
  })

  it('a paused reviewer is no failed review either, and a call that still waits answers the cancel itself', async () => {
    const { git, calls } = fakeGit()
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const impl = reg.add({ cwd: '/wt' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.settle(reg.reviewer()!.id, 'paused')
    expect(await p).toMatch(/^CANCELLED before the merge: the review of feature was stopped/)
    expect(calls).toEqual([])
    expect(reg.whispers).toEqual([])
    expect(reg.reports).toEqual([])
  })

  it('Stop while the batch is asked whether to hold still cancels: the merge has not begun', async () => {
    const { git, calls } = fakeGit()
    const asked = gate<string | null>()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue(), hold: () => asked.closed })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const stop = new AbortController()
    const p = reviews.mergeBranch(impl, {}, stop.signal)
    await tick()
    stop.abort()
    reg.settle(impl.id, 'idle')
    asked.open(null)
    expect(await p).toMatch(/^CANCELLED before the merge/)
    expect(calls).toEqual([])
  })

  it('a push that fails after the merge is reported in its own words, under neither LANDED nor NOT LANDED', async () => {
    const { git } = fakeGit({
      fastForwardMerge: async () => {
        throw new MergeRefusal('merged feature into master, but git push origin master failed: remote hung up')
      }
    })
    const running = gate()
    const runGate = async (): Promise<GateRunResult> => {
      await running.closed
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'status?')
    await p
    running.open()
    await ticks()
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0].text).toContain('this is its whole outcome. refused: merged feature into master, but git push origin master failed: remote hung up')
    expect(reg.reports[0].text).not.toMatch(/LANDED\./)
  })

  it('a call for another branch does not join a landing that has yet to read its own branch', async () => {
    const reading = gate<string>()
    const { git, calls } = fakeGit({ branchOf: async (cwd: string) => (cwd === '/wt' ? reading.closed : 'master') })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', masterId: 'm' })
    const first = reviews.mergeBranch(impl, {})
    const other = reviews.mergeBranch(impl, { branch: 'other' })
    await tick()
    expect(reviews.landing(impl.id)).toBe('starting')
    reading.open('feature')
    expect(await other).toMatch(/^refused: this thread's landing of feature into master is still running/)
    expect(await first).toMatch(/^Merged feature into master/)
    expect(calls).toEqual(['merge feature->master@/repo push'])
  })

  it('one call of two ending does not stop the landing the other still waits on', async () => {
    const { git, calls } = fakeGit()
    const running = gate()
    const runGate = async (): Promise<GateRunResult> => {
      await running.closed
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const gone = new AbortController()
    const a = reviews.mergeBranch(impl, {}, gone.signal)
    const b = reviews.mergeBranch(impl, {})
    await tick()
    gone.abort()
    expect(await a).toBe('aborted')
    running.open()
    expect(await b).toContain('Merged feature into master')
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(reg.whispers).toEqual([])
    expect(reg.reports).toEqual([])
  })
})

describe('what the second round of review added', () => {
  it('Merge anyway takes the branch as it stands: a fix made after the hold is rebased and merged, not refused as moved', async () => {
    const { git, calls } = fakeGit({
      targetMoved: async () => true,
      rebaseOnto: async () => ({ head: 'head3333333', base: 'base1111111', rebased: true, from: 'head2222222' })
    })
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const impl = reg.add({ cwd: '/wt' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [finding()] })
    expect(await p).toMatch(/^HELD: Reviewed by/)
    const runId = reg.notices(impl.id).at(-1)!.review!.runId
    await reviews.override(impl.id, runId)
    expect(calls).toEqual(['merge feature->master@/repo push'])
  })

  it('a branch the thread itself rebased under its landing is refused, though the lock found nothing to rebase', async () => {
    const { git, calls } = fakeGit({
      targetMoved: async () => true,
      rebaseOnto: async () => ({ head: 'head4444444', base: 'base1111111', rebased: false })
    })
    const { runs, runGate } = fakeGate()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const text = await reviews.mergeBranch(reg.add({ cwd: '/wt', masterId: 'm' }), {})
    expect(text).toMatch(/^refused: feature moved while it was landing \(head000000 when the landing read it, head444444 when the rebase began\).* Nothing was merged\./)
    expect(runs).toEqual([])
    expect(calls).toEqual([])
  })

  it('a reviewer taken out of the queue by Stop never reports: the time limit does not merge past it', async () => {
    vi.useFakeTimers()
    const { git, calls } = fakeGit()
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const impl = reg.add({ cwd: '/wt' })
    const p = reviews.mergeBranch(impl, {})
    await vi.advanceTimersByTimeAsync(10)
    const reviewer = reg.reviewer()!
    // Stop on the thread archives a child that was still queued: no settle, no report.
    reg.archive(reviewer.id)
    await vi.advanceTimersByTimeAsync(10)
    // Over at once on the archive, not at the time limit: a retry does not join a dead review.
    expect(reviews.landing(impl.id)).toBeNull()
    expect(await p).toMatch(/^CANCELLED before the merge: the review of feature was stopped/)
    await vi.advanceTimersByTimeAsync(15 * 60_000 + 10)
    expect(calls).toEqual([])
    expect(reg.notices(impl.id)).toEqual([])
  })

  it('tells the batch when the landing is over, once it no longer counts as landing', async () => {
    const { git } = fakeGit()
    const seen: (string | null)[] = []
    const reviews: MergeReviews = new MergeReviews({
      registry: reg.registry,
      store: reg.store,
      git,
      runGate: green,
      queue: new GateQueue(),
      onLanded: (l) => seen.push(`landed while ${reviews.landing(l.session.id)}`),
      onFlightEnd: (s) => seen.push(reviews.landing(s.id))
    })
    const impl = reg.add({ cwd: '/wt', masterId: 'm' })
    await reviews.mergeBranch(impl, {})
    // The batch's look at the landing itself still sees it in flight; the look after does not.
    expect(seen).toEqual(['landed while merging and pushing', null])
    // A landing that did not merge ends the same way.
    const red = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: fakeGate(() => ({ ok: false, log: 'Found 1 error.', exitCode: 1 })).runGate, queue: new GateQueue(), onFlightEnd: () => seen.push('over') })
    await red.mergeBranch(impl, {})
    expect(seen.at(-1)).toBe('over')
  })

  it('a steer while the batch is asked says so, not that the gate still runs', async () => {
    const { git } = fakeGit()
    const asked = gate<string | null>()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue(), hold: () => asked.closed })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'status?')
    expect(await p).toMatch(/is still running: waiting for the batch's word on when it merges\./)
    asked.open(null)
    await ticks()
    expect(reg.reports).toHaveLength(1)
  })

  it('a restart report a new landing has overtaken is dropped with its key, unless that landing now owns the key', async () => {
    const { git } = fakeGit()
    const running = gate()
    const runGate = async (): Promise<GateRunResult> => {
      await running.closed
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const key = `landing:promised:${impl.id}`
    reg.settings.set(key, JSON.stringify({ branch: 'feature', target: 'master' }))
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue(), lostReportDelayMs: 20 })
    // The thread lands again before the report is due, and its call waits.
    const p = reviews.mergeBranch(impl, {})
    await new Promise((r) => setTimeout(r, 40))
    expect(reg.reports).toEqual([])
    expect(reg.settings.has(key)).toBe(false)
    running.open()
    expect(await p).toMatch(/^Merged feature into master/)
    expect(reg.settings.has(key)).toBe(false)
  })
})

describe('what the third round of review added', () => {
  it('Stop during a slow push, then a new turn before it ends: the outcome goes into that turn, not after it', async () => {
    const pushing = gate()
    const { git } = fakeGit({
      fastForwardMerge: async (_cwd: string, branch: string, _target: string, push: boolean) => {
        await pushing.closed
        return { sha: 'head0000000', merged: branch !== 'master', pushed: push }
      }
    })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const stop = new AbortController()
    const p = reviews.mergeBranch(impl, {}, stop.signal)
    await tick()
    stop.abort()
    reg.settle(impl.id, 'idle')
    // He writes again at once; the push ends while that turn runs.
    reg.settle(impl.id, 'running')
    pushing.open()
    await p
    await ticks()
    expect(reg.sessions.get(impl.id)?.status).toBe('running')
    expect(reg.whispers).toHaveLength(1)
    expect(reg.whispers[0].text).toContain('LANDED. Merged feature into master.')
  })

  it('a restart report for another branch than the one now landing is still delivered', async () => {
    const { git } = fakeGit()
    const running = gate()
    const runGate = async (): Promise<GateRunResult> => {
      await running.closed
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const key = `landing:promised:${impl.id}`
    reg.settings.set(key, JSON.stringify({ branch: 'earlier', target: 'master' }))
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue(), lostReportDelayMs: 20 })
    const p = reviews.mergeBranch(impl, {})
    await new Promise((r) => setTimeout(r, 40))
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0].text).toContain('(earlier into master) was running')
    expect(reg.reports[0].text).toContain('call merge_branch with branch master to push it')
    expect(reg.settings.has(key)).toBe(false)
    running.open()
    await p
  })
})

describe('what the fourth round of review added', () => {
  it('a call that names a branch never starts a landing of its own after the one it joined: Stop in between merges nothing', async () => {
    const reading = gate<string | null>()
    const { git, calls } = fakeGit({ branchOf: async (cwd: string) => (cwd === '/detached' ? reading.closed : cwd === '/wt' ? 'feature' : 'master') })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
    // A bridge thread (no abort signal) in a detached checkout: its first call names no branch.
    const impl = reg.add({ cwd: '/detached', status: 'running', masterId: 'm' })
    const first = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'answer me')
    expect(await first).toMatch(/^NOT LANDED YET\. The landing of this thread's branch is still running: starting\./)
    // It names the branch this time; Stop ends the turn while the first lookup is still out.
    const named = reviews.mergeBranch(impl, { branch: 'feature' })
    await tick()
    reg.settle(impl.id, 'idle')
    reading.open(null)
    expect(await named).toMatch(/^refused: \/detached is not on a branch/)
    await ticks()
    expect(calls).toEqual([])
    expect(reviews.landing(impl.id)).toBeNull()
  })

  it('a named call whose joined landing ends without that branch is told so, and starts nothing', async () => {
    const reading = gate<string | null>()
    const { git, calls } = fakeGit({ branchOf: async (cwd: string) => (cwd === '/detached' ? reading.closed : 'master') })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/detached', status: 'running', masterId: 'm' })
    const first = reviews.mergeBranch(impl, {})
    const named = reviews.mergeBranch(impl, { branch: 'feature' })
    await tick()
    reading.open(null)
    expect(await first).toMatch(/^refused: \/detached is not on a branch/)
    expect(await named).toMatch(/^refused: the landing this call joined was not of feature and has ended \(refused: \/detached is not on a branch; pass `branch`\) Nothing was started for feature: call merge_branch for it again\./)
    expect(calls).toEqual([])
  })

  it("his Stop takes the reviewer of a landing no call is on while the thread's own turn is still ending: the line waits for it", async () => {
    const { git } = fakeGit()
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'answer me')
    await p
    // The tree stop reaches the reviewer first; the thread's own row still reads running.
    reg.archive(reg.reviewer()!.id)
    await ticks()
    expect(reviews.landing(impl.id)).toBeNull()
    expect(reg.whispers).toEqual([])
    reg.settle(impl.id, 'idle')
    await tick()
    expect(reg.whispers).toHaveLength(1)
    expect(reg.whispers[0].text).toContain('the review of feature was stopped')
    expect(reg.reports).toEqual([])
  })
})
