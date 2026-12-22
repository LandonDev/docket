# UI standard: Kobra on Base UI, docs/DESIGN.md wins

- docs/DESIGN.md is the standard every renderer change follows and wins
  every conflict with a skill, a library default or a brief;
  `src/renderer/src/components/README.md` maps each class of UI element to
  the one component under `src/renderer/src/components/ui` that renders it
  (Kobra on Base UI, adapted flat to the tokens at the top of
  `src/renderer/src/index.css`, to `chrome/icons` and to the motion tokens;
  `StatusMark` is the one status vocabulary, drawn as two spans (the word
  medium in its tone, the detail regular and muted 4px after it; a list of marks sets the word in a 76px column with `STATUS_COLUMN`, so its details share an edge; `still` (working as a
  dot) for a line under a row that already spins, so a row has one moving
  mark), a plain
  string only as "Word: Detail" (`plainStatus`), never a run of spaces
  (`lib/spaceGuard.test.ts`), `threadStateOf` turns a wire
  status into its state; `TypeGlyph` (surfaces/threads/TypeGlyph.tsx) is
  the one coloured type glyph, each type's tint a `--type-*` token on the
  glyph alone, `THREAD_MENU_ICONS` its menu-row form, a test in
  threadTypes.test.ts refusing any other read of `THREAD_GLYPHS` and
  lib/tokenContrast.test.ts holding the tints to 3:1 and lib/typeTint.test.ts to 30° from amber and red;
  sonner is the one toast stack, seated 8px above the
  focused thread's strip and inside its column (no wider than it less 16px
  a side, so a master's chat beside its board holds it), at the window's
  corner while a master's chat is folded, `toastInset` in
  components/ui/toaster.tsx). Nothing in
  src/renderer writes a literal colour, duration or curve, and no bullet
  lists appear in the UI. The motion guard has no application timing
  exceptions: CSS uses the motion tokens, JavaScript uses `lib/ease.ts`,
  the spinner's turn is `SPINNER_TURN`, the working mark's dots `MARK`, the
  working words' shimmer `SHIMMER` and the word morph `--dur-swap-out` and
  `--ease-swap` (`EASE_SWAP`), all in lib/ease.ts and the token layer.
  The springs are `SPRING_LAYOUT` and `SPRING_GLIDE`; a drag settles from
  where it is drawn with the pointer's speed (lib/drag.ts `releaseVelocity`,
  `rubber`). Every popup moves on transitions, its entry CSS `@starting-style`
  (Base UI sets no starting status on a popup mounted open), its exit
  `data-ending-style`; a dialog or sheet dims behind it with the `scrim`
  token. A plan, a board's plan and a report read at `AgentMarkdown`'s
  document size (15/24).
- Settings rows and sections use `components/page.tsx` (`PageRow`,
  `PageSection`), which pass native props and data attributes to their roots;
  `surfaces/settings/hosts/Group.tsx` still exports them as `Row` and `Group` for
  the few files that import them by those names (the Hosts page itself is gone).
  A section's failure is `PageError` and its empty state `PageEmpty`, one
  line in a row's place (`lib/pageLineGuard.test.ts` refuses a hand-built
  one); its wait is `PageRowsSkeleton` in its rows' shape; a page reads its
  host through `useHostRead` (lib/connection/hostRead.ts: waits for the
  socket, a deadline, Retry, never a value made up from a failure); facts
  on one line are `Facts` (4px apart, commas between, `lib/factsGuard.test.ts`).
- Use `text-xs` for 12px. `lib/typeScaleGuard.test.ts` refuses the literal
  `text-[12px]` in renderer source.
- A time he reads is `clockTime`, `dayTime` or `sinceWords` (lib/duration.ts),
  or `clockWords` and its kin (shared/etaWords.ts): 12-hour, in the zone of the
  device he reads on, made from an instant the host sends, never a host's
  words. `lib/clockGuard.test.ts` refuses `toLocaleTimeString`, a 24-hour cycle,
  `HH:mm`, an hour format without `hour12: true` and hours glued to minutes in
  renderer, shared and host source; its list of exceptions is field values and
  parts, each with its reason. Known limit: the formatters are cached, so a
  device time-zone change while the app runs keeps the old zone until it
  restarts (END-SWEEP.md).
- Colour comes from the tokens in both themes: a value that differs by
  theme is a token with a value in each block of index.css, text is
  `foreground`, `muted-foreground` or `faint-foreground` (never an opacity
  of one), a link is `link`, and a solid fill names its `-foreground`.
  `lib/tokenContrast.test.ts` holds every pair to the contrast contract and
  `lib/colourGuard.test.ts` refuses a `dark:` utility, a `.theme-light`
  selector outside the token blocks, black or white by name and text as an
  opacity. Dark is held as it was while light is built
  (`lib/darkHeld.test.ts`): a new look goes in light's value and dark keeps
  its own ([appearance.md](appearance.md) "Dark is held"). Look at both themes:
  `ui:preview --shot` writes each.
