import { describe, expect, it } from 'vitest'
import { isStaged, stageOf, stagedOf } from './staged'

const list = (...names: string[]): { name: string }[] => names.map((name) => ({ name }))

describe('a staged plan', () => {
  it('reads the form a thread is asked for: build tasks, each review round with its fixes, the landing', () => {
    const steps = list('Map the parser (5m)', 'Rewrite the tokenizer (25m)', 'Tests (10m)', 'Review round 1 (10m)', 'Fixes, round 1 (8m)', 'Review round 2 (6m)', 'Land (4m)')
    expect(stageOf(steps)).toEqual(['build', 'build', 'build', 'review', 'review', 'review', 'landing'])
    expect(stagedOf(steps)).toEqual({ build: 40, review: 16, fixes: 8, landing: 4, rounds: 2, tasks: 7 })
    expect(isStaged(stagedOf(steps))).toBe(true)
  })

  it('reads a list with no review task as a build and its landing', () => {
    const steps = list('Read the code (5m)', 'Build it (20m)', 'Typecheck and tests (6m)', 'Merge the branch (4m)', 'Clean up the worktree (1m)')
    expect(stageOf(steps)).toEqual(['build', 'build', 'build', 'landing', 'landing'])
    expect(stagedOf(steps)).toEqual({ build: 31, review: 0, fixes: 0, landing: 5, rounds: 0, tasks: 5 })
  })

  it('reads a list whose master reviews between turns: the fixes open the stage, with no review minutes of its own', () => {
    const steps = list('Build it (30m)', 'Fixes, round 1 (8m)', 'Fix the findings of round 2 (5m)', 'Land (4m)')
    expect(stageOf(steps)).toEqual(['build', 'review', 'review', 'landing'])
    expect(stagedOf(steps)).toEqual({ build: 30, review: 0, fixes: 13, landing: 4, rounds: 2, tasks: 4 })
  })

  it('reads rounds said as a count on one task', () => {
    expect(stagedOf(list('Build it (30m)', 'Review, 2 rounds (20m)', 'Fixes (10m)', 'Land (4m)'))).toEqual({ build: 30, review: 20, fixes: 10, landing: 4, rounds: 2, tasks: 4 })
    // Three review tasks that name no number are three rounds.
    expect(stagedOf(list('Build (9m)', 'Council review (5m)', 'Fix (2m)', 'Council review (5m)', 'Fix (2m)', 'Council review (5m)')).rounds).toBe(3)
  })

  it('counts a task with no minutes as none, takes minutes handed to it over the name, and finds no stages in a bare build', () => {
    expect(stagedOf(list('Build it', 'Review round 1', 'Land (4m)'))).toEqual({ build: 0, review: 0, fixes: 0, landing: 4, rounds: 1, tasks: 3 })
    expect(stagedOf([{ name: 'Build it (30m)', kind: 'build', minutes: 12 }, { name: 'Land (4m)', kind: 'land', minutes: null }])).toMatchObject({ build: 12, landing: 0 })
    expect(isStaged(stagedOf(list('Build it (30m)', 'Tests (5m)')))).toBe(false)
    expect(stagedOf([])).toEqual({ build: 0, review: 0, fixes: 0, landing: 0, rounds: 0, tasks: 0 })
  })
})
