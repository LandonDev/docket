# Only his window can press (plan slice A1): hand-off

Branch `r7-only-your-window`, cut from master 5b6bb41ce. Not landed: it waits for the second security review.
Typecheck and guards: left to landing (`merge_branch` runs them).

## What changed

The app's local socket listens on 127.0.0.1 and refuses a browser page, but any process on the computer can open it, a
thread's shell among them. It used to take every caller for him. Now a socket is born **bare**, and a bare socket is
judged as a key holding `read` and `operate`, by the same table every key is judged by (`src/main/server/localCaller.ts`;
`actingCaps`, `bareLocal` in `src/shared/capabilities.ts`). It stops being bare only when it proves who it is:

- **his window** says this start's window secret (`#window`, given to the window over IPC, the mark Clear a Needs you
  already used); Classic and One Docket both open their socket through `initServerLink`;
- **a proof on an isolated copy** says the copy's owner key (`#owner`, `src/main/ownerKey.ts`), taken only when
  `TEMP_CODE_USER_DATA` names a folder that is not his data (`Docket`, `TempCode`, `temp-code`, the box's two folder
  names, by name or real path);
- **on the box** nothing on the socket is his: his press comes through a paired key. An operator opens the operator's
  door with `sudo touch /etc/temp-code.operator`; it closes itself 15 minutes later.

A bare socket is refused every `approve`, `admin`, `give` and local-only method (380) before its request is read, in one
line that says why and how through. Work's pillars see `Caller.bare`, so every `mustBePerson` refuses it. Its messages
are stamped the app's, never his. Four presses the table leaves to `operate` need his own press from every caller
(`OWNER_PRESSES`): `session.answer`, `batch.setRules`, `session.setThreadRules`, `computer.drive`.

## 1. The inventory

### 1a. Methods guarded by `mustBePerson` or `mustBeHim` before this change (all passed any local caller)

| Pillar | Methods | Guard |
|---|---|---|
| Outbox | `work.outbox.send`, `.discard`, `.decide`, `.requests`, `.request.get`, `.request.view`, `.decline`, `.cancelSend`, `.sendNow`, `.undoSend`, `.askAgain`, `.edit`, `.offers`, `.setAuto`, `.undo` (approve); `.grant`, `.ungrant`, `.takeOffer`, `.dismissOffer`, `.setRules`, `.setForWork` (admin) | ownerAccess.ts `mustBePerson` |
| Mail | `work.mail.send`, `.reschedule`, `.sendNow`, `.cancel`; `.nudge`, `.setWaiting` | `mustBePerson`; waiting.ts's own copy |
| Links | `work.links.set`, `.setEveryThread` | `mustBeHim` |
| Forms, MS Forms | `work.forms.close` (open), `.review` (accept); `work.msforms.close` (open), `.review` | `mustBePerson` |
| House rules | `work.rules.add`, `.edit`, `.remove`, `.order`, `.decide` | its own copy |
| Weekly review | `work.review.week`, `.list`, `.settle`, `.undo`, `.seen`, `.routine` | its own copy |
| Meeting prep | `work.prep.people`, `.brief`, `.followUp`, `.notesDoc`, `.notes`, `.decide`, `.ahead` | its own copy |
| LifeOS | sector screens, sign-out, link, sectors apply | `requireScreen` |
| Home fold | `work.home.fold`, `.removeAddon`, `.previous`, `work.standIn.remove` | `localOwner` |

### 1b. Presses with no person check, or one that passed any local caller

| Method | Before | Now |
|---|---|---|
| `batch.setRules` | no check; `operate` | his press (`OWNER_PRESSES`) |
| `session.setThreadRules`, `session.answer`, `computer.drive` | `operate` | his press |
| `session.approve` on an add-on card | every local caller read as admin | a bare socket may deny, never allow |
| `addons.*`, `userServers.set`, preambles, design system, `session.move`, Away, keys, devices, settings | local passed whole | refused at the door |
| `session.send`, `.forward`, `.alsoSend`, `.forwardFiles`, `session.create`, `queue.*`, looks' notes | a bare socket stamped owner | stamped app |
| a local `session.create` with full access | no ceiling | the `edits` ceiling a read and operate key gets |
| sync-option forwards, `workspaceLayout.get`, the focus zone | "local, no thread" read as his window | his window or a copy's owner |

