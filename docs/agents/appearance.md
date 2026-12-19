# Appearance: light or dark per workspace

docs/DESIGN.md is the standard ("Colour", "The light theme", "Appearance by
place"). This file says where each part lives and how to change it.

## Each workspace's theme

Light or dark is a choice of each workspace: Light, Dark or System, in the
workspace's own menu under Appearance (One Docket's tab menu, after
Customize; Classic's workspace ⋯ menu, after Workspace settings;
chrome/schemeRows.ts). Settings → Appearance keeps only the editor's type
size, text size and motion.

- The choice is the `scheme` field of the workspace's entry in the workspace
  layout record (below), stamped, newest wins, by workspace key (`job:<sector>`,
  `code:<linkId>`, or one computer's `job:`/`code:<host>:<id>`).
  `src/renderer/src/lib/workspaceScheme.ts` reads and writes it for both
  layouts (`workspaceChoice`, `setWorkspaceScheme`, `workspaceKeyOf`).
- A key that moves keeps its choice. The record keeps a choice under the key
  it was made on; `workspaceChoice` folds the record's `links` hints and the
  identity's moves (`moveSchemeKeys`, from One Docket's `moveKeys`) over the
  entries with `mergeLayoutEntry` before the lookup, as the layout snapshot
  does, and `setWorkspaceScheme` writes under the folded key. So a Light picked
  on a repo of one computer is still worn once the repo gains a `linkId`, and
  a newer choice under the link key wins.
- The window keeps a copy of the record's choices (`docket.workspaceSchemes.v1`,
  30 days, the layout record's cache rule; dropped with the record, on a
  `follow` record and on the clear push). Until the record answers,
  `workspaceChoice` reads the copy, so a new window or a deep link wears its
  workspace's theme at the first render. The copy never makes a row
  editable.
- No choice is a rule, not a write (`defaultScheme`): `job:purdue` is light,
  every other workspace dark. His choice wins over it.
- A place in no workspace is dark with no setting: Chats, Work Chats,
  Settings, Computers, Masters, Today, Overview and every other global page.
- The row is absent where he cannot choose: a given or managed computer
  (refused the layout record, it wears the defaults and writes none), a record not read yet, a key that
  names one window only (`isWindowKey`).
- The old Code and Work themes (`docket.colorScheme`,
  `docket.colorScheme.work`) are dropped at boot, not carried over.

## On every computer

