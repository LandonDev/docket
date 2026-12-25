import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { dropGitEnv, openRunFolder, runBase } from './testRunFolder'

it('this run’s temp folder is its own, named by the process that started the workers', () => {
  expect(basename(tmpdir())).toBe(process.env.VITEST_RUN_FOLDER)
  expect(basename(dirname(tmpdir()))).toMatch(/^vt(-\d+)?$/)
})

it('no test is told of a repo by whoever started the run, so a fixture’s git acts in its own folder', () => {
  const env = { GIT_DIR: '/x/.git/worktrees/y', GIT_INDEX_FILE: '/x/index', HOME: '/h' }
  dropGitEnv(env)
  expect(env).toEqual({ HOME: '/h' })
  expect(Object.keys(process.env).filter((name) => name.startsWith('GIT_'))).toEqual([])
})

it('a run removes the folders of runs whose process is gone, and leaves a live run’s and anything else', () => {
  const base = mkdtempSync(join(tmpdir(), 'base-'))
  const gone = openRunFolder(base, spawnSync(process.execPath, ['-e', '']).pid)
  writeFileSync(join(gone, 'left'), 'x')
  const live = openRunFolder(base, process.ppid)
  const other = join(dirname(live), 'notes')
  writeFileSync(other, 'x')
  const mine = openRunFolder(base)
  expect([gone, live, other, mine].map((p) => existsSync(p))).toEqual([false, true, true, true])
})

it('a run goes in memory where Linux has room for it, and on the disk where it has none or the caller names a folder', () => {
  const roomy = tmpdir()
  expect(runBase(roomy, {})).toBe(roomy)
  expect(runBase('/no/such/folder', {})).toBe(tmpdir())
  expect(runBase('/proc', {})).toBe(tmpdir())
  expect(runBase('/no/such/folder', { TMPDIR: tmpdir() })).toBe(tmpdir())
})