### 1c. What a bare socket keeps

Every `read` (297) and `operate` (311) method; the bridge's `app.*` (the thread's token) and `mac.*` (macTools checks
the thread's token on each call); host tools that decide nothing (`code.announce`, `host.deployStatus`,
`remote.status`, the key, pairing and environment lists, `doctor.profile`, `harness.warm`, `harness.status`,
`memory.status`); making or ending a key or pairing that only reads; on an isolated copy only, `work.set`.

### 1d. Every caller that pressed as him on the local socket

| Caller | Now |
|---|---|
| His window, Classic and One Docket | says the secret on every socket to its own server: unchanged code, proven below |
| The capture window | reads and operates only: bare is enough |
| The phone, his other desktops, `/ui` | their keys, unchanged |
| The app bridge | `app.*` and `mac.*` only |
| The host's own in-process calls | never a socket, never bare |
| The code-update proof's self link | says the copy's owner key |
| The box's deploy probe and trial | reads, a read-only pairing and its revoke; `work.set` on its scratch copy |
| The release script and code pack | `host.deployStatus`, `code.announce`: kept |
| `tc-local` | reads and operations; presses only while the operator's door is open |
| The proof kit | each instance gets an owner key at launch; its client says it |
| 90 e2e and measure scripts | `scripts/lib/asOwner.ts` imported first, `ownerEnv()` in hand-built launches, `ownerKey` on in-process servers |

## 2. What was proved

**A real window on an isolated copy** (the MacBook; the branch's built app, its own data folder, vault, debug port,
remote port and owner key, an emptied environment; `scripts/proof-local-socket.mjs`), once in Classic and once
relaunched in One Docket. Both runs gave the same rows:

| Caller | Call | Result |
|---|---|---|
| window | secret over IPC | a string of 43 |
| window | `session.create`, `session.send` | answered; the message stamped `{"kind":"owner"}` |
| window | `session.approve`, `session.setThreadRules`, `away.set`, `work.set`, `work.outbox.decide`, `userServers.set`, `remote.keys.create` | answered |
| window | `session.answer` | past the door (no open card) |
| key the window made | `away.set`, `work.outbox.decide` | answered; `session.answer` past the door |
| bare script | `away.set`, `session.answer`, `session.approve`, `work.outbox.decide`, `work.links.set`, `batch.setRules`, `userServers.set`, `remote.keys.create` (approve) | refused at the door |
| bare script | `session.list` | answered |
| a read key the bare socket made | `away.set`, `session.answer` | refused ("needs approve", "needs operate") |
| a wrong owner key | `away.set` | refused at the door |
| the copy's owner key | `away.set`, `work.outbox.decide` | answered |
| `doctor.get` | `operatorDoor` | `{"state":"shut"}` |

**No debug port on his data:** the app on a scratch folder shaped as his (`…/Application Support/Docket`, named as
both its data and default folder) with `TEMP_CODE_DEBUG_PORT=9253` and `--remote-debugging-port=9254` opened neither
port (only its own random local socket listened), and logged `--remote-debugging-port is not honoured on his own
data`. The first instance, on a folder not shaped as his, opened its port.

**Tests:** `localCaller.test.ts` (394: every method above `operate`, the owner presses, minting, the door's life and
words), `localCaller.server.test.ts` (a real server: bare, thread, window, owner key and paired keys; a key minted bare
presses nothing), `ownerKey.test.ts`, `harness.test.ts`, `needClear.server.test.ts`, `ownerAccess.test.ts`,
`userTextBy.test.ts`, `scripts/lib/ownerKey.test.ts`, the proof kit's tests, `gate.test.ts`, `appName.test.ts`.

## 3. What was not proved

On the box (the master runs these): the proof kit's `copy` run on its own key (its `drive` and `away` press through
`pair.mjs`, a plain `tc-local` on the copy is refused); a real paired phone pressing Approve, Answer and Outbox send;
the operator's door opening, showing in `doctor.get` and closing after 15 minutes; the deploy probe on the next
`box-update`. Not proved anywhere: an open card answered from the window (past the door only, and the unit tests); the
owner key put back for a relaunch. Server tests that time out at start-up on the box time out the same way on
unchanged master (the box was out of file watches). The main typecheck has not run since the review's fixes.

## 4. Scripts and habits now refused