- Every `overflow-y-auto` class string names its horizontal policy:
  `overflow-x-hidden` for lists or `overflow-x-auto` for content that needs
  both axes. `lib/scrollerGuard.test.ts` enforces this without exceptions.
- Cut text uses `TruncateTip`; fitted text mounts no tooltip trigger.
  It measures truncating text inside a status line too.
- Agent details use `ModelLine` before their host, branch and numbers.
  Queue effort names use `effortWord` from lib/models.ts.
- File headers, file previews and implementation tallies use `Counts` from
  `chrome/rail/changeRows.tsx`: sans, tabular numbers at the line's size,
  4px between values; it shares the transcript's numeric renderer.
- A busy button uses `BusyLabel` to hold both widths at rest.
  `lib/busyLabelGuard.test.ts` refuses bare Spinner children, including
  render slots; icon buttons keep their name on the button.
- Buttons and focus: the solid `Button` variants (default, secondary,
  destructive) are raised, Kobra's `t-raise` on the `--raise-*` tokens in
  index.css (a shadowed fill layer behind the label, pressing in to 0.985);
  ghost, outline, link and every row are flat and press by stepping their
  fill to `foreground/12` at once, never by scaling (a row drawn by hand
  takes `ROW_PRESS`, components/ui/press.ts: `/5` on hover over
  `--dur-hover`, `/12` on a press; the composer's quiet controls and every
  draft-row picker `ROW_CONTROL`; a pressed toggle is `muted`). There is one focus
  ring, index.css's inset outline, which an element outside its selector
  list joins with `focus-ring`; `lib/focusGuard.test.ts` refuses any
  `focus-visible:ring`. Neighbouring tooltips share one `TooltipProvider`
  (delays in `TOOLTIP`, lib/ease.ts). The provider is Base UI's own from
  the first paint, never a lazy swap: when it was one, the tooltips waking
  remounted all it wrapped, and a pane's More lost the menu its first press
  opened (J43, components/ui/tooltip.tsx, menus.dom.test.tsx). The
  waking does mount each trigger again, so a control kept to take the
  focus back later (a menu's opener, held from the press while the menu's
  code loads) is read through `liveTrigger`, which finds the new trigger by
  its `data-tip-id`; a menu's Escape gives the focus back that way
  (`restoreFocus`, chrome/menuBody.tsx; WorkRail.dom.test.tsx). The
  waking is never one task and never inside a scroll: the tooltip under the
  pointer or the focus swaps first, the rest in slices of about 6 ms a task,
  and none while a scroller holds `data-scroll-quiet` (ui.dom.test.tsx). A
  hover reveal is `reveal(group)` on a wrapper (components/ui/reveal.ts;
  what it covers `yields(group)`; lib/revealGuard.test.ts refuses a reveal
  without `--delay-hover` or on focus-within), a
  disclosure chevron is a ChevronRight turning `rotate-90` on
  `DISCLOSURE_CHEVRON` (components/ui/disclosure.ts), with no timing of its
  own beside it and never a 180° turn (`lib/disclosureGuard.test.ts`; a menu
  trigger's chevron is a still `ChevronDown`), a bounded log is a `pre` on `CONSOLE` (components/ui/
  console.ts), no icon takes a `strokeWidth` prop, and a solid red button
  never sits in a list row (a row's remove is a ghost that turns red on hover;
  `lib/redButtonGuard.test.ts` allows a destructive `Button` only inside a
  dialog's footer).
- Every resize handle uses `hooks/useSashKeys.ts` for focus,
  separator ARIA, axis arrows (2% of the container, Shift 10%) and a
  double-click reset. Keyboard resize commits at once; `useDragResize`
  exposes `resizeTo` and `reset` to clamp, paint and save without a spring.
- The right side of a thread is one panel (`lib/rightPanel.ts`,
  `surfaces/RightPanel.tsx`; docs/LAYOUT.md "The right side"): Agents first
  and its default whenever the thread has subagents, Activity only with rows
  of the thread's own; it follows the thread its pane SHOWS
  (`rightPanel.showThread`, set by MasterView while a batch child or a
  subagent line is open in the board's place: that thread's sections and
  section memory on the pane's open state and width, read on its own host,
  the child's own view `bare`; Back hands it back to the master; an
  `AgentDetail` inside Agents moves nothing), and an empty Agents is one
  Empty, "No subagents", its title alone; a toggle in place slides it in from the edge or back
  out over the thread on transform and opacity (`usePaneMotion` in
  surfaces/threads/ThreadView.tsx), the thread taking its width at once;
  the composer's slash menu moves on the popup recipe (`POPUP_MOTION`,
  chrome/CommandPopover.tsx). Modal and
  ConfirmDialog ride `components/ui/dialog.tsx`, and every form dialog is
  Modal + ModalBody + DialogFooter (`lib/dialogShapeGuard.test.ts`). Its Changes section is one
  virtual list (`chrome/rail/changesItems.ts` through the rail's
  `VirtualRows` on a native scroller whose size comes from the
  ResizeObserver, starting from the last one seen (`sizeKey`), so a cold
  mount forces no layout; one `RowsContextMenu` for its rows, a fold's `Collapsible`
  only once it opens; `useAgainst` holds the Against group's state), so its
  cost follows the viewport in every warm tab; the host never lists the
  app's `.temp-code/` there (`APP_DIR_PATHSPEC` in
  src/main/server/appDir.ts on git status, the numstats, Stage all, Stash
  and the commit draft; a call carrying it runs without
  GIT_LITERAL_PATHSPECS).
