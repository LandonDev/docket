// @vitest-environment jsdom
/**
 * A booking page as a visitor meets it, against a stand-in service: several lengths ask for one first; a paused, an
 * ended and a missing page say so; `?t=` raises that time's sheet when it is open and says so when it is not; a
 * personal link enters with no gate, and a used one shows the gate with its one quiet line.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keepToken } from '../keep'
import type { PageType } from '../wire'

const OWNER = { name: 'Landon Hale', face: false }
const MEET = { kind: 'video', video: 'meet' } as const
const CALL15: PageType = { id: 'call15', minutes: 15, place: MEET, questions: [] }
const CALL30: PageType = { id: 'call30', minutes: 30, place: MEET, questions: [] }
const LIVE = {
  kind: 'page',
  state: 'live',
  title: 'Intro call',
  owner: OWNER,
  job: 'Purdue Esports',
  zone: 'America/Chicago',
  types: [CALL15, CALL30],
  gate: { email: 'required', domains: [], questions: [] },
  confirm: false,
  mode: 'instant',
  change: { allowed: true, untilMinutes: 720 },
  keepDays: 90,
  nonce: 'n1'
}
const day = (n: number, hourUtc: number) => {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + n)
  d.setUTCHours(hourUtc, 0, 0, 0)
  return d.getTime()
}
const SLOTS = [day(2, 15), day(2, 16), day(3, 15)]

type Route = (path: string, init: RequestInit) => { status: number; body: unknown } | undefined
let route: Route = () => undefined
const calls: { path: string; init: RequestInit }[] = []

beforeEach(() => {
  calls.length = 0
  vi.stubGlobal('scrollTo', vi.fn())
  Element.prototype.scrollIntoView = vi.fn()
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

const { BookPage } = await import('./BookPage')
const at = (path: string) => history.replaceState(null, '', path)
/** The service: the page's front, its slots (the first stretch alone), a hold, and an entry by a good link. */
const service =
  (front: unknown = LIVE): Route =>
  (path, init) => {
    if (path === '/m/page/intro') return { status: 200, body: front }
    if (path.startsWith('/m/page/intro/slots')) {
      const from = Number(/from=(\d+)/.exec(path)![1])
      return { status: 200, body: { minutes: 30, slots: SLOTS.filter((s) => s >= from && from < SLOTS[0]!) } }
    }
    if (path === '/m/page/intro/hold') return { status: 200, body: { ok: true, hold: 'h1', until: Date.now() + 300_000 } }
    if (path === '/m/page/intro/enter') {
      const b = JSON.parse(String(init.body)) as { link?: string }
      if (b.link === 'i'.repeat(43)) return { status: 200, body: { ok: true, token: 'S'.repeat(43), confirm: 'none' } }
      return { status: 400, body: { ok: false, code: 'gate', message: 'Enter your name.', field: 'name' } }
    }
    return undefined
  }

