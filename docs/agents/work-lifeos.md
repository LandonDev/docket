# Work: the host's LifeOS connection

Milestone 7 of the Work plan; [work.md](work.md) says how a pillar mounts.
LifeOS is the owner's Convex backend on the box (`https://lifeos.landonhale.com`)
with its MCP worker (`https://lifeos-mcp.landonhale.com/mcp`). Two identities
reach it from TempCode (architecture §5): **the host, as the owner**, for
screens and for what a person presses; and **an agent, as a bot**, through a
draft-only key held to one workspace's sector. All of it is in
`src/main/server/work/lifeos/` and `src/shared/contract-work-lifeos.ts`.

## Where each secret lives

| Secret | Where | Never |
|---|---|---|
| The device token (`lo_…`), one per host | this host's Aliax vault, service `addon`, name `~lifeos-device`, sealed, **with no profile entry** (deviceToken.ts), kept with the LifeOS address that issued it | in a row, a log, a push, an answer, a thread; synced (the account sync walks profiles) or swept (so does the grant sweep); sent to any address but the one that issued it |
| A sector key (`lob_…`), one per linked scope | the grant of that scope's LifeOS add-on row (`Authorization: Bearer …`), written by `AddonGrants.setFields` straight from `bots:mint` | in the row, the `work_lifeos_keys` table (name and sectors only), a log or a model's context; the add-on host sends it as a header |
| A JWT (one hour) | memory, per session, sector set and directory version | anywhere but the answer to `work.lifeos.jwt` (approve) |
| A pairing poll secret (`lop_…`) | memory while a pairing waits | anywhere |
| A one-time sign-in code (`loe_…`) | the giver's answer from `auth:enrollCreate`, the sealed letter, the PC's enroll file until LifeOS reads it | in a log, a reason, an error |

Every line the pillar logs passes `redact` (transport.ts), which blanks each
of those shapes. `TEMP_CODE_LIFEOS_URL` and `TEMP_CODE_LIFEOS_MCP_URL` point
an **isolated** instance (one with `TEMP_CODE_USER_DATA`) at another LifeOS;
the installed app always talks to the owner's own.

## The session (session.ts)

While Work is on, one owner watch of `settings:get` keeps the time zone
for `hisZone(ctx)`. The host keeps the last answer through a disconnect
and clears it on sign-out or refusal.

One `LifeosSession` per host, made at boot and run only while Work is on
(`deps.whileOn`). It trades the device token for JWTs with `auth:token`
(open, over HTTP), keeps the owner's live Convex client (`convex/browser`,
bundled into main; a devDependency, so only its client code ships), whose
JWT it refreshes when the client asks or two minutes before the end, and
reattaches every subscription after a reconnect. States, as data
(`LifeosState`):

| State | When | A screen draws |
|---|---|---|
| `off` | Work is off here (the frame refuses `work.lifeos.*` then) | nothing of LifeOS |
| `signed-out` | no token here | Sign in (pair) |
| `pairing` | a code waits for approval in LifeOS (code to admin callers only, `expiresAt` to all) | the code and its countdown |
| `connecting` | a token, first trade not back | a spinner |
| `connected` | acting as the owner (`ownerId`, `since`) | the screens |
| `unreachable` | a trade failed on the network, or the socket was down 30 s; retried at 5, 15, 30, 60 s | "LifeOS is unreachable" and when since |
| `refused` | LifeOS refused the token (revoked) | Sign in again |

Every member answers a typed `LifeosUnavailable` (`.state`) while it cannot
reach LifeOS. A thread link can wait. A new custom binding requires a live check. A failed
trade for one screen's JWT answers `unreachable` and leaves the owner's
connection alone. Convex never asks for a token again once a refresh gave it
none, so the client's `onChange(false)` drops and reconnects the session on
its retry steps. A sign-out or a switch-off while a trade, a pairing or a
`setToken` waits wins: nothing it brings back is kept or handed out (an
epoch each of them checks). `auth:token` never follows a redirect. On
connect, the owner's name for the preamble (`work.ownerName`) is taken from
his default mail identity when the setting is empty.

## Sign-in

- **Pairing:** `work.lifeos.pairStart {name?}` (admin) → `auth:pairStart`;
  the host polls `auth:pairClaim` every 3 s and keeps the token; the owner
  approves the code in LifeOS desktop's "Approve a sign-in" (not in his
  installed LifeOS yet).
