# Work: Teams files

**In brief:** A Mac's OneDrive folders, and OneDrive in the box's Windows VM read through the guest's helper, `office/vm/`: a library there is the box's with `vm: true`, `vmSignIn` walks his sign-in to his phone's number; Office tools go to the VM or the desktop by the file's key, `placesOf`. A key may name another host's file only in the verbs `elsewherePath` lists: remote-access.md "The Work fence". A mapped drive keeps its letter, `keepDrive`; gone, it reads not reachable, office/files/reach.ts. A place two machines hold is one row; an empty Files view names its true cause with its press; a file opens in a Files tab with no thread, and Ask docks the thread that already holds it (`threadsHolding`); a new Work workspace starts with his desktops, the VM and the copy on.

Microsoft Teams and SharePoint files, seen in TempCode and used by Work
threads, without Microsoft Graph (blocked on the owner's Purdue account) and
without an Entra app. The finding that chose this way is
`.temp-code/plans/landed/F-teams-files.md`. Part of the `office` pillar
([work-office.md](work-office.md)): it rides that pillar's route to the Mac,
its Office apps and its rule for a file others can open.

The Files place ([work-files.md](work-files.md), the `files` pillar) reads
what this finds as places of its own, over this pillar's code: its wire here
(`work.office.files*`), its tools and its Settings rows stay as they are.
The Files place shows them; this pillar gives it the libraries, the
threads that hold a file and the VM's sign-in ("The Files view" below).

## The way in: the synced folder

The OneDrive app on a Mac syncs a channel's library (Teams → Files → Sync, or
Add shortcut to My files) under `~/Library/CloudStorage`, in one of two
layouts (`found` in `office/files/library.ts` reads both):

- **As observed on his Mac** (OneDrive 26.189, 2026-11-20): every folder sits
  at the top of CloudStorage. `OneDrive-<tenant>/` is his own files
  (`OneDrive-purdue.edu`, `kind: 'mine'`), and each library synced from Teams
  is `OneDrive-<tenant>-<name>/` beside it (`OneDrive-purdue.edu-RecWell-TeamRecWell`,
  `OneDrive-purdue.edu-RecWell-SportPrograms`). The tenant is known from the
  plain folder, so a top folder that starts with `OneDrive-<tenant>-` is a
  library of that tenant (`tenantOfSynced`; the longest tenant that fits). Its
  `<name>` probably reads `<site>-<library>` (both of his share `RecWell-`), but
  a dash also stands for a name's own dashes and its dropped spaces, so it is
  shown as OneDrive wrote it, one row by that name, with no team heading. No
  attribute, Spotlight field or hidden entry on the folder names the site, the
  library or its web address (looked at read only: the folder's only attribute
  is its File Provider domain id). For Live Office, TempCode looks up the
  namespace in OneDrive's settings, as described below.
- **As Microsoft documents it**:
  `OneDrive-SharedLibraries-<Tenant>/<Team or site> - <Library>/`. A team's
  library is "Documents" (or "Shared Documents"). The last " - " parts the
  team from the library.

Channels or not: a library's top folders are read as a team's channels
(`kind: 'channels'`) when the library is a team's Documents in the documented
layout, or, in the observed one, when one of them is `General`, the channel
every team has; otherwise it is `kind: 'library'`, its folders plain folders.
His RecWell libraries have no `General` at the top (Business Office,
Engagement, Operations…), so they read as libraries. Whatever the kind, every
file in a library counts as one others can open (the Office tools' shared-file
rule) and stays on the Mac unless the workspace's copy switch is on: neither
rule asks the kind.

Other folders under CloudStorage (Dropbox, Google Drive, iCloud, a consumer
`OneDrive-Personal`) are not Teams files. His work OneDrive is, since the
shortcuts he adds to My files land there. Every library is named by its real
path, so a folder added through a link (an older OneDrive's `~/<Tenant>/`)
is the library it points to, listed once. His own edits to the list are rows of `work_office_files`
(`roots`: a folder added, `kind: 'folder'`; a found one turned off; a folder's
web address), so a library he keeps somewhere else (an older OneDrive's
`~/<Tenant>/`) counts too.

What the disk says, and how it is read (`office/files/library.ts`):

- **Downloaded or not.** OneDrive's files-on-demand leaves a file "dataless"
  until it is opened: its full size and no blocks (`isLocal`: `size === 0 ||
  blocks > 0`). Listing a folder or stat-ing a file downloads nothing. Reading
  a file's bytes downloads it; `fetchFile` reads one to its end (ten minutes
  at most), which is how a file is downloaded on demand. macOS has no command
  that downloads or evicts one (`fileproviderctl` and `brctl` cannot).
- **Who.** An Office file's own `docProps/core.xml` (`lastModifiedBy`, else
  `creator`), read through `office/files/zip.ts` from a file already on disk,
  never from a cloud-only one, and cached by path, time and size. Other files
  have no who: the synced folder does not carry SharePoint's "Modified by".
- **Text.** A Word file's paragraphs (`word/document.xml`), a deck's slides in
  order (256 MB at most, checked before it downloads), a text or CSV file's
  head (only the first 800 KB is read), cut at 200,000 characters. The zip
  reader inflates an entry no further than its limit, whatever size the file
  claims for it.
- **Search** reads names only and yields between folders (async), stopping at
  20,000 folders, 1,000 names or 15 seconds (`more`); only the 200 shown are
  looked at closer, so a walk over a library OneDrive has not listed yet never
  holds the host. A workbook is
  read through Excel (`office_range_read`), a PDF in the canvas.
- **In Teams** on a save line is told only from the holder's own read, asked
  after our write and settled on that write's record (files/uploads.ts;
  work-files.md "Saved is not uploaded"). A Mac's File Provider keys and the
  VM helper's `synced` are of the path, not of a version, so no new place says
  In Teams from them; a PC, which cannot read them, keeps "Saved to <PC>".

## The Windows VM

The box has no OneDrive of its own, and a plain Linux client needs Microsoft
Graph, which Purdue blocks. So the box's Teams files come from Microsoft's own
OneDrive in the Windows VM it keeps ([work-winvm.md](work-winvm.md)), signed
in as him, files on demand. The code is `office/vm/` (`link.ts`, `files.ts`,
`signin.ts`) and the helper's door, `winvm/helperDoor.ts`.

