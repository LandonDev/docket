# Several computers: the box, his Macs and his PCs

Landon has the box, a 14-inch MacBook Pro he uses every day, a 16-inch MacBook Pro and a Mac mini. The 14-inch was
made from the 16-inch with Migration Assistant, so the two hold one Docket identity. Docket is to see four hosts,
keep them in step, show their load in one look, place work by need, his order and load, and need no hands on a Mac
after its first setup.

That is 23 lanes of work in six phases, planned on 2026-12-10 (plan-t4GVIlDpPqu2). This file is the one account of
it. Each lane adds its section here as it lands; what has no section is not built. Built so far: the hardware stamp
and `scripts/mac/start-fresh.sh` (lane A1a), the box's refusal of a second machine, landed off (lane A1b), the copy's
choice in the app (lane A2), which Mac
`mac` names (lane A4a), one name per computer (lane A3), kinds of computer with `mayAct` (lane G1 of plan two,
plan-CX-KHTVYn5-u), host facts with `hosts.facts` (lane B2), one state for a computer (lane H1a), and the managed
fence with a thread cap per caller on every PC (lane G2a), and a window that sees every computer through the box
(lane C4).

## The shape

```
       14-inch (the giver: admin key)        16-inch        Mac mini        PCs (given)
                  \                             |              |              /
                   \________ each dials _______ the box ______/______________/
```

The box is home for every synced kind and the only road between two computers. Any number of Linux workers dial it
too ([linux-workers.md](linux-workers.md)): they run its threads and are home to nothing. A Mac never links to another Mac.
Today only the 14-inch is linked. The 16-inch is a copy that must not be opened (see "A copied install"). The mini
is not set up.

## The hardware stamp

An environment id is a file, `<userData>/environment.json`, and a copy of the data folder carries it to another
computer. Before the stamp nothing tied an install to its hardware: the box kept the last socket that registered
under an id and told nobody.

**What it is.** A hash of the platform's own id with a fixed salt (`hardwareStamp`, src/main/hardwareId.ts;
`HARDWARE_SALT`, src/shared/hardware.ts). The platform id is macOS's `IOPlatformUUID` (one `ioreg` call, which
gives the model too), Linux's `/etc/machine-id` (else dbus's copy), or Windows's `MachineGuid` from the registry.
The raw id never leaves that file. One machine has one stamp under any environment id. The read starts beside
Electron's ready and adds no launch time. A read that fails gives no stamp, never a made-up one.
`TEMP_CODE_HARDWARE_ID` stands in for the platform id in an isolated instance only (one with
`TEMP_CODE_USER_DATA`), so a proof can play two machines on one.

**Where it is kept.** `loadEnvironment` (src/main/server/remote/environment.ts) writes the stamp and the model into
`environment.json` when the record has none. A record that holds another machine's stamp is a copy; it is never
rewritten, so what a copy becomes stays his choice (lane A2). `loadEnvironmentId` still answers the id alone.

**What a computer says.** `peer.register` carries `hardware`, `model` and `bundle` (src/main/server/remote/peerCalls.ts
`PeerRegisterParams`; the sender is `MacBridge.linkUp`, for a Mac's link and a given computer's alike). `hardware`
is always the machine the app runs on: the fresh read. When the read failed it is the stamp kept in
`environment.json` with `hardwareUnverified`, and with neither nothing is said. `bundle` is the signed bundle's
version, which a code-only update does not change; `build` is the code that runs.

**What the box keeps.** `PeerIdentities` (src/main/server/remote/peerIdentity.ts) keeps one setting per id,
`peers.hardware.<envId>`: the `holder`, the first machine seen with a stamp, and `others`, every other machine
since, the eight newest, each with its name, model, bundle and when it was first and last seen. A registration with
no stamp, or with an unverified one, proves no machine and changes nothing.

**By itself it refuses nothing.** The newest socket under an id still wins, as before. The refusals are a box
setting that is off: "The box refuses a second machine" below.

**What it says** when a second machine registers under an id:

- A log line on the box, once per new machine: `[identity] two computers register as env_…: "A" (Mac17,11) holds
  it, "B" (Mac16,5) registered too`.
- A word to each of the two computers. The one that registers hears of the other in the answer
  (`PeerRegisterResult.identity`). The socket it takes the id from hears it in a push, `peer.identity`. The computer
  keeps the word in memory (`IdentityNotice`) and logs it; each link-up asks again, and an answer with no identity
  clears it.
- `doctor.get`'s `identity` (`DoctorIdentity`): this machine's stamp and model, `unverified`, `copied` (the record
  holds another machine's stamp), `shared` (the other computer, as a host told it) and `peers` (on a host other
  computers register with, what it holds for each id; answered to the host itself and to an admin key, empty for a
  given computer's key). To read what the box holds: `tc-local doctor.get` there.
- One amber line under the computer's title in Settings: "Another computer is using this computer's identity."
  It is drawn by `ComputerLine` on another computer's page, and under "Threads on this Mac" for the Mac the window
  runs on, from that computer's own `doctor.get` (`useIdentityShared`, src/renderer/src/lib/settings/identityShared.ts).
  The line has no press: the cure is `start-fresh.sh` on the copy.

The word is said for seven days after the other machine last registered (`IDENTITY_SHARED_MS`), then stops by
itself. The box's record of both machines stays.

## The box refuses a second machine

One box setting, `peers.identity.enforce`, **off as landed** (2026-12-10). `on` is the only value that enforces.
Off, a registration behaves as it did before the lane: the last socket under an id wins, nothing is pinged and
nothing is closed. On, the box does three things.

**It refuses a registration from another machine** (`PeerIdentities.refusal`, remote/peerIdentity.ts; `register`
in remote/peerCalls.ts). Once an id holds a stamp:

- another stamp is refused with `identity-held`, the holder's name and model, and "This computer needs an identity
  of its own." The words say "computer", never "Mac";
- no stamp is refused with `identity-held` and "Update Docket on this computer", since a build that sends none
  cannot be told from a copy;
- a stamp marked `hardwareUnverified` is taken as the holder's when it equals the holder's, and refused when it
  does not.

An id that holds no stamp yet refuses nobody: the first stamp to register holds it.

**The same machine on a new socket still wins.** A Mac that wakes leaves a dead socket behind, so the box pings
the old socket for 2 s (`TWIN_PING_MS`, `socketAnswers` in remote/socketAlive.ts). No pong: the new socket takes
the id and the old one is closed. A pong means two live links from one machine: the new one is refused with
`identity-twin` and the box logs `refused on a second link … its first link still answers`. Frames that arrive on
a socket behind its `peer.register` wait for the answer. When the holder registers, a socket another machine
registered before the switch went on is closed.

**It refuses a call made as a computer on a link that is not that computer's** (remote/peerBound.ts). The methods
one main process sends another as itself are one list, `BOUND_PEER_METHODS`: the account calls (`accounts.pull`,
`.push`, `.confirm`, `.released`, `.removed`, `.headroom`), `harness.*`, `memory.*`, `catalog.link`,
`catalog.exchange`, `code.latest`, `code.chunk`, `devices.claimGiver`, `devices.post`, `session.import.*`,
`session.export.*`, `away.apply` and `wip.put`. **A lane that adds a peer method adds one line to that list.** The
rule (`boundMiss`): a call that names `from` needs the socket that id registered on; one that names none needs a
socket registered as some computer; a mismatch is refused, never rewritten to fit. The box's own local socket is
exempt, and a window's link and the phone call none of these. `server/index.ts` judges it in the socket's message
handler, after the path fence and before the lane gate. `ports.*`, `relay.*` and `wip.put`
also keep the rule in their own handlers, where it refuses whatever the switch says.

**Why the binding waits for the switch too.** The build his computers ran when this landed (1.0.505) starts every
sync leg when its link opens, whether or not the box took its registration, and a second machine under one id keeps
syncing after it loses the registration to the first. A binding that refused from the night of the deploy would
have cut that computer's accounts, sync and code-only updates until he updated it by hand, and code-only updates
are how the update reaches it. So off, a miss **runs as before** and is counted (`BoundWatch`): the box logs
`[peers] <method> would be refused (<computer>, key "<name>"): … it ran, since peers.identity.enforce is off (N so
far)`, at most once every 10 minutes for each method, computer and key, and `identity.check` lists each in
`bound.misses`. The count starts again when the box's service restarts.

**A given computer's link** was already refused everything but `devices.challenge` and `peer.register` until its
socket proved its device key (`socketRefusal`, devices/binding.ts), and the proof rides `peer.register`, so that
link was never able to call before it registered. A refused registration there loses the proof with it.

**The computer's side** (remote/linkStart.ts `LinkStart`, wired in `server/index.ts`). A link that opens sends
`peer.register` first (`MacBridge.linkUp`, which now answers whether the host took it), and only a registration
the host took starts the legs that act as this computer: the giver's claim, accounts, headroom, harness, memory,
the catalog, project links and settings, rules, the store, Away, code offers. A registration that was not taken
(refused, unanswered, or a host too old to have `peer.register`) starts none of them, logs `[peers] <host>: not
registered there, so nothing syncs with it; asking again in N s`, and is asked again after 30 s, 2 minutes, then
every 10 minutes while the link stays open. So a computer let back in on the box syncs again without a restart.

**The way out.** `tc-local identity.clear <envId>` on the box forgets the stamp held for an id, so the next
computer to register under it holds it; it answers `{cleared, was}`. Remove's retire clears the stamp too
(`BindingDeps.retired`), so a removed computer set up again on other hardware is not refused. And
`tc-local identity.enforce '{"on":false}'` puts every refusal back to off at once.

### A registration refused for any reason is said once

A link whose `devices.challenge` or `peer.register` the host turns away stays open: the socket is authenticated,
the computer reads as `link: down` and not registered, and on a given computer nothing else may be asked on it
(`needs this socket's proof`). Its window then asks for a ticket every few seconds and is refused each time
(`slow-request remote.environments.ticket` in that computer's stalls.log is the mark). Both ends now say why, once
per link and reason, in the console and in `logs/stalls.log` (remote/linkRefusals.ts `LinkRefusals`, wired in
`server/index.ts`):

- **On the host** (the box): `link-refused key=<key id> name="<key name>" peer.register: <the refusal>`, for a
  request it cannot read (`bad request: <where>: <what>`, any method, from any remote key), for a key's own refusal
  of either step (`callerRefusal`), and for `DeviceBindings.registerRefusal` (no challenge, a proof that does not
  verify, a binding in another state). The identity refusals above already had their line.
- **On the computer** (a Mac or PC): `link-refused host=<env id> peer.register: <what the host answered>`. A
  packaged app's console goes nowhere, so this line in its stalls.log is the only record there.

The line holds a method, the reason and ids. It never holds the request, a key or a proof; a bad request names
where and what, not the value.

**The sixteen offers (2026-12-17, fixed after 1.0.529).** `peer.register`'s `offers` was capped at
16 by the request's schema. A Mac that offers everything (the bridge, forwarded calls, computer use and its two
companions, the four thread offers, devices, publish, add-on sign-in, the relay, video, ports, moves) sent exactly
16. 1.0.527 added a seventeenth, `threads.projectSector`. From then every such Mac was refused as a bad request on
each try, by a box on any release, and stayed linked and silent. The 16-inch and the Mac mini went that way the
minute they installed 1.0.529; the 14-inch, still on 1.0.525, did not. The first repair raised the cap to 32
(17138af7b); it is now `PEER_OFFERS_MAX` (64, src/shared/contract-macbridge.ts). Every offer comes from one of two lists, `bridgeOffers`
(remote/macBridge.ts) and `hostOffers` (remote/hostOffers.ts), and remote/hostOffers.test.ts holds the fullest
registration to half the cap, so a new offer is added to one of the two and nowhere else. The host's schema is what
refuses, so the box's deploy is the whole repair: a computer already on 1.0.527 to 1.0.529 registers on its next
try (30 s, 2 minutes, then every 10) or when the box's restart drops its socket.

### Before the switch goes on

`tc-local identity.check` on the box answers `IdentityCheck` (src/shared/hardware.ts; `identityCheck` in
remote/peerIdentity.ts): `enforce` as it stands, `safe`, `why` (one line per reason), `computers` (every computer
the box lists or holds a stamp for, with the holder's model and bundle, whether it is registered now, and why it is
not safe) and `bound` (the misses). A computer is safe when:

- the box holds a stamp for its id;
- its signed bundle is 1.0.503 or newer (`STAMP_FIRST_RELEASE`: the first release that sends a stamp), so a
  fallback from a code pack to the bundle's own code still sends one;
- the holder is the model named for it in `models`, when one is named; an id two machines registered under is not
  safe until a model is named for it;
- its live registration, when it has one, is the holder's stamp.

A bound miss of the last 24 hours is a reason too. `except` names computers he lets be refused. The three verbs
(`identity.check`, `identity.enforce`, `identity.clear`) answer only on the box's own socket.

To switch on, on the box, once the 14-inch runs a signed release at or past 1.0.503 and has registered:

```
tc-local identity.check '{"models":{"env_1gP-MhkVVRaMwHbVCysYow":"Mac17,11"}}'
tc-local identity.enforce '{"on":true,"models":{"env_1gP-MhkVVRaMwHbVCysYow":"Mac17,11"}}'
```

`identity.enforce` with `on: true` runs the same check and refuses while it is not safe, saying why. When the
check says the stamp held is the 16-inch's, clear it (`tc-local identity.clear env_1gP-MhkVVRaMwHbVCysYow`) and
let the 14-inch register first. To back out: `tc-local identity.enforce '{"on":false}'`, and
`tc-local identity.clear <envId>` for a computer the box holds the wrong stamp for.

Tests: peerCalls.test.ts (each refusal, a wake with the old socket dead, a live twin, an unverified stamp, the
clear), peerBound.test.ts (every bound method on an unregistered and a registered socket), peerBound.server.test.ts
(a real server, the admin key link and the device key link, off and on), linkStart.test.ts, peerIdentity.test.ts
(the check), macBridge.test.ts, devices/binding.test.ts and giver.test.ts.

## A copied install

A Mac made by Migration Assistant holds the other Mac's `environment.json`, its admin key to the box in plain text,
the giver's device identity, and every sign-in: the Keychain moves with the copy, so the Aliax vault opens there.
A twin does its harm at its first launch, before any check on the box could turn it away. It treats the shared
sign-ins as its own and may refresh them, and where a provider treats a reused refresh token as theft the other Mac
is signed out. It also starts the copied threads and queued sends again.

So the copy is never opened with its copied data. Docket itself asks before anything opens it (lane A2, "The copy's
choice" below), and `scripts/mac/start-fresh.sh` does the same from Terminal for a Mac that must not be opened at all.

### The copy's choice

At every launch, after Electron's ready and the single-instance lock and before the vault, the server or any window
opens, the app asks when (src/main/copyChoice.ts, wired in copyChoiceBoot.ts):

- `environment.json` holds another machine's stamp (`loadEnvironment`'s `copied`), or
- a host turned this running computer away as another's (`identity-held`, with the refusals on): the link's
  registration failure carries the host's words (`MacBridge.registerFailed`), the app writes `copy-choice.json` into
  its data folder and starts again into the dialog (`identityHeldWhileRunning`). The mark asks once, or
- the last Make This Its Own Computer stopped part way (`startFresh.held`).

A native dialog says the data came from another computer, or gives the host's words, and offers:

- **Make This Its Own Computer** (the default). The app writes `start-fresh.json` into its data folder and starts
  again (src/main/startFresh.ts). boot.ts reads the mark before Electron opens anything, beside the move to Docket's
  names, and moves everything copied aside (src/main/freshMove.ts) into `~/Docket-set-aside-<date>/` (a `-2` beside it
  for a second run that day), in this order: the Aliax vault, the CLI sign-in files, the backup job (macOS), Claude
  Code's sign-ins in the Keychain (macOS: each written aside, then removed), the data folder's old names, and the data
  folder itself last. So a step that fails leaves `environment.json` where it was and the dialog comes back with the
  reason. It waits up to 15 s for the launch that asked to quit, and refuses, moving nothing, while Aliax holds the
  vault (`vault.key.lock` with a live pid; the dialog checks the same before it starts again). It sends nothing and
  signs nothing out. The app then comes up as a fresh install: `doctor.get` answers `startFresh` (`aside`, and the
  Keychain sign-ins `left`) for that launch, and the window opens the setup screen whatever the counts say
  (`setupWanted`, surfaces/setup/setupFlow.ts). He joins it by setup link. What stays, as with the script: folders and
  checkouts, `~/.docket`, the CLIs' settings, rules and skills. On Windows the data folder is
  `%LOCALAPPDATA%\Docket` and the vault `%APPDATA%\aliax`; the Keychain and the backup job are macOS only.
- **Quit.** The keeper's marker goes too, so the login agent does not open it again (keeper.ts).
- **Ask to Replace the Other Computer**, only where the copied data holds a host's own plain key (the giver's data).
  The copy reads its saved hosts from the database without opening it for writing (src/main/identityReplace.ts
  `hostRoads`) and files `identity.replace.request` on a short socket of its own. The host keeps the ask beside the
  holder (`PeerIdentity.request`, remote/peerIdentity.ts). The dialog then says where to allow it, and the copy quits
  or is made its own as he likes. At each later launch it asks `identity.replace.state`: once allowed, its
  `environment.json` takes this machine's stamp (`takeIdentity`, remote/environment.ts) and it starts as that
  computer with no dialog; declined, the dialog says so. A given or managed computer's key is sealed in its vault,
  which a copy cannot open, so it is offered only Make This Its Own Computer and Quit.

