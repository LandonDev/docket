# The phone in light: what was checked, and what is left

The phone was checked in light on 2026-11-19, before it took the desktop's
look.
A helper on the Mac ran the simulator proof's shell, threads and work sets
headless on an iPhone 17 Pro (iOS 27.0) and read the 66 light shots; ratios
are measured from the PNGs. Work screens 30 to 46 were read from a sheet of
thumbnails, not one by one: they showed only the patterns below, and a small
item on one of them could have been missed. Floors: text 4.5:1, a glyph 3:1.

## Closed: the desktop's values

Rows 1 to 19 were left for the owner. The build "The phone wears the
desktop's look" answers them on his behalf: the phone takes the desktop's
tokens in both themes (docs/IOS-DESIGN.md "Visual system", "Colour"), read
from src/renderer/src/index.css by scripts/gen-ios-tokens.ts into
Design/TokenValues.swift and held there by scripts/ios-token-parity.test.ts.
The desktop's lib/tokenContrast.test.ts holds the same values to its
contrast contract. What that does to each group of rows:

- **The label roles** (rows 1 to 7, 13, 15). The root sets the desktop's
  three inks as SwiftUI's primary, secondary and tertiary styles, so
  `.secondary` is `muted-foreground` (`#545860` light, 7.1:1 on white) and
  `.tertiary` is `faint-foreground` (`#777a82`, 4.3:1 on white), kept for
  what may be missed. The meta, heading and stamp steps name `Ink.muted`
  outright, and a stamp is `caption` (12 pt), not `caption2`. Each surface
  moved a `.tertiary` that carried a fact to muted. `Tint.quiet` is
  `Ink.muted`.
- **Headings** (rows 2, 4, 5, and the band titles once fixed by hand). No
  list has a gray band now. `SectionHeader` is the desktop's heading:
  `footnote` medium in `Ink.muted`, named outright, so a list's header no
  longer dims it a step. No heading draws in `Color(.label)` any more.
- **A status word in a fill's colour** (rows 8 to 12, 14, 18). `Tint.success`,
  `.warning`, `.info` and `.destructive` are the desktop's tokens, which read
  4.5:1 on every ground in both themes, and the `*Text` tints are the same
  values. Discard (row 18) is quiet glass with `Tint.destructiveText` words
  in the Outbox's bars and plain `foreground` words in a transcript's held
  line. Amber is for what needs him alone: connecting, paired, locked,
  asleep, queued and paused are quiet marks, and no small text that carries
  a fact is faint.

- **The pass dot** (row 16). The board draws no pass colour, as the
  desktop's does not; "Pass 2" names the pass.
- **Shared values** (rows 17, 19). The Purdue dot is the desktop's
  `--sector-purdue`. The accent asset is `primary` (near-black in light,
  near-white in dark), so alerts, menus and work-kit's ink are neutral; a
  caret and a selection take `accent` (`#0d63d3` light), a link `link`
  (`#0a55b8`). Undo is plain `foreground` words; Post and Send write
  `primaryInk` on `primary`.
- **Rows 20 to 22**, in work-kit's LifeKitUI (a mail avatar's initials, the
  mail sector menu, a task's open circle and its late date), are closed too:
  the kit's screens and sheets take Docket's paint through `LifeLook.docket`
  (docs/IOS-DESIGN.md "What stays"), its three inks Docket's with the faint
  one taking `Ink.muted`, its late `Tint.destructive` and its accent the
  neutral `primary`, so row 21's menu no longer draws a secondary of blue.
  Not measured from shots.

## Left

- **Not measured again.** None of the new look's light shots has been read
  for contrast; the ratios above are the tokens', not the screens'.
- One check in the work set failed that is not a colour: "Away went on and
  off from the phone (never on)". The slides check did not run (no
  python-pptx on the Mac).

## The findings, as read on 2026-11-19

Paths are under ios/TempCode/Sources, and the sources are as they stood
then; many of those files have changed. "Smallest fix" is the helper's;
each changes light only.

