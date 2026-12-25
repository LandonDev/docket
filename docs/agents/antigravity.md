# Antigravity (Gemini through Google's `agy`)

Provider `antigravity`, shown as "Antigravity"; its models keep their Gemini
names. Docket runs Google's own Antigravity CLI unmodified, as `agy acp`, one
child per thread, and speaks ACP (JSON-RPC over stdin and stdout) to it. `agy`
does everything that touches Google: sign-in, tokens, the model list, quota and
the model calls. The research behind it, with sources, is
`.temp-code/reports/UIdcmI7vJBAi.md` (thread UIdcmI7vJBAi).

## The five rules

They come from Antigravity's terms (since 2026-12-01 they allow wrapping the
unmodified harness over ACP, and ban using its tokens in other software). No
slice may trade them away.

1. Docket and Aliax never read, hold, copy, sync, log or send a Google OAuth
   token. Docket never opens `agy`'s token file. No gateway lane, and no
   secret in the vault for this service, ever.
2. Our code never calls `cloudcode-pa` or any Google endpoint. Only the
   unmodified `agy` talks to Google.
3. Honest identity: ACP `clientInfo` is `docket`. Docket never poses as
   another editor.
4. No thread signs in to a Google account, and no test touches the real
   `~/.aliax` vault; each slice is proven with tests and fixtures.
5. The provider shows nowhere until `agy` is installed and an account is
   signed in on that host. Every green landing reaches his Mac app, so a
   half-built provider must stay out of sight.

## Hidden until offered (rule 5)

One predicate decides: `antigravityOffered({ installed, signedIn })` in
src/shared/antigravity.ts, true only when both are. The host holds its own two
facts with `setAntigravityHost({ installed })` (fed by G2's binary lookup) and
`setAntigravityHost({ signedIn })` (fed by G5's sign-in), and asks
`antigravityOfferedHere()`. Both start false.

- `runnableHere('antigravity')` (src/shared/catalog.ts) is false until
  offered, so `visibleCatalog()`, `visibleModels()`, `modelInfo()` and the
  `catalog.get` a window reads leave it out.
- `offeredProviders()` (catalog.ts) is every provider but Antigravity until
  offered. The `spawn_agent` and `app_start_thread` provider enums
  (orchestration.ts, apptools.ts) read it each time the tools are built, and
  the bridge gets the same list in `TEMP_CODE_PROVIDERS` (`bridgeMcpConfig`,
  scripts/app-mcp-bridge.mjs). app-bridge.test.ts holds the two in step.
- The renderer follows the host's catalog: `harnessOffered` and
  `offeredHarnesses` (lib/models.ts) list Antigravity only while its host lists
  models for it. The model picker, Settings → Model picker, a computer's agent
  apps, the provider select and second-opinion targets all go through them.
- `HarnessIcon` draws its mark (assets/providers/antigravity.svg, from
  lobe-icons by way of T3 Code, MIT) wherever a provider's mark shows.
- `BUILT_IN_DRIVERS.antigravity` is `antigravityDriver` (drivers/antigravity.ts,
  "The driver" below). A thread reaches it only on a host that offers the provider.
- The CATALOG row has no models of its own: the probe fills them ("Models"
  below). It is in `PROBED_PROVIDERS`.

## Models

`agy` alone lists them, over ACP (drivers/harness/antigravityCatalog.ts).

- **The probe** opens a throwaway session in each signed-in profile
  (`startAgyEngine`, cwd `<profile>/catalog-probe`, no MCP server) and reads
  `configOptions`: the `model` option's choices and the thinking level's.
  agy reports the levels of the current model alone, so `readModels` reads its
  pick's levels as they stand, chooses each other model once, then its pick
  again so the profile keeps it.
- **Rows** (`agyModels`): agy's id and name, its levels on the shared ladder
  lowest first, the default model agy's current one. `defaultReasoning` is
  Docket's `medium` (`AGY_DEFAULT_LEVEL`) where the model offers it, else the
  level agy chose; his pick still wins. A Gemini 4 row carries its window,
  1,048,576 (`GEMINI_4_WINDOW`), so the meter and the model mark's "1M" show
  before the first reply; every live `usage_update` said that size, and a turn's
  own reading still wins on the meter. Other rows wait for a turn's reading.
- **Why medium.** agy picks `high` for every Gemini 4 model, and every agy thread
  on the box ran at high or xhigh. On 2026-12-10, Gemini 4 Neon, the same prompt
  twice per level (`acp-capture.ts --prompt --level <level> --text …`: one shell
  command, then a short reasoning task on its output; step one is the prompt to
  the shell call, step two the call's end to the turn's end):

  | level | step one | step two | thought tokens | answer |
  |---|---|---|---|---|
  | low | 10.2 s, 3.0 s | 10.2 s, 12.6 s | 1,387, 1,289 | right |
  | medium | 3.4 s, 2.8 s | 14.3 s, 16.4 s | 2,235, 2,489 | right |
  | high | 8.7 s, 3.7 s | 27.7 s, 19.4 s | 4,089, 3,005 | right |

  With only `echo capture` to run, every level thought about 55 tokens and took
  6–11 s a turn. Whether medium keeps harder work as good as high is unjudged.
- **Another lab's models.** Claude and GPT models agy offers through Google
  (`isForeignModel`) stay out of every row while `AGY_FOREIGN_MODELS_SHOWN` is
  false. Whether Docket runs them on his Google account is Landon's call; the
  probe still names them (`antigravityForeignModels`). Live, agy 1.5.26 offers
  Claude Opus 5.5 and Claude Sonnet 5.5 (low to high, medium by default) and no
  GPT model.
- **Unapproved until he says.** A model the probe brings that his rules never
  decided starts off for subagents (`defaultApproval` is false for
  `antigravity`); he turns each on in Settings, and a row he set keeps its answer.
- **No fallback table.** A host with no signed-in profile lists no models, so the
  provider stays hidden (rule 5). Gemini 4 Carbon, Gemini 4 Argon and Gemini 3.8
  Flash appear only when agy lists them.
- **When.** `PROBES.antigravity` runs with the other probes (boot and
  `catalog.get {refresh}`), and `probeCatalogOf('antigravity')` once after a
  sign-in; never on a timer. Several profiles: the union by id, the first
  profile's order and default first; `antigravityCatalogOf(slot)` keeps each
  account's own list. A signed-out profile drops out; any
  other failure keeps the rows the host had.

## Accounts

aliax-core holds the service `antigravity` (pinned at 661030a, its
`src/adapters/antigravity.ts`). It is runtime owned: agy keeps its Google
sign-in in its own profile folder on the host that signed in, and the vault
keeps only rows that name and place each account.

- **A row** (`vault.StoredProfile` under service `antigravity`):
  `name` `<slot>@<host>` (`antigravityRowName`), `accountId` the slot (the id
  Docket gave the account's profile folder), `nickname` the label he reads,
  `email` only when agy reports one (1.5.26 reports none, "Live proof", so the
  label reads alone), `host` the `env_…` id of the host it is signed in
  on, `color`, `tier`, and `quota` (`{at, windows}`, the last read agy gave).
  There is no secret file, ever.
- **His name and colour.** A new account takes a palette colour no other Google
  account on the host wears while one is free (`randomAccountColor`), and the
  view (`AntigravityAccountView.color`) carries it. `antigravity.account.set
  {slot, label?, color?}` (admin) renames or recolours one of the host's rows
  (`AntigravitySignIn.edit`): the label follows the sign-in's rules (not empty,
  under 60 characters, unlike every other name on the host, its own aside), the
  colour must be one of `ACCOUNT_COLORS`; a refusal throws his words and leaves
  the row. Accounts draws each row's dot in its colour (the palette's first on a
  row saved before colours) and its menu's Edit… opens the providers'
  EditAccountDialog, saved on the row's computer (`save`, aliax/pages.tsx).
- **One row per account per host.** `saveAntigravityAccount({slot, label,
  email?, tier?, color?})` writes this host's row (it refuses when the host
  has no environment id); `antigravityAccounts(host)` lists one host's rows.
  Routing picks only rows whose `host` is the thread's host.
- **Quota** comes only from `agy usage --json` run on the row's host
  ("Quota" below). `recordAntigravityQuota(name, windows)` keeps it, and
  refuses a row of another host. `accounts.usage`/`usageOf` return the stored
  read and never poll; the adapter's own `usage` reads nothing.
- **Refusals**, each a `NoSecretError` (`vault.holdsNoSecret` names the
  services): `vault.saveSecret`; the adapter's `capture`, `activate` and
  `identify`; `accounts.saveCaptured` (and `capture`/`activate` answer
  `{ok: false}`); `sync.exportAccount`. `vault.readSecret` returns null even
  for a planted file, `sync.applyTransfer` answers `{reason: 'no-secret'}`,
  `claimHandoff` false and `confirmHandoff` does nothing. The adapter is
  `internal`, so `listServices` and the Aliax pages never offer Add account
  for it: sign-in is Docket's flow (G5), run by agy itself.
