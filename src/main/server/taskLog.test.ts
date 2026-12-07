import { appendFile, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { BackgroundTask } from '@shared/events'
import { readTaskLog, type TaskLogDeps } from './taskLog'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tc-tasklog-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const task: BackgroundTask = { id: 't1', label: 'serve', kind: 'shell', startedAt: 0, callId: 'c1' }
const deps = (over: Partial<TaskLogDeps> = {}): TaskLogDeps => ({
  task: () => task,
  logs: () => [],
  readable: () => true,
  ownFile: () => null,
  keep: () => null,
  fileOfCall: () => null,
  fileOfTask: () => null,
  callOutput: () => null,
  ...over
})

it('reads the file its call named, then from the offset', async () => {
  const file = join(dir, 'tasks', 't1.output')
  await mkdir(join(dir, 'tasks'))
  await writeFile(file, 'one\n')
  const d = deps({ fileOfCall: (_s, id) => (id === 'c1' ? file : null) })
  const first = await readTaskLog(d, 's1', 't1', undefined)
  expect(first).toMatchObject({ source: 'file', data: 'one\n', next: 4 })
  expect(first.lastAt).toBeGreaterThan(0)
  await appendFile(file, 'two\n')
  expect(await readTaskLog(d, 's1', 't1', first.next)).toMatchObject({ source: 'file', data: 'two\n', next: 8 })
  expect(await readTaskLog(d, 's1', 't1', 8)).toMatchObject({ source: 'file', data: '', next: 8 })
})

it('finds the file by task id when the task left the list', async () => {
  const file = join(dir, 't9.output')
  await writeFile(file, 'done\n')
  const d = deps({ task: () => null, fileOfTask: (_s, id) => (id === 't9' ? file : null) })
  expect(await readTaskLog(d, 's1', 't9', undefined)).toMatchObject({ source: 'file', data: 'done\n', next: 5 })
})

it("falls back to the call's output in the transcript, then to none", async () => {
  const d = deps({ fileOfCall: () => join(dir, 'gone.output'), callOutput: (_s, id) => (id === 'c1' ? 'started' : null) })
  expect(await readTaskLog(d, 's1', 't1', undefined)).toEqual({ source: 'transcript', data: 'started', next: 7 })
  expect(await readTaskLog(d, 's1', 't1', 7)).toEqual({ source: 'transcript', data: '', next: 7 })
  expect(await readTaskLog(deps(), 's1', 't1', undefined)).toEqual({ source: 'none', data: '', next: 0 })
  expect(await readTaskLog(deps({ task: () => null }), 's1', 't1', undefined)).toEqual({ source: 'none', data: '', next: 0 })
})

it('reads a log its command names by its place in the sources, and its own output without one', async () => {
  const log = join(dir, 'suite.log')
  const own = join(dir, 't1.output')
  await writeFile(log, 'ok a.test.ts\n')
  await writeFile(own, 'EXIT 0\n')
  const d = deps({ logs: () => [log], ownFile: () => own })
  expect(await readTaskLog(d, 's1', 't1', undefined, 0)).toMatchObject({ source: 'file', data: 'ok a.test.ts\n' })
  // The index after the logs (the wire's last source, "Output") and no index at all: its own output.
  expect(await readTaskLog(d, 's1', 't1', undefined, 1)).toMatchObject({ source: 'file', data: 'EXIT 0\n' })
  expect(await readTaskLog(d, 's1', 't1', undefined)).toMatchObject({ source: 'file', data: 'EXIT 0\n' })
  // One past that names nothing.
  expect(await readTaskLog(d, 's1', 't1', undefined, 2)).toEqual({ source: 'none', data: '', next: 0 })
})

it('says none for a named log that is not there yet, never another file', async () => {
  const d = deps({ logs: () => [join(dir, 'later.log')], ownFile: () => join(dir, 'missing.output'), callOutput: () => 'started' })
  expect(await readTaskLog(d, 's1', 't1', undefined, 0)).toEqual({ source: 'none', data: '', next: 0 })
})

it("reads the host's keep of a running call that writes no file", async () => {
  const d = deps({ keep: (sid, id, from) => (sid === 's1' && id === 'c1' ? { data: from ? '' : 'line 1\n', next: 7, lastAt: 42 } : null), callOutput: () => 'whole' })
  expect(await readTaskLog(d, 's1', 't1', undefined)).toEqual({ source: 'live', data: 'line 1\n', next: 7, lastAt: 42 })
  expect(await readTaskLog(d, 's1', 't1', 7)).toEqual({ source: 'live', data: '', next: 7, lastAt: 42 })
})

it('reads a named log where it really is: a link that points outside the allowed folders is not read', async () => {
  const secret = join(dir, 'secret.txt')
  const link = join(dir, 'run.log')
  await writeFile(secret, 'token\n')
  await symlink(secret, link)
  const real = await realpath(secret)
  const d = deps({ logs: () => [link], readable: (_s, path) => path !== real })
  expect(await readTaskLog(d, 's1', 't1', undefined, 0)).toEqual({ source: 'none', data: '', next: 0 })
  expect(await readTaskLog(deps({ logs: () => [link] }), 's1', 't1', undefined, 0)).toMatchObject({ source: 'file', data: 'token\n' })
})

it("reads the item's own output where it really is too: a task file that is a link out of the allowed folders falls to the transcript", async () => {
  const outside = join(dir, 'transcript.jsonl')
  const own = join(dir, 't1.output')
  await writeFile(outside, '{"secret":true}\n')
  await symlink(outside, own)
  const real = await realpath(outside)
  const d = deps({ ownFile: () => own, readable: (_s, path) => path !== real, callOutput: () => 'started' })
  expect(await readTaskLog(d, 's1', 't1', undefined)).toEqual({ source: 'transcript', data: 'started', next: 7 })
})
