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

type Route = (path: string, init: RequestInit) => { status: number; body: unknown } | undefined
let route: Route = () => undefined
const calls: { path: string; init: RequestInit }[] = []

beforeEach(() => {
  calls.length = 0
  history.replaceState(null, '', `/d/${ID}#k=${KEY}`)
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    calls.push({ path, init })
    const r = route(path, init)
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
    expect(statusOf(booking({ calendar: 'pending' }), 'Landon', false).line).toBe('The calendar invitation will follow.')
    expect(statusOf(booking({ who: { name: 'Jordan Wells', confirmed: false } }), 'Landon', false).line).toBe('The invitation was not mailed, since your address was not confirmed. This page is your record.')
    expect(statusOf(booking({ test: true }), 'Landon', false).line).toMatch(/Preview/)
    expect(statusOf(booking({ state: 'asked', calendar: 'none' }), 'Landon', false)).toMatchObject({ title: 'Requested', glyph: 'asked' })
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
    expect(await screen.findByText('The calendar invitation will follow.')).toBeTruthy()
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
    expect(await screen.findByText(/^Changes were possible until .+\. To change it now, write to Landon\.$/)).toBeTruthy()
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
})