- **A library there is a library of the keeping host** with `vm: true`: its
  `host` is the box, its `path` the guest's own (`C:\Users\tcuser\…`), its
  id `<host>~<hash>`. Every `work.office.files*` verb takes it like a folder
  of the host's disk and routes by the library (`admitted`, handle.ts). The
  renderer and the tools need no second wire.
- **Read as tcuser, through a helper.** `tc-office.exe` (the Office helper,
  native/tc-office-win/TcOffice.cs) runs as tcuser on its desktop and serves
  a loopback door behind the VM's own token (`serve --listen 127.0.0.1:47801`);
  the keeper's SSH connection carries a second forward to it
  (`run/office.sock`). It is the one caller OneDrive's Files On-Demand surely
  downloads for: the admin's SSH session is another user in session 0. Its
  folder verbs (`Guest`): `guest.status` (OneDrive installed, running, the
  account; the mounts from OneDrive's own registry rows,
  `HKCU\Software\SyncEngines\Providers\OneDrive` and the accounts'
  `Tenants`, with `UrlNamespace` supplied by the provider rows; Office as installed
  and signed in), `files.list`, `files.stat`, `files.search` (the guest walks
  its own disk: names only), `files.read` (pieces of 4 MB), `files.fetch`,
  `files.free`, `files.open`, `onedrive.signin`, `onedrive.sync`, and the
  change verbs below. A connection per call (`vmCall`), so a long download
  never holds a list.
- **Fenced twice.** On the box a guest path must lie in a library OneDrive
  syncs there, by name alone (`vmLibraryOf`: a drive and backslashes, no `.`
  or `..`, no other separator, no trailing dot or space, no stream `:`, no
  wildcard or control character, no device name such as `CON`,
  case-blind). In the guest the helper holds every path to OneDrive's mounts
  again by the same rules (`MountOf`) and refuses a link on the way down
  (`Admit`). The listener's path fence has nothing to
  say of a guest path, which is no file of the host: only the files verbs
  that name one file may carry one (`guestPath`, remote/fence.ts), and a
  Windows host's own paths stay fenced. So a remote key of his (the Mac's
  window, the phone) reads the VM's libraries by its capability; the bytes
  go to no caller (`filesRead {as: 'bytes'}` is refused: a copy is made on
  the box by `filesCopy`).
- **Who may.** His own windows always. A thread only where its workspace has
  "Windows VM" on (its page's Computers its threads may use) (`vmAllowed`, read at every call); a
  Work Chat never. The file verbs do not take the VM's lease: a thread reads
  Teams files while another drives the VM.
- **Waking.** What OneDrive syncs is read while the machine is awake and
  kept (`vm:status` in `work_office_files`, with each library's top
  folders), so `filesLibraries` answers a sleeping VM from that and never
  wakes it, save once when it has never been read. A folder he pressed for,
  a read, a copy or an open wakes it (about 13 s from hibernate, 20 to 26 s
  cold); a window's search, a status look or a window's list he did not
  press for never does, and a thread's list or search does (H6)
  ("A folder in the VM" below). While it is awake the
  pillar reads it again each minute until nothing is missing (signed in,
  the wanted libraries there, Office licensed), then every ten: his
  approval shows with no screen open (`watchVm`, office/index.ts).
- **A list never waits on the VM.** `filesLibraries` answers at once from
  what was kept and reads the guest behind its answer (`readVmBehind`,
  vm/files.ts): an awake machine whose status is over 15 s old or whose last
  read failed, and a machine never read (woken for it). One read at a time
  per host: a second ask while one runs joins it. A read that changes what
  was kept, or the failure it says, pushes `work.office.files` (`OfficePush`,
  `need: 'read'`) and a Files view on screen asks that host again; `watchVm`
  reads the same way, so its finds are pushed too. Measured 2026-11-23 before
  this: with the helper down the box took 30.0 s to answer the list and the
  view sat in its bones. A thread, or another host asking for one
  (`by.peer`), has no screen to repaint, so it alone waits, and only for a
  first read. Why the last read failed is kept in memory per host
  (`lastReadFailure`), cleared by the next read that works.
- **The VM's place while it is read or down.** Never read and its first read
  under way: `reading`. Never read and that read failed: `error` with the
  failure's words. Read before, awake, and its last read failed (the helper
  down, a time-out): `error` with those words and the account kept, over the
  libraries kept; asleep, it says what was kept. Connections answers the
  same way (`officeProbe`'s `vm`: what was kept, an awake machine read
  behind, which Check again shows); an `error` place is a broken OneDrive
  row in the failure's words.
