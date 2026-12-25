# Remote access: the fixed port behind the tunnel

- A second listener (src/main/server/remote/listener.ts) binds
  `127.0.0.1:7677` by default; the Cloudflare tunnel on the box maps
  `tempcode.landonhale.com` to it, TLS ends at Cloudflare, and
  `CF-Connecting-IP` / `X-Forwarded-Proto` are believed only from a loopback
  socket. The renderer's random-port loopback socket is the window's; it is his only once it proves it
  ("The local socket: only his window presses" below).
- `docket.landonhale.com`, the app's new name, answers beside the old one,
  which stays live for good. Both reach the same rules in the same order
  (scripts/box/ingress.yml), and every check that takes one public name
  takes the other the same way: one rule, `hostAliases` and `originAliases`
  in src/shared/publicHosts.ts. tempcodeOrigins.ts applies it when it
  matches, so the browser's Host check, the `/ws` upgrade, linked peers'
  names and the computer tools' self-guard (which refuses both) all see
  both names, and a peer's announcement stays as it is. `learnedOrigin` is
  not moved by a request through the other name, so pairing links keep the
  name they had. What is made from now on says `docket.landonhale.com`: the
  Work service's box origin (`BOX_PUBLIC_ORIGIN`, work/service/config.ts),
  forms' links, the guest links' fallback and the hosted pages' health
  probe. `remote.publicOrigin` is the owner's setting, set on the box by
  hand; links, keys and paired phones made under the old name keep it and
  keep working. `share.landonhale.com` and `meet.landonhale.com` are no aliases.
- `TEMP_CODE_REMOTE_PORT=<n>` overrides the port for a dev instance (so it
  never fights the installed app for 7677); `0` turns the listener off. The
  settings `remote.enabled`, `remote.port`, `remote.publicOrigin` live in the
  settings table. Settings edits them under Advanced: this Mac's on Sharing (Let other
  devices reach this Mac, Port, Web address), another computer's on its own page. A port in
  use logs one `[remote]` line and leaves remote off; `remote.status` carries
  the error. `TEMP_CODE_REMOTE_TRACE=1` logs one line per request.
- Identity: `<userData>/environment.json` holds `env_<22 chars>`, created
  once and never copied with the database. Every socket's first frame is
  `{ push: 'hello', environmentId, contract, caps, key? }`.
- Keys (remote/auth.ts): `tc_<id>.<secret>`, scrypt at rest, each with an
  audience (`client` for phones, browsers and desktops on `/ws` and `/api/*`;
  `mcp` for bots on `/mcp`, capped at read,operate; its `start_session` with
  no `repo` starts a chat outside every repo in `~/.temp-code/chats`,
  docs/remote-mcp.md) and a capability set from
  read | operate | approve | admin | give | device. Every RPC has a row in
  src/shared/capabilities.ts (`local` rows, every `app.*`, lsp, dap, idea,
  providers.update, fim and stall.report, never run for a remote caller);
  `session.create` with `permission: 'auto'` and `session.permission` need
  approve. The gate is `capabilityRefusal`, run in `attach()` before any
  handler and again on every relayed lane (remote/relay.ts). `request.cancel`
  needs read and reaches no wider than the read it names: only a bulk read
  the same socket sent (lane.ts keys it by socket and id), never another
  socket's, a write or a subscription; it is not a relayed method, so a
  read sent over a relayed lane is not cancelled.
- **`admin` never implies `give` or `device`** (docs/agents/pc-setup.md).
  `give` is credential control: `accounts.push`, `.confirm`, `.released`,
  `.removed` and a pull with `takeOver`. No key row stores it: the box's
  giver record names one key (devices/giver.ts), and that key acts with
  `give` while the record stands. The Mac claims it on its first link after
  the upgrade (`devices.claimGiver`: none set, an admin key made before the
  upgrade stamp `devices.upgradeAt`; that first boot also ends every older
  pairing offer); only `tc-local devices.setGiver` on the box moves it. The
  box's admin keys on 2026-11-23: one, the Mac's.
- **`device`** is a given computer's key: its admin-tier calls are the
  `DEVICE_METHODS` allowlist (its peer link, presence, relayed lanes,
  forwarded ports, cross-host reports, the account pull and headroom, the
  rules exchange, its letters), `DEVICE_REFUSED` is refused whatever else
  it holds (LifeOS tokens, add-on grant writes, `linear.setToken`), and the
  rest follow its other caps (operate, approve), so its window still runs
  box threads. `peers.ts` opens a link for an admin or a device key.
- **An old full key swapped in place** (devices/rekey.ts): a computer linked on an admin key that is not the
  giver's (the Purdue PC's, minted by hand) takes a device key without a trip to it. The giver's `devices.rekey`
  (`give`) offers it down that key's own socket; the computer claims it there (`devices.rekeyStep` `claim`), proves
  it on a second socket (`prove`, which `BEFORE_PROOF` lets through unproved) and ends it there (`finish`, only on
  that proved socket): then the full key and every live key it made (`created_by`) are revoked. Undone in 15
  minutes, or on `tc-local devices.rekey '{"op":"abort","envId":"…"}'`, the new key is revoked and the full key
  stays. Keys made from a legacy pairing the full key opened record no maker, so the sweep cannot name them.
  [several-computers.md](several-computers.md) "A full key swapped in place".
