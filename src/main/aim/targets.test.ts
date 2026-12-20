import { describe, expect, it } from 'vitest'
import type { LaunchMirrorSnapshot } from '@shared/launchMirror'
import { livePicks, offered, PICK_DAYS, PICKS_MAX, targetList, threadsOf, withPick, workspaceOf, type TargetPick } from './targets'

const mirror: LaunchMirrorSnapshot = {
  environments: [{ id: 'box', name: 'The box', routes: [{ url: 'wss://box.example', kind: 'tunnel' }] }],
  hosts: [
    {
      environmentId: 'local',
      cursor: null,
      writtenAt: 0,
      workspaces: [{ id: 'harbor', name: 'Harbor' }],
      projects: [{ id: 'p-mac', workspaceId: 'harbor' }],
      sessions: [{ id: 'chat', title: 'A chat', archived: false, updatedAt: 5, workspaceId: null, projectId: null }]
    },
    {
      environmentId: 'box',
      cursor: null,
      writtenAt: 0,
      workspaces: [{ id: 'harbor', name: 'Harbor' }],
      projects: [{ id: 'p-old', workspaceId: 'harbor', archived: true }, { id: 'p-box', workspaceId: 'harbor' }, { id: 'p-tides', workspaceId: 'harbor' }],
      sessions: [
        { id: 'master', title: 'Harbor master', archived: false, updatedAt: 50, workspaceId: 'harbor', projectId: 'p-box', isMaster: true },
        { id: 'tide', title: 'Tide chart', archived: false, updatedAt: 90, workspaceId: 'harbor', projectId: 'p-tides' },
        { id: 'gone', title: 'Archived', archived: true, updatedAt: 99, workspaceId: 'harbor', projectId: 'p-box' },
        { id: 'helper', title: 'A helper', archived: false, updatedAt: 98, workspaceId: 'harbor', projectId: 'p-box', parentId: 'tide' },
        { id: 'untitled', archived: false, updatedAt: 97 }
      ]
    }
  ]
}

