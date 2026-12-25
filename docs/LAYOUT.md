# UI component plan — the primitive layout

Companion to `DESIGN.md` (tokens, motion rules). This doc decides **which
component builds each surface, and how**. Nothing here is built yet.

## Domain model

- **Workspace** — a folder/repo the user added. Sidebar top level.
- **Project** — a named line of work inside a workspace, bound to either an
  auto-created worktree or a local branch.
- **Thread** — a session inside a project. Six types: **chat**,
  **planning** (produces a plan document file), **project-plan** (the
  project-wide plan with milestones, docs/PROJECT-PLAN.md), **implementation**
  (todo-first, not chat-shaped), **research**, and the retired
  **orchestration**, whose old rows still open. Threads sit in a strip at the top of the main view. Planning
  threads hand off: ONE implementation thread is started
  *from* a plan file, which seeds its task list. A project plan hands off
  one milestone at a time, never the whole plan.
- **Later (design for it now, build later):** the app grows into an ADE
  proper — integrated terminals, a file browser, and a real editor. Nothing
  below may assume the main view only ever shows threads.

## Shell anatomy

```
┌─ titlebar ─ traffic lights ─ live chips, + ────────────── plan · agents · ⋯ · panel ─┐
│            │  the shelf: the settled chips, while there are any                      │
├────────────┬───────────────────────────────────────────────────┬─────────────────────┤
│ sidebar    │  thread view (per type)                           │ right panel         │
│            │                                                   │ Agents · Activity · │
│ workspaces │                                                   │ Computer · Changes… │
│  projects  │                                                   │ (the sections the   │
│            │  composer                                         │  thread's state has)│
│ ── foot ── │  model · context · permission row                 │                     │
└────────────┴───────────────────────────────────────────────────┴─────────────────────┘
```

- Sidebar, rail, title bar and the bottom dock sit on `bg-sidebar` (a focused
  dock takes `bg-background`); main view on `bg-background`; the one
  gray step + hairline `border-border` separates them (no shadows on docked
  chrome).
- The right side is one panel per root thread, closed by default; "The
  right side" below.

### First run

A new install opens the ordinary window, with no welcome screen or wizard:
the home's draft, set to Claude: the composer alone, under a title bar that
holds only its end group (the home has no strip). A fresh install (no saved
computers, workspaces or accounts) shows Use a setup link once, over the
window, with Skip; a setup under way opens on its steps at each launch until
done (surfaces/setup/SetupFirstRun.tsx; docs/agents/pc-setup.md). It starts empty wherever the app was launched from: no folder is
adopted as a workspace, in a dev, preview or packaged build alike. The rail
has its usual shape (the navigation group on top, Accounts and Stats in
it, then the Workspaces list; Check for updates and Settings in the foot) and adds two
rows that each leave once their step is done.
While this machine has no Claude or Codex account, the foot's first row is
"Sign in to Claude" (ChatGPT when the default harness is Codex), its glyph
in the accent, the one call to action in the window; it opens the sign-in
window, reads "Signing in…" while that runs, and gives way to the usage
meter once the account arrives. A failure is one toast, "Couldn't sign in
to Claude", with the host's line under it only when that reads as a
sentence (never an address, a path or a code), and a cancel says
nothing; a person who sends first gets a failure card that says "Not
signed in to Claude". While the Workspaces list is empty its heading has no
+ and one "Add workspace…" row stands under it, opening the folder picker
titled Add workspace (⌘O's Open Project keeps "Open project");
the first workspace takes the row's place and gives the heading its +
back. Column two at an empty home keeps its header and shows nothing under
it, so the first send fills it without moving the transcript. Removing the
last workspace returns the rail to that shape (chrome/SignInRow.tsx,
`ProjectSection` in chrome/ProjectRail.tsx, `sidebarItems` in
lib/sidebarRows.ts; fixtures `FirstRunRail` and `SignedInRail` in
chrome/Rail.fixtures.tsx).

### Window title and the dock

The window's title names what it shows (src/renderer/src/lib/windowTitle.ts,
written to `document.title` from App.tsx): a page that covers the window
alone ("Settings", "Search", "Inbox", "Notes", "Accounts", "Stats"), else the
focused thread's title ("New thread" untitled), file's name or "Terminal",
then " — " and the project's name; "TempCode" with nothing open. No app
suffix: macOS names the app already. The title bar draws no title of its own
on any platform: off macOS (Linux, the web /ui) the window's or the
browser's own title shows `document.title`, and the strip's box runs to the
end group, which reaches the bar's end. The dock badge has one meaning: the
threads that need you (an approval or a question) on every host, subagents
included, archived out; never unread, failed or plan-ready. Every window
reports the same count and the dock shows the largest (src/main/dockBadge.ts);
it bounces once when the count rises with no window focused. No dock
progress bar.

## Region by region

### Titlebar

