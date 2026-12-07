import { describe, expect, it } from 'vitest'
import { allRecommended, decidedLine, isRecommended, plainLabel, questionName, QUESTION_HOOK_TIMEOUT_S, recommendedOf } from './questions'

const opts = (...labels: string[]): { label: string }[] => labels.map((label) => ({ label }))

describe('the recommended option', () => {
  it('is the one whose label ends "(Recommended)", in any case', () => {
    expect(isRecommended('Fast (Recommended)')).toBe(true)
    expect(isRecommended('Fast (recommended) ')).toBe(true)
    expect(isRecommended('Recommended for most')).toBe(false)
    expect(isRecommended('(Recommended) Fast')).toBe(false)
  })

  it('is taken wherever it stands, and the first option where none is marked', () => {
    expect(recommendedOf({ options: opts('Slow', 'Fast (Recommended)') })).toEqual(['Fast (Recommended)'])
    expect(recommendedOf({ options: opts('Slow', 'Fast') })).toEqual(['Slow'])
  })

  it('is one option of a single pick even when two are marked, and every marked one of several', () => {
    const options = opts('A (Recommended)', 'B', 'C (Recommended)')
    expect(recommendedOf({ options })).toEqual(['A (Recommended)'])
    expect(recommendedOf({ multiSelect: true, options })).toEqual(['A (Recommended)', 'C (Recommended)'])
    expect(recommendedOf({ multiSelect: true, options: opts('A', 'B') })).toEqual(['A'])
  })

  it('is nothing for a question with no options', () => {
    expect(recommendedOf({ options: [] })).toEqual([])
  })

  it('a set offers Take all recommended only where every question marks an option', () => {
    expect(allRecommended([{ options: opts('A (Recommended)', 'B') }, { options: opts('C (Recommended)') }])).toBe(true)
    expect(allRecommended([{ options: opts('A', 'B') }, { options: opts('C (Recommended)') }])).toBe(false)
    expect(allRecommended([{ options: opts('A (Recommended)') }, { options: [] }])).toBe(false)
    expect(allRecommended([])).toBe(false)
  })
})

describe('a decided question as a row names it', () => {
  it('reads its header, else its first line, and drops the mark from the label', () => {
    expect(plainLabel('Fast (Recommended)')).toBe('Fast')
    expect(plainLabel('(Recommended)')).toBe('(Recommended)')
    expect(questionName({ question: 'Which auth?\nMore words.', header: 'Auth method' })).toBe('Auth method:')
    expect(questionName({ question: '\nWhich auth?\nMore words.' })).toBe('Which auth?')
    expect(decidedLine({ question: 'Which auth?', header: 'Auth method' }, ['BetterAuth (Recommended)'])).toBe('Auth method: BetterAuth')
    expect(decidedLine({ question: 'Which checks?' }, ['Lint (Recommended)', 'Types'])).toBe('Which checks? Lint, Types')
  })
})

describe("the question hook's time", () => {
  it('is far past ten minutes and inside what a timer can hold in milliseconds', () => {
    expect(QUESTION_HOOK_TIMEOUT_S).toBeGreaterThan(600)
    expect(QUESTION_HOOK_TIMEOUT_S * 1000).toBeLessThan(2 ** 31 - 1)
  })
})
