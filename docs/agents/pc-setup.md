# Setting up a computer from the giver

The plan is .temp-code/plan-d9AVYMURpw9s.md. This page says what is built.

## The trust boundary

- **Trusted with his accounts:** the giver (his Mac) and the box. The box
  already holds the static tokens, refreshes Codex and add-on grants and runs
  his threads.
- **Defended against:** a given computer (a PC, a second Mac, or a key
  stolen from one), a leaked setup link, a replayed or reordered message, and
  the phone and relay lanes. None of them can gain an account they were not
  given, plant one anywhere, or keep one past Stop or Remove at their next
  contact, and none can make two computers refresh one grant.
- **Not defended:** a token copied off a given computer's disk while it was
  given, or held by a computer that never makes contact again (the 30-day
  lease bounds the second).
- **Accepted (final review H2):** a device key holds operate and approve, so
  a given computer's proved sockets run box threads, Work and Files like any
  client key: it is trusted like a shell on the box, and Stop takes back its
  accounts but not that reach. The owner works from the laptop in his
  box-held Purdue workspace and chose this.

## The giver and the caps (M2)

- `give` (src/shared/capabilities.ts) is credential control over other
  computers: introducing an account (`accounts.push`), handing one off and
  settling it (`accounts.confirm`, `accounts.released`), withdrawing one
  (`accounts.removed`) and a pull with `takeOver`. `admin` never implies it.
- No key row stores `give`. The box keeps one giver record (settings row
  `devices.giver`: key id, device identity, name; src/main/server/devices/giver.ts),
  and a principal acts with `give` while its key is that one and live
  (`Givers.withGive`, applied at the listener's gate).
- **The cut-over.** The first boot of this build stamps `devices.upgradeAt`
  and ends every open pairing offer. The Mac's desktop calls
  `devices.claimGiver` on each box link before it syncs: the box accepts while
  no giver is set, and only from an admin key made before the stamp. Repeats
  from the giver answer ok. A PC never claims. Only `tc-local
  devices.setGiver '{"keyId":"…"}'` on the box moves or clears it (a press in
  /ui would let any admin key take it). setGiver names a key with no
  identity; that key's first claim fills it in, or no letter it signed would
  verify. An isolated proof names its stand-in giver the same way
  (scripts/e2e-accounts-sync.ts); an isolated instance with
  `TEMP_CODE_BUILD_PLATFORM=darwin` claims as a Mac's desktop does.
- **Upgrade order.** A box with the cut-over refuses pushes from a Mac
  without it; both sides ship in one release.
- **A computer's kind** (G1, B1): `devices.kind` (`give`) marks a bound
  computer given, one of his own (`own`) or managed (`{by, sector}`) on the
  box's binding; the giver's `ComputerRow.kind` mirrors the answer. No key
  sets its own kind. See several-computers.md "Kinds of computer" and "One of
  his own computers" below.
  A managed one (G2a) is fenced: no accounts, nothing of his copied, no
  thread started there from afar, its Work rows granted back for its
  sector only (several-computers.md "A managed computer").
  A computer linked on an old full key (the Purdue PC) becomes one with
  the giver's press, Change to a managed computer… on its page: the box
  swaps that key for a device key over the link it already holds, and the
  computer is kept here with no accounts (several-computers.md "A full key
  swapped in place").
- `device` is a given computer's key. Its admin-tier calls are the
  `DEVICE_METHODS` allowlist; `DEVICE_REFUSED` is refused whatever else it
  holds; operate and approve work as on any key, so the PC's window runs box
  threads (its sockets prove through `devices.ticket`, below). `capabilityRefusal` is the one check, at the listener and on
  relayed lanes. `peers.ts` opens links for admin or device keys
  (`opensPeerLink`).
- Each install has a device identity (Ed25519 to sign, X25519 to be sealed
  to; src/shared/devices/keys.ts), made on first need and kept in its own
  vault as the bare secret `addon/~device-identity`, never synced
  (devices/identity.ts).

## One of his own computers (B1)

His own Macs and PCs (the 16-inch, the mini, the gaming PC) join by the setup
link like any given computer, keep the device key and its binding, and the
giver marks them `own`. Nothing tests the platform: a PC is made `own` the
same way.

**What `own` may do.** Everything an admin key may do on the box, less a deny
list (src/shared/ownCaps.ts). `OWN_ALLOWED` names every admin row it may call
and `OWN_DENIED` every one it may not; `ownCaps.test.ts` fails on an admin
row in neither, so a lane that adds one decides. Denied, whatever cap the row
needs:
- every row of `DEVICE_REFUSED` (LifeOS tokens, the Linear token, add-on
  grant writes, `accounts.refreshLocal`) and the sign-ins on the box
  (Antigravity's, Frame.io's): a sign-in made on his own computer is the
  giver's to give ("A sign-in from one of his own computers" below);
- every `remote.*` admin row: keys, pairings, sessions, the listener;
- the box's deploy and its own machine: `host.deploy`, `host.log`, its name,
  switches and caps, its profiler, public origins and Windows VM (`mayAct`
  gives `own` nothing to manage on the box);
- `devices.claimGiver`; every `give` row (`devices.kind`, `devices.remove`,
  `devices.activate`, a pull that takes a grant over) and `devices.setGiver`
  (local), since `own` never holds `give`;
- the giver's hold on harness config (`harness.take`): his press at the giver
  alone. Since lane C3 an `own` computer sends and takes harness config
  (`harness.manifest`, `.file`, `.commit`, `.pull`, `.pull.file`; docs/box.md
  "Harness config: newest file wins, through the box");
- the Work rows whose pillar asks for admin itself: the outbox's grants and
  auto-approve (they send in his name with no press), a job's links, mail's
  waiting rule;
- model tests' writes (`tests.tasks.set`, `.remove`, `tests.settings.set`,
  `tests.run.start`, `.stop`, `.skip`, `.remove`, `tests.judge.set`,
  `tests.reveal`): a task names commands the host runs and a run spends his
  limits, so each is his press at his window or a full client key of his
  ([model-tests.md](model-tests.md)). Its reads stay open.

Rules, skills, add-on rows, defaults, plans, reviews, project settings, the
order of computers (`hosts.set`, the release Mac with it), looks, memory,
Away, linked projects, thread moves and code-only updates all pass. An `own`
key reads the box's files as his own desktop does (`ownerReader`,
remote/ownerReads.ts). The deny list is one list for every host and keeps the
box's own machine; what one `own` computer may set on another (its keeper, its
name, its caps) is plan one's manage table, asked in its place on a relayed lane
(several-computers.md "Managing another computer").

**Where it lives.** Never on a key row: `normalizeCaps` drops it. The box
adds `own` to a device key's principal while that key's binding is live and
of kind `own` (`DeviceBindings.ownKey`, `RemoteAuth.setOwnKey`), as `give`
is added to the giver's key. When `devices.kind` turns it on or off, the box
closes that key's sockets with `KIND_CHANGED_CLOSE` (4020) and they open
again under the new caps. Remove ends the binding's life, and with it `own`,
at once. A relayed lane carries it to the far host as `own: <envId>` beside
the caps, never in them (`relayPrincipalOf`), so a host from before B1 reads
the lane as the given computer's it also is. The far host marks the lane
(`ownLane`, its computer as `provedEnv`) and gives it `own` only where it is
one of his own itself (relayServe.ts): on the giver the lane is the device key
it is, never his desktop, so it reads no file outside the app's roots there.
The box asks too: a lane from an `own` computer reaches nothing on a computer
it binds as given or managed, or one on an old full key, whatever that
computer believes of itself (`HostRelay.ownLaneRefusal`).

