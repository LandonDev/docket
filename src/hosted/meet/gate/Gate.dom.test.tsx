// @vitest-environment jsdom
/**
 * The gate (docs/DESIGN.md "The public meeting pages"): its own checks before anything is sent, a refusal that names
 * a field landing on that field in its words, the domain rule said before a word is typed, the hidden field only a
 * script fills, and the line on who sees the answers.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Refused } from '../api'
import type { Gate as GateShape } from '../wire'
import { addressOf, checkDraft, emptyDraft, Gate, keptLine } from './Gate'

afterEach(cleanup)

const GATE: GateShape = {
  email: 'required',
  domains: ['example.edu'],
  questions: [
    { id: 'side', label: 'Which side are you on?', type: 'choice', required: true, options: ['Staff', 'Volunteer'] },
    { id: 'notes', label: 'Anything else?', type: 'long', required: false }
  ]
}
const refused = (field: string | undefined, message: string): Refused => ({ ok: false, code: 'gate', message, status: 400, ...(field ? { field } : {}) })
const draw = (onSubmit: (d: ReturnType<typeof emptyDraft>) => Promise<Refused | null>, gate = GATE) => render(<Gate gate={gate} draft={emptyDraft()} kept="Landon sees your name." onSubmit={onSubmit} />)

describe('the gate', () => {
  it('says the domain rule before a word is typed, and marks what is optional', () => {
    draw(async () => null)
    expect(screen.getByText('@example.edu')).toBeTruthy()
    expect(screen.getByText('Optional')).toBeTruthy()
    expect(screen.getByText('Landon sees your name.')).toBeTruthy()
  })

  it('names each empty field on Continue and sends nothing', async () => {
    const onSubmit = vi.fn(async () => null)
    draw(onSubmit)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Continue' })))
    expect(screen.getByText('Enter your name.')).toBeTruthy()
    expect(screen.getByText('Enter your email.')).toBeTruthy()
    expect(screen.getByText('Pick one.')).toBeTruthy()
    expect(screen.getByLabelText('Name').getAttribute('aria-invalid')).toBe('true')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Name')))
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('writes his one domain after the typed words, at the field’s start, and tells a reader the rule', () => {
    draw(async () => null)
    const email = screen.getByLabelText('Email') as HTMLInputElement
    expect(email.className).not.toContain('text-end')
    fireEvent.change(email, { target: { value: 'jwells' } })
    const suffix = document.querySelector('[data-meet-domain]')!
    expect(suffix.getAttribute('aria-hidden')).toBe('true')
    expect(suffix.textContent).toBe('jwells@example.edu')
    const described = email.getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)?.textContent)
    expect(described).toContain('An address at example.edu. The part before the @ is enough.')
    fireEvent.change(email, { target: { value: 'jwells@example.edu' } })
    expect(document.querySelector('[data-meet-domain]')).toBeNull()
  })

  it('holds the address to his domains', () => {
    expect(checkDraft(GATE, { ...emptyDraft(), name: 'A', email: 'a@example.net', answers: { side: 'Staff' } }).email).toBe('Use an address at example.edu.')
    expect(checkDraft(GATE, { ...emptyDraft(), name: 'A', email: 'jwells', answers: { side: 'Staff' } })).toEqual({})
    expect(checkDraft({ ...GATE, domains: ['example.com', 'example.edu'] }, { ...emptyDraft(), name: 'A', email: 'a@b.org', answers: { side: 'Staff' } }).email).toBe('Use an address at example.com or example.edu.')
    expect(addressOf(GATE, 'jwells')).toBe('jwells@example.edu')
    expect(addressOf(GATE, 'jwells@example.edu')).toBe('jwells@example.edu')
  })

  it('lands a refusal that names a field on that field, in its words', async () => {
    draw(async () => refused('email', 'That address cannot answer this poll.'))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Jordan Wells' } })
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'jwells' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Staff' }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Continue' })))
    const line = await screen.findByText('That address cannot answer this poll.')
    expect(screen.getByLabelText('Email').getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByLabelText('Email').getAttribute('aria-describedby')?.split(' ')[0]).toBe(line.id)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Email')))
  })

  it('says a refusal with no field over Continue', async () => {
    draw(async () => refused(undefined, 'Too many tries from here. Wait a few minutes.'), { email: 'off', domains: [], questions: [] })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Jordan Wells' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Continue' })))
    expect((await screen.findByRole('alert')).textContent).toBe('Too many tries from here. Wait a few minutes.')
  })

  it('sends what was typed, the hidden field empty', async () => {
    const onSubmit = vi.fn(async () => null)
    draw(onSubmit, { email: 'optional', domains: [], questions: [] })
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: 'a@example.com' } })
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ada' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Continue' })))
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Ada', email: 'a@example.com', answers: {}, website: '' })
    const trap = document.querySelector<HTMLInputElement>('input[name="website"]')!
    expect(trap.tabIndex).toBe(-1)
    expect(trap.closest('[aria-hidden="true"]')).toBeTruthy()
  })

  it('writes the line on who sees what and how long it is kept', () => {
    expect(keptLine({ owner: 'Landon', email: true, questions: true, names: true, keepDays: 30, closes: 'the poll closes' })).toBe(
      'Landon sees your name, email, answers, and times. Others who answer see your name and times. They are kept until 30 days after the poll closes, and your own link can remove them sooner.'
    )
    expect(keptLine({ owner: 'Landon', email: false, questions: false, keepDays: 1, closes: 'the poll closes' })).toBe('Landon sees your name and times. They are kept until 1 day after the poll closes, and your own link can remove them sooner.')
  })
})
