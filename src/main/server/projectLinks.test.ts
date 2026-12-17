import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { EnsureLinkedArgs } from '@shared/projectLinks'
import type { ProjectMeta, ProjectMode, WorkspaceMeta } from '@shared/domain'
import { openDb, Store } from './db'
import { cloneAll, cloneDest, ensureLinked, GIVEN_CLONE_REFUSAL, givenCloneRefusal, NO_GITHUB_SIGN_IN, type EnsureLinkedDeps } from './projectLinks'
import { givenHost } from './devices/hostRules'
import { SessionRegistry } from './sessions'

const MAC_ROOT = '/Users/landon/IdeaProjects'
const BOX_ROOT = '/srv/agents/work'

const ws = (over: Partial<WorkspaceMeta> & { id: string; path: string }): WorkspaceMeta => ({
  name: over.path.split('/').pop()!,
  git: true,
  githubRepo: null,
  createdAt: 1,
  ...over
})
const proj = (over: Partial<ProjectMeta> & { id: string; workspaceId: string; name: string }): ProjectMeta => ({
  mode: 'local',
  branch: 'master',
  cwd: '/srv/agents/work/alpha',
  archived: false,
  createdAt: 1,
  ...over
})

/** An in-memory catalog behind the deps, with what each create was asked. */
function catalog(opts: { workspaces?: WorkspaceMeta[]; projects?: ProjectMeta[]; dirs?: string[]; worktreeFails?: boolean } = {}) {
  const workspaces = [...(opts.workspaces ?? [])]
  const projects = [...(opts.projects ?? [])]
  const calls: string[] = []
  let n = 0
  const deps: EnsureLinkedDeps = {
    listProjects: () => projects.map((p) => ({ ...p })),
    listWorkspaces: () => workspaces.map((w) => ({ ...w })),
    async createWorkspace(path, { linkId }) {
      calls.push(`workspace ${path} ${linkId}`)
      const row = ws({ id: `w${++n}`, path, linkId, createdAt: 100 + n })
      workspaces.push(row)
      return row
    },
    async createProject(workspaceId: string, name: string, mode: ProjectMode, o: { branch?: string; linkId: string }) {
      calls.push(`project ${workspaceId} ${name} ${mode} ${o.branch ?? '-'} ${o.linkId}`)
      if (mode === 'worktree' && opts.worktreeFails) throw new Error('worktree projects need a git workspace')
      const base = workspaces.find((w) => w.id === workspaceId)!.path
      const row = proj({ id: `p${++n}`, workspaceId, name, mode, branch: o.branch ?? 'master', cwd: mode === 'worktree' ? `/home/x/.temp-code/worktrees/${name}` : base, linkId: o.linkId, createdAt: 100 + n })
      projects.push(row)
      return row
    },
    linkCatalog(args) {
      for (const { id, linkId } of args.workspaces) {
        calls.push(`link workspace ${id} ${linkId}`)
        workspaces.find((w) => w.id === id)!.linkId = linkId
      }
      for (const { id, linkId } of args.projects) {
        calls.push(`link project ${id} ${linkId}`)
        projects.find((p) => p.id === id)!.linkId = linkId
      }
    },
    pathMap: () => ({ roots: {}, prefixes: {} }),
    workRoot: () => BOX_ROOT,
    exists: (p) => (opts.dirs ?? []).includes(p)
  }
  return { deps, workspaces, projects, calls }
}

const args = (over: Partial<EnsureLinkedArgs> = {}): EnsureLinkedArgs => ({
  projectLinkId: 'pl_alpha',
  workspaceLinkId: 'wl_alpha',
  name: 'Alpha',
  branch: 'tc/alpha',
  mode: 'local',
  callerWorkspacePath: `${MAC_ROOT}/alpha`,
  callerProjectCwd: `${MAC_ROOT}/alpha`,
  callerWorkRoot: MAC_ROOT,
  ...over
})

