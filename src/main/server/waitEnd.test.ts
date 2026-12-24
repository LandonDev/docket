import { describe, expect, it } from 'vitest'
import type { AgentEvent, BackgroundTask } from '@shared/events'
import { STEER_MOVE_FLOOR_MS } from './steerMove'
import { LOOP_GRACE_MS, WaitEnds, endsWait, namesTask, readWait, waitEndedNote } from './waitEnd'

describe('readWait: a command that only waits', () => {
  it.each([
    ['sleep 240'],
    ['sleep 240; tail -3 x.log'],
    ['cd /tmp/w && sleep 60 && cat out.log | tail -n 5'],
    ['sleep 30; echo "now: $(date +%T)"; grep -c ok x.log 2>/dev/null'],
    ["bash -lc 'sleep 5; ls -la'"],
    ['sleep 90 # let it run\ntail -2 x.log 2>&1'],
    ["sleep 20; sed -n '1,40p' x.log"]
  ])('a sleep: %s', (command) => expect(readWait(command)).toBe('sleep'))

  it.each([
    ['until grep -q DONE x.log; do sleep 5; done'],
    ['until grep -qE "passed|failed" x.log; do sleep 5; done; tail -20 x.log'],
    ['while ! [ -f done.txt ]; do sleep 2; done'],
    ['for i in $(seq 1 60); do grep -q DONE x.log && break; sleep 5; done; tail -5 x.log'],
    ['while kill -0 4242 2>/dev/null; do sleep 1; done'],
    ['i=0; while [ $i -lt 9 ]; do i=$((i+1)); sleep 1; done'],
    ["timeout 600 bash -c 'until test -s out; do sleep 3; done'; cat out"]
  ])('a loop: %s', (command) => expect(readWait(command)).toBe('loop'))

  it.each([
    ['bun run build'],
    ['tail -3 x.log'],
    ['bun run build; sleep 5; tail x.log'],
    ['sleep 5; bun test'],
    ['sleep 5 && rm -rf out'],
    ['sleep 5; tail -3 x.log > y.log'],
    ['sleep 5; tail -3 x.log | tee y.log'],
    ['sleep 100 & tail x.log'],
    ['for i in 1 2 3; do curl -X POST http://localhost:1/x; sleep 5; done'],
    ['until curl -sf http://localhost:3000; do sleep 2; done'],
    ['until gh run view 1 | grep -q done; do sleep 9; done'],
    ['sleep 5; echo "$(rm x)"'],
    ['sleep 5; echo `rm x`'],
    ['sleep 5; kill 4242'],
    ['sleep 5; sed -i s/a/b/ x'],
    ['sleep 5; git push'],
    ['sleep 5; cat <<EOF\nx\nEOF'],
    ["bash -c 'sleep 5; bun test'"],
    ["sleep 5; echo 'open"]
  ])('work of its own, or not read whole: %s', (command) => expect(readWait(command)).toBeNull())
})

describe('namesTask', () => {
  const task = { id: 'b12ab34', command: 'cd /w && bun run gate > /tmp/w/gate.log 2>&1' }
  it.each([
    ['sleep 9; tail /tmp/claude/tasks/b12ab34.output', true],
    ['sleep 9; tail -3 /tmp/w/gate.log', true],
    ['cd /tmp/w; sleep 9; tail -3 gate.log', true],
    ['sleep 9; tail -3 /tmp/other/gate.log', false],
    ['sleep 9; tail -3 xgate.log', false],
    ['sleep 9; tail /tmp/claude/tasks/b12ab34x.output', false]
  ])('%s: %s', (wait, named) => expect(namesTask(wait, task)).toBe(named))
  it('a log written through tee', () => expect(namesTask('sleep 9; tail out/t.log', { id: 'b1', command: 'bun test 2>&1 | tee -a out/t.log' })).toBe(true))
})

describe('endsWait', () => {
  const a = { id: 'aaa', command: 'x > a.log' }
  const b = { id: 'bbb', command: 'y > b.log' }
  it('a wait that names the task ends with it, whatever else runs', () => expect(endsWait({ command: 'until grep -q D a.log; do sleep 5; done', kind: 'loop' }, a, [b])).toBe(true))
  it('one that names another task still running is left alone', () => {
    expect(endsWait({ command: 'sleep 60; tail b.log', kind: 'sleep' }, a, [b])).toBe(false)
    expect(endsWait({ command: 'sleep 60; tail a.log b.log', kind: 'sleep' }, a, [b])).toBe(false)
  })
  it('a plain sleep ends with the only task, not with one of two', () => {
    expect(endsWait({ command: 'sleep 60', kind: 'sleep' }, a, [])).toBe(true)
    expect(endsWait({ command: 'sleep 60', kind: 'sleep' }, a, [b])).toBe(false)
  })
  it('a loop that names no task is left alone', () => expect(endsWait({ command: 'until test -f z; do sleep 5; done', kind: 'loop' }, a, [])).toBe(false))
})

