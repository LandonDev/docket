// @vitest-environment jsdom
/**
 * The code step every gate shares, with no gate's rules in it: the field cleans a paste and sends itself at six, a
 * dead code holds the field with its ways on in the line, Send it again waits its half minute, and what a gate adds
 * (a line of its own under Continue) is the gate's.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CantSend, CodeEntry, useCodeEntry, type Resent } from './CodeEntry'
import { EXPIRED_CODE, RESEND_MS, wrongCode, type CodeRefusal } from './words'

afterEach(cleanup)

type Opts = { check?: (code: string) => Promise<CodeRefusal | null>; again?: () => Promise<Resent>; now?: () => number; sentAt?: number | null; start?: CodeRefusal; resend?: boolean; hint?: string; onBack?: () => void }
function Step(o: Opts) {
  const entry = useCodeEntry({ check: o.check ?? (async () => null), again: o.again ?? (async () => 'sent'), now: o.now, sentAt: o.sentAt, start: o.start })
  return (
    <CodeEntry entry={entry} label="Enter the code" hint={o.hint} resend={o.resend} onBack={o.onBack ?? (() => {})}>
      <p>the gate’s own</p>
    </CodeEntry>
  )
}
const field = () => screen.getByLabelText('Enter the code') as HTMLInputElement
const type = async (value: string) => act(async () => void fireEvent.change(field(), { target: { value } }))

describe('the shared code step', () => {
  it('cleans a paste to its six digits and sends them once whole; fewer are not sent', async () => {
    const check = vi.fn(async () => null)
    render(<Step check={check} />)
    await type('41 82')
    expect(field().value).toBe('4182')
    expect(check).not.toHaveBeenCalled()
    await type('Your code: 418 203')
    expect(check).toHaveBeenCalledTimes(1)
    expect(check).toHaveBeenCalledWith('418203')
    expect(field().getAttribute('autocomplete')).toBe('one-time-code')
  })

  it('asks for all six digits when Continue is pressed early', async () => {
    const check = vi.fn(async () => null)
    render(<Step check={check} />)
    await type('418')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Continue' })))
    expect(screen.getByRole('alert').textContent).toBe('Enter all six digits.')
    expect(check).not.toHaveBeenCalled()
  })

  it('says a wrong code, empties the field and leaves it open; a dead code holds the field and puts the ways on in its line', async () => {
    let refusal: CodeRefusal = wrongCode(2)
    const t = 1_000_000
    render(<Step check={async () => refusal} now={() => t} />)
    await type('111111')
    expect(screen.getByRole('alert').textContent).toBe('That code is not right. 2 tries left.')
    expect(field().value).toBe('')
    expect(field().disabled).toBe(false)
    refusal = EXPIRED_CODE
    await type('222222')
    expect(screen.getByRole('alert').textContent).toBe('That code has expired. Send a new one in 0:30, or use another address.')
    expect(field().disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull()
  })

  it('counts the wait from when the code was asked for, and a new code opens a dead step again', async () => {
    let t = 1_000_000
    const again = vi.fn(async (): Promise<Resent> => 'sent')
    // A page that came back to its step 20 s after the ask waits the 10 s left.
    render(<Step now={() => t} sentAt={t - 20_000} start={EXPIRED_CODE} again={again} />)
    expect(screen.getByRole('alert').textContent).toContain('Send a new one in 0:10')
    t += 10_000
    await act(async () => void (await new Promise((r) => setTimeout(r, 1100))))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send a new one' })))
    expect(again).toHaveBeenCalledTimes(1)
    expect(field().disabled).toBe(false)
    expect(screen.getByRole('status').textContent).toBe('A new code is on its way.')
    expect(screen.getByText(/You can send it again in/).textContent).toContain('0:30')
  })

  it('says why another code was not sent, and says nothing when the gate went elsewhere', async () => {
    const t = 1_000_000
    let answer: Resent = { problem: 'No code can go now.' }
    render(<Step now={() => t} sentAt={t - RESEND_MS} again={async () => answer} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send it again' })))
    expect(screen.getByRole('alert').textContent).toBe('No code can go now.')
    answer = 'left'
    await type('1')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send it again' })))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('draws the gate’s own under Continue and has no way on of its own but the code, a new one, and another address', () => {
    const onBack = vi.fn()
    render(<Step onBack={onBack} hint="A code is on its way." />)
    expect(screen.getByText('the gate’s own')).toBeTruthy()
    expect(field().getAttribute('aria-describedby')).toBeTruthy()
    expect(screen.getByText('A code is on its way.')).toBeTruthy()
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Continue', 'use another address'])
    fireEvent.click(screen.getByRole('button', { name: 'use another address' }))
    expect(onBack).toHaveBeenCalled()
  })

  it('offers no mail again where none was sent', () => {
    render(<Step resend={false} />)
    expect(screen.queryByText(/No mail yet/)).toBeNull()
    expect(screen.getByRole('button', { name: 'use another address' })).toBeTruthy()
  })
})

describe('no code can be sent', () => {
  it('says the gate’s line with two presses of their own: try again, turning while it tries, and another address', () => {
    const onAgain = vi.fn()
    const onBack = vi.fn()
    const { rerender } = render(<CantSend line="We can’t send a code right now." sending={false} onAgain={onAgain} onBack={onBack} />)
    expect(screen.getByText('We can’t send a code right now.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    fireEvent.click(screen.getByRole('button', { name: 'Use another address' }))
    expect(onAgain).toHaveBeenCalledTimes(1)
    expect(onBack).toHaveBeenCalledTimes(1)
    rerender(<CantSend line="We can’t send a code right now." problem="Still not." sending onAgain={onAgain} onBack={onBack} />)
    expect((screen.getByRole('button', { name: 'Trying' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByRole('alert').textContent).toBe('Still not.')
  })
})