- **Between hosts** only metadata crosses: `sync.antigravityNotices()` lists
  this host's rows (name, accountId, host, nickname, email, colour, tier,
  quota, createdAt), and `applyAntigravityNotices(from, notices)` copies
  those fields one by one into rows of host `from`, drops a notice that
  names another host, and replaces only `from`'s rows. A computer gets no
  Google grant from another: it signs in for itself or goes without. Docket's
  account sync (`remote/accountSync.ts` `SERVICES`) and the giver's lists
  (`devices/given.ts`, `devices/giverDevices.ts`) leave `antigravity` out.
  No sync leg carries the notices: a thread uses only the accounts of its own
  host, and each host's window reads that host's snapshot.
- **Limit text** (`limits/text.ts`, provider `antigravity`): a 5-hour window
  (`'5h'`), a weekly window (`'weekly'`), a model group's bucket
  (`{model: '<group>'}` from "limit reached for Gemini Pro"), and capacity
  or 503 as transient.

## Sign-in and sign-out

agy signs in to Google; Docket only carries its link out and the pasted code back
in. src/main/server/antigravitySignIn.ts (`AntigravitySignIn`, made at boot as
`agySignIn`) holds the logins; src/shared/antigravitySignIn.ts holds the pure parts.

- **Start** (`antigravity.signIn.start {slot?}`): runs `agy acp --gemini-dir
  <profile> --login` in the account's folder, with `agyEnv`, the fake
  `SSH_CONNECTION` every thread's child carries (`noBrowser`) on every platform,
  and no `DISPLAY` or `WAYLAND_DISPLAY`, so agy prints its link instead of opening
  a browser. A PC has no display to drop: before, only a Mac set
  `SSH_CONNECTION`, and Windows' agy could open a browser on the PC. A new account gets a slot
  `g-<12 hex>`; `slot` signs one of this host's accounts in again. agy prints
  "Open this link in a browser to log in with Google:", the link, then "Then
  paste the authorization code, or the full URL of the page you land on, and
  press Enter:". `parseAgyLoginLink` takes the link only when its origin is
  accounts.google.com, its path `/o/oauth2/auth` or `/o/oauth2/v2/auth`, with
  `response_type=code` and one `state`. The answer is `{loginId, url}`, or `{loginId,
  url: null, account}` when agy ends signed in before it asks. No link in 30 s,
  or agy gone, throws agy's own words (`agyLoginRefusal`).
