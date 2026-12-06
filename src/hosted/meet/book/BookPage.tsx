import { Nothing } from '../frame'

/** A booking page (`/b/<slug>`, `/b/<slug>/<type>`): its own part, built next; until then one plain line in the frame. */
export function BookPage(_: { slug: string; type?: string }) {
  return <Nothing title="This booking page is not built yet" />
}
