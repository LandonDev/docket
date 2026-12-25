# Servers: his external machines over SSH and SFTP

He adds machines by address, names and groups them, makes and installs keys, opens terminals, moves files, and lets
threads work on them while he watches. The name is **Servers**: "Computers" are the machines that run Docket.

**Built (2026-12-24):** the shape alone. The contract (`src/shared/contract-servers.ts`), the rules, the bytes and the
private protocol (`src/shared/servers/`), the socket both ends speak over (`src/main/servers/door.ts`,
`src/main/server/servers/client.ts`), a fake service, a test SSH server, and mounted stubs at every shared file.
The keys (section 2) are built too: kept, made, installed, replaced, on test servers alone, since no service runs yet.
**Not built:** everything a person can see or use. `servers.state` answers `absent`, every other call is refused with
"Servers is not set up on this computer.", threads are listed no tool, and no page is reachable.

A thread that builds a part reads this file, then its own section under "Who owns what", and edits only the files named
there. When a part is built, its section says so in the past tense, with what was measured.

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
- `StreamOpenAnswer.on` names the computer that serves a stream. A window on that same computer opens it at its own
  host, over no link. Any other window takes it through home, which the far host dials as live video's publish leg does
  ([live-video.md](live-video.md) "From his other devices").

## The process

**One file, no Electron, no `node_modules`.** ssh2 and xterm's headless terminal are bundled in (they are
`devDependencies`; `scripts/shippedDeps.test.ts` names them). `src/main/servers/parts.test.ts` fails on an import of
Electron or of Docket's server. The file is read whole at the start and imports nothing lazily: an update may replace
the folder it came from while it runs.

ssh2's optional native parts are off. Bun runs the install scripts of a list of its own, which names `ssh2` and
`cpu-features`, unless `package.json` has `trustedDependencies`; ours names the four packages whose scripts ran before
and leaves those two out. So no install compiles anything, every computer runs the same code, and ssh2 uses Node's own
crypto. `scripts/shippedDeps.test.ts` holds it.

| | The box | A Mac or a PC |
|---|---|---|
| Runs as | its own Linux user, `docket-servers`, in its own systemd unit | the signed-in user, a background process of its own |
| Started by | systemd; installed once by root (a new stage, `scripts/box/86-docket-servers.sh`) | Docket, the first time it is needed; a second start finds the first |
| Program | `/usr/bin/node` on a file root owns, under `/usr/local/lib/docket-servers/` | Docket's own program with the flag `--docket-servers`: the packaged app refuses to run as plain Node (`electronFuses.runAsNode: false`), and only Docket's own signature opens its Keychain item quietly |
| Its folder | `/var/lib/docket-servers`, 0700 | `<userData>/servers/`, 0700 |
| Its socket | `/run/docket-servers/service.sock`, 0660, group `agents` | `<userData>/servers/service.sock`, 0600 (the temp folder when that path passes 100 bytes); a named pipe on Windows |
| Keys sealed by | a key file in that folder: no other user but root reads it | the same file, itself sealed by the Keychain, or DPAPI, through `safeStorage` |

**How it is told where it lives.** Two variables, on every computer: `DOCKET_SERVERS_DIR` (its folder) and
`DOCKET_SERVERS_SOCKET` (what it listens on). The box's unit sets them; Docket sets them when it starts
`<its own program> --docket-servers`. boot.ts then opens no window, takes no lock, moves no data, waits for Electron's
ready and requires `out/main/serversServiceProcess.js`, which starts at once (names: service.ts).

An isolated copy (`TEMP_CODE_USER_DATA`) has a service of its own in its own folder, and never opens the installed one's
socket.

**On the box until root installs the unit** the feature says it is not set up and stores no key. There is no fallback
that keeps a key as `agents`. No thread installs it: `sudo` is his.

**The unit** has `NoNewPrivileges`, `ProtectSystem=strict`, `ProtectHome=yes`, `PrivateTmp`, `LimitCORE=0`,
`UMask=0077`, `Group=agents` (for the socket alone; its folder is 0700), `Restart=always`, and is not in
`agents.slice`, so a busy night of threads slows no keystroke.

