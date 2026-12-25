import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDb, Store } from './db'
import { jobWorktree } from './orchestration'
import { ensureLinked, rootRow } from './projectLinks'
import { SessionRegistry } from './sessions'

/**
 * The level under a repo is retired with nothing deleted (docs/agents/one-docket.md "A repo is one project"): a new
 * thread's own worktree is a checkout and no project row, and the rows and threads he has stay as they are, byte for
 * byte. A change that removes a row, or files a thread under another one, fails here.
 */
let root: string
let repo: string
let db: ReturnType<typeof openDb>
let registry: SessionRegistry
const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'tc-own-worktree-')))
  // The app's worktrees go under the home folder: never this machine's own.
  vi.stubEnv('HOME', root)
  repo = join(root, 'repo')
  mkdirSync(repo)
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first')
  db = openDb(join(root, 'test.db'))
  registry = new SessionRegistry(new Store(db))
})
afterEach(async () => {
  await registry.close()
  db.close()
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

const rows = () => ({ projects: db.prepare('SELECT * FROM projects ORDER BY id').all(), filed: db.prepare('SELECT id, project_id, workspace_id, cwd FROM sessions ORDER BY id').all() as { id: string }[] })

it('runs a thread in a worktree of its own, makes no row for it, and leaves every row and old thread where it is', async () => {
  const ws = await registry.createWorkspace(repo, 'repo')
  const own = await registry.createProject(ws.id, 'Alpha', 'local')
  const beside = await registry.createProject(ws.id, 'Landings', 'local')
  const tree = await registry.createProject(ws.id, 'Update 41', 'worktree')
  for (const project of [own, beside, tree]) await registry.create({ provider: 'claude', projectId: project.id, threadType: 'chat', title: project.name, cwd: project.cwd })
  const before = rows()

  const made = await registry.create({ provider: 'claude', projectId: own.id, threadType: 'chat', title: 'New', cwd: repo, worktree: { name: 'fix login', branch: 'fix/login' } })
  expect(made.projectId).toBe(own.id)
  expect(made.cwd).toBe(join(root, '.temp-code', 'worktrees', 'fix-login'))
  expect(git('-C', made.cwd, 'branch', '--show-current')).toBe('fix/login')
  // With no branch of his the worktree is named from the thread.
  const named = await registry.create({ provider: 'claude', projectId: own.id, threadType: 'chat', title: 'Two', cwd: repo, worktree: { name: 'tidy up' } })
  expect(git('-C', named.cwd, 'branch', '--show-current')).toBe('tc/tidy-up')

  const after = rows()
  expect(after.projects).toEqual(before.projects)
  expect(after.filed.filter((row) => ![made.id, named.id].includes(row.id))).toEqual(before.filed)
})

it('makes a lost folder again on its branch, and says git\'s words when it could not make one', async () => {
  const ws = await registry.createWorkspace(repo, 'repo')
  const own = await registry.createProject(ws.id, 'Alpha', 'local')
  const made = await registry.create({ provider: 'claude', projectId: own.id, threadType: 'chat', title: 'New', cwd: repo, worktree: { name: 'later', branch: 'later' } }, { eager: false })
  rmSync(made.cwd, { recursive: true, force: true })
  await (registry as unknown as { ensureCwd(meta: typeof made): Promise<void> }).ensureCwd(made)
  expect(existsSync(made.cwd)).toBe(true)
  await expect(registry.create({ provider: 'claude', projectId: own.id, threadType: 'chat', title: 'Bad', cwd: repo, worktree: { name: 'x', branch: 'x', baseRef: 'gone' } }))
    .rejects.toThrow(/^the worktree was not made: .*invalid reference: gone/s)
  expect(registry.list().map((s) => s.title)).toEqual(['New'])
})

it("cuts a job's thread from what he picked, on a branch of its own", async () => {
  git('branch', 'dev')
  const at = async (tag: string, pick?: { branch?: string; baseRef?: string }) => (await jobWorktree(repo, 'main', tag, pick))!
  git('checkout', '-q', 'dev')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'on dev')
  const head = (dir: string) => execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  expect(head(await at('link-a'))).toBe(git('rev-parse', 'main'))
  expect(head(await at('link-b', { branch: 'dev' }))).toBe(git('rev-parse', 'dev'))
  const c = await at('link-c', { branch: 'brand-new', baseRef: 'dev' })
  expect(head(c)).toBe(git('rev-parse', 'dev'))
  expect(git('-C', c, 'branch', '--show-current')).toBe('tc/link-c')
  await expect(at('link-d', { baseRef: 'gone' })).rejects.toThrow('the worktree was not made: invalid reference: gone')
})

it("answers a far start with the repo's own row, making none beside it", async () => {
  const ws = await registry.createWorkspace(repo, 'repo', { linkId: 'wl_repo' })
  const own = await registry.createProject(ws.id, 'Alpha', 'local')
  const before = rows()
  const deps: Parameters<typeof ensureLinked>[0] = {
    listProjects: () => registry.listProjects(), listWorkspaces: () => registry.listWorkspaces(),
    createWorkspace: (path, opts) => registry.createWorkspace(path, undefined, opts),
    createProject: (id, name, mode, opts) => registry.createProject(id, name, mode, opts),
    linkCatalog: (args) => registry.linkCatalog(args), pathMap: () => ({ roots: {}, prefixes: {} }), workRoot: () => root
  }
  const ask = { projectLinkId: 'pl_far', workspaceLinkId: 'wl_repo', name: 'Update 41', branch: 'u41', callerWorkspacePath: '/far/repo', callerProjectCwd: '/far/tree', asRepo: true }
  for (const mode of ['local', 'worktree'] as const) expect((await ensureLinked(deps, { ...ask, mode })).project?.id).toBe(own.id)
  expect(rows()).toEqual(before)
  expect(rootRow(registry.listProjects(), ws)?.id).toBe(own.id)
})
