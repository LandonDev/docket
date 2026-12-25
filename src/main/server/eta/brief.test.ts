import { describe, expect, it } from 'vitest'
import { bareBrief, classLine, jobBrief, MASTER_AGAIN, MASTER_GIVE, PARENT_LINE, roleWords, subBrief } from './brief'

const bytes = (s: string): number => Buffer.byteLength(s)

const FULL = `Keeping your expected time true is part of this job. Jobs like it on your model: 41 min of work (15 to 118 for 8 in 10), landing 4. A review, where one was asked for: a round 12 min, its fixes 7, 2 rounds usual. 6 landings wait ahead. Your model's builds said 60 min and took 35.
After your build tasks, list the landing as a task with its minutes, as in "Land (4m)". If a review was asked for, list its rounds before it: "Review round 1 (10m)", "Fixes, round 1 (8m)".
When scope grows, a step proves harder, findings come back or you are blocked, rename the tasks left with the minutes left and say why in your status; split a step over 30m.`

const full = { reviews: true, work: { middle: 41, low: 15, high: 118 }, round: 12, fixes: 7, landing: 4, rounds: 2, ahead: 6, level: { said: 60, took: 35 } }

describe('a build thread brief', () => {
  it('says the three lines word for word at its fullest, in 642 bytes', () => {
    expect(jobBrief(full)).toBe(FULL)
    expect(bytes(FULL)).toBe(642)
  })

  it('leaves out each clause nothing stands behind, and keeps the first sentence', () => {
    const lines = (f: Parameters<typeof jobBrief>[0]): string => jobBrief(f).split('\n')[0]
    expect(lines({ reviews: true })).toBe('Keeping your expected time true is part of this job.')
    expect(lines({ ...full, work: null })).toBe("Keeping your expected time true is part of this job. Jobs like it on your model: landing 4 min. A review, where one was asked for: a round 12 min, its fixes 7, 2 rounds usual. 6 landings wait ahead. Your model's builds said 60 min and took 35.")
    expect(lines({ ...full, round: null })).toContain('(15 to 118 for 8 in 10), landing 4. 6 landings wait ahead.')
    expect(lines({ ...full, fixes: null })).toContain('a round 12 min, 2 rounds usual.')
    expect(lines({ ...full, work: null, round: null })).toContain('Jobs like it on your model: landing 4 min. 6 landings')
    expect(lines({ ...full, rounds: null })).toContain('its fixes 7. 6 landings wait ahead.')
    expect(lines({ ...full, rounds: 1, ahead: 1, level: null })).toMatch(/, 1 round usual\. 1 landing waits ahead\.$/)
    expect(lines({ reviews: true, rounds: 3 })).toBe('Keeping your expected time true is part of this job.')
    expect(lines({ ...full, ahead: 0 })).not.toContain('ahead')
    expect(bareBrief(true).split('\n')).toHaveLength(3)
  })

  it('asks a thread with no reviews for the landing alone, and names no round', () => {
    const solo = jobBrief({ ...full, reviews: false })
    expect(solo.split('\n')).toEqual([
      "Keeping your expected time true is part of this job. Jobs like it on your model: 41 min of work (15 to 118 for 8 in 10), landing 4. 6 landings wait ahead. Your model's builds said 60 min and took 35.",
      'After your build tasks, list the landing as a task with its minutes, as in "Land (4m)".',
      FULL.split('\n')[2]
    ])
    expect(bytes(solo)).toBeLessThan(642)
  })
})

describe('a subagent brief', () => {
  it('says its line word for word, in 233 bytes', () => {
    const line = subBrief({ parent: 15, past: { role: roleWords('reviewer'), middle: 6, low: 3, high: 14 } })
    expect(line).toBe('Your parent expects this in about 15 min. Past reviewers on your model took 6 min (3 to 14 for 8 in 10). If it will run past 10 min, keep a task list with your own minutes, as in "Read the diff (4m)", and rename it when that changes.')
    expect(bytes(line)).toBe(233)
  })

  it('is empty with neither minutes nor a known role, and drops the half it has not', () => {
    expect(subBrief({})).toBe('')
    expect(subBrief({ parent: 15 })).toMatch(/^Your parent expects this in about 15 min\. If it will run past 10 min/)
    expect(subBrief({ past: { role: roleWords(null), middle: 9, low: 4, high: 20 } })).toMatch(/^Past implementers on your model took 9 min \(4 to 20 for 8 in 10\)\. If it/)
  })

  it('holds the parent sentence at 101 bytes', () => {
    expect(PARENT_LINE).toBe(`End a subagent's title with the minutes you expect it to take, as in "Review the payment flow (10m)".`)
    expect(bytes(PARENT_LINE)).toBe(101)
  })
})

describe('a master lines', () => {
  it('gives a whole job by type and model', () => {
    expect(classLine({ type: 'implementation', family: 'opus', job: { middle: 44, low: 30, high: 110 }, returns: 2 })).toBe('An implementation job on Opus took 44 min from start to landing in the middle (30 to 110), with 2 returns.')
    expect(classLine({ type: 'research', family: 'gpt', job: { middle: 20, low: 9, high: 41 } })).toBe('A research job on GPT took 20 min from start to landing in the middle (9 to 41).')
    expect(MASTER_GIVE).toBe("Give each thread the whole job's minutes, landing and any review he asked for in them.")
    expect(MASTER_AGAIN).toBe('Call again the moment a thread is added, sent back or dropped, and say why in your status.')
  })
})
