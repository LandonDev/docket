# work-kit: the shared private package and its pin

`LandonDev/work-kit` (private) holds the code TempCode, LifeOS and both phone
apps share: one npm package of TypeScript source at its root, with subpath
exports and no build step, and one SwiftPM package beside it (`Package.swift`,
products `LifeKitCore`, `LifeKit` and `LifeKitUI`). Its README is the rule book: how to add a
folder, when to bump `WORK_KIT_API`, what a host must add. The box keeps a clone
at /srv/agents/work/work-kit. The Work plan's architecture §2 says what goes in
it and who owns each folder.

## The pin

```json
"devDependencies": { "work-kit": "git+https://www.github.com/LandonDev/work-kit.git#<40-hex sha>" }
```

- **The `www.` form is the only one that works.** Bun fetches a `github:`
  spec, and any `git+https://github.com/…` URL, as a tarball from
  api.github.com with no token (it ignores `GITHUB_TOKEN`), and a private repo
  answers 404. Bun does not take `www.github.com` for GitHub, so it runs
  `git clone`; GitHub answers that host with a 301 to github.com, and git signs
  in there with its credential helper. On the box `agents` has
  `gh auth setup-git` (docs/box.md), so box-update's
  `bun install --frozen-lockfile` fetches it; the Mac (bun 1.3.12, gh as the
  helper) fetched it frozen from a fresh cache on 2026-11-19. It rests on bun
  not learning `www.github.com` and git following redirects: after a bun
  upgrade, run a clean frozen install before trusting it. aliax-core is
  public, which is why its `github:` pin never hit this. temp-code itself is
  public, and a clone without access to work-kit can no longer `bun install`.
- **A devDependency, like React.** electron-builder copies only `dependencies`
  into the app, so neither work-kit nor its packages (Tabler icons,
  react-day-picker) ship; the renderer and main bundles in `out/` carry what
  the app uses of it, compiled. Belt and braces: `electron-builder.yml` leaves
  out `node_modules/work-kit/**`, and `electron.vite.config.ts` lists it in the
  main process's `externalizeDepsPlugin` exclude beside aliax-core.
- **Tailwind** skips `node_modules`, so a work-kit component's classes reach
  the renderer's one stylesheet only through an `@source` line. The lines
  live in `src/renderer/src/work-kit-sources.css`, which `index.css` imports
  and `bun scripts/gen-work-kit-sources.ts` writes: one line per work-kit
  file the renderer imports (every `work-kit/…` specifier under
  `src/renderer/src`, and each work-kit file those reach), and the probe.
  Never the whole package: that put 89 KB of every primitive's classes in
  the first paint with none of them on screen (328 KB to 239 KB without).
  **A thread that starts importing a work-kit module runs the script and
  commits the file**; the pin test fails until it does. The classes do land
  in the first-paint stylesheet: a second Tailwind sheet for Work would put
  utilities in two sheets, and the later one's copies would override the
  first's in the wrong order across the whole app.
- **Host rules.** The primitives take some classes from the host's stylesheet
  (`HOST_RULES` in `work-kit/ui/host-rules`: Kobra's raised button, check
  badge, toggle, spinner bar, ring transition, two type steps). TempCode
  defines them all, on its own tokens and motion values: `t-raise` and its
  kinds with `t-raise-outline` (and `t-raise-field`, the same button standing
  as a field: the field's edge, `--outline-field-edge`) and `t-flat` in `index.css`, the rest in
  `assets/components.css`, and `text-lead` (15/24) and `text-sheet-title`
  (16/24) as theme steps. The check badge's arc does not turn by CSS here (a
  new keyframe needs a row in `lib/motionGuard.test.ts`); work-kit's own
  animation moves it.
- **A script bundle** that runs server code for plain node goes through
  `bun scripts/bundle-server.ts scripts/<name>.ts` (scripts/lib/bundle-node-script.ts,
  server mode), which writes `scripts/.out/<name>.mjs` and resolves work-kit as its
  exports map says, as vite and vitest do. Never alias `work-kit` to
  `node_modules/work-kit/src`: `work-kit/sheet/format` is `src/sheet/grid/format.ts`,
  and the alias made it a path that does not exist (the release of 2026-11-23 stopped
  on it). scripts/proofBundling.test.ts bundles every work-kit path src/main,
  src/shared and scripts import and names any that does not resolve.
