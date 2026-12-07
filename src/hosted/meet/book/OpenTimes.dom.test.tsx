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
function Live({ later, first = SLOTS, done = false }: { later: () => Promise<number[] | null>; first?: number[]; done?: boolean }) {
  const [slots, setSlots] = useState(first)
  const [more, setMore] = useState<More>({ ...MORE, done })
  const onMore = async () => {
    setMore((m) => ({ ...m, loading: true, failed: null }))
    const got = await later()
    if (!got) return setMore((m) => ({ ...m, loading: false, failed: 'Times did not load.' }))
    setSlots((s) => [...s, ...got])
    setMore((m) => ({ loading: false, through: m.through + 31 * 86_400_000, done: got.length === 0 }))
  }
  return <OpenTimes days={daysOf(slots, ZONE)} zone={ZONE} clock="h12" locale="en-US" firstDay={0} today="2026-12-13" picked={null} onPick={() => {}} more={more} onMore={() => void onMore()} />
}
const JAN12 = Date.parse('2027-01-12T15:00:00Z')
const JAN18 = Date.parse('2027-01-18T15:00:00Z')
const JAN20 = Date.parse('2027-01-20T15:00:00Z')
/** Every promise `later` hands out, to answer in turn. */
const loader = () => {
  const answers: ((got: number[] | null) => void)[] = []
  return { answers, later: () => new Promise<number[] | null>((ok) => answers.push(ok)) }
}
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
    expect(lineOf(/^Nothing is open in the week of December 20\. Looking further\.$/)).toBeTruthy()
    await act(async () => answer([]))
    expect(lineOf(/^Nothing is open in the week of December 20, nor after it through Saturday, February 13\.$/)).toBeTruthy()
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

  it('keeps the empty month’s card while Look further works, its press busy and focused, and says a failure there', async () => {
    const { answers, later } = loader()
    render(<Live first={[]} done later={later} />)
    const press = screen.getByRole('button', { name: 'Look further' })
    press.focus()
    await act(async () => fireEvent.click(press))
    // the card stays, its press turning in place with the focus on it; no strip of unread days in its place
    expect(screen.getByText('Nothing is open in the next 31 days')).toBeTruthy()
    expect(press.textContent).toBe('Looking further')
    expect(press.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(press)
    expect(screen.queryByRole('button', { name: 'Later week' })).toBeNull()
    await act(async () => answers[0]!(null))
    expect(screen.getByText('Times did not load.')).toBeTruthy()
    expect(press.textContent).toBe('Try again')
    expect(document.activeElement).toBe(press)
    await act(async () => fireEvent.click(press))
    await act(async () => answers[1]!([JAN20]))
    // times came: the list takes the card's place, and the focus its first time
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Wednesday, January 20, 10:00 AM' }))
  })

  it('checks a week past the loaded days, never calling it empty, and shows a time found on Try again with no line', async () => {
    const { answers, later } = loader()
    render(<Live first={[...SLOTS, JAN12]} later={later} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Later week' })))
    expect(lineOf(/^Nothing is open in the week of December 20\. Showing Tuesday, January 12\./)).toBeTruthy()
    // the week of January 17 is past the loaded days, which end on January 13
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Later week' })))
    expect(lineOf(/^Checking the week of January 17…$/)).toBeTruthy()
    // the read is said once, at the strip
    expect(screen.queryByText('Finding later times')).toBeNull()
    expect(screen.getByRole('button', { name: 'Monday, January 18' })).toBeTruthy()
    expect(screen.queryByText(/Nothing is open in the week of January 17/)).toBeNull()
    await act(async () => answers[0]!(null))
    expect(lineOf(/^Couldn’t check the week of January 17\. Try again$/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Monday, January 18' })).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })))
    expect(lineOf(/^Checking the week of January 17…$/)).toBeTruthy()
    await act(async () => answers[1]!([JAN18]))
    // the week has a time: it is shown, and the line has nothing to explain
    expect(screen.queryByText(/week of January 17/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Monday, January 18' }).getAttribute('aria-current')).toBe('date')
  })

  it('checks a day past the loaded days, then names what is true', async () => {
    const { answers, later } = loader()
    render(<Live first={[...SLOTS, JAN12]} later={later} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Later week' })))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Thursday, January 14' })))
    expect(lineOf(/^Checking Thursday, January 14…$/)).toBeTruthy()
    await act(async () => answers[0]!([]))
    expect(lineOf(/^Nothing is open on Thursday, January 14, nor after it through Saturday, February 13\.$/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Thursday, January 14, nothing open' })).toBeTruthy()
  })

  it('drops the line when a day with times is pressed, or the list moves off the day it names', async () => {
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => (f(0), 1))
    draw({ slots: [...SLOTS, Date.parse('2026-12-17T15:00:00Z')] })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Tuesday, December 15, nothing open' })))
    expect(lineOf(/^Nothing is open on Tuesday, December 15\. Showing Wednesday, December 16\./)).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Monday, December 14' })))
    expect(screen.queryByText(/Nothing is open/)).toBeNull()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Tuesday, December 15, nothing open' })))
    // the list scrolls: the day at its top is Thursday, not the Wednesday the line names
    // the strip ends 50px down; the days before Thursday have gone up behind it
    const rect = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const day = (this as HTMLElement).dataset.day
      return { top: 0, bottom: day === undefined ? 50 : day < '2026-12-17' ? -10 : 200 } as DOMRect
    }
    try {
      await act(async () => window.dispatchEvent(new Event('scroll')))
      await act(() => new Promise((ok) => setTimeout(ok, 1_300)))
      await act(async () => window.dispatchEvent(new Event('scroll')))
    } finally {
      Element.prototype.getBoundingClientRect = rect
    }
    expect(screen.queryByText(/Nothing is open/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Thursday, December 17' }).getAttribute('aria-current')).toBe('date')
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
    expect(screen.getByText('Nothing is open in the week of December 20. Showing Wednesday, January 6.')).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Earlier week' })))
    expect(screen.getByText('Nothing is open in the week of December 27. Showing Monday, December 14.')).toBeTruthy()
  })
})