- **A key names no computer; a registered socket does.** The calls one main
  process makes as itself (accounts, harness, memory, catalog, code, the
  giver's claim and letters, a thread's move, Away, `wip.put`) are one list,
  `BOUND_PEER_METHODS` (remote/peerBound.ts): each is for the socket its
  computer registered on with `peer.register`, and an id written in `from`
  proves nothing. The refusal waits for the box setting
  `peers.identity.enforce`, off as landed; off, a miss runs, is logged and
  is listed by `tc-local identity.check`. `ports.*` and `relay.*` hold the
  rule always. `identity.check`, `.enforce` and `.clear` are `local` rows.
  [several-computers.md](several-computers.md) "The box refuses a second
  machine".
- **Setup links** (docs/agents/pc-setup.md): `<box origin>/setup#v1.<code>.<secret>`. The box holds
  the pairing code, the link verifier's public key and the sealed bundle, never the secret; `/setup` is
  a static page with `script-src 'none'`; `/api/setup/peek`, `/challenge`, `/claim` are their own
  exchange (the legacy `/api/pair` refuses setup rows), rate-limited by address and by code, and the
  claim is checked against the verifier before it is made. A claim mints a `pending` key, good only
  for `/api/setup/*` and its own letters for 15 minutes, which the giver's Allow turns into a `device`
  key. **Farewell**: a removed computer's key gets close code 4010 (not 4001, so it retries) and from
  then reaches only `POST /api/farewell`, for its last letter and its signed receipt.
- **The destination decides.** A relayed lane's principal carries `via`
  (relayServe.ts); its host runs a request only when RELAY_METHODS carries
  the method, whatever caps the box named (devices/hostRules.ts
  `relayedRefusal`). `work.lifeos.setToken` is local-only. On a given
  computer `GIVEN_HOST_LOCAL` (the LifeOS session, every credential method)
  is refused to every remote principal.
- A host numbers its `relay.frames` batches per lane. If the ACK goes
  missing, the host retries with the same number and the box ACKs it
  without forwarding the frames twice. Older hosts can still send
  batches without a number. Phone requests use the existing relay path.
- `work.reveal` is a `screen` call to the destination host. It checks
  `approve`, the saved destination's read fence and `admin` for admin pages.