describe('a booking page', () => {
  it('asks for a length first when there are several', async () => {
    at('/b/intro')
    route = service()
    render(<BookPage slug="intro" />)
    expect(await screen.findByText('Choose a length')).toBeTruthy()
    expect(screen.getByRole('button', { name: /15 min/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /30 min/ })).toBeTruthy()
    expect(screen.queryByLabelText('Name')).toBeNull()
  })

  it('says a paused page and an ended one with their titles, and a missing one', async () => {
    at('/b/intro/call30')
    route = service({ kind: 'page', state: 'paused', title: 'Intro call', owner: OWNER, job: 'Purdue Esports', nonce: 'n' })
    render(<BookPage slug="intro" type="call30" />)
    expect(await screen.findByText('This booking page is paused.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Intro call' })).toBeTruthy()
    cleanup()
    route = service({ kind: 'page', state: 'ended', title: 'Intro call', owner: OWNER, job: 'Purdue Esports', nonce: 'n' })
    render(<BookPage slug="intro" type="call30" />)
    expect(await screen.findByText('This booking page has ended.')).toBeTruthy()
    cleanup()
    route = () => ({ status: 404, body: { ok: false, code: 'gone', message: 'There is nothing here.' } })
    render(<BookPage slug="intro" type="call30" />)
    expect(await screen.findByText('There is no booking page here')).toBeTruthy()
  })

  it('raises the sheet on the time `?t=` names when it is open', async () => {
    keepToken('b:intro', 'S'.repeat(43), Date.now())
    at(`/b/intro/call30?t=${SLOTS[1]}`)
    route = service()
    render(<BookPage slug="intro" type="call30" />)
    expect(await screen.findByText(/Held for you until/, undefined, { timeout: 3000 })).toBeTruthy()
    expect(calls.some((c) => c.path === '/m/page/intro/hold' && JSON.parse(String(c.init.body)).start === SLOTS[1])).toBe(true)
  })

  it('says the time `?t=` names is no longer open, over the times that are', async () => {
    keepToken('b:intro', 'S'.repeat(43), Date.now())
    at(`/b/intro/call30?t=${SLOTS[0]! + 600_000}`)
    route = service()
    render(<BookPage slug="intro" type="call30" />)
    const line = await screen.findByText(/ is no longer open\.$/, undefined, { timeout: 3000 })
    // the time is named, in the zone the list is read in; a month keeps its day, and an hour its AM, on one line
    expect(line.textContent).toMatch(/^[A-Z][a-z]+day, [A-Z][a-z]+\u00a0\d{1,2} at \d{1,2}:\d{2}[\u00a0\u202f][AP]M is no longer open\.$/)
    expect(calls.some((c) => c.path === '/m/page/intro/hold')).toBe(false)
  })

  it('enters by a personal link with no gate', async () => {
    at(`/b/intro/call30#i=${'i'.repeat(43)}`)
    route = service()
    render(<BookPage slug="intro" type="call30" />)
    expect(await screen.findByRole('region', { name: /Open times/ }, { timeout: 4000 })).toBeTruthy()
    const entry = calls.find((c) => c.path === '/m/page/intro/enter')!
    expect(JSON.parse(String(entry.init.body))).toEqual({ name: '', link: 'i'.repeat(43), nonce: 'n1' })
    expect(screen.queryByLabelText('Name')).toBeNull()
  })

  it('shows the gate with one quiet line when the link was already used', async () => {
    at(`/b/intro/call30#i=${'u'.repeat(43)}`)
    route = service()
    render(<BookPage slug="intro" type="call30" />)
    expect(await screen.findByText('This personal link was already used. Fill in the few lines below to book.', undefined, { timeout: 4000 })).toBeTruthy()
    expect(screen.getByLabelText('Name')).toBeTruthy()
  })

  it('looks past a quiet month for the time `?t=` names, rather than calling it gone', async () => {
    keepToken('b:intro', 'S'.repeat(43), Date.now())
    const far = day(45, 15)
    at(`/b/intro/call30?t=${far}`)
    route = (path) => {
      if (path === '/m/page/intro') return { status: 200, body: LIVE }
      if (path.startsWith('/m/page/intro/slots')) {
        const from = Number(/from=(\d+)/.exec(path)![1])
        const to = Number(/to=(\d+)/.exec(path)![1])
        return { status: 200, body: { minutes: 30, slots: [far].filter((s) => s >= from && s < to) } }
      }
      if (path === '/m/page/intro/hold') return { status: 200, body: { ok: true, hold: 'h1', until: Date.now() + 300_000 } }
      return undefined
    }
    render(<BookPage slug="intro" type="call30" />)
    expect(await screen.findByText(/Held for you until/, undefined, { timeout: 4000 })).toBeTruthy()
    expect(screen.queryByText(/ is no longer open\.$/)).toBeNull()
    expect(calls.filter((c) => c.path.startsWith('/m/page/intro/slots')).length).toBe(2)
  })
})

