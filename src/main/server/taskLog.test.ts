import { execFileSync } from 'node:child_process'
import { chmod, appendFile, mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { BackgroundTask } from '@shared/events'
import { createHash } from 'node:crypto'
import { handles, lsofName, readTailChecked, readTaskLog, type TaskLogDeps } from './taskLog'
import { utimesSync, writeFileSync } from 'node:fs'

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tc-tasklog-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

/** Linux and macOS say where an open file is (/proc, lsof); elsewhere (Windows, from Node) no file is read at all, and
 *  a test that reads one runs only where it can. The refusal itself is tested on every platform below. */
const readsIt = process.platform === 'linux' || process.platform === 'darwin' ? it : it.skip

const task: BackgroundTask = { id: 't1', label: 'serve', kind: 'shell', startedAt: 0, callId: 'c1' }
const deps = (over: Partial<TaskLogDeps> = {}): TaskLogDeps => ({
  task: () => task,
  logs: () => [],
  readable: () => true,
  ownFile: () => null,
  keep: () => null,
  fileOfTask: () => null,
  callOutput: () => null,
  ...over
})

readsIt("reads the harness's file for the item, then from the offset", async () => {
  const file = join(dir, 'tasks', 't1.output')
  await mkdir(join(dir, 'tasks'))
  await writeFile(file, 'one\n')
  const d = deps({ ownFile: (_s, t) => (t.callId === 'c1' ? file : null) })
  const first = await readTaskLog(d, 's1', 't1', undefined)
  expect(first).toMatchObject({ source: 'file', data: 'one\n', next: 4 })
  expect(first.lastAt).toBeGreaterThan(0)
  await appendFile(file, 'two\n')
  expect(await readTaskLog(d, 's1', 't1', first.next)).toMatchObject({ source: 'file', data: 'two\n', next: 8 })
  expect(await readTaskLog(d, 's1', 't1', 8)).toMatchObject({ source: 'file', data: '', next: 8 })
})

readsIt("finds the file by task id when the task left the list and the thread's log recorded it; an id it never had names nothing", async () => {
  const file = join(dir, 't9.output')
  await writeFile(file, 'done\n')
  const recorded = { id: 't9', label: 'Build', kind: 'shell' as const, startedAt: 0, endedAt: 1, outcome: 'finished' as const }
  const d = deps({ task: () => null, pastTask: (_s, id) => (id === 't9' ? recorded : null), fileOfTask: (_s, id) => (id === 't9' ? file : null) })
  expect(await readTaskLog(d, 's1', 't9', undefined)).toMatchObject({ source: 'file', data: 'done\n', next: 5 })
  // The same file, asked for by an id the thread lists nowhere: no binding, nothing read.
  const unbound = deps({ task: () => null, fileOfTask: (_s, id) => (id === 't9' ? file : null) })
  expect(await readTaskLog(unbound, 's1', 't9', undefined)).toEqual({ source: 'none', data: '', next: 0 })
})

it("falls back to the call's output in the transcript, then to none", async () => {
  const d = deps({ ownFile: () => join(dir, 'gone.output'), callOutput: (_s, id) => (id === 'c1' ? 'started' : null) })
  expect(await readTaskLog(d, 's1', 't1', undefined)).toEqual({ source: 'transcript', data: 'started', next: 7 })
  expect(await readTaskLog(d, 's1', 't1', 7)).toEqual({ source: 'transcript', data: '', next: 7 })
  expect(await readTaskLog(deps(), 's1', 't1', undefined)).toEqual({ source: 'none', data: '', next: 0 })
  expect(await readTaskLog(deps({ task: () => null }), 's1', 't1', undefined)).toEqual({ source: 'none', data: '', next: 0 })
})

readsIt('reads a log its command names by its place in the sources, and its own output without one', async () => {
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

readsIt("reads the item's own output, said as such, in place of a named log that is not there or is not this run's; none when it has none", async () => {
  const d = deps({ logs: () => [join(dir, 'later.log')], ownFile: () => join(dir, 'missing.output'), callOutput: () => 'started' })
  // The reader asked for the log at an offset into it: its own output is read from its start, and marked.
  expect(await readTaskLog(d, 's1', 't1', 4_000, 0)).toEqual({ source: 'transcript', data: 'started', next: 7, own: true })
  const there = join(dir, 'suite.log')
  await writeFile(there, 'another run\n')
  // Not one of the item's, and one the check refuses on the file as opened (another run wrote it): both read its own.
  const other = deps({ logs: () => [there], verify: () => null, callOutput: () => 'mine' })
  expect(await readTaskLog(other, 's1', 't1', undefined, 0)).toEqual({ source: 'transcript', data: 'mine', next: 4, own: true })
  const seen: number[] = []
  const rewritten = deps({ logs: () => [there], verify: () => (st) => (seen.push(st.size), null), callOutput: () => 'mine' })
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

readsIt('reads a named log where it really is: a link that points outside the allowed folders is not read', async () => {
  const secret = join(dir, 'secret.txt')
  const link = join(dir, 'run.log')
  await writeFile(secret, 'token\n')
  await symlink(secret, link)
  const real = await realpath(secret)
  const d = deps({ logs: () => [link], readable: (_s, path) => path !== real })
  expect(await readTaskLog(d, 's1', 't1', undefined, 0)).toEqual({ source: 'none', data: '', next: 0 })
  expect(await readTaskLog(deps({ logs: () => [link] }), 's1', 't1', undefined, 0)).toMatchObject({ source: 'file', data: 'token\n' })
})

it('never reads a file that turned into a link between the folder check and the open', async () => {
  await mkdir(join(dir, 'repo'))
  const allowed = await realpath(join(dir, 'repo'))
  const outside = join(dir, 'outside')
  await mkdir(outside)
  await writeFile(join(outside, 'secret.log'), 'token\n')
  const log = join(allowed, 'run.log')
  await writeFile(log, 'mine\n')
  // The check passes on the log as it was; in that moment the log becomes a link out of the allowed folder.
  let swapped = false
  const readable = async (_s: string, path: string): Promise<boolean> => {
    if (!swapped && path === log) {
      swapped = true
      await rm(log)
      await symlink(join(outside, 'secret.log'), log)
    }
    return path.startsWith(allowed + '/')
  }
  const d = deps({ logs: () => [log], readable, callOutput: () => 'own' })
  const read = await readTaskLog(d, 's1', 't1', undefined, 0)
  expect(swapped).toBe(true)
  expect(read.data).not.toContain('token')
  expect(read).toEqual({ source: 'transcript', data: 'own', next: 3, own: true })
})

it('never reads through a folder on the path that turned into a link between the check and the open', async () => {
  const allowed = join(dir, 'repo')
  await mkdir(join(allowed, 'out'), { recursive: true })
  const real = await realpath(allowed)
  const outside = join(dir, 'outside')
  await mkdir(outside)
  await writeFile(join(outside, 'run.log'), 'token\n')
  const log = join(real, 'out', 'run.log')
  await writeFile(log, 'mine\n')
  // The check passes; then the folder above the log is moved away and a link to another folder put in its place.
  let swapped = false
  const readable = async (_s: string, path: string): Promise<boolean> => {
    if (!swapped && path === log) {
      swapped = true
      await rename(join(real, 'out'), join(real, 'out-old'))
      await symlink(outside, join(real, 'out'))
    }
    return path.startsWith(real + '/')
  }
  const d = deps({ logs: () => [log], readable, callOutput: () => 'own' })
  const read = await readTaskLog(d, 's1', 't1', undefined, 0)
  expect(swapped).toBe(true)
  expect(read.data).not.toContain('token')
  expect(read).toMatchObject({ own: true })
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

readsIt('marks the bytes either side of the place read, so a log written over in place and grown past it is told apart', async () => {
  const log = join(dir, 'build.log')
  await writeFile(log, 'step 1 of 3\nstep 2 of 3\n')
  const d = deps({ logs: () => [log] })
  const first = await readTaskLog(d, 's1', 't1', undefined, 0)
  expect(first.mark).toBeTruthy()
  // Grown on: the bytes before the place are the ones read.
  await appendFile(log, 'step 3 of 3\n')
  const on = await readTaskLog(d, 's1', 't1', first.next, 0)
  expect(on).toMatchObject({ data: 'step 3 of 3\n', seam: first.mark })
  // Written over from its start and grown past the old place within one poll: the seam is not the last mark.
  await writeFile(log, 'run two: compiling everything\nrun two: linking\n')
  const over = await readTaskLog(d, 's1', 't1', on.next, 0)
  expect(over.seam).toBeDefined()
  expect(over.seam).not.toBe(on.mark)
})

readsIt("marks nothing below the run's first byte: a change to an earlier run's text changes none of this run's marks", async () => {
  const log = join(dir, 'append.log')
  const before = 'the last run: 3 failed in the payment suite\n'
  await writeFile(log, before + 'ok\n')
  // The run adds to the log from where it stood when it began.
  const d = deps({ logs: () => [log], verify: () => () => before.length })
  const first = await readTaskLog(d, 's1', 't1', undefined, 0)
  expect(first.data).toBe('ok\n')
  // At the run's first byte there is nothing of its own to mark.
  expect((await readTaskLog(d, 's1', 't1', before.length, 0)).seam).toBeUndefined()
  // An earlier run's text rewritten in place, the run's bytes untouched: its marks do not move.
  await writeFile(log, 'X'.repeat(before.length - 1) + '\n' + 'ok\n')
  const again = await readTaskLog(d, 's1', 't1', undefined, 0)
  expect(again.mark).toBe(first.mark)
  expect((await readTaskLog(d, 's1', 't1', first.next, 0)).seam).toBe(first.mark)
})

it("reads no file at all where the system cannot say where an open file is: the call's own result stands in", async () => {
  const log = join(dir, 'suite.log')
  const own = join(dir, 't1.output')
  await writeFile(log, 'ok 1\n')
  await writeFile(own, 'EXIT 0\n')
  const was = handles.pathOf
  handles.pathOf = async () => null
  try {
    const d = deps({ logs: () => [log], ownFile: () => own, callOutput: () => 'whole output' })
    expect(await readTaskLog(d, 's1', 't1', undefined, 0)).toEqual({ source: 'transcript', data: 'whole output', next: 12, own: true })
    expect(await readTaskLog(d, 's1', 't1', undefined)).toEqual({ source: 'transcript', data: 'whole output', next: 12 })
  } finally {
    handles.pathOf = was
  }
  expect(lsofName('p123\nf7\nn/private/tmp/claude-501/x/tasks/b1.output\n')).toBe('/private/tmp/claude-501/x/tasks/b1.output')
  expect(lsofName('')).toBeNull()
})

readsIt('gives up bytes a retry wrote over the same file while they were read, and reads the run\'s own output', async () => {
  const log = join(dir, 'gate.log')
  await writeFile(log, 'gate: 2 failed\n')
  const own = join(dir, 't1.output')
  await writeFile(own, 'EXIT 1\n')
  // The ended run's check passes on the file as opened; in that moment a retry truncates and rewrites the same file.
  let seen: { size: number; mtimeMs: number } | null = null
  const check = (st: { size: number; mtimeMs: number }): number | null => {
    if (!seen) {
      seen = { size: st.size, mtimeMs: st.mtimeMs }
      writeFileSync(log, 'retry: all passed, every suite\n')
      const later = new Date(Date.now() + 2_000)
      utimesSync(log, later, later)
      return 0
    }
    return st.size === seen.size && st.mtimeMs === seen.mtimeMs ? 0 : null
  }
  const d = deps({ logs: () => [log], ownFile: () => own, verify: () => check })
  const read = await readTaskLog(d, 's1', 't1', undefined, 0)
  expect(read.data).not.toContain('retry')
  expect(read).toMatchObject({ data: 'EXIT 1\n', own: true })
})

readsIt("takes the watch's count from bytes that were the run's for the whole read, or from none", async () => {
  const log = join(dir, 'suite.log')
  await writeFile(log, 'A: test 3 of 9\n')
  // The run's check passes on the file as opened; in that moment another run writes the log over with its own count.
  let first: { size: number; mtimeMs: number } | null = null
  const check = (st: { size: number; mtimeMs: number }): number | null => {
    if (!first) {
      first = { size: st.size, mtimeMs: st.mtimeMs }
      writeFileSync(log, 'B: test 8 of 9 ok\n')
      const later = new Date(Date.now() + 2_000)
      utimesSync(log, later, later)
      return 0
    }
    return st.size === first.size && st.mtimeMs === first.mtimeMs ? 0 : null
  }
  expect(await readTailChecked(log, () => true, check, 2_048)).toBe('')
  // Untouched, the same read gives the run's tail.
  expect(await readTailChecked(log, () => true, () => 0, 2_048)).toBe('B: test 8 of 9 ok\n')
})

readsIt('marks the end of a read from the very bytes it returns, and the seam from the bytes just before its place', async () => {
  const log = join(dir, 'long.log')
  await writeFile(log, 'x'.repeat(100) + 'tail of the first read\n')
  const d = deps({ logs: () => [log] })
  const first = await readTaskLog(d, 's1', 't1', undefined, 0)
  const sha = (b: Buffer): string => createHash('sha1').update(b).digest('base64url').slice(0, 12)
  expect(first.mark).toBe(sha(Buffer.from(first.data).subarray(-64)))
  await appendFile(log, 'more\n')
  const next = await readTaskLog(d, 's1', 't1', first.next, 0)
  expect(next).toMatchObject({ data: 'more\n', seam: first.mark })
})
