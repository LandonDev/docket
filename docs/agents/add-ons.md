# Add-ons: one registry, every harness

docs/box.md "Add-ons and skills: one copy, on the box", "Add-ons: the
add-on host and its tools" and "Add-on grants: signed in on the Mac,
refreshed on the box" are the long account; the plans are
.temp-code/plan-uv2o7r5RN64s.md (data), plan-L1Vrd-CMiZJ7.md (host),
plan-8YMm3ynnFZYs.md (grants) and plan-vJP8mPAPorvc.md (pages).
- **What one is.** An MCP server every harness reaches through the one
  `app` server: a stdio command each host runs, or an http address
  (`AddonSpec`, src/shared/contract-addons.ts). Global (`workspaceId:
  null`) or one workspace's, a workspace row shadowing the global row of
  its name (`visibleRows`); ids `ad_` plus 12, names `ADDON_NAME_RE` (20 at
  most, so `<addon>__<tool>` fits Claude's 64). The rules are pure:
  `addonProblem` (no secret in `command`, `args` or `url`, plain http only
  to this machine, `tokenEnv` only with oauth, a `client` only with an
  http oauth row and never a secret) and `exposedNames` in
  src/shared/addons.ts.
- **Where it lives.** The `addons` table and this host's
  `addon_tool_cache` (src/main/server/addonStore.ts). No column holds a
  secret: `env` and `headers` name the values, which live in the grant.
  Two columns are Work's (docs/agents/work.md): `role` (`'lifeos'` on the
  row TempCode makes for LifeOS) and `for_work` (a global add-on allowed
  in Work threads). They are not part of the row a client lists or the
  sync carries (`workMarks`, `setWorkMarks`), and a row write keeps them:
  the store upserts by id, since a replace would reset them.
  A Work thread sees less than a code thread (addons/scope.ts,
  `configureAddonScope`): the rows of its own Work workspace and, of the
  global rows, only those marked `for_work`; a Work Chat's scope is
  `"~work"`. A thread under a Work thread never reads past it
  ([work-scope.md](work-scope.md)). A [folded copy](work.md#fold-a-second-copy)
  keeps only its managed LifeOS row and global Work add-ons in scope.
  `AddonHost.call` checks the fold before and after the outbox decision,
  so a tool listed before the fold cannot run on its old authority.
  One copy, on the box: `StoreSync` (src/main/server/remote/storeSync.ts,
  beside RulesSync) has the Mac follow the box, seed each shared scope
  once, forward every write and refuse one while the box is out of reach;
  a workspace the box has no copy of stays the Mac's. The wire is
  src/main/server/storeRpc.ts: `addons.list` and `addons.tools` (read),
  `addons.set` and `addons.remove` (admin), the `addons` and
  `addon-status` pushes.
- **The add-on host.** Every downstream MCP client runs in a utility
  process of its own, `out/main/addonHost.js` (src/main/addonHostProcess.ts,
  forked by src/main/addonHostSpawn.ts), never in main or the gateway's
  child. src/main/server/addons/: addonChild.ts (one `Downstream` per
  launch), downstream.ts (the SDK client over stdio or Streamable HTTP
  with the SSE fallback, restarts on 1, 2, 5, 15, 60 s, every grant value
  redacted; a grant that cannot be read leaves the running server as it is
  and is asked for again, and the log says why a server was stopped or
  restarted), addonHost.ts (main's side: respawned, down after three exits
  a minute; `doctor.get` names it). The process guard sweeps an orphaned
  stdio server by its `TEMP_CODE_ADDON` mark.
- **What each harness sees.** Claude: each visible ready tool registered
  live on its `app` server as `mcp__app__<addon>__<tool>`, deferred behind
  tool search (every claude spawn sets `ENABLE_TOOL_SEARCH=true`), its
  schema verbatim (addons/exposure.ts). Codex and Muse: `addon_find` and
  `addon_call` over scripts/app-mcp-bridge.mjs, listed only with
  `TEMP_CODE_ADDONS`, which is fixed at spawn, so a scope gaining its first
  add-on or losing its last reboots their handles at the next turn
  (addons/scopeFlip.ts).
- **How a call shows.** A row names the add-on, never the app: both
  forms above go through `addonCallOf` (src/shared/addonNames.ts), which
  main's `toolDisplay`, codex's `bridgeDisplay` and the Muse translator
  use to set `display.app` to the add-on's name, and the renderer's
  `connectorOf` as a fallback for older rows. The mark comes from
  `brandOf` (lib/addonBrand.ts: simple-icons, or a checked-in PNG under
  assets/mcp/ such as cosmic-admin and lifeos); the name from
  `addonTitle`, shared with the server's working line, with a copy in
  iOS's ActionRow.swift. iOS draws names only, no marks. TempCode reads
  no `serverInfo.icons`: a brand with no BRANDS entry gets the
  puzzle-piece glyph.
- **The app tools and their cards** (addons/tools.ts): `addon_list`,
  `addon_add`, `addon_remove` (deferred on Claude, always on the bridge),
  `addon_find`, `addon_call`. `addon_add` always asks, and only a person
  with an admin key may allow it (`assertMayAnswer`: "forbidden: approving
  an add-on needs a person with an admin key"). Away refuses add-on
  management cards in code and Work alike. Full access leaves them for
  the person. A model cannot approve them.
  `addon_remove` asks only over an add-on a person wrote last, and from a
  Work thread reaches only a row that thread can see; `addon_call`
  follows the permission (auto runs, edits runs a read-only tool, safe
  asks), its card `Use <tool> from <addon>?`. No thread changes or removes
  the row the app made for LifeOS (`role: 'lifeos'`), and the store
  refuses any write that would point it elsewhere.
- **The gate.** Every call from every harness passes `AddonHost.call`,
  which asks the hold's gate first (`setGate`, `AddonGate`): Claude's
  exposed tools and the bridge's `addon_call` both hand it the calling
  thread. A code thread's call runs as before, but in a repo linked to
  a job: there a plain thread's every call is judged as a Work thread's is
  (work-outbox.md "What is held, and what is not"). A Work thread's call runs
  when the owner set that tool to Runs, or, with no rule of his, when its
  server lists it as read-only and not destructive, open-world or not
  (`suggestedRule`); else it is held for his press or refused,
  and nothing reaches the server. A server's hints are kept beside the
  tool cache (`AddonStore.toolHints`) for the card where he sets the rules,
  and decide only a tool he has not ruled on. A call to the app's LifeOS
  row runs with the host's own `origin` in place of any the model gave,
  in the shape the tool lists (`snakeOrigin`, outbox/catch.ts): the
  Work service tools take `{thread_id, host}`, the drafts
  `{app, threadId, host}`.
  [work-outbox.md](work-outbox.md)
- **Grants.** One aliax-core profile of the `addon` service per add-on
  (aliax-core/src/adapters/addon.ts, landed in 80345ae;
  package.json pins the commit in use), `internal`, so no account page lists it. Static when its blob
  has no `oauth` section: typed values reach every host and leave by
  tombstone. An OAuth grant is signed in on the Mac (a host with a
  window), handed to the box by accountSync's two-phase handoff and
  refreshed there; the Mac keeps an access copy. `AddonGrants`
  (addons/addonGrants.ts) reads the vault fresh, refreshes on a downstream
  401, keeps a grant ahead of its end, writes on one host (`writerOf`),
  presents typed values once to the add-on's `initialize`
  (addons/grantProbe.ts) and sweeps a grant whose row is gone. An isolated
  instance on the installed app's vault sweeps nothing (`borrowsVault`: a
  dev or proof instance with `TEMP_CODE_USER_DATA` whose database is not
  the installed app's, on the vault the installed app uses, judged by the
  real path of the vault it opened): its database does not say which
  add-ons exist, and a fresh profile once removed two real grants this way
  (2026-12-06; both came back, one re-made by the installed app, one synced
  from the box). A proof that wants the sweep names a vault of its own
  (`TEMP_CODE_ALIAX_DATA_DIR`). The sign-in
  (addons/oauthFlow.ts, addons/oauthCallback.ts) is PKCE S256 with
  dynamic registration on a fixed loopback port saved before the browser
  opens, or with the preset client the row names (below); every line it
  says is in src/shared/addonGrantWords.ts. RPCs
  (src/shared/contract-addonGrants.ts): `addons.grant.list` (read),
  `setFields`, `clear`, `refresh` (admin), `signIn`, `cancel` (local); the
  `addon-grants` push.
- **A server with no registration (Slack).** Some servers let no app
  register itself, so the person registers one by hand and the row names
  it: `client` on an http oauth spec (`AddonClientSchema`), with the
  client ID, the callback port (default `ADDON_CLIENT_PORT`, 3118), the
  redirect host (`localhost` unless `127.0.0.1` is named) and the scopes.
  These are public; the row never holds a client secret, and the sign-in
  is the public PKCE client alone (client_id in the body). With a preset
  the sign-in skips registration, binds that port (on 127.0.0.1 and ::1
  for `localhost`; a registered client keeps 127.0.0.1), asks for the
  row's scopes over the server's `scopes_supported`, and a changed client
  ID wins over the stored client of the issuer: `grantGaps` asks for a
  sign-in until then. Slack answers every token call with HTTP 200, and a
  refusal as `{"ok":false,"error":"…"}`: the exchange then fails with a
  line naming Slack's error word (`refusedInBody`), an answer with no
  access token is never stored, and aliax-core's `refreshAddon` reads a
  refused refresh as `refused` ("needs a sign-in again").
  Slack's server is `https://mcp.slack.com/mcp`; only internal or
  directory apps may use it. Each Slack workspace is its own app and its
  own add-on. Create the app at api.slack.com/apps → Create New App →
  From a manifest, in that workspace:
  ```yaml
  display_information:
    name: Docket
  oauth_config:
    redirect_urls:
      - http://localhost:3118/callback
    scopes:
      user:
        - search:read.public
        - search:read.private
        - search:read.im
        - search:read.mpim
        - search:read.files
        - search:read.users
        - channels:history
        - groups:history
        - im:history
        - mpim:history
        - channels:read
        - groups:read
        - im:read
        - mpim:read
        - chat:write
        - users:read
        - users:read.email
        - canvases:read
        - canvases:write
    pkce_enabled: true
  settings:
    org_deploy_enabled: false
    socket_mode_enabled: false
    token_rotation_enabled: true
  ```
  `pkce_enabled` makes the app a public client and cannot be undone; it
  is also what lets Slack take a `localhost` redirect. Leave the app
  unlisted from the directory (internal). Then in Settings → Add-ons → Add…:
  Name `slack` (or `slack-<workspace>` for a second one), Connects by
  Address, Address `https://mcp.slack.com/mcp`, Sign-in Sign in, Client
  ID the app's Client ID from Basic Information, Callback port `3118`
  (blank means 3118), Scopes the user scopes above, space-separated,
  Where Every workspace. Then ⋯ → Sign in…. A second Slack workspace
  needs its own app and a callback port of its own, say 3119, in both
  the manifest and the row. With PKCE Slack's refresh tokens end after
  30 days, so a row unused that long asks for a sign-in again. A thread
  can add the same row with `addon_add` (`clientId`, `clientPort`,
  `clientHost`, `scopes`).
- **A thread sets one up.** Five more app tools (addons/tools.ts, the
  words in src/shared/addons.ts) let any thread on any host and provider
  take an add-on from nothing to working. `addon_recipe` gives a known
  server's steps (addons/addonRecipes.ts; `slack` has the app manifest,
  `https://mcp.slack.com/mcp` and the `addon_add` values), kept out of the
  descriptions so the first request stays small. `addon_list` gives each
  row its state, what is missing, the last failure and `next`, the one
  step to take, never a value. `addon_edit` turns a row off or on,
  renames it or moves it between scopes, under `addon_add`'s admin card.
  `addon_sign_in` runs the OAuth sign-in where a browser opens: on the Mac
  at once, from the box as the peer call `addons.signIn`
  (addons/signInPeer.ts, offer `ADDON_SIGN_IN_OFFER`) to the thread's
  bridged Mac, else the default Mac that offers (the rule `mac` follows,
  remote/macChoice.ts), never a PC; the Mac mints and hands the grant
  back as Settings' Sign in… does. It waits up to three minutes
  (`ADDON_SIGN_IN_WAIT_MS`) and answers in words; a second call joins the
  running sign-in (no second tab, no second card), `cancel: true` ends only
  a sign-in this thread started, and it never clicks the consent page.
  `addon_key` raises a card whose Enter key… opens one password field
  (KeyAskDialog.tsx); the window saves the value with
  `addons.grant.setFields` and only then allows, so the value never rides
  the tool's input, its answer, the decision or a log. A toast's Enter
  key… opens the thread instead. The phone shows a plain Allow; with no
  value saved the tool answers that the key is not set yet.
  Sign in, key and edit need an admin's press under every access mode.
  A Work thread reaches only rows its job can see. The Codex and Muse
  bridge lists the same five under the same rules. The owner can say:
  "Set up the Slack MCP: read addon_recipe slack, add it, and sign me in."
