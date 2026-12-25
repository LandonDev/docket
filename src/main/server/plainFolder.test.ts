import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WorkspaceMeta } from '@shared/domain'
import type { WorkspaceLink } from '@shared/contract-work-links'
import type { ScopeFacts } from './work/scope'
import { configChanged, configChangedWords, configEditRefusal, configState, folderHead, noBranchWords, plainFolder, repoFolder, reposIn, setPlainFolders, sharedConfig } from './plainFolder'

let folder: string
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: 'pipe' })
const put = (path: string, text = 'x'): void => {
  mkdirSync(join(folder, path, '..'), { recursive: true })
  writeFileSync(join(folder, path), text)
}

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'tc-plain-folder-')))
  for (const name of ['site', 'app']) {
    mkdirSync(join(folder, name))
    git(join(folder, name), 'init', '-q', '-b', 'main')
    git(join(folder, name), 'commit', '-q', '--allow-empty', '-m', 'first')
  }
  mkdirSync(join(folder, 'notes'))
})
afterEach(() => {
  setPlainFolders(null)
  rmSync(folder, { recursive: true, force: true })
})

describe('his instruction and settings files in a folder of repos', () => {
  it('are named in the folder and in each repo inside, however the path is spelled', () => {
    for (const file of ['CLAUDE.md', 'claude.md', '.mcp.json', '.claude/settings.json', 'site/CLAUDE.md', 'site/.claude/settings.local.json', 'app/AGENTS.md', '.codex/config.toml'])
      expect(sharedConfig(folder, file), file).toBe(file)
    expect(sharedConfig(folder, join(folder, 'notes/../CLAUDE.md'))).toBe('CLAUDE.md')
    symlinkSync(folder, `${folder}-link`)
    try {
      expect(sharedConfig(folder, `${folder}-link/site/CLAUDE.md`)).toBe('site/CLAUDE.md')
    } finally {
      rmSync(`${folder}-link`)
    }
  })

  it('leave every other write free: work, his app folder, elsewhere, and a private worktree', () => {
    git(join(folder, 'site'), 'worktree', 'add', '-q', join(folder, 'site/.claude/worktrees/fix'), '-b', 'fix')
    for (const file of ['notes/plan.md', 'site/src/index.ts', '.temp-code/reports/one.md', '../CLAUDE.md', '/elsewhere/CLAUDE.md', 'site/.claude/worktrees/fix/CLAUDE.md', 'site/.claude/worktrees/fix/src/a.ts'])
      expect(sharedConfig(folder, file), file).toBeNull()
  })

  it('an edit tool is refused with where he makes the change, in a thread of such a folder alone', () => {
    setPlainFolders((id) => (id === 'in' ? folder : null))
    expect(configEditRefusal('in', ['notes/a.md', join(folder, 'site/CLAUDE.md')])).toContain(`he makes the change in ${join(folder, 'site/CLAUDE.md')}`)
    expect(configEditRefusal('in', ['notes/a.md'])).toBeNull()
    expect(configEditRefusal('out', [join(folder, 'CLAUDE.md')])).toBeNull()
  })

  it('a write no tool asked about is seen between two looks', () => {
    put('CLAUDE.md', 'one')
    put('.claude/worktrees/a/CLAUDE.md')
    const before = configState(folder)
    expect([...before.keys()]).toEqual(['CLAUDE.md'])
    put('notes/a.md')
    put('site/src/index.ts')
    expect(configChanged(before, configState(folder))).toEqual([])
    put('CLAUDE.md', 'three')
    put('site/.mcp.json')
    put('app/.claude/skills/x/SKILL.md')
    const changed = configChanged(before, configState(folder))
    expect(changed).toEqual(['CLAUDE.md', 'app/.claude/skills/x/SKILL.md', 'site/.mcp.json'])
    expect(configChangedWords('/f', changed)).toBe('CLAUDE.md, app/.claude/skills/x/SKILL.md and site/.mcp.json changed in /f while this thread worked. Every thread there reads them.')
    expect(configChangedWords('/f', ['CLAUDE.md'])).toMatch(/Every thread there reads it\.$/)
  })
})

describe('what needs a branch there', () => {
  const code = (id: string, path: string): WorkspaceMeta => ({ id, name: id, path, git: false, createdAt: 1 }) as WorkspaceMeta
  const link = (codeWorkspaceId: string, workWorkspaceId = 'job'): WorkspaceLink =>
    ({ id: `l-${codeWorkspaceId}`, workHost: 'h', workWorkspaceId, workName: 'Job', workSector: 'cosmic', codeHost: 'h', codeWorkspaceId, codeLinkId: null, codeName: codeWorkspaceId }) as unknown as WorkspaceLink
  const facts = (workspaces: WorkspaceMeta[], links: WorkspaceLink[]): ScopeFacts => ({ workspaces: () => workspaces, project: () => null, session: () => null, links: () => links, host: 'h' })

  it('names the repos inside: the ones linked to the same job by the id repo_open takes, the rest by their path', async () => {
    const all = [code('Client', folder), code('Site', join(folder, 'site')), code('App', join(folder, 'app'))]
    const found = await repoFolder(folder, facts(all, [link('Client'), link('Site'), link('App', 'another')]))
    expect(found).toEqual({ name: 'Client', path: folder, repos: [{ name: 'app', path: join(folder, 'app'), open: null }, { name: 'site', path: join(folder, 'site'), open: 'Site' }] })
    const said = noBranchWords(found!, 'land')
    expect(said).toMatch(/^refused: Client is a folder, not a repo, so there is no branch to land\./)
    expect(said).toContain('- site: call repo_open with workspaceId "Site"')
    expect(said).toContain(`- app: at ${join(folder, 'app')}, not linked to the job`)
    expect(folderHead(found!)).toContain('have no branch of your own to land')
  })

  it('a checkout is no such folder, nor a repo that git will not read', async () => {
    expect(await repoFolder(join(folder, 'site'), facts([], []))).toBeNull()
    expect(await plainFolder(join(folder, 'gone'))).toBe(false)
    expect(reposIn(folder)).toEqual(['app', 'site'])
    expect(noBranchWords({ name: 'Notes', path: '/n', repos: [] }, 'review')).toContain('It holds no repo')
  })
})
