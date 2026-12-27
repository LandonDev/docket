# Design system

This is the standard every renderer change follows. It wins every conflict
with docs/LAYOUT.md, a skill's advice, a library's default or a thread's
brief. `src/renderer/src/components/README.md` is the map from each class of
UI element to the one component that renders it.

## The look, in one paragraph

Claude desktop's transcript inside Cursor's chrome. The chrome is quiet and
dense: 13px type, one gray step between the rail, the content and a floating
layer, hairline borders, no shadows on anything docked. The transcript is
tight: 14px prose on 22px lines in a 768px column, the person's words in a
soft bubble on the right, the model's as plain text on the left, its actions
clumped into one muted 28px line per paragraph whose rows open under it in
one hairline table, 32px a row, with rules between them. Colour means something or is absent: amber when the
person is needed (and on the context meter as a compaction nears, and on
the one fact that what a thread runs has gone quiet past what is normal for
it or never started), red when
something failed, green for lines added, the one
blue accent for links and focus, and a thread's type on its glyph alone.
Motion is short, physical and interruptible;
nothing bounces, glows, slides in from nowhere or stays on screen when it is
done.

## The one standard

Kobra (kobra.systems) on Base UI is the component library. Every button,
field, menu, popover, dialog, sheet, tab, switch, tooltip, list row, empty
state, spinner, skeleton, question card and task list is the
component under `src/renderer/src/components/ui`, adapted once at install
to the tokens below, to `chrome/icons` and to the motion values below.
The README's table is the authority on which component renders which class
of element; nothing is rendered twice by two different things.

What this standard retired is gone: the old drawer, settings shim, rail and
composer action buttons and motion button, the four custom toast stacks
(sonner), the nine spinner builds (`Spinner`), the twenty status-to-colour
maps (`StatusMark`) and every raw button (`Button`, `ItemButton`). ReUI, BeUI
and Beautiful UI are no longer sources; their registries are gone from
components.json. `lib/motionGuard.test.ts`, `lib/colourGuard.test.ts` and
`domTitles.test.ts` keep it that way.

Hand-made and staying so: the transcript's rows and markdown pipeline, the
composer's field, the rail, the tab strip, the editor, the terminal, the
charts (`aliax/charts`, on recharts and the `--chart-1..4` tokens), and
Work's canvas shapes: the canvas pane's tab row and kind bar, the sheet
grid (its formula bar, sheet tabs and chart object), the document editor
(the tracker's block editor, shared), the mail client and the task and
agenda lists (LifeOS's, shared), the Messages view (TempCode's own, on
Mail's frame), the project screens (the tracker's,
shared), the PDF page, the slide stage, the media
viewer, the meeting view, the live browser, the form canvas, the dashboard
page, the compare and History views, the Outbox, Today's page, the
routines' week grid, and a show's two windows (the slideshow and the presenter's view:
the one surface where the content, not the chrome, fills the screen).
They are built from the components above wherever they have a
button, a menu, a field or a status.

## Tokens

The token layer is the top of `src/renderer/src/index.css`. Nothing in
`src/renderer` writes a literal colour, duration or curve; a new value is a
new token, named for its use, added there first.

### Colour

Two themes, one neutral palette: dark (`:root`) and light
(`html.theme-light`). There is no hue, saturation, glass, accent or contrast
setting. Which theme a window wears is "Appearance by place" below; how the
light one is built is "The light theme".

| Token | Use | Dark | Light |
| --- | --- | --- | --- |
| `sidebar` | the rail and the title bar | oklch 0.17 | oklch(0.962 0.004 264) |
| `background` | content | oklch 0.195 | white |
| `card` | a bounded region inside content (a card, a transcript action list, the person's bubble, the composer) | oklch 0.225 | oklch(0.974 0.003 264) |
| `popover` | every floating layer: menu, popover, dialog, sheet, the editors' widgets; not the page reader, which takes `background`, the ground its page paints | oklch 0.24 | white |
| `muted` | a hovered or highlighted row, a track, a key cap | oklch 0.275 | oklch(0.948 0.004 264) |
| `sidebar-group` | a group's resting fill in the chrome (a project card in the workspace column) | oklch 0.213 | oklch(0.948 0.004 264) |
| `sidebar-group-hover` | that group hovered | oklch 0.244 | oklch(0.936 0.005 264) |
| `sidebar-group-selected` | that group selected; and the selected fill of an item on the chrome (a rail row, a thread row, the strip's active tab, a pressed control in the title bar) | `muted` | oklch(0.922 0.006 264) |
| `chrome-hover`, `chrome-hover-ghost` | the hover fill of a row, a tab or a quiet control on the chrome, and of a ghost button there | `foreground` 5%, 7% | `sidebar-group-hover` |
| `skeleton` | a loading bone | `muted` | `foreground` 8% over what it lies on |
| `skeleton-matte` | a loading bone on `matte` (a computer's picture on its way, full screen and the pop-out) | `skeleton` | `background` 16% |
| `skeleton-stage` | a loading bone on `stage` (a picture, a page or a media frame on its way: `on="stage"` on a `Region`) | `skeleton` | `foreground` 12% |
| `skeleton-sheen` | the sweep that crosses the bones (Skullet's highlight, components/bones.css) | `foreground` 7% | `background` 45%: the page's own colour lifting the dark wash |
| `skeleton-matte-sheen` | the sweep on `matte`, where light's bone is already a light wash | `skeleton-sheen` | `background` 14% |
| `matte-muted-foreground` | quieter words on `matte` (a show's "End of show" in the presenter's view) | `muted-foreground` | `background` 60%, on `matte` (7.4:1) |
| `media-ground` | the ground a video or a picture plays on in a pane (the file pane's media, Work's player) | `background` | `stage` |
| `check-edge` | an unchecked checkbox's or radio's edge | `input` | `foreground` 50% (3:1) |
| `outline-field-edge` | the edge of an outline button that stands as a field beside one (`t-raise-field`: a date field beside a select) | `border` | `input` |
| `field-readonly` | a read-only field's words | `foreground` | `muted-foreground` |
| `hover-fill`, `hover-fill-field`, `hover-fill-file` | what an outline button and a linked row, a select's trigger, and an attachment that opens hover to | `muted`, `muted` 60%, `muted` 50% | `foreground` 5%, a row's hover wash |
| `secondary` | the secondary button | oklch 0.29 | oklch(0.935 0.005 264) |
| `border` | every hairline | white 9% | rgb(15 23 42) 10% |
| `input` | a field's border, a switch's off track | white 12% | rgb(15 23 42) 18% |
| `foreground` | text that matters | oklch 0.93 | oklch(0.2 0.012 264) |
| `muted-foreground` | text that supports it | oklch 0.68 | oklch(0.46 0.014 264) |
| `faint-foreground` | text that may be missed: a line number, ghost text, a done task, a diff's context | oklch(0.56 0.006 270) | oklch(0.58 0.012 264) |
| `primary` / `primary-foreground` | the one primary button per surface, a checked box, a switch on | near-white / near-black | oklch(0.21 0.012 264) / white |
| `accent` / `accent-foreground` | focus rings, a selection's edge, the rare call to action | blue 62% / white | hsl(214 88% 44%) / white |
| `link` | a link's words, in prose, a document, a form | `accent` | hsl(214 90% 38%) |
| `warning` | the person is needed; the context meter as a compaction nears | amber | `#92450a` |
| `waiting` | work parked on someone else: a task that waits | orange `#fb923c` | `#b93a0c` |
| `stage-doing`, `stage-waiting`, `stage-done` | a stage of work as a mark on the project screens (a state's glyph, a meter's segment), never a word. Work in hand takes no hue, as a working thread takes none; a waiting mark stays apart from late's red | `muted-foreground`, `waiting`, `success` | `muted-foreground`, `#d9620b` (a mark's 3:1, lighter and yellower than `destructive`), `success` |
| `destructive` / `destructive-foreground` | failed, delete; the label on a solid red button | red / white | `#b91c1c` / white |
| `success` | lines added, passed | green | `#046c4e` |
| `info` | the one informational tint | blue | `#1d4ed8` |

The tooltip is drawn inverted in both themes: `foreground` fill, `background`
text. The dim behind a dialog or a sheet is `scrim` (black at 30% dark, 18%
light). An image's edge is `image-outline`, a 1px outline at 10% (white in
dark, black in light), on a thumbnail, the lightbox, the QR code and avatars.

The status colours (`success`, `warning`, `destructive`, `info`) are text
as often as fills, so each reaches 4.5:1 as small text on `background`,
`sidebar`, `card` and a selected (`muted`) row in both themes; the light
theme's are the darker steps for that (`lib/tokenContrast.test.ts`).

The done bands (`--done-low`, `--done-some`, `--done-most`, `--done-near`)
colour one thing, the fill of a Working row's bar on the master board, by
how far through its work the thread is: red under 25%, orange to 49, yellow
to 74, green from 75 (Landon, 2026-12-08: "I want the percent done progress
bar to be colored red orange yellow green based on amount done";
master/rowBody.ts `doneBand`). Four bands and no gradient. A fill is seen,
never read, so each reaches 3:1 on the bar's track (`muted`), `background`
and `card` in both themes and stands a clear step of hue from the next
(`lib/tokenContrast.test.ts`). Dark's are the status hues; light has fills
of its own, since its status colours are text-grade and its red and orange
read as one. The colour is the fill's alone: the percent beside it and the
tally under it keep their ink, so the row reads by place and weight, and
amber as text still means he is needed. A thread that is not at work keeps
the muted fill.

The chart tokens (`--chart-1..4`, aliax/charts) colour thin marks, so each
reaches 3:1 on `background` and `card` in both themes
(`lib/tokenContrast.test.ts`). Colour follows the entity, never its rank: a
provider keeps its slot on every chart (Claude `chart-1`, Codex `chart-2`),
a model takes one of its provider's slots by its family, never by its
output rank (`chart-1` or `chart-3` for Claude: Opus and Haiku the first,
Fable and Sonnet the second; `chart-2` or `chart-4` for Codex: Sol the
first, the other lines the second; `modelSlot` in aliax/charts/palette.ts),
and a model whose slot a bigger one holds, or anything past them, folds
into Other in `muted-foreground`. One series that counts both providers
(Top projects, Tools used, Cache hit rate, the Busiest hours ramp) is the
neutral `NEUTRAL_SERIES`, the foreground mixed 60% into the page, never a
provider's colour.
Every chart and the heatmap read a hover out the same way
(`ChartTooltipContent`: the popover's fill, `rounded-xl`, 12px inset), and
their ticks are 12px.

The `sidebar-group` steps are a container's resting surface, never an
item's: a thread row stays bare at rest in every list. An item on the
chrome shares only the far steps: it hovers on `chrome-hover` and is
selected on `sidebar-group-selected`, and the hover always lies between the
sidebar and the selected step (`lib/sidebarGroup.test.ts`), so hovering a
neighbour never looks more chosen than the chosen one. They are opaque steps away from
`sidebar`, each at least 0.01 of OKLab L past the one before and the
selected step the farthest (`lib/sidebarGroup.test.ts`), with both inks at
4.5:1 on each (`lib/tokenContrast.test.ts`). Light's ladder runs 0.948, 0.936, 0.922: the
status colours are the darker steps that still reach 4.5:1 as text on the
selected one, the info blue among them.

### The light theme

Light is a theme of its own, not dark turned over. Its rules:

- **Ground.** Content and every floating layer are white. Chrome and the
  regions inside content step down from white: `card` 0.974, `sidebar`
  0.962, `muted` and a group 0.948, the hovered group 0.936, the selected
  one 0.922, all at hue 264, the dark theme's own. In dark a nearer surface
  is lighter; in light a floating layer is white with `shadow-overlay` and
  the hairline, and a docked one is a gray step with no shadow. A sheet's
  cells, a document, an editor and a PDF's page are white already, so a
  canvas sits in the content with no seam.
- **One declaration, two values.** A value that differs by theme is a token
  with a value in each block of index.css. A component never asks which
  theme is on: no `dark:` utility, no `.theme-light` selector outside the
  token blocks, no `useColorScheme` to pick a colour
  (`lib/colourGuard.test.ts`). The hook is for a thing that must be told in
  JS: an editor's theme, a frame's document.
- **Selected is darker than hovered, and neither is a card at rest.** In
  light `muted` (0.948) is a resting card's fill, so on the chrome a selected
  row, tab or pressed control takes the groups' selected step (0.922) and a
  hover the hovered step (0.936): rest, hover, selected, in that order. Off
  the chrome a part with an edge of its own (an outline button, a select, an
  attachment) hovers on a row's wash (`hover-fill`, `foreground` 5%), never
  on `muted`, which there would read as chosen.
- **What only has an edge keeps it.** A bone is a wash of `foreground`
  (`skeleton`), so it shows on the rail and on a card as on the page
  (1.15:1 at least); an unchecked box or radio has a 3:1 edge (`check-edge`).
- **Three inks.** `foreground`, `muted-foreground` and `faint-foreground`.
  Text is never an opacity of `foreground`: a mix that reads on dark falls
  under 3:1 on white. Opacities of `foreground` are for fills and edges.
- **Links are `link`**, never `accent`: the accent is tuned to carry white
  text and a 3:1 ring, a link to read at 4.5:1 on every surface.
- **A solid fill names its ink.** `primary`, `destructive` and `accent`
  each have a `-foreground`; nothing writes white on a status colour.
- **A picture keeps its own colours** ("Canvas tints"): paper is white in
  both themes, a video's matte is black in both.

The contrast contract, held for both themes by `lib/tokenContrast.test.ts`
from the values in index.css (the status and chart contrast tests fold into
it; `sidebarGroup` keeps the order of its steps and `typeTint` its hue
distances):

| Tier | What | Floor | On |
| --- | --- | --- | --- |
| text | `foreground`, `muted-foreground`, `link`, the four status colours, the composer's skill and mention ink, each `-foreground` on its fill, the tooltip's pair | 4.5:1 | `background`, `sidebar`, `card`, `popover`, `muted`, `secondary` and the three `sidebar-group` steps (a `-foreground` on its own fill only; skill and mention ink on `background`, `card` and `popover`, where they are typed) |
| quiet text | `faint-foreground` | 3:1 | the same surfaces |
| mark | `accent` as a ring, the type tints, `chart-1..4`, the three `chart-neutral` steps, a glyph in a status colour | 3:1 | the surfaces it is drawn on |
| edge | `border`, `skeleton`; `input` | 1.15:1; 1.4:1 | `background`, `sidebar`, `card`; `background`, `card` |
| control edge | `check-edge` | 3:1 | `background`, `popover`, `card`, `sidebar` |
| wash | `foreground` over each canvas tint laid on `background` and `card` | 4.5:1 | the mixed colour |
| code | every ink of the editor's two syntax themes, CodeMirror's two tables and the terminal's sixteen colours per theme; a completion kind's name; the letter on a kind's badge | 4.5:1 (a comment and a line number 3:1) | the editor's and the terminal's ground; the popover and the highlighted row; the badge's fill |

Named exceptions, each recorded in the test with its measured ratio so a
change to one is seen: the eight presence hues and their label inks (the
shared editor's, one value in both themes), the six sector dots (LifeOS's,
never the only cue: the sector's name is beside each), the runner's
coin and star, and a field's border on the rail (1.37:1 in dark).

**Dark is held.** The owner works in dark while light is built, so dark
keeps every value it had, and no commit changes how it looks.
`lib/darkHeld.test.ts` compares the dark token block and the dark code
palettes with a frozen copy (`lib/darkHeld.json`): a dark value moves only
when he asks, and that file moves with it. Where the contract finds a dark
pair under its floor, the test records it (`HELD_IN_DARK`, and
`ANSI_LIFTED` for the terminal's black and bright black) and leaves it:
white on dark's accent (2.88:1) and on its red (2.77:1), the neutral
chart's two quieter steps (2.42:1 and 1.85:1), the white letter on seven of
Monaco's completion badges, and the lowest steps of dark's text ladder.
He asked for one change in dark, the loading bones: their shapes, their
sweep and their reveal are Skullet's in both themes ("Loading and empty
states"), on the fill dark already had; docs/agents/appearance.md lists
exactly what differs.

A look that light changes and dark keeps is a token with a value per
theme, grouped in index.css under "Held in dark":

- Text. In dark, quieter text is still a mix of `foreground`, as it was: a
  ladder of tokens named for the share (`ink-35` to `ink-55`,
  `ink-muted-60`, `soft-foreground` at 70%, `near-foreground` at 80%). In
  light each is one of the three inks, which is the rule above.
- A link is the accent in dark; an agent page's link keeps its sky blue
  there (`link-color`).
- A diff's context line is dimmed in dark and steps back by ink in light.
  The Inbox's pull request diff draws the transcript's `DiffBody`, so its
  code takes the transcript's inks in both themes; `--pr-code-keyword` and
  `--pr-code-type` (once its green keywords and amber type names in dark)
  are held but drawn by nothing.
- A slide's ground is the bare canvas in dark and `stage` with a 16px inset
  in light; a raster add-on mark's tile is clear in dark.
- The names work-kit reads and TempCode never defined (the date picker's
  colours, its one radius, its ring duration, its floating sheet's shadow)
  have a value in light and none in dark.
- A hover on the chrome is a wash of `foreground` in dark (5%, a ghost
  button 7%) and the hovered group's step in light; a bone is `muted` in
  dark; an unchecked box's edge is the field's hairline in dark (1.37:1 to
  1.45:1, recorded); an outline button, a select's trigger and an attachment
  hover on `muted` (whole, 60% and 50%) in dark.
- Monaco's completion list keeps IDEA's row and badge fills in dark and
  takes the muted row and darker fills in light; the terminal keeps its
  dark theme's four values and holds a program's colours to 4.5:1 only on
  the light pane; a brand mark's colour is judged only on the light menu;
  the full editor follows the browser's system from a dark window.

Each is his to change in dark: `docs/agents/appearance.md` lists the one
edit that flips it.

What draws with its own theme takes it from the tokens or carries a table
per theme, and follows a change live:

| Surface | Source | On a change |
| --- | --- | --- |
| Monaco | Darcula and IntelliJ Light (`lib/intellijTheme.ts`), the chrome read from the tokens (`surfaces/monaco/theme.ts`), the completion kinds from `--editor-*`, a value per theme | re-themed in place |
| CodeMirror | `surfaces/editorChrome.ts`: the tokens, and a highlight table per theme (`lib/editorPalette.ts`) | compartment reconfigured |
| The terminal and Dev Console | `lib/terminalPalette.ts` and `surfaces/TerminalView.tsx`: sixteen colours per theme, the pane's own ground as xterm's background, `minimumContrastRatio` 4.5 on the light pane | theme and floor assigned |
| Transcript code | two inks (`foreground`, `muted-foreground`) by CSS variable; Mermaid's own light and dark | CSS; Mermaid redraws |
| The sheet (Univer) | the tokens, read on the grid's container (work-kit `sheet/grid/theme.ts`) | repainted |
| The document (BlockNote) | the tokens through work-kit's `--bn-*` map, the scheme passed as a prop | prop |
| Mail's frames | a designed mail on white paper in both themes; a plain one in the host's inks, set on the frame's root from outside, with a sender's colour moved only when it would not read | tokens set again, the frame kept |
| The ONLYOFFICE editor | the window's scheme when it opens | not live |
| An agent's HTML page | the app's own token values, sent as the frame variables (`htmlRenderTheme`, `src/shared/htmlRender.ts`) over the page's built-in pair; a kit page's parts and a free page's bare tags take them (docs/agents/pages.md) | posted to the frame |
| Guest, form and pairing pages, the Mac's computer banner | the viewer's system; their palettes are copies held equal to index.css by test | media query |

### Appearance by place

Light or dark is each workspace's own choice: Light, Dark or System under
Appearance in the workspace's menu, the menu already about that workspace
(One Docket's tab menu; Classic's workspace ⋯ menu). One quiet row, no words
beside it, nowhere else. It is kept by workspace key in the workspace layout
record, so it is the same on every computer (`lib/workspaceScheme.ts`). A
workspace with no choice is dark; Purdue's job is light. A place in no
workspace (Chats, Overview, Settings, Computers, Masters, Today, every
global page) is dark and has no setting.

A window wears the theme of the workspace it shows: the one selected in
Classic's rail (`placeKey`, `lib/placeScheme.ts`), or One Docket's tab
(`showWorkspace`). In Classic a page opened over a place (Settings, Inbox,
Outbox, Search, Notes, Accounts, Stats) keeps that place's theme, so a
glance at one never changes the window. Each window has its own place and so
its own theme.

The place changes at once, as it always has; where its theme differs, the
theme dissolves in over it: one dissolve of the whole window,
`--dur-dissolve` on `--ease-dissolve`, opacity only, made by a view
transition round the class change alone. The old place never shows in the
new theme. A colour never animates on its own, which smears: the colour
transitions a flip starts are finished as it lands (`settleColours`), and
every other transition runs on. The place and its theme land in one
picture (`changePlace`): the old place in its own theme dissolves into the new
place in its own. Only a change of theme dissolves; every other move (a
workspace of the same theme, a thread, a view, a page, Back and Forward) is at
once. A second change of theme within 300ms is at once too, as is one in a window of more than 5,000 elements. The row he pressed
keeps its hover look through the dissolve, and a press during it ends it,
landing on the rail row under it; a key goes where focus is, as always.
Reduced motion jumps. The window's
native backing colour and its first paint at launch take the theme the
window last wore (`appearance:scheme`, kept with the window's geometry), so
nothing flashes dark behind a light window.

### Type tints

A thread's type has one colour, and only its glyph takes it: never a title,
a label, a fill or a border. `TypeGlyph` (surfaces/threads/TypeGlyph.tsx) is
the one thing that draws a type's glyph, and a menu row naming a type uses
`THREAD_MENU_ICONS`. The tints are v1.0.303's, held as literals so a status
colour's retune never moves a type.

| Token | Type | Dark | Light |
| --- | --- | --- | --- |
| `type-chat` | chat | `#60a5fa` | `#2563eb` |
| `type-planning` | plan | `#a78bfa` | `#7c3aed` |
| `type-project-plan` | project plan | planning's | planning's |
| `type-implementation` | implementation | `#34d399` | `#04875f` |
| `type-orchestration` | orchestration | `#cedd59` | `#7d6700` |
| `type-research` | research | `#22d3ee` | `#0784a3` |
| `type-prototype` | prototype | `#f06ad0` | `#b5179e` |

Orchestration was amber at v1.0.303, the same amber as Needs you; it now
sits 31° (dark) and 44° (light) of OKLCH hue from `warning`. The rule, held
by `lib/tokenContrast.test.ts` and `lib/typeTint.test.ts`: each tint reaches
3:1 (the non-text bar) on every surface in both themes, and stands at
least 30° of OKLCH hue from `warning` and `destructive`. On the selected
group step light implementation (3.60) and research (3.45) are under 4.5:1,
which is why no text may take a type tint. A glyph is always tinted, on an active chip or
an idle one; a row's own dimming (offline, disabled) dims it with the row,
and it never brightens to mean active. In One Docket's side column rest is
such a dimming: a resting thread's title is `muted-foreground`, and its
glyph, the type's or a master's star, takes the same ink.

Opacities on `foreground` are the hover vocabulary: `/5` a hovered row,
`/7` a hovered ghost button, `/12` a pressed one. Status colours never fill
a surface above `/10`, with one exception: the window's Close off macOS
(chrome/WindowControls.tsx, Linux and the web /ui) fills solid
`destructive` on hover, as every Windows and Linux window's close does; the
platform's convention outranks ours there.

### File kind tints

A file's kind has one colour, and only its glyph takes it, in the Files
place's rows, tiles and file headers, and on a template's tile, which is a
file's tile (the Templates view and New from a template). `KindGlyph`
(work/files/KindGlyph.tsx) draws it. Never a row's fill, a chip, text or a border, and never on a canvas
tab row or the sidebar's place rows: there the glyph is `muted-foreground`.

| Token | Kind | Dark | Light |
| --- | --- | --- | --- |
| `kind-doc` | document | oklch(0.72 0.13 258) | oklch(0.52 0.16 258) |
| `kind-sheet` | sheet | oklch(0.76 0.14 155) | oklch(0.53 0.13 155) |
| `kind-slides` | deck | oklch(0.74 0.13 300) | oklch(0.52 0.17 300) |
| `kind-pdf` | PDF | oklch(0.74 0.13 348) | oklch(0.54 0.17 348) |
| `kind-image` | picture | oklch(0.77 0.11 192) | oklch(0.54 0.09 192) |
| `kind-video` | video | oklch(0.74 0.11 225) | oklch(0.53 0.1 225) |
| `kind-audio` | audio | oklch(0.8 0.14 125) | oklch(0.55 0.13 125) |
| `kind-text` | text | oklch(0.76 0.015 270) | oklch(0.5 0.012 270) |
| `kind-folder` | folder | oklch(0.78 0.035 250) | oklch(0.48 0.035 250) |

A sheet's glyph is the XLS page (`Xls01Icon`, `Table` in work/icons.tsx),
the pair of the document's DOC page, everywhere Work shows a sheet; Insert's
table keeps the table glyph (`TableInsert`).

Archive and other have no tint: they stay `muted-foreground`. Text and
folder are near neutral (chroma under 0.04): plain text needs no hue, and a
folder holds files of every kind, so it must not look like one of them.

Three rules hold in both themes. Each tint stands at least 30° of OKLCH hue
from `warning` and `destructive`, since amber means the person is needed and
red means failed or delete; a near-neutral tint reads as no hue and is exempt.
Each reaches 3:1 on `background`, `card`, `popover`, `sidebar`, a selected
row (`muted`) and each of those hovered (`foreground` 5%). And no two of the
seven with a hue stand within 20° of each other.

So a PDF is not red and a deck is not orange here, as they are in Office: both
would read as a failure or as Needs you. A PDF is rose, 34° from dark's red, and
a deck is violet. Documents are blue, sheets green, pictures teal and video a
sky blue. `lib/kindTint.test.ts` holds the rules and the nine names;
`lib/tokenContrast.test.ts` counts the tints among its marks.

### Canvas tints

Work's canvas (the pane beside a thread, "The canvas pane") marks content
with these. Each is mixed from a token above, so one declaration follows
both themes, unless the table gives two values.

| Token | Use | Value |
| --- | --- | --- |
| `add-bg` | a change waiting on the person: added words, a filled cell, a suggested task | `success` 14% |
| `add-bg-soft` | a sheet's cells just after the agent wrote them | `success` 8% |
| `del-bg` | words or cells a change would remove (struck through, in `soft-foreground`) | `destructive` 12% |
| `sel-bg` | a selection the person made that an Ask or a comment will take; the current find hit, with the accent line | `accent` 22% |
| `diff-gap` | the blank that holds a missing side's place in a compare | `foreground` 4% |
| `border-strong` | a sheet's frozen-pane line | `foreground` 24% |
| `find-hit` | a find hit in a canvas that is not the current one | `foreground` 14% |
| `comment`, `comment-hot`, `comment-line` | a comment's words in a document: rest, open or hovered, and its 1.5px underline | `foreground` 8%, 14%; `muted-foreground` 50% |
| `bone` | the document editor's loading lines | `foreground` 9% dark, 7% light |
| `track` | any timeline's track | `foreground` 14% |
| `wave` | a recording's wave; the part played is `foreground` | `muted-foreground` 55% |
| `run-dot` | a routine's planned run in the week grid | `foreground` 55% |
| `stage` | the ground under a picture: an image, a PDF's sheets, a slide | `sidebar` |
| `present-bar` | the bar over a slideshow, on the deck and never on the app ("The show") | dark `popover` 94%, in both themes |
| `sel-line-dark-pic` | a picked shape's outline and handle edges on a slide ("The slide editor") | `hsl(211 92% 62%)`, in both themes |
| `chart-neutral` | a form's answer bars | `foreground` 30% dark, 54% light |
| `chart-neutral-rest` | a dashboard's bars beside the current one, which is `foreground` | `foreground` 22% dark, 48% light |
| `chart-neutral-stale` | that current bar while the figures are stale | `foreground` 40% dark, 65% light |

A comment is never amber: amber means the person is needed. A change
never takes a bar or an edge; it is the tint alone. The current change
in a compare is a 1px `foreground` 40% outline, written in place, with no
token of its own.

A picture keeps its own colours in both themes: a PDF's page, a slide, a
video frame, a website. A tint laid on a picture takes the theme the
picture is in, so it reads the same in a dark app. Paper (a PDF or a
document's page drawn as one) is `paper` (white) with `paper-ink`
(`#1f2430`) and takes the light theme's values: `add-bg-paper` (light
success 16%), `del-bg-paper` (light destructive 13%), `sel-bg-paper` (light
accent 22%), `find-bg-paper` (light accent 11%) and
`find-bg-paper-current` (34%). A dark picture (a dark slide) takes the dark
theme's: `add-bg-dark-pic` (dark success 26%), `del-bg-dark-pic` (dark
destructive 22%) and `sel-bg-dark-pic` (dark accent 30%). These are
literals on purpose. A picture sits on `image-outline` and is never themed.

Presence is one hue per other person or agent in a document or a sheet:
`presence-1` to `presence-8`, the shared editor's eight cursor hues in its
order (blue `#3b82f6`, purple `#8b5cf6`, green `#22c55e`, red `#ef4444`,
orange `#f97316`, teal `#14b8a6`, yellow `#eab308`, moss `#84cc16`), one
value in both themes, so a person wears one colour in TempCode and in the
tracker. `presence-ink-1` to `presence-ink-8` set a name label's text:
white on blue, purple and red, near-black on the rest. A hue marks a caret,
a cell's 2px outline, the name label on it and the person's avatar ring,
never a fill on content, so it cannot read as a change. The agent's caret
takes a hue too, its label named for its thread.

An agent at work in a file wears presence too. In a sheet it is the 2px
outline on the cells it last wrote, its thread's title on the outline's
right edge (11px medium, the label's own cut at 160px), drawn while it is
at work there; in its own subagent's view the outline keeps its hue and
drops the label, since the view's head names it. Agents' hues are distinct
among everyone in the file and never `presence-4` or `presence-7`, which
sit too near failed's red and needs-you's amber. What an agent just wrote
is tinted `add-bg-soft` under every review mark: it appears at once, holds
`--dur-written-hold` (1.6s) and fades over `--dur-written-fade` (0.6s),
`WRITTEN` in lib/ease.ts. A sheet's grid draws on a canvas that takes no
fade, so there the tint goes when the fade would end. In a document the
tint lies over the top-level block a write landed in; there is no agent
caret in a document. An outline moves at once and never travels.

A sector's mark is LifeOS's: one 8px dot in a 16px slot, drawn only where
sectors mix (the rail's Work rows, the Outbox's groups, a grant list, the
settings list), never a chip, a tinted name or a coloured edge. The six
hues are the dot's alone, a value per theme: cosmic oklch(0.72 0.11 285)
dark, oklch(0.6 0.12 285) light; hypixel 0.74 0.11 40, 0.64 0.12 40;
purdue 0.78 0.1 85, 0.7 0.11 85; ref 0.72 0.09 155, 0.62 0.1 155; unify
0.72 0.09 235, 0.6 0.1 235; life 0.72 0.1 350, 0.62 0.11 350. They are
`--sector-cosmic` and so on, defined with the sectors themselves. An
unlinked workspace's dot is a 1.5px `muted-foreground` ring.

A canvas chart of one series is the neutral (a sheet's own charts are
not: they wear the file's theme, "Work editors"), never a provider's
`chart-1..4`, with no legend; those come in only when a chart compares
entities (two clients, sent against paid), and colour then follows the
entity. A dashboard has no hero tiles, card grids, sparklines, rings or
rainbows.

### Type scale

| Size | Where |
| --- | --- |
| 11px | a key cap, a group label in a menu |
| 12px | secondary lines in the chrome, descriptions under a title, status words, a count in a row's status line |
| 13px | the chrome's default: rows, menus, buttons, fields, tabs, settings, an Item's title, a tooltip (regular, 20px lines); the transcript's action, thinking, notice and closing lines (20px lines in 28px rows, 32px in an open group's table) and their counts (`+46 −3`) |
| 14px | dialog and panel body text (22px lines); the transcript's prose, the person's bubble, a question's prompt and the composer's field (22px lines); a split view's header title (a board's, a plan's, a research thread's: semibold foreground over its 13px rows, its state line 12px muted 2px under it on the title's edge, both truncating, `ViewHeader` in surfaces/threads/SplitShell.tsx) |
| 15px | an h2 in the model's prose; a document's body (a plan, a board's plan, a report: 15/24, its h3 15/24 medium) |
| 16px | a title: a dialog's, a sheet's, a page's, an inbox item's, a note's, a report's, an agent's (semibold on 24px lines at -0.01em, one recipe, `lib/typeScaleGuard.test.ts`); an h1 in the model's prose; a document's h2 |
| 18px | a document's h1 (26px lines, -0.01em) |
| 20px | one place: the number in a page's score cell (the house kit's `scores`, 28px lines, semibold, -0.01em), the look he picked for pages (docs/agents/pages.md) |
| 40px, 28px | a review's figure: each reviewer's score in a thread's Review section (oneDocket/features/reviews/ReviewSection.tsx), semibold, tabular, -0.02em; 40/44 for one or two reviewers, 28/32 for three or four; a reviewer with no score holds an em dash at the same size, its state on the 12px line under it |

Work's canvases keep this scale. A document (the shared editor, a
meeting's notes, one compare column) is 15/24 body in a 672px measure,
title 18/26 semibold, Heading 1 16/24 semibold, Heading 2 15/24 medium,
Heading 3 15/24 medium muted, tables 14/20 with a 600 head on `muted`,
inline code 14px mono on `muted`; side-by-side compare columns step down
to 14/22 with tables at 13. A form's title is 18/26 semibold, a question
14/20 medium, its description 14/22 muted, a section 16/24 semibold. A
sheet's cells are 13/20 in 28px rows, its column letters and row numbers
12px muted tabular and centred on `sidebar` in a 24px letter row, numbers
right-aligned and tabular, the formula bar 13px with a 12px reference box,
sheet tabs 12px in a 28px row. A presence label is 11px medium. A
dashboard's figure takes the title recipe (16/24 semibold, -0.01em,
tabular) and is never bigger; its label is 12px muted, a section heading
13 semibold, a question 14 medium. A meeting's turn is a 13/20 medium name
on the head's left edge, its minute 12px muted tabular on the head's right
edge, its words 14/22. A media list row's time is 12/20 tabular, the transport's 13/20
tabular. Strip, tile and thumbnail numbers are 11 or 12px tabular muted.
A recording's times read m:ss under an hour and h:mm:ss from an hour up.
Shared LifeOS screens take this scale: a mail's subject and the lead task
are the 16px title, rows 13px with 12px second lines, a mail's body 14/22.
Nothing inside a PDF's page or a slide is ours: the picture keeps its own
type. work-kit's two named steps map here: `text-lead` is 15/24,
`text-sheet-title` the 16/24 title.

`text-xs` is the one class for 12px; `lib/typeScaleGuard.test.ts` refuses
the literal `text-[12px]` throughout renderer source, and under
src/renderer/src/work any literal size but 11, 13 and 15 and anything above
`text-lg` ("Work's sizes are on the scale"; the clicker, a phone page, is
its one exception).

Weight and colour make the hierarchy, not size jumps: a title is `font-medium`
foreground, its detail `muted-foreground` at the next size down. Code is the
mono face one size below its surroundings. Tracking: `-0.01em` from 16px
up, none below. Numbers in tables and tallies are `tabular-nums`. File headers, approval
previews and implementation tallies use changeRows' `Counts`: sans at the
line's size, 4px between values, sharing the transcript's numeric renderer: 13px
beside a 13px name (a Changes row, a board's change row, a pass row), 12px on a
12px line (a hunk). A clock
time has one form, `clockTime` (lib/duration.ts): the locale's hour and
minute, 12-hour with AM/PM where it writes it so ("Landed 12:08 PM",
"Finished 2:02 PM"), never a hand-padded "14:02"; `tabular-nums` where it
sits in a column. Where a time can be another day's (the Computer
section's group headings, its "As it was at" lines and a step's time in
its facts: the journal keeps 90 days) it names its day, `dayTime`:
"2:02 PM" today, "Mon 2:02 PM" within the week, "Nov 3, 2:02 PM" before.
A time he sets is a `TimeField` (components/ui/time-field.tsx), never
`<Input type="time">`, which writes "06:00 PM" beside Chromium's clock
glyph: a text field that shows the same form ("6:00 PM", tabular), reads
what he types on Enter or when he leaves it ("6", "6p", "18:00",
"6:30 pm"; an hour with no AM or PM is the 24-hour clock's), and gives
words that are no time the last time back. A press, ↓ or typing drops the
quarter hours under it in the popover's list, those that begin with what
he typed, matched against the time itself, not its words ("6p" is 6:00 to
6:45 PM on either clock; bare digits are his clock's hour: "18" on a
24-hour one), the set one ticked with a muted check and in view. Its value is
a time input's own ("18:00", "" for none), beside `DateField`'s. New
event's From and To, Clash's, a routine's At and New task's Time are all
this field. A task's due date is a day alone unless it was set with a
time: New task puts Time (120px, "No time", off until a day is set)
beside Due on one row (`DueFields`), and a project task's due calendar
holds the same field under its month. A due is worded as it was set
(work-kit's `formatTaskDue`): "Today", "Fri", "Dec 12" for a day, never
"9:00 AM"; "3:30 PM" today and "Fri, 3:30 PM" after with a time. A day
is late, and red, only once it is over.

### Spacing

The 4px grid. Inside a row: 8px between glyph and label, 12px horizontal
padding, rows 28px tall in menus, dense lists (search results among
them: one line each) and `RailRow` (the rail, whose workspace rows sit
4px apart on `sidebar-group`, and the settings list), 32px for the thread rows of the workspace
column's Chats and Archived folds and 28px for the rows nested under them.
A project card in that column sits on `sidebar-group`: a 20px name line, a
16px branch line 2px under it, 24px read-only thread lines, and cards sit 4px
apart. The Chats and Archived folds under the cards start 16px below them, a
new group. Every menu, context menu and
select row takes its box from `MENU_ROW` (components/ui/menu-row.ts,
exported by dropdown-menu.tsx). Between groups in a panel or page: 16px; between sections: 24px.
A panel's inset is 12px; a dialog's 20px. Never a value off the grid.
As a bar narrows, the least fact gives way first, and whole: a name the
place already says elsewhere goes rather than stand cut to a stub ("Age…"),
and a press that goes keeps its way in (an icon with its tip, or the menu).

### Radius ladder

`sm` 4px a key cap, a checkbox; `md` 6px a row's hover, a small button;
`lg` 8px a button, a field, a menu row, a card inside content;
`xl` 12px a popover, a card that stands alone, the composer; `2xl` 16px a
dialog, a sheet; `full` a switch, an avatar, a pill. Nested radii are
concentric: the inner radius is the outer minus the padding.

### Shadow

`shadow-overlay` on floating layers only: a menu, a popover, a dialog, a
sheet, a toast, the find bar, the jump-to-latest button, the `/` and `@`
popover and the editors' widgets (CodeMirror's tooltip and autocomplete,
Monaco's suggest, hover and usages, each on the popover's fill, hairline and
12px radius). Docked chrome and cards have no shadow, the segmented control's
pill included; their depth is the gray step and the hairline
(`lib/depthGuard.test.ts`). A scroller cut at an edge (the file tabs, the dock
bar, the rail's list over its foot) fades that edge over 24px (`useOverflowEdges`) instead of a hard stop. The one exception is a raised button (`default`, `secondary`,
`destructive`): it carries its own stack, a lip, an edge and a soft drop
(`--raise-primary`, `--raise-secondary`, `--raise-destructive`, with their
`-lit` and `-lifted` steps, a value per theme), on a fill layer behind its
label (`.t-raise` in index.css). A raised button never sits inside an
`overflow-hidden` box that would clip its drop; a clip the content needs
goes on an inner span.

### Scrollbar

`--scrollbar-thumb` (foreground at 20%), `--scrollbar-thumb-hover` (32%)
and `--scrollbar-thumb-active` (40%) colour the pill; `--scrollbar-size`
(10px) is the strip; `--scrollbar-inset` (0) is the track's end margin, set
to its radius by a rounded scroller. They follow `--foreground` into the
light theme. "Scrolling" has the rule.

### Reduced motion

Reduced is fewer and gentler, never none. Movement goes: a slide, a rise, a
scale, a glide, a spring, a smooth scroll becomes a fade over `--dur-fast`, a
step or nothing. Fades and colour changes stay. The marks that say work is
going on keep moving whatever the setting: the spinner turns, the working
mark's dots gather and part, the shimmer crosses its words, and streamed text
fades in word by word as it arrives (only its 4px rise goes). A still screen
cannot say the app is working. The loading bones are the one exception, by
the owner's word: reduced, they stand still and their content lands at once
(`--skullet-animation: none`; `still` in components/bonesEngine.tsx).

The rule is one place, lib/motion.ts. Settings → Appearance → Motion is
Follow this computer (the default), Full or Reduced, kept per window origin
as the themes are. Follow this computer reads the system's reduce-motion
setting, which Windows turns on whenever its animation effects are off (a
managed PC, a remote session, a VM; the 1.0.377 Windows build went still on
one). `initMotion` writes the answer on `<html data-motion="full|reduced">`;
a stylesheet's reduced rules sit under `:where([data-motion="reduced"])`,
Tailwind's `motion-reduce:` and `motion-safe:` read the same attribute
(index.css), and scripts ask `reducedMotion()` or `useReducedMotion()` from
lib/motion.ts, never `matchMedia` or motion's own hook. lib/motionRule.test.ts
refuses a reader of the media query anywhere else, a blanket
`animation: none` or `transition: none` under reduced motion, a stop on a mark
of work, and a keyframe animation stopped without its fade unless it is
listed with what still moves. work-kit's own stylesheets and scripts still
read the media query: they follow the computer, not the app's choice.

### Motion tokens

CSS `--dur-hover` 60ms (a button's hover fill; a menu row highlights at once), `--dur-fast`
120ms (press, every exit, every reduced-motion fade), `--dur-base` 180ms (menu and popover entrances; folds),
`--dur-slow` 240ms (dialog and panel entrances), `--dur-drawer` 300ms (a
sheet). A theme's dissolve is `--dur-dissolve` (`--dur-slow`) on
`--ease-dissolve` (`ease`): a colour change, not an entrance, so its middle
sits a third of the way in. Curves: `--ease-out` for entrances and most transitions,
`--ease-exit` for a closing overlay, `--ease-drawer` for a sheet,
`--ease-in-out` for a symmetric move. Springs live in `lib/ease.ts`:
`SPRING_LAYOUT` (the tab indicator, icon swaps) and `SPRING_GLIDE` (a
released drag, overdamped so even a flick never overshoots). A drag settles
from where it is drawn and carries the pointer's speed at release
(`releaseVelocity` in lib/drag.ts, the last 100ms of readings), and past its
bounds it follows the rubber band (`rubber`). `springEasing` turns a spring into a CSS `linear()` curve
and its settle time (`SPRING_LAYOUT_CSS`: 370ms, no overshoot), for a
transition that glides like the spring without JavaScript; the same curve
is a token, `--dur-layout` on `--ease-layout` (the folds that open on their
own), held equal to it by lib/ease.test.ts. Code that drives motion itself
(the transcript's scroll glides) reads a curve through `cubicBezier`. The
stream's reveal is `REVEAL` (a step of whole words every 100ms, each fading
in over `--dur-reveal` 400ms on `--ease-reveal`, linear). A hover-revealed
control waits `--delay-hover` 100ms before it shows. `FOLD_HOLD_MS` (600ms) is the beat a
working group stays open after its work moved on. The word morph
(`MorphText`) leaves over `--dur-swap-out` 90ms and arrives over
`--dur-base`, both on `--ease-swap` (`cubic-bezier(0.2, 0, 0, 1)`,
`EASE_SWAP`), which also glides its box's width and slides the closing
line home. Rows that land together wait `--stagger-step` (30ms, `STAGGER`)
apart. What an agent just wrote holds its tint `--dur-written-hold` (1.6s)
and fades over `--dur-written-fade` (0.6s), `WRITTEN` ("Presence" above).
`lib/motionGuard.test.ts` fails on any literal duration or curve outside
`lib/ease.ts` and this layer; its script and CSS allow-lists are empty.
Three things loop, each a Web Animation of `transform` alone that the
compositor runs: the spinner's 900ms turn (`SPINNER_TURN`, on the box
around the arc), the working mark (`MARK`: three dots that gather and part
every 1.6s, each segment on `--ease-breathe`) and the working words'
shimmer (`SHIMMER`: a bright band crossing the words every 3s, held off
them until 15% of the period and swept to 85% on Claude's shimmer curve).
The mark and the shimmer start at 0 on the document timeline, so a remount
picks the gesture up where it was. A fourth loop is Skullet's and runs only
while bones show: the bones' sweep, one stream of soft highlights across the
whole window on the document's clock, `background-position` on each bone,
which the main thread paints (`--skullet-animation: shimmer`,
components/bones.css), and which ends with its bone: a bar out of the page
keeps no sweep (`holdSweeps`; the measured cost and the `pulse` fallback are in
docs/agents/loading-bones.md "Speed"). Its other values are `BONES` in
lib/ease.ts: the 150ms hold before bones show, the 320ms a reveal spreads
its rows across, the 60ms smaller text follows by, the 400ms after a key or
a scroll in which content lands at once.

### Layers

`--layer-dialog` 90, `--layer-popover` 95 (menus, popovers, selects:
above a dialog so a picker inside one is never hidden), `--layer-toast`
100, `--layer-tooltip` 110. work-kit's pop-ups take the same layer
(`z-[var(--layer-popover,95)]` on each positioner): on z-50 a project's
Target calendar opened under Project settings' sheet. `lib/popupLayerGuard.test.ts`
holds every positioner, ours and work-kit's, to it.

### Focus

One ring: index.css draws a 2px `accent` outline inset 2px on every
button, link (an `a` or anything with `role="link"`, an inline file link
in the prose among them), option, menu item and tab, unlayered so it beats a utility's
`outline-none`, and so a row in a tight list never clips it. An element it
does not name (a scroll region, a `pre`, a `div` with `tabIndex`, a checkbox
root) takes `focus-ring`, the same outline; a row whose focus sits in its
field (a question's free-form option) wears it too. A popover's own list
that takes the focus on open (tabIndex -1, no tab stop, the Usage view's)
draws no ring, as a popover's body draws none. Nothing draws a second band
(`focus-visible:ring`); a field keeps `focus-field`. `lib/focusGuard.test.ts`
holds it.

## Typography and text hierarchy

Hard rule: no bullet points in the UI. Lists of bullets in a panel, a card,
a settings page, a notice or a transcript row are a smell; the one place a
bulleted list may stay is a markdown list the model wrote in its answer.

What to do instead: a group of related facts is set apart by text hierarchy
and space, not by glyphs or separators. A status is a `StatusMark` (glyph,
word, tone) on its own line or at the end of the title line. A detail line
sits under its title in `muted-foreground` at the next size down, with 2px
between them. A secondary line sits 4px below the detail in the same muted
tone, or at the end of the row in `tabular-nums` when it is a count or a
time. Groups are 16px apart; a group that needs a name gets a short
`font-medium` heading in 12px `muted-foreground`, never a label with a
colon. Two facts on one line differ in weight and colour, never only in
the space between them: a state's word in medium weight and its tone, then
its detail in regular weight and `muted-foreground`, 4px after it (two
spans, `StatusMark`). In a list of marks, where every row says a word and
a detail, the list sets the word in a 76px column, so every detail down
the list starts on one edge (`STATUS_COLUMN`). Every line keeps one
spacing rule: a glyph sits 8px
from the first word; each word, detail, count or time sits 4px from the
next, about a space; a chevron or the hover actions sit 8px after the last
value. Two texts of different sizes on one line share a baseline: a row
that pairs them aligns on baselines (`items-baseline`), or puts both on one
line height, and a clipped inline-block (`WorkingText`) aligns to the
line's top, since its own baseline is its bottom edge
(`scripts/measure-line-pairs.ts` measures both in a browser). Where one plain string is unavoidable (a tooltip, an
accessible name, a toast, a notification) it is "Word: Detail"
(`plainStatus`, src/shared/statusWords.ts). No visible text separates two
facts with a run of spaces, a middle dot, a pipe or a bullet;
`lib/spaceGuard.test.ts` fails on a run of spaces in any renderer literal.
A run of facts of one kind is one comma sentence (`Facts`,
surfaces/settings/hosts/Facts.tsx: a span each, 4px apart, the comma drawn
after all but the last), never facts set apart by space alone.

**Grounded text.** Landon, 2026-12-08: "I don't like things next to each
other that is different fonts/sizes without being grounded to something …
All text should be grounded to right/left/top/under/etc." Every text sits
on an edge it shares with what is above and below it, and this rule wins
over any older line above that lets a smaller fact trail a larger one.
A secondary fact stacks under its primary on the same edge; it never
follows it on the line in a smaller or lighter face. Two texts of
different size or weight share a line only when each stands in its own
column, on that column's own left or right edge, and the column is the
same on every row under a quiet heading on that edge. A component uses
two sizes at most (the row's 13px and 12px); hierarchy is weight and ink
first, then position, never a third size. A mark with its name (a model's
image and its name) and one sentence with its count are one size and may
share a line. Numbers and times are right-aligned in tabular figures.
There is more room between two objects than inside one. An identity image
(a provider's mark) stays with its name. The test: cover all but one
text; you can name the edge it sits on and what is right above or below
it on that edge. "It is next to the other thing" fails. The example is
the board's Working row (src/renderer/src/surfaces/threads/master/
columns.ts and MasterRow.tsx; docs/LAYOUT.md "Master", "The rows, on
columns"): a lead column with the row's glyphs and under them when its
status was said; the thread with its title and under it its status; the
Model column; Done with the percent, under it the bar, under that the
tally; Done by with the finish and under it how late it is. A council
that reviews board work is given this rule and its test as a check.

Other rules: nothing is said twice (a count in the title is not repeated in
the body); nothing is explained that the layout already shows; labels are
nouns, buttons are verbs; a chip or badge exists only when it carries a
state the row cannot otherwise show, and never beside a title.

One name a thing, in every view of Work. A job is its workspace's name
("Purdue Esports"), never the sector's word (`jobNameOf`, work/jobName.ts;
the sector's word only where no workspace holds it); a picker of jobs is
"Job". A length of time is `durationOf` ("12 min", "1 hr 10 min",
src/shared/work/duration.ts); a span of time "4:00 to 6:00 PM"; a leave
time "Leave 4:22 PM"; where you are in a bar "1/8", "Page 1 of 14" where
there is room. A host mid-line is lower case where its name is a common
noun ("the box", "this Mac", `nameInLine`, lib/hostWords.ts). LifeOS signed out is
"Not signed in to LifeOS on the box" with Sign in, where the host said signed out (the computer named wherever it is known, as `workErrorWords` says it); a host that says only that LifeOS is "not connected" (any state but connected) reads "The box cannot use LifeOS now. See why under Settings, Connections." (`lib/workErrorWords.ts`). A conflict's second press is Keep
Both; a mail's file is kept with Save to workspace; a proposal is Dismiss
and Add (Add… when a dialog follows), and Not now only for a one-line
offer it puts off. Connections' healthy word is Ready, since Working is a
running thread. A path, a port, an id or a program's name is never on
screen: a host's error is worded once, in `workErrorWords`
(lib/workErrorWords.ts).

## Status vocabulary

`StatusMark` (components/ui/status.tsx) is the only status-to-glyph, -word
and -colour map. Its baseline is its word's (the glyph's 14px box centres
itself), so a mark after a title on one line shares the title's baseline.
Every rail row, tab, strip, board row, card and the phone's rows say
exactly this:

| State | Glyph | Word | Tone |
| --- | --- | --- | --- |
| working | the spinner | Working | foreground |
| waiting | a dot in a ring | Needs you | amber |
| paused | two bars | Paused | muted |
| failed | a ring with a bang | Failed | red |
| queued | a dashed ring | Queued | muted |
| stopped | a square | Stopped | muted |
| watching | a ring | its own line ("Running the commit-tier gate"); "Watching" only where no line is at hand | muted |
| plan-ready | a page | Plan ready | muted |
| done | a check | Done | muted |
| idle | a faint ring | Idle | muted |

Held is not Needs you. Work holds whatever would leave the machine (a
mail, a post, an invite) in the Outbox until the person sends it. Held is
plain muted: the Outbox's count in the rail is muted text, a held row in
the transcript reads "Held" then the act in the person's words ("Held
Send to events booking"), and no Outbox surface takes the amber wash or
dot. Amber stays for a question to the person and for a site in the live
browser that needs them to sign in. A failed send takes the red mark.

Working drawn under a row that already moves (`StatusMark still`) is a 6px
dot in the working tone, never a still arc: a frozen arc reads as a spinner
that hung.

The word may be followed by what the state is about, drawn as a second
span in regular weight and muted, 4px after the word: Working then
"Editing Rail.tsx", Needs you then "Approve Bash", Failed then "Usage
cap". A mark that stands alone (a header's state, a row's one line, one
sentence such as the transcript's "Running the commit-tier gate", a
tooltip, a mark that ends a row) is that and no more. A LIST of marks,
where every row says a word and a detail, sets the word in a column
(`STATUS_COLUMN`, components/ui/status.tsx): 76px, the vocabulary's widest
word ("Plan ready") with room over, the detail 8px after it, so every
detail down the list stands on one edge (grounded text: columns repeat).
The column is a floor and never cuts a word; a list whose own words run
longer sets `--status-word` on itself. The lists that take it:
Connections' rows, Add-ons' rows (5.5rem, for "Not connected"), and the
strip above the composer from 26rem (so a held row's detail and a working
row's finish keep one edge as the strip changes state; narrower, the room
goes to why it stopped, and a cut reason is whole on hover). Where nothing shares the edge a column only parts a word from its own
detail, cuts the detail sooner, and gives one worded line in a list of
unworded ones an edge of its own: a lone mark never takes it.
The host sends the detail on its own
(`SessionMeta.statusDetail`); `activity` keeps a legacy two-space string
for old readers and is read only when the detail is absent.

A watching thread never says "Watching". It says what it runs or waits on
as one line, the host's (`SessionMeta.busyWith.line`, src/shared/watch.ts
`busyLine`, the words in src/shared/runWords.ts): "Running the commit-tier
gate and 2 more", "Waiting for test.log", "Waiting on Review the perf pass
and 1 more", "Waiting on 3 of 7 threads". The line's lead ("Running",
"Waiting on", "Landing", "Not started") is drawn where the state's word
was, in its weight and tone, and the rest as the detail (`StatusMark`
splits a watching state's detail with `leadOf`; a line with no lead of
ours, a master's "Blocked, A errored", is said with no word before it); as
one string it is the line alone (`statusText`). A row that cannot say what
it waits on is a bug. A thread idle or done whose subagents still work is
watching them ("Waiting on" then the first one's title and a count of the
rest, or "3 subagents") in the transcript's closing line,
the tab, the chip and the rail alike, and the fleet header counts it on its own as waiting ("2 working, 1 waiting"). A working thread held by one
thing says the same kind of line as its detail: Working then "Landing,
behind 2 in the queue", "Waiting on Review the perf pass and 1 more",
"Running the whole suite on the key-code fix". Amber on such a line means
one thing: what it names has gone quiet past what is normal for it (the
fact after the age, ", no output for 11m") or never started (the lead "Not
started"). Its age alone is never amber. `threadStatus` (lib/threadStripModel.ts) is the one
place that decides a thread's state and its detail, the tree's overrides
included, and `ThreadStatusMark` (chrome/TabIndicator.tsx) draws it with the
round's tally 4px after the detail. A turn a wait_for_agent holds
says what it waits on by title, Working then "Waiting on Review the perf
pass" or "Waiting on Review the perf pass and 1 more" (`waitSubject`), on
the transcript's working line and in the host's detail alike.

The slot above the composer (surfaces/threads/WorkingStrip.tsx, reserved
at 28px so nothing moves when a turn starts or ends, inset 6px as the
composer's row is, so Stop stands over Send, its facts 4px apart as on
every line, as a banner's and the checkpoint strip's are) holds the open turn's
elapsed time and Stop, nothing else, and the held states with their
actions: Paused with Stop and Continue, Stopped with Resume (the harness is
gone), Queued with Start now; a held row's way on (Continue, Resume, Start
now) is the raised `secondary`, Stop the ghost beside it. A key that may
not use them (they go to the host, `operate`) gets the time and the word
alone; while the host is away they are held, the link's words their
tooltip. Every Stop there
spins in place while it lands (`BusyLabel`, keeping its word), until its
request settles, the row leaves its slot or `STOP_DEADLINE_MS` (10s) passes,
so a Stop the host never acts on never spins for good; the timer's
set at its width's end (`align="end"`) so the word stands over Send; a held
row's glyph sits in the `+` button's 28px box, on `+`'s axis (the row
carries the box's 1px sides, unseen), its word 8px after that box (the
open turn's time starts on that same column, 36px in, so a pause or a
continue never moves it, and is a column itself, 108px with the word
column's 36px, wide enough for "59m 59s" in tabular figures, so the
thread's finish after it starts on one edge whatever the time reads, the
edge a held row's detail keeps after its word's 76px column (the strip is
a list of one row over time, and takes `STATUS_COLUMN` from 26rem); in
a strip too narrow for the time, the finish and Stop, the finish is what
cuts, at its end), and its
detail, the tally and the frozen time one comma run ("Stopped The harness
is gone, 1m 35s"); a narrow row cuts the detail's words, never the frozen
time, which keeps its place after them. The queue's grip sits in the same box, centred on its
text's first line, and the text starts 8px after it, on the field's column;
the heading over the rows ("Queued 2") starts on that same text column.
A queued row is the message alone on the `muted` fill, `rounded-lg`, with no
hairline and no number (the heading's "Queued 2" is the one count), so the
composer's card stays the one line there; Send's glyph while it queues is a
list with a plus (`ListPlus`). What the thread does is the transcript's
working line, a pending approval or question is its card, and a watching
thread's line stands in the place of the transcript's last closing line,
which comes back once the thread is at rest (its line then its age, in
seconds for the first minute and whole minutes after, each turned on its
second: a second hand on a long wait is motion that says nothing; then one
muted fact of whether it is alive, "428 of 1471" or "last output 4m ago",
and in amber only that it has gone quiet; a press opens what the line names, its
output in the Activity section; an
age a half-minute clock refreshes, a banner's or an Activity row's, is whole
minutes, `minuteAge`); nothing above the composer
repeats the working line, and no banner repeats the slot. A person's Stop
idles the thread, the slot empties and the transcript's Stopped line says
so once; a steer the stop held then goes in as the next turn, its bubble
already there. A thread with a need of its own that no card at the
transcript's end states says it in the slot, the one thing an empty slot
may say (surfaces/threads/NeedLine.tsx): first what its agents wait on
him for ("An agent has a question", "An agent needs approval", "2 agents
are waiting", `askWords`), else the sends that wait in the Outbox, its
agents' too and whatever the thread's scope ("2 mails to send",
`sendWords`, surfaces/transcript/HeldNeed.tsx). At rest it is the glyph
in the `+` box, the words in muted 12px and Open, the raised `secondary`
at the row's end, over Send; a failed send takes the red mark and
"Couldn't send". While a turn's row holds the slot (a timer, a pause, a
stop, a queue) the same need is one ghost button before Stop, glyph and
words, so the row keeps its height; a held send's words stay muted there
too, so Stop is the strongest word in the row, and an ask or a failure
keeps its state's colour. Words cut for room say themselves whole in a
tip, whatever the need. Under 36rem the expected finish gives way to it.
The slot asks for a send only when a send of this thread's tree waits,
in any computer's Outbox (`useHoldsSend`, `writtenUnder` in
lib/threads/agents.ts, fed by the Outbox's writers in
lib/threads/sendWriters.ts), so a thread that holds none loads nothing of
Work. Open on a send shows the item in the head's own 520px
sheet, the failed one first, else the oldest, and the slot adds no Send;
Open on an agent's wait opens that agent. A batch thread's past times
give way to the line, one row saying one thing, and the line is gone
while the head's own held rows are on screen, since they name the same
items. In One Docket, whose rows say Needs you and may clear it
(lib/threads/needLinePort.ts), the line is the home of every need of an
open thread and of its Clear, so it stays with the head's rows in view
and says the state as the thread's row does, mark and words in the
state's colour: "Needs you 2 mails to send", "Needs you It asked you a
question", "Failed" and the reason. Its own question and its failed
turn take Show, a jump to that card in the transcript
(surfaces/transcript/goToCard.ts). Clear is a ghost `xs` button that
says Clear, before the act at the row's end and, in a turn's row, after
the need and before Stop; a stopped thread has it beside Resume. It is
never shown on a hover alone, and where the window may not clear it is
off with the reason in its tooltip (docs/agents/one-docket.md "Clearing
a Needs you"). For the thread on screen that line moves to the top of the
pane: the first row of the alert slot above the panes, 32px, 12px words
on a hairline, the same mark, words, act and Clear, and the slot here
keeps the turn's time and its buttons; a stop there is its own row,
Stopped and the reason with Clear, Resume staying here. The bars after it
name the other threads ("Ship and Docs", "Ship, Docs and 3 more"; titles in
full ink, each cut on its own, the joins and the count muted and never cut;
"Ship and 1 more" on a bar under 32rem), so no bar reads as this thread's (docs/agents/one-docket.md "A thread's need at
the top"). A first response is said in the transcript's working line, never
above the composer: Sending from the click until the host echoes the
message, then the host's word for the wait (Starting the CLI, Initializing,
Waiting for the provider, a retry, "Waiting for the provider, 25s"), then
Thinking (with the thought block's seconds after it, "Thinking 4s", and its
finished sentences in the reasoning column under the line once the thought
streams with words), then
the running call ("Reading format.ts", "Running the tests", "Waiting on
Review the perf pass"), and the mark alone while prose streams
(`workingPhase`). A phase stays at least 300 ms once it paints and one that
came and went inside that hold never shows; the words shimmer, and a change
morphs them (the old words lift 3px and leave, then the new ones rise from
3px below as the box glides to their width), in the row's 28px, so nothing
below it moves. The timer above the
composer counts from the click and never steps back when the host's own
start arrives.

A detail is sentence-cased when it is a sentence ("Waiting for memory",
"Approve Bash", "Landed 12:08 PM", "The harness is gone") and written as it
is when it is a name or a count ("3 subagents", "sleep 45 seconds",
"Rail.tsx"); it never ends in a full stop and never repeats the word. A
phase keeps its comma inside the detail ("Rate limited, retry 3 in 32
s"): prose punctuation within one fact, not a joiner between two. The
renderer never changes a detail's case; only a detail read from an old
host's legacy `activity` takes a capital (`legacyDetail`).

A computer action's tier is never named on screen: `COMPUTER_TIER_WORDS`
(src/shared/statusWords.ts) words it for a person, "in the background",
"to the app", "in front" (the app brought forward for a moment) or "on the screen". It is the first fact of an open step in the Computer section, and the Activity row's detail where Activity still lists the session; a held computer
step says the scheduler's words as a Queued detail. The same file holds
the rest of a step's words: how a fallback went (`COMPUTER_ROUTE_WORDS`:
"through the menu File › Save…", "by the scroll bar"), what it changed
when that is not the plain case (`COMPUTER_EFFECT_FACTS`: "nothing
changed", "on screen only, not on disk"), why it failed
(`COMPUTER_FAILURE_WORDS`: "The element was gone") and why it never ran
(`COMPUTER_REFUSAL_WORDS`: "You didn't allow it"). A step's row never
shows the service's error kind or the model's own text. A row's verb is in
the past only for a step that ran ("Clicked Save"); one that failed, was
stopped, was refused or never ran reads as what was asked ("Click Save"),
so no row says a thing was done that was not. A key combo reads in the
Mac's own marks, in its menus' order ("⌘S", "⇧⌘Return": `keyCaps` in
src/shared/computer/words.ts, the transcript's rows too); the model's
grammar (`super+s`) stays on the approval card, which quotes the call.

At rest a row draws no mark for idle and done (`marksAtRest`): a mark that
would only say "nothing is happening" is noise. Two places draw done's
check: the right panel's Agents rows, where it leads a finished agent (the
panel has no other cue for what is done, and seeing it at a glance is the
section's job), and the rail's Working section, whose rows include a thread
that finished while the window looked elsewhere until it is looked at. A tab is the glyph alone, in the type glyph's place while it
works, waits or fails (the type glyph comes back at rest), so a tab's width
never moves with its state; its hover line and the transcript's working
line say the word and the rest.

Unread is not a state. A thread's own row says it by weight: its title in
medium `foreground`. A row that gathers threads says it with one 6px
`foreground` dot (`UnreadMark`), still, in a 14px box where a status glyph
would sit: a workspace row's after its diff (both give way to the hover
actions), the Chats and Work Chats rows' before their state, a project
card's on its name line before the time, and the jump-to-latest button's
inside its top corner once a running thread added rows below a reader who
scrolled away (the label then "Jump to latest: new activity"). The dot is
the same at every level and Mail's and Messages' own; it is never a count,
never tinted, and never on a line inside a card, where a still dot is a
working batch thread.

Nothing loops. Every status glyph is still except working's spinner, a
rotation and the one moving glyph. A row has one moving mark at most: a
line that depends on a row's own mark (a subagent's under its board row, a
batch thread's under its master in a project card, a spawned agent in the
transcript) draws working as the dot (`StatusMark still`), and a settled
row never moves. A master's line on a project card spins while anything in
its block works, whatever the master's own state (`MasterBlock.lead`), so a
block always moves while it works. In the transcript the one moving mark is
the working line's (`WorkingMark`, its three dots); a running row there
draws working as the dot. When a mounted mark's state changes, its glyph cross-fades in the box that
stays: the old one shrinks to a quarter and fades over `--dur-fast` while
the new one grows from a quarter on the layout spring (`glyph-in`,
`glyph-out` in components.css); never at mount, and under reduced motion
both only fade.

A thread's model at a row's end is `ModelMark` (surfaces/threads/ModelMark.tsx):
the provider's logo, the short model name and, where the row asks for it
(the master board's thread rows), the effort in the composer's words
("Opus 5.5 High", "Sol Extra high"), all 12px `muted-foreground`, the logo
6px from the name and the effort 4px after it, never joined by a dot; the
model picker's trigger (chrome/ModelPicker.tsx) keeps those spaces in every
placement, the composer's row and a dialog's alike, its chevron 8px after
the last word; in the composer's row, where both are muted, the name is
medium and the effort regular. In a
narrow row the title gives its width up first, down to 64px; then the name
truncates, and the effort never does. The agent detail's numbers line is the host glyph, then one comma run led
by the same `ModelLine` ("Opus 5.5 High 200k, feature-x, +140 −12, 3/7 tasks"); queues use `effortWord` for effort names. A right
panel Agents row says its model on a line of its own under everything else (`ModelLine`): the logo,
the name, the effort and the context window ("Opus 5.5 High 1M", "Sonnet
5.5 Low 200k"), each 4px from the next, only the name truncating. The
tooltip is the uncut form ("Claude Opus 5.5, high effort, 1M context"),
the one home of what a narrow row hides; on an Agents row it is the row's
own tooltip, since the row's open control lies over the line.

While any subagent of the thread on screen is live, the title bar's end
group holds the agents cue (chrome/AgentsCue.tsx), a quiet 24px row
control: the loudest state's glyph, one 12px mark per distinct provider of
the live agents, each drawing once (Muse Code draws Meta's symbol, since
Meta publishes no Muse mark, so it and a Meta model share one; at most
four, then "+N"), and "3 agents", or "1 needs you"
in amber while one waits; the line "Agents: 1 needs you, 2 working on
Claude Code and Codex" is its tooltip and name. It keeps the one-moving-mark rule: while the thread's own
turn runs (its tab and working line spin), the cue draws working's still
dot, and it spins only while the thread watches or idles. It fades in on
`--dur-fast` `--ease-out` and leaves at once, so no dead control stays
under the pointer.

While a computer session this desktop can draw is live in the thread on
screen, the computer cue (chrome/ComputerCue.tsx) sits after the agents
cue, the same quiet 24px row control: the state's glyph (working's still
dot, since the thread's own turn spins; the amber mark while a card
waits; the dashed ring while a step is held), then "Using TextEdit"
("Using 2 apps" while sessions work in several, so the words hold as
they take turns), or "Needs you" in amber, or "Waiting" while a step is
held (its own words, such as another thread's turn, in the tooltip). Its tooltip and name are
the plain form ("Computer use: Clicking Save in TextEdit"). A click opens
the panel on Computer and, pressed, closes it. It fades in as the agents
cue does, its words morph, and it leaves at once.

### A computer's state

A computer's state is one fold and one set of words
(src/shared/hostState.ts `hostState`, `hostWords`; the window reads it
through lib/hostState.ts `useHostState`, `hostStateNow`, `hostLabel`):
the box's presence of the computer, its facts, and this window's own
link, the link's 1.5 s grace already applied. The box's word wins for
what it sees of the machine (gone, asleep, locked); this window's link
for what only it knows (refused, reconnecting). This window's own
computer reads its own server's link alone.

| State | Word | Sentence | Dot |
| --- | --- | --- | --- |
| online | none (a quiet dot); this window's own says "This Mac" or "This PC" | "Online" only where a word must stand | quiet grey |
| he is at it | "In use" | "Mac mini is in use" | quiet grey |
| trying | "Reconnecting…" ("Connecting…" before a first link) | "Reconnecting to Mac mini in 4 s" | amber |
| offline | "Offline" | "Mac mini is offline"; where the time is known, "Offline since 9:14 AM" | faint |
| asleep | "Asleep" | "Mac mini is asleep" | faint |
| locked | "Locked" | "Mac mini is locked" | quiet grey |
| refused | "Signed out" | "Mac mini no longer lets this computer in" | red |

A time is `clockWords`. The word goes beside a name the row already shows
(a menu row's second line: "Offline since 9:14 AM", "Signed out"); the
sentence goes where nothing names the computer (a tooltip, a held
control's reason, the line over the composer). A glyph or a chip says the
computer's name on hover while it is simply online, else the sentence.
A computer that cannot take work (not online or locked) dims its rail rows,
holds their host verbs, and is shown, disabled with its word, in Move to…
and the composer's host picker: never left out. "Out of reach", "Not
connected to…", "No link to…", "unreachable since" and "no longer accepts
this key" are retired; lib/hostWordsGuard.test.ts refuses them in every
file of the renderer and every Swift source of ios/. The phone and the iPad
fold and say the same state (ios/TempCodeClient `HostState`, docs/IOS-DESIGN.md
"Two hosts"), and the Mac's menu bar item says a down host's sentence. Several computers away in one line say it as one
sentence (`awaySentence`): "The box and Studio are offline", "Mac mini
is asleep and the box is offline".

## Panels, modals, menus, popovers, sheets

The right side is one panel, one width (320px, resizable), one header, with
sections in the header's order (`sectionsFor`, lib/rightPanel.ts): Agents,
Activity (in One Docket, Running holds its seat on every thread with a panel,
lib/runningPort.ts), Computer and Results only while they have content; Review (One
Docket, while the thread has a review: its scores large at its head, then its
earlier rounds; docs/agents/reviews.md); Changes where
the thread has a checkout; Notes on a root thread; Files where it has a
checkout; Build on a project's thread, and Debug after it when debugging is
on. A Work thread lists no section of a checkout or a project, but in One Docket
Changes and Files show a repo it opened: their first row leads with the repo's
name, a menu under the same name when it opened more than one
(rail/RepoHead.tsx). A 40px header of flat icon buttons, the selected one filled,
lists only those sections, each named on hover and by its accessible name;
its default section follows the thread's state, Agents first. Activity is
where a thread's running work is read. One thing running draws no list:
its Stop stands on its output's row and its output fills the section; its
one fact shows over the output only when the output cannot say it (quiet,
never started, or last printed a while ago).
Several draw a row each, 28px, or 44px with the row's one fact under its
name in 12px muted (glyph, label, age, Stop on the name's line), what just
ended last and muted, and the chosen row's output under them (the list at
most 45% of the section, a hairline between). A row that opens (a
command's output, a dev server's pane) has its open control laid over it
with Stop beside it, as every row with controls of its own; a command or a
monitor is chosen, never folded, and the chosen row carries the `muted`
fill. The output is the terminal's own part (xterm, read-only, 12px mono
on 1.3) on the panel's ground with no box: its 32px row above holds where
the output is read from (a toggle, only with more than one place), Find
(its field takes the toggle's place while open: the output never moves),
Copy and, alone, Stop; "Latest" is a small secondary button
at its bottom right only while the reader has scrolled up; a Find hit is
the selection, in the accent at 30%. Colour means something is wrong and
nothing else: amber for quiet or never started, red for failed. Nothing in
the section moves but the output: no spinner, no pulse, ages in whole
minutes. The panel's header
draws its segments 24px wide with no gap when they would not fit at 28px
(`sectionsCompact`: eight sections in a 260px panel).

Computer use has a section of its own, on the Mac's desktop, while a
session is live and after it as the thread's history ("The Computer
section" below). Where this desktop cannot draw the session, it is one
Activity row: the window in the app it used last ("Untitled in
TextEdit"), then the tier of its last action 4px after it in 12px muted
(`COMPUTER_TIER_WORDS`), opening in place only for a card waiting on the
Mac or a held step (`ComputerLines`).

#### The Computer section

A column on the panel's 12px inset with no card, border or header bar of
its own. The step list is the section's scroller and keeps a 64px
floor; only when more live sessions stand than a short pane holds do
the session rows and the box scroll, above it, so no Stop and no step
is out of reach.

- **A session row** (36px, one per live session, none once the turn
  settles): the `SquareMousePointer` glyph, the window in its app,
  truncating, then Go live (a ghost `xs` button, drawn only while a step
  is pinned) and Stop (the Activity row's ghost icon button; with several
  sessions each is named for its session). The session the viewport
  follows is the row right above the box, the others above it in the
  order they began, so a picture is never read as another session's;
  while its stream is live that row and the box go by the window the
  stream says it is of (the stream and the session's row are two pushes
  that land in either order). It
  stays followed while it works and for five seconds after its last call
  (`followedSession`): two sessions taking turns never swap the rows or
  the picture after every call; then the look goes to the one at work.
  The running lines keep that order too: the followed session's first.
  A line names its app with several sessions, and when its call is on
  another app than the one its session read last (the row and the
  picture stay with that one until the session reads again).
- **The viewport**: a box at the pane's width less 24px in the picture's
  shape, at most `min(400px, 45cqh)` of the section (a tall pane gives
  the window room to be read; a short one keeps its list), on the `card` fill
  with `rounded-lg`, the picture centred in it on the `image-outline`
  edge, a `Bone` in its shape until the first picture (and again
  when the stream moves to another window or the section follows
  another session, until that window's own first frame: the last
  picture is never shown as the new one's). A window that changes shape
  under the stream is drawn in its new shape: the box takes the frame's
  own. It shows the
  live stream (video where the host has it, else the 4 fps picture; the
  box looks the same either way, and nothing says which), or a pinned
  step's kept picture (a click opens the lightbox), or the text the model
  read in a `CONSOLE` of the box's shape, or nothing. A live picture is
  never stretched: its box is as wide as the pane and no wider than the
  frame's own pixels on this screen (`sharpOf`), on the pane's inset. A
  click on a live picture that has drawn opens its full view ("Computers",
  below); there is no button for it. While a step is pinned the box keeps its height: a
  picture of another shape sits centred inside it, and a step that kept
  nothing holds the box with its line inside ("This picture is no longer
  kept"), so stepping through rows moves nothing. One 12px muted line
  sits 4px under the box only when it has something to say: why a preview
  ended; "After all 3 steps" (or "After the steps that ran") for a
  batch's earlier step, or one that never ran, after the reason there is
  no picture where there is one ("Screen Recording was off. After all 3
  steps"); "As it was after this step" for a step pinned
  while a session is live ("Inbox in Mail, as it was after this step",
  "Inbox in Mail, after all 3 steps", where it is not the window that
  session is in now); "As it was at 2:03 PM" where the newest step
  kept nothing and an older picture of its session stands in (another
  window's is named: "Inbox in Mail, as it was at 2:03 PM"); and
  "Couldn't read the picture" with Retry when the read failed, which is
  never said as nothing kept. Under a preview that ended the kept
  picture is that session's own newest (another session's, where it has
  none, is named), a still beneath a live session's row, so its line
  always says when it was ("The window closed. As it was at 2:03 PM"), and a failed read
  sits beside the end's words with its own Retry. The
  box fades in once, when the viewport arrives; a change of face moves
  nothing.
- **A step row** is on the transcript's step grid (`STEP_LINE`,
  `GLYPH_SLOT`; 28px): a 14px glyph for the step's kind (click, type,
  key, scroll, read, look, wait, app), uncoloured, the verb muted, the
  object in foreground. A state takes the glyph's place by `SwapIcon`:
  working's still dot on the running row, the amber mark while a card
  waits, the dashed ring while held, the red mark on a failed step, the
  square on a stopped one (the person's own no, a pause and a cancel are
  stops, never the red), a dash on one that never ran, which is also
  muted whole. A row
  names its app only when the step before it was in another app. Hover
  and press are `ROW_PRESS`.
- **The running row** is one line; a batch's planned steps, one a line,
  and what a held step waits for sit under it in 12px muted, each as what
  is asked ("Click To", "Press ⌘Return": the words its rows settle into),
  and a held line or a card's question wraps whole, never truncates.
- **The open row** is the `muted` fill behind the row and what opens
  under it (8px radius, `aria-current`), with no height animation. While
  the section follows it is the newest step with an outcome: after a
  batch that failed part way, the step that failed, brought into view,
  not the last of the steps that never ran. A row's accessible name adds
  how it ended ("Click Save, failed"), since the mark is drawn. Under
  the words: a 12px line saying why, for a step that did not end well
  (red for a failed step, the one red; foreground for a stopped or
  unfinished one; muted "Not run"); a facts line (the tier's
  words, what it acted on, how it went, its time (with its day when that
  is not today, "Nov 3 2:03 PM": no comma of its own), as one comma
  sentence that wraps as text does, a long unbroken word too, the time
  kept whole and bound to the word before it by a space that does not
  break, so a narrow panel never puts a short fact on a line of its
  own); and a read line
  ("46 elements" after a read row, "Read 3 changes" after an act; a
  batch's read sits on the last step that was tried) whose
  chevron trails its words and opens the text in a `CONSOLE` capped at
  240px, the acted element's lines in foreground. Opening it pins the
  row, so the text stays while more steps land; where the viewport
  already shows that text, the line says what was read and opens nothing.
- **Groups**: one turn of one session, 16px apart under a 12px medium
  muted heading, the clock time of the turn's first call (beside a
  subagent's title, in regular weight on the heading's right edge, as a
  row's count is). The newest group has
  no heading unless it is a subagent's, whose title says whose steps
  they are.
- **Following and pinning.** With nothing chosen the section follows the
  live end. A click or a key pins a row: the viewport shows that step's
  picture and the stream stops. The list is one tab stop: ↑ newer, ↓
  older, Home the live end, End the oldest loaded. Rows that land above a
  pinned row do not move it. Following, a list at its top stays there as
  steps land and as a call's running line starts (where the list's own
  reveal of a failed step left it counts as its top: the next call is
  followed); one the person scrolled holds the row they read from, the
  list moving on by what lands above it (the browser's scroll anchoring
  is off, so the list does this by hand, as for a pinned row), and so
  does a page of earlier steps they asked for.
- **Loading and failure**: skeleton rows in the rows' shape while the
  first read is out; one red line, "Couldn't read the steps", with Retry,
  above whatever steps are there.

The panel's other
logs (Build, the Debug console) keep the console's 20px lines. It yields to the thread, which never
goes under 360px beside it. It is a docked column, not a drawer or
a sheet, and it never animates its width: the thread takes its width at
once and the pane slides in from the edge or back out over it (the motion
table). The bottom dock holds the terminal and the dev servers
pane. Nothing else floats at the side of a thread.

A modal (`Dialog`) is for a form, a CRUD action or a decision that needs the
whole screen's attention; it never holds a list that could be a panel. A
confirm (`AlertDialog`) is for destructive, irreversible actions only, with
one title, one line and two buttons; code that must ask first awaits
`useConfirm()` (chrome/ConfirmDialog.tsx), never `window.confirm`. Where
leaving loses something unless he picks how (a copy's changes that have
not reached its file), the confirm takes one second answer, secondary,
between Cancel and the verb (`confirmChoice`: Cancel, Discard, Keep
trying). A
confirm never holds a checkbox: a destructive decision with options is a
form `Dialog` with its `CheckRow`s and the red verb in its footer (Delete
project with cleanup or other copies). An archive is red only while a box that
removes something from disk is ticked (worktrees, simulators, a project's
cleanup); archiving alone loses nothing, so its verb is the primary. A thread's resources are a removal
form of that kind; its dev servers live in the Activity section and the
dev servers pane, never in a dialog.
Every form or decision dialog has one shape: `Modal` (or `ModalPanel` when a parent holds it open), `ModalBody` and `DialogFooter`, whose `start` slot holds a quiet verb (Remove override, Delete) and whose children sit between Cancel and the confirm; `lib/dialogShapeGuard.test.ts` refuses a bare `DialogContent`, ui/dialog's `DialogFooter` or AlertDialog's content, header and footer outside the shells (ConfirmDialog, the pickers, the lightbox, the page viewer). A confirm's verb plays the exit too: `useConfirm()` answers at the click and drops its dialog after the exit, a `ConfirmDialog`'s `onConfirm` returns the work's promise (its rejection is the dialog's red line, worded by `dialogErrorWords`, lib/dialogErrorWords.ts: the link down or silent, a key the host refuses and git's first sentence in words, never the host's raw text) and its required `onDone` runs once the exit has played, the verb spinning through it, so the caller clears its state there and never in `onConfirm`; a confirm whose work removes the thing it names (an account, a note) is held by that thing's owner, never inside the row it removes; and the first close a dialog starts wins, so a Cancel during that exit never replaces the verb. `chrome/Modal.tsx` and `chrome/ConfirmDialog.tsx` are thin shells on
`Dialog` and `AlertDialog`, and every form dialog has their one shape:
`Modal`, `ModalBody` and `DialogFooter`, 448px or wider, a hairline over
the footer, Cancel then the verb, one group that takes the next line whole
when the row is full (never the verb alone under Cancel), an action of the
dialog's own at the footer's start, a leading ghost's word on the body's
text edge (its padding hung outside it); a field's label is `Field` over it, a choice a `FieldRow`. A confirm has the same shape (448px, the 20px inset, the hairline over Cancel and the verb, its red line in the body) with no close and no room kept for one. A single choice of a few is `ChoiceToggle`, a 32px track like the select beside it; where each choice needs a line of words it is a `RadioGroup` of `RadioChoice` rows, and a list too long to scan is a `ChoiceCombobox`, a select with a field that filters. A text field whose answer is often one of a few known ones (who was paid) is a `TextCombobox`: the field itself, which keeps whatever he types, with the rows that hold his words under it in the combobox's popup; it forces no pick, Escape shuts the rows and keeps the words, and Enter with no row highlighted submits the form. A dialog's subtitle is one line and says the whole of itself on hover while it is cut; words he must read whole (what to do, a long name in an ask) are the body's first line instead, in the confirm body's 14px muted face (`DialogDescription`). A sheet is for a long form or picker
that would not fit a dialog. A menu (`DropdownMenu`, `ContextMenu`) is
verbs; a popover is content (a picker, a preview, a list of accounts). A
menu's rows are `MenuRow` data rendered by `RowsMenu` (from a trigger) or
`RowsContextMenu` (one per list, at the pointer), each row a 14px glyph, a
label and the key cap of a real binding (`shortcutFor`); the window's menu
bar alone is words and keys. A row is red only for what deletes (Delete…,
Remove…); a stop loses nothing, so Stop, Stop background tasks and Stop all
keep the menu's ink. Menus come in one size: the row of "Spacing",
in the dropdown and the context menu alike. A thread offers the same rows on every
surface (lib/threadMenu.ts). Menus and popovers load with their first use,
out of the first paint (chrome/menuRows.tsx). A label on hover is `Tip` or
`TruncateTip`, never a `title=`. `TruncateTip` mounts no tooltip trigger
while its text fits; it checks the element and any truncating text inside
it on mount, text changes and resize. Its text breaks a word too long for
the tip, such as a link. Activity labels, fleet goals, an agent sheet's name, home
titles and split-view titles all use it. An Agents row's title and status
line are measured the same way (`useTruncated`) but feed the row's one
tooltip on its open control, which says what a line cuts with the model and
its role, never a tooltip of their own (surfaces/threads/fleet/AgentRow.tsx). A
popover scales from its trigger; a menu scales from its trigger; a context
menu fades at the pointer; a dialog rises 4px and fades; a sheet slides 16px
from its edge. Each leaves the way it came, faster than it came, at the
times "Motion values" sets (a popover, a menu and a dialog settle to 0.98
over `--dur-fast`; a sheet slides its 16px back over `--dur-slow`). Under
reduced motion each is a fade alone over `--dur-fast`, in and out; nothing
appears in one frame.

A page (Settings, Accounts, Stats) is `Page`, `PageSection` and `PageRow`
from `components/page.tsx`: a 672px column with a 24px inset (a page that
is a table, Accounts, takes `width="table"`, 1,152px, and lays its rows as
columns from 48rem of its own container, stacked under it), one 16px
semibold title with a 12px muted line under it, sections 24px apart, each
under a 12px medium muted heading with 8px to its first row, rows 12px top
and bottom with a hairline between neighbours and never a box. The title
line holds one ghost small button, the page's verb alone ("Add…", "New
skill…"), with no icon and nothing else beside the title; any page fills it
from inside through `PageActions`, and the 28px button overhangs the title's
24px line by 2px each side. A row that opens something (its edit dialog)
takes `onOpen`: an open control named `openLabel` lies over the row, its box
hovering 8px past the words (7px and the item's 1px border, so its words and
its control start and end on a plain row's edges), and the switch and ⋯ at
its end sit above it, so pressing them never opens the row. A row's
control is one `Switch`, one `ChoiceSelect`, one `Input` or one `Button`;
a row whose control is a wide field (`PageRow wide`, Advanced's Web address)
lays it on a full-width line 8px under its words once the page's content is
under 480px, its error 4px under the field and its skeleton the same, so the
words never thin to a word a line;
a loading value is its own words drawn as bones from a sample (`Loaded inline`), an error a red 12px line
under its row. A section loaded from a host waits for the socket to open,
asks again on every new socket until it has answered, and past 10 s says
"The host did not answer" with Retry (on the section's heading line, or at
the end of the error line itself, `PageError`'s `action`, in a section with
no title, never alone on a blank heading; lib/connection/openRead.ts; a page's
own read is `useHostRead`, lib/connection/hostRead.ts, and a store's scopes
keep the same rule: plans, rules, thread defaults); a late answer still
lands. A failure never stands in as a value: no "Not installed", "No JDK
found", Connect… or empty field the host did not say, and a field that saves
stays away until its value has loaded. A row with a second action gives it its own row or
opens a dialog: Linear's key field sits behind Connect…, and the release
notes are a row under Release, whose one button is the updater's. Switching pages does not animate.

Escape belongs to the innermost layer. A page (Settings, Notes, Inbox,
Search) closes on Escape only through `usePageEscape` (lib/pageEscape.ts):
a dialog, a confirm, a menu, a select or a popover above it takes the key
first, and a focused field lets go before the page closes (Settings puts
the field's value back, Notes and Inbox keep the text; Search's one field
is the page, so Escape there closes it).


#### Masters

Every live master on every linked host in one short list
(`surfaces/MastersView.tsx`, `lib/masters.ts`, rules in
src/shared/mastersPage.ts; docs/agents/master-threads.md "The Masters
page"). It answers what needs him and whether anything is stuck, and is no
second board.

- **The rail's row**, "Masters" with the master's star, in the navigation
  group after Inbox and the Outbox, in the desktop app. Its trailing mark
  is the amber waiting mark while a master needs him and nothing
  otherwise: masters work most of the day, so a working mark would never
  leave. It never carries a count. Go → Masters, ⌘⇧B; the key closes the
  page when it is on screen, and the menu's row reads "Close Masters"
  while it is.
- **The frame** is the Inbox's: the page covers the thread area under a
  40px header with the star at 14px and "Masters" in 13px medium. No title
  in the body, no counts, no filters, no headings, no cards. It opens and
  closes with no motion: it is opened by a key many times a day.
- **One column**, 720px at most, 24px in, 24px above the first row and
  under the last. One list, grouped by nothing and sorted by need.
- **One grid for every line**: a 104px lead, the words, then what stands
  at the line's end, 12px between them, 12px inside the line's ends, 6px
  radius. Every title starts at one left edge. Every text stands on an
  edge it shares with another ("Grounded text"): nothing on a row is held
  beside another text by a gap alone. Hover is `foreground/5`, a
  press `foreground/12`, at once (`ROW_HOLDS`); the whole line is its open
  control and the ring draws round it.
- **A master's row** is 48px, two lines, in three columns. The lead: the
  row's mark, and under it the status's age in 12px muted tabular ("4 min
  ago"), so the ages run down the page's left edge. The words: the title
  in 13px medium foreground, and under it the status in its own words in
  12px muted on one line. The end, a 160px column the eye can run down:
  the workspace (its 14px glyph, its name in 12px muted, its host's glyph
  at the column's end while the rows span hosts), and under it, on the
  glyph's edge, when the batch will be done in 12px foreground tabular,
  the time in medium ("Done about 3:10 AM"). How late that is stands
  under the finish in 12px muted, in a board row's words ("45 min late"),
  never cut, and while something on the master's board waits on him
  "needs you first" in amber under that: a late master's row is three
  lines, one that waits on him three, both four, and a finish too long
  for the column (a day and a zone) wraps in it. A status with no finish
  beside it runs to the row's end. The lead is one `StatusMark` glyph, no
  word: the amber waiting
  mark when it needs him; else the failed mark for a failure that shows; a
  check for a finished batch; the still working dot while it works, never
  a spinner, since twenty of them would turn the page into motion; else
  paused, queued, stopped or idle. A usage limit takes the failed mark and
  its red though it is not his to clear: the page answers "is anything
  stuck", and that master is, until the limit lifts. So does a batch
  nobody works on that cannot finish: its master stays listed with the
  stopped mark (the failed one when its thread errored) and says what
  blocks it in the status's place, "Blocked: Icon set was stopped", with
  no amber and no line under it; it leaves once he has looked at that
  master, or a day after its last news.
- **What only he can do** sits under its master, one 28px line each, 2px
  apart: 13px foreground words at the title's edge, an item's detail 8px
  after them in muted, a failure's words in `destructive`. No glyph of its
  own: the row's amber mark already says it. Each line has one press. The
  line is its own open control, but a failed step's: there Run again, a
  secondary `xs` button 20px tall at the line's end, at rest, is the
  line's only control and its stop for the arrows, the one verb on the
  page; the words beside it are no press and do not light on hover. It
  spins in place (`BusyLabel`); once his word is sent the line leaves, so
  the press is seen to have taken, and it is held with the link's words
  while this window's link to the master's host is away. Where he may not
  press it (his key may not send, the host is out of reach) the line opens
  the master like the others. A question is "Needs your answer", the
  status vocabulary's word.
- **A sub-master** that needs him is one step in under its master: its
  own amber mark on its master's title's edge (the block steps in by the
  lead and its gap, 116px, 24px under 480px), its title in 13px medium
  one mark and one gap further in (28px, 24px under 480px), its lines
  under it. With
  its own host out of reach its mark, its title and its lines take the
  muted ink and its title's line ends in "No link to the box", as a
  master's row does.
- **Spacing says what belongs together.** Masters are 8px apart; one with
  lines under it stands 16px from the next, so the lines read as its own.
- **A host out of reach**: its masters stay as last heard, the title and
  the lead in the muted ink, never the row's opacity and never the lead's
  own colour (the page cannot vouch for it), and "No link to the box"
  under its workspace, where a finish would stand, whole (a long host's
  name wraps in the column), with no age. A batch thread that asks from such a host says the
  same where "Needs your answer" stood.
- **Cut words** are whole in a tooltip only while they are cut: the title,
  the status and the workspace on a row (the workspace's name written out
  there, wrapping, never in its 160px column), the title and detail on a
  line.
- **Under 480px** (the window at its least) the inset is 12px, the gaps
  8px, the lead the mark alone (16px) and the workspace its glyph alone
  (its name stays for a screen reader and the tooltip). The status's age
  then stands at the end of the status's line, and what stood under the
  workspace (a finish and how late it is, or the link's words) goes under
  the status, on the title's edge, a line each. A title, a status and a
  need are still one line each: one that does not fit is cut with an
  ellipsis, never wrapped, so a master with nothing for him and no finish
  is two lines at every width.
- **Keys.** The list is one tab stop. The first line takes the focus as
  the page opens, so Enter opens what needs him most; ↑↓ walk every line,
  Home and End go to the ends, Escape closes the page. When the focused
  line leaves with a push the focus goes to the line that took its place.
- **Loading and empty.** Bones from sample rows until a host has answered;
  with no master at work one `Empty`: "No masters at work", "Masters show
  here while they work or need you".
- **A screen reader** hears a master as one name: its title, its state's
  word, its status and the age; its workspace describes it.

#### Computers

One home for his machines: is everything up and in step, and what needs
him (`surfaces/ComputersPlace.tsx`, `lib/computersPlace.ts`). An Operate
place, opened by a key many times a day: no motion on open or close.

- **The rail's row**, "Computers", in the navigation group after Inbox and
  the Outbox, in every workspace. It is always there. Its trailing mark is
  amber while a driven screen's card needs him or while the box cannot
  take work (everything hangs on it), the still working dot while anything
  is driven, else nothing; it never carries a count. A laptop asleep is
  normal and marks nothing. A press opens the view its mark is about
  (Screens for a screen, Overview for the box), else the view he last used
  (kept in `docket.computers.view`). Go → Computers opens Overview; Go →
  Screens, ⌘⇧L.
- **The place** covers the thread area as the Inbox and Masters do. Its
  40px header has the `Desktop` glyph and "Computers", then one
  `ChoiceToggle`, View: Overview, Screens, Sync, Updates, and at its end
  one ghost verb, Add a computer…, which opens the same dialog as Settings
  (none at `/ui`, where no pairing is made); on Sync the verb is Sync all,
  on Updates Update all….
  On Screens the header is the stage's bar, as below, with the choice kept
  at its start. Escape and Back close it; closing returns him to the
  thread he left.
- **Overview** (`surfaces/computers/Overview.tsx`) is one 720px column,
  40px between computers, this computer first and the rest in his order.
  A computer is three things on one left edge; its glyph hangs in the
  gutter, 8px before the name, as Load's key dot does:
  1. its name, 13px semibold, the whole line a press to its page (below;
     this computer's is Threads on {mac} in Settings, where its Load section
     is: `computerLoadPage`), with
     "Update ready" in muted 12px at the line's end only while one waits
     on this computer. Nothing when all is well.
  2. one 12px muted sentence whose facts drop whole from the end when
     they do not fit (`overviewFacts`): "This Mac" on his own, its one
     state when not plain online ("Offline since 9:14 AM", "Asleep",
     "Signed out"), "Slow to answer" while its answers come late (the
     retired Hosts row's amber dot), "In use" when he is at another computer,
     how far its setup has got while one runs ("Setting up, 7 of 12"), "No new threads" while
     he holds it back, what it runs ("3 of 8 threads running, 2 waiting"), its free disk ("812 GB free"), on the box how far it is behind
     master ("2 releases behind"), and "Did not answer" when a read failed
     on an open link.
  3. Load's two meters, CPU and Memory (`surfaces/computers/hostLoads.tsx`
     `Meters`), read every 5 s while on screen. An offline computer keeps
     its name and its sentence and draws no meters; nothing stands in as a
     value. Before its first answer it waits in bones under its own name.
  The Windows VM sits under the box that holds it, in by its glyph's width,
  its name a press to the Windows VM's page, its sentence its state
  ("Asleep"), with no meters of its own (the box's already count it).
  A right-click on a computer (or the keyboard's menu key on its line) opens
  its menu (`surfaces/computers/ComputerMenu.tsx`, the rail's retired Hosts
  row's submenu): Switch to <name> (not for the computer on screen), Show
  screen (another Mac or PC of his this window may watch, never a given or
  managed one: it picks that computer in Screens and opens it), Add workspace here…, Start no new threads here (or, held back, Start new threads here again), Mark all read and the fleet switches over its threads,
  then with two or more computers "Every computer", a submenu of the same
  switches over all of them, and last Settings, the page its name opens. A key that may only read gets Switch to and Settings;
  a computer away past its link's grace holds its own rows, its state their
  reason. The VM's line has no menu; `/ui` offers none.
- **A computer's page** (`surfaces/computers/ComputerDetail.tsx`) stands
  over the view in the same place: the header's name becomes the press back,
  a ghost button "‹ Computers" whose chevron stands where the `Desktop`
  glyph was, with no view choice and no verb; Escape goes back too. Under
  it, a 672px `Page` titled with the computer's name, said once, its line
  under the title (`ComputerLine`), then the sections Settings' Other
  computers page held, moved whole (`OtherComputerPage`; docs/agents/settings.md
  "The pages: computers"). The Windows VM's page is `WinvmPage` under the
  title "Windows VM". Settings has no Other computers group: any ask for a
  computer's page (a link, a search hit, `settings:winvm`) opens it here, at
  the row asked for. No motion in or out.
- **Sync** (`surfaces/computers/SyncView.tsx`, `lib/syncView.ts`) is one
  flat `Table` in a 960px column: a row a computer in his order (the box is
  the home and has none), a column a kind of state (Accounts, Skills,
  Add-ons, Rules, Agent settings, Memory, Projects, Checkouts, Looks), a
  cell one 14px glyph and no word, from the status vocabulary alone: done's
  check in muted for in step, the still working dot while syncing, queued's
  dashed circle for behind, the amber mark for a conflict or agent settings
  waiting for his Take, red for a failure or a refusal (red means failed,
  wherever the plan said amber), the half circle for offline, a dash for
  off, and an empty cell where the kind never reaches that kind of computer.
  The cell's tip and its accessible name say it in words ("Agents' memory,
  3 behind, last synced 2m ago"), and the same words head its menu: Sync
  now for that kind, Take, Open conflicts…, Choose projects… (Checkouts),
  then under the kind's name the values that kind of computer may hold
  (Off, Follow, Follow and edit) where this window may set its row. A row's
  Sync now is at its end, held while its computer is away; Sync all is the
  header's verb. Under 48rem a row stacks: its name, then its cells two
  across, each glyph with its column's name. Past eight computers a find
  field stands over the table. Bones from a sample until the first answer;
  a failed read is one line with Retry. No motion.
- **A computer's Sync row and Permissions.** On a computer's page, after
  Expected times: one open row, Sync, its sync in one line ("In step,
  synced 2m ago"; a failure its red line), to the Sync view; then
  Permissions: its Kind (said in the setup section instead where this
  window set it up), what it may do to his other computers and what they
  may do to it, each a line per set of computers ("Mac mini and Gaming PC:
  rename it, update Docket…", `lib/permissions.ts` from `mayAct`), whether
  it may be watched (its own switch, set on it; "Never" for a given or
  managed one), and What it may do on {mac}, opening its sheet. It has no
  control of its own.
- **A computer's Load section** (`surfaces/computers/LoadSection.tsx`) is
  where the Load page's lists went: on its page, under the heading "Load",
  the two meters, then 24px under them the choice Costs, Threads, Batches
  (kept in `docket.load.show`) and the list (docs/agents/host-load.md "The
  page"). The rail has no Load row and no Hosts row: Overview says each
  computer's state, and the line over the composer the one a thread is on.
- **Updates** (`surfaces/computers/UpdatesView.tsx`, `lib/updatesView.ts`)
  is one flat `Table` in a 960px column: a row a computer, this one first
  and the rest in his order, a column Docket and then each agent app some
  computer has (Antigravity's column is absent until one has it). A cell is
  the version in muted tabular 12px, the newer one after an arrow in the
  foreground ("1.0.512 → 1.0.515"; the box's newer one is master's);
  "Not installed" in muted; a manual install is a ghost press on its
  version whose menu says why and holds the command with Copy command; an
  offline computer's agent apps are empty cells. While a want is open the
  cell shows the spinner before its version, and its tip and accessible
  name say where it stands ("Installs when it is idle", "Waits for the
  computers before it", "Updates when it is back"). Under the name, in
  muted 12px, its state when not online or "Held: 1.0.515 failed on Mac
  mini"; a refusal there in red. The row's end is one ghost verb: Update…,
  Try again while a version is held, Cancel while a want is open. Update
  all… (the header's) and Update… open one `Modal`, "Update all" or
  "Update Mac mini": a computer a line, its name 13px medium over what
  changes ("Docket 1.0.512 → 1.0.515, Codex 0.40.1 → 0.41.0", ", when it is
  back" in muted for an offline one) and each skip in muted 12px with its
  reason; then how many running threads pause and where; then "Docket
  installs" with a `ChoiceToggle`, When idle or Now; its primary, Update.
  Under 48rem a row stacks as Sync's does. Bones from a sample until the
  box answers; a failed read is one line with Retry. No motion.
- **Screens** is one list of computers beside one stage
  (`surfaces/ComputersView.tsx`, `surfaces/computers/ScreenList.tsx`,
  `lib/computers.ts` `screenRows`): a press on a row puts that computer on
  the stage. Its 40px header is the bar of the computer on the stage; the
  place's name stays as its heading for a screen reader, and shows, with the
  `Desktop` glyph, only when nothing is on the stage. A Mac's or a PC's whole
  screen has no thread behind it: its title is the computer's name, its
  line "Whole screen". Only the staged computer streams; a row opens nothing
  (P06). To keep one computer in view while he works he pops it out: the one
  thing in the app that floats, because he asked for it.
- **The bar** (`ComputerBar`, surfaces/threads/computer/ComputerBar.tsx)
  is one 40px row that says whose computer it is and holds every press it
  has. One grammar in three places: docked as the page's header, afloat in
  full screen, the handle of the pop-out. In order: the glyph (the Windows
  VM's screen, the box's page, a window its machine's own glyph as
  `HostGlyph` draws it: the computer's mark, its symbol in its colour), on the
  title's line; the title (13px medium on an 18px line; a press closes the
  page and goes to the thread that drives it; the VM's own name is no
  link), and 2px under it, on its left edge, one 12px muted comma sentence
  on a 16px line (Grounded text: never on the title's line): what it is
  doing in the step's own words, then where it runs ("Clicking Save in
  TextEdit, Landon's MacBook"). The two lines are 36px in the 40px row,
  docked and afloat; the pop-out keeps its one 12px title line. The title
  has the column's whole width, so it cuts only where the row cannot hold
  it. Only the sentence's first fact cuts, at its end; a later fact that
  does not fit drops whole, its comma with it. The place is in lower case after another fact ("…, the box")
  and left out after a card's question. While he drives the
  first words are "You are driving", in foreground; while a card waits on
  him they are the card's question, in foreground. A VM that shows only
  its 4 fps picture says "No live picture to drive", which is why it has
  no Take over. At the row's end, always shown and never behind a hover:
  - **the delay**, a ghost button with the whole delay the app can
    measure ("31 ms", tabular, muted). It is not drawn at all until the
    stream has a number. Opened, a popover lists Delay, Frames, Picture
    and Link. On a poor link the number gives way to "Link poor", in
    foreground; opened, it says "The link is slow", why, and offers Use
    Faster where Windows takes it now and this window's key may change the
    VM's screen (`work.winvm.settings`, admin; held with the link's words
    while the host is away). Poor is one rule
    (lib/video/linkHealth.ts): frames 120 ms late at the 95th centile
    over 3 s, or two `slow` closes within a minute; it clears after 5 s
    clean. Nothing here moves or takes a colour at rest.
  - **Keys**, while he drives the Windows VM: a ghost icon button with a
    tip opening the keys his own keyboard keeps (Windows key,
    Ctrl+Alt+Del, Alt+Tab); a pick gives the keyboard back to the picture.
  - **The VM's menu** (a ghost icon button, "Size, sleep and more"): Size
    (Fit to window, 1280 × 800, 1920 × 1200, 2560 × 1600) and Detail
    (Sharp, Faster), ticked by the host's choice, off with their reason as
    the row's line while a thread holds it or until live resize is on
    ("Set Screen size to Fits my window in Settings, Windows VM", with one
    Open Settings row that opens that row on the Windows VM's page);
    then Sleep and Restart Windows… (a confirm first; off while a thread
    holds it), Sign in to Office and OneDrive… (the sign-in Connections
    walks), Restore points… (Settings' own dialog). A row this window's
    key may not use is not drawn.
  - **Take over** (secondary, only where the computer takes input from its
    picture: the box's page and the Windows VM with its window) and
    **Stop** (a quiet icon button with a tip; none on an idle page). While
    a Take over is in flight (until the computer confirms it and the picture
    takes his input, 12 s at most), the bar keeps Take over, busy
    (`BusyLabel`), holds Stop, and keeps the status line it had: it never
    shows "You are driving" or Hand back early. Once he drives, **Hand
    back** alone replaces them, the page's one primary button, with the
    chord that leaves the picture as a key cap inside it. A Take over that
    fails or is refused, on any computer, says why in one plain sentence
    with the computer named: it takes the status line's place in
    foreground until his next Take over or two minutes, with no toast
    except in the pop-out, whose bar has no status line. A computer that
    granted the press and then never showed him driving reads "The box did
    not hand it over. Try again", never the link's words: the link
    answered. A VM not set up has Open Settings in their place; after his
    own Sleep, Wake.
  - **A whole screen's presses**: Sharper (a `Toggle`, 2,560 pixels in
    place of 1,920; it gives way under 640px), Take over (none while the Mac
    is locked; the Mac may refuse while he is using it, and its why takes
    the line's place in foreground until his next press or two minutes:
    "In use. Try again after 2 idle minutes, or allow Take over in Settings
    there", with no toast but in the pop-out, whose bar has no line; while
    he drives, Hand back alone; a Take over that ended on that computer, his
    Stop there or its switch, takes "You are driving" away here too, and
    "The Take over ended there" says so when his drive stream opened only to
    watch), and Stop watching, a quiet icon button with an ✕, in Stop's
    place: nothing runs on it to stop. It clears his pick, so the stage says
    "Pick a computer" and the stream closes. The pop-out and full screen
    have their own way out and no Stop watching.
  - **The views**, 8px on: Pop out and Full screen, quiet icon buttons
    with tips.
  Under 640px of its own width the delay and Pop out give way, whole;
  under 400px Full screen too (a click on the picture opens it). While the
  host's link is down past its grace (`useHostHeld`), every press
  that goes to the host (Keys, the VM's menu, Take over, Hand back, Stop,
  Wake) stays where it is, disabled, the link's words its tip; inside the
  grace nothing changes, so Stop is in reach through a blip. A press this
  window's key may not use (`computer.drive`, `computer.stop`, the VM's
  wake and settings) is not drawn (`useLinkMay`). A picture that
  stopped is a plate with Retry, in the pop-out too. Afloat
  in full screen it gives nothing way. No toast says the
  leave chord: Hand back wears it. While he drives, Escape is the
  computer's key and never closes the page. Leaving the page with nothing
  else of his showing that computer hands it back by itself 1.5 seconds
  later (lib/driveHold.ts); so does picking another row in Screens, unless
  he picks it back within the moment.
- **The stage.** One computer has the page (`ComputersPage`, the layout
  in `lib/stageLayout.ts`). Its picture has all the room under the bar,
  16px in, and sits in the middle of it both ways, in its own shape
  (`fitStage`, the fill rule). A whole computer's screen (the Windows VM,
  a Mac's or a PC's whole screen) fills that room: it is the computer. A window's picture (a Mac's, a
  PC's, the box's page) is never drawn past twice the stream's own
  pixels, so a small window stays small instead of turning to blur, and
  grown past them it is drawn at a whole number of screen pixels to each
  of the stream's (1:1, 2:1) when that costs at most a fifth of its width.
  Drawn at two or more screen pixels to each of the stream's, exactly, its
  pixels are doubled crisp (`image-rendering: pixelated`); at any other
  scale it stays smooth. It takes the box's one display and is where he
  drives. When Windows sends a separate hardware cursor, the picture uses
  that shape as the native cursor while he drives. Its size follows the
  picture in whole device pixels and its hotspot scales with it. The Mac's
  arrow shows before the first shape and for shapes over 128 CSS pixels.
  A fully clear shape hides the cursor. A watcher sees the ring on a
  thread's click and no hardware pointer while he drives.
- **The list** sits beside the stage on the right, 176 to 240px wide and
  16px from it, so the picture's left edge stays under the bar's title; it
  scrolls in its own column. Under 640px of page it goes under the stage,
  one column. The page never scrolls sideways. It has no pictures: a row is
  one `ItemButton` on one 32px line, the computer's glyph (the bar's: a
  laptop for a Mac, the desktop for a PC and the Windows VM's screen, the
  box's page), its name in 13px medium, cut with a tip, and at the row's end
  one muted 12px word only when it is not simply up ("In use", "Locked",
  "Asleep", "Offline", "Reconnecting…", "Signed out"; the VM's "Asleep",
  "Waking", "Not set up"). First the computers he may watch (his Macs and
  PCs, never this window's own, never a given or managed one:
  `screenMachines`) in his order, the Windows VM, always named so, where its
  box stands; they never move. Then 16px, "Being driven" in muted 12px, and
  each thing an agent drives, the one that acted last first, the amber
  waiting mark before its title while a card waits and no end word. The
  label and group are absent with nothing driven. The staged row wears the
  selected fill (`muted`) and `aria-current`, and says no word: the stage
  says it. A press steps the fill at once and nothing scales. Each row is a
  button in Tab order, Enter or Space picks; the arrow keys do not pick, or
  a keypress would open a stream.
- **Which one has the stage.** His press this visit; else the one kept from
  before; else, as the view opens, the one a card waits on, then his
  remembered pick while it is still listed (`docket.computers.stage`, per
  window), then the thing that acted last; else none, and the stage is one
  `Empty`, "Pick a computer", no line. Nothing moves to the stage by itself
  while he watches: a stage whose row went asks for a pick. His remembered
  computer whose row comes after the view settled (the Windows VM's state
  arrives late) still takes a stage that has stayed empty since the view
  opened, until he presses Stop watching. A pick is at
  once, with no motion; the computer he left stops streaming (a whole
  screen at once), and a drive held on it is handed back.
- **The picture** is the Computer section's viewport with no cap of its
  own (`fill`): its place sizes it. Every face it has takes one size: the
  stream's frame, else the last frame that window saw of that computer,
  else the VM's 1280 by 800, through the stage's fit, so nothing moves when
  one gives way to another. A skeleton until the first frame; a click on
  the stage's picture opens full screen. A session this desktop may not
  draw is one muted line in the box's place, naming the machine: "Shown on
  Studio only". The browser /ui draws the list and the stage's bar, with no
  picture at all.
- **The faces.** Each state has one: a plate of words, centred (13px
  medium, a 12px muted line under it, a spinner where it waits, one press
  where it has one), over the last picture washed back (`Plate`,
  Viewport.tsx), or over the bare box where there is no picture to keep.
  A Mac's or a PC's whole screen at its lock screen: "Locked", on the bare box, with
  no stream asked. Offline: "Offline", "Since 9:14 AM" where known; asleep:
  "Asleep"; its key refused: "Mac mini no longer lets this computer in"; each
  on the bare box, read from the computer's one state, with no stream asked,
  no press and no Take over in the bar. One the computer would not show says
  why and what to do there ("Screen Recording is off on Mac mini", "Turn it on
  for Docket in System Settings there"; `screenRefusedWords`), with no press
  but for two, both "Mac mini can't show its screen": an old Docket there,
  "Update Docket there", with Open Updates; and a capture that failed, "The
  screen capture did not start", with Retry (full screen and the pop-out say
  that one line, with Retry; the bar after a Take over, "The Take over did not
  start"). A screen stopped there (his Stop on its
  sign): "The picture stopped", with Retry. A PC's secure desktop that is not its lock (a UAC prompt,
  Ctrl+Alt+Del) comes in the picture itself: the service's plate, the last
  picture dimmed with a padlock. Asleep: the desk the VM slept on, "Asleep", "Since 1:14 PM". Waking:
  "Waking the Windows VM", "6 s of about 13", counted against the keeper's
  median of its last five wakes ("6 s" before it has one). The stage's
  picture fits the page's measured room; before it is measured the picture
  takes the page's width, never a fit to nothing. Connecting: the last picture under a
  lighter wash, which fades out over `--dur-base` once the first frame is
  on the canvas; nothing moves. Lost (the host's link down past its grace, as the
  bar's presses are held; a shorter drop keeps the picture): "Reconnecting
  to the box…" (the host as a line says it, `nameInLine`), "Try 2 of 5", then "The picture stopped" with Retry; no
  stream is asked for meanwhile. Not set up: "The Windows VM is not set
  up" on the bare box, and the bar's one press goes to Settings. The
  keeper's own work (a restart, going back to a restore point, a move to
  live resize) says its own words with a spinner and no press. A failed
  wake says why, with Retry. A box build with no helper for the VM
  (`blocked`): "Can't wake the Windows VM" and the cause, no spinner and
  no press, and no wake is asked. "The preview stopped" and Retry are for a
  stream that truly ended with the host linked. The host keeps the desk
  as it goes to sleep (QMP's screenshot, a JPEG under
  `<userData>/winvm/picture/`, `work.winvm.still` under the rule its video
  has).
- **The Windows VM** is one tile in every state, titled by the thread that
  holds it, or "Windows VM" when no thread does (then idle: no Stop, no
  working mark). Its picture is the VM's own under its name, whichever
  thread holds it, so the tile stays one element as the holder changes and
  as it sleeps and wakes. On the stage a VM asleep or going to sleep wakes
  by itself only when his press on its row put it there this visit, and not
  after his own Sleep; on the stage as his remembered pick it waits,
  "Asleep", "Since 1:14 PM", with Wake in the bar, and a press on its row
  wakes it. A key that may not wake it asks no wake and sees it asleep; past
  the link's grace no wake is asked, and a failed wake's Retry is held. Off the stage it waits for his press on its row. Take over on a VM that is not awake wakes it and then takes over:
  one press. It has no Pop out or Full screen until it has a picture.
- **Nothing in the list** (one Mac, no box, nothing driven; or `/ui` with
  nothing driven) is the one `EmptyState`: "Nothing is being driven",
  "A browser or an app an agent is using shows here, live." No action, and
  no list. While a connected computer has not answered, the page is bones
  from a sample instead: three rows in the list's place and one bone in the
  stage's shape (16 by 10, at most 960px wide); a computer's failed read
  counts as its answer, so the wait ends. With every computer away it
  is "Not connected to the box" (each named mid-line, "the box and
  Studio") with no line; with some away, the idle line names them in the
  description's place ("Not connected to Studio.").
- **Full screen** (`FullWindow`, lib/fullWindow.ts, its own chunk; main's
  fullScreen.ts): one computer over his whole display. The window itself
  goes full screen (on a Mac on this Space, at once, with no menu bar or
  Dock) and the picture fills it on `matte` (black in both themes, so no
  words sit on it), centred both ways, with no inset: a whole computer's
  screen as large as the display allows in its shape (the 1280 by 800 VM
  is 2880 by 1800 points on a 3200 by 1800 display), a window's picture by
  the stage's rule. The bar floats over the top edge's middle on the
  popover's ground, 8px down and at most 560px wide, hidden until called:
  the pointer resting 250 ms on the edge's middle 240px (the one part of a
  maximized Windows app with nothing to press), or ⌃⌥. It comes by
  opacity and 8px down over `--dur-base` on `--ease-out`, goes over
  `--dur-fast` on `--ease-exit` 600 ms after the pointer leaves it, never
  while one of its menus is open, and comes by itself once when the link
  turns poor. Pop out and Leave full screen sit at its end. ⌃⌘F leaves
  (and from the Computers page takes the stage's computer in: View →
  Enter Full Screen); Escape leaves when the picture does not hold the
  keyboard; a double click on the picture leaves when he does not drive.
  While he drives, the picture holds the keyboard as the computer's own:
  ⌘ is Ctrl, ⌘ alone the Windows key, ⌘Q Alt+F4, and no app shortcut
  runs; ⌘Tab and ⌘Space stay the Mac's. The two ways out are said once on
  each entry where he drives, for three seconds: one quiet line at the
  foot of the display, 24px up, centred, on the popover's ground (12px
  muted, `rounded-lg`, `shadow-overlay`, a ring), each way a key cap and
  its words, 16px between the two: "⌃⌥ frees the keyboard" (the picture
  goes to Hand back, and the bar comes) and "⌃⌘F leaves full screen"
  (Ctrl+Alt and F11 off a Mac). It fades in over `--dur-base`, out over
  `--dur-fast`, takes no pointer, and goes at once on Hand back. A click
  on any live picture or the bar's Full screen opens it, the picture
  growing from where it was over `--dur-slow` on `--ease-out` (reduced
  motion: a fade over `--dur-fast`); the key's entry has no motion. The
  VM going to sleep under him lets the keyboard go and shows its asleep
  face. A window he had full screen himself stays so when it closes. It is
  another canvas on the stream the place already plays, never a second
  stream.
- **Pop out** (`PopOut`, lib/popOut.ts, main's popOut.ts): a small
  frameless window over every app, every Space and every workspace, with
  no place in the Dock: the bar on top, 36px, as the window's handle (the
  title 12px medium and truncating, Keys while he drives the VM, Take over
  or Hand back (xs) and Stop where the stage has them, then Back to the
  page, Full screen and Close, quiet icon buttons with tips that open in
  its own window), and the picture under it, fitted in its shape by the
  stage's rule. It opens without taking the keyboard, at 384 by 276 the
  first time and where he left it after, takes any size he drags it to (no
  smaller than 240 by 186), wears the main window's styles and theme and
  follows a change, and closes when its computer leaves or the main window
  closes. Back to the page brings the main window in front with that
  computer on the stage. Full screen (or ⌃⌘F) takes it over its own
  display, its picture on `matte`. The main window draws it, on the
  stream it already plays: it is never a second stream.
- **The Windows VM's page** (`computers/Winvm.tsx`, page `winvm`): a page
  of its own in the Computers place, opened from its line under the
  computer that keeps the VM, and only while one does. Its first row, "Windows", says what
  the machine is doing in a few words ("Not set up", "Asleep", "Awake", the
  keeper's step while it works) with the one press that fits, secondary:
  Set up, Wake or Sleep, spinning while the keeper works; a failure is the
  row's red line. Once set up: "Sleeps after" (15 minutes, 30 minutes, 2
  hours, Never), "Screen size" (Fits my window, 1280 × 800, 1920 × 1200,
  2560 × 1600; "Used when the VM is set up again" under a size where live
  resize is off, since Windows keeps the size it was set up at through
  every sleep; Fits my window there asks first, since Windows restarts
  once), "Picture quality" once live resize is on, and "Restore points" (a
  row that opens a dialog of the points, newest first, each with Go back…
  after a confirm naming what is lost, and Delete… after its own; Save a
  point at its foot; saving and going back only while it sleeps; a bone
  holds its count's line while the points are read). The VM's Office and
  OneDrive sign-ins and its edition's end are Connections' rows, never
  this page's. A job's page has "Windows VM" under Computers its threads
  may use, a switch shown only where its computer has the VM.

#### The canvas pane

Every kind's body is built on the pane's frame (the tab row, the kind's
bar, the fold, the review stepper, the selection bar and the composer's chip
row); the slides kind's PowerPoint side is "Open in PowerPoint" in the
`EmptyState`'s title, the bar keeping what waits in TempCode and Review. A sheet's
chart axis is 12px, not the prototype's 11px (the type scale allows 11px only
for key caps and menu labels). Around the canvas, the Outbox, Back from Away,
routines, house rules and Settings' Work pages are built to the rules below, but
for the routines' week grid, which is not.

A Work thread opens an item (a mail, a document, a sheet, a PDF, slides,
an image or a video, a live browser, a compare or History, a meeting, a
form, a dashboard) in the split view: the item on the left, the thread on
the right, never under 360px, one conversation toggle that folds it away
(docs/LAYOUT.md "The canvas pane"). Help inside a canvas is always the
thread; nothing answers inside the canvas.

- **A file from outside** (a drop from the desktop, Open file… in ⋯, the
  File menu's Open File…): a Work thread's or Work draft's pane takes a drop
  anywhere but the composer's box, and a Work view anywhere.
  While a file is over such a place, the place it will show in draws the
  document surface's wash (`muted` 70%, 12px inside, a hairline, 8px radius,
  one 13px muted line, "Drop to open"): the canvas when the thread has items,
  else the pane. Nothing moves while a file is dragged. The composer's box
  keeps its own wash and its meaning (attach: the whole box on the card's own
  fill under the accent tint, so the field's words never show through, and
  one 13px muted line, "Drop to attach"), and a surface that takes files
  itself (a document, an empty meeting, Mail's composer) keeps its own. While
  the file goes up the pane says "Opening <name>" beside the spinner, with a
  4px bar once the file is 4 MB or more and a ghost Cancel: centred in an empty
  pane, else a 36px row at the canvas's foot under the item; nothing else says
  it. A file no kind shows is one toast, "No viewer for <name>", whose one
  action is Add to the thread as a file.
- **A file opened from Files** is the file, not a chat: it opens in a tab
  of the Files place, in its viewer under its own header, and no thread is
  made for it until he sends in the chat Ask docks beside it ("The Files
  place"). Where the workspace's host is a release
  behind and keeps no tabs, it opens as it did before: the item in a new
  thread's canvas with the thread folded away, and the thread that already
  holds it shows it again. An item whose viewer fails, with nothing to
  show, is the centred `Empty` in the body's place: "Couldn't open this
  document", the reason in his words (`workErrorWords`, naming the pane's
  computer: "The box is not connected. Try again once it is back."), and
  Retry (`OpenFailed`, work/canvas/FetchState.tsx); never a red line
  over a blank pane. Every kind names itself ("Couldn't open this mail"),
  and the title never stands alone: a fault in the viewer's own code is
  "Something in this viewer failed. Retry, or close the tab and open it
  again.", a read LifeOS refused "LifeOS could not answer. Try again in a
  moment." A mail whose editing view fails keeps the draft on screen read
  only under the state line ("Couldn't open the draft to edit", the reason,
  Retry). The document, the sheet, the PDF, the deck, the
  media viewer and the meeting all draw it, as do History and its Compare
  ("Couldn't open this history") and a document the editor could not open
  ("Couldn't open this document"); a Keynote file he must export
  first has no Retry. A LifeOS note LifeOS keeps as text is no failure:
  its markdown is drawn as a page, read only, in the document ladder, under
  the quiet line "Read only · LifeOS keeps this note as text." (or "This
  note is too long for LifeOS to make a document of."), its one press Make
  it a document only where LifeOS would make it one. The state line stays for a failure that leaves
  content shown (a picture the deck could not draw, a version beside the
  one shown, a task not filed).
- **The tab row** is 36px on `sidebar`, as the title bar's strip: tabs
  28px on the strip's chip shape (6px radius, 2px apart, 6px from the
  row's ends), the kind's 14px glyph, the name, no dirty dot; the selected
  tab is `sidebar-group-selected` with foreground text, as the Files row's
  (`muted` on `sidebar` can barely be seen in light; dark sets the token to
  `muted`). One item alone is its glyph, its
  name as the split view's 14px semibold title and one 12px muted fact.
  Each closes by its own ×, the Files tab's (a 24px ghost glyph in
  `muted-foreground`): on the selected tab and on the tab under the
  pointer, lying over the tab's end, and always right after a lone
  item's name. Every tab keeps the close's room, shown or not, so a name
  is cut at one point and nothing moves under the pointer. Past what fits
  the selected tab keeps its name and every other gives up the same part
  of its own, down to 128px (`tabShrink`, `tabMin`, the Files row's rule),
  and then the row scrolls.
- **An HTML file** is drawn as its live page, edge to edge under the file's
  one header row, on `paper` in both themes, as a browser draws one that
  names no colour. The row ends in Reload, Open in browser (the editor's
  pane, for a file on this computer) and Preview or Source, Markdown's
  switch. A page that cannot be read says so in one sentence.
- **The kind's bar** is 32px on `background` (the editor's `FileHeader`
  row), 12px muted, in a fixed order: other people as 20px avatars (a
  guest whose address his window knows wears the face Mail finds for it,
  swapped in with no motion), the
  mode ("Agent suggests" or "Agent writes", a quiet menu button), the
  kind's own tools, Download and Save to workspace (a copy of someone
  else's file: a mail's attachment), History, then the review stepper at
  the end. A kind
  with nothing to put there draws no bar, nor does a shut item (a centred
  failure, a PDF's password ask) or one whose quiet line ends with
  History; a bar whose tools all give way in its narrow form draws none
  there. A mode that cannot change has no menu: why it is fixed is its
  tip. A second file beside a Files
  tab's own leads the bar with its glyph, name and save line and ends it
  with its close, one row level with the bar beside it. A quiet line's cut
  reason is a Tab stop with its whole words in a tooltip, as a state
  line's detail is. The agent suggests on what
  other people can edit and writes, with history and Undo, on what only
  the person sees; the mode says which.
- **Agents in the kind's bar.** A Work subagent at work on the item (it
  touched it in the last ten seconds and its row works) is drawn among the
  people, after them, as Work's 20px face with its role's glyph
  (`AGENT_GLYPHS`) in the initials' place, ringed 1.5px in its presence hue
  (a hue rings, never fills), lapping the face before it by 6px. Faces in
  all are three at most, then a count ("+1", "+2") whenever more than three
  are in the item. Its focus outline stands outside the hue's ring. Each has a `Tip` of its thread's title
  and a press that opens that subagent in the chat's place; the face is
  never the only way in. Under 560px of item (`BAR_NARROW`) the agents go
  with the people. In a subagent's own view its own face is left out.
- **A busy tab**: a tab whose file a working subagent wrote in the last ten
  seconds draws working's
  still dot (6px, `foreground`) in its glyph slot, in the lone title and
  among tabs alike: one moving mark a row, so the dot, never the spinner,
  and the slot keeps its 14px so the name never moves. Its accessible name
  ends ", being written". A read, an open or a suggestion draws no dot: its
  agent's face says it is there.
- **The review stepper**: Previous, "2/6" tabular, Next, Reject (ghost),
  Accept (secondary). It is the one place to accept or reject inside the
  item. A kind whose changes he takes as one (a Microsoft form) shows
  Accept all after Accept while two or more wait: Accept all is then the
  secondary and Accept steps back to ghost; its result is one toast,
  "Accepted 3 changes" or "Accepted 2 of 3 changes" over the host's
  words for the one that did not take. Otherwise Accept all and Reject
  all live in ⋯ (Reject all always does), under the kind's own verbs
  on the item (Export transcript, Download recording), each row a glyph
  and a verb. The current change is
  outlined. A move counts as one change, tinted where it lands and where
  it leaves. After a direct write the stepper's slot holds the settled
  line ("Wrote 2 sections, 2:04 PM") with Undo; under a save line that
  already says 2:04 PM it is "Wrote 2 sections".
- **A mail's attachment** waits for the host's copy in the document's
  bones; from a megabyte, the first line is a 4px bar with "2.1 of 8.4 MB"
  in 12px muted tabular figures beside it. A failed fetch is the kind's
  failure (`Couldn't open this PDF`, the sentence, Retry). A mail's file
  of any kind is read only until it is kept: its bar draws no mode, no
  stepper and no History, only the kind's reading tools, Download, Save to
  workspace and ⋯; a document also has no Share, and Keep as document in ⋯
  makes it his. In the Mail view
  the reader's half holds the items at the left and the mail at the right,
  the toggle a Mail glyph named Mail.
- **The state line** is one line across the surface for a source that
  cannot be reached while its content stays: glyph, a medium word in its
  tone, a muted detail, one action, 32px, a hairline under it. Never a
  second banner. Amber is for a line that needs him; how an item is, with
  nothing asked ("Read only" and why on a sheet, a deck or a document he
  may not change; "Moved." and "The copy from Nov 16, 9:12 AM" on a PDF
  whose file moved), is the quiet line: 12px muted, the word
  medium, its one press a link, a hairline under (`QuietLine`, tone
  `quiet`). A state line whose word wraps (a long computer's name) puts its
  detail on a 12px line of its own under it. A sheet he can only read, or whose file moved, ends that line
  with History (`StatusLine.history`) and its bar offers none, so the sheet
  has one row above the grid, as a read-only deck's line ends with Present.
  A document gone offline asks nothing of him either: its quiet
  line ("Offline." and "Edits stay here until the box is back.", naming
  the computer) is laid over the text's 32px top padding, never above it,
  so the text does not move when the link blinks; it shows after 1.5 s. In
  Pages it lies on the stage's own ground, and the stage always keeps 32px
  over the first sheet, so it covers neither the sheet nor paints a band of
  page colour across the grey, and the sheets never move when it comes or goes.
- **The selection bar** floats over any selection in any kind, on the
  transcript's selection menu recipe (surfaces/TranscriptSelectionMenu.tsx):
  the popover fill at its 12px radius, a 4px inset and 24px ghost buttons
  at the 8px radius, so it is 32px tall. Ask comes first, with ⌘L (Ctrl+L
  off macOS), then the kind's own controls. Ask puts the selection in the
  thread's composer as a chip.
- **A chip in the composer** says what a message is about (a task, a
  mail, an event, a selection: "p. 6, clause 7.2", "0:42 to 1:05, trailer
  v3.mp4"): 24px, the `muted` fill, 6px radius, a 12px muted glyph, the
  label at 12px, a 16px remove control. The chips are a row of their own
  inside the composer's box, over the field and under any attachments, 4px
  apart, 8px from the box's edge. A chip alone can be sent. `@` offers
  Work's things in the composer's one list: each kind a group under its
  quiet label (Tasks, Mail, Agenda, Projects, People, Documents, Items,
  Outbox, Routines), a row its 14px glyph, the label, one muted fact and a
  time at the end; they lead the list in a Work thread. A pick is a chip,
  never text. The sent bubble draws its chips the same way over his words,
  4px apart and 8px above them; one that opens something takes the hover
  fill and presses to 0.96, one that does not is a label.
- **Avatars** are Work's one face (`Face`, work/mail/face.tsx): initials
  on `muted` on `image-outline`, 11px medium, one letter under 24px and two
  from 24px, 20px in the bar, 24px in lists, overlapping 6px with a 2px
  `background` ring. The canvas bar, media notes, History, Share and the
  projects kit draw the same part.
- **Share** is a ghost extra-small verb in the bar of every document and
  sheet, and Share… in More, in File and in a Files row's menu; each opens
  one sheet, the medium modal: "Share" over the item's name, then For (a
  field, the link's label), Who can open (a select: "Anyone with the link",
  "These people", "Anyone at"; under a rule one field 8px below it for the
  emails or the domains, parted by commas or spaces and tidied as kept when
  he leaves it; what is wrong with the rule is a 12px red line under the
  field in `accessRefusal`'s words, once he leaves the field or presses
  Create link, never while he is choosing; the host's own refusal, "This
  computer cannot mail a code yet.", is the form's error line), Can (a
  toggle row, only where there is a choice), Download (a
  toggle per format of the kind, a document's or a sheet's, none pressed
  meaning no download; no row for a project) and Ends (a
  select); Create link puts the address in the form's place, once, with Copy,
  and the footer's start holds New link. Under a rule the line below the
  address gains one sentence: "Opens for anyone at purdue.edu, by a mailed
  code." ("ken@acme.com", "3 people" for named emails). Under a hairline, the item's live
  links, 44px rows: the 24px face, the name, one 12px muted line ("Edit,
  made Nov 20, opened Nov 22 3:10 PM, until Dec 20", no role where there
  is no choice, a rule as one clause after it, "Edit, anyone at purdue.edu,
  made Nov 20", and no clause for anyone with the link; `linkFacts`,
  guests/api.ts, the one way a link's facts are
  said, Settings' Guest links adding what it is to) and a ⋯ menu: Replace
  address…, Who can open… (the small dialog "Who can open" over "Link for
  {name}": the same select at the dialog's width and its field, Cancel and
  Save; Save spins while the host is asked, its refusal stays in the dialog,
  and a rule left as it was asks nothing), People… (only on a link with a
  rule: the small dialog "People" over "Link for {name}", 44px rows with no
  face yet: the name at 13px, under it one 12px muted line, "ken@acme.com,
  last seen Mon 2:02 PM", "in it now" or "not opened yet", and a ghost
  extra-small Remove at the row's end, which asks first, "Remove Ken
  Adams?"; the removed stand under the others, the name muted, the line
  "ken@acme.com, removed Nov 22", the press Allow again, not asked; a press
  spins on its own button while the rest wait, and the host's refusal takes
  that row's muted line; nobody yet is one 13px muted line, "Nobody has
  proved an email yet."; the footer is Done alone; an ended link's people,
  reached from Settings, have no press), the roles as radio rows, "Guest can download" with a check
  row per format, Revoke…. Replace address… and Revoke…
  each ask first; Replace shows the new address once, with Copy, in the
  form's place (in Settings, in the link-made dialog); Revoke has no Undo,
  since an old address must never open again. No links: nothing under the
  form. A document or sheet no link can
  take shows one 13px muted line in the form's place, saying what to do
  instead, and Done; until the host answers for the item the sheet is the
  form's bones with Create link greyed, never a form it then refuses. A file
  in a place others open takes no guest link: its Share reads "Share in
  Teams" ("Share in OneDrive" for his own) and opens the file's own page in
  his browser, only where the workspace's host knows that file's page in his
  tenant (a document kept for a Teams Word file goes to the Word file's);
  where it knows none, a Files row's, and a document's or sheet's header's,
  is greyed with "Share it from Teams." (a press made before the host
  answers, the header's, File → Share…'s or More's, waits for the answer,
  the header's Share busy meanwhile: its glyph turns to the spinner in place;
  a press answered so, and File → Share… or More on the greyed button, says
  "Share it from Teams." in one toast).
  A Purdue workspace's sheet holds one 12px muted line,
  wrapping, under the form, saying what the rule as chosen lets out. A gated link's chip says its rule
  between the role and the end ("Edit, anyone at purdue.edu, until Dec 29"),
  and a held mail's line for it ends ", opens for ken@acme.com by mailed
  code" (`shareLine`). **History** on a document or a sheet opens the item's history as a tab of its own
  (in a Files tab, at the file's side, where a second file sits; "Compare
  and History" below);
  Export is a dialog with one choice (the format, a `FieldRow` with its
  select; one muted line under it only when comments or suggestions stay
  behind or go with it). A file dragged over a document's surface draws a
  `muted` wash 12px inside it with a hairline and one 13px muted line
  ("Drop to open as a document"), then the spinner and the file's name
  while it opens (work/formats/Import.tsx). Open from Google… is a row of
  the frame's ⋯, above Close; its dialog is Export's shape with one choice,
  the account, and Choose files shows Google's Picker in the browser. A
  Google Doc's own verbs (Write to Google, Read again from Google, Open in
  Google) come first in its ⋯; that Google moved is said once, in a toast.

The kinds, each a hand-made body built from components/ui:

- **Mail.** The kind opens a draft; the mail it answers sits above the
  composer. An agent's edit is in the draft at once and lands in the open
  composer; the bar holds no stepper, since nothing on a draft is taken or
  left. Send goes through the Outbox's press.
- **Sheet.** A selected cell or range is the 2px `accent` outline, the one
  place the focus ring marks content; the range fills with `sel-bg`, and
  its row and column headers take `muted`. Another person's cell is their
  presence hue as a 2px outline with their name on its right edge. A
  change is one cell or one run of neighbours. Columns keep the file's
  widths and scroll; a number never clips. A sheet's charts and pictures
  wear its theme's colours ("Work editors": a sheet's charts and
  pictures). A Microsoft-hosted file has a switch in the tab row
  beside ⋯ ("TempCode", "Excel"); the hosted app then fills the body edge
  to edge and our formula bar and sheet tabs go. An opened Excel file that
  holds what only Excel does says so at the end of the kind's own tools
  in the bar, under the switch it explains and apart from the mode's
  word, in the bar's own 12px muted text with no glyph and no chip: "2
  pivot tables and macros open in Excel". The line is never cut to a stub:
  where the bar cannot hold it whole it goes whole before any control
  does (`data-narrow-hide`: the narrow bar, or a slot too tight for its
  tools), and the switch keeps its tip.
- **Document.** The shared block editor in a 672px measure, a 52px
  leading gutter for the block handle, a 24px glyph rail in the trailing
  gutter when 24px is free, and a margin column (24px gap, 272px card)
  from 1104px of canvas; under that the outline wins on a long document
  and the cards go under the text. The margin cards hold comments; a
  change is accepted only from the bar's stepper. The agent's words arrive by `REVEAL`. Underline and
  Strikethrough leave the selection bar under a 520px text width.
- **PDF.** Paper on `stage`, 12px between sheets, a 24px side inset (12px
  narrow), Fit width from 0.3 to 1.25 or 100, 125 or 150%, a 232px margin column 16px
  off, a 76px thumbnail rail (60px narrow). Margin notes are 13/20 muted,
  foreground when picked. A citation in the thread ("p. 6, clause 7.2")
  is a link that scrolls the page and marks the clause with `sel-bg-paper`
  until Escape or a press on the page. A highlight is the paper's ink at
  22%; from the press until the host makes it, the words keep the
  selection's tint.
  A field the agent fills is a suggestion; signing is never the agent's.
- **Slides.** A 96px thumbnail in a 140px strip, a 3px tint frame at 6px
  radius round a 3px-radius slide, the stage on a 16px inset, filling the
  pane at Fit (as wide as the room, short enough that the notes start on
  screen) or the slide at 50 to 200% of its own size (100%: 96px an inch)
  from Zoom in the bar, scrolling where it is wider; a four-column grid at 12 by 16 gaps, a 164px outline preview.
  Notes under the stage are 14/22 under a 12px medium muted "Notes": where
  he can edit the deck by hand a borderless field in the same type, "Add
  notes" when empty, kept after a 2s pause, on leaving it and on Escape,
  as the typing box is. The
  TempCode and PowerPoint switch sits in the tab row, as the sheet's does.
  Its PowerPoint side is the empty state "In PowerPoint" with the computer
  it opened on as its line ("On the box", "On this Mac"), so from another
  computer he knows where the window is.
- **Images and video.** The frame at radius 8 on `stage` with a 12px
  inset; the scrubber a 24px hit row with a 4px `track`, a 12px head and
  2 by 6 ticks in `success`; the transport 32px; list rows 32px or more on
  a 36/20/1fr grid, a person's name (13/20 medium muted) on its own line
  over the comment's words in the 1fr column, so every comment's words
  start on one edge; a side list 240px, under the body below a 600px body.
  Ask on a stretch or a region chips "start to end, file" or "Region of
  file". The transport has a Comment button that notes the frame shown,
  with no selection; an image region's selection bar has Comment, not
  Copy. Full screen holds the whole player: the frame grows to the
  screen less the track and the transport, which come with it. Two
  versions compare inside the item, side by side on one
  transport, chosen by two pickers in the bar, never as a compare tab. A
  note for a shared review service is a suggestion here and a held "Post
  on …" in the thread, never a canvas button.
- **Meetings.** A 40px player row with a 24px wave; turns 8 by 12 inside,
  radius 8, 2px apart; topic rows 13 medium on 36px with 12px tabular
  times, an open topic inset 34px. Tasks found in a recording are
  suggestions at their turn; Accept files them in LifeOS. A recording
  that fails keeps its player; the empty kind offers one Choose a file.
  Once notes exist, a Notes and Transcript switch leads the body. Find
  sits after the mode, and the mode is the fixed text "Agent writes".
  An unnamed speaker's first turn says "Sounds like <name>" when a kept
  voice matches, as a 12px muted line under the name on its edge (the name
  and the minute stay one line; a turn with no guess has no such line);
  naming a speaker offers Use and Forget this voice.
- **Live browser.** The Computer section's viewport rules in the body:
  the page as video, as wide as the body and no wider than its own pixels
  (the box's page, 2560 by 1600 pixels, is 1280 points wide on a 2× screen), on the
  body's inset; a held submit's kept picture takes the same frame, so the
  two swap without a jump. A click on the live page opens its full view.
  The 4 fps picture, shown where video is not to be had, is a copy the
  host scaled down (960 on its long edge at most): it is drawn up to its
  width in CSS pixels, not held to its own pixels as video is, or on a 2×
  screen it would be half the width the video has.
  While he drives, the page is his keyboard and wears the focus ring for
  as long as it holds it; Tab and Escape are the page's, and Ctrl+Alt
  alone (⌃⌥) sends the keyboard to Hand back. One toast says so, once a
  launch: "Press ⌃⌥ to leave the page".
  Its bar holds the host (12px foreground, a lock glyph, never a
  field), who drives (12px muted, foreground while the person drives) and
  one verb, in place of the mode. In a narrow bar the host and a held
  act's site give way whole; the act's verb stays. Where it runs is said once, in the
  page title's tooltip under its name ("Landon's MacBook"), never a smaller
  word after the title. A held submit ends the
  bar in the one primary named for the act ("Submit in Arbiter") with
  Discard as a ghost, and never counts down. The agent never types a
  password.
- **The browser pane** (One Docket; docs/agents/browser.md) is the one live page whose address is a field: its bar,
  36px on `background` with a hairline under it, holds Back (lit only when the page has history), Reload (Stop while
  the page loads), the address, the page count when there are several, ⋯, and the one verb at the end. The address:
  the page's host in foreground, its path muted and decoded, a 14px globe before it, a loopback host always
  `localhost`; a web page over plain http has the open lock in `warning` in the globe's place (Tip "Not secure"); a
  search from his words shows the words, the search glyph before them. Pressed, or ⌘L, it is the kit's 28px field
  combobox holding the address (or his search words) all selected, over "This thread's servers"; it takes any
  address, or words to search; one that does not open keeps his text and says why in the list's one muted row;
  Escape gives the keyboard back to the address. ⋯ holds Fold beside the thread, New page, the files the page saved
  under a "Saved" label (each shown in its folder on a press) and Close page. The verb: Take over as `secondary`
  while the agent drives and as the primary when the thread asked him to take the page, Hand back as the primary
  while he holds it; both show `BusyLabel` while in flight (bounded to 10 s, one internal retry on fast transient IPC
  errors). When Take over or Hand back fails in the seated pane, a 32px `role="status"` strip sits under the bar with a
  hairline beneath it, matching the ask line: muted lead ("Couldn't take over:" / "Couldn't hand it back:"), 12px
  foreground reason (worded through `workErrorWords`), and a quiet dismiss ✕ button, clearing after two minutes or on
  the next press or driver change and never hiding a pending sign-in band. In the folded float, a failure raises a toast
  carrying `"<page title>: <why>"`. What the thread asked of him is one 32px line under the bar, "The thread asks:" muted, then its
  words, a hairline under it, until he takes the page. While he drives, what a browser would show him of the page
  is one toast each: a dialog it raised and its answer ("The page asked: “…”, answered Cancel"), a download that
  landed (Show in folder) or was refused (why). A page loading draws a 2px accent
  band along the bar's foot, still where motion is reduced. In a narrow bar the path gives way first, and whole
  before the host loses a letter. While he drives and the page holds the keyboard it wears the one focus ring, the
  page 2px inside it; ⌃⌥ puts the keyboard on Hand back, and one toast says so once a launch ("Press ⌃⌥ to leave
  the page"), never where the row holds the page alone. A page that did not load is `EmptyState`, its words by why:
  "Can't reach localhost:5173", "The dev server stopped answering."; "Can't reach example.com", "The site did not
  answer."; "No site at example.com", "Check the address." (each with Try again); "This page stopped" with Open
  again; "example.com doesn't open here", "Pages can't reach this computer or your network.", with Open in your
  browser as `secondary`; "example.com isn't safe to open", "Its certificate is not trusted." Folded, the page is a 288px still in the thread's
  top right on the popover fill (12px radius, the overlay shadow) over a 36px row: globe, title, the grow press, the
  verb; a bone until its first still, and in a row 960px wide or more the thread keeps 320px clear on its right for it. In a row under 680px the page takes the width and a Thread glyph stands before the verb. A thread's ask to
  sign the page in with 1Password is a band under the bar, on the bar's background with a hairline under it, so the
  live page stays in sight below it: the amber mark on its first line, "Sign in to admin.fernhill.example" (13px
  foreground; the site is never cut, it wraps), under it on the same edge the item and its username (12px muted),
  then Allow once (the primary), For an hour (`secondary`) and Not now (ghost), wrapping under the words in a narrow
  pane; the item's title gives way before the username. It does not name the thread: it shows only beside it. The
  thread's row and the line above its composer say "Sign-in waits", the line with Show. Allow waits for Touch ID; a
  cancelled one says nothing. Allowed, the band reads "Signing in to admin.fernhill.example…" with the spinner in the
  mark's place, then goes, or says "Couldn't sign in. The site didn't take it." with the red mark for six seconds. The agent's pointer is a
  pointer with a few words on the dark label ("Pressed Apply") where it acted, its words fading in and out over 120ms, gone after 1.4s. Under any layer over
  its rectangle the live page gives way to its still. The Work canvas keeps its read-only
  bar above until B8.
- **Form.** Its two halves are a 24px segmented switch after the mode.
  The bar ends in the stepper while changes wait, Publish (the one
  primary) while unpublished, otherwise the live link in `accent` with
  Copy and Close form. A closed form says "Closed 12:00 PM" with Reopen
  at the bar's end, as a closed Microsoft form does. Publish is held, since it shares the link; Close
  form and Reopen are not. Answer bars are `chart-neutral`, 8px tall,
  square at the base and 4px round at the end, the count beside them in
  muted tabular text.
- **Microsoft form.** The real Forms page in the Office-live guest, his
  own to edit, beside our Responses. The bar holds the mode, then the 24px
  segmented switch Form | Responses (the unseen count after Responses in
  muted tabular text), then at the end: the stepper while agent changes
  wait; Collect responses (the one primary) while a draft; while
  collecting, the response link in `link` with Copy and Close form, the
  address giving way to a worded Copy link under 600px; while closed, one
  muted line "Closed 12:00 PM" with Reopen. Collect responses is held, as
  Publish is; Close form and Reopen are not. Responses is our form's
  Responses (forms/responses.tsx), its summary saying "as of" once when the
  read is old. While changes are written in Forms (his Accept, or a thread
  under Agent writes) the line above the page says where the write stands,
  in the making line's shape, a 12px spinner and the stage in 13px words
  ("Opening the form in Forms…", "Making change 2 of 3…", "Reading the
  form back…"); the waiting change's words give way to it, one line, never
  two, and come back when it ends. A change the agent made reloads a guest he has not typed in
  for ten seconds; otherwise the state line says "Changed by the agent"
  with Reload. More holds Open in Browser, Open the Workbook once Forms
  made it (Excel for the web in a Files tab), Question History… (a dialog of
  each change in words, newest first, under a 12px muted line of who and
  when: You, An agent, Seen in the page) and Check for Answers.
- **Compare and History.** A compare is read only: its bar has no mode,
  its tab is named for the item and the versions once, in the pickers.
  Side by side is the default from 420px a side. The list's rows are
  13/20, the time 12 muted, a section heading the app's group heading
  (12px medium muted) with no count: the rows under it are the count. A compared table keeps its full cell grid and filled header:
  a change is a cell, so each cell needs its edge; it is the one table
  that does not use row hairlines. A restore on a shared item becomes suggestions, and the mode
  button says so.
- **Dashboard.** Figures, one chart and flat tables. A figure opens its
  source (sheet, range, the formula in words). "As of" is said once, in
  the bar. A new block is a suggestion even on the person's own
  dashboard. An empty one says "No numbers yet" and "Ask for one in the
  thread."; a dashboard, a form or a live page whose first read fails is
  the pane's centred failure with its reason and Retry (`OpenFailed`).

Around the canvas:

- **The Outbox** is hand-made on the split surface (the Inbox frame),
  built around how he decides (docs/agents/work-outbox.md "The screens").
  Tabs Waiting and Done, no counts. While a job approves everything
  automatically (its home is the job's Settings, Approvals), one quiet 13px
  muted line a job under the header says so, "Approving everything in <job>
  automatically", with a ghost Turn off at its end; turning it on there asks
  once in the confirm dialog, the verb "Turn on" in red, the waiting count
  in the body and what of it deletes in the destructive colour. Waiting's order: Not sent, Starts soon
  (an invite whose event starts before the end of tomorrow), one group per
  thread by the jobs' rail order, then Scheduled; each section only when it
  has rows. A section's heading is 12px medium muted; a thread's group heading
  is the job's dot, the thread's title at 12px medium and the job's name muted
  (it gives way first), with Select N on hover; a group over five shows four
  and "N more". A row is one 32px line: the kind's 14px glyph (the red mark
  for a failed send), the act, what it is about muted (it gives way first,
  whole, never to a stub, and hides under 640px), and one trailing word at 12px: the event's start in
  the foreground, when it goes, "Out of date", "Changed", else when it was
  held. A tick takes the glyph's place on hover and stays on every row while
  any is ticked, but a failed row keeps its red mark until it is ticked
  itself. The detail, in a 688px column: the facts line (the job's dot
  and name, "from" the thread as a link, the time), the act as a 16px title,
  one 14px sentence of what the press does that the thing below does not say
  (a mail's From and To are its fields, so its sentence is "Goes after your
  30-second undo."; a timed send's is when it goes, once, in the zone he named
  first and the window's after where they differ), the notes that apply
  (one 13px muted line each behind a 14px glyph: not sent, out of date, the
  thread rewrote it with Show changes, someone wrote back),
  then the thing as it will arrive. Show changes marks what moved in the
  thing's own slot, never a second copy of it, read as the view reads (its
  order, each address muted after its name, its files) with Send still live: a field's old value muted and
  struck before the new, the body's words taken out muted and struck, 4px
  before the words put in on a light accent tint. A failed item leads with
  its refusal; when the failure will repeat as it stands (too large, refused)
  the fix is the primary press, Open the thread for a refusal of its files
  (the editor cannot change them), else Edit, and Send again steps down into
  the fix's menu, one click away, so the bar fits a narrow window; a failure that may clear (a service that
  did not answer) keeps Send again first. A kind's view that fails is one
  quiet line, "Its details could not be read." with Retry, no bones under it.
  Rows that share an act keep what they are about before the time; a row of
  one act keeps its time. The verb bar
  is a hairline and one row: Discard at the start, Edit, and the primary verb
  joined to its menu (Send later's four times above the grant row); an
  out-of-date item's bar is Discard and Ask the thread again, a timed one's
  Cancel send and Send now. Edit turns the fields and the body into inputs
  where they stand; the bar reads Cancel and Save. Discard opens a popover
  over its button with one field, "Why, for the thread". Ticks turn the
  detail into the summary list: one 16px sentence of everything that goes,
  a 36px row per item parted by hairlines (tick, glyph, act, about, a side
  word, a chevron that opens the item in place with no border), and a bar of
  Clear, Discard N and Send N joined to Send later; after the press each row
  shows its own result (the working mark, a check and its word, or the red
  mark and its reason; a plain send's check stands alone), the bar counts
  them as they land (a 4px `Progress` beside "9 of 25", 12px muted), and the
  sentence sums them as they are ("Sent 2, queued 3 in LifeOS, 1 not sent");
  once all landed the rows that did not go lead; a row
  keeps its act whole when narrow, what it is about giving way and its side
  word wrapping under it. Groups stand 12px apart; a row's trailing word keeps
  its column at every width and gives way first on a very narrow row; the
  header keeps "Outbox" when Grants no longer fits. Done groups by day under
  12px headings, a row's outcome ("Discarded", "Out of date", and what
  LifeOS did with a mail: "Queued in LifeOS for 12m", "Back in drafts in
  LifeOS", "No longer in LifeOS") in its trailing slot; its head says who decided. Held work's toasts step aside while the
  Outbox is the page. Keys move,
  tick and press without motion; their caps show only in tooltips. A
  computer-use act names the computer and says it "takes its screen for a
  moment", and its Done record keeps a picture. A press's toast carries Undo
  only where the act allows it (a LifeOS mail LifeOS still holds, a kind
  whose Result has a way back); "Sent mail cannot be taken back" stands in
  for a way back. Asked in threads leads Waiting when a thread asked for
  his press: one row a request (the Outbox glyph, its head sentence, the
  thread, when it asked), and an item a request lists sits under it alone;
  its detail is the request card's body in the detail's column, Not now at
  the bar's start and the press at its end. A grant he has earned sits on the card he
  pressed as one muted 13px line under the rows, the open lock, "You pressed
  the last 3 like this." and Stop holding alone; once every row went it
  stands under the card's one line on the same glyph column. Never a
  second control: a card he leaves is his no. A mail or calendar act LifeOS holds after the press says
  "Queued in LifeOS" with its age on its row, its detail and its toast, never
  sent. Grants are a sheet. The right panel gains Results (the `outbox`
  glyph, two groups). Each kind draws its own payload view; a view on its
  way is bones in that shape, never a spinner. Held is never amber.
- **Back from Away** is one toast ("Decided without you in 4 threads";
  with Work on, "Held 7, decided 4 without you") that offers Review and
  stays until pressed. Review opens "Decided while you were away": one row
  per thread with its count and Open, since the host counts decisions per
  thread and keeps no choices; held items are the Outbox's.
- **Routines.** The week grid has 36px rows with hairlines, 12px muted day
  heads (today's foreground medium) and a 6px `run-dot`; past runs use the
  status marks. A trigger is always plain words ("Weekdays at 7:00 AM",
  "When Dana Lee changes it"), never a tag; a watch's row ends "until
  <day>" or "once". The status slot shows Watching, Failed or Working,
  and nothing for an idle routine; paused, like proposed and ended, is
  said in the row's line alone. A failed run's words are its cause in
  plain words beside the red mark, never "Failed:" again; the Runs list's
  time column is 112px. Only the list view is built;
  the week grid and "By what starts it" are not.
- **House rules** is a section of the workspace's own settings page
  (the page's title is the workspace's name), not a page of its own: a
  rule belongs to the workspace it came from, so its dialog has no
  workspace select. It is a list of one-line `PageRow`s that open, a
  `Switch` each, a grip in the 24px gutter on hover; past 12 rules a Find
  `Input` over the list, its matches in `sel-bg`, reorder off while
  filtered. A proposal row is the sentence, then "from N edits" as its
  muted line, with Dismiss (ghost `xs`) and Add (secondary `xs`): the one
  row with two buttons. An edit's evidence is one paragraph with its
  removed and added words tinted, 13px (14px in a dialog). The
  proposal line is a muted 13px line under the sent mail, in the mail
  canvas where he pressed Send ("Add rule…", "Reword…", "Not now"); after:
  "Added to <workspace>'s rules" with Undo.
- **The weekly review** (the Review page, work/review/; docs/agents/work-review.md).
  A page above the workspaces: a row under the rail's Work heading, before
  the workspaces, with no count and no mark, opening over the board on the
  frame of a page above the workspaces (`WorkPlacePage`, "Today"). The 40px
  header is the glyph and the name, and at its end the page's controls as
  one group, every control 28px tall: "This week" as one ghost verb only
  while another week shows, the week ("Week of Nov 16", 13px tabular),
  Previous and Next as ghost icon buttons (Next is off on this week), and a
  ⋯ menu: Make again, and "Made Fridays at 4:00 PM…", which opens
  Routines in the routine's workspace (asked for with the page, so the
  menu opens at its full height, and keeps the rows it opened with). A window under 520px has no room for the group beside the
  window's own controls: "This week" goes (Next still walks there) and the
  week is its day alone ("Nov 16"). The body is a page's 672px column with
  a 24px inset and **no title**: its first line is 12px muted and says when
  it was made ("So far, made 2:02 PM", "Made Fri 4:00 PM"), or a 12px
  spinner and "Making…" while Make again reads the week; a host that is
  off is one more muted line there, and so is a list read only in part
  ("Not every held item could be read…", no Retry: asking again reads the
  same cut list); a host or a source that did not answer is one red line. **One Retry** asks every host again and sits at the end of the
  first red line on the page (there, or a section's own), spinning while
  they answer. Three sections under 12px muted headings, 24px apart, in the order
  of a Friday: **Hours**, **Shipped**, **Slipped**. It shows a week, so it
  carries no amber, no badge, no score, no streak and no praise, and no
  chart library.
  - **Hours**: every job, in the rail's order, a row each on one grid: the
    sector's dot in a 16px slot, the name in a 144px column (a 12px muted
    comparison line under it when there is one: "down from about 9 h"), a
    bar, the total right-aligned in a 132px column in tabular figures, a
    12px chevron. A row is 32px at least; it opens (`Collapsible`, the one
    chevron) to its three facts, 12px, on the row's own grid: a fact's name
    under the job's name (the 144px column), its value from the bar's
    leading edge: "On the calendar", "At the desk", "Threads ran", each
    value in the foreground and what it stands on muted after a comma
    (`Facts`: a line breaks only between facts). Money's line is two sums,
    both in the foreground. A narrow page (under 480px) draws no bar and
    sets a fact's name over its value. **The bar** is 8px tall and
    two parts on one scale shared by every job: calendar time **filled**
    (`muted-foreground`), desk time an **empty outline** (a 1px
    `muted-foreground` border), 2px apart, `rounded-sm`, the outline sized
    by the estimate as the words round it and no part under 12px (the key's
    own piece), so a short part never draws as a dot or a ring. Measured and
    estimated differ by shape, so the bar reads the same in both themes and
    needs no new colour; it is drawn for the eye alone (`aria-hidden`), the
    total beside it saying the same in words. A total says "about" whenever
    any of it is the estimate. A job with nothing has no bar and no chevron:
    "Nothing seen", muted, in the bar's and the total's place (it names no
    week: the page may show one long over; a comparison says "the week
    before" for the same reason). One 12px muted line closes the section
    and is **the bar's key**: a 12px piece of the bar (8px tall, its own
    corner), filled, before "Calendar time is measured." and an outlined
    one before "Desk time is an estimate from what you did in Docket.",
    each 4px from its sentence, the two 12px apart (a narrow page, with no
    bar, drops them). Never a square or a dot: a dot before a sentence is a
    bullet. A job with no hours says "nothing" only as far as it was read:
    "No desk time seen" while the calendar alone could not be read (no
    calendar fact is stated then, and the key keeps the desk's sentence
    alone), "Nothing on the calendar" while a host is off or did not
    answer, or threads, held items, document history or sent mail went
    unread, and "Not known" with neither read, which is every such job
    while LifeOS does not answer. A job whose threads ran with none of his
    own time still opens, to "Threads ran" alone.
  - **Shipped** and **Slipped** group by job, groups 16px apart. A group's
    heading is 12px muted: the dot in the 24px gutter, then the name on the
    same edge as its rows' words. The dot is the only thing in the gutter.
    A job with nothing in a section is not listed in it.
  - A **Shipped** row is 28px, led by what happened, the thing's own name
    in the foreground and the rest muted ("Sent **Budget v2** to Dana
    Reyes", "Finished **Order the new jerseys**", "Dana Reyes answered
    **Field trip forms**"), the day at the row's end, 12px muted tabular
    ("Thu") on the words' 20px line. Five rows a job, then a ghost "Show
    all 23", which hands the keyboard to the first row it brought. A row
    opens its thing. On a narrow page the sentence wraps beside its day.
    Nothing at all is one muted line: "Nothing went out".
  - A **Slipped** row is 32px: the thing's own title in the foreground and
    one muted detail a space after it ("due Tue", "sent Nov 12 to Dana
    Reyes", "held since Tue", "Thu 2:00 PM with Dana Reyes and 3 others,
    nothing sent after"). On hover or keyboard focus (`reveal`, on the
    row) three small ghost verbs lie over the row's end on the row's own
    fill, named for what each does to that kind of thing: Done, Next week,
    Drop; Nudge, Next week, Stop waiting; Open, Next week, Discard; Follow
    up, Next week, None needed. The row itself opens its thing
    (`ROW_HOLDS`). The words under the verbs fade into the row's fill over
    24px at the verbs' leading edge, never cut mid-letter; a narrow page
    sets the title over the detail and the verbs over the detail's line
    alone, the detail there the next size down (12px on a 16px line, 2px
    under the title) and a long word wrapping. The verbs sit 2px inside the
    row, so the row's focus ring is whole round them, and the row holds its
    fill wherever they show: under the keyboard and through a wait, not
    under the pointer alone. The verb pressed
    spins (`BusyLabel`) while the host works, and the verbs stay in sight
    until it has answered, wherever the pointer and the focus went; each
    verb's name carries its row ("Next week: Send the drafts"). A verb that
    has nowhere to go is off: Follow up, where the meeting's job has no
    workspace this window can open. A row a press settled **leaves**: its height and opacity
    ease out over `--dur-base` on `--ease-out`, it takes no pointer or
    focus on the way, and under reduced motion it is simply gone; a toast
    says what was done, with Undo where it can be taken back. The keyboard
    goes to the row after it, else the one before, else the section's
    heading. A group whose last row left leaves with it, its 16px with it.
    Tasks due before the week fold behind "12 older", which counts what is
    still behind it and goes with its last row; in a kept week, rows dealt
    with since sit under one fold at the section's end, the count first
    ("2 dealt with since"), titles only, with no presses. Nothing slipped
    is one muted line after the groups, "Nothing slipped", which takes the
    last group's place as it leaves.
  - Loading is the three sections' bones in the shape of what is coming
    (the Hours key's line too, and nothing at a Slipped row's end), until
    the first host answers; later hosts fill in. An empty section, or a
    job with no hours, keeps a bone in its words' place until every linked
    host has answered: nothing has failed, and "nothing" is not known yet.
    A page opened at a week (a run's row, Today's) shows the bones until it
    has moved there, never the week it stood on. The bones are for the eye:
    one status, "Loading the review", is read out. A source that did
    not answer is one red line (`PageError`): in the one section it feeds
    (threads and document history are Hours' alone), and once over the
    sections, as a host is, when it feeds several (LifeOS, the calendar,
    tasks, mail, held items: a held item is Shipped's approval, Slipped's
    row and desk time). An empty section is always one muted line, and
    says "nothing" only where every source of it answered, every host
    among them: with LifeOS out it reads "Not counted", otherwise "Some of
    it could not be read", the line over the sections saying what. A host
    that left LifeOS out says why once, by the rule, its computer named, from
    its live status, with ", so the calendar, tasks and mail are not counted."
    after the last such line: "LifeOS
    did not answer the box" red with a Retry that asks that host alone; "Not
    signed in to LifeOS on the box" muted with Sign in, a sign-in that waits
    with Show the code, Work off with Open Settings, else who can; "LifeOS is
    still connecting on the box" with no press. A host a build behind keeps its
    plain line beside the others' named ones. The line goes once that
    host's LifeOS says connected again; a host a build behind keeps "LifeOS
    did not answer, so the calendar, tasks and mail are not counted.". A host that did not answer is named in his
    words ("The Mac did not answer: it timed out.", never a wire method),
    and says so when what it answered before still stands in the numbers
    ("Its last answer is shown."). A slipped row whose source did not
    answer stands as last known with its presses off (a held item's Open
    stays), and one muted line under the red ones says "Slipped shows what
    was last known." unless a host's own line already said so. Nudge, as Follow up, is off where the job has no
    workspace this window can open. No comparison with the week
    before is drawn on anything unread, or on a host's answer from before.
    After a Retry the keyboard is back on Retry, or on the Hours heading
    when nothing is red any more; back on this week it goes to Previous.
    A heading the keyboard is put on (that, or Slipped's when its last row
    left) is its words as a `focus-ring` target, never a bare heading with
    the browser's ring.
- **The digest** (work/digest; docs/agents/work-digest.md). Work tells him
  in two toasts and one list, and nothing of Work raises a toast for news
  besides. The day's digest is one plain toast, "Digest: 9 things in
  Cosmic, Purdue and Ref", with Open and a close; it stays until he opens
  it on any device or closes it on this one. Open lands where all it spoke for shows:
  Today when the one unseen day is today and Today has a row for each
  thing it counts, else the list. A thing that cannot wait is one toast a
  thing in the waiting voice (the amber mark), its title the tell's own
  sentence and its detail the second line, with Open and a close; it goes
  when the thing is done, opened or closed, and past three at once they
  fold into one ("4 things need you now") that opens the list. Both are
  also system notifications while no window of the app is in front, and
  only then: the title is the job's name ("Work" for the digest and for a
  thing about no one job), the body the same words, a thing's detail on a
  line of its own (never joined by a colon: most titles hold one already);
  the digest's is silent, and one sounds only for a thing he has not heard
  yet (a fold that shrinks or breaks up is quiet). A toast's presses read
  what it stands for at the
  press, and a toast that stays never covers a control: the Outbox seats
  the stack above an open item's verbs (`registerToastAnchor`). The list is a `Sheet` from the right, 480px, titled "Digest": no
  page, no rail row and no count, since Today owns the day's page.
  Sections by time, newest first, under 12px muted headings in 28px lines,
  16px apart: "Since the digest", "Today, 8:00 AM", "Yesterday", then
  dates. A row is the job's `SectorDot` on the title's line (a muted ring
  for a thing about no one job), the title at 13/20 medium, the detail
  12/16 muted under it, and at the row's end, 12px muted tabular, its clock
  in words when it has one ("by 2:00 PM") else when it was told. The list
  is the record, so a long title or detail wraps and is never cut. The dot
  is the only colour, and a screen reader hears the job's name before the
  title; a row he was told of at once reads as the rest. Rows of
  a section go by job, then newest. The whole row is the press (`ROW_PRESS`
  on a box 8px past the words each side): it opens its target and the sheet
  closes; a row with nowhere to go is not a button. Loading is skeleton
  rows in the rows' shape; nothing at all is one `Empty` of one line,
  "Nothing since Oct 25" (the thirty days the ledger keeps); a host that
  did not answer is one muted line at the foot with Retry, and with no
  host answering the empty state says so instead. A Retry on its way is
  the busy label and takes no second press. Settings → Digest is
  a page of its own in the Work group, its line saying it is one set for
  every computer with Work on: The day's digest, Arrives at (a time field,
  written once he stops typing or leaves it, the zone it follows named
  under it), then Tell me about: Things waiting for me, Routine results,
  Messages and mail and Meetings, each a select of three levels in his
  words ("In the digest", "When it can't wait", "Right away"), all
  starting at the middle one; Open the digest is the page's own verb on
  its title line. No line explains a row. The computers that refused a
  change are that row's red line by name ("The Mac did not take it"),
  until the row is written everywhere; a failure is said in his words,
  never the link's own error text. The time field keeps what he typed
  until the computers answer that edit, whatever arrives meanwhile, and a
  time typed just before he left is still written. The
  page shows each setting's newest value, and a host that missed a
  write is brought to it, field by field, when the window reads it. The Go menu
  has Digest, greyed while no host has Work on.
- **Settings for Work.** The settings list has a Work group, Setup (the
  Work page), Digest, Mail, Files and Connections, then Jobs: each job led
  by its sector's dot. The Work page leads with Work is on for, one row
  and one switch per computer by its one name; a press writes that
  computer alone, and turning one off asks first. With Work off
  everywhere, the Work page is that list alone and the other Work pages
  and the jobs leave the list. Then: Access for each job's new threads,
  one open row per job opening its New threads in a dialog; Without
  asking you (Things threads may send on their own, the standing grants
  in a sheet; What each add-on's tools may do, a sheet of each computer's
  tools; While you are away, an open row to Away); Travel; and On this
  Mac, where new jobs are made (only with two or more computers with Work
  on). A grant row is the dot (on mixed lists only), the grant's name and
  "<job>. <made date and held kind>" as its muted line, with Remove and no
  confirm. A job's page has Computers its threads may use, one switch per
  desktop computer by its one name, with an amber line under a computer
  that refuses the job's computer itself (this Mac's ends in Open
  Sharing); New threads; Rules and Proposed; Writing and mail. Files has
  each desktop computer's folders as a section of their own, "Folders on
  <computer>", and "Folders in the Windows VM", Add folder… at the
  heading's end, its box on the column's edge as the Remove presses'
  are, so their words end on one edge. A key that may not change a row
  sees its value in words and one line saying who can ("Changed from a
  computer that manages the box"); a computer whose key may not switch
  Work shows On or Off in words the same way.
  A section that needs LifeOS with no session says the state the host
  answered in the views' words (`LifeosLine`), never disabled controls:
  bones while the answer is out; "Not signed in to LifeOS on the box" (or
  the refused sign-in) with Sign in, and a sign-in that waits with Show the
  code, each opening the sign-in dialog in place where this window may sign
  the host in, else who can ("Sign in from a computer that manages the
  box"); "LifeOS did not answer the box" in red with Retry; a host never
  heard from by name with Retry; a host whose link is open but whose
  status or session ask went unanswered, "<Host> did not answer" in red with
  Retry (bones are for an ask still out, never one that timed out); a computer
  kept from LifeOS with no press; Work off with a press named Work, the
  page it opens, where this window may turn it on, else who can, and on
  the Work page itself, where the switch is, neither. A
  workspace's Waiting on words its days' failed read from the cause the
  host sent, in the same words, the host named: a state ("Not signed in to
  LifeOS on the box") muted, with the rule's press at the row's end; silence
  ("LifeOS did not answer the box") or a cause with no state in red, with
  Retry; the routine's switch under it stays usable. A Retry of it that the host does not
  answer says so with the host named ("The box did not answer"). When that
  host's LifeOS says connected again (his sign-in approved, or by itself)
  the days are read again with no press.
- **The Files place** (`work/files/`, the Files row): the finder with
  tabs, under the app's strip in the view's own frame. Three regions.
  The **sidebar** is 200px on `sidebar` with a hairline at its right, 8px
  inside, its groups 16px apart: Home, Recent and Starred, with his saved
  searches under Starred; then "Places" (a 12px medium muted label), one
  28px row a place at radius 6, a 16px muted glyph 8px from its 13px
  name, the row he stands in `sidebar-group-selected` (the rail's own
  selected fill: `muted` on `sidebar` can barely be seen in light); then
  Made by threads and Trash. A place's row ends in a quiet chevron, always
  drawn, that turns as it opens its folders under it, 16px a level, kept open per window; a row or a folder
  of the sidebar takes a drop. While a row's folders are read one bone row (a 16px square and a line)
  stands at their depth; a folder with none says "No folders" (12px muted); a read that failed is "Did
  not load" in `destructive`, its cause in the tip, with Retry at the row's end, and no Retry where he
  may not read it. A team with
  several channels is one row, its channels one level in. A place that is
  down greys its glyph and says why only when opened. With no Teams place
  listed there is one greyed row, Teams files, whose page says the one
  cause with its one press. The sidebar folds with the toggle that starts
  the tab row, and by itself under 640px of view, where the toggle lays it
  over the list from under the tab row down, so the same toggle hides it.
  Laid over, it floats (`shadow-overlay`) and closes as a layer does, on
  Escape (which gives the toggle the focus) and on a press elsewhere in
  the view.
  The **tab row** is the canvas tab row's own: 36px on `sidebar`, 28px
  chips at radius 6, 2px apart, a 14px kind glyph in `muted-foreground`
  (never tinted: no tab row's is), the name, the selected tab
  `sidebar-group-selected`; the selected tab keeps its close's room and
  draws its close there, and a tab not selected spends that room on its
  name and, on hover, draws its close over the name's end on the hovered
  tab's own fill, so nothing moves under the pointer; then a quiet +. A tab is a folder he is browsing or a file open as itself. A
  folder opens in the tab he is in; a file opens in a tab of its own beside
  the tab it came from, never twice, and closing it returns there. No dirty
  dot: the save line says where each file stands (a Teams Word file's says
  what the Word file does not hold yet). Past what fits the selected tab keeps its
  name and every other gives up the same part of its own (a short name is
  not cut first), down to 128px, which keeps 4.5rem of its name (or its
  whole name where that is less: `tabMin`, the canvas row's too); then the
  tabs scroll under a faded edge. No tab is its glyph alone, so two folders'
  tabs never look the same; under the room of one letter and its ellipsis
  (a pane too narrow for even one tab) the name gives way whole, never a
  sliver (`TabName`). Tabs whose names
  share a start ("Purdue Esports Spring LAN budget.xlsx", "… roster.xlsx")
  are cut in the middle from the word where they part, so the end that
  differs stays ("P…budget.xlsx"); under 4rem of name the end alone is
  drawn ("budg…"). Places and projects of the sidebar that share a start
  are cut the same way, and one of more than 16 letters that shares none
  keeps its last word ("TempCode p…Walk", `lastWord`).
  While a place loads, the bar's bones stand where it will: Back and
  Forward greyed and a bone for the trail, over the list's bones, so
  nothing moves when the page lands.
  A **page's bar** is 44px: Back and Forward for this tab (28px ghost
  glyphs), then the trail, each step above the folder a ghost press in
  `muted-foreground` and the folder itself in medium `foreground` (its
  whole name in a tooltip where the bar cuts it), 14px chevrons between;
  a step above that cannot stand whole goes, whole, into a ⋯ press at the
  trail's start (a menu of the folded steps, top first, each a press to its
  folder), from the top, so the steps nearest the folder stay longest;
  only the folder's own name is ever cut (`trailFold`); then Go to and Search (28px ghost glyphs), the view
  switch, the page's options (⋯) and the one primary button, New. A press
  on the trail's empty part, or ⌘P (the focus in the list, the sidebar,
  the bar, or on nothing at all; inside an editor it is Print), turns the trail into **Go to**'s
  field: a panel under it (the popover's own depth, 32px rows, at least
  360px wide where the bar has room) lists the
  open tabs and recent files first, then names from every place, then
  "New sheet called …" when his words start with new; Return takes the
  first row, the arrows walk, Escape or the focus leaving the field and
  its panel puts the trail back. One muted row under the list, outside the
  list itself, says where the names stand: "Loading…" with a spinner once
  a lookup takes past 250ms, "No matches" for words that match nothing,
  "Couldn't load names" in `destructive` with Retry when the host refused
  (Tab from the field reaches Retry; Retry gives the field the keys back).
  The names of older words stay drawn but cannot be taken while his new
  words are asked, and give way to "Loading…" once that is slow. A Return
  pressed while the names are out takes the first row once they come, and
  only for the words it was pressed on: a change to the field drops it.
  **Search** (`/`
  or ⌘F) is a field in the trail's place that filters the folder shown as
  he types (a filter that leaves nothing says "Nothing here by that name"
  with Clear filters, which puts the folder and the trail back); Return searches every place as a page of results whose second
  column says where each file lives (cut in its middle: the place keeps
  at least 4em so it is named, the folders above give way, and the folder
  it lies in stays, itself cut at its start where it is too long, so the
  end that differs is read: "General › …archive 2027"), under a 36px bar of filters (Kind,
  When it changed, Others can open, then More, a menu of Place, Project and
  Changed by as submenus and Needs review, its count in `muted-foreground`
  beside its name while any is set), each a 24px ghost press whose words
  are its value and turn `foreground` while set, with Save Search… at its
  end; a saved search is a row under Starred. The Docs view folded in here:
  LifeOS is a place, its filters are this bar's and its saved views are
  saved searches.
  As the bar narrows the trail gives way first (its steps into the ⋯ until
  the folder stands alone), then the view switch (under 600px of page its
  five shapes are rows of View options instead); Back, Forward, Go to,
  Search, View options and New never leave. New is left out only where
  it could make nothing: a folder whose read failed with nothing listed,
  a place whose note stands with nothing listed (signed out, not
  allowed; a sleeping VM keeps it, since a make wakes it), or a LifeOS
  folder while its session is away.
  The **view switch** is one segmented control of glyphs: List, Grid,
  Columns, Gallery, Beside. A folder he has not shaped is a list; one he
  has shaped keeps its shape for this window. **View options** (⋯) is one
  menu: Comfortable or Compact rows (the list), the three tile sizes (the
  grid), Sort by Name, When Changed, Size or Kind with the way it runs
  said at the checked row's end (a press on the checked one turns it
  round), Group by None, Kind or Date (and Place in a lens or a search),
  and Show Details.
  The **list** has a 28px head row (12px, a press on Name or Changed
  sorts, a second turns it round, a 12px chevron says which way) and 36px
  rows at radius 6 (28px compact), only the rows on screen mounted past
  80: the kind's 16px glyph in its tint ("File kind tints"), the 13px name
  (semibold while a thread made it and he has not opened it), and one
  state at most: a glyph 4px after the name on its line (a 12px cloud
  mark, a spinner while a thread writes), or words on a 16px line of their
  own under the name, on its left edge, the name 13/20 over the words 12/16
  ("Grounded text": an amber count of suggestions, "Dana is in it"), in a
  row of 44px with 4px over and under, its glyph, Who and When on the name's
  line, so a state stands nearer its own name than the next row's (Beside's
  recipe; rows with no state keep 36px); a compact row has no room under, so its words are the name's tooltip (and
  read out), and under 360px of list they go from sight whole; while his own act changes a row,
  the list's spinner and its verb until the host answers, each row its
  own: "Opening… 1.2 of 3.4 MB", "Renaming…" with the name he typed in
  the name's place, "Moving…", "Copying…", "Deleting…", "Downloading…
  2.1 of 8.4 MB", drawn whole where who and when stand (their 296px, or
  When's 128px where Who has gone; under 360px the spinner alone, by the
  name); a row that went keeps its word for 2 s while the list is
  read again, so it does not show its old self between), then who last changed it
  (160px) and when (128px, right aligned, tabular), both 12px muted. The
  head keeps the room the list's scroll bar takes, so Changed ends on its
  dates' edge; a
  name the list cuts has its whole text in a tooltip. Who goes first as
  the list narrows (under 640px of the list itself, a details pane beside
  it not counted), so a 1,024px window keeps names whole; Where, the second
  fact in a search, a lens or Trash, stays to 560px; then when goes (under
  360px). Folders come first. Grouped, each group's first row carries a
  28px heading over it (12px medium muted) on the rows' title edge, 8px clear of the group above.
  With Show Details on, a 288px pane at the list's right (past 640px of
  the folder's body) shows the one selected file's picture in a 160px box on `stage`,
  its name, its facts as a two-column list and Open, the three on one left
  edge under the picture.
  **Grid** is tiles at 96, 144 or 208px: the file's own picture where its
  host draws one, on `stage` inside the image outline with 4px around it,
  else the kind's glyph large (28, 36, 48px); under it the name on two
  lines at most, centred, and one 12px muted fact. A picture is asked for
  only once its tile is within a screen of what the grid shows (the glyph
  holds its place till then), never for a folder, a file kept in the
  cloud, a sound or an archive, and a tile never waits on it. **Columns**
  is a 216px column a folder from the place's top down, 28px rows, the
  folder on the way down held in `muted` (`foreground` 5% while the keys
  are in the columns), the last column the selected file's picture and
  facts; Search's field filters the last column, and the arrows walk what
  it leaves. **Gallery** is one large read-only preview on
  `stage`, a 32px line under it with the file's name and one fact, and a
  76px strip of the folder (60px cells, a small picture or the glyph, the
  selected ones held in `muted`, the one shown where none is); the arrows
  walk, Return opens. **Beside** is the list at 280px (down to 200px as
  the page narrows) in two-line 44px rows (the name alone on the first line,
  so it is cut as little as can be; under it the one state in words, a
  thread's writing as its spinner and "A thread is writing", else who
  changed it, then when, the day alone ("Sam Ortiz, Nov 18"; the clock only
  today); a folder with neither is its one line centred) and the selected file at
  its right, the right half empty on `stage` while nothing is selected;
  under 520px the two take turns, a press on a file showing it under a
  32px line led by Back:
  a read-only preview that follows the arrows after 120 ms, and, on a
  click or Tab into it, the file as itself, editable, under one 32px line
  that says where saving stands and Open in a Tab. It is no tab. A walk
  with the arrow keys never opens, mounts or writes anything.
  In every shape a click selects (`muted`), a second opens; hover is
  `foreground` 5%. Shift takes the run, ⌘ adds or takes one, ⌘A all. The
  arrows walk, Return opens, Space is **Quick Look**: a layer over the
  page (the popover's depth, radius 12, at most 1000 by 760px) with a
  44px head (the glyph; the name, 14/20 semibold, over where it is kept,
  12/16 muted, both on one left edge as a file's header sets them; Open,
  Close) and the
  file read only under it: its pages down the pane, its picture fitted,
  a text file's first lines in the mono face, a video's frame with Play
  under it, a sound's Play, a zip's listing, else its facts in one comma
  sentence and the one sentence that says why there is no picture. Tab
  stays on its own controls, and closing it gives the list its focus back.
  Opened by Space it appears at once (a key's act never animates, as a
  picker opened by a key); opened by a press it plays one scale from 0.96
  and a fade over `--dur-base`, a fade alone over `--dur-fast` under
  reduced motion. It follows the arrows with no motion, and closes at once
  on Space, Escape or a press outside. A file kept in the cloud shows its facts and Download
  and Look: nothing downloads without that press.
  **New** is the bar's one primary button: a menu of what the place
  makes (Document, Sheet, Deck, Text File, Folder; in a library Word
  Document, Docket Document, Excel Sheet, Docket Sheet, each ours after its
  Office twin with the same glyph), Upload Files… wherever
  the place takes uploads (the workspace's folder, a Teams or OneDrive
  library; not the Windows VM, nor a computer reached through another
  host), From a Template… only where the place lies on the workspace's own
  host (not the Windows VM), and a
  last muted line on the rows' leading edge that says where it is kept.
  TempCode's own endings (".tcsheet", ".tcdoc") are never shown as words:
  a row, a tab, a header, a Go to row and a rename field show the name before them, and
  a rename keeps the ending. The new thing is selected
  with its name ready to type; ⌘⇧N makes a folder the same way, as in
  Finder (the menu's Folder row shows it), only where the page shown makes
  folders: elsewhere it stays the app's New Window. A name is typed in place (F2, a slow
  second press on the selected name, Rename in the menu): the field
  stands where the name was with the part before the extension selected.
  A file's name typed with no extension where it had one asks first, as
  Finder does ("Remove “.docx” from the name?", Keep .docx in the first
  focus, then Remove; Cancel renames nothing). A dot that starts no
  extension ("Plan v1.2", "Dr. Lee notes": model.ts `typedEnding`) is
  part of the name, so that name asks too.
  **A row's menu** (a right-click, the same for one or many) is the
  verbs the place takes, each refused one greyed with its sentence as the
  tooltip: Open, Quick Look (its key, Space, at the row's end; a press
  plays Quick Look's entrance), Open in New Tab (a folder: a file's Open is
  already a tab of its own), Share…, Download, Export as, Rename, Move to…,
  Copy to…, Star, Delete. Export as, for a document, a sheet or a deck (a
  LifeOS one too), is a submenu of the formats by name (PDF, CSV, Web page,
  …, never the file's own, which is Download), then a rule and Export…,
  which opens the file's tab straight on Preview at the format he last
  used; a format saves the file where a download goes, the row reading
  "Exporting…" and one toast "Exported Budget.pdf" with Show. Several of
  one kind take the formats alone; a mixed selection has no Export as.
  A file of the Windows VM or of another computer offers it wherever Open
  takes it in as a copy, and a tab's copy in its More. Where nothing is
  made from the row it is Export… alone. Download is offered only where the host gives this window
  the bytes, by the route a tab's own Download takes: never a folder, a
  lens, a Drive file, a computer reached through another host, nor a file
  in a place others open (or the VM) from another computer's window; the
  row says "Downloading… 2.1 of 8.4 MB" and one toast says it came
  ("Downloaded Budget.xlsx", "Downloaded 3 files"). With two or more
  selected one bar floats 12px over the list's foot (40px, radius 12, the
  popover's depth): "3 selected", Download, Move, Copy, Delete, Clear;
  while it shows the list keeps 56px under its last row. A master's
  board draws the same bar over its selected rows (`master/SelectionBar.tsx`:
  "3 selected", Pause, Resume, Stop, Clear — Archive done is the batch's
  whole-list act and lives in Batch actions alone).
  A Microsoft form's row (no file: the form and its results workbook) takes
  Open, Open beside a chat… and, under a rule, Move to…; it is dragged alone,
  and its drop is always "Move to …". Either asks first in the confirm, "Move
  Signup to Team?", whose body adds "People who can open Team differ from
  Esports: they will be able to read the answers' workbook." when they do;
  the row then says the stage ("Opening SharePoint…", "Moving the results
  workbook…", "Checking where it went…") and one toast "Moved Signup to Team"
  with Show. The host's refusal (another library, folders no one can tell
  apart) is the dialog's note, else a toast.
  **Move to… and Copy to…** are one small dialog that drills down in one
  column: it opens in the folder the things are in (Move Here greyed there,
  with no note: nothing has been refused yet), a trail over it leads
  back up and to Places, with New Folder at its end where the place makes
  folders (the name typed in a row over the folders; he then stands in
  it), a press walks into a folder (folders alone, more as the list nears
  its end), and the place's own sentence stands beside the verb where it
  refuses. A folder of another computer takes files from a place others can
  open, one by one (a folder among them says so; a folder only he holds
  there is no target yet), asked first as any change others see; each row
  then says how far its file has got ("Moving… 4.0 of 9.0 MB"), and a
  move whose original stayed on its computer says so in its toast ("Copied …",
  with why). Places is the sidebar's list, its glyphs and teams (a team over
  its channels, one level in), under Recent: the three folders he last
  moved or copied to, as Save As keeps its own. A move inside one place says what
  went in one toast with Undo, back to the folder it came from; a copy, a
  move across places and Put Back say it with Show, which goes to the
  folder they went to in this tab. Delete
  (⌘⌫, as in Finder; a bare ⌫ moves nothing; on a PC the Delete key)
  goes to Trash and says so in one toast with Undo;
  Trash is a lens, a list alone (no view switch), whose columns are Name,
  Was in and Deleted, whose rows have Put Back and Delete for Good (the row
  leaves as the host answers), with Empty Trash in its bar; empty, where a
  library is listed, its line adds "Files deleted in Teams or OneDrive are
  in their own recycle bin."; a ghost in muted ink that turns red under the
  pointer (the confirm it asks holds the red verb). **Drag**: nothing moves while a thing is
  dragged; the target (a folder row, a place or folder of the sidebar, a
  folder's tab, which comes forward after 600 ms) takes `muted`, and the
  pointer carries a small label with the verb ("Move to Events", "Copy to
  General"). A drop inside one place moves and into another copies; ⌥
  copies, ⌘ moves. Rows the system carries out to the desktop are let go
  once the window loses focus, so files dragged in from the desktop
  next upload. Files dragged from the desktop over a folder draw the
  document surface's wash 12px inside the body (`muted` 70%, a hairline,
  radius 8) with one line, "Drop to upload to Events"; over a place that
  takes no upload (Recent, Starred, Trash, a far computer) the same wash
  holds the place's sentence and the drop is refused. Dropped, they upload
  into the folder,
  with one line over the list for the file going, how far, and Cancel; one
  saved under a free name because its own was taken says so once ("Uploaded
  as Budget 2.xlsx"), and a plain upload says nothing.
  Rows dragged onto the docked chat draw the document surface's wash 12px
  inside it ("Drop to add to the message") and become a file chip each in
  its composer, eight at most.
  **Home** is the page a new tab opens on: three short lists (Waiting on
  you, Starred, Recent) in a 768px column, 36px rows that open on one
  press; a file shows once, in the first list it belongs to, and a list
  with nothing in it is left out. Where a row's file lives is one 160px
  column, so every row's place starts at one x; it folds under 640px of
  Home, as a folder's Who does. A row's state in words (a row being opened,
  with the list's spinner; a change that waits for him; Not saved) stands
  under its name on the name's edge in a 44px row, its glyph and date on
  the name's line, as in a folder's list; under 360px
  every row's date goes and a state's words go with it, whole.
  While the host's LifeOS is down or on its way, Home, Recent, Starred
  and Made by threads say so in one line over the list, and a row only
  that session opens (a LifeOS document, a mail's file) is greyed and
  shut, in every shape, Star still offered; the rest stay live. Found
  anywhere, Recent and Starred too, such a row opens from its own place,
  and Show in Its Folder goes to its project, else the top of LifeOS.
  A **file open as itself** has a 48px header: its kind's glyph in its
  tint, then the trail of the folders it lies in, the page bar's own (each
  a ghost press in `muted-foreground`, 14px chevrons), ending in its name
  at 14px semibold, 8px off its chevron; the trail never wraps: the steps
  above give way first, and under 520px of room the folder that holds the
  file alone stays beside it. A folder's press brings forward the tab that
  shows it (the one the file came from first), else takes the tab the file
  came from there, else opens one beside it. Under the name one 12px muted
  line says how the file stands; where no trail is known (a file of no
  place this window knows) it says where it is kept ("In Events", a press
  as the folder's is) or whose copy it is ("A copy from
  MacBook. Changes stay here", with Open on MacBook) or, for a kind that
  saves, where saving stands ("Saved 1:52 PM in Events", whose "in Events"
  goes whole, out of sight, before the time is cut in a narrow header, the
  line's tooltip then saying it all: the last save the
  host answered, kept while his edits wait in the editor's own short pause;
  "Saving…" only once a send has been out 600 ms or edits waited past that
  pause, so a cell or a word never blinks it; a failure at once; no motion
  on the swap; it takes
  `foreground` only when it needs him, with at most two presses beside
  it: Retry where a save was refused or did not land ("Not saved." and its
  reason, less a host's own lead that says the same: "Not saved. The disk
  is full."), else Reload and Keep Both, the one conflict press everywhere; a file moved or deleted under it reads "This file was
  moved or deleted" with Keep Both, which puts what the tab holds back where the file was, a sheet's too). Edits a crash left unsent come back in the same
  foreground line as the file opens, the editor read only until he answers: "Edits from 2:14 PM were not saved" (a deck names the place, "Words on slide 3 …", "Notes on slide 5 …") with
  Restore and Discard, or over a file that changed since, "… The file changed since" with Keep Both (a text file), Copy
  Edits (a sheet) or Copy Words (a deck's box, "The slide changed since") beside Discard. A copy that saves back to its file on
  another computer names that computer as its tab does: "On MacBook" until
  a change goes, "Saving to MacBook…", "Saved to MacBook 1:52 PM", all
  muted; in the foreground "This file changed on MacBook" with Reload
  (asked first, since it drops what was not sent) and Keep Both, "This
  file was moved or deleted on MacBook" with Keep Both, "MacBook is not
  answering. Changes wait here" with Retry, "MacBook refused the save."
  and its sentence, with Retry, and "Not saved to MacBook." and the reason
  with Retry where his window's own ask for a send failed. It never says
  saved while his ask is unanswered: "Saving to MacBook…" until the host
  answers, and the file holds the copy's last write; a save of his that
  wrote nothing into the copy reads "On MacBook". A Word file of another computer opened as its document says
  whether the Word file holds his edits ("The Word file in Teams has not
  changed", "Changes since 9:12 PM are not in the Word file", "Saved to
  MacBook as Word 9:12 PM", all muted; a save names the computer that
  holds the file, as a copy's line does), with one press while it does not,
  Save to Teams (the file is Word already). Nothing asks while he types. His
  first press on a file asks once in the house confirm ("Save Plan.docx to
  Teams as you work?", Save automatically and Ask me each time; either saves
  it now), unless Settings → Files, On this Mac, Word files save to Teams, says how new files save (Ask
  the first time, the default; As I work; When I press Save); after Ask me
  each time each press asks "Replace Plan.docx in Teams?" with Replace and
  Keep Both. Each question names only what this file loses (what its import
  did not keep and Preview's count for Word, in one sentence; none when it
  has none); over a file that changed there, one line says when, Keep Both
  holds the focus and Replace stays his press; over one gone, Keep Both
  alone. Save As… on it never offers the file's own path ("Plan copy"): the
  header's Save to Teams is saving, Save As… makes another file. A save into a Teams or OneDrive library never says it is
  in Teams before OneDrive has uploaded it: "Saved, uploading to Teams…" while that computer holds the bytes and OneDrive
  has not, "In Teams 1:52 PM" once it has (OneDrive in place of Teams for his own), "Saved to MacBook. OneDrive uploads
  it" where that computer cannot say, all muted; past a minute, in the foreground, "Not uploaded to Teams yet." with
  what he can do ("The Windows VM is asleep. It uploads when it wakes", "OneDrive is not running on the Windows VM.
  Start it there", "OneDrive is signed out on the Windows VM. Sign in there", "OneDrive on the Windows VM may be
  paused. Resume it there"). Closing such a tab sends what the kind still holds (a deck's
  open box) first; closing it while changes have not
  reached the file asks once in the house confirm: "Changes to Roster.xlsx
  have not reached MacBook.", Cancel, Discard and Keep trying (Keep Both in
  its place over a file that changed there; Discard alone where it was
  refused); at the right ⋯ and Ask (secondary,
  the Ask glyph; flat on `muted` while its chat is open; its glyph alone under 480px of header, and there the line's second
  press is the first row of ⋯, so the name and its line keep room beside the first; a line cut even so has its whole
  words in a tooltip, and is a Tab stop unless its folder is a press. A bar with no ⋯, a side file's or the Beside
  seat's, always draws both presses: Reload alone would drop his edits. Under 520px of the Beside seat a line with
  presses has the first row to itself, whole, and the presses and Open in a Tab take a second row at the end). Where the
  line has presses the name and its line keep 16rem: past that the presses, ⋯ and Ask take a second row at the end, so
  neither is cut to a stub. The name is a press that renames it in place. ⋯ holds
  its row's verbs (one greyed says why in its tooltip: on a computer this window reaches only through another host,
  "Purdue PC is reached through the box. Change its files on Purdue PC itself."), then Download, Export as (a document,
  a sheet or a deck: its formats, then Export…, the tab's own Preview), Save As… (a document), Save as Template… (a file the template shelf keeps; its dialog is titled "Save as Template", as New's
  From a Template… opens "New from a Template") and a Word file's own choice (Save to Word
  Automatically, or Ask Before Saving to Word), then Full Window and Close Tab, always last; Star reads Remove Star
  while the file is starred. Full Window fills
  the app's window with the file, its way back in the header and on
  Escape. Under the header the kind's own bar and body, exactly as beside
  a thread; the `file` kind shows a text or code file in an editor that
  saves as he types (⌘F finds and ⌥⌘F replaces in the code editor's find
  bar, as in a document; a Reload opens it where he was), a sound with Play, a zip as its facts over the list
  of what it holds (each entry by its last name, 16px a level under its
  folder, so a folder is named once), and anything else as its facts (one comma sentence;
  the header already names it) with Download and Open in its app; a Drive
  file no editor here reads (a picked PDF or workbook) has Open in Drive
  alone. Opening a file makes no thread, and the thread is never the
  first thing he sees.
  A **document opened as a copy** whose edits go nowhere (a .doc, .rtf or
  .odt from another computer, or a workbook or deck whose computer named no
  version) says so in its muted line, "Edits stay in this tab, not on
  MacBook", with Save As… for a document and Open on MacBook, its two
  presses. Nothing is sent and no Saved is said. Closed with edits in it, it
  asks once in the house confirm, "Edits to Notes.rtf are only in this
  tab.", Cancel, Discard and Keep; Keep closes the tab and the file opens
  again as he left it. A close that comes by any other way keeps it too.
  With no edits it closes at once. A text file's copy with no version stays
  read only.
  A **shared Office file** (.docx, .xlsx, .xlsm, .pptx in a library) has one
  more control before ⋯: a ghost menu button named by the mode the tab is in,
  "Edit here" or "Word for the web" ("Excel for the web", "PowerPoint for the
  web": the mode's one name, in the menu, Settings' "Opens in" ("Edit here",
  "Office for the web"), asks and tool words alike), with a chevron; under
  480px of header it reads "Here" or "Live", as Ask goes to its glyph, and its
  accessible name stays whole. Until the host answers, its place is kept,
  unseen, for the app the file's name says, so a late answer moves nothing; a
  missed answer is asked again (after 2, 5, 15, then every 30 s, and at once
  when the link returns). Its menu
  holds the two modes as ticked rows, then "Open in Word on MacBook" and "Open
  in Word in the Windows VM" where those exist, which act at once and leave
  the mode as it is. A live tab's body is Office for the web itself, edge to
  edge under the header; the line says where the file is kept ("In Team
  RecWell"), "Opening in Word…" with a 4px bar along the header's foot in
  place of its rule while Word comes up, or "Signing in to Microsoft…" while
  the page is on a sign-in site (never its address). It never says
  saved: Office does. A file that did not load is one `Empty` ("Word for the
  web did not open", the reason, Retry; a Retry after a refused ticket asks a
  fresh one, so it ends in the file or the reason again). A chat or a side file that lies over
  the body hides the page under it. While a switch waits the line says why
  from his press, and the control waits: to Live "Opening in Word…" (or
  "Sending your changes first…", then "Opening in Word…"); to Edit here
  "Leaving Word…" while Word lets go, then "Opening it here…". No bar is drawn
  while a switch waits. Word still saving past 10 s asks in the house confirm,
  "Plan.docx is still saving", "What Word for the web has not saved may be
  lost. If the file does not have your changes yet, it stays in Word for the
  web.", Cancel and a red Switch Anyway (a close asks Close Anyway).
  **Ask** docks a chat at the file's right, under the header; Ask again or
  the dock's close takes it away, at once, never a tween. It shows the
  thread that holds the file, else a draft that is in no rail and on no
  host until he sends ("New chat"), its composer holding the file's chip
  from the first Ask (once he takes it off it stays off, and the thread
  his send makes does not open the file) and no draft row. The dock is 360px to start (360 to 720, kept per
  window), the file never under 440px beside it (so a 1280px window with
  the rail and the workspace's column open keeps the file in view); the canvas split's
  hairline sash between them (an 8px grab, the arrows, a double-click
  back to 360). Its head is 32px, level with the kind's bar: the title at
  13px medium, then Open in its own tab (once it is a thread) and Close,
  24px ghost glyphs. Under it the transcript and the composer; the
  composer is there the moment the dock opens, and a thread's rows still
  coming are the transcript's skeleton over it; a failed first read is its
  Retry line alone over the composer, the skeleton back when a retry
  starts. The thread from before, found behind a fresh draft, takes the
  draft's place only while it is empty, in place, never a fade. A host out
  of reach is said once, in the connection line over the box; the field
  keeps its own placeholder and send waits, in a code thread as in Work. Where the tab's body
  cannot keep the file at 440px beside it, the dock lies over the whole
  body instead, its head and Close where they were. Before it would lie
  over the file, Files folds its own sidebar: while the dock is open the
  sidebar folds itself wherever keeping it would leave the body under
  800px (a view under 1000px; a 1440px window with the rail and the
  workspace's column is 980), and comes back when the dock closes. A selection's Ask opens the dock with the selection's chip.
  **States**: loading is the list's own bones (a 16px square and a line a
  row); an empty folder is one `Empty` ("This folder is empty"); a folder
  that did not load is `Empty` with why and Retry, and one that is gone,
  or that he may not read, offers the folder above it (else Back) in Retry's place, and a refusal with
  neither offers nothing to press; a later page
  that did not load is the state line over the rows it kept ("The rest
  did not load", Retry asks that page again); a search that left a place
  out says so in one line over its results, or under "Nothing found",
  with Retry (with nothing to press, "Folders on Purdue laptop were not
  searched" is muted, a fact about the list and no heading; so is a
  place whose files were matched by name alone, the words inside them
  not read: "Searched by name only: Events and General", or "…: TempCode
  documents and sheets", said under "Nothing found" or beside a place
  left out, never alone over hits); a machine
  asleep is one
  line over the list it kept ("The Windows VM is asleep", "This is the
  list from 1:40 PM.", Wake it) in the state line's shape with no failed
  glyph, or with nothing kept that line as the folder's `Empty`; while his
  Wake it (or his press on the folder) wakes it, the same line or `Empty`
  is led by the 12px spinner, "Waking the Windows VM", with nothing to press,
  and the rows take its place with no fade when they land ("The Windows VM
  did not wake", Wake it, if they do not); a machine that did not answer is the state line with Retry, its
  detail what is still shown ("This is the list from 1:40 PM.") and never
  its word again; a
  host a release behind is one 12px muted line under the tab row ("Update
  the box to keep tabs here"). Nothing moves between pages: a tab switched
  by a key changes at once.
- **The Mail view** (work-kit's mail client, shared with LifeOS, on
  TempCode's scale; docs/agents/work-mail.md). The view has no header of
  its own: the list's 44px head is the page's. The list is 296px (260 to
  480, kept), the reader beside it; at and under 640px of view they take
  turns, and the reader's toolbar leads with the way back.
  The head holds the mailbox (13px semibold, its unread count muted) on a
  menu of all ten, then Drafts (the document glyph with its count in 13px
  tabular, pressed while in Drafts, where it goes back), Filter and New
  mail as quiet 28px buttons, the same in every mailbox; under it the 28px search field, and one muted
  12px line when the network or an account's sync is down.
  A row is 68px (48px in two lines) at radius 6, 1px apart: a 20px gutter
  for the 6px unread dot, which gives way to a 14px tick box under the
  pointer and on every row once one is ticked; then the sender's face,
  24px, level with the first two lines in a slot every row and the
  skeleton share, so a picture never moves a word (his own face for a
  thread that is only his); the sender (600 and
  `foreground` when unread), the thread's count, and at the row's end the
  marks and the date in 12px tabular. The marks say each thing once: the
  14px circle-dot in `warning` for a thread that needs him or a draft an
  agent wrote (amber stays the one sign that he is needed), 12px glyphs
  for an invitation and for files. The second line is the subject, the
  third the first words in 12px; in two lines the first words follow the
  subject 8px on, 12px, in `faint-foreground`. Hover is `foreground` at
  5%, the open and ticked rows at 9%, at once. Under the pointer the date
  gives way to Archive, Delete and Mark read; with rows ticked the head
  becomes "3 selected" with those acts, and no row shows its own. A search
  lights the words it found, where a word starts, in `foreground` medium.
  An empty mailbox says so in one line at the column's middle, level with
  the pane's "No mail open". In Waiting on a row leads with whom he wrote
  to and its end says how long he has waited ("6 days"); under the pointer
  that gives way to Draft a nudge, Put off and Dismiss. The composer's foot
  holds "Remind me if there is no reply" as a quiet hourglass before
  Discard; once set it says the time in ink ("3 days").
  The reader's toolbar is 44px of quiet 28px buttons (Archive, Delete,
  Snooze, Needs me, More), its place in the list at the end; in Trash,
  Restore alone with its word. Its menus are the app's 28px menu rows. The mail is a 680px column: the subject
  (the 16px title), then each message under a hairline with a 28px face,
  the name at 600, the address, "to me" on its details, the time, Reply
  and its menu. A run of two or more read messages is one 40px row
  ("5 earlier messages") with two lapped 18px faces; a lone one folds to
  a row. A plain mail is 14/22 on 68ch in the app's inks, a sender's own
  colour kept and moved only when it would not read; a mail written for
  white keeps its white page at radius 8 in both themes, edge to edge.
  Quotes sit behind "Show quoted text". Held pictures are one `muted`
  strip with Show. Files are 40px chips with a 28px tile, which is the
  picture itself for a picture; two or more get "3 files, 4.1 MB" and
  Save all. An invitation is a card above the body: the date tile, when
  and where, Accept, Maybe, Decline, Open in Agenda; it leaves out a
  title the subject already says. The thread ends in the 40px "Reply to
  …" row.
  The composer is a card in the thread's flow for a reply and the pane's
  own surface, 720px at most, for a new mail: To, From and Subject rows
  with one value edge, the editor, and a foot bar with Attach, Picture,
  the formatting row, Saved, Discard and the one primary, Send. A link in
  the draft reads as one at rest, typed or an agent's: `link` ink, its
  underline at 40% of it, the pointer; a guest link's chip keeps its
  `muted` pill with its words in `link`. A click opens the link's popover
  under it, the selection bubble's surface (12px radius, 4px in): the
  address in 13px muted, cut in the middle, a hairline, then four quiet
  28px icon buttons (Open link, Copy link, Edit link, Remove link). Edit
  turns it into two 28px fields, Text and Address, with 12px muted names
  on one edge and one 12px `destructive` line under them when an address is
  refused. A chip's popover is 288px: its thing and person in 13px medium,
  the access and end, then the downloads, in 12px muted (the end in warning
  once it no longer opens), a hairline, then the app's 28px rows: Copy
  address, Open guest page, Manage…, Revoke… in `destructive`, a hairline,
  Remove from draft. No motion of its own beyond the popover's; it opens
  where the caret is and nothing in the text moves. A draft a
  thread wrote opens under one line: the amber mark, "Drafted in" and the
  thread's name in medium, then quiet xs buttons: "Round 3" with its
  chevron (once there is something to compare), Show in Mail beside a
  chat, Open thread. The rounds menu is the app's 28px rows, newest first,
  the round and its writer one comma sentence ("Round 3, Status mail") and
  the time 12px tabular at the end, then under a hairline "Compare with the
  first draft". A round opens in the md dialog: its writer and time as the
  one-line subtitle, one comma sentence ("Status mail, 2:02 PM"; "You" for
  his own words kept before an agent's edit and his restores), To, Cc, Bcc
  and Files only where they changed (12px, what joined washed, what left
  struck), the subject in 14 semibold when it changed, the words 14/22 with
  the review tints; the footer is Restore this round alone, and none when
  the round is what the draft says. No round is taken or left. An agent's
  edit landing in the open composer washes the paragraphs it changed with
  the review's added tint (`--add-bg`) for 1.6 s, then fades over 900 ms;
  his caret and scroll stay where they were. Beside a chat the draft is
  this same composer on the same column and centring; read only
  (sent, or its editing view failed) it keeps that 720px column, centred.
  In Drafts an agent's draft row reads "Status mail · first words" on its
  third line, its wait ("3h") where a time would be, and the unread dot
  until he opens it. Its Send shows one toast,
  "Sending to …" over a 3px track that empties across the undo time, with
  Undo; nothing has gone until the track is empty.
  Send's chevron is the app's 28px menu: a time the draft carries first,
  then the presets with their time muted and tabular at the row's end, Pick
  date and time…, and on a reply the checkbox row "Cancel if they reply
  first". The picker is a popover from the Send group: the calendar, then
  under a hairline the time (112px) and the zone side by side, one 12px
  muted tabular line saying when it goes (both zones only when their clocks
  differ), and the tick to the left of the one primary, Schedule. A
  scheduled mail in a thread's foot keeps a message's header: quiet xs Send
  now, Edit and Cancel send, then its time as a quiet button that opens the
  same picker (Move); under the recipients one muted line when they replied
  since or a try is being repeated. In Scheduled a row they replied to
  carries a 12px reply glyph before its time.
  A face is one avatar everywhere in Mail (a list row at 24px, a message's
  header at 28px, a fold row and a recipient's chip at 18px): the person's
  picture where LifeOS holds one (read from LifeOS's store as bytes, never
  from the web, and kept once read so it never flashes back to initials),
  else a Purdue sender's directory photo the box read from his Outlook
  (the same circle, swapped in with no motion),
  else a 14px glyph for a mailing list or a shared mailbox, else initials
  on `muted`, all inside the image outline. A picture that does not load
  gives way to the initials quietly.
  **The chat beside the mail** (work/mail/chat/, on the dock lifted from
  Files, work/dock/): Ask, a secondary small button with the Ask glyph at
  the reader toolbar's right end (flat on `muted` while the chat is open),
  an Ask glyph after Mark read in the ticked head, or ⌘L anywhere in Mail
  (a live canvas selection's Ask keeps ⌘L) docks a chat at the view's
  right edge, top to bottom, a hairline at its left and no shadow; Ask
  again or Close takes it away at once, never a tween. It is 360px to
  start (360 to 720, kept per window as `tc.mail.dockWidth`), the canvas
  split's sash between (8px grab, the arrows, a double-click back to 360).
  Mail lays out its list and reader in what it leaves, by its own rules:
  at 640px or less of room they take turns; under 480px of room the chat
  lies over the whole view, its head and Close where they were, the mail
  under it inert. Its head is 44px, level with the list's head and the
  reader's toolbar: what it is about at 13px medium (the open mail's
  subject, "6 mails" for ticked rows, the mailbox or "Results for “…”"), then
  Open in its own tab once it is a thread and Close, 24px ghost glyphs. No
  chip sits in its composer: the head names the subject once. A fresh
  draft shows at most three starters over the composer, 32px rows at 13px
  in `muted-foreground` going to `foreground` under the pointer; they go
  once he types. Its answers are cards in the transcript, 12px radius and
  a hairline, no card inside one: a draft (a 36px head, "Reply",
  "Forward" or "New mail" at 13px medium and its state at the end in 12px
  muted: Draft, In your reply, Sending, Scheduled for Tue 8:00 AM, Sent, Not sent,
  Discarded (one word a status, `sentState` in work/mail/sentState.ts: a mail he scheduled is
  never "Sending", and a sent one names no time the row does not keep); then To, Cc and
  Bcc in full at 12px, each name with the address it really goes to, and
  one plain line in medium when an address is not on the thread or there
  is a bcc ("Not on this thread: …. Bcc: …."); the words at 13/20, twelve
  lines then Show all; Put in reply, secondary, which opens the full
  composer when the card had to tell, and Discard, a ghost trash glyph); rows to act on (a head that says what the rows
  are, "Billing notices", never their count; 36px rows: a tick, the subject
  at 13px, the sender and the date at 12px muted; one press in the foot
  names the verb and the count, "Archive 3"; a row still reading its mail draws a tick,
  subject and date bone, and the press says its verb alone, inactive,
  until every row has answered); a task or an event (one 44px row: a 14px
  glyph, the title at 13px medium, one 12px muted line, Add…; after his
  Add, an event's Queued mark until the calendar has it, then Added with
  Open Agenda (LifeOS's row names no event to stand on; a task's Added has
  Open), or the refusal in red in the line's place with Add… again). A mail or a
  person named in an answer is a 20px chip on `muted` at radius 6 with a
  12px glyph.
  Mail's settings are flat groups of 44px rows; in Settings they are a
  page of their own, Mail, its groups (Writing, Reading, Signatures,
  Accounts, then Without asking you) as the page's sections under their
  own headings, and no second title; a signature and an account open as
  dialogs in the one dialog shape (the title beside a quiet Close, a
  hairline over the footer), every control in the account dialog at one
  width.
- **The Messages view** (TempCode's own, src/renderer/src/work/messages/;
  docs/agents/work-messages.md). Mail's frame: no header of its own, the
  list's 44px head the page's, the list 296px (260 to 480, kept as
  `tc.messages.listWidth`) beside the conversation, and at and under 640px
  of view the two take turns in the same places (one hidden, neither
  remounted), the conversation's toolbar leading with the way back. The head is "Messages" (13px semibold, the job's unread count
  muted after it) on a menu of All, Unread, Direct and Channels, and names
  the filter in force (the count only beside All and Unread; "Messages"
  while a search runs); under it the 28px search, then one 12px muted line
  while a source of the job is stale ("Discord last synced Nov 3, iMessage
  Nov 16"). Under 640px with a conversation open, its toolbar says its own
  source's line instead, so the fact is on screen once. A row is 48px at
  radius 6, 1px apart, in Mail's grid: the 20px gutter for the 6px unread
  dot, a 24px face (two 18px faces lapped side by side by 4px for a group,
  the front one ringed in the row's own fill, a 14px hash on `muted` for a
  channel), the name (600 and `foreground` when
  unread, muted when read) with its time at the end in 12px tabular, and
  the newest words in 12px muted, led by "You: " or the writer's first
  name. The 14px amber circle-dot before the time marks a thread's draft
  waiting there. No source chip: the source is said once, in the open
  conversation. Hover is `foreground` at 5%, the open row 9%, at once;
  under the pointer the time gives way to Mark read or Mark unread. Bones
  are eight rows in the row's grid; an empty list is one line at the
  column's middle with its true cause ("No chat is linked to Cosmic" with
  Open Connections, "No messages in Cosmic yet", "Nothing unread" with
  Clear filter; a failure "Messages did not load" with Retry). A search shows the messages that hold its words in the
  rows' place (the last answer stays while the next words are asked), the
  conversation's name in a row's ink and the time, then who ("You: " alone in
  a direct chat) and the words, cut to start a little before the match only
  where the line, measured in its own 12px font, could not show it otherwise
  (the lead and the match within about two thirds of the line, so words
  follow it; as late as it must, at a word where one starts there, else mid-run, so the match shows even deep in a
  URL; "…" only where words were cut), lit in `foreground` medium. A
  search's first bones say "Loading search results", the reader's "Loading
  messages". Name bones are fixed widths in pixels, different row to row. Under 640px the conversation's toolbar line reads "Last synced
  Nov 3" at the name's own left edge.
  The conversation's toolbar is 44px over a hairline: the name 13px
  semibold (a direct chat's opens the person in People when LifeOS knows
  an address) over one muted 12px fact ("Slack, CosmicGames") on its edge,
  20 + 16 inside the bar, and at the end two quiet 28px buttons, Start thread and
  More. Under it the column fades over 12px, the app's edge fade, so no
  sliver of a cut line sits at the seam. The messages are rows, not bubbles,
  in a 680px column stacked from its foot: a run of one writer inside five
  minutes shares one head (28px face, name 600 on the left edge, time 12px
  muted tabular on the right edge, giving way to the message's ⋯ on hover and while its menu is open, kept under keyboard focus), the words
  14/22 with their line breaks and http, https and mailto links in `link`;
  runs are 16px apart, messages in a run 4px. A day opens with its date,
  12px muted, centred on a hairline; "New" sits at the end of the hairline
  over the first unread message, 12px `foreground` medium. It opens over
  "New", else where he left it, else at its foot; while he is up the column
  a quiet pill at its foot says "2 new" and goes down. A Slack thread reply
  carries one 12px muted line above it: a turned arrow, then "Mia Chen:"
  in medium and the words of what it answers, cut where the line ends, none
  when that is the message right above. A message's menu (a
  right-click, or its ⋯ under the pointer at its top right) holds Start
  thread, Mention in a thread while one is open, Copy text and its link; a
  row's holds Mark read or unread, the two thread verbs, Open in the app and
  Copy link. A message he was sent to (a search hit, a chip, a tell) comes
  into view with 96px over it under a `muted` fill that fades after a
  moment over `--dur-slow`. A picture is drawn in place in its own shape
  inside 360 by 270, radius 8 inside the image outline, a skeleton of that
  shape while it comes; any other file is Mail's 40px chip with its 28px
  tile, named by its press ("View runner-budget.xlsx", "Download
  build.zip"), and while its bytes are still on their way the same chip with
  a spinner in its tile and its name muted; a file that cannot come is one 12px muted line, its glyph,
  its name in medium `foreground` (a long unbroken name wraps inside the
  message), why, and 8px on its quiet controls: Try again, which asks
  LifeOS again or reads the bytes again (the file then draws as coming, its
  chip's spinner or its picture's skeleton, once LifeOS marks it wanted);
  Open in its app where it has an address; a picture whose bytes do not draw
  takes the same line. A picture is never wider than its message. The composer sits at the column's foot
  on the composer's surface (`card`, a hairline, radius 12), which takes the
  field focus standard at its outer edge (`focus-field`) while the field
  holds the keys, never while a foot-row button does: a field of one
  to eight 14/22 lines, then the foot row, the place for one-press answers
  at its left and the one primary button at its right. Above the box, one
  12px line when there is something to say: LifeOS's reason where nothing
  can send (the button is then Copy, with Open in the app quiet beside it),
  a thread's draft (the amber circle-dot, "Drafted in" and the thread's
  name in medium, LifeOS's reason while its button is Copy, for a copy-only
  draft or a held one where the route says no, wrapping whole while only the
  title is cut, then its controls in ink at
  the line's far end, apart from the name: Use draft while the field holds
  his own words, Open thread; Discard beside the primary), a thread's held
  reply whose press failed (the red mark and "Not sent.", or, its outcome
  unknown, the amber mark and "May have gone."; then the thread's name in
  ink; then 10px on, muted, LifeOS's reason or, unknown, "Check whether it
  went first"; the route's reason while the button is Copy; and Open in
  Outbox at the far end. The line wraps rather than cutting, a wrapped row
  flush with the mark (the 10px is the line's gap); only the thread's name
  may be cut, its whole shown on hover while it is; no tip repeats the line;
  no Discard, its words never in the field, no amber mark on its row); his
  own Send or Undo whose outcome is unknown (the amber mark and "May have gone.",
  10px on, muted, "Check above before sending it again", and Use words at
  the far end, off while the field holds a draft's words; its words wait
  there, never in the field; Undo's words held while a draft sends take the
  same line, muted "Taken back while the field held a draft", no mark); a held
  draft another window is sending (the draft's line with "Sending from the
  Outbox", the field read only, Send off, no Discard or Use draft), or one
  out of the Outbox's list not yet known to have ended (the same, "Waiting
  in the Outbox"). A refusal in red stands above that line, never in its place. His reply shows as his own message with one 12px line under it:
  "Sending" and Undo (in ink, as Retry), or the red mark, "Not sent.", LifeOS's reason and
  Retry. His own words leave the field at Send's press, the button turning
  busy until LifeOS answers. A held draft's words stay in the field until
  the host has taken them: while its press goes the field is read only, Send
  busy, Discard off, the draft's line still naming its thread; refused, the
  field is as it was, with the refusal in red above the line. While any of
  his actions waits on the host (Send, a held press, Discard, Copy, Undo
  placing its words) the others are off and the field is read only (but
  during his own Send, which empties it), the one waiting busy; a held
  press's line and button stay those of the press until it settles. A
  control he had focused that gives way to another (an attachment's Try
  again, a pane's Retry) hands the keys to what takes its place, or to its
  wrapper with the standard ring until something does. A message that arrives at the foot rises 4px and fades in over
  `--dur-fast`; nothing else moves.
- **People** (the People view, work/people/; docs/agents/work-people.md).
  The list is a 720px column, one 32px row a
  person, the 24px face, the name in `foreground` (cut first, so it never
  runs over the date), when they were last heard from at the end, tabular;
  no address (the page leads with every one). A person's page takes the Projects
  way back in the 40px header (the arrow, "People", their name muted) and
  its two quiet verbs, Write and Start thread. The body leads with the 40px
  face beside the name (the 16px title recipe) and their addresses and
  numbers as one comma line in 12px muted, then the notes at 14/22; then
  each section that has something, 24px apart, under a 12px medium muted
  heading: rows of the list's 32px shape, a title, a 12px muted second
  line, a time at the end. A section with nothing is not drawn, and no
  row repeats what its heading says. An Agenda row names the people at
  an event as one muted comma line ("With …"), each name a link on hover;
  for a meeting a booking or a poll made, who booked (or whom the pick
  invited) leads the line, a name no contact matched plain, and its call's
  link is a link-styled Join under the start time.
- **Agenda and Tasks** (work/agenda/, work/tasks/). An Agenda row opens
  the meeting's page on a press anywhere on it; its verb (Prepare, or
  Follow up once the event is over) is a pointer's shortcut out of the Tab
  order, drawn on hover over the title's end on the row's own fill, its
  first 12px fading the title out, so the title runs the row's width at
  rest. ↑ ↓ move between rows in Tasks and Agenda as in People. New
  event is the small dialog, so Day stands over the two times (its fields
  share one row only from 420px, more than the small dialog's body
  leaves). With no calendar of the job that takes events it is the one
  muted line, the job's name and "has no calendar that takes new
  events.", with no
  fields, no Add and no Cancel: the title's × or Escape closes it, and
  what he typed comes back if a calendar does. Under
  Waiting a task's second line is the name alone: the heading says the
  rest. A closed task's sheet says so at its foot as a fact, "Done Nov 24"
  (or "Done yesterday") where LifeOS kept the time, else "Marked done";
  "Dropped" for a dropped one.
- **Clashes** (work/clashes/; docs/agents/work-clashes.md). A clash is a
  fact about an event, so it sits on the event, in words, where he already
  reads it: no page, no count on the rail, no badge.
  On an Agenda row it is one more 12px line under the place, in `warning`
  (he is needed), in the words of that event's side: "Overlaps Varsity
  Basketball (Ref), 6:00 PM", "15 min short after Staff meeting (Purdue)",
  "About 15 min short…" for a drive worked out without the map (to the
  nearest five minutes, as its drive line is). The other event's job is
  named only when it is another job, and its time takes its weekday when
  it starts on another day within three days ("Wed 11:00 PM"), its date
  further off ("Jan 14, 9:00 AM"): a weekday reads as the nearest day of
  that name, and within three days that is always the true one. Two
  drive lines that would read alike each take the other event's start
  ("15 min short before Site visit (Ref), 10:30 AM"). An event with several
  clashes has a line for each, so every one named can be opened. A line
  wraps whole, never cut, and is a link `Button` at the line's own 16px,
  its press 24px tall, that takes an underline on
  hover and opens that clash's dialog; the row's menu has
  Show clash, or with several "Show clash with Varsity Basketball" for
  each (two of one name take their job and time, the time as the line
  says it: "Show clash with Stand-up (Refereeing, Fri 9:00 AM)"). An event that is over carries none, and a clash goes from the
  row, its menu and its dot once its later event is over (Running late
  is for the time after the earlier one ends). Over is by the end LifeOS
  gave the clash, so an event with no end keeps its line for the hour
  the rule runs it. The line arrives with its
  read and nothing pulses for it. "Leave 4:35 PM" under the time is from
  where he will be: the event before when that ends within three hours,
  else the day's start.
  The Clash dialog is the `sm` Modal. While it reads, it draws its own
  shape in bones: the day's line, then each event's title, its two lines
  and, 8px under, the row its ways out stand in. Its title is the fact ("Two things
  at once", "15 minutes short", "About 15 minutes short"), the later
  event's day the 12px line under it. The body holds the two events in
  time order, 12px apart: each its title (14/22 medium), then one 12px
  muted line of its time span (tabular; a start on another day than the
  title's line names takes its weekday within three days, "Wed 11:00 PM",
  else its date, "Jan 7, 8:00 AM", and the end is said beside its own
  start, "Tue 11:00 PM to Wed 3:00 PM") and, 8px after,
  its job (the sector's 8px dot and, 8px on, its name), then where it is (the place as the
  map names it, less the country; his calendar's own words when the point
  is a town's centre or a start standing in); a long title or place
  wraps, whole, since a tip on a cut line is out of the keyboard's reach.
  Each event is a group named for it, so a verb under it says
  whose it is. Between the two is a
  hairline, which carries the drive in 12px muted at its middle when both
  have a point ("38 min drive, 24 mi", "About 40 min, 25 mi"). Under each
  event, 8px down, are the ways out it allows and no others, as outline
  `sm` buttons: Decline, Propose new time…, Move…, Running late…; an
  event that is over allows none. The foot
  has "This is fine" (ghost) at its start and Close at its end. The host
  runs Decline, a time, a move and This is fine through its own LifeOS
  session: while that is down, none of them is offered and one `DownLine`
  under the two events says the host's state, its computer named (it also
  stands for Running late's); a step already open keeps its note or times,
  says the line and holds Send until the host is back.
  A way out swaps the body for its one step: the event, one 13px muted
  sentence of what goes and to whom (the event stands above it and is not
  named again; a proposal says his reply turns to Maybe, as the calendar
  makes it; a move of an event with guests says they are told the new
  time), then Day, From and To (on one row from 400px of the dialog, else
  Day over the two times) for a proposal
  or a move, and a Note for a decline or a proposal; the foot is Back and
  Send (Move for a move). The times start filled: the earlier event with
  the latest quarter hour that still ends a drive before the later one
  (before the time that one asks him there, when a drive clash tells it),
  the later with the first after the earlier ends, never a time already
  gone; the start lands on the quarter hour and the event keeps the length
  it has. A field he leaves as
  offered sends the instant offered, each field on its own. A To before
  the start on the clock is the next day's, and says "Next day" under it;
  the same minute is no span. An event a day long or more keeps the days
  its end is past its Day, and one that ends further on than the next day
  names that day under To ("Sat, Nov 28"). A time the clocks skip on the
  day it falls on is refused in words, its field ringed in `destructive`
  until he edits and the day still named under To; a From or a To that
  is the second time its clock shows, the night the clocks go back, says
  so under its field ("Second 1:30 AM", "Next day, second 1:30 AM"), as
  an event's own times do ("1:30 AM to second 1:30 AM"); a time already
  gone is refused too. Send
  holds its width and spins, and the step's fields are locked while it
  is out; a toast answers the press and the dialog closes on the clash it
  showed, though his own press is what ended it. The toast says what is
  true when the host answers: a calendar's act is with LifeOS's sender
  then, not yet on the calendar ("Declining Staff meeting…", "Proposing a
  new time for Staff meeting…", "Moving Dinner…"), and only a move
  written in LifeOS itself is done ("Moved Dinner"). A Send that left
  and got no answer may have gone all the same: the step says "The host
  did not confirm the send. Check the calendar before trying again." as
  its alert and keeps Send off, with Back on; a refusal stays in the
  step in LifeOS's words, in `destructive`, as an alert. Back puts focus on the way it came from, or on Close when that way is gone. While the dialog
  reads a clash it was not handed, it draws the two events' bones with the
  hairline between them (and says "Reading the clash…" to a screen
  reader); a step he is typing in stays when the calendar settles the
  clash meanwhile: the title turns to "No longer a clash", the step's one
  sentence turns to "Nothing was sent." (read out as it turns) in the
  lines the sentence held, Send is off, and nothing moves; unless a Send
  of his got no answer, when the sentence stays and the alert says to
  check the calendar, since the clash may be gone because the act went. A step with
  times whose pair changed under it (either event's time, or the drive)
  holds Send the same way and says "These events changed. Go back for a
  new time.", since its offer was made for the pair as it was (never
  under his own press, which is what changed it); a step whose event
  ended while it was open says "This event is over." and sends nothing. What a
  read said for certain holds while a later read is out or fails: a clash
  seen gone never comes back from an old copy; a read that failed says why in the body; two
  events that no longer clash are the title "No longer a clash" over the
  foot, with nothing between; the same two that still clash after one
  moved to start first are the same clash. Running late… opens Mail's composer in
  that job's workspace with the people on the event and one line, and
  lets go with LifeOS's words when the read of those people gets no
  answer in ten seconds; if the two change or stop clashing while it
  reads, or the later event ends or changes job (as the screen or the
  read's own reply says), nothing is drafted and the press is his again
  on the pair as it is; once the time he would have been there by is
  behind him, its line says "I'm running late." and leaves how late to
  him; "This
  is fine" closes with a toast that carries Undo; it goes with the pair
  as he sees it, and LifeOS refuses it in words when a calendar changed
  the pair a moment before.
  In the Week and the Month a clashing event's block carries a 6px
  `warning` dot before its title, named "Clashes with another event".
  Events at once share their day's width in the Week; a block under 64px
  keeps its title on one line, cut whole with an ellipsis, and drops its
  time line, since where it stands says the time (agenda/agenda.css);
  pressing the event opens its day's list, where the line is. An event
  that is over wears none, as its row carries no line.
  Start addresses is a row of the Work page's Travel section that opens
  a dialog (`StartPlaces`, work/clashes/StartPlaces.tsx): Home, then the six jobs in
  LifeOS's order, each job's title its sector dot and name. A row's line
  is the place as the map named it; "Home" in muted text where a job has
  no start of its own; "Not set" for Home with none; a 12px spinner, 8px,
  "Looking up…" until LifeOS has placed a new address, turning by itself;
  the typed address with "Not found" as the row's red line when the map
  did not find it (a pasted link, which the map is never asked, says so
  at once and wraps inside the row); the typed address and ", using the
  town centre" while only its town's centre is known (said at once; the
  row turns by itself if the map then finds the place). Nothing on the row says whether a job's places go to
  the map: that lives in the dialog. The row opens a small dialog named
  for Home or the job, and its button is named for what the row says
  ("Change Purdue: Cedar Hall, 4 Elm Street"): one Address field, and for
  a job the switch "Look up event places on Apple Maps" with its one
  line, "When off, this job's event places never leave your machines.",
  and Use home at the foot's start while the field holds an address: it
  empties the field and leaves focus there, and Save sends that with
  whatever else changed, for that one job alone (another job's start or
  switch, changed elsewhere meanwhile, is kept). The fields are locked
  while Save is out, for ten seconds at most: then the dialog says
  "LifeOS did not answer. Save again to be sure." and he can. A read
  that shows what Save sent is the Save done, whatever became of its
  answer: while Save is out the dialog closes on it; after the wait ran
  out the words go and what it sent is no longer his edit. An edit is
  what differs from what is stored: a switch flipped back, or a value a
  read comes to agree with, follows the reads again, and an address he
  changed by spaces alone gives way when another comes in. An address
  is compared and sent as LifeOS keeps it, runs of spaces as one. An open
  dialog keeps what he typed when a read fails or the session drops (a
  field he has not touched follows the reads, and Save is on whenever
  the form differs from what LifeOS holds now): it
  says why in its alert, before what LifeOS said of an earlier Save, and
  Save waits for a read that is current; while a read is merely out or
  the session is still connecting, one 12px muted line says "Waiting for
  LifeOS…" after a 12px spinner.
  Save stays off until something changed, spins, and closes; a refusal
  stays in the dialog, as an alert. No toast: the row is the
  answer. Signed out of LifeOS the section is absent; while it reads,
  seven row bones.
- **The Money view** (work/money/; docs/agents/work-money.md). A job's
  ledger read as money, one 880px column read top to bottom like a
  document, 16px from the sides, sections 24px apart under 13px semibold
  headings. The 40px header holds Month or Year and the stepper (two ghost
  arrows round the period in 13px tabular, 120px wide so the arrows never
  move), drawn only once the job is known to have money or something
  waiting (never before the first read lands, never on a job with none,
  never in a columns fault), then Add and More, two menus of plain text
  rows as the other Work views' header menus are; Entry…, Trip… and
  Mileage rate… draw from the period's read and stay off until one has
  landed (Receipt… never waits). A read belongs to its
  period: when the period changes the body is bones until that period
  answers, and a failed read keeps only the same period's last figures
  under the state line. Money has one right edge: By category's amounts,
  Entries' Amount column, Owed's and To confirm's amounts all end 120px
  inside the column, and what follows an amount (the paperclip, Paid,
  Review and a row's menu) sits in those 120px, ending on the column's
  edge (layout.ts). Under 640px of view the least fact gives way first: Entries'
  Category becomes a 12px muted line under Who and Date narrows to 64px,
  By category and Entries
  end their amounts 48px in (the paperclip's room), Owed and To confirm
  keep their 120px for their presses, Owed's who and what wrap as one run
  of words rather than cut beside Paid (whose name says both); and under 520px of header Month or Year moves to two
  ticked rows at the head of More, so Add and More stay in the header. The 520px is the header's
  content box, inside its padding, for both the toggle's container query and More's measure
  (`headIsNarrow`, on the fractional width), so at no width is the choice in neither. To confirm leads the column while anything waits: a
  row each, a 32px picture (6px corners on the image outline, the receipt
  glyph where there is none), who or the file's name in foreground over
  the date in 12px muted on its edge (the year only when it is not this
  year's; where the column is too narrow the first fact cuts with an
  ellipsis, the rest drop whole, and the words' tip says the whole row), the amount, Review and the row's menu; a receipt still being
  read shows the spinner and "Reading…" and nothing to press, its slots
  kept so the rows line up. Discard is in the row's menu and is said back
  in a toast with Undo, never asked about. The calendar's games and paid
  events follow under a 12px medium muted group name, "From the calendar",
  16px below the receipts (still drawn when only offers wait), with Add
  all at the end of that line once two can be added ("Add 2" when some
  need Review, so the label says its reach), each as a receipt's row: the
  event over its day ("Sat Nov 21") and its miles as a muted comma run
  (`Facts`), never a dot, and its fee with cents in the amount column, on
  money's one edge; Add when both are known and the miles
  were measured, else Review, its word on the column's edge as Review's;
  Skip in the row's menu, said back in a toast with Undo (an event skipped
  meanwhile is added by nothing and said by nothing). Then the figures, as text on one row with a hairline under it
  and no heading: In, Out and Net for the period, then, at the row's end,
  Owed to you and You owe, which are not the period's and are drawn only
  when not nothing; each a 12px muted label over a 16/24 semibold tabular
  figure, no tiles and no colour on a number. A year adds one chart, In
  and out by month: paired bars in `chart-1` and `chart-2` with a legend,
  since it compares two things, no bar below the axis (the hover still
  says the month's true, signed sum, "Out -$20.00"), money short on the
  axis ($1.2k from a thousand up, cents kept where neighbouring ticks
  would read alike). By category is a flat list on one scale (each bar its
  size beside the largest), the name, the 8px `chart-neutral` bar and the
  amount, `+` before money in; a row's press narrows Entries to it, and
  the heading then names the category beside a Clear. Owed is two groups,
  Owed to you and You owe: 40px rows of who and what for in muted, how
  long ("32 days"), the amount and one ghost Paid that spins while it
  lands, its word on the column's edge and the spinner opening to its
  left (on a row with money both ways, where one status covers both
  sides, Open ledger in its place, ending on the same edge); a cost to be paid back leads with what
  it was for and puts the seller after it in muted (with no For, the
  seller and "to be paid back"), so it never reads as the seller owing
  him. Entries is the flat `Table` (Date, Who, Category, Amount, and a
  paperclip where a receipt is kept; every row's money in the one shared
  form, `moneyWords`: "+$30.00", "$20.00", "+$30.00 and $20.00", "-$20.00
  out" for a correction below zero; Amount is 112px always, and a rare
  row with money both ways breaks its two figures onto two lines in its
  own cell, so it grows taller and no row's Who is cut to a letter; rows
  with money and no date Money can read are one quiet muted line under the
  table ("Row 7 has money and no date Money can read, so no month or year
  counts it.") with Open ledger, as the mileage log's fault line is; the
  log's trips with no readable date are the same line under the Mileage
  heading, after the miles line, with Open mileage log);
  the whole row is one press, reached
  by Tab, that opens the entry dialog, and it takes a `muted` fill in hand
  and while focused within, the table's one row with one, since the row is
  the control. Mileage, when there was any, is one muted comma line; a
  mileage log that cannot be read is one quiet line in its place, never a
  zero ("The mileage log has no Miles column, so its trips are not
  counted." or "The mileage log could not be read, so its trips are not
  counted.", with Open mileage log; or "The mileage log leads outside this
  job's folder, so its trips are not counted."), while the ledger still
  reads and Open ledger works; Open mileage log on a log that leads out
  of the job opens nothing and says so in a toast. Loading draws what
  never changes as text (In, Out and Net, the Entries heading and the
  column heads) and bones only what the read fills: the figures and six
  rows of Entries' own table, a bone in each cell; the table's layout is
  fixed, so its columns stand where the header puts them and nothing
  slides when the read lands. A ledger that leads
  outside the job's folder is a failed read in the host's words, never
  "No money yet". "No money yet" ("Drop
  a receipt here.", Add entry) shows only when the job has never had money
  in any period (`any`) and nothing waits, so the first drop on a new job
  is seen; a period with nothing keeps its figures and says "Nothing in
  November 2026" in the table's place; a ledger missing a needed header is
  the state line over To confirm and nothing else: "The ledger's columns
  changed", "No In or Out column" and Restore columns, or, where an
  unknown header holds cells, "No Out column: Spent may be it, name it
  back in the ledger" and Open ledger, never Restore (it would add an
  empty column beside his figures); a money header that stands twice says
  "Two Out columns: rename or remove one in the ledger" and Open ledger. The entry dialog is one form for a new
  entry, a row and a receipt to confirm: Amount (focused and selected, "$"
  quiet before it) beside Date, Who (the ledger's names offered) beside
  Category (the list, then New…), Spent or Received with To be paid back
  beside it for money spent (ticked, Status is not drawn: the two never
  disagree), Status beside For. Return in any field saves, pressed afresh
  each time (a held key saves nothing more); Save waits for an amount and
  a date. A row the one-way form cannot say (money both in and out, or an
  amount below zero) opens read only, its stored values in read-only
  fields at full ink with no picker, its status always shown, focus on
  Open ledger, under one muted line, "This row has money in and
  money out. Edit it in the ledger." or "This row has an amount below
  zero. Edit it in the ledger.", with Close and Open ledger in the footer;
  Open ledger spins with the dialog open, a refusal stays in the dialog's
  error line, and the dialog closes once the ledger opens.
  On a ledger others can open a write waits as a suggestion, and every
  write says so (an entry, Paid, an accept, a trip's pay or log row):
  "Suggested in the ledger. Accept it there.", with Open ledger; one press
  is one toast: a suggested invoice's created toast carries "Its row waits
  in the ledger for you to accept." as its second line, Add all says a
  suggestion once, and restored columns are said on the line alone
  ("Restored as a suggestion: accept it in the ledger"), whose press
  becomes Open ledger for as long as the read says the headers wait in
  the sheet; rejected there, Restore columns is back. Review opens the
  entry dialog wide, titled "Confirm receipt 1 of 2" while more wait, the
  picture in one 420px slot of a 320px column at the left, whatever its
  state, so Save never moves as it lands (a short scan at the slot's top,
  a taller one scrolling inside it; one muted line, "The picture did not
  load", with Retry where it failed or the browser could not draw it) and what was
  read in the fields, empty where nothing was, with no mark of how sure
  the reading was; Discard sits at the footer's start, its word on the
  picture's edge, and waits while Save is in flight; Save shows the next
  waiting receipt in the same dialog, Amount selected again. A file held
  over the view, its header too, lays a quiet wash over the body with
  "File as receipt" in foreground on a patch of the background; the view
  takes the drop itself, so it never starts a thread, a drop (or paste, or
  pick) of nothing Money files says "Money files pictures and PDFs." and
  how many were left out, by the host's own rule (`receiptFileName`); and
  from the drop until the host has every file one loading toast says
  "Filing 2 receipts…", let go when they reach To confirm or settled to
  the refusal. Add → Trip… is the trip dialog (Date, Name, Place, Miles
  there and back beside Fee, "Estimated: check the miles" under an
  estimate) led by From the calendar; Add waits for miles or a fee, and a
  fee of 0 is none; an event added before keeps the form open with "That
  event was already added." (one skipped meanwhile, "That event was
  skipped, so nothing was added."); an event picked there takes up one
  he skipped before. A trip typed by hand that the host already has is
  the dialog's own earlier Add: saved when it filed what the form holds,
  else the form stays with what was filed ("This trip was already added
  with 24 mi and $80.00 pay. Change it in the ledger or the mileage
  log."). More → Mileage rate… is titled for its year
  ("Mileage rate for 2026") and holds one quiet-"$" field, Per mile,
  seeded from the stored rate in plain decimals, padded to two places and
  never rounded ("0.70", "0.7251", never "1e-7"), with "Later years
  without a rate use the most recent one." under it. More → Export… asks the year (this one and the four
  before, the period's first when offered) and three boxes, all ticked:
  Spreadsheet (Excel), CSV, Summary (PDF); Export spins through the host's
  files, the summary's print and its keeping, then one toast, "Exported
  2026 for tax time", with Show in Files and, on its second line, one
  comma sentence of what was replaced, removed or could not be made (a
  summary not of the year's newest export says so in the host's words); with nothing
  made it stays open with the error. Add → Invoice… is a wide form: To,
  then Number, Date and Due in one row (the next number and his usual
  terms from the host), the lines (What, Quantity, Rate, the line's amount
  at its end, a remove on every line but the first, Add line quiet under
  them; Return in a line adds the next) with a quiet "Total" and the total
  under the amounts in semibold, then his own details, asked whole the
  first time and one muted line with Edit after; Create waits for a name
  in From. Create prints it and keeps the PDF with its row, then one
  toast, "Invoice 1042 created", with Send…. A Purdue job's Add also has
  Purchase request…, the same form with Vendor for To, Needed by for Due,
  a Reason, From for the name, and no How to pay. Send…, there and in a
  kept invoice's or request's own dialog (at its footer's start), opens
  the job's Mail with the composer filled (no address, the subject, one
  line that claims no attachment) and toasts the PDF to attach with Show
  in Files: the composer takes no file from outside, and nothing leaves
  until his own Send. A PDF's or a picture's More in a job's canvas pane,
  a mail's attachment or a file, holds File as receipt, after the pane's
  own rows and before Close: "Filing to Money…" at once, settling to
  "Filed to confirm in Money" with Open Money, or to the host's words.
- **A meeting's page** (work/prep/; docs/agents/work-prep.md). A view
  inside Agenda with no row in the column. The 40px header is People's
  way back (the arrow, "Agenda", the event's title muted) and holds one
  quiet verb for where the meeting stands (Brief me; Add notes once it is
  over; Follow up once notes stand; nothing once a brief or an outcome
  stands) beside More. While a thread writes, the verb's place is a
  spinner and a muted word ("Preparing", "Following up") that opens the
  thread. The body is People's column (720px, the same insets): the
  title on the 16px recipe, wrapping rather than cut, and one 12px muted
  comma line under it ("Today, 2:00 to 2:45 PM, RecWell 204, leave
  1:40"). What a thread wrote is body text (14/22) at a 65ch measure, a
  paragraph a line, 8px apart, with no heading while it leads the page:
  the brief before the meeting, the summary after. A line that names a
  mail, a task or a document is pressable on the row's hover fill. While
  the brief is being written its place holds three text bones; when it
  lands on an open page its lines rise in as steps do (`.step-land`, a
  step apart), and a page opened with its brief replays nothing. Then
  each section that has something, 24px apart under People's 12px medium
  muted heading: rows of People's shape (13px on 20px lines, a 12px muted
  second line, a 12px tabular fact at the end). A row that opens nothing
  is the same box with no hover. A person's row leads with the 24px face;
  its second line is their newest mail's subject and its end that mail's
  day, or "Declined". "Last time, Nov 16" is a heading that opens that
  page. A page with no one on it says so in one muted line with a ghost
  Add people after it. After the meeting the outcome leads: his notes at
  14/22 (six lines while they lead, two once the outcome stands over them,
  then Show all only when they run past that as drawn); Decided; To do; Open questions; Mail;
  then the brief under its own heading and the rest as before. A
  suggested task waits on `--add-bg` with a 16px checkbox at its first
  line, rows 2px apart and no wider than the brief's measure (a tint the
  column's whole width would shout), who it falls to as its muted line and
  when it is due at the row's end, as under Tasks; on the tint the box's
  edge is `muted-foreground`, since the usual hairline does not read there; the section's
  foot holds a ghost Tick all and, only while one is ticked, the page's
  one primary button, which counts them ("Add 3 tasks"). A filed task
  loses the tint, takes LifeOS's mark where the box was, and opens its
  sheet. The mail is one row, "Follow-up to Maya Chen and Tom Beck" over
  "Waiting in the Outbox", which opens the Outbox on it. A part that did
  not load, or a filing LifeOS did not take, is the view's one state line
  with Retry. A recording its computer cannot transcribe reads "The
  transcriber is not set up on the box." (that computer named), with Open
  Settings, at Connections, only where this window may change it. The one-time offer of Prepare ahead is a 12px muted line
  under his first brief with a ghost Turn on and a dismiss. Loading draws
  bones in the page's shape. The Notes dialog is the 576px form dialog:
  one field at 14/22 that keeps its height and scrolls, under it two
  quiet 12px verbs (Use a recording or transcript, Write in a document)
  that wrap when the dialog is narrow, then Cancel and Follow up; it keeps
  what he typed however it closes, and Cancel spins while it does. While a
  file goes up the two verbs give way to the 4px `Progress` bar under the
  file's name (which truncates) and the per cent (which never does), with
  a spinner in the bar's place until the size is known.
  Add people is the 448px form dialog: a search, then a list that keeps
  its height, a row a person with a checkbox, the face, and the name over
  the address in 12px muted on its edge, 44px (32px with no address).
- **Project screens** (the Projects view; the tracker's projects screens,
  shared with LifeOS, on TempCode's scale). The view's one 40px header
  holds the screens' bar: the view's name on the list, else the way
  back, then the controls at its end, all quiet 28px buttons (New
  project; on a project New thread and New task) and a 28px ⋯. No second
  bar is drawn. The way back is one shape on every screen: a 24px ghost
  arrow, then the name of where it goes in 13px medium ("Projects", or
  the project a task or document was opened from). A row is 32px of 13px
  words on 20px a level, its bar the row radius (8px), `foreground` at 5%
  in hand and at 9% selected or pressed, at once. A project's name is the
  document title's recipe (18/26 semibold, -0.01em), edited in place.
  No screen draws a meter: a project's work is "2 of 7", done of all,
  in plain muted numbers, and a stage of work is a mark, never a word in
  its colour (a state's 14px glyph in `stage-doing`, `stage-waiting`,
  `stage-done`). Work in hand takes no hue (`muted-foreground`), as a
  working thread takes none: amber stays the one sign that he is needed.
  A task's key (PUR-41) shows only on the row in hand and in its menu
  ("Copy PUR-41"). A field with no value draws nothing: no "Due" or
  "Waiting on" slot.
  - **The list** is the tracker's rows for one job, in a column of
    64rem: one 32px row a project, with Next (its next task and when it
    is due: late in `destructive` with how late, "2 days late"; due today
    in `foreground`; later muted), Waiting on (the name in `foreground`,
    its age muted, "Sam Ortiz 6 days"), Threads (the most pressing
    thread's mark and outcome, as on the tracker; empty when it has
    nothing to say), Done
    ("2 of 7") and Target. One 12px muted head row names the columns
    once; the project column has no label. Rows sort by target date,
    none last, then by name, as the tracker's, so a row never moves
    because its work does. Paused and
    backlog fold under one quiet line ("1 paused, 1 in backlog"), Done
    and Dropped under "Show finished". One New project, in the header;
    the ⋯ holds Board. Under 896px a row is two lines (six columns need
    that room): the name and the
    target, then the facts as one 12px comma sentence. A cut Next is
    whole in a tip while the row is in hand (the pointer a while, the
    keyboard's focus at once), with no Tab stop of its own; a clipped
    Threads cell has the thread's title and its words in its tip. Loading draws
    bones in the rows' shape. A facts read that fails keeps every row and
    its count, with one muted line at the foot, "Next and Waiting on did
    not load.", and Retry.
  - **The board** (Board in the ⋯) keeps its lanes as open columns with
    no fill (a folded lane neither), a plus each but Done's and Dropped's, so a card is the one surface: `background` with
    a hairline (6px), a stronger hairline in hand, no shadow; it says its
    name, done of all and its target. Only a card being dragged lifts.
    Its menu opens on a right-click, or on the menu key or ⇧F10 when the
    card has the focus.
  - **New project** is the form dialog: Name, then State (Backlog, Active,
    Paused: a project starts open) and Target side
    by side, Cancel and Create (the one primary). While Create writes,
    Cancel and Escape do nothing. A refusal stays in the
    dialog with its words and Create reads Retry.
  - **A project's page** is one reading column at the document page's
    measure (44rem): the name; one 12px muted facts line (job, state,
    "target Feb 14"), each a press that changes it; the brief (the
    description, whole, as prose); Plan, with done of all beside it in
    plain numbers and, at its end, the tabs (All, To do, Doing, Waiting,
    each but All with a plain count, since the head says the whole; no
    chip) and Display, no rule above or
    below; the tree (or the task board, which keeps the brief, Files and
    Log around it; grouped by State or Priority, New task draws the plain
    tree while its line is open, Tab in it too, as does a row's Add
    sub-task, and the groups come back when it shuts; Tab and Shift+Tab keep the words typed, and Tab nests only under a task the tab shows; a tab that would hide the task an add line stands under draws it quiet, as an ancestor, and All opens the path above it whatever is folded, so the line keeps its place and words; New task from
    a board card's menu opens the project in List with the field focused);
    "2 done"; Files; Log. Sections stand 40px apart with
    a 14/600 head, no boxes. Files lists the project's documents, sheets,
    links and items and the files its threads made or changed, newest
    first, a 32px row each: glyph, name, then "Made by Seat map for 64"
    and the time muted at the end; a file a thread made opens in a Files
    tab of the job, a batch's files a row each. A host whose read failed
    keeps the rows it last gave, and Files ends with one muted line, "Some
    files did not load.", and a Retry button, never a file row and never "No
    files yet"; while a host's first read is out the known rows stand and
    "No files yet" waits. Log is his notes, LifeOS's changes
    ("You moved it from Backlog to Active") and the threads with their
    outcome under their title ("1 mail to send"), save what Files lists
    (a made outcome: the title alone), newest first, a 16px
    mark, the words and the time; Add note at the head's end opens the
    form dialog. The ⋯ holds Rename, State, Target date…, Board, Share…,
    Project settings… and Delete project…. A row in hand shows its key
    and Start thread in its tail; waiting reads "Waiting on Sam Ortiz 6
    days"; every thread on a task shows its mark in its row at rest, newest
    first, its title and outcome in the tip, each opening its own thread.
  - **The peek** docks flat at the pane's edge with a hairline and no
    shadow or corner, 44% of the view's pane (560 to 960px); the work
    makes room for it on a pane of 1280px or more, and under that it lies
    over the work; one rule of the pane decides both. Its Open and Close float over its corner so its title
    stands level with the page's; it is never wider than its pane. A peek
    over the work takes the focus and the work under it is inert;
    a press on the work it covers shuts it, Enter on it opens the task,
    and the page's keys wait until it shuts;
    shut, the focus goes back to its row, but New task and Rename in the
    header shut it first and take the focus to their field. Its
    sub-tasks are flat rows, their key
    in hand, "1 of 3" in muted numbers on a task with sub-tasks and the
    thread marks at their end, as on the tree's rows. A task's page names its project once, in the way
    back; under its title it names only a parent, where there is one
    (the peek, with no way back, names both). A Work project's settings are a sheet with its name, state,
    target (the kit's own Target field, as New project's), rules, accounts
    and sharing and nothing of code; what LifeOS
    cannot take now is shown as words, never as disabled controls. While
    Save writes, the fields hold still (disabled), so it never closes over
    a later edit.
- **The guest's page** (share.landonhale.com) is the same editor on the
  same tokens under one 44px line: the item's name, whose it is, what the
  guest can do, until when, the faces of who else is in the file and the
  guest's own. A face there is the bar's 20px `Face`; the others lap 6px over
  a 2px `background` ring, each ringed 1.5px in the hue of their caret
  (presence, never a fill), three at most and "+2" in the line's 12px muted
  after them, 8px before the guest's own. A person whose own sign-in gave a
  picture wears it in that circle; everyone else wears an initial. The owner's own hosted page draws
  the others at the line's end. One muted 13px line under the format row,
  32px with a hairline under it, says what is wrong with the connection in
  words ("Offline. Your edits are kept on this device until the connection
  is back."); it is a status, never a warning, takes no glyph and no colour,
  and wraps to two lines on a phone rather than cut. An update too large to
  send is the same line in the text's place with a ghost Reload. A sheet's
  page has the same muted line over the grid ("Offline. Your edits are kept
  on this device until the sheet is back."), the grid still editable under
  it; a refused edit is the `failed` state mark "Edit not saved" with its
  reason, and edits that could not be kept one plain line ("3 edits made
  offline could not be kept. The sheet changed under them."), each until
  the next edit the sheet takes. A link that
  opens nothing is the page's one empty state: past its own end "This link
  ended Dec 18" over "Ask Landon Hale for a new one if you still need it.",
  else "This link no longer opens anything"; out of reach, "This page cannot
  be reached right now" with Retry. A styled document is sheets of its paper from 640px ("Work editors: Document pages"). What a guest may not
  do is absent, never disabled. A link that allows downloads draws
  Download in the line before the faces: a ghost extra-small verb, its
  glyph alone under 640px, its menu the formats the link allows ("Word
  (.docx)", "PDF", "Markdown (.md)"; "Excel (.xlsx)", "CSV of this sheet",
  "PDF"); while the file is made its glyph is the spinner in place, and a
  refusal is the `failed` mark "Download failed" with its reason in the
  page's one line under the header, with a Close. A project's link draws the project
  screens there on the Projects view's own measures, read only: the line
  holds the List or Board switch before the guest's facts, no way back
  to a list of projects, and no Activity. A document or sheet of the
  project opens in place with a 24px back arrow first in the line and
  its own glyph and name after it; a document is drawn as text on the
  document page's measure, with no editor.
- **The guest's gate with a sign-in on.** Under the form's Continue, 24px
  down, "Continue with Google" and "Continue with Microsoft": outline
  presses the column's width, 8px apart, words alone with no mark, each
  drawn only when its way is on. The two groups are told apart by that
  space and the primary press, never by a rule or an "or". A pressed one
  spins and both hold until the browser has left; Continue holds with
  them, and they hold while Continue's code is asked for: one choice at a
  time on the screen. Where no code can be
  sent the presses stand alone under the heading. A sign-in that let
  nobody in is the gate's one red line over Continue ("That account
  doesn’t prove its address. Use a code instead."), and never offers a
  code where the link mails none ("… Open the link in another browser."); a callback this tab
  never started is the page's empty state, "Open the link again". Settings
  → Files → Guest sign-in is one open row ("Off", "Google", "Google and
  Microsoft") and a small dialog: Redirect address in the made link's
  address box with Copy, then Google and Microsoft, each a 13px medium
  name over a Client ID and a Client secret, groups 16px apart and a
  group's own fields 8px; a kept secret is an empty field that says Saved.
  Turning a way off (its Client ID emptied) asks first, as every press
  that deletes does.
- **Sharing a project.** Share… is a row of the project's ⋯ and opens the
  same Share sheet as a document's, with no Can row: a project's guest
  views, and a choice of one is not drawn. The project's settings sheet
  has one Sharing row whose Share opens the same sheet.

#### A subagent in a Work thread

Opening a Work subagent (its Spawned, Finished, Needs you or Messaged row,
its Agents row, its face in the kind's bar) shows it in the thread's chat
place, in the same split, with the thread's one pane narrowed to its files
(docs/LAYOUT.md "A subagent in the chat's place").

- **The head** is 32px on `background`, level with the kind's bar beside
  it: Back, a 24px ghost glyph whose tip says "Back to the thread" with
  Esc, then the subagent's title at 13px medium. No status mark: its
  transcript's working line says it. Under it are the subagent's
  transcript and its own composer; its rows' load, bones and Retry are a
  master's child's.
- **The tab row** lists only the files this subagent changed or opened, in
  the pane's order; one alone is the lone title. A thing it touched that
  has no tab yet is a tab under its name over its kind's bones. The tabs
  keep the close's room and draw no ×, take no middle click and do not
  reorder; More offers no Close and no Open. The items are the thread's.
- **Follow** is the resting state and draws nothing. A wheel, a press or a
  key in the file, or a press on another tab, leaves it: a ghost `xs`
  "Follow" then stands at the tab row's end, drawn as the Computer
  section's Go live, a Tab stop, there only while he has left. Writes
  still land and tint; nothing scrolls and no tab is taken. A file he
  picked stays while it is open, even once the subagent's record moves past
  it. A press, a wheel or a key anywhere in the item leaves (its bar's tools
  and their menus among it). Follow, or a press on the tab the subagent is
  on, rejoins, and the file it shows goes to the place last written, its
  body told as it mounts; Follow pressed by a key hands the focus to that
  tab. In a document the place comes into view on the transcript's glide
  (`--dur-drawer` on `--ease-out`, at once under reduced motion), stopped
  the frame he takes over. In a sheet it comes by a scroll alone, at once:
  his selection never moves, and nothing is left moving under him. While
  following, the
  shown file holds five seconds after its last write before a newer file
  takes the pane (`DWELL_MS`), and a write already in view never scrolls.
  The word is "Follow", never "Go live", which beside a form reads as
  publish.
- **The swap** is at once on a key and one `--dur-fast` opacity fade on a
  press, in both directions; tabs switch at once.
- **Back** is the head's button, Esc from the transcript, its empty
  composer or the tab row (inside the file Esc stays the kind's), ⌘↩
  outside the composer, and ⌘W anywhere in the view, which never closes
  the item or the thread from there. Back returns the thread's
  transcript at the scroll he left and the focus to the control that
  opened the view. Opening puts the caret in the subagent's composer only
  when a key opened it.
- **Under 680px of pane** (`NARROW_FOLD`) the view opens with the file
  showing and the conversation folded; the conversation toggle lays the
  transcript over it. While the conversation is folded or lies over the
  file, Back leads the tab row at 24px, and is drawn only there.
- **A thing with no tab yet** (a sheet written by path, a document the
  LifeOS add-on made) is a tab under its name; shown, the pane's 36px
  "Opening <name>" row stands over the kind's bones while its tab is made,
  with no Cancel, and a refusal (the tab cap's sentence among them) is the
  kind's own failed `Empty` with Retry, headed by the file's name where
  the watch knows it ("Couldn't open Budget.xlsx"), else the kind's word
  ("Couldn't open this sheet").
- **A file on another computer** is a dated copy. While its computer
  answers, the item's quiet line says "A copy", "as of 2:04 PM", with Retry;
  a kind's own quiet line (Read only) keeps its words and takes the copy's
  time after them. While that computer's link is down, the last copy stays
  on screen under one amber `StatusLine`, "<computer> is not answering", "A
  copy as of 2:04 PM" and Retry: the one place the view names the computer,
  amber since the copy still works. A Retry that could not read the file
  again says so in red, its reason after the copy's time, over the amber
  line while the computer stays away. Every view of one copy shows one
  date. Nothing reads a
  copy again but his Retry. A copy offers no Share and no History: they
  would act on the copy, not the file.
- **The right panel stays the thread's**; the subagent's view never takes
  it. The shown subagent's Agents row is selected (`muted` fill), and a Work
  subagent's row has no Open: its press opens it here. The thread's tab and fold are as he left them on Back: nothing in
  the subagent's view writes them, and an item another subagent opens
  meanwhile takes neither view.
- **Asks**: the subagent's view is the thread on screen, so the thread's
  own question or approval raises its toast, and the shown subagent's does
  not. Ask from the file puts its chip in the subagent's composer; History
  stays the item's.

#### Today

One page above the Work workspaces: what waits on his press, today's
meetings, what is due, the mail no one answered and the files others
changed, for every job (work/today/, docs/agents/work-today.md). It is the
first row under the rail's Work heading (a sun, "Today", no count: Today is
not a queue), before Projects (a briefcase: every job's projects on one page),
Review (a calendar ticked off) and Work Chats; Go → Today, ⇧⌘T, opens it and also closes it: the menu's row
reads "Close Today" while the page is open. Open, its rail row wears the
workspace cards' selected fill (`sidebar-group-selected`), since an item's
own selected fill is a card's fill at rest in light.

- **The frame** is the Outbox page's: a 40px header with the place's 14px
  glyph, its name in 13px medium and, at its end, the date in 12px muted
  tabular ("Mon, Nov 23"). No title in the body, no counts, no filters, no
  cards. The page opens and closes with no motion: it is opened by a key
  many times a day.
- **One column**, 720px at most, 24px in. Sections are a 12px medium muted
  heading (28px) over their rows, 24px apart, in a fixed order: Waiting on
  you, Meetings, Due, Waiting on others, Messages, Owed,
  Also (the last two only while they hold something). What is blocked
  on his press comes first; the page is grouped by need, never by job.
- **One row grid for the whole page**: a 16px lead, the title with an
  optional 12px second line, the job (its sector's dot and its name, 12px
  muted, a 112px column), then the trailing fact (12px tabular, at the end of
  an 80px column), 12px between columns. Every title on the page starts at
  one left edge, and a fold or an empty line starts there too. A one-line
  row is 32px, a two-line row 48px, rows 2px apart, 6px radius; hover is
  `foreground/5`, a press `foreground/12`, at once. In a column under 480px
  (the window at its least, beside the rail and the Chats column) the page's
  inset is 12px, the gaps 8px, the job has no column and the fact's is
  72px: the job's dot and name lead the second line as one sentence with its
  detail, in the line's own weight and ink ("● UnifyPlatforms, November
  hosting": the dot's ink on the title's edge, 8px before the name, a comma
  before the detail; a row with none has the dot and name alone there), so
  the title gets the room, no job is cut to four letters and the dot never
  stands apart from its name (`@container/today`). There the second line
  runs on under the fact, the row's whole width, and wraps to two lines at
  most, so the job's name never leaves the reason to act a word; the fact
  stands over the title's line, which ends before it, and a fact's own
  second line ("Leave 5:10 PM") keeps its place beside it.
- **The lead** is the row's own control or its kind: a round `Checkbox` on a
  task (its ring at rest in `muted-foreground`: on the page's own ground
  the field border is too faint to find), the Outbox's kind glyph on a held item, the file's kind on a file,
  nothing on a meeting or a waiting mail.
- **The job is on every row**, dot and name: the dot is never the only cue,
  and the column is one the eye can run down to find a job. The name is the
  workspace's, as the rail and the held sheet say it, never the sector's
  own word; a held row names the very workspace its item is in. A title,
  a second line or a job's name the columns cut is said whole in a tooltip,
  only while one is cut: the title, then the job's whole name and the
  detail as one comma sentence, as the narrow row's second line reads.
- **Verbs show on hover and on focus**, in place of the job and the fact
  (`reveal`, `yields`): at most two ghost `xs` buttons, the last one's
  label ending on the facts' edge. None is drawn at rest, and Send is never
  one of them: a held row opens the item whole in a sheet from the right
  (520px) whose body is the Outbox's own detail, with its Send and its
  rule. The sheet's 40px head says where he is in the run ("2 of 5", 12px
  muted tabular: the items decided since it opened, then this one, of those
  and the ones that still wait, so it counts forward by the run's own
  steps, whenever the host's list catches up) beside Close, whose glyph
  ends on the body's edge. After a press it shows the next held item in
  the order he saw, which fades in over `--dur-base` on `--ease-out`, takes
  the focus (the ring shows where it went) and is inert, to the pointer and
  the keys alike, until the fade is over, so a double click never sends an
  item he has not seen; it closes after the last, and never goes back to an
  item his press already took. Closed, it gives focus back to the list's own
  stop, or to the page once no row is left. A press that does not go
  through is said in the item's own red line, brought into sight, since a
  sheet lies over the toasts. The sheet's head says the item's time as its
  row does. A held row's fact is when it was held, as a time that names its
  day ("7:42 AM", "Sun 7:40 PM", the date alone after a week): never a bare
  date for yesterday's, which is what a late task's due date looks like.
- **A toast sits at the page's foot over the titles** (lib/toastAnchor.ts:
  the titles' column is the anchor), clear of the ticks before them and the
  verbs after, so a run of ticks or dismissals never waits on a toast. The
  list ends with a runway a toast and its gaps tall (96px), so the last row
  can be scrolled clear of the stack. In the narrow column, where a toast
  is as wide as a row, the page's own toasts get a strip under the list
  (80px for each of them, up to the four the toaster shows, so the stack
  covers no row even open under the pointer; only while one is up),
  outside the scrolling rows. While the held
  sheet is open the toasts are back in the window's corner, behind it, as
  under any sheet.
- **Long sections fold**: Waiting on you shows 5, Due 7, Waiting on others
  5, then one muted 12px line ("4 more") that unfolds
  in place and stays unfolded. Meetings that have ended fold into "2
  earlier" at the section's head.
- **One live line**: under a meeting's time, 12px medium `foreground`,
  "Leave 5:10 PM" while that is ahead, then "in 25 min" within the hour,
  then "Now". Nothing else on the page moves by itself.
- **A clash's note** leads the row's second line in amber, and the row's own
  place and people follow it after a comma in the line's muted ink
  ("Overlaps Staff sync, Studio B, with Priya Nair"): one comma sentence,
  as a row with no note is.
- **Two colours, each with one meaning**: an overdue task's fact and a
  failed send are `destructive`; a clash's note is `warning`, as the
  Agenda draws a clash, since it needs him and nothing has failed. Nothing
  else: held is not Needs you, and a page of asks must not read as a page
  of alarms.
- **States.** A section that has never answered draws its heading over
  three bones in its rows' shape (two lines where its rows have two, a
  round bone before a task's), so nothing under it moves when it answers;
  nothing else waits for it. A section whose rows came while a read some
  job needs is still out keeps them usable and draws one bone under them
  (three, and never its empty line, where none came); rows it only reads
  again on a reopen stand with no cue. An empty
  section is its heading and one 13px muted line ("Nothing waits on your
  press", "No meetings today", "Nothing due today", "No one owes you a
  reply", "No one changed your files"). With nothing left the page is one
  `EmptyState` and no headings: "All clear" over "Nothing needs you
  today.", or, once the day's meetings are over, over what tomorrow starts
  with ("Tomorrow starts at 9:00 AM with Staff sync."). A meeting that
  ended is not left, whether "N earlier" is folded or open, and the page is
  not clear while any source is still out, even one that draws nothing
  while it waits. A read that did not come back is one line in the
  section it feeds, on the rows' grid: the failed mark in the lead, the
  words on the titles' edge ("The box did not answer", with the cause
  beside it only when it is not the wait running out; "LifeOS could not
  read tasks" for a read LifeOS refused, "LifeOS could not read Ref's
  tasks" for a job no signed-in host can read), Retry's label ending on the
  facts' edge; that section never says "nothing" beside it. A job no
  signed-in host can read says so with no Retry ("No signed-in host can
  read Ref's tasks"); a read that failed in a source with no section, and a
  source that broke ("Today could not show this" in its own section, "Today
  could not show clashes" under Also, naming what is missing), are said
  under Also, once each, and the page is never clear over either. An
  offline host is one 12px muted line at the page's foot ("Mac is
  offline."), on the titles' edge, and nothing more: no section draws a failed line for a read
  its link refused, and a section that reads LifeOS says nothing while no
  linked host holds a job. While no
  host can reach LifeOS its sections give way to one line on the same grid,
  in the session's true state, the computer it reads through named: "LifeOS
  did not answer the box", or "The box did not answer" for a host whose
  status or session ask went unanswered, in red with Retry; the plain muted
  "Not signed in to LifeOS on the box" (or "LifeOS refused the box's
  sign-in") with Sign in, and "The LifeOS sign-in on the box waits for your
  approval" with Show the code, where this window may sign the host in;
  "Work is off on the box" muted with Open Settings where this window may
  turn it on; else with who can under it; "This computer cannot read LifeOS
  through the box", muted with no press. A job read through another host's
  session that is down is one line for the page a host and state, in the
  place of the first section it fed: that session's state the same way, its
  press by the same rule, then what every section left out on a muted line
  of its own ("Refereeing's meetings, tasks and mail left out"), its Retry
  asking that host alone; the other jobs' rows stay. A section that held
  nothing but what that session, or an offline host the foot names, took
  from it is left out whole, never a bare heading, and the page is still not
  clear. A muted line with no press
  wraps across the columns the press would take, never cut. A cut detail is a Tab stop with its
  whole words in a tip.
- **Keys.** Every row and every fold line is one list and one tab stop: ↑ ↓
  Home End move, Enter opens the row or the fold, Space ticks a task; the
  row the arrows are on shows its verbs. A fold he opens hands its focus to
  the first row it showed. Focus lands on the first row when the page
  opens, and where he left it when he comes back, unless he had scrolled
  that row out of sight: then on the first stop in sight.
- **A row that leaves a list by his own act** (a tick, Tomorrow, Dismiss, a
  Send from the sheet) fades where it stands over `--dur-fast`, inert; then
  its place closes over `--dur-base` on `--ease-out` (`glideHeight`), so
  the rows under it glide up by its height; then it is gone, whether or not
  its source has dropped it yet. Under reduced motion it fades and the list
  steps. A task's tick holds 350ms first, its title struck through, as in
  Tasks; a tick he made still completes if he leaves the page inside the
  hold. The stop that takes the focus of a row that left is brought into
  sight, and once no stop is left the page's own region takes it. A row that comes back while its place closes (Undo, an act that
  failed) stands whole at once. A row that leaves because the world changed
  just goes. A row that
  arrives while he is looking lands (`.step-land`); the rows a list opened
  with, and those his own unfold shows, do not move. This is the rule for a
  row leaving any list by his act.

#### The tracker

Projects, one page above the Work workspaces between Today and Review (a
briefcase, "Projects", no count): every job's open projects, a row a
project (work/tracker/, docs/agents/work-tracker.md). Its frame is
Today's: the 40px header with the glyph and the name, and at its end one
quiet 28px outline `Toggle` (its hairline says press at rest), Waiting on you, which keeps only the rows with a held
act, a question, a failure, a late task or one due today. Nothing sits
beside the page's name; no counts, no other filters, no cards.

- **One column of 64rem**, the job's Projects list's own measure, with one
  12px muted head row naming the columns once (the project column has no
  label). Then a group a job, 12px apart: the job's name in 13px muted on
  the rows' left edge, its sector's dot hanging in the gutter before it,
  so every project name starts at one edge. The job's name is the
  workspace's.
- **A row is the Projects list's row** (work-kit's `ProjectFactsRow`): 32px,
  Next (late in `destructive` with how late, due today in `foreground`),
  Waiting on (the name, its age muted), Threads, Done ("2 of 7"), Target.
  Threads is the most pressing thread's mark and its outcome in words: a
  question's amber mark, a failure's red, the Outbox's glyph muted for a
  held act ("1 mail to send", never amber), the spinner for live work; a
  file made or an act done says its words with no mark. No lead mark on
  the row: the Threads cell says it once. Rows stand by target date, none
  last, so a row never moves because its work did; paused and backlog fold
  under one quiet line a job. Under 896px a row is two lines, as the list's.
- **Presses.** The row opens the project's page in its job; the Threads
  cell's words open the thread. A job's head shows a 24px + at its end on
  hover or focus (`reveal`), New project in that job: the job's Projects
  view opens with its New project dialog.
- **States.** Loading is the rows' bones under the head row. An empty job
  is its name and a quiet New project, nothing else. A job LifeOS could not
  be read for is `DownLine` in the group's place (the shared words and their
  press); where the window's own session reads, the host's words with a
  ghost Retry. A host that did not answer, or whose link is not open ("The
  box is connecting."), is one 12px muted line over the
  groups. Under the filter a job with nothing waiting goes; with nothing
  left, and every host answered, the page says "Nothing waits on you". A
  clipped Threads cell has the thread's title and its words in its tip. The
  page keeps its last answer, so a second visit draws it at once. The page opens and closes
  with no motion.
#### The column

A Work job's column (chrome/WorkspaceSessions.tsx, work/shell/WorkColumn.tsx, work/shell/WorkColumnRows.tsx;
docs/agents/work.md "The column") holds three groups, 16px apart, on the rail's 12px row inset. Nothing in it asks a
host anything per row: the rows read the session summaries (`workOutcome`) and LifeOS's `projects:list`.

- **Views**: Mail, Tasks, Agenda, Messages, each a 28px `RailRow` with its one muted fact, then **More**, a row of
  the same shape (the ⋯ glyph, muted) that shows or hides the rest under it (People, Money, Files, Forms, Templates,
  Plays, Routines): a fold, not a menu, so no fill while open. The More view he last opened stays as a row of its
  own after Messages until he leaves the job. Projects has no view row: its heading is the row.
- **Projects**: a 28px heading, 12px medium muted, that opens the job's Projects view (and reads as open, the
  `muted` fill, while it shows). Then a row a project, 28px: the 16px lead slot says what is live in its threads,
  most pressing first (the amber mark for a question, the red mark for a failure, the Outbox glyph in muted for a
  held act, never amber; the spinner for work), else nothing; the name; the target date at the end in 12px muted
  tabular ("Dec 12", the year only in another year), red once its day has passed. Rows sort by target, none last,
  so a row never moves for what its threads do. Paused and backlog fold into one quiet row on the names' column,
  "1 paused, 1 in backlog" as the tracker counts them, that shows them under it; one with something live keeps its
  row in the list. A row opens the project's page in the Projects view and reads as selected while that page (or a
  task or document of it) shows, however he came to it; a paused or backlog project's page opens the fold. The
  heading reads as open only on the list, and from inside a project it goes back to the list. Held outranks working in the lead (a thread still working that holds a
  mail shows the Outbox glyph): what waits on him comes first.
- **Threads**: a 12px heading, then every root thread of the job, loose and in its projects, newest first, a page
  at a time. A row is two lines, 6px top and bottom: the lead slot (the same marks, and the thread's own at-rest
  marks: watching, paused, …; with none of them, the thread's provider at 12px, as a code row's type glyph, so one
  slot never draws two marks), the title in 13px (medium foreground while unread), a type other than chat as its
  12px tinted glyph 8px before the time (a chat, the common case, says nothing) and its time at the end in 12px
  muted tabular ("10:02 AM" today, "Tue" this week, "Nov 3" before), none while it works, since the spinner says
  now; under them in 12px muted the project, then what it left him, one comma sentence ("Spring LAN, 1 mail to
  send"), or nothing when it has neither. A row with neither is its first line alone. Done and idle draw no mark.
  A title or second line the column cuts is said whole in a tip on hover and focus, only while one is cut.
  Right-click or ⋯ (over the time on hover) is the thread's menu; a double-click renames it. **Work Chats** draws
  the code rows (its state at the row's end) with the same two marks: the provider in the lead, a type other than
  chat after the title. With nothing listed it is the home's one `Empty`, "No chats" with New chat (a Work chat),
  above the archived row. While a page covers the threads (Today, Review, the Outbox, Settings: `threadsCovered`)
  no thread row is lit, here or in any column: the page is the one place lit, and the open thread's row lights
  again once it leaves.
- **Archived**: a quiet row on the names' column at the end of Threads, "3 archived", opening the archived list
  (`ThreadListPopover`, Restore on hover) of the job's threads, loose and in projects; a pick restores and opens
  the thread. Work Chats ends its list with the same row. Nothing while none are archived.

#### A thread's head

A Work thread opens on what it left him (surfaces/transcript/WorkHead.tsx; the record is the host's,
docs/agents/work.md "What a thread left him"). It is the transcript's own top, in the first message's row on the
768px column, and scrolls with the thread: no band under the title bar, no card.

- **Rows, one grid**: a 14px lead in the transcript's glyph column, the title in 13px foreground over an optional
  12px muted second line, and a trailing fact in 12px muted tabular ("Held 10:02 AM", "Made 10:04 AM"). A row is
  32px, 48px with its second line; one with somewhere to go is a button whose fill reaches 8px past the column so
  its glyph stays on the transcript's: hover `foreground/5`, press `foreground/12`, at once.
- **The order**: what waits (a question, a failure, a thread's request, each held act, a failed send first), then
  the open task it works on, then what it made or changed, newest first. Under the last row a hairline and 20px,
  then the first message.
- **Tones**: held is muted, the Outbox's kind glyph and nothing amber; an out-of-date held act says "Out of date",
  muted. A question is the one amber row ("Asks you", the waiting mark); its card stays where the transcript asks it,
  and the row takes him there, from the keyboard with focus in the card so he can answer. A failure is red, its words
  in the red tone and its cause muted under them, and its row takes him to the transcript's failure card, where its
  fix is, the same way; a failed
  send takes the red mark, its error is its red second line and its fact is "Failed 10:04 AM", never "Held".
- **The task**: its title, then who it waits on and for how long ("Waiting on Sam Ortiz 6 days", as the plan row
  says it), else when it is due, late in red once its due time passes (as Tasks and Today); the row opens its sheet in Tasks. "From the task …" (12px muted, the title in foreground) sits
  over the first message, right-aligned as the message, only when the head has no row for that task (it is done):
  nothing is said twice.
- **Made and changed**: the file's own name with its kind glyph, the verb and time as the fact; the row opens it in a
  Files tab of the job (`openInFiles`), a Google upload on the web, a link into a project on its page.
- **A held row** opens the Outbox's own detail in a 520px sheet from the right (`HeldDetail`, as Today's sheet), with
  its Send, Edit and Discard; the head adds no Send of its own. The slot above the composer opens the same sheet
  (`HeldItemSheet`, surfaces/transcript/HeldNeed.tsx), so a thread scrolled to its end still says what waits. In the transcript a held call is one quiet line,
  "Held" then the act, all muted, in the call's place.
- **Nothing left**: no head at all, no empty line. It is drawn once its record lands, with no bones: it sits above
  the thread's start, which a returning reader is rarely scrolled to. A refresh that fails keeps what it showed,
  with one 12px muted line under the rows: "Couldn't refresh. As of 10:02 AM"; so does one whose LifeOS read
  failed, which keeps the task as last known.
- **The title bar** of a Work thread is its crumb: the job's dot (12px), the project (a muted button opening its
  page) or, loose in a job, the job's name, a 12px chevron, then the thread's type glyph (14px, tinted, as a code
  chip leads with it) 6px before the title in 13px medium; no strip of thread chips. The head is where a chat says
  its type, since its row does not. A Work Chat shows its type glyph and title alone, the glyph on the 18px a code
  heading starts at; an unsent draft has no glyph. While a Work view (Mail) or place (Today) covers the thread,
  the bar is the job's dot and its project or name alone: no chevron, no type and no title of a thread not on
  screen. A code thread's bar and transcript are unchanged (pixel-diffed).
- **The right panel** lists Results but opens on them only when he picks them.

#### A Work draft

A Work draft and a Work thread share the code composer's box (one row: `+`, the field, Send) and replace only the
row under it (work/composer/WorkComposerRow.tsx, its own lazy chunk; the branch is the row's, lib/workRow.ts). It
holds the code row's place and size: 24px, 4px under the box, its first glyph on `+`'s axis, its last control on the
box's right edge, ghost controls in 12px muted text (`ROW_CONTROL`).

- **The draft** leads with its source chip in the box (a task, a mail) and its field asks "What should it do?"; the
  centred "How can I help you today?" is code's. Under the box at the left, the filing control: the job's dot (8px in
  a 14px slot), the job's name, a 12px chevron and the project, then a 12px chevron down ("Purdue Esports › Spring LAN
  ▾"; loose, the job alone). Its menu: the job's name as the label, the job's projects in the column's order (LifeOS's
  live projects, a project with no mirror yet among them; the one it files in checked), No project, a separator,
  Another job (a submenu of the other jobs, each with its dot). A pick moves the unsent draft whole: its words, files
  and chips stay. Picking a project with no mirror opens it first (`work.project.open`): the trigger shows its name
  with a 12px spinner just after it until it lands; the field keeps taking words but Send waits until the move
  lands or fails. A failure says so in a toast in plain words, and the control names the old place again. A Work Chat's draft reads "Work Chats" and its menu lists the
  jobs. There is no type choice (Chat | Master | Prototype and its other types), name field, host picker or context meter.
  **In One Docket every thread's box says one set of words**: "How can I help you today?" on a draft and "Reply…"
  after, the access names of every other thread, one hint a type.
  **There a job's own draft and one outside every job have the type choice and the name field**: the code draft row
  (28px) under Work's row, holding Chat | Master | Prototype, the other types, a research draft's options glyph and
  the name field. It has no branch or host picker: a job has no branch, and a Work draft has one home. **Every
  draft's row leads with the place control** (oneDocket/features/project/PlaceControl.tsx), a repo's and a chat's
  too, in the filing control's and the folder picker's place: the job's or repo's mark (14px slot), its name, a 12px
  chevron and the project ("Docket › iOS App ⌄"; loose, the job alone; in a row under 40rem the project alone, and under 44rem the computer's and the branch's
  glyphs without their names). Its
  popover is 288px, at most 416px or the room there is, and scrolls. A job or repo is a menu row led by its mark, medium where
  projects follow, which stand under it on the same text edge; a repo with one project is one row, the project's name muted at its end where it
  says more. The one it files in is checked. Past eight rows a field that filters heads the list (typing brings it
  under that), and a hit says whose it is, muted at its end. Last, after a hairline, Another job: the top row's
  tabs, whose places then show the same way. LifeOS's projects draw one bone under the job's rows
  until they land, and one muted line where LifeOS did not answer. Work's row then ends in Access itself, the code row's quiet trigger in Work's
  words ("Works on its own ⌄", the mode's glyph alone under 26rem, so the row keeps to one line), its list as the popover's was with the hold said
  once under the modes; there is no settings glyph and no popover, for a draft or a thread. The other types' list
  says a plan and a project plan in a job's words. So a job's composer differs from a repo's by the walls alone: the
  missing branch and computer, and Work's four providers. Every Work draft in the classic app is as
  above (lib/workspacePolicy.ts `everyType`).
- **The thread** asks "Reply, or steer the work". At its row's right end, without a press: the context meter (the code
  row's `ContextMeter`: the 14px ring, then the tokens of the window, "312K of 1M", where code says the percent; amber
  from 90% of the way to the thread's compaction point, src/shared/compaction.ts; the spinner while it compacts; its
  tooltip "312K of 1M tokens, compacted 12m ago"; a press opens the breakdown with Compact), then the model (the code
  row's own quiet `ModelPicker`, held to Work's providers, the name and effort; ⌘. opens it), then the settings glyph.
  This is the one place a Work row keeps code's parts: he runs long Work threads on 1M windows and needs to see what
  runs them and how near a compaction is. Under 25rem the meter's words go and the ring stays; the right group never
  shrinks, and the filing control at the left gives way first. While its job approves everything automatically,
  "Approving automatically" (a ghost control) sits at the left and opens that setting.
- **One settings glyph** at the right (`SlidersHorizontal`, 24px, "Thread settings"): a 288px popover over it, aligned
  to its end. A draft's first row is Chat | Research, a full-width segmented toggle; then 32px rows, the label 13px
  muted at the left, the control at the right: a research draft's Options ("Default", or "Custom" once set; its press
  closes the popover and opens the options dialog a code research draft opens from its glyph), then Access. The model is the row's, before the glyph (the model menu, its
  tabs, favourites and search held to the providers Work allows, src/shared/work/providers.ts), so it shows once; a
  thread with nothing to set (FX, which has no access modes) has no glyph. Access names each mode by what the thread does on
  its own: "Asks first", "Edits on its own", "Works on its own", each with one line of what it changes and asks; the
  list ends on one muted line, "Sending, posting and sharing always wait for your press." (while the job approves
  everything automatically: "This job approves everything automatically: sending, posting and sharing go without
  your press.")
- **The title bar** of an unsent Work draft is its crumb alone: the job's dot and its project (or the job), no chevron
  after it, no title and no strip of chips, until the first send makes it a thread's crumb.
- **The `+` menu** reads "Mention a task, mail, file or thread". A Work thread's first message has no "Project rules N
  words" row: the rules live in the project's settings.
- Code composers are unchanged: three code pages (the docked footer, the composer's fixtures, the empty thread) at
  864 and 400 in both themes differ by zero pixels.

#### Work editors

What the document, the sheet and the deck share on screen. Who hears a key,
Print… and Export… are docs/agents/work-editors.md.

**Two keys every editor shares** (decision 11). ⌘S saves now what holds the
focus: a Work file sends the edits it still holds, and its line says Saved
only on that send's receipt; a Word file of Teams whose save is his press
says so in a toast ("Plan.docx changes when you press Save to Teams."); a
code editor saves on ⌘S only when the focus is in it. The menu's row is
File → Save. ⌘P is Print inside an editor, and Go to everywhere else in
the Files place.

**The format row** (work-kit `src/format`, `FormatRow` and its parts; drawn
by each kind as the first, unscrolled row of its own body, under the kind's
bar). One row, the same in the three editors, and the one place a style is
set by hand.

- **The row** is 36px on `background` with a hairline under it and a 12px
  inset. Controls are 28px quiet buttons at the 6px radius, 2px apart, a
  14px glyph each, `muted-foreground` at rest and `foreground` under the
  pointer; a press steps the fill and scales nothing, as every ghost
  control. A toggle that is on (Bold) is the `muted` fill with foreground
  ink.
- **Groups**, in an order that never changes: his own edits (Undo, Redo);
  the style (a paragraph's, a cell's, a slide's layout); the font (family,
  size in points); the character (Bold, Italic, Underline, text colour,
  and highlight or fill); the paragraph or the cell (align, then lists and
  indent, or borders and number format); Insert; Data (the sheet's); then,
  at the row's end after at least 8px, the view switch and the way out
  (Preview, or Present). A 1 by 16px `border` rule with 4px either side
  parts two groups and parts the view switch from the way out.
- **Controls.** The style select is a quiet 132px face (148px for a deck's
  layouts), 13px foreground, a 12px muted chevron; the font select the
  same at 120px, set in the font it names. The size is a 44 by 28px field,
  13px tabular, centred, on the `input` border. A menu button is its glyph
  (or three characters, "123") and the chevron; Insert and Data are their
  word and the chevron. A colour control is its glyph over a 14 by 3px bar
  in the colour it last laid down, on the `image-outline` edge: the ink
  for a text colour's Automatic, no bar for No fill. The view switch is
  the segmented control at 28px with 12px labels; the way out is a quiet
  button, its glyph and its word.
- **The fold.** The row measures itself; nothing is a breakpoint. What
  does not fit waits in one ⋯ (28px, "More formatting") at the cell
  group's end, folding in one order for all three editors: the paragraph
  or cell group, then Data, then Insert, then the character group, the
  font group, then Redo and Undo, each group from its end. Style, Bold,
  Italic and ⋯ never fold. When everything has folded the view switch
  becomes glyphs, then the way out a glyph. A full row needs about
  1,200px of canvas; in an 864px window it shows through the text colour;
  beside a thread it is Style, Bold, Italic, ⋯, the view and the way out.
  That is by design: the Files tab is where he formats.
- **⋯** is a 224px menu of what folded, in row order, a rule between
  groups: each row its 14px glyph and its name, then its key or its value
  in 12px muted ("⌘U", "Aptos", "11"), then a 12px chevron when it opens
  more. A folded toggle shows its check in the glyph's place.
- **Layers.** Every menu and popover from the row opens 4px under its
  trigger, stays 8px inside the canvas, and when its control has folded
  opens under ⋯. Menus are the app's one size (28px rows, 12px in, 8px to
  the label); a choice of several carries its check in the glyph's place,
  so an example can sit at the row's end ("Currency", then "$1,206.96" in
  12px muted). A popover opened by a press takes focus itself, so no tip
  opens under the pointer; opened by a key, its first control does.
- **The colour picker** is one 240px popover everywhere (6px over, 12px
  sides and foot): the automatic row first (Automatic, No fill or No
  colour: a 14px swatch with a stroke through it, a check when it is the
  selection's); "Theme" in 11px, then the file's ten theme colours as 18px
  swatches at 4px radius 4px apart, and 6px under them their five tints as
  18 by 14px swatches at 3px radius 2px apart (lighter 80, 60 and 40%,
  darker 25 and 50%; a white steps darker 5 to 50%, a black lighter 50 to
  5%); "Standard" and Office's ten; then Custom, a 108 by 28px hex field
  in 12px mono with a 14px swatch inside it, taken on Return. A swatch
  wears the `image-outline` edge; the selection's own takes a 2px gap and
  a 1.5px `foreground` ring, the one under the pointer the same in
  `muted-foreground`. A swatch is the file's literal colour and is never
  themed. A theme swatch is kept as a theme colour with its tint, so the
  file's theme can change it later. A press applies and closes.
- **The font list** is a 248px popover (6px in): a 28px search field over
  a list capped at 284px, "In this document" first, then "Fonts", 28px a
  row, each family in its own face. A font TempCode cannot draw keeps its
  name with one 12px muted line under it, "Drawn as Carlito".
- **The style menu** is 200px: each style in its own look as a 22px
  sample (4px radius, 8px in, 96px at least), the current one checked,
  and one verb under a rule ("New cell style…"). No sample takes a green,
  red or blue fill: on a canvas those mean a change or a selection.
- **Alignment** is one menu button showing the current glyph. Its sheet
  holds the choice across as glyphs on the segmented track (with Justify
  in a document) and, for a cell or a text box, the choice down beside it,
  then Wrap text and Merge cells as 28px rows that say when they are on.
  It stays open, since alignment is often set both ways.
- **Keys.** A control's tip is its name and its key ("Italic ⌘I"). A key
  the app also holds (⌘B, ⌘K, ⌘P, ⌘F) is shown only where the editor has
  it. The row is one tab stop: ← → Home End move inside it, a field keeps
  the arrows until the caret stands at its edge, and a press with nothing
  to act on stays a stop.
- **What is absent.** A file he cannot edit draws no row, never a greyed
  one. A control whose change could not be saved where the file lives is
  not drawn there. A change made another way that the file cannot keep (a
  range dragged to move it in an Excel file) is taken back as he makes it,
  and one toast says why in a few words; no line stands over the canvas
  about it, and nothing stays on screen that the file does not have. The
  same holds for a move the file's host refuses once it has read the file
  ("Move this in Excel: it crosses a table"): the grid takes no edit for
  the seconds the move is with the host, then keeps it or takes it back.
- **In the sheet** the row sits over the formula bar. Its groups: Undo and
  Redo; the cell style (Normal, the headings, Total, Input, Note, then
  Good, Bad and Neutral in the app's own inks, then Currency, Percent and
  Comma, and under the rule "Clear formatting" with its key); the font and
  the size; Bold, Italic, Underline, the text colour and the fill; then
  Align (with Wrap text and Merge cells), Borders (a menu of six: All,
  Outside, Bottom, Top, Top and double bottom, None) and the number format
  ("123": Automatic, Number, Currency, Accounting, Percent, Date, Time and
  Plain text, each with its example, then More decimals, Fewer decimals
  and "Custom format…", which opens a small dialog for a format code).
  Strikethrough is a key alone. The font and the size show the cell's own;
  a cell with no family reads "Default" (the sheet's own face, not a font
  the list offers) at the size the grid draws; a selection of mixed cells
  shows the active cell's. A named style sets what Excel's sets (a
  heading the font and the border, Currency the number format alone), and
  the select names the style a cell wears while that part of its look is
  the style's. A border preset too large for one press has its row off; a
  merge that would empty cells asks first, in the app's own confirm. The
  row ends in Export (the row's way out, the Export glyph and word, the
  name the ⋯ and File → Export… give it), opening Preview on the format he
  last used. A document's row still ends in work-kit's Preview until
  work-kit names it Export too.
- **Find in the sheet** is the document's find bar over the grid's top end, 8px down and
  16px in from its right edge: the same 360px bar, words and keys, with Whole cell in Whole word's place. A match
  is washed at `find-hit`'s weight on the cells; the one he steps to is selected. Replace is there only where he
  may edit. The formula bar's first field is the **Name Box**: he types a place (B2:D9, Roster!A1, a name) and
  Return goes there; one that is not there stays, ringed in `destructive`. While he types a formula in the bar, a
  press or a drag on the grid puts the range's reference in at the caret.
- **Freeze and Hide** are rows of the grid's right-press menu where the sheet's store
  keeps them: Freeze › (Freeze panes, Freeze top row, Freeze first column, and under a rule Unfreeze panes; on a whole
  row's header Freeze up to row N, on a column's Freeze up to column X, the other axis kept), and on
  whole rows or columns Hide row or Hide column, with Unhide where one is hidden. A **sheet tab** is dragged into
  its place: a 2px `accent` line in the gap, no tab moving under the pointer; ⌥← and ⌥→ move the focused tab.
- **Freeze** is one menu in the row's data group after Data (200px), where the store keeps a frozen pane: No rows,
  1 row, 2 rows, Up to row N, a rule, then No columns, 1 column, 2 columns, Up to column X; the count frozen now has
  the check (a count past 2 is its own row, "5 rows"). The frozen edge is the `border-strong` line; a guest's page
  draws the sheet's freeze and no Freeze, cut on a phone so half the width still scrolls.
- **The sheet's Data** is one menu in the row's data group (232px): Sort
  (A to Z, Z to A on the selection's column, then "Custom sort…"), Filter
  with a check while the sheet has one (⇧⌘L), and under a rule Validation,
  Conditional formatting and Named ranges, which open the side sheet. A
  row is there only where the sheet's store keeps what it makes; a guest's
  page has no Data menu. Custom sort is a dialog: the range, "My data has a
  header", up to three keys.
- **Tables.** Insert holds Table (its glyph a plus, the row's the table
  glyph), which makes a table of the selection's block in Medium 2. While
  the cell in hand is in a table the data group ends with Table (232px):
  Style › with the style's name in 12px muted, opening a 264px grid of
  Excel's styles under "Light", "Medium" and "Dark", seven to a row, 6px
  apart; Total › on a total row's cell; then Header row, Total row, Banded
  rows, Banded columns, First column and Last column as checks; under a
  rule Rename…, Resize to selection and Convert to range. A swatch is the
  style as a 28 by 20 table of five rows and four columns, in the file's
  own theme and never themed, every line on whole pixels, on the
  `image-outline` edge at a 3px radius; the table's own takes the 2px gap
  and the 1.5px `foreground` ring, the one under the pointer or the keys
  the same in `muted-foreground`. A row that cannot be had is off, its name
  and glyph at half, with why on a 12px muted line under the name ("Remove
  the filter first"). Rename is a 360px dialog: one field, what is wrong
  with the name in 12px `destructive` under it as he types, Rename off
  until the name can be taken. A table is drawn in its Excel style and the
  file's theme; a table's header carries no filter button. Insert is one
  menu (208px): Chart, Table, Picture, each where the sheet's store keeps
  it.
- **Page breaks (the view).** The grid itself, still editable, with the
  row's Page › Page breaks checked. A page's edge is a 2px `border-strong`
  line: dashed where the page size makes it, solid where he set it (a
  manual break, a print area's edge). Each page's number reads "Page 1" in
  12/16 `muted-foreground`, tabular, on a 16px `background` pill (4px
  radius, 0 4px), 6px in from the page's bottom-right corner; a page whose
  corner is out of the window keeps its number at the window's edge, 12px
  clear of the grid's scrollbars, and a page with less than 64 by 22px in
  view shows none. Cells outside a print area sit on `muted`, their ink
  untouched. A break between two pages takes the pointer within 6px of its
  line (`row-resize` or `col-resize`) and darkens to `muted-foreground`
  under it. Held, it is a 2px solid `accent` line at the row or column edge
  it would take, its old place stays at 40%, and a 24px readout (the
  popover fill, its ring and shadow, 6px radius, 12px tabular) sits 6px off
  the line beside the pointer: "Above row 25", "Left of column G", "Scale
  85%" when the page must shrink to hold more, "Remove break" where setting
  it down removes it. Nothing animates but the line's colour (150ms). With
  the keyboard on a break it is the same accent line: the arrows move it a
  line at a time, Delete removes one he set. Under Fit to no line moves and
  the first page number in view is preceded by the scale ("Scale 73%", the
  same pill, 4px before it). A read-only sheet shows its pages with nothing
  to take. **Page set-up** is a dialog from the row's Page menu; its
  measures are in work-kit's README.
- **Notes.** A cell with a note or a thread carries a 6px corner triangle, `muted-foreground` for a note, `accent` for a thread. Its pop-over is the popover's surface, 280px, 12px in, 6px off the cell's right edge: author 13px medium, time 12px muted on its baseline, words 13/20, replies 12px in, "Resolved" and "Reply in Excel" 12px muted. A note's text is a field in place where the store keeps the edit. The host says what a note takes by store (`view.notes`): an Excel file rewords a note it has, a sheet of ours makes and removes them too, and a guest's page, a sheet he cannot edit and a workbook Excel or Google holds read them only.
- **Rules, the side sheet.** 320px, docked at the grid's right on
  `background` with a 1px `border` left edge and no scrim: the grid stays
  live, and the open rule's range shows on it in `sel-bg`. Under 560px of
  canvas it stacks under the grid, 344px tall, its hairline on top. The
  header is 40px: a 13px medium title ("Rules", or the rule's kind with a
  24px Back chevron first) and a 24px close. One list a kind
  (Conditional formatting, Validation, Named ranges): a 28px heading in
  12px medium `muted-foreground` with New at its end; a rule one 32px row
  at 6px radius: a 32 by 20 swatch reading "Aa" in the rule's own format
  (a validation or a name takes a 14px muted glyph), the condition in
  plain words at 13px, truncating ("Total above Budgeted", "Status from a
  list"), then its range in 12px muted tabular figures. Hover is
  `foreground` 5%; the open rule `muted`. A rule opens in the same sheet,
  16px by 12px in, 16px between fields under 12px medium muted labels:
  Apply to with a 24px pick-in-grid button inside the field, the
  condition, the style (a preset select, then Bold, Italic, the text
  colour and the fill from the format row's parts). The foot is Delete
  rule (ghost, the destructive ink on hover) and Done. Edits apply as he
  makes them and each is one step of Undo; there is no Cancel. No list
  says anything while it is empty but one quiet line. It is shut while
  the sheet takes no edit (read only, or reading its file again) and stays
  shut after.
- **In the grid, a filter and a list.** A filtered range's header cells
  carry an 18px button 4px from the cell's right edge (4px radius, a 12px
  chevron, `muted-foreground`; on a column with a criterion the filled
  filter glyph in the accent's ink), and the header's text keeps clear of it. Its menu is ours:
  Sort A to Z and Z to A (not in Filter for me), a search field, the column's values with
  checkboxes and their counts in 12px muted, "(Blanks)" last, one
  condition from a select grouped Text, Number and Date (a date field for a
  date, no field for Is empty or Today), Clear and Apply. Under 560px the
  menu is a sheet from the bottom. While a filter hides rows the tabs bar
  ends with "141 of 599 rows", 12px muted, tabular. **Filter for me** is a
  32px line over the grid on `muted`: the filter glyph, "Only you see this
  filter", Close (ghost, xs); Data lists it under Filter, checked while on,
  and the grid's right-press offers it (Stop filtering for me while on). A cell with a list validation shows the same
  button while it is the cell in hand; its list is a menu under the cell,
  128px or more, with a check on the current value. A value a rule refuses
  is said in a small notice by the cell, in the rule's own words when it
  has some. Univer's own panels for these never open.
- **A sheet's charts and pictures** (work-kit `src/sheet/objects`; on an
  opened Excel file, a `.tcsheet` and a LifeOS sheet, and to see on a
  guest's page). A chart's colours are the file's theme, as cell fills
  are (TempCode's theme for a sheet made here: `chart-1` to `chart-4` as
  accents 1 to 4), and are never themed: they hold in light and dark. The
  frame: 12px in, a 1px `border`, 8px corners, `background`; the title 12px
  medium; the legend 8px squares at 2px corners with 12px
  `muted-foreground` names (the series in hand `foreground` while the chart
  is selected); axes 12px tabular `muted-foreground`, gridlines `border`,
  the baseline `border-strong`; bars with 2px outer corners, stacked bars
  square. In hand: a 2px `accent` outline 1px inside the box and four 8px
  corner handles (2px corners, `background`, a 1.5px `accent` edge), held to
  their size at any zoom. A picture: 4px corners, a 1px `image-outline`
  ring. With a chart in hand the row holds the chart type (a 132px select,
  a 216px menu, a rule over each family), font, size, B, I, U, text colour,
  series fill, then Data range, Title, Legend and Axis titles as word
  buttons (Title a pressed word); Data range is 288px, 12px in, 28px range
  fields, 32px series rows, a 10px swatch. A kind not drawn keeps the frame
  and title, with the kind in 13px `foreground` and "Opens in Excel" in
  12px `muted-foreground`, centred. Nothing of a chart animates.
- **A format or a rule an agent proposes** changes no cell's value, so it
  sits in no cell: it steps with the cell changes in the bar's stepper,
  its range marked as a waiting change is, and while the stepper is on it
  the formula bar says it in words, in muted ink with no tint ("Bold,
  yellow fill on B2:B9"): it takes nothing away. One whose rows or columns moved since says so there and can
  only be rejected.

**A sheet opened as a copy** (an `.xls`, `.ods` or `.tsv`, which opens as
an Excel copy: `work/sheets/ImportLine.tsx`). The deck's quiet line again,
between the format row and the grid: 12px muted words, a 12px inset, 4px
above and below, a hairline under it, then one press 8px after the words,
a link button in the same 12px with its busy label, off while it runs and
as tall as the line to a pointer. The words say where his edits go and
what the first format drops: "Edits save to an Excel copy. Saving back as
.xls drops tables and newer functions.", then "Save back"; for a file
others can open, "Edits stay in this tab's Excel copy until you save
back." Where the copy cannot go back the words say why ("This file changed
since the copy was made, so it is not saved back.", "This file holds
macros, which an Excel copy does not keep, so it is not saved back.") and
the press is "Save as Excel", the way that keeps his edits. The save line
under the file's name says the copy saved ("Saved 3:04 PM in the Excel
copy"), never the file the tab names, which is untouched until Save back. A
save the host refused on any sheet but an opened Excel file reads "Not
saved." with its reason and Retry, in the foreground; only a dropped link
reads Offline. The words wrap
to a second line in a narrow pane and are never cut, since they say what a
save would lose. More keeps "Save back as .xls" and "Save as Excel", and
"Discard edits and read again" only when the file changed under his edits.
A press that went through is one toast, "Saved Ledger.xls", with what the
format left behind of this workbook under it; a refusal is one toast in
the host's own words.

**A deck that is read only here** (an imported `.ppt`, `.pps`, `.ppsx`,
`.odp` or `.key`, or a Google deck). It has no format row and no mode. One
quiet line sits above the stage: 12px muted words, a 12px inset, 4px above
and below, a hairline under it, then at most one press 8px after the
words, a link button in the same 12px with its busy label (the spinner in
its own reserved place, the press off while it runs), and at the line's
far end the stage's zoom (on the slide, where the pane has 560px) and
Present (owner item 32). Its kind's bar draws nothing, so the deck has one
row above it, not a bar holding only Present over the line. An import and a Google deck read
"Read only", then "Make a copy to edit". A Google deck changed in Drive
since it was read reads "Changed in Google", then "Read again"; one Drive
could not be reached for reads "Copy from 1:40 PM" (the time the host read
it from Drive, owner item 33; a date before today), then "Couldn't reach
Google" in regular muted, then "Read again": the time leads, so it stays
whole beside a thread, and the reason gives way, with its whole words in
a tip. With no time known it reads "Couldn't reach Google", then "Read
again" (`noticeOf`, work/slides/slideFileActions.tsx). A mail's file in a Files tab
keeps the press alone: its header already says Read only. A failed press
is one toast. More keeps Make a copy to edit, and for Google Read again
from Google and Open in Google; Save to Google Slides is there for a deck
of his own, opening the dialog with the same account field as Open from
Google. A Keynote that cannot be read is the canvas's failed line alone,
"Export this from Keynote as PowerPoint", with no Retry. A deck whose file
is not where it was offers "Show in Files" in Retry's place: the folder it
was in, as a page tab of Files.

**The show** (`src/renderer/src/work/slides/show/`; the approved page is
`.temp-code/prototypes/work-editors/present.html`, "Slide and column"). A
deck presented, in two windows of their own, drawn by the main window
through a portal as the pop-out is (`src/main/present.ts`): the slideshow
the room sees, and the presenter's view. One state moves both.

- **Present** is a secondary split button at the end of the deck's bar: a
  10px play glyph and the word, which goes under 560px of bar. The press
  starts from the slide on the stage; the chevron's menu (240px or more)
  has From the start, From this slide, Presenter view, each with its key,
  and In a window on the desktop. With more than one display it ends with
  a "Slideshow on" label and a check row a display; the slideshow goes on
  the other display unless he picks. Last, after a rule, "In PowerPoint"
  where desktop PowerPoint is on the computer the deck's file is on (absent
  elsewhere, never greyed): its second line, 12px `muted-foreground`, says
  how many effects our show plays otherwise or leaves out ("3 effects play
  only in PowerPoint"), and is absent when there are none. It is absent while the host has no
  picture of the file. Where the format row is drawn (he can edit the
  deck by hand), Present leaves the bar and is the row's way out: the
  row's quiet glyph and word, then a 20px chevron for the same menu, the
  same press.
- **The slideshow** is the slide on `matte`, fitted to the window, and
  nothing else. Its window wears the dark theme whatever the app wears, so
  its bar keeps one look over every deck. Blank is the matte alone. After
  the last slide, "End of show" in 15/24 `muted-foreground`, centred; a deck
  that cannot be drawn says why there in the same type. A press anywhere
  on the screen is a next press: on the slide, on the black of a blank, on
  "End of show".
- **Its bar** comes for a real move of the pointer and never for a key: 40px
  tall, radius 10, 12px off the foot, centred, on `present-bar` (the dark
  popover at 94%, one value in both themes) with a `border` ring and the
  overlay shadow; 28px quiet buttons 2px apart, 4px from its ends:
  Previous, "4/12" (12px tabular, at least 44px wide), Next, a 1 by 16
  rule, then Slides, Blank and End. It and the pointer go together 2000ms
  after the last move (`PRESENT_IDLE_MS`), and it stays while the pointer
  rests on it or its picker is open. Slides opens the picker upward, 8px
  over the bar: a 296px `popover` panel at radius 12, every slide a 58px
  picture in the strip's 3px frame, four across with 8px gaps; the arrows
  move four ways, Return jumps, Escape closes it.
- **The presenter's view** wears the app's theme. A 40px bar (16px inset
  left, 8 right, a hairline under it): the elapsed time in the title recipe
  (16/24 semibold tabular, never bigger), which turns `warning` once he is
  past his target; the target as a 24px quiet button ("of 20:00", or "Set a
  target") whose menu has 10:00, 15:00, 20:00, 30:00 and No target; Pause
  and Restart as 24px icon buttons; a rule; the clock in 13px muted
  tabular; then, at the end, Previous, the place, Next, a rule, Blank (a
  28px toggle) and End show (secondary, small). The body has a 16px inset
  and gap: "Now" over the slide the room sees, as large as the room allows,
  and a 288px column of "Next" (with "Build 2 of 4" at its line's end when
  the next press is a build) over the next press's picture, then the notes.
  Labels are 12px medium muted, 8px over their picture; a picture is a
  slide at radius 4 on `image-outline`, the edge drawn over the picture's
  layers (`--slide-edge`: the outline in light, clear in dark, which is
  held). A host's reason on either window is in his words, never a
  program's name or a method. A press on either picture is a
  next press. On the last slide Next is the matte with "End of show"; at
  the end it is a `muted` box, "A press closes the show". While the screen
  is blank the current slide dims to 45%.
- **The notes** are the one text in the chrome that may pass 18px: 14/22,
  16/24, 18/28, 20/30 (the start), 24/34 or 28/40 in `foreground`, set by a
  − size + stepper in the notes' 24px header and by + and −, and kept for
  the next show. With none, "None" in 13px muted.
- **The strip** at the foot is 60px on `sidebar` under a hairline, 12px
  inset: every slide a 58px picture in the 3px frame at radius 6 with its
  number 12px tabular before it, the current one in the deck's selected
  ring (a 2px `accent` outline around its frame) with its number semibold
  `foreground` and kept in the middle, a hidden slide at 45%. A press jumps. G hands it the keyboard:
  the arrows then move along it and Return jumps; at every other time the
  arrows are the show's, so a thumbnail is never a Tab stop. With no
  presenter's view, G opens the slideshow's own picker.
- **Under 640px** the column stacks under the slide, the clock and the
  timer's buttons go, the next press is a 176px picture and the notes cap
  at 220px.
- **A second display leaving** closes the slideshow that was on it; the
  presenter's view goes on under one 28px line, "The slideshow's display
  was disconnected", in 12px muted. The same line says "Reconnecting to the
  deck…" while a read of the deck is asked again; the slide stays up. It
  says "This build could not be drawn here. The room keeps the picture
  before it." while the show is at a build whose picture could not be made,
  and "This slide could not be drawn here. The room keeps the picture before
  it." while the picture the room should see could not be painted.
- **Return and Space on a control he tabbed to** press that control; after
  a press made with the pointer the keyboard is the show's again.
- **Keys**, in either window (shared with PowerPoint and with a clicker,
  which sends PageDown, PageUp, B or a full stop, and Escape or F5):

  | Act | Keys |
  | --- | --- |
  | Next (a build first, then the next slide; after the last, the end, then the show closes) | → ↓ Space Return PageDown N, a press on the slide or on the next picture |
  | Previous (undoes a build first) | ← ↑ PageUp P Backspace |
  | First, last | Home, End |
  | That slide, hidden or not | its number, then Return |
  | The slide picker | G |
  | Black, and back | B or a full stop; a next or previous press also brings the slide back, and does nothing more |
  | End the show | Escape (which closes an open picker first), End show, End on the bar, closing either window |
  | Notes larger, smaller | + and − |
  | Start, from the deck | ⇧⌘↩ from the start, ⌘↩ from this slide, ⌥⌘↩ presenter view, F5 from the start (⇧F5 from this slide); never while the keyboard is in a field (the notes, the typing box, a sheet's field) |

  A key held with ⌘, Ctrl or Alt is the window's own.
- **Builds, transitions and the clock.** A press that shows a build fades
  its picture in; a slide's own fade or push plays on a press on to it
  ("Motion values"). A build whose picture is not ready keeps the picture
  before it up (the matte, at a show's first step), never the slide whole.
  A slide whose file says it moves on after a time does, in both windows,
  at each of its steps, counted from when the step's picture is up; a black
  screen or the open picker holds it.
- **The clicker** (`show/Clicker.tsx`; the approved page's "The phone, as
  a clicker"): the app's own page at phone width (640px or less), while a
  show of the deck runs on another device of his, draws it over the whole
  page on `background`, clear of the screen's safe areas, in place of the
  deck. A 44px bar: End (a quiet text button) at the leading edge, the
  deck's name 17/22 semibold in the middle, Blank at the trailing edge (a
  toggle, `foreground` fill and `background` text while on). A 44px line,
  16px in: one press target holding the Pause or Play glyph, the time talked 17/22 semibold tabular (`warning`
  past his target) and "of 20:00" 15/20 muted (no target: nothing); "4/12"
  15/20 muted tabular at the end ("End" at the end of the show). The notes
  at 16/24, scrolling inside themselves ("No notes" muted). Previous: 56px
  tall, 12px in from the sides, radius 16, on `muted`, an 18px chevron and
  17/22 medium words, 8px over Next. Next is the lower part of the screen:
  42% of its height (176px at least), 12px in, at least 16px off the foot
  (more where the screen's own inset is), radius 32 (concentric with a
  phone's corner), on `card` with a hairline `border` ring inside, 20px in:
  at its top what comes, a 15/20 muted line over a 22/28 semibold one
  ("Slide 5" over the next slide's title, at most three lines; "This slide"
  over "Build 2 of 4"; "End of show" alone, muted, before the end), at its
  foot "Next" 22/28 semibold with a 20px chevron; at the end "Close the
  show" alone. The time's glyph is filled, 18px. Previous, Next and the time press to 0.96 over
  `--dur-fast` on `--ease-out` (none under reduced motion). No control
  waits on a hover; the page never scrolls. A press that fails is said in
  the clicker itself, which lies over the page's toasts: one 15/20
  `destructive` line between the notes and Previous, so Previous and Next
  never move ("This device can only watch the show." for a key that may
  only read; "The show didn't take that press. Press again." for one the
  running show did not take), gone once the show moves on. When the show ends the deck
  comes back.
- **Video and sound** play over their shapes in both windows: the room
  hears the slideshow's copy. The transport is in the presenter's view
  only, one 28px row a clip, 8px under the picture the room sees, its Play
  glyph on the picture's edge: Play or Pause and Play from the start (24px
  quiet icon buttons), the place as a 4px `Progress`, and "0:12 / 1:04" in
  12px muted tabular; while the clip is read, "Getting the video ready…" in
  its place. With no presenter's view a press on the clip's box starts and
  stops it; the slideshow has no other chrome but the bar the pointer
  calls.

#### Work editors: Preview

One surface for the document, the sheet and the deck (`work/formats/PreviewFrame.tsx`
over a kind's `PreviewSource`; docs/agents/work-editors.md has the contract):
"this is the file you will get", drawn by the program that will read it. It
is a state of the item, not a kind and not a dialog: its bar takes the format
row's place, the stage takes the body, and the tab row, the kind's bar and
the review stepper stay as they are. Export… in an item's ⋯, File → Export…
and ⇧⌘E open it on the format he last used for that kind; Edit, or Back on a
file he cannot edit, or Escape, puts him where he was. The editor stays
mounted under it, out of the tab order, so his caret and his place are kept;
opening puts the focus on Edit.

- **The bar** is the format row's: 36px on `background`, a hairline under
  it, a 12px inset, 28px controls at the 6px radius 2px apart, a 1 by 16px
  `border` rule with 6px either side. In order: Edit (ghost, the 16px left
  chevron and the word in 13px medium muted; its glyph alone under 440px of
  canvas); the rule; the format; the zoom; the count; and at the end the
  Page button and, 6px after it, the one primary button (small), which says
  the format's own verb: Export, Print…, Save to Google Sheets.
- **The format** is a segmented control (28px, 12px labels, the gliding
  pill) while it fits and a quiet menu button when it does not: its name, a
  12px muted chevron, and a menu whose rows are the name with the extension
  as the row's muted end fact and a tick on the one in hand. "Fits" is
  measured, the bar's room against the control's own width, never a
  breakpoint: the labels differ by kind and the type by machine.
- **The zoom** is a quiet menu in muted 13px: Fit width, Fit page, 100%,
  125%, 150%. Only for a picture with pages; gone under 440px of canvas. Fit
  width runs from 0.3 to 1.25 on the room the paper has, as the PDF kind's
  does; his place holds across a zoom.
- **The count** is 12px muted tabular, 8px either side: "Page 2 of 5", or
  "Slide 1 of 12" for a deck's own formats. It follows the scroll. None for a
  file with no pages, while it is drawn, or on a failure. It is the part of the
  bar that gives way: on a bar too narrow for it and the verb (a deck beside
  its chat, about 460px) it is not drawn, and the verb is never cut. The
  format's fit is measured as if the count were there.
- **Paper** is the PDF kind's: `paper` on `stage` on `image-outline`, 12px
  between sheets, 16px over the first and 24px under the last, a 24px side
  inset (12px with the column folded). White in both themes: a preview shows
  the file, and the file's paper is white. The file's words can be selected
  on it. A page that could not be drawn says so on the paper in `paper-ink-2`
  with a ghost Retry. From 20 pages a thumbnail rail stands at the start:
  76px (60px under a 640px canvas), thumbnails 44 wide (52 for a slide), the
  number under each in 12px tabular muted, the page being read on
  `sidebar-group-selected` with its number in foreground; a press goes to
  that page.
- **Who drew it** is one line over the first sheet, as wide as the paper, at
  least 24px tall and 8px above it, 12/16 muted: "As drawn here" for our
  own drawing (LibreOffice on the file's host, never named), "As Word draws
  it" (or Excel, or PowerPoint) only when that app drew it,
  "The file itself" for a PDF, "As it will print" for Print. A file that is
  its own text or files has no such line. Where the real app is in reach the
  line ends in a ghost extra-small button, "Check in Word": his press draws
  it there, the line reading the spinner and "Drawing in Word" ("Waking
  Windows" when the machine was asleep) while the paper stays and dims to 55%
  over `--dur-base`; then "As Word draws it" and no button. If the app could
  not, LibreOffice's picture stays and one toast says why ("Word is not in
  reach").
- **The column** is the PDF kind's margin column: 232px, 16px off the paper,
  in view as the pages scroll. A section's name is 12/16 medium muted with
  4px above and below, 20px after the section before it. **Page** comes
  first, for a format with pages: rows of at least 28px, the name in 13/20
  and its value as a quiet extra-small menu button at the row's end (12px, a
  12px chevron, at most 156px, hung 8px into the edge so values meet it), or
  a switch. Every kind has Paper, Orientation, Margins (Word's Normal,
  Narrow, Moderate and Wide; anything else reads Custom) and Headers and
  footers; a kind's own rows follow. A change draws the file again. A kind
  whose rows differ by format puts its own in their place (the deck's PDF: Layout, Paper for paper, Hidden slides; its
  .pptx: none), and a format with rows of its own that are not the page's
  (a deck's Pictures, Video) has them first, with no heading, since the bar
  names the format; a row that would change nothing is not drawn. **In
  this format** comes after: what the format cannot hold, one line each in
  13/20 foreground, 4px apart, counted from the item and saying what happens
  to the thing ("2 comments stay behind", "3 suggestions go as tracked
  changes", "1 footnote moves to the end"), never "not supported". With
  nothing lost there is no heading and no line, and with neither section no
  column: the paper takes the room.
- **Under 600px of canvas the column folds.** The losses become 12/16 muted
  lines under the who-drew line, over the paper. The Page rows move into a
  264px popover (8px top, 12px sides and bottom) from a 28px quiet icon
  button in the bar (the sliders glyph, named Page), shown only when the
  format has Page rows.
- **A file with no pages.** Markdown is on `background`, not `stage`: the
  text in 13/20 mono on a `card` box at the 12px radius with the hairline,
  16 by 20px inside, in a measure of at most 624px. A web page is on `stage`
  in a frame at the 8px radius on `image-outline`, at a phone's (390px), a
  tablet's (768px) or a desktop's (1280px) width from a 24px segmented switch
  where the who-drew line would be, zoomed down to fit and never up; no
  script runs in it and nothing it names is fetched. A table of plain values
  (CSV) is rows of 32px with hairlines, tabular, under a Sheet row when the
  file has more than one. Pictures are a grid, two columns and three from
  640px, 16 by 12px apart, each 16:9 at the 3px radius on `image-outline`
  with its file name in 12/16 muted. A video is its first frame at the 8px
  radius on the black matte, at most 640px, over a 32px row: Play, the time
  in 13px tabular, and its length and size in 12px muted at the end.
- **While it is drawn** the who-drew line is the spinner and "Drawing 5
  pages" (the count it had when last drawn; "Drawing the pages" the first
  time, "Drawing the file" with no pages), over two skeletons in the paper's
  shape on `card` with the hairline (16:9 for a deck). No count and no
  losses; the Page rows stay; the primary button stays live.
- **When it cannot be drawn**: one `Empty` in a 440px box at least 360px
  tall on `stage`. Its title is one sentence with the format ("Word preview
  failed."), the reason under it as the `Empty`'s description in Work's words
  (`workErrorWords`, naming the computer), then Retry. A press here that fails
  (Export, Print, Check in Word, the page set-up, a video) toasts the act's own
  line with those words under it. The primary button stays live and
  the Page rows stay beside it; no losses are listed. A render the host no
  longer has is drawn once more with nothing said.
- **A long file** draws its first pages: the who-drew slot reads "The first
  50 pages" with a ghost extra-small "Draw all 2,084" at its end, and the
  count is of the whole ("Page 1 of 2,084").
- **The sheet's formats**, in the bar's order: Excel, PDF, Print,
  OpenDocument, Excel 97-2003, CSV, TSV, Web page. An opened Excel file's
  own format is already the file: its button reads Save a copy. CSV and TSV
  draw the first 500 rows of one sheet, with the Sheet row over them. The
  sheet's ⋯ holds one Export… in place of its export rows; a sheet read
  from a .csv keeps Save as CSV beside it. Its Page rows wait for the
  sheet's page set-up.
- **After Export** the system's own save dialog is the answer and nothing
  more is said. When a kind saved the file somewhere itself, one toast says
  where: "Saved Budget.xlsx to Spring LAN", with Show opening that folder in
  Files, as the Files place's toasts do. A sheet's Save as CSV, Save back and
  Save as Excel say it the same way.
- **Motion.** The menus, the popover and the toast are the app's. The
  format's pill glides on the layout spring. The paper dims over `--dur-base`
  on `--ease-out` while the real app draws, and not under reduced motion. A
  new picture replaces the old at once: nothing fades in.
- **Against the prototype** (`.temp-code/prototypes/work-editors/`,
  `preview.html`): the zoom gains Fit page; the rail's numbers are 12px,
  since the scale keeps 11px for key caps and menu labels; the format's fit
  is measured from the bar's room, not from its scroll width; Print has no
  printer rows, which are the system dialog's.
- **Tokens.** `paper-ink-2` (`#5b6270`: on paper, what supports the words)
  and `paper-rule` (`#c3c8cf`: a rule on paper), one value in both themes as
  `paper` and `paper-ink` have, held to 4.5:1 and to the edge floor on
  `paper` by `lib/tokenContrast.test.ts`. Nothing inside the paper, a slide
  or the web frame is ours.

#### Save As…

A document's one way to save itself as a file somewhere (work/files/SaveAs.tsx,
DocLinks.tsx; docs/agents/work-files.md "Save As…"). A ghost extra-small
"Save As…" stands in the document's own bar, before Share (beside a thread,
and in a Files tab under its 48px header, which holds no second one); File →
Save As… (⇧⌘S), More and ⋯ open the same sheet. Beside a thread under 560px
of bar, Save As… is in More alone and Share stays in the bar.

- **The sheet** is the large modal (768px): "Save As" as its title, then a
  20px inset in two columns, 20px apart: the form, and 200px for the page.
  The form is a label column of 56px (12px muted, 12px from its field) and
  rows 12px apart: Name, a 32px field whose extension is the format's, muted
  at its end; Format, a 28px outline menu button with the format's name and
  a 12px chevron (its menu rows are the names with the extension as the
  muted end fact and a tick), and after it, 10px off, one 12px muted line of
  what that format drops, counted ("3 suggestions go as tracked changes",
  ", and 1 more" with the rest on hover), none when nothing is lost; Where,
  a 252px box at the 8px radius with the hairline and 6px inside, holding
  the Move to… walk: the trail over the folders with New Folder (ghost
  extra-small, muted) at its end, a new folder named in place as Files
  names one. It opens in the folder of the document's own file when there
  is one (a Word file in Teams opens where it lies), else in the last
  folder he saved to; the format starts as that file's own, and a .doc
  starts as Word with "A .doc is saved as .docx" first on the drops line. On the places, Recent comes first (the three folders he saved
  to last, each with its place's name muted at the row's end), then Places;
  Google Drive and LifeOS stand last, muted and off, their sentence on hover.
- **The page** is the document's first page as the host draws its file, 168px
  wide on `paper` with the image outline, centred on `stage` at the 8px
  radius with 16px inside; "Page 1 of 4" under it in 12px muted, nothing for a
  one-page file. While it is drawn, the paper itself with the paper's bones
  (`PaperBones`), so it never turns from a dark block to white; no page
  for Markdown, its kind glyph at 32px in its place, and the same glyph (the
  document's, or PDF's) where the host could not draw the page: the picture
  is a glance, never a sentence. Under 620px the column
  goes and the form takes the width.
- **The footer** is the dialog's: Just a copy (a checkbox and its 13px word)
  at the start, then at the footer's end, on its own right edge 16px before
  Cancel (never straight after the checkbox's word, where it would read as
  its label), one 12px muted line of what Save does, taking the free
  room and cut there, so Cancel and Save never drop under it
  (`DialogFooter fill`): "Saves Plan.docx in General, kept up to date", "Saves
  a copy of Plan.docx in General", "Pick a folder" while none is (a LifeOS or
  Google document, which no link could keep up to date, has no Just a copy and
  always says "Saves a copy of …"); Cancel and
  Save (primary, "Saving…" with the spinner while the host works). Enter in
  the name is Save. Save is off with no folder or no name.
- **A file of that name there** is the house confirm over the sheet:
  "Replace Plan.docx in General?", Replace and Keep Both, Keep Both holding
  the focus. Nothing is written until he answers.
- **After Save** the sheet closes. A linked file is said by the header alone:
  one quiet extra-small menu button before Save As…, the format's 14px glyph
  in its tint, then the words ("Saved to General 9:12 PM", "Saving to
  General…", "Not saved to General yet"), "+1" muted for each other link, a
  12px chevron; at most 256px, truncating. It reads `muted-foreground`, and
  `foreground` only when a link needs him (then, and only then, its words are read out, a status beside the button; a save is never announced): "Changed in
  General", "Moved or deleted in General", "Not saved to General". Its menu
  is a label row per link (its name, and with several its state too), that
  link's presses first (Keep Both, Replace for a Word file changed there;
  Save Again for another format changed or gone; Retry), then Open, Show in
  Files and Unlink, links apart by a rule. A copy made once (Just a copy) is
  one toast, "Saved a copy of Plan.docx in General", with Show.
- **Motion** is the modal's, the menus' and the toast's; a folder walk swaps
  the list at once. Nothing glows or slides in the header: its words change.

#### Work editors: The document

What the document adds to the format row above (work-kit
`src/editor/format-row.tsx`; docs/agents/work-docs.md "Styling: the format
row"). The row is the body's first, unscrolled row; the text scrolls under
it and Preview covers it.

- **A classic document keeps today's look.** One made before the row is
  drawn on the house ladder in the system's font, and its row holds only what
  such a document can keep: Undo, Redo, Style (Normal text, Heading 1 to 3,
  Quote), Bold, Italic, Underline, Align, the lists, Insert, Preview. The
  rest is absent, never greyed. The first font, size, colour, named style or
  spacing he sets makes it a styled document.
- **A styled document is drawn in its own styles**, in points: the file's,
  or for one made here the default theme "TempCode": Calibri (drawn as
  Carlito), Normal text 11 pt at 1.4 lines with 6 pt after, Title 22 pt,
  Subtitle 13 pt muted, Heading 1 16 pt, Heading 2 13 pt, Heading 3 11 pt,
  all three semibold, Quote italic and muted with an 18 pt indent, Caption
  9 pt muted. Nothing inside the text is on our type scale: it is the file's,
  as a PDF's page is. The column stays 672px in Flow.
- **Colours the file names, on a dark ground.** A colour a style or a run
  names is drawn `oklch(from C max(l, calc(1 - l * 0.4)) c h)` in dark, so a
  dark ink rises and a light one stays; in light, on paper and in every
  export it is itself. Words on a highlight take the ground's own ink in
  dark, so a file's yellow is read. A picture is never lifted.
- **The Style menu** draws each style in its own face, weight and slant at
  12 to 18px, never in its colour (a file's ink may be unreadable on a menu).
  The font list draws each family in its face; a font with no twin here
  carries one 12px muted second line, "Drawn as Carlito".
- **Line spacing** lists 1.0, 1.15, 1.5 and 2.0, then Add or Remove space
  before and after the paragraph, by what the paragraph has; a value that is
  none of the four (the default theme's 1.4) is listed in its place, checked.
- **A layer waits on the first styled change.** The first change that styles
  a classic document asks the host first; its menu or picker stays open until
  the change is made, with no spinner: the wait is a few hundred
  milliseconds. If the host refuses, nothing is written and those controls
  leave the row.
- **In a compare**, what a change did beside the words is one 12px muted
  line under its block, one comma sentence (`Facts`: "Heading 1 becomes
  Title, 11 pt becomes 14 pt"), and
  the page's own changes are one last step, "Page formatting".

#### Work editors: Document pages

A styled document as sheets of its own paper while it is edited (work-kit
`src/editor/pages/`, `pages.css`; the pane's side is `DocumentCanvas.tsx`;
the account is docs/agents/work-docs.md "Pages"). The row's last group holds
the switch, **Flow | Pages**; a classic document has no switch and is always
Flow.

- **Which view an item opens in.** A styled document opens in Pages on a
  canvas of 640px or more and in Flow under it: beside a thread a 504px
  canvas sets 11 pt text at 8px, which can be read and not typed on. His own
  switch is kept per item and wins from then on; a later resize changes
  nothing. A document that was classic when it opened stays in Flow when he
  styles it, so the text never jumps onto sheets under his hands; the next
  time it opens, its width decides.
- **On the guest's page** the same rule reads the page's own width as it
  opens: sheets from 640px, fitted to the width under 864px and at true size
  from it. The page under the 44px line is the stage, edge to edge. An Edit
  link's row ends with the switch; Comment and View links have none and read
  what the width gave them. Under 640px a guest's document is always Flow
  and the row has no switch: a sheet fitted to a phone sets 11 pt text near
  7px. For a finger the switch's track is 44px tall.
- **The stage** is the scroller itself, edge to edge on `stage`, padded 32px
  over the first sheet (room for the offline line, kept whether it shows or not) and 24px at the sides and under the last (12px
  under 640px of stage, and 28px over the first sheet). The column's 672px measure, its 52px gutter
  and the title over the text are not drawn: the sheets are the document.
  Comments open at their words, not in a margin. The format row stays the
  body's first, unscrolled row.
- **A sheet** is the paper at true size (US Letter 816 by 1056px, at 96 to
  the inch), 12px from the next, with no shadow: `page` under a 1px ring of
  `page-edge`. Its text is `page-ink`, its header and footer `page-ink-2`.
  The sheet wears the theme: `page` is `card` in dark and `background` in
  light, the inks are `foreground` and `muted-foreground`, `page-rule` is
  `foreground` at 24% in dark and 30% in light, and `page-dim` is
  `muted-foreground`. Preview's paper and every print stay white. A colour
  the file names is lifted on the dark sheet as in Flow ("The document"
  above); a picture never is.
- **Zoom** never re-flows: the document is laid out once at true size and
  drawn larger or smaller, so the breaks do not move as he zooms. The menu
  sits after the switch, in Pages only, and reads its value: Fit width (the
  stage less its side padding), Fit page (one whole sheet in the stage's
  height), 50%, 75%, 100%, 125%, 150%, 200%. An item opens at 100% where a
  true-size sheet fits (a canvas of 864px or more) and at Fit width where it
  does not; his own pick is kept per item. Wider than the stage, the sheets
  scroll sideways inside it and the pane does not.
- **"Page 2 of 5" in the kind's bar**: one 12px `muted-foreground` tabular
  fact at the end of the kind's tools, before History, in Pages only. It
  follows the scroll, naming the last sheet whose top is above 40% of the
  stage's height. It is said nowhere else in the pane, is absent while
  unknown, and goes whole in the bar's narrow form (under 560px).
- **The header and footer** stand on every sheet, half an inch from its top
  and bottom edge, across the text column in three places (start, middle,
  end), 9 pt at 1.3 in the document's body face. A press in one enters it:
  the body's words dim to `page-dim`, and pictures, tables and tints go to
  half; the zone takes a 1px `page-rule` hairline across the sheet, 18px from
  the text, broken 8px from the sheet's edge by its name, "Header" or "Footer", 12/16
  in `page-ink-2` on the sheet's fill, with Insert (Page number, Number of
  pages, Document title, Date) at the other end. A press in the body, or Escape, leaves.
- **Page set-up** opens from the row, from a double press on a sheet's
  margin and from the column note. It is the kit's 448px dialog, rows 12px
  apart, a label at the left and its control at the right: Paper (US Letter,
  US Legal, A4, A3, A5), Orientation (Portrait | Landscape), Margins (Normal
  | Narrow | Wide | Custom; Custom opens Top, Bottom, Left and Right in
  inches or millimetres by his locale), Columns (1 | 2 | 3), a hairline,
  then the switches Header and footer and Different first page. Cancel is
  ghost, Apply primary.
- **Columns are not drawn while editing.** A set-up of two or three says so
  once, in one 12px line, "2 columns in print and export": under the first
  sheet's top edge at the text's left in Pages (at this size whatever the
  zoom), above the text in Flow. A press on it opens Page set-up. It is
  never printed.
- **A table** that fits moves whole to the next sheet; one longer than the
  room left breaks between rows and its header row is drawn again at the
  top of the next. A list item, a picture and a code block move whole.
- **Find** keeps its place at the stage's top right, and its tints are drawn
  on the sheets.
- **Under a review**, the page's own changes ("Page formatting") stand on
  the stage over the first sheet, 16px from the top and 24px from the side,
  which is the sheet's own left edge at Fit width.
- **Print and the PDF are these sheets**, page for page, in paper colours
  whatever the theme, with no mark of the editor's own: under Preview the
  editor draws no change in review and no find tint. Preview's Page rows (Paper, Orientation, Margins,
  Headers and footers) read and write the same set-up, on a document he may
  edit; a reader has no such rows.
- **Nothing here moves.** A switch of view, a zoom and a new page count are
  drawn at once: he presses them many times a day.

#### Work search

One field over everything in Work (`work/search/Picker.tsx`; the account is
docs/agents/work-search.md). It is a picker, never a page: it opens under
his hands and leaves no trace on what he was searching from.

- **The frame** is `PickerDialog`, the Go to File shell: 560px, the field
  36px with 12px corners (the dialog's 16 less its 4px inset; its glyph
  in a row's own 16px slot, so his words stand over the titles they find)
  over a
  hairline with 4px over it as under it (the field's ring never sits on
  the line), 28px rows (a 20px line and 4px above and below) at the frame's
  4px inset, appearing at once. The hairline is drawn only over rows: with
  nothing to list the field stands alone. The dialog's own exit is the
  shell's. Nothing in the list moves or fades: it is read tens of times a
  day. The field is a combobox that names the list and the highlighted
  row (`aria-controls`, `aria-activedescendant`), so a screen reader says
  the row the arrows are on.
- **The field** takes 200 characters, what a host is asked, and leaves
  every key to an input method while he composes a word.
- **The key** is ⌘⇧K, a command of its own (`search_work`); ⌘K stays the
  app's Search. The page owns the key (the menu row only shows it), so a
  code editor keeps the chord for its own Delete Line; the row is Work's
  own and is gone from the Go menu while no host has Work on. The place to click is a ghost search mark on the rail's
  **Work** heading, before its +, with the key in its tip. No other screen
  draws a field for everything: a view's own filter stays the view's, and
  a screen that wants this one calls `openWorkSearch`.
- **The scope** is the field's own end: a quiet button reading "All jobs",
  or a job's dot and name. It opens on All jobs every time. ⌘⇧K again
  narrows to the job the window is in and again widens (the rows still in
  reach stay on screen through either, and no other); a click opens the
  menu of All jobs and each job, and ⌥↓ in the field opens it by key.
  While a source is still out a `Spinner` stands before it, in the field:
  only once the wait has lasted 150ms, and then for at least 300ms, so an
  answer in a few frames never flickers it.
- **Groups** stand in one fixed order by kind (People, Mail, Messages,
  Tasks, Agenda, Files, Documents, Projects, Threads, then the rest;
  Documents only from a host a release behind, since a LifeOS document is
  a file and stands under Files),
  never by speed or score, under the menu group label (11px medium muted,
  `px-3 pt-2 pb-1`; the first under the field `pt-1`, which with the
  rule's 4px stands it the same 8px down): the `@` list's own headings. Narrowed to one kind
  the heading is gone: the field already names the kind, and a reader is
  told on the way in and out ("Mail only", "Every kind").
- **A row** is the `@` list's own, one line: a 16px glyph of its kind, the
  title (13px, as wide as its words, the matched ones in the foreground's
  weight through `MatchText`), the fact or the matched line right after it
  (12px muted, cut first, a matched word marked as in the title; a long
  fact keeps 72px, a short one only its own width), then at
  the row's end the job and the time (12px muted, tabular, each a column
  of one width, 8px apart). The time column stands from his first word,
  whichever rows have landed, so the job column never jumps when a kind
  with times lands after one without; Recent, with nothing typed, has no
  times and gives the room to its titles.
  What has passed says how long ago ("2d"); an event says its time today
  ("All day" for one with no time) and its day otherwise ("Jan 12"), never a year and never on two lines.
  Under 480px (only /ui in a narrow browser: the desktop window is never
  under 800) the fact goes rather than stand as a stub, and the job is its
  dot alone. A file kept in
  the cloud wears Files' cloud mark after its name.
- **The job** is the sector dot and the job's name in 12px muted, in a
  112px column so the names line up (a longer name is cut); never a chip. It is drawn only
  while the results can mix places (All jobs, with more than one job in
  reach, or one job and a thread of the Work Chats among its rows, which
  reads "Work Chats", in One Docket "Chats across jobs"). Scoped to one job the column is gone.
- **Four rows a kind**, then one muted row, "All mail for “budget”"
  (foreground once the highlight is on it, as any row Return will take):
  Return on it narrows the picker to that kind (thirty rows), the kind's
  name standing muted before his words in the field (and in the hint's
  place while he has typed none). Escape steps back out, onto the row he
  came in by; a second Escape closes. A kind a host can search further when
  asked alone (Files: a file's text, every place) offers its row on every
  search, under its rows or, with none, as the list's last row.
- **Return opens what he sees.** A highlighted row he has scrolled out of
  sight by the trackpad is brought back by the first Return and opened by
  the next.
- **The list holds still.** Rows on screen never change order among
  themselves: within a kind, what lands later goes under the rows already
  there, into the free places, and the rest is behind "All …". Until he
  moves the highlight it stays on the first row.
  Once he has moved it, by arrow or pointer, the highlighted row keeps its
  place on screen: what lands above it is taken up by the scroller in the
  same frame, so the row under his eye, and the one Return will take,
  never moves, and a group that fills keeps the row he is on among its
  four. A thing he chose that an answer takes off the list leaves no row
  lit: Return never opens a neighbour in its place, and the next arrow
  starts from the top. A new ask (his words, the kind, the scope) stands
  the list at its top again, with the highlight. The scroller keeps its 10px strip from the start
  (`scrollbar-gutter: stable`), so the columns do not shift when the list
  first overflows; the strip lies in the frame's own right inset (`-mr-1`),
  so a row ends 10px from the frame's edge. A cut edge fades (`OVERFLOW_FADE_Y`) while more
  lies past it, and a row the arrows bring into view stops 32px clear of
  it (`scroll-my-8`), so the highlighted row is never the dimmed one.
- **Nothing typed** shows Recent: the last eight things he opened from
  search, any job, two that would read the same shown once (held to one
  kind, the things of that kind, under Recent's own heading). No hint text and no tips.
- **Nothing found** is one muted row, "Nothing for “q”" (`PickerNote`).
  Scoped to one job it is followed by one row he can take, "Search all
  jobs", on the note's own inset. It is said only of a search that ran: at
  two characters or more, with at least one source answering. When none
  could search (every host away, or mail alone with LifeOS signed out) the
  causes below stand alone. A reader is told both once the search settles
  (a status line), since no row is there to be named. His words are echoed on one line, cut at the
  row's end.
- **What could not be searched** is one muted line a cause at the list's
  foot, in LifeOS's or the host's own words: "LifeOS is signed out on
  MacBook.", "The box is offline.", "Mail did not answer." (a source),
  "The box did not answer." (a host's first answer). One line for
  LifeOS covers every kind it feeds, and follows its host's live status:
  LifeOS lost after its rows landed adds the line, and those rows stay in
  place drawn as disabled, never lit or taken, until it is back and the
  search runs again. The lines stand under the list,
  outside its scroller, so a list that fills its box never hides them. No button: Settings → Connections has
  the fix. A source that does not exist on a host says nothing.
- **Return opens in place**: the picker closes, the window enters the
  thing's job if it is in another, and the thing opens in its own view,
  its thread or a Files tab. ⌘↩ starts a thread about it where the kind can
  be a chip. Right-click gives the same two with their keys ("Open",
  "New thread about this"), moves the highlight to the row it opened on,
  and takes ⌘↩ while it is open. A file, a LifeOS document or a form adds
  "Open beside a chat…" there.

#### Send to thread

A message of one thread put into another (`chrome/SendToThread.tsx`; the
account is docs/agents/send-to-thread.md). A picker, never a page.

- **The frame** is `PickerDialog`, as Go to File and Work search: 560px,
  the 36px field over a hairline, 28px rows, appearing at once. Nothing in
  it moves or fades.
- **Two steps on one field.** First the field finds a thread
  ("Send to thread"): the masters under "Masters", then the other threads
  under "Threads" (the menu group label; a heading only where both kinds
  stand), each newest first, in the order the picker opened with, so no row
  moves under the pointer. A row is the thread's type glyph in a 16px slot,
  its title, and at its end in 12px muted where it lives: its workspace,
  then "on the box" for one on another computer, one comma run. Enter or a
  press picks. Then the same field takes his line: "To" muted and the
  thread in foreground stand before it, the hint is "Add a line", and the
  field's end holds the composer's own round Send at 24px with its key in
  the tip. Under the rule, in a row's inset, the message that goes: 13px
  muted, three lines; under it, only where the message's files cannot go
  to that thread, one 12px muted line naming them, "Not sent: build.log",
  cut at its end. Enter sends with or without a line; ⌫ in the empty
  field goes back to the list with his search as he left it. A held Enter
  that picked the thread sends nothing. For a reader the field is "Add a
  line", described by who it goes to.
- **Report to Docket…** opens on the second step, "To" the master Settings
  names; ⌫ does not unpick it. The first report opens on the first step,
  the field reading "Pick a master for reports", over the
  masters alone ("No master yet" with none pinned); the pick is kept before anything goes, a 14px spinner at
  the field's end while it is, one red line if it could not be.
- **The send closes the picker** and a toast says where it went or why it
  did not. Nothing waits on screen for a thread that must boot. A send that
  did not go opens the picker again on its second step, the same thread
  and his line in the field.
- **Nothing found** is one `PickerNote`: "No thread matches".

#### Open beside chat

Work search's shell and rows, held to one Work thread's job, for what its
pane can show (`work/beside/Picker.tsx`; docs/agents/work-canvas.md "Open
beside chat"). No scope button: the thread is of one job. Opened by Open…
in the pane's ⋯, "Open beside chat…" first in the composer's + (with ⌥⌘O,
only in a thread's own seat), the title bar's Open a file beside this chat
(a 28px ghost icon button, `FilePlus`, left of ⋯ and Panel in the end group, its
tip with ⌥⌘O; a sent Work thread in its own seat alone) and File → Open Beside
Chat…; nothing animates.

- **Nothing typed**: "This chat", the thread's closed items under the
  group label (a tab already shows the open ones), then Recent held to
  files, documents and forms.
- **His words**: Files, then Microsoft forms (the composer chip's checklist
  glyph), each with its "All …" row; mail, tasks and people are not listed.
  Nothing left to open is one muted row, "Nothing to open for “q”".
- **From this computer…** is the list's last row, quiet as "Search all
  jobs" is, always there: the system's open dialog.
- Return opens the row beside the chat and the picker closes; nothing is
  said, since the item shows. A file no pane kind shows is one toast,
  "<name> has no viewer beside a chat", with Open in Files.

The other way, **Open beside a chat…** (a file's row in Files, a Work
search row, a form's row in the Forms view) is the same shell listing the
job's chats, a 16px chat glyph and the title, the chat that has the file
open first with the fact "Has it open"; Return opens the file there and one
toast, "Opened beside <chat>", carries Show.

**The slide editor** (`src/renderer/src/work/slides/SlidesCanvas.tsx`,
`geometry.ts`, `Strip.tsx`, `Sorter.tsx`, `edit/`). A picked shape is outlined along its own edges, turned with
it: a 1px line, eight 8px handles (2px radius) at the corners and the
middles of the sides, and a 10px round turn handle on a 12px stem, 22px
above the top edge. One look in both themes and on any slide: the line is
`sel-line-dark-pic` and the handles are `paper` with a 1.5px edge of the
line's colour, because the selection sits on the deck, not on the app. It
is drawn at screen size whatever the slide's size, as one SVG over the
picture that takes no pointer. Nothing animates: a selection is made many
times a minute. A shape that cannot be picked shows no hover. Handles are
drawn only where they act: a shape he can move by hand (a deck he can edit,
a slide no suggestion changes, a shape with its own box on the slide) has
the eight and the turn handle; a table and a chart have no turn handle; any
other picked shape is the outline alone.

- **Moving a shape** (`edit/Manipulate.tsx`, the maths in `edit/drag.ts`).
  A press on the picked shape (or on any shape he can move, which it picks)
  and a move of 3px drags it; a handle resizes it along its own width and
  height, so a turned shape stays turned and the side or corner across from
  the handle stays put (Shift keeps its proportions, an edge handle growing
  the other way about the middle); the turn handle turns it about its
  centre (Shift: 15 degree steps). The pointer says what a press will do:
  `move` over a shape he can move, the resize cursor of a handle's own way
  turned with the shape, `grab` on the turn handle and `grabbing` while it
  turns; nothing where his hand cannot move it. The handle stays under the pointer. While
  he drags, the handles step aside: the shape's own picture, cut from the
  stage along its corners, rides at 80% opacity under a 1px outline in
  `sel-line-dark-pic`, over the picture as it was; a guide, a 1px line of
  the same colour the slide's whole height or width, is drawn exactly where
  an edge or the centre of the box the shape is drawn in meets the slide's
  edges or centre or another shape's edges or centres, and the box is
  pulled onto a line within 6 screen pixels (Alt or ⌘ held: no pull). A
  resize pulls only a square shape's moving side. The size ("7.11 × 1.29
  cm") or the angle ("35°") sits 6px off the drawn box's bottom-right
  corner, turned to its other side where the stage ends: 16px tall, 4px in,
  4px radius, `sel-line-dark-pic` with `paper-ink` 11px medium tabular
  words (5.4:1). Lengths are inches where the locale's paper is Letter and
  centimetres elsewhere (`unitFor`). On release one `geometry` edit goes,
  and the carried picture stays where he left it, the outline and handles
  on it, until the stage paints the new picture; Escape puts everything
  back and sends nothing. The arrows nudge by a pixel of the stage (Shift:
  ten), the carried picture moving at once and one edit going once the keys
  rest for 400ms. Delete and Backspace take the shape off the slide: the
  slide's own colour, read just outside its edges, lies over its place
  until the new picture lands.

- **The floating bar** (Ask) for a picked shape is anchored under the
  slide's bottom-right corner, its end there (`askAnchor`, geometry.ts;
  `CanvasSelection.align`), not beside the shape: the frame lays it above
  its anchor, so it falls just under the picture, never over a shape, a
  handle or the typing box, where his next press goes, nor over the Notes
  heading at the left under the slide. While he types it steps aside.
- **The typing box** (`edit/TypingBox.tsx`). A second press on a picked
  text shape, or a double-click on any, opens it with the caret where he
  pressed; Return on a picked shape opens it with its words selected, F2
  with the caret at their end. An empty title, subtitle or text
  placeholder he can type in shows PowerPoint's prompt ("Click to add
  title") where its words will go, in the look they will take, and one
  press on it opens the box; the prompt goes while the box is open. The
  box is the shape's own size (only a shape that grows to its words
  grows), so words that overflow lie about its anchor as the picture will
  draw them; in a shape that shrinks its words to fit, they are drawn
  smaller as he types past its bottom (to a quarter at least), as
  PowerPoint does, and never larger than they opened.
  On a table the box opens on one cell: the cell pressed, else the first
  (Return, F2, Insert). It lies on that cell's corners (the file's column
  widths and row heights), with PowerPoint's cell margins, and its words
  take the ink that reads on the cell's ground (the deck's light ink on a
  dark one, its dark ink on a light one), as the table style draws them.
  The box lies on the shape's own corners, turned with it (a shape flipped
  across reads as before, one flipped down turns half round, as PowerPoint
  draws them), with the shape's insets and anchor, each run in its font,
  size, weight, slant, underline and colour, each paragraph in its
  alignment and list, all scaled to the stage. A single line is 1.2 of its
  size. It is filled with the slide's own colour read from the drawn
  picture just inside the shape's edges, so the old words never show
  through; on a picture or a gradient that is the colour most of the edge
  has, flat. The selection keeps its outline and handles over it. The
  caret is the first run's colour; a selection is `sel-bg-paper` on a
  light slide and `sel-bg-dark-pic` on a dark one, and it stays drawn
  while the row holds the keyboard. No spinner and no word: while his
  words are on their way, and until the stage has painted the new picture
  of that slide, the box stays as it is and takes no pointer, then goes.
  The picture under it is never blanked between two revisions. A shape on
  a slide an agent's suggestion changes takes no box: the press says
  "Accept or reject the suggestion on this slide first" once.
- **The row's deck arm** (work-kit's `FormatRow`, kind `slides`, the
  first unscrolled row of the body wherever the host says he can edit the
  deck by hand; absent, never greyed, where he cannot). Undo, Redo | the
  slide's layout (148px, 132 on a canvas under 420px) | font (120px) and
  size | Bold, Italic, Underline, text colour, shape fill | align (left,
  centre, right, justify), Bulleted, Numbered, Arrange, Format | Insert,
  Theme | Slide and Sorter | Present, its way out, with the ways to present
  in its menu. The groups never swap with what is picked: the outline is
  the Format sheet's. It acts on the box's selection while the
  box is open, else on the whole of the picked text shape (written at
  once); with neither its controls rest at 50%. It shows the selection's
  look, a value where all of it agrees and nothing where it mixes; a
  toggle is on only when all of it is. A press on a toggle leaves the caret
  in the box. The colour picker's theme is the deck's; Automatic is the
  theme's dark ink on a light slide and its light ink on a dark one.
  Shape fill, Arrange and Format act on the picked shape (fill rests on a
  table, a chart or media, set in PowerPoint), "No fill" first; a theme
  colour goes as the theme's own slot.
- **The layout** is a quiet select in the Style place. Its popover (12px
  in) holds the layouts this slide can take, three across: each the
  layout's picture at 96px in the strip's 3px frame (`DeckView.layoutsPic`,
  one page a layout), its name 12/16 muted under it, balanced on two
  lines; the current one on `muted` with its name in foreground; 12px down
  and 8px across between them. A layout whose places do not hold the
  slide's is absent. With no picture of the layouts it is the style menu's
  list of names.
- **Insert** is the word and its chevron: New slide (after the one on the
  stage, in its layout, or the next one after a title slide), a rule, Text
  box, Shape (a submenu of eight outlines, each drawn as its row's glyph),
  Picture…, Table (a submenu: a grid of 16px cells eight across and six
  down, the size under it in 12px tabular), Video…. Each lands in the
  slide's middle at a size of its own and is picked; a text box opens for
  typing with its word "Text" selected, a table with the caret in its first
  cell. Chart is not offered until a chart's data can be changed here. A picture or a video is read in the window for its
  proportions and fitted to three fifths of the slide; while it travels to
  the host its place is outlined with a 20px pill in the middle, a 12px
  spinner and "Adding"; a file that goes in more than one piece (over
  4 MB) counts what the host holds, "Adding 40.0 of 210.0 MB" in tabular
  figures.
- **Theme** is the word and its chevron: a 288px popover, 6px in, a row per
  theme (8px in, 8px radius): its ten colours as one 16px strip at 4px
  radius on `image-outline`, its name 13/20, its two fonts 12/16 muted; the
  deck's own on `muted`. A deck that wears none of them (a school's or a
  company's template) has its own first, by the name its file gives it
  (else "This deck's theme"), on `muted`. A press on another theme writes
  it and closes; a press on the one the deck wears closes and writes
  nothing. "Edit master
  slides…" waits for the PowerPoint switch and is not drawn.
- **The Format sheet** (`edit/FormatSheet.tsx`), from Format in the row:
  280px at the stage's end on `background` with a hairline on its leading
  edge, on a canvas 720px wide or more; under that it lies under the slide
  in the notes' place (the notes go while it is open, the slide fitted to
  42% of the height). Its head: two tabs, Format and Animate, as the
  segmented control at 28px with 12px labels and the gliding pill, and a
  28px close at its end; the sheet opens on the tab he left. Format's first
  line is the shape's name 13/20 medium. Sections 20px apart, 8px inside,
  labels 12px medium muted:
  Position and size (X, Y, W, H in a two-column grid of 28px fields, the
  letter 12px muted inside, values in his units, tabular; Rotation, a 96px
  field), Outline (its colour picker, "No outline" first; Weight and Dash
  as 112px quiet selects, each row drawing its line), and for a table, a
  row and a column by their place with Insert above, Insert below (left,
  right) and Delete; the row or column it names is filled on the stage
  (`sel-bg` of the picture's tone, its 1px line) while the pointer or the
  focus is on it, and each row of its menu as he goes down them. A field writes when he leaves it or presses Return,
  only if its words changed; Escape puts it back. With nothing picked:
  "Pick a shape on the slide"; with a shape picked on a slide a suggestion
  changes, the hand's refusal in its place ("Accept or reject the
  suggestion on this slide first"). Its body enters on opacity and an 8px slide,
  `--dur-base` `--ease-out`, each tab's body on its own. Shadow and crop
  have no edit yet and are not drawn.
- **The Animate tab** (`edit/Animate.tsx`) is the slide's, so it needs no
  shape picked. Transition: Effect (None, Fade, Push) as a 112px quiet
  select; for a push, Direction (From bottom, From left, From right, From
  top, PowerPoint's words and order); On click and After as 16px checkboxes
  with their words 8px after, After's seconds a 112px field under the selects' edge ("5 s") only
  while it is ticked. A kind the app does not play is the select's face by
  its own name ("Random bar") with one 12px muted line under it, "Plays in
  PowerPoint; a cut here", its two checkboxes held. Builds: the shapes that
  appear on a press, one 28px row each: its place 12px muted tabular in a
  16px slot (the grip there under the pointer or the keyboard), the label
  the stage reads to a screen reader 13/20, truncating, "Fade" 12/16 muted
  after it on a shape that fades in (one that appears says nothing), and a
  24px remove at the end by the hover reveal; a drag shows the 2px `accent` line where
  it will land, and the row carries the `muted` fill. ⌥↑ and ⌥↓ move the
  focused row, ↑↓ walk the rows, Delete takes one out. A row under the
  pointer or focused outlines its shape on the stage (1px `sel-line-dark-pic`,
  no handles, at once), so two "Picture" rows can be told apart; the pick
  is unchanged. Under them "Appear
  on click", a ghost xs button with its plus, opening a 224px menu of the
  slide's shapes not in a group and not yet listed. A slide whose builds
  are more than that shows no list: "Edit in PowerPoint" 13/20, why under
  it in 12px muted, and, where it can, "Remove animations…" as a ghost xs
  button, which asks in a confirm what goes before anything does. On a
  slide a suggestion changes the tab is the proposed values as words,
  under the refusal line 12px muted, and the values the change names on
  the added tint, as the stage's words are.
- **Slides by hand.** Where no suggestion waits, a slide in the strip or
  the Sorter opens its menu on a right-click or the menu key: New slide
  after (a layout), Duplicate, Hide or Show slide, Layout (those that map),
  Add section here or Rename section… and Remove section, Delete slide.
  Adding or renaming a section asks its name in a small dialog. A slide
  drags to a new place (`useSortable` in the strip, a 2px `accent` line
  where it will land); Delete and Backspace take the focused one out. A
  hidden slide's picture is at 45%. While a suggestion waits the strip is
  the proposed order, and none of this is offered: a right-click or Delete
  on a slide says "Accept or reject the suggestions first" once, as a toast.
- **The Sorter** is the deck's grid: 16px in, four across (two under
  640px), 12px across and 16px down between them, each slide in the
  strip's 3px frame with its number and title 12/16 under it (the title in
  foreground). The selected slide, here, in the strip and the presenter's
  strip, wears a 2px `accent` ring around its frame, 3px clear of the
  picture with its corners following the frame's 6px, and its number in
  semibold `foreground`, as PowerPoint and Keynote mark it; hover is only
  the frame's quiet fill, and the ring comes at once, never faded, since
  the arrows move it. No fill sits under the ring. A section is a heading 13/20 medium with its count 8px after
  it in regular muted tabular, 24px above it and 16px under. A press goes
  back to that slide on the stage; the arrows move four ways. A drag shows
  a 2px `accent` bar in the 12px gap where it will land and carries the
  slide at 80% with a 1.5px `accent` outline and `shadow-overlay`; its own
  place is a 1px dashed `border-strong` frame. The drop lands at once.
- **History** is a quiet button at the end of the deck's bar (its glyph
  and word; under 560px of bar the glyph, with its tip), only where he can
  edit the deck by hand. It opens a 280px popover: the kept copies newest
  first, each a 36px row with its time in the app's words (`dayTime`), the
  first one kept with a 12px muted line, "Before TempCode changed it"; the
  whole row is the press, with the row's press fill. Three bones while the
  list comes; "No versions yet" with none; the host's reason with Retry
  when it cannot be read. A press on a row closes it and opens that copy to
  look at, never restoring blind: the md dialog titled by its time (the
  first's line under it), its slides one under another at the body's
  width, each at radius 6 on `image-outline`, in a body of at most 560px
  (60% of the window) that scrolls, two 16:9 bones while the host draws the
  copy, the host's reason with Retry when it cannot; the footer Cancel and
  Restore ("Restoring" while it runs), Restore off until the slides are
  there. A restore closes it; the copy from just before is the newest next
  time.
- **Find** (`DeckFind.tsx`, `find.ts`), from Edit → Find… or ⌘F
  anywhere in the deck, one he can only read too: the document's bar, with
  its measures and words (a 32px line of 24px parts on `popover` with
  `shadow-overlay`, its corners 10px over the buttons' 6, "Find", the count
  "3 of 17" or "No results", Match case, Whole word, a hairline, Previous
  match, Next match, Close find), floating 8px under the stage's top at its
  end (the Format sheet's edge, where it stands beside), so nothing moves
  when it opens. It finds as he types, slide by slide in the strip's
  order, each slide's shapes back to front (a table cell by cell) and then
  its notes. A step puts the slide on the stage and outlines the shape
  (1px `sel-line-dark-pic`, no handles, as a build row's mark); a match in
  the notes brings them into view. Escape gives the keyboard to what he
  found: the shape picked, or the notes' words chosen in their field. It
  reads and changes nothing: no Replace. No motion: a key opens it.
- **Keys**, while the keyboard is in the deck (its body is marked
  `data-editor-keys="slides"`, `read` where he cannot edit it):

  | Act | Keys |
  | --- | --- |
  | Type into a picked text shape | a second press, Return (words selected), F2 (caret at the end) |
  | Commit the box, his words kept (a refused send keeps them in the box for Retry) | Escape or ⌘↩ in the box, a press outside it and the row, Tab out of it, closing the tab |
  | Up to the row with the box open, and back | Shift-Tab in the box; Escape on the row |
  | New paragraph, line break | Return, Shift-Return |
  | A list item in and out | Tab and Shift-Tab at its start |
  | Bold, Italic, Underline, size up and down, Bulleted, Numbered | ⌘B, ⌘I, ⌘U, ⇧⌘. and ⇧⌘,, ⇧⌘8, ⇧⌘7: on the box's selection (a caret in a word takes the word), else the picked shape |
  | Undo, Redo | ⌘Z, ⇧⌘Z (Ctrl+Y off the Mac): the box's own while it is open, else his edits to the file |
  | The next shape, the one before (back to front) | Tab, ⇧Tab |
  | Nudge the picked shape | the arrows: a pixel of the stage; ⇧ and an arrow: ten |
  | Take it off the slide | Delete, Backspace |
  | While dragging: keep proportions, steps of 15 degrees; no pull to the guides; put it back | ⇧; ⌥ or ⌘; Escape |
  | A slide's menu, in the strip or the Sorter | the menu key, ⇧F10, a right-click |
  | Take the focused slide out | Delete, Backspace, in the strip or the Sorter |
  | Find the deck's words; the next and the one before; close, keeping what he found | ⌘F; Return and ⇧Return in its field; Escape |
  | Duplicate the picked shape (12pt down and right; again after a move, as far again) | ⌘D |
  | Copy the picked shape (its words to other apps); paste it on the slide on the stage, from this deck or another | ⌘C; ⌘V |
  | A picture on the clipboard onto the slide, in its middle; a picture or a video from the desktop, where it is let go | ⌘V; a drop on the slide |
  | A new slide after the one on the stage, in its layout (after a title slide, the next), on the stage | ⌘M (Ctrl+M off the Mac) |

  A paste into the box is plain text, each line a paragraph. A picture
  pasted or dropped goes in as Insert's does, its place outlined with
  "Adding" while it travels, then picked; the stage draws no mark while a
  drag passes over it, the pointer's copy cue alone. A shape pasted
  from another deck has its place outlined with "Adding" while its slide
  travels, as a picture's does.

#### Scheduling

Meeting pickers in a Work workspace (work/meet/; docs/agents/work-meet.md),
from the approved pages in `.temp-code/prototypes/work-meet/` (the first tab
of each).

- **Agenda's header** holds New as a menu (a ghost `sm` press, its still
  chevron muted): New event…, then Poll for a time… and Booking page… (a link
  glyph, never Scheduling's). A quiet Scheduling press stands before it and
  wears the wait mark (`StatusMark` waiting, glyph alone) while a poll or a
  page needs him; nothing else says so. Under 40rem both are 28px icon presses
  with their tips, and Scheduling keeps its glyph, the wait a 6px `warning`
  dot on its upper trailing corner.
- **Scheduling** is a view inside Agenda with no row in the column; its 40px
  header is People's way back ("Agenda", then "Scheduling" muted; under 26rem
  the name alone, in `foreground`, since no title stands below) with New, the
  same menu as Agenda's, absent until the list has answered and while it is
  empty. The body is People's 720px column:
  Polls, then Booking pages, each under the 12px medium muted heading, one row
  each, 44px: the 14px state mark on the title's line, the title in 13px
  `foreground` (no date of its last change, which read as the meeting's day),
  over one 12px line of state the row's whole width, wrapping rather than cut
  (in `warning` when it needs him, one comma sentence with no stop: "Everyone
  has answered, pick a time"; a picked poll "Set for Tue, Dec 8, 2:00 PM"). A
  draft opens its maker; any other poll its report, any other page its screen,
  in place, the header then walking back to the list under the open poll's or
  page's own name. A row's menu (a right-press, its 24px ghost ⋯ on the
  title's line at the row's end, shown on hover or keyboard focus, the title
  kept 24px clear of it, or the menu key) holds a draft's Edit…,
  Duplicate, Delete… and any other's Open, Share…, Duplicate, Delete…; while
  it is open the row keeps its wash and its ⋯. Empty is one `Empty` with its two verbs.
- **The maker** is the 480px side sheet: one column, groups 28px apart, each
  under a 13px medium `foreground` name over its fields 16px apart (the
  fields' own labels are the 12px muted ones). The order is how he thinks:
  what, Days, The meeting, Asked, Before they answer, Answers. Days is a
  segmented choice over the month he drags across: 32px round days, the chosen
  filled `primary`, a past day `faint-foreground`, today semibold; a drag sets
  or clears every day it crosses, by the first, and nothing moves under the
  pointer. Dates, Weekly and Whole days are the segments, a weekly poll's days
  "Su Mo Tu We Th Fr Sa". From, To and Each slot share a row, three across at
  every width; two-field rows (Closes and Keep answers) stack under 26rem of
  the sheet. Where offers a video link only
  where the calendar's carrier makes one (Google Meet on Google, a Teams
  meeting on Outlook), and changing the calendar swaps the link for the one it
  makes. An open poll's fixed part reads
  as words, its first line 13px `foreground`, the rest 12px muted, with a ghost
  Duplicate to change, its words on the column's text edge; Keep answers reads
  as words there too, and a live page's address. A person asked is a row of
  face, the name over the address in 12px muted on its edge, with the star and
  Remove at its end; under 26rem of the sheet both wrap whole. Mails this poll
  sends offers Read only when a mail goes; else its line says none goes and
  why. A field's fault is the red line under it, in his words,
  and the press that found it takes the keys there. The footer is the dialog
  footer: Preview at its start once a host offers it, Cancel, Save draft,
  Publish. A draft already saved has Delete… at the start before Preview, a
  ghost press in `destructive` (its bin alone under 26rem), and Preview gives
  up its word there at every width, so the footer keeps one line.
- **The gate builder** is one hairline-ruled box of rows, 12px in on both
  sides (Name, Email with its select, then each question, its label wrapping
  over its kind on a 12px muted line, with Edit and Remove), then the
  domain field and the code switch; Add question is a ghost press, and at the
  twelfth question a 12px muted line takes its place. A question is written in
  the small form dialog.
- **Share** is the small dialog: the address row as a guest link's (its words
  13px and selectable, its scheme left to Copy, Copy, the QR toggle), the QR at
  160px on `image-outline` under it with Copy picture, then Mail the people
  asked with Draft mail ("Opens a draft in Mail"), only while the poll takes
  answers, then Done. An address
  breaks only at a slash, each part between slashes whole, so the end that
  tells links apart is never cut; a part wider than the address's column
  wraps inside itself, after a dot or a hyphen first, and never runs under
  Copy. Copy is always as wide as "Copied", so a press never moves the words;
  it says Copied for 1.5s after the last press, and a reader hears it named
  for its own address in the word it shows ("Copy the address for 30 min",
  "Copied the page's address"). A booking page's Share lists each length's
  address under its page's, each named by its minutes ("30 min"), with its
  place when two share the minutes ("30 min, Google Meet") and its number in
  the maker's order when the place is the same too ("30 min, Google Meet
  (2)"). Once any name is wider than the 48px name column (a place, or a
  length not a whole hour, "1 hr 30 min"), or in a dialog under 20rem wide,
  every length's address goes under its name, the row's whole width, with Copy
  at the name's end, so no name ever wraps in the column. The one-person
  link's picker shows its bones while the people are read, LifeOS's reason
  with Retry if the read fails, and "No one in this job has an email address"
  when no one does.
  With no address, the title says why and one 13px muted line under it: no
  origin on any host that answered ("No address to share yet"), a host that
  did not answer ("The address could not be checked", Retry asking the hosts
  again), LifeOS refusing the read ("The link could not be read", its reason
  beside Retry), or the poll or page gone ("This poll is gone"); while Retry
  asks again the title keeps the last answer. The QR keeps
  the standard four-module white border, as its copied picture does.
- **The report** is two halves from 760px of the view, 32px apart in an 880px
  column: Best times at the left (300px) over the people, the grid down the
  right. Under 760px it is one column in the order of the argument: Best
  times, the grid that evidences them, then the people; pressing a person
  brings the grid into view. Each best time is a two- or three-line row: the
  day in 13px medium with its span muted beside it, who it fits in 12px muted
  counted against the answers ("3 of 4 answers free", an unconfirmed answer
  named "Jordan (not confirmed)" wherever it is named), and a must-attend
  person it loses in `warning`; the chosen time sits on `muted`. The first
  time's Pick is the page's one primary button; the others are secondary and
  show on the row's hover or focus. Once a time is set its row says Set, no
  press, and every other row's press reads Move…. The set meeting is its own
  row, first, read from its saved start and end ("11:00 to 11:30 AM", inside
  the best time 11:00 AM to 12:00 PM, which stays a row of its own to move
  to), whether or not it is still a best time; until he chooses a time it is
  the one ringed, else the first. A best time stays a row while it offers any
  span but the saved one (another start, another hour of a whole day, another
  week); its Move opens on the first such span, and while the span chosen is
  the saved one the press is off, "The meeting is already at this time." A
  best time that has begun is offered as what is left of it while the meeting
  still fits (11:00 AM to 12:00 PM reads 11:30 AM to 12:00 PM at 11:05), and
  not at all once it does not; a row keeps his choice of it as its start
  passes. Under 32rem the header's fact stands over Best times. A set
  meeting's own row says when it is set, so "Set for …" is said by neither
  the header nor that line while the row stands (a poll open again keeps
  "Closes …"). While the meeting's first calendar write waits its row says
  "Waiting for the calendar" on a muted third line, and "Not on the calendar:
  …" with the calendar's reason in `destructive` once it is refused; a move
  that waits says "The move is waiting for the calendar", and a refused one
  "The calendar did not move it: …", since the meeting is still on the
  calendar at its earlier time; while the calendar writes it, "The calendar
  is writing it now". A refused write, first or move, has a secondary `xs`
  Retry on the reason's line while its time is still ahead: it sends the same
  time and the same guests again, so a refusal never leaves him without a
  press. A meeting that
  left his calendar is no longer set: one `warning` line over Best times,
  "The meeting is no longer on the calendar. Pick a time to make it again.",
  and every row's press is Pick again. Asked under it: the 32px
  rows of People's shape, each person where they stand at the time chosen, or
  at the cell ringed on the grid while one is (the best time again once it is
  cleared); a
  must-attend person carries a 12px star; an answer not confirmed is two
  lines, the name over "says they are …" muted and whole, with a ghost Link.
  Nudge is a ghost `xs` press on the heading's line while the poll is open.
  The header holds one muted fact (Closes Fri, Closed; Set for … only where
  the report draws no Set row), Share and
  More; under 32rem the fact stands as a 12px muted line above Best times.
  The grid's heading is "Answers by time" beside its zone and slots ("Answers
  by day", alone, for whole days);
  with a person pressed it names them, in `foreground` ("Sam Ortiz's
  answer"), an address not confirmed on a 12px muted line under it, and their
  gate's answers stay under the legend.
- **The heat grid** is the evidence at the right: a column a day (weekday over
  the date; a weekly column its weekday alone, with no empty line over it), a
  row a slot at 20px (40px for whole days), 2px apart and 4px more
  above each whole hour, the hours labelled at the left. A cell's fill is the
  neutral series' ramp (`ramp`, aliax/charts/palette.ts): every count its own
  step up to five people, five even steps past that; a cell no one is free in
  is a hairline ring, never a fill. His own busy time, in any job, is a hatch
  over whatever the cell holds (`BUSY_HATCH`, HeatGrid.tsx: the foreground at a quarter, a
  1.5px line every 6px at 135 degrees). A person pressed shows theirs: `primary`
  free, `primary` at 35% if needed, a ring where not. A time chosen or a cell
  pressed is ringed in `accent`. The legend under it numbers the ramp from 0 to
  all (no ramp while no one has answered, each cell then "no answers yet") and
  names the hatch, the hatch only when a cell in the grid is hatched;
  the steps are never told apart by colour alone: each cell names its count to
  a reader, and a press names the people in one 13px line under the legend
  (in one column the line takes no room until something is pressed),
  the time first with a colon ("Tue, Dec 15, 10:00 AM: Sam, Dana free."). One tab stop; the arrows move. More than seven days
  page by week: the page follows the best time chosen, and turning it leaves a
  pressed cell behind. A best time's count reads "All 4 answers free", "3 of 4
  answers free", "No one free", or with a single answer "The one answer is
  free"; the grid's slots are said as the maker says them ("1 hr slots").
- **Pick** is the small dialog titled with the meeting's time, its one line
  saying what goes and its button saying the same, both from the people it
  invites (none ticked: "Adds the meeting to your calendar" and Add to
  calendar), and so is the toast after it ("Adding …", "Sending invites: …",
  "Moving …" then "Moved …"). A second pick moves the meeting, in a booking's
  Move's shape: the line under the title says where it is now ("From Tue, Dec
  15, 11:00 to 11:30 AM"), the press is Move the meeting, and one 12px muted
  line over the footer says who the calendar tells: everyone invited, "the 2
  guests you removed" by a cleared tick too, or "No one is invited, so no one
  is told."; a meeting not on the calendar yet tells no one of a move ("Not
  on the calendar yet. Invites will use this time.", the press a first
  pick's, Send invites or Add to calendar), while a move that still waits
  stays a move in every word; the line is not drawn until LifeOS has said
  where the meeting's last calendar change stands, and while the calendar is
  writing it the line says so and the press is off; a
  poll open again adds "The poll closes again."; on the meeting's own time
  that line is the reason the press is off, muted, never an error's red, and
  the From line is left out. A move shows no invitation, since it changes the
  time and the guests alone. The title's span never breaks inside a
  time: narrow, it breaks after the day. Starts where the
  run is longer than the meeting, a days poll's start (All day on Google), a
  weekly poll's Day (the one meeting's date); Invite, a 32px row a person with
  a checkbox and where they stand at the end at the time chosen, not across
  the whole best time, each tick by default from that same time (a tick he
  changed stays his whatever start he chooses; a move keeps the people the
  meeting already invites) (`warning` for a must-attend person who can't); an address not confirmed is muted and off, its name over
  "says they are …" whole; the invitation as it will go (a Google Meet or a
  Teams link named as made with the meeting, and the toast says so of any
  meeting the calendar made without the link asked for) on
  the `card` fill (his title, his whole note with its line breaks, where, the
  calendar); with no calendar the line under the title says nothing it cannot
  do and the press stays off beside its reason; Send invites.
- **The page maker** is the poll maker's sheet and grammar: what (Title,
  Address as an input group whose prefix is the host and `/b/`, Note),
  Lengths (one hairline-ruled box, a row a length, its length and place
  wrapping over its questions on a 12px muted line, with its Edit, then Add a
  length), Open
  hours (a segmented choice, the job's or this page's own, over one 13px line
  of the hours, broken only at a comma, with a secondary Edit, then the rules
  three to a row), Busy when (switch rows, each its 13px label over a 12px
  muted line where one helps), When someone books (the mode as a segmented
  choice, the calendar with Purdue's 12px muted line, then two to a row,
  stacked under 26rem; Mails this page sends with Read when a mail goes),
  Before they book. The address's prefix stands behind a hairline, never read
  as the field's placeholder. The hours are the small form dialog: a row a
  weekday, its switch, its spans as two time fields with "to", a ghost plus
  for a second span, Closed muted when off; under 24rem the times go on a
  line of their own under the weekday.
- **A page's screen** is the list's 720px column. The header holds Publish…
  for a draft, else Taking bookings as a 12px muted label with its switch (at
  every width: the switch stops a live page), Share (its icon alone under
  32rem) and More. A page with no bookings is its `Empty` with no verb: the
  header holds the one. The body: a paused page's one 13px muted line, then
  sections under the 12px medium muted heading: requests ("1 request"), each
  day ("Today", then the date), and "Over or fell through". A row is 44px: the
  time in a 112px 12px muted tabular column (80px under 26rem; the day over it
  where no heading says it), the name in 13px, an address not confirmed on a
  12px muted line under it, then one 12px line that wraps, whole, rather than
  cut, in `warning` when it waits on him or on the calendar (a write that
  waits or was refused says LifeOS's reason, lower-cased after the colon, no
  stop); a request's Decline (ghost) and Approve (secondary), or a stuck
  write's ghost Retry, stand at its end and go under its words when the row is
  narrow.
- **A booking** is the right side sheet: the name as its title over the day
  and span, then one 13px line of state with the length muted (in `warning`
  "Held, not on the calendar yet" while the calendar write waits or was
  refused, "Booked, clashes now" on a clash), then parts 24px
  apart, each a 12px medium muted name over what it says: Where (a link-styled
  Join beside the place), Who ("says they are …" muted, Link and Invite as
  secondary `sm` presses; another job's contact a 12px muted line with a ghost
  Add to this job), What they answered (a label over each answer, as text),
  Calendar (its words, `warning` when it waits, was refused or clashes, with
  Retry, or on a clash the attendee's answer and then Keep it alone: the
  footer's Cancel booking is the one cancel), What happened (the day in a
  column of its own, said only where it changes, then each event's own time,
  then the event). A line with its
  press (Add to this job, Open) keeps its words whole: where both do not fit,
  the press goes under them, at the end. A request's footer is Decline at its
  start and Approve; a booking that holds a time has a destructive ghost Cancel
  booking at its start, then a secondary Move… and Done. Cancel booking asks
  in the house confirm: the title names whose booking, the body what goes and
  who is told (a meeting on the calendar comes off it; one that never reached
  it is a held time released, which the calendar tells no one), and its
  dismiss reads Keep booking, never a second "Cancel".
- **Move** is Pick's small dialog: the new time as its title, "From" and the
  old time under it, Day and Starts as two selects in a row, one 12px muted
  line of who the move tells, then Cancel and Move. A taken time is the red
  line with the next three open times as secondary `xs` presses under it (the
  times alone when they share a day, the line naming it once), and Move stays
  off while the time refused is the one chosen; the calendar writing the
  meeting that moment is one amber line, a wait and not a fault; nothing open
  is one 13px muted line, and Move stays off.
- **Share a page** is Share's dialog with the page's address and then each
  length's own under "Straight to one length", each the same address row; A
  link for one person is a row with a secondary Make…, which turns the dialog
  to its one field and, once made, the address row with "Shown this once".
- **Mails this page sends** is the small dialog: each mail's name in 13px
  medium over when it goes, its subject and body on the `muted` fill as the
  visitor reads them, then one 12px muted line: "Your calendar sends invites,
  updates and cancellations."
- **The held card** (`meet.publish` in the Outbox) is the host's words in
  14px on 22px lines, a fact a line 6px apart, in the host's order, speaking
  to him ("only times you are free"), never naming the thing again under its
  heading and never promising a calendar write done, nor a mail that will not
  go: the definition grid the task sheet and Routines use, each line's own
  name muted in its column with no colon ("Length", "Address"), its words on
  their own edge 16px on and opening as a sentence ("Guests book right
  away."), an address or a calendar's mail as written, a second line of the same name (two lengths) with
  its name cell empty and a sentence with none,
  every line of words ending in a stop, a length a line, a question under
  the gate's or the length's words that ask it, its number on their edge
  and its wrap hung 16px in, and saying required or optional, the address without its scheme,
  as Share draws it, the calendar as saved ("Calendar: esports@example.com", or
  "Calendar: none chosen. A booking makes no meeting.", and then no line
  promises a calendar's write or its mail), each line wrapping evenly (`text-pretty`) and anywhere
  when it must, a note's line breaks kept, a number's "-minute" with a
  non-breaking hyphen and a time on one line with its unit ("12 hr", "1 hr 30 min"), every length in Work's one form (`durationOf`).
  Above it the Outbox draws the kind's one sentence, which says only what
  Publish does ("Opens the poll's link to visitors.", `publishEffect`): who
  may answer, what mail goes and whether a booking waits for him are the
  words' own lines. Nothing else.
- **Today** gives Scheduling a section of its own while something waits:
  his page's or poll's title over one 12px line of what waits ("A request
  waits for you", "Everyone has answered", "Not on the calendar yet"), the
  time LifeOS words after the title in the row's time column, short enough
  for its 80px ("2:00 PM", "Tue 2:00 PM", "Dec 22";
  a poll's, its last answer), with Decline and Approve, or Retry, as the row's
  verbs, Approve on the edge as on the page. Those verbs act on that time:
  while they show, where the time stood, it stays readable at the second
  line's end, in full ("Dec 22, 2:00 PM" past a week; `actsOn`), so two
  requests for one page read apart at the press; at rest it is said once, in
  its column. A reader hears the same full time as the row's description and
  each verb's ("Approve", described "Dec 8, 10:00 AM"), never the column's
  date alone. No glyph leads.
- **A meeting's prep page** shows "From <title>" in the page's section
  grammar after last time's: "Booked by <name>" first, over their address
  (or "says they are …") as its 12px muted line, then each answer a 12px
  muted label over its 13px text, the heading the way back to the booking
  or poll. Under the time line, 12px down, the call's Join (secondary
  `sm`, named for its kind) with a ghost icon Copy link; with no link yet,
  one 12px muted line in the booking sheet's words.
- **A person's page** in People ends with "Meetings set up" in its row
  grammar (the title over where it stands, the time at the end), and a
  contact meet made says "Added from <title>, <date>" as one 12px muted line
  under their addresses. Its header gains More: Merge into… (the small form
  dialog, one combobox of the job's people) and Remove… (the house confirm).
- **Motion** is the house's: the sheets, the dialogs, the menus and the toast.
  Nothing in the lists, the month or the grid moves.

#### The public meeting pages

What a stranger sees at meet.landonhale.com when he sends a poll or a
booking page: `src/hosted/meet`, one hosted entry on the app's own tokens
and parts, its three parts lazy (a poll at `/p/<id>`, a booking page at
`/b/<slug>`, a booking's details at `/d/<id>`). Unlike the app's window the
page scrolls as a document, so the day row and the foot stick and a phone's
address bar folds away, and its words select. It follows the visitor's
system theme, live. Its first load (the HTML, what it names, their static
imports and scheme.js) holds to 200 KiB gzip (`scripts/hostedBudget.test.ts`).

- **The frame.** One column: a form's 480px measure, or for the grid the
  1024px one, which from 768px sets the words in a 296px side, sticky, and
  the grid beside them 48px off. Who is asking leads: his 40px face (his
  picture, else his initials), his name 14/20 medium, the job's name 13/20
  muted under it; then the title 18/26 semibold at -0.01em, 20px down, his
  note 14/22 muted at 60ch, and the facts as one 13/20 line of 14px muted
  glyphs 6px from their words, 16px apart ("30 min", "Google Meet",
  "Closes Fri Dec 11"; a day in a fact is "Mon Dec 14", its year only when
  it is more than 11 months off). His Preview (`#t=` in the address) draws one 32px
  `card` line over everything, 12px muted: "Preview: nothing you do here is
  real". A page that opens nothing, that ended or that did not load is the
  page's one `Empty`, its line at the measure it is given (no balancing
  break): "There is no poll here", "This poll is closed.", "This page cannot
  be reached right now" ("Check your connection, or try again in a minute.")
  with Retry. A removed answer keeps the poll's face and title, "Your answer
  is removed." and Answer again under them. A closed or picked poll opened
  by the visitor's own link keeps the grid's frame, its words at the side
  and their answer beside them, read only, so the bones that stood for it
  are its own shape.
- **Sizes.** Under a mouse a field is 36px with 14px words and a press 36px;
  on touch (`pointer: coarse`) every control is 44px tall and every field's
  words 16px, so iOS never zooms (`FIELD` and `BIG` in meet/frame.tsx): the
  radios of a choice, the zone picker and its rows, the brush, the Mine and
  Everyone switch, the week arrows, Done. A link in a quiet line
  (`InlinePress`) answers over 44px of height under a finger, its look
  unchanged. A field's edge and a time's outline are `--meet-edge`, the
  foreground over the page at 44% (3.3:1 in both themes), not the app's
  quieter `input`: a stranger must see where to type and what to press.
- **The stylesheet** is checked before the page draws (meet/styles.ts): the
  entry reads its mark (`--meet-css` on :root) and, absent, asks for it once
  more past any cache, waiting up to 8 s; still absent, the page is one line,
  "This page did not load properly.", and a 44px Reload, in inline styles and
  the system's colours, never a page with its styles half missing.
- **The gate**, never called signing in: a label 14/20 medium 6px over its
  field, "Optional" 13px muted beside a label he did not require, never a
  star on the ones he did. A gate held to one domain writes it in the field,
  muted, right after the typed words, which start where every field's do and
  never jump when an "@" or a whole address arrives; a reader hears the rule
  ("An address at purdue.edu. The part before the @ is enough."). Held to
  several, it says so under the field. A choice's first radio sits as close
  to its label as a field does (pulled up 12px on touch). A field's error is one 13/20 red
  line under it, wired to it, and the focus lands on the first; a refusal
  that names no field is the same line over Continue. Continue is the
  primary press, the column's width; under it, 16px down, one 12/18 muted
  line on who sees the answers and how long they are kept.
- **The code step**: "Enter the 6-digit code for …" (true before its mail
  has left as after) over one 56px field,
  its digits 24px tabular at 0.3em, that takes a paste and the phone's
  offer; "No mail yet? Send it again, or use another address." with a
  30-second wait counted in its place; a wrong code is one red line with the
  tries left; an expired or a locked one holds the field, takes Continue away
  and puts both ways on in its line ("Too many wrong codes. Send a new one in
  0:30, or use another address.", the countdown kept whole). A code that
  cannot be sent says so ("We can't send a code to … right now.") over two
  presses, Try again and Use another address. A slow code says what going on
  costs before the press: "The code is taking a while. If you go on without
  it, no invitation is mailed to you." over Go on without the code, a
  secondary press the column's width. His Preview mails nothing: "Enter the
  preview code: 418203", no word of a mail. An address that could not be
  confirmed is said once in the side, quietly, with what it means: no
  invitation is mailed to it.
- **The grid** (paint the week): a column a day, a tile a slot, 24px under a
  mouse and 32px on touch, 4px between columns, 2px between tiles and 6px
  above an hour, labelled in a 36px gutter by 11px muted tabular hours. Seven
  days fit a 390px phone at 42px a column; a column is at most 6rem. Over the
  day row the days a page covers, 13/20 medium, where the columns start ("Dec
  14 to 20", so the month is always named); a longer poll pages by week with
  two arrows together at that line's end and never scrolls sideways. The
  range rides with the day row, which is sticky: the weekday 11px muted over
  the date 14/20 medium. A tile is `muted` unpainted, `primary` free and
  `primary` at 40% over the page if needed; a time he does not offer is a
  hairline box with a quiet 135° hatch of `border`; the time he picked, on a
  visitor's own answer, is ringed inside the tile (2px of `accent`, a hair of
  the page between it and the fill) with a check in its middle. A weekly
  poll's weekdays, with no date under them, take the date's 14/20 medium. A
  days poll is its weeks across the pane's width, a row a week, each day a
  36px circle (44px on touch) centred in its column holding its number, the
  opening month in the gutter, a later month's first day naming its month
  11px over its number, out of the number's line so it sits level with its
  neighbours, the days not offered a muted number with no fill. The brush is a radio group drawn as
  one segmented row on `muted`, the chosen segment on `background` (the
  radios' dots kept for readers and keys, unseen), Free and If needed each
  its 16 by 12px swatch and its word; Mine and Everyone is the segmented
  `Tabs`, its pill gliding. On a phone the zone picker and that switch (or
  "3 others have answered") share one row so the grid starts high; in a
  desktop's side the switch goes under his zone, so the zone's name is never
  cut. "Tap a time, or hold and drag across several." stands until the first
  stroke ends.
- **Everyone's answers** lie on the same tiles as the neutral series' ramp:
  the foreground over the page in five shades, 20%, 31%, 42%, 56% and 70%,
  the first apart from an empty tile in both themes and the steps spread so
  everyone free is always the darkest; a date's number takes the
  foreground's ink on the first three and the page's on the last two, 4.5:1
  on each in both themes. A legend says "0" to "6 free" over the drawn
  shades; a press rings the tile inside, as the picked time is, and names
  who is free there in one 13/20 line, the time in medium foreground, a dot,
  then the names in muted (names only, "you" among them, a name never
  split); on a phone that line rides with the day row, two lines held for it;
  with names off there is no ramp, only "3 others have answered". A shade is
  never told by colour alone: each tile's name holds its count.
- **The paint's motion.** Nothing transitions on a tile under the finger. A
  finger held 140ms paints (one that moves 10px first scrolls); its first
  tile dips once, `scale 0.86 → 1` over `--dur-base` on `--ease-out`, with an
  8ms buzz where the phone has one. A mouse paints at once. Hover tints a
  tile only under a fine pointer. Sent is the page's one authored moment, on
  arrival only: the tick's disc settles from 0.9 over `--dur-slow`, its mark
  draws over 320ms (`--dur-tick`), the words rise 6px behind it each
  `--stagger-step` apart, on the page from the first frame (they move; they
  never fade in). Reduced motion keeps the disc's fade and colour and drops
  the dip, the settle, the draw and the rise.
- **The foot**, sticky on the page's bottom edge over a hairline: the
  answer's state, 13/20 muted ("Saving" with the spinner, "Saved" with a
  check, "Not saved yet. Trying again." in red), said once in a polite region
  per save, then Done, the primary press; on a phone the state at the
  foot's start, on a desktop beside Done at its end, 12px before it.
- **Time.** Every time is the visitor's, on their 12 or 24 hour habit, their
  zone found and changed in one picker under the facts, his named under it
  in 13/20 muted ("Landon is on Central Time, an hour behind."); a weekly
  poll whose two places change clocks on different days adds that its times
  are the coming week's and move by an hour when only one of them does. A
  zone the data names by its country is named by its city, as the others are
  ("London Time"). A day heading is the visitor's own day; a wall time a
  fall-back night repeats carries its zone's short name ("1 AM CDT"). A
  picked time reads in a sentence's long form with its zone, the time in
  medium ("Landon picked Tuesday, December 15, 11:00 to 11:30 AM Eastern
  Time."), and a read-only answer names its fills 16px after its heading, on its line (the
  brush's swatches, Free and If needed, for the kinds it holds).
- **Sent** says what comes next: the invitation's address when it was
  confirmed, else "this page shows it. To come back to it, keep its link.",
  and then Copy the link is the first press, Change my times beside it.
- **Loading** is the page drawn from a sample as bones (`PageBones`, and the
  grid's own drawing from `SAMPLE_GRID`), never a spinner in the middle.
- **A booking page** (`/b/<slug>`) leads as a poll does: his face, the title,
  the note and the facts. With several lengths the choice comes first, a
  list under "Choose a length" (13/20 muted): one 56px row a length, its
  length 15/22 medium over its place 13/20 muted, a chevron at its end,
  hairlines between; a chosen length's address is `/b/<slug>/<length>` and
  "‹ Choose another length" goes back, both keeping `?t=`: a step back is a
  muted ghost `sm` press, chevron first, pulled in by its own padding so the
  chevron keeps the column's edge, 44px on touch (Move's "‹ Your booking" is
  the same press), never the loudest thing on the page. A paused or ended
  page keeps its title and says so in one line ("This booking page is
  paused."), as a closed poll does; an address that holds none is "There is
  no booking page here". A personal link (`#i=`) enters with no gate; a used
  one shows the gate with one quiet line over it ("This personal link was
  already used. Fill in the few lines below to book.").
- **The next open times** are the page: the soonest days' times, each day
  under the visitor's own heading (14/20 semibold, "Tomorrow" 12px muted
  beside it), its times as 44px outline presses three a row on a phone and
  four on a desktop, where the words keep the 296px side, sticky. Over them
  a sticky week strip: two arrows and seven days, each the weekday's letter
  11px muted over the date 15/22, a 4px dot under a day that has a time
  (weight and colour are never the only sign), the day the list is on in
  `muted` (48px at most, so on a desktop it is a pill, not a slab). A day
  or a week pressed is said in one 13/20 line under the strip by what the
  service has answered for (the table below): a day or week with
  a time is shown with no line; one answered and empty says so with the day
  shown in its place, so the strip's mark moving makes sense ("Nothing is
  open on Sunday, December 6. Showing Wednesday, December 9."), its first
  time said to a reader; going back past an empty week goes to the closest
  earlier day with a time, never forward again. The line belongs to the day
  the strip marks, or to the week it shows when it names no day, and goes
  when the strip leaves it, a day with times is pressed, a time is pressed
  (and with it any check it waits on) or the zone changes, which starts the
  strip again; the strip does not follow the days a reveal's own scroll
  passes, nor, once a later press leaves a line bound to a week, that
  scroll's landing. A read the line speaks of turns the foot's 14px spinner
  before it; a failure is red, its Try again as it is, and the focus waits
  on the line while Try again's read runs, then goes to the time found or
  back to Try again. More days load as the list nears its end, or on Later
  times; the foot says how far they reach, through the last day the reads
  covered whole (they end partway through a day, so "through" never names
  that one), the date kept whole, with Look further. A read the foot starts
  keeps the focus: on its words while it runs, then the first time it found
  or the foot's press after it. With nothing open at all there is
  no strip: the page's one `Empty`, "Nothing is open in the next 31 days",
  Look further its press, set at the column's start. While it works the
  card stays and its press turns in place ("Looking further"), the focus
  kept on it; a Look further that failed says why in red there, its press
  Try again; times found take the card's place, the strip going to their
  first day and marking it, the focus on the first time. When the first
  times fail to load, "The open times did not load" keeps its card while
  Retry works, the press turning in place ("Retrying"). `?t=` opens on that
  time with its sheet raised, the time and its day's heading brought up
  clear of it under the strip on a phone
  (the ranges up to it read, past a quiet month too, a year at the most), or
  names it over the list, 16px above the first day ("Monday, December 7 at
  10:30 AM is no longer open.", its year when it is more than 11 months off). A time the service calls
  taken leaves the list at once. On a phone a time pressed low on the
  screen is first brought up under the strip, so the sheet never covers it.

  **The week strip's states.** A date is answered from today to the day the
  loaded times end in (that day not whole); "nothing open" is said, in words
  or in a day's reader name, of answered dates alone. The Move list's strip
  is the same.

  | A pressed day or week | The line under the strip | A day's reader name |
  | --- | --- | --- |
  | Answered, with times | none; the list goes to its first day | "Tuesday, January 12" |
  | Answered and empty | "Nothing is open on Tuesday, December 15. Showing Wednesday, December 16." (a week: "Nothing is open in the week of December 20. …"); with nothing later loaded, "… Looking further." with the spinner until the read lands, then the day found or "…, nor after it through Friday, February 12." | "Tuesday, December 15, nothing open" |
  | Not yet answered | "Checking the week of January 17…" with the spinner while it is read; then the row its answer puts it in | "Monday, January 18" |
  | The read failed | "Couldn’t check the week of January 17." in red, then Try again (answered and empty: "… Later times did not load."); the list's foot holds back its own failure line | "Monday, January 18" |

- **The confirm sheet**: a press on a time fills it with `primary` and
  raises the sheet, which holds the time for five minutes. On a phone it is
  the kit's bottom sheet, seated 12px in from the edges; on a desktop the
  kit's dialog, `sm`, in the middle. Either takes the focus itself, so no
  field raises a phone's keyboard over it or draws a ring away from Book.
  Book keeps the focus while it works (busy, still focusable), and a state
  that takes the press away (a time just taken, a hold run out) gives the
  focus back to the sheet, whose title names it.
  It reads top down: the day as its title
  (18/26 semibold), the time 15/22 with the zone muted, his clock 13/20
  muted when it differs, the place (the span already says the length),
  "Booking as" the visitor, the length's own questions (no resize grip),
  then one 13/20 line on the hold ("Held for you until 3:05 PM.", with the
  zone's short name when the list is read in a zone not the phone's) or
  what became of it, and
  Back with the primary press the rest of the row. The one way out is
  Back in every state. Book turns to its spinner and "Booking" in the same
  button at the same width. A time just taken is its title alone over the
  next three as 56px presses, the time over its day ("Mon Dec 7"), and Back;
  a hold that ran out says it may still be open and offers to hold it
  again; too many held, or a hold refused, leaves the time, its place and
  the red line ("Too many times are held right now. Try again in a few
  minutes."), no field to fill, and Back an outline press across the row.
  Closing lets the hold go; leaving while Book is in flight does not.
  Moving a booking uses the same sheet, "Move here", with no hold and its
  line, saying what it leaves instead ("Moving from Thu Dec 10, 12:30 PM").
  Its list names its zone as the booking page's does: the zone picker and
  his line under "Intro call is booked for Thursday, December 10, 12:30 to
  1:00 PM."
- **A booking's page** (`/d/<id>#k=<key>`, the key in the fragment alone):
  under his face a 40px glyph, then the state as the title (18/26 semibold)
  and one 14/22 muted line under it: "You’re booked" with a tick in a
  `primary` disc (while the calendar is pending, "The calendar invitation
  hasn’t been sent yet.", or for a meeting already in the calendar whose
  change is being written, `onCalendar`, "The invitation hasn’t been
  updated yet. Use the time shown here.", "the new time" after a move: the
  update may fail, and a copy added by hand never changes; after a move the
  page asks again until the update is written), "Booking your time" with a spinner on `muted`, "Requested"
  with an hourglass on `muted` ("Landon confirms or declines. You'll hear by
  mail at …, and on this page."); his Preview says "Preview: no calendar was
  written and no mail was sent."; a declined, lapsed, taken or cancelled one
  has no glyph and no line, its title saying it all, and a taken one, read
  from a saved link, is "That time is no longer open". Under a hairline an
  88px term column, What, When and Where (who it is with leads the page, so
  it is not said again): the meeting's name, the time in the visitor's clock
  with his under it ("for Landon, Central Time" kept whole), the meeting's
  link as a real link once made ("No join link yet. Check this page again,
  or ask Landon for the link." before, since a pending write may fail; a
  request's "The link will appear here if Landon approves."; a Preview's
  none), who calls whom on a phone (the number in the invitation once one
  went, else from him). A request that came
  to nothing names its time
  "Asked for", a cancelled meeting "When". A taken one then lists "The next
  open times" under its own label. While the calendar is still written the
  page shows these alone; the presses come with the answer. Then the presses: on a desktop
  Add to calendar (a secondary
  press whose menu offers the .ics, Google and Outlook) with Reschedule and
  Cancel as ghost presses beside it (a request, with no Add to calendar,
  pulls its first ghost in by its own padding); on a phone Add to calendar
  across the
  column, its menu the press's width, and the two changes as outline presses
  side by side under it. Two 13/20 muted lines close it: his change rule in
  a sentence ("You can reschedule or cancel until Thursday, December 10 at
  12:30 AM.", a month kept with its day and an hour with its AM; past it
  "Changes were possible until …. To change it now, reply to the
  invitation.", or "ask Landon directly." where none was mailed; a booking
  just made past its rule says "This booking can no longer be changed
  here." instead) and "To
  come back to this page, keep its link." with Copy the link inline. Cancel
  asks once in the kit's alert dialog ("Landon will be told."); while the
  calendar is still writing the meeting it says "Cancelling this meeting"
  and "One moment: the calendar is still writing this meeting." and tries
  again by itself. Keep it stays live: between tries it ends them; pressed
  while a try is in flight, that try's answer decides, so the answer is what
  the visitor reads. An open dialog outlives the change rule passing under
  it, its answer read there; the rule takes the presses from new attempts. A
  move's "Moved to Monday, December 7 at 11:30 AM Central Time." names the
  zone the time was picked in and stands only while the meeting is on. A
  move or a cancel the service accepted shows at once (the new time, his
  rule counted back from it, a written calendar now updating; or "You
  cancelled this meeting") while the booking is read again in place; a
  read that fails keeps it, with "Couldn’t load the latest details." in red
  and Try again, whose read turns "Loading the latest details…" with the
  focus on that line. After a change the focus goes to the title; Move
  opens with it on "Pick a new time", and "‹ Your booking" returns it to
  Reschedule. The rule passing under a focused press moves the focus to the
  rule's words. Move reads the rule against the same moving clock: past
  it, the list gives way to "Changes were possible until …." and how to
  change it now, an open sheet staying through its request. A booking whose
  link opens nothing says to open the whole link, then to ask the person
  booked with. Reschedule's list loads as the booking page's does, bones
  then the list, Retry on a failure.
- **A day in words** takes two forms on these pages: "Mon Dec 14" in a
  press, a fact or a chip, and "Monday, December 14" in a heading or a
  sentence.
- **The booking's three moments.** The press: a time scales to 0.97 on
  `:active` over `--dur-fast`, its fill changing with it (none under
  reduced motion). The sheet: it rises its own height and 12px from below
  the edge on `--ease-drawer` over `--dur-drawer`, and leaves the same way
  quicker on `--ease-exit`; the dialog keeps the kit's fade and scale. The
  booking: arriving from Book, the page asks each second for up to 12 s
  while the calendar is written, then plays Sent's moment once for a booking
  that went through (a request has its hourglass and no moment), the tick's
  disc settling, its mark drawing over `--dur-tick`, the words rising 6px
  behind it, on the page from the first frame; never on a reload. Reduced
  motion keeps the disc's fade.

## Scrolling

Every scroller is a native element with `overflow-*-auto`, and one rule in
`index.css` draws its bar on every platform: an invisible track and a 6px
pill on `--scrollbar-thumb` in a 10px strip. The pill hides at rest and
shows while the pointer is over the scroller or while it scrolls
(`lib/scrollActivity.ts` marks a scrolling element `data-scrolling` and
clears it `SCROLL_IDLE_MS` after the last scroll); Chromium cannot fade a
scrollbar, so it shows and hides at once. There is no scroll-area component.
While a scroller scrolls its children take no pointer (`data-scroll-quiet`,
cleared `SCROLL_QUIET_MS` after the last scroll, when the pointer moves or
on a press, never set while a button is held), so rows sliding under a
still pointer show no hover and start no hover transition. Restoring a
transcript or workspace column's place leaves both scroll marks alone.

A rounded scroller sets `--scrollbar-inset` to its radius
(`[--scrollbar-inset:var(--radius-xl)]` on a menu), so the pill never runs
into a clipped corner. One region has one scroller: a dialog scrolls its
body or its list, never both (the Modal body is a flex column, so a list
marked `min-h-0` shrinks under its cap first); the only nested scroller is
a bounded log or code console. A vertical list says `overflow-x-hidden`
beside `overflow-y-auto`, so a 1px overhang never raises a sideways bar; a
horizontal bar appears only where content overflows.
`lib/scrollerGuard.test.ts` checks each renderer class string and refuses
`overflow-y-auto` without `overflow-x-hidden` or `overflow-x-auto`; there
are no exceptions. A pure text region
(notes, a log, the preamble preview) takes `tabIndex={0}` and the focus
ring (`focus-ring`), so the keyboard reaches it. Where a first overflow must not shift
the content (the transcript, the pages) the scroller reserves its strip
with `scrollbar-gutter: stable`. Nothing sets `scrollbar-color` or
`scrollbar-width` but `.scrollbar-none` (tab strips scrolled by wheel):
either one makes Chromium drop the rule. Monaco and xterm draw their own
bars and take the same tokens through their themes, the same sizes through
their options and `index.css`.

## Iconography

`@renderer/chrome/icons` (Hugeicons under lucide names), 16px in rows and
buttons, 14px in dense chrome, 12px as a mark beside text, 1.5px stroke,
`currentColor`. The stroke is the icons' default (`ICON_STROKE`, held to
this line by chrome/icons.test.ts), so no call site writes 1.5; a glyph that
reads too thin takes the next size up, never a heavier stroke. No icon takes a
`strokeWidth` prop outside chrome/icons and the charts (the same test refuses one). An icon never carries meaning alone where a word fits; a
tool row in the transcript keeps its tool icon beside its humanized verb.
Four glyphs carry colour: a host's mark, in its computer's colour (below), `StatusMark`'s, for a state, the type glyph
(`TypeGlyph`), in its type's tint ("Type tints"), and a file's kind glyph
(`KindGlyph`), in its kind's tint ("File kind tints"), in the Files place's
rows, tiles and file headers and on a template's tile only; every canvas tab row draws it muted, so no
thread's canvas changes. Every other glyph is
uncoloured: a subagent's role glyph (`AGENT_GLYPHS`), a tool's.
A host's glyph is not an icon: it is the computer's mark (`HostMarkGlyph`,
chrome/HostGlyph.tsx; docs/agents/several-computers.md "Marks"), the symbol
he picked or its platform's icon, in the computer's colour, as a workspace's
glyph is drawn; 12px on a row, the name on hover, drawn only with two or more
hosts. Until he picks a symbol, two computers of one platform share an icon and
differ by colour, up to eight of them; once he picks one, the symbol tells them apart.
A workspace's glyph is not an icon: `WorkspaceGlyph` (chrome/WorkspaceGlyph.tsx)
draws the person's logo, the repo's icon or the mascot in the workspace's own
colour, 16px in a rail row and 14px beside text, an image on the 4px radius,
never tinted by state; it is the one drawing of it in the rail, Search,
Inbox, Notes and the folder picker.

Work's glyphs live in a second catalog, `src/renderer/src/work/icons.tsx`,
made with the chrome's own wrapper, so the stroke is the same 1.5px; it
rides Work's lazy chunks. chrome/icons.test.ts allows the deep Hugeicons
imports in those two files alone. A glyph both need (Bold, Italic, Underline
and Link, for a format row outside Work) is the same catalog glyph in each,
held equal by that test.

Provider marks may share an asset (Muse Code uses Meta's). `chrome/icons.test.ts`
checks that every `HARNESS_ICONS` entry names an asset in `assets/providers`,
every asset is used, and Meta's is present.

## Loading and empty states

A surface that waits shows its own screen drawn as bones when the wait is a
load, and a `Spinner` with a word ("Loading…", "Starting…") when it is an
action. The bones are the screen itself, laid out unseen from a sample by
Skullet, which draws one bone for each line of text, glyph and block: a bar
from a line's cap height to its baseline, a block at a glyph's, a picture's
or a field's own box, on the `skeleton` fill. No bone is drawn by hand, so a
skeleton cannot drift from the screen it stands for. One sweep crosses every
bone in the window (`skeleton-sheen`). Each part of a screen with a read of
its own is a region (`Region`, `Loaded`; `Bones` for a wait with no content
of its own; components/bones.tsx): its bones wait 150ms before they show, at
its first wait and at every wait after, so a read that answers sooner shows
none; when the read answers, the content
comes in over the bones, rows in window order, each bone leaving as its row
arrives, while the regions still waiting go on sweeping. Nothing waits for
the slowest read. Content that lands while he types or scrolls, in a hidden
window, or with motion reduced lands at once. A picture, a chart or a frame
on its way, which has no words to measure, is one `Bone`. Bones on paper
(a PDF's page, a slide not yet drawn) are the paper's ink at 8%, the same in
both themes, as the paper is (`on="paper"`). An editor's waits (its code,
its read, a document's live copy, a fetched file's bytes) are one drawing of
its own shape, a sheet's grid, a deck's stage and strip, a PDF's page, a
document's paragraphs in its own column, so its bones hold still from the
first wait to the last and its content lands on them with nothing moved
(the kind's `bones`, docs/agents/loading-bones.md "The editors"); the
guest's page draws the same bones in its HTML, before any script. The rules and the
recipe are docs/agents/loading-bones.md; `lib/bonesGuard.test.ts` refuses a
skeleton drawn any other way. A button uses `BusyLabel` to reserve both states
at rest, and the button clicked is the one that spins (a footer's Clear or
Remove override spins itself while the confirm only waits); its spinner is hidden from assistive tech so the verb stays its
name. `lib/busyLabelGuard.test.ts` refuses a bare Spinner in Button or
AlertDialogAction children, including a primitive's render slot. An icon
button keeps its name on the button and uses an empty BusyLabel for its
busy glyph. A list with nothing in it shows one `Empty`: a title,
one line, at most one action; never an illustration or a dashed box. A
list the person narrowed (a typed filter, the filter menu) says so in that
line and offers Clear filters as its action. A
section of a settings page with nothing in it shows one muted line in a
row's place (`PageEmpty`), never `Empty`: the section's heading is already
the title. A section's failure that no row owns is one red line in the same
place (`PageError`); an error a row owns is that row's red line. A
new thread (a draft) shows the composer and nothing else, and so does a
project with no thread on screen: its draft, the composer alone, with no
chip, badge or heading for it; a thread its host holds with no rows shows
the composer under one muted line (the host's failure summary, else "No
messages yet"), never the new-thread screen; a Work thread's sits beside its
open items. Inside a picker
or menu, no match is one muted row, never `Empty`. A lazy surface falls back
to a `SurfaceSkeleton` kind (the surface's frame drawn from sample words,
since its own pieces are in the chunk still on its way), and a wait with
no shape is `LoadingLine` (both in surfaces/SurfaceSkeleton.tsx, beside
`EmptyState`): a list, a card or a picture, however small, waits as its
shape in bones (lib/bonesGuard.test.ts refuses a spinner as a lazy
surface's fallback). Text that is being produced shimmers (`WorkingText`)
and bones sweep; nothing else does.

No control is offered that its host can only refuse. While a host's link is
not open (past the 1.5 s grace, counted from the drop, not from a control's
mount) the presses that go to it are held: disabled in place, their tooltip
the link's words (`useHostHeld`; `hostsHeld` for a menu and an approval
toast, which read again when the grace ends; `HeldTip`; a menu row's `reason`), and no
new line where the line over the composer already says why (the Changes
section adds no words). A key that may not use a press does not get it: the
control is not drawn (`useLinkMay`, `THREAD_MENU_METHODS`), or, where the
place would be empty and he must know why, it says who can ("Send from a
computer that manages the box", "Answer from a computer that manages the
box", in an approval's pair's place, where it wraps rather than cuts the
host's name, and a question's Skip and Continue,
whose set keeps Back and Next so each question can be read); the composer's refusal rides Send's tooltip as well, so it stands once typed words hide the field's. A press
that acts in this window alone (a draft's permission mode, Cut, Start pass, which only arms the composer) is never
held. The window's own rows (Open, Pin, Reveal, Copy path, the order) stay.
`lib/docketAsksGuard.test.ts` lists every such control with its renders for a
read key and for a link that is down. A link's state is worded once,
`linkWords` (lib/connection/degraded.ts): "Reconnecting to the box in 5 s"
(the seconds only on the line over the composer, which alone ticks),
"Connecting to the box…", "The box is offline", "This computer is offline",
"The box is not the host this computer paired with" (with Pair again), "The
box no longer accepts this key"; never the transport's own text. A row that
already names the host (a settings row's end) ends in the same words without the
name (`linkFact`: "No longer accepts this key", "Reconnecting…", "Offline"). The line sits
on the box row's 6px inset, its glyph on `+`'s 28px axis and its words on the
field's, wraps rather than cuts, and its Retry spins from the press until the
link moves on. A screen reader hears the line once a state, in its steady words
("Reconnecting to the box…"): the shown countdown stays out of the live region,
and Retry is its own button outside it. A failed read keeps the last good rows and says so in one red
line with Retry ("Couldn't read the changes", "The box did not answer"),
never the loading bones or an empty state standing in for it.

A LifeOS session that is down is said once on a screen, in the session's
words with the computer named (`sessionWords`), and never again by a line
of the body under it. Its one press is `downPress`'s (work/shell/lifeosDown.ts):
Retry only where LifeOS or the host did not answer, and that Retry asks the
host again (`reopenLifeos`), never a remount that reads the same session;
Sign in where it is signed out or refused, and Show the code where a sign-in
waits for his approval, each only where this window may sign that host in
(`work.lifeos.pairStart`), and each opening the sign-in dialog in place
(`useDownAction`, work/shell/DownSignIn.tsx), never a page where he presses
again; Open Settings (Settings, Work, where the switch is) for Work off only
where this window may turn Work on for that host (`work.set`); where it may
not, no press and who can, by the act ("Sign in from a computer that manages
the box", `signInElsewhere`; "Changed from…", `managedElsewhere`, for the
switch); none for a computer the host keeps LifeOS from. Every state names
the computer: "Not signed in to LifeOS on the box", "The LifeOS sign-in on
the box waits for your approval", "LifeOS did not answer the box", and "The
box did not answer" for its own silence, the session's ask as well as the
status ask. `useDownPress` decides it, `downAction` names it, one name a press on every reader, a button with no ellipsis ("Sign in", "Show the code"), a menu row with the menu's ("Sign in…"); every reader
takes it from there, the view frame's title, Connections' rows that need him,
Waiting on's days and the rail's + menu too, and Connections' LifeOS rows,
worded by the window from the state the host names, each naming its
computer once (in its line, else in its title) and LifeOS answers with Retry
for that host alone, as the sign-in row of a host that says LifeOS is unreachable has beside its Sign out; while that
host does not answer its own check, the Computers row says so with the one Retry, and its old LifeOS silence is not
drawn. On Today a job's session on another host that is down
is one line for the page a host and state, naming what every section left
out ("Refereeing's meetings, tasks and mail left out"), its Retry asking
that host alone; a section that held nothing else is left out. Review names
each host that left LifeOS out the same way, once, and says what the page does
without it once, after the last line. Every line is the host's live status's,
never a reason an older read saved (`useLiveDown`, work/shell/lifeosLive.ts):
a status that changes changes the line and its press at once, and connected
reads again: while that read is out the reader draws its own loading state
(bones, a spinner) in the line's place, never the saved cause. A session on its way is a wait with no press, one wording
everywhere: "LifeOS is still connecting on the box" (`connectingWords`). Once
the host has said so (`useHostLive`'s `waits`), the wait is said once where a
down state's line would stand (the view frame's body, a canvas body, the
first chat card, Today's LifeOS line, a held mail's note, a held calendar or
chat reply's reads, a settings section, a project sheet's fields, an open Start
places form), muted, with none of the
controls the host would refuse (a clash's ways out, a recording's Accept, an
open form's submit, which keeps his text); a status not heard yet keeps
its bones (the + menu's a muted bone row). On Today a job read through
another computer that says it is connecting is one such line for the page,
that computer named, with what it left out. A way back from a page inside a
view (Back to Agenda, Back to People, Back to Projects) needs no session and
stays through every state; the page's own controls are held. A Retry spins on
the button pressed alone, never on another
press that asks the same host, nor for a check the page ran by itself, and
the line it was pressed on stays, spinning, until the answer replaces it: a
new cause, or what was read. Bones are for a read the reader asks by itself
(another item, LifeOS back), never for his press (`useAgainKept`,
work/shell/againKept.ts, for a read that mounts afresh). Retry on "<host> is
not connected" waits for the link to try (`retryLink`). A held mail's Retry
asks the host's LifeOS status first, then the mail. A read that failed is never said
as a sign-out (Capture names this computer with Retry). A part that stands in
for what it could not read (a held act's details, a chat card, Running
late's place in a clash, the Start places dialog) draws
`DownLine`. While the session is down, no press whose dialog needs it is
offered (a view's New task, New event, Add people, a clash's Running late),
and a press made while it was on its way is dropped, never opened later by
itself. A form he has open over a view (New task, New event, Add people, a
project's settings) is the frame's, not the body's (`WorkViewModule.Kept`;
a mail chat card's Add… form is its keeper's, above the card's gate, and in
Mail's dock Mail's frame's, above the view's):
a session that drops keeps it and what he typed, says `DownLine` in it and
holds its submit until the session is back. A failed Retry
is said once, by the line, with the newest cause: a Retry the host does not
answer says "The box did not answer" in the place of LifeOS's silence, until
the host's next answer. When the session comes back every reader reads again
and drops its line with no press: a fresh answer or push that says connected
asks again for a session that is down, and Waiting on and Connections read
again; a status that goes down while Waiting on is open takes its days' row down at once, its switch kept. The sign-in dialog's code ask that fails says so in the code's place
with Retry, which asks the same computer again, and a code past its life gives
its timer's place to New code, which does the same; each keeps its row,
spinning, until the new code or cause lands; bones are for the first ask. A long computer name wraps; the red word is
never cut (`StatusMark`'s `wrap`).

## Motion values

| Surface | Enter | Exit | Reduced motion |
| --- | --- | --- | --- |
| Dialog (transitions, so a close mid-open turns back from where it is; the entry is CSS `@starting-style`) | fade + scale 0.95→1 + rise 4px, `--dur-slow` `--ease-out`; a picker opened by a key (⌘P, ⌘⇧O) appears at once | fade + scale →0.98, `--dur-fast` `--ease-exit` | fade only, `--dur-fast` |
| Sheet (transitions) | fade + slide 16px from its edge, `--dur-drawer` `--ease-drawer` | fade + slide 16px back by the same edge, `--dur-slow` | fade only, `--dur-fast` both ways |
| Popover, menu, select (transitions) | fade + scale 0.95→1 from the trigger, `--dur-base` | fade + scale →0.98, `--dur-fast` `--ease-exit` | fade only |
| Context menu (transitions) | fade at the pointer, `--dur-fast` | fade, `--dur-fast` | same |
| A send to the master with its transcript out of view (`SendWash`, One Docket's master page: the Transcript tab, or the fold control) | the press tone (foreground at 12%) at once, held for the first half of `--dur-slow` | fade over the second half, `--ease-out` | none: the working mark is the change |
| Tooltip (13px regular on 20px lines, 24px tall) | after 300ms (`TOOLTIP` in lib/ease.ts), fade + scale 0.98→1, `--dur-fast` `--ease-drawer`; neighbours in one `TooltipProvider` (a closing line's or a notice's actions, the title bar's groups, a split view's header, a rail row's hover actions) open at once within the 120ms grace, the label moving instead of reopening | fade + scale →0.98, `--dur-fast` | fade |
| Toast (sonner, on `--layer-toast`; index.css overrides its 400-500ms defaults, out-specifying its injected stylesheet) | rise and fade, `--dur-base` `--ease-out`, no height or shadow transition | fade, `--dur-fast` `--ease-exit` | fade, `--dur-fast` |
| Right panel (a toggle in place; the thread takes its width at once, so no frame lays out the transcript) | slides in from the row's right edge (`translate-x-full`→0) and fades, `--dur-slow` `--ease-out`; mounted open (a tab switch, a launch) it is just there; a section's body fades `--dur-fast` | drawn over the thread, inert: a quarter of its width back out and a fade, `--dur-fast` `--ease-exit` | fade only |
| Rail | no width animation; content fades `--dur-fast` | same | same |
| The composer's slash and @ menu (transitions; the entry is `@starting-style`; open while a `/` or `@` is typed, with nothing to pick one muted 28px row, "No matches" (on a bare `/` with no commands at all, "No commands"), or "Loading…" while the project's files or the host's commands are read, or "Couldn't load commands" in red when the host gave no list, which Escape closes and the next `/` asks again; a failed read of the project's files is "Couldn't search files" (Work's, its own words), in red as the `/` menu's, in the empty row or one row under the names already in hand, and the next `@` reads again; a file's, a note's, a thread's or a Work thing's name keeps its whole width while there is room, its folder, project or detail on the row's right taking what is left and cut first (a folder at its start, "…/vm/migrations", so two files of one name keep the end where their folders differ), the whole path or title and project on hover, and the name ends in an ellipsis only once it alone is wider than the row; the `/` list is one grid, its names' column as wide as the longest name shown (14rem at most) so every description starts on one edge, a cut name or description whole on hover) | fade + rise 4px from the box's edge, `--dur-base` `--ease-out`; a row keeps its element as the filter narrows, and the frame's height follows the list on the same transition | its last rows stay, inert, while it fades 1px back down, `--dur-fast` `--ease-exit`; typing it open again turns it back | fade only |
| Tab indicator | segmented: the pill glides on `SPRING_LAYOUT_CSS` (`TabsIndicator`); line tabs and the tab strip: instant | — | jump |
| Press, a raised button (`default`, `secondary`, `destructive`) | its fill layer scales 0.985 (0.997 × 0.985 full width) while the label stays put, `--dur-fast` | release, `--dur-hover` | none |
| Press, ghost, link, outline and every row (a rail row, an Item, a toggle, a tab, a hover action, a board row, a task list's header, a row control around the composer) | the fill steps to `foreground/12` at once; nothing scales (`ROW_PRESS` in components/ui/press.ts for a row drawn by hand, `ROW_CONTROL` in chrome/composerRow.ts for the quiet controls under and over the composer's box); a control floating on its own fill (jump to latest) lays `foreground/12` over that fill instead | back over `--dur-hover` | same |
| A row that acts on the way down (a Work view's row, Today, Projects, Review, Chats, Work Chats: `actOnPress` on `RailRow`, lib/pressAct.ts) | a primary mouse press with no modifier is the activation; the click of the same gesture is ignored, the keyboard's click always acts; a press slid off still navigates. Rows that drag, rename or drop (workspace rows, threads, tabs) keep the release, and their rest of 150ms, focus or press warms the place instead (lib/placeIntent.ts) | — | same |
| Hover fill (a button; a pressable row on a board or in a card at `foreground/5`, never `muted`, which means selected; a menu row and a rail row highlight at once; a raised button lightens, and secondary lifts its shadow, over `--dur-fast`). A pressed toggle is `muted` with foreground text, as `Toggle` draws it, the title bar's Panel and the agents cue included, so hovering it never looks like pressing it | `--dur-hover` | `--dur-hover` | same |
| Hover reveal (`reveal(group)` in components/ui/reveal.ts, the one recipe: a closing line's and a notice's actions, a message's Copy, a code block's and a tool output's Copy and Raw, an edit's Edit here and Show diff, an HTML page's Open, the queue's Send now, Remove and tune button, a model row's star, a dock tab's close, a Changes row's Discard and Stage over its counts and its fold's chevron over the file's icon, a hunk's Stage, the new-thread chooser's options, an Agents row's Open and Stop over its title line's end, a board row's actions over its model mark, the master board's Working heading's press at its line's end, an archived row's and a device's actions, a rail row's Pin and ⋯ over its trailing mark or, beside a workspace's state glyph, over the name's end right before it on the row's own fill, a task's chevron, an archived thread's Restore over its age) | waits `--delay-hover`, then fades in `--dur-fast`; keyboard focus (`has-focus-visible`; `row` adds focus on or anywhere in a row that takes focus itself) and an open menu show it at once, a mouse click does not hold it (focus-within never shows a reveal: lib/revealGuard.test.ts); the fade rides a wrapper, so the button keeps its own hover fill; controls over something at rest (`overlay`) take no pointer until they show: the pointer turns on with the fade, after the same wait. What they cover gives way on the same timing (`yields(group)`: the model mark, the counts, a file's icon, a workspace's diff, a listed thread's age, an Agents row's host glyph; a message's time, with `focus: false` since its ⋯ shows on hover alone, so keyboard focus leaves the time in its seat), so nothing reflows and the two cross over together: the controls keep their place at rest or lie over what yields, and nothing toggles its display on a hover (lib/revealGuard.test.ts). A control that arrives with its owner (the title bar's agents cue) fades in on a wrapper too (`FADE_IN`) | fades `--dur-fast`, at once | same |
| Fold (collapsible) | height, `--dur-slow` `--ease-out` | height, `--dur-base` | opacity |
| Fold that opens on its own (`.collapsible-auto`: the transcript's working group, the running task's steps, the title bar's shelf) | height on the layout spring (`--dur-layout` `--ease-layout`) + opacity `--dur-base` `--ease-out` | the same, so the rows are gone before the box closes | opacity, `--dur-fast` |
| A step landing in it (`.step-land`) | fade + rise 4px, `--dur-base` `--ease-out`; only a step that lands while the fold is open, never at mount, on a hand open or when a panel unhides; steps that land in one commit wait their place in the batch, `--stagger-step` (30ms, `STAGGER`) apart, the fourth and later at three steps | none | the fade; no rise |
| The open table growing as rows land (`useHeightGlide`, lib/heightGlide.ts) | its height glides from where it is drawn to the rows it now holds, on the layout spring (`--dur-layout` `--ease-layout`), retargeted from the screen when another lands mid-glide; one row in and one out at the window's cap nets nothing; never at mount, on a fold, on the lone-to-table entry or a hand's decision | — | the height steps |
| The working group's rows, opening on their own (a lone call becoming a table) | glide 12px from the prose edge to the table's inset (translate), on the layout spring, while the table's frame fades in over `--dur-base` `--ease-out` (`table-frame-in`); never at mount: a settled or reopened table draws its frame at once | — | the frame fades over `--dur-fast`; nothing moves |
| The working group's window (its newest five rows) | the oldest row leaves the top as the list glides up by its measured height, `--dur-base` `--ease-out` | — | none |
| The working group's fold (`useFoldHold`, lib/foldHold.ts) | waits `FOLD_HOLD_MS` once the work moved on, so the last row's settle shows, then folds on `.collapsible-auto` | — | the same wait, then the fade |
| Disclosure chevron (`DISCLOSURE_CHEVRON`, components/ui/disclosure.ts: one ChevronRight turning `rotate-90`, 12px beside 12px and 13px words; a menu trigger's chevron is a still `ChevronDown`) | rotates with its fold, `--dur-base` `--ease-out`, everywhere; its line's words and the chevron lift to foreground at once, on hover and keyboard focus alike, with no fill (the Watching line's mark, detail and age among them), so the turn is the one thing that moves; nothing beside it times its own turn or colour or turns it 180° (`lib/disclosureGuard.test.ts`) | same | none |
| Icon swap (`SwapIcon`; keyed for more than two states, as a tool row's working, failed and icon; a group line's glyph when its main kind changes, a compaction's from start to its outcome, the context meter's ring and its compacting spinner, a Spawned row's bot to its provider's mark) | opacity + scale 0.25→1 on `SPRING_LAYOUT` | fade + scale →0.25, `--dur-fast` | opacity, `--dur-fast` |
| Word morph (`MorphText`: a row's verb or a group's phrase changing tense, the working line's phases, the working line becoming the closing line) | only once the old words have left: the new rise from 3px below, `--dur-base` `--ease-swap`, while the box glides from the old width to theirs (a Web Animation from its live width when cut short; new words under one key mid-glide retarget it from where it stands, so "Worked" filling in to "Worked for 1s" is never clipped); never on mount or for new words under one key at rest | the old words lift 3px and fade first, `--dur-swap-out` `--ease-swap`; never two words in one place | fade out, then in, `--dur-fast`; no glide |
| Scroll glide (jump to latest, a burst while following, a jump to a row) | `DUR.drawer` on `EASE_OUT` | — | instant |
| Park on send (prompt to top) | the transcript glides to park the prompt, `DUR.drawer` on `EASE_DRAWER`; from more than 2.5 screens away it jumps to within 2.5 screens first, as every long jump does | the parked runway retires over `DUR.base` on `EASE_OUT` | instant |
| Jump to latest button | fade + scale 0.95→1, `--dur-base` `--ease-out` | `FADE_OUT` | fade |
| Count | ticks from the shown value, `--dur-slow` `--ease-out`; a pane shown again reads the count it holds | — | none |
| Shimmer (`WorkingText`) | a masked band and a bright copy of the words (the band's `::before`) cross them in opposite directions, transform only, every 3s (`SHIMMER`); not mounted in a hidden pane or document | — | the same |
| Working mark (`WorkingMark`, the working line's glyph) | three 3px dots gather into one and part every 1.6s, transform only (`MARK`); enters and leaves as an icon swap does | — | the same; it enters and leaves by a fade |
| The working line settling (only once every row of the turn has finished revealing: the mark stays till then) | the mark leaves as an icon does, the words morph into "Worked for 2m 4s" (or Stopped; "Worked" while the time is still to land, which then fills in) and slide from the glyph slot to the prose edge, 22px, `--dur-base` `--ease-swap`; the hover actions mount | — | the morph's fades; no slide |
| Spinner | the one arc turning, on the document timeline from 0 (every spinner in phase; a remount picks the turn up) | — | the same: it turns |
| Bones showing (`Region`, `Bones`; components/bones.tsx) | they wait 150ms (`BONES.holdMs`) from when the wait began, then fade in, `--dur-fast` `--ease-out` (`bones-in`); a region that waits again (its content on screen, then `loading` once more) holds the same way from that wait's start, the content it replaces gone as the wait begins; bones that follow bones (a lazy surface's fallback giving way to the surface's own) take their place at once, with no wait and no fade; the first bones of a launch count their wait from the window's start | a read that answers inside the wait shows no bones | no fade |
| The bones' sweep | Skullet's: one stream of soft highlights across the whole window, 20° off upright, a band about every 1.5s, on the document's clock so bones that mount late join it in step; `background-position`, linear | — | still bones |
| Bones → content, every region | Skullet's reveal. A list or any region of more than three pieces: rows in window order over 320ms (`BONES.spreadMs`), each row's pieces fading in over 200ms (smaller text 60ms after the text it sits under) as the bone it replaces fades out 1.25 times as fast, so no bone outlives its text; only rows on screen are timed. A small region (under 72px, or three pieces or fewer): one 200ms cross-fade. The content's own fills settle under its pieces from 40% over `--dur-base`. No size change: the bones are the content's shape; where they differ the region's height eases over 280ms, which is a fault in the sample (`snap` lands at once where the height cannot be known). Content that lands inside the hold, within 400ms of a key or a scroll, or in a hidden window lands at once | a read that fails shows its error the same way | instant swap |
| Bones unmounted whole (a lazy surface's fallback as its chunk lands; components/bonesBridge.ts) | where an `Arrive` took their place, the reveal above; else a copy of the bones fades out over what replaced them, `--dur-fast` `--ease-out`, its bars still in the sweep | — | gone at once |
| Lightbox | opens from the thumbnail that asked for it (its transform origin is the thumbnail's centre) and settles back toward it as the dialog does | — | fade only |
| Appshot | fade + scale 0.95→1 centred, `--dur-slow`; holds; glides into its chip, `--dur-drawer` `--ease-drawer` | — | fade in and out in place, `--dur-fast` |
| Released drag (every sash let go past its bound, the reorder drop, an Escape glide-back) | settles on `SPRING_GLIDE` from where it is drawn, carrying the pointer's speed at release | — | at once |
| A theme change (a move between a code place and a Work one whose themes differ, a choice in Settings, the system turning over; `changeScheme`, lib/placeScheme.ts) | the place changes at once; the window's picture dissolves into the new theme, opacity only, `--dur-dissolve` (240ms) on `--ease-dissolve` (`ease`), the group timed with it (a view transition round the class change, `html.place-dissolve`); the colour transitions the flip starts are finished at once (`settleColours`), every other transition runs on; a door's place lands inside it with its theme (`changePlace`), the pressed row keeps its hover look; a press ends it (on a rail row, the row takes it); a second change skips the first, and one within 300ms of the last is at once | — | the class at once, no dissolve; the same in a hidden window and where the window has no view transitions |
| Scrollbar | shows at once on hover or scroll | hides at once, `SCROLL_IDLE_MS` (900ms) after the last scroll or when the pointer leaves | same |
| A row leaving Today by his own act (work/today/TodayRow.tsx; "Today" above) | — | the row fades where it stands, inert, `--dur-fast` `--ease-out`; then its place closes as the rows under it glide up by its height, `--dur-base` `--ease-out` (`glideHeight`); a row the world took just goes | the fade; the list steps |
| A row arriving on Today while he looks | `.step-land` (fade and rise 4px, `--dur-base`); never the rows a list opened with, nor those his unfold shows | — | the fade; no rise |
| List rows (rail, tabs, fleet, attachments, the transcript's message list, the composer's queue, dragged by its grip; every reorder is `hooks/useSortable`) | none; a row being reordered follows the pointer on the list's axis from where it was grabbed while the others hold still with the insertion line, then glides into its slot (or back to its own, on Escape or a drop that changes nothing) on `SPRING_GLIDE` | none | the line alone; the drop at once |
| The transcript's message list folding sideways to its chevron (its chevron, View → Hide Message List, ⌘⇧M) | the rows slide in from past the pane's left edge and fade in, `--dur-base` `--ease-out`; between 864px and 1264px the column (and the footer) glides back beside them from centred on a transform, same duration and curve, after one layout change | they slide out past the edge and fade, `--dur-fast`, then leave the tab order; the column glides to centred with them | fade only, `--dur-fast`; the column snaps |
| A queued message arriving above the composer (chrome/MessageQueue.tsx) | fade + rise 4px, `--dur-base` `--ease-out`, on a full `transform` string so the compositor runs it (motion's `y` is main-thread) | fade, `--dur-fast` | fade, `--dur-fast` |
| Transcript rows | one `--dur-fast` fade on first appearance, never replayed: a row on screen never changes its key (the echo of the person's message keeps the optimistic row's, `Block.rowKey`) | — | the same fade |
| A question card arriving (once per question: a remount of its row replays nothing) | fade + rise 4px, `--dur-base` `--ease-out` (`@starting-style`, `QUESTION_ENTER`) | — | fade, `--dur-fast` |
| Next and Back between a card's questions | the arriving question fades in over `--dur-base` `--ease-out` while the leaving one fades out over `--dur-fast` `--ease-exit`, in place; the card's height glides to the new question's over `--dur-base` `--ease-out` (the card is the last row, below the reader's anchor, so nothing above it moves); Back slides 8px in at the actions' start | the same | the fades; the height snaps |
| A question answered | at the click, the card folds closed on `.collapsible-auto` while its one-line answers open in its place on the same fold; a refused answer opens the card again | — | opacity, `--dur-fast` |
| The working line held (a card waits, the turn is paused) | folds closed on `.collapsible-auto` with its words kept; a resume reopens the same element | the same fold | opacity, `--dur-fast` |
| The Watching line, the fleet detail's live state | each in a kept fold under the turn: opens and closes on `.collapsible-auto`, mounted once it first opens, never unmounted while on screen | the same fold | opacity, `--dur-fast` |
| A status glyph changing state (`StatusMark`) | in the box that stays: the new glyph grows from 0.25 on the layout spring (`glyph-in`) while the old shrinks out over `--dur-fast` (`glyph-out`); never at mount | — | both fade, `--dur-fast` |
| The thought on the working line (`ReasoningColumn`, components/ui/reasoning-steps.tsx) | one phase for the whole block: "Thinking" shimmers once, the block's seconds tick 4px after it on the shared second hand (the figure alone re-renders, nothing morphs); each finished sentence fades in once in the column under the line on `.stream-step` (`--dur-reveal`, opacity alone) and stays put; the column grows to its newest line on `useHeightGlide` (`--dur-base` `--ease-out`), scrolls past 192px (smooth, following the newest line unless the person scrolled up; 32px of mask at a cut edge) and folds away on `.collapsible-auto` when the thought ends | the fold | the fades and the fold's opacity; the scroll snaps |
| Streaming text | the prose: the jitter buffer (surfaces/smoothText) steps whole words every 100ms (`REVEAL.stepMs`) a lead behind the live end (100ms here, 250ms for another host's thread, grown by an underrun, never slower than the stream, every character within 1.5s), draining at the stream's end instead of snapping and revealing a row born live from its first word, holding a bare block marker, a table's header row and a table row with only its pipes until they have content; each step is one span fading in over `--dur-reveal` on `--ease-reveal` (lib/streamReveal.ts, `.stream-step`), and the settle waits for the last fade. Code is not prose: inside an open fence a line shows once its newline arrives (a line held `REVEAL.lineHoldMs`, 600ms, steps by words) and fades in as one element. A list item, a table row, a heading, a quote's line or a fence born mid-stream rises 4px over `--dur-base` `--ease-out` as it fades (`.stream-rise`), a paragraph never; a table's card fades in with its header row. A thought's sentences are no stream: each lands whole in the reasoning column under the working line | — | the same word and line fades; no rise (a block born mid-stream fades alone) |
| A streaming code block growing | its body glides to the new line's height, `--dur-base` `--ease-out` (`useHeightGlide`), while its row's reveal is armed; settled blocks never move | — | the height steps |
| Composer send | the bubble rides with the content as the prompt parks, rising 16px and fading in, `--dur-slow` `--ease-drawer`; in follow mode it flies from the field only when it lands within 240px of it | — | fade, `--dur-fast` |
| Composer field height | snaps on a keystroke and on the clear after a send; a change of more than one line the person did not type (a paste, a restore, a quote) eases over `--dur-base` | — | snaps |
| Composer, a new thread's first send | the box keeps its width and moves into its docked place (a FLIP translate, `--dur-slow` `--ease-drawer`) | — | none |
| Pane switch | opacity, `--dur-fast`; no rise; a switch by a key (⌃Tab, ⌘1–9) at once | — | none |
| The agents cue arriving in the title bar | fade, `--dur-fast` `--ease-out` (`@starting-style`); once there, a new count morphs its words (`MorphText`) and a provider's mark that joins grows from 0.25 on `--dur-layout` `--ease-layout` | at once; a mark that leaves goes at once | the fades |
| The slot above the composer emptying | — | the outgoing row stays, inert, and fades `--dur-fast` `--ease-out`; the 28px stays | at once |
| Switch (a setting's `Switch`, the rail's Away row) | the thumb slides on its clip-path, `--dur-slow` `--ease-out`, and grows 5px toward the other side on the track's hover; the track's fill changes over `--dur-fast`; the row around the Away track never moves | the same | snaps |
| Progress bar | the indicator slides by `translateX` inside its clipped, rounded track, `--dur-slow` (a scale would squash its round ends) | — | none |
| A Computers tile arriving | fades in over `--dur-fast` (`FADE_IN`); its controls come by the hover reveal | at once | the same fade |
| The Computer section's viewport arriving | fades in over `--dur-fast` (`FADE_IN`, `@starting-style`, on its wrapper, which stays through every change of face: a pin, Go live and a step by key fade nothing) | at once | the same fade |
| A frame, or a kept picture, replacing another in the viewport | none: the old picture stays until the new one has decoded, and dims to 40% over `--dur-fast` only when that takes more than 150 ms | — | the same |
| A step landing at the top of the Computer section while it follows; a batch settling into its steps | `.step-land` (fade and rise 4px, `--dur-base`), `--stagger-step` apart; never at mount, for the first read's rows, for a page of earlier steps, while a row is pinned or on a key; the class is the landing commit's own, gone at the next landing, so a group that moves in the list never plays it again | — | the fade; no rise |
| A row chosen in the Computer section, its facts opening, the running row's words changing | none | none | none |
| A step's read text opening | `Collapsible` (`--dur-slow` open, `--dur-base` close) | the same | opacity |
| The computer cue arriving in the title bar | fade, `--dur-fast` `--ease-out` (`FADE_IN`); its words morph (`MorphText`) | at once | the fade |
| The agent's click on the live viewport (`CLICK_MARK`, a Web Animation on the ring alone, placed at the click's share of the picture) | scale 0.6→1 at full opacity over `--dur-base` `--ease-out`, holds `FOLD_HOLD_MS`, fades over `--dur-slow`; a new click restarts it | — | appears and fades, no scale |
| A slide or a build changing in a show | the new picture comes only once it is whole (the next press's is painted ahead under the one shown, so nothing dips to black); a build, either way, fades in over the one before, opacity 0→1, `--dur-slow` (240ms) `--ease-out`; any change of slide but a slide's own fade or push is a cut; a press during a motion ends it at once | — | the build's fade, the same |
| A slide's own transition in a show (a press on to it; a jump, a step back and every other transition cut) | a fade: the new slide fades in over the old, opacity, `--dur-slow` `--ease-out`; a push: the new slide comes from the side the file names as the old one leaves by the other, `translate` by the slide's own size, `--dur-drawer` `--ease-drawer`; both Web Animations on the app's tokens, read from the window, never the file's own speed | — | a push is a fade; a fade is the same |
| A slide's video in a show | none: it lies over its shape once started, the slide's own poster under it until then | at once, with its slide | the same |
| The slideshow's bar | on a real move of the pointer: opacity 0→1 and a rise of 4px, `--dur-base` `--ease-out` | 2000ms after the last move (`PRESENT_IDLE_MS`), with the pointer hidden at the same moment: opacity →0 and 4px back down, `--dur-base` `--ease-exit`; held while the pointer is on it or its picker is open | opacity alone |
| The slideshow's picker and the presenter's target menu (panels of their own window, so no portal) | the popover's: fade + scale 0.95→1 from the trigger's side, `--dur-base` `--ease-out` | at once | fade only |
| The slide editor: a shape picked, the typing box opening, going and waiting for its picture | none: a selection and the box are there at once and go at once; the old picture stays until the new one has painted | none | none |
| The slide editor: a shape dragged, resized, turned or nudged, its guides and its label | none: the carried picture follows the pointer frame by frame and stays where he left it until the new picture has painted; Escape puts it back at once | none | none |
| The slide editor's Format sheet | its body: opacity and an 8px slide from its edge, `--dur-base` `--ease-out` | at once | opacity only |
| A slide dropped in the Sorter | none: the carried slide and the bar go, the grid is in its new order | — | the same |
| The Mac's computer-use banner ("The Mac's computer-use banner" below) | opacity, `--dur-base` `--ease-out` | opacity, `--dur-fast` `--ease-exit`, then the window hides | `--dur-fast` |

Rules: animate `transform` and `opacity` (and height only through the
collapsible, the question card's frame between its questions, the slash menu's frame, or `useHeightGlide` for a box whose content grows while it is read); every animation is interruptible and starts from the current
value; nothing animates on a keystroke but the menu it opens; nothing overshoots without a
gesture; every animated class carries its reduced-motion guard (`motion-reduce:`,
or a rule under `:where([data-motion="reduced"])`; "Reduced motion" above).

### The Mac's computer-use banner

The main process's computer banner is an Operate surface: one passive,
32px pill, “Docket is using your Mac” in 13px foreground, with a 20px
key cap in 11px type and muted “to stop” eight pixels after it while the
Escape watch works. It uses the popover fill, border hairline and full
radius, with no shadow or glow. It ignores clicks and never takes focus.
The system theme sets its colours; `BANNER_TOKENS` mirrors index.css and
its test holds them equal. The only motion is opacity: `--dur-base` on
`--ease-out` in, `--dur-fast` on `--ease-exit` out before native hide;
reduced motion uses `--dur-fast`. No position or size transition.

### The capture window

The main process's capture window (src/main/capture.ts, page
work/capture/CaptureView.tsx; in words "Quick add", since Capture names the marks sheet below) is an Operate surface he opens many times a
day with one key, so it has no open or close motion: it is made hidden
once the key is held and shown already painted, and it hides the moment
Return is pressed. It is 680px wide, a fifth of the way down the display
under the pointer, as tall as its page (no height transition). The window
is the surface, on the `popover` fill of Work's theme (its page's body
too, so the window shows no other fill), with the system's
corners and shadow and no card inside it: the field (14/22 on 22px lines,
16px inset, `faint-foreground` placeholder "Quick add…", one line empty and
22px more a line, growing to twelve lines; the empty window is 92px), the
files he added as 28px rows (the file's glyph, its name, a
ghost Remove), a red 12px line when something stops it, then a 48px row
under a hairline, 16px in as the field is: the job as a `ChoiceToggle` named
"Job" (Unsorted first, then the six by his jobs' names, the chosen one whole
and the others cut at 72px where the row is short), and at the end Start thread (secondary, its key cap in
muted ink: the one key not plain) and File (primary). Job gives way first; in a window under 672px (a
display too narrow for 680), where seven whole short names and the two presses no longer fit, the presses take a
second row at its end (a container query on the foot) and the Job track wraps onto a second line inside its border,
each choice still 26px, so nothing overlaps and the window grows with its page. A capture on
its way shows nothing, since the window is already gone and the next draft
starts empty. The first capture, with no state kept from an earlier
answer, waits with no line of its own: each job's name waits in bones in its
own place on the Job track (`ToggleChoice.wait`), so the foot never moves,
until the host answers; both presses and their keys are held meanwhile (the
job he last used may yet lead), and the field takes his words. While the host says LifeOS cannot take a capture, the line
says why in the rule's words, this computer named ("Not signed in to LifeOS
on this Mac", "The LifeOS sign-in on this Mac waits for your approval",
"LifeOS refused this Mac's sign-in", "Work is off on this Mac", "LifeOS is
still connecting on this Mac"), muted with no press, and both buttons are off; "LifeOS
did not answer this Mac" is red with Retry. A host that names no state keeps
"Not signed in to LifeOS". A state
ask the host did not answer is not a sign-out: "This Mac did not answer" in
the red line's place with Retry (the window's own refresh), the draft kept
and both buttons held, Return asking again and filing nothing. Retry spins
while its read is out, the line kept until the answer replaces it. A drag of
a file over it shows the drop wash of the document surface ("Drop to
add"). It wears Work's theme and follows it.

### The marks sheet

Capture's sheet (src/main/aim/panel.ts, page oneDocket/features/capture/SheetView.tsx; docs/agents/capture.md) follows
the quick add window's rule: an Operate surface he opens with a key many times a day, so it has no open or close
motion, is made hidden after launch and shown already painted, and hides the moment he sends. It is 344px wide and as
tall as its page (no height transition), beside what he marked and never over a mark. The window is the surface, on
the `popover` fill of the system's light or dark (it is in no workspace), with the system's corners and shadow and no
card inside it.

A row per mark, parted by hairlines, 16px in and 12px over and under: the mark's number in a 20px `primary` circle
(11px medium tabular, `primary-foreground`: the mark as it is drawn on the screen), 12px, then on one edge what was under it (12px muted on a
20px line, one line, cut with an ellipsis) over his words (14/22, `faint-foreground` hint "Describe…", one line empty
and growing to five). A whole window's row has the window glyph in the number's place. Past four rows the rows
scroll and the foot stays. A password field reads "A password field"; an area reads by its size ("Area 240 × 96").

Then one 48px row under a hairline: the close (a 28px ghost icon, centred under the numbers), where it goes (a ghost
button whose glyph starts on the notes' edge: the thread's type glyph and its title cut with an ellipsis, or a plus
and "New thread in Harbor" or "New chat", a small chevron after it; bones in its place until this computer has said
where it can go, Send held meanwhile), and Send (primary), which ends on the rows' own edge. Return sends and Escape cancels, so neither
shows a key cap. A send that failed adds one red 12px line over the foot on the notes' edge ("Not sent. The box did
not answer."), his words still in their rows.

One press on the destination opens the list under the foot, in the same surface (the window grows): the picker's
field and rule (`PickerFrame`, "Find a thread"), then 28px rows: glyph, title, and at the row's end why it leads in
12px muted ("Open now", "Master", "Last time"), a muted check on the chosen one; an 11px "Recent" label before the
recent ones; then the two new ones. ↑ and ↓ move, Return picks, Escape closes the list and leaves the sheet. Nothing
found is one muted line, "No thread by that name".

An aim he asked for that a missing grant refused is the sheet with one 13px line ("Capture needs Screen Recording to
see other apps") over a foot with the close and Open Settings (secondary).

## One Docket

Classic is the default on desktop. The [One Docket switch](agents/one-docket.md#switch-at-restart)
applies on restart.
Settings → General → Window shows **Restart to apply** after a change.
All windows keep their layout until restart. If One Docket fails to
open, give one reason and **Restart in the old layout**.

Each root supplies its own layout to the shared shell. The first frame
includes the pane. Keep the conversation, composer, master board and Work
screens intact, except a master's page, drawn as its paragraph below says. One Docket owns the space for the Mac window controls.
It never draws the classic sidebar. Start the top row with Back, then
Forward when available, then Activity on wide screens. Keep Activity’s
28px slot even when there is no list. While Overview, Search, Away history
or Settings covers the pane, clear the workspace selection. Only the
cover’s own control reads as selected. Your ways (his playbook page) opens from Pages the same way: a 40px line
with Back, its name and its one verb, Add…, then a 672px column of sections; from 1,200px of window what the app
learned sits beside it in a 320px column, 48px away. A line is a row that opens its dialog and is never edited in
place. Away history opens from Pages and has
no control in the top row. It keeps its own Back and hides the top row’s
navigation buttons in place. A thread opened from it shows **Away history** in
the top row as the way back, until he leaves that thread. A workspace's Reviews opens from Pages the same way (a 672px column of
flat rows, its sums as plain tables in a dialog; docs/agents/reviews.md).
Keep the Panel toggle
at the pane’s top right. Native pages keep Back.

Show Update, Watched, Sign in and Limits below the top row when needed.
Keep a single stopped limit and its count on one line with Resume at the
right. Start all notice text 40px in. Leave 4px between the limit and
its count. Preserve reset times when they explain an automatic retry.
An open that takes over 300 ms or fails uses one 32px line over the pane.
It moves no rows.

The top row is 40px plus a hairline. Leave 12px between the workspace,
favorite, tool and action groups and 4px within each. Measure names at
the selected weight. Give a workspace name up to 184px and cut it at
the end. Cap unread badges at 99+. Give up Overview's count, the label of Away history’s way back, favorite labels
and the Pages label in that order, only as far as needed to fit another
whole workspace. Put remaining tabs under More workspaces,
keeping the current one in view. Show one tab per job with its linked
repos and one per repo outside a job. A press opens the workspace.
Distinguish repeated names by repo in the tip and More workspaces.
Use the rail’s drag gesture. A right-click or Shift+F10 opens tab actions.
Use the same gestures on overflow rows. Only show the name above actions
opened from More workspaces. List hidden entries under Hidden. Omit More
when all tabs fit and none are hidden. A thread update keeps the order.
Tab order, visibility, colour, mascot and page stars share the workspace layout record.
Offer edits only after the host confirms the window may write.
Put New… at the end of More, or after the last tab when More is absent.
The 448px New workspace dialog offers Project and Folder. Use Name
and the sector picker for a project. Keep Cancel available when the
window lacks permission. A project tab’s Repos group lists each linked
repo by name and ends with Add repo when available. Removing a link
keeps the repo. Group the four moves under Move. Keep Hide tab separate.
Offer deletion only for a single unlinked folder. Give the thread count
before deletion. Keep sector names out of Rename and Customize.
Keep computer names and glyphs out of tabs and More workspaces. Only unread counts
add digits. Reserve the working glyph’s 14px after the unread number
even at rest. Show one working mark for a tab with running threads.
Use the still dot under reduced motion. Give the count in the tip.
Chats includes Chats across jobs. In More workspaces, mark each running row
after its unread number. Keep all names in line with New… at rest and
while running. Use the chevron’s space for the mark when any of those
rows runs. In compact and minimal layouts leave that space blank at rest.
If a job is out of reach, keep its tab and offer Retry.
At 760px and below use two rows. Activity opens a drawer over the pane.
Closing it or widening the window preserves the desktop fold.

Use one activity list for a job and its repos across computers. Show
the step and model on each thread. Add a host glyph only when the list
spans computers. Keep that choice through filters and folds. Chats and
Chats across jobs use plain headings. An empty Chats across jobs list needs one muted
line. Leave off the zero. Start the column's head with New thread, then
the Filter, then Thread actions; draw the top row's New thread only
while the column's is off screen. Put **Needs you** first in every tab,
with its count and no fold: every thread whose own row needs him, each by
itself, naming its place and its master, with what it needs whole under
its name and a 28px slot for Clear at its right end. List a thread there
or in its place, never both, and say its need nowhere else in the tab.
Then list each place. In a place put what is at work first, masters
before threads, with the working mark before each live time. Leave 16px,
then the masters at rest, then the other threads by state. Use no state
heading but Needs you and no word for the groups inside a place. Give
each heading the place's count and, at its right edge, the tab's working
mark with the number at work under it: the headings add up to the tab's
number. Fold a place three ways, open, running only with one Show N more
row, and closed, by a press on its heading; name the three in its menu
and offer all places at once in Thread actions. Start a tab of more than
five places on running only. Save the folds and the order of the places
with the workspace. In the column show a model's mark alone. A tab of one
place has no heading. Name no code project
on a row or on Overview's place line: name only another repo of the tab,
with its mark, a LifeOS project, or the master of a batch thread found
alone. A master takes no colour. Keep a row at rest to one 28px line: the
name, then at the right the place it names and the time. Give a master
that is over no fold: its last status and its thread count under its name
for two days, then one line with the count before the day. Under an open
master list only the threads still out, with one Finished row for the
rest. Hold a card at work to three lines: the name, one status line,
one progress line. Fill every bar by the percent its card prints, never
by a count, and draw no bar with no percent. A master's progress line is
the bar, the threads of the pass, the percent and one about-time; a
thread's is the bar, its tasks done or its time spent, the percent and
one about-time. Say No finish yet where a batch has no time, and keep a
range and a reason in the tip: never beside a need's mark, which says
what the thread needs. Use the same continuous
progress bar as Overview. Drop full bars on finished rows and keep the
batch count so the reader can expand it. If all threads share
one offline computer, dim the rows and say so once above them. In a
mixed list put Offline beside the computer glyph.

Run one status line across the foot of the window on every route: 32px and
its hairline on `sidebar`, 44px at 760px and below or under a coarse
pointer, every word 12px, groups parted by space alone, 8px in from each
edge so its first mark stands on the side column's 16px edge. Its left
says, with no press, Needs you and its count, Working and its count (the
tabs' counts summed), then one master whose card is not on screen (none on
Overview; elsewhere the first outside the tab in front): its title in
foreground, its count in muted, then its percent and about-time, or No
finish yet with why in its tip, as its host says; nothing there while it
says neither. Each is a press to where it is worked on, and each count's
name is its word and number ("Needs you, 2") at every width. On Overview
the line says neither count: the page's own tabs say them. With nothing at
work and nothing waiting it says Nothing running; before activity arrives,
nothing. Its right holds usage, Away and the thread menu, in that order.
Usage is one bar per provider that adds every account up: the provider’s
mark, a 6px bar, then what is used of the whole (“896% of 1450%”), where
100% is one account of the largest plan, fully used. Say used, never left.
Name no account and no model in the line, and keep one order of providers:
neither the numbers nor the order follow the threads. The bar and number take
the warning tone only when under a tenth of the provider’s whole is left, or
when no account has room, which the line then says after the number (“Out,
next refill 3:10 PM”). The bars stand still on a push. Draw three providers
at most, else two and “+N”. The bars are one button. Usage shows once on a
screen. With nothing to add yet, keep the word Usage. In the view a press
opens, each provider’s bar is 10px, a segment per account as long as its plan
counts, filled by its use, 1px apart; its tip names the account, its plan, its
use and its reset. The 5-hour window and each model with a cap of its own are
4px bars under it, and such a model never shows more left than the week. Usage opens a popover whose list scrolls above its foot, fades
the edge it cuts and takes the focus on open; the foot, under a hairline, is
Manage accounts, a muted ghost whose word stands on the popover's text
edge: it closes the popover and opens Settings at AI accounts. Away is the
moon, its word and the still track. As the window narrows the least fact
goes first, and whole: below 1280px length off the usage bars; below 1100px Away's word and track; when the left
runs short the master's title is cut, then the master goes, and Needs you
and Working are never covered; below 760px each fact keeps its mark and
number, each provider its mark and bar, and its Out. The line does not repeat what the
notice rows say (a limit, a computer out of reach). The thread menu is the
line's on every route with a thread list; the pane's strip shows none
while the line holds it. Put Agents, Computer and Open beside in the
thread's own strip. All chats opens on ⌘⇧J or Pages → All chats, with the
current workspace filter pressed. Below 420px of panel width, use one
Filter picker. A resting chat shows its time under the model instead of a
status mark. A draft keeps Draft.

Keep the top edge of Pages and All chats fixed as results change.
The Pages mark follows its label by 4px. When the label gives way, put
the mark at the icon’s corner. Use each workspace’s own glyph. Keep
Project settings distinct from Settings. Put Mark all read at the foot
under a hairline. Pages groups Changes, Files, Terminal and Plan under
each repo name.
Keep Go to file and Find in Files on the tree toolbar. Dim Terminal and
explain why when the repo has no local copy. Workspace, chat tab and
keyboard moves take effect without animation.

A master's page is its board: the board's column holds the status, Needs
you, the Work log section, then Working, with the master's field docked
under it saying who hears ("Tell the master what to do"). Hide work log,
the last press in that section's heading ("Hide" under 32rem), hides it for
every master; one muted line where the heading stood, Show work log, brings
it back, and the field stays docked. The
log's own lines share the account's grid: the time column, then the master's
words on the updates' edge in their seen and unseen ink, or a word in the
name's column ("Asked you", "Made a page", "Raised", "Cleared", "Run plan")
and what it names after it, all in history's muted ink: what waits on him
is said once, in Needs you. What the master said is three lines at most; a
row is a press only when there is more to open. A pane folded by default
holds the faces: Transcript first, the master's own transcript to watch,
mounted only while it is in front, then Sister and Resources once bound.
They sit under one segmented `Tabs` at the header's 36px, its pill gliding,
the pane a third of the page to start and dragged by the sash. Narrow, and
at any width while a file stands beside the page, the page is one pane: the
faces lie over the board's body, one row of tabs (Transcript, Board, Sister,
Resources) is the one control, and the field stands under Transcript and
Board on the transcript's column. Nothing glides as the page changes form. Bones of a sample stand in while a face's code loads. The tabs
are one control, and they keep the busy tab's rule: every tab leads with
its own glyph in a 14px slot, 6px before its name, inside a tab's 10px each
side, and a tab's sign is drawn in that slot in the glyph's place. The slot
holds the tab's glyph (a conversation, a question, Resources' folder; the
board's columns on the one pane's row), or the status vocabulary's own glyph,
or the kit's unread dot, and nothing else. So a sign takes no room: no tab
changes width, no name moves, the gap from a name to the next tab's glyph
is 20px in every state, and the pill is the whole tab with its glyph and
name centred in it. A state's mark that comes while the page stands grows
in from a quarter on the layout spring while the glyph shrinks out over
`--dur-fast`, as a status glyph changes; reduced motion fades both. A sign
that goes leaves in one frame and the glyph is back at once: only a mark's
coming moves. Nothing in a slot moves until the page has stood as long as
the board waits before anything on it moves (1.2s), so a sign read as the
page opens, or the next master's, draws at once; and the unread dot is
still, it comes and goes at once. The Transcript tab carries the state of
the master's own turn whichever face is in front, as the transcript's foot
says it: the spinner while the master works and the ring while it watches,
nothing at rest. The Sister tab carries the spinner while she works on an
answer, in front or not, and the dot for an answer unseen while another
face is in front. The master's turn and her answer are two separate
workers, each on its own tab, so both tabs may spin at once. That is the
one case two marks in a row of tabs both move: a mark that depends on
another mark (a subagent's line under its thread's row, a file tab under a
busy title) still draws working as the still dot, one moving mark a row.
The Resources tab carries the dot for a resource he has not seen, never
with its own face in front. The three signs differ by shape, not ink: an
arc that turns, a 14px ring, a still 6px dot. A tab's name says its mark in
words ("Transcript: watching", "Resources: a new resource"): for a state it
is the vocabulary's own word, since a tab's name is a place where no line
is at hand. Folded, the fold control stands for the tabs: one dot in its
corner for whatever the faces hold unseen, and the vocabulary's working
mark in its glyph's place while the master's turn runs, the two swapping as
a control's glyph does (`SwapIcon`); its name says both, joined once ("…:
working, a new answer"). When he sends to the master with the transcript
out of view, the Transcript tab (folded, the fold control) takes the
working mark at the press and washes once in the press tone ("Motion
values"). Nothing travels, and reduced motion draws the mark alone.

Overview has two views, Running and Needs you, as one segmented `Tabs`
in its header; each name carries its count in muted tabular figures and
none at zero. Running counts threads at work, the number the tabs and
the top row's button say, never rows. Nothing else is in the header. It
opens on Running. Running reads by workspace under one quiet heading
(the tab's glyph and name, 13/20 semibold, 20px above and 8px below).
Inside a heading nothing is a card: a master's block and the panel grids
are flat, parted by hairlines. Everything of a master hangs on its
title's text edge (40px in): its place, a need of its own, one status
line in its own words (13/20), one progress line (12/16: a bar up to
200px, the pass's count as "2/11 threads", the percent, one about-time),
its threads at work, then its own composer (its box on that same edge
at every width, 768px at most). The
progress line reads as the side column's card does for the same master,
word for word. Draw the bar only with a percent, from that one number,
the host's estimate for the pass and never the share of threads done: an
empty track reads as nought. With no finish say "No finish yet" where
the time goes, the reason in its tip. Nothing else goes on that line. A
batch thread's row holds its type glyph and its name on one line, cut at
the end, with its percent and time on the right of the same line, and
under them its step on the left and its repo's mark and name on the
right, only where the repo is another than the master's. Rows keep the
order their runs began in, in columns of 400px or more: no name wraps
beside a one-line neighbour. A master's name is medium and a read
thread's regular, so the master leads by weight. Say a need once, on the
thread that has it; the master's head says one only when it is its own,
in the words its side column card says. Clear stands beside each need;
one he may not press is drawn off with the reason in its tip. A picked
thread's row keeps the muted fill and its name alone: its panel under
the block says the rest, once, and the panels keep their rows' order.

A panel is its title, then the place it names and its model on the
title's text edge, its step, what it runs, one progress line and a
hairline, then the transcript's tail and the thread's own composer on
the transcript's edges. The progress line has one shape in every panel:
the time spent, the percent and its bar, about when. A wide panel keeps
that one column, 800px at most, and never a side column. Live panels and
briefs stand in separate grids. Four fields are live at most, panels and
masters' composers together; a master's composer past four is one line.
A field he types in keeps its place and its slot. Order by workspace,
masters first, then by when a run began: never by finish time, so
nothing moves under a field he types in.

A Needs you row has one shape at every width: the name, and under it on
the name's text edge its place and what it needs after the amber mark
(the mark's word is left out for a plain ask: the view is named Needs
you); the act and Clear at the row's end, both at rest. Clear he may not
press is drawn off with the reason in its tip, never hidden. Below 560px
the act and Clear take their own line. Empty views say one plain line:
“Nothing running”, “Nothing needs you”.

Asks is a page under Pages (docs/agents/asks-list.md), first in its
Docket group. Its head is one 40px row: Back, the name, the workspace
picker where more than one workspace has asks, and at its end Said more
than once (a filter, never beside the name) and the search. It reads as a timeline by release: Not out yet,
each release newest first, Dropped, each under a heading on the rows' own
columns. Every row and heading shares one set of columns, so a fact is in
the same place on every line: a 96px lead (the ask's state as a
`StatusMark` with its own word, or the picture that proves a shipped ask),
his words, Project (Workspace across all, with the workspace's mark),
Thread, Asked ("Twice", "3 times", nothing for once, medium weight, at the
end), and a 96px end (Since, a release's day, Still wrong). The first
heading names the columns in 12px muted; the names are for the eye and
hidden from a screen reader. His words keep the room: under 840px of list
the thread gives way, under 620px the place, and under 520px a row is two
lines with each fact on its left or right edge, Still wrong at the end of
the second. A release's heading holds its name in semibold tabular
figures, how many came back under it, and its day at the end; the jump
list names the release alone, so the day is said once. Still wrong stands at rest on a workspace's newest release
and shows under the pointer or the keyboard on older ones. An ask opens in
a 400px pane beside the list (360px under 1360px) and as a page with a
return line under 760px: his words at 16/24 semibold, its state with what
it is about, the proof, then Thread, Score (“9 of 10, by its thread”)
and Project as a `dl`, then
You said, each time in a soft bubble under its time and the thread it was
said to, with Shipped, Still wrong (the failed mark) and Dropped between.
A thread's word that an ask should be dropped is his to
confirm: the row keeps its state and says “<thread> says drop it:” in the
attention tone under his words, the reason muted after the colon, and the
opened ask says it under its state with the reason on its own line, then
Drop and Keep. A row's open control is
named by its facts in order (his words, the state, the release, the
count), and what the row shows is hidden from a screen reader.
Edits are a dialog: Ask, Same as, and Delete… which asks once more. An
empty list says “No asks yet” and one line; a first read is bones of the
list's own heading and four sample rows.

An Overview result adds a 36px return line and hairline. Back and the
thread title come first, with the type glyph beside the title. Leave
workspace, computer and model details to the thread.
Previous and Next flank the rank and total for the page's order at the
press: each master, its threads at work, then the panels. On phones, allow two title lines and reserve one character
for the slash between the numbers.

The activity column is 288px up to a third of the window. Align the
section name, glyph and foot icon 16px in, and the title and details
40px in. Use 13/20 for titles, 12/16 for details, 2px between lines and
12px per nested level. The foot meets
the chat strip on one hairline over a 36px row. Reserve 28px for Close
and 12px at the start of a chat tab. A phone shows one title. Touch
controls need at least 44px of height.

Overview's blocks, panels and rows start 16px in, with their words 40px
in, and the peek uses 16px insets and 12px gaps. The pressed view and a
picked thread use muted fill and foreground ink. Use StatusMark for
thread states across Overview, Activity and the chat picker. Each list
takes one Tab stop. Arrow keys move focus, Home and End reach the ends,
Enter opens and Space peeks an Overview thread.

## The transcript

The target is Claude desktop's Code tab with our tool icons and humanized
names kept (the plan at .temp-code/plan-h5M-bmLmzYd4.md fixes the rows,
.temp-code/plan-zY_qkaKjrxzL.md the metrics and the motion). It is tight: a
768px column (`COLUMN_MAX_PX` in surfaces/transcriptOutlineModel.ts) inside
the scroller's 16px gutter, the composer flush with it in every placement,
the root in the sans face at 13px. Whatever sits on the column (the working
strip, the load line, the no-rows line, an orchestration's fleet header, the
transcript skeleton) takes `COLUMN_MAX_CLASS`, never a width of its own; a
test refuses the old 896px anywhere in the renderer. A line outside the
scroller (the load and no-rows lines, the footer) keeps the gutter outside
the column, `COLUMN_GUTTER_CLASS` around `columnClass()`
(threads/chatSlots.tsx), never a padding inside it, so its text starts on
the column's edge at every width.

The composer is one row in its box, as Claude's: the `+` menu (28px) at the
left, the field, Send (a 28px circle) at the right, 6px from the sides and
8px from the top and bottom, so the empty box is 46px with its hairline. The
field's first line is centred on the controls' 28px line; each further line
grows the box upward by 22px while its bottom stays, and the controls stay
on the bottom line. The rows over and under the box (the slot, the queue's
heading, the row under the box, the draft row) take the box row's 6px inset,
so their first glyph sits on `+`'s axis. Under the box, 4px below it, a 24px row holds the model
at the left and the context meter and the permission mode at the right,
ghost controls in 12px muted text; past 30% full the word Compact leads
the right-hand controls (docs/LAYOUT.md "Composer (all thread types)"). The row is always there, so nothing moves on
focus, and at a narrow width it gives way in order (the meter's percent,
then the model's effort, then the mode's label, then Compact's word (under
16rem), then the model's name, leaving their glyphs). The sister's row is the one
exception: her pane is often 400px wide and the mode's seat holds fixed words
("Answers only"), so those give way first (under 25rem while Compact is in the row)
and her meter's percent stays down to 18rem; words that never change go before a
number he reads and a word that says what a press does. The row has no control for the kind of message: a
toggle named Ask stood there for a day (2026-12-06) and was removed. A
lesson it left: a ghost control's pressed look must differ from its hover
look by more than a fill a few levels apart, or a press under the pointer
reads as nothing; and a mode that resets after each send needs a mark that
outlasts the pointer. A master's `+` menu ends in
Also send to, a submenu of the other masters by name (so no row moves
under the pointer while it is open), each a checkbox row that
stays open on a press (one on another computer says where, muted, at its
row's end); the picks are one 12px line in the box above the field, on the
field's text edge: "Also to" muted, the names in foreground as one comma
run, then a 24px close ("Send to this thread only"). The send clears them. The empty thread's composer and the docked one are
one class chain. A Work thread's and Work draft's row is Work's own, in the same
place and size ("A Work draft").

| Element | Size / line |
| --- | --- |
| The prose, the person's bubble, a question's prompt, the composer's field | 14px / 22px |
| A line: a group's line, an action, a notice, an approval, the closing line | 13px / 20px in a 28px row, 32px in an open group's table (12px in); the glyph in a 14px slot, 8px to the words, so words start at 22px; each word, detail, count or time 4px from the next; a chevron or the hover actions 8px after the last |
| Counts (`+46 −3`, a failed tally) | the text's size (13px in a row and on the group line) `tabular-nums`; the failed mark 4px from its number |
| Code in a row's body: a command, its output, a diff | 12px / 20px mono |
| A code block in the prose | 13px / 20px mono |
| Inline code | one pixel under its text (13px in the prose), `rounded-sm bg-muted` |
| A connector chip in the composer's field (`/linear`) | the field's text, medium, its brand mark 12px 4px before the name, on inline code's `rounded-sm bg-muted` |
| Headings in the prose | h1 16px / 24 semibold −0.01em; h2 15px / 22 semibold; h3 to h6 14px / 22 semibold |
| A table's cells | 13px / 20px, 36px rows |

The gap belongs to the boundary between two rows, never to a row:
`transcriptRows.ts` gives each row its `gap` from the row before it, and a
row that draws nothing takes none. 16px before the first row; 32px from the
previous turn to a turn's first row; 16px from a bubble to its first reply
row; 12px between two blocks (prose, a bubble, a card) or a block and a
line; 4px between two lines; 8px from the last item to the closing line;
8px under "Load earlier messages"; 32px above and under "Load later
messages" (a jump's gap); 16px under the last row. Inside the
prose (surfaces/transcript/markdown.css): 12px between blocks, 4px between
list items and into a nested list, 20px above a heading and 4px under it,
20px around a rule, 8px between two paragraphs in an item or a quote; a
list hangs its text at 22px, like a row's words.

The lines that remain: the hairline of one card (a row's opened body, a code
block, a table, a question, failure, held-review or request card, the composer), the
rules between a table's rows and the title bar's bottom border. None between
turns and none between rows; inside an open group a hairline parts two
table rows and nothing else. A blockquote is a 2px
`border` line with muted, upright text; a table's header has no fill.

The person's message is a right-aligned bubble (`card`, `rounded-xl`, 12/8
padding, at most 85% of the column) with no avatar or timestamp, its
preamble line 4px above it, its chevron trailing and its text ending on the
bubble's right edge. Attachments sit 8px apart inside it; past twelve lines
it clamps, and Show more is a 24px target whose words keep their place. A message the person sent into a running
turn (a steer) carries one 12px `muted-foreground` word under the bubble at
its right edge, Sent, Received or Queued for the next turn, or Not
delivered in the red tone; its time is in the word's tooltip, never in the
flow, and a word that changes on screen morphs (`MorphText`)
(transcript/UserMessage.tsx `SteerLine`). A steer the model has not read
says what it is behind in Sent's place: "Reads this after the gate" (the
merge, this command, its subagent, this step, these steps, compacting),
with that call's own running time 4px after the words, tabular, in the
transcript's span words ("4m 12s"), counted up and never toward an end;
"Answer the question above first" (or "Allow or deny the step above
first") while a card of his is open, with no time (the wait is his). No
middle dot parts the words from the time. A message whose row the host
marked a question (`ask`, from a client that sets it; no desktop control
does) leads the line with "Question" in medium weight and
the foreground tone, the steer's words muted 4px after it (two facts apart
by weight and colour, never a dot); with no steer it is the line's one
word. A message he sent on from another thread (Send to thread…, Report
to Docket…) draws that message apart from his own line, inside the one
bubble and over his words: one 12px muted line, the forward glyph at 12px,
"From" (or "Reported from") and the thread's name in foreground, a chip
that opens the thread where the message carries its reference and this
window knows the thread, else words; then the message as a blockquote (the
2px `border` line, 12px in, muted, upright), four lines until Show more
opens the bubble; 8px to his own line when he wrote one
(transcript/ForwardedQuote.tsx). The model's prose is plain text.

A message has a menu, his or a thread's: a right-click offers Copy message,
then Send to thread… and Report to Docket… (transcript/MessageMenu.tsx; a
reply still landing only copies). The same two rows open from one Send
icon (the forward glyph): on his bubble 24px left of Copy on the bubble's
own reveal, under a reply among the closing line's actions after Save as
note. Both rows end in "…": each opens the picker ("Send to thread", below).
A master's sister reads the same way (docs/agents/sister.md "Select, copy
and the menu"): her page's words select and copy as a transcript's, a
right-click on an answer or on his question offers Copy message alone (her
session is no thread to send on from), and the row that ends an answer
holds the closing line's Copy at its right end, after Fold, its glyph on
the column's edge under the question's time, shown at rest as that row's
Tell the master is.
Between paragraphs, the actions since the last paragraph are one muted line
("Created diag.ts, ran a command +46 ▾") that opens into a table under it, as
Claude's: one hairline frame with a 12px radius from the prose's edge across
the column, no fill, one 32px row per action with its words 12px in and a
hairline between two rows ("Created diag.ts +46 ▸", "Ran npx convex dev… ▸",
"Read types.ts ▸"), verb muted, object in foreground, counts green and red, a
caret per row. Every row of the list sits on one grid (transcript/stepLine.ts):
glyph, verb, target, counts, extras, caret, each slot only when it has
something: the glyph 8px from the verb, verb, target and counts 4px apart,
the extras and the caret 8px after the last value, 32px a row in the table; a call that names nothing reads its
verb alone ("Ran a command"), a connector's call names the connector
("Cosmic Admin  Build get"), a todo update's tally sits muted in the counts
slot, and a host step folded in reads verb then target like a call. A row's opened body is the row's lower part under one hairline inside an
open group's table; a lone row's is one card (a hairline, `rounded-lg`,
`bg-card`, 12px inset, from the row's glyph to the column's end); an edit's
diff takes the same card with its tints running to its edges. A lone command
opens a card headed by its tool name with the command in mono and its output
under it. An output shows whole, never cut: past 320px (`max-h-80`, sixteen
20px lines) it scrolls inside its own box, the one nested scroller "Scrolling"
allows, with no fill of its own (it sits in the card) and no "N more lines";
its Copy shows at the box's top right on hover and takes the whole output.
The box's cap is its row's height once open: the window measures it like
any row, with no containment. File changes keep their counts on the line and their diff behind
the caret.

The group the turn is working in opens on its own once it holds two calls:
the line folds open above the first row and the rows glide into their hang.
While it works it shows its newest five rows, the line still naming them
all, the running ones included; a call still running is no row (the working
line under the turn says it) and lands as a past-tense row once it settles.
When the work moves on (the model writes again, or the turn ends) it waits
`FOLD_HOLD_MS`, its last row landing, and folds. A person's hand decides for
that group from then on: toggling its line or opening a row's body inside it
ends the automatic open, window and fold, and a group opened by hand shows
every row, its thoughts among them. A step waiting on the person keeps it open; a paused turn holds it
as it is; a group that mounts while working shows open with no motion, one
that mounts settled shows closed. Live
background work is the right panel's Activity section; a task that settled
is one step of the run it woke ("Task finished  deploy the preview  22m":
its run time once that is a minute, in the tally's place), never a row of
its own, and it opens onto what the task printed. A call that held its
turn a minute or more carries its run time the same way ("Ran the whole
suite  42m"). No timestamps
in the flow; the closing line says what the turn took and nothing else. A
live turn's time is the slot above the composer's: the transcript draws
the closing line once the turn is over, and a paused turn is not over (only
a surface with no slot, the fleet's agent detail, draws the live state as
its last row, working on the still dot under the working line's moving mark). A thread still watching ends in its line (what it runs or waits on) with its
age, in the place of its last closing line, on every surface; in a pane it opens what
it names: that command's output in the Activity section, or its subagents.
An approval card carries the amber glyph and its two buttons, not the
word; the call's row above it keeps its tool icon, so the mark shows once,
and reads as asked, in the plain verb ("Remove the build output"), since the
call has not run; the toast that asks for it says the same. A question has
no row over its card: the card is the question, and its answered lines say
what was picked.
A computer code card (a thread asked for his one-time code) is an approval
whose first press reads Enter code…, as an add-on's key card reads Enter
key…: it opens the small dialog "Enter the code", the site in the app as its
subtitle, the window the thread asked from (at most 240px tall, the
transcript's picture outline, bones while it loads, nothing when its host
no longer has it), one field named by the page's field ("Code" when it has
no name) and Cancel and Enter. Settled it reads Code entered, Denied, or No
longer waiting once the field went or the turn stopped. Its toast's press
opens the thread, since a toast has no field.
A box thread's code card on this Mac is a Mac bridge card in the same
words: "Enter the code for Cloudflare" as its title, the field and the app
under it (`text field "Code" in Google Chrome`), no window fact since the
site is the title's, Enter code… and Deny; Enter code… opens the same
dialog. Its toast's Enter code… opens that dialog where he is, and the
dialog goes with the card when it lapses.
A thread's request for his press (its `outbox_request` call) stands in
the call's place as the question's frame (a hairline on `card`, 12px
corners, 16px inset): the Outbox glyph, muted, never amber (held is not
Needs you), the request's one name at 14px medium (the same words on its
Outbox row, on Today and after Away: "Send 3 mails to 3 people and discard 1
mail"; the press counts what is ticked), "You asked: "…"" muted under
it on the head's text column, the summary list (36px rows parted by
hairlines: tick, kind glyph, act, what it is about, a side word, a chevron
that opens the item in place; under 448px what it is about goes and the side
word stands under the act on the act's left edge, on every row), then Not now and the press (Send N, Discard
N, Approve N when the actions mix; "Send 2 of 3" when fewer are ticked than
were asked) at its foot, right-aligned; "You asked" shows only on a request from
before, when a thread still quoted him. A row opened in place
carries its own presses under the item, a ghost Discard on the text edge and
a secondary "<Verb> this one" ("<Verb> now" on a later send, whose time the
thread proposed reads "Goes Thu 8:00 AM" at the row's end); every kind is pressed from the card, a live
screen's act too; an out-of-date row reads "Out of date" at its end, has no
tick, and opens to a ghost Discard and a secondary "Ask the thread again". Return presses the ticked rows while
the focus is inside the card, never from a button, field or menu. While a
press of several runs, the foot is a 4px `Progress` beside "5 of 17" (12px
muted), each row spinning until its own end lands. A row that
dies leads with "Discard", its act muted. A row rewritten since the thread
asked shows an empty tick he cannot take, "Changed since asked", and its
chevron reads "Review the change"; the tick is his once he opens it. Pressed, each row shows
its result where its tick was; then the head sums them, with the rows he
left out ("Queued 1 in LifeOS, 1 not sent, 1 left out") and the foot says "by you at 9:41 AM" with, for what did not go,
Send again (a Send), Pick a new time… (a Later, its new time said before it
goes), or Open in the Outbox (an item that moved since or may have gone).
When every row he pressed went, the card folds to its one muted line (what
happened, "by you at 9:41 AM", "Deleted 7, moved 3" where it deleted). A card,
the Outbox's ticked summary or an item's detail whose rows delete something of
his leads with the destructive callout (`Alert`, error tone, 13px, held at the top
while the rows scroll): "Deletes 7 files. 2 cannot be put back."; each such row
ends with the same mark and "Deletes" or "Deletes for good" in the destructive
colour, and the press reads "Approve 12, deleting 7". Unticking a deleting row
changes the line and the label at once; no second dialog asks again. A row
that deletes three or more things says their count and place as its act
("Delete 14 items from Esports Staff, General") and names each thing under it, 13px on the act's own text edge
(50px), no bullets and no glyphs, in the row's own colour, each name
wrapping whole: all of them up to twelve, else the first ten and a ghost
"Show all 14" that opens the rest in place and leaves the focus on the list;
a folder among files carries a muted 12px "folder". Every row that deletes
wraps its act whole, so a name in it is never cut. Opened in place, the
item's own view lists its files, each name wrapping whole beside its glyph
(FileActView.tsx), and the names under the row give way. The
head counts what the rows change and names it as the callout does (files,
folders, or items when both: "Delete 14 items"); the press's "deleting N" is
everything it takes away, in things (what it deletes and the originals its
moves delete). While the job's "Approve everything automatically" is off,
the foot starts with a muted ghost "Approve everything automatically…" on
the text edge, apart from Not now and the press at its end (it takes its own
line when the card is narrow; in the page's bar it stands after Not now and
gives way under 640px, where the press keeps its place); it spins while the
host counts what waits, then opens the question the job's Settings asks, and
turns nothing on by itself. A held item's Send menu ends with the same
words, "Approve everything automatically…", under a separator of its own. A
Result whose Undo left some things as they were reads "Partly undone" on its
row and in its toast, with what was left at the end of its words, when
something went back, "Not undone" when nothing did, and "Undo unconfirmed"
while no writer has confirmed anything and the outcome is unknown — the row
claims nothing either way and keeps its Undo. A thread's later ask joins its open card,
and an older call's place is one muted line, "Joined the card below". A
tick holds only while its row keeps the receipt it was given for. A held
interrupt toast (a request, a held act) takes the Outbox's muted glyph, never
the warning. Not now, a request that ran out and a refused ask are one muted
line where the card was (the Outbox glyph, "Not now", "No longer open",
"Not asked" with the first sentence of why). A held line ("Held Send to
…") opens the Outbox on its own item.
In an open table the waiting approval is a 40px row, 6px round its raised
buttons, so their drop clears the table's clipped frame. A thought is no row: while it streams with words the working
line says "Thinking" with the block's seconds 4px after it, tabular and
muted, and its finished sentences arrive in the reasoning column under the
line (14px on 22px lines, muted, 8px between paragraphs, 192px at most
then scrolling, the cut edge fading 32px; Thinking alone until the first
words); once it ends the column folds away, and the thought shows only in a
group opened by hand, as its whole text in the entry's place (the thought
glyph in the glyph slot, the markdown in the column's type on the text
column; no word, no chevron, no duration). Each live
turn ends in one working line, from Send to the turn's end: the working
mark, then the phase's words in the shimmer (one running call by its verb,
muted, and its object in foreground, with an edit's live counts, or a
chevron that opens a command's or a tool's body under the line). It folds away
while a step waits on the person (the card says so) and while the turn is
paused, and comes back in the same element; a Stop turns it into Stopped at
once. When the turn ends, and its text has finished appearing, it becomes the
closing line, which reads "Worked for 2m 4s" ("Worked" until the time lands; "Worked for 8h 3m" from an hour on, never "483m"), its copy, note, send, hand-off and second-opinion
buttons showing on hover or keyboard focus; a turn the person stopped
closes on "Stopped" instead, with the same buttons. Every notice (a gate, a review, a compaction, a
pass, a batch, a second opinion asked of another harness) is one muted
line with a glyph, a lead in medium weight and its details as one muted
comma run after it ("Release passed on master, release-277"); a phrase stays whole in the run, so a lead that needs its preposition keeps it ("Gate failed on") and a label ends in ":" ("Answered Approach: Fast, Small"); only a held review, a failure and a
thread's request for his press are cards. A compaction is one line that counts from its start, takes
its outcome in place and reads "Compaction stopped" when its turn ended
without one; its lead and details follow the same rule ("Context compacted
414K → 3.6K, 1m 29s"). The host's steps of the agent's work fold into the run they sit
in, as calls do (a report leads the run after it and never joins the one
before: it opens a turn of the thread's own): a subagent spawned (on its call's row, one row per child
for a batch), each agent that settled ("Finished", "Failed", "Needs you",
"Stopped" or "Paused", then its title, behind the state's glyph), a
finished task, the check on idle tasks, a gate or release outcome, a review
that merged, the turn pass, the plan's build hand-off, a merge the batch
made, and what happened while the person was away (a decision the thread
noted, a question the host answered for them, an approval it skipped). In a master's chat the reports themselves fold once more: from the first
report after the person's message, everything the master did and said for
its threads (each report wakes a turn of its own) reads as one line of the
same kind, the agents' glyph, "14 reports from threads", the failed mark
with its count when some were failures, a chevron
(transcript/ReportFold.tsx). The master's last words (with whatever
it ran, raised or was told after them), the turn under way and a step that waits on
the person stay outside it; under two reports nothing folds. Only a hand opens
or closes it (a jump to a row inside it, a search hit, opens it and lands on the row), with no motion but the chevron's turn: the rows it stands
for then follow it as the transcript's own rows, at their own gaps, and
the press holds the page where it is (the transcript stops following its
end, so the line he pressed never leaves from under the pointer). An
away line is the host's words, muted; a question leads with its still help
glyph and an approval with its lock, both in the muted tone, and a decision
has no glyph. A held review, a failure, Stopped, compaction, "Batch done" and
account-gone stay lines of their own, and so does a landing that ended
short with no call left to answer it: "Landing cancelled" or "Landing
refused" under the merge glyph, "Merged but not pushed" or "Not known
whether it merged" under the failed mark, each with the branch and where
it was going, then, for a cancel or a refusal, why: the host's sentence
set into the comma run, lower case at its start and with no full stop, and
with no running clock (where the landing was, never "3m 12s so far"). The
two under the failed mark say no more than that: their lead is the whole
fact, and the host's sentence for them is git's own. A review he merged over is one
line, "… merged anyway", its caret opening the blocking findings he
overrode with the minor ones; no second row repeats it, and the override's
own row, where its hold is not loaded, opens the same findings. Merged
here with a push that failed, that line is "Merged but not pushed", the
branch and where it went, "over 2 blocking findings", under the failed
mark, with no Merge anyway left on it. Every settled
review line wraps rather than cutting its verdict, and a finding the
reviewer only found plausible says "Plausible" first on the line under its
summary. Every agent row names its agent by
title, the one bright text on its line (28px alone, 32px in a table), and an open wait is no row:
the working line says "Waiting on <title>", drawn like a call: "Waiting on"
muted, the title (or "2 subagents") in foreground. A handoff keeps its bubble: its text is the person's brief. The
left side, where the column leaves room, lists the person's own messages,
one line and a clock time each, the one being read in foreground
(`TranscriptOutline` on `JumpList`; docs/LAYOUT.md "Chat"). A
question card sets the sans face; mono is for code inside it. It is the one
card the transcript allows: a hairline on the card fill, 12px corners and a
16px inset (`QUESTION_SHAPE`, surfaces/QuestionCard.tsx; the held review keeps
`CARD_SHAPE`), and inside a `bg-card` body it draws no second frame. Its title
is 14px medium by the amber Needs you glyph, flat: the shown question's
header (the set's first while it has none of its own), so no label trails a
prompt; a set of more than one question ends the title row with where the
person is ("2 of 3", 12px muted, tabular). Its question is at the prose's 14px on 22px lines, its options a
flat list of 36px rows 4px apart (a menu row's 8px radius, 8px above and
below the 14px label's 20px line) with an option's description as a muted
13px line under it; the 20px key cap sits on the label's first line. Selected
is the row's fill (`foreground/10`) and the cap turned primary, never a
border on the row; a multi-select question's cap is a hairline box at rest
and a check once picked, so several read as several before a click; hover is `foreground/5`, a press `foreground/12`, all at once. A
single-choice question is one tab stop whose arrow keys move the choice (the
letters pick as well), and the free-form row wears the one focus ring while
its field holds the focus. Its
actions end the card 16px under the options, right-aligned 8px apart, the
raised buttons at `sm`: Back and Skip `secondary`, Next or Continue (with ⌘⏎)
`default`, enabled only once the answer is ready (a checked free-form row needs its words, whatever else is
checked); Back arrives at the group's start, so Skip and Next never move. A set of several
questions, each with an option marked "(Recommended)", starts the row with its quiet verb, Take all recommended:
a `ghost` button at `sm`, its words on the card's 16px inset (the fill reaches 10px into the padding, as an
option's does), held with Skip and Continue and absent for a key that may only read; in a column too narrow
for both, the steps wrap under it as one group. Every action
row ends in a caret: it turns on a row that opens a body and stays still on
one that opens its file.

A computer call that returned a picture the model asked for stands as its
own row where it settled, as a published page does: its line as a lone
step, then 8px under it the picture at the column's width in its own shape,
at most 320px tall (two to four in one line 8px apart, each at most 240px
tall and keeping its shape), `rounded-lg` on the `image-outline` edge, a
`Bone` in that shape while it loads (until the image itself has loaded,
not only its address), a click opening the lightbox from
it; a file its host no longer has is one muted line in its place. A
read that did not answer (the host out of reach) is not a picture that is
gone: however many of a line failed, one red line under it says so
("Couldn't load this picture", "Couldn't load these pictures") with one
Retry, which asks every failed picture again and spins until they answer,
the pictures that loaded staying in the line; an image that does not load
after its host answered is such a failed read too. While the host cannot
answer at all (offline, asleep, signed out), its sentence ("Mac mini is
offline") stands muted in the red line's place, with no Retry, and the
pictures are read again when it is back. A running
computer call is told by the working line in the host's words ("Clicking
Save in TextEdit"), and a held one says the scheduler's line whole.

## Restraint

No cards within cards. No glows. No decorative badges or chips. No
repeating the same data twice. No over-explaining: states are shown, not
narrated. No colour without meaning. No shadows on docked UI. No left colour
bar for focus or selection (a focused or selected row is a `muted` fill).
No bullet points in the UI. A toast never covers a control: the stack sits
8px above the focused thread's strip, 16px inside its column's right edge
and no wider than that column less 16px a side (`toastInset` in
components/ui/toaster.tsx, measured from the footer `ChatFooter` registers in
lib/toastAnchor.ts); while that thread's waiting card (a question, an
approval) or the composer's open `/` or `@` menu is wholly in view, 8px above
it instead (`registerToastSeat`, `seatRect`), though never higher than 8px
under the top of the card's scroller: over a card that fills the transcript
the stack lies on the card's empty upper edge, clear of the title bar and the
card's foot, and where the stack (`stackHeight`) cannot fit in the scroller at
all it sits above the strip; back above the strip once he
answers, scrolls it away or the menu closes; a thread with no rows yet (a
draft docked in a split, a held thread, one still loading) seats the stack
above its footer all the same (a folded, inert column seats nothing, so
a master view whose chat is folded seats the stack at the window's
corner); and 16px from the window's corner where no thread is focused or a
page (Inbox, Search, Settings, a Work view) lies over the board (App asks the
stack again as the page opens and closes), or where the anchor's rect is no
footer on screen (a side lost, a hidden pane's zeros, one off the window).
Wherever it sits, the stack stays 16px inside the window and inside the part
of its column the window shows. Nothing is said twice: the thread
on screen, the one whose footer holds the stack, gets no toast for its own
approval wherever the focus sits, and a thread whose approval a toast carries
is left out of the Needs you banner, and a thread stopped on a usage limit is
the limits strip's (under its provider's usage row in the rail's foot, with
Resume all and Resume as Opus), never the Failed banner's too. Confirmation dialogs only for destructive,
irreversible actions. Every spacing and timing value is a token we can name.

A toast is one line, an optional second, at most one action, and leaves on
its own, but for one kind: the held ask. An approval (chrome/ApprovalToasts.tsx),
a computer's Allow and its asks (ComputerAllowToasts.tsx, ComputerAskToasts.tsx)
and a Mac bridge card (MacBridgeCards.tsx) hold two presses (Allow and Deny,
or the ask's own two), stay until answered or until the ask goes, and draw no
close; the title opens the thread that asks (one line: in a narrow column it
ends in an ellipsis before the pair), and the stack keeps the same seat
as every toast. For a key that may not approve there is no pair: the line
under the ask says who can ("Answer from a computer that manages the box"),
as the card does. Whether a held ask gets a close, as a batch's failure toasts
have, is the owner's call; until then it has none.

## Verifying without a dev instance

A renderer change proves itself with a jsdom DOM test beside the component
(`*.dom.test.tsx`, `NODE_ENV=test npx vitest run <file>`), the renderer
typecheck (`npm run typecheck:web`) and, for anything visual, a static
render through `html_preview` (render the component with
`react-dom/server`'s `renderToStaticMarkup` against `out/renderer`'s CSS,
or a hand-written HTML sketch of the same tokens). The one electron-vite
build per branch is for `bun run check:bundle`; the index chunk stays under
5 MiB + 16 KiB and imports no lazy surface statically; no Base UI primitive
is in the first paint (the dialog rides the dialogs chunk, the confirm's with it, its queue alone staying; the tooltip defers its primitive, the menus and popovers
ride the menu chunk (drawn by their parts through components/ui/lazy-menus.tsx), and every select the select chunk: the composer's pickers and every
`ChoiceSelect` draw the same trigger, at the caller's size and width, until it
lands, components/lazy-select.tsx).
