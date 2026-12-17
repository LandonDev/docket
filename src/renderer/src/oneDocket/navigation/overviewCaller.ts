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

// A Work child can be the thread on screen without changing the active tab.
// Only the child shown by this pane on this computer can stand for the result.
export function displayedRoute(route: Route, child: { id: string; environmentId: string } | null, host: (env: string) => string): Route {
  if (route.kind !== 'thread' || !child || host(child.environmentId) !== route.thread.host) return route
  return { ...route, thread: { host: route.thread.host, sessionId: child.id } }
}