On the real box through `tc-local`: a pairing or key that may approve, and setters by hand (`harness.settings.set`,
`attachment.settings.set`, `identity.*`, `devices.setGiver`, `devices.rekey`, `host.deploy`): open the operator's door
first, or use Settings. `e2e-box-vm-edit.ts`, `e2e-guest-public.ts`, `e2e-meet-public.ts`: run with the door open.
`e2e-win-install.ts` runs on the default folder, which takes no key: give it a scratch folder and a key.
`e2e-m10.mjs`: start the instance and the script with the same `TEMP_CODE_OWNER_KEY`. Scripts that import `asOwner`
say their run's key on the live box's socket too; the box takes none, so it changes nothing.

## 5. What this does not do

It is a wall on the socket alone. Every thread runs as the same user as the app, so a shell can still read and write
`docket.db`, the vault key, `~/.claude.json` and his saved key to the box; write the staged code under
`<userData>/code/`, which a restart runs; and set launchd's environment. The strict shell (slice A3) and a check on
staged code close those.

## Fixes after review

The first review (02af537d6) scored 6/10. Fixes in 6c48d0148; the proof script in 21c25294e and 5ae857f9c.

| Finding | Fix | Test |
|---|---|---|
| MUST 1: a bare socket could answer any card | `session.answer`, `batch.setRules`, `session.setThreadRules`, `computer.drive` need his window, a copy's owner, or a client key that may approve and waits for no Allow, from every caller. Away's allow (in process), a master's `answer_agent` (its thread's token) and a far parent's `thread.answer` (a computer's link) never come through this door. `macBridge.asks.report` already needs a registered link. | unit and server tests |
| MUST 2: a planted folder opened CDP on his data | `debugPort` opens one only beside a named folder that is not his data; on his data the command-line debug switches are removed before the app is ready; `dev:prod` names no port. | `harness.test.ts`; the launch above |
| MUST 3: the operator's door had no life | 15 minutes from the older of the file's modified and changed times; then refused with words that say the door closed itself; a log line at each open and close; `doctor.get` `operatorDoor`. | `localCaller.test.ts` |
| MUST 4: proof sections empty | Sections 2 and 3, from a real window. | the proof above |
| Ruling 4: a bare socket could mint a key that presses | Only keys and pairings whose caps are exactly `read`; every other is his window's, the box operator's or a copy's owner's. | a key minted bare presses nothing (server test and real window) |
| SHOULD: the box's folder by its new name | Both names, link or not. | `ownerKey.test.ts` |
| SHOULD: the owner key in a copy's environment | Deleted once read; put back at quit for a relaunch. | `ownerKey.test.ts` |
| SHOULD: `mac.*` any session id | Bound by macTools' per-call token check; not at the door, since the bridge and computer tools keep separate token books. | existing macTools tests |
| SHOULD: masters write batch steps | Documented as a rule until slice A6. | — |
| SHOULD: the docs overstate the wall | remote-access.md lists what a shell can still do (section 5). | — |
| SHOULD: a forged hello | Unchanged, to change no wire or phone contract; documented that it grants nothing. | — |

Not changed: the box's relay serves `computer.drive` for keys relayed to a Mac's screen by its own checks.

## Decisions

- A bare socket is judged by the capability table, so new methods are closed by default.
- `tc-local` on the box presses only through a root-owned operator file, open 15 minutes.
- The owner key is refused on his data under every folder name, since `dev:prod` and the box set `TEMP_CODE_USER_DATA`.
- The deploy probe's root-installed calls keep working: reads, a read-only pairing and its revoke, `work.set` on copies.
- A bare socket's messages are the app's; the hello's capabilities stay as they were.
- Card answers, batch steps, thread rules and Take over are his press from every caller.
- Only read keys may be minted from a bare socket.
- No debug port on his data from the environment or the command line; `dev:prod` drops its port.
- `mac.*` stays bound by macTools' token check.
- Typecheck and guards are left to landing, by the owner's rule.

## Fixes after review, round 2

The second look (17cf2b26a) scored 8/10 with one new MUST. Fixes in e30a00347 and the commit that carries this section.

