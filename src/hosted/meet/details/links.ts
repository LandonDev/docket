/**
 * Add to calendar, from the booking's own fields (pure): Google Calendar's and Outlook's own compose links, each
 * with the title, the start and end, where it is and the details page's address. The .ics is the service's.
 */
import type { BookingFront, Place } from '../wire'

/** The meeting as a calendar names it: "Intro call with Landon Hale". */
export const meetingTitle = (b: Pick<BookingFront, 'title' | 'owner'>) => `${b.title} with ${b.owner.name}`

/** Where it is, for a calendar's place field: the meeting's link once made, else the place's words. */
export function whereOf(place: Place, join?: string): string {
  if (place.kind === 'video') return join ?? (place.video === 'meet' ? 'Google Meet' : 'Microsoft Teams')
  if (place.kind === 'place') return place.text
  if (place.kind === 'phone') return 'Phone call'
  return ''
}

/** An instant as Google's template writes it: 20261215T150000Z. */
const stamp = (t: number) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')

export function googleLink(b: BookingFront, details: string): string {
  const q = new URLSearchParams({ action: 'TEMPLATE', text: meetingTitle(b), dates: `${stamp(b.start)}/${stamp(b.end)}`, details: `Details and changes: ${details}`, location: whereOf(b.place, b.join) })
  return `https://calendar.google.com/calendar/render?${q}`
}

export function outlookLink(b: BookingFront, details: string): string {
  const q = new URLSearchParams({
    path: '/calendar/action/compose',
    rru: 'addevent',
    subject: meetingTitle(b),
    startdt: new Date(b.start).toISOString(),
    enddt: new Date(b.end).toISOString(),
    body: `Details and changes: ${details}`,
    location: whereOf(b.place, b.join)
  })
  return `https://outlook.office.com/calendar/0/action/compose?${q}`
}