- **A minted token:** `sudo lifeos-deploy run <lifeos checkout> auth:mint
  '{"ownerId":"landon","name":"…"}'`, then `work.lifeos.setToken {token}`
  (admin, never relayed); it is kept only if LifeOS trades it, and the
  session it replaces is revoked in LifeOS. Pairing again is refused while
  signed in: sign out first.
- **Sign-out:** `work.lifeos.signOut` revokes this session in LifeOS
  (`auth:revoke`) and drops the token; the sector keys stay.
- **By a setup link** (a computer the Mac sets up): below, "A computer set
  up by link".

## Sector directory v1

A visible picker checks the hello for `lifeos.sectors.v1`. A direct screen needs `approve` for `work.lifeos.sectors({version:1})` and `admin` for `work.lifeos.sectors.apply`. The host checks Work, caller, issuer, owner and session. Device, model, relay, peer and managed connections cannot edit. LifeOS must also return `canManage`. Only the host adds the paired device proof to `sectors:apply`.

The host watches `sectors:directory` once per active session. Status carries a change counter, never the directory or labels. Clients read again on change and reconnect, and drop late answers after sign-out or account changes. A missing method or unsupported version falls back to `sectors:list`. A denied or failed read cannot select a different sector. The phone uses string keys for New Job and blocks an unknown job in six-sector views.

Only after a successful probe can a capable client ask for `sectorVersion:1` on `work.lifeos.jwt`. A failed narrowed trade stays narrow. The picker saves an unconfirmed edit with its account, operation UUID, payload and base revision for exact replay. A conflict needs a fresh read and a new UUID. Sign-out, denial or a different account clears the pending edit.

Creation changes no permissions. A separate `workspace.create` fixes a job’s sector. A standalone repo uses `work.lifeos.link` at its settings home. A linked repo takes its sectors only from jobs through `work.links.set`. The host checks an active key before a new grant. It stores the issuer, owner and key in `work_sector_bindings`. A matching job retry returns the same workspace. Across hosts a custom job must match both the key and a live grant for the same issuer and owner. A name or path cannot supply either.

## Sector keys (keys.ts)

A scope that should hold a key: every workspace with a `sector` (a Work
workspace's is set when it is made; a code workspace links with
`work.lifeos.link {workspaceId, sector | null}`, admin), a code workspace
linked to jobs, whose key holds every linked job's sector and none of its
own, `work.lifeos.link` refused while it has a link (`keySectorsOf`,
[workspace-links.md](workspace-links.md)), and the Work Chats
(`"~work"`, only built-in keys from `sectors:list`). For each, on the host that
holds the scope's add-ons (`storeSync.homeFor(scope) === null`), a pass:
mints `bots:mint {name, sectors, client: 'tempcode', draftOnly: true}`
(LifeOS forces both from a TempCode session anyway), writes the add-on row
`lifeos` in that scope (http, the MCP URL, header `Authorization`, auth
`fields`) through the store's RPC as this host, marks it `role: 'lifeos'`
and puts the key in its grant. A pass runs at connect, on a `workspaces`
change, on an add-on change, after a link, every 5 minutes; it mints nothing
when a scope's row, sectors and grant stand, puts a lost role mark back,
and retires a key (`bots:revoke`) whose scope lost its link, its sector or
its workspace. A key is named `TempCode <host>: <workspace> <6 hex>`
(≤ 40, one per host and scope). A row named `lifeos` that is not this
host's (the person's own) is never written over: that scope reads `failed`.
A linked workspace homed on another host (two hosts with one Work workspace
name are linked by folder name) reads `elsewhere`: the home mints its key and
this host uses that row and a copy of its grant from its own vault; a key
this host minted before the scope was shared is revoked and forgotten, and
`work.lifeos.link` there is refused ("link it there"). Each pass checks a
row is still the one it wrote (LifeOS's MCP address, the one header, typed
values, on): a row someone pointed elsewhere has its key revoked and is
minted again. A mint's name is kept before LifeOS is asked, so a key whose
answer was lost is still retired later.
A key LifeOS revoked is not ready: keys die with the session that minted
them (a `setToken` or a sign-out ends it), so a pass reads `bots:list` once
and mints again into the same row when a scope's key is no longer live.
A session made by a setup link (`enrolled` in LifeOS) may mint no key:
`bots:mint` answers `forbidden`, every scope this host would mint for reads
`enrolled` with `ENROLLED_WORDS`, Connections shows one row ("Agents' LifeOS
keys"), and no pass asks again until the host holds another session. A job it
stands in for reads `elsewhere` instead: next section.
A linked repo's key stays on the computer that keeps the repo's add-ons. On another computer of his its plain threads
use that computer's row for each job of the repo (`withJobKeys`, addons/scope.ts;
[workspace-links.md](workspace-links.md#on-a-second-computer)): its own key, or
the job's home where it has none.
`work.lifeos.status` lists each scope's key state (`ready`, `waiting`,
`elsewhere`, `failed`, `enrolled`) beside the session's.

## A computer with no key of its own (far.ts)

A computer signed in by a setup link can make no key, and a key never crosses.
Its threads of a job have the job's LifeOS tools all the same: the computer
that keeps the job (its home) runs each call under the key it holds.

- **The row.** The pass writes the stand-in's `lifeos` row with no key
  (`SectorKeys.carry`) and marks it `role: 'lifeos'`. A row left from an
  earlier sign-in goes with its dead key. `FarLifeos.carries` is the one test:
  a stand-in's LifeOS row with no key in this vault. When he signs the computer
  in himself the next pass puts a key in the same row and the calls run there.
- **The tools** are the ones the home lists (`AddonHost.setCarrier`,
  `carriedTools`): no client of LifeOS's server runs for such a row. They are
  asked for in a pass, at most once a minute while they stand, and again as a
  link comes up. A home that does not answer leaves the last list in place.
- **A call** passes this computer's own gate first (a mail chat, a model test),
  then rides the job folder's single-use ticket (files/jobLink.ts
  `JOB_LIFEOS`) through the box to the home. The thread's row is read when the
  home takes the ticket, never from the request.
