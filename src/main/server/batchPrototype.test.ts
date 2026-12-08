import { describe, expect, it } from 'vitest'
import type { BatchState } from '@shared/contract-batch'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { Batches, canLand, type BatchesDeps } from './batch'
import { GateQueue } from './gateQueue'
import type { GateRunOptions, GateRunResult } from './gateRun'
import type { Landed } from './mergeReview'

/**
 * A prototype in a master's batch (docs/agents/prototype-threads.md): it
 * never counts toward the land or gate steps, never blocks the batch's end,
 * holds it open only while it works, and Archive done leaves it while it is
 * showing looks he has not picked from.
 */
const meta = (id: string, patch: Partial<SessionMeta> = {}): SessionMeta =>
  ({ id, parentId: null, archived: false, createdAt: 1, status: 'idle', title: `T ${id}`, projectId: 'p1', threadType: 'implementation', masterId: id === 'm' ? undefined : 'm', ...patch }) as SessionMeta

function world(children: SessionMeta[], showing: string[] = [], unfinished: string[] = []) {
  const sessions = new Map<string, SessionMeta>([['m', meta('m', { isMaster: true, threadType: 'chat' })], ...children.map((s) => [s.id, s] as const)])
  const settings = new Map<string, string>()
  const reports: { to: string; status: string; text: string }[] = []
  const rows: Record<string, AgentEvent[]> = {}
  const runs: GateRunOptions[] = []
  const archived: string[] = []
  const shows = new Set(showing)
  /** The calls that opened a thread's live dev servers, where the host names them (its port rows). */
  const previews = new Map<string, Set<string>>()
  /** Idle threads that never finished a turn; `fresh` are the ones no message has reached yet. */
  const turnless = new Set(unfinished)
  const fresh = new Set(unfinished)
  const registry: BatchesDeps['registry'] = {
    batchChildren: (masterId) => [...sessions.values()].filter((s) => !s.archived && !s.parentId && s.masterId === masterId).sort((a, b) => a.createdAt - b.createdAt),
    get: (id) => sessions.get(id) ?? null,
    getProject: () => ({ id: 'p1', workspaceId: 'w1', name: 'p', mode: 'local', branch: 'master', cwd: '/repo', archived: false, createdAt: 1 }),
    append: (id, e) => void (rows[id] ??= []).push(e),
    hasCompletedTurn: (id) => !turnless.has(id),
    hasUserText: (id) => !fresh.has(id),
    lastActivityAt: () => 1000,
    setArchived: async (id, on) => {
      archived.push(id)
      sessions.set(id, { ...sessions.get(id)!, archived: on })
    },
    deliverAgentReport: (to, r) => void reports.push({ to, status: r.status, text: r.text }),
    onMeta: () => () => {},
    onRemoved: () => () => {},
    batch: async (action, ids) => {
      for (const id of ids) {
        if (action === 'archive') archived.push(id)
        sessions.set(id, action === 'archive' ? { ...sessions.get(id)!, archived: true } : { ...sessions.get(id)!, status: 'stopped' })
      }
      return { attempted: [...ids], succeeded: [...ids], failed: [] }
    }
  }
  let now = 1000
  const b = new Batches({
    registry,
    store: { getSetting: (k) => settings.get(k) ?? null, setSetting: (k, v) => void (v === null ? settings.delete(k) : settings.set(k, v)), settingsWithPrefix: (p) => new Map([...settings].filter(([k]) => k.startsWith(p))) },
    runGate: async (o: GateRunOptions): Promise<GateRunResult> => {
      runs.push(o)
      return { ok: true, log: o.step === 'gate' ? '✓ typecheck 12s passed' : 'released v277 (tag release-277, package.json 1.0.277)', ms: 1000, exitCode: 0 }
    },
    queue: new GateQueue(),
    branchOf: async () => 'master',
    revParse: async () => 'c0ffee0000000000000000000000000000000000',
    merge: async (_cwd, branch, target, push) => ({ sha: 'abcdef1234567890', merged: branch !== target, pushed: push }),
    looks: (id) => ({ looks: shows.has(id) ? [{ id: 'l1', round: 1, title: 'Head', note: 'n', url: 'http://localhost:1/a', at: 1 }] : [], picks: [], ...(previews.has(id) ? { previews: previews.get(id) } : {}) }),
    now: () => now
  })
  const landed = (id: string): Landed => ({ session: sessions.get(id)!, branch: `br-${id}`, target: 'master', sha: 'abc', subjects: [`${id}: did it`] })
  const set = (id: string, patch: Partial<SessionMeta>): void => void sessions.set(id, { ...sessions.get(id)!, ...patch })
  return { b, sessions, reports, runs, archived, shows, previews, turnless, fresh, landed, set, tick: (ms: number) => (now += ms) }
}

const steps = (s: BatchState) => Object.fromEntries(s.steps.map((x) => [x.id, [x.status, x.detail]]))
const proto = (patch: Partial<SessionMeta> = {}) => meta('p', { threadType: 'prototype', createdAt: 3, ...patch })

