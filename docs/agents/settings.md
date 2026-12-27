# Settings

Settings gives every setting one home, and puts each home where its scope is plain. The plan that made it is
`.temp-code/plan-otbdp0UBLLuo.md` ("Settings 2"); the build's briefs, slice reports and council rounds are under
`.temp-code/plans/landed/SETTINGS-2/`.

## By place

The list is grouped by what a row in the group changes (`SETTINGS_GROUPS` and `SETTINGS_SECTIONS` in
`src/renderer/src/lib/settings.ts`, the headings by `settingsGroupLabel`; drawn by `chrome/SettingsRail.tsx` from
`lib/settings/list.ts`):

- **This Mac** ("This PC" on Windows, "This browser" at `/ui`): this app and this computer. Every rule about this
  Mac lives here, and nothing here changes another machine. General, Appearance, Editor, Shortcuts, Updates,
  Capture, Computer use, Threads (`here`), Sharing, Publish.
- **Everywhere**: one set, kept on the box, read by every computer, the same heading in every window. New threads
  (`defaults`), Reviews, Subagents (`orchestration`), Away, Add-ons, Skills, AI accounts. Sync is the Computers
  place's Sync view (below).
- **Computers**, which the list does not draw: one page per other machine (`computer:<environmentId>`) and the
  Windows VM's (`winvm`), which live in the Computers place (`surfaces/computers/ComputerDetail.tsx`, "The pages:
  computers" below). The group stays in `lib/settings/list.ts` so search finds their rows, with "Computers" as their
  path; `inComputersPlace` names them and `openSettings` in `stores/shell.ts` opens any ask for one (a link, a search
  hit, a fix a computer sends as `settings:<id>`) in the place. Add a computer… is the place's header verb.
- **Work**, then **Jobs**: Setup (the Work page, `work`, titled Work), Digest, Mail, Files, Connections; then each
  job (`ws:<id>`).
- **Code workspaces** (**Repos** in One Docket): each code workspace (`ws:<id>`). **Archive** stands last, alone, under no heading.
- **A project** of a job (One Docket) has no page of its own: its ship steps live in its sheet (the heading's menu,
  Project settings…). Servers, tool rules, his limit on one kind of thread ("Keep work and code apart", stored as
  `work_settings.oneKind: false`) and who reads its threads (`keepThreads`) live in the job's own Project settings
  (Pages → Project settings, `JobSwitches`).

At `/ui` This browser holds General, Appearance, Editor and Shortcuts, and the one computer serving the page has its
page in the Computers place; the pages marked `desktopOnly` are absent. A page id outlives its page's name: `defaults` is New threads,
`orchestration` Subagents, `keybindings` Shortcuts, `here` Threads on this Mac. An id a page once had (`remote`,
`environments`, `providers`) is still taken wherever a page is asked for and read as the page that holds its settings
now (`settingsPageOf`; `lib/settings.test.ts` holds every stored id, every inbound link and every page a computer can
send as `settings:<id>` to a page that exists). A page shown only where a fact holds (Publish where a release folder
holds a Docket checkout, the Windows VM where a computer can hold one) tells the list so with `tellSettingsList`
(`lib/settings/useListWindow.ts`).

## The rules every page keeps