- **The page.** Settings → Add-ons (src/renderer/src/surfaces/settings/addons/,
  docs/LAYOUT.md "Settings → Add-ons and Skills"); Sign in… is desktop only.
- **Seams.** `TEMP_CODE_ADDON_TRACE=1` (a line per connect, list and exit),
  `TEMP_CODE_ADDON_GRANTS=<file>` (grant values from a file, honoured only
  with TEMP_CODE_USER_DATA), `TEMP_CODE_OAUTH_BROWSER=follow` (a sign-in
  that follows the authorize redirect with no browser).
- **Proofs.** `bun run script:e2e-addons` (two paired headless instances
  and fake MCP servers, scripts/lib/fakeMcpServer.ts, then one real
  claude-haiku-5-5 thread on this user's HOME) and `bun run
  script:e2e-addon-grants` (the same pair and scripts/lib/fakeOAuthServer.ts).
  Both proofs answer Full access cards as the isolated copy's owner.
  scripts/lib/fakeAddonApproval.ts checks the thread, tool and server
  before it approves an add or sign-in.
  The fake's `slack` mode (no registration, 200 `ok:false` refusals) and
  `clients` (clients registered by hand) back
  src/main/server/addons/presetClient.test.ts.
  The fake logs a refresh grant before it answers it, so step 4 of the
  grants proof follows the token the box's vault takes after that line,
  never the one it holds at the line, and fails when both hosts take
  over 15 s to answer it, printing the time (scripts/lib/grantRotation.ts).
  Read at the line, the old token made a run wait out a prefix no host
  would answer again: a few runs in a hundred on a quiet box, more on a
  loaded one, since the box writes 5 to 60 ms after the line.
  Both are publish rows with `--gate`, which skips the real-Claude leg;
  docs/release-gate.md "The store and computer proofs" has their times and
  the codex first-turn medians with and without add-ons.
  Their process scans use scripts/lib/procScan.ts: macOS allows 64 MiB
  of output and scan failures never log captured process environments.

## Workspace servers

One toolset: every thread of a workspace can use the same servers, with
no grant press. In One Docket open Pages → Project settings → Servers.
The list holds his global add-ons and his own servers (the ones his
agent apps' config names on the job's home: `mcpServers` of
`.claude.json`, `[mcp_servers.*]` of `~/.codex/config.toml`). Each has a
switch for this workspace, on unless he turned it off. Open an add-on to
see or change its tools. The owner can also review suggestions from the
last 60 days. Save rules changes the tools on this home for every
workspace that uses the server. A disabled add-on must first be enabled in
Add-ons. LifeOS uses the workspace’s managed sector key and has no switch
here; his own LifeOS server (by name, address or key) is never handed to a
job's thread.

**His own servers** (src/main/server/openServers.ts). A thread inside
the fence still reads none of his config. Docket hands its CLI the entries
whole: Claude Code in `options.mcpServers` under `strictMcpConfig`, where
the fence's hook names them beside the app's servers; Codex in the
thread's own `mcp_servers`, from a Work home that still holds none, where
the driver stops a thread whose app-server names any server it was not
handed. An entry holds his keys: it goes to the thread's CLI and to no
row, log, window or model (Claude Code takes it on its command line, as a
code thread's CLI reads the same file). The page reads names alone. A call
through one of his servers runs under the thread's access, as in any
thread of his; an add-on's call keeps the rule he set
([the approval path](work-outbox.md#add-on-tools-the-rule-he-sets)), and a
tool with no rule keeps its class there (reads run, the rest are held).
A stdio server follows his per-computer rule (Settings → Threads,
`threads.userServers`): it starts when the rule names the job, the
thread's repo or a repo linked to the job. A server that wants a sign-in
says so in its row ("Needs sign-in", from the CLI's own last word, kept per
app: "Needs sign-in in Codex" when Claude Code is signed in) and to the
thread that loads it. One whose sign-in Claude Code found refused three
times in a row no longer holds a Claude thread's first request: it is left
out of the options and handed over once the first turn has begun
([provider-traffic.md](provider-traffic.md), "A refused sign-in"), and its
row says "Needs sign-in" after a restart too. Claude Code's Work root links his credentials
file, so a sign-in the CLI keeps there carries into a job's thread.
Codex's Work home drops its credentials file at every start, so a server
he signed in to through Codex asks again in a job's Codex thread; one that
carries its key in its entry does not. That ask is kept apart from his own
Codex's and the row then reads "Signed out in Codex threads here", never
"Needs sign-in": signing in again would not reach that home. His tokens
are not copied there: a copy that refreshes would sign his own Codex out.

No thread gets them that he narrowed or that reads for someone else: a
thread a pillar narrows (a mail chat, `harnessDeniedOf`), a reviewer, the
sister, a fenced model-test attempt, a Work Chat (it has no workspace) and
a thread whose job this computer cannot name. A code thread a job's thread
started is named by its mark (work/scope.ts `markedJob`): this computer's
own job while the link to its repo stands; its stand-in of the job; or,
for a mark of another computer (a start across a link), the job this
computer's copy of the link names, by its stand-in here or by the link
alone (`FarJob`). For a job that lives elsewhere the thread's start asks
the home whether the repo is still linked and for its settings
(work/home/calls.ts `withMarkedJob`, home/standIn.ts `linkRead`), and an
add-on call asks again; no answer, or no such link, reads as fenced. Only
a mark this computer holds no copy of the link for names no job; a call to
one of his servers then says so. A repo may be linked to several jobs: the
thread's add-on scope carries its own job (addons/scope.ts `LINKED_JOB`),
so its list, the home asked and a tool's rule are that job's and never
another's.

**Muse Code and Antigravity threads** have his own servers too
(drivers/harness/ownServers.ts): a job's thread the list above, and a
plain thread what his Claude Code and Codex would load there, his
per-computer rule included. Neither program reads a config of his that
names them, so a server only one of the two apps names loads here all the
same; where both name one, Claude Code's entry is used. The program is
given no entry of his. Each server gets an address on the app's own
endpoint (appMcpHttp.ts `registerMcpServer`) under a token of its own that
ends with the thread, and Docket passes each message on: to the address
with his headers (never past a redirect), or to a local program it starts
in the thread's folder with the first message and ends with the thread.
agy writes a session's servers, headers and all, into its conversation
file, which every thread of that Google account can read; this way it
holds a token that is dead once the thread ends, and never a key of his.
Left out, with the rest of the list standing: an `sse` server, one whose
headers a program makes (`headersHelper`), one with a tool list in Codex's
file (`enabled_tools`, `disabled_tools`), an entry that names a variable
that is not set, and for a plain Muse thread a name his Muse settings or
the folder's `.mcp.json` has already (Muse refuses a session that names one
twice; if it refuses all the same, the thread starts without his servers).

A server that wants a browser sign-in is sent the one Docket holds
(addons/ownSignIn.ts): the grant of the add-on he signed in to in Settings →
Add-ons at the same address, read from this computer's vault for each
message. It goes to that address alone, never past a redirect, and never over
a key his own entry has. A sign-in Claude Code, Codex, Muse or agy keeps for
itself is never read. The add-on must be one the thread may use: one he
switched off, or another workspace's, lends nothing. Where several add-ons
have the address (two Slack workspaces), the one that bears the server's name
counts, else none. After a 401 Docket refreshes the grant once
(`AddonGrants.refresh`, so a copy asks the computer that keeps it) and sends
the message again. With no sign-in to send, the server lists one tool,
`sign_in_needed`, whose description is the line: which server waits and where
he signs in. The thread's program starts again at the turn after he has
(`signInCame`, asked in `rebootIfStale`). His switches and his hold stand as for
any server of his; on a call that goes out on an add-on's sign-in his rules for
that add-on's tools stand too (`AddonHost.ownVerdict`): in a job's thread Off
refuses, Held asks him, and with no rule a send asks him and any other call runs.
A job kept on another computer answers with its own rules, each marked
where it is only suggested (`unset`). That home's list also carries a digest
with no token in it (`copy`): his other computer holds the access copy alone,
or a sign-in he made there (a computer set up from another keeps its own), and
by the whole digest no signed-in add-on was ever its threads'.

Three switches are his alone, each by `work.addons.set` on the job's home
(admin, `mustBePerson`, never a thread): a server off for this workspace
(`serversOff` in the workspace's Work settings: `own:<name>`, or an
add-on's id); **Hold sends from your MCP servers** (`holdOwnSends`, off by
default: a call named as a send through one of his servers waits for his
press in a Claude, Muse Code or Antigravity thread, Away denies it, and a
Codex thread is handed none of his servers while it is on. The hook, or
for Muse and Antigravity the relay, asks the job at each call, its home
from a stand-in, so the switch takes hold with no restart; a home that
does not answer holds. A server only Codex's file names is in no Muse or
Antigravity thread started under the hold. Where the program itself asks
before a call (agy always, Muse under Supervised and Auto-accept edits) his
press is asked there, once, with no limit on the wait; a Muse thread at
Full access waits in the call itself, which Muse gives up after five
minutes: the card goes and nothing was sent); and **Fence this workspace’s
threads** (`fenceServers`, off by default and on from the start in Purdue,
`fencesServers`: its threads load only the add-ons he granted it, as every
workspace did before; in Purdue his press here alone, asked once and there alone, opens his
servers, the global add-ons and the settings folder,
[work-scope.md](work-scope.md)). A change restarts
the home's live threads of the workspace at their next turn. On every
computer the fence's hook also asks the job at each call of one of his
servers (`ownServerGone`, the home's answer kept 15 s), so a server he
switched off, or a fence he turned on, refuses at once in a Claude, Muse
Code or Antigravity thread that still mounts it. A thread whose job lives on another computer is also
asked at each turn's start whether what decided its servers has changed at
the home (`ownServersStale`: the fence, his own servers switched off, and
for Codex his hold; asked inside `rebootIfStale`, so by his message, a
report, a turn pass and a resume alike); a stale CLI is put down before
the turn and starts again on what stands, so a Codex thread there, which
has no hook, takes his switch at its next turn. For a started thread the
same checks ask the home whether its repo is still linked, and read closed
once it is not: a call of his server is refused and the next turn restarts
the CLI once, on the fence its start then records. A stand-in reads these from the job's home at
each start; a home that does not answer reads as fenced.

An add-on a job owns (a row a thread of the job added with `addon_add`, or
he added for that workspace) reaches every thread that carries the job:
its own threads, its project threads and the code threads it started
(addons/scope.ts, the linked scope), under the job's tool rules, and it
shadows a global row of its name there as in the job's own threads. It
goes when the link does. It loads on the job's home alone: a workspace's
row is that computer's, so a thread of the job on another computer (a
stand-in, a far start) has none of it, and a job folded on a computer
keeps its retired rows out of every thread there. To have a server on
every computer, add it for every workspace. A plain thread in a repo linked
to the job has it too, beside its own add-ons (`addonScopeOf`), and there
its calls are held by the job's rules, for his press alone; one whose name
the thread already has comes under its job's name (`tracker-cosmic`). It
does not reach a thread that carries no job.

A global add-on he marked for every job (`addons.for_work`) has the same
switch: off for one workspace stands over the mark, fenced or not. The
mark does not sync, so the home tells a stand-in, beside its list, which
add-ons he switched off for the workspace (`offFor`); one named there is
off on the stand-in whatever its own mark says. The stand-in asks again
before a call of such a row, and a home that does not answer leaves the
last list standing: silence turns nothing back on. The list is kept in
this computer's settings (`work.servers.toldOff`, ids alone), so a restart
while the home is silent does not turn one back on either.

The page calls them "Your MCP servers", as Settings does. It says under
the list that they load with the thread's access ("but not in Codex" while
his hold is on), that Muse Code and Antigravity take sign-ins from Settings →
Add-ons, and that they can't use some servers. A row names every program that
waits for his sign-in ("Needs sign-in in Codex, Muse Code and Antigravity"),
for those two from the server's last word to a thread (`relayWaits`), until
he has signed in. The workspace's two switches are the sheet's own
switch row (JobSwitches.tsx `Row`, settings map `job.holdOwnSends` and
`job.fenceServers`), each with a line for what holds now. A stdio server
his per-computer rule keeps from the workspace reads "Not set to start
where this workspace lives", and one whose program that computer lacks "Not
installed where this workspace lives". Both speak of the home alone: the
switch beside them stands for the workspace's threads on every computer, and
one of his Macs may start the server. The list is the job's home's,
whichever computer he looks from. A server only one app's config
names loads in no thread of the other, and its row says so ("Not in Claude
Code threads"), but in a fenced workspace. While his hold is on, one Codex's
file alone names reads "In no thread while sends are held", and no row
speaks of Codex, not even of a server that failed there: the line under the list has.

The Outbox handles `work.addons.list`, `work.addons.grant`,
`work.addons.revoke`, `work.addons.set` and `work.addons.propose` on the
job’s home. All five require admin and `mustBePerson`. An add-on's switch
writes two records: the off mark, which decides while the workspace is not
fenced (and always, for one he marked for every job), and the grant, which
decides while it is. For a grant the host checks
the sector, workspace ID, server spec and credential binding. Changing a
saved key or rotating an OAuth token voids the grant. The host rejects a
LifeOS token even through a named proxy when it recognizes the token
or finds it among the known LifeOS keys. A switch never changes `addons.for_work`.
A server owned by the workspace shows its scope in place of a switch. A workspace row still shadows
a global namesake. Remove the name clash before granting the global row.

Stand-ins use the authenticated job-home route. A stand-in needs the
same synced server and its own working connection. It reads tool names,
digests and rules from home at launch and again at dispatch. A missing
home, changed definition or lost grant stops the call. The add-on’s
credentials stay on the host that executes the call. See
[the approval path](work-outbox.md#add-on-tools-the-rule-he-sets).
