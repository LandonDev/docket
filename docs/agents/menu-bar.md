# The menu bar: one table

src/shared/menuTree.ts is the menu as data, read by main (src/main/menu.ts),
the in-app bar and the tests: TempCode, File, Edit, View (Show/Hide
Message List, ⌘⇧M, folds the transcript's message list in every thread of
the window, lib/messageListFold.ts; Reload Window, ⌘R, and Force Reload,
keyless and past the cache, reload the focused window from main, so a page
that stopped answering still reloads (renderer-over-time.md "A window that
stops answering"); Enter Full
Screen, ⌃⌘F, a `pageKey` row for the eye: main catches the key in
`before-input-event` (src/main/fullScreen.ts) and sends the page its
`full_screen` command, so a live picture that holds the keyboard never takes
it; the row reads Exit Full Screen while a computer fills the display and is
grey with none offered, and off a Mac it shows F11, `offMac`; while a
computer's picture holds the keyboard in full screen every menu shortcut
stands down and ⌘Q is the guest's Alt+F4, main's keyboardHold.ts and
live-video.md "The keyboard in full screen"), Go
(navigation; Today, ⇧⌘T, is Work's own row: `workOnly`, drawn only while
some host has Work on, since a window with none names it in
`MenuState.hidden` and `resolveMenu` then leaves the row and its key out;
main takes only `WORK_ONLY_IDS` from that list, so a window hides no other
row; with no window focused or none reported yet main hides them itself,
`NO_WINDOW`, also a turn after the focused window loses the focus to none of ours; the row is a toggle, "Close Today" while the page is open), Threads (Switch Model, Mark All Read, the fleet switches),
Window and Help (What's New opens the running build's notes, Show Logs opens
`<userData>/logs`, the host profile, Developer Tools). Ids
are command ids of lib/appCommands.ts; `MAIN_MENU_IDS` act in main. Each
window sends what it shows over `menu:state` (lib/nativeMenuState.ts:
Show/Hide on the four toggles, ⌘W's Close Tab or Close Pane while the
focused tab is split, idle rows greyed) and main rebuilds the menu
from the focused window's state when it changes. A `pageKey` row (New
Terminal, ⌃`) shows its key but leaves it to the page. File → Export… (⇧⌘E)
and Print… are a Work editor's: greyed until one on screen answers them, and
while the caret is in one the window names the rows whose keys the editor
holds (`MenuState.editing`: Sidebar's ⌘B, Search's ⌘K, Go to File's ⌘P,
Find's ⌘F), those rows lose their keys and Print… shows ⌘P
([work-editors.md](work-editors.md) "Who hears a key"). The in-app bar
(chrome/MenuBarView.tsx, `inAppMenus`; it and the menu tree load from their own chunk,
chrome/MenuBar.tsx, so no desktop window's first paint carries them) mounts in web mode off macOS and in
a Windows desktop window (`menuBarPlace`): a
desktop window on Linux has the native bar, and one on Windows has none
(windows.ts hides it; the menu's accelerators still
run, Ctrl where the Mac has ⌘: [windows-build.md](windows-build.md)), so a lone Alt opens ours there. In a
Windows window it lists every row but Quit and the roles (`inAppMenus(tree, 'desktop')`): the desktop-only
rows a browser drops (Open File…, New Window, the terminal's) and Help with What's New and main's own rows,
Show Logs, Reload Window, Force Reload and the profile, which it sends to main (`menu:run`, `runsInMain`; main runs its own
ids and nothing else it is asked). A toggle's row says what its press does (Hide Sidebar, Close Masters) from
the state the window publishes (lib/nativeMenuState.ts `shownMenuState`; at /ui, with no native bar to send it to,
`menuStateSink` publishes it for this bar alone), and follows it while its menu is open (`subscribeShownMenuState`;
⌃B with View open renames the row in place, the focus kept). Open File… is greyed while no Work file page is on screen. File → Capture is a Mac's row alone (`macOnly`: hidden from the native menu elsewhere and in no in-app bar) and runs in main (`beginAim`, docs/agents/capture.md), so it aims with no window open. File → Open Beside Chat… (⌥⌘O, a `pageKey` and
`workOnly` row: the renderer's resolver takes the key by its code, since
Option changes the key on a Mac) opens the picker over the job's things for
the Work thread in front (`rightPanel.focused()`), greyed with none and gone
with Work off ([work-canvas.md](work-canvas.md) "Open beside chat"). It is a `menubar` named "Menu
bar": a lone Alt focuses its first title, Left, Right, Home and End move
between the titles (one tab stop; while a menu is open Left and Right open
its neighbour), and Escape with no menu open, or Alt again, closes it and
puts the focus back where it was, as a pick does before its command runs; focus that leaves the bar before
a menu opens (a Tab, a click on the page) closes it and stays where it went (a window that loses focus keeps it). Go to Symbol is ⌘⇧O and
Open Project ⌘O, in the menu and the renderer's resolver alike; New
Terminal is ⌃` (⌘` is macOS's window cycle).
While focus is inside Work's Files place (`[data-files-view]`, with its port
mounted: lib/filesKeys.ts), Close Tab, Next Tab, Previous Tab, Back, Forward
and Type Hierarchy's ⌘T run the Files place's tab commands instead, from the
native menu, the in-app bar and the keyboard alike (`filesOverlay` and guard 7
in lib/appCommands.ts); the tree keeps its rows.
Go → Computers (`open_computers`, no key) opens the Computers place on Overview; Go → Screens
(`open_screens`, ⌘⇧L, the key the Computers page always had) opens it on Screens, the computers being driven now
(docs/DESIGN.md "Computers"). There is no Go → Load: the Load page went into the place (lane J1b), and its
command, `open_load`, opens Overview.
Back (⌘[) and Forward (⌘]) walk the places he saw, the menu's, the rail's and
the title bar's alike (App `onVisitBack`, `goBack` and `goForward` in
stores/placeVisits.ts). A place is a tab, a Work view of a workspace with the
thing it was opened on (the mail, the person, the meeting: `viewPlace`), or
Today, Projects or Review. Settings, the Inbox, Search, Notes, the Outbox,
Computers and the Aliax pages are not places: Back closes the top one first
(`leaveCover`), and Forward closes them on its way. With no place before Today,
Back closes it. The trail is lib/placeVisits.ts: one entry a committed choice,
recorded once a callback's writes settle (`installPlaceVisits`), 50 entries; a
closed tab or a removed workspace drops its entries, and a step skips an entry
that is gone or a Work place while Work is off. A step lands through the doors
his presses use (`restorePlace`: App's `activateTab`, `shell.openWorkPlace`, or
`workEnterPort` then `openWorkView`, inside one `changePlace`). It holds a
token while it runs: nothing is recorded, its writes may land after a dissolve,
a second press counts from it, and a failed step leaves the cursor where it
was. It takes a `choose()` number, so a press he made meanwhile keeps the
window and becomes the newest entry. The tab trail in stores/workspace.ts
(`visits`) stays for the warm-tab rule alone.
Every Node warning the main process raises lands in its log with the site
that raised it (src/main/warningLog.ts `installWarningLog`, the first thing
index.ts does after its boot mark): Node prints a warning's name and message
alone, so the `MaxListenersExceededWarning` V1 saw at boot named neither its
emitter nor its listener. It was appshots.ts: the preload sends
`appshot-ready` at every registration of a capture listener (each pane,
each remount), and each announcement added a `destroyed` listener to the
window; `appshotReady` watches a window for its end once.
