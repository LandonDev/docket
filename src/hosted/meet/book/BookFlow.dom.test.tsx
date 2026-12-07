// @vitest-environment jsdom
/**
 * The booking flow where it can go wrong between the page and the service (review 4's code findings, each pinned): a
 * repeated Book answered with no key, a session kept through the code, a refused Book's hold let go, a personal link's
 * stale nonce sent once more, reads that cross on a booking's page, `?t=` kept through the length choice, and a
 * Book in flight when the visitor leaves.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keepToken, tokenFor } from '../keep'
import { arrive } from '../nav'
import type { Result } from '../api'
import type { Booked, BookingFront, PageType } from '../wire'
import { ConfirmSheet, type SheetDo } from './ConfirmSheet'

const OWNER = { name: 'Sam Owner', face: false }
const MEET = { kind: 'video', video: 'meet' } as const
const CALL30: PageType = { id: 'call30', minutes: 30, place: MEET, questions: [] }
const LIVE = {
  kind: 'page', state: 'live', title: 'Intro call', owner: OWNER, job: 'Esports', zone: 'America/Chicago',
  types: [CALL30], gate: { email: 'required', domains: [], questions: [] }, confirm: false, mode: 'instant',
  change: { allowed: true, untilMinutes: 720 }, keepDays: 90, nonce: 'n1'
}
const day = (n: number, hourUtc: number) => {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + n)
  d.setUTCHours(hourUtc, 0, 0, 0)
  return d.getTime()
}
const SLOTS = [day(2, 15), day(2, 16), day(3, 15)]
type Route = (path: string, init: RequestInit) => { status: number; body: unknown } | undefined | 'throw' | Promise<{ status: number; body: unknown }>
let route: Route = () => undefined
const calls: { path: string; init: RequestInit }[] = []

beforeEach(() => {
  calls.length = 0
  vi.stubGlobal('scrollTo', vi.fn())
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    calls.push({ path, init })
    const r0 = route(path, init)
    const r = r0 instanceof Promise ? await r0 : r0
    if (!r || r === 'throw') throw new TypeError('Failed to fetch')
    return { ok: r.status < 400, status: r.status, json: async () => r.body } as Response
  })
})
afterEach(() => {
  cleanup()
  sessionStorage.clear()
  vi.unstubAllGlobals()
})

const { BookPage } = await import('./BookPage')
const { DetailsPage } = await import('../details/DetailsPage')
const at = (path: string) => history.replaceState(null, '', path)

describe('the booking flow against the service', () => {
  it('stays put when a repeated Book is answered with no key, and says the time is booked', async () => {
    keepToken('b:intro', 'S'.repeat(43), Date.now())
    at(`/b/intro/call30?t=${SLOTS[1]}`)
    let books = 0
    route = (path) => {
      if (path === '/m/page/intro') return { status: 200, body: LIVE }
      if (path.startsWith('/m/page/intro/slots')) return { status: 200, body: { minutes: 30, slots: SLOTS } }
      if (path === '/m/page/intro/hold') return { status: 200, body: { ok: true, hold: 'H'.repeat(16), until: Date.now() + 300_000 } }
      if (path === '/m/page/intro/release') return { status: 200, body: { ok: true } }
      if (path === '/m/page/intro/book') return ++books === 1 ? 'throw' : { status: 200, body: { ok: true, id: 'B'.repeat(16), state: 'booking' } }
      return undefined
    }
    render(<BookPage slug="intro" type="call30" />)
    await screen.findByText(/Held for you until/, undefined, { timeout: 3000 })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Book' })))
    await screen.findByText(/could not be reached/)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Book' })))
    expect(await screen.findByText('This time is booked, but its page could not be opened here.')).toBeTruthy()
    const idems = calls.filter((c) => c.path === '/m/page/intro/book').map((c) => JSON.parse(String(c.init.body)).idem)
    expect(idems[0]).toBe(idems[1])
    expect(location.pathname).toBe('/b/intro/call30')
  })

  it('keeps the session through a confirm refusal and the right code', async () => {
    keepToken('b:intro', 'S'.repeat(43), Date.now())
    at('/b/intro/call30')
    let confirmed = false
    route = (path) => {
      if (path === '/m/page/intro') return { status: 200, body: LIVE }
      if (path.startsWith('/m/page/intro/slots')) return confirmed ? { status: 200, body: { minutes: 30, slots: SLOTS } } : { status: 403, body: { ok: false, code: 'confirm', message: 'Confirm your address first.' } }
      if (path === '/m/code') return (confirmed = true), { status: 200, body: { ok: true } }
      if (path === '/m/code/state') return { status: 200, body: { sent: true, canSkip: false } }
      return undefined
    }
    render(<BookPage slug="intro" type="call30" />)
    const field = await screen.findByLabelText(/The 6-digit code we sent/, undefined, { timeout: 3000 })
    await act(async () => fireEvent.change(field, { target: { value: '123456' } }))
    await screen.findByRole('region', { name: /Open times/ }, { timeout: 3000 })
    expect(tokenFor('b:intro', Date.now())).toBe('S'.repeat(43))
  })

  it('lets a hold go when Book is answered taken, and drops the time from the list', async () => {
    const onTaken = vi.fn()
    const run: Extract<SheetDo, { kind: 'book' }> = {
      kind: 'book',
      ask: false,
      hold: vi.fn(async () => ({ ok: true as const, value: { ok: true as const, hold: 'h1', until: Date.now() + 300_000 } })),
      release: vi.fn(),
      book: vi.fn(async () => ({ ok: false as const, code: 'taken', message: 'Taken.', status: 409, next: [SLOTS[2]!] }))
    }
    const props = { type: CALL30, owner: OWNER, hisZone: 'America/Chicago', zone: 'America/Chicago', clock: 'h12' as const, locale: 'en-US', wide: true, run, onClose: vi.fn(), onPick: vi.fn(), onTaken, onRefused: vi.fn() }
    const view = render(<ConfirmSheet {...props} start={SLOTS[0]!} />)
    await screen.findByText(/Held for you until/)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Book' })))
    await screen.findByText('That time was just taken')
    expect(run.release).toHaveBeenCalledWith('h1')
    expect(onTaken).toHaveBeenCalledWith(SLOTS[0])
    view.rerender(<ConfirmSheet {...props} start={null} />)
    expect(run.release).toHaveBeenCalledTimes(1)
  })

  it('sends a personal link once more on a stale nonce, and says another refusal in its own words', async () => {
    at(`/b/intro/call30#i=${'i'.repeat(43)}`)
    let enters = 0
    route = (path) => {
      if (path === '/m/page/intro') return { status: 200, body: LIVE }
      if (path === '/m/page/intro/enter') return ++enters === 1 ? { status: 409, body: { ok: false, code: 'nonce', message: 'This page is out of date.' } } : { status: 429, body: { ok: false, code: 'rate', message: 'Too many tries from here. Wait a few minutes.' } }
      return undefined
    }
    render(<BookPage slug="intro" type="call30" />)
    expect(await screen.findByText('Too many tries from here. Wait a few minutes.', undefined, { timeout: 6000 })).toBeTruthy()
    expect(enters).toBe(2)
    expect(screen.queryByText('This link was already used.')).toBeNull()
  }, 10_000)

  it('never lets a slow first read put back an older state on a booking’s page', async () => {
    const ID = 'Bk3dEf6hIj9kLm0p'
    const START = Date.now() + 3 * 86_400_000
    const b = (o: Partial<BookingFront>): BookingFront => ({
      state: 'booked', calendar: 'written', start: START, end: START + 1_800_000, minutes: 30, title: 'Intro call', owner: OWNER, job: 'Esports', zone: 'America/Chicago', slug: 'intro', typeId: 'call30',
      place: MEET, join: 'https://meet.google.com/qfd-wkzn-hty', who: { name: 'A Visitor', confirmed: true }, change: { allowed: true, until: START - 3_600_000 }, ...o
    })
    history.replaceState(null, '', `/d/${ID}#k=${'K'.repeat(43)}`)
    let reads = 0
    route = (path) => {
      if (path !== `/m/booking/${ID}`) return undefined
      reads++
      if (reads === 1) return new Promise((ok) => setTimeout(() => ok({ status: 200, body: b({ state: 'booking', calendar: 'pending', join: undefined }) }), 300))
      return { status: 200, body: b({}) }
    }
    arrive({ id: ID, state: 'booking' })
    render(<DetailsPage id={ID} every={20} within={2_000} />)
    await act(() => new Promise((ok) => setTimeout(ok, 600)))
    expect(screen.getByText('The invitation is in the calendar.')).toBeTruthy()
    expect(screen.queryByText('The calendar invitation will follow.')).toBeNull()
  })

  it('keeps `?t=` through the choice of a length', async () => {
    const TWO = { ...LIVE, types: [CALL30, { ...CALL30, id: 'call15', minutes: 15 }] }
    at(`/b/intro?t=${SLOTS[1]}`)
    route = (path) => (path === '/m/page/intro' ? { status: 200, body: TWO } : undefined)
    render(<BookPage slug="intro" />)
    fireEvent.click(await screen.findByRole('button', { name: /30 min/ }))
    expect(location.pathname + location.search).toBe(`/b/intro/call30?t=${SLOTS[1]}`)
  })

  it('holds a Book in flight when the visitor leaves: the hold goes only after its answer, the session stays', async () => {
    keepToken('b:intro', 'S'.repeat(43), Date.now())
    const TWO = { ...LIVE, types: [CALL30, { ...CALL30, id: 'call15', minutes: 15 }] }
    at(`/b/intro/call30?t=${SLOTS[1]}`)
    let bookDone!: (r: { status: number; body: unknown }) => void
    const order: string[] = []
    route = (path) => {
      if (path === '/m/page/intro') return { status: 200, body: TWO }
      if (path.startsWith('/m/page/intro/slots')) return { status: 200, body: { minutes: 30, slots: SLOTS } }
      if (path === '/m/page/intro/hold') return { status: 200, body: { ok: true, hold: 'H'.repeat(16), until: Date.now() + 300_000 } }
      if (path === '/m/page/intro/release') return order.push('release'), { status: 200, body: { ok: true } }
      if (path === '/m/page/intro/book') return order.push('book'), new Promise((ok) => (bookDone = ok))
      return undefined
    }
    const view = render(<BookPage slug="intro" type="call30" />)
    await screen.findByText(/Held for you until/, undefined, { timeout: 3000 })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Book' })))
    at('/b/intro')
    view.rerender(<BookPage slug="intro" />)
    await act(() => new Promise((ok) => setTimeout(ok, 30)))
    expect(order).toEqual(['book'])
    await act(async () => bookDone({ status: 401, body: { ok: false, code: 'session', message: 'Pick a time again to book it.' } }))
    await act(() => new Promise((ok) => setTimeout(ok, 50)))
    expect(order).toEqual(['book', 'release'])
    expect(tokenFor('b:intro', Date.now())).toBe('S'.repeat(43))
    expect(screen.queryByText(/Your visit timed out/)).toBeNull()
  })

  it('never walks range after range to a far `?t=`: past an empty stretch it says the time is not open', async () => {
    keepToken('b:intro', 'S'.repeat(43), Date.now())
    at('/b/intro/call30?t=9999999999999')
    route = (path) => {
      if (path === '/m/page/intro') return { status: 200, body: LIVE }
      if (path.startsWith('/m/page/intro/slots')) return { status: 200, body: { minutes: 30, slots: [] } }
      return undefined
    }
    render(<BookPage slug="intro" type="call30" />)
    expect(await screen.findByText('That time is no longer open.', undefined, { timeout: 3000 })).toBeTruthy()
    expect(calls.filter((c) => c.path.startsWith('/m/page/intro/slots')).length).toBe(1)
  })

  it('keeps Hold it again off while Book is in flight, and drops an orphaned time from the list', async () => {
    let done!: (r: Result<Booked>) => void
    const onTaken = vi.fn()
    const run: Extract<SheetDo, { kind: 'book' }> = {
      kind: 'book',
      ask: false,
      hold: vi.fn(async () => ({ ok: true as const, value: { ok: true as const, hold: 'h1', until: Date.now() + 120 } })),
      release: vi.fn(),
      book: vi.fn(() => new Promise<Result<Booked>>((ok) => (done = ok)))
    }
    const props = { type: CALL30, owner: OWNER, hisZone: 'America/Chicago', zone: 'America/Chicago', clock: 'h12' as const, locale: 'en-US', wide: true, run, onClose: vi.fn(), onPick: vi.fn(), onTaken, onRefused: vi.fn() }
    render(<ConfirmSheet {...props} start={SLOTS[0]!} />)
    await screen.findByText(/Held for you until/)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Book' })))
    // the hold's time passes while Book waits: the sheet does not call it run out under the book
    await act(() => new Promise((ok) => setTimeout(ok, 200)))
    expect(screen.queryByRole('button', { name: 'Hold it again' })).toBeNull()
    await act(async () => done({ ok: true, value: { ok: true, id: 'B'.repeat(16), state: 'booking' } as Booked }))
    expect(await screen.findByText('This time is booked, but its page could not be opened here.')).toBeTruthy()
    expect(onTaken).toHaveBeenCalledWith(SLOTS[0])
  })

  it('says a hold ran out under a Book that then fails, never a hold already past', async () => {
    let done!: (r: Result<Booked>) => void
    const run: Extract<SheetDo, { kind: 'book' }> = {
      kind: 'book',
      ask: false,
      hold: vi.fn(async () => ({ ok: true as const, value: { ok: true as const, hold: 'h1', until: Date.now() + 120 } })),
      release: vi.fn(),
      book: vi.fn(() => new Promise<Result<Booked>>((ok) => (done = ok)))
    }
    const props = { type: CALL30, owner: OWNER, hisZone: 'America/Chicago', zone: 'America/Chicago', clock: 'h12' as const, locale: 'en-US', wide: true, run, onClose: vi.fn(), onPick: vi.fn(), onRefused: vi.fn() }
    render(<ConfirmSheet {...props} start={SLOTS[0]!} />)
    await screen.findByText(/Held for you until/)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Book' })))
    await act(() => new Promise((ok) => setTimeout(ok, 200)))
    await act(async () => done({ ok: false, code: 'server', message: 'Something went wrong on our side. Try again in a moment.', status: 500 }))
    expect(screen.getByText('Your hold on this time ran out. It may still be open.')).toBeTruthy()
    expect(screen.queryByText(/Held for you until/)).toBeNull()
  })
})
