// @vitest-environment jsdom
/**
 * The confirm sheet (docs/DESIGN.md "The public meeting pages"): raising it holds the time and closing it lets the
 * hold go; a hold that lapses, too many held and a time just taken each say so; Book turns to "Booking" in its own
 * button and checks the length's questions first; Move asks nothing ahead and says the calendar's wait.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Result } from '../api'
import type { Booked, Hold, PageType } from '../wire'
import { ConfirmSheet, type SheetDo } from './ConfirmSheet'

afterEach(cleanup)

const START = Date.parse('2026-12-14T16:00:00Z')
const OWNER = { name: 'Landon Hale', face: false }
const CALL: PageType = { id: 'call30', minutes: 30, place: { kind: 'video', video: 'meet' }, questions: [] }
const TOPIC: PageType = { ...CALL, questions: [{ id: 'topic', label: 'What would you like to talk about?', type: 'long', required: true }] }
const held = (until = Date.now() + 300_000): Result<Hold> => ({ ok: true, value: { ok: true, hold: 'h1', until } })

function booking(o: Partial<Extract<SheetDo, { kind: 'book' }>> = {}): Extract<SheetDo, { kind: 'book' }> {
  return {
    kind: 'book',
    hold: vi.fn(async () => held()),
    release: vi.fn(),
    book: vi.fn(async (): Promise<Result<Booked>> => ({ ok: true, value: { ok: true, id: 'b'.repeat(16), key: 'k'.repeat(43), state: 'booking' } })),
    ask: false,
    ...o
  }
}

function draw(run: SheetDo, o: { start?: number | null; type?: PageType } = {}) {
  const props = {
    type: o.type ?? CALL,
    owner: OWNER,
    hisZone: 'America/Chicago',
    zone: 'America/New_York',
    clock: 'h12' as const,
    locale: 'en-US',
    who: { name: 'Jordan Wells', email: 'jwells@example.com' },
    wide: true,
    run,
    onClose: vi.fn(),
    onBooked: vi.fn(),
    onMoved: vi.fn(),
    onPick: vi.fn(),
    onRefused: vi.fn()
  }
  const view = render(<ConfirmSheet {...props} start={o.start === undefined ? START : o.start} />)
  return { ...view, props, shut: () => view.rerender(<ConfirmSheet {...props} start={null} />) }
}

describe('the confirm sheet', () => {
  it('holds the time as it rises and shows it in both clocks', async () => {
    const run = booking()
    draw(run)
    expect(await screen.findByText(/Held for you until/)).toBeTruthy()
    expect(run.hold).toHaveBeenCalledWith(START)
    expect(screen.getByText('Monday, December 14')).toBeTruthy()
    // his clock's line breaks, if at all, before "for", never inside "for Landon, Central Time"
    const his = screen.getByText('for Landon, Central Time')
    expect(his.className).toContain('whitespace-nowrap')
    expect(his.parentElement!.textContent).toBe('10:00 to 10:30 AM for Landon, Central Time')
    expect(screen.getByText('Jordan Wells')).toBeTruthy()
  })

  it('lets the hold go when it closes', async () => {
    const run = booking()
    const { shut } = draw(run)
    await screen.findByText(/Held for you until/)
    shut()
    expect(run.release).toHaveBeenCalledWith('h1')
  })

  it('says a time just taken and offers the next three', async () => {
    const next = [START + 1_800_000, START + 3_600_000, START + 5_400_000]
    const run = booking({ hold: vi.fn(async (): Promise<Result<Hold>> => ({ ok: false, code: 'taken', message: 'That time was just taken.', status: 409, next })) })
    const { props } = draw(run)
    expect(await screen.findByText('That time was just taken')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /12:00 PM/ }))
    expect(props.onPick).toHaveBeenCalledWith(next[1])
  })

  it('says too many held in words the visitor can act on, and offers only Back', async () => {
    const run = booking({ hold: vi.fn(async (): Promise<Result<Hold>> => ({ ok: false, code: 'held', message: 'You are holding other times already.', status: 429 })) })
    draw(run)
    expect(await screen.findByText('Too many times are held right now. Try again in a few minutes.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Book' })).toBeNull()
    // nothing to fill where nothing can be booked; Back is the one way out, across the row
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByRole('button', { name: 'Back' }).getAttribute('data-variant')).toBe('outline')
  })

  it('says a hold that ran out and holds the time again on its press', async () => {
    const run = booking({ hold: vi.fn(async () => held(Date.now() + 300)) })
    const { props } = draw(run)
    expect(await screen.findByText('Your hold on this time ran out. It may still be open.', undefined, { timeout: 2000 })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Hold it again' }))
    expect(props.onPick).toHaveBeenCalledWith(START)
  })

  it('books with the hold, one idempotency key and the answers, saying Booking meanwhile', async () => {
    let done!: (r: Result<Booked>) => void
    const run = booking({ book: vi.fn(() => new Promise<Result<Booked>>((ok) => (done = ok))) })
    const { props } = draw(run)
    await screen.findByText(/Held for you until/)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Book' })))
    expect(screen.getByRole('button', { name: 'Booking' })).toBeTruthy()
    expect(run.book).toHaveBeenCalledWith('h1', expect.stringMatching(/^[A-Za-z0-9_-]{16,64}$/), {})
    await act(async () => done({ ok: true, value: { ok: true, id: 'b'.repeat(16), key: 'k'.repeat(43), state: 'booking' } }))
    expect(props.onBooked).toHaveBeenCalled()
  })

  it('keeps the focus on Book while it works, and in the sheet when the time is taken under it', async () => {
    let done!: (r: Result<Booked>) => void
    const run = booking({ book: vi.fn(() => new Promise<Result<Booked>>((ok) => (done = ok))) })
    draw(run)
    await screen.findByText(/Held for you until/)
    const book = screen.getByRole('button', { name: 'Book' })
    book.focus()
    await act(async () => fireEvent.click(book))
    // busy, yet still focusable: the focus is not dropped while Book works
    expect(book.getAttribute('aria-disabled')).toBe('true')
    expect(book.className).toContain('aria-disabled:opacity-50')
    expect(document.activeElement).toBe(book)
    await act(async () => done({ ok: false, code: 'taken', message: 'That time was just taken.', status: 409, next: [] }))
    // Book is gone: the focus goes back to the sheet, whose title names what happened
    expect(screen.getByText('That time was just taken')).toBeTruthy()
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
  })

  it('asks the length’s own questions before it books', async () => {
    const run = booking()
    draw(run, { type: TOPIC })
    await screen.findByText(/Held for you until/)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Book' })))
    expect(run.book).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText(/What would you like to talk about/), { target: { value: 'The spring season' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Book' })))
    expect(run.book).toHaveBeenCalledWith('h1', expect.any(String), { topic: 'The spring season' })
  })

  it('says a move to a time just taken, offers the next three, and moves to one of them', async () => {
    const next = [START + 3_600_000, START + 7_200_000]
    const move = vi.fn(async (): Promise<Result<{ ok: true }>> => ({ ok: false, code: 'taken', message: 'That time was just taken.', status: 409, next }))
    const { props } = draw({ kind: 'move', from: START - 86_400_000, move })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Move here' })))
    expect(screen.getByText('That time was just taken')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Move here' })).toBeNull()
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /^12:00/ }))
    expect(props.onPick).toHaveBeenCalledWith(next[0])
  })

  it('moves with no hold, and says the calendar’s wait while it tries again', async () => {
    let done!: (r: Result<{ ok: true }>) => void
    let said!: (waiting: boolean) => void
    const move = vi.fn((_start: number, onWait: (w: boolean) => void) => ((said = onWait), new Promise<Result<{ ok: true }>>((ok) => (done = ok))))
    const { props } = draw({ kind: 'move', from: START - 86_400_000, move })
    expect(screen.queryByText(/Held for you/)).toBeNull()
    expect(screen.getByText(/^Moving from Sun Dec 13, 11:00 AM/)).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Move here' })))
    await act(async () => said(true))
    expect(screen.getByText('One moment: the calendar is still writing this meeting.')).toBeTruthy()
    await act(async () => (said(false), done({ ok: true, value: { ok: true } })))
    await waitFor(() => expect(props.onMoved).toHaveBeenCalledWith(START))
  })
})
