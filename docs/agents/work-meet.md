# Meeting pickers: polls and booking pages

Pillar 67, `meet`. Two ways to settle a meeting's time from a Work
workspace's Agenda:

- **A poll.** He picks days and a time window; people open a public link,
  fill what he requires and paint when they are free; he reads a report
  and picks a time, and that press makes the meeting.
- **A booking page.** His open times are worked out from his agenda by
  rules; a person picks one and it is booked.

LifeOS holds the polls, pages, answers and bookings. Docket is where he
makes and reads them. The public pages are served by the box's Work
service on an origin of their own. The plan is
`.temp-code/plan-sPmqDhkcpjha.md`; the wire between LifeOS, the service,
the public page and the renderer is `.temp-code/plans/meet/CONTRACT.md`.

This file says what is built. A part not named here is not built yet.

## Where each part lives

| Part | Where |
|---|---|
| The host's wire | `src/shared/contract-work-meet.ts` |
| The host module | `src/main/server/work/meet/` (`index.ts`, `origin.ts`) |
| The public routes | `src/main/server/work/service/routes/meet.ts`, behind `routes/public.ts` |

The module keeps no table: nothing about a poll or a page is stored on a
host.

## The origin

The public pages are served at `https://meet.landonhale.com`
(`MEET_HOST`, src/shared/publicHosts.ts). It shares no origin with `/ui`,
with guest links (`share.landonhale.com`) or with forms.

- **The setting.** `work.meet.origin`, a host setting
  (`MEET_ORIGIN_SETTING`, work/service/config.ts), written only by
  `work.meet.setOrigin {origin}` (admin). It takes a bare `https://` origin
  (on an isolated instance a loopback `http://` one too) and refuses
  unless that origin's `/w/healthz` answers this very service's start
  mark, as guests' does: a name that reaches nothing, or another machine,
  cannot be set. `null` puts it back to none. The running service is told
  at once (`{t: 'origins'}`), with no restart. `work.meet.origin` (read)
  answers what is set.
- **Routes are closed by host.** `ServiceOrigins.meet` carries the origin
  to the service, and `routeFor(host, pathname, origins, how)` picks a
  route by the host a request names as well as its path
  ([work-service.md](work-service.md) "Routes are closed by host"). On the
  meeting host: the meeting routes, `/w/hosted/*` and `/w/healthz`, nothing
  else, and no socket at all. On every other host the meeting routes are
  404. With no origin set, an isolated instance serves them on loopback
  for a proof, and an installed host serves them nowhere.
- **The tunnel.** `scripts/box/ingress.yml` sends the whole host
  `meet.landonhale.com` to the Work service's port, before the owner-host
  rules (`scripts/box/ingress.test.ts`). Applying it is the master's root
  step, written in `.temp-code/plans/meet/root-change.md`.

## The public routes

`routes/meet.ts`, on the meeting host alone:

| Request | Answer |
|---|---|
| `GET /p/<id>` | a poll's page |
| `GET /b/<slug>`, `GET /b/<slug>/<type>` | a booking page, or one of its lengths |
| `GET /d/<id>` | a booking's details |
| `/m/*` | the pages' JSON calls (not built yet: 404) |

The three pages are one file, `out/hosted/meet/index.html`, which reads
its own address. An id is 16 URL-safe characters; a slug is lower-case
letters, digits and dashes, 40 at most; an address of any other shape is
404 (`meetPageOf`). The page's `<title>` and link-preview tags are filled
per request, escaped (`fillShell`: the tokens `__MEET_TITLE__` and
`__MEET_DESC__`); nothing else of a poll, a page or a booking is ever in
the HTML. The page is sent with the hosted CSP and `X-Robots-Tag:
noindex`. A host with no hosted build answers 503.

Every `/m/` call goes through the service's one wrapper for public calls
(`routes/public.ts`, [work-service.md](work-service.md) "Public calls"):
this very origin on a state-changing call, JSON under 16 KiB, a 10 s
deadline, the caller's key, no cookies.

## Methods

| Method | Cap | Does |
|---|---|---|
| `work.meet.origin` | read | the public origin, or null |
| `work.meet.setOrigin {origin}` | admin | sets it after the healthz check |

Neither takes a path, so the remote path fence has nothing new to hold.
Push: `work.meet {workspaceId}`.

## Tests

`src/main/server/work/service/meetHost.test.ts` (every 404 the host rule
promises, HTTP and upgrades, on the meeting, guest, owner and loopback
hosts; the wrapper's refusals; an address's shape; the shell's escaping),
`src/main/server/work/meet/origin.test.ts` (the setter),
`scripts/box/ingress.test.ts` (the tunnel's line).
