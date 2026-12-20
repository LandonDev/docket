# temp-code — instructions for AI sessions

This file is an index, loaded whole into every Claude thread's first request, and
it holds to 18,000 bytes (scripts/claudeMdBudget.test.ts; why:
docs/agents/prompt-overhead.md). An entry says what a subject is and the rule a
thread must know before touching it, in 400 bytes of words at most. Its files,
functions and flags by name are in
[index-names.md](docs/agents/index-names.md) (grep it), its long
account in the linked file: read both before changing a subject.

## Prod runs the newest published GitHub release
- `/Applications/Docket.app` (once TempCode.app) runs the newest `v1.0.N` release
  of github.com/LandonDev/docket and updates itself (src/main/update.ts). Its data
  is `~/Library/Application Support/Docket/`.
- Every green master commit is tagged `release-N` and offered to the owner's own
  Mac as a code-only update, run after his restart: commit only finished, verified
  slices. A signed release reaches users only through `bun run release:publish`.

## The user lives in the installed app — never touch it
Never launch anything against the prod userData (no `bun run dev` without
TEMP_CODE_USER_DATA; `bun run dev:prod` is his command, not ours), never send
into his threads, never kill, restart, build into or swap the installed app.
Master only adds to the database (new tables, defaulted columns): the installed app
and `dev:prod` take turns on it. `stable` and ~/IdeaProjects/temp-code-prod are
retired: nothing reads them.

## Testing: an isolated dev instance
```bash
env -u ELECTRON_RUN_AS_NODE \
  TEMP_CODE_USER_DATA="$HOME/Library/Application Support/temp-code-dev" \
  TEMP_CODE_DEBUG_PORT=9224 bun run dev
```
- Each session needs its OWN userData dir and debug port (temp-code-dev2 / 9226, …):
  a dev build without TEMP_CODE_USER_DATA exits (a second SQLite writer on his data
  freezes his live threads), and each dir takes one instance.
  Set `TEMP_CODE_ALIAX_DATA_DIR` too unless the run needs his accounts.
  `env -u ELECTRON_RUN_AS_NODE` is required.
- CDP on the debug port; `window.__app`, `window.__docket`. The renderer must be
  on 5173 (else `TEMP_CODE_RENDERER_PORT=5177`, and check `document.title`).
  Main-process changes need a relaunch. Kill your instance when done.
- The updater end to end: `bun run script:e2e-updater` (`--win` on the rig).

## Subjects: one entry each

- **Releases** — `bun run gate` (commit and publish tiers); a hook tags `release-N`
  on each green master commit; `bun run release:publish` ships it; Update and
  Publish are his buttons. No AI attribution trailers in commits. A batch's publish reads the feed
  before it says failed and waits for a Mac that can sign (shared/releaseFeed.ts, publishLock.ts).
  [releases.md](docs/agents/releases.md)
- **Code-only updates** — a green commit's `out/` in his Mac app in minutes. Paths go
  through `appRoot()`, never `app.getAppPath()` or `__dirname`; every `app.relaunch`
  names its arguments. [code-only-updates.md](docs/agents/code-only-updates.md)
- **A new thread's access and model** — his New threads settings on every start path
  (`newThreadPermission`, `newThreadAccess`, `withNewThreadModel`).
  [new-thread-access.md](docs/agents/new-thread-access.md)
- **Workspace links** — Only he links. `repo_open` reads or writes repos.
  [workspace-links.md](docs/agents/workspace-links.md)
- **One kind of thread** — a job he flips (`work_settings.oneKind`, his press only) starts the walled
  kind grown: stamped at birth off the wire, a master holds any fenced thread of its job, never a
  free one. [one-kind-of-thread.md](docs/agents/one-kind-of-thread.md),
  [hand-off](docs/agents/one-kind-of-thread-handoff.md)
- **Project preambles** — house rules on the project row, added to a thread's first
  message by `decidePreamble`. [project-preambles.md](docs/agents/project-preambles.md)
- **Name and icon** — Docket everywhere, TempCode recognised; `bun run icons`.
  [name-and-icon.md](docs/agents/name-and-icon.md)
- **Docket's data names** — folders and databases renamed at boot, a link at each
  old name. [docket-data-move.md](docs/agents/docket-data-move.md)
- **Settings** — one home per setting; `lib/settings/map.ts` names the rows; Sync is
  the Computers place's view. [settings.md](docs/agents/settings.md)
- **UI standard** — docs/DESIGN.md wins every conflict; Kobra on Base UI
  (components/ui, mapped in components/README.md); a time he reads is `clockTime` or
  `clockWords`; no prettier on the renderer; `ui:preview` for parts.
  [ui-standard.md](docs/agents/ui-standard.md)
