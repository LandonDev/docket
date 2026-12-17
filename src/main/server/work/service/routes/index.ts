import type { PublicRoute } from './route'
import { docRoute } from './doc'
import { docsRoutes } from '../../docs/serviceRoutes'
import { formatsRoutes } from '../../formats/serviceRoutes'
import { googleRoutes } from '../../google/serviceRoutes'
import { formRoute } from './form'
import { fullEditorRoute } from './fullEditor'
import { guestsRoute, internalGuestRoutes } from './guests'
import { historyRoutes } from '../../history/serviceRoutes'
import { theirsRoutes } from '../../files/theirsRoutes'
import { healthzRoute } from './healthz'
import { hostedRoute } from './hosted'
import { internalDocRoutes } from './internal'
import { itemRoute } from './item'
import { meetRoute } from './meet'
import { officeRoute } from './office'
import { isLoopbackHost } from './public'
import { sheetRoute } from './sheet'
import type { ServiceOrigins } from '../wire'

/**
 * Every route of the Work service, a closed list (architecture §8.1). Each
 * file is its milestone's; a stub answers "not built: … (milestone N)". The
 * public listener matches only these; `/internal/*` is not among them and is
 * served on the Unix socket alone.
 *
 *   /w/doc/<docId>        routes/doc.ts         18
 *   /w/hosted/*           routes/hosted.ts      18
 *   /w/healthz            routes/healthz.ts     31 (the start mark)
 *   /w/sheet/<sheetId>    routes/sheet.ts       27
 *   /w/open               routes/item.ts        31
 *   /g/*                  routes/guests.ts      31
 *   /w/office, /w/addin/* routes/office.ts      29
 *   /f/*                  routes/form.ts        36
 *   /w/full/*             routes/fullEditor.ts  40
 *   /p/* /b/* /d/* /m/*   routes/meet.ts        67 (the meeting pages' own host alone)
 *   internal (socket)     routes/internal.ts    18, its sheet routes routes/internalSheet.ts 27,
 *                         history's in work/history/serviceRoutes.ts 19,
 *                         the docs pillar's in work/docs/serviceRoutes.ts 20,
 *                         the formats pillar's in work/formats/serviceRoutes.ts 21,
 *                         the guests' /internal/guests/seen in routes/guests.ts 31,
 *                         the google pillar's in work/google/serviceRoutes.ts 30,
 *                         a changed Word file's /internal/word/theirs in work/files/theirsRoutes.ts 44
 */
export const PUBLIC_ROUTES: readonly PublicRoute[] = [docRoute, hostedRoute, healthzRoute, sheetRoute, itemRoute, guestsRoute, officeRoute, formRoute, fullEditorRoute, meetRoute]

export const INTERNAL_ROUTES = [...internalDocRoutes, ...historyRoutes, ...theirsRoutes, ...docsRoutes, ...formatsRoutes, ...internalGuestRoutes, ...googleRoutes]

/** What the meeting pages' own host answers: its routes, the hosted pages' files and the health mark. Nothing of the owner's, a guest's or a form's. */
const ON_MEET: readonly PublicRoute[] = [meetRoute, hostedRoute, healthzRoute]

const hostOfOrigin = (origin: string): string | null => {
  try {
    return new URL(origin).host.toLowerCase()
  } catch {
    return null
  }
}

/**
 * The route a request reaches, by the host it names as well as its path (docs/agents/work-service.md "Routes are
 * closed by host"). Both the HTTP and the upgrade path ask here before anything else.
 *
 *  - On the meeting pages' host (`origins.meet`): the meeting routes, `/w/hosted/*` and `/w/healthz`. Every other
 *    path is not found there (`/ui`, `/g/`, `/f/` among them), and no socket opens at all.
 *  - On every other host the meeting routes are not found.
 *  - With no meeting origin set, an isolated instance (a proof) serves the meeting routes on loopback beside the rest.
 */
export function routeFor(host: string, pathname: string, origins: ServiceOrigins, how: 'http' | 'upgrade' = 'http'): { route: PublicRoute; m: RegExpExecArray } | null {
  const meetHost = origins.meet ? hostOfOrigin(origins.meet) : null
  const onMeet = meetHost !== null && host === meetHost
  if (onMeet && how === 'upgrade') return null
  const proof = meetHost === null && origins.loopback && isLoopbackHost(host)
  for (const route of onMeet ? ON_MEET : PUBLIC_ROUTES) {
    if (route === meetRoute && !onMeet && !proof) continue
    const m = route.match.exec(pathname)
    if (m) return { route, m }
  }
  return null
}
