import { describe, expect, it } from 'vitest'
import type { BackgroundTask, BackgroundWork } from './events'
import { BUSY_LINE_MAX, STALE_WATCH_MS, bareAgentId, busyLine, cutAtWord, isStaleWatch, waitLine, waitSubject, waitingOnLine, watchPhrase, watchSubject } from './watch'

// Unlabelled, so a lone task counts; `labelled` names one in the model's words.
const task = (kind: BackgroundTask['kind'], id: string = kind): BackgroundTask => ({ id, label: '', kind, startedAt: 0 })
const labelled = (label: string, kind: BackgroundTask['kind'] = 'shell'): BackgroundTask => ({ ...task(kind, label), label })
const bg = (over: Partial<BackgroundWork>): BackgroundWork => ({
  tasks: [],
  agents: [],
  batch: null,
  watchingSince: null,
  ...over
})

describe('watchPhrase', () => {
  it('is empty with nothing to wait on', () => {
    expect(watchPhrase(null)).toBe('')
    expect(watchPhrase(bg({}))).toBe('')
    expect(watchPhrase(bg({ batch: { out: 0, total: 3 } }))).toBe('')
  })

  it('counts each part, singular and plural', () => {
    expect(watchPhrase(bg({ batch: { out: 1, total: 3 } }))).toBe('a batch thread')
    expect(watchPhrase(bg({ batch: { out: 4, total: 7 } }))).toBe('4 batch threads')
    expect(watchPhrase(bg({ agents: ['a'] }))).toBe('a subagent')
    expect(watchPhrase(bg({ agents: ['a', 'b', 'c'] }))).toBe('3 subagents')
    expect(watchPhrase(bg({ tasks: [task('shell')] }))).toBe('a command')
    expect(watchPhrase(bg({ tasks: [task('shell', 'a'), task('shell', 'b')] }))).toBe('2 commands')
    expect(watchPhrase(bg({ tasks: [task('monitor')] }))).toBe('a monitor')
    expect(watchPhrase(bg({ tasks: [task('agent')] }))).toBe('a background agent')
    expect(watchPhrase(bg({ tasks: [task('workflow')] }))).toBe('a workflow')
    expect(watchPhrase(bg({ tasks: [task('cron')] }))).toBe('a wake-up')
    expect(watchPhrase(bg({ tasks: [task('other')] }))).toBe('a background task')
  })

  it('names one task alone by its label, and counts it beside anything else', () => {
    expect(watchPhrase(bg({ tasks: [labelled('  Sleep 45 seconds in the background ')] }))).toBe('Sleep 45 seconds in the background')
    expect(watchPhrase(bg({ tasks: [labelled('serve the app')], agents: ['a'] }))).toBe('a subagent, a command')
    expect(watchPhrase(bg({ tasks: [labelled('serve the app')], batch: { out: 1, total: 2 } }))).toBe('a batch thread, a command')
    expect(watchPhrase(bg({ tasks: [labelled('serve the app')], batch: { out: 0, total: 2 } }))).toBe('serve the app')
    expect(watchPhrase(bg({ tasks: [labelled('a'), labelled('b')] }))).toBe('2 commands')
    expect(watchSubject(bg({ tasks: [labelled('tail the log', 'monitor')] }))).toBe('tail the log')
  })

  it('orders batch, subagents, then the task kinds', () => {
    const all = bg({
      batch: { out: 2, total: 5 },
      agents: ['x', 'y', 'z'],
      tasks: [task('other'), task('cron'), task('monitor'), task('shell'), task('workflow'), task('agent')]
    })
    expect(watchPhrase(all)).toBe(
      '2 batch threads, 3 subagents, a command, a monitor, a background agent, a workflow, a wake-up, a background task'
    )
    expect(watchPhrase(bg({ agents: ['a', 'b', 'c'], tasks: [task('monitor')] }))).toBe('3 subagents, a monitor')
  })
})

describe('isStaleWatch', () => {
  const now = 10 * STALE_WATCH_MS
  it('is true only for a watching thread past the threshold', () => {
    const old = bg({ watchingSince: now - STALE_WATCH_MS - 1 })
    expect(isStaleWatch({ status: 'watching', background: old }, now)).toBe(true)
    expect(isStaleWatch({ status: 'watching', background: bg({ watchingSince: now - STALE_WATCH_MS }) }, now)).toBe(false)
    expect(isStaleWatch({ status: 'idle', background: old }, now)).toBe(false)
    expect(isStaleWatch({ status: 'watching', background: bg({}) }, now)).toBe(false)
    expect(isStaleWatch({ status: 'watching', background: null }, now)).toBe(false)
  })

  it("is never true while live subagents or a master's batch carry the wait", () => {
    const since = now - STALE_WATCH_MS - 1
    const tasks = [task('monitor')]
    expect(isStaleWatch({ status: 'watching', background: bg({ watchingSince: since, tasks, agents: ['c'] }) }, now)).toBe(false)
    expect(isStaleWatch({ status: 'watching', background: bg({ watchingSince: since, tasks, batch: { out: 1, total: 2 } }) }, now)).toBe(false)
    expect(isStaleWatch({ status: 'watching', background: bg({ watchingSince: since, batch: { out: 0, total: 2 } }) }, now)).toBe(false)
  })
})