The composer's default model per provider and the favourite models are one
record on every computer (plan one's decision 13): each field with the time
it was chosen, newest wins field by field, so a model chosen on one Mac and a
favourite starred on another both stand. The record still carries the old
Code and Work themes for the phone, which reads them; the desktop no longer
sends or takes them
(`mergeAppearance`, src/shared/appearanceSync.ts).

- **A window.** The save functions stamp a real change
  (lib/appearanceStamps.ts `stampChoice`; `docket.appearanceStamps`).
  lib/appearanceSync.ts, loaded after first paint, sends it to the window's
  own host (`appearance.set`), and at each open of that link takes the host's
  newer fields and gives its own. A value chosen before stamps carries
  `UNSTAMPED_AT`, so the first computer to arrive sets the record and any later
  choice wins. A field that arrives is written to storage and announced as a
  `storage` event, so the composer follows it as it follows another window.
- **A host.** `AppearanceBook` keeps the record in the store (`appearance`) and
  pushes `appearance` to every socket when a field moves; `AppearanceSync`
  sends a change to every open peer link, merges a link's push without sending
  it back, and at link-up takes the other side's newer fields and gives its
  own (src/main/server/remote/appearanceSync.ts). No host is the home, so a
  choice made while the box is away stands here and reaches the box when it is
  back.
- **Who writes.** The giver and an `own` computer. The box refuses
  `appearance.set` from the link of a given or managed computer, or an old full
  key (`writesAppearance`, by the computer's kind); that computer follows the
  box's record and writes none. Its own windows still keep his choice there.
- The setup link no longer seeds themes or models; an older giver's seeds are
  dropped on the parse.

Tests: src/shared/appearanceSync.test.ts, remote/appearanceSync.test.ts,
lib/appearanceSync.dom.test.ts.

## Workspace layout

Tab order, page stars and hidden tabs share one record across the box,
the giver and his own computers. The classic rail keeps its own order.
The One Docket frame starts the store and shares tab order with Pages.
The row writes the full order on a move and each tab’s visibility on Hide
or Show. See [workspace routes](one-docket.md#workspace-routes).

- `src/shared/workspaceLayout.ts` stamps the full order, each page star
  within a workspace, visibility, colour, mascot and light or dark
  (`scheme`: dark, light or system). Newest wins per field. A box older
  than the field drops it on the parse until it is deployed. Its merge
  is a zod-free leaf (`workspaceLayoutMerge.ts`): the first paint folds
  the record, and lib/workspaceScheme.ts loads the schema only to read
  the host's answers (scripts/entryGraph.test.ts).
  The first writable local window imports explicit colours and mascots
  into empty fields at stamp 1. A reset keeps its stamp so the old choice
  stays cleared. Logo paths stay local.
  A project inside a One Docket tab takes its colour from the same
  field of its own entry (`code:<linkId>`). A colour imported at stamp 1
  counts as its Classic colour, not his choice (`Look.classic`), and
  gives way when an earlier project of the tab holds it; with none, the
  tab's projects take defaults no two neighbours share
  (`projectColours`), worked out in the tab shown and, once the record
  is confirmed, from its colours alone. A tile's glyph takes
  `--on-light-tile` or `--on-dark-tile` by the tile's luminance
  (`lightTile`); each has a value per theme. See [the side column](one-docket.md).
  At the same millisecond, a star beats an unstar and hide beats show.
  For order, the greater JSON string wins. Both ends drop unstars and
  show choices more than 90 days behind the record's newest stamp.
  The order, workspace map and link history each hold up to 512 keys, each workspace
  up to 128 page choices. If a merge exceeds a limit, the newest entries
  stay, with lower IDs first for ties. At capacity, the order of merges
  can affect which fields survive. A final exchange makes all copies
  agree on the fields they still hold. It cannot recover a field that
  every copy dropped.
- `src/main/server/remote/workspaceLayoutSync.ts` keeps the record in
  `workspaceLayout`. Hosts use the same peer exchange as themes
  (`remote/preferenceSync.ts`). The local window and a linked host use
  `workspaceLayout.get`, `workspaceLayout.set` and the `workspaceLayout`
  push. Before pruning or merging, each host rejects individual edits
  more than a day ahead of its clock, from windows and links alike.
  The box checks the live giver key or proved own binding on each
  request and push. Phone, read and MCP keys get nothing. Given and
  managed computers get nothing even when they follow themes. On loss
  of access the host drops both the record and its confirmation time and
  clears its windows. On his own computers the Looks option applies.
  Off keeps edits here. Follow takes the box's record and accepts no edits.
- A paired computer saves the time the box confirmed `own` in
  `workspaceLayout.own`, with the box ID and pairing generation.
  **A computer demoted on the box while offline can still read its stored
  copy for up to 30 days after the last ownership confirmation.** Only
  the local window can read it. The host saves the latest time it sees
  on a cached read, even after expiry, and refuses reads if the clock
  goes back below that time. Reads never extend the 30 days. The host
  erases the copy as soon as it learns of the demotion. Writing and
  syncing require fresh confirmation on each launch.
- In `src/renderer/src/oneDocket/features/layout/index.ts`, call
  `workspaceLayout.start()` once on mount and call its return value on
  unmount. Pass `workspaceLayout.subscribe` and `workspaceLayout.getSnapshot`
  to `useSyncExternalStore`. The snapshot has `order`, a `hidden` set,
  `favorites(key, defaults)`, `confirmed` and `follow`. Pages supplies the default IDs.
  Offer edits only when `confirmed` is true and `follow` is false. The first
  host answer or push confirms the window. A clear or stop resets it.
  Pass the full order, including hidden keys, to `setOrder(keys)`. Use
  `star(key, page)`, `unstar(key, page)`, `hide(key)` and `show(key)`.
  The host saves changes. The window holds them in memory and exchanges
  them with its own host at each connection.
- Call `moveKeys(identity.moves, identity.wireHost, identity.groups.keys())`
  with the first complete identity and whenever it changes. The group keys
  distinguish a visible standalone workspace from a missing copy. Keep the
  last link and tab position while the copy is missing.
  Keep temporary `local` and `web` keys in the window until hello supplies a wire key.
  The record remembers the last link for each wire key with a group choice.
  After both identity and the record arrive, the store checks which copies
  left a group while no window was open. A null entry retires the old link
  for 90 days so an older copy cannot restore it. A record saved before
  link history existed needs one view of the link to learn its members.
  The store uses the current link on each read. Unlinking restores choices
  under the one-computer key. Relinking shows them under the new link.
  When a copy leaves a link, it takes the group's latest choices with
  their original times. The store stamps a changed order so the host
  keeps the new keys. `moveSavedOrder` keeps the first position and
  `moveSavedState` merges choices by field.

Run `bun scripts/e2e-workspace-layout.ts` with an optional path to a
catalog dump. Two scratch desktops edit while the scratch box is down.
The proof checks clock skew, link changes and all three records at
reconnect. It also checks that the box denies a given and a managed PC
both reads and writes, sends no push and leaves no layout on the PC.
It restarts the PC with the box down, checks the read-only copy, then checks
that confirmation restores edits and a demotion clears both saved settings.

## Place to theme

A window wears the theme of the workspace it shows.
`src/renderer/src/lib/placeScheme.ts`:

- `placeKey(projectCwd, catalog)` names the workspace at a place in Classic:
  null for Chats, Work Chats and a folder of no workspace (dark); undefined
  while the catalog or the host's wire id cannot say yet, and the window then
  keeps the theme it wears.
- Classic's limit: a repo linked into a job has no job tab there, so it wears
  its own key's choice (`code:…`), not the job's. One Docket shows it inside
  the job's tab, which wears the job's choice.
- `watchPlace()` follows the project store and the workspace catalog in
  Classic. Either can be the late one. The stores call back before React
  commits, so a place and its theme land in one frame.
- One Docket's frame names the workspace on screen instead
  (`showWorkspace(key)`, from a layout effect in oneDocket/frame/Frame.tsx):
  null for Overview, Chats and the global pages. Classic never runs that path
  (lib/oneDocketFence.test.ts).
- Settings, the Inbox, the Outbox, Search, Notes, Accounts and Stats open
  over a place in Classic and move no place, so they change nothing.
- `schemeOf(key)` is the theme: the workspace's choice, else the rule; null
  until the record is read, and the window keeps its boot paint.
- `changeScheme(next)` is the one function that sets `html.theme-light`. A
  choice in the menu, a choice made on another computer (the `workspaceLayout`
  push) and the system turning over all go through `applyPlaceScheme()` to it.
- `placeKind` (code or Work) is still followed for Away; it no longer picks a
  theme.
- `useColorScheme()` reads the class, for a thing that must be told in JS (an
  editor's theme, a frame's document). A colour is never picked with it.

## The dissolve

Where the theme differs, `changeScheme` runs the class change inside
`document.startViewTransition`: the window's picture cross-fades into the new
theme, opacity only, over `--dur-dissolve` (`--dur-slow`, 240 ms) on
`--ease-dissolve` (`ease`: a colour change, not an entrance, so its middle sits
a third of the way in; `--ease-out` is nine tenths done by its third frame and
read as a cut). `html.place-dissolve` is on while it runs and scopes the three
view-transition rules in index.css: the group is timed with the two pictures,
so `finished` comes when the fade he sees ends (the group kept the browser's
250 ms under a 120 ms fade before). No other view transition takes this timing.
The dissolve is a picture over the page and takes no input.

No colour animates on its own (it smears). In place of the old rule on the root
(`html.theme-switching * { transition: none !important }`, which restyled every
element as it went on and again as it came off, and held every transition off
for the whole dissolve), the flip, one style read and `settleColours()` run
together: it finishes every running `CSSTransition` on a colour property (each
`*-color`, the shadows, `fill`, `stroke`, the custom properties) and leaves
opacity, transform and size transitions running. It runs again on each frame
of the dissolve, for a colour an effect moves a frame late. It never reads a
transition's `playState`: on a CSS transition that read flushes style, a whole
restyle a transition (2 s for 2,000 transitions, measured). Proof in real
Chromium, 300 rows and a shadow root, a late effect, a parked block shown after
the flip and an unrelated opacity reveal: every colour at its new value at 25,
50 and 75% of a slowed dissolve, as under the old rule, the reveal still
running, 2,101 transitions finished in 9 to 10 ms
(`.temp-code/plans/nav/kit/proofs/settle-colours-cases.ts`).

Editors and terminals read no style on a flip. Monaco reads both palettes
when it loads and when a tint rewrites the root's inline style; a flip only
names the other theme (`applyEditorTheme`). A terminal's scheme is kept per
theme while the root's inline style is the one it was read under
(`terminalScheme`), so a flip back reads nothing.

The class is set at once, with no dissolve: under reduced motion, in a hidden
window, where the window has no view transitions, at launch, and if the page
refuses the transition. A second change during a dissolve skips the first.
The class is right whatever the dissolve does: the dissolve is only how it
looks. If it ever reads as a flash, pass `instant` and it is gone.

## One picture: `changePlace`

A door that moves the window to a place calls `changePlace(scheme, run)`
with the theme of the place it goes to (`schemeAt`)
(lib/placeScheme.ts; its body, lib/placeChange.ts, is a chunk asked for as
placeScheme loads, off the first paint): the rail's workspace rows (`onSelectProject`, and Work's
pages entering a job through `workEnterPort`), the Chats and Work Chats rows,
and a thread opened in another workspace (`onSelectHistorySession`,
which a notice, Back and Forward and a search hit go through). `run` is the
door's whole synchronous commit: the overlay closing, the workspace, the tab,
the Work view.

- Where the place's theme differs from the one worn, the window's last picture
  is taken first, and `run` lands inside the view transition's callback in one
  React commit (`flushSync`). `changeScheme`, reached from `watchPlace` while
  `carrying` is set, flips the class at once inside it: the old place in its
  theme dissolves into the new place in its own. The new place never shows in
  the old theme, nor the old place in the new one.
- Made at once, with no dissolve: a place of the theme worn, a place whose
  theme cannot be known yet, a window of more than `DISSOLVE_MAX_ELEMENTS` (5,000)
  elements (the dissolve settled later than the plain flip there, on the pair), a hidden window, reduced motion (it still jumps: its 120 ms
  fade waits on a Mac proof), no view transitions, and a second change of theme
  within `QUICK_MS` (300 ms), so a held key or quick presses never queue
  dissolves. A change whose picture is still being taken runs its writes first,
  so writes land in the order he pressed.
- A door called inside another's writes (Back's restore entering a job through `workEnterPort`) rides the outer
  change's picture: `changePlace` under `carrying` runs at once. A page entering a job passes its own view to the
  port (`workEnterPort.get()(path, after)`), so the view lands in the entry's commit and the job's saved view can
  never land over it; the door claims his choice at the press, not inside the callback.
- `run` runs once whatever the browser does; a throw, or a skip before the
  callback, repairs the theme from the place the stores name
  (`applyPlaceScheme(true)`).
- The row he pressed keeps its hover look for the dissolve (`data-hover-held`
  on the row; index.css holds `reveal()`'s and `yields()`'s wrappers,
  `hover-reveal`, `hover-yield`), let go at the end or on a pointer move: the
  view transition takes hover from the page.
- A press during the dissolve ends it (lib/pressThrough.ts, loaded with the
  first dissolve): the hit test is the page's again at once, and a press on a
  navigation row (`[data-nav]`, every rail row) is passed on to it through its
  own `click()`, once, so no drag is armed, if it is a primary mouse press with no modifier (`actsOnPress`; a
  Control-click is a context menu). Any other press only ends it. The idle warm loads the module ahead.
- A change no door wrapped (a push, a choice made in the menu or on another
  computer, a One Docket tab change, the system turning over) still
  dissolves through `changeScheme`.
- Not shipped: the warm (a zero-length transition after launch for the Mac's
  first-dissolve stall) waits on a Mac proof.

## First paint

- The page tells main its theme on every change:
  `window.api.win.setAppearance({ scheme })`, the `appearance:scheme`
  IPC (src/preload/index.ts, src/main/windows.ts), and saves it as the theme
  last worn (`docket.placeScheme`). The web `/ui` has no `window.api`, so
  only the saved theme is kept there.
- Main sets the window's backing colour (`BACKING` in src/main/windowFrame.ts:
  light's is the `sidebar` token), and keeps `{ scheme }` with the window's
  bounds in `window-state.json`.
- The next launch creates the window with that backing and caption ink, and
  puts `?scheme=<scheme>` in its address (`withScheme`). A new window opens in
  the theme of the window it was made from. The page keeps that address in
  step as its workspace changes, so a reload paints the right theme first.
  The capture window is always `?scheme=dark`.
- `src/renderer/public/boot.js` runs before the splash paints: light only
  when the address, else `docket.placeScheme`, says `light`; anything else is
  dark. `boot.dom.test.ts` runs every combination of address, saved theme
  and system.
- So a cold launch paints the workspace he left in its theme. boot.js cannot
  know a new window's or a deep link's workspace (the link arrives after
  load), so the splash wears what the window last wore.
- The theme last worn can differ from the restored tab's: a window closed
  on Overview or a page (dark) reopens on its tab (Purdue, light), and the
  first launch after the change wore no workspace's theme yet. The
  app's first render then flips once, as the splash fades, copy or not: the
  frame names no tab until the workspace list does (~85 ms of dark on the
  box). Saving the restored tab's theme for reopen would end it, but
  `appearance:scheme` carries one theme for both the backing now and the
  reopen, so that needs a second field.
- The splash (src/renderer/index.html) draws its logo as a mask in the
  theme's ink, so it shows in light. Light's ground is `sidebar`, the
  window's own backing (`BACKING.light`), so a light launch steps once,
  from the chrome's gray to the app; its fade is `--dur-fast` on
  `--ease-out`, written out there, and none under reduced motion.
- `nativeTheme.themeSource` stays unset: native menus and dialogs follow the
  system.

## The contrast contract

`src/renderer/src/lib/tokenContrast.test.ts` reads both token blocks of
index.css and checks every pair by tier (text 4.5:1, quiet text 3:1, mark
3:1, edge 1.15:1, field edge 1.4:1, wash 4.5:1, code 4.5:1 with comments at
3:1), in both themes. `TOKEN_CONTRAST_PRINT=1` prints each tier's lowest
pair, the numbers DESIGN.md cites. A failure names the pair and its ratio:
move the value, never the floor. The colour arithmetic is
`lib/colourMath.ts`.

`lib/colourGuard.test.ts` refuses, anywhere in `src/renderer/src`: a `dark:`
utility, a `.theme-light` selector outside the token blocks, black or white
by name, and text set as an opacity of an ink. A value that differs by theme
is a token with a value in each block.

The code palettes are pure modules so the contract can read them:
`lib/intellijTheme.ts` (Monaco), `lib/editorPalette.ts` (CodeMirror),
`lib/terminalPalette.ts` (the sixteen ANSI colours and the contrast floor
xterm holds a program's colours to).

## Dark is held

The owner works in dark while light is built, so no commit changes how dark
looks. Three things hold it:

- **A frozen copy.** `lib/darkHeld.json` is the dark token block and the dark
  code palettes as they were before this work. `lib/darkHeld.test.ts` fails
  if a token in it moves or goes. A token may be added.
- **Tokens with a value per theme**, grouped in index.css under "Held in
  dark". Light has the new look, dark the one it had. In a JS palette
  builder the same thing is a `dark ?` arm.
- **`HELD_IN_DARK`** in tokenContrast.test.ts: each dark pair under its
  floor, at its measured ratio (`ANSI_LIFTED` for the terminal's black and
  bright black).

Every preview's dark shot was compared with the tree before the work, pixel
for pixel (`bun run ui:preview … --shot` in both trees): they match.

To make a dark change he asked for: edit the value, update
`lib/darkHeld.json` in the same commit, drop the pair's `HELD_IN_DARK` row
if it now passes, and say in the commit message that he asked. One at a
time:

| Change | Edit |
| --- | --- |
| The label on a solid accent or red fill reads (2.88:1 and 2.77:1 today) | `--accent-foreground`, `--destructive-foreground` in `:root` to `oklch(0.2 0 0)`, and `#ffffff` for both in light |
| The neutral chart's quieter bars reach 3:1 | `--chart-neutral` 44%, `--chart-neutral-rest` 38%, `--chart-neutral-stale` 55% in `:root` |
| Text is one of the three inks in dark too | each `--ink-*`, `--soft-foreground` and `--near-foreground` in `:root` to what light gives it; then the ladder can go and its users take the ink tokens directly |
| A link is the link blue, not the accent | `--link` in `:root` to `#7dd3fc`; then `--link-color` can go and `useHtmlRenderTheme.ts` read `--link` |
| A diff's context steps back by ink, not opacity | `--diff-context-dim: 1`, `--diff-context-strong: var(--muted-foreground)` in `:root` |
| The Inbox diff reads like the transcript's | `--pr-code-keyword: var(--foreground)`, `--pr-code-type: var(--muted-foreground)` in `:root` |
| A slide sits on the stage ground | `--slide-stage: var(--stage)`, `--slide-stage-inset: 16px` in `:root` |
| An enabled Undo reads apart from a disabled Redo in the format row | `--control-off: 0.3` in `:root` (work-kit's off step, Pin B), then drop it from light's block |
| Mail's date picker shows the chosen day and today; its composer sheet has a shadow; work-kit's corners are rounded | move the `--calendar-*`, `--radius`, `--ring-duration` and `--sheet-shadow` values from light's block to `:root` |
| Monaco's completion list: the muted row, badge letters at 4.5:1 | drop the `dark ?` arms for the suggest widget in `surfaces/monaco/theme.ts`; copy light's `--editor-symbol-*` values to `:root`; `--editor-keyword-name` to `#cf7b36` |
| Monaco's line numbers and ghost text are `faint-foreground` | drop the `dark ?` arms for `faint` and `muted` in `surfaces/monaco/theme.ts` |
| A brand mark that vanishes on the dark menu takes the foreground; Cosmic Admin's mark gets its tile | `MARK_SURFACE.dark` in `lib/addonBrand.ts` to the dark popover's luminance (0.0138); `--mark-tile: var(--matte)` in `:root` |
| The terminal holds a program's colours to 4.5:1, and reads its ground from the pane | `MINIMUM_CONTRAST.dark` to 4.5 and drop `TERMINAL_DARK` (`lib/terminalPalette.ts`, `terminalTheme`) |
| The full editor opens dark from a dark window | send `scheme` always in `work/sheets/host.ts` |
| A waiting task's mark is a lighter, yellower orange than late's red, as in light | `--stage-waiting` in `:root` to a dark value clearly apart from `--destructive` (light has `#d9620b`); tokenContrast.test.ts's waiting-mark case then checks dark too |
| A hover on the chrome is the hovered group's step, lighter than the selected one, as in light | `--chrome-hover` and `--chrome-hover-ghost` in `:root` to `var(--sidebar-group-hover)` |
| A loading bone shows on a card and a popover as it does on the page | `--skeleton` in `:root` to a wash of foreground (light has 8%) |
| A bone on matte is a light wash, as in light | `--skeleton-matte` in `:root` to `color-mix(in srgb, var(--background) 16%, transparent)` |
| A bone on the stage ground is a firmer wash, as in light | `--skeleton-stage` in `:root` to `color-mix(in srgb, var(--foreground) 12%, transparent)` |
| Quieter words on matte read 4.5:1 | nothing: dark's `--matte-muted-foreground` is `muted-foreground`, already 7.3:1 on black; light's own value (`background` 60%) draws the same grey. Held by name only, so a later change to dark's muted ink leaves it alone |
| A video and a picture in a pane play on the stage ground | `--media-ground` in `:root` to `var(--stage)` |
| A read-only field's words step back to muted | `--field-readonly` in `:root` to `var(--muted-foreground)` |
| An unchecked checkbox and radio have an edge at 3:1 | `--check-edge` in `:root` to a foreground mix that reaches it (about 37%), and drop its `HELD_IN_DARK` rows |
| An outline button that stands as a field takes the field's edge | `--outline-field-edge` in `:root` to `var(--input)` |
| An outline button, a select and an attachment hover like a row, not like a selection | `--hover-fill`, `--hover-fill-field` and `--hover-fill-file` in `:root` to `color-mix(in srgb, var(--foreground) 5%, transparent)` |
| The splash and the Windows caption glyphs take the app's own tokens | `--boot-background`, `--boot-foreground` in index.html's `:root`; `SYMBOL.dark` and `BACKING.dark` in `src/main/windowFrame.ts` |

**The one change he asked for in dark: the loading bones** (2026-11-27,
"replace all skeletons across tempcode to use skullet … the full animation
and everything"). What now looks different in dark, and nothing else does:

- A skeleton's shapes. A bone is measured from the screen it stands for: a
  bar from each line's cap height to its baseline, a block at each glyph's
  and field's own box. The hand-drawn blocks (12px bars at set widths) go.
- The sweep. One stream of soft highlights crosses every bone in the window
  (`--skeleton-sheen`, `foreground` at 7%, a new token frozen in
  darkHeld.json). A bone was still.
- The timing. Bones wait 150ms before they show and fade in; content comes
  in over them, row by row; a lazy surface's fallback fades out over the
  surface.

The bone's fill did not move: `--skeleton`, `--skeleton-stage` and
`--skeleton-matte` are the values they were. docs/agents/loading-bones.md
has the rest.

## Palette copies

Each copy of the palette outside index.css is held equal to it by a test.

| Copy | Test |
| --- | --- |
| `BANNER_TOKENS` (src/main/computerBannerPage.ts) | computerBannerPage.test.ts |
| `PAIR_TOKENS` (src/main/server/remote/pairPage.ts), which the add-on OAuth page shares | pairPage.test.ts |
| `src/hosted/form/form.css` | src/hosted/form/tokens.test.ts |
| `DEFAULT_TOKENS` (src/shared/htmlRender.ts) | htmlRender.test.ts |
| The splash's two colours (src/renderer/index.html), light | src/renderer/src/splash.test.ts |
| `SYMBOL.light`, `BACKING.light` (src/main/windowFrame.ts) | windowFrame.test.ts |
| `MARK_SURFACE.light` (lib/addonBrand.ts) | addonBrand.test.ts |

`.temp-code/prototypes/work-workspaces/_kit/kit.css` is a copy for
prototypes; no test holds it.

## What follows the viewer's system, not the window

- Guest and owner hosted pages: `src/hosted/public/scheme.js` sets the light
  class before the stylesheet, and `GuestApp` follows a later change.
- The published form, the pairing page, the add-on OAuth page: a media query.
- The Mac's computer-use banner: `nativeTheme`.
- The phone: its own System, Light, Dark setting.
- The full editor (ONLYOFFICE) opens light from a light window, and follows
  the browser's system otherwise: from the phone, and from a dark window
  while dark is held (docs/agents/work-sheets.md).

## Motion

Settings → Appearance → Motion: Follow this computer (the default), Full or
Reduced, one choice per window origin in localStorage (`docket.motion`,
absent for the default), as the themes are; a choice in one window reaches
the others by the `storage` event. lib/motion.ts holds it: `initMotion`
(main.tsx, the capture page) writes `data-motion="full|reduced"` on `<html>`
and keeps it in step with the choice and with the system's setting; the
slideshow's windows copy it (work/slides/show/places.ts `mirrorLook`).
What reduced means is docs/DESIGN.md "Reduced motion": movement goes, fades
stay, and the marks of work keep moving. The loading bones alone go still,
and their content lands at once. Skullet reads the system's setting itself,
so Full on a computer that asks for reduced motion still draws still bones.

## The phone

The phone keeps its own Code and Work themes (appearance-phone.md): the
desktop no longer writes them, so they stay at the desktop's last value. A
phone follow-up should read each workspace's `scheme` from the layout record
by key, with the same rule (Purdue light, else dark).

Checked in light, not redesigned. One value was fixed (the light
`warningText` and `destructiveText` tints); the rest, 21 rows that come from
Apple's label roles, status words in fill colours and shared values, is
listed for the owner in [appearance-phone.md](appearance-phone.md).

## What only a real window shows

The box cannot show these; their logic is held by tests. They need a look in
`dev:prod` before a release is called good: the dissolve between a dark
workspace and a light one, the launch of a light window on macOS (the backing
behind the page, the splash's masked logo), the title bar's traffic lights
on the light bar, Windows' caption glyphs on the light bar, and Univer's own
popups (the cell editor, the function picker, validation) in light.
