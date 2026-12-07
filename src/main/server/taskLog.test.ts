import { execFileSync } from 'node:child_process'
import { chmod, appendFile, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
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

it("reads the item's own output, said as such, in place of a named log that is not there or is not this run's; none when it has none", async () => {
  const d = deps({ logs: () => [join(dir, 'later.log')], ownFile: () => join(dir, 'missing.output'), callOutput: () => 'started' })
  // The reader asked for the log at an offset into it: its own output is read from its start, and marked.
  expect(await readTaskLog(d, 's1', 't1', 4_000, 0)).toEqual({ source: 'transcript', data: 'started', next: 7, own: true })
  const there = join(dir, 'suite.log')
  await writeFile(there, 'another run\n')
  // Not one of the item's, and one the check refuses on the file as opened (another run wrote it): both read its own.
  const other = deps({ logs: () => [there], verify: () => null, callOutput: () => 'mine' })
  expect(await readTaskLog(other, 's1', 't1', undefined, 0)).toEqual({ source: 'transcript', data: 'mine', next: 4, own: true })
  const seen: number[] = []
  const rewritten = deps({ logs: () => [there], verify: () => (st) => (seen.push(st.size), false), callOutput: () => 'mine' })
  expect(await readTaskLog(rewritten, 's1', 't1', undefined, 0)).toMatchObject({ source: 'transcript', own: true })
  expect(seen).toEqual(['another run\n'.length])
  // A log that cannot be opened is no log: its own output, never an error.
  const locked = join(dir, 'locked.log')
  await writeFile(locked, 'x\n')
  await chmod(locked, 0o000)
  if (process.getuid?.() !== 0) expect(await readTaskLog(deps({ logs: () => [locked], callOutput: () => 'mine' }), 's1', 't1', undefined, 0)).toMatchObject({ source: 'transcript', own: true })
  await chmod(locked, 0o600)
  // 'first' is the source the host itself opens first: here the second log, the first not being this run's.
  const second = join(dir, 'second.log')
  await writeFile(second, 'the real output\n')
  const two = deps({ logs: () => [there, second], opens: () => 1 })
  expect(await readTaskLog(two, 's1', 't1', undefined, 'first')).toMatchObject({ source: 'file', data: 'the real output\n' })
  // 'first' goes on past a log that passes for this run's and then cannot be opened, to the next that can; a
  // reader's own pick of that log does not.
  await chmod(locked, 0o000)
  const past = deps({ logs: () => [locked, second], opens: () => 0, callOutput: () => 'mine' })
  if (process.getuid?.() !== 0) {
    expect(await readTaskLog(past, 's1', 't1', undefined, 'first')).toMatchObject({ source: 'file', data: 'the real output\n' })
    expect(await readTaskLog(past, 's1', 't1', undefined, 0)).toMatchObject({ source: 'transcript', own: true })
  }
  await chmod(locked, 0o600)
  expect(await readTaskLog(deps({ logs: () => [there] }), 's1', 't1', undefined, 0)).toMatchObject({ source: 'file', data: 'another run\n' })
  expect(await readTaskLog(deps({ logs: () => [join(dir, 'later.log')] }), 's1', 'nothing', undefined, 0)).toEqual({ source: 'none', data: '', next: 0 })
})

it.skipIf(process.platform === 'win32')('never waits on a path that holds a pipe by now: it is no log, and the own output is read', async () => {
  const pipe = join(dir, 'suite.log')
  execFileSync('mkfifo', [pipe])
  // Nothing writes the pipe: an open that waited for a writer would hold this read until the test's own limit.
  expect(await readTaskLog(deps({ logs: () => [pipe], callOutput: () => 'mine' }), 's1', 't1', undefined, 0)).toMatchObject({ source: 'transcript', own: true })
  expect(await readTaskLog(deps({ ownFile: () => pipe, callOutput: () => 'mine' }), 's1', 't1', undefined)).toMatchObject({ source: 'transcript', data: 'mine' })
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
