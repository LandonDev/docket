import { describe, expect, it } from 'vitest'
import { estimateIn, kindOf, familyOf, minutesIn, stripEstimate, tierOf, whoOf } from './kinds'
import { foldRefusal, foldReviewer, foldTrack, landedOk, newTrack, reviewAsk, reviewRound, sawWork, STALE_MS, workedAt, type Track, type TrackFact } from './track'

const MIN = 60_000
const T0 = 1_000_000_000_000

/** A thread played by hand: each call folds one row a minute offset from the start. */
function play(): { t: Track; facts: TrackFact[]; at(minute: number, e: Record<string, unknown>): TrackFact[] } {
  const t = newTrack()
  const facts: TrackFact[] = []
  return {
    t,
    facts,
    at(minute, e) {
      const got = foldTrack(t, e as never, T0 + minute * MIN)
      facts.push(...got)
      return got
    }
  }
}
const create = (callId: string, subject: string) => ({ type: 'tool-call', callId, name: 'TaskCreate', input: { subject } })
const created = (callId: string, n: number) => ({ type: 'tool-result', callId, output: `Task #${n} created successfully` })
const update = (callId: string, taskId: string, status: string) => ({ type: 'tool-call', callId, name: 'TaskUpdate', input: { taskId, status } })
const status = (s: string) => ({ type: 'status', status: s })

function threeSteps(): ReturnType<typeof play> {
  const p = play()
  p.at(0, { type: 'user-text', text: 'x'.repeat(900) })
  p.at(0, status('running'))
  p.at(1, create('c1', 'Read the board code'))
  p.at(1, created('c1', 1))
  p.at(1, create('c2', 'Build the estimator'))
  p.at(1, created('c2', 2))
  p.at(1, create('c3', '/sol-loop review, then land'))
  p.at(1, created('c3', 3))
  return p
}

describe('kinds', () => {
  it('reads a step kind from its name, a build when nothing says otherwise', () => {
    expect(kindOf('Build the estimator')).toBe('build')
    expect(kindOf('/sol-loop with gpt-6.2-sol; land only on approval')).toBe('review')
    expect(kindOf('Land with merge_branch')).toBe('land')
    expect(kindOf('Running the e2e proof')).toBe('proof')
    expect(kindOf('Docs and the journal line')).toBe('docs')
    expect(kindOf('Reading the board code')).toBe('read')
  })

  it('reads a model family', () => {
    expect(familyOf('claude-fable-5-2')).toBe('fable')
    expect(familyOf('claude-opus-5-5')).toBe('opus')
    expect(familyOf('gpt-6.2-sol')).toBe('gpt')
    expect(familyOf('muse-wonder-1.0')).toBe('muse')
    // agy's models keep their Gemini names: one family, kept apart by its harness.
    expect(familyOf('gemini-4-carbon')).toBe('gemini')
    expect(familyOf('gemini-3.8-flash')).toBe('gemini')
    expect(whoOf({ model: 'gemini-4-argon', provider: 'antigravity', threadType: 'implementation' })).toEqual({
      type: 'implementation',
      family: 'gemini',
      tier: 'default/gemini-4-argon',
      batch: false,
      harness: 'antigravity'
    })
  })

  it('keeps a subagent by its role, in no batch of its own whatever the thread above it is in', () => {
    expect(whoOf({ model: 'claude-opus-5-5', provider: 'claude', threadType: null, parentId: 'p', agentType: 'explorer', masterId: 'm' })).toEqual({
      type: 'agent-explorer',
      family: 'opus',
      tier: 'default/opus-5-5',
      batch: false,
      harness: 'claude',
      sub: true
    })
    // One spawned with no role named is an implementer, as the registry makes it.
    expect(whoOf({ model: 'gpt-5.5', parentId: 'p' }).type).toBe('agent-implementer')
  })
})

describe('the worked clock where the work stopped', () => {
  it('stops half an hour past the last sign of life when a status ends a silent stretch', () => {
    const p = threeSteps()
    // The last row the work wrote is at minute 1. Nine hours later a status sets it right: a harness that died.
    p.at(540, status('idle'))
    expect(p.t.worked).toBe(1 * MIN + STALE_MS)
  })

  it('counts the whole stretch when the work itself ends it, however long it was silent', () => {
    const p = threeSteps()
    // A two-hour wait on a subagent ends with its result: work to the end.
    p.at(120, created('c9', 9))
    p.at(121, status('idle'))
    expect(p.t.worked).toBe(121 * MIN)
  })

  it('takes a status as the end of work only past the stale time, and a message never', () => {
    const p = threeSteps()
    p.at(30, status('watching'))
    expect(p.t.worked).toBe(30 * MIN)
    // A message into a long silent wait (a subagent's rows are not the thread's own) is no sign it had stopped.
    const q = threeSteps()
    q.at(200, { type: 'user-text', text: 'a steer' })
    expect(q.t.worked).toBe(200 * MIN)
  })

  it('sets right what a message counted when the status after it finds the stretch stale', () => {
    const p = threeSteps()
    // The work's last row is at minute 1. A steer at 65 counts its stretch whole; the idle at 125 finds no work
    // since minute 1 and leaves the clock half an hour past it.
    p.at(65, { type: 'user-text', text: 'a steer into a thread whose harness had died' })
    expect(p.t.worked).toBe(65 * MIN)
    p.at(125, status('idle'))
    expect(p.t.worked).toBe(1 * MIN + STALE_MS)
    // With work after the steer, the steer's stretch stands.
    const q = threeSteps()
    q.at(65, { type: 'user-text', text: 'a steer into a long wait' })
    q.at(70, created('c9', 9))
    q.at(71, status('idle'))
    expect(q.t.worked).toBe(71 * MIN)
  })

  it('never gives a stretch twice: a message, then the status that ends it', () => {
    const p = threeSteps()
    // The work's last row is at minute 1; a status at 100 stops the clock at 31, and one at 300 adds nothing.
    p.at(100, status('running'))
    expect(p.t.worked).toBe(1 * MIN + STALE_MS)
    p.at(300, status('idle'))
    expect(p.t.worked).toBe(1 * MIN + STALE_MS)
    // A thread that turns to working again shows life by that: the next half hour counts.
    const q = threeSteps()
    q.at(10, status('waiting'))
    q.at(500, status('running'))
    q.at(900, status('idle'))
    expect(q.t.worked).toBe(10 * MIN + STALE_MS)
  })

  it('knows the last sign of life from a row the fold never saw: told by the host, or carried by a stored row', () => {
    const live = threeSteps()
    sawWork(live.t, T0 + 100 * MIN)
    live.at(200, status('idle'))
    expect(live.t.worked).toBe(100 * MIN + STALE_MS)
    const stored = threeSteps()
    stored.at(200, { ...status('idle'), prev: T0 + 190 * MIN })
    expect(stored.t.worked).toBe(200 * MIN)
  })
})

