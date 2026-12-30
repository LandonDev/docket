# Servers: his external machines over SSH and SFTP

He adds machines by address, names and groups them, makes and installs keys, opens terminals, moves files, and lets
threads work on them while he watches. The name is **Servers**: "Computers" are the machines that run Docket.

**All of it is built (2026-12-25)**, and walked as one in the app (section 17). Every part has its section under "Who
owns what", with its files, its rules, what was measured and what is left. Where the service does not run,
`servers.state` answers `absent`, every other call is refused with "Servers is not set up on this computer.", the page
says so, and threads are listed no tool.

A thread that builds a part reads this file, then its own section under "Who owns what", and edits only the files named
there. When a part is built, its section says so in the past tense, with what was measured.

## A short guide for him

- **Open it**: Pages › Servers in One Docket, the row under Computers in Classic, or Go › Servers.
- **Add servers**: Add…, one a line: `user@address:port name`, or the ssh command you use now. Give a password once, or
  pick a key. "From SSH config…" brings in what your own config names.
- **Get off passwords**: Keys › New key…, tick the servers, Make and install. They sign in with it from then on. Replace…
  puts a new key in its place on all of them, and takes the old one off each only after the new one has signed in.
- **Terminals**: one press on a server. Closing a tab, a window or Docket ends nothing; `End terminal…` in ⋯ does. The
  same shell opens on your other computers and your phone. A cut line ends a plain shell. On a server that has `tmux`,
  "New terminal in tmux" in the server's menu opens one that comes back.
- **Files**: the folder on a server's row. Drag between the two sides, drop from the desktop, open a file to edit it
  where it lies. ⌘F finds a name in the folder and all under it.
- **Agents**: a new server is on Ask, so each act of a thread waits for your word on a card. Settings › Access sets Off,
  Ask or Run freely, for one server or its group. Take over in a thread's terminal stops its typing; Hand back returns
  it. Away answers none of these cards for you.
- **Links**: "Can sign in to" in a server's settings lets it reach another for good. "New terminal with access to…" lends a
  key for that one shell.
- **Web apps**: Open a port… in a server's menu shows a page that only the server can reach.
- **Keep one way in to each server that is not Docket's**, such as a key on your laptop or your provider's console.
- **An update of Docket** leaves shells open, but for a full update on a Mac or a PC, which ends them. When Servers itself
  has newer code the page says "An update waits until nothing is open." and does it then, or at once on your press.

## The shape

```
 window, phone ──JSON socket──►  Docket's host  ──control socket──►  the Servers service ──SSH──►  a server
      │                          (src/main/server/servers/)          (src/main/servers/)
      └──── /server-stream/ ───►  passes frames as they are  ──►  one connection a stream
 a thread's tool ──────────────►  the same host, as that thread
```

- **The service holds everything**: connections, keys, passwords, the list, access, terminals and their screens,
  commands, waits, transfers, the record. It is a process of its own, so a window that closes, a Docket that restarts
  and most Docket updates end nothing. Docket's database holds nothing of Servers.
- **The host carries and vouches.** It passes calls and bytes, and says who asked (`ServerActor`): his proved press, or
  a thread by its id. It never sees a key.
- **The service judges every call itself**, by its own rows (`judge`, rules.ts), before anything runs.
- **One SSH connection a server.** Terminals, commands, SFTP and forwards are channels on it, so a second terminal
  costs one round trip and no sign-in.

### Home, and servers another computer reaches

The box is home: its service keeps the list. With no box linked, this computer is home. A window asks home's link for
every `servers.*` call; the phone does too, so none of them crosses the phone's relay (`SERVERS_NOT_CARRIED`).

A server only a Mac or a PC can reach has `reachFrom` set to that computer. Its service is a whole one of its own:

- Home's host sends it the rows it needs with `mirror`: the servers reached from there, their access resolved against
  their groups. They replace what it had. It edits none of them.
- Home's host routes a call to the service that holds the row it names (`touched`, rules.ts), inside one peer call,
  `servers.far` (`SERVERS_FAR`). That service judges the call again, by the mirrored access, and keeps its own waits,
  terminals, commands, host keys and keys.
- Home's host joins the far lists to its own in the state it shows. A computer that is away leaves its servers in the
  list, `failed`, with the reason.
- **A key never moves.** It is held where it was made (`heldAt`). A server reached from the Mac needs a key made on the
  Mac. Installing any other says `key-elsewhere`.
- A window takes every stream through home. For one another computer serves (`StreamOpenAnswer.on`), that computer dials
  home (section 4, "The far leg"), so its bytes cross two links.
- **The straight way.** A terminal in a window on the very computer that serves it goes straight, or each key and its
  echo would cross to home and back twice. The window still asks home, which takes his press as for any other, and says
  which computer it runs on (`near`). Home sends that on (`servers.far`, `call` with `near`), and the computer answers
  with a one-use ticket for its own socket (`StreamOpenAnswer.near`). Who drives, Off, Take over and the record stay
  where they were. When the straight socket does not open, the window asks again without `near`.
  - **Who gets it**: the window whose key is the one that computer's own link to home was made with (`isAt`), and no
    other, whatever it says in `near`. A window and its computer's link read one saved row, so they hold one key; in the
    moment of a change they differ, and the window goes through home.
  - **When it ends**: with that link, whatever ends it: a key he takes back, a key, address or right that changed, home
    taken off the list, a line that is gone (`Peers.onLinkGone` to `homeDown`). So no straight terminal outlives the key
    it was asked with. The window asks again when the link is back.
  - **A line cut and not closed** is found out by silence: the link asks every 15 s and gives up at the third with no
    answer (`PEER_MISSED_PONGS`), up to about 60 s. For so long a straight terminal goes on after its key was taken
    back. That is no new power: that Mac holds the server's connection, and the key it signs in with, already. Docket
    there shuts nobody out who sits at it; to do that, take the Mac's key off the server.
  - Measured on two real hosts with 50 ms between them (`near.server.test.ts`, `NEAR_TIMES=1`): 102 to 105 ms from a key
    to its echo through home, 0.2 ms straight, before the server's own time.

## The process

**One file, no Electron, no `node_modules`.** ssh2 and xterm's headless terminal are bundled in (they are
`devDependencies`; `scripts/shippedDeps.test.ts` names them). `src/main/servers/parts.test.ts` fails on an import of
Electron or of Docket's server. The file is read whole at the start and imports nothing lazily: an update may replace
the folder it came from while it runs. `scripts/lib/serversServiceBuild.ts` makes it, 0.8 MB, with a build of its own:
main's bundler would share its modules with index.js in `chunks/`. No version and no path stands in it, so its hash
changes only with its code.

ssh2's optional native parts are off. Bun runs the install scripts of a list of its own, which names `ssh2` and
`cpu-features`, unless `package.json` has `trustedDependencies`; ours names the four packages whose scripts ran before
and leaves those two out. So no install compiles anything, every computer runs the same code, and ssh2 uses Node's own
crypto. `scripts/shippedDeps.test.ts` holds it.

| | The box | A Mac or a PC |
|---|---|---|
| Runs as | its own Linux user, `docket-servers`, in its own systemd unit | the signed-in user, a background process of its own |
| Started by | systemd; installed once by root (`scripts/box/86-docket-servers.sh`) | Docket, the first time it is needed; a second start finds the first |
| Program | `/usr/bin/node` on a file root owns, under `/usr/local/lib/docket-servers/` | Docket's own program with the flag `--docket-servers`: the packaged app refuses to run as plain Node (`electronFuses.runAsNode: false`), and only Docket's own signature opens its Keychain item quietly |
| Its folder | `/var/lib/docket-servers`, 0700 | `<userData>/servers/`, 0700 |
| Its socket | `/run/docket-servers/service.sock`, 0660, group `agents` | `<userData>/servers/service.sock`, 0600 (the temp folder when that path passes 100 bytes); a named pipe on Windows |
| Keys sealed by | a key file in that folder: no other user but root reads it | the same file, itself sealed by the Keychain, or DPAPI, through `safeStorage` |

**How it is told where it lives.** Two variables, on every computer: `DOCKET_SERVERS_DIR` (its folder) and
`DOCKET_SERVERS_SOCKET` (what it listens on). The box's unit sets them; Docket sets them when it starts
`<its own program> --docket-servers`. boot.ts then opens no window, takes no lock, moves no data, waits for Electron's
ready and requires `out/main/serversServiceProcess.js`, which starts at once (names: service.ts).

**On a Mac it runs from a copy of that program** (`macProgram.ts`), made anew at each start in `program/` of its folder:
the program and what its signature covers, the rest linked. macOS knows a running app by its program file, so a service
run out of Docket.app was Docket to it: after a quit Finder, the Dock and `open` answered with the service and opened
nothing (release 571; `open -n -a Docket` opened it all the same). One that an older Docket started so is replaced once
nothing is open in it, and ends at the latest as this Docket quits, with the shells in it.
**Tried on a Mac (macOS 27.3) with that packaged app:** after a quit, a crash and a restart, Finder and the Dock (by the
call both make), `open` and the keeper's own call each opened Docket again in about a second, on the same service. Who
quits 571 with its service up meets the old fault once more, and a code-only update brings the mend as well as a
release does. Not tried: a click on the icon itself, a notarized release.

**When it goes** (`engine/run.ts`). When Docket sends `end`, or its unit stops; when its folder is gone; where nobody
keeps it (a Mac, a PC, an isolated copy), 10 minutes after the last Docket left with nothing open; and on the box, when
root has put other code in its file and nothing is open. It outlives Docket otherwise. A second one in the same folder
is refused by a lock the first holds for its life. A socket file that a cleaner of the temp folder took is opened again.
A fault nobody caught is logged and ends nothing, but 20 in a minute end the process.

An isolated copy (`TEMP_CODE_USER_DATA`) has a service of its own in its own folder, and never opens the installed one's
socket.

**On the box until root installs the unit** the feature says it is not set up and stores no key. There is no fallback
that keeps a key as `agents`. No thread installs it unless he says so: `sudo` is his. The page looks again as it opens
and as he comes back to the window, so it turns by itself once the unit runs. Stage 86 also brings the snapshot and
restore scripts of its release, since the box-update it installs calls the snapshot with an argument older ones refuse.