1. **One home.** A stored setting has one control in Settings. Another page that bears on it carries an open row
   that goes there, never a second control (`SettingRow shown` for a row that only shows another page's setting).
2. **Scope by place, then by one line.** A page whose rows are all one scope says it once, under the title. A page
   that mixes scopes gives each scope its own section with the scope in the heading ("The box on this Mac", "On
   this Mac"). No row carries a chip or badge for scope.
3. **A computer has one name** (`lib/settings/computerName.ts`): where computers stand side by side each is its own
   name, the same in every window. The title is the name alone; this window's own says "This Mac" on the line under
   it, on the name's edge: leading the row's line, a comma after ("This Mac, reads files, uses apps"), or as the
   whole line where the row has none (`computerRow`, `ownLine` in parts/ComputerName.tsx; never a lighter word after
   the name). Where only this computer is meant it is "this Mac". The name is the computer's own (`host.name`,
   several-computers.md "One name per computer"): it is written on that computer, from its page's Advanced (`pc.name`)
   or this Mac's Sharing (`sharing.name`), never in one window alone; a window calls a linked computer what its hello
   says (`ConnectionRegistry.setStatus`), and the name it saved stands in only until then.
4. **No write reaches a computer the row does not name.** A page about a computer asks that computer over its own
   link (`parts/hostRpc.ts`), or through the box for one this window reaches only there; such a page sets what plan
   one's manage table lets this window's key set on that kind of computer (`farMay`, several-computers.md "Managing
   another computer"). A setting kept the same everywhere by design (Away, Digest, Sync) says so in its page
   line and names the computers.
5. **Feedback, one contract** (`parts/useSaved.ts`, `SaveMark`): a change that stays in this window shows in the
   control at once. A change that leaves it moves the control at once; past 150 ms a 12px spinner sits before the
   control; the answer holds a check and "Saved" for 1.4 s; a refusal puts the control back to the last value the
   computer confirmed and the row's red line says why (`refusalWords`). A field commits on Enter or blur and a
   refused value snaps back (`hosts/CommitField.tsx`). A number field's unit ("min", "MB") is a 24px column of its
   own after it, kept empty on a field with none beside one that has it, so a section's fields end on one edge; the
   field's bone ends where the field lands (`controlClassName: "me-8"`), and a key that may only read sees the value
   and its unit as one phrase on the column's edge. A section still reading is `PageRowsSkeleton`; a failed read
   is `PageError` with Retry; a failure never stands in as a value.
6. **Nothing is offered that cannot work from this window.** A control the key may not use is words, with one line
   saying who can (`ManagedLine`). A control the platform cannot run is absent. A page never fails whole because one
   read needs admin.
7. **A restart is said** in the row's description.
8. **Lists are kept short.** Past eight rows a list gets a find field (`parts/ListFilter.tsx`); past a screen it
   opens in a sheet. Create and edit open in a dialog or sheet.
9. **Dangerous acts are set apart and ask first**: last in their section, a ghost that ends in "…", a
   `ConfirmDialog` naming what is lost or granted. A button with no "…" acts at once and is safe to.
10. **Words.** Labels are nouns, buttons are verbs, a description is one line and only where the name cannot carry
    it. The retired words are `RETIRED_WORDS` in `lib/settings/words.ts`; `words.test.ts` refuses one in what any
    file in `WORDED_FILES` shows.
11. **Design law.** `docs/DESIGN.md` wins; pages are `Page`, `PageSection`, `PageRow`.

## The map

`src/renderer/src/lib/settings/map.ts` lists every row Settings draws: `{ id, page, section, title, was, scope,
store, kind }`. A row is a `SettingRow id="…"` (`surfaces/settings/parts/SettingRow.tsx`), whose title comes from
the map, so the page, the search and the landing note say one name. A name may hold `{mac}`, `{computer}`, `{n}`
and `{version}`, filled by `settingWords`. `SettingSection of="<row id>"` draws a section under that row's heading;
where the row's `kind` is `list` the section itself is the map's row and its children are plain rows named by what
they hold (a device, an add-on).

Three things hold it true:

- `lib/settingsMapGuard.dom.test.tsx` draws each page's fixtures (`GUARDED_PAGES` in
  `surfaces/settings/SettingsPages.preview.tsx`) and refuses a row the map lacks, a row drawn on a page the map
  does not put it on, and a map entry no fixture of its page draws. The gate's guards row runs it (`GUARD_TESTS`),
  so a new row must come with a fixture that answers its read, or it stays a skeleton and the guard fails.
- `lib/settings/map.test.ts`: one id a row, a page that exists, no two settings of one name in a section, an old
  home for every setting that moved.
- `bun scripts/settings-map.ts` prints "where each old setting went" from the map, for the landing note. A row of
  `computer:*` or `winvm` is the Computers place's (`settingPlace`), and the table says "Computers › …" for it; its id
  is the same as when its page was Settings'.

## Two-instance proof

On the box, run `.temp-code/bin/heavy bun run build` from the proof worktree, using the main checkout's
`heavy` script if it is outside the worktree. Then run `heavy bun run journeys --only J-computers`.
The journey opens the built app with two fresh profiles under Xvfb. It reads each instance directly
after changing the box's Threads fields and making a device sign-in link. It then swaps the desktop's
key to check the read-only page (the box's page, opened in the Computers place by the ask Settings takes), restores admin, checks Away against the rail and the box, and confirms
that turning Work off affects only the desktop. The runner logs each result and checks that both
instances and their listeners stop before removing their profiles.

## Search

A 28px field over the list ("Search settings"; ⌘F while Settings is open). Typing replaces the page with results
(`lib/settings/search.ts`, `surfaces/settings/SearchResults.tsx`): a setting's name with "Group, Page, Section"
under it; a page's own name first; an old name answered with the new home and "Was “…”". An old page name ("Hosts")
finds the pages it became, not every row that once stood on it. A row that exists once per computer, job or
workspace is listed once for each, which shows its scope. ↑ and ↓ move the highlight, Enter opens the page
scrolled to the row, Escape clears the field and a second Escape closes Settings.

`requestSettings(page, row)` (`lib/monaco/debugTab.ts`) opens a page at a row from anywhere: the page scrolls to
`[data-setting=<row>]`, opens the `Fold` it sits in and holds a `muted` fill on it for 900 ms
(`lib/settings/reveal.ts`). A computer's page and the VM's open in the Computers place, which reveals the row the same
way (`useFoundRow` in `ComputerDetail`).

## The parts

Under `src/renderer/src/surfaces/settings/parts/`: `SettingRow` and `SettingSection`; `useSaved` and `SaveMark`;
`hostRpc` (`useHost`, `hostRequest`); `computerRow` (ComputerName.tsx); `ManagedLine`; `Fold` (the one disclosure, "Advanced");
`ListFilter` and `useListFilter`; `Permissions` (the two macOS grants: Computer use lists both, another page shows
one only while it is missing). `ReadFailure` is every failed read: in its section's place it draws nothing, and the page's
`FailuresSaidOnce` (SettingsView wraps every page) says it at the page's head, under the title: the computers that did
not answer on one line ("The box and this Mac did not answer."), any other reason on its own, each with one Retry
that asks every read it stands for. A `SettingSection` left with nothing hides its heading. "Add a computer…" and a sign-in list's "Add…" are one dialog, asked for through
`openAddComputer` (`lib/settings/addComputer.ts`).

## The pages: This Mac

The pages about this app and this computer. Nothing on them changes another machine. A row kept in this window
(localStorage) moves at once and has no save mark; a row that asks this computer saves through `useSaved` and goes
back on a refusal, its reason under the row.

- **General** (`surfaces/settings/General.tsx`). Transcript: Keep my prompt at the top (`docket.transcriptAnchor`).
  Composer: Enter while a thread is working, Steer or Queue (`docket.midTurnDefault`); Model picker shows, an open row
  naming the agent apps shown, opening a dialog of a switch per installed app (`docket.hiddenPickerProviders`,
  `PickerRow` in PickerSettings.tsx; absent once the computer says it has none; while its `doctor.get` is out it draws
  from what the window's pickers last heard, its own bones only when nothing was heard, so the page never waits on the
  ask). Sounds and power: Sounds
  (`docket.sounds`); Keep this Mac awake ("this PC" on Windows; `power.status`, `power.settings.set`; absent where
  the computer says it cannot, and at /ui). Menu bar: Show masters in the menu bar (a Mac's desktop window alone; this
  app's own main process keeps it, `tray:get` and `tray:set`, [menu-bar-masters.md](menu-bar-masters.md)). Inbox: Linear, "Connected on this Mac" (the computer that keeps the key,
  by its one name), Connect… opening the key's dialog, Disconnect… asking first; Linear teams in the inbox, "1 of 2",
  opening a dialog of switches (`docket.linearHiddenTeams`). The version left for Updates.
- **Appearance** (`Appearance.tsx`). No theme: light or dark is each workspace's, in its
  own menu ([appearance.md](appearance.md)). Size and motion: Text size, the app's zoom from 50 to 200% in tens (`docket.zoom`, lib/zoom.ts, the key the View menu's
  three items write; the row follows the menu while open by the resize a zoom makes, and another window by the
  storage event); Editor text size; Motion.
- **Editor** (`Editor.tsx`). Saving: Save as I type, Format Java and Kotlin on save, Format TypeScript and JavaScript
  on save. Suggestions: Inline suggestions. Other editors: Open files in (saved through main's editor setting, its
  line saying what Auto opens; desktop only). Java on this Mac: JDK and IntelliJ engine, each line ending with what
  its language server runs for and the memory it holds (`serverWords` over `lsp.status`, read every 5 s), a server's
  failure as the row's red line; Read the licence… opens the JetBrains licence, Check for update once accepted.
- **Shortcuts** (`Keybindings.tsx`, page `keybindings`). Find a shortcut narrows every group. From any app: Open
  quick add (`CaptureKeyRow`, work/capture/, on a desktop with Work on for this computer; `<userData>/capture.json`)
  and Capture, the double ⌘ (a Mac's alone), "Turned on in Capture". Then `KEYBINDING_GROUPS` (lib/settings.ts),
  with Find a setting under App and the old Hosts group named Computers. Every row's name is in sentence case ("Go to
  file", "New thread about result"; Work and Quick Look keep their capitals); the menu bar keeps its own words
  (src/shared/menuTree.ts), and `shortcutFor(group, name)` reads a row by this name.
- **Updates** (`Updates.tsx`, page `updates`, desktop only). Docket and its version with the updater's one button;
  Release notes; Quick updates from (`code.settings.*`, docs/agents/code-only-updates.md); Update when idle
  (`updates.idle`, `IdleUpdateRow`, where this build can update itself; releases.md "Update when idle, and from
  another computer"). Then, while this window
  reaches another computer, one open row, Other computers (`updates.others`), which opens the Computers place: each
  computer's version, how far behind and its Update… (`useComputerUpdate`, computers/update.ts) are on its page.
- **Capture** (`surfaces/AppshotsSettings.tsx`, page `appshots`, Mac desktop; it was Appshots). A double ⌘ (marks what you
  point at, takes the window at once, does nothing: `enabled` and `onDouble` in one choice), Capture key (`appshots.key`,
  the quick add key's row over `aimKey`; main keeps a key only when this computer could hold it), Add the window to,
  Shutter sound (`appshots.*` through lib/appshots.ts); a macOS grant only while it is missing (`Permissions missingOnly`).
  docs/agents/capture.md.
- **Computer use** (`Computer.tsx`, Mac desktop; "Available on a Mac" in a window elsewhere). See docs/LAYOUT.md
  "Settings → Computer use".
- **Threads** (`here`, `computers/ThreadsPage.tsx`): under its title, only while another machine registers under this
  Mac's id, the amber line "Another computer is using this computer's identity." (`IdentityLine`, as on a computer's
  page; several-computers.md); the shared Threads rows ("The pages: computers"), Agent apps, Ready for work (`Ready.tsx`, below), Your MCP servers, and
  Simulators and phones (`Devices.tsx`) on a Mac that has them: each device's line its OS and state, "In use by “a
  thread”" opening that thread, and a simulator's Shut down and Delete… in a ⋯ menu always in view.
- **Sharing** (`sharing`, `computers/SharingPage.tsx`): Who can sign in to this Mac; "What other computers may do on
  this Mac", one open row per linked computer with what it may do (`mayHereWords`); Advanced, with Pause other
  computers' commands above load (`LoadRow`) and Name (`NameRow` in computers/Advanced.tsx, below).
- **What <computer> may do on this Mac** is one sheet, its one home (`computers/MaySheet.tsx`), opened by
  `openMaySheet(id)` (`lib/settings/maySheet.ts`) from Sharing, from Computer use's "Who may use this Mac's apps" and
  from a computer's On this Mac; `MaySheetHost`, mounted by SettingsView, hears the ask. A search result for one of
  its rows opens it (`inMaySheet`, `SearchResult.computer`). In order: Files and commands, a `RadioGroup` of the four
  levels each with its line (lowering it asks first only when it ends something, naming what as the server ends it,
  `whatEnds`: Off and Read end its commands, Off its live app sessions too); Use this Mac's apps
  once above Off (on asks first; off asks while sessions are live); its dev sites, with each forwarded site and Open;
  its commands, threads and apps at once, the commands and apps counted from the list Running now draws (`nowWords`), so
  the two never disagree; the folders it reads without asking, Add folder… opening a dialog that names the computer;
  Running now with Stop; Allowed until Docket quits, in its shape while read and one line with Retry on a failure. The
  computer is said mid-sentence ("What the box may do on this Mac"). Every control is this Mac's own (`macBridge.*`,
  `ports.*`).
- **Publish** (`publish`, `computers/PublishPage.tsx`; `usePublishKnown`, mounted by SettingsView, tells the list):
  its own read (`host.publishStatus`) holds the two rows in their shape and says a failure once with Retry; New release
  with Publish… (its dialog is the confirm); while it runs the row says "Publishing 1.0.N…" and its press is Stop…,
  which asks first (the release is left half made); Release folder, drawn once read; the job's log (`JobLog.tsx`), with
  no Stop of its own; Releases run on (`publish.releaseMac`), an open row naming the Mac New threads' row of that
  name sets, which goes there (`requestSettings`), drawn only where that row is.

## The pages: computers

One page per other computer and the Windows VM, under `surfaces/settings/computers/`, drawn in the Computers place by
`surfaces/computers/ComputerDetail.tsx` (plan-CX-KHTVYn5-u J1c): a 672px `Page` under the place's header, which reads
"‹ Computers" (the press back to the view, as Escape is), the computer's name said once as the page's title, and the
same hosts Settings mounts for its dialogs (`AddComputerHost`, `MaySheetHost`). This Mac's Threads and Sharing stay in
Settings and are drawn from the same sections. Each section asks the computer it is about over that computer's own link
(`useHost(environmentId)`, `useComputerRead` in `read.tsx`) and reads on its own, so one read a key may not make never
fails the page: a key that may only read sees the values it may read as words and one `ManagedLine`. Every change runs
through `useSaved`.

- **The shared sections**, by environment id and the map's prefix (`here` on this Mac's pages, `pc` on another
  computer's): `ThreadsRows` (`HoldRows` first: Start new threads here, and Move… while it is off, linux-workers.md
  "Taking one out"; Threads at once with "118 of 120 running, 7 waiting" and what the default is sized from on
  hover, `admission.*`; the limit switches, `limits.settings*`, with "Switch Google accounts when Antigravity
  runs out" (`here.agySwitch`, `pc.agySwitch`) drawn only where agy is offered, so its fixtures are the pages
  `here-antigravity` and `computer-box-antigravity`; Tell me a thread is stuck after, `remote.status` and `remote.settings.set`, left out for a key
  that cannot read it; Largest attachment, `attachment.settings*`; last, "Open at login and keep running" (`here.keep`, `pc.keep`,
  `keeper.get` and `keeper.set`), drawn only on a Mac or a PC whose Docket offers it, page `computer-mini`; several-computers.md
  "Keep Docket running"); `AgentApps` (`doctor.get`; the apps it has, each
  version as "2.1.311 → 2.1.320" when a newer one is out and "2 threads still on 2.1.280" under it, Update where
  `update.canUpdate` and this window may ask that computer (`providers.update`, a row of the manage table, K2: from
  any of his windows to his own computers and the box), else the update's command behind Copy and its `why`, nothing
  when current; on Windows "Updates when 2 threads finish" while the update waits, its button "Pause and update"
  (`when: 'now'`); the rest behind one row, "7 more you can install", whose sheet offers Install where that window may
  ask (`providers.install`) and the maker gives an installer for that platform, else the command behind Copy; an app
  installed leaves the sheet); `UserServers` ("Your MCP servers", `userServers.get` and `userServers.set`: a row per
  stdio server his agent apps' config names on that computer, the apps that name it under its name (never its command line), and one menu of that computer's
  code workspaces with Every workspace over them, whose words are "Every workspace", "Off", the one workspace's name or
  "3 workspaces"; every write's answer is kept as it comes and a write whose answer was lost reads the computer again,
  now and at every open of its link until a read started after that write answers, since the computer may have taken it; a server whose program the computer lacks says
  "Not on the box" and offers nothing; None where the
  setup names no such server; absent on a Docket from before the method; docs/box.md "His own MCP servers: which
  threads start one"); `SignIns` ("Who can sign in to <computer>":
  keys, browsers signed in and waiting sign-in links in one list, the links first, then by kind and name, a find field
  past eight; each device's line its kind, what it may do in the plan's words (`mayInLine` in `words.ts`) and when it was
  last used; Remove… asks first and says when it is the last device that can manage the computer; Cancel the link acts
  at once; Add… calls `openAddComputer({ way: "device", computer })`, offered only once the list was read; a key that
  may not read it sees the heading and "Listed on a computer that manages the box"); `Advanced` (a `Fold`: Let other
  devices reach <computer>, Port and Web address, which ask first where the page reaches the computer through that
  listener (`travelsThrough`: every page but this Mac's own Sharing); Name, a field that writes the computer itself
  (`host.name.get`, `host.name.set` with `null` for its default, the default shown as the placeholder; no row for a
  key that may not set it, nor for an older computer that does not know the method); Computer ID behind Copy).
- **Another computer's page** (`computer:<environmentId>`, `ComputerPage.tsx` `OtherComputerPage`): the line under the
  title is `ComputerLine` (connected, where; offline, when last seen, with Retry on the title line; a key it no
  longer takes, Sign in again…; a key that may not change it adds "Its settings are changed from a computer that
  manages the box."; and, on a line of its own in amber, "Another computer is using this computer's identity." while
  that computer's `doctor.get` says its id is shared: `IdentityLine`, `useIdentityShared`, with no press; the fixture
  is the page `computer-box-identity`; docs/agents/several-computers.md). The page's first read (`admission.get`, any key) stands for the computer: while it is out the
  title line and the version are bones; failed, the page's head says "The box did not answer." once with Retry
  (`ReadFailure`), its title line claims no connection, and only On this Mac stays. Threads and Sharing are held the
  same way by `ComputerGate` (computers/read.tsx): one line for a silent computer, no section under it. A section of
  these pages whose only body is a read that failed draws nothing (`HIDES_EMPTY`). Then Docket <version> and how far
  behind, with Update… (`computers/update.ts`: a button's bone while its deploy status is read; the press reads how
  many threads run there, then asks: it restarts, they pause about a minute, or "Running threads may pause about a
  minute." when that read fails) and the update's log; a Mac or a PC whose facts carry its updater (D2) says its
  updater's line there instead ("Ready to install 1.0.N", or in red why the last install failed), its Update… sends
  `host.update`, and Update when idle (`pc.updateIdle`) sits under it; Threads on <computer>; Agent apps; Ready for work (`here.ready`, `pc.ready`, `computers/Ready.tsx`: a row a
  check of `host.readiness` not yet ready, its `StatusMark` and one line, its fix the row's one press where this key may
  send it (`useFixPress`, shared with the setup checklist's rows in `SetupRun.tsx`, whose Setup section, `pc.setupRun`,
  sits above while a setup runs: pc-setup.md "A row's fix"); what is ready behind one open row, "N checks ready" (`here.readyAll`, `pc.readyAll`), whose sheet lists it;
  none for a key that may not read it; several-computers.md "Ready for work"); Your MCP servers; Who can sign in (this
  window's own key, by its socket's hello, leads its line with "This Mac" ("This browser" at /ui) in its kind word's
  place, "This browser, manages the box, used just now", and its Remove…
  says this Mac loses the computer until it signs in again); Work, under its heading, "Work on the box", read of the
  computer itself (`work.get`: bones until it answers, then On or Off as the `work` push keeps it; out of reach, "On
  when last seen" from the last answer, kept in `docket.settings.workSeen`, or no state), opening the Work page at its
  switch (`work.on`), the switch's one home; Set up from this Mac for a computer set up with a link (`SetUpHere.tsx`:
  what it was given with Stop… or Start, its kind with Change…, for an `own` computer "Starts threads on this Mac"
  (`pc.setupOpen`) and "Watches this Mac's screen" (`pc.setupWatch`, `devices.setWatch`), then "This Mac's setup of it" with Remove…; its shape held while read, a
  failure said with Retry); Expected times (`ExpectedTimes.tsx`, row `pc.times`: how good that computer's times have been, one table
  of `reportTable`'s rows, a column for the 7 days and one for the 30, from one `eta.report` read as the page opens, bones while it is read, no section for a computer
  that does not answer the method; docs/agents/etas.md "The report"); Sync (`pc.sync`, `SyncSection` in
  surfaces/computers/SyncView.tsx): its sync in one line (`syncRowWords`) from the box's `sync.status`, opening the
  Computers place's Sync view, absent for a computer the box keeps no record of; Permissions (surfaces/computers/
  Permissions.tsx, `lib/permissions.ts`), drawn from what this window holds and asking the computer nothing: Kind
  (`pc.kind`, words from the box's host list, "Managed by Purdue", "Holds a full key"; in Set up from this Mac instead
  where this window set it up), What <computer> may do (`pc.mayDo`) and What your other computers may do to it
  (`pc.othersDo`), a line per set of computers from `mayAct`, May be watched from my other computers (`pc.watch`: its own
  switch, set on it, or "Never" for a kind that is never watched; on the giver, that his own computers watch it only
  once he turns each on there), and What <computer> may do on this Mac (`pc.may`,
  the sheet); Load; Advanced; On this Mac: Addresses this Mac tries (`RoutesDialog`), held in their shape and
  said once with Retry on a failure ("This Mac did not answer."), and "This Mac's link to the box" with Forget… (asks first; this Mac drops its link and the
  computer still lets it in until removed there). At /ui the one computer is the one serving the page: no version and
  no On this Mac.
- **Windows VM** (`winvm`, `Winvm.tsx`): the computer the list names (`useWinvmKnown`, mounted by SettingsView and by the VM's page, asks
  each computer with Work on and tells the list `vmOn`, so the row sits under that computer). Windows with its one
  press; Sleeps after; Screen size (Fits my window, or a size; Fits my window where live resize is off asks first and
  turns it on, saving first and asking for the restart only once the save landed); Picture quality; Restore points, a
  dialog where Go back… and Delete… ask first. While its state is read it stands in as many rows as will land. The
  display settings are their own read: their rows hold a select's bone while it is out; a failure keeps the wait's
  shape (Screen size, and Picture quality on live resize, with nothing at their ends) and says one red line with its own
  Retry under them, also when a read again fails over values already shown. Each select has its save mark (`useSaved`);
  a refused change goes back to the value last confirmed, its reason on its own row (a refused press's on the Windows
  row), and a read again does not clear it. Fits my window on a machine without live resize stays saving until the
  machine's state says how the upgrade ended, watched by a store that outlives the page (`computers/winvmUpgrade.ts`):
  Saved only when that end is awake, with no error, on the live-resize display (a read on reopen that finds it so
  settles it, though every step was missed); refused, or any other end, the size that stood is written back, and Screen
  size's row says so, also on a page opened again later. Under Screen size, one line with Retry says what is left: an
  end this window cannot confirm (Retry reads the machine again), or a size the computer would not put back (Retry
  writes it again). Screen size takes no pick while the upgrade is unresolved (running, unconfirmed, or the old size
  not back), and from the Fits my window confirm through its save before the watch begins (`holdForUpgrade`), so its
  rollback never writes over a newer pick; a read's reply that lands after the watch settled is ignored. When a display
  read again fails over values shown, they say "As last read" and both selects are held until a fresh read answers,
  so no upgrade starts from a size that may not stand. One rule covers the page's three selects: while a write or a
  read a select's value depends on is out (its own save, the machine's state for Sleeps after, the display read for
  the other two, which also read whether live resize is on from the machine's state), it takes no new pick, and its
  own pending pick stays on screen until its save answers; on a reconnect all three wait for both the state and the
  display. The handler refuses at once; a hold in flight (a save or a read out now) is drawn disabled only once it has
  lasted (`useHeldLook`), so a fast save never flashes the row, and a standing hold (a failed read, values as last read,
  an upgrade left unresolved) is drawn at once. A failed state read again over a state shown is a line with Retry under
  the Windows row, whose state then reads "as last read" with its verb (Set up, Wake, Sleep) held, and Restore points
  makes and uses no point; a `work.winvm` push answers it. The verb also waits while the state is being read again. The hold through Fits my window's confirm draws no Saving mark; the save's mark starts with its write. Its sign-ins and its
  edition's end are Connections' rows alone. The Work page no longer has it.

The preview (`SettingsPages.preview.tsx`) answers per computer: `<environment id>:<method>` answers first, a fixture
sets each computer's link (`statuses`: open with an admin hello, offline, or a key's caps), and the fixtures
`computer-box`, `computer-box-offline`, `computer-box-key`, `computer-pc`, `computer-mini`, `here`, `sharing`, `sharing-may`,
`publish`, `publish-running` and `winvm` are the pictures.

## The pages: Everywhere

One set each, kept on the box and read by every computer (docs/box.md "Orchestration rules and thread defaults: one
copy, on the box"). The line under the title says where, from the `home` the page's own store answered
(`everyLine` in `lib/settingsHome.ts`): "Saved on the box, for every computer."; the box out of reach, "The box is
offline. These are as last saved." with every control held and every act that cannot work (Add…, New skill…, Add
rule…, a row's ⋯, Docket's defaults) not offered; no `home`, so this computer keeps its own copy, "Saved on this
Mac."; before the store answers, or when it could not, "For every computer.", so the line never comes or goes. The
box is named as this window names it (`useComputerNames`, matched by the name the store gave). A page tells the frame
its home with `usePublishHome` (`lib/settings/pageHome.ts`), and `HomeLine` (`parts/HomeLine.tsx`) draws it where
`SettingsView` puts a page's line, so nothing is read twice. A page's loading state stands every section under its
heading in its rows' shape, and a failed read is one red line with one Retry. Every control saves at once through `useSaved`; a set saved
whole (New threads, Builds from plans, Reviews) shows the change through `useDraft` (`parts/useDraft.ts`) and puts back
the set the computer last confirmed on a refusal.

- **New threads** (`ThreadDefaults.tsx`, page `defaults`; `chrome/ThreadDefaultsDialog.tsx`,
  `chrome/PlanSettingsFields.tsx`). Start with: Agent app, Model ("Default" is the app's own), Effort (only for a
  model with a ladder), Access with its level's line (`lib/settings/access.ts`; choosing Full access asks first),
  Linked projects start on (with two or more computers), "Different in N places", an open row listing the jobs and
  workspaces with a set of their own, opening a dialog with Use New threads beside each; last, while a set is stored,
  Docket's defaults with Use…, asking first. Last on the page, Report to Docket → Master (`ReportTo.tsx`,
  `defaults.reportTo`): the master that takes a message sent as a report, by name and computer, with Change… opening
  the picker over the masters ([send-to-thread.md](send-to-thread.md)); the pick rides the same set, so Docket's
  defaults clears it and the next report asks. Computers (`ComputersSection`, read with `hosts.get`, written with `hosts.set`,
  kept on the box; drawn only once the box names two or more computers to order, so nothing while it reads or after
  a failed read): Order of computers (`defaults.computerOrder`), an open row listing them in his order, opening
  `ComputerOrderDialog.tsx`, a list he drags (`useSortable`) or moves by ⌥↑ and ⌥↓ with the keyboard kept on the row,
  ↑ and ↓ moving between rows, an offline computer dimmed and said, Save once the order changed and a refusal kept in
  the dialog (its line: "A batch's builds go to the first with room, a Mac thread to the first Mac online."). With no
  order of his own the row lists the order the app uses (`hosts.get`'s `defaultOrder`, placement.ts), never the
  names' order. Balance across my computers (`defaults.balance`, `hosts.balance`), a switch, on until he turns it off,
  "A batch's builds and research start on the first computer with room." (several-computers.md "Placement by load"); each row
  writes only what it changed, laid on the newest set, so a change made while another saves undoes nothing; Releases run on (`defaults.releaseMac`, with a Mac to choose), a select of "Any Mac" and the Macs. A key
  that may not write them reads the words alone; the box out of reach holds both
  ([several-computers.md](several-computers.md) "The order of computers"). When both of the page's reads fail, one line (`ReadFailure`) says so, naming the
  computer, with no heading over it and nothing under it, and its Retry asks both. Use New threads (the dialog's footer
  and each row of "Different in N places") is offered only to a key that may write that place's set, waits for the set
  it would bring (a button-shaped bone, else that computer's failure with Retry), and asks first whenever that set is
  Full access. It asks the computer that keeps the set (the `home` a follower names), matched by name to exactly one
  linked computer (`homeEnvironmentId`); a keeper it cannot match (renamed, never linked, two of one name) leaves the
  set unknown, so it asks first then too. After the clear the store drops the place's entry, guessing nothing from a
  cached global set or Docket's defaults, and reads it again (`saveDefaults`). Every summary of the place (its dialog,
  the places list, `parts/StartSetRow.tsx` on a job's and a workspace's page) waits, then shows the set that came back
  or the read's failure with Retry, also after the dialog closes. An open dialog stays open meanwhile. A refresh that
  fails over a held set (`defaultsStale`, `useThreadDefaultsStale`) keeps the values, marked "As last read" over New
  threads' rows and the place dialog's and "(as last read)" after the summary on a job's or a workspace's page, under
  the failure with Retry (fixtures `defaults-stale`, `workspace-stale`). Such a set takes no change until a fresh read
  answers: its controls, Docket's defaults and Use New threads are held (Change… on a job's or workspace's page still
  opens the dialog to look and retry). A change then sends only the fields chosen, laid on the newest set held
  (`onLatest`), so an old Access is never written over a newer one. One rule holds a
  set's interleavings: while any save of the set is out (a pick, Docket's defaults, Use New threads from its press
  through its check, confirm and clear), every control of it is held and the pending pick stays on screen
  (`useDraft`'s `busy`; New threads, a place's dialog, Reviews, Builds from plans, and Subagents' own count of writes
  out, the Models sheet and the rule dialog's fields during Save and Delete included). The hold refuses a pick at once
  in the handler, but the controls are drawn held only once it has lasted 150 ms (`parts/useHeldLook.ts`), so a fast
  save never flashes the page; a blocked set (its home out of reach, or as last read) is drawn held at once. A refusal
  puts back the set the last good save sent (`useDraft`'s `accepted`), else the confirmed one. Use New threads' hold is
  kept by computer and place (`presses` in ThreadDefaultsDialog.tsx), not by the row or dialog that pressed it, so a
  close and reopen of any editor of the place keeps it; its button spins from 150 ms of the press through the check
  and the clear (never while the confirm is open), and the places dialog's row keeps only its Saved check. Reviews
  says a later read's failure over the set it holds as New threads does (`parts/LastRead.tsx`: "As last read",
  Retry, the set held). Subagents' rule dialog cannot be closed during Save or Delete (`Modal`'s `busy`); the model
  catalog's late answer still fills the row and the sheet (the deadline only says the wait); a failed catalog is the
  Models row's red line with Retry, and a rule row's model words are a bone while it loads. After a
  clear the rows wait as bones for the re-read. Saves are still queued per set (`queueDefaults`) for two editors of
  one set. The store drops a read asked before a write to its scope when it lands after (`defaultsWrites`), so an
  older answer, or its failure, never replaces a saved set. "Different in N places" counts confirmed answers alone
  ("Different in 1 confirmed place" once any place is as last read, "at least" only for places never heard from); with
  none confirmed the count is left open ("Different in places"), and with none known to differ there is no row. It
  names last-read places once ("As last read: …");
  the dialog's list marks each "(as last read)", with its failure and Retry, and holds its Use New threads. In a dialog
  narrower than 22rem, a place's row puts Use New threads under its name and set. A key that
  may only read sees each value in words (`ValueWords`, the size and tone Away and Digest use) and one `ManagedLine`
  first, above the first section, as on Reviews and Subagents. "Different in N places" holds its shape while places are read and, when a computer did not answer, says
  "at least N" and names the places not heard from. Builds from plans: Start the build when a plan is done, Archive
  the plan's thread once the build starts, Build model (a searchable list, `ChoiceCombobox`), Build effort, Build
  context. A job's or a workspace's own set has one editor, `ThreadDefaultsDialog` (`workspace`, `onClose`): its rows
  save as they change, its footer has Use New threads while the place keeps a set, else "Same as New threads", and
  Done. The Work page's `JobThreadsDialog` draws a job's set with `ThreadDefaultsEditor workspaceId`.
  The dead "settings.json hooks" switch is gone, and `docket.claudeHooks` is one of the keys cleared at boot
  (`RETIRED_KEYS`, lib/appearance.ts).
