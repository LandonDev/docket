# The Work service

The Work service is the utility process that serves live editing: documents
and sheets (sheets: [work-sheets.md](work-sheets.md)), published forms
([work-forms.md](work-forms.md)), guest links, the Office add-in and the full editor. Milestone 18 built it; the contract is architecture
§8.1 to §8.3 and §19 (`.temp-code/plans/work-architecture.md`).

## The process

Main sends the owner's zone in the service config and sends an update
each time `hisZone(ctx)` changes. The forms route uses it to date the
responses it writes to sheets.

- `src/main/workServiceProcess.ts` is the entry (`out/main/workService.js`,
  the `workService` build input). It runs `startWorkService`
  (`work/service/serve.ts`) and talks to main over its parent port
  (`work/service/wire.ts`).
- `work/service/supervisor.ts` forks it inside `deps.whileOn`, so it runs
  only while Work is on. A child that dies or does not answer in 20 s is
  started again after 1 s, doubling to 30 s; the wait starts over only once
  a child has stayed up a minute. A spawn that throws is logged and tried
  again. Nothing in main waits on it, so a faulty service never stops the
  host. Turning Work off stops it and removes its socket and secret. Starts
  and stops run one after another, so a quick off and on leaves one child
  and its own files.
- It opens neither the app's database nor the vault, and imports no
  Electron (`work/service/boundary.test.ts` walks its imports). Main sends
  it a config at start: the port, the socket path and secret, its own data
  folder, `out/hosted`, which host serves LifeOS documents, the trusted
  issuers' public keys and the guest link rows. The signing key stays in
  main: the process the tunnel reaches cannot mint a token. Pushes that come
  while it starts are applied before it says it is ready. It asks main for a LifeOS JWT
  (`ctx.lifeos.jwt()`, the owner's whole session) when it needs one and keeps
  it until a minute before it runs out. Main pushes link rows
  (`supervisor.setLinks`) and trusted issuers (`refreshTrusted`) as they
  change, and what each project's guest link shows in a message of its own
  (`supervisor.setProject`, `{t: 'project'}`; work-guests.md "A project's
  link"), which the supervisor keeps and sends again to a service it
  starts again.
- One service per store (§8.1, §19). `config.ts` `lifeosServerOf`: a Linux
  host serves LifeOS documents; a host with a saved Linux host is that
  host's client; a host with no box serves them itself. An isolated
  instance (`TEMP_CODE_USER_DATA`) serves none, so a dev instance is never a
  second writer to the owner's documents, unless
  `TEMP_CODE_WORK_LIFEOS_SERVER` says `here` (or names the host that does). A client host refuses a LifeOS document's socket, answers
  `/internal/doc/read` with the stored projection (`stored: true`), and
  refuses writes with the name of the host that serves them. A thread's
  document tools there are run by that host instead (work-docs.md "From
  another computer"). A `.tcdoc` is
  served by the host it is on.

The service posts `doc-revision` to main with a file-backed document's path and
live revision. It sends the revision on load and when a Yjs edit changes it.
Word and linked-file autosaves use those notices and a 30-second sweep.
It posts `file-stored` with the path of each `.tcdoc` or `.tcsheet` it wrote,
which main takes as any editor's save (`fileWritten`, files/save.ts): a job's
working copy is sent to its home on it (work-files.md "The job folder on its home").
It posts `sheet-commit` (a sheet's key and revision) for every op that lands
on a sheet it holds, and `sheet-presence` (who is on a sheet, by the
service's names) a tenth of a second after it changes; main pushes both to
his open canvases on that sheet (sheets/commits.ts, sheets/presence.ts).

## Where it listens

| What | Where |
|---|---|
| Public listener | `127.0.0.1:<port>`. `TEMP_CODE_WORK_PORT`, else 7695 for the installed host, else any free port for an isolated instance |
| Internal routes | Unix socket `<userData>/work-service.sock` (0660); every call carries `Authorization: Bearer <secret>`, compared in constant time |
| Secret | `<userData>/work-service.secret` (0600), new each time Work turns on, removed when it turns off |
| Its own files | `<userData>/work-service/journal/`: each document's update segments and its `.book.json` (who wrote what) |

On the box, userData is `/srv/agents/temp-code-data`, where the LifeOS worker
looks (`WORK_SERVICE_SOCK`, `WORK_SERVICE_SECRET_FILE`; M17). A userData path
too long for a socket (over 100 bytes) puts the socket in the temp dir under
a hash of the path; the secret stays in userData.

## Routes

`work/service/routes/index.ts` is the closed list. The public listener
answers these paths and nothing else (404); `/internal/*` is not among them.
Each milestone filled its own file and edited no other; every route is
built. A route still to come is a `stubRoute` (route.ts): it answers
`not built: <what> (milestone N)` with 501, and refuses a socket.

| Route | File | Milestone |
|---|---|---|
| `wss …/w/doc/<docId>` | `routes/doc.ts` | 18, built |
| `GET …/w/hosted/*` (`out/hosted`) | `routes/hosted.ts` | 18, built |
| `wss …/w/sheet/<sheetId>` (work-kit's sheet session on the wire, presence in `routes/sheetRooms.ts`; work-sheets.md "Live editing") | `routes/sheet.ts` | **27, built** |
| `GET`/`POST …/w/open` (the owner's hosted editor) | `routes/item.ts` | **31, built** ([work-guests.md](work-guests.md)) |
| `…/g/*` (guest links) and internal `/internal/guests/seen` | `routes/guests.ts` | **31, built** ([work-guests.md](work-guests.md)) |
| `wss …/w/office`, `GET …/w/addin/*` | `routes/office.ts` | **29, built** (work-office.md, "The add-in") |
| `GET`/`POST …/f/<publicId>` (published forms; [work-forms.md](work-forms.md)) | `routes/form.ts` | **36, built** |
| `…/w/full/<token>/*` | `routes/fullEditor.ts` | **40, built** ([work-sheets.md](work-sheets.md) "The full editor") |
| `GET …/p/<id>`, `…/b/<slug>[/<type>]`, `…/d/<id>`, `…/m/*` (the public meeting pages; [work-meet.md](work-meet.md)) | `routes/meet.ts` | **67, built**, on the meeting pages' own host alone |
| internal `/internal/doc/{read,write,create,comment}` | `routes/internal.ts` | 18, built |
| internal `/internal/sheet/{read,write}`, main's `/internal/sheet/<op>` and `/internal/sheet/presence` (his desktop grid's selection, kept as `desktop:<item>`) | `routes/internalSheet.ts` | **27, built** |

### Routes are closed by host

A route is found by the host a request names as well as by its path:
`routeFor(host, pathname, origins, how)` in `routes/index.ts`, asked by
both call sites in `serve.ts` (HTTP and the socket upgrade) before
anything else. The host is the request's `Host` header, lower-cased
(`routes/public.ts` `hostOf`), compared exactly with the host of
`origins.meet`.

| The request names | It reaches |
|---|---|
| the meeting pages' host (`work.meet.origin`, `meet.landonhale.com`) | `routes/meet.ts`, `/w/hosted/*` and `/w/healthz`. Every other path is 404 there: `/g/`, `/f/`, `/w/open`, `/w/doc`, and the remote listener's `/ui` and `/pair`, which this listener never serves. No socket opens at all (404 at the upgrade) |
| any other host | every route but the meeting pages, as before; `/p/`, `/b/`, `/d/` and `/m/` are 404 |
| loopback, on an isolated instance with no meeting origin set | every route, the meeting pages among them: a proof |

`service/meetHost.test.ts` holds each row on the real listener, HTTP and
upgrades, on the meeting, guest, owner and loopback hosts. A proof that
sets a loopback meeting origin (`work.meet.setOrigin` with
`http://127.0.0.1:<port>`) is held to the first row on that name.

### Public calls

A call a stranger's page makes (a form's answer, the meeting pages' `/m/*`)
goes through one wrapper, `publicCall` in `routes/public.ts`, so no route
parses a body or reads a caller its own way:

- A state-changing call must name its `Origin`, and it must be this very
  host's: `https://` and the host the request names, or `http://` and that
  host when it is loopback (`sameOrigin`). Exact scheme, host and port. No
  `Origin` is refused (403): a script has to say where it is from, and a
  page of another site cannot say ours.
- The body is JSON (415), an object (400), under the cap (413; 16 KiB
  unless the route says more: a form takes 64 KiB).
- The caller is the tunnel's `CF-Connecting-IP`, an IPv6 address by its /64
  (`callerOf`, `callerKey`), else the peer.
- The route has a deadline (10 s unless it says more; 504).
- Every answer carries the base headers, and none sets a cookie.
- A route that throws is logged with the ids in its path cut out, and told
  to the page in one sentence (500).

Rate windows are the route's own (`Window`, a fixed-window count over at
most 20,000 keys), asked in the wrapper's `before` so a flood costs no
body read. They live in memory and start again with the service; a bound
that must outlast a restart is kept where the data is (LifeOS, for the
meeting pages).

A socket upgrade is refused (503) past 512 open sockets, or 48 from one
caller, counted by the tunnel's `CF-Connecting-IP`, else the peer's address:
the owner's own editors on this host share one bucket, and so does
everyone behind one home address. A socket message may be
4 MiB at most.

Every public answer carries `Cache-Control: no-store`, `nosniff`,
`no-referrer`, `X-Frame-Options: DENY`. A hosted file also gets a CSP of its
own origin's scripts and styles and `frame-ancestors 'none'`; a page's meta
CSP can only narrow it. One kind of answer may be kept: a built file named
by its own content (`/w/hosted/assets/<name>-<hash>.<ext>`, `HASHED_ASSET`
in routes/hosted.ts) is `public, max-age=31536000, immutable`, so a second
visit asks for neither the script nor the stylesheet again; a page's HTML
and every other file stay `no-store`.

The internal document routes take the bodies M17's worker sends
(`.temp-code/plans/landed/M17.md`, "The loopback routes"). Each reads the row
with `docs:get` as the owner and answers 404 when the body's `fence` does not
hold its sector. Writes are credited to `agent:<origin.host>:<origin.threadId>`,
or `lifeos:bot:<botId>` with no origin. A 4xx answer's `error` is words for
the bot; anything else is logged and answered "the Work service failed;
nothing changed".

- `read` → `{markdown, plain, seq}` from the live document.
- `write` → `{mode: 'direct', versionId?}` or `{mode: 'branch', branchId,
  versionId}` (milestone 19, [work-history.md](work-history.md)). An agent's
  own change (`because: 'own'`) to a shared document goes into that agent's
  branch and the live text waits; every other write is direct and cut as a
  version, with a "before agent" version first on a shared document.
- `create` → `{docId}`: `docs:create` with no seed, then the creator's own
  write, stored at once.
- `/internal/history/*` (list, compare, cut, restore, branches, decide) are
  history's, in `work/history/serviceRoutes.ts`; see work-history.md.
- `comment` → `{threadId}`: `docs:createThread` (the body wrapped as one
  paragraph of block JSON), then the thread's mark on the first place the
  words stand.

## Live documents

The engine is `work-kit/collab-server` (its README has the detail):
Hocuspocus 4.4 with garbage collection off, behind our own listener (`ws` in
`noServer` mode hands each socket to `Hocuspocus.handleConnection`).

- **Names.** A LifeOS document is its Convex id. A `.tcdoc` is
  `fileDocName(path)` (`file:` and a hash of the path), and its path rides in
  the signed token, never in the socket.
- **Tokens.** ES256, at most 15 minutes. This host signs with
  `aud: tempcode-work-collab` and `iss: tempcode:<host id>`; LifeOS signs
  with `aud: lifeos-work-collab`, owner only. The key pair is made each time
  Work turns on and lives in main's memory. A token is checked on connect,
  on every message and once a second, and must name the document the URL
  names. View and comment are read-only connections. A guest's token must
  name their own link (`principal: guest:<id>`, `link: <id>`), and only a
  guest's token names one. A token without an issue time, or longer than 15
  minutes, is refused. An expired or revoked connection's socket is closed
  with 4401 or 4403 and the reason.
- **LifeOS's public key** is not published by LifeOS yet. The service
  trusts LifeOS's tokens only when the setting `work.lifeos.jwks` holds its
  JWKS, as JSON or as LifeOS keeps it (a `data:` URL); an isolated instance
  may pass `TEMP_CODE_LIFEOS_JWKS` and `TEMP_CODE_LIFEOS_ISSUER`. The setting
  is read when the service starts. Until then LifeOS's own apps cannot open a
  socket here.
- **Stores.** A document is stored only when it changed: a read or a
  viewer's visit stores nothing. `ConvexDocStore` stores compare-and-set on
  `seq`. Told someone else stored first, it merges their state in and stores
  again, never overwriting. Every call to LifeOS ends at 30 s. `FileDocStore` rewrites `state.yjs` and `preview.md` in the
  `.tcdoc` and keeps every other entry. Stores are debounced (1 s, 5 s at
  most). Each store writes the markdown and plain projections.
- **No acknowledged edit is lost.** Every update is appended to a journal
  before Hocuspocus acknowledges it. A store drops the segments it covers. A
  failed store keeps them and tries again in 5 s (a "not found" is not tried
  again), a load replays them, and at start the service stores every journal
  a killed process left for documents nobody has opened since, and again
  every minute (a store that failed as its last editor left is taken up
  there). A write that would take a document's journal past 256 MiB, or all
  of them past 1 GiB, is refused (the socket closes with 4503, "try again
  later") until a store lands. The journal survives a killed process, not a power
  cut: it is not synced to disk on every write.
- **Principals.** Each Yjs client id that writes is recorded against its
  connection's principal (`collab.clients(name)`), kept in the document's
  book beside its journal, so it outlives a restart. A writer whose update
  carries a client id another principal holds is closed, so nobody writes
  under another's name: an update that adds items under a client id another
  principal holds closes the socket with 4403 (items the document already
  holds may come back, as an offline copy sends them). An id nobody holds is
  taken for its writer before the update applies. A host-side edit runs on a
  fresh client id each time, so it is credited to its principal alone and a
  stored state put back in time (a restored `.tcdoc`) still merges. In that
  case, an editor that saw the lost items holds items under other
  principals' ids the document no longer has, and is refused until it
  reloads; the log names the ids.

## `ctx.service`

- `url(route)`: `ws://127.0.0.1:<port><route>` for a socket route, `http://`
  otherwise. Throws while Work is off or the service is not running.
- `token(claims)`: signs for `{item: {doc}, role, principal, source?}`, five
  minutes long. A `.tcdoc` source on this host signs with its resolved path
  (`canonicalPath`: links followed, one spelling), and the item's `doc` must
  be `fileDocName(canonicalPath(path))`. A file on another host, or a
  LifeOS document while another host serves them, throws
  `ServedElsewhere {host}`: the caller (the docs pillar, M20) routes it with
  `ctx.peer`. A sheet (`{item: {sheet}}`, a LifeOS sheet) signs where
  LifeOS's documents are served and throws `ServedElsewhere` elsewhere
  (M27). There is no
  `work.collab.token` wire method: method names are `work.<pillar>.<verb>`,
  and the docs and sheets contract files are M20's and M27's.
- `internal(route, body)`: a POST over the socket with the secret; a 4xx or
  5xx comes back as a thrown error with the service's words.
- `token` and `internal` wait up to 20 s (`STARTING_WAIT_MS`) for a service
  that is still starting (Work just turned on, the host just booted) before
  they throw; `url` is synchronous and throws at once. A service waiting
  to start again after a crash (`waiting`) is not waited for: the call
  throws at once. Turning Work off does not cut a wait short: it ends at
  its 20 s and throws that Work is off. Milestone 49's
  document proof found an agent's first `doc_read` refused as "not running
  (starting)" a few seconds after Work came on.

## The tunnel

`scripts/box/ingress.yml` sends `tempcode.landonhale.com` paths matching
`^/(g|w|f)/` to the installed host's port, 7695, before the remote
listener's rule, and `docket.landonhale.com` the same way after them
(src/shared/publicHosts.ts; scripts/box/ingress.test.ts holds the two to
one shape). Milestone 18 wrote the rule and proved on a quick tunnel
that a path rule carries a WebSocket upgrade. The rule is live on the box's
tunnel (checked 2026-11-24: `/g/<id>` answers this service's page through
Cloudflare, and `/w/doc`, `/w/sheet` and `/g/ws` upgrade). A change to it is
applied by the owner or the master (`scripts/box/apply.sh --from 60 --through
60`, docs/box.md), never by a build. Proofs use an instance's own port,
never the public one.

`share.landonhale.com` (guest pages) and `meet.landonhale.com` (the public
meeting pages) each send their whole host to 7695, before the owner-host
rules. For the meeting host that is safe only because the service closes
its routes by host (above): the tunnel's rule has no path. Its root step
is `.temp-code/plans/meet/root-change.md`.

## Origins

A browser says which page opens a socket (`Origin`), and the public
listener refuses a page that is not ours at the upgrade, before any route
(403; routes/route.ts `originAllowed`, service/config.ts `serviceOrigins`).
Every route still asks for its token: this is a second wall, the Cosmic
tracker's `ALLOWED_ORIGINS`.

| Socket | Passes |
|---|---|
| a guest's (`/g/ws/*`) | the guest pages' origin alone: this host's public origin until guest pages have their own (`work.guests.origin`), then that one only. On a public host it must name an origin: only a browser page is a guest |
| any other (`/w/doc`, `/w/sheet`, `/w/office`, `/w/full`) | no `Origin` (a native client, main's own relay); this host's own origins; a page on loopback (a dev build of LifeOS or of ours); `file://` (LifeOS's desktop window is a file) |

This host's own origins are its public origin with its other public name
(`originAliases`, src/shared/publicHosts.ts: `tempcode.landonhale.com` and
`docket.landonhale.com` pass alike) and the guest origin, never widened. A
guest page asked for on either public name is sent on to the guest origin
once it has one (308, routes/guests.ts).

A sandboxed frame's `null` passes nowhere. An isolated instance or a test
(`loopback`) also takes a loopback page, or no origin, as a guest. Main
names the list at each fork and when it changes (`{t: 'origins'}`).

`origins.meet` is the public meeting pages' origin (`work.meet.origin`,
set by `work.meet.setOrigin` once the name answers `/w/healthz` with this
service's start mark). It is in no list a socket is checked against: no
socket opens on that host. It decides which routes a request reaches
("Routes are closed by host").

## Health and restarts

`GET /w/healthz` answers 200 and this run's start mark, a random value made
when the service started, and nothing else. Main reads it back through a
name before it trusts that name with guest links, and a monitor outside
sees a restart as a new mark. The service says the same mark to main with
`ready`.

A stopping service closes every socket with 1012 ("the service is
restarting") and gives them a quarter second to hear it before it ends
them: a page takes that close for a short wait, never for an end. It stops
taking connections first, and ends every one still open last (`held` in
serve.ts): `close()` waits for them all, so one left open (a half-sent
request, a socket a reconnect brought in) held a stop inside one process,
as the iOS test server runs it, for ever. The renewal keys of the owner's
hosted editor are kept by run, so a restart ends them in that process too. What a
start means for guest links ("starting", 503, until main has named its
links) is in [work-guests.md](work-guests.md) "A start is not an end".

A page's side of a restart: its document socket is tried again about every
second for the first half minute, then every five (`RECONNECT` in
src/hosted/guest/DocPage.tsx, work-kit's `CollabAdapter.reconnect`), and a
token the host refuses (its keys are new after a start of main) is asked
for again at once, at 250 ms, 1 s, 3 s, then every 10 s (work-kit's
`retryRefusedToken`), in place of the minute's timer that once cost a guest
52 seconds.

Before a socket has signed in it may ask for one document and queue 64
messages or 256 KiB (work-kit's collab server, as the Cosmic tracker's);
past that it is reset and nothing it queued is applied.

## Compaction

A live document's state keeps every deleted word, since its history reads
them, so it only grows. work-kit's `history.compact` rewrites one past
2 MiB without them (its versions kept as their blocks first) and refuses
while anyone has it open. `service/compaction.ts` calls it: about fifteen
seconds after the last socket leaves a document (its last store lands
first), and at the minute's tick for one that has stood idle ten minutes
(its editor passed no socket, or someone came back before the try). A copy
a device kept from before the compaction merges back with nothing lost or
doubled (service.test.ts "compaction that runs").

## Proofs

- `work-kit`: `bun test src/collab-server` (tokens, journal, stores, the
  Hocuspocus wiring, markdown with no DOM).
- `NODE_ENV=test bunx vitest run src/main/server/work/service`:
  `service.test.ts` (both listeners, every route, live documents against a
  fake Convex, the internal routes, the restart), `ctx.test.ts` (Work off
  means no process; restarts; two instances), `boundary.test.ts`.
- On the built tree, with real LifeOS and a quick tunnel:
  `env -u ELECTRON_RUN_AS_NODE bun src/main/server/work/service/proof/live.ts <token file> <token file> [--wait-mac]`
  (tokens from `sudo -n lifeos-deploy run <lifeos checkout> auth:mint
  '{"ownerId":"landon","name":"<milestone> proof"}'`; the proof removes its
  document and revokes the keys its instances mint).