- **Code** (`antigravity.signIn.code {loginId, code, label?}`): `agyCodeLine`
  takes one trimmed line under 2,048 characters; it is written to that login's
  stdin and nowhere else, never logged or kept. A new account's `label` must be
  non-empty, under 60 characters, and unlike every other name on the host
  regardless of case: it must read alone, since an email is not promised. When
  agy exits 0 the Aliax row is written (`saveAntigravityAccount`, the label and
  `agyLoginEmail`'s email). A refusal is `{ok: false, error, field, ended}`:
  `field` names the field it belongs under, and `ended` means agy's login is
  over (a refused code ends it), so only a new link signs in.
- **Cancel** (`antigravity.signIn.cancel`): kills agy; a new account's folder
  goes with it, so a cancel leaves no half-made account. A login also ends
  after ten minutes, when a new one starts for the same slot, and at shutdown.
- **Signed in or not**, per account and host, without opening agy's files: a
  short `agy acp` run in the folder sends `initialize` then `session/new`;
  -32000 "Authentication required" (or a "no browser" refusal) is false, an
  answer is true, anything else is null. Kept 10 minutes per slot, read again at
  boot (`refresh`). G1's `setAntigravityHost({signedIn})` is true when any row
  is not known to be signed out: a null counts as signed in, so an agy slow to
  answer never hides an account that works. `markSignedOut(slot)` also takes a
  thread that met "Authentication required" ("Holding and switching").
- **Sign out** (`antigravity.signOut {slot}`): ACP `logout` to agy in the
  folder, then the folder (`removeProfile`), then the Aliax row. A folder whose
  agy cannot answer is removed all the same.
- **Who may:** `antigravity.accounts` (`{installed, accounts}`) is `read`; the
  other four are `admin` and refused to a device key (lib/linkMayCore's
  `admin` need). Each is a host request, so a window signs in on the computer
  it names and the code goes back to that computer's agy alone.

**On screen.** Accounts shows an Antigravity section (aliax/views/GoogleSection.tsx)
on every linked computer where agy is installed (`useGoogleAccounts`,
aliax/lib/googleAccounts.ts), drawn with the page's own rows. A signed-in row
draws its usage with the providers' `UsageBars`, in the page's columns
(`PageBars`, `childReports` on AccountsView): the report whose profile name is the
row's, from that computer's accounts snapshot (`googleReport`), 5h then Weekly;
bones until one comes, no meters while signed out. Add account (one
choice per computer when there are several) and a signed-out row's Sign in open
GoogleSignInDialog.tsx: Open sign-in page and Copy link, the Code field, and a
Name field for a new account, prefilled "Google", "Google 2", …
(`nextGoogleLabel`). A refused code turns the confirm into Get a new link.
Closing or unmounting the dialog cancels its login. Sign out… sits in the row's
menu behind a confirm. A thread that failed signed out (`oauth_expired` on
`antigravity`) offers Sign in on its failure card when this window's key may sign
in on that host (failureActions.ts `signInHere`); the dialog comes in the lazy
chunk `antigravity-sign-in` and signs in again the slot the failure's account
names. It never offers Route automatically: a Google account moves only by
his pick ("Holding and switching"). Where this window's key may not sign in
there, the card keeps Retry and says where to sign in
(`GOOGLE_SIGN_IN_ELSEWHERE_NOTE`: "Sign in again on Accounts, in a window that
manages this thread's computer.").

**Starting a sign-in from code (G8).** From a window:
`hostRequest(envId, 'antigravity.signIn.start', {slot?})`, open `url`, then
`hostRequest(envId, 'antigravity.signIn.code', {loginId, code, label})`; cancel
with `'antigravity.signIn.cancel'`. In the host, call `agySignIn.start` and
`agySignIn.code` directly. `agyLoginEmail(output)` in
src/shared/antigravitySignIn.ts returns nothing: agy 1.5.26 reports no email
anywhere ("Live proof").

**Proven on the box, signed out** (agy 1.5.26, scratch userData): the link
parsed, a cancel exited clean with the folder gone, a wrong code was refused by
agy in about 250 ms and came back as "Google refused that code. Get a new link and
try again." (`field: 'code', ended: true`), the signed-out check read false, and sign-out removed the row
and the folder. Tests: src/shared/antigravitySignIn.test.ts (parser, code line,
refusals), src/main/server/antigravitySignIn.test.ts (a fake agy: link, code to
stdin, cancel, timeouts, labels, the check and its cache, sign-out order, the
G1 fact), GoogleSignInDialog.dom.test.tsx, GoogleSection.dom.test.tsx,
failureActions.test.ts; `ui:preview` fixtures for both views.

**Proven signed in** (2026-12-09): Landon signed in on the box through this flow;
agy took his code, `antigravity.signIn.code` answered ok and the row read signed
in, and `session/new` then answered with `configOptions`.

**Proven signed out on three platforms** (Gemini D, 2026-12-10), agy run as
`start` runs it (the profile env, fake `SSH_CONNECTION`, no display), stdin
closed, never signed in: on the box (1.5.26) and on the Mac (1.5.26, from
`~/.local/bin`) agy printed the link, opened no browser and ended "login
cancelled: no authorization code was entered" (exit 1); the Mac's login
Keychain held the same 188 items before and after. In the Windows rig (1.5.28,
installed with Google's PowerShell command as tcuser, run on the logged-on
desktop) the same: the link, no browser, a clean cancel. The control run there,
without `SSH_CONNECTION`, printed the link and opened Edge on the PC: the fault
this fixes. Each run left only `conversation_summaries.db` and a login log in
the profile, no token file. **Not yet proven**: `logout` forgetting a real
sign-in.

## The phone (G6)

The phone shows Antigravity only where its host does: its model pickers list
a provider only while the host's catalog has models for it, and Antigravity
comes last in the order (`providerOrder` in ComposerStyles.swift and
ProjectSettings.swift). Its mark is the desktop's (`ProviderGlyph`,
Thread/FleetStyles.swift: the outline of assets/providers/antigravity.svg's
mask, filled in the text's colour as the other marks are), read "Antigravity". The accounts snapshot's `providers` is a record keyed by provider id
(src/shared/wireSchemas.ts), so the phone reads `providers.antigravity` with no
type of its own, and `AccountProfile.host` names a login's host. The account
chip and menu (`PickedProvider`, Client/Accounts.swift) list only the logins
whose `host` is the thread's host. The host's pins (`AccountPinsSchema`,
contract-m3a.ts) name `antigravity`, so the menu pins a project or workspace
(`pinnable`).

**His pick (Gemini E).** `PickedProvider.held` (`holds(.antigravity)`, the
phone's `isHeldProvider`) marks a thread that keeps its account. Under This
thread and no pin (`AccountMenuModel.picksAccount`) its rows are presses:
`rerouteAccount(sessionId, account:)` sends `session.reroute {account}`, the
check moves at once, and the line says "Moves to <name> at its next start";
a refusal brings the check back with the host's reason. Under a pin the rows
only read. Route automatically shows only where the host routes by itself
(`offersRoute`), so never on an Antigravity thread.

**Failure cards.** `FailureActions.actions(…, held: true)` takes the desktop's
`googleIds`: at a cap, Pick another account while `roomElsewhere` is true,
else Continue on another model; `account_unknown` offers the pick too. The
card (Thread/FailureCard.swift) lists the host's other Google accounts
(`FailureActions.accountChoices`, none under a pin) in a menu; the pick
reroutes with the account, says "Now on <name>" and continues the thread.
Signed out (`oauth_expired`), the phone cannot sign in (the sign-in calls are
`admin`), so the cause line goes on "Sign in again on <host> from the desktop,
then retry." (`FailureActions.note`) over Retry. The phone gets a row's name,
nickname, host, colour and usage windows, never a token, and it signs in to
nothing. For the menu to show logins, the host must fill
`providers.antigravity` with its rows and their `host` (G9 does).

Tests: AccountsTests.swift (`DirectProviderTests`), NoticesTests.swift
(`FailureActionsTests`).

A pin bump of aliax-core changes the code-only base: his Mac takes it only
with a signed release.

## Finding agy, and the version gate

`resolveAgyBinary` (src/main/server/drivers/binaries.ts) looks in order at:

1. the path his setting names (settings key `antigravity.binaryPath`, read through
   `configureAgyPath`, wired in src/main/server/index.ts). Its row is "Path to agy"
   under Agent apps on each computer's page (`here.agyPath`, `pc.agyPath`;
   AgentApps.tsx `AgyPathRow`): `antigravity.path` (read) answers
   `AntigravityPathState` (`agyPathState`: the setting, the agy in use, else why
   none passed), `antigravity.path.set {path}` (admin; null or empty clears it)
   stores it, looks for agy again and sets the `installed` fact. It names a program the
   host runs, so from another computer only a caller who may answer an ask here sets it
   (shared/manage.ts `PROGRAM_ROWS`): never one of his own computers on the giver;
2. `~/.local/bin/agy`, where Google's installer puts it (`%LOCALAPPDATA%\agy\bin\agy.exe`
   on Windows);
3. `agy` on the login shell's PATH.

Each candidate runs `--version` and `acp --help` with
`AGY_CLI_DISABLE_AUTO_UPDATE=true` (`AGY_NO_UPDATE`). It passes when the version is
`>=1.5.22 <2` (`AGY_MIN_VERSION`, `AGY_BELOW_MAJOR`, read from agy's row in
src/shared/agentApps.ts) and `acp --help` lists
`--gemini-dir` and `--app-data-dir`. A candidate that fails gives way to the next.
When none passes, agy counts as not installed, and the reason is the first
candidate's in plain words (`agyGateRefusal`: "agy 1.4.5 is too old: Docket needs
1.5.22 or newer"). A failed lookup is not cached, so an install is seen at the next ask.

The Doctor's row (`checkProvider('antigravity')`, `agyDoctorRow`) is that lookup:
the path and version, or the refusal as its error. Each Doctor run, the first at
boot, also sets the host's `installed` fact (`setAntigravityHost`). A computer's
agent apps list Antigravity as an app only once it is offered. Where the Doctor
finds no agy, Antigravity joins "N more you can install", with Google's own
command (antigravity.google/docs/getting-started): `curl -fsSL
https://antigravity.google/cli/install.sh | bash`, and on a Windows computer
`irm https://antigravity.google/cli/install.ps1 | iex` (`harnessInstallCommand`
by the host's platform). That sheet row is all: no picker, model or thread
offers it until agy is installed and signed in. Found but signed out, it is in
neither list; its sign-in is on Accounts.

Every child carries the switch, not only agy's (`harnessEnv()` adds
`updatersOffEnv()`). The Doctor row's `update` reads the newest agy from its
updater's manifest
(`antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/<os>_<arch>.json`,
the URL install.sh uses; 1.5.28 on 2026-12-10) and, for the binary in agy's
own place, offers `agy update` with `AGY_CLI_DISABLE_AUTO_UPDATE` lifted for
that one run. A newest of 2 or more, or one that could not be read, is not
offered (provider-traffic.md "Agent apps: versions and updates"). The box's
pinned agy is still moved by `scripts/box/85-temp-code.sh`.

## On the box

`scripts/box/85-temp-code.sh` installs agy 1.5.26 as agents at `~/.local/bin/agy`:
the tarball Google's `install.sh` would fetch, from the URL and sha512 its
manifest gave, with no `agy install` and no self-update (docs/box.md "Antigravity's
agy on the box"). Moving the pin is a change to that script.

## agy's own ports stay private

Each `agy acp` runs an in-process language server on two random loopback ports.
The box's dev-server forwarding filed them as dev servers and forwarded them to
every peer. `agy` and `antigravity` are infrastructure names, and `agy acp` or
`antigravity acp` (any path, `.exe` too) is a refused command line, in
`NOT_DEV_NAMES` and `NOT_DEV_COMMAND` (src/shared/devServerRules.ts). Proven on
2026-12-08 against the real signed-out 1.5.26: after `session/new` it listened on two
loopback ports, and the sweep's `skipReason` refused both as "infrastructure
(antigravity)". The box running the code from before this change forwarded them.

## One profile folder per Google account

src/main/server/antigravityProfiles.ts, set up at boot by
`configureAntigravityProfiles({ root: <userData>/antigravity-accounts })`:

- `profileDir(account)`: `<userData>/antigravity-accounts/<account>/`, the account
  named safely (`museAccountDirName`), made 0700 with its root. It is both
  `GEMINI_HOME` and `--gemini-dir`.
- `agyAcpArgs(dir)`: `acp --gemini-dir <dir> --app-data-dir antigravity-acp`
  (`AGY_APP_DATA`).
- `agyEnv(dir, base, platform)`: `base` with every inherited `GEMINI_*`, `GOOGLE_*`
  and `AGY_*` dropped (an API key, ADC, a Vertex switch, `AGY_ACCOUNT` or an
  enterprise gateway would point agy elsewhere), then `GEMINI_HOME`,
  `AGY_CLI_DISABLE_AUTO_UPDATE=true`, and file token storage under both names
  (`AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`, which 1.5.26 reads, and T3 Code's
  `AGY_ACP_FORCE_FILE_STORAGE=1`). HOME is left alone, so a thread's tools see the
  real home.
- On macOS only, `SSH_CONNECTION` is set to `MAC_FAKE_SSH_CONNECTION` unless a real
  one is inherited: agy 1.5 keeps every profile's sign-in in one keyring entry unless
  it believes it runs over SSH. G8 proves, signed in, whether 1.5.26 still needs it
  and removes it if not. A thread's child gets it on every computer anyway (the
  driver's `noBrowser`, "The driver" below), so `authenticate` can open no browser.
- `profileDir` also links `<profile>/config/skills`, where agy reads its global
  skills, to the store's skills for agy (`configureAntigravitySkills`, "Instructions,
  skills, notes and times" below). A real folder there is left alone.
- `profileSlots()`: the accounts that have a folder here; with no routed account, a
  thread runs in the first.
- `removeProfile(account)` deletes the folder and everything agy kept there.
  `AntigravitySignIn.signOut` sends ACP `logout` first ("Sign-in and sign-out").

What a signed-out `agy acp` writes (1.5.26, `initialize` then `session/new`, which
answered "Authentication required"): `<profile>/config/` (config.json,
mcp_config.json, projects) and `<profile>/antigravity-acp/` (installation_id,
brain, implicit, crashes, builtin, jetski_state.pbtxt, log, conversations,
conversation_summaries.db). Nothing lands in `$HOME`: no `~/.gemini`, no
`~/.cache`, no `~/.config`. The one path known to follow HOME rather than the
profile is plugin secrets, `$HOME/.config/antigravity/plugin-secrets.json`. agy
writes it only when an agy plugin stores a secret the person typed. It holds no
Google token, it was not written in this run, and moving it would mean
changing HOME or XDG_CONFIG_HOME for the thread's own tools, so it stays where agy
puts it.

## Quota: `agy usage` ignores the profile

`agy usage --json` takes no `--gemini-dir`, ignores `GEMINI_HOME`, and reads
`$HOME/.gemini/antigravity-cli` (proven signed out: it wrote there under a scratch
HOME and left the profile empty). T3 Code runs it with a private HOME holding a
copy of the token; Docket must not copy it. `agyUsageRun(dir)` instead returns
`usage --json` with `HOME=<profile>/usage-home` and makes two links:
`usage-home/.gemini` to the profile, and `<profile>/antigravity-cli` to
`antigravity-acp`. agy then finds its own folder, and Docket opens no file in it. Proven signed in
(2026-12-09): agy reads its sign-in through the links and answers the account's
windows.

## Quota

src/main/server/antigravityUsage.ts reads it; nothing else runs `agy usage`.

- **The read.** `parseAgyUsage` takes
  `{command: {data: {groups: [{name, buckets: [{window, remaining_fraction,
  reset_time}]}]}}}`. Two windows, `5h` and `weekly`, become the ladder's `5h`
  and `Weekly` (aliax-core `tiersFor`); each is its fullest bucket over every
  group Docket offers. agy's groups are "Gemini Models" and "Claude and GPT
  models"; while `AGY_FOREIGN_MODELS_SHOWN` is false a group whose name names
  another lab (`isForeignModel`) is not read, so his own use of Claude in the
  Antigravity IDE on the same Google account holds no Gemini thread. Used = 100 × (1 − remaining_fraction), with that bucket's reset (ISO,
  or epoch seconds or milliseconds). Of two buckets equally full, the one with a
  reset wins: a group never used says `1970-01-01T00:00:00Z`, which is no reset
  (seen live, `resetOf`). Other windows and buckets with no fraction
  are skipped. No groups and agy's words for signed out: the profile is marked
  signed out (`antigravitySignIn.markSignedOut`) and nothing is recorded.
- **How often.** `AgyUsage` ticks every 5 minutes and reads a profile whose
  read is 15 minutes old (`USAGE_STALE_MS`) or has a window whose reset has
  come; and once after a sign-in. Never more than once in
  `USAGE_FLOOR_MS` (5 minutes) per profile, whatever asks, a failed read
  included. The stored row is the reader's memory, so a restart reads nothing
  new inside the floor. Nothing runs where agy is not installed.
- **Where it goes.** The row's `quota` (`recordAntigravityQuota`), then the
  Accounts snapshot: `antigravity` is an `AccountProvider` whose profiles are
  this host's rows (`agyProfileViews`) and whose reports are the rows' reads.
  From there the usage meter (`GENERAL_LABELS.antigravity`), the limits strip,
  usage samples and headroom read it as they read every provider's. Only these
  windows cross hosts, in `sync.antigravityNotices`.
- **A limit a thread hears.** The driver's `ctx.observeLimit` on a quota
  refusal reaches `accounts.observeQuota`, which for Antigravity writes the
  window full until its reset onto the thread's row (`chargeAgyLimit`). The
  row's windows are the offered group's alone and a thread runs only that
  group's models, so its limit is that group's; the read's time kept, so the next tick past the reset reads again. Limit resume
  (`roomNow`, `limitNow`, `limitKnown` in sessions.ts, through
  `limitProviderOf`) waits on the thread's own row: its routed account, else
  the first profile's (`agyRowOf`), as the driver picks for a thread with none.

## Holding and switching

Google's forum names using several accounts in turn as one cause of a
suspension, and a second suspension is for good. So an Antigravity thread
keeps its Google account, and moves only by his pick or, at a quota stop, by
the switch (on by default since G12, his choice: work going on beats the risk).

- **A thread holds its account.** `isHeldProvider` (shared/accounts.ts) marks
  Antigravity; `AccountsService.routeFor` passes `hold` to `chooseAccount`
  (accountRouting.ts), which answers the pin, else the account the thread has
  whether or not it has room, else a first pick among this host's rows. The
  driver turns the account into its profile folder (`antigravityProfile`,
  `agySlotOf`) at each start, so a change takes effect at the thread's next
  start. With the switch off, a quota stop asks no failover: the thread waits
  on its own row and limit resume continues it there at the reset.
- **Pins.** A project or workspace may pin a Google account of its host
  (`PIN_PROVIDERS`, AccountPinFields.tsx). A pinned thread never leaves it.
- **His pick.** `session.reroute {sessionId, account}` (`registry.reroute`)
  sets an unpinned Antigravity thread's account for its next start; it refuses
  another provider, an account this host lacks and a pinned thread. Three
  places call it: the composer's Google account control (GoogleAccountControl.tsx,
  drawn on an Antigravity thread when its host holds two or more Google accounts;
  under a pin its rows only read), the failure card's Pick another account
  at a quota stop, and the limits strip's Switch account on an Antigravity line
  whose threads share one host (LimitStrip.tsx `useGooglePick`: each thread
  moves and goes on). Each account is its own profile, so a moved thread starts
  a new agy session from its history: the control's list and the strip's say so
  in one line under the rows (`GOOGLE_PICK_COST`, `GOOGLE_SWITCH_COST`,
  AccountsList `hint`).