describe('ensureLinked: the resolution order', () => {
  it('a project with the link id is the copy, whatever else matches', async () => {
    const { deps, calls } = catalog({
      workspaces: [ws({ id: 'w1', path: '/srv/agents/work/alpha', linkId: 'wl_alpha' })],
      projects: [proj({ id: 'p1', workspaceId: 'w1', name: 'Renamed here', linkId: 'pl_alpha', cwd: '/srv/x' })]
    })
    const r = await ensureLinked(deps, args())
    expect(r).toMatchObject({ cwd: '/srv/x', exists: true, project: { id: 'p1' }, note: null })
    expect(calls).toEqual([])
  })

  it('a workspace by its link id gets the project, created with the caller name, mode and the link id', async () => {
    const { deps, calls } = catalog({ workspaces: [ws({ id: 'w1', path: '/srv/elsewhere/a', linkId: 'wl_alpha' })] })
    const r = await ensureLinked(deps, args())
    expect(r).toMatchObject({ cwd: '/srv/elsewhere/a', exists: false, project: { name: 'Alpha', linkId: 'pl_alpha' }, note: null })
    expect(calls).toEqual(['project w1 Alpha local - pl_alpha'])
  })

  it('else the mapped folder: an existing row is used and stamped with the workspace link', async () => {
    const { deps, calls } = catalog({
      workspaces: [ws({ id: 'w1', path: '/srv/agents/work/alpha/' })],
      dirs: ['/srv/agents/work/alpha']
    })
    const r = await ensureLinked(deps, args())
    expect(r.project).toMatchObject({ workspaceId: 'w1', linkId: 'pl_alpha' })
    expect(calls).toEqual(['link workspace w1 wl_alpha', 'project w1 Alpha local - pl_alpha'])
  })

  it('a folder with no row gets a workspace born with the link id', async () => {
    const { deps, calls, workspaces } = catalog({ dirs: ['/srv/agents/work/alpha'] })
    const r = await ensureLinked(deps, args())
    expect(workspaces).toEqual([expect.objectContaining({ path: '/srv/agents/work/alpha', linkId: 'wl_alpha' })])
    expect(r).toMatchObject({ cwd: '/srv/agents/work/alpha', exists: false })
    expect(calls[0]).toBe('workspace /srv/agents/work/alpha wl_alpha')
  })

  it('workspaceMustExist finds the workspace by its link id or not at all, and makes none', async () => {
    const { deps, calls } = catalog({ dirs: ['/srv/agents/work/alpha'] })
    const r = await ensureLinked(deps, args({ workspaceMustExist: true }))
    expect(r).toMatchObject({ cwd: null, exists: false, project: null })
    expect(r.note).not.toContain('work root')
    expect(calls).toEqual([])
  })

  it('else by the GitHub repo, case aside', async () => {
    const { deps } = catalog({ workspaces: [ws({ id: 'w1', path: '/srv/other/name', githubRepo: 'LandonDev/Alpha' })] })
    const r = await ensureLinked(deps, args({ workspaceGithubRepo: 'landondev/alpha' }))
    expect(r.project).toMatchObject({ workspaceId: 'w1', linkId: 'pl_alpha' })
  })

  it('else by the renamed repo under either slug', async () => {
    const { deps } = catalog({ workspaces: [ws({ id: 'w1', path: '/srv/other/name', githubRepo: 'LandonDev/temp-code' })] })
    const r = await ensureLinked(deps, args({ workspaceGithubRepo: 'LandonDev/docket' }))
    expect(r.project).toMatchObject({ workspaceId: 'w1', linkId: 'pl_alpha' })
  })

  it('an unlinked project of the same name in the workspace is adopted, not duplicated', async () => {
    const { deps, calls, projects } = catalog({
      workspaces: [ws({ id: 'w1', path: '/srv/agents/work/alpha', linkId: 'wl_alpha' })],
      projects: [
        proj({ id: 'p1', workspaceId: 'w1', name: ' alpha ', cwd: '/srv/agents/work/alpha' }),
        proj({ id: 'p0', workspaceId: 'w1', name: 'Alpha', linkId: 'pl_other' })
      ]
    })
    const r = await ensureLinked(deps, args())
    expect(r).toMatchObject({ exists: true, project: { id: 'p1', linkId: 'pl_alpha' } })
    expect(calls).toEqual(['link project p1 pl_alpha'])
    expect(projects).toHaveLength(2)
  })

  it("a worktree copy asks for the caller's branch; a failed worktree is a local copy with a note", async () => {
    const ok = catalog({ workspaces: [ws({ id: 'w1', path: '/srv/agents/work/alpha', linkId: 'wl_alpha' })] })
    const r = await ensureLinked(ok.deps, args({ mode: 'worktree' }))
    expect(ok.calls).toEqual(['project w1 Alpha worktree tc/alpha pl_alpha'])
    expect(r).toMatchObject({ cwd: '/home/x/.temp-code/worktrees/Alpha', note: null })

    const bad = catalog({ workspaces: [ws({ id: 'w1', path: '/srv/agents/work/alpha', linkId: 'wl_alpha' })], worktreeFails: true })
    const fallback = await ensureLinked(bad.deps, args({ mode: 'worktree' }))
    expect(fallback).toMatchObject({ cwd: '/srv/agents/work/alpha', project: { mode: 'local', linkId: 'pl_alpha' } })
    expect(fallback.note).toBe('a local copy at /srv/agents/work/alpha: the worktree failed (worktree projects need a git workspace)')
  })

  it('no workspace: no cwd, and the note names the missing folder and the work root', async () => {
    const { deps, calls } = catalog()
    const r = await ensureLinked(deps, args())
    expect(r).toEqual({
      cwd: null,
      exists: false,
      project: null,
      note: 'no checkout of alpha on this host (looked for /srv/agents/work/alpha); the thread starts in its work root /srv/agents/work'
    })
    expect(calls).toEqual([])
  })
})