- **Appearance** — light or dark per workspace; no `dark:`, `.theme-light`, black or
  white by name; dark is held (`lib/darkHeld.test.ts`).
  [appearance.md](docs/agents/appearance.md); phone:
  [appearance-phone.md](docs/agents/appearance-phone.md)
- **Loading bones** — every skeleton is Skullet's (`Region`, `Loaded`, `Bones`),
  none by hand. [loading-bones.md](docs/agents/loading-bones.md)
- **Launch and bundle split** — boot.js before paint, lazy chunks (`defineChunk`),
  `bun run check:bundle`. [launch-code-caches.md](docs/agents/launch-code-caches.md)
- **Launch mirror** — the rail paints from session summaries, frame one from
  `launch-snapshot.json`. [launch-mirror.md](docs/agents/launch-mirror.md)
- **Provider traffic** — every Claude and Codex child goes through the loopback
  gateway: routing, limits, failure kinds, compaction, warm harnesses, agent apps'
  versions. [provider-traffic.md](docs/agents/provider-traffic.md)
- **The app bridge** — scripts/app-mcp-bridge.mjs, the app tools of Codex, Muse and
  Antigravity; every call carries the thread's `appToken`.
  [app-bridge.md](docs/agents/app-bridge.md)
- **Pages** — `html_render` draws a page from `parts` in the house kit, or from HTML
  the host styles and checks. A part's words never become markup; a kit page reaches
  nothing. [pages.md](docs/agents/pages.md)
- **Prompt overhead** — what a thread's first request carries, by part
  (`script:measure-real-first-request`), and its budgets (src/shared/promptBudget.ts).
  Every thread pays for a new tool, prompt line or index word on every request.
  [prompt-overhead.md](docs/agents/prompt-overhead.md)
- **Muse Code** — provider `muse`, one `muse serve` per thread (drivers/muse.ts).
  [muse-code.md](docs/agents/muse-code.md)
- **Antigravity** — provider `antigravity`, `agy acp` per thread. agy holds the Google
  token: Docket never reads, syncs or logs it. Hidden until installed and signed in.
  [antigravity.md](docs/agents/antigravity.md)
- **The giver** — `give`, `device`, setup from nothing (`scripts/install/`,
  `docket://setup`). [pc-setup.md](docs/agents/pc-setup.md)
- **Several computers** — the window reaches Macs and PCs through the box: placement
  (`pickHost`), relayed starts and moves, `devices.kind` (giver, own, given, managed)
  and `mayAct` at both ends. Never store `own` on a key row. `keeper.set` (keep
  running) takes a test label in a test.
  [Several computers](docs/agents/several-computers.md)
- **Remote access** — the listener behind the tunnel, keys, capabilities, pairing,
  `/ui`, the path fence; a local socket proves him first. [remote-access.md](docs/agents/remote-access.md)
- **The Linux agent host (the box)** — headless mode, `box-update` and its drain (updateDrain.ts), sync, dev servers,
  the process guard, restart resume, backups; children start through `spawnLowered`.
  [linux-agent-host.md](docs/agents/linux-agent-host.md)
  [Box proof](scripts/one-docket-proof/README.md)
- **The Windows build** — an unsigned NSIS installer and zip, per user; every build
  passes `--config build/electron-builder.win.yml`.
  [windows-build.md](docs/agents/windows-build.md)
- **The Windows host core** — one `ShellSpec`, Job Objects (procTree.ts), junctions,
  ConPTY. [windows-host.md](docs/agents/windows-host.md)
- **The Windows rig** — a Windows 11 image on the box under QEMU (scripts/win-vm/):
  the rig for proofs, `--instance standing` for Work.
  [windows-vm.md](docs/agents/windows-vm.md)
- **The Windows VM's keeper** — the `standing` instance as Work threads' computer:
  `work.winvm.*`, the `windows_*` tools. [work-winvm.md](docs/agents/work-winvm.md)
- **Live Office in a Files tab** — a shared Office file live in Office for the web,
  in a fenced `<webview>` (src/main/officeLive.ts).
  [work-office-live.md](docs/agents/work-office-live.md)
- **Work return** — a Work workspace reopens on its view, thread and places.
  [work-return.md](docs/agents/work-return.md)
- **Search across hosts** — lib/crossHostSearch.ts, FTS5 per host.
  [search-across-hosts.md](docs/agents/search-across-hosts.md)
- **One project across hosts** — linked projects by `linkId`, settings homed on the
  box, one rail, no manual import.
  [one-project-across-hosts.md](docs/agents/one-project-across-hosts.md)
- **Chats outside every workspace** — a thread with no project or workspace is the
  home's. [chats-outside-workspaces.md](docs/agents/chats-outside-workspaces.md)
- **Resources** — what a master's threads made for him, listed in One Docket by day or as
  previews from what each host already holds. Nothing is stored yet.
  [resources.md](docs/agents/resources.md)
