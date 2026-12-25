import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ProjectMeta, WorkspaceMeta } from '@shared/domain'
import type { SessionMeta } from '@shared/events'
import { setAntigravityHost } from '@shared/antigravity'
import { WORK_HOME } from '@shared/work'
import {
  asksForPlan,
  hostOf,
  planBegins,
  sameJob,
  startedByHim,
  wholeMaster,
  underOwnRules,
  mentionReachOf,
  sameScope,
  stampScope,
  WORK_OFF,
  WORK_ORPHAN,
  WORK_PROVIDERS,
  workAddonScope,
  workFolderName,
  workHomeOf,
  workHomeOfSession,
  workProviderRefusal,
  WorkRefused,
  workScopeOf,
  withinFence,
  type ScopeFacts,
  type StampInput
} from './scope'

/**
 * The scope rule alone, over rows: what makes a thread a Work thread, where
 * a Work thread's children may land, and what a thread with no Work home is
 * left with.
 */

const ws = (id: string, over: Partial<WorkspaceMeta> = {}): WorkspaceMeta => ({ id, name: id, path: `/w/${id}`, git: false, createdAt: 1, ...over }) as WorkspaceMeta
const purdue = ws('purdue', { kind: 'work', sector: 'purdue', linkId: 'link-purdue' })
const cosmic = ws('cosmic', { kind: 'work', sector: 'cosmic' })
const repo = ws('repo', { git: true })
const linked = ws('linked', { git: true, sector: 'cosmic' })
const project = (id: string, workspaceId: string): ProjectMeta => ({ id, name: id, workspaceId, cwd: `/w/${workspaceId}/${id}` }) as ProjectMeta
const projects = [project('p-purdue', 'purdue'), project('p-cosmic', 'cosmic'), project('p-repo', 'repo'), project('p-linked', 'linked')]
const session = (id: string, over: Partial<SessionMeta> = {}): SessionMeta => ({ id, parentId: null, projectId: null, workspaceId: null, threadType: 'chat', ...over }) as SessionMeta
const sessions = [
  session('work-purdue', { scope: 'work', workspaceId: 'purdue' }),
  session('work-purdue-project', { scope: 'work', projectId: 'p-purdue' }),
  session('work-cosmic', { scope: 'work', workspaceId: 'cosmic' }),
  session('work-chat', { scope: 'work' }),
  session('work-chat-2', { scope: 'work' }),
  session('orphan', { scope: 'work', workspaceId: 'repo' }),
  session('gone', { scope: 'work', workspaceId: 'deleted' }),
  session('code', { projectId: 'p-repo' }),
  session('code-chat'),
  session('code-linked', { projectId: 'p-linked' })
]
const facts: ScopeFacts = {
  workspaces: () => [purdue, cosmic, repo, linked],
  project: (id) => projects.find((p) => p.id === id) ?? null,
  session: (id) => sessions.find((s) => s.id === id) ?? null
}
const by = (id: string): SessionMeta => facts.session(id)!
const stamp = (asked: StampInput['asked'], at: { project?: string; workspace?: string } = {}, enabled = true) =>
  stampScope(facts, {
    asked: { threadType: 'chat', ...asked },
    project: at.project ? facts.project(at.project) : null,
    workspace: at.workspace ? (facts.workspaces().find((w) => w.id === at.workspace) ?? null) : null,
    enabled
  })

/** Every type a new thread may take (the window's STARTABLE_THREAD_TYPES). */
const TYPES = ['chat', 'research', 'planning', 'project-plan', 'implementation', 'prototype'] as const

