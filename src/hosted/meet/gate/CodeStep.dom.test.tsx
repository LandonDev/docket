// @vitest-environment jsdom
/**
 * The code step: one field that takes a paste and the phone's offer, a wrong, an expired and a locked code said
 * plainly, Send it again after its wait, the address with a way back, his Preview's code, and no code to send.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Refused } from '../api'
import { CodeStep, RESEND_MS } from './CodeStep'

afterEach(cleanup)

const no = (code: string, extra: Partial<Refused> = {}): Refused => ({ ok: false, code, message: 'The service’s words.', status: 400, ...extra })
const sent = async () => ({ ok: true as const, value: { ok: true as const, confirm: 'sent' as const } })

function draw(o: { check?: (code: string) => Promise<Refused | null>; again?: typeof sent; now?: () => number; testCode?: string; capped?: boolean; onBack?: () => void; onUnavailable?: () => void } = {}) {
  return render(<CodeStep email="jwells@example.com" check={o.check ?? (async () => null)} again={o.again ?? sent} onBack={o.onBack ?? (() => {})} onUnavailable={o.onUnavailable ?? (() => {})} now={o.now} testCode={o.testCode} capped={o.capped} />)
}
const field = () => screen.getByLabelText(/The 6-digit code we sent to/) as HTMLInputElement
const type = async (value: string) => act(async () => void fireEvent.change(field(), { target: { value } }))

describe('the code step', () => {
  it('shows the address and takes the phone’s offer of the code', () => {
    draw()
    expect(screen.getByText('jwells@example.com')).toBeTruthy()
    expect(field().getAttribute('autocomplete')).toBe('one-time-code')
    expect(field().getAttribute('inputmode')).toBe('numeric')
  })

  it('takes a pasted code with words around it, and sends it once whole', async () => {
    const check = vi.fn(async () => null)
    draw({ check })
    await type('Your code: 418 203')
    expect(field().value).toBe('418203')
    expect(check).toHaveBeenCalledWith('418203')
  })

  it('says a wrong code and how many tries are left', async () => {
    draw({ check: async () => no('wrong-code', { left: 3 }) })
    await type('111111')
    expect(screen.getByRole('alert').textContent).toBe('That code is not right. 3 tries left.')
    expect(field().value).toBe('')
    expect(field().getAttribute('aria-invalid')).toBe('true')
  })

  it('says an expired code and a locked one, holds the field, and puts the way on in the line', async () => {
    let t = 1_000_000
    draw({ check: async () => no('code-expired', { status: 410 }), now: () => t })
    await type('000000')
    expect(screen.getByRole('alert').textContent).toBe('That code has expired. Send a new one in 0:30, or use another address.')
    expect(field().disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull()
    cleanup()
    draw({ check: async () => no('code-locked', { status: 429 }), now: () => t })
    t += RESEND_MS
    await type('999999')
    expect(screen.getByRole('alert').textContent).toBe('Too many wrong codes. Send a new one, or use another address.')
    expect(screen.getByRole('button', { name: 'Send a new one' })).toBeTruthy()
  })

  it('waits before Send it again, then sends and says so', async () => {
    let t = 1_000_000
    const again = vi.fn(sent)
    draw({ now: () => t, again })
    expect(screen.getByText(/You can send it again in/).textContent).toContain('0:30')
    expect(screen.queryByRole('button', { name: 'Send it again' })).toBeNull()
    t += RESEND_MS
    await act(async () => void (await new Promise((r) => setTimeout(r, 1100))))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send it again' })))
    expect(again).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('status').textContent).toBe('A new code is on its way.')
  })

  it('goes back to change the address', () => {
    const onBack = vi.fn()
    draw({ onBack })
    fireEvent.click(screen.getByRole('button', { name: 'use another address' }))
    expect(onBack).toHaveBeenCalled()
  })

  it('offers to go on without a code that is slow, once the service says it may', async () => {
    let asked = 0
    const state = vi.fn(async () => ({ ok: true as const, value: { sent: false, canSkip: ++asked >= 2 } }))
    const skip = vi.fn(async () => ({ ok: true as const, value: { ok: true as const } }))
    const onSkipped = vi.fn()
    render(<CodeStep email="jwells@example.com" owner="Landon Hale" check={async () => null} again={sent} onBack={() => {}} onUnavailable={() => {}} state={state} skip={skip} onSkipped={onSkipped} every={10} />)
    expect(screen.queryByText(/taking a while/)).toBeNull()
    // what going on costs is said before the press, and the press is a full one (44px on touch), not a link
    const line = await screen.findByText('The code is taking a while. If you go on without it, no invitation is mailed to you.')
    expect(line.getAttribute('role')).toBe('status')
    expect(screen.getByRole('button', { name: 'Go on without the code' }).getAttribute('data-variant')).toBe('secondary')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Go on without the code' })))
    expect(skip).toHaveBeenCalledTimes(1)
    expect(onSkipped).toHaveBeenCalled()
    expect(state).toHaveBeenCalledTimes(2)
  })

  it('stops asking once the code’s mail has left', async () => {
    const state = vi.fn(async () => ({ ok: true as const, value: { sent: true, canSkip: false } }))
    render(<CodeStep email="jwells@example.com" check={async () => null} again={sent} onBack={() => {}} onUnavailable={() => {}} state={state} skip={async () => ({ ok: true, value: { ok: true } })} every={10} />)
    await act(async () => void (await new Promise((r) => setTimeout(r, 80))))
    expect(state).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/taking a while/)).toBeNull()
  })

  it('shows his Preview its code, and says nothing of a mail, since a Preview mails nothing', () => {
    draw({ testCode: '418203' })
    expect(screen.getByLabelText('Enter the preview code: 418203')).toBeTruthy()
    expect(screen.queryByText(/No mail yet/)).toBeNull()
    expect(screen.queryByText(/we sent/)).toBeNull()
    expect(screen.getByRole('button', { name: 'use another address' })).toBeTruthy()
  })

  it('says when no code can be sent, and goes on unconfirmed when none ever can', async () => {
    const onUnavailable = vi.fn()
    draw({ capped: true, again: async () => ({ ok: true, value: { ok: true, confirm: 'unavailable' as never } }), onUnavailable })
    expect(screen.getByText(/We can’t send a code to/)).toBeTruthy()
    expect(screen.queryByLabelText(/code we sent to/)).toBeNull()
    // the two ways on are presses of their own, not links in a sentence that says "later"
    expect(screen.queryByText(/later/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Use another address' }).getAttribute('data-variant')).toBe('ghost')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })))
    expect(onUnavailable).toHaveBeenCalled()
  })
})