- **Thread notes** — `notes.md` per thread, `update_notes`, `post_status`; a host
  line never starts a turn. [thread-notes.md](docs/agents/thread-notes.md)
- [ETAs](docs/agents/etas.md), [jobs](docs/agents/etas-jobs.md),
  [briefs](docs/agents/etas-briefs.md), [forecast](docs/agents/etas-forecast.md) —
  expected time and percent (src/main/server/eta/).
- [Away](docs/agents/away-from-computer.md) — by host and workspace; decisions shown inline.
- **Add-ons** — MCP servers every harness reaches through `app`, grants in aliax-core;
  he grants a server per job.
  [add-ons.md](docs/agents/add-ons.md)
- **Skills** — one store, materialized per host and provider; a skill named in a
  message goes as a pointer to its file, never its body.
  [skills.md](docs/agents/skills.md)
- **Computer use** — `tc-computer` (Swift; Rust on Windows), the `computer_*` tools,
  confirmations. A one-time code is his and never in a record; screen proofs run at
  night under Away. No browser page is refused (§25.12).
  [computer-use.md](docs/agents/computer-use.md), [capture's aim](docs/agents/capture-aim-handoff.md)
- **Live video** — the computer an agent drives as H.264 on the NSL1 wire: `video.*`,
  who may watch (`mayWatch`). [live-video.md](docs/agents/live-video.md)
- **Load** — each computer's CPU and memory, Docket's part (`load.get`), each thread's things (`running.get`); host facts.
  [host-load.md](docs/agents/host-load.md), [what-is-running.md](docs/agents/what-is-running.md)
- **Keep awake** — the Mac's display held awake while threads work.
  [docs/box.md](docs/box.md) "Keep awake"
- **Background work and watching** — what a thread runs (`busyWith`); a steer
  backgrounds the command; Stop with a steer waiting; `/compact` queues.
  [background-work-and-watching.md](docs/agents/background-work-and-watching.md)
- **Review before merge** — `merge_branch`: review, then the typecheck and the repo's
  `guards` in the app's own checkout of the commit, then a ref-bound fast-forward. A
  conflict answers at the call; a landing in line frees its call, and those waiting share one check.
  [review-before-merge.md](docs/agents/review-before-merge.md)
- **Reviews** — `review_request` runs a recipe's seats (Council) beside the thread, fenced, kept on its
  host (server/reviews/, contract-reviews.ts); a thread with none kept is read from its recorded rounds
  (fromRounds.ts). One Docket's rows and Review section show both. [reviews.md](docs/agents/reviews.md)
- **The desktop transcript** — a viewport window (AgentTranscript.tsx), streaming
  reveal, the remote tail cache. [desktop-transcript.md](docs/agents/desktop-transcript.md)
- **Send to thread** — a message into another thread; Report to Docket.
  [send-to-thread.md](docs/agents/send-to-thread.md)
- **The interactive lane** — `session.focus`, request lanes, the push coalescer.
  [interactive-lane.md](docs/agents/interactive-lane.md)
- **The renderer over time** — React 19.3.1, the soak, the rules that keep a push
  re-rendering only what it changed.
  [renderer-over-time.md](docs/agents/renderer-over-time.md)
- **The shape that scales** — profiling, checkpoints, the running cap; a thread's
  cost. [shape-that-scales.md](docs/agents/shape-that-scales.md)
- **The iOS contract** — `bun run gen:swift` makes `ios/TempCodeContract` from zod;
  never edit Generated/. [ios-contract.md](docs/agents/ios-contract.md)
- [iOS](docs/agents/ios-client.md) — ios/TempCodeClient, docs/IOS-DESIGN.md, the look
  guard, `tempcode://` links, simulator checks.
- **The iPad** — the desk from 1,000 pt. [ipad-layout.md](docs/agents/ipad-layout.md)
- [Read marks](docs/agents/read-and-unread.md) — the host owns the mark;
  `session.markRead`, review pins.
- **Files and the editors on the phone** — a file's page, native Comments and Review
  Changes, the hosted editor, Save to TempCode.
  [work-phone-files.md](docs/agents/work-phone-files.md)
- **Native chat source research** — lessons for the phone from chat apps.
  [native-chat-source-research.md](docs/agents/native-chat-source-research.md)
- **The menu bar** — src/shared/menuTree.ts is the menu as data.
  [menu-bar.md](docs/agents/menu-bar.md)
- **Masters in the Mac's menu bar** — src/main/tray.ts, mastersWatch.ts.
  [menu-bar-masters.md](docs/agents/menu-bar-masters.md)
- **Fleet switches** — Pause, Resume, Stop, Archive done (`session.batch`).
  [Fleet actions](docs/agents/fleet-switches.md)
- **Plans and the auto-start** — `plan_complete` and the build it starts.
  [plans-auto-start.md](docs/agents/plans-auto-start.md)
- **One build per plan, the project plan** — the `project-plan` thread type.
  [plans-project-plan.md](docs/agents/plans-project-plan.md)
- **Prototype threads** — show looks, never land: `pin_look`, rounds, Build this.
  [prototype-threads.md](docs/agents/prototype-threads.md)
- **Master threads** — batch, queue, cap, rules, steps (`batch_gate`, `deploy_watch`),
  board, Needs you. A master edits until a batch thread is live; a sub-master lands
  only. Its block is the playbook's core, chapters behind `playbook`; his page
  (his press alone) lies under every master's rules.
  [master-threads.md](docs/agents/master-threads.md), [master-playbook.md](docs/agents/master-playbook.md)
- **The sister** — a master's second session that only answers, from host-run reads of
  its batch; she starts, changes and sends nothing, and no list holds her.
  [sister.md](docs/agents/sister.md)
- [Run plans](docs/agents/run-plan.md) — a master's `plan_threads`, started on his press.
- **Work editors** — what the document, sheet and deck kinds share: keys, Print and
  Export, Preview, fonts. [work-editors.md](docs/agents/work-editors.md)
- **Saved Excel details** — `src/shared/work/excelView/index.ts`; keep saved objects
  out of the edit log. [Excel checkboxes](docs/agents/excel-controls.md)
- **Work: money** — receipts to a ledger by job; every way in waits for his accept;
  threads write nothing. [work-money.md](docs/agents/work-money.md)
- **Microsoft Forms in Work** — pillar `msforms`; `msform.make`, `.publish` and
  `.move` are held. [work-msforms.md](docs/agents/work-msforms.md)
- **Speed** — budgets, `bun run perf`, the soak.
  [docket-perf.md](docs/agents/docket-perf.md), [work-perf.md](docs/agents/work-perf.md),
  [navigation.md](docs/agents/navigation.md)
- [One Docket](docs/agents/one-docket.md) — Classic by default, a restart switch in
  Settings; one tab per job or standalone repo; Classic imports nothing from it.
  Only his window's press clears a Needs you (`needClear.ts`).
  A workspace whose project list he applied reads by project (features/projects/, Review projects).
  [524 pilot](docs/agents/one-docket-pilot.md)
- **work-kit** — the private package shared with LifeOS, pinned by sha as a
  devDependency (scripts/workKitPin.test.ts). [work-kit.md](docs/agents/work-kit.md)
- **Work** ([guide](docs/agents/work.md)) — the box records one home per sector. A
  Work thread keeps its birth fence on every harness. Sends, posts, shares, bookings
  and edits to files others can open go through `ctx.held.create` and need his
  press; Away releases nothing. [Scope](docs/agents/work-scope.md),
  [service](docs/agents/work-service.md), [proofs](docs/agents/work-proofs.md).
- **Work's pillars** — each owns its folder and reaches the frame through `WorkCtx`:
  [outbox](docs/agents/work-outbox.md), [canvas](docs/agents/work-canvas.md),
  [subagent files](docs/agents/work-subagent-file.md), [LifeOS](docs/agents/work-lifeos.md),
  [routines](docs/agents/work-routines.md), [rules](docs/agents/work-rules.md),
  [mail](docs/agents/work-mail.md), [messages](docs/agents/work-messages.md),
  [tasks](docs/agents/work-tasks.md), [plays](docs/agents/work-plays.md),
  [agenda](docs/agents/work-agenda.md), [meet](docs/agents/work-meet.md),
  [people](docs/agents/work-people.md), [docs](docs/agents/work-docs.md),
  [history](docs/agents/work-history.md), [formats](docs/agents/work-formats.md),
  [sheets](docs/agents/work-sheets.md), [office](docs/agents/work-office.md),
  [Teams files](docs/agents/work-teams-files.md), [google](docs/agents/work-google.md),
  [guests](docs/agents/work-guests.md), [pdf](docs/agents/work-pdf.md),
  [slides](docs/agents/work-slides.md), [media](docs/agents/work-media.md),
  [frameio](docs/agents/work-frameio.md), [meetings](docs/agents/work-meetings.md),
  [prep](docs/agents/work-prep.md), [forms](docs/agents/work-forms.md),
  [dashboards](docs/agents/work-dashboards.md), [browser](docs/agents/work-browser.md),
  [projects](docs/agents/work-projects.md), [tracker](docs/agents/work-tracker.md),
  [Connections](docs/agents/work-connections.md), [capture](docs/agents/work-capture.md),
  [files](docs/agents/work-files.md), [search](docs/agents/work-search.md),
  [clashes](docs/agents/work-clashes.md), [templates](docs/agents/work-templates.md),
  [digest](docs/agents/work-digest.md), [review](docs/agents/work-review.md),
  [today](docs/agents/work-today.md)
