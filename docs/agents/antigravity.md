# Antigravity: Google's `agy` as a provider

Google's Antigravity CLI is provider `antigravity`. Docket starts the
unmodified `agy acp`, one child per thread, and speaks ACP to it over stdin
and stdout. Google's binary does everything that touches Google, and that
includes holding the account's token. The plan and its reasons are the
report `.temp-code/reports/UIdcmI7vJBAi.md`.

The rules from Google's terms (report section 1), which no change trades
away:

1. Docket and Aliax never read, hold, copy, sync, log or send a Google OAuth
   token. No secret in the vault for this service, ever.
2. Never call `cloudcode-pa` or any Google endpoint from our code.
3. Never sign in to a Google account from a test, and never touch the real
   `~/.aliax` vault from one.
4. The provider stays out of his sight until `agy` is installed and an
   account is signed in on that host.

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