describe('a review round from a status line', () => {
  it('reads the round from the first wording and from the plain words the review skills post now', () => {
    expect(reviewRound('Review round 2 of 5: fixing')).toEqual({ round: 2, cap: 5 })
    expect(reviewRound('Sol round 3')).toEqual({ round: 3, cap: null })
    expect(reviewRound('In review: a reviewer is reading the change')).toEqual({ round: null, cap: null })
    expect(reviewRound('In review, second pass: fixing two things the reviewer found')).toEqual({ round: 2, cap: null })
    expect(reviewRound('In review, third pass on the live output view')).toEqual({ round: 3, cap: null })
    expect(reviewRound('In review, pass 4: one thing left')).toEqual({ round: 4, cap: null })
    expect(reviewRound('Reviewed and ready to merge')).toBe('over')
    expect(reviewRound('Review ended with two things left, written in my final message')).toBe('over')
    expect(reviewRound('Reviewed round 2 and ready to merge')).toBe('over')
    // A line that only speaks of a review names no round, and one that begins "Reviewed" ends nothing by that alone.
    expect(reviewRound('The estimator is built; the review is next')).toBeNull()
    expect(reviewRound('Round 2 of the tests')).toBeNull()
    expect(reviewRound('Reviewed the logs; tests are next')).toBeNull()
    expect(reviewRound('Reviewed the logs to see whether it is ready to merge')).toBeNull()
    expect(reviewRound('In review: running round 1 of tests')).toEqual({ round: null, cap: null })
    // The pass is named before the colon: a sentence that speaks of another pass after it names none.
    expect(reviewRound('In review: fixing what the second pass found')).toEqual({ round: null, cap: null })
  })

  it('times each round from the plain words, the last one too when the review is said over', () => {
    const p = threeSteps()
    p.at(10, { type: 'status-update', line: 'In review: a reviewer is reading the change' })
    expect(p.t.review).toMatchObject({ round: 1 })
    expect(p.at(22, { type: 'status-update', line: 'In review, second pass: fixing two things' })).toEqual([{ fact: 'round', took: 12 * MIN, at: T0 + 22 * MIN }])
    // More said of the second pass, with no pass named: the round stands, and nothing is timed twice.
    expect(p.at(25, { type: 'status-update', line: 'In review: one thing left of what the reviewer found' })).toEqual([])
    expect(p.t.review).toMatchObject({ round: 2, worked: 22 * MIN })
    expect(p.at(30, { type: 'status-update', line: 'Reviewed and ready to merge' })).toEqual([{ fact: 'round', took: 8 * MIN, at: T0 + 30 * MIN }])
    expect(p.t.review).toBeNull()
  })
})

describe('a run own minutes and the words that asked for them', () => {
  it('sums the minutes first said for each step, whatever they were renamed to after', () => {
    const p = play()
    p.at(0, { type: 'user-text', text: 'x'.repeat(900) })
    p.at(0, status('running'))
    p.at(1, create('c1', 'Build a (10m)'))
    p.at(1, created('c1', 1))
    p.at(1, create('c2', 'Build b (20m)'))
    p.at(1, created('c2', 2))
    p.at(2, update('u1', '1', 'in_progress'))
    // Renamed with what is left: the run's own minutes stay what was first said.
    p.at(8, { type: 'tool-call', callId: 'r1', name: 'TaskUpdate', input: { taskId: '1', subject: 'Build a (2m)' } })
    p.at(10, update('u2', '1', 'completed'))
    p.at(10, update('u3', '2', 'in_progress'))
    p.at(50, update('u4', '2', 'completed'))
    p.at(51, { type: 'turn-complete' })
    const [run] = p.at(51, status('idle'))
    expect(run).toMatchObject({ fact: 'run', first: true, said: 30 * MIN, words: 1, took: 51 * MIN })
  })

  it('says nothing of a run own minutes unless every step had some: a step with none makes the run longer than what was said', () => {
    const p = play()
    p.at(0, { type: 'user-text', text: 'x'.repeat(900) })
    p.at(0, status('running'))
    p.at(1, create('c1', 'Build a (10m)'))
    p.at(1, created('c1', 1))
    p.at(1, create('c2', 'Build b'))
    p.at(1, created('c2', 2))
    for (const id of ['1', '2']) p.at(11, update(`d${id}`, id, 'completed'))
    const [run] = p.at(21, status('idle'))
    expect(run).toMatchObject({ fact: 'run', clean: true })
    expect((run as { said?: number }).said).toBeUndefined()
  })

  it('carries on each run which words asked the thread for its minutes, as the host set them, and whether it is the first', () => {
    const p = play()
    // The host notes the version as it sends the instructions (host.ts `asked`): the rows do not hold them.
    p.t.words = 2
    p.at(0, { type: 'user-text', text: 'Build it.' })
    p.at(0, status('running'))
    const [first] = p.at(9, status('idle'))
    expect(first).toMatchObject({ first: true, words: 2 })
    p.at(20, { type: 'user-text', chars: 40 })
    p.at(20, status('running'))
    const [later] = p.at(25, status('idle'))
    expect(later).toMatchObject({ first: false, words: 2 })
    expect(newTrack().words).toBe(1)
  })
})