| Finding | Fix | Test |
|---|---|---|
| MUST 5: SIGUSR1, `--inspect` and NODE_OPTIONS still opened a debugger into the main process | The fuses `enableNodeCliInspectArguments: false` and `enableNodeOptionsEnvironmentVariable: false` beside `runAsNode: false`, in electron-builder.yml and build/electron-builder.win.yml. Nothing of ours needs them in a packaged app: the build's 8 GB re-run (scripts/lib/buildHeap.ts) runs at build time; `doctorProfile.ts` uses an in-process `node:inspector` Session, which is no flag; the utility processes pass `NODE_COMPILE_CACHE`, not NODE_OPTIONS; nothing in the app reads NODE_EXTRA_CA_CERTS; the updater proofs drive the window through Chromium's debug port, which no fuse touches; the box runs Electron unpacked, so its fuses are Electron's own. | scripts/fuses.test.ts reads both files; the packaged proof below |
| The loop watchdog signals itself (a consequence of MUST 5) | In a packaged app the watchdog sets up no SIGUSR1 port and reads no JavaScript stack (`signalStack`, from `process.defaultApp`, which Electron sets only when it runs an unpacked app); it still writes the kernel's line. The box's service and dev builds keep the stack. | loopWatch.test.ts (no port with `signalStack` off, a port with it on) |
| SHOULD: Take over on a relayed lane | The relay's `computer.drive` asks `ownerPressRefusal` of the lane's key, as the door does. | localCaller.test.ts covers the rule; the relay leg is unproven live |
| SHOULD: `ownerReader`, `ownerCaller` | Both refuse a bare local socket. Every local socket keeps the secret-path check on file previews, so a bare socket loses no check it had. | ownerReads.test.ts |
| SHOULD: a key a bare socket made lives for ever | It ends after a day: a settings row (`remote.shortKeys`) lists each read key or pairing a bare socket made (a pairing until its key appears), and the host's minute sweep ends what is due (remote/shortKeys.ts). The key table's shape is unchanged. The deploy probe makes, uses and ends its pairing within a minute. | shortKeys.test.ts |
| SHOULD: say what /proc shows | Added to section 5 below. | — |

**The packaged proof** (the Mac mini; the branch built, packed by electron-builder as an unsigned copy with its own bundle id `dev.landon.tempcode.fusee2e` and product name, signed ad hoc so it runs, its own data folder, vault, ports and owner key, an emptied environment; never the installed app):

- `@electron/fuses read` on the copy: `RunAsNode`, `EnableNodeOptionsEnvironmentVariable` and `EnableNodeCliInspectArguments` all Disabled.
- `kill -USR1 <its main pid>`: the copy stayed up; nothing listened on 9229; its only listeners were the proof's debug port, its local socket and its remote port.
- A launch with `--inspect=9343 --inspect-brk=9345` and `NODE_OPTIONS=--inspect=9344`: nothing listened on 9229, 9343, 9344 or 9345; the copy booted, opened its window and pressed.
- In Classic and in One Docket (relaunched by its stored choice), `scripts/proof-local-socket.mjs` gave the same rows as the dev instance's proof in section 2: the window's secret over IPC; `session.create`, `session.send` (stamped `{"kind":"owner"}`), `session.approve`, `session.setThreadRules`, `away.set`, `work.set`, `work.outbox.decide`, `userServers.set` and `remote.keys.create` answered; a key the window made pressed; a bare script was refused every press and could still read; a read key it made was refused; a wrong owner key was refused; the copy's owner key pressed.

Not proved: the watchdog in a stuck packaged app (no seam stops the main loop; the unit test and the SIGUSR1 run, which shows a stray signal no longer ends or opens anything, stand in); the relay's Take over live; Windows (the same fuses by test only).

**When it reaches him:** the fuses are written into the binary at packing, so this wall reaches his Mac and PCs only with the next signed release (`bun run release:publish`). A code-only update does not carry it.

**Added to section 5:** on Linux a shell of the same user reads another process's environment in `/proc/<pid>/environ`, so a thread on the box can read a sibling thread's app token there and call `app.*` as that thread. The socket's wall does not stop that; the strict shell (slice A3) does. A packaged app's watchdog now loses the JavaScript stack of a stuck loop and keeps the kernel's line.

Decisions this round: the fuses in both configs; the packaged watchdog reads no stack by signal; a bare socket's read keys and pairings end after a day, by a settings row and the minute sweep, with no change to the key table; `ownerReader` and `ownerCaller` refuse a bare socket while local sockets keep the secret-path check. Typecheck and guards: left to landing.