**The unit** has `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome=yes`, `PrivateTmp`, no view of `/srv`, no
capability, `LimitCORE=1` (at 0 the kernel still hands a core, keys and all, to a program such as Ubuntu's apport), `UMask=0077`, `Group=agents` (for the socket alone; its folder is 0700), `Restart=always`, at
most 3 GB of memory, no swap and 64 tasks. It is in `system.slice`, not `agents.slice`, so a busy night of threads slows
no keystroke.

**The code on the box.** Builds live in folders user `agents` may write, so the unit never runs from one.
`docket-servers-update` (`scripts/box/docket-servers-update.sh`), run by root, fetches a published release's tarball
itself, checks its sha256, and takes the one file out of it into `/usr/local/lib/docket-servers/`. It never goes back to
an older release. box-update runs it after each release it puts in place.

**Installing it** takes a published release that carries the service, then, on his Mac in a checkout of master:

```
scripts/box/apply.sh --from 86 --through 86
```

It is `86-docket-servers.sh` as root on the box. It may run again at any time: it never restarts a service that runs.
The stage ends by checking the socket's and the folder's modes, and that `agents` cannot read the folder.

Run as root on a scratch Ubuntu 24.04 machine on 2026-12-25, twice: the second run changed nothing. From inside the unit
`/srv`, `/home` and `/root` are refused and all but its own folder is read-only; as `agents`, the folder, the
process's memory and its signals are refused and the socket opens. A newer release waited while a terminal was open and
was in place 19 s after it closed. The keys signed in after a restart, a SIGKILL and a reboot. A server only OpenSSH can
speak to is one or two `ssh` processes, and the unit allows 64: some 25 such servers at once is the most, untried. Not
tried: `apply.sh` against that machine, and the live box.

**What cannot end it.** box-update restarts `temp-code.service` alone. The process guard reads only processes of its own
user, and there those that carry a thread's mark: on the box the service has another user, elsewhere Docket starts it
with a clean environment. It joins no jobs group (childPriority.ts), so no throttle, cap or kill of the threads' work
reaches it. `scripts/box/docketServers.test.ts` holds the unit and box-update to this.

**The doctor's line**: `doctor.get` answers `servers`: whether it runs, its build, whether a newer one waits, and how
many servers it holds a connection to (`servers/doctor.ts`).

### Updates

The service keeps running across a Docket update. The first frame settles a protocol both speak (`agree`,
service.ts), so a newer Docket drives an older service.

- **Which code runs** is `code:<first 16 hex of the sha256 of its file>` in the welcome's `features` (`codeFeature`).
  Docket hashes the file it carries, so a release that left the service alone replaces nothing. With no such feature
  it is never called out of date.
- `updateWaits` is true when Docket carries another service than the one that runs. It is replaced by itself when no
  terminal is open, no command or transfer runs and no session lends a key; before that, only by his press
  (`servers.service.restart`), which ends what is open and says how much.
- Raise `SERVICE_PROTOCOL` only when a frame changes its meaning, and keep `SERVICE_PROTOCOL_MIN` at least two
  published releases back. A new method, field or push needs no raise: name it in `SERVICE_FEATURES`.
- **A full update of a PC ends its sessions.** Windows cannot replace a program that runs, so the installer stops the
  service first; the next Docket starts it, and the kept keys open. A PC takes no code-only update. On a Mac an
  update ends the service too, by Restart to update or by a quit that puts a downloaded one in. It need not for the
  installer's sake: ShipIt waits for a service that runs out of Docket.app, as 571 started it, for as long as that
  lives (then the update goes in within 1.4 s), and not for one that runs from the copy. Measured on a packaged app
  built on 571's bundle: after that quit the service is gone in under 0.2 s and the update is in after 1.6 s.
- A server with `tmux` can keep a terminal through anything (`tmux: true` at open): the service attaches to it again.

## Trust: what holds, and what does not

**A wall** is held by the system. **A rule** is held by Docket's own code, and a program running as the same user could
go round it.

| Claim | On the box | On a Mac or a PC |
|---|---|---|
| No tool, answer, push, log line or error carries a private key or a password | wall and rule: the service has no call that answers one | rule |
| A thread's shell cannot read the stored keys | wall: another user's folder | rule: the sealed file belongs to the same user. On a Mac the Keychain asks him before another program opens the item; DPAPI on a PC opens for any program of his |
| Access (Off, Ask, Run freely) is judged by rows a thread cannot edit | wall: the service's own folder | rule |
| Only he raises access, decides a wait, accepts a changed identity, types a secret, deletes a server or key | rule | rule |

**What a process of user `agents` on the box can still do.** Docket runs as `agents` too, so nothing the service
checks can tell the two apart for sure:

1. **Pose as Docket to the service.** It may open the socket and say hello. The service takes one control connection at
   a time and tells a second `service-busy`, so this works only while Docket is down or restarting, and Docket then says
   the service is held by another program. A poser can call anything, his presses among them: run a command on any
   server, set access to Run freely, delete a key, end the service, take the news kept for Docket (what ended, what he decided).
   It still cannot read a key: no call answers one. It need not wait for a restart, since a process of the same user can
   end Docket. A socket that has not said what it is may send 64 KB, and 64 such may stand (`door.ts`).
2. **Pose as him to Docket**, by writing Docket's database or reading a saved key of his from disk, as
   [remote-access.md](remote-access.md) and `hisPress.ts` already say.
3. **Change Docket's own code** in its build folder, so the next start does either.
4. **Read what passes through Docket**: a terminal's bytes, a file on its way, a password at the moment he types it.
   Docket is the pipe. The service sees it sealed only at rest.

So on the box a thread that sets out to break the rules can use a server. From the box it cannot carry the key away (the
way through his Mac's Keychain is under 16), and the record
(kept by the service, in a folder `agents` cannot write) shows what was done. The way to close 1 is a press signed by a
key only his own devices hold, checked by the service; `ServerActor.via` is where it would travel. It is not built and
no thread below builds it.

**A shell cannot be read-only.** Every command can change something, and Docket does not try to tell which ones will.
To limit what agents can do on a server, give them a login there that is limited. Every screen that sets access says
so once, where the access is set.

What was tried against all this, what was closed and what stays open is under 16.

**What a server says is not trusted.** Its banner, file names, output and errors are shown as text, cut short in
messages (`plainDetail`), and handed to a model as material.

## Access

`accessOf`: a server's own word, else its group's, else **Ask**. A new server starts with none, so on Ask.

| An agent's act | Off | Ask | Run freely |
|---|---|---|---|
| see names, sizes, state; open a terminal; read the screen of its own | no | yes | yes |
| run a command, type into a terminal, read a file's words, write, copy, install a key, link, open a web app | no | waits | yes |
| one of his own acts it may ask for (`SERVERS_ASKED`), or a move into a freer group | no | waits | waits |
| point one of his servers at another address, login or way | no | waits | waits |
| ask him to type a password or a passphrase (`servers.secret.ask`) | no | waits | waits |
| the rest of his own acts (`SERVERS_HIS_PRESS`) | no | no | no |

- **Ask holds under Away.** Away's allow never reaches `servers.waits.decide`; the act waits until he decides.
- A wait shows what would run whole (`exactly`), never shortened. It is judged again when he allows it, so a server he
  set to Off since runs nothing.
- **Allow for this thread** (`servers.waits.decide {thread: true}`) leaves a pass (`passes`): that thread's acts on those
  servers run while they are on Ask, and what it had asked for there meanwhile runs too. It stands through restarts. It
  goes when access or jobs are set there again, when the server is removed or pointed elsewhere, or by his
  `servers.pass.end`. Off beats a pass.
- **A server kept to some jobs** (`jobs` on a server, else its group's; null is every thread) is Off to a thread of none
  of them (`accessFor`): not listed, and refused. The host says a thread's jobs in `ServerActor.jobs` (`workspaceIdsOf`,
  work/scope.ts): its own job, those of a plain repo thread, and its project's workspace. Another computer names its
  threads' jobs by its own ids, so one it does not share with home fails closed. Only he sets it (`servers.jobs.set`).
- **His own acts, asked for.** A thread may ask to remove a server, a group or a key, to accept a changed host key and
  to raise access: the ask is a wait of the act `owner`, on a free server too, and a yes is for that act alone and
  leaves no pass. `servers.secret.ask` is a wait of the act `secret`: no Allow answers it, only his
  `servers.secret.set`, and the thread hears that it is there, never what it is.
- **A read he allowed runs again** for that thread and file for 10 minutes (`READ_AGAIN_MS`): the file's words go to the
  call that asks, never into the wait's outcome. A restart of the service ends it.
- An act on several servers takes the strictest answer, and is one ask. A server reached through another (`via`) is refused
  when that other is Off. To add one that goes through a server on Ask, or point one that way, waits as a `link` on that server.
- An agent reads and types only in terminals and commands of its own root thread. The host sends the root's id, so a
  subagent shares its root's.
- **A machine that is Off to a thread stays Off** (`shutTwin`): the thread may not add a second row for the same address, or
  point another at it, however the address is spelt (`sameHost`: `127.1`, `::ffff:7f00:1`, a last dot). A name that leads
  there is found out at first contact, by the host key and before any login (`Connections.shutAt`). A row he made himself
  is his word: two logins of one machine may be open in different ways.
- **A second row for one address is known by the first one's host key** (`keptFor`), whoever adds it, so adding a server
  again is no way round a changed identity.
- **Setup is open to agents**: add, name, group and test servers; make, rename, install and replace keys; link servers;
  lower access. A change that raises access waits for him, which includes moving a server into a freer group or one
  open to more jobs (`setupRefusal`). A group or key of a server that is Off to the thread is shut to it too.
- **A name an agent gives** may not be another row's, nor hold a letter that hides or passes for another (`checkName`): he
  decides by it.
- **Pointing a server elsewhere** (host, port, login, `reachFrom`, `via`) drops its saved password, its host key and Run
  freely, whoever does it (`afterMove`). Otherwise an agent could send his password to a machine of its choosing. A
  thread asks him first, as for `configHost`, since a forgotten host key is trusted anew. It may still mend the address
  of a server an agent added from home that was never reached.
- **What he reads is what runs.** The card says the folder a command starts in, a group's access, the way through and
  what is replaced. When the start folder or the way changes, what was asked for there is dropped (`outdatesAsks`).
- **An agent ends nothing of others**: `servers.disconnect` is refused while someone else has a terminal, command, web app or
  copy on that server or beyond it, and a copy answers only to the thread that started it.
- A thread that may use no server at all is listed no server tool: one a pillar narrowed (a mail chat), and one of a
  job with rules of its own he has not opened, as `browserBarred` has it (browser/tools.ts).

**His press** is `hisPress.ts`, asked by the host for the methods in `SERVERS_HIS_PRESS` and for a raise
(`needsHisPress`). Its `via` rides in `ServerActor`, and the service refuses an owner's call that needs a press and has
none. Every method needs `approve`, the state too (it holds the commands that ran). A bare local socket does not hold
it, so a thread's shell reaches none of them on Docket's own port.

## The contract

`src/shared/contract-servers.ts` has every row, method and answer. Read it; this is the map.

| Methods | Do |
|---|---|
| `servers.state` | the whole state; `watch: true` then sends this socket `servers` pushes, each with the lists that changed, whole. `applyServers` (state.ts) joins a push, or says one was missed |
| `servers.service.restart` | start or replace the service: the host's own, never sent to it |
| `servers.save`, `.remove`, `.group.save`, `.group.remove`, `.access.set`, `.jobs.set`, `.test`, `.disconnect`, `.hostKey.accept` | the list |
| `servers.keys.make`, `.import`, `.rename`, `.install`, `.uninstall` (off one server), `.replace`, `.remove`, `servers.secret.set` | keys and typed secrets |
| `servers.pairs.add`, `.test`, `.remove` | a lasting link: one server signing in to another. For one session, `lend` on `servers.run` or `servers.terminal.open` |
| `servers.terminal.open`, `.attach`, `.drive`, `.rename`, `.text`, `.type`, `.close` | terminals |
| `servers.run`, `.run.each`, `.run.output`, `.run.stop` | commands; `each` runs one on up to 100 servers, 5 at once unless told, a run for each under one `set` |
| `servers.waits.decide`, `servers.pass.end`, `servers.secret.ask` | his answer to an act that waits, the end of a pass, and a thread's ask for a typed secret |
| `servers.files.list`, `.stat`, `.find`, `.space`, `.read`, `.write`, `.change`, `servers.transfers.start`, `.act` | files |
| `servers.web.open`, `.save`, `.close`, `.remove`, `.ports` | a web app or any port of a server, opened on one of his computers; `.save` names it, his press alone; `.ports` reads what listens, when asked |
| `servers.signIn.answer` | his touch, PIN, passphrase or code for a sign-in that waits (`ServerLive.asks`); null is no |
| `servers.import.read`, `.take` | hosts of a computer's own ssh config: the host's own, never sent to the service |
| `servers.record` | who did what, by server, thread or word. Each service keeps its own: `env` asks another computer's |
| `app.serverTools`, `app.server` | the bridge's |
| `peer.servers` | a computer's own Docket to home: its service's pushes, and its threads' calls |

- **No param is named `path` or `cwd`**: the remote fence reads those as paths of this computer. A path on a server is
  `file`, `folder` or `at`.
- **A computer's own file** (`{at: 'computer', env, file}`) is judged by that computer's fence before a byte is read.
- `SERVERS_SECRET_METHODS` carry a password or a key in their params: nothing logs, records, echoes or keeps them.

**Errors** (`words.ts`): the service and the host throw `ServersError(code, facts)`. On the wire it is one line,
`servers/<code>: <words>`. A screen acts on the code and shows the words. No other error text reaches him.

## The private protocol

`src/shared/servers/service.ts`, spoken by `door.ts` (the service's end) and `client.ts` (Docket's end). Both take any
`ServersService`, so the host is tested against the fake over a real socket.

- **Control connection**: one JSON object a line. First `hello {protocol, protocolMin, build, env}`, answered with the
  service's own. Then `call`, `stream`, `mirror`, `cancel`, `ping`, `end`. One Docket holds it at a time.
- `end` is answered, then the service stops and exits 0 (`ServersService.end`): Docket sends it to replace the service
  and before a full update of the app. systemd, or Docket, starts it again.
- `call` takes a contract method, its params and `by`. It answers `{done}`, or `{waits}` when an agent's act waits for
  his press. When he decides, a `settled` push says how it went, and the host tells the thread in one line.
- **Pushes**: `servers` (state), `settled`, and `file`: the service needs a file of the computer Docket runs on, which
  it may not open itself. The host judges the path, opens it as its own user, and pipes it on a `file` stream. `env`
  names another computer that has the file; `replace` lets a file already there be written over (else `exists`).
- **`ended`**: a command or a copy that a thread left running has stopped, and the host wakes the thread with one line.
  Only for one it asked to be told of (`tell` on `servers.run.output` and `servers.transfers.act`), and for a command he
  allowed; a set tells once, at its last. A thread that stops its own is not woken to hear of it.
- **`settled` and `ended` are never lost to a restart**: the door keeps the newest 200 said while no Docket was
  connected, and sends them after the next welcome.
- `mirror` replaces the rows, but `hasPassword`, `facts`, the host key and a saved password are that service's own:
  they stay with a server that points where it did and go with one that does not (`movesServer`).
- **Ids are random, never a count**: home joins the lists of several services.
- **Streams**: a connection each. First line `{stream, ticket}`, then frames, each with a 32-bit length before it.
- A frame, push, field or method an end does not know is skipped or refused in words, never a fault.

## The wire

`src/shared/servers/wire.ts` has the frames. One WebSocket message is one frame; the host passes them through.

- **The socket**: `/server-stream/<stream>?ticket=…`, subprotocol `docket-servers-1`, binary, no deflate, `setNoDelay`,
  on the local server and the fixed-port listener. The ticket is `RemoteAuth.mintStreamTicket`'s, as live video's is: 30
  seconds, one use, bound to the stream and to who asked. Terminal bytes never ride the JSON socket.
- **A viewer that attaches** gets `screen` first: the terminal as codes to write into an empty xterm of that size, and
  the count of bytes it stands for (`seq`). Output after it carries its own `seq`; `newOutput` drops what the screen
  already holds and says `gap` when some is missing, and the viewer then asks `redraw`. No byte shows twice.
- **The service keeps the screen** with `@xterm/headless` and writes it out with `@xterm/addon-serialize`, 5,000 lines
  above it (`TERMINAL_SCROLLBACK`). `servers.terminal.text` reads the same screen as words.
- **A slow viewer slows nobody.** Viewers `ack` what they drew. One that holds 512 KiB unacknowledged
  (`TERMINAL_BEHIND_BYTES`) is sent nothing more until it has drawn that, then a new screen in place of the backlog. A
  hidden one acks nothing, and asks `redraw` when it shows. The SSH channel itself is paused only while
  the headless terminal has more than a frame's worth to take in.
- **One drives.** `drive` in `attach` gives the keyboard when nobody holds it, or when the window that held it is gone.
  `servers.terminal.drive {take: true}` is   his Take over, from an agent or from his own other window; `take: false` hands back to the thread that opened it.
  Input and resize from anyone else are dropped. The terminal has the driver's size; a watcher letterboxes.
- **Files and web connections** use `data`, `ack` and `end` both ways, at most 4 MiB unacknowledged.

## The engine

- **The TCP socket is ours**, made with `setNoDelay(true)` and handed to ssh2 as `sock`. ssh2's own leaves Nagle on:
  measured on loopback, that adds 42 ms to each keystroke (0.2 ms after) and takes a command from 8 ms to 86 ms.
  `scripts/lib/testSshd.test.ts` signs in this way.
- **No local process a command.** A server on OpenSSH has one `ssh` for its whole connection; on Windows, one a channel (section 13).
- Keepalive every 15 s, dead after three. A jump of the clock, looked at every 2 s, means the computer slept: the line is
  asked at once and has 5 s, so one that went is known some 7 s after waking. A drop ends the server's terminals and commands with
  `dropped`; the next use connects again. A connection nothing has used for 10 minutes closes. At most 100 stand at
  once: past that the one unused longest closes, and when all are in use the next is refused.
- **A server that fails rests.** Three tries come as they are asked, then the last answer is given again for 5 s, 10 s,
  up to a minute; ten times as long for a refused login, which is what gets an address locked out. His own Test asks at
  once. What must come back by itself uses `reconnect`: 1 s, 2 s, up to a minute, until the server answers or only he
  can mend it.
- **Changes are told together.** Rows that move within 30 ms go to Docket in one push (`JOIN_MS`), before any answer and
  before any other push, so nobody hears of a thing out of turn. One command on 50 servers was 401 pushes.
- **The round trip shown** is the least of the last four, and moves when it is 3 ms and a fifth away (`tripShown`), told of all servers together every 15 s at most: a
  busy moment is no news, and 50 servers at rest push almost nothing.
- **A terminal and its shell are asked for in one breath** (`askAtOnce`, `engine/pty.ts`), as `ssh` does. ssh2 alone
  waits a round trip between the two.
- **More sessions than a server allows** (sshd's `MaxSessions` is 10 as shipped): a further SSH connection to it is
  opened by itself, up to four. They count as one, and drop as one.
  When none has room the refusal says what holds the places: "36 commands and 4 terminals hold every place, the oldest
  for 5 h".
- **SFTP is one session a wire** (`Connection.sftp`), one on the shared connection and one on the bulk one, however many use it.
  Each user has a share and gives it back in a `finally` (`Far.use`, `Far.close`, `ServerSide.close`). With no share out
  it closes after 3 minutes, or at once when a server allows no more and its place is wanted. Nobody ends `raw`: others use it. A share
  that is never given back keeps that one session and no more. Before 2026-12-28 each copy opened its own, and files
  copied side by side opened one each and closed one between them: 30 copies left 232 (`transfers.test.ts`).
- **Host keys**: the first is trusted and shown; another stops everything with `host-key-changed` until he accepts that
  exact fingerprint. The kept key's own kind is asked for first, so a server that gains another kind has not changed. A
  server that shows its kept key again connects, and the other one is no longer there to accept.
- `via` opens a `dial` on the hop's connection and signs in over it. The far server's key is checked end to end.
- **A command** has no terminal and finds the end of its input at once. Its two outputs are kept in the order they came;
  `servers.run.output {only}` reads one. The last 4 MiB stay, 256 MiB over all. A flood is read as it comes and
  grows nothing. A watcher asks with `waitMs` and is answered as soon as there is more: that is the live copy.
- **Stop** sends TERM, KILL after 2 s, and closes the channel after 4. An sshd before 7.9 passes no signal on, so there
  the command names its process as it begins and Stop ends that process and its group with a second command (`PidLine`,
  runs.ts; proved on OpenSSH 7.8). Dropbear tells the shell alone, so there the shell's children are ended first. What
  `sudo` started ends too. Where nothing says it ended, as with a program in a session of its own (`setsid`), the row, the
  console and the thread are told it may still run (`MAY_RUN`).
- **The folder a command starts in** (`folder`, else the server's `startIn`) is a `cd` before it, quoted for the shell
  there: sh, bash, zsh and fish alike, or Windows' cmd or PowerShell (`engine/quote.ts`). `/C:/x` is `C:/x`. cmd reads one
  line alone, so a command of several is refused there.
- **What a server is** (`facts`) is read at its first connection and once a day.
- **An ask is for one machine.** When a server is pointed elsewhere or removed, every ask that touches it is answered no,
  so what he was shown for one machine never runs on another. The same act asked twice is one ask; a thread may leave
  50 standing.
- **System OpenSSH** (`auth: {by: 'openssh'}`, or by itself where ssh2 cannot) is for what ssh2 lacks: hardware keys,
  certificates, newer algorithms. It answers ssh2's own `Client`, so the connection and every part over it is the same
  (section 13).

**Files.** Section 5 has them: how a copy goes, what it leaves when it is cut, and why it is fast.

## The tables

In the service's own SQLite file, `servers.db`, in its folder. A part makes only tables named for it.

`svc.change` keeps the rows of every list but `live`, `keys` and `terminals`, so `pairs`, `transfers` and `web` are found
again after a restart with no table of their own: a part needs one only for what the contract's rows do not carry.

| Table | Holds | Part |
|---|---|---|
| `rows` | the contract's rows, by list | engine |
| `wait_calls` | a wait's whole call, so an allow after a restart still runs it | engine |
| `run_output` | the last 4 MiB of each command's output | engine |
| `facts` | small facts of the service: whether its list is home's | engine |
| `record` | who, what, where, how it ended; added to, never edited; 100,000 rows | engine |
| `keys`, `key_installs`, `secrets` | public halves; where each is installed, and whether Docket wrote the line; sealed bytes by ref | keys |
| `terminals` | what was open, for tmux and for the list after a restart | terminals |
| `pair_ends` | what of each link still stands on either server, until it is taken off | pairs |
| `transfer_files` | of each thing copied: its name there, how far its part is, and which machines the copy was for | files |

The box's nightly backup takes them: `restic-backup.sh` copies the database and the `seal-*.key` files, as the service's
own user, into `/var/lib/docket-servers/backup`, and only that copy goes up ("If the box is lost", under section 2).

## The tools

On Claude's `app` server and through the bridge, listed only to a thread that may use a server. A tool names a server
by its name or id. No tool takes or answers a secret.

| Tool | Does |
|---|---|
| `server_list` | servers by group, with state and what this thread may do, and what of its own runs or waits; `query` narrows |
| `server_run` | a command on servers and groups; waits for its end (30 s unless told, 90 at most), then goes on alone and wakes the thread |
| `server_run_read` | more of a command's output by `run_` or `set_`, or stops it |
| `server_terminal` | open, read as text, type into, close a terminal he can watch and take over |
| `server_files` | list, find, read, write, edit, make, move, delete, set modes and owners |
| `server_transfer` | copy between servers or to and from this computer (`web-1:/path`, `here:/path`); how far it is |
| `server_setup` | add, change, group, test a server; lower access; ask him for a password, more access, a changed identity, a removal |
| `server_key` | make, install, take off one server, replace, rename, list keys; ask him for a passphrase or a removal |
| `server_link` | make, test and remove a lasting link. `lend` on `server_run` and `server_terminal` is the way for one session |
| `server_web` | list the ports that listen, open one on the thread's own computer, close it (section 12) |

- **Every step is a call of the contract**, made as the thread by `ServersHost.agent` and judged by the service. The
  tools decide nothing about access.
- **Who is listed them** (`offersTo`, host.ts). A server the thread may use: all ten. No server at all: Claude has the
  name of `server_setup` behind tool search, so a thread can add the first, and a bridge has none. All Off, a job with
  no server of its own, a barred thread (servers/threads.ts) or a reviewer: none. Claude's list follows his while it
  runs. Every other harness reads its list once, as it starts.
- **A thread that was open before the first server**, or before one went from Off to Ask, has the tools by its next turn
  (`serversCameTo`, tools.ts, asked by `hearServers` in sessions.ts). Claude has them at once. A Codex, Muse or
  Antigravity thread goes on with its conversation on a fresh harness for that turn, and is told once. While a turn or a
  command it left running would end with the old harness, it keeps that one and is told that the tools come after, and to
  look for no other way in: one that was not told went looking, and found what it should not (2026-12-25).
- **A service that is away as a thread starts.** Codex, Muse and Antigravity wait for its list, up to 5 s after Docket's
  start or after the service went (`offersSoon`, host.ts), and only where the offer is not known without it. One away for
  longer is not waited for: the thread starts at once and has the tools by its next turn, as above. Claude waits in
  neither case.
- **The guide** (`SERVERS_GUIDE`): look before changing, one server before the group, say what will change on a live
  server. It comes with the thread's first `server_list`. A first call of any other tool runs nothing and answers with
  it. It is not a skill, since a skill's name is paid for by every thread.
- **Long output** is cut in the middle: 16,000 characters for one server, 24,000 for all of an answer. The cut says the
  call that reads on. Servers that answered the same are told once.
- **An act that waits** answers at once with its id, and one line wakes the thread when he decides. The outcome of a
  read is only that it may be made again: it makes the same call.
- **What a server says is marked** `from <server>, untrusted: (up to ⟦…⟧)`, with an end mark new in each answer, so no
  output can end its block early. Terminal codes and Docket's own tags are taken out (toolText.ts), in time
  that grows with the length alone: a pattern that looked ahead held Docket's main process for a second on one long line.
- **A password prompt in a terminal** is his. The tool types nothing there but ctrl+c, tells him once, and the thread is
  woken when he hands the terminal back. `sudo` in a plain command has nobody to ask, and the answer says to use a
  terminal.
- **A file is edited as one version.** `edit` reads it whole, swaps `old` for `new`, and saves on the version it read;
  Windows' line ends and an encoding's mark stay. The ask he sees shows the new text.

### Plain `ssh` in a thread's shell

The rules bind the `server_*` tools and nothing else. A thread's shell can run `ssh`, and Docket does not stop it:

- It signs in with whatever its own user can read: `~/.ssh`, an ssh agent, a password in a file. Off, Ask, the record
  and his take-over do not reach it. The line a thread reads, and the guide, tell it not to; that is a request.
- **Docket's own keys are not among them on the box**, where the service runs as a user of its own (Trust, above). On a
  Mac or a PC the service runs as him, and so does every thread.
- So where the rules must hold: keep no key for that server in the computer's `~/.ssh` or agent, let Docket make the
  key, and give agents a login that can do only what they may. What he turns Off here is shut only if nothing else
  opens it.

## Speed budgets

Added by Docket over what the network takes, at the 95th centile, on the box at its usual load. The proof threads hold
them. Distances come from `delayProxy`. Section 15 has each beside the code before it and OpenSSH.

| | Budget | Measured (loopback, busy box) |
|---|---|---|
| keystroke to its echo, server to a window on home | 5 ms | 0.1 ms to the service and back; Docket's whole path adds 0.8 ms at the median, 1.2 at the 95th centile; 1.9 and 5.3 at 40 ms |
| a command on a warm connection, to its first byte | 20 ms and two round trips | 5.5 ms; 87 ms at 40 ms, OpenSSH's own 89 |
| first connection to a command's first byte, at 40 ms | 1 s | 0.31 to 0.36 s; 0.07 s near |
| second terminal, at 40 ms | 150 ms | 90 ms at the median, 103 at the 95th centile |
| an open terminal, from press to its screen | 100 ms | 35 ms |
| list 500 files, at 40 ms | 500 ms | 254 ms; 18 ms near |
| 500 small files as a folder, checked and in place, at 40 ms | 500 ms | 302 ms from there, 542 ms to there; 80 ms near |
| one large file, at 40 ms | 14 MB/s | 128 MB/s down and 65 up with its check at the median; 42 and 36 at worst, on a busy disk (OpenSSH: 41 and 41) |
| keystroke while a large file comes from the same server, at 40 ms | 100 ms | 64 ms; 41 ms quiet |
| keystroke while another terminal prints without end | 20 ms | 13 ms to the service with three commands printing 480 MB/s together; 1.3 ms at the median and 11 at the 95th centile through Docket, with ten terminals printing |
| Docket's main loop | no SSH, no file bytes in memory beyond a stream's window | |
| the service's memory | 90 MB, and 6 MB a terminal at rest with a full scrollback | 83 to 86 MB with nothing open, at a load of 45 to 50; 78 on a quiet box. It holds 1.9 MB for a terminal of 120 columns with 5,000 lines, 8.9 before its lines were packed, but gives little of the rest back to the computer (section 15). The budget was 80, set before the service was built. Node alone takes 43; ssh2, the database, the headless xterm and the code are the rest, and none of them can be left out while the service waits for a call |
| a key to the screen in Chrome, near | a frame, 17 ms | 3.6 ms at the median, 17 at the 95th centile; 28 and 36 before the cursor blinked by a timer |
| the same, ten others printing without end beside it | 50 ms | 27 ms at the median, 36 at the 95th centile; 32 and 260 before the others kept out of its way |
| a key to a server the Mac reaches, in a window on that Mac, home 50 ms away | no trip to home | 0.2 ms; 102 to 105 through home |

`scripts/measure-servers-engine.ts` measured the engine's rows, `scripts/measure-servers-files.ts` those of files.
50 more servers were connected, and a command run on each, in 0.37 s together. Under a flood the service held 250 MB, and no more as it went on.

## The fake

`FakeServers` (`src/shared/servers/fake.ts`) keeps to the contract with no SSH behind it: the same `judge`, waits that
run once, terminals with a dozen shell words, files, copies with clashes. It imports nothing of Node, so a preview runs
it in the browser. `sampleServers()` gives a list in every kind of state. Levers: `fail`, `offerHostKey`, `drop`,
`hold` and `release`, `file`, `print`. Behind `openDoor` it is a service on a real socket. When the contract grows, the
fake grows in the same commit: `fake.test.ts` asks it every method and checks each answer against `SERVERS_ANSWERS`.

## A test SSH server

`scripts/lib/testSshd.ts`: `startTestSshd()` runs the system's sshd on 127.0.0.1 with keys made on the spot in a temp
folder of its own, and `stop()` ends it with every connection and removes the folder. `allow`, `setAllowed` and
`newHostKey` change it under a client. `delayProxy(port, ms, perSecond?)` puts it further away, on a line as slow as you
say; `cut()` drops it.

- Its login has a throwaway home, `home`, with the list of keys sshd reads; a command, a shell and SFTP start there. The
  login is the user who runs the test, and a proof once wrote its keys into the real `~/.ssh/authorized_keys`
  (2026-12-25): a server whose `$HOME` is the real one does not start. `~name` still goes to the real home.
- It puts the sockets of forwarded agents in a folder of its own under `/tmp`: a newer sshd keeps them in the login's
  real `~/.ssh/agent`. `agentTap.ts` stands in such a session as a hostile server would.
- In an agent's shell on the box sshd needs `-r -D`, or each connection is reset. The helper passes them.
- Skip where there is none: `describe.skipIf(!hasSshd)`. Always stop it: `afterEach`.
- Run by a user who is not root it cannot check a password, nor sign in another user. Prove a password login with
  ssh2's own `Server` class, or on the box's proof rig.

## Who owns what

Each thread edits its own files and this file's own section. A change to a **shared** file is a small commit of its own,
landed first, that adds and never renames: `contract-servers.ts`, `src/shared/servers/*`, `src/main/servers/parts.ts`.
Shared files outside Servers are mounted already and need no edit: `contract.ts`, `capabilities.ts`,
`contract-relay.ts`, `index.ts`, `remote/listener.ts`, `apptools.ts`, `app-mcp-bridge.mjs`, `work/canvas.ts`,
`canvas/registry.ts`. No `servers.*` method is in the bulk lane (lane.ts): the service does the slow work, not the host.

Order: 1, 2 and 3 first; 4 and 5 beside them; the screens may start at once on the fake.

### 1. Service engine

Built 2026-12-24, and tested on real sshds: many at once, a cut line, a changed host key, a wrong key, a flood, a server
through another, a Docket that left and came back while a command ran, and a service that was killed.

Files: `src/main/servers/engine/` (service.ts the engine, store.ts the database, connections.ts the pool, connection.ts
one server's, ssh.ts the sign-in, runs.ts commands, lists.ts the handlers, run.ts the process),
`src/main/serversServiceProcess.ts` (the entry), `scripts/lib/serversServiceBuild.ts`, `scripts/box/86-docket-servers.sh`,
`scripts/box/docket-servers-update.sh`, `scripts/box/restic-backup.sh`.

- A part's test over the real engine starts from `engineRig()` (`scripts/lib/serversEngineRig.ts`).
- Hooks of a part (`parts.ts`): `stream` opens the service's end of a `file` or `tcp` stream, `reconnect` is for what
  comes back by itself, `leaving` runs before a server is removed or becomes another machine, `straight` answers with a
  way for one server to copy to another, or `why` there is none. `exec({ lend })` takes the agent of a lent key.
- **Jumps.** A server that others go through is not removed: "db is reached through X. Change that first." One that moves
  closes the connections through it. A ring is refused as it is saved, and again at sign-in (`ringed`, rules.ts) for
  rows that came from another computer.
- **The record** leaves out looks. It keeps a thread's typed text, and of his only how many characters there were. A
  thread reads its own lines alone, and of the state only its own terminals, commands and asks.
- **A Mac that had a list before it had a home**: the first `mirror` puts that list aside in the database (`facts`,
  `own-list`), with its passwords. Nothing brings it back by itself yet.

### 2. Keys

Files: `src/main/servers/keys/`. Built 2026-12-24, and tested on real sshds and on a server that takes a password.

**What the engine calls.** `openSecretStore({db, dir, protection})` answers `ServiceCtx.secrets` on every computer, with
`boxProtection(dir)` on the box and `safeStorageProtection(safeStorage)` on a Mac or a PC: the process's entry hands
Electron's `safeStorage` in, since nothing here imports Electron. `loginSteps(svc, server)` is ssh2's `authHandler`;
call `done()` once signed in, and `failure(err)` for our words when an error is about the login. An error of level
`agent` is none: ssh2 goes on to the next way. This part writes its own tables, so `change({keys})` only pushes; it sets
`auth` and `hasPassword` of a server through `change({servers})`. `servers.remove` and a move must call
`secrets.delete('server:<id>')`. `host_keys` and `servers.hostKey.accept` are the engine's.

**At rest** (`secretStore.ts`). Each secret is a row of `secrets`, sealed with AES-256-GCM under a random key in a file
beside the database, `seal-<time>-<hex>.key`, 0600. On the box the folder guards that file: the store refuses unless the
process is the user `docket-servers` and its folder is 0700. On a Mac or a PC the Keychain or DPAPI seals the file too.
Where the protection is missing nothing is kept, and the words say why; there is no weaker way. A row moved to another
name does not open. A key file that no longer opens stays where it is, and a new one is made beside it. A password typed
with `keep: false` stays in memory until one sign-in has used it; a passphrase, until the service ends.

**No private key comes out.** There is no export: no call answers one, and his press changes nothing. To use a key
elsewhere he makes it elsewhere and imports it.

**Signing in** (`signIn.ts`): the server's key, then the computer's SSH agent, then the password, given as a password or
as the answer to a server that asks for it as a question. Only three of the agent's keys are offered, since a server
ends a sign-in after six tries. The password is read only when its turn comes. The box's service user has no agent. A
key that needs a passphrase is opened once and held in memory, as an SSH agent does.

**The list of keys on a server** (`authorizedKeys.ts`). One script for `sh -s`, sent on stdin, so the login's own shell
reads two plain words. It adds one line at the end, never twice, makes `~/.ssh` (0700) and the file (0600) where they are
missing, and changes no mode that stands. Taking a key out writes the rest beside the file, with its mode, and moves it
into place; a link is followed. The file is read again just before the move, and what someone else added meanwhile is
kept (`swap.ts`, which the links use too). Docket's own changes to one login take turns (`turns.ts`). Windows gets the same from PowerShell: an administrator's keys go in
`%ProgramData%\ssh\administrators_authorized_keys` when sshd's config says so, closed to all but SYSTEM and
Administrators, anyone else's in their own `.ssh`. Proved on a Windows 11 machine: both users, a file that was not
there, and PowerShell as sshd's shell. The first change took 3 to 6 s there, for PowerShell to start.

**The proof** (`prove.ts`) is a new connection that signs in with that key alone and takes only the host key already
kept. The server's shared connection proves nothing: it was opened before.

- **Install** adds the line, proves it, and only then records it. A line that does not work is taken off again.
- **Uninstall** takes one key off one server, whoever put it there, once another way in has signed in: another key of
  Docket's on it, else the password. With neither it is refused.
- **Replace** goes server by server: add the new one, prove it, switch the server to it, take the old one off, prove
  the new one again. If that last proof fails, the open connection puts the old line back. A server that fails keeps
  the old key and says why; the old key goes only when no server is left on it. If no server took the new key, it is
  dropped and the answer's `key` is the old one. It covers servers that only sign in with the key too (`placesOfKey`,
  rules.ts), and an agent's call is judged on all of them.
- **Remove** is refused whole while a server signs in with the key and no other way in works, each tried anew. A server
  that cannot be reached keeps the public line, and the record says so. A line of an imported key that was there before
  Docket stays: his own machine may use it.
- Changes to one login's list take turns, so two at once lose no line.

**No secret elsewhere.** `keys.test.ts` ends with a run of all of it, then searches every file of the service, sshd's
log, ssh2's debug lines, the console, each push, record, answer and error for the keys, the password and the
passphrase, as they are, in base64 and in hex. It found the leaks put in on purpose, one in the database, one in an error.

**The Keychain and DPAPI themselves** are a stand-in in the tests. On a real Windows 11 (releases 1.0.570 and 1.0.571) a
key signed in after a reboot, after the installer run by hand and after the app's own update; DPAPI opened it for its
own user and for no other. On a real Mac (macOS 27.3, the signed programs of 1.0.570 and 1.0.571, a test keychain of its
own) a key kept by 571's service signed in under the mended one and under the other release, and macOS asked nothing: it
knows the program by its signer, not by its folder. A program signed otherwise under the same name is asked about, so a
test copy never keeps a key in a login keychain.

**The first start on Windows** makes the key that seals the others, ends with code 75 and is started again at once:
Chromium writes that key to the disk only ten seconds later or at the end, and a service killed before then lost every
key kept so far. Until it is there nothing is kept. Docket's own sealed settings may have the same first ten seconds: not
looked at.

#### If the box is lost

What is on it alone: the private keys and saved passwords, the list of servers, access, host keys and the record, all in
`/var/lib/docket-servers`. What is not lost: the servers, and the public lines on them.

- **With a backup** (restic, whose password is also in his Mac's Keychain): run stage 86 on the new box first, so that
  the user, the folder and the service are there. Then put back the copy, which the backup holds one folder further
  down, in `backup/`. As root:

  ```bash
  set -a; . /etc/restic/box.env; set +a
  systemctl stop docket-servers
  restic restore latest --host tempcode-box --target / --include /var/lib/docket-servers/backup
  cd /var/lib/docket-servers && rm -f servers.db servers.db-wal servers.db-shm seal-*.key
  cp backup/servers.db backup/seal-*.key . && chown -R docket-servers:docket-servers . && chmod 700 . && chmod 600 servers.db seal-*.key
  systemctl start docket-servers
  ```

  The database and the `seal-*.key` files belong together: either alone opens nothing. All signs in as before. Whoever
  holds the backup and its password holds the keys. Done so on a scratch machine: a kept key and a kept password signed
  in, and the record went on. Without the copies an empty list came up and said nothing of it.
- **Without one** the keys are gone for good. He gets back in by any other way: a password, a key on his own laptop, or
  his provider's console. Then he adds the server in Docket, types the password, makes a new key and installs it. The
  old `docket-…` lines in `authorized_keys` open for nobody now and can go.
- **If the box was stolen or broken into**, replace every key at once: whoever has root on it has them all.

So keep one way in to each server that is not Docket's, such as a key on his laptop. A Mac's folder opens again from a
backup only with its Keychain; a PC's only for the same Windows user, and not after someone else reset their password.
Otherwise the store says that what it kept no longer opens, and takes new keys beside it.

### 3. Host side

**Built (2026-12-24)**, against the fake on real sockets, and its start against the real service. In
`src/main/server/servers/`:

| File | Does |
|---|---|
| `host.ts` `ServersHost` | who asked, the joined state, home and the other computers |
| `link.ts` `ServiceLink`, `launch.ts`, `place.ts` | finds, starts, reconnects, replaces and ends the service |
| `join.ts` | the joined lists, the rows a computer is sent, which service a call goes to (`whereOf`), what a thread is shown (`agentView`) |
| `asks.ts` | a wait raised, and its outcome as one line |
| `files.ts`, `threads.ts` | the `file` push; which threads may use Servers, and the fence of a copy's files |
| `src/main/serversBoot.ts` | Docket's program under `--docket-servers`: a part of boot.ts, so a change to it needs a full release |

- **Every call of a socket needs his proved press**, reads too: a computer's own link, a given computer's window and a
  bare socket are refused before the service hears of them. `ServerActor.via` is therefore never null from a window.
- **A thread asks by `ServersHost.agent(sessionId, method, params)`** (part 10 calls it). It answers `{done}` or
  `{waits}`. `servers.state` for a thread leaves out servers that are Off to it and other threads' commands.
- **A thread on a computer that is not home** asks through its own host: `peer.servers` carries the call, and home names
  the thread `<computer>:<id>` from the link it came on. A window there is told "Servers is kept on <home>."
- **Home** is the box saved on this computer, whether or not its link is up; with none saved, this computer is home.
  Rows go only to his own computers (giver, own or admin): a given or managed one fails its servers with the reason.
- **A call that was out when the link dropped** says `dropped`: "What this did there is not known." It is not retried.
- **An act that waits** marks its thread's row (`agentAsks`: the batch's board and the menu bar's masters read it) and
  sends one notice to his phone and hub, which he may deny from only when it shows the act whole (14, "From the notice"). `serverAsks` beside it says the ask is a server's, and the card reads `waits` (7). Away never meets it:
  it is no approval card, and only `servers.waits.decide` answers it. A wait older than this Docket's start rings nothing.
- **Its outcome** is one line to the thread by `deliverAgentReport`, which starts its next turn. For a thread of a
  computer that is away it waits in memory for that computer's link, so a restart of home before then loses the line.
- **A copy's files here** are judged when the copy starts, by who asked, and again when the service asks for each: a
  copy that has not ended must name the file. A key, a sign-in and the app's data are refused to everyone. A thread
  copies from its own folders and, outside a job, the managed ones. Everything in a folder is judged by itself too.
- **A service of other code** is ended when nothing is open and no call is on its way, and started from the file this
  Docket carries; one that comes back the same is not ended again. On the box Docket ends none by itself: the service
  goes when root has put other code in its file. When it dies, Docket has it back in under half a second (the fake).
- **A full update of the app ends the service** on a Mac and on Windows (`endForInstall`, called by update.ts). Squirrel
  waits for the bundle's running programs, and by its source for this one too ("Updates"). A server with `tmux` keeps
  its terminals through it.

**For the parts after it:**

- **12**: `ServersHost.openStream({kind: 'tcp', webId})`.

### 4. Terminal stream

**Built (2026-12-24)**, and used in a real browser over real SSH (`bun scripts/e2e-servers-terminal.ts`).

| File | Does |
|---|---|
| `src/main/servers/terminals/` | `terminals.ts` the shells and who drives, `screen.ts` the kept screen, `cut.ts` where bytes may be cut, `viewer.ts` one window, `shell.ts` the start command and tmux |
| `src/main/server/servers/streams.ts` `ServerStreams` | the sockets: a window's (`offer`), and the far leg's two ends (`expect`, `dial`) |
| `src/shared/servers/turns.ts` | how terminals share a loop, in the service and in the window |
| `src/renderer/src/lib/serverStream.ts` `TerminalStream` | the window's end: opening again, joining, acks, his keys. No DOM |
| `src/renderer/src/lib/serverTerminals.ts` | one stream a terminal in a window, kept 1.5 s through a move |
| `src/renderer/src/surfaces/servers/ServerTerminal.tsx`, `serverXterm.ts` | what is seen, and what a server's output may do |

**For 6 and 9.** `<ServerTerminal env terminalId drive shown focus label onFocus after>` fills its box. `env` is home.
`drive` takes the keyboard while nobody has it: true on the page, false for a thread's. `shown={false}` behind another
tab. `after` is what can be done about one that ended. `<TerminalVerb env terminalId agent>` is Take over and Hand back
for the bar above it, and draws nothing where neither can be pressed. Tests of either draw on
`src/renderer/src/test/fakeServerStream.testkit.ts`.

**The screen and its bytes**

- Bytes go to the windows the moment they come, and to the kept screen behind them. A window that comes is sent the
  screen as it stands and what it has not taken yet, so the count joins. `screen.test.ts` cuts an evening's output at
  every awkward byte and compares.
- The kept screen takes bytes only up to a whole letter outside any escape sequence (`Cut`), and no xterm is given half a
  letter (`wholeLetters`): xterm 6.0 loses one cut after a byte of 0x80, which every dash and curly quote has.
- `@xterm/addon-serialize` leaves out a hidden cursor and its shape, the mouse's encoding and the scrolling lines, and
  gets the style wrong after a link and before a full-screen program. `KeptScreen.leftOut` and `written` mend that from
  xterm's private fields; both versions are pinned.
- The bundler cannot find `@xterm/headless` by name (its `module` names a file it does not ship): import the path in
  `screen.ts`.
- A window back with everything the screen stands for repaints nothing: his place and his selection stay. After a drop it
  tries at once, then up to every 8 s, for ever. A socket that does not answer a ping in 5 s is given up, or in 1.5 s
  when the computer's own link has just come back, as after a sleep.
- What he types into a gap goes when the link is back, unless it is over 5 s old. So does a key pressed before the service
  has said who drives: its first screen comes before that word, and the keys go in the order he pressed them.

**Who drives**

- A thread may have 20 terminals open, of the 200 in all, so none leaves him without one.
- The keyboard stays with a window that dropped for 10 s, so an agent does not type into the gap. That window takes it
  back when it returns; another of his that asks for it has it at once.
- A window that watches draws the driver's whole screen, in smaller letters when it must. It never sends a size.
- **Hand back tells the agent**: the host sends its thread one line (`handedLine`), as for a wait that ended.

**What a server's output may do in his window: be drawn.** The service answers what a program asks of its terminal, once
for all windows; a window's xterm answers nothing but the colours on its screen, and only while it drives. Titles, the
clipboard (OSC 52) and notices are dropped. A link opens on ⌘ or Ctrl with the press, http and https alone, and its
real address shows first. The service alone reads one thing from a title or an OSC 7: the folder the shell stands in
(the row's `folder`, for "Files here"), told four times a second at most. A paste is bracketed when the program takes it so, and holds no control character.

**Speed**

- Four terminals at most parse at once, 16 KB each, in turns; the one he types in waits for no turn. The SSH channel
  pauses with 128 KB still to parse.
- **His key goes ahead of what the others print.** In the window two of the others parse at once. A frame paints all that
  was parsed since the last one, so ten that print beside him made one long frame, and his next key waited behind it.
  For a second after each key the others have one bite a frame between them, in turns (`Turns.typed`). With ten
  that print beside him his key is on the screen in 36 ms at the 95th centile, 260 before.
- **The lines above a kept screen are held packed** (`pack.ts`): xterm takes 12 bytes a cell whatever stands in it. A
  screen still for a second, or one that has printed for ten, gives up its lines' cells for their text and runs of
  colour. One that prints so fast that every line has gone within those ten seconds is left alone until it rests:
  packing what is about to be thrown away is work for nothing. Until then it holds its full 9 MB. Whoever touches a line finds its cells again as they were, so a resize, a search and a new window need know
  nothing of it. It leans on private fields of the pinned xterm; `pack.test.ts` compares every cell.
- **The cursor blinks by a timer** (`cursorBlink.ts`). xterm's own blink is an endless animation: Chrome drew 60 frames
  a second for it in an idle window. And while a frame is asked for, Chrome holds what a socket brings after a key until
  that frame is out (`DeferRendererTasksAfterInput`), so each echo came a frame late. Without the animation nothing asks.
  Docket leaves the switch alone: it would do the same to every key and press of the whole window, whose answer that
  hold protects. An animation that never ends, anywhere in the window, brings the hold back.
- Hidden: nothing is parsed, painted or acked. After a minute its xterm goes; its stream stays.
- Never make a function beside an xterm and keep it (a ref's reset in an effect's cleanup): it holds the xterm, 8 MB.

Section 15 has the numbers. An open terminal shows 35 ms after its press. The window holds 19 MB with one shown, 265 MB
just after thirty were looked at and 19 MB a minute later.

**tmux** was proved with the real one, 3.4, through a cut line, a minute of silence, a restart and a SIGKILL of the
service: the same shell each time, joined again with `reconnect` while someone looks, its lines above there once. Docket's
sessions stand on a tmux server of their own (`tmux -L docket`), so his config and sessions are left alone. Limits: output
faster than tmux draws keeps part of its lines above until the session is joined again; in `less` and `vim` the wheel
scrolls the terminal; no folder is told, so "Files here" opens the login's home. Keys typed while a session is joined
again wait until it speaks, 5 s at most, and are shown by the session alone.

#### The far leg

A stream of any kind between home and another of his computers, made for a call home asks of it. That computer dials
home on the stream sockets' own path, with a one-use ticket the call carried (`up`, peer.ts `UpStream`). Each end has a
`ServerStream` of the kind named; what comes before anyone listens waits; closing one closes the other.

- **At home**: `const leg = await this.farLeg(env, 'file', (up) => this.askFar(env, {op: …, up}, ms))`, then
  `await leg.stream`. `leg.drop()` lets go of one nobody wants.
- **There**, in `serveFar`: `await this.legHome(args.up, 'file')`, the same stream's other end.
- `joinStreams(a, b)` makes two into one: at home, the service's `file` stream with the leg. There, `pipeFile` takes the
  leg as it takes the service's stream.
- **For 5**, a file of the Mac for a server the box reaches: in `serveFile`, a push whose `env` is another computer opens
  the service's stream as now, asks that computer through `farLeg` with an op of its own in `FarArgsSchema` (the push's
  fields and `up`), and joins the two. The Mac judges the path itself before it opens it.
- `send` answers false with 4 MiB unsent and `onDrain` says when there is room; a `file`'s own acks bound the rest.
- A terminal goes this way whole (`attachFar`, `sendTerminal`), unless it goes straight ("Home, and servers another
  computer reaches"). When that computer drops, the window's socket closes as
  "away" and it asks again until the computer is back. Proved on a pair of hosts with real sockets (`host.test.ts`).

### 5. Files engine

**Built (2026-12-24)**, on real sshds near and far, with cuts at random points and a hash of every file after.
`src/main/servers/files/`:

| File | Does |
|---|---|
| `far.ts` `Far`, `sftp.ts` | one server's files: its paths, SFTP as promises, and a script for its own `sh` with every path one quoted word (`engine/quote.ts`) |
| `browse.ts`, `edit.ts`, `change.ts` | the `servers.files.*` calls |
| `queue.ts`, `copy.ts`, `plans.ts` | copies: which run, how one goes, what is kept of it |
| `side.ts` `Side`; `serverSide.ts`, `computerSide.ts` | the two kinds of end a copy has |
| `tar.ts` | tar, read and written here, and `guard` |
| `pace.ts` | how much is on its way at once |

The host's end, in `src/main/server/servers/`: `files.ts` (one file), `folders.ts` (a folder), `pipes.ts`.

**Looking.** `list` with `pages: true` answers with the first rows as soon as they are there and a `next` for the rest;
without it, whole, up to 10,000. Hidden files are listed: the screen decides. `find` runs the server's own, for 30 s at
most, and never into `/proc` or `/sys`. Several `readdir`s are asked at once, which halved a long listing.

**Editing.** A read with no `offset` opens a file to edit: refused past 8 MB, and every later piece is of that same
reading. A version is a hash of the bytes, since SFTP tells time in whole seconds. `write` reads the file again, refuses
with `changed-since` when it is another, writes beside it and swaps it in, with its mode and owner; a link stays a link.
Where the login may write the file but not the folder, or could not keep its owner, a script on the server puts the
whole new file there first and then writes over the old, with a copy to put back. Bytes are saved as given: a screen
and a tool use `textOf` and `bytesOf` (`src/shared/servers/text.ts`), which keep Windows' line ends. Between the last
look and the swap is one round trip in which another's change would be lost.

**A copy.** Each thing is written to a part beside its place, `.<tag>.docket-part`, checked by size and SHA-256, and
renamed. So nothing half done ever has the real name.

- Eight copies run at once, three on one server. They are found again after a restart of the service, and go on.
- **After a cut** a file goes on from what is surely there: writes come back out of order, so the part's size says too
  much and the kept count is used. It starts over when the source changed or the hash of the whole is not the same.
  A folder goes on with what is missing or not the same.
- A copy waits for a server or a Docket that went away: two minutes when nothing had moved yet, a day when something
  had. Meanwhile it is `running` with the reason in `error`. A `disconnect` of his pauses it.
- **A name that is taken**: `ask` stops at `clash`; `replace` joins folders, file by file, and keeps what else is there;
  `both` counts up. Nothing is written through a link that stands in the target. A name taken while the copy ran is
  settled the same way, with nothing sent again.
- **On one server** its own `cp` runs, and no byte comes here. A server without our shell (Windows) goes through here.
- **Between two servers** the bytes stream through the service, never kept. Where the first reaches the second, it
  hands them over itself on a lent key (11), and the copy is checked like any other. What goes straight does not pass `guard`: the first server holds a
  way into the second just then in any case.
- What cannot be carried (a socket, a device, a name that is no UTF-8, one Windows forbids, a key of his computer's) is
  left out, and a copy that is `done` says so in `error`.
- A copy never goes to a machine its server's row came to mean later, nor on for a thread on a server set to Off since.

**A folder** is one tar stream where both ends have `tar`, else file by file, 32 at a time. It is never handed on as it
came: every entry is read, judged (`guard`) and written anew. A path out of the folder ends the copy, no entry keeps the
right to run as another user, and links come last, so nothing is written through one. A part that is written to again
loses its links first, for the same reason. A server may also send a path twice, as a folder and as a link, or `A` and `a` to
a disk that takes them for one: `guard` refuses the first, and `takeFolder` knows its folders by their number on the disk
and refuses the second. A tree deeper than 1,000 folders, or with more names than 1 GB holds, ends the copy (`weigh`).
Over SFTP a name with `/` in it, `.` or `..` is dropped.
busybox's `tar` is enough (Alpine, with OpenSSH and with Dropbear): its sums are matched to the names asked for, since it
writes a line end in a name as it is, and the folders it would leave open are closed over SFTP at the end.

A Mac's own side of a file, its resource fork and Finder notes, does not come along, and nothing says so. Two files that
differ in case alone, picked together, land there as `README` and `readme 2`; with "replace" the second takes the
first's place.

**Fast.** ssh2 lets a server send 2 MB, and says it may send more only when half is used: over 40 ms that is 25 MB/s
however wide the link is, and OpenSSH's own 2 MB gives 43. `widen` gives the server more room, and `Pace` asks for twice
what the link holds, from 2 up to 32 MB. An upload is held by the server's window, 2 MB a channel, so a large one is
spread over four, which the copies to that server share and which close with the last. Copies have an SSH connection of their own (`exec({bulk})`, `sftp({bulk})`), so a keystroke does not wait
behind them; it falls alone, and the shared one is used where a server gives no second.

**His computers.** The service asks the host for a file or a folder by the `file` push, and the host judges, reads and
writes it. Done, and proved with two hosts, two real services and a real sshd in one test
(`files.server.test.ts`):

- files and whole folders, both ways, between a server and the computer that reaches it;
- the same with another computer: his Mac's files to a server the box reaches, and home's to one the Mac reaches. Home
  passes it on over the far leg (`servers.far` and `peer.servers`, `op: 'file'`), and the computer with the file judges
  the path by its own fence;
- going on after the line, the far computer or Docket itself went away.

**Left**, for the thread after this one:

- none of it has run between two real computers, or on a real Mac's or PC's disk;
- two computers that are neither of them home (a server the one reaches, a file of the other) go through home by the
  same code, untried;
- drag from Finder or Explorer and the save dialog are the screen's (8): it names `{at: 'computer', env, file}` with the
  window's own computer. A phone, or a browser with no Docket under it, has no such end;
- Windows servers were tried on Windows 11 with its own OpenSSH 9.5: sign-in, keys, terminals, files, a 300 MB copy cut
  twice each way, a web port. To one, a name Windows forbids or a path past 259 letters (247 for a folder) is refused, or
  left out of a folder and named; two names that differ in case alone end the copy before it starts. What comes from a
  Windows disk goes to a server as 0755 and 0644, since Windows names no such rights. No
  symlinks are made there, and `cp`, `find`, hashes and a change of owner are not used;
- a folder a computer had half taken goes on by names and hashes, which reads what it has once.

### 6. Servers page

`src/renderer/src/surfaces/servers/`, one chunk (`serversChunk`). It opens from Pages in One Docket, the command
palette, Go › Servers, and in Classic from the row under Computers. The look is B of the thread "Looks for the Servers
screens": his servers in one list, and what he opened from it in tabs beside it.

**What it knows.** `lib/servers.ts` keeps one `ServersState` a window: asked of home once with `servers.state {watch}`,
then moved by its pushes. A missed push or a new socket asks again, and nothing polls. `servers.call` is the one way to
call. Home is the computer saved with its owner's key, else this one (`homeOf`, the host's own rule).

**Tabs** (`tabs.ts` `page`, over the pure `layout.ts`). A tab holds terminals in columns of panes, or one server's
files, or the keys, or the record. The layout stays on this computer (`docket.servers.layout`).

- **A shell is opened by a press, in `page`, never by a part that draws:** a part drawn twice would open two.
- **A second terminal of web-1 is "web-1 (2)"** (`titleOf`): "web-1 2" read as another server's name.
- **Closing a tab or a window leaves its shells running.** `End terminal…` alone ends one, and asks first. A shell with
  no tab is under "Still running" in its server's menu.
- One press on a server goes to its open tab, else to the split he last closed it with, else to a shell he left
  running, else to a new one. After a reload a pane whose shell has ended is dropped, and nothing is opened for him.
- **Only a service that is `ready` closes a tab.** A host that has just started, or whose service is away, answers with
  lists that may be empty: they say nothing of his servers. Nor does a missing shell of a server that another computer
  reaches.
- The page takes the tab and split keys while it is on screen (`lib/serversPort.ts`, `takeCommand`). ⌘⇧T opens the tab
  he closed last while the focus is on the page.
- **Typing in all at once** is one tab's mode, with a line over its panes that says so. It ends when he presses Stop,
  leaves the tab or the page, is left with one pane, or types nothing for a minute. It is never kept. Only his keys are
  copied: a mouse report, a focus report or an answer to a program stays on its own screen (`typing.ts`).

**A window of its own** (`ServerWindows.tsx`, `lib/serverWindows.ts`, `src/main/serverWindow.ts`). The page draws it,
through a portal into an empty child window opened as `tc-server-<tab>`, so the stream is the one it had and nothing
moves on the server. It is a tab with `out` set: no strip shows it, and a reload brings it back as a tab.

- Closing it closes the tab, and the shells run on. Put back returns it to the page.
- A menu row or its key pressed over it goes to the page that draws it (`pageOf`), which runs the tab and split keys on
  that window (`takeWindowCommand`) and brings its own window forward for anything else.
- While one is open the page is not slowed behind other windows: it is the page's code that draws there.
- A browser has no such windows (`mayPopOut`).

**Adding** (`AddServers.tsx`, `entries.ts`): one a line, `user@host:port name` or an ssh command (`-p`, `-l`, `-J`,
`-o`). The service tries a saved server alone, so each is saved, tried, and its answer shown; one that failed goes with
"Don't keep it". A password he gives for a server whose key was refused puts that key on it and is not kept.
Pointing a server elsewhere is saved and tried in one press.

**Where the others mount.** `parts.ts` lists the bodies other threads build, and `Seat.tsx` seats them: `keys` and
`record` in a tab, `files` in a tab with `transfers` under it, `access`, `pairs` and `web` as sections of a server's
settings (with `keys` again, for the keys on it), `webPorts` in a dialog ("Open a port…"), `waits` over whatever is open while something waits, `importing` in a dialog opened from Add. A body gets
`ServersPartProps` and asks the page for the rest: `page.files(id)`, `page.showTerminal(id)`, `page.keys()`. While its
entry says `"stub"` the page shows no door to it: take the word out as you land. From elsewhere in the app,
`serversPort.ask({ serverId, terminalId? })` then `shell.openServers()`.

Tests: `ServersPlace.dom.test.tsx`, `ServerWindows.dom.test.tsx` and `tabs.dom.test.ts` on the fake;
`bun scripts/e2e-servers-page.ts --shots <dir>` in a browser over real SSH; `bun scripts/e2e-servers-window.ts --out <dir>`
in the built app, both layouts, with 200 servers and the windows.

### 7. Keys, access and links screens

**Built (2026-12-25)**, all in `src/renderer/src/surfaces/servers/`. The page (6) seats each body; none needs a host.

- **Keys** (`parts/Keys.tsx`, `KeyDialogs.tsx`, `installs.tsx`): every key, or with a `serverId` the keys on that server.
  New key makes or imports one and puts it on the servers he ticks, four at a time, a row and an answer for each. A
  server signs in with an installed key from then on unless he unticks it. Only servers reached from the computer that
  holds a key are offered. The private text is a field's alone and goes with the dialog.
- **Replace** says for each server whether it has the new key. Where one failed, both keys stay: the old one is renamed
  "<name> (old)", and Retry passes `with`, the id of the new key, so a second try makes no third.
- **Delete** of a last way in is refused by the service, and its words stand in the question he pressed Delete in. Take off (`takeOff.ts`) is the same for one server, from the
  key's row in the server's settings and from the server's row in the key's dialog.
- **Access** (`parts/Access.tsx`, `AccessChoice.tsx`), in a server's settings: Off, Ask, Run freely or as the group has
  it, the jobs that see it, and the threads that need not ask, each with End. A group's is a dialog (`GroupAccess`), from
  "What agents may do…" in its menu; it names the servers in it that are set on their own. What Run freely means is said beside that choice and nowhere else.
- **An act that waits** is one card, `WaitCard.tsx`: where, exactly what, Allow once, Allow for this thread, Deny. The text
  is whole; what would not show, or reads as another letter, is drawn as its name (`src/shared/servers/oddText.ts`).
  Allow for this thread is a pass on that server for every act there, until its access is set again or he ends it. An
  `owner` act has Allow and Deny alone. A `secret` has the field he types in, sent by `servers.secret.set` for what the
  wait names (`of`), and Deny. The
  card stands in five places:
  - over the thread's composer, in a scroll with the presses after the text (`ThreadWaits.tsx`, `threadChat.tsx`);
  - under its row on a master's board (`MasterRow.tsx`) and in Overview's Needs you (`overview/Need.tsx`);
  - over whatever the Servers page shows (`parts/Waits.tsx`), with the thread's name, which opens it.

  The first three mount only while the thread's row says `serverAsks` (SessionMeta, beside `agentAsks`), so a window asks
  home for his servers only then. A row says "Asks to use a server"; Clear does not put it away.
- **A changed host key** (`ChangedKey.tsx`): both fingerprints, what it may mean, the command that prints the server's own,
  and Trust the new key. `ChangedKey` stands in a terminal's place, `ChangedKeyDialog` opens
  from "Compare its new key…" in the server's menu.
- **The record** (`parts/Record.tsx`, `src/shared/servers/recordWords.ts`): each computer writes down what ran from it, so
  the screen reads home's and each `reachFrom`'s and merges them by time. One out of reach is named. Found by server,
  thread or word; the thread list holds the threads met so far. An act that was only asked for, allowed or refused reads
  "Run …", never "Ran …"; why a command failed is `why`, beside the command.
- **Setup** (`ServiceSetup.tsx`): what stands in the page's place while there is no service, one line and one act. On the
  box the act is root's, so it is the command to copy. A service that starts, is away or is old is the page's own line.
- **Links** (`parts/Pairs.tsx`), in a server's settings: "Can sign in to", and "Lets in" where another signs in to it, so
  a link stands on both. Its ⋯ copies the command, tests and removes; Remove anyway comes once an end did not answer.
- **A terminal with a key lent to it**: "New terminal with access to…" in a server's menu (`Lend.tsx`). While it is open a
  line over it names the servers (`LentTo.tsx`), beside a thread too, and a press on one copies its `ssh` command. What
  was lent is never in the kept layout, so a tab that comes back lends nothing.
- **A copy** between two servers that could not meet reads "web-1 to db-1, through Docket", with the reason on hover.

`scripts/e2e-servers-screens.ts` runs these screens in a browser on a real service and four real sshds, and checks each
act on the server itself: `--shots <dir>` for pictures.

### 8. Files screen

**Built (2026-12-25)**, in look B, and used in a real browser over real SSH, every copy checked by its hashes
(`bun scripts/e2e-servers-files.ts --shots <dir>`). `surfaces/servers/files/`; `parts/Files.tsx` and
`parts/Transfers.tsx` only seat it.

| File | What |
|---|---|
| `ends.ts` | a server or a computer behind one port (`EndFiles`): list, read, save, move, delete, and its name in a copy |
| `pane.ts` | one side: its folder, rows, order, history, what he picked. No React in it |
| `desk.ts` | a tab: its two panes, what he does in them, undo, the clipboard, what a relaunch opens |
| `openFile.ts`, `log.ts` | a file open in a pane: text he edits, a picture, a PDF, the end of a log |
| `watch.ts`, `copyWords.ts` | his copies followed to their end; how one is said |
| `PaneView.tsx`, `RowLine.tsx`, `PathBar.tsx`, `FileView.tsx`, `CopiesList.tsx`, the dialogs | what draws them |

**A tab outlives its drawing.** `deskOf(seat)` makes a desk at the tab's first draw and keeps it while the app runs, so
another tab and back loses no place, no undo and no unsaved word. The folders are kept on this computer
(`docket.servers.files.<tab>`). The desk holds its tab (`holds.ts`): `page.close` asks about unsaved text first.

**A quit asks too**, and so does closing the window (`lib/lastWord.ts`, `mayLeave`): Save, Don't save, or Cancel, which
keeps the app. With several windows every one that holds unsaved text is asked before any goes (`src/main/lastWord.ts`);
the window is brought forward, and one Cancel keeps them all.

- **Rows.** A server's folder comes in pages and is shown as it comes, merged in order, never sorted again; a reload is
  shown whole. Only rows near the view are mounted, and the list alone hears presses, keys and drags.
- **A folder a link leads to** is shown by its real path, so Up goes from there. Back goes where he came from.
- **Find** (⌘F, the folder's menu, or its icon): names in the folder and all under it, as he types, hidden ones only while
  hidden files are shown. Each row says the folder it lies in; Enter opens it, a copy or a delete works on it as on any
  row, a rename does not. A server alone: a computer's own search is Files.
- **Copies.** One end of a copy is a server, or it is refused: within one computer its host copies, and between two
  computers he is sent to Files. Moving is within one machine; cut and paste across two copies and leaves the source.
- **Undo** is for a rename, a move, a new folder while it is empty, and permissions (not "everything inside", nor an
  owner). A delete has none and its question says so.
- **A file that changed on the server** since he opened it is asked about at the save: Replace, or open theirs. One he
  has not touched is read again when he comes back to the window.
- **A log** (`LOG` in rows.ts, or text past the editor's 8 MB) opens at its last 256 KB and is asked for its new bytes
  each second (`servers.files.read {now}`) while it is on screen. It stays at the foot unless he scrolled up.
- **A copy that ends** while no list is on screen is told by a toast and the system's notice (`watch.ts`): one that
  took 10 seconds or that he left, and any that failed or asks. It polls `servers.state` every 3 seconds, and only while
  a copy he started runs and no list shows it.
- **Retry** on a copy that failed goes on from its part (`act: resume`). One he stopped has no part left and the engine
  does not take it up again, so the list starts it anew and clears the old one.
- **Drags.** Between panes, onto a folder, onto a folder in the path, and in from the desktop. A computer's rows drag
  out with the system's own drag (`drag_files_out`). A server's cannot: Electron has no promise of a file, so its menu
  has "Copy to a folder on this Mac…".
- **Measured** on the box, 20 ms from the server, with no graphics card: 10,000 rows show their first after 0.2 s and are
  all there after 0.6 s; 300 frames of scrolling, 15 rows each, took 22 ms or less in 95% and 30 ms at most, with 33 rows
  drawn; an added log line shows after 1.0 s on average, 1.2 s at most.
- **The list's box** of the folder he leaves is taken away after the next one's has come (`Region` fades it), so its ref
  clears only itself (`takeScroller`). Cleared blindly, a long folder went blank as he scrolled.
- **React Compiler** keeps the answer of a call on an object that never changes, so a part reads a pane through
  `useStore`, never by a method that looks at what moved.

**Left:** dragging a server's file out to the desktop.

Tests: `files/*.test.ts` on the fake, `files/FilesScreen.dom.test.tsx`.

### 9. Terminals in threads

**Built (2026-12-25)**, and walked with real Claude threads on two test servers in an isolated window
(`bun scripts/e2e-servers-threads.ts`; the model's turns are scripted, every call, shell and screen is the real one).

| File | Does |
|---|---|
| `src/shared/servers/used.ts` | which servers a thread used (`SessionMeta.servers`): ids, and what that very session started there |
| `src/renderer/src/lib/threadServers.ts` | first paint: the servers beside a thread, how its pane is set, `SERVER_DRAG` |
| `src/renderer/src/lib/serverBeside.ts` | its own chunk: what of a server is the thread's, where he is in it, his own open (`openServerNamed`) |
| `src/renderer/src/lib/serverSteps.ts`, `serverStepAt.ts` | a server call as a step of the transcript; the place it opens |
| `src/renderer/src/surfaces/serverLinksChunk.ts`, `ServerLinks.tsx` | the links of a step and of a subagent's servers, their own chunk |
| `src/renderer/src/lib/serverRuns.ts`, `RunsConsole.tsx` | the commands as a console: prompt, output as it comes, exit code |
| `ThreadServer.tsx` | one server's body and presses, the same in both seats |
| `canvas.ts`, `TerminalCanvas.tsx` | the seat of a job's thread: a tab of its canvas (kind `terminal`, source `{at: 'server', serverId}`) |
| `ThreadSeat.tsx`, `ThreadSeatPane.tsx` | the seat of a code thread or a chat, in Classic and One Docket |

- **The thread's row says which servers it used.** Its own host writes them as `ServersHost.agent` answers
  (`threads.used`): on the session that called and on its root. So a thread that used none costs one read of its row and
  asks nothing, and what one did can be found after a restart and after it ended. The list, a test and setup are no use.
  The row holds ids alone: session rows go to every key.
- **First paint** holds the words of a step, the seat's shell and the drop. The store of servers (`lib/servers.ts`), its
  error words, `serverBeside.ts` and the links load at the first use; `check-bundle-size.ts` `NEVER_IN_ENTRY` holds them out.
- **What stands beside a thread** is its own, its subagents' and, for a master, its batch threads' (`answersFor`). Each
  agent has its own shell. A subagent's is told from its root's by the `made` of its row, since home names both by the root.
- **It opens by itself and takes nothing**: in a job's canvas behind the tab he is on (`CanvasStore.open` `behind`), in
  a code thread at the left with the caret where it was. In a row under 680px it waits for his press, then stands in
  the thread's place until he goes back. A tab he closed stays closed, and closing ends nothing on the server.
- **The view is the newest** command or shell until he picks one, by its tab or by a step of the transcript. The record is
  home's: the newest 200 commands, 4 MB each. In the one console no output can reach an earlier command's lines
  (`onlyForward`): the codes that move up, clear or open another screen are ignored there.
- **Take over** stops the agent's typing at once (`someone-drives`, section 4), and **Hand back** tells it. A command has no
  keyboard, so it has Stop.
- **He opens one himself** by `@`, from the composer's `+`, by dropping it on the thread, or from the pane: all are
  `openServerNamed`, which writes the row by `session.server` and opens a shell of the thread's where it has none, so its
  agent can use the same one. A pick by `@` leaves the caret in the message. In a draft the first two put its name in the words. What is dragged, a row
  of the page or a tab of the pane, carries `SERVER_DRAG` (`lib/threadServers.ts`).
- **Selected words** go into the message as the server's name and a quote (`terminalQuote.ts`).
- **A step names its server and command.** The row opens the call's own record; the server's name opens the command, the
  terminal or the folder. An act that waits reads "Asked to", for it has not run. A subagent's or a batch thread's
  servers stand on the row that started it.

The Files press shows section 8's screen in the same pane. `canvas_open` neither lists nor takes the kind.

### 10. Agent tools

Built. `src/main/server/servers/`: toolShapes.ts (names, words, shapes, the guide), toolCalls.ts (what each does),
toolText.ts (a server's words made plain, marked and cut), tools.ts (`followServerTools` on Claude's `app` server,
`bridgeServerTools` and `callServerTool` for the bridge, `serversLineFor`). Rows `servers.*` in promptBudget.ts.

- **What it costs a thread:** the list 7,310 bytes, on every request of a bridge's thread and behind tool search on
  Claude; the line 202; the guide 1,336, once. A thread with no server pays nothing, but one name on Claude.
- **Waits are under 90 s** so that agy, which cuts a long call, is never cut; what is left goes on by `tell`.
- **A command over at once kept no exit code**: ssh2 says `exit` as it reads it, which for a very fast command is in the
  packet that opens the channel, before anyone listens. The engine reads what ssh2 kept (`hold`, connection.ts).
- **Tests:** tools.test.ts, over the fake and over real sshds. **Proof with real threads:** agents.live.test.ts, run by
  hand (its head says how), on machines whose logins are shut in a namespace with a home of their own
  (scripts/servers-agents/machine.sh). On 2026-12-25 real
  threads of Claude, Codex and Muse did all eight on the box, with no `ssh` of their own (Claude and Codex in seconds as
  given): used a server that was added while they were open (13, 25); found why an app was down and mended its config
  file (18, 37); added a server from nothing with a new key, the password typed by him once and in no answer (30, 63);
  stopped when he refused (21, 34); left a server that is Off alone (14, 15); linked one server to another (20, 31); ran
  a command with a lent key that left nothing behind (44, 60); opened a web app only the server reaches (12, 23).
  Muse took 23 to 180. Antigravity gets the same list and calls over the same bridge; none of its threads could be
  tried, since its Google sign-in on the box had lapsed.
- **The proof's threads get an empty home**, no key and of his sign-ins Muse's alone. One that had none of that and no
  server tools listed the real home and read his game servers through his own connector.
- Muse's driver showed any tool with a `command` as a shell row; a `server_*` call keeps its name and says its server.

### 11. Links between servers

Files: `src/main/servers/pairs/`. **Built (2026-12-25)**, and tested on real sshds, one of them hostile.
Every way here is the act `link`, judged on all the servers it names: a thread needs the right on each, and one that is
Off refuses the whole.

**A key lent for one session** (`lend.ts`, `agent.ts`, `wire.ts`). `lend` names up to 20 servers. The command or terminal
gets an SSH connection of its own, for sshd asks for the agent without saying for which session, and an agent of ours at
its end. That agent holds no key on the first server and signs only when all of this holds:

- ssh there first said which host it talks to (`session-bind@openssh.com`), and that host's own signature on it is good;
- that host key is the kept one, or one proved since on our own connection, of a server he chose;
- what is to be signed is a sign-in to that very session, as that server's login, with that server's key.

So a hostile first server cannot use it for a third, nor carry a signature elsewhere: the refusal is in the signature, not
in trust. It can use the chosen servers while the session is open, as he can. At most 30 signatures a minute. Each use is
in the record (`lend`), and refused ones at most once a minute with a count (`lend-refused`). A server that asks without
end and reads no answer is not read further.

What it cannot hold it refuses, in words: a first server whose ssh is older than 8.9 (it names no host) or whose sshd
passes no agent on, a server that signs in by password or OpenSSH, and one whose host key another server in the list also has, unless
both are lent. A session with a lent key never stands in tmux, which would outlive it. Lending from a Windows server
has not been tried. The first server's ssh may not know the second: a thread whose command failed on that is told the
identity Docket trusts, to compare.

**A lasting link** (`links.ts`, `farEnd.ts`, `script.ts`). On the first server: `~/.ssh/docket-<alias>`, made there and
never read by Docket, its `.pub`, its `.known`, and a marked block at the top of `~/.ssh/config`, closed by `Host *` so
his own options below hold as before. On the second: one line in `authorized_keys`, with `from="…"` and
`command="…"` where he asked. The line first goes in with a command that only prints where it was reached from, which is
how the first server's address is learnt; then the real line takes its place and is proved.

- **Watch.** Each link is tried every 6 hours, and at once when he accepts a new identity of the second. Two misses in a
  row make it `failed`, with why, and a line in the record; it mends itself when it works again. A first server that is
  away says nothing of the link.
- **Remove**, from either end, takes the line off the second, then the files off the first. An end that did not answer
  keeps the row, with why. `anyway` drops the row, and `pair_ends` keeps what is owed until that server next connects.
- A server that is removed, or becomes another machine, is cleaned first (`leaving`), for as long as it answers. What
  stays on one that is gone for good is named in the record (`link-left`).
- The first server cannot be Windows. A second one that is cannot be held to an address, only to a command.

**Straight copies** (`straight.ts`). For a copy between two servers the queue asks for a way: the first signs in to the
second once on a lent key, and the answer is kept 10 minutes. The first knows the second by the kept host key, never by
whoever answers. With no way, or when the two stop speaking midway, the copy goes on through the service and says why
(`routeWhy`). A file of 1 MB or less always goes through, with nothing said.

A service from before this has no `links` in its features: Docket then refuses these calls as `service-old`, for it
would open the session and lend nothing without a word.

### 12. Web apps through a server

**Built (2026-12-25)**, and used in a real browser over real SSH (`bun scripts/e2e-servers-web.ts --shots <dir>`).
One press opens a port of a server, or of a machine that server reaches, on the computer where he sits.

| File | Does |
|---|---|
| `src/shared/servers/web.ts` | the list's moves, what a port is known for, each app's own name and address here |
| `src/main/servers/web/` | the service's part: the list, what listens (ports.ts), what answers (probe.ts), a connection's far end |
| `src/main/server/servers/web.ts` (`WebDoors`) | home's host: listens on 127.0.0.1 here, or offers the port to the one computer it opens on |
| `src/renderer/src/surfaces/servers/webs.ts` | his open, the same from every door |
| `parts/Web.tsx`, `parts/WebPorts.tsx`, `parts/OpenWeb.tsx` | the section of a server's settings, the dialog of ports, a row's press |

- **The row is the truth.** `ServersState.web` says what is open and `on` which computers. Home reads it and makes it so,
  so an open app comes back after a restart of Docket. The service listens nowhere: each connection to the port here is
  a `tcp` stream over the server's one SSH connection, reached through a Mac where `reachFrom` says so.
- **On another of his computers** the port goes as a dev server's does (`contract-ports.ts`, `ForwardedPort.web`), offered
  to the computer in `on` alone. That computer's "Its dev sites open here" switch holds for these too. `at` in the answer
  says the port it got: the same number, else the next free one; one under 1024 moves up by 8000.
- **Loopback only.** Nothing outside the computer reaches a forward. Every program on that computer does, a thread's shell
  too, and also when the server is Off to agents.
- **A dropped link** ends the connections on it and closes nothing: the next one waits up to 20 s for the line. One with
  no connection for 30 minutes closes. Disconnect closes all of a server's.
- **His stay in the list** until he removes them; a thread's go as they close.
- **What listens** is read with one command (`ss`, `netstat` or `lsof`, then `ps` and `docker ps`) as the dialog opens
  and on Refresh. A program's command line is read there for its name and goes no further.
- **A database** is never asked for a page, since a stranger's bytes are an error in its log and enough of them shut its
  door. A port that shows no page has `scheme: null`, and its press copies `127.0.0.1:<port>`.
- **Where it opens.** From the Servers page, in his own browser. Beside a thread, in Docket's, where the layout has one.
  Off for that thread, it opens in his own: a thread reads what stands beside it.

**A web app is a stranger's page**, and is held to its own server:

- **Its own name.** Cookies go by name and never by port, so each server's apps load at `<server>-<hash>.localhost`
  (`webSite`), which every browser takes for this computer. The hash is of the server's id, address and login and the
  machine it points at, so a server that takes another's name finds none of its cookies.
- **Docket's browser** (`siteRefusal`, browser/session.ts): such a port answers to that name alone, and a page of that
  name asks nothing else of this computer: not another server's port, a dev server or Docket, by a request, a frame, a
  websocket, a window or a redirect. A page has no bridge, as every page there (`pagePreferences`).
- A certificate that no authority signed is taken for a name under `.localhost` alone: the connection is SSH's.
- No look runs at these ports (lookLive.ts), for a look runs with a thread's own pages.
- **His own browser** keeps the cookies apart by the name. What else a page may ask of this computer is that browser's
  own rule.
- **The box's browser** gives each page a context of its own for one address. An https app whose certificate no
  authority signed does not load there.

**Threads** open one with `server_web`, under the access of that server: `ports` and `list` look, `open` and `close` act.
It opens where the thread runs, whatever the call says, and is filed under the thread, so `browser_open` takes its port.
Off closes a thread's at once.

Tests: `src/main/servers/web/web.test.ts` (real sshds), `src/main/server/servers/web.server.test.ts` (two computers),
`browser/session.test.ts` "a server's web app", `webs.dom.test.tsx`. The small web app they use is
`scripts/lib/webAppRig.ts`.

### 13. OpenSSH fallback and import

**Built 2026-12-25.** Files: `src/main/servers/openssh/`; on the host `sshConfig.ts` and `importing.ts` in
`src/main/server/servers/`; on screen `parts/Import.tsx` and `SignInCard.tsx`.

**The second way in** (`signIn.ts`). `ssh -f -N -M` signs in and holds the connection; `mux.ts` speaks to its socket in
OpenSSH's proxy mode, which passes bare SSH packets, and puts ssh2's own `Client` on them. So the engine's
`Connection`, terminals, commands, SFTP, forwards, further connections past `MaxSessions` and the keepalive run
unchanged, and start no process: 40 status checks were counted with one `ssh` there. The master goes two seconds after
nobody holds its socket, so a killed service leaves none.

- **Chosen by itself** (`needs.ts`): ssh2 is tried first. OpenSSH follows when no algorithm matches, or when a row by
  password with none saved meets keys of his own on this computer. What worked is kept in `openssh_servers`; the row is
  not changed, and nothing is said on screen. Pointing the server elsewhere forgets it.
- **His setup is read, not taken over.** The config, agent, certificates and `ProxyCommand` are ssh's own to read.
  Docket sets the address, port, login, host key and what a held connection must not do (forwards, `RemoteCommand`,
  lending his own agent). `via` is Docket's: the connection comes through a port of this computer for one use.
- **Host keys** are the engine's: the known hosts are an empty file of this sign-in, ssh asks by our own name for the
  server, and the answer is the fingerprint only where `check()` says yes. ssh then writes the key into that file, and
  `known` takes it from there: links and lent keys go by its bytes. A machine on the way that the list does not hold is
  refused by name.
- **A lent key** (section 11) goes to one session, on a sign-in of its own with `ForwardAgent` at a socket of ours
  (`lentSocket`). ssh lends nothing where it finds no agent for itself, so the lent one stands in; it shows a sign-in no
  key. ssh's first word on that socket names its own connection and says "forwarded", which the lent agent refuses from
  anybody: we answer that one word ourselves. A sign-in that asked him asks again here.
- **A key the service holds** signs in through an agent of ours on a socket in the sign-in's own folder
  (`agentSocket.ts`); it is never written out. ssh2's own agent server loses its place at OpenSSH's first message.
- **On a Mac** Apple's `ssh` is used, which knows the Keychain. It has no library for a USB security key, so for one
  Homebrew's is taken where there is one, and the error says to install it where there is none.
- **On the box** the service is a user of its own with no ssh setup of his, so there it serves only stored keys and
  passwords. A hardware key works from the computer it is plugged into: set Connect from.

**What it asks of him** (`askpass.ts`): a touch, a PIN, a passphrase, a password, or a server's own question. It stands
in `ServerLive.asks` with its end (60 s; the sign-in's own limit rests meanwhile) and is answered by
`servers.signIn.answer`. No answer is `not-answered`, and the server is not tried again by itself. An asked connection
does not close for idleness, and none is opened beside it, since each would ask again. The card stands over the Servers
page, in a thread's server pane while he opens something there, and above the composer of a thread whose act brought it
on; that thread is marked and he gets its notice (`signInAsk`, `threadsOn`). What he types is written nowhere.

**Windows** (`each.ts`): its `ssh` cannot share a connection. Each terminal, command, SFTP session and forward is a
process that signs in for itself, and one more says the line is up. So a new terminal costs a whole sign-in (0.4 s to a
Linux server, 1.5 s to a Windows one), a terminal's size is set by `stty` over a second one, and nobody is asked for a
passphrase. A Windows server's terminal gets its first size by `mode con` and keeps it. Windows' ssh locks its log while
it runs, so its words are read as they come; its pipes are `overlapped`, without which a big download all but stops. It
passes no signal on: Stop ends a command by its process number, but on a Windows server reached this way the program may
go on, and the run says so. The host key is read from ssh's own log, whole lines
that begin with its mark alone, since a server's greeting stands in that log too. `limits.apart` runs this way on a Mac or Linux.

**Import.** The host of the computer he picks reads the config (its service may not), on his press alone; home asks
another computer by `servers.far` `sshConfig` and `sshKeys`, and an older Docket there says to update.

- `ssh -G` answers what each `Host` comes to, eight at a time, so Include, Match and patterns mean what they mean to ssh.
  A config with a fault is refused whole, in ssh's words. Values are arguments, never a shell line.
- The list says address, login, way through, and what is here already: by its name in that config, or the same login at
  the same address and port. Taking it again adds only what is new. A jump that is no `Host` joins the list as one.
- Known hosts, hashed ones too, become the server's trusted key (`servers.hostKey.accept` with `type`). A
  `@cert-authority` line does not: the first sign-in is trusted and shown, as for any server.
- **Keys stay where they are** unless he ticks the copy: the server then signs in by OpenSSH with `configHost`. Ticked,
  each plain key file the config names goes into the service of that computer, once. One with a passphrase, on a
  security key, or with a certificate stays; the dialog says what did not come.
- Lines Docket does not do are named with file, line and reason (`UNDONE`): remote command, forwards, X11, agent
  forwarding, tunnels, sent variables, host-key checks turned off, a missing Include, names it cannot take.

**Tests** never read his `~/.ssh`. OpenSSH takes the home from the system, whatever `$HOME` says, and on the box that one
holds real keys. So `sshHome()` answers only what a process may read, by the path alone:

| process | its ssh home |
| --- | --- |
| a test | `DOCKET_SSH_HOME` (`madeHome()`, `openssh.testkit.ts`), else it throws |
| an isolated instance (`TEMP_CODE_USER_DATA`) and its service | its own `$HOME`; none where that is the real one |
| the service a host with no window starts, and the box's own unit | none |
| his app | the system's |

The real home, its `.ssh`, anything under it and a link to it are refused by any name. A made-up config is written out
whole for `-F`; an Include, a key or a command in it that names the real home throws, and the known hosts of a jump's own
`ssh` are the made-up ones. `DOCKET_SSH_AGENT` and `DOCKET_SSH_PROGRAM` name a proof's own.

`openssh.test.ts`, `importing.test.ts` and `host.test.ts` run on throwaway sshds with a test certificate authority. The
three on a security key need `DOCKET_SK_DUMMY`, a built OpenSSH source folder (`./configure --without-openssl
--without-zlib`, then `make ssh ssh-keygen ssh-sk-helper regress/misc/sk-dummy/sk-dummy.so`); its `sk_sign` answers
`SSH_SK_ERR_PIN_REQUIRED` without the PIN 1234, a line added for the PIN's test. `bun scripts/e2e-servers-openssh.ts` is
the import, a terminal on each server and the card, in the built app.

**Proved 2026-12-25** on Linux with OpenSSH 9.6 and on a Mac with its own, 10.6: everything over one shared `ssh`, the way of
a process a channel, a certificate, algorithms ssh2 lacks, a jump, a changed host key, more sessions than one connection
has, a passphrase, and on OpenSSH's software security key the touch, its limit, his no and the PIN. On Linux alone: a
lent key and a lasting link, and the walk in the built app.

**Only a Mac can show:** a real USB key with Homebrew's `ssh`, a key in the Secure Enclave, the Keychain's saved
passphrases, macOS's own ssh-agent, and an import between a real Mac and the box (two services in one process stand for
them). **Windows' own `ssh`** was tried on Windows 11: sign-in, commands, terminals, files both ways, an import from a
made-up config, and a server that names the known key in its greeting and shows another, refused. Not tried there: a
security key, a certificate, a passphrase. A smart card was never tried.

**Not built:** installing a key proves it by ssh2 alone (`keys/prove.ts`), so on a
server ssh2 cannot speak to it fails and is undone.

### 14. The phone

Files: `ios/`, the rows it needs in `scripts/gen-swift-contract.ts` `SUBSET`, and `bun run gen:swift`.
The phone asks the box: `serversHome` is the box among its hosts, else the
first one paired, over that host's own socket, never a relay.

**Built (2026-12-25)**, for the iPhone and the iPad. `scripts/ios-servers-proof.sh` walks it by XCUITest in a simulator,
on throwaway servers and a host of its own (`scripts/ios-servers-host.ts`; an agent's part is played by its control panel). `TC_SERVERS_PART` picks
parts; the iPad's own part is `pad`.

| File (`ios/TempCodeClient/…/Servers`, `ios/TempCode/Sources/Servers`) | Does |
|---|---|
| `ServersStore.swift` | the page's state: `servers.state` watched while a screen shows it, each push merged by its `rev`, asked again after a gap |
| `ServerList.swift`, `ServerSaid.swift` | the desktop page's order and words; `ServerWork`: whose terminals stand beside a thread |
| `TerminalStream.swift`, `ServerStreamFrame.swift` | `lib/serverStream.ts` in Swift: the socket, joins, acks, who drives |
| `TerminalGlass.swift`, `TerminalPage.swift` | the screen (SwiftTerm 1.18.0, MIT), its key row, Take Over and Hand Back |
| `ServersScreen.swift`, `ServerPage.swift` | the list from Home's Servers row; a server's page |
| `ThreadTerminals.swift` | a thread's open shells, over its composer |
| `ServerFiles.swift`, `ServerFilesScreen.swift` | folders, a file, uploads, and the copies on the server's page |

- **What sets a server up stays on the desktop**: adding one, its keys, links and access. The page shows them and says so.
  Its links are named both ways, and a terminal with a key lent to it names in its menu the servers it can sign in to.
  What stops him is answered here: a password or passphrase it asks for, a sign-in that waits, and a changed host key.
  A server's web apps open on a computer, and the import from an ssh config is there too.
- **A sign-in that waits for him** (section 13) stands over whatever Servers screen he has open, and over the composer of
  a thread whose act brought it on (`ServerSignIn.swift`, `ServerSignInCard.swift`), in the desktop card's words with its
  seconds left. A PIN, passphrase, password or code is typed there. **A touch cannot be given on the phone**: the card names
  the computer the key is plugged into, and offers Cancel alone, as it does for a kind this app does not know. Its notice opens
  the thread and has no Allow.
- **The size is the driver's.** A phone that watches draws the driver's whole screen smaller, down to 5 pt, then pans, and
  sends no size. Driving, it fits the shell to its own room once the room stands still for 140 ms, so a turn or a
  keyboard is one resize. His own shell takes his keys at once; an agent's is watched until Take Over.
- **No key is lost or out of order.** A socket sends its first screen before it says who drives, so his keys and size wait
  in order for that word, on a first open, after a drop and after a sleep (`toldDriver`).
- **The keys a phone lacks** (Esc, Tab, Ctrl, the arrows) stand over the software keyboard, and stay with it away unless a
  keyboard is attached. An attached one's Return and arrows are the terminal's before the app's lists'
  (`TerminalSheet.keyCommands`).
- **The caret stands still.** SwiftTerm's blink is an endless animation that starts itself again at once where it cannot run.
- **A server prints to the screen and nothing else**: the sheet answers no query, sets no title, reads or writes no
  clipboard and changes no colour, and a link opens on his press, its whole address shown first. A paste has its control
  characters taken out.
- **A phone put away lets go.** After 20 s in the background its sockets close, so the shell is free for his Mac. The last
  four terminals keep their screens: he comes back to what he left, and it catches up. After a launch from nothing the app
  opens on the same screen, which waits for home's first answer: no address, name or output of a server is kept on the phone's disk.
- **Files** are read and written whole: text up to 8 MB in an editor with no smart quotes, saved over the version he
  opened (`changed-since` asks: Replace, Open Theirs), with its line ends kept. A log, or longer text, shows its last 128 KB
  and follows. Everything else up to 64 MB opens in the system's own preview, with Share. An upload is one
  `servers.files.write` of at most 8 MB under a name nothing there has. Bigger ones, and starting a copy, stay on the desktop.
- **Left:** a batch thread of a master, or a subagent, that runs on another computer than its root is not among the root's shells.
- **The card** (`Sources/Servers/ServerWaitCard.swift`) stands above the composer of the thread that asked, with the
  desktop card's words: Allow, "Allow for this thread" where the wait offers it, Deny. An act only he may allow
  (`owner`) offers no wider yes. A password or passphrase a thread asked for (`secret`) is typed on the card, sent by
  `servers.secret.set`, and kept nowhere on the phone.
- **From the notice.** The notice carries the wait's id (`tc.serverAsk`, category `tc.server-ask`: Deny alone) only when
  its line holds the exact words whole, with no hidden character (`askOf` in `servers/asks.ts`); else it opens the thread.
  **Never put Allow on it**: a phone that hides its previews would offer it for words he has not seen, and an act on three
  servers names one and a count. An act is allowed on its card alone; a tap on the notice opens it.
  A `secret` never carries it. The hub passes the field on from the build that knows it; an older hub drops it, and the
  notice opens the thread.
- **Not proved yet.** The notice is untried on a real phone: the simulator took the push and showed nothing. Return, ↑ and
  ↓ of a keyboard attached to an iPad are not proved: letters and Ctrl-C reached the shell in the simulator, those did not,
  and the last mend (`keyCommands` in `TerminalGlass.swift`, `DeskListKeys`) was never run. The screen keyboard's Return works.

### 15 to 17. Proofs

- **15, speed**: `scripts/e2e-servers-speed.ts` measures the rows of "Speed budgets" on test servers and the delay proxy,
  beside `ssh`, `scp` and `sftp` on the same links and, with `--old <checkout>`, beside another tree by turns.
  `bun run perf --family servers` holds the budgets that load cannot fail (`scripts/perf/servers.ts`).
- **16, safety**: attacked by hand on 2026-12-25; each attack that worked is a test beside the code. Below.
- **17, the whole walk**: below.

#### 17. The whole walk

`bun scripts/e2e-servers.ts --shots <dir>`, after `TEMP_CODE_PROFILE=1 electron-vite build`; `--only files,links` for a
part, `--every` for the parts' own walks after it. Three copies of the built app, a box with no window and two computers
linked to it, on seven throwaway sshds; everything by presses, keys and drags, and checked on the servers' own files.

**Walked on 2026-12-25**, on the built app under Linux, every part to its end:

- Five servers from pasted lines, grouped and named; one key made, put on all five and replaced.
- Tabs, a split, a window of its own, one line typed in two panes. **After both ends of Docket had quit and come back every
  shell was the same one, with its variables.** A dropped line is said under the shell, and Open again opens a new one.
- Folders dragged and copied each way and between two servers, the line cut in the middle; a server with no tar; a file
  dropped from the desktop; Find; a file edited and saved where it lies; a quit with unsaved words, which asks.
- Two servers linked and the link used; one reached through another; a web page of one opened on his computer.
- A second computer at the same shell, each typing; an update of Servers that waits, then runs on his press.
- By the parts' own walks: a thread on Ask, watched, allowed, refused, taken over and handed back; the same under Away; a
  thread that adds a server, makes its key and links it; ten terminals that print while he types in another, each with
  every line in its order at the end.

The walk found what no part's own proof could, since those draw a part without the app around it: **the app hears a key
before the page does** (`lib/appCommands.ts`). ⌘S never reached a server's file, nor ⌘[, ⌘] and ⇧⌘N its folder. A place
that wants such a key names it in `data-own-keys`; an editor that saves registers with `lib/editorFlush.ts`.

#### 15. Before and after

Measured on 2026-12-25 on the box: median / 95th centile, the box's load average last. "Before" is the tree as it stood
before this work, run in turns with "now" on the same servers, so the load was the same for both. OpenSSH is `ssh`,
`scp`, `sftp` or `tar | ssh` on the same line. "0 ms" is loopback.

| | Before | Now | OpenSSH | Load |
|---|---|---|---|---|
| a key to its echo, through service and host, 0 ms | 1.4 / 3.1 ms | 1.4 / 2.2 ms | 8.2 / 20.6 ms | 24–50 |
| the same, over the line's own 40 ms | 2.5 / 7.1 ms | 2.3 / 5.3 ms | | 24–50 |
| the same, over the line's own 150 ms | 2.6 / 6.9 ms | 3.4 / 8.7 ms | | 24–50 |
| the same, ten others flood from the same server | 3.1 / 10.9 ms | 3.6 / 11.3 ms | | 24–50 |
| the same, a large copy from the same server, 40 ms | 3.2 / 12.4 ms | 1.7 / 13.3 ms | | 17–19 |
| a key to the screen in Chrome, 0 ms | 27 / 35 ms | 4.0 / 17 ms | | 24–50 |
| the same, over the line's own 40 ms | 16 / 35 ms | 4.9 / 19 ms | | 24–50 |
| the same, over the line's own 150 ms | 13 / 22 ms | 4.8 / 10 ms | | 24–50 |
| the same, ten others print without end, out of sight | 27 / 35 ms | 6.7 / 24 ms | | 24–50 |
| the same, ten others print without end, in view | 32 / 260 ms | 27 / 36 ms | | 32–41 |
| first terminal of a server, to its prompt, 0 ms | 67 / 75 ms | 68 / 75 ms | 179 / 192 ms | 19–22 |
| the same, 40 ms | 352 / 399 ms | 314 / 348 ms | 424 / 463 ms | 19–23 |
| the same, 150 ms | 1,231 / 1,257 ms | 1,078 / 1,094 ms | 1,308 / 1,340 ms | 17–23 |
| a second terminal, 0 ms | 6.8 / 11 ms | 6.9 / 12 ms | 6.5 / 7.4 ms | 19–22 |
| the same, 40 ms | 129 / 135 ms | 90 / 103 ms | 89 / 102 ms | 19–23 |
| the same, 150 ms | 460 / 482 ms | 309 / 312 ms | 309 / 321 ms | 17–22 |
| back to a terminal of 5,000 lines, 0 ms | 45 / 88 ms | 52 / 107 ms | | 19–21 |
| the same, a line of 24 ms and 10 Mbit | 371 / 420 ms | 382 / 407 ms | | 19–20 |
| a command on an open connection, 0 ms | 5.1 / 14 ms | 5.5 / 14 ms | 6.1 / 12 ms | 21–24 |
| the same, 40 ms | 88 / 97 ms | 87 / 101 ms | 89 / 96 ms | 20–24 |
| the same, 150 ms | 309 / 319 ms | 308 / 343 ms | 309 / 312 ms | 20–26 |
| a command on a server not yet connected, 40 ms | 306 / 322 ms | 306 / 362 ms | 419 / 444 ms | 21–24 |
| one command on 50 servers, none connected, 0 ms | 608 ms | 368 ms | 395 ms | 27–29 |
| the same, 40 ms | 615 ms | 516 ms | 609 ms | 26–29 |
| the same, 150 ms | 1,265 ms | 1,243 ms | 1,492 ms | 27–42 |
| what Docket is told of it, 0 ms | 401 pushes, 3,820 kB | 12 pushes, 302 kB | | 27–29 |
| the same, all 50 connected, five at once, 0 ms | 277 / 373 ms | 94 / 142 ms | | 27–29 |
| 10,000 files, first rows, 40 ms | 168 / 334 ms | 126 / 337 ms | | 17–24 |
| 10,000 files, whole, 40 ms | 749 / 916 ms | 709 / 923 ms | 4,996 / 5,045 ms | 17–24 |
| 10,000 files, whole, 0 ms | 40 / 60 ms | 46 / 89 ms | 278 / 308 ms | 17–24 |
| 200 saved servers, nothing open: the service | 94 MB | 95 MB | | 21–30 |
| 50 of them connected, ten terminals: the service | 141 MB | 121 MB | | 21–30 |
| the same: Docket's end of it alone | 129 MB | 115 MB | | 21–30 |
| a terminal at rest with a full history: what the service holds for it | 8.9 MB | 1.9 MB | | 24–50 |
| thirty of them, filled at once: what the computer sees the service take | 393 MB | 368 MB | | 24–50 |
| at rest a minute, 50 connected: rows written | 0 | 0 | | 22–25 |
| at rest a minute, 50 connected: pushes | 27 pushes, 142 kB | 2 pushes, 11 kB | | 22–25 |
| at rest, 50 connected: processor of the service | 0.2 % | 0.2 % | | 22–25 |
| ten that print steadily: processor of the service | 9.5 % | 9.6 % | | 19–23 |

Copies, median and range: 13 rounds of each at 40 ms, two at the other distances. A round now and then runs at a third
of the speed, in the old code and the new, so only the rows at 40 ms bear a comparison.

| | Before | Now | OpenSSH | Load |
|---|---|---|---|---|
| 200 MB from a server, 0 ms | 64 and 279 MB/s | 163 and 320 MB/s | 413 and 502 MB/s | 19–20 |
| the same, 40 ms | 112 (46–123) MB/s | 128 (42–156) MB/s | 41 (32–42) MB/s | 17–39 |
| the same, 150 ms | 43 and 43 MB/s | 33 and 51 MB/s | 11 MB/s | 11–24 |
| 200 MB to a server, 0 ms | 67 and 241 MB/s | 52 and 236 MB/s | 410 and 441 MB/s | 19–20 |
| the same, 40 ms | 63 (32–66) MB/s | 65 (36–67) MB/s | 41 (24–42) MB/s | 17–40 |
| the same, 150 ms | 19 and 19 MB/s | 15 and 19 MB/s | 11 MB/s | 10–22 |
| 200 MB from the server 40 ms away to a near one | 87 (75–90) MB/s | 86 (63–92) MB/s | | 17–38 |
| 200 MB from the near one to it | 35 (33–36) MB/s | 35 (30–36) MB/s | | 17–39 |
| 2,000 small files from a server, 40 ms | 644 (454–1,725) ms | 571 (336–1,302) ms | 503 (480–967) ms | 17–40 |
| the same, 150 ms | 1,228 and 1,233 ms | 1,074 and 1,188 ms | 1,341 and 1,392 ms | 10–24 |
| 2,000 small files to a server, 40 ms | 745 (621–1,123) ms | 620 (514–847) ms | 535 (508–678) ms | 17–40 |
| the same, 150 ms | 1,902 and 1,975 ms | 1,603 and 1,700 ms | 1,494 and 1,514 ms | 10–24 |

The built app itself (`scripts/e2e-servers-app.ts`; one instance that never had a server, one with 200 saved, 50 of them
connected and ten terminals open; memory with the process's share of what it has in common with others):

| | No server ever | With Servers in use | Load |
|---|---|---|---|
| launch to first paint, 4 starts each | 902 ms, 789 to 913 | 839 ms, 677 to 967 | 29 |
| the page's own first paint | 352 ms, 280 to 448 | 368 ms, 264 to 460 | 29 |
| Docket's main process, at rest | 244 MB, 2.3 % of a core | 234 MB, 3.1 % | 27–28 |
| the window, at rest | 137 MB, 1.7 % | 133 MB, 1.3 %; 172 MB, 2.6 % with a terminal in front | 21–28 |
| the service, at rest | none | 48 MB, 0.3 % | 28 |
| ten programs print steadily | | service 193 MB, 8.3 %; main process 253 MB, 1.3 %; window 202 MB, 1.6 % | 21 |
| six threads stream after that | | service 210 MB, 0.1 %; main process 267 MB, 5.3 %; window 249 MB, 6.3 % | 25 |
| a key to the screen, alone | | 4.7 / 18.5 ms | 22 |
| a key to the screen, ten others print steadily | | 6.4 / 22.8 ms | 21 |
| a key to the screen, six threads stream | | 27.7 / 35.8 ms | 23 |

The first bundle is 2,091 kB of the 2,112 it may be; Servers loads at first use.

**Still slower than it should be, and why.** None of these is begun:

- **Memory the service does not give back.** Packing frees a terminal's cells, but Node collects nothing while the
  service rests, and a collection made by hand gave the computer little: the room is used again by the next terminals,
  not returned. Ten that printed held it near 200 MB after they had stopped. Look at how the freed cells are laid out in
  the process, and at a collection when it comes to rest.
- **A key while threads stream** waits for a frame, 28 ms at the median: text that streams in asks for frames without end,
  and Chrome holds the echo behind each (section 4, "Speed"). The same goes for ten that print in view.
- **A large file on a near server** goes at a third to a half of `scp`'s speed. The first 0.4 s of an upload pass before
  any progress shows, and some runs stand 1 to 2 s more, in the old code and the new. The disk is the likely cause of
  the second; neither was traced.
- **2,000 small files to a server** take 80 to 150 ms more than `tar | ssh`, which neither checks them nor puts them in
  place whole.
- **Back to a terminal of 5,000 lines** sends the whole screen and history, 368 kB, so 0.4 s on a line of 10 Mbit.
- **Docket's own terminal** (`TerminalView.tsx`) still has xterm's endless blink, and with it the late echo.

**Not measured:** one large file and a folder while the disk is idle; how much slower the others scroll in the second after a key;
a window on his Mac over the real line between his computers; Windows.

#### 16. What was attacked

Each was tried on throwaway sshds, a made-up home and isolated services. What worked was closed, and its test stands:

| As | Closed | Tests |
|---|---|---|
| an agent | pointing his server elsewhere, or adding it again, to have a changed identity trusted; an Off machine under another spelling or name; a hop through a server on Ask; an answer "replace" to a copy he had allowed; a start folder changed under a card; names that mislead; ending others' work; taking every terminal | `rules.test.ts` and `engine.test.ts` "ways round", `terminals.test.ts` |
| a hostile server | a greeting that passed for the host key on Windows; a folder whose link took a folder's place, so that rights and files changed outside it; SFTP names that are paths; one long line that held Docket still; endless names, folders, agent requests | `openssh.test.ts`, `folders.test.ts`, `tar.test.ts`, `sftp.test.ts`, `tools.test.ts`, `lend.test.ts` |
| the network | nothing new. A line cut at each step of installing and replacing a key leaves a way in, and a second try mends it | `cuts.test.ts`, `keys.test.ts` |
| a program on the socket | endless first lines and sockets; a copy that failed let any path be taken away | `client.test.ts`, `copyOf.test.ts` |
| a phone or a computer with limited rights | nothing: a key without `approve` reaches no call | `servers.server.test.ts` |

**What stays open**, the worst first. "Trust" and "Plain `ssh`" above hold the two largest rules that are not walls.

| Open | How likely | How bad |
|---|---|---|
| **The box's backup opens on his Mac.** The backup holds the keys and what unseals them, and the password of the backup and of its store are in the Mac's login Keychain, where `scripts/mac/backup.sh` reads them with nobody there. So a thread's shell on that Mac can too. Read in the scripts, not tried. The way to close it: a password for the box's backup that no computer of his keeps open | Low: a thread must set out to do it | Every key and saved password on the box, with no trace in the record |
| **First contact is trusted.** Someone on the line at a server's first sign-in is taken for it. Compare the fingerprint the page shows, or import known hosts | Low | A password typed then is theirs, and so is what is done there. A key is not: it never leaves |
| **A web app's port here** opens to any program on that computer | Medium: a thread that looks for ports finds it | What that app lets a stranger do. Close it when done; an app with no sign-in of its own is the risk |
| **A file can change between his yes and the act**, so a copy or read he allowed takes what stands there by then | Low | One file of a place he allowed |
| **An Off server that was never connected** has no known host key, so another name for it is not found out | Low | An agent works there on Ask, with a login he gave |
| **A rename misleads him** though no two names are the same, `web-1` and `web-l1` | Low | One yes for the wrong server. The card also says what runs |
| **An endless file or archive** fills the disk of the computer that takes it | Low: a server he chose must turn on him | That computer stands still until the part is deleted |
| **A hostile ssh config runs commands** (`Match exec`, `ProxyCommand`) as it is imported or used, as in `ssh` itself | Low: who can write `~/.ssh/config` runs as him | All he can do |
| **An OpenSSH before 8.6 does not mark a server's question**, so it may pass for the ask of a passphrase | Low: such a system is from before 2021 | The passphrase, useless without the key file |
| **His own computers are trusted.** One that was broken into can wake a thread at home with words of its choosing | Low | What that thread may do |

## What changed from the first design, and why

1. **`@xterm/addon-serialize` joins the dependencies.** The headless terminal cannot write its screen out; this does.
2. **On a Mac or a PC the service is Docket's own program with a flag.** The shipped app's fuses refuse to run it as
   plain Node.
3. **A full update of a PC ends its sessions,** since Windows cannot replace a running program. A Mac's ends them too,
   so that the new release starts with its own service.
4. **The service, not Docket's database, keeps the list, access, waits and the record.** On the box a thread can write
   Docket's database, so access kept there would be a word a thread could change.
5. **A key stays where it was made.** Carrying it from the box to a Mac would undo its protection.
6. **One control connection at a time**, so another program cannot drive the service beside Docket unseen.
7. **Reading a file's words waits on Ask.** Names and sizes do not. The words may be a secret.
8. **Pointing a server elsewhere drops its password, host key and Run freely.**
9. **ssh2 is bundled into the service, not shipped in `node_modules`**, so the box runs one file root can own.