- The path fence (remote/fence.ts, R2 H1/H2): for every remote principal,
  each method that names a path or cwd (`fs.*`, `git.*`, `github.*`,
  `search.project`, `workspace.create`, `session.create`'s cwd, logo and
  command-list paths) must point, by real path, under a project cwd, a
  workspace path or the configured/box work root (never the bare home
  directory); the refusal is `forbidden: <method> is outside app-managed
  roots` and never logs the path. Roots are resolved too, so a root saved
  by an old name (`~/.temp-code/worktrees/…`, a link to `~/.docket` since
  the move, [docket-data-move.md](docket-data-move.md)) admits its files. The loopback socket is unfenced. Nothing
  was demoted to `local`: the /ui bundle and the desktop's remote-host
  flows call the whole donor family, and the phone calls `fs.readPreview`,
  `search.project` and `github.*`. `fence.test.ts` asserts every
  path-taking contract method has a row, or a line in its own tables that
  says why it needs none: a param that only looks like a path (`from` is a
  computer's id on `ports.offer` and `harness.pull`, held to the socket
  that registered as it), a method this host's own window alone may call
  (`copy.read`, `local`: every key and every bare local socket is refused
  before the handler), or one that names a program (`antigravity.path.set`:
  agy lives outside the roots, and the roots are where a remote key may
  write, so its wall is who may name it, shared/manage.ts `PROGRAM_ROWS`,
  [several-computers.md](several-computers.md) "Managing another
  computer"). A send's attachments are held to the roots and the attachment
  folders (`ATTACHMENT_PARAMS`: `session.send`, `session.create`,
  `queue.add`, `attachment.read`, and `runPlan.sendGo`, a go with his
  message, which was sent unfenced in 1.0.539 and 1.0.540). A Work method (`work.*`,
  `app.work*`) has no path param of its own: a file reaches it inside a
  `CanvasSource` (`{ at: 'file', path }`, or a Microsoft file's `ref:
  { kind: 'path', path }`), anywhere in its params, and `session.create`
  carries one in `about`. Which roots judge such a file turns on the host
  its source names: [The Work fence, by the host a source
  names](#the-work-fence-by-the-host-a-source-names) below. A Work
  workspace names no folder, so `workspace.create` fences only a path it
  is given. Inside the roots one directory
  is denied to every remote file method: the computer history
  (docs/computer-protocol.md §17.9), by a path named outright
  (`fenceRequest`'s `denied`), by one named through a project id or
  inside a `cwd`, and by a copy or a move whose source holds it
  (`fenceDenied`, which covers `file.read` too and reads each string of a
  request normalized, as the handlers will, whatever its length or
  lines); `fsMedia` and project search leave it out for every caller.
- His own desktop reads past the roots (remote/ownerReads.ts). The files a
  thread names mostly sit outside them: screenshots, logs and proof output
  under `/tmp`, a background task's output, a memory file or plan in the
  harness's config dir. A client key with `admin` can already start a
  full-access thread whose shell reads any file (`accessCeiling`), so the
  roots stopped nothing for it and only broke viewing. For that key
  (`ownerReader`: never a `device`, `pending` or `mcp` key) the read methods
  (`OWNER_READ_METHODS`: `fs.readText`, `fs.readPreview`, `fs.readBase64`,
  `fs.readPart`, `fs.statFiles`, `fs.inspectPaths`, `fs.digest`, and `fs.media`'s URL)
  admit any path but keys, sign-ins and the app's data, judged by real path
  (`ownerSecret`: the Mac bridge's credential folders under home, a key by
  its name anywhere, `.env*`, the data folder outside its harness config
  dirs and attachments, and the index of file names, `FILE_INDEX`); such a read is refused as `forbidden: <method>
  names a key or sign-in`. The computer history stays denied. Its writes,
  moves, deletes, listings, git and search pass the same way
  (`OWNER_WIDE_METHODS`, F-default-allow.md row 10a), with a whole, plain
  path (`ownerPlainPath`), and a search, a project listing, a copy or a move
  of a folder that holds a sign-in folder or the app's data is refused whole
  (`ownerHolds`); every other key keeps the roots. Its Work verbs are "His
  own desktop's Work verbs" below. The viewer says a refusal in one line
  (lib/openFailure.ts `fenceWords`, also Work's words): "The box does not share
  keys or sign-ins." or "The box lets this device open only the files of its
  projects."
- An HTML file's page reads by a token (`fs.page`, fenced as `fs.media` is, then `fs.pagePart`): the file's project or
  its own folder, by real path, never a dotfile, a key, a sign-in or the app's data (server/pageFiles.ts,
  [work-files.md](work-files.md) "An HTML file is its live page").
- A folder is copied by its tree (`fs.tree`), which leaves out every key and sign-in inside it (`ownerSecret`, asked of
  each file) and is refused whole where the folder holds a sign-in folder or the app's data (`ownerHolds`).
- A file a thread names is looked for on each of his computers and opened on the one he is at:
  [several-computers.md](several-computers.md) "A link in a thread opens where he sits".
- Pairing: an admin makes a code (`XXXXX-XXXXX`, 10 minutes, single use) in
  the pane or over `POST /api/pairings`; the link is `<origin>/pair#<code>`.
  `<origin>` is the host's public origin, else the one it learned, else
  `http://127.0.0.1:<port>`. Add a computer…'s device way
  (`surfaces/settings/computers/device.tsx`) asks the computer's `remote.status`
  first and builds the link and its QR on the outside origin alone (Web
  address, else the one learned from the tunnel: `outsideOrigin`, `pairLink`).
  With neither it says so before the link is made, in one muted line ("Other
  devices cannot reach this Mac yet. Set its Web address in Sharing, under
  Advanced."), and offers the code with Copy code, no link and no QR. The host does not tell
  an address on the local network alone from one on the internet, so the
  dialog says nothing of an address's reach. Only where the host did not
  answer its status does the dialog show the host's own link, and say in one
  line when it is a loopback address that opens only there. The dialog is
  "Sign a device in to <computer>": Name; For (a device, or a bot: then the
  dialog is "A key for a bot", offers the two levels a bot may hold and says
  why in one line, and makes a key instead); It may (Look only `[]`, Run
  threads `[operate]`, Run threads and approve `[operate, approve]`, Manage
  <computer> `[operate, approve, admin]`, which asks first); then the code,
  its QR, Copy link, "One use. Ends in 10 minutes." (whole minutes, rounded
  up) and Cancel the link (`remote.pairings.revoke`). It is made on the
  computer the title names, over that computer's own link (`hostRequest`), so a
  key here that holds `admin` on the box makes the box's sign-ins
  (`openAddComputer({ way: "device", computer })`).
  Remove… on a full key that is not this window's own asks with a second
  answer, "Remove with keys it made" (`remote.keys.revokeWithMade`, admin,
  `revokeWithMade` in auth.ts): the key, every key it made directly or through
  a pairing it made (`remote_keys.made_by`, `remote_pairings.created_by`),
  theirs in turn and their open pairings; the press's own key and a computer's
  key (Remove ends it) are kept and named. It is the answer to a stolen giver,
  from his phone or `/ui` (several-computers.md "Managing another computer").
  Redemption claims the row in one conditional UPDATE before minting, so
  concurrent redeems answer one key (R2 M1). The link's origin is learned
  only from an admin's own authenticated request, never from the Host of an
  anonymous loopback request (L1); `/api/hello` without a key answers only
  the environment id and contract (L2); the `/pair` page's script and style
  run under a per-response nonce, the policy on the meta tag and the
  response header alike (`pairPageCsp`), no `'unsafe-inline'` anywhere (L3).
  `POST /api/pair` with `kind: 'key'` answers the raw key once, and keeps
  what paired it when the body says (`client: 'desktop' | 'phone'`, the
  `remote_keys.client` column, `Principal.client`): the desktop's
  `pairEnvironment` says `desktop`, the phone says `phone`, and a key from
  before says nothing. Only `video.size` reads it (a phone's key never sizes
  the Windows VM, live-video.md "The size ask"); with
  `kind: 'session'` it sets the HttpOnly `tc_session` cookie that `/ui` and
  cookie upgrades of `/ws` use. The page (remote/pairPage.ts, on the app's
  tokens: `PAIR_TOKENS`, held equal to index.css by its test) shows the
  link's code and one Pair button, redeems nothing on load and strips the
  fragment before its first request; a bot pairing is refused a session
  before its code is spent (`SESSION_NEEDS_CLIENT`, 400), so the page
  redeems it as a key and shows that once with Copy. Any 401 reads one
  sentence: the wire never says whether a code existed. Bearer clients mint a 30 s ticket at
  `POST /api/ticket` and upgrade `/ws?ticket=…`; nothing else ever rides in
  a socket URL but a live video stream's own single-use ticket
  (`/video/<stream>?ticket=…` for a viewer, and
  `/video-publish/<id>?ticket=…` for a machine of his sending a window's
  video up to this host, which it does only when this host asked it over
  the peer link; [live-video.md](live-video.md)). Revoking a
  key closes its sockets, its sessions and its video streams at once.
  A key may also mint its next ticket over its own socket, `remote.ticket`
  (capability `read`, what `/api/ticket` gives it; refused to this
  machine's sockets, a cookie session, a relayed lane, a bot key, a pending
  key and a key in farewell: remote/windowTicket.ts `socketTicket`); a host
  that has it names `remote.ticket` in its hello's features. `/api/ticket`
  answers `Server-Timing: mint;dur=<ms>, loop;dur=<ms>` (its own time, its
  loop's worst lag that second).
- A window's ticket to a saved host (`remote.environments.ticket`, asked of
  this machine's own server) goes first over the socket this host already
  holds to that host (the peer link, same saved key, `PEER_TICKET_TIMEOUT_MS`
  6 s, skipped if quiet past `PEER_HEARD_MS` 35 s), and `POST /api/ticket`
  (`WINDOW_TICKET_HTTPS_TIMEOUT_MS` 6 s) starts beside it when the peer has
  not answered in 1 s (`TICKET_HEDGE_MS`) or failed; the first ticket back
  is used (windowTicket.ts `windowTicket`;
  the route is checked against the saved row first, either way). A silent
  half-open peer link terminates after `PEER_MISSED_PONGS` (3) missed 15 s
  pings so it reconnects fresh (peers.ts). At this machine's wake
  (`resume`) each link is pinged at once (peerWake.ts): silent for 1 s, the host
  is asked for a ticket over HTTPS, and only a host that answers it while the
  socket still says nothing ends the socket (never a second one beside it: the
  host refuses a twin). One stall line: `peer-wake link=<how>:<ms>,…`. A given
  computer's window still asks its box over the proved socket
  (`devices.ticket`). Each ask writes one stall line: `ticket env= via=
  ms= wait= peer= https= connect= answer= box= boxloop= outcome=`: `wait`
  is the window's wait for this machine's own link, `connect` DNS, TCP and
  TLS (`reused` on a kept socket, from undici's diagnostics channels),
  `answer` the request out to its headers in, `box`/`boxloop` from the
  box's `Server-Timing`. Why: from his Mac 16 asks in a day passed 500 ms,
  11 passed 1 s and two met the 4 s deadline, each a reconnect that
  waited; one met a 2.6 s block of the box's loop (the box's stalls.log at
  the same second), two fell in the Mac's dark wakes, and the rest were the
  cold HTTPS setup through the tunnel on Wi-Fi.
- **A stalled host and these rules** (read 2026-12-22, after the box's loop
  stopped 0.5 to 1 s nearly every second for two hours). No deadline was
  changed: one block of the host's loop of 5 s or less drops no open link,
  and a dead link is still found 20 s after its last frame. The shortest
  rule a stalled host can trip is the probe on window focus:
  `PROBE_TIMEOUT_MS`, 8 s with no byte in after `workspace.list`
  (supervisor.ts). Next is the heartbeat: `away.get` after `HEARTBEAT_MS`
  10 s of quiet, closed after two `HEARTBEAT_MISS_MS` 5 s checks with no
  byte, so 10 s on a quiet link and 20 s from the last frame on a busy one.
  Both asks run in the normal lane, never behind the bulk lane. `away.get`
  waits for the loop and nothing else. The probe's `workspace.list` did not:
  it awaited `listWorkspacesFresh`, which every 30 s reads each git
  workspace's config in turn (`refreshWorkspaceRepos`, sessions.ts), one
  awaited file read after another. With the loop stopping 0.5 to 1 s again
  and again, each of those reads could cost a stalled turn, so ten
  workspaces could pass the probe's 8 s with no single block of 8 s (one
  such call took 19,971 ms that night). So stalls back to back did trip
  the probe on a link with nothing else coming in. The answer now waits
  `REPOS_WAIT_MS` (250 ms, sessions.ts) at most for that read, then goes
  out with the rows it has. The ticket deadlines (6 s) and
  the dial give-ups (2.5 s, 5 s) run only once a link is already down: they
  can lengthen a reconnect, not start one. The host's own ping of a window
  (`PING_MS` 30 s) is answered by the window's browser, and the peer link
  ends only after 45 to 60 s of silence. A relayed lane has no heartbeat,
  so nearly every focus probes it through the box's loop: 8 s of a late
  answer from a click closes every far computer's lane. What dropped his
  link most often was neither of these: the box's stall log shows its loop
  blocked in its own JavaScript for 9 to 32 s about once a minute (103
  blocks of 8 s or more in 12 hours), by the run record's read of who is
  fenced. That read is now `runFence` (work/resources/runFacts.ts) over
  stored rows, with `Batches.reasonOf` (batch.ts) for a batch's state.
  Memory throttling of the host is docs/box.md "The host keeps its share".
- `/ui` serves the BUILT renderer (out/renderer, so `electron-vite build`
  first in a dev tree) behind the cookie, zstd or gzip with an ETag per
  coding and 304s (remote/ui.ts; docket-perf.md "The host's background work"); the bundle detects a missing
  `window.api` and runs in web mode (src/renderer/src/lib/nativeWeb.ts: no
  terminal, no Aliax pages, its own `web` workspace slot). A desktop-only
  control goes through `desktopOnly(handler)` (undefined at /ui, so its row
  is not drawn: the terminal's entry points, Choose logo…, the Updates
  row, the rail's Accounts and Stats, every Reveal row; a settings section
  or keybinding group marked `desktopOnly` in lib/settings.ts, Appshots and
  Terminal, is left out of the list); a desktop-only surface reached anyway
  (a stored Appshots route) shows `DESKTOP_ONLY_LINE`
  ("Available in the desktop app") in `Empty`; Open project browses the
  host's folders (`folderPickOn` in lib/fs.ts), titled with the caller's act
  ("Open a project on the box", `remoteFolderTitle`); the page's one host
  takes its own name from its hello (`Hello.name`, `webEnvironmentNamed` in
  lib/connection/registry.ts), never the page's address; a native ask is the app's
  confirm dialog (`askRequest` → `confirmAction`) and a native message a
  sonner toast, never the browser's confirm or alert. A signed-out tab: `/ui`
  answers a refused cookie `302 /pair?signed-out` (no cookie: `/pair`), and
  the cookie route asks `/api/hello` before its socket (`checkCookie` in
  lib/connection/registry.ts; a hello without `key` is `unauthorized:
  signed out`), on which tcserver/link.ts replaces the page with
  `/pair?signed-out`. `/asset/<host>/…`
  mirrors `tempcode-asset://` for logos, media and agent pages.
- A window's link (lib/connection/supervisor.ts): the host's ping finds a
  silent socket only at its third 30 s tick, so a visible window beats its
  own heartbeat. When 10 s pass with no frame in, it asks `away.get` (from
  memory, no effect, `read`); 5 s with nothing at all in after the ask is a
  miss (judged a macrotask after its deadline, so a frame the busy window
  had not yet dispatched counts; if the timer overshot by > 1 s due to a
  local main-thread stall, a bounded 2 s drain window `STALL_DRAIN_MS` runs
  up to `STALL_MAX_GRACES` = 2 times before counting a miss), and two misses
  in a row close the socket
  (`local`) and redial at once: a dead link is found 20 s after its last
  frame. While a press of his is out (a request in the `ui` lane, or an
  Outbox or send-now decision: supervisor.ts `PRESS_METHODS`), three
  misses more are allowed (35 s), so a host stalled a few seconds does not
  lose that press's answer; a window's own bookkeeping (a read mark, a
  focus) earns none. Any frame counts,
  a push or part of a long answer. A hidden window sends no heartbeat
  (`ConnectionRegistry.setVisible`, from the window hooks), and coming on
  screen probes unless the socket is already fresh and received a frame
  inside `FOREGROUND_FRESH_MS` (10 s). A probe waits `PROBE_TIMEOUT_MS` (8 s,
  up to `PROBE_LIMIT_MS` 32 s while bytes arrive, with the same bounded local
  stall drain), and a host wire error (e.g. an asleep relayed Mac answering
  `unavailable:`) proves the socket is alive and keeps it open. A dial that
  reached no hello, or a socket the link took (and up to `FAST_RETRY_MS.length`
  transient 4010/4020 closes before falling into backoff so a failing relayed
  lane cannot loop at 250 ms; backpressure close 4011 stays pushback), waits at
  most `VISIBLE_RETRY_MS` (2 s, jittered) for its next dial while the window is
  visible, so the link's return is met within that, not after a doubled
  backoff; a hidden window keeps the 1 s to 5 min backoff, and a host that
  pushed back (1008, 1011, 1013, 4011, other 4xxx) keeps it in either. A failed
  probe on a paused relayed lane holds instead of dialing. A redial never sends
  a write again: a press cut by the close fails with `connection closed`
  (registry.test.ts), and only `SAFE_READS` are asked again (link.ts). On a
  transient reconnect to the same host build, fresh `catalog.get`, `doctor.get`,
  and `commands.list` caches are reused and dropped only when `lastHello.build`
  changes (`onBuildChanged`).
- A wake (lib/connection/wake.ts): the desktop's main process tells each window
  of a `resume` and an unlock (src/main/wakeNotice.ts, `app:wake`), and a window
  also sees a sleep in its two clocks, so /ui has it. Every link is asked at once.
  After a wake, or the window coming forward after 60 s hidden or in the back
  (`RETURN_MS`; a quicker switch between apps keeps the 8 s), a link with nothing in for 1 s
  (`BESIDE_AFTER_MS`, the window's own lateness not counted, 150 ms more for each
  further link) dials a second socket beside the first (`dialBeside`); it takes
  over only once it has answered the same ask and the first still has not, and
  the first closes after that. One such dial reaches the host a wake, none goes
  to this machine's own server, and every other probe keeps its 8 s alone. One
  stall line a wake: `wake asleep=<s> box=<how>:<ms> far=<how>:<ms>,…`, how being
  alive, redialled, reset, refused or none (nothing in 30 s).
- Webhook targets (remote/addressGuard.ts, R2 M3): a key's webhook URL and
  a hub subscription URL must be https to a public host; loopback, RFC 1918,
  CGNAT, link-local (169.254.169.254), v6 unique-local/link-local, `.internal`,
  `.local` and bare names are refused when made, the host is resolved then,
  and each delivery pins the socket's lookup to re-checked addresses (the hub
  resolves over DNS-over-HTTPS before every POST). `TEMP_CODE_WEBHOOK_ALLOW_LOOPBACK=1`
  admits a 127.0.0.1 receiver for a proof script; nothing else private, ever.
- Proof: `bun run script:e2e-remote` (the bearer flow against a temp
  server), `bun run script:e2e-remote-fence` (in the release gate: the fence
  for a read and an operate key on every path-taking method, the concurrent
  pairing redeem, refused webhook targets, the learned origin, the anonymous
  hello and the pair page CSP) and `bun scripts/e2e-remote-ui.ts` (an
  isolated preview instance plus a real Chrome profile over CDP through
  `/pair`, `/ui`, a thread, a reply, the cookie and the CSP rewrite).

## The local socket: only his window presses

The app's own socket listens on `127.0.0.1` at a random port and refuses a browser page (originAllowed.ts). Every
process on the computer can still open it, a thread's shell among them, so the port says nothing of who pressed.
A socket is his only once it proves it (src/main/server/localCaller.ts, plan slice A1):

- **His window** says this start's window secret, `#window <secret>` (windowSecret.ts, src/shared/windowProof.ts,
  one-docket.md "Clear a Needs you"). Classic and One Docket both open it through `initServerLink`, so both say it.
- **A proof on an isolated copy** says the copy's owner key, `#owner <key>`. The launcher names it in
  `TEMP_CODE_OWNER_KEY`, and the app takes it only when `TEMP_CODE_USER_DATA` names a folder that is not his data
  under any name it has had, nor the box's service folder (src/main/ownerKey.ts `hisOwnData`). Scripts get it from
  scripts/lib/ownerKey.ts, or by importing scripts/lib/asOwner.ts first; the proof kit mints one per instance
  (scripts/one-docket-proof/pair.mjs).
- **On the box**, which has no window, his press comes through a paired key (the phone, a desktop's link, `/ui`).
  An operator at the box's keyboard opens the operator's door with `sudo touch /etc/temp-code.operator`. While a
  root-owned file no one else may write stands there, and for 15 minutes from its last change at most, every local
  socket acts as before (`operatorState`); then the door closes itself, and a refused call says so. The file's
  modified and changed times both count, so `touch -d` cannot keep it open. The log has one line when the door
  opens and one when it closes, and `doctor.get` says how it stands (`operatorDoor`). Remove the file when done.
  The service's user holds no sudo, so a thread cannot make it.

Until then a socket is **bare**: it is judged as a key holding `read` and `operate` would be (`BARE_LOCAL_CAPS`,
`actingCaps`), by the same table every key is judged by. Every `approve`, `admin`, `give` and local-only method is
refused before its request is read, with one line that says why and how through (`notHisWords`). That covers every
Outbox decision and grant, tool rules, `work.links.*`, house rules, add-ons, their grants and cards, his own
servers, preambles, Away, moves, devices, keys, and every setting. Inside, a bare caller is `Caller.bare` to Work's
pillars, so every `mustBePerson` (ownerAccess.ts and the pillars' own copies) refuses it too; a message it sends is
stamped the app's, never his (userTextBy.ts), so it answers no card and starts no turn as his; it may deny an
add-on's card and never allow one (`approverOf`).

Four presses the table leaves to `operate` ask for him all the same, from every caller, keys included
(`OWNER_PRESSES`, `ownerPressRefusal`): an answer to a thread's question card (`session.answer`: "just go" is his
word only), a batch's steps (`batch.setRules`), a thread's rules (`session.setThreadRules`) and who drives a
computer (`computer.drive`, his Take over and its hand back). His window passes, and so does a client key that may
approve and waits for no Allow. The app's own paths that answer for him by his rule never come through this door:
Away's allow (in process), a master's `answer_agent` to its own child (`app.answerAgent`, with its own token) and
a far parent's `thread.answer` over a computer's link. A master still writes its own batch's steps through
`batch_rules`, as a thread: that stays a rule until the plan's slice A6 makes steps his.

A bare socket keeps: every read and operation, the bridge's own calls (`app.*` with the thread's token, `mac.*`),
and a short list of host tools that decide nothing (`BARE_LOCAL_ALSO`: `code.announce` and `host.deployStatus` for
the release script; `remote.status` and the key and pairing lists, `doctor.profile`, `harness.warm`,
`harness.status`, `memory.status` for an operator). It may make or end only a key or pairing that reads
(`BARE_MINT`: the deploy probe's read-only pairing, the proof kit's window); such a key presses nothing, and every
other key or pairing is his window's to make. On a copy alone it may turn Work on (`BARE_COPY_ALSO`:
the deploy trial's probe-work.mjs, which root installs).

**What this does not do.** It is a wall on the socket and nothing else. Every thread runs as the same user as
the app, so a thread's shell can still:
- read and write the app's files: `docket.db`, the vault key on the box, `~/.claude.json`, his own Mac's saved key
  to the box (with which it reaches the box's listener as a key that may approve);
- write code the app runs later: the staged code under `<userData>/code/`, which a restart takes up;
- set launchd's environment on his Mac (`launchctl setenv`). That no longer opens a debug port on his data, below,
  but a planted variable is read by whatever else reads it.
The strict shell (plan slice A3) and a check on staged code are what close those, where they are on.

**No debugger on his data.** A debug port drives the window and can ask it for its secret. The app opens one only
when `TEMP_CODE_USER_DATA` names a folder that is not his data (src/main/harness.ts `debugPort`,
src/main/ownerKey.ts `hisOwnData`): the installed app, a planted folder that names his and `bun run dev:prod` open
none, and on his data `--remote-debugging-port` or `--remote-debugging-pipe` on the command line is removed before
the app is ready.

**The copy's owner key** is taken out of the copy's environment once read, so its threads do not inherit it, and
put back as it quits, for a relaunch. The box's folder counts as his by both its names
(`/srv/agents/temp-code-data`, `/srv/agents/docket-data`).

**The Mac bridge's calls** (`mac.*`) pass the door, and macTools checks each against the calling thread's own
token (macTools.ts `callOnce`, `callJobOnce`): a shell that names another thread is refused there.

**The hello** still reports the host's whole list to a local socket (the window reads its controls from it before
it can say its secret); it grants nothing, and a script must not read its rights from it.

Proof: localCaller.test.ts walks every method the table holds above `operate`; localCaller.server.test.ts opens a
real server's socket bare, as a thread, with the window's secret, with a copy's owner key and with paired keys, and
mints a key from a bare socket that then presses nothing; harness.test.ts and ownerKey.test.ts hold the debug port
and the key to his data's names.

## His own desktop's Work verbs

The fence never refuses his own desktop's window a Work verb for where a
file lies (the master thread's ruling of 2026-12-04, after the fifth verb
that reached him refused: `work.office.filesCopy`, a deep `work.sheets.edit`,
`work.files.open`, `work.msforms.make`, then `work.msforms.move`).

- **Who.** `ownerReader` (remote/ownerReads.ts), the same test as his wider
  reads: a remote key whose audience is `client`, whose caps allow `admin`,
  and which holds neither `device` (a given computer's) nor `pending`. A
  relayed lane carries its caller's own key, so his window through the box
  is his. An `mcp` key never is. In Work, `ownerCaller` says the same of a
  module's caller, and never of a call over the host link (`peer`).
- **What passes.** In every `work.*` verb, every path a source names:
  the Windows VM's (`C:\…` on a host that is not Windows), another host's,
  and this host's outside the roots, read at any depth (`SOURCE_DEPTH_MAX`
  binds every other key alone). `ctx.reaches` answers the same for that key
  (work/ctx.ts `reachesOf`), so a handler's own reach check agrees with
  the listener.
- **What does not.** A key, a sign-in or the app's own data by its real
  spelling (`ownerSecret`, `forbidden: <method> names a key or sign-in`)
  and the denied directories, whatever host the source claims; and a path
  of this host that is not whole and plain (`ownerPlainPath`: a `..`
  segment, which a link could turn elsewhere after the fence judged it, a
  relative name, a drive spelled with `/`). The
  handlers decide the rest as before: `locate`, `admitted`, `admitWrite`,
  the hold, `mustBePerson`.
- **Handlers that open a file here.** A verb that reads its source's path
  on this host refuses a remote key's source of another host or of the VM
  in plain words, any host word but this host's id counting as another's
  (work/sourceHere.ts `refuseFar`: "That file is on another
  computer; this needs it here.", "That file is in the Windows VM; this
  needs it here."), never opening a same-spelled file here:
  `work.canvas.open` (an item's file is read later by its path),
  `work.meetings.start` (which also holds a stored recording to the
  caller's own reach), `work.media.version`, `work.docs.*` and
  `work.history.*` (docs/target.ts, history/index.ts), `work.formats.import`
  and the previews and exports that share docs' target; `work.routines.save`
  refuses a file trigger in the VM. The others hand a far source to its
  host, keep it as words, or refuse it in `locate` or `admitted`.
- **Every other key keeps the lists** of "The Work fence" below, word for
  word. A Work verb fenced for such a key reads "{Computer} lets this device
  open only the files of its workspaces. To open others, sign it in again
  with Manage {computer}." (lib/workErrorWords.ts).
- **Proof.** remote/ownWindow.test.ts walks the contract
  (scripts/lib/workSourceAsks.ts: every Work request whose schema allows a
  file source, at any depth) and runs each through `fenceCaller`, the
  listener's own function: his desktop's key is never refused "outside
  app-managed roots" for a VM path, another host's or this host's; a key, a
  sign-in, the app's data and the history stay refused; read, operate,
  approve, `mcp`, device and pending keys pass exactly today's lists, which
  it holds word for word. `bun run script:e2e-remote-fence` does the same
  through the real listener from windows paired as his Mac's is
  (scripts/lib/pairedWindow.ts: `/api/pairings`, `/api/pair` as a desktop,
  a ticket, `/ws`), on schema-valid requests built on `ASK_PARAMS`.

## Guest pages share nothing with `/ui`

The session cookie (`tc_session`: HttpOnly, `SameSite=Lax`, `Path=/`, set for
this hostname alone) and the `/ws` origin check both pass for any page of
this origin. Guest pages and the owner's hosted editor were pages of this
origin (the tunnel sends `^/(g|w|f)/` to the Work service). They now have a
hostname of their own, `share.landonhale.com`, served by the Work service
alone: no route of this listener answers there, the cookie is never sent to
it, and a socket here from a page of that origin is refused by `/ws`'s own
check. Once the host's `work.guests.origin` is set, a guest's address asked
for on this hostname answers 308 to the same path there
([work-guests.md](work-guests.md) "The guest origin").

The public meeting pages (polls and booking pages a stranger fills) have a
third hostname, `meet.landonhale.com`, also the Work service's alone
([work-meet.md](work-meet.md) "The origin"). It is no alias of this host
either. The tunnel sends that whole host to the Work service's port, never
to this listener's, and the Work service answers only the meeting routes,
the hosted files and its health mark there: `/ui`, `/pair`, `/ws`, `/g/`,
`/f/` and `/w/open` are 404 on it, no socket opens on it, and the cookie is
never sent to it ([work-service.md](work-service.md) "Routes are closed by
host").

## The Work fence, by the host a source names

This is the one account of it; work.md, work-teams-files.md and CLAUDE.md link
here. The code is `fenceRequest` in src/main/server/remote/fence.ts, called
by the listener with this host's own id as `self` (server/index.ts, the id
Work calls `ctx.host`).

- **What is read.** `workSources` collects every `CanvasSource` in a Work
  request's params (`session.create`: in `about`; its `items`, a draft's
  folded first send, are fenced step by step as the `work.office.filesCopy`
  and `work.canvas.open` the host runs for them, src/main/server/createSteps.ts,
  and its `attachments` as a `session.send`'s), each path with the
  `host` its source names (null when it names none); `workSourcePaths` is
  the same list, paths alone. It reads `SOURCE_DEPTH_MAX` (64) levels deep;
  a deeper request is refused whole, never passed unread (his own
  desktop's is read whole, at any depth). A sheet's edit of
  a rich-text cell goes past 12, which once refused every such edit from
  his Mac's window. fence.test.ts holds both: the rich
  cell passes, the deeper request fails.
- **Each path is judged alone**, and passes one of three ways; one that
  fails refuses the whole request.
  1. *In this host's Windows VM* (`guestPath`): a guest path (`C:\…`, no
     `/`) in a verb `GUEST_METHODS` lists, on a host that is not Windows.
     The handler holds it to a library OneDrive syncs in the guest
     (work/files/policy.ts `locate`, office/files/handle.ts `admitted`).
  2. *On another host* (`elsewherePath`): the source's `host` is a host's
     id (`ENVIRONMENT_ID`: no other word, no `:`) and not `self`, in a verb
     `ELSEWHERE_METHODS` lists. No path of this host's disk is opened. The
     verbs, one at a time:
     - sent to the host it names: `work.office.filesCopy` (the bytes come
       over the host link, `copyIn`; that host holds the path to a library
       it syncs), `work.files.open` (the same copy, `openCopy`),
       `work.files.across` (a listing from that desktop; refused for this
       host), `work.files.saveAs` and `saveAsWord` (that host makes
       the file in its own folder through its own door), and
       `work.files.trash`, `rename` and `move` (sent to that host on his
       press, a move only inside it: work/files/across.ts; `restore` names
       Trash ids, no path);
     - kept or matched as words alone: `work.office.filesThreads` and
       `work.files.threads` (matched against the canvas's items),
       `work.files.tabOpen`, `tabSet`, `star` and `seen` (a tab or a mark
       keeps its address), `work.office.live.address` (matched to that
       host's list of libraries), `work.files.copiesMoved` (re-points
       the workspace's records of that host's file; refuses this host's),
       and `work.msforms.make`, `move` and `movePlan` (a folder matched to a
       library by its words; another host's is refused as not reached).
  3. *Otherwise* by the roots and the denied directories, as any path
     param: a source with this host's id, with no host, with no `self`
     given, or in any verb not listed (`work.canvas.*`, `filesList`,
     `filesRead`, `filesFetch`, `filesOpen`, `work.files.list`, `stat`,
     `fetch`, every change), whatever host it claims. The roots a remote key
     is fenced by are the managed roots and each Word file's kept document
     in the hidden Word store, file by file (server/index.ts `remoteRoots`,
     work/files/imports.ts `wordStoreDocs`): the documents it reached in a
     workspace's folder before the store took them, and nothing else of the
     app's data. The Mac bridge's roots stay `managedRoots`, without them.
- A verb that reads or changes a file here is never on either list; moving
  the depth, a list or a root is a rule change, not a fix. The listener runs
  the fence through one function, remote/callerFence.ts `fenceCaller`, and a
  test of a verb from a remote key calls that. Proven by
  fence.test.ts, callerFence.test.ts, the "his window on the box" tests in
  work/office/files/files.test.ts, and live by
  `scripts/e2e-files-open-remote.ts`.