describe('what makes a thread a Work thread', () => {
  it('a code create is not stamped, switch on or off', () => {
    for (const enabled of [true, false]) {
      expect(stamp({}, {}, enabled)).toBeNull()
      expect(stamp({ workspaceId: 'repo' }, { workspace: 'repo' }, enabled)).toBeNull()
      expect(stamp({ parentId: 'code' }, { project: 'p-repo' }, enabled)).toBeNull()
      expect(stamp({ startedBy: 'code-chat', scope: 'code' }, {}, enabled)).toBeNull()
    }
  })

  it('a thread of a Work workspace is one, asked or not, by workspace or by project', () => {
    expect(stamp({ workspaceId: 'purdue' }, { workspace: 'purdue' })).toMatchObject({ scope: 'work', workspace: purdue, from: null })
    expect(stamp({ scope: 'work' }, { project: 'p-purdue' })).toMatchObject({ scope: 'work', workspace: purdue })
    // found by its folder, the create naming no workspace
    expect(stamp({}, { workspace: 'purdue' })).toMatchObject({ scope: 'work', workspace: purdue })
    expect(() => stamp({ workspaceId: 'purdue', scope: 'code' }, { workspace: 'purdue' })).toThrow(/a thread started in it is the job's own/)
  })

  it('a Work Chat is a Work thread with no workspace', () => {
    expect(stamp({ scope: 'work', workspaceId: null })).toMatchObject({ scope: 'work', workspace: null, from: null })
    // a client's cwd that happens to be a code workspace's folder does not put a Work thread in it
    expect(stamp({ scope: 'work' }, { workspace: 'repo' })).toMatchObject({ scope: 'work', workspace: null })
  })

  it('asking for Work inside a code workspace or project is refused', () => {
    expect(() => stamp({ scope: 'work', workspaceId: 'repo' }, { workspace: 'repo' })).toThrow(/is not a job/)
    expect(() => stamp({ scope: 'work' }, { project: 'p-repo' })).toThrow(WorkRefused)
  })

  it('with the switch off nothing of Work is made, by any of the three ways', () => {
    expect(() => stamp({ workspaceId: 'purdue' }, { workspace: 'purdue' }, false)).toThrow(WORK_OFF)
    expect(() => stamp({ scope: 'work', workspaceId: null }, {}, false)).toThrow(WORK_OFF)
    expect(() => stamp({ parentId: 'work-purdue' }, {}, false)).toThrow(WORK_OFF)
  })

  it('a root Work thread is any type a new thread may take; a subagent has no type', () => {
    for (const threadType of TYPES) expect(stamp({ scope: 'work', workspaceId: null, threadType })).toMatchObject({ scope: 'work' })
    for (const threadType of ['orchestration', null] as const) expect(() => stamp({ scope: 'work', workspaceId: null, threadType })).toThrow(/a chat, a research, a planning, a project-plan, an implementation or a prototype thread/)
    // started by a Work thread too: a plan or a build a Work chat starts stays in its workspace
    expect(stamp({ startedBy: 'work-purdue', threadType: 'planning' })).toMatchObject({ scope: 'work', workspace: purdue })
    expect(stamp({ parentId: 'work-chat', threadType: null })).toMatchObject({ scope: 'work' })
  })

  // A window, stale or hostile, may send any type: it picks the thread's instructions, never where the thread stands.
  it('the type picked never moves the stamp: the same scope, workspace, starter and link for every type, on every way in', () => {
    const ways: [StampInput['asked'], { project?: string; workspace?: string }][] = [
      [{ workspaceId: 'purdue' }, { workspace: 'purdue' }],
      [{}, { workspace: 'purdue' }],
      [{ scope: 'work' }, { project: 'p-purdue' }],
      [{ scope: 'work', workspaceId: null }, {}],
      [{ startedBy: 'work-purdue' }, {}],
      [{ startedBy: 'work-chat' }, {}],
      // a code create stays code, and a type is no way into a job from one
      [{ workspaceId: 'repo' }, { workspace: 'repo' }],
      [{}, {}],
      [{ parentId: 'code' }, { project: 'p-repo' }]
    ]
    for (const [asked, at] of ways) {
      const chat = stamp({ ...asked, threadType: 'chat' }, at)
      for (const threadType of TYPES) expect(stamp({ ...asked, threadType }, at), `${JSON.stringify(asked)} as ${threadType}`).toEqual(chat)
    }
  })

  it('no type is a way round a refusal: what a chat is refused, every type is refused in the same words', () => {
    const refused: [StampInput['asked'], { project?: string; workspace?: string }, boolean][] = [
      [{ workspaceId: 'purdue', scope: 'code' }, { workspace: 'purdue' }, true],
      [{ scope: 'work', workspaceId: 'repo' }, { workspace: 'repo' }, true],
      [{ startedBy: 'work-purdue', scope: 'code' }, {}, true],
      [{ startedBy: 'work-purdue', workspaceId: 'cosmic' }, { workspace: 'cosmic' }, true],
      [{ startedBy: 'orphan' }, {}, true],
      [{ workspaceId: 'purdue' }, { workspace: 'purdue' }, false]
    ]
    const words = (run: () => unknown): string => {
      try {
        run()
      } catch (err) {
        return err instanceof WorkRefused ? err.message : `threw ${String(err)}`
      }
      return 'made'
    }
    for (const [asked, at, enabled] of refused) {
      const chat = words(() => stamp({ ...asked, threadType: 'chat' }, at, enabled))
      expect(chat, JSON.stringify(asked)).not.toBe('made')
      for (const threadType of TYPES) expect(words(() => stamp({ ...asked, threadType }, at, enabled)), `${JSON.stringify(asked)} as ${threadType}`).toBe(chat)
    }
  })
})

describe('scope follows the parent', () => {
  it("a thread a Work thread spawns or starts is a Work thread of the parent's workspace", () => {
    expect(stamp({ parentId: 'work-purdue', threadType: null })).toMatchObject({ scope: 'work', workspace: purdue, from: by('work-purdue') })
    expect(stamp({ startedBy: 'work-purdue-project' })).toMatchObject({ scope: 'work', workspace: purdue })
    expect(stamp({ startedBy: 'work-purdue' }, { project: 'p-purdue' })).toMatchObject({ scope: 'work', workspace: purdue })
    expect(stamp({ parentId: 'work-chat', threadType: null })).toMatchObject({ scope: 'work', workspace: null, from: by('work-chat') })
  })

  it('it is refused a code project, a code workspace, another job, and the word "code"', () => {
    // a start into a code workspace its job is not linked to names the missing link (docs/agents/workspace-links.md)
    expect(() => stamp({ startedBy: 'work-purdue' }, { project: 'p-repo' })).toThrow(/^refused: .* is not linked to purdue\. Only he links them: ask him to link .* to purdue in Project settings\.$/)
    expect(() => stamp({ parentId: 'work-purdue', threadType: null }, { project: 'p-repo' })).toThrow(WorkRefused)
    expect(() => stamp({ startedBy: 'work-purdue' }, { project: 'p-cosmic' })).toThrow(/its own workspace \(purdue\)/)
    expect(() => stamp({ startedBy: 'work-purdue', workspaceId: 'repo' }, { workspace: 'repo' })).toThrow(WorkRefused)
    expect(() => stamp({ startedBy: 'work-chat' }, { project: 'p-purdue' })).toThrow(/chats across jobs/)
    expect(() => stamp({ startedBy: 'work-purdue', scope: 'code' })).toThrow(/is a thread of that job/)
  })

  it('a child found by a code folder still lands in the parent, never in that folder', () => {
    // the spawn names the parent's cwd; were it a code workspace's folder, the registry's by-folder guess must not win
    expect(stamp({ parentId: 'work-purdue', threadType: null }, { workspace: 'repo' })).toMatchObject({ workspace: purdue })
  })

  it('a Work thread with no Work home starts nothing', () => {
    expect(() => stamp({ parentId: 'orphan', threadType: null })).toThrow(/no workspace for its job on this host/)
    expect(() => stamp({ startedBy: 'gone' })).toThrow(WorkRefused)
  })
})

describe('a thread\'s scope from its row', () => {
  const here = { host: 'env_box', away: () => true }
  it('is null for a code thread and names workspace, sector, host and Away for a Work thread', () => {
    expect(workScopeOf(facts, by('code'), here)).toBeNull()
    expect(workScopeOf(facts, null, here)).toBeNull()
    expect(workScopeOf(facts, by('work-purdue-project'), here)).toMatchObject({ sessionId: 'work-purdue-project', workspaceId: 'purdue', sector: 'purdue', host: 'env_box', away: true, routineRunId: null })
    expect(workScopeOf(facts, by('work-chat'), here)).toMatchObject({ workspaceId: null, sector: null })
    expect(workScopeOf(facts, session('r', { scope: 'work', routineRunId: 'run-1' }), here)?.routineRunId).toBe('run-1')
  })

  it('a file in Microsoft or Google is shared; what only a pillar knows is not guessed', () => {
    const scope = workScopeOf(facts, by('work-purdue'), here)!
    expect(scope.shared({ at: 'google', account: 'a', fileId: 'f', mime: 'm' })).toBe(true)
    expect(scope.shared({ at: 'microsoft', host: 'h', app: 'excel', name: 'n', ref: { kind: 'url', url: 'https://x' } })).toBe(true)
    expect(scope.shared({ at: 'file', host: 'h', path: '/x' })).toBe(false)
    expect(scope.shared({ at: 'lifeos', table: 'docs', id: '1' })).toBe(false)
  })

  it('a Work thread in a workspace that is not Work keeps its fence and loses its job', () => {
    expect(workHomeOfSession(facts, by('orphan'))).toBe('orphan')
    expect(workHomeOfSession(facts, by('gone'))).toBe('orphan')
    expect(workScopeOf(facts, by('orphan'), here)).toMatchObject({ workspaceId: null, sector: null })
    expect(workAddonScope(facts, by('orphan'))).toBe(WORK_ORPHAN)
  })

  it('the add-on scope key: the workspace, the Work home, and nothing for a code thread', () => {
    expect(workAddonScope(facts, by('work-purdue-project'))).toBe('purdue')
    expect(workAddonScope(facts, by('work-chat'))).toBe(WORK_HOME)
    expect(workAddonScope(facts, by('code'))).toBeNull()
  })
})

describe('the fence between threads', () => {
  it('a Work thread reaches the threads of its own workspace only', () => {
    expect(sameScope(facts, by('work-purdue'), by('work-purdue-project'))).toBe(true)
    expect(sameScope(facts, by('work-chat'), by('work-chat-2'))).toBe(true)
    expect(sameScope(facts, by('work-purdue'), by('work-cosmic'))).toBe(false)
    expect(sameScope(facts, by('work-purdue'), by('work-chat'))).toBe(false)
    expect(sameScope(facts, by('work-purdue'), by('code'))).toBe(false)
    expect(sameScope(facts, by('code'), by('code-chat'))).toBe(true)
    expect(sameScope(facts, by('orphan'), by('orphan'))).toBe(false)
  })

  it('the very same job: two Work threads of one, a Work thread and a repo thread of one, two Work Chats; never two jobs, a job and a chat, or a plain thread', () => {
    const work = by('work-purdue')
    const inRepo = (workspaceId: string, projectSector: string): SessionMeta => ({ ...by('code'), id: `repo-${workspaceId}`, linkFrom: { by: 'thread', host: hostOf(facts), workspaceId, projectSector } }) as SessionMeta
    const [purdue, other] = [inRepo(work.workspaceId!, 'purdue'), inRepo('elsewhere', 'cosmic')]
    for (const [a, b] of [[work, work], [work, purdue], [purdue, purdue], [by('work-chat'), by('work-chat-2')]]) expect(sameJob(facts, a, b)).toBe(true)
    for (const [a, b] of [[work, by('work-cosmic')], [work, other], [purdue, other], [work, by('work-chat')], [purdue, by('work-chat')], [work, by('code')], [by('code'), by('code')], [by('orphan'), by('orphan')]]) {
      expect(sameJob(facts, a, b)).toBe(false)
      expect(sameJob(facts, b, a)).toBe(false)
    }
  })

  it('a code thread reaches every code thread, and a Work thread only across a link', () => {
    expect(withinFence(facts, by('code'), by('code'))).toBe(true)
    expect(withinFence(facts, by('code'), by('work-purdue'))).toBe(false)
    expect(withinFence(facts, by('work-purdue'), by('code'))).toBe(false)
  })
})

describe('whose press a master goes back to', () => {
  const rows = (...list: Partial<SessionMeta>[]) => (id: string) => (list.find((r) => r.id === id) as SessionMeta | undefined) ?? null
  it('a master he started, and one a master of his started; never a helper\'s, a routine\'s, another computer\'s or a line that breaks', () => {
    const get = rows({ id: 'his', isMaster: true }, { id: 'sub', startedBy: 'his' }, { id: 'subsub', startedBy: 'sub' }, { id: 'helper' }, { id: 'of-helper', startedBy: 'helper' }, { id: 'run', routineRunId: 'r' }, { id: 'far', farStarter: 'clean' }, { id: 'lost', startedBy: 'gone' }, { id: 'child', parentId: 'his' }, { id: 'x', isMaster: true, startedBy: 'y' }, { id: 'y', isMaster: true, startedBy: 'x' })
    expect(['his', 'sub'].every((id) => startedByHim(get, id))).toBe(true)
    expect(['subsub', 'of-helper', 'run', 'far', 'lost', 'child', 'x', 'nobody'].some((id) => startedByHim(get, id))).toBe(false)
    expect(wholeMaster(get, { id: 'of-helper' })).toBe(true)
    expect(wholeMaster(get, { id: 'of-helper', scope: 'work' })).toBe(false)
    expect(planBegins(get, () => true, 'his')).toBe('now')
    expect([planBegins(get, () => true, 'sub'), planBegins(get, () => false, 'sub')]).toEqual(['now', 'starter'])
    expect(planBegins(get, () => true, 'of-helper')).toBe('ask')
    // His own press on that very master stands behind it; his word on one above does not.
    const freed = rows({ id: 'helper', threadRules: { standing: { askPlan: false } } }, { id: 'free', startedBy: 'helper', threadRules: { standing: { askPlan: false } } }, { id: 'not', startedBy: 'helper' })
    expect([planBegins(freed, () => true, 'free'), planBegins(freed, () => true, 'not')]).toEqual(['now', 'ask'])
    // Every batch above it has begun, not its starter's alone.
    const line = rows({ id: 'top', isMaster: true }, { id: 'mid', isMaster: true, startedBy: 'top' }, { id: 'low', isMaster: true, startedBy: 'mid' })
    expect(planBegins(line, (id) => id !== 'top', 'low')).toBe('starter')
    expect(planBegins(line, () => true, 'low')).toBe('now')
    // In a job with its own rules (Purdue) a master he started waits for his Start too, until he sets that master to start by itself.
    expect(planBegins(get, () => true, 'his', true)).toBe('ask')
    expect(planBegins(rows({ id: 'his', isMaster: true, threadRules: { standing: { askPlan: false } } }), () => true, 'his', true)).toBe('now')
    const jobs = { ...facts, workspaces: () => [{ id: 'p', name: 'P', kind: 'work', sector: 'purdue' }, { id: 'c', name: 'C', kind: 'work', sector: 'cosmic' }] } as unknown as ScopeFacts
    const of = (over: Partial<SessionMeta>) => underOwnRules(jobs, { id: 'm', workspaceId: null, projectId: null, ...over } as SessionMeta)
    expect([of({ scope: 'work', workspaceId: 'p' }), of({ scope: 'work', workspaceId: 'c' }), of({ workspaceId: 'c' }), of({ linkFrom: { host: 'env_x', workspaceId: 'q', by: 'thread', projectSector: 'purdue' } })]).toEqual([true, false, false, true])
    // A mark with no sector: its row here names it, linked or not; a job of another computer that no link copy names counts as one, until its home says.
    const mark = (host: string, workspaceId: string) => of({ linkFrom: { host, workspaceId, by: 'thread' } })
    const here = hostOf(jobs)
    expect([mark(here, 'p'), mark(here, 'c'), mark('env_x', 'q')]).toEqual([true, false, true])
    // A Work Chat has no job; a Work thread whose workspace is gone here had one nobody can name.
    expect([of({ scope: 'work' }), of({ scope: 'work', workspaceId: 'gone' })]).toEqual([false, true])
  })

  it('his limit on the run plan follows the line of starters, and his nearest word stands', () => {
    const asks = (on: boolean) => ({ threadRules: { standing: { askPlan: on } } })
    const get = rows({ id: 'top', ...asks(true) }, { id: 'mid', startedBy: 'top' }, { id: 'low', startedBy: 'mid' }, { id: 'lifted', startedBy: 'top', ...asks(false) }, { id: 'plain' })
    expect(['top', 'mid', 'low', 'lifted', 'plain'].map((id) => asksForPlan(get, id))).toEqual([true, true, true, false, false])
  })
})

describe('the harnesses offered for Work', () => {
  it('Claude Code, Codex, Muse Code and Antigravity, each fenced at the harness and bound to its own thread on the app side; no other', () => {
    expect([...WORK_PROVIDERS]).toEqual(['claude', 'codex', 'muse', 'antigravity'])
    for (const provider of ['claude', 'codex', 'muse'] as const) expect(workProviderRefusal(provider)).toBeNull()
    for (const provider of ['cursor', 'grok', 'opencode', 'pi', 'omp', 'fx'] as const) expect(workProviderRefusal(provider)).toMatch(/^refused: a job's threads run on Claude, Codex or Muse Code\. .+ is not offered in a job: it cannot yet be kept inside the fence of a job's thread\.$/)
  })
  it('Antigravity only where agy is installed and signed in', () => {
    expect(workProviderRefusal('antigravity')).toBe("refused: a job's threads run on Claude, Codex or Muse Code. Antigravity is not offered in a job: agy is not installed and signed in on this computer.")
    setAntigravityHost({ installed: true, signedIn: true })
    try {
      expect(workProviderRefusal('antigravity')).toBeNull()
      expect(workProviderRefusal('cursor')).toMatch(/^refused: a job's threads run on Claude, Codex, Muse Code or Antigravity\. /)
    } finally {
      setAntigravityHost({ installed: false, signedIn: false })
    }
  })
  it('the bridge sends its own thread and token after whatever a tool was given: no tool argument names another thread', async () => {
    const bridge = (await import(resolve(import.meta.dirname, '..', '..', '..', '..', 'scripts', 'app-mcp-bridge.mjs'))) as {
      callParams: (params: Record<string, unknown>, session: string, token: string) => Record<string, unknown>
      argumentRefusal: (name: string, args: unknown) => string | null
    }
    expect(bridge.callParams({ threadId: 't', sessionId: 'another', appToken: 'another' }, 'mine', 'my-token')).toEqual({ threadId: 't', sessionId: 'mine', appToken: 'my-token' })
    expect(bridge.argumentRefusal('app_start_thread', { threadType: 'chat', sessionId: 'another' })).toMatch(/^refused: app_start_thread has no argument "sessionId"/)
  })
})

describe('names', () => {
  it('a workspace folder name has no separators and is never empty', () => {
    expect(workFolderName('Purdue RecWell')).toBe('Purdue RecWell')
    expect(workFolderName('a/b\\c:d')).toBe('a b c d')
    expect(workFolderName('../..')).toBe('Work')
    expect(workFolderName('   ')).toBe('Work')
    expect(workFolderName('x'.repeat(200))).toHaveLength(80)
  })

  it('a workspace as another host matches it; all null for a Work Chat', () => {
    expect(workHomeOf(purdue)).toEqual({ sector: 'purdue', workspaceLinkId: null, workspaceName: 'purdue', workspacePath: '/w/purdue' })
    expect(workHomeOf(null)).toEqual({ sector: null, workspaceLinkId: null, workspaceName: null, workspacePath: null })
  })
})

describe('the rule is the host\'s own, not a pillar', () => {
  // The registry, the drivers and the app tools load these two files when the host boots, so they may load
  // nothing that can fail the way a pillar can: no pillar, not the registry, not the mount, not the other parts.
  const eager = (file: string): string[] =>
    [...readFileSync(resolve(import.meta.dirname, file), 'utf8').matchAll(/^import (type )?[^\n]*? from '([^']+)'/gm)].filter((m) => !m[1]).map((m) => m[2])
  it('scope.ts and preamble.ts load only node, the shared types, five host files, the link rows and the row read', () => {
    // links/rule.ts is pure, and links/rows.ts (the read of the link rows apart from their writers in store.ts) imports only types and never throws (docs/agents/workspace-links.md).
    expect(eager('scope.ts').sort()).toEqual(['../addons/scope', '../fleet/keptJobs', '../openServers', '../workRoot', './links/rows', './links/rule', './sessionRow', '@shared/antigravity', '@shared/catalog', '@shared/work', '@shared/work/msforms', '@shared/work/providers', 'node:async_hooks', 'node:fs', 'node:path'])
    expect(eager('sessionRow.ts')).toEqual([])
    // His own servers in a job's threads: the host's file, which the drivers load too. It reads his config when asked and loads nothing of Work.
    expect(eager('../openServers.ts').sort()).toEqual(['./refusedSignIns', './userServers', '@shared/userServers', '@shared/work/ids', '@shared/work/oneKind'])
    expect(eager('../refusedSignIns.ts').sort()).toEqual(['node:crypto', 'node:fs', 'node:path'])
    expect(eager('../userServers.ts').sort()).toEqual(['node:fs', 'node:os', 'node:path'])
    expect(eager('links/rule.ts')).toEqual([])
    expect(eager('links/rows.ts')).toEqual([])
    expect(eager('../fleet/keptJobs.ts')).toEqual(['@shared/work/scope'])
    expect(eager('preamble.ts')).toEqual(['./links/rule'])
  })
  it('the app tools reach it through orchestration.ts and load nothing else under work/', () => {
    const apptools = readFileSync(resolve(import.meta.dirname, '..', 'apptools.ts'), 'utf8')
    expect([...apptools.matchAll(/^import (?!type )[^\n]*? from '(\.\/work\/[^']+)'/gm)].map((m) => m[1])).toEqual(['./work/toolInput'])
  })
})

describe("what the composer's @ may offer a thread", () => {
  it('is its Work workspace and that sector, a Work Chat every sector, a linked code thread its sector alone', () => {
    expect(mentionReachOf(facts, by('work-purdue-project'))).toEqual({ work: true, workspaceId: 'purdue', sectors: ['purdue'], sessionId: 'work-purdue-project' })
    expect(mentionReachOf(facts, by('work-chat'))).toEqual({ work: true, workspaceId: null, sectors: 'all', sessionId: 'work-chat' })
    expect(mentionReachOf(facts, by('code-linked'))).toEqual({ work: false, workspaceId: 'linked', sectors: ['cosmic'], sessionId: 'code-linked' })
  })

  it('is nothing for an unlinked code thread, a loose chat or a Work thread with no Work home', () => {
    for (const id of ['code', 'code-chat', 'orphan', 'gone']) expect(mentionReachOf(facts, by(id))).toBeNull()
  })

  it('reads a draft by where it will be made, and its row once it exists', () => {
    expect(mentionReachOf(facts, null, { projectId: 'p-cosmic' })).toMatchObject({ work: true, workspaceId: 'cosmic', sectors: ['cosmic'], sessionId: null })
    expect(mentionReachOf(facts, null, { work: true })).toMatchObject({ work: true, sectors: 'all' })
    expect(mentionReachOf(facts, null, { workspaceId: 'linked' })).toMatchObject({ work: false, sectors: ['cosmic'] })
    expect(mentionReachOf(facts, null, {})).toBeNull()
    expect(mentionReachOf(facts, null, { projectId: 'p-repo', work: true })).toBeNull()
    // A row that exists wins over what a draft claims.
    expect(mentionReachOf(facts, by('code'), { work: true })).toBeNull()
  })
})
