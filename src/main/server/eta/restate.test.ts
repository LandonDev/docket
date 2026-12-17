import { describe, expect, it } from 'vitest'
import { ASK_GAP_MS, askLine, askNow, askedNow, type Asked } from './restate'
import { foldRefusal, foldReviewer, foldTrack, newTrack, type Track } from './track'

const MIN = 60_000
const T0 = 1_000_000_000_000

/** A build at work with three tasks, the first in hand; `mins`: the minutes each was given at minute 1. */
function build(mins: (number | null)[] = [10, 30, 10]): { t: Track; at(minute: number, e: Record<string, unknown>): void; now(minute: number): number } {
  const t = newTrack()
  const at = (minute: number, e: Record<string, unknown>): void => void foldTrack(t, e as never, T0 + minute * MIN)
  at(0, { type: 'user-text', text: 'Build it.' })
  at(0, { type: 'status', status: 'running' })
  ;['Read the code', 'Build the thing', 'Prove it'].forEach((name, i) => {
    at(1, { type: 'tool-call', callId: `c${i}`, name: 'TaskCreate', input: { subject: mins[i] === null ? name : `${name} (${mins[i]}m)` } })
    at(1, { type: 'tool-result', callId: `c${i}`, output: `Task #${i + 1} created` })
  })
  at(1, { type: 'tool-call', callId: 'u1', name: 'TaskUpdate', input: { taskId: '1', status: 'in_progress' } })
  return { t, at, now: (minute) => T0 + minute * MIN }
}
const move = (b: ReturnType<typeof build>, minute: number, done: string, next?: string): void => {
  b.at(minute, { type: 'tool-call', callId: `d${done}`, name: 'TaskUpdate', input: { taskId: done, status: 'completed' } })
  if (next) b.at(minute, { type: 'tool-call', callId: `n${next}`, name: 'TaskUpdate', input: { taskId: next, status: 'in_progress' } })
}