- **The switch.** Settings → Threads on each computer: "Switch Google accounts
  when Antigravity runs out" (`limits.agySwitch`, on by default, `LimitSettings.agySwitch`;
  an absent value reads as on, his off is stored as `0` and stays off;
  a host from before it sends none and the row is not drawn, nor where agy is not offered).
  On, an unpinned thread at a quota stop moves to another of the host's
  accounts with room (`agySwitchFor` in sessions.ts, the stopped account
  avoided) and goes on; `chooseAccount` then routes it like a Muse thread, by
  its windows. Off, `roomNow` counts only the thread's own account, while
  `roomElsewhere` still tells the strip and the card there is an account to pick.
- **Signed out.** A thread agy refuses as signed out (`oauth_expired`) marks
  its slot signed out at once (`registry.agySignedOut`, `markSignedOut`), and a
  signed-out row is never a pick (`agyOut`, `signedOutSlots()`) until it signs
  in again.
- **Host-local.** Every pick, pin and switch names only rows of the thread's
  own host. No account, and no token, moves between hosts.

Tests use fake windows alone: sessions-agy-accounts.test.ts (hold, resume at
the reset, the switch, pins, his pick and its refusals, the signed-out mark),
accountRouting.test.ts, sessions-limit-resume.test.ts,
GoogleAccountControl.dom.test.tsx, LimitStrip.dom.test.tsx,
FailureCard.dom.test.tsx, failureActions.test.ts, AccountsList.dom.test.tsx.
`ui:preview` fixtures: LimitStrip `GoogleOut`, the three Antigravity
FailureCard states, Settings pages `here-antigravity` and
`computer-box-antigravity`. Unproven until a second Google account signs in:
a real move between two accounts, a real quota stop and its reset, and a real
sign-out met mid-thread. No proof may move a thread between real accounts.

## The driver

`src/main/server/drivers/antigravity.ts` is the `HarnessDriver`. Under it,
`drivers/harness/antigravityEngine.ts` is the wire (one child, one ACP session),
`antigravityProtocol.ts` the pure mapping both ways, `antigravityOutcome.ts` the
one read of agy's own session log, and `antigravityWords.ts` the words its error
rows carry. It speaks newline JSON-RPC through `JsonRpcClient`
(`harness/jsonRpc.ts`, which now keeps a refusal's code as `JsonRpcError` and
hands a stdout line that is no JSON to `onText`).

What it never does: read, hold, copy, log or send a Google token; open agy's
token file; call a Google endpoint; take a gateway lane. The child makes its own
calls under the sign-in in its own profile. A test reads the five source files
and fails on a token file's name or a Google API address.

### Start

1. `resolveAgyBinary()`, then the profile: `antigravityProfile(route)` is the
   routed account's folder by its slot (a row `<slot>@<host>` uses the slot's
   folder, so sign-in must use `profileDir(slot)`); with no route yet, the first
   folder under `antigravity-accounts` (`profileSlots()`); with none, the start
   fails "Antigravity is not signed in on this computer".
2. `agy acp --gemini-dir <profile> --app-data-dir antigravity-acp` in the thread's
   folder, below the server (`spawnChild` → `spawnLowered('harness')`), with
   `agyEnv` over the login PATH and the process guard's marks.
   **`SSH_CONNECTION` is always set** (`noBrowser`): on 1.5.26 `authenticate`
   opens a browser when agy thinks one can be reached, and answers `-32603` "No
   browser is available here" when it thinks it runs over SSH. A thread start
   must never begin a Google sign-in.
3. `initialize` as `clientInfo {name: "docket", title: "Docket", version: <the
   app's>}` with `fs.readTextFile: false`, `fs.writeTextFile: false`,
   `terminal: false`: agy runs its own shell and writes files itself.
   `readHandshake` refuses a protocol not in `AGY_PROTOCOLS` (1 today) before any
   other call: "This agy (…) speaks an ACP protocol this Docket does not know: it
   answered protocol 2, and Docket knows 1."
4. `authenticate {methodId: "oauth-personal"}`, before any session call, as T3
   Code does. Its answer is not judged: the words of a refusal move between
   versions. It stays, though it is most of a start: on 2026-12-10, three live
   starts each way on the signed-in profile (`acp-capture.ts --no-auth`) showed
   `session/new` answering without it but doing the sign-in's work itself
   (493–598 ms alone, against 414–562 ms for `authenticate` and 71–97 ms for
   `session/new` after it), so skipping it saves nothing.
5. The session. With a native id: `session/resume`, and if agy refuses that in
   any way but "no such session", `session/load`, whose replayed updates make no
   rows. With none: `session/new`. `-32000` "Authentication required" on the
   session call is the one sign of a signed-out profile.

