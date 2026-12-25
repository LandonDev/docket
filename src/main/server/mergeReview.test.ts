import { CALL_HOLD_MS } from './callHold'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { DEFAULT_REVIEW_SETTINGS, PROTOTYPE_NO_MERGE, type ReviewSettings } from '@shared/review'
import { NO_MERGE_PREFIX } from './landsNothing'
import { MergeRefusal, ShuttingDown, type MergeBundle } from './mergeBranch'
import { GateQueue, lineOf } from './gateQueue'
import { runGateStep, type GateRunOptions, type GateRunResult } from './gateRun'
import { MergeReviews, STACK_MAX, subjectsOf, type Landed, type MergeReviewDeps } from './mergeReview'
import { setLinkSource } from './work/scope'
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
  /** What each create was asked beside its spec: the host's folder, whose pick it is. */
  const internals: unknown[] = []
  /** what a landing no call waits on delivers (deliverAgentReport), and the lines held for a next turn (whisper) */
  const reports: { id: string; text: string; quiet?: boolean; status: string; agentId?: string }[] = []
  /** lines for a next turn: a whisper, or a held report (parked on disk, it rides the next turn and wakes nothing) */
  const whispers: { id: string; text: string; held?: true }[] = []
  /** What each thread's line was told of its landing, in order; null when it ended. */
  const landings: { id: string; line: string | null }[] = []
  /** What `landing(id)` answered as each line was told the landing ended (the row's `landing` reads it then). */
  let landingOf: ((id: string) => string | null) | null = null
  const landingAtEnd: (string | null)[] = []
  const steerWaiters = new Map<string, Set<(heard: { text: string; ask: boolean }) => void>>()
  const metaListeners = new Set<(m: SessionMeta, producer: string) => void>()
  /** threads whose last turn a person's Stop ended (the tree stop reaches a reviewer) */
  const stoppedByHim = new Set<string>()
  let n = 0
  let closed = false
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
    eventsRange: (id, after, limit) => (events.get(id) ?? []).filter((r) => r.seq > after).slice(0, limit),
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
    create: async (raw, internal) => {
      internals.push(internal)
      const m = meta({
        ...(raw as Partial<SessionMeta>),
        // The host names the folder beside the spec (sessions.ts `create`): a project's thread takes no folder from the spec itself.
        cwd: internal?.cwd ?? '/repo',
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
      return 'sent' as const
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
    deliverAgentReport: (id, report, opts) => {
      // A registry that has closed keeps nothing and says so (sessions.ts).
      if (closed) return false
      const into = opts?.hold ? whispers : reports
      // One settle an agent: a newer one takes the place of the one still parked (sessions.ts deliverAgentReport).
      if (report.settle) for (let i = into.length - 1; i >= 0; i--) if ((into[i] as { agentId?: string }).agentId === report.agentId) into.splice(i, 1)
      if (opts?.hold) whispers.push({ id, text: report.text, held: true, ...{ agentId: report.agentId } })
      else reports.push({ id, text: report.text, quiet: report.quiet, status: report.status, agentId: report.agentId })
      return true
    },
    whisper: (id, text) => {
      whispers.push({ id, text })
    },
    lastTurnStopped: (id) => stoppedByHim.has(id),
    setLanding: (id, line) => {
      landings.push({ id, line })
      if (line === null && landingOf) landingAtEnd.push(landingOf(id))
    }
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
    /** The app is shutting down: the registry takes no more reports. */
    close: (): void => void (closed = true),
    open: (): void => void (closed = false),
    whispers,
    landings,
    watchLanding: (f: (id: string) => string | null): void => void (landingOf = f),
    landingAtEnd,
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
    reviewer: () => [...sessions.values()].find((s) => s.agentType === 'reviewer') ?? null,
    internals
  }
}

function fakeGit(over: Partial<NonNullable<MergeReviewDeps['git']>> = {}) {
  const calls: string[] = []
  /** the commit each merge named */
  const pinned: (string | undefined)[] = []
  /** the app's own checkouts: each one made (where, of which commit, node_modules from where), what each holds now, and those dropped */
  const made: { dir: string; sha: string; from: string | null | undefined }[] = []
  const trees = new Map<string, string>()
  const dropped: string[] = []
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
    made,
    trees,
    dropped,
    git: {
      branchOf: async (cwd: string) => (cwd === '/wt' ? 'feature' : 'master'),
      defaultBranchOf: async () => 'master',
      worktreeOf: async (_cwd: string, branch: string) => (branch === 'feature' ? '/wt' : null),
      hasOrigin: async () => true,
      buildMergeBundle: async () => bundle,
      fastForwardMerge: async (cwd: string, branch: string, target: string, push: boolean, at?: string, beforeMove?: () => Promise<void>) => {
        // As the real one: the caller's last check runs in the instant before the target moves.
        await beforeMove?.()
        calls.push(`merge ${branch}->${target}@${cwd}${push ? ' push' : ''}`)
        pinned.push(at)
        // And again right before the push: a refusal there comes after the move, which stays.
        if (push)
          await beforeMove?.().catch((err: unknown) => {
            if (err instanceof MergeRefusal) err.merged = true
            throw err
          })
        return { sha: 'head0000000', merged: branch !== target, pushed: push }
      },
      targetMoved: async () => false,
      rebaseOnto: async () => ({ head: 'head0000000', base: 'base0000000', rebased: false }),
      // The rebase tried at the call: clean unless a test says the branch and the target conflict.
      tryRebase: async (_cwd: string, _tree: string, _branch: string, _target: string, from: string) => ({ head: from, base: 'base0000000', rebased: true }),
      bringAlong: async () => {},
      headOf: async () => bundle.head,
      originHolds: async () => false,
      changedPaths: async () => [],
      unpushedOn: async () => 0,
      treesDirOf: async () => '/trees/repo',
      guardsAt: async () => false,
      treeAt: async (_cwd: string, dir: string, sha: string, from?: string | null) => {
        made.push({ dir, sha, from })
        trees.set(dir, sha)
      },
      // A checkout stays the commit it was pointed at unless a test says a step moved it.
      treeMoved: async (dir: string, sha: string) => (trees.get(dir) === sha ? null : `it is at ${(trees.get(dir) ?? 'nothing').slice(0, 10)} now, and was at ${sha.slice(0, 10)} when the step began`),
      dropTree: async (_cwd: string, dir: string) => {
        dropped.push(dir)
        trees.delete(dir)
      },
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
  it('a reviewer never runs at persistent: a set that names it reviews at the model default', async () => {
    reg.setReview({ ...ON, provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'persistent' })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git: fakeGit().git })
    const impl = reg.add({ cwd: '/wt' })
    reg.append(impl.id, { type: 'user-text', text: 'Build the thing.' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    expect(reg.reviewer()).toMatchObject({ provider: 'codex', model: 'gpt-6.3-astra', reasoning: 'medium' })
    void pending.catch(() => undefined)
  })

  it("a reviewer runs at his Review setting's effort: his lowest effort raises what threads start, never his own settings", async () => {
    reg.setReview({ ...ON, reasoning: 'low' })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git: fakeGit().git })
    const impl = reg.add({ cwd: '/wt' })
    reg.append(impl.id, { type: 'user-text', text: 'Build the thing.' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    expect(reg.reviewer()).toMatchObject({ reasoning: 'low' })
    expect(reg.internals.at(-1)).toMatchObject({ hisPick: true })
    void pending.catch(() => undefined)
  })

  it('sends the reviewer the diff against the merge-base, the commits, the files and the brief', async () => {
    reg.setReview(ON)
    const { git, bundle, made } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/wt' })
    reg.append(impl.id, { type: 'user-text', text: 'Build the thing.\n\nWith care.' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    const reviewer = reg.reviewer()!
    expect(reviewer).toMatchObject({ parentId: impl.id, provider: 'claude', model: 'claude-haiku-5-5', reasoning: 'low', permission: 'auto', projectId: 'p1' })
    // Its own checkout of the head, never the thread's worktree (a freed thread may be editing there).
    expect(reviewer.cwd).toMatch(/^\/trees\/repo\/review-[\w-]{10}$/)
    expect(made).toEqual([{ dir: reviewer.cwd, sha: bundle.head, from: '/wt' }])
    expect(reviewer.title).toBe('Review: feature → master')
    expect(reg.rows(impl.id).some((r) => r.event.type === 'agent-spawned')).toBe(true)
    const brief = reg.sent.find((s) => s.id === reviewer.id)!.text
    expect(brief).toContain('merge of branch feature into master in /repo')
    expect(brief).toContain('Your working directory is a clean checkout of the commit under review (head000000), made for this review')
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

  it("a thread in the project checkout names its branch; the reviewer's checkout takes the node_modules of that branch's worktree", async () => {
    reg.setReview(ON)
    const { git, made } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/repo' })
    const onTarget = fakeGit({ buildMergeBundle: async () => ({ ...fakeGit().bundle, branch: 'master', empty: true }) })
    expect(await new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git: onTarget.git }).mergeBranch(impl, {})).toMatch(
      /^nothing to do: master has nothing unpushed\. If your work is on another branch/
    )
    const pending = reviews.mergeBranch(impl, { branch: 'feature' })
    await tick()
    const reviewer = reg.reviewer()!
    expect(reviewer.cwd).toMatch(/^\/trees\/repo\/review-/)
    expect(made).toEqual([{ dir: reviewer.cwd, sha: 'head0000000', from: '/wt' }])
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

  /** Every reviewer started so far, oldest first. */
  const reviewers = () => [...reg.sessions.values()].filter((x) => x.agentType === 'reviewer')

  it('a reviewer that ends without reporting is no review: a second reviewer is tried, and its report decides', async () => {
    reg.setReview(ON)
    const { git, calls, made } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/wt' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    reg.settle(reviewers()[0].id, 'error')
    await ticks()
    // Nothing merged on the failure; a second reviewer has the same checkout and is told why it was called.
    expect(calls).toEqual([])
    expect(reviewers()).toHaveLength(2)
    expect(reviewers()[1].cwd).toBe(reviewers()[0].cwd)
    expect(made.map((m) => m.dir)).toEqual([reviewers()[0].cwd, reviewers()[0].cwd])
    expect(reg.sent.find((x) => x.id === reviewers()[0].id)!.text).not.toContain('A first reviewer of this change ended without making that call')
    expect(reg.sent.find((x) => x.id === reviewers()[1].id)!.text).toContain('A first reviewer of this change ended without making that call')
    // The first reviewer's late word is nothing; the second's is the review.
    expect(reviews.reportFindings(reviewers()[0], { findings: [finding()] })).toMatch(/^refused/)
    reviews.reportFindings(reviewers()[1], { findings: [] })
    const text = await pending
    expect(text).toMatch(/^Reviewed by Haiku 5\.5: no blocking findings\. master is at head000000, pushed to origin\./)
    expect(calls).toHaveLength(1)
    expect(reg.notices(impl.id).map((n) => n.review?.outcome)).toEqual(['pass'])
  })

  it('a review that gives no report twice holds the merge: HELD in those words, nothing merged, and the next call reviews afresh', async () => {
    reg.setReview(ON)
    const { git, calls, dropped } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/wt' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    reg.settle(reviewers()[0].id, 'error')
    await ticks()
    reg.settle(reviewers()[1].id, 'idle')
    const text = await pending
    expect(text).toBe(
      'HELD: Review by Haiku 5.5 failed to run (the reviewer ended idle without reporting), in 2 tries; the merge did not run and nothing was merged into master. Call merge_branch again to land feature: that call reviews it afresh. If the reviewer cannot run at all, the user can change or turn off the review for this project in Settings → Reviews.'
    )
    expect(calls).toEqual([])
    // No row says "merged without it", and no gate ran.
    expect(reg.notices(impl.id, null)).toEqual([])
    expect(dropped).toEqual([reviewers()[0].cwd])
    expect(reviews.landing(impl.id)).toBeNull()
    // Called again: a third reviewer, whose report lands it.
    const again = reviews.mergeBranch(impl, {})
    await tick()
    expect(reviewers()).toHaveLength(3)
    reviews.reportFindings(reviewers()[2], { findings: [] })
    expect(await again).toMatch(/^Reviewed by Haiku 5\.5: no blocking findings/)
    expect(calls).toHaveLength(1)
  })

  it("the harness's own findings tool is the report too: a reviewer that calls ReportFindings instead of report_findings has reviewed", async () => {
    reg.setReview(ON)
    const { git, calls } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    // Clean: its call, then its turn ends, as a Claude reviewer's does.
    const impl = reg.add({ cwd: '/wt' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    const first = reviewers()[0]
    // A streamed preview of the call is not the call.
    reg.append(first.id, { type: 'tool-call', callId: 'c1', name: 'ReportFindings', input: { findings: [finding()] }, partial: true })
    reg.append(first.id, { type: 'tool-call', callId: 'c1', name: 'ReportFindings', input: { findings: [], level: 'high' } })
    reg.settle(first.id, 'idle')
    expect(await pending).toMatch(/^Reviewed by Haiku 5\.5: no blocking findings\. master is at head000000/)
    expect(reviewers()).toHaveLength(1)
    expect(calls).toHaveLength(1)
    // With findings: held on them, as the app's own tool would hold.
    const other = reg.add({ cwd: '/wt' })
    const held = reviews.mergeBranch(other, {})
    await tick()
    const second = reviewers()[1]
    reg.append(second.id, { type: 'tool-call', callId: 'c2', name: 'ReportFindings', input: { findings: [finding(), finding({ verdict: 'PLAUSIBLE', summary: 'maybe', outcome: 'skipped' })] } })
    reg.settle(second.id, 'idle')
    expect(await held).toMatch(/^HELD: Reviewed by Haiku 5\.5: 1 blocking finding \(1 minor\) — merge held/)
    expect(calls).toHaveLength(1)
    // Another tool of that reviewer, or a call with a shape that is no report, is not one.
    const third = reg.add({ cwd: '/wt' })
    const p3 = reviews.mergeBranch(third, {})
    await tick()
    const r3 = reviewers()[2]
    reg.append(r3.id, { type: 'tool-call', callId: 'c3', name: 'Read', input: { findings: [] } })
    reg.append(r3.id, { type: 'tool-call', callId: 'c4', name: 'ReportFindings', input: { findings: 'none' } })
    await ticks()
    expect(calls).toHaveLength(1)
    reviews.reportFindings(r3, { findings: [] })
    await p3
    expect(calls).toHaveLength(2)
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

describe('conflicts are found at the call, before any wait', () => {
  const conflict = (files: string[]): MergeRefusal => {
    const refusal = new MergeRefusal(`rebasing feature onto master (aaaaaaaaaa) hit conflicts in ${files.join(', ')}; the branch is as it was. Rebase it by hand, resolve them, and merge again.`)
    refusal.conflicts = files
    return refusal
  }

  it('a branch that conflicts with the target answers at once with the files: no review starts, the line is never joined, and nothing moves', async () => {
    reg.setReview(ON)
    const tried: { tree: string; from: string }[] = []
    const { git, calls, made } = fakeGit({
      targetMoved: async () => true,
      tryRebase: async (_cwd, tree, _branch, _target, from) => {
        tried.push({ tree, from })
        throw conflict(['src/a.ts', 'CLAUDE.md'])
      },
      rebaseOnto: async () => {
        throw new Error('the rebase under the lock must not run')
      }
    })
    const queue = new GateQueue()
    // This repo's line is busy: a landing that joined it would wait behind this run.
    let free!: () => void
    const busy = queue.run('gate Batch', () => new Promise<void>((r) => (free = r)), undefined, undefined, undefined, undefined, { line: await lineOf('/repo') })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git, queue })
    const impl = reg.add({ cwd: '/wt' })
    const text = await reviews.mergeBranch(impl, {})
    expect(text).toMatch(/^refused: rebasing feature onto master \(aaaaaaaaaa\) hit conflicts in src\/a\.ts, CLAUDE\.md; the branch is as it was\./)
    expect(text).toMatch(/found at the call, before any review or wait in line: nothing was checked and nothing merged\.$/)
    // In the app's own checkout for trials, from the commit the call read; never the gate's, which the line's holder points.
    expect(tried).toEqual([{ tree: '/trees/repo/try', from: 'head0000000' }])
    expect(made).toEqual([])
    expect(reg.reviewer()).toBeNull()
    expect(queue.labels).toEqual(['gate Batch'])
    expect(calls).toEqual([])
    expect(reviews.landing(impl.id)).toBeNull()
    free()
    await busy
  })

  it('a rebase that is not the merge that would be reviewed (a merge commit flattened) is refused at the call too', async () => {
    const { git, calls } = fakeGit({
      targetMoved: async () => true,
      tryRebase: async () => {
        const refusal = new MergeRefusal('rebasing feature onto master (aaaaaaaaaa) did not give what merging it would (a merge commit on the branch was flattened, or the two disagree on a file), so the result is not the change that was checked. Nothing was merged; the branch is as it was. Rebase it by hand and merge again: that head is checked afresh.')
        refusal.flattened = true
        throw refusal
      }
    })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git, queue: new GateQueue() })
    expect(await reviews.mergeBranch(reg.add({ cwd: '/wt' }), {})).toMatch(/^refused: rebasing feature onto master .* did not give what merging it would/)
    expect(calls).toEqual([])
  })

  it('a clean trial changes nothing of the landing: the rebase under the lock still runs and its commit is what merges', async () => {
    let head = 'head0000000'
    const { git, calls, pinned } = fakeGit({
      targetMoved: async () => true,
      rebaseOnto: async (_wt, _branch, _target, own) => ({ head: (head = 'rebased0000'), base: 'target00000', rebased: true, from: own.from }),
      headOf: async () => head
    })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git, queue: new GateQueue() })
    expect(await reviews.mergeBranch(reg.add({ cwd: '/wt' }), {})).toMatch(/rebased onto master first/)
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(pinned).toEqual(['rebased0000'])
  })

  it('a trial that cannot run is no verdict: the landing goes on and the lock decides', async () => {
    let head = 'head0000000'
    const { git, calls } = fakeGit({
      targetMoved: async () => true,
      tryRebase: async () => {
        throw new MergeRefusal('no clean checkout of head000000 could be made at /trees/repo/try: disk full')
      },
      rebaseOnto: async (_wt, _branch, _target, own) => ({ head: (head = 'rebased0000'), base: 'target00000', rebased: true, from: own.from }),
      headOf: async () => head
    })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git, queue: new GateQueue() })
    expect(await reviews.mergeBranch(reg.add({ cwd: '/wt' }), {})).toMatch(/rebased onto master first/)
    expect(calls).toEqual(['merge feature->master@/repo push'])
  })

  it('a target that has not moved tries nothing, and a branch that is the target has nothing to rebase', async () => {
    let tried = 0
    const { git } = fakeGit({
      tryRebase: async () => {
        tried++
        throw conflict(['a.ts'])
      }
    })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git, queue: new GateQueue() })
    expect(await reviews.mergeBranch(reg.add({ cwd: '/wt' }), {})).toMatch(/master is at head000000/)
    expect(await reviews.mergeBranch(reg.add({ cwd: '/repo' }), {})).not.toMatch(/conflicts/)
    expect(tried).toBe(0)
  })
})

describe('the gate before the merge', () => {
  it("a batch child runs typecheck alone, in the app's own checkout of the head, on the queue, and lands a green gate row", async () => {
    const { git, calls } = fakeGit()
    const { runs, runGate } = fakeGate()
    const landed: Landed[] = []
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue(), onLanded: (l) => landed.push(l) })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    const text = await reviews.mergeBranch(child, {})
    expect(runs).toEqual([{ cwd: '/trees/repo/gate', step: 'typecheck', branch: 'feature', since: undefined, seed: true }])
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(text).toContain('Merged feature into master')
    expect(text).toContain('Typecheck passed on feature in 1s')
    const gates = reg.notices(child.id, 'gate')
    expect(gates.map((n) => [n.gate?.step, n.gate?.ok, n.message])).toEqual([['typecheck', true, 'Typecheck passed on feature']])
    expect(landed).toEqual([{ session: child, branch: 'feature', target: 'master', sha: 'head0000000', subjects: ['feature: do the thing'], askedAt: expect.any(Number) }])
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
    expect(runs).toEqual([{ cwd: '/trees/repo/gate', step: 'gate', branch: 'feature', since: 'base0000000', seed: true }])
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
    // The waiter's call does not sit in line: it hears where it stands and is free.
    expect(await pb).toMatch(/^NOT LANDED YET\. The landing of second into master waits its turn: in the gate queue behind 1 \(land feature\)/)
    release()
    await pa
    await ticks()
    expect(order).toEqual(['start feature', 'end feature', 'start second', 'end second'])
    expect(reg.reports.find((r) => r.id === b.id)?.text).toMatch(/LANDED\. Merged second into master.*in the gate queue behind 1/s)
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
    expect(await pb).toMatch(/^NOT LANDED YET\. The landing of second into master waits its turn/)
    release()
    const ta = await pa
    await ticks()
    const tb = reg.reports.find((r) => r.id === b.id)!.text
    expect(calls).toEqual(['gate feature', 'merge feature->master push', 'rebase second onto master@/wt-second', 'gate second', 'merge second->master push'])
    expect(ta).toContain('Merged feature into master')
    expect(tb).toContain('Merged second into master')
    expect(tb).toContain('rebased onto master first')
    expect(tb).not.toMatch(/refused/)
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
    const clock = { now: 1_000 }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: red.runGate, onLanded: (l) => landed.push(l), now: () => clock.now })
    const child = reg.add({ cwd: '/wt', masterId: 'm' })
    const p = reviews.mergeBranch(child, {})
    await tick()
    clock.now = 5_000
    reviews.reportFindings(reg.reviewer()!, { findings: [finding()] })
    expect(await p).toMatch(/^HELD: Reviewed by/)
    const runId = reg.notices(child.id).at(-1)!.review!.runId
    clock.now = 9_000
    await reviews.override(child.id, runId)
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(red.runs).toEqual([])
    expect(landed.map((l) => l.branch)).toEqual(['feature'])
    // The landing is the call's that began it, whenever the review started and whenever he pressed (the expected times count turns by it).
    expect(landed[0].askedAt).toBe(1_000)
  })

  it('subjectsOf reads the bundle log', () => {
    expect(subjectsOf('abc1234 first\nbody line\n\ndef5678 second\n')).toEqual(['first', 'second'])
  })
})

/** A red guards run as scripts/gate.ts prints it: the row's tail, the failed tests from vitest's report, the gate's last line. */
const RED_GUARDS = [
  '16:02:11 gate: commit tier, 1 step: guards',
  '16:02:52 ✗ guards 41s failed',
  '--- guards (last lines) ---',
  ' Test Files  1 failed | 51 passed (52)',
  "failed tests (vitest's report):",
  'FAIL scripts/claudeMdBudget.test.ts > CLAUDE.md > holds to its byte budget',
  '  AssertionError: expected 40112 to be less than or equal to 40000',
  '(full log: /trees/repo/.git/temp-code-gate/logs/guards.log)',
  '--- end guards ---',
  '',
  'gate failed: guards in 41s'
].join('\n')

