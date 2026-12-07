/**
 * Moving between the public pages without a reload: a booking page hands over to the booking's own page
 * (`/d/<id>#k=<key>`) with a history push, and Back returns. The page that just made a booking marks its arrival in
 * memory, never in the address or in history's state, so its one moment plays on arrival and never on a reload.
 */

const listeners = new Set<() => void>()

/** Goes to `path` in this tab: pushed onto history, or put in the current entry's place. */
export function go(path: string, o: { replace?: boolean } = {}): void {
  if (o.replace) history.replaceState(null, '', path)
  else history.pushState(null, '', path)
  for (const f of [...listeners]) f()
  window.scrollTo({ top: 0 })
}

/** Called on every move, ours or the browser's Back and Forward. */
export function onMove(f: () => void): () => void {
  listeners.add(f)
  window.addEventListener('popstate', f)
  return () => {
    listeners.delete(f)
    window.removeEventListener('popstate', f)
  }
}

/** Where the tab is: the key the page's parts follow. */
export const here = (): string => location.pathname + location.search + location.hash

export type Arrival = { id: string; state: 'booking' | 'asked' }
let arrival: Arrival | null = null

/** Marks a booking just made, for its page to find once. */
export const arrive = (a: Arrival): void => void (arrival = a)

/** The arrival for this booking, if it was just made here. Reading takes nothing: a render React sets aside reads it
 *  again. The page lets it go once it has shown (`leaveArrival`), so a remount finds none; a reload never had one. */
export const arrivalOf = (id: string): Arrival | null => (arrival && arrival.id === id ? arrival : null)
export const leaveArrival = (id: string): void => void (arrival?.id === id && (arrival = null))
