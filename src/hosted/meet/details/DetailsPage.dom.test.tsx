// @vitest-environment jsdom
/**
 * A booking's own page against a stand-in service: the words for each state, the arrival from Book asked after until
 * the calendar is written or twelve seconds pass, a key that opens nothing, his change rule, and a cancel the
 * calendar makes wait.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { arrive } from '../nav'
import type { BookingFront } from '../wire'
import { dayWords, detectZone, momentWords, wallOf, zoneLong } from '../zone'
import { statusOf } from './DetailsPage'

const ID = 'Bk3dEf6hIj9kLm0p'
const KEY = 'K'.repeat(43)
const START = Date.now() + 3 * 86_400_000
const booking = (over: Partial<BookingFront> = {}): BookingFront => ({
  state: 'booked',
  calendar: 'written',
  start: START,
  end: START + 1_800_000,
  minutes: 30,
  title: 'Intro call',
  owner: { name: 'Landon Hale', face: false },
  job: 'Purdue Esports',
  zone: 'America/Chicago',
  slug: 'intro',
  typeId: 'call30',
  place: { kind: 'video', video: 'meet' },
  join: 'https://meet.google.com/qfd-wkzn-hty',
  who: { name: 'Jordan Wells', email: 'jwells@example.com', confirmed: true },
  change: { allowed: true, until: START - 12 * 3_600_000 },
  ...over
})

type Answer = { status: number; body: unknown }
type Route = (path: string, init: RequestInit) => Answer | Promise<Answer> | undefined
let route: Route = () => undefined
const calls: { path: string; init: RequestInit }[] = []

beforeEach(() => {
  calls.length = 0
  vi.stubGlobal('scrollTo', vi.fn())
  Element.prototype.scrollIntoView = vi.fn()
  history.replaceState(null, '', `/d/${ID}#k=${KEY}`)
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    calls.push({ path, init })
    const r = await route(path, init)
    if (!r) throw new TypeError('Failed to fetch')
    return { ok: r.status < 400, status: r.status, json: async () => r.body } as Response
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const { DetailsPage } = await import('./DetailsPage')

describe('a booking’s words', () => {
  it('says each state once, in plain words', () => {
    expect(statusOf(booking(), 'Landon', false)).toMatchObject({ title: 'You’re booked', line: 'The invitation went to jwells@example.com.', glyph: 'tick' })
    expect(statusOf(booking({ calendar: 'pending' }), 'Landon', false).line).toBe('The calendar invitation hasn’t been sent yet.')
    expect(statusOf(booking({ who: { name: 'Jordan Wells', confirmed: false } }), 'Landon', false).line).toBe('The invitation was not mailed, since your address was not confirmed. This page is your record.')
    expect(statusOf(booking({ test: true }), 'Landon', false).line).toMatch(/Preview/)
    expect(statusOf(booking({ state: 'asked', calendar: 'none' }), 'Landon', false)).toMatchObject({ title: 'Requested', line: 'Landon confirms or declines. You’ll hear by mail at jwells@example.com, and on this page.', glyph: 'asked' })
    // a saved link read later: what is true then
    expect(statusOf(booking({ state: 'taken' }), 'Landon', false).title).toBe('That time is no longer open')
    expect(statusOf(booking({ test: true }), 'Landon', false).line).toBe('Preview: no calendar was written and no mail was sent.')
    expect(statusOf(booking({ state: 'declined' }), 'Landon', false)).toMatchObject({ title: 'Landon declined this request', line: '' })
    expect(statusOf(booking({ state: 'lapsed' }), 'Landon', false).title).toBe('Landon did not answer in time')
    expect(statusOf(booking({ state: 'cancelled', cancelledBy: 'owner' }), 'Landon', false).title).toBe('Landon cancelled this meeting')
    expect(statusOf(booking(), 'Landon', true)).toMatchObject({ title: 'Booking your time', glyph: 'wait' })
  })

  it('says an invitation that went is being updated, not that none was sent, while a change is written', () => {
    const updating = booking({ calendar: 'pending', onCalendar: true })
    // what is true however the update ends: the time on this page is the one to keep
    expect(statusOf(updating, 'Landon', false).line).toBe('The invitation hasn’t been updated yet. Use the time shown here.')
    expect(statusOf(updating, 'Landon', false, true).line).toBe('The invitation hasn’t been updated yet. Use the new time shown here.')
    // with no word of the calendar, today's words
    expect(statusOf(booking({ calendar: 'pending' }), 'Landon', false, true).line).toBe('The calendar invitation hasn’t been sent yet.')
  })
})

describe('a booking’s page', () => {
  it('asks after a new booking until its calendar is written, then says where the invitation went', async () => {
    let reads = 0
    route = (path) => (path === `/m/booking/${ID}` ? { status: 200, body: ++reads < 3 ? booking({ state: 'booking', calendar: 'pending' }) : booking() } : undefined)
    arrive({ id: ID, state: 'booking' })
    render(<DetailsPage id={ID} every={10} within={2_000} />)
    expect(await screen.findByText('Booking your time')).toBeTruthy()
    expect(await screen.findByText('The invitation went to jwells@example.com.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'You’re booked' })).toBeTruthy()
    expect(calls.every((c) => (c.init.headers as Record<string, string>).Authorization === `Bearer k:${KEY}`)).toBe(true)
  })

  it('stops asking after its time and says no invitation has gone yet', async () => {
    route = () => ({ status: 200, body: booking({ state: 'booking', calendar: 'pending' }) })
    arrive({ id: ID, state: 'booking' })
    render(<DetailsPage id={ID} every={10} within={60} />)
    expect(await screen.findByText('The calendar invitation hasn’t been sent yet.')).toBeTruthy()
    const asked = calls.length
    await act(() => new Promise((ok) => setTimeout(ok, 80)))
    expect(calls.length).toBe(asked)
  })

  it('says there is no booking for a key that opens nothing, or no key', async () => {
    route = () => ({ status: 404, body: { ok: false, code: 'gone', message: 'There is nothing here.' } })
    render(<DetailsPage id={ID} />)
    expect(await screen.findByText('There is no booking here')).toBeTruthy()
    cleanup()
    history.replaceState(null, '', `/d/${ID}`)
    render(<DetailsPage id={ID} />)
    expect(screen.getByText('There is no booking here')).toBeTruthy()
  })

  it('offers no change past his rule, and says until when it could', async () => {
    route = () => ({ status: 200, body: booking({ change: { allowed: true, until: Date.now() - 3_600_000 } }) })
    render(<DetailsPage id={ID} />)
    // the invitation was mailed: its reply is the way to him
    expect(await screen.findByText(/^Changes were possible until .+\. To change it now, reply to the invitation\.$/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Reschedule' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
  })

  it('waits while the calendar writes the meeting, then cancels', async () => {
    let tries = 0
    let state: BookingFront['state'] = 'booked'
    route = (path) => {
      if (path === `/m/booking/${ID}`) return { status: 200, body: booking({ state, ...(state === 'cancelled' ? { cancelledBy: 'visitor' as const } : {}) }) }
      if (path === `/m/booking/${ID}/cancel`) {
        if (++tries === 1) return { status: 409, body: { ok: false, code: 'wait', message: 'The calendar is still writing this meeting.' } }
        state = 'cancelled'
        return { status: 200, body: { ok: true } }
      }
      return undefined
    }
    render(<DetailsPage id={ID} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel meeting' }))
    expect(await screen.findByText('One moment: the calendar is still writing this meeting.')).toBeTruthy()
    expect(await screen.findByText('You cancelled this meeting', undefined, { timeout: 4_000 })).toBeTruthy()
    expect(tries).toBe(2)
  }, 8_000)

  it('keeps its words true to the state: a request’s link, a Preview’s link, a request’s time', async () => {
    route = () => ({ status: 200, body: booking({ state: 'asked', calendar: 'none', join: undefined }) })
    render(<DetailsPage id={ID} />)
    expect(await screen.findByText('The link will appear here if Landon approves.')).toBeTruthy()
    cleanup()
    route = () => ({ status: 200, body: booking({ calendar: 'none', join: undefined, test: true }) })
    render(<DetailsPage id={ID} />)
    await screen.findByText('Preview: no calendar was written and no mail was sent.')
    expect(screen.queryByText(/will follow/)).toBeNull()
    cleanup()
    route = () => ({ status: 200, body: booking({ state: 'declined', calendar: 'none' }) })
    render(<DetailsPage id={ID} />)
    expect(await screen.findByText('Asked for')).toBeTruthy()
    expect(screen.queryByText('Was')).toBeNull()
    expect(screen.getByRole('button', { name: 'See other times' })).toBeTruthy()
  })

  it('asks him directly past the rule when no invitation was mailed', async () => {
    route = () => ({ status: 200, body: booking({ who: { name: 'Jordan Wells', confirmed: false }, change: { allowed: true, until: Date.now() - 3_600_000 } }) })
    render(<DetailsPage id={ID} />)
    expect(await screen.findByText(/To change it now, ask Landon directly\.$/)).toBeTruthy()
  })

  it('names the zone a new time is picked in, and the booking it moves', async () => {
    route = (path) => (path === `/m/booking/${ID}` ? { status: 200, body: booking() } : path.startsWith(`/m/booking/${ID}/slots`) ? { status: 200, body: { minutes: 30, slots: [] } } : undefined)
    render(<DetailsPage id={ID} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Reschedule' }))
    expect(await screen.findByText(/^Intro call is booked for /)).toBeTruthy()
    expect(screen.getByText(/^Landon is on Central Time/)).toBeTruthy()
  })

  it('lets Keep it end the tries while the calendar is still writing, and keeps the meeting', async () => {
    let tries = 0
    route = (path) => {
      if (path === `/m/booking/${ID}`) return { status: 200, body: booking() }
      if (path === `/m/booking/${ID}/cancel`) return ++tries, { status: 409, body: { ok: false, code: 'wait', message: 'The calendar is still writing this meeting.' } }
      return undefined
    }
    render(<DetailsPage id={ID} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel meeting' }))
    expect(await screen.findByText('Cancelling this meeting')).toBeTruthy()
    const keep = screen.getByRole('button', { name: 'Keep it' }) as HTMLButtonElement
    expect(keep.disabled).toBe(false)
    await act(async () => fireEvent.click(keep))
    await act(() => new Promise((ok) => setTimeout(ok, 2_300)))
    expect(tries).toBe(1)
    expect(screen.getByRole('heading', { name: 'You’re booked' })).toBeTruthy()
  }, 8_000)

  it('keeps the dialog while a try is in flight, Keep it live throughout, and then says what happened', async () => {
    let tries = 0
    let state: BookingFront['state'] = 'booked'
    let answer!: (r: Answer) => void
    route = (path) => {
      if (path === `/m/booking/${ID}`) return { status: 200, body: booking({ state, ...(state === 'cancelled' ? { cancelledBy: 'visitor' as const } : {}) }) }
      if (path === `/m/booking/${ID}/cancel`) {
        if (++tries === 1) return { status: 409, body: { ok: false, code: 'wait', message: 'The calendar is still writing this meeting.' } }
        return new Promise<Answer>((ok) => (answer = ok))
      }
      return undefined
    }
    render(<DetailsPage id={ID} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel meeting' }))
    expect(await screen.findByText('Cancelling this meeting')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Keep it' }) as HTMLButtonElement).disabled).toBe(false)
    // the second try goes out: nothing can stop it now, so a Keep it pressed waits for its answer, which decides
    await act(() => new Promise((ok) => setTimeout(ok, 2_200)))
    expect(tries).toBe(2)
    const keep = screen.getByRole('button', { name: 'Keep it' }) as HTMLButtonElement
    expect(keep.disabled).toBe(false)
    await act(async () => fireEvent.click(keep))
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    state = 'cancelled'
    await act(async () => answer({ status: 200, body: { ok: true } }))
    expect(await screen.findByText('You cancelled this meeting')).toBeTruthy()
  }, 8_000)

  it('keeps the meeting when Keep it was pressed during a try the calendar made wait', async () => {
    let tries = 0
    let answer!: (r: Answer) => void
    route = (path) => {
      if (path === `/m/booking/${ID}`) return { status: 200, body: booking() }
      if (path === `/m/booking/${ID}/cancel`) return ++tries, new Promise<Answer>((ok) => (answer = ok))
      return undefined
    }
    render(<DetailsPage id={ID} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Cancel meeting' })))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Keep it' })))
    await act(async () => answer({ status: 409, body: { ok: false, code: 'wait', message: 'The calendar is still writing this meeting.' } }))
    await act(() => new Promise((ok) => setTimeout(ok, 2_300)))
    expect(tries).toBe(1)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByRole('heading', { name: 'You’re booked' })).toBeTruthy()
  }, 8_000)

  it('keeps an open cancel through its request when the change deadline passes, and offers none after', async () => {
    vi.useFakeTimers({ toFake: ['setInterval'] })
    try {
      let answer!: (r: Answer) => void
      route = (path) => {
        if (path === `/m/booking/${ID}`) return { status: 200, body: booking({ change: { allowed: true, until: Date.now() + 300 } }) }
        if (path === `/m/booking/${ID}/cancel`) return new Promise<Answer>((ok) => (answer = ok))
        return undefined
      }
      render(<DetailsPage id={ID} />)
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
      await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Cancel meeting' })))
      // the deadline passes while the request is out, and the page's clock reads it
      await act(() => new Promise((ok) => setTimeout(ok, 400)))
      await act(async () => vi.advanceTimersByTime(30_000))
      expect(screen.getByRole('alertdialog')).toBeTruthy()
      await act(async () => answer({ status: 409, body: { ok: false, code: 'too-late', message: 'This meeting can no longer be changed online.' } }))
      // the answer is read where it was asked
      expect(screen.getByText('This meeting can no longer be changed online.')).toBeTruthy()
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Keep it' })))
      expect(screen.queryByRole('alertdialog')).toBeNull()
      // a new attempt meets the rule
      expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Reschedule' })).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  }, 8_000)

  it('moves a meeting already in the calendar, says the invitation is not updated yet, and asks until it is', async () => {
    const later = START + 86_400_000
    let start = START
    let calendar: BookingFront['calendar'] = 'written'
    let reads = 0
    route = (path, init) => {
      if (path === `/m/booking/${ID}`) {
        // the calendar's update is written on the third read after the move
        if (calendar === 'pending' && ++reads >= 3) calendar = 'written'
        return { status: 200, body: booking({ start, end: start + 1_800_000, calendar, onCalendar: true }) }
      }
      if (path.startsWith(`/m/booking/${ID}/slots`)) return { status: 200, body: { minutes: 30, slots: [later] } }
      if (path === `/m/booking/${ID}/move`) return (start = JSON.parse(String(init.body)).start), (calendar = 'pending'), { status: 200, body: { ok: true } }
      return undefined
    }
    render(<DetailsPage id={ID} every={10} within={2_000} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Reschedule' }))
    fireEvent.click(await screen.findByRole('button', { name: /, \d{1,2}:\d{2}\s[AP]M$/ }))
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Move here' })))
    expect(await screen.findByText('The invitation hasn’t been updated yet. Use the new time shown here.')).toBeTruthy()
    // the notice names the zone the new time was picked in
    const notice = await screen.findByText(/^Moved to /)
    expect(notice.textContent!.endsWith(` ${zoneLong(detectZone(), later, 'en-US')}.`)).toBe(true)
    expect(await screen.findByText('The invitation went to jwells@example.com.')).toBeTruthy()
  })

  it('keeps the moved words true once the watch ends with the update still unwritten', async () => {
    const later = START + 86_400_000
    let start = START
    let calendar: BookingFront['calendar'] = 'written'
    route = (path, init) => {
      if (path === `/m/booking/${ID}`) return { status: 200, body: booking({ start, end: start + 1_800_000, calendar, onCalendar: true }) }
      if (path.startsWith(`/m/booking/${ID}/slots`)) return { status: 200, body: { minutes: 30, slots: [later] } }
      if (path === `/m/booking/${ID}/move`) return (start = JSON.parse(String(init.body)).start), (calendar = 'pending'), { status: 200, body: { ok: true } }
      return undefined
    }
    render(<DetailsPage id={ID} every={10} within={60} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Reschedule' }))
    fireEvent.click(await screen.findByRole('button', { name: /, \d{1,2}:\d{2}\s[AP]M$/ }))
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Move here' })))
    expect(await screen.findByText('The invitation hasn’t been updated yet. Use the new time shown here.')).toBeTruthy()
    await act(() => new Promise((ok) => setTimeout(ok, 120)))
    const asked = calls.length
    await act(() => new Promise((ok) => setTimeout(ok, 60)))
    // the watch has ended: no more asking, and the words still hold
    expect(calls.length).toBe(asked)
    expect(screen.getByText('The invitation hasn’t been updated yet. Use the new time shown here.')).toBeTruthy()
  })

  it('checks a week past the loaded days in Move, never calling it empty', async () => {
    // the one open time sits near the end of the first 31 days; the next stretch is still being read
    const near = Date.now() + 29 * 86_400_000
    route = (path) => {
      if (path === `/m/booking/${ID}`) return { status: 200, body: booking() }
      if (path.startsWith(`/m/booking/${ID}/slots`)) {
        const from = Number(/from=(\d+)/.exec(path)![1])
        return from <= Date.now() ? { status: 200, body: { minutes: 30, slots: [near] } } : new Promise<Answer>(() => {})
      }
      return undefined
    }
    render(<DetailsPage id={ID} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Reschedule' }))
    await screen.findByRole('button', { name: /, \d{1,2}:\d{2}\s[AP]M$/ })
    // the strip opens on that time's week; the next is past the days read
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Later week' })))
    expect(await screen.findByText(/^Checking the week of [A-Z][a-z]+ \d{1,2}…$/)).toBeTruthy()
    expect(screen.queryByText(/^Nothing is open/)).toBeNull()
    // no day of that week is called empty to a reader
    expect(screen.queryAllByRole('button', { name: /, nothing open$/ }).filter((b) => !(b as HTMLButtonElement).disabled)).toHaveLength(0)
  })

  it('shows a move the service accepted at once, keeps it through a slow and a failed read, and reads again on Try again', async () => {
    const later = START + 86_400_000
    let start = START
    let moved = false
    let answer: ((r: Answer) => void) | null = null
    route = (path, init) => {
      if (path === `/m/booking/${ID}`) return moved ? new Promise<Answer>((ok) => (answer = ok)) : { status: 200, body: booking() }
      if (path.startsWith(`/m/booking/${ID}/slots`)) return { status: 200, body: { minutes: 30, slots: [later] } }
      if (path === `/m/booking/${ID}/move`) return (start = JSON.parse(String(init.body)).start), (moved = true), { status: 200, body: { ok: true } }
      return undefined
    }
    render(<DetailsPage id={ID} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Reschedule' }))
    // the press went with the receipt: the focus starts on Move's title
    expect(document.activeElement).toBe(await screen.findByRole('heading', { name: 'Pick a new time' }))
    fireEvent.click(await screen.findByRole('button', { name: /, \d{1,2}:\d{2}\s[AP]M$/ }))
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Move here' })))
    // before the read answers: the new day and the rule moved with it, never the old receipt
    const zone = detectZone()
    expect(screen.getByText(dayWords(wallOf(zone, later).date, 'en-US').long)).toBeTruthy()
    expect(screen.queryByText(dayWords(wallOf(zone, START).date, 'en-US').long)).toBeNull()
    expect(screen.getByText(`You can reschedule or cancel until ${momentWords(later - 12 * 3_600_000, zone, 'h12', 'en-US')}.`.replace(/\s+/g, ' '))).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'You’re booked' }))
    expect(start).toBe(later)
    await act(async () => answer!({ status: 503, body: { ok: false, code: 'unreachable', message: 'The service did not answer.' } }))
    // the read failed: the moved booking stays, with a way to read it again
    expect(screen.getByText('Couldn’t load the latest details.')).toBeTruthy()
    expect(screen.getByText(dayWords(wallOf(zone, later).date, 'en-US').long)).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })))
    expect(screen.getByText('Loading the latest details…')).toBeTruthy()
    await act(async () => answer!({ status: 200, body: booking({ start: later, end: later + 1_800_000 }) }))
    expect(screen.queryByText(/latest details/)).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'You’re booked' }))
  })

  it('goes back from Move to Reschedule, the focus with it', async () => {
    route = (path) => (path === `/m/booking/${ID}` ? { status: 200, body: booking() } : path.startsWith(`/m/booking/${ID}/slots`) ? { status: 200, body: { minutes: 30, slots: [] } } : undefined)
    render(<DetailsPage id={ID} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Reschedule' }))
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: /Your booking/ })))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Reschedule' }))
  })

  it('shows a cancel the service accepted at once, keeps it through a slow and a failed read, and reads again on Try again', async () => {
    let cancelled = false
    let answer: ((r: Answer) => void) | null = null
    route = (path) => {
      if (path === `/m/booking/${ID}`) return cancelled ? new Promise<Answer>((ok) => (answer = ok)) : { status: 200, body: booking() }
      if (path === `/m/booking/${ID}/cancel`) return (cancelled = true), { status: 200, body: { ok: true } }
      return undefined
    }
    render(<DetailsPage id={ID} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Cancel meeting' })))
    // before the read answers: the meeting is off, and the focus is on the words that say so
    expect(screen.getByRole('heading', { name: 'You cancelled this meeting' })).toBeTruthy()
    expect(screen.queryByText('You’re booked')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'You cancelled this meeting' }))
    await act(async () => answer!({ status: 503, body: { ok: false, code: 'unreachable', message: 'The service did not answer.' } }))
    expect(screen.getByRole('heading', { name: 'You cancelled this meeting' })).toBeTruthy()
    expect(screen.getByText('Couldn’t load the latest details.')).toBeTruthy()
    const press = screen.getByRole('button', { name: 'Try again' })
    press.focus()
    await act(async () => fireEvent.click(press))
    // the press goes while the read runs: the focus waits on the line
    expect(document.activeElement).toBe(screen.getByText('Loading the latest details…').closest('p'))
    await act(async () => answer!({ status: 503, body: { ok: false, code: 'unreachable', message: 'The service did not answer.' } }))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Try again' }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })))
    await act(async () => answer!({ status: 200, body: booking({ state: 'cancelled', cancelledBy: 'visitor' }) }))
    expect(screen.queryByText(/latest details/)).toBeNull()
    expect(screen.getByRole('heading', { name: 'You cancelled this meeting' })).toBeTruthy()
  })

  it('moves the focus to the rule’s words when the rule takes a focused press away', async () => {
    vi.useFakeTimers({ toFake: ['setInterval'] })
    try {
      route = () => ({ status: 200, body: booking({ change: { allowed: true, until: Date.now() + 300 } }) })
      render(<DetailsPage id={ID} />)
      const press = await screen.findByRole('button', { name: 'Reschedule' })
      press.focus()
      await act(() => new Promise((ok) => setTimeout(ok, 400)))
      await act(async () => vi.advanceTimersByTime(30_000))
      expect(screen.queryByRole('button', { name: 'Reschedule' })).toBeNull()
      expect((document.activeElement as HTMLElement).textContent).toMatch(/^Changes were possible until /)
    } finally {
      vi.useRealTimers()
    }
  })

  it('offers no new time in Move once the rule passes, and says why where the list was', async () => {
    vi.useFakeTimers({ toFake: ['setInterval'] })
    try {
      const later = START + 86_400_000
      route = (path) => (path === `/m/booking/${ID}` ? { status: 200, body: booking({ change: { allowed: true, until: Date.now() + 300 } }) } : path.startsWith(`/m/booking/${ID}/slots`) ? { status: 200, body: { minutes: 30, slots: [later] } } : undefined)
      render(<DetailsPage id={ID} />)
      fireEvent.click(await screen.findByRole('button', { name: 'Reschedule' }))
      const time = await screen.findByRole('button', { name: /, \d{1,2}:\d{2}\s[AP]M$/ })
      time.focus()
      await act(() => new Promise((ok) => setTimeout(ok, 400)))
      await act(async () => vi.advanceTimersByTime(30_000))
      expect(screen.queryByRole('button', { name: /, \d{1,2}:\d{2}\s[AP]M$/ })).toBeNull()
      const why = screen.getByText(/^Changes were possible until .+\. To change it now, reply to the invitation\.$/)
      expect(document.activeElement).toBe(why)
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens Cancel afresh after a failed attempt, with no word of the old failure', async () => {
    route = (path) => {
      if (path === `/m/booking/${ID}`) return { status: 200, body: booking() }
      if (path === `/m/booking/${ID}/cancel`) return { status: 500, body: { ok: false, code: 'server', message: 'Something went wrong on our side.' } }
      return undefined
    }
    render(<DetailsPage id={ID} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Cancel meeting' })))
    expect(await screen.findByText('Something went wrong on our side.')).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Keep it' })))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await screen.findByRole('button', { name: 'Cancel meeting' })
    expect(screen.queryByText('Something went wrong on our side.')).toBeNull()
  })

  it('says no join link yet, and where to get one, while the calendar is pending', async () => {
    route = () => ({ status: 200, body: booking({ calendar: 'pending', join: undefined }) })
    render(<DetailsPage id={ID} />)
    expect(await screen.findByText('No join link yet. Check this page again, or ask Landon for the link.')).toBeTruthy()
    expect(screen.queryByText(/will follow/)).toBeNull()
  })

  it('drops a move’s notice once the meeting is cancelled', async () => {
    const later = START + 86_400_000
    let start = START
    let state: BookingFront['state'] = 'booked'
    route = (path, init) => {
      if (path === `/m/booking/${ID}`) return { status: 200, body: booking({ start, end: start + 1_800_000, state, ...(state === 'cancelled' ? { cancelledBy: 'visitor' as const } : {}) }) }
      if (path.startsWith(`/m/booking/${ID}/slots`)) return { status: 200, body: { minutes: 30, slots: [later] } }
      if (path === `/m/booking/${ID}/move`) return (start = JSON.parse(String(init.body)).start), { status: 200, body: { ok: true } }
      if (path === `/m/booking/${ID}/cancel`) return (state = 'cancelled'), { status: 200, body: { ok: true } }
      return undefined
    }
    render(<DetailsPage id={ID} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Reschedule' }))
    fireEvent.click(await screen.findByRole('button', { name: /, \d{1,2}:\d{2}\s[AP]M$/ }))
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Move here' })))
    expect(await screen.findByText(/^Moved to /)).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Cancel meeting' })))
    expect(await screen.findByText('You cancelled this meeting')).toBeTruthy()
    expect(screen.queryByText(/^Moved to /)).toBeNull()
  })

  it('tells a phone call’s caller where the number is, true to the invitation', async () => {
    const phone = { kind: 'phone', calls: 'them' } as const
    route = () => ({ status: 200, body: booking({ place: phone, join: undefined, who: { name: 'Jordan Wells', confirmed: false } }) })
    render(<DetailsPage id={ID} />)
    expect(await screen.findByText('You call Landon; ask Landon for the number.')).toBeTruthy()
    cleanup()
    // pending: a write that may fail or clash promises no invitation, so him
    route = () => ({ status: 200, body: booking({ place: phone, join: undefined, calendar: 'pending' }) })
    render(<DetailsPage id={ID} />)
    expect(await screen.findByText('You call Landon; ask Landon for the number.')).toBeTruthy()
    cleanup()
    // a change being written to a meeting already in the calendar: its invitation went
    route = () => ({ status: 200, body: booking({ place: phone, join: undefined, calendar: 'pending', onCalendar: true }) })
    render(<DetailsPage id={ID} />)
    expect(await screen.findByText('You call Landon; the number is in the invitation.')).toBeTruthy()
    cleanup()
    route = () => ({ status: 200, body: booking({ place: phone, join: undefined }) })
    render(<DetailsPage id={ID} />)
    expect(await screen.findByText('You call Landon; the number is in the invitation.')).toBeTruthy()
  })

  it('never says changes were possible until a time before a booking just made', async () => {
    route = () => ({ status: 200, body: booking({ change: { allowed: true, until: Date.now() - 3_600_000 } }) })
    arrive({ id: ID, state: 'booking' })
    render(<DetailsPage id={ID} every={10} within={200} />)
    expect(await screen.findByText(/^This booking can no longer be changed here\. /)).toBeTruthy()
    expect(screen.queryByText(/^Changes were possible/)).toBeNull()
  })
})

