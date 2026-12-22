import { describe, expect, it } from 'vitest'
import type { SessionMeta, SessionRepo } from './events'
import { landsBranch, openedReposOf, opensRepo, reposOpenTo } from './openedRepos'

const repo = (id: string, over: Partial<SessionRepo> = {}): SessionRepo => ({
  linkId: id, workspaceId: id, projectId: null, sector: 'job', base: `/base/${id}`, target: 'main', cwd: `/own/${id}`, mode: 'write', branch: `tc/link-t-${id}`, ...over
})
const thread = (over: Partial<SessionMeta> = {}): Pick<SessionMeta, 'id' | 'parentId' | 'agentType' | 'openedRepo' | 'openedRepos'> => ({ id: 't', parentId: null, agentType: 'implementer', ...over })

describe('the repos a thread opened', () => {
  it('reads the list, or the first checkout of an older row as its private branch', () => {
    const { mode: _mode, branch: _branch, ...first } = repo('a')
    expect(openedReposOf(thread())).toEqual([])
    expect(openedReposOf(thread({ openedRepo: first }))).toEqual([{ ...first, mode: 'write', branch: 'tc/link-t' }])
    expect(openedReposOf(thread({ openedRepo: first, openedRepos: [repo('a'), repo('b')] })).map((r) => r.linkId)).toEqual(['a', 'b'])
  })

  it('opens them to a helper of the thread, at any depth, and never to a reviewer', () => {
    const rows = new Map([
      ['t', thread({ openedRepos: [repo('a')] })],
      ['h', thread({ id: 'h', parentId: 't' })],
      ['deep', thread({ id: 'deep', parentId: 'h', openedRepos: [repo('b')] })],
      ['r', thread({ id: 'r', parentId: 't', agentType: 'reviewer' })]
    ])
    const open = (id: string): string[] => reposOpenTo(rows.get(id)!, (x) => rows.get(x)).map((r) => r.linkId)
    expect(open('h')).toEqual(['a'])
    expect(open('deep')).toEqual(['b', 'a'])
    expect(open('r')).toEqual([])
    rows.set('t', thread({ parentId: 'h', openedRepos: [repo('a')] }))
    expect(open('t')).toEqual(['a'])
  })
})

describe('whether a thread lands a branch (row 19)', () => {
  const build = { threadType: 'implementation', scope: 'work' }
  it('counts a job build once it opened a repo to change', () => {
    expect(landsBranch(build)).toBe(false)
    expect(landsBranch({ ...build, openedRepos: [repo('a', { mode: 'read', branch: null })] })).toBe(false)
    expect(landsBranch({ ...build, openedRepos: [repo('a', { mode: 'read', branch: null }), repo('b')] })).toBe(true)
    expect(landsBranch({ ...build, openedRepo: repo('a') })).toBe(true)
    expect(landsBranch({ threadType: 'implementation' })).toBe(true)
    expect(landsBranch({ ...build, threadType: 'prototype', openedRepos: [repo('a')] })).toBe(false)
  })
  it("takes another host's word for its own thread", () => {
    expect(landsBranch({ ...build, opensRepo: true })).toBe(true)
    expect(opensRepo({ ...build, opensRepo: false, openedRepos: [repo('a')] })).toBe(false)
  })
})