Drag region (`titlebar-drag`), hiddenInset traffic lights; their 78px of
room is kept on macOS alone (`TrafficLightSpacer`). In deck layout
the thread strip (below) fills the bar: its live row is the bar's first
40px, and its shelf of settled threads, when it has a chip, a 32px row
under it, so the bar (`min-h-10`) grows by 32px while the scope has a
settled thread; the shelf folds in and out on `.collapsible-auto` (height
on the layout spring with a fade, keeping its last chips while it folds
away), never growing the bar in one frame. The rail and the workspace
column keep their 40px headers. With the rail collapsed beside the
workspace column (a project, the home's Chats, Work Chats), Back, Forward
and the rail toggle lead the bar's live row (`data-rail-nav` in
chrome/TitleBar.tsx), and the column's header is the window's top row, its
start keeping the traffic lights' room on macOS: its hairline and its + and
⋯ meet the live row's. With no column beside it the bar leads with the
traffic lights' room and the toggle alone. The bar's icon buttons are 28px
(`icon-sm`) beside the 28px chips, their glyphs 14px at a 1.5 stroke; a
chip's focus ring is the global outline alone.
The home (the rail's Chats: the chats outside every workspace) has no
strip: its chats are the workspace column's Chats list, so chips would say
it twice. A thread belongs to the home when it has neither a project nor a
workspace, whatever folder it runs in, on the Mac or the box (a box chat's
home directory is a folder to the Mac); only a path-only row from before ids
sits in the workspace whose folder its cwd is (`workspacePathOfSession`). Its
draft runs at the home, and its first send creates it with
`workspaceId: null`, which the host never fills from the cwd. Showing a home
thread, by a tab or the rail, moves the window to the home
(`project.followSession`), so New chat from there never drafts in the
window's last folder; a boot whose last folder the catalog does not know
opens on the home's draft. Its live row holds the thread on screen's title alone, 13px
medium foreground where the first chip's glyph would start (18px in), then
the same end group; with the home's draft on screen, the end group alone.
The title renames in place on a double-click and opens the thread's menu on
a right-click, as a chip does, and is outside the drag region only over its
words. The row stays 40px, so nothing moves between a workspace and the
home (`heading` on the header model, `HomeHeading` in
chrome/ThreadHeaderStrip.tsx).
The live row's right end is the end group: the project plan's chip when
the project has one, the agents cue while a subagent of the thread on
screen is live (the two are one control size: the quiet 24px
`ROW_CONTROL`, 12px words, the glyph 8px from them), then the ghost icon buttons, each with a `Tooltip`: for a Work thread in its own seat
Open a file beside this chat (chrome/OpenBesideButton.tsx; work-canvas.md "Open beside chat"), the ⋯
thread menu, then the panel toggle (`aria-pressed` while the right panel
is open, "Panel ⌘⇧R"; disabled with "No room: hide the sidebar ⌘B" (the key through
`keyHint`, `NO_ROOM_LABEL` and `NO_ROOM_KEY`) while the thread's row is too narrow for it), last because it is nearest the panel
it opens. The end group is right-aligned, so ⋯ and Panel keep their places
while the cues come and go. After the agents cue sits the computer cue
(chrome/ComputerCue.tsx, the same `ROW_CONTROL`), while a computer session
this desktop can draw is live in the shown thread's tree
(`useComputerCue` in lib/computerCue.ts, which reads the live rows
alone, so it needs no panel mounted and the first paint holds neither the section's reads nor the journal): the state's glyph, then "Using
TextEdit" ("Using 2 apps" with sessions in several), "Needs you" in amber
while a card waits, or "Waiting for the Mac" while a step is held. A click opens the panel on Computer and,
pressed, closes it; it is `aria-disabled` with the same "No room: hide the sidebar ⌘B"
while the row is too narrow, and its hover warms the section's chunk. The agents cue (chrome/AgentsCue.tsx) is a
quiet 24px control, the composer row's (`ROW_CONTROL`: 8px padding, 12px
muted text, the `foreground/5` hover fill), counting every subagent of the
thread's tree (by `parentId`, any depth; a master's batch threads are its
board's) that works, watches, waits or is queued. It reads left to right,
8px apart: the loudest state's glyph (waiting's amber ring when one needs
you, else working, else queued's dashed ring); one 12px mark for each
distinct provider those agents run on, 2px apart in a fixed order (Claude,
Codex, Muse, Cursor, then the rest; a Meta model under any harness draws
Meta's), the logos the model picker draws, at most four, then "+2"; then
the words in `tabular-nums`, "1 agent" or "3 agents", or while any waits
"1 needs you" in amber, medium weight, the loudest fact said in words. One
mark per provider, not per agent: the count already says how many, so the
marks say only which. Working spins only while the thread itself is
not running a turn (watching or idle); while its own turn runs, its tab and
working line already spin, so the cue draws working's still dot. A new
count morphs its words in place (`MorphText`) and a provider that joins
grows its mark in from a quarter on the layout spring's curve; one that
leaves goes at once, and the control never remounts. The
tooltip and the accessible name are one line, "Agents: 1 needs you, 2
working on Claude Code and Codex". A click opens the right panel on Agents and the chip takes the
panel toggle's pressed fill, which it wears whenever the open panel shows
Agents, by name or as its default (the panel reports the section it draws,
`useShownSection` in lib/rightPanel.ts); a click then closes the panel. With no room
for the panel it is disabled like the toggle, its tooltip "No room: hide the sidebar ⌘B". It shows in every view (chat, board, plan, research,
orchestration) with the panel open or closed, never on a subagent's tab,
fades in on `--dur-fast` and leaves at once. The live chips, New thread and the end group
share one 40px row box, so all of them sit on one 28px line at y 6. The
scroll arrows belong to the live row: they sit over its own box, never over
the end group. The bar's content ends 12px from the window's edge, the right
panel's inset, so Panel sits over the panel's last button. The rail-closed
stand-ins (Inbox, Notes, Go to File, New Thread, Settings) lead the end
group, ahead of the plan chip, 2px apart as its controls sit, so Panel stays
last whether the rail is open or not, each named on hover with its key
by a `Tip`, and are drawn only when there is one; the New Thread stand-in
only on the home, since everywhere else the strip's + is the bar's one New
thread. With the rail closed and no column beside the bar (no workspace and
not the home), the bar leads with a "No project" picker; beside the home's
Chats or Work Chats the column's header names the place, so the bar draws
none. The Windows controls sit flush at the bar's end, after the inset,
in the live row's 40px; a Linux window keeps the system's frame and draws
none of ours, and the /ui page's drawn ones keep the live row's 40px at the
bar's top, never stretched across the shelf.

The ⋯ menu (chrome/ThreadMenu.tsx, a `RowsMenu`) has
three groups. First a quiet line, not an item: the host's glyph and name
when the window has two or more hosts, and the thread's cost at the end in
`tabular-nums` when it is above zero; absent when it would say nothing.
Then the active thread's own rows, the same list its chip's right-click
shows (lib/threadMenu.ts, the thread's one list on every surface), with
"Move to <host>…" rows before Archive (`useThreadHost` in
chrome/ThreadHostChip.tsx). A disabled row or submenu says why in its
tooltip and accessible description, never a second line: Type "Stop or
wait for the turn to end" while the thread is live, Mac bridge "Set on the parent thread" or "Loading", a refused
move its host's reason. A row that could only be refused for good is not
drawn: Resources… shows only while the thread holds something it could
remove, and no "Move to <host>…" where the other host's key is not admin. A fact about a row rides its end as its hint, never in brackets in its label: Resources…'s count, Mac bridge's "Offline" while it is on and the Mac is away. The thread's rows include Dev server, checked
while the Dev servers pane is open (only when a host can serve the
project). A master's rows carry, right after Remove as master, New batch
thread… and Add existing thread…: the batch's add sheet and adopt dialog
(`BatchAddDialog`), so a master whose batch is empty, and so has no board,
can start its first child. Then the project: Pause all with the running count (only when
something runs that the key may pause: a host whose key may not is left out of the count and never asked,
`pauseAllWhereMay`; a failure is a toast), Show terminal (a terminal is a shell on this computer, so any key has it) while the project
has one, else New terminal with ⌃\`, Recent threads… and Archived threads…: each a `Popover` from
the ⋯ button over one list body (`ThreadListPopover`, in the dialogs chunk, mounted only while a list is open), freshest first, a
row one 28px line of the tinted type glyph, the title and its age at the
end in 12px muted `tabular-nums`, a filter past six and one muted
"No matches" row; Recent threads… lists every settled root of the strip's
scope and a row opens it, Archived threads… restores one (Restore takes
the age's place on hover, in the same cell, so nothing moves); Escape gives focus back to ⋯. A menu row that names a type (the
thread's Type submenu, the workspace's Archive dormant rows) draws
`THREAD_MENU_ICONS`: its type's glyph in its tint. The branch is the top row
of the right panel's Changes section, not the header's.

### Sidebar

| Piece | Component | Styling |
| --- | --- | --- |
| Frame | `chrome/ProjectRail.tsx`, a flex column on `bg-sidebar` | resizable; the 40px header (traffic lights, back, forward, the toggle), the scrolling list, then the foot under one hairline. The navigation group scrolls with the workspaces, so a short window never starves the list (⌘K still reaches Search once it has scrolled away). The list keeps three rows' pitch at least (96px, `min-h-24`); in a window too short for that and the whole foot, the foot gives way and scrolls inside itself (`data-rail-foot`), its cut edges fading over 24px (`useOverflowEdges`), what it holds and its order unchanged, so the workspaces and the limits strip's Resume both stay in reach. Under a folded rail the same foot sits under the workspace column, whose thread list keeps the same 96px (`data-column-list`). The classic layout and its tab strip are gone. At the least width it folds: while the window less the rail's width and the column's would leave the thread under its 360px floor (`THREAD_MIN`; 800 − 200 − 260 = 340), the rail takes its collapsed state, his saved choice untouched, and opens again once the room is back; a press of the toggle while cramped stands until the room crosses the line again (lib/railFold.ts, `foldRail`/`unfoldRail` in stores/shell.ts). Nothing else gives way by itself |
| Row | `chrome/RailRow.tsx` (`RailRow`) | every row in the rail and the settings list: 28px, 12px horizontal padding, a 16px glyph slot only when the row has an icon or a glyph (a row with neither starts its label at the 12px inset), 8px to a 13px label that keeps at least 48px (`min-w-12`), so trailing marks never take the whole row. An item is `text-muted-foreground` at rest and `text-foreground` on hover, focus and selection; selection is `aria-current` with the `bg-sidebar-group-selected` fill (the open menu's row too), hover `bg-chrome-hover`, never a bar, border or shadow (docs/DESIGN.md "Colour": in dark these are `muted` and `foreground` 5%, as before; in light the selected and hovered group steps, so a selected row never reads as a resting card). `surface="group"` is a container: `bg-sidebar-group` at rest, `-hover` on hover, `-selected` while `aria-current` or its menu is open, the label foreground at every state, no transition on the fill. At most one trailing node (`trailingInteractive` puts a control such as a workspace's state glyph beside the row's button) and two `hoverActions`, 24px icon Buttons with their Tooltips (one `TooltipProvider`) in order at the row's end on hover (after `--delay-hover`, fading in on a wrapper so the button keeps its hover fill) and keyboard focus (a mouse click does not hold them; an open action menu keeps them and keeps the mark they cover hidden), whose presses never reach the row (beside an interactive trailing node they lie over the end of the row's button right before it, 4px from it, on the row's own fill whose first 12px fade the name out under them: the name keeps its whole room at rest and is covered, never reflowed, and a plain mark there, `trailingYield`, fades as they cover it). A Tooltip, never `title=`, and a label the row cuts (a long workspace name) is its own tooltip while it is cut (`useTruncated`); rows never animate in or out. The lists sit in an 8px inset; an icon row's glyph, a heading and a workspace name start at the same 12px inset |
| Heading | `RailHeading` in `chrome/RailRow.tsx` | 28px, 12px `font-medium` muted, sentence case, at the rows' 12px inset; "Pinned" only when pins exist, "Workspaces" ends in Add workspace (one always-visible 24px icon button) unless the list is empty, when an Add workspace… row stands under it instead, and "Working" in the foot. The navigation group has none. The rail is one `nav` named "Main" (read "Main navigation"): it holds more than workspaces. Groups are 16px apart |
| List | the navigation group, Pinned, then Workspaces (`railTopRows` in chrome/ProjectRail.tsx) | the navigation group first, one group with no heading and no gap between rows: Search (Tooltip ⌘K, selected while the search view is open), Inbox (medium while something is unseen), Masters (the desktop app only; the amber mark while a master needs him and nothing while masters only work, no count; Tooltip ⌘⇧B; opens the Masters page), Computers (always there; the working dot while a computer is driven, the amber mark while one needs him, no count; Tooltip ⌘⇧L; opens the Computers place, where each computer's block has the menu the retired Hosts row had, docs/DESIGN.md "Computers"), Mark all read (every thread on every host, and the seen floor raised, as the Threads menu's item; no selected state), Notes (selected while the Notes view is open), Chats (the home's loose chats, its trailing mark the waiting or working glyph), then Accounts and Stats in the desktop app only (at /ui their pages cannot open, so the rows are absent) |
| Workspace row | `WorkspaceRow` in `chrome/ProjectRail.tsx` on `lib/linkedRail.ts` | a container: `RailRow surface="group"`, the rows 4px apart (`gap-1`) so their fills never touch. It leads with the workspace's 16px glyph (`WorkspaceGlyph`, chrome/WorkspaceGlyph.tsx, the one glyph Search, Inbox, Notes and the folder picker draw too): the logo Customize set, else the repo's icon or its host's GitHub or GitLab mark from the workspace's host unless a mascot was picked, else the mascot (picked, or hashed from the key) in the workspace's colour; an image on the 4px radius, loaded lazily and drawn only once loaded (a data URL at once; the slot keeps its size, so the name never moves), one that fails giving way to the next; never animated, never tinted by state; a linked row reads the leader copy's look. The name (a label this window saved, else the workspace's name) follows 8px on in 13px foreground, `font-medium` while one of its threads is unread. Its trailing marks: the selected row's uncommitted lines, "+212 −48" in 12px muted `tabular-nums` (`diffWords`; green and red stay in the Changes section; only the selected row asks git, on the bulk lane, `useGitDiffStats`; the button's name adds "3 files changed, +12, -4", `workspaceRowAriaLabel`; it fades out under the hover actions, and leaves for the name in a rail under 15rem, the row being the `railrow` container, so the default 200px rail never draws it: at 11rem the name was cut to four letters), then the state's one `StatusMark` glyph in a 24px ghost button named with its word and count ("Needs you, 4 threads"; Needs you, Failed, Working, Paused, Watching, loudest first; no glyph for idle or done), whose click opens the workspace's threads in a Popover, each row led by its type's tinted glyph and a master's batch threads one step past it, and whose press never starts a drag. On hover (after `--delay-hover`, fading in on the row's fill over the name's end and the diff, right before the glyph, so the name never reflows) and keyboard focus, Pin or Unpin then ⋯ (the right-click's menu: Rename… (the workspace's own name, `workspace.rename`, in a small dialog; the folder keeps its name), Customize… (name, logo, colour and mascot in one dialog, applied on Save; the name is the same rename), Pin or Unpin, Move up and Move down (each disabled at its list's end), Reveal, Mark all read, the fleet switches, Archive, Remove…), the glyph staying where it is. Drag reorders it, a 2px accent line marks the drop; Move up and Move down are the keyboard's way to the same order. One "Workspaces" section for every host, no host headers; a workspace linked across hosts (one `linkId`) is one row led by this machine's copy, its threads, glyph, Mark all read, pin and drag spanning every copy; order, pins, recents, labels, colours and mascots keep their keys, the other copies alias to the leader's (`aliasKeys`). No shimmer on the name and no line under the row: Working names the threads. The glyph button is A2's, in `chrome/WorkspaceRowMarks.tsx` |
| Offline tint | `chrome/hostOffline.ts` | with two or more hosts, a row whose host's link is not open (a rail row: every host of it) sits at `opacity-50` with `data-host-offline`; its rows are the launch mirror's and lift when the host is back. Its menu holds the host's verbs (Rename…, Mark all read, the fleet switches, Archive, Remove…) once the link is down past the 1.5 s grace, as the line over the composer, the link's words their reason; Pin, Reveal and the order stay (`hostsHeld`, `heldRows`). A master board's row of a host that is away keeps `data-host-offline` but reads muted by its title, never by opacity, and keeps Message alone |
| Working | `RailWorking` / `RailWorkingView` in `chrome/RailWorking.tsx` on `workingRows` (lib/railWorking.ts) | the foot's first block, under its one hairline, from one row (`WORKING_MIN`; nothing else in the rail names a thread): a "Working" heading, then one RailRow per root thread on every host that needs the person, runs a turn, or finished while the window looked elsewhere and has not been looked at (`liveAgentTracker`), needs you first, then working by when the turn began, then done; archived threads and threads housed in a master's batch stay out. A row is an item: the thread's `TypeGlyph` at 12px in the 16px lead column, the title (muted, foreground while it is the thread on screen, `aria-current`), then the host glyph while the list's rows span two or more hosts and the state's `StatusMark` glyph at its end; its name is "<title>, <word>". Its tooltip leads with the whole title while the row cuts it (RailRow tells a tooltip function whether the label is cut), then says the state, what it is about and the elapsed time while it works (the word and the time as two spans, "Working 2m 12s"; `workingTipLine` is its one-line name, "Working: 2m 12s"), the project under them; the clock runs only while a working row shows. A click opens the thread. Four rows, then "N more", which opens the rest in place (a scroller at `max-h-[45vh]` with no overscroll lock of its own, so at its end a wheel moves the foot that holds it) and reads "Show less" while open |
| Foot | `RailFoot` in `chrome/ProjectRail.tsx` (`railFootRows`) | under one 1px hairline: Working when it has rows (`working`), then 16px under it the rows, in order: the sign-in row while this machine has no Claude or Codex account, the update row (the desktop app only), the Away row, Settings (Tooltip ⌘,), then the usage meter. The same foot, without Working, sits under the workspace column while the rail is collapsed (that column lists the threads), where the Go menu and the title bar's stand-ins reach Inbox and Notes. A host's boot resume is a sonner toast ("7 threads resumed after restart", the host's name under it with two or more hosts; `useBootResumeToasts`, chrome/bootResumeToasts.ts, mounted by the sidebar) |
| Update row | `chrome/UpdateRow.tsx` (`updateRowState`) | one 28px RailRow, always there in the desktop app and absent at /ui: "Check for updates" with the running version at its end in 12px muted `tabular-nums` ("1.0.307", the bare number "Update to 1.0.N" uses, which yields to the label in a rail under 15rem, so not at the default 200px, and stays in the row's name; asks the feed, as the app menu and Settings, General do), "Checking…" with the `Spinner` in the glyph slot and disabled while a check the person asked for runs (the background probes leave the row still; a press during one makes it his: Checking… from the press, and its one reply when it lands, `answerCheck`), "Updated to 1.0.N" (the check, where the rows with something to do wear the download glyph; opens What's new, ✕ dismisses), "Update to 1.0.N" (in a rail under 15rem the " to 1.0.N" yields whole, "Updated" and "Update", and stays in the row's name) or "Retry update" (installs; on hover what failed in plain words, `updateFailureWords`: "The update did not install", "The download was damaged", the feed out of reach, else "The update didn't finish", never the updater's own text; What's new as the hover action when there are notes), "Downloading" with its percentage, "Restart to update"; the glyph is the accent while there is something to do, no tinted fill |
| Away row | `AwayRow` in `chrome/AwayRow.tsx` on `lib/away.ts` | right above Settings, in both feet. The whole 28px row is one switch named "Away from computer" (`role="switch"`, `aria-checked`; Space and Enter flip it): the moon, the 13px label, and at its end a still 32×18 track (switch-track.ts). It is every workspace at once: on while all are away; a press turns all on, from none or from some, and all off once every one is. Off, the label is "Away" (the whole name is cut at the rail's default 200px) and reads muted like the foot's other rows; on, the track fills `warning`, the moon turns `warning` and the label foreground. While only some workspaces are away it reads "Some away" with the track off and the moon `warning`; there is no third label. Its context menu lists the workspaces that are away, each ticked and pressed to turn that one off; one workspace's own switch is a row of that workspace's menu (chrome/awayRows.ts). The flip shows at once and rolls back with a toast ("Couldn't change Away") when the host refuses. Its tooltip: off "Away from computer: when on, threads decide without asking you", some "Away in Atlas and Studio", on "Away since 2:14 PM". It reads this machine's host (the page's host at /ui); the Threads menu's Away in All Workspaces is the same switch, ticked while on |
| Return toast | `AwayReturn` in `chrome/AwayReturn.tsx`, mounted once with the app's toasts | when a live `away` push turns a host's Away from on to off (never the state read at a link's open, so never at boot), each host's tally that lands in the next 3 s joins one sonner toast (`away-return`): "Decided without you in 4 threads" ("in 1 thread"), with Review. No decisions anywhere, no toast. Review opens `AwayReviewDialog` (the dialogs chunk): a `Modal` "Decided while you were away", one `ItemButton` per thread, most decisions first: its `TypeGlyph`, title, `HostGlyph` with two or more hosts, and "3 decisions" muted `tabular-nums`. A click opens the thread and closes the list |
| Usage meter | `chrome/UsageMeter.tsx` on `src/shared/usageMeter.ts` (`meterFor`), the foot's last block | one 28px ghost row per provider with accounts, its own `railrow` container at the 12px inset, hovering and lit while open on `chrome-hover-ghost` (the hovered group's step in light, as the rail rows; dark holds the ghost button's 7%): the provider glyph, an 80px 4px `Progress` (56px in a rail under 15rem) of the pooled share (the mean room over every account routing could pick, each account's room its tighter of 5h and week; expired and unreported accounts left out; amber below 10%), then "in 2h" (the next refill) in 12px `text-muted-foreground`, or "Limited 3m" in `text-warning` while every account is throttled, on one line at any width; before any report an empty track and no text. A provider whose every account answered that its plan has no caps (Cursor's "no usage caps on this plan", `NO_CAPS_NOTE`) has no row; an account still unanswered, expired or whose poll failed keeps the empty track. No account name. Hover (the tooltip's delays), click or Enter opens a `Popover` to the right: the provider and "62% left", one row per usage window (5h, Week, each per-model cap) on three columns shared down the popover (the name; its refill and the share left ("62% left", as an Accounts cell says it), each right-aligned in tabular figures, so every time and share starts on one edge) with its bar under it across all three, and one muted foot line, "3 accounts with room". It moves on the `accounts` push alone |
| Settings list | `SettingsNav` in `chrome/SettingsRail.tsx` | while settings are open the rail's list is the pages as 28px RailRows under RailHeadings, then the workspaces (another host's names its host as muted trailing text; two of one name on one host each name where they sit there: the shortest end of the parent folder's path that tells them apart, "work" or "me/work", else the whole path, `workspaceHint`), and Back as the foot's one row |
| Limits strip | `chrome/LimitStrip.tsx` on `src/shared/limitStrip.ts` (`limitLinesOf`), under its provider's usage row | only while a thread is stopped on a usage limit, on any host; one block a limit at the rows' 12px inset, 4px under the row and 8px over the next, two blocks of one provider 16px apart: the title in 13px medium on 20px lines ("Fable is out until 3:10 PM"; in a narrow rail it wraps before "until", the time never breaks, and nothing is cut), under it one 12px line, "3 threads stopped" in `text-warning` while a thread waits for him and a press is drawn, else `text-muted-foreground` ("3 threads resume then" when the host resumes them all), then 8px under it the presses at the block's width, one under the other 4px apart: the first offered a `secondary` `xs` button (Resume all while the model has room, else Resume as Opus), the second a ghost on `chrome-hover-ghost`; a press that moves a part of the count says how many ("Resume 2"). No press where none would act. The usage row above leaves out a reset the strip names and draws its "Limited" muted; a provider with a stop and no account here gets a still head over its block (`StripHead`: the glyph and an empty track at the row's 28px, no button and no popover). A thread the host is already resuming has no press. Hovering the words names the accounts in a tooltip to the right. Nothing animates: the block is there or it is not |
| Workspace column | `chrome/Sidebar.tsx` | column two holds the workspace's project cards, then its loose chats and archived projects (`WorkspaceSessions`), under one 40px header (a 40px content box with its hairline under it, as the title bar's rows, so its buttons sit on the strip's y 6 line): the workspace's name (Chats at the home) in 13px medium, New thread (Tooltip ⌘N) and the workspace ⋯ menu. No tabs: files and changes are the right panel's Files and Changes sections; ⌘P still goes to a file. While the rail is collapsed the header is the column's top row (the traffic lights' room at its start on macOS; Back, Forward and the toggle are the title bar's) and the rail's foot sits under the threads. The column's own element scrolls the list (the virtualizer's scroll element, as state); across Settings and Back it keeps, per workspace, its offset (re-applied as the rows measure when the list first lays out shorter than it was, until it fits or the person scrolls), its list pages and the Chats fold, and does not replay the selection's reveal. A project card lists no thread rows of its own, only the read-only lines of `cardLines` for what needs saying; a project's threads are picked from the title bar's strip and its ⋯ menu's Recent threads…; only the Chats and Archived folds keep thread rows (a loose chat has no project to go to), each a 32px `ThreadRowView` leading with its type's tinted glyph (`TypeGlyph`, 12px in the 16px lead column) and ending in its status glyph; its subagents one step in, the lead column left empty, then the role's plain glyph. The thread rows are bare: no resting fill, `bg-chrome-hover` on hover and `bg-sidebar-group-selected` while selected; a fold's heading has no fill open or folded. A fold that follows the cards (`spaced` from `sidebarItems`, lib/sidebarRows.ts) starts 16px below them (`pt-3` on the list's 4px gap), a new group; at the home and in a workspace with no projects it starts at the top. A right-click on any thread row opens that thread's menu, and an inline rename ended by Enter or Escape gives focus back to the row's or card's ⋯ At the home the loose chats are no fold: the column's header already says Chats and holds New thread, so the rows stand under it with no heading (`headed` on the chats item); with no chat at all, the home's column is one `Empty`, "No chats" with New chat (`no-chats`), and so is an empty Work Chats column, above its archived row. |
| Project card | `ProjectCardView` / `ProjectCard` in `chrome/WorkspaceSessions.tsx` on `cardLines`, `cardCounts` and `projectCardAriaLabel` (lib/sidebarRows.ts) | one `ItemButton surface="group"` with no border or shadow, `rounded-lg`, `px-3 py-2`, on its own resting fill (`bg-sidebar-group`), `bg-sidebar-group-hover` on hover and `bg-sidebar-group-selected` while selected (`aria-current`) or pressed, 4px from the next card, never animated. A 20px line: the name always in 13px `font-medium` foreground (an unread thread says so by its own line's weight and in the card's accessible name, never by the name; a 6px dot before the time says it only while no unread line shows, its line past the page) and its last-active time in 12px muted `tabular-nums`, which gives way to ⋯ on hover and focus. A 16px branch line 2px under it: the branch glyph and the branch (else "local checkout"), then "worktree" in medium weight 4px on; a local checkout, the default, says no mode. Then 24px read-only lines in 12px, aligned under the name: each master with something to say as a block (its line with the batch's done tally, its working subagents in the fleet's words, its batch threads one step in with working as a dot, the master's line spinning while anything in the block works, since the block has one moving mark at its head, "N queued"), then the working roots (the spinner or the watching ring, the type's tinted glyph, the title, the host glyph while the column's threads span two or more hosts, the elapsed past 3 s; an implementation thread's tally and task 4px apart under it), the paused ones (the pause glyph in the lead column, "Paused" its tooltip and accessible name, and the frozen elapsed in the working lines' right-aligned tabular seat; the word is not said on the line), the unread ones (no mark, the title's weight); a thread housed in a master prints only in its block. One page of lines, then "N more" on the card's fill under them (a 28px row of 13px words laid over a 28px room the card keeps, 4px in from its sides, so it reads as the card's and is still no button inside the card's button; its label on the lines' titles at 52px from the card's edge: the 12px inset, the 12px mark and the 12px type glyph 8px apart; a thread list's "N more" is one of its 32px rows, its label on their titles at 36px). Last, a count line when there is something to count: "1 needs you" in amber and "N failed" in red with their glyphs, then "N dormant, N archived" as one muted comma run 8px on, where a fact that does not fit gives way whole, from the last, never cut to "1 do…" (a thread inside a master is never dormant), a glyph-led count 8px from the one before it; the menu's fleet switches, Pause all…, Resume all and Stop all…, act on the project and its linked copies through `requestThreadBatch` (a `projects` scope; Pause and Stop confirm), and its "Archive N dormant threads" (and the workspace menu's) counts those roots and takes each master it archives with its settled batch (lib/archiveDormant.ts, loaded when the row is picked), as a root takes its subagents, while a batch thread that still works stays, a root on the card and in the strip from then on; "No threads" for a project with none; paused is never counted. A click or Enter anywhere on it, a line included, selects the project (App's `onSelectProjectCard`); lines never open a thread. A double-click renames it in place; ⋯ and a right-click open the same menu. Its accessible name says what needs saying ("Alpha, 1 needs you, 2 working, 3 unread"). Dimmed under the offline tint when every copy's host is out of reach. The Archived fold's project rows keep `ProjectRowView`, a 32px fold, its threads one step in (16px) under its name |

**Containers and items.** A container is a workspace row in the rail and a
project card in column two: its name in 13px foreground, never a type tint,
on `sidebar-group`. A rail workspace row leads with the workspace's glyph
(its logo, repo icon or mascot: `WorkspaceGlyph`, the same in Search, Inbox,
Notes and the folder picker), then its name. Search and Notes say that
name too (`workspaceNameAt`: the label this window saved, else the
workspace's own name), and a folder's name only where no workspace is that
folder; Search finds a workspace by either. An item is a thread row anywhere (the Chats and Archived folds, the
rail's Working section, the popover): a 12px type glyph in the 16px lead
column, its title regular and muted unless unread, and no resting fill; it
is never set like a container. A Working row ends in its state's glyph.

**The project's home.** A project card's click selects the project
(`onSelectProjectCard` in App.tsx): any full-window view closes. Coming from
elsewhere, one rule picks where it lands (`landingOf`, lib/projectLanding.ts),
over the roots of every linked copy, on the host each lives on: the newest
root that is working, waiting, paused, queued or watching; else the newest
unread one (the rail's unread: settled and updated since seen, never a
thread inside a master); else the newest unarchived root at rest (idle,
done, stopped or failed); else, with nothing unarchived left, the project's
draft. Newest is by the last event, else busySince, else the last update. A
batch thread stands in for its master, which opens on its board; a subagent,
an archived thread and a thread of an archived project never count. Nothing
remembers the last thread, and an open tab gets no say: a tab still holding
an archived thread once won the landing. A click while the person is
already in the project (its tab on screen, or a linked copy's thread) moves
nothing, so a thread turning active never takes their place. The workspace
row (and the title bar's project button) and the Chats row take the same
rule; a restored window comes back
on its saved tabs, not a landing. The
project's threads are then the title bar's strip ("Thread strip" below) and
the ⋯ menu's Recent threads…, which lists every one that has settled. There
is no project page in the pane.

### Settings, looked at

`bun run ui:preview src/renderer/src/surfaces/settings/SettingsPages.preview.tsx#SettingsPagePreview --shot`
draws every Settings page over fake computers in three states: answered,
not yet answered (each section's rows in their shape) and refused (each
section's red line with Retry at its heading); `SETTINGS_PREVIEW=editor,here`
keeps those pages alone, and a fixture that opens a dialog or sheet
(`orchestration-models`, `sharing-may`, `addons-add`) is shot alone that way. `addons` and `skills` are drawn the same three ways,
and `addons-empty`, `skills-empty`, `addons-offline` and `skills-offline` show
the empty list and the home out of reach; `computer` is drawn the three
ways, and `computer-empty` and `computer-down` show no learned apps and the
service down with Try again. The dialogs are portals the static render leaves
out; their DOM tests hold them.

### Settings → this Mac's machine pages and the other computers

The Hosts page is gone. Its rows live on Threads (`here`), Sharing (`sharing`), Sync, Publish and one page per other computer
(`computer:<environmentId>`), with the Windows VM a page of its own (`winvm`); what another computer may do on this Mac is
one sheet. docs/agents/settings.md "The pages: computers" is the account (surfaces/settings/computers/).

### Settings → Computer use

This Mac's computer use (section id `computer`, in the This Mac group after
Appshots; surfaces/settings/Computer.tsx, read from this machine's own server
alone; every row named by lib/settings/map.ts). The first section, untitled:
the helper's row only while it cannot run (the `computer` push's state as a
`StatusMark`, Down with "Crashed 5 times" and Try again, Unavailable with the
host's reason), then Keep
pictures of each step (`computer.history.pictures`; off asks first, since it
deletes the kept pictures; §17.9); Let my other devices watch
(`computer.video.remote`). Each saves with the row's mark and goes back on a
refusal. Who may use this Mac's apps: Threads on this Mac, Always, then one
open row per linked computer saying what Sharing allows it (`appsWords`, from
the bridge's hosts), opening Sharing at its switch. macOS permissions: both
grants (`Permissions`, the one page that lists both), muted Granted or an
amber line with Grant… to the System Settings pane; the service's own while
it is up, else `computer.permissions`, asked on mount, every 5 s while one is
off and when the window comes back; a host that could not read them is one
red line with Retry. Apps it has learned: one row per app, those that may
take the screen first, then by name, with "May take the screen to click and
type" only where a class is at the session tier; a find field past eight; a
ghost Forget per row (one press: the next call learns again) and Forget all…
last under the rows, on the app names' edge, with two or more, which asks first. Absent at /ui and in a
window off macOS ("Available on a Mac").

### Settings → a workspace

Each code workspace has its own page (section id `ws:<workspace id>`,
surfaces/settings/Workspace.tsx; docs/agents/settings.md "The pages: jobs, workspaces, Archive"), its sections in
this order: New threads (Model and access, Change… opening the start set's dialog; Rules read before the first
message, Edit… opening `PreambleDialog`), Design system (Component library, the kit its UI is built from, "Kobra on
Base UI, shown at Desktop and Phone in Light and Dark" or "None", Edit… or Set up… opening `DesignSystemDialog`),
After each turn (Run the checks, Make a fresh build, Commit), Accounts (a
`ChoiceSelect` per routed agent app), Build (Command and What it makes, each committing on Enter or blur; the Build
rail tab's settings link opens this page, scrolls here and focuses the section, `openBuildSettings` →
`takeRequestedBuildFocus`), Subagents (Rules for its agents, Change… opening the Subagents editor for this workspace
in a sheet, Use Subagents… there asking first; the workspace menu's rules item opens the page with the sheet open,
`openOrchestrationSettings` → `takeRequestedRulesFocus`), Its job while Work is on for its computer, and Projects
(one open row per live project, a find field past eight, the accounts its threads spend from, its pins over the
workspace's, as the muted line, opening the project's settings sheet). There is no
separate Build page, and the Subagents page holds the global rules only.
The design system dialog (chrome/DesignSystemDialog.tsx) is the 576px form dialog, its subtitle "What prototype
threads in <workspace> build from": Library with Fill from the repo (`ghost`, `xs`) at its label's end, Written in
as one repo path a line in mono, Add-on and Preview command side by side (stacked under 640px), then Sizes (name,
width, ×, height) and Themes (name, Light or Dark, the address query) as lists of up to four with Add size and Add
theme at their label's end and a remove glyph a row; Remove… sits at the footer's start, only while one is set.
Opened with none set it fills from the repo once by itself, the form as bones while it reads; "Nothing in the repo
names one" is one muted line under Library. A value it cannot keep is said in red under the part it names.
Subagents, Reviews, Appshots and Archive are pages on the same frame
(`Page`, `PageSection`, `PageRow`). Subagents' Models agents may run on opens
a `Sheet` holding one flat `Table` with a group row per agent app: every
provider of the host's live `catalog.get` in its order, under its label and
mark, and every model it knows, the probed ones (Muse Code's `model/list`)
and the Meta rows under Claude and Codex included, each with its Who may
start it select and, while allowed, its effort range: two selects of one
width (`w-28`, the widest rung), so the pairs line up down the table. Under
36rem of the sheet the column heads go and each model takes two lines, its
name, then the select and the pair. The editor asks the catalog again at each mount. A provider with no
models says so in one 12px muted row that wraps ("No models until Muse Code
is installed and signed in"); a model the rules name that the
catalog lacks keeps its row, its name muted with "not on this host" 4px
after it, and its select (`staleModels`). The name cell takes what the
controls leave and no more, so a long name is cut there with its tooltip
(`TruncateTip`), never pushing the effort pair past the table's edge. An empty list is one 12px muted
line in its section. When the rules live on another host (`rules.get`'s
`home`, docs/box.md "Orchestration rules and thread defaults: one copy, on
the box") the line under the page's title says "Saved on the box, for every
computer."; while that host is offline it says so and every control is held.
New threads, Reviews, Add-ons and Skills say the same under theirs
(docs/agents/settings.md "The pages: Everywhere"). The host's answer is its link to the box at that
instant, so Subagents and New threads ask again when they open, and every page that shows
"box is offline" (those two, Add-ons, Skills) asks again every 5 s while it
does (lib/settingsHome.ts `useRecheckWhileOffline`): a read taken at launch,
before the host dialed the box, never holds the controls off.

### Settings → Add-ons and Skills

Two pages under Everywhere (section ids `addons` and `skills`,
surfaces/settings/addons/ and surfaces/settings/skills/), each one list of
every row this computer knows, sorted by name, the scope said on each row
rather than a section per scope, with a find field past eight rows. The line
under the page's title says where the one copy is kept ("Saved on the box, for
every computer.", or that the box is offline with every switch, ⋯, row and the
title line's verb held; docs/agents/settings.md "The pages: Everywhere"). Add…
and New skill… sit on the page's title line (`PageActions`). A key that may
not change them sees the rows as words, no switch, ⋯ or verb, and one line
saying who can (`ManagedLine`). A row is a `PageRow` that opens (`onOpen`):
a click on it opens Edit…, and the switch and ⋯ at its end never do.

An add-on's row: its name; its state on this host as a `StatusMark`
(`addonMark`: Signing in with the step while a sign-in runs, Off for a row
switched off, Starting, Connected with "24 tools", Failed with the host's
reason, which wraps rather than being cut, amber Needs a key or Sign in
needed with what is missing, muted Mac only or Linux only); then one comma
run 4px under it: the scope, "Macs only" or "Linux computers only" when line two
does not say so, what the grant holds ("GITHUB_TOKEN saved", "signed in",
"refreshed on box") and "written by <thread>" when a thread wrote it last; a
red line for a sign-in that failed or a change the host refused. The ⋯ holds
Edit…, Add key… (Change key… once a value is saved), Sign in… (desktop only;
Sign in again…, Cancel sign-in), Sign out… for an OAuth grant, which asks
first, then Remove…, which confirms. Until `addons.grant.list` answers the grant facts are left
out and the grant rows are off with the reason "Loading"; if it fails, one
red line under the rows says so with its own Retry.

Add… and Edit… are one form dialog of the spec's fields (Name, Description,
Where, "Every workspace, on the box" naming where the one copy is kept,
Connects by: Command or Address, the command's arguments a line each and its
Secret names, or the address and its Request header names, Sign-in: None, Key
or Sign in, which a command cannot take, Name for the sign-in token on a
command that signs in, Computers), its footer note the approval card's words
for the transport. Add key… is a password field per value, a saved one marked
"Saved" and never shown, with a quiet Clear all… at the footer's start that
asks first.

A skill's row: its name, its description on one line (cut, and whole on the
row's tooltip only while cut), then its agent apps, scope, version and the
thread that wrote it. New skill… and Edit… are one large dialog of fixed height:
the name (a new skill's only), Where and Agent apps (three checkboxes, the last
one ticked staying ticked) over the skill's files beside a CodeMirror editor
that loads with the editor chunk; from 40rem of the dialog the list is a
12rem column, under it the list sits over the editor. SKILL.md comes first; a
binary file is listed with its size and opens one muted line in the editor's
place. Closing with unsaved edits asks "Discard changes to <name>?".

### The Accounts page

The rail's Accounts row opens it (src/renderer/src/aliax/pages.tsx,
views/accounts.tsx, views/accounts/row.tsx). It is the one page on the
table width: `Page width="table"`, a 1,152px cap where the settings pages
keep 672px, so on a wide pane the usage reads across instead of down. One
section per provider, its heading with Add account (or Add key…) and the
section's ⋯ (a section with no menu keeps the ⋯'s 28px, so every add
button ends on one line); one `PageRow` per account, no cards. The title stands alone,
with no line under it, and Refresh on its line (as Stats' Reindex, the verb alone).
A list that fails to read is one red line, "Couldn't load accounts", with no
Retry of its own (Refresh on the title line is the read's one verb):
in the bones' place before any list, over the rows it keeps after. Its toasts are the page's own words, never
main's notes or errors: "One-year token saved for Main", "Couldn't make a one-year token for Main", "Couldn't
switch to Main", a convert-all's tally as one comma sentence ("2 of 3 converted, 1 needs a sign-in"); a sign-in
the person closed says nothing. A Codex or Cursor sign-in that fails says "Couldn't sign in to Codex" as the
dialog's red line, the CLI's own text (an exit code, a path) in main's log alone; Claude's sign-in keeps its
own plain lines (shared/signInWords.ts). A provider that is not installed says "Not installed"
in a row's place under its heading (`PageEmpty`). An account another host
refreshes reads "Refreshed by box" then "4m ago" muted. A usage cell's
number is the share left, as its bar fills with it ("18% left"; Rate the
same), never a bare percent. A usage cell says a
provider's note in sentence case ("Usage unavailable", the status code on
hover alone), and nothing when the state line already says why (Session
expired). A plan's facts each stay whole, so a narrow row breaks at the
commas only. While the pages' chunk loads, the window draws the
page's own `AccountsSkeleton` under its title, "Accounts" in words as Stats' is (from the light module
views/accounts/usageSkeleton.tsx), so nothing moves when the page lands;
Stats' wait is the 672px column instead (`AliaxPagesFallback`).

The rows are one container (`@container/accounts`). From 48rem of it each
row is a table line: the colour dot, the name with its state line and plan
facts taking what is left, then one 136px column per usage window (5h,
Week, a model's cap), the Rate column, the switch and ⋯. The columns are the
page's, not a section's (`barColumns` over every row): a row fills its
window columns from the left, keeps Rate last and holds an empty column for
what it lacks, a key keeps its switch's place, so the 5h, Week and Rate
columns run straight down the page. A key's Pay as you go or Key revoked
stands across the window columns it has none of. Under 48rem the row stacks:
the name and its controls on the first line, the columns under the name,
as many to a line as hold a whole 136px column (two in a 400px window), so
a label and its reset are never cut to a letter; the failure card's account
picker stacks the same way once its popover is capped. While usage loads
each column is its skeleton, and through a Refresh the columns stay those
of the last reports (`useAliax`'s `layout`) and each row waits in the shape
its own last report landed in (its windows' cells, or the one 16px line of
"No usage yet" or a key's words, its Rate bar still drawn, since a refresh
never masks headroom; its line, "Limited" and the plan's facts as that report
said them), so nothing moves when they land; a key's row waits as
one 16px line over the window columns, where its words land. Stacked, a
row's trailing empty columns hide, so a row with fewer cells never opens an
empty grid line, and the tracks are filled, not fitted, so its cells keep
the page's widths. A reset that is still cut says its whole time on hover before
how long until then ("Resets Thu 9:00 AM, in 2d").

A window's column is its label and the share left (amber when low), the 4px
bar with the even-burn tick, then when it refills, 12px muted and tabular:
"Resets 4:15 PM" inside today, "Resets Thu 9:00 AM" past it, "Resets Nov 12,
9:00 AM" from a week out (`resetWords`, on `clockTime`); its tooltip says how
long until then ("in 2h 10m"). A window that names no reset, or whose reset
passed, says nothing there. The bars of a row are one button whose popover
holds every window (past the bar cap too) with its pace, and the Rate's
lines. An account out of room (the gateways' cooldown, the provider's own
limit, or every window spent; `limitOf`) says so on its state line, the
`StatusMark` word "Limited" in amber with "Resets 4:15 PM" after it, the
latest reset of what binds it, or the word alone when one of them names no
time or when a bar on the row already says that reset under it (`barResets`). Nothing on the page says the live threads of an account: the renderer
does not hold that count.

### The Stats page

The rail's Stats row opens it (src/renderer/src/aliax/views/stats.tsx, the
bundle from the stats worker). One `Page` at 672px, its sections in order:
Pace, Daily output, Model mix, Top projects, Cache hit rate, Busiest hours,
Tools used, each a `PageSection`; Cache hit rate and Busiest hours name
their window in a description, and the rest read the last 30 days. Daily
output and Model mix name their unit in theirs, "Output tokens a day", and
their hover values say it too ("12.4k tokens"). A
section with nothing to draw is one `PageEmpty` line ("Nothing yet" where
its description names the window, "Nothing in the last 30 days"
elsewhere, Cache hit rate included while it has no rate to describe).
Pace says the share used, as Accounts says what is left: "Ends near 72%
used at this pace, resets in 3 hours", 2px under its series' name on the
same edge, never after it on the line. The page's line says "12K turns in the last 30 days, updated
5:30 PM" (`dayTime`: a weekday only for an earlier day); with no turns in
the 30 days but older logs indexed, the body is one `Empty`, "Nothing in the
last 30 days", unless Busiest hours has turns in its 60 days: then the page
stays open, that chart drawn and each other section its own empty line, and
Cache hit rate claims no rate. While an index pass runs (the first, or a Reindex, over drawn charts too) the body
is each section's skeleton at its real height, Pace as tall as the series
the last bundle drew (two before any; the first paint's fallback is the
same wait, `SurfaceSkeleton` kind `stats`), and the page's own line under the
title counts the pass, once ("Indexing 120 of 3,400 session logs"; "Indexing
session logs…" until the worker has a count); a stats worker that is gone ("Couldn't load the
stats") or a refused Reindex ("Couldn't reindex") is one red 12px line there,
over the worker's last bundle, never bones,
the worker's own words on hover alone, with Reindex, which restarts it. Pace
draws its legend once, at its head: "This cycle" and "Usual", the cycle's
line ending at its latest sample (the hours after it blank, in the readout
too), or each
provider's cycle by name when two share the section. A model no catalog this
install shows is named by the shared catalog ("GPT-6.1 Sol"), else in title
case, never by its raw id. Colour follows
what a series is: Claude `--chart-1`, Codex `--chart-2`, a provider's
second model `--chart-3` and `--chart-4` by its family, never its rank, the
rest "Other", and a series that counts both providers (Top projects, Tools
used, Cache hit rate, the Busiest hours ramp) the neutral gray; one hover
readout per chart, a day axis with one slot a calendar day over the window
(an idle day keeps its room: no bar, a zero in Model mix, a gap in Cache hit
rate, where a day's rate alone between two gaps is a dot; `windowDays`,
`fillDays` in aliax/views/stats/days.ts), 12px ticks (a day axis labels at most six days, evenly
spaced, and no more than its plot holds at 64px a label, so a narrow window's
dates keep their room: `dayTickInterval` from the frame's width), the tooltip on `px-3 rounded-xl`, and every
chart colour reaches 3:1 on the page in both themes
(`lib/tokenContrast.test.ts`).

### The right side

One panel per root thread at its pane's right edge (`surfaces/RightPanel.tsx`
on `lib/rightPanel.ts`; a subagent's own tab has none). The panel follows
the thread its pane SHOWS: a master's pane that opened a batch child or a
subagent line from its board shows that thread, and so do the panel's
sections, its section memory and the title bar's agents cue (below). The six owners it replaced
(the project rail and its tab, the fleet drawer's override, the notes
drawer's map, the orchestrator log's state, the classic diff pane) are gone.

- **Store.** `{ open, section, width }` per thread id, persisted in
  localStorage (`docket.rightPanel`; the width a new thread inherits is
  the last one dragged to). `rightPanel.open/close/toggle/set/setWidth`
  write it; `rightPanel.show(section)` opens a section on the thread on
  screen (⌃D's Debug); `useRightPanel(id)`
  reads it.
- **The shown thread.** `rightPanel.showThread(pane, { id, environmentId })`
  names the thread a pane shows in place of its tab's (MasterView, while a
  child or a subagent line is open in the board's place; null on Back and
  when the view unmounts). Open and width stay the pane's, so the panel
  neither closes nor moves between the board and a child; the section and
  Debug memory are the shown thread's, so a child opens on its own last
  section and Back returns the master's. Every write names a pane or a
  thread a pane shows and lands on the right one (`paneOf`: a thread that is
  a tab on screen keeps its own panel), so the child's closing line of what it runs opens
  the pane's panel. ThreadView's `PaneRightPanel` hands RightPanel the
  shown thread's session, read on its own host (another host's thread of
  that id holds the panel's skeleton), and the child's own view is `bare`:
  it draws no second panel. A subagent shown this way has Agents, Activity
  and the checkout sections, never Notes (only a root keeps notes). An
  agent's detail opened inside the Agents section (`AgentDetail`) moves
  nothing: the pane still shows its thread, so the other sections stay on
  it. The agents cue counts the shown thread's subagents
  (`useShownThreadId`).
- **Sections.** `sectionsFor(facts)` is pure, one line per section, in the
  header's order: Agents when the thread has subagents of its own (a
  master's batch lives on its board, never here); Activity when it has
  rows (`activityRows`: the thread's own background tasks with Stop, a
  master's batch, the dev servers its tree opened, its running Mac calls;
  never a row for subagents, which are Agents', and never on another
  thread's dev server; a computer session only where this desktop cannot
  draw it); Computer when a computer session this desktop can draw is live
  in the thread's tree or the thread has kept steps (`useComputerSection`
  in lib/computerSection.ts; this Mac's desktop alone); Changes when its cwd is a project checkout, or when it is a
  loose chat whose workspace's folder is a git repository (`checkout`,
  read on the workspace's path), and in One Docket on a repo the thread opened; Notes for every root; Files with Changes;
  Build for a thread of a project (never a loose chat, even in a project's
  folder; dev servers live in the bottom dock's tab),
  and Debug for one on a dev build or once "Debug this file" asked for it
  on the thread. The default is Agents when the thread has subagents (live
  or done), else Computer while a session is live, else Activity, else
  Changes, else Notes (a panel that showed Computer by default keeps it
  as the thread's section, so the steps stay up when the turn settles;
  a thread left on Computer opens on it while its kept steps are being
  read, `loading` in `useComputerSection`, and falls to the default only
  when the read comes back empty);
  the section the person
  picks is remembered per thread, and a remembered section that no longer
  exists falls back to the default. The transcript's closing line of a
  thread still busy ("Running the commit-tier gate, 22m") opens what it
  names: that command's output in Activity (the item chosen, `lineOpens`
  and `activityPick` in lib/activity.ts), else Agents when the thread waits
  on subagents, else Activity (`watchSection`). The working line of a turn
  held by one long command opens the same.
  There is no Watching section: a wait on subagents is the Agents rows.
  Activity also lists a shell command the open turn has waited on for 10
  seconds; such a row, and one that just ended, never makes Activity the
  default (`activityHeld`), so the panel does not change section for the
  length of a command. Activity's body is the running work and its output
  (docs/agents/background-work-and-watching.md "The place"): one thing
  running is its output alone, several are rows with the chosen one's
  output under them.
- **Frame.** A docked column, 320px by default, 260 to 720 by the sash on
  its left edge (720 so a command's output reads a line at a time;
  `PANEL_MAX`), and it yields to the thread: the thread column never goes
  under 360px (`THREAD_MIN`), so in a narrow row the panel is drawn
  narrower, down to 260 (`panelFit`), and in a row narrower than 620 it is
  not drawn at all. Its stored open state stays, so it returns when the row
  widens; meanwhile the title bar's toggle is disabled with "No room: hide the
  sidebar ⌘B" on hover (the way to make room, never a silent press), View › Show Panel is greyed and ⌘⇧R does nothing
  (ThreadView measures its row; `rightPanel.setRoom`, `usePanelRoom`). On
  `bg-sidebar` with the `border-border` hairline; a 40px header
  (`PanelHeader`), the title bar's row height, so its buttons sit 6px from
  its line and the title bar's: the sections (`PanelSections`: flat 28px
  ghost icon buttons 2px apart with no track, each named by its aria-label
  and a tooltip, the selected one's `foreground/7` fill gliding between
  them on the layout spring; when the segments would not fit the header at
  28px, `sectionsCompact(count, width)` draws them 24px wide with no gap,
  so all eight fit on one line at 260px and nothing wraps or scrolls) from the 12px inset, and Hide (28px, its ⌘⇧R in a key
  cap) at the same inset on the right, under one tooltip provider; the section's body
  below (`ActivitySection`, `FleetList`, `ComputerSection`, `NotesBody`, `ChangesPanel`,
  `FileTree`, `BuildPanel`, `DebugPanel`), whose first row (Changes' branch,
  Build's target, Notes' state, Files' buttons) is one 36px row on the 12px
  inset in every section. A tooltip provider in a body wraps its toolbars
  alone (Changes' top row and its commit footer each have one, Notes' and
  Build's top row and Debug's 36px controls one each, Computer's session
  rows one, Activity none): the
  lazy provider remounts what it wraps when tooltips warm, so none sits
  round a scroller, the Changes list, an open log, Notes' markdown or
  editor, Build's log or Debug's stack and console. Activity's
  console reads output only while its pane is on screen. Computer use is the Computer section's
  (`surfaces/threads/computer/`, the `computer` lazy chunk, warmed by the
  header segment's and the cue's hover; docs/DESIGN.md "The Computer
  section"): a 36px row per live session, the viewport, and the step list,
  its one scroller. The body is a size container, so the viewport takes at
  most 45% of a short panel and the list keeps the rest. The live stream
  runs only while the section is shown, the window visible and no step
  pinned. The section is also there for a history read that failed, so
  its Retry can be reached (`useComputerSection`'s `exists`). It is keyed by its thread: a
  pane that moves to another thread starts it afresh. A session this desktop cannot draw (a box thread on another Mac,
  the browser /ui) is one Activity row (`lib/computerSessions.ts` over
  every host's `computer` push; the window in its app, the tier in
  `COMPUTER_TIER_WORDS`, the age, Stop) that opens only for a card waiting
  on the Mac or a held step (`ComputerLines`). It never tweens its width: a
  toggle in place gives the thread its new width at once (one layout; the
  transcript's anchor row holds it) and moves the pane on transform and
  opacity alone (`usePaneMotion` in ThreadView, `PANE_MOTION`): opening, it
  slides in from the row's right edge over `--dur-slow`; closing, it stays
  drawn over the widened thread, inert, sliding a quarter of its width back
  out and fading over `--dur-fast`; a toggle mid-move turns back from where
  it is; under reduced motion it fades. The row clips on x alone, so a
  split's neighbour never sees it. A pane that mounts open (a tab switch, a
  launch) is just there, and the sash's drag is immediate. While its chunk
  loads, its place is the panel's own frame at the width the row gives it
  (`--pane-width` on the row) with the pane skeleton in it, so the thread
  keeps its column and nothing moves when the panel lands. The body fades in
  over `--dur-fast`. Closed is closed: the thread header's button, ⌘⇧R and
  View › Show Panel reopen it on its last section. An agent's
  detail (`fleet.detailId`, surfaces/threads/fleet/AgentDetail.tsx) is a
  672px `Sheet` from the window's right edge (what it holds: "Orchestration"
  below). Its transcript mounts once the slide in has finished, and Open
  closes it before splitting the agent beside its parent.
- **Bodies.** No section has a border, a card or a header bar of its own;
  the panel's header is the only one. A section is a column with a 12px
  inset, 28px rows (`Item size="xs"`, hover `bg-foreground/5`, selected
  `bg-muted` with `aria-current`), groups 16px apart under a 12px medium
  muted heading only where two groups meet, nothing in a row animating.
  Each body is a container (hooks, requests) over a pure `…View` that its
  jsdom test and `<Name>.fixtures.tsx` render.
  - **Agents** (`FleetList` over `FleetSectionsView`): the agents in four
    sections (Needs you, Working, Queued, Done,
    lib/threadGroups.ts), each top agent by its own state with its
    descendants indented 16px a level under it (three levels drawn), in a
    native scroller; none is one Empty, "No subagents", its title alone. A row's line one
    is its state's glyph, its title across the whole line and the host
    glyph at its right edge; the model is the row's last line, the
    provider's logo, the model, its effort and its context window ("Opus
    5.5 High 1M"). The rows are "Orchestration" below.
    While any agent is live the title bar's agents cue says so, whatever the
    panel shows.
  - **Changes** (`chrome/rail/ChangesPanel.tsx`): the one place a
    checkout's changes are listed. Its top row is the branch, the one place
    a thread's branch is changed once it has a message (BranchPicker's
    head: the list, create, and the stash-or-commit choice for a dirty
    tree; its upstream on hover), Sync with `↓2 ↑1` or Publish, Create PR or PR #n, and a ⋯
    menu (Pull, Push, Stash changes, Stage all, Unstage all); a push to the
    default branch confirms. Then the index: Staged and Changes headed
    only when both have rows, each row the file's type icon, its name alone
    (its place in the checkout is the row's name and tooltip; where two rows
    of one list share a name, each says the shortest part of its folder, from
    either end, that tells them apart ("main", "server"), in the row's 13px
    muted, `folderHints`), and `+n −n` (New, Deleted; a file in both groups counts each group's
    own lines, `stagedCounts`/`unstagedCounts` from the host), over which
    Unstage or Discard and Stage lie on the hover reveal (Discard asks
    first, and its confirm waits for git: a refusal is the confirm's red
    line and the dialog stays; the counts hold
    their place at rest and give way, so the name never reflows; at once on
    keyboard focus); a click anywhere on the row but its fold and its
    actions opens the diff against HEAD (the row is `ROW_HOLDS` with its
    open control laid over it, so it presses to /12 under the one ring), the
    right-click menu adds Open in <editor>, and a modified file folds open
    into hunks in both groups (the caret takes the icon's place on hover):
    under Changes each is stageable (index → working copy), under Staged
    each is unstageable (HEAD → index), and a file in both groups folds each
    group on its own (`hunksOf` in surfaces/editorGit.ts, reached through
    `import()`). Under
    them the Against group (`ChangesAgainst.tsx`, what the Branch section
    was): a `Select` of the target, a ⋯ menu with Update from, Rebase
    onto and Merge into (a local target only), the files changed since the
    merge base opening the diff against it ("No file differs" when none
    does but commits do; nothing at all when even; a deleted file keeps
    its focus and hover with its name muted, as in the index groups), and
    one fold line, "3 commits ahead, 1 behind", a pressable row over the
    commits, the one place ahead and behind are said. With no branch but the current one there is no
    default target: the `Select` stands alone on "Choose a branch", and a
    picked branch that is gone reads "<branch> no longer exists". A landed
    move is a toast, conflicts one `Alert` with nothing changed. The commit field is
    pinned at the foot while there are changes: the generate button inside
    it, Commit (⌘↩) with a menu for Commit & push and Commit, push & create
    PR. Loading is skeleton rows, nothing is one Empty, "No changes", a
    failure one red line in plain words (`gitErrorWords`,
    lib/gitErrorWords.ts: "Git is busy in this checkout. Try again."),
    never git's own line or a path. A fold with no hunks says "No lines to
    stage" (or unstage). The scroll body is one virtual list
    (`changesItems.ts` through the rail's `VirtualRows`, on a native
    scroller as the rail's and the board's lists are): only the rows near
    the viewport mount, one `RowsContextMenu` serves them all, and a row
    carries its fold's `Collapsible` only once the fold opens, so a checkout
    with 10,000 untracked files costs what one with ten does, in every warm
    tab. The app's own `.temp-code/` folder is never a change: the host
    leaves it out of every listing behind the section (git status and
    numstats, Stage all, Stash, the commit message's draft).
  - **Notes** (`NotesBody`): the state line ("Updated 2m ago", "Saving…",
    "Save failed" as the failed `StatusMark` with Retry beside it, as a file pane's header says it, and under the word, on its edge and wrapping, never cut, its reason in the link's sentence, "The box did not answer" or "This computer's key may not do that on the box"; with the link down no reason, since the line over the composer says it), Copy as brief and a pencil at the top; the pencil
    swaps the rendered notes (`AgentMarkdown size="compact"`) for the
    source in place and becomes Done (Escape too); a thread write while the
    person types is one line with Load theirs. A save that failed keeps the
    source open with his draft in it until a save lands. None is one Empty with
    "Start the notes".
  - **Files** (`FileTree`): New file, New folder and Collapse all as icon
    buttons over the tree; no root row (the project is the panel's
    context; its actions are the background's right-click menu), no diff
    counts (Changes has them). Its rows are the panel's 28px, 13px rows on
    the 12px inset, a folder led by the one disclosure chevron turning with
    its fold, a name cut short whole on hover (`TruncateTip`, never a
    path); an empty checkout is one Empty, "No files"; a folder the host
    could not list is one red line, "Couldn't list this folder", with
    Retry, above the rows it last listed (a failed refresh keeps them),
    and no Files tree lists `.git`.
  - **Build** (`BuildPanel`): the target `Select` and Build or Cancel; one
    status row (`StatusMark`: Working with the time, Done, Failed with the
    exit code, Stopped; its detail one comma run, "exit 1, 1m 2s", naming
    the run's branch only when the select shows another) over the command
    (where a command not set on the project came from is its hover, never
    a word after it; no tip shows an absolute path, and a cut command is
    whole on hover only while cut);
    "2 behind origin" with Fetch only when a fetch is due (while fetching, git's line over a bar, the line without its percent when the bar has one); the log; the
    outputs as rows that reveal the file, each its name alone with its size
    in a right column, its place in the checkout on hover, as the Changes
    rows (two of one name say the end of the folder that parts them). No command is one Empty with "Set
    one" (the workspace's Build settings) and no Build button beside it; a
    read of the command that failed is never that: one red line, "Couldn't
    read the build command", with Retry, and no Build. A refused Build or
    Fetch is one red line in `dialogErrorWords`'s words, never the rejection,
    and like every red line here it ends with no full stop (`redLine`).
  - **Debug** (`DebugPanel`): with no session one muted line, "⌃D in a
    Java file starts a session here"; while one runs, the step controls,
    its `StatusMark` (Working, Paused, Failed while its error line shows) and Stop, then Call stack, Variables
    and Console, and the Evaluate field, live only while paused. Variables
    are 28px rows, a name in foreground and its value muted, an expandable
    one led by the disclosure chevron, each level 16px in.

### Inbox, Notes and Search

Three full surfaces opened from the rail, each under the one 40px title
strip (the page's glyph and its name in 13px medium; Search's strip is its
field) and each closed by Escape through `usePageEscape`. Inbox
(surfaces/InboxView.tsx) and Notes (surfaces/NotesView.tsx) share one
frame: a resizable list column (280px by default) whose head is `p-2` (the
Inbox's GitHub and Linear tabs over its filter field, its filter menu and
Refresh; Notes' field and New note), its rows `ItemButton sm` in `p-1`,
2px apart, glyphs 12px in, a selected row `muted`; then the detail, a
`max-w-5xl` column on a 32px inset (16px while its pane is under 576px, a
container query on the detail's scroller) with 24px between its sections (the meta
line, the 16px title 8px under it, its facts 8px under that, the actions
16px under them). An inbox row is two lines (20px over 16px, 54px); a note's
three (its project and time, its title, its first words), or, with no project,
two (its title with its time at the line's end, its first words). The facts of a
line (an inbox row's #7 and author, the detail's ref, states and source, the
detail's people, its update time and branches under the title) are one comma
run through `Facts` (a note's detail shows its project's mark alone over the
title, never its slug); on a row it
stays one line, the ref whole and the rest truncating. An inbox row's facts
line ends in one 16px seat on every row (`data-row-seat`): a pull request
whose checks failed draws its failed glyph there, "Failed: checks" its
tooltip and the row's accessible description; the detail says it in words,
its `StatusMark` among the meta line's states on the line's left edge, words alone in the run's regular weight ("Failed" in red, "checks" muted after it; no second glyph after the provider's mark). The
list's sash is bounded by the Inbox body's own width: the detail keeps 320px
(`DETAIL_MIN_WIDTH`, `inboxListMax`), on drag, keys and restore, the list never
under 240px; in a body narrower still the detail's action labels wrap inside
their buttons. Each of the detail's reads (the body, the comments, a pull
request's changes) is its own region and says its own failure in one red
line with Retry, over the last answer it keeps; the comments wait on bones
drawn from sample comments. The list is one
tab stop: the selected row takes Tab, and ↑↓ in the field or on a row
select the next row as a click would (`useRovingList`, hooks/useRovingList.ts),
Home and End on a row. Only a listed row opens in the detail: a filter that
hides the open note leaves the detail blank and clearing it brings the note
back, while a note whose own edit stops it matching stays listed. Nothing selected draws no detail, since the list
already says why: its skeleton while it loads (`SurfaceSkeleton` kind
`rows`, the row's own shape), else its one `EmptyState`, centred in the
list's column in both pages, which says "Nothing matches", its line
"Filters are narrowing this list", with Clear filters when the person narrowed it, "Nothing
open in temp-code" with Show all workspaces when the Inbox shows one
workspace of several, and else its title alone. A failure is one red 12px
line under the list's head, rows listed or not (`FailLine`,
surfaces/FailLine.tsx): plain words ("Couldn't load Linear issues",
"Couldn't read owner/repo", "Couldn't make a note"; a note's failed save,
"Couldn't save this note", under its title), the program's own text
on hover alone; a failed source hides its repos' lines. Notes says a failed
read the same way, one red line ("Couldn't load notes on the box") with Retry
at its end, whether notes are listed or not, never an `EmptyState`; listed
notes stay (`readNotes` rejects a failed read; the
pickers' `loadNotes` keeps the last good list). The detail says its own failures the same way, one line a
place ("Couldn't load this pull request", "Couldn't load the changes",
"Couldn't load the comments", "Couldn't post the comment"). A comment's head
is its author, 4px on one comma run of its facts (review state, place,
Resolved, the time as a link), and Reply 8px after them; each link reaches
24px tall. A note's title field is bare at rest and takes the field's ring
on a bottom edge while focused.

Search (surfaces/SearchView.tsx) is the field and the results under it:
28px one-line rows on the field's columns (the list 12px in as the field's
box, each row's 1px edge and 10px inset as the field's, so the glyphs and
the words line up under the field's), the highlight following ↑↓ and
the pointer only once it moves (`usePointerHighlight`), and its filters in
the field's menu (chrome/SearchFiltersMenu.tsx: Type and Host as checked
`RowsMenu` rows, Project as radios: Any, this project, and a typed
`project:` naming another as its own picked row; each rewrites the typed
tokens). With two or more hosts a foot says what each took, one comma run
through `Facts`: the host's name, then 4px on its time muted ("box 1.2 s"),
"offline"; the run
wraps between hosts, never inside one, so no host is cut off. A host that
failed, or answered only in part (its transcripts failed, its notes came:
`missed`), is said once and never in the foot: over the rows it kept as one
red line with Retry at its end ("The box did not answer", "Studio answered
in part", `failedLine`; the raw text on hover alone). When no
host answers, the one `EmptyState` says "No host answered"; when some
answered with nothing, it says "No results"; either way its line names the
hosts that did not search ("Mac is offline and Studio did not answer",
`unsearchedLine`), never a bare "No results", its action is Retry when a
host failed (else Clear filters under a filter), and the foot leaves out
every host that line names. Every host read is stamped with the words,
hosts, project and attempt it was asked for, and only the read whose stamp
matches the field is shown: inside the 200 ms wait after a keystroke the
list is this window's own matches for the new words, Enter opens one of
those, and "No results" waits for the new read. While a search is out and no hit has
landed, the results are six still result rows in the hits' own shape (28px,
the glyph on the hits' column). While its chunk loads, Search draws its
strip with the field's bone and nothing under it, as it opens. A message row is a thread's best match as prose (no
markdown marks, cut on a word's edge), its other matches folded into "+N
more", the thread's name once at its end. The match has first claim on the
row: an excerpt whose match lies past its first 24 characters starts a word
before it after "…", and it keeps at least half the row while the thread's
name cuts first (a note's row too). Go to File and Go to Symbol are the same
list in a picker dialog (chrome/PickerDialog.tsx) whose rows are menu rows.
Go to Symbol draws only the rows of the words now typed: from the first key of
new words the old rows go and the picker says "Searching…" until their answer
lands, so Enter never opens a result of the last query. Go to File keeps the
names it last read when a fresh read fails, under one red 12px line,
"Couldn't list this project's files", with Retry (Tab reaches it; his words stay);
no "No matching files" stands in for the failure. Go to Symbol says a failed
search the same way, "Couldn't search symbols" in red with Retry, which asks
the same words again (`PickerFailure`); no language server for the project is
a muted note, since nothing failed.

### Load

There is no Load page (plan-CX-KHTVYn5-u, lane J1b). Each computer's meters
are Overview's, in the Computers place, and its Costs, Threads and Batches
are the Load section of its own page (`surfaces/computers/LoadSection.tsx`;
docs/DESIGN.md "Computers", docs/agents/host-load.md "The page").

### Masters

Every live master on every linked host in one short list
(surfaces/MastersView.tsx; the rules are src/shared/mastersPage.ts, the
account docs/agents/master-threads.md "The Masters page", the look
docs/DESIGN.md "Masters"). A full surface over the thread area, as the
Inbox and Computers are, under the one 40px title strip (the master's star
and "Masters" in 13px medium, nothing else) and closed by Escape through
`usePageEscape`; Go → Masters and ⌘⇧B open it, and the key closes it when
it is on screen. It opens and closes with no motion.

```
┌ ☆ Masters                                                                    ┐
├──────────────────────────────────────────────────────────────────────────────┤
│  ⊙                iOS batch 2                             ▣ Docket           │
│  2 min ago        Design tokens landed and the gate runs on the merged tree. │
│                   Enter Apple's code  Push notifications, on the Mac         │
│                   Pricing survey  Needs your answer                          │
│                   Screenshot pass failed                           Run again │
│                                                                              │
│  ⊙                Release train                           ▣ cosmicweb        │
│  6 min ago        Two of four landed; the gate waits on Watch app.           │
│                   ⊙  Watch app                                               │
│                      Pick one of the three watch faces                       │
│                                                                              │
│  •                Docket Philosophy                       ▣ Docket           │
│  4 min ago        Twenty-one lanes have landed. A3 is o…  Done about 3:10 AM │
│                                                           45 min late        │
│  ⓘ                SkyV3 Master                            ▣ CosmicSky        │
│                   Personal hit its 5-hour limit                              │
│  ‖                Work workspaces                         ▣ Docket           │
│  1 hr 35 min ago  Paused until the Mac is back; nothing is lost.             │
│  ✓                Mobile follow up                        ▣ NorthCentralRefs │
│  2 hr ago         Landed Assignments sheet, Game day checklist and 4 more    │
└──────────────────────────────────────────────────────────────────────────────┘
```

One list, grouped by nothing and sorted by need: the masters with
something only he can do, then those at work, then those standing still,
then a batch that finished since he last looked (it stays until he opens
it, a day at most). A master with nothing for him and no finish is two lines, its title
and its status in its own words, at every width. Every text stands on an
edge it shares: the status's age under the row's mark, the batch's finish
under its workspace, and how late that is under the finish (a third line,
only for a late one). Under 480px the age ends the status's line and the
finish and its lateness go under the status.
Under a master that needs him, only those things, one line each with one
press: the line opens the master, or the batch thread that asks; a failed
step's line is Run again and nothing else. A batch nobody works on that
cannot finish keeps its master listed, standing still, with what blocks it
in the status's place. A sub-master shows under its master, one step in, only while
it needs him. A press on a row opens that master. No counts, no thread
lists, no bars: the board is one press away. A host out of reach keeps its
masters as last heard, the title and the lead muted and "No link to the
box" under its workspace, with no age. The list is one tab stop: the first line takes the focus as the
page opens, ↑↓ walk every line, Enter opens. Before any host has answered
the list is bones; with no master at work it is one `Empty`, "No masters
at work". The rows are the main process's, the ones the menu bar item
reads (lib/masters.ts): the page asks no host and opens no board.

### The viewers

An image (chrome/Lightbox.tsx) and an agent's HTML page
(surfaces/HtmlRenderViewer.tsx) open in a full-window `Dialog`
(`size="full"`, the window less 24px a side), each on its own module
store (lightboxStore.ts, htmlRenderOverlayStore.ts) and each in a lazy
chunk, so neither Dialog is in the first paint. The lightbox has no chrome but the close, the arrows at the
window's sides and the 12px counter; a slide changes at once, with no fade
(an arrow key is pressed often). The page fills the same frame on `background`, the
document filling it, one secondary close button over its top right corner
that holds focus when it opens, and no title bar. Escape and the arrow keys
reach both through the command map (lib/appCommands.ts); while focus is
inside the page, its bootstrap script passes an Escape the page did not take
up as `tc/escape` (shared/htmlRender.ts), so a page saved before that closes
only through Close or a click outside. A click outside the image or the
page closes them, and focus goes back to what opened them. An image on a
sent message is always a Preview button that opens the lightbox: the chip
shows the thumbnail once its bytes arrive and the file's glyph until then,
and the lightbox says "Couldn't open <name>" in red, with Retry, when they never do. This
machine's desktop reads an image at any path (`attachment.read` is fenced
only for remote callers).

### Project dialogs on a linked project

A project whose `linkId` another host's row shares keeps its settings on
one copy, the box's (`settingsHomeOf`, the headless host's; `lib/projectHome.ts`
resolves it from the catalog and each host's hello `build`). The dialogs act on that copy over
its host's link, so a Mac whose own copy has not pulled the box's last edit
never shows the old values:

- **Project settings** (`chrome/ProjectDialogs.tsx`, a `Sheet` from the
  right: name and branch, then After each turn, Reviews, Accounts, Plans and
  Build open under 12px headings, each with its "Use workspace setting" or
  "Use global setting" link, nothing folded) and **Preamble**
  (`chrome/PreambleDialog.tsx`) read every field from the home copy and
  save it there; only the branch is this copy's own. The footer says
  "Saved on box" once, muted, left of Cancel. While the home's link is not
  open, Save is off and the footer says "box is offline" instead.
- **Rename** renames the home copy; the others follow.
- **Archive** (and restore) takes every copy, the home first; a home that
  is offline opens the archive dialog with Archive off and the reason. The
  worktree and branch clean-up apply to the copy it was opened on.
- **Delete** deletes this copy. With nothing to choose it is a confirm
  (`ConfirmDialog`, Cancel and the red verb); with other copies it is a form
  dialog that asks "Also delete the copy on box", off by default, one
  checkbox per other copy, off while that host is offline.

An unlinked project's dialogs act on the project itself, with no footer
note.

### Thread strip

chrome/ThreadHeaderStrip.tsx: every root thread of the scope on two rows,
each a hand-made `role="tablist"` (DESIGN.md keeps the tab strip
hand-made), "Threads" and "Settled threads". The scope is the selected
project and every linked copy of it, or with no project selected the loose
chats of the workspace and its linked copies (its Chats) or of the home
(the chats outside every workspace): `StripScope`, `looseScopeOf` and
`stripRootThreads` in lib/threadStripModel.ts. The home draws no strip
("Titlebar" above): its model holds no chip, only its chats newest first as
the column lists them (`list`, `isHomeScope` in lib/threadHeaderModel.ts),
so ⌘1–9 open the nth chat of the Chats list, ⌃Tab walks the open ones in
that order, and archiving or deleting the chat on screen selects its
neighbour in the list; the column header's New thread is its new thread. A batch child has no chip
(its master's chip stands for the batch) except while it is on screen. The
strip and the workspace column's project cards read one rule for that
(`batchHome` over `railMasters` in lib/threadStripModel.ts, which
lib/workspaceSessions.ts re-exports): a thread is housed only under an
unarchived pinned master the window knows, on any host, so a batch thread
whose master was archived or unpinned is a root of both, a chip with its
host glyph as it is a line on the card. The card's roots and the strip's
chips are the same threads (chrome/LinkedProjectStrip.dom.test.tsx). The
live row holds the live threads (working, needs you, failed, paused,
queued, plan ready, unread) in a stable order; the shelf under it holds the
settled ones, freshest first, and is drawn only while it has a chip. A
thread moves between the rows when its state changes. The thread on screen
always has a chip and is the active one, whichever row it sits on: the
root of the focused thread pane, or with a file pane focused the root of
the tab's first thread (`tabRoot` in lib/threadHeaderModel.ts). When the
scope does not hold it (another scope's thread, a batch child) its chip
ends the live row and is never saved into the order (`outsideId`,
`saveIds`). A loose strip keeps the project rules; only the archived list
is project-only. ⌘1–9 walk the live row; ⌃Tab walks the live row, then the
shelf. Archiving the active chip selects its neighbour on its own row, else
the other row's first, as a click on it would (`archiveNeighbour`).
Deleting it does the same and the window stays on the project
(lib/threadDelete.ts): a neighbour with a tab brings that tab forward, one
without takes the deleted tab's place, and with no neighbour another tab of
the project comes forward, else the tab becomes the project's draft; a thread deleted in a split loses only its pane, and one
not on screen leaves without moving anything.
An unsent draft is never a chip: with the project's draft on screen no chip
is marked and nothing stands in for it, since the centred composer says
where the person is; a sent thread's chip appears with its first row,
before the host's meta lands (`chipThreadsOf` in chrome/ShellTitleBar.tsx).

- **Order.** Stable, like a browser's tabs: a live chip keeps its place, a
  new one joins at the end (oldest first when several arrive together), and
  a status change never moves one (`orderChips` in lib/threadHeaderModel.ts).
  The order is saved per project (a loose strip under `loose:<workspace>`)
  in localStorage (`docket.stripOrder`, `stripOrderStore` in
  stores/header.ts: the first 64 ids per project, a chip past them following
  by age; an unchanged order rewritten once a day, and a project not shown
  for 30 days dropped on load) under the link id, so the copies of a linked
  project share one order; the title bar orders the model before it
  publishes, so ⌘1–9 and ⌃Tab walk the chips as they sit. While the pointer
  is over either row a chip whose thread settled holds its place on the
  live row, so nothing shifts under the cursor; it goes to the shelf when
  the pointer leaves the strip, the window loses focus or the page hides.
  The title bar holds it (`holdModel` on the strip's `stripHold` flag,
  `useHeldStripModel` in stores/header.ts) before it publishes, so the row
  drawn and the row the keys walk are one list: ⌘5 is the fifth chip drawn,
  selected as a click on it is (`slotTarget`), so a chip sharing a split
  focuses its own pane and a chip with no tab opens its thread.
- **The live chip.** A ghost `Button` with `role="tab"`, 28px tall, 12px
  padding, `rounded-md`, 2px apart: one 14px glyph slot, 8px, the title
  (13px, truncated at 224px), "Master" in muted type when pinned, the host
  glyph (12px, while the strip's threads span two or more hosts). The slot holds the type glyph
  (`TypeGlyph`, 1.5 stroke, its type's tint on every chip, active or not)
  at rest, and the `StatusMark` glyph in its place while the thread works,
  waits, fails, pauses or queues, as a browser tab's favicon turns into a
  spinner; the hover line then names the type. Nothing else in the chip
  moves: its width never changes with its state. Muted at rest,
  `foreground/5` and foreground on hover (the fill and the colour swap take
  `--dur-hover`, the ghost button's), `bg-muted` when active (no transition), medium weight when
  unread (an unseen medium-weight copy of the title, its `::after`, holds
  that width at all times, so unread never widens it), the accent ring on
  keyboard focus. A chip whose host's link is
  down takes the rail's offline tint (`opacity-50`, `data-host-offline`).
  No motion: list rows take none.
- **The shelf chip.** The same ghost `Button`, quieter: 24px tall, 8px
  padding, 6px from glyph to title, 12px muted type, a 12px tinted glyph, the
  title truncated at 160px, and no status mark (a shelf chip is settled and
  seen by rule). The row is 32px: its chips sit 2px below the live row's box
  and 6px above the bar's hairline. Hover, active, the host glyph and the
  offline tint are the live chip's.
- **Input.** A primary click selects, on release, and so does a click on
  the active chip (its pane may not be the focused one); dragged 5px it
  carries the thread onto a pane's edge instead ("Panes" below). A right
  press or a Control-click never selects, and the contextmenu opens the
  thread's menu at the pointer (one `RowsContextMenu` over both rows reading
  the chip's `data-menu-id`; rows from lib/threadMenu.ts). Double-click
  renames in place on an `Input`. Arrows, Home and End move focus along a
  row (each row's active chip, else its first, is in the tab order), Enter
  or Space selects. The rows and their gaps are outside the window's drag
  region.
- **Closing a tab.** ⌘W on a thread alone in its tab closes the tab and
  brings the neighbouring tab forward (right, else left, in strip order;
  `planCloseFocused` in lib/workspaceTabGroups.ts); on the strip's last tab
  it does nothing. The thread stays: a live one keeps its chip, a settled
  one sits on the shelf. The thread menu's "Close tab" (after Open to the
  side, only while the thread has a tab; "Close pane" when it shares one)
  does the same. A chip has no hover X: it would read as archive.
- **Hover.** One `Tooltip` per chip under its row's `TooltipProvider`,
  which sits inside the row's tablist (the end group has its own): the lazy
  provider remounts what it wraps when tooltips warm, so none sits around a
  scroller and a scrolled row keeps its place. The label is the title, under
  it the status line as two spans, the word in the tooltip's own ink and
  weight and what it is about in its muted step (`STATUS_ON_TIP`): Working
  then "Running typecheck", Needs you then "Approve Bash", a tally, a
  failure's verdict; then the type while the status mark stands in for its
  glyph, and the host's name with two or more hosts.
- **Overflow.** A live row wider than its room scrolls sideways (a mouse
  wheel scrolls it too), and each end that hides chips gets a ghost
  28px `icon-sm` arrow (the bar's icon buttons' size) on the bar itself, with
  no box behind it, over the row's own box, that scrolls it by most of a
  width; the chips leave under the arrow's 36px and fade over the 24px before
  it (`liveRowEdges`: the shelf's `OVERFLOW_FADE` with the arrow's room as
  its clear width, `--fade-clear-start`/`--fade-clear-end`). The shelf scrolls on its own, with no arrows: an edge
that hides chips fades over 24px (`useOverflowEdges`, `OVERFLOW_FADE`).
- **New thread.** The "+" right after the live row, outside its tablist so
  it never scrolls away (chrome/NewThreadButton.tsx), is a ghost icon
  button (with no live chip the live row keeps only its left 6px, so "+"
  centres on the shelf's glyph column, 20px in), or "New thread" in words
  on an empty strip. A press opens the place's draft at once, a chat when
  new and as he left it when he had set it: no list of types stands
  between the press and the composer, and the type is picked in the
  draft's own row.
  Orchestration is retired and offered nowhere on the desktop (`STARTABLE_THREAD_TYPES`); the phone's pickers follow in their own lane.

File and terminal tabs (chrome/SurfaceTabs.tsx) take the chip's shape on a
line `Tabs`: a 36px bar with its hairline, each tab 28px with the file-type
icon, the name (italic for a review) and a 16px slot whose unsaved dot turns
into the close button on hover (or on a clean active tab), the active tab
underlined. A tab is as wide as its name and its close slot, up to 208px
(`max-w-52`, where a long name truncates), and never shrinks below that: a
short name stays whole however many tabs share the bar, which scrolls when
they cannot all fit, the active tab kept in view; while it overflows a mouse's vertical wheel moves it sideways (`wheelSideways`), a step at a time with no animation, and a strip that fits leaves the wheel alone. No change counts (the
Changes panel has them); drag to reorder keeps its 2px accent drop marker.

### Composer (all thread types)

The box is Claude desktop's: `rounded-xl` on `COMPOSER_SURFACE` (the card
fill and a hairline that steps to `border-input` while the box has focus;
the checkpoint strip above it shares it; the hairline's step eases over
`--dur-fast`), attachments as `Attachment` chips at its top (6px in, on the
row's inset, each `rounded-md` so 12 = 6 + 6 with the box's corner; while
they go up to the thread's host Send is disabled and each chip shows its progress; a failed
upload is its chip's red Failed, and the line under the chips says only why,
in words (`attachLine`: "Not connected", our own reasons as written, else
"Couldn't attach the file"; never a failure's raw text), a failed pick or paste the same;
a send nothing took keeps the words and says "Not sent", with the caller's
reason after a colon when it has one; a send, steer or queued message the host
refuses after the field cleared says the same as the thread's system line,
the host's words through `notSentWords`, never their raw text), then one row:
`+` (28px) at the left, the field, Send (a 28px circle) at the right, 6px
from the box's sides and 8px from its top and bottom (the box's 12px radius
less 6 is the controls' 6px), so the empty box is 46px with its hairline.
The field is 14px / 22px (the bubble's size, so a send moves the same text)
with 3px above and below, so its first line is centred on the controls'
28px line; each further line grows the box upward by 22px while its bottom
stays, and `+` and Send stay on the bottom line (`items-end`). A press on
the row's own padding puts the caret in the field. The field snaps to its
height on a keystroke and on the clear after a send; a paste, a restore or
a quote of more than one line eases it over `--dur-base`
(`morphTextareaHeight`'s `animate`, which ComposerInput sets), up to 160px,
then it scrolls. The box is flush with the transcript's column: `ChatFooter`
(surfaces/threads/chatSlots.tsx) lays the strip and the composer in the
scroller's gutter (16px a side plus, on the end, the scrollbar strip the
scroller reserves) and the column (`COLUMN_MAX_CLASS`, after the message
list when it sits beside), and the empty thread (surfaces/EmptySession.tsx)
uses the same gutter and column and the same class chain. The footer is the
toast anchor (lib/toastAnchor.ts), so the stack sits above the box and the
row under it alike; a waiting card in view above it, or the open `/` or `@`
menu, seats the stack over itself (docs/DESIGN.md "Restraint").

`+` (chrome/ComposerBar.tsx `AddMenu`) holds Attach files, Mention a file or
thread and Skills and commands, each one 28px line (the menu takes its
longest row's width, never a fixed one that wraps a label); the last two type `@` or `/` at the caret,
and show that key as a `Kbd` at the row's end, so the field's placeholder
need not teach it: a thread's says "Reply…", the new-thread screen's "How
can I help you today?". Typing `/` or `@` opens the composer's list over the
box (chrome/CommandPopover.tsx): its groups headed in 12px muted medium, a
plain command's row with its 14px mark slot left empty (its name already
starts with `/`), a connector's or a server's with its mark; the field names
the open list and its highlighted row (`aria-controls`,
`aria-activedescendant`), so the arrow keys are heard.
Send's glyph is what Enter would do: send, queue or steer, and Pause while
the box is empty mid-turn (`SendButton`).

Under the box, 4px below it, one 24px row (chrome/ComposerBar.tsx), always
there so nothing moves on focus, inset 6px as the box's own row is, so the
model's glyph sits on `+`'s axis (both centred 21px from the box's edge) and
the permission mode ends over Send: at the left the model
button, which reads the model and the effort 4px after it ("Opus 5.5 High": the
harness's mark already says Claude, so the name drops it; the name medium, the
effort regular; its accessible name the uncut "Claude Opus 5.5, High effort") and opens
the model menu: providers (it opens on the tab last chosen, Favorites at first; with no star, on the
current model's provider instead), search, the list, then the model's settings as
rows (Effort, Context, Speed only for the tiers the serving CLI lists, any
other setting). Its rows name a model as the catalog does, with no maker ("Fable 5.2", the built-in
list too), and a whole name said with no mark beside it adds the maker ("Claude Fable 5.2", `modelLabel`). Its model rows are menu rows (`MENU_ROW` at 28px, `rounded-lg`
concentric with the 12px panel's 4px inset), and the group heading, the no-match
line and the setting rows share their 12px inset. In the Claude and Codex tabs a maker's models (Meta's, the
catalog's `vendor` rows) follow the harness's own under the maker's name in
12px muted medium, its 12px mark 8px before it, and no row draws a glyph, so every
label starts on one edge; out of a tab (search, favorites) each row names
its harness in 12px muted in a column of its own before the check, the
check's and the shortcut's places kept on a row without them, so every
harness ends on one edge (one model is offered under several); Effort lists that row's ladder
(Minimal only on the Codex Meta rows) and a vendor row has no Context. At
the right the context meter and the permission mode as a
quiet select (none for fx). They are ghost controls in 12px
`muted-foreground` with 14px glyphs, their hover fill `foreground/5`
(`ROW_CONTROL`, chrome/composerRow.ts; ModelPicker and AccessPicker draw it
with `quiet`). A pick hands the focus back to the field; Escape or a click
outside returns it to the model button, and the permission select follows
the same rule.

A draft's first send remounts the composer in the docked footer: the new
one starts where the old box stood (a FLIP translate of the box, the row
under it and the draft row together, `--dur-slow` `--ease-drawer`; nothing
under reduced motion) with the draft row still open, then folds the row
away (`Collapsible`); a docked draft's box is already in place, so only the
row folds.

The context meter (chrome/ContextMeter.tsx) is the one place the window's
fill shows: a 24px ghost `Button` in the row under the box holding a 14px
ring (a 25% track and the filled arc in the current colour) and the percent
in 12px `tabular-nums` (a Work thread's row: the tokens of the window, "312K
of 1M"), muted until 90% of the way to the thread's compaction point
(src/shared/compaction.ts: a 1M window compacts at 850K, a 200k one at 157K,
a Claude thread that is no chat of his own at 400K at the latest)
and amber from there, amber on hover too (`contextTone` in
lib/contextUsage.ts; never red), the ring a 14px `Spinner` while the harness compacts, the two crossing over in one 14px box through `SwapIcon`. It draws
only for an existing thread once the harness has reported both the level
and the window (`SessionMeta.context`); Cursor reports none, so it has no
meter. Its hover says "124K of 200K tokens", with ", compacted 12m ago"
once the thread has compacted, or "Compacting context". A click opens
a 320px popover (a `LazyPopover`, out of the first paint) above it: "Context"
with the live total at the end, "Compacting context" with its spinner while that
runs, then the harness's categories largest first, the memory files and MCP
tools each under the category it details (at most six, largest first, then
"+N more"; a list the harness sent no category for stands after them with
its total; a memory file reads by its name and where it applies, "CLAUDE.md,
user" or "CLAUDE.md, docs", its path the row's tooltip alone; a tool reads
"linear/list_issues"; both lists in the sans, one face for names), rows drawn as bones from a sample until the first reading and "Breakdown after
this turn" mid-turn without one; a read that did not answer (the call, or
the harness the host asked: `{ failed: true }` from `session.context`) is one red line,
"Couldn't load the breakdown", with Retry (which spins until the read
settles) under whatever rows it keeps, and a host that answered with no
breakdown reads "No breakdown for this thread yet", muted, in the rows'
place; and Compact at the foot when the thread
can (`canCompact` in lib/threadMenu.ts, the thread menu's rule). The
breakdown is `session.context` through lib/contextCache.ts, polled only
while the popover is open and the turn has settled; mid-turn the host
answers null and the last reading stays under the live total. The popover
gives the focus back to the field when it closes. The sister's row under her field draws this same meter and
Compact over her own session's numbers, its breakdown read by her master's id through a cache of its own
(`ContextMeter`'s `cache`; docs/agents/sister.md "Her context"). No mascot runs along the
composer.

Past 30% of the window (`COMPACT_OFFER_PERCENT`, beside `contextTone`'s
threshold in lib/contextUsage.ts) the row also offers Compact in one press
(`CompactNow` in chrome/ContextMeter.tsx), a 24px ghost `Button` in the
meter's ink, muted and amber with it, the first of the right-hand controls,
so it fills the row's free space and its words, whatever their length, move
none of the others.
Its words are its state (`compactState`, `COMPACT_WORDS`): at rest "Compact"
compacts now, as the popover's does; mid-turn or paused "Queue compact"
queues `/compact` as the command first in the queue, in the one step that
queues it (`queue.compactNext`, a method an older host refuses rather than queuing it last), and it runs as soon as the turn ends, into a wait on background work too (the host releases the
queue on a settle into watching, and the watch and its wake go on after the
compaction); "Compact queued" stays while it waits, the press reading so at
once, and a press takes it back out of the queue (`queue.remove`). Its
tooltip says what a press does ("Compact the context now", "Compacts once
this turn ends", "Cancel the queued compact"). A dialog's composer that
closes on a send (New pass) stays open for it. It is absent wherever the
meter is absent, at 30% and below (a queued one stays), where the thread
cannot compact (the popover's rule and a driver that compacts, Claude, Codex
and Muse, at rest; mid-turn only a harness whose compaction is a turn,
Claude and Codex), while the harness compacts (the meter's spinner says so),
and after a "Compact" press until the harness starts or the level moves. It
fades in over `--dur-hover`. The popover's foot says the same by state:
Compact, Queue compact, or "Compact queued" with Cancel; a Work thread's row
draws the same button before its meter.

The row under the box is the `composer-bar` size container, so a narrow box
gives way in one order, by container variants and never by script: the
free space first, then the context meter's percent (under 400px; the ring
stays), then the model button's effort word (under 368px), then the
permission mode's label (under 320px, so its icon is left; its accessible
name and tooltip still say "Permission mode: <mode>"), then Compact's word
(under 256px, down to the thread menu's 14px Compact glyph), then the model's
name, truncating and then gone under 144px so the harness icon is left.
The row never wraps. In the box, `+` and Send never shrink and the field
takes what is left; at a 220px box the row holds the model's icon and name,
the ring and the mode's icon.

Each project has one draft (lib/projectDrafts.ts), kept under the strip
order's key, so a linked project's copies share it: its text, @ chips,
attachments by path, model, effort, permission mode, type, rules and host
are remembered in localStorage (`docket.projectDrafts`, 64 projects, 30
days) and come back when the person returns; pasted bytes live for the run
only. ⌘N, the strip's +, the rail's New chat, New thread… of any type and
Split all go to that one draft and focus its box, retyping it when a type
is asked for, text kept; a project switch with nothing to land on opens it
too, and nothing reaches the host before the first send, which clears it.
A tab holding only the draft closes when the person leaves it; a draft
beside a thread in a split stays. At boot the host archives a day-old root
thread with a placeholder title and no rows, which an older New thread…
made at the click (`archiveEmptyThreads`).

Under the row under the box, 4px below it with the same 6px inset (its
pickers' 14px glyphs on the model's and `+`'s axis), one more quiet row (`DraftRow`) holds
project, host, branch and type on the shell's
new-thread screen and until a thread's first message. An unsent code
draft's type is a choice he sees (chrome/DraftType.tsx): Chat | Master | Prototype,
the 24px segmented switch (a `muted` track, 12px labels, the gliding
pill), then one control for every other type (chrome/ThreadTypeChip.tsx
with `types`: "Other" in the row's muted 12px and the select's chevron;
holding a type it reads that type's tinted glyph 4px from its name, in
`foreground`, and the switch holds no choice; under 24rem the name goes
and the glyph stays; each item the glyph over its hint), and after a research draft's type a 24px `SlidersHorizontal` glyph,
"Research options", that opens the options dialog and reads in
`foreground` while the draft holds any. Master is a chat whose first send
creates the thread pinned (`session.create { master: true }`); Prototype is
a type of its own, and picking it takes a Master pick off; the pick
lives on the draft's record, and a pick on the switch hands the focus
back to the field. A draft with no project offers no Master (a batch runs
its steps on a project) and keeps its research options after the plain
select; a draft's options leave with its type. Under 24rem the branch's
word goes and its glyph stays, as the host's name and a held type's do. A
Work draft, a draft with no project and a thread that exists keep the plain
type select (the type's glyph and name in the row's 24px box, the
select's 28px `sm` stepped down). The project picker
(chrome/CwdPicker.tsx) names the folder in the row's 12px sans, "Home" for
the home folder, its path in the tooltip alone. In One Docket a repo
draft's branch control says where the thread will work
(oneDocket/features/project/WorktreeControl.tsx, seated through
lib/draftPlacePort.ts; the classic row keeps its branch picker): the same
24px ghost control in the same place, the branch glyph and the branch in
12px mono, the branch and its folder's path in the tooltip ("master in
~/code/site", so a narrow row's glyph still says which); holding a new worktree it
reads the folder-plus glyph and the branch, or "New branch" in sans when
the name is left to Docket. The folder's branch comes from the repo's
project row at once and from git when it answers; the control never waits
for it (only the name is bones, and only where no row holds a branch), and
where git cannot say it reads the folder glyph and the folder's name.
Under 24rem the word goes and the glyph stays.
Its menu (288px, as the project picker's) is one radio group, "Work in":
the repo's folder by its folder's name (the folder glyph) with its branch
at the row's end, a new worktree's pick (folder-plus) with "On send"
there, then his worktrees by branch (the fork glyph, which the control
wears too while the draft is in one, so folder, worktree and new each
have a mark),
newest first, a project's own name under the branch where it differs, six
in the menu and the rest under More worktrees (the one he is in always in
the menu); under a hairline, New worktree… ("Change the new worktree…"
while he holds one). That opens the form dialog (448px): Branch (mono,
"Branch (automatic)", up to four matching branches offered under it, a
line under the field when the name already has a folder or a branch) and
Start from (Current HEAD, then Local and Remote; a select, and past ten
branches the select with a field that filters, since a repo of his holds
over a thousand; gone when the branch exists; its bones while the list
loads), then Cancel and Use. A list that
could not be read says so in the dialog's red line and the form still
takes a name. A draft in a worktree keeps the repo's name in the project
picker. A master's draft keeps the classic branch picker. Last in the row, on a
draft of any type, "Name this thread" (chrome/DraftTitleField.tsx): one
line of at most 80 characters in the row's 12px, muted with the row's
hover fill and no border at rest, the field's ring on focus, the typed name
in the foreground, as wide as its words and the first to give way (it takes
the row's whole squeeze before the folder's name narrows, and under a 24rem
row, or a 32rem row that also holds the host picker, it is gone whole, never cut to "Name…"); Enter
or Escape go back to the message. The name lives on the draft's record and
the first send makes it the title (`session.create { title }`), which the
host keeps over the title it would write from the message; left empty, the
thread is named from its message as before. The field sits in the row, not
the title bar, because a workspace's strip never draws an unsent draft, so
the bar has no title there to edit;
the project picker ends in "Choose folder…", the folder dialog whose pick
becomes the draft's project. After the first message the row is gone: the
branch is changed in the Changes section's head and the type is the thread
menu's Type submenu. The goal is the thread menu's "Goal…", on every
surface and for every root claude or codex thread, answered by the app's one
dialog (`GoalDialogHost` in chrome/GoalDialog.tsx); usage and accounts are the rail's meter (A3), and
the context window is the composer's meter above.

The branch in that row (chrome/BranchPicker.tsx) is the branch's glyph and
its name in mono; a folder that is no repo reads "No repo" in sans where
the draft's type works on a branch, and draws nothing on a chat or research
draft (a dead control would be the row's only item: DESIGN's chip rule), and the
wait for the branch is a short name drawn as bones (`Loaded inline`), never a pill.

The host in that row (chrome/DraftHostPicker.tsx) shows for a draft of a
project linked across hosts, or a chat outside every workspace: the host's
glyph and name (under a 24rem row the glyph alone, after the name field has
gone and before the folder's name narrows; the trigger's name still says the
host), and a menu of every connected host; picking one moves the
draft there. A chat outside every workspace moves to that host's home and
stays outside every workspace (`retargetLooseDraft`; the thread menu's
"Move to <host>…" does the same for it). A host with no copy
reads "New copy" and gets one on pick (`project.ensureLinked`); a host with
no checkout is disabled and says why. A new project has its copies on
every host whose workspace is linked within seconds (docs/box.md "One
project across hosts: a new project gets its copies"); one whose copy could
not be made shows the picker too, its other hosts disabled under the reason
(`linkNote`). The default host is the one of the
thread on screen when it is in the project, else the one "New threads start
on" names (the project sheet's New threads section, else Settings → New
threads' Linked projects start on, else the box) when it has a copy and is connected, else the other
host with a copy (lib/projectHostChoice.ts). A pick moves that one draft
and is not remembered.

### Bottom dock: terminals, or the Dev servers tab

One dock slot sits under the main view; it is bottom only (a dock saved on
another side comes back at the bottom at the default height). It holds one
of two things at a time, both in the same shell (chrome/DockFrame.tsx: the
hairline on its top edge, the sash, double-click for the default size; its
height is at most 70% of the window's and never leaves the main view under
312px, the bar with its shelf and a composer's room, `clampDockSize`) and
under the same 36px bar (chrome/DockBar.tsx): the project's terminals as
`Tabs variant="line"` (the terminal glyph, the title (cut at 192px), on hover the whole title over the cwd, or the cwd alone where the title is the folder's, a
close on the active or hovered tab, middle click closes, drag to reorder),
then a "Dev servers" tab with the live count beside it, then New terminal
(⌃\`) and "Hide dock" (⌘J, the bottom-panel glyph, never the X a tab
closes with), both 28px. The Dev servers tab shows only when a host can serve
the project, a server runs or the pane is open. Switching is instant.

- **Terminals** (surfaces/ProjectTerminalDock.tsx): one dock per project,
  the picked terminal below the bar. Only the shown project's dock is on
  screen (`shownDock` in lib/projectTerminal.ts decides the grid's dock row
  and the dock alike); another project's dock leaves the screen whole and
  keeps its terminals running.
- **Dev servers** (surfaces/DevServersPane.tsx): a 288px column (half
  the dock while the dock is under 576px, so the console keeps the rest), the
  starter (one 36px row: the target `Select`, "web (Vite dev server)", and
  Run; the hosts as a `ToggleGroup` with two or more; Replace, Start another
  and Cancel when the thread on screen already runs one; an error line)
  above the dev servers live on the hosts right now, grouped under their
  threads (a 12px muted heading per thread), and the picked one's console
  filling the rest. A row (chrome/DevServerRow.tsx) is what it is in plain
  words with the host glyph (the name wraps in its column, never cut), its
  address and "Open on the Mac :5174" under it, Stop at its end (not drawn for a key that may not stop it; disabled in place while its host is away, the link's words its tooltip, `HeldTip`). In the pane the row picks its console through an
  open control laid over it (`ROW_HOLDS`: Enter or Space picks too), the
  address and Stop its own buttons above it. The address is the row's Open control ("Open
  localhost:5199", "Open in browser" on hover); a server on another host
  opens from "Open on the Mac :5174" and its own address stays plain text. A Stop that fails says so under
  the address in red, wrapped, never cut: "Couldn't stop the server", then the host's reason in
  `dialogErrorWords`' words ("The box is not connected. Try again once it is back."). It lists only what a host still lists; a row the
  host drops leaves at once, nothing animates in or out. With nothing live
  the console's place is one `Empty`: "No dev servers running" over the
  command Run would start. Closed until opened (the thread menu's Dev
  server row, the bar's tab, a Run); open and its height persist, and
  it takes the terminals' height. In this state a terminal tab switches
  to the terminals; Hide closes the pane and the terminals under it.

Asking for a terminal (⌘J, the thread menu's Terminal, New terminal, a
terminal tab) puts the pane away. Dev server consoles are never terminal
tabs.

### File tabs: one header row over the editor

A file opens as a tab in a file pane (surfaces/FilePane.tsx), the editor
in CodeMirror (surfaces/FileEditor.tsx). A changed file opens as a review
tab: the same editor in diff mode, editable, with stage and revert on each
hunk. The tab names the file and shows its dirty mark (chrome/SurfaceTabs.tsx);
nothing under it repeats them.

- **The note**, when the app shows a file instead of handing it to the
  editor ("This Mac's copy is different, on branch X", "No copy on this Mac", a launcher
  that failed: "Couldn't open it in IntelliJ IDEA. Opened here instead.", never the thrown text), is one `Alert` above everything (surfaces/FileNoteBar.tsx):
  info for a read-only preview, error for a launcher that fell back or an
  action that failed, "Read-only" after the text, the one action at the end.
  A file of a repo a thread opened to read has no note: "This copy is
  read-only" stands there alone (`ReadCopyBar`).
- **The conflict bar** (surfaces/ConflictBar.tsx, the note's shape through
  `EditorAlert`) sits under the note and above the header, in both editors.
  A disk change under unsaved edits merges in when it touches other lines
  (lib/diskRace.ts); when it touches the lines being edited nothing is
  written and the bar asks: "Changed on disk where you were editing" with
  Reload and Keep mine (⌘S), or "Deleted on disk" with Restore.
- **The header** (surfaces/FileHeader.tsx) is one 32px row on every file
  tab: the folder in mono, cut from the left; on a review tab `+n −n`;
  then "Saving…" or "Save failed" while that is so, Preview and Source on a
  Markdown file, and on a review tab the change stepper ("2/5" between
  Previous and Next, sans tabular numbers like the counts), which leaves
  with Revert and Stage once no change is left to review. A failed save
  is the failed `StatusMark`: its glyph, "Save failed" medium in red and
  the reason regular and muted after it, whole on hover only while cut
  (`TruncateTip`, "Save failed: The disk on the box is full." as one
  string), no Tab stop. The reason is a known cause in `workErrorWords`'
  file-write words; an unknown one leaves "Save failed" alone, never the
  raw error or a path.
  There is no footer and nothing floats over the text.
- **The body**: the editor, or for Markdown the preview and the source
  swapped in place. Loading is bones of code lines under the
  header's slot; a file that will not open is one `Empty` with Retry.
  An image, a video or an audio file is the media viewer
  (surfaces/MediaViewer.tsx): its facts are one comma run in the header
  ("320 × 200, 2.0 KB"), a review's side led by its word ("Before, 320 ×
  200, 1.0 KB"), an image's Fit and 100% beside them; an image that is
  still loading is a bone in its box; a file that failed is one `Empty`
  naming the host mid-line ("No such file on the box.") with Retry, which
  spins until the host answers, and the header then shows no size and no
  switch. The native players follow the theme's `color-scheme`.
- **The diff** tints added and removed lines success and destructive at
  10% beside the gutter mark, never with a left bar (editorGit.ts
  `gitThemeSpec`); the hunk bar is a floating layer.
- **⌘F** is surfaces/FindBar.tsx on Kobra components, rendered into
  CodeMirror's panel at the top right: the field with its count inside (a
  fixed 240px slot, so no count moves the controls to a second line), the
  case, word and regex toggles, Previous, Next and Close, and the replace
  row under it while replace shows. It opens from the keyboard, so it has no
  motion.

### Panes

A tab holds a tree of panes (surfaces/PaneTree.tsx on lib/layout.ts); the
pieces it draws are surfaces/paneChrome.tsx.

- **The header.** Alone in its tab a thread has none. In a split every
  thread pane has a 36px `PaneHeader`: the title (13px, truncated; a
  subagent's, which has no chip, shows whole on hover) and Close, a ghost icon button with "Close
  pane ⌘W" on hover. ⌘W closes the focused pane in a split (File › Close
  Pane) and the tab of a thread alone in it (File › Close Tab; "Closing a
  tab" under the thread strip). The focus mark is the header itself: the focused
  pane's is the content's background with the title in foreground, the
  others' the rail's gray with a muted title. A file pane's tab bar takes
  the same two backgrounds. No dot, no status mark, no grip.
- **Moving a pane.** The whole header drags it (the file pane's bar from
  its empty end); past 5px the pane dims and the drop zone shows where it
  lands. Escape cancels.
- **The sash.** A hairline between panes with a 6px hit area each side; a
  4px band on it takes the rail handles' hover and drag tints, and the
  accent when focused from the keyboard. It is focusable ("Resize panes"):
  the arrows along its axis move it 2% (Shift 10%), and a double-click
  makes the group's panes equal. A sash between side-by-side panes keeps
  both at 360px or more (`clampSashBoundary`, the same `THREAD_MIN` the
  right panel yields to); where the pair is narrower than two of those it
  parts evenly. A side-by-side group one of whose panes would be drawn
  under 240px (`PANE_FLOOR`: a composer's row is cut to glyphs there) is
  drawn top to bottom instead, the same panes, sizes and sash, and side by
  side again once there is room (`stackCramped` in lib/layout.ts, at draw
  time in PaneTree.tsx; the saved layout does not change, and the tree
  renders again only when a resize crosses that line). Every resize handle shares `useSashKeys`: axis
  arrows move 2% of its container (Shift 10%), and double-click resets its size.
- **The drop zone.** The half the pane will take, a box inset 4px with
  rounded corners, the hairline and a translucent muted fill, fading in at
  `--dur-fast`; it moves between edges in place. The nearest edge wins:
  every drop splits, nothing drops in the centre.
- **A chip onto a pane.** A thread's chip dragged out of the strip shows
  the same drop zone on the pane under the pointer, and a release there
  opens the thread on that edge, its tab forward and its composer focused
  (`workspaceActions.dropThread`; the strip's chip follows the focused
  pane): a thread already in that tab moves, one
  from another tab leaves it (that tab goes when it held only the thread),
  one open nowhere joins. A release elsewhere, Escape or the window losing
  focus does nothing.
- **Parked tabs.** Only the shown tab's panes take a drop: a parked tab is
  `content-visibility: hidden`, `pointer-events: none` and `aria-hidden`.
- **States.** A gone thread's pane offers Close pane in a split and Close
  tab alone. A slow or failed load is one 12px muted line, its facts one
  comma sentence ("Waiting for the box, 12s", "The box did not answer,
  retrying in 4s", never the host's raw error), then Retry.

## Thread views

### Chat

The classic transcript, on Kobra's primitives (docs/DESIGN.md "The one
standard") over the existing virtualized list: streamed assistant text,
tool calls clumped into action lines, the code block (shiki stays), the
approval card, and one
*working line* per live turn (the working mark and the shimmering words of
the phase: Sending, the host's wait, Thinking, the running call), which becomes the closing line when the turn ends. A thought
is no row: how it is drawn while it streams and after is docs/DESIGN.md "The transcript". The person's message is a soft
bubble on the right (`card`, 12px corners, 12/8 padding, at most 85% of the
column, no outline); the model's prose is plain text on the left at 14px on
22px lines. Column max-w-3xl (768px) centered (`COLUMN_MAX_CLASS` in
surfaces/transcriptOutlineModel.ts), the footer flush with it in every
placement (below). docs/DESIGN.md "The transcript" has the row metrics and
the gaps.

The transcript's left side lists the person's own messages, in every
thread but a master (a master's board has a timeline that lists his
messages with their times, so the transcript draws no second list there:
AgentTranscript.tsx counts none for a thread whose meta says `isMaster`,
and the placement is `hidden` at every width)
(surfaces/TranscriptOutline.tsx, rules in surfaces/transcriptOutlineModel.ts):
one 28px row per user or handoff message (a steer and an optimistic send
included; reports, nudges and notices never), its first line in 13px muted
text and its clock time ("2:32 PM", `clockTime`) at the end in 12px `tabular-nums`; a thread that
spans days heads each day with a 12px medium label (Today, Yesterday, Oct 30), a group heading as
DESIGN "Typography" sets it, its text on the rows' own 10px inset.
The message being read (the row a third of the way down the viewport; the
first at the top, the last at the end) is in foreground with
`aria-current`, nothing else. It is 208px wide, 16px from the pane's edge
and 24px before the column: from 1264px it sits in the centred column's
gutter, from 864px the column moves right to start after it (never under
600px), and under 864px or with fewer than two messages it hides. It
mounts inside the scroller as a zero-height sticky child, so a wheel over
it scrolls the thread, and caps at the viewport less 40px with its own
scroll. One tab stop; arrows and Home/End move, Enter or Space lands at
once, a click glides; "Earlier messages" heads it while older history
remains (a read of it that fails is "Couldn't load" in red with Retry, on
the rows' text edge: the heading already says what). Nothing in it animates but its fold: a 24px ghost chevron sits
above the rows, its glyph on the rows' text edge, pointing left while the
list is open and right while it is folded (a `SwapIcon` between the two
glyphs, never a turn), and folds the list sideways to the chevron alone and
back; the chevron's tooltip, View → Hide Message List and ⌘⇧M do the same
in every thread of the window, which remembers the choice under one
localStorage key (lib/messageListFold.ts). The rows slide out past the
pane's left edge and fade (opacity and translate, `--dur-fast` going,
`--dur-base` coming back, a fade alone under reduced motion), then leave
the tab order; the rows ride their own chunk (`messageListChunk`,
surfaces/TranscriptOutlineList.tsx), so a list folded from launch loads
nothing until it opens, and an open one draws with the transcript, no
entry motion. Folded, the chevron stays where it was, at the pane's top
left: the centred column starts at least 48px from the edge at 864px, so
the chevron never sits over text.
Folded, the list gives its width back. From 864px to 1264px the column
goes back to centred (`columnBeside`, `columnBox` in
transcriptOutlineModel.ts) and the footer with it (`ChatFooter` reads the
same flag); below 1032px that also widens it toward 768px, so its rows are
measured once and the reader's anchor row holds the place. The layout
changes once; the column then glides from where it was on a transform
alone, on the list's timing, so the two never overlap (surfaces/
columnGlide.ts; a fold caught mid-glide starts from where it is, and
reduced motion, or a resize that crosses 864px or 1264px, snaps). From
1264px the column is centred either way and nothing but the list moves.
The rule this replaces, that a fold never reflows the transcript, went
because the owner asked for the width back. Folded it is the chevron and
nothing else: a rail of dots would say the list a second time in a form
that names nothing.

While the thread has changes nobody kept, the checkpoint strip sits on the
composer's top edge (chrome/SessionReview.tsx): one 32px row with the file's
name in sans (a name, not code), or "3 files", and its `+n −n`, which opens the diff pane, then Undo
(after a confirm naming what goes back) and Keep. With nothing to keep it is
absent. It is the one control for the host's checkpoint.

### The board views: one frame

Plan, research, project plan, implementation, prototype and master share
`SplitShell` (surfaces/threads/SplitShell.tsx): the board on the left at a
dragged split (30 to 70 %, double-click resets to 50), the chat on the
right, never under 360px beside the board. In a pane under 680px
(`narrowFold`, `NARROW_FOLD`) every board view keeps its board whole and
the open chat lies over the board's body under its header, as the canvas
pane does, so the header and the conversation toggle never leave. A
board may ask for a fitted width (`fit`, in px): it gets `min(<fit>px,
50%)` while the chat shows, until the person drags the sash, and a
double-click then goes back to the fit instead of 50; only
implementation asks today. The
transcript's prose breaks a token longer than its column (a bare URL, a
path) instead of widening it; a code block scrolls inside its own box. The board has one header: a short title, under it on the title's own left
edge one muted state line in
`tabular-nums` (its facts one comma run, "2 of 3 angles, 12 sources, 4 searches", never a middle dot or space alone), the view's
actions, and last the conversation `Toggle` (`ChatToggle`, pressed while
the chat shows). A view with a state line stands two lines tall, 52px (the
title's 20px line, 2px, the state's 16px line, centred); a view with none (a
build, a master) keeps the one 36px line. The state line is never beside the
title (grounded text: the status under the title). The header is a size
container for the view's own controls (a build's noun, Compare's word); the
title and the state line each cut to an ellipsis at the header's width (in
a state, its word holds and its detail cuts); the title and the state line never leave a narrow header; the
actions never cut; in a header under 22rem (a board dragged to its least
beside the chat) Start build and the header's Back are their glyphs alone,
named still (Start build is named on hover only there, since wider its
words are on the button; Back's tip says where it goes and its key at
every width), and so is a prototype's Send notes (its count in its name, its
glyph the spinner while the notes go); while Send notes is there the Prototypes shortcut leaves
(the thread's menu has it). Compare never leaves: it is the one way into
the comparison. A plan's link to its build loses its noun under 22rem and,
under 16rem (opened from a master's board, Back before it), its state's
word too: the two glyphs stay, the words are its name and its tooltip. So the title, a state's word and the conversation toggle keep the room. Under the narrow fold the open chat lies under the header
it has, 52px or 36px down. While the chat is folded and the thread is paused, the
board draws the paused row of the slot above the composer under its header
(`held`, `heldRowOf` in chatSlots.tsx: Stop, Continue, a master's "and 3
batch threads with it"), so a pause never goes out of sight; with the chat
shown the chat's own slot says it and the board draws nothing. Folding is a toggle, not a tween: the board takes the full
width at once, the chat stays mounted (`inert`, parked at its last width)
and fades back in over `--dur-fast` when shown again. The fold is
remembered per thread for the app's run (`useChatFold`, lib/chatFold.ts),
so a tab switch that unmounts a parked view keeps it; a relaunch starts on
the view's phase default, and a question waiting at a remount still opens
the chat. Each view's document
is one column, `max-w-2xl`, read as a document: 15px on 24px lines,
headings above the body (`AgentMarkdown size="document"`). A view without a board is the chat
alone, with no header.

### The canvas pane: an item beside a Work thread

Built: the frame below, every kind's body (docs/DESIGN.md "The canvas
pane"), the rail's and the Work column's Work rows and Settings → Work.

The canvas is `SplitShell` with an item in the board's place: the item on
the left, the thread on the right at 360px or more. In a pane under 680px
(`narrowFold`, `NARROW_FOLD`: the thread's 360 and the item's 320), the
item keeps the width and the open thread lies over its body under the tab
row, so the item and the fold toggle never vanish; a container query on
the shell draws it, so a static render shows it too. The item takes the
rest by default: the split starts at 70% for the item (a board starts at
50%), and the sash, its double-click reset and the fold work as on every
split view. Top to bottom on the item's side:

1. **The tab row**, 36px on `sidebar`: one 28px tab per open item (6px
   radius, 2px apart, 6px from the ends, the kind's 14px glyph and the
   name), then ⋯, a Microsoft file's TempCode/Excel or TempCode/PowerPoint
   switch beside it, and last the conversation toggle in its usual place.
   One item alone is its glyph, its 14px semibold name and one 12px muted
   fact, as a board's header. More tabs than fit shrink to their glyph
   (36px) and then scroll in the row as the title strip's settled row does
   (no bar, a 24px fade at a cut edge, a wheel turned sideways), the
   selected tab brought into view; ⋯ and the toggle stay put.
2. **The kind's bar**, 32px on `background`, 12px muted, in a fixed order:
   avatars (20px), the mode menu ("Agent suggests" or "Agent writes"), the
   kind's tools, History, then the review stepper (Previous, "2/6", Next,
   Reject, Accept) at the end. A kind with nothing to put in it draws no
   bar, so a stub is the tab row and the body. Under 560px of item
   (`BAR_NARROW`, a container query on the bar) the people go, the mode
   reads "Suggests" or "Writes", tools a kind marks `data-narrow-hide` go,
   History turns to its glyph with a tip, and the stepper drops its group
   label and trades Previous and Next for one Next that goes round to the
   first, keeping "1/3", Reject and Accept, which never shrink; the bar clips rather than spill. Wider, a marked tool also goes
   while the tools slot cannot hold it whole. With
   one change in hand the stepper is Reject and Accept alone. A state line for a source
   that cannot be reached sits under the bar, 32px.
3. **The body**, on `background`, scrolling on its own. The selection bar
   floats over a selection in it (32px, Ask ⌘L first).

The thread's composer gains a chip row inside its box, above the field,
shared with the file attachments: one 24px chip per item the message is
about.

### A subagent in the chat's place

A Work subagent opened from its root's transcript, Agents rows or a face in
the kind's bar takes the thread's chat column, in the same `CanvasSeat`
(docs/DESIGN.md "A subagent in a Work thread"; docs/agents/work-canvas.md "A
subagent in the chat's place"). The root's view stays mounted under it,
hidden and inert at the column's width, so Back finds it at its scroll. The
column is the 32px head (Back, 24px; the title, 13px medium) over the
subagent's own view and composer (`ThreadView bare seat={false}`,
work/watch/SubagentColumn.tsx). The item's side keeps its 36px tab row,
narrowed to the subagent's things, and the item is the same mount it was
in the thread's view. With no file the column is the whole pane, as a
thread with no item is. Under `NARROW_FOLD` the view opens folded on the
file, and Back leads the tab row while the conversation is folded or lies
over the file.

Where it departs from the master's child view ("Master" below, on purpose):

- **The head** is 32px with a 13px medium title, level with the kind's bar
  beside it as the Ask dock's head is, not the board's 36px header with a
  14px semibold title; Back is a 24px glyph, not the ghost "Back" button.
- **The right panel and the title bar's agents cue stay the thread's**: the
  Agents rows are how he moves between subagents, so they never follow
  the child.
- **The pane stays**: the child takes the chat's column only, never the
  whole pane, and the item beside it is the thread's.
- **The keys are the master's**: Esc and ⌘↩ outside the composer go back,
  and ⌘W anywhere in the view does too.

The rail gains Outbox after Inbox (whenever Work is on, with its count) and Work
Chats after Chats, and a second heading, Work, whose + lists the sectors
with no workspace yet; a Work workspace's row leads with its sector's
8px dot where a code workspace's leads with its glyph. The Work column
gains a first group of `RailRow`s (Mail, Tasks, Agenda, Files,
Routines and the rest, one muted trailing fact each, Mail's the sector's unread count; `WORK_VIEWS`) 16px above the
project cards; an unlinked Work workspace has no view rows. A LifeOS
project's card has no branch line. A view opens over the thread panes,
under the strip, and the strip stays; picking a thread or the row again
closes it.

The Files view (`work/files/FilesView.tsx`) draws its own head (`ownHead`):
a 200px sidebar at the left (folded under 640px of view, under 900px while
a chat is docked, and by its toggle) and to its right a column of the 36px
tab row, then a page or a file. The sidebar runs Home, Recent, Starred and
his saved searches; Places (the workspace's folder, LifeOS, each Teams and
OneDrive place, each Google Drive, a place opening to its folders under
its row); Projects; then From mail, Made by threads and Trash. A page is
its 44px bar (Back, Forward, the trail or Go to's or Search's field in its
place, the view switch, View options, New) over the folder in its shape:
List, Grid, Columns, Gallery or Beside, with a details pane beside a list
or a grid where he asks for one, the bar for a selection of two or more
floating over its foot, and Quick Look as a layer over the page. A file
is its 48px header over its kind's own pane, with a second file at its
right where he opened one to the side, and the docked chat last, each
split by a hairline sash; Full Window lays the file over the app's whole
window. The root carries `data-files-view`: while focus is inside it the
app's tab chords (New Tab, Close Tab, Reopen Closed Tab, Next and Previous
Tab, Back, Forward, Go to, Search) act on the Files tabs (`lib/filesKeys.ts`
holds the port; the chords are the view's own, `work/files/chords.ts`).
The tabs are the workspace's, kept on its host; which one is shown, the
sidebar's fold and open folders, each folder's shape and order and the
dock's width are this window's (`work.files.view.v1`, by a window id kept
in `sessionStorage`).

Settings' Work group is Setup (the Work page), Digest, Mail, Files and
Connections, and each job is a page under Jobs (docs/agents/settings.md
"The pages: Work" and "The pages: jobs, workspaces, Archive"). The Work page
has Work is on for, a switch per computer (alone while Work is off
everywhere); Access for each job's new threads; Without asking you; Travel;
On this Mac. Off everywhere, the jobs and the other Work pages leave the
list and the Work page stays. A job's page has Computers its threads may
use, New threads, Rules and Proposed, and Writing and mail. The Outbox's
grants are a sheet the Work page and Mail open.

### Planning — a document, not a conversation

The main view IS the plan file (`.temp-code/plan-<thread>.md`), rendered
as the document column and streaming as it is written. The chat sits
beside it while the plan takes shape and folds once the plan is written or
handed off; a question forces it open. Header: the plan's own `#` heading
(the thread's title until it has one; the document then starts under it,
never repeating it as its first line; a project plan keeps "Project plan")
and the task count,
which once the plan is written and settled with no build yet is the Plan
ready mark with the count as its detail;
before the handoff one primary **Start build** opens `StartBuildDialog`
(the board's add sheet's form: the goal first, prefilled from the plan
with "Every task in the plan is done", naming no tool, so a Java project
reads it as well as a TypeScript one; a refused start is the host's reason
in words, `failureReason`, never the raw text; then Model with its effort and Access as
label-and-control rows; Start calls `plan.implement`, one build). After the handoff the header names the build
(the build's tinted type glyph, "Implementation" and its `StatusMark`, each
8px from the next; in a header under 22rem the noun leaves for the tooltip,
"Open the implementation", and the button's name, so the plan's title keeps
its room) and
opens it. Each section of the document sits 20px under the one before, the
room the markdown gives a heading after a paragraph. With the chat folded,
a heading outline sits at the left edge when the board leaves it room
beside the centred 672px document (a container query on the board,
`@min-[69rem]`, never the window's width); it lists the sections the page
renders, so a project plan's milestones are one entry. The frontmatter is
never a section. A task list draws its checkboxes with no bullet.

### Implementation — the tasks and the changes

```
┌ plan heading ── [plan] [planned in] [chat] ┐┃┌ chat ─────────────────────
│ Pass 1  Move the notes   1/1 +40 −12  ›     │┃│ …
│ Dec 31  Opus 5.5  High  200k  $1.20         │┃│
│                                             │┃│
│ Now make the gate run beside the build      │┃│
│ ┌ ◔ Tasks                         2/4 ⌃ ┐   │┃│
│ │ ✓ Read the brief and the board   12s │   │┃│
│ │ ✓ Measure the labels             41s │   │┃│
│ │ ◉ Fit the board column to the  1m 3s │   │┃│
│ │   widest task                        │   │┃│
│ │     ✎ Edited SplitShell.tsx  +18 −4  │   │┃│
│ │     ▸ Ran bun run typecheck          │   │┃│
│ │     ◎ Reading task-list.tsx          │   │┃│
│ │ ○ Docs                               │   │┃│
│ └──────────────────────────────────────┘   │┃│
│ ◉ Needs you  Bash: bun run gate             │┃│
│                                             │┃│
│ Changes                                     │┃│
│ Measure the labels                          │┃│
│ taskListWidth.ts               +62 −0  ›    │┃│
│                                             │┃│
│ closing report (15px)                       │┃│
│ [Start pass 3]                              │┃│
└─────────────────────────────────────────────┘┃└──────────────────────────
  the widest task, 320px to half the pane        the chat takes the rest
```

**The column fits the list.** While the chat shows, the board is as wide
as its widest task needs on one line (the card's border and inset, the
mark, the label and the widest time a row shows under an hour, "59m 59s",
so a ticking time never widens it; the header's own need is a floor),
never under 320px, never past the content's 672px and never over half the
pane; the chat takes the rest. `TaskList` measures its labels on one
offscreen canvas (lib/taskListWidth.ts) and reports before paint and again
once the fonts load; the width follows the labels only, so a task
starting, finishing or ticking never moves it, and a rewrite that changes
the widest label changes it once, without motion. Changes, past passes
and the report cut or wrap inside it. A drag on the sash sets the
person's own split (30 to 70 %) for the view's mount; a double-click goes
back to the fit. Folded, the board is the centred 672px document as
before.

The board is the pass's `TaskList`: every task one 28px line cut at the
column's edge, its whole text in a
tooltip on hover while it is cut, and the running task alone whole, in
full foreground, so when the next task starts the last one collapses to
its line and the new one opens. **The running task shows its work:** its
last three steps (`liveSteps` in implementationBoard.ts: the calls the
transcript folds into a working line (thoughts are no rows), never the todo calls
and never a waiting approval or question, which stay the Needs you line)
sit under its label, indented to it, as the transcript's own rows
(`TaskSteps` through `ActivityRow`), on the card's surface with no box of
their own; a file, a diff or an agent opens from them as in the chat.
Older steps leave the top as new ones land; the chat keeps the full
history. They open on their own when the task starts (on the layout
spring, height and opacity) and fold when it is done or the pass settles
(`--dur-slow`, `--ease-out`), the next task's opening as they fold; a
pause or a waiting approval keeps them. While they show, the running
label is their trigger, its chevron on hover, on focus and while closed;
a person's close or reopen holds for that task (the transcript's open
store). A step that lands fades in and rises 4px; nothing moves at mount;
under reduced motion the open and close are a `--dur-fast` fade. Each started task ends its row in the time
its blocks worked (12px, muted, the running one ticking on the shared
clock, a done one in the done tone, nothing under 1.5 s); folded, the
header names the running task on one cut line. Then one line per approval or question
waiting on the person (opening the chat) and the last failure (or
Stopped), then the files each task changed (`ChangeRows`: a row per file
under its task's name (13px muted, a step under the section's 12px
medium "Changes"), shell-made ones marked `shell`, each one
`ItemButton` on `ROW_PRESS` ending in its `Counts` and the chevron 8px
after, opening its diff preview in place with Open diff under it), then
the closing report.
Earlier passes fold into rows above (number, request, tally, diffstat and
the run's record), each opening its tasks and changes; a pure Q&A pass has
no row. A finished pass offers **Start pass N**, which arms the next
message as a new pass; folding the chat while a pass is armed puts it back.
The header's [planned in] button opens the planning thread and draws the
plan type's tinted glyph.
Live subagents and the working tree's changes are the right panel's
Agents and Changes; the transcript keeps every tool call. The pure folds
are `implementationBoard.ts`.

### Research — the report and its sources

Header: the report's title (else the thread's, else "Research"), said
once, with the angles (only finished ones count: done, idle after its turn or
failed; never one queued, paused, stopped or watching), sources and searches as one comma run (under a
30rem header the searches leave whole, never cut), and a button
opening the report file. Under it the report's `StatusMark` and summary
while it is written, its body once complete (over it "1 angle still
running" while an angle runs or starts; one waiting on an answer is not
counted);
then the angles, each opening its agent, live ones saying what they do,
any other unfinished state said by its `StatusMark` (Needs you, Queued, Paused, Failed),
their findings opening the file, and under each query its sources (the
favicon, the title, the host, the claim; the address in a tooltip).

### Prototype — the looks

A prototype thread (docs/agents/prototype-threads.md) opens as a chat. From
the first look it pins, the board takes the left (`PrototypeView`,
surfaces/threads/PrototypeView.tsx; its parts and rules under
surfaces/threads/prototype/).

```
┌ Menu looks                       [Send 2 notes] ▦ ◫ Compare ▣ ┐ ┌ the chat ─┐
│ Showing you 4 looks                                           │ │           │
│ ┌──────────────┐  ┌──────────────┐                            │ │           │
│ │   picture    │  │   picture    │                            │ │           │
│ └──────────────┘  └──────────────┘                            │ │           │
│ A Head   ✎2 ↗ [Build this]  B Feed   ✎ [Build this]           │ ├ composer ─┤
│ The status leads the board  One list by time                  │ │           │
```

Header: the thread's title, then one state line (`boardLine`): "Showing
you 4 looks" once the thread has stopped and waits on his pick (the words
its master's board files under Needs you); "3 looks so far" while it still
builds the round ("Round 2, 2 looks so far" past the first); "Picked B"
once he has picked from the newest round ("Picked A and C" for two: the
letters alone, since the edge on the look says which). The state line
stands under the title at the header's whole width, and stays while notes
wait to be sent: the header keeps its height, so the looks never move for
a note. Its actions, in order: Send notes (`default`, `sm`; "Send note", "Send 3 notes"; only
while notes of his wait to be sent and his key may send them; "Sending…"
with its spinner while they go, the spinner alone where the button is its glyph), Prototypes (a 28px ghost glyph, the
gallery; opens the project's Prototypes page; absent for a thread with no
project), Compare (a `Toggle`, the two-column glyph and the word; only
with two looks or more), then the conversation toggle. The chat is open by
default.

**The grid.** The board's body is the looks by round (`RoundsGrid`), 24px
between rounds, in the document's 24px inset. One round has no name. With
more, the newest leads and stands open, and each round is under one 24px
line: its name as the fold's trigger ("Round 2", 12px medium muted, the
disclosure chevron after it), then 8px on its facts in 12px muted
(`roundFacts`: "4 looks", and for a round before the newest what he
picked from it, "4 looks, picked B"; the newest round's pick is the
header's own line, so it is said once). A round before the newest is
shut until he opens it; shut, its looks still stand under the line as
52 by 32px pictures that take no press (`LookStrip`, twelve at most). A
round is a grid of tiles at least 272px wide (the board's own width where
it is narrower), 16px apart and 24px between rows. A tile:

- the picture, whole and never cropped, centred in a 16:10 frame on
  `stage` at the 8px radius on `image-outline`; a `Bone` in the frame until
  the small copy arrives, the picture itself over it once it has crossed
  the link. A press puts the look on the stage. A look that only runs live
  has no picture: its frame says "Runs live" in 12px muted and takes the
  same press. One whose file is gone or was no picture says "Picture
  unavailable", and takes the press only if it has an address to run at;
- 8px under it, one 24px line: the look's letter in muted tabular figures,
  6px, its title in 13px medium (cut with its tip), and at the line's end,
  4px apart: his notes (a 24px ghost glyph, with their count beside it once
  there are any; it opens a 320px popover holding the notes and the field,
  below), Open live (a 24px ghost glyph, for a look with an address; held
  with "Not reachable from here" while its address does not open on this
  computer), then Build this (`outline`, `xs`);
- 2px under that, the one line on what sets it apart, 12/16 muted, whole:
  it is what he compares the looks on, and 140 characters at most.

Build this starts the build at one press: it reads "Starting…" with its
spinner while the host starts the thread, and the other looks' presses are
held meanwhile. A picked look's frame takes the selection's edge (2px
`accent`, a 2px gap out) and its press becomes Open build (`ghost`), which
opens the implementation thread; the other looks keep Build this, and a
second look built is a second build: both keep their edge and their Open
build. A key that may not start a thread sees no Build this; a host out of
reach holds it with the link's words.

**The stage** (`LookStage`) takes the grid's place: one look at full size,
or two to four side by side (Compare; `COMPARE_MAX`). Escape, or All looks,
goes back to the grid, and focus to the tile of the look he was on. On
entry the back press takes focus. Where the view is too narrow for the
board and the chat (under 680px, the chat lies over the board), a look or
Compare he asks for folds the chat, so what he asked for is what he sees.

```
┌ ‹ All looks                       62%  [Desktop|Phone] [Light|Dark] ⟳ ┐
│ ┌──────────────────────────────────────┐  C Two modes   ↗ [Build this]│
│ │                                      │  Board and feed behind one…  │
│ │        the page itself, live     ①   │                              │
│ │                                      │  ① The switch should sit…    │
│ └──────────────────────────────────────┘    the button "Board", Dark  │
│                                           2 Keep the rail this wide   │
│                                           [ Note on C            ⌖ ]  │
│ ▢ ▢ ▣ ▢ │ ▢ ▢ ▢                                               ← →     │
```

- **Its bar**, 40px: All looks (`ghost`, `sm`, the back arrow; its tip
  holds Esc), and at the end, while a look on the stage runs live or is on
  its way: the scale the page is drawn at when it is under its own size
  ("62%", 12px muted tabular), a 14px `Spinner` in its place while a page
  loads, Size and Theme (each a `ChoiceToggle` of the workspace's design
  system's names, Desktop and Phone, Light and Dark where it names none; a
  list of one draws no control), and Reload (a 28px ghost glyph). They
  stand from the look's first frame, not once it has loaded. In a board
  under 480px the back press is its arrow alone and the scale goes;
  switches too long for one line take a second, at the bar's end.
- **A look that runs live** is the page itself in a fenced frame
  (`LiveFrame`; docs/agents/prototype-threads.md "Live looks"), laid out at
  the size's own pixels and drawn as large as its place allows and never
  larger than itself, on the look's frame (the 8px radius, `image-outline`,
  the selection's edge once picked). Its picture stands in the frame until
  the page has loaded, a `Bone` where it has none. A switch of size moves the frame's shape in place;
  a switch of theme tells the page which scheme it prefers, and loads it
  again only where the theme names a query for the address.
- **A look that does not** (no address, an address that is no dev server
  on this computer, a server that has stopped, a page that did not load in
  20 s, the web window) is its picture, as large as its place allows and
  never larger than itself; a press opens it whole in the lightbox. Where
  the look does have an address, one 12px muted line 8px under the frame
  says why and no more, since the frame shows the picture (`liveOffWords`:
  "Its page didn't load", "Not running live here"; a cut page adds "cut at
  4,000px of 6,212px") with Try
  again (`ghost`, `xs`) where a ticket can be asked again. A look with no
  picture says "No picture of this look" in its frame, and the line says
  the why alone.
- **One look** lays out as the frame and, beside it in a 288px column 24px
  away, its caption (the grid's: nothing trails the title, its round is the
  strip's grouping and the tile's tooltip) and his notes; the frame stands in the middle of
  its room, so a phone-sized frame never sits at an edge. Where the board
  is under 704px they stack and scroll as one: the caption, the frame held
  to 60% of the board's height, and the notes 12px under it. Tab goes
  caption, frame, notes in both. ← and → step through the looks in the
  strip's order and stop at its ends; a field, the live page and an open
  layer keep their keys, and a stage the chat lies over hears none.
- **Compare** sets the looks in equal columns 16px apart and never under
  240px (in a board too narrow for them all the looks scroll sideways,
  a cut edge faded over 24px),
  each under its caption (the captions' row as tall as the tallest, so the
  frames start on one line; a caption left under 96px for its title puts
  its presses on a line of their own, at its end), at one size and one theme. Live looks side by side scroll
  together: one that moves tells the others how far along it is, by the
  scroller where the others have one in the same place. Compare opens on
  the first two looks in the strip's order, or from one look on that look
  and the next; switched off, it goes back where it was opened from.
- **The strip**, in a 12px band under the looks: every look as a 64 by
  40px picture (`Toggle`), rounds newest first with a hairline between
  them; the ones on the stage wear the selection's edge (`accent`). With
  one look a press shows that look; in compare it adds or removes it, one
  always stays, and a fifth takes the place of the one chosen longest ago.
  A picture is never dimmed. The strip scrolls sideways with a 24px fade
  at a cut edge, and keeps the look on the stage in view. With one look
  the two arrow key caps stand at its end.

**Notes** (`LookNotes`). His notes on a look are a list, 4px apart: a 16px
number, 8px, the note in 13/20 foreground, and under it in 12px muted what
it was written on (what stands at its point, the size and theme, "sent").
A note on a point wears its number on the accent, and the same number is a
20px accent pin on the frame at that point, in the view it was made in.
Remove (a 24px ghost glyph) shows on a row's hover, for a note not yet
sent. Under the list, one 32px field ("Note on C"): Enter keeps the note
with the look at once. At the field's end, Note on a point (a 24px
`Toggle`, the target; offered where the look can take a point: a page
that has loaded, or a picture standing in a look's place): pressed, the
pointer over the frame is a crosshair and the next press on it places a
pin (a press by key, the middle of the look); the field takes focus, and
a 12px muted line over it says where ("At the button "Save"", "At this
point" where the page names nothing). The note is of the size and theme
the point was placed in: once he switches away its pin is not drawn and
its line names that view ("At the button "Save", Desktop, Light"). Escape lets the point go from anywhere on the
stage, and only the press after it leaves the stage. The field holds
while a note is kept and never loses focus, so the next note is typed at
once; a draft is its look's own and waits there when he steps away. Kept notes reach the thread
together on Send notes, as one message of his with each look named, so he
writes on several looks and starts one turn. A key that may not write sees
the notes and no field.

On its master's board (docs/LAYOUT.md "Master") a prototype showing looks
is a row under Needs you (`boardGroupOf`'s `showing`, the digest's
`looks.showing`): line two reads "Pick a look" in amber, as a
question does (`boardLine`, `pickWords`), and 6px under it the row draws `LookStrip`
(prototype/LookStrip.tsx) in the lines' column: the newest round as 52 by
32px pictures at the 4px radius on `image-outline`, 4px apart, four at
most. The pictures say how many; with more looks than the strip draws the
line ends "3 more in the thread", so the strip adds no "+3"; the pictures
take no press, so the row's press opens the thread, where he picks. Once
he has picked, the row is one Finished line that says "Picked Two modes". A
prototype's thread menu, there and on every surface, holds Prototypes.

### Prototypes — every prototype of a project

One full page, over the thread area as Masters and the Inbox are
(`PrototypesView`, surfaces/PrototypesView.tsx; `shell.prototypesView`,
the project and its host; Escape closes it). It opens from a prototype
thread's header (the gallery glyph), from a prototype's thread menu on
any surface (Prototypes), a master's board row among them, and from the
title bar's ⋯ menu on any code thread of the project. It is the
project's, so it has no rail row: the rail holds what is every project's.

Under the 40px title strip (the gallery glyph, "Prototypes" in 13px
medium, the project's name after it in the same size and weight, muted:
two texts on one line share a size, and the ink says which is the name), a `max-w-5xl` column
on a 32px inset (16px under 576px), 24px from the strip:

- one 24px line in 12px muted: "New looks use Kobra on Base UI" with
  Edit… (`ghost`, `xs`), or "No design system is set for this workspace"
  with Set up… (either held while the workspace's computer is out of
  reach); the press opens the workspace's design-system dialog over
  the page. A key that may not set it reads the line alone;
- then every prototype thread of the project that has pinned a look, the
  one with the newest look first, 32px apart, the copies of a project
  linked across hosts together, archived ones among them. A thread is its
  title (14px semibold, a press opens the thread; at the line's end Send
  notes, `secondary` `xs`, while notes written on its looks wait; held on
  an archived thread, "Restore this thread to send notes"), under
  it one comma run of facts in 12px muted
  (its state in the thread's own words, "2 rounds" past the first, "from
  Update 40 Master", "archived", when its newest look was pinned), and 12px
  under that its looks as the thread's own grid draws them (`RoundsGrid`):
  rounds newest first, the earlier ones folded, a picked look in the
  selection's edge with Open build, Build this and the notes press on each.
  A press on a look opens its thread with that look on the stage.

While the looks are read the page is bones from a sample (`Region`); with
none, "No prototypes yet" over "Looks from this project's prototype
threads show here"; a failed read is one red 12px line, "Couldn't load
prototypes", with Retry.

### Orchestration — the chat under a header

```
┌ Ship the iOS thread screens ──────────────┐  ┌ Agents ─────────────────────────────┐
│ 2 working, 1 needs you, 3 done            │  │ Needs you                           │
├───────────────────────────────────────────┤  │ ⊙ Review the fold          ✳ Opus 5.5│
│ the orchestrator's transcript             │  │   Approve rm -rf build         48s │
├ composer ─────────────────────────────────┤  │ Working                             │
                                               │ ◌ Build the shell          ✳ Opus 5.5│
                                               │   Editing HomeView… 3/7, 2m 31s      │
                                               │ Done                                │
                                               │ ✓ Find the row sizes  ✳ Opus 5.5 1m│
                                               └─────────────────────────────────────┘
```

- **The thread is the chat.** Above the transcript, on its column (a
  `ColumnBand`, chatSlots.tsx, the composer's own rule: the scrollbar's
  gutter, and after the message list while it sits beside and open),
  sits `FleetHeader` (fleet/FleetHeader.tsx): the goal (the latest user
  line's first line; none while that is the whole bubble, which the
  transcript shows right under it, so "yes, go on" is never the goal)
  at 15px, and one 13px muted sentence under it, "2 working, 1
  watching, 1 needs you, 3 done" (`fleetSentence`), needs you in amber and
  failed in red.
  Nothing before the first agent. There is no board, no edge tab and no
  "Orchestrator log".
  Under the transcript sit the timer slot and the composer, as on any
  thread: the elapsed time and Stop mid-turn (and, once its host can say
  it, when its result is expected, "Done about 3:40 PM", after the time,
  which stands in a column of its own so the finish starts on one edge:
  `ThreadFinish`, never for a master; a subagent's own view says its
  own), Paused with Stop and
  Continue; while it waits on its agents the slot is empty and the
  transcript's closing line says what it waits on ("Waiting on Review the
  perf pass and 1 more") with the wait's age.
- **The agents are rows in the right panel's Agents section** (`FleetList`,
  fleet/AgentRow.tsx), on every thread that has subagents, in the board's
  sections with a 12px muted heading only where two meet; the glyph column
  sits 12px from the panel's edge, as the Activity section's. A live agent
  (working, waiting, failed, watching, paused, queued) is three lines,
  60px; a settled one (done, idle, stopped) two, 44px, its title muted.
  4px above and below, no gap between the lines: the 13px title on its
  20px line, the 12px lines on 16px.
  Line one: the state's glyph leading (working's spinner the row's one
  moving mark, done's check the panel's only done cue), the title in 13px
  medium across the whole line ("Subagent" when it has none; cut only at
  the row's edge, the whole of it on hover), and the host glyph (two or
  more hosts) at the line's right edge; nothing else. Line two, live rows
  only: the host's phrase while it works, else the state's word where the
  heading does not say it and what the state is about (a question or a
  failure in its tone), then the task tally and the time as one comma
  run ("3/7, 2m 31s"), the time ticking only while live (`agentTime`). The last line, every row, is the
  model in 12px muted (`ModelLine`, surfaces/threads/ModelMark.tsx): the
  provider's logo, the short model, its effort in the composer's words and
  the context window ("Opus 5.5 High 1M", "Sonnet 5.5 Low 200k"; a Claude
  model that offers 1M says the thread's choice, any other its catalog
  window), each 4px from the next, only the model's name truncating; the
  and on a settled row how long it ran at the line's end ("4m 12s"). The
  row is a container with its open control laid over it (an `ItemButton`,
  `ROW_HOLDS` in components/ui/press.ts: a click, Enter or Space opens the
  detail, the row hovers at /5 and presses to /12), and its one tooltip, on
  that control, says what a line cuts, then the model with its role first
  ("Reviewer, Claude Opus 5.5, high effort, 1M context") and when a settled
  agent finished ("Finished 2:02 PM"). On hover, after `--delay-hover`, or
  keyboard focus Open (the agent's thread) and, while a turn runs, Stop,
  its own buttons above the open control, appear at line one's end, in a
  place the line keeps for them at rest (24px, or 50px with Stop; the title
  truncates before it), the host glyph there fading out under them
  (`yields`, nothing reflowing). Rows read the meta (`agentStatus`); a row loads its
  transcript only to quote a waiting agent or a failure the meta lacks.
  Nothing in the list moves.
- **A row opens the agent's detail**, a 672px Sheet from the window's
  right edge (fleet/AgentDetail.tsx, its content
  fleet/AgentDetailBody.tsx, its header fleet/AgentDetailHeader.tsx): the title, the status in full (a working agent's is the word on a still dot: the transcript's working line holds the phase and the one moving mark; after the word, muted, when its host expects its result and how far through it is, "Done about 3:40 PM, 62%", the strip's own part and hover, `DetailFinish` in ThreadFinish.tsx, asked with `eta.get` while it works), one muted
  tabular line (the model line and host glyph, then one comma run: branch,
  +a −d, tasks, context, cost), the transcript (its skeleton while the
  sheet slides in), and a field that steers a live agent and messages a
  settled one; a send that fails keeps its words in the field and says why
  in one red 12px line under it. A spawn row in the transcript opens the
  same detail.

### Master — the project's batch

A thread whose `isMaster` flag is on routes to `MasterView` whatever its
type (CLAUDE.md "Master threads", docs/master-threads.md for the why); a
project may have any number of masters, each with its own batch, and the
tab's or the rail row's menu makes one ("Make master thread" / "Remove
as master", `session.setMaster`; disabled on an unsent draft with "Send a
message first" as its tooltip, since the host pins only a thread it knows). The board | sash | chat recipe (SplitShell):
the batch on the left, the master's own chat on the right, folding from
the toggle at the end of the view header; the Board toggle beside it folds the board instead. The board comes with the batch (`boardShown`): it shows while the batch has a row, a step runs or the master has raised something for him. Until then the master is its transcript alone, full width, with no header, sash or fold, as any thread; its thread menu's New batch thread… and Add existing thread… start the first child. A board that arrives live comes with the chat open (a fold left closed by an earlier batch is reset) and fades in over `--dur-base`, opacity only, with no width tween; one there at mount follows the remembered fold. When the batch empties (Archive all, `then: archive-children`) the board stays if the master has ever run a batch (the host's `past`: its timeline holds a fact; for a host that does not say, a status and either `batchHasPast` or a look of his), as its head ("No status yet" with none) and its Updates alone, so the account he reads outlives the last thread; with neither it leaves in the same frame the chat takes the width, unless a step still runs, in which case it leaves when the step ends. A child of the
batch is never a tab: it lives on the board, and a click puts its full view
in the whole pane, with Back. Back returns to the board as it was left: the
split the person set (MasterView holds SplitShell's split while the child
shows), the board's scroll, and the focus on the row that opened the child,
brought into view even when it moved group meanwhile.

The board is one list under one head: Needs you, then Updates (the
master's account, with what he has not seen above one rule), then Working,
Waiting and Finished. It is one column at every width (Landon, 2026-12-08:
"the view shouldn't ever become side by side with the timeline and the
working, always above each other and make the separation look better"):
a very wide pane gives the column a measure, 1120px, centred
(`BOARD_MEASURE_CLASS`; the head's words keep the same edges), never a
second column. The sections are parted by air alone: 36px over each
section's heading (`GroupHeading`, 56px tall after the first), more than
any gap between its rows, with no rule and no box; a heading kept at the
list's top shows its word's 32px. There is no switch. (Until
2026-12-07 the board had two readings, Threads and Timeline, behind a
switch in the head; the diagram below still shows that head.)

```
┌ iOS batch 2                                                  ⋯   +   ◧   ✉ ┐
│ Design tokens landed and the gate runs on the merged       Threads  Timeline │
│ tree. I need your pick of the watch face looks.            Updated 2 min ago │
├──────────────────────────────────────────────────────────────────────────────┤
│ Needs you                                                                    │
│  ⊙  Enter the code Apple sent to your phone                               3m │
│     Push notifications, on the Mac                                           │
│  ⌕  Pricing survey                                ◉ GPT-6.1 Sol High      9m │
│  ⊙  Should the survey cover the paid tiers?                                  │
│  ☷  Icon set                                      ✺ Opus 5.5 High      1h 2m │
│  ■  Stopped                                                           Resume │
│  ◷  Fable is out until 10:00 PM                                          14m │
│  ⊙  2 threads stopped                                         Resume as Opus │
│  ▭  Screenshot pass  ›                                                    8m │
│  ⓘ  Failed  2 screens differ from the baseline                     Run again │
│ Working                                                                      │
│  ▭  Gate                                                              1m 12s │
│  ⠿  12 of 31, vitest                                                         │
│     ┌──────────────────────────────────────────────────────────────────┐     │
│     │ ✓ typecheck 12s                                                  │     │
│     │ vitest  src/main/server/batch.test.ts (14 tests) 120ms           │     │
│     └──────────────────────────────────────────────────────────────────┘     │
│  ☷  Home screen                                   ✺ Fable 5.2 High       41m │
│  ⠿  ██████████░░░░░░░░░░  3/7  ›  Write the project header rows              │
│  ★  Release train                                 ✺ Opus 5.5 High      2h 5m │
│  ◌  Two of four landed; the gate waits on Watch app                          │
│ Waiting                                                                      │
│  ☷  Inbox swipe       Fable 5.2 limit             ✺ Fable 5.2 High       14m │
│  ☷  Rail polish       Fable 5.2 limit             ✺ Fable 5.2 High       12m │
│  ☷  Search plan       Waiting to merge, 2 ahead   ✺ Opus 5.5 High         6m │
│  ☷  Watch app         Waiting for Home screen     ◉ GPT-6.2 Sol          41m │
│  ☷  Widgets           Waiting for a free slot     ✺ Opus 5.5 High      1h 4m │
│  ☷  Onboarding        Waiting for a free slot     ✺ Opus 5.5 High      1h 4m │
│  ☷  Haptics           Waiting for a free slot     ✺ Opus 5.5 High      1h 4m │
│  ›  57 more in the queue                                                     │
│ Finished                                                                     │
│  ☷  Settings sheet                                ✺ Opus 5.5 High    9:31 PM │
│  ⌕  Pricing tiers     Three tiers; the middle…    ◉ GPT-6.1 Sol High 9:12 PM │
│  ›  64 earlier                                                               │
└──────────────────────────────────────────────────────────────────────────────┘
```

- **Insets**: every left text edge of the board (the head's sentence, the
  group headings, a row's glyph column, a fold's chevron, the timeline's
  times) sits 12px from the pane, and every right edge (the last title-bar
  control, the switch, the clock's column, a row's hover actions and its
  one-press fix) ends 12px in; the head is `px-3 py-2` over a hairline,
  the scroller `px-1 pb-2` and a row `px-2`, so a hover fill keeps a 4px
  gutter. One type scale: 12, 13 and 14px.
- **Header**: SplitShell's 36px view header (`title`, `actions`): the
  batch name (the master's title) in 14px semibold, then four equal 28px
  controls 2px apart, the last on the 12px right edge: ⋯ ("Batch
  actions"), + ("Add thread"), the Board toggle and the conversation
  toggle. No count anywhere on the board: the rows say them. ⋯ is drawn
  only for a key that may `session.batch` on the master's host, + only
  for one that may `session.create` or `batch.adopt` (and then only the
  rows it may use); both are held in place while that host is away, the
  link's words their tooltip. The master's summary (`rules.summary`) is
  not on the board: the rules dialog shows it and the master says it in
  its chat. The ⋯ menu is the batch's fleet switches
  (`master/boardActions.ts` `boardMenuItems`), counting the rows of every
  host: Pause all… (the running-turn rule, confirmed with the live count,
  "Pause 3", and the rail's own line, `PAUSE_ALL_BODY`: "Each turn holds
  where it is, until Resume all.") and Resume all go to each row's own
  host through its `session.batch`; Archive done… and Archive all…
  (`master/ArchiveBatchDialog.tsx`: "Archive 3 done threads?" / "Archive
  all 7 threads?" with the live count and no clean-up checkbox — A BATCH
  ARCHIVE NEVER DELETES ANYTHING (I R15): a thread's worktrees, simulators
  and dev instances are removed only from its Resources, by name; done is
  the host's rule, `BatchState.done` from
  batch.ts, so a child idle on a turn it never completed is not counted)
  run `batch.archive` on the master's host (a running thread is stopped
  first, the master stays; the far threads are archived on their hosts by
  it, Archive done's only while still at rest there); a thread at work
  again when its turn came stays ("Still in the batch" toast), one whose
  host is out of reach leaves the batch and is archived once it answers
  ("Out of the batch" toast); the rows leave from the push. A row with nothing to act on is disabled. Under a
  separator, for a key that may `batch.setRules`, When done… opens the
  rules dialog; it shows only once the batch's own rules are read, so the
  dialog never opens on the defaults and Save never writes them over the
  host's. + is a menu: New batch thread… (the add sheet; the thread
  menu's name for it), Add existing thread… and, under a separator for a
  key that may `session.send`, Plan each… and Build each… ("The orders"
  below). Add existing thread… is the adopt sheet
  (`master/AdoptThreadDialog.tsx`: the project's unarchived root threads
  in no batch and no master themselves, on this host and on the project's
  paired copies elsewhere (`pairedProjectIds`, lib/projectPairs.ts), one
  checkbox row each (the tinted type glyph, the title, the type word)
  with the host's name at the right when they span hosts, in a list that
  scrolls past 320px; Add is one `batch.adopt` on the master's host, a
  thread of another host named `<envId>:<id>`, the host's refusals read
  back by title in the sheet).
- **The head** (`StatusHead` in `master/boardParts.tsx`, drawn by
  MasterView's `LiveHead`) sits under the header: the master's newest
  update in its own words (`MasterStatus { line, at, movedAt, stale }`
  from `batch.board`'s `status` and the `board-status` push), the quiet
  20px line under it, and the batch's two figures; how the three stand at
  each width (`HeadGrid`, the figures `HeadCells` from
  `BatchBoard.eta.finish` and the `board-eta` push) is the one recipe in
  "Grounded text on the rest of the board" below. The line under the
  sentence: with no finish on a host that says why, what holds it in one
  muted phrase, "No finish yet: iPad layout has no estimate" (`HeadFinish`
  in `master/boardTimes.tsx`; the line stands for it alone on a master
  with no status), else nothing of the finish; then the update's age
  ("Updated 2 min ago", 12px muted, `ageWords`, "Updated" at every width;
  not drawn after the no-finish phrase, `finishLong`: two muted facts
  parted by space alone read as one, and the update's age is in Updates),
  then Ask when the status is stale, then Show unseen at the line's end.
  Where the track has no room for the two presses beside the age (a stale
  status with the figures beside it, between 28rem and 40rem) they wrap
  under it in the track, which takes their height. A finish whose moment
  has passed with no new one is not drawn. The
  sentence leads the board (Landon: the status line did "not look very
  good or commanding"): it is the board's largest text, the title's 16px
  on 24px at -0.01em (`StatusWords` `lead`), one step over the 13px rows
  and the 14px header title over it, in medium weight, with 12px over it,
  6px to the quiet line under it and 10px under that. It is whole at
  every width: two lines, three in a board under 32rem and four under
  22rem (container queries), a long word broken where it must be, so a
  status of the cap's hundred characters is never cut. A cut
  sentence can say the opposite of the whole one ("you need to do…"), and
  a phone has no hover, which is why the cap came down from 140; an older,
  longer one is whole in its tooltip (`CutTip`). While he has not seen it
  (`at` past the mark the board draws from, feedSeen.ts) it reads in
  the title's semibold; once seen, in medium: size and medium weight make
  it the first thing read on every return, and the one step between the
  two says what is new (picked by the council from three takes; the built
  head scored 9 and 8). A stale status (`statusStale` in
  src/shared/contract-batch.ts: the batch moved after it, and it is over
  10 minutes old; the client ticks it from `at` and `movedAt`) keeps its
  words and its age's muted tone (a status is posted when something
  happens, so an old one is no call on him, and amber is kept for what
  needs him); Ask shows beside the age, which sends the master
  `ASK_STATUS` as his message (`queue.add`, steer; absent for a key that
  may not `session.send`, held while the
  host is away). Before the first answer the whole head is Skullet bones
  (`Region`): the same grid (`HeadGrid`) drawn from a sample sentence, its
  age and a batch at work's two figures, so nothing under the head moves
  when the answer lands, and a batch with no finish gives the figures'
  room up in the same frame (`snap`). When no read of the batch answered
  the head is one red 12px line, "Couldn't load the batch", with Retry,
  which spins until its read settles. A later read that fails keeps what
  was read and says "Couldn't refresh the batch" in one red line with
  Retry under the head (`BatchHolder`, `stale`); a host out of reach says
  so in the link's words and draws no such line. With no status it says
  "No status yet", muted.
- **Groups**, each a 12px medium muted heading in the status vocabulary's
  words and no count, 32px with its words on the last 16px and 4px under
  them (the first 28px), in this order (`BOARD_GROUPS`, `boardGroupOf` in
  `master/boardModel.ts`): Needs you, Working, Waiting, Finished. A group
  with nothing in it is not drawn. The heading of the group at the list's
  top stays there while its rows pass under it: the virtualizer's range
  always holds it (`stickyHeader`) and it is drawn `sticky` on the
  `background` fill. A thread sits by what it needs from him. Needs you: a question
  or an approval (`waiting`), its own or a live subagent's (the row's line
  stays plain and the agent's line says the ask in amber); then, unless it only waits on a limit, a
  failed or stopped thread, and the child the batch names in `blocked`
  (unless its `why` is 'unreachable', a wait). Waiting: a thread stopped
  on a usage limit, a thread with a digest `wait` (gate-queue, sibling,
  slot, limit, host-link), and a queued one; a child whose host the batch
  cannot reach waits on the link (`waitOf`, from `BatchChild.linkDown`),
  and before a digest is in the meta alone says it: a limit failure on a
  thread not working, queued for `after` (sibling) or for a slot. Working:
  what `groupOf` (lib/threadGroups.ts) counts as running (starting,
  running, watching, paused, and an idle child whose subagents still
  work). Finished: the rest, landed or not; the heading claims no merge,
  each row says its own (below). Needs you lists what the master raised first,
  then the threads, each limit that asks him, each failed step; Working
  the running steps first, then the threads; Waiting a limit its host
  clears by itself, then its rows; within the threads,
  oldest first. The Working heading has one press of its own, at its
  line's end on the board's right edge, shown while the pointer is on the
  heading or the keyboard on the press: End review and land ("The
  orders").
  Nothing animates a reorder. The rows are the batch's children on every
  host the renderer knows (`masterChildrenOf` over the whole session
  store, which holds each connected or mirrored host's rows): a child the
  master started on the box sits beside one at home. When `batch.get`
  lists `children` with their hosts (the server's cross-host batch), the
  list is the authority on a row's host and status and the session rows
  keep the bodies (`mergeBatchChildren`; a child the store has no row for
  becomes a plain row with the list's title and type).
- **A row** (`master/MasterRow.tsx`: `MasterRowView` draws from props
  alone, `MasterRow` wires it to the store; its words are `boardLine` and
  its clock `rowClock` in `master/rowBody.ts`; each sits in its own
  `RowBoundary`, so a row that throws is a still 48px row holding one red
  12px line naming the thread ("Couldn't load Inbox swipe", "this thread"
  when no title is held) and a secondary Retry at its end, and its
  siblings paint) is an `Item` (a `div role="button"`, `rounded-md`, hover
  `foreground/5`, no border) on a 16px glyph column, in one of two shapes
  by its group. A line cut with an ellipsis is whole on hover only while
  it is cut (which lines wrap: "The rows, on columns" below; `CutTip`,
  `components/cutTip.tsx`: one ResizeObserver for every line on the board,
  each line read after the layout that sized it, nothing measured as a row
  mounts). Nothing is separated by a dot or a run of spaces.
  **A live row** (Needs you, Working) is two lines, 48px (`py-1.5`, a
  20px line and a 16px line, rows flush); a row with a task bar is the one
  row with three, 64px, its status on a line of its own under the bar
  ("The task bar" below). Line one: the type's glyph
  (`TypeGlyph`, its type's tint; its word in a tooltip and as its
  accessible name, never printed beside the title), the 13px medium title,
  the host's glyph, then two columns that read down the board: the
  model's (`w-32`, hidden under 26rem of pane: the provider's mark, the
  model's name and its effort, 12px muted, "Fable 5.1 High"; the whole
  model, effort and context in its tooltip, `modelMarkTip`) and the
  clock's (`w-16`, 12px muted `tabular-nums`, right-aligned); the title
  gives its width up first, down to 64px. The clock is the row's time in
  its state from the digest's `since` (a working row's `busySince` before
  the host says), "41m", "2h 5m", whole minutes on the half-minute clock.
  Line two: `StatusMark`'s glyph hangs in the glyph column under the
  type's (`threadStateOf`, an idle row being done; drawn for every state
  but done and idle), so the line starts exactly under the title;
  working's spinner is the row's one moving mark. The line by group
  (`boardLine`): Needs you, a question or an approval in amber with no
  word (the open question, else "Approve" and what it was doing),
  "Failed" then the failure in red, "Stopped" or "Paused" with what it
  was about, and a settled thread that blocks the batch's end in amber
  with why ("Ended its turn without completing", `blockedReason` in
  src/shared/batchWords.ts, given its capital), and a prototype showing
  looks in the same amber ("Showing you 4 looks"), the newest round's
  small pictures 6px under the line ("Prototype — the looks"); Working,
  the thread's own
  status line first (the digest's `state`, the first line under its
  notes' State, which a review's round and score ride), else what it
  runs, the host's one line (`busyWith.line`: "Running the sign-in tests
  on a phone", "Waiting on 3 of 7 threads"; from an older host its
  `statusDetail` behind "Waiting on", `olderWatchLine`), else an
  implementation's task in hand (its `in_progress` todo, which the bar
  shows too), else its activity. A thread busy without talking says its own status too, where
  it has posted one: the status is its account and what it runs is
  detail, one press away in the thread. No row says "Watching"; "Paused"
  stands before a paused thread's line.
  **Motion.** Landon: "I want the updates area and ETA and timeline and
  working and everything to animate smoothly when they change, something
  that catches my attention… everything needs to be smooth and live."
  One module holds it, master/boardMotion.ts. A change moves only when it
  is live (`liveChange`): it arrived by itself, on a board that has stood
  1.2 s, in a window he can see and has been looking at for 1.5 s, with
  no press, key or scroll of his in the last 400 ms and no request of his
  out with the host (`ownRequest`: Mark seen, whose answer may come
  later than that) (`BOARD_LIVE` in lib/ease.ts). So nothing moves at a board's first paint (he opens it
  many times a day: no stagger-in), for anything he does himself (a
  press, a key, the sort, Mark seen, a fold: answered in the same frame),
  or for what arrived while the window was hidden (the "You last looked"
  rule says that; it is not replayed). What moves, by how often it
  happens: (1) a new update of the master's, a few an hour, arrives in
  the head, the one change allowed to be noticed across the room: the
  new sentence comes in on the app's one entrance (a fade up 4px over
  `--dur-base` on `--ease-out`) and the head wears the arrival mark, a
  wash of a row's own hover fill over its band that holds 1.6 s and
  fades over 0.6 s by itself (`arrive`, `WRITTEN`'s times: the one thing
  longer than 300 ms, because its job is to be found a second later by
  an eye that was elsewhere; no glow, no colour bar, no badge). The
  status as it is first read from the host is where the head starts,
  however late that answer came. (2) The update the head held joins
  Updates on the same entrance, and the rows under it move down as one
  motion; it wears no mark, for he saw it arrive in the head. It is
  placed at once where those rows stood, so its entrance runs on their
  clock: unseen until the travel has opened its place, then it rises in,
  never over the rows or the rule under them (`riseIn`'s wait; with
  nothing travelling, reduced motion among them, it comes in at once). A
  thread's line joining Updates comes in the same way. (3) A finish, a row's, a
  running step's or a planned start's "Done by" time, tens of times a
  day: the new time fades in over `--dur-fast` in place and nothing
  travels (`useLiveFade`, keyed by the words he reads, so a time that
  moved within its minute is no change; the fade is on the words alone,
  so a clock hidden under the hover actions stays hidden). (4) A row
  that changes group or place (Working to Waiting to Finished, or a sort's
  re-order when a time moved): the list places each row by a transform
  and keys it by item, so while the order has just changed that
  transform has a transition (`useListMotion`: `--dur-slow` on
  `--ease-in-out`) and the row travels to its place while its neighbours
  close the gap; a row whose new place is outside the rows drawn leaves
  at once and the rest close up; a second change retargets the first,
  so a burst is one motion. Sizes are measured as before; the transition
  is off except for that one length of time, and his scroll ends it at
  once, so a scroll never glides and a heading that sticks or lets go
  never flies. On a board of two columns a row that crosses from one
  column to the other leaves its place and comes in at the new one on
  the entrance: each column clips its own rows, so nothing can travel
  between them. (5) A task bar's fill slides to its new length
  (Progress's own transform on `--dur-slow`). (6) A row's own status
  that changes: its words and their age fade in over `--dur-fast` (not
  the count or the fact beside them), and the ink for "new since you
  looked" does the rest. More than three new items in one commit is a
  page read, not an arrival: it comes in still and nothing under it
  glides. Reduced
  motion keeps the fades and the mark and drops every movement. Every
  animation is finite, of transform and opacity alone; the mark's layer
  is removed when its fade ends, and a mark that is replaced, or whose
  host has left the page, has its fade cut: nothing runs when nothing
  changed.
  To see it move, `bun scripts/record-board-motion.ts` records each case
  as frames: the app's own MasterView on boardFixture.ts's night board
  over a stand-in host whose pushes make each change
  (master/boardMotion.preview.tsx), in headless Chrome with animations
  on, dark and light, with and without reduced motion, at 864px; per
  case a folder of PNGs, the samples read at every frame, a contact
  sheet, and a README that holds them to this ruling
  (scripts/lib/boardMotionReport.ts). `--sheets` remakes the sheets and
  README from the samples on disk.
  **Grounded text on the rest of the board** (2026-12-08). Landon: "Now
  with that grounded text rule apply that to all the changes we've made
  already like the board view". No fact was removed or added. The head:
  the master's sentence leads, and under it on its left edge when it
  was said ("Updated 20 min ago", "Summarized …"); beside the sentence,
  on the columns the rows keep, the batch's two figures (`HeadCells`,
  boardTimes.tsx): "Done" over the percent on the Done column's left
  edge, and "Done about" over the finish on the Done by column's right
  edge, with how late it is under the finish on that edge ("45 min
  late", the rows' words) and, while something on the board waits on
  him (`needsHim`), "needs you first" in amber under that, so the eye runs down from the batch's
  percent and finish to each row's. The pair keeps the two columns'
  widths (columns.ts `DONE_WIDTH_CLASS`, `CLOCK_WIDTH_CLASS`) and their
  gap, so it is on them wherever its right edge is the board's: beside
  the sentence from 40rem, spanning the sentence's row and the age's,
  so the age stays 6px under its sentence however many lines the
  finish holds; under 40rem the sentence has the width and
  the pair ends the age's line under it; under 28rem, where the rows
  have no Done column, it is the last line, the percent on the left
  edge and the finish still on the rows' right one. The age says
  "Updated" at every width. A batch with no finish says what holds it
  under the sentence, as before (`HeadFinish`). Updates: a thread's
  line and his own message name who said them in a column of their own
  between the time and the words (132px: the thread's title, "You"),
  so the name in medium never trails into the muted sentence; under
  32rem the name stands over its words. A thing that happened keeps
  that column: its glyph stands where a name would and its words where
  a thread's do, and a fact with neither leaves the column empty, so
  the list has two edges for words, the master's own and everyone
  else's. A thread's words and his are whole on two lines at every
  width. A summary's mark stands under its time, in the time column,
  and its sentence keeps the updates' edge and one weight. The "Seen
  updates" fold's chevron stands on the glyphs' edge, as the queue's
  does. Every row's glyph stands on the pane's 8px with the headings'
  words and the Updates' times (the rows have no border of their own);
  a wait or a past time at a row's end rides the title's 20px line; a
  need with no thread stands its amber mark in the state glyph's slot,
  under the mark of a thread that asks. Read by the rule and left as
  they were: the Expected times list (two columns, one size), the row
  menus, the open task list, the "You last looked" rule with its two
  presses (one size, a pair on the right edge), the Updates' times on
  the board's left edge (the edge every glyph and heading shares, so
  not right-aligned), and the head's "45 min late" in the rows' words.
  Not swept: the folded board's strip above the composer, one line by
  design. One council round (Opus 8, Sol 7 for the rule; both 8 as a
  board read after hours away): taken, the narrow head's finish on the
  right edge and its age under the sentence, the events' column, the
  two-line words, the fold's chevron, the need's mark, the head's
  widths from columns.ts.
  **The rows, on columns** (2026-12-08; this replaces the row's three
  lines described above and the bar's own line below). Landon:
  "everything looks way too clumped together … present ALL of the same
  information but in a much better way that is much easier to see and
  understand (emphasis on ETA and percentage and the x late)", then the
  rule every part of a row is held to (docs/DESIGN.md "Grounded text"),
  "I still want to be able to see tasks and expand tasks", and "Also
  needs to be a spot for when that status line was said". The columns
  are one set on every row and under every heading (master/columns.ts):
  the lead column, 72px, the width and edge of the Updates list's time
  column, so every title on the board starts where its sentences do;
  the thread; Model, 124px; Done, 112px; Done by, 96px, on the board's
  right edge; 12px between them. A Working row (`MasterRowView`): in
  the lead column the type's glyph and the state's glyph on line one,
  and under them, on the status's own line, when the status was said
  (`[data-line-age]`: the same words and rule as before, in the same
  column the Updates keep their times in, so "when it was said" reads
  down the whole board); in the thread column the title in medium, the
  host's glyph, and under the title on its edge the status, whole (two
  lines; four under 38rem), then what it runs (the subagent lines); in
  Model the provider's mark and the model's name and effort, with the
  row's hover actions over them, so no figure is ever covered; in Done
  the percent in semibold, under it the bar, whose fill is the percent,
  and under the bar the tally in words ("15 of 16 tasks") with the
  chevron: that line is the press that opens the task list in place
  (`[data-task-press]`). The percent is the host's number and never the
  tasks' share (`rowPercent`: `percentOf` over `eta.progress`,
  src/shared/etaPercent.ts, the estimator's worked clock; docs/agents/
  etas.md "The percent"): it counts on between pushes on the board's
  half-minute clock, never reads 100 on a row that works, and stands
  still while the thread does. The tally is the tasks ticked, so the
  two may differ ("41%" over "2 of 6 tasks"). Where the host sends no
  progress (a thread with no time, an older host, a host out of reach)
  the cell says the tally and its press alone: no figure, and no bar,
  since a bar filled by the tasks would claim a percent nobody
  measured. The head says the batch's percent the same way
  (`BatchEta.progress`, `[data-head-percent]`), as a fact of its own
  before "Done about …", only with a finish;
  in Done by the finish in semibold, right-aligned (a day is part of
  the time: "Tue 5:50 AM"), under it how late it is in the foreground
  at medium weight ("28 min late", `[data-line-late]`: found in one
  place on every row, never amber), and under that the amber quiet fact
  ("no output for 11m"); a row both late and quiet says both
  (`rowFacts`). The command's own count is part of its sentence
  ("Running the sign-in tests on a phone, 14 of 40"). Two sizes only,
  13px and 12px; the strong figures are the row's 13px in semibold
  (`FIGURE_CLASS`). A Working row is one object: 12px above and under
  it and a hairline over it. The open task list lies on the same
  columns under the row's lines: each task's mark in the lead column,
  its words on the thread's edge, when it is expected done on the Done
  by edge (`TASK_FOLD_CLASS`). The Working heading says each column in
  a quiet word on its edge ("Model", "Done", and "Done by", which is
  still the sort's press). A Waiting or Finished row keeps the same lead,
  Model and Done by edges: its title, under it why it waits, its finish
  on the right edge with its lateness under it. Narrow: under 38rem
  the model keeps its mark and gives up its name; under 28rem the lead
  column is the glyph's 16px, the age goes under the sentence on its
  edge, and Done goes under the status.
  **A status and when.** Landon: "separate the latest status from the
  rest of the stuff on the board and make it easier what time it came
  in, it kind of just clumps together." Where a Working row's line is
  the thread's own status (`ownStatusLine`: by where its words came
  from, never by their text), when it was posted stands first, in a
  quiet 72px column of its own (`WHEN_COLUMN_CLASS`, `[data-line-age]`,
  12px muted tabular, never wrapped or cut), then the sentence alone on
  its line with nothing after it: the Updates list's own pattern, time
  then words, so "a status and when" reads one way down the board. The
  time is `statusWhen`: how long ago under an hour in the head's words
  for an age ("just now", "4 min ago"), then its clock time today ("3:40
  AM"), "Yesterday", the short weekday inside a week ("Sat") and the day
  alone before that ("Dec 1"), since a row has no day's heading over it.
  It is muted though the sentence reads in the foreground while he has
  not seen it, and ticks on the board's half-minute clock with no row
  laid out again. On a bar row it opens the line under the bar; on a row
  with no bar, line two after the status glyph. In a pane under 32rem
  the column stays and the sentence wraps whole beside it, a long word
  broken where it must be (four lines at most, an older, longer status
  whole on hover). A line that is not the thread's own status (what it
  runs, a task in hand, a question) has no time and starts on the
  title's edge: it reads as another kind of thing.
  **Working by finish.** Landon: "I want an option to sort the working
  threads by estimate done time each way." The heading's "Done by", the
  word over the clock column, is the press that orders the rows under it
  by those times (`SortPress` in master/boardParts.tsx), as a table's
  column head does, so no toolbar is added to the board: a press gives
  soonest first, the next latest first, the next the board's own order
  again (`nextSort`). At rest in the board's order it reads as the plain
  word did; while a sort is on a 12px arrow stands before the word (up:
  soonest first; down: latest), so the word keeps the column's edge. It
  is a real button named for the order that is on ("Done by: soonest
  first") and its tooltip says what a press gives. It stands only where
  "Done by" does: over Working, while a row under it has a finish. The
  order is `workingOrder` (master/boardModel.ts): a row with a finish in
  view goes by it; two with the same finish keep the board's order; a
  row with none (no time from its host, a host out of reach, a time
  whose moment passed) comes after every one that has, in the board's
  order; a thread that may be stuck keeps the place its time gives it;
  the running steps stay at the group's top. The choice is his for that
  board on this device, kept across a relaunch (`BoardView.sort`,
  localStorage `docket.boardSort`; a preference of the view, not on the
  wire). His own press re-orders at once. When a time moves while a sort
  is on, the new order is taken a moment later (`useHeldOrder`,
  master/heldOrder.ts: 400 ms after the last change, 2 s after the first
  at most, so a burst is one re-order) and never while a pointer or a
  key is down, so no row leaves from under a press. A selection holds
  across a re-order: it is kept by thread. Waiting has no such press: it
  already lists what waits and what is coming in the order it will run,
  which is the order its times follow, and a sort there would hide the
  one fact that explains them.
  **Working by percent done, and the bar's colour** (2026-12-08). Landon:
  "1) I want the percent done progress bar to be colored red orange
  yellow green based on amount done 2) I want an option to sort threads
  by percent done as well". The sort is the same control and the same
  choice (`WorkingSort`, now also `most` and `least`): the heading's
  "Done", the word over the Done column, is a press as "Done by" is. A
  press gives most done first, the next least done first, the next the
  board's own order; its arrow stands after the word, so the word keeps
  the column's left edge (down: most done; up: least, the small end
  first as with soonest). One sort at a time: a press on the other word
  starts that word's sort, and the word whose sort is off shows no
  arrow and says so to a reader ("Done by: sorted by percent done
  instead"). A row goes by the percent it shows (`rowPercent`); two with
  the same keep the board's order; a row with none (no task list, so no
  percent from its host; a host out of reach; a time whose moment
  passed) comes last both ways. It is kept, held still under a press
  and re-ordered after a burst exactly as the sort by finish is. A
  percent counts on between pushes, so the order reads the half-minute
  clock the rows' figures read (MasterView's `sortClock`): a row that
  passes another with no push moves at the tick, once settled. Under
  28rem the rows have no Done column, and "Done" goes with it, press or
  word: over the model marks it would name what is not under it. The two
  words give way there to one press on the Done by edge
  (`NarrowSortPress`, `nextNarrowSort`) that goes through every order in
  turn, the board's, soonest first, latest first, most done first,
  least done first, and says the order in force: "Done by" with its
  arrow while the rows go by their finish, "Most done" or "Least done"
  while they go by percent, "Done by" alone in the board's order; its
  name says the order that is on and its tooltip the next.
  The bar's fill wears the band its percent is
  in (docs/DESIGN.md, the done bands): red under 25, orange 25 to 49,
  yellow 50 to 74, green from 75, the fill alone. A band's change eases
  with the fill's slide (240 ms, asked for by the board's bar alone:
  the shared bar's default is the slide); nothing else moves. The head draws no
  bar, so it has no colour.
  **The row's fact** is whether the thread is alive, in the thread's own
  words for it (`lineFact` through `rowFact`, `[data-line-fact]`), and it
  stands apart from the status. When what the thread runs has printed
  nothing for longer than is normal it is amber, the row's one amber
  thing, "no output for 11m" (`[data-quiet]`), whichever line the row
  shows: the thread may be stuck. Else, where the row's clock is its
  finish and that has slipped, how late ("25 min late", muted). Either
  stands at the end of the row's second line, under the row's clock: the
  bar's line on a bar row (`barEnd`), the line's own end on a row with no
  bar, so the eye finds an amber one down one edge of the board and a
  slip under the time it is about. On a row with no bar in a pane under
  32rem, beside a status and its time, it takes a line of its own at the
  same edge. The quieter facts, the count its tool printed ("14 of 40")
  or "last output 4m ago", belong to the line of what the thread runs and
  are said only when that is the row's line, as one comma sentence with
  it ("Running the sign-in tests on a phone, 14 of 40": two facts of a
  kind, `RowFact.run`); a thread that posted a status has said where it
  stands. A Waiting row's cause and its fact are one comma sentence too
  ("Waiting to merge, 1 ahead, 55 min late"). The row has one press, its
  thread; the output opens from the thread's own line.
  A detail is written as the host says it (a sentence with its capital, a
  name or a count as it is) and ends without a full stop. The row's
  accessible name carries the colon form ("Working: Write the view",
  `plainStatus`). Under Needs you a stopped or paused thread shows its
  one-press fix at rest at line two's end (`[data-fix]`, a secondary 20px
  button: Resume, Continue), in place of the hover verb; a question has
  none, only his answer clears it. Any other live row with tasks ends line
  two in the tally (`3/7`, 12px, `tabular-nums`).
  **The task bar.** A Working row that works plainly (its line has no
  word) and is an implementation or orchestration thread with a task list
  (`taskProgress`, `BAR_TYPES` in master/rowBody.ts; the digest's `todos`)
  seats its bar on line two, after the status glyph: the 4px `Progress`
  bar, then 8px on the tally (`3/7`, 12px muted, said here and nowhere
  else on the row) and a 12px chevron, one button ("Tasks: 3 of 7 done",
  `aria-expanded`), and nothing else on that line. The row's own line
  goes on a third line under the bar (his word: beside the bar it read
  squeezed): 16px, 12px muted, starting on the bar's left edge with no
  mark before it, the row's full text width, one line cut with an
  ellipsis and whole on hover (`[data-row-status]` in `TaskBar`). That
  line keeps its 16px with nothing to say, so every bar row is 64px at
  rest and the list does not move as a status comes or goes
  (`BAR_ROW_PX` in MasterView.tsx is the virtualizer's estimate). The
  bar's press stops at its own line's foot, so a press on the status line
  opens the thread. This is
  the one place a row at rest takes a third line. Every bar on the board is one width, 35% of the board
  pane, never under 160px (`TASK_BAR_CLASS`). The pane is the board's row
  list (MasterView's `data-board-pane`, the width of the scroller's
  content box), a size container, so the bar's `w-[max(160px,35cqw)]`
  reads the same pane on every row and follows a resize with no script.
  There is no cap: in a column too narrow for the bar, its tally and its
  chevron, the bar shrinks and they never do. The fill is foreground while
  the row's state is working and muted in every other; it moves only when
  a task ticks, on Progress's own `--dur-slow` `--ease-out` slide. The
  list is folded until he opens it: the button folds `TaskRows` open under
  both lines at its compact size (20px rows, 12px labels and marks, each one
  line cut at the column's edge with the whole text on hover; done ticks
  and strikes, the running task is foreground with the cursor, pending
  muted; no card, header, times or steps), on the standard Fold row
  (DESIGN.md); its click and keys stay off the row. While the list is open
  its running row names the task in hand, so the status line drops a
  detail equal to it (never the thread's own status, though the two may
  share their words), and with nothing left to say the line gives way
  while the list is open (the list sits right under the bar). The bar's
  line ends in the row's fact where it has an amber one or a slip, and
  the line under the bar opens with the status's time ("A status and
  when"); the glyph's label names the row's status for a reader, and the
  line's words are hidden from one, so the row's name says them once. A watching row whose subagents show as lines drops its
  detail too: the lines say what it watches. The open list keeps the
  title column's width and shows every task, so nothing scrolls inside
  it; the board's rows follow its height through the virtualizer's
  ResizeObserver (its estimate reads the row's own rule, `barShape` in
  master/rowBody.ts: a bar row at 64px, less the status line's 16px where
  the open list has taken its place, and an open list at 20px a task). His
  choice is remembered for the window's life by `<master>:<row key>`
  (master/taskFold.ts; a plan's row key is the plan's id, so it survives
  the build starting), through the virtualizer unmounting the row, the
  child pane and back, a new pass and a change of group; never across a
  reload. Planning, chat, research and project-plan rows have no bar, and
  a dense row has neither bar nor tally.
  **A dense row** (Waiting, Finished) is one 32px line read down as
  columns: the title (in a column of 32% of the pane, 132px at least,
  `TITLE_COLUMN_CLASS`, while a line follows it), its line (12px muted),
  the model's column and the clock's. Waiting says the cause alone
  (`causeWords`, `waitWords`: "Waiting to merge, 2 ahead", "Waiting for
  Home screen", "Waiting for a free slot", "Waiting on the link to the
  box"; a limit as "<Model> limit", since the limit's own row says until
  when). A Finished row that landed says nothing, the clock saying when ("9:31 PM"
  today, "Dec 4" before, `landedWhen`), or a thread that never lands its
  summary (the notes' State line, else its last words), or "Not landed"
  for a build thread that settled with no summary and no landing
  (`NOT_LANDED`), since its time alone would read as one; a Work build,
  which owes no branch, says "Finished" (`FINISHED`); a master says its
  own status. A Finished row he has seen is muted by its title; one new to
  him is not (`fresh`: landed after his last look, which is the host's
  mark, the one the Updates and a row's new line read:
  `max(FeedSeen.at, FeedSeen.lookedAt)` of the mark his visit drew, so the
  desktop and the phone call the same landings new; a look that moves only
  `lookedAt` is pushed too, `board-seen`, so a board left open on another
  screen starts its next visit from it; a host that keeps no
  mark shows none as new).
  **A sub-master** (a child with `isMaster`) leads with a star glyph
  ("Master" in its tooltip); its line is its own status wherever it is not
  asking him something, and a press opens its own board in the board's
  place.
  A selected row (`data-selected`) is filled `muted` ("Selection").
  A row of a host that is away (`data-host-offline`; a dropped link only
  past the 1.5 s grace, a refused key or a stopped host at once:
  `hostDown`, as every held control) reads muted by its title and keeps
  Message alone: its row is the launch mirror's and lifts when the host is
  back.
  Under a live row's lines, the thread's live subagents, one 20px line
  each on the row's own columns (`COLUMNS_CLASS`): in the thread's column
  `StatusMark`'s glyph with working as a dot
  (`still`: no line under a row ever spins) and the title in 12px regular
  foreground; from the Model column's edge, under the "Model" word, across
  Done and Done by, the state's word in 12px medium in its tone (none for
  working: beside the title in the same ink it read as one run-on title,
  so the dot says it and the line's name keeps "Working"), what its state
  is about in 12px muted (the board row's own words, `rowStatus` from the
  meta) and the host's glyph; no role glyph (the title says the role).
  Under 28rem, where those columns leave an ask no room ("Needs you
  Approv…"), the state's word and what it is about stand under the title
  on the title's edge, whole, wrapping to a second line where they must
  (`AGENT_WHAT_CLASS`). **A subagent at work that its host has a time
  for** (the row's digest, `BoardDigest.agents`; rowBody.ts `agentTime`)
  says it on the same line, each fact in the row's own column, all in
  12px muted with tabular figures: what it does keeps to the Model
  column (cut there, and under 38rem, where that column is the model's
  mark alone, drawn no more and still read by a screen reader); its percent stands on the Done column's left
  edge, under the row's own, with a bar after it in the percent's band
  (`doneBand`: red, orange, yellow, green at 25, 50, 75), where the row
  stacks the two; its finish ends the line on the Done by edge, in the
  words the row's finish is said in (`dueClock`). Under 28rem the finish
  ends the title's line and the percent and its bar stand under the
  title on its edge. A line with no time is as above; one whose time has
  passed with no new one goes back to it; and no subagent's time is
  drawn where the row's own is not (a row under a heading with no "Done
  by", a host out of reach). Its
  whole tree by the parentId chain (archived ones left out, a far child's
  from that host's rows in the store), the person's first (waiting,
  failed, working, then paused or queued, oldest first within each), at
  most three (`AGENT_LINES`), then one quiet line for the live ones past
  them, "2 more", on the titles' edge (22px: the glyph's 14px and its
  8px), amber when one past the cap waits; settled agents are not
  counted, and a thread whose agents all settled shows nothing. A
  line opens the agent in the board's place as a row opens its thread,
  and its click never reaches the row (`master/agentSummary.ts`). The
  board builds one parent index of the store per meta change and one
  entry per row (`AgentSummaries`, `useAgentSummaries`); a row reads its
  own (`useRowAgents`) and re-renders only when its lines changed. A dense
  row has none.
- **Rows that are not threads** (`master/BoardRows.tsx`), each on a
  thread row's grid so its edges are the list's. **A step** of the batch
  is a row only while it runs or once it failed (`stepRowsOf`); a pending,
  passed or skipped step is not on the board (the timeline says a step
  passed), and the land step is a row only once it failed: while it runs
  its rows are the threads.
  Line one is a terminal glyph, the step's name (13px medium; the step
  every batch starts with is stored as "Gate" and said as "Tests",
  `stepWord`) and its
  clock (a running step's time, ticking every second from `startedAt`,
  nothing under 1.5 s: `TIME_SHOWN_FROM_MS` in lib/duration.ts; a failed
  one's time since it ended); line two `StatusMark`'s glyph (`stepState`)
  and what it is about (`stepDetail`: a running step its count and the
  host's label as one detail with a comma; the Tests step counts its
  checks, "3 of 7 checks"). Running,
  it sits first under Working, with Stop at line two's end only where the
  host can stop it, a shell step or the Mac's publish (the word alone with
  `BusyLabel`, as every Stop; `batch.stopStep` with the step's id; a stop
  the host did not make is a toast). Its
  console is behind a press of its row (a chevron follows its name), as a
  failed step's is: at rest the row says the step and how far it is, and
  the commands and file names a console holds are his to open. Open, it
  lies under the row through `Collapsible`, in the text column:
  `CONSOLE` (12px mono on `card`), 40px to 128px tall and never over a
  fifth of the window's height (`max-h-[min(8rem,20vh)]`), newest line at
  the bottom, following until he scrolls up (back at the bottom, it
  follows again; a box that gets shorter keeps following too),
  "Starting…" before the first line; a shell step's command shows once,
  as its console's first line (`$ <run>`, the host writes it). Failed, it
  sits under Needs you: "Failed" and the failure in words in red
  (`failureWords`, without a runtime's "error:" lead, a script that is not
  there said as "The script is missing"; a gate whose own lines name the
  part that failed says that part alone, "Typecheck failed", "Build
  failed", and the tests part, which the row's title "Tests" already
  names, "Failed" alone, `gateFailureWords`: words that end in "failed"
  take no "Failed" before them; the word and its words run on as one sentence that
  wraps on the word's own edge in the thread column, up to four lines
  with the rest on hover, or on focus where the row has no log (cut there, it is a tab stop; a row with a log opens it instead), and the row grows, since a step
  with no log has nowhere else to say why), and Run again at rest, on the
  first line's right edge: his message to the master, "Run
  the batch's Gate step again." (`runAgainWords`, sent as a steer like
  Ask), since the master runs the batch; the step starts through the
  master's own tools and its chat says what it did. No press for a key
  that may not send, held while the master's host is away, and a refused
  message is one toast. When its log says more than its row (`hasConsole`; the
  console drops a last line that only repeats the failure,
  `consoleLines`), a chevron follows its name and a press on the row opens
  the log. **What the master raised** with `needs_you`
  (`BatchState.needs`) is a row at the top of Needs you (`NeedRow`): the
  amber mark in the glyph column, the title (13px medium), how long ago
  in the clock's column, the detail under it in 12px muted (without one
  the row is its title's 32px line alone). A press opens the chat and
  lands in its composer; on hover Dismiss clears it (`batch.clearNeed` on
  the master's host; held while it is away, absent for a key that may
  not). An item past `expiresAt` is hidden at
  once, and the board shows while one is open (`boardShown`). **A usage
  limit** is one row a limit (`limitRowsOf` in `master/boardModel.ts`
  over `limitLinesOf`, src/shared/limitStrip.ts; `LimitRowView`,
  MasterView's `LiveLimitRow`), in the words the rail's limits strip says
  it in: a clock glyph, "Fable is out until 10:00 PM" ("Fable is back"
  once its threads have room), the time since its first thread stopped,
  and "3 threads stopped" in amber, with the strip's presses at rest at
  line two's end (in a pane under 32rem the title takes two lines, as a
  Needs you row's ask does, and the presses a line of their own under the
  fact, so neither the time nor the count is cut): Resume all for the threads whose model has room again,
  and Resume as Opus for the Fable threads that have none while Opus 5.5
  has, the second beside the first when the threads split; a press that
  reaches a part says how many ("Resume 2", "Resume 2 as Opus"). Each is
  one `session.batch` a host (`continueLimit`, `continueAsFallback`,
  lib/limitPress.ts `runLimitPressAt`) to its own threads on the host the
  batch lists them on, and one toast of how it went; a press reaches the
  hosts this window's key may operate, and is held, with that host's
  words, only while none of its own hosts answers. A limit its host
  clears by itself (`quiet`: its line does not need him) asks nothing:
  the same row heads Waiting, above the threads it holds, with the
  queue's muted mark, any press it offers (Resume as Opus) still on it,
  and Needs you is not drawn for it. The threads a limit
  holds sit under Waiting with "<Model> limit" as their cause, so the
  time is said once. A held thread whose host stamped no limit keeps the
  older row by its model ("Fable 5.2 limit", "3 threads wait until
  10:00 PM") with Resume, offered only while the store holds every thread
  where the batch lists it and every one is stopped or paused, which
  `session.resume` moves (an errored one keeps its own Continue). A thread a limit holds also has that limit's
  press for itself in its own menu (Resume, Resume as Opus; "The
  orders"). The long account is docs/agents/provider-traffic.md "The
  limits strip".
- **The folds** (`waitingFold`, `landedFold` in `master/boardModel.ts`,
  drawn as `FoldLine`: a 28px ghost line, the chevron in the glyph column
  and the words 12px muted, "57 more in the queue", "64 earlier"). Waiting
  shows the rows with a cause of their own first (the gate queue, a
  sibling, a limit, a host), then the queue's next three (wait `slot`,
  `QUEUE_SHOWN`), then the line for the rest. Finished is newest first: what
  settled since his last look, then the rest; more than three seen rows
  (`LANDED_SHOWN`) fold behind the line, fewer show. A fold of one row is
  no fold. A press opens a fold in place, its rows after its line.
- **Updates** (`master/accountModel.ts`, `master/AccountRows.tsx`,
  `master/timelineModel.ts`, `master/useTimeline.ts`) is the master's
  account, the section under Needs you: `batch.timeline`'s pages from the
  master's host held as one list and turned into rows (`accountItems`),
  drawn in the board's own list (`BoardItem` kind `account`). Landon:
  "the benefit of master is it should know everything and be able to be
  the gatekeeper to me", so the account is the master's own updates, each
  `time | sentence` on a 72px time column, 13px on 20px, two lines at
  every width (nothing in the master view takes a third line but the head),
  whole on hover and at its post in the chat; the update the head shows is not
  said again. A row's time is how long ago while it is under an hour old,
  in the head's words for an age ("just now", "4 min ago"), and its clock
  time from an hour on ("3:40 AM", its day the heading over it):
  `stampWords`, on every timed row of the section (an update, a thread's
  line, his message). The time alone reads the board's half-minute clock
  (`Stamp`), so it ticks and flips at the hour in place and no row is
  drawn again; the column fits both forms, so no sentence moves sideways.
  **A press goes to that moment.** Landon: "Clicking on a message in the
  timeline should jump the transcript to then." Every entry with a row
  behind it is a press, the whole row: an update takes the master's own
  chat to where it was posted (`AccountPresses.onUpdate`; the entry's
  `seq`, its `status-update` row, lands on the prose around it); his
  message, to that message (`onJump`); a thread's line, to that thread at
  the row of its post or its decision (`onOpen(id, seq)`), and a landing,
  a failure, a limit or a thread's moved time to the thread as it stands.
  A fact of no thread (a step's end, the batch's moved time) is plain
  text and does not look pressable. A jump still pending when he goes
  Back from that thread is dropped.
  The jump is `requestTranscriptJump` (lib/transcriptJump.ts): the
  transcript pages older history in if it must and marks nothing but its
  own landing. With the chat beside the board it moves in place; with
  the chat folded away the press opens it at that point; in a window too
  narrow for both, the chat lies over the board there. An update's row
  is a `div` in a button's role (Enter and Space press it, it is a Tab
  stop, its name says where it goes), not a `button`, so its words stay
  his to select and copy, and a drag that selects them is no press. An
  update he presses counts as seen (`FeedSeenView.see`). Mark seen and
  the folds keep their own presses. A host that sends no `seq` leaves
  the entry plain. Its heading is "Updates" with one press at its end, at rest:
  Show thread lines (a `Toggle`: one name, pressed while they show). The heading
  stands while the timeline holds anything the switch can show.
  **Batch actions → Hide updates** hides the whole Updates section. The
  current status and Needs you stay in view. Show updates brings the list
  back with its filters intact. Each device remembers the choice per board.
  **His own messages.** Landon: "Add an option to hide messages from the
  update timeline.", and when the first build hid it in a menu: "When I
  asked for the toggle 'Show thread lines' I meant my responses not the
  models". So the heading holds two presses of one kind, each ruling its
  own thing alone: "Show thread lines" and after it "Show my messages"
  (`[data-my-messages]`), pressed while his messages are listed, which
  is how a board starts. There is no menu. Off, his "You …" entries are
  no rows at all (`AccountInput.messages`, dropped in `timedOf` before
  anything is laid out), so the folds count without them, a day whose
  only rows were his has no heading, and the rule and the unseen marks
  stand as they did; it holds in Seen updates and with the threads'
  lines on, and nothing says that anything is hidden. Hidden, they
  count as no lines where the timeline fills its pages either
  (`TimelineStore.listMessages`, `accountLines`): a first read and
  Older read on past a page that holds his messages alone. With his messages
  hidden and nothing else to list, the heading stands alone, by the same
  rule as the toggle: its menu is the way to show them again. The choice
  is his for that board on this device, kept across a relaunch as the
  sort is (`BoardView.messages`, localStorage `docket.boardNoMessages`:
  the ids of the boards that hide them).
  **Summarize.** Landon: "I want a 'summarize' button to press when
  there is more than 2 unread status updates that will turn ALL the past
  status updates into one status line for me and archive the rest."
  While more than two of the master's updates are unseen
  (`SUMMARIZE_OVER`, the head's counted) the rule under them offers
  Summarize before Mark seen: the two ways of dealing with what piled
  up, side by side, the new one in the foreground and gone when it does
  not apply, so the heading grows nothing. In a pane under 32rem the
  rule's words take a line of their own over the two presses. The press
  is his order to the master (docs/master-threads.md "Summarize");
  nothing on the board changes until the master answers. Meanwhile the
  press is busy with the app's own busy label and cannot be pressed
  twice (`summarizing`, from the host's `FeedSummary.asking`, so a
  second window and a relaunch show it too), and the list stands still.
  When the summary lands it is the head's sentence, with "Summarized 2
  min ago" where the head says "Updated" (`StatusAge`), and every line
  it covers is archived: `accountItems` keeps what is at or before
  `summary.through` out of the rows above the rule and out of the few
  seen ones kept in view (`archivedBy`), whatever mark this visit still
  draws its split from, so it is read only in the history the section
  already has, behind "Seen updates" or "Earlier updates". There is no
  third place: the fold under the summary is the archive. Once a newer
  update takes the head the summary is a row of the list, its sentence
  led by "Summary" as a thread's line is led by its name; an older
  summary stands in the history among the updates it covered. The fold
  itself moves under the board's motion rules and nothing more: the
  summary arrives seconds after the press, so it comes in as any update
  does and the rows under the folded lines close up as one motion. A
  refusal (the master is stopped, paused or waiting on a question; there
  is nothing to sum up) and a master that did not answer in the host's
  three minutes are said in the app's failure toast, "Couldn't
  summarize", with the reason, and nothing is archived. An answer lost
  after the order left is no failure, as on the phone: the master may
  have it, so no toast shows and the press stays busy until a timeline
  read (at once, and when the link opens again) says where Summarize
  stands; a summary there folds the updates as above, and else the press
  is free again with nothing said. The press is offered only to a key that may write to the master, on a host that
  knows the order (`TimelineState.summary` is not null).
  **Seen and unseen.** An update he has not seen is medium weight in the
  foreground; one he has seen is regular and muted, as a Finished row he has
  seen is (weight is the app's unread language for a row of its own;
  there is no dot, no bar and no count). Seen is said of each update by
  itself (`updateUnseen`): one he read goes under the rule at his next
  visit, and one he did not reach stays above it, whatever was seen above
  that one. The unseen ones stand at the top, newest first, the newest
  five (`UNSEEN_SHOWN`); older unseen ones fold behind one line ("3
  more") that opens in place. Under them one rule: "You last looked at
  10:41 PM" ("yesterday at 10:41 PM", "Fri, Dec 4 at 10:41 PM", the day
  as the headings under it say it) when that look was before everything
  above it, "New to you" before he ever looked, and a hairline with no
  words after a look that did not reach what stands above it; then Mark
  seen. In the narrowest pane the words give way to the press. The rule is drawn
  only under something: an update row he has not seen, or the press that
  loads older pages short of his mark. The head says its own update is new
  (its weight), so with that alone unseen, the one post between two looks,
  there is no rule and nothing folds. With no rule the newest three
  updates he has seen stay in view (`SEEN_SHOWN`,
  eight rows at most with what lies between them), so the account is
  never an empty heading; the rest is one fold line, "Earlier updates".
  Under a rule the fold holds everything he has seen and is named for
  that, "Seen updates": an update he read can be newer than one above the
  rule that he has not reached. It opens in place under day headings
  (Today is not said at the list's top; "Yesterday", "Fri, Dec 4"; a
  heading is drawn wherever the day changes from the row before, so under
  a rule that follows yesterday's unseen rows today's seen ones are headed
  "Today"), with his own messages to the master as "You …" lines
  (the one place they show with their times: a master's chat has no
  message index; a press lands on the message in the chat,
  `requestTranscriptJump`, opening the chat if he folded it) and Older,
  which pages back about ten lines a press (`EARLIER_LINES`); Older's word
  stands on the sentences' edge, and a page that fails to come keeps the
  rows it brought and says "Couldn't load older updates" in red on that
  edge with Retry, which spins on the line until an answer replaces it
  (`olderFailed`). A fold's chevron stands at the start of the time
  column, on the glyphs' edge, and its words start where the lines it
  opens do. On a host that keeps no mark nothing reads unseen and the
  section is that history alone. With nothing at all the section is not
  drawn.
  **Thread lines.** The switch lays everything the threads said, and what
  happened to them, in its place in time between the updates (`saidOf`),
  one 24px line each in 12px: a thread's own status as its name (medium)
  then its words (muted), a decision it took without him ("Decided: …"),
  and what happened as a plain sentence that names the thread, with a
  muted check, a clock for a limit, or the red failed glyph: "Outbox is
  done and merged", "Inbox failed: …", "Outbox stopped on a usage limit",
  "Tests passed 4m 12s", "Tests failed in typecheck" (`gatePartPlace`;
  the step every batch starts with is stored as "Gate" and said as
  "Tests" wherever the board names it, `stepWord`). A thread starting, a
  step beginning and Away are never lines. A line about a thread the
  board still lists opens that thread. A moved time is a line too, said
  on this device's clock with why it moved, as it stood when it moved
  ("Search offline  Now about 4:10 PM: a check failed before merge"; the batch's own as a sentence, "The batch is now due
  about 9:45 AM: …"; `etaMoveWords`). A kind this code does not know reads
  by its title and text. Turned on while
  every line is behind a fold, the switch opens the fold that holds the
  newest one too ("N more", else Earlier updates; `linesWant`), so a
  press always shows something. Pressed, its word is in the foreground
  with no fill: a filled pill beside a heading would read as a badge.
  **When the mark moves** (`master/feedSeen.ts`; the host keeps the mark,
  docs/master-threads.md "What he has seen"). The split holds still for a
  visit: a visit starts when the board's rows are on screen in a focused
  window with him at the machine (`focusSignal.attended()` is the master),
  and the board draws from the mark as it stood then, whatever the host's
  mark does after, until he has been away from the board for a minute
  (`VISIT_GAP_MS`) or presses Mark seen. So what was new when he arrived
  stays marked while he reads, and an update that arrives during the
  visit reads new too. A new visit with anything unseen scrolls its list
  to the top, where Needs you and Updates are, with its two folds closed
  again (the thread lines stay as he left them): a fold left open would
  make the next long absence a wall. An update is seen when it was before
  him, and only then: its own row (the head, for the newest) readable on
  screen for 1.5 s during a visit (`SEEN_DWELL_MS`, `DwellWatch`: an
  IntersectionObserver a list, rooted on its scroller with the 32px the
  sticky heading covers cut from its top, four fifths of the row to
  count; the head against the window; the dwell runs only while the
  selection bar is not over the row, read again at a scroll, a press and
  a key) with a key or the pointer moved inside the last 20 s
  (`SEEN_ACTIVE_MS`): a window left in front with nobody at it marks
  nothing, and the dwell starts again at his next move. The host is told
  that update's time (`batch.seen`'s `also`), so what he read stops
  reading new and nothing he did not see is ever marked: an update behind
  "N more", scrolled past or still on the host stays unseen and comes up
  among the unseen next time. The mark's `at` is housekeeping: it moves up
  through an unbroken run of seen updates from the oldest unseen one
  (`SeenVisit.advance`), when the pages held reach it and the timeline has
  confirmed each (the head shows a new update before the timeline may
  hold the one posted just before it, `confirmedThrough`). Mark seen marks
  everything up to the newest update known at the press; the press is
  busy until the host answers, the split goes with the answer, a refusal
  is a toast and leaves the split; while the master's host is out of
  reach the press is held, the link's words its tooltip, as every press of
  the board is; and the keyboard goes on to Earlier
  updates (the first row when the section leaves with the rule). A look
  of at least the dwell tells the host when he looked, the mark staying
  where it is: when his hands have been still for 20 s, and when he
  leaves while active (`looked`). A thread's own line and a landing are
  new by that time. A notice on his phone moves nothing. A key that may
  only read takes the split as any other and has no Mark seen.
  **Show unseen.** While something besides the head's update is unseen
  and either some of it is folded ("N more" closed, or older ones still
  on the host) or the rule cannot be read on screen (`RuleSight`:
  scrolled away, under the sticky heading, or under the first screen of
  a short pane), the head's second line ends in one quiet press, Show
  unseen: it opens what "N more" folds and lands on the oldest unseen
  update at the list's foot, the keyboard on that row and the rule under
  it; with older ones still on the host it lands on Load older updates.
  A key that may only read has the same press, and so has a head with no
  status ("No status yet").
  **Reads.** Every read of the newest page goes on to older pages until
  it holds everything newer than what he has seen and than the mark the
  board draws from (`wantsReach`, twelve pages a read; `drawFrom`), so a
  long absence's unseen side is whole and a read that failed, rested or
  followed a gap is made good by the next; the first also reads about
  twenty of the account's own lines (`TIMELINE_FILL`, `accountLines`: the
  master's updates and his messages). While the pages held stop short of
  the mark (`reaches`), the unseen side ends in "Load older updates"
  above the rule, whether or not anything held is unseen (there may be on
  the host), and the mark's `at` stays (each update he reads is still
  told by itself). It is read while the board's rows show, again
  400 ms after the batch moves (a new status, a landing, a step changing
  state; never a log line, `movedSig`) and every 45 s (`BOARD_RENEW_MS`).
  The first read is bones from sample lines (`Region`); a read that never
  answered is "Couldn't load the updates" in red with Retry; a read of
  the newest page that fails after one answered keeps the rows and says
  "Couldn't refresh the updates" in red with Retry under the heading
  until a read of the newest page answers (`TimelineState.stale`; a host
  out of reach says so in the link's words and draws no such line; the
  heading comes back to carry it when the last good read had nothing to
  list; while the head's own red line is up, for a refresh or a first
  read, that line and its Retry stand for the updates' too, one cause one
  line); an
  Older page that fails says "Couldn't load older updates" on its row.
- **A row's new line.** A Working row whose own status line was written
  after his last look (`BoardDigest.stateAt` against `SeenMarkContext`,
  the later of the drawn mark's `at` and `lookedAt`) says it in the
  foreground, not muted (`newLine`, `data-new-line`), until his next visit
  or Mark seen: the one sign of something new on a thread, which never
  raises a mark of its own. A question, a failure, a cause and a line
  that is not the thread's own status keep their tone.
- **Wide**: one column still (see the top of this section): a pane wider
  than 1120px centres the column at that measure.
- **Narrow**: in a pane under 32.5rem a Waiting or Finished row's cause has
  no room beside its title and goes on a line of its own under it, whole.
  Under 32rem a Needs you row's title and what it asks take a second line
  (`ASK_TITLE`, `ASK_LINE`, `NeedRow`): the part a narrow pane cuts off an
  ask is the part he must answer.
- **A group's times.** `GroupHeading` takes `times`, one quiet word at the
  heading's end over the rows' clock column, saying what the times under
  it are ("Done by"). Working and Waiting say it once a row under them has
  a finish time from its host that still stands (`boardItems`: a thread's
  digest `eta`, a running step's or a coming row's; one whose moment
  passed two minutes ago with no new one is none, `expiryOf`, so a group
  whose times have all gone says no word and its rows show their own
  clocks again; the list is laid out again when one more passes, by a
  timer set for that moment, never each tick). Under the word every row's clock is
  its finish in the foreground, bare ("8:20 AM"; another day "Tue 12:20
  AM", past six days "Dec 15, 9 AM", `rowDue`: the head's own words for
  the same instant; a time wider than the column keeps its right edge and
  takes the room from the gap before it, never a second line), or nothing
  for a row with no time: how long it has run
  would lie under that word. A running step's row says its finish the same
  way, and a limit that clears by itself says no time of its own there.
  The word needs a finish in view: a row behind the queue's closed fold is
  not one. With no finish in a group, on a host that keeps no times, and
  while the master's host is out of reach (its times are from when it was
  last heard), the heading says nothing and every clock is the time in its
  state, as before; a row of another host out of reach says no finish.
  A row whose finish has slipped past the first time shown says so as its
  one fact after its line, muted, "20 min late" (`rowFact`, after the
  amber quiet fact and before the command's count; no colour, since amber
  is for what needs him), and a row whose command has gone quiet keeps its
  clock muted (`data-unsure`): two signals on one row do not disagree. A
  Waiting row whose clock is its finish says either after its cause. The
  fact on screen is hidden from a reader: the row's name says it once.
  A working row's open task list ends each task not done with when it
  should end, in the same column (the one in hand in the foreground, the
  rest muted; `taskDues`), and names its tasks without the minutes a thread
  wrote after them.
- **What has not started** (`ComingRowView` in `master/boardTimes.tsx`, the
  list's `coming` items from `comingRows`): under Waiting, after its threads
  and the queue's fold, in the order the host expects them: each thread the
  master said it will start (a dashed circle; "After Conflict screen",
  "After A and 3 more", "Not started") and each of the batch's own steps
  that is not a row yet (the step's glyph; "When every thread is done",
  then "After the tests"; a check a landing still owes, "After Sync
  engine merges", `Coming.landing`), on a waiting row's columns: the title, why it
  waits in 12px muted, an empty model column, its finish in the clock
  column. Under 32.5rem the cause goes under the title. It opens nothing:
  no press, no hover fill, no stop for the keyboard. A step that runs or
  failed is its own row and is not listed here, nor is one that is over.
  Waiting is drawn for these alone when no thread waits, and a master that
  has named threads and started none has its board for them (`hasPlanned`).
- **The board's fold**: the Board toggle in the header folds the board
  away. The chat then takes the pane with no board header, and a strip
  above its composer stands in for the board (`StatusStrip` in
  `master/boardParts.tsx`, the chat's `topSlot`): the status whole on two
  lines in 13px (three in a strip under 24rem, as the head's sentence is
  whole in a narrow pane), then when the batch will be done in the head's own words
  ("Done about 9:40 AM", and how late it is; `FinishLine`; the sentence
  keeps 22rem, and with no room beside it the finish and the age go under
  it, on its edge; with a finish, the age never takes a line of its own,
  so where it has no room beside the finish it is not seen, and after a
  finish that says how late it is it is not drawn; with none, in a strip
  too narrow for both the age takes the line under the sentence), then its age ("No status yet" before the master wrote one), and under
  it, in amber by its word alone, "Needs you" and the
  names of what needs him in the board's order (`needsLine`). A press on
  the strip brings the board back, and in a pane too narrow for both
  (under `NARROW_FOLD`) folds the chat that would lie over it; the strip
  is the keyboard's one stop (its glyph is the pointer's), and is drawn
  whatever it has to say, being the one way back. Folding the board opens the chat, so something always
  shows. The strip's status reads in medium weight while the master has
  said something he has not seen (by the host's own mark). The board's
  fold, the two folds and how he left Updates (the thread lines shown, the
  two folds there) are kept per master for the app's run (`useBoardView`
  in `master/boardView.ts`), so a tab switch that unmounts the view keeps
  them; a relaunch starts each board shown, folds closed.
- **The list paints from one answer.** `batch.board` on the master's host
  answers its children there, a digest per child (`BoardDigest`: todos,
  last words, State line, the question it waits on, the failure, `since`
  and `wait`), the batch's state and the master's status; the `board`
  push (one child's digest, at most every 250 ms), the `batch` push and
  `board-status` reach only sockets watching that master: one whose
  `session.focus` is the master, or one that asked in the last minute (the
  board asks again every 45 s while it shows). Threads of the batch on
  other hosts read their digests from those hosts the same way. No row
  loads a transcript, polls a context or reads notes. The rows paint from
  the session store the moment the board opens (the answer then overrides
  a row's host and status, `mergeBatchChildren`); only the head waits on
  the answer. The batch's state lives in `BatchHolder` outside React: the
  head follows the status alone (`useMasterStatus`), a step's row that
  step alone (`useBatchStep`), the list the kept view (`useBatchView`: the
  landed, the blocker, each step's id, kind and status, and the needs);
  the layout (`boardLayout`) reads the metas plus each digest's `wait` and
  `since` through `BoardDigests.subscribeFacts`, and keeps its answer while
  no meta's `LAYOUT_FIELDS` moved, so a task tick lays nothing out. The list is virtualized (`useVirtualizer` in its own
  `BoardList`, the group headings as their own rows); a row is memoized on
  its ref, host and landed mark and reads its own meta and digest, so one
  child's activity renders that row alone and a step's log line that
  step's row alone. The first complete paint is reported once per open as
  `board-paint master=<id> n=<rows> ms=<n> answer=<ms> render=<ms>`: the
  wait for `batch.board`'s first answer, then the answer to the paint.
- **A plan and its build are one row** (`foldRows` in `useMasterModel.ts`):
  a build whose `planThreadId` names a thread of the batch takes that plan's
  row, keyed by the plan's id and titled with the plan's title, so the row
  stays in place when the build starts and the type glyph turns from the
  plan's to the implementation's; the plan, archived after the start or not, is never a
  second row. A plan that started several builds lends its row to the
  first; each later build is a row of its own under its own title, so no
  two rows share a key (a shared key kept the board's layout from
  settling, React #185, the board never painting).
- **A board that throws** outside a row (its model, the head, the
  timeline) is held by the view's own boundary: the master shows as its
  transcript alone, the chat and its composer usable, under one 24px line
  on the load line's grid, "Couldn't load the board" in 12px muted and a
  ghost Retry at the column's end, which mounts the board afresh.
- **Hover** (and focus inside the row) fades the model mark and the clock
  out and the row's actions in where they sat (`reveal`, `yields`), three
  24px ghost icon buttons 2px apart, centred on line one with the last
  12px in, with tooltips and no box around them: Message (opens the
  thread's full view with the composer focused), the one verb the state
  calls for (Pause while a turn runs anywhere in its tree, Continue when
  paused and Resume when stopped, as the thread menu says them, Start now
  when queued, which is `session.start` past `after`; nothing otherwise,
  and nothing where the fix already shows at rest), and ⋯, the row's menu
  at the button. Stop, Archive and Remove from queue live in that menu. A
  need row's is Dismiss. Every action goes to the row's own
  host: the commands route by the thread's id through the store's link
  for it, and a refusal, the verb's or Pause all's and Resume all's, is
  one toast ("Couldn't pause it" over the thread and the host's reason,
  lib/threadActionToast.ts).
- **Click** opens the thread's full view in the board's place
  (`master/ChildPane.tsx`, given the row's `environmentId`): the whole
  pane, board and master chat gone, becomes the thread's own view (its
  header at once, titled from the row, and the transcript's skeleton until
  the thread's rows load), the one
  its type gets as a tab (the implementation board, the plan document, the
  fleet), over its transcript, the timer slot and its held rows, and the
  composer a tab has
  (`surfaces/threadChat.tsx`, shared with SessionPane: model and reasoning,
  Fast and 1M, permission, the account chip, attachments and paste, `@`
  references, `/` skills, the queue, steer while it runs, the draft kept
  per thread, the approval and question cards in its transcript); App's
  handlers reach it through `SessionActionsContext`. A child on another
  host opens against that host the way a rail row of that host does (the
  store holds every host's rows by id, `data-child-host` names it). The
  header is 36px: Back (a ghost button whose tooltip says "Back to the
  board" with Esc) and the thread's title in a board header's 14px
  semibold, so the title holds still when a board's header takes over. A board-type child (an
  implementation, a plan, research) whose board shows draws one header,
  its view's own, with Back leading it (`useViewBack`,
  surfaces/threads/viewBack.tsx), so the title shows once; a chat child,
  and every child while its rows load, keep the pane's bar. Escape, or ⌘↩ outside the composer (inside it ⌘↩ is the composer's
  own), goes back, and the board returns at the scroll it was left at.
  The pane's right panel and the title bar's agents cue follow the child
  while it shows (its subagents, its Activity, its Notes, on its host;
  "The right side" above), and Back hands them back to the master; a
  subagent line opened the same way hands them to that subagent.
  Nothing opens a tab; the strip never lists a child while its master is
  a master (`batchHome` in lib/threadStripModel.ts).
- **Right-click** on a row, or on a subagent line under it, or the row's
  ⋯, opens that thread's one menu (lib/threadMenu.ts, the rows every
  surface shows): Open and New pass… first; a queued thread's menu has
  Start now after them, Remove from queue (the fleet switches' Stop on a
  queued root, which archives it) in Archive's place and no Compact. The
  board's orders for that row follow, in the same first block (Start
  another like this…, End review and land, a limit's press: "The orders").
  A right-click on one of several selected rows is the selection's menu
  instead ("Selection"). New pass… is a dialog (`master/NewPassDialog.tsx`,
  the Modal at `lg`): the thread's title, one quiet line with its status
  glyph and the board row's own words for what it does now, else its last
  words (`passLine`), and the same composer for that thread on its host.
  Send does what the composer would there (a turn when idle, steer or queue
  while it runs) and closes the dialog; the row follows from the store.
  Escape or a click outside closes it and the draft stays with the thread.
  A popover or the composer's `@`/`/` list open inside a Modal takes
  Escape first: each stops the key before the dialog hears it.
- **The orders** (`master/boardOrders.ts`) are the things he typed to a
  master most, one press each. A press sends the master one message in
  his name, as if typed (`queue.add`, a steer, as Ask and Run again), and
  the master acts with its own tools and by its own rules; no press
  starts, stops or lands a thread itself. All need a key that may
  `session.send` on the master's host and are held while it is away; a
  refused message is one toast, or the dialog's red line; a sent one opens
  the master's chat where it lands, if he had folded it (every order, Run
  again and Ask alike), so the press is seen to have gone. **End review
  and land** is in the menu of a thread whose State line says "Review
  round" (`inReview`: /council and /sol-loop write it; a review that
  ended says "Review passed" or "Review stopped"), wherever it sits:
  "Tell "Inbox swipe" (<id>) to end its review now: run no more
  rounds, say what is left in its final message, then land." (the
  standing review rule's own words for what a stopped review leaves). On
  the Working heading "End reviews and land" reaches every Working thread
  in a round, and shows only while two or more are (one thread's press is
  its row's, where it says which): it asks first, "End 3 reviews and
  land?", its body naming them ("Home screen, Inbox swipe and Search plan
  stop reviewing, say what is left, and land.", three names and "27
  more" past four, `endReviewsBody`), End 3,
  and goes as one message naming each. The heading's press takes no
  pointer until it shows. **Start another like this…** is in the menu of
  a row that works or has landed: a dialog (`master/OrderDialog.tsx`,
  Modal md, "Start another like <title>") with one field, Task, and
  Start; the message asks for one more thread of the same type on the
  same host, on the model the master's rules give that role, else the
  one the thread runs on, with his line as its task. **Plan each…** and
  **Build each…** are in the + menu: the same dialog with the field "What
  to plan" or "What to build" ("One per line, or name the set"; its
  placeholder, "What the master last listed", is what an empty field
  means). While a message sends the field is read-only, never disabled,
  so the keyboard stays in it, and a refusal is said as an alert under
  it. Several lines are the
  things themselves (a pasted list's bullets and numbers are taken off)
  and the verb says how many, "Plan 4"; one line names them ("the cards
  that need dev work"); the message asks for one planning or
  implementation thread each, no model named so each takes the rules'
  model for its role, and a queue for what must wait. ⌘↩ sends from the
  field. A thread is named by its title and the id the master's tools
  take (`<env>:<id>` on another host, `<env>` being that host's own id,
  `sessionStore.hostIdOf`, never this window's slot for it). A
  sub-master's row has no Start another like this: an order's words
  cannot say "a master". Starting the builds of plans that are done is
  not a press: a plan starts its own build.
- **Selection** (`master/boardSelection.ts`). Thread rows are selected
  as the Files place selects (DESIGN.md): a ⌘-click adds a row or takes
  it out, a Shift-click takes the run from the row he last picked, and a
  plain click still opens the thread. From the keyboard, with a row
  focused: the arrows walk the threads (across groups, bringing a row
  out of the list's window into view), Shift with an arrow takes the run,
  Shift+Space adds the row or takes it out, ⌘A takes every row the list
  shows, Escape none. The count is said from a live region that is there
  before the first pick. A selected row is
  filled `muted` in place of its hover wash and says "Selected" to a
  reader; a run of selected rows is one block (a row gives up the corners
  it shares with a selected neighbour). A selection holds threads, not
  rows: a thread that leaves the list (archived, folded away, a plan
  whose row its build took) leaves the selection. While any row is selected
  one bar floats over the list's foot (`master/SelectionBar.tsx`), the
  Files place's bar (DESIGN.md: 12px over the foot, 40px, radius 12, the
  popover's depth): "3 selected" in 13px medium, the fleet switches over
  the selection as ghost word buttons (Pause, Resume, Stop), and Clear, a
  muted word (Escape too). Under 30rem of list the
  switches are one Actions menu between the count and Clear. It arrives
  and leaves at once, so a selection made from the keyboard starts no
  motion; while it shows the list keeps 56px under its last row and a row
  brought into view stops above it. Clear from the bar, or Escape with
  the keyboard on it, puts the focus back on a row. The switches run the
  fleet's own path with
  the `threads` scope (lib/threadBatch.ts, docs/agents/fleet-switches.md):
  the same confirm ("Pause 2 running threads?", "Stop 2 running threads
  and remove 1 from the queue?"; Resume asks nothing), one `session.batch`
  a host and the same toast. Each reaches what the fleet's rule would of
  the selected threads. Archive done is not a selection switch: it is the
  batch's whole-list act — the host archives every thread it counts done,
  selected or not — so it lives in Batch actions alone, where its count
  means what it says. The
  threads are fixed at his press; each
  thread's rest and this window's key on each thread's own host
  (`session.batch` there, whatever the key may do on the master's host)
  are read again for the confirm's count and when it is pressed. A switch with nothing to act on rests; all
  are held, with the host's words, while every host of the selection is
  away. A right-click on one of
  several selected rows, or its ⋯, opens the same three switches as a
  menu in place of that thread's own. A step, a limit and what the master
  raised are never selected: each has its one press.
- **When done…** (the board's ⋯ menu, for a key that may
  `batch.setRules`, once the rules are read) opens the rules
  (`master/RulesDialog.tsx` through `master/MasterRulesDialog.tsx`, Modal
  md, "Batch rules"), as the thread menu's Batch rules… does for a master (`batch-rules`, after Add existing
  thread…, drawn for a master with no project too; not drawn for a key
  that may not change a thread's rules). The
  dialog has two parts under a segmented control, Threads and When done,
  and one Save; When done… opens on When done, the thread menu on Threads. Both parts
  sit in one box and the hidden one keeps its room (`invisible`, `inert`),
  so the dialog holds its height from one to the other. From the menu the
  steps are asked of the host once (`batch.get`) and wait as bones in their
  part; a host that does not answer leaves Threads alone, with no control.
  **Threads** is the master's standing rules (`master/standingEdit.ts`, the
  rows' picker mapping `master/recipePick.ts`): "Model for each role", a
  short table as the steps are (`Item` xs: Planner, Implementer, Prototype,
  Research, Mac and computer use), each row ending in the app's model
  picker with the effort and the window at its foot and a Clear cross, or
  in a quiet "Set a model" that gives the row the master's own model and
  opens the picker at once; a model the master's host does not list is
  named in words, after its provider's mark when the row names one, with
  its Clear, never as the nearest model; a row a
  master above sets has no Clear, and Clear leaves focus on the row's Set a
  model. Each picker sits in a group named by its role. Then one group of
  `FieldRow`s: Review rounds (None, 1 to 5, and a larger number the master
  set), Pass scores (Opus and Sol, two 48px fields that rest while rounds
  is None; a score that is no number from 0 to 10 marks its field and
  holds Save), Tests (Touched / Whole suite), Run plan (Starts by itself /
  Asks you first, on a host that keeps it), Questions to you (Never /
  Allowed); the pickers of a job's master that runs in no repo offer
  Work's providers alone. Then Standing lines, a textarea, "One per line";
  past the 24 lines or 500 characters a line the host keeps, the field
  says which and holds Save. It opens on the rules the threads obey now (a
  sub-master's on its master's), and Save writes only the fields he
  changed since it opened, on the master's rules as they stand at the save
  (`ownAfterEdit`, `session.setThreadRules`; a part of the pass bar alone
  keeps the others as they stand). Each part is written only when he
  changed it, field by field: of the steps part only the fields he changed
  go (`batch.setRules` keeps the rest), and nothing when none did, since
  every write runs the batch's end again on the host; a change the master
  made under the open dialog is never written over. A fault on the part
  out of sight does not grey Save: a press goes to that part and to the
  field that is wrong; on the part still loading Save rests. When the rules
  saved and the steps did not, the red line says so and the next Save
  sends the steps, with whatever he changed on Threads since. Focus opens on the
  part's own tab, and each tab names its panel. The Threads part is
  offered only to a host whose hello lists `rules.standing`; another gets
  the steps alone, under the old title, which sends its list on every
  Save as before. **When done** (the pure
  moves in `master/rulesEdit.ts`): Branches land (As they finish / All at
  once, shown while a merge step is in the list), then the steps in order,
  one row each: its number, its name in a field, its kind or a shell step's
  command muted, and Up, Down, Remove as ghost icon buttons with tooltips.
  Under 26rem of list the kind or command takes its own line under the
  name, whole, and Up, Down, Remove stay on the name's line.
  Land is pinned first, as the host runs it: its row has its number and
  name only, the row under it cannot move above it, the list opens with it
  on top (made when missing) and the select never offers it.
  Under them the "Add a step…" select: a built-in
  kind (Merge the branches, Run the tests on the merged tree, Release, Publish the Mac
  release, Deploy to the box) lands at once with its name; Shell command
  opens a draft with a name, the command (a step passes when it exits 0)
  and a folder (its placeholder "The project" in the sans, a path in the
  code font), Discard and Add step (the dialog keeps one Cancel), in
  place of the select. Then (Notify you / Archive the threads), Summary, the sentence read back
  under the fields. The two choices are `FieldRow`s with a `ChoiceToggle`. Save stays
  off while a step has no name or a shell step no command; it is
  `batch.setRules` with the whole list, the board takes the change from
  the `batch` push.
- **New master from this…** (thread menu, rail row and tab of a sent
  master root in a project; `master-next`, after Batch rules…; not drawn for
  a key that may not start threads) opens `master/NewMasterDialog.tsx`, the
  default form Modal titled "New master". The host's answer
  (`session.successorPlan`) fills it, and its bones wait in the form's shape
  until then. The body (`ModalBody`) opens on what becomes of the old
  master, read whole ("Update 39 Master is archived when this one starts."
  or "… keeps running."; no subtitle, which a long title would cut before
  the fact), then Title (the next name), Folder (the next worktree
  name, only when the old master runs in a worktree project; "Leave empty to
  stay in the old folder."), and "Carry over" with a `CheckRow` for each of Standing
  rules, Batch steps and Notes that the old master has, all ticked. Not
  drawn on a master a job's thread started. A host
  that cannot answer leaves its error line and Continue disabled. Continue
  opens a master draft of its own (never the project's draft) in the old
  master's project on its host, titled, its composer focused for his kickoff
  line (`successorDraftPort`, lib/successorDraft.ts); nothing is made until
  he sends it.
- **New batch thread…** opens the add sheet (Modal md, `master/AddThreadDialog.tsx`):
  "Add a thread to <batch>", the brief first (focused; ⌘↩ adds), then one
  `FieldRow` per choice, label left and control right: Type (a
  `ChoiceToggle` of every type, Chat first, Implement chosen, wrapping
  onto a second line where the dialog is too narrow, every type whole), Model (the app's picker, every catalog model; it opens on the master's recipe row for the type as the chosen host lists it, the master's own model where the recipe has none or the host lacks the row's, and follows the type and the host until he picks one himself: `firstChoice`; on another host the master's standing rules go with the create, `masterRules`), Effort
  (a `ChoiceToggle` of the model's own ladder, whole), Context (200k / 1M,
  Claude only), Host (a `ChoiceToggle` over the master's own host and every saved host whose link is
  open, `linkedHosts`, the master's first, the row hidden with one host;
  another host offers its paired copy of the project and is disabled
  without one, its note on a tooltip), After (a small select: "Nothing,
  start now", else a sibling). Cancel, Add.
  One column, nothing scrolls. Add is `session.create` on the chosen
  host's link with `masterId`, `startedBy` (the master, so the thread's
  settles report to it) and `after` plus the brief as the first message;
  the row arrives from the push. Its model
  menu, like every menu and popover, sits on the popover layer (95, above
  the dialog's 90).
- **Everywhere else** a child is an ordinary root thread in the rail with
  its activity line ("Queued  waiting for <sibling>") and its own working
  strip with one raised Start now; only the header strip leaves it out.
  Under the master's rail row a child on a host whose link is not open
  sits under the same offline tint as on the board (`data-host-offline`).
- **In the workspace column** a master is a thread row ending in its
  batch's done tally (`3/7`, green when all are done) and its mark; its
  fold holds its batch first, then its own subagents.
- **In the workspace popover** (a rail row's word) a master with a batch
  is one block:
  ```
  iOS batch 2                       3/7  ○ Watching
  2 agents  1 working
     ▤ Home like the sidebar              ◌ Working
     ▤ Live Activity                      ⊙ Needs you
     2 queued
  ```
  Its own working subagents sit under its title, the count in medium
  weight and each live state 4px after it; each batch thread that works, waits, failed, paused or stopped is
  a row one step in, loudest first; queued ones are one quiet count and
  settled ones are the tally. A master settled and seen over a finished
  batch prints nothing, like any dormant thread. Nothing inside a master
  is ever unread (`housedIds`): the master reads them, so they carry no
  weight and no unread count anywhere; a waiting one still lights its
  project's and its workspace's Needs you.

## ADE ambitions (later — but the frame reserves room now)

Terminals, file browsing, and a real editor come later; the shell must not
paint them into a corner:

- **Main view is a surface host, not a thread host.** The thread strip is
  one kind of tab; editor tabs (files) and terminal tabs join the same strip
  later. Thread views, editors, and terminals are all "surfaces" behind the
  strip — same selection model, same `SPRING_LAYOUT` indicator.
- **The right panel is a section registry** (`lib/rightPanel.ts`): a new
  kind of content is one more `Section` and one line in `sectionsFor`.
- **Files section**: the project tree; clicking a file opens an editor
  surface in the strip.
- **Terminal**: xterm.js + node-pty in the main process, one PTY per
  terminal surface, spawned in the project's worktree cwd.
- The plan file from planning threads is the first editor customer: "edit
  plan" opens it as an editor surface.

## Apple-design mapping (why the layout is shaped this way)

- **Capsule→detail morph, popovers from triggers, tabs' gliding indicator**:
  spatial consistency + anchored origins (§7); all interruptible springs (§3).
- **Task hero focus, dimmed activity feed**: hierarchy by contrast, not
  boxes — simplicity ≠ minimalism (§16.6).
- **Status dots + elapsed + count tickers, no narration**: feedback kinds
  (status/completion/warning/error) shown, not explained.
- **Palette/activity-pill glass**: materials — blur + scale materialize
  together; honor reduced-transparency (§12, §14).
- **Sidebar rows respond on pointer-down; pill glides with velocity**: §1, §5.
- **Everything 13px/12px/11px with weight+dim hierarchy**: typography (§15).
- One showpiece per view (sidebar pill; tab underline) — the
  rest stays still. Restraint is the Cursor feel.
