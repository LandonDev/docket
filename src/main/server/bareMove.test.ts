import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentEvent, SessionMeta } from '@shared/events'
import { privateTool, staysOffWorkers } from './bareMove'
import { openDb, Store } from './db'
import { endedJobsNudge, SessionRegistry } from './sessions'
import { MoveExport, type MoveHost } from './sessionMove'

let dir: string
let store: Store
let registry: SessionRegistry
let db: ReturnType<typeof openDb>
const thread = (id: string, over: Partial<SessionMeta> = {}): void => void store.insertSession({
  id, parentId: null, projectId: null, workspaceId: 'repo', threadType: 'implementation', planPath: null, provider: 'claude', model: 'claude-opus-5-5', reasoning: 'high', agentType: 'implementer',
  title: id, cwd: join(dir, 'tree'), status: 'idle', pinned: false, archived: false, fast: false, ultrafast: false, context1m: false, busySince: null, pausedAt: null, frozenActiveElapsed: null,
  threadRules: null, permission: 'auto', nativeId: null, createdAt: 1, updatedAt: 1, ...over
})
const call = (id: string, name: string, input: unknown = {}): void => {
  store.appendEvent(id, { type: 'tool-call', callId: name, name, input } as AgentEvent)
  store.flushEvents()
}
const off = (...ids: string[]): string | null => staysOffWorkers({ db }, ids)
const project = { by: 'thread' as const, host: 'env_box', workspaceId: 'job', projectSector: 'cosmic' }

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-bare-'))
  db = openDb(join(dir, 'app.db'))
  store = new Store(db)
  registry = new SessionRegistry(store)
  store.insertWorkspace({ id: 'repo', name: 'repo', path: join(dir, 'repo'), git: false, createdAt: 1 })
})
afterEach(async () => {
  await registry.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('what stays off a worker', () => {
  it("lets a repo's own tools through, and counts any app tool it does not know as one that read the job", () => {
    for (const name of ['Bash', 'Read', 'mcp__app__post_status', 'mcp__orchestrator__spawn_agent', 'mcp__mac__mac_run', 'mcp__cosmic-admin__servers_list', 'app.repo_list', 'app.files_places', 'mcp__work__files_search', 'mcp__work__repo_open', 'view_image']) expect(privateTool(name)).toBeNull()
    for (const name of ['mcp__app__lifeos__search_mail', 'mcp__work__messages_read', 'app.files_open', 'app.doc_read', 'app.work_search', 'mcp__app__slack__slack_read_channel', 'mcp__app__computer_observe', 'mcp__lifeos__list_tasks', 'mcp__claude_ai_Gmail__search', 'app.a_new_tool']) expect(privateTool(name)).not.toBeNull()
  })

  it('reads the whole tree, and the threads it read', () => {
    thread('root')
    thread('child', { parentId: 'root' })
    thread('other')
    call('root', 'Bash', { command: 'ls' })
    expect(off('root', 'child')).toBeNull()
    call('root', 'mcp__app__app_read_thread', { threadId: 'other' })
    call('other', 'mcp__app__app_read_thread', { threadId: 'root' })
    expect(off('root', 'child')).toBeNull()
    call('other', 'mcp__work__mail_attachment')
    expect(off('root', 'child')).toMatch(/read the thread "other", which used the job's things/)
    call('child', 'app.files_open')
    expect(off('child')).toMatch(/it used files_open.*Start a new thread there/)
    // A picture of a screen is in the log of the thread that took it, and in no thread that read that one.
    thread('looked')
    thread('reader')
    call('looked', 'mcp__app__computer_observe')
    call('reader', 'mcp__app__app_read_thread', { threadId: 'looked' })
    expect(off('looked')).toMatch(/it used computer_observe/)
    expect(off('reader')).toBeNull()
    // Nor does a thread it read bring what that one had from a third.
    call('looked', 'mcp__app__app_read_thread', { threadId: 'other' })
    expect(off('reader')).toBeNull()
    thread('far')
    call('far', 'mcp__app__app_read_thread', { threadId: 'env_x:abc' })
    expect(off('far')).toMatch(/cannot check/)
    thread('job', { scope: 'work' })
    expect(off('job')).toMatch(/a thread of the job itself/)
  })
})

describe('a job thread on its way to a worker', () => {
  const to = (peer: object, gate: object): void => {
    registry.projectMovePeer = () => ({ name: 'worker', allowed: true, relay: false, code: true, ...peer })
    registry.workMove = { refusal: async () => null, codeOnly: async () => true, ...gate } as never
    registry.projectSites = { homeOf: async () => ({ host: 'env_home', workspaceId: 'home-job' }) } as never
  }
  const freeze = (id: string, opts = {}): Promise<string[]> =>
    registry.freezeForMove(id, (ids) => ids.forEach((i) => db.prepare("UPDATE sessions SET moving_to = 'env_w', move_id = 'm' WHERE id = ?").run(i)), opts)

  it("goes by its home's own ids with no sector, and its mark lands so", async () => {
    thread('t', { linkFrom: project })
    to({}, {})
    await freeze('t')
    const bare = registry.leavesBare('t')
    expect(bare).toEqual({ home: { host: 'env_home', workspaceId: 'home-job' } })
    const host = { db, environmentId: 'env_box', dataDir: dir, home: () => dir, workRoot: () => dir, pathMap: () => ({ roots: {}, prefixes: {} }), claudeDir: () => dir, codexDir: () => dir, projectMoves: () => true } as MoveHost
    const { manifest } = await MoveExport.build(host, 't', 'm', 'env_w', null, bare)
    expect(JSON.parse(String(manifest.sessions[0].link_from))).toEqual({ by: 'thread', host: 'env_home', workspaceId: 'home-job' })
    expect(JSON.stringify(manifest)).not.toContain('cosmic')
  })

  it('stays, whole and thawed, when its log holds something of the job, when it is the job\'s own, or its job is withheld', async () => {
    thread('t', { linkFrom: project })
    thread('w', { scope: 'work' })
    thread('p', { linkFrom: { ...project, projectSector: 'purdue' } })
    to({}, {})
    await expect(freeze('t', { staysOff: () => 'it used search_mail' })).rejects.toThrow('stays here: it used search_mail')
    await expect(freeze('w')).rejects.toThrow(/go there only from its repos/)
    await expect(freeze('p')).rejects.toThrow(/stay on their computer/)
    for (const id of ['t', 'w', 'p']) expect(store.movingTo(id)).toBeNull()
    // Not a worker: a project thread goes with its job, as before.
    to({}, { codeOnly: async () => false })
    await freeze('t', { staysOff: () => 'never asked' })
    expect(registry.leavesBare('t')).toBeUndefined()
  })

  it("asks the job's home for its links when this computer kept none, before it says it cannot name the job", async () => {
    thread('t', { linkFrom: { by: 'thread', host: 'env_home', workspaceId: 'home-job' } })
    to({}, { codeOnly: async () => false })
    const asked: string[] = []
    registry.setLinkPull(async (host: string) => (asked.push(host), []))
    await expect(freeze('t')).rejects.toThrow(/cannot name its job/)
    expect(asked).toEqual(['env_home'])
  })

  it('a watching thread goes only where the ask ends its jobs, and is told which when the move fails', async () => {
    thread('t', { status: 'watching' })
    ;(registry as unknown as { watching: Map<string, unknown[]> }).watching.set('t', [{ id: '1', label: 'build', kind: 'shell', startedAt: 1, command: 'gradle build' }])
    const said: string[] = []
    registry.send = (async (_id: string, text: string) => (said.push(text), 'sent')) as never
    to({}, { codeOnly: async () => false })
    await expect(freeze('t')).rejects.toThrow(/is working/)
    to({ code: false }, { codeOnly: async () => false })
    await expect(freeze('t', { endJobs: true })).rejects.toThrow(/is older and could not tell/)
    to({}, { codeOnly: async () => false })
    await freeze('t', { endJobs: true })
    expect(registry.endedJobs('t')).toEqual(['gradle build'])
    expect(store.getSession('t')?.status).toBe('idle')
    store.thawMove(['t'])
    registry.thawed(['t'])
    expect(said).toEqual([endedJobsNudge(['gradle build'], false)])
    expect(registry.endedJobs('t')).toEqual([])
  })
})