describe('the guards at a landing', () => {
  const declared = { declaresGuards: () => true }

  it("a batch thread in a repo that declares guards runs them beside its typecheck: the same checkout, the same turn of the queue, both at once", async () => {
    const { git, calls } = fakeGit()
    const order: string[] = []
    const both = gate()
    const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
      order.push(`start ${o.step}@${o.cwd}`)
      // Neither ends until both have begun: they run side by side, not one after the other.
      if (order.filter((l) => l.startsWith('start')).length === 2) both.open()
      await both.closed
      order.push(`end ${o.step}`)
      return { ok: true, log: `stub ${o.step}`, ms: o.step === 'guards' ? 41_000 : 216_000, exitCode: 0 }
    }
    const queue = new GateQueue()
    const turns: string[] = []
    queue.onRun((run) => turns.push(run.label))
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue, ...declared })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    const text = await reviews.mergeBranch(child, {})
    expect(order).toEqual(['start typecheck@/trees/repo/gate', 'start guards@/trees/repo/gate', 'end typecheck', 'end guards'])
    // One turn of the queue held both and the merge: the landing did not queue twice.
    expect(turns).toEqual(['land feature'])
    expect(calls).toEqual(['merge feature->master@/repo push'])
    // The pair took what the longer of the two took, not their sum.
    expect(text).toContain('Typecheck and guards passed on feature in 3m 36s')
    expect(text).toContain('Merged feature into master')
    // Green, the guards are a line of the typecheck row: "Gate passed" would say the whole gate ran.
    const rows = reg.notices(child.id, 'gate')
    expect(rows.map((n) => n.message)).toEqual(['Typecheck passed on feature'])
    expect(rows[0].gate).toMatchObject({ step: 'typecheck', ok: true, log: 'stub typecheck\nguards passed in 41s' })
  })

  it('a red guard holds the landing and names the test and its lines; fixed, the next call lands', async () => {
    const { git, calls } = fakeGit()
    let fixed = false
    const { runs, runGate } = fakeGate((o) => (o.step === 'guards' && o.branch !== 'master' && !fixed ? { ok: false, log: RED_GUARDS, exitCode: 1, ms: 41_000 } : {}))
    const landed: Landed[] = []
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, onLanded: (l) => landed.push(l), ...declared })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    const held = await reviews.mergeBranch(child, {})
    expect(held).toMatch(/^HELD: guards failed on feature: scripts\/claudeMdBudget\.test\.ts > CLAUDE\.md > holds to its byte budget in 41s; the merge did not run\./)
    expect(held).toContain('AssertionError: expected 40112 to be less than or equal to 40000')
    expect(held).toContain('It ran on commit head000000 in a clean checkout')
    expect(held).toContain('call merge_branch again')
    expect(calls).toEqual([])
    expect(landed).toEqual([])
    // The typecheck passed and says so; the guards' row is the gate's, failed at its guards row, by the test's name.
    const rows = reg.notices(child.id, 'gate')
    expect(rows.map((n) => n.message)).toEqual(['Typecheck passed on feature', 'Gate failed on feature, at guards'])
    expect(rows[1].gate).toMatchObject({ step: 'gate', ok: false, detail: 'guards: scripts/claudeMdBudget.test.ts > CLAUDE.md > holds to its byte budget' })
    expect(rows[0].gate?.log).not.toContain('guards passed')

    fixed = true
    const text = await reviews.mergeBranch(child, {})
    expect(text).toContain('Typecheck and guards passed on feature')
    expect(text).toContain('Merged feature into master')
    expect(calls).toEqual(['merge feature->master@/repo push'])
    // The red guard ran once more on master's own commit, green there: the fault was the branch's.
    expect(runs.map((r) => `${r.step}@${r.cwd}`)).toEqual(['typecheck@/trees/repo/gate', 'guards@/trees/repo/gate', 'guards@/trees/repo/target', 'typecheck@/trees/repo/gate', 'guards@/trees/repo/gate'])
    expect(landed.map((l) => l.branch)).toEqual(['feature'])
  })

  it('a red typecheck and a red guard are both named in one answer, each with its own lines', async () => {
    const { git, calls } = fakeGit()
    const tsc = 'src/a.ts(3,1): error TS2322: wrong\nFound 1 error in 1 file.'
    const { runGate } = fakeGate((o) => (o.step === 'guards' && o.branch !== 'master' ? { ok: false, log: RED_GUARDS, exitCode: 1 } : { ok: false, log: tsc, exitCode: 1 }))
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, ...declared })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    const held = await reviews.mergeBranch(child, {})
    expect(held).toMatch(/^HELD: typecheck failed on feature, 1 error; guards failed on feature: scripts\/claudeMdBudget\.test\.ts > /)
    expect(held).toContain('typecheck:\nsrc/a.ts(3,1): error TS2322: wrong')
    expect(held).toContain('guards:\n')
    expect(held).toContain('AssertionError: expected 40112')
    expect(calls).toEqual([])
    expect(reg.notices(child.id, 'gate').map((n) => n.message)).toEqual(['Typecheck failed on feature, 1 error', 'Gate failed on feature, at guards'])
  })

  it('guards that cannot run hold the landing and say so: a tool that would not start is never a pass', async () => {
    const { git, calls } = fakeGit()
    const { runGate } = fakeGate((o) => (o.step === 'guards' && o.branch !== 'master' ? { ok: false, log: 'could not start guards: spawn bun ENOENT', exitCode: null } : {}))
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, ...declared })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    const held = await reviews.mergeBranch(child, {})
    expect(held).toMatch(/^HELD: guards failed on feature: could not start guards: spawn bun ENOENT/)
    expect(calls).toEqual([])
    // A guard file that did not run is red by name (scripts/gate.ts judgeFiles), and so is the landing.
    const unrun = 'Error: guards exited green, but 1 of its 52 files ran no test: scripts/claudeMdBudget.test.ts. A rule file that did not run holds nothing: no pass'
    const silent = fakeGate((o) => (o.step === 'guards' && o.branch !== 'master' ? { ok: false, log: `--- guards (last lines) ---\n${unrun}\n--- end guards ---\n\ngate failed: guards in 40s`, exitCode: 1 } : {}))
    const again = await new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: silent.runGate, ...declared }).mergeBranch(child, {})
    expect(again).toMatch(/^HELD: guards failed on feature: Error: guards exited green, but 1 of its 52 files ran no test: scripts\/claudeMdBudget\.test\.ts/)
    expect(calls).toEqual([])
  })

  it('a guard red on the target too, with the same dependencies, is not the branch\'s: the answer says so and not to change the branch', async () => {
    const { git, calls, made } = fakeGit()
    const { runs, runGate } = fakeGate((o) => (o.step === 'guards' ? { ok: false, log: RED_GUARDS, exitCode: 1 } : {}))
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, ...declared })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    const held = await reviews.mergeBranch(child, {})
    // The target's own commit (the landing's base, its head under the lock), in a checkout of its own, its dependencies the gate checkout's.
    expect(made.at(-1)).toEqual({ dir: '/trees/repo/target', sha: 'base0000000', from: '/trees/repo/gate' })
    expect(runs.at(-1)).toMatchObject({ cwd: '/trees/repo/target', step: 'guards', branch: 'master' })
    expect(held).toMatch(/^HELD: guards failed on feature and on master too: scripts\/claudeMdBudget\.test\.ts > CLAUDE\.md > holds to its byte budget in /)
    expect(held).toContain('not this branch\'s fault: master is red, or the project checkout\'s node_modules is stale')
    expect(held).toContain('Do not change your branch for it; tell your master.')
    expect(held).not.toContain('Fix it on feature')
    expect(calls).toEqual([])
    expect(reg.notices(child.id, 'gate').at(-1)?.gate).toMatchObject({ ok: false, detail: 'guards: red on master too: scripts/claudeMdBudget.test.ts > CLAUDE.md > holds to its byte budget' })
  })

  it('red on both, with a test red on the branch alone: the branch\'s own test leads, the target\'s are named as not its own', async () => {
    const { git } = fakeGit()
    const mine = RED_GUARDS.replace('  AssertionError: expected 40112', 'FAIL scripts/docsGuard.test.ts > docs > cite what exists\n  Error: no such file\n  AssertionError: expected 40112')
    const { runGate } = fakeGate((o) => (o.step === 'guards' ? { ok: false, log: o.branch === 'master' ? RED_GUARDS : mine, exitCode: 1 } : {}))
    const held = await new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, ...declared }).mergeBranch(reg.add({ cwd: '/wt', masterId: 'master1' }), {})
    expect(held).toMatch(/^HELD: guards failed on feature: scripts\/docsGuard\.test\.ts > docs > cite what exists in /)
    expect(held).toContain("Also red on master, so not this branch's: scripts/claudeMdBudget.test.ts > CLAUDE.md > holds to its byte budget.")
    expect(held).toContain('Fix it on feature')
  })

  it('a guard file the branch left unrun is its own fault, even when the target is red on the same test', async () => {
    const { git } = fakeGit()
    const mine = RED_GUARDS.replace('(full log:', 'Error: also, 1 of its 52 files ran no test: scripts/docsGuard.test.ts.\n(full log:')
    const { runGate } = fakeGate((o) => (o.step === 'guards' ? { ok: false, log: o.branch === 'master' ? RED_GUARDS : mine, exitCode: 1 } : {}))
    const held = await new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, ...declared }).mergeBranch(reg.add({ cwd: '/wt', masterId: 'master1' }), {})
    expect(held).toMatch(/^HELD: guards failed on feature: /)
    expect(held).not.toContain("not this branch's fault")
    expect(held).toContain('Fix it on feature')
  })

  it('a target with no guards, or one that cannot be checked out: the branch\'s red stands as its own', async () => {
    const { git } = fakeGit({ treeAt: async (_c: string, dir: string) => { if (dir.endsWith('/target')) throw new Error('checkout failed') } })
    const { runs, runGate } = fakeGate((o) => (o.step === 'guards' ? { ok: false, log: RED_GUARDS, exitCode: 1 } : {}))
    const held = await new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, ...declared }).mergeBranch(reg.add({ cwd: '/wt', masterId: 'master1' }), {})
    expect(held).toMatch(/^HELD: guards failed on feature: scripts\/claudeMdBudget/)
    expect(runs.filter((r) => r.cwd.endsWith('/target'))).toEqual([])
    const plain = fakeGit()
    const added = fakeGate((o) => (o.step === 'guards' ? { ok: false, log: RED_GUARDS, exitCode: 1 } : {}))
    // The branch adds the guards; its target has none to run.
    const firstHere = new MergeReviews({ registry: reg.registry, store: reg.store, git: plain.git, runGate: added.runGate, declaresGuards: (tree) => tree.endsWith('/gate') })
    expect(await firstHere.mergeBranch(reg.add({ cwd: '/wt', masterId: 'master1' }), {})).toMatch(/^HELD: guards failed on feature: /)
    expect(added.runs.map((r) => r.cwd)).toEqual(['/trees/repo/gate', '/trees/repo/gate'])
  })

  it('a branch that takes out the guards script its target has lands on typecheck, and says the guards did not run', async () => {
    const asked: string[] = []
    const { git, calls } = fakeGit({ guardsAt: async (repo: string, ref: string) => (asked.push(`${repo}@${ref}`), true) })
    const { runs, runGate } = fakeGate()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, declaresGuards: () => false })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    const text = await reviews.mergeBranch(child, {})
    expect(asked).toEqual(['/repo@base0000000'])
    expect(runs.map((r) => r.step)).toEqual(['typecheck'])
    expect(text).toContain("Typecheck passed on feature in 1s. The guards did not run: this branch takes out the `guards` script that master's package.json has.")
    expect(reg.notices(child.id, 'gate').at(-1)?.gate?.log).toBe("stub typecheck\nThe guards did not run: this branch takes out the `guards` script that master's package.json has.")
    expect(calls).toHaveLength(1)
    // A target with none either: nothing said.
    const quiet = await new MergeReviews({ registry: reg.registry, store: reg.store, git: fakeGit().git, runGate, declaresGuards: () => false }).mergeBranch(reg.add({ cwd: '/wt', masterId: 'master1' }), {})
    expect(quiet).not.toContain('guards')
  })

  it('a repo that declares no guards lands as before: typecheck alone, the same words, the same row', async () => {
    const { git, calls } = fakeGit()
    const { runs, runGate } = fakeGate()
    // The default reads the checkout's package.json: a folder with none, or one with no `guards` script, declares none.
    const dir = mkdtempSync(join(tmpdir(), 'tc-no-guards-'))
    try {
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { typecheck: 'tsc --noEmit' } }))
      const plain = fakeGit({ treesDirOf: async () => dir })
      const there = new MergeReviews({ registry: reg.registry, store: reg.store, git: plain.git, runGate })
      mkdirSync(join(dir, 'gate'))
      writeFileSync(join(dir, 'gate', 'package.json'), JSON.stringify({ scripts: { typecheck: 'tsc --noEmit' } }))
      const child = reg.add({ cwd: '/wt', masterId: 'master1' })
      const text = await there.mergeBranch(child, {})
      expect(runs).toEqual([{ cwd: join(dir, 'gate'), step: 'typecheck', branch: 'feature', since: undefined, seed: true }])
      expect(text).toContain('Typecheck passed on feature in 1s')
      expect(text).not.toContain('guards')
      expect(reg.notices(child.id, 'gate').map((n) => [n.message, n.gate?.log])).toEqual([['Typecheck passed on feature', 'stub typecheck']])
      // The same folder with the script: the guards run.
      writeFileSync(join(dir, 'gate', 'package.json'), JSON.stringify({ scripts: { typecheck: 'tsc --noEmit', guards: 'vitest run rules' } }))
      const other = reg.add({ cwd: '/wt', masterId: 'master1' })
      await there.mergeBranch(other, {})
      expect(runs.slice(1).map((r) => r.step)).toEqual(['typecheck', 'guards'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    // No package.json at all (a Java repo): nothing to read, no guards.
    const bare = fakeGate()
    await new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: bare.runGate }).mergeBranch(reg.add({ cwd: '/wt', masterId: 'master1' }), {})
    expect(bare.runs.map((r) => r.step)).toEqual(['typecheck'])
    expect(calls).toHaveLength(1)
  })

  it('a thread outside any batch runs the commit tier, which holds the guards row: no second run of them', async () => {
    const { git } = fakeGit()
    const { runs, runGate } = fakeGate()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, ...declared })
    const text = await reviews.mergeBranch(reg.add({ cwd: '/wt' }), {})
    expect(runs.map((r) => r.step)).toEqual(['gate'])
    expect(text).toContain('Gate passed on feature')
  })

  it('a reviewed project: the review first, then typecheck and guards at the point the typecheck ran; a red guard leaves the review standing', async () => {
    const { git, calls } = fakeGit()
    let fixed = false
    const { runs, runGate } = fakeGate((o) => (o.step === 'guards' && o.branch !== 'master' && !fixed ? { ok: false, log: RED_GUARDS, exitCode: 1 } : {}))
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, ...declared })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    const p = reviews.mergeBranch(child, {})
    await tick()
    expect(runs).toEqual([])
    reviews.reportFindings(reg.reviewer()!, { findings: [] })
    expect(await p).toMatch(/^HELD: guards failed on feature/)
    expect(runs.map((r) => r.step)).toEqual(['typecheck', 'guards', 'guards'])
    expect(calls).toEqual([])
    const reviewers = [...reg.sessions.values()].filter((s) => s.agentType === 'reviewer').length
    fixed = true
    const text = await reviews.mergeBranch(child, {})
    expect(text).toContain('Typecheck and guards passed on feature')
    expect(calls).toHaveLength(1)
    // The head that passed review is not reviewed again because its guards held it.
    expect([...reg.sessions.values()].filter((s) => s.agentType === 'reviewer').length).toBe(reviewers)
  })

  it('a batch that lands all at once: the hold is made after typecheck and guards passed, and a red guard makes no hold', async () => {
    const { git, calls } = fakeGit()
    let fixed = false
    const { runGate } = fakeGate((o) => (o.step === 'guards' && o.branch !== 'master' && !fixed ? { ok: false, log: RED_GUARDS, exitCode: 1 } : {}))
    const holds: (string | undefined)[] = []
    const reviews = new MergeReviews({
      registry: reg.registry,
      store: reg.store,
      git,
      runGate,
      ...declared,
      hold: async (_s, h) => {
        holds.push(h.head)
        return `HELD for the batch's end: ${h.branch}`
      }
    })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    expect(await reviews.mergeBranch(child, {})).toMatch(/^HELD: guards failed on feature/)
    expect(holds).toEqual([])
    fixed = true
    expect(await reviews.mergeBranch(child, {})).toContain("HELD for the batch's end: feature")
    expect(holds).toEqual(['head0000000'])
    expect(calls).toEqual([])
  })

  it("the line of a landing in flight says the guards run: a call a steer freed reads 'running typecheck and the guards'", async () => {
    const { git } = fakeGit()
    const running = gate()
    const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
      await running.closed
      return { ok: true, log: `stub ${o.step}`, ms: 5, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, ...declared })
    const child = reg.add({ cwd: '/wt', masterId: 'master1', status: 'running' })
    const p = reviews.mergeBranch(child, {})
    await ticks()
    reg.steer(child.id, 'how is it going?')
    expect(await p).toContain('running typecheck and the guards')
    running.open()
    await ticks(8)
  })

  it('on a real repo, with a real guard run by the real runner: two branches each inside a shared budget alone, over it together; the second is held on the rebased tree, and lands once it is cut', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-land-budget-')))
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' }
    const sh = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env }).trim()
    try {
      const repo = join(root, 'repo')
      mkdirSync(join(repo, 'notes'), { recursive: true })
      sh(repo, 'init', '-q', '-b', 'master')
      sh(repo, 'config', 'user.name', 't')
      sh(repo, 'config', 'user.email', 't@example.invalid')
      // The repo's rule, as CLAUDE.md's byte budget is one: every file under notes/ together holds to 100 bytes. Its
      // guards script runs it; its typecheck passes.
      writeFileSync(
        join(repo, 'budget.cjs'),
        "const fs = require('fs')\nconst bytes = fs.readdirSync('notes').reduce((n, f) => n + fs.statSync('notes/' + f).size, 0)\nif (bytes > 100) { console.error('FAIL notes budget > holds to 100 bytes'); console.error('AssertionError: expected ' + bytes + ' to be less than or equal to 100'); process.exit(1) }\nconsole.log('notes: ' + bytes + ' of 100 bytes')\n"
      )
      writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'scratch', scripts: { typecheck: 'node -e 0', guards: 'node budget.cjs' } }))
      writeFileSync(join(repo, 'notes', 'base.md'), 'x'.repeat(20))
      sh(repo, 'add', '.')
      sh(repo, 'commit', '-q', '-m', 'init')
      const branchIn = (name: string, bytes: number): string => {
        const wt = join(root, name)
        sh(repo, 'worktree', 'add', '-q', '-b', name, wt, 'master')
        writeFileSync(join(wt, 'notes', `${name}.md`), 'x'.repeat(bytes))
        sh(wt, 'add', '.')
        sh(wt, 'commit', '-q', '-m', `${name}: its notes`)
        return wt
      }
      // Each adds 45 bytes to the 20 there: 65 alone, 110 together. Neither touches a file of the other's, so the rebase is clean.
      const a = branchIn('feat-a', 45)
      const b = branchIn('feat-b', 45)
      // Each passes its own guard in its own worktree, as each thread's own run would.
      const alone = (wt: string): string => execFileSync('node', ['budget.cjs'], { cwd: wt, encoding: 'utf8' }).trim()
      expect(alone(a)).toBe('notes: 65 of 100 bytes')
      expect(alone(b)).toBe('notes: 65 of 100 bytes')

      // The real runner for both steps: `bun run typecheck` and `bun run guards` in the app's own checkout of the commit.
      const ran: { step: string; cwd: string; ok: boolean }[] = []
      const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
        const result = await runGateStep(o)
        ran.push({ step: o.step, cwd: o.cwd, ok: result.ok })
        return result
      }
      // The two run at once and end in either order: a landing's pair, read by step, in the gate's checkout.
      const inGate = (): typeof ran => ran.filter((r) => r.cwd.endsWith('/gate'))
      const pair = (n: number): [string, boolean][] => inGate().slice(n * 2, n * 2 + 2).map((r): [string, boolean] => [r.step, r.ok]).sort((x, y) => y[0].localeCompare(x[0]))
      const registry = { ...reg.registry, getProject: () => ({ id: 'p1', workspaceId: 'w1', name: 'p', mode: 'local' as const, branch: 'master', cwd: repo, archived: false, createdAt: 1 }) }
      const reviews = new MergeReviews({ registry, store: reg.store, runGate, queue: new GateQueue(), treesRoot: join(root, 'trees') })
      const threadA = reg.add({ cwd: a, masterId: 'master1' })
      const threadB = reg.add({ cwd: b, masterId: 'master1' })

      const landedA = await reviews.mergeBranch(threadA, { push: false })
      expect(landedA).toContain('Typecheck and guards passed on feat-a')
      expect(landedA).toContain('Merged feat-a into master')
      const afterA = sh(repo, 'rev-parse', 'master')
      const tree = ran[0].cwd
      expect(tree.startsWith(join(root, 'trees'))).toBe(true)
      expect(ran.map((r) => r.cwd)).toEqual([tree, tree])
      expect(pair(0)).toEqual([['typecheck', true], ['guards', true]])

      // b forked before a landed: its landing rebases it onto master first, and the guard reads the tree as master
      // would be after it: both sets of notes, 110 bytes.
      const heldB = await reviews.mergeBranch(threadB, { push: false })
      expect(heldB).toMatch(/^HELD: guards failed on feat-b: /)
      expect(heldB).toContain('AssertionError: expected 110 to be less than or equal to 100')
      expect(heldB).toContain('the merge did not run')
      expect(sh(repo, 'rev-parse', 'master')).toBe(afterA)
      expect(pair(1)).toEqual([['typecheck', true], ['guards', false]])
      // The red guard ran once more on master's own commit, where the notes are 65 bytes: green, so the fault is b's.
      expect(ran.filter((r) => r.cwd.endsWith('/target')).map((r) => [r.step, r.ok])).toEqual([['guards', true]])
      expect(heldB).toContain('Fix it on feat-b')
      // The branch was rebased onto master and still passes nothing alone now: its own worktree holds both.
      expect(sh(b, 'log', '--format=%s')).toBe('feat-b: its notes\nfeat-a: its notes\ninit')

      // Its thread cuts its notes to fit what is there now, commits, and calls again.
      writeFileSync(join(b, 'notes', 'feat-b.md'), 'x'.repeat(30))
      sh(b, 'commit', '-q', '-am', 'feat-b: shorter notes')
      const landedB = await reviews.mergeBranch(threadB, { push: false })
      expect(landedB).toContain('Typecheck and guards passed on feat-b')
      expect(landedB).toContain('Merged feat-b into master')
      expect(sh(repo, 'log', '--format=%s', 'master')).toBe('feat-b: shorter notes\nfeat-b: its notes\nfeat-a: its notes\ninit')
      expect(pair(2)).toEqual([['typecheck', true], ['guards', true]])
      expect(ran).toHaveLength(7)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }, 60_000)

  it('held for the batch\'s end and rebased there: the guards run on the rebased commit with the typecheck, and a red guard merges nothing', async () => {
    const HELD = 'held0000000'
    // The first pass rebases the held commit; a later one finds the branch at the commit that pass made.
    let rebases = 0
    const moved = fakeGit({
      targetMoved: async (_cwd: string, a: string, b: string) => !(a === 'rebased0000' && b === 'master'),
      rebaseOnto: async () => (rebases++ ? { head: 'rebased0000', base: 'base1111111', rebased: false } : { head: 'rebased0000', base: 'base1111111', rebased: true, from: HELD })
    })
    let fixed = false
    const { runs, runGate } = fakeGate((o) => (o.step === 'guards' && o.branch !== 'master' && !fixed ? { ok: false, log: RED_GUARDS, exitCode: 1 } : {}))
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git: moved.git, runGate, queue: new GateQueue(), ...declared })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    const hold = { cwd: '/repo', branch: 'feature', target: 'master', push: true, head: HELD }
    await expect(reviews.landHeld(child, hold)).rejects.toThrow(/the guards failed on feature once it was rebased onto master: Guards failed on feature: scripts\/claudeMdBudget\.test\.ts > CLAUDE\.md > holds to its byte budget\. feature is rebased onto master \(rebased000\), and nothing was merged\./)
    expect(runs.map((r) => [r.step, r.cwd])).toEqual([['typecheck', '/trees/repo/gate'], ['guards', '/trees/repo/gate'], ['guards', '/trees/repo/target']])
    expect(moved.calls).toEqual([])
    fixed = true
    expect(await reviews.landHeld(child, { ...hold, rebased: 'rebased0000' })).toMatchObject({ merged: true, rebased: true })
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
    expect(text).not.toContain('Act on that message now')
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
    // The landing's own id rides the record: two landings of one branch never read as one.
    expect(JSON.parse(reg.settings.get(`landing:promised:${impl.id}`)!)).toEqual({ id: expect.stringMatching(/^[\w-]{8}$/), branch: 'feature', target: 'master' })
    // The reviewer still reports into the run, and the merge follows.
    reviews.reportFindings(reg.reviewer()!, { findings: [] })
    await ticks()
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0]).toMatchObject({ id: impl.id, quiet: true, status: 'done' })
    expect(reg.reports[0].text).toMatch(/^<merge-report>\nThe landing merge_branch began \(feature into master\) has ended, and no call was left waiting on it: this is its whole outcome\. LANDED\. Reviewed by Haiku 5\.5: no blocking findings\. master is at head000000, pushed to origin\./)
    expect(reg.reports[0].text).toMatch(/<\/merge-report>$/)
    // Handed to the registry, which keeps a parked report on disk until its send is out: the promise goes with the hand-over.
    expect(reg.settings.has(`landing:promised:${impl.id}`)).toBe(false)
    expect(reg.whispers).toEqual([])
  })

  it("an Antigravity thread's call answers before agy ends it: the landing goes on, a second call joins it, and the outcome reports; a Claude thread's waits", async () => {
    vi.useFakeTimers()
    const { git, calls } = fakeGit()
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const claude = reg.add({ cwd: '/wt2', status: 'running', provider: 'claude' })
    const impl = reg.add({ cwd: '/wt', status: 'running', provider: 'antigravity' })
    const p = reviews.mergeBranch(impl, {})
    await vi.advanceTimersByTimeAsync(CALL_HOLD_MS)
    const text = await p
    expect(text).toMatch(/^NOT LANDED YET\. The landing of feature into master is still running: in review by Haiku 5\.5, .* so far of at most 15 min\. The landing goes on without this call/)
    expect(text).not.toMatch(/Merged |a message came/)
    expect(reg.settings.has(`landing:promised:${impl.id}`)).toBe(true)
    const again = reviews.mergeBranch(impl, {})
    await vi.advanceTimersByTimeAsync(CALL_HOLD_MS)
    expect(await again).toContain('no second one was started')
    expect([...reg.sessions.values()].filter((x) => x.agentType === 'reviewer')).toHaveLength(1)
    // Its turn is over: the landing no call waits on goes on.
    reg.settle(impl.id, 'idle')
    reviews.reportFindings(reg.reviewer()!, { findings: [] })
    await vi.advanceTimersByTimeAsync(100)
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0].text).toContain('this is its whole outcome. LANDED.')

    let out: string | null = null
    void reviews.mergeBranch(claude, {}).then((r) => (out = r))
    await vi.advanceTimersByTimeAsync(CALL_HOLD_MS * 3)
    expect(out).toBeNull()
  })

  it('in the gate queue no call waits, steer or none: it says who the landing waits behind, then the landing lands and reports', async () => {
    const { git, calls } = fakeGit()
    const queue = new GateQueue()
    const ahead = gate()
    void queue.run('gate Batch one', () => ahead.closed, undefined, undefined, undefined, undefined, { line: await lineOf('/repo') })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue })
    reg.watchLanding((id) => reviews.landing(id))
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const text = await reviews.mergeBranch(impl, {})
    expect(text).toMatch(/^NOT LANDED YET\. The landing of feature into master waits its turn: in the gate queue behind 1 \(gate Batch one\), \d+s so far\. This call does not wait in line with it/)
    expect(text).toContain('You are free meanwhile')
    expect(text).not.toMatch(/\bLANDED\.|^Merged/)
    expect(calls).toEqual([])
    // The report is owed from the moment the call let go, across a restart too.
    expect(reg.settings.has(`landing:promised:${impl.id}`)).toBe(true)
    // A second call says where it stands, at once, and starts nothing.
    expect(await reviews.mergeBranch(impl, {})).toMatch(/^NOT LANDED YET\. The landing of feature into master begun \d+s ago still waits its turn: in the gate queue behind 1 \(gate Batch one\), \d+s so far\. No second landing was started\./)
    expect(await reviews.mergeBranch(impl, { branch: 'other' })).toMatch(/^refused: this thread's landing of feature into master is still running/)
    expect(queue.labels).toEqual(['gate Batch one', 'land feature'])
    ahead.open()
    await ticks()
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0].text).toContain('this is its whole outcome. LANDED. Merged feature into master.')
    // The thread's own line said each stage in plain words, and nothing once it ended.
    const said = reg.landings.filter((l) => l.id === impl.id).map((l) => l.line)
    expect(said).toContain('Landing, behind 1 in the queue')
    expect(said).toContain('Landing, running the checks')
    expect(said).toContain('Landing, merging')
    expect(said.at(-1)).toBeNull()
    // The flight is gone before the line hears the end, so the meta pushed then no longer says `landing`.
    expect(reg.landingAtEnd).toEqual([null])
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
    // The outcome opens the answer, as it does a call that waited from the start: its first words are what it says.
    expect(text).toMatch(/^Merged feature into master\..* This is the landing already under way \(begun \d+s ago\); no second one was started\.$/s)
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
    // The row stays: it says where the landing was, with no clock that would never move again (Round 2, host words).
    expect(reg.notices(impl.id, 'landing')).toEqual([expect.objectContaining({ landing: expect.objectContaining({ detail: 'The turn that waited on it ended while it was in review by Haiku 5.5' }) })])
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

  it('in the gate queue no call waits, so a Stop of the turn is not the landing\'s; the thread\'s own cancel takes it out of the line at once', async () => {
    const { git, calls } = fakeGit()
    const queue = new GateQueue()
    const ahead = gate()
    void queue.run('land other', () => ahead.closed, undefined, undefined, undefined, undefined, { line: await lineOf('/repo') })
    const { runs, runGate } = fakeGate()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const stop = new AbortController()
    expect(await reviews.mergeBranch(impl, {}, stop.signal)).toMatch(/^NOT LANDED YET\. The landing of feature into master waits its turn/)
    stop.abort()
    reg.settle(impl.id, 'idle')
    await tick()
    // No call waited on it: his Stop of the turn is not the landing's, and it keeps its place.
    expect(queue.aheadOf(impl.id)).toBe(1)
    expect(reg.whispers).toEqual([])
    // The queue has not moved: the thread is told now, not when the job ahead ends.
    expect(await reviews.mergeBranch(impl, { cancel: true })).toMatch(/^CANCELLED before the merge: merge_branch was called with cancel while it was in the gate queue behind 1 \(land other\)/)
    // It left the line: the board no longer reads it as waiting there.
    expect(queue.labels).toEqual(['land other'])
    expect(queue.aheadOf(impl.id)).toBeNull()
    // Asked to go on: a landing of its own takes the place.
    reg.settle(impl.id, 'running')
    expect(await reviews.mergeBranch(impl, {})).toMatch(/^NOT LANDED YET/)
    expect(runs).toEqual([])
    ahead.open()
    await ticks()
    expect(reg.reports.at(-1)?.text).toContain('LANDED. Merged feature into master')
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
    // No gate row and no review row; the landing's own row says how it ended (no call was left to answer it).
    expect(reg.notices(impl.id, null)).toEqual([
      { type: 'notice', kind: 'landing', message: 'Landing cancelled: feature into master', landing: { branch: 'feature', target: 'master', outcome: 'cancelled', detail: 'The turn that waited on it ended while it was running typecheck' } }
    ])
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
    void queue.run('land other', () => ahead.closed, undefined, undefined, undefined, undefined, { line: await lineOf('/repo') })
    const { runs, runGate } = fakeGate()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue })
    const impl = reg.add({ cwd: '/wt', masterId: 'm' })
    expect(await reviews.mergeBranch(impl, {})).toMatch(/^NOT LANDED YET/)
    head = 'head1111111'
    ahead.open()
    await ticks()
    expect(reg.reports.at(-1)?.text).toContain('NOT LANDED. refused: feature moved while it was landing')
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
    // The thread that is gone and the key nobody owns are dropped; the report that went out is the registry's to keep.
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
  it('the merge names the commit that was checked, never the branch; a branch that is the target pushes that commit too', async () => {
    const a = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git: a.git, runGate: green, queue: new GateQueue() })
    await reviews.mergeBranch(reg.add({ cwd: '/wt', masterId: 'm' }), {})
    expect(a.pinned).toEqual(['head0000000'])
    const b = fakeGit({ buildMergeBundle: async () => ({ ...fakeGit().bundle, branch: 'master' }) })
    const onTarget = new MergeReviews({ registry: reg.registry, store: reg.store, git: b.git, runGate: green, queue: new GateQueue() })
    await onTarget.mergeBranch(reg.add({ cwd: '/repo', masterId: 'm' }), {})
    expect(b.pinned).toEqual(['head0000000'])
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

  it("what the thread does in its worktree while the gate runs changes nothing: the step ran in the app's own checkout of the commit", async () => {
    let on = 'feature'
    const { git, calls, made, pinned } = fakeGit({ branchOf: async (cwd: string) => (cwd === '/wt' ? on : 'master') })
    const cwds: string[] = []
    const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
      cwds.push(o.cwd)
      // A steered thread leaves its branch (and edits what it likes) while the step runs.
      on = 'other'
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const text = await reviews.mergeBranch(reg.add({ cwd: '/wt', masterId: 'm' }), {})
    expect(made).toEqual([{ dir: '/trees/repo/gate', sha: 'head0000000', from: '/wt' }])
    expect(cwds).toEqual(['/trees/repo/gate'])
    expect(text).toMatch(/^Merged feature into master/)
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(pinned).toEqual(['head0000000'])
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
        // The git side marks the one refusal that leaves the commit in the target (mergeBranch.ts).
        throw Object.assign(new MergeRefusal('merged feature into master, but git push origin master failed: remote hung up'), { merged: true as const })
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
    // Its row says the half that happened: never "refused" for a commit that is in the target.
    expect(reg.notices(impl.id, 'landing').map((n) => [n.message, n.landing?.outcome])).toEqual([['Merged but not pushed: feature into master', 'unpushed']])
  })

  it('a merge nobody could read back is neither LANDED nor NOT LANDED, and its row says it is not known', async () => {
    const { git } = fakeGit({
      fastForwardMerge: async () => {
        throw Object.assign(new MergeRefusal('git merge --ff-only feature failed (timed out) and master could not be read after it, so it is not known whether master holds head000000. Nothing was pushed.'), { unknown: true as const })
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
    expect(reg.reports[0].text).toContain('this is its whole outcome. refused: git merge --ff-only feature failed (timed out) and master could not be read after it')
    expect(reg.reports[0].text).not.toMatch(/LANDED\./)
    expect(reg.notices(impl.id, 'landing').map((n) => [n.message, n.landing?.outcome])).toEqual([['Not known whether it merged: feature into master', 'unknown']])
  })

  it('a merge that is refused with nothing merged says NOT LANDED, and its row says refused', async () => {
    const { git } = fakeGit({
      fastForwardMerge: async () => {
        throw new MergeRefusal('git merge --ff-only feature failed: not a fast-forward. Rebase feature onto master and merge again.')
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
    expect(reg.reports[0].text).toContain('this is its whole outcome. NOT LANDED. refused: git merge --ff-only feature failed')
    expect(reg.notices(impl.id, 'landing').map((n) => [n.message, n.landing?.outcome])).toEqual([['Landing refused: feature into master', 'refused']])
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

  // Round 3 (R3-S2): the merge went in here and the push failed; the card kept "merge held" and Merge anyway.
  it('Merge anyway whose push fails after the move rows the outcome: merged here, not pushed, the hold over', async () => {
    const { git } = fakeGit({
      fastForwardMerge: async () => {
        throw Object.assign(new MergeRefusal('merged feature into master, but git push origin master failed: remote hung up'), { merged: true as const })
      }
    })
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const impl = reg.add({ cwd: '/wt' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [finding()] })
    expect(await p).toMatch(/^HELD/)
    const runId = reg.notices(impl.id).at(-1)!.review!.runId
    await expect(reviews.override(impl.id, runId)).rejects.toThrow(/merged feature into master, but git push origin master failed/)
    const last = reg.notices(impl.id).at(-1)!
    expect(last.review).toMatchObject({ runId, outcome: 'merged-anyway', merged: true, pushed: false, unpushed: true })
    expect(last.message).toMatch(/^Merged anyway, not pushed: 1 blocking finding overridden/)
    // The hold is over: a second press finds nothing to merge past.
    await expect(reviews.override(impl.id, runId)).rejects.toThrow(/no held review/)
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

  it('says with the end of a landing whether it was refused: a red gate is, a landing, a steer and a cancel are not', async () => {
    const { git } = fakeGit()
    const ends: boolean[] = []
    const marks: { gate?: boolean; askedAt?: number }[] = []
    const onFlightEnd = (_s: SessionMeta, end?: { refused: boolean; gate?: boolean; askedAt?: number }): void => {
      ends.push(!!end?.refused)
      marks.push({ gate: end?.gate, askedAt: end?.askedAt })
    }
    const red = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: fakeGate(() => ({ ok: false, log: 'Found 1 error.', exitCode: 1 })).runGate, queue: new GateQueue(), onFlightEnd })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    await red.mergeBranch(impl, {})
    expect(ends).toEqual([true])
    // A red gate is marked as one (only it makes an Update say the tests failed, R3-S4), with when its call began (R3-O1).
    expect(marks[0]).toEqual({ gate: true, askedAt: expect.any(Number) })
    // A steer lets the call go; the landing goes on and lands: no refusal at its end, though the call said NOT LANDED YET.
    const running = gate()
    const slow = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: async () => (await running.closed, { ok: true, log: '', ms: 1200, exitCode: 0 }), queue: new GateQueue(), onFlightEnd })
    const call = slow.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'status?')
    expect(await call).toMatch(/^NOT LANDED YET/)
    running.open()
    await ticks()
    expect(ends).toEqual([true, false])
    expect(marks[1].gate).toBeFalsy()
    // Cancelled by its own thread: nothing was refused.
    const held = gate()
    const cancel = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: async () => (await held.closed, { ok: true, log: '', ms: 1200, exitCode: 0 }), queue: new GateQueue(), onFlightEnd })
    const waiting = cancel.mergeBranch(impl, {})
    await tick()
    const cancelled = cancel.mergeBranch(impl, { cancel: true })
    held.open()
    await Promise.all([cancelled, waiting])
    await ticks()
    expect(ends).toEqual([true, false, false])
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

describe('what is judged is the commit that lands', () => {
  it("the gate's checkout is pointed at the head under the lock: after a rebase, at the rebased head, with the node_modules of the branch's worktree", async () => {
    const order: string[] = []
    const { git, made, pinned } = fakeGit({
      targetMoved: async () => true,
      rebaseOnto: async (cwd: string, branch: string, target: string, own: { tree: string; from?: string }) => {
        // In the app's own checkout, from the head that was checked: never the branch read by name.
        order.push(`rebase ${branch} onto ${target} for ${cwd} in ${own.tree} from ${own.from}`)
        return { head: 'head1111111', base: 'base1111111', rebased: true, from: own.from }
      },
      headOf: async () => (order.length ? 'head1111111' : 'head0000000')
    })
    const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
      order.push(`gate in ${o.cwd} at ${made.at(-1)?.sha}`)
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const queue = new GateQueue()
    const ahead = gate()
    void queue.run('land other', () => ahead.closed, undefined, undefined, undefined, undefined, { line: await lineOf('/repo') })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue })
    expect(await reviews.mergeBranch(reg.add({ cwd: '/wt', masterId: 'm' }), {})).toMatch(/^NOT LANDED YET/)
    await ticks()
    // Nothing is checked out while it waits its turn: the checkout is one per repo, and the lock is its only guard.
    expect(made).toEqual([])
    ahead.open()
    await ticks()
    expect(reg.reports.at(-1)?.text).toContain('LANDED. Merged feature into master')
    expect(order).toEqual(['rebase feature onto master for /wt in /trees/repo/gate from head0000000', 'gate in /trees/repo/gate at head1111111'])
    expect(made).toEqual([{ dir: '/trees/repo/gate', sha: 'head1111111', from: '/wt' }])
    expect(pinned).toEqual(['head1111111'])
  })

  it("the app's checkouts of one repo are made one at a time, though reviews start side by side", async () => {
    reg.setReview(ON)
    let open = 0
    let most = 0
    const { git, made } = fakeGit({
      treeAt: async (_cwd: string, dir: string, sha: string, from?: string | null) => {
        most = Math.max(most, ++open)
        await tick()
        open--
        made.push({ dir, sha, from })
      }
    })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
    const both = [reg.add({ cwd: '/wt', status: 'running' }), reg.add({ cwd: '/wt', status: 'running' })].map((impl) => reviews.mergeBranch(impl, {}))
    await ticks(8)
    expect(made.map((m) => m.dir)).toHaveLength(2)
    expect(most).toBe(1)
    for (const reviewer of [...reg.sessions.values()].filter((x) => x.agentType === 'reviewer')) reviews.reportFindings(reviewer, { findings: [] })
    await Promise.all(both)
  })

  it('no clean checkout of the commit, no gate: the landing is refused and nothing merges', async () => {
    const { git, calls } = fakeGit({
      treeAt: async () => {
        throw new MergeRefusal('no clean checkout of head000000 could be made at /trees/repo/gate: No space left on device')
      }
    })
    const { runs, runGate } = fakeGate()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', masterId: 'm' })
    const text = await reviews.mergeBranch(impl, {})
    expect(text).toMatch(/^refused: no clean checkout of head000000 could be made at \/trees\/repo\/gate: No space left on device\. The typecheck runs only on a clean checkout of the commit, so it did not run and nothing was merged\./)
    expect(runs).toEqual([])
    expect(calls).toEqual([])
    expect(reg.notices(impl.id, null)).toEqual([])
  })

  it('a checkout that did not stay the commit while the step ran is no pass, however green the step', async () => {
    const { git, calls, trees } = fakeGit()
    const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
      trees.set(o.cwd, 'other000000')
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const child = reg.add({ cwd: '/wt', masterId: 'm' })
    const text = await reviews.mergeBranch(child, {})
    expect(text).toMatch(/^refused: the checkout the typecheck ran in did not stay the commit while it ran \(it is at other00000 now, and was at head000000 when the step began\), so the run did not check what would land\. Nothing was merged\./)
    expect(calls).toEqual([])
    // The run judged nothing, so no row says it passed.
    expect(reg.notices(child.id, 'gate')).toEqual([])
  })

  it('the same for a held branch rebased at the batch end: no green row for a run on a checkout that moved', async () => {
    const { git, calls, trees } = fakeGit({ targetMoved: async () => true, rebaseOnto: async () => ({ head: 'rebased00000', base: 'target00000', rebased: true, from: 'held0000000' }) })
    const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
      trees.set(o.cwd, 'other000000')
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const child = reg.add({ cwd: '/wt', masterId: 'm' })
    await expect(
      new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() }).landHeld(child, { cwd: '/repo', branch: 'feature', target: 'master', push: true, head: 'held0000000' })
    ).rejects.toThrow('did not stay the commit while it ran')
    expect(calls).toEqual([])
    expect(reg.notices(child.id, 'gate')).toEqual([])
  })

  it('a red step says it ran on the commit in a clean checkout: a file never committed is not in it', async () => {
    const { git } = fakeGit()
    const { runGate } = fakeGate(() => ({ ok: false, log: "src/a.ts(1,19): error TS2307: Cannot find module './new'", exitCode: 1 }))
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const text = await reviews.mergeBranch(reg.add({ cwd: '/wt', masterId: 'm' }), {})
    expect(text).toMatch(/^HELD: typecheck failed on feature/)
    expect(text).toContain('It ran on commit head000000 in a clean checkout, not in your worktree: a file you have not committed is not in it.')
  })

  it("the reviewer's checkout is dropped when the landing ends: merged, held, or cancelled", async () => {
    reg.setReview(ON)
    for (const end of ['pass', 'held', 'stop'] as const) {
      const { git, dropped } = fakeGit()
      const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
      const impl = reg.add({ cwd: '/wt', status: 'running' })
      const stop = new AbortController()
      const p = reviews.mergeBranch(impl, {}, stop.signal)
      await tick()
      const reviewer = [...reg.sessions.values()].filter((x) => x.agentType === 'reviewer').at(-1)!
      expect(dropped).toEqual([])
      if (end === 'stop') stop.abort()
      else reviews.reportFindings(reviewer, { findings: end === 'held' ? [finding()] : [] })
      await p
      expect(dropped).toEqual([reviewer.cwd])
    }
  })

  it("a findings call a subagent of the reviewer made is not the reviewer's verdict: the review stays open for its own", async () => {
    reg.setReview(ON)
    const { git, calls } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git })
    const impl = reg.add({ cwd: '/wt' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    const reviewer = reg.reviewer()!
    // A native subagent the reviewer started reports nothing found; its rows sit in the reviewer's log under the call that started it.
    reg.append(reviewer.id, { type: 'tool-call', callId: 'n1', name: 'ReportFindings', input: { findings: [] }, parentCallId: 'task-1' })
    await ticks()
    expect(calls).toEqual([])
    expect(reviews.landing(impl.id)).toMatch(/^in review by Haiku 5\.5/)
    // The reviewer's own call, with a blocking finding, is the verdict.
    reg.append(reviewer.id, { type: 'tool-call', callId: 'top', name: 'ReportFindings', input: { findings: [finding()] } })
    expect(await pending).toMatch(/^HELD: Reviewed by Haiku 5\.5: 1 blocking finding — merge held/)
    expect(calls).toEqual([])
  })

  it('a reviewer still queued, or still starting, at the time limit reviewed nothing: tried again, then held, never merged without it', async () => {
    reg.setReview({ ...ON, maxMinutes: 1 })
    vi.useFakeTimers()
    const { git, calls } = fakeGit()
    const { runs, runGate } = fakeGate()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate, git, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt' })
    const all = () => [...reg.sessions.values()].filter((x) => x.agentType === 'reviewer')
    const pending = reviews.mergeBranch(impl, {})
    await vi.advanceTimersByTimeAsync(10)
    // The scheduler never starts it: its row stays queued.
    reg.sessions.set(all()[0].id, { ...all()[0], status: 'queued' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(calls).toEqual([])
    expect(all()).toHaveLength(2)
    // The second leaves the queue just before the limit and is still booting its harness: it has read no brief.
    reg.sessions.set(all()[1].id, { ...all()[1], status: 'starting' })
    await vi.advanceTimersByTimeAsync(60_000)
    const text = await pending
    expect(text).toMatch(/^HELD: Review by Haiku 5\.5 failed to run \(the reviewer was still starting after 1 min and never began\), in 2 tries; the merge did not run/)
    expect(runs).toEqual([])
    expect(calls).toEqual([])
    // A reviewer at work when the limit comes is still the setting's own rule: interrupted, merged, rowed as timed out.
    const other = reg.add({ cwd: '/wt' })
    const late = reviews.mergeBranch(other, {})
    await vi.advanceTimersByTimeAsync(60_010)
    expect(await late).toMatch(/^Review by Haiku 5\.5 timed out after 1 min — merged without it/)
    expect(calls).toHaveLength(1)
  })

  it('no checkout for the reviewer, twice, is a review that failed to run: the merge is held and no gate runs', async () => {
    reg.setReview(ON)
    const { git, calls } = fakeGit()
    const treeAt = git.treeAt
    let tries = 0
    git.treeAt = async (cwd: string, dir: string, sha: string, from?: string | null) => {
      if (dir.includes('/review-')) {
        tries++
        throw new MergeRefusal('no clean checkout of head000000 could be made')
      }
      return treeAt(cwd, dir, sha, from)
    }
    const { runs, runGate } = fakeGate()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt' })
    const text = await reviews.mergeBranch(impl, {})
    expect(tries).toBe(2)
    expect(reg.reviewer()).toBeNull()
    expect(text).toMatch(/^HELD: Review by Haiku 5\.5 failed to run \(no checkout of head000000 could be made for the reviewer: no clean checkout of head000000 could be made\), in 2 tries; the merge did not run and nothing was merged into master\./)
    expect(runs).toEqual([])
    expect(calls).toEqual([])
    expect(reg.notices(impl.id, null)).toEqual([])
  })

  it('a review held for giving no report, with no call left to answer it, leaves the landing\'s own row', async () => {
    reg.setReview(ON)
    const { git } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'answer me')
    await p
    const all = () => [...reg.sessions.values()].filter((x) => x.agentType === 'reviewer')
    reg.settle(all()[0].id, 'error')
    await ticks()
    reg.settle(all()[1].id, 'error')
    await ticks()
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0].text).toContain('NOT LANDED. HELD: Review by Haiku 5.5 failed to run (the reviewer ended error without reporting), in 2 tries')
    expect(reg.notices(impl.id, 'landing').map((n) => [n.message, n.landing?.detail])).toEqual([['Landing refused: feature into master', 'Review by Haiku 5.5 failed to run (the reviewer ended error without reporting), in 2 tries']])
  })

  it('a commit the target already holds lands nothing a second time: no row, and the batch is not told again', async () => {
    const { git } = fakeGit({
      // Another landing of the same head merged first (Merge anyway while this one waited its turn).
      fastForwardMerge: async () => ({ sha: 'head0000000', merged: false, pushed: false })
    })
    const landed: Landed[] = []
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue(), onLanded: (l) => landed.push(l) })
    const impl = reg.add({ cwd: '/wt', masterId: 'm' })
    const text = await reviews.mergeBranch(impl, {})
    expect(text).toMatch(/^nothing to merge: master already holds head000000, the head of feature this landing checked; this landing moved nothing\./)
    expect(landed).toEqual([])
    expect(reg.notices(impl.id)).toEqual([])
  })

  it('a project branch whose push moved nothing did not land: origin already held it, or the push is off', async () => {
    for (const [push, why] of [[true, 'origin already holds head000000, the head of master this landing checked'], [false, 'master is where it was, and this landing does not push']] as const) {
      const { git } = fakeGit({
        buildMergeBundle: async () => ({ ...fakeGit().bundle, branch: 'master' }),
        // Git exits zero for a push that is already up to date; the git side says it moved nothing.
        fastForwardMerge: async () => ({ sha: 'head0000000', merged: false, pushed: false })
      })
      const landed: Landed[] = []
      const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue(), onLanded: (l) => landed.push(l) })
      const impl = reg.add({ cwd: '/repo', masterId: 'm' })
      expect(await reviews.mergeBranch(impl, { push })).toBe(`nothing to merge: ${why}; this landing moved nothing. Typecheck passed on master in 1s.`)
      expect(landed).toEqual([])
      expect(reg.notices(impl.id)).toEqual([])
    }
  })

  it('a landing begun after boot never loses its promise to the boot timer, though it names the same branch', async () => {
    const { git } = fakeGit()
    const running = gate()
    const runGate = async (): Promise<GateRunResult> => {
      await running.closed
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const key = `landing:promised:${impl.id}`
    // A landing of this branch was cut off by the restart; the thread lands it again at once and is steered.
    reg.settings.set(key, JSON.stringify({ id: 'before00', branch: 'feature', target: 'master' }))
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue(), lostReportDelayMs: 30 })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'answer me')
    await p
    const promised = reg.settings.get(key)
    expect(JSON.parse(promised!).id).not.toBe('before00')
    await new Promise((r) => setTimeout(r, 60))
    // The boot timer found another record under the key and left it: a second restart still owes this landing's report.
    expect(reg.settings.get(key)).toBe(promised)
    expect(reg.reports).toEqual([])
    running.open()
    await ticks()
  })

  it('Merge anyway rebases the branch as it stands: no head is named to the rebase', async () => {
    reg.setReview(ON)
    const asked: unknown[] = []
    const { git, calls } = fakeGit({
      targetMoved: async () => true,
      rebaseOnto: async (_cwd: string, _branch: string, _target: string, own: { tree: string; from?: string }) => {
        asked.push(own)
        return { head: 'head1111111', base: 'base1111111', rebased: true, from: 'head0000000' }
      }
    })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [finding()] })
    expect(await p).toMatch(/^HELD/)
    const runId = reg.notices(impl.id)[0].review!.runId
    await reviews.override(impl.id, runId)
    expect(asked).toEqual([{ tree: '/trees/repo/gate' }])
    expect(calls).toEqual(['merge feature->master@/repo push'])
  })

  it('a hold records the commit that was checked, for every thread: the batch merges that one', async () => {
    const { git } = fakeGit()
    const held: unknown[] = []
    const reviews = new MergeReviews({
      registry: reg.registry,
      store: reg.store,
      git,
      runGate: green,
      queue: new GateQueue(),
      hold: (_s, l) => {
        held.push(l)
        return 'HELD: the batch lands all at once.'
      }
    })
    await reviews.mergeBranch(reg.add({ cwd: '/wt', masterId: 'm' }), {})
    expect(held).toEqual([{ cwd: '/repo', branch: 'feature', target: 'master', push: true, subjects: ['feature: do the thing'], head: 'head0000000' }])
  })

  it('a branch that is the project branch lands the commit that was checked, and says what the branch holds past it', async () => {
    let target = 'head0000000'
    const { git, pinned, made } = fakeGit({
      buildMergeBundle: async () => ({ ...fakeGit().bundle, branch: 'master' }),
      headOf: async () => target
    })
    const runGate = async (): Promise<GateRunResult> => {
      // The freed thread commits straight to the project branch while its landing is gated.
      target = 'late0000000'
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const text = await reviews.mergeBranch(reg.add({ cwd: '/repo', masterId: 'm' }), {})
    // Gated in the app's checkout of the head it read, with the project checkout's node_modules; pushed by that commit.
    expect(made).toEqual([{ dir: '/trees/repo/gate', sha: 'head0000000', from: '/repo' }])
    expect(pinned).toEqual(['head0000000'])
    expect(text).toContain('head000000, the commit that was checked, is pushed to origin/master. master has moved past it since (late000000 now): what came after was not checked and not pushed. Call merge_branch again to land it.')
    expect(text).not.toContain('master is at')
  })
})