describe('capture targets from the launch mirror', () => {
  it("lists his threads of every computer: no subagent, no archived one, none with no name", () => {
    expect(threadsOf(mirror).map((t) => `${t.environmentId}:${t.sessionId}${t.master ? '*' : ''}`)).toEqual(['local:chat', 'box:master*', 'box:tide'])
  })

  it("finds the workspace in front and a project of it on the thread's own computer", () => {
    const tide = threadsOf(mirror).find((t) => t.sessionId === 'tide')
    expect(workspaceOf(mirror, tide)).toEqual({ id: 'harbor', name: 'Harbor', environmentId: 'box', projectId: 'p-tides' })
    expect(workspaceOf(mirror, threadsOf(mirror)[0])).toBeNull()
  })

  it('leads with the thread in front, then its workspace, and names each computer', () => {
    const list = targetList({ mirror, front: { environmentId: 'box', sessionId: 'tide' }, reportTo: { environmentId: 'box', sessionId: 'master' }, destination: 'automatic', picks: {}, capture: null, thisComputer: 'Studio' })
    expect(list.targets.map((t) => (t.kind === 'thread' ? t.sessionId : t.kind))).toEqual(['tide', 'master', 'new-thread', 'new-chat'])
    expect(list.targets.find((t) => t.kind === 'new-thread')).toMatchObject({ workspace: 'Harbor', projectId: 'p-tides', environmentId: 'box' })
    expect(list.computers).toEqual({ local: 'Studio', box: 'The box' })
    expect(list.threads.map((t) => t.sessionId)).toEqual(['tide', 'master', 'chat'])
  })

  it("takes the window's Report to master over this computer's own", () => {
    const list = targetList({ mirror, front: { environmentId: 'local', sessionId: 'chat', reportTo: { environmentId: 'box', sessionId: 'master' } }, reportTo: null, destination: 'automatic', picks: {}, capture: null, thisComputer: 'Studio' })
    expect(list.targets.map((t) => (t.kind === 'thread' ? t.sessionId : t.kind)).slice(0, 2)).toEqual(['chat', 'master'])
  })

  it('leads with his last pick for the app he marked', () => {
    const capture = { marks: [], window: { app: 'TextEdit', bundle: 'com.apple.TextEdit', title: 'Untitled' } }
    const list = targetList({ mirror, front: { environmentId: 'box', sessionId: 'tide' }, reportTo: null, destination: 'automatic', picks: { 'com.apple.TextEdit': { environmentId: 'local', sessionId: 'chat' } }, capture, thisComputer: 'Studio' })
    expect(list.targets[0]).toMatchObject({ kind: 'thread', sessionId: 'chat', why: 'last' })
  })

  it('keeps the newest picks and replaces one for the same source', () => {
    let picks: Record<string, TargetPick> = {}
    for (let i = 0; i < PICKS_MAX + 5; i += 1) picks = withPick(picks, `app-${i}`, { environmentId: 'box', sessionId: `s${i}`, at: i })
    expect(Object.keys(picks)).toHaveLength(PICKS_MAX)
    expect(picks['app-0']).toBeUndefined()
    picks = withPick(picks, 'app-10', { environmentId: 'box', sessionId: 'new', at: 1 })
    expect(Object.keys(picks)).toHaveLength(PICKS_MAX)
    expect(Object.keys(picks).at(-1)).toBe('app-10')
    expect(picks['app-10']!.sessionId).toBe('new')
  })

  it('forgets a pick past its days, and one from before picks were dated', () => {
    const now = PICK_DAYS * 86_400_000 + 10
    const picks = livePicks({ fresh: { environmentId: 'box', sessionId: 'a', at: now - 1 }, old: { environmentId: 'box', sessionId: 'b', at: 5 }, undated: { environmentId: 'box', sessionId: 'c' }, bad: 'x' }, now)
    expect(Object.keys(picks)).toEqual(['fresh'])
    expect(livePicks(null, now)).toEqual({})
  })

  it("offers no thread of a given or managed computer, and sends only where the list offered", () => {
    const fenced = new Set(['box'])
    const list = targetList({ mirror, front: { environmentId: 'box', sessionId: 'tide' }, reportTo: { environmentId: 'box', sessionId: 'master' }, destination: 'automatic', picks: {}, capture: null, thisComputer: 'Studio', fenced })
    expect(list.threads.map((t) => t.environmentId)).toEqual(['local'])
    expect(list.targets.every((t) => t.kind === 'new-chat' || t.environmentId === 'local')).toBe(true)
    expect(list.environments).toEqual([])
    expect(offered(list, { kind: 'thread', environmentId: 'box', sessionId: 'tide', title: 'Tide chart' })).toBe(false)
    expect(offered(list, { kind: 'thread', environmentId: 'local', sessionId: 'chat', title: 'A chat' })).toBe(true)

    const open = targetList({ mirror, front: { environmentId: 'box', sessionId: 'tide' }, reportTo: null, destination: 'automatic', picks: {}, capture: null, thisComputer: 'Studio' })
    expect(offered(open, { kind: 'thread', environmentId: 'box', sessionId: 'tide', title: 'any title' })).toBe(true)
    expect(offered(open, { kind: 'thread', environmentId: 'box', sessionId: 'not-listed', title: 'x' })).toBe(false)
    expect(offered(open, { kind: 'new-thread', environmentId: 'box', workspaceId: 'harbor', workspace: 'Harbor', projectId: 'p-tides' })).toBe(true)
    expect(offered(open, { kind: 'new-thread', environmentId: 'box', workspaceId: 'harbor', workspace: 'Harbor', projectId: 'p-other' })).toBe(false)
    expect(offered(open, { kind: 'new-chat' })).toBe(true)
    expect(offered(null, { kind: 'new-chat' })).toBe(false)
  })
})
