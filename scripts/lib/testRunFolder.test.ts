import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { openRunFolder } from './testRunFolder'

it('this run’s temp folder is its own, named by the process that started the workers', () => {
  expect(basename(tmpdir())).toBe(process.env.VITEST_RUN_FOLDER)
  expect(basename(dirname(tmpdir()))).toMatch(/^vt(-\d+)?$/)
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
