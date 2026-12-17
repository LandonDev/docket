import { samePlace, type Place } from '../../lib/placeVisits'
import { placeNow, placeVisitsStore } from '../../stores/placeVisits'
import { pageOf, type Route } from './routes'

// A visit can consume its mail, task or event as soon as it mounts. Keep the
// original item while we're still on that visit, before opening any results.
export function overviewCaller(route: Route, current = placeNow(), history = placeVisitsStore.getState()) {
  const kept = history.entries[history.cursor]
  if (route.kind === 'page' && current?.kind === 'view' && kept?.kind === 'view' && samePlace(kept, current)) {
    return { route: { ...route, page: { ...pageOf(kept.view), ...route.page } } }
  }
  // For an editor or empty job the route alone would pick a new landing.
  // Threads (including splits and drafts) need the exact pane, not just its tab.
  const place: Place | undefined =
    (route.kind === 'workspace' || route.kind === 'chats') && (current?.kind === 'workspace' || current?.kind === 'tab')
      ? current
      : undefined
  return { route, place }
}