describe('a prototype in a batch', () => {
  it('never lands: the land step counts the threads that can', () => {
    expect(canLand({ threadType: 'prototype' })).toBe(false)
    expect(canLand({ threadType: 'implementation' })).toBe(true)
  })

  it('showing looks, it does not hold the batch open: the gate and the release run on what landed, and the land step leaves it out of its count', async () => {
    const w = world([meta('a', { createdAt: 2 }), proto()], ['p'])
    w.b.landed(w.landed('a'))
    await w.b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(steps(w.b.get('m')).land).toEqual(['passed', '1 of 1 landed'])
    expect(w.b.open('m')).toBe(false)
    expect(w.reports.at(-1)).toMatchObject({ to: 'm', status: 'done' })
  })

  it('never blocks the end: errored, stopped, paused or idle on a failed turn, the batch ends without a press for it', async () => {
    for (const patch of [{ status: 'error' }, { status: 'stopped' }, { status: 'paused' }, { status: 'waiting' }, { status: 'idle', failure: { kind: 'quota', summary: 'out of usage' } }] as Partial<SessionMeta>[]) {
      const w = world([meta('a', { createdAt: 2 }), proto(patch)])
      w.b.landed(w.landed('a'))
      await w.b.review('m')
      expect(w.b.get('m').blocked, JSON.stringify(patch)).toBeNull()
      expect(w.runs.map((r) => r.step), JSON.stringify(patch)).toEqual(['gate', 'release'])
      expect(w.reports.some((r) => r.status === 'blocked')).toBe(false)
    }
    // The same states on an implementation thread do block.
    const w = world([meta('a', { createdAt: 2, status: 'error' })])
    await w.b.review('m')
    expect(w.b.get('m').blocked).toMatchObject({ sessionId: 'a', why: 'errored' })
  })

  it('holds the batch open while it still works, as any working thread does', async () => {
    for (const status of ['queued', 'starting', 'running', 'watching'] as const) {
      const w = world([meta('a', { createdAt: 2 }), proto({ status })])
      w.b.landed(w.landed('a'))
      await w.b.review('m')
      expect(w.runs, status).toEqual([])
      expect(w.b.open('m'), status).toBe(true)
      w.set('p', { status: 'idle' })
      await w.b.review('m')
      expect(w.runs.map((r) => r.step), status).toEqual(['gate', 'release'])
    }
  })

  it('watching its own dev server with looks pinned, it has stopped: the batch ends; a subagent still out holds it', async () => {
    const watching = (agents: string[]): Partial<SessionMeta> => ({ status: 'watching', background: { tasks: [], agents, batch: null, watchingSince: 1 } })
    const w = world([meta('a', { createdAt: 2 }), proto(watching(['sub1']))], ['p'])
    w.b.landed(w.landed('a'))
    await w.b.review('m')
    expect(w.runs).toEqual([])
    expect(w.b.open('m')).toBe(true)
    // Its subagent settles; the thread still watches the server it was told to leave running.
    w.set('p', watching([]))
    await w.b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(w.b.open('m')).toBe(false)
    // Archive done leaves it: it shows looks he has not picked from.
    expect(w.b.get('m').done).toEqual(['a'])
    // It is no live thread of the batch: the master edits again while the preview runs.
    expect(w.b.liveChild('m')).toBeNull()
    w.set('p', watching(['sub1']))
    expect(w.b.liveChild('m')).toMatchObject({ local: { id: 'p' } })
  })

  it('a prototype just created, idle before its first message reaches it, holds the batch open: the end does not run in that gap', async () => {
    const w = world([meta('a', { createdAt: 2 }), proto({ status: 'idle' })], [], ['p'])
    w.b.landed(w.landed('a'))
    await w.b.review('m')
    expect(w.runs).toEqual([])
    expect(w.b.open('m')).toBe(true)
    expect(w.b.get('m').blocked).toBeNull()
    expect(w.reports).toEqual([])
    // Its message arrives and it works, then shows looks: the end runs.
    w.fresh.delete('p')
    w.set('p', { status: 'running' })
    await w.b.review('m')
    expect(w.runs).toEqual([])
    w.set('p', { status: 'idle' })
    await w.b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
  })

  it('a prototype cut before it finished a turn neither blocks nor holds: it worked, it stopped, the end runs', async () => {
    const w = world([meta('a', { createdAt: 2 }), proto({ status: 'idle' })], [], ['p'])
    // Its message reached it; his Stop ended the turn before it completed.
    w.fresh.delete('p')
    w.b.landed(w.landed('a'))
    await w.b.review('m')
    expect(w.b.get('m').blocked).toBeNull()
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(w.reports.some((r) => r.status === 'blocked')).toBe(false)
  })

  it('a batch of one prototype ends with nothing landed and no step run, once the prototype has stopped', async () => {
    const w = world([proto({ status: 'running' })], ['p'])
    await w.b.review('m')
    expect(w.reports).toEqual([])
    w.set('p', { status: 'idle' })
    await w.b.review('m')
    expect(w.runs).toEqual([])
    expect(steps(w.b.get('m'))).toEqual({ land: ['passed', 'nothing landed'], gate: ['skipped', 'nothing landed'], release: ['skipped', 'nothing landed'] })
  })

  it('Archive done and archive-children leave a prototype that is showing looks, and take it once he has picked', async () => {
    const w = world([meta('a', { createdAt: 2 }), proto()], ['p'])
    expect(w.b.get('m').done).toEqual(['a'])
    await w.b.archive('m', 'done')
    expect(w.archived).toEqual(['a'])
    expect(w.sessions.get('p')!.archived).toBe(false)
    // He picked: nothing of his waits in it.
    w.shows.delete('p')
    expect(w.b.get('m').done).toEqual(['p'])
    await w.b.archive('m', 'done')
    expect(w.archived).toEqual(['a', 'p'])

    const end = world([meta('a', { createdAt: 2 }), proto()], ['p'])
    end.b.setRules('m', { then: 'archive-children' })
    end.b.landed(end.landed('a'))
    await end.b.review('m')
    expect(end.archived).toEqual(['a'])
    // Archive all is his word for every thread: the prototype goes too.
    await end.b.archive('m', 'all')
    expect(end.sessions.get('p')!.archived).toBe(true)
  })

  it('Archive done and archive-children leave a prototype asking him a question, paused, failed or idle on a failed turn, and the count leaves it out', async () => {
    const states = [{ status: 'waiting' }, { status: 'paused' }, { status: 'error' }, { status: 'idle', failure: { kind: 'quota', summary: 'out of usage' } }] as Partial<SessionMeta>[]
    for (const patch of states) {
      const w = world([meta('a', { createdAt: 2 }), proto(patch)])
      expect(w.b.get('m').done, JSON.stringify(patch)).toEqual(['a'])
      await w.b.archive('m', 'done')
      expect(w.archived, JSON.stringify(patch)).toEqual(['a'])
      expect(w.sessions.get('p')!.archived).toBe(false)

      const end = world([meta('a', { createdAt: 2 }), proto(patch)])
      end.b.setRules('m', { then: 'archive-children' })
      end.b.landed(end.landed('a'))
      await end.b.review('m')
      // The end ran past it, and left it where he can answer it.
      expect(end.runs.map((r) => r.step), JSON.stringify(patch)).toEqual(['gate', 'release'])
      expect(end.archived, JSON.stringify(patch)).toEqual(['a'])
    }
  })

  it('watching its preview and a build of its own, it still works: only the dev server its own call opened is a preview', async () => {
    const tasks = [
      { id: 't1', label: 'bun run dev', kind: 'shell' as const, startedAt: 1, callId: 'call-dev' },
      { id: 't2', label: 'bun run build', kind: 'shell' as const, startedAt: 2, callId: 'call-build' }
    ]
    const watching = (list: typeof tasks): Partial<SessionMeta> => ({ status: 'watching', background: { tasks: list, agents: [], batch: null, watchingSince: 1 } })
    const w = world([meta('a', { createdAt: 2 }), proto(watching(tasks))], ['p'])
    w.previews.set('p', new Set(['call-dev']))
    w.b.landed(w.landed('a'))
    await w.b.review('m')
    expect(w.runs).toEqual([])
    expect(w.b.open('m')).toBe(true)
    expect(w.b.liveChild('m')).toMatchObject({ local: { id: 'p' } })
    // The build ends; the dev server it was told to leave running is all it watches.
    w.set('p', watching(tasks.slice(0, 1)))
    await w.b.review('m')
    expect(w.runs.map((r) => r.step)).toEqual(['gate', 'release'])
    expect(w.b.liveChild('m')).toBeNull()
  })

  it("after a restart with no port row for its server, what it watches is work: no call is known to be its preview", async () => {
    const dev = { id: 't1', label: 'bun run dev', kind: 'shell' as const, startedAt: 1, callId: 'call-dev' }
    const w = world([meta('a', { createdAt: 2 }), proto({ status: 'watching', background: { tasks: [dev], agents: [], batch: null, watchingSince: 1 } })], ['p'])
    // The host holds its ledger and finds no row naming the call: nothing is verified as its preview.
    w.previews.set('p', new Set())
    w.b.landed(w.landed('a'))
    await w.b.review('m')
    expect(w.runs).toEqual([])
    expect(w.b.open('m')).toBe(true)
    expect(w.b.liveChild('m')).toMatchObject({ local: { id: 'p' } })
  })

  it('the stall report says a prototype is showing looks, not that it never finished a turn', () => {
    const w = world([meta('a', { createdAt: 2, status: 'running' }), proto()], ['p'])
    w.set('m', { status: 'watching' })
    w.b.get('m')
    w.tick(31 * 60_000)
    expect(w.b.checkStalls()).toEqual(['m'])
    expect(w.reports[0].text).toContain('"T p" (p) showing looks (waiting on his pick)')
  })
})