describe("a landing's own row", () => {
  it('a landing refused after its call let go leaves a `landing` notice beside the report; one a call answers leaves none', async () => {
    let head = 'head0000000'
    const { git } = fakeGit({ headOf: async () => head })
    const running = gate()
    const runGate = async (): Promise<GateRunResult> => {
      await running.closed
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'also fix the typo')
    expect(await p).toMatch(/^NOT LANDED YET/)
    // The steered thread commits the fix: the branch moved, and the landing refuses it.
    head = 'head1111111'
    running.open()
    await ticks()
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0].text).toContain('NOT LANDED. refused: feature moved while it was landing')
    expect(reg.notices(impl.id, 'landing')).toEqual([
      {
        type: 'notice',
        kind: 'landing',
        message: 'Landing refused: feature into master',
        landing: { branch: 'feature', target: 'master', outcome: 'refused', detail: 'feature moved while it was landing (head000000 when the landing read it, head111111 now), so the newer commits were not reviewed or gated.' }
      }
    ])
    // The same refusal answered by a call that waited is the tool's own result: no row.
    const waited = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    head = 'head0000000'
    const again = new MergeReviews({ registry: reg.registry, store: reg.store, git: fakeGit({ headOf: async () => 'head2222222' }).git, runGate: green, queue: new GateQueue() })
    expect(await again.mergeBranch(waited, {})).toMatch(/^refused: feature moved while it was landing/)
    expect(reg.notices(waited.id, 'landing')).toEqual([])
  })

  it('a landing that merged, or that a red gate held, has its review or gate row and no `landing` notice', async () => {
    for (const ok of [true, false]) {
      const { git } = fakeGit()
      const running = gate()
      const runGate = async (): Promise<GateRunResult> => {
        await running.closed
        return { ok, log: ok ? '' : 'error TS1: no', ms: 900, exitCode: ok ? 0 : 1 }
      }
      const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
      const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
      const p = reviews.mergeBranch(impl, {})
      await tick()
      reg.steer(impl.id, 'go on')
      await p
      running.open()
      await ticks()
      expect(reg.notices(impl.id, 'landing')).toEqual([])
      expect(reg.notices(impl.id, 'gate').map((n) => n.gate?.ok)).toEqual([ok])
    }
  })

  it("his Stop on the reviewer of a landing no call is on leaves a cancelled row", async () => {
    const { git } = fakeGit()
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'answer me')
    await p
    reg.stop(reg.reviewer()!.id)
    await ticks()
    expect(reg.notices(impl.id, 'landing').map((n) => n.landing)).toEqual([{ branch: 'feature', target: 'master', outcome: 'cancelled', detail: 'Its review was stopped before it reported' }])
  })
})