- **The home checks** (`receive`, `serveLifeos`) that the computer is his, that
  the job lives there in the same LifeOS account, and, for a thread in a repo,
  that its own rows link that repo to the job; a repo's thread gets nothing of a
  job with its own rules (Purdue). It runs only a tool LifeOS lists. Which
  thread is asking is the word of the computer it runs on, as for the job's
  files and documents.
- **A draft** carries the home as its `origin.host` and `<computer>:<thread>`
  as its thread, so it is held in the home's Outbox and goes on his press
  alone. The answer says where it waits. `outbox_list` on the thread's computer
  asks the home over the same ticket (`waitingAtHome`, op `waiting`) and lists
  it (work-outbox.md "The tools"); `outbox_request` there does not reach it,
  and it does not open beside the thread.
- **Out of reach**, the tool says so in one line, and whether the change may
  have been made. An older home asks to be updated.
- **Not carried:** chats across jobs, which have no job to ask, and a repo's
  thread that has no job here. Connections says so (`ENROLLED_CARRIED`).
- Tests: far.test.ts (two hosts, a real add-on host each, over the job link).

## A computer set up by link (src/main/server/devices/setup/)

Main-process modules with no screens; the setup dialogs call them (plan
d9AVYMURpw9s §5, §6). LifeOS's side is `auth:enrollCreate`,
`auth:enrollRedeem`, `auth:enrollRevoke` (lifeos main `0ca9360`) and the
desktop's enroll file (`5dfb592`; a LifeOS desktop release is still needed).

- **lifeosEnroll.ts, on the giver:** `mintEnrollment({name, uses, ttlMs?},
  enrollDepsOf(host))` calls `auth:enrollCreate` through this host's own
  Work session and answers `{ok: true, enrollment, expiresAt, codes}`, or
  `{ok: false, reason: 'not-signed-in'}` when Work holds no live session
  (the dialog turns the LifeOS row off). `revokeEnrollment(enrollment, deps)`
  is Remove's and Cancel's `auth:enrollRevoke`. A minted or enrolled session
  is refused by LifeOS (`forbidden`): pair again.
- **workSignIn.ts, on the PC:** `signInWork({code, owner},
  workSignInDepsOf(host))` checks the session first (a token LifeOS has not
  refused is his, so `already-signed-in` and the code is not used), trades
  the `tempcode` code with `auth:enrollRedeem {code, owner}` over the host's
  open transport (`LifeosHost.open`), checks the owner, checks the state
  again, and keeps the token with `session.setToken`, the handler's own call.
