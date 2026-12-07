// @vitest-environment jsdom
/**
 * A poll's page as a visitor meets it, against a stand-in service: a poll that is not there, one that did not load
 * (with Retry), one that closed or where he picked a time (the visitor's own answer read only, the time ringed), the
 * names rule on everyone's answers, a stale gate nonce read again once, and his Preview's marker on the gate.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keepToken } from '../keep'
import type { Cell, PollGrid } from '../wire'

const ID = 'Ab3dEf6hIj9kLm0p'
const KEY = 'K'.repeat(43)
const START = Date.parse('2026-12-14T15:00:00Z')
const cells: Cell[] = [0, 1].flatMap((d) => [0, 1].map((r) => ({ i: d * 2 + r, start: START + d * 86_400_000 + r * 1_800_000, end: START + d * 86_400_000 + (r + 1) * 1_800_000 })))
const OWNER = { name: 'Landon Hale', face: false }
const OPEN = { kind: 'poll', state: 'open', title: 'Spring LAN planning call', owner: OWNER, job: 'Purdue Esports', zone: 'America/Chicago', gate: { email: 'off', domains: [], questions: [] }, confirm: false, keepDays: 30, nonce: 'n1' }
const grid = (over: Partial<PollGrid> = {}): PollGrid => ({
  state: 'open',
  title: 'Spring LAN planning call',
  owner: OWNER,
  job: 'Purdue Esports',
  zone: 'America/Chicago',
  mode: 'times',
  slot: 30,
  length: 30,
  cells,
  keepDays: 30,
  me: { name: 'Jordan Wells', confirmed: false, cells: '1000', sent: true },
  group: { count: 2, people: [{ name: 'Sam Ortiz', cells: '1100' }, { name: 'Dana Reyes', cells: '2100' }] },
  ...over
})

type Route = (path: string, init: RequestInit) => { status: number; body: unknown } | undefined
let route: Route = () => undefined
const calls: { path: string; init: RequestInit }[] = []

beforeEach(() => {
  calls.length = 0
  history.replaceState(null, '', `/p/${ID}`)
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    calls.push({ path, init })
    const r = route(path, init)
    if (!r) throw new TypeError('Failed to fetch')
    return { ok: r.status < 400, status: r.status, json: async () => r.body } as Response
  })
})
afterEach(() => {
  cleanup()
  sessionStorage.clear()
  vi.unstubAllGlobals()
})

const { PollPage } = await import('./PollPage')
const draw = (preview: string | null = null) => render(<PollPage id={ID} preview={preview} />)

describe('a poll’s page', () => {
  it('says there is no poll at an address that holds none', async () => {
    route = () => ({ status: 404, body: { ok: false, code: 'gone', message: 'There is nothing here.' } })
    draw()
    expect(await screen.findByText('There is no poll here')).toBeTruthy()
  })

  it('says a page that did not load, and Retry opens it', async () => {
    let up = false
    route = (path) => (!up ? undefined : path === `/m/poll/${ID}` ? { status: 200, body: OPEN } : undefined)
    draw()
    expect(await screen.findByText('This page cannot be reached right now')).toBeTruthy()
    up = true
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry' })))
    expect(await screen.findByLabelText('Name')).toBeTruthy()
    expect(document.title).toBe('Spring LAN planning call')
  })

  it('says a closed poll with its title, and nothing more without the visitor’s link', async () => {
    route = () => ({ status: 200, body: { kind: 'poll', state: 'closed', title: 'Fall banquet planning', owner: OWNER, job: 'Purdue Esports', nonce: 'n' } })
    draw()
    expect(await screen.findByText('This poll is closed.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Fall banquet planning' })).toBeTruthy()
    expect(screen.queryByRole('grid')).toBeNull()
  })

  it('shows a visitor back on their link their answer read only, the time he picked ringed', async () => {
    history.replaceState(null, '', `/p/${ID}#r=${KEY}`)
    route = (path, init) => {
      if (path === `/m/poll/${ID}`) return { status: 200, body: { kind: 'poll', state: 'picked', title: 'Fall banquet planning', owner: OWNER, job: 'Purdue Esports', nonce: 'n' } }
      if (path === `/m/poll/${ID}/grid` && (init.headers as Record<string, string>).Authorization === `Bearer r:${KEY}`) return { status: 200, body: grid({ state: 'picked', picked: { start: START + 1_800_000, end: START + 3_600_000 } }) }
      return undefined
    }
    draw()
    const g = await screen.findByRole('grid', { name: 'Your times' })
    expect(g.getAttribute('aria-readonly')).toBe('true')
    // a sentence's long day, the span kept whole, the zone it is read in, the time set in medium
    const line = screen.getByText(/^Landon picked /)
    expect(line.textContent).toMatch(/^Landon picked Monday, December 14, \d{1,2}:\d{2}\u00a0to\u00a0\d{1,2}:\d{2}\u00a0[AP]M [A-Za-z ]+ Time\.$/)
    expect(line.querySelector('.font-medium')?.textContent).toMatch(/^Monday, December 14, /)
    // the answer's fills are named beside its heading
    expect(screen.getByText('Free')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /the time picked$/ })).toHaveLength(1)
  })

  it('shows everyone’s answers by name when he left names on, and who is free on a press', async () => {
    keepToken(ID, 'tok', Date.now())
    route = (path) => (path === `/m/poll/${ID}` ? { status: 200, body: OPEN } : path === `/m/poll/${ID}/grid` ? { status: 200, body: grid() } : undefined)
    draw()
    // Content that arrives over the bones stays out of jsdom's reading until the reveal, which jsdom never plays: `hidden`.
    const everyone = await screen.findByRole('tab', { name: 'Everyone', hidden: true }, { timeout: 5000 })
    await act(async () => fireEvent.click(everyone))
    const g = await screen.findByRole('grid', { name: 'Everyone’s times', hidden: true })
    const first = g.querySelector<HTMLElement>('[data-i="0"]')!
    expect(first.getAttribute('aria-label')).toMatch(/, 2 of 3 free, 1 if needed$/)
    fireEvent.click(first, { detail: 1 })
    // the time in weight, then who, each name whole
    expect((await screen.findByText(/Sam\sOrtiz and you are free\. Dana\sReyes if needed\.$/)).textContent).toContain('\u00a0')
  })

  it('shows only a count when he turned names off', async () => {
    keepToken(ID, 'tok', Date.now())
    route = (path) => (path === `/m/poll/${ID}` ? { status: 200, body: OPEN } : path === `/m/poll/${ID}/grid` ? { status: 200, body: grid({ group: { count: 3 } }) } : undefined)
    draw()
    expect(await screen.findByText('3 others have answered', {}, { timeout: 5000 })).toBeTruthy()
    expect(screen.queryByRole('tab')).toBeNull()
  })

  it('reads a stale nonce again and sends the gate once more, unseen; his Preview rides along', async () => {
    const enters: Record<string, unknown>[] = []
    let fronts = 0
    route = (path, init) => {
      if (path === `/m/poll/${ID}`) return { status: 200, body: { ...OPEN, nonce: `n${++fronts}` } }
      if (path === `/m/poll/${ID}/enter`) {
        const body = JSON.parse(String(init.body))
        enters.push(body)
        return body.nonce === 'n1' ? { status: 409, body: { ok: false, code: 'nonce', message: 'Try again.' } } : { status: 200, body: { ok: true, token: 'tok', confirm: 'sent', testCode: '418203' } }
      }
      return undefined
    }
    draw('previewtoken0001')
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Jordan Wells' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Continue' })))
    await waitFor(() => expect(screen.getByLabelText('Enter the preview code: 418203')).toBeTruthy(), { timeout: 6000 })
    expect(enters.map((e) => e.nonce)).toEqual(['n1', 'n2'])
    // the ticket rides each read of the front as a credential of its own
    const reads = calls.filter((c) => c.path === `/m/poll/${ID}`)
    expect(reads.length).toBe(2)
    expect(reads.every((c) => (c.init.headers as Record<string, string>).Authorization === 'Bearer t:previewtoken0001')).toBe(true)
    expect(enters.every((e) => e.preview === 'previewtoken0001')).toBe(true)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