describe('ensureLinked: dryRun changes nothing', () => {
  it('answers the copy that exists, the one it would make, and a host with no checkout', async () => {
    const linked = catalog({ projects: [proj({ id: 'p1', workspaceId: 'w1', name: 'Alpha', linkId: 'pl_alpha' })] })
    expect(await ensureLinked(linked.deps, args({ dryRun: true }))).toMatchObject({ exists: true, project: { id: 'p1' } })

    const make = catalog({ dirs: ['/srv/agents/work/alpha'] })
    expect(await ensureLinked(make.deps, args({ dryRun: true }))).toEqual({ cwd: '/srv/agents/work/alpha', exists: false, project: null, note: null })
    expect(make.calls).toEqual([])
    expect(make.workspaces).toEqual([])

    const adopt = catalog({
      workspaces: [ws({ id: 'w1', path: '/srv/agents/work/alpha' })],
      projects: [proj({ id: 'p1', workspaceId: 'w1', name: 'Alpha' })],
      dirs: ['/srv/agents/work/alpha']
    })
    expect(await ensureLinked(adopt.deps, args({ dryRun: true }))).toMatchObject({ exists: true, project: { id: 'p1' } })
    expect(adopt.calls).toEqual([])
    expect(adopt.projects[0].linkId).toBeUndefined()

    const plain = catalog({ workspaces: [ws({ id: 'w1', path: '/srv/agents/work/alpha', linkId: 'wl_alpha', git: false })] })
    expect((await ensureLinked(plain.deps, args({ mode: 'worktree', dryRun: true }))).note).toBe(
      'a local copy at /srv/agents/work/alpha: it is not a git repository'
    )

    const none = catalog()
    expect(await ensureLinked(none.deps, args({ dryRun: true }))).toEqual({
      cwd: null,
      exists: false,
      project: null,
      note: 'no checkout of alpha on this host (looked for /srv/agents/work/alpha)'
    })
  })
})

// ── the real registry, a scratch git repo, a real worktree ─────────────