describe('whose lengths a thread is kept with', () => {
  it('names the effort and the version under the family', () => {
    expect(tierOf('claude-opus-5-5', 'high')).toBe('high/opus-5-5')
    expect(tierOf('claude-fable-5-2[1m]', 'xhigh')).toBe('xhigh/fable-5-2')
    expect(tierOf('gpt-6.2-sol', null)).toBe('default/gpt-6.2-sol')
    expect(whoOf({ model: 'gpt-6.2-sol', reasoning: 'high', provider: 'codex', masterId: 'm' })).toEqual({ type: 'chat', family: 'gpt', tier: 'high/gpt-6.2-sol', batch: true, harness: 'codex' })
    expect(whoOf({ threadType: 'chat', isMaster: true })).toMatchObject({ type: 'chat', master: true, batch: false })
  })
})

describe('the track', () => {
  it('makes a step of each task, with its kind', () => {
    const { t } = threeSteps()
    expect(t.steps.map((s) => [s.name, s.kind, s.status])).toEqual([
      ['Read the board code', 'read', 'pending'],
      ['Build the estimator', 'build', 'pending'],
      ['/sol-loop review, then land', 'review', 'pending']
    ])
    expect(t.run).toMatchObject({ startedAt: T0, brief: 900, peak: 3 })
  })

  it('stamps when a step began and reports what it took when it ends', () => {
    const p = threeSteps()
    p.at(2, update('u1', '1', 'in_progress'))
    const got = p.at(9, update('u2', '1', 'completed'))
    expect(got).toEqual([{ fact: 'step', kind: 'read', took: 7 * MIN, at: T0 + 9 * MIN, position: 0, total: 3 }])
    expect(p.t.steps[0]).toMatchObject({ status: 'completed', took: 7 * MIN, beganAt: T0 + 2 * MIN })
  })

  it('stops the worked clock while the thread does not work', () => {
    const p = threeSteps()
    p.at(2, update('u1', '2', 'in_progress'))
    p.at(10, status('error'))
    // Three hours stopped on a limit, then on again.
    p.at(190, status('running'))
    const got = p.at(200, update('u2', '2', 'completed'))
    expect(got[0]).toMatchObject({ fact: 'step', took: 18 * MIN })
    expect(workedAt(p.t, T0 + 205 * MIN)).toBe(25 * MIN)
  })

  it('counts watching as work, and waiting on his answer as none', () => {
    const p = threeSteps()
    p.at(5, status('watching'))
    p.at(15, status('running'))
    p.at(20, status('waiting'))
    p.at(50, status('running'))
    expect(workedAt(p.t, T0 + 50 * MIN)).toBe(20 * MIN)
  })

  it('ends a run when the thread comes to rest, clean when no step is left open', () => {
    const p = threeSteps()
    for (const [i, id] of ['1', '2', '3'].entries()) {
      p.at(2 + i * 10, update(`a${id}`, id, 'in_progress'))
      p.at(10 + i * 10, update(`b${id}`, id, 'completed'))
    }
    p.at(31, { type: 'turn-complete' })
    const got = p.at(31, status('idle'))
    expect(got).toEqual([{ fact: 'run', first: true, words: 1, turned: true, startedAt: T0, took: 31 * MIN, wall: 31 * MIN, at: T0 + 31 * MIN, tasks: 3, brief: 900, steers: 0, rounds: 0, heldLandings: 0, clean: true }])
    expect(p.t.run).toBeNull()
  })

  it('keeps a run that stopped with steps open, and goes on with it when the thread is resumed', () => {
    const p = threeSteps()
    p.at(2, update('u1', '1', 'in_progress'))
    p.at(8, status('idle'))
    expect(p.facts.at(-1)).toMatchObject({ fact: 'run', clean: false })
    p.at(20, { type: 'user-text', text: 'continue' })
    p.at(20, status('running'))
    expect(p.t.run?.startedAt).toBe(T0)
    expect(p.t.steps).toHaveLength(3)
    expect(workedAt(p.t, T0 + 25 * MIN)).toBe(13 * MIN)
  })

  it('begins a new run, with a clean list, at a message after a finished one', () => {
    const p = threeSteps()
    for (const id of ['1', '2', '3']) p.at(5, update(`b${id}`, id, 'completed'))
    p.at(6, status('idle'))
    p.at(60, { type: 'user-text', text: 'one more thing' })
    expect(p.t.run).toMatchObject({ startedAt: T0 + 60 * MIN, brief: 14 })
    expect(p.t.steps).toEqual([])
    expect(p.t.worked).toBe(0)
  })

  it('counts a message that reaches a working thread as a steer, not a new run', () => {
    const p = threeSteps()
    p.at(4, { type: 'user-text', text: 'also do this' })
    expect(p.t.run).toMatchObject({ startedAt: T0, steers: 1 })
  })

  it('takes the minutes a task name ends with as the thread own estimate, and keeps the name clean', () => {
    const p = play()
    p.at(0, { type: 'user-text', text: 'go' })
    p.at(0, status('running'))
    p.at(1, { type: 'tool-call', callId: 'c1', name: 'TaskCreate', input: { subject: 'Read the board code (5m)', activeForm: 'Reading the board code' } })
    p.at(1, created('c1', 1))
    p.at(1, create('c2', 'Build the estimator (1h 30m)'))
    p.at(1, created('c2', 2))
    p.at(1, create('c3', 'Land'))
    p.at(1, created('c3', 3))
    expect(p.t.steps.map((s) => [s.name, s.est?.minutes])).toEqual([
      ['Reading the board code', 5],
      ['Build the estimator', 90],
      ['Land', undefined]
    ])
    expect(p.t.estimatedAt).toBe(T0 + 1 * MIN)
  })

  it('judges an estimate from when it was said, and takes a rename as a new one for what is left', () => {
    const p = play()
    p.at(0, { type: 'user-text', text: 'go' })
    p.at(0, status('running'))
    p.at(1, create('c1', 'Build the estimator (5m)'))
    p.at(1, created('c1', 1))
    p.at(2, update('u1', '1', 'in_progress'))
    // Six minutes in it says there are twenty left: a rename, with no change of state.
    p.at(8, { type: 'tool-call', callId: 'u2', name: 'TaskUpdate', input: { taskId: '1', subject: 'Build the estimator (20m)' } })
    expect(p.t.steps[0]).toMatchObject({ name: 'Build the estimator', status: 'in_progress', began: 2 * MIN, est: { minutes: 20, worked: 8 * MIN } })
    expect(p.t.estimatedAt).toBe(T0 + 8 * MIN)
    // The step sample keeps the whole fourteen minutes; the estimate is judged on the eight after it was said.
    const got = p.at(16, update('u3', '1', 'completed'))
    expect(got[0]).toMatchObject({ fact: 'step', took: 14 * MIN, est: 20 * MIN, estTook: 8 * MIN })
  })

  it('marks minutes that took the place of earlier ones as a restatement, counts them, and says so when the step is judged', () => {
    const p = threeSteps()
    p.at(2, { type: 'tool-call', callId: 'e1', name: 'TaskUpdate', input: { taskId: '1', subject: 'Read the board code (10m)' } })
    p.at(2, { type: 'tool-call', callId: 's1', name: 'TaskUpdate', input: { taskId: '1', status: 'in_progress' } })
    // A first estimate is no restatement.
    expect(p.t.steps[0].est).toEqual({ minutes: 10, worked: 2 * MIN, at: T0 + 2 * MIN })
    expect(p.t.run?.restates).toBeUndefined()
    p.at(8, { type: 'tool-call', callId: 'e2', name: 'TaskUpdate', input: { taskId: '1', subject: 'Read the board code (20m left)' } })
    expect(p.t.steps[0].est).toEqual({ minutes: 20, worked: 8 * MIN, at: T0 + 8 * MIN, re: true, left: true })
    expect(p.t.steps[0].name).toBe('Read the board code')
    expect(p.t.run?.restates).toBe(1)
    // The same minutes again change nothing; the step's end judges the restatement from when it was said.
    p.at(9, { type: 'tool-call', callId: 'e3', name: 'TaskUpdate', input: { taskId: '1', subject: 'Read the board code (20m left)' } })
    expect(p.t.run?.restates).toBe(1)
    const [fact] = p.at(30, { type: 'tool-call', callId: 'd1', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } })
    expect(fact).toMatchObject({ fact: 'step', est: 20 * MIN, estTook: 22 * MIN, re: true, words: 1 })
  })

  it('takes minutes newly said to be what is left as said again, whatever the number, and an echo of them as nothing', () => {
    const p = threeSteps()
    p.at(2, { type: 'tool-call', callId: 'e1', name: 'TaskUpdate', input: { taskId: '1', status: 'in_progress', subject: 'Read the board code (10m)' } })
    // Seven minutes in it says ten are left: the same number, and a new estimate from now.
    p.at(9, { type: 'tool-call', callId: 'e2', name: 'TaskUpdate', input: { taskId: '1', subject: 'Read the board code (10m left)' } })
    expect(p.t.steps[0].est).toEqual({ minutes: 10, worked: 9 * MIN, at: T0 + 9 * MIN, re: true, left: true })
    expect(p.t.run?.restates).toBe(1)
    // The same words again reset nothing: a list written whole says them at every call.
    p.at(12, { type: 'tool-call', callId: 'e3', name: 'TaskUpdate', input: { taskId: '1', subject: 'Read the board code (10m left)' } })
    expect(p.t.steps[0].est).toMatchObject({ worked: 9 * MIN })
    expect(p.t.run?.restates).toBe(1)
    const q = play()
    q.at(0, { type: 'user-text', text: 'go' })
    q.at(0, status('running'))
    const plan = (name: string) => ({ type: 'tool-call', callId: `p${name.length}${Math.random()}`, name: 'update_plan', input: { plan: [{ step: name, status: 'in_progress' }] } })
    q.at(1, plan('Build a (10m)'))
    q.at(8, plan('Build a (10m left)'))
    q.at(9, plan('Build a (10m left)'))
    q.at(10, plan('Build a (10m left)'))
    expect(q.t.steps[0].est).toMatchObject({ minutes: 10, worked: 8 * MIN, re: true, left: true })
    expect(q.t.run?.restates).toBe(1)
  })

  it('renames a task by a call that carries its new name and no status: the list and the estimate say one thing', () => {
    const p = threeSteps()
    p.at(2, { type: 'tool-call', callId: 'e1', name: 'TaskUpdate', input: { taskId: '1', status: 'in_progress', subject: 'Parse (10m)' } })
    p.at(6, { type: 'tool-call', callId: 'e2', name: 'TaskUpdate', input: { taskId: '1', subject: 'Parse large inputs (4m left)' } })
    expect(p.t.steps[0]).toMatchObject({ name: 'Parse large inputs', status: 'in_progress', est: { minutes: 4, re: true, left: true } })
    expect(p.t.todo.list[0]).toEqual({ status: 'in_progress', name: 'Parse large inputs (4m left)' })
    // Where a call names the task two ways, the estimate is read from the name the list takes (its active form).
    const q = play()
    q.at(0, { type: 'user-text', text: 'go' })
    q.at(0, status('running'))
    q.at(1, { type: 'tool-call', callId: 'w1', name: 'TodoWrite', input: { todos: [{ content: 'Parse (10m)', activeForm: 'Parsing (4m left)', status: 'in_progress' }] } })
    expect(q.t.steps[0]).toMatchObject({ name: 'Parsing', est: { minutes: 4 } })
    // And from the other where that one names no minutes.
    q.at(2, { type: 'tool-call', callId: 'w2', name: 'TodoWrite', input: { todos: [{ content: 'Parse (10m)', activeForm: 'Parsing', status: 'in_progress' }] } })
    expect(q.t.steps[0]).toMatchObject({ name: 'Parsing', est: { minutes: 10 } })
  })

  it('ends no turn at a settle the registry says was his Stop, though the harness reported the turn complete (R1-S5)', () => {
    const p = threeSteps()
    for (const [i, id] of ['1', '2', '3'].entries()) {
      p.at(2 + i, update(`s${id}`, id, 'in_progress'))
      p.at(3 + i, update(`d${id}`, id, 'completed'))
    }
    // Codex: a stopped turn/completed with no error writes turn-complete before idle.
    p.at(9, { type: 'turn-complete' })
    const run = p.at(9, { ...status('idle'), stopped: true }).find((f) => f.fact === 'run')!
    expect(run).toMatchObject({ turned: false, clean: true })
    expect(p.t.rest?.turned).toBe(false)
    expect(p.t.ended).toBeUndefined()
  })

  it('ends a call to land with its turn: one with no answer in the rows is out no more once the turn settles or the next begins (R3-S2)', () => {
    const p = threeSteps()
    p.at(5, { type: 'tool-call', callId: 'm1', name: 'mcp__app__merge_branch', input: {} })
    p.at(6, { type: 'turn-complete' })
    p.at(6, status('idle'))
    expect(p.t.landing).toBeNull()
    // No settle kept (the host went down): the next turn's message ends it.
    const q = threeSteps()
    q.at(5, { type: 'tool-call', callId: 'm1', name: 'mcp__app__merge_branch', input: {} })
    q.at(6, { type: 'turn-complete' })
    q.at(20, { type: 'user-text', text: 'Fix it.' })
    expect(q.t.landing).toBeNull()
    // A message into the turn the call waits in (a steer) leaves it out.
    const s = threeSteps()
    s.at(5, { type: 'tool-call', callId: 'm1', name: 'mcp__app__merge_branch', input: {} })
    s.at(6, { type: 'user-text', text: 'How is it going?' })
    expect(s.t.landing?.callId).toBe('m1')
  })

  it('notes the worked clock at a refused landing, by the merge service word and never by the reply text', () => {
    const p = threeSteps()
    p.at(5, { type: 'tool-call', callId: 'm1', name: 'mcp__app__merge_branch', input: {} })
    // A steer let the call go: the landing runs on, and nothing was refused.
    p.at(7, { type: 'tool-result', callId: 'm1', output: 'NOT LANDED YET. The landing of x into master is still running: running typecheck.' })
    expect(p.t.landing).toBeNull()
    expect(p.t.run).toMatchObject({ heldLandings: 0 })
    expect(p.t.run?.heldAt).toBeUndefined()
    // The merge service says it ended refused.
    foldRefusal(p.t, T0 + 9 * MIN)
    expect(p.t.run).toMatchObject({ heldLandings: 1, heldAt: 9 * MIN })
  })

  it('keeps an estimate said again as the one that stands, from when it was first said', () => {
    const p = play()
    p.at(0, { type: 'user-text', text: 'go' })
    p.at(0, status('running'))
    const write = (id: string, a: string) => ({ type: 'tool-call', callId: id, name: 'TodoWrite', input: { todos: [{ content: 'Fix the parser (30m)', status: a }, { content: 'Run the tests (10m)', status: 'pending' }] } })
    p.at(1, write('w1', 'pending'))
    p.at(5, write('w2', 'in_progress'))
    expect(p.t.steps.map((s) => [s.name, s.est?.minutes, s.est?.at])).toEqual([
      ['Fix the parser', 30, T0 + 1 * MIN],
      ['Run the tests', 10, T0 + 1 * MIN]
    ])
    expect(p.t.steps[0].began).toBe(5 * MIN)
  })

  it('reads minutes at the end of a name in the ways a thread writes them', () => {
    expect(minutesIn('Fix the parser (40m)')).toBe(40)
    expect(minutesIn('Fix the parser (40 min)')).toBe(40)
    expect(minutesIn('Fix the parser (~20 minutes)')).toBe(20)
    expect(minutesIn('Fix the parser (1h)')).toBe(60)
    expect(minutesIn('Fix the parser (1h 30m).')).toBe(90)
    expect(minutesIn('Fix the parser (2.5 hr)')).toBe(150)
    // Renamed as the work goes, a name may say that the minutes are what is left.
    expect(minutesIn('Fix the parser (4m left)')).toBe(4)
    expect(minutesIn('Fix the parser (1h 10m to go)')).toBe(70)
    expect(minutesIn('Fix the parser (~10 min more)')).toBe(10)
    expect(stripEstimate('Fix the parser (4m left)')).toBe('Fix the parser')
    expect(minutesIn('Decide what is (left)')).toBeNull()
    // Digits are the ASCII ones, as in the phone's twin.
    expect(minutesIn('Fix the parser (٤m left)')).toBeNull()
    expect(stripEstimate('Fix the parser (٤m left)')).toBe('Fix the parser (٤m left)')
    expect(estimateIn('Fix the parser (4m left)')).toEqual({ minutes: 4, left: true })
    expect(estimateIn('Fix the parser (4m)')).toEqual({ minutes: 4, left: false })
    expect(estimateIn('Fix the parser')).toBeNull()
    // Not an estimate: a note in brackets, a number with no unit, minutes mid-name, none, too many.
    expect(minutesIn('Fix the parser (again)')).toBeNull()
    expect(minutesIn('Fix the parser (3)')).toBeNull()
    expect(minutesIn('Wait (5m) then retry')).toBeNull()
    expect(minutesIn('Fix the parser')).toBeNull()
    expect(minutesIn('Fix the parser (0m)')).toBeNull()
    expect(minutesIn('Fix the parser (99999h)')).toBeNull()
    expect(minutesIn(undefined)).toBeNull()
    expect(stripEstimate('Fix the parser (1h 30m)')).toBe('Fix the parser')
    expect(stripEstimate('Fix the parser (again)')).toBe('Fix the parser (again)')
  })

  it('times a landing from its call to its answer, and counts one held', () => {
    const p = threeSteps()
    p.at(5, { type: 'tool-call', callId: 'm1', name: 'mcp__app__merge_branch', input: {} })
    expect(p.t.landing).toEqual({ callId: 'm1', since: T0 + 5 * MIN, worked: 5 * MIN })
    expect(p.at(9, { type: 'tool-result', callId: 'm1', output: 'HELD: typecheck failed on x' })).toEqual([{ fact: 'landing', took: 4 * MIN, at: T0 + 9 * MIN, ok: false }])
    // Counted held by the merge service's word (`foldRefusal`), not the answer's.
    expect(p.t.run?.heldLandings).toBe(0)
    p.at(12, { type: 'tool-call', callId: 'm2', name: 'mcp__app__merge_branch', input: {} })
    expect(p.at(15, { type: 'tool-result', callId: 'm2', output: 'merged x into master' })[0]).toMatchObject({ fact: 'landing', ok: true })
    expect(p.t.landing).toBeNull()
  })

  it('reads a review round and its cap from the status line, and counts a burst of reviewers as one round', () => {
    const p = threeSteps()
    p.at(5, { type: 'status-update', line: 'Review round 2 of 5: Sol reading.' })
    expect(p.t.review).toEqual({ round: 2, cap: 5, at: T0 + 5 * MIN, worked: 5 * MIN })
    // The next round begins: the one before took the time between them.
    expect(p.at(27, { type: 'status-update', line: 'Review round 3 of 5: Sol reading.' })).toEqual([{ fact: 'round', took: 22 * MIN, at: T0 + 27 * MIN }])
    expect(p.at(28, { type: 'status-update', line: 'Review round 3 of 5: Sol 7; two notes fixed.' })).toEqual([])
    foldReviewer(p.t, T0 + 6 * MIN)
    foldReviewer(p.t, T0 + 7 * MIN)
    foldReviewer(p.t, T0 + 30 * MIN)
    expect(p.t.run?.rounds).toBe(2)
  })

  it('marks where a run gave way to its review and to its landing, and says so when it ends', () => {
    const p = play()
    p.at(0, { type: 'user-text', text: 'Build it. Stop after 2 rounds.' })
    p.at(0, status('running'))
    expect(p.t.run).toMatchObject({ capped: true })
    expect(p.t.run?.reviewAt).toBeUndefined()
    // A reviewer spawned is the first sign of a review; the worked clock is read at that moment, past the newest row.
    foldReviewer(p.t, T0 + 20 * MIN)
    expect(p.t.run?.reviewAt).toBe(20 * MIN)
    // A later sign moves nothing: the review began once.
    p.at(31, { type: 'status-update', line: 'In review, second pass: fixing two things' })
    expect(p.t.run?.reviewAt).toBe(20 * MIN)
    p.at(40, { type: 'tool-call', callId: 'm1', name: 'mcp__app__merge_branch', input: {} })
    p.at(42, { type: 'tool-result', callId: 'm1', output: 'HELD: typecheck failed' })
    p.at(50, { type: 'tool-call', callId: 'm2', name: 'mcp__app__merge_branch', input: {} })
    // The first call to land is where the landing began, however many calls it took.
    expect(p.t.run?.landAt).toBe(40 * MIN)
    p.at(52, { type: 'tool-result', callId: 'm2', output: 'merged x into master' })
    p.at(53, { type: 'turn-complete' })
    const run = p.at(53, status('idle')).find((f) => f.fact === 'run')
    expect(run).toMatchObject({ took: 53 * MIN, reviewAt: 20 * MIN, landAt: 40 * MIN, capped: true })
  })

  it('reads the start of a review from a status that names one, and leaves a run with neither part unmarked', () => {
    const p = play()
    p.at(0, { type: 'user-text', text: 'go' })
    p.at(0, status('running'))
    p.at(12, { type: 'status-update', line: 'In review: a reviewer is reading the change' })
    expect(p.t.run?.reviewAt).toBe(12 * MIN)
    const q = play()
    q.at(0, { type: 'user-text', text: 'go' })
    q.at(0, status('running'))
    q.at(9, { type: 'turn-complete' })
    const run = q.at(9, status('idle')).find((f) => f.fact === 'run')!
    expect(run).not.toHaveProperty('reviewAt')
    expect(run).not.toHaveProperty('landAt')
    expect(run).not.toHaveProperty('capped')
  })

  it('takes a reviewer spawned while a call to land is out as the landing own second read: no round, no review begun', () => {
    const p = play()
    p.at(0, { type: 'user-text', text: 'go' })
    p.at(0, status('running'))
    p.at(10, { type: 'tool-call', callId: 'm1', name: 'mcp__app__merge_branch', input: {} })
    foldReviewer(p.t, T0 + 11 * MIN)
    expect(p.t.run).toMatchObject({ rounds: 0, landAt: 10 * MIN })
    expect(p.t.run?.reviewAt).toBeUndefined()
    // The merge that was reviewed first answers with the review's line: a landing all the same.
    expect(p.at(14, { type: 'tool-result', callId: 'm1', output: 'Reviewed by GPT-6.2 Sol: no blocking findings (2 minor). master is at 1286be6c51.' })).toEqual([{ fact: 'landing', took: 4 * MIN, at: T0 + 14 * MIN, ok: true }])
    expect(p.t.run?.heldLandings).toBe(0)
    // A reviewer after the answer is a round of the thread's own.
    foldReviewer(p.t, T0 + 20 * MIN)
    expect(p.t.run).toMatchObject({ rounds: 1, reviewAt: 20 * MIN })
  })

  it('a call to land that lets go marks its run: the landing waited with no call on it, so its land phase teaches nothing', () => {
    const p = play()
    p.at(0, { type: 'user-text', text: 'go' })
    p.at(0, status('running'))
    p.at(30, { type: 'tool-call', callId: 'm1', name: 'mcp__app__merge_branch', input: {} })
    // Queued behind another landing: the call answers at once, the thread ends its turn, and the report comes later.
    expect(p.at(30, { type: 'tool-result', callId: 'm1', output: 'NOT LANDED YET. The landing of x into master waits its turn: in the gate queue behind 1 (land y), 0s so far.' })).toEqual([{ fact: 'landing', took: 0, at: T0 + 30 * MIN, ok: false }])
    p.at(30, { type: 'turn-complete' })
    const run = p.at(30, status('idle')).find((f) => f.fact === 'run')!
    expect(run).toMatchObject({ landAt: 30 * MIN, letGo: true })
    // A call that waited and answered the outcome marks nothing.
    const q = play()
    q.at(0, { type: 'user-text', text: 'go' })
    q.at(0, status('running'))
    q.at(30, { type: 'tool-call', callId: 'm1', name: 'mcp__app__merge_branch', input: {} })
    q.at(34, { type: 'tool-result', callId: 'm1', output: 'Merged x into master. master is at 1286be6c51.' })
    q.at(34, { type: 'turn-complete' })
    expect(q.at(34, status('idle')).find((f) => f.fact === 'run')).not.toHaveProperty('letGo')
  })

  it('reads whether a merge_branch answer says the branch landed, from its first words', () => {
    for (const yes of ['Merged x into master. master is at 1286be6c51', 'Reviewed by Claude Opus 5.5: no blocking', 'Reviewed by GPT-6.2 Sol: no blocking fin', 'Review by Sol timed out after 20 min — merged without it', 'Merged anyway: 2 blocking findings overridden', 'fast-forward'])
      expect(landedOk(yes), yes).toBe(true)
    for (const no of ['Reviewed by GPT-6.2 Sol: 2 blocking findings — merge held', 'HELD: typecheck failed on x', 'NOT LANDED YET. The landing of x into master is still running', 'refused: a prototype thread shows looks', ''])
      expect(landedOk(no), no).toBe(false)
  })

  it('folds a list written whole (TodoWrite, update_plan) the same way', () => {
    const p = play()
    p.at(0, { type: 'user-text', text: 'go' })
    p.at(0, status('running'))
    const list = (a: string, b: string) => ({ type: 'tool-call', callId: `w${a}${b}`, name: 'update_plan', input: { plan: [{ step: 'Fix the parser', status: a }, { step: 'Run the tests', status: b }] } })
    p.at(1, list('in_progress', 'pending'))
    const got = p.at(6, list('completed', 'in_progress'))
    expect(got[0]).toMatchObject({ fact: 'step', kind: 'build', took: 5 * MIN })
    expect(p.t.steps[1]).toMatchObject({ kind: 'proof', status: 'in_progress', began: 6 * MIN })
  })

  it('follows a step by its name when a list written whole reorders, and starts a replaced one clean', () => {
    const p = play()
    p.at(0, { type: 'user-text', text: 'go' })
    p.at(0, status('running'))
    const write = (id: string, items: [string, string][]) => ({ type: 'tool-call', callId: id, name: 'TodoWrite', input: { todos: items.map(([content, s]) => ({ content, status: s })) } })
    p.at(1, write('w1', [['Fix the parser (30m)', 'in_progress'], ['Write the docs (5m)', 'pending'], ['Run the tests (10m)', 'pending']]))
    // The same three, reordered: each keeps its own estimate and start.
    p.at(4, write('w2', [['Run the tests (10m)', 'pending'], ['Fix the parser (30m)', 'in_progress'], ['Write the docs (5m)', 'pending']]))
    expect(p.t.steps.map((s) => [s.name, s.est?.minutes, s.began])).toEqual([
      ['Run the tests', 10, undefined],
      ['Fix the parser', 30, 1 * MIN],
      ['Write the docs', 5, undefined]
    ])
    // One replaced in place by another task: nothing of the old one is carried.
    p.at(6, write('w3', [['Run the tests (10m)', 'pending'], ['Fix the parser (30m)', 'in_progress'], ['Ship it', 'pending']]))
    expect(p.t.steps[2]).toEqual({ name: 'Ship it', kind: 'land', status: 'pending' })
  })

  it('keeps a task its place when the task tools rename it', () => {
    const p = play()
    p.at(0, { type: 'user-text', text: 'go' })
    p.at(0, status('running'))
    p.at(1, create('c1', 'Read (5m)'))
    p.at(1, created('c1', 1))
    p.at(1, create('c2', 'Build the estimator (40m)'))
    p.at(1, created('c2', 2))
    p.at(2, { type: 'tool-call', callId: 'u1', name: 'TaskUpdate', input: { taskId: '2', status: 'in_progress', activeForm: 'Building the estimator' } })
    expect(p.t.steps[1]).toMatchObject({ name: 'Building the estimator', status: 'in_progress', est: { minutes: 40 } })
  })

  it('reads off a message whether it asks for a review and what it says of the round limit', () => {
    expect(reviewAsk({ type: 'user-text', text: 'Build it, then /sol-loop with gpt-6.2-sol.' })).toEqual({ asks: true, limit: null })
    expect(reviewAsk({ type: 'user-text', text: 'Run council on it until it gets a 9 from both, no limit.' })).toEqual({ asks: true, limit: 'none' })
    expect(reviewAsk({ type: 'user-text', text: 'Keep reviewing: no round limit.' })).toEqual({ asks: false, limit: 'none' })
    expect(reviewAsk({ type: 'user-text', text: 'Fix the parser.' })).toEqual({ asks: false, limit: null })
    // "No limit" about something else is not about reviews.
    expect(reviewAsk({ type: 'user-text', text: 'Build a list with no limits on its length.' })).toEqual({ asks: false, limit: null })
    // A batch's standing rules ride in the preamble, and name a rule.
    const rules = { text: '- Reviews (/council, /sol-loop): pass at Opus 9 and Sol 8; stop after 2 rounds and say what is left.' }
    expect(reviewAsk({ type: 'user-text', text: 'Fix the parser.', preamble: rules })).toEqual({ asks: true, limit: 'capped' })
    // The words written for this thread win over the standing rule in the same message.
    expect(reviewAsk({ type: 'user-text', text: 'Council until both give 9, no limit.', preamble: rules })).toEqual({ asks: true, limit: 'none' })
    // A row of the history carries the facts already, its words left behind.
    expect(reviewAsk({ type: 'user-text', chars: 900, asks: 1, noLimit: 0, capped: 1 })).toEqual({ asks: true, limit: 'capped' })
    expect(reviewAsk({ type: 'user-text', chars: 900, asks: 0, noLimit: 1, capped: 1 })).toEqual({ asks: false, limit: 'none' })
  })

  it('keeps what its messages say of reviews on the run: a later one may lift the limit, and a later one set it again', () => {
    const p = play()
    p.at(0, { type: 'user-text', text: 'Build it, then /sol-loop.' })
    p.at(0, status('running'))
    expect(p.t.run).toMatchObject({ asks: true, noLimit: false })
    p.at(30, { type: 'user-text', text: 'Keep the council going until both give 9: no limit.' })
    expect(p.t.run).toMatchObject({ asks: true, noLimit: true, steers: 1 })
    p.at(40, { type: 'user-text', text: 'Also rename the file.' })
    expect(p.t.run).toMatchObject({ noLimit: true, steers: 2 })
    p.at(50, { type: 'user-text', text: 'Change of plan: stop after 2 rounds.' })
    expect(p.t.run).toMatchObject({ asks: true, noLimit: false, steers: 3 })
  })

  it('says with a run that ended which run it was', () => {
    const p = threeSteps()
    const got = p.at(8, status('idle'))
    expect(got[0]).toMatchObject({ fact: 'run', startedAt: T0, clean: false })
  })

  it('ignores a subagent rows on its parent', () => {
    const p = threeSteps()
    p.at(2, { ...update('u1', '1', 'in_progress'), parentCallId: 'toolu_x' })
    expect(p.t.steps[0].status).toBe('pending')
  })
})

it('records each review and long resume on the active clock with the policy then in force', () => {
  const p = play()
  p.at(0, { type: 'user-text', text: 'Run council and stop after 2 rounds.' })
  p.at(0, { type: 'status', status: 'running' })
  p.at(5, { type: 'status', status: 'paused' })
  expect(p.t.run?.milestones).toBeUndefined()
  p.at(65, { type: 'status', status: 'running' })
  foldReviewer(p.t, T0 + 70 * MIN)
  foldReviewer(p.t, T0 + 70 * MIN + 1000)
  p.at(71, { type: 'user-text', text: 'No round limit.' })
  foldReviewer(p.t, T0 + 80 * MIN)
  expect(p.t.run?.milestones).toEqual([
    { kind: 'resume', worked: 5 * MIN, round: 0, capped: true, resumed: false },
    { kind: 'review', worked: 10 * MIN, round: 1, capped: true, resumed: true },
    { kind: 'review', worked: 20 * MIN, round: 2, capped: false, resumed: true }
  ])
})
