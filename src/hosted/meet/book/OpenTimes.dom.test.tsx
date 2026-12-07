// @vitest-environment jsdom
/**
 * The next open times (docs/DESIGN.md "The public meeting pages"): the visitor's own day headings, each time named in
 * full, the pressed time marked, a day with nothing open said to a screen reader with the next that has a time, and
 * the list's foot saying how far it reaches.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OpenTimes, type More } from './OpenTimes'
import { daysOf } from './times'

beforeEach(() => vi.stubGlobal('scrollTo', vi.fn()))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const ZONE = 'America/New_York'
// Monday the 14th: 10:00 and 10:30; Wednesday the 16th: 2:00 PM (Tuesday has nothing)
const SLOTS = [Date.parse('2026-12-14T15:00:00Z'), Date.parse('2026-12-14T15:30:00Z'), Date.parse('2026-12-16T19:00:00Z')]
const MORE: More = { loading: false, through: Date.parse('2027-01-13T05:00:00Z'), done: true }

/** The list with a stand-in loader, as the pages hold it: a further look is in flight until `later` answers (null: it
 * failed). */
function Live({ later }: { later: () => Promise<number[] | null> }) {
  const [slots, setSlots] = useState(SLOTS)
  const [more, setMore] = useState<More>({ ...MORE, done: false })
  const onMore = async () => {
    setMore((m) => ({ ...m, loading: true, failed: null }))
    const got = await later()
    if (!got) return setMore((m) => ({ ...m, loading: false, failed: 'Times did not load.' }))
    setSlots((s) => [...s, ...got])
    setMore((m) => ({ loading: false, through: m.through + 31 * 86_400_000, done: got.length === 0 }))
  }
  return <OpenTimes days={daysOf(slots, ZONE)} zone={ZONE} clock="h12" locale="en-US" firstDay={0} today="2026-12-13" picked={null} onPick={() => {}} more={more} onMore={() => void onMore()} />
}
const JAN20 = Date.parse('2027-01-20T15:00:00Z')
const lineOf = (re: RegExp) => screen.getByText((_, el) => el?.tagName === 'P' && re.test(el.textContent ?? ''))

function draw(o: { picked?: number | null; more?: More; slots?: number[] } = {}) {
  const onPick = vi.fn()
  const onMore = vi.fn()
  render(<OpenTimes days={daysOf(o.slots ?? SLOTS, ZONE)} zone={ZONE} clock="h12" locale="en-US" firstDay={0} today="2026-12-13" picked={o.picked ?? null} onPick={onPick} more={o.more ?? MORE} onMore={onMore} />)
  return { onPick, onMore }
}

describe('the open times', () => {
  it('puts the times under the visitor’s day headings, tomorrow said, each time named in full', () => {
    const { onPick } = draw()
    expect(screen.getByRole('heading', { name: /Monday, December 14/ }).textContent).toContain('Tomorrow')
    expect(screen.getByRole('heading', { name: 'Wednesday, December 16' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Monday, December 14, 10:30 AM' }))
    expect(onPick).toHaveBeenCalledWith(SLOTS[1])
  })

  it('marks the pressed time', () => {
    draw({ picked: SLOTS[0]! })
    expect(screen.getByRole('button', { name: 'Monday, December 14, 10:00 AM' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Monday, December 14, 10:30 AM' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('says a day with nothing open, and where the next open time is', async () => {
    draw()
    const tuesday = screen.getByRole('button', { name: 'Tuesday, December 15, nothing open' })
    await act(async () => fireEvent.click(tuesday))
    // seen: the day asked for and the day shown in its place, so the strip's mark moving makes sense; heard: its first time
    const line = screen.getByText('Nothing is open on Tuesday, December 15. Showing Wednesday, December 16.')
    expect(line.querySelector('.sr-only')?.textContent).toBe(' Its first open time is 2:00 PM.')
    expect(screen.getByRole('button', { name: 'Monday, December 14' }).getAttribute('aria-current')).toBeNull()
  })

  it('looks further past a day with nothing, then names the first open day it finds', async () => {
    let answer!: (got: number[] | null) => void
    render(<Live later={() => new Promise((ok) => (answer = ok))} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Saturday, December 19, nothing open' })))
    expect(lineOf(/^Nothing is open on Saturday, December 19\. Looking further\.$/)).toBeTruthy()
    await act(async () => answer([JAN20]))
    expect(lineOf(/^Nothing is open on Saturday, December 19\. Showing Wednesday, January 20\. Its first open time is 10:00 AM\.$/)).toBeTruthy()
    expect(window.scrollTo).toHaveBeenCalled()
  })

  it('says how far a further look searched when it found nothing', async () => {
    let answer!: (got: number[] | null) => void
    render(<Live later={() => new Promise((ok) => (answer = ok))} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Later week' })))
    expect(lineOf(/^Nothing is open that week\. Looking further\.$/)).toBeTruthy()
    await act(async () => answer([]))
    expect(lineOf(/^Nothing is open that week, nor after it through Saturday, February 13\.$/)).toBeTruthy()
  })

  it('says a failed further look at the strip, with Try again, and then what it found', async () => {
    const answers: ((got: number[] | null) => void)[] = []
    render(<Live later={() => new Promise((ok) => answers.push(ok))} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Saturday, December 19, nothing open' })))
    await act(async () => answers[0]!(null))
    // said once, at the strip: the list's foot holds back its own
    expect(lineOf(/^Nothing is open on Saturday, December 19\. Later times did not load\. Try again$/)).toBeTruthy()
    expect(screen.getAllByText('Try again')).toHaveLength(1)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })))
    expect(answers).toHaveLength(2)
    expect(lineOf(/^Nothing is open on Saturday, December 19\. Looking further\.$/)).toBeTruthy()
    await act(async () => answers[1]!([JAN20]))
    expect(lineOf(/^Nothing is open on Saturday, December 19\. Showing Wednesday, January 20\./)).toBeTruthy()
  })

  it('says a failed Look further on an empty month where it was pressed, and tries again', () => {
    const { onMore } = draw({ slots: [], more: { ...MORE, done: false, failed: 'Times did not load.' } })
    expect(screen.getByText('Times did not load.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onMore).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Look further' })).toBeNull()
  })

  it('says how far the list reaches, and an empty month is the page’s one empty state', () => {
    draw()
    expect(screen.getByText((_, el) => el?.tagName === 'P' && el.textContent === 'Nothing more is open through Wednesday, January 13. Look further')).toBeTruthy()
    expect(screen.getByText('Wednesday, January 13.').className).toContain('whitespace-nowrap')
    cleanup()
    draw({ slots: [] })
    expect(screen.getByText('Nothing is open in the next 31 days')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Look further' })).toBeTruthy()
    // no strip of dead days over an empty month
    expect(screen.queryByRole('button', { name: 'Later week' })).toBeNull()
  })

  it('goes back past an empty week to the closest earlier day, never forward to the week just left', async () => {
    // Monday the 14th, then nothing until Wednesday, January 6
    draw({ slots: [SLOTS[0]!, Date.parse('2027-01-06T19:00:00Z')] })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Later week' })))
    expect(screen.getByText('Nothing is open that week. Showing Wednesday, January 6.')).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Earlier week' })))
    expect(screen.getByText('Nothing is open that week. Showing Monday, December 14.')).toBeTruthy()
  })
})

