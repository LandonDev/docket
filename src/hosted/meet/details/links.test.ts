import { describe, expect, it } from 'vitest'
import { fileNameOf } from '../api'
import type { BookingFront } from '../wire'
import { googleLink, meetingTitle, outlookLink, whereOf } from './links'

const b: BookingFront = {
  state: 'booked',
  calendar: 'written',
  start: Date.parse('2026-12-15T15:00:00Z'),
  end: Date.parse('2026-12-15T15:30:00Z'),
  minutes: 30,
  title: 'Intro call',
  owner: { name: 'Landon Hale', face: false },
  job: 'Purdue Esports',
  zone: 'America/Chicago',
  slug: 'intro',
  typeId: 'call30',
  place: { kind: 'video', video: 'meet' },
  join: 'https://meet.google.com/abc-defg-hij',
  who: { name: 'Jordan Wells', email: 'jwells@example.com', confirmed: true },
  change: { allowed: true }
}
const DETAILS = 'https://meet.example.com/d/Ab3dEf6hIj9kLm0p#k=KEY'

describe('add to calendar', () => {
  it('builds Google’s template from the booking’s own fields', () => {
    const u = new URL(googleLink(b, DETAILS))
    expect(u.origin + u.pathname).toBe('https://calendar.google.com/calendar/render')
    expect(u.searchParams.get('text')).toBe('Intro call with Landon Hale')
    expect(u.searchParams.get('dates')).toBe('20261215T150000Z/20261215T153000Z')
    expect(u.searchParams.get('location')).toBe('https://meet.google.com/abc-defg-hij')
    expect(u.searchParams.get('details')).toBe(`Details and changes: ${DETAILS}`)
  })

  it('builds Outlook’s compose link the same way', () => {
    const u = new URL(outlookLink({ ...b, place: { kind: 'place', text: 'Mackey Arena' }, join: undefined }, DETAILS))
    expect(u.searchParams.get('subject')).toBe(meetingTitle(b))
    expect(u.searchParams.get('startdt')).toBe('2026-12-15T15:00:00.000Z')
    expect(u.searchParams.get('enddt')).toBe('2026-12-15T15:30:00.000Z')
    expect(u.searchParams.get('location')).toBe('Mackey Arena')
  })

  it('says where before the link is made', () => {
    expect(whereOf({ kind: 'video', video: 'meet' })).toBe('Google Meet')
    expect(whereOf({ kind: 'phone', calls: 'me' })).toBe('Phone call')
    expect(whereOf({ kind: 'later' })).toBe('')
  })

  it('names the downloaded file as the service did', () => {
    expect(fileNameOf('attachment; filename="Intro call.ics"', 'meeting.ics')).toBe('Intro call.ics')
    expect(fileNameOf(null, 'meeting.ics')).toBe('meeting.ics')
    expect(fileNameOf('attachment; filename="../x.ics"', 'meeting.ics')).toBe('..x.ics')
  })
})