describe("a landing's report and a restart", () => {
  it('a landing that ended hands its report to the registry and owes nothing more: the next boot says nothing of it', async () => {
    const { git } = fakeGit()
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const running = gate()
    const queue = new GateQueue()
    void queue.run('land other', () => running.closed, undefined, undefined, undefined, undefined, { line: await lineOf('/repo') })
    const p = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue }).mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'answer me')
    await p
    const key = `landing:promised:${impl.id}`
    // While it runs with no call on it, the promise is on disk: a restart here is answered "not known how far it got".
    expect(JSON.parse(reg.settings.get(key)!)).toMatchObject({ branch: 'feature', target: 'master' })
    running.open()
    await ticks()
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0].text).toContain('LANDED. Merged feature into master.')
    // The report is the registry's now (it keeps a parked report on disk until its send is out): no key is left,
    // so a restart before the thread's next turn brings no second, vaguer report.
    expect(reg.settings.has(key)).toBe(false)
    new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, lostReportDelayMs: 0 })
    await ticks()
    expect(reg.reports).toHaveLength(1)
  })

  it('a landing that ends as the app closes keeps its report on record: the registry took none, so the next boot delivers that outcome', async () => {
    const { git } = fakeGit()
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const running = gate()
    const queue = new GateQueue()
    void queue.run('land other', () => running.closed, undefined, undefined, undefined, undefined, { line: await lineOf('/repo') })
    const p = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue }).mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'answer me')
    await p
    const key = `landing:promised:${impl.id}`
    // The registry closes (it keeps nothing from here), and the landing ends after it.
    reg.close()
    running.open()
    await ticks()
    expect(reg.reports).toEqual([])
    // Its outcome went on record before the registry was asked.
    const promised = reg.settings.get(key)
    expect(JSON.parse(promised!).report).toMatchObject({ status: 'done', text: expect.stringContaining('LANDED. Merged feature into master.') })
    // A boot whose registry is closing too leaves the key for the boot after it.
    new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, lostReportDelayMs: 0 })
    await ticks()
    expect(reg.settings.get(key)).toBe(promised)
    // The next boot answers it, and only then is nothing owed.
    reg.open()
    new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, lostReportDelayMs: 0 })
    await ticks()
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0].text).toContain('this is its whole outcome. LANDED. Merged feature into master.')
    expect(reg.settings.has(key)).toBe(false)
  })

  it('a landing that waited in line when the host stopped runs again at boot, in its place, and reports to its thread', async () => {
    const { git } = fakeGit()
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const line = await lineOf('/repo')
    const ahead = gate()
    const before = new GateQueue()
    before.keepIn(reg.store)
    void before.run('land other', () => ahead.closed, undefined, undefined, undefined, undefined, { line })
    const old = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: before })
    const p = old.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'answer me')
    await p
    // In line behind another: its place and the landing are both on record.
    expect(JSON.parse(reg.settings.get(`landing:rearm:${impl.id}`)!)).toMatchObject({ branch: 'feature', at: 'queue' })
    expect(JSON.parse(reg.settings.get(`gate:waiting:${impl.id}`)!)).toMatchObject({ line })
    // The host stops: the line is frozen first, then the landings close.
    before.freeze()
    old.dispose()
    await ticks()
    expect(reg.settings.has(`landing:rearm:${impl.id}`)).toBe(true)
    // The next boot: another thread joins the line before the resume is done. It waits behind the place kept.
    const after = new GateQueue()
    after.keepIn(reg.store)
    const order: string[] = []
    const newcomer = after.run('land newcomer', async () => void order.push('newcomer'), undefined, 'newcomer', undefined, undefined, { line })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: after, lostReportDelayMs: 0 })
    await ticks()
    expect(order).toEqual([])
    // Not reported lost: it runs again.
    expect(reg.reports).toEqual([])
    expect(reviews.rearm()).toBe(1)
    await ticks()
    await newcomer
    // It landed in its old place, ahead of the thread that joined after the restart.
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0].text).toContain('LANDED. Merged feature into master.')
    expect(order).toEqual(['newcomer'])
    expect(reg.settings.has(`landing:rearm:${impl.id}`)).toBe(false)
    expect(reg.settings.has(`landing:promised:${impl.id}`)).toBe(false)
  })

  it("a landing that rearm runs again asks the batch's hold as a call does: held under all-at-once, once, and nothing merges (the merge with df3d0aa1b)", async () => {
    const { git, calls } = fakeGit()
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    reg.store.setSetting(`landing:rearm:${impl.id}`, JSON.stringify({ id: 'old', branch: 'feature', at: 'queue' }))
    const asked: string[] = []
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue(), lostReportDelayMs: 0, hold: (_s, l) => (asked.push(l.branch), 'HELD for the end of the batch') })
    expect(reviews.rearm()).toBe(1)
    await ticks()
    expect(asked).toEqual(['feature'])
    expect(calls).toEqual([])
  })

  it("a thread's cancel before the boot runs its landing again: it never runs, and nothing is owed", async () => {
    const { git } = fakeGit()
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    reg.store.setSetting(`landing:rearm:${impl.id}`, JSON.stringify({ id: 'old', branch: 'feature', at: 'queue' }))
    reg.store.setSetting(`landing:promised:${impl.id}`, JSON.stringify({ id: 'old', branch: 'feature', target: 'master' }))
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue(), lostReportDelayMs: 0 })
    expect(await reviews.mergeBranch(impl, { cancel: true })).toMatch(/^Cancelled: the landing of feature that waited in line when the app restarted will not run again/)
    expect(reviews.rearm()).toBe(0)
    await ticks()
    expect(reg.reports).toEqual([])
    expect([...reg.settings.keys()].filter((k) => k.startsWith('landing:'))).toEqual([])
  })

  it('a thread that lands again before the boot runs its old landing: the new one takes its place, and a cancel of it leaves nothing to run', async () => {
    const { git } = fakeGit()
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    reg.store.setSetting(`landing:rearm:${impl.id}`, JSON.stringify({ id: 'old', branch: 'feature', at: 'queue' }))
    reg.store.setSetting(`landing:promised:${impl.id}`, JSON.stringify({ id: 'old', branch: 'feature', target: 'master' }))
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue(), lostReportDelayMs: 0 })
    const call = reviews.mergeBranch(impl, {})
    expect(await reviews.mergeBranch(impl, { cancel: true })).toMatch(/NOT LANDED|cancel/i)
    await call
    expect(reviews.rearm()).toBe(0)
    await ticks()
    expect([...reg.settings.keys()].filter((k) => k.startsWith('landing:rearm:'))).toEqual([])
  })

  it('a thread that lands the same branch again before the boot runs its old landing owes nothing more after it lands', async () => {
    const { git } = fakeGit()
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    reg.store.setSetting(`landing:rearm:${impl.id}`, JSON.stringify({ id: 'old', branch: 'feature', at: 'queue' }))
    reg.store.setSetting(`landing:promised:${impl.id}`, JSON.stringify({ id: 'old', branch: 'feature', target: 'master' }))
    // The lost-report timer fires while the retry still runs: it leaves the old key to the retry.
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    const slowGate = async (): Promise<GateRunResult> => {
      await held
      return { ok: true, log: '', ms: 1, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: slowGate, queue: new GateQueue(), lostReportDelayMs: 0 })
    const call = reviews.mergeBranch(impl, {})
    await ticks()
    expect(reg.reports).toEqual([])
    release()
    expect(await call).toMatch(/^Merged feature into master/)
    expect(reviews.rearm()).toBe(0)
    await ticks()
    expect(reg.reports).toEqual([])
    expect([...reg.settings.keys()].filter((k) => k.startsWith('landing:'))).toEqual([])
  })

  /** A landing kept across a restart, both of its records (`landing:rearm:` and its queue place `gate:waiting:`), and the
   *  next boot's queue reading the places back. */
  const keptLanding = async (sessionId: string): Promise<{ queue: GateQueue; line: string }> => {
    const line = await lineOf('/repo')
    reg.store.setSetting(`landing:rearm:${sessionId}`, JSON.stringify({ id: 'old', branch: 'feature', at: 'queue' }))
    reg.store.setSetting(`gate:waiting:${sessionId}`, JSON.stringify({ line, seq: 1 }))
    const queue = new GateQueue()
    queue.keepIn(reg.store)
    return { queue, line }
  }
  /** another thread's landing in that repo starts before the boot settles: nothing waits on a place nobody will claim */
  const startsNow = async (queue: GateQueue, line: string): Promise<boolean> => {
    let ran = false
    await Promise.race([queue.run('land newcomer', async () => void (ran = true), undefined, 'newcomer', undefined, undefined, { line }), new Promise((r) => setTimeout(r, 200))])
    return ran
  }

  it('R20-S4: a thread that cancels its kept landing before the boot runs it again gives up its place in line at once', async () => {
    const { git } = fakeGit()
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const { queue, line } = await keptLanding(impl.id)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue, lostReportDelayMs: 0 })
    expect(await reviews.mergeBranch(impl, { cancel: true })).toMatch(/^Cancelled/)
    expect(await startsNow(queue, line)).toBe(true)
    expect(reg.settings.has(`gate:waiting:${impl.id}`)).toBe(false)
  })

  it('R20-S4: a kept landing the boot drops (its thread archived) gives up its place in line at once', async () => {
    const { git } = fakeGit()
    const gone = reg.add({ cwd: '/wt', status: 'idle', masterId: 'm' })
    reg.sessions.set(gone.id, { ...reg.sessions.get(gone.id)!, archived: true })
    const { queue, line } = await keptLanding(gone.id)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue, lostReportDelayMs: 0 })
    expect(reviews.rearm()).toBe(0)
    expect(await startsNow(queue, line)).toBe(true)
    expect(reg.settings.has(`gate:waiting:${gone.id}`)).toBe(false)
  })

  it('at boot a landing whose thread is archived is dropped, and a thread that lands again keeps its own landing', async () => {
    const { git } = fakeGit()
    const gone = reg.add({ cwd: '/wt', status: 'idle', masterId: 'm' })
    reg.sessions.set(gone.id, { ...reg.sessions.get(gone.id)!, archived: true })
    reg.store.setSetting(`landing:rearm:${gone.id}`, JSON.stringify({ id: 'old1', branch: 'feature', at: 'queue' }))
    reg.store.setSetting(`landing:rearm:nobody`, JSON.stringify({ id: 'old2', branch: 'feature', at: 'gate' }))
    reg.store.setSetting(`landing:rearm:junk`, 'not json')
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue(), lostReportDelayMs: 0 })
    expect(reviews.rearm()).toBe(0)
    expect([...reg.settings.keys()].filter((k) => k.startsWith('landing:rearm:'))).toEqual([])
    expect(reg.reports).toEqual([])
  })

  it('a report for a thread that is gone keeps nothing', async () => {
    const { git } = fakeGit()
    const running = gate()
    const queue = new GateQueue()
    void queue.run('land other', () => running.closed, undefined, undefined, undefined, undefined, { line: await lineOf('/repo') })
    const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
    const p = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue }).mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'answer me')
    await p
    reg.sessions.set(impl.id, { ...reg.sessions.get(impl.id)!, archived: true })
    running.open()
    await ticks()
    expect(reg.reports).toEqual([])
    expect(reg.settings.has(`landing:promised:${impl.id}`)).toBe(false)
  })
})

