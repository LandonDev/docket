import { describe, expect, it } from 'vitest'
import { openDb } from '../db'
import { applyOps, PlanRefused } from '@shared/runPlan'
import { briefSha, RULES_MOVED, RunPlanStore, StaleRev } from './store'

const make = () => {
  let t = 100
  const db = openDb(':memory:')
  return { db, store: new RunPlanStore(db, () => ++t) }
}

const add = (id: string, text = `brief of ${id}`) => ({
  ops: [{ op: 'add' as const, id, thread: { title: id.toUpperCase(), threadType: 'implementation' as const, brief: { sha: briefSha(text), chars: text.length } } }],
  briefs: [{ itemId: id, text }]
})

describe('RunPlanStore', () => {
  it('keeps a plan with a rev that goes up on every write, and logs who wrote it through what', () => {
    const { store } = make()
    expect(store.get('m')).toBeNull()
    const a = add('a')
    const one = store.write('m', { by: 'master', via: 'tool', op: 'proposed 1 thread', briefs: a.briefs }, (p) => applyOps(p, a.ops, 'master', 1).plan)
    expect(one.rev).toBe(1)
    expect(one.masterSaw).toBe(1)
    const two = store.write('m', { by: 'him', via: 'window', op: 'renamed A', edit: true }, (p) => applyOps(p, [{ op: 'set', id: 'a', fields: { title: 'Mine' } }], 'him', 2).plan)
    expect([two.rev, two.hisRev, two.masterSaw]).toEqual([2, 2, 1])
    expect(store.changes('m')).toEqual([
      { seq: 1, rev: 1, at: 101, by: 'master', via: 'tool', op: 'proposed 1 thread' },
      { seq: 2, rev: 2, at: 102, by: 'him', via: 'window', op: 'renamed A' }
    ])
    expect(store.changes('m', 1).map((c) => c.seq)).toEqual([2])
    expect(store.masters()).toEqual(['m'])
    expect([store.has('m'), store.has('other')]).toEqual([true, false])
  })

  it('leaves the rev where it was for the host\'s bookkeeping, and still counts and logs it', () => {
    const { store } = make()
    const heard: [number, number][] = []
    store.onChange((p) => heard.push([p.rev, p.seq]))
    const a = add('a')
    store.write('m', { by: 'master', via: 'tool', op: 'p', briefs: a.briefs }, (p) => applyOps(p, a.ops, 'master', 1).plan)
    const quiet = store.write('m', { by: 'host', via: 'runner', quiet: true, op: 'Starting "A"' }, (p) => ({ ...p, threads: p.threads.map((t) => ({ ...t, starting: { sessionId: 's', host: 'here', at: 1 } })) }))
    expect([quiet.rev, quiet.seq]).toEqual([1, 2])
    // A press that read rev 1 before the host's write still stands.
    expect(store.write('m', { by: 'him', via: 'window', op: 'press', rev: 1 }, (p) => ({ ...p })).rev).toBe(2)
    expect(heard).toEqual([[1, 1], [1, 2], [2, 3]])
    expect(store.changes('m').map((c) => [c.seq, c.rev, c.by])).toEqual([[1, 1, 'master'], [2, 1, 'host'], [3, 2, 'him']])
    expect(store.changes('m', 2).map((c) => c.seq)).toEqual([3])
  })

  it('keeps the digest of what the plan would start, given by its host at every write', () => {
    const { store } = make()
    store.digest = (plan) => `d${plan.threads.length}`
    const a = add('a')
    expect(store.write('m', { by: 'master', via: 'tool', op: 'p', briefs: a.briefs }, (p) => applyOps(p, a.ops, 'master', 1).plan).digest).toBe('d1')
  })

  it('never lets a quiet write swallow a change of the rules: the rev moves first and the log says why', () => {
    const { store } = make()
    let recipe = 'fable'
    store.digest = (plan) => `${recipe}:${plan.threads.length}`
    const a = add('a')
    const read = store.write('m', { by: 'master', via: 'tool', op: 'p', briefs: a.briefs }, (p) => applyOps(p, a.ops, 'master', 1).plan).rev
    recipe = 'opus'
    const quiet = store.write('m', { by: 'host', via: 'runner', quiet: true, op: 'Starting "A"' }, (p) => ({ ...p }))
    expect(quiet.rev).toBe(read + 1)
    expect(quiet.digest).toBe('opus:1')
    expect(store.changes('m').map((c) => [c.rev, c.by, c.via, c.op])).toEqual([
      [read, 'master', 'tool', 'p'],
      [read + 1, 'host', 'rules', RULES_MOVED],
      [read + 1, 'host', 'runner', 'Starting "A"']
    ])
    // A press that named the rev he read is refused; one on the new rev stands. Nothing moved the rev twice.
    expect(() => store.write('m', { by: 'him', via: 'window', op: 'Start all', rev: read }, (p) => ({ ...p }))).toThrow(StaleRev)
    expect(store.sync('m')).toBe(false)
    expect(store.write('m', { by: 'him', via: 'window', op: 'Start all', rev: read + 1 }, (p) => ({ ...p })).rev).toBe(read + 2)
  })

  it('refuses a press on the rev he read when the rules moved since, even with no other write between', () => {
    const { store } = make()
    let recipe = 'fable'
    store.digest = (plan) => `${recipe}:${plan.threads.length}`
    const a = add('a')
    const read = store.write('m', { by: 'master', via: 'tool', op: 'p', briefs: a.briefs }, (p) => applyOps(p, a.ops, 'master', 1).plan).rev
    recipe = 'opus'
    expect(() => store.write('m', { by: 'him', via: 'window', op: 'Start all', rev: read }, (p) => ({ ...p }))).toThrow(/^moved:/)
    // The refusal kept the rules change: the rev moved for good, and the next press on the old rev is refused again.
    expect(store.get('m')!.rev).toBe(read + 1)
    expect(() => store.write('m', { by: 'him', via: 'window', op: 'Start all', rev: read }, (p) => ({ ...p }))).toThrow(/^moved:/)
    expect(store.changes('m').filter((c) => c.via === 'rules')).toHaveLength(1)
  })

  it('remembers nothing for a thread that has no plan', () => {
    const { store } = make()
    expect(store.has('never')).toBe(false)
    for (let i = 0; i < 50; i++) expect(store.get(`thread-${i}`)).toBeNull()
    expect((store as unknown as { cache: Map<string, unknown> }).cache.size).toBe(0)
  })

  it('keeps the brief as the host\'s copy with its sha, and refuses a document that names a brief it does not keep', () => {
    const { store } = make()
    const a = add('a', 'the text')
    store.write('m', { by: 'master', via: 'tool', op: 'p', briefs: a.briefs }, (p) => applyOps(p, a.ops, 'master', 1).plan)
    expect(store.brief('m', 'a')).toEqual({ text: 'the text', sha: briefSha('the text'), by: 'master', at: 101 })
    const b = add('b')
    expect(() => store.write('m', { by: 'master', via: 'tool', op: 'p' }, (p) => applyOps(p, b.ops, 'master', 2).plan)).toThrow(/brief the host does not keep/)
    // A brief whose text is not the one the sha names is refused the same way.
    expect(() => store.write('m', { by: 'master', via: 'tool', op: 'p', briefs: [{ itemId: 'b', text: 'other' }] }, (p) => applyOps(p, b.ops, 'master', 2).plan)).toThrow(/does not keep/)
    expect(store.get('m')!.threads.map((t) => t.id)).toEqual(['a'])
    expect(store.brief('m', 'b')).toBeNull()
  })

  it('refuses a write that read an older rev, and writes nothing', () => {
    const { store } = make()
    const a = add('a')
    store.write('m', { by: 'master', via: 'tool', op: 'p', briefs: a.briefs }, (p) => applyOps(p, a.ops, 'master', 1).plan)
    store.write('m', { by: 'him', via: 'window', op: 'e' }, (p) => applyOps(p, [{ op: 'set', id: 'a', fields: { title: 'X' } }], 'him', 2).plan)
    expect(() => store.write('m', { by: 'master', via: 'tool', op: 'p', rev: 1 }, (p) => p)).toThrow(StaleRev)
    expect(store.get('m')!.rev).toBe(2)
    expect(store.changes('m')).toHaveLength(2)
  })

  it('rolls back a refused change whole: document, briefs and log', () => {
    const { store } = make()
    const a = add('a')
    store.write('m', { by: 'master', via: 'tool', op: 'p', briefs: a.briefs }, (p) => applyOps(p, a.ops, 'master', 1).plan)
    expect(() =>
      store.write('m', { by: 'master', via: 'tool', op: 'bad', briefs: [{ itemId: 'a', text: 'replaced' }] }, (p) => applyOps(p, [{ op: 'drop', id: 'ghost' }], 'master', 2).plan)
    ).toThrow(PlanRefused)
    expect(store.brief('m', 'a')!.text).toBe('brief of a')
    expect(store.changes('m')).toHaveLength(1)
    expect(store.get('m')!.rev).toBe(1)
  })

  it('drops the briefs of threads no longer in the plan, and writes nothing for a change that changes nothing', () => {
    const { store } = make()
    const a = add('a')
    store.write('m', { by: 'master', via: 'tool', op: 'p', briefs: a.briefs }, (p) => applyOps(p, a.ops, 'master', 1).plan)
    store.write('m', { by: 'master', via: 'tool', op: 'drop' }, (p) => applyOps(p, [{ op: 'drop', id: 'a' }], 'master', 2).plan)
    expect(store.brief('m', 'a')).toBeNull()
    const same = store.write('m', { by: 'master', via: 'tool', op: 'nothing' }, (p) => p)
    expect(same.rev).toBe(2)
    expect(store.changes('m')).toHaveLength(2)
  })

  it('survives a reopen of the same database, and tells listeners after the write is on disk', () => {
    const { db, store } = make()
    const heard: number[] = []
    store.onChange((p) => heard.push(p.rev))
    const a = add('a')
    store.write('m', { by: 'master', via: 'tool', op: 'p', briefs: a.briefs }, (p) => applyOps(p, a.ops, 'master', 1).plan)
    expect(heard).toEqual([1])
    const again = new RunPlanStore(db)
    expect(again.get('m')!.threads[0].title).toBe('A')
    expect(again.has('m')).toBe(true)
    again.forget('m')
    expect(again.has('m')).toBe(false)
    expect(new RunPlanStore(db).get('m')).toBeNull()
  })

  it('refuses a brief past its bound', () => {
    const { store } = make()
    expect(() => store.write('m', { by: 'master', via: 'tool', op: 'p', briefs: [{ itemId: 'a', text: 'x'.repeat(24_001) }] }, (p) => p)).toThrow(/at most 24000/)
  })
})