describe('ensureLinked over the registry', () => {
  let root: string
  let db: ReturnType<typeof openDb>
  let registry: SessionRegistry
  const home = process.env.HOME
  afterEach(async () => {
    process.env.HOME = home
    await registry?.close()
    db?.close()
    if (root) await rm(root, { recursive: true, force: true })
  })

  it("creates the workspace and a worktree copy on the caller's branch, links both, and finds it again", async () => {
    root = await mkdtemp(join(tmpdir(), 'tc-ensure-linked-'))
    process.env.HOME = join(root, 'home') // addProjectWorktree puts worktrees under ~/.temp-code
    const work = join(root, 'work')
    const repo = join(work, 'alpha')
    mkdirSync(repo, { recursive: true })
    const git = (...a: string[]): string => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' })
    git('init', '-q', '-b', 'main')
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'first')
    git('branch', 'tc/alpha')

    db = openDb(join(root, 'test.db'))
    registry = new SessionRegistry(new Store(db))
    const deps: EnsureLinkedDeps = {
      listProjects: () => registry.listProjects(),
      listWorkspaces: () => registry.listWorkspaces(),
      createWorkspace: (path, opts) => registry.createWorkspace(path, undefined, opts),
      createProject: (w, name, mode, opts) => registry.createProject(w, name, mode, opts),
      linkCatalog: (a) => registry.linkCatalog(a),
      pathMap: () => ({ roots: {}, prefixes: {} }),
      workRoot: () => work
    }
    const first = await ensureLinked(deps, args({ mode: 'worktree' }))
    expect(first.exists).toBe(false)
    expect(first.note).toBeNull()
    expect(first.project).toMatchObject({ name: 'Alpha', mode: 'worktree', branch: 'tc/alpha', linkId: 'pl_alpha' })
    expect(first.cwd).toBe(join(root, 'home', '.temp-code', 'worktrees', 'alpha'))
    expect(execFileSync('git', ['-C', first.cwd!, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim()).toBe('tc/alpha')
    expect(registry.listWorkspaces()).toEqual([expect.objectContaining({ path: repo, linkId: 'wl_alpha', git: true })])

    const again = await ensureLinked(deps, args({ mode: 'worktree' }))
    expect(again).toMatchObject({ exists: true, project: { id: first.project!.id } })
    expect(registry.listProjects()).toHaveLength(1)

    // The caller side: a row's facts mint the ids it lacks, once.
    const local = await registry.createProject(registry.listWorkspaces()[0].id, 'Beta', 'local')
    const facts = registry.projectLinkFacts(local.id)!
    expect(facts).toMatchObject({ name: 'Beta', mode: 'local', workspaceLinkId: 'wl_alpha', workspacePath: repo, cwd: repo })
    expect(facts.linkId).toMatch(/^pl_/)
    expect(registry.getProject(local.id)?.linkId).toBe(facts.linkId)
    expect(registry.projectLinkFacts(local.id)?.linkId).toBe(facts.linkId)

    // The linker's note on a row with no copy elsewhere: kept, pushed, and cleared by the link that ends it.
    const pushes: string[] = []
    registry.onCatalog((kind) => pushes.push(kind))
    const gamma = await registry.createProject(registry.listWorkspaces()[0].id, 'Gamma', 'local')
    registry.linkCatalog({ workspaces: [], projects: [], notes: [{ id: gamma.id, note: "Couldn't make a copy: no git" }] })
    expect(registry.getProject(gamma.id)?.linkNote).toBe("Couldn't make a copy: no git")
    expect(pushes.at(-1)).toBe('projects')
    registry.linkCatalog({ workspaces: [], projects: [{ id: gamma.id, linkId: 'pl_gamma' }] })
    expect(registry.getProject(gamma.id)).toMatchObject({ linkId: 'pl_gamma' })
    expect(registry.getProject(gamma.id)?.linkNote).toBeUndefined()
  })
})

describe('ensureLinked {clone}: a checkout made on first use (D3)', () => {
  const REPO = 'LandonDev/alpha'
  const withClone = (opts: Parameters<typeof catalog>[0] & { repoAt?: Record<string, string>; cloneFails?: string; refusal?: string } = {}) => {
    const c = catalog(opts)
    const cloned: string[] = []
    c.deps.cloneRepo = async (repo, dest) => {
      if (opts.cloneFails) throw new Error(opts.cloneFails)
      cloned.push(`${repo} → ${dest}`)
    }
    c.deps.repoAt = async (path) => opts.repoAt?.[path] ?? null
    c.deps.cloneRefusal = () => opts.refusal ?? null
    return { ...c, cloned }
  }

  it('with no checkout, clones the repo into the mapped folder in the work root, then makes the linked copy there', async () => {
    const { deps, cloned, workspaces, calls } = withClone()
    const r = await ensureLinked(deps, args({ clone: true, workspaceGithubRepo: REPO }))
    expect(cloned).toEqual([`${REPO} → ${BOX_ROOT}/alpha`])
    expect(workspaces).toEqual([expect.objectContaining({ path: `${BOX_ROOT}/alpha`, linkId: 'wl_alpha' })])
    expect(r).toMatchObject({ cwd: `${BOX_ROOT}/alpha`, exists: false, project: { name: 'Alpha', linkId: 'pl_alpha' }, note: `cloned ${REPO} into ${BOX_ROOT}/alpha` })
    expect(calls).toEqual([`workspace ${BOX_ROOT}/alpha wl_alpha`, `project w1 Alpha local - pl_alpha`])
  })

  it('a caller folder outside its work root clones into <work root>/<folder name>, never outside the fence', async () => {
    const { deps, cloned } = withClone()
    await ensureLinked(deps, args({ clone: true, workspaceGithubRepo: REPO, callerWorkspacePath: '/Users/landon/Code/alpha', callerWorkRoot: MAC_ROOT }))
    expect(cloned).toEqual([`${REPO} → ${BOX_ROOT}/alpha`])
  })

  it('a folder already at the destination is taken when its origin is the repo, refused when it is another', async () => {
    const outside = { callerWorkspacePath: '/Users/landon/Code/alpha' }
    const same = withClone({ dirs: [`${BOX_ROOT}/alpha`], repoAt: { [`${BOX_ROOT}/alpha`]: 'landondev/ALPHA' } })
    const took = await ensureLinked(same.deps, args({ clone: true, workspaceGithubRepo: REPO, ...outside }))
    expect(same.cloned).toEqual([])
    expect(took).toMatchObject({ cwd: `${BOX_ROOT}/alpha`, project: { linkId: 'pl_alpha' }, note: `took the checkout at ${BOX_ROOT}/alpha` })

    const other = withClone({ dirs: [`${BOX_ROOT}/alpha`], repoAt: { [`${BOX_ROOT}/alpha`]: 'someone/else' } })
    const refused = await ensureLinked(other.deps, args({ clone: true, workspaceGithubRepo: REPO, ...outside }))
    expect(refused).toMatchObject({ cwd: null, project: null, note: `${BOX_ROOT}/alpha is already there and is not a checkout of ${REPO}` })
    expect(other.workspaces).toEqual([])
  })

  it.each([NO_GITHUB_SIGN_IN, "fatal: could not read Username for 'https://github.com': terminal prompts disabled", 'Authentication failed'])('points to GitHub sign-in for %s', async cloneFails => {
    const { deps, workspaces } = withClone({ cloneFails })
    const r = await ensureLinked(deps, args({ clone: true, workspaceGithubRepo: REPO }))
    expect(r).toMatchObject({ cwd: null, project: null })
    expect(r.note).toBe(`${REPO}: ${NO_GITHUB_SIGN_IN}`)
    expect(workspaces).toEqual([])
  })

  it('no repo known: nothing to clone, said so with the folder it looked for', async () => {
    const { deps, cloned } = withClone()
    const r = await ensureLinked(deps, args({ clone: true }))
    expect(cloned).toEqual([])
    expect(r).toMatchObject({ cwd: null, note: `no copy of alpha at ${BOX_ROOT}/alpha, and no GitHub repo on record to clone it from: copy it there by hand` })
  })

  it('no repo known: a copy he put in the work root by hand is taken, on a dry run too', async () => {
    const outside = { callerWorkspacePath: '/Users/landon/Code/alpha' }
    const there = withClone({ dirs: [`${BOX_ROOT}/alpha`] })
    expect(await ensureLinked(there.deps, args({ clone: true, dryRun: true, ...outside }))).toMatchObject({ cwd: `${BOX_ROOT}/alpha`, project: null })
    const took = await ensureLinked(there.deps, args({ clone: true, ...outside }))
    expect(there.cloned).toEqual([])
    expect(took).toMatchObject({ cwd: `${BOX_ROOT}/alpha`, project: { name: 'Alpha', linkId: 'pl_alpha' }, note: `took the folder at ${BOX_ROOT}/alpha` })
  })

  it("one of his own computers takes a clone asked from afar; a given one refuses it (the kind, not the giver's pins)", async () => {
    try {
      givenHost.current = () => true
      givenHost.own = () => true
      const own = withClone()
      own.deps.cloneRefusal = givenCloneRefusal
      const took = await ensureLinked(own.deps, args({ clone: true, workspaceGithubRepo: REPO }))
      expect(own.cloned).toHaveLength(1)
      expect(took.project).toMatchObject({ linkId: 'pl_alpha' })

      givenHost.own = () => false
      const given = withClone()
      given.deps.cloneRefusal = givenCloneRefusal
      const refused = await ensureLinked(given.deps, args({ clone: true, workspaceGithubRepo: REPO }))
      expect(refused).toMatchObject({ cwd: null, project: null, note: GIVEN_CLONE_REFUSAL })
      expect(given.cloned).toEqual([])

      // The giver and the box, set up from nobody: no refusal.
      givenHost.current = () => false
      expect(givenCloneRefusal()).toBeNull()
    } finally {
      givenHost.current = () => false
      givenHost.own = () => false
    }
  })

  it('a given or managed computer refuses a clone asked from afar, and clones on its own word', async () => {
    const afar = withClone({ refusal: GIVEN_CLONE_REFUSAL })
    const r = await ensureLinked(afar.deps, args({ clone: true, workspaceGithubRepo: REPO }))
    expect(r).toMatchObject({ cwd: null, project: null, note: GIVEN_CLONE_REFUSAL })
    expect(afar.cloned).toEqual([])

    const here = withClone({ refusal: GIVEN_CLONE_REFUSAL })
    const own = await ensureLinked(here.deps, args({ clone: true, workspaceGithubRepo: REPO }), { afar: false })
    expect(here.cloned).toHaveLength(1)
    expect(own.project).toMatchObject({ linkId: 'pl_alpha' })
  })

  it('a dry run says what it would do and clones nothing; without clone the old answer stands', async () => {
    const { deps, cloned, calls } = withClone()
    const probe = await ensureLinked(deps, args({ clone: true, dryRun: true, workspaceGithubRepo: REPO }))
    expect(probe).toEqual({ cwd: `${BOX_ROOT}/alpha`, exists: false, project: null, note: `clones ${REPO} into ${BOX_ROOT}/alpha` })
    const plain = await ensureLinked(deps, args({ workspaceGithubRepo: REPO }))
    expect(plain.cwd).toBeNull()
    expect(cloned).toEqual([])
    expect(calls).toEqual([])
  })

  it('the linker never clones: workspaceMustExist wins', async () => {
    const { deps, cloned } = withClone()
    const r = await ensureLinked(deps, args({ clone: true, workspaceMustExist: true, workspaceGithubRepo: REPO }))
    expect(r.cwd).toBeNull()
    expect(cloned).toEqual([])
  })

  it('cloneAll takes each project in turn: one that fails says why and the rest go on', async () => {
    const { deps, cloned } = withClone()
    const beta = { ...args({ workspaceGithubRepo: REPO }), projectLinkId: 'pl_beta', name: 'Beta' }
    const none = { ...args(), projectLinkId: 'pl_none', workspaceLinkId: 'wl_none', callerWorkspacePath: `${MAC_ROOT}/none` }
    const { dryRun: _d, ...first } = args({ workspaceGithubRepo: REPO })
    const r = await cloneAll(deps, { projects: [first, none, beta] }, { afar: false })
    expect(r.results.map((x) => [x.projectLinkId, x.project?.name ?? null, x.note])).toEqual([
      ['pl_alpha', 'Alpha', `cloned ${REPO} into ${BOX_ROOT}/alpha`],
      ['pl_none', null, `no copy of none at ${BOX_ROOT}/none, and no GitHub repo on record to clone it from: copy it there by hand`],
      ['pl_beta', 'Beta', null]
    ])
    expect(cloned).toEqual([`${REPO} → ${BOX_ROOT}/alpha`])
  })

  it('cloneDest keeps to the work root', () => {
    expect(cloneDest(BOX_ROOT, `${MAC_ROOT}/alpha`, `${BOX_ROOT}/alpha`)).toBe(`${BOX_ROOT}/alpha`)
    expect(cloneDest(BOX_ROOT, `${MAC_ROOT}/alpha`, '/etc/alpha')).toBe(`${BOX_ROOT}/alpha`)
    expect(cloneDest(BOX_ROOT, `${MAC_ROOT}/alpha`, BOX_ROOT)).toBe(`${BOX_ROOT}/alpha`)
    expect(cloneDest(BOX_ROOT, '/', null)).toBeNull()
  })
})

describe('ensureLinked {clone} over the registry and real git', () => {
  let root = ''
  let db: ReturnType<typeof openDb> | undefined
  let registry: SessionRegistry | undefined
  const home = process.env.HOME
  afterEach(async () => {
    process.env.HOME = home
    await registry?.close()
    db?.close()
    if (root) await rm(root, { recursive: true, force: true })
  })

  it('clones a scratch repo into a scratch work root and lands the linked worktree copy there', async () => {
    root = await mkdtemp(join(tmpdir(), 'tc-d3-'))
    process.env.HOME = join(root, 'home') // addProjectWorktree puts worktrees under ~/.temp-code
    const origin = join(root, 'origin')
    const work = join(root, 'work')
    mkdirSync(origin)
    mkdirSync(work)
    const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8' })
    git(origin, 'init', '-q', '-b', 'main')
    git(origin, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'first')
    git(origin, 'branch', 'tc/alpha')
    db = openDb(join(root, 'test.db'))
    const reg = (registry = new SessionRegistry(new Store(db)))
    const deps: EnsureLinkedDeps = {
      listProjects: () => reg.listProjects(),
      listWorkspaces: () => reg.listWorkspaces(),
      createWorkspace: (path, opts) => reg.createWorkspace(path, undefined, opts),
      createProject: (workspaceId, name, mode, opts) => reg.createProject(workspaceId, name, mode, opts),
      linkCatalog: (a) => reg.linkCatalog(a),
      pathMap: () => ({ roots: {}, prefixes: {} }),
      workRoot: () => work,
      cloneRepo: async (_repo, dest) => void git(work, 'clone', '-q', '--', origin, dest),
      repoAt: async () => null
    }
    const r = await ensureLinked(deps, args({ clone: true, mode: 'worktree', workspaceGithubRepo: 'LandonDev/alpha', callerWorkspacePath: `${MAC_ROOT}/alpha` }))
    expect(r.note).toBe(`cloned LandonDev/alpha into ${join(work, 'alpha')}`)
    expect(r.project).toMatchObject({ mode: 'worktree', branch: 'tc/alpha', linkId: 'pl_alpha' })
    expect(reg.listWorkspaces()).toEqual([expect.objectContaining({ path: join(work, 'alpha'), linkId: 'wl_alpha' })])
    const again = await ensureLinked(deps, args({ clone: true, mode: 'worktree', workspaceGithubRepo: 'LandonDev/alpha' }))
    expect(again).toMatchObject({ exists: true, project: { id: r.project!.id } })
  })
})