**His answer to an ask.** The computer whose identity is asked for shows one amber line under its title in Settings,
`"16-inch" (Mac16,5) asks to take this computer's identity.`, on its own page from any window and on the Mac's own
page (`ReplaceAskLine` in surfaces/settings/computers/ComputerPage.tsx; `useReplaceAsk`, lib/settings/replaceRequest.ts,
reads `doctor.get`'s `identity.peers` of every host the window reaches). Allow… asks once more, then
`identity.replace.allow` on the host that holds the ask: the asking machine holds the id from then on and the old
holder joins the others, so with the refusals on the old holder is the one turned away and asks its own choice.
Decline is `identity.replace.decline`. Both need `admin`; a given computer's device key reaches none of the four
`identity.replace.*` verbs, and a link registered as the asking machine is refused, so a copy never allows its own
ask. The phone can call the same verbs; it has no screen for them yet.

**A headless host** is never asked: it keeps its data and logs that the data was made on another computer.
`tc-local identity.own` there makes it this machine's (`environment.json` takes the stamp just read) and answers
`{was, now}`, or null when there was nothing to change.

**For a proof**, in an isolated instance only (one with `TEMP_CODE_USER_DATA`): `TEMP_CODE_COPY_CHOICE`
(`own`, `quit`, `replace`) answers the dialog once; the vault moves only when it is the instance's own
(`TEMP_CODE_ALIAX_DATA_DIR`), the home's sign-in files only under a scratch home it names (`TEMP_CODE_FRESH_HOME`),
and never the Keychain or a login agent. `bun scripts/e2e-copied-install.ts` (needs `out/`) runs it on the box under
Xvfb: an instance under `TEMP_CODE_HARDWARE_ID=machine-one` makes its data and a thread, the folders are copied, the
copy boots under `machine-two` and is made its own; it must come up with an id of its own and its own stamp, no
copied thread, `startFresh` and the setup screen, with everything copied in the set-aside folder and the first
computer's files unchanged. Joining the copy by setup link is the setup link's own proof (`e2e-given-computer.ts`).

Tests: freshMove.test.ts (what moves, what stays, the order, Aliax holding the vault, an isolated instance),
copyChoice.test.ts (scripted presses, headless, the marks, the replace ask), identityReplace.test.ts,
environment.test.ts (`takeIdentity`), peerIdentity.test.ts (the ask, Allow, Decline, a copy's own Allow refused),
macBridge.test.ts (the refusal's words), ComputerPage.dom.test.tsx, setupFlow.test.ts, codePaths.test.ts (only boot.ts
loads freshMove.ts; every relaunch names its arguments).

### The 16-inch, once

1. Until this is done, keep the 16-inch off, or Docket and Aliax closed on it.
2. Put `scripts/mac/start-fresh.sh` on a USB stick.
3. Start the 16-inch. Turn Wi-Fi off first and plug in no cable.
4. Before opening anything, run `bash start-fresh.sh --dry-run` in Terminal. It lists what it would move and
   changes nothing. Then run `bash start-fresh.sh` and type the computer's name when it asks.
5. Turn Wi-Fi on. The 16-inch now holds no Docket data and is safe to open. It joins as a computer of its own by
   setup link once lanes B0 and B1 are built.
6. Sign in to Claude Code, Codex and Muse again there before using them in a terminal.

### What the script does

It needs no network and deletes nothing of his. In order:

1. Refuses, with "Nothing was changed.", on the computer the data was made on (`environment.json` carries this
   hardware's stamp); where a file in Docket's data folder changed in the last three days (a copy that was never
   opened is older, the Mac he uses never is); when it cannot read the hardware id; and unless he types the
   computer's name as macOS has it.
2. Stops the copied backup job (`dev.landon.tempcode.backup`), which would put this Mac's data under the other
   Mac's label in the backups.
3. Quits Docket and Aliax by signal, never by AppleScript, since asking an app to quit can open it. If one does not
   quit in 15 seconds it stops with nothing moved.
4. Moves to `~/Docket-set-aside-<date>/`: Docket's data folder under each name it has had (`Docket`, the `temp-code`
   link, an old `TempCode`), the Aliax vault (`~/Library/Application Support/aliax`), the CLI sign-in files
   (`~/.claude/.credentials.json`, `~/.codex/auth.json`, `~/.config/muse/auth.json` and the copies Muse keeps beside
   it) and the backup job's plist.
5. Writes each Claude Code sign-in in the Keychain (`Claude Code-credentials` and one
   `Claude Code-credentials-<8 hex>` per config folder) into that folder, and removes it from the Keychain only once
   its file holds it. macOS may ask for the password. One it cannot read stays, and the script says so.

What stays: his folders and checkouts, `~/.docket`, the settings, rules and skills under `~/.claude`, `~/.codex`
and `~/.config/muse`, the `aliax Safe Storage` Keychain item (the set-aside vault needs it), Aliax's shim, and the
sign-ins of `gh`, Antigravity and Cursor. The shim (`com.aliax.shim`) only forwards requests: it holds no sign-in
and refreshes nothing (read from its source on the 14-inch, 2026-12-10). The `gh` and Google sign-ins do not change
when they are used, so a copy cannot sign the other Mac out. Dev profiles (`temp-code-dev*`) stay too; they run
only when a thread starts one.

To undo it, with Docket and Aliax closed: move the folders back from `~/Docket-set-aside-<date>/` to where they
were. The folder is readable by him alone. Keep it 30 days, then delete it.

The script's hash and the app's are held to one value: `SAMPLE_ID` and `SAMPLE_STAMP` (src/main/hardwareId.sample.ts),
checked by src/main/hardwareId.test.ts and scripts/mac/startFresh.test.ts. The script test runs on a scratch home
with stand-ins for the macOS tools. On 2026-12-10 the script also ran under the 14-inch's own bash 3.2 and BSD
tools, on a scratch home with the same stand-ins.

### Known limits

- Until the 14-inch has run a build with the stamp, its `environment.json` holds none, and only the three-day rule
  and the typed name stand between the script and the wrong Mac. Once it has, the stamp refuses it for good.
- A 14-inch left unused for more than three days, before it ever ran a build with the stamp, would pass the
  three-day rule.
- The script reads only Docket's data folder for the three-day rule. The backup job run on the copy can touch the
  database files; then the script refuses, naming the file. Run it again three days later, or ask a thread.

## Which Mac `mac` names

`mac` means a Mac, never a PC. It is the thread's own Mac when it has one (its
Mac bridge peer; its parent's or its starter's counts, up the line, until he turns it off on one), else the Mac placement picks among the
Macs online ("Placement" below). Where the host keeps no facts (a Mac, or a test
with none), it is the default Mac: the first of his order that is online, else
the giver's Mac (the Mac registered under the giver's key, devices/giver.ts),
else the Mac whose id sorts first. His order is `hosts.order` ("The order of computers" below);
while it is empty the default is the giver's Mac, or the first by id while it
sleeps. No Mac online is a refusal; there is no "several Macs" refusal any
more.

- The rule is pure: `defaultMac` and `registeredAsMac` in
  src/shared/hostOrder.ts. A host is a Mac by the `build.platform` it
  registered with; one that never said counts as a Mac, since only Macs
  registered before builds were sent and every PC build says `win32`.
