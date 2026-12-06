import { durationOf } from '@shared/work/duration'
import { Fact } from '../frame'
import { Clock, MapPin, Phone, Video } from '../icons'
import type { Place } from '../wire'
import { firstName } from '../zone'

/** Where the meeting is, in the visitor's words. */
export function placeWords(place: Place, owner: string): string {
  if (place.kind === 'video') return place.video === 'meet' ? 'Google Meet' : 'Microsoft Teams'
  if (place.kind === 'place') return place.text
  if (place.kind === 'phone') return place.calls === 'me' ? `${firstName(owner)} calls you` : 'Phone call'
  return 'Place to be decided'
}

/** The meeting's facts: how long, and where. */
export function MeetingFacts({ length, place, owner }: { length?: number; place?: Place; owner: string }) {
  return (
    <>
      {length ? <Fact icon={<Clock aria-hidden />}>{length >= 1440 ? 'All day' : durationOf(length)}</Fact> : null}
      {place ? <Fact icon={place.kind === 'video' ? <Video aria-hidden /> : place.kind === 'phone' ? <Phone aria-hidden /> : <MapPin aria-hidden />}>{placeWords(place, owner)}</Fact> : null}
    </>
  )
}