- **Reviews** (`surfaces/ReviewSettings.tsx`, `chrome/ReviewFields.tsx`). Review before merge; while on: Review model
  (a searchable list grouped by agent app), Effort, Stop the merge for, Wait at most ("Past it the merge goes ahead
  unreviewed", a field that commits on Enter or blur), and "Different in N projects", asked of each code project's
  own computer (`review.get` per project), shown with Reviews off too, opening a dialog of them, each row opening its
  project sheet; each project read has the house's deadline, the row holds its shape while they are out, a computer
  that did not answer leaves the count "at least N" with the projects not heard from named and its failure at the
  page's head, and a project is read again when its sheet closes. The project
  sheet draws the same fields (`compact`) under its own Save. The open row says which projects have reviews off ("settings-2
  has reviews off") and which keep their own review model; each of the dialog's rows says the same.
  Under them his kinds of review ([reviews.md](reviews.md) "Settings → Reviews", `surfaces/settings/reviews/`):
  Kinds of review, a row a kind opening its dialog, with New kind…; Kind of work, a select a kind of work that
  saves as it changes; Workspaces and projects, an open row naming the places that differ. The book is one value on
  the box (`reviewRecipes.get`/`.set`, rulesSync's `recipes` kind), held while the box is away, words for a key
  that may not write it, and saved by his press alone.
- **Subagents** (`Orchestration.tsx`, page `orchestration`; `chrome/OrchestrationRules.tsx`). The lead thread: Gives
  its agents (Everything, Everything but small tasks; a set saved as `free` keeps that value by its own name), May edit
  files itself, May run commands itself, Checks its agents' work, Retries with a stronger model, Gives each agent its
  own checkout. Limits, "For each thread." once under the heading: Agents at once, Agents in all ("No limit" for
  none). Models: Models agents may run on, "N of M allowed", opening a `Sheet` with a find field past eight, one table
  grouped by agent app (each app by its own name, "Claude Code"), Who may start it (Everyone, Lead threads only, Off)
  and the lowest and highest effort, each model's save under its name. Which model gets which work: the rules in order,
  each opening its dialog (When the task is, Agent app, Model, Effort, Use this rule; Delete… asks first; a refused
  save keeps the dialog open with the reason), Add rule… at the heading's end, and each row's ⋯ with Move up and Move
  down, since the first rule that fits decides (a lone rule's row ends in its chevron). Last on the page, while a set is
  stored, Docket's defaults with Use…, asking first (it deletes every rule). A code workspace's own set is the same
  editor whose last row is its own set with Use Subagents….
- **Away** (`Away.tsx`, page `away`). All workspaces (on only while every one is; `away.all`) and, while only some are away, the
  workspaces that are, each with a switch that turns that one off (the list `away.spaces`); each on the one store
  the rail reads (`lib/away.ts`), so a flip on the page is what the rail shows, with one `away.set`, sent by the page
  itself (`flipAway`) so a refusal's reason is the row's red line. The page asks
  `away.get` itself, so it shows bones before an answer and the one line with Retry after a failure, never Off; a key
  that may not approve sees On or Off as words; the switches' line names the computers it holds for. A refusal puts the
  switch back with the store's own toast. Last time away, once a stretch away has ended: "Ended 6:40 PM, 3 decisions
  made for you", every computer's tally, opening Back from Away's list (`chrome/AwayReviewDialog.tsx`); a stretch with
  no decisions says so and opens nothing.
- **Add-ons** and **Skills** (`addons/AddonsPage.tsx`, `skills/SkillsPage.tsx`; docs/LAYOUT.md "Settings → Add-ons and
  Skills"). One list each, a find field past eight rows (`ListFilter`); the dialogs say the glossary's words (Connects
  by, Secret names, Request header names, Name for the sign-in token, Computers; Agent apps on a skill) and "Where"
  names the store ("Every workspace, on the box"); Sign out… and the key dialog's Clear all… ask first. A row says its
  state in the house's words ("Connected", "Not connected" with the host's reason minus its lead, `failedReason`,
  "Needs a key", "Sign in needed"), then "key saved" or "sign-in saved" (what the host holds, never a second live
  state), never a secret's or a header's name; a row for every workspace says no scope (a workspace's own row names it);
  Off is the switch's to say. A skill's description takes two lines before it is cut. A key that
  may not write (`addons.set`, `skills.set` need admin) sees the list with no switch, ⋯ or verb and one `ManagedLine`.
  Search finds an add-on or a skill by name (`addonNames`, `skillNames` in each page's store hook, `searchNames` in
  `parts/searchNames.ts`): the page sets them as it reads, and search asks once, inside Settings.
- **Sync** is no page of Settings: its two switches are cells' choices in the Computers place's Sync view
  (docs/DESIGN.md "Computers", "Sync"; surfaces/computers/SyncView.tsx). A cell sets the computer's sync option on the
  box (`sync.policy.set`), and for agent settings and memory, whose own switch on that computer kept the leg off, turns
  that switch on too (`harness.settings.set`, `memory.settings.set` over its link; agent settings ask first). The giver's
  held agent settings are Take in his own row's Agent settings cell (`harness.take`); the conflict copies open from a
  Memory cell in conflict (`memory.status` of that computer; Reveal only for this one). `shell.openSettings("sync")`
  opens the view; a page kept as `sync` reads as Threads on this Mac. Search finds the old names on each computer's
  Sync row (`pc.sync`). several-computers.md "One status a kind" and "Sync options".
- **AI accounts** (page `accounts`). The Accounts page (`@aliax/pages`, DOCKET's) in its own chunk, changed in nothing,
  and after it, in its column, one open row, "LifeOS, Office and Google sign-ins", to Connections
  (`AccountsFoot.tsx`), while some computer has Work on. In One Docket a section Masters follows it with one row, Your ways (`Ways.tsx`, `defaults.ways`, need `oneDocket`): it opens his playbook page and holds none of its values (master-playbook.md "His page in the window").

## The pages: Work

Work's own pages, shown while some computer has Work on; the Work page stays while Work is off everywhere. Each
loads from a chunk of Work's (`work-settings`, `work-digest`, `work-mail-settings`, `work-settings-files`,
`work-connections`); nothing of Work rides the entry chunk. Their fixtures are in `SettingsPages.preview.tsx`
(`work-off`, `work`, `work-given`, `work-grants`, `work-tools`, `work-confirm`, `digest`, `digest-given`, `mail`,
`mail-loading`, `mail-down`, `files`, `files-guests`, `connections`, `connections-loading`, `connections-refused`),
each page in `GUARDED_PAGES` and each file in `WORDED_FILES`.

- **Setup**, titled Work (`surfaces/settings/Work.tsx`; the rest in `work/shell/WorkPage.tsx`). Work is on for
  (`work.on`): one row per computer this window reaches, by its one name, with its own switch (a computer's own page's
  "Work on <computer>" row lands on that computer's row, `workOnRow` in lib/workSwitch.ts, found by the reveal through
  `data-setting-row`), which stands only once that computer has answered `work.get` on this page (a bone
  meanwhile; reads that failed are one line over the rows with one Retry). A press writes `work.set` to that computer and no other (Work.dom.test.tsx presses every
  control on the page and counts the computers each press wrote); off asks first (`workOffAsk`: "The Outbox, Work
  Chats and its jobs leave the list on every device. Nothing is deleted"). A computer the key may not switch shows On
  or Off in words and who can ("Changed from a computer that manages PURDUE-LT"); one not linked now says Offline.
  Then, while Work is on somewhere: Access for each job's new threads (`JobsAccess`), one open row per job (its dot,
  its name, its computer when the jobs sit on more than one; the level most jobs share is said once with its line
  under the heading, only a job on another level says its own, `lib/settings/access.ts`; while the sets are read the
  heading's line is one bone and no row draws a line; a read that failed, a first one or a refresh over a held answer
  (the catalog's `defaultsStale`), is one line with one Retry, a job with nothing held draws no row) opening the same
  New threads dialog a job's page opens (`chrome/ThreadDefaultsDialog.tsx`). A computer's own page draws its jobs the
  same way (`pc.jobs`, `JobsAccess computer=…` through the Work page's chunk). Without asking you: Things threads may send on their
  own, the standing grants in a sheet (`work/shell/WorkPageSends.tsx` `GrantsRow`: read from and removed through
  `work/outbox/store.ts`, each from the computer that holds it; a find field past eight; "A grant is made from a held
  item's More ways to send." in its footer, beside Open the Outbox); What each add-on's tools may do, a sheet of each computer's `work.outbox.rules`
  with Runs, Waits for you or Off per tool (a tool not chosen for shows Waits for you, which is what the host does
  with it, and says "Not chosen yet"), each written to its own computer by `work.outbox.setRules` (the phone had
  this alone); While you are away, an open row to Away at `away.all` that says where the jobs stand. Travel: Start addresses, a dialog listing Home
  and each job (`work/clashes/StartPlaces.tsx`), each place opening its own. On this Mac: New jobs are made on, with
  two or more computers on (`work.home.v1`, this window's). The read-only Sectors list is gone.
- **Digest** (`work/digest/SettingsSection.tsx`). One set for every computer with Work on, by design, as the page's
  line says, and its first section's line names them ("Kept the same on the box and this Mac"): a change is written to
  each, and those that refused are named under the row. The day's digest: Arrives at, a select of quarter hours in
  12-hour words (`timeChoices`, `clock12`), with the zone it follows under it (`zoneWords`: "this Mac's" where it is
  this window's zone; the host keeps the zone of the desktop he used last, not which desktop). Tell me about: Things
  waiting for me, Routine results, Messages and mail, Meetings. Open the digest stands on the title line. A row moves
  at once and goes back when every computer refuses; a key that may set none sees the values in words and who can.
- **Mail** (`work/mail/MailSettingsSection.tsx`). Mail's settings drawn through `PageSection` and `PageRow` over
  work-kit's mail client (`useMailClient`'s settings hooks), on the LifeOS session of the computer new jobs are made
  on: Writing (New mail goes from, Replies go to, Undo send), Reading (Pictures from the web; Pictures always show
  from, a dialog of senders while pictures ask; List rows; Mark as read), Signatures (each opens a dialog with
  work-kit's `MailEditor`; Delete… asks first; New signature… on the heading), Accounts (each opens a dialog: Name,
  Job, the signature each address takes, Notify me, One-time codes, Bots may sort this mailbox; a mailbox LifeOS hosts
  adds its addresses and Close mailbox…; its row names signatures in quotes, `accountWords`), Notifications (each
  mailbox's notices, Snoozed mail that returns), Views (`MailViewSettings.tsx`), Addresses and New mailbox… while
  LifeOS hosts his domains (`MailHostSettings.tsx`); docs/agents/work-mail.md "Settings". Without asking you: the
  same grants sheet the Work page opens. A down session is the page's one line (`LifeosLine`). work-kit's own
  settings screen stays LifeOS's.
- **Files** (`work/shell/WorkPageFiles.tsx`, the sections in `work/office/TeamsFilesRow.tsx`). Folders on
  <computer>: a section per desktop computer with Work on, and Folders in the Windows VM for a computer that keeps
  one (`vm`: the guest's libraries). Only that computer's own window changes its list; another's rows are words with
  "Changed in Docket on <computer>". Every row's one control is its switch; the heading's line says what on means and
  where most libraries' Office files open, a library that differs saying its own; a library's row opens a dialog for
  where its files open and its web link; a folder he added leaves the list from its ⋯ menu (Stop listing); Add
  folder… on the heading; a find field past eight. Guests: Shared with guests, "3 links. The next ends Dec 2" (a
  failed read is its line with Retry on the row), the list in a sheet with a find field, each live link's ⋯ menu
  holding Replace address… and Revoke…, both asking first, an ended one saying Revoked or Ended
  (`work/guests/GuestLinksSection.tsx`); then Guest sign-in (`files.signin`, `work/guests/GuestSignin.tsx`), "Off",
  "Google" or "Google and Microsoft", drawn only where a Work computer names a redirect address
  (`work.guests.signin.get`: one that serves guest pages on their own origin, to a window that may manage it). Its
  dialog: the Redirect address with Copy, then Google and Microsoft, each a Client ID and a Client secret; a kept
  secret is never read back and shows as "Saved"; Save sends only a way that changed (`work.guests.signin.set`), one
  at a time, a field's refusal under it, the computer's own in the dialog's line; a way that saved before another
  was refused is kept as saved there and then (its secret leaves the field, which says Saved), so a retry sends only
  the one refused; an emptied Client ID turns the way off, asked first ("Turn off Google sign-in?": its secret is
  deleted); a changed Client ID needs its own secret ("Paste the client secret too."), whatever is kept for the old
  one. The dialog is one computer's: it opens on the computer and the redirect address the row showed at that press,
  and closes, sending nothing, if a later read names another computer or another address. The row is in the map with no `needs` mark: none of the map's needs says "a computer serves guest pages
  on their own origin", as `files.vm` has none for "a computer keeps a VM"
  (docs/agents/work-guests.md "Sign-in"). On this Mac: Word files save to
  Teams (`tc.work.wordSave`).
- **Connections** (`work/connections/`, docs/agents/work-connections.md). A page of states and fixes per computer; the
  heading over computers that could not be checked reads Computers, and the Windows VM's row stands under it. With
  two computers listed a LifeOS row names its computer in its title ("LifeOS on this Mac") and its line says the state
  alone ("Not signed in"). A date says whose end it is (`lapseWords`: Licence ends, Sign-in ends); a fix that opens a
  dialog or asks first ends in "…" (`fixLabel`). A sign-out asks first, naming what stops working
  until the next sign-in (`signOutAsk`); a paired Office add-in's Remove… asks first (`work/office/AddinRow.tsx`); a
  shell command a computer puts in a row's line rides Copy the fix (`commandOf`). A computer may send a fix to
  `settings:work`, `settings:remote`, `settings:connections`, `settings:files` and `settings:winvm` (`HEALTH_PAGES`,
  src/shared/work/health.ts); a Teams folder that is gone sends its Edit to Files.

## The pages: jobs, workspaces, Archive

A job and a code workspace each have a page (`ws:<id>`); its line says where it is, "Purdue, on the box" or
"~/work/temp-code, on the box" (`workspaceLine` in `surfaces/SettingsView.tsx`, the computer as it reads mid-line).
Every row on them changes that job or workspace alone, on its own computer.

- **A job** (`WorkWorkspacePage`, `work/shell/JobSettings.tsx`, in Work's chunk). Computers its threads may use:
  one row per Mac or Windows computer by its one name (`jobDesktopName` in `lib/settings/jobComputers.ts`, the same
  in a Mac window, a linked window and the box's web page), a switch each (`work.workspace.set {mayUseDesktop}`, host
  ids). Where the job allows a computer that itself refuses the job's computer (that computer's Files and commands
  for it are Off: this Mac's own from `macBridge.policy.get`, another linked computer's from its
  `macBridge.activity` where the key may read it; one this window has no link to says nothing), an amber line under
  the row names the machine, under "Allowed for this job" (the switch's own state): this Mac's ends in Open Sharing
  (Sharing with what the job's computer may do on this Mac open over it), another's says to change it on that
  computer. The page hangs on one read (`useJobRead`: the job's settings, the desktops its computer knows, this
  machine's host id), and on this computer having said its name (`useOwnComputerNamed`): until then every section
  stands as its heading and its rows' shape; refused, it is one `ReadFailure` naming the computer ("The box did not
  answer.") with one Retry, and nothing under it: no heading, no bones. Then Windows VM (where the job's computer has one) and Copy Teams files to
  <computer> (`TeamsCopyRow`; off asks first, it deletes the copies). New threads: Model and access, "Set for this
  job: …" or "Same as New threads: …" with Change… opening the start set's dialog (`StartSetRow`,
  `surfaces/settings/parts/StartSetRow.tsx`). Rules and Proposed (`work/rules/HouseRules.tsx`). Writing and mail:
  Learn how I write from my sent mail (`VoiceRow`), Count sent mail as unanswered after and Draft nudges by themselves
  (`WaitingRows`, `work/mail/WaitingSection.tsx`). Every switch and select saves through `useSaved`; a refusal is put
  in his words first (`inWords`, `lib/settings/workWords.ts`). A key that may not write the job's settings reads each
  computer as "Allowed" or "Not allowed" with one line saying who can, and sees no Writing and mail. A key LifeOS could
  not make for the job is one red line at the top. Tests: `JobComputers.dom.test.tsx` (the names, the amber line,
  Open Sharing, the write), `JobSettings.dom.test.tsx`, `lib/settings/computerName.test.ts`.
- **A code workspace** (`WorkspacePage`, `surfaces/settings/Workspace.tsx`). New threads: Model and access (the same
  `StartSetRow`, "Set for this workspace: …"); Rules read before the first message, "214 words, on" or "None", Edit…
  opening `PreambleDialog` (until now only in the rail's menu). Design system: Component library (`ws.designSystem`),
the kit its UI is built from, which every prototype thread reads ("Kobra on Base UI, shown at Desktop and Phone in
Light and Dark", or "None"), Edit… or Set up… opening `DesignSystemDialog` (chrome/DesignSystemDialog.tsx): Library,
Docs, Add-on, Preview command, Sizes and Themes. Fill from the repo asks the workspace's computer
(`workspace.detectDesignSystem`) and runs once by itself when none is set; nothing is saved until Save, which checks
with `cleanDesignSystem` and sends `workspace.setDesignSystem` to the workspace's own computer (a linked workspace's
is written on its settings home by that host, which first asks a peer in reach it has not yet heard from which
workspaces it holds, so the home is never guessed); Remove… asks first; a changed draft asks before it is dropped. The
Prototypes page's design-system line opens the same dialog over that page. After each turn: Run the checks, Make a fresh build,
  Commit (`TurnPassEditor`, `chrome/TurnPassFields.tsx`; a refusal puts back what the host last confirmed). Accounts,
  one row per agent app. Build: Command and What it makes (`BuildEditor`, `chrome/rail/buildSettings.tsx`), fields
  that commit on Enter or blur. Subagents: Rules for its agents, "Same as Subagents" or "Set for this workspace",
  Change… opening the Subagents editor in a `Sheet`, whose title line holds Use Subagents… (asks first: the
  workspace's own set is deleted). Its job (`CodeWorkspaceSector`, Work's chunk, passed in as `job` while Work is on
  for its computer): Job, the LifeOS job its threads may read. Projects, a find field past eight, each an open row to
  its sheet, ending in a chevron. An agent app with no account to pick reads "Auto, no other account to pick" and opens
  AI accounts. Accounts are their own read (`useAccountsRead`, `parts/useAccountsRead.ts`): bones until the computer
  answers, then the true value, never the store's empty snapshot standing in. The page hangs on one read, After each
  turn's (`useTurnPassRead`): until it answers every section stands in its shape; refused, it is one `ReadFailure` and
  nothing under it. A key that may not change the page's admin rows (`turnpass.set`, `build.set`, `workspace.setAccounts`,
  `workspace.setPreamble`, `workspace.setDesignSystem`, `rules.set`, `defaults.set`) reads their values as words, and one line under New threads
  says who can.
- **The project sheet** (code; `ProjectSettingsBody` in `chrome/ProjectDialogs.tsx`, opened from a workspace page's
  Projects and from the rail). Each group waits for its value: After each turn and Build hold their rows' shape until
  the host answers, and a failed read is a red line with Retry, never an empty value that a Save would write. Its
  choices are `FieldRow`s like the sheet's others (`TurnPassFieldRows`). A key that may not save a group (`turnpass.set`,
  `review.set`, `plans.set`, `project.setStartOn`, `build.set`, `project.setAccounts`, all admin) reads it as words, and
  one line under the name says who can (`managedElsewhere`); the name and branch stay its own. Save writes each
  changed group on its own: one refused leaves the rest saved, and the line over the footer says which did not and
  why, then which did ("After each turn did not save: Disk full. Name saved.", `partialSaveWords`). Cancel, Escape and
  the close button ask before dropping a changed draft. Save waits until every group has answered; a group that did
  not is said at the sheet's head (the sheet keeps its own `FailuresSaidOnce` and puts `FailureLinesHere` under its
  title), its group drawing nothing, and a line over the footer says "Only what loaded is saved" (over it, so Save stays beside Cancel at any width). Groups one computer did not
  answer are one line with one Retry that asks them all. Each group's bones are drawn as its `FieldRow`s
  (`FieldBones`: no hairline; Plans two switches and three selects); Accounts read their own state
  (`useAccountsRead`), and an agent app with no account to pick says its value as words. The subtitle's path wraps after a slash, a folder's name kept whole (`PathWords`), never cut at its end.
  Use workspace setting and Use global setting sit at the end of their group's heading line. A project's account
  that follows the workspace reads "Same as the workspace (Auto)", the workspace page's word. A red line is in the house's words (`refusalWords`; DOCKET's
  `dialogErrorWords` once it lands). Tests: `chrome/ProjectDialogs.dom.test.tsx`.
- **Archive** (`surfaces/settings/Archive.tsx`). Projects (this window's archived folders, Restore and Remove…);
  Threads, asked of every computer by the page itself (`session.list {archived: true}`, each page of it), so "No
  archived threads" is said only once every computer answered none and the search covers them all; each row reads
  "<project>, <date>", and "<project>, on <computer>, <date>" only while the rows are on more than one computer. Restore
  and ⋯ stand on every row at rest; the search field stands while the lists are read and after a refusal; Retry asks
  only the computer it names again. A computer still answering holds the list's shape; one that did not answer is a
  red line naming it, with Retry, the others' threads still listed. A thread restored or deleted here leaves at once;
  one restored in another window leaves by the store's word. "Show more" past a hundred. The old "Archived in the
  sidebar" switch is gone (the sidebar's shelf keeps its own state in `docket.sessionSidebarFilters`).

## The phone

The phone's Settings (ios/TempCode/Sources/Shell/SettingsView.swift; docs/IOS-DESIGN.md wins there) keeps its pushed
inset-grouped list and takes the desktop's words, not its structure. Its root: Computers, then Work (a placeholder
row while a computer is still answering `work.get`, gone once none knows Work), Away, Notifications, Appearance, and a
plain Diagnostics row with the version under it. Away (`AwaySettingsScreen`) is a section per computer with Code
threads and, while Work is on there, Work threads: the host menu's own switches (`away.get`, `away.set`), one
computer a flip. Every settings screen says the glossary's words (Computers, Sign In Again, Forget This Computer, It
may with the key's one level checked, Effort, Stop the merge for, Learn how I write from my sent mail, Things waiting
for me, Agent settings and Agents' memory, Update…), from `SettingsWords.swift` and `HostPresentation.swift` in the
client package. Digest's footer says "One set for every computer with Work on."; the device check says "This phone".
A section still reading holds its rows' shape (`SettingsPlaceholderRows`); a computer's connection is one of the
desktop's sentences (`ConnectionSentence`), never the host's raw error; New Address… asks first.

## What Settings does not do

These wait for the owner: the settings the app keeps but shows nowhere (the plan's section 6); one Access for all
Work threads that jobs follow; a review that must finish before a merge; a desktop switch for "For Work" on a global
add-on (the host has the method, no client calls it); whether Publish belongs in Settings at all; whether the
read-only Sectors list should come back anywhere. Not built: Input Dissolve on key fields; a switch per computer for
sending agent settings (Sync has one for all); the digest's four unshown groups on Digest; "Add a job…" in the list;
a notice setting for code threads; the phone's End Show confirm; a press that turns the Windows VM's live resize off.

### Servers in One Docket

`PROJECT_SERVERS` in the settings map belongs to Pages → Project settings.
The One Docket sheet renders it directly. Classic search has no route to
this sheet. See [workspace servers](add-ons.md#workspace-servers).
`PROJECT_ONE_KIND` and `PROJECT_KEEP_THREADS` are the sheet's two switches (`JobSwitches`), kept off Classic's
search the same way. `PROJECT_HOLD_SENDS` and `PROJECT_FENCE_SERVERS` are the Servers list's two switches, drawn
with the same row under the list and kept off Classic's search too.