- On a host, `macChoice` (src/main/server/remote/macChoice.ts) reads the
  registered hosts' builds and the giver's key and gives one `MacChoice`
  (`isMac`, `pick`) to every caller, built once in server/index.ts:
  - a thread start or spawn with `environmentId: "mac"`
    (crossHostAgents.ts `resolveHost`; `hostsOnline` gives the alias `mac` to
    that one host, and a PC is reached by its id);
  - a publish from the box (remote/peerPublish.ts `resolveMac`, through
    `release`: among the Macs that can publish (`canPublish`), the Mac he set
    for releases when online, else the asking thread's own Mac, else the
    giver's, else the default Mac. A Mac that reports `hasReleaseCheckout:
    false` or `canSign: false` on `peer.register` is never asked, his pick
    included; `canSign` is whether `security find-identity -v -p codesigning`
    lists a Developer ID Application identity when it is asked (macPublish.ts:
    at the app's start, every 5 minutes while it runs, and before each
    publish; it reads names, no key; releases.md "Which Mac can sign"). Older
    Macs omit both and keep their place. With no Mac that can publish linked, `resolveMac` throws
    `PublishWaits` naming the Mac and why, and the batch's publish step waits
    for it (releases.md "A publish that checks before it says failed");
  - an add-on sign-in from the box (addons/signInPeer.ts `macFor`).
  A bridged peer that is a PC is passed over for `mac`, and the default Mac
  runs it.
- A linked project's "New threads start on: Mac" (`startOnHostOf`,
  src/shared/projectLinks.ts) takes the window's own Mac when it holds a copy,
  else the default Mac among the copies; the renderer reads neither the giver
  nor the order, so there it is the first by id.
- Nothing named (`environmentId` left out) is unchanged: the bridge peer,
  else the only reachable host, else a refusal that lists them.

## One name per computer

Before A3 a computer had as many names as windows: each Mac saved its own word for the box, and the box knew a Mac
by its hostname. Now a computer has one name, kept on that computer, and every window, the box and the phone say it.

**The rule.** `hostLabel()` (src/main/hostLabel.ts) is the setting `host.name` he chose, else macOS's Computer Name
("Landon's MacBook Pro", `scutil --get ComputerName` read once beside the server's boot; the hostname stands in until
it answers), else the hostname without the network's domain (`shortHostName`, src/shared/hostNames.ts). The hello,
`/api/hello`, `peer.register`, presence, notices and the hub all say it.

**Writing it.** `host.name.get` answers `{name, chosen, fallback}` (any key); `host.name.set {name}` (admin) stores
it, and `null` or a blank goes back to the default; both answer the same shape (`HostName`, contract-remote.ts). The
row is Name in a computer's Advanced (`pc.name`) and in this Mac's Sharing Advanced (`sharing.name`), one
`NameRow` (settings/computers/Advanced.tsx). A computer too old to know the method shows no row. The window's own
alias is gone: `remote.environments.update` takes routes alone, and the link dialog asks no name.

**How a rename spreads.** `onHostLabel` hears it, and the computer:
- pushes `{push: 'host-name', name}` to every socket; a window's supervisor sets its hello's name, the registry
  renames the linked computer (`ConnectionRegistry.setStatus`), and a main process's `PeerLink` keeps it on the
  saved row (`rememberName`, remote/environments.ts, also on every hello), so a launch before the socket is up
  still says it;
- sends it on its next presence to the box (`MacPresence.name`, shared/macPresence.ts), which renames the relay row
  and tells the phone (`HostRelay`, remote/relay.ts).
`name` still rides `remote.environments.add` and pairing for the giver and LifeOS, but the first hello replaces it.

**One machine, found by its stamp.** `HostPresence`, `PeerInfo` and the hello carry the hardware stamp. A down row is
a past identity of a machine already listed when an up row with its stamp came up after it went down, or when it
is the carrier's own stamp (`pastIdentities`, src/shared/hostNames.ts; the phone's `HostNames.pastIdentities`). The
box drops such a row (`HostRelay.prune`), the phone hides it. A name never decides it: two machines may share one,
and one machine may be renamed. A row with no stamp, from an older host, is never folded.

**Tests.** `src/main/hostLabel.test.ts`, `src/shared/hostNames.test.ts`, `remote/relay.test.ts`,
`remote/relayServe.test.ts`, `remote/environments.test.ts`, `lib/connection/registry.test.ts` and
`supervisor.test.ts`, `computers/ComputerPage.dom.test.tsx` ("its name"), the settings map guard, and
`HostNamesTests.swift`.

## The order of computers

He orders his own computers on Settings → New threads → Computers
(docs/agents/settings.md); the Macs in it, online, are `defaultMac`'s order.
The same section's "Releases run on" names the Mac a release builds on
(`hosts.releaseMac`, null for any Mac).

- Both are one global set homed on the box, kind `hosts` in
  remote/rulesSync.ts (`hosts.get`, `hosts.set` with `{settings}`, feature
  `rulesSync.hosts`); the registry stores them as `hosts.order` (JSON) and
  `hosts.releaseMac` (`getHostSettings`, `setHostSettings` in sessions.ts).
- `hosts.get` also answers `computers`: what he may order, which only the home
  knows. The box lists itself, then every host registered with it that is his
  own (`ownComputer` in src/shared/hostOrder.ts), then any he placed that is
  away now, offline, by the name and platform it last gave
  (remote/hostComputers.ts, kept in the setting `hosts.seen`). A follower asks
  its home and keeps the last answer for while the home is away.
- "His own" is by kind ("Kinds of computer", `ownComputer(kind)`): the box,
  the giver, an `own` computer, and one on an old full key (`admin`) until he
  sets it up again by link and marks it `own`. A given or managed computer is never in the list.
- `inOrder` lays the computers out: the placed in his order, the rest by
  name.
- A save that moves the order is pushed whole to every window that asked
  `hosts.facts` (`hosts-order`, `HostsTable.orderMoved`, called on the
  registry's workspaces notice), so Overview and every list in his
  order follow at once; a save that kept it says nothing.

## Marks

Each computer has a mark, its colour and symbol, so he can tell at a glance
what runs where. He sets it on the computer's page in the Computers place
(this computer's on Threads on {mac}): the first row, "Colour and symbol"
(`pc.mark`, `here.mark`, surfaces/settings/computers/MarkRow.tsx), opens the
Customize dialog a workspace's look uses (chrome/CustomizeGroupDialog.tsx with
`plainSymbol`): the group palette (`TAB_GROUP_COLORS`) and the mascots, with
"Its own icon", the platform's, first.

- Kept in the same `hosts` set as the order: `marks`, a record by environment
  id of `{ color?, symbol? }` (`HostMarkSchema` in src/shared/hostOrder.ts:
  a palette index or a hex, a mascot's name), stored as `hosts.marks`. The
  row reads `hosts.get` and writes the set back with its mark changed
  (`hosts.set`), so it follows the box and every computer as the order does,
  and `hosts.facts` and `hosts-order` carry `marks` to each window
  (`HostsTable`, lib/hostFacts.ts `takeMarks`, `hisMarks`).
- A part he did not pick is the default (lib/hostMarks.ts `hostMarkLook`):
  the platform's icon (laptop, desktop, server) and a palette colour, never
  the grey, dealt over his whole order (a computer away included), then any
  other computer the window knows by id (`defaultColors`, `rosterOf`): each
  takes the colour hashed from its id
  unless one before it holds it, then the next free one, so up to eight
  computers differ by colour and a computer joining moves only one it met.
  Until he picks a symbol, two Macs differ by colour alone, with the name on
  hover. A colour he saves is kept as saved, the default's too, so no later
  deal moves it (`markOf`). This window's
  own computer takes a colour once its id is known (its hello or
  `hosts.facts`), so no colour changes on the first paint.
- A set with no `marks` (an older Docket, or the order's own editor in
  ThreadDefaults.tsx, which leaves them out) keeps the marks stored; `{}`
  clears them (`setHostSettings`). A colour index past this palette, from a
  newer Docket, reads as the default; a mark this Docket cannot read is left
  out of a synced set, never the whole set (`readMarks` in rulesSync's parse).
- One drawing: `HostMarkGlyph` (chrome/HostGlyph.tsx). `HostGlyph` draws it
  on every thread row, header, the rail, the board, search and the Agents
  rows; `HostMarkIcon` on Overview's names, the Screens list and the computer
  bar; `hostMarkMenuIcon` on Move to, Open on, Copy to and Search's Host
  filter. The symbol tells computers apart without the colour.
- A given or managed computer reads the marks and writes none: the row has
  no press there (`ownComputer` of this computer's kind) or for a key that
  may not `hosts.set`, and the box refuses the set as it refuses the order.
- The phone's contract decodes `marks`; its glyphs still draw the platform's
  SF Symbol.

## Kinds of computer

Every computer but the box has one kind (src/shared/computerKind.ts):

| Kind | What it is | Words on its page |
|---|---|---|
| `giver` | his main Mac, the one key the box knows as the giver (pc-setup.md "The giver and the caps") | Gives accounts |
| `own` | a computer that is his alone, any platform; admin less a deny list (pc-setup.md "One of his own computers") | Yours alone |
| `given` | set up by link: accounts lent, nothing more | Given |
| `own`, a worker | a Linux server with no window ([linux-workers.md](linux-workers.md)): the same kind, never a box, `build.worker` on the wire | Yours alone |
| `managed` | someone else administers it (his Purdue PC), with who and the one Work sector it serves | Managed by Purdue |

`KIND_RULES` says what each kind gets: its default for every synced kind (follow and edit, follow, or off; the values
per kind of state are "Sync options" below), whether harness config and memory may sync there, whether placement may pick it, and whether its screen may be watched. The
watch rule reads `watched` (src/shared/video/watchRule.ts, live-video.md "Who may watch"): a kind that may not be
watched has its switch off while he never set it. The other rules wait for the lanes that add each switch.

**Where it lives.** On the box's binding of the computer (devices/binding.ts): the column `computer_kind` (the
binding's `kind` is its newest letter's), with `managed_by` and `managed_sector` for a managed one. A binding with no
kind reads as `given`. Only the giver sets it, with `devices.kind {envId, kind: 'given'}` or
`{envId, kind: 'managed', by, sector}` (cap `give`, beside `devices.remove`); a key never sets its own. The giver's
record keeps what the box answered (`GiverDevices.setKind`, `ComputerRow.kind` and `managed`). A computer on a full
key that is not the giver's, with no binding, reads as `admin` ("Holds a full key") and acts as `given`
(`hostKind`, `actingKind`).

**Where it shows.** The box's host list carries each host's kind and, for a managed one, who manages it
(`HostPresence.kind`, `.managed`; `HostRelay.setKindOf`), and says the list again when the giver sets a kind. A
window keeps it on its hello (`Hello.kinds`, `kindsOf`; a `presence` push updates it) and a computer's page draws one
read-only row, Kind (`pc.kind`, `useKindLine` in lib/settings/computerKind.ts), only once the box has said it. The
kind changes what a key may do only for `own` (B1, below), and the giver changes it on that page; since S1 it also says who may watch whom: the watch rule reads a viewer's key as its computer's kind on
the box (live-video.md "Who may watch"). Since G2a a managed computer is fenced (see "A managed computer").

## Who may act on whom

`mayAct(caller, target, verb, {turnedOn})` (src/shared/computerKind.ts) is the one answer for every verb plan two
adds, asked on the box and again on the target. Only two columns may ever act: the giver's window with his phone,
and an `own` computer. A given or managed computer, an old full key, a thread's tool and the box's own socket are
refused every verb. A cell is yes, no, or "if turned on": allowed once he turned that caller on at the target.

Each verb is one row of `MAY_ACT`: `name`, `update`, `restart`, `manage`, `want`, `syncPolicy`, `move`, `command`,
`ports`, `threads`, `answer` and `answerFloor`. In short: the giver reaches `own` computers and the box, a managed computer
only for its name, update and restart, and a given computer for nothing it manages; an `own` computer reaches other
`own` computers, the giver only once turned on there, and never the box's deploy, wants, the giver's sync policy or
its asks; always-asks are the giver's window's or the phone's alone. A verb with no row throws, so a lane cannot
forget one (computerKind.test.ts). The first to ask them is B1's giver's fence: a request relayed from an `own`
computer is `command` (operate), `answer` (approve) or `manage` (admin) on the host it reaches (`ownFenceRefusal`,
devices/hostRules.ts), and "if turned on" is his switch on the giver for that computer (`devices.setOpen`). L2's
`sync.policy.set` and L4's `checkouts.pick.set` ask `syncPolicy` on the box ("Sync options" below). Watching is
not a row: it has its own table, the watch rule (src/shared/video/watchRule.ts), since its cells read the watched
computer's switch and a Work tile's sector. Its own "if turned on" cell, an `own` window watching or taking over the
giver's screen, is a second switch on the giver for that computer (`devices.setWatch`, giverDevices.ts `watchOpen`),
judged on the giver itself (live-video.md "Who may watch").

`ports` is asked by lane N4 (docs/box.md "Dev servers on his other computers"): an `own` computer's dev servers are
offered through the box to the giver's and `own` windows, never back to it, never to a given or managed computer or
an old full key; the box takes a list only from an `own` computer and asks the row again at every open
(remote/portForward.ts `offersFor`, remote/portSource.ts). Each receiving computer has a switch per source.

## Threads from any of his computers on any other

Lane E4. A thread on any Mac starts and supervises threads on any of his computers through the box: Macs never link to
each other. The asking Mac's `HostLinks` reaches a computer the box lists by a third way, `relay`, as
`thread.forward` on its own link; the box asks `mayAct`'s `command` row (`forwardRefusal`, src/shared/forwarding.ts),
refuses a given or managed asker or target, the asker itself and the box, carries one hop, and keeps who asked for each
thread it started (`crossHost.forwarded.<target>.<sessionId>`), so the asker reaches only those and their reports go back
only to it; a settle for an asker out of reach waits on the box. The target judges again (`forwardTerms`): its kind,
the giver's switch for that asker, the Mac bridge policy it gives the asker (never the box's), and the asker's cap.
`ForwardAsker` and the record are the shape N3's `bridge.forward` reuses; N5's move carries its own asker, `MoveAsker`. The account: docs/box.md
"Through the box". Tests: `src/shared/forwarding.test.ts`, `remote/threadForward.test.ts`, `remote/hostLinks.test.ts`,
`remote/crossHostThreads.test.ts` and `crossHostAgents.test.ts` ("lane E4", "E4").

## Asks answered from afar

Lane D1a of plan two (plan one's D1, split). The mini has nobody at its screen, so a Mac-bridge ask raised there must
be answerable elsewhere. One far path, rows `answer` and `answerFloor` of `mayAct`, one rule
(`farAnswerRefusal`, src/shared/farAsks.ts) asked on the box and again on the computer the ask waits on:

| Who answers | A plain ask | The always-ask floor (`sudo`, `launchctl`, …, a credential path) |
|---|---|---|
| The giver's window | on any computer | on any computer |
| His phone | on any computer | on any computer, after Face ID (`faceId`) |
| An `own` computer's window | on another `own` computer | never |
| A thread's tool, the box's own socket, an `mcp` key, a given or managed computer, an old full key | never | never |

An ask raised on the giver is the giver's own card or the phone's, never an `own` window's. A code card's one-time
code never leaves its computer. The words of each refusal are in `farAnswerRefusal`, and its tests name each one.

- **The computer** (remote/macBridge.ts `farReport`, `farDecide`): after every card that comes or goes, and at each
  registration, it sends its pending asks, whole, to each host it registered with (`macBridge.asks.report`, a bound
  peer method), each marked `floor` with its reason (the run's `alwaysAsk`, or a read or write `macDenied` names).
  `mac.farDecide` from the box takes `{id, allow, faceId?, caller, by}` (a remember stays the card's own), judges it again with this
  computer's own kind (`selfKind`: the giver, `own` or given) and the card's own floor, then decides as the card
  would.
- **The box** (remote/farAskBook.ts `FarAskBook`): keeps each computer's list for its link's life, taking the
  computer from the socket it registered on, never a named one, and its kind from the box's binding. A socket that
  asks `macBridge.far.list` gets what its caller may answer, less its own computer's (its window shows those), and
  the `macBridge.far` push at every change. The caller is its key: a computer's binding (its kind), the giver's key,
  a key paired as a phone (`client: 'phone'`), else an old full key; the box's own socket reads as `box`, a thread's
  as `thread`, an `mcp` key as `mcp`. `macBridge.far.decide {computer, id, allow, faceId?}` (approve) judges, then
  carries the answer down with who gave it. One `[far-asks]` log line per answer.
- **The desktop** (lib/farAsks.ts, `FarAskToasts` in chrome/MacBridgeCards.tsx): every remote link is asked once
  open; each computer's oldest ask is one toast, "box wants to run on Mac mini", with the command, its facts, the
  asking thread and "and N more", Allow and Deny.
- **The phone**: the box's page leads with Waiting for you (IOS-DESIGN.md "Host activity").

**Tests.** `src/shared/farAsks.test.ts`, `remote/farAskBook.test.ts`, `remote/macBridge.far.test.ts`,
`chrome/MacBridgeCards.far.dom.test.tsx`, `FarAskWordsTests.swift`.

## Commands between his own computers

Lane N3. A thread on the giver or one of his own computers reaches another's files and commands with the Mac bridge's
tools, naming it with `host`, through the box: `bridge.forward` (remote/bridgeForward.ts). A thread of a job
names only a computer he left on in the job's settings. The box asks `mayAct`'s
`command` row (`forwardRefusal`), carries one hop to a target that offers `mac-bridge.forward`, and names the asker;
the target judges it again (`forwardTerms`: its kind, the giver's switch) and then by the Mac bridge policy it gives
that asker, off until he sets it there, on that computer's "What <computer> may do on this Mac". That one row also
cuts the threads E4 starts from the asker; "not set" leaves those at the asker's access. A given or managed computer
neither sends nor takes one. The account: docs/box.md "Between his own computers: the bridge through the
box". Tests: `remote/bridgeForward.test.ts`, `remote/macBridge.test.ts` and `macTools.test.ts` ("lane N3").

## Moving a thread between any two of his computers

Lane N5. A thread moves between any two of his computers, a PC included, from any window, the phone or a master
(`move_thread`). The host asked runs it itself when it is one end and reaches the other (the Mac and the box);
otherwise the box runs it: a push or pull with a computer by the socket that computer registered, or, between two
other computers, a relay that pulls each part from one and passes it to the other, checks the digest itself and keeps
nothing but a record until the landing is released (`relay`, `settleRelays`, remote/sessionMover.ts; `moveRoute`,
src/shared/moving.ts). `session.move` is an admin row now, not `local`: the box judges the asker by its socket, its
key, the giver's key or the phone's pairing (`moveAskerOf`, server/index.ts), asks `mayAct`'s `move` row for both ends
(`moveRefusal`), and passes the asker to each end, which judges it of itself (`moveTermsHere`): the giver is an end for
an `own` caller only once he turned that caller on, and a managed computer is never an end. A PC's paths land through
the home and work root its manifest names (`matchForm`, sessionMove.ts). The account: docs/box.md "Moving a thread
between hosts". His move carries the thread's own worktree, not the shared checkout it is recorded in
(`askedFolder`, moveFolder.ts): with unsaved work in two folders it refuses and names both. A computer with no copy of
the repo clones it, a given one never. A thread that only watches its background jobs moves with `endJobs`: they end, and
it is told which where it goes on, or here when the move fails (`tellEnded`, sessions.ts). Proof with real instances, in every direction:
`bun scripts/e2e-worker-moves.ts`. Tests: `moveFolder.test.ts`, `sessionMoveAnywhere.test.ts`, `batch.test.ts` ("move_thread"), `lib/threadMove.test.ts`.

## Managing another computer

Lane D1b (plan one's D1, the rest). One table, `MANAGE_METHODS` (src/shared/manage.ts), names the setters a window
may send to another of his computers through the box, each a row of `mayAct`:

| Row | Methods | The giver's window, his phone | An `own` computer |
|---|---|---|---|
| `name` | `host.name.set` | his own computers, a managed one | other `own` ones; the giver once turned on |
| `manage` | `admission.set` (threads at once), `limits.settings.set`, `attachment.settings.set`, `power.settings.set` (keep awake), `keeper.set` (keep running), `updates.idle.set` (update when idle), `userServers.set` | his own computers | other `own` ones; the giver once turned on |
| `manage`, a program's path | `antigravity.path.set` (`PROGRAM_ROWS`) | his own computers | other `own` ones; never the giver, turned on or not |
| `manage`, agent apps (K2) | `providers.update`, `providers.install` | his own computers and the box | other `own` ones; the giver once turned on; never the box |
| `manage`, tools and the GitHub sign-in | `host.tools.install`, `host.gh.login` (pc-setup.md "Tools and the GitHub sign-in") | his own computers, never the box | other `own` ones; the giver once turned on |
| `update`, `restart` | `host.update`, `host.restart` (D2) | his own computers, a managed one | other `own` ones; the giver once turned on |
| `manage`, the bridge | `macBridge.policy.set`, `.shared.set`, `.showRunning.set`, `.limits.set`, `.computer.set`, `.loadLimit.set` | his own computers, never the giver or the box | other `own` ones, never the giver, never the policy given to itself |

A row that names a program (`PROGRAM_ROWS`, today the path to agy) is set only by a caller who may also answer an ask
on that computer (`mayAct` `answer`): the computer tries the program as the row is set, with no ask, and every
Antigravity thread runs it after. An `own` computer starts threads on the giver once he turned it on there, and
answers none of their asks, so it names no program there, turned on or not (from 1.0.510, when the manage table arrived, through 1.0.540 it could).
Harness config from his own computers already waits for his press at the giver the same way. Its window shows the
path read-only. manage.test.ts and remote/fence.test.ts hold the rule.

A given computer, an old full key, an `mcp` key, a thread and the box's own socket set nothing; a given computer takes
nothing. Each method is admin (the bridge rows `local`) for every other caller, as before: the table stands in for
the key's own row only on a relayed lane.

- **The box** (remote/relay.ts `manageRefusal`): a lane's caller in a column that may manage (`managerOf`: `own` on
  the key, else the giver's key or a key paired as his phone holding `admin`, read by index.ts `farWho`), the
  computer's kind from its binding. It tells the computer `caller: 'giver' | 'phone'` beside an `own` lane's mark
  (`RelayPrincipal.caller`); a host from before drops it and takes no manage row.
- **The computer** (devices/hostRules.ts `manageRule`, asked first in index.ts `callerRefusal`): the same table with
  its own kind (`hereTarget`: managed, `own`, given, else the giver) and the giver's switch for an `own` caller
  (`fenceOpen`). A row it allows skips the key's own row and the giver's fence; one it refuses says why.
- **The window** (surfaces/settings/parts/hostRpc.ts `farMay`, `manageMay`): a far computer's control is offered by
  the same table, the kind from the box's host list; on the giver the giver judges its own switch.
- Not carried: the stuck clock and the listener (`remote.*`), and harness and memory sync's switches (sync policy, L2).
- **Agent apps (K2).** `providers.update` and `providers.install` left `local` for admin rows of the table: an `own`
  computer's key calls neither on the box itself (`OWN_DENIED`), and a given or managed computer's apps move only at
  its own screen. Install runs the app maker's own user-level installer for that platform
  (`AgentApp.install`, drivers/binaries.ts `installPlan`); on Windows an update waits for the app's threads
  mid-turn, or pauses them on his "Pause and update" (drivers/heldUpdate.ts; provider-traffic.md "Agent apps").

**Remove** (devices/farewell.ts) runs one list of hooks, which later lanes add their drops to (wants, claims,
forwards): its setup record goes; its threads waiting in line leave it, on the box (`CrossHostThreads.dropAsker`) and
on every other computer (the `asker-removed` push); its sign-in offers go (D4); and `devices.remove` answers `wrote`, what it last wrote that
stays (skills and add-on rows by its key or its threads, harness files the box's ledger says it wrote last). The giver
keeps that list on its row and the computer's page shows it under "What it last wrote" while it leaves; a stolen
computer never answers, so the list stays the 30 days.

**A stolen giver.** `remote.keys.revokeWithMade` (admin, the box) ends a key and every key it made, directly or
through a pairing it made, theirs in turn, and their open pairings (remote/auth.ts `revokeWithMade`; a key's maker is
`remote_keys.made_by`, a pairing's `remote_pairings.created_by`). It spares the key the press is made with and a
computer's key (Remove ends that), naming both. His phone or `/ui` makes the press: Remove… on a full key in the box's
"Who can sign in" offers "Remove with keys it made". Then the giver moves with `tc-local devices.setGiver`.

**Tests.** `src/shared/manage.test.ts`, `devices/hostRules.test.ts`, `remote/relay.test.ts`, `contract-relay.test.ts`,
`devices/farewell.test.ts` ("Remove's hooks"), `remote/crossHostThreads.test.ts` ("Remove of a computer"),
`remote/auth.test.ts` ("revoke a key and every key it made"), `devices/giverDevices.test.ts`,
`computers/ComputerPage.dom.test.tsx`, `computers/shared.dom.test.tsx`, `computers/SetUpHere.dom.test.tsx`.

## Open there, copy there

Lane N6 (plan two). Two more rows of the manage table (`MANAGE_METHODS`, row `manage`), sent on the window's lane to
that computer through the box, judged by `mayAct` on the box (relay.ts `manageRefusal`) and again on the computer
(`manageRule`): the giver's window to his own computers and the box; an `own` computer to the other `own` ones and the
giver once he turned it on there. Never a given or managed computer (the managed fence refuses both on the box and on
the computer, `managedLaneRefusal`), never the Windows VM or another computer the box does not list (`manageRefusal`'s
"reaches only a computer the box knows"), never the box from an `own` key (`OWN_DENIED`). The shared rules are
src/shared/copyThere.ts; the host's src/main/server/copyThere.ts; the window's lib/copyThere.ts and chrome/CopyThere.tsx.
A host that takes them says `copy.there` in its features; an older one is not offered.

- **Open on…** `ui.open {thread: {id, host}}` or `{received: path}`. That computer's Docket brings a window forward
  and opens the thread by its host's id, as a press on a master in the menu bar does (tray.ts `openWindow`, the
  `tray:open` channel), or the file in the app's own viewer (`tray:open-file`): never the system's opener. A file opens
  from afar only inside that computer's `~/Docket/Received`, by its real path (`ReceivedCopies.openable`), so a far
  caller never puts any other path on his screen. The box has no window: there it is refused in words
  (server/uiOpen.ts, set by the main process), and the window offers no Open on the box. The thread menu's "Open on"
  submenu (ThreadHostChip.tsx, beside Move to…) lists each computer, disabled with its state while it cannot take work.
- **Copy to…** a file of this window's own computer, from the file tree's menu ("Copy to", files alone). The window
  reads it in pieces of 512 KB (`copy.read`, local) and sends each as `copy.piece {copy, name, size, offset, data}` on
  that computer's lane before reading the next, up to 64 MB (`COPY_LIMIT`). That computer writes them in order under
  `<userData>/copies/incoming` and moves the whole into `~/Docket/Received` under a free name ("deck 2.pdf"); a piece
  out of order, past its size or past the limit ends the copy, a copy quiet 10 minutes is dropped, and at most 8 run at
  once. The name is the last part of what the sender said, so no path lands anywhere else. His phone sends none: it
  holds no file of a computer. One toast counts the copy as it goes and says where it went, with Open there.
- **Onto the giver** a copy from another computer's lane waits for his press (`copyHeldHere`): it is kept under
  `<userData>/copies/held` across a restart, and his windows there hear `copy.held` and the `copies-held` push. Each is
  a toast that stays, "Mac mini sent deck.pdf" with its size, Keep and Discard (`copy.decide`, local alone); Keep lands
  it in Received. The giver's own window and his window onto the box land a copy at once.
- **A managed computer's files** leave it only as Work's held copy-out, as before: its window opens no lane to his
  other computers, and the box takes no `copy.piece` from its device key.

**Tests.** `src/shared/manage.test.ts` ("Open on… and Copy to… (N6)"), `devices/hostRules.test.ts`,
`devices/managedFence.test.ts`, `server/copyThere.test.ts` (pieces, names, refusals, the stale drop, the cap, the hold
with Keep and Discard, what `ui.open` may show), `renderer/lib/copyThere.test.ts` (targets by key and kind, the pump),
`chrome/CopyThere.dom.test.tsx` (the submenus, the toasts, Keep and Discard), `chrome/FileTree.dom.test.tsx`.

## A link in a thread opens where he sits

A press on a file link of a thread, on a file its words name in code, or on a read's row opens the thing on the computer
the window is on, wherever it lies. The window does it (`lib/links/`): `find.ts` asks the computers, `carry.ts` copies,
`open.ts` acts and says what stood in the way; one rule for what may open is src/shared/linkOpens.ts.

- **Where it is.** The computer the address names is asked first: `file://macbook-pro/Users/…`, the computer's name in
  small letters with dashes (`computerSlug`) or its id. The Mac tools' words teach threads that form. Else this window's
  computer, the thread's and the bridge's Mac are asked at once (`fs.inspectPaths`): what this computer has is opened.
  Where the thread's computer holds the path too, the thread's is taken when the path is its own (its folder, a project
  there, a row of its tools) or when the two are not the same bytes. In none of them, every other computer of his
  is asked. A path no such system can hold is never asked of it (`mayHold`).
- **How it opens** (`wayOf`). Code, text and media open in Docket's editor or viewer from where they lie, at the line,
  so an edit reaches the file itself. A page (`.html`) is code in a project and opens in the browser elsewhere. A document of a job's thread
  opens in the job's Files, and falls to the next rule when that place may not hold it. Any other document opens in this
  computer's own app, and a folder in its file manager. A name that says nothing is read first: text is shown.
- **A copy** is made of what lies on another computer, into Downloads/Docket under its own name (src/main/linkCopies.ts).
  `linked-copies.json` in the app's data says which copy is of what: the same version is used again, a newer one takes
  the old one's place, and a copy he changed stays and the new one takes a number. A file past 2 GB is asked for once. A
  folder past 5,000 files or 2 GB is shown where it lies instead (chrome/FolderLook.tsx). Links, keys and sign-ins inside
  a folder stay behind and are counted.
- **The bytes** come over the window's own lane by `fs.readPart` (parts of one version) and `fs.tree`
  (server/fsCarry.ts). Both are `read` and pass the path fence as every `fs.*` read does: past the roots for his own
  desktop alone, never a key, a sign-in or the app's data ([remote-access.md](remote-access.md) "The path fence").
- **Through the box.** A computer the window has no link to is asked over its relayed lane, so every `fs.*` call this
  makes needs a row in `RELAY_METHODS`, on the box and on that computer (`LINK_READS` in contract-relay.test.ts). The
  rows came after 1.0.574: until then such a press said "fs.inspectPaths does not relay to another host". A computer
  still without them is named as one to update, and never hides what the others answered.
- **A press never runs anything.** The main process alone opens, and only the kinds on a list (`OPENS`: documents,
  pictures, sound, film, pages, archives). Every other file is shown in its folder: an app, a script, a shortcut, a kind
  nobody listed. A link on the disk is judged by what it stands for, a folder with an ending or an app's insides is only
  pointed at, and a copy never carries a run bit.
- **Reveal in Finder** on a link or a file tree's row shows the thing, or the copy once made.
- The phone has none of this: it opens a file in its own viewer from the thread's computer.

**Tests.** `src/shared/linkOpens.test.ts`, `src/main/linkCopies.test.ts`, `server/fsCarry.test.ts`,
`renderer/lib/links/*.test.ts`, `renderer/lib/paths.test.ts` ("parseLinkHref"), `chrome/FolderLook.dom.test.tsx`.

## One of his own computers

B1 turns `own` on: the giver picks it in the setup link's dialog, or with Change… on the computer's page, and the box
gives that computer's device key everything an admin key has less a deny list, at once and until Remove. The whole
account, its deny list, the giver's fence and what a stolen one can do: [pc-setup.md "One of his own
computers"](pc-setup.md#one-of-his-own-computers-b1).

**Tests.** `src/shared/computerKind.test.ts` (every rule names every kind, `mayAct` as a table, a verb with no row),
`devices/binding.test.ts`, `devices/giverDevices.test.ts`, `remote/relay.test.ts`, and
`computers/ComputerPage.dom.test.tsx` ("its kind").

## A home per computer

Each computer names its home directory when it registers with the box (`peer.register`'s `home`), and its home and
work root in every memory exchange and harness manifest. The last one heard is kept by environment id
(`PeerHomes`, src/main/server/remote/peerHomes.ts, under the setting memory sync started, `memory-sync:peer-homes`).
Any home is kept, and a POSIX one or a Windows drive path makes a map (lane G3: a PC's home spelled `C:/Users/name`,
pathMap.ts `pathKey`; a PC's path read in a text with any separator). Three readers:
memory sync and harness sync translate a writer's paths onto this host's (`translationBetween`: between two Macs, or
a PC and any computer, the homes and work roots alone; to or from the box the shipped map with its Mac side moved onto the Mac's own home,
`rebaseMacHome`), and a far start maps the caller's folder with its home (`hostPathFor`'s `homes`,
crossHostThreads.ts; `callerHome` on `project.ensureLinked`), so a Mac whose user is not `landon` still finds its
checkouts. A computer whose work root is its home (a PC set up from nothing) has one path for both. `translationBetween`
reads it as the home, and harness sync and the skills store keep that: what they carry lives in the home. Memory sync
alone reads it by the name that follows: a dot-name or a folder the system makes in every home is the home's, any other
name a checkout under the work root (`memoryTranslation`, `livesInHome`), and sends a computer no file whose path does not come back from it as itself (docs/box.md
"Two folders here that are one folder there": read as the home, the box kept every project's memory twice and sent
half its files to the PC every round).
Memory sync's walk of a host's files runs on a worker thread and a busy host turns an exchange away (docs/box.md "The
walk runs on a thread"). Tests: `remote/peerHomes.test.ts`, `crossHostThreads.test.ts` ("a Mac whose user is not the one the map
was written for").

## A managed computer

A computer someone else administers (his Purdue PC) is fenced once the giver marks it managed with
`devices.kind {envId, kind: 'managed', by, sector}`, or swaps its old full key for a managed computer's device key
("A full key swapped in place", below). Nothing changes for a computer until then; the Purdue PC holds an old admin key
with no binding until he presses Change to a managed computer… for it. The fence is one list,
src/main/server/devices/managedFence.ts, read on the box (by the binding, `managedBound`) and again on the computer
(by what the box's host list says of it, `ManagedHere`).

**May never reach it.**
1. A key that acts. Its key stays a device key; `own`, `give`, deploy and minting are not in it.
2. His accounts. The box tells the giver each kind it sets (`device-kind` push, `GiverDevices.heardKind`), and the
   giver sends that computer a manifest with no account at once and every time after (`GiverDevices.manifest`); a
   giver that was away learns the kind from `devices.list` at its next catch-up, before its next manifest.
   The box refuses to keep a letter that names an account for it and hands it no older one that did
   (devices/mailbox.ts `post`, `mail`), and answers its `accounts.pull` with nothing (`admittedFor`). Accounts it
   already holds leave when that empty manifest lands, which the giver sends the moment the box tells it; if none
   ever lands, its lease runs out and they leave then.
3. Copies at rest of what his threads read. The box refuses its peer socket the follower reads
   (`MANAGED_FOLLOWER_READS`: `skills.list`, `skills.get`, `addons.list`, `rules.get`, `defaults.get`, `plans.get`,
   `review.get`, `project.settings.get`). On the computer the store, rules and project-settings followers stop
   (`fenced`), and the first time it hears it is managed it removes its skill and add-on rows (the skills
   materializer then drops them from what `.claude`, `.codex` and Muse's config link to; its superseded build under
   `<userData>/harness` stays up to a day, `SUPERSEDED_KEEP_MS`) and puts the synced rules back to Docket's own
   (`purgeManagedCopies`, `RulesSync.clearHere`). A purge that stops is owed and runs again at the box's next word
   (`managed.purged`); a pull already under way writes nothing once the fence is up. Harness config and memory sync are off there
   and their switches refuse (`MANAGED_SYNC_REFUSAL`). Its window's Settings → Skills and Add-ons read the box's
   link instead (lib/everywhere.ts); its window socket may still read them live. This guards the disk; a changed
   client holding the key could still read them live.
4. Threads from afar. Every call the box sends down passes `managedCallRefusal` before it is sent
   (`PeerCalls.setCallFence`) and again when it arrives (`ManagedHere.callRefusal`, ahead of every handler): no
   `thread.start` but Work's `probe` and `call` asks, no `thread.spawn`, no workspace-link ask, no Mac-bridge
   command, file or job, no publish, no add-on sign-in, no simulator, no `/mcp` call through the box (`relay.facade`),
   and of `thread.*` only the reads and stops of threads the caller started there (`list`, `events`, `check`, `wait`,
   `interrupt`, `pause`, `archive`): nothing drives a thread there, takes one over or reads one it did not start
   (`thread.adopt`, `send`, `resume`, `answer`, `read` are refused). A Work thread's computer use there
   (`mac.computer` marked `hold.work`) and its picture go as today. Its thread cap is 0 for every caller, fixed
   (`CrossHostThreads.capOf`), whatever "Threads at once" says.
5. An order from afar beyond its name, Update Docket, Restart Docket and Remove. A lane the box carries to it (his
   phone, another window) takes only the reads of its threads and its state (`MANAGED_LANE_READS`: the catalog,
   threads, their rows and notes, the queue, masters and times); every other method, any read of its files,
   checkouts or Work among them, is refused, and so is a method added later until it is named there
   (`managedLaneRefusal`, asked by the box's relay, `HostRelay`, and again on the computer for every remote caller).
   `MANAGED_ORDERS_FROM_AFAR` lets `host.name.set` through; the lanes that add update and restart add their methods
   there. Its own window is local and keeps everything.

**Kept for Purdue's job.** The Work rows its window uses that a device key lacks are granted back for its own
sector only (`MANAGED_GRANTS`, `managedRequestRule`): `work.office.filesCopySet` and `work.routines.save` for a
Work workspace of that sector (a save that names a routine, only one already in such a
workspace), `work.routines.remove` for a routine in one, and `work.office.vmSync` for the VM's own job
(`VM_SECTOR`, purdue) while the box holds its workspace. Not granted, since each reaches every job on the box:
`work.set`, `work.office.filesSetRoots` (whose handler takes only his own desktop anyway), `.filesCopyOut` and
`work.browser.video`; nor `work.mail.setWaiting`, whose handler takes only an admin key, so his Purdue window loses
that setting (G2b's dialog names it). The list was read from the code: the box keeps no record of which methods a key has called.
The window still hides a control its key's caps lack, so it offers the granted rows only once the swap below gives
the PC its device key.

**Not widened, and said plainly.** Its key still holds `operate` and `approve`, so its window can start a
full-access thread on the box. That is plan two's choice ("Purdue's fence"); the swap's dialog offers the narrower key.

## A full key swapped in place

The Purdue PC was linked on 2026-11-24 with an admin key minted on the box by hand, before setup links existed. That
key can mint keys and deploy the box, Remove cannot cut it (no binding), and Purdue's admins can read it. One press on
the giver swaps it for a managed computer's device key, with nothing done at the PC (src/main/server/devices/rekey.ts,
the computer's half in rekeyHere.ts).

**His press.** On that computer's page in the giver's window, the Kind row of its Permissions ("Holds a full key") offers Change to a
managed computer… (`ManagedSwapButton`, only where the box says the host is on a full key, this window is the giver's
and a Work job exists). The dialog (computers/ManagedSwap.tsx) asks the box first (`devices.managed` `preview`, then
the box's `devices.rekey` `preview`) and lists, before he presses, the keys that end (the full key and every live key
it made) and what the computer loses (`MANAGED_LOSES`, src/shared/computerKind.ts: making keys and setup links,
deploying the box, changing skills, rules and add-ons, the Work rows not granted back, its copies of what his threads
read, threads started on it from afar). Managed by is filled from the Work job; one switch, Its threads stop at edits,
gives the narrower key (no `approve`). Change waits up to a minute for the swap; past that the dialog's footer says the time
it has until. The box says why it cannot run when it cannot (not linked, a
device key already, the giver's own key, the box's own socket, a swap under way).

**The steps.**
1. The giver's `devices.rekey` `start` (`give`; only the giver's key, never the box's own socket) keeps the swap
   (`device_rekeys`) and pushes `device-rekey-offer` down the socket the full key registered: the giver's signing key
   from the box's giver record, the box's id, the end 15 minutes on.
2. The computer, holding no pins, signs a claim with its device identity (made then if it had none) and sends
   `devices.rekeyStep` `claim` on that same registered socket. The box checks the key, the socket, the signature and
   the swap's end, mints the device key (`created_by` `rekey:<id>`), and binds the same env id to it in one commit.
   Until the swap is done that binding is not the computer's yet (`DeviceBindings.swapWaiting`): it has no kind (the
   host list, sync options and fences read the full key, as before) and the account sync admits it as before, so a
   swap that ends undone leaves the computer as it was; only the new key's proof reads it.
   While the swap waits the full key still registers as that computer (`DeviceBindings.setSwapping`), and each time it
   does the offer goes again (`Rekeys.registered`): a claim asked again with the same identity gets the same key id
   under a new secret, so a restart that lost the answer goes on.
3. The computer keeps the key in its vault (`~device-rekey`) at once, opens a second socket with it (`openKeyProbe`,
   remote/peers.ts: never a link Peers keeps, never writing the saved row), and sends `devices.challenge` and `prove`;
   it never registers as a peer, so its first socket keeps answering. Then `finish` on that proved socket: in one
   commit the box marks the computer managed (`by`, `sector`), revokes the full key and every live key it made, which
   closes their sockets, and the swap reads done; then it tells the giver (`device-rekey`) and the computer reads its
   sync options again.
4. The computer writes its pins (given.ts `pinGiver`), which seals the box's saved row onto the new key; the row takes
   the device key's caps from the box's hello (`refreshEnvironmentKey`, remote/environments.ts), the links open again,
   and the vault's swap record goes. Its env id, its routes and its bridge policy for the box are its own, untouched;
   Work's `mayUseDesktop` still names it. A failure here is tried again until it lands, and at the next start.
5. The giver keeps it as a managed computer with no accounts (`GiverRekeys.keep`) and sends its activate letter; the
   first manifest, empty, follows the ack. A giver that missed the news finds the swap at its next catch-up
   (`devices.rekey` `list`), kept only while the box still binds that identity.

**When it does not finish.** A swap not done 15 minutes after the press ends on the box's sweep: the new key is
revoked and its binding dropped whole, not retired, so the full key registers as that env id again. Nobody can type
at that PC, so the way back is the box: `tc-local devices.rekey '{"op":"abort","envId":"…"}'` ends one under way the
same way (a done swap is not undone; Remove takes the computer off). A swap whose full key is already gone is never
ended that way: the new key is the computer's only one, so the sweep completes the swap as `finish` would (managed, the
keys the full key made revoked). On the computer,
the vault's record goes only when the box refuses the new key itself at its ticket (the swap ended undone, or the
computer was removed); every other failure, the box's own included, is tried again whatever the time, and a restart
reads the record and goes on (`RekeyHere.resume`). Until step 4 its saved row holds the full key.

**Not covered.** Keys made through a legacy pairing the full key opened record their pairing, not their maker, so the
sweep cannot name them; they show in the box's key list and are revoked there by hand.

**Tests.** `devices/rekey.test.ts` (each step, a failure at each leaving the full key, a finish that fails partway, the
15-minute end before and after the sweep, abort, the keys it made swept, the narrower key, the env id kept, the full key
registering again and offered the swap again, the request gates, the refusals by caller and target, the computer's
half against the box's over two sockets, a restart after the box finished and past the end, step 4 tried again, the
giver's keep and catch-up, the probe's settings), `computers/ManagedSwap.dom.test.tsx`.
The proof is `bun scripts/e2e-managed-computer.ts --swap` (after `electron-vite build`): C joins on a full key and
makes a key with it, G's press swaps it, then every fence row above runs on the swapped computer (53 checks, all
passing on 2026-12-10, on this box; not yet run with `--win`, which G2a's proof still holds back).

## Threads from another computer

Between two of his own computers there is no cap: a thread one starts on another counts against that computer's own
"Threads at once" (admission.ts) and its memory, and nothing else (his words, 2026-12-27: "the only limit should be how
many threads can run on a machine"). `ownCaller` (devices/hostRules.ts) says who is his: this computer is not given or managed,
and the caller is `giver`, `own` or on an old full key, or is the box this one links to; one that is away keeps what
it was let in with. `capOf` is then no limit, whatever number an older Docket stored; only a 0 is read, and refuses
("Its threads here", a switch in Settings → Sharing on a Mac or a PC: `threadLimit: false` on the row; a settings row
on the box and a worker). Where this computer or the caller is given, the count of before stands: on a Mac and a PC
`macBridge.maxThreads.<envId>` (default 2; `holdsBridgeCap` in devices/hostDevices.ts), elsewhere
`crossHost.maxThreads.<envId>` (default 4, at most 32), and a start past it is made and waits in line (lane E1). A managed
computer takes none.

**Tests.** `devices/managedFence.test.ts` (each refusal on both sides, a lane's rule, each grant and its sector
check, the kind heard and kept, the purge owed until it runs whole), `remote/relay.test.ts` (a lane to a managed
computer), `devices/hostRules.test.ts` (`ownCaller`), `remote/crossHostThreads.test.ts` (no cap between his own, a given PC at its cap, a managed one, Work's probe), `remote/peerCalls.test.ts`
(a fenced call is never sent), `remote/storeSync.test.ts`, `remote/harnessSync.test.ts`, `remote/memorySync.test.ts`,
`devices/giverDevices.test.ts` (the empty manifest, the kind heard), `devices/mailbox.test.ts`, `rulesSync.test.ts`,
`projectSettingsSync.test.ts`, `lib/everywhere.test.ts`. The proof is `bun scripts/e2e-managed-computer.ts`
(after `electron-vite build`): three isolated headless instances, a giver, a stand-in box and a computer set up as
given, then marked managed, each row above checked, then set back to given (49 checks, all passing on 2026-12-10).
`--win` puts C in the Windows rig as tcuser: its first runs passed the start, spawn, Work call, Mac-bridge, account,
grant and sync rows on a real install, then stopped on the script (a database copied while open; the peer half of
row 5 needs a key Windows seals to tcuser) and on a slow copy into the guest. Until a whole run passes it refuses to
start unless `TC_MC_WIN_TRY=1`. Seen there, outside the fence: a given Windows computer did not follow the box's
skills within 90 s.

## Threads see the fleet

Lane N2 of plan two (src/main/server/fleet/). A thread reads his other computers' threads through the box, inside its
fence:

- `app_list_threads` gives live threads first and then the newest, with or without `allProjects`, as many as the asking
  harness hands its model whole (`fittedList`, fleet/find.ts): 100 at most, about 40 on Codex, which cuts the middle out of
  an answer past about 12,000 bytes. A note says how many are left out and to search.
- `app_list_threads {hosts: 'all'}` lists this computer's threads and every other computer's in one such list: a far row
  has its `<host>:<id>` id and its `computer`, no transcript path. One linked project (its `linkId`), or every project
  with `allProjects`; a project kept on no other computer lists none there; a thread with no project lists every project there. A computer the box could not ask is named
  under `notReached`.
- `app_list_threads {query}` searches the threads the caller may read, here and through the box on the others, one hit a
  thread. Those whose title answers come first, from every computer: the title itself, then its start, then every
  word asked in any order (`titleRanker`, fleet/find.ts); then those whose words do, by each computer's index, with a
  snippet. Titles and words have 20 places each for this computer and 20 each for the others together (each sends as
  many, and the box lays them together), so a common word in titles hides nothing that was said.
- `app_read_thread` takes a `<host>:<id>` of any of his computers, not only one the thread started.

The ask is `thread.fleet` (`op` list, search or read; src/shared/contract-crosshost.ts). A computer sends it up its link
to the box with its thread's fence (`fenced` and `workspace` on the caller, `scope` and `sector` in the ask); the box
answers its own threads and asks each other computer the reader may read, the asker's own left out, and passes a read
on to the computer that holds the thread. The box names the reader to each: its computer, that computer's kind from
the bindings (never the asker's word) and its fence. Who may read is `mayAct`'s `threads` row, asked on the box for
the caller and for each computer it would ask, and again on the computer that answers: the giver, a box thread and
his own computers read the giver, his own computers and the box; nothing reads a given or managed computer, and a
given, managed or old full key reads nothing. A computer the reader may not read is not asked and not named.

Each thread's own computer judges it by the one read rule (`fleetSees`, fleet/threads.ts, over work/scope.ts
`readAnswer`; [workspace-links.md](workspace-links.md) "Who reads what"): every thread of his, one that carries a job
under the line naming it. A job he keeps to itself and a mail chat are read only from inside; a read of one is refused
by the job and the switch, and a list ends with a line for it. A reader a routine may sit above, or whose computer
does not say, sees plain code threads and what a link grants. The reader's computer stamps its fence, the job it carries (`job`), its
workspace and `routine`; a workspace and a clean line count only beside the fence stamp. Subagents and archived threads
are not listed. The Purdue PC, being managed, neither reads nor is read.

A far list judges a computer's threads live ones first, then the newest, and stops once it holds `FLEET_LIST_MAX` (100) it may show, so a
computer with thousands of threads judges about as many as it lists. Within one ask, a job's host is asked once
whether its link still stands, however many of its threads are judged. A search still judges every thread, since any
of them may hold the words.

**What a job keeps.** The computer that holds a job's thread asks the job's home whether the job keeps its threads
(`thread.fleet` op `keptJob`, fleet/keptJobs.ts): a computer asks the box, the box asks the home. A computer asks, and
answers the fleet for, only the box it is bound to (`boundBoxOf`). A far thread the reader did not start is read
through the box, around one message too (`seq`), never by `crossHost.events`.

**Branch claims.** The box keeps one claim per linked project and branch (fleet/claims.ts, the setting `fleet.claims`).
When a thread's command makes a worktree branch in a linked project (the thread resources ledger,
threadResources.ts `branches`), its computer claims it with `thread.claim`; a branch another thread holds answers who
holds it, and the thread is told in a host line (`<branch-claim>`) to take another name. A claim is freed when its
worktree is removed, when its thread lands or is archived, and lapses after a week. Only the giver, the box and his
own computers claim. A claim is advice: a box out of reach is logged and the branch stands.

**Tests.** fleet/threads.test.ts (the rule, the box's fan-out, the refusals by kind), fleet/tools.test.ts (the tools on
two real registries: a code thread on one computer cannot list, search or read a Work job's threads on the box; a Work
thread reads only its own job's; a given, managed or old key sees nothing), fleet/claims.test.ts,
computerKind.test.ts, promptBudget.test.ts.

## Host facts and `hosts.facts`

Each computer pushes a small stamped record of itself with its presence: load, threads (running, waiting, the cap,
the slots free to the computer it tells), whether he is at it, what it has, its Docket, its agent apps' versions (`apps`). Only the parts that moved
ride a presence; peer.register carries them all and replaces what the box kept. The box keeps the newest of each
part per computer, only the slow ones while a link is down, and answers
`hosts.facts`: every computer with its presence (link, since, screen, power) and facts, its own first, and his order
(`hosts.order`). A `hosts` push says when one moved, a `hosts-order` push when his order did. Overview's
sentence reads it. A computer's free slots are worked out per link, so when its caps on a Mac move
(`macBridge.limits.set`) that link alone hears the facts again at once (relayServe.ts `limitsMoved`). The whole
account: [host-load.md "Host facts"](host-load.md#host-facts).

## One state for a computer

Lane H1a of plan two. src/shared/hostState.ts folds what a window knows of a computer into one state and says it in
one set of words: `hostState` takes this window's own link (its registry status with the 4 s grace, `DEGRADED_GRACE_MS`), the box's
presence of the computer and its facts; `hostWords` gives the word, the sentence, a detail with its time and the
dot's tone. The table and the rules are docs/DESIGN.md "A computer's state".

The window keeps every computer each link lists (lib/hostFacts.ts `rows`), not only each link's own row: one feed
for the window (`ensureHostFeed`), started by the first reader, asks `hosts.facts` once a link opens, takes its
`hosts` and `hosts-order` pushes, and forgets a closed link's rows. lib/hostState.ts reads it: `useHostState(id)`
(the box's entry and the facts for that one computer, so a push re-renders only its rows), `useHostStates()`,
`hostStateNow(id)` for a menu as it opens, and `hostLabel(id)` for a glyph's or a chip's hover. `linkWords` and
`linkFact` (lib/connection/degraded.ts) hand their words to `hostWords`. All of it is in the window's first paint, so
none of it imports zod or the ETA words: host facts' merge and order helpers live in the leaf
src/shared/hostFactsMerge.ts, and `hostWords` takes its clock from the caller (a detail's "since 9:14 AM" is said
only where one is passed: `clockTime` in the composer's picker).

Moved so far: the rail's dimming and held host verbs (chrome/hostOffline.ts), `HostGlyph`'s label, the thread header
chip's host line, Move to… and its reasons (lib/threadMove.ts `moveTargets` takes `heldOf`), the composer's host
picker (every computer, one that cannot take the thread disabled with its word), and the line over the composer.
Lane H1b moved the rest of the desktop: the master board's rows, held presses and link waits (`rowHost`, `hostSaid`,
`causeWords`), the Masters page, search's footer and its empty line (`awaySentence`, beside `hostWords`: several
computers away in one sentence), Overview and a computer's Load section, the Computers page's empty state, the line under a computer's page title
("Offline since 9:14 AM", "Signed out") and the settings list's row ends (`awayWordOf`; J1c took Settings → Updates'
rows and the list's computer rows into the Computers place). The right panel's subagent rows, the Inbox, dev servers, the Away review and Work's
links and column draw `HostGlyph`, whose label is the one state's. Readers that fold states themselves re-read on
`useHostStatesKey`, which moves only when a computer's state does, never on its load; `useHostWord(id)` is the word a
row that names the computer says. `linkMarkOf`, a second wording no surface read, is gone, and
lib/hostWordsGuard.test.ts now reads every file of the renderer. Not yet folded, since no lane sends them: an update
waiting, agent apps, what needs him, sync.

Lane H2 carried it to the phone, the iPad and the tray. ios/TempCodeClient/…/Shell/HostState.swift is the fold and the
words in Swift (`HostState`, `HostWords`, the four-tone `HostTone`, `awaySentence`), read from the phone's own link and,
for a host the box relays, the box's presence over an open or held lane; `EnvironmentClient.hostState` is a client's.
One `HostDot` draws every dot (the green one is gone), `HostKind` gains the desktop glyph for a PC, and the Computers
rows, Home's host card, the status line, the composer's block line, the board's wait on a link, search's foot, Work's
away lines and the Masters page say its words. The box's relay refusal keeps its wire text for older phones; the phone
says it as "The Mac is offline" (`RelayRefusal`). The phone has no host facts yet, so it says no "In use". The menu bar
item's line for a host whose link is down is its sentence (mastersWatch.ts `awaySaid`, from `PeerLink.refused` and
`downSince`). The guard reads every Swift source of ios/ too.

**Tests.** src/shared/hostState.test.ts (the fold and the words as tables, `awaySentence`), lib/hostState.dom.test.tsx
(one computer's push re-renders its rows alone; the feed; `hostWord`, `hostStatesKey`, `awayWordOf`),
lib/hostWordsGuard.test.ts (the whole renderer and ios/), HostStateTests.swift (the phone's fold and words),
mastersMenu.test.ts and mastersWatch.test.ts (the tray's lines), useMasterModel.test.ts, boardModel.test.ts and rowBody.test.ts (a
row's host), lib/crossHostSearch.test.ts, and the dom tests of MasterView, MastersView, LoadSection, Overview, ComputersView,
Updates and ComputerPage, the dom tests of HostGlyph,
DraftHostPicker and ConnectionLine, lib/threadMove.test.ts, chrome/hostOffline.test.ts; on the host,
remote/hostsTable.test.ts (`orderMoved`), remote/relayServe.test.ts (`limitsMoved`), remote/macBridge.test.ts
(`onLimits`), and hostsFacts.server.test.ts (B2's wiring in index.ts on a real server).

## A window sees every computer

Lane C4. A desktop window links to its own computer and to the saved hosts it holds keys for (the box). Each other
computer the box lists (`hosts.facts`, the window's one host feed, lib/hostFacts.ts) joins the window's registry as an
environment of its own whose sockets are relayed lanes through the box (src/renderer/src/lib/farHosts.ts): the box's
routes and key, the box's ticket, `host=<id>` on the URL (docs/box.md "The relay"), the environment marked `via` the
box. The rail, the launch mirror, search, read marks, Overview's meters and a computer's Load section then take it as
any linked host, with no change of their own.

- **Who.** `mayOpenLane` (src/shared/computerKind.ts) on the caps of the window's key to the box: the giver's window
  (`give`) opens one to every computer the box lists; an `own` computer's to the giver and the other `own` ones (the
  kinds the box carries its lanes to, `ownLaneRefusal`); a given or managed computer's window, and an old full key's,
  to none. The box refuses the rest too: a device key with no `own` opens no relayed lane (`laneRefusedTo`,
  listener.ts, 403). The box names `give` in the hello it sends to the giver's key once per socket.
  If the giver moves to another key, the window learns of the move when it next connects.
- **What stays.** A computer the window already links to itself is never relayed, and the first box by id that lists
  one carries it. A far computer stays while the box is out of reach: only the box's answer, its key or its removal
  drops one, so a blip clears nothing. Closed relayed lanes pause (`setPaused`) while the carrier box is not open
  and while the box's current or last known word (`hostFactsStore.lastLinks`, kept across carrier blips) says the
  computer's `link` is down (the box would refuse each dial with a 503); once the carrier reopens, computers that were
  up unpause and redial at once without waiting behind `hosts.facts`, while any computer last seen down stays paused
  until the box says it came back (live relayed sessions stay open when paused). A
  lane mints at the main process each time and keeps no spare ticket (the spare is the box socket's own), beats no
  heartbeat of its own (the box's speaks for the path; the box's lost socket probes its lanes), and asks a method
  the box will not carry once (`EnvLink`'s `NOT_RELAYED`). docket-perf.md "Host facts and far computers".
- **Asked only when shown.** A far computer's catalog, doctor and agent apps are not asked when its lane opens; its
  model picker asks for them. The lane does not carry `hosts.facts`: the box's list says the computer.
- **First paint.** The launch mirror keeps a far computer's environment beside its rows (`launch_mirror_hosts.
  environment`, written with its first list), and the boot read lists it after the box it rides while that box is
  saved (src/main/bootMirror.ts, `farOfSaved`); the server forgets it with its box. On hydrate, relayed environments
  start paused while their carrier box is not yet open and unpause as soon as the carrier opens (unless the box's
  last word said down).
- **Its page.** Overview lists it with its meters, and its line opens its page in the Computers place
  (`ComputerDetail`, lane J1c), as for any computer the window links to. The page reads what the relay carries (`RELAY_METHODS`: `admission.get`, `limits.settings`,
  `keeper.get`, `doctor.get`, `antigravity.path`, `userServers.get`, `host.name.get`, `host.readiness`, `load.get`
  since C4, `power.status` since D1b), and its setters by the manage table ("Managing another computer"): a control
  is offered where the table lets this window's key set that computer's kind (`useHost`'s `may`, `farMay`), else
  words. The stuck clock sits with the listener's settings (`remote.*`), which never cross, so a far page leaves it
  out. A managed computer's lane takes only its own reads and its name (`MANAGED_LANE_READS`, `MANAGED_ORDERS_FROM_AFAR`).
- **Its pages and media.** A page a thread showed (`html_render`) and a file in the viewer load by address
  (`tempcode-asset://…?host=<id>`), which this computer's main process answers. It has a link to the box alone, so for
  a computer behind it the main process opens a lane of its own through the box (`FarLanes`,
  src/main/server/remote/farLanes.ts), reads `page.read` or `media.read` there, and closes it after a minute with no
  read. Until 1.0.573 it looked for a direct link only, and every such page said its host was not reachable. The box
  and the far computer both have to carry `page.read` (`RELAY_METHODS`): one on an older build answers `forbidden`.

**Tests.** `remote/farLanes.test.ts` (one lane for many reads, a dropped lane dialled again), `bun run script:e2e-far-pages` (a box and two computers), `lib/farHosts.test.ts` (who sees what, a direct link wins, a box out of reach keeps its computers, a
removed box drops them, routes and keys followed, a return dialled once), `lib/connection/registry.test.ts` (the
box's ticket, `host=`, no spare), `src/shared/computerKind.test.ts` (`mayOpenLane`, `laneRefusedTo`),
`remote/listener.test.ts` (a given computer's lane 403, an `own` one's on to the host's reachability),
`src/shared/contract-relay.test.ts` (the reads cross, the setters do not), `bootMirror.test.ts` and
`lib/tcserver/launchMirror.test.ts` (the far computer in the mirror), `settings/computers/ComputerPage.dom.test.tsx`
(its page reads and shows words).

## Placement

`pickHost(need, hosts, order, caller)` (src/main/server/placement.ts, pure) picks which of his computers takes a
thread nobody sent by id. It reads `hosts.facts`' rows (presence, kind, facts) and his order.
Docket trims each need and ignores case, so an unnamed start with `needs: [" Windows "]` looks for a Windows PC.

For a job without a repo, `CrossHostAgents.placeJob` first tries the open home.
If the home cannot take the thread, it passes the `work` need and any other needs
to `pickHost`. It considers the local computer, the box and reachable giver or
`own` peers. The destination checks Work, LifeOS and the [job](work.md#running-a-job-elsewhere)
before it starts a thread. A move asks the destination to prepare the same job.
An unnamed start or spawn with no extra needs stays local on the job’s home
or an independent copy. It need not wait for the box or a LifeOS status update.

1. Only his own computers whose link is up: the giver, `own`, an old full key (`ownComputer`). Never a given or
   managed computer, or one whose kind the box cannot tell, and the asker only for `any`. The Windows VM is never a
   host row.
2. Those on the platform a need names: `mac`, `windows` and `linux` are read in the row's platform, never in the
   facts (`PLATFORM_NEEDS`, `meets`); two platforms meet none.
3. A request for `work` needs `has.work: true`. The computer must have Work on and LifeOS connected. A computer
   that says nothing about Work cannot take the thread, even if it has a free slot. For every other need in
   `has`, a computer that says it lacks one is out. A computer that says nothing comes after those that have it.
   `screen` needs both `display` and `computer`. No computer reports `xcode`, `simulator` or `signing` yet.
4. Screen work goes to a computer he is not at (`here`); the one he is at takes it only when no other fits.
5. His order, the rest by name.
6. The first that is open: a free slot for the asker (`threads.free`) and nothing tight. None open: the shortest
   line (`threads.waiting`), and the start waits there (E1).

Its answer says where and why, naming what is short on each computer it passed ("Mac mini: MacBook Pro 16 has no
free slot", "Mac mini: tempcode-box is at 97% memory"; `shortWords`). Who calls it:

- `mac`, and other needs that default to a Mac, on `spawn_agent` and `app_start_thread` (crossHostAgents.ts `place`, with
  his order then the default Mac as the order). `placeStart` (orchestration.ts) fixes the host once, so the catalog
  check and the start read the same answer, and the answer carries `placed`. A named host that lacks a need gets
  a refusal by name. When a start asks for `work`, even a named host or the linked box must report it. If the
  attached Mac cannot confirm Work, `mac` looks for another Mac that can.
- `any` (`ANY_HOST_ALIAS`), and `needs` naming `windows`, `linux` or `work` with nothing named (`needsAnyComputer`): every
  computer of his reachable from here and this host too, in his order (`pickAny`). The box takes `linux`, his own PC
  `windows`; the Purdue PC and the Windows VM never. A pick of this host starts the thread here, `placed` saying why;
  a batch entry or a far call that resolves `any` to this host is refused with "leave environmentId out". A host that
  keeps no facts refuses `any`: name a host.
- A box thread's computer call with no Mac chosen (computer/chooseMac.ts): placement picks a Mac with `screen`, one
  card asks "Use <Mac> for this thread's computer use?" (full access answers it at once), and the thread keeps it as
  its Mac bridge. A thread of a job is given only a Mac he left on in the job's settings. A box thread is offered the computer tools only once a
  Mac is chosen, so this meets a thread whose bridge was turned off or whose Mac went away; `mac_*` tools arrive at
  its next turn.

### Placement by load

His words, 2026-12-27: "I don't want us to strictly decide where every work goes, just load balanced towards whatever
can take it at that time." No project belongs to a computer. A batch's build or research thread that names no computer and no need is placed by the app, not by the master's good will.

- **Which starts.** `placeBatchStart` (apptools.ts), asked by `app_start_thread` before `placeStart`: an
  `implementation` or `research` thread started by a master or a thread of its batch on this host, in a linked project, with
  nothing that only this computer has (`planPath`, a plan its starter carries and it would inherit, `seedThreadIds`,
  `after`, `from`, `master`, `workspaceId`). `environmentId: "here"`, this computer's own id, or `box` on the box
  itself pins a start to this computer whatever the load (`pinsHere`, `pinnedHere`: read once at the top of
  `app_start_thread`, so a linked task's start and a run plan thread set to this computer keep it too, and by
  `placeStart` for `spawn_agent`). A pin with a need this computer lacks is refused in words, never dropped. Never a plain protected
  thread's, a model test's, or one a far master owns: those start as before. A job's thread is placed where its work is
  a repo of the job with a copy here (`jobRepoProject`): the repo a thread stands in, or the one its `workspaceId` or
  `projectId` names. It then starts there as one sent by name does, inside the fence and with the job's home asked
  about the link (workspace-links.md). A Mac or PC he turned off in the job's settings ("Computer use on <computer>",
  `confirmFarDesktop`) is not in the pick, nor is one the job's home cannot answer for: it is asked before anything is
  sent, and with no other computer the start runs here. In the job's own folder it stays at the job's home (`placeJob`). A plan and a
  look stay with their master, which reads their file here. A report stays on the computer its thread ran on: the
  settle its starter hears carries the report's path there and its TL;DR (`farSettleLines`), and a research thread that
  must read this computer's threads, logs or live data passes `here`. A
  computer-use thread (`role: "computer"`) works the screen of the computer its starter is on, so it stays. A
  helper (`spawn_agent` with nothing named) stays with its parent, whose worktree it reads; on a host short of
  memory the running cap holds it ("Waiting for memory"), and nothing else holds it for load.
- **Among which computers.** `CrossHostAgents.placeBalanced`: this computer, and each of his own reachable from here
  whose `checkouts` fact holds the project's link id and whose catalog serves the same start: the start is resolved
  here first (the master's recipe laid on it), and another computer takes it only with that provider, model, effort
  and window (`startRefusal` on both; never the far computer's own default in its place; a computer that sent no
  catalog is never picked). The box reads its own
  table; a desktop asks the one box it links to (`fleetTable`, one ask for ten seconds of starts, 2.5 s at most) and
  stays on itself when the box does not answer.
- **The pick.** `pickHost` with `balance`: of the computers that are open (a free slot and nothing tight, host-load.md
  "Tight, measured"), the one with the most free room (`roomiest`, src/shared/hostRoom.ts). How full a computer is (`fullness`) is the fullest of its memory, its CPU (cores busy
  or the load a core), its threads a core and its disk, each a share of its own size; the disk counts free bytes under
  200 GB, or under a quarter of a smaller disk. Two within a tenth (`NEAR`) are as good as each other, and his order says
  which: where he set none, `defaultOrder` (a computer with no screen first; then those he is not at; then the one he
  is at; no name is written anywhere). The computer he sits at counts a quarter fuller (`HIS_SHARE`) while he set no
  order; in an order of his own he has said where it stands. A `mac` start keeps his order: the first Mac that is open.
  How many threads it runs for its cores fills a computer and never shuts it. Tight is read here from the numbers of the newest report
  alone (`openNow`), though a computer calls itself tight only once two reads agree. A computer not heard from in 90 s
  (`HEARD_WITHIN_MS`: each says it is alive once a minute) reads as down, by the clock of the host that wrote the
  table: one that fell off the network keeps its link "up" until its socket ends. Each pick counts as a
  thread running on that computer, and against its free slots, while its `threads` fact still carries the stamp it had at the pick (a minute at most,
  `PICKED_KEPT_MS`; the stamp is that computer's clock and is compared only with itself), so a burst of starts in one
  turn does not land on one stale "free". None open: no pick, and the start stays where it was asked, where the
  running cap may hold it; its answer's `placed` says why it was not spread ("this computer: no computer of his is
  open: tempcode-box is at 97% memory; Mac mini has no free slot"). The same is said when no other computer of his
  can take the start and this one is itself tight or full. A helper is the one start never held for load beyond the
  running cap's memory floor: it reads its parent's worktree, so it has nowhere else to go, and the rule of this
  whole design is that work with nowhere else to go runs.
- **What still checks it.** The far computer judges the start exactly as one sent by name: its link and kind
  (`mayAct`), its fence, its project by the link, its cap. A start the pick sent wrong is refused there, and
  because the app chose that computer and the caller did not, the refusal is not the call's: the next open
  computer is asked once (never the one that refused), and then the start runs here, its answer's `placed` naming
  who did not take it ("this computer: Mac mini did not take the start"; the host's log keeps the refusal). A
  thread taken out of the batch while its answer was on the way stays out. All this holds for a refusal at the call:
  a computer that answered `starting` and refuses later reports that to the starter as any far start does, and the
  thread is not started again elsewhere by itself.
- **What a starter holds.** Any number of threads on other computers (64 until 2026-12-27): every far thread it may
  still message, a finished one and a subagent too (`held`). One that left its batch goes to `crossHost.past.<id>`, read
  by id alone (`recordOf`: a run plan's wait for what landed); one he archived there by hand keeps its record. A held
  record is never cut to keep a list short. `archive_threads` takes a master's far subagents by id too (`archiveHeld`).
- **Held back.** `hosts.held` (`HostSettings.held`, kept by the box beside his order): computers that take no new
  starts. Placement never picks one, the mover moves nothing onto it, and a thread's start that names it is refused in
  words; a start he makes there himself goes through. What runs there goes on.
- **What is said.** The answer's `placed` ("Mac mini: tempcode-box is at 97% memory and 700 ms behind", or "has less
  room: 88% of its disk's room gone"), kept on
  the far record (`notePlaced`) so `check_agent` says it again; a start a batch thread made is one line to the
  master's model at its next turn (`whisper`, which starts no turn), "Asked for" in place of "Started" while its
  computer has not taken it. No row is added to the master's transcript: the thread stands on its board under its
  computer. The run plan card names a build the app will place "Docket picks" until it starts
  (`placedByLoad`, `computerNamer`), only where the app places that master's builds at all (`placesBuilds`: his
  switch on, two computers or more, a master with no plan of its own, not one in a job's folder or a plain protected one), and then the
  computer it runs on, this window's own included; `here` is the master's own computer. The card reads his set
  again when it moves: the box says `hosts-order` again when the switch is flipped (hostsTable.ts). `list_hosts` gives each computer's `load.why`.
- **His switch.** "Balance across my computers" (Settings › New threads › Computers; `hosts.balance`, beside his
  order in the `hosts` set the box keeps and every computer follows; `balanceOn`). On unless he turns it off; off, a
  start with nothing named stays on its starter's computer, as before. A computer always says it in the set it
  answers (`getHostSettings`), so off and then on again reaches every follower; only a set from an older Docket
  leaves it out, and that keeps what is stored.

**His own starts.** A thread he starts in the window with no computer chosen is balanced too (`leastFull`,
lib/startBalance.ts, read by `chooseCopy`): among the box and the Linux workers that hold a copy of the project, whose
links are open and which are not held, the one with the most room by the same rule. Only while "New threads start on"
is the box and his switch is on. A computer he picks wins; so does his Mac when a thread there is on screen; a
draft with unsent words opens where it is. His Macs are not in this pool: a chat he starts may need nothing from them,
and "New threads start on" already names them. The phone still starts by its own rule.

Tests: `startBalance.test.ts` (his own starts), `placement.test.ts` ("a batch start placed by load": the night of 2026-12-21, past a thread a core, a need beats load, none open,
kinds), `crossHostAgents.test.ts` ("placement by load"), `placeBatchStart.test.ts` (which starts, the switch, the
master's line), `work/links/across.test.ts` (a job's), `rulesSync.test.ts` (the switch kept), `ThreadDefaults.dom.test.tsx`. 

### Moving for load

The second lane of the same brief ("Running work, not only starts"): a batch thread at rest on a tight computer
is moved to one of his computers with room, by the app, and its master's model is told in one line
(src/main/server/loadMover.ts).

- **The rule** (`movesFor`, pure, over every open batch's threads at once: two masters share one computer's
  slots). For each computer that is still tight (tight by its own word for 30 s without a break, `STILL_TIGHT_MS`:
  two of its own reads, never one reading seen twice): its threads at rest that the app may place, has not moved
  in the last 15 minutes (`MOVE_EVERY_MS`; no bar on a computer he holds back) and was not refused a moment ago, until two have left it within the
  minute (`MOVES_PER_PASS`, `MOVE_WINDOW_MS`: the time a load average takes to move); each to the computer with the
  most free room, by placement's own measure and tie rule, that is his own, reachable, holds the thread's own project (not always its master's), is not tight
  at this read, has room by the table's second column (`hasRoom`: memory under 75%, a load under 1 a core, cores
  under 70% busy, the loop under 100 ms behind, the disk under 85% of its spare gone), has a slot left after the moves already chosen, has taken
  fewer than two within the minute, and serves the thread as it runs (its catalog holds the thread's provider,
  model and effort: a Gemini thread never goes where Gemini is not). A computer that says no numbers is never a
  target.
- **Whose threads.** Every batch thread of a master on this computer, wherever it runs, and to any of his computers,
  one reached through the box too. A thread on another computer is judged there: that computer reads its own ledger
  when the move asks for it (`byTool: 'load'`) and refuses what it cannot carry whole. A Docket from before the word
  refuses it, so nothing moves.
- **A computer held back** (`hosts.held`, [linux-workers.md](linux-workers.md) "Taking one out") loses its threads at
  rest the same way a tight one does, and is never a target.
- **At rest** is `idle` with no helper at work under it, no landing under way or held, no review of it open (its
  seats run beside it on this computer and report to it here), no start still out, and nothing the registry itself
  refuses a move for (`moveBlocker`: an approval or a message waiting, a last turn still settling, and now a
  command still running after its turn, which a move would kill; that refusal holds for every move, his too). A
  running thread never moves; nor one that asks him something, is paused, stopped, errored or done.
- **What it carries** (`loadFolder`, src/main/server/moveFolder.ts). A build thread starts in the project's shared
  checkout and makes a worktree of its own. The computer that holds it finds that one live worktree in its ledger, and
  the move lands it as a worktree there with its branch and uncommitted changes. The folder must be a worktree of
  the repository the thread is recorded in, and nothing is pushed: the commits cross over the link as a bundle. It
  carries the work whole or not at all: changes that cannot be read or are too large, no worktree of its own, several, or a folder in a
  third place keep the thread where it is. Nothing of the shared checkout ever crosses.
- **What it holds.** A thread with a live dev server on a port, an isolated instance, a simulator or a computer
  session in the ledger, on this computer or on his Mac through the bridge, stays: those would be left behind.
- **Which threads.** Only a build, never a job's thread or a research thread, whose report is a file of its computer, and only one the app could have placed: marked at its start (`markMovable`, by the same
  `balanceEligible` rule `placeBatchStart` reads) whether it was placed elsewhere or stayed. A thread started on a
  named computer, with a need, with `here`, for computer use, from a plan, a job's or a marked one carries no mark
  and never moves for load. The mark follows a moved thread to its new id.
- **One count.** The mover reads the fleet as placement counts it (`fleet`, `counted`): a start placed a moment ago
  counts against its computer here, and a thread moved there counts for the next placement (`tookOne`), until that
  computer says its threads again.
- **No flap.** One move a thread per quarter hour; a target must have room, a band well under tight, so a thread
  goes back where it came from only when that computer has room again and its new one is tight, and no sooner
  than a quarter hour after. A move an end refuses (the thread began a turn meanwhile) is asked again after two
  minutes (`RETRY_MS`), not a quarter hour.
- **The move itself** is `move_thread`'s (`Batches.moveForLoad`, the same `moveMember` the tool calls): a member of
  the batch, at rest by the batch's own word, never a review seat or a protected thread, and both ends judge it as
  they judge his (`mayAct`'s `move` row, the far computer's own terms). Nothing is stopped, paused or signalled.
- **Before each move** of a pass his switch, the thread (still idle, not busy, the same folder, still marked) and
  the target's facts are read again: an earlier move of the same pass takes seconds.
- **When.** On the batch's own minute watch, and two seconds after a batch thread comes to rest or this
  computer's load facts move (`soon`); passes never overlap. Off with his switch "Balance across my computers".
- **What is said.** "Moved "Fix the parser" to Mac mini (env_…:id): tempcode-box was at 96% memory." to the
  master's model at its next turn, with the thread's new id (`whisper`; no row in its transcript: the thread stands
  on its board under its new computer). `check_agent` says why it is there (`notePlaced`). A thread that landed
  and did not rejoin the batch is said so in the same line, with the `adopt_thread` call that brings it back. A
  title and a computer's name are words others chose: each goes into the line as one plain line with no angle
  brackets (`plainWords`, placement.ts; the placed line of "Placement by load" too).
- **A next turn on a tight computer** is not held in a queue of its own: a thread that rests there while another
  computer has room is moved within moments, before its next turn in nearly every case, and one that starts in
  that gap runs where it is; with nowhere to go it always runs.

- **Why it is there.** The moved thread's transcript says it in one row ("Moved here to balance the load: … was at 96%
  memory", the manifest's `why`), as a start the app placed says "Started on …" (`placedNotice`).

Tests: `loadMover.test.ts` (the rule as a table: a resting thread moves once, a running or unmarked one never, no
flap, two a minute, two masters sharing slots; the engine over fake computers), `moveFolder.test.ts`, `batch.test.ts`
("the app's own move for load": landed but not adopted), `placeBatchStart.test.ts` ("marks a start the app may place").

**Not built.** The board's line
for where a batch's threads run and which computer is tight (the board is one
surface shared with Classic, and its wait kinds are the phone's contract); a new helper held while its computer is
tight by the table (it reads its parent's worktree and has nowhere else to go; the running cap still holds it on
memory); a start refused after its computer answered `starting` started again elsewhere.

`list_hosts` (orchestrator tool and the bridge's, `app.listHosts`) gives a thread the same rows: name, id, platform,
kind, online, whether placement may pick it (the asker's own row too, for `any`), its place in his order, what it has, whether he is at it, load and
threads. For `has.work`, true means ready, false means Work is off or LifeOS is not connected, and null means
the computer did not report it. A host that keeps no facts says so. Asking for `work` does not create a workspace
or change where a thread starts when its workspace already names a computer.

**Tests.** `placement.test.ts` (the rule across kinds and Work states), `placement.server.test.ts` (two headless hosts and a test LifeOS), `crossHostAgents.test.ts` "placement (E2)"
(with `any` and the platform needs), `orchestration.test.ts` (`placeStart` here),
`computer/chooseMac.test.ts`, `computer/bridge.test.ts` (a call with no Mac), `app-bridge.test.ts` (list_hosts and
needs), `promptBudget.test.ts`.

## A computer that drops mid-batch

Only an ordinary code member can start again from the batch copy. The host must have confirmed its fence and
press status. After ten minutes offline, the master can start it again on another of his computers from the
work the box keeps for it, by his press on the board, the master's `restart_elsewhere`, or a batch rule that is off by
default. The new computer is picked as above (`any`, or one he names); the dropped one, back, stops the old thread and
saves what it had not sent as a patch beside its notes. The asks ride `wip.put`, so no peer method is added.
docs/agents/master-threads.md "Start again on another computer", docs/box.md "Starting the work again".

## Keep Docket running

A Mac or a PC nobody sits at (his Mac mini, the Gaming PC) must have Docket open after a login and after a crash. One
switch per computer, "Open at login and keep running", the last row of Threads on that computer (`here.keep`,
`pc.keep`), does it (src/main/keeper.ts).

**The setting.** `keeper.on` in that computer's store; with none stored it is `keepsByDefault(kind)`, on only for a
computer joined by setup link as one of his own (`own`: the giver's manifest says so, `givenHost.own`) and off on the
giver and every other computer. `keeper.get` (read) answers `{offered, on}`; `keeper.set {on}` (admin) applies it, then stores it.
It is offered only in the packaged app on a Mac or a PC, never headless or in a dev build. On a Mac only when the
bundle's own Info.plist names its id, and on a PC everything is named after the executable's product (Docket.exe →
Docket), so a test copy can never write the installed app's agent, task or Run value.

**The agent.** On, the app writes `<userData>/keeper/keep.sh` and `~/Library/LaunchAgents/<bundle id>.keeper.plist`
(RunAtLoad, every 30 s, Background), then `launchctl bootout` and `bootstrap` in `gui/<uid>`; an unchanged pair is
left alone. Off unloads and deletes both. The script never owns the app. It does nothing when the `SingletonLock`'s
pid runs from the bundle, or while `keeper/installing` is under 10 minutes old; otherwise it runs `open -g` on the
bundle at a new login (loginwindow's pid changed) or while the marker `keeper/running` stands. The single-instance
lock stays the backstop.

**The marker.** Written at boot while on. Only his own quit clears it (`markerAfterQuit`); a shutdown
(`powerMonitor` 'shutdown'), an update's restart, a restart into new code (`noteLeaving` in update.ts), a signal and
a crash leave it, so the agent brings the app back. A quit that installs a release (`installsOnQuit`) also writes
`installing`, so the agent waits for ShipIt's own relaunch (releases.md "The keeper and an update"); the next boot
lifts the hold.

**Windows** (plan two's G4, `winSeam`). On, three things, none needing admin: the login item through Electron
(`app.setLoginItemSettings`, the Run value `HKCU\…\CurrentVersion\Run\Docket`), which opens Docket at every login
whatever the marker says; `<userData>\keeper\keep.exe`, a few lines of C# (`KEEP_CS`) compiled once with the csc.exe
of .NET Framework 4 as a window-less program; and a per-user scheduled task in the root folder, `Docket keeper`,
registered from `keeper-task.xml` with `schtasks /Create /XML` (`keeperTaskXml`: every minute, this user's
interactive token, least privilege, on battery too, one run at a time). The helper never owns the app: it does
nothing while a process of this executable runs, or while `keeper/installing` is under 20 minutes old
(`WIN_INSTALL_HOLD_MIN`: the silent installer takes five to seven minutes in the rig), and starts the executable
while the marker stands. A script under the task would flash a console each minute; that is why it is compiled.
The helper is compiled again only when its source changed or it is gone, and the task registered again only when its
definition changed (the app moved). Off takes the Run value, the task and the files away. A failed compile or
registration throws, so `keeper.set` refuses with the reason and stores nothing. The uninstaller leaves the task;
it does nothing once the executable is gone. Linux (the box) keeps itself running under systemd and has no row.

**Proof.** `keeper.test.ts`, `computers/KeeperRow.dom.test.tsx`, the settings map guard, on a Mac
`bun run script:e2e-updater --keeper` (releases.md), and on Windows `bun scripts/e2e-updater.ts --win --idle` in the
rig (windows-build.md "Proof").

## Update without a click

Lane D2. A waiting release or quick update installs by itself once nothing has run on that computer for two minutes,
with "Update when idle" on there (on by default for an `own` computer, off on the giver until he turns it on), and
another of his computers may say Update now or Restart (`host.update`, `host.restart`, manage rows `update` and
`restart`). Its updater's state is the `docket` host fact's `update`, so every window and the phone read "Ready to
install" or why the last install failed. The switch's home is that computer's own: Settings → Updates here
(`updates.idle`), under the version on another computer's page (`pc.updateIdle`), drawn only where its facts say it
updates itself. The rules and the proof are in releases.md "Update when idle, and from another computer"; on a PC an
install nobody pressed runs the installer silent (windows-build.md "Update").

## Update all

Lane K3. "Update all…" in the Computers place's Updates view writes a want for each computer on the box
(`fleet.update.run`, a row of `mayAct`'s `want`: any computer from the giver's window and the phone, `own` ones from an
`own` computer, never the box or the giver from one; agent apps also need its `manage` row, so a given or managed
computer takes Docket alone). A want names no version, only the newest. Each computer reads its own and brings itself
there (fleet/converge.ts): Docket by `host.update`'s engine, the box by its deploy, agent apps by K2's update; the
others go first, then the box, then the computer he pressed in; an offline one takes it on return; a version that
failed on one is held on the rest until he presses again. Remove drops its wants. The whole account is releases.md
"Update all".

On the phone and the iPad (lane J2) the Computers list's bar holds Update All… and Sync All, and each computer's page
an Updates section with its own Update…, read from the box's `hosts.facts`, `fleet.wants` and the computer's own
`doctor.get` (ios-client.md "The phone's and iPad's Computers").

## Ready for work

What a computer has and lacks to run threads with nobody at it: a section "Ready for work" on each computer's
Settings page after Agent apps (`computers/Ready.tsx`, map rows `here.ready` and `pc.ready`), from `host.readiness`
(src/main/server/readiness.ts; the rules in src/shared/readiness.ts).

**The read.** `host.readiness` is admin and in `OWN_ALLOWED`: his desktop, his phone and his own computers read it,
a given or managed computer's key does not (it says FileVault, signing and sign-ins). The host runs each command
through the exec broker on the one-shot budget, none under `sudo` (`fdesetup status`, `sysadminctl -screenLock
status` and the loginwindow read need no password), and answers again for 5 s.

**The rows are data per platform.** `READY_CHECKS` names each platform's checks in order (`darwin`, `win32`, `box`);
a platform with none reads the shared tools (bun, node, git, gh, the GitHub sign-in, checkouts). A row is `{check, title, state, word?, line,
fix?, elsewhere?}`; `Ready.tsx` draws rows and knows no check: Windows, the box and the VM were added in
readiness.ts alone (plan two, G5). A Mac's rows: Kept running (the keeper; drawn by its own switch in Threads, so `elsewhere`),
Sleep (`pmset -g`), Screen lock, Automatic login, FileVault, Display (`system_profiler SPDisplaysDataType`),
Accessibility and Screen Recording (tc-computer's grants), Xcode (`xcode-select -p`, `xcodebuild -version` and
`-checkFirstLaunchStatus`) and, with Xcode, Simulators and Signing; bun, node, git, gh and its sign-in; Checkouts;
Backups (the job's plist, `launchctl print`, the `tempcode-restic` Keychain item). Agent apps and Docket's version
are not rows: the page's Agent apps section and version row hold them.

**Windows** (`win32`): Kept running (where the keeper is offered), Sleep (`powercfg /query SCHEME_CURRENT SUB_SLEEP
STANDBYIDLE`, the plugged-in index), Display (PowerShell's count of `System.Windows.Forms.Screen`), Computer use
(`computerUnavailable`: tc-computer.exe in place), Git Bash (loginShell.ts `gitBash`; without it commands run in cmd.exe),
Claude Code (the staged `claude.exe` asked `--version`, so Defender blocking it shows), then git, gh and its sign-in,
node, bun and Checkouts. A missing tool has Install (winget at the user's scope) or names the command that needs an admin password (pc-setup.md "Tools and the GitHub sign-in").

**The box** (`box`: a headless Linux host, index.ts): Service (its systemd unit from `/proc/self/cgroup`, `systemctl
show` for `Restart`), Tunnel (`systemctl is-active cloudflared`), Disk (statfs of the data folder; under a tenth or
20 GB free needs him), Memory and processes (load/look.ts `groupLook`: the slice's memory and tasks against its
limits, near past 85%), Backups (the newest `/srv/agents/backups/sqlite/manifest.json` and `box-backup.service`'s
`Result`; stale past 36 hours), Deploy from the app (`DeployTrigger.installed`, and `enforcesCommit` naming a root
helper too old to hold a deploy to its commit), the shared tools, then **the Windows VM** as a group under it
(work/winvm/ready.ts, read without waking it, taking its lease or starting its helper): Windows VM (the keeper's
state; Not set up, Asleep, a blocked wake or the last error), its service (the door's link, only while awake), its
Office helper (a knock, only while awake once a call has readied it in this wake) and its restore points (how many,
the newest's age). Set up, wake and points stay his presses in Settings → Work, so each line says where. No VM rows
while Work is off or the host cannot have one.

**A managed computer.** Its own state says so once the giver's manifest makes it managed and names who administers
it (`extra.managed`, devices/given.ts `storedManaged`). Its first row is "Managed by Purdue", and every fix becomes
words on its line (`managedRows`): nothing runs on it at another computer's press.

**Checkouts.** The linked projects every connected peer holds with no copy here (remote/projectLinks.ts `uncopied`),
split by whether Clone can make them (`cloneBlock`, shared/checkouts.ts): a project whose folder there is no git
checkout, or with no GitHub repo on record, and no copy already in place here (a dry run of `ensureLinked`), is named
with why, to copy by hand, and never sent. "2 linked projects to clone" needs him, with Clone all; "6 left, 2 to clone,
4 to copy by hand. No GitHub repo on record: SchedUni, …" needs him, with Clone 2 projects, which takes only those
two; "4 left, none can be cloned from here: copy them by hand. …" is `none`, "Can't clone", with no press, so it does
not hold Ready for work or setup's checklist open (`fixes` lists only rows with a press). Once he copies one in place,
the next read counts it to clone, and Clone all takes the folder. The repo each peer names is
read again from its checkout's git config at `workspace.list` (`listWorkspacesFresh`, sessions.ts).

**States.** `ready` (Ready), `needs` (Needs you), `none` (a fact that is neither, in its own word: FileVault On, Xcode
Not installed, Signing None, Backups Off, Checkouts Can't clone) and `unknown` (Not checked). Where macOS needs hands the line says where to
click ("System Settings › Lock Screen"). The page draws each row not yet ready, in order, and puts what is ready
behind one row, "N checks ready", whose sheet lists it: the section shows what needs him.

**GitHub sign-in.** Ready means `gh auth status --hostname github.com` succeeds and
`git config --global --get-all credential.https://github.com.helper` lists gh's `auth git-credential` helper.
The git check reads local config without a prompt or a network call. Sign in sets up git too. If only the helper
is missing, the row says “Signed in, but git cannot use it yet” and offers Set up git through `host.gh.login`.

**Clone all.** The computer clones one project at a time. The window keeps the button busy and allows two hours
for the whole list, including through the relay. The relay's own deadline covers delivery of each frame.
The computer refreshes checkout facts and the checklist reads readiness again. Both views show failed projects
and their reasons. If the reply goes missing, check the copies before trying again.

**In setup.** The setup checklist (pc-setup.md "One checklist") folds these rows into its Tools, GitHub sign-in,
Accessibility and Screen Recording, Checkouts, Kept running and Ready for work rows.

**Fixes.** A fix names a method from `READY_FIX_METHODS` with its params, so setup (plan two M1, M3) can run it as a
step: `keeper.set {on: true}`, `host.tools.install {tool}` on a missing tool with a user-level way, `host.gh.login` (Sign in or Set up git) and `project.cloneAll` with each linked project the peers hold that has no copy here
(`ProjectLinker.uncopied`: a Work workspace's and an archived project left out). The page offers the press only where
`host.may` allows it, then reads the rows again; on a far computer `keeper.set` is a row of the manage table.

## First setup of a Mac

Once, on a new Mac (the mini, the 16-inch after `start-fresh.sh`):

1. Make the user with the short name `landon`, so paths match the other Macs. Name the computer. Plug in a display
   or a dummy plug.
2. On the mini, leave FileVault off and turn automatic login on (decision 17); the laptops keep FileVault.
3. Run `scripts/mac/first-setup.sh` once in Terminal as that user (`--dry-run` says each step and changes nothing).
   It asks the password once and sets: sleep never and start after a power cut (`pmset`), the screen lock off
   (`sysadminctl`, which asks the password itself), Remote Login and Screen Sharing, the Command Line Tools (by
   `softwareupdate`, no dialog), Homebrew, bun, node, git and gh. Each step reads first, so a second run changes
   nothing; a step that fails says where to do it by hand and the rest go on. It refuses as root and anywhere but a
   Mac. scripts/mac/firstSetup.test.ts runs it twice on a scratch home with stand-ins for the macOS tools.
4. Install Docket and open it; paste a setup link made on the giver ("One of my own computers" on); press Allow there.
   A Mac that never ran Aliax has no `aliax Safe Storage` Keychain item; Docket makes it before the vault first
   opens (pc-setup.md "From nothing").
5. Grant Accessibility and Screen Recording when Docket asks; allow its background item. Sign GitHub in from Ready for work's Sign in, on any of his windows (the code shows there).
6. Only if it builds for iOS: install Xcode and open it once.

The computer's Ready for work section then says what is left.

## What syncs today

"Today" is what a computer with an admin key (the 14-inch) gets. A given computer follows the box and writes
nothing. Each row names the lane that changes it, where one still does.

| Kind | Home | Any Mac to the others, today | State | Lane |
|---|---|---|---|---|
| Accounts | each row's owner; one giver | the giver's sign-ins reach all; a static sign-in on an `own` computer is offered to the giver and reaches all on his press (pc-setup.md "A sign-in from one of his own computers"); one with a refresh token, or made on a given or managed computer, stays there | `accounts`: for a given computer, the box's letter seq against its signed ack and the giver's failed post; for a computer with an admin key, its last round with each host it links to (`accounts.sync.status`), behind while a withdrawal is owed there | |
| Add-on rows, skills, rules, plans, reviews, project settings | the box | yes, from the giver and every `own` computer | `addons`, `skills`, `rules` (rules, defaults, global Plans and Reviews, his order of computers) and `projects`: each follower's last round with the home | |
| Add-on grants | the box | yes, to the giver; a computer bound by a setup link is handed none; sign-in goes to the default Mac | | |
| Thread defaults | the box | yes; `startOn: 'mac'` is the window's own Mac, else the default Mac | `rules` | |
| Order of computers, release Mac | the box | yes | `rules` | |
| Workspace preamble | the box (a linked code workspace) | yes; never to a managed computer | | |
| Linked projects | the pair, the box's id wins | each Mac pairs with the box, an `own` one too | `links` (the linker's last run with each host; behind while a project here holds the reason its copy could not be made) | |
| Checkouts | each host; his pick of projects per computer on the box | cloned on first use: a far start with no checkout clones the repo into the work root; `project.cloneAll` for Clone all; fetched every 30 minutes where gh is signed in; Clone and Pull (fast-forward only) on his press; never from afar on a given or managed computer | `checkouts` (picked projects not here or behind; a failed fetch) | L4 |
| Harness config | the box relays and keeps who wrote each file | yes: the giver and every `own` computer send and take, newest file wins, the loser kept; on the giver another computer's files wait for Take; a PC of his own too (G3: its home mapped, a hook naming a path it lacks kept and marked skipped); never a given or managed computer, nor a PC on an old full key (box.md "Harness config: newest file wins, through the box") | `harness` (the sender's last round) | |
| Memory | none | yes, within seconds: the box nudges the others after it lands a file; conflict copies carry the computer's name and short id; `own` computers too, a PC among them (G3: a project dir named from its drive path maps); off on a given or managed computer and on a PC that is not `own` (`syncKindHere`); the box refuses a PC's exchange unless it is bound `own` | `memory` (the driver's last round; conflict copies) | |
| Away | none, newest wins | yes, `own` computers too | `away` (behind from a flip until it reached that host or the link-up exchange went through; never off) | |
| Themes, composer models | none, newest wins per field | yes; a given or managed computer follows and writes none (appearance.md "On every computer") | | |
| [Workspace layout](appearance.md#workspace-layout) | none, newest wins per field | box, giver and own computers only. Given and managed computers keep no copy | | |
| Rail, threads, search, read marks, Load | each thread's host | yes: a window sees every computer it may through the box, the giver's all, an `own` one's the giver and the other `own` ones, a given or managed one's none ("A window sees every computer") | | |
| Backups | each host | no: one repo, a label per Mac (`mac-<short id>`), each forgets only its own; a PC has none | | |
| Code-only updates | the box | every Mac with an admin key, and every `own` computer | `code` (the last ask of the chosen host; behind while an update waits for the restart or the newest needs a full release; off with no host chosen; none in a dev build) | |
| Release offers | the feed | yes: a Mac's own publish tells the box, which tells every host | | |
| A computer's name | that computer | yes: every window, the box and the phone say it | | |

Between his Macs the box is the road (lane C1): a linked code workspace's preamble follows the box as its design
system does and is withheld from a managed computer (`withoutPreambles`, remote/projectSettingsSync.ts); the box nudges
the computers whose kind syncs memory after it lands a file from one (`takesMemoryNudge`, remote/memorySync.ts), and a
conflict copy names the computer by name and short id (`copyHost`, `shortEnvId` in src/shared/hostNames.ts); a Mac's own
publish goes to the box as `release.announce` and on to every host (releaseAnnounce.ts `told`); each Mac backs up under
`mac-<short id>` and forgets only its own (scripts/mac/backup.sh). docs/box.md "Memory: synced both ways", "Backups",
"One project across hosts: settings live on the box"; releases.md. Tests: workspacePreamble.pair.test.ts,
memorySync.test.ts, releaseAnnounce.test.ts, scripts/mac/backupScripts.test.ts.

### One status a kind: `sync.status` and `sync.now`

Each leg that keeps a record fills one `SyncStatus {kind, host, state, at, tried, pending, detail}` where it runs
(src/shared/syncStatus.ts), from what it already keeps in a setting: harness and memory their status; add-on rows,
skills, rules and project settings a ledger of each round with the home (remote/syncLedger.ts:
`store-sync.addons.status`, `store-sync.skills.status`, `rules-sync.status`, `project-settings-sync.status`); the
owner's accounts, links, Away and code-only updates a ledger of each round with each host (`accounts.sync.status`,
`project-links.status`, `away-sync.status`, `code-updates.status`); the giver its record of each computer it gives
accounts, the box its bindings. A record is read from these and never from the vault: a read signs nothing out and
refreshes no grant. The
states: in step, behind (never synced, a try that did not go through, letters not applied), syncing, conflict, failed,
off, offline, not allowed (the box refused the key). Each computer folds its records, worst first, into the `sync` part of
its host facts, read with the quick parts every 15 s and at once after a Sync now (remote/syncBook.ts).

`sync.status` (read) answers the box's view: every computer in his order with one record a kind, gathered from whoever
keeps it (a given computer's accounts from the box and the giver), and offline where the keeper's link or the
computer's own is down. A computer with a box asks it; one without (or an older box) answers from its own table.
`sync.now {host?, kind?}` (admin) runs this computer's matching legs and asks the box, which sends `sync.now` down the
link of each other computer that keeps a matching record, as `memory.nudge` does; it skips the computer that asked and
any `mayAct(caller, target, 'syncNow')` refuses (src/shared/computerKind.ts: the giver may ask any computer but a
managed one; an `own` computer may ask the giver, own computers and the box). Each leg has a public run call:
`harness.syncAll`, `memory.syncAll`, `StoreSync.syncNow` (add-on rows and skills in one round), `RulesSync.syncNow`,
`ProjectSettingsSync.syncNow`, `ProjectLinker.syncNow`, `AwaySync.syncNow` (the link-up exchange), `CodeUpdates.syncNow`
(asks the chosen host), `AccountSync.syncAll`, and the giver's Retry.
A computer's one state (`hostState`, src/shared/hostState.ts) carries `sync`, the worst of the records it keeps of
itself (`ownSyncState`, src/shared/syncState.ts, zod-free for the first paint). The Computers place's Sync view (surfaces/computers/SyncView.tsx, lane L3)
draws the box's answer as a table, a row a computer and a cell a kind with its menu (Sync now for that kind, the
choice of its sync option, Take, the conflict copies, Choose projects… for checkouts, L4's
one-project-across-hosts.md "Checkouts on each computer"), a row's Sync now and Sync all; a computer's page says its
sync in one line on its Sync row (docs/DESIGN.md "Computers"). On the phone a computer's page lists its records, one
row a kind, with Sync Now, and the list's bar has Sync All (lane J2; IOS-DESIGN.md "The fleet on the phone"). B1's `scripts/e2e-several-hosts.ts` prints each row's
state from `sync.status`; its stage 7 (G3) proves agent settings and memory crossing between the giver, the box
and M, with `--win` a PC of his own in the rig. Tests: syncStatus.test.ts, syncBook.test.ts, hostFacts.test.ts, and each leg's own
(harnessSync, memorySync, storeSync, rulesSync, projectSettingsSync, projectLinks, awaySync, codeUpdates, accountSync,
giverDevices), syncView.test.ts, SyncView.dom.test.tsx.

### Sync options

What each computer takes of what the box holds, one value a kind of state, kept on the box (src/shared/syncPolicy.ts,
remote/syncPolicy.ts). Every computer's only peer is the box, so a value is a direction with it: **off** (nothing
copied there, nothing sent), **follow** (the box's copy there, no write goes up) or **follow and edit**. The kinds of
state, their defaults and the values each kind of computer may hold (`SYNC_POLICY`):

| Kind of state | giver | own | given | managed |
|---|---|---|---|---|
| `shared`: skills, add-on rows, rules and defaults, project settings | edit; any | edit; any | follow; off or follow | off, fixed |
| `harness`: agent settings | edit; any | edit; any | off, fixed | off, fixed |
| `memory` | edit; off or edit | edit; off or edit | off, fixed | off, fixed |
| `looks`: themes and the composer's models | edit; any | edit; any | follow; off or follow | follow; off or follow |
| Accounts (a pick, not a value: `ACCOUNT_PICK`) | all its own | the giver's, by his pick | the giver's, by his pick | none (G2a) |
| Checkouts (a pick of projects, L4) | his pick | his pick | none | none |

Agent settings follow by taking the box's files (C3's pull) and sending none; memory has no take-only merge, so it
offers no follow. A
managed computer keeps nothing of his at rest; its window reads skills and rules live from the box.

**Where it lives.** The box keeps every computer's row in one setting, `sync.policy`: only the values he moved from
the default, and his pick of projects (`checkouts`; a pick L4 kept in `sync.checkouts.<envId>` is read while the row
holds none and moves into it at the next set, when that setting goes). A stored value its kind may not hold (a computer moved from own to given) reads as that
kind's default (`policyRow`). `sync.policy.get` (read) answers the rows a caller may read: the giver's window and his
phone every row, an `own` computer its own and the other `own` rows, any other computer its own row alone, each with
its kind, its row, the values it may hold and its pick. `sync.policy.set {environmentId, kind, value}` or
`{environmentId, checkouts}` (admin, in `OWN_ALLOWED`) is a row of `mayAct`, `syncPolicy`: the giver and his phone set
any row, an `own` computer its own and other `own` computers' rows; the giver's, a given's and a managed's are the
giver's alone, and the box's own socket sets none. Then the value must be one the target's kind may hold. The box
reads the caller with `callerOf`: a computer by its link, its live registration or its binding; else the giver's key;
else his phone. For a set (`strict`) only a key paired as his phone (`Principal.client`) is the phone, and any other
unplaced key an old full key, refused; `sync.now` and the write check below still read an unplaced key as the phone,
since the box keeps no other record of a key's computer. A computer it knew keeps its row while asleep. An old full key that is not the giver's (the Purdue PC until G2b swaps
it for a device key) has no row: its window edits the box's settings daily, and nothing here takes that away first. Another computer forwards both to the box with its
own key, and only for its own window, never a thread's (`forwardRefusal`; the giver's `devices.setAccounts` too): a
remote caller or a thread there would act as that computer. The box sends `sync.policy` down the computer's link when
its row or its kind moves, and the computer reads its row again (also at every link-up, before any leg's first round) into
`sync.policy.here` (`SyncPolicyHere`); before the box first answers, a given or managed computer reads a managed
computer's defaults (nothing copied that round) and any other edit.

**Enforced on the box.** Beside the key's capability check (`callerRefusal`), a computer's write of a kind its row
does not hold edit for is refused: `forbidden: <method> is off|follow only in this computer's sync options`
(`POLICY_WRITES`: the store's, rules' and project settings' setters, a workspace's preamble and design system,
`harness.manifest`, `.file`, `.commit`, `memory.exchange`, `.files`, `appearance.set`). Reads are never refused by it,
nor a project's or workspace's rename and archive (its life, not its settings), nor a caller with no row (his phone).
A computer also refuses, itself, memory and agent settings files another host drives into it, and themes a linked
computer sends, while its own row has that kind off (`hereRefusal`).

**Honoured by each leg.** Off: StoreSync, RulesSync and ProjectSettingsSync run no round with the home, harness and
memory none at all, AppearanceSync takes and sends nothing; the leg's record says off. Follow: the leg takes the home's
copy, never seeds the home, and its `forward` throws before a write leaves (`followRefusal`); a scope it never seeded
keeps the skills, add-on rows and rules only it has, so switching to follow deletes nothing of its own.

**Never in the policy**, whatever the row: Remove, Stop, revocations and withdrawals owed to other computers,
tombstones, a given computer's lease, identity, the giver, Away, release offers and code-only updates, the box's
deploy. A row's accounts are his pick on the giver (pc-setup.md "His pick per computer"); an account he drops leaves
at the next letter. Tests: syncPolicy.test.ts (shared and remote), each leg's "sync options" tests (storeSync,
rulesSync, projectSettingsSync, harnessSync, memorySync, appearanceSync), giverDevices.test.ts.

**Where he sets it** (lane L3): a cell of the Computers place's Sync view, under the kind's name, offering the values
that kind of computer may hold (`allowed`), only where this window's computer may set that row (`mayAct`
`syncPolicy`: lib/syncView.ts `cellChoice`); Skills, Add-ons, Rules and Projects are one value (`shared`), Looks is
`looks`, and Accounts and Checkouts are picks made elsewhere. A leg whose own switch on that computer kept it off reads
Off, and a choice of Follow or Follow and edit turns that switch on too. A computer's page shows what the code decides
of it in Permissions, with no control of its own (docs/DESIGN.md "Computers").

Not synced on purpose: per-computer settings (threads at once, the listener, Mac-bridge policy and caps, Work's
switch), Work's state, the bridge's remembered approvals, and sign-ins outside the vault (the Claude Code Keychain
items, `~/.codex/auth.json`, `gh`), which belong to one computer and are never copied.