A session agy has no record of (`-32002`, or resume and load both refused) is
**lost**: the engine throws `AgySessionLost`, the driver tells the registry
(`nativeSessionLost`) and fails the start with words that say what comes next.
The registry forgets the id and starts fresh with the thread's own transcript
(`antigravity` is in `NATIVE_RESUME_PROVIDERS`, sessions.ts). This is what a
switch of Google account will do, since a session lives in one account's profile
on one computer. When the session's log is in another profile's app data on
this computer (`agySessionElsewhere`: the file's name checked, never opened),
nothing was lost: his pick or failover moved the thread, and the row says
"Moved to <the account's name>; it goes on from this thread's history."
(`agyMovedWords`, the name from the account's Aliax row).

### A turn

- **Prompt** (`promptBlocks`): an image agy takes (png, jpeg, webp, bmp, up to
  10 MiB) inline; a text file up to 1 MiB that decodes as UTF-8 as an embedded
  resource; a PDF as a `resource_link` that names its type, which is what T3's
  adapter sends; everything else, and whatever is too large or unreadable, as a
  `resource_link`. 50 MiB inline in one message. No attachment fails a send.
- **Model and effort**, before each prompt (`engine.select`):
  `session/set_config_option` on the session's `model` select, then on its
  `thought_level` select (the levels are the current model's own). Nothing is
  sent for what the session already has. `session/set_model` only for an agy that
  lists models the old way (`models.availableModels`). A model the account is not
  offered fails the turn: "Antigravity model X is not available for this Google
  account".
- **Updates** (`eventsOfUpdate`): `agent_message_chunk` → text,
  `agent_thought_chunk` → thinking, `tool_call` and `tool_call_update` → a tool
  row and its result, `usage_update` → the context reading and the end
  of a reply. An update for another session id is dropped; so is a call of
  one of agy's own subagents, which comes on the thread's own session id
  ("agy's own subagents" below). The
  tokens of a turn come from the `session/prompt` answer's `usage` (input plus
  cached reads; output already holds the thinking).
- **Rows under Claude's keys** (`toolInput`, `agyToolName`, Gemini A). The renderer,
  the phone, Undo (checkpointTurns.ts `writtenPath`), the working line and Work's
  `editPaths` read Claude's keys, so agy's are mapped on the host, its own kept
  beside them. An edit is named by its shape (live, 1.5.26): `{Path, Target,
  Replacement}` is an Edit (`file_path`, `old_string`, `new_string`); `{Path,
  Edits: [{Target, Replacement}]}` a MultiEdit (`edits`); `{Path, Content}` a
  Write (`content`), whose result says "File created successfully" when the
  closing diff has no `oldText` (the row reads Created) and "has been
  overwritten" when it has one (Edited); `{Path, Content, Append: true}` an Edit
  that adds at the end (`old_string: ''`), never a whole-file Write. The closing
  `tool_call_update` carries ACP `content: [{type: "diff", path, oldText,
  newText}]`, the whole file before and after: it is the row's preview, so the
  diff and +N −N draw even where the keys fall short. A read's `Path`,
  `StartLine`, `EndLine` are `file_path`, `offset`, `limit`, and its result keeps
  the file's head (8,000 characters); every other result keeps its tail. A
  command's `CommandLine`, `Cwd` and `toolSummary` are `command`, `cwd` and
  `description`; its output comes in `rawOutput.output` with `exit_code`, under
  agy's header ("Duration: …", "Command exited with code N.", "Command
  output:"), in CRLF. The header is cut, CRLF made LF, and an exit code other
  than 0 (from `exit_code`, else the header) ends the call `failed`, so its
  result is red. agy's read of an app tool's schema file (a path under
  `antigravity-acp/mcp/` ending `.json`, `isSchemaRead`) makes no row. An ask
  for a command or an edit carries no `title` (`permissionOf`): agy's is the
  command itself or "File notes.txt", and the card's own line reads "Run git
  status…?". `Delete` and `Move` are edits of their path in toolPhrase.ts
  (Deleted, Moved). Fixture `1.5.26/turn-edit.jsonl`, recorded 2026-12-10.
- **The task list.** agy's checklist — ACP `plan` updates and its own
  `update_steps` calls — carries its steps as structured items (`planItems`),
  and the translator turns each into an `update_plan` tool call with a result
  row (toAgentEvent.ts, as codex.ts does for its native plan). So the todo fold
  (todos.ts), the board's tally and percent, the ETA's step timing
  (eta/track.ts), the master's `check_agent` and the phone all count an agy
  thread's steps as they count TodoWrite's. `done` and a cancelled step count
  completed (a cancelled one shows ticked); agy repeats the steps on a call's
  closing frame, and a list that says what the last one said makes no second
  row (`lastPlan`); nothing is shown as a plan block. The bridge's own `update_plan`
  (and `html_preview`, `html_render`) called through agy's lazy loader is named
  bare, as codex names it, so the same fold reads it (`APP_FACED_TOOLS`,
  antigravityProtocol.ts). A typed thread's system-prompt append points it at
  its own checklist tool wherever the thread type's words name a task-list
  tool, one list for the whole job (threads.ts `systemPromptMechanics`) — never
  at the bridge's `update_plan`, whose lazy-loader calls would take an approval
  card at every status change under Supervised and Auto-accept edits (before
  `appToolAsk`).
  `lastPlan` clears at each fresh turn (antigravityEngine.ts `prompt`), so a
  list agy repeats when a new pass starts still makes its row. The host's
  mid-turn minutes nudge reaches agy through its whisper (below).
- **Approvals.** agy refuses the `yolo` and `auto_edit` modes, so its session
  stays in `default`, where it asks, and the thread's access is answered here.
  Every ask goes to `ctx.requestApproval`, where the registry decides for Away
  and for Full access by the rule every provider follows (`askDeciderOf`,
  `decideAsk`, src/shared/away.ts): no card, agy gets its `allow_once` option.
  Full access answers what Away would allow first, with no row, so a thread at
  Full access writes no "Allowed while away" row per command while he is away;
  Away rows only what Full access would have asked him (a money act).
  Auto-accept edits answers what touches files itself (`editsAllow`: edit, read,
  search, delete, move) and asks for a command, a fetch and anything unnamed.
  Supervised asks for all of it. The app's own tools take no card at any access,
  as Claude's `allowedTools` lets APP_TOOLS and Work's tools through
  (`appToolAsk`): a `call_mcp_tool` to the `app` server, and agy's read of a
  tool's schema file whose real path is under the profile's
  `antigravity-acp/mcp/`. `addon_call` and a name `<addon>__<tool>` still ask,
  as an add-on's tool does on Claude; what the app's tools do is held by their
  own checks (the outbox, `bridgeCallRefusal`, Work's hold, the cards they raise
  themselves). A Deny sends `reject_once`; an ask with no such
  option, and every ask open at a Stop, is answered `cancelled`.
- **agy's own subagents.** agy 1.5.26 has `invoke_subagent` (and
  `define_subagent`, `send_message`, `manage_subagents`): its agents run
  inside agy, out of the fleet panel, and Gemini reached for it when told it
  had no spawn tools (the box, 2026-12-10, seven hidden agents). agy has no
  setting, flag or permission rule that turns these off (its settings'
  `permissions` cover commands, files, URLs and MCP tools alone), and asks no
  permission for them. So every profile's config, and every Work thread's,
  holds Docket's `hooks.json` (`agyHooksJson`, `writeAgyHooks`,
  antigravityProfiles.ts, written at each start when it says anything else):
  one `PreToolUse` hook matching the four names, whose command prints
  `{"decision":"deny","reason":…}`. agy fails the call ("tool call denied by
  pre-tool hook: …") and the model reads the reason, which points at
  `spawn_agent` (`AGY_SUBAGENT_REFUSAL`). The first message says the same
  (threads.ts `spawnNote`): with the bridge, `spawn_agent` from the server
  named `app` through `call_mcp_tool` and the spawnable models; without it,
  no spawn tools and do the work itself. A subagent that runs anyway sends its
  calls and asks on the thread's own session id, each call id led by the
  subagent's conversation id (`<uuid>:call_…`; the thread's own are bare):
  `isSubagentCall` drops those calls before they are rows or hold a turn open,
  and the driver refuses their asks with no card (`subagent` in
  `permissionOf`). Fixtures `turn-subagent.jsonl` (agy's subagent running
  `echo sub-capture`, recorded) and `turn-subagent-denied.jsonl` (the hook's
  refusal, recorded).
- **Questions.** agy's own questions come through the permission method with a
  call id that starts `interaction_`; their choices are answers. They are
  question cards, never approvals.
- **Stop** is `session/cancel`, after every open ask is answered `cancelled`; agy
  then answers the prompt `cancelled`. A prompt it does not answer within 10 s
  ends the turn and puts the process down; the next message resumes the session.
- **Steer.** A send into an open turn with a steer id is a second
  `session/prompt` (agy 1.5.0 and later). agy answers the running prompt
  `end_turn` and carries on under the new one, so the turn ends when no prompt is
  open, and the tokens of both count. The driver stamps a steer agy took received
  in the turn at agy's next word or call (or the prompt's clean answer), ahead of
  the registry's own stamp at that output, which would call it its own turn; one
  a Stop or a failure cut off is the registry's to say (`steersTaken`).
