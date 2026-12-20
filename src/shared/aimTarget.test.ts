import { describe, expect, it } from 'vitest'
import { captureOf, type AimDone, type AimMarkLine } from './aim'
import { proposeTargets, sourceKey, type AimContext, type AimThread, fencedComputers } from './aimTarget'

const thread = (sessionId: string, over: Partial<AimThread> = {}): AimThread => ({ environmentId: 'box', sessionId, title: sessionId, workspaceId: 'harbor', projectId: 'p1', master: false, updatedAt: 0, ...over })

const threads: AimThread[] = [
  thread('master', { master: true, updatedAt: 50 }),
  thread('tide', { updatedAt: 90 }),
  thread('ferries', { updatedAt: 80 }),
  thread('late', { updatedAt: 70 }),
  thread('old', { updatedAt: 10 }),
  thread('elsewhere', { workspaceId: 'other', updatedAt: 99 })
]

const context = (over: Partial<AimContext> = {}): AimContext => ({ threads, destination: 'automatic', workspace: { id: 'harbor', name: 'Harbor', environmentId: 'box', projectId: 'p1' }, ...over })
const ids = (c: AimContext): string[] => proposeTargets(c).map((t) => (t.kind === 'thread' ? t.sessionId : t.kind))

describe('proposeTargets', () => {
  it('leads with the open thread, then the master, then three recents, then the two new ones', () => {
    expect(ids(context({ focused: { environmentId: 'box', sessionId: 'late' }, reportTo: { environmentId: 'box', sessionId: 'master' } }))).toEqual(['late', 'master', 'tide', 'ferries', 'old', 'new-thread', 'new-chat'])
  })

  it('leads with his last pick for this source', () => {
    const list = proposeTargets(context({ focused: { environmentId: 'box', sessionId: 'late' }, remembered: { environmentId: 'box', sessionId: 'old' } }))
    expect(list[0]).toMatchObject({ kind: 'thread', sessionId: 'old', why: 'last' })
  })

  it('puts the thread that made the thing ahead of the open one', () => {
    expect(ids(context({ made: { environmentId: 'box', sessionId: 'ferries' }, focused: { environmentId: 'box', sessionId: 'late' } })).slice(0, 2)).toEqual(['ferries', 'late'])
  })

  it("falls to the workspace's most recent master with no thread open and none saved", () => {
    expect(proposeTargets(context())[0]).toMatchObject({ kind: 'thread', sessionId: 'master', why: 'master' })
  })

  it('lists no thread twice and keeps recents to its workspace', () => {
    const list = ids(context({ focused: { environmentId: 'box', sessionId: 'tide' }, reportTo: { environmentId: 'box', sessionId: 'tide' } }))
    expect(list.filter((id) => id === 'tide')).toHaveLength(1)
    expect(list).not.toContain('elsewhere')
  })

  it('is a new chat alone with no thread and no workspace', () => {
    expect(proposeTargets({ threads: [], destination: 'automatic' })).toEqual([{ kind: 'new-chat' }])
  })

  it('skips a remembered or saved thread that is gone', () => {
    expect(ids(context({ remembered: { environmentId: 'box', sessionId: 'archived' }, reportTo: { environmentId: 'mac', sessionId: 'master' } }))[0]).toBe('master')
  })

  it('keeps his setting: a new chat first, or the last chat', () => {
    expect(ids(context({ destination: 'new-chat', focused: { environmentId: 'box', sessionId: 'late' } }))[0]).toBe('new-chat')
    expect(ids(context({ destination: 'last-chat', focused: { environmentId: 'box', sessionId: 'late' } }))[0]).toBe('elsewhere')
  })

  it('answers the same thread of two computers as two', () => {
    const both = [thread('a', { environmentId: 'box', updatedAt: 2 }), thread('a', { environmentId: 'mac', updatedAt: 1 })]
    expect(proposeTargets({ threads: both, destination: 'automatic' }).filter((t) => t.kind === 'thread')).toHaveLength(2)
  })
})

describe('sourceKey', () => {
  const mark = (over: Partial<AimMarkLine> = {}): AimMarkLine => ({ n: 1, kind: 'thing', frame: { x: 0, y: 0, w: 1, h: 1 }, rect: { x: 0, y: 0, w: 1, h: 1 }, what: 'button', source: 'ax', app: 'Safari', bundle: 'com.apple.Safari', ...over })
  const of = (marks: AimMarkLine[], window?: AimDone['window']) => captureOf({ type: 'done', picture: { path: '/p.jpg', width: 1, height: 1, of: 'window' }, crops: [], marks, window, timings: {} }, { id: 'c', at: 0, takenOn: 'm' })

  it("is the page's origin, else the app", () => {
    expect(sourceKey(of([mark({ url: 'http://localhost:5173/ferries?x=1' })]))).toBe('http://localhost:5173')
    expect(sourceKey(of([mark(), mark({ n: 2 })]))).toBe('com.apple.Safari')
    expect(sourceKey(of([], { app: 'TextEdit', bundle: 'com.apple.TextEdit', title: 'Untitled', text: '', thin: true }))).toBe('com.apple.TextEdit')
  })

  it('is nothing for marks across apps', () => {
    expect(sourceKey(of([mark(), mark({ n: 2, app: 'TextEdit', bundle: 'com.apple.TextEdit' })]))).toBeNull()
  })
})

describe('fencedComputers', () => {
  it('names a given, managed or old full-key computer, never his own or the box', () => {
    expect(fencedComputers({ a: { kind: 'giver' }, b: { kind: 'own' }, c: { kind: 'given' }, d: { kind: 'managed', managed: { by: 'school', sector: 'lab' } }, e: { kind: 'admin' } }).sort()).toEqual(['c', 'd', 'e'])
  })
})