describe("the review checkouts a dead process left", () => {
  it("are swept from this app's own root at boot; the gate's checkout, kept for its caches, is not", async () => {
    const root = mkdtempSync(join(tmpdir(), 'tc-trees-'))
    try {
      for (const dir of ['repo-abc/review-old1', 'repo-abc/review-old2', 'repo-abc/gate', 'other-def/review-x']) {
        mkdirSync(join(root, dir), { recursive: true })
        writeFileSync(join(root, dir, 'a.txt'), 'x')
      }
      new MergeReviews({ registry: reg.registry, store: reg.store, git: fakeGit().git, runGate: green, treesRoot: root })
      await new Promise((r) => setTimeout(r, 50))
      expect(existsSync(join(root, 'repo-abc/review-old1'))).toBe(false)
      expect(existsSync(join(root, 'repo-abc/review-old2'))).toBe(false)
      expect(existsSync(join(root, 'other-def/review-x'))).toBe(false)
      expect(existsSync(join(root, 'repo-abc/gate/a.txt'))).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})


describe("a branch the batch held, landed at the batch's end", () => {
  const HELD = 'held0000000'
  const hold = { cwd: '/repo', branch: 'feature', target: 'master', push: true, head: HELD }
  /** `targetMoved(cwd, a, b)` is "b has a commit a lacks": the facts of one case, by who holds whom. */
  const moved = (has: Record<string, string[]>) => async (_cwd: string, a: string, b: string) => !(has[a] ?? []).includes(b)

  it('the batch closing after the local move, as the hook runs: no push begins, and the move stays for the next pass (R4-S5)', async () => {
    for (const rebasedPath of [false, true]) {
      const closing = new AbortController()
      const steps: string[] = []
      const { git } = fakeGit({
        targetMoved: rebasedPath ? moved({}) : moved({ [HELD]: ['master'] }),
        rebaseOnto: async () => ({ head: 'reb0000000', base: 'base0000000', rebased: true, from: HELD }),
        // As the real one: the move, then the repo's post-merge hook (the close comes while it runs), then the close read again before the push.
        fastForwardMerge: async (_cwd, _branch, _target, _push, at, beforeMove) => {
          await beforeMove?.()
          steps.push(`moved ${at}`)
          closing.abort()
          await beforeMove?.()
          steps.push('pushed')
          return { sha: at!, merged: true, pushed: true }
        }
      })
      const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
      const child = reg.add({ cwd: '/wt', masterId: 'master1' })
      await expect(reviews.landHeld(child, hold, { signal: closing.signal })).rejects.toBeInstanceOf(ShuttingDown)
      expect(steps).toEqual([`moved ${rebasedPath ? 'reb0000000' : HELD}`])
    }
  })

  it('while the target still leads to the held commit it merges as it was checked: no rebase, no second gate', async () => {
    const rebases: string[] = []
    // The held commit holds the target's head: a fast-forward.
    const { git, calls, pinned } = fakeGit({
      targetMoved: moved({ [HELD]: ['master'] }),
      rebaseOnto: async () => (rebases.push('rebase'), { head: 'x', base: 'y', rebased: true })
    })
    const { runs, runGate } = fakeGate()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    expect(await reviews.landHeld(child, hold)).toEqual({ sha: 'head0000000', merged: true, pushed: true, rebased: false })
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(pinned).toEqual([HELD])
    expect(rebases).toEqual([])
    expect(runs).toEqual([])
  })

  it('once an earlier held branch moved the target: rebased from the held commit, the gate step run on the rebased commit in a clean checkout, and that commit merged', async () => {
    const rebases: unknown[] = []
    const { git, calls, pinned, made } = fakeGit({
      // Neither holds the other: the target moved, and the held commit is not in it.
      targetMoved: moved({}),
      rebaseOnto: async (worktree, branch, target, own) => {
        rebases.push({ worktree, branch, target, tree: own.tree, from: own.from })
        return { head: 'rebased00000', base: 'target00000', rebased: true, from: own.from }
      }
    })
    const { runs, runGate } = fakeGate()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    expect(await reviews.landHeld(child, hold)).toMatchObject({ merged: true, pushed: true, rebased: true })
    // The rebase began from the commit that was checked, in the app's own checkout.
    expect(rebases).toEqual([{ worktree: '/wt', branch: 'feature', target: 'master', tree: '/trees/repo/gate', from: HELD }])
    // The step ran on the rebased commit, in a clean checkout of it, and that commit is what merged.
    expect(made).toEqual([{ dir: '/trees/repo/gate', sha: 'rebased00000', from: '/wt' }])
    expect(runs).toEqual([{ cwd: '/trees/repo/gate', step: 'typecheck', branch: 'feature', since: undefined, seed: true }])
    expect(calls).toEqual(['merge feature->master@/repo push'])
    expect(pinned).toEqual(['rebased00000'])
    expect(reg.notices(child.id, 'gate').map((n) => n.message)).toEqual(['Typecheck passed on feature'])
  })

  it("R11-S1: the master gone while a held landing's rebased commit is gated: after the gate nothing moves, and the hold keeps its commit", async () => {
    const { git, calls } = fakeGit({ targetMoved: moved({}), rebaseOnto: async (_w, _b, _t, own) => ({ head: 'rebased00000', base: 'target00000', rebased: true, from: own.from }) })
    let open!: () => void
    const gating = new Promise<void>((r) => (open = r))
    let gone = false
    const runGate = async (): Promise<GateRunResult> => {
      await gating
      return { ok: true, log: 'ok', ms: 1, exitCode: 0 }
    }
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    const checked: string[] = []
    const landing = reviews.landHeld(child, hold, {
      checked: (h) => void checked.push(h),
      live: () => {
        if (gone) throw new Error('the master is gone')
      }
    })
    await ticks()
    // He unpins the master while the gate runs; the gate passes.
    gone = true
    open()
    await expect(landing).rejects.toThrow('the master is gone')
    expect(calls).toEqual([])
    // The merge's check is at its first write (R14-S1): the gated commit is named first, and the hold keeps it.
    expect(checked).toEqual(['rebased00000'])
  })

  it("R14-S1: the master gone during a held merge's Git reads, before its first write: nothing moves, the hold keeps its commit", async () => {
    let gone = false
    const steps: string[] = []
    const { git } = fakeGit({
      targetMoved: moved({ [HELD]: ['master'] }),
      // As the real one: its reads first (the checkout, the commit, whether the target holds it), then the move.
      fastForwardMerge: async (_cwd, _branch, _target, _push, at, beforeMove) => {
        steps.push('read')
        gone = true
        await beforeMove?.()
        steps.push(`moved ${at}`)
        await beforeMove?.()
        steps.push('pushed')
        return { sha: at!, merged: true, pushed: true }
      }
    })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    await expect(
      reviews.landHeld(child, hold, {
        live: () => {
          if (gone) throw new Error('the master is gone')
        }
      })
    ).rejects.toThrow('the master is gone')
    expect(steps).toEqual(['read'])
  })

  it('R13-S1: the master gone during a held landing\'s post-merge hook: the merge is one act, so its push goes too', async () => {
    let gone = false
    const steps: string[] = []
    const { git } = fakeGit({
      targetMoved: moved({ [HELD]: ['master'] }),
      // As the real one: the check, the move, the post-merge hook (he unpins during it), the check again, the push.
      fastForwardMerge: async (_cwd, _branch, _target, _push, at, beforeMove) => {
        await beforeMove?.()
        steps.push(`moved ${at}`)
        gone = true
        await beforeMove?.()
        steps.push('pushed')
        return { sha: at!, merged: true, pushed: true }
      }
    })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    // Read once where the merge starts (still pinned then); not between its move and its push.
    await expect(
      reviews.landHeld(child, hold, {
        live: () => {
          if (gone) throw new Error('the master is gone')
        }
      })
    ).resolves.toMatchObject({ merged: true, pushed: true })
    expect(steps).toEqual([`moved ${HELD}`, 'pushed'])
  })

  it('a rebase that conflicts, a red step on the rebased commit, a checkout that moved under the step, a branch in no worktree: each refuses with why, and nothing merges', async () => {
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    const diverged = { targetMoved: moved({}) }
    const conflict = fakeGit({
      ...diverged,
      rebaseOnto: async () => {
        throw new MergeRefusal('rebasing feature onto master (target0000) hit conflicts in x.ts; the branch is as it was. Rebase it by hand, resolve them, and merge again.')
      }
    })
    await expect(new MergeReviews({ registry: reg.registry, store: reg.store, git: conflict.git, runGate: green, queue: new GateQueue() }).landHeld(child, hold)).rejects.toThrow('hit conflicts in x.ts')
    expect(conflict.calls).toEqual([])

    const rebased = { ...diverged, rebaseOnto: async () => ({ head: 'rebased00000', base: 'target00000', rebased: true, from: HELD }) }
    const red = fakeGit(rebased)
    const failing = fakeGate(() => ({ ok: false, log: 'src/a.ts(3,1): error TS2322: wrong', exitCode: 1 }))
    await expect(new MergeReviews({ registry: reg.registry, store: reg.store, git: red.git, runGate: failing.runGate, queue: new GateQueue() }).landHeld(child, hold)).rejects.toThrow(
      /the typecheck failed on feature once it was rebased onto master: .* feature is rebased onto master \(rebased000\), and nothing was merged\. Fix it on the branch and commit\. Its thread calls merge_branch again to land it\./
    )
    expect(red.calls).toEqual([])

    const shifted = fakeGit({ ...rebased, treeMoved: async () => 'it is at 1234567890 now' })
    await expect(new MergeReviews({ registry: reg.registry, store: reg.store, git: shifted.git, runGate: green, queue: new GateQueue() }).landHeld(child, hold)).rejects.toThrow('did not stay the commit while it ran')
    expect(shifted.calls).toEqual([])

    const nowhere = fakeGit({ ...diverged, branchOf: async () => 'master', worktreeOf: async () => null })
    await expect(new MergeReviews({ registry: reg.registry, store: reg.store, git: nowhere.git, runGate: green, queue: new GateQueue() }).landHeld(child, hold)).rejects.toThrow('is not checked out in any worktree')
    expect(nowhere.calls).toEqual([])
  })

  it('a held commit the target already holds (the end ran twice) merges nothing again and rebases nothing', async () => {
    const rebases: string[] = []
    const { git, pinned } = fakeGit({
      targetMoved: moved({ master: [HELD] }),
      rebaseOnto: async () => (rebases.push('rebase'), { head: 'x', base: 'y', rebased: true })
    })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    expect((await reviews.landHeld(child, hold)).rebased).toBe(false)
    expect(pinned).toEqual([HELD])
    expect(rebases).toEqual([])
  })

  it('the rebased commit is named to the batch after its step passed and before it merges; a red step names nothing', async () => {
    const order: string[] = []
    const rebased = { targetMoved: moved({}), rebaseOnto: async () => ({ head: 'rebased00000', base: 'target00000', rebased: true, from: HELD }) }
    const { git } = fakeGit({
      ...rebased,
      fastForwardMerge: async (_cwd: string, _branch: string, _target: string, _push: boolean, at?: string) => {
        order.push(`merge ${at}`)
        throw Object.assign(new MergeRefusal('merged feature into master, but git push origin master failed: rejected'), { merged: true as const })
      }
    })
    const runGate = async (): Promise<GateRunResult> => (order.push('step'), { ok: true, log: '', ms: 900, exitCode: 0 })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    await expect(new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() }).landHeld(child, hold, { checked: (head) => order.push(`checked ${head}`) })).rejects.toThrow('git push origin master failed')
    expect(order).toEqual(['step', 'checked rebased00000', 'merge rebased00000'])

    const named: string[] = []
    const red = fakeGate(() => ({ ok: false, log: 'error TS2322', exitCode: 1 }))
    await expect(new MergeReviews({ registry: reg.registry, store: reg.store, git: fakeGit(rebased).git, runGate: red.runGate, queue: new GateQueue() }).landHeld(child, hold, { checked: (head) => named.push(head) })).rejects.toThrow('the typecheck failed')
    expect(named).toEqual([])
  })

  it("a rebase that found nothing to rebase lands only the held commit: the branch's newer tip is refused, never checked and merged in its place", async () => {
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    // The target was put back under the held commit after the ancestry was read, and the thread has committed since.
    const newer = fakeGit({ targetMoved: moved({}), rebaseOnto: async () => ({ head: 'newer000000', base: 'target00000', rebased: false }) })
    const gateRuns = fakeGate()
    await expect(new MergeReviews({ registry: reg.registry, store: reg.store, git: newer.git, runGate: gateRuns.runGate, queue: new GateQueue() }).landHeld(child, hold)).rejects.toThrow(
      'feature is no longer at held000000, the commit it was held at (newer00000 now), so the newer commits were not reviewed or checked. Nothing was merged.'
    )
    expect(newer.calls).toEqual([])
    expect(gateRuns.runs).toEqual([])
    // Still at the held commit: it merges as it was held, by that commit.
    const same = fakeGit({ targetMoved: moved({}), rebaseOnto: async () => ({ head: HELD, base: 'target00000', rebased: false }) })
    expect(await new MergeReviews({ registry: reg.registry, store: reg.store, git: same.git, runGate: green, queue: new GateQueue() }).landHeld(child, hold)).toMatchObject({ rebased: false })
    expect(same.pinned).toEqual([HELD])
    // A rebase that says it began from another commit made nothing this landing may take.
    const other = fakeGit({ targetMoved: moved({}), rebaseOnto: async () => ({ head: 'rebased00000', base: 'target00000', rebased: true, from: 'other000000' }) })
    await expect(new MergeReviews({ registry: reg.registry, store: reg.store, git: other.git, runGate: green, queue: new GateQueue() }).landHeld(child, hold)).rejects.toThrow('did not begin from held000000')
    expect(other.calls).toEqual([])
  })

  it('a held commit the target and origin both hold already (merged and pushed by a pass that was cut short, origin moved on since) pushes nothing', async () => {
    const asked: string[] = []
    const { git, calls } = fakeGit({
      targetMoved: moved({ master: [HELD] }),
      originHolds: async (_cwd: string, target: string, commit: string) => (asked.push(`${target} ${commit}`), true)
    })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    expect(await new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() }).landHeld(child, hold)).toEqual({ sha: HELD, merged: false, pushed: false, rebased: false })
    expect(asked).toEqual([`master ${HELD}`])
    expect(calls).toEqual([])
    // A landing that does not push asks origin nothing.
    asked.length = 0
    await new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() }).landHeld(child, { ...hold, push: false })
    expect(asked).toEqual([])
  })

  it('the batch engine closing stops a held landing before its next step: a step that ends after it leaves no gate row and starts no merge', async () => {
    const closing = new AbortController()
    const running = gate()
    const { git, calls } = fakeGit({ targetMoved: moved({}), rebaseOnto: async () => ({ head: 'rebased00000', base: 'target00000', rebased: true, from: HELD }) })
    const runGate = async (): Promise<GateRunResult> => {
      await running.closed
      return { ok: true, log: '', ms: 900, exitCode: 0 }
    }
    const named: string[] = []
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const landing = reviews.landHeld(child, hold, { signal: closing.signal, checked: (head) => named.push(head) })
    await ticks()
    closing.abort()
    running.open()
    await expect(landing).rejects.toThrow('this host is shutting down')
    expect(calls).toEqual([])
    expect(named).toEqual([])
    expect(reg.notices(child.id, 'gate')).toEqual([])
    // One still waiting its turn in the queue leaves the line and runs nothing.
    const queue = new GateQueue()
    let free = (): void => {}
    void queue.run('held', () => new Promise<void>((r) => (free = r)), undefined, undefined, undefined, undefined, { line: await lineOf('/repo') })
    const waiting = new AbortController()
    const second = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue }).landHeld(child, hold, { signal: waiting.signal })
    await ticks()
    waiting.abort()
    // Left the queue on the close: the refusal says the host is closing, which the batch's end reads as closed, never a failed merge.
    await expect(second).rejects.toBeInstanceOf(ShuttingDown)
    free()
    expect(calls).toEqual([])
    // Closed while it waited its turn at the app's checkout: the rebase does not begin, and no branch moves.
    const atTree = new AbortController()
    const rebases: string[] = []
    const queued = fakeGit({
      targetMoved: moved({}),
      treesDirOf: async () => (atTree.abort(), '/trees/repo'),
      rebaseOnto: async () => (rebases.push('rebase'), { head: 'rebased00000', base: 'target00000', rebased: true, from: HELD })
    })
    await expect(new MergeReviews({ registry: reg.registry, store: reg.store, git: queued.git, runGate: green, queue: new GateQueue() }).landHeld(child, hold, { signal: atTree.signal })).rejects.toThrow('this host is shutting down')
    expect(rebases).toEqual([])
    // Closed while the ancestry was being read: a commit that would fast-forward is not merged either.
    const late = new AbortController()
    const ff = fakeGit({
      targetMoved: async (_cwd: string, a: string, b: string) => {
        late.abort()
        return !(a === HELD && b === 'master')
      }
    })
    await expect(new MergeReviews({ registry: reg.registry, store: reg.store, git: ff.git, runGate: green, queue: new GateQueue() }).landHeld(child, hold, { signal: late.signal })).rejects.toThrow('this host is shutting down')
    expect(ff.calls).toEqual([])
  })

  it('on a real repo: two branches held on the same target both land, the second rebased and checked again; a third that conflicts is refused and left as it was', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-land-held-')))
    const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' }
    const sh = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env }).trim()
    try {
      const repo = join(root, 'repo')
      mkdirSync(repo)
      sh(repo, 'init', '-q', '-b', 'master')
      sh(repo, 'config', 'user.name', 't')
      sh(repo, 'config', 'user.email', 't@example.invalid')
      writeFileSync(join(repo, 'shared.txt'), 'one\n')
      sh(repo, 'add', '.')
      sh(repo, 'commit', '-q', '-m', 'init')
      const branchIn = (name: string, file: string, text: string): { wt: string; head: string } => {
        const wt = join(root, name)
        sh(repo, 'worktree', 'add', '-q', '-b', name, wt, 'master')
        writeFileSync(join(wt, file), text)
        sh(wt, 'add', '.')
        sh(wt, 'commit', '-q', '-m', `${name}: ${file}`)
        return { wt, head: sh(wt, 'rev-parse', 'HEAD') }
      }
      // Each was reviewed and gated on the same master, as a batch that lands all at once holds them.
      const a = branchIn('feat-a', 'a.txt', 'a\n')
      const b = branchIn('feat-b', 'b.txt', 'b\n')
      const c = branchIn('feat-c', 'shared.txt', 'three\n')
      // A change to master that conflicts with c lands with a (a edits the same line of shared.txt too).
      writeFileSync(join(a.wt, 'shared.txt'), 'two\n')
      sh(a.wt, 'commit', '-q', '-am', 'feat-a: shared')
      a.head = sh(a.wt, 'rev-parse', 'HEAD')
      const { runs, runGate } = fakeGate()
      const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate, queue: new GateQueue(), treesRoot: join(root, 'trees') })
      const thread = (wt: string) => reg.add({ cwd: wt, masterId: 'master1' })
      const held = (name: string, head: string) => ({ cwd: repo, branch: name, target: 'master', push: false, head })

      expect(await reviews.landHeld(thread(a.wt), held('feat-a', a.head))).toEqual({ sha: a.head, merged: true, pushed: false, rebased: false })
      expect(runs).toEqual([])

      const named: string[] = []
      const landedB = await reviews.landHeld(thread(b.wt), held('feat-b', b.head), { checked: (head) => named.push(head) })
      expect(landedB).toMatchObject({ merged: true, rebased: true })
      // The batch heard the rebased commit before it merged: its hold names that commit from then on.
      expect(named).toEqual([landedB.sha])
      // What merged is the rebased commit: a's work under it, b's change on top, and the step ran in a checkout of it.
      expect(landedB.sha).not.toBe(b.head)
      expect(sh(repo, 'rev-parse', 'master')).toBe(landedB.sha)
      expect(sh(repo, 'log', '--format=%s', 'master')).toBe('feat-b: b.txt\nfeat-a: shared\nfeat-a: a.txt\ninit')
      expect(runs).toHaveLength(1)
      expect(runs[0]).toMatchObject({ step: 'typecheck', branch: 'feat-b' })
      // The branch and its worktree were brought along.
      expect(sh(b.wt, 'rev-parse', 'HEAD')).toBe(landedB.sha)
      expect(sh(b.wt, 'status', '--porcelain')).toBe('')

      const before = sh(repo, 'rev-parse', 'master')
      await expect(reviews.landHeld(thread(c.wt), held('feat-c', c.head))).rejects.toThrow(/hit conflicts in shared\.txt/)
      expect(sh(repo, 'rev-parse', 'master')).toBe(before)
      expect(sh(c.wt, 'rev-parse', 'HEAD')).toBe(c.head)
      expect(runs).toHaveLength(1)

      // A pass cut short after b's merge asks again with the commit the hold was told (the rebased one): master
      // already holds it, so nothing is rebased, checked or merged twice.
      expect(await reviews.landHeld(thread(b.wt), held('feat-b', landedB.sha))).toEqual({ sha: landedB.sha, merged: false, pushed: false, rebased: false })
      expect(runs).toHaveLength(1)
      // Asked with the commit b was first held at, which the branch has left: refused, never taken from the branch's tip.
      await expect(reviews.landHeld(thread(b.wt), held('feat-b', b.head))).rejects.toThrow(/moved while it was landing/)
      expect(sh(repo, 'rev-parse', 'master')).toBe(before)
      expect(runs).toHaveLength(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('the thread cancels its own landing', () => {
  it('a landing a steer freed is stopped by merge_branch with cancel: the reviewer stops, nothing merges, the call answers and nothing else is owed', async () => {
    const { git, calls } = fakeGit()
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, "From the master: don't land that, the plan changed.")
    const freed = await p
    expect(freed).toContain('or with cancel: true to stop it before its merge')
    expect(reg.settings.has(`landing:promised:${impl.id}`)).toBe(true)
    const reviewer = reg.reviewer()!
    const text = await reviews.mergeBranch(impl, { cancel: true })
    expect(text).toMatch(/^CANCELLED before the merge: merge_branch was called with cancel while it was in review by Haiku 5\.5, \d+s so far of at most 15 min\. Nothing was merged into master\./)
    expect(reg.sessions.get(reviewer.id)?.status).toBe('idle')
    // The reviewer reporting late lands nothing.
    expect(reviews.reportFindings(reviewer, { findings: [] })).toMatch(/^refused/)
    await ticks()
    expect(calls).toEqual([])
    expect(reviews.landing(impl.id)).toBeNull()
    // The call answered it: no report wakes the thread, no line waits for its next turn, no promise is left for a restart.
    expect(reg.reports).toEqual([])
    expect(reg.whispers).toEqual([])
    expect(reg.notices(impl.id, 'landing')).toEqual([])
    expect(reg.settings.has(`landing:promised:${impl.id}`)).toBe(false)
  })

  it('in the gate queue, or while its step runs, the cancel stops it the same way and the step lands no row', async () => {
    const running = gate()
    const signals: AbortSignal[] = []
    const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
      signals.push(o.signal!)
      await running.closed
      return { ok: true, log: 'ok', ms: 1, exitCode: 0 }
    }
    const { git, calls } = fakeGit()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const p = reviews.mergeBranch(impl, {})
    await ticks()
    reg.steer(impl.id, 'stop')
    expect(await p).toMatch(/^NOT LANDED YET\. .*running the commit gate/)
    const cancel = reviews.mergeBranch(impl, { cancel: true })
    await tick()
    expect(signals[0].aborted).toBe(true)
    running.open()
    expect(await cancel).toMatch(/^CANCELLED before the merge: merge_branch was called with cancel while it was running the commit gate/)
    expect(calls).toEqual([])
    expect(reg.notices(impl.id, 'gate')).toEqual([])
  })

  it('with no landing running there is nothing to cancel, and once the merge has begun it is refused: the landing finishes and reports', async () => {
    const pushing = gate()
    const { git, calls } = fakeGit({
      fastForwardMerge: async () => {
        calls.push('merge begins')
        await pushing.closed
        return { sha: 'head0000000', merged: true, pushed: true }
      }
    })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    expect(await reviews.mergeBranch(impl, { cancel: true })).toMatch(/^nothing to cancel: this thread has no landing running\./)
    const p = reviews.mergeBranch(impl, {})
    await ticks()
    expect(calls).toEqual(['merge begins'])
    reg.steer(impl.id, 'hold on')
    expect(await p).toMatch(/^NOT LANDED YET\. .*merging and pushing/)
    expect(await reviews.mergeBranch(impl, { cancel: true })).toMatch(/^refused: the landing of feature into master is already merging and pushing, so it cannot be cancelled\./)
    pushing.open()
    await ticks()
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0].text).toContain('LANDED. Merged feature into master.')
  })
})