describe('WaitEnds', () => {
  const running: AgentEvent = { type: 'status', status: 'running' }
  const bash = (callId: string, command: string, extra: object = {}): AgentEvent => ({ type: 'tool-call', callId, name: 'Bash', input: { command, ...extra } })
  const result = (callId: string): AgentEvent => ({ type: 'tool-result', callId, output: '', isError: false })
  const task = (id: string, callId: string): BackgroundTask => ({ id, label: 'Build', kind: 'shell', startedAt: 0, callId })
  const build = task('t1', 'bg')
  /** A thread that started a build in the background, writing to b.log. */
  const started = (): WaitEnds => {
    const w = new WaitEnds()
    w.observe('T', running, [], 0)
    w.observe('T', bash('bg', 'bun run build > b.log', { run_in_background: true }), [], 0)
    w.observe('T', result('bg'), [build], 10)
    return w
  }

  it('the end of the task a wait names ends the wait: a sleep at once, a loop after its grace', () => {
    const w = started()
    // The harness lists the build with no command: it is known from the call.
    expect(w.observe('T', bash('s', 'sleep 240; tail -3 b.log'), [build], 100)).toEqual([])
    w.observe('T', bash('l', 'until grep -q DONE b.log; do sleep 5; done'), [build], 100)
    const due = w.settled('T', { task: build, status: 'completed' }, [build], 60_000)
    expect(due.map((d) => [d.callId, d.at])).toEqual([['s', 60_000], ['l', 60_000 + LOOP_GRACE_MS]])
    expect(due[0].task.command).toBe('bun run build > b.log')
    expect([w.take('T', 's'), w.take('T', 's')]).toEqual([true, false])
  })

  it('never before the harness lists the wait as a task', () => {
    const w = started()
    w.observe('T', bash('s', 'sleep 240'), [build], 100)
    expect(w.settled('T', { task: build, status: 'failed' }, [], 1_000)[0].at).toBe(100 + STEER_MOVE_FLOOR_MS)
  })

  it('a task that ended while the model wrote the wait counts; one it was already told of does not', () => {
    const w = started()
    expect(w.settled('T', { task: build, status: 'completed' }, [build], 200)).toEqual([])
    expect(w.observe('T', bash('s', 'sleep 240; tail b.log'), [], 300)).toHaveLength(1)
    w.observe('T', result('s'), [], 400)
    expect(w.observe('T', bash('s2', 'sleep 240; tail b.log'), [], 500)).toEqual([])
    // One that ended between turns woke the model itself.
    w.observe('T', { type: 'status', status: 'watching' }, [], 600)
    expect(w.settled('T', { task: build, status: 'completed' }, [], 700)).toEqual([])
    w.observe('T', running, [], 800)
    expect(w.observe('T', bash('s3', 'sleep 240; tail b.log'), [], 900)).toEqual([])
  })

  it('a session timer is no other work; a second task is, for a sleep that names none', () => {
    const w = started()
    w.observe('T', bash('s', 'sleep 240'), [build], 100)
    const cron: BackgroundTask = { id: 'cron:1', label: 'c', kind: 'other', startedAt: 0 }
    expect(w.settled('T', { task: build, status: 'completed' }, [build, cron], 9_000)).toHaveLength(1)
    expect(w.settled('T', { task: build, status: 'completed' }, [build, task('t2', 'x')], 9_000)).toEqual([])
  })

  it('a returned wait, a command with work of its own, a background one and a subagent call are never taken', () => {
    const w = started()
    w.observe('T', bash('gone', 'sleep 5'), [build], 0)
    w.observe('T', result('gone'), [build], 5_000)
    w.observe('T', bash('work', 'sleep 5; bun test > b.log'), [build], 0)
    w.observe('T', bash('back', 'sleep 240', { run_in_background: true }), [build], 0)
    w.observe('T', { ...bash('sub', 'sleep 240'), parentCallId: 'p' } as AgentEvent, [build], 0)
    expect(w.settled('T', { task: build, status: 'completed' }, [build], 9_000)).toEqual([])
  })
})

it('the note says what ended and how, with the end of its output, and no person in it', () => {
  const task: BackgroundTask = { id: 't1', label: 'Build the app', kind: 'shell', startedAt: 0 }
  expect(waitEndedNote({ task, status: 'failed' }, '')).toBe('Docket ended this wait early: background task t1 (Build the app) failed. The rest of this command did not run.')
  const long = waitEndedNote({ task, status: 'completed' }, Array.from({ length: 50 }, (_, i) => `line ${i}`).join('\n') + '\n')
  expect(long).toContain("finished. The rest of this command did not run. The end of the task's output:\nline 30\n")
  expect(long.endsWith('line 49')).toBe(true)
  expect(long).not.toMatch(/person|user|message/)
})
