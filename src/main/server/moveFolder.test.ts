import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { askedFolder, keptFolder, loadFolder, type HeldRow, type MoveWork } from './moveFolder'

const HERE = 'env_box'
const FAR = 'env_mini'

describe("loadFolder: the app's own move takes a thread's work whole or not at all", () => {
  const PROJECT = '/srv/work/docket'
  const WT = `${PROJECT}/.claude/worktrees/fix-parser`
  const row = (kind: string, identifier: string, over: Partial<HeldRow> = {}): HeldRow => ({ kind, identifier, environmentId: HERE, removedAt: null, ...over })
  const at = (cwd: string, resources: HeldRow[], exists: (p: string) => boolean = () => true) => loadFolder({ cwd, projectCwd: PROJECT, resources, self: HERE, exists })

  it('its one worktree, never the shared checkout it started in; a worktree it removed no longer counts', () => {
    expect(at(PROJECT, [row('worktree', WT)])).toEqual({ folder: WT })
    expect(at(PROJECT, [row('worktree', `${WT}-old`, { removedAt: 5 }), row('worktree', WT)])).toEqual({ folder: WT })
    expect(at(WT, [row('worktree', WT)])).toEqual({ folder: WT })
    expect(at(WT, [])).toEqual({ folder: WT })
  })

  it('stays, and says why, when its work is in the shared checkout, in two places, or gone', () => {
    expect(at(PROJECT, [])).toEqual({ why: 'it works in the shared checkout' })
    expect(at(`${PROJECT}/other`, [row('worktree', WT)])).toEqual({ why: 'its work is in more than one folder' })
    expect(at(PROJECT, [row('worktree', WT), row('worktree', `${WT}-2`)])).toEqual({ why: 'its work is in more than one folder' })
    expect(at(PROJECT, [row('worktree', WT)], () => false)).toEqual({ why: 'its folder is gone' })
    expect(at(PROJECT, [row('worktree', 'relative/path')])).toEqual({ why: 'its folder is gone' })
    expect(at(PROJECT, [row('worktree', WT, { environmentId: FAR })])).toEqual({ why: 'it has a worktree on another computer' })
  })

  it('stays while it holds something that lives on a computer, here or on another', () => {
    for (const kind of ['port', 'devInstance', 'simulator', 'computer']) {
      expect(at(PROJECT, [row('worktree', WT), row(kind, 'x')]), kind).toHaveProperty('why')
      expect(at(PROJECT, [row('worktree', WT), row(kind, 'x', { environmentId: FAR })]), kind).toHaveProperty('why')
    }
    expect(at(PROJECT, [row('worktree', WT), row('port', '5173', { removedAt: 9 })])).toEqual({ folder: WT })
  })
})

describe('askedFolder: a move he asks carries the work, and never leaves some behind unsaid', () => {
  let root = ''
  let origin = ''
  let shared = ''
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const tree = (name: string): string => {
    const path = join(root, name)
    git(shared, 'worktree', 'add', '-q', '-b', name, path)
    return path
  }
  const commit = (cwd: string, file: string): void => {
    writeFileSync(join(cwd, file), file)
    git(cwd, 'add', '-A')
    git(cwd, 'commit', '-qm', file)
  }
  const ask = (made: string[], over: Partial<MoveWork> = {}): Promise<string | null> =>
    askedFolder({ cwd: shared, projectCwd: shared, resources: made.map((identifier) => ({ kind: 'worktree', identifier, environmentId: HERE, removedAt: null })), self: HERE, exists: () => true, ...over })

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'move-folder-')))
    origin = join(root, 'origin.git')
    shared = join(root, 'shared')
    git(root, 'init', '-q', '--bare', '-b', 'master', origin)
    git(root, 'clone', '-q', origin, shared)
    git(shared, 'checkout', '-q', '-B', 'master')
    commit(shared, 'one')
    git(shared, 'push', '-q', 'origin', 'master')
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('the copy the box keeps is of the worktree it works in, and names another that holds work', async () => {
    const kept = (made: string[], cwd = shared) => keptFolder({ cwd, projectCwd: shared, resources: made.map((identifier) => ({ kind: 'worktree', identifier, environmentId: HERE, removedAt: null })), self: HERE, exists: () => true })
    expect(await kept([])).toEqual({ folder: shared, left: [] })
    const [newer, older] = [tree('newer'), tree('older')]
    expect(await kept([newer, older])).toEqual({ folder: newer, left: [] })
    commit(older, 'work')
    expect(await kept([newer, older])).toEqual({ folder: older, left: [] })
    writeFileSync(join(newer, 'draft'), 'x')
    expect(await kept([newer, older])).toEqual({ folder: newer, left: [older] })
  })

  it('with no worktree of its own, the folder it is recorded in', async () => {
    expect(await ask([])).toBeNull()
  })

  it('its own worktree, though it is recorded in the shared checkout, and whatever lies uncommitted there', async () => {
    const own = tree('own')
    writeFileSync(join(own, 'draft'), 'x')
    writeFileSync(join(shared, 'someone-elses'), 'x')
    expect(await ask([own])).toBe(own)
  })

  it('of several, the one with work saved nowhere else; all saved, the newest', async () => {
    const [newer, older] = [tree('newer'), tree('older')]
    expect(await ask([newer, older])).toBe(newer)
    commit(older, 'work')
    expect(await ask([newer, older])).toBe(older)
    git(older, 'push', '-q', 'origin', 'older')
    expect(await ask([newer, older])).toBe(newer)
  })

  it('two with unsaved work refuse the move, by name', async () => {
    const [a, b] = [tree('a'), tree('b')]
    commit(a, 'x')
    writeFileSync(join(b, 'y'), 'y')
    await expect(ask([a, b])).rejects.toThrow(`unsaved work in 2 folders and a move carries one: ${a}, ${b}`)
  })

  it('unsaved work in another repository refuses it too; saved work there does not', async () => {
    const other = join(root, 'other')
    git(root, 'clone', '-q', origin, other)
    expect(await ask([other])).toBeNull()
    writeFileSync(join(other, 'z'), 'z')
    await expect(ask([other])).rejects.toThrow('another repository')
  })
})
