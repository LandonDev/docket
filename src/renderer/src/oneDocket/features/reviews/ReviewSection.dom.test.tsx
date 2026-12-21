// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ReviewRoundView as ReviewRound, ReviewView as Review } from '@shared/contract-reviewView'
import { registry } from '../../../lib/connection/registry'
import { FakeTransport, HELLO } from '../../../lib/connection/testing'
import { reviewPort } from '../../../lib/threads/reviewPort'
import { sectionsFor, type PanelFacts } from '../../../lib/rightPanel'
import { ReviewBody } from './ReviewSection'
import { REVIEW_STATES } from '@shared/contract-reviews'
import { reviewLive as sharedReviewLive } from '@shared/reviewWords'
import { bindReviews } from './bind'
import { keptReviews, reviewLive } from './store'

it.each(REVIEW_STATES)('agrees with the shared review words for %s', (state) => {
  expect(reviewLive({ state })).toBe(sharedReviewLive({ state }))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const round = (n: number, over: Partial<ReviewRound> = {}): ReviewRound => ({
  n, by: 'thread', recipe: 'council', beganAt: n * 1_000, readEndedAt: n * 1_000 + 500, fixedAt: null, readMs: 500, fixMs: null, verdict: null, seats: [], findings: null, ...over
})
const review = (over: Partial<Review>): Review => ({
  id: 'r', sessionId: 's', source: 'rounds', recipe: 'council', by: 'thread', state: 'reading', round: 2, seats: [], verdict: null, findings: null, since: 0, rounds: [], ...over
})

it('watches summaries at bind and asks for the rounds only when the section mounts', async () => {
  const link = registry.add({ id: 'box', name: 'Box', routes: [], credentialRef: null }, { paused: true })
  const host = new FakeTransport('ws://test', 'local')
  host.answerHello({ ...HELLO, features: ['reviews', 'reviews.view'] })
  link.setSession(host.asTransport())
  const release = bindReviews()
  try {
    const { Section, live } = reviewPort.adds!
    expect(host.pendingMethods()).toEqual(['reviews.list'])
    const list = host.requests.shift()!
    expect(list.params).toEqual({ scope: 'all', watch: true })
    list.resolve({ reviews: [review({})] })
    await vi.waitFor(() => expect(live('box', 's')?.round).toBe(2))
    expect(host.pendingMethods()).toEqual([])
    render(<Section environmentId="box" sessionId="s" />)
    await vi.waitFor(() => expect(host.pendingMethods()).toEqual(['reviews.view']))
    await act(async () => host.requests.shift()!.resolve(review({ rounds: [round(1), round(2)] })))
    expect(await screen.findByText('Earlier rounds')).toBeTruthy()
  } finally {
    release()
    registry.remove('box')
  }
})

it('shows the round now large, each reviewer with the score it needs, and the earlier rounds alone below', () => {
  const now = [{ label: 'Opus', state: 'scored' as const, score: 8, passAt: 9 }, { label: 'Astra', state: 'reading' as const, passAt: 8 }]
  render(<ReviewBody review={review({ seats: now, rounds: [round(1, { verdict: 'not-yet', seats: [{ label: 'Opus', state: 'scored', score: 6 }], fixMs: 600_000 }), round(2, { readEndedAt: null, seats: now })] })} />)
  const seats = [...document.querySelectorAll('[data-review-seat]')]
  expect(seats.map((s) => s.getAttribute('aria-label'))).toEqual(['Opus, 8, needs 9', 'Astra, reading, needs 8'])
  // Two reviewers: the large figure; a reviewer with no score holds an em dash at the same size.
  const figures = [...document.querySelectorAll('[data-review-figure]')]
  expect(figures.map((f) => f.textContent)).toEqual(['8', '\u2013'])
  for (const f of figures) expect(f.className).toContain('text-[40px] leading-11')
  expect(figures[0].className).toContain('font-semibold tracking-[-0.02em] tabular-nums')
  expect(screen.getByText('Round 2, reading')).toBeTruthy()
  // Round 2 is the block's alone; the rail lists round 1, and nothing explains the record under it.
  expect(screen.getByText('Earlier rounds')).toBeTruthy()
  expect(screen.queryByText('Round 2')).toBeNull()
  expect(screen.getByText('Round 1')).toBeTruthy()
  expect(screen.getByText('Opus 6')).toBeTruthy()
  expect(screen.getByText('Its own council')).toBeTruthy()
  expect(screen.getByText('then 10 min of fixes')).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/Read back from/)
  // The round's two lines stack: neither runs into the other on one line.
  for (const facts of document.querySelectorAll('[data-review-section] li [data-slot=facts]')) expect(facts.className).toMatch(/(^| )flex( |$)/)
})

it('keeps a seat with no score to one line, numbers a repeated name, and steps the figure down for three or four', () => {
  const two = [{ label: 'Opus', state: 'scored' as const, score: 9, passAt: 9 }, { label: 'Opus', state: 'unheard' as const, passAt: 9 }]
  render(<ReviewBody review={review({ state: 'ended', round: 1, seats: two, rounds: [round(1, { seats: two })] })} />)
  const under = [...document.querySelectorAll('[data-review-seat]')].map((s) => s.lastElementChild!)
  expect(under.map((u) => u.textContent)).toEqual(['needs 9', 'No score heard'])
  for (const u of under) expect(u.className).toContain('whitespace-nowrap')
  expect([...document.querySelectorAll('[data-review-seat]')].map((s) => s.getAttribute('aria-label'))).toEqual(['Opus 1, 9, needs 9', 'Opus 2, no score heard, needs 9'])
  cleanup()
  const four = ['Opus', 'Astra', 'Muse', 'Gemini'].map((label, i) => ({ label, state: i === 3 ? ('skipped' as const) : ('scored' as const), score: 8, ...(i === 3 ? { why: 'limited' as const } : {}) }))
  render(<ReviewBody review={review({ seats: four, rounds: [round(2, { readEndedAt: null, seats: four })] })} />)
  for (const f of document.querySelectorAll('[data-review-figure]')) expect(f.className).toContain('text-[28px] leading-8')
  expect(screen.getByText('Limited')).toBeTruthy()
})

it('says whose numbers they are while its master reads again, and tones only a stop at the cap', () => {
  const last = round(2, { by: 'master', verdict: 'not-yet', seats: [{ label: 'Opus', state: 'scored', score: 7, passAt: 9 }] })
  render(<ReviewBody review={review({ by: 'master', state: 'waiting', waitsOn: 'master', round: 3, rounds: [round(1), last] })} />)
  expect(screen.getByText('Round 3, waiting for its master. Scores from round 2')).toBeTruthy()
  expect(screen.getByText('7')).toBeTruthy()
  cleanup()
  render(<ReviewBody review={review({ state: 'stopped', round: 10, rounds: [round(10, { seats: [{ label: 'Opus', state: 'scored', score: 8 }] })] })} />)
  expect(screen.getByText('Stopped after 10 rounds').className).toContain('text-warning')
  expect(screen.queryByText('Earlier rounds')).toBeNull()
})

it('keeps a review that did not move as the same object, so only a changed row draws again', () => {
  const a = review({ id: 'a', sessionId: 'a' })
  const b = review({ id: 'b', sessionId: 'b' })
  const same = keptReviews([a, b], [{ ...a }, { ...b }])
  expect(same.moved).toBe(false)
  const moved = keptReviews([a, b], [{ ...a }, { ...b, round: 3 }])
  expect(moved.moved).toBe(true)
  expect(moved.reviews[0]).toBe(a)
  expect(moved.reviews[1]).not.toBe(b)
})

it('lists Review only where a layout bound reviews and the thread has one, never first', () => {
  const facts: PanelFacts = { root: true, notes: true, project: false, checkout: false, agents: 0, activity: 0, computer: false, computerLive: false, results: 0, debug: false, work: false }
  expect(sectionsFor(facts).sections).not.toContain('review')
  expect(sectionsFor({ ...facts, review: true })).toEqual({ sections: ['review', 'notes'], defaultSection: 'notes' })
  // The old app binds nothing: the port is empty there.
  expect(reviewPort.adds).toBeNull()
})

it("says a live review in a row's stage place on Overview, and nothing changes without one", async () => {
  const { timingStatus } = await import('../overview/facts')
  const item = { host: { state: 'online' }, row: { stalled: false, phase: 'thread', forecast: null, job: { now: 'review' } } } as unknown as Parameters<typeof timingStatus>[0]
  const live = review({ seats: [{ label: 'Opus', state: 'scored', score: 8 }, { label: 'Astra', state: 'reading' }] })
  expect(timingStatus(item, live)).toBe('In review, round 2: Opus 8, Astra reading')
  const since = review({ seats: [{ label: 'Opus', state: 'reading', beganAt: 0 }] })
  expect(timingStatus(item, since, 5 * 60_000)).toBe('In review, round 2: Opus reading 5 min')
  expect(timingStatus(item, null)).toBeUndefined()
})

it("moves a reading seat's minutes on the minute clock, with no other change to its review", () => {
  const start = Date.UTC(2026, 11, 19, 21, 0, 30)
  vi.useFakeTimers({ now: start })
  const reading = [{ label: 'Opus', state: 'reading' as const, passAt: 9, beganAt: start - 9 * 60_000 }]
  render(<ReviewBody review={review({ seats: reading, rounds: [round(2, { readEndedAt: null, seats: reading })] })} />)
  expect(screen.getByText('Reading 9 min')).toBeTruthy()
  act(() => vi.advanceTimersByTime(60_000))
  expect(screen.getByText('Reading 10 min')).toBeTruthy()
  // The empty seat holds the figure's place with a light dash, not a heavy bar.
  expect(document.querySelector('[data-review-figure]')!.className).toContain('font-normal')
})
