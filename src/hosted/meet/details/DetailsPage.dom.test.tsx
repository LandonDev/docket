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

  it('stops asking after its time and says the invitation will follow', async () => {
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

  it('keeps the dialog while a try is in flight, Keep it live only between tries, and then says what happened', async () => {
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
    // the second try goes out: nothing can stop it now, so Keep it waits for its answer
    await act(() => new Promise((ok) => setTimeout(ok, 2_200)))
    expect(tries).toBe(2)
    expect((screen.getByRole('button', { name: 'Keep it' }) as HTMLButtonElement).disabled).toBe(true)
    state = 'cancelled'
    await act(async () => answer({ status: 200, body: { ok: true } }))
    expect(await screen.findByText('You cancelled this meeting')).toBeTruthy()
  }, 8_000)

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
    route = () => ({ status: 200, body: booking({ place: phone, join: undefined, calendar: 'pending' }) })
    render(<DetailsPage id={ID} />)
    expect(await screen.findByText('You call Landon; the number comes with the invitation.')).toBeTruthy()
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