- **lifeosInstall.ts, on a Windows PC:** `installLifeos({code, owner, reader,
  attempt?}, windowsInstallDeps(), onStep)` reads LifeOS's `latest.yml`,
  follows a redirect only over https to github.com,
  objects.githubusercontent.com or release-assets.githubusercontent.com,
  checks the installer's sha512 and runs it `/S`. It finds LifeOS by its
  HKCU uninstall entry (`reg.exe query`, no PowerShell): name `LifeOS
  <version>`, publisher `Landon Hale`, a folder under
  `%LOCALAPPDATA%\Programs` holding `LifeOS.exe`. electron-builder keeps
  `InstallLocation` under its own `Software\<guid>` key, not the uninstall
  entry, so the folder is the uninstaller's when the entry names none. One
  already there skips the download and the install. The enroll file is
  written as `.enroll-<attempt>.json.tmp` and renamed into place, LifeOS is
  started (a second launch makes a running one read it), and the step waits
  two minutes for `enroll-<attempt>.result.json` with its own attempt;
  "already signed in" is a done sign-in, his reader left as he set it. Each
  step reports `{step: 'download' | 'install' | 'sign-in' | 'reader', state,
  reason?}`.

## Links (links.ts)

`ctx.links.link(about, sessionId, title)` ties a thread to the task, mail
thread or event its chip names (`workLinks:link`, milestone 4's); a chip
that is not LifeOS's links nothing. M6's registry calls it once a created
thread's row exists. While LifeOS cannot be reached the link waits in
`work_lifeos_pending_links` and is made at the next connect.
`forThread` is `workLinks:byThread`; `completeFor(sessionId, reason)`
completes every open linked task with `tasks:complete {id, reason,
threadLink}`, never one of another sector than a Work thread's own. Only
LifeOS's own refusal (a ConvexError) drops a link; any other failure queues it.

## The wire

`work.lifeos.status` (read), `pairStart`, `pairCancel`, `setToken`,
`signOut`, `link` (admin), `jwt {sector?}` (**approve**: a LifeOS JWT can do
what the owner does there, `compose.send` included). `jwt` answers
`{ok: true, jwt, expiresAt, url}` (the Convex address the JWT is good for,
where a screen opens its own client: work/shell/lifeos.ts) or
`{ok: false, state}`, and is carried to a far host only while its screen is
unlocked (`'screen'`). The push `work.lifeos {status}` carries no pairing
code. A key paired at the pairing dialog's default (`operate`) gets no JWT.
`link` writes the sector through `registry.setWorkspaceSector`, which sends
the `workspaces` push, so every client's rail and menus see it.

A window's session (work/shell/lifeos.ts `useLifeosSession`) waits only
while an ask is out. A host whose status ask went unanswered while its link
stayed open is down: the session is `unreachable` with `unanswered`, so
`sessionWaits` is false and every reader (the view frame, Today, Mail's
cards and canvas, a held calendar act, a project's sheet) draws its line,
"The box did not answer" (`sessionWords`), with Retry. Retry
(`reopenLifeos`) asks the status again through `refreshLifeos`; that, the
`work.lifeos` push or the link's next open brings the session back. Every
reader holds a down session to one rule (docs/DESIGN.md "Loading and empty
states"): said once, the computer named, `downPress`'s one press, no header
press whose dialog needs the session; `shell/DownLine.tsx` is the line a held
act or a chat card draws, and `shell/sessionDown.dom.test.tsx` mounts each
reader in each down state. A reader that keeps the cause of a failed read
(Waiting on's days, a held mail's read, Review's week, Voice, a routine's
wait, Files' LifeOS place, a dashboard's tile) asks `useLiveDown`
(`shell/lifeosLive.ts`) what to say now: the host's live status over the saved
cause, so a sign-in begun elsewhere is Show the code at once and connecting a
wait; a status heard since that says connected reads again, and while that read
is out (the promise its `onBack` returns) the answer is `again`: the reader
draws its own loading state (Files' bones, a review line's bone, a canvas
item's spinner), never the saved cause. A control whose act runs on the host
through the host's own session (a clash's ways out, a recording's Accept,
Files' search and Home, a routine's wait) asks `useHostLive`: down, or a wait
while the host says it is connecting, each said by `HostLine` (the wait with
no press) and each holding the control; an open form keeps its text and holds
its submit until the host says connected. A held calendar or chat reply, a
Settings section (`LifeosLine`), a mirrored project's sheet and an open Start
places form say that wait too, in their reads' place. LifeOS on its way reads one way
everywhere, `connectingWords`: "LifeOS is still connecting on the box". A Retry
he presses keeps its line, spinning in place, until the answer replaces it: a
read that mounts afresh through `useAgainKept` (`shell/againKept.ts`), a link
that is down ("The box is offline", `linkDownWords` over `linkWords`) through `retryLink` (`shell/linkRetry.ts`), which waits for
the link to try; only a read the reader asks by itself draws its bones. A way
back from a page inside a view (Back to Agenda, Back to People, Back to
Projects) is drawn in every state: the frame draws a view's `Title` whatever
the session says. One
JWT ask is out a session at a time (`openSession`): Retry and the session's
own opening share it, and a failure never takes the place of a client that
reads.

### Sessions kept

A job he returns to finds its session open (work/shell/lifeos.ts, M1 of the
perf pass). A session its last screen left stays open, idle, for 15 minutes
(`IDLE_CLOSE_MS`), and at most 8 sessions with a client stay open
(`KEEP_AT_MOST`): a ninth closes the least recently read one no screen reads
now; a session a screen reads is never closed for room. All of them close
when Work goes off on every host, and a host's close when its status says
anything but connected or connecting (signed out, refused, off,
unreachable). A workspace removed or linked to another sector closes its
idle sector session (`keepLifeosOf`, called by `ReturnHost` on each catalog
change; the all-sector `*` session goes with the host's last Work
workspace). Agenda's clashes, Today and Work Chats read the kept `*`
session. The column's five queries (`projects:list`, `mail:unread`,
`tasks:list`, today's `events:range`, `chats:unread`) pass `HOLD`: each is
held subscribed on its session while the session is open (at most 8 holds a
session), so a return reads them live in its first render, and the Tasks
view, which reads `tasks:list` through Convex's own `useQuery`, paints at
once too. A switch back to a job thus asks the host nothing and LifeOS
nothing before it paints.

A launch asks for a session's JWT at once when the host's last status, in
any launch, said connected (the localStorage key `CONNECTED_KEY` in work/shell/lifeos.ts, set
and cleared by each status): the JWT goes out when the socket opens, beside
the status ask, not behind it. A status that then says otherwise closes
what it opened. `useLifeosSession` gives one object while nothing changes.

### Rows kept

`useLifeosQuery` reads in its first render (`useSyncExternalStore` over the
client's watch): a result another reader holds paints at once. Under it, a
last-value cache keyed `host|sector|name|args` (64 entries at most, least
recently read dropped first, in this window's memory only) paints the rows
this window last read while the live answer is on its way, the session's
included; the result is `{status: "ready", value, kept: true}`. It holds
reads only, never a send. It is dropped for a host whose status says
anything but connected or connecting (a sign-out among them), for every
host when Work goes off, for a session gone down (its JWT refused or
unanswered), and for a workspace removed. A sector's session never paints
another sector's rows. A region that shows kept rows reads `aria-busy`
until each is live (`useKeptRegion` and `KeptRegion`: the view frame and
the column's head); the live rows replace the kept ones in the same
elements, with no fade and no chip. Tasks and Agenda read their rows
through it too: `tasks/kept.ts` lays `keptTasks` and `keptAgenda` over
work-kit's shared clients, so `tasks:list`, `projects:list` and
`events:range` paint kept on a visit and a row the live answer no longer
names leaves when it lands (`tasks/kept.dom.test.tsx`); the writes stay
the kit's, on the same Convex client. Tests: `shell/lifeosKept.dom.test.tsx`
(counts of JWT asks and clients, first-commit reads, the drops, a change
made elsewhere showing once the live answer lands) and
`shell/ReturnHost.dom.test.tsx` (a launch's chunk and JWT before the view).

## What Files asks of LifeOS

The Files place reads LifeOS through the host's own session
(`ctx.lifeos.owner()`) and changes it only after its one door
([work-files.md](work-files.md) "LifeOS, From mail and Projects"). These
LifeOS functions were made for it (lifeos main `12929f1`, deployed
2026-11-23):

| Function | What it is |
|---|---|
| `docs:remove`, `sheets:remove` | now a **soft delete**: the row stays with `deletedAt`, and every reader leaves it out (`readDoc`, `readSheet`: the catalog, `docs:list`, `sheets:list`, the project page, the guest view, the MCP tools, People's shared items, collab tokens), so its guest pages stop at once; nothing writes it. A note's document takes its note row with it |
| `docs:restore {id}`, `sheets:restore {id}` | out of the trash, in its project while the project stands (a note's document as its note again), else loose in its sector |
| `catalog:trash {sector}` | the sector's trash, newest delete first, each row as `catalog:list` gives it plus `deletedAt` |
| `catalog:purgeDeleted` | the daily cron: what has been in the trash 30 days goes for good |
| `mail:attachments {sector, since?, paginationOpts}` | the files of the sector's received mail, newest first, less pictures set in the text and mail in the trash or spam: `{ parts: { threadId, messageId, partId, name, contentType, size, sentAt, from, subject }[], isDone, continueCursor }`. A page looks through 50 threads, so a page may be empty and not the end |
| `projectItems:bySource {source}` | which projects a file is linked to: `{ id, projectId, name, title }[]` |
| `projectItems:repoint {from, to, title?}` | every link to `from` names `to`; a link titled by the old name takes `title` |

Until `catalog:trash` answers on a host's LifeOS, Files refuses a LifeOS
delete in the grammar's sentence ("LifeOS cannot put a document back yet.
Delete it in LifeOS."); it asks again every 30 seconds.

## What Mail asks of LifeOS for drafts

An agent's edit and attachments (work-mail.md "An agent edits a draft",
"Attachments") rest on these LifeOS functions (lifeos main, deployed with
this change):

| Function | What it is |
|---|---|
| `update_mail_draft` (MCP, `bot.mail.updateDraft`) | edits a draft in place: `body`, or `edits` (`{replace, with}`, `{after, insert}`), `subject`, `to`, `cc`, `bcc`; never a proposal |
| `draft_mail` (MCP) | refuses a second draft of the same key in one mail thread unless `another: true` |
| `list_mail_drafts` (MCP) | `mine: true` for the drafts of the calling thread's root; each draft with its files, Bcc, round and the passages his typing kept |
| `compose:save {…, base}` | the window's save names the version it last showed; past an agent's edit LifeOS merges by paragraph, his words winning a paragraph both changed |
| `compose:rounds`, `compose:restoreRound` | a draft's rounds (with Bcc, files and the version each made) and his restore |
| `compose:uploadUrl` | where the host puts an attachment's bytes (Convex storage), as the composer's own attach does |
| `compose:agentAttach {id, files, by}`, `compose:agentDetach {id, names, by}` | the host adds or takes off files as the thread (`by` is `agent:<host>:<root>`), as the owner's session, after the thread's fence is checked; 25 MB a mail |
| `compose:settleProposal` | kept so an older Docket still answers; nothing writes a proposal now |
| `read_mail_thread`, `get_message` (MCP) | each file and inline picture as `{name, type, size, inline, ref}` (`att:<thread>:<message>:<part>`), pictures marked in the text, `remote_images` with the kept ones (`pic:…`) |
| `mail:thread {id, html?}` | a message's files with `inline` and `contentId`; `html` adds the body, or its store address |
| `mail:keptPicture {threadId, messageId, hash}` | a web picture his reader already loaded, `{url, contentType, size}`, else null; never asks for a fetch |

The host calls the `compose:*` ones through its own session
(`ctx.lifeos.owner()`): a thread's key never uploads, and the host checks
the draft is in the thread's sector before it writes.

## The code mail of a guest link

A gated guest link's code ([work-guests.md](work-guests.md) "The code") is
made and judged by Docket; LifeOS carries the mail. Three functions in
`convex/guestPublic.ts` (LifeOS main `c9da0d3b`, the read rule below `a659ef69`; deployed 2026-12-17), each
the box's own (`boxOnly`): no bot key and no fenced session reaches them,
and none is on a public route. Main calls them through
`ctx.lifeos.owner()` (`GuestRuntime.mailer`, guests/links.ts).

| Function | Takes | Answers |
|---|---|---|
| `guestPublic:ready` (query) | `{sector}` | `{ready: true}`, or `{ready: false, why: 'account' \| 'outlook'}`: the job has no account that sends a code (Gmail or forwarded Outlook), or its Outlook is not up |
| `guestPublic:sendCode` (mutation) | `{sector, linkId, to, code}` | `{mail}` (the outbox row), `{unavailable: why}` with nothing queued, or `{capped: 'link' \| 'all' \| 'address'}` with nothing sent or counted |
| `guestPublic:mailState` (query) | `{mailId}` | `queued`, `sending`, `sent`, `failed`; `gone` for any row `sendCode` did not make |

The mail goes at once from the job's own account, in fixed words: the
subject "123456 is your code to open a file Landon Hale shared", the body
the code and "It works for ten minutes. Enter it only on the page you
opened yourself. If you did not ask for it, ignore this mail." Its outbox
row is marked `system: 'guest-code'`, so its send fires no routine. LifeOS
holds no links and cannot check a rule: it trusts the box for who is
mailed and bounds how many, 60 mails a link a day, 200 for all links, 5 to
one address across links (`meetCounts` under `guest-codes…` keys of their
own, which Meet reads none of). `to` must be a lower-cased address and
`code` six digits. Meet's own `meetPublic:*` path is untouched.

**No key reads a code mail.** Whoever reads a code and holds the link's
address opens the link as the guest it went to, so the mail is a code to
LifeOS's one rule for what a bot reads (`isCodeMail`, convex/functions.ts,
the rule a sign-in code that came in by mail already follows). It hides
four rows from every bot key, fenced or not: the outbox row, by its
`system` mark; and what his Sent folder brings back for a Gmail account
(the thread, the message, the raw message, the search row), by the mail's
fixed words (`convex/lib/guestCodeMail.ts`, which `sendCode` writes them
from, so the words and their shapes cannot drift apart). A subject under
"Re:" or "Fwd:" is the same subject, so a guest's reply unhides nothing.
Any mail with that subject is hidden from keys, his or not: the rule fails
shut. A forwarded Outlook's sent mail never comes back, so only
the outbox row holds one. His own app and the box read all of it as any
sent mail. The address stays among his mail contacts (`noteContacts`).
LifeOS `test/behaviour/guestPublic.test.ts` "who reads a code mail" asks
each mail read a key has, and reads other mail filed the same way.

## What this does not stop

A Work thread's shell is not fenced (architecture §6.8). On a host, its
user can read the vault's files, and on a headless host the local socket
(`server.json`) answers as the implicit admin, `work.lifeos.jwt` included: a
shell that looks can get the owner's JWT, which can send. The add-on row is
guarded by each pass, not by the store: an approved `addon_add` that
rewrites it holds the key until the next pass (at most half a second after
the change). The account sync sends a static add-on grant to every host
subscribed to accounts, whatever its scope.

## Proofs

`lifeos.test.ts` with `fakeLifeos.ts` (unit; it also answers the
enrollment functions and an `enrolled` session); the setup modules'
`devices/setup/*.test.ts` on the fake and a fake feed. Against the built tree and
real LifeOS, run with bun from the repo root after `electron-vite build`:
`proof/firstStep.ts` (two isolated instances: a second host's add-on call
uses its own vault's key; a linked workspace shares the home's row) and
`proof/live.ts <token file>` (every done-when line, through a local
forwarder it can cut to show `unreachable`). Mint each proof's token with
its milestone's name, retire every key after (`bots:retire`), list them in
the landing note.

## When a read or link fails

When a Work view can read LifeOS directly, it keeps those rows while the computer that handles a press is out of reach. The view holds that press under one muted line naming the computer. It frees the press when the link opens. The Work heading’s Add menu uses the same words and retries the home computer’s link.

## Notes and block documents

LifeOS's `blockDocs` setting is off for his account, and stays off until LifeOS publishes its collab key and the box
holds it as `work.lifeos.jwks` (work-docs.md "LifeOS desktop"). While it is off, a project note is markdown: Docket
draws it read only with "LifeOS keeps this note as text." (`work.docs.note`), and a thread reads it with LifeOS's
`read_doc` and changes it with `update_project_doc`. A thread that needs a document it can write makes one with
`doc_create` (work-docs.md "Making a document"); LifeOS's `add_doc` and `add_comment` take the host's origin since
the fix in outbox/catch.ts.