- **Compaction** is agy's own `/compact`, sent as a prompt: by `compact()`, or
  when he types it. The turn is bracketed by compaction rows with the context
  reading before and after. A session that has said what commands it offers, with
  no `compact` among them, refuses. The composer offers Compact, Queue compact
  and ⌥⏎ (`COMPACTABLE_HARNESSES`, `COMPACTING_HARNESSES`, lib/composerAction.ts),
  and the registry claims the compaction as it does Claude's and Codex's
  (sessions.ts `compact()`), so a message sent while it runs waits behind it; a
  refused `/compact` lets the claim go. Nothing compacts an agy thread by
  itself, so its context meter keeps a plain fill and never turns amber
  (`NO_AUTO_COMPACT`, lib/contextUsage.ts). Gemini's refusal of a request too
  large for the window ("The input token count (…) exceeds the maximum number of
  tokens allowed (…)") reads as `context_overflow` (failureKind.ts), so its card
  offers Compact and retry.
- **Waiting on the model.** A model step on agy takes 4.7 s at the median and a
  short turn sends no thought, so when a call ends with the turn still open and
  no other call running, the driver puts the thread back in `waiting-provider`,
  as before its first output, until the next thing agy says or starts.
- **Watching.** agy 1.5.26 holds its prompt open while a command it started in the
  background runs (`run_command` with `WaitMsBeforeAsync`): live on 2026-12-10 it
  said "started", sent its usage reading, and answered the prompt only after the
  command ended, 20 s and 150 s later, with a word on the result in the same
  turn. A call is in the background once the model speaks while it runs. When a
  reply ends (its `usage_update`) with only such calls open and no card or
  question up, the turn settles `watching` with the calls listed
  (`background-tasks`, `agyWatchItem`); the command's end and agy's word on it are
  a turn again, and the prompt's answer settles idle, or `watching` again while
  another runs. His message while it watches goes into the held prompt as a new
  turn (no model change mid-prompt); a whisper waits for it. A prompt answered
  with a command still running (the written `turn-own-reply.jsonl`) watches too,
  and agy's own reply, which opens a turn with no prompt of ours, ends at its
  `usage_update`; with nothing left and no word from agy the watch ends after
  `OWN_REPLY_QUIET_MS`. The stale-watch guard is claude's forgotten-task check: a
  command held 10 minutes (`CHECK_AFTER_MS`), at least a minute into the watch,
  gets a `<background-check>` turn of the driver's own into the held prompt
  ("Checking background tasks"), asking agy to stop what it no longer needs or say
  it still waits; each command is asked again no sooner than 30 minutes
  (`RECHECK_MS`, `staleBackground`). His Stop on a watching thread puts agy down,
  commands and all, as it does claude's. Fixtures `turn-background.jsonl`
  (recorded) and `turn-background-message.jsonl` (written).

### How a turn that failed is told

agy reports an upstream failure as a chat message and `end_turn`. Only a spent
quota is typed on the wire (`stopReason: "refusal"`). So at a turn's end the
engine also reads agy's own record of it: the last step the prompt added to
`<profile>/antigravity-acp/conversations/<session id>.db`, when that step is an
error (`antigravityOutcome.ts`, after T3's `AntigravityTurnOutcome.ts`). The read
is the only one Docket makes in agy's folder: read-only, a plain file and never a
link, the `steps` table alone, one row, 16 KiB of its text. It never waits on
agy's writer (`busy_timeout` 0): a log agy holds locked reads as no answer.

| what agy said | the row | the failure (`failureKind.ts`) |
|---|---|---|
| `-32000` "Authentication required", or a 401 in the log | "Antigravity is not signed in on this computer: …" | `oauth_expired`, "Not signed in to Antigravity" |
| `refusal`, `QUOTA_EXHAUSTED`, "5-hour usage limit reached" | agy's words, plus "(resets <time>)" when it gave one | `rate_limited`, window `5h`, with `limit.resetsAt` |
| the same with "weekly", or a reset more than a day off | as above | `rate_limited`, window `weekly` |
| a 429 that names no quota | "Antigravity rate limit (429): …" | `rate_limited`, window `transient` |
| a 400 or `INVALID_ARGUMENT`, not a window too small | "Google refused this turn's request (400). A fresh Antigravity session goes on from this thread's history." (see "A refused request") | `turn_ended`, "Google refused the reply" |
| a 503 or `UNAVAILABLE` | "Google has no capacity for this model right now (503): …" | `rate_limited`, window `transient`: the host tries again on its clock |
| a protocol with no fixture | "This agy … speaks an ACP protocol this Docket does not know…" | `model_unavailable`, with its own two lines |
| a model the account lacks | "Antigravity model X is not available…" | `model_unavailable` |
| the process died, or 15 quiet minutes | "agy exited unexpectedly (…)", "…the harness was lost" | `harness_crashed` |

The reset comes from agy's own words: a `quotaResetTimeStamp`, a Go duration
(`quotaResetDelay`, `retryDelay`, "Resets in 4h12m3s"), or "Resets in 2 days".
It rides in the row's words (`withReset`), and `classifyFailure` reads it back
(`resetIn`) while the account is not on the host's books; `ctx.observeLimit` is
called too, so routing has it once the account is.

agy's words pass `redact` before they reach a row. Its stderr is kept only as the
last three lines of an exit's words, redacted, and is never logged.
`TEMP_CODE_AGY_TRACE=1` logs one line per frame, the method alone.

### A refused request

On 2026-12-10 three Gemini 4 Neon masters died on "INVALID_ARGUMENT (code 400):
Request contains an invalid argument", and every message after it failed the same
way. It was first blamed on a big file read. The box's records say otherwise:

- **Not a big read.** Each thread's context was 60k to 170k of 1M tokens. agy cuts
  its own file reads at 46,080 bytes, and the last tool results were small.
- **The reply, not the request.** Each 400 came at the end of a reply 25 to 95 s
  long that was writing several app tool calls at once (`update_notes`,
  `plan_threads`, `batch_rules`, `post_status`, then long `app_start_thread`
  briefs). agy's step for it holds the calls that arrived and none that ran. Once
  agy dropped a sibling reply as "an improperly formatted function call" first.
- **Not a poisoned session.** After a failure the next requests in the same
  session were answered; the turn failed again when Gemini tried the same step.
- **Not size alone.** One live turn (`acp-capture.ts --mcp --level xhigh --text`)
  made six parallel calls of 4.7 KB each and passed. What Google refuses is on
  its side and comes and goes.

What Docket does:

- `turnFailure` reads a 400 as `refused` (a window too small stays its own error,
  for Compact and retry). agy's words end at the first byte that is not text: its
  step log is protobuf, and rows once read "argument.\u001a\ufffd\u0001HTTP 400".
- The driver writes one row, `AGY_FRESH_SESSION`, and calls
  `nativeSessionLost(AGY_FRESH_REASON)`: the registry forgets the session, boots a
  new one with the thread's own history and continues, the nudge saying to make
  one tool call per reply and keep arguments short. A second refusal before a turn
  ends clean shows the card (`refusedBefore` in drivers/antigravity.ts).
- The app's tools give an Antigravity thread at most 40 KB of text per answer
  (`AGY_TOOL_RESULT_MAX`, `capToolResult` in appMcpHttp.ts), with a line saying how
  much there was and how to read the rest.
- A typed thread's system-prompt append says to read a large file by section
  (`grep -n`, then 200 lines at most), keep command output small, and make a tool
  call with long arguments alone in its reply (threads.ts `systemPromptMechanics`).

Tests: drivers/antigravity.test.ts over `1.5.26/turn-refused.jsonl`,
antigravityProtocol.test.ts, failureKind.test.ts, sessions-native-lost.test.ts,
appMcpHttp.test.ts, antigravityTools.test.ts, threads.test.ts.

### Versions and fixtures

`drivers/fixtures/antigravity/<version>/` holds transcripts
(`README.md` there says which are recorded and which are written);
`harness/antigravityFakeAcp.mjs` plays one as a stand-in `agy acp`. 1.5.26's
signed-out handshake is a recording. The handshake has moved between versions
(protocol 2 on T3's 1.1.1 fixture, 1 on 1.5.26): a new pinned version gets its
own folder before its protocol number is added to `AGY_PROTOCOLS`.

`scripts/lib/cliFence.ts` knows `agy` and `antigravity`: a test server starts
neither.

### Seams left for later threads

- **Models and quota (G9, done):** "Models" and "Quota" above.
  `ctx.observeUsage` is not called (agy sends no usage windows over ACP).
- **Switching (G11, done):** "Holding and switching" above.
  `antigravityProfile(route)` is the one place a thread's account becomes a
  folder, and `agyRowOf` the one place a thread's row is guessed.
- **Failover on by default (G12, done):** `DEFAULT_LIMIT_SETTINGS.agySwitch` is true.
- **Left:** `antigravityCatalogOf(slot)` for a picker that lists one account's
  models (the pickers use the union); `AGY_FOREIGN_MODELS_SHOWN` waits for his
  answer on Claude and GPT through agy.
- **A warm start (left by Gemini F):** no agy is pre-spawned. `initialize` and
  `authenticate` are about 650 ms of a cold start, but the engine spawns, watches
  and kills its child by thread id (harness/child.ts) and runs the handshake in
  `startAgyEngine` itself; a `WarmPool` shape (drivers/warm.ts, as `codexWarm`,
  the guard's mark rebound) needs that child re-keyed at adoption and the
  handshake split from the session's open. One account per warm child, never
  in a Work thread's fenced folders.

### Instructions, skills, notes and times (G10)

- **Standing instructions.** agy 1.5.26 advertises
  `_meta.antigravity.systemPrompt.append` in its `initialize` answer.
  `antigravitySystemPrompt(session)` is `systemPromptMechanics` (threads.ts): the
  notes, steer and away rules, the computer rules and a master's block, the same text
  Claude gets in its system prompt. It goes on new, resume and load, and the first
  message leaves it out (`mechanicsInSystemPrompt`). An agy that does not advertise
  the append reads it once, as `<thread-instructions>` ahead of its first prompt
  after each start. The project preamble and the thread type's first message reach
  it as on every provider. Budgets: the `antigravity.*` rows of
  src/shared/promptBudget.ts.
- **App tools.** `reachesAppTools(provider)` (apptools.ts) counts agy with Codex and
  Muse wherever the app bridge runs, so the first message offers it the app's
  tools, `update_notes`, `post_status` and the merge note.
- **Skills.** The store writes a view for agy (`SKILL_VIEWS`, shared/skills.ts):
  the skills every app gets, and those whose row names agy (the
  `antigravity` flag beside `harnesses`; docs/agents/skills.md). Settings'
  skill dialog offers Antigravity where agy is offered or the skill names it. The global view only, since one
  profile serves an account's threads in every workspace. A `/skill` in a message
  becomes a pointer to the skill's path (slash.ts), and the slash menu lists the
  view (commands.ts). On Windows the link is a junction (`linkEntry`).
- **Notes and host lines.** The handle's `whisper` is a steer with no steer id
  into the open prompt alone: never between turns, during agy's `/compact`, in a
  reply agy began by itself or behind the watch, where it answers false and the
  registry holds the line for his next message. agy reads a prompt it took at its
  next model step, so a line taken is a line read (`untilRead` too). Away's
  change, a master's news, `STATUS_BACK_LINE`, the notes block and an
  `<estimate-check>` ride it; a card waiting on him holds Away's line for the
  next turn (a steer under an open ask is untried), and the notes reminder near
  the window is always held (sessions.ts `checkNotesReminder`), since nothing
  compacts agy by itself. Proven live on 2026-12-10
  (antigravity.midturn.live.test.ts): a line sent while a `sleep 6` ran was
  taken and followed in the same turn, and one with no turn open started
  nothing.
- **Questions.** Since Gemini G an agy thread with the app bridge asks through
  the bridge's `ask_user_question` (docs/agents/app-bridge.md "ask_user_question"):
  a real card through the registry's door (sessions.ts `askQuestions`), so Needs
  you, Away's recommended pick, his message as the answer and a master's
  `answer_agent` all work as on Claude. Its first message names the tool and
  forbids agy's own (`questionToolNote`); without the bridge it asks in plain
  prose. agy's own `ask_question` prints its options and ends the turn with no
  permission request (Gemini C, fixture `1.5.26/turn-ask-question.jsonl`), so
  Docket's `hooks.json` refuses it as it does the subagent tools (`docket-ask`,
  `AGY_ASK_TOOLS`, `AGY_ASK_REFUSAL`, antigravityProfiles.ts), and the reason
  points at `ask_user_question`. agy ends any MCP call at 3 minutes
  (every app tool answers before that: app-bridge.md "agy's limit on a call"), and
  `timeoutSeconds` on the session's server entry does not lift it, so one call
  waits 100 s at most and then tells the model to call again with the same
  questions, which picks up the same card (`ASK_HOLD_MS`). Live on 2026-12-10,
  2 turns (`acp-capture.ts --ask`, `--question`): Gemini 4 Neon called
  `ask_user_question` once with a header and two described options and replied
  with the answer it got; told to use its own `ask_question`, it was refused by
  the hook ("tool call denied by pre-tool hook: Docket turns off ask_question…"),
  read the reason and asked in plain words. Two `--slow-mcp` runs, with and
  without `timeoutSeconds: 600` on the entry, were both cut at 180 s.
  Muse asks with its own `request_user_input`, a card already, and is now told
  so in place of plain prose.
- **Subagents.** With the app bridge an agy thread reads that `spawn_agent` is
  its one way (Gemini N1); a Muse thread with the bridge reads the same since
  Gemini C (`spawnNote`, `reachesAppTools`), where it read "no spawn tools here".
- **Expected times.** agy's models keep their Gemini names, so its family is
  `gemini` (`familyOf`) and its harness `antigravity` (`whoOf`); nothing else
  changes. An `<estimate-check>` ask goes into a live turn's open prompt through
  the whisper, as on every provider. A build or plan thread reads the "(6m)" minutes line with every
  provider (`buildListRules`), and agy's line that sends it to its own checklist
  says to end each step's name with them.
- **agy's own commands.** The slash menu lists agy's `/goal` and `/plan`
  (`AGY_COMMANDS`, commands.ts) beside the store's skills. They have no file, so
  slash.ts leaves the token for agy. `teamwork`, `boost`, `browser` and `swarm`
  start agy's own agents and stay out; `/compact` is the composer's.

### Proofs

- `harness/antigravityProtocol.test.ts`, `antigravityOutcome.test.ts`: the mapping
  and the log read.
- `harness/antigravityEngine.test.ts`, `drivers/antigravity.test.ts`: the wire and
  the driver against the fake agy: handshake, signed out, a streamed turn, a tool
  call, an approval asked and answered, cancel, a steer, resume, load, a lost
  session, a quota stop, an unknown protocol, the model and effort, compaction, a
  death mid-turn.
- `harness/antigravityTools.test.ts`, `appMcpHttp.test.ts`, `app-bridge.server.test.ts` ("HTTP mode"):
  the thread's tools on the app's endpoint on a running host: the same tools as stdio, a
  call landing as its own thread, each refusal, add-ons, its close ending the endpoint.
  `drivers/antigravity.test.ts` sees the `app` entry on new and on resume.
- `drivers/antigravity.registry.test.ts`: the registry with the real driver: Full
  access and Away answer agy's asks with no card, a signed-out start lands as a
  row whose failure is `oauth_expired`.
- `drivers/antigravity.real.test.ts`: Google's real signed-out binary through the
  driver, opt-in: `TEMP_CODE_AGY_REAL=/tmp/agy-probe/bin/antigravity NODE_ENV=test
  bunx vitest run src/main/server/drivers/antigravity.real.test.ts`. Run on the box
  2026-12-08: "Antigravity is not signed in on this computer: Authentication
  required" → `oauth_expired`. Never run it on a Mac that holds a Google sign-in
  in its Keychain until the live proof shows the profile keeps agy out of it.

- Live: `drivers/antigravity.live.test.ts` and scripts/agy-live/ ("Live proof").

## The app's tools

agy 1.5.26 says it takes MCP servers over HTTP alone (`mcpCapabilities: {http: true}`),
so an Antigravity thread gets the app's tools from the app's own HTTP endpoint
(appMcpHttp.ts, docs/agents/app-bridge.md "In process"): the bridge script's
code and tool list, run in the server, with no process of the thread's own.
It does start a stdio server a session names (offline trial, 2026-12-22), but
Docket names none: see "His own servers" below.

- **One entry per thread.** `startAppTools(session.id)`
  (drivers/harness/antigravityTools.ts) registers the thread with
  `bridgeMcpConfig`'s environment before agy starts, and agy gets one entry,
  `app`, on `session/new`, `session/resume` and `session/load` alike
  (`sessionParams`): `http://127.0.0.1:<port>/mcp` with `Authorization: Bearer
  <appToken>`. Every thread shares the port; the token names the thread.
- **It ends with agy.** The driver withdraws the thread when agy exits, when a
  start fails and at `dispose`: its running calls are cancelled and its token
  refused. The endpoint closes with its last thread, and a restarted thread is
  given the port again on resume. An endpoint that cannot open fails the
  thread's start in words; a host with no bridge starts the thread with none.
- **The guard.** The endpoint listens on 127.0.0.1 only. Before any tool runs it
  refuses a request that carries an `Origin` (a page in a browser), a `Host`
  other than `127.0.0.1:<port>` or `localhost:<port>` (a rebound name), or an
  `Authorization` that names no registered thread, compared in constant time
  (`httpRefusal`). Each call then passes `bridgeCallRefusal` in the app as any
  bridge's does. The token is in a header, never in the URL, and is never logged.
- **Never forwarded.** The endpoint is the server's own port, never a thread's
  child, so the port sweep never credits it to a thread.
- **Add-ons** come as they do for Muse: `addon_find` and `addon_call` are listed
  where the thread's scope holds an enabled add-on (`TEMP_CODE_ADDONS`).
- **Asks.** agy's asks to run one of the app's tools arrive in `onPermission`
  and are allowed with no card, at every access ("Approvals" under "A turn").
  agy 1.5.26 loads a server's tools lazily: it
  first reads the tool's schema from `<profile>/antigravity-acp/mcp/<server>/<tool>.json`
  (a read, allowed with no card), then calls `call_mcp_tool` with `{ServerName,
  ToolName, Arguments}`, kind `execute`, titled "MCP Tool <tool>". The driver
  names that call `mcp__<server>__<tool>` and gives its row and its card the
  tool's own arguments (`agyMcpName`, `toolInput`); before G8 it read as a
  shell call.
- **Work.** A Work thread's bridge carries its Work token, so its Work tools
  come the same way (work/harnesses.test.ts).
- **His own servers** (harness/ownServers.ts, [add-ons.md](add-ons.md)
  "Workspace servers"). Every thread gets the servers his Claude Code and
  Codex name as more entries on the same endpoint, each under a token of its
  own; the host holds the keys and passes the messages on, a local program's
  too. agy keeps each session's servers, headers and all, in
  `antigravity-acp/conversations/<id>.db`, so an entry of his handed to it would
  leave his key there. agy asks before every call of a server, one marked
  read-only too, and a `permissions` list in its config.json does not change
  that: `onPermission` asks his switches first (`settle`), then the thread's
  access. An answer is cut at `AGY_TOOL_RESULT_MAX` as the app's are. A server
  that does not answer holds the session's start 5 s. Proof with the real agy,
  signed out against a scripted model: `scripts/e2e-own-servers.ts agy`.

## Work threads (G13)

Antigravity is offered for Work where agy is installed and signed in. A
Work thread's agy runs fenced: its own gemini dir and an empty root, put
back before every start, every built-in plugin off by name, checked when
the session opens and watched while it runs (src/main/server/antigravityWork.ts).
The account, the sources table, the proof on the real agy offline (fence-antigravity.proof.test.ts) and what
stands are in [work-scope.md](work-scope.md) "Antigravity".

## Live proof

Run on 2026-12-09 on the box, agy 1.5.26, with one Google account Landon signed
in through Docket's own sign-in (slot `g-b7a2a37c090d`, label "Google"). The profile
stays signed in at `/srv/agents/temp-code-data/antigravity-accounts/g-b7a2a37c090d`.
About a dozen short turns in all, one session at a time; no quota, abuse or
disabled words came back.

- **How.** `drivers/antigravity.live.test.ts` drives the box's own host over its
  socket (`TEMP_CODE_AGY_LIVE`, `TEMP_CODE_AGY_LIVE_HOST`, `TEMP_CODE_AGY_LIVE_WORK`,
  `TEMP_CODE_AGY_LIVE_CHECKS`) and keeps each check's rows, scrubbed, in
  `<proof>/runs/`. The raw frames come from `scripts/agy-live/acp-capture.ts`
  (`--models`, `--prompt`, `--mcp`) through the logging agy
  (`scripts/agy-live/tee.mjs`), cut into fixtures by `scripts/agy-live/fixture.ts`.
  Every line goes through `scripts/agy-live/scrub.ts`.
- **Code Away was on** on the box the whole time (his switch). Away then answered
  every ask before Full access or a card did (away.ts), so each ask in these
  threads was "Allowed while away", with no card. Since 2026-12-10 Full access
  answers what it allows first, with no row.

What a signed-in agy answered:

| Question | Answer |
|---|---|
| `authenticate`, `session/new` | Both answer at once. `authenticate`'s `_meta` names the tier; `session/new` gives `configOptions`: `model`, `thought_level`, and a `mode` select (default, accept-edits, auto, plan) the driver leaves alone. |
| Models and efforts | Gemini 4 Neon (low to xhigh, high by default, agy's pick), Gemini 4 Carbon (low to high), Gemini 4 Hydrogen (low to xhigh), three Orchestrators (Neon, Carbon, Argon) with no levels, Claude Opus 5.5 and Claude Sonnet 5.5 (low to high, medium). No GPT model. Fixture `1.5.26/catalog.jsonl`. |
| `agy usage --json` | T3 Code's shape: groups "Gemini Models" and "Claude and GPT models", each a `weekly` and a `5h` bucket with `remaining_fraction` and an ISO `reset_time`; a group never used resets at `1970-01-01T00:00:00Z`. Read through `agyUsageRun`'s links. Fixture `1.5.26/usage.json`. |
| The email | Nowhere: not in `authenticate`, `session/new`, a turn or `agy usage`. `agyLoginEmail` stays empty and the label reads alone. |
| A streamed turn | `agent_thought_chunk`, `agent_message_chunk`, `usage_update`, `available_commands_update`, `session_info_update`; the reply comes as deltas, then whole; the prompt's answer carries input, output, cached and thought tokens. |
| First request (G10) | A chat thread at access `safe`, Gemini 4 Neon at high: 10,289 input tokens. A Work chat: 14,603. |
| A shell call | `rawInput.CommandLine`, kind `execute`; its output reached the thread as the call's result. |
| A permission ask | Two options: `allow` (`allow_once`) and `deny` (`reject_once`), not the written fixtures' ids; the driver picks by kind (`turn-mcp.jsonl`). |
| An app tool | Lazy: a read of the tool's schema file, then `call_mcp_tool` (see "The app's tools"). `post_status` reached the host as the thread's status. agy's own logs hold no `Authorization` header, no token and no tool frame. Fixture `1.5.26/turn-mcp.jsonl`. |
| Cancel | The turn ended 0.4 s after `session.interrupt`. |
| A steer | Taken mid-turn; agy finished the list it was writing, then answered the steer, in one turn. |
| A command in the background (Gemini F) | 2026-12-10, `acp-capture.ts --background`: `run_command` with `WaitMsBeforeAsync: 500` and a `toolSummary`; the model said "started" and sent its usage reading, then agy held the prompt until the command ended (20 s, and 150 s on a second run) and spoke of the result before answering `end_turn`. No reply of agy's own came after a prompt's answer. Fixture `1.5.26/turn-background.jsonl`. Through the driver (antigravity.midturn.live.test.ts): running → watching → running → idle. |
| A host line mid-turn (Gemini F) | 2026-12-10, through the driver: taken while a `sleep 6` ran, followed in the same turn; with no turn open, refused and nothing sent. |
| Resume after a kill | The child killed with SIGKILL; `session/resume` took and the thread kept what it was told. |
| `/compact` | `compact` is in `available_commands_update`; a manual compaction started and ended with 10,958 tokens before and 12,484 after, in 7.7 s. |
| Skills | `available_commands_update` lists the skills store's skills through the profile's link (council, sol-loop, grill-me among them). |
| A Work turn (G13) | A fenced chat in a Work workspace answered as asked. |
| The checklist on the board | 2026-12-09, the `plan` check: a turn asked to keep a two-step list ran `update_steps` three times (and repeated the steps on each call's closing frame — the repeat makes no second row), each change reached the thread as an `update_plan` tool call, and the host's own tally — what the board, the master and the phone read — ended `{done: 2, total: 2}`. This check runs a scratch server from the working tree (`TEMP_CODE_AGY_LIVE`) with the box's signed-in profile linked in as a real directory of symlinks (`profileSlots` skips a symlinked slot), since a running host proves only its deployed code. Run file `<proof>/runs/plan.json`. |
| agy's own subagent | 2026-12-10, `acp-capture.ts --subagent`: `invoke_subagent` is a `tool_call` of kind `other` that ends `completed` at once and asks nothing; the subagent's `run_command` came on the thread's own session id with call id `<subagent conversation id>:call_…`, and its permission ask too. With Docket's hook in the profile's `config/hooks.json` the call ended `failed` with "tool call denied by pre-tool hook: " and the reason, no subagent ran, and Gemini said so. Fixtures `1.5.26/turn-subagent.jsonl`, `turn-subagent-denied.jsonl`. |
| A quota or auth failure | None happened. |

Fixed from what it showed: the unused group's 1970 reset counted as a reset
(`resetOf`, antigravityUsage.ts); an app tool's call named as a shell call, its
arguments buried under `Arguments` (`agyMcpName`, `toolInput` in
antigravityProtocol.ts).

Still unproven:

- An approval card answered by his press, and Full access answering by itself, on
  a live thread: Away answered first in the 2026-12-09 runs. The fake proves both (`turn-mcp.jsonl` holds
  the real ask).
- A real 5-hour or weekly limit, a 503, and `agy usage`'s signed-out words
  (`SIGNED_OUT` and `usage-signed-out.json` are a guess).
- `logout` forgetting a real sign-in.
- On a Mac: the Keychain left alone, no browser opened, and whether the fake
  `SSH_CONNECTION` is still needed.
- Two accounts side by side. No proof may rotate between two real accounts.
- A question (`interaction_` ids) and the thinking level set for a turn. (The
  `update_steps` checklist was proven 2026-12-09, "The checklist on the board"
  above; an edit's diff, all four edit shapes and a failed command 2026-12-10,
  `acp-capture.ts --edit`, fixture `1.5.26/turn-edit.jsonl`.) No real delete or
  move call has been seen.
- `-32002` for a session agy does not have, and `session/load`'s replay.
- `_meta.antigravity.systemPrompt.append` reaching the model.
- Images and PDFs; the session log (`steps`, error type 17); a reply agy starts by
  itself after a prompt it answered with a command still running (1.5.26 holds
  the prompt instead); a long app tool call; a skill followed by pointer.

## The slices and who builds them

Slice numbers are the report's §4 table.

| Thread | Slices | What |
|---|---|---|
| G1 | 2 | The provider id everywhere, the offered gate, the placeholder driver, the bridge list from the catalog |
| G2 | 1, 1b, 4 | Find and run `agy` on a host, its ports kept private, per-account profiles; feeds `installed` |
| G3 | 3 | The Aliax service that holds no secret |
| G4 | 6 | The ACP driver over `agy acp` |
| G5 | 5 | Google sign-in and sign-out through `agy acp --login`; feeds `signedIn` |
| G6 | 12 | The phone |
| G7 | 7 | App tools over HTTP MCP |
| G8 | — | A live proof with a real Google account |
| G9 | 8, 9 | Models and quota from `agy`'s own output |
| G10 | 13 | Prompts, skills, notes and ETA |
| G11 | 10, 11 | Switching accounts and the desktop UI |

| G13 | 14 | Work threads, fenced |

A real Work turn ran fenced on the box on 2026-12-09 ("Live proof").