| # | Shot | Element | Ink / ground | Ratio | Source (current) | Smallest fix |
|---|---|---|---|---|---|---|
| 1 | orch-*, impl-board | model mark "low"/"High" | #dfdfdf / #fff | 1.33 | Thread/Master/MasterStyles.swift:92 `.foregroundStyle(.secondary)` nested in `.textStep(.stamp)` = quaternary | drop the nested `.secondary` (and see #3) |
| 2 | orch-fleet, impl-board | section count "3/3", "2" | #d7d7dc / #f2f2f7 | 1.29–1.70 | Design/LiveText.swift CountText → .stamp, in SectionHeader | follows #3 |
| 3 | every shot | stamps (4m, 5m), repo, host, env ids, model, branch, search footer, diff path and line numbers, settings version, task counts "1/3" "0 of 2", chevrons | #bfbfbf–#c5c5c7 / #fff or #f2f2f7 | 1.70–1.84 | Design/Tokens.swift:162 `TextStep.stamp` = `.tertiary`; also `Color(.tertiaryLabel)` at Design/ThreadRow.swift:95, Shell/SearchRowViews.swift:127, Shell/InboxStore.swift:134, Hosts/HostDot.swift:31 | stamp step in light: #6e6e73 (5.07 on #fff, 4.54 on #f2f2f7); dark keeps tertiaryLabel |
| 4 | orch-fleet, impl-board | section header "Running", "Waiting", "Changes" | #bbbbc1 / #f2f2f7 | 1.71 | Design/SectionHeader.swift:23 `.textStep(.meta)` drawn dimmed on Surface.chrome | same token as #3 for the header title |
| 5 | archived | branch "master" in header | #e2e2e3 / #fff | 1.29 | Design/SectionHeader.swift:31 `.tertiary` | follows #3 |
| 6 | 07, 07b, every thread shot | composer "This key can read but not act" | #c1c1c3 / #fff | 1.75 | Thread/Composer.swift:553 reason passed as TextField `prompt` | draw `blocked` as `.textStep(.meta)` Text, keep placeholder for the empty draft only |
| 7 | 01b | shelf chip "Master" | #b9b9bb / #eeeeef | 1.69 | shelf chip label, tertiary | follows #3 |
| 8 | 03, 03b | status words: "Approved" green, "Changes requested" orange, "Your review" blue, "Checks failing" red | #34c759, #ff8d28, #0088ff, #ff383c / #fff | 2.22, 2.31, 3.52, 3.57 | Shell/InboxStore.swift:129–133 tone → Tint.success/.warning/.info/.destructive (Tokens.swift:11–17) | add `successText` (#1e7b34) and `infoText` (#0066cc, 5.0 on #f2f2f7) and use the *Text tints for words |
| 9 | orch-fleet | "Waiting for approval" on needs-you band | #ff8d28 / #fff6ee | 2.16 | Tint.warning on Surface.needsYou (Tokens.swift:15, 47) | Tint.warningText |
| 10 | 03c, impl-board, chat-chip, orch-fleet | diff counts "+16" "+140" "+12", "+" sign | #34c759 / #fff or #f2f2f7 | 1.95–2.22 | Thread/DiffStyles.swift:83 DiffPalette uses Tint.success | `successText` light #1e7b34 (5.3 on #fff, 4.8 on #f2f2f7) |
| 11 | 03c | diff "−6", "−" sign | #ff383c / #f2f2f7 | 3.12–3.20 | DiffStyles.swift DiffPalette uses Tint.destructive | Tint.destructiveText |
| 12 | 01b | card "Done:…" and "…hit its 5-hour limit" | #c55300, #e9152d / #f2f2f7 | 4.08 | Tokens.swift:27–28 `legible()`; comment claims 4.5 on group | darker light values: #b04a00, #c8102e (4.9 and 5.3 on #f2f2f7) |
| 13 | 01, 01b, 03, 03c, 05, chat-chip, orch-fleet, impl-board | secondary text on #f2f2f7 / #fff: Home status card, workspace titles, inbox notice, settings footers, "Lines 118–143", "Orchestrating", "5m 13s", done task titles, error card body | #79797b–#8a8a8e | 3.24–3.89 | system `.secondary` (TextStep.meta, Tokens.swift:161) | meta step in light: #636366 (5.9 on #fff, 5.3 on #f2f2f7) |
| 14 | 01, 01b, 03, impl-board, chat-chip | glyphs: green task glyph, check marks, orange dot and pause, progress bar fill | #34c759, #ff8d28 / #fff or #f2f2f7 | 1.99–2.31 | Tint.success/.warning (Tokens.swift:13, 15) | success and warning glyphs use the *Text tints in light |
| 15 | 01, archived, orch-fleet | quiet/asleep dot, queued ring, spinner | #aeaeb2, #a4a4a7 / #fff | 2.21–2.49 | Tint.quiet = systemGray2 (Tokens.swift:23); spinner default tint | Tint.quiet light → #7c7c80 (4.2 on #fff, 3.7 on #f2f2f7) |
| 16 | impl-board | pass dot | #10b981 / #f2f2f7 | 2.27 | pass colour from data, Thread/BoardStyles.swift:27 | darken pass hues in light by 20% lightness |
| 17 | w01-home | Purdue sector dot | #be9946 / #fff | 2.68 | Work/WorkStyles.swift:18 purdue light (0.744, 0.599, 0.275) | light (0.627, 0.498, 0.184) = #a07f2f, 3.77; dark unchanged |
| 18 | w03, w08, w15 | "Discard" button | #ff383c / #fcfcfc | 3.48 | Work/OutboxItemScreen.swift:239 `Button(role: .destructive)` (system red) | `.foregroundStyle(Tint.destructiveText)` |
| 19 | w15, w16 | accent text "Undo"; white on "Post"/"Send" | #007aff / #fff | 4.02 | Assets.xcassets/AccentColor.colorset light (0, 0.478, 1) | light (0, 0.4, 0.8) = #0066cc, 5.6; dark entry unchanged |
| 20 | w22 | mail avatar initials | #686868 / #d1d1d1 | 3.65 | work-kit swift/Sources/LifeKitUI/Kit/PersonAvatar.swift:33 `.secondary` on `.quaternary` | light #545456 (4.95), in work-kit |
| 21 | w23 | mail sector menu "Purdue" | #7fbcff / #fff | 1.99 | work-kit swift/Sources/LifeKitUI/Mail/ThreadView.swift:113 `.secondary` in a Menu label = secondary of the accent | `Color(.secondaryLabel)`, in work-kit |
| 22 | w27 | task open circle; overdue "Yesterday" | #bfdeff, #ff383c / #fff | 1.39, 3.57 | work-kit Kit/TaskRow.swift:88 `.tertiary` in a Button; :135 `Color.late` | `Color(.secondaryLabel)` glyph; late = destructiveText |

Near misses, still under 4.5 for text: "Worked for 1s", "Implementation", "Off", off house rule (w20, Work/HouseRulesScreen.swift:84), read mail senders (w21, w22) #7f7f7f / #fff at 4.00 (fixed by #13).
