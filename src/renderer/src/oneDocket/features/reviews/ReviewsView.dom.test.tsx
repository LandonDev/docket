// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ReviewRoundView as SummaryRound, ReviewSeatView as SummarySeat } from '@shared/contract-reviewView'
import { OverTimeTables } from './OverTime'
import { ReviewsView, stateMarkOf } from './ReviewsView'
import { keptRows, type HostReview, type WorkspaceReviews } from './workspaceReviews'

afterEach(cleanup)

const MIN = 60_000
const NOW = Date.UTC(2026, 11, 19, 21, 0)
const seat = (label: string, model: string, score?: number): SummarySeat => ({ label, model, state: score === undefined ? 'unheard' : 'scored', ...(score !== undefined ? { score } : {}) })
const round = (n: number, beganAt: number, seats: SummarySeat[], verdict: SummaryRound['verdict'] = 'not-yet'): SummaryRound => ({
  n, by: 'thread', recipe: 'Council', beganAt, readEndedAt: beganAt + 10 * MIN, fixedAt: null, readMs: 10 * MIN, fixMs: null, verdict, seats, findings: null
})
const review = (id: string, title: string, rounds: SummaryRound[], over: Partial<HostReview> = {}): HostReview => ({
  id, sessionId: `s-${id}`, environmentId: 'box', source: 'review', recipe: 'Council', by: 'thread', state: 'passed', round: rounds.length,
  seats: rounds.at(-1)?.seats ?? [], since: (rounds.at(-1)?.beganAt ?? NOW) + 20 * MIN, rounds, title, ...over
})
const data = (reviews: HostReview[], hosts: WorkspaceReviews['hosts'] = [{ environmentId: 'box', state: 'online' }]): WorkspaceReviews => ({ reviews, hosts })
const view = (d: WorkspaceReviews, open = vi.fn()) => render(<ReviewsView data={d} label="Trail guide" now={NOW} close={vi.fn()} open={open} retry={vi.fn()} />)

it('lists what is in review now apart from what is over, each build with its scores across rounds, and opens a thread', () => {
  const passed = review('a', 'Review the captions', [round(1, NOW - 200 * MIN, [seat('Opus', 'claude-opus-5-5', 6)]), round(2, NOW - 150 * MIN, [seat('Opus', 'claude-opus-5-5', 9)], 'pass')])
  const reading = review('b', 'Redraw the map', [round(1, NOW - 9 * MIN, [{ ...seat('Opus', 'claude-opus-5-5'), state: 'reading' }], null)], { state: 'reading', since: NOW - 9 * MIN })
  const open = vi.fn()
  view(data([passed, reading]), open)
  const rows = [...document.querySelectorAll('[data-review-row]')]
  expect(rows.map((r) => r.getAttribute('data-review-row'))).toEqual(['b', 'a'])
  expect(rows[0].textContent).toContain('Reading')
  expect(rows[0].textContent).toContain('9 min so far')
  expect(rows[1].textContent).toContain('Opus 6 → 9')
  expect(rows[1].textContent).toContain('2 rounds in 1 hr')
  expect(screen.getByText('2 reviews, 2 rounds and 1 hr 10 min each on average')).toBeTruthy()
  fireEvent.click(rows[1])
  expect(open).toHaveBeenCalledWith(passed)
})

it('says no reviews once every computer answered, draws bones while the first read is out, and names a computer that failed', () => {
  view(data([]))
  expect(screen.getByText('No reviews yet')).toBeTruthy()
  cleanup()
  view(data([], [{ environmentId: 'box', state: 'loading' }]))
  expect(screen.queryByText('No reviews yet')).toBeNull()
  cleanup()
  view(data([], [{ environmentId: 'box', state: 'online' }, { environmentId: 'mac', state: 'failed' }]))
  expect(screen.getByText('A computer did not answer')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
})

it('marks a review by its state: amber only at the cap the engine ended it on, a Stop press plain, red when no reviewer ran, a missing score as no score', () => {
  expect(stateMarkOf({ state: 'ended', verdict: 'not-yet', cap: 10, round: 10 })).toEqual({ state: 'waiting', word: 'At cap' })
  expect(stateMarkOf({ state: 'stopped', verdict: 'not-yet', cap: 10, round: 10 })).toEqual({ state: 'stopped', word: 'Stopped' })
  expect(stateMarkOf({ state: 'ended', verdict: 'none-ran', round: 1 })).toEqual({ state: 'failed', word: 'No reviewer ran' })
  expect(stateMarkOf({ state: 'ended', verdict: null, round: 1 })).toEqual({ state: 'stopped', word: 'Ended' })
  view(data([review('c', 'Sort the credits', [round(1, NOW - 60 * MIN, [seat('Opus', 'claude-opus-5-5')], null)], { state: 'ended' })]))
  expect(document.querySelector('[data-review-row]')!.textContent).toContain('Opus no score')
})

it('sums the period by reviewer and week, with no score where none was heard', () => {
  const r = review('a', 'One', [round(1, NOW - 2 * 86_400_000, [seat('Opus', 'claude-opus-5-5', 8), seat('Gemini', 'gemini-4-neon')], 'pass')], { builder: { provider: 'claude', model: 'claude-fable-5-2' } })
  render(<OverTimeTables reviews={[r]} from={NOW - 30 * 86_400_000} now={NOW} />)
  const reviewers = screen.getByRole('region', { name: 'By reviewer' })
  expect(reviewers.textContent).toContain('8.0')
  expect(reviewers.textContent).toContain('No score')
  expect(screen.getByRole('region', { name: 'Scores by week' }).querySelectorAll('thead th')).toHaveLength(6)
  expect(screen.getByRole('region', { name: 'By builder' }).textContent).toContain('1.0')
})

it('keeps a review that did not move as the same object, so a push redraws only the rows it changed', () => {
  const a = review('a', 'One', [round(1, NOW - 60 * MIN, [seat('Opus', 'claude-opus-5-5', 9)], 'pass')])
  const b = review('b', 'Two', [round(1, NOW - 50 * MIN, [seat('Opus', 'claude-opus-5-5', 8)], 'pass')])
  const next = keptRows([a, b], [{ ...a }, { ...b, state: 'ended' }])
  expect(next[0]).toBe(a)
  expect(next[1]).not.toBe(b)
})

it('puts the newest week first and leaves a reviewer that never scored out of the weeks', () => {
  const r = review('a', 'One', [round(1, NOW - 2 * 86_400_000, [seat('Opus', 'claude-opus-5-5', 8), seat('Gemini', 'gemini-4-neon')], 'pass')])
  render(<OverTimeTables reviews={[r]} from={NOW - 30 * 86_400_000} now={NOW} />)
  const weeks = screen.getByRole('region', { name: 'Scores by week' })
  const heads = [...weeks.querySelectorAll('thead th')].map((th) => th.textContent)
  expect(heads[1]).toBe(new Date(NOW - 30 * 86_400_000 + 4 * 7 * 86_400_000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))
  expect(weeks.querySelectorAll('tbody tr')).toHaveLength(1)
  expect(weeks.querySelector('tbody td:nth-child(2)')!.textContent).toBe('8.0')
  // Narrow, the older weeks and the lesser columns give way; the scores and the result stay.
  expect(weeks.querySelector('thead th:nth-child(4)')!.className).toContain('@max-[36rem]/overtime:hidden')
  // By reviewer keeps its last score, where a review ended.
  expect(screen.getByRole('region', { name: 'By reviewer' }).querySelector('thead th:nth-child(4)')!.className).not.toContain('hidden')
})