describe('a marked thread lands only while it may: its access and its link, read live', () => {
  /** A code thread a job's thread started across a link, on its own branch. */
  const markedSetup = (over: { targetMoved?: boolean | (() => boolean); linked?: (s: SessionMeta) => Promise<string | null>; treeAt?: () => void; hold?: MergeReviewDeps['hold']; queue?: GateQueue } = {}) => {
    let id = ''
    const trees = new Map<string, string>()
    const { git, calls, bundle } = fakeGit({
      branchOf: async (cwd: string) => (cwd === '/wt' ? `tc/link-${id}` : 'master'),
      targetMoved: async () => (typeof over.targetMoved === 'function' ? over.targetMoved() : (over.targetMoved ?? false)),
      worktreeOf: async () => '/wt',
      treeAt: async (_cwd: string, dir: string, sha: string) => {
        trees.set(dir, sha)
        over.treeAt?.()
      },
      treeMoved: async (dir: string, sha: string) => (trees.get(dir) === sha ? null : 'moved')
    })
    const { runs, runGate } = fakeGate()
    const merge = vi.spyOn(git, 'fastForwardMerge')
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: over.queue ?? new GateQueue(), linked: over.linked, hold: over.hold })
    const impl = reg.add({ cwd: '/wt', status: 'running', linkFrom: { host: 'h', workspaceId: 'job', by: 'thread' } })
    id = impl.id
    bundle.branch = `tc/link-${id}`
    return { reviews, impl, calls, runs, merge, bundle }
  }
  const lower = (sid: string): void => void reg.sessions.set(sid, { ...reg.sessions.get(sid)!, permission: 'ask' as SessionMeta['permission'] })

  function projectSide(impl: SessionMeta, side: string) {
    if (side === 'repo') {
      impl.linkFrom!.projectSector = 'purdue'
      return
    }
    delete impl.linkFrom
    impl.scope = 'work'
    impl.projectId = null
    impl.cwd = '/job'
    impl.openedRepo = { workspaceId: 'w1', projectId: 'p1', sector: 'purdue', linkId: 'grant', cwd: '/wt', base: '/repo', target: 'master' }
    reg.registry.checkOpenedRepo = vi.fn(async () => {})
  }

  function twoRepos(opts: { sector?: string; ahead?: number; gate?: () => void; files?: string[] } = {}) {
    const sector = opts.sector ?? 'unify'
    const first = { workspaceId: 'one', projectId: 'p1', sector, linkId: 'first', cwd: '/read', base: '/first', target: 'main' }
    const impl = reg.add({ scope: 'work', cwd: '/job', projectId: null, openedRepo: first, status: 'running' })
    const branch = `tc/link-${impl.id}-second`
    const second = { workspaceId: 'two', projectId: 'p2', sector, linkId: 'second', cwd: '/wt', base: '/repo',
      target: 'master', mode: 'write' as const, branch }
    impl.openedRepos = [{ ...first, mode: 'read', branch: null }, second]
    const { git, bundle, calls, pinned } = fakeGit({ branchOf: async () => branch,
      unpushedOn: async () => opts.ahead ?? 0, changedPaths: async () => opts.files ?? [] })
    bundle.branch = branch
    const check = reg.registry.checkOpenedRepo = vi.fn(async (row: SessionMeta) => {
      expect(row.openedRepo).toMatchObject(second)
    })
    const settings = vi.spyOn(reg.registry, 'effectiveReview')
    const { runs, runGate } = fakeGate(() => { opts.gate?.(); return {} })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() })
    return { reviews, impl, calls, check, settings, branch, runs, pinned, bundle }
  }

  it('selects the write repo by ID and rejects reads, unknown repos and other branches before the gate', async () => {
    const { reviews, impl, calls, settings, branch, runs, pinned, bundle } = twoRepos({ files: ['CLAUDE.md'] })
    expect(await reviews.mergeBranch(impl, {})).toContain('read checkout')
    expect(await reviews.mergeBranch(impl, { repo: 'one' })).toContain('read checkout')
    expect(await reviews.mergeBranch(impl, { repo: 'outside' })).toContain('repo_open')
    expect(await reviews.mergeBranch(impl, { repo: 'two', branch: 'other' })).toContain(branch)
    expect(runs).toEqual([])
    expect(await reviews.mergeBranch(impl, { repo: 'two' })).toContain('pushed to origin')
    expect(impl.openedRepo?.workspaceId).toBe('one')
    expect(settings).toHaveBeenCalledWith('p2')
    expect(reg.reviewer()).toBeFalsy()
    expect(calls).toEqual([`merge ${branch}->master@/repo push`])
    expect(pinned).toEqual([bundle.head])
    expect(runs).toHaveLength(1)
  })

  it('keeps an existing repo-side landing separate from an opened checkout', async () => {
    const { git, calls } = fakeGit()
    const impl = reg.add({ status: 'running', cwd: '/wt', openedRepo: {
      linkId: 'other', workspaceId: 'two', projectId: 'p2', sector: 'unify', cwd: '/side', base: '/other', target: 'release'
    } })
    impl.openedRepos = [{ ...impl.openedRepo!, mode: 'write', branch: `tc/link-${impl.id}-other` }]
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
    expect(await reviews.mergeBranch(impl, { branch: impl.openedRepos[0].branch! })).toContain('repo ID')
    expect(await reviews.mergeBranch(impl, {})).toContain('pushed to origin')
    expect(calls).toEqual(['merge feature->master@/repo push'])
  })

  it('uses the selected repo for review, concurrent calls, and the later override', async () => {
    reg.setReview(ON)
    const { reviews, impl, check, settings, calls } = twoRepos()
    const pending = reviews.mergeBranch(impl, { repo: 'two' })
    await tick()
    expect(await reviews.mergeBranch(impl, { repo: 'one' })).toContain('another repo')
    expect(settings).toHaveBeenCalledWith('p2')
    reviews.reportFindings(reg.reviewer()!, { findings: [finding()] })
    expect(await pending).toContain('HELD')
    const runId = reg.notices(impl.id).find(n => n.review)!.review!.runId
    check.mockRejectedValueOnce(Error('grant revoked'))
    await expect(reviews.override(impl.id, runId)).rejects.toThrow(/grant revoked/)
    expect(calls).toEqual([])
  })

  it('protects instructions when another job links the target repo to Purdue', async () => {
    const { reviews, impl, calls } = twoRepos({ sector: 'cosmic', files: ['CLAUDE.md'] })
    reg.registry.listWorkspaces = () => [{ id: 'two', name: 'Shared', path: '/repo', git: true, createdAt: 0, linkId: 'shared' }]
    setLinkSource({ host: 'box', rows: () => [{
      id: 'other', workHost: 'home', workWorkspaceId: 'strict', workName: 'Strict', workSector: 'purdue',
      codeHost: 'home', codeWorkspaceId: 'copy', codeLinkId: 'shared', codeName: 'Shared', madeAt: 1
    }] })
    try {
      expect(await reviews.mergeBranch(impl, { repo: 'two' })).toContain('CLAUDE.md')
      expect(calls).toHaveLength(0)
    } finally { setLinkSource({ host: '', rows: () => [] }) }
  })

  it('cannot push the owner’s unpushed commits or land an instruction file in a strict workspace', async () => {
    const a = twoRepos({ ahead: 1 })
    expect(await a.reviews.mergeBranch(a.impl, { repo: 'two' })).toContain('origin does not have')
    expect(a.calls).toEqual([])
    const b = twoRepos({ sector: 'purdue', files: ['pkg/CLAUDE.md'] })
    expect(await b.reviews.mergeBranch(b.impl, { repo: 'two' })).toContain('pkg/CLAUDE.md')
    expect(b.calls).toEqual([])
  })

  it('refuses a head changed during the gate and a grant revoked after the gate', async () => {
    const a = twoRepos({ gate: () => { a.bundle.head = 'different' } })
    expect(await a.reviews.mergeBranch(a.impl, { repo: 'two' })).toContain('moved while')
    expect(a.calls).toEqual([])
    const b = twoRepos({ gate: () => { b.check.mockRejectedValue(Error('taken off shelf')) } })
    expect(await b.reviews.mergeBranch(b.impl, { repo: 'two' })).toContain('taken off shelf')
    await expect(b.reviews.landHeld(b.impl, { ...b.bundle, push: true })).rejects.toThrow(/taken off shelf/)
    expect(b.calls).toEqual([])
  })

  it('lands a project workspace chat from its private tree into the local linked checkout', async () => {
    const { reviews, impl, merge } = markedSetup()
    reg.setReview(ON)
    projectSide(impl, 'repo')
    impl.projectId = null
    impl.workspaceId = 'local-copy'
    reg.registry.listWorkspaces = () => [{ id: 'local-copy', name: 'Copy', path: '/repo', git: true, createdAt: 0 }]
    expect(await reviews.mergeBranch({ ...impl, agentType: 'reviewer' }, {})).toContain('cannot land')
    const pending = reviews.mergeBranch(impl, { push: false })
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [] })
    await pending
    expect(merge.mock.calls[0]?.slice(0, 4)).toEqual(['/repo', `tc/link-${impl.id}`, 'master', false])
  })

  it('checks the job repo again under the lock, and refuses even the assigned branch after unlink', async () => {
    const { reviews, impl, calls } = markedSetup()
    impl.scope = 'work'
    expect(await reviews.mergeBranch(impl, {})).toMatch(/open a linked repo/)
    reg.setReview(ON)
    projectSide(impl, 'job')
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    reg.registry.checkOpenedRepo = async () => { throw Error('link gone') }
    reviews.reportFindings(reg.reviewer()!, { findings: [] })
    expect(await pending).toContain('link gone')
    expect(calls).toEqual([])
  })

  it.each(['job', 'repo'])('%s side reviews the project diff when enabled, and refuses any other branch', async side => {
    const { reviews, impl, calls } = markedSetup()
    reg.setReview(ON)
    projectSide(impl, side)
    expect(await reviews.mergeBranch(impl, { branch: 'other' })).toContain('tc/link-')
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    const reviewer = reg.reviewer()!
    expect(calls).toEqual([])
    const brief = reg.sent.find(s => s.id === reviewer.id)!.text
    expect(brief).toContain('Keep the job’s mail')
    expect(brief).toContain('+const y = 1')
    reviews.reportFindings(reviewer, { findings: [] })
    expect(await pending).toContain('pushed to origin')
    expect(calls).toHaveLength(1)
  })

  it.each(['job', 'repo'].flatMap(side => ['same', 'base', 'target'].map(change => ({ side, change }))))('$side side reuses a project pass only for the same base and target ($change)', async ({ side, change }) => {
    const { reviews, impl, calls, merge, bundle } = markedSetup()
    reg.setReview(ON)
    projectSide(impl, side)
    merge.mockRejectedValueOnce(new MergeRefusal('push failed'))
    const first = reviews.mergeBranch(impl, {})
    await tick()
    const reviewer = reg.reviewer()!
    reviews.reportFindings(reviewer, { findings: [] })
    expect(await first).toContain('Review passed, but push failed')
    if (change === 'base') bundle.base = 'base1111111'
    if (change === 'target') {
      bundle.target = 'release'
      if (impl.openedRepo) impl.openedRepo.target = bundle.target
      const project = reg.registry.getProject(impl.projectId!)!
      reg.registry.getProject = () => ({ ...project, branch: bundle.target })
    }
    const retry = reviews.mergeBranch(impl, {})
    await tick()
    const another = [...reg.sessions.values()].find(s => s.agentType === 'reviewer' && s.id !== reviewer.id)
    if (change === 'same') {
      expect(another).toBeUndefined()
    } else {
      expect(another).toBeDefined()
      expect(calls).toEqual([])
      reviews.reportFindings(another!, { findings: [] })
    }
    expect(await retry).toContain('pushed to origin')
    expect(calls).toHaveLength(1)
  })

  it.each(['job', 'repo'])('%s side refuses Merge anyway when the project branch head changed after review', async side => {
    const { reviews, impl, calls, bundle } = markedSetup()
    reg.setReview(ON)
    projectSide(impl, side)
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [finding()] })
    await pending
    const runId = reg.notices(impl.id)[0].review!.runId
    bundle.head = 'head1111111'
    await expect(reviews.override(impl.id, runId)).rejects.toThrow(/branch changed since review/)
    expect(calls).toEqual([])
  })

  it.each(['job', 'repo'])('%s side holds a reviewed project branch when landing would rebase it', async side => {
    // The target moves while the branch is reviewed: at the call it had not.
    let reads = 0
    const { reviews, impl, calls } = markedSetup({ targetMoved: () => ++reads > 1 })
    projectSide(impl, side)
    reg.setReview(ON)
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [] })
    expect(await pending).toContain('fresh review')
    expect(calls).toEqual([])
  })

  it.each(['job', 'repo'])('%s side: a project branch whose target has already moved hears it at the call, before any reviewer starts', async side => {
    const { reviews, impl, calls } = markedSetup({ targetMoved: true })
    projectSide(impl, side)
    expect(await reviews.mergeBranch(impl, {})).toBe('refused: The target moved. Rebase the branch and call merge_branch again for a fresh review.')
    expect(reg.reviewer()).toBeNull()
    expect(calls).toEqual([])
  })

  it.each(['job', 'repo'])('%s side a project review cannot time out into a merge', async side => {
    vi.useFakeTimers()
    reg.setReview({ ...ON, maxMinutes: 2 })
    const { reviews, impl, calls } = markedSetup()
    projectSide(impl, side)
    const pending = reviews.mergeBranch(impl, {})
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(await pending).toMatch(/HELD: .*timed out/)
    expect(calls).toEqual([])
  })

  it('access lowered while the checkout is made: the step never runs and nothing merges', async () => {
    let sid = ''
    const { reviews, impl, calls, runs } = markedSetup({ treeAt: () => lower(sid) })
    sid = impl.id
    const text = await reviews.mergeBranch(impl, {})
    expect(text).toMatch(/^refused: landing runs this branch's own typecheck and git hooks as the app/)
    expect(runs).toEqual([])
    expect(calls).toEqual([])
  })

  it('access lowered while the batch is asked: a hold the batch declined does not merge', async () => {
    let sid = ''
    const { reviews, impl, calls, runs } = markedSetup({
      hold: async () => {
        lower(sid)
        return null
      }
    })
    sid = impl.id
    expect(await reviews.mergeBranch(impl, {})).toMatch(/^refused: landing runs this branch's own typecheck/)
    expect(runs).toHaveLength(1)
    expect(calls).toEqual([])
  })

  it('access lowered after HELD: the batch end does not merge the held commit, and says it stays held', async () => {
    const { reviews, impl, calls } = markedSetup()
    lower(impl.id)
    await expect(reviews.landHeld(reg.sessions.get(impl.id)!, { cwd: '/repo', branch: `tc/link-${impl.id}`, target: 'master', push: true, head: 'head0000000' })).rejects.toThrow(
      new RegExp(`not at full access.*tc/link-${impl.id} stays held`)
    )
    expect(calls).toEqual([])
  })

  it('unlinked after the start: the landing under way is refused before its step, and nothing merges', async () => {
    let linked = true
    const { reviews, impl, calls, runs } = markedSetup({
      linked: async () => (linked ? null : 'refused: Site is not linked to Purdue; he links them in the job\'s settings. Nothing was merged.'),
      treeAt: () => void (linked = false)
    })
    const text = await reviews.mergeBranch(impl, {})
    expect(text).toBe("refused: Site is not linked to Purdue; he links them in the job's settings. Nothing was merged.")
    expect(runs).toEqual([])
    expect(calls).toEqual([])
  })

  it("a marked thread's landing that rearm runs again reads its link as a call does: unlinked since, it is refused and nothing merges (the merge with df3d0aa1b)", async () => {
    const { reviews, impl, calls, runs } = markedSetup({ linked: async () => "refused: Site is not linked to Purdue; he links them in the job's settings. Nothing was merged." })
    reg.store.setSetting(`landing:rearm:${impl.id}`, JSON.stringify({ id: 'old', branch: `tc/link-${impl.id}`, at: 'queue' }))
    expect(reviews.rearm()).toBe(1)
    await ticks()
    expect(runs).toEqual([])
    expect(calls).toEqual([])
    expect(reg.reports.at(-1)?.text).toContain('Site is not linked to Purdue')
  })

  it("R21-O2: a kept landing rearm runs again that ends before it rejoins its line (a marked thread unlinked since) gives up its place at once", async () => {
    const queue = new GateQueue()
    const { reviews, impl, calls } = markedSetup({ queue, linked: async () => "refused: Site is not linked to Purdue; he links them in the job's settings. Nothing was merged." })
    const line = await lineOf('/repo')
    reg.store.setSetting(`landing:rearm:${impl.id}`, JSON.stringify({ id: 'old', branch: `tc/link-${impl.id}`, at: 'queue' }))
    reg.store.setSetting(`gate:waiting:${impl.id}`, JSON.stringify({ line, seq: 1 }))
    queue.keepIn(reg.store)
    expect(reviews.rearm()).toBe(1)
    await ticks()
    expect(calls).toEqual([])
    let ran = false
    await Promise.race([queue.run('land newcomer', async () => void (ran = true), undefined, 'newcomer', undefined, undefined, { line }), new Promise((r) => setTimeout(r, 200))])
    expect(ran).toBe(true)
    expect(reg.settings.has(`gate:waiting:${impl.id}`)).toBe(false)
  })

  it('unlinked after HELD: the batch end does not merge the held commit', async () => {
    const { reviews, impl, calls } = markedSetup({ linked: async () => 'refused: Site is not linked to Purdue; he links them in the job\'s settings. Nothing was merged.' })
    await expect(reviews.landHeld(impl, { cwd: '/repo', branch: `tc/link-${impl.id}`, target: 'master', push: true, head: 'head0000000' })).rejects.toThrow(/Site is not linked to Purdue/)
    expect(calls).toEqual([])
  })

  it('Merge anyway on a marked thread unlinked while it waited its turn: the link is read when the turn comes, and nothing merges (R4-S3)', async () => {
    reg.setReview(ON)
    let unlinked: string | null = null
    const { reviews, impl, calls } = markedSetup({ linked: async () => unlinked })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [finding()] })
    expect(await pending).toMatch(/^HELD/)
    const runId = reg.notices(impl.id).find((n) => n.review)!.review!.runId
    // He unlinks while the press waits behind another landing.
    const queue = (reviews as unknown as { queue: GateQueue }).queue
    let free!: () => void
    void queue.run('another landing', () => new Promise<void>((r) => (free = r)), undefined, undefined, undefined, undefined, { line: await lineOf('/repo') })
    const pressed = reviews.override(impl.id, runId)
    await tick()
    unlinked = "refused: Site is not linked to Purdue; he links them in the job's settings. Nothing was merged."
    free()
    await expect(pressed).rejects.toThrow(/Site is not linked to Purdue; he links them in the job's settings\. Merge anyway passes the review, not that; nothing was merged\./)
    expect(calls).toEqual([])
  })

  it('Merge anyway on a marked thread whose access was lowered at the move: nothing merges (R4-S3)', async () => {
    reg.setReview(ON)
    let sid = ''
    let reads = 0
    const { reviews, impl, calls } = markedSetup({
      linked: async () => {
        // The link read at the move: his access is lowered meanwhile.
        if (++reads === 4) lower(sid)
        return null
      }
    })
    sid = impl.id
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [finding()] })
    expect(await pending).toMatch(/^HELD/)
    reads = 0
    const runId = reg.notices(impl.id).find((n) => n.review)!.review!.runId
    await expect(reviews.override(impl.id, runId)).rejects.toThrow(/Merge anyway passes the review, not that; nothing was merged/)
    expect(calls).toEqual([])
  })

  it('Merge anyway on a marked thread unlinked between the move and the push: the words say the target here holds it, not pushed (R5-O4)', async () => {
    reg.setReview(ON)
    let reads = 0
    let pushAt = 0
    const { reviews, impl, calls } = markedSetup({
      linked: async () => (pushAt && ++reads === pushAt ? "refused: Site is not linked to Purdue; he links them in the job's settings. Nothing was merged." : null)
    })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [finding()] })
    expect(await pending).toMatch(/^HELD/)
    const runId = reg.notices(impl.id).find((n) => n.review)!.review!.runId
    // The press reads the link at its turn, after the tree, after the rebase, at the move, and before the push:
    // unlinked at the last.
    pushAt = 5
    const err = await reviews.override(impl.id, runId).catch((e: unknown) => e)
    expect(calls).toEqual([`merge tc/link-${impl.id}->master@/repo push`])
    expect(String((err as Error).message)).toContain('Merge anyway passes the review, not that; master here holds')
    expect(String((err as Error).message)).not.toContain('nothing was merged')
  })

  it('a workspace never linked to its job: the call is refused before anything runs', async () => {
    const asked: SessionMeta[] = []
    const { reviews, impl, calls, runs } = markedSetup({
      linked: async (s) => {
        asked.push(s)
        return 'refused: Other is not linked to Purdue; he links them in the job\'s settings. Nothing was merged.'
      }
    })
    expect(await reviews.mergeBranch(impl, {})).toMatch(/^refused: Other is not linked to Purdue/)
    expect(asked.map((s) => s.id)).toEqual([impl.id])
    expect(runs).toEqual([])
    expect(calls).toEqual([])
    // A thread that is not marked never reads a link.
    const plain = reg.add({ cwd: '/wt', status: 'running' })
    await reviews.mergeBranch(plain, { branch: 'feature' })
    expect(asked.map((s) => s.id)).toEqual([impl.id])
  })
})

describe("Stop while another host's batch is asked whether to hold", () => {
  it('the hold hook gets the cancel; nothing held after it cancels the landing, and a hold that stands is told at the next turn', async () => {
    for (const stands of [false, true]) {
      reg = fakeRegistry()
      const { git, calls } = fakeGit()
      const signals: (AbortSignal | undefined)[] = []
      const stop = new AbortController()
      const reviews = new MergeReviews({
        registry: reg.registry,
        store: reg.store,
        git,
        runGate: green,
        queue: new GateQueue(),
        hold: async (_s, _l, signal) => {
          signals.push(signal)
          // His Stop lands while that host is asked.
          stop.abort()
          reg.settle(impl.id, 'idle')
          return stands ? 'HELD: the batch lands all at once. The Stop came while the master\'s host was being asked, and it still holds the branch.' : null
        }
      })
      const impl = reg.add({ cwd: '/wt', status: 'running', masterId: 'm' })
      const text = await reviews.mergeBranch(impl, {}, stop.signal)
      expect(signals).toHaveLength(1)
      expect(signals[0]?.aborted).toBe(true)
      expect(calls).toEqual([])
      if (!stands) expect(text).toMatch(/^CANCELLED before the merge/)
      else {
        await ticks()
        expect(reg.whispers.at(-1)?.text).toContain('HELD: the batch lands all at once. The Stop came')
      }
    }
  })
})

describe("a batch's gate in the app's own checkout (R3-S9)", () => {
  it('gateTree points a checkout of its own at the commit, its modules from the project checkout, and answers its path', async () => {
    const { git } = fakeGit()
    const made: { cwd: string; dir: string; sha: string; from?: string | null }[] = []
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git: { ...git, treeAt: async (cwd, dir, sha, from) => void made.push({ cwd, dir, sha, from }) } })
    expect(await reviews.gateTree('/repo', 'abc123')).toBe('/trees/repo/batch-gate')
    expect(made).toEqual([{ cwd: '/repo', dir: '/trees/repo/batch-gate', sha: 'abc123', from: '/repo' }])
  })
})