describe('watchSubject', () => {
  it('is the phrase, else the batch steps, else background work', () => {
    expect(watchSubject(bg({ agents: ['a'] }))).toBe('a subagent')
    expect(watchSubject(bg({ batch: { out: 0, total: 3 } }))).toBe("the batch's steps")
    expect(watchSubject(bg({}))).toBe('background work')
    expect(watchSubject(null)).toBe('background work')
  })
})

describe('a subagent by its title', () => {
  const titles: Record<string, string> = {
    a: 'Review the payment flow',
    long: 'Audit every caller of the gateway forward path for missing deadlines and retries'
  }
  const titleOf = (id: string) => titles[id]

  it('names one subagent alone by its title, and counts it beside anything else', () => {
    expect(watchPhrase(bg({ agents: ['a'] }), titleOf)).toBe('Review the payment flow')
    expect(watchSubject(bg({ agents: ['a'] }), titleOf)).toBe('Review the payment flow')
    expect(watchPhrase(bg({ agents: ['nobody'] }), titleOf)).toBe('a subagent')
    expect(watchPhrase(bg({ agents: ['a'], tasks: [task('shell')] }), titleOf)).toBe('a subagent, a command')
    expect(watchPhrase(bg({ agents: ['a'], batch: { out: 1, total: 2 } }), titleOf)).toBe('a batch thread, a subagent')
    expect(watchPhrase(bg({ agents: ['a', 'long'] }), titleOf)).toBe('2 subagents')
  })

  it('reads a cross-host id by its bare session id', () => {
    expect(bareAgentId('env_AbC-12_x:a')).toBe('a')
    expect(bareAgentId('a')).toBe('a')
    expect(watchPhrase(bg({ agents: ['env_box:a'] }), titleOf)).toBe('Review the payment flow')
  })

  it('waits on one agent by title, several by the first and a count', () => {
    expect(waitSubject(['a'], titleOf)).toBe('Review the payment flow')
    expect(waitSubject(['nobody'], titleOf)).toBe('a subagent')
    expect(waitSubject(['a'])).toBe('a subagent')
    // Several: the first with a known title, the rest counted; counted whole while no title is known.
    expect(waitSubject(['a', 'nobody'], titleOf)).toBe('Review the payment flow and 1 more')
    expect(waitSubject(['nobody', 'nobody2'], titleOf)).toBe('2 subagents')
    expect(waitLine(['a'], titleOf)).toBe('Waiting on Review the payment flow')
    expect(waitLine(['a', 'b', 'c'], titleOf)).toMatch(/^Waiting on .+ and 2 more$/)
  })

  it('cuts a long title at a word with an ellipsis', () => {
    expect(waitSubject(['long'], titleOf)).toBe('Audit every caller of the gateway forward path…')
    expect(waitSubject(['long'], titleOf).length).toBeLessThanOrEqual(48)
    expect(cutAtWord('short', 48)).toBe('short')
    expect(cutAtWord('x'.repeat(60), 48)).toBe(`${'x'.repeat(47)}…`)
  })
})

