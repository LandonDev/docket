import { describe, expect, it } from 'vitest'
import type { MadeRow } from '../../../shared/contract-resources-made'
import { cursorOf, newestFirst, pageOf, pageTitle, scopeThreads, type MadeSession } from './today'

const thread = (id: string, more: Partial<MadeSession> = {}): MadeSession => ({
  id,
  parentId: null,
  projectId: 'p1',
  workspaceId: null,
  title: `Thread ${id}`,
  provider: 'claude',
  model: 'claude-fable-5-2',
  reasoning: 'high',
  planPath: null,
  masterId: null,
  isMaster: false,
  ...more
})

/** A master `M1` with two batch threads, a subagent under one, a sub-master `S1` with its own thread, and a stranger. */
function world() {
  const sessions = [
    thread('MASTER0001', { isMaster: true }),
    thread('CHILD00001', { masterId: 'MASTER0001' }),
    thread('CHILD00002', { masterId: 'MASTER0001' }),
    thread('SUBAGENT01', { parentId: 'CHILD00001', projectId: null }),
    thread('SUBMASTER1', { masterId: 'MASTER0001', isMaster: true }),
    thread('SUBCHILD01', { masterId: 'SUBMASTER1' }),
    thread('STRANGER01', { projectId: 'p2' })
  ]
  return { sessions }
}

describe('scopeThreads', () => {
  it("takes a master's batch, a sub-master's batch and every subagent under them", () => {
    const { sessions } = world()
    const ids = [...scopeThreads({ master: 'MASTER0001' }, sessions, () => 'w1').keys()].sort()
    expect(ids).toEqual(['CHILD00001', 'CHILD00002', 'MASTER0001', 'SUBAGENT01', 'SUBCHILD01', 'SUBMASTER1'])
  })

  it("takes a project's threads, and a workspace's through its projects", () => {
    const { sessions } = world()
    expect(scopeThreads({ project: 'p2' }, sessions, () => null).has('STRANGER01')).toBe(true)
    expect(scopeThreads({ project: 'p2' }, sessions, () => null).has('MASTER0001')).toBe(false)
    const ws = scopeThreads({ workspace: 'w2' }, sessions, (p) => (p === 'p2' ? 'w2' : 'w1'))
    expect([...ws.keys()]).toEqual(['STRANGER01'])
  })
})

describe('pageOf', () => {
  const row = (id: string, changedAt: number, kind: MadeRow['kind'] = 'page', title = id): MadeRow => ({
    id,
    kind,
    title,
    by: { sessionId: 's', title: 'Maker', provider: 'claude', model: 'm', reasoning: null },
    house: { masterId: null, projectId: null, workspaceId: null },
    madeAt: changedAt,
    changedAt,
    open: { at: 'looks', sessionId: 's' }
  })
  const rows = [row('e', 50), row('d', 40, 'plan'), row('c', 30), row('b', 30, 'plan', 'Budget'), row('a', 10)].sort(newestFirst)

  it('pages by the last row, with no row twice or lost', () => {
    const first = pageOf(rows, { limit: 2 })
    expect(first.rows.map((r) => r.id)).toEqual(['e', 'd'])
    expect(first.next).toBe(cursorOf(rows[1]!))
    const second = pageOf(rows, { limit: 2, cursor: first.next })
    expect(second.rows.map((r) => r.id)).toEqual(['b', 'c'])
    const third = pageOf(rows, { limit: 2, cursor: second.next })
    expect(third.rows.map((r) => r.id)).toEqual(['a'])
    expect(third.next).toBeUndefined()
  })

  it('counts every kind under the text, and shows the kinds asked', () => {
    const list = pageOf(rows, { kind: ['plan'], text: 'b' })
    expect(list.counts).toEqual({ plan: 1 })
    expect(list.rows.map((r) => r.id)).toEqual(['b'])
    expect(pageOf(rows, { text: 'maker' }).rows).toHaveLength(5)
  })
})

describe('titles', () => {
  it('reads a page title', () => {
    expect(pageTitle('<title>\n  A  &lt;b&gt; page </title>')).toBe('A <b> page')
    expect(pageTitle('<h1>none</h1>')).toBeNull()
  })
})