describe('the app closing under a landing (dispose)', () => {
  it("Merge anyway waiting its turn is the thread's landing, which a batch's end waits for, until it ends (R5-O5)", async () => {
    reg.setReview(ON)
    const { git, calls } = fakeGit()
    const queue = new GateQueue()
    const ends: (string | null)[] = []
    const reviews: MergeReviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git, queue, onFlightEnd: (s) => ends.push(reviews.landing(s.id)) })
    const impl = reg.add({ cwd: '/wt' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [finding()] })
    await pending
    expect(reviews.landing(impl.id)).toBeNull()
    ends.length = 0
    const runId = reg.notices(impl.id)[0].review!.runId
    let free!: () => void
    void queue.run('a gate and its release', () => new Promise<void>((r) => (free = r)), undefined, undefined, undefined, undefined, { line: await lineOf('/repo') })
    const pressed = reviews.override(impl.id, runId)
    await tick()
    expect(reviews.landing(impl.id)).toMatch(/Merge anyway/)
    free()
    await pressed
    expect(calls).toHaveLength(1)
    expect(reviews.landing(impl.id)).toBeNull()
    // The batch looks again once it no longer counts as landing.
    expect(ends).toEqual([null])
    reviews.dispose()
  })

  it('Merge anyway waiting in the gate queue when the app closes leaves the line and merges nothing (R2-S10)', async () => {
    reg.setReview(ON)
    const { git, calls } = fakeGit()
    const queue = new GateQueue()
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git, queue })
    const impl = reg.add({ cwd: '/wt' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [finding()] })
    await pending
    const runId = reg.notices(impl.id)[0].review!.runId
    let free!: () => void
    void queue.run('another landing', () => new Promise<void>((r) => (free = r)), undefined, undefined, undefined, undefined, { line: await lineOf('/repo') })
    const pressed = reviews.override(impl.id, runId)
    await tick()
    reviews.dispose()
    await expect(pressed).rejects.toBeInstanceOf(ShuttingDown)
    free()
    await ticks()
    expect(calls).toEqual([])
    expect(queue.busy).toBe(false)
  })

  it('Merge anyway whose turn had begun when the app closed: the close is read again at the move, and nothing moves (R2-S10)', async () => {
    reg.setReview(ON)
    let reviews!: MergeReviews
    let reads = 0
    const { git, calls } = fakeGit({
      // The close comes while the override reads the target, after its turn began (the call's own read came first).
      targetMoved: async () => (++reads > 1 && reviews.dispose(), false)
    })
    reviews = new MergeReviews({ registry: reg.registry, store: reg.store, runGate: green, git, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt' })
    const pending = reviews.mergeBranch(impl, {})
    await tick()
    reviews.reportFindings(reg.reviewer()!, { findings: [finding()] })
    expect(await pending).toMatch(/^HELD/)
    const runId = reg.notices(impl.id)[0].review!.runId
    await expect(reviews.override(impl.id, runId)).rejects.toThrow(/the app is shutting down, so nothing was merged/)
    expect(calls).toEqual([])
  })

  it('a landing not yet merging stops before its next step and writes nothing: no gate row, no report, no line; its owed report stays for the boot', async () => {
    const running = gate()
    const signals: AbortSignal[] = []
    const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
      signals.push(o.signal!)
      await running.closed
      return { ok: true, log: 'ok', ms: 1, exitCode: 0 }
    }
    const { git, calls } = fakeGit()
    const landed: Landed[] = []
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue(), onLanded: (l) => landed.push(l) })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const p = reviews.mergeBranch(impl, {})
    await ticks()
    reg.steer(impl.id, 'later')
    await p
    const rowsBefore = reg.rows(impl.id).length
    reviews.dispose()
    expect(signals[0].aborted).toBe(true)
    running.open()
    await ticks()
    expect(calls).toEqual([])
    expect(landed).toEqual([])
    expect(reg.rows(impl.id)).toHaveLength(rowsBefore)
    expect(reg.reports).toEqual([])
    expect(reg.whispers).toEqual([])
    expect(reg.settings.has(`landing:promised:${impl.id}`)).toBe(true)
    // A call after the close starts nothing.
    expect(await reviews.mergeBranch(impl, {})).toMatch(/^refused: the app is shutting down, so no landing starts now/)
    await expect(reviews.landHeld(impl, { cwd: '/repo', branch: 'feature', target: 'master', push: true, head: 'head0000000' })).rejects.toThrow(/shutting down/)
    expect(calls).toEqual([])
  })

  it('a landing already merging finishes in git, tells nobody and writes no row; its report is owed to the next boot', async () => {
    const pushing = gate()
    const { git, calls } = fakeGit({
      fastForwardMerge: async () => {
        calls.push('merge begins')
        await pushing.closed
        calls.push('merged')
        return { sha: 'head0000000', merged: true, pushed: true }
      }
    })
    const landed: Landed[] = []
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue(), onLanded: (l) => landed.push(l) })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const p = reviews.mergeBranch(impl, {})
    await ticks()
    expect(calls).toEqual(['merge begins'])
    reviews.dispose()
    expect(JSON.parse(reg.settings.get(`landing:promised:${impl.id}`)!)).toMatchObject({ branch: 'feature', target: 'master' })
    const rowsBefore = reg.rows(impl.id).length
    pushing.open()
    await p
    await ticks()
    expect(calls).toEqual(['merge begins', 'merged'])
    expect(landed).toEqual([])
    expect(reg.rows(impl.id)).toHaveLength(rowsBefore)
    expect(reg.reports).toEqual([])
    expect(reg.settings.has(`landing:promised:${impl.id}`)).toBe(true)
  })

  it("the boot's report of a landing a restart cut off is not sent once the app is closing", async () => {
    vi.useFakeTimers()
    const impl = reg.add({ cwd: '/wt', status: 'idle' })
    reg.settings.set(`landing:promised:${impl.id}`, JSON.stringify({ id: 'x', branch: 'feature', target: 'master' }))
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git: fakeGit().git, runGate: green, lostReportDelayMs: 10 })
    reviews.dispose()
    await vi.advanceTimersByTimeAsync(50)
    expect(reg.reports).toEqual([])
    expect(reg.settings.has(`landing:promised:${impl.id}`)).toBe(true)
  })
})

describe("a held branch the batch's end rebased, cut short before its step passed", () => {
  const HELD = 'held0000000'
  const R = 'rebased00000'
  const hold = { cwd: '/repo', branch: 'feature', target: 'master', push: true, head: HELD }
  const moved = (has: Record<string, string[]>) => async (_cwd: string, a: string, b: string) => !(has[a] ?? []).includes(b)

  it('the hold learns the rebased commit as soon as the branch moves to it, before its step runs', async () => {
    const order: string[] = []
    const { git } = fakeGit({
      targetMoved: moved({}),
      rebaseOnto: async () => ({ head: R, base: 'target00000', rebased: true, from: HELD }),
      fastForwardMerge: async (_c: string, _b: string, _t: string, _p: boolean, at?: string) => (order.push(`merge ${at}`), { sha: at!, merged: true, pushed: true })
    })
    const runGate = async (): Promise<GateRunResult> => (order.push('step'), { ok: false, log: 'error TS2322', ms: 1, exitCode: 1 })
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    await expect(
      new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate, queue: new GateQueue() }).landHeld(child, hold, { rebased: (h) => order.push(`rebased ${h}`), checked: (h) => order.push(`checked ${h}`) })
    ).rejects.toThrow('the typecheck failed')
    expect(order).toEqual([`rebased ${R}`, 'step'])
  })

  it('the next pass finds the branch at that commit: it is gated and merged, not refused as moved; a target that moved again is rebased from it', async () => {
    const child = reg.add({ cwd: '/wt', masterId: 'master1' })
    // The target is where the cut-short pass left it: the branch is at the rebased commit, which nothing checked.
    const same = fakeGit({ targetMoved: moved({}), rebaseOnto: async () => ({ head: R, base: 'target00000', rebased: false }) })
    const runs = fakeGate()
    const checked: string[] = []
    expect(await new MergeReviews({ registry: reg.registry, store: reg.store, git: same.git, runGate: runs.runGate, queue: new GateQueue() }).landHeld(child, { ...hold, rebased: R }, { checked: (h) => checked.push(h) })).toMatchObject({ rebased: true })
    expect(same.made.map((m) => m.sha)).toEqual([R])
    expect(runs.runs).toHaveLength(1)
    expect(checked).toEqual([R])
    expect(same.pinned).toEqual([R])
    // Without the hold knowing it, the same branch is the thread's doing and is refused.
    const blind = fakeGit({ targetMoved: moved({}), rebaseOnto: async () => ({ head: R, base: 'target00000', rebased: false }) })
    await expect(new MergeReviews({ registry: reg.registry, store: reg.store, git: blind.git, runGate: green, queue: new GateQueue() }).landHeld(child, hold)).rejects.toThrow('is no longer at held000000')
    // The target moved again: the rebase begins from the rebased commit, and the new one is told and checked.
    const froms: (string | undefined)[] = []
    const again = fakeGit({ targetMoved: moved({}), rebaseOnto: async (_w, _b, _t, own) => (froms.push(own.from), { head: 'second00000', base: 'target11111', rebased: true, from: own.from }) })
    const told: string[] = []
    await new MergeReviews({ registry: reg.registry, store: reg.store, git: again.git, runGate: green, queue: new GateQueue() }).landHeld(child, { ...hold, rebased: R }, { rebased: (h) => told.push(h) })
    expect(froms).toEqual([R])
    expect(told).toEqual(['second00000'])
    expect(again.pinned).toEqual(['second00000'])
  })
})

describe("a landing's report across a restart, by the landing's own id", () => {
  it('a restart after the registry parked the report and before its record was cleared gives the thread one report, not that one and the vaguer one', async () => {
    const { git } = fakeGit()
    reg.setReview(ON)
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const p = reviews.mergeBranch(impl, {})
    await tick()
    reg.steer(impl.id, 'go on')
    await p
    const key = `landing:promised:${impl.id}`
    // The process dies between the registry parking the report and the record being cleared: the store keeps the record.
    const setSetting = reg.store.setSetting
    let record: string | null = null
    reg.store.setSetting = (k: string, v: string | null) => {
      if (k === key && v === null) {
        record = reg.settings.get(k) ?? null
        return true
      }
      return setSetting(k, v)
    }
    reviews.reportFindings(reg.reviewer()!, { findings: [] })
    await ticks()
    reg.store.setSetting = setSetting
    expect(reg.reports).toHaveLength(1)
    expect(reg.settings.get(key)).toBe(record)
    // The boot gives the report on record, by the same landing's id: the registry keeps one.
    new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, lostReportDelayMs: 0 })
    await ticks()
    expect(reg.reports).toHaveLength(1)
    expect(reg.reports[0].text).toContain('this is its whole outcome. LANDED.')
    expect(reg.reports[0].text).not.toContain('The app restarted')
    expect(reg.settings.has(key)).toBe(false)
  })

  it("a stopped landing's line is on record until it is placed, and a thread at rest gets it on disk for its next turn, never as a wake", async () => {
    vi.useFakeTimers()
    const pushing = gate()
    const { git } = fakeGit({
      fastForwardMerge: async () => {
        await pushing.closed
        return { sha: 'head0000000', merged: true, pushed: true }
      }
    })
    const reviews = new MergeReviews({ registry: reg.registry, store: reg.store, git, runGate: green, queue: new GateQueue() })
    const impl = reg.add({ cwd: '/wt', status: 'running' })
    const stop = new AbortController()
    const p = reviews.mergeBranch(impl, {}, stop.signal)
    await vi.advanceTimersByTimeAsync(20)
    stop.abort()
    pushing.open()
    await p
    await vi.advanceTimersByTimeAsync(0)
    // The stopped turn has not ended yet: the line waits, on record.
    const key = `landing:promised:${impl.id}`
    expect(JSON.parse(reg.settings.get(key)!).report).toMatchObject({ held: true, text: expect.stringContaining('LANDED. Merged feature into master.') })
    expect(reg.whispers).toEqual([])
    // A restart here: the next boot gives that line as a held report (no wake), and nothing else.
    const booted = fakeRegistry()
    booted.sessions.set(impl.id, { ...impl, status: 'idle' })
    for (const [k, v] of reg.settings) booted.settings.set(k, v)
    new MergeReviews({ registry: booted.registry, store: booted.store, git, runGate: green, lostReportDelayMs: 0 })
    await vi.advanceTimersByTimeAsync(10)
    expect(booted.reports).toEqual([])
    expect(booted.whispers).toEqual([expect.objectContaining({ id: impl.id, held: true, text: expect.stringContaining('LANDED. Merged feature into master.') })])
    expect(booted.settings.has(key)).toBe(false)
    // Without the restart: the turn ends, the thread is at rest, and the line is parked for its next turn.
    reg.settle(impl.id, 'idle')
    await vi.advanceTimersByTimeAsync(10)
    expect(reg.reports).toEqual([])
    expect(reg.whispers).toEqual([expect.objectContaining({ id: impl.id, held: true })])
    expect(reg.settings.has(key)).toBe(false)
  })
})