describe('asking a thread about its minutes', () => {
  it('asks nothing of a thread that just gave them, has no list, or whose call to land is out', () => {
    const b = build()
    // Minutes given at minute 1: quiet for ten minutes after, whatever else is true.
    expect(askNow(b.t, b.now(5), undefined)).toBeNull()
    const bare = newTrack()
    foldTrack(bare, { type: 'user-text', text: 'go' } as never, T0)
    foldTrack(bare, { type: 'status', status: 'running' } as never, T0)
    expect(askNow(bare, T0 + 30 * MIN, undefined)).toBeNull()
    const landing = build()
    move(landing, 12, '1', '2')
    landing.at(20, { type: 'tool-call', callId: 'm', name: 'mcp__app__merge_branch', input: {} })
    expect(askNow(landing.t, landing.now(40), undefined)).toBeNull()
  })

  it('asks once its first step is done: it knows the ground better than when it gave its minutes', () => {
    const b = build()
    move(b, 12, '1', '2')
    const ask = askNow(b.t, b.now(13), undefined)!
    expect(ask.why).toBe('first')
    expect(askLine(ask)).toBe(
      '<estimate-check>\nYour first step is done, and you know the job better than when you gave your minutes. If what is left has changed, rename the tasks left with the minutes left now, as in "Fix the parser (4m left)", and say why in your status. If your minutes still hold, change nothing. Do not answer this line.\n</estimate-check>'
    )
    // Asked once a run, and nothing else inside twenty minutes.
    const asked = askedNow(b.t, b.now(13), undefined, ask)
    expect(askNow(b.t, b.now(14), asked)).toBeNull()
    expect(askNow(b.t, b.now(13) + ASK_GAP_MS + MIN, asked)).toBeNull()
    // A thread that restated on its own after its first step is not asked.
    const said = build()
    move(said, 12, '1', '2')
    said.at(13, { type: 'tool-call', callId: 'r', name: 'TaskUpdate', input: { taskId: '2', subject: 'Build the thing (50m)' } })
    expect(said.t.run?.restates).toBe(1)
    expect(askNow(said.t, said.now(30), undefined)).toBeNull()
  })

  it('asks when the step in hand has run well past its minutes, once for that estimate', () => {
    const b = build()
    // Ten minutes given; at 14 it is under half again and five over.
    expect(askNow(b.t, b.now(14), undefined)).toBeNull()
    const ask = askNow(b.t, b.now(18), undefined)!
    expect(ask).toMatchObject({ why: 'over', step: 'Read the code', minutes: 10 })
    expect(askLine(ask)).toContain('"Read the code" has run 17 min against the 10 you gave it.')
    const asked = askedNow(b.t, b.now(18), undefined, ask)
    expect(askNow(b.t, b.now(45), asked)).toBeNull()
    // It says what is left; when that runs out too, it is a new estimate to ask about.
    b.at(46, { type: 'tool-call', callId: 'r', name: 'TaskUpdate', input: { taskId: '1', subject: 'Read the code (5m left)' } })
    expect(askNow(b.t, b.now(50), asked)).toBeNull()
    expect(askNow(b.t, b.now(60), asked)).toMatchObject({ why: 'over', minutes: 5 })
  })

  it('asks when its review begins, unless it has said since', () => {
    const b = build([10, 30, 60])
    move(b, 8, '1', '2')
    move(b, 30, '2', '3')
    const first = askNow(b.t, b.now(31), undefined)!
    expect(first.why).toBe('first')
    const asked = askedNow(b.t, b.now(31), undefined, first)
    foldReviewer(b.t, b.now(40))
    expect(askNow(b.t, b.now(45), asked)).toBeNull()
    expect(askNow(b.t, b.now(52), asked)).toMatchObject({ why: 'review' })
    expect(askLine({ why: 'review' })).toContain('Your review has begun.')
    // One that renamed its tasks after the review began has said.
    b.at(53, { type: 'tool-call', callId: 'r', name: 'TaskUpdate', input: { taskId: '3', subject: 'Prove it (20m left)' } })
    expect(askNow(b.t, b.now(70), asked)).toBeNull()
  })

  it('asks about minutes grown old once the work has moved, and no more often than they grow old', () => {
    const b = build([10, 120, 10])
    move(b, 9, '1', '2')
    const first = askedNow(b.t, b.now(10), undefined, askNow(b.t, b.now(12), undefined)!)
    // Fifty minutes on, a step has ended since the minutes were given: they are old.
    const ask = askNow(b.t, b.now(60), { ...first, at: b.now(10) })!
    expect(ask.why).toBe('stale')
    expect(askLine(ask)).toContain('Your minutes are 59 min of work old and the work has moved on.')
    const asked = askedNow(b.t, b.now(60), first, ask)
    expect(asked.whys).toEqual(['first', 'stale'])
    expect(askNow(b.t, b.now(85), asked)).toBeNull()
    expect(askNow(b.t, b.now(106), asked)).toMatchObject({ why: 'stale' })
    // Old minutes with nothing moved are not asked about: a long step that is where it said it would be.
    const still = build([200, 30, 10])
    expect(askNow(still.t, still.now(120), undefined)).toBeNull()
  })

  it('asks a thread whose list carries no minutes for them, once', () => {
    const b = build([null, null, null])
    expect(askNow(b.t, b.now(3), undefined)).toBeNull()
    const ask = askNow(b.t, b.now(6), undefined)!
    expect(ask.why).toBe('none')
    expect(askLine(ask)).toContain('Your tasks carry no minutes. End each task\'s name with your own working minutes for it, as in "Fix the parser (6m)", then carry on.')
    expect(askNow(b.t, b.now(40), askedNow(b.t, b.now(6), undefined, ask))).toBeNull()
  })

  it('asks after a refused landing, once for that refusal, and nothing else past the first call to land', () => {
    const b = build([10, 200, 10])
    move(b, 12, '1', '2')
    b.at(30, { type: 'tool-call', callId: 'm1', name: 'mcp__app__merge_branch', input: {} })
    // While the call is out, nothing.
    expect(askNow(b.t, b.now(31), undefined)).toBeNull()
    b.at(34, { type: 'tool-result', callId: 'm1', output: 'HELD: typecheck failed on x' })
    foldRefusal(b.t, b.now(34))
    const ask = askNow(b.t, b.now(35), undefined)!
    expect(ask).toMatchObject({ why: 'held', heldAt: 34 * MIN })
    expect(askLine(ask)).toContain('Your landing was refused. If what is left has changed')
    const asked = askedNow(b.t, b.now(35), undefined, ask)
    // Not again for the same refusal, and not for its first step or old minutes: the rest is the landing's.
    expect(askNow(b.t, b.now(90), asked)).toBeNull()
    // It says what the repair takes: a later refusal is one it has not counted yet.
    b.at(91, { type: 'tool-call', callId: 'r', name: 'TaskUpdate', input: { taskId: '2', subject: 'Build the thing (15m left)' } })
    b.at(110, { type: 'tool-call', callId: 'm2', name: 'mcp__app__merge_branch', input: {} })
    b.at(112, { type: 'tool-result', callId: 'm2', output: 'refused: rebasing onto master failed' })
    foldRefusal(b.t, b.now(112))
    expect(askNow(b.t, b.now(113), asked)).toMatchObject({ why: 'held', heldAt: 112 * MIN })
  })

  it('never asks twice about one estimate that ran over, wherever a list written whole moves its task', () => {
    const t = newTrack()
    const at = (minute: number, e: Record<string, unknown>): void => void foldTrack(t, e as never, T0 + minute * MIN)
    const plan = (id: string, names: string[]) => ({ type: 'tool-call', callId: id, name: 'update_plan', input: { plan: names.map((step, i) => ({ step, status: i === names.indexOf('Build a (10m)') ? 'in_progress' : 'pending' })) } })
    at(0, { type: 'user-text', text: 'go' })
    at(0, { type: 'status', status: 'running' })
    at(1, plan('p1', ['Build a (10m)', 'Build b (10m)']))
    const ask = askNow(t, T0 + 20 * MIN, undefined)!
    expect(ask).toMatchObject({ why: 'over', key: `Build a:${T0 + MIN}` })
    const asked = askedNow(t, T0 + 20 * MIN, undefined, ask)
    // The same task, moved down the list with its estimate unchanged: the same estimate, already asked about.
    at(21, plan('p2', ['Set up (2m)', 'Build a (10m)', 'Build b (10m)']))
    expect(t.steps[1]).toMatchObject({ name: 'Build a', status: 'in_progress', est: { at: T0 + MIN } })
    expect(askNow(t, T0 + 60 * MIN, asked)).toBeNull()
  })

  it('starts clean in a new run', () => {
    const b = build()
    move(b, 12, '1', '2')
    const asked: Asked = { run: 1, at: b.now(12), whys: ['first'] }
    // What was asked in another run does not count in this one.
    expect(askNow(b.t, b.now(13), asked)).toMatchObject({ why: 'first' })
  })

  it('a persistent turn is asked twelve hours apart at most, and about a long step or old minutes never inside its first twelve', () => {
    const GAP = 12 * 60 * MIN
    // A step far past its minutes: asked on any other thread, not here.
    const b = build([10, 30, 10])
    expect(askNow(b.t, b.now(60), undefined)).toMatchObject({ why: 'over' })
    expect(askNow(b.t, b.now(60), undefined, { gap: GAP })).toBeNull()
    expect(askNow(b.t, b.now(11 * 60), undefined, { gap: GAP })).toBeNull()
    expect(askNow(b.t, b.now(12 * 60 + 1), undefined, { gap: GAP })).toMatchObject({ why: 'over' })
    // Old minutes with the work moved: the same.
    const s = build([10, 30, 10])
    move(s, 12, '1', '2')
    const first = askNow(s.t, s.now(13), undefined, { gap: GAP })!
    // What it learned at its first step is asked once, as on any thread: the one ask its first twelve hours hold.
    expect(first.why).toBe('first')
    const asked = askedNow(s.t, s.now(13), undefined, first)
    move(s, 40, '2', '3')
    expect(askNow(s.t, s.now(120), asked)).not.toBeNull()
    for (const minute of [120, 300, 600, 13 + 12 * 60 - 1]) expect(askNow(s.t, s.now(minute), asked, { gap: GAP })).toBeNull()
    expect(askNow(s.t, s.now(13 + 12 * 60 + 1), asked, { gap: GAP })).not.toBeNull()
  })

  it('asks once for each event that changes what is left: findings first, then new instructions, then a long stop', () => {
    const b = build()
    move(b, 12, '1', '2')
    const first = askNow(b.t, b.now(13), undefined)!
    const asked = askedNow(b.t, b.now(13), undefined, first)
    const events = [
      { why: 'resumed' as const, at: b.now(40), off: 42 * MIN },
      { why: 'scope' as const, at: b.now(41) },
      { why: 'findings' as const, at: b.now(42) }
    ]
    // Nothing of an event still ahead, and nothing inside twenty minutes of the last ask.
    expect(askNow(b.t, b.now(30), asked, { events })).toBeNull()
    expect(askNow(b.t, b.now(39), asked, { events })).toBeNull()
    const ask = askNow(b.t, b.now(43), asked, { events })!
    expect(ask).toEqual({ why: 'findings' })
    const line = askLine(ask)
    expect(line).toBe(
      '<estimate-check>\nReview findings came back. If what is left has changed, rename the tasks left with the minutes left now, as in "Fix the parser (4m left)", and say why in your status. If your minutes still hold, change nothing. Do not answer this line.\n</estimate-check>'
    )
    expect(Buffer.byteLength(line)).toBe(270)
    // One ask stands for every event before it: the thread is not asked three times over.
    const after = askedNow(b.t, b.now(43), asked, ask)
    expect(askNow(b.t, b.now(70), after, { events })?.why).not.toBe('scope')
    expect(askNow(b.t, b.now(70), after, { events })?.why).not.toBe('resumed')
    // A later event is asked about in its turn.
    const more = [...events, { why: 'resumed' as const, at: b.now(120), off: 45 * MIN }]
    const back = askNow(b.t, b.now(121), after, { events: more })!
    expect(back).toEqual({ why: 'resumed', off: 45 * MIN })
    expect(askLine(back)).toContain('\nYou were stopped for 45 min and are back. If what is left has changed')
    expect(askLine({ why: 'scope' })).toContain('\nNew instructions arrived. If what is left has changed')
  })

  it('asks nothing of an event the thread has answered by saying its minutes again', () => {
    const b = build()
    move(b, 12, '1', '2')
    const events = [{ why: 'findings' as const, at: b.now(30) }]
    b.at(31, { type: 'tool-call', callId: 'r', name: 'TaskUpdate', input: { taskId: '2', subject: 'Build the thing (20m left)' } })
    expect(askNow(b.t, b.now(45), undefined, { events })).toBeNull()
  })

  it('asks once a run for the stages a list with minutes leaves out, in the words of its brief', () => {
    // The list names nothing after the build: no review round, no landing.
    const b = build()
    expect(askNow(b.t, b.now(4), undefined, { stages: 'rounds' })).toBeNull()
    const ask = askNow(b.t, b.now(12), undefined, { stages: 'rounds' })!
    expect(ask).toEqual({ why: 'stages', stages: 'rounds' })
    expect(askLine(ask)).toBe(
      '<estimate-check>\nYour tasks name no review round and no landing. After your build tasks, add each review round you expect, its fixes and the landing as tasks with minutes, as in "Review round 1 (10m)", then carry on. Do not answer this line.\n</estimate-check>'
    )
    expect(askLine({ why: 'stages', stages: 'landing' })).toBe(
      '<estimate-check>\nYour tasks do not name the landing. After your build tasks, add the landing as a task with its minutes, as in "Land (4m)", then carry on. Do not answer this line.\n</estimate-check>'
    )
    const asked = askedNow(b.t, b.now(12), undefined, ask)
    expect(askNow(b.t, b.now(12) + ASK_GAP_MS + MIN, asked, { stages: 'rounds' })?.why).not.toBe('stages')
    // A host that asked for no stages (a Work build) asks for none.
    expect(askNow(b.t, b.now(12), undefined)).toBeNull()
    // A list that names the landing is staged.
    const staged = build()
    staged.at(2, { type: 'tool-call', callId: 'l', name: 'TaskCreate', input: { subject: 'Land (4m)' } })
    staged.at(2, { type: 'tool-result', callId: 'l', output: 'Task #4 created' })
    expect(askNow(staged.t, staged.now(13), undefined, { stages: 'landing' })).toBeNull()
  })
})