**The code on the box.** Builds live in folders user `agents` may write, so the unit never runs from one. Root copies
the one file into root's folder from the release asset, by its digest, never from a live build tree.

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
  service first. A code-only update does not. On a Mac, prove that ShipIt does not wait on the service (it waits for
  the bundle's running programs to end); if it does, the update must stop the service there too.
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
   server, set access to Run freely, delete a key. It still cannot read a key: no call answers one.
2. **Pose as him to Docket**, by writing Docket's database or reading a saved key of his from disk, as
   [remote-access.md](remote-access.md) and `hisPress.ts` already say.
3. **Change Docket's own code** in its build folder, so the next start does either.
4. **Read what passes through Docket**: a terminal's bytes, a file on its way, a password at the moment he types it.
   Docket is the pipe. The service sees it sealed only at rest.

So on the box a thread that sets out to break the rules can use a server. It cannot carry the key away, and the record
(kept by the service, in a folder `agents` cannot write) shows what was done. The way to close 1 is a press signed by a
key only his own devices hold, checked by the service; `ServerActor.via` is where it would travel. It is not built and
no thread below builds it.

**A shell cannot be read-only.** Every command can change something, and Docket does not try to tell which ones will.
To limit what agents can do on a server, give them a login there that is limited. Every screen that sets access says
so once, where the access is set.

**What a server says is not trusted.** Its banner, file names, output and errors are shown as text, cut short in
messages (`plainDetail`), and handed to a model as material.

## Access

`accessOf`: a server's own word, else its group's, else **Ask**. A new server starts with none, so on Ask.

| An agent's act | Off | Ask | Run freely |
|---|---|---|---|
| see names, sizes, state; open a terminal; read the screen of its own | no | yes | yes |
| run a command, type into a terminal, read a file's words, write, copy, install a key, link, open a web app | no | waits | yes |
| his own acts (`SERVERS_HIS_PRESS`) | no | no | no |

- **Ask holds under Away.** Away's allow never reaches `servers.waits.decide`; the act waits until he decides.
- A wait shows what would run whole (`exactly`), never shortened. It is judged again when he allows it, so a server he
  set to Off since runs nothing.
- An act on several servers takes the strictest answer. A server reached through another (`via`) is refused when that
  other is Off.
- An agent reads and types only in terminals and commands of its own root thread. The host sends the root's id, so a
  subagent shares its root's.
- **Setup is open to agents**: add, name, group and test servers; make, rename, install and replace keys; link servers;
  lower access. Not open: a change that raises access, which includes moving a server into a freer group
  (`setupRefusal`).
- **Pointing a server elsewhere** (host, port, login, `reachFrom`, `via`) drops its saved password, its host key and Run
  freely, whoever does it (`afterMove`). Otherwise an agent could send his password to a machine of its choosing.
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
| `servers.save`, `.remove`, `.group.save`, `.group.remove`, `.access.set`, `.test`, `.disconnect`, `.hostKey.accept` | the list |
| `servers.keys.make`, `.import`, `.rename`, `.install`, `.replace`, `.remove`, `servers.secret.set` | keys and typed secrets |
| `servers.pairs.add`, `.remove` | one server signing in to another |
| `servers.terminal.open`, `.attach`, `.drive`, `.rename`, `.text`, `.type`, `.close` | terminals |
| `servers.run`, `.run.output`, `.run.stop`, `servers.waits.decide` | commands, and his answer to one that waits |
| `servers.files.list`, `.read`, `.write`, `.change`, `servers.transfers.start`, `.act` | files |
| `servers.web.open`, `.close` | a web app on a server |
| `servers.import.read`, `.take`, `servers.record` | hosts of an ssh config; who did what |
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
- **`settled` is never lost to a restart**: the door keeps the newest 200 said while no Docket was connected, and sends
  them after the next welcome.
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
  (`TERMINAL_BEHIND_BYTES`) is sent a new screen in place of the backlog. The SSH channel itself is paused only while
  the headless terminal has more than a frame's worth to take in.
- **One drives.** `drive` in `attach` gives the keyboard when nobody holds it. `servers.terminal.drive {take: true}` is
  his Take over, from an agent or from his own other window; `take: false` hands back to the thread that opened it.
  Input and resize from anyone else are dropped. The terminal has the driver's size; a watcher letterboxes.
- **Files and web connections** use `data`, `ack` and `end` both ways, at most 4 MiB unacknowledged.

## The engine

- **The TCP socket is ours**, made with `setNoDelay(true)` and handed to ssh2 as `sock`. ssh2's own leaves Nagle on:
  measured on loopback, that adds 42 ms to each keystroke (0.2 ms after) and takes a command from 8 ms to 86 ms.
  `scripts/lib/testSshd.test.ts` signs in this way.
- **No local process a command.** The one exception is a server on the OpenSSH fallback.
- Keepalive every 15 s, dead after three. A drop ends the server's terminals and commands with `dropped`; the next use
  connects again. A connection nothing has used for 10 minutes closes.
- **Host keys**: the first is trusted and shown; another stops everything with `host-key-changed` until he accepts that
  exact fingerprint.
- `via` opens a `dial` on the hop's connection and signs in over it.
- **System OpenSSH** (`auth: {by: 'openssh'}`) is for what ssh2 lacks: hardware keys and certificates. One shared
  master connection a server. It answers the same `ServerConnection`, so no other part knows.

**Files.** A folder moves as one `tar` stream when both ends have `tar` (`facts.tar`), else file by file, 32 at a time.
Measured at a 40 ms round trip, 500 small files: 0.16 s as one stream, 2.9 s one by one. Between two servers: direct
when a pair exists and they reach each other, else streamed through the service, never stored on the way. A transfer
keeps its place in the service's database, resumes a file by offset after a check of its size and time, and needs no
window. One with an end on a computer that runs Docket needs that Docket, and pauses while it restarts.

## The tables

In the service's own SQLite file, `servers.db`, in its folder. A part makes only tables named for it.

| Table | Holds | Part |
|---|---|---|
| `servers`, `groups`, `host_keys` | the rows of the contract | engine |
| `waits` | a wait with its whole call, so an allow after a restart still runs it | engine |
| `runs`, `run_output` | commands and the last 4 MiB of each one's output | engine |
| `record` | who, what, where, how it ended; added to, never edited; 100,000 rows | engine |
| `keys`, `key_installs`, `secrets` | public halves; where each is installed, and whether Docket wrote the line; sealed bytes by ref | keys |
| `terminals` | what was open, for tmux and for the list after a restart | terminals |
| `transfers`, `transfer_files` | each transfer and how far each file is | files |
| `pairs` | links between servers | pairs |
| `web` | web apps left open | web |

The box's backup covers `/srv/agents`, `/srv/prod` and `/etc`, so `/var/lib/docket-servers` must be added to it when the
stage is written. Without that, the box's loss loses every key
("If the box is lost", under section 2).

## The tools

On Claude's `app` server and through the bridge, deferred behind tool search, listed only where Servers is set up and
the thread may use one. A tool names a server by its name or id. No tool takes or answers a secret.

| Tool | Does |
|---|---|
| `server_list` | servers by group, with state and what this thread may do; `query` narrows |
| `server_run` | a command on one server or several; waits up to a limit, then answers an id |
| `server_run_read` | more of a command's output, or stops it |
| `server_terminal` | open, read as text, type into, close a terminal he can watch and take over |
| `server_files` | list, read, write, make, move, delete, set modes |
| `server_transfer` | copy between servers or to and from this computer; how far it is |
| `server_setup` | add, change, group, test a server; lower access |
| `server_key` | make, install, replace, list keys |
| `server_link` | let one server sign in to another |
| `server_web` | open a web app on a server in the thread's browser |

Every answer that carries a server's words starts `from <server>, untrusted:`. An act that waits answers at once:
"Waiting for him (`<id>`). You will hear when he decides.", and the thread is woken with one line.

## Speed budgets

Added by Docket over what the network takes, at the 95th centile, on the box at its usual load. The proof threads hold
them. Distances come from `delayProxy`.

| | Budget | Measured before the build (loopback, busy box) |
|---|---|---|
| keystroke to its echo, server to a window on home | 5 ms | 0.2 ms in ssh2 alone |
| a command on a warm connection, to its first byte | 20 ms and two round trips | 7–9 ms; 94–98 ms at 40 ms |
| first connection to a prompt, at 40 ms | 1 s | |
| second terminal, at 40 ms | 150 ms | |
| an open terminal, from press to its screen | 100 ms | |
| list 500 files, at 40 ms | 500 ms | 394 ms |
| 500 small files as a folder, at 40 ms | 500 ms | 160 ms |
| one large file, at 40 ms | 14 MB/s | 14–19 MB/s |
| keystroke while another terminal prints without end | 20 ms | |
| Docket's main loop | no SSH, no file bytes in memory beyond a stream's window | |
| the service's memory | 80 MB, and 6 MB a terminal with a full scrollback | |

## The fake

`FakeServers` (`src/shared/servers/fake.ts`) keeps to the contract with no SSH behind it: the same `judge`, waits that
run once, terminals with a dozen shell words, files, copies with clashes. It imports nothing of Node, so a preview runs
it in the browser. `sampleServers()` gives a list in every kind of state. Levers: `fail`, `offerHostKey`, `drop`,
`hold` and `release`, `file`, `print`. Behind `openDoor` it is a service on a real socket. When the contract grows, the
fake grows in the same commit: `fake.test.ts` asks it every method and checks each answer against `SERVERS_ANSWERS`.

## A test SSH server

`scripts/lib/testSshd.ts`: `startTestSshd()` runs the system's sshd on 127.0.0.1 with keys made on the spot in a temp
folder of its own, and `stop()` ends it with every connection and removes the folder. `allow`, `setAllowed` and
`newHostKey` change it under a client. `delayProxy(port, ms)` puts it further away; `cut()` drops the line.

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

Files: `src/main/servers/engine/`, `src/main/serversServiceProcess.ts` (the entry), its input in
`electron.vite.config.ts` (`MAIN_INPUTS`, one file, nothing external), `scripts/box/86-docket-servers.sh`,
`scripts/box/restic-backup.sh`.
Builds `ServiceCtx`: the database, `change` and its pushes, `judge` before every handler, waits, the record,
`connect` over ssh2, `grant` and `join`, `openDoor`. Its part: the list, tests, commands, waits. Its `secrets` is
2's `openSecretStore`, and `connect` signs in by 2's `loginSteps`. Until 13 lands, a server with `by: 'openssh'` says
`needs-openssh`.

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
into place; a link is followed. Windows gets the same from PowerShell: an administrator's keys go in
`%ProgramData%\ssh\administrators_authorized_keys` when sshd's config says so, closed to all but SYSTEM and
Administrators, anyone else's in their own `.ssh`. Proved on a Windows 11 machine: both users, a file that was not
there, and PowerShell as sshd's shell. The first change took 3 to 6 s there, for PowerShell to start.

**The proof** (`prove.ts`) is a new connection that signs in with that key alone and takes only the host key already
kept. The server's shared connection proves nothing: it was opened before.

- **Install** adds the line, proves it, and only then records it. A line that does not work is taken off again.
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

**Not proved:** the Keychain and DPAPI themselves, which the tests replace with a stand-in. The first real run on a Mac
and a PC must show that a key survives a restart and an update.

#### If the box is lost

What is on it alone: the private keys and saved passwords, the list of servers, access, host keys and the record, all in
`/var/lib/docket-servers`. What is not lost: the servers, and the public lines on them.

- **With a backup of that folder** (restic, whose password is also in his Mac's Keychain): restore it to the new box,
  owned by `docket-servers`, 0700, before the service first starts. The database and the `seal-*.key` files belong
  together: either alone opens nothing. All signs in as before. Whoever holds the backup and its password holds the
  keys.
- **Without one** the keys are gone for good. He gets back in by any other way: a password, a key on his own laptop, or
  his provider's console. Then he adds the server in Docket, types the password, makes a new key and installs it. The
  old `docket-…` lines in `authorized_keys` open for nobody now and can go.
- **If the box was stolen or broken into**, replace every key at once: whoever has root on it has them all.

So keep one way in to each server that is not Docket's, such as a key on his laptop. A Mac's folder opens again from a
backup only with its Keychain; a PC's only for the same Windows user, and not after someone else reset their password.
Otherwise the store says that what it kept no longer opens, and takes new keys beside it.

### 3. Host side

Files: `src/main/server/servers/host.ts`, `client.ts`, and new files beside them; the peer call `servers.far` where
`video.publish` is listed (`devices/managedFence.ts`, `remote/peerBound.ts` as they need); `src/main/boot.ts` for the
flag; the installer's stop on Windows.
Finds, starts and reconnects the service; the state joined over far services; `mirror`; `hisPress`; the `file` push;
`settled` into a thread's one line; `servers.service.restart`. Never prints a request it could not read.

### 4. Terminal stream

Files: `src/main/servers/terminals/`, `src/main/server/servers/streams.ts`,
`src/renderer/src/lib/serverStream.ts` (the window's end: socket, `newOutput`, acks, reopening), and
`src/renderer/src/surfaces/servers/ServerTerminal.tsx` (xterm over it; the look of `TerminalView`).
Export `ServerTerminal {env, terminalId, drive}`: 6 and 9 draw it.

### 5. Files engine

Files: `src/main/servers/files/`.
SFTP, listing, whole-file writes beside and renamed, `tar` streams, transfers that resume. Paths are quoted for a shell
in one place, `quote.ts` in its folder, with tests that try to break out.

### 6. Servers page

Files: `src/renderer/src/surfaces/servers/ServersPlace.tsx`, `parts/List.tsx`, `parts/Terminals.tsx`,
`src/renderer/src/lib/servers.ts` (the store: home's link, `watch`, `applyServers`), and the doors to the page: shell
store, `AppShell.tsx`, `chunks.ts`, `windowTitle.ts`, the menu (`menuTree.ts`), and One Docket's `routes.ts`,
`resolve.ts` and `directory.ts`. It alone edits those, so no stub stands there.
Places every body in `surfaces/servers/parts.ts` as the look he picked says. The bodies of 7, 8, 12 and 13 fill in as
they land.

### 7. Keys, access and links screens

Files: `parts/Keys.tsx`, `parts/Access.tsx`, `parts/Pairs.tsx`, `parts/Record.tsx`, and files beside them named for
each. The wait's card (what would run, on which server, for which thread) is here too: `WaitCard.tsx`, drawn by 6 and 9.

### 8. Files screen

Files: `parts/Files.tsx`, `parts/Transfers.tsx`, and files beside them. Edits open in the app's own editor.

### 9. Terminals in threads

Files: `surfaces/servers/canvas.ts`, `TerminalCanvas.tsx` (a job's thread, canvas kind `terminal`), a seat for code
threads beside the in-app browser's (`oneDocket/features/`), and the mount in `ThreadView.tsx`.
A terminal the thread opened shows by itself, live, with Take over and Hand back. Closing the pane leaves it running.
`canvas_open` neither lists nor takes the kind: only `server_terminal` opens one.

### 10. Agent tools

Files: `src/main/server/servers/tools.ts` and files beside it (`toolShapes.ts`, `toolCalls.ts`), and rows in
`src/shared/promptBudget.ts`. One table of names, words and shapes serves Claude and the bridge. A preamble line only in
threads that are listed the tools.

### 11. Links between servers

Files: `src/main/servers/pairs/`.
`lend`: ssh2's agent forwarding with an agent of our own that signs for that pair's key alone, for sessions the service
opened, and stops with them. `lasting`: a key made on the first server and installed on the second, with a `Host` entry
in a file of Docket's own under `~/.ssh/config.d/` or a marked block. Remove takes off all of it, at both ends.

### 12. Web apps through a server

Files: `src/main/servers/web/`, `src/main/server/servers/web.ts` (the loopback listener), `parts/Web.tsx`.
A listener on 127.0.0.1 here, a `tcp` stream for each connection. The in-app browser's fence lets a thread reach only
its own dev server on loopback (browser/fence.ts): add the thread's own web apps to that ticket, and nothing wider.

### 13. OpenSSH fallback and import

Files: `src/main/servers/openssh/`, `parts/Import.tsx`, and `src/main/server/servers/sshConfig.ts` (the host reads the
config of the computer it runs on: the service cannot).
`ssh -G` answers what a host resolves to. Values from a config are arguments, never a shell line.

### 14. The phone

Files: `ios/`, the rows it needs in `scripts/gen-swift-contract.ts` `SUBSET`, and `bun run gen:swift`.
List, a terminal, waits to answer, transfers. The phone asks the box.

### 15 to 17. Proofs

- **15, speed**: `scripts/e2e-servers-speed.ts`: each row of the table above on test servers and the delay proxy.
- **16, safety**: `scripts/e2e-servers-safety.ts`: a hostile thread, a hostile server (escape codes, names with
  newlines, endless output), a poser on the socket, no secret in any log, database, crash or process list.
- **17, the whole walk**: `scripts/e2e-servers.ts`: a box and a Mac, a Docket restart and an update with a terminal
  open, a Mac-reached server, two windows and a thread on one terminal.

## What changed from the first design, and why

1. **`@xterm/addon-serialize` joins the dependencies.** The headless terminal cannot write its screen out; this does.
2. **On a Mac or a PC the service is Docket's own program with a flag.** The shipped app's fuses refuse to run it as
   plain Node.
3. **A full update of a PC ends its sessions,** since Windows cannot replace a running program. A Mac's update must be
   proven not to wait on the service.
4. **The service, not Docket's database, keeps the list, access, waits and the record.** On the box a thread can write
   Docket's database, so access kept there would be a word a thread could change.
5. **A key stays where it was made.** Carrying it from the box to a Mac would undo its protection.
6. **One control connection at a time**, so another program cannot drive the service beside Docket unseen.
7. **Reading a file's words waits on Ask.** Names and sizes do not. The words may be a secret.
8. **Pointing a server elsewhere drops its password, host key and Run freely.**
9. **ssh2 is bundled into the service, not shipped in `node_modules`**, so the box runs one file root can own.