describe('landings that wait share one check', () => {
  /**
   * One repo, several threads, each on its own branch in its own worktree (`/wt-<key>`). A commit's name says what it
   * holds: `a+T0` is branch a on the target's first head, `b+a+T0` is b rebased onto that. The target moves to
   * whatever merges. `clash`: a branch conflicts when rebased onto a commit that holds any of the named parts.
   * `red`: the step fails on a commit that holds any of these branches.
   */
  function stackRepo(opts: { clash?: Record<string, string[]>; red?: string[]; redGuards?: string[]; branches?: Record<string, string>; git?: Partial<NonNullable<MergeReviewDeps['git']>>; deps?: Partial<MergeReviewDeps> } = {}) {
    const target = { head: 'T0' }
    const heads = new Map<string, string>()
    const calls: string[] = []
    const gates: string[] = []
    /** the commits the repo's guards ran on (`declaresGuards` is given only with `redGuards`) */
    const guardRuns: string[] = []
    const landed: Landed[] = []
    const keyOf = (branch: string): string => Object.entries(opts.branches ?? {}).find(([, b]) => b === branch)?.[0] ?? branch
    const branchOfKey = (key: string): string => opts.branches?.[key] ?? key
    const headOf = (branch: string): string => heads.get(keyOf(branch)) ?? `${keyOf(branch)}+T0`
    const clashes = (key: string, onto: string): string[] | null => {
      const hit = (opts.clash?.[key] ?? []).filter((part) => onto.split('+').includes(part))
      return hit.length ? hit.map((part) => `${part}.ts`) : null
    }
    const conflict = (key: string, files: string[]): MergeRefusal => {
      const refusal = new MergeRefusal(`rebasing ${branchOfKey(key)} onto master (${target.head}) hit conflicts in ${files.join(', ')}; the branch is as it was. Rebase it by hand, resolve them, and merge again.`)
      refusal.conflicts = files
      return refusal
    }
    const rebased = (from: string, onto: string): { head: string; base: string; rebased: boolean } => {
      const key = from.split('+')[0]
      if (from.slice(key.length + 1) === onto) return { head: from, base: onto, rebased: false }
      const files = clashes(key, onto)
      if (files) throw conflict(key, files)
      return { head: `${key}+${onto}`, base: onto, rebased: true }
    }
    const fake = fakeGit({
      branchOf: async (cwd: string) => (cwd === '/repo' ? 'master' : branchOfKey(cwd.replace('/wt-', ''))),
      worktreeOf: async (_cwd: string, branch: string) => `/wt-${keyOf(branch)}`,
      buildMergeBundle: async (_cwd: string, branch: string) => ({ ...fakeGit().bundle, branch, head: headOf(branch), base: 'T0', commits: `abc123 ${branch}: its change\n` }),
      targetMoved: async (_cwd: string, branch: string) => !headOf(branch).endsWith(`+${target.head}`),
      headOf: async (_cwd: string, ref: string) => (ref === 'master' ? target.head : headOf(ref)),
      tryRebase: async (_cwd: string, tree: string, _branch: string, _target: string, from: string, onto?: string) => {
        if (tree.endsWith('/gate')) calls.push(`try ${from} onto ${onto ?? target.head}`)
        return rebased(from, onto ?? target.head)
      },
      rebaseOnto: async (_wt: string, branch: string, _target: string, own: { from?: string }) => {
        const from = own.from ?? headOf(branch)
        const r = rebased(from, target.head)
        if (r.rebased) {
          calls.push(`rebase ${keyOf(branch)}`)
          heads.set(keyOf(branch), r.head)
        }
        return { ...r, from }
      },
      bringAlong: async (_wt: string, branch: string, _target: string, _from: string, head: string) => {
        calls.push(`bring ${keyOf(branch)} to ${head}`)
        heads.set(keyOf(branch), head)
      },
      fastForwardMerge: async (_cwd: string, branch: string, _target: string, push: boolean, at?: string) => {
        const commit = at ?? headOf(branch)
        if (!commit.endsWith(`+${target.head}`)) throw new MergeRefusal(`the fast-forward of master to ${branch} failed: non-fast-forward`)
        calls.push(`merge ${commit}${push ? ' push' : ''}`)
        target.head = commit
        return { sha: commit, merged: true, pushed: push }
      },
      ...(opts.git ?? {})
    })
    /** Each step waits here while a test holds it (`hold.promise`), and says which commit it ran on. */
    const held: { promise: Promise<void> | null } = { promise: null }
    const runGate = async (o: GateRunOptions): Promise<GateRunResult> => {
      const sha = fake.trees.get(o.cwd) ?? ''
      if (o.step === 'guards') guardRuns.push(sha)
      else gates.push(sha)
      const { signal } = o
      await Promise.race([held.promise ?? Promise.resolve(), new Promise<void>((r) => signal?.addEventListener('abort', () => r(), { once: true }))])
      const ok = !sha.split('+').some((part) => ((o.step === 'guards' ? opts.redGuards : opts.red) ?? []).includes(part))
      return { ok, log: ok ? `ok ${sha}` : `error TS2322 in ${sha}`, ms: 3000, exitCode: ok ? 0 : 1 }
    }
    const queue = new GateQueue()
    const make = (q: GateQueue = queue): MergeReviews => new MergeReviews({ registry: reg.registry, store: reg.store, git: fake.git, runGate, queue: q, onLanded: (l) => landed.push(l), declaresGuards: () => !!opts.redGuards, ...(opts.deps ?? {}) })
    const reviews = make()
    const thread = (key: string, over: Partial<SessionMeta> = {}): SessionMeta => reg.add({ cwd: `/wt-${key}`, masterId: 'm', ...over })
    /** Something else holds the repo's line; each thread then calls in order, and each call answers that it waits. */
    const lineUp = async (threads: SessionMeta[], on: MergeReviews = reviews, q: GateQueue = queue) => {
      const ahead = gate()
      const busy = q.run('gate Batch', () => ahead.closed, undefined, undefined, undefined, undefined, { what: 'gate', line: await lineOf('/repo') })
      for (const t of threads) expect(await on.mergeBranch(t, {})).toMatch(/^NOT LANDED YET\. The landing of .* waits its turn/)
      return { open: () => ahead.open(), busy }
    }
    const drained = async (q: GateQueue = queue): Promise<void> => {
      for (let i = 0; i < 400 && q.busy; i++) await tick()
      await ticks()
    }
    const report = (t: SessionMeta): string => reg.reports.filter((r) => r.id === t.id).at(-1)?.text ?? ''
    return { target, heads, calls, gates, guardRuns, landed, fake, held, queue, reviews, make, thread, lineUp, drained, report, runGate }
  }

  it.each([2, 3, 5])('%i waiting land on one check: each rebased onto the one before, the step run once on the top, the target moved once to it, and each answers its own commit', async (n) => {
    const repo = stackRepo()
    const keys = ['a', 'b', 'c', 'd', 'e'].slice(0, n)
    const threads = keys.map((k) => repo.thread(k))
    const line = await repo.lineUp(threads)
    line.open()
    await repo.drained()
    // What each landing's commit is: its branch on those ahead of it, the first on the target.
    const commits = keys.map((_, i) => `${keys.slice(0, i + 1).reverse().join('+')}+T0`)
    const top = commits[n - 1]
    expect(repo.gates).toEqual([top])
    expect(repo.calls.filter((c) => c.startsWith('merge'))).toEqual([`merge ${top} push`])
    expect(repo.target.head).toBe(top)
    // Rebased in the gate's checkout, in line order; the first stands on the target already.
    expect(repo.calls.filter((c) => c.startsWith('try'))).toEqual(keys.map((k, i) => `try ${k}+T0 onto ${i ? commits[i - 1] : 'T0'}`))
    // No branch moved before the merge: each is brought to its own commit after it.
    const merged = repo.calls.findIndex((c) => c.startsWith('merge'))
    expect(repo.calls.slice(merged + 1)).toEqual(keys.slice(1).map((k, i) => `bring ${k} to ${commits[i + 1]}`))
    expect(repo.calls.slice(0, merged).some((c) => c.startsWith('bring') || c.startsWith('rebase'))).toBe(false)
    threads.forEach((t, i) => {
      const text = repo.report(t)
      expect(text).toContain(`LANDED. Merged ${keys[i]} into master`)
      expect(text).toContain(`${keys[i]} is in master as ${commits[i].slice(0, 10)}, pushed to origin: it landed with ${n - 1} other waiting ${n === 2 ? 'landing' : 'landings'} on one shared check`)
      // Its own green gate row and its own review row, as a landing by itself leaves.
      expect(reg.notices(t.id, 'gate').map((g) => g.message)).toEqual([`Typecheck passed on ${keys[i]}`])
      expect(reg.notices(t.id).map((r) => r.review!.merged)).toEqual([true])
      expect(repo.reviews.landing(t.id)).toBeNull()
    })
    // The batch hears each landing once, with its own commit.
    expect(repo.landed.map((l) => `${l.branch}@${l.sha}`).sort()).toEqual(keys.map((k, i) => `${k}@${commits[i]}`).sort())
    expect(repo.queue.busy).toBe(false)
  })

  it('a conflict in the middle: one that conflicts only with a landing ahead of it in the stack is left in line, the others go past it on one check, and its own turn then refuses it with the files', async () => {
    const repo = stackRepo({ clash: { b: ['a'] } })
    const [a, b, c] = ['a', 'b', 'c'].map((k) => repo.thread(k))
    const line = await repo.lineUp([a, b, c])
    line.open()
    await repo.drained()
    expect(repo.gates).toEqual(['c+a+T0'])
    expect(repo.calls.filter((x) => x.startsWith('merge'))).toEqual(['merge c+a+T0 push'])
    expect(repo.report(a)).toContain('LANDED. Merged a into master')
    expect(repo.report(c)).toContain('it landed with 1 other waiting landing on one shared check')
    expect(repo.report(b)).toMatch(/NOT LANDED\. refused: rebasing b onto master \(c\+a\+T0\) hit conflicts in a\.ts; the branch is as it was\./)
    // b's own step never ran, and its branch never moved.
    expect(reg.notices(b.id, 'gate')).toEqual([])
    expect(repo.calls.some((x) => x.includes('bring b') || x === 'rebase b')).toBe(false)
  })

  it('a conflict with the target itself is refused the moment its turn comes, before the shared check runs, and the rest land without it', async () => {
    const repo = stackRepo({ clash: { b: ['T1'] } })
    const [a, b, c] = ['a', 'b', 'c'].map((k) => repo.thread(k))
    const line = await repo.lineUp([a, b, c])
    // The run ahead landed something b conflicts with: the target moved while they waited.
    repo.target.head = 'T1'
    const step = gate()
    repo.held.promise = step.closed
    line.open()
    for (let i = 0; i < 40 && !repo.gates.length; i++) await tick()
    // The check is still running, and b has its answer already.
    expect(repo.gates).toEqual(['c+a+T1'])
    expect(repo.report(b)).toMatch(/NOT LANDED\. refused: rebasing b onto master \(T1\) hit conflicts in T1\.ts/)
    expect(repo.report(a)).toBe('')
    step.open()
    await repo.drained()
    expect(repo.calls.filter((x) => x.startsWith('merge'))).toEqual(['merge c+a+T1 push'])
    expect(repo.report(c)).toContain('LANDED. Merged c into master')
  })

  it('a failing check in the middle: nothing merges and no branch moves, then each lands by itself, so the bad branch alone is held, by its own check and its own row', async () => {
    const repo = stackRepo({ red: ['b'] })
    const [a, b, c] = ['a', 'b', 'c'].map((k) => repo.thread(k))
    const line = await repo.lineUp([a, b, c])
    const step = gate()
    repo.held.promise = step.closed
    line.open()
    for (let i = 0; i < 40 && !repo.gates.length; i++) await tick()
    expect(repo.gates).toEqual(['c+b+a+T0'])
    const alone = gate()
    repo.held.promise = alone.closed
    step.open()
    for (let i = 0; i < 40 && repo.gates.length < 2; i++) await tick()
    // The stack's red run is no landing's verdict: no row, nothing merged, no branch brought anywhere. The first
    // is being checked by itself now, and the two behind it are back in line, in their order.
    expect(repo.calls.filter((x) => !x.startsWith('try'))).toEqual([])
    expect([a, b, c].flatMap((t) => reg.notices(t.id, 'gate'))).toEqual([])
    expect(repo.queue.labels).toEqual(['land a', 'land b', 'land c'])
    expect(repo.queue.aheadOf(c.id)).toBe(2)
    expect(repo.reviews.landing(b.id)).toMatch(/^in the gate queue behind 1 \(land a\)/)
    repo.held.promise = null
    alone.open()
    await repo.drained()
    // One at a time from there: a on the target, b on a (red), c on a.
    expect(repo.gates).toEqual(['c+b+a+T0', 'a+T0', 'b+a+T0', 'c+a+T0'])
    expect(repo.calls.filter((x) => x.startsWith('merge'))).toEqual(['merge a+T0 push', 'merge c+a+T0 push'])
    expect(repo.report(a)).toContain('LANDED. Merged a into master')
    expect(repo.report(a)).toContain('A check shared with 2 other waiting landings failed first, so this branch was then checked by itself.')
    expect(repo.report(b)).toMatch(/NOT LANDED\. HELD: typecheck failed on b/)
    expect(repo.report(c)).toContain('LANDED. Merged c into master')
    expect(reg.notices(a.id, 'gate').map((g) => g.gate!.ok)).toEqual([true])
    expect(reg.notices(b.id, 'gate').map((g) => g.gate!.ok)).toEqual([false])
    expect(reg.notices(c.id, 'gate').map((g) => g.gate!.ok)).toEqual([true])
    expect(repo.target.head).toBe('c+a+T0')
    expect(repo.landed.map((l) => l.branch)).toEqual(['a', 'c'])
  })

  it('a restart mid-stack: nothing merged and no branch moved, each landing is kept with its place, and the next boot lands them all, each told once', async () => {
    const repo = stackRepo()
    repo.queue.keepIn(reg.store)
    const [a, b, c] = ['a', 'b', 'c'].map((k) => repo.thread(k))
    const line = await repo.lineUp([a, b, c])
    repo.held.promise = new Promise<void>(() => {})
    line.open()
    for (let i = 0; i < 40 && !repo.gates.length; i++) await tick()
    expect(repo.gates).toEqual(['c+b+a+T0'])
    // The host stops under the shared check (index.ts: the line is frozen, then the landings are closed).
    repo.queue.freeze()
    repo.reviews.dispose()
    await ticks()
    expect(repo.calls.filter((x) => !x.startsWith('try'))).toEqual([])
    expect(repo.target.head).toBe('T0')
    // Each is a landing to run again, and those the first took along still have their places in line.
    expect([...reg.settings.keys()].filter((k) => k.startsWith('landing:rearm:')).sort()).toEqual([a, b, c].map((t) => `landing:rearm:${t.id}`).sort())
    expect([...reg.settings.keys()].filter((k) => k.startsWith('gate:waiting:')).sort()).toEqual([b, c].map((t) => `gate:waiting:${t.id}`).sort())
    expect(reg.reports).toEqual([])
    // The next boot.
    repo.held.promise = null
    const queue = new GateQueue()
    queue.keepIn(reg.store)
    const reviews = repo.make(queue)
    expect(reviews.landing(b.id)).toMatch(/kept across the restart/)
    expect(reviews.rearm()).toBe(3)
    queue.settle(0)
    await repo.drained(queue)
    expect(repo.target.head.split('+').sort()).toEqual(['T0', 'a', 'b', 'c'])
    expect(repo.calls.filter((x) => x.startsWith('merge'))).toHaveLength(1)
    for (const t of [a, b, c]) {
      expect(reg.reports.filter((r) => r.id === t.id)).toHaveLength(1)
      expect(repo.report(t)).toContain('LANDED. Merged')
    }
    expect([...reg.settings.keys()].filter((k) => k.startsWith('landing:rearm:') || k.startsWith('gate:waiting:') || k.startsWith('landing:promised:'))).toEqual([])
  })

  describe('a marked thread in the stack', () => {
    const marked = (repo: ReturnType<typeof stackRepo>, key: string): SessionMeta => repo.thread(key, { status: 'running', linkFrom: { host: 'h', workspaceId: 'job', by: 'thread' } } as Partial<SessionMeta>)
    /** b is the marked one; its branch is the one its worktree was made on. */
    const withMarked = (opts: Parameters<typeof stackRepo>[0] = {}, linked: (s: SessionMeta) => Promise<string | null> = async () => null) => {
      const branches: Record<string, string> = {}
      const reads: string[] = []
      const repo = stackRepo({ ...opts, branches, deps: { linked: async (s) => (reads.push(s.id), linked(s)), ...(opts.deps ?? {}) } })
      const a = repo.thread('a')
      const b = marked(repo, 'b')
      branches.b = `tc/link-${b.id}`
      const c = repo.thread('c')
      return { repo, a, b, c, reads, name: branches.b }
    }

    it('lands with the others, its link and access read at each point a landing by itself reads them: at the call, when its turn comes, before the step runs, and before the merge', async () => {
      const { repo, a, b, c, reads, name } = withMarked()
      const line = await repo.lineUp([a, b, c])
      const atCall = reads.length
      expect(atCall).toBe(1)
      line.open()
      await repo.drained()
      expect(repo.gates).toEqual(['c+b+a+T0'])
      expect(repo.report(b)).toContain(`LANDED. Merged ${name} into master`)
      expect(repo.report(b)).toContain('it landed with 2 other waiting landings on one shared check')
      // Its turn, the step, the merge: three more reads under the lock.
      expect(reads.length - atCall).toBe(3)
    })

    it('what it may not land is read on its own change, against the landing below it, never on the whole stack', async () => {
      const asked: string[] = []
      const { repo, a, b, c } = withMarked({ git: { changedPaths: async (_cwd, base, head) => (asked.push(`${base}..${head}`), []) } })
      const line = await repo.lineUp([a, b, c])
      asked.length = 0
      line.open()
      await repo.drained()
      expect(asked).toEqual(['a+T0..b+a+T0'])
      expect(repo.report(b)).toContain('LANDED')
    })

    it('a harness file in its change: it is refused after the check, nothing of the stack merges on that check, and the others land without it', async () => {
      let stacked = false
      const { repo, a, b, c, name } = withMarked({ git: { changedPaths: async (_cwd, _base, head) => (head === 'b+a+T0' && (stacked = true) ? ['CLAUDE.md'] : []) } })
      const line = await repo.lineUp([a, b, c])
      line.open()
      await repo.drained()
      expect(stacked).toBe(true)
      expect(repo.report(b)).toMatch(new RegExp(`NOT LANDED\\. refused: .*${name.replace('/', '\\/')}.*CLAUDE\\.md`, 's'))
      // The shared check held b's change, so it lands no one: a by itself, then c.
      expect(repo.calls.filter((x) => x.startsWith('merge'))).toEqual(['merge a+T0 push', 'merge c+a+T0 push'])
      expect(repo.target.head.split('+')).not.toContain('b')
    })

    it('access lowered while the shared check runs: it is his to land, nothing of the stack merges on that check, and the others land without it', async () => {
      const { repo, a, b, c } = withMarked()
      const line = await repo.lineUp([a, b, c])
      const step = gate()
      repo.held.promise = step.closed
      line.open()
      for (let i = 0; i < 40 && !repo.gates.length; i++) await tick()
      reg.sessions.set(b.id, { ...reg.sessions.get(b.id)!, permission: 'ask' as SessionMeta['permission'] })
      repo.held.promise = null
      step.open()
      await repo.drained()
      expect(repo.report(b)).toMatch(/NOT LANDED\. refused: landing runs this branch's own typecheck and git hooks as the app/)
      expect(repo.target.head.split('+').sort()).toEqual(['T0', 'a', 'c'])
      expect(repo.report(a)).toContain('LANDED')
      expect(repo.report(c)).toContain('LANDED')
    })

    it('his commits on the project branch that origin lacks: it pushes none of his, so it is refused when its turn comes and the others go on one check', async () => {
      const { repo, a, b, c } = withMarked({ git: { unpushedOn: async () => 2 } })
      const line = await repo.lineUp([a, b, c])
      line.open()
      await repo.drained()
      expect(repo.report(b)).toMatch(/NOT LANDED\. refused: .*origin/s)
      expect(repo.gates).toEqual(['c+a+T0'])
      expect(repo.calls.filter((x) => x.startsWith('merge'))).toEqual(['merge c+a+T0 push'])
    })
  })

  it('a landing cancelled while the shared check runs answers at once: the check stops, and the rest land without it', async () => {
    const repo = stackRepo()
    const [a, b, c] = ['a', 'b', 'c'].map((k) => repo.thread(k))
    const line = await repo.lineUp([a, b, c])
    repo.held.promise = new Promise<void>(() => {})
    line.open()
    for (let i = 0; i < 40 && !repo.gates.length; i++) await tick()
    expect(repo.reviews.landing(b.id)).toMatch(/^running typecheck/)
    repo.held.promise = null
    expect(await repo.reviews.mergeBranch(b, { cancel: true })).toMatch(/^CANCELLED before the merge: merge_branch was called with cancel while it was running typecheck/)
    await repo.drained()
    // The stopped check landed no one: a went on by itself, and c after it.
    expect(repo.calls.filter((x) => x.startsWith('merge'))).toEqual(['merge a+T0 push', 'merge c+a+T0 push'])
    expect(repo.target.head.split('+')).not.toContain('b')
    expect(reg.reports.filter((r) => r.id === b.id)).toEqual([])
  })

  it('a branch that cannot be brought along has landed all the same: its commit is in the target, and its answer says what to do', async () => {
    const repo = stackRepo({
      git: {
        bringAlong: async (wt: string) => {
          throw new MergeRefusal(`${wt} holds work that is not committed and is in the way of master's new commits (Entry 'x.ts' not uptodate. Cannot merge.). Commit it or move it aside, and merge again. Nothing was merged; b is as it was.`)
        }
      }
    })
    const [a, b] = ['a', 'b'].map((k) => repo.thread(k))
    const line = await repo.lineUp([a, b])
    line.open()
    await repo.drained()
    expect(repo.target.head).toBe('b+a+T0')
    const text = repo.report(b)
    expect(text).toContain('LANDED. Merged b into master')
    expect(text).toContain("b itself was not moved to that commit (/wt-b holds work that is not committed and is in the way of master's new commits (Entry 'x.ts' not uptodate")
    expect(text).toContain('Its work is in master: run git rebase master in its worktree before you go on there.')
    expect(text).not.toContain('Nothing was merged')
    expect(repo.landed.map((l) => l.branch).sort()).toEqual(['a', 'b'])
  })

  it('a target that moves under the stack refuses no one: nothing merged, no row written, each back in line, rebased again at its turn and landed', async () => {
    const repo = stackRepo()
    const [a, b, c] = ['a', 'b', 'c'].map((k) => repo.thread(k))
    const line = await repo.lineUp([a, b, c])
    const step = gate()
    repo.held.promise = step.closed
    line.open()
    for (let i = 0; i < 40 && !repo.gates.length; i++) await tick()
    // A push of his lands on master while the shared check runs: the stack's fast-forward is no longer one.
    repo.target.head = 'T9'
    repo.held.promise = null
    step.open()
    await repo.drained()
    // a by itself, rebased onto his push; then b and c share the next check.
    expect(repo.gates).toEqual(['c+b+a+T0', 'a+T9', 'c+b+a+T9'])
    expect(repo.target.head).toBe('c+b+a+T9')
    for (const t of [a, b, c]) {
      expect(repo.report(t)).toContain('LANDED. Merged')
      // One green row each: none for the check whose stack never merged.
      expect(reg.notices(t.id, 'gate').map((g) => g.gate!.ok)).toEqual([true])
    }
  })

  it("a merge refused with the target where the stack left it (a dirty project checkout) is each one's answer at once: no member goes back in line to pay a check of its own for the same refusal", async () => {
    const repo = stackRepo({
      git: {
        fastForwardMerge: async () => {
          throw new MergeRefusal('the checkout at /repo has uncommitted changes to tracked files; commit or discard them before merging')
        }
      }
    })
    const [a, b, c] = ['a', 'b', 'c'].map((k) => repo.thread(k))
    const line = await repo.lineUp([a, b, c])
    line.open()
    await repo.drained()
    // One check, for all three, and no other.
    expect(repo.gates).toEqual(['c+b+a+T0'])
    expect(repo.report(c)).toMatch(/NOT LANDED\. refused: the checkout at \/repo has uncommitted changes to tracked files; commit or discard them before merging$/m)
    for (const t of [a, b]) expect(repo.report(t)).toMatch(/refused: the checkout at \/repo has uncommitted changes .* waiting landings went as one\.\)/)
    // Nothing went in: no green row.
    for (const t of [a, b, c]) expect(reg.notices(t.id, 'gate')).toEqual([])
    expect(repo.landed).toEqual([])
  })

  it('a merge that went in while its push failed is said for each of them, under neither word, and rows each check that passed', async () => {
    const repo = stackRepo({
      git: {
        fastForwardMerge: async () => {
          const refusal = new MergeRefusal('git push origin master failed: remote hung up')
          refusal.merged = true
          throw refusal
        }
      }
    })
    const [a, b] = ['a', 'b'].map((k) => repo.thread(k))
    const line = await repo.lineUp([a, b])
    line.open()
    await repo.drained()
    expect(repo.report(a)).toMatch(/refused: git push origin master failed: remote hung up \(a was stacked under b and shares that merge: 2 waiting landings went as one\.\)/)
    expect(repo.report(b)).toMatch(/refused: git push origin master failed: remote hung up/)
    for (const t of [a, b]) expect(reg.notices(t.id, 'gate').map((g) => g.gate!.ok)).toEqual([true])
    expect(repo.landed).toEqual([])
    expect(repo.calls.some((x) => x.startsWith('bring'))).toBe(false)
  })

  it("a stack that throws after it took its riders puts each back in line with its line saying so, and the one whose turn it was goes on by itself", async () => {
    let asked = 0
    // The read of whether the top commit declares guards throws, once: past the take, where nothing in the stack catches it.
    const repo = stackRepo({
      deps: {
        declaresGuards: () => {
          if (++asked === 1) throw new Error('package.json could not be read')
          return false
        }
      }
    })
    reg.watchLanding((id) => repo.reviews.landing(id))
    const [a, b, c] = ['a', 'b', 'c'].map((k) => repo.thread(k))
    const line = await repo.lineUp([a, b, c])
    line.open()
    await repo.drained()
    expect(asked).toBeGreaterThan(1)
    // b and c said they waited again before their own turn, never "running typecheck" from a check that never ran.
    for (const t of [b, c]) {
      const said = reg.landings.filter((l) => l.id === t.id).map((l) => l.line)
      const ran = said.indexOf('Landing, running the checks')
      expect(said.slice(ran + 1)).toContain('Landing, behind 1 in the queue')
    }
    for (const t of [a, b, c]) expect(repo.report(t)).toContain('LANDED. Merged')
    // a by itself, then b and c on one check.
    expect(repo.gates).toEqual(['a+T0', 'c+b+a+T0'])
  })

  it("a red guard in a shared check that is red on the target too is no member's fault: the guard runs once more on the target, and each is held in its own words and row, none checked again", async () => {
    // Every commit holds T0, the target's own: its guards are red on master itself.
    const repo = stackRepo({ redGuards: ['T0'] })
    const [a, b, c] = ['a', 'b', 'c'].map((k) => repo.thread(k))
    const line = await repo.lineUp([a, b, c])
    line.open()
    await repo.drained()
    // One shared run, then the same guards on the target (the stack's base): nothing more.
    expect(repo.gates).toEqual(['c+b+a+T0'])
    expect(repo.guardRuns).toEqual(['c+b+a+T0', 'T0'])
    expect(repo.calls.filter((x) => x.startsWith('merge'))).toEqual([])
    for (const [t, k] of [[a, 'a'], [b, 'b'], [c, 'c']] as const) {
      expect(repo.report(t)).toMatch(new RegExp(`NOT LANDED\\. HELD: guards failed on ${k} and on master too`))
      expect(repo.report(t)).toContain('so this is not this branch')
      expect(reg.notices(t.id, 'gate').map((g) => `${g.gate!.step}:${g.gate!.ok}:${g.gate!.branch}`)).toEqual([`gate:false:${k}`])
    }
    expect(repo.target.head).toBe('T0')
  })

  it('a batch that lands all at once still holds: its landing shares no check, is held at its own checked commit, and the landings around it go as before', async () => {
    const holds: string[] = []
    const repo = stackRepo({
      deps: {
        mayHold: (s) => s.masterId === 'all-at-once',
        hold: (s, l) => (s.masterId === 'all-at-once' ? (holds.push(`${l.branch}@${l.head}`), `HELD: the batch lands all at once; the master will merge ${l.branch} when every thread is done.`) : null)
      }
    })
    const a = repo.thread('a')
    const b = repo.thread('b', { masterId: 'all-at-once' })
    const c = repo.thread('c')
    const d = repo.thread('d')
    const line = await repo.lineUp([a, b, c, d])
    line.open()
    await repo.drained()
    // a by itself (the one behind it cannot share), b by itself and held on a's commit, then c and d on one check.
    expect(repo.gates).toEqual(['a+T0', 'b+a+T0', 'd+c+a+T0'])
    expect(holds).toEqual(['b@b+a+T0'])
    expect(repo.report(b)).toMatch(/NOT LANDED\. HELD: the batch lands all at once/)
    expect(repo.target.head).toBe('d+c+a+T0')
  })

  it('with no word on whether a batch holds, a batch thread is taken to be one it may hold: no check is shared', async () => {
    const repo = stackRepo({ deps: { hold: () => null } })
    const [a, b] = ['a', 'b'].map((k) => repo.thread(k))
    const line = await repo.lineUp([a, b])
    line.open()
    await repo.drained()
    expect(repo.gates).toEqual(['a+T0', 'b+a+T0'])
  })

  it("a batch's gate in the line ends the stack: nothing goes past it, and the landings behind it share the next check", async () => {
    const repo = stackRepo()
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((k) => repo.thread(k))
    const ahead = gate()
    void repo.queue.run('gate One', () => ahead.closed, undefined, undefined, undefined, undefined, { what: 'gate', line: await lineOf('/repo') })
    for (const t of [a, b]) await repo.reviews.mergeBranch(t, {})
    const order: string[] = []
    void repo.queue.run('gate Two', async () => void order.push(`gate Two at ${repo.target.head}`), undefined, undefined, undefined, undefined, { what: 'gate', line: await lineOf('/repo') })
    for (const t of [c, d]) await repo.reviews.mergeBranch(t, {})
    ahead.open()
    await repo.drained()
    expect(repo.gates).toEqual(['b+a+T0', 'd+c+b+a+T0'])
    expect(order).toEqual(['gate Two at b+a+T0'])
  })

  it('a stack holds eight landings at most: the ninth and tenth share the next check', async () => {
    const repo = stackRepo()
    const keys = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']
    const line = await repo.lineUp(keys.map((k) => repo.thread(k)))
    line.open()
    await repo.drained()
    expect(STACK_MAX).toBe(8)
    expect(repo.gates.map((sha) => sha.split('+').length - 1)).toEqual([8, 10])
    expect(repo.calls.filter((x) => x.startsWith('merge'))).toHaveLength(2)
  })

  it("the repo's guards run once with the shared typecheck, on the top commit; each landing's own green row says so, and its line said both ran", async () => {
    const repo = stackRepo({ redGuards: [] })
    reg.watchLanding((id) => repo.reviews.landing(id))
    const [a, b, c] = ['a', 'b', 'c'].map((k) => repo.thread(k))
    const line = await repo.lineUp([a, b, c])
    const step = gate()
    repo.held.promise = step.closed
    line.open()
    for (let i = 0; i < 40 && !repo.gates.length; i++) await tick()
    for (const t of [a, b, c]) expect(repo.reviews.landing(t.id)).toMatch(/^running typecheck and the guards/)
    repo.held.promise = null
    step.open()
    await repo.drained()
    expect(repo.gates).toEqual(['c+b+a+T0'])
    expect(repo.guardRuns).toEqual(['c+b+a+T0'])
    for (const t of [a, b, c]) {
      const rows = reg.notices(t.id, 'gate')
      expect(rows.map((g) => g.gate!.ok)).toEqual([true])
      expect(rows[0].gate!.log).toMatch(/\nguards passed in \d+s$/)
      expect(repo.report(t)).toContain('LANDED')
    }
  })

  it('a red guard in a shared check is no landing\'s verdict: no row lands on the one whose turn it was, each lands by itself, and the guard holds only the branch that breaks it', async () => {
    const repo = stackRepo({ redGuards: ['b'] })
    const [a, b, c] = ['a', 'b', 'c'].map((k) => repo.thread(k))
    const line = await repo.lineUp([a, b, c])
    const step = gate()
    repo.held.promise = step.closed
    line.open()
    for (let i = 0; i < 40 && !repo.gates.length; i++) await tick()
    const alone = gate()
    repo.held.promise = alone.closed
    step.open()
    for (let i = 0; i < 40 && repo.gates.length < 2; i++) await tick()
    // The stack's red guard landed nothing anywhere: not on a, whose turn it was, though b broke it.
    expect([a, b, c].flatMap((t) => reg.notices(t.id, 'gate'))).toEqual([])
    repo.held.promise = null
    alone.open()
    await repo.drained()
    // The shared check's red guard ran once more on the target (T0, the stack's base): green there, so it is some
    // member's fault, and each is checked by itself. b's own red guard ran again on its target (a+T0): green there
    // too, so the fault is b's.
    expect(repo.guardRuns).toEqual(['c+b+a+T0', 'T0', 'a+T0', 'b+a+T0', 'a+T0', 'c+a+T0'])
    expect(repo.report(a)).toContain('LANDED. Merged a into master')
    expect(repo.report(b)).toMatch(/NOT LANDED\. HELD: guards failed on b/)
    expect(repo.report(c)).toContain('LANDED. Merged c into master')
    expect(reg.notices(a.id, 'gate').map((g) => g.gate!.ok)).toEqual([true])
    expect(reg.notices(b.id, 'gate').map((g) => `${g.gate!.step}:${g.gate!.ok}`)).toEqual(['typecheck:true', 'gate:false'])
    expect(repo.target.head).toBe('c+a+T0')
  })

  it('one landing waiting behind nothing of its kind lands by itself, exactly as before: its own rebase, its branch moved before its check', async () => {
    const repo = stackRepo()
    const a = repo.thread('a')
    repo.target.head = 'T1'
    expect(await repo.reviews.mergeBranch(a, {})).toMatch(/^Merged a into master.*rebased onto master first/s)
    expect(repo.calls).toEqual(['rebase a', 'merge a+T1 push'])
    expect(repo.gates).toEqual(['a+T1'])
  })
})