describe('busyLine', () => {
  const run = (label: string, startedAt: number, over: Partial<BackgroundTask> = {}): BackgroundTask => ({ id: label, label, kind: 'shell', startedAt, ...over })
  const titles = (id: string): string | undefined => ({ a: 'Council Opus on the frame r1', b: 'Council Sol on the frame r1' })[id]

  it('says what one command runs, its first verb turned, and since when', () => {
    expect(busyLine(bg({ tasks: [run('Run the commit-tier gate', 500)] }))).toEqual({ line: 'Running the commit-tier gate', since: 500, item: 'Run the commit-tier gate' })
    expect(busyLine(bg({ tasks: [run('Waiting for test.log', 9)] })).line).toBe('Waiting for test.log')
    expect(busyLine(bg({ tasks: [run('Whole suite then bundle check', 9)] })).line).toBe('Running whole suite then bundle check')
  })

  it('names the oldest item doing work and counts the rest', () => {
    const tasks = [run('Wait for the gate to finish', 1), run('package-local run milestones and failures', 2, { command: 'tail -f /tmp/local.log' }), run('Run the commit-tier gate', 3)]
    expect(busyLine(bg({ tasks }))).toEqual({ line: 'Running the commit-tier gate and 2 more', since: 3, item: 'Run the commit-tier gate' })
  })

  it('never leads with Watching: a model\'s "Watch" label reads as a follow or a wait', () => {
    expect(busyLine(bg({ tasks: [run('Watch the build log', 1)] })).line).toBe('Following the build log')
    expect(busyLine(bg({ tasks: [run('Watch for the deploy to finish', 1)] })).line).toBe('Waiting for the deploy to finish')
    expect(busyLine(bg({ tasks: [run('Watching CI', 1)] })).line).toBe('Following CI')
  })

  it('leads with the item that went quiet or never started, with its times', () => {
    const quiet = run('Run the build', 2, { life: { lastOutputAt: 60, quietSince: 60 } })
    expect(busyLine(bg({ tasks: [run('Run the gate', 1), quiet], agents: ['a'] }))).toEqual({ line: 'Running the build and 2 more', since: 2, item: 'Run the build', quietSince: 60, lastOutputAt: 60 })
    const never = run('Run the build', 2, { life: { quietSince: 2 } })
    expect(busyLine(bg({ tasks: [never] }))).toEqual({ line: 'Running the build', since: 2, item: 'Run the build', quietSince: 2, neverPrinted: true })
    const unstarted = run("Read the run's final reply", 2, { life: { notStarted: true } })
    expect(busyLine(bg({ tasks: [unstarted] }))).toEqual({ line: "Not started: read the run's final reply", since: 2, item: "Read the run's final reply", notStarted: true })
  })

  it('names the first subagent by title and counts the others', () => {
    expect(busyLine(bg({ agents: ['a', 'b'], watchingSince: 7 }), titles)).toEqual({ line: 'Waiting on Council Opus on the frame r1 and 1 more', since: 7 })
    expect(busyLine(bg({ agents: ['a'] }), titles)).toEqual({ line: 'Waiting on Council Opus on the frame r1' })
    expect(busyLine(bg({ agents: ['x', 'y', 'z'] })).line).toBe('Waiting on 3 subagents')
    expect(busyLine(bg({ agents: ['a'], tasks: [run('Wait for B', 1)] }), titles).line).toBe('Waiting on Council Opus on the frame r1 and 1 more')
    expect(waitingOnLine(['a', 'b'], titles)).toBe('Waiting on Council Opus on the frame r1 and 1 more')
  })

  it('a wait on its agents says how many of them have not started', () => {
    expect(waitingOnLine(['a', 'b'], titles, 1)).toBe('Waiting on Council Opus on the frame r1 and 1 more, 1 queued')
    expect(waitingOnLine(['a', 'b'], titles, 2)).toBe('Waiting on Council Opus on the frame r1 and 1 more, 2 queued')
    // One agent alone: the word is enough.
    expect(waitingOnLine(['a'], titles, 1)).toBe('Waiting on Council Opus on the frame r1, queued')
    expect(waitingOnLine(['x', 'y', 'z'], undefined, 2)).toBe('Waiting on 3 subagents, 2 queued')
    expect(waitingOnLine(['x'], undefined, 1)).toBe('Waiting on a subagent, queued')
    // None queued says nothing of the queue, and the count never passes the agents waited on.
    expect(waitingOnLine(['a', 'b'], titles, 0)).toBe('Waiting on Council Opus on the frame r1 and 1 more')
    expect(waitingOnLine(['x', 'y'], undefined, 9)).toBe('Waiting on 2 subagents, 2 queued')
    // The count keeps its place when the title is long: the title is cut, never the tail.
    const long = waitingOnLine(['l', 'm', 'n'], () => 'A very long title that says a great deal about the review of the payment flow and its many failure cases', 2)
    expect(long.length).toBeLessThanOrEqual(BUSY_LINE_MAX)
    expect(long.endsWith(' and 2 more, 2 queued')).toBe(true)
  })

  it("counts a master's threads, then says its steps", () => {
    expect(busyLine(bg({ batch: { out: 3, total: 7 } })).line).toBe('Waiting on 3 of 7 threads')
    expect(busyLine(bg({ batch: { out: 3, total: 7 }, tasks: [run('Watch the box', 1)] })).line).toBe('Waiting on 3 of 7 threads and 1 more')
    expect(busyLine(bg({ batch: { out: 0, total: 7 } })).line).toBe("Waiting on the batch's steps")
    expect(busyLine(bg({})).line).toBe('Waiting on background work')
  })

  it('never passes the cap, and cuts at a word', () => {
    const long = 'Run the whole suite, the build and the bundle check on the rebased tree, then the real-window proof on that build'
    const { line } = busyLine(bg({ tasks: [run(long, 1), run('Wait for it', 2)] }))
    expect(line.length).toBeLessThanOrEqual(BUSY_LINE_MAX)
    expect(line.endsWith('… and 1 more')).toBe(true)
  })
})