**What the computer is told.** Each manifest the giver signs says the kind
(`extra.kind`), and an `own` one carries the giver's Mac-bridge choices for
the box (`extra.bridge`: policy, show running, the three caps, its apps; not
the shared folders, whose paths are the giver's). The computer keeps the kind
(`GivenComputer.isOwn`, `givenHost.own`) and takes each choice only where it
stores none (`takeOwnBridge`, remote/linkDefaults.ts), so a change made there
stands. A manifest that says given or managed takes back what it took, where it
still holds the giver's value (`dropOwnBridge`). The keeper's default reads the
same word (`storedKind`), and so does a far clone (`givenCloneRefusal`,
projectLinks.ts: one of his own clones when asked from afar, a given one only
on its own word). On that word it takes code-only updates from its box (code-only-updates.md),
and its screen is watched from his other windows as his desktop's is, until
its own switch is off: the watch rule (S1, shared/video/watchRule.ts) takes it
as `own`, not given (`actsAsGiven`, index.ts `watchSelf`), and its
`computer.video.remote` switch starts at "my computers". A Mac has no LifeOS install step; its setup is the
same steps.

**The giver's fence.** A request from an `own` computer relayed through the
box to another host asks `mayAct('own', <this host's kind>, verb)`
(`ownFenceRefusal`, devices/hostRules.ts): an operate row is `command`, an
admin row `manage`, an approve row `answer` (an ask's answer, a send or a
decision in his name, a full-access start). Another `own` computer takes all
of them and reads; a given or managed one takes nothing, reads included; the
giver reads and takes `command` only once he turned that computer on there ("Starts threads on this Mac" on its page,
`devices.setOpen`, off by default, closed again when it stops being `own`),
and never `answer`: his asks are answered on that Mac or his phone (and, for an
ask of the Mac bridge, from another `own` computer's window only when raised on
another `own` computer: several-computers.md "Asks answered from afar"). An admin
row never reaches the giver from an `own` computer: there its lane is the
device key it is, refused every admin row but `DEVICE_METHODS`; a row of the
manage table reaches it only once he turned that computer on here
(`manageRule`), and the Mac bridge's policy rows never do. A box thread an
`own` window started that reaches the giver through the bridge is lane E4's
to fence by its asker. Watching the giver's screen is not the fence's: an `own` computer watches it, and takes it
over, only once he turned on "Watches this Mac's screen" for it there (`devices.setWatch`, the line under "Starts
threads on this Mac", off by default, closed again when it stops being `own`), and under the giver's own watch switch
(live-video.md "Who may watch").

**The screens.** The setup link's dialog asks the kind: Given, One of my own
computers, or Managed by someone else (who, and the Work job it serves);
Allow sets it on the box. On the giver, the computer's page says its kind
once, in its "Set up from this Mac" section, with Change…, and for an `own`
one the fence's switch and, under it, "Watches this Mac's screen".

**Who may command whom** (plan one's table; `mayAct` rows in src/shared/computerKind.ts, the manage table in
src/shared/manage.ts, several-computers.md "Managing another computer"):

| | the giver | `own` | given |
|---|---|---|---|
| Key to the box | admin + give | device + own | device |
| Give, stop, remove accounts and computers | yes | no | no |
| Edit rules, skills, add-ons, defaults, project settings; memory; Away | yes | yes | no |
| Start threads on other `own` computers, through the box | yes | yes | no |
| Start threads on the giver | — | once he turned that caller on there | no |
| Change settings of other `own` computers (the manage table), a managed one's name | yes | `own` ones | no |
| The same on the giver | — | once turned on; never its Mac bridge | no |
| See another computer's rail, load, settings | yes | yes | no |
| Mint or revoke keys, deploy the box, move the giver | yes | no | no |

**What a stolen `own` computer can do until Remove**: all a given computer
can, plus write what every thread reads (skills, memory, rules, add-on rows),
the giver's threads among them, and run threads on his other `own`
computers. It cannot mint or revoke keys, take `give`, deploy the box, move
its listener, read LifeOS tokens, sign anything in (it can offer the giver a
sign-in, which lands only on his press there), or start anything on the
giver he did not turn it on for, answer an ask there, or read the giver's
files. Away is one state across his computers, so an `own` window can turn it
on, and Away allows approvals on every computer, the giver's among them: a
stolen `own` computer can do that until Remove. That is why `own` is for his
own computers only. **Known limit:** a master on an `own` computer cannot deploy the box;
masters that deploy run on the box or the giver.

**Tests and proofs.** shared/ownCaps.test.ts (every admin row named, every
denied row refused), devices/binding.test.ts, giverDevices.test.ts,
given.test.ts, hostRules.test.ts, setup/setupLink.test.ts,
remote/linkDefaults.test.ts, contract-relay.test.ts, the dialog's and page's
dom tests; `bun run script:e2e-several-hosts` (scripts/e2e-several-hosts.ts,
`--win` for a PC in the rig) joins a computer by the real link as `own` and
checks every row, the fence and Remove.

## A sign-in from one of his own computers (D4)

A one-year Claude token, a Muse login or a Meta key he signs in on one of his
own computers reaches every computer after one press on the giver. The giver
stays the one computer that gives.

- **The key.** Each manifest to an `own` computer carries the giver's seal key
  (`extra.offerTo`, giverDevices.ts), signed with the manifest; the computer
  keeps it and every account the manifest named (`GivenState.offerTo`,
  `named`). A key from the box is never used, so a box that lies cannot
  redirect an offer.
- **The offer** (shared/devices/offer.ts). `GivenComputer.offerOwn` (given.ts),
  on link up, after a manifest and on every vault write: each static row of
  its own of `claude-code`, `meta` or `muse-code` that the newest manifest
  does not name, that is no given row, and that it never offered (the setting
  `devices.offeredOut`), is sealed to the giver (the account as aliax-core's
  Transfer, Claude's blob cut to the given fields) under its own key label
  (`tempcode device offer v1`) and signed by its device key. Its id is a hash
  of the computer, service and account (`offerId`), so a post sent again is
  the same offer. Offers are sealed under the apply lock and posted outside
  it. A grant with a refresh token is never offered: two computers would
  refresh one grant, or the one that made it would be signed out. An offer
  the box refuses is passed over and a link that fails ends the round; both
  are tried again at the next trigger. Each account is offered once: one he
  declined, or one the box let go after 30 days, is not offered again. Remove
  and Start fresh forget the record.
- **The box** (devices/offers.ts, table `device_offers`). `devices.offer`
  needs `own` at the gate (OWN_ALLOWED; not a DEVICE_METHODS row, so a given
  or managed computer's key is refused there), a proved socket, and a live
  binding of kind `own`: the store refuses any other kind too. It checks the
  signature against the binding, that the offer names its own computer, was
  issued in the last 30 days and is sealed to the giver on file, 64 KB, and
  at most 8 waiting per computer; then the giver's sockets hear
  `device-offer`. It never reads the account. Offers go after 30 days, and at
  once when the computer stops being a live one of his own (`devices.kind`,
  `devices.remove`, the hourly sweep). `devices.offers` (`give`) lists them, and
  with `done` lets one go.
- **The giver** (devices/giverOffers.ts). `devices.computers` (local) answers
  the offers beside the computers, each opened with this Mac's seal key and
  checked against this Mac's list of its computers (`setKind` refuses a box
  that answers another kind than his press; the box's `device-kind` news, G2a,
  updates it too):
  set up from here, active, `own`, signed by its device key; the box's id is
  the signed one; issued in the last 30 days; not answered before (the setting
  `devices.offersAnswered`, kept 30 days); no refresh token; the token names
  the account its label claims (`tokenIdentity`: a Meta key and a Muse login
  name it in themselves, a Claude token by the account record it was minted
  with); and no account or email of it on file. One that fails goes. Each
  window holds a toast, "Add Mac mini's sign-in to all computers?", "Claude:
  him@…", with Add and Decline (chrome/ComputerOfferToasts.tsx), read again
  on `device-offer`, which this Mac sends its windows when the box tells it,
  after an answer and when the box link comes up. Add (`devices.computer` with action `add` and the offer, or `decline`)
  checks again, then saves the account as this Mac's own sign-in, a local
  vault write of the given fields alone (`givenBlob`): the account sync
  carries it to the box and the manifests to every computer, as any account;
  a computer whose accounts he picked (L2) takes it into its pick
  (`pickEverywhere`), so "all" holds there too.
  It never lands over an account or email on file; a name taken gets " (2)".
  The computer that made it keeps its own row (`ownMatch`).
- **Two new request methods.** `devices.offer` and `devices.offers` are new;
  the giver's read and press ride `devices.computers` and `devices.computer`.
  The request union sits at TypeScript's size limit (TS2590), so a new method
  is a cost.
- **What a stolen `own` computer can do** here: offer up to eight sign-ins a
  time. Nothing lands without his press on the giver, which names the
  computer and the account. A Claude token's true owner shows only when it is
  used, so a toast he did not expect is one to decline.
- Tests: shared/devices/offer.test.ts, devices/offers.test.ts,
  giverOffers.test.ts, given.test.ts ("a sign-in of its own offered"),
  giverDevices.test.ts, shared/capabilities.test.ts,
  ComputerOfferToasts.dom.test.tsx; the leg "a sign-in on one of his own
  computers reaches the giver on one press" in scripts/e2e-given-computer.ts
  (written, not yet run).

## Accounts on many computers (M2)

- **One admission check** (devices/admission.ts) on every receive path (the
  giver's push, a pull's answer, a rotation push, askOwner, a takeover) and
  on the box's export: the exact service and account id (an email that names
  another row is refused), only a row on file under the peer policy, no
  refresh token unless it is a handoff where one may arrive, and on a given
  computer only what its manifest names, by kind and owner.
- **Handoffs** go between the giver and the box only (`give`). Each has an id;
  its release or confirm must name the id and the grant's refresh
  fingerprint, else `stale`. Each side keeps its half in a settings row
  (`accounts.handoff.`, `accounts.released.`, `accounts.taking.`) so a restart
  settles it. The sender's `accounts.released.` record is written before any
  token is stripped, on a push and a takeover; a confirm that matches it
  finishes what a crash left (the strip, the owner) and answers ok, and a
  confirm with no matching record is no release outside the legacy stretch.
  Neither side hands out the grant its CLI is signed in with, and
  a lineage check that fails counts as that grant. The check runs again
  under the handoff lock on the exported grant (a push falls back to an
  access copy); aliax-core's `liveFingerprint` answers null only for a
  confirmed absent login and throws when the store cannot be read.
- **Withdrawal.** The giver deleting a copy another host refreshes names
  that host in the removal (`withdraw`), keeps it in `accounts.withdrawals`
  and sends it first at every sync until that host answers. The host it
  names drops the grant, ends any handoff of it and leaves a tombstone, so
  its copies go too. Only `accounts.removed` (give) carries it; a pull
  answer's tombstones never withdraw; the host's CLI sign-in is kept.
- A new account never takes a storage name a row on file has, in any case
  (`name-taken`).
- **His pick per computer** (lane L2). The giver's record of a computer keeps
  his pick of the accounts it holds (`picked`, `service:account`; none kept is
  every account this Mac can give, later ones too), set on the giver alone with
  `devices.setAccounts {envId, accounts}` (local) and sent at once:
  `grantsFor` leaves out an account he did not pick, so the next manifest takes
  it off there, as a Stop does for all of them. A managed computer holds none
  of his accounts and takes no pick (G2a; `ACCOUNT_PICK`, src/shared/syncPolicy.ts).
  Withdrawals, tombstones, Stop and Remove are outside the pick and go as
  before.
- **Every host decides for itself.** A relayed lane's principal carries
  `via`; its host runs only what RELAY_METHODS carries (devices/hostRules.ts).
  `work.lifeos.setToken` is local-only. On a given computer the LifeOS
  session and every credential method are refused to remote principals
  (`GIVEN_HOST_LOCAL`).

## The box's mailbox (M3)

- **Tables** (db.ts): `device_bindings` (one row per given computer, never
  deleted), `device_mail` (the queue), `device_state` (the newest verified
  letter, never swept) and `device_removals` (outlives the mail).
- **The binding** (devices/binding.ts). `devices.activate` (give) binds
  `{envId, keyId, identity, generation, name}` as `active` and turns the
  pending key's caps into `approve, device, operate, read`
  (`RemoteAuth.setCaps`). It refuses a retired env id, an env id bound under
  another key, identity or generation, the giver's key, a key with admin or
  give, and a key that binds another computer. The same binding again
  answers ok. The giver's sockets hear `device-joined`.
- **The proof.** A device key's socket asks `devices.challenge` for a nonce
  bound to that connection, then sends `peer.register` with `proof`: Ed25519
  by the binding's sign key over canonicalJson({nonce, from, keyId}). The
  nonce is spent on the try. Until a socket proves, it may call only those
  two methods (`socketRefusal`, at the gate in index.ts). A proved socket
  may ask `devices.ticket`: a ticket that carries its env id
  (`provedEnv`), so the socket it opens starts proved while the binding is
  live (`adoptProof`). The computer's window gets its box tickets this way
  (`remote.environments.ticket` → `GivenComputer.windowTicket`); a bearer's
  own `/api/ticket` proves nothing. A device key opens a relayed lane only
  with such a ticket (listener.ts). Its headroom lands under its proved env
  id (`speakerFor`). Any other key
  registering as a bound env id is refused, admin or not, and a device key
  may register only as its own env id, while active or stopped.
- **Letters** (devices/mailbox.ts). `devices.post` (give) checks the giver's
  signature first, then that the header names a bound computer (not pending,
  not retired; while removing, only its `remove` letter, which needs
  `devices.remove` first), its seal key and generation, a seq above the
  newest on file, and the 256 KB cap. The letter goes in the queue, every
  older row of that computer goes, `device_state` takes it, the binding
  takes its seq and kind (a `stop` makes it `stopped`, a `manifest` after
  one makes it `active`), and the computer's proved sockets hear
  `device-mail`.
- `devices.mail` (a proved socket) answers the newest letter from
  `device_state`, so a computer that crashed mid-apply reads it again;
  while removing, the `remove` letter and `{removal: {removalId}}`.
  `devices.ack` checks the computer's signature over every field but the
  signature, that its seq was sent, and that an ack of the newest letter
  names its id and header digest. It lands on the binding, empties the queue
  up to its seq and tells the giver (`device-acked`). `devices.list` is
  every binding.
- **The filter.** `admittedFor(envId)` is undefined for a host bound to
  nothing here, null for a computer that may hold nothing (not active, no
  manifest as its newest letter, or past the manifest's `leaseUntil`), else
  the manifest's grants. AccountSync's `admittedFor` dependency applies it:
  a pull from a given computer carries only access copies this box owns that
  a grant names (kind access, owner this box) and lists and tombstones only
  the named accounts; `account` and `accounts-removed` pushes to its socket
  follow the same rule. A given computer pulls as the env id its socket
  proved, never one it names.
- **Clients' Revoke** refuses a given computer's key, over HTTP and on a
  socket alike (RemoteAuth's `setRevokeGuard`, `revokeByOwner`): only Remove
  ends it, so it wipes and LifeOS is revoked. The box's own ends (a receipt,
  the sweep) call `revokeKey`. A retired computer leaves every workspace's
  `mayUseDesktop` for good (`WorkSettingsStore.dropHost`, on the box at
  retire and on the giver when it forgets the row), so the same install set
  up again reaches only what its new link names.
- **Remove** (devices/farewell.ts). `devices.remove` (give) writes a removal
  with a random id and sets the binding `removing` in one commit, and puts the key in
  farewell: its tickets go, its sockets (relayed lanes too) close with
  FAREWELL_CLOSE (4010), the calls out on its registrations fail
  (`PeerCalls.dropKey`) and its video streams end. Then its hooks run once
  (`FarewellHook`, one list later lanes add to): its setup record goes, and
  its threads waiting in line leave it here and on every other computer
  (`asker-removed`); the answer's `wrote` names what it last wrote that stays,
  which the giver's page shows while it leaves. A second Remove answers
  the same id and drops nothing more. From then the key reaches only `POST /api/farewell` (bearer):
  `{op: 'mail'}` answers its mail, and `{op: 'receipt', removalId,
  signature}` (the device key over canonicalJson({removalId, envId}))
  records the receipt, revokes the key, retires the binding, empties its
  queue and tells the giver (`device-gone`). After a receipt the key is
  revoked, so a retry of it gets 401. The revoke mark, the key's revoke,
  the binding's retire (only under that removal's id) and its mail go in
  one commit. An hourly sweep does the same for a
  removal with no receipt 30 days on (FAREWELL_TTL_MS). Who is in farewell
  is read back from `device_removals` at boot, and a removal an older
  build left half written is finished there before any request.
- **Every route checks the binding.** `liveBinding(envId)` is true only for
  `active` or `stopped`; `mayRoute(envId)` is true for a host bound to
  nothing or a live one. A computer leaves every route at Remove, before
  its receipt: Work's `mayUseDesktop` as it is read (WorkSettingsStore, so
  Files reach and the Office tools with it), `ownerDesktops` for a new
  workspace, and the bridge (`PeerCalls.call`, `push`, `online`,
  `registeredIds`).
- A retired env id is never admitted again, so setting up the same install
  again needs a new env id. A `pending` row (a setup claim before Allow)
  blocks no route and no other key's registration.
## A given computer (M3)

devices/given.ts. A PC or a second Mac set up from the giver dials the box and
listens on nothing.

- **The pins.** Setup calls `pinGiver({giver, box, boxKey, generation})`. The
  giver's signing key, the box, the generation and the box's bearer key go
  into this computer's vault as the bare secret `addon/~device-pins`. The saved
  box environment keeps its routes, but its key leaves the settings row
  (`sealed`, read back through `sealedEnvironmentKeys` in remote/environments.ts;
  `addEnvironment` takes `sealed: true`). The settings row `devices.given` holds
  only what each letter changes: seq, lease, the given rows and their grants.
  A letter is opened against the pins alone. Pinning sets `givenHost`.
  "Is this computer given?" is asked of every remote request, so `isGiven` keeps its answer and stats the pins'
  file and its folder (`pinsStamp`): the vault, whose read takes a lock file, is read again only when they moved.
  Every change of the pins goes through `savePins`.
- **The link.** On link up to the box, peer.register carries `proof`: the
  device key's signature over canonicalJson({nonce, from, keyId}), the nonce
  from `devices.challenge` (MacBridge's `proof` dep; no other link waits).
  Then an owed ack goes, then `devices.mail`; a `device-mail` push reads the
  mail again.
- **Apply**, under one lock: deny markers (`devices.deny.<service>:<account>`)
  for every given row the letter drops, and the rows it will write recorded
  as given; then the vault: each dropped row by the drop sequence (held out
  of routing, `rebootOnAccount` ends its handles at their next turn, the row
  deleted, the gateway's credential cache cleared, its generation-tagged files
  deleted); each static grant saved, each access grant's profile added with
  the box as owner and no secret; the snapshot rebuilt; then the commit; then
  the signed `devices.ack` with holds, own and paused. A refused letter is
  logged by seq and reason alone. A crash before the commit re-runs on the
  same letter, which the box hands out again; a crash after it sends the owed
  ack at the next link up; deny-marked rows still in the vault go at start.
- **Admission.** AccountSync's `admitted` is the committed grants, less any
  deny-marked one and any that matches a row this computer refreshes itself.
  A late pull, rotation or askOwner never lands a dropped grant, nor
  anything past the lease; the lease timer, which wakes early past the
  longest timeout, waits again for the lease's real end. The box's
  tombstones and lists prune given rows alone, and a given row is dropped
  by its recorded name (a repair may relabel its account).
- **Own rows** (there before setup) are listed in the ack's `own` and never
  touched; a grant whose account is already an own row is not applied. A
  given row is never pushed, exported, handed off, deleted by hand or made the
  CLI's live sign-in (AccountSync `givenRow`, the Accounts page's switch).
  Its link to the box (a device key) pulls and never pushes. A given row a
  local sign-in took over (a grant this computer refreshes: not static, not
  the box's) is its own from then: no letter, Stop or Remove drops it, and no
  box copy of its account is admitted. A given row's name is free of every
  row's name in any case (Windows keeps such names in one vault file).
- **The lease.** Past `leaseUntil` the given rows join AccountsService's out
  list (`held`, also in `outMarks` for the gateway), and the Accounts page
  says "Paused since <date>, when <giver> was last in touch"
  (`AccountsSnapshot.given`). A newer manifest lifts it.
- **Tagged files.** A given Muse account's config dirs live under
  `muse-accounts/given/g<generation>/` (and `muse-work/config/given/…`), are
  never recaptured into the vault, and go with `removeGivenMuseDirs`. A
  dropped Muse account's handles end before its files go and the drop is
  acked, a turn in flight stopped first (`SessionRegistry.endOnAccount`),
  since Muse's serve holds the credential in memory; Claude and Codex reach
  accounts through the gateway, whose cache is cleared.
- **Remove**: a `remove` letter, or the box's FAREWELL_CLOSE and then the
  letter from `POST /api/farewell {op: 'mail'}`. Journaled in `devices.wipe`,
  part by part: setup's steps stopped and those under way waited for
  (`SetupThisPc.halt`), every given row and tagged file, TempCode's LifeOS
  sign-in, then `givenSetupHooks.removeSetupFolders` (M6) and
  `lifeosReaderOff` (M5). The Work sign-in and the reader go only when setup
  made them (`devices.setup.gave`, devices/setup/gave.ts: the digest of the
  token setup saved, signed out through the running session only while it
  is the token held; the reader only when setup's own LifeOS sign-in turned
  it on). A part that fails runs again a minute later and at the next start,
  and no receipt is signed until every part is done. The
  receipt (device key over canonicalJson({removalId, envId})) posted to
  `/api/farewell` until the box records it (a 401 or 403 means the box already
  ended the key); then the box environment, the pins and the identity.
  A computer away when Remove was pressed hears it at its next contact: the
  box answers its `/api/ticket` 401 or 403, PeerLink's `onRefused` makes it
  ask `/api/farewell` (`onRefused` → `farewellMail`), and the wipe starts on
  the letter, or on the removal id when no letter is there, or with no
  receipt on a 401 (the box ended the key). "Not in farewell" changes
  nothing; a pending key is never asked. `lifeosReaderOff` on Windows writes
  `read: false` into `%APPDATA%\lifeos\purdue.json` (lifeosInstall.ts). Start
  fresh on a locked vault (`vaultStartFreshHooks`) forgets the same way, with
  no receipt; it moves a migration's half-made set aside with the vault
  (vault.key.next, secrets.next, secrets.old), under aliax-core's
  `vault.key.lock`, refusing while a live process holds it. The last step of
  both clears setup's progress, codes and record. The box binding and the
  LifeOS enrollment stay until the giver's Remove: the vault that could sign
  for them is gone.
- **The activate letter's codes** are saved before its seq is committed; a
  save that fails fails the apply, which runs again.
- A new generation drops every row the old one gave and every deny marker.

**A copied computer.** A computer whose data folder came from another machine (a disk image, Migration Assistant, a
restored backup) is asked at its first launch, before its vault or server opens: Make This Its Own Computer sets
everything copied aside and opens the setup screen, so it joins by its own setup link; or Quit. A given or managed
computer's box key is sealed in its vault and cannot be read on the copy, so it is offered nothing else, and a
managed computer Purdue reimaged reads as a new machine and is set up again. The account is
docs/agents/several-computers.md "The copy's choice".

## The setup link (M4)

- **The link** is `<box origin>/setup#v1.<code>.<secret>` (shared/devices/setupLink.ts):
  a box pairing code and 32 secret bytes. From the secret come the bundle key
  and the Ed25519 link verifier (`deriveLinkKeys`). `https://` only; `http://`
  only under the harness marker (TEMP_CODE_USER_DATA). The secret never reaches
  the box; no log line, error text, settings row or push holds the link, the
  code, the secret or a LifeOS code (setupLink.test.ts "never logged").
- **The giver** (devices/setup/makeLink.ts, `devices.setup.make`): seals the
  bundle `{giver, box, items, workspaces, seeds}` (the seeds are the Work switch alone) with the bundle key, mints a
  setup pairing on the box (`remote.pairings.create` with `setup`, give), and
  keeps the secret in its vault (`addon/~setup-<pairingId>`) until the link is
  used, cancelled or ends (the sweep). `devices.setup.links` lists the open
  ones and those waiting for Allow.
- **The box** (devices/setupPairings.ts): a setup pairing has the pending caps
  and 15 minutes, and the `/api/pair` exchanges refuse it. `POST
  /api/setup/peek` answers the sealed bundle, `/challenge` a challenge of its
  own for each ask (16 live per code, in a rate bucket apart from the
  claim's), `/claim` checks the verifier's signature before anything is claimed,
  then the device's; then one transaction claims the code, mints the
  `pending` key, stores the claim and a `pending` binding, and the giver hears
  `device-joined {envId, pairingId}`. Every setup request counts against the
  address and the code (auth.ts's failure limiter). `/status` (the key's
  bearer) says `pending` or `active`. `GET /setup` is a static page with no
  script. A lost claim reply: the same device and identity, signing a fresh
  challenge asked after the claim, get the same key id under a new secret
  (the answer names the claim's own challenge, for the words); the box never
  keeps a token to hand out twice, and only while the claim is pending, the
  link open and the claim under five minutes old. The claim's own body
  replayed re-keys nothing, before Allow or after. While a claim may be
  recovered, `/peek` answers with the claimer's public key, so the PC that
  lost every reply goes on from the same link and another computer hears
  "used". A claim
  never binds the box's own env id, one it saved, or one registered under a
  key that is no device's (`taken`). The re-key checks the binding again
  after its hash, so an Allow that lands meanwhile is never re-keyed. Setup
  requests follow no redirect, the bundle's box origin must be the pasted
  one, and the box is saved only under the id the bundle pinned
  (`addEnvironment`'s `expectId`). A claim under a new identity for an env
  id whose removal waits on a receipt (Start fresh) ends that removal at
  once (`Farewell.finish`) and binds at the next generation. Cancel
  (`remote.pairings.revoke`) and the link's end take the pending
  key and binding with them in one commit; a retired row the claim replaced
  comes back. `devices.activate` asks `taken` again and commits the binding
  and the key's caps together.
- **The `pending` cap** reaches `/api/setup/*` alone over HTTP, opens no
  socket, and `capabilityRefusal` passes it only `devices.mail` and
  `devices.challenge`. `admin` never implies it. `devices.activate` makes it a
  device key.
- **Finding a claim.** The giver asks the box for the claim of each open
  link at the box link's next up, on a window's read and each minute, so a
  `device-joined` push it missed still raises Allow.
- **Allow** (`devices.setup.allow`): one attempt per link, written to the
  link's record before its first await: a second Allow is refused, Cancel
  waits for it and, once the computer joined, answers no; the enrollment
  LifeOS minted is on the attempt before the computer row; an attempt a
  crash cut short runs again at the box link's next up (`resume`), owing a
  revoke for an enrollment whose codes were lost. The giver checks the claim from
  `devices.setupProof` with the verifier its secret makes (an identity the
  box swapped in fails) and the device's signature, then shows the three
  words (`setupWords`, the same on both screens) in a `device-allow` push. On
  Allow: `devices.activate`, the computer kept with its `activate` letter (the
  box, the giver, and LifeOS's codes from `mintEnrollment` when given), the
  computer added to each chosen Work workspace's `mayUseDesktop` (here or over
  the box link), the secret deleted. The first manifest waits for the
  activate letter's ack (`firstManifestAfterAck`, `acked`), so it never
  supersedes the letter that carries the codes. Remove revokes those LifeOS
  enrollments through this Mac's Work session; one that fails stays owed in
  `devices.enrollments.owed`, past the box's retire, and goes again each time
  this Mac's Work reaches LifeOS (`revokeOwed`, `lifeosConnectedHooks`).
  LifeOS lets any live, all-sector, non-enrolled TempCode or app session of
  the owner revoke, so a re-paired Work session can. The debt is written
  before the box hears Remove. `auth:enrollCreate` and `bots:mint` from a
  TempCode session need its own device token beside the JWT
  (`LifeosSession.localProof`), so a JWT a remote window holds mints nothing
  lasting (bots:mint enforces it once LifeOS's `f02-enforce-bots` lands,
  after a TempCode release that sends it). A given Claude grant carries only
  `keychain`, `oauthAccount` and `tokenKind` (`givenBlob`, after aliax-core's
  `forTransfer`): never the desktop app's session cookies. An activate, stop or
  remove letter is saved sealed with its state and seq before the box is
  asked (`unsent`), and posted again
  at the box link's next up and on Retry (`catchUp`), which also releases the
  first manifest when the box holds the activate letter's ack.
- **The giver record follows a re-pair:** once its key is revoked, a claim
  from a new admin key with a proof by the giver's identity
  (`giverMoveBytes`) moves it.
- **A removed install set up again** comes back only under a new identity at
  a higher generation (binding.ts `readmits`); the box gives the claim
  `nextGeneration`.
- **The computer being set up** (devices/setup/useLink.ts): `devices.setup.peek`
  opens the bundle and moves nothing; it refuses a link while this host is
  set up (another giver or box, or the same) and a box already saved here
  with its own key. `devices.setup.start` claims, pins the giver and box with
  the pending key (given.ts `pinGiver`; the key lives in the pins alone until
  Allow, when the box environment is saved sealed), then reports each step as
  a `device-setup` push: link, allow (with the words), accounts (the first
  manifest applied), lifeos (Windows only, `installLifeos` with the activate
  letter's `desktop` code), work (`signInWork` with the `tempcode` code),
  folders (`devices.setup.folders` → `addSetupFolders`). LifeOS's codes wait
  in the vault (`addon/~setup-codes`) until every step is done, with the
  Work redemption's `attempt`, saved before its first try: Retry sends the
  same one, and LifeOS answers a lost reply again for the same session
  (LifeOS 132f18c). The LifeOS step hands its code only to LifeOS 0.1.10 or
  later (`MIN_ENROLL_VERSION`, the first release that answers the enroll
  file): an older one is installed over from the checked feed, a feed still
  older fails the step in words, and the program run is where its folder
  really leads, never through a link out of the user's programs folder.
  `devices.setup.state` answers the steps and the words; the Work switch is set
  to the giver's. Themes and models are not in the link: they reach the
  computer as synced settings (appearance.md "On every computer"). A link that ends before Allow drops the pins
  (`GivenComputer.abandon`). No platform rides the flow: a second Mac gets the
  same steps less LifeOS's install.
- Accounts → Refresh on a given computer polls its own rows and never asks
  the box (`accounts.refreshLocal` is refused to a device key); the box's
  own sweep keeps the copies it hands out fresh.

## One checklist (plan two, M1)

One setup record a computer on the box, the same checklist on both computers (plan
CX-KHTVYn5-u, "One-stop setup").

- **The rows** (src/shared/setupRun.ts `runRows`): the link steps above, then Kind
  (what the giver's newest manifest said, `storedKind`), a row a synced kind for its
  first round (`sync:<kind>`, from this computer's own `SyncStatus` records with a
  state but off: done once a round went through, failed on a failure, a refusal or a
  conflict), then from its own Ready for work read: Tools (bun, node, git, gh), GitHub
  sign-in, Accessibility and Screen Recording, Checkouts, Kept running, and last Ready
  for work, which counts only the checks no row above names. A given or managed
  computer has no Tools, GitHub sign-in or Checkouts rows. A row is waiting, working,
  done, failed (its reason), `needs` him at that computer (its line says where to
  click) or skipped. The run is done when every row is done or skipped. A row whose
  readiness rows still need a fix that works from afar names those checks in `fixes`
  (Tools the missing tools that have Install, GitHub sign-in `ghAuth`, Checkouts, Kept
  running): their names alone, never a fix's params (Clone all's projects are long), so the
  record stays small and an older reader drops the field; a row from before it has none.
- **The computer** (devices/setup/useLink.ts) folds the rows on each step, every 30 s
  while unfinished (`RUN_TICK_MS`; every five minutes once nothing moved for ten, `QUIET_MS`; every ten
  minutes while left), at boot (`resume`) and when a window reads `devices.setup.state` half a minute
  after the last fold, and at once after a fix runs there (`host.tools.install`, `host.gh.login` once
  it ends, `keeper.set`, `project.cloneAll` call `ReadinessReader.forget`, whose `onForget` publishes).
  When the rows moved it keeps them in its setup
  state (`devices.setup.state`'s `rows`; `done` is the checklist's), pushes
  `device-setup-run` to its windows, and once Allow made its key a device key writes
  the record to the box (`devices.run` op `put`). A fold that moved nothing writes
  nothing, but the record still goes once in ten minutes (`HEAR_MS`): the put's answer
  is how a leave made on the giver reaches the computer. Before Allow its pending key opens no
  socket, so the giver sees that part through the link's own Allow notice.
- **The box** (devices/setup/run.ts `SetupRuns`, the setting `setup.run.<envId>`):
  one method, `devices.run`, by `op` (one row keeps the request union small enough for
  tsc): `put` takes only the record of the env id the calling socket proved
  (`provedEnv`), for a live binding; `get` answers a device socket its own
  and the giver's key any or all; `leave {envId, left}` sets or clears
  `leftAt`, the computer its own, the giver any; no other key reaches them. A put keeps
  the first `startedAt` and the box's `leftAt`, and its answer carries `leftAt`, so the
  computer hears a leave or a pick-up made on the giver. Remove drops the record
  (devices.remove, and the binding's retire); each write tells the giver's sockets
  `device-setup-run`, which the giver passes to its windows. The row is in
  `DEVICE_METHODS` and `OWN_ALLOWED`.
- **The screens.** On the computer, the setup dialog draws the checklist
  (`ChecklistRow`, surfaces/settings/computers/SetupRun.tsx) with Retry and Add folders…
  on the link steps, a row's fix (`FixRow`) on a row with `fixes`, and a last row Leave setup: left, the first screen stays shut at
  launch until he picks it up (`SetupFirstRun`). On the giver, the computer's page has
  a Setup section (`SetupRun.tsx`, map row `pc.setupRun`) while a run is unfinished: the same
  rows read through `devices.setup.run` with the same fixes, and Leave; left, one row "Setup left, n of m
  done" with Pick up. Overview's sentence says "Setting up, 7 of 12" for that computer
  (`runLine`, lib/setupRuns.ts). The window's one local method is `devices.setup.run`
  (`read`, `list`, `leave`).
- **A row's fix** (`useChecklistFixes`, `FixRow`): the window reads each fix from that
  computer's `host.readiness` as it draws, and offers it under Ready for work's rule
  (`pressable`: a method of `READY_FIX_METHODS` this key `may` send), through Ready for
  work's own press (`useFixPress`, Ready.tsx): Install, Sign in (GitHub's card), Clone all,
  Turn on, in the mark's place, spinning while it works. Tools is one Install that installs
  each missing tool in turn, since one row reads best with one press; a tool it could not
  install says why under the row, by name. A key that may not, a computer out of reach or a
  failed read leaves the row its line and mark; while the read is out the press is a bone.
  A row that needs hands there (Accessibility and Screen Recording) has no fix, so no press.
  After a press the window reads Ready for work and the checklist again, and the computer
  has folded already.
- **Not yet.** The link carries the kind and the accounts tick; agent apps installed as
  steps are lane K2; the installers and setup over SSH are below ("From nothing").
- **Tests:** shared/setupRun.test.ts (a row's `fixes`), server/readiness.test.ts (`onForget`), devices/setup/run.test.ts (its own id only;
  dropped at Remove; picked up after a restart), devices/setup/useLink.test.ts,
  SetupRun.dom.test.tsx, UseSetupLink.dom.test.tsx, the Overview tests.

## Tools and the GitHub sign-in (plan two, M3)

For the giver and his own computers: bun, node, git and gh, and gh's sign-in, from his window or from afar
(plan CX-KHTVYn5-u, "One-stop setup").

- **The ways** (src/shared/tools.ts `toolWay`): only what needs no admin password runs. A Mac: bun by
  `curl -fsSL https://bun.sh/install | bash`, node and gh by `brew install` where Homebrew is already there; git
  (the Command Line Tools, `xcode-select --install`) and Homebrew itself ask for a password there, so they are listed.
  Linux: bun the same, the rest by Homebrew where it is, else the `sudo apt-get install -y …` line, listed. Windows:
  `winget install --id <id> --exact --scope user --silent …` for bun, git and gh (`Oven-sh.Bun`, `Git.Git`,
  `GitHub.cli`'s portable zip); Node's installer is per machine only, so `winget install --id OpenJS.NodeJS.LTS -e`
  is listed. The box keeps its own tools. Nothing runs under `sudo`.
- **`host.tools.install {tool}`** (src/main/server/hostTools.ts): one tool at a time, stdin closed (`NONINTERACTIVE=1`,
  winget's `--disable-interactivity`), up to 15 minutes; it answers `present` (already there), `installed` (its
  version), `listed` (the command that is his) or `failed` (the installer's last words). After an install the PATH
  children get is read again (`forgetLoginPath`; on Windows winget's `Links` and a per-user Git's `cmd` are on it) and
  so is Ready for work.
- **`host.gh.login {op}`**: `start` runs `gh auth login --hostname github.com --git-protocol https --web` there with
  no browser (`GH_BROWSER` a command that does nothing) and answers once gh printed its one-time code (`waiting`,
  with the code, github.com/login/device and when it runs out, 15 minutes); `read` says how it stands (`done` with the
  account, `failed` with gh's reason); `cancel` stops gh. After login, or right away if gh already has a
  github.com account, Docket runs `gh auth setup-git --hostname github.com` once. It discards the output.
  If setup fails, login still answers `done` with `gitSetupFailed`. Ready for work checks the helper again
  and offers Set up git on the same row. This press uses `start` again and skips the code card while signed in.
  Docket reads the code after a colon or in parentheses. gh 2.108 uses parentheses when it copies the code to the clipboard itself.
  gh keeps its token in its own store; neither the code nor gh's output is logged or kept past the sign-in.
- **Who.** Both are rows of the manage table (`manage`, src/shared/manage.ts `TOOL_ROWS`): the giver's window and his
  phone on his own computers, an `own` computer on another `own` one and on the giver once he turned it on there;
  never the box, a given or a managed computer. The computer refuses them itself when it is given, managed or the box.
- **The screens.** Ready for work's rows carry them as fixes (`READY_FIX_METHODS`): a missing tool with a user-level way
  has Install (a listed one says its command on its line, "Not installed. Asks for an admin password there: …"), and
  GitHub sign-in has Sign in, which opens the code on this window as a card (`GitHubSignIn.tsx`): the code with the
  time it has left, Open GitHub and Copy code; it asks every 2 s and closes itself once gh is signed in; a failure
  takes the code's place with Retry; Cancel stops gh. The setup checklist's Tools and GitHub sign-in rows carry the
  same presses ("A row's fix" above) and read again once one ends.
- **Tests:** shared/tools.test.ts (the command per platform; nothing under `sudo`), shared/readiness.test.ts,
  shared/manage.test.ts, server/hostTools.test.ts (a stand-in gh and installer), GitHubSignIn.dom.test.tsx (the card
  and both presses).
- **Proof.** Never on any of his machines or the box: a scratch user or home, or the Windows rig.

## From nothing (plan two, M2)

A computer with no Docket gets it, and opens on its setup link, in one step (plan CX-KHTVYn5-u, "One-stop setup").

- **The installers** (`scripts/install/`), release assets that `release-publish.sh` uploads with each release:
  - `install.sh`, a Mac or Linux: `curl -fsSL https://github.com/LandonDev/docket/releases/latest/download/install.sh | sh`.
    Because macOS uses bash 3.2 for `/bin/sh`, we brace every expansion before a non-ASCII character (`shellNames.test.ts` checks this).
    On a Mac (Apple silicon) it takes the zip latest-mac.yml names, checks its sha512 against the feed, checks the app
    is signed by our Developer ID team (`codesign -R`; the copy on the release is stamped with the team by the
    publish, `@DOCKET_TEAM@`) and says Gatekeeper's verdict (releases are not notarized unless `--notarize`), and
    copies it into `~/Applications`. On Linux (x64, arm64) it takes the box's `temp-code-out-1.0.N.tar.gz`, checks it
    with its `.sha256`, installs the app's dependencies with bun (bun installed for the user when missing; scripts
    off), lays in Electron at the locked version from Electron's release, checked by its SHASUMS256.txt, builds
    node-pty for it with `@electron/rebuild` (python3, make and g++ are needed; it names them and the apt line, never
    runs sudo), and writes `~/.local/bin/docket`. With no display (an SSH session with nobody at the screen) it
    installs and says to open Docket there.
  - `install.ps1`, Windows: `irm https://github.com/LandonDev/docket/releases/latest/download/install.ps1 | iex`.
    It takes the installer latest.yml names, checks its sha512 against the feed, runs it with `/S` (per user, no admin,
    `%LOCALAPPDATA%\Programs\Docket`), and fails by `throw`, never `exit`, so `iex` never closes his window.
  - Both use an install already there as it is, take the link from a file named by `DOCKET_SETUP_LINK_FILE` (read,
    then deleted), else `DOCKET_SETUP_LINK`, else a prompt that does not echo; none means install only. They never
    print the link and pass it to Docket alone, as `--setup-link=<link>`. `DOCKET_RELEASE_URL` (a proof's feed) and
    `DOCKET_NO_OPEN=1` are for proofs.
- **The app** (src/main/server/devices/setup/launchLink.ts): `--setup-link=<link>` (or `--setup-link <link>`) at
  launch, from a second launch (`second-instance`), and `docket://setup?link=<encoded link>` (macOS's `open-url`;
  Windows and Linux pass the address in argv). electron-builder.yml's `protocols` names `docket` in the bundle, and
  the installed app claims it (`setAsDefaultProtocolClient`, never in a test copy). Main holds the newest link; the
  server pushes `device-setup-launch` (never the link) and the window takes it once with `devices.setup.run` op
  `launch`. On an install linked already (a giver's pins, a setup under way, or any saved host: `SetupThisPc.linked`)
  the answer is a refusal in words that never hold the link. The first screen (`SetupFirstRun`) opens the setup
  dialog on the link and goes straight to its peek, so the dialog says "From <giver> at <box>" before Set up; a
  refusal stands as the paste field's error with the link in it.
- **Over SSH** (src/main/server/devices/setup/overSsh.ts, `devices.setup.ssh {target, link}`, local): on the made
  link, Set up a new computer has a row "Install over SSH" (user@host, Install). This computer's own `ssh` runs
  `curl … install.sh | sh` there with `BatchMode=yes` (its keys and agent; no password asked or kept),
  `ConnectTimeout=15` and `StrictHostKeyChecking=accept-new`. The link goes on ssh's stdin into a `mktemp` file under
  `umask 077`, which install.sh reads and deletes: it is in no command line, environment or log on either side. The
  target is `host` or `user@host` and nothing that could be an option. The answer is the installer's last lines
  (anything shaped like a setup link blanked) or a refusal in his words: the key refused, no such name, Remote Login
  off, a changed host key, the installer's own "Docket was not installed: …", or 15 minutes passed.
- **The vault on a Mac that never ran Aliax** (src/main/aliax/keychainItem.ts, called by `configureAliax` before
  the first read): the vault's key is the `aliax Safe Storage` Keychain item that the Aliax app's safeStorage makes,
  so a Mac that never ran Aliax had none, and its first screen said `Vault locked: Keychain item "aliax Safe
  Storage" unavailable` on a pasted link (the Mac mini, 2026-12-17). Docket now makes the item the way Electron's
  safeStorage would: service `aliax Safe Storage`, account `aliax Key` (Electron's rule is `<app name> Key` outside
  the Mac App Store), a password of 16 random bytes in base64. If Aliax is installed later it finds and uses the
  same item; macOS asks once whether Aliax may read it, since `security` made it. The rules:
  - It looks with `security find-generic-password -s` (no `-w`: no secret read, no prompt for one) and makes the
    item only when that exits 44, errSecItemNotFound (-25300) cut to its low byte. Any other answer (a locked
    Keychain, a denied prompt, an SSH session, a timeout) makes nothing, and the vault stays locked as before.
  - `add-generic-password` runs without `-U`, so it never updates an item; if one appeared meanwhile (exit 45,
    errSecDuplicateItem) Docket takes it. Nothing here deletes or replaces an item: a wrong key would strand every
    sealed secret.
  - The password never goes in argv. `-w <password>` would show it in the process list while the tool runs, so
    `-w` goes last with no value and the tool asks for it twice; Docket starts `security` in its own session (no
    terminal), where getpass(3) reads both answers from stdin. Nothing the tool prints is kept, and no log line
    holds the password.
  - An isolated vault (`TEMP_CODE_ALIAX_DATA_DIR`, tests, dev instances) and every other platform use a key file,
    and the step only acts on `chromiumKey` mode, so `secretsModeFor` alone decides; they never run `security`.
  - Tests: keychainItem.test.ts with a fake `security`. The real proof needs a macOS user with no such item and is
    run there by a Mac child, never on his own user.
- **Codex with nobody signed in.** A new computer gets its Codex account as an admission (the box owns it), and
  nothing writes Codex's own sign-in there. A Codex thread on it is signed in through the gateway in memory, with
  placeholders, and no auth.json is made (provider-traffic.md "Codex's sign-in mode"). With no Codex account given,
  the Agent apps row and the thread both say so: give it His accounts, or add a ChatGPT account.
- **Tests:** scripts/install/install.test.ts (install.sh run for real against a feed in a folder, with stand-ins for
  the Mac's tools: checksum, team, install, open with the link, the link file deleted, nothing echoed; the Linux
  tarball's check; install.ps1 parsed where pwsh is, and its rules), launchLink.test.ts, useLink.test.ts ("a launch
  link on a linked computer"), overSsh.test.ts (a fake ssh), UseSetupLink.dom.test.tsx, AddComputer.dom.test.tsx,
  releasePublish.test.ts.
- **Proofs:** install.ps1 in a scratch rig (docs/agents/windows-vm.md), install.sh's Linux half in a scratch home on
  the box. Neither runs on any of his machines. The Mac half runs only in a scratch macOS user, by a Mac child.

## The proof (M3)

`bun run script:e2e-given-computer` (scripts/e2e-given-computer.ts; build
first): three isolated headless instances on the box with the fake provider:
a giver playing the Mac, a stand-in box and a given computer. Until the setup
link (M4) exists, the local `devices.proof` seam (TEMP_CODE_E2E_DEVICES=1,
isolated only) does its part: the giver binds and activates a computer, the
computer pins the giver and adds the box sealed, a letter is posted or fed in
again. `TEMP_CODE_E2E_APPLY_CRASH=<deny|reconcile|commit>` kills an isolated
given computer (SIGKILL) after that apply step. Its checks: a static account arrives
and routes; Codex arrives as an admission, its copy and a rotation come from
the box with no refresh token; a removal on the giver reaches the computer;
Stop empties it and Start fills it; a replayed letter is dropped by the box
and by the computer; a crash after the deny markers finishes the same letter
at the next start; the box restarts twice and one of his own computers
registers and reads its mail again each time (stage 7b); Remove wipes the
computer, the box records the receipt and the key gets 401.
`TC_GC_ONLY=<pattern>` runs the setup and the stages it names.
`TC_GC_BUILD_GIVER`, `TC_GC_BUILD_BOX` and `TC_GC_BUILD_GIVEN` each name
another built checkout for that instance, and `TC_GC_UPGRADE_GIVEN` and
`TC_GC_UPGRADE_BOX` the build stage 7b brings that instance back on: a
join on one release, then the restart on another. These instances are
headless and offer less than a Mac (no computer use, video or add-on
sign-in), so a fault that needs a Mac's full registration does not show
here; remote/hostOffers.test.ts holds that case. The run of record is
.temp-code/plans/landed/pc-setup/given-computer-proof.md.
## The screens (M4)

Every name the window calls lives in one module, `src/renderer/src/lib/devicesClient.ts`:
`devices.computers` and `devices.computer`, the setup methods (`devices.setup.make`,
`.cancel`, `.allow`, `.deny` on the giver; `.peek`, `.start`, `.state`, `.retry`,
`.folders` on the computer), and the pushes `device-acked`, `device-joined`,
`device-gone`, `device-allow` and `device-setup`. All are local; the web page shows
none of them. The link rides request bodies alone and lives in component state
until the setup starts. Shapes: `SetupItems`, `SetupStep`, `SetupPeek`,
`SetupState`, `SetupSeeds`, `ComputersAnswer` in contract-devices.ts.

- **Set up from this Mac** (on the given computer's own page in Settings; `surfaces/settings/computers/SetUpHere.tsx`).
  What it was given by provider ("2 Claude, 1 Codex"), paused, when it synced,
  Stop… (it asks first: signed out of every account until Start) or Start, and
  Remove… behind a confirm. While a removal waits the row says "Waiting for
  <name> to be in touch" and has no actions. A refusal is the row's red line.
  Read again on each computer push. Setting a computer up and using a setup
  link start from Add a computer… (lib/settings/addComputer.ts).
- **Sign in to LifeOS** (work/shell/settings.tsx) offers the device token
  field for the window's own host alone: `setToken` is local-only.
- **Set up a new computer** (a way of Add a computer…,
  `surfaces/settings/computers/setup.tsx`): Name; It gets: Link to the
  box (ticked, not his to untick); Your accounts; LifeOS signed in, off with a
  tip while this Mac's Work is not signed in (`work.lifeos.status`), and Outlook
  and Teams reader under it; Folders in Files with each Work workspace, all
  ticked. **Make the link** shows the link with Copy and "One use. Ends in
  m:ss." under the title; Cancel the link withdraws it (`devices.setup.cancel`),
  Done and Escape keep it.
- **The Allow notice** (`chrome/ComputerAllowToasts.tsx`, with the first screen in
  `surfaces/setup/SetupHost.tsx`, the `setupHost` chunk App mounts on the desktop; none of the setup's
  modules is in the first paint, `NEVER_IN_ENTRY` in scripts/check-bundle-size.ts): on
  `device-allow`, a held toast "<name> wants to join", the three words, Allow
  (`devices.setup.allow`) and Remove (`devices.setup.deny`).
- **On the computer** (`surfaces/setup/`, the `setup` chunk): one dialog that
  goes from the paste ("Paste the setup link", Continue, and Skip on
  the first screen or Cancel from Settings) to "From <giver> at <host>: link to
  the box, …" with **Set up this PC** (this Mac on a Mac) and Cancel, then the
  steps, then **Ready**. Each step row shows its state; a failed one says its
  reason in red with Retry; the Allow row shows the three words until it is
  done; Folders in Files offers **Add folders…** (the native picker, several at
  once, `pickFolders` in lib/fs.ts) once Allow is done. The steps follow
  `device-setup` and read `devices.setup.state` again after a Retry or a pick.
  A Start that went moves to the steps at once (Link done, Allow working, from the
  peek) and the state is read there: a read that fails is one red line over the
  steps, "Couldn't read the steps", with Retry, never a refusal on the confirm.
- **The first screen** (`SetupFirstRun.tsx`): opens by itself once, on a fresh
  install (no saved hosts, no workspaces, no accounts; `isFreshInstall`), and
  at every launch while a setup is under way, on its steps. Closing it sets
  `docket.setupOffered`.
- **Seeds**: the first state that carries them writes the theme per kind of
  place and the default models into the window's storage once
  (`writeSeedsOnce`, marked by `docket.setupSeeded`), then applies the theme.
  The Work switch is the host's to set.
- **Previews**: `Computers.tsx#ComputersBlock`,
  `dialogs/SetupComputerDialog.preview.tsx#SetupComputerPreview` and
  `surfaces/setup/UseSetupLink.preview.tsx#SetupLinkPreview`, each with its
  fixtures beside it; the two dialogs draw their real body in the Modal's box.

## What moves to a computer

| Item | PC or second Mac | Why |
|---|---|---|
| Claude one-year tokens, Muse login, Meta keys | In the sealed manifest, after Allow, those he picked for it | static grants with no refresher; the giver's file is the truth |
| Codex | Admitted by the manifest; access copies from the box | the box refreshes it; no refresh token leaves it |
| Add-on OAuth and typed grants | Not given | a grant follows a registry row an admin host can rewrite |
| Cursor | Never | its IDE keeps its own tokens |
| Add-ons (registry), skills | Already sync from the box's store | unchanged |
| Rules, thread defaults, project settings, linked projects | Already sync | the box is home; a new computer never seeds over it |
| Harness settings | Never on a given or managed computer, nor on a PC with an old full key; an `own` PC sends and takes (lane G3) | its home maps as `C:/Users/name`; the box refuses a PC not bound `own` |
| Memory | Off on a PC unless it is `own` (lane G3) | a managed or given PC never; less Purdue exposure |
| Anything above, on a managed computer | Nothing: no account, no copy of skills, add-ons, rules or project settings, no harness config or memory | someone else administers it (several-computers.md "A managed computer") |
| Away | Already syncs | unchanged |
| Themes, the composer's default and favourite models | Synced settings, newest wins (appearance.md "On every computer") | the same on every computer; a given or managed one follows and writes none |
| The Work switch | Written once by the link | per host |
| LifeOS sign-in (LifeOS app and TempCode's Work) | Two enrolled sessions made for that computer after Allow | never the Mac's own token |
| Outlook and Teams reader | Reading on (Windows); sending stays his switch | his own Outlook and Teams sign-ins stay his |
| Folders in Files | Picked on the computer (Add folders…) | the paths are its own |

## The rig run (M7)

`bun scripts/e2e-pc-setup-rig.ts --installer <release-win's temp-code-1.0.N-setup.exe>` runs the whole setup in
the Windows rig from a fresh install as tcuser: stand-ins on the box (scripts/lib/pcRigStandins.ts: a headless box,
a windowed Mac that is the giver with two dummy Claude accounts and the box's lent one-year Claude token, a fake
provider, LifeOS's feed; every instance with an empty `WINVM_DIR`), J: mapped from a user-space SMB share through
`up.sh --guestfwd 10.0.2.100:445=44500`, the link made in the Mac's dialog and pasted on the PC, Allow with the
words matching, every step, a Sonnet turn on the lent account, LifeOS against a local backend
(`TEMP_CODE_LIFEOS_URL` and `TEMP_CODE_LIFEOS_FEED`, honoured under the harness marker alone), J: listed and a file
opened from the Mac's window through the box, a removal on the Mac, the vault copied to a second user
(scripts/win-vm/dpapi-try.ps1, a task with the batch right on the throwaway overlay) and Remove. It needs a local
LifeOS backend on :3330 and the SMB share on :44500 running (the script's header). The run of record, with its
pictures and times, is .temp-code/plans/landed/pc-setup/rig/.

What the run showed that setup does not do: the PC's bridge for the box stays Off, so the box cannot read J: until
he sets, on the PC, Settings → Sharing → What the box may do on this PC → Files and commands → Read; and Add folders… opens the native
picker, which the run did not drive (it sends the same pick through `devices.setup.folders`).


## The drive bench

`scripts/bench-pc-drive.ts --installer <temp-code-1.0.N-setup.exe> --tree <built checkout> --label before|after`
times a mapped network drive in Files, in the rig, in both windows: the PC's own and the Mac's through the box.
J: is the rig's SMB share (impacket's smbserver on :44500) behind a slow link, scripts/lib/slowLink.ts on :44501
(20 ms each way and 8 Mbit/s each way unless `--delay` and `--rate` say otherwise; its control port :44502 reads and
resets the bytes and round trips of each step), and the rig comes up only through it (`up.sh --guestfwd
10.0.2.100:445=44501`, only while the agents slice holds under 45 GiB). The tree on the share is made by
scripts/make-pc-drive-bench.ts: `Bench` with 300 entries, three levels of 100 below it, and Big.docx (5 MB),
Deck.pptx (20 MB) and Report.pdf (10 MB). The PC is paired with the stand-in box by a link, Work on, J:\Bench a
folder, the box's workspace allowed to use it and its bridge for the box at Read (scripts/lib/pcDriveRig.ts).

Each step starts cold (the PC's TempCode restarted, 12 s for Windows' SMB caches, the window reloaded); a step
behind a listing gets there with the link fast, then the link is slowed for the step alone. Per step it keeps every
request the window sent (a probe wraps the links' `request`, scripts/lib/pcDriveProbe.ts), the link's counts, the
longest frame gap and the hosts' slow-request and event-loop lines from `logs/stalls.log`, then times the calls
alone straight to the PC and the box. Results: .temp-code/plans/landed/pc-drive-speed/<label>.json and .md. Run it
through `.temp-code/bin/heavy` with `HEAVY_MAX_MIN` raised; `--keep` leaves the rig up and `--reuse` skips the
install for a second pass on the same installer. The stand-in box has no python-pptx, so a deck there does not draw ("This deck cannot be read"): its open is timed to the answer. `--pc-env TEMP_CODE_X=v` starts the PC's TempCode with that variable, and the record keeps `doctor.get`'s `folderReader`.