- `overrides` holds `yjs` at 13.6.31, `prosemirror-model` at 1.25.13 and
  `@tiptap/pm` at 3.34.0: the one Yjs and the one ProseMirror the shared editor
  (`work-kit/editor`, BlockNote 0.57.0) runs on. The two ProseMirror versions are
  what BlockNote 0.57.0's ranges resolve to; move them only with BlockNote.
- **The editor's peers.** work-kit's `y-prosemirror` and `y-protocols` are
  optional peers, so this repo names them itself: `y-prosemirror` 1.3.7 and
  `y-protocols` 1.0.7 in `devDependencies` (exact, as work-kit names them), or an
  import of `work-kit/editor` does not resolve.

- **Waits.** Every wait in a kit screen goes through `Wait` (`work-kit/ui/wait`);
  Docket draws them as its Skullet bones through `KitWaits`
  (`src/renderer/src/work/kitWaits.tsx`), which wraps every place a kit screen
  is mounted. A kit screen mounted outside it shows the kit's grey bars.
  docs/agents/loading-bones.md "work-kit's screens".

Imports are by subpath; there is no root export: `work-kit/ui/<name>`
(`work-kit/ui/cn` for the kit's `cn`),
`work-kit/<folder>`, `work-kit/lifeos/types`, `work-kit/editor/styles.css`,
`work-kit/api` (`WORK_KIT_API`) and `work-kit/guards`.

## The guard

scripts/workKitPin.test.ts checks the pin's form and commit against bun.lock,
the interface version this tree was built for (`WORK_KIT_API` 3), the Swift
revision in ios/TempCode/project.yml, the builder
rule, the exclude, that `work-kit-sources.css` is what the generator writes
for today's imports, and a render of `KitProbe` from
`work-kit/ui/kit-probe`, compiles index.css with Tailwind scanning only its
`@source` globs and finds the probe's `[--work-kit-probe:1]` class, and holds
TempCode to defining every host rule the primitives use. It runs `lockProblems` (`work-kit/guards`) on bun.lock:
one copy each of yjs, y-prosemirror, y-protocols, prosemirror-model and
@tiptap/pm, and no `@blocknote/xl-*` (GPL) or `@y/*` (Yjs v14) package. LifeOS
runs the same guard on its own lock.

## Bumping the pin

The pin is `e8d7b08fac1b2977f103f059e09b3770c26e7975` (a guest as one person under a link: a collab token's principal may be `guest:<link>.<person>`, held to that link; `presenceName` may answer `{ name, image? }`, the host's picture or none; `EditorKit.faceFor`, the host's say on a caret's and a comment's picture, see [work-guests.md](work-guests.md) "A person under a link"; over the last pin, sheet checkboxes: a rule drawn in the host's Checkbox and ticked by a click or Space, `checkboxes` in sheet/data/checkbox.ts, and Excel's in-cell checkbox read in, `xlsx/checkboxes.ts`; over the last pin: a hidden grid's pop-ups leave the screen with it, `keepPortalWithGrid`, over v141: the mailboxes LifeOS hosts itself, provider `lifeos`: `MailClient.useMailDomains`, `useMailAddresses` and `useHostActions` (New mailbox, aliases, forwards, close and reopen, claim), the reading pane's claim line, its sender checks (`MailMessage.auth`), "Not delivered" (`delivery`) and "Download original" (`MailActions.exportEml`), and LifeKit's controls for them on the phone; v140–v136: one-time codes on the phone (`MailCode`, `LifeSheet.code(id:)` drawn by `MailCodeSheet`, `MailCodePaste`) and `MailAccount.codes`, the account dialog's One-time codes switch; v135–v132: mail views (`MailView`, `useMailViews`, `useViewActions`, a trailing view id on `useMailbox` and `useMailFind`), Settings' Notifications section (a row a mailbox, `MailSettings.wakeNotify`), `MailAccount.botSort`, and the `lifeos` mail provider; see [work-mail.md](work-mail.md); v131: `EventMeeting` and its words in `work-kit/views` (`addressWords`, `placeWords`, `joinLabel`, `meetingNames`), what LifeOS's `meet:ofEvents` and `meet:ofEvent` answer, `AgendaList`'s `meetings?`, and the phone's event sheet showing who booked and Join ([work-agenda.md](work-agenda.md)), with the mail client's Send no longer passing a save's `base`; v130: `MailClient.useNewMailFrom`, the account a new mail starts from when the host names one, which a job's mail client answers with the job's own account ([work-mail.md](work-mail.md) "A new mail's From"); v129: `SenderFace` hands the host's `Face` the `address` it draws, `MailFaceProps.address`, so Docket finds a Purdue sender's directory photo where LifeOS holds none ([work-mail.md](work-mail.md) "Faces"); v128: a link in a mail draft opens its popover (Open, Copy, Edit, Remove link; ⌘K, its editor marked `data-editor-keys="mail"`; a bare pasted address links) and a guest link chip the same popover grown with `MailKit.guestLinkActs`; v127: typing in a sheet cell works again; since fe31298, in 1.0.402, the grid's mount was `inert` while Univer set up its cell editor, so typing and pasting put nothing in any cell; the gate's `sheet-typing` row now types into the pinned grid with real keys; v126: Mail's composer draws a guest link's chip, `[[guest:<id>]]`, as one inline piece with its words from `MailKit.guestLink`, saved back as the same text; v125: an agent's edit lands in the open mail composer in place, washed for a moment, his caret kept, and a save names the version it last showed, `SaveArgs.base`, which LifeOS merges by paragraph; v124: every pop-up's positioner on `--layer-popover`, else 95, so the
Target calendar opens over a dialog or sheet; a task's due time, `dueTimed`, `formatTaskDue`, `isOverdue`, the due
calendar's `ProjectsKit.TimeField`, LifeKitCore's `TaskItem.dueTimed`; v123: a stored draft opens in the composer again, the selection bubble no longer reading a view tiptap has not
mounted; v122: Mail's drafts within reach, `MailKit.draftHead`,
`draftMark` and `draftsInHead`, and the thread name and wait on an agent draft's row; with v121's LifeKit chat
models, Swift the phone compiles). v120 gave LifeKitUI LifeOS's ledger look and `LifeLook` with `HostPalette`. It
keeps `WORK_KIT_API` at 3. The pin needs a signed Docket release.

A bump changes five pin files in one commit: `package.json`, `bun.lock`,
`ios/TempCode/project.yml`, the tracked `ios/TempCode/TempCode.xcodeproj/project.pbxproj`,
and that project's `project.xcworkspace/xcshareddata/swiftpm/Package.resolved`.
The pin test holds all five at the same revision. Push the work-kit commit,
set the revision in the pin files, and run `bun install`. A tagged kit release
also gets its `vN` tag. When the new commit adds a file the renderer's
imports reach, `bun scripts/gen-work-kit-sources.ts` writes
`work-kit-sources.css` again and that file rides in the same commit. A bump that
moves Swift (LifeKit) is parse-checked for the phone on the box
(`swiftc -parse` from `~/toolchains`) or its commit says it was not. The pin
moves forward only. On a rebase conflict in bun.lock, take the incoming side and
run `bun install` again; after the merge, `bun install --frozen-lockfile` in the
main checkout. While iterating, rsync work-kit's `src` into a node_modules of
your own (never the main checkout's link) as with aliax-core, then commit, bump
and install for real.

## The phone's paint for LifeKitUI

LifeKitUI takes a host's paint through `LifeLook` (work-kit's `swift/Sources/LifeKitUI/Design/LifeLook.swift`):
a role each for the page ground, the row ground, a sheet's raised ground, the hairline, late, warning text,
switch-on and selection, each optional, an unset one drawing what the kit always drew (LifeOS sets none). The
phone sets `LifeLook.docket` (Work/Life/WorkLifeHost.swift: `background`, `card`, `popover`, `border`,
`destructive`, `warning`, `switch-on`, `muted`) through `lifeHostLook()` beside `lifeHostEnvironment()` in
ShellSplit, outside both navigators so a hoisted mail thread wears it, and again on the two sheets that hold the
kit's content. The first `lifeHostLook()` also hands the look to the ledger's own tokens once (`LifeLook.use`, work-kit's
`HostPalette`): paper, card, shell, the three inks (the kit's one faint ink takes `Ink.muted`, since it carries facts as well as placeholders), the tint, hairline, ring, the washes, late, warning, switch-on
and a sheet's body, so the ledger's screens wear Docket's colours wherever they name a token. Amber is only for the kit's words that say he is needed (a clash line); an overdue stamp is late and
reads `destructive`. The phone draws each kit screen's title itself at the bar's leading edge and sets `lifeHostTitles`, so
Mail hangs no title menu of its own and its `MailboxMenu` sits under the phone's title (LifeViewScreen `KitTitle`). The kit keeps LifeOS's type ladder; a mail's HTML, a designed mail's paper and the map keep their
own colours. scripts/ios-life-host.test.ts holds the wiring.
