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
- `HarnessIcon` draws nothing for it until G11 adds the mark.
- `BUILT_IN_DRIVERS.antigravity` is `antigravityPlaceholderDriver`
  (drivers/antigravity.ts), which refuses every start with
  `ANTIGRAVITY_NOT_BUILT` ("Antigravity is not built yet") until G4 replaces it.
- The CATALOG row has no models; G9 adds them. It is not in
  `PROBED_PROVIDERS`.

## Accounts

aliax-core holds the service `antigravity` (pinned at 661030a, its
`src/adapters/antigravity.ts`). It is runtime owned: agy keeps its Google
sign-in in its own profile folder on the host that signed in, and the vault
keeps only rows that name and place each account.

- **A row** (`vault.StoredProfile` under service `antigravity`):
  `name` `<slot>@<host>` (`antigravityRowName`), `accountId` the slot (the id
  Docket gave the account's profile folder), `nickname` the label he reads,
  `email` only when agy reports one (unproven until the live proof, so the
  label must read alone), `host` the `env_…` id of the host it is signed in
  on, `color`, `tier`, and `quota` (`{at, windows}`, the last read agy gave).
  There is no secret file, ever.
- **One row per account per host.** `saveAntigravityAccount({slot, label,
  email?, tier?, color?})` writes this host's row (it refuses when the host
  has no environment id); `antigravityAccounts(host)` lists one host's rows.
  Routing (G11) picks only rows whose `host` is the thread's host.
- **Quota** comes only from `agy usage --json` run on the row's host.
  `recordAntigravityQuota(name, windows)` keeps it, and refuses a row of
  another host. `accounts.usage`/`usageOf` return the stored read and never
  poll; the adapter's own `usage` reads nothing.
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
  (`devices/given.ts`, `devices/giverDevices.ts`) leave `antigravity` out;
  wiring the notices into a sync leg is G11's.
- **Limit text** (`limits/text.ts`, provider `antigravity`): a 5-hour window
  (`'5h'`), a weekly window (`'weekly'`), a model group's bucket
  (`{model: '<group>'}` from "limit reached for Gemini Pro"), and capacity
  or 503 as transient.

A pin bump of aliax-core changes the code-only base: his Mac takes it only
with a signed release.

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

Work threads (slice 14) wait for a fence proof and have no thread yet.
