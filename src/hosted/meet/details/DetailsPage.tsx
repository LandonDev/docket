import { Nothing } from '../frame'

/** A booking's details (`/d/<id>#k=<key>`): its own part, built next; until then one plain line in the frame. */
export function DetailsPage(_: { id: string }) {
  return <Nothing title="This booking’s page is not built yet" />
}