- **Never a full download.** Machine policies set at setup and at each
  helper start (`ONEDRIVE_POLICY`, winvm/setup.ts): `FilesOnDemandEnabled`,
  no folder backup offered, no tutorial, and Storage Sense sends a
  downloaded file back to the cloud after a day unopened. A file a text
  read downloaded only for that read is sent back at once (`files.free`:
  Explorer's "Free up space"; one he pinned is left). A copy is 48 MB at
  most, checked before anything downloads.
- **Which libraries.** `work.office.vmSync {libraries}` (admin, a person's)
  keeps the libraries OneDrive there should sync (`vm:wanted`: site, web and
  list ids, the site's address, the two titles); whenever OneDrive is signed
  in and lacks one, the helper opens that library's own Sync link
  (`odopen://sync/?siteId=…`), at most once in ten minutes each. Set
  2026-11-22 to the RecWell site's Documents (ids read from OneDrive's
  settings on his Mac, where he syncs three of its folders one by one: the
  VM syncs the whole library, names only).
- **The same place on two machines.** `twinOf` (files/tools.ts) maps a file
  between a Mac's folder-library and the VM's whole library by
  `teamsPlaceKey`. `teams_libraries` lists a place once (the VM's copy: it is
  on the thread's own host and needs no Mac); a call whose machine cannot be
  asked (its failure starts "The Windows VM is unreachable:", or the Mac is
  offline) runs on the twin at the same place, and only then fails.
- **Places.** `filesLibraries` answers `places`: `folders` where the host has
  a CloudStorage folder, `vm` where it keeps the VM, each with its state
  (`TeamsPlace`): what the Files view and Connections say when nothing is
  listed.

### A folder in the VM

A window's list of a VM folder never waits on a wake; a thread's list does
(`vmPage`, files/places/teams.ts; the kept rows in places/vmKept.ts).

- **Kept rows.** The rows the guest last answered for each folder are kept
  on the box: names, folder or file, sizes, change times and OneDrive's
  on-this-device mark, never a byte of a file, in memory alone, for
  `VM_LIST_KEEP_MS` (2 minutes) and `VM_LIST_KEEP_MOST` (64 folders, the one
  used longest ago goes first). Under 5 s old they are the answer and the
  guest is not asked (`VM_LIST_FRESH_MS`: the pages of one scroll, a push's
  refetch). They go with a change through Files (`forgetVmList`), with a
  library OneDrive no longer syncs (each `refreshVm`, `keepOnlyWhere`), and
  with Work off (the files module's stop); a read of the folder under way then
  answers its own lists but keeps nothing, and no list after joins it (sol
  review S10). The drop is marked on the reads under way themselves (and on
  the one each waits on), so nothing of it is held once they land (S17). The fence runs first on every
  call: `locate` names the library for the caller before a kept row is served,
  so a key or a thread that may not name it gets the refusal, kept rows or not.
- **Joined.** Lists of one folder in flight share one `files.list` in the
  guest (`readList`); one that may wake the machine never settles for a read
  that may not.
- **Awake**, the guest is asked (wake: false at the door) and the rows are its
  own: no `asOf`. One that fell asleep since is answered as a sleeping one.
- **Asleep**, the answer is at once: the rows kept (`asOf`, when they were
  read) or none, and `sleeping: 'asleep'`. `work.files.list {wake: true}`,
  his press, wakes it behind that answer (`sleeping: 'waking'`, also said to
  any list of the folder while that wake or the keeper's goes on); when the
  woken read lands, or fails, each workspace that asked hears one
  `work.files` push naming the folder, and a woken one also
  `work.office.files`, so the places say awake. A first page with no `wake`
  (a window a release behind, a phone a release behind, the phone's share
  sheet) wakes it as before, answered at once all the same; a next page with
  no `wake` (a `cursor`: the share sheet's walk) never does, since no press
  is meant there (sol review S9). Today's phone always says `wake`, true only
  for his press (docs/agents/ios-client.md "The Files place").
- **His press.** The window sends `wake: true` only for the first page of a
  folder he just pressed for (a row, the trail, Back or Forward, a tab he
  picked, a new tab, a folder in Move to…: `pressFor`, store.ts, lapsing
  after 10 s), for Retry, and for Wake it over a sleeping folder, which lists
  the folder again. A restored tab, a refetch on a push or a reconnect and a
  later page send `wake: false`. A thread's list wakes it and waits for the
  guest's own rows (`vmPage`'s `wait`, handle.ts; H6, 2026-12-06: before, it
  never did, and a thread read an empty folder), its row saying "Waking the
  Windows VM". It waits on the same read a press starts (`wakeBehind`), so a
  window that asks meanwhile is pushed the rows too. A thread's search wakes
  it before any place's deadline starts (search.ts `wakeVmFor`). The upload poll looks with `wake: false` at the door (`vmSynced`).
- **Who saved** is not asked for VM rows: the window does not ask, and a
  `work.files.stat` of several VM rows answers null for each with no guest
  call (the guest names no one); one row's own look (its tab) still asks.
- **What he sees** (Page.tsx, `vmSleepNote` in model.ts): asleep, the state
  line over the rows kept ("The Windows VM is asleep", "This is the list from
  1:40 PM.", Wake it), or that line as the empty state when nothing is kept;
  waking, the same line led by the spinner, "Waking the Windows VM", nothing
  to press, `aria-busy` until the rows land, which take its place with no
  fade; a wake it saw under way that ended asleep, "The Windows VM did not
  wake" with Wake it. Rows read live put the place's older asleep line away.
- **Not done:** reads with their own way through the guest's door, so a list
  never queues behind a long call there (a 45 s Word save); the far-files
  lane holds it with M8's guest change.

### Changing files there

The helper's change verbs (F8; the box's side is work-files.md "The Windows
VM's verbs"). `guest.status` lists them as `verbs`, and the box offers a
change only where they are listed, so a helper built before them is asked
none.

- `files.mkdir {dir, name, op}` and `files.write {dir, name, data, op}`
  make a folder or a new file, never over anything: the bytes are written to
  a hidden `.name.<random>.tmp` beside it, through to the disk, then moved
  onto the name without replacing; a taken name (case-blind) answers "A file
  named "x" is already there.".
- `files.rename {path, name, op}` keeps the folder; `files.move {path, dir,
  op}` keeps the mount (a move to another mount is refused: that would be one
  library's file leaving it). The mount's own top is never renamed, moved or
  deleted. Both are one `MoveFileEx` without replace. On access denied or a
  sharing violation it is tried again over about three seconds
  (`MoveWaits`, `MovedRetried`); still refused, with the thing where it was
  and nothing at the new name, the answer is `busy` by the thing's own name
  with why, as far as Windows says (`StillRefused`, `WhyRefused`): "this
  account may not change it" when it will not open for delete (or its folder
  for a new entry), the program that holds a file in it open by the Restart
  Manager ("Windows PowerShell has something in it open. Close it there, then
  try again."; OneDrive by its own words), under a cloud's sync root with
  neither "OneDrive or the site refused it", else "something has it open".
  Each ends "Nothing changed.". The Restart Manager answers only on his
  desktop (it refuses SSH's network logon) and names nothing when a folder is
  among what it is asked about, so it is asked the files under the thing,
  2,000 at most; a program whose working folder lies inside is not named.
- `files.write {path, data, expect, op}` replaces a file's bytes only while
  it is still the version `expect` names (`size:mtime:sha256` as the box's
  `versionWord`, the hash for 64 MB or less; `files.read {version: true}`
  answers the same word: for a read, the version hashed for the file's
  first piece while its size and change time hold, a minute at most, so a
  copy is hashed once, not once a piece (`ReadVersionOf`; every change verb
  drops it, and a write's own check hashes afresh; not yet proven in the
  rig)). Else it answers the conflict (`{conflict:
  {version, changed}}`, or `{conflict: {gone: true}}`), as the box's save
  does. The new bytes are staged beside it, the version looked at once more,
  then `ReplaceFile` puts them over it, which keeps the file's identity, so
  OneDrive keeps one file with a new version. 16 MB at most a write.
- `files.recycle {path, op}` sends a file or folder to the Windows Recycle
  Bin through the shell's own file operation (`IFileOperation` with
  `FOF_ALLOWUNDO` and `FOFX_RECYCLEONDELETE`, the class `RecycleBin`), never
  a delete for good: its progress sink sees each delete first and cancels
  one Windows would not recycle (no bin on that drive, the bin turned off,
  too big for it), so nothing is lost, and the answer says where it lies in
  the bin (`bin`). OneDrive then takes the delete to the library's own
  recycle bin. In a folder a cloud syncs Windows deletes with no bin entry
  (the cloud keeps it in its own bin online): a delete the shell called done
  with no entry is looked at until `GoneWait` (10 s). Gone, it is done and
  says where it went, `gone`: `team` or `onedrive` (by the mount's type) when
  the folder lies under a sync root a cloud registered with Windows' cloud
  filter (`CfGetSyncRootInfoByPath`, `UnderSyncRoot`), else `pc` (deleted,
  in no bin of this computer); `bin` is empty. Still there, it is `busy`:
  "Windows did not delete X: it is still in its folder. Nothing changed.".
  A delete Windows would make for good is still refused before it happens.
- `files.carry {op, offset, data}` stages one piece of a copy from another computer of his in
  `%LOCALAPPDATA%\tc-office\carry` (outside OneDrive's folders), in order, a piece sent again taken once;
  `files.land {op, dir, name, size, sha256}` checks the staged whole's size and sha256, moves it into the folder under
  exactly that name (never over anything), reads it back, and removes it if it does not match; `files.unstage {op}`
  lets go of a stopped copy's pieces. Pieces older than six hours go at the next one (work-files.md "Between two
  computers"). A folder between two computers uses no verb of its own here: `files.list` walks it, `files.mkdir`
  makes its folders under the copy's op, each file goes by `files.carry` and `files.land`, a move's originals and then
  its emptied folders by `files.recycle`, and a file whose landing went unanswered is read back by `files.read` to
  see if it is that copy (work-files.md "A folder between two computers").
- `files.restore {bin, to, op}` puts a thing `files.recycle` sent to the bin
  back: the `$R` item at `bin` moves to `to`, or beside a thing of that name
  as "Name (restored)" (then "(restored) 2"), never over anything and never
  across drives (`MoveFileEx` without replace or copy), and only when the
  bin's own `$I` record beside it names `to` ("The Recycle Bin holds
  something else there, so nothing was put back."); then the record goes,
  as Explorer's Restore does. A path outside the bin, or a thing no longer
  in it, is refused; the folder it was in must still be there, in a mount.
- **Both ends held.** Every path passes `Admit` (in a mount by name, no link
  on the way down, the thing itself no link); a name passes `NameProblem`
  (NTFS: no `<>:"/\|?*` or control character, no trailing dot or space, no
  device name; OneDrive: no `desktop.ini`, nothing with `_vti_`). While a
  change runs, the folder it changes is held open as itself (`Held`: no link
  followed, and without delete sharing, so it cannot be renamed or deleted
  meanwhile) and its real
  path, read from that handle (`GetFinalPathNameByHandle`), must lie in the
  mount's real path, before the change and again after it. A folder
  something else holds for its own delete is opened shared instead and
  checked the same way.
- **The journal.** Every change runs under its `op`, one change at a time,
  through `Journalled`: a small file per id under
  `%LOCALAPPDATA%\tc-office\ops` (named by the id's sha256), written
  `running` before the change and `done` with its answer, or `failed` with
  its words, after it. The same id with the same change answers what was
  kept and does nothing; with another change it is refused ("That operation
  id was used for another change."); a `running` one a stopped helper left is
  refused with the journal's own `unresolved` code, never run again blind,
  and a record that cannot be read refuses the same way, never written over
  (Sol R8-S5). The host carries an `unresolved` replay (and an older
  helper's `failed` with the same sentences) as an unknown outcome
  (vmVerbs.ts `unresolvedReplay` → `OpLost`): the op id, a pending row and
  the Undo stay, never an ordinary refusal (Sol R9-S2). `files.outcome {op}` reads it
  without doing anything: `done` with the answer, `failed`, `stopped` (a
  running record: every change runs and ends under the journal's one lock,
  so a record still marked running was left by a helper that stopped
  mid-change — `running` is never answered from disk), `unreadable`, or
  `unknown` (no record). The host reads `stopped` and `unreadable` as
  unresolved (vmVerbs.ts `guestOutcomes` `unread`, `recycleOutcome`): the
  operation id, the pending row and the Undo stay, and nothing is run again
  blind. Files go after a week.

Proven in the rig on a dummy mount, 2026-11-23 (`bun scripts/proof-files-vm.ts`
after `native/tc-office-win/build-in-rig.sh f8`, the helper spoken to as tcuser
over SSH): a registry row under `HKCU\Software\SyncEngines\Providers\OneDrive`
names a plain folder as a mount, as OneDrive itself would. A folder and a text
file made, renamed, moved; a stale write answered as a conflict and the right
one replacing the bytes, nothing staged left; ten paths out of the mount (by
name, `..`, a junction, a stream, a device name, the other separator, the mount
itself) refused by the helper; a lost answer asked again by its id and answered
as the first; a file and a folder found whole in the Recycle Bin; with the bin
turned off for the user, a delete refused and the file left. Not proven there:
OneDrive itself (none is signed in on the rig), so neither its own recycle bin
nor a cloud-only file, nor the helper on his desktop rather than over SSH.

Proven in the rig again 2026-12-02 (`scripts/proof-tc-office-files.sh`, the helper's
source compiled with `native/tc-office-win/proof/FilesProof.cs` and run on
tcuser's desktop), 14 of 14: a local delete answers its `$Recycle.Bin` entry; the
sync-root test false on a plain folder and true under a stand-in sync root
registered with `CfRegisterSyncRoot` (and a folder inside it); through the
helper's seams at the shell (`RecycleBin.Send`, `Guest.UnderSyncRoot`), a delete
with no bin entry answers `gone: team`, or `pc` with no sync root, one gone 1.5 s
after the shell's answer is waited for, and one that stays is `busy`, nothing
changed; a folder holding a file another program keeps open is tried for about
three seconds, then refused naming "Windows PowerShell", nothing changed, and the
shell's own `IFileOperation.RenameItem` (Explorer's way) is refused there too; the
same `op` answers the kept refusal at once and a new one renames once the program
lets go; a folder a program works in is refused ("something has it open"); a
read-only folder renames; a folder this account may not delete in a folder it may
not delete from is refused as "this account may not change it". Not proven: a
real OneDrive or Teams folder (no sign-in on the rig), so neither its delete with
no bin entry nor a cloud's veto of a rename.

### Signing in

Only he signs in, and nothing types a password or a code.
`work.office.vmSignIn` (operate; refused to a model caller) wakes the VM and
walks OneDrive's own sign-in to the one step that is his (`walkSignIn`): the
helper opens OneDrive's first screen with his address in its link (the
address Outlook on the web is signed in as on the box), presses Sign in,
Purdue's page asks for a passkey and Windows shows its security-key prompt,
which takes no click from a program of tcuser's and is sent away with Escape
from the machine's own keyboard (the keeper's `key`, QEMU's), then the walk
presses "Sign in another way" and "Approve a request on my Microsoft
Authenticator app" by the words on them (UI Automation, the helper's `ui.seen`
and `ui.press`, compiled only into the guest's build). A number is then on the
VM's screen for his phone, and the helper reads it off Microsoft's page
(`ui.number`: an element of the account broker's whose name is two or three
digits): the answer carries it (`number`) and its line says it, "Enter 42 in
Microsoft Authenticator on your phone.", so the row needs no Take over. The
answer names the computer (`vm:windows`) and says where the walk stopped; the
window opens the Computers page there. Once OneDrive is signed in, a second
press opens Word for Office's own sign-in (`walkOfficeSignIn`): its "Your
privacy option" page is closed, then whichever shows is pressed, the title
bar's Sign in, or for an account Word holds with an error File, Account,
"Fix me" (seen 2026-11-23); Microsoft's window then goes the way OneDrive's
does (the security-key prompt sent away, "Sign in another way", the
Authenticator choice, the number).

While he answers on his phone the host follows the sign-in for six minutes
(`followSignIn`), so that his one approval is enough: Microsoft's "Sign in
to all apps and websites on this device?" is answered "No, this app only"
within a second (Yes would register the VM as a device with Purdue, which
is his alone to choose; the price is a second number for Office); "Request
wasn't sent" (Microsoft sends no new request while an older one waits
unanswered on his phone, about four minutes) has its Next pressed every ten
seconds, and the walk then says `pending`, "deny it on your phone"; and Next
in OneDrive's own setup pages. A request that timed out unanswered is not
sent again by itself. OneDrive's watch goes on past its account: its tutorial
gets "Not now" ("Get the mobile app") and Next, and at its end "Open my
OneDrive folder"; then (or a minute after the account showed) the wanted
libraries are asked again at once (`resetSyncAsks`, then a read): OneDrive
ignored the sync link it was sent while the tutorial was open (2026-11-23:
RecWell arrived only when it was sent by hand seven minutes later). Office's
watch ends on Office's own state, licensed, not on OneDrive's account, which
is there from the start.

Found live 2026-11-22: the walk reaches the number in about ten seconds; he
approved one; the device question then waited about two minutes for an
answer, and the sign-in ended "AADSTS70008: The provided authorization code
or refresh token has expired due to inactivity" and "The credential is
invalid" (signin-expired-code.png in landed/F-vm-files), which is why the
follower exists. Purdue did not refuse the VM up to that point. Unproven: a
sign-in carried to its end, OneDrive's pages after it, and Office's
(F-vm-files.md).

## Where the files live (the Purdue rule)

University data may not be copied into an AI tool that is not cleared for it.
So the files **stay where OneDrive put them** and are read there, only when
asked: the Files view reads a folder when he opens it, a thread's read goes
to the Mac and back. Nothing is mirrored anywhere.

**Copy Teams files to <host>** (a Work workspace's page in Settings, kept in
`work_office_files` as `copy:<workspaceId>` on the workspace's own host) is
**on for a new Work workspace** (the owner's ruling, 2026-11-22: things work
by default, he turns them off): the office module's `workspaceCreated` hook
stores it when the workspace is made, and a workspace with nothing stored
reads on too (F-default-allow.md row 5); off is stored as `'0'`, so one he
turns off stays off. Off, a file on another host than the workspace's opens in
its app on that host and never in a thread's canvas here. On, opening such a
file copies it (48 MB at most, checked before it downloads) into the thread's
own folder of this host's attachments
(`<userData>/attachments/teams-files/<sessionId>/<hash of its source>/`, a
root a remote key reaches) and opens the copy, a snapshot: a change to the
real file still goes through the Office tools on the host that has it. A
thread's copies are deleted with the thread (the module's `sessionsRemoved`).
Turning the switch off deletes the rest of the workspace's copies, but a
Files tab's copy whose changes have not reached its file stays until they
land or he discards them (work-files.md "A copy saves back").

The switch is the workspace host's; the file's host gives a file's bytes
(`filesRead {as: 'bytes'}`) only to another host of his over the host link,
never to a window or a remote key. Reading a file's **text** into a thread
(`teams_read`, `office_range_read`) is a read on request, not a copy: that
text is in the thread's transcript on the thread's host, whatever the switch
says.

## The fence

Every method that names a file takes it as a `{at: 'file'}` source on this
host, and every one passes `admitted` (`office/files/handle.ts`): the file's
real path lies in a library this host lists (`libraryOf`), so a link out of a
library or `..` is refused. Then by caller:

- this host's window and a thread here: the libraries alone;
- another host of his over the host link (`Caller.peer`, set by
  `servePeerWork`): the libraries alone, under this host's bridge policy for
  that host (Settings → Sharing on it, the "What <computer> may do on this Mac" sheet, Files and commands);
- a remote key: also the listener's fence (`ctx.reaches`), as for any path, so
  a phone's key reaches a Teams file only under the app-managed roots; its
  search runs over the libraries it could name.

### Another host's file, from a remote key

His Mac's window reaches the box as a remote key. When a box workspace opens
a file his Mac holds (its copy switch on), the window sends
`work.office.filesThreads` and `work.office.filesCopy` to the box with the
Mac's own path (`~/Library/CloudStorage/OneDrive-…`). Until 2026-11-23 the
box's listener judged that path by the box's roots and refused it: "forbidden:
work.office.filesCopy is outside app-managed roots". `filesThreads` was
refused the same way, but the view swallows that error and reads it as "no
thread holds it". A place the box's Windows VM also holds opened from the VM's
copy, whose guest path the fence let by (`guestPath`). That is the likely
reason the first open worked and the next ones failed, the same file too: the
view opens a place from its first copy, and the view of that day (its
`placeGroups`, since gone) ranked the VM's copy below the Mac's while the VM's
place was not `ok`. Today `sidebarOf` and `readCopy` (work/files/model.ts) rank
the copies.

The rule now (`elsewherePath`, remote/fence.ts): a path in a source whose
`host` is another host's id is that host's to fence, in the verbs
`ELSEWHERE_METHODS` lists. The list, what each verb does with such a path, and
what stays fenced are in one place:
[remote-access.md](remote-access.md#the-work-fence-by-the-host-a-source-names).
What is Teams' own here: `work.office.filesCopy` asks the named host for the
bytes over the host link (`copyIn`), only a host the workspace may use, and
that host holds the path to a library it syncs (`admitted`). A copy lands
through no link: the owner's folder and the source's must be folders and the
file opens without following one (`writeCopy`). Proven live by
`scripts/e2e-files-open-remote.ts` (two instances under xvfb, a deck, a PDF
and a picture, then the deck again).

The Office tools take the same rule for a peer: a workbook, document or deck
in this host's libraries is reachable from another host's thread
(`office/index.ts`), and counts as one others can open, so an agent's own
idea is a suggestion and only a change he asked for in so many words is
written, a folder he added himself included (`office/tools.ts` `judged`).

## The wire

`work.office.files*` (the verbs are one word, so `ctx.peer` can carry them):

| Method | Needs | What |
|---|---|---|
| `filesLibraries {cached?}` | read | this host's libraries, his rows, the folders he turned off. With `cached: true`, uses the VM's last mounts without refreshing them |
| `filesList {source}` | read | one folder: folders first, then files, each `TeamsEntry` (name, path, kind, size, modified, local, by) |
| `filesSearch {query, library?, kind?}` | read | names holding every word, newest first, 200 at most, `more` past 20,000 folders |
| `filesFetch {source}` | read | downloads a cloud-only file; answers it as it is now |
| `filesRead {source, as}` | read | `text`, or `bytes` (base64, for a copy he allowed) |
| `filesOpen {source}` | operate | opens it in its app here: the Office carrier for a workbook, document or deck, else the system's opener |
| `filesSetRoots {roots}` | admin | his edits: this computer's own window, or his desktop's admin key from another of his computers (`ownerCaller`; never a host link, a lesser key or a thread: `FOLDERS_OWNER`), whose Add folder… browses its folders over the link (F-default-allow.md row 11) |
| `filesCopyGet`, `filesCopySet {workspaceId, on}` | read, admin | the copy switch |
| `filesCopy {sessionId, source}` | operate | the copy, on the workspace's host, pulled from the file's host over the link, or out of this host's VM |
| `filesThreads {workspaceId, source}` | read | `{threads: {sessionId, itemId}[]}`: the threads of a Work workspace here whose open items show that file, newest first (`threadsHolding`) |
| `vmStatus {}` | read | Office and OneDrive in the VM as last read (`VmOfficeStatus`); never wakes it |
| `vmSignIn {account?}` | operate | his sign-in walked to his phone's number ("Signing in"); a person's |
| `vmSync {libraries}` | admin | the libraries OneDrive in the VM should sync; a person's |

`teamsKindOf`, `teamsAppOf` and `teamsCanvasOf` in
`src/shared/contract-work-office.ts` are shared by both sides: a workbook
opens as a sheet with Excel behind it (`{at: 'microsoft', app: 'excel'}`), a
Word file as a document (imported first, as every Word file is), a deck as
slides, a PDF as a pdf, a picture or video as media; a CSV, text or other file
opens in its app.

### Live Office addresses and memory

The whole account of a live tab (the fence, the layer, keys, sign-in) is [work-office-live.md](work-office-live.md); this part is the host's addresses, memory and switch.

The host supports Word (.docx), Excel (.xlsx and .xlsm), and PowerPoint (.pptx) in shared Files tabs.
`office/live/address.ts` builds a file's web address from its OneDrive mount namespace, the synced namespace
of the same Files place on another machine, or the folder address saved in Settings, in that order.
It encodes each file path segment and adds `?web=1`. A sharing link or a library view page cannot serve as
a folder address. `cloudKey` matches direct paths with SharePoint's `/:w:/r`, `/:x:/r` and `/:p:/r` paths.
A `Doc.aspx?sourcedoc=…` redirect carries a GUID in place of the file path.

**Mac.** `office/files/macOneDrive.ts` looks for `Business1` and other numbered business
accounts under these OneDrive settings directories:

- `~/Library/Group Containers/UBF8T346G9.OneDriveStandaloneSuite/OneDrive.noindex/OneDrive/settings`
- `~/Library/Group Containers/UBF8T346G9.OneDriveStandaloneSuite/Library/Application Support/OneDrive/settings`
- `~/Library/Containers/com.microsoft.OneDrive-mac/Data/Library/Application Support/OneDrive/settings`
- `~/Library/Application Support/OneDrive/settings`

`global.ini` gives the active `cid`. In `<cid>.ini`, `libraryScope` pairs the mount path
with `ClientPolicy.ini` for My files or a matching `ClientPolicy_*.ini` for a Teams
library. The policy's `DavUrlNamespace` gives the HTTPS folder address. The App Store
client also writes `ClientPolicy_<library ID>_<site ID>.ini` and can keep old mount
paths after moving them into File Provider. The reader checks CloudStorage for
`OneDrive-<account domain>`, `OneDrive-<account domain>-<SiteTitle>`, or that site
name followed by the folder display name with spaces removed. It falls back to the
INI path if that directory still exists.

For `libraryFolder`, the reader follows the folder resource ID and its parents
from the checkpointed `SyncEngineDatabase.db` or legacy `<cid>.dat`. A missing
folder or parent leaves the mount without a OneDrive web address, so Live Office
can use its synced twin. `AddedScope` uses the same folder records to locate a
shortcut in My files. The reader caches settings by file time and checks mounts
on each lookup. It reads OneDrive's metadata and directory names only.
`bun scripts/probe-mac-onedrive.ts` lists the mount and namespace pairs. Under Bun
it uses the system `/usr/bin/sqlite3` to read the checkpointed database.
[Public format reference](https://gist.github.com/guwidoe/038398b6be1b16c458365716a921814d)

**Windows PC.** TempCode runs `reg query` under the signed-in Windows user for
`HKCU\Software\SyncEngines\Providers\OneDrive`. A provider subkey supplies
`MountPoint`, `LibraryType`, and `UrlNamespace`. The PC shares the VM's mapping
of those fields to Files libraries. A library with no OneDrive URL can still use
a saved folder address.

A shortcut he adds to My files ("Add shortcut to My files") is a provider row of
its own whose `MountPoint` lies inside My OneDrive's folder (`isShortcut`,
library.ts): it is read as one folder of its team (kind `folder`, named by its
folder, never split into channels), others can open it, and a path inside it
belongs to it, not to My OneDrive: the innermost library wins (`libraryOf`,
`vmLibraryOf`), and a thread's destination named through My OneDrive is held as
that folder's (tools.ts `innermostOf`). A shortcut OneDrive records some other
way stays a folder of My OneDrive, which is shared too: a change there is still
held, never his alone. Not proven against a real shortcut (no OneDrive sign-in
on the rig): only a stand-in row.

| Method | Needs | What |
|---|---|---|
| `work.office.live.of {workspaceId, tabId}` | operate | `{mode, address, why?, app, tenant, desktops}` for the tab's original file. Each desktop gives a source to pass to `filesOpen` and carries `vm: true` for a VM. |
| `work.office.live.address {workspaceId, ref}` | read | `{address, app}` for a Files entry's `{at: 'file'}` ref, with no tab: the phone's Open in Word. The same library lookup as `live.of` (`libraryFile` in office/live/handle.ts); both null for a file of no library, of no Office app, or with no address. A thread is refused; a remote key sees only a library it reaches, and may name a file in the VM or on another host of the workspace (`GUEST_METHODS`, `ELSEWHERE_METHODS`). |
| `work.office.live.libraryDefault {libraryId}` | operate | `{mode}` from the host that holds the library. The workspace's host can read it over the bridge for a copied file. |
| `work.office.live.setLibraryDefault {libraryId, mode}` | operate | Writes and returns `{mode}` on the host that holds the library. |
| `work.office.live.set {workspaceId, tabId, mode, typed?, choice?}` | operate | Switches the tab between Edit here and Live and remembers the mode. Answers `{is: 'done'}` or `{is: 'ask', why, words}`. A thread is refused. |

The workspace's host stores each file's choice in `work_office_live` by workspace and stable Files key.
That choice wins over the library's `live:<libraryId>` row in `work_office_files`. Libraries start in
`here` mode. Desktop choices use the Office apps reported on each machine, including the VM's last
status.

**Opening.** Files asks `office/live/switch.ts` `liveSeat` before it seats a file (`registerSeatChooser` in
files/hooks.ts). A file whose mode is Live and that has an address opens as its app's kind (`APP_CANVAS`) with
`{at: 'microsoft', app, host: <the workspace's host>, name, ref: {kind: 'url', url}}`; `isLiveSource` in
src/shared/work/officeLive.ts tells the window so. The key is the one Files would give the tab. No copy is made and
the VM is not woken; a tab of another host's file or the VM's keeps `copyOf`, so Edit here knows the file. Files
seats the file itself when a tab holds it, when the open names a kind or a seat beside, when a copy of it holds
changes that have not reached it, or when a Word file's document holds edits the file has not.

**Switching** swaps the tab's item with `CanvasStore.replace`; the tab and its key stay.
- To Live: the copy's send goes first, waited for 30 s at most. Then the host waits up to 30 s for OneDrive on the
  file's computer to take that send (`uploadOwed`); still owed, the switch is refused and the tab stays as it was. A copy whose file changed there, went, did not
  answer or refused asks (`changed`, `gone`, `away`, `refused`); asked again with `choice: 'keep-both'`, the
  copies' own Keep Both runs (`copyKeep`) and the file it made beside is the one shown live. Over `away` nothing can
  go beside the file: the copy stays and is sent once its computer answers. A Word file's document with edits the
  file has not asks `word`; the window runs Save to Teams as Word and asks again. Once Live, a document whose edits
  are all in the Word file goes (its record's `doc` is cleared and the file removed), so Edit here reads the Word
  file again.
- To Edit here: `reseat` in files/handle.ts opens the file fresh, as `open` would. The host kept the file's version
  as the tab went live (`liveBase`, office/live/memory.ts: sha256 where it can hash, else size and time; the sleeping
  VM is never woken for it). With `typed > 0` it waits up to 60 s for the file to differ from that version, so a
  restamp is no change; if nothing moved, the switch is refused, the tab stays live and the window puts the guest
  back. A tab live from before this keeps the old rule: changed after the live view opened, by this host's own
  clock.

## Host ids

A workspace's desktops (`mayUseDesktop`) are host ids, as `ctx.peer` and the
tools read them. The window names its own machine `local`, so it translates
both ways (`hostIdOfLink`, `linkIdOfHost` in work/shell/actions.ts, over
`localHostId()`, the local host's `remote.status`): the Computer use switch
writes the host id (before this, a Mac's window wrote `local` for itself), and
the Files view reaches each desktop through its link. Each library the view
holds carries both: `host` (the host's id) and `env` (the link it came from).

The renderer's deadlines (lib/connection/transport.ts `LONG_WRITES`):
`filesFetch` 11 minutes, `filesCopy` and `filesSearch` 2 minutes. A thread's
call to another host is held to the link's 120 seconds, so `teams_open`
downloads nothing for a file it only opens in its app there.

## The tools

`office/files/tools.ts`, mounted with the office tools. A thread reaches the
libraries on its own host and on each host its workspace may use ("Computer
use on <Mac>"); a library's id is `<host>~<hash>`, so each call runs on that
host, here directly or through `ctx.peer`. A file is named by its library and
its place in it (`General/Budget.xlsx`), never by a path of the host.

- `teams_libraries`: each library's id, team, library, kind and channels, a
  place two machines hold listed once (`in: 'the Windows VM'` on the VM's);
- `teams_list {library, folder?}`, `teams_search {query, library?, kind?}`;
- `teams_read {library, file}`: the text above;
- `teams_open {library, file}`: on the thread's own host (or from a copy he
  allowed) the canvas beside the thread, and an Office file in its app too;
  elsewhere its app there. Answers the key the `office_*` tools take: writes
  go through them.

## The Files view

The libraries are drawn by the Files place, not by this pillar: its view,
sidebar, empty states, search and opening are
[work-files.md](work-files.md) ("The screen", "Opening a file",
"Search and Go to"; `src/renderer/src/work/files/`: `view.ts`,
`FilesView.tsx`, `model.ts`, `store.ts`). What this pillar still gives it:

- the places each host answers (`work.office.files`, `filesLibraries`),
  one key a place however many machines hold it (`teamsPlaceKey` in the
  contract, office/files/twins.ts), which the sidebar merges into one row
  (`sidebarOf`); a library in the VM (`vm`) is listed only while the
  workspace's `windowsVm` is on;
- the threads that hold a file (`threadsHolding`, office/files/handle.ts),
  asked as `work.files.threads` and, from an older window,
  `work.office.filesThreads`;
- the sign-in to OneDrive in the VM (`work.office.vmSignIn`, then the
  Computers page on `vm:windows`, work/winvm/signIn.ts).

The Files view of before (`src/renderer/src/work/office/view.ts`,
`FilesView.tsx`, `files.ts`, a row after Docs) is gone, and so are its
`libraryGroups`, `filesNote`, `byDeadline`, `vmReading` and
`SEARCH_DEADLINE_MS`.

## Settings

Settings → Files: a section **Folders on <computer>** for each Mac or Windows
computer with Work on, and **Folders in the Windows VM** for one that keeps the VM
(`TeamsFilesRow`, `vm`), Add folder… at its heading's end: each library found or
added, by team, with its folder; a found one has a switch, an added one Stop listing.
A library's row says where its Office files open and opens a dialog for that and its
web link, which stores the address. Live Office uses a direct web folder address. Add folder… adds any folder, a network drive's too: typed (the hint is `J:\Shared` on
Windows) or picked with Browse…, the system's folder picker. Only this computer's own window edits its list; another host's rows
are read only. A job's page has **Copy Teams files to <computer>**
(`TeamsCopyRow`) once it may use a desktop other than its own computer; turning it off asks first, since it deletes
the copies. A folder
added there is a shared place, so a thread's change in it is held as `file.act`.

A box workspace lists a folder on a PC in the PC's own window when two things
hold. The job's page has the PC on under **Computers its threads may use**
(`mayUseDesktop`). The PC's own Work switch is on: with it off, the PC answers every
Files call "Work is off on this host" and Settings shows no Folders section for it (the
PC's row under the Work page's **Work is on for** turns it on). Opening a file there
from a box workspace also needs the PC's bridge for the box at **Read** or more (on
the PC, Settings → Sharing, What the box may do on this PC, Files and commands; the
job's page says so in an amber line under the PC's row); while it is Off the open says
"This host's bridge is off for that host".

### Folders a computer's setup adds

`files/setupFolders.ts` is the setup flow's way in. `addSetupFolders(db,
paths)` puts each folder not listed yet on the same list Add folder… writes,
and marks it in a ledger (`setup` in `work_office_files`). `removeSetupFolders(db)`
takes off exactly what the ledger marks, so a folder listed before setup
stays. A folder he removes by hand leaves the ledger (`setRoots`).

### A network drive

A mapped drive keeps its letter. Windows' own realpath (Node's
`fs.realpathSync.native`) answers `J:\Esports` as `\\server\share\Esports`;
`keepDrive` (remote/fence.ts) spells a share answered for a drive path back
onto the drive, and `realSpelling` and `librariesOf` read paths through it.
So the fence, the place key and every saved path name `J:`.

A drive can be gone (the VPN down), and a sync call on it can hold the host
for half a minute. So `office/files/reach.ts` looks at each drive that is not
the system's, and each `\\server\share`, with a 1.5 second deadline: the
Files view's `work.files.places` waits for that look, and the sync code reads
the answer kept for 30 seconds (`driveUp`). A folder on a drive not known to
be there is never touched: `librariesOf` lists it with `away`, its place is
`unreachable` ("<host> is out of reach.", with Retry), and the fence passes
nothing in it. A listing or an open there answers "J: is not reachable now."
(files/policy.ts `locate`) without looking at the drive, so a tab left open
on it reads as away, never as a folder that is gone. That sentence is typed
(`NotReachable`, `isNotReachable`): a copy or a linked file whose save met it
waits as away, the laptop still online, and is sent once the drive is back.

## Tests

`office/files/oneDrive.test.ts` covers the Mac account, policy and folder records,
Windows registry output, and the choice of live address.

`office/files/files.test.ts` builds a dummy CloudStorage (his OneDrive, a
team's Documents with two channels, a site's other library, a sparse file for a
cloud-only one, a link out, zips for the Office files) and proves the finder,
the list, search, the fence by caller, download, text, open, the canvas kinds,
the tools from a box thread through a stand-in peer, the copy only where
allowed, and the shared-file rule on a folder he added. `office/vm/vm.test.ts`
proves the list answers at once while the helper never answers, one read
behind it at a time, the failure as the place, the push only on a change, and
a thread waiting for the first read; `office/health.test.ts` the same for
Connections. `files/setupFolders.test.ts` proves the setup ledger;
`remote/fenceDrive.test.ts` a mapped drive's letter under
a stubbed native and JavaScript realpath; `office/files/reach.test.ts` a drive
that hangs, listed as not reachable within the deadline and never touched.
The renderer: `files.test.ts`, `FilesView.dom.test.tsx`,
`TeamsFilesRow.dom.test.tsx`, `surfaces/settings/Work.dom.test.tsx`.

Not provable until he signs in to OneDrive on the Mac: real folder names, the
dataless flag on a real library's files, and who last saved a file there. The
steps are in the finding's last section.