- Verification for a renderer change: `bun run typecheck`, the tests you
  touched (every new behaviour gets a jsdom test), and a static render
  through `bun run ui:preview <module>#<Export> --props '<json>'`
  (scripts/ui-preview.ts: the component rendered by the client renderer in a
  jsdom document and read once its markup settles (400ms at most, so a count
  ticking up shows where it lands), under tsconfig.web.json so every renderer alias resolves,
  inside the built stylesheet in dark and light, written to /tmp/ui-preview
  or `--out <dir>`, `--fresh` compiling the stylesheet from source in the built one's place so a
  class or token newer than `out/` draws (a page under src/hosted compiles its own, guest.css), `--shot` adding PNGs at 864 and 400px through headless
  Chrome (`TEMP_CODE_CHROME`, else Playwright's cached chrome-headless-shell),
  shown with `html_preview` or read as images; a `*.fixtures.tsx` beside the
  component renders each fixture); one
  electron-vite build per branch for `bun run check:bundle`, never the
  full suite or a dev instance. The renderer's prettier style differs from
  the root config: never run prettier or `--fix` on src/renderer.

The preview expands the renderer’s eager asset globs to file URLs. It keeps
One Docket’s feature entries lazy so the same loader can import them on demand.
List new modules that use `import.meta.glob` in `scripts/lib/previewGlobs.ts`.

### Preview sweep

Run `bun run script:preview-smoke` to render the renderer's fixture and
preview pages and check for empty fixtures or React error cards. Use
`--only surfaces/threads` to check one path prefix, or
`--shot --out /tmp/docket-previews` to keep both themes and the PNGs. This
command runs by hand. A fixture may name its component in its first comment.
A preview whose exports need different data can supply `fixturesByExport`
in its adjacent fixture file. Use `--shot-widths 864,400,1200` on a single
`ui:preview` to include a wider capture. An open portal sits below its
fixture, or inside a window marked `data-preview-stage`. A side sheet open
outside a stage stands at its edge and width, as tall as its rows, so the
whole sheet shows; in a stage it keeps the stage's height.
A preview can export a numeric `previewClock` to hold elapsed time during
the render.

A static page shows no motion. The master board's motion has its own live
scene and recorder: `bun scripts/record-board-motion.ts [--only <case,…>]
[--out <dir>] [--sheets]` bundles master/boardMotion.preview.tsx for the
browser, serves it on 127.0.0.1 and records each case's frames over the
DevTools Protocol with animations on (docs/LAYOUT.md "Motion"). The sweep
skips that file: it exports no component.
Run `bun scripts/ui-preview-pair.ts --shot --out /tmp/docket-pair` to
capture the browser pairing page with its fixture replies.

## The Docket walk

Photograph the built Linux desktop in dark and light at 1440×900, 1000×700 and 800×520.
Run `/srv/agents/work/temp-code/.temp-code/bin/heavy bun run script:docket-walk --out <dir>`
from a checkout with `out/` and dependencies. The default is a fresh folder under `/tmp/docket-walk/`.
Use `--only <scene,scene>`, `--pass owner|device|read|all` and `--theme dark|light|both`
to narrow a run. The device and read passes cover scenes where the key matters.
The walk uses isolated hosts and a loopback provider. It asserts nothing.
Look for failed poses in `walk.log` and in the pictures marked `-FAILED`.

## A control the host may refuse

A control that can only be refused is held while its host's link is down (after a 1.5 s grace, counted from
the drop): disabled in place, `components/heldTip.tsx` giving the link's words (`lib/connection/degraded.ts`
`linkWords`) as its tooltip. A control the window's key may not use is not drawn, or, where an empty place needs
a reason, says which computer can ("Send from a computer that manages the box"). A first-paint control asks
`lib/linkMayCore.ts` (`linkMay`, `useLinkMay`), never `lib/linkMay.ts`, whose table pulls every Work schema into
the first paint. `lib/docketAsksGuard.test.ts` lists every such control with its tests for a read key and a
down link.
